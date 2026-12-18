import { captureFrame, packFrames } from "./cache.js";
import type { IDynamicsFrame, IDynamicsSurface } from "./engine.js";
import type { IDynamicsMesh } from "./refine.js";
export interface IMotionBakeOptions<T extends readonly unknown[]> {
  readonly start: number;
  readonly end: number;
  readonly sourceFps: number;
  readonly fps: number;
  readonly state: {
    readonly [K in keyof T]: {
      snapshot(): T[K];
      restore(state: T[K]): void;
    };
  };
}
/**
 * Sample a headless motion source at fixed output ticks and preserve its integration history.
 * @situation Bake contact and soft-tissue motion at an output rate different from the source clip.
 * @requires npm i @threenative/metahuman
 * @example const bytes = bakeMotion(mesh, pose, { start: 0, end: 1, fps: 60, sourceFps: 30, state: [dynamics, chest] });
 */
export function bakeMotion<T extends readonly unknown[]>(
  mesh: IDynamicsMesh,
  evaluate: (time: number) => IDynamicsFrame & Pick<IDynamicsSurface, "refinement">,
  { start, end, fps, sourceFps, state }: IMotionBakeOptions<T>,
) {
  const frames = Math.floor((end - start) * fps + 1e-6) + 1;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    ![fps, sourceFps].every((rate) => Number.isInteger(rate) && rate >= 1 && rate <= 240) ||
    frames < 2 ||
    frames > 5500 ||
    end * sourceFps > 100000
  )
    throw new RangeError("Invalid motion bake range");
  const save = () => state.map((solver) => solver.snapshot());
  const restore = (snapshot: ReturnType<typeof save>) =>
    state.forEach((solver, i) => solver.restore(snapshot[i]));
  const initial = save();
  const blocks: ReturnType<typeof captureFrame>[] = [];
  let tick = 0;
  let frame: ReturnType<typeof evaluate> | undefined;
  let jointCount: number | undefined;
  try {
    for (let i = 0; i < frames; i++) {
      const t = start + i / fps;
      while (tick <= t * sourceFps + 1e-6) frame = evaluate(tick++ / sourceFps);
      if (Math.abs(t * sourceFps - (tick - 1)) > 1e-6) {
        const snapshot = save();
        try {
          const sample = evaluate(t);
          jointCount ??= sample.joints.length / 3;
          blocks.push(captureFrame(sample, mesh, jointCount));
        } finally {
          restore(snapshot);
        }
      } else if (frame) {
        jointCount ??= frame.joints.length / 3;
        blocks.push(captureFrame(frame, mesh, jointCount));
      }
    }
    if (jointCount === undefined || !Number.isInteger(jointCount) || blocks.length !== frames) {
      throw new RangeError("Incomplete motion bake");
    }
    return packFrames(mesh, jointCount, blocks, fps);
  } finally {
    restore(initial);
  }
}
