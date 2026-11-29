# Kit notes: arena-fighter

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns the fighter simulation (`src/sim/`), the CPU (`src/sim/cpu.ts`), the camera, the HUD and every visual decision. `src/game.ts` stays portable and `src/main.ts` is the web-only React mount. The kit has no physics engine: `src/sim/` is plain TypeScript stepped once per 60 Hz tick, so a playtest can replay it exactly.

Mechanics borrow defaults from the reference cards (`engine_reference_detail`). From `bushido-blade`: `sidestep-and-run-steering`, `auto-face-opponent`, `separation-tether`, `stance-triangle`, `guard-parry-or-break`, `forced-reaction-recovery`, `jump-and-homing-leap`, `bout-end-flow`, `two-fighter-camera`, `cpu-defend-and-attack`. From `super-smash-bros-vetritheretri`: `hitstun-and-damage-levels`, hitlag (`ftparam.c:1514`) and shield stun (`ftcommon.h:241`). Each constant names its card where it is defined, in `src/sim/constants.ts`. Card units convert to metres with `UNIT = 0.00045`; 30 Hz frame counts are doubled.

## Rules and map

Controls: D (or Right) walks toward the opponent, A (or Left) holds a standing guard, S (or Down) crouches, Q (or W, Up) sidesteps into the screen and E out of it, J high, K mid, L low, I launcher, R restarts. Right and left read relative to the opponent, and the camera keeps the player on the left.

`src/sim/fighter.ts` is one fighter's mode machine (`free`, `guard`, `crouch`, `sidestep`, `attack`, `hitstun`, `blockstun`, `recoil`, `air`, `down`, `ko`). `src/sim/match.ts` is the rules: clashes, guards, hits, juggles, the round clock and the best-of-three count. `src/sim/attacks.ts` holds the four attacks as frame tables with a lane (reach, half width, height band).

- **Locked axis and sidestep**: each fighter re-aims at the other by a sixth of the turn per 30 Hz frame. An attack commits its heading when it starts, so a sidestep a quarter turn off the line leaves the lane and the swing whiffs.
- **High, mid, low**: a high passes over a crouch, a standing guard stops high and mid, a crouch stops low. When two swings meet, the stance triangle decides who recoils: high holds against mid, mid against low, low against high.
- **Guard**: only the front half is covered. A blocked hit gives blockstun and pushback, no damage.
- **Hitlag and hitstun**: both fighters freeze `damage / 3 + 5` frames. Hitstun is knockback over 1.875 and picks a light, medium, heavy or airborne reaction. Presses in the last 22 frames of a stun fire on its first free frame.
- **Launcher and juggle**: more than 32 hitstun frames launches. A hit in the air relaunches at 70 percent of the last launch, so a juggle runs out. Landing ends it and the fighter lies down.
- **Life, clock, rounds**: a KO or a timeout decides the round. A KO on the same frame goes to the CPU (player two). Two round wins take the match.

Shortfalls, no card grounds them, so the numbers are tuned for this kit: the life total (100), the round length (60 s), two wins per match, damage, knockback and frame data per attack, the sidestep length and the crouch and guard height rules. The reference has no throw, so the kit has none.

`src/sim/cpu.ts` plays through the same pad: it guards first each round, guards an attack inside 1.35 m half the time after an 8-frame delay, walks in and picks the attack whose range fits the distance. The stations (Digit1-9, Digit0) set up each mechanic in one tick and answer only under the playtest runner; delete them with the playtests that use them.

Every figure is `assets/mannequin-combat.glb`: the player blue and the CPU red through a material swap (`src/render/fighters.ts`). The arena is a grid slab on the procedural metre-grid materials.

## Portable authoring contracts

Scenes use `load`, `enter`, `update`, `exit`. Register testable entities with `ctx.entities` (`p1`, `cpu`). The scene publishes `GameState` every tick through `ctx.state.set`; `src/scenes/snapshot.ts` builds it from the match. `ctx.random` is seeded in `src/game.ts`, so the CPU repeats run to run.

`src/render/` is yours to edit. Keep the camera side-on to the axis: the kit contract row `camera-sees-subject` fails when a fighter leaves the frame.
