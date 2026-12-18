import { N, region, stride } from "../curves.js";
import { type ILockFrames, fitLockFrames } from "./frames.js";

export interface IGroomLock extends ILockFrames {
  members: number[];
  representative: number;
  seam: number;
}

export interface ILockCluster {
  members: number[];
  representative: number;
  seam: number;
}

export interface IGroomClusterOptions {
  /** Hard separation keys, one per 24-point fiber. Omitted: scalp zone, route and part side. */
  seams?: ArrayLike<number>;
  fineLimit?: number;
  parentLimit?: number;
}

function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let error = 0;
  for (let i = 0; i < a.length; i++) error += ((a[i] as number) - (b[i] as number)) ** 2;
  return error;
}

function cluster(
  features: readonly Float32Array[],
  seams: ArrayLike<number>,
  target: number,
): ILockCluster[] {
  const groups = new Map<number, number[]>();
  for (let i = 0; i < features.length; i++) {
    const row = groups.get(seams[i] as number);
    if (row) row.push(i);
    else groups.set(seams[i] as number, [i]);
  }
  function measure(members: number[], seam: number) {
    const mean = new Float64Array((features[0] as Float32Array<ArrayBufferLike>).length);
    for (const member of members) {
      for (let j = 0; j < mean.length; j++)
        mean[j] =
          (mean[j] as number) +
          ((features[member] as Float32Array<ArrayBufferLike>)[j] as number) / members.length;
    }
    let nearest = Number.POSITIVE_INFINITY;
    let farthest = -1;
    let total = 0;
    let representative = members[0] as number;
    let pole = members[0] as number;
    for (const member of members) {
      const error = distance(features[member] as Float32Array<ArrayBufferLike>, mean);
      total += error;
      if (error < nearest) {
        nearest = error;
        representative = member;
      }
      if (error > farthest) {
        farthest = error;
        pole = member;
      }
    }
    return {
      members,
      seam,
      representative,
      pole,
      score: members.length > 1 ? total + 4 * farthest + 0.00025 * members.length : 0,
    };
  }
  const nodes = Array.from(groups, ([seam, members]) => measure(members, seam));
  while (nodes.length < target) {
    let index = 0;
    for (let i = 1; i < nodes.length; i++)
      if (
        (nodes[i] as (typeof nodes)[number]).score > (nodes[index] as (typeof nodes)[number]).score
      )
        index = i;
    const node = nodes[index] as (typeof nodes)[number];
    if (node.score === 0) break;
    const a = features[node.representative] as Float32Array<ArrayBufferLike>;
    const b = features[node.pole] as Float32Array<ArrayBufferLike>;
    let left: number[] = [];
    let right: number[] = [];
    for (const member of node.members) {
      const row = features[member] as Float32Array<ArrayBufferLike>;
      (distance(row, a) <= distance(row, b) ? left : right).push(member);
    }
    if (right.length === 0) {
      left = node.members.slice(0, Math.ceil(node.members.length / 2));
      right = node.members.slice(left.length);
    }
    nodes[index] = measure(left, node.seam);
    nodes.push(measure(right, node.seam));
  }
  return nodes
    .sort((a, b) => (a.members[0] as number) - (b.members[0] as number))
    .map(({ members, representative, seam }) => ({ members, representative, seam }));
}

export function clusterLocks(paths: Float32Array, options: IGroomClusterOptions) {
  const count = paths.length / stride;
  if (!Number.isInteger(count) || count < 1 || count > 20000 || !paths.every(Number.isFinite)) {
    throw new Error("Expected 1 to 20,000 finite, 24-point groom fibers.");
  }
  const seams =
    options.seams ??
    Uint16Array.from({ length: count }, (_, i) => {
      const k = i * stride;
      const zone = region(paths[k + 15] as number, paths[k + 17] as number);
      const side =
        (paths[k + 3] as number) +
          (paths[k + 6] as number) +
          (paths[k + 9] as number) +
          (paths[k + 12] as number) <
        0
          ? 1
          : 0;
      let route = 0;
      for (let j = 1; j < N && route === 0; j++) {
        const z = paths[k + j * 3 + 2] as number;
        if ((paths[k + j * 3 + 1] as number) < 1.53 && Math.abs(z) > 0.012) {
          route = z < 0 ? 1 : 2;
        }
      }
      return (zone * 3 + route) * 2 + side;
    });
  if (
    seams.length !== count ||
    Array.from(seams).some((seam) => !Number.isInteger(seam) || seam < 0 || seam >= 216)
  ) {
    throw new Error("Expected one groom seam in [0, 215] per fiber.");
  }
  const seamCount = new Set(Array.from(seams)).size;
  const fineLimit =
    options.fineLimit ?? Math.min(960, Math.max(seamCount, Math.round(4 * Math.sqrt(count))));
  const parentLimit =
    options.parentLimit ??
    Math.min(240, Math.max(seamCount, Math.ceil(Math.min(count, fineLimit) * 0.275)));
  if (
    !Number.isInteger(fineLimit) ||
    fineLimit < 1 ||
    fineLimit > 960 ||
    !Number.isInteger(parentLimit) ||
    parentLimit < 1 ||
    parentLimit > 240
  ) {
    throw new Error("Groom lock limits must be in [1, 960] and [1, 240].");
  }
  if (fineLimit < seamCount || parentLimit < seamCount)
    throw new Error("Groom lock limits cannot join hard seams.");
  const features = Array.from({ length: count }, (_, i) => {
    const row = new Float32Array(stride + 1);
    const start = i * stride;
    for (let j = 0; j < N; j++) {
      const k = j * 3;
      row.set(paths.subarray(start + k, start + k + 3), k);
      if (j > 0)
        row[stride] =
          (row[stride] as number) +
          0.45 *
            Math.hypot(
              (row[k] as number) - (row[k - 3] as number),
              (row[k + 1] as number) - (row[k - 2] as number),
              (row[k + 2] as number) - (row[k - 1] as number),
            );
    }
    return row;
  });
  const fine = cluster(features, seams, Math.min(count, fineLimit));
  const parents = cluster(
    fine.map((lock) => features[lock.representative] as Float32Array<ArrayBuffer>),
    fine.map((lock) => lock.seam),
    Math.min(fine.length, parentLimit),
  );
  const locks: IGroomLock[] = fine.map((lock) => ({
    ...lock,
    ...fitLockFrames(paths, lock.members, lock.representative),
  }));
  return { locks, parents };
}
