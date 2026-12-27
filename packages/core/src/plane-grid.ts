import type { BufferAttribute, PlaneGeometry } from "three";

export interface IPlaneGrid {
  /** Sample the original PlaneGeometry triangles. Outside the axes, extrapolate the edge cell. */
  surfaceAt(x: number, z: number): number;
  /** Cell to the left of an exact edge, clamped to the resident columns. */
  columnAt(x: number): number;
  /** Half-open range of cell rows intersecting a closed Z interval. */
  rowsBetween(minZ: number, maxZ: number): { start: number; end: number };
  /** Select a conservative X window per row, given left/right slopes along decreasing Z.
   * A non-finite slope restores the full columns. Requires six indices per cell in row order. */
  clipRows(
    start: number,
    end: number,
    eye: { x: number; z: number },
    left: number,
    right: number,
    margin?: number,
  ): void;
}

function axis(data: Float32Array, offset: number, step: number, cells: number) {
  const values = new Float32Array(cells + 1);
  for (let i = 0; i <= cells; i++) {
    const value = data[offset + i * step] as number;
    if (!Number.isFinite(value) || (i > 0 && value <= (values[i - 1] as number)))
      throw new Error("planeGrid requires strictly increasing X and Z axes");
    values[i] = value;
  }
  // Seed searches with a narrow bin. Check the actual stretched edges for exact ties.
  const size = cells * 4;
  const bins = new Uint32Array(size);
  const origin = values[0] as number;
  const scale = bins.length / ((values[cells] as number) - origin);
  let first = 0;
  for (let bin = 0; bin < bins.length; bin++) {
    while (first + 1 < cells && ((values[first + 1] as number) - origin) * scale < bin) first++;
    bins[bin] = first;
  }
  function locate(value: number): number {
    const bin = Math.floor((value - origin) * scale);
    if (bin < 0) return 0;
    if (bin >= size) return cells - 1;
    let cell = bins[bin] as number;
    while (cell + 1 < cells && (values[cell + 1] as number) < value) cell++;
    return cell;
  }
  return { values, locate };
}

function windowFor(
  g: PlaneGeometry,
  full: BufferAttribute,
  cols: number,
  rows: number,
  z: Float32Array,
  column: (x: number) => number,
) {
  if (full.count !== cols * rows * 6 || full.itemSize !== 1)
    throw new Error("planeGrid clipping requires six indices per cell");
  const partial = full.clone();
  const wanted = new Uint32Array(2 * rows);
  const kept = new Uint32Array(2 * rows);
  let first = 0;
  let last = 0;
  let used = 0;
  let version = -1;
  let padding = -1;
  function rebuild(start: number, end: number, margin: number) {
    first = start;
    last = end;
    used = 0;
    version = full.version;
    padding = margin;
    const src = full.array;
    const dest = partial.array;
    for (let row = start; row < end; row++) {
      const lo = Math.max(0, (wanted[2 * row] as number) - margin);
      const hi = Math.min(cols, (wanted[2 * row + 1] as number) + margin);
      kept[2 * row] = lo;
      kept[2 * row + 1] = hi;
      dest.set(src.subarray((row * cols + lo) * 6, (row * cols + hi) * 6), used);
      used += (hi - lo) * 6;
    }
    partial.clearUpdateRanges();
    partial.addUpdateRange(0, used);
    partial.needsUpdate = true;
  }
  function clip(
    start: number,
    end: number,
    eye: { x: number; z: number },
    left: number,
    right: number,
    margin: number,
  ) {
    let stale = start < first || end > last || version !== full.version || padding !== margin;
    let cells = 0;
    const { x, z: eyeZ } = eye;
    for (let row = start; row < end; row++) {
      const far = Math.max(0, eyeZ - (z[row] as number));
      const near = Math.max(0, eyeZ - (z[row + 1] as number));
      const lo = column(x + left * (left < 0 ? far : near));
      const hi = column(x + right * (right > 0 ? far : near)) + 1;
      wanted[2 * row] = lo;
      wanted[2 * row + 1] = hi;
      stale ||= lo < (kept[2 * row] as number) || hi > (kept[2 * row + 1] as number);
      cells += hi - lo;
    }
    if (stale || used > 6 * (cells + (end - start) * 4 * margin)) rebuild(start, end, margin);
    g.setIndex(partial);
    g.setDrawRange(0, used);
  }
  return { full, partial, clip };
}

const grids = new WeakMap<PlaneGeometry, IPlaneGrid>();

/** Read a packed XZ plane with fixed, potentially stretched horizontal axes and live Y values. */
export function planeGrid(g: PlaneGeometry): IPlaneGrid {
  const cached = grids.get(g);
  return cached ?? createGrid(g);
}

function createGrid(g: PlaneGeometry): IPlaneGrid {
  const cols = Math.floor(g.parameters.widthSegments);
  const rows = Math.floor(g.parameters.heightSegments);
  const stride = 3 * (cols + 1);
  const p = g.getAttribute("position");
  const data = p.array;
  if (
    !(data instanceof Float32Array) ||
    p.itemSize !== 3 ||
    cols < 1 ||
    rows < 1 ||
    data.length !== stride * (rows + 1)
  )
    throw new Error("planeGrid requires packed Float32 XYZ positions in plane row order");
  const col = axis(data, 0, 3, cols);
  const row = axis(data, 2, stride, rows);
  let window: ReturnType<typeof windowFor> | undefined;
  const findX = col.locate;
  const findZ = row.locate;
  const grid: IPlaneGrid = {
    columnAt: col.locate,
    surfaceAt(x, z) {
      const i = findZ(z) * stride + findX(x) * 3;
      const x0 = data[i] as number;
      const z0 = data[i + 2] as number;
      const u = (x - x0) / ((data[i + 3] as number) - x0);
      const v = (z - z0) / ((data[i + stride + 2] as number) - z0);
      const b = data[i + stride + 1] as number;
      const c = data[i + 4] as number;
      return u + v <= 1
        ? (data[i + 1] as number) * (1 - u - v) + b * v + c * u
        : (data[i + stride + 4] as number) * (u + v - 1) + b * (1 - u) + c * (1 - v);
    },
    rowsBetween(minZ, maxZ) {
      const z = row.values;
      if (minZ > maxZ || maxZ < (z[0] as number)) return { start: 0, end: 0 };
      if (minZ > (z[rows] as number)) return { start: rows, end: rows };
      const start = row.locate(minZ);
      const last = row.locate(maxZ);
      const end = last + 1 < rows && z[last + 1] === maxZ ? last + 2 : last + 1;
      return { start, end };
    },
    clipRows(start, end, eye, left, right, margin = 0) {
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        start > end ||
        end > rows ||
        !Number.isSafeInteger(margin) ||
        margin < 0
      )
        throw new RangeError("planeGrid invalid row range or margin");
      const current = g.index;
      if (!current) throw new Error("planeGrid clipping requires an indexed plane");
      const source = current === window?.partial ? window.full : current;
      if (!window || source !== window.full)
        window = windowFor(g, source, cols, rows, row.values, col.locate);
      if (start === end || !Number.isFinite(left) || !Number.isFinite(right) || left > right) {
        g.setIndex(source);
        g.setDrawRange(start * cols * 6, (end - start) * cols * 6);
        return;
      }
      window.clip(start, end, eye, left, right, margin);
    },
  };
  grids.set(g, grid);
  return grid;
}
