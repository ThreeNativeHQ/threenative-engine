# Kit notes: portal-puzzle

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns the test chamber, the portal rules, the cube, the button, the door, the HUD and every visual decision; `src/game.ts` stays portable and `src/main.ts` is the web-only React mount. The portal mechanics borrow their numbers from the GlPortal reference cards (`engine_reference_detail` on `glportal`: `portal-fire-channels`, `portal-shot-raycast`, `portal-surface-placement`, `portal-floor-ceiling-tilt`, `portal-trigger-volume`, `portal-uncollider`, `portal-camera-transform`, `portal-open-animation`, `portal-pair-slots`, `portal-overlay-draw`). The carry limits come from `half-life-2` `hand-pickup-throw`, the air control from `quake` `air-control`, the door's open fraction from `goldeneye-007-007` `door-state-machine` and the reset from `crash-bandicoot` `checkpoint-respawn`. Each constant names its card where it is defined.

## Commands and map

Controls: WASD/arrows move relative to the lens; the mouse turns the lens (click the canvas to capture it); left click or Q fires portal 1, right click or E fires portal 2; Space jumps (1.1 m, too short for the pit); F picks up the cube within 1.6 m and drops it again; R restarts. A shot is one ray from the camera through the crosshair: a light panel takes the portal, any other surface refuses it, and a portal too close to the other one on the same panel is refused too. A second shot into the same slot moves that end.

`src/level.ts` is the whole layout as tables: floors, walls, the pit and its kill height, the marked panels (`MARKED_PANELS`, each a rectangle with an outward normal), and the spawn, cube, button, door and exit anchors. `src/render/chamber.ts` turns it into meshes and colliders; edit the tables, not the builder.

`src/rules/portals.ts` is pure: `panelAt` finds the marked panel under a hit, `fitPortal` fits the 1 by 2 m frame inside it (a wall portal rests on its panel's bottom edge so the player can walk in, a floor portal lies along the shooter's heading), `entering` tests the trigger box (the portal scale over 1.15, 0.5 m deep), and `throughPosition` and `throughDirection` carry a body through the half turn. A velocity carried through keeps its speed, so a fall into a floor portal comes out of a wall portal at the same speed. Either end leads anywhere only while both are placed. A 0.2 s guard after each pass stops a body bouncing straight back.

`src/entities/Player.ts` is the mannequin on a capsule: ground speed eases toward the stick, air steering only tops up to a small cap so momentum dominates a flight, and the clips follow the state (idle, jog, jump, fall, land, cast on a shot, pick up, a two-handed hold while carrying). `src/entities/Cube.ts` is a kinematic box the scene moves: free, it falls onto the first floor below and passes through portals; carried, it rides in front of the chest and drops when a wall closes the hold to under 0.55 m. `src/entities/Door.ts` accelerates its open fraction toward the button's request and holds still rather than close on anything under it. A fall below `KILL_Y` sends the player to the spawn, and a cube in the hands back to its spot.

The Digit1-9 keys are playtest stations (`src/stations.ts`) that set up one mechanic in a tick; delete them with the playtests that use them.

## Portable authoring contracts

Scenes use `load`, `enter`, `update`, `exit`; physics nodes are Godot-named and disposable; generated conventions call `GroundSnap` for floor contact and `normaliseToMetres` for authored model scale. Register testable entities with `ctx.entities` (`player`, `cube`, `door`); `input.vector("move").y` is +up, so forward along the lens is `-move.y` in world z at yaw 0. `ctx.random` is seeded in `src/game.ts`.

`src/render/` is yours to edit: the grid look, the marked panel colour (`palette.marked`), the portal rims (`createPortal`), and the shoulder camera rig. The portal sheets are a flat glow: the view through a portal is not rendered. Keep the crosshair at the centre of the screen: the shot follows it.
