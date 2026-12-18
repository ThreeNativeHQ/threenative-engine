import { regions, stride } from "./curves.js";
import { setGuideWidth } from "./guide-width.js";
import type { IBaseGroom, IHairEdit, IHairRecipe } from "./types.js";

export const resetCategories = {
  Shape: "Shape, Sculpt and Part",
  Comb: "Comb and Grab",
  Puff: "Puff",
  Smooth: "Smooth",
  Grow: "Grow",
  Cut: "Cut and Scissors",
  Tint: "Tint and Untint",
  Roots: "Painted root lengths",
  Pin: "Pins",
  Refine: "Lock refinements",
  All: "All edits",
} as const;
export type ResetKind = keyof typeof resetCategories;
export type { ResetKind as IResetKind };
const aliases: Record<string, ResetKind> = {
  Sculpt: "Shape",
  Part: "Shape",
  Grab: "Comb",
  Scissors: "Cut",
  Untint: "Tint",
};
export const resetCategory = (op: string): ResetKind | undefined =>
  aliases[op] ?? (Object.hasOwn(resetCategories, op) ? (op as ResetKind) : undefined);

export interface IResetScope {
  guideFilter?: ReadonlySet<number>;
  zone?: number;
}

export interface IEditResetPlan {
  count: number;
  affected: number;
  motion: boolean;
  apply(target: IHairRecipe): void;
}

// A reopened style has stroke data but no undo history. Keep the original
// order and untouched rows, including paths shared with an undo checkpoint.
export function planEditReset(
  groom: IHairRecipe,
  base: IBaseGroom,
  zones: Uint8Array,
  { guideFilter, zone }: IResetScope,
  kind: ResetKind,
): IEditResetPlan {
  const scope = new Set<number>();
  const affected = new Set<number>();
  const edits: IHairEdit[] = [];
  for (let id = 0; id < zones.length; id += 1)
    if ((!zone || zones[id] === zone) && (!guideFilter || guideFilter.has(id))) scope.add(id);
  function remove(id: number): boolean {
    if (!scope.has(id)) return false;
    affected.add(id);
    return true;
  }
  let motion = false;
  let roots = groom.rootOffsets;
  for (const edit of groom.edits) {
    const type = resetCategory(edit.op);
    if (kind !== "All" && kind !== type) {
      edits.push(edit);
      continue;
    }
    if (edit.op === "Scissors") {
      const cuts = edit.cuts ?? [];
      // Invert fiberKey() even for strands omitted at the current density.
      // Imported styles use source rows. Both preset key layouts encode
      // the guide as the remainder, including Cascade's child ordinals.
      const kept: number[] = [];
      const n = base.src.length / stride;
      for (let i = 0; i < cuts.length; i += 2) {
        const rowId = cuts[i] ?? 0;
        const id = base.fibers
          ? (base.links?.[rowId] ??
            (() => {
              throw new Error("Missing hair fiber links.");
            })())
          : rowId % n;
        if (!remove(id)) kept.push(rowId, cuts[i + 1] ?? 0);
      }
      if (kept.length === cuts.length) {
        edits.push(edit);
        continue;
      }
      if (type !== "Tint") motion = true;
      if (kept.length) edits.push({ ...edit, cuts: kept });
      continue;
    }
    if (edit.op === "Refine") {
      const locks = edit.locks ?? [];
      const kept = locks.filter((row) => !remove(row[0] ?? 0));
      if (kept.length === locks.length) {
        edits.push(edit);
        continue;
      }
      if (type !== "Tint") motion = true;
      if (kept.length) edits.push({ ...edit, locks: kept });
      continue;
    }
    const hits = edit.hits ?? [];
    const kept = hits.filter((row) => !remove(row[0] ?? 0));
    if (kept.length === hits.length) {
      edits.push(edit);
      continue;
    }
    if (type !== "Tint") motion = true;
    if (kept.length) edits.push({ ...edit, hits: kept });
  }
  if (roots && (kind === "All" || kind === "Roots")) {
    for (const id of scope) {
      if (roots[id]) {
        if (roots === groom.rootOffsets) roots = roots.slice();
        roots[id] = 0;
        affected.add(id);
      }
    }
    if (roots !== groom.rootOffsets && !roots.some(Boolean)) roots = undefined;
  }
  const clearWidths = Boolean(groom.guideWidths && (kind === "All" || kind === "Refine"));
  if (clearWidths) for (const id of scope) if (groom.guideWidths?.[id] !== 100) affected.add(id);
  return {
    count: scope.size,
    affected: affected.size,
    motion,
    apply(target) {
      if (!affected.size) return;
      target.edits = edits;
      if (roots) target.rootOffsets = roots;
      else target.rootOffsets = undefined;
      if (clearWidths) setGuideWidth(target, scope, 100);
    },
  };
}

export { regions };
