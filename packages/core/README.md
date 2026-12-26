# @threenative/core

## What it is

`@threenative/core` is the portable vanilla Three.js game runtime: `defineGame` wires the
renderer, fixed-step loop, scenes, lifecycle, input, state, plugins, and the build entry that
runs on web and native. It is not a visual-design system; your game owns materials, shaders,
lights, camera framing, and the look in its generated source.

## Install

Start from `create-threenative`. It installs this package and wires the engine, the build, the asset
cook, the MCP servers, the agent instructions and the playtests:

```sh
pnpm create threenative my-game
```

`@threenative/core` does not install on its own. In a project that `create-threenative` did not make,
the install stops with `TN_SCAFFOLD_REQUIRED`. When the package manager skips install scripts, as
pnpm 10 does, `game.start()` stops with `TN_CONFIG_MISSING`. For existing game code, scaffold a
project first, then move the code into its `src/`.

The one route with no scaffold is a one-file HTML page with no npm install:
[Zero Build](https://threenative.com/docs/zero-build/) (the npm package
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
