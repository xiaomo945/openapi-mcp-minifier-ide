# OpenAPI to MCP & Prompt Cache Linter

Local-first IDE linter and optimizer for AI coding tools (VS Code, Cursor, Windsurf, Kiro): shrink bloated OpenAPI tool definitions before they hit your MCP context window and prevent silent Anthropic/OpenAI Prompt Cache misses.

## Free Features (Zero Setup)

- **Live Token Meter (`StatusBarItem`)**: Displays live `~N tok` estimate (`Math.ceil(chars / 4)`) and cache-prefix health for active prompt and OpenAPI files.
- **Prompt Cache Prefix Linter**: Flags dynamic `{{timestamp}}`, `{{now}}`, `{{uuid}}`, `${DATE}`, and ISO-8601 literals inside the **first 600 characters** of `.md`, `.txt`, `.cursorrules`, and `CLAUDE.md` prompt files, where cache keys break across turns.
- **OpenAPI Spec Overhead Counter**: Inspects `openapi.yaml`, `openapi.json`, and `swagger.json` specs and estimates removable bloat (`example`, `examples`, `x-*`, `externalDocs`).

## Pro Features (Offline Ed25519 License: `VB1` or `BP1`)

Unlockable via `OpenAPI MCP Linter: Activate Offline License Key` with a signed **VB1 ($49)** or **BP1 ($149)** license key verified 100% locally via Ed25519:

- **One-Click `.mcp-optimized/` Export**:
  - `mcp.json`: Ready-to-wire local MCP server manifest template pointing at your trimmed schema definitions.
  - `minified-mcp-tools.json`: Dereferenced `$ref` OpenAPI operations compiled into minimal MCP tool schemas (`name`, `description`, `inputSchema`), with `example`, `examples`, `x-*`, and `externalDocs` stripped recursively.
  - `PROMPT_CACHE_4LAYER_TEMPLATE.md`: Canonical 4-layer static-prefix prompt scaffold separating immutable system policy and schema definitions from per-turn dynamic runtime variables.

## Links

- Documentation & License Keys: <https://tryouraitools.com/tools/vibecheck-rls-claude-audit/>
- Source & Issue Tracker: <https://github.com/xiaomo945/openapi-mcp-minifier-ide>
