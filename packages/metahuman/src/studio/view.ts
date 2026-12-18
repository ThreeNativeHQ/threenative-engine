import { studioLens } from "./optics.js";

type Point = readonly [number, number, number];

/** World-space character or landmark bounds, in metres. */
export interface IStudioBounds {
  readonly min: Point;
  readonly max: Point;
}

/**
 * Lists the portrait camera crops in presentation order.
 * @situation select an anatomical camera crop by its saved ID
 * @requires npm i @threenative/metahuman
 * @example studioCrops.includes("eyes");
 */
export const studioCrops = [
  "full",
  "far",
  "head",
  "eyes",
  "mouth",
  "torso",
  "hips",
  "handPair",
  "hands",
  "legs",
  "feet",
] as const;
export type StudioCrop = (typeof studioCrops)[number];

const composition: Record<StudioCrop, readonly [number, number, number, number]> = {
  full: [0, 0.482, 1.21, 1.25],
  far: [0, 0.482, 1.56, 1.55],
  head: [0, 0.91, 0.3, 0.38],
  eyes: [0, 0.935, 0.118, 0.066],
  mouth: [0, 0.89, 0.116, 0.077],
  torso: [0, 0.685, 0.69, 0.82],
  hips: [0, 0.51, 0.48, 0.61],
  handPair: [0, 0.48, 1.1, 0.3],
  hands: [-0.43, 0.48, 0.34, 0.38],
  legs: [0, 0.24, 0.68, 0.94],
  feet: [0, 0.06, 0.57, 0.32],
};

function boundsSize(bounds: IStudioBounds) {
  const size = [0, 1, 2].map(
    (axis) => bounds.max[axis as 0 | 1 | 2] - bounds.min[axis as 0 | 1 | 2],
  ) as [number, number, number];
  if (size.some((span) => !Number.isFinite(span) || span < 0)) {
    throw new Error("Invalid studio character bounds");
  }
  return size;
}

/**
 * Fits a frontal portrait crop using measured landmark bounds when available.
 * @situation frame an anatomical region before capturing a portrait or starting a turntable
 * @requires npm i @threenative/metahuman
 * @example const frame = frameStudioCrop("head", bodyBounds, width / height, headBounds);
 */
export function frameStudioCrop(
  crop: StudioCrop,
  body: IStudioBounds,
  aspect: number,
  region?: IStudioBounds,
  horizontalFov?: number,
) {
  const [width, height, depth] = boundsSize(body);
  if (!Object.hasOwn(composition, crop) || height <= 0) throw new Error("Invalid studio crop");
  const [offset, fraction, cropWidth, cropHeight] = composition[crop];
  const lens = studioLens(aspect, horizontalFov);
  const target: Point = region
    ? [
        (region.min[0] + region.max[0]) / 2,
        (region.min[1] + region.max[1]) / 2,
        (region.min[2] + region.max[2]) / 2,
      ]
    : [
        (body.min[0] + body.max[0]) / 2 + offset * width,
        body.min[1] + height * fraction,
        body.max[2],
      ];
  const [w, h, d] = region
    ? (boundsSize(region).map((dimension) => dimension * 1.21) as [number, number, number])
    : crop === "full" || crop === "far"
      ? ([width * cropWidth, height * cropHeight, depth] as const)
      : ([cropWidth, cropHeight, 0] as const);
  const span = Math.max(h, w / aspect, cropHeight * 0.1);
  const distance = d / 2 + span / (2 * Math.tan((lens.verticalFov * Math.PI) / 360));
  return { ...lens, target, distance };
}
