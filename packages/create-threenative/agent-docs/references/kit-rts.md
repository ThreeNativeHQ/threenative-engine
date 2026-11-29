# Kit notes: rts

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

ThreeNative owns bootstrap, renderer, fixed-step loop, input, loading, and the state bridge. This repository owns the rules in `src/sim/`, every visible choice in `src/render/`, the scene in `src/scenes/`, and the HUD in `src/ui/`; `src/game.ts` is portable and React mounts from `src/main.ts`. Nothing in `@threenative/*` reads or chooses their appearance, and this kit loads no physics plugin: `src/sim/` does its own collision and A*, which is what makes a match replayable and headless-testable.


## Start every change

`@threenative/physics/navigation` is browser-only WASM; use portable `ctx`/Three.js for this cross-target template.


## Commands and map

`src/sim/` is the whole ruleset — terrain, A*, economy, construction, production, research, combat, vision and a four-state AI — plain TypeScript with no renderer import, so it runs headless in `pnpm test` and replays from a seed. `src/scenes/Play.ts` steps it on a 0.05 s accumulator inside the engine's frame and reads every gesture through `ctx.input`; `src/render/` draws it (terrain displaced by the simulation's own `terrainHeight`, instanced models per (type, team), selection rings and health bars, fog of war in the terrain material); `src/ui/` is the HUD, the minimap and the command panel, where every order starts as a named intent the scene resolves. `playtests/survives.playtest.json` is the durable smoke proof; `rts-orders`, `rts-build`, `rts-train`, `rts-attack`, `rts-ai-attack`, `rts-pause`, `rts-zoom` and `performance` cover core play. The added scenarios prove terrain speed, group orders, research, fog of war and infantry clips.


## Portable authoring contracts

A scene that returns a frame function from `enter()` gets that function instead of `update()`, and it runs on the fixed step, not once per drawn frame: put per-frame work there, and do not expect a variable frame delta.

The kit pins `renderer.resolutionScale: 1` to keep infantry, bars and rings readable at wide zoom. The procedural atmosphere in `src/render/sky.ts` lights the test lab, and core supplies filmic tone mapping and metered exposure. `src/render/materials.ts` makes the metre grid and combines it with the simulation's fog raster. Buildings, vehicles, obstacle footprints and resources use primitives. Rifle infantry and repair units share `assets/mannequin-combat.glb` and select their clips in `src/entities/Infantry.ts`.


## Budget real time for the look

It is a scene-shape verdict, so answer it by moving the draw and object counts, not the engine. `npx threenative doctor` repeats the last verdict; `TN_FRAME_SPANS=1` adds the render phase's own span tree. The cheapest static object is one whose transform you never write, so do not touch a transform you do not need to; `markStatic(root)` freezes a subtree that is sure of and `invalidateStatic(object)` announces a write inside one. The terrain here is the one such subtree. The battlefield's other cost is its *materials*: every distinct material configuration compiles at boot, and boot is what a commander waits through.


## Optional multiplayer transport

`src/render/exposure.ts` supplies the enabled game-owned meter policy through `exposurePolicy` in `quality.ts`.
