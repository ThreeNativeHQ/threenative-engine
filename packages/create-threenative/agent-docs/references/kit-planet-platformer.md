# Kit notes: planet-platformer

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns the planetoids, the gravity fields, the hero's movement, the launch pads, the crawlers, the HUD and every visual decision; `src/game.ts` stays portable and `src/main.ts` is the web-only React mount. Mechanics borrow defaults from the Super Mario Galaxy 1 and 2 reference cards (`engine_reference_detail` on `super-mario-galaxy`: `gravity-point-planet`, `gravity-inverse-square-strength`, `gravity-priority-blend`, `walk-speed-inertia`, `jump-launch-and-chain`, `jump-gravity-variable-height`, `star-spin-attack`, `launch-star-capture-shoot`, `launch-star-flight-path`, `camera-planet-orbit`; on `super-mario-galaxy-2`: `gravity-facing`, `black-hole`). Each constant names its card where it is defined. One reference unit is 1 cm and one update 1/60 s (`UNIT`, `TICK` in `src/level.ts`).

## Commands and map

Controls: WASD/arrows run in the camera's ground plane; Space jumps (hold it to climb higher: gravity halves while held), and a jump within 7 updates of landing steps the three-jump chain; F (or J, or the mouse) spins: a 25-update hit window and a 79-update cooldown on the ground, cleared on takeoff, plus one lift per jump in the air; F inside a launch pad's ring captures you, winds up and flies you to the next planetoid; R restarts.

`src/level.ts` is the whole layout as tables: planetoids (centre, radius, field range, spawn point), launch pads (host, target, apex, flight time), shards, the beacon, the crawlers and the void. Edit the tables, not the builder (`src/world.ts`).

`src/sim/gravity.ts` blends the point fields: each pulls toward its centre with a 4,000,000 / d² weight from its surface (floored at one unit), fields add, and the hero takes only the direction and the strongest field. Outside every field the hero is adrift; 1.5 s adrift, or the void's 5 m sensor, is a fall-out: one life, a respawn on the last planetoid stood on (`checkpoint`), two seconds of grace. Three hits from crawlers also cost a life; zero lives ends the run.

`src/entities/Hero.ts` is the hero state machine (`ground`, `air`, `launch`, `dead`): it walks along the tangent and re-projects onto the sphere each tick, so running round a planetoid never falls off it. Every state plays a mannequin clip (`CLIPS` in `src/entities/HeroRig.ts`); the tuning lives in `src/sim/tuning.ts`, each number with its card. `src/entities/LaunchPad.ts` is the pad (`ready`, `pull`, `windUp`, `flight`, `cooldown`). `src/entities/Crawler.ts` circles its planetoid; a spin within 1.7 m knocks it out for 6 s, a touch while it walks hurts. The beacon on the far planetoid finishes the run only with every shard held and refuses a short count.

The Digit1-8 keys are playtest stations (`src/scenes/stations.ts`) that put the hero at a fixed test spot (Digit7 grants every shard but the one over the hop pole); delete them with the playtests that use them.

## Portable authoring contracts

Scenes use `load`, `enter`, `update`, `exit`; the kit has no physics dependency, because every collider is a sphere and the sim is a few lines of vector maths. Register testable entities with `ctx.entities` (`player`, `crawler.<planetoid>`, `pad.<planetoid>`); the hero's `animation` getter reports the clip for `assert.animation[]`. Crawlers act only after `ctx.startup.compileSettled`, published as `state.live`, so a scenario waits for `live` before it starts.

`src/render/` is yours to edit: the grid look, the planetoid, pad, shard, beacon, crawler and void primitives (`render/planetoids.ts`) and the planet orbit camera (`render/camera.ts`), whose up is the hero's up so the screen never rolls over a planetoid.
