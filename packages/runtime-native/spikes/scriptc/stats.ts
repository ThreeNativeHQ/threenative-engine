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
  phases: { update: ISummary; render: ISummary };
  substeps: ISummary;
  passes?: {
    main: { draws: ISummary; triangles: ISummary };
    shadow: { draws: ISummary; triangles: ISummary };
  };
  gpu?: ISummary;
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
class NativeBudget {
  readonly update: number[] = [];
  readonly render: number[] = [];
  readonly substeps: number[] = [];
  readonly main: number[] = [];
  readonly triangles: number[] = [];
  readonly shadow: number[] = [];
  readonly shadowTriangles: number[] = [];
  observe(update: number, render: number, paused: boolean) {
    this.update.push(update);
    this.render.push(render);
    this.substeps.push(paused ? 0 : 1);
    const draws = playerWorldCounter(0);
    if (draws > 0) {
      this.main.push(draws);
      this.triangles.push(playerWorldCounter(1));
      this.shadow.push(playerWorldCounter(2));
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
    return {
      window,
      frames,
      hitches,
      presented,
      frame: summary(frameMs),
      fps: presented.mean ? Math.round(100000 / presented.mean) / 100 : 0,
      longTasks: { available: false, count: 0 },
      phases: { update: summary(this.update), render: summary(this.render) },
      substeps: summary(this.substeps),
      passes: this.main.length
        ? {
            main: { draws: summary(this.main), triangles: summary(this.triangles) },
            shadow: { draws: summary(this.shadow), triangles: summary(this.shadowTriangles) },
          }
        : undefined,
    };
  }
}
