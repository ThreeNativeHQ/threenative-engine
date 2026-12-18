import type { WeightInfluence } from "./reduce.js";

function factor(matrix: Float64Array, size: number) {
  const columns: { rows: number[]; factors: number[] }[] = [];
  const inverse = new Float64Array(size);
  for (let i = 0; i < size; i++)
    matrix[i * size + i] = (matrix[i * size + i] as number) * 1.003 + 0.02;
  for (let i = 0; i < size; i++) {
    const diagonal = matrix[i * size + i] as number;
    if (!(diagonal > 0) || !Number.isFinite(diagonal))
      throw new Error("The animation skin matrix is singular.");
    inverse[i] = 1 / diagonal;
    const rows: number[] = [];
    const factors: number[] = [];
    for (let j = i + 1; j < size; j++) {
      const value = matrix[i * size + j] as number;
      if (Math.abs(value) <= 1e-14) continue;
      rows.push(j);
      factors.push(value / diagonal);
    }
    for (const [a, j] of rows.entries()) {
      for (let b = a; b < rows.length; b++) {
        const index = j * size + (rows[b] as number);
        (matrix[index] as number) -=
          (factors[a] as number) * (matrix[i * size + (rows[b] as number)] as number);
      }
    }
    columns.push({ rows, factors });
  }
  return (rhs: Float64Array): void => {
    for (const [i, { rows, factors }] of columns.entries()) {
      for (const [j, row] of rows.entries())
        for (let axis = 0; axis < 3; axis++)
          (rhs[3 * row + axis] as number) -= (factors[j] as number) * (rhs[3 * i + axis] as number);
    }
    for (let i = size - 1; i >= 0; i--) {
      const { rows, factors } = columns[i] as { rows: number[]; factors: number[] };
      for (let axis = 0; axis < 3; axis++) {
        let value = (rhs[3 * i + axis] as number) * (inverse[i] as number);
        for (const [j, row] of rows.entries())
          value -= (factors[j] as number) * (rhs[3 * row + axis] as number);
        rhs[3 * i + axis] = value;
      }
    }
  };
}

/**
 * Factors the facial skin system once and fits translation corrections to each preview residual.
 * @situation transfer expression preview deltas onto the unified facial joints without moving body joints
 * @constraint each fitted joint correction is clamped to 8 mm in rig space
 * @requires npm i @threenative/metahuman
 * @example const fit = facialTransfer(rows, bodyJointCount, totalJointCount); const delta = fit(residual);
 */
export function facialTransfer(
  rows: readonly (readonly WeightInfluence[])[],
  bodyJointCount: number,
  totalJointCount: number,
): (residual: ArrayLike<number>) => Float64Array {
  const size = totalJointCount - bodyJointCount;
  if (
    !Number.isInteger(size) ||
    !Number.isInteger(bodyJointCount) ||
    bodyJointCount < 0 ||
    size < 1 ||
    size > 843
  )
    throw new Error("Invalid facial transfer joint range.");
  const matrix = new Float64Array(size * size);
  const skin = rows.map((row) => {
    const terms = new Map<number, number>();
    for (const [joint, weight] of row) {
      if (
        !Number.isInteger(joint) ||
        joint < 0 ||
        joint >= totalJointCount ||
        !Number.isFinite(weight) ||
        weight < 0
      )
        throw new Error("Invalid facial transfer influence.");
      const id = joint - bodyJointCount;
      if (id >= 0 && weight !== 0) terms.set(id, (terms.get(id) ?? 0) + weight);
    }
    const ordered = [...terms.entries()].sort((a, b) => a[0] - b[0]);
    for (const [i, [a, wa]] of ordered.entries())
      for (let j = i; j < ordered.length; j++)
        (matrix[a * size + (ordered[j] as [number, number])[0]] as number) +=
          wa * (ordered[j] as [number, number])[1];
    return ordered;
  });
  const solve = factor(matrix, size);
  return (residual) => {
    if (residual.length !== skin.length * 3)
      throw new Error("Invalid facial transfer residual shape.");
    const result = new Float64Array(size * 3);
    for (const [vertex, row] of skin.entries()) {
      for (let axis = 0; axis < 3; axis++) {
        const value = residual[3 * vertex + axis] as number;
        if (!Number.isFinite(value)) throw new Error("Invalid facial transfer residual.");
        for (const [joint, weight] of row) (result[3 * joint + axis] as number) += value * weight;
      }
    }
    solve(result);
    for (let i = 0; i < result.length; i += 3) {
      const length = Math.hypot(
        result[i] as number,
        result[i + 1] as number,
        result[i + 2] as number,
      );
      if (length > 0.008)
        for (let axis = 0; axis < 3; axis++) (result[i + axis] as number) *= 0.008 / length;
    }
    return result;
  };
}
