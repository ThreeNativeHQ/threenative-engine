import { type IMomentumArchive, readMomentumArchive } from "./archive.js";
import { makeFairing } from "./creases.js";
import { makeForefoot } from "./forefoot.js";
import {
  type IMomentumBodyControl,
  MOMENTUM_CONTROLS,
  type MomentumBodyValues,
  configureMomentumParameters,
  normalizeMomentumValues,
} from "./parameters.js";
import { MOMENTUM_POSES, type MomentumPoseName } from "./poses.js";
import { type IMomentumRegions, makeLandmarks, makeRegions } from "./regions.js";
import type { IMomentumLandmarks } from "./regions.js";
import { type IMomentumRigState, createMomentumRig } from "./rig.js";
import { sculpt } from "./shape.js";

export type { IMomentumArchive, IMomentumArchiveSource } from "./archive.js";
export { MOMENTUM_CONTROLS, MOMENTUM_DEFAULTS } from "./parameters.js";
export type {
  IMomentumBodyControl,
  MomentumBodySliderId,
  MomentumBodyValues,
} from "./parameters.js";
export { MOMENTUM_POSES } from "./poses.js";
export type { MomentumPoseName } from "./poses.js";
export type {
  IMomentumLandmarks,
  IMomentumRegionMasks,
  IMomentumRegions,
  IMomentumSideLandmarks,
} from "./regions.js";
export { createMomentumRig, MOMENTUM_JOINTS } from "./rig.js";
export type { IMomentumRig, IMomentumRigState } from "./rig.js";

/** Options for one `evaluate` call on the Momentum body engine. */
export interface IMomentumBodyPoseOptions {
  /** Solve the 3,000 pose-corrective blendshapes through the ReLU MLP; true by default. */
  readonly correctives?: boolean;
  /** 72 facial expression blendshape weights, applied before sculpting. */
  readonly expressions?: ArrayLike<number>;
  /** Recompute welded normals for the frame; true by default. */
  readonly computeNormals?: boolean;
}

/**
 * One evaluated body frame. Buffers are reused across calls, so read or copy a frame before
 * evaluating the next one; positions and joints are metres, rotations are xyzw quaternions.
 */
export interface IMomentumBodyFrame {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly restPositions: Float32Array;
  readonly joints: Float32Array;
  readonly rotations: Float32Array;
  readonly poseEuler: Float64Array;
  readonly scales: Float32Array;
  readonly restJoints: Float32Array;
  readonly restRotations: Float32Array;
  readonly restScales: Float32Array;
  readonly identity: Float32Array;
  readonly parameters: Float32Array;
}

/**
 * The parametric body contract shared by Momentum and Epic bodies: an indexed mesh with an
 * ergonomic slider set and named poses, evaluated into a posed, grounded frame.
 */
export interface ICharacterBodyEngine {
  readonly vertexCount: number;
  readonly jointCount: number;
  readonly jointNames: readonly string[];
  readonly parameterNames: readonly string[];
  readonly controls: readonly IMomentumBodyControl[];
  readonly poses: readonly MomentumPoseName[];
  evaluate(
    values?: MomentumBodyValues,
    pose?: MomentumPoseName,
    options?: IMomentumBodyPoseOptions,
  ): IMomentumBodyFrame;
}

/** The Momentum Human Rig v1.2.2 body engine built from one decoded `FMR1` archive. */
export interface IMomentumBody extends ICharacterBodyEngine {
  readonly baseIndex: Uint32Array;
  readonly indices: Uint32Array;
  readonly uv: Float32Array;
  readonly anchor: Float32Array;
  readonly skinIndices: Uint16Array;
  readonly skinWeights: Float32Array;
  readonly regions: IMomentumRegions;
  readonly landmarks: IMomentumLandmarks;
  /** Evaluate identity, model parameters and expression weights directly, as MHR stores them. */
  evaluateRaw(
    identity?: ArrayLike<number>,
    parameters?: ArrayLike<number>,
    expressions?: ArrayLike<number>,
    correctives?: boolean,
  ): IMomentumBodyFrame;
}

/** Where `loadMomentumBody` gets its gzipped `FMR1` archive. */
export interface IMomentumBodyLoadOptions {
  readonly bytes?: Uint8Array | ArrayBuffer;
  readonly url?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
}

function expand(
  src: Float32Array,
  indices: Uint32Array,
  out: Float32Array,
  scale = 1,
  dy = 0,
): void {
  for (let j = 0, i = 0; j < indices.length; j += 1, i += 3) {
    const k = 3 * (indices[j] as number);
    out[i] = (src[k] as number) * scale;
    out[i + 1] = (src[k + 1] as number) * scale + dy;
    out[i + 2] = (src[k + 2] as number) * scale;
  }
}

/** Accumulate welded-area normals and normalize them; degenerate faces keep a zero normal. */
function computeWeldedNormals(
  vertices: Float32Array,
  triangles: Uint32Array,
  out: Float32Array,
): void {
  out.fill(0);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = (triangles[i] as number) * 3;
    const b = (triangles[i + 1] as number) * 3;
    const c = (triangles[i + 2] as number) * 3;
    const x = (vertices[b] as number) - (vertices[a] as number);
    const y = (vertices[b + 1] as number) - (vertices[a + 1] as number);
    const z = (vertices[b + 2] as number) - (vertices[a + 2] as number);
    const X = (vertices[c] as number) - (vertices[a] as number);
    const Y = (vertices[c + 1] as number) - (vertices[a + 1] as number);
    const Z = (vertices[c + 2] as number) - (vertices[a + 2] as number);
    const dx = y * Z - z * Y;
    const dy = z * X - x * Z;
    const dz = x * Y - y * X;
    out[a] = (out[a] as number) + dx;
    out[a + 1] = (out[a + 1] as number) + dy;
    out[a + 2] = (out[a + 2] as number) + dz;
    out[b] = (out[b] as number) + dx;
    out[b + 1] = (out[b + 1] as number) + dy;
    out[b + 2] = (out[b + 2] as number) + dz;
    out[c] = (out[c] as number) + dx;
    out[c + 1] = (out[c + 1] as number) + dy;
    out[c + 2] = (out[c + 2] as number) + dz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const k =
      1 /
      (Math.sqrt(
        (out[i] as number) ** 2 + (out[i + 1] as number) ** 2 + (out[i + 2] as number) ** 2,
      ) || 1);
    out[i] = (out[i] as number) * k;
    out[i + 1] = (out[i + 1] as number) * k;
    out[i + 2] = (out[i + 2] as number) * k;
  }
}

function bounds(v: Float32Array, crownOnly = false, base: Float32Array = v): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < v.length; i += 3) {
    const y = v[i] as number;
    if (y < min) min = y;
    if (y > max && (!crownOnly || (base[i] as number) > 155)) max = y;
  }
  return [min, max];
}

function resultBuffers(count: number): IMomentumBodyFrame {
  return {
    positions: new Float32Array(3 * count),
    normals: new Float32Array(3 * count),
    restPositions: new Float32Array(3 * count),
    joints: new Float32Array(127 * 3),
    rotations: new Float32Array(127 * 4),
    poseEuler: new Float64Array(127 * 3),
    scales: new Float32Array(127),
    restJoints: new Float32Array(127 * 3),
    restRotations: new Float32Array(127 * 4),
    restScales: new Float32Array(127),
    identity: new Float32Array(45),
    parameters: new Float32Array(204),
  };
}

function storeState(
  input: IMomentumRigState,
  joints: Float32Array,
  rotations: Float32Array,
  scales: Float32Array,
  scale: number,
  dy: number,
): void {
  for (let i = 0; i < 127 * 3; i += 1)
    joints[i] = (input.joints[i] as number) * scale + (i % 3 === 1 ? dy : 0);
  rotations.set(input.rotations);
  scales.set(input.scales);
}

function checkCoefficients(
  values: unknown,
  length: number,
  name: string,
  partial = false,
): asserts values is ArrayLike<number> {
  const list = values as { readonly length?: unknown } | null | undefined;
  if (
    (!Array.isArray(values) && !ArrayBuffer.isView(values)) ||
    !Number.isInteger(list?.length) ||
    (partial ? (list?.length as number) > length : list?.length !== length)
  )
    throw new RangeError(`Expected ${partial ? "up to " : ""}${length} ${name} coefficients`);
  const array = values as ArrayLike<number>;
  for (let i = 0; i < array.length; i += 1) {
    const value = array[i] as number;
    if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value)))
      throw new RangeError(`Invalid ${name} coefficient at index ${i}`);
  }
}

/**
 * Create the Momentum Human Rig v1.2.2 parametric body engine from a decoded `FMR1` archive:
 * height and 28 body sliders over 45 identity and 7 bone-length channels, seven balanced poses,
 * Catmull-Rom leg sculpting, 18-pass Laplacian crease fairing and watertight forefoot carving,
 * all evaluated by the exact sparse ReLU MLP + RLE blendshape solver.
 * @situation put an Apache-2.0 parametric human body in a game without an Unreal MetaHuman import or Epic EULA
 * @constraint the frame is grounded so the lowest sole vertex sits on y = 0 and scaled to the slider height; buffers are reused across calls, so read or copy a frame before the next evaluate
 * @constraint topology is never changed: sculpting, creases and forefoot carving move vertices only, keeping the welded surface manifold and every bone weight
 * @constraint every rejection raises MetaHumanAssetError with a stable TN_MH_FMR_* code; a non-finite or wrong-length coefficient raises RangeError
 * @override correctives: false solves the skeleton and skinning without the 3,000 pose-corrective blendshapes
 * @override computeNormals: false skips welded-normal accumulation for a faster frame
 * @override expressions: 72 facial expression weights layered on the shaped bind mesh before sculpting
 * @requires npm i @threenative/metahuman
 * @example const body = await loadMomentumBody({ url: "metahuman/momentum.fmr" });
 * const frame = body.evaluate({ height: 178, muscle: 25 }, "relaxed");
 * frame.positions; // metres, grounded, 73,639 welded vertices on full MHR
 */
export function createMomentumBody(archive: IMomentumArchive): IMomentumBody {
  const { indices, base, baseIndex, uv, jointNames, parameterNames } = archive;
  const vertexCount = baseIndex.length;
  const anchor = new Float32Array(vertexCount * 3);
  expand(base, baseIndex, anchor, 0.01);
  const weldedIndices = Uint32Array.from(indices, (i) => baseIndex[i] as number);
  const skinIndices = new Uint16Array(4 * vertexCount);
  const skinWeights = new Float32Array(4 * vertexCount);
  for (let i = 0; i < vertexCount; i += 1) {
    const j = 8 * (baseIndex[i] as number);
    let sum = 0;
    for (let q = 0; q < 4; q += 1) sum += archive.weights[j + q] as number;
    for (let q = 0; q < 4; q += 1) {
      skinIndices[i * 4 + q] = archive.jointIds[j + q] as number;
      skinWeights[i * 4 + q] = (archive.weights[j + q] as number) / sum;
    }
  }
  const { map, regions: regionMasks } = makeRegions(archive);
  const forefoot = makeForefoot(base);
  const regions: IMomentumRegions = {
    ...regionMasks,
    toeGrooves: Float32Array.from(baseIndex, (i) => forefoot.groove[i] as number),
    toenails: Float32Array.from(baseIndex, (i) => forefoot.nail[i] as number),
  };
  const landmarks = makeLandmarks(anchor);
  const sole: number[] = [];
  for (let i = 0; i < base.length; i += 3) if ((base[i + 1] as number) < 2) sole.push(i);
  const rig = createMomentumRig(archive);
  const { alignLips, fair } = makeFairing(archive, weldedIndices);
  const m = resultBuffers(vertexCount);
  const p = new Float32Array(204);
  const id = new Float32Array(45);
  const shape = new Float32Array(base.length);
  const rest = new Float32Array(base.length);
  const v = new Float32Array(base.length);
  const n = new Float32Array(base.length);
  let cache: string | null = null;
  let scale = 1;
  let floor = 0;

  const finish = (
    positions: Float32Array,
    rigState: IMomentumRigState,
    frameScale: number,
    dy: number,
    writeNormals: boolean,
  ): IMomentumBodyFrame => {
    expand(positions, baseIndex, m.positions, frameScale, dy);
    if (writeNormals) {
      computeWeldedNormals(positions, weldedIndices, n);
      expand(n, baseIndex, m.normals);
    }
    storeState(rigState, m.joints, m.rotations, m.scales, frameScale, dy);
    return m;
  };

  function evaluateRaw(
    identity: ArrayLike<number> = new Float32Array(45),
    parameters: ArrayLike<number> = new Float32Array(204),
    expressions?: ArrayLike<number>,
    correctives = true,
  ): IMomentumBodyFrame {
    checkCoefficients(identity, 45, "identity");
    checkCoefficients(parameters, 204, "model");
    if (expressions) checkCoefficients(expressions, 72, "face");
    cache = null;
    m.identity.set(identity);
    m.parameters.set(parameters);
    rig.blend(m.identity, expressions, shape);
    p.fill(0);
    p.set(m.parameters.subarray(130), 130);
    rig.state(p, rig.rest);
    rig.skin(rig.rest, shape, rest);
    expand(rest, baseIndex, m.restPositions, 0.01);
    storeState(rig.rest, m.restJoints, m.restRotations, m.restScales, 0.01, 0);
    rig.state(m.parameters, rig.posed, correctives);
    rig.skin(rig.posed, shape, v, correctives);
    return finish(v, rig.posed, 0.01, 0, true);
  }

  function evaluate(
    values?: MomentumBodyValues,
    pose: MomentumPoseName = "a",
    options: IMomentumBodyPoseOptions = {},
  ): IMomentumBodyFrame {
    const { correctives = true, expressions, computeNormals = true } = options;
    if (expressions) checkCoefficients(expressions, 72, "face");
    const u = normalizeMomentumValues(values);
    const headScale = 1 + 0.123 * u.headSize;
    const key = [
      Object.values(u).join(","),
      correctives,
      expressions ? Array.from(expressions).join(",") : "",
    ].join("|");
    if (cache !== key) {
      configureMomentumParameters(u, "a", p, id);
      m.identity.set(id);
      rig.blend(m.identity, expressions, shape);
      sculpt(shape, base, map, u);
      forefoot.refine(shape);
      alignLips(shape);
      rig.state(p, rig.rest, correctives, headScale);
      rig.skin(rig.rest, shape, rest, correctives);
      fair(rest, p);
      const box = bounds(rest, true, base);
      floor = box[0];
      scale = (u.height * 0.01) / (box[1] - floor);
      expand(rest, baseIndex, m.restPositions, scale, -floor * scale);
      storeState(rig.rest, m.restJoints, m.restRotations, m.restScales, scale, -floor * scale);
      cache = key;
    }
    if (pose === "a") {
      rig.state(p, rig.rest, false, headScale, m.poseEuler);
      m.parameters.set(p);
      return finish(rest, rig.rest, scale, -floor * scale, computeNormals);
    }
    configureMomentumParameters(u, pose, m.parameters, id);
    if (pose === "contrapposto" || pose === "reach") {
      // Solve the roll of the pelvis from the ankle centres of the shaped
      // skeleton. Preserve the foot orientation on each side of the body.
      const q = m.parameters;
      rig.state(q, rig.posed, false, headScale);
      const j = rig.posed.joints;
      const roll = Math.atan2(
        (j[20 * 3 + 1] as number) - (j[4 * 3 + 1] as number),
        (j[4 * 3] as number) - (j[20 * 3] as number),
      );
      q[5] = (q[5] as number) + roll;
      q[56] = (q[56] as number) - roll;
      q[65] = (q[65] as number) + roll;
      if (pose === "contrapposto") q[64] = (q[64] as number) - 0.016;
    }
    if (pose === "contrapposto" || pose === "reach") {
      // The ankle solve leaves a residual proportional to foot width, arch
      // and heel height. Use the actual support points for the final roll.
      rig.state(m.parameters, rig.posed, correctives, headScale);
      rig.skin(rig.posed, shape, v, correctives);
      let left = -1;
      let right = -1;
      for (const i of sole) {
        if ((base[i] as number) > 0) {
          if (left < 0 || (v[left + 1] as number) > (v[i + 1] as number)) left = i;
        } else if (right < 0 || (v[right + 1] as number) > (v[i + 1] as number)) right = i;
      }
      const angle = Math.atan2(
        (v[right + 1] as number) - (v[left + 1] as number),
        (v[left] as number) - (v[right] as number),
      );
      const roll = Math.abs(angle) > 0.00015 ? angle : 0;
      m.parameters[5] = (m.parameters[5] as number) + roll;
    }
    rig.state(m.parameters, rig.posed, correctives, headScale, m.poseEuler);
    rig.skin(rig.posed, shape, v, correctives);
    fair(v, m.parameters);
    const dy = -bounds(v)[0] * scale;
    return finish(v, rig.posed, scale, dy, computeNormals);
  }

  return {
    vertexCount,
    jointCount: 127,
    jointNames,
    parameterNames,
    controls: MOMENTUM_CONTROLS,
    poses: Object.keys(MOMENTUM_POSES) as MomentumPoseName[],
    baseIndex,
    indices,
    uv,
    anchor,
    skinIndices,
    skinWeights,
    regions,
    landmarks,
    evaluate,
    evaluateRaw,
  };
}

/**
 * Load a gzipped `FMR1` Momentum archive from bytes or a URL and build the parametric body
 * engine over it.
 * @situation boot the default Apache-2.0 human body in a browser or native game from a Cloudflare R2 `momentum.fmr`
 * @constraint decompresses and validates the archive before any mesh is built; a bad magic, truncated stream, malformed table or out-of-range bone or RLE span throws MetaHumanAssetError with a stable TN_MH_FMR_* code
 * @constraint no binary ships in git or npm; pass `bytes` for an offline fixture or `url` for the staged `mhr-v122-body` asset
 * @override url: fetch the archive over HTTP; omit it and pass `bytes` to decode an in-memory gzipped FMR1
 * @override onProgress: receives 0..1 as the fetch and decode advance
 * @requires npm i @threenative/metahuman
 * @example const body = await loadMomentumBody({ bytes: fixture, onProgress: (f) => console.log(f) });
 * const frame = body.evaluate({ height: 170, frame: 20 }, "contrapposto");
 */
export async function loadMomentumBody(
  options: IMomentumBodyLoadOptions = {},
): Promise<IMomentumBody> {
  const archive = await readMomentumArchive(options);
  const body = createMomentumBody(archive);
  options.onProgress?.(1);
  return body;
}
