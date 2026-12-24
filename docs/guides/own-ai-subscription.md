# Build with your own AI subscription

ThreeNative games are plain Three.js and TypeScript, so the coding agent you already pay for can build
one. Claude Code, Codex and opencode all work: the scaffold writes each host's MCP configuration, its
agent instructions and the discovery gate, and you build locally on your own plan.

> Did Studio send you here? Studio is paused because its shared AI quota is used up. Build on your
> own machine with your own agent until it opens again.

## Send this to your agent

Copy this prompt into Claude Code, Codex or opencode. Change step 3 to the game you want:

```text
Set up a ThreeNative game for me and build it. Docs: https://threenative.com/docs/own-ai-subscription/
1. Run `pnpm create threenative my-game --template minimal`, then `cd my-game` and `pnpm install`.
   If pnpm is missing, run `npm install -g pnpm` first.
2. Read AGENTS.md in my-game and follow it. If you cannot see the ThreeNative MCP tools, tell me to
   restart you inside the my-game folder, then continue.
3. Build this game: a small racing game with a lap counter, one rival car and a Game Over scene.
   Before you write a file, call engine_search_capabilities for each mechanic and reuse what it returns.
4. Run `pnpm typecheck` and `pnpm test`, then start `pnpm dev` and give me the local URL.
```

The rest of this page does the same steps by hand.

## Create the game

```sh
pnpm create threenative my-game --template minimal
cd my-game
pnpm install
```

`--template` picks one of the 37 templates, and `--genre mario` picks a kit by genre when you have no
template name. The default is `starter`, a game with a React HUD; `minimal` draws its HUD in the
scene. With npm, pass template flags after `--`:

```sh
npm create threenative@latest my-game -- --template minimal
cd my-game
npm install
```

## Pick the agent you already have

The install writes every host's project-scoped config. Start the agent from the game folder:

| Host | Start it with | Reads |
| --- | --- | --- |
| Claude Code | `claude` | `CLAUDE.md`, `.mcp.json`, `.claude/skills/`, `.claude/hooks/` |
| Codex | `codex` | `AGENTS.md`, `.codex/config.toml`, `.agents/skills/` |
| opencode | `opencode` | `AGENTS.md`, `opencode.json`, `.agents/skills/` |

Each host gets the same six ThreeNative MCP servers: engine, assets, sculpt, terrain, animation and
devtools. No package or server is configured by hand. The setup details for two hosts are in
[Claude Code MCP setup](claude-code-mcp.md) and [Codex MCP setup](codex-mcp.md); a host this install
does not list reads a machine-wide config only, so wire it by hand without editing another project's
configuration.

Codex asks for `/hooks` trust once before the discovery gate applies. The gate blocks a new file under
`src/` until the engine was searched for the current prompt; `TN_DISCOVERY_GATE=off` turns it off for
one session and reports the opt-out.

## Ask it to build

Start with a request that names what you want and lets the agent search the engine before it writes:

```text
Read AGENTS.md first. Build a small racing game with a lap counter, one rival car and a
Game Over scene. Before you write a file, call engine_search_capabilities for each mechanic
and use the rows it returns. Run the playtests when the build is done.
```

The generated `AGENTS.md` already tells the agent to search before writing and which built-ins to
reuse. Some hosts defer MCP tools: if the agent cannot see the servers by name, load their tools once —
in Claude Code, `ToolSearch` with
`select:mcp__threenative-engine__engine_search_capabilities,mcp__threenative-engine__engine_capability_detail`.

## Check and play it

```sh
pnpm dev
pnpm typecheck
pnpm test
pnpm exec threenative doctor --text
```

`pnpm dev` starts the Vite server in a browser with WebGPU. `pnpm test` builds the web game and runs
every scenario in `playtests/`, and `doctor` reports a missing tool, a broken server or a config it
cannot parse. `pnpm exec threenative doctor --fix` regenerates the authoring layer (`AGENTS.md`,
`CLAUDE.md`, skills, hooks and MCP configs) from the installed `create-threenative`; an edited file is
kept and listed until you pass `--force`.

## Publish a link

When the game is ready, publish it from the terminal with your own ThreeNative account:

```sh
pnpm exec threenative login
pnpm exec threenative deploy
```

The last line is the share link. [Publish a playable link](publish.md) covers the limits and the other
targets.

## Next

- [Get started](getting-started.md) — project files and your first scene
- [Agent instructions](agents.md) — the rules every agent follows here
- [Claude Code MCP setup](claude-code-mcp.md) and [Codex MCP setup](codex-mcp.md)
- [Troubleshooting](troubleshooting.md) — a tool or a playtest that will not start
