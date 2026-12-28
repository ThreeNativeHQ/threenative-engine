/** Camera per volumetric effect: eye, target and vertical field of view, in metres and degrees. */
export interface IVolumePose {
  readonly eye: readonly [number, number, number];
  readonly at: readonly [number, number, number];
  readonly fov: number;
}

/** The donor's reference framing for a flame that is `h` metres tall. */
const flame = (h: number): IVolumePose => ({
  eye: [0.13 * h, 0.65 * h, 1.93 * h],
  at: [0, h * 0.4, 0],
  fov: 36,
});

/** A side view of a plume that is `h` metres long. */
const jet = (h: number): IVolumePose => ({
  eye: [0.35 * h, 0.62 * h, 1.45 * h],
  at: [0, h * 0.42, 0],
  fov: 36,
});

export const VOLUME_POSES = {
  campfire: flame(1.31),
  torch: flame(0.63),
  stove: flame(0.47),
  forge: flame(0.46),
  wall: { eye: [1.4, 2.4, 9.5], at: [0, 1.25, 0], fov: 40 },
  candle: flame(0.0352),
  match: flame(0.041),
  lighter: flame(0.036),
  lamp: flame(0.057),
  burner: { eye: [0.05, 0.11, 0.2], at: [0, 0.012, 0], fov: 36 },
  balloon: flame(2.9),
  dragon: flame(6.7),
  witchfire: flame(1.12),
  arc: flame(0.046),
  afterburner: jet(6.7),
  methalox: jet(7.6),
  vacuum: jet(9.7),
  hall: jet(2.68),
  lava: { eye: [2.6, 4.4, 8.6], at: [0, 0.6, -0.6], fov: 38 },
  ashflow: { eye: [24, 15, 27], at: [0, 6, -1], fov: 42 },
  forestfire: { eye: [15, 11, 25], at: [0, 1.5, 0], fov: 40 },
  cityfire: { eye: [15, 11, 25], at: [0, 1.5, 0], fov: 40 },
  magma: { eye: [1.2, 3.6, 7.4], at: [0, 0.2, 0], fov: 38 },
  smoke: { eye: [0, 2, 330], at: [12, 58, 0], fov: 30 },
} as const satisfies Record<string, IVolumePose>;

export type VolumeId = keyof typeof VOLUME_POSES;
