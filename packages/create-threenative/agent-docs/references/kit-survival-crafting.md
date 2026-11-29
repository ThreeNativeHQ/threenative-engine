# Kit notes: survival-crafting

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns the block table, the recipes, the grid, the player, the prowler, the HUD and every visual decision; `src/game.ts` stays portable and `src/main.ts` is the web-only React mount. Mechanics borrow their numbers from the Luanti and Minetest Game reference cards (`engine_reference_detail` on `luanti`: `dig-time-from-groups`, `dig-progress-and-reach`, `tool-wear`, `player-inventory`, `shaped-recipe-match`, `health-and-respawn`, `breath-and-drowning`, `fall-damage`, `day-night-cycle`; on `minetest-game`: `hand-dig-times`, `pickaxe-tiers`, `tool-roles-by-group`, `early-recipes`). Each constant names its card and source line where it is defined. A number no card grounds is marked `kit tuning` in a comment.

## Controls and map

WASD or arrows move; Space jumps on land and swims up in water; hold F to dig the block the blue frame marks, or to punch a prowler in front of you; hold G to place the block in hand against it; Z and X cycle all 32 pack slots, with eight shown at a time; I and K tilt the aim (default 25 degrees down); C opens the recipe grid (arrows move the cursor, E puts one item from the slot in hand or takes it back, Enter makes the result, C closes); R restarts. The Digit, Minus, Equal and Key Y/U/O/P keys are playtest stations; delete them with the playtests that use them.

The map in `src/world/voxels.ts` is a 24 by 24 plain of two soil blocks on one rock block, with a pond (two deep), a rock outcrop that holds the one ore, two stacks of trunk blocks and a tower for the fall test. Digging the ore with a rock pick wins the run. The bare hand digs soil, trunk and plank but not rock; a wooden pick digs rock but has no time for ore; a rock pick digs both. Build the pick from the recipe grid: a trunk makes 4 planks, a plank makes 4 sticks, and three planks over two sticks make a wooden pick.

## Mechanics

Dig time is the fastest tool-group time for the block's rating, divided by the level difference when it exceeds 1. Hold F: five crack stages across the dig, then a cooldown of one stage (0.3 s at most). Wear follows the card: uses triple for each level the tool is above the block. The pack is 32 slots in four hotbar pages. Stacks hold up to 99 items and fill matching stacks first. A pack with no room refuses the dig and the block stays. Health is 20. Head under water: a breath point every 2 s, damage once at 0. A landing past 14 m/s costs the excess; water is a soft landing. The clock runs 24000 units a day at 72x; night is the folded clock under 4625, where the sun, the sky light and the sky dim to 17.5 percent and prowlers spawn (3 at most, 9 to 14 m away) until the clock leaves it.

## Portable authoring contracts

Scenes use `load`, `enter`, `update`, `exit`. The grid is plain code in `src/world/`: a dug or placed block changes one byte and the next step collides with it, so no physics body is rebuilt. Register testable entities with `ctx.entities` (`player`, `prowler-N`); `input.vector("move").y` is +up, so north is `-move.y`. Prowlers act only after `ctx.startup.compileSettled`.

`src/render/` is yours to edit: the grid look, `voxelMesh.ts` (one instanced mesh per block kind) and the follow camera.
