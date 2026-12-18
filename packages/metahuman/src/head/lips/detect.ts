import { headIndex } from "../indexed.js";
import {
  type LipLines,
  type LipPoint,
  curveAt,
  lipCurves,
  ordered,
  validateLines,
} from "./curves.js";

/** An RGBA8 crop with both mouth corners visible, indexed from the top left. */
export interface ILipCrop {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface ILipLandmarkProvider {
  /** MediaPipe face indices, normalized to image width and height, with a top-left origin. */
  detect(
    crop: ILipCrop,
  ):
    | readonly { readonly x: number; readonly y: number }[]
    | undefined
    | Promise<readonly { readonly x: number; readonly y: number }[] | undefined>;
}

const rings = {
  upper: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291],
  innerUpper: [61, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 291],
  innerLower: [61, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 291],
  lower: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291],
} as const;

interface IRegion {
  left: number;
  right: number;
  top: number;
  bottom: number;
  score: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function invalidOutline() {
  return new Error(
    "No reliable lip outline. Crop closely around one mouth with both corners visible.",
  );
}

function findPigment(width: number, height: number, chroma: Float32Array): IRegion {
  const sample = [];
  for (let i = 0; i < chroma.length; i += 7) sample.push(chroma[i] as number);
  sample.sort((a, b) => a - b);
  const base = sample[Math.floor(sample.length * 0.5)] as number;
  const high = sample[Math.floor(sample.length * 0.95)] as number;
  if (high - base < 0.055) throw invalidOutline();

  const threshold = base + 0.45 * (high - base);
  const queue = new Int32Array(chroma.length);
  const seen = new Uint8Array(chroma.length);
  const regions: IRegion[] = [];
  let size = 0;
  function enqueue(index: number) {
    if (seen[index] || !((chroma[index] as number) >= threshold)) return;
    seen[index] = 1;
    queue[size++] = index;
  }

  for (let i = 0; i < chroma.length; i++) {
    size = 0;
    enqueue(i);
    if (!size) continue;
    let left = width;
    let right = 0;
    let top = height;
    let bottom = 0;
    for (let cursor = 0; cursor < size; cursor++) {
      const index = queue[cursor] as number;
      const x = index % width;
      const y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (x > 0) enqueue(index - 1);
      if (x < width - 1) enqueue(index + 1);
      if (y > 0) enqueue(index - width);
      if (y < height - 1) enqueue(index + width);
    }
    const span = right - left;
    const depth = bottom - top;
    if (
      span < Math.max(28, width * 0.22) ||
      depth < span * 0.075 ||
      depth > span * 0.88 ||
      size < 0.012 * width * height ||
      left < 1 ||
      right >= width - 1 ||
      top < 1 ||
      bottom >= height - 1 ||
      size > 0.95 * (span + 1) * (depth + 1)
    )
      continue;
    const score = size / (1 + Math.hypot((left + right) / width - 1, (top + bottom) / height - 1));
    regions.push({ left, right, top, bottom, score });
  }
  const [best, second] = regions.sort((a, b) => b.score - a.score);
  if (!best) throw invalidOutline();
  if (!second) return best;

  // A dark contact line can disconnect the upper and lower pigment bands.
  const span = best.right - best.left;
  const top = Math.min(best.top, second.top);
  const bottom = Math.max(best.bottom, second.bottom);
  if (
    Math.abs(best.left - second.left) < 0.12 * span &&
    Math.abs(best.right - second.right) < 0.12 * span &&
    bottom - top < 0.8 * span
  ) {
    return {
      left: Math.min(best.left, second.left),
      right: Math.max(best.right, second.right),
      top,
      bottom,
      score: best.score,
    };
  }
  if (second.score > 0.65 * best.score) throw invalidOutline();
  return best;
}

export function validateCrop({ data, width, height }: ILipCrop) {
  if (
    !Number.isSafeInteger(width) ||
    width < 32 ||
    !Number.isSafeInteger(height) ||
    height < 16 ||
    !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
    data.length !== width * height * 4
  )
    throw new Error("Invalid RGBA8 mouth crop.");
}

/**
 * Trace the outer lip rims and the open aperture or closed contact line in an RGBA8 mouth crop.
 * @situation detect lip contours from a tight mouth crop without a face landmark model
 * @requires npm i @threenative/metahuman
 * @constraint both corners must be visible and the lip pigment must contrast with surrounding skin
 * @example const { open, upper, innerUpper, innerLower, lower } = traceLipPixels(mouthCrop);
 */
export function traceLipPixels({ data, width, height }: ILipCrop) {
  const crop = { data, width, height };
  validateCrop(crop);
  return tracePixels(crop);
}

function tracePixels({ data, width, height }: ILipCrop, seed?: LipLines) {
  const chroma = new Float32Array(width * height);
  const light = new Float32Array(chroma.length);
  for (let i = 0; i < chroma.length; i++) {
    const r = data[i * 4] as number;
    const g = data[i * 4 + 1] as number;
    const b = data[i * 4 + 2] as number;
    chroma[i] =
      (data[i * 4 + 3] as number) < 128 ? 0 : clamp((r + b - 2 * g) / (r + 35), -0.35, 0.9);
    light[i] = (0.4 * r + 0.45 * g + 0.15 * b) / 255;
  }
  const seedLeft = seed && headIndex(seed.upper, 0);
  const seedRight = seed && headIndex(seed.upper, seed.upper.length - 1);
  const crop =
    seedLeft && seedRight
      ? { left: seedLeft[0], right: seedRight[0], top: 0, bottom: height - 1 }
      : findPigment(width, height, chroma);
  const span = crop.right - crop.left;
  const step = Math.max(1, Math.round(0.013 * span));
  function read(field: Float32Array, x: number, y: number) {
    const row = clamp(Math.round(y), 0, height - 1) * width;
    const col = clamp(Math.round(x), 0, width - 1);
    return (
      (2 * (field[row + col] as number) +
        (field[row + Math.max(0, col - step)] as number) +
        (field[row + Math.min(width - 1, col + step)] as number)) *
      0.25
    );
  }

  function peak(start: number, end: number, score: (y: number) => number) {
    let best = clamp(Math.round(start), 0, height - 1);
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let y = best; y <= Math.min(height - 1, Math.round(end)); y++) {
      const value = score(y);
      if (value > bestScore) {
        best = y;
        bestScore = value;
      }
    }
    return best;
  }

  function corner(x: number, inward: number, hint?: number) {
    const col = x + inward * 0.012 * span;
    return peak(
      hint === undefined ? crop.top : hint - 0.075 * span,
      hint === undefined ? crop.bottom : hint + 0.075 * span,
      (y) =>
        0.4 * read(chroma, col, y) -
        read(light, col, y) -
        (hint === undefined ? 0 : 10 * ((y - hint) / span) ** 2),
    );
  }

  const left = corner(crop.left, 1, seedLeft?.[1]);
  const right = corner(crop.right, -1, seedRight?.[1]);
  if (Math.abs(right - left) > span * 0.75) throw invalidOutline();
  const columns = Array.from({ length: 31 }, (_, index) => {
    const t = (index + 1) / 32;
    const x = crop.left + t * span;
    const center = left + (right - left) * t;
    const arc = (4 * t * (1 - t)) ** 0.75;
    const cornerMean = (left + right) / 2;
    let top = seed ? curveAt(seed.upper, x) : center + (crop.top - cornerMean) * arc;
    let bottom = seed ? curveAt(seed.lower, x) : center + (crop.bottom - cornerMean) * arc;
    const mid = seed
      ? (curveAt(seed.innerUpper, x) + curveAt(seed.innerLower, x)) / 2
      : top + 0.54 * (bottom - top);
    const c = (y: number) => read(chroma, x, y);
    const l = (y: number) => read(light, x, y);

    const half = Math.max(step, Math.min(0.11 * span, 0.4 * (bottom - top)));
    const seam = peak(
      mid - half,
      mid + half,
      (y) => -l(y) + 0.42 * (l(y + 2 * step) - l(y - step)) - 4 * ((y - mid) / span) ** 2,
    );
    const radius = Math.min((seed ? 0.09 : 0.14) * span, Math.max(3 * step, 0.55 * (bottom - top)));
    function rim(estimate: number, side: 1 | -1) {
      const start = side === 1 ? estimate - radius : Math.max(seam + step, estimate - radius);
      const end = side === 1 ? Math.min(seam - step, estimate + radius) : estimate + radius;
      const d = step * side * 1.5;
      const edge = peak(
        start,
        end,
        (y) =>
          0.65 * (c(y + d) - c(y - d)) +
          0.35 * (c(y + side) - c(y - side)) +
          0.18 * (l(y - d) - l(y + d)) -
          10 * ((y - estimate) / span) ** 2,
      );
      const spread = Math.max(0, c(edge + d) - c(edge - d));
      const narrow = Math.max(0, c(edge + side) - c(edge - side));
      const softness = clamp(1 - narrow / Math.max(0.02, spread), 0, 1);
      return clamp(
        edge + side * step * softness * (0.45 + 1.25 * Math.abs(2 * t - 1)),
        0,
        height - 1,
      );
    }

    top = Math.min(rim(top, 1), seam);
    bottom = Math.max(rim(bottom, -1), seam);
    const contrast =
      (c(top + step) - c(top - 2 * step) + c(bottom - step) - c(bottom + 2 * step)) / 2;
    const shelf = peak(
      Math.max(bottom - 5 * step, seam + 0.6 * (bottom - seam)),
      bottom,
      (y) => l(y - step) - l(y + step),
    );
    if (l(shelf - step) - l(shelf + step) > 0.13 && l(bottom + 3 * step) > l(shelf + step) - 0.03)
      bottom = Math.min(bottom, shelf + step * 0.5);

    const enamel = (y: number) => l(y) > 0.62 && Math.abs(c(y)) < 0.085;
    // Chroma locates the lip shelves even when enamel or gloss is brighter.
    const lipShelf = (y: number) => (enamel(y) ? Number.NEGATIVE_INFINITY : c(y));
    const upperLight = l(peak(top + step, seam - step, lipShelf));
    const lowerLight = l(peak(seam + step, bottom - step, lipShelf));
    const dark = 0.74 * Math.min(upperLight, lowerLight);
    function enamelEdge(y: number, side: 1 | -1) {
      let edge = y;
      while (edge + side > top + step && edge + side < bottom - step && enamel(edge + side))
        edge += side;
      return edge;
    }

    // Seed from neutral enamel if it fills the center. Also bridge tooth bands
    // attached to either edge of a dark aperture, where teeth often sit high.
    const middle = Math.round(mid);
    const first = enamelEdge(middle, -1);
    const last = enamelEdge(middle, 1);
    const toothAtCenter =
      middle > top + step && middle < bottom - step && enamel(middle) && last - first >= 2 * step;
    function apertureEdge(start: number, side: 1 | -1) {
      const darkEdge = (from: number) => {
        let y = from;
        while (y + side > top && y + side < bottom && l(y + side) < dark) y += side;
        return y;
      };
      const edge = darkEdge(start);
      // Horizontal smoothing can leave one mixed pixel between shadow and enamel.
      const adjacent = edge + side;
      const startOfTooth = enamel(adjacent) ? edge : adjacent;
      const tooth = enamelEdge(startOfTooth, side);
      return Math.abs(tooth - startOfTooth) > 2 * step ? darkEdge(tooth) : edge;
    }
    const up = apertureEdge(toothAtCenter ? first : seam, -1);
    const down = apertureEdge(toothAtCenter ? last : seam, 1);
    const contact = clamp(
      seam + 0.5 * step * clamp((l(seam + 2 * step) - l(seam) - 0.16) * 4, 0, 1),
      top,
      bottom,
    );
    return { x, top, bottom, up, down, contact, contrast };
  });

  const clear = columns.filter(({ contrast }) => contrast > 0.045).length / columns.length;
  const thickness =
    columns.reduce((sum, { top, bottom }) => sum + bottom - top, 0) / columns.length;
  if (thickness < 0.055 * span || thickness > 0.65 * span || clear < 0.18) throw invalidOutline();
  const open = columns.filter(({ up, down }) => down - up > span * 0.045).length >= 5;

  function path(field: "top" | "bottom" | "up" | "down" | "contact"): LipPoint[] {
    const points: LipPoint[] = [[crop.left, left]];
    for (let i = 1; i < columns.length; i += 2) {
      const current = columns[i] as (typeof columns)[number];
      const previous = columns[i - 1] as (typeof columns)[number];
      const next = columns[i + 1] as (typeof columns)[number];
      points.push([current.x, (previous[field] + 2 * current[field] + next[field]) / 4]);
    }
    points.push([crop.right, right]);
    return points;
  }

  return {
    open,
    confidence: clamp((seed ? 0.56 : 0.32) + 0.37 * clear, 0, 0.95),
    upper: path("top"),
    innerUpper: path(open ? "up" : "contact"),
    innerLower: path(open ? "down" : "contact"),
    lower: path("bottom"),
  };
}

/**
 * Detect lip contours from caller-provided face landmarks or chromatic mouth pixels.
 * @situation locate the lips in a portrait using an externally hosted MediaPipe detector
 * @requires npm i @threenative/metahuman
 * @example const trace = await detectLip(photo, { detect: pixels => faceLandmarks(pixels) });
 */
export async function detectLip(crop: ILipCrop, provider?: ILipLandmarkProvider) {
  validateCrop(crop);
  const points = await provider?.detect(crop);
  if (!points) return tracePixels(crop);
  const seed = {} as Record<keyof LipLines, LipPoint[]>;
  for (const key of lipCurves) {
    const path: LipPoint[] = [];
    for (const id of rings[key]) {
      const point = points[id];
      if (!point || !(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1))
        return tracePixels(crop);
      path.push([point.x * (crop.width - 1), point.y * (crop.height - 1)]);
    }
    if (headIndex(path, 0)[0] > headIndex(path, path.length - 1)[0]) path.reverse();
    if (!ordered(path)) return tracePixels(crop);
    seed[key] = path;
  }
  const left = headIndex(seed.upper, 0);
  const right = headIndex(seed.upper, seed.upper.length - 1);
  const span = right[0] - left[0];
  if (span < 20 || Math.abs(right[1] - left[1]) > 0.75 * span) return tracePixels(crop);
  try {
    validateLines(seed);
  } catch {
    return tracePixels(crop);
  }
  try {
    const trace = tracePixels(crop, seed);
    validateLines(trace);
    return trace;
  } catch {
    // Landmarks remain useful when pigment does not localize a reliable edge.
    const open =
      Array.from({ length: 31 }, (_, i) => left[0] + ((i + 1) * span) / 32).filter(
        (x) => curveAt(seed.innerLower, x) - curveAt(seed.innerUpper, x) > 0.045 * span,
      ).length >= 5;
    if (!open) {
      seed.innerUpper = seed.innerUpper.map(([x, y]) => [x, (y + curveAt(seed.innerLower, x)) / 2]);
      seed.innerLower = seed.innerUpper;
    }
    return { ...seed, open, confidence: 0.56 };
  }
}
