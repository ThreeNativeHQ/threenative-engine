import { paintRoots } from "./brush.js";
import { accentMask, guides, regions } from "./curves.js";
import type { IHairRecipe, IStyledGroom } from "./types.js";

export interface IPaintSelectionOptions {
  zone?: number;
  guideFilter?: ReadonlySet<number>;
  tool: string;
  rootVariation?: number;
  rootShift?: number;
  strength?: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function selected(
  styled: IStyledGroom | undefined,
  { zone, guideFilter }: IPaintSelectionOptions,
): number[] {
  const ids: number[] = [];
  const zones = styled?.zones;
  if (!zones || (!zone && !guideFilter)) return ids;
  for (let id = 0; id < zones.length; id += 1)
    if ((!zone || zone === zones[id]) && (!guideFilter || guideFilter.has(id))) ids.push(id);
  return ids;
}

// Key variation by the original guide, independent of drawing order, density
// or the rest of the selection. Filling again restores the same root lengths.
export function rootVariation(id: number): number {
  const key = Math.imul(id + 1, 0x9e3779b1);
  return (Math.imul(key ^ (key >>> 16), 0x85ebca6b) >>> 0) / 2147483648 - 1;
}

export interface ISelectionEditPlan {
  count: number;
  apply(target: IHairRecipe): void;
}

// Prepare a change before opening an undo checkpoint. The saved style uses
// ordinary root offsets and brush strokes, with no dependency on a selection.
export function planSelectionEdit(
  groom: IHairRecipe,
  styled: IStyledGroom,
  ui: IPaintSelectionOptions,
): ISelectionEditPlan | undefined {
  const ids = selected(styled, ui);
  const op = ui.tool;
  if (!ids.length) return undefined;
  if (op === "Roots") {
    const spread = clamp(ui.rootVariation ?? 0, 0, 40);
    const shift = ui.rootShift ?? 0;
    if (!Number.isFinite(shift) || !Number.isFinite(spread)) return undefined;
    const next: Pick<IHairRecipe, "rootOffsets"> = { rootOffsets: groom.rootOffsets };
    paintRoots(
      next,
      ids.map((id) => [id, 1]),
      (id) => shift + rootVariation(id) * spread,
    );
    const count = ids.filter(
      (id) => (next.rootOffsets?.[id] ?? 0) !== (groom.rootOffsets?.[id] ?? 0),
    ).length;
    if (!count) return undefined;
    return {
      count,
      apply(target) {
        target.strandDetail = true;
        if (next.rootOffsets) target.rootOffsets = next.rootOffsets;
        else target.rootOffsets = undefined;
      },
    };
  }
  const weight = clamp((ui.strength ?? 80) / 100, 0, 1);
  const hits: [number, number][] = [];
  if (!(weight > 0)) return undefined;
  if (op === "Pin") {
    const hold = Math.fround(0.96 * weight);
    const holds = styled.holds.slice();
    // A series of scripted fills can share the same fitted guide snapshot.
    for (const edit of groom.edits)
      if (edit.op === "Pin")
        for (const [id, w] of (edit.hits ?? []) as [number, number][])
          holds[id] = Math.max(holds[id] ?? 0, Math.fround(0.96 * w));
    for (const id of ids) if (hold > (holds[id] ?? 0)) hits.push([id, weight]);
  } else if (op === "Tint" || op === "Untint") {
    const mask = accentMask(groom);
    const target = op === "Tint" ? 1 : 0;
    for (const id of ids)
      if (Math.fround((mask[id] ?? 0) + (target - (mask[id] ?? 0)) * weight) !== mask[id])
        hits.push([id, weight]);
  }
  if (!hits.length) return undefined;
  return {
    count: hits.length,
    apply(target) {
      target.edits.push({ op: op as "Pin" | "Tint" | "Untint", t: 0.5, delta: [0, 0, 0], hits });
    },
  };
}

export function paintSelectedGuides(
  groom: IHairRecipe,
  styled: IStyledGroom,
  ui: IPaintSelectionOptions,
): number {
  const change = planSelectionEdit(groom, styled, ui);
  change?.apply(groom);
  return change?.count ?? 0;
}

export { regions, guides };
