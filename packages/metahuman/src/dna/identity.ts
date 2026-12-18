/**
 * Body identity helpers: Cholesky prior estimation and the 20-ring Dirichlet head fill.
 */
import { Quaternion, Vector3 } from "three";

import { requireDNA } from "./format.js";
import type { IMeshTopology } from "./mesh.js";

export interface IPriorBasis {
  /** Welded base positions in centimetres (3 per vertex). */
  readonly base: Float32Array;
  /** Basis vectors: 3 floats per sparse entry. */
  readonly basis: Float32Array;
  readonly basisIds: Uint16Array;
  readonly basisOffsets: Uint32Array;
  readonly dimensions: number;
  readonly fromRaw?: (raw: Float64Array) => ArrayLike<number>;
}

/**
 * Solve a symmetric positive-definite system in place with a lower-triangular Cholesky factor and
 * forward/back substitution. `a` is row-major and only its lower triangle is read.
 */
export function solvePositiveDefinite(a: Float64Array, x: Float64Array): Float64Array {
  const n = x.length;
  requireDNA(a.length === n * n, "Positive definite matrix dimensions do not match.");
  for (let i = 0; i < n; i += 1) {
    const row = i * n;
    for (let j = 0; j <= i; j += 1) {
      let s = a[row + j] as number;
      for (let k = 0; k < j; k += 1) s -= (a[row + k] as number) * (a[j * n + k] as number);
      a[row + j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / (a[j * n + j] as number);
    }
    for (let j = 0; j < i; j += 1)
      x[i] = (x[i] as number) - (a[row + j] as number) * (x[j] as number);
    x[i] = (x[i] as number) / (a[row + i] as number);
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = i + 1; j < n; j += 1)
      x[i] = (x[i] as number) - (a[j * n + i] as number) * (x[j] as number);
    x[i] = (x[i] as number) / (a[i * n + i] as number);
  }
  return x;
}

/** Estimate the body control prior from the welded surface; the final free vertical translation
 * absorbs grounding, and raw controls are clamped to +-6 before the fitter transform. */
export function estimatePrior(
  priorBasis: IPriorBasis,
  p: Float32Array,
  ids?: ArrayLike<number> | null,
): number[] {
  const { base, basis, basisIds, basisOffsets, dimensions } = priorBasis;
  requireDNA(
    Number.isInteger(dimensions) && dimensions > 0 && dimensions <= 1000,
    "Invalid prior dimension.",
  );
  requireDNA(
    p.length % 3 === 0 && base.length % 3 === 0 && basisOffsets.length === base.length / 3 + 1,
    "Invalid prior basis dimensions.",
  );
  const R = dimensions;
  const n = R + 1;
  const vertexCount = p.length / 3;
  if (ids) {
    requireDNA(ids.length === vertexCount, "Prior index count does not match positions.");
  } else {
    requireDNA(vertexCount === base.length / 3, "Prior positions do not match base.");
  }
  const gram = new Float64Array(n * n);
  const rhs = new Float64Array(n);
  for (let v = 0; v < vertexCount; v += 1) {
    const id = ids ? (ids[v] as number) : v;
    requireDNA(id >= 0 && 3 * id + 2 < base.length, "Prior vertex out of range.");
    const x = (p[3 * v] as number) - (base[3 * id] as number);
    const y = (p[3 * v + 1] as number) - (base[3 * id + 1] as number);
    const z = (p[3 * v + 2] as number) - (base[3 * id + 2] as number);
    const first = basisOffsets[id] as number;
    const end = basisOffsets[id + 1] as number;
    requireDNA(first <= end && end <= basisIds.length, "Prior basis offsets out of range.");
    for (let a = first; a < end; a += 1) {
      const i = basisIds[a] as number;
      requireDNA(i < R, "Prior basis control out of range.");
      const u = basis[3 * a] as number;
      const v1 = basis[3 * a + 1] as number;
      const w = basis[3 * a + 2] as number;
      rhs[i] = (rhs[i] as number) + x * u + y * v1 + z * w;
      gram[R * n + i] = (gram[R * n + i] as number) + v1;
      // The archive sorts non-zero coefficients by row then control.
      for (let j = first; j <= a; j += 1) {
        const control = basisIds[j] as number;
        requireDNA(control < R, "Prior basis control out of range.");
        gram[i * n + control] =
          (gram[i * n + control] as number) +
          u * (basis[3 * j] as number) +
          v1 * (basis[3 * j + 1] as number) +
          w * (basis[3 * j + 2] as number);
      }
    }
    rhs[R] = (rhs[R] as number) + y;
    gram[R * n + R] = (gram[R * n + R] as number) + 1;
  }
  for (let i = 0; i < R; i += 1) gram[i * n + i] = (gram[i * n + i] as number) + 1.0;
  const raw = solvePositiveDefinite(gram, rhs).subarray(0, R);
  for (let k = 0; k < R; k += 1) raw[k] = Math.min(6, Math.max(-6, raw[k] as number));
  const prior = priorBasis.fromRaw ? priorBasis.fromRaw(raw) : raw;
  return Array.from(prior);
}

export interface IFillHeadInput {
  /** Index of the head joint in both rig joint lists. */
  readonly headJoint: number;
  readonly baseline: {
    readonly restPositions: Float32Array;
    readonly restJoints: Float32Array;
    readonly restRotations: Float32Array;
  };
  readonly rig: {
    readonly restJoints: Float32Array;
    readonly restRotations: Float32Array;
  };
  /** `-1` marks a missing head vertex; non-negative marks a present body vertex. */
  readonly lookup: Int32Array;
  readonly positions: Float32Array;
  readonly topology: IMeshTopology;
  readonly exact: boolean;
}

/**
 * Fit a preview-only head from the same identity and align it to the imported head joint. Body
 * vertices stay Dirichlet boundary conditions while the mismatch diffuses over 20 rings.
 */
export function fillHead(input: IFillHeadInput): void {
  const { headJoint: id, baseline, rig, lookup, positions: p, topology, exact } = input;
  requireDNA(
    lookup.length > 0 &&
      p.length === lookup.length * 3 &&
      topology.offsets.length === lookup.length + 1,
    "Invalid head fill input.",
  );
  requireDNA(
    id >= 0 &&
      3 * id + 2 < baseline.restJoints.length &&
      3 * id + 2 < rig.restJoints.length &&
      4 * id + 3 < baseline.restRotations.length &&
      4 * id + 3 < rig.restRotations.length,
    "Head joint out of range.",
  );
  requireDNA(baseline.restPositions.length >= lookup.length * 3, "Baseline positions too short.");
  const from = new Vector3().fromArray(baseline.restJoints, id * 3);
  const to = new Vector3().fromArray(rig.restJoints, id * 3);
  const rotation = new Quaternion()
    .fromArray(rig.restRotations, id * 4)
    .multiply(
      new Quaternion()
        .fromArray(baseline.restRotations, id * 4)
        .normalize()
        .conjugate(),
    )
    .normalize();
  const v = new Vector3();
  let residual = new Float32Array(p.length);
  let buffer = new Float32Array(p.length);
  for (let i = 0; i < lookup.length; i += 1) {
    v.fromArray(baseline.restPositions, 3 * i);
    if (!exact) v.sub(from).applyQuaternion(rotation).add(to);
    if ((lookup[i] as number) < 0) {
      v.toArray(p, i * 3);
    } else {
      residual[3 * i] = (p[3 * i] as number) - v.x;
      residual[3 * i + 1] = (p[3 * i + 1] as number) - v.y;
      residual[3 * i + 2] = (p[3 * i + 2] as number) - v.z;
    }
  }
  if (exact) return;
  const { neighbors, offsets } = topology;
  const queue: number[] = [];
  const seen = new Uint8Array(lookup.length);
  const extend = (i: number): void => {
    for (let k = offsets[i] as number; k < (offsets[i + 1] as number); k += 1) {
      const j = neighbors[k] as number;
      if ((lookup[j] as number) < 0 && !seen[j]) {
        seen[j] = 1;
        queue.push(j);
      }
    }
  };
  for (let i = 0; i < lookup.length; i += 1) if ((lookup[i] as number) >= 0) extend(i);
  let start = 0;
  for (let ring = 1; ring < 20; ring += 1) {
    const end = queue.length;
    for (let i = start; i < end; i += 1) extend(queue[i] as number);
    start = end;
  }
  buffer.set(residual);
  for (let pass = 0; pass < 100; pass += 1) {
    for (const i of queue) {
      const first = offsets[i] as number;
      const end = offsets[i + 1] as number;
      let x = 0;
      let y = 0;
      let z = 0;
      for (let q = first; q < end; q += 1) {
        const k = 3 * (neighbors[q] as number);
        x += residual[k] as number;
        y += residual[k + 1] as number;
        z += residual[k + 2] as number;
      }
      const count = Math.max(1, end - first);
      buffer[3 * i] = x / count;
      buffer[3 * i + 1] = y / count;
      buffer[3 * i + 2] = z / count;
    }
    const swap = buffer;
    buffer = residual;
    residual = swap;
  }
  for (const i of queue) {
    for (let k = 3 * i; k < 3 * i + 3; k += 1) p[k] = (p[k] as number) + (residual[k] as number);
  }
}
