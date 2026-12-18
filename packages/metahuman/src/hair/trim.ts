import { N, stride } from "./curves.js";
import { refinementRows, staggerEnd } from "./lock-refine.js";
import type { IBaseGroom, IHairAsset, IHairRecipe } from "./types.js";

// Imported grooms subsample the original fibers. Cascade groups children by
// guide, so its stable key is (child ordinal, guide), not the draw order.
export function fiberKey(base: IBaseGroom, count: number, i: number): number {
  if (base.fibers && base.links) return Math.floor((i * base.links.length) / count);
  if (base.cut !== "cascade") return i;
  const n = base.src.length / stride;
  const g = Math.floor((i * n) / count);
  return (i - Math.ceil((g * count) / n)) * n + g;
}

// One sparse cut list per groom. The editor's checkpoints hold prior states.
// Positions are in original guide sample units, even after repeated cuts.
export function commitTrim(groom: IHairRecipe, hits: Iterable<readonly [number, number]>): void {
  let edit = groom.edits.find((e) => e.op === "Scissors");
  if (!edit) {
    edit = { op: "Scissors", cuts: [] };
    groom.edits.push(edit);
  }
  const ends = new Map<number, number>();
  const cuts = edit.cuts ?? [];
  for (let i = 0; i < cuts.length; i += 2) ends.set(cuts[i] as number, cuts[i + 1] as number);
  for (const [key, t] of hits) ends.set(key, Math.min(ends.get(key) ?? N - 1, t));
  edit.cuts = [];
  for (const [key, t] of ends) {
    edit.cuts.push(key, t);
  }
}

// Work on the source groom before styling, contact and the user's scissors.
// This makes a change of cut height reversible and keeps every strand's root,
// brush selection and guide motion attached to the same follicle.
export function cutBounds(asset: { fibers: Float32Array }): { min: number; max: number } {
  let lowest = Number.POSITIVE_INFINITY;
  let root = Number.POSITIVE_INFINITY;
  for (let i = 1; i < asset.fibers.length; i += 3) {
    const y = asset.fibers[i] ?? 0;
    if (i % stride === 1) root = Math.min(root, y);
    lowest = Math.min(lowest, y);
  }
  return { min: Math.max(500, Math.floor(lowest * 1000)), max: Math.floor(root * 1000) - 1 };
}

export function cutSource(
  asset: {
    src: Float32Array;
    fibers: Float32Array;
    links: Uint16Array;
    follicleIds: Uint32Array;
  },
  groom: IHairRecipe,
): { src: Float32Array; fibers: Float32Array } {
  const { src, fibers, links, follicleIds } = asset;
  if (groom.endHeight == null) return { src, fibers };
  const paths = fibers.slice();
  const guidePaths = src.slice();
  const { max } = cutBounds(asset);
  for (let i = 0; i < links.length; i += 1) {
    const p = i * stride;
    const g = (links[i] ?? 0) * stride;
    const u = (Math.imul(follicleIds[i] ?? 0, 2654435761) >>> 0) / 4294967296;
    const y = Math.min(max, groom.endHeight + (u * 2 - 1) * (groom.tipVariation ?? 0)) * 0.001;
    for (let j = 1; j < N; j += 1) {
      const b = p + j * 3 + 1;
      if ((paths[b] ?? 0) >= y) continue;
      const a = paths[b - 3] ?? 0;
      const end = j - 1 + (a - y) / (a - (paths[b] ?? 0));
      shorten(paths, p, end);
      // Guides are actual representatives. Match their path before trimming
      // so each one inherits exactly the variation of its source follicle.
      if (
        fibers[p] === src[g] &&
        fibers[p + 1] === src[g + 1] &&
        fibers[p + 2] === src[g + 2] &&
        src.subarray(g, g + stride).every((v, k) => fibers[p + k] === v)
      ) {
        guidePaths.set(paths.subarray(p, p + stride), g);
      }
      break;
    }
  }
  return { src: guidePaths, fibers: paths };
}

export interface ITrimFiberBuffers {
  out: Float32Array;
  ids: Uint16Array;
  times?: Float32Array;
  widths?: Uint8Array;
}

// Trim fitted paths, including shoulder bends. Retain every original knot
// before the cut and distribute spare samples along the retained segments.
// A shortened fiber must also sample only the retained part of guide motion.
export function trimFibers(base: IBaseGroom, fibers: ITrimFiberBuffers, groom: IHairRecipe): void {
  const edit = groom.edits.find((e) => e.op === "Scissors");
  const stagger: number[] = [];
  for (const row of refinementRows(groom) ?? [])
    if (row[3]) stagger[row[0] as number] = row[3] as number;
  if (!edit && !stagger.length) return;
  const ends = new Map<number, number>();
  const { out, ids } = fibers;
  if (edit)
    for (let i = 0; i < (edit.cuts?.length ?? 0); i += 2)
      ends.set(edit.cuts?.[i] as number, edit.cuts?.[i + 1] as number);
  const times = new Float32Array(ids.length * N);
  fibers.times = times;
  for (let i = 0; i < ids.length; i += 1) {
    const key = fiberKey(base, ids.length, i);
    const p = i * stride;
    const mm = stagger[ids[i] ?? 0];
    let end = ends.get(key) ?? N - 1;
    if (mm) end = Math.min(end, staggerEnd(out, p, N, key, mm));
    if (end === N - 1) {
      for (let j = 0; j < N; j += 1) times[i * N + j] = j;
      continue;
    }
    shorten(out, p, end, times, fibers.widths);
  }
}

function shorten(
  out: Float32Array,
  p: number,
  end: number,
  times?: Float32Array,
  widths?: Uint8Array,
): void {
  // Walk backwards so source points are still available for interpolation.
  const segments = Math.ceil(end);
  const start = p / 3;
  for (let j = N - 1; j >= 0; j -= 1) {
    const k = Math.min(segments - 1, Math.floor((j * segments) / (N - 1)));
    const lo = Math.ceil((k * (N - 1)) / segments);
    const hi = Math.ceil(((k + 1) * (N - 1)) / segments);
    const f = ((j - lo) / (hi - lo)) * Math.min(1, end - k);
    if (times) times[start + j] = k + f;
    if (widths) {
      const a = start + k;
      widths[start + j] = Math.round((widths[a] ?? 0) * (1 - f) + (widths[a + 1] ?? 0) * f);
    }
    for (let d = 0; d < 3; d += 1) {
      const a = p + k * 3 + d;
      out[p + j * 3 + d] = (out[a] ?? 0) + ((out[a + 3] ?? 0) - (out[a] ?? 0)) * f;
    }
  }
}

export type TrimAsset = Pick<IHairAsset, "src" | "fibers" | "links" | "follicleIds">;
