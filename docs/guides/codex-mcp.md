# Codex MCP setup

`@threenative/core` appends all six ThreeNative MCP servers to `.codex/config.toml` as TOML tables, so a Codex session opened in the game folder has them.

## One server list, every host format

`packages/core/mcp/servers.mjs` declares each server once and translates it into the format its host reads. `packages/core/mcp/install.mjs` holds the file table, and Codex is the only host here whose config is TOML:

| Host | File | Format |
| --- | --- | --- |
| Claude Code | `.mcp.json` | `mcpServers` |
| Codex | `.codex/config.toml` | `[mcp_servers.*]` sections, environment in `[mcp_servers.*.env]` |
| Cursor | `.cursor/mcp.json` | `mcpServers` |
| VS Code | `.vscode/mcp.json` | `servers`, each with `type: "stdio"` |
| Gemini CLI | `.gemini/settings.json` | `mcpServers` |
| opencode | `opencode.json` | `mcp`, each with `type: "local"` |
| Zed | `.zed/settings.json` | `context_servers`, each with `source: "custom"` |

Each entry runs `node` with exactly one argument, a shim inside `@threenative/core`. The shim path resolves under npm, pnpm and yarn alike, which a path into a server's own package does not:

| Server | Argument | Environment |
| --- | --- | --- |
| `threenative-assets` | `./node_modules/@threenative/core/mcp/assets.mjs` | `ASSET_DOWNLOAD_DIR`, `AUDIO_DOWNLOAD_DIR` |
| `threenative-sculpt` | `./node_modules/@threenative/core/mcp/sculpt.mjs` | — |
| `threenative-engine` | `./node_modules/@threenative/core/mcp/engine.mjs` | — |
| `threenative-terrain` | `./node_modules/@threenative/core/mcp/terrain.mjs` | — |
| `threenative-animation` | `./node_modules/@threenative/core/mcp/animation.mjs` | — |
| `threenative-devtools` | `./node_modules/@threenative/core/mcp/devtools.mjs` | — |

## What lands in config.toml

The install appends text; it never re-serialises your file. A `[mcp_servers.<name>]` section that already exists is left exactly as written, and only the missing ones are added. That is deliberate: a config this installer cannot parse back is one it must not rewrite. Two of the six sections:

```toml
[mcp_servers.threenative-assets]
command = "node"
args = ["./node_modules/@threenative/core/mcp/assets.mjs"]

[mcp_servers.threenative-assets.env]
ASSET_DOWNLOAD_DIR = "./public/assets"
AUDIO_DOWNLOAD_DIR = "./public/audio"

[mcp_servers.threenative-engine]
command = "node"
args = ["./node_modules/@threenative/core/mcp/engine.mjs"]
```

The other four are the same `command` and `args` lines under `[mcp_servers.threenative-sculpt]`, `threenative-terrain`, `threenative-animation` and `threenative-devtools`, each with `sculpt.mjs`, `terrain.mjs`, `animation.mjs` and `devtools.mjs`. `CODEX_MCP_SERVERS` in `servers.mjs` derives every body from that one server list, so the generated file and the list cannot drift. `npx threenative doctor --fix` rewrites the same authoring layer, MCP configs included.

A host that reads only a machine-wide config — Windsurf, Cline, Amp, the JetBrains assistants — is deliberately not written: installing a library into one game must never edit a file that governs every other project on the machine.

## What doctor can and cannot check here

`npx threenative doctor --text` validates a server entry's shape only for the `mcpServers` hosts — Claude Code, Cursor and the Gemini CLI. TOML is not one of them, so doctor reports Codex in its `editor activation` line by name presence, and judges `capability search` from a `.mcp.json`, `.cursor/mcp.json` or `.gemini/settings.json` when the project has one. A generated game has all three, so its servers are still checked, through one of those files; a Codex-only project is stated as wired, not measured.

The generated `AGENTS.md` also notes that Codex needs `/hooks` trust before the discovery gate applies. That gate blocks the first new file under `src/` until the engine was searched for the current prompt, and `TN_DISCOVERY_GATE=off` turns it off for one session — the opt-out is reported, never silent.

## Start the servers without Codex

`call.mjs` starts a project's servers from `.mcp.json`, with the same command, arguments, environment and working directory a host uses:

```sh
node node_modules/@threenative/core/mcp/call.mjs                              # list the servers
node node_modules/@threenative/core/mcp/call.mjs threenative-assets           # list its tools and parameters
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities '{"situation":"double jump","scope":"mechanic"}'
```

It reads `.mcp.json` only, so a project without that file fails with `TN_MCP_CALL_NO_PROJECT` even when `.codex/config.toml` is correct. A generated game ships both.

## The asset server on its own

For a project that does not depend on `@threenative/core`, the published asset server is a stdio process of its own. Add this to `.codex/config.toml`:

```toml
[mcp_servers.threenative-assets]
command = "npx"
args = ["-y", "threenative-asset-mcp"]

[mcp_servers.threenative-assets.env]
ASSET_DOWNLOAD_DIR = "./public/assets"
AUDIO_DOWNLOAD_DIR = "./public/audio"
```

Downloads land in those two directories, or under `~/Downloads/threenative-asset-mcp/` when the variables are unset. Restart Codex after editing the file.

## Smoke prompt

Paste this before the agent writes anything. It needs no browser and no network:

```text
Before you write a file: call engine_search_capabilities on threenative-engine
with {"situation": "double jump with coyote time", "scope": "mechanic"}, then
engine_capability_detail on each row you would use. Show me the rows, the files
you would change and the playtest you would write. Do not write under src/ yet.
```

Rows quoted from the manifest and files named are the answer. An invented import means the turn never reached the engine server.

## Verify the wiring

```sh
npx threenative doctor --text
pnpm test
```

`pnpm test` typechecks, lints, formats, builds the web game and runs every `playtests/*.playtest.json` with `--browser-recipe webgpu --headed`. A run passes only when an assertion met an observation that arrived: exit `1` is a failed assertion, `2` never reached them, and `69` or `75` are not test failures. [Playtesting](playtesting.md) covers the scenario format, and [Troubleshooting](troubleshooting.md) covers a gate that will not start.

## Source

- [install.mjs](../../packages/core/mcp/install.mjs): `ensureCodexMcpConfig`, which appends and never rewrites
- [servers.mjs](../../packages/core/mcp/servers.mjs): `CODEX_MCP_SERVERS`, derived from `MCP_SERVERS`
- [call.mjs](../../packages/core/mcp/call.mjs): the host-free route above
- [Get started](getting-started.md) and [API and packages](api.md)
- [Claude Code](claude-code-mcp.md), [Cursor](cursor-mcp.md) and [Gemini CLI](gemini-cli-mcp.md) setup
