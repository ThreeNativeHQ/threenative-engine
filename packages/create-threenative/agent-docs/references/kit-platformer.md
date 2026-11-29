# Kit notes: platformer

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Overview

A mannequin runner crosses ninety-seven metres of grey-grid decks, rising islands and stompable walkers to a goal flag, in the move set of Super Mario 64 and Crash Bandicoot: a jump chain that ends in a triple jump, a crouch slide that jumps into a long jump, a ground pound that clears walkers around the landing, a wall kick between two facing walls, three hearts, five tokens and a dash. The runner is `assets/mannequin-combat.glb` and every state plays one of its clips; everything else is a primitive on the metre-grid materials. Reference cards: `sm64` `triple-jump`, `long-jump`, `ground-pound`, `wall-kick`.


## Ownership

This repository owns the route, the runner's feel, the walkers, the pickups, the HUD, and the look; `src/game.ts` is portable and React mounts from `src/main.ts`.


## Start every change

`@threenative/physics/navigation` is browser-only WASM, and this route needs no navigation: it is authored geometry, so the runner collides with exactly the triangles it sees and desktop/native stays honest.


## Commands and map

`src/entities/Runner.ts` owns movement and feel: one table of constants (`RUNNER_FEEL`) the route is balanced around, each borrowed number citing its card `file:line`, and one state machine (`RunnerState`) whose every state maps to a mannequin clip. `Walker.ts` is a stompable patrol, `Pickup.ts` a collectible; `src/level/Stage.ts` builds the route and tags the walkable meshes, `Checkpoints.ts` owns hearts and respawns; `src/render/` is ordinary Three.js: the grid materials, the sky and the primitives; `src/ui/Hud.tsx` is the one HUD. The camera and the sun are written in `afterPhysics`, never in the scene's frame function, because `moveAndSlide` only queues motion. Keep `playtests/survives.playtest.json` as smoke proof and `touch-controls.ts`/`touch-layout.ts` aligned with the native playtest. Collision is the engine's, from your geometry: `buildStaticColliders(ctx, stage.group, { predicate: (object) => object.userData.solid === true })` turns the tagged walkable meshes into fixed trimesh bodies and leaves the far cliffs out of it. A `CollisionShape3D` capsule is centred on the body's origin, so the origin is the runner's waist and its rig is pushed down by `halfHeight + radius`; forget that and the runner floats a body-length above every surface. Playtest stations (`station1`, `station2`) answer only under a playtest runner.


## Portable authoring contracts

The mannequin is scaled to 1.8 m with `normaliseToMetres` and its soles are measured onto the capsule's bottom, so the generated scale-and-snap conventions are applied by `Runner.ts` itself.

`src/render/sky.ts` is the procedural atmosphere (no photograph); `SUN_DIRECTION` aims `lighting.ts`'s authored sun.


## Optional multiplayer transport

The generated `quality.ts` uses those core defaults; game exposure policy stays in `src/render/exposure.ts`. `tonemapMode: "aces"` and `autoExposureEnabled: false` with fixed `exposure` are named overrides on the same preset.
