// Cheapest-path search over the field in time units: what a move order costs, which cells are
// reachable this turn, and the steps to get there. Reference: `step-costs`.
import { COLS, ROWS } from "../level.js";
import type { IUnit, Sim } from "./sim.js";
import { DIRS } from "./vision.js";

export interface IReach {
  /** Total time units to arrive, turns included. */
  readonly cost: number;
  /** Facings to step in, in order. */
  readonly path: readonly number[];
}

const key = (col: number, row: number): number => row * COLS + col;

/**
 * Every cell the unit could reach spending at most `budget` time units, with its cheapest path.
 * The cost of each step includes the one-unit turn when the facing changes, so the number shown
 * before a move is the number the move spends.
 */
export function reachable(sim: Sim, unit: IUnit, budget: number): Map<number, IReach> {
  const best = new Map<number, { cost: number; dir: number; path: number[] }>();
  best.set(key(unit.col, unit.row), { cost: 0, dir: unit.dir, path: [] });
  const open: [number, number][] = [[0, key(unit.col, unit.row)]];
  while (open.length > 0) {
    open.sort((a, b) => a[0] - b[0]);
    const [cost, at] = open.shift() as [number, number];
    const here = best.get(at);
    if (here === undefined || cost > here.cost) continue;
    const col = at % COLS;
    const row = Math.floor(at / COLS);
    for (let dir = 0; dir < DIRS.length; dir += 1) {
      const probe: IUnit = { ...unit, col, dir: here.dir, row };
      if (sim.stepBlocked(probe, dir) !== undefined) continue;
      const total = here.cost + sim.stepCost(probe, dir);
      if (total > budget) continue;
      const [dc, dr] = DIRS[dir] ?? [0, 0];
      const next = key(col + dc, row + dr);
      const known = best.get(next);
      if (known !== undefined && known.cost <= total) continue;
      best.set(next, { cost: total, dir, path: [...here.path, dir] });
      open.push([total, next]);
    }
  }
  const out = new Map<number, IReach>();
  for (const [cell, { cost, path }] of best) out.set(cell, { cost, path });
  return out;
}

export function cellKey(col: number, row: number): number {
  return key(col, row);
}

export function inField(col: number, row: number): boolean {
  return col >= 0 && row >= 0 && col < COLS && row < ROWS;
}
