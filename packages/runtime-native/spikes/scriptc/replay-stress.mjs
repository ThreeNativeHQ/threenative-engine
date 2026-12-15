import { isDeepStrictEqual } from "node:util";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { loadPlaytestScenario } from "@threenative/playtest";
import { planReplay } from "./replay.mjs";

const counts = {
  real: {
    trees: 4000,
    rocks: 6000,
    houses: 120,
    props: 600,
    crowd: 120,
    bodies: 300,
    particles: 18000,
    lights: 16,
  },
  max: {
    trees: 12000,
    rocks: 18000,
    houses: 300,
    props: 1500,
    crowd: 300,
    bodies: 800,
    particles: 96000,
    lights: 32,
  },
};
const layers = ["trees", "rocks", "houses", "props", "crowd", "bodies", "fires", "lights"];

export async function loadStressReplay(project, out, preset) {
  if (!Object.hasOwn(counts, preset) || !existsSync(join(project, "src/scenes/Stress.ts")))
    throw new Error("TN_STRESS_PRESET");
  mkdirSync(out, { recursive: true });
  const name = `stress-${preset}.playtest.json`;
  const scenario = {
    schemaVersion: 1,
    name: `stress-${preset}`,
    target: "desktop",
    viewport: { width: 1280, height: 720 },
    warmupFrames: 60,
    // StressReport discards its first two 300-step windows. Splitting
    // advances lets the desktop renderer close each budget window separately.
    steps: ["orbit", "pan", "end"].map((label) => ({ kind: "wait", waitTicks: 300, label })),
    artifacts: { screenshots: "after" },
    assert: {
      resources: ["mode", "stress.counts.crowd", "stress.counts.bodies"].map((path) => ({
        id: "state",
        path,
        equals: path === "mode" ? "stress" : counts[preset][path.split(".").at(-1)],
        allowTrivial: "The selected scene and population must remain fixed throughout the orbit.",
      })),
    },
  };
  writeFileSync(join(out, name), JSON.stringify(scenario));
  const plan = planReplay(await loadPlaytestScenario(out, name));
  for (const key of Object.keys(process.env))
    if (key.startsWith("TN_DEBUG_")) plan.env[key] = undefined;
  Object.assign(plan.env, {
    TN_DEBUG_STRESS: "1",
    TN_DEBUG_MAX: preset === "max" ? "1" : "0",
    TN_DEBUG_LOAD: "1",
  });
  return plan;
}

function verifyReport(report, preset) {
  if (
    report.schema !== "stress-lab-report/1" ||
    report.preset !== preset ||
    report.viewport !== "1280x720" ||
    !Number.isSafeInteger(report.windows) ||
    report.windows < 1
  )
    throw new Error(`TN_STRESS_REPORT ${preset}`);
  if (!isDeepStrictEqual(report.layers, layers)) throw new Error(`TN_STRESS_LAYERS ${preset}`);
  if (!isDeepStrictEqual(report.counts, counts[preset]))
    throw new Error(`TN_STRESS_COUNTS ${preset}`);
}

// Stress Lab f2a76a0, src/scenes/Stress.ts:196,253,641. The seed fixes world
// placement. Both arms must visit the same point on the 40-second orbit.
export function verifyStress(checkpoints, preset) {
  if (!Object.hasOwn(counts, preset) || checkpoints.length !== 4)
    throw new Error("TN_STRESS_CHECKPOINTS");
  for (const [i, row] of checkpoints.entries()) {
    const tick = 60 + 300 * i;
    if (row.frame !== tick || (row.tick !== undefined && row.tick !== tick))
      throw new Error(`TN_STRESS_CLOCK ${tick}`);
    if (row.state?.mode !== "stress" || (typeof row.scene === "string" && row.scene !== "stress"))
      throw new Error(`TN_STRESS_SCENE ${tick}`);
    const angle = (tick / 60 / 40) * 2 * Math.PI;
    const expected = [70 * Math.cos(angle), 24 + 4 * Math.sin(2 * angle), 70 * Math.sin(angle)];
    const position = (row.camera ?? row.scene?.camera)?.position;
    // Allow accumulated double precision rounding in the game's repeated time += dt.
    if (
      position?.length !== 3 ||
      expected.some((x, j) => !Number.isFinite(position[j]) || Math.abs(x - position[j]) > 1e-9)
    )
      throw new Error(`TN_STRESS_ORBIT ${tick}`);
    if (row.state.stress != null) verifyReport(row.state.stress, preset);
  }
  const report = checkpoints.at(-1).state.stress;
  if (!report) throw new Error(`TN_STRESS_MISSING_REPORT ${preset}`);
  return { preset, layers: report.layers, counts: report.counts, windows: report.windows };
}

// Wall time, throughput and CPU/GPU costs are outcomes of the comparison.
// Keep draw and triangle counts in the exact workload check.
export function stressComparison(rows,preset){
  verifyStress(rows,preset);
  const measurements=[];
  const checkpoints=rows.map(row=>{
    const report=row.state.stress;
    if(report==null)return row;
    const {seconds,stages,metrics,...workload}=report;
    if(!metrics||!Number.isFinite(seconds)||seconds<=0||!Number.isFinite(metrics.fps)||metrics.fps<=0)
      throw new Error("TN_STRESS_MEASUREMENTS");
    measurements.push({frame:row.frame,seconds,stages,metrics});
    const counts=Object.fromEntries(Object.entries(metrics).filter(([key])=>/^(main|shadow)(Draws|TrianglesM)$/.test(key)));
    return {...row,state:{...row.state,stress:{...workload,metrics:counts}}};
  });
  return {checkpoints,measurements};
}
