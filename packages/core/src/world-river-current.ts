/*
 * Steady river current around rocks, baked once per river.
 *
 * Adapted from WateryJS `bakeReach` (src/reach.js:183-330 at
 * https://github.com/maxliebscher/WateryJS/tree/f749a140a42122c346f0d8afd407f4381f3f10ec),
 * circle obstacles only, with the bed read from the game's own ground.
 *
 * MIT License. Copyright (c) 2026 Max Liebscher and WateryJS contributors.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the "Software"), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions: The above copyright notice
 * and this permission notice shall be included in all copies or substantial portions of the
 * Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
 * PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR
 * ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
 * ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/** A rock standing in a river, in world metres. The current parts around it and slows in its lee. */
export interface IRiverObstacle {
  readonly x: number;
  readonly z: number;
  /** Metres from its centre to its waterline. */
  readonly radius: number;
  /** 1 (default) is a solid rock; 0 lets the water through untouched. */
  readonly resistance?: number;
}

/** What the bake reads under the river: any ground with `heightAt`, clamped to its own region. */
export interface IRiverBed {
  heightAt(x: number, z: number): number;
}

/**
 * One river's baked current: `columns` cells across each of `station.length` rows down the
 * centreline, `half` metres either side of it. Speeds are m/s along the downstream tangent
 * (`along`) and to its left (`across`).
 */
export interface IRiverCurrentField {
  readonly station: Float64Array;
  readonly half: number;
  readonly columns: number;
  readonly along: Float32Array;
  readonly across: Float32Array;
  readonly foam: Float32Array;
}

/** Rows a river may bake into, so one long river cannot take the heap. */
export const RIVER_CURRENT_MAX_ROWS = 4096;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(x, hi));
const smooth = (x: number): number => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

type Points = readonly (readonly number[])[];

/** A rock in the river's own frame: metres down the centreline and metres to its left. */
interface IPlacedRock {
  readonly s: number;
  readonly y: number;
  readonly radius: number;
  readonly resistance: number;
}

/** The working arrays one bake fills, stage by stage. */
interface IBake {
  readonly rocks: readonly IPlacedRock[];
  readonly rows: number;
  readonly columns: number;
  readonly half: number;
  /** Metres across one cell. */
  readonly dy: number;
  readonly speed: number;
  readonly first: Uint32Array;
  readonly station: Float64Array;
  readonly area: Float64Array;
  readonly depth: Float32Array;
  readonly along: Float32Array;
  readonly across: Float32Array;
  readonly share: Float64Array;
  readonly vortex: Float32Array;
  readonly foam: Float32Array;
}

/**
 * Bake the current of one river around the rocks that stand in it, or `undefined` when none does,
 * so the river keeps the uniform tangent flow it had before.
 *
 * The flow `speed * median wet area` crosses every row. Bed depth (from `bed`, else a flat 1 m),
 * bank friction and each rock's solid core, shoulder and lee divide it between the cells; the
 * change of each cell's share down the river becomes the sideways current, and a small
 * counter-rotating pair plus a foam wake trail behind each rock.
 */
export function bakeRiverCurrent(
  points: Points,
  width: number,
  speed: number,
  reach: number,
  obstacles: readonly IRiverObstacle[],
  bed: IRiverBed | undefined,
): IRiverCurrentField | undefined {
  const start = stations(points);
  // The bed's water reaches the whole drawn reach; a flat bed stands only across the channel.
  const half = bed === undefined ? width / 2 : reach;
  const rocks = placeRocks(points, start, half, obstacles);
  if (rocks.length === 0 || !(speed > 0)) return undefined;
  const smallest = Math.min(...rocks.map((rock) => rock.radius));
  const columns = clamp(Math.ceil((2 * half) / (0.75 * smallest)), 21, 129);
  const first = layoutRows(start, rocks);
  const rows = (first[first.length - 1] as number) + 1;
  const cells = rows * columns;
  const bake: IBake = {
    across: new Float32Array(cells),
    along: new Float32Array(cells),
    area: new Float64Array(rows),
    columns,
    depth: new Float32Array(cells),
    dy: (2 * half) / columns,
    first,
    foam: new Float32Array(cells),
    half,
    rocks,
    rows,
    share: new Float64Array(cells),
    speed,
    station: new Float64Array(rows),
    vortex: new Float32Array(cells),
  };
  profile(bake, points, start, bed);
  for (const rock of rocks) obstruct(bake, rock);
  const flow = medianArea(bake) * speed;
  // A row the rocks close carries nothing; the river keeps its uniform flow instead.
  if (!divide(bake, flow)) return undefined;
  sideways(bake);
  for (const rock of rocks) shed(bake, rock);
  settle(bake, flow);
  return {
    across: bake.across,
    along: bake.along,
    columns,
    foam: bake.foam,
    half,
    station: bake.station,
  };
}

/** Metres down the centreline at each ribbon point. */
function stations(points: Points): Float64Array {
  const start = new Float64Array(points.length);
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1] as readonly number[];
    const b = points[k] as readonly number[];
    const run = Math.hypot(
      (b[0] as number) - (a[0] as number),
      (b[2] as number) - (a[2] as number),
    );
    start[k] = (start[k - 1] as number) + run;
  }
  return start;
}

/** The rocks that stand inside the river, in its own frame; the rest are ignored. */
function placeRocks(
  points: Points,
  start: Float64Array,
  half: number,
  obstacles: readonly IRiverObstacle[],
): IPlacedRock[] {
  const total = start[start.length - 1] as number;
  const rocks: IPlacedRock[] = [];
  for (const rock of obstacles) {
    const where = project(points, start, rock.x, rock.z);
    const inside = Math.abs(where.y) - rock.radius < half && where.s > 0 && where.s < total;
    if (inside)
      rocks.push({ radius: rock.radius, resistance: rock.resistance ?? 1, s: where.s, y: where.y });
  }
  return rocks;
}

/**
 * The first row of each ribbon point. Rows are at most `maxStep` apart, and a rock's radius apart
 * in a stretch it stands in, so the smallest rock spans at least two rows.
 */
function layoutRows(start: Float64Array, rocks: readonly IPlacedRock[]): Uint32Array {
  const total = start[start.length - 1] as number;
  const maxStep = Math.max(0.4, total / (RIVER_CURRENT_MAX_ROWS * 0.75));
  const first = new Uint32Array(start.length);
  let rows = 1;
  for (let k = 1; k < start.length; k += 1) {
    const lo = start[k - 1] as number;
    const hi = start[k] as number;
    let spacing = maxStep;
    for (const rock of rocks)
      if (rock.s + rock.radius >= lo && rock.s - rock.radius <= hi)
        spacing = Math.min(spacing, rock.radius);
    rows += Math.max(1, Math.ceil((hi - lo) / spacing));
    if (rows > RIVER_CURRENT_MAX_ROWS)
      throw new Error(
        `TN_WATER_BODIES_INVALID: a river around rocks bakes past ${RIVER_CURRENT_MAX_ROWS} rows; use fewer, larger rocks or shorter rivers.`,
      );
    first[k] = rows - 1;
  }
  return first;
}

/** Each row's station, and each wet cell's depth and unscaled speed: deep water and mid-channel run fastest. */
function profile(
  bake: IBake,
  points: Points,
  start: Float64Array,
  bed: IRiverBed | undefined,
): void {
  const { columns, first, half, station } = bake;
  const at = { x: 0, z: 0 };
  for (let j = 0, k = 0; j < bake.rows; j += 1) {
    while (k < first.length - 2 && j > (first[k + 1] as number)) k += 1;
    const t = (j - (first[k] as number)) / ((first[k + 1] as number) - (first[k] as number));
    const s = (start[k] as number) + ((start[k + 1] as number) - (start[k] as number)) * t;
    station[j] = s;
    const a = points[k] as readonly number[];
    const b = points[k + 1] as readonly number[];
    const level = (a[1] as number) + ((b[1] as number) - (a[1] as number)) * t;
    for (let i = 0; i < columns; i += 1) {
      const r = ((i + 0.5) / columns) * 2 - 1;
      let d = 1;
      if (bed !== undefined) {
        worldAt(points, start, s, r * half, at);
        d = level - bed.heightAt(at.x, at.z);
      }
      if (!Number.isFinite(d))
        throw new Error("TN_WATER_BODIES_INVALID: the river bed returned a non-finite height.");
      if (d <= 0) continue;
      const cell = j * columns + i;
      bake.depth[cell] = d;
      bake.area[j] = (bake.area[j] as number) + bake.dy * d;
      bake.along[cell] = Math.cbrt(d * d) * smooth((1 - Math.abs(r)) / 0.19);
    }
  }
}

/** One rock's solid core removes wet area; its pressure shoulder and recovering lee slow the water. */
function obstruct(bake: IBake, rock: IPlacedRock): void {
  if (rock.resistance === 0) return;
  const { columns, half } = bake;
  for (let j = 0; j < bake.rows; j += 1) {
    const x = ((bake.station[j] as number) - rock.s) / rock.radius;
    if (x < -2.7 || x > 9) continue;
    for (let i = 0; i < columns; i += 1) {
      const cell = j * columns + i;
      const v = ((((i + 0.5) / columns) * 2 - 1) * half - rock.y) / rock.radius;
      const rr = x * x + v * v;
      if (rr < 1) bake.depth[cell] = (bake.depth[cell] as number) * (1 - rock.resistance);
      const shoulder = 1 - smooth((rr - 1) / 5.76);
      const lee = x > 0 ? 0.89 * (1 - smooth(x / 9)) * Math.exp((-v * v) / (1 + 0.08 * x)) : 0;
      bake.along[cell] =
        (bake.along[cell] as number) * (1 - rock.resistance * Math.max(shoulder, lee));
    }
  }
}

/** The median wet area of the ribbon's own stations, measured before any rock took its share. */
function medianArea(bake: IBake): number {
  const areas = Float64Array.from(bake.first, (j) => bake.area[j] as number).sort();
  return areas[areas.length >> 1] as number;
}

/** Scale every row to carry `flow`, and record each cell's running share of it; false when a row is shut. */
function divide(bake: IBake, flow: number): boolean {
  const { columns, depth, along, share } = bake;
  for (let j = 0; j < bake.rows; j += 1) {
    let flux = 0;
    for (let cell = j * columns; cell < (j + 1) * columns; cell += 1) {
      const part = (depth[cell] as number) * bake.dy * (along[cell] as number);
      share[cell] = flux + 0.5 * part;
      flux += part;
    }
    if (!(flux > 0)) return false;
    for (let cell = j * columns; cell < (j + 1) * columns; cell += 1) {
      along[cell] = (depth[cell] as number) > 0 ? ((along[cell] as number) * flow) / flux : 0;
      share[cell] = ((share[cell] as number) * flow) / flux;
    }
  }
  return true;
}

/** Where a cell's share of the flow changes down the river, the water moves sideways. */
function sideways(bake: IBake): void {
  const { columns, station, share } = bake;
  for (let j = 0; j < bake.rows; j += 1) {
    const a = Math.max(0, j - 1);
    const b = Math.min(bake.rows - 1, j + 1);
    const ds = (station[b] as number) - (station[a] as number);
    for (let i = 0; i < columns; i += 1) {
      const cell = j * columns + i;
      const u = bake.along[cell] as number;
      if (!u) continue;
      const change = ((share[b * columns + i] as number) - (share[a * columns + i] as number)) / ds;
      bake.across[cell] = clamp(-change / (bake.depth[cell] as number), -u, u);
    }
  }
}

/** A divergence-free pair behind one rock, and two foam ribbons shed off its sides. */
function shed(bake: IBake, rock: IPlacedRock): void {
  if (rock.resistance === 0) return;
  const tail = clamp(4 * Math.max(rock.radius, 0.06), 0.35, 3.4);
  const width = Math.max(rock.radius, 0.06);
  const amp = 0.12 * bake.speed * rock.resistance;
  for (let j = 0; j < bake.rows; j += 1) {
    const x = (bake.station[j] as number) - (rock.s + rock.radius);
    if (x < 0 || x > tail * 4) continue;
    const X = x / tail;
    const ramp = smooth(X / 0.22);
    const rampD = X < 0.22 ? (6 * (X / 0.22) * (1 - X / 0.22)) / 0.22 : 0;
    const decay = Math.exp(-X / 1.55);
    const f = ramp * decay;
    const df = (rampD - ramp / 1.55) * decay;
    const spread = rock.radius * 0.55 * Math.exp(-x / (tail * 0.9));
    const ribbon = Math.max(bake.dy * 0.8, Math.min(0.24, rock.radius * 0.13 + x * 0.018), 0.025);
    const fade = Math.exp(-x / (tail * 1.7)) * rock.resistance;
    for (let i = 0; i < bake.columns; i += 1) {
      const cell = j * bake.columns + i;
      const y = (((i + 0.5) / bake.columns) * 2 - 1) * bake.half;
      const Y = (y - rock.y) / width;
      if (!bake.depth[cell] || Math.abs(Y) > 3.6) continue;
      const g = Math.exp(-0.5 * Y * Y);
      bake.along[cell] = Math.max(0, (bake.along[cell] as number) + amp * f * (1 - Y * Y) * g);
      bake.vortex[cell] = (bake.vortex[cell] as number) - amp * (width / tail) * df * Y * g;
      const side = Math.max(
        Math.exp(-0.5 * ((y - rock.y - spread) / ribbon) ** 2),
        Math.exp(-0.5 * ((y - rock.y + spread) / ribbon) ** 2),
      );
      const centre = 0.38 * Math.exp(-0.5 * ((y - rock.y) / (ribbon * 1.45)) ** 2);
      const foam = clamp(0.94 * fade * Math.max(side, centre), 0, 1);
      bake.foam[cell] = Math.max(bake.foam[cell] as number, foam);
    }
  }
}

/** Rescale each row so the wake pairs add no water, then add their sideways part. */
function settle(bake: IBake, flow: number): void {
  const { columns, depth, along, across, vortex } = bake;
  for (let j = 0; j < bake.rows; j += 1) {
    let flux = 0;
    for (let cell = j * columns; cell < (j + 1) * columns; cell += 1)
      flux += (depth[cell] as number) * bake.dy * (along[cell] as number);
    const scale = flux > 0 ? flow / flux : 0;
    for (let cell = j * columns; cell < (j + 1) * columns; cell += 1) {
      along[cell] = (along[cell] as number) * scale;
      const u = along[cell] as number;
      if (depth[cell])
        across[cell] = clamp((across[cell] as number) + (vortex[cell] as number), -u, u);
    }
  }
}

/**
 * Read one baked channel at metres `s` down the centreline and `y` to its left: bilinear between
 * the two rows and two columns around it, clamped at the ends and banks.
 */
export function sampleRiverCurrent(
  field: IRiverCurrentField,
  channel: Float32Array,
  s: number,
  y: number,
): number {
  const { station, half, columns } = field;
  let lo = 0;
  let hi = station.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((station[mid] as number) <= s) lo = mid;
    else hi = mid;
  }
  const span = (station[hi] as number) - (station[lo] as number);
  const t = span > 0 ? clamp((s - (station[lo] as number)) / span, 0, 1) : 0;
  const row = (j: number): number => {
    const c = clamp(((y / half + 1) / 2) * columns - 0.5, 0, columns - 1);
    const i = Math.min(columns - 2, Math.floor(c));
    const u = c - i;
    const base = j * columns + i;
    return (channel[base] as number) * (1 - u) + (channel[base + 1] as number) * u;
  };
  return row(lo) * (1 - t) + row(hi) * t;
}

/** The point `y` metres left of the centreline at `s` metres down it. */
function worldAt(
  points: readonly (readonly number[])[],
  start: Float64Array,
  s: number,
  y: number,
  out: { x: number; z: number },
): void {
  let k = 0;
  while (k < points.length - 2 && (start[k + 1] as number) < s) k += 1;
  const a = points[k] as readonly number[];
  const b = points[k + 1] as readonly number[];
  const dx = (b[0] as number) - (a[0] as number);
  const dz = (b[2] as number) - (a[2] as number);
  const length = Math.hypot(dx, dz) || 1;
  const t = (s - (start[k] as number)) / length;
  out.x = (a[0] as number) + dx * t - (dz / length) * y;
  out.z = (a[2] as number) + dz * t + (dx / length) * y;
}

/** Where (x, z) stands against the centreline: metres down it and metres to its left. */
function project(
  points: readonly (readonly number[])[],
  start: Float64Array,
  x: number,
  z: number,
): { s: number; y: number } {
  let best = Number.POSITIVE_INFINITY;
  let s = 0;
  let y = 0;
  for (let k = 0; k + 1 < points.length; k += 1) {
    const a = points[k] as readonly number[];
    const b = points[k + 1] as readonly number[];
    const dx = (b[0] as number) - (a[0] as number);
    const dz = (b[2] as number) - (a[2] as number);
    const length2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - (a[0] as number)) * dx + (z - (a[2] as number)) * dz) / length2, 0, 1);
    const ex = x - (a[0] as number) - dx * t;
    const ez = z - (a[2] as number) - dz * t;
    const distance = Math.hypot(ex, ez);
    if (distance < best) {
      best = distance;
      const length = Math.sqrt(length2);
      s = (start[k] as number) + length * t;
      y = (-ex * dz + ez * dx) / length;
    }
  }
  return { s, y };
}
