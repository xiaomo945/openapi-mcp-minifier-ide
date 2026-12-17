'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const {
  estimateTokens,
  exportOptimizedBundle,
  isSupportedTarget,
  scanFileContent,
  scanWorkspaceDirectory,
} = require('./minifierEngine');
const { verifyOfflineLicenseKey } = require('./licenseVerifier');

const LICENSE_SECRET_KEY = 'openapiMcpMinifier.offlineLicenseKey';
const PURCHASE_URL = 'https://tryouraitools.com/tools/vibecheck-rls-claude-audit/';

class MinifierTreeItem extends vscode.TreeItem {
  constructor(label, description = '', collapsibleState = vscode.TreeItemCollapsibleState.None, command = undefined) {
    super(label, collapsibleState);
    this.description = description;
    this.command = command;
  }
}

class OpenApiMinifierTreeProvider {
  constructor() {
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    this.lastScan = null;
    this.licenseStatus = { valid: false, tier: 'FREE', family: null };
  }

  refresh(scanResult, licenseStatus) {
    this.lastScan = scanResult;
    this.licenseStatus = licenseStatus;
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element) {
    return element;
  }

  getChildren(element) {
    if (element) return [];
    const items = [];
    const licLabel = this.licenseStatus?.valid
      ? `PRO UNLOCKED (${this.licenseStatus.family})`
      : 'FREE TIER (Activate VB1 / BP1)';
    items.push(
      new MinifierTreeItem(
        `License: ${licLabel}`,
        this.licenseStatus?.valid ? this.licenseStatus.holder : 'Click to enter Ed25519 key',
        vscode.TreeItemCollapsibleState.None,
        { command: 'openapiMcpMinifier.activateLicense', title: 'Activate Offline License Key' }
      )
    );
    items.push(
      new MinifierTreeItem(
        'Scan OpenAPI & Prompt Prefixes',
        'Live tokens + 600-char cache check',
        vscode.TreeItemCollapsibleState.None,
        { command: 'openapiMcpMinifier.scanWorkspace', title: 'Scan Workspace' }
      )
    );
    items.push(
      new MinifierTreeItem(
        'Pro: Export .mcp-optimized/ Bundle',
        this.licenseStatus?.valid ? 'mcp.json + tools + 4-layer prompt' : 'Requires VB1 / BP1 key',
        vscode.TreeItemCollapsibleState.None,
        { command: 'openapiMcpMinifier.exportOptimizedBundle', title: 'Export .mcp-optimized Bundle' }
      )
    );

    if (this.lastScan) {
      const m = this.lastScan.metrics;
      items.push(
        new MinifierTreeItem(
          `Workspace: ~${m.totalTokens} tok (${m.fileCount} files)`,
          `${m.findingCount} diagnostic(s), ~${m.totalSavedTokens} OpenAPI tok saveable`
        )
      );
      for (const f of this.lastScan.findings.slice(0, 30)) {
        const lineNum = Math.max(0, (f.line || 1) - 1);
        items.push(
          new MinifierTreeItem(
            `[${f.severity}] ${f.code}`,
            `${f.target} — ${f.detail}`,
            vscode.TreeItemCollapsibleState.None,
            f.filePath && fs.existsSync(f.filePath)
              ? {
                  command: 'vscode.open',
                  title: 'Open Finding',
                  arguments: [vscode.Uri.file(f.filePath), { selection: new vscode.Range(lineNum, 0, lineNum, 0) }],
                }
              : undefined
          )
        );
      }
    }
    return items;
  }
}

function buildDiagnosticsFromScan(findings) {
  return findings.map((f) => {
    const lineIdx = Math.max(0, (f.line || 1) - 1);
    const colStart = Math.max(0, f.col || 0);
    const colEnd = colStart + Math.max(1, f.length || 40);
    const diag = new vscode.Diagnostic(
      new vscode.Range(lineIdx, colStart, lineIdx, colEnd),
      `[${f.code}] ${f.detail} | Fix: ${f.fix}`,
      vscode.DiagnosticSeverity.Warning
    );
    diag.source = 'OpenAPI MCP & Cache Linter';
    diag.code = f.code;
    return diag;
  });
}

async function activate(context) {
  const diagnostics = vscode.languages.createDiagnosticCollection('openapi-mcp-minifier');
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'openapiMcpMinifier.scanWorkspace';
  const treeProvider = new OpenApiMinifierTreeProvider();
  vscode.window.registerTreeDataProvider('openapiMcpMinifierView', treeProvider);

  async function getLicenseStatus() {
    const stored = await context.secrets.get(LICENSE_SECRET_KEY);
    return verifyOfflineLicenseKey(stored || '');
  }

  function getPrimaryRoot() {
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length > 0) return folders[0].uri.fsPath;
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.uri.scheme === 'file') {
      return path.dirname(editor.document.uri.fsPath);
    }
    return null;
  }

  function updateStatusBarForEditor(editor) {
    if (!editor || editor.document.uri.scheme !== 'file') {
      statusBar.text = '$(symbol-ruler) MCP: Idle';
      statusBar.tooltip = 'Open an OpenAPI spec or prompt file to inspect token estimate & cache prefix';
      statusBar.show();
      return;
    }
    const doc = editor.document;
    const text = doc.getText();
    const tokens = estimateTokens(text);
    const scan = scanFileContent(doc.uri.fsPath, text);
    if (scan.findings.length > 0) {
      statusBar.text = `$(warning) ~${tokens} tok (${scan.findings.length} cache/bloat)`;
      statusBar.tooltip = scan.findings.map((f) => f.detail).join('\n');
    } else if (isSupportedTarget(doc.uri.fsPath)) {
      statusBar.text = `$(check) ~${tokens} tok (Cache-Safe)`;
      statusBar.tooltip = `No dynamic prefix breakers in first 600 chars (${path.basename(doc.uri.fsPath)})`;
    } else {
      statusBar.text = `$(symbol-ruler) ~${tokens} tok`;
      statusBar.tooltip = `${path.basename(doc.uri.fsPath)} (~${tokens} estimated tokens)`;
    }
    statusBar.show();
  }

  function lintDocument(doc) {
    if (!doc || doc.uri.scheme !== 'file') return;
    if (!isSupportedTarget(doc.uri.fsPath)) return;
    const res = scanFileContent(doc.uri.fsPath, doc.getText());
    diagnostics.set(doc.uri, buildDiagnosticsFromScan(res.findings));
  }

  async function runScan({ showToast = false } = {}) {
    const rootDir = getPrimaryRoot();
    const licenseStatus = await getLicenseStatus();
    updateStatusBarForEditor(vscode.window.activeTextEditor);
    if (!rootDir) {
      treeProvider.refresh(null, licenseStatus);
      return null;
    }
    const scan = scanWorkspaceDirectory(rootDir);
    diagnostics.clear();
    const byFile = new Map();
    for (const f of scan.findings) {
      if (!byFile.has(f.filePath)) byFile.set(f.filePath, []);
      byFile.get(f.filePath).push(f);
    }
    for (const [filePath, list] of byFile.entries()) {
      diagnostics.set(vscode.Uri.file(filePath), buildDiagnosticsFromScan(list));
    }
    for (const doc of vscode.workspace.textDocuments) {
      lintDocument(doc);
    }
    treeProvider.refresh(scan, licenseStatus);
    if (showToast) {
      vscode.window.showInformationMessage(
        `OpenAPI MCP Linter: ~${scan.metrics.totalTokens} tokens across ${scan.metrics.fileCount} files (${scan.metrics.findingCount} warnings, ~${scan.metrics.totalSavedTokens} saveable).`
      );
    }
    return scan;
  }

  context.subscriptions.push(
    diagnostics,
    statusBar,
    vscode.window.onDidChangeActiveTextEditor((editor) => updateStatusBarForEditor(editor)),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      lintDocument(doc);
      if (vscode.window.activeTextEditor?.document === doc) updateStatusBarForEditor(vscode.window.activeTextEditor);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      lintDocument(e.document);
      if (vscode.window.activeTextEditor?.document === e.document) updateStatusBarForEditor(vscode.window.activeTextEditor);
    }),
    vscode.workspace.onDidSaveTextDocument(() => runScan({ showToast: false })),
    vscode.commands.registerCommand('openapiMcpMinifier.scanWorkspace', async () => {
      await runScan({ showToast: true });
    }),
    vscode.commands.registerCommand('openapiMcpMinifier.activateLicense', async () => {
      const key = await vscode.window.showInputBox({
        prompt: 'Enter your VB1. (Pro) or BP1. (Suite Pass) offline Ed25519 license key',
        placeHolder: 'VB1.eyJ...',
        ignoreFocusOut: true,
        password: true,
      });
      if (!key) return;
      const verified = verifyOfflineLicenseKey(key);
      if (!verified.valid) {
        vscode.window.showErrorMessage(`Invalid or expired offline license key (${verified.reason}).`);
        return;
      }
      await context.secrets.store(LICENSE_SECRET_KEY, key.trim());
      await runScan({ showToast: false });
      vscode.window.showInformationMessage(
        `Unlocked ${verified.productLabel} for ${verified.holder} (valid until ${verified.expiresAt}).`
      );
    }),
    vscode.commands.registerCommand('openapiMcpMinifier.clearLicense', async () => {
      await context.secrets.delete(LICENSE_SECRET_KEY);
      await runScan({ showToast: false });
      vscode.window.showInformationMessage('OpenAPI MCP Linter license cleared (switched to Free tier).');
    }),
    vscode.commands.registerCommand('openapiMcpMinifier.exportOptimizedBundle', async () => {
      const licenseStatus = await getLicenseStatus();
      if (!licenseStatus.valid) {
        const pick = await vscode.window.showWarningMessage(
          'Exporting .mcp-optimized/ ($ref deref + minified-mcp-tools.json + 4-layer template) requires a VB1 or BP1 key.',
          'Activate License Key',
          'Get Pro License'
        );
        if (pick === 'Activate License Key') {
          await vscode.commands.executeCommand('openapiMcpMinifier.activateLicense');
        } else if (pick === 'Get Pro License') {
          vscode.env.openExternal(vscode.Uri.parse(PURCHASE_URL));
        }
        return;
      }
      const rootDir = getPrimaryRoot();
      if (!rootDir) {
        vscode.window.showWarningMessage('Open a workspace folder first.');
        return;
      }
      const bundle = exportOptimizedBundle(rootDir, { writeOutputs: true });
      vscode.window.showInformationMessage(
        `Exported .mcp-optimized/ (${bundle.toolsCatalog.length} tools, ~${bundle.savedTokens} tokens saved).`
      );
    })
  );

  await runScan({ showToast: false });
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
