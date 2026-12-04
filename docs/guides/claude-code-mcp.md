# Claude Code MCP setup

A generated game ships the `.mcp.json` Claude Code reads, so a session started in the game folder has all six ThreeNative MCP servers with no setup.

## What the install writes

A project that declares `@threenative/core` gets one config per agent host that reads a **project-scoped** file. `packages/core/mcp/install.mjs` holds that list, and `packages/core/mcp/servers.mjs` translates one server table into each host's own format:

| Host | File | Format |
| --- | --- | --- |
| Claude Code | `.mcp.json` | `mcpServers` |
| Codex | `.codex/config.toml` | `[mcp_servers.*]` sections, environment in `[mcp_servers.*.env]` |
| Cursor | `.cursor/mcp.json` | `mcpServers` |
| VS Code | `.vscode/mcp.json` | `servers`, each with `type: "stdio"` |
| Gemini CLI | `.gemini/settings.json` | `mcpServers` |
| opencode | `opencode.json` | `mcp`, each with `type: "local"` and `enabled: true` |
| Zed | `.zed/settings.json` | `context_servers`, each with `source: "custom"` |

The install merges instead of replacing. A server you wrote yourself stays as it is, and a config it cannot parse is reported and skipped rather than rewritten, because an unreadable config is still yours. `npx threenative doctor --fix` rewrites the same authoring layer, MCP configs included, from the installed `create-threenative`.

A host that reads only a machine-wide config — Windsurf, Cline, Amp, the JetBrains assistants — is deliberately absent: installing a library into one game must never edit a file that governs every other project on the machine. Wire those by hand.

## The six servers Claude Code loads

Every entry launches a shim inside `@threenative/core` with `node` and exactly one argument. That path resolves under npm, pnpm and yarn alike; a path into the server's own package resolves only where the package manager hoists.

| Server | Argument | Environment |
| --- | --- | --- |
| `threenative-assets` | `./node_modules/@threenative/core/mcp/assets.mjs` | `ASSET_DOWNLOAD_DIR`, `AUDIO_DOWNLOAD_DIR` |
| `threenative-sculpt` | `./node_modules/@threenative/core/mcp/sculpt.mjs` | — |
| `threenative-engine` | `./node_modules/@threenative/core/mcp/engine.mjs` | — |
| `threenative-terrain` | `./node_modules/@threenative/core/mcp/terrain.mjs` | — |
| `threenative-animation` | `./node_modules/@threenative/core/mcp/animation.mjs` | — |
| `threenative-devtools` | `./node_modules/@threenative/core/mcp/devtools.mjs` | — |

`ASSET_DOWNLOAD_DIR` is `./public/assets` and `AUDIO_DOWNLOAD_DIR` is `./public/audio`, both relative to the game folder. The generated `.mcp.json` is this whole file:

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
    "threenative-sculpt": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/sculpt.mjs"]
    },
    "threenative-engine": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/engine.mjs"]
    },
    "threenative-terrain": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/terrain.mjs"]
    },
    "threenative-animation": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/animation.mjs"]
    },
    "threenative-devtools": {
      "command": "node",
      "args": ["./node_modules/@threenative/core/mcp/devtools.mjs"]
    }
  }
}
```

What each server answers is in [API and packages](api.md). All six are shims inside `@threenative/core`; the package each shim launches (`threenative-asset-mcp`, `threenative-sculpt-mcp`, `threenative-engine-mcp`, `@threenative/terrain`, `threenative-animation-mcp`, `chrome-devtools-mcp`) is pinned in `servers.mjs`, so a game never lists a server package as a dependency.

## Tools beyond the first screen

MCP tools are deferred in Claude Code. Load one by exact name with `ToolSearch` and `select:`:

```text
select:mcp__threenative-engine__engine_search_capabilities,mcp__threenative-engine__engine_capability_detail
```

A session started outside the game folder loads none of these servers. From the game folder, `call.mjs` starts any of them the way a host would, reading the same command, arguments and environment out of `.mcp.json`:

```sh
node node_modules/@threenative/core/mcp/call.mjs                          # list the servers
node node_modules/@threenative/core/mcp/call.mjs threenative-engine       # list its tools and parameters
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities --schema
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities '{"situation":"double jump","scope":"mechanic"}'
```

It exits `2` with `TN_MCP_CALL_UNKNOWN_SERVER` for a name `.mcp.json` does not hold, and fails with `TN_MCP_CALL_NO_PROJECT` when no `.mcp.json` sits above the package.

## The agent files Claude Code also reads

Alongside the servers, a generated game carries `AGENTS.md` and its `CLAUDE.md` copy, `.agents/skills/` with `.claude/skills` linking into it, and `.claude/hooks/`, which holds the discovery gate: it blocks the first new file under `src/` until the engine was searched for the current prompt. `TN_DISCOVERY_GATE=off` turns the gate off for one session, and the opt-out is reported, never silent. `npx threenative doctor --fix` regenerates all of it.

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

Downloads land in those two directories, or in `~/Downloads/threenative-asset-mcp/assets` and `~/Downloads/threenative-asset-mcp/audio` when the variables are unset. This is a different command from the generated shim, so `doctor` reports a config wired this way as hand-edited: it expects `node` and the shim path for every server it checks.

## Smoke prompt

Paste this before the agent writes anything. It needs no browser and no network:

```text
Before you write a file: call engine_search_capabilities on threenative-engine
with {"situation": "double jump with coyote time", "scope": "mechanic"}, then
engine_capability_detail on each row you would use. Show me the rows, the files
you would change and the playtest you would write. Do not write under src/ yet.
```

A good answer quotes rows from the manifest and names files. An answer that invents an import is the failure this prompt exists to catch.

## Verify the wiring

```sh
npx threenative doctor --text
pnpm test
```

`doctor` prints one `capability search` line per server in `.mcp.json`: it checks that the command is `node`, that the single argument is the shim path, and that `threenative-assets` carries the two download directories. Its `editor activation` line names the hosts wired only in a format it cannot validate. `pnpm test` is the gameplay check — typecheck, lint and format, then every `playtests/*.playtest.json` with `--browser-recipe webgpu --headed`.

A playtest run passes only when at least one assertion met an observation that arrived. Exit `1` is a failed assertion, `2` never reached them, and `69` or `75` are not test failures. [Playtesting](playtesting.md) covers writing a scenario, and [Troubleshooting](troubleshooting.md) covers a gate that will not start.

## Source

- [install.mjs](../../packages/core/mcp/install.mjs): the host table and the merge
- [servers.mjs](../../packages/core/mcp/servers.mjs): one server list, every host format
- [call.mjs](../../packages/core/mcp/call.mjs): the host-free route above
- [Get started](getting-started.md) and [API and packages](api.md)
- [Cursor](cursor-mcp.md), [Codex](codex-mcp.md) and [Gemini CLI](gemini-cli-mcp.md) setup
