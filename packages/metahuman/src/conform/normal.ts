import { solvePositiveDefinite } from "../dna/identity.js";

interface IConformAccel {
  solve(
    matrix: Float64Array,
    rhs: Float64Array,
    regions: Float64Array,
    device: "auto",
  ): ArrayBuffer;
}

// The optional TN_ENABLE_METAHUMAN native solve (runtime-native conform_accel.cpp) runs the
// same operations in the same order, so it returns the JS bits; absent, the JS solve runs.
function nativeSolver(): IConformAccel | undefined {
  const accel = (
    globalThis as { __THREENATIVE_NATIVE__?: { metahuman?: { conform?: IConformAccel } } }
  ).__THREENATIVE_NATIVE__?.metahuman?.conform;
  return typeof accel?.solve === "function" ? accel : undefined;
}

function dot(a: Float64Array, b: Float64Array) {
  return a.reduce((sum, value, i) => sum + value * (b[i] as number), 0);
}

// Face blocks partition controls, not observations. Cross-region terms remain in the CG multiply.
export function solveRegional(matrix: Float64Array, rhs: Float64Array, regions: readonly number[]) {
  const size = rhs.length;
  const blocks = Array.from({ length: 22 }, (_, region) =>
    regions.flatMap((value, i) => (value === region ? [i] : [])),
  )
    .filter((ids) => ids.length)
    .map((ids) => {
      const n = ids.length;
      const factor = Float64Array.from(
        { length: n * n },
        (_, i) =>
          matrix[(ids[Math.floor(i / n)] as number) * size + (ids[i % n] as number)] as number,
      );
      solvePositiveDefinite(factor, new Float64Array(n));
      return { ids, factor };
    });
  const residual = rhs.slice();
  const preconditioned = new Float64Array(size);
  function precondition() {
    for (const { ids, factor } of blocks) {
      const n = ids.length;
      for (let i = 0; i < n; i++) {
        let value = residual[ids[i] as number] as number;
        for (let j = 0; j < i; j++)
          value -= (factor[i * n + j] as number) * (preconditioned[ids[j] as number] as number);
        preconditioned[ids[i] as number] = value / (factor[i * n + i] as number);
      }
      for (let i = n - 1; i >= 0; i--) {
        let value = preconditioned[ids[i] as number] as number;
        for (let j = i + 1; j < n; j++)
          value -= (factor[j * n + i] as number) * (preconditioned[ids[j] as number] as number);
        preconditioned[ids[i] as number] = value / (factor[i * n + i] as number);
      }
    }
  }
  precondition();
  const step = new Float64Array(size);
  const direction = preconditioned.slice();
  const product = new Float64Array(size);
  const tolerance = Math.max(1e-28, dot(rhs, rhs) * 1e-16);
  let previous = dot(residual, preconditioned);
  for (let pass = 0; pass < size && dot(residual, residual) > tolerance; pass++) {
    for (let i = 0; i < size; i++) {
      let value = 0;
      for (let j = 0; j < size; j++)
        value += (matrix[i * size + j] as number) * (direction[j] as number);
      product[i] = value;
    }
    const alpha = previous / dot(direction, product);
    if (!Number.isFinite(alpha)) throw new Error("Unstable regional scan fit");
    for (let i = 0; i < size; i++) {
      step[i] = (step[i] as number) + alpha * (direction[i] as number);
      residual[i] = (residual[i] as number) - alpha * (product[i] as number);
    }
    precondition();
    const current = dot(residual, preconditioned);
    const beta = current / previous;
    for (let i = 0; i < size; i++)
      direction[i] = (preconditioned[i] as number) + beta * (direction[i] as number);
    previous = current;
  }
  return step;
}

export function normalStep(
  columns: readonly Float64Array[],
  residuals: Float64Array,
  weights: Float64Array,
  regions?: readonly number[],
) {
  const n = columns.length;
  const matrix = new Float64Array(n * n);
  const rhs = new Float64Array(n);
  const active: number[] = [];
  for (let row = 0; row < residuals.length; row++) {
    if (!weights[row]) continue;
    active.length = 0;
    for (let i = 0; i < n; i++)
      if ((columns[i] as Float64Array<ArrayBufferLike>)[row]) active.push(i);
    for (const [at, i] of active.entries()) {
      const weighted = (weights[row] as number) * ((columns[i] as Float64Array)[row] as number);
      rhs[i] = (rhs[i] as number) - weighted * (residuals[row] as number);
      for (let k = 0; k <= at; k++) {
        const j = active[k] as number;
        matrix[i * n + j] =
          (matrix[i * n + j] as number) + weighted * ((columns[j] as Float64Array)[row] as number);
      }
    }
  }
  for (let i = 0; i < n; i++) {
    matrix[i * n + i] = (matrix[i * n + i] as number) * 1.0001 + 1e-9;
    if (regions) for (let j = 0; j < i; j++) matrix[j * n + i] = matrix[i * n + j] as number;
  }
  const native = nativeSolver();
  if (native)
    return new Float64Array(native.solve(matrix, rhs, Float64Array.from(regions ?? []), "auto"));
  return regions ? solveRegional(matrix, rhs, regions) : solvePositiveDefinite(matrix, rhs);
}
