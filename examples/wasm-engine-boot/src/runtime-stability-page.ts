import { type ICtx, Scene, defineGame } from "@threenative/core";
import { DataTexture, InstancedMesh, Matrix4, MeshBasicMaterial, type Object3D } from "three";
import coarseUrl from "../probes/instanced-lod.coarse.glb?url&no-inline";
import fullUrl from "../probes/instanced-lod.full.glb?url&no-inline";

const loss = new URLSearchParams(location.search).has("loss");
const probe = {
  coarseDraw: 0,
  upgradedDraw: 0,
  upgradedMeshes: 0,
  streamFailures: 0,
  startupTimeouts: 0,
  invalidTextureRefused: false,
  deviceValidationErrors: 0,
  lossMessage: "",
  lossMs: 10_000,
  error: "",
  done: false,
};
let ticks = 0;
let startProbe = () => {};
const permitted = new Promise<void>((resolve) => {
  startProbe = resolve;
});
const now = () => performance.now();
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function until(predicate: () => boolean, label: string): Promise<void> {
  const deadline = now() + 8_000;
  while (!predicate()) {
    if (now() >= deadline) throw new Error(`No observation of ${label}.`);
    await frame();
  }
}

Object.assign(globalThis, {
  __THREENATIVE_PLAYTEST_BRIDGE__: {
    describe: () => ({
      name: "wasm-runtime-stability",
      protocolVersion: 1,
      capabilities: ["runtime.components", "runtime.fixedStep"],
      limits: {
        maxEntitiesPerSample: 1,
        maxEventsPerDrain: 1000,
        maxPayloadBytes: 1000000,
        operationTimeoutMs: 5000,
      },
    }),
    ready: async () => {
      await started;
      if (!loss && !probe.error)
        await until(() => probe.coarseDraw > 0 || probe.error !== "", "a coarse model frame");
      return { ready: true };
    },
    advance: async (count: number) => {
      startProbe();
      for (let i = 0; i < count; i += 1) await frame();
      ticks += count;
      return { clock: { mode: "fixed-step", tick: ticks }, ticks: count };
    },
    sample: () => ({
      clock: { mode: "fixed-step", tick: ticks, timeMs: now() },
      components: { stability: { probe: { ...probe } } },
    }),
  },
});

const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  const message = String(args[0]);
  if (message.includes("TN_ASSETS_STREAM_FAILED")) probe.streamFailures += 1;
  if (/TN_STARTUP_(?:IMAGE_TIMEOUT|HANDOFF_BOUNDED)/u.test(message)) probe.startupTimeouts += 1;
  warn(...args);
};

const reportError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (/TN_WASM_DEVICE_ERROR|\[Invalid Texture\]\.CreateView/u.test(String(args[0])))
    probe.deviceValidationErrors += 1;
  reportError(...args);
};

const basePath = "/runtime-stability-probe";
let releaseFull = () => {};
const permitFull = new Promise<void>((resolve) => {
  releaseFull = resolve;
});
const fetchAsset = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const path = new URL(input instanceof Request ? input.url : String(input), location.href)
    .pathname;
  if (path === `${basePath}/assets.manifest.json`) {
    return Response.json({
      version: 1,
      entries: {
        "instanced-lod.glb": {
          kind: "model",
          output: "full.glb",
          bytes: 2872,
          streamedLods: [{ level: "coarsest", output: "coarse.glb", bytes: 2684 }],
        },
      },
    });
  }
  if (path === `${basePath}/coarse.glb`) return fetchAsset(coarseUrl, init);
  if (path === `${basePath}/full.glb`) {
    await permitFull;
    return fetchAsset(fullUrl, init);
  }
  return fetchAsset(input, init);
};

let device: GPUDevice | undefined;
if (loss) {
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (config): void {
    device = config.device;
    configure.call(this, config);
  };
}

class Streaming extends Scene {
  #model: Object3D | undefined;

  override async load(ctx: ICtx): Promise<void> {
    this.#model = (await ctx.assets.model<{ scene: Object3D }>("instanced-lod.glb")).scene;
  }

  override enter(ctx: ICtx): void {
    const model = this.#model;
    if (model === undefined) throw new Error("Stream test never loaded the coarse model.");
    // The owned ABI exposes the matrices and shared geometry; it does not implement InstancedMesh.clone.
    let source: InstancedMesh | undefined;
    model.traverse((object) => {
      if (object instanceof InstancedMesh) source ??= object;
    });
    if (!source) throw new Error("The coarse GLB has no instanced mesh.");
    source.material = new MeshBasicMaterial({ color: 0xf57931 });
    const clone = new InstancedMesh(
      source.geometry,
      new MeshBasicMaterial({ color: 0x4290da }),
      source.count,
    );
    const matrix = new Matrix4();
    for (let index = 0; index < source.count; index += 1) {
      source.getMatrixAt(index, matrix);
      clone.setMatrixAt(index, matrix);
    }
    clone.instanceMatrix.needsUpdate = true;
    model.position.x = -1.2;
    clone.position.x = 1.2;
    ctx.camera.position.set(0, 0, 100);
    ctx.camera.lookAt(0, 0, 0);
    ctx.scene.add(model, clone);
    const info = ctx.renderer.info as { engine: { frameSplit: { mainTriangles: number } } };
    void (async () => {
      await until(() => info.engine.frameSplit.mainTriangles >= 64, "a coarse model frame");
      probe.coarseDraw = info.engine.frameSplit.mainTriangles;
      await permitted;
      releaseFull();
      await ctx.assets.model("instanced-lod.glb", { whole: true });
      await until(
        () => info.engine.frameSplit.mainTriangles > probe.coarseDraw,
        "full LOD drawing",
      );
      probe.upgradedDraw = info.engine.frameSplit.mainTriangles;
      for (const root of [model, clone])
        root.traverse((object) => {
          if (!(object instanceof InstancedMesh)) return;
          // The owned selector writes partition draw counts on the GPU, beyond JS mesh.count.
          if (
            object.children.some(
              (child) => child instanceof InstancedMesh && (child.geometry.index?.count ?? 0) > 0,
            )
          )
            probe.upgradedMeshes += 1;
        });
      probe.done = true;
    })().catch(recordFailure);
  }
}

class DeviceLoss extends Scene {
  override enter(ctx: ICtx): void {
    ctx.canvasLayer.opaque = true;
    ctx.startup.hold("destroy device with startup still covered", () => false);
    void (async () => {
      await permitted;
      await until(() => device !== undefined, "WebGPU canvas configuration");
      if (!device) throw new Error("WebGPU device disappeared.");
      const activeDevice = device;
      const texture = new DataTexture(
        new Uint8Array(),
        activeDevice.limits.maxTextureDimension2D + 1,
        1,
      );
      texture.source.dataReady = false;
      try {
        (ctx.renderer.raw as { initTexture(texture: DataTexture): void }).initTexture(texture);
      } catch (error) {
        if (!String(error).includes("TN_NATIVE_TEXTURE_INVALID: texture dimensions")) throw error;
        probe.invalidTextureRefused = true;
      } finally {
        texture.dispose();
      }
      await activeDevice.queue.onSubmittedWorkDone();
      await frame();
      const since = now();
      activeDevice.destroy();
      await ctx.startup.whenReady().then(
        () => {
          throw new Error("Startup reported ready with a destroyed device.");
        },
        (error: Error) => {
          probe.lossMessage = error.message.split(":")[0] ?? "";
          probe.lossMs = now() - since;
          probe.done = true;
        },
      );
    })().catch(recordFailure);
  }
}

function recordFailure(error: unknown): void {
  probe.error = String(error);
  console.error(error);
}

const game = defineGame({
  assets: { basePath, cache: false, backgroundFill: false },
  initialState: {},
  renderer: { reloadOnGpuMemoryLoss: false },
  scenes: { Streaming, DeviceLoss },
  start: loss ? "DeviceLoss" : "Streaming",
  telemetry: false,
});
const started = game.start().catch(recordFailure);
await started;
