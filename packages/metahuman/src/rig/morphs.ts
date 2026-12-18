import { gunzipSync, gzipSync } from "three/addons/libs/fflate.module.js";

/**
 * The 51 ARKit expression poses packed into the `ARK1` shape archive.
 *
 * Ported from Humanoit's `src/rig/morphs.js` (MIT, see THIRD_PARTY_NOTICES.md). The archive is a
 * 16-byte header followed by 51 little-endian float32 shape deltas, gzipped for storage. The
 * displacement filter drops sub-micrometre floating point noise so dormant regions stay exactly
 * zero for sparse glTF. `mouthClose` is deliberately absent: the rig that owns this archive has
 * no independent mouth-close pose.
 */

export const ARK1_TAG = 0x41524b31;
export const ARK1_VERSION = 1;
export const ARK1_RAW_CONTROL_COUNT = 263;
/** Welded head vertices, from Humanoit's head archive. */
export const ARK1_HEAD_VERTICES = 24049;
export const ARK1_TEETH_VERTICES = 4246;
export const ARK1_EYE_VERTICES = 770;
export const ARK1_LASH_VERTICES = 2144;
export const ARK1_LEFT_START = ARK1_HEAD_VERTICES + ARK1_TEETH_VERTICES;
export const ARK1_RIGHT_START = ARK1_LEFT_START + ARK1_EYE_VERTICES;
export const ARK1_LIDS_START = ARK1_RIGHT_START + ARK1_EYE_VERTICES;
export const ARK1_SHAPE_STRIDE = (ARK1_LIDS_START + ARK1_LASH_VERTICES) * 3;
export const ARK1_HEADER_BYTES = 16;

/** One ARKit pose and the faceboard control channel that drives it. */
export interface IArkPose {
  readonly name: string;
  readonly channels: Readonly<Record<string, number>>;
}

/** Preview pose evaluator, matching `head.previewPose(settings)` in Humanoit. */
export type ArkPreviewPose = (raw: Float32Array, target?: Float32Array) => Float32Array;

/** The piece of a MetaHuman head the shape fitter reads. */
export interface IArkShapeHead {
  readonly rawControls: readonly string[];
  previewPose(settings: unknown): ArkPreviewPose;
}

/** Progress callback: the current pose index and the total pose count. */
export type ArkProgress = (done: number, total: number) => void | Promise<void>;

/** One decoded `ARK1` shape: its ARKit pose name and per-vertex position delta. */
export interface IDecodedShape {
  readonly name: string;
  readonly delta: Float32Array;
}

const ARKIT_POSE_NAMES: readonly string[] = [
  "browDownLeft",
  "browDownRight",
  "browInnerUp",
  "browOuterUpLeft",
  "browOuterUpRight",
  "cheekPuff",
  "cheekSquintLeft",
  "cheekSquintRight",
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "eyeLookDownLeft",
  "eyeLookDownRight",
  "eyeLookInLeft",
  "eyeLookInRight",
  "eyeLookOutLeft",
  "eyeLookOutRight",
  "eyeLookUpLeft",
  "eyeLookUpRight",
  "eyeSquintLeft",
  "eyeSquintRight",
  "eyeWideLeft",
  "eyeWideRight",
  "jawForward",
  "jawLeft",
  "jawOpen",
  "jawRight",
  "mouthDimpleLeft",
  "mouthDimpleRight",
  "mouthFrownLeft",
  "mouthFrownRight",
  "mouthFunnel",
  "mouthLeft",
  "mouthLowerDownLeft",
  "mouthLowerDownRight",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthPucker",
  "mouthRight",
  "mouthRollLower",
  "mouthRollUpper",
  "mouthShrugLower",
  "mouthShrugUpper",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthUpperUpLeft",
  "mouthUpperUpRight",
  "noseSneerLeft",
  "noseSneerRight",
  "tongueOut",
];

/** The 51 ARKit poses, each driven by its own same-named raw control. */
export const poses: readonly IArkPose[] = ARKIT_POSE_NAMES.map((name) => ({
  name,
  channels: { [name]: 1 },
}));

const ARK1_BYTES = ARK1_HEADER_BYTES + 4 * ARK1_SHAPE_STRIDE * poses.length;

/**
 * Builds one 263-float raw-control vector from a sparse channel map.
 * @situation drive one ARKit expression pose from a named faceboard channel
 * @constraint every channel name must exist in `rawControls`; an unknown key throws rather than silently posing nothing
 * @example const raw = poseRaw(head.rawControls, { jawOpen: 1 });
 */
export function poseRaw(
  rawControls: readonly string[],
  channels: Readonly<Record<string, number>>,
  amount = 1,
): Float32Array {
  const raw = new Float32Array(ARK1_RAW_CONTROL_COUNT);
  for (const [key, value] of Object.entries(channels)) {
    const index = rawControls.indexOf(key);
    if (index < 0) throw new Error(`Missing mapped control ${key}`);
    raw[index] = Math.min(1, Math.max(0, amount * value));
  }
  return raw;
}

async function fitBuffer(
  head: IArkShapeHead,
  settings: unknown,
  progress?: ArkProgress,
): Promise<ArrayBuffer> {
  const pose = head.previewPose(settings);
  const neutral = pose(new Float32Array(ARK1_RAW_CONTROL_COUNT));
  if (neutral.length !== ARK1_SHAPE_STRIDE)
    throw new Error(
      `ARK1 shape stride mismatch: pose returned ${neutral.length} floats, expected ${ARK1_SHAPE_STRIDE}`,
    );
  const buffer = new ArrayBuffer(ARK1_BYTES);
  const view = new DataView(buffer);
  view.setUint32(0, ARK1_TAG);
  view.setUint32(4, ARK1_VERSION, true);
  view.setUint32(8, poses.length, true);
  view.setUint32(12, ARK1_SHAPE_STRIDE, true);
  for (const [i, entry] of poses.entries()) {
    const dst = new Float32Array(
      buffer,
      ARK1_HEADER_BYTES + 4 * i * ARK1_SHAPE_STRIDE,
      ARK1_SHAPE_STRIDE,
    );
    pose(poseRaw(head.rawControls, entry.channels), dst);
    let peak = 0;
    for (let j = 0; j < dst.length; j += 1) {
      const delta = (dst[j] ?? 0) - (neutral[j] ?? 0);
      // Lower than one micrometre. Suppress floating point FK noise so
      // dormant regions have exactly zero displacement in sparse glTF.
      const filtered = Math.abs(delta) < 1e-6 ? 0 : delta;
      dst[j] = filtered;
      peak = Math.max(peak, Math.abs(filtered));
    }
    if (!Number.isFinite(peak) || peak >= 0.4 || peak < 0.000001)
      throw new Error(`Unstable pose ${entry.name}`);
    if (progress !== undefined && i % 4 === 0) await progress(i + 1, poses.length);
  }
  return buffer;
}

/**
 * Fits all 51 ARKit expression deltas against the head and returns the gzipped `ARK1` archive.
 * @situation bake the 51-ARKit expression shape archive for a MetaHuman rig export
 * @constraint every fitted pose must have a finite peak between 1e-6 and 0.4 metres, or the bake throws
 * @example const bytes = await fittedShapes(head, settings, async (done, total) => report(done / total));
 */
export async function fittedShapes(
  head: IArkShapeHead,
  settings: unknown,
  progress?: ArkProgress,
): Promise<Uint8Array> {
  const buffer = await fitBuffer(head, settings, progress);
  return gzipSync(new Uint8Array(buffer), { level: 1, mtime: 0 });
}

function shapeViews(buffer: ArrayBufferLike, offset = 0): IDecodedShape[] {
  return poses.map(({ name }, i) => ({
    name,
    delta: new Float32Array(
      buffer,
      offset + ARK1_HEADER_BYTES + i * 4 * ARK1_SHAPE_STRIDE,
      ARK1_SHAPE_STRIDE,
    ),
  }));
}

/**
 * Fits the 51 ARKit expression deltas into uncompressed views for one-off export.
 * @situation export a game character with 51 blendshapes without writing the gzipped archive
 * @constraint the returned arrays are views into one shared buffer and must not be mutated
 * @example const shapes = await transientShapes(head, settings);
 */
export async function transientShapes(
  head: IArkShapeHead,
  settings: unknown,
  progress?: ArkProgress,
): Promise<readonly IDecodedShape[]> {
  return shapeViews(await fitBuffer(head, settings, progress));
}

/**
 * Decodes and validates a gzipped `ARK1` expression shape archive.
 * @situation load a baked 51-ARKit expression shape archive into a rig
 * @constraint an incompatible archive — wrong tag, version, pose count, stride, length or a delta past 0.4 m — throws naming the incompatible data
 * @example const shapes = decodeShapes(await readFile("expressions.ark.gz"));
 */
export function decodeShapes(data: Uint8Array | ArrayBuffer): readonly IDecodedShape[] {
  const packed = data instanceof Uint8Array ? data : new Uint8Array(data);
  const bad = (): never => {
    throw new Error("Incompatible expression shape data. Rebuild the local rig.");
  };
  if (packed.length < 32) bad();
  if (
    new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint32(
      packed.length - 4,
      true,
    ) !== ARK1_BYTES
  )
    bad();
  const bin = gunzipSync(packed, { out: new Uint8Array(ARK1_BYTES) });
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  if (
    bin.byteLength !== ARK1_BYTES ||
    view.getUint32(0) !== ARK1_TAG ||
    view.getUint32(4, true) !== ARK1_VERSION ||
    view.getUint32(8, true) !== poses.length ||
    view.getUint32(12, true) !== ARK1_SHAPE_STRIDE
  )
    bad();
  const shapes = shapeViews(bin.buffer, bin.byteOffset);
  for (const shape of shapes) {
    for (const value of shape.delta) if (!Number.isFinite(value) || Math.abs(value) >= 0.4) bad();
  }
  return shapes;
}
