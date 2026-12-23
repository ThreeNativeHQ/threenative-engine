/**
 * Per-pass GPU timestamps on three's WebGPU backend.
 *
 * three r188 removed `trackTimestamp`, its per-pass query pools and `resolveTimestampsAsync` for
 * `GPUTimer`, which measures one span from the first pass to the last. The frame meter needs a duration
 * for every render and compute pass, so the engine owns those pools and keeps the surface its readers
 * use: `backend.timestampQueryPool.{render,compute}`, `backend.trackTimestamp`,
 * `backend.getTimestampFrames` and `renderer.resolveTimestampsAsync`.
 */

/** Two queries per pass; a resolve empties the pool, and a full pool resolves itself. */
const MAX_QUERIES = 2048;
const PASS_UID = /^.*:f(\d+)$/;
/** `GPUBufferUsage` and `GPUMapMode` values, fixed by the WebGPU specification. */
const MAP_READ = 0x1;
const COPY_SRC = 0x4;
const COPY_DST = 0x8;
const QUERY_RESOLVE = 0x200;
const MAP_MODE_READ = 0x1;

interface IQuerySet {
  destroy(): void;
}
interface IQueryBuffer {
  readonly mapState: "unmapped" | "pending" | "mapped";
  mapAsync(mode: number, offset: number, size: number): Promise<void>;
  getMappedRange(offset: number, size: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}
interface ITimestampDevice {
  createQuerySet(descriptor: { label: string; type: "timestamp"; count: number }): IQuerySet;
  createBuffer(descriptor: { label: string; size: number; usage: number }): IQueryBuffer;
  createCommandEncoder(descriptor: { label: string }): {
    resolveQuerySet(
      set: IQuerySet,
      first: number,
      count: number,
      to: IQueryBuffer,
      at: number,
    ): void;
    copyBufferToBuffer(
      from: IQueryBuffer,
      fromAt: number,
      to: IQueryBuffer,
      toAt: number,
      size: number,
    ): void;
    finish(): unknown;
  };
  readonly queue: { submit(buffers: unknown[]): void };
}

type PassKind = "render" | "compute";

/** One pass kind's queries: a begin and an end timestamp per pass, read back asynchronously. */
export class GpuTimestampPool {
  readonly trackTimestamp = true;
  isDisposed = false;
  currentQueryIndex = 0;
  /** Pass uid to the slot of its begin timestamp, for the passes since the last resolve. */
  readonly queryOffsets = new Map<string, number>();
  /** Pass uid to milliseconds, for the last resolved batch. */
  readonly timestamps = new Map<string, number>();
  /** The frames of the last resolved batch, in the order their passes were recorded. */
  frames: number[] = [];
  /** Total of the last resolved frame. A failed resolve repeats it, so read `frames` for freshness. */
  lastValue = 0;
  pendingResolve: Promise<number> | null = null;
  readonly querySet: IQuerySet;
  readonly #resolveBuffer: IQueryBuffer;
  readonly #resultBuffer: IQueryBuffer;

  constructor(
    private readonly device: ITimestampDevice,
    type: PassKind,
    readonly maxQueries = MAX_QUERIES,
  ) {
    const size = maxQueries * 8;
    this.querySet = device.createQuerySet({
      label: `tn_timestamp_${type}`,
      type: "timestamp",
      count: maxQueries,
    });
    this.#resolveBuffer = device.createBuffer({
      label: `tn_timestamp_resolve_${type}`,
      size,
      usage: QUERY_RESOLVE | COPY_SRC,
    });
    this.#resultBuffer = device.createBuffer({
      label: `tn_timestamp_result_${type}`,
      size,
      usage: COPY_DST | MAP_READ,
    });
  }

  allocateQueriesForContext(uid: string): number | null {
    if (this.isDisposed) return null;
    if (this.currentQueryIndex + 2 > this.maxQueries) {
      void this.resolveQueriesAsync();
      // A resolve already in flight keeps its own copy; these queries are then lost, not mixed in.
      this.currentQueryIndex = 0;
      this.queryOffsets.clear();
    }
    const offset = this.currentQueryIndex;
    this.currentQueryIndex += 2;
    this.queryOffsets.set(uid, offset);
    return offset;
  }

  async resolveQueriesAsync(): Promise<number> {
    if (this.isDisposed || this.currentQueryIndex === 0) return this.lastValue;
    if (this.pendingResolve !== null) return this.pendingResolve;
    this.pendingResolve = this.#resolve();
    try {
      return await this.pendingResolve;
    } finally {
      this.pendingResolve = null;
    }
  }

  async #resolve(): Promise<number> {
    const result = this.#resultBuffer;
    if (result.mapState !== "unmapped") return this.lastValue;
    const offsets = new Map(this.queryOffsets);
    const count = this.currentQueryIndex;
    const bytes = count * 8;
    this.currentQueryIndex = 0;
    this.queryOffsets.clear();
    try {
      const encoder = this.device.createCommandEncoder({ label: "tn_timestamp" });
      encoder.resolveQuerySet(this.querySet, 0, count, this.#resolveBuffer, 0);
      encoder.copyBufferToBuffer(this.#resolveBuffer, 0, result, 0, bytes);
      this.device.queue.submit([encoder.finish()]);
      await result.mapAsync(MAP_MODE_READ, 0, bytes);
      if (this.isDisposed) return this.lastValue;
      const times = new BigUint64Array(result.getMappedRange(0, bytes));
      const frames = new Map<number, number>();
      this.timestamps.clear();
      for (const [uid, offset] of offsets) {
        const frame = Number(PASS_UID.exec(uid)?.[1]);
        const ms = Number((times[offset + 1] ?? 0n) - (times[offset] ?? 0n)) / 1e6;
        this.timestamps.set(uid, ms);
        frames.set(frame, (frames.get(frame) ?? 0) + ms);
      }
      this.frames = [...frames.keys()];
      this.lastValue = [...frames.values()].at(-1) ?? 0;
    } catch (error) {
      // GPU time is a measurement: a lost device or a refused map leaves it absent, not the frame.
      if (!this.isDisposed) console.warn(`TN_GPU_TIMESTAMP_RESOLVE_FAILED: ${String(error)}`);
    } finally {
      if ((result.mapState as string) === "mapped") result.unmap();
    }
    return this.lastValue;
  }

  async dispose(): Promise<void> {
    if (this.isDisposed) return;
    this.isDisposed = true;
    await this.pendingResolve;
    this.querySet.destroy();
    this.#resolveBuffer.destroy();
    this.#resultBuffer.destroy();
    this.queryOffsets.clear();
    this.timestamps.clear();
    this.frames = [];
  }
}

/** three's own pool behind `GPUTimer`, created by three when a game begins its first timer. */
interface ITimerPool {
  readonly timers: ReadonlySet<unknown>;
  readonly querySet: unknown;
  beginTimer(): unknown;
  endTimer(timer: unknown): unknown;
  getDuration(timer: unknown): unknown;
  allocateQueries(): number | null;
  resolveQueries(): void;
  dispose(): Promise<void>;
}

interface ITimestampBackend {
  readonly isWebGPUBackend?: boolean;
  readonly hasTimestamp?: boolean;
  readonly device?: unknown;
  trackTimestamp?: boolean;
  timestampQueryPool?: unknown;
  getTimestampFrames?: (type: string) => number[];
  createTimestampQueryPool?: () => ITimerPool;
  initTimestampQuery?: (context: unknown, descriptor: { timestampWrites?: unknown }) => void;
  getTimestampUID?: (context: unknown) => string;
}

export interface ITimestampRenderer {
  backend?: unknown;
  info?: { render?: { timestamp?: number }; compute?: { timestamp?: number } };
  resolveTimestampsAsync?: (type?: string) => Promise<number | undefined>;
}

/** The pools the frame meter reads, and three's `GPUTimer` pool behind the same backend field. */
class GpuTimestampPools {
  render: GpuTimestampPool | null = null;
  compute: GpuTimestampPool | null = null;
  #timers: ITimerPool | null = null;

  constructor(private readonly createTimerPool: () => ITimerPool) {}

  get timing(): boolean {
    return this.#timers !== null && this.#timers.timers.size > 0;
  }
  get querySet(): unknown {
    return this.#timers?.querySet;
  }
  beginTimer(): unknown {
    this.#timers ??= this.createTimerPool();
    return this.#timers.beginTimer();
  }
  endTimer(timer: unknown): unknown {
    return this.#timers?.endTimer(timer);
  }
  getDuration(timer: unknown): unknown {
    return this.#timers?.getDuration(timer);
  }
  allocateQueries(): number | null {
    return this.#timers?.allocateQueries() ?? null;
  }
  resolveQueries(): void {
    this.#timers?.resolveQueries();
  }
  async dispose(): Promise<void> {
    await Promise.all([this.render?.dispose(), this.compute?.dispose(), this.#timers?.dispose()]);
  }
}

/**
 * Gives an initialized three r188 WebGPU renderer its per-pass timestamps. A renderer that times its
 * own passes (the owned engine), a WebGL backend and a device without `timestamp-query` stay as they are.
 */
export function installGpuTimestamps(renderer: ITimestampRenderer): void {
  const backend = renderer.backend as ITimestampBackend | undefined;
  if (
    backend?.isWebGPUBackend !== true ||
    backend.trackTimestamp !== undefined ||
    backend.hasTimestamp !== true ||
    backend.createTimestampQueryPool === undefined ||
    backend.initTimestampQuery === undefined ||
    backend.getTimestampUID === undefined
  )
    return;
  const device = backend.device as ITimestampDevice;
  const pools = new GpuTimestampPools(backend.createTimestampQueryPool.bind(backend));
  const passUid = backend.getTimestampUID.bind(backend);
  const initTimerQuery = backend.initTimestampQuery.bind(backend);
  backend.timestampQueryPool = pools;
  backend.trackTimestamp = true;
  backend.getTimestampFrames = (type) => pools[type as PassKind]?.frames ?? [];
  backend.initTimestampQuery = (context, descriptor) => {
    // A pass has one timestamp writer. A game's own `GPUTimer` asked for this one explicitly.
    if (backend.trackTimestamp !== true || pools.timing) {
      initTimerQuery(context, descriptor);
      return;
    }
    const uid = passUid(context);
    const type = uid.startsWith("c:") ? "compute" : "render";
    pools[type] ??= new GpuTimestampPool(device, type);
    const pool = pools[type];
    const offset = pool.allocateQueriesForContext(uid);
    // A fresh record per pass: three clears the begin index of a render pass it splits.
    descriptor.timestampWrites =
      offset === null
        ? undefined
        : {
            querySet: pool.querySet,
            beginningOfPassWriteIndex: offset,
            endOfPassWriteIndex: offset + 1,
          };
  };
  renderer.resolveTimestampsAsync = async (type = "render") => {
    const pool = pools[type as PassKind];
    if (pool === null || pool === undefined) return undefined;
    const ms = await pool.resolveQueriesAsync();
    const info = renderer.info?.[type as PassKind];
    if (info !== undefined) info.timestamp = ms;
    return ms;
  };
}
