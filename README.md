# OpenAPI to MCP & Prompt Cache Linter

Local-first IDE linter and optimizer for AI coding tools (**VS Code**, **Cursor**, **Windsurf**, **Kiro**): shrink bloated OpenAPI tool definitions before they hit your MCP context window and prevent silent Anthropic/OpenAI Prompt Cache misses in 60 seconds.

- ⚡ **Try Free Browser Companion (Zero Setup)**: [PromptVault Token Optimizer (`tryouraitools.com`)](https://tryouraitools.com/tools/promptvault/) · [OpenAPI MCP Optimizer on Apify](https://apify.com/flyinghippo/openapi-mcp-optimizer)
- 🔑 **Unlock Pro Batch `.mcp-optimized/` Export (`Offline Ed25519 Key`)**: [**Buy `VB1` Pro (`$49` Creem)**](https://www.creem.io/product/prod_4jslo9QjLAJehF1jED0zLv) · [Claude Code Token Guardrail Kit (`$49` Gumroad)](https://9062378722276.gumroad.com/l/claude-code-token-cost-guardrail-kit)

---

## Free Features (Zero Setup)

- **Live Token Meter (`StatusBarItem`)**: Displays live `~N tok` estimate (`Math.ceil(chars / 4)`) and cache-prefix health for active prompt and OpenAPI files.
- **Prompt Cache Prefix Linter**: Flags dynamic `{{timestamp}}`, `{{now}}`, `{{uuid}}`, `${DATE}`, and ISO-8601 literals inside the **first 600 characters** of `.md`, `.txt`, `.cursorrules`, and `CLAUDE.md` prompt files, where cache keys break across turns.
- **OpenAPI Spec Overhead Counter**: Inspects `openapi.yaml`, `openapi.json`, and `swagger.json` specs and estimates removable bloat (`example`, `examples`, `x-*`, `externalDocs`).

## Pro Features (Offline Ed25519 License: `VB1` `$49`)

Unlockable via `OpenAPI MCP Linter: Activate Offline License Key` with a signed [**`VB1` (`$49`)**](https://www.creem.io/product/prod_4jslo9QjLAJehF1jED0zLv) license key verified 100% locally via Ed25519:

- **One-Click `.mcp-optimized/` Export**:
  - `mcp.json`: Ready-to-wire local MCP server manifest template pointing at your trimmed schema definitions.
  - `minified-mcp-tools.json`: Dereferenced `$ref` OpenAPI operations compiled into minimal MCP tool schemas (`name`, `description`, `inputSchema`), with `example`, `examples`, `x-*`, and `externalDocs` stripped recursively.
  - `PROMPT_CACHE_4LAYER_TEMPLATE.md`: Canonical 4-layer static-prefix prompt scaffold separating immutable system policy and schema definitions from per-turn dynamic runtime variables.

## Links

- Browser Sandbox & Key Activation: <https://tryouraitools.com/tools/promptvault/>
- All Compliance & Security Kits: <https://tryouraitools.com/kit/>
- Source & Issue Tracker: <https://github.com/xiaomo945/openapi-mcp-minifier-ide>

## 2027 Empirical Benchmark: MCP Schema Token Tax & Cache Invalidation (n=32 npm MCP Servers)
- **Full Interactive Report (TryOurAITools)**: [https://tryouraitools.com/research/mcp-schema-token-tax-benchmark-2027/](https://tryouraitools.com/research/mcp-schema-token-tax-benchmark-2027/?utm_source=github&utm_medium=readme&utm_campaign=reportB_mcp_tax)
- **Open Sanitized CSV & SVGs (GitHub Gist)**: [https://gist.github.com/xiaomo945/2844672bc7b16f9b1f8c8e3eaef50a71](https://gist.github.com/xiaomo945/2844672bc7b16f9b1f8c8e3eaef50a71)
