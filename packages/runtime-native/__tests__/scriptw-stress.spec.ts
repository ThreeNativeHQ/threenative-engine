import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { DirectionalLight } from "three";
import ts from "typescript";
import { expect, it } from "vitest";
import { VirtualShadowNode } from "../../core/src/render/virtual-shadow.js";
// @ts-expect-error The spike has no declarations.
import { stressComparison, verifyStress } from "../spikes/scriptc/replay-stress.mjs";
// @ts-expect-error The spike has no declarations.
import { stageStress } from "../spikes/scriptc/stress.mjs";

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
it("submits the same resident shadow levels and refresh delays as core", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-stress-"));
  try {
    const core = join(out, "core.ts");
    for (const sub of ["render", "scenes"])
      mkdirSync(join(out, "kit/src", sub), { recursive: true });
    for (const file of [
      "core.ts",
      "kit/src/render/stressStrata.ts",
      "kit/src/scenes/Stress.ts",
      "kit/src/stressReport.ts",
    ])
      writeFileSync(join(out, file), "");
    stageStress(out, core, (name: string) =>
      readFileSync(new URL(`../../core/src/${name}.ts`, import.meta.url), "utf8"),
    );
    const output = ts.transpileModule(readFileSync(core, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
    }).outputText;
    let data: number[] = [];
    const staged = {
      exports: {} as {
        VirtualShadowNode: new (light: object, options: object) => { attach(light: object): void };
      },
      require: () => ({}),
      playerVirtualShadow: (_id: number, _size: number, bytes: Uint8Array) => {
        data = Array.from(new Float64Array(bytes.buffer));
        return 1;
      },
    };
    runInNewContext(output, staged);
    for (const mapSize of [2048, 4096]) {
      const options = { clipExtents: [16, 48, 160], mapSize };
      const expected = new VirtualShadowNode(new DirectionalLight(), options);
      const key = { shadow: { handle: { id: 1 } } };
      new staged.exports.VirtualShadowNode(key, options).attach(key);
      expect(data.slice(0, -3)).toEqual([
        ...expected.options.clipExtents,
        ...expected.options.invalidationDelay,
      ]);
      expected.dispose();
    }
  } finally {
    rmSync(out, { recursive: true });
  }
});

it("links the renderer's release Rapier archive and rejects debug physics", async () => {
  // @ts-expect-error The spike has no declarations.
  const { physicsArchive } = await import("../spikes/scriptc/physics.mjs");
  const dir = mkdtempSync(join(tmpdir(), "tn-rapier-"));
  try {
    const cache = join(dir, "CMakeCache.txt");
    const library = join(dir, "release", "libthreenative_native_physics.a");
    mkdirSync(join(dir, "release"));
    writeFileSync(library, "fixture");
    writeFileSync(cache, `THREENATIVE_PHYSICS_LIBRARY:FILEPATH=${library}\n`);
    expect(physicsArchive(dir)).toBe(library);
    writeFileSync(
      cache,
      `THREENATIVE_PHYSICS_LIBRARY:FILEPATH=${dir}/debug/libthreenative_native_physics.a\n`,
    );
    expect(() => physicsArchive(dir)).toThrow("TN_SCRIPTW_PHYSICS_RELEASE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
