import { Matrix3, Vector3 } from "three";

export interface IConformDetailOptions {
  /** Mark trustworthy correspondences (one per vertex). Omitting the mask keeps all vertices. */
  readonly observed?: Uint8Array;
  /** Column-major blended skin matrices, including global scale, for the fitted controls. */
  readonly bindToPosed?: (controls: Float64Array) => Float32Array;
}

function spreadSeam(residuals: Float32Array, triangles: Uint32Array, observed: Uint8Array) {
  const adjacent = Array.from(observed, () => new Set<number>());
  for (let k = 0; k < triangles.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[k + j] as number;
      const b = triangles[k + ((j + 1) % 3)] as number;
      adjacent[a]?.add(b);
      adjacent[b]?.add(a);
    }
  }
  const reached = observed.slice();
  const seam: number[] = [];
  const delta = new Vector3();
  const sum = new Vector3();

  function average(vertex: number, knownOnly: boolean) {
    sum.set(0, 0, 0);
    let count = 0;
    for (const other of adjacent[vertex] ?? []) {
      if (knownOnly && !reached[other]) continue;
      sum.add(delta.fromArray(residuals, other * 3));
      count++;
    }
    return count ? sum.divideScalar(count) : undefined;
  }

  for (let ring = 0; ring < 12; ring++) {
    const start = seam.length;
    for (let vertex = 0; vertex < reached.length; vertex++) {
      if (reached[vertex]) continue;
      const value = average(vertex, true);
      if (!value) continue;
      value.toArray(residuals, 3 * vertex);
      seam.push(vertex);
    }
    if (seam.length === start) break;
    for (let i = start; i < seam.length; i++) reached[seam[i] as number] = 1;
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const i of seam) {
      average(i, false);
      delta
        .fromArray(residuals, i * 3)
        .lerp(sum, 0.6)
        .toArray(residuals, i * 3);
    }
  }
}

export function bindDetails(
  positions: Float32Array,
  references: Float64Array,
  triangles: Uint32Array,
  controls: Float64Array,
  options: IConformDetailOptions,
) {
  const vertices = positions.length / 3;
  const matrices = options.bindToPosed?.(controls);
  const { observed } = options;
  if (
    observed &&
    (observed.length !== vertices || observed.some((x) => x > 1) || !observed.some(Boolean))
  ) {
    throw new Error("Invalid scan detail observation mask");
  }
  if (matrices && (matrices.length !== vertices * 9 || !matrices.every(Number.isFinite))) {
    throw new Error("Invalid scan detail skin matrices");
  }
  const residuals = new Float32Array(positions.length);
  const delta = new Vector3();
  const matrix = new Matrix3();
  for (let i = 0; i < vertices; i++) {
    if (observed && !observed[i]) continue;
    const k = 3 * i;
    delta.set(
      (references[k] as number) - (positions[k] as number),
      (references[k + 1] as number) - (positions[k + 1] as number),
      (references[k + 2] as number) - (positions[k + 2] as number),
    );
    if (matrices) {
      matrix.fromArray(matrices, 9 * i);
      if (Math.abs(matrix.determinant()) < 1e-8)
        throw new Error("Scan detail skin matrix is singular");
      delta.applyMatrix3(matrix.invert());
    }
    delta.toArray(residuals, k);
  }
  if (observed) spreadSeam(residuals, triangles, observed);
  if (!residuals.every(Number.isFinite)) throw new Error("Nonfinite scan detail residual");
  return residuals;
}
