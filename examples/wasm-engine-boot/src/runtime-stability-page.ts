import { type ICtx, Scene, defineGame } from "@threenative/core";
import {
  type CompressedTexture,
  DataTexture,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PlaneGeometry,
} from "three";
import transcoderJs from "three/examples/jsm/libs/basis/basis_transcoder.js?url";
import transcoderWasm from "three/examples/jsm/libs/basis/basis_transcoder.wasm?url";
// PRD-975: a 512 px KTX2 whose 512, 256 and 128 px levels lie past the first Range read.
import ktx2Url from "../../../packages/core/__tests__/fixtures/bumps-normal-512.ktx2?url&no-inline";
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
  meshDone: false,
  // PRD-975 AC-1: A's 256 px read answers 503; its 128 px fallback must stay drawn and charged.
  scriptedFailures: 0,
  fallbackWidth: 0,
  // Unreached values sit past every bound, so an assertion cannot pass before the scenario runs.
  fallbackAtTick: Number.MAX_SAFE_INTEGER,
  recoveredWidth: 0,
  recoveredAtTick: Number.MAX_SAFE_INTEGER,
  liveBlockBytes: Number.MAX_SAFE_INTEGER,
  allocatedMipBytes: -2,
  poolMatches: false,
  // PRD-975 AC-2: after each unique-url load/release drain, the shared prefixes match the warm baseline.
  baselineStreams: -1,
  baselineStreamBytes: -1,
  lifetimeSamples: 0,
  lifetimeMismatches: 0,
  lifetimeLog: [] as string[],
  done: false,
};
let ticks = 0;
/** The tick the latest `advance` call started at; a step's screenshot is taken before the next one. */
let advanceFrom = 0;
let startProbe = () => {};
const permitted = new Promise<void>((resolve) => {
  startProbe = resolve;
});
/**
 * Resolves once an `advance` call starts at or past `tick`: the first call of the step that begins
 * there. A pose therefore holds through the earlier step and its screenshot, however the runner
 * splits a step into calls.
 */
async function stepFrom(tick: number): Promise<void> {
  while (advanceFrom < tick) await frame();
}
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
      advanceFrom = ticks;
      startProbe();
      for (let i = 0; i < count; i += 1) await frame();
      ticks += count;
      return { clock: { mode: "fixed-step", tick: ticks }, ticks: count };
    },
    sample: () => ({
      clock: { mode: "fixed-step", tick: ticks, timeMs: now() },
      components: { stability: { probe: { ...probe, lifetimeLog: [...probe.lifetimeLog] } } },
    }),
  },
});

const basePath = "/runtime-stability-probe";
const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  const message = String(args[0]);
  if (message.includes(`TN_ASSETS_STREAM_FAILED ${basePath}/stream-a.ktx2`))
    probe.scriptedFailures += 1;
  else if (message.includes("TN_ASSETS_STREAM_FAILED")) probe.streamFailures += 1;
  if (/TN_STARTUP_(?:IMAGE_TIMEOUT|HANDOFF_BOUNDED)/u.test(message)) probe.startupTimeouts += 1;
  warn(...args);
};

const reportError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (/TN_WASM_DEVICE_ERROR|\[Invalid Texture\]\.CreateView/u.test(String(args[0])))
    probe.deviceValidationErrors += 1;
  reportError(...args);
};

// The settled pool telemetry. Core routes `TN_` info lines to console.debug in a browser page.
const poolLines: { allocatedMipBytes?: number; streams?: number; streamBytes?: number }[] = [];
for (const level of ["info", "debug"] as const) {
  const write = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    const line = String(args[0]);
    if (line.startsWith("TN_STREAMING_POOL "))
      poolLines.push(JSON.parse(line.slice("TN_STREAMING_POOL ".length)));
    write(...args);
  };
}
/** The first pool line logged after this call: two seconds after the loader's last change. */
async function nextPoolLine(): Promise<(typeof poolLines)[number]> {
  const seen = poolLines.length;
  const deadline = now() + 8_000;
  while (poolLines.length === seen) {
    if (now() >= deadline) throw new Error("No observation of a settled TN_STREAMING_POOL line.");
    await frame();
  }
  return poolLines[poolLines.length - 1] ?? {};
}

const cycles = 21;
const ktx2Entries: Record<string, { output: string }> = {};
for (const name of ["a", "b", "c", "d", ...Array.from({ length: cycles }, (_, i) => `cycle-${i}`)])
  ktx2Entries[`stream-${name}.png`] = { output: `stream-${name}.ktx2` };
const ktx2Bytes = fetch(ktx2Url).then(
  async (response) => new Uint8Array(await response.arrayBuffer()),
);
const fineReads = new Map<string, number>();
/** One external `.ktx2` host that honours `Range`, and answers A's second finer read with 503. */
async function serveKtx2(name: string, range: string | null): Promise<Response> {
  const bytes = await ktx2Bytes;
  const bounds = /^bytes=(\d+)-(\d+)$/u.exec(range ?? "");
  if (bounds === null) return new Response(bytes.slice());
  const start = Number(bounds[1]);
  if (start > 0) {
    const reads = (fineReads.get(name) ?? 0) + 1;
    fineReads.set(name, reads);
    if (name === "a" && reads === 2) return new Response(null, { status: 503 });
  }
  const end = Math.min(Number(bounds[2]), bytes.byteLength - 1);
  return new Response(bytes.slice(start, end + 1), {
    status: 206,
    headers: { "content-range": `bytes ${start}-${end}/${bytes.byteLength}` },
  });
}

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
        ...ktx2Entries,
      },
    });
  }
  const ktx2 = new RegExp(`^${basePath}/stream-([a-z0-9-]+)\\.ktx2$`, "u").exec(path)?.[1];
  if (ktx2 !== undefined) {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    return serveKtx2(ktx2, headers.get("range"));
  }
  if (path === `${basePath}/coarse.glb`) return fetchAsset(coarseUrl, init);
  // Core's loader asks for the transcoder under `<basePath>/basis/`: the compile step's copy in a game.
  if (path === `${basePath}/basis/basis_transcoder.js`) return fetchAsset(transcoderJs, init);
  if (path === `${basePath}/basis/basis_transcoder.wasm`) return fetchAsset(transcoderWasm, init);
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
      probe.meshDone = true;
      await streamTextures(ctx);
      probe.done = true;
    })().catch(recordFailure);
  }
}

/** The finest resident level of a streamed texture, as its own mip list says. */
function finestWidth(texture: CompressedTexture): number {
  return texture.mipmaps.find((mip) => mip.data != null)?.width ?? 0;
}

/** Every resident level's 4x4 blocks at 16 bytes (BC7 or ETC2 RGBA), summed from the textures. */
function liveBlockBytes(textures: readonly CompressedTexture[]): number {
  let bytes = 0;
  for (const texture of textures)
    for (const mip of texture.mipmaps)
      if (mip.data != null) bytes += Math.ceil(mip.width / 4) * Math.ceil(mip.height / 4) * 16;
  return bytes;
}

/** PRD-975: a failed upgrade stays charged to a 120,000-byte pool, and released streams retire. */
async function streamTextures(ctx: ICtx): Promise<void> {
  const planes = new Map<string, Mesh>();
  const plane = (name: string): Mesh => {
    const mesh = new Mesh(new PlaneGeometry(120, 120), new MeshBasicMaterial());
    mesh.position.set(10_000, 0, 50);
    ctx.scene.add(mesh);
    planes.set(name, mesh);
    return mesh;
  };
  const show = (name: string): void => {
    for (const [key, mesh] of planes) mesh.position.x = key === name ? 0 : 10_000;
  };
  const load = async (name: string): Promise<CompressedTexture> => {
    const map = (await ctx.assets.texture(`stream-${name}.png`)) as CompressedTexture;
    const mesh = planes.get(name) ?? plane(name);
    (mesh.material as MeshBasicMaterial).map = map;
    (mesh.material as MeshBasicMaterial).needsUpdate = true;
    return map;
  };
  const a = await load("a");
  const b = await load("b");
  show("a");
  await until(() => probe.scriptedFailures > 0, "the scripted 503 warning");
  await until(() => finestWidth(a) >= 128, "the fallback level");
  probe.fallbackWidth = finestWidth(a);
  probe.fallbackAtTick = ticks;

  // The warmup tick, then 120 observed and 120 fallback ticks: the recovered step starts at 241.
  await stepFrom(241);
  const c = await load("c");
  const d = await load("d");
  show("b");
  await until(() => finestWidth(b) >= 256, "the recovered level");
  const settled = await nextPoolLine();
  probe.recoveredWidth = finestWidth(b);
  probe.recoveredAtTick = ticks;
  probe.liveBlockBytes = liveBlockBytes([a, b, c, d]);
  probe.allocatedMipBytes = settled.allocatedMipBytes ?? -2;
  probe.poolMatches = probe.liveBlockBytes === probe.allocatedMipBytes;

  // ...and holds its 600 ticks for the close-up: the lifetime step starts at 841.
  await stepFrom(841);
  plane("cycle");
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    const path = `stream-cycle-${cycle}.png`;
    const map = (await ctx.assets.texture(path)) as CompressedTexture;
    const material = planes.get("cycle")?.material as MeshBasicMaterial;
    material.map = map;
    material.needsUpdate = true;
    show("cycle");
    await until(() => finestWidth(map) >= 256, `cycle ${cycle}'s finer levels`);
    show("");
    ctx.assets.release("texture", path);
    const { streams = -1, streamBytes = -1 } = await nextPoolLine();
    probe.lifetimeLog.push(`${cycle}:${streams}:${streamBytes}`);
    if (cycle === 0) {
      probe.baselineStreams = streams;
      probe.baselineStreamBytes = streamBytes;
      continue;
    }
    probe.lifetimeSamples += 1;
    if (streams !== probe.baselineStreams || streamBytes !== probe.baselineStreamBytes)
      probe.lifetimeMismatches += 1;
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
  assets: { basePath, cache: false, backgroundFill: false, texturePoolBytes: 120_000 },
  initialState: {},
  renderer: { reloadOnGpuMemoryLoss: false },
  scenes: { Streaming, DeviceLoss },
  start: loss ? "DeviceLoss" : "Streaming",
  telemetry: false,
});
const started = game.start().catch(recordFailure);
await started;
