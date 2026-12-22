import { describe, expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { logicTable, parseLogicRun, summarizeLogic } from "../spikes/scriptc/logic-bench.mjs";
// @ts-expect-error The spike has no declarations.
import { targetCpu } from "../spikes/scriptc/target-cpu.mjs";

// Spike sources compile under Scriptw's own rules, so the workspace typecheck does not follow this import.
const { LOGIC_SYSTEMS, LogicSim } = await import(
  new URL("../spikes/scriptc/logic-sim.ts", import.meta.url).href
);

const run = (arm: string, tickP50: number, checksum = "42.5") => ({
  arm,
  checksum,
  agents: 8,
  tickP50,
  tickP95: tickP50 * 2,
  systems: { grid: tickP50 / 2 },
});

describe("the game-logic benchmark", () => {
  it("replays the same state from the same seed, and every system changes it", () => {
    const play = (skip = -1): number => {
      const sim = new LogicSim(300);
      for (let tick = 0; tick < 200; tick++)
        for (let i = 0; i < LOGIC_SYSTEMS.length; i++) if (i !== skip) sim.run(i);
      return sim.checksum();
    };
    const state = play();
    expect(Number.isFinite(state)).toBe(true);
    expect(play()).toBe(state);
    for (let i = 0; i < LOGIC_SYSTEMS.length; i++)
      expect(play(i), LOGIC_SYSTEMS[i]).not.toBe(state);
  });

  it("refuses to compare arms whose simulations disagree, and an empty run", () => {
    expect(() => summarizeLogic([run("v8", 3), run("scriptw", 2, "42.6")])).toThrow(
      "TN_LOGIC_CHECKSUM",
    );
    expect(() => summarizeLogic([])).toThrow("TN_LOGIC_CHECKSUM");
  });

  it("keeps the fastest round of each arm and prints the ratio", () => {
    const summary = summarizeLogic([
      run("v8", 6),
      run("scriptw", 2),
      run("scriptw", 9),
      run("v8", 4),
    ]);
    expect(summary.arms.v8.tickP50).toBe(4);
    expect(summary.arms.scriptw.tickP50).toBe(2);
    expect(logicTable(summary)).toContain("| tick p50 | 4.000 | 2.000 | 2.00x |");
  });

  it("compiles x64 players for a CPU level with a rounding instruction, and leaves other CPUs alone", () => {
    expect(targetCpu("x64")).toEqual({ targetCpu: "x86-64-v2" });
    expect(targetCpu("arm64")).toEqual({});
  });

  it("fails closed on output without a checksum or a report", () => {
    const report = 'TN_LOGIC {"tickP50":1,"tickP95":2,"systems":{"grid":0.5}}';
    expect(parseLogicRun("checksum 1.5 agents 8", report)).toMatchObject({
      checksum: "1.5",
      agents: 8,
    });
    expect(() => parseLogicRun("", report)).toThrow("TN_LOGIC_OUTPUT");
    expect(() => parseLogicRun("checksum 1.5 agents 8", report.replace("0.5", "null"))).toThrow(
      "TN_LOGIC_METRICS",
    );
  });
});
