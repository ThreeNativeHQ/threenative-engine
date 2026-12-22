import { afterEach, expect, it, vi } from "vitest";
import { installGpuTimestamps } from "../src/gpu-timestamps.js";

const { default: Backend } = await import(
  new URL("../node_modules/three/src/renderers/webgpu/WebGPUBackend.js", import.meta.url).href
);
const { default: GPUTimer } = await import(
  new URL("../node_modules/three/src/renderers/common/GPUTimer.js", import.meta.url).href
);

afterEach(() => vi.unstubAllGlobals());

/** The pinned three backend with a device that resolves every pass to its slot index in milliseconds. */
function renderer(features = ["timestamp-query"]) {
  vi.stubGlobal("GPUBufferUsage", { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 });
  vi.stubGlobal("GPUMapMode", { READ: 1 });
  const backend = new Backend();
  backend.device = {
    features: new Set(features),
    createQuerySet: (d: { label: string }) => ({ label: d.label, destroy: () => undefined }),
    createBuffer: () => ({
      mapState: "unmapped",
      mapAsync: async () => undefined,
      getMappedRange: (_at: number, bytes: number) =>
        BigUint64Array.from({ length: bytes / 8 }, (_, i) => BigInt(i * i) * 1_000_000n).buffer,
      unmap: () => undefined,
      destroy: () => undefined,
    }),
    createCommandEncoder: () => ({
      resolveQuerySet: () => undefined,
      copyBufferToBuffer: () => undefined,
      finish: () => ({}),
    }),
    queue: { submit: () => undefined },
  };
  const info = {
    frame: 3,
    render: { frameCalls: 0, timestamp: 0 },
    compute: { frameCalls: 0, timestamp: 0 },
  };
  const raw = {
    _initialized: true,
    backend,
    info,
    resolveTimestampsAsync: undefined as
      | undefined
      | ((type?: string) => Promise<number | undefined>),
  };
  backend.renderer = raw;
  const pass = (context: object) => {
    const descriptor: { timestampWrites?: { querySet: { label: string } } } = {};
    if (Array.isArray(context)) info.compute.frameCalls += 1;
    else info.render.frameCalls += 1;
    backend.updateTimeStampUID(context);
    backend.initTimestampQuery(context, descriptor);
    return descriptor.timestampWrites;
  };
  return { raw, backend, info, pass };
}

it("times each render and compute pass of three r188 in its own pool", async () => {
  const { raw, backend, info, pass } = renderer();
  expect(pass({ id: 1 })).toBeUndefined();
  installGpuTimestamps(raw);
  expect(backend.trackTimestamp).toBe(true);
  expect(pass({ id: 1 })).toMatchObject({
    beginningOfPassWriteIndex: 0,
    endOfPassWriteIndex: 1,
  });
  expect(pass({ id: 2 })).toMatchObject({ beginningOfPassWriteIndex: 2 });
  pass([{ id: 7 }]);
  await expect(raw.resolveTimestampsAsync?.()).resolves.toBe(6);
  await raw.resolveTimestampsAsync?.("compute");
  expect(info.render.timestamp).toBe(6);
  expect(info.compute.timestamp).toBe(1);
  expect([...backend.timestampQueryPool.render.timestamps.values()]).toEqual([1, 5]);
  expect(backend.getTimestampFrames("render")).toEqual([3]);
});

it("records nothing on a frame the cadence turned off", () => {
  const { raw, backend, pass } = renderer();
  installGpuTimestamps(raw);
  backend.trackTimestamp = false;
  expect(pass({ id: 1 })).toBeUndefined();
  expect(backend.timestampQueryPool.render).toBeNull();
});

it("leaves a pass to the game's own GPUTimer while one runs", async () => {
  const { raw, backend, pass } = renderer();
  installGpuTimestamps(raw);
  const timer = new GPUTimer(raw);
  timer.begin();
  expect(pass({ id: 1 })?.querySet.label).toBe("queryset_gpu_timer");
  const timed = timer.end();
  backend.resolveTimestamps();
  await expect(timed).resolves.toMatchObject({ delta: 1 });
  expect(pass({ id: 2 })?.querySet.label).toBe("tn_timestamp_render");
  await backend.timestampQueryPool.dispose();
});

it("installs nothing without timestamp-query or on a renderer that times itself", () => {
  const plain = renderer([]);
  installGpuTimestamps(plain.raw);
  expect(plain.raw.resolveTimestampsAsync).toBeUndefined();
  const owned = renderer();
  owned.backend.trackTimestamp = true;
  installGpuTimestamps(owned.raw);
  expect(owned.raw.resolveTimestampsAsync).toBeUndefined();
});
