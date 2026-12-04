# Gemini CLI MCP setup

`@threenative/core` writes all six ThreeNative MCP servers into `.gemini/settings.json`, the project file Gemini CLI reads for MCP.

## The file Gemini CLI reads

`packages/core/mcp/install.mjs` names one config per agent host that reads a **project-scoped** file, and `packages/core/mcp/servers.mjs` decides how each host spells a server. Gemini CLI uses the `mcpServers` table, the same shape Claude Code and Cursor read:

| Host | File | Format |
| --- | --- | --- |
| Claude Code | `.mcp.json` | `mcpServers` |
| Codex | `.codex/config.toml` | `[mcp_servers.*]` sections |
| Cursor | `.cursor/mcp.json` | `mcpServers` |
| VS Code | `.vscode/mcp.json` | `servers`, each with `type: "stdio"` |
| Gemini CLI | `.gemini/settings.json` | `mcpServers` |
| opencode | `opencode.json` | `mcp`, each with `type: "local"` |
| Zed | `.zed/settings.json` | `context_servers`, each with `source: "custom"` |

Every server runs `node` with exactly one argument, a shim inside `@threenative/core`, so the path resolves under npm, pnpm and yarn alike:

| Server | Argument | Environment |
| --- | --- | --- |
| `threenative-assets` | `./node_modules/@threenative/core/mcp/assets.mjs` | `ASSET_DOWNLOAD_DIR`, `AUDIO_DOWNLOAD_DIR` |
| `threenative-sculpt` | `./node_modules/@threenative/core/mcp/sculpt.mjs` | — |
| `threenative-engine` | `./node_modules/@threenative/core/mcp/engine.mjs` | — |
| `threenative-terrain` | `./node_modules/@threenative/core/mcp/terrain.mjs` | — |
| `threenative-animation` | `./node_modules/@threenative/core/mcp/animation.mjs` | — |
| `threenative-devtools` | `./node_modules/@threenative/core/mcp/devtools.mjs` | — |

Two entries of the generated `.gemini/settings.json`:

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

The other four entries are the same `command` and `args` with `sculpt.mjs`, `terrain.mjs`, `animation.mjs` and `devtools.mjs`. The generated file holds all six; [Claude Code MCP setup](claude-code-mcp.md) prints the complete table, which this file reads unchanged.

The install merges instead of replacing: a server you added yourself stays, and a `.gemini/settings.json` it cannot parse is reported and skipped, never rewritten. Anything else in the file is preserved. `npx threenative doctor --fix` restores the generated authoring layer, MCP configs included.

A host that reads only a machine-wide config — Windsurf, Cline, Amp, the JetBrains assistants — is deliberately not written: installing a library into one game must never edit a file that governs every other project on the machine.

## Read a tool's schema before you call it

`call.mjs` lists each tool's parameters, required first with optional ones ending in `?`, and prints a tool's full JSON input schema on request:

```sh
node node_modules/@threenative/core/mcp/call.mjs                                         # list the servers
node node_modules/@threenative/core/mcp/call.mjs threenative-engine                      # list its tools and parameters
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities --schema
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities '{"situation":"double jump","scope":"mechanic"}'
```

A required parameter leads its line and an optional one ends in `?`, so the listing is enough to write a call without guessing. The route starts servers from `.mcp.json` with the same command, arguments, environment and working directory a host uses; a project with no `.mcp.json` fails with `TN_MCP_CALL_NO_PROJECT`, and an unknown name exits `2` with `TN_MCP_CALL_UNKNOWN_SERVER`.

`npx threenative doctor --text` can validate this file by shape, because Gemini CLI is one of the `mcpServers` hosts: doctor reads the tables it can parse that way — `.mcp.json`, `.cursor/mcp.json`, `.gemini/settings.json` — and checks whichever carries the most ThreeNative servers, for command `node`, one argument equal to the shim path, and the two download directories on `threenative-assets`. Hosts whose config it cannot parse are named in the `editor activation` line instead.

## The asset server on its own

The asset tools also run as a plain stdio server, with no `@threenative/core` in the project. Add this entry to the same `mcpServers` table:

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

Downloads land in those two directories, or under `~/Downloads/threenative-asset-mcp/` when the variables are unset. This is a different command from the generated shim, so `doctor` reports a config wired this way as hand-edited or malformed.

## Smoke prompt

Paste this before the agent writes anything. It needs no browser and no network:

```text
Before you write a file: call engine_search_capabilities on threenative-engine
with {"situation": "double jump with coyote time", "scope": "mechanic"}, then
engine_capability_detail on each row you would use. Show me the rows, the files
you would change and the playtest you would write. Do not write under src/ yet.
```

Rows from the manifest and files named are the answer. An invented import means the turn never reached the server.

## Verify the wiring

```sh
npx threenative doctor --text
pnpm test
```

`pnpm test` typechecks, lints, formats, builds the web game and runs every `playtests/*.playtest.json` with `--browser-recipe webgpu --headed`. A run passes only when an assertion met an observation that arrived: exit `1` is a failed assertion, `2` never reached them, and `69` or `75` are not test failures. [Playtesting](playtesting.md) covers the scenario format, and [Troubleshooting](troubleshooting.md) covers a game that will not start.

## Source

- [install.mjs](../../packages/core/mcp/install.mjs): Gemini CLI's entry in the host table
- [servers.mjs](../../packages/core/mcp/servers.mjs): the `mcpServers` format and the six servers
- [call.mjs](../../packages/core/mcp/call.mjs): `--schema`, and the host-free route above
- [Get started](getting-started.md) and [API and packages](api.md)
- [Claude Code](claude-code-mcp.md), [Cursor](cursor-mcp.md) and [Codex](codex-mcp.md) setup
