import { HEAD } from "../archive.js";
import { headIndex } from "../indexed.js";

export const rfTargets = {
  eyeSpace: 185 / 387,
  noseWidth: 84 / 387,
  mouthWidth: 134 / 387,
  jawWidth: 304 / 387,
  noseLength: 142 / 307,
  mouthHeight: 196 / 307,
} as const;
export type HeadRatios = Readonly<Record<keyof typeof rfTargets, number>>;
export const studioTargets: HeadRatios = {
  eyeSpace: 0.436035,
  noseWidth: 0.269963,
  mouthWidth: 0.354774,
  jawWidth: 0.872765,
  noseLength: 0.39195,
  mouthHeight: 0.60448,
};

export function proportions(p: Float32Array, mirror: Uint16Array): HeadRatios {
  const coordinate = (id: number, axis: 0 | 1) => headIndex(p, id * 3 + axis);
  function opposite(id: number) {
    const paired = headIndex(mirror, id);
    if (paired >= HEAD || paired === id) throw new Error("Invalid RF landmark pairing");
    return paired;
  }
  const span = (id: number) => coordinate(id, 0) - coordinate(opposite(id), 0);
  const eyeLine =
    (coordinate(3896, 1) +
      coordinate(opposite(3896), 1) +
      coordinate(4009, 1) +
      coordinate(opposite(4009), 1)) /
    4;
  const width = span(9921);
  const height = eyeLine - coordinate(2977, 1);
  if (!(width > 0.05 && height > 0.04)) throw new Error("Degenerate RF head landmarks");
  const ratios = {
    eyeSpace: (span(3896) + span(4009)) / (2 * width),
    noseWidth: span(11424) / width,
    mouthWidth: span(6135) / width,
    jawWidth: span(5339) / width,
    noseLength: (eyeLine - coordinate(17148, 1)) / height,
    mouthHeight: (eyeLine - coordinate(12691, 1)) / height,
  };
  if (!Object.values(ratios).every(Number.isFinite)) throw new Error("Invalid RF head landmarks");
  return ratios;
}
