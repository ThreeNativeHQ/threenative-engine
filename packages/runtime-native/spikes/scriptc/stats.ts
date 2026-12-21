declare function playerVirtualShadow(id: number, mapSize: number, data: Uint8Array): number;
declare function playerNumericOption(key: Uint8Array): number;
export function numericOption(name: string): number | null {
  const n = playerNumericOption(new TextEncoder().encode(name));
  return Number.isNaN(n) ? null : n;
}
export class VirtualShadowNode {
  constructor(
    readonly light: DirectionalLight,
    readonly options: { clipExtents: number[]; mapSize: number },
  ) {}
  attach(light: DirectionalLight): void {
    const authored = this.options.clipExtents;
    const first = authored[0] ?? 0;
    if (!(first > 0)) throw new Error("TN_VIRTUAL_SHADOW_INVALID clipExtents");
    let previous = first;
    for (const extent of authored) {
      if (!(extent > 0) || !Number.isFinite(extent) || !Number.isFinite(extent / previous))
        throw new Error("TN_VIRTUAL_SHADOW_INVALID clipExtents");
      previous = extent;
    }
    // Scalar mapSize uses the same resident-page budget as core's VirtualShadowNode.
    const pages = Math.ceil(this.options.mapSize / 128) ** 2;
    let ratio = DEFAULT_MAX_LEVEL_RATIO;
    let extents = clipLadder(authored, ratio).extents;
    while (extents.length > authored.length && extents.length * pages > 4096) {
      ratio *= 1.05;
      extents = clipLadder(authored, ratio).extents;
    }
    const delays = extents.map((extent) => BASE_INVALIDATION_DELAY * (extent / first));
    const data = new Float64Array([
      ...extents,
      ...delays,
      DEFAULT_MIN_CASTER_TEXELS,
      DEFAULT_STATIC_AFTER_FRAMES,
      DEFAULT_EXPENSIVE_REFRESH_SHARE,
    ]);
    if (
      light !== this.light ||
      !playerVirtualShadow(
        light.shadow.handle.id,
        this.options.mapSize,
        new Uint8Array(data.buffer),
      )
    )
      throw new Error("TN_NATIVE_SHADOW_NODE");
  }
}
interface ISummary {
  samples: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
}
export interface IFrameBudgetWindow {
  window: number;
  frames: number;
  fps: number;
  presented: ISummary;
  frame: ISummary;
  hitches: number;
  phases: {
    update: ISummary;
    render: ISummary;
    activeUpdate?: ISummary;
    activeRender?: ISummary;
    zeroStepUpdate?: ISummary;
    zeroStepRender?: ISummary;
  };
  substeps: ISummary;
  presentation?: {
    posted: number;
    completed: number;
    failed: number;
    missedCompletions: number;
    completedFps: number | null;
    completedIntervals?: ISummary;
  };
  passes?: {
    main: { draws: ISummary; triangles: ISummary };
    shadow?: { draws: ISummary; triangles: ISummary };
  };
  gpu?: ISummary;
  gpuMs?: number;
  gpuAgeFrames?: number;
  surface: { compiling: boolean };
  stages?: Record<string, ISummary>;
  renderSkips?: number;
  longTasks: { available: boolean; count: number };
  counters?: {
    gpuBytes?: ISummary;
    jsAllocBytes?: ISummary;
    hostCalls?: ISummary;
    bridgeCrossings?: ISummary;
  };
}
const nativeGpuSegments: number[][] = [];
class NativeBudget {
  readonly gpu: number[] = [];
  private resolved = -1;
  private compiles = 0;
  readonly update: number[] = [];
  readonly render: number[] = [];
  readonly activeUpdate: number[] = [];
  readonly activeRender: number[] = [];
  readonly zeroStepUpdate: number[] = [];
  readonly zeroStepRender: number[] = [];
  readonly completedIntervals: number[] = [];
  private lastCompleted = -1;
  private missedCompletions = 0;
  private windowPosted = 0;
  private windowCompleted = 0;
  private windowFailed = 0;
  private closedPosted = 0;
  private closedCompleted = 0;
  private closedFailed = 0;
  readonly substeps: number[] = [];
  readonly main: number[] = [];
  readonly triangles: number[] = [];
  readonly shadow: number[] = [];
  readonly shadowTriangles: number[] = [];
  observe(update: number, render: number, substeps: number) {
    // The same timestamp may be visible for several draws while the next readback resolves.
    const resolved = playerWorldCounter(4);
    if (resolved >= 0 && resolved !== this.resolved) {
      this.resolved = resolved;
      const ms = playerWorldCounter(5);
      if (Number.isFinite(ms) && ms > 0) {
        this.gpu.push(ms);
        const s0 = playerWorldCounter(8);
        if (Number.isFinite(s0) && s0 >= 0) {
          nativeGpuSegments.push([
            ms,
            s0,
            playerWorldCounter(9),
            playerWorldCounter(10),
            playerWorldCounter(11),
            playerWorldCounter(12),
            playerWorldCounter(13),
          ]);
          if (nativeGpuSegments.length > 4000) nativeGpuSegments.shift();
        }
      }
    }
    this.update.push(update);
    this.render.push(render);
    if (substeps > 0) {
      this.activeUpdate.push(update);
      this.activeRender.push(render);
    } else {
      this.zeroStepUpdate.push(update);
      this.zeroStepRender.push(render);
    }
    this.substeps.push(substeps);
    // C++ publishes only completed successful present calls; queued posts and failures stay distinct.
    const posted = playerWorldCounter(14);
    const completed = playerWorldCounter(15);
    const failed = playerWorldCounter(16);
    const interval = playerWorldCounter(18);
    if (Number.isFinite(completed)) {
      if (this.lastCompleted >= 0 && completed > this.lastCompleted) {
        const delta = completed - this.lastCompleted;
        if (Number.isFinite(interval) && interval > 0) this.completedIntervals.push(interval);
        else if (delta > 0) this.missedCompletions += delta;
        if (delta > 1 && Number.isFinite(interval) && interval > 0)
          this.missedCompletions += delta - 1;
      }
      this.lastCompleted = completed;
    }
    if (Number.isFinite(posted)) this.windowPosted = posted;
    if (Number.isFinite(failed)) this.windowFailed = failed;
    if (Number.isFinite(completed)) this.windowCompleted = completed;
    const draws = playerWorldCounter(0);
    if (draws > 0) {
      this.main.push(draws);
      this.triangles.push(playerWorldCounter(1));
    }
    const shadow = playerWorldCounter(2);
    if (shadow > 0) {
      this.shadow.push(shadow);
      this.shadowTriangles.push(playerWorldCounter(3));
    }
  }
  close(window: number, intervals: number[], frameMs: number[]): IFrameBudgetWindow {
    const summary = (xs: number[]): ISummary => {
      xs.sort((a, b) => a - b);
      const mean = Math.round((xs.reduce((a, b) => a + b, 0) * 100) / xs.length) / 100;
      const rank = (f: number) => Math.round(100 * (xs[Math.ceil(f * xs.length) - 1] ?? 0)) / 100;
      const result = { mean, samples: xs.length, p50: rank(0.5), p95: rank(0.95), p99: rank(0.99) };
      xs.length = 0;
      return result;
    };
    const frames = frameMs.length;
    const hitches = intervals.filter((t) => t >= 2000).length;
    const presented = summary(intervals);
    const gpu = this.gpu.length ? summary(this.gpu) : undefined;
    const age = playerWorldCounter(6);
    const compiles = playerWorldCounter(7);
    const compiling = compiles !== this.compiles;
    this.compiles = compiles;
    const phases: IFrameBudgetWindow["phases"] = {
      update: summary(this.update),
      render: summary(this.render),
    };
    if (this.activeUpdate.length) {
      phases.activeUpdate = summary(this.activeUpdate);
      phases.activeRender = summary(this.activeRender);
    }
    if (this.zeroStepUpdate.length) {
      phases.zeroStepUpdate = summary(this.zeroStepUpdate);
      phases.zeroStepRender = summary(this.zeroStepRender);
    }
    const completed = this.completedIntervals.length ? summary(this.completedIntervals) : undefined;
    const presentation = {
      posted: this.windowPosted - this.closedPosted,
      completed: this.windowCompleted - this.closedCompleted,
      failed: this.windowFailed - this.closedFailed,
      missedCompletions: this.missedCompletions,
      completedFps: completed?.mean ? Math.round(100000 / completed.mean) / 100 : null,
      completedIntervals: completed,
    };
    this.closedPosted = this.windowPosted;
    this.closedCompleted = this.windowCompleted;
    this.closedFailed = this.windowFailed;
    this.missedCompletions = 0;
    return {
      gpu,
      gpuMs: gpu?.mean,
      gpuAgeFrames: gpu && age >= 0 ? age : undefined,
      surface: { compiling },
      window,
      frames,
      hitches,
      presented,
      frame: summary(frameMs),
      fps: presented.mean ? Math.round(100000 / presented.mean) / 100 : 0,
      longTasks: { available: false, count: 0 },
      phases,
      presentation,
      substeps: summary(this.substeps),
      passes: this.main.length
        ? {
            main: { draws: summary(this.main), triangles: summary(this.triangles) },
            shadow: this.shadow.length
              ? { draws: summary(this.shadow), triangles: summary(this.shadowTriangles) }
              : undefined,
          }
        : undefined,
    };
  }
}
