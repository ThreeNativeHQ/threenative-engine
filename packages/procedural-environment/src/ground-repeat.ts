/** Three 8-bit RGB maps of one patch of ground, row by row. */
export interface IGroundMaps {
  readonly width: number;
  readonly height: number;
  readonly color: Buffer;
  readonly normal: Buffer;
  readonly surface: Buffer;
}

const KINDS = ["color", "normal", "surface"] as const;
/** Texels over which the two sides of a cut blend. */
const FEATHER = 2;

/** The same maps with rows and columns swapped, so one routine wraps both directions. */
function turned(maps: IGroundMaps): IGroundMaps {
  const { height: w, width: h } = maps;
  const turn = (from: Buffer) => {
    const to = Buffer.alloc(from.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        from.copy(to, (y * w + x) * 3, (x * h + y) * 3, (x * h + y) * 3 + 3);
    return to;
  };
  return {
    color: turn(maps.color),
    height: h,
    normal: turn(maps.normal),
    surface: turn(maps.surface),
    width: w,
  };
}

/** How much two texels differ, in color and in relief. */
const gap = ({ color, normal }: IGroundMaps, a: number, b: number): number => {
  let sum = 0;
  for (let c = 0; c < 3; c++)
    sum +=
      Math.abs((color[a + c] as number) - (color[b + c] as number)) +
      Math.abs((normal[a + c] as number) - (normal[b + c] as number)) / 2;
  return sum;
};

/** The width at which the patch looks most like its own start: a whole number of slabs or planks. */
function period(maps: IGroundMaps, least: number, most: number, overlap: number): number {
  const { height, width } = maps;
  const score = (w: number, step: number) => {
    let [sum, count] = [0, 0];
    for (let y = step >> 1; y < height; y += step)
      for (let x = 0; x < overlap; x += step, count++)
        sum += gap(maps, (y * width + x) * 3, (y * width + x + w) * 3);
    return sum / count;
  };
  const best = (from: number, to: number, stride: number, step: number) => {
    let [found, low] = [from, Number.POSITIVE_INFINITY];
    for (let w = from; w <= to; w += stride) {
      const value = score(w, step);
      if (value < low) [found, low] = [w, value];
    }
    return found;
  };
  const rough = best(least, most, 2, 7);
  return best(Math.max(least, rough - 3), Math.min(most, rough + 3), 1, 3);
}

/**
 * For each row, the column where the patch's continuation hands over to its start. The path follows
 * the texels where both agree, so it runs along joints and around stones (Efros and Freeman 2001,
 * image quilting). It ends on the column it starts on, because the rows repeat too.
 */
function cut(
  maps: IGroundMaps,
  rows: number,
  period: number,
  overlap: number,
  closed: boolean,
): Int32Array {
  const { width } = maps;
  const [from, to] = [FEATHER, overlap - FEATHER - 1];
  const cost = new Float32Array(rows * overlap);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < overlap; x++)
      cost[y * overlap + x] = gap(maps, (y * width + x) * 3, (y * width + x + period) * 3) + 1;
  const trace = (start?: number): Int32Array => {
    const total = Float32Array.from(cost);
    const allowed = (x: number) => start === undefined || x === start;
    for (let x = 0; x < overlap; x++)
      if (x < from || x > to || !allowed(x)) total[x] = Number.POSITIVE_INFINITY;
    for (let y = 1; y < rows; y++)
      for (let x = 0; x < overlap; x++) {
        const k = (y - 1) * overlap + x;
        const above = Math.min(
          x > from ? (total[k - 1] as number) : Number.POSITIVE_INFINITY,
          total[k] as number,
          x < to ? (total[k + 1] as number) : Number.POSITIVE_INFINITY,
        );
        total[y * overlap + x] =
          x < from || x > to ? Number.POSITIVE_INFINITY : (cost[y * overlap + x] as number) + above;
      }
    const path = new Int32Array(rows);
    let x = start ?? from;
    if (start === undefined)
      for (let i = from; i <= to; i++)
        if (
          (total[(rows - 1) * overlap + i] as number) < (total[(rows - 1) * overlap + x] as number)
        )
          x = i;
    for (let y = rows - 1; y >= 0; y--) {
      path[y] = x;
      if (y === 0) break;
      const k = (y - 1) * overlap;
      for (const next of [x - 1, x + 1])
        if (next >= from && next <= to && (total[k + next] as number) < (total[k + x] as number))
          x = next;
    }
    return path;
  };
  const free = trace();
  return closed ? trace(free[rows >> 1]) : free;
}

/** Wraps the columns: the strip past `period` replaces the start of the patch up to the cut. */
function wrapColumns(maps: IGroundMaps, least: number, most: number, closed: boolean): IGroundMaps {
  const { height, width } = maps;
  const overlap = width - most;
  const w = period(maps, least, most, overlap);
  const path = cut(maps, height, w, overlap, closed);
  const [color, normal, surface] = KINDS.map((kind) => {
    const from = maps[kind];
    const to = Buffer.alloc(w * height * 3);
    for (let y = 0; y < height; y++) {
      const seam = path[y] as number;
      from.copy(to, y * w * 3, y * width * 3, (y * width + w) * 3);
      for (let x = 0; x < seam + FEATHER; x++) {
        const share = Math.min(1, Math.max(0, (seam + FEATHER - x) / (2 * FEATHER)));
        for (let c = 0; c < 3; c++) {
          const at = (y * width + x) * 3 + c;
          to[(y * w + x) * 3 + c] = Math.round(
            (from[at] as number) * (1 - share) + (from[at + w * 3] as number) * share,
          );
        }
      }
    }
    return to;
  }) as [Buffer, Buffer, Buffer];
  return { color, height, normal, surface, width: w };
}

/** Resamples maps that repeat to a new size, reading across the edges. */
function resized(maps: IGroundMaps, width: number, height: number): IGroundMaps {
  const [sx, sy] = [maps.width / width, maps.height / height];
  const [color, normal, surface] = KINDS.map((kind) => {
    const from = maps[kind];
    const to = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) * sy - 0.5 + maps.height;
      const [j, b] = [Math.floor(v), v - Math.floor(v)];
      const [r0, r1] = [(j % maps.height) * maps.width, ((j + 1) % maps.height) * maps.width];
      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) * sx - 0.5 + maps.width;
        const [i, a] = [Math.floor(u), u - Math.floor(u)];
        const [c0, c1] = [i % maps.width, (i + 1) % maps.width];
        for (let c = 0; c < 3; c++) {
          const at = (row: number, column: number) => from[(row + column) * 3 + c] as number;
          to[(y * width + x) * 3 + c] = Math.round(
            (at(r0, c0) * (1 - a) + at(r0, c1) * a) * (1 - b) +
              (at(r1, c0) * (1 - a) + at(r1, c1) * a) * b,
          );
        }
      }
    }
    return to;
  }) as [Buffer, Buffer, Buffer];
  return { color, height, normal, surface, width };
}

/** The mean of each channel around every texel, within `radius` and across the edges. */
function blurred({ color, height, width }: IGroundMaps, radius: number): Float32Array {
  let from = Float32Array.from(color);
  // Two passes of a box make a tent, which leaves no square marks.
  for (const [count, length, step, stride] of [
    [height, width, 3, width * 3],
    [width, height, width * 3, 3],
    [height, width, 3, width * 3],
    [width, height, width * 3, 3],
  ] as const) {
    const to = new Float32Array(from.length);
    const reach = Math.min(radius, (length - 1) >> 1);
    for (let line = 0; line < count; line++)
      for (let c = 0; c < 3; c++) {
        const at = (i: number) => line * stride + (((i % length) + length) % length) * step + c;
        let sum = 0;
        for (let i = -reach; i <= reach; i++) sum += from[at(i)] as number;
        for (let i = 0; i < length; i++) {
          to[at(i)] = sum / (2 * reach + 1);
          sum += (from[at(i + reach + 1)] as number) - (from[at(i - reach)] as number);
        }
      }
    from = to;
  }
  return from;
}

/** Fades patches wider than `radius` texels towards the mean color, so they do not mark the repeat. */
export function evenGround(maps: IGroundMaps, radius: number, amount: number): IGroundMaps {
  if (amount === 0) return maps;
  const around = blurred(maps, Math.max(1, Math.round(radius)));
  const mean = [0, 0, 0];
  for (let i = 0; i < around.length; i++)
    mean[i % 3] = (mean[i % 3] as number) + ((around[i] as number) * 3) / around.length;
  const color = Buffer.alloc(maps.color.length);
  for (let i = 0; i < color.length; i++) {
    const shift = ((mean[i % 3] as number) - (around[i] as number)) * amount;
    color[i] = Math.min(255, Math.max(0, Math.round((maps.color[i] as number) + shift)));
  }
  return { ...maps, color };
}

/** A patch is this much larger than the repeat it is cut to: 10 percent of play and a 25 percent overlap. */
export const REPEAT_MARGIN = 1.35;

/**
 * Cuts a patch `REPEAT_MARGIN` times `size` to maps that repeat without a seam. The repeat snaps to
 * the pattern within 10 percent of `size`; the size it found comes back in the unit of `size`.
 */
export function repeatGround(
  patch: IGroundMaps,
  size: readonly [number, number],
  resolution: number,
): { maps: IGroundMaps; size: [number, number] } {
  const span = (extent: number) =>
    [
      Math.round((extent * 0.9) / REPEAT_MARGIN),
      Math.round((extent * 1.1) / REPEAT_MARGIN),
    ] as const;
  const across = wrapColumns(patch, ...span(patch.width), false);
  const both = turned(wrapColumns(turned(across), ...span(patch.height), true));
  const found: [number, number] = [
    (both.width / patch.width) * REPEAT_MARGIN * size[0],
    (both.height / patch.height) * REPEAT_MARGIN * size[1],
  ];
  const long = Math.max(...size);
  const [w, h] = size.map((s) => Math.round((resolution * s) / long)) as [number, number];
  return { maps: resized(both, w, h), size: found };
}
