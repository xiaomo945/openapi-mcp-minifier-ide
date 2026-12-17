'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const CACHE_PREFIX_LIMIT_CHARS = 600;
const DYNAMIC_PREFIX_PATTERNS = [
  { code: 'DYNAMIC_TEMPLATE_VAR', rx: /\{\{\s*(?:timestamp|now|uuid|date|datetime|time|request_id|session_id)\s*\}\}/gi },
  { code: 'DYNAMIC_SHELL_VAR', rx: /\$\{\s*(?:DATE|TIMESTAMP|NOW|UUID|CURRENT_TIME)\s*\}/g },
  { code: 'DYNAMIC_ISO_TIMESTAMP', rx: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g },
];

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.mcp-optimized',
  '.slopsquat-audit',
  '.vibeship-remediation',
  'dist',
  'build',
  '.next',
]);

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const BLOAT_EXACT_KEYS = new Set(['example', 'examples', 'externalDocs']);

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

function isOpenApiFile(filePath) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  return (
    base === 'openapi.yaml' ||
    base === 'openapi.yml' ||
    base === 'openapi.json' ||
    base === 'swagger.json'
  );
}

function isPromptFile(filePath) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (base === 'claude.md' || base === '.cursorrules' || base.endsWith('.cursorrules')) return true;
  if (base.endsWith('.md') || base.endsWith('.txt')) return true;
  return false;
}

function isSupportedTarget(filePath) {
  return isOpenApiFile(filePath) || isPromptFile(filePath);
}

function offsetToLineAndCol(text, offset) {
  const head = text.slice(0, Math.max(0, offset));
  const lines = head.split(/\r?\n/);
  const line = lines.length;
  const col = lines[lines.length - 1].length;
  return { line, col };
}

function lintPromptPrefix(filePath, text) {
  const raw = String(text || '');
  const prefix = raw.slice(0, CACHE_PREFIX_LIMIT_CHARS);
  const findings = [];

  for (const { code, rx } of DYNAMIC_PREFIX_PATTERNS) {
    rx.lastIndex = 0;
    let match;
    while ((match = rx.exec(prefix)) !== null) {
      const { line, col } = offsetToLineAndCol(prefix, match.index);
      findings.push({
        severity: 'WARN',
        code: 'PROMPT_CACHE_PREFIX_BREAKER',
        subCode: code,
        filePath,
        line,
        col,
        length: match[0].length,
        target: match[0],
        detail: `Dynamic token "${match[0]}" at char ${match.index} (< ${CACHE_PREFIX_LIMIT_CHARS}-char prefix) invalidates LLM Prompt Cache on every turn.`,
        fix: `Move "${match[0]}" after character ${CACHE_PREFIX_LIMIT_CHARS} (Layer 4 dynamic user/session suffix) so Layer 1-3 prefix stays cached.`,
      });
    }
  }

  return {
    filePath,
    targetType: 'prompt',
    estimatedTokens: estimateTokens(raw),
    findings,
  };
}

function countBloatKeys(node) {
  let bloatCount = 0;
  function walk(val) {
    if (Array.isArray(val)) {
      for (const item of val) walk(item);
      return;
    }
    if (!val || typeof val !== 'object') return;
    for (const [k, v] of Object.entries(val)) {
      if (BLOAT_EXACT_KEYS.has(k) || k.startsWith('x-')) {
        bloatCount += 1;
      } else {
        walk(v);
      }
    }
  }
  walk(node);
  return bloatCount;
}

function resolveJsonPointer(rootDoc, refString) {
  if (typeof refString !== 'string' || !refString.startsWith('#/')) return null;
  const segments = refString
    .slice(2)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = rootDoc;
  for (const seg of segments) {
    if (cur && typeof cur === 'object' && seg in cur) {
      cur = cur[seg];
    } else {
      return null;
    }
  }
  return cur;
}

function derefAndStripNode(node, rootDoc, seenRefs = new Set(), depth = 0) {
  if (depth > 25) return {};
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    return node.map((item) => derefAndStripNode(item, rootDoc, seenRefs, depth + 1));
  }

  if (typeof node.$ref === 'string') {
    const ref = node.$ref;
    if (seenRefs.has(ref)) {
      return { type: 'object', description: `Circular ref ${ref}` };
    }
    const target = resolveJsonPointer(rootDoc, ref);
    if (target && typeof target === 'object') {
      const nextSeen = new Set(seenRefs);
      nextSeen.add(ref);
      const siblingOverrides = {};
      for (const [k, v] of Object.entries(node)) {
        if (k === '$ref' || BLOAT_EXACT_KEYS.has(k) || k.startsWith('x-')) continue;
        siblingOverrides[k] = derefAndStripNode(v, rootDoc, nextSeen, depth + 1);
      }
      const resolved = derefAndStripNode(target, rootDoc, nextSeen, depth + 1);
      if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
        return { ...resolved, ...siblingOverrides };
      }
      return resolved;
    }
  }

  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (BLOAT_EXACT_KEYS.has(k) || k.startsWith('x-')) continue;
    out[k] = derefAndStripNode(v, rootDoc, seenRefs, depth + 1);
  }
  return out;
}

function buildOperationToolName(method, rawPath, operation) {
  if (operation && typeof operation.operationId === 'string' && operation.operationId.trim()) {
    return operation.operationId
      .trim()
      .replace(/[^A-Za-z0-9_.-]+/g, '_')
      .slice(0, 64);
  }
  const cleanPath = String(rawPath || '/')
    .replace(/\{([^}]+)\}/g, 'by_$1')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${method.toLowerCase()}_${cleanPath || 'root'}`.slice(0, 64);
}

function minifyOpenApiDocument(doc) {
  if (!doc || typeof doc !== 'object') {
    throw new Error('OpenAPI document root must be an object.');
  }
  const tools = [];
  const pathsObj = doc.paths && typeof doc.paths === 'object' ? doc.paths : {};

  for (const [rawPath, pathItem] of Object.entries(pathsObj)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

    for (const [methodKey, rawOp] of Object.entries(pathItem)) {
      const method = methodKey.toLowerCase();
      if (!HTTP_METHODS.has(method) || !rawOp || typeof rawOp !== 'object') continue;
      const op = derefAndStripNode(rawOp, doc);
      const mergedParams = [...sharedParams, ...(Array.isArray(rawOp.parameters) ? rawOp.parameters : [])];

      const properties = {};
      const required = [];

      for (const paramRaw of mergedParams) {
        const param = derefAndStripNode(paramRaw, doc);
        if (!param || !param.name) continue;
        const schema = param.schema && typeof param.schema === 'object'
          ? { ...param.schema }
          : { type: param.type || 'string' };
        if (param.description && !schema.description) {
          schema.description = param.description;
        }
        properties[param.name] = schema;
        if (param.required === true && !required.includes(param.name)) {
          required.push(param.name);
        }
      }

      const jsonBody = op.requestBody?.content?.['application/json']?.schema;
      if (jsonBody && typeof jsonBody === 'object') {
        properties.body = jsonBody;
        if (op.requestBody?.required === true && !required.includes('body')) {
          required.push('body');
        }
      } else if (Array.isArray(op.parameters)) {
        const bodyParam = op.parameters.find((p) => p && p.in === 'body' && p.schema);
        if (bodyParam && bodyParam.schema) {
          properties.body = bodyParam.schema;
          if (bodyParam.required === true && !required.includes('body')) {
            required.push('body');
          }
        }
      }

      const inputSchema = {
        type: 'object',
        properties,
      };
      if (required.length > 0) inputSchema.required = required;

      tools.push({
        name: buildOperationToolName(method, rawPath, op),
        description: String(op.summary || op.description || `${method.toUpperCase()} ${rawPath}`).slice(0, 240),
        method: method.toUpperCase(),
        path: rawPath,
        inputSchema,
      });
    }
  }

  return {
    title: doc.info?.title || 'OpenAPI Service',
    version: doc.info?.version || '1.0.0',
    toolCount: tools.length,
    tools,
  };
}

function scanOpenApiContent(filePath, text) {
  const raw = String(text || '');
  const rawTokens = estimateTokens(raw);
  const findings = [];
  let parsed = null;

  try {
    parsed = yaml.load(raw, { schema: yaml.JSON_SCHEMA });
  } catch (err) {
    findings.push({
      severity: 'WARN',
      code: 'INVALID_OPENAPI_SYNTAX',
      filePath,
      line: 1,
      col: 0,
      length: 1,
      target: path.basename(filePath),
      detail: `Unable to parse OpenAPI YAML/JSON: ${err.message}`,
      fix: 'Validate OpenAPI syntax before exporting minified MCP schemas.',
    });
    return {
      filePath,
      targetType: 'openapi',
      estimatedTokens: rawTokens,
      minifiedTokens: rawTokens,
      savedTokens: 0,
      toolCount: 0,
      findings,
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      filePath,
      targetType: 'openapi',
      estimatedTokens: rawTokens,
      minifiedTokens: rawTokens,
      savedTokens: 0,
      toolCount: 0,
      findings,
    };
  }

  const bloatCount = countBloatKeys(parsed);
  const minified = minifyOpenApiDocument(parsed);
  const minifiedJson = JSON.stringify(minified.tools, null, 2);
  const minifiedTokens = estimateTokens(minifiedJson);
  const savedTokens = Math.max(0, rawTokens - minifiedTokens);

  if (bloatCount > 0 || savedTokens > 0) {
    findings.push({
      severity: 'WARN',
      code: 'OPENAPI_MCP_BLOAT',
      filePath,
      line: 1,
      col: 0,
      length: 1,
      target: `${path.basename(filePath)} (${bloatCount} bloat keys)`,
      detail: `Raw spec ~${rawTokens} tok shrinks to ~${minifiedTokens} tok (${savedTokens} tok saved across ${minified.toolCount} MCP tools) after stripping example/examples/x-*/externalDocs and $refs.`,
      fix: 'Run "OpenAPI MCP Pro: Deref & Export .mcp-optimized/ Bundle" to generate trimmed mcp.json & tools.',
    });
  }

  return {
    filePath,
    targetType: 'openapi',
    estimatedTokens: rawTokens,
    minifiedTokens,
    savedTokens,
    toolCount: minified.toolCount,
    minifiedDoc: minified,
    findings,
  };
}

function scanFileContent(filePath, text) {
  if (isOpenApiFile(filePath)) return scanOpenApiContent(filePath, text);
  if (isPromptFile(filePath)) return lintPromptPrefix(filePath, text);
  return {
    filePath,
    targetType: 'other',
    estimatedTokens: estimateTokens(text),
    findings: [],
  };
}

function collectWorkspaceFiles(rootDir) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(fullPath);
      } else if (entry.isFile() && isSupportedTarget(fullPath)) {
        results.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return results.sort();
}

function scanWorkspaceDirectory(rootDir) {
  const files = collectWorkspaceFiles(rootDir);
  const findings = [];
  const specs = [];
  let totalTokens = 0;
  let totalSavedTokens = 0;

  for (const filePath of files) {
    const text = fs.readFileSync(filePath, 'utf8');
    const res = scanFileContent(filePath, text);
    totalTokens += res.estimatedTokens || 0;
    totalSavedTokens += res.savedTokens || 0;
    findings.push(...res.findings);
    if (res.targetType === 'openapi') specs.push(res);
  }

  return {
    rootDir,
    scannedFiles: files,
    specs,
    findings,
    metrics: {
      fileCount: files.length,
      specCount: specs.length,
      findingCount: findings.length,
      totalTokens,
      totalSavedTokens,
    },
  };
}

function buildFourLayerTemplate(specsSummary) {
  const names = specsSummary.map((s) => `${path.basename(s.sourceFile)} (${s.toolCount} tools)`).join(', ') || 'none detected';
  return [
    '# Prompt Cache 4-Layer Architecture Template',
    '',
    'Keep **Layers 1–3 completely static** across requests (at least the first 1,024+ tokens) so Anthropic/OpenAI Prompt Caching hits `cache_read` discounts instead of busting on timestamps or UUIDs.',
    '',
    '## Layer 1 — Immutable System Role & Output Contract (Static)',
    '```text',
    'You are an engineering assistant operating strictly via validated MCP tools.',
    'Follow JSON Schema contracts exactly and never invent unreturned IDs or endpoints.',
    '```',
    '',
    '## Layer 2 — Minified MCP Tool Definitions (Static)',
    `- Loaded specs: ${names}`,
    '- Source file: `./minified-mcp-tools.json` (stripped of `example`, `examples`, `x-*`, and `externalDocs`; `$ref` dereferenced).',
    '',
    '## Layer 3 — Reference Architecture & Repository Rules (Static)',
    '- Place stable repo conventions, architectural constraints, and API auth rules here.',
    '',
    '## Layer 4 — Dynamic Per-Turn Context (Append ONLY at Tail > 600 chars)',
    '- Move runtime variables like `{{timestamp}}`, `{{now}}`, `{{uuid}}`, ISO dates, and live ticket payloads strictly to the final user message.',
    '',
  ].join('\n');
}

function exportOptimizedBundle(rootDir, { writeOutputs = true } = {}) {
  const files = collectWorkspaceFiles(rootDir);
  const openApiFiles = files.filter(isOpenApiFile);

  const toolsCatalog = [];
  const specsSummary = [];
  let rawTotalTokens = 0;
  let minifiedTotalTokens = 0;

  for (const filePath of openApiFiles) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = yaml.load(raw, { schema: yaml.JSON_SCHEMA });
    const minified = minifyOpenApiDocument(parsed);
    const rel = path.relative(rootDir, filePath).replace(/\\/g, '/');
    const rawTok = estimateTokens(raw);
    const minTok = estimateTokens(JSON.stringify(minified.tools, null, 2));

    rawTotalTokens += rawTok;
    minifiedTotalTokens += minTok;

    specsSummary.push({
      sourceFile: rel,
      title: minified.title,
      version: minified.version,
      toolCount: minified.toolCount,
      rawEstimatedTokens: rawTok,
      minifiedEstimatedTokens: minTok,
      savedTokens: Math.max(0, rawTok - minTok),
    });

    for (const tool of minified.tools) {
      toolsCatalog.push({
        sourceSpec: rel,
        ...tool,
      });
    }
  }

  const mcpManifest = {
    mcpServers: {
      'minified-openapi-tools': {
        command: 'node',
        args: ['./server.js'],
        env: {
          MCP_TOOLS_CATALOG: './.mcp-optimized/minified-mcp-tools.json',
        },
      },
    },
    _optimization: {
      generator: 'openapi-mcp-minifier-ide',
      specsProcessed: specsSummary.length,
      toolsExported: toolsCatalog.length,
      rawEstimatedTokens: rawTotalTokens,
      minifiedEstimatedTokens: minifiedTotalTokens,
      savedTokens: Math.max(0, rawTotalTokens - minifiedTotalTokens),
    },
  };

  const minifiedToolsPayload = {
    generatedBy: 'OpenAPI to MCP & Prompt Cache Linter',
    specs: specsSummary,
    tools: toolsCatalog,
  };

  const templateMd = buildFourLayerTemplate(specsSummary);

  let outputDir = null;
  let mcpJsonPath = null;
  let minifiedToolsPath = null;
  let templatePath = null;

  if (writeOutputs && rootDir && fs.existsSync(rootDir)) {
    outputDir = path.join(rootDir, '.mcp-optimized');
    fs.mkdirSync(outputDir, { recursive: true });
    mcpJsonPath = path.join(outputDir, 'mcp.json');
    minifiedToolsPath = path.join(outputDir, 'minified-mcp-tools.json');
    templatePath = path.join(outputDir, 'PROMPT_CACHE_4LAYER_TEMPLATE.md');

    fs.writeFileSync(mcpJsonPath, JSON.stringify(mcpManifest, null, 2) + '\n', 'utf8');
    fs.writeFileSync(minifiedToolsPath, JSON.stringify(minifiedToolsPayload, null, 2) + '\n', 'utf8');
    fs.writeFileSync(templatePath, templateMd + '\n', 'utf8');
  }

  return {
    rootDir,
    specsSummary,
    toolsCatalog,
    mcpManifest,
    minifiedToolsPayload,
    templateMd,
    rawTotalTokens,
    minifiedTotalTokens,
    savedTokens: Math.max(0, rawTotalTokens - minifiedTotalTokens),
    outputDir,
    mcpJsonPath,
    minifiedToolsPath,
    templatePath,
  };
}

module.exports = {
  CACHE_PREFIX_LIMIT_CHARS,
  collectWorkspaceFiles,
  derefAndStripNode,
  estimateTokens,
  exportOptimizedBundle,
  isOpenApiFile,
  isPromptFile,
  isSupportedTarget,
  lintPromptPrefix,
  minifyOpenApiDocument,
  scanFileContent,
  scanOpenApiContent,
  scanWorkspaceDirectory,
};
