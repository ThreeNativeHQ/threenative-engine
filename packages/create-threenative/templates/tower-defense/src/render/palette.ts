// The board and machinery share a neutral grid. Accent colours identify each role.
export const palette = {
  world: {
    horizon: 0xa7b7c7,
    backdrop: 0x17212b,
    grid: { base: 0xf1f1f1, line: 0x747d87 },
    slabBase: 0x666c75,
    slabTop: 0xb2b7bd,
    road: 0x626d78,
    pad: 0x828e9a,
    padMark: 0xe2ecf4,
  },
  model: {
    body: 0xa0a9b2,
    dark: 0x46505c,
    metal: 0x647385,
    goal: 0x62c5a2,
  },
  towers: {
    arc: 0xb1a0ef,
    cryo: 0x7acddb,
    mortar: 0xf18c6d,
    sentry: 0xe9c46a,
  },
  enemies: {
    bulwark: 0xb388b8,
    runner: 0xe9b85e,
    skitter: 0xdc7964,
    titan: 0xe76d68,
  },
  effects: {
    barFull: 0xa8e06e,
    barChilled: 0x7acddb,
    barEmpty: 0x151c22,
    strike: 0xffd9a0,
    padHover: 0xc3e7ff,
  },
  accent: 0xc3e7ff,
} as const;
