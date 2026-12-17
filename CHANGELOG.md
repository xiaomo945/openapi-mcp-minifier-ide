# Changelog

## 1.0.0

- Initial Open VSX release of OpenAPI to MCP & Prompt Cache Linter.
- Free tier: bottom-right StatusBar token estimator (`Math.ceil(chars / 4)`) plus inline Diagnostics flagging dynamic `{{timestamp}}`, `{{now}}`, `{{uuid}}`, and ISO timestamp literals within the first 600 characters of system prompt files.
- Pro tier (`VB1` / `BP1` offline Ed25519): full `$ref` dereferencing on `openapi.yaml`, `openapi.json`, and `swagger.json` via `js-yaml`, schema minification stripping `example`/`examples`/`x-*`/`externalDocs`, and one-click `.mcp-optimized/` export.
