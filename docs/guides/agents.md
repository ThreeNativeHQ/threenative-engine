# Agent instructions

The rules a coding agent follows to build with ThreeNative: search the engine before you write
code, run the MCP servers with or without a generated project, and reuse the built-ins.

A generated project already carries these rules in its `AGENTS.md` and `CLAUDE.md`. This page is for
an agent that works anywhere else: an existing npm project, a [Zero Build page](zero-build.md) or a [no-build page](no-build.md), or a chat
that only reads the docs. The rules that generated projects get are published word for word in the
[authoring flow](../../packages/create-threenative/agent-docs/kit-router.md) and the
[authoring route skill](../../packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md).

## Search the engine before you write

The engine ships more than its main entry shows: camera shake, GPU particles, audio buses, 3D pointer
events, foot grounding and more. An agent that does not search writes a second, slower copy.

1. Before a new file, a helper longer than a screen, or a render stage, call
   `engine_search_capabilities` with the mechanic, system or symptom in plain words.
2. Use `scope: "request"` once for the whole game request. It returns the matching starter kit first.
   Then use `scope: "mechanic"` once for each mechanic.
3. Read every row. A row carries the answer: `importPath`, `signature`, `example`, `constraints`,
   `overrides` and any deprecation. Call `engine_capability_detail` only for a symbol that the search
   did not return, and pass `importPath` when two packages export that symbol.
4. Search the symptom before you debug it: "slow frame", "feet slide on the ground", "blurred image".
5. Obey the returned constraints. They state platform limits and required pairings.
6. `verdict: "none"` is an answer, not a failed search. Write that behavior in your own source. Its
   `nearMatches` are suggestions below the relevance floor, not built-ins.

A search for `{"situation":"camera shake when the player gets hit","scope":"mechanic"}` returns
`CameraShake` from `@threenative/core` as its first row, with its signature and example.

## Reuse the built-ins

Each row below is in the capability manifest, so the search finds it, and the
[core API page](../../packages/core) shows its signature and a working example.

| You need | Use | Import from |
| --- | --- | --- |
| Camera shake on a hit or an explosion | `CameraShake` | `@threenative/core` |
| GPU particles with your own look | `GPUParticles3D` | `@threenative/core` |
| Sound effects and music with volume groups | `AudioBus` | `@threenative/core` |
| Click, hover and drag on 3D objects | `PointerEvents3D`, through `ctx.pointer.on(object, "tapped", fn)` | `@threenative/core` |
| Many copies of one mesh in one draw | `InstancedBatch` | `@threenative/core` |
| Feet that stay on the ground | `GroundSnap` | `@threenative/core` |
| A prop held in a character's hand | `attachToBone` | `@threenative/core` |
| Sky, exposure, bloom and reflections | `WorldEnvironment` | `@threenative/core` |

To show an object in diagnostics and playtest observations, register it with
`ctx.entities.add(id, object)`. [Scenes and the game loop](core-concepts.md) covers `ctx`.

## Run the tools

The same server answers in three setups. Each command below was run on 2026-12-06.

### In a generated project

`npx create-threenative` writes `.mcp.json` and the configs of the other supported hosts. A session
started in the project folder has every server. Some hosts defer MCP tools: load them by exact name,
for example `select:mcp__threenative-engine__engine_search_capabilities`.

A session whose host did not load the project's MCP config (for example, one started in another
folder) runs one tool call at a time from the project folder:

```sh
node node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities '{"situation":"triple jump"}'
```

### In an npm project without the scaffold

The install script of `@threenative/core` writes the same MCP configs into the project root.
`THREENATIVE_SKIP_MCP_SETUP=1` turns that off. Two cases need one more step:

- pnpm 10 skips dependency install scripts. Add
  `"pnpm": { "onlyBuiltDependencies": ["@threenative/core"] }` to `package.json` before the install.
  Without it, the configs are not written and `three` is not patched.
- The first install into a project whose `package.json` does not list `@threenative/core` yet writes
  no configs. Run `npm rebuild @threenative/core` or `pnpm rebuild @threenative/core` once after it.

Then start the agent session from the project root.

### With nothing installed

The engine server needs Node and the capability manifest of the engine version you load. Both come
from public, version-pinned URLs:

```sh
curl -sfo capabilities.json https://cdn.jsdelivr.net/npm/@threenative/core@0.3.42/capabilities.json
THREENATIVE_CAPABILITIES_MANIFEST=./capabilities.json npx -y threenative-engine-mcp@0.2.42 \
  engine_search_capabilities '{"situation":"particles for an explosion","scope":"mechanic"}'
```

With a tool name and JSON, the server prints one answer and exits. With no arguments, it serves MCP
over stdio. This host entry (Claude Code `.mcp.json`, Cursor, the Gemini CLI) starts it in the folder
that holds `capabilities.json`:

```json
{
  "mcpServers": {
    "threenative-engine": {
      "command": "npx",
      "args": ["-y", "threenative-engine-mcp@0.2.42"],
      "env": { "THREENATIVE_CAPABILITIES_MANIFEST": "./capabilities.json" }
    }
  }
}
```

## Every MCP server, and where it runs

Every server is a local Node process that speaks MCP over stdio. In a generated project, small
launchers inside `@threenative/core` start them, set the asset download folders and pass the Chrome
flags. With nothing installed, each one starts from npm at the version the engine pins:

| Server | Package | Start it with nothing installed |
| --- | --- | --- |
| `threenative-engine` | `threenative-engine-mcp` | `npx -y threenative-engine-mcp@0.2.42` (with the manifest above) |
| `threenative-assets` | `threenative-asset-mcp` | `npx -y threenative-asset-mcp@0.24.1` |
| `threenative-sculpt` | `threenative-sculpt-mcp` | `npx -y threenative-sculpt-mcp@0.2.4` |
| `threenative-animation` | `threenative-animation-mcp` | `npx -y threenative-animation-mcp@0.1.39` |
| `threenative-terrain` | `@threenative/terrain` | `npx -y -p @threenative/terrain@0.1.38 terrain` |
| `threenative-character` | `@threenative/metahuman@0.1.38` | `node ./node_modules/@threenative/core/mcp/character.mjs` |
| `threenative-devtools` | `chrome-devtools-mcp` | `npx -y chrome-devtools-mcp@1.11.0 --isolated --no-usage-statistics --no-performance-crux --chromeArg=--ozone-platform=x11 --chromeArg=--disable-backgrounding-occluded-windows --chromeArg=--disable-renderer-backgrounding --chromeArg=--disable-background-timer-throttling --chromeArg=--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling --chromeArg=--enable-unsafe-webgpu --chromeArg=--disable-gpu-sandbox --chromeArg=--disable-gpu-watchdog --chromeArg=--ignore-gpu-blocklist --chromeArg=--enable-features=Vulkan` |

The launcher in a generated project also sets `ASSET_DOWNLOAD_DIR=./public/assets` and
`AUDIO_DOWNLOAD_DIR=./public/audio` for `threenative-assets`. Set them yourself when you start it with
`npx`. The `--chromeArg` flags make a DevTools trace profile the real GPU adapter, not a software one.

The [MCP servers page](https://threenative.com/docs/mcp-servers/) lists every tool and its input
schema. [MCP security](security.md) covers what each server may read, write and fetch.

### What a CDN can and cannot do

A CDN serves files. These files are public, pinned to one engine version and open to cross-origin
reads, so an agent or a page can fetch them:

- `https://cdn.jsdelivr.net/npm/@threenative/core@0.3.42/capabilities.json`: every public API, with
  its import path, signature, example and constraints. The engine search reads this file.
- `https://cdn.jsdelivr.net/npm/@threenative/core@0.3.42/mcp/servers.mjs`: the server table and the
  pinned package of each server.
- `https://cdn.jsdelivr.net/npm/threenative@0.3.42/dist/threenative.mjs`: the engine and Three.js
  as one browser module (the npm package `threenative`), for a game page with no build step. See
  [Zero Build](zero-build.md). It runs a game. It does not run an MCP server.
- `https://threenative.com/llms.txt`, and every docs page as Markdown when you add `.md` to its URL.

A CDN does not run a server. An MCP server is a process: loading its JavaScript file in a browser
starts nothing. There is no hosted MCP endpoint for these servers today, so an agent that cannot
start a local process reads the manifest and the docs instead.
