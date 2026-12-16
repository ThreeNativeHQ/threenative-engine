import { DataUtils } from "three";
import { gpuRelief } from "./relief-webgpu.js";

export interface IReliefField {
  resolution: number;
  size: number;
  heights: number[];
  massif?: { columns: number; rows: number; spacing: number; offset: number; heights: string };
  relief?: { source: string; sha256: string };
}

const prepared = new WeakMap<IReliefField, Uint16Array>();
export function reliefGrids(source: IReliefField) {
  const n = source.resolution;
  const grids: { columns: number; rows: number; cell: number; heights: ArrayLike<number> }[] = [
    { columns: n, rows: n, cell: source.size / (n - 1), heights: source.heights },
  ];
  const m = source.massif;
  if (m) {
    const bytes = Uint8Array.from(atob(m.heights), (c) => c.charCodeAt(0));
    const raw = new Int16Array(bytes.buffer, 0, m.columns * m.rows);
    grids.push({
      columns: m.columns,
      rows: m.rows,
      cell: m.spacing,
      heights: Float32Array.from(raw, (dm) => m.offset + dm / 10),
    });
  }
  return grids;
}

export function reliefSource({ resolution, size, heights, massif }: IReliefField) {
  return JSON.stringify(["relief-v1", resolution, size, heights, massif]);
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
}

/** Resolve an optional baked atlas through the game's asset roots. Old or edited worlds still work.
 * @requires npm i @threenative/terrain
 * @situation load a baked terrain relief texture before building a survey collar
 * @constraint Pass the same immutable field object to reliefAtlas. Missing or invalid data uses WebGPU when available and otherwise CPU.
 * @example await loadRelief(field, path => fetchAsset(assets, path));
 */
export async function loadRelief(
  source: IReliefField,
  fetchFile: (path: string) => Promise<Response>,
) {
  prepared.delete(source);
  const { relief, massif: m, resolution: n } = source;
  if (relief && /^[a-f0-9]{64}$/.test(relief.sha256)) {
    try {
      const [key, bytes] = await Promise.all([
        digest(new TextEncoder().encode(reliefSource(source)).buffer),
        fetchFile(`world/${relief.sha256}.relief.bin`).then((r) => r.arrayBuffer()),
      ]);
      if (
        key === relief.source &&
        bytes.byteLength === 8 * (n * n + (m ? m.columns * m.rows : 0)) &&
        (await digest(bytes)) === relief.sha256
      ) {
        prepared.set(source, assemble(source, new Uint16Array(bytes)));
        return;
      }
    } catch {
      // Missing sidecar or unavailable Web Crypto. Regenerate from the local heights.
    }
  }
  if (!globalThis.navigator?.gpu) return;
  try {
    const grids = reliefGrids(source);
    const packed = await gpuRelief(grids);
    // WGSL operates in f32. Limit sampled deviations to two binary16 steps near one.
    checkRelief(grids, packed, 0.001);
    prepared.set(source, assemble(source, packed));
  } catch (error) {
    console.warn("WebGPU relief unavailable, using CPU", error);
  }
}

/** Resolve the collar and the optional survey detail in a single RGBA16F texture.
 * @requires npm i @threenative/terrain
 * @situation get a loaded or CPU-generated survey relief atlas for a ground material
 * @constraint Read-only RGBA16F bits. Width is resolution plus massif columns. Height is the larger row count.
 * @example const pixels = reliefAtlas(field);
 */
export function reliefAtlas(source: IReliefField): Uint16Array {
  return prepared.get(source) ?? assemble(source);
}

function assemble(source: IReliefField, packed?: Uint16Array) {
  const n = source.resolution;
  const m = source.massif;
  const width = n + (m?.columns ?? 0);
  const pixels = new Uint16Array(width * Math.max(n, m?.rows ?? 0) * 4);
  if (!packed) {
    let x = 0;
    for (const grid of reliefGrids(source)) {
      writeRelief(pixels, width, x, grid.columns, grid.rows, grid.cell, grid.heights);
      x += grid.columns;
    }
  } else {
    if (!m) return packed;
    for (let row = 0; row < n; row++)
      pixels.set(packed.subarray(row * n * 4, (row + 1) * n * 4), row * width * 4);
    for (let row = 0; row < m.rows; row++) {
      const start = 4 * (n * n + row * m.columns);
      pixels.set(packed.subarray(start, start + m.columns * 4), (row * width + n) * 4);
    }
  }
  return pixels;
}
/**
 * Normal, hollow and talus texels for a `columns` x `rows` height grid at `cell` metres, written
 * into the atlas from column `x0`. The talus and hollow reach are in metres, so a 4 m grid reads
 * the same landforms as the 9.8 m collar, only sharper.
 */
export function writeRelief(
  pixels: Uint16Array,
  width: number,
  x0: number,
  columns: number,
  rows: number,
  cell: number,
  heights: ArrayLike<number>,
): void {
  const at = (row: number, column: number): number =>
    heights[
      Math.min(rows - 1, Math.max(0, row)) * columns + Math.min(columns - 1, Math.max(0, column))
    ] as number;
  const slopes = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++)
      slopes[row * columns + column] = Math.atan(
        Math.hypot(
          (at(row, column + 1) - at(row, column - 1)) / (2 * cell),
          (at(row + 1, column) - at(row - 1, column)) / (2 * cell),
        ),
      );
  const slopeAt = (row: number, column: number): number =>
    slopes[
      Math.min(rows - 1, Math.max(0, row)) * columns + Math.min(columns - 1, Math.max(0, column))
    ] as number;
  const degrees = Math.PI / 180;
  const band = (edge0: number, edge1: number, value: number): number => {
    const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  // The 9.8 m collar measured a hollow across 2 cells and talus within 3 cells; keep those metres.
  const span = Math.max(2, Math.round(19.6 / cell));
  const step = Math.max(1, Math.round(9.8 / cell));
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const height = at(row, column);
      const dx = (at(row, column + 1) - at(row, column - 1)) / (2 * cell);
      const dz = (at(row + 1, column) - at(row - 1, column)) / (2 * cell);
      const length = Math.hypot(dx, 1, dz);
      // A gully 5 m deep across 20 m reads near +1.
      const laplacian =
        (at(row, column - span) +
          at(row, column + span) +
          at(row - span, column) +
          at(row + span, column) -
          4 * height) /
        (span * cell) ** 2;
      const slope = slopes[row * columns + column] as number;
      const talus =
        band(22 * degrees, 28 * degrees, slope) * (1 - band(38 * degrees, 44 * degrees, slope));
      // Talus lies at 25-40 degrees under a face steeper than about 45 degrees within 30 m uphill.
      // Off talus the product is 0 whatever the face: the 7x7 scan ran for every texel and cost most
      // of 1.85 s of the forest load.
      let cliffAbove = 0;
      if (talus > 0)
        for (let dr = -3; dr <= 3; dr++)
          for (let dc = -3; dc <= 3; dc++)
            if (at(row + dr * step, column + dc * step) > height + 8)
              cliffAbove = Math.max(
                cliffAbove,
                band(42 * degrees, 50 * degrees, slopeAt(row + dr * step, column + dc * step)),
              );
      const texel = (row * width + x0 + column) * 4;
      pixels[texel] = DataUtils.toHalfFloat(-dx / length);
      pixels[texel + 1] = DataUtils.toHalfFloat(-dz / length);
      pixels[texel + 2] = DataUtils.toHalfFloat(Math.max(-1, Math.min(1, laplacian * 20)));
      pixels[texel + 3] = DataUtils.toHalfFloat(talus * cliffAbove);
    }
}

// Compare a 3x3 spread including the clamped edges, retaining the full slope and talus neighbourhood.
export function checkRelief(
  grids: ReturnType<typeof reliefGrids>,
  pixels: Uint16Array,
  tolerance: number,
) {
  let base = 0;
  for (const { columns, rows, cell, heights } of grids) {
    const radius = Math.max(
      2,
      Math.round(19.6 / cell),
      3 * Math.max(1, Math.round(9.8 / cell)) + 1,
    );
    for (const y of [0, rows >> 1, rows - 1])
      for (const x of [0, columns >> 1, columns - 1]) {
        const left = Math.max(0, x - radius);
        const top = Math.max(0, y - radius);
        const w = Math.min(columns, x + radius + 1) - left;
        const h = Math.min(rows, y + radius + 1) - top;
        const window = Float64Array.from(
          { length: w * h },
          (_, i) => heights[(top + Math.floor(i / w)) * columns + left + (i % w)] as number,
        );
        const expected = new Uint16Array(4 * w * h);
        writeRelief(expected, w, 0, w, h, cell, window);
        for (let c = 0; c < 4; c++) {
          const a = pixels[base + 4 * (y * columns + x) + c];
          const b = expected[4 * ((y - top) * w + x - left) + c];
          if (
            a === undefined ||
            b === undefined ||
            (a !== b &&
              !(
                tolerance > 0 &&
                Math.abs(DataUtils.fromHalfFloat(a) - DataUtils.fromHalfFloat(b)) <= tolerance
              ))
          )
            throw new Error(`Relief mismatch at ${x},${y} channel ${c}`);
        }
      }
    base += 4 * columns * rows;
  }
  if (base !== pixels.length) throw new Error("Relief length mismatch");
}
