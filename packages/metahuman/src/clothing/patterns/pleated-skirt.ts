/**
 * Knife-pleated skirt block (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/pleated-skirt.js` (MIT): a short knife-pleat block keeps the
 * front, back, side seams and waistband editable using the same draft and region IDs as the flared
 * block.
 */
import { type IPattern, type IPatternPoint, createPattern } from "./pattern.js";

/** A garment record that can carry a skirt pattern. */
export interface IPleatItem {
  type?: string;
  name?: string;
  pattern?: IPattern;
}

function point(
  x: number,
  y: number,
  cx: number | null = null,
  cy: number | null = null,
): IPatternPoint {
  return cx === null || cy === null ? { x, y } : { x, y, cx, cy };
}

/** Turn knife pleats on or off for a skirt garment, keeping the default pleat dimensions as overrides. */
export function setPleats<T extends IPleatItem>(item: T, enabled = true): T {
  if (item?.type !== "skirt" || item.pattern?.kind !== "skirt")
    throw new Error("Select a skirt pattern.");
  if (enabled) item.pattern.pleats ??= { count: 16, depth: 28, press: 85, stitch: 105, hem: 22 };
  else item.pattern.pleats = undefined;
  return item;
}

/** Replace a skirt's pattern with the knife-pleated block and switch its pleats on. */
export function applyKnifePleats<T extends IPleatItem>(item: T): T {
  if (item?.type !== "skirt") throw new Error("Choose a skirt before applying this cut.");
  item.name = "Knife-pleated skirt";
  const pattern = createPattern("skirt");
  item.pattern = pattern;
  pattern.spacing = 27;
  pattern.block = "knife";
  for (const panel of pattern.panels) {
    const x = 385;
    const y = panel.id === "back" ? 445 : 30;
    const p = (a: number, b: number, c: number | null = null, d: number | null = null) =>
      point(x + a, y + b, c === null ? null : x + c, d === null ? null : y + d);
    const elastic = panel.points[0]?.elastic;
    panel.points = [
      { ...p(-180, 0), pin: true, ...(elastic === undefined ? {} : { elastic }) },
      p(180, 0, 238, 72),
      p(250, 180),
      p(366, 342, 0, 352),
      p(-366, 342),
      p(-250, 180, -238, 72),
    ];
  }
  return setPleats(item);
}
