import type { IHairRecipe } from "./types.js";

// One row per edited guide: guide ID, signed gather %, bend smoothing %,
// maximum stagger in millimetres. A selection is never part of the recipe.
export function refinementRows(groom: IHairRecipe): number[][] | undefined {
  return groom.edits.find((e) => e.op === "Refine")?.locks;
}

export function validRefinement(rows: unknown, count: number): boolean {
  if (!Array.isArray(rows) || !rows.length || rows.length > count) return false;
  const seen = new Set<number>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 4) return false;
    for (const v of row) if (!Number.isInteger(v)) return false;
    const [id, gather, bend, tip] = row as [number, number, number, number];
    if (
      seen.has(id) ||
      id < 0 ||
      id >= count ||
      Math.abs(gather) > 100 ||
      bend < 0 ||
      bend > 100 ||
      tip < 0 ||
      tip > 30
    )
      return false;
    seen.add(id);
  }
  return true;
}

// Null leaves a mixed field alone. Copy changed rows so an undo checkpoint
// can still refer to the previous edit. Reset removes the last empty edit.
export function setRefinement(
  groom: IHairRecipe,
  ids: Set<number> | readonly number[],
  values: readonly (number | null | undefined)[],
): void {
  const size = ids instanceof Set ? ids.size : ids.length;
  if (!size) return;
  const edits = groom.edits;
  const index = edits.findIndex((e) => e.op === "Refine");
  const rows = new Map<number, number[]>(
    edits[index]?.locks?.map((row) => [row[0] as number, row]) ?? [],
  );
  for (const id of ids) {
    const prev = rows.get(id);
    const next = values.map((v, i) => v ?? prev?.[i + 1] ?? 0);
    if (next.some(Boolean)) rows.set(id, [id, ...next]);
    else rows.delete(id);
  }
  const locks = Array.from(rows.values()).sort((a, b) => (a[0] as number) - (b[0] as number));
  if (locks.length) {
    const edit = { op: "Refine" as const, locks };
    if (index < 0) edits.push(edit);
    else edits[index] = edit;
  } else if (index >= 0) edits.splice(index, 1);
}

function distance(out: Float32Array, k: number): number {
  const x = (out[k] ?? 0) - (out[k - 3] ?? 0);
  const y = (out[k + 1] ?? 0) - (out[k - 2] ?? 0);
  const z = (out[k + 2] ?? 0) - (out[k - 1] ?? 0);
  return Math.sqrt(x * x + y * y + z * z);
}

// Move across the guide, never along its tangent. A short wisp and a long
// follower need not end at the same height, even when fully gathered.
function gatherStrand(
  out: Float32Array,
  start: number,
  guide: Float32Array,
  base: number,
  stride: number,
  gather: number,
): void {
  let arc = 0;
  let step = distance(out, start + 3);
  const weight = gather * (gather > 0 ? 0.0085 : 0.006);
  for (let j = 3; j < stride; j += 3) {
    const k = start + j;
    const g = base + j;
    const next = j === stride - 3 ? g : g + 3;
    // Measure the original span before moving either endpoint.
    arc += step;
    if (j < stride - 3) step = distance(out, k + 3);
    const x = (guide[next] ?? 0) - (guide[g - 3] ?? 0);
    const y = (guide[next + 1] ?? 0) - (guide[g - 2] ?? 0);
    const z = (guide[next + 2] ?? 0) - (guide[g - 1] ?? 0);
    const axis = x * x + y * y + z * z;
    if (axis < 1e-15) continue;
    const a = (guide[g] ?? 0) - (out[k] ?? 0);
    const b = (guide[g + 1] ?? 0) - (out[k + 1] ?? 0);
    const c = (guide[g + 2] ?? 0) - (out[k + 2] ?? 0);
    const dot = (a * x + b * y + c * z) / axis;
    const dx = a - x * dot;
    const dy = b - y * dot;
    const dz = c - z * dot;
    // Limit the shift at widely spaced roots or a very distant guide.
    const u = Math.min(1, j / (0.35 * stride));
    const r =
      weight *
      u *
      u *
      (3 - 2 * u) *
      Math.min(1, Math.min(0.015, 0.25 * arc) / Math.sqrt(dx * dx + dy * dy + dz * dz + 1e-16));
    out[k] = (out[k] ?? 0) + r * dx;
    out[k + 1] = (out[k + 1] ?? 0) + r * dy;
    out[k + 2] = (out[k + 2] ?? 0) + r * dz;
  }
}

// Length-weighted neighbours preserve straight sections with uneven
// sampling. Give sharp corners most of the correction and pin both ends.
function softenStrand(
  out: Float32Array,
  start: number,
  stride: number,
  bend: number,
  scratch: Float32Array,
): void {
  for (let pass = 0; pass < 2; pass += 1) {
    scratch.set(out.subarray(start, start + stride));
    let b = distance(scratch, 3);
    for (let j = 3; j < stride - 3; j += 3) {
      const a = b;
      b = distance(scratch, j + 3);
      if (a * b < 1e-14) continue;
      let dot = 0;
      for (let k = j; k < j + 3; k += 1)
        dot +=
          ((scratch[k] ?? 0) - (scratch[k - 3] ?? 0)) * ((scratch[k + 3] ?? 0) - (scratch[k] ?? 0));
      const weight = bend * 0.01 * (0.07 + 0.44 * Math.min(1, 1 - dot / (a * b)));
      for (let k = j; k < j + 3; k += 1) {
        const target = (b * (scratch[k - 3] ?? 0) + a * (scratch[k + 3] ?? 0)) / (a + b);
        out[start + k] = (out[start + k] ?? 0) + (target - (scratch[k] ?? 0)) * weight;
      }
    }
  }
}

export function refineFollowers(
  out: Float32Array,
  ids: ArrayLike<number>,
  guide: Float32Array,
  rows: readonly number[][],
  stride: number,
): void {
  const byGuide: (number[] | undefined)[] = [];
  for (const row of rows) byGuide[row[0] as number] = row;
  const scratch = new Float32Array(stride);
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i] ?? 0;
    const row = byGuide[id];
    if (!row) continue;
    const gather = row[1] as number;
    const bend = row[2] as number;
    if (gather) gatherStrand(out, i * stride, guide, id * stride, stride, gather);
    if (bend) softenStrand(out, i * stride, stride, bend, scratch);
  }
}

// Walk back along the settled strand, keyed by its original scissors ID.
// Keep at least 80% of short hairs. The caller retains the earlier of a
// scissor cut and this station so a stronger effect can never regrow a cut.
export function staggerEnd(
  out: Float32Array,
  start: number,
  n: number,
  key: number,
  mm: number,
): number {
  let length = 0;
  for (let j = 1; j < n; j += 1) length += distance(out, start + 3 * j);
  const u = (Math.imul(key + 1, 2654435761) >>> 0) / 4294967296;
  let remaining = Math.min(mm * 0.001, 0.2 * length) * u;
  for (let j = n - 1; j > 0 && remaining > 0; j -= 1) {
    const step = distance(out, start + 3 * j);
    if (step >= remaining) return j - remaining / step;
    remaining -= step;
  }
  return n - 1;
}
