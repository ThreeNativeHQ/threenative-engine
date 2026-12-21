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
  const counters = [3, 15, 2, 6, 1, 8, 2, 4, 0.7, 1.4, 0.5, 0.2, 0.1, 0.3];
  const budget = runInNewContext(
    `${output}\n({ budget: new NativeBudget(), segments: nativeGpuSegments })`,
    {
      exports: {},
      playerWorldCounter: (i: number) => counters[i],
    },
  );
  budget.budget.observe(1, 2, 0);
  counters[2] = 0;
  counters[3] = 0;
  budget.budget.observe(1, 2, 3);
  counters.splice(4, 10, 2, 12, 3, 4, 0.8, 1.6, 0.6, 0.2, 0.1, 0.4);
  budget.budget.observe(1, 2, 1);
  expect(budget.segments).toEqual([
    [8, 0.7, 1.4, 0.5, 0.2, 0.1, 0.3],
    [12, 0.8, 1.6, 0.6, 0.2, 0.1, 0.4],
  ]);
  expect(budget.budget.close(1, [12, 16], [3, 3, 3])).toMatchObject({
    substeps: { samples: 3, mean: 1.33, p50: 1 },
    passes: { shadow: { draws: { samples: 1, p50: 2 }, triangles: { p50: 6 } } },
    gpu: { samples: 2, mean: 10 },
    gpuMs: 10,
    gpuAgeFrames: 3,
    surface: { compiling: true },
  });
  budget.budget.observe(1, 2, 1);
  const second = budget.budget.close(2, [12], [3]);
  expect(second.gpuMs).toBeUndefined();
  expect(second.passes.shadow).toBeUndefined();
  expect(second.surface.compiling).toBe(false);
});

it("reports completed present calls and active-tick costs separately from loop timing", () => {
  const source = readFileSync(new URL("../spikes/scriptc/stats.ts", import.meta.url), "utf8");
  const output = ts.transpileModule(source.slice(source.indexOf("interface ISummary")), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  }).outputText;
  let completed = 0;
  let interval = 0;
  const counters: Record<number, number> = {
    0: 4,
    1: 12,
    2: 2,
    3: 6,
    4: -1,
    5: -1,
    6: -1,
    7: 1,
    14: 2,
    15: completed,
    16: 1,
  };
  const budget = runInNewContext(
    `${output}\n({ budget: new NativeBudget(), segments: nativeGpuSegments })`,
    {
      exports: {},
      playerWorldCounter: (i: number) => {
        if (i === 15) return completed;
        if (i === 18) return interval;
        return counters[i] ?? -1;
      },
    },
  );
  budget.budget.observe(1, 10, 1);
  completed = 1;
  interval = 6.25;
  budget.budget.observe(2, 20, 0);
  const w = budget.budget.close(1, [8, 7.5], [4, 4]);
  expect(w.phases.activeUpdate).toMatchObject({ samples: 1, p50: 1 });
  expect(w.phases.zeroStepUpdate).toMatchObject({ samples: 1, p50: 2 });
  expect(w.phases.activeRender).toMatchObject({ samples: 1, p50: 10 });
  expect(w.phases.zeroStepRender).toMatchObject({ samples: 1, p50: 20 });
  expect(w.presentation).toMatchObject({
    posted: 2,
    completed: 1,
    failed: 1,
    missedCompletions: 0,
    completedFps: 160,
    completedIntervals: { samples: 1, p50: 6.25 },
  });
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

it("flushes a closed phase window after the commit of that frame", () => {
  const stage = readFileSync(new URL("../spikes/scriptc/starter.mjs", import.meta.url), "utf8");
  const windowEnd = stage.indexOf("const endTime = playerClock();");
  const commit = stage.indexOf("phaseCommitFrame();");
  const flush = stage.indexOf("phaseFlushWindow(phaseWindow);");
  expect(windowEnd).toBeGreaterThan(0);
  expect(commit).toBeGreaterThan(windowEnd);
  expect(flush).toBeGreaterThan(commit);
  expect(stage.slice(windowEnd, commit)).not.toContain("phaseFlushWindow");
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

it("wires Stress.ts audio layer and GPU pass segments through ScriptW without TN_NATIVE_UNSUPPORTED", () => {
  const stressMjs = readFileSync(new URL("../spikes/scriptc/stress.mjs", import.meta.url), "utf8");
  expect(stressMjs).not.toContain("TN_NATIVE_UNSUPPORTED WebAudio");
  expect(stressMjs).toContain("new AudioBus({ camera: ctx.camera })");
  expect(stressMjs).toContain("nativeGpuSegments");
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("lastWorldPass[14]");
  expect(cpp).toContain("renderer.lastGpuSegments()");
  expect(cpp).toContain("case 15: return double(app.presentCompleted);");
  expect(cpp).toContain("case 16: return double(app.presentFailed);");
});

it("wires authored InstancedBatch LODs through native playerInstancedLodAttach in ScriptW", () => {
  const playerMjs = readFileSync(new URL("../spikes/scriptc/player.mjs", import.meta.url), "utf8");
  expect(playerMjs).toContain("playerInstancedLodAttach(mesh.handle.id");
  const renderMjs = readFileSync(new URL("../spikes/scriptc/render.mjs", import.meta.url), "utf8");
  expect(renderMjs).toContain('"playerInstancedLodAttach"');
  const runMjs = readFileSync(new URL("../spikes/scriptc/run.mjs", import.meta.url), "utf8");
  expect(runMjs).toContain('"lod"');
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("playerInstancedLodAttach(");
  expect(cpp).toContain("lod::selectInstancedLods(");
});

it("steps the first live frame in lifecycle.ts before presenting uncovered world frames", () => {
  const lifecycle = readFileSync(
    new URL("../spikes/scriptc/lifecycle.ts", import.meta.url),
    "utf8",
  );
  expect(lifecycle).toContain("stepSimulation(1, active, false)");
  expect(lifecycle).toContain("steps = driver || game.paused || ticks > 0 ? 0 : 1");
  const kitMjs = readFileSync(new URL("../spikes/scriptc/kit.mjs", import.meta.url), "utf8");
  expect(kitMjs).toContain(
    "tslUpdateReferences(ctx.camera, ctx.scene, 0, ctx.renderer.quadRenderer); ctx.renderer.draw(ctx.scene, ctx.camera, render)",
  );
  const playerMjs = readFileSync(new URL("../spikes/scriptc/player.mjs", import.meta.url), "utf8");
  expect(playerMjs).toContain(".replace(startupPresent,`${hudPost}\\n    ${startupPresent}`)");
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("selectInstancedLodsForScene(static_cast<Object3D*>(root->ptr.get())");
  expect(cpp).toContain("seenDiagnostics.insert(diagnostic)");
});

it("wires GroundSnap through native __tnSphereBoundsBuild and __tnGroundSnapApply in ScriptW", async () => {
  // @ts-expect-error The spike generator has no declaration file.
  const { stagePose } = await import("../spikes/scriptc/pose.mjs");
  const dir = mkdtempSync(join(tmpdir(), "scriptw-pose-"));
  try {
    const coreFile = (name: string) => {
      const source = readFileSync(`packages/core/src/${name}.ts`, "utf8");
      return ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true).statements;
    };
    stagePose(dir, coreFile);
    const code = ts.transpileModule(readFileSync(join(dir, "pose.ts"), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    let builtCalls = 0;
    let snapCalls = 0;
    let lastEnabled: boolean | undefined;
    let lastSurfaceY: number | undefined;
    const model = {
      __tnSphereBoundsBuild: () => {
        builtCalls += 1;
        return -0.25;
      },
      __tnGroundSnapApply: (
        _group: object,
        surfaceY: number,
        _dt: number,
        _maxRate: number,
        enabled: boolean,
      ) => {
        snapCalls += 1;
        lastEnabled = enabled;
        lastSurfaceY = surfaceY;
        return 0.05;
      },
    };
    class Matrix4 {}
    class Vector3 {
      set() {
        return this;
      }
      applyMatrix4() {
        return this;
      }
      sub() {
        return this;
      }
    }
    class Box3 {
      min = { y: Number.POSITIVE_INFINITY };
      expandByObject() {
        return this;
      }
    }
    class FakeObject3D {}
    const api = runInNewContext(`${code}\nexports`, {
      exports: {},
      require: () => ({
        Quaternion: class {},
        BatchedMesh: class {},
        Bone: FakeObject3D,
        Box3,
        BufferAttribute: class {},
        Matrix4,
        Mesh: FakeObject3D,
        Object3D: FakeObject3D,
        SkinnedMesh: FakeObject3D,
        Vector3,
      }),
      playerAnimationTick: () => 0,
      playerClock: () => 0,
    });
    const snap = new api.GroundSnap(model, { maxRate: 2 });
    snap.apply(model, 1.5, 1 / 60);
    snap.enabled = false;
    snap.apply(model, 2.0, 1 / 60);
    expect(builtCalls).toBe(1);
    expect(snapCalls).toBe(2);
    expect(lastEnabled).toBe(false);
    expect(lastSurfaceY).toBe(2.0);
    expect(snap.clearance).toBe(0.05);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("wires Billboard3D, StaticWatch, and HUD dirty-skip natively in ScriptW", () => {
  const parts = readFileSync(new URL("../spikes/scriptc/parts.ts", import.meta.url), "utf8");
  expect(parts).toContain("__tnBillboardFace(");
  expect(parts).toContain("__tnStaticWatch()");
  expect(parts).toContain("__tnStaticRoots(");
  expect(parts).toContain("__tnStaticChanged()");
  const playerMjs = readFileSync(new URL("../spikes/scriptc/player.mjs", import.meta.url), "utf8");
  expect(playerMjs).toContain("root.__tnStaticWatch()");
  expect(playerMjs).toContain("first.__tnStaticChanged()");
  expect(playerMjs).toContain("this.object.__tnBillboardFace(");
  expect(playerMjs).toContain("if(nextHud!==lastHud)");
  const stressMjs = readFileSync(new URL("../spikes/scriptc/stress.mjs", import.meta.url), "utf8");
  expect(stressMjs).toContain("this.object.__tnBillboardFace(");
});

it("keeps ExposurePass offscreen quad unparented so renderToTarget hits encodeFastQuad", () => {
  const runtime = readFileSync(
    new URL("../spikes/scriptc/kit-runtime.ts", import.meta.url),
    "utf8",
  );
  const exposureSection = runtime.slice(
    runtime.indexOf("class ExposurePass"),
    runtime.indexOf("export class KitRenderer"),
  );
  expect(exposureSection).toContain(
    "private readonly offscreenQuad = new QuadMesh(new NodeMaterial());",
  );
  expect(exposureSection).not.toContain("this.scene.add(this.offscreenQuad.mesh)");
  expect(exposureSection).toContain("this.scene.add(this.quad.mesh)");
  expect(exposureSection).toContain(
    "renderer.renderQuadTarget(pass.target, this.offscreenQuad.mesh, this.offscreenQuad.camera)",
  );
  expect(exposureSection).toContain("this.offscreenQuad.mesh.geometry.dispose()");
});

it("wires native PhysicsInterpolation, zero-sleep host yield, batched AnimationPlayer, and phase timing", () => {
  const parts = readFileSync(new URL("../spikes/scriptc/parts.ts", import.meta.url), "utf8");
  expect(parts).toContain("__tnPoseWatch(");
  expect(parts).toContain("__tnPoseTick(");
  expect(parts).toContain("__tnPoseBlend(");
  expect(parts).toContain("__tnPoseRestore()");
  expect(parts).toContain("__tnPoseReset(");
  const kitMjs = readFileSync(new URL("../spikes/scriptc/kit.mjs", import.meta.url), "utf8");
  expect(kitMjs).toContain("owner.__tnPoseBlend(alpha)");
  expect(kitMjs).toContain("ctx.interpolation.render(ctx.alpha, () => {");
  const browser = readFileSync(new URL("../spikes/scriptc/browser.ts", import.meta.url), "utf8");
  expect(browser).toContain("globalThis.hostTurnYield = turnYield");
  expect(browser).toContain("globalThis.hostPendingWork =");
  const lifecycle = readFileSync(
    new URL("../spikes/scriptc/lifecycle.ts", import.meta.url),
    "utf8",
  );
  expect(lifecycle).toContain("if (hostPendingWork())");
  expect(lifecycle).toContain("await Promise.resolve();");
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("playerAnimationTickBatch(");
  const renderMjs = readFileSync(new URL("../spikes/scriptc/render.mjs", import.meta.url), "utf8");
  expect(renderMjs).toContain('"playerAnimationTickBatch"');
  const rigMjs = readFileSync(new URL("../spikes/scriptc/rig.mjs", import.meta.url), "utf8");
  expect(rigMjs).toContain("playerAnimationTickBatch(");
  expect(rigMjs).toContain("__applyTickResult(");
  const starterMjs = readFileSync(
    new URL("../spikes/scriptc/starter.mjs", import.meta.url),
    "utf8",
  );
  expect(starterMjs).toContain("phaseFlushWindow(phaseWindow)");
});

it("consolidates ExposurePass SMAA into playerSetPostGraph, freezes offscreen quad targets, and batches particle compute", () => {
  const runtime = readFileSync(
    new URL("../spikes/scriptc/kit-runtime.ts", import.meta.url),
    "utf8",
  );
  expect(runtime).toContain("renderQuadTarget(");
  expect(runtime).toContain("beginParticleComputeBatch()");
  expect(runtime).toContain("flushParticleComputeBatch()");
  const exposureSection = runtime.slice(
    runtime.indexOf("class ExposurePass"),
    runtime.indexOf("export class KitRenderer"),
  );
  expect(exposureSection).toContain("this.offscreenQuad.mesh.matrixWorldAutoUpdate = false");
  expect(exposureSection).toContain("playerSetPostGraph(this.aaGraph.nodeId)");
  expect(exposureSection).not.toContain("this.aa.target");
  const particlesMjs = readFileSync(
    new URL("../spikes/scriptc/particles.mjs", import.meta.url),
    "utf8",
  );
  expect(particlesMjs).toContain("playerComputeBatch(");
});

it("wires GpuThread in scriptw_render.cpp for async present and deferred queue submits", () => {
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("renderer.gpu().setThread(app.gpuThread)");
  expect(cpp).toContain("flags::GpuThread");
  expect(cpp).toContain("waitGpuThread()");
  const presentSection = cpp.slice(cpp.indexOf("uint32_t playerPresent()"));
  expect(presentSection).toContain("state.renderer.prepareBlit(format)");
  expect(presentSection).toContain("Renderer::encodeBlit(plan, asyncFrame.color)");
  expect(presentSection).toContain("app.gpuPresentInFlight = true");
  expect(presentSection).toContain("!app.gpuThread && i < 100000 && state.events.pending()");
});

it("offloads native CSS UI rasterization onto the tn-hud worker thread in scriptw_render.cpp", () => {
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("class CssHudWorker");
  expect(cpp).toContain('pthread_setname_np(pthread_self(), "tn-hud")');
  expect(cpp).toContain("flags::HudThread");
  expect(cpp).toContain("uiDirUsesBackdropFilter(dir)");
  expect(cpp).toContain("app.hudWorker->pushBatch(");
  expect(cpp).toContain("app.activeHud");
});

it("reuses ContactPass output for BloomPass, uses HalfFloatType ExposurePass input, and skips duplicate matrixWorld", () => {
  const bloomMjs = readFileSync(new URL("../spikes/scriptc/bloom.mjs", import.meta.url), "utf8");
  expect(bloomMjs).toContain("externalInput?:RenderTarget");
  expect(bloomMjs).toContain("private readonly ownsInput: boolean;");
  expect(bloomMjs).toContain("if(this.ownsInput)this.input.dispose();");
  const runtime = readFileSync(
    new URL("../spikes/scriptc/kit-runtime.ts", import.meta.url),
    "utf8",
  );
  expect(runtime).toContain("new BloomPass(side, playerSurfaceHeight(), this.contact?.output)");
  expect(runtime).toContain("if (!this.contact)");
  expect(runtime).toContain("matricesFresh = false");
  expect(runtime).toContain(
    "if (!matricesFresh && scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();",
  );
  const kitMjs = readFileSync(new URL("../spikes/scriptc/kit.mjs", import.meta.url), "utf8");
  expect(kitMjs).toContain("ctx.renderer.draw(ctx.scene, ctx.camera, render, true)");
});

it("wires RenderThread encode offload in scriptw_render.cpp with TN_RENDER_THREAD fallback", () => {
  const cpp = readFileSync(
    new URL("../src/engine/player/scriptw_render.cpp", import.meta.url),
    "utf8",
  );
  expect(cpp).toContain("flags::RenderThread");
  expect(cpp).toContain('pthread_setname_np(pthread_self(), "tn-render")');
  expect(cpp).toContain("app.encodeJobs");
  expect(cpp).toContain("app.encodeKeepAlive");
  expect(cpp).toContain("canOffloadRender(app)");
  expect(cpp).toContain("app.pendingWorldRenderer");
  expect(cpp).toContain("app.renderJobPosted = true");
  expect(cpp).toContain("snapshotQuadRoot");
  expect(cpp).toContain("snapshotCamera");
  expect(cpp).not.toContain(
    "if (auto* m = dynamic_cast<Mesh*>(root)) m->material = materialShared;",
  );
  expect(cpp).toContain("cancelPendingFrame");
  expect(cpp).toContain("playerDrain");
  expect(cpp).toContain("TN_SCRIPTW_CAPTURE_SOURCE");
  const presentSection = cpp.slice(cpp.indexOf("uint32_t playerPresent()"));
  expect(presentSection).toContain("TN_SCRIPTW_PRESENT_PLAN");
  expect(presentSection).toContain("TN_SCRIPTW_PRESENT_BEGIN");
  expect(presentSection).toContain("TN_SCRIPTW_PRESENT_FAILED");
  expect(presentSection.match(/notePresentFailed\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  expect(presentSection).not.toContain("&& !capturing");
  expect(cpp).toContain("TN_SCRIPTW_RENDER_ERROR");
});
