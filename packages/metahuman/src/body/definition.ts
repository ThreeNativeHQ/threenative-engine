import { topology as meshTopology, normals, smooth } from "../dna/mesh.js";
import type { IBodyTopology } from "./archive.js";

function bell(x: number, width: number) {
  return Math.exp(-((x / width) ** 2));
}

function abdominalForm(x: number, y: number) {
  const t = y - 0.004 * Math.sin((x - 0.028) * 40);
  const middle = smooth(0.945, 1.016, y) * smooth(1.205, 1.165, y);
  const center = bell(x, 0.014);
  const pairs = bell(x - 0.039 - 0.01 * smooth(1.02, 1.155, y), 0.036) * (1 - 0.72 * center);
  const rows =
    5.1 * bell(t - 0.993, 0.037) +
    6.5 * bell(t - 1.055, 0.024) +
    7.2 * bell(t - 1.108, 0.022) +
    5.1 * bell(t - 1.161, 0.024);
  const flank = x - 0.083 - 0.24 * (y - 1.05);
  const edge = 2.6 * bell(flank - 0.025, 0.023) - 2.8 * bell(flank, 0.015);
  return 0.001 * (pairs * rows + middle * (edge - 2.55 * center));
}

/**
 * Extract signed local muscle relief from donor bind deltas. The 22-pass graph
 * diffusion removes changes in broad body volume without crossing disconnected limbs.
 * @situation Transfer high-frequency detail from a compatible athletic body sculpt.
 * @requires npm i @threenative/metahuman
 * @override mask: limit the transfer to named anatomy via welded vertex weights.
 * @example const relief = extractBodyRelief(topology, deltaInMetres, calfMask);
 */
export function extractBodyRelief(
  topology: IBodyTopology,
  delta: Float32Array,
  mask?: Float32Array,
): Float32Array {
  const { vertexCount, neutral, triangles } = topology;
  if (
    delta.length !== neutral.length ||
    !delta.every(Number.isFinite) ||
    (mask &&
      (mask.length !== vertexCount || mask.some((v) => !Number.isFinite(v) || v < 0 || v > 1)))
  ) {
    throw new RangeError("Invalid body relief donor");
  }
  const { offsets, neighbors } = meshTopology(vertexCount, triangles);
  const normal = normals(neutral, triangles);
  const depth = new Float32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    const j = 3 * i;
    depth[i] =
      (normal[j] as number) * (delta[j] as number) +
      (normal[j + 1] as number) * (delta[j + 1] as number) +
      (normal[j + 2] as number) * (delta[j + 2] as number);
  }
  let low = depth.slice();
  let scratch = depth.slice();
  for (let pass = 0; pass < 22; pass++) {
    for (let i = 0; i < vertexCount; i++) {
      let sum = 0;
      const start = offsets[i] as number;
      const end = offsets[i + 1] as number;
      for (let j = start; j < end; j++) sum += low[neighbors[j] as number] as number;
      if (end > start) scratch[i] = 0.5 * ((low[i] as number) + sum / (end - start));
    }
    if (pass === 0) depth.set(scratch);
    const temp = low;
    low = scratch;
    scratch = temp;
  }
  return depth.map(
    (value, i) =>
      (mask?.[i] ?? 1) * 0.004 * Math.tanh((2.2 * (value - (low[i] as number))) / 0.004),
  );
}

export function applyBodyRelief(
  topology: IBodyTopology,
  positions: Float32Array,
  field: Float32Array,
  amount: number,
) {
  if (
    field.length !== topology.vertexCount ||
    !field.every(Number.isFinite) ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > 100
  ) {
    throw new RangeError("Invalid athletic body relief");
  }
  if (!amount) return;
  const direction = normals(positions, topology.triangles);
  for (let i = 0; i < field.length; i++) {
    const x = Math.abs(topology.neutral[i * 3] as number);
    const y = topology.neutral[i * 3 + 1] as number;
    const z = topology.neutral[i * 3 + 2] as number;
    const core =
      smooth(0.87, 0.98, y) *
      smooth(1.206, 1.14, y) *
      smooth(0.015, 0.068, z) *
      smooth(0.17, 0.112, x);
    const d = ((field[i] as number) + core * abdominalForm(x, y)) * amount * 0.01;
    for (let k = 3 * i; k < 3 * i + 3; k++)
      positions[k] = (positions[k] as number) + d * (direction[k] as number);
  }
}
