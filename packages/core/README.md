# @threenative/core

## What it is

`@threenative/core` is the portable vanilla Three.js game runtime: `defineGame` wires the
renderer, fixed-step loop, scenes, lifecycle, input, state, plugins, and the build entry that
runs on web and native. It is not a visual-design system; your game owns materials, shaders,
lights, camera framing, and the look in its generated source.

## Install

Install the runtime with the Three.js version it patches:

```sh
pnpm add @threenative/core three@0.187.0
```

The install script of `@threenative/core` patches `three` and writes the MCP configs of the coding-agent
hosts into the project. pnpm 10 skips dependency install scripts: add
`"pnpm": { "onlyBuiltDependencies": ["@threenative/core"] }` to `package.json` before the install. The
first install into a project whose `package.json` does not list `@threenative/core` yet writes no MCP
configs: run `pnpm rebuild @threenative/core` (or `npm rebuild @threenative/core`) once after it. A
project from `npx create-threenative` has both already. To load the engine with no install, see
[Zero Build](https://threenative.com/docs/zero-build/) (one file, the npm package
[`threenative`](https://www.npmjs.com/package/threenative)) or
[No build step](https://threenative.com/docs/no-build/) (an import map).

## Example

In a generated `minimal` project, `src/game.ts` is a runnable game entry:

```ts
import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import type { IPhysicsContext } from "@threenative/physics";
import { rapier } from "@threenative/physics";
import config from "../threenative.config.js";
import { Play } from "./scenes/Play.js";
import type { GameState } from "./state.js";

const game = defineGame<GameState, IPhysicsContext>({
  plugins: [rapier(), playtest()],
  renderer: config.renderer,
  scenes: { play: Play },
  start: "play",
});

export default game;
```

## Licensing

The runtime and TypeScript source in this package are MIT licensed. Blender conversion is not part
of this package: `@threenative/blender-bridge` owns the GPL-2.0-or-later scripts that run inside
Blender, beside their own license text.

- [MIT License](https://github.com/ThreeNativeHQ/threenative/blob/main/LICENSE)

## Links

- [Repository](https://github.com/ThreeNativeHQ/threenative)
- [MIT License](https://github.com/ThreeNativeHQ/threenative/blob/main/LICENSE)
- Start a project with `pnpm create threenative my-game`.
- Questions and feedback: [Discord](https://discord.gg/mWxTQByxFR)
