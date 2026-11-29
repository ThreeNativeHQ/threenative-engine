// Generated for you. Keep these roles coherent when you change the look.
// Neutral greys carry the light; one saturated blue marks what you can touch; near-white panels
// take a portal.
export const palette = {
  /** Light grid: the compound floor and the ground around it. */
  // Owner 2026-10-26 prefers the 7b546d6 neutral floor to the darker beige 0x98948e.
  floor: 0xb4b1ae,
  /** Dark grid: walls, door lintels, pillars — anything structural. */
  structure: 0x747578,
  /** The metre line both grids are drawn in. */
  gridLine: 0x3a3a3c,
  /** Light panels a portal sticks to. Every other surface refuses a shot. */
  marked: 0xe9e7e2,
  /** The one saturated colour: chests, dropped loot, and anything else you can touch. */
  accent: 0x2a6cf0,
  /** The sky photograph's own horizon: distance fades into this, and it is the loading backdrop. */
  horizon: 0xacb1c1,
} as const;

// The player suit and the portal colours are not roles of their own: they are materials, so
// `props.ts` owns them next to the things that wear them.
