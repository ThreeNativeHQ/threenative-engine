/**
 * Exact four-influence skin weight reduction for portable game rigs.
 *
 * Ported from Humanoit's `src/rig/reduce.js` (MIT, see THIRD_PARTY_NOTICES.md). A vertex may
 * carry more than four influences in the authored rig; a WebGL/WebGPU 4-weight export keeps only
 * four. Choosing the four that minimise the animated-surface fit is a small constrained quadratic
 * program: minimise `w'Gw` over the probability simplex with support at most four. The exact
 * solver below eliminates the first weight and uses Schur complements of each leading minor to
 * enumerate every support of size one through four, including boundary optima.
 */

/** Maximum influences considered per vertex, matching the upstream solver workspace. */
export const REDUCE_LIMIT = 24;
/** Regularisation toward the authored body weights at neck seams. */
export const NECK_SEAM_PENALTY = 250;

/** One `[boneIndex, weight]` skin influence. */
export type WeightInfluence = readonly [bone: number, weight: number];

/** Optional hook that blends in a per-vertex target influence set captured before reduction. */
export interface IWeightMetric {
  mix(index: number, full: readonly WeightInfluence[]): readonly WeightInfluence[];
  add(
    index: number,
    all: readonly WeightInfluence[],
    n: number,
    gram: Float64Array,
    factor: number,
  ): void;
}

/** Everything the QP reducer needs for one mesh, already in world/skin space. */
export interface IReduceWeightsInput {
  /** Rest vertex positions in metres, xyz interleaved. */
  readonly vertices: ArrayLike<number>;
  /** Full per-vertex influence lists. */
  readonly influences: readonly (readonly WeightInfluence[] | undefined)[];
  /**
   * Per-bone pose displacement matrices: `bone * 12 * poseCount + pose * 12 + row * 4` holds one
   * row-major 3×4 matrix over the rest identity, in millimetres, matching Humanoit's layout.
   */
  readonly poseWorld: ArrayLike<number>;
  readonly poseCount: number;
  /** Number of body bones; joints below this index are body, above are facial. */
  readonly bodyBoneCount: number;
  /** Vertices below this count are the facial head surface; defaults to zero. */
  readonly headVertexCount?: number;
  /** Desired per-pose displacement, `vertex * 3 * poseCount + pose * 3 + axis`. */
  readonly reference?: ArrayLike<number>;
  readonly lambda?: number;
  readonly fit?: number;
  readonly metric?: IWeightMetric;
  readonly progress?: (fraction: number) => void | Promise<void>;
}

/** The reduced rows and counts from one reduction pass. */
export interface IReduceWeightsResult {
  readonly changed: number;
  readonly omitted: number;
  /** Reduced influences (at most four, descending) per reduced vertex; undefined when skipped. */
  readonly weights: readonly (readonly WeightInfluence[] | undefined)[];
}

/**
 * Solves `min w'Gw` subject to `sum(w) = 1`, `w >= 0` and at most four nonzero weights.
 * @situation reduce a vertex with more than four authored skin influences to the best four for export
 * @constraint n must be at most the written weights length (default 24); only a (sub)probability vector over the simplex is returned
 * @example const weights = bestFour(gram, 5);
 */
export function bestFour(
  G: Float64Array,
  n: number,
  w: Float64Array = new Float64Array(REDUCE_LIMIT),
): Float64Array {
  if (n > w.length) throw new Error(`bestFour supports at most ${w.length} weights, got ${n}`);
  let best = Number.POSITIVE_INFINITY;
  let x = 0;
  let y = 0;
  let z = 0;
  let t = 0;
  let I = -1;
  let J = -1;
  let K = -1;
  let L = -1;
  for (let i = 0; i < n; i += 1) {
    const a = i * n;
    const r = G[a + i] as number;
    if (r < best) {
      best = r;
      x = 1;
      y = 0;
      z = 0;
      t = 0;
      I = i;
      J = -1;
      K = -1;
      L = -1;
    }
    for (let j = i + 1; j < n; j += 1) {
      const b = j * n;
      const u = r - (G[a + j] as number);
      const A = (G[b + j] as number) - r + 2 * u;
      if (!(A > 1e-15)) continue;
      const f = u / A;
      const e = r - u * f;
      if (f > 0 && f < 1 && e < best) {
        best = e;
        x = 1 - f;
        y = f;
        z = 0;
        t = 0;
        I = i;
        J = j;
        K = -1;
        L = -1;
      }
      for (let k = j + 1; k < n; k += 1) {
        const c = k * n;
        const v = r - (G[a + k] as number);
        const B = (G[b + k] as number) - r + u + v;
        const D = (G[c + k] as number) - r + 2 * v;
        const d = B / A;
        const Q = D - B * d;
        if (!(Q > 1e-15)) continue;
        const s = v - B * f;
        const h = s / Q;
        const g = f - d * h;
        const beta = e - s * h;
        if (g > 0 && h > 0 && g + h < 1 && beta < best) {
          best = beta;
          x = 1 - g - h;
          y = g;
          z = h;
          t = 0;
          I = i;
          J = j;
          K = k;
          L = -1;
        }
        for (let l = k + 1; l < n; l += 1) {
          const m = l * n;
          const p = r - (G[a + l] as number);
          const C = (G[b + l] as number) - r + u + p;
          const E = (G[c + l] as number) - r + v + p;
          const F = (G[m + l] as number) - r + 2 * p;
          const H = C / A;
          const U = E - H * B;
          const V = U / Q;
          const W = F - C * H - U * V;
          if (!(W > 1e-15)) continue;
          const R = p - C * g - E * h;
          const T = R / W;
          if (T <= 0 || T >= 1) continue;
          const Z = h - V * T;
          const Y = g + (d * V - H) * T;
          const X = 1 - T - Z - Y;
          if (X <= 0 || Y <= 0 || Z <= 0) continue;
          const err = beta - R * T;
          if (err < best) {
            best = err;
            x = X;
            y = Y;
            z = Z;
            t = T;
            I = i;
            J = j;
            K = k;
            L = l;
          }
        }
      }
    }
  }
  w.fill(0);
  if (I >= 0) w[I] = x;
  if (J >= 0) w[J] = y;
  if (K >= 0) w[K] = z;
  if (L >= 0) w[L] = t;
  return w;
}

/**
 * Fits each facial vertex's influences to its animated surface and keeps the exact best four.
 * @situation reduce facial skin weights to four influences on an exported game rig
 * @constraint body influences at neck seams carry a penalty of 250 so the body motion survives deep bends; every reduced row has at most four finite weights or throws
 * @example const result = await reduceWeights({ vertices, influences, poseWorld, poseCount, bodyBoneCount, reference });
 */
export async function reduceWeights(input: IReduceWeightsInput): Promise<IReduceWeightsResult> {
  const {
    vertices,
    influences,
    poseWorld,
    poseCount,
    bodyBoneCount,
    headVertexCount = 0,
    reference,
    metric,
    progress,
  } = input;
  const lambda = input.lambda ?? 1;
  const fit = input.fit ?? 0.85;
  const vertexCount = Math.floor(vertices.length / 3);
  const dim = 3 * poseCount;
  const stride = 12 * poseCount;
  if (influences.length < vertexCount)
    throw new Error(
      `Skin reduction needs ${vertexCount} influence rows, got ${influences.length}.`,
    );
  let maxBone = -1;
  for (const row of influences) {
    if (row === undefined) continue;
    for (const [bone] of row) if (bone > maxBone) maxBone = bone;
  }
  if (poseWorld.length < (maxBone + 1) * stride)
    throw new Error(
      `Pose world matrices cover ${Math.floor(poseWorld.length / stride)} bones, need ${maxBone + 1}.`,
    );
  if (reference !== undefined && reference.length < vertexCount * dim)
    throw new Error(
      `Reference deltas cover ${reference.length} values, need ${vertexCount * dim}.`,
    );
  const G = new Float64Array(REDUCE_LIMIT * REDUCE_LIMIT);
  const w = new Float64Array(REDUCE_LIMIT);
  const rows = new Float64Array(dim * REDUCE_LIMIT);
  const pred = new Float64Array(dim);
  const weights = new Array<readonly WeightInfluence[] | undefined>(vertexCount);
  let changed = 0;
  let omitted = 0;
  for (let idx = 0; idx < vertexCount; idx += 1) {
    if (progress !== undefined && idx % 4096 === 0) {
      await progress(0.4 + (0.6 * idx) / vertexCount);
    }
    const source = influences[idx] ?? [];
    const all = metric === undefined ? source : metric.mix(idx, source);
    const n = Math.min(REDUCE_LIMIT, all.length);
    if (n < 2 || all.every(([bone]) => bone < bodyBoneCount)) continue;
    const j = idx * 3;
    const X = vertices[j] as number;
    const Y = vertices[j + 1] as number;
    const Z = vertices[j + 2] as number;
    const at = idx * dim;
    let max = 0;
    pred.fill(0);
    for (let a = 0; a < all.length; a += 1) {
      const [bone, weight] = all[a] as WeightInfluence;
      const base = bone * stride;
      for (let k = 0, i = base; k < dim; k += 1, i += 4) {
        const d =
          (poseWorld[i] as number) * X +
          (poseWorld[i + 1] as number) * Y +
          (poseWorld[i + 2] as number) * Z +
          (poseWorld[i + 3] as number);
        pred[k] = (pred[k] as number) + d * weight;
        if (a < n) rows[a * dim + k] = d;
        if (Math.abs(d) > max) max = Math.abs(d);
      }
    }
    if (max < 0.02 && (metric === undefined || idx >= headVertexCount)) continue;
    if (reference !== undefined) {
      for (let k = 0; k < dim; k += 1)
        pred[k] = (pred[k] as number) + fit * ((reference[at + k] as number) - (pred[k] as number));
    }
    for (let a = 0; a < n; a += 1) {
      for (let k = 0; k < dim; k += 1)
        rows[a * dim + k] = (rows[a * dim + k] as number) - (pred[k] as number);
    }
    for (let a = 0; a < n; a += 1) {
      for (let c = 0; c <= a; c += 1) {
        let dot = 0;
        for (let k = 0, x = a * dim, y = c * dim; k < dim; k += 1)
          dot += (rows[x + k] as number) * (rows[y + k] as number);
        // Regularise towards the unmodified DNA weights. Give the body
        // portion of neck seams a high penalty to preserve body motion.
        const pa =
          metric === undefined && (all[a] as WeightInfluence)[0] < bodyBoneCount
            ? NECK_SEAM_PENALTY
            : lambda;
        const pc =
          metric === undefined && (all[c] as WeightInfluence)[0] < bodyBoneCount
            ? NECK_SEAM_PENALTY
            : lambda;
        G[a * n + c] =
          dot +
          (a === c ? pa : 0) -
          pa * (all[a] as WeightInfluence)[1] -
          pc * (all[c] as WeightInfluence)[1];
        G[c * n + a] = G[a * n + c] as number;
      }
    }
    if (metric !== undefined && idx < headVertexCount) metric.add(idx, all, n, G, 0.45);
    bestFour(G, n, w);
    const top: WeightInfluence[] = [];
    for (let a = 0; a < n; a += 1) {
      const value = w[a] as number;
      if (value > 0) top.push([(all[a] as WeightInfluence)[0], value]);
    }
    top.sort((left, right) => right[1] - left[1]);
    if (top.length === 0 || top.length > 4 || !top.every(([, value]) => Number.isFinite(value)))
      throw new Error("Unstable skin reduction");
    if (all.length > REDUCE_LIMIT) omitted += 1;
    weights[idx] = top;
    changed += 1;
  }
  return { changed, omitted, weights };
}
