// The pack and the craft grid. Reference: luanti `player-inventory` (src/inventory.cpp:401,700) and
// `shaped-recipe-match` (src/craftdef.cpp:146,355).
import { type ItemName, RECIPES, STACK_MAX, TOOLS } from "../world/items.js";

/** 32 main slots (8 columns, 4 rows); the first 8 are the hotbar. src/constants.h:78, hud_element.h:42. */
export const MAIN_SLOTS = 32;
/** The kit shows one row at a time and lets the selection reach the whole pack. */
export const HOTBAR_SLOTS = 8;
/** A 3 by 3 craft grid. src/player.cpp:36-37. */
export const GRID = 3;
/** Wear runs 0 to 65536; a tool breaks at the top. src/craftdef.cpp:747. */
export const WEAR_RANGE = 65536;

export interface IStack {
  readonly name: ItemName;
  readonly count: number;
  /** Tools only: wear points from new (0) to broken (65536). */
  readonly wear: number;
}

export class Pack {
  readonly slots: (IStack | undefined)[] = Array.from({ length: MAIN_SLOTS }, () => undefined);

  /**
   * Add a stack: merge into stacks of the same name first, then fill empty slots in order. Returns
   * the part that did not fit (the caller decides what to do with it). Tools never merge.
   */
  add(name: ItemName, count: number): number {
    let left = count;
    const tool = TOOLS[name] !== undefined;
    if (!tool)
      for (const [index, stack] of this.slots.entries()) {
        if (left === 0) break;
        if (stack === undefined || stack.name !== name || stack.count >= STACK_MAX) continue;
        const take = Math.min(left, STACK_MAX - stack.count);
        this.slots[index] = { ...stack, count: stack.count + take };
        left -= take;
      }
    for (const [index, stack] of this.slots.entries()) {
      if (left === 0) break;
      if (stack !== undefined) continue;
      const take = tool ? 1 : Math.min(left, STACK_MAX);
      this.slots[index] = { count: take, name, wear: 0 };
      left -= take;
    }
    return left;
  }

  /** How many of `count` would fit, without changing the pack. */
  room(name: ItemName, count: number): number {
    const copy = new Pack();
    for (const [index, stack] of this.slots.entries()) copy.slots[index] = stack;
    return count - copy.add(name, count);
  }

  /** Remove one from a slot. */
  take(index: number): void {
    const stack = this.slots[index];
    if (stack === undefined) return;
    this.slots[index] = stack.count <= 1 ? undefined : { ...stack, count: stack.count - 1 };
  }

  count(name: ItemName): number {
    return this.slots.reduce((sum, stack) => sum + (stack?.name === name ? stack.count : 0), 0);
  }

  used(): number {
    return this.slots.filter((stack) => stack !== undefined).length;
  }

  /** Add wear to a tool in a slot; the tool is gone when it passes the range. Returns true if it broke. */
  wear(index: number, points: number): boolean {
    const stack = this.slots[index];
    if (stack === undefined) return false;
    const wear = stack.wear + points;
    if (wear >= WEAR_RANGE) {
      this.slots[index] = undefined;
      return true;
    }
    this.slots[index] = { ...stack, wear };
    return false;
  }
}

/** The craft grid: nine cells, row by row. An empty cell is "". */
export type CraftGrid = readonly string[];

/** The cells' bounding box as rows of names, or undefined for an empty grid. */
function trim(grid: CraftGrid): readonly (readonly string[])[] | undefined {
  let minX = GRID;
  let maxX = -1;
  let minY = GRID;
  let maxY = -1;
  for (const [index, name] of grid.entries()) {
    if (name === "") continue;
    const x = index % GRID;
    const y = Math.floor(index / GRID);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (maxX < 0) return undefined;
  const rows: string[][] = [];
  for (let y = minY; y <= maxY; y += 1) rows.push(grid.slice(y * GRID + minX, y * GRID + maxX + 1));
  return rows;
}

/**
 * A shaped recipe matches when the bounding box of the filled cells has the recipe's size and every
 * cell matches by name: a recipe drawn in one corner matches the same pattern anywhere in the grid,
 * and there is no mirrored match (`shaped-recipe-match`, craftdef.cpp:146,355).
 */
export function matchRecipe(grid: CraftGrid): { output: ItemName; count: number } | undefined {
  const box = trim(grid);
  if (box === undefined) return undefined;
  for (const recipe of RECIPES) {
    const sameSize =
      recipe.shape.length === box.length &&
      recipe.shape.every((row, y) => row.length === box[y]?.length);
    if (!sameSize) continue;
    if (recipe.shape.every((row, y) => row.every((name, x) => name === box[y]?.[x])))
      return { count: recipe.count, output: recipe.output };
  }
  return undefined;
}
