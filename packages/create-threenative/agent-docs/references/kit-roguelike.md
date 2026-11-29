# Roguelike kit

Step with WASD or the arrow keys, bump a monster to strike, or press Space to wait.
Monsters act after a completed action. A wall bump leaves the turn with the player.
Step onto an item to collect it or onto stairs to descend to a newly generated floor.
Press E or F to use a carried herb or charm.
Defeat starts a fresh run on floor 1 and clears carried items.

`src/level.ts` generates seeded rooms, corridors, stairs, items, and initial monsters.
`src/scenes/Play.ts` advances the turn, handles combat and floor transitions, and publishes state to the HUD.
See `playtests/` for the input sequence and state assertions for each rule.
