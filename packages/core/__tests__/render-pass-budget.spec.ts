import { describe, expect, it } from "vitest";
import { FrameBudget } from "../src/frame-budget.js";
import {
  FRAME_PASS_KINDS,
  type IRenderPassSample,
  RenderPassBudget,
  shadowRedrawGpuMs,
  stageGpuReading,
} from "../src/render-pass-budget.js";

/**
 * A renderer whose `render` adds its own submission to `info.render` and then, like three's own
 * nested passes, calls itself for each nested scene. `info.render` is never reset here: the whole
 * point is that a nested render shares the aggregate, so attribution has to subtract the children.
 */
interface IFakeScene {
  readonly isQuadMesh?: boolean;
  readonly name: string;
  readonly nested?: readonly IFakeScene[];
  readonly submissions: { readonly draws: number; readonly triangles: number };
}

interface IFakeRenderer {
  info: { render: { calls: number; drawCalls: number; triangles: number } };
  render(scene: IFakeScene, camera: object): void;
}

function fakeRenderer(): IFakeRenderer {
  const raw: IFakeRenderer = {
    info: { render: { calls: 0, drawCalls: 0, triangles: 0 } },
    render(this: IFakeRenderer, scene: IFakeScene, _camera: object): void {
      this.info.render.drawCalls += scene.submissions.draws;
      this.info.render.triangles += scene.submissions.triangles;
      for (const child of scene.nested ?? []) this.render(child, {});
    },
  };
  return raw;
}

/**
 * A renderer with three's timestamp pool: one uid allocated per render call, resolved later. The
 * test decides which uids resolve, so a pass that was recorded but never read back is reproducible.
 * Each top-level render call advances the frame, so the same renderer serves a two-frame sequence;
 * the nested calls a frame makes all carry that frame's number.
 */
function timestampRenderer(startFrame: number): {
  readonly pool: {
    readonly queryOffsets: Map<string, number>;
    readonly timestamps: Map<string, number>;
  };
  readonly raw: Parameters<typeof RenderPassBudget.install>[0];
} {
  const pool = {
    queryOffsets: new Map<string, number>(),
    timestamps: new Map<string, number>(),
  };
  let allocation = 0;
  let frame = startFrame;
  let depth = 0;
  const raw = {
    backend: { timestampQueryPool: { render: pool } },
    info: { render: { calls: 0, drawCalls: 0, triangles: 0 } },
    render(scene: IFakeScene, _camera: object): void {
      const outermost = depth === 0;
      depth += 1;
      try {
        for (const child of scene.nested ?? []) raw.render(child, {});
        allocation += 1;
        pool.queryOffsets.set(`r:0:${allocation}:f${frame}`, pool.queryOffsets.size * 2);
        raw.info.render.drawCalls += scene.submissions.draws;
        raw.info.render.triangles += scene.submissions.triangles;
      } finally {
        depth -= 1;
        if (outermost) frame += 1;
      }
    },
  };
  return { pool, raw: raw as unknown as Parameters<typeof RenderPassBudget.install>[0] };
}

const MAIN: IFakeScene = { name: "", submissions: { draws: 0, triangles: 0 } };
const SHADOW: IFakeScene = {
  name: "Shadow Map [ Sun ]",
  submissions: { draws: 4, triangles: 40 },
};
const REFLECTION: IFakeScene = {
  name: "Scene [ Reflector ]",
  submissions: { draws: 6, triangles: 60 },
};

function passesOf(budget: RenderPassBudget): readonly IRenderPassSample[] {
  return budget.passes();
}

describe("render pass budget", () => {
  it("leaves a renderer that draws after the frame callback unwrapped", () => {
    const render = () => {};
    const raw = {
      drawsAfterFrame: true,
      info: {
        render: {
          get drawCalls(): number {
            throw new Error("The last completed frame is not a synchronous pass counter");
          },
          triangles: 1,
        },
      },
      render,
    };

    expect(RenderPassBudget.install(raw)).toBeUndefined();
    expect(raw.render).toBe(render);
  });

  it("records a deferred renderer's completed main and shadow submissions", () => {
    let frameSplit:
      | {
          mainDraws: number;
          mainTriangles: number;
          shadowDraws: number;
          shadowTriangles: number;
        }
      | undefined;
    const raw = {
      drawsAfterFrame: true,
      info: {
        engine: {
          get frameSplit() {
            return frameSplit;
          },
        },
        render: {
          get drawCalls(): number {
            throw new Error("Deferred submissions have no synchronous deltas");
          },
        },
      },
      render() {},
    };

    expect(RenderPassBudget.completedPasses(raw)).toBeUndefined();
    frameSplit = { mainDraws: 5, mainTriangles: 60, shadowDraws: 2, shadowTriangles: 33 };
    expect(RenderPassBudget.completedPasses(raw)).toEqual([
      { kind: "main", draws: 5, triangles: 60 },
      { kind: "shadow", draws: 2, triangles: 33 },
    ]);

    frameSplit.shadowDraws = 0;
    frameSplit.shadowTriangles = 0;
    expect(RenderPassBudget.completedPasses(raw)).toEqual([
      { kind: "main", draws: 5, triangles: 60 },
    ]);
    expect(RenderPassBudget.completedPasses({ ...raw, drawsAfterFrame: false })).toBeUndefined();
    frameSplit = undefined;
    expect(RenderPassBudget.completedPasses(raw)).toBeUndefined();
  });

  it("should attribute each nested render to its innermost active call", () => {
    const raw = fakeRenderer();
    const budget = RenderPassBudget.install(raw);
    expect(budget).toBeDefined();

    budget?.beginFrame();
    raw.render(
      { ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW, REFLECTION] },
      {},
    );
    const passes = passesOf(budget as RenderPassBudget);
    const byKind = Object.fromEntries(passes.map((pass) => [pass.kind, pass]));

    // The aggregate at world-render end is main+shadow+reflection combined.
    expect(raw.info.render.drawCalls).toBe(20);
    expect(raw.info.render.triangles).toBe(200);
    expect(byKind.main).toMatchObject({ draws: 10, triangles: 100 });
    expect(byKind.shadow).toMatchObject({ draws: 4, triangles: 40 });
    expect(byKind.reflection).toMatchObject({ draws: 6, triangles: 60 });
    expect(passes.reduce((sum, pass) => sum + pass.draws, 0)).toBe(20);
  });

  it("should name the camera pass main when the frame is drawn through a post pipeline's quad", () => {
    // three's `RenderPipeline.render()` submits one full-screen quad and makes the world pass a
    // nested `renderer.render(scene, camera)` from `PassNode`, so a depth rule named the composite
    // `main` and reported 1 draw / 1 triangle for a frame that drew the world. The quad is the only
    // call three flags `isQuadMesh`; the first non-quad call is the camera pass.
    const raw = fakeRenderer();
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render(
      {
        ...MAIN,
        isQuadMesh: true,
        submissions: { draws: 1, triangles: 1 },
        nested: [{ ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW] }],
      },
      {},
    );
    const byKind = Object.fromEntries(passesOf(budget).map((pass) => [pass.kind, pass]));
    expect(byKind.main).toMatchObject({ draws: 10, triangles: 100 });
    expect(byKind.nested).toMatchObject({ draws: 1, triangles: 1 });
    expect(byKind.shadow).toMatchObject({ draws: 4, triangles: 40 });
    // The composite quad is still counted, so the kinds still sum to the frame's own submissions.
    expect(passesOf(budget).reduce((sum, pass) => sum + pass.draws, 0)).toBe(15);

    // The plain path — no output pipeline, so no quad — is unchanged: the top-level call is main.
    const plain = fakeRenderer();
    const plainBudget = RenderPassBudget.install(plain) as RenderPassBudget;
    plainBudget.beginFrame();
    plain.render({ ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW] }, {});
    const plainKinds = Object.fromEntries(passesOf(plainBudget).map((pass) => [pass.kind, pass]));
    expect(plainKinds.main).toMatchObject({ draws: 10, triangles: 100 });
    expect(plainKinds.shadow).toMatchObject({ draws: 4, triangles: 40 });
    expect(plainKinds.nested).toBeUndefined();
  });

  it("files the owned engine's shadow draws as a shadow pass, not as main (PRD-770)", () => {
    // One render call whose info.render adds the shadow passes in, as web_host.cpp fields 0 and 1 do.
    const raw = {
      info: {
        render: { calls: 0, drawCalls: 0, triangles: 0 },
        engine: {
          frameSplit: {
            mainDraws: 174,
            mainTriangles: 2_110_000,
            shadowDraws: 60,
            shadowTriangles: 4_960_000,
          },
        },
      },
      render(this: { info: { render: { drawCalls: number; triangles: number } } }) {
        this.info.render.drawCalls += 234;
        this.info.render.triangles += 7_070_000;
      },
    };
    const budget = RenderPassBudget.install(
      raw as unknown as Parameters<typeof RenderPassBudget.install>[0],
    );
    budget?.beginFrame();
    raw.render();
    const byKind = Object.fromEntries(
      passesOf(budget as RenderPassBudget).map((pass) => [pass.kind, pass]),
    );
    expect(byKind.main).toMatchObject({ draws: 174, triangles: 2_110_000 });
    expect(byKind.shadow).toMatchObject({ draws: 60, triangles: 4_960_000 });
  });

  it("should read the WebGL2 fallback's calls counter", () => {
    // WebGL2 reports `calls` rather than WebGPU's `drawCalls`.
    const fallback = {
      info: { render: { calls: 0, triangles: 0 } },
      render(
        this: { info: { render: { calls: number; triangles: number } } },
        scene: IFakeScene,
      ): void {
        this.info.render.calls += scene.submissions.draws;
        this.info.render.triangles += scene.submissions.triangles;
      },
    };
    const budget = RenderPassBudget.install(fallback);
    expect(budget).toBeDefined();
    budget?.beginFrame();
    fallback.render({ ...MAIN, submissions: { draws: 3, triangles: 30 } });
    expect(passesOf(budget as RenderPassBudget)).toMatchObject([
      { draws: 3, kind: "main", triangles: 30 },
    ]);
  });

  it("should clear the frame's passes on beginFrame and name the known kinds", () => {
    expect(FRAME_PASS_KINDS).toEqual(["main", "shadow", "reflection", "nested"]);
    const raw = fakeRenderer();
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render({ ...MAIN, submissions: { draws: 1, triangles: 1 } }, {});
    expect(passesOf(budget)).toHaveLength(1);
    budget.beginFrame();
    expect(passesOf(budget)).toHaveLength(0);
  });

  it("should refuse to install on a renderer that cannot count its own submissions", () => {
    const raw = { render: (): void => undefined } as unknown as Parameters<
      typeof RenderPassBudget.install
    >[0];
    expect(RenderPassBudget.install(raw)).toBeUndefined();
  });

  it("attributes resolved per-pass GPU time to main and shadow, not the parent", () => {
    // Three allocates one timestamp uid per render pass at `beginRenderPass`, and renders shadow
    // passes before the colour pass, so the nested render's uid lands first. The pool is three's
    // own shape: `queryOffsets` is allocation order, `timestamps` fills in on the async resolve.
    const pool = {
      queryOffsets: new Map<string, number>(),
      timestamps: new Map<string, number>(),
    };
    const frame = 7;
    let allocation = 0;
    const calls = { value: 0 };
    interface IFakeGpuRenderer {
      backend: {
        timestampQueryPool: {
          render: { queryOffsets: Map<string, number>; timestamps: Map<string, number> };
        };
      };
      info: { render: { calls: number; drawCalls: number; triangles: number } };
      render(scene: IFakeScene, camera: object): void;
    }
    const raw: IFakeGpuRenderer = {
      backend: { timestampQueryPool: { render: pool } },
      info: { render: { calls: 0, drawCalls: 0, triangles: 0 } },
      render: (scene: IFakeScene, _camera: object): void => {
        for (const child of scene.nested ?? []) raw.render(child, {});
        allocation += 1;
        pool.queryOffsets.set(
          `r:${calls.value}:${allocation}:f${frame}`,
          pool.queryOffsets.size * 2,
        );
        raw.info.render.drawCalls += scene.submissions.draws;
        raw.info.render.triangles += scene.submissions.triangles;
      },
    };
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render({ ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW] }, {});
    // Nothing resolves until three's pool has been read back.
    expect(budget.nextGpuFrame()).toBeUndefined();
    const uids = [...pool.queryOffsets.keys()];
    expect(uids).toHaveLength(2);
    const [shadowUid, mainUid] = uids;
    if (shadowUid === undefined || mainUid === undefined)
      throw new Error("fake backend allocated fewer than two timestamp uids");
    pool.timestamps.set(shadowUid, 2.25); // nested shadow, allocated first
    pool.timestamps.set(mainUid, 5.5); // main
    // Main must not absorb the shadow's pass: the split is 5.5 and 2.25, not 7.75 and 0, and the
    // frame's own cost is both of them rather than the one number three's resolve returns.
    expect(budget.nextGpuFrame()).toEqual({
      frame,
      main: 5.5,
      shadow: 2.25,
      shadowPasses: 1,
      total: 7.75,
    });
    // One reading per frame: the same frame is not handed out twice.
    expect(budget.nextGpuFrame()).toBeUndefined();
  });

  it("attributes authored colour and depth through a fullscreen pipeline to main", () => {
    const world = { name: "World" };
    const fullscreen = { name: "Fullscreen" };
    const camera = {};
    const reflectionCamera = {};
    const pool = { queryOffsets: new Map<string, number>(), timestamps: new Map<string, number>() };
    let allocation = 0;
    let depth = false;
    const raw = {
      backend: { timestampQueryPool: { render: pool } },
      info: { render: { drawCalls: 0, triangles: 0 } },
      render(scene: { name: string }, view: object): void {
        let ms: number;
        if (scene === fullscreen) {
          raw.render(world, camera);
          ms = 0.2;
        } else if (scene.name === "Shadow Map") ms = 2;
        else if (scene.name === "Reflector") ms = 3;
        else if (depth) ms = 1;
        else {
          expect(view).toBe(camera);
          depth = true;
          raw.render(world, camera);
          depth = false;
          world.name = "Shadow Map";
          raw.render(world, camera);
          world.name = "Reflector";
          raw.render(world, reflectionCamera);
          world.name = "World";
          ms = 6;
        }
        const uid = `r:0:${++allocation}:f7`;
        pool.queryOffsets.set(uid, pool.queryOffsets.size * 2);
        pool.timestamps.set(uid, ms);
        raw.info.render.drawCalls++;
        raw.info.render.triangles++;
      },
    };
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    RenderPassBudget.renderWorld(raw, world, camera, () => raw.render(fullscreen, {}));
    const gpu = budget.nextGpuFrame();
    expect(gpu).toEqual({ frame: 7, main: 7, shadow: 2, shadowPasses: 1, total: 12.2 });
    expect((gpu?.total ?? 0) - (gpu?.main ?? 0) - (gpu?.shadow ?? 0)).toBeCloseTo(3.2);
    expect(budget.passes().filter((pass) => pass.kind === "main")).toHaveLength(2);
  });

  it("restores reentrant world scopes after throws and keeps standalone attribution", () => {
    const raw = fakeRenderer();
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    const outer = { ...MAIN, name: "Outer" };
    const inner = { ...MAIN, name: "Inner" };
    const camera = {};
    const wrongCamera = {};
    const sentinel = new Error("render failed");
    budget.beginFrame();
    RenderPassBudget.renderWorld(raw, outer, camera, () => {
      raw.render(outer, camera);
      expect(() =>
        RenderPassBudget.renderWorld(raw, inner, camera, () => {
          raw.render(inner, camera);
          raw.render(outer, camera);
          throw sentinel;
        }),
      ).toThrow(sentinel);
      raw.render(outer, camera);
      raw.render(outer, wrongCamera);
      outer.name = "Shadow Map";
      raw.render(outer, camera);
      outer.name = "Reflector";
      raw.render(outer, camera);
      outer.name = "Outer";
    });
    raw.render(inner, wrongCamera);
    expect(budget.passes().map((pass) => pass.kind)).toEqual([
      "main",
      "main",
      "nested",
      "main",
      "nested",
      "shadow",
      "reflection",
      "main",
    ]);
    expect(() =>
      RenderPassBudget.renderWorld(raw, outer, camera, () => {
        throw sentinel;
      }),
    ).toThrow(sentinel);
    raw.render(inner, camera);
    expect(budget.passes().at(-1)?.kind).toBe("main");
  });

  it("preserves an uninstrumented world draw and its exception", () => {
    const target = {};
    let draws = 0;
    const sentinel = new Error("render failed");
    RenderPassBudget.renderWorld(target, {}, {}, () => {
      draws++;
    });
    expect(draws).toBe(1);
    expect(() =>
      RenderPassBudget.renderWorld(target, {}, {}, () => {
        throw sentinel;
      }),
    ).toThrow(sentinel);
  });

  it("leaves the frame absent until its recorded shadow pass resolves, never a partial total", () => {
    // The defect: a shadow pass is recorded but its uid never lands in `timestamps`, and the reading
    // forwarded `total: 5.5` — only the main pass — as the frame's cost. A partial sum is not a whole
    // frame; the frame stays absent, and the next call retries it rather than consuming it.
    const { pool, raw } = timestampRenderer(7);
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render({ ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW] }, {});
    const uids = [...pool.queryOffsets.keys()];
    const [shadowUid, mainUid] = uids;
    if (shadowUid === undefined || mainUid === undefined)
      throw new Error("fake backend allocated fewer than two timestamp uids");
    pool.timestamps.set(mainUid, 5.5); // only the main pass resolved; shadow is still in flight
    expect(budget.nextGpuFrame()).toBeUndefined();
    // The frame was not consumed: once the shadow lands, the whole frame is handed out.
    expect(shadowRedrawGpuMs(raw)).toBeUndefined();
    pool.timestamps.set(shadowUid, 2.25);
    expect(budget.nextGpuFrame()).toEqual({
      frame: 7,
      main: 5.5,
      shadow: 2.25,
      shadowPasses: 1,
      total: 7.75,
    });
    // The whole frame is also the shadow node's price for a redraw on this renderer.
    expect(shadowRedrawGpuMs(raw)).toBe(2.25);
  });

  it("skips a permanently missing older frame and delivers a newer whole frame at once", () => {
    // The ordering contract is skip-unresolved: an older frame whose shadow never resolves must not
    // block the whole frames behind it. Frame 7 records a shadow that never lands; frame 8 is whole,
    // so frame 8 is delivered at once. Once the cursor has moved past frame 7, the older frame is
    // intentionally omitted — a missing reading, never a zeroed partial.
    const { pool, raw } = timestampRenderer(7);
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render({ ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW] }, {});
    const missingUids = [...pool.queryOffsets.keys()];
    budget.beginFrame();
    raw.render({ ...MAIN, submissions: { draws: 10, triangles: 100 } }, {});
    const wholeUids = [...pool.queryOffsets.keys()].slice(missingUids.length);
    const [wholeMainUid] = wholeUids;
    if (wholeMainUid === undefined) throw new Error("fake backend allocated no second-frame uid");
    pool.timestamps.set(wholeMainUid, 5.5);
    // Frame 7's shadow never resolved, but frame 8 is complete and must not wait for it.
    expect(budget.nextGpuFrame()).toEqual({
      frame: 8,
      main: 5.5,
      shadow: 0,
      shadowPasses: 0,
      total: 5.5,
    });
    // Frame 7 resolving later cannot be delivered: the newer frame already moved the cursor past it.
    for (const uid of missingUids) pool.timestamps.set(uid, 1);
    expect(budget.nextGpuFrame()).toBeUndefined();
  });

  it("keeps a frame out until every nested pass resolves, then reports the whole total", () => {
    // `total` is the whole frame, so a still-resolving reflection — neither main nor shadow, but
    // part of the frame — must hold the frame back exactly as a stalled shadow does. Once it lands,
    // `total` is all three passes, and the FrameBudget subtracts main and shadow to leave it as
    // `other`.
    const { pool, raw } = timestampRenderer(9);
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render(
      { ...MAIN, submissions: { draws: 10, triangles: 100 }, nested: [SHADOW, REFLECTION] },
      {},
    );
    const uids = [...pool.queryOffsets.keys()];
    const [shadowUid, reflectionUid, mainUid] = uids;
    if (shadowUid === undefined || reflectionUid === undefined || mainUid === undefined)
      throw new Error("fake backend allocated fewer than three timestamp uids");
    pool.timestamps.set(mainUid, 5.5);
    pool.timestamps.set(shadowUid, 2.25);
    expect(budget.nextGpuFrame()).toBeUndefined(); // the reflection is still in flight
    pool.timestamps.set(reflectionUid, 1.25);
    expect(budget.nextGpuFrame()).toEqual({
      frame: 9,
      main: 5.5,
      shadow: 2.25,
      shadowPasses: 1,
      total: 9,
    });
    // `other` is the reflection: the whole total minus the two known kinds.
    expect(9 - 5.5 - 2.25).toBeCloseTo(1.25, 5);
  });

  it("reports a zero shadow bucket when the frame drew no shadow pass", () => {
    // A frame that drew no shadow genuinely spent 0 ms on shadow: a known zero, not an absence. Its
    // `shadowPasses` record is 0, so a consumer can tell it from a render that resolved to 0 ms.
    const { pool, raw } = timestampRenderer(8);
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render({ ...MAIN, submissions: { draws: 10, triangles: 100 } }, {});
    const [mainUid] = [...pool.queryOffsets.keys()];
    if (mainUid === undefined) throw new Error("fake backend allocated no timestamp uid");
    pool.timestamps.set(mainUid, 5.5);
    expect(budget.nextGpuFrame()).toEqual({
      frame: 8,
      main: 5.5,
      shadow: 0,
      shadowPasses: 0,
      total: 5.5,
    });
  });

  it("reports the GPU-selected main-pass triangles beside the CPU capacity figure", () => {
    // Three adds `instanceCount * (count / 3)` per draw, and for an indirect batch `count` is the
    // merged geometry's capacity, not what the GPU selected -- so a streamed world reads as hundreds
    // of millions of triangles for a few hundred thousand drawn. The window already carries the
    // honest number as `mainGpuTriangles`; a reader who only has the pass record cannot see which
    // of the two they are holding, so the GPU figure belongs beside the CPU one in the pass too.
    const raw = fakeRenderer();
    const passBudget = RenderPassBudget.install(raw) as RenderPassBudget;
    const budget = new FrameBudget({
      readGpuTally: () => ({ instances: 12_000, triangles: 402_000 }),
      report: () => undefined,
      reportEvery: 1000,
    });
    let now = 0;
    for (let frame = 0; frame < 4; frame += 1) {
      now += 16.7;
      budget.beginFrame(now, now);
      passBudget.beginFrame();
      raw.render({ ...MAIN, submissions: { draws: 30, triangles: 338_000_000 } }, {});
      budget.addRenderPasses(passBudget.passes());
      budget.markSimulationEnd(now, 1);
      budget.endFrame(now + 1);
    }

    const main = budget.window().passes?.main;
    expect(main?.triangles.p50).toBe(338_000_000);
    expect(main?.gpuTriangles).toBe(402_000);
  });

  it("names the GPU time of each named nested pass, so a game can read one stage's cost", () => {
    // Three names a post pass by the scene it renders (`SSGI`, `AO`). Those names are the only handle
    // a stage has: the reading sums the nested passes that carry the name, per frame, once the whole
    // frame has resolved. The shadow passes are one stage, `Shadow`, as the owned engine's shadow segment is.
    const { pool, raw } = timestampRenderer(20);
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    const gather: IFakeScene = { name: "SSGI", submissions: { draws: 1, triangles: 2 } };
    const occlusion: IFakeScene = { name: "AO", submissions: { draws: 1, triangles: 2 } };
    expect(stageGpuReading(raw)).toBeUndefined();
    budget.beginFrame();
    raw.render(
      {
        ...MAIN,
        submissions: { draws: 10, triangles: 100 },
        nested: [SHADOW, gather, gather, occlusion],
      },
      {},
    );
    const uids = [...pool.queryOffsets.keys()];
    const ms = [2.25, 1.5, 0.75, 0.5, 5.5]; // shadow, SSGI, SSGI, AO, main
    uids.forEach((uid, index) => pool.timestamps.set(uid, ms[index] ?? 0));
    expect(budget.nextGpuFrame()).toMatchObject({ frame: 20, total: 10.5 });
    expect(stageGpuReading(raw)).toEqual({
      frame: 20,
      stages: { AO: 0.5, SSGI: 2.25, Shadow: 2.25 },
      total: 10.5,
    });
  });

  it("leaves the stage reading absent until a whole frame resolves", () => {
    const { pool, raw } = timestampRenderer(30);
    const budget = RenderPassBudget.install(raw) as RenderPassBudget;
    budget.beginFrame();
    raw.render(
      {
        ...MAIN,
        submissions: { draws: 10, triangles: 100 },
        nested: [{ name: "SSGI", submissions: { draws: 1, triangles: 2 } }],
      },
      {},
    );
    const [gatherUid] = [...pool.queryOffsets.keys()];
    if (gatherUid === undefined) throw new Error("fake backend allocated no timestamp uid");
    pool.timestamps.set(gatherUid, 1.5);
    expect(budget.nextGpuFrame()).toBeUndefined();
    expect(stageGpuReading(raw)).toBeUndefined();
  });
});
