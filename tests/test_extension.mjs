import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  estimateTokens,
  exportOptimizedBundle,
  lintPromptPrefix,
  scanFileContent,
} = require('../src/minifierEngine.js');
const { verifyOfflineLicenseKey } = require('../src/licenseVerifier.js');

function signFixtureKey(payloadObj, { prefix = 'VB1', privateKey }) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const msg = Buffer.from(`${prefix}.${payloadB64}`, 'utf8');
  const sigB64 = crypto.sign(null, msg, privateKey).toString('base64url');
  return `${prefix}.${payloadB64}.${sigB64}`;
}

test('Free prompt prefix linter estimates tokens and flags dynamic tokens inside first 600 chars only', () => {
  const tailPadding = 'Stable system policy rule.\n'.repeat(40);
  const badPrompt = 'System header generated at {{timestamp}} for session {{uuid}} on 2026-12-17T08:30:00Z.\n' + tailPadding;
  const badRes = lintPromptPrefix('/repo/CLAUDE.md', badPrompt);
  assert.equal(badRes.estimatedTokens, estimateTokens(badPrompt));
  assert.equal(badRes.findings.length, 3);
  assert.ok(badRes.findings.every((f) => f.code === 'PROMPT_CACHE_PREFIX_BREAKER'));

  const goodPrompt = tailPadding + '\nDynamic runtime context starts after 600 chars: {{timestamp}} {{uuid}} 2026-12-17T08:30:00Z\n';
  const goodRes = lintPromptPrefix('/repo/.cursorrules', goodPrompt);
  assert.equal(goodRes.findings.length, 0);
});

test('Pro OpenAPI minifier dereferences $ref, strips bloat keys via js-yaml & exports .mcp-optimized/', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-mcp-'));
  try {
    const openapiYaml = `openapi: 3.0.3
info:
  title: Billing Demo API
  version: 2.1.0
paths:
  /invoices/{invoiceId}:
    post:
      operationId: createInvoice
      summary: Create or update an invoice
      externalDocs:
        url: https://example.com/docs
      x-internal-rate-limit: 100
      parameters:
        - name: invoiceId
          in: path
          required: true
          schema:
            type: string
            example: inv_123
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/InvoiceInput'
components:
  schemas:
    InvoiceInput:
      type: object
      x-owner: billing-team
      example:
        amount: 4900
      properties:
        amount:
          type: integer
          examples: [4900, 14900]
        currency:
          type: string
`;
    const yamlPath = path.join(tmpDir, 'openapi.yaml');
    fs.writeFileSync(yamlPath, openapiYaml, 'utf8');

    const scanRes = scanFileContent(yamlPath, openapiYaml);
    assert.equal(scanRes.toolCount, 1);
    assert.ok(scanRes.savedTokens > 0);
    assert.ok(scanRes.findings.some((f) => f.code === 'OPENAPI_MCP_BLOAT'));

    const bundle = exportOptimizedBundle(tmpDir, { writeOutputs: true });
    assert.equal(bundle.toolsCatalog.length, 1);
    assert.ok(fs.existsSync(bundle.mcpJsonPath));
    assert.ok(fs.existsSync(bundle.minifiedToolsPath));
    assert.ok(fs.existsSync(bundle.templatePath));

    const tool = bundle.toolsCatalog[0];
    assert.equal(tool.name, 'createInvoice');
    assert.equal(tool.inputSchema.properties.body.properties.amount.type, 'integer');
    const serializedTool = JSON.stringify(tool);
    assert.ok(!serializedTool.includes('"example"'));
    assert.ok(!serializedTool.includes('"examples"'));
    assert.ok(!serializedTool.includes('x-internal-rate-limit'));
    assert.ok(!serializedTool.includes('externalDocs'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Pro Ed25519 license gate unlocks on valid VB1/BP1 key and rejects tampered keys', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const rawPubHex = Buffer.from(publicKey.export({ format: 'der', type: 'spki' })).subarray(-32).toString('hex');

  const validBp1 = signFixtureKey(
    { holder: 'dev@example.org', id: 'bp1_99', exp: '2027-12-31' },
    { prefix: 'BP1', privateKey }
  );
  const ok = verifyOfflineLicenseKey(validBp1, { publicKeyHex: rawPubHex, todayIso: '2026-12-17' });
  assert.equal(ok.valid, true);
  assert.equal(ok.family, 'BP1');
  assert.equal(ok.tier, 'PRO');

  assert.equal(verifyOfflineLicenseKey(`${validBp1}tamper`, { publicKeyHex: rawPubHex }).valid, false);
});
