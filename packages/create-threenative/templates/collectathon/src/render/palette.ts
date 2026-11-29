// Generated for you. Keep these roles coherent when you change the look.
// The test-lab look: two metre grids carry the light, one saturated gold marks what you collect.
export const palette = {
  /** Light grid: the ground and every surface you stand on. */
  floor: 0xb4b1ae,
  /** Dark grid: tiers, walls, the moving platform: anything structural. */
  structure: 0x747578,
  /** The metre line both grids are drawn in. */
  gridLine: 0x3a3a3c,
  /** The one saturated colour: coins, gems and stars, everything the player collects. */
  accent: 0xffc93a,
  /** Distance fades into this; also the loading screen's background. */
  horizon: 0xc2def2,
  /** The sky's zenith blue; the loading screen's track. */
  sky: 0x2468d8,
} as const;

// The hero, walker and gem tints are not roles of their own: they are materials, so
// `props.ts` owns them next to the figures that wear them.
