// Neutral test-lab surfaces. Colour identifies terrain classes, resources and factions.
export const palette = {
  terrain: {
    ground: 0x9a9da3,
    looseGround: 0xaaa396,
    water: 0x597f91,
    cliff: 0x575d64,
    unseen: 0x171c26,
    line: 0x464c55,
  },
  structure: {
    shell: 0x686e78,
    hardware: 0x434852,
    obstacle: 0x6e7179,
  },
  resources: { ore: 0x459eba, gas: 0x90ab64 },
  sky: 0x899cad,
  accent: 0xffffff,
} as const;
