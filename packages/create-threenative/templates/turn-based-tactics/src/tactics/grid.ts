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
  // The next step's cost depends on the facing it arrives with, so the state is (cell, facing).
  const state = (at: number, dir: number): number => at * DIRS.length + dir;
  const best = new Map<number, { cost: number; at: number; dir: number; path: number[] }>();
  const start = key(unit.col, unit.row);
  best.set(state(start, unit.dir), { cost: 0, at: start, dir: unit.dir, path: [] });
  const open: [number, number][] = [[0, state(start, unit.dir)]];
  while (open.length > 0) {
    open.sort((a, b) => a[0] - b[0]);
    const [cost, id] = open.shift() as [number, number];
    const here = best.get(id);
    if (here === undefined || cost > here.cost) continue;
    const col = here.at % COLS;
    const row = Math.floor(here.at / COLS);
    for (let dir = 0; dir < DIRS.length; dir += 1) {
      const probe: IUnit = { ...unit, col, dir: here.dir, row };
      if (sim.stepBlocked(probe, dir) !== undefined) continue;
      const total = here.cost + sim.stepCost(probe, dir);
      if (total > budget) continue;
      const [dc, dr] = DIRS[dir] ?? [0, 0];
      const next = key(col + dc, row + dr);
      const nextId = state(next, dir);
      const known = best.get(nextId);
      if (known !== undefined && known.cost <= total) continue;
      best.set(nextId, { cost: total, at: next, dir, path: [...here.path, dir] });
      open.push([total, nextId]);
    }
  }
  const out = new Map<number, IReach>();
  for (const { at, cost, path } of best.values()) {
    const known = out.get(at);
    if (known === undefined || cost < known.cost) out.set(at, { cost, path });
  }
  return out;
}

export function cellKey(col: number, row: number): number {
  return key(col, row);
}

export function inField(col: number, row: number): boolean {
  return col >= 0 && row >= 0 && col < COLS && row < ROWS;
}
