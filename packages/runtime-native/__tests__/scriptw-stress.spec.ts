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

it("uses resolved GPU samples once per quality window and preserves measurement age", () => {
  const source = readFileSync(new URL("../spikes/scriptc/stats.ts", import.meta.url), "utf8");
  const output = ts.transpileModule(source.slice(source.indexOf("interface ISummary")), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  }).outputText;
  const counters = [3, 15, 2, 6, 1, 8, 2, 4];
  const budget = runInNewContext(`${output}\nnew NativeBudget()`, {
    exports: {},
    playerWorldCounter: (i: number) => counters[i],
  });
  budget.observe(1, 2, 0);
  counters[2] = 0;
  counters[3] = 0;
  budget.observe(1, 2, 3);
  counters.splice(4, 3, 2, 12, 3);
  budget.observe(1, 2, 1);
  expect(budget.close(1, [12, 16], [3, 3, 3])).toMatchObject({
    substeps: { samples: 3, mean: 1.33, p50: 1 },
    passes: { shadow: { draws: { samples: 1, p50: 2 }, triangles: { p50: 6 } } },
    gpu: { samples: 2, mean: 10 },
    gpuMs: 10,
    gpuAgeFrames: 3,
    surface: { compiling: true },
  });
  budget.observe(1, 2, 1);
  const second = budget.close(2, [12], [3]);
  expect(second.gpuMs).toBeUndefined();
  expect(second.passes.shadow).toBeUndefined();
  expect(second.surface.compiling).toBe(false);
});

it("holds completed storage copies until the synchronous settle yields to a draw", async () => {
  // @ts-expect-error The spike generator has no declaration file.
  const { stageGPUReadback } = await import("../spikes/scriptc/gpu-readback.mjs");
  const dir = mkdtempSync(join(tmpdir(), "scriptw-readback-"));
  try {
    const source = readFileSync("packages/core/src/gpu-readback.ts", "utf8");
    stageGPUReadback(
      dir,
      () => ts.createSourceFile("gpu-readback.ts", source, ts.ScriptTarget.Latest, true).statements,
    );
    const code = ts.transpileModule(readFileSync(join(dir, "gpu-readback.ts"), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const api = runInNewContext(`${code}\nexports`, {
      exports: {},
      playerGpuStorageRead: () => 1n,
      playerGpuStoragePoll: () => 1,
      playerGpuStorageDrop: () => {},
    });
    const copy = new api.GPUReadback({
      attribute: { handle: { id: 1 }, count: 1, itemSize: 1 },
      everyFrames: 2,
    });
    api.setReadbackSettling(true);
    for (let i = 0; i < 60; i++) copy.request();
    expect(copy.stats).toMatchObject({ requests: 1, lands: 0 });
    api.setReadbackSettling(false);
    expect(copy.stats).toMatchObject({ requests: 1, lands: 1 });
    expect(copy.sample.staleFrames).toBe(59);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("closes a frozen budget on ticks and snapshots the GPU source before polling the swap", () => {
  const stage = readFileSync(new URL("../spikes/scriptc/starter.mjs", import.meta.url), "utf8");
  expect(stage).toContain("ticks - ticksAtStart");
  expect(stage).toContain("windowTicks >= reportEvery");
  // The final report must be visible to the HUD on the same checkpoint.
  expect(stage).toMatch(
    /game\.config\.frameBudget\.onWindow[\s\S]*const presented = playerPresent\(\);/,
  );
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toMatch(/lastWorldPass\[4\].*gpuSourceFrame\(\)/);
  expect(
    cpp.slice(cpp.indexOf("double playerWorldCounter"), cpp.indexOf("uint32_t playerDrawPost")),
  ).not.toContain("renderer.gpuSamples()");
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

it("observes the entire 24,575-object Max scene using playtest's walk and light limits", async () => {
  const { Scene, PerspectiveCamera, AmbientLight, Object3D } = await import("three");
  const { observeSceneResources } = await import("../../playtest/src/three/scene-observation.js");
  const scene = new Scene();
  const child = new Object3D();
  scene.children.push(...Array(24573).fill(child));
  scene.add(new AmbientLight());
  const room = observeSceneResources(scene, new PerspectiveCamera());
  expect(room.objects).toBe(24575);
  expect(room.truncated).toBe(false);
  expect(room.lights).toHaveLength(1);
  const source = readFileSync(new URL("../spikes/scriptc/kit-runtime.ts", import.meta.url), "utf8");
  expect(source).toContain("nodes > SCENE_WALK_OBJECT_CAP");
  expect(source).toContain("lights.length === SCENE_LIGHT_CAP");
});

it("services pending readbacks before the next tick for the same bounded interval as V8", () => {
  const player = new URL("../src/engine/player/", import.meta.url);
  const v8 = readFileSync(new URL("run.cpp", player), "utf8");
  const native = readFileSync(new URL("scriptw_render.cpp", player), "utf8");
  const limit = /i < (\d+) && \(readbackInFlight \|\| events.pending\(\)\)/.exec(v8)?.[1];
  expect(limit).toBeDefined();
  expect(native.slice(native.indexOf("uint32_t playerPresent()"))).toContain(
    `i < ${limit} && state.events.pending()`,
  );
});
