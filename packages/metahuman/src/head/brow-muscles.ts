import { HEAD, type HeadControls, type IFaceArchive } from "./archive.js";
import { headIndex } from "./indexed.js";
import { folded } from "./tissue/folds.js";

// Reduced quasi-static model. Fibres attach to landmarks on the fitted
// neutral head. Their shortening is projected onto measured joint actions,
// keeping the full native skin weights, pose correctives and rig exports.
// Attachments and stiffnesses are design estimates, not measured physiology.
const groups: [string, string][] = [
  ["frontalMedial", "Inner lift · Frontalis"],
  ["frontalLateral", "Outer lift · Frontalis"],
  ["corrugator", "Gather · Corrugator"],
  ["depressorBrow", "Lower · Depressor"],
  ["orbitalSqueeze", "Squeeze · Orbicularis"],
];
/**
 * The eleven anatomical upper-face muscle controls.
 * @requires npm i @threenative/metahuman
 * @situation map muscle activations onto the head expression controls
 * @example const control = browMuscles[0];
 */
export const browMuscles: readonly (readonly [string, string, string])[] = [
  ...groups.flatMap(([id, label]) =>
    ["L", "R"].map((side) => [id + side, `${label} ${side}`, "Brow muscles"] as const),
  ),
  ["procerus", "Lower bridge · Procerus", "Brow muscles"],
];

const clamp = (x: unknown) => Math.max(0, Math.min(1, Number(x) || 0));
const diff = (a: number[], b: number[]) => a.map((x, i) => x - headIndex(b, i));
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * headIndex(b, i), 0);
const mix = (a: number[], b: number[], k: number) => a.map((x, i) => x + k * (headIndex(b, i) - x));
const actions = [
  "browRaiseIn",
  "browRaiseOuter",
  "browDown",
  "browLateral",
  "eyeCheekRaise",
  "eyeSquintInner",
];
const marks = [5117, 5120, 5118, 16044, 2935, 2949, 4050, 7636, 5111, 4019];

// Cache the local linear response for this identity. Evaluating just the
// new expression amounts then only needs a six-variable solve per orbit.
export function browMechanics(
  data: IFaceArchive,
  pose: (native: Float32Array, delta: Float32Array, raw: Float32Array) => Float32Array,
  toAnchor: (native: Float32Array) => Float32Array,
) {
  const db = data;
  const cache = new WeakMap<Float32Array, ReturnType<typeof calibrate>>();
  let patch: Uint32Array | undefined;
  function upperFace() {
    if (patch) return patch;
    const faces = [];
    const { triangles: t, anchor: a } = data;
    for (let k = 0; k < t.length; k += 3) {
      const i = headIndex(t, k) * 3;
      if (
        headIndex(t, k) < HEAD &&
        headIndex(t, k + 1) < HEAD &&
        headIndex(t, k + 2) < HEAD &&
        headIndex(a, i + 1) > 1.566 &&
        headIndex(a, i + 1) < 1.67 &&
        headIndex(a, i + 2) > 0.065
      )
        faces.push(headIndex(t, k), headIndex(t, k + 1), headIndex(t, k + 2));
    }
    patch = new Uint32Array(faces);
    return patch;
  }
  function calibrate(neutral: Float32Array, delta: Float32Array) {
    const base = toAnchor(neutral);
    const result = ["L", "R"].map((side) => {
      const ids = marks.map((i) => (side === "L" ? i : (db.mirror?.[i] ?? i)));
      const points = (a: Float32Array) =>
        ids.map((i) => [0, 1, 2].map((k) => 1000 * headIndex(a, i * 3 + k)));
      const p = points(base);
      const indices = actions.map((id) => db.raw.indexOf(id + side));
      const columns = indices.map((i) => {
        const raw = new Float32Array(263);
        if (i >= 0) raw[i] = 1;
        const q = points(toAnchor(pose(neutral, delta, raw)));
        return q.map((v, j) => diff(v, headIndex(p, j)));
      });
      return { side, p, indices, columns };
    });
    cache.set(delta, result);
    return result;
  }
  return (
    expr: HeadControls | undefined,
    raw: Float32Array,
    neutral: Float32Array,
    delta: Float32Array,
    overrides?: ReadonlySet<number>,
  ) => {
    if (!expr || !browMuscles.some(([id]) => clamp(expr[id]))) return;
    const geometry = cache.get(delta) ?? calibrate(neutral, delta);
    const original = raw.slice();
    for (const { side, p, indices, columns } of geometry) {
      const [inner, outer, gather, lower, ring] = groups.map(([id]) => clamp(expr[id + side])) as [
        number,
        number,
        number,
        number,
        number,
      ];
      const bridge = clamp(expr.procerus);
      if (!Math.max(inner, outer, gather, lower, ring, bridge)) continue;
      const [head, arch, tail, glabella, nose, forehead, upper, lid, cheek, canthus] = p as [
        number[],
        number[],
        number[],
        number[],
        number[],
        number[],
        number[],
        number[],
        number[],
        number[],
      ];
      const blink = raw[db.raw.indexOf(`eyeBlink${side}`)] ?? 0;
      const available = [
        inner,
        Math.max(outer, 0.42 * lower, 0.4 * bridge),
        Math.max(lower, gather, bridge),
        gather,
        ring * (1 - blink),
        ring * (1 - blink),
      ];
      const rows: { a: number[]; b: number; w: number }[] = [];
      // Linearized fibre strain along the line of action. A moving second
      // insertion (orbital sling or skin segment) uses relative travel.
      function fibre(
        start: number[],
        end: number[],
        ratio: number,
        weight: number,
        travel: (column: number[][]) => number[],
      ) {
        const line = diff(end, start);
        const length = Math.hypot(...line);
        if (length < 1) return;
        const a = columns.map((col) => dot(travel(col), line) / length);
        rows.push({ a, b: length * ratio, w: weight });
      }
      // Superior attachments follow the resting forehead height. Separate
      // vectors allow the medial and lateral regions to oppose a frown.
      const superior = (v: number[]) => [
        headIndex(v, 0),
        headIndex(forehead, 1),
        headIndex(forehead, 2),
      ];
      fibre(head, superior(head), 0.205 * inner, inner, (col) => headIndex(col, 0));
      fibre(arch, superior(arch), 0.158 * outer, outer, (col) => headIndex(col, 1));
      fibre(tail, superior(tail), 0.075 * outer, 0.55 * outer, (col) => headIndex(col, 2));
      const origin = mix(glabella, nose, 0.18);
      fibre(mix(head, arch, 0.36), origin, 0.158 * gather, 1.6 * gather, (col) =>
        mix(headIndex(col, 0), headIndex(col, 1), 0.36),
      );
      fibre(head, canthus, 0.21 * lower, lower, (col) => headIndex(col, 0));
      // Both halves share one central insertion, each supplies half of
      // the desired shortening of the nasal root.
      fibre(glabella, nose, 0.06 * bridge, 2 * bridge, (col) => headIndex(col, 3));
      fibre(tail, cheek, 0.115 * ring, ring, (col) => diff(headIndex(col, 2), headIndex(col, 8)));
      fibre(upper, lid, 0.265 * ring, ring, (col) => diff(headIndex(col, 6), headIndex(col, 7)));
      // Passive strain along the brow and restraints at the orbit.
      for (const [i, j, w] of [
        [0, 1, 0.24],
        [1, 2, 0.21],
        [0, 3, 0.18],
        [6, 7, 0.25],
      ] as const)
        fibre(headIndex(p, i), headIndex(p, j), 0, w, (col) =>
          diff(headIndex(col, i), headIndex(col, j)),
        );
      for (const [i, w] of [
        [0, 0.05],
        [1, 0.09],
        [2, 0.1],
        [3, 0.045],
        [8, 0.06],
      ] as const) {
        for (let k = 0; k < 3; k++)
          rows.push({ a: columns.map((col) => headIndex(headIndex(col, i), k)), b: 0, w });
      }
      const x = indices.map(() => 0);
      // Minimize elastic energy with nonnegative recruitment and a finite
      // budget shared with the artist's existing expression channels.
      for (let step = 0; step < 16; step++)
        for (let i = 0; i < x.length; i++) {
          if (
            !headIndex(available, i) ||
            headIndex(indices, i) < 0 ||
            overrides?.has(headIndex(indices, i))
          )
            continue;
          let force = 0;
          let stiffness = 0.48;
          for (const { a, b, w } of rows) {
            if (!w) continue;
            force += w * headIndex(a, i) * (b - dot(a, x) + headIndex(a, i) * headIndex(x, i));
            stiffness += w * headIndex(a, i) * headIndex(a, i);
          }
          x[i] = Math.min(
            headIndex(available, i),
            1 - headIndex(raw, headIndex(indices, i)),
            Math.max(0, force / stiffness),
          );
        }
      indices.forEach((id, i) => {
        if (id >= 0) raw[id] = headIndex(raw, id) + headIndex(x, i);
      });
    }
    // Preserve any pre-existing eye pose. Test the nonlinear combination,
    // including pose correctives, against the same expression without the
    // extra recruitment. Shorten the motion before a crease turns over.
    const reference = toAnchor(pose(neutral, delta, original));
    const safe = () => !folded(upperFace(), reference, toAnchor(pose(neutral, delta, raw)));
    if (safe()) return;
    const candidate = raw.slice();
    const scale = (t: number) => {
      for (let i = 0; i < raw.length; i++)
        raw[i] = headIndex(original, i) + t * (headIndex(candidate, i) - headIndex(original, i));
    };
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 7; k++) {
      const t = (lo + hi) / 2;
      scale(t);
      if (safe()) lo = t;
      else hi = t;
    }
    scale(lo);
  };
}
