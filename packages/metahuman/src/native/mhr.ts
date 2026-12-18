import type { IMomentumArchive } from "../body/momentum/archive.js";
import type { IMomentumRig, IMomentumRigState } from "../body/momentum/rig.js";

interface IMhrHost {
  readonly requiresZeroOffset: boolean;
  state(...args: [...ArrayBufferView[], number, boolean]): ArrayBuffer;
  blend(...args: ArrayBufferView[]): Float32Array;
  skin(...args: ArrayBufferView[]): Float32Array;
}

export function createNativeMomentumRig(archive: IMomentumArchive): IMomentumRig | undefined {
  const runtime = (
    globalThis as typeof globalThis & {
      readonly __THREENATIVE_NATIVE__?: { readonly metahuman?: { readonly mhr?: IMhrHost } };
    }
  ).__THREENATIVE_NATIVE__;
  if (runtime === undefined) return undefined;
  const host = runtime.metahuman?.mhr;
  if (
    typeof host?.state !== "function" ||
    typeof host.blend !== "function" ||
    typeof host.skin !== "function"
  ) {
    throw new Error("TN_NATIVE_MHR_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  }

  const { requiresZeroOffset } = host;
  // JavaScriptCore exposes the backing pointer without the view offset. V8
  // and QuickJS can read directly from the decompressed archive.
  function nativeView<T extends { readonly byteOffset: number; slice(): T }>(view: T): T {
    return requiresZeroOffset && view.byteOffset !== 0 ? view.slice() : view;
  }

  const stateTables = [
    archive.parents,
    archive.offset,
    archive.preRot,
    archive.paramRow,
    archive.paramCol,
    archive.paramData,
    archive.nnRow,
    archive.nnCol,
    archive.nnData,
  ].map((view) => nativeView(view));
  const shapes = [
    archive.shapesScales,
    archive.shapesOffsets,
    archive.shapesRanges,
    archive.shapesData,
  ].map((view) => nativeView(view));
  const pose = [archive.poseScales, archive.poseOffsets, archive.poseRanges, archive.poseData].map(
    (view) => nativeView(view),
  );
  const base = nativeView(archive.base);
  const inverse = nativeView(archive.inverse);
  const weights = nativeView(archive.weights);
  const jointIds = nativeView(archive.jointIds);
  const noExpression = new Float64Array();
  function createState(): IMomentumRigState {
    return {
      joints: new Float64Array(127 * 3),
      rotations: new Float64Array(127 * 4),
      scales: new Float64Array(127),
    };
  }
  const rest = createState();
  const posed = createState();
  let hidden = new Float64Array();

  return {
    rest,
    posed,
    blend(identity, expression, output) {
      output.set(
        host.blend(
          base,
          ...shapes,
          Float32Array.from(identity),
          expression ? Float64Array.from(expression) : noExpression,
        ),
      );
    },
    state(params, target, correctives = false, headScale = 1, poseEuler = null) {
      const result = new Float64Array(
        host.state(nativeView(params), ...stateTables, headScale, correctives),
      );
      target.joints.set(result.subarray(0, 381));
      target.rotations.set(result.subarray(381, 889));
      target.scales.set(result.subarray(889, 1016));
      poseEuler?.set(result.subarray(1016, 1397));
      if (correctives) hidden = result.slice(1397);
    },
    skin(state, input, output, correctives = false, override = null) {
      output.set(
        host.skin(
          nativeView(input),
          nativeView(state.joints),
          nativeView(state.rotations),
          nativeView(state.scales),
          override ? nativeView(override) : inverse,
          weights,
          jointIds,
          correctives ? hidden : noExpression,
          ...pose,
        ),
      );
    },
  };
}
