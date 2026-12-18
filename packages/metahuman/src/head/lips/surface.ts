import { clamp } from "../balance/solver.js";
import { headIndex } from "../indexed.js";
import { type LipLines, curveAt, lipCurves, ordered, validateLines } from "./curves.js";
import { type ILipCrop, validateCrop } from "./detect.js";
import { lipMapHeight as height, lipMapSize, packLipMap, lipMapWidth as width } from "./map.js";

const band = height / 2;
const count = width * height;
type RGB = [number, number, number];
type Colors = [RGB, RGB];

export interface ILipLook {
  readonly lipMap: string;
  readonly lipColor: string;
  readonly lipLowerColor: string;
}

export interface ILipReliefProvider {
  /** Receive the locally estimated scalar chart and return opaque 512×256 grayscale RGBA8. */
  generate(detail: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

export interface ILipCaptureOptions {
  /** Normalized neutral U to photographed U along the four edges, from fitLips. */
  readonly registration?: LipLines;
  readonly relief?: ILipReliefProvider;
  /** Optional closed-loop renderer, returning its own image and screen-space lip trace. */
  readonly preview?: (
    look: ILipLook,
  ) => { image: ILipCrop; trace: LipLines } | Promise<{ image: ILipCrop; trace: LipLines }>;
}

const unit = (v: number) => clamp(v, 0, 1);
const byte = (v: number) => Math.round(clamp(v, 0, 255));
const ramp = (v: number) => unit(v) ** 2 * (3 - 2 * unit(v));
const hex = (rgb: RGB) => `#${rgb.map((x) => byte(x).toString(16).padStart(2, "0")).join("")}`;
const median = (xs: number[]) =>
  headIndex(
    xs.sort((a, b) => a - b),
    xs.length >> 1,
  );

function validateUnwrap(image: ILipCrop, trace: LipLines, registration?: LipLines) {
  validateCrop(image);
  validateLines(trace);
  for (const key of lipCurves) {
    if (trace[key].some(([x, y]) => x < 0 || x >= image.width || y < 0 || y >= image.height))
      throw new Error("Lip trace falls outside the photo.");
    if (!registration) continue;
    const row = registration[key];
    if (!ordered(row) || row.some(([, v], i) => i > 0 && v <= headIndex(row, i - 1)[1]))
      throw new Error("Lip registration must be monotonic.");
    for (const [point, corner] of [
      [row[0], 0],
      [row.at(-1), 1],
    ] as const) {
      if (!point || point.some((value) => Math.abs(value - corner) > 1e-7))
        throw new Error("Lip registration must anchor both corners.");
    }
  }
}

function sampleSurface(
  image: ILipCrop,
  chart: Uint8ClampedArray,
  offset: number,
  ranges: readonly (readonly [number, number])[],
  photoX: number,
  v: number,
) {
  const col = Math.min(Math.floor(photoX), image.width - 2);
  const mix = photoX - col;
  // Each source column has its own vertical bounds to keep skin and teeth outside the filter.
  for (let j = 0; j < 2; j++) {
    const [start, span] = headIndex(ranges, col + j);
    if (span <= 0) return false;
    const photoY = start + span * v;
    const row = Math.floor(photoY);
    const i = 4 * (row * image.width + col + j);
    const next = i + 4 * image.width;
    if (headIndex(image.data, i + 3) < 248 || headIndex(image.data, next + 3) < 248) return false;
    for (let c = 0; c < 3; c++) {
      const p = headIndex(image.data, i + c);
      const value = p + (photoY - row) * (headIndex(image.data, next + c) - p);
      const prior = headIndex(chart, offset + c);
      chart[offset + c] = j ? prior + mix * (value - prior) : value;
    }
  }
  chart[offset + 3] = 255;
  return true;
}

function unwrap(image: ILipCrop, trace: LipLines, registration?: LipLines) {
  validateUnwrap(image, trace, registration);
  const left = headIndex(trace.upper, 0)[0];
  const right = headIndex(trace.upper, trace.upper.length - 1)[0];
  if (right - left < 24) throw new Error("Choose a larger mouth crop for lip surface detail.");
  const chart = new Uint8ClampedArray(lipMapSize);
  const colors: Colors = [
    [0, 0, 0],
    [0, 0, 0],
  ];

  for (const side of [0, 1] as const) {
    const samples: [number[], number[], number[]] = [[], [], []];
    const top = side ? "innerLower" : "upper";
    const bottom = side ? "lower" : "innerUpper";
    const first = width * band * side;
    const ranges = Array.from({ length: image.width }, (_, x) => {
      const a = curveAt(trace[top], x);
      const b = curveAt(trace[bottom], x);
      const margin = Math.max(1, (b - a) * 0.045);
      return [a + margin, b - a - 2 * margin] as const;
    });
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const a = registration ? unit(curveAt(registration[top], u)) : u;
      const b = registration ? unit(curveAt(registration[bottom], u)) : u;
      for (let y = 0; y < band; y++) {
        const v = (y + 0.5) / band;
        const photoX = left + (right - left) * (a + (b - a) * v);
        const offset = 4 * (first + y * width + x);
        if (!sampleSurface(image, chart, offset, ranges, photoX, v)) continue;
        if (x % 3 === 0 && y % 3 === 0 && y > 16 && y < 108 && x > 72 && x < width - 72)
          samples.forEach((channel, c) => channel.push(headIndex(chart, offset + c)));
      }
    }
    if (samples[0].length < 320) throw new Error("Both lips need visible, opaque surface.");
    const color: RGB = [median(samples[0]), median(samples[1]), median(samples[2])];
    colors[side] = color;
    for (let i = first; i < first + width * band; i++) {
      const k = 4 * i;
      const v = ((Math.floor(i / width) % band) + 0.5) / band;
      const nearContact = (side ? v : 1 - v) < 0.2;
      const r = headIndex(chart, k);
      const g = headIndex(chart, k + 1);
      const neutral = r - g < 0.3 * (color[0] - color[1]);
      if (!chart[k + 3] || (nearContact && (r < 0.38 * color[0] || (neutral && g > color[1] + 20))))
        chart.set([...color, 255], k);
    }
  }
  return { chart, colors };
}

// Separable running averages on each strip keep the contact seam out of the filters.
function blur(src: Float32Array, radius: number) {
  const horizontal = new Float32Array(count);
  const output = new Float32Array(count);
  function pass(
    input: Float32Array,
    output: Float32Array,
    start: number,
    size: number,
    stride: number,
  ) {
    let sum = 0;
    for (let i = -radius; i < size; i++) {
      if (i + radius < size) sum += headIndex(input, start + (i + radius) * stride);
      if (i > radius) sum -= headIndex(input, start + (i - radius - 1) * stride);
      if (i >= 0)
        output[start + i * stride] =
          sum / (1 + Math.min(i, radius) + Math.min(size - 1 - i, radius));
    }
  }
  for (let y = 0; y < height; y++) pass(src, horizontal, y * width, width, 1);
  for (let x = 0; x < width; x++) {
    pass(horizontal, output, x, band, width);
    pass(horizontal, output, x + count / 2, band, width);
  }
  return output;
}

function fade(i: number) {
  const x = i % width;
  const y = Math.floor(i / width) % band;
  return ramp(Math.min(x, width - 1 - x) / 64) * ramp(Math.min(y, band - 1 - y) / 15);
}

function estimateSurface(chart: Uint8ClampedArray, trace: LipLines) {
  const [left, y] = headIndex(trace.upper, 0);
  const [right, bottom] = headIndex(trace.upper, trace.upper.length - 1);
  const span = right - left;
  const scale = span / (span * span + (bottom - y) ** 2);
  const fullness: number[] = [];
  const opening: number[] = [];
  for (let i = 6; i <= 18; i++) {
    const x = left + (i * span) / 24;
    const inner = curveAt(trace.innerLower, x);
    fullness.push((curveAt(trace.lower, x) - inner) * scale);
    opening.push((inner - curveAt(trace.innerUpper, x)) * scale);
  }
  const exposure = Math.max(
    ramp((median(fullness) - 0.16) / 0.1),
    0.74 * ramp(median(opening) / 0.09),
  );
  const light = new Float32Array(count);
  const red = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const k = 4 * i;
    const r = headIndex(chart, k);
    const g = headIndex(chart, k + 1);
    const b = headIndex(chart, k + 2);
    light[i] = Math.log(12 + 0.23 * r + 0.65 * g + 0.12 * b);
    red[i] = Math.log((r + 20) / (g + 20));
  }
  const local = blur(light, 4);
  const ambient = blur(light, 16);
  const chroma = blur(red, 12);
  const shine = new Float32Array(count);
  const matte = new Float32Array(count);
  const bytes = new Uint8Array(lipMapSize);
  for (let i = 0; i < count; i++) {
    const l = headIndex(light, i);
    const d = l - headIndex(ambient, i);
    const hue = headIndex(red, i) - headIndex(chroma, i);
    const wet = ramp((d - 0.015) / 0.18) * ramp((0.025 - hue) / 0.09);
    shine[i] = wet;
    matte[i] = l - wet * Math.max(0, d);
    bytes[4 * i + 1] = byte(
      128 + fade(i) * (1 - wet) * (87 * Math.tanh(5 * hue) + 48 * exposure * Math.tanh(6 * hue)),
    );
  }
  const fine = blur(matte, 1);
  const near = blur(matte, 5);
  const broad = blur(matte, 13);
  const oil = blur(shine, 3);
  for (let i = 0; i < count; i++) {
    const w = fade(i);
    const k = i * 4;
    const x = i % width;
    const sample = headIndex(fine, i);
    const across =
      x >= 10 && x < width - 10 ? 0.5 * (headIndex(fine, i - 9) + headIndex(fine, i + 9)) : sample;
    const wet = headIndex(oil, i);
    const relief =
      (0.64 * (sample - headIndex(near, i)) +
        0.36 * (sample - headIndex(broad, i)) +
        exposure * 0.22 * (sample - across)) *
      (1 - exposure * 0.89 * unit(2.5 * wet));
    bytes[k] = byte(128 + w * 102 * Math.tanh(11 * relief));
    bytes[k + 2] = byte(
      128 +
        w * (55 * Math.tanh(16 * Math.abs(headIndex(light, i) - headIndex(local, i))) - 100 * wet),
    );
    bytes[k + 3] = byte(w * 255 * wet);
  }
  return bytes;
}

function addGeneratedRelief(bytes: Uint8Array, rgba: Uint8Array) {
  if (!(rgba instanceof Uint8Array) || rgba.length !== lipMapSize)
    throw new Error("Expected a 512×256 RGBA8 lip relief.");
  const values = new Float32Array(count);
  for (const start of [0, count / 2]) {
    let tint = 0;
    let clipped = 0;
    let total = 0;
    for (let i = start; i < start + count / 2; i++) {
      const k = 4 * i;
      const r = headIndex(rgba, k);
      const g = headIndex(rgba, k + 1);
      const b = headIndex(rgba, k + 2);
      const v = (r + g + b) / 3;
      values[i] = v;
      total += v;
      tint += Math.max(r, g, b) - Math.min(r, g, b);
      if (v > 247 || v < 8 || headIndex(rgba, k + 3) < 240) clipped++;
    }
    if (tint > 4 * count || clipped > 0.025 * count || Math.abs((total * 2) / count - 128) > 52)
      throw new Error("Expected two opaque grayscale lip bands with a mid-gray base.");
  }
  const fine = blur(values, 1);
  const broad = blur(values, 7);
  const detail = fine.map((v, i) => v - headIndex(broad, i));
  for (const start of [0, count / 2]) {
    const end = start + count / 2;
    let energy = 0;
    for (let i = start; i < end; i++) energy += Math.abs(headIndex(detail, i)) * fade(i);
    const contrast = (energy * 2) / count;
    if (contrast < 0.65 || contrast > 33)
      throw new Error("Generated lip relief lacks usable detail.");
    for (let i = start; i < end; i++) {
      const k = 4 * i;
      const height = headIndex(bytes, k);
      const confidence = unit(Math.abs(height - 128) / 70);
      const signal = headIndex(detail, i) / Math.max(6, contrast * 2);
      bytes[k] = byte(height + (1 - 0.75 * confidence) * fade(i) * 64 * Math.tanh(signal));
    }
  }
}

/**
 * Estimate and encode the two-strip lip material chart and editable base colors from a portrait.
 * @situation recover lip relief, pigment, roughness and wetness without storing portrait pixels
 * @requires npm i @threenative/metahuman
 * @example const look = await captureLipMap(photo, trace, { registration: fit.registration });
 */
export async function captureLipMap(
  image: ILipCrop,
  trace: LipLines,
  options: ILipCaptureOptions = {},
): Promise<ILipLook> {
  const { chart, colors } = unwrap(image, trace, options.registration);
  const bytes = estimateSurface(chart, trace);
  if (options.relief) addGeneratedRelief(bytes, await options.relief.generate(bytes.slice()));
  const lipMap = packLipMap(bytes, options.relief ? "generated" : "photo");
  const look = ([upper, lower]: Colors) => ({
    lipMap,
    lipColor: hex(upper),
    lipLowerColor: hex(lower),
  });
  if (!options.preview) return look(colors);
  let trial = colors;
  let best = trial;
  let score = Number.POSITIVE_INFINITY;
  for (let pass = 0; pass < 3; pass++) {
    const rendered = await options.preview(look(trial));
    const measured = unwrap(rendered.image, rendered.trace).colors;
    const errors = colors.map((rgb, band) =>
      rgb.map((channel, c) => channel - headIndex(headIndex(measured, band), c)),
    );
    const nextScore = errors.flat().reduce((sum, value) => sum + Math.abs(value), 0) / 6;
    if (nextScore >= score) break;
    best = trial;
    score = nextScore;
    if (score < 4) break;
    trial = trial.map((rgb, band) =>
      rgb.map((v, c) => byte(v + clamp(headIndex(headIndex(errors, band), c), -24, 24))),
    ) as Colors;
  }
  return look(best);
}
