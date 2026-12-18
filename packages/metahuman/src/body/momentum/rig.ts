import { MetaHumanAssetError } from "../../errors.js";
import { createNativeMomentumRig } from "../../native/mhr.js";
import type { IMomentumArchive } from "./archive.js";

/** Joint count of MHR v1.2.2: 127 joints, each a position, an xyzw quaternion and a scale. */
export const MOMENTUM_JOINTS = 127;
/** Identity shape count: 45 body/face identity coefficients. */
export const MOMENTUM_IDENTITY_SHAPES = 45;
/** Expression shape count: 72 facial expression components. */
export const MOMENTUM_EXPRESSION_SHAPES = 72;
/** Sparse MLP hidden width: 3,000 pose-corrective blendshapes. */
export const MOMENTUM_HIDDEN_UNITS = 3000;
/** Model parameters: 204 (pose 0-129, proportions and fingers 130-203). */
export const MOMENTUM_PARAMETERS = 204;

/** One evaluated skeleton: positions in cm, xyzw quaternions and world scales. */
export interface IMomentumRigState {
  readonly joints: Float64Array;
  readonly rotations: Float64Array;
  readonly scales: Float64Array;
}

/**
 * The MHR v1.2.2 evaluation core: sparse parameter transform, FK, local-rotation features,
 * sparse one-layer ReLU MLP, RLE `int16` pose-corrective blendshapes and 8-weight linear
 * blend skinning. Everything runs in centimetres to match MHR's own units.
 */
export interface IMomentumRig {
  readonly rest: IMomentumRigState;
  readonly posed: IMomentumRigState;
  /** Shape the bind mesh from 45 identity and 72 expression coefficients, with cache reuse. */
  blend(
    identity: ArrayLike<number>,
    expression: ArrayLike<number> | undefined,
    output: Float32Array,
  ): void;
  /** Run FK over one parameter vector; `correctives` also fills the MLP hidden activations. */
  state(
    params: Float32Array,
    rig: IMomentumRigState,
    correctives?: boolean,
    headScale?: number,
    poseEuler?: Float64Array | null,
  ): void;
  /** Run palette + 8-weight LBS over one bind-space shape, optionally applying correctives. */
  skin(
    state: IMomentumRigState,
    input: Float32Array,
    out: Float32Array,
    correctives?: boolean,
    override?: Float32Array | null,
  ): void;
}

function createState(): IMomentumRigState {
  return {
    joints: new Float64Array(MOMENTUM_JOINTS * 3),
    rotations: new Float64Array(MOMENTUM_JOINTS * 4),
    scales: new Float64Array(MOMENTUM_JOINTS),
  };
}

/** Normalized Hamilton product of two xyzw quaternions into `out[at..at+3]`. */
function mulQ(
  a: number,
  b: number,
  c: number,
  d: number,
  x: number,
  y: number,
  z: number,
  w: number,
  out: Float64Array,
  at: number,
): void {
  const s = d * x + a * w + b * z - c * y;
  const t = d * y - a * z + b * w + c * x;
  const u = d * z + a * y - b * x + c * w;
  const v = d * w - a * x - b * y - c * z;
  const norm = 1 / Math.sqrt(s * s + t * t + u * u + v * v);
  out[at] = s * norm;
  out[at + 1] = t * norm;
  out[at + 2] = u * norm;
  out[at + 3] = v * norm;
}

/**
 * Build the solver over one validated archive. Buffers are reused across calls, matching the
 * upstream Humanoit solver: read a frame before evaluating the next one.
 */
export function createMomentumRig(archive: IMomentumArchive): IMomentumRig {
  const native = createNativeMomentumRig(archive);
  if (native) return native;
  const { base, weights, jointIds, inverse, nnRow, nnCol, nnData, paramData, paramRow, paramCol } =
    archive;
  const { preRot, parents, offset } = archive;
  const matrix = new Float64Array(MOMENTUM_JOINTS * 12);
  const local = new Float64Array(MOMENTUM_JOINTS * 7);
  const features = new Float64Array((MOMENTUM_JOINTS - 2) * 6);
  const hidden = new Float64Array(MOMENTUM_HIDDEN_UNITS);
  const applyShapes = packed(archive, "shapes");
  const applyPose = packed(archive, "pose");
  const corrected = new Float32Array(base.length);
  const rest = createState();
  const posed = createState();
  const identityMesh = new Float32Array(base.length);
  const lastIdentity = new Float32Array(MOMENTUM_IDENTITY_SHAPES);
  identityMesh.set(base);

  function blend(
    identity: ArrayLike<number>,
    expression: ArrayLike<number> | undefined,
    output: Float32Array,
  ): void {
    // The 45 identity components are independent of movement and expression.
    let dirty = false;
    for (let i = 0; i < MOMENTUM_IDENTITY_SHAPES; i += 1) {
      if (lastIdentity[i] !== Math.fround(identity[i] as number)) {
        dirty = true;
        break;
      }
    }
    if (dirty) {
      lastIdentity.set(identity);
      identityMesh.set(base);
      applyShapes(lastIdentity, identityMesh);
    }
    output.set(identityMesh);
    if (expression) applyShapes(expression, output, MOMENTUM_IDENTITY_SHAPES);
  }

  function jointState(
    params: Float32Array,
    rig: IMomentumRigState,
    withFeatures: boolean,
    headScale: number,
    poseEuler: Float64Array | null,
  ): void {
    const { joints, rotations: r, scales } = rig;
    local.fill(0);
    for (let i = 0; i < paramData.length; i += 1) {
      const row = paramRow[i] as number;
      local[row] =
        (local[row] as number) +
        (paramData[i] as number) * (params[paramCol[i] as number] as number);
    }
    // Keep face, jaw, tongue and eyes attached throughout proportional edits.
    if (headScale !== 1) local[113 * 7 + 6] = (local[113 * 7 + 6] as number) + Math.log2(headScale);
    for (let j = 0; j < MOMENTUM_JOINTS; j += 1) {
      const i = j * 7;
      const k = j * 3;
      const q = j * 4;
      const parent = parents[j] as number;
      const x = (offset[k] as number) + (local[i] as number);
      const y = (offset[k + 1] as number) + (local[i + 1] as number);
      const z = (offset[k + 2] as number) + (local[i + 2] as number);
      if (poseEuler) {
        poseEuler[k] = local[i + 3] as number;
        poseEuler[k + 1] = local[i + 4] as number;
        poseEuler[k + 2] = local[i + 5] as number;
      }
      const ax = local[i + 3] as number;
      const ay = local[i + 4] as number;
      const az = local[i + 5] as number;
      const ar = Math.cos(ax * 0.5);
      const br = Math.sin(ax * 0.5);
      const ap = Math.cos(ay * 0.5);
      const bp = Math.sin(ay * 0.5);
      const aw = Math.cos(az * 0.5);
      const bw = Math.sin(az * 0.5);
      mulQ(
        preRot[q] as number,
        preRot[q + 1] as number,
        preRot[q + 2] as number,
        preRot[q + 3] as number,
        br * ap * aw - ar * bp * bw,
        ar * bp * aw + br * ap * bw,
        ar * ap * bw - br * bp * aw,
        ar * ap * aw + br * bp * bw,
        r,
        q,
      );
      const scale = 2 ** (local[i + 6] as number);
      if (parent < 0) {
        joints[k] = x;
        joints[k + 1] = y;
        joints[k + 2] = z;
        scales[j] = scale;
      } else {
        const q0 = parent * 4;
        const k0 = parent * 3;
        const a = r[q0] as number;
        const b = r[q0 + 1] as number;
        const c = r[q0 + 2] as number;
        const d = r[q0 + 3] as number;
        const s = scales[parent] as number;
        const e = b * z - c * y;
        const f = c * x - a * z;
        const g = a * y - b * x;
        joints[k] = (joints[k0] as number) + s * (x + 2 * (d * e + b * g - c * f));
        joints[k + 1] = (joints[k0 + 1] as number) + s * (y + 2 * (d * f + c * e - a * g));
        joints[k + 2] = (joints[k0 + 2] as number) + s * (z + 2 * (d * g + a * f - b * e));
        scales[j] = s * scale;
        mulQ(
          a,
          b,
          c,
          d,
          r[q] as number,
          r[q + 1] as number,
          r[q + 2] as number,
          r[q + 3] as number,
          r,
          q,
        );
      }
      // First two columns of Rz @ Ry @ Rx, centred at identity.
      if (withFeatures && j > 1) {
        const n = (j - 2) * 6;
        const cx = Math.cos(ax);
        const cy = Math.cos(ay);
        const cz = Math.cos(az);
        const sx = Math.sin(ax);
        const sy = Math.sin(ay);
        const sz = Math.sin(az);
        features[n] = cy * cz - 1;
        features[n + 1] = cy * sz;
        features[n + 2] = -sy;
        features[n + 3] = sx * sy * cz - cx * sz;
        features[n + 4] = cx * cz + sx * sy * sz - 1;
        features[n + 5] = sx * cy;
      }
    }
  }

  function state(
    params: Float32Array,
    rig: IMomentumRigState,
    correctives = false,
    headScale = 1,
    poseEuler: Float64Array | null = null,
  ): void {
    jointState(params, rig, correctives, headScale, poseEuler);
    if (correctives) {
      hidden.fill(0);
      for (let i = 0; i < nnData.length; i += 1) {
        const row = nnRow[i] as number;
        hidden[row] =
          (hidden[row] as number) +
          (features[nnCol[i] as number] as number) * (nnData[i] as number);
      }
      for (let i = 0; i < hidden.length; i += 1) if ((hidden[i] as number) < 0) hidden[i] = 0;
    }
  }

  function palette(rig: IMomentumRigState, inv: Float32Array): void {
    const { joints, rotations: r, scales } = rig;
    for (let j = 0; j < MOMENTUM_JOINTS; j += 1) {
      const i = j * 8;
      const k = j * 3;
      const q = j * 4;
      const m = j * 12;
      const x = inv[i] as number;
      const y = inv[i + 1] as number;
      const z = inv[i + 2] as number;
      const a = r[q] as number;
      const b = r[q + 1] as number;
      const c = r[q + 2] as number;
      const d = r[q + 3] as number;
      const e = b * z - c * y;
      const f = c * x - a * z;
      const g = a * y - b * x;
      const s = scales[j] as number;
      mulQ(
        a,
        b,
        c,
        d,
        inv[i + 3] as number,
        inv[i + 4] as number,
        inv[i + 5] as number,
        inv[i + 6] as number,
        matrix,
        m,
      );
      const u = matrix[m] as number;
      const v = matrix[m + 1] as number;
      const w = matrix[m + 2] as number;
      const h = matrix[m + 3] as number;
      const t = s * (inv[i + 7] as number);
      matrix[m] = (1 - 2 * (v * v + w * w)) * t;
      matrix[m + 1] = 2 * (u * v - w * h) * t;
      matrix[m + 2] = 2 * (u * w + v * h) * t;
      matrix[m + 3] = (joints[k] as number) + s * (x + 2 * (d * e + b * g - c * f));
      matrix[m + 4] = 2 * (u * v + w * h) * t;
      matrix[m + 5] = (1 - 2 * (u * u + w * w)) * t;
      matrix[m + 6] = 2 * (v * w - u * h) * t;
      matrix[m + 7] = (joints[k + 1] as number) + s * (y + 2 * (d * f + c * e - a * g));
      matrix[m + 8] = 2 * (u * w - v * h) * t;
      matrix[m + 9] = 2 * (v * w + u * h) * t;
      matrix[m + 10] = (1 - 2 * (u * u + v * v)) * t;
      matrix[m + 11] = (joints[k + 2] as number) + s * (z + 2 * (d * g + a * f - b * e));
    }
  }

  function skin(
    rig: IMomentumRigState,
    input: Float32Array,
    out: Float32Array,
    correctives = false,
    override: Float32Array | null = null,
  ): void {
    let source = input;
    if (correctives) {
      corrected.set(input);
      applyPose(hidden, corrected);
      source = corrected;
    }
    palette(rig, override ?? inverse);
    // Keep all up to eight original influences. Four-weight versions are
    // exported separately for renderers which implement only JOINTS_0.
    for (let v = 0, h = 0; v < source.length; v += 3, h += 8) {
      const x = source[v] as number;
      const y = source[v + 1] as number;
      const z = source[v + 2] as number;
      let X = 0;
      let Y = 0;
      let Z = 0;
      for (let i = h; i < h + 8; i += 1) {
        const w = weights[i] as number;
        if (w <= 1e-5) break;
        const m = (jointIds[i] as number) * 12;
        X +=
          w *
          ((matrix[m] as number) * x +
            (matrix[m + 1] as number) * y +
            (matrix[m + 2] as number) * z +
            (matrix[m + 3] as number));
        Y +=
          w *
          ((matrix[m + 4] as number) * x +
            (matrix[m + 5] as number) * y +
            (matrix[m + 6] as number) * z +
            (matrix[m + 7] as number));
        Z +=
          w *
          ((matrix[m + 8] as number) * x +
            (matrix[m + 9] as number) * y +
            (matrix[m + 10] as number) * z +
            (matrix[m + 11] as number));
      }
      out[v] = X;
      out[v + 1] = Y;
      out[v + 2] = Z;
    }
  }

  return { rest, posed, blend, state, skin };
}

/**
 * Expand one packed blendshape table into a coefficient-driven additive pass.
 * Contiguous `[start, end)` spans of output floats index the quantized data in order; a row's
 * scale turns its `int16` values back into centimetres.
 */
function packed(
  data: IMomentumArchive,
  key: "shapes" | "pose",
): (coefficients: ArrayLike<number>, out: Float32Array, from?: number) => void {
  const ranges = key === "shapes" ? data.shapesRanges : data.poseRanges;
  const offsets = key === "shapes" ? data.shapesOffsets : data.poseOffsets;
  const scales = key === "shapes" ? data.shapesScales : data.poseScales;
  const values = key === "shapes" ? data.shapesData : data.poseData;
  const start = new Uint32Array(scales.length);
  let p = 0;
  for (let j = 0; j < scales.length; j += 1) {
    start[j] = p;
    for (let i = offsets[j] as number; i < (offsets[j + 1] as number); i += 2)
      p += (ranges[i + 1] as number) - (ranges[i] as number);
  }
  if (p !== values.length)
    throw new MetaHumanAssetError(
      "TN_MH_FMR_RANGE",
      `${key} spans cover ${p} values, the data holds ${values.length}`,
    );
  return function apply(coefficients: ArrayLike<number>, out: Float32Array, from = 0): void {
    for (let row = 0; row < coefficients.length; row += 1) {
      const c = coefficients[row] as number;
      if (!c) continue;
      const j = row + from;
      const weight = c * (scales[j] as number);
      let at = start[j] as number;
      for (let i = offsets[j] as number; i < (offsets[j + 1] as number); i += 2) {
        const end = ranges[i + 1] as number;
        for (let q = ranges[i] as number; q < end; q += 1) {
          out[q] = (out[q] as number) + (values[at] as number) * weight;
          at += 1;
        }
      }
    }
  };
}
