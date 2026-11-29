import { describe, expect, it } from "vitest";
import { HOSTILE_START, SQUAD_START } from "../templates/turn-based-tactics/src/level.js";
import { cellKey, reachable } from "../templates/turn-based-tactics/src/tactics/grid.js";
import { Sim, createUnit } from "../templates/turn-based-tactics/src/tactics/sim.js";

describe("turn-based-tactics move planner", () => {
  it("quotes the cheapest route by arrival facing, so an affordable cell is never hidden", () => {
    const units = [
      ...SQUAD_START.map((c, i) => createUnit(`squad.${i + 1}`, "squad", c.col, c.row, 4)),
      ...HOSTILE_START.map((c, i) => createUnit(`hostile.${i + 1}`, "hostile", c.col, c.row, 0)),
    ];
    const sim = new Sim(units, { next: () => 0.5 } as never);
    const unit = sim.unit("squad.1");
    const target = cellKey(10, 12);
    const found = reachable(sim, unit, 15).get(target);
    expect(found?.cost).toBe(15);
    // Replaying the quoted path on the sim spends exactly the quoted cost.
    const before = unit.tu;
    for (const dir of found?.path ?? []) expect(sim.step(unit, dir)).toBeUndefined();
    expect([unit.col, unit.row]).toEqual([10, 12]);
    expect(before - unit.tu).toBe(15);
  });
});
