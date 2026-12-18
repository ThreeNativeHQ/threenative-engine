import { N, guides, region, sampleFibers, smoothLongLocks, stride } from "./curves.js";
import type { ISampledGroom } from "./curves.js";
import { alignFlow } from "./line-field.js";
import { smooth } from "./math.js";

export interface IFollowFit {
  longLocks?: boolean;
}

export function followMesh(
  groom: ISampledGroom,
  fit: IFollowFit = {},
): {
  src: Float32Array;
  links: Uint16Array;
  fibers: Float32Array;
  guideLockId?: Int32Array;
  renderLockId?: Int32Array;
} {
  const { fibers, renderLockId } = sampleFibers(groom);
  if (fit.longLocks) smoothLongLocks(fibers);
  alignFlow(fibers, N);
  return groupFibers(fibers, renderLockId);
}

// Estimate the portion supported by the head, weighting by length so a
// cloud of short flyaways cannot dominate a long, hanging style. This sets
// the initial slider only. The artist can still pin or release any region.
export function rootHold(paths: Float32Array): number {
  let total = 0;
  let supported = 0;
  for (let i = 0; i < paths.length; i += stride) {
    for (let k = i + 3; k < i + stride; k += 3) {
      const x = paths[k] ?? 0;
      const y = paths[k + 1] ?? 0;
      const z = paths[k + 2] ?? 0;
      const length = Math.hypot(
        x - (paths[k - 3] ?? 0),
        y - (paths[k - 2] ?? 0),
        z - (paths[k - 1] ?? 0),
      );
      const radius = Math.hypot(x / 0.09, (z - 0.01) / 0.109);
      const support = smooth(-0.075, 0.015, y - 1.61) * (1 - smooth(1.1, 1.58, radius));
      total += length;
      supported += support * length;
    }
  }
  return Math.round(100 * Math.max(0.4, Math.min(0.75, supported / (total || 1))));
}

// ---- Lock grouping (Humanoit locks/cluster.js groupTracks subset) ----

const spans = 12;
const coords = 3 * (spans + 1);
const shapeSize = coords + 9 + 3 + 15;

interface IClusterInput {
  out: Float32Array;
  ids: Uint16Array;
  holds: Float32Array;
  zones: Uint8Array;
  keys: ArrayLike<number>;
  sourceLocks?: Int32Array;
  inner?: Uint8Array;
  cut?: string;
}

interface IClusterNode {
  members: number[];
  seam: number;
  rep: number;
  pole: number;
  mean: Float64Array;
  score: number;
}

function describe(input: IClusterInput, i: number, row: Float32Array, arc: Float64Array): number {
  const { out, ids, holds, zones, cut, inner } = input;
  const start = i * stride;
  const id = ids[i] ?? 0;
  const hold = holds[id] ?? 0;
  let len = 0;
  let route = 0;
  for (let j = 1; j < N; j += 1) {
    const k = start + j * 3;
    const x = (out[k] ?? 0) - (out[k - 3] ?? 0);
    const y = (out[k + 1] ?? 0) - (out[k - 2] ?? 0);
    const z = (out[k + 2] ?? 0) - (out[k - 1] ?? 0);
    len += Math.sqrt(x * x + y * y + z * z);
    arc[j] = len;
    // The approach to the shoulder determines the route. An end can
    // curl all the way back across the body after the first contact.
    if (!route && (out[k + 1] ?? 0) < 1.53 && Math.abs(out[k + 2] ?? 0) > 0.012)
      route = (out[k + 2] ?? 0) < 0 ? 1 : 2;
  }
  for (let j = 0, k = 1; j <= spans; j += 1) {
    const s = len * (j / spans);
    while (k < N - 1 && (arc[k] ?? 0) < s) k += 1;
    const t = (s - (arc[k - 1] ?? 0)) / ((arc[k] ?? 0) - (arc[k - 1] ?? 0) || 1);
    const a = start + (k - 1) * 3;
    for (let d = 0; d < 3; d += 1)
      row[3 * j + d] = (out[a + d] ?? 0) + ((out[a + d + 3] ?? 0) - (out[a + d] ?? 0)) * t;
  }
  // Signed second differences preserve curl direction. A separate length
  // coordinate distinguishes tight coils and paths shortened by scissors.
  for (let j = 0; j < 3; j += 1) {
    for (let d = 0; d < 3; d += 1) {
      const k = 3 * (5 + 3 * j) + d;
      row[coords + j * 3 + d] = 0.65 * ((row[k - 3] ?? 0) - 2 * (row[k] ?? 0) + (row[k + 3] ?? 0));
    }
  }
  row[coords + 9] = len * 0.45;
  row[coords + 10] = hold * 0.2;
  row[coords + 11] = inner?.[i] ? 0.008 : 0;
  // The deformation and card paths use the original station indices.
  // Protect these correspondences when scissors or a collar have moved
  // the same physical bend to a different point along the sample array.
  for (let j = 0; j < 5; j += 1)
    for (let d = 0; d < 3; d += 1)
      row[coords + 12 + 3 * j + d] = (out[start + (j * 4 + 4) * 3 + d] ?? 0) * 1.5;

  // Hard seams persist at both levels. Detect the side from the sweep
  // leaving the roots (many roots sit on the centreline). In tied styles
  // look earlier, before the hair converges. The procedural braid has
  // three known alternating lanes, identified by authored guide, not fiber.
  const tied = cut === "braid" || cut === "tail";
  const side = tied
    ? (row[0] ?? 0) + (row[3] ?? 0) + (row[6] ?? 0)
    : (row[3] ?? 0) + (row[6] ?? 0) + (row[9] ?? 0) + (row[12] ?? 0);
  const lane = cut === "braid" ? id % 3 : 0;
  const pin = hold >= Math.fround(0.95) ? 2 : hold >= 0.75 ? 1 : 0;
  return ((((zones[id] ?? 0) * 3 + pin) * 3 + route) * 2 + (side < 0 ? 1 : 0)) * 3 + lane;
}

function dist(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let r = 0;
  for (let j = 0; j < a.length; j += 1) {
    const d = (a[j] as number) - (b[j] as number);
    r += d * d;
  }
  return r;
}

function rowOf(rows: readonly (Float32Array | undefined)[], index: number): Float32Array {
  const row = rows[index];
  if (!row) throw new Error("Missing hair cluster row.");
  return row;
}

function nodeOf(nodes: readonly (IClusterNode | undefined)[], index: number): IClusterNode {
  const node = nodes[index];
  if (!node) throw new Error("Missing hair cluster node.");
  return node;
}

// This is the actual member nearest the centroid, not an averaged curve.
// Prioritize total error plus a worst-case term so outlying wisps can
// retain their own shape even when they only contain a handful of hairs.
function analyse(
  rows: Array<Float32Array | undefined>,
  members: number[],
  seam: number,
): IClusterNode {
  const firstRow = rowOf(rows, members[0] ?? 0);
  const mean = new Float64Array(firstRow.length);
  for (const i of members) {
    const row = rowOf(rows, i);
    for (let j = 0; j < row.length; j += 1) mean[j] = (mean[j] ?? 0) + (row[j] ?? 0);
  }
  for (let j = 0; j < mean.length; j += 1) mean[j] = (mean[j] ?? 0) / members.length;
  let near = Number.POSITIVE_INFINITY;
  let far = -1;
  let error = 0;
  let rep = members[0] ?? 0;
  let pole = rep;
  for (const i of members) {
    const d = dist(rowOf(rows, i), mean);
    if (d < near) {
      near = d;
      rep = i;
    }
    if (d > far) {
      far = d;
      pole = i;
    }
    error += d;
  }
  return {
    members,
    seam,
    rep,
    pole,
    mean,
    score: members.length === 1 ? 0 : error + 4 * far + 0.00025 * members.length,
  };
}

// Bisect along a farthest-point direction, then refine with a local
// two-means step. Source IDs are soft hints worth ~3 mm RMS of separation.
// They can never override a hard seam or glue very distant fibers together.
function split(
  rows: Array<Float32Array | undefined>,
  node: IClusterNode,
  hints?: ArrayLike<number>,
): [IClusterNode, IClusterNode] {
  let left: IClusterNode | undefined;
  let right: IClusterNode | undefined;
  let a = rowOf(rows, node.pole);
  let b = node.mean;
  const normal = new Float64Array(a.length);
  for (let pass = 0; pass < 2; pass += 1) {
    let threshold = 0;
    for (let j = 0; j < a.length; j += 1) {
      normal[j] = (a[j] ?? 0) - (b[j] as number);
      threshold +=
        (normal[j] ?? 0) * (pass === 0 ? (b[j] as number) : ((a[j] ?? 0) + (b[j] as number)) * 0.5);
    }
    const l: number[] = [];
    const r: number[] = [];
    const ha = hints?.[left?.rep ?? node.pole];
    const hb = hints?.[right?.rep ?? node.rep];
    for (const i of node.members) {
      let projection = 0;
      const row = rowOf(rows, i);
      for (let j = 0; j < row.length; j += 1) projection += (row[j] ?? 0) * (normal[j] ?? 0);
      const hint = hints?.[i];
      if (hint !== undefined && ha !== undefined && hb !== undefined && hint >= 0 && ha !== hb) {
        if (hint === ha) projection += 0.0001;
        if (hint === hb) projection -= 0.0001;
      }
      if (projection > threshold) l.push(i);
      else r.push(i);
    }
    if (!l.length || !r.length) {
      if (pass) break;
      // Coincident paths can occur on duplicated roots. Keep source locks
      // together where possible, breaking ties by stable fiber key.
      const ids = hints
        ? node.members.slice().sort((x, y) => (hints[x] ?? 0) - (hints[y] ?? 0))
        : node.members;
      const mid = ids.length >> 1;
      return [
        analyse(rows, ids.slice(0, mid), node.seam),
        analyse(rows, ids.slice(mid), node.seam),
      ];
    }
    left = analyse(rows, l, node.seam);
    right = analyse(rows, r, node.seam);
    a = rowOf(rows, left.rep);
    b = right.mean;
  }
  if (!left || !right) throw new Error("Invalid hair cluster split.");
  return [left, right];
}

// The first split in a tree can separate two nearly identical hairs. Let
// each fiber switch to a closer representative across those early cuts.
// Triangle inequality prunes a short candidate list. Representatives keep
// themselves, guaranteeing every output group remains nonempty.
function refine(
  nodes: IClusterNode[],
  rows: Array<Float32Array | undefined>,
  keys: ArrayLike<number> | undefined,
  hints?: ArrayLike<number>,
): void {
  const n = nodes.length;
  const next: number[][] = nodes.map(() => []);
  const pairs = new Float32Array(n * n);
  for (let i = 0; i < n; i += 1) {
    const a = nodeOf(nodes, i);
    const p = rowOf(rows, a.rep);
    const near: number[] = [];
    for (let j = 0; j < n; j += 1) {
      const b = nodeOf(nodes, j);
      if (i === j || a.seam !== b.seam) continue;
      if (j > i) {
        const value = dist(p, rowOf(rows, b.rep));
        pairs[i * n + j] = value;
        pairs[j * n + i] = value;
      }
      near.push(j);
    }
    near.sort((x, y) => (pairs[i * n + x] ?? 0) - (pairs[i * n + y] ?? 0));
    if (near.length > 12) near.length = 12;
    for (const id of a.members) {
      let best = i;
      if (id !== a.rep) {
        const hint = hints?.[id];
        const v = rowOf(rows, id);
        let score =
          dist(v, p) +
          (hint !== undefined && hints?.[a.rep] !== undefined && hints[a.rep] !== hint
            ? 0.0002
            : 0);
        const limit = 4 * score;
        for (const j of near) {
          if ((pairs[i * n + j] ?? 0) > limit) break;
          const r2 = nodeOf(nodes, j).rep;
          const error =
            dist(v, rowOf(rows, r2)) +
            (hint !== undefined && hints?.[r2] !== undefined && hints[r2] !== hint ? 0.0002 : 0);
          if (error < score) {
            best = j;
            score = error;
          }
        }
      }
      const bucket = next[best];
      if (!bucket) throw new Error("Missing hair cluster bucket.");
      bucket.push(id);
    }
  }
  for (let i = 0; i < n; i += 1) {
    const bucket = next[i];
    if (!bucket) throw new Error("Missing hair cluster bucket.");
    bucket.sort((a, b) => (keys ? (keys[a] as number) - (keys[b] as number) || a - b : a - b));
    nodes[i] = analyse(rows, bucket, nodeOf(nodes, i).seam);
  }
}

function partition(
  rows: Array<Float32Array | undefined>,
  seams: Map<number, number[]>,
  target: number,
  hints: ArrayLike<number> | undefined,
  keys: ArrayLike<number> | undefined,
): IClusterNode[] {
  const nodes = Array.from(seams, ([seam, members]) => analyse(rows, members, seam));
  while (nodes.length < target) {
    let best = 0;
    for (let j = 1; j < nodes.length; j += 1)
      if (nodeOf(nodes, j).score > nodeOf(nodes, best).score) best = j;
    const bestNode = nodeOf(nodes, best);
    if (!bestNode.score) break;
    const [a, b] = split(rows, bestNode, hints);
    nodes[best] = a;
    nodes.push(b);
  }
  refine(nodes, rows, keys, hints);
  return nodes;
}

function append(map: Map<number, number[]>, key: number, value: number): void {
  if (!map.has(key)) map.set(key, []);
  map.get(key)?.push(value);
}

function groupTracks(
  input: IClusterInput,
  target: number,
): { nodes: IClusterNode[]; rows: Array<Float32Array | undefined> } {
  const { out, ids, holds, zones, keys, sourceLocks, inner } = input;
  const n = ids.length;
  if (
    n > 20000 ||
    out.length !== n * stride ||
    keys.length !== n ||
    (sourceLocks && sourceLocks.length !== n) ||
    (inner && inner.length !== n)
  )
    throw new Error("Invalid lock inputs");
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => (keys[a] as number) - (keys[b] as number) || a - b,
  );
  const data = new Float32Array(n * shapeSize);
  const rows: Array<Float32Array | undefined> = new Array(n);
  const seams = new Map<number, number[]>();
  const arc = new Float64Array(N);
  for (const i of order) {
    const id = ids[i] ?? 0;
    if (
      id >= holds.length ||
      id >= zones.length ||
      (zones[id] ?? 0) > 3 ||
      !Number.isFinite(holds[id])
    )
      throw new Error("Invalid lock guide");
    const row = data.subarray(i * shapeSize, (i + 1) * shapeSize);
    rows[i] = row;
    const seam = describe(input, i, row, arc);
    if (!Number.isFinite(arc[N - 1])) throw new Error("Invalid lock coordinates");
    append(seams, seam, i);
  }
  return { nodes: partition(rows, seams, Math.min(n, target), sourceLocks, keys), rows };
}

// Choose one actual strand near each cluster centre as the editing guide.
// Keep every render path and its source label, including rare or short locks.
export function groupFibers(
  fibers: Float32Array,
  renderLockId?: Int32Array,
): {
  src: Float32Array;
  links: Uint16Array;
  fibers: Float32Array;
  guideLockId?: Int32Array;
  renderLockId?: Int32Array;
} {
  const ids = Uint16Array.from({ length: fibers.length / stride }, (_, i) => i);
  const zones = Uint8Array.from(ids, (i) =>
    region(fibers[i * stride + 15] ?? 0, fibers[i * stride + 17] ?? 0),
  );
  const holds = new Float32Array(ids.length);
  const { nodes } = groupTracks(
    { out: fibers, ids, zones, holds, keys: ids, sourceLocks: renderLockId },
    guides,
  );
  const src = new Float32Array(nodes.length * stride);
  const links = new Uint16Array(ids.length);
  for (let i = 0; i < nodes.length; i += 1) {
    const { rep, members } = nodeOf(nodes, i);
    src.set(fibers.subarray(rep * stride, (rep + 1) * stride), i * stride);
    for (const id of members) links[id] = i;
  }
  const result: {
    src: Float32Array;
    links: Uint16Array;
    fibers: Float32Array;
    guideLockId?: Int32Array;
    renderLockId?: Int32Array;
  } = { src, links, fibers };
  if (renderLockId) {
    result.renderLockId = renderLockId;
    result.guideLockId = Int32Array.from(nodes, (node) => renderLockId[node.rep] ?? 0);
  }
  return result;
}
