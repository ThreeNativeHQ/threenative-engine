// Generated for you. Keep these roles coherent when you change the look.
// Neutral greys carry the light; one saturated blue marks what you can touch; one red marks what
// hurts you. Every surface is a metre grid in one of these colours (`materials.ts`).
export const palette = {
  /** Light grid: the ground. */
  floor: 0xb4b1ae,
  /** Dark grid: walls, cliffs, anything structural. */
  structure: 0x747578,
  /** The metre line every grid is drawn in. */
  gridLine: 0x3a3a3c,
  /** The one saturated colour: chests, keys, the lock-on reticle, the heart vessel, the hero's blade. */
  accent: 0x2a6cf0,
  /** The hostiles' colour: every creature and the boss wear it, so danger reads before shape does. */
  foe: 0xd24a3c,
  /** The haze the distance fades into; the sky's bands (`C.skyHigh`, `C.skyLow`) end in it. */
  horizon: 0xacb1c1,
} as const;

/** Colours of the few things that carry their own light, and of the effects. */
export const C = {
  /** The sky's two bands; the loading screen uses them too. */
  skyHigh: 0xd2dbe6,
  skyLow: 0xa9b8c9,
  /** The hero's mannequin tint: a pale blue, so the player reads against the grey grid. */
  hero: 0x8fb2e8,
  /** The ground grid's darker cousin, for steps, rocks and plates. */
  dark: 0x5d5a52,
  /** A foe's eyes and the tell it burns before it strikes. */
  tell: 0xff3b2a,
  eye: 0xffe08a,
  /** The Warden's rune ring and the shield's block flash. */
  rune: 0x6fd6ff,
  flash: 0xfff1c2,
  /** The slash arc, the blade's glow and the embers a cut throws. */
  slash: 0xffb35a,
  ember: 0xff7a2a,
  blade: 0xd8dde3,
  /** A torch, a lamp and a mote of light. */
  lamp: 0xffd27a,
  torch: 0xffb055,
  mote: 0xd9ff7a,
  orb: 0xcfe6ff,
  heart: 0xe5484d,
  reticle: 0xffcf4a,
  /** A weak point: the one place a Thornback's cut lands. */
  weak: 0xb6ff6a,
} as const;
