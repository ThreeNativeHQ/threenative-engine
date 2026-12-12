import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { stressComparison, verifyStress } from "../spikes/scriptc/replay-stress.mjs";

function trace() {
  const report = {
    schema: "stress-lab-report/1",
    preset: "real",
    viewport: "1280x720",
    windows: 1,
    layers: ["trees", "rocks", "houses", "props", "crowd", "bodies", "fires", "lights"],
    counts: {
      trees: 4000,
      rocks: 6000,
      houses: 120,
      props: 600,
      crowd: 120,
      bodies: 300,
      particles: 18000,
      lights: 16,
    },
  };
  const positions = [
    [69.1381838417, 25.2360679775, 10.9504125528],
    [41.1449676605, 27.8042260652, 56.6311896062],
    [-10.9504125528, 22.7639320225, 69.1381838417],
    [-56.6311896062, 20.1957739348, 41.1449676605],
  ];
  const rows = positions.map((position, index) => ({
    frame: 60 + 300 * index,
    state: { mode: "stress", stress: index === 3 ? report : null },
    scene: { camera: { position } },
  }));
  return { report, rows };
}
it("accepts the seeded orbit while report windows are still warming up", () => {
  const { rows } = trace();
  expect(verifyStress(rows, "real").preset).toBe("real");
  expect(() => verifyStress(rows, "max")).toThrow(/TN_STRESS/);
  expect(() => verifyStress(rows.slice(0, -1), "real")).toThrow(/TN_STRESS/);
  expect(() =>
    verifyStress(
      rows.map((r) => ({ ...r, state: { mode: "stress", stress: null } })),
      "real",
    ),
  ).toThrow(/TN_STRESS/);
});
it("rejects disabled layers, wrong populations, a static camera and the starter scene", () => {
  for (const edit of [
    ({ report }: ReturnType<typeof trace>) => report.layers.pop(),
    ({ report }: ReturnType<typeof trace>) => report.counts.bodies--,
    ({ rows }: ReturnType<typeof trace>) => {
      for (const r of rows) {
        r.scene.camera.position = [70, 24, 0];
      }
    },
    ({ rows }: ReturnType<typeof trace>) => {
      for (const r of rows) {
        r.state.mode = "play";
      }
    },
  ]) {
    const data = trace();
    edit(data);
    expect(() => verifyStress(data.rows, "real")).toThrow(/TN_STRESS/);
  }
});

it("separates measured lab timings from gameplay while preserving renderer workload differences", () => {
  const { rows, report } = trace();
  Object.assign(report, {
    seconds: 90,
    stages: { update: 4 },
    metrics: { fps: 42, mainDraws: 38, shadowTrianglesM: 2 },
  });
  const result = stressComparison(rows, "real");
  expect(result.measurements.at(-1)).toMatchObject({
    seconds: 90,
    stages: { update: 4 },
    metrics: { fps: 42 },
  });
  expect(result.checkpoints.at(-1).state.stress).toEqual({
    ...trace().report,
    metrics: { mainDraws: 38, shadowTrianglesM: 2 },
  });
  expect(result.checkpoints[0].state.stress).toBeNull();
  expect(report).toHaveProperty("seconds");
  report.counts.crowd--;
  expect(() => stressComparison(rows, "real")).toThrow("TN_STRESS_COUNTS");
});
