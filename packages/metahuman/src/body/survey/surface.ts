import { smooth, topology } from "../../dna/mesh.js";
import type { IBodyTopology } from "../archive.js";
import { contourWeights, shapeContours } from "./contours.js";
import { fairTorso } from "./fair.js";

export const surfaceControls = [
  ["shoulderSlope", "Shoulder slope", -10, 10],
  ["shoulderLine", "Collar to shoulder", -8, 12],
  ["scapula", "Shoulder blade contour", -12, 32],
  ["backArc", "Upper back curve", -12, 18],
  ["underarm", "Underarm curve", -5, 7],
  ["shoulderBlend", "Shoulder smoothing", 0, 100, "%"],
  ["bustLift", "Bust lift", -12, 24],
  ["bustSpan", "Bust spacing", -14, 26],
  ["bustDepth", "Bust projection", -12, 12],
  ["bustFill", "Upper fullness", -8, 12],
  ["bustSize", "Bust volume", -15, 15, "%"],
  ["chestSlope", "Chest slope", -8, 24],
  ["bustCurve", "Bust curve", -6, 14],
  ["bustRound", "Bust roundness", -6, 18],
  ["chestBlend", "Chest smoothing", 0, 100, "%"],
  ["belly", "Lower abdomen", -16, 16],
  ["seatLift", "Seat lift", -12, 24],
  ["seatDepth", "Seat projection", -12, 12],
  ["hipRound", "Seat roundness", -6, 18],
  ["hipBlend", "Hip to thigh transition", -6, 16],
  ["seatBlend", "Hip smoothing", 0, 100, "%"],
  ["softness", "Surface smoothing", 0, 100, "%"],
] as const;

export type BodySurfaceControls = Partial<Record<(typeof surfaceControls)[number][0], number>>;

// Neutral-space masks never move across the mesh as the pose or section
// widths change. Use the two original tape endpoints to locate the bust.
const cache = new WeakMap<IBodyTopology, ReturnType<typeof buildPatches>>();
function buildPatches(data: IBodyTopology) {
  const { neutral: a, vertexCount, triangles } = data;
  const { neighbors, offsets } = topology(vertexCount, triangles);
  const bust = data.tapes[2];
  const center =
    bust && bust.type !== "Semantic"
      ? ((a[3 * (bust.vertices[0] as number) + 1] as number) +
          (a[3 * (bust.vertices[1] as number) + 1] as number)) /
        2
      : 1.25;
  const list = [];
  for (let v = 0; v < vertexCount; v++) {
    const i = v * 3;
    const x = Math.abs(a[i] as number);
    const y = a[i + 1] as number;
    const z = a[i + 2] as number;
    if (y < 0.63 || y > 1.49 || x > 0.26) continue;
    const front = smooth(0.026, 0.136, z);
    const back = smooth(0.015, -0.085, z);
    const chest = front * smooth(0.176, 0.117, x) * smooth(0.169, 0.035, Math.abs(y - center));
    const seat = back * smooth(0.68, 0.84, y) * smooth(1.04, 0.86, y) * smooth(0.188, 0.1, x);
    const belly = front * smooth(0.161, 0.055, x) * smooth(0.133, 0, Math.abs(y - 0.996));
    const torso = smooth(0.65, 0.85, y) * smooth(1.455, 1.34, y) * smooth(0.23, 0.144, x);
    const shoulder =
      smooth(0.255, 0.19, x) * smooth(0.098, 0.17, x) * smooth(0.09, 0.03, Math.abs(y - 1.37));
    const slope =
      smooth(0.036, 0.093, x) *
      smooth(0.164, 0.104, x) *
      smooth(1.345, 1.431, y) *
      smooth(1.47, 1.435, y);
    const area = Math.max(slope, 0.56 * torso, 0.71 * shoulder, chest, 0.85 * seat, belly);
    if (!area && !(z < 0.02 && y > 1.26 && y < 1.49 && x < 0.21)) continue;
    const weight = area * smooth(0.006, 0.045, Math.max(x, (y - 0.8) * 0.45));
    const ids: number[] = [];
    const weights: number[] = [];
    let sum = 0;
    for (let j = offsets[v] as number; j < (offsets[v + 1] as number); j++) {
      const k = 3 * (neighbors[j] as number);
      if (ids.includes(k)) continue;
      const w =
        1 /
        Math.max(
          0.001,
          Math.hypot(
            (a[k] as number) - (a[i] as number),
            (a[k + 1] as number) - y,
            (a[k + 2] as number) - z,
          ),
        );
      ids.push(k);
      weights.push(w);
      sum += w;
    }
    if (!sum) continue;
    list.push({
      i,
      ids,
      backOnly: !area,
      contours: contourWeights(x, y, z),
      weights: weights.map((w) => w / sum),
      weight,
      chest,
      seat,
      belly,
      slope,
      outward: Math.sign(a[i] as number) * smooth(0, 0.092, x),
      upper: smooth(center - 0.03, center + 0.066, y),
      dy: y - center,
    });
  }
  cache.set(data, list);
  return list;
}

// Sculpt only the surface. No change to the fitted skeleton or pose.
// Smoothing uses fixed neutral edge weights, independently per axis.
export function refineSurface(data: IBodyTopology, p: Float32Array, settings: BodySurfaceControls) {
  const values = {} as Record<(typeof surfaceControls)[number][0], number>;
  for (const [id, , min, max] of surfaceControls) {
    const n = (settings[id] as number) ?? 0;
    if (!Number.isFinite(n) || n < min || n > max) throw Error(`Invalid surface control ${id}`);
    values[id] = n * 0.001;
  }
  const {
    bustLift,
    bustSpan,
    bustDepth,
    bustFill,
    bustSize,
    seatLift,
    seatDepth,
    belly,
    softness,
    shoulderSlope,
  } = values;
  const list = cache.get(data) ?? buildPatches(data);
  for (const pt of list) {
    const { i, chest, upper, outward, dy, seat } = pt;
    shapeContours(pt, p, values);
    (p[i] as number) += chest * outward * 0.5 * bustSpan;
    (p[i + 1] as number) +=
      chest * (bustLift + dy * bustSize * 10) + seat * seatLift - pt.slope * shoulderSlope;
    (p[i + 2] as number) +=
      chest * (bustDepth + bustFill * upper + 0.55 * bustSize) -
      seat * seatDepth +
      pt.belly * belly;
  }
  if (!softness)
    return fairTorso(
      data,
      p,
      values.chestBlend * 10,
      values.seatBlend * 10,
      values.shoulderBlend * 10,
    );
  const prev = p.slice();
  const original = p.slice();
  for (let pass = 0; pass < 8; pass++) {
    prev.set(p);
    for (const { i, ids, weights, weight } of list) {
      const factor = weight * softness * 7.5;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let j = 0; j < ids.length; j++)
          sum += (prev[(ids[j] as number) + c] as number) * (weights[j] as number);
        (p[i + c] as number) += factor * (sum - (prev[i + c] as number));
      }
    }
  }
  for (const { i } of list)
    for (let c = i; c < i + 3; c++)
      p[c] = (original[c] as number) + 0.53 * ((p[c] as number) - (original[c] as number));
  fairTorso(data, p, values.chestBlend * 10, values.seatBlend * 10, values.shoulderBlend * 10);
}
