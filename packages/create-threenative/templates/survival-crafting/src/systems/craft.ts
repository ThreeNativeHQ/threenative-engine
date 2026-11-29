// The craft menu: a 3 by 3 grid the player fills one item at a time, a result that follows the
// grid, and a take that spends the grid. Reference: luanti `shaped-recipe-match`,
// `player-inventory` (a 3 by 3 craft grid with a one-slot result).
import type { ItemName } from "../world/items.js";
import { TOOLS } from "../world/items.js";
import { type CraftGrid, GRID, type Pack, matchRecipe } from "./inventory.js";

export class CraftMenu {
  open = false;
  cursor = 0;
  grid: string[] = Array.from({ length: GRID * GRID }, () => "");
  crafted = 0;

  result(): { output: ItemName; count: number } | undefined {
    return matchRecipe(this.grid as CraftGrid);
  }

  move(dx: number, dy: number): void {
    const x = Math.min(GRID - 1, Math.max(0, (this.cursor % GRID) + dx));
    const y = Math.min(GRID - 1, Math.max(0, Math.floor(this.cursor / GRID) + dy));
    this.cursor = y * GRID + x;
  }

  /** The cursor cell: take its item back to the pack, or put one item from the selected pack slot into it. */
  toggle(pack: Pack, slot: number): void {
    const here = this.grid[this.cursor] ?? "";
    if (here !== "") {
      if (pack.add(here as ItemName, 1) === 0) this.grid[this.cursor] = "";
      return;
    }
    const stack = pack.slots[slot];
    // A tool is not an ingredient in any recipe, so it never enters the grid.
    if (stack === undefined || TOOLS[stack.name] !== undefined) return;
    this.grid[this.cursor] = stack.name;
    pack.take(slot);
  }

  /** Spend the grid for the result. False when nothing matches or the result does not fit. */
  craft(pack: Pack): boolean {
    const result = this.result();
    if (result === undefined || pack.room(result.output, result.count) < result.count) return false;
    this.grid = this.grid.map(() => "");
    pack.add(result.output, result.count);
    this.crafted += 1;
    return true;
  }

  /** Close the menu: what is still in the grid goes back to the pack. */
  close(pack: Pack): void {
    for (const [index, name] of this.grid.entries())
      if (name !== "" && pack.add(name as ItemName, 1) === 0) this.grid[index] = "";
    this.open = false;
  }
}
