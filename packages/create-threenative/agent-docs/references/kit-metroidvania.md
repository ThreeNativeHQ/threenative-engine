# Kit notes: metroidvania

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns the map, the player, the sentry, the HUD and every visual decision; `src/game.ts` stays portable and `src/main.ts` is the web-only React mount. Mechanics borrow their numbers from the Legacy of Kain: Soul Reaver reference cards (`engine_reference_detail` on `legacy-of-kain-soul-reaver`: `gait-ladder`, `jump-impulse`, `fall-and-glide`, `attack-chain`, `engagement-cone`, `health-planes`, `camera-follow`). Each constant names its card and source line where it is defined. The reference counts in units per 33 ms update; this kit converts at 256 units per metre (`UNITS_PER_METRE` in `src/render/camera.ts`).

## Commands and map

Controls: WASD/arrows move (stick magnitude picks walk, jog or run, at a playback rate that keeps the stride on the ground); Space jumps (the jump writes the whole velocity: 18 m/s up, 9.7 m/s forward from a run, 4.7 m/s from a walk); with the glide ability, press Space again in the air and hold it to glide (6.1 m/s forward, 2.8 m/s sink, at least 0.4 s; release drops straight down); F swings, and a second press during the swing chains the next one; E takes a pickup or saves at a save point, in reach only inside an 85 degree cone of your facing; R restarts.

The map in `src/level.ts` is one loop. The hub holds the first save point. The west hall holds the sentry. The north wing has a 2 m step that a jump clears. The gallery above leads to the glide ability. Taking it opens the gate below the gallery, which is a shortcut back to the hub. East of the hub is a 7.5 m chasm: a running jump falls short (6.2 m), a glide clears it (9.4 m). The east ledge has the second save point and the health upgrade. Saving at the east save point with both pickups held completes the map.

Health is shown in thousands of the reference's units: 100 per level, and a full-power strike costs 20. A health upgrade adds a level and refills. Falling into the pit or losing all health kills the player. After 2 s the last save point takes it back with what that save held: a pickup taken since the save is lost and is back on its pedestal (and the gate shuts again if the ability was lost). The sentry resets too. Saving refills health.

`src/entities/Player.ts` is the player state (ground, jump, fall, glide; swings and hits as one-shot clips). `src/entities/Sentry.ts` patrols the hall, closes on a player on its floor within 6 m, strikes inside its cone, staggers when hit, and goes down on the second hit. Every figure is `assets/mannequin-combat.glb`, dressed by a material swap in `src/render/props.ts`. Clips: idle `Idle_Loop`, walk `Walk_Loop`, jog `Jog_Fwd_Loop`, run `Sprint_Loop`, jump `Jump_Start`, fall `Jump_Loop`, glide `Spell_Simple_Idle_Loop`, swings `Punch_Jab` and `Punch_Cross`, take `PickUp_Table`, save `Interact`, hit `Hit_Chest`, death `Death01`. The Digit1-9 keys are playtest stations; delete them with the playtests that use them.

## Portable authoring contracts

Scenes use `load`, `enter`, `update`, `exit`; physics nodes are Godot-named and disposable; generated conventions call `GroundSnap` for floor contact and `normaliseToMetres` for model scale. Register testable entities with `ctx.entities` (`player`, `sentry`); `input.vector("move").y` is +up, so north is `-move.y`. The sentry acts only after `ctx.startup.compileSettled`, so a scenario's timings do not depend on how long the launch took.

`src/render/` is yours to edit: the grid look, the props and the follow camera. The camera stays south of the player and looks north, and the map keeps tall walls only on the north sides and the ends, with low rails on the camera side, so the kit contract row `camera-sees-subject` holds.
