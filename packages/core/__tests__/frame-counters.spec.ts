import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FrameCounters,
  counterDeviceOf,
  createCrossingReader,
} from "../src/profiling/FrameCounters.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface IFakeEncoder extends Record<string, unknown> {
  drawIndexed: () => void;
  setBindGroup: () => void;
  setPipeline: () => void;
}

interface IFakeDevice {
  createCommandEncoder: () => IFakeEncoder;
  queue: { submit: () => void; writeBuffer: (...args: unknown[]) => void };
}

/** A stand-in for the slice of WebGPU the counters wrap: a device, a queue and its encoders. */
function fakeDevice(): IFakeDevice {
  return {
    createCommandEncoder: () => ({
      beginRenderPass: () => undefined,
      drawIndexed: () => undefined,
      finish: () => ({}),
      setBindGroup: () => undefined,
      setIndexBuffer: () => undefined,
      setPipeline: () => undefined,
      setVertexBuffer: () => undefined,
    }),
    queue: {
      submit: () => undefined,
      writeBuffer: () => undefined,
    },
  };
}

describe("crossing counter", () => {
  it("reports each frame's JS->Wasm crossings, not the run's total, and skips the first read", () => {
    let total = 12_000;
    const crossings = createCrossingReader({ __tnCrossingCount: () => total });
    // The first read is everything since boot: a run has no previous frame to difference.
    expect(crossings()).toBeUndefined();
    total += 1_810;
    expect(crossings()).toBe(1_810);
    total += 1_790;
    expect(crossings()).toBe(1_790);
  });

  it("answers undefined on a host whose back end counts no crossings", () => {
    const crossings = createCrossingReader({});
    expect(crossings()).toBeUndefined();
    expect(crossings()).toBeUndefined();
  });
});

describe("FrameCounters", () => {
  it("keeps no per-encoder restoration list and releases live methods on teardown", () => {
    class Encoder {
      finish() {}
    }
    const device = { queue: {}, createCommandEncoder: () => new Encoder() };
    const counters = FrameCounters.install(device);
    let weakRefs = 0;
    vi.stubGlobal(
      "WeakRef",
      class extends WeakRef<object> {
        constructor(target: object) {
          super(target);
          weakRefs++;
        }
      },
    );
    const live = device.createCommandEncoder();
    for (let i = 0; i < 100_000; i++) device.createCommandEncoder().finish();
    expect(counters?.read().hostCalls).toBe(200_001);
    counters?.uninstall();
    expect(live.finish).toBe(Encoder.prototype.finish);
    expect(weakRefs).toBe(0);
  });

  it("preserves a newer owner on a shared device, including existing encoders", () => {
    const device = fakeDevice();
    const original = device.createCommandEncoder;
    const a = FrameCounters.install(device);
    const b = FrameCounters.install(device);
    const encoder = device.createCommandEncoder();
    a?.uninstall();
    encoder.drawIndexed();
    device.createCommandEncoder().drawIndexed();
    expect(a?.read().hostCalls).toBe(1);
    expect(b?.read().hostCalls).toBe(4);
    b?.uninstall();
    expect(device.createCommandEncoder).toBe(original);
    encoder.drawIndexed();
    expect(b?.read().hostCalls).toBe(0);
  });
  it("counts typed writeBuffer offsets in source elements, including debug GPU resource calls", () => {
    vi.stubEnv("TN_DEBUG", "1");
    vi.stubGlobal("__tnEngineCost", {});
    const device = {
      createBuffer: (_descriptor: { size: number }) => ({
        mapAsync: async () => undefined,
        destroy: () => undefined,
      }),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({ end: () => undefined }),
        resolveQuerySet: () => undefined,
      }),
      queue: { writeBuffer: (..._args: unknown[]) => undefined, submit: () => undefined },
    };
    const counters = FrameCounters.install(device);
    const buffer = device.createBuffer({ size: 128 });
    device.queue.writeBuffer(buffer, 0, new Float32Array(8), 2, 3);
    device.queue.submit();
    expect(counters?.read().gpuBytes).toBe(12);
    const totals = (globalThis as { __tnEngineCost?: Record<string, number> }).__tnEngineCost;
    expect(totals?.gpuBufferCreates).toBe(1);
    expect(totals?.gpuQueueSubmits).toBe(1);
    counters?.uninstall();
    device.createBuffer({ size: 128 });
    expect(totals?.gpuBufferCreates).toBe(1);
  });
  it("counts every command-encoder and queue call of one frame, and resets between frames", () => {
    const device = fakeDevice();
    const counters = FrameCounters.install(device);
    expect(counters).toBeDefined();

    // Three asks the device for an encoder once per pass; the wrapper must cover that encoder.
    // Asking for the encoder is itself a crossing, which is why the count is five and not four.
    const encoder = device.createCommandEncoder();
    encoder.setPipeline();
    encoder.setBindGroup();
    encoder.drawIndexed();
    device.queue.submit();
    const first = counters?.read();
    expect(first?.hostCalls).toBe(5);
    expect(first?.gpuBytes).toBe(0);
    // A second read is the next frame, not the same one twice.
    expect(counters?.read().hostCalls).toBe(0);
  });

  it("counts the bytes queue.writeBuffer was handed, honouring dataOffset and size", () => {
    const device = fakeDevice();
    const counters = FrameCounters.install(device);
    device.queue.writeBuffer({}, 0, new Uint8Array(64));
    device.queue.writeBuffer({}, 0, new Uint8Array(64), 16, 8);

    expect(counters?.read().gpuBytes).toBe(72);
  });

  it("wraps an encoder the first time it is seen, not once at install", () => {
    const device = fakeDevice();
    const counters = FrameCounters.install(device);
    device.createCommandEncoder().drawIndexed();
    device.createCommandEncoder().drawIndexed();
    device.queue.submit();
    expect(counters?.read().hostCalls).toBe(5);
  });

  it("stops counting once uninstalled", () => {
    const device = fakeDevice();
    const counters = FrameCounters.install(device);
    device.queue.submit();
    counters?.uninstall();
    device.queue.submit();
    // The read still reports the call made while installed; the one after it is not counted.
    expect(counters?.read().hostCalls).toBe(1);
  });

  it("never invokes a getter while looking for methods, which is what blanked a browser page", () => {
    // WebGPU puts `label`, `queue`, `features`, `limits` and `lost` on the prototype as accessors,
    // and calling one with the prototype as `this` throws `TypeError: Illegal invocation` in
    // Chrome. Enumerating by reading the property did exactly that and took the whole game down
    // with the flag on.
    let getterCalls = 0;
    class HostileDevice {
      get label(): string {
        getterCalls += 1;
        throw new TypeError("Illegal invocation");
      }
      createCommandEncoder(): Record<string, unknown> {
        return { drawIndexed: () => undefined };
      }
    }
    const device = new HostileDevice() as unknown as {
      createCommandEncoder: () => { drawIndexed: () => void };
      queue: Record<string, unknown>;
    };
    device.queue = { submit: () => undefined };
    Object.setPrototypeOf(device.queue, new HostileDevice());

    const counters = FrameCounters.install(device);
    expect(counters).toBeDefined();
    expect(() => device.createCommandEncoder().drawIndexed()).not.toThrow();
    expect(getterCalls).toBe(0);
    expect(counters?.read().hostCalls).toBe(2);
    counters?.uninstall();
  });

  it("reads the platform heap at most once per 50 ms, the interval Blink refreshes it", () => {
    let now = 1e9;
    let heap = 1_000;
    let reads = 0;
    vi.stubGlobal("performance", {
      now: () => now,
      get memory() {
        reads += 1;
        return { usedJSHeapSize: heap };
      },
    });
    const counters = FrameCounters.install(fakeDevice());
    counters?.read();
    heap = 1_400;
    now += 16;
    expect(counters?.read().jsAllocBytes).toBe(0);
    expect(reads).toBe(1);
    now += 50;
    expect(counters?.read().jsAllocBytes).toBe(400);
    expect(reads).toBe(2);
    counters?.uninstall();
  });

  it("answers undefined for a renderer with no device, rather than counting nothing", () => {
    expect(FrameCounters.install(undefined)).toBeUndefined();
    expect(FrameCounters.install({})).toBeUndefined();
    const device = { queue: {} };
    expect(counterDeviceOf({ backend: { device } })).toBe(device);
    expect(counterDeviceOf({})).toBeUndefined();
  });
});
