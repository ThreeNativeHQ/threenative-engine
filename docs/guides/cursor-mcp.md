# Cursor MCP setup

Cursor reads a project `.cursor/mcp.json`, which `@threenative/core` writes into every generated game with all six ThreeNative MCP servers.

## The file Cursor reads

`packages/core/mcp/install.mjs` names one config per agent host that reads a **project-scoped** file, and `packages/core/mcp/servers.mjs` decides how each host spells a server. Cursor's format is `mcpServers`, the same table Claude Code and the Gemini CLI read, so the entries are identical and only the path differs:

| Host | File | Format |
| --- | --- | --- |
| Claude Code | `.mcp.json` | `mcpServers` |
| Codex | `.codex/config.toml` | `[mcp_servers.*]` sections |
| Cursor | `.cursor/mcp.json` | `mcpServers` |
| VS Code | `.vscode/mcp.json` | `servers`, each with `type: "stdio"` |
| Gemini CLI | `.gemini/settings.json` | `mcpServers` |
| opencode | `opencode.json` | `mcp`, each with `type: "local"` |
| Zed | `.zed/settings.json` | `context_servers`, each with `source: "custom"` |

Every server launches a shim inside `@threenative/core` with `node` and exactly one argument, which is why the path resolves under npm, pnpm and yarn alike:

| Server | Argument | Environment |
| --- | --- | --- |
| `threenative-assets` | `./node_modules/@threenative/core/mcp/assets.mjs` | `ASSET_DOWNLOAD_DIR`, `AUDIO_DOWNLOAD_DIR` |
| `threenative-sculpt` | `./node_modules/@threenative/core/mcp/sculpt.mjs` | — |
| `threenative-engine` | `./node_modules/@threenative/core/mcp/engine.mjs` | — |
| `threenative-terrain` | `./node_modules/@threenative/core/mcp/terrain.mjs` | — |
| `threenative-animation` | `./node_modules/@threenative/core/mcp/animation.mjs` | — |
| `threenative-devtools` | `./node_modules/@threenative/core/mcp/devtools.mjs` | — |

Two entries of the generated `.cursor/mcp.json`, as a shape to check yours against:

```json
{
  "mcpServers": {
    "threenative-assets": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/assets.mjs"],
      "env": {
        "ASSET_DOWNLOAD_DIR": "./public/assets",
        "AUDIO_DOWNLOAD_DIR": "./public/audio"
      }
    },
    "threenative-engine": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/engine.mjs"]
    }
  }
}
```

The other four entries are the same `command` and `args` with `sculpt.mjs`, `terrain.mjs`, `animation.mjs` and `devtools.mjs`. The file the install writes holds all six; [Claude Code MCP setup](claude-code-mcp.md) prints the complete generated table, which Cursor reads unchanged.

The install merges instead of replacing: a server you added stays, and a `.cursor/mcp.json` it cannot parse is reported and skipped rather than rewritten. `npx threenative doctor --fix` restores the generated authoring layer, MCP configs included.

## A Cursor-only project still gets diagnosed

`npx threenative doctor --text` reads every host config whose format it can validate by shape — the `mcpServers` hosts: Claude Code, Cursor and the Gemini CLI — and takes the table carrying the most ThreeNative servers. So a game whose only readable config is `.cursor/mcp.json` is checked there, server by server: command `node`, one argument equal to the shim path, and the two asset directories on `threenative-assets`.

The host configs it cannot parse are named in the `editor activation` line instead, so a Codex, VS Code, opencode or Zed project is reported as wired rather than as broken. Both facts are stated; neither is inflated into the other.

A host that reads only a machine-wide config — Windsurf, Cline, Amp, the JetBrains assistants — is deliberately not written: installing a library into one game must never edit a file that governs every other project on the machine.

## Start the servers without Cursor

`call.mjs` starts a project's servers from `.mcp.json`, the same command, arguments, environment and working directory a host uses:

```sh
node node_modules/@threenative/core/mcp/call.mjs                      # list the servers
node node_modules/@threenative/core/mcp/call.mjs threenative-engine   # list its tools and parameters
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities '{"situation":"double jump","scope":"mechanic"}'
```

A Cursor-only project has no `.mcp.json`, so this route fails with `TN_MCP_CALL_NO_PROJECT`. Keep the generated `.mcp.json` beside `.cursor/mcp.json`: a generated game ships both, and Cursor is unaffected by the extra file.

## The asset server on its own

The asset tools run as a plain stdio server too, so a project without `@threenative/core` can still search Poly Haven, ambientCG, Sketchfab, Fab and the rest. Add this to the `mcpServers` table:

```json
{
  "mcpServers": {
    "threenative-assets": {
      "command": "npx",
      "args": ["-y", "threenative-asset-mcp"],
      "env": {
        "ASSET_DOWNLOAD_DIR": "./public/assets",
        "AUDIO_DOWNLOAD_DIR": "./public/audio"
      }
    }
  }
}
```

Downloads land in those two directories, or under `~/Downloads/threenative-asset-mcp/` when the variables are unset. `doctor` expects the generated `node` shim for each server it checks, so it reports an `npx` entry in place of one as hand-edited or malformed.

## Smoke prompt

Paste this into Cursor before the agent writes anything. It needs no browser and no network:

```text
Before you write a file: call engine_search_capabilities on threenative-engine
with {"situation": "double jump with coyote time", "scope": "mechanic"}, then
engine_capability_detail on each row you would use. Show me the rows, the files
you would change and the playtest you would write. Do not write under src/ yet.
```

Rows from the manifest and named files are the answer. An invented import means the agent never reached the server.

## Verify the wiring

```sh
npx threenative doctor --text
pnpm test
```

`pnpm test` builds the web game and runs every `playtests/*.playtest.json` with `--browser-recipe webgpu --headed`, after typecheck, lint and format. A run passes only when an assertion met an observation that arrived: exit `1` is a failed assertion, `2` never reached them, and `69` or `75` are not test failures. [Playtesting](playtesting.md) writes a scenario from scratch and [Troubleshooting](troubleshooting.md) covers a game that will not start.

## Source

- [install.mjs](../../packages/core/mcp/install.mjs): Cursor's entry in the host table
- [servers.mjs](../../packages/core/mcp/servers.mjs): the `mcpServers` format and the six servers
- [call.mjs](../../packages/core/mcp/call.mjs): the host-free route above
- [Get started](getting-started.md) and [API and packages](api.md)
- [Claude Code](claude-code-mcp.md), [Codex](codex-mcp.md) and [Gemini CLI](gemini-cli-mcp.md) setup
