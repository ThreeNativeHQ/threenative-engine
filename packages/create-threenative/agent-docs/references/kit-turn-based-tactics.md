# Kit notes: turn-based-tactics

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns the battlefield, the turn rules, the enemy turn, the HUD and every visual decision; `src/game.ts` stays portable and `src/main.ts` is the web-only React mount. Every number comes from the UFO: Alien Invasion reference cards (`engine_reference_detail` on `ufo-alien-invasion`: `time-unit-budget`, `step-costs`, `crouch-autostand`, `view-range-cone`, `line-of-sight`, `shot-spread`, `armour-protection`, `friendly-cover`, `reaction-fire`, `team-turns`, `mission-end`, `enemy-turn-ai`); `src/tactics/rules.ts` names each constant's card and source line. One cell is one metre, so one reference world unit is 1/32 m (`UNITS`).

## Rules and map

`src/tactics/sim.ts` is the rules, with no rendering in it: `Sim` takes commands (`step`, `turn`, `setStance`, `setReaction`, `fire`, `endTurn`) and returns the events the scene plays back. A unit has a pool of 39 time units per team turn, refilled at the start of its team's turn and never carried over. A straight step costs 2, a diagonal 3, a crouched step 1.5 times that rounded down, a turn 1 however far, crouching or standing 3. A command that costs more than the unit's usable units is refused. Overwatch reserves 8 units (one snap shot); a unit on overwatch fires at any enemy that spends units in its sight, the moment that enemy's pool drops to the trigger noted when it came into view, and the trigger then drops by 8. Reaction lists clear at the end of each turn. Fire modes: snap 8 units, one bullet; burst 12 units, three.

`src/tactics/vision.ts`: a unit sees another inside a 120 degree forward cone, within 128 m, with at least one of three body rays clear from its eye (standing eye 20 units over the origin, crouched 5). Clear rays give an exposure of 0, 0.1, 0.5 or 1. `src/tactics/combat.ts`: a bullet is a traced ray with a Gaussian spread of 1.2 degrees (0.85 times crouched); the first thing it meets takes 42 plus or minus 5 damage, so cover works by geometry and a crouched unit behind a 1.2 m wall cannot be seen. The hit chance on the HUD is 10 mock bullets, seeded by the two cells. The mission ends when fewer than two teams have a unit standing, after 3 s (10 s during the enemy turn).

`src/tactics/ai.ts`: each hostile scores every cell it can reach (expected damage of a shot from there, +60 for a cell no squad unit sees, up to +20 for being near its target, a random wander bonus up to 10 with no target, -100 per hostile within 4 m), walks to the best, shoots while it has units, then sets overwatch with what is left. One hostile acts per second.

`src/level.ts` is the field as one ASCII table: `#` wall, `=` low cover, `S` and `E` the starts. `src/render/field.ts` draws it from the same boxes the rays are traced against.

Shortfalls (no card gives them; each is a named constant in `rules.ts`): hit points per unit (100), the accuracy skill to spread mapping (spread multiplier 1), the aim point (the middle of the body, else the head, else the feet), the burst spread (the snap spread), the eye height (the head height of the stance). The cards' wound, morale, armour, stun and grenade rules are not built.

## Controls and stations

Arrows/WASD (the `move` axis, one cell per press) move the cursor; Enter walks the selected unit there (the HUD shows the cost, the walk stops when an enemy comes into view); F snap, G burst at the enemy under the cursor or the nearest in sight; C crouch; O overwatch; Q/E turn; N next unit; T end turn; R restart. Every figure is `assets/mannequin-combat.glb`: squad `squadMaterial`, hostile `hostileMaterial` (`src/render/props.ts`). Clips by state: `Rifle_Idle`, `Rifle_Walk`, `Crouch_Idle_Loop` and `Rifle_Crouch_Walk` (crouched), `Rifle_Shoot`, `Rifle_Hit`, `Death01`. The Digit1-9, 0, Minus, Equal, KeyZ and KeyX keys are playtest stations (`src/stations.ts`) that place the units for one mechanic each; they answer only under the playtest runner.

## Portable authoring contracts

Scenes use `load`, `enter`, `exit`. Units have no physics body: movement is cell to cell and the rules own every position. Register testable entities with `ctx.entities` (`squad.<n>`, `hostile.<n>`); their `debug()` carries `tu`, `hp`, `stance`, `reaction`, `col`, `row`, `visible`, `clip`. The enemy turn is a timer state machine in `Play.ts`, so a seeded game replays the same enemy turn. `src/render/` is yours to edit.
