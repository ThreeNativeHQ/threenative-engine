// Generated for you. Keep these roles coherent when you change the look.
// Neutral greys carry the light; one saturated blue marks what you can touch. The three
// mechanic roles (runner, hazard, goal) are the only other colours in the game.
export const palette = {
  /** Light grid: every surface the runner walks on. */
  floor: 0xb4b1ae,
  /** Dark grid: the rock under the route, the crates, the pole and the far cliffs. */
  structure: 0x747578,
  /** The metre line both grids are drawn in. */
  gridLine: 0x3a3a3c,
  /** The one saturated colour: coins, tokens, bonus pickups and the bonus block. */
  accent: 0x2a6cf0,
  /** The sky's own horizon: distance fades into this, and it is the loading backdrop. */
  horizon: 0xacb1c1,
  /** The runner's body: the mannequin in a dark slate, so it reads against the light floor. */
  runner: 0x3d4a5c,
  /** What hurts on contact and can be stomped: the walkers. */
  hazard: 0xd8452f,
  /** The goal flag's cloth. */
  goal: 0xf2b134,
} as const;
