// The enemy turn: each hostile scores every cell it can reach this turn, walks to the best one, then
// shoots what it can see. Reference: `enemy-turn-ai`. The score adds the damage a shot from that
// cell is expected to do, a bonus for a cell no squad unit sees, a bonus for being close to the
// target, and a penalty per hostile team mate crowding it.
import { COLS, cellX, cellZ } from "../level.js";
import { type ITarget, type Random, hitChance } from "./combat.js";
import { type IReach, reachable } from "./grid.js";
import {
  AI_CLOSE_BONUS,
  AI_CLOSE_DISTANCE,
  AI_HERD_DISTANCE,
  AI_HERD_PENALTY,
  AI_HIDING_BONUS,
  AI_WANDER_BONUS,
  BURST,
  DAMAGE_MEAN,
  SNAP,
} from "./rules.js";
import type { IFireMode } from "./rules.js";
import type { IUnit, Sim } from "./sim.js";
import { canSee, distance } from "./vision.js";

/** The strongest fire mode `usable` time units pay for, or undefined. */
export function bestMode(usable: number): IFireMode | undefined {
  return usable >= BURST.tu ? BURST : usable >= SNAP.tu ? SNAP : undefined;
}

/** Squad units a hostile standing at `col, row` (facing any way: it can turn) could shoot. */
function targetsFrom(sim: Sim, spot: ITarget): IUnit[] {
  return sim.living("squad").filter((target) => {
    const facing = { ...spot, dir: bearing(spot, target) };
    return canSee(facing, target) > 0;
  });
}

function bearing(from: ITarget, to: ITarget): number {
  const angle = Math.atan2(to.col - from.col, to.row - from.row);
  return (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8) as number;
}

/** Whether any squad unit currently sees a hostile standing at this spot. */
function seenBySquad(sim: Sim, spot: ITarget): boolean {
  return sim.living("squad").some((viewer) => canSee(viewer, spot) > 0);
}

export interface IPlan {
  /** The cell it will walk to, with its path. */
  readonly goal: IReach & { readonly col: number; readonly row: number };
  readonly score: number;
}

/**
 * Pick the cell this unit should move to. `random` supplies the wander bonus, so a seeded game
 * replays the same enemy turn.
 */
export function planHostile(sim: Sim, unit: IUnit, random: Random): IPlan {
  const cells = reachable(sim, unit, sim.usable(unit));
  let best: IPlan | undefined;
  for (const [cell, reach] of cells) {
    const col = cell % COLS;
    const row = Math.floor(cell / COLS);
    const spot: ITarget = { ...unit, col, row, stance: "stand" };
    const usable = sim.usable(unit) - reach.cost;
    const mode = bestMode(usable);
    const seen = targetsFrom(sim, spot);
    let score = 0;
    let closest = Number.POSITIVE_INFINITY;
    for (const target of seen) {
      closest = Math.min(closest, distance(spot, target));
      if (mode === undefined) continue;
      const aimed = { ...spot, dir: bearing(spot, target) };
      score = Math.max(score, hitChance(sim.units, aimed, target) * mode.shots * DAMAGE_MEAN);
    }
    if (!seenBySquad(sim, spot)) score += AI_HIDING_BONUS;
    if (seen.length > 0) score += AI_CLOSE_BONUS * Math.max(0, 1 - closest / AI_CLOSE_DISTANCE);
    else score += random() * AI_WANDER_BONUS;
    for (const mate of sim.living("hostile"))
      if (
        mate !== unit &&
        Math.hypot(cellX(mate.col) - cellX(col), cellZ(mate.row) - cellZ(row)) <= AI_HERD_DISTANCE
      )
        score -= AI_HERD_PENALTY;
    if (
      best === undefined ||
      score > best.score ||
      (score === best.score && reach.cost < best.goal.cost)
    )
      best = { goal: { ...reach, col, row }, score };
  }
  if (best === undefined) throw new Error("A unit can always stay where it is.");
  return best;
}

/**
 * The squad unit this hostile should shoot, and the facing it needs to see it: the best hit chance
 * among units it could see after turning (one time unit), nearest first on a tie.
 */
export function pickTarget(
  sim: Sim,
  unit: IUnit,
): { readonly target: IUnit; readonly dir: number } | undefined {
  let best: { target: IUnit; dir: number; chance: number; near: number } | undefined;
  for (const target of sim.living("squad")) {
    const dir =
      unit.dir === bearing(unit, target) || canSee(unit, target) > 0
        ? unit.dir
        : bearing(unit, target);
    const facing = { ...unit, dir };
    if (canSee(facing, target) <= 0) continue;
    const chance = hitChance(sim.units, facing, target);
    const near = distance(unit, target);
    if (best === undefined || chance > best.chance || (chance === best.chance && near < best.near))
      best = { chance, dir, near, target };
  }
  return best;
}
