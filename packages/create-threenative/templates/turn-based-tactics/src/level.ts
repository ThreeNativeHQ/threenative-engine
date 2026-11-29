// The battlefield, as data: one ASCII table. `render/field.ts` turns it into meshes, the rules read
// the same table for movement and for every sight line and bullet, so what you see is what blocks.
//
// Scale: one cell is one metre. `.` floor, `#` full wall (2.4 m, stops sight and bullets),
// `=` low cover (1.2 m: a crouched unit hides behind it, a standing one shows its head),
// `S` squad start, `E` hostile start.
import { CELL, COVER_HEIGHT, WALL_HEIGHT } from "./tactics/rules.js";

const MAP: readonly string[] = [
  "....................",
  "...E.......E........",
  "....................",
  "..==......##..===...",
  "..........##........",
  "....##..........E...",
  "....##...==.........",
  "....................",
  "...=.........##.....",
  "......==.....##..==.",
  "....................",
  "....S....S....S.....",
  "....................",
  "....................",
];

export type CellKind = "floor" | "wall" | "cover";

export interface ICell {
  readonly col: number;
  readonly row: number;
}

/** A blocking box in world metres: x/z bounds and its height. */
export interface IBox {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  readonly height: number;
  readonly kind: "wall" | "cover";
}

export const COLS = MAP[0]?.length ?? 0;
export const ROWS = MAP.length;

/** Every row is the same width, or the table is not a rectangle. */
for (const line of MAP) if (line.length !== COLS) throw new Error("level.ts: ragged MAP row.");

export function cellKind(col: number, row: number): CellKind | undefined {
  const char = MAP[row]?.[col];
  if (char === undefined) return undefined;
  return char === "#" ? "wall" : char === "=" ? "cover" : "floor";
}

/** Cell centre in world metres: the field is centred on the origin, row 0 is the north (-z) edge. */
export function cellX(col: number): number {
  return (col - COLS / 2 + 0.5) * CELL;
}
export function cellZ(row: number): number {
  return (row - ROWS / 2 + 0.5) * CELL;
}

export const BOXES: readonly IBox[] = (() => {
  const boxes: IBox[] = [];
  for (let row = 0; row < ROWS; row += 1)
    for (let col = 0; col < COLS; col += 1) {
      const kind = cellKind(col, row);
      if (kind === undefined || kind === "floor") continue;
      boxes.push({
        height: kind === "wall" ? WALL_HEIGHT : COVER_HEIGHT,
        kind,
        x0: cellX(col) - CELL / 2,
        x1: cellX(col) + CELL / 2,
        z0: cellZ(row) - CELL / 2,
        z1: cellZ(row) + CELL / 2,
      });
    }
  return boxes;
})();

function marks(char: string): ICell[] {
  const found: ICell[] = [];
  MAP.forEach((line, row) => {
    for (let col = 0; col < line.length; col += 1) if (line[col] === char) found.push({ col, row });
  });
  return found;
}

export const SQUAD_START: readonly ICell[] = marks("S");
export const HOSTILE_START: readonly ICell[] = marks("E");

/** A cell a unit may stand on: on the map, and neither wall nor cover. */
export function walkable(col: number, row: number): boolean {
  return cellKind(col, row) === "floor";
}
