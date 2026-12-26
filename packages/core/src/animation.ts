import {
  type AnimationAction,
  type AnimationClip,
  AnimationMixer,
  type AnimationMixerEventMap,
  type Box3,
  type BufferGeometry,
  type EventListener,
  LoopOnce,
  LoopRepeat,
  Matrix4,
  type Object3D,
  Vector3,
  type VectorKeyframeTrack,
} from "three";
import {
  type IAnimationTickResult,
  type IAnimationTickRig,
  animationTickExecutor,
  flushAnimationTicks,
  queueAnimationTick,
} from "./animation-batch.js";
import {
  type IAnimationPacketState,
  animationPacketField,
  animationPacketMethodsPristine,
  animationPacketReaders,
  animationPacketTime,
  animationPacketTimeReaders,
} from "./animation-packet-state.js";
import { clipTrackBindings } from "./clip-audit.js";
import { copyMatrixWorld, localTrs } from "./engine-hooks.js";
import {
  type IAnimationRateState,
  trackAnimationRate,
  untrackAnimationRate,
} from "./render-camera-cull.js";
import { type ISharedStride, RigPreparation, uniformYawScale } from "./rig-preparation.js";

export interface IAnimationPlayerOptions {
  readonly clips: readonly AnimationClip[];
  readonly root: Object3D;
  readonly requiredClips?: readonly string[] | Readonly<Record<string, string>>;
  /**
   * Shared preparation for clones of one source rig. Set by `SkeletalMesh3D`; a standalone
   * player leaves it undefined, keeps the per-instance binding audit and shares stride measures
   * with every other standalone player of the same clip object.
   */
  readonly preparation?: RigPreparation;
  /**
   * Match a travelling clip's playback rate to the ground the body actually covers.
   *
   * On by default, because a model whose feet do not agree with its motion is the single most
   * common thing wrong with a character in a game built here, and every game solves it the same
   * way. Set `false` to keep the authored rate; the measurement below stays live either way and
   * says that it was overridden. The convention re-times locomotion only: a `"once"` clip — a
   * death, a flinch — always plays at its authored rate.
   *
   * Left unset, a rig carried by a camera (first-person hands, a held weapon) keeps its authored
   * rate: the camera moves it, and a mouse turn sweeps its root metres a second, which read as
   * stride played the hands at the 3x ceiling. `stride.cameraCarried` reports it; `true` syncs anyway.
   */
  readonly strideSync?: boolean;
  /**
   * The object whose travel counts as ground covered. Defaults to `root`.
   *
   * Name the body a game moves when the rig is a child of it, which is the usual shape: the clip
   * writes the model's own root track, so measuring the same object the mixer writes would read
   * the clip's motion back as if it were the body's.
   */
  readonly strideRoot?: Object3D;
  /**
   * Evaluate by measured screen size by default; a positive integer names a frame interval.
   * A stride-synced walk at 32 px or more evaluates every frame.
   * Public mixer listeners/speed overrides stay full-rate; action speed interpolations do until settled.
   */
  readonly updateRate?: "auto" | number;
  /**
   * Let the skinned batch evaluate a held, distant rig's pose on the GPU from keyframes and time.
   * Off by default: each vertex re-evaluates the pose in the main and shadow passes, which cost
   * 2.7 / 10.3 / 13.8 ms of GPU time at 32 / 128 / 256 rigs on Intel gen-12lp (PRD-570). Held rigs
   * otherwise keep their last CPU pose until their next evaluation.
   */
  readonly gpuPose?: boolean;
}

export interface IAnimationUpdateRateReport {
  readonly rate: number;
  readonly overridden: boolean;
  readonly evaluated: boolean;
  /** Frames between CPU bone refreshes: `rate`, or longer while the GPU evaluates the pose. */
  readonly boneRate: number;
}

/**
 * What the feet are doing against what the body is doing.
 *
 * Reported whether or not the convention is applied: turning a convention off must not turn its
 * measurement off, or a game that opted out has no way to know what it cost.
 */
export interface IStrideReport {
  /** Metres of ground the current clip carries per clip-second, at rate 1. Zero if it travels none. */
  readonly clipGroundSpeed: number;
  /** Metres per second the root has actually covered, smoothed over the last update. */
  readonly groundSpeed: number;
  /** The playback rate those two imply, clamped to `limits`. */
  readonly rate: number;
  /** True when that rate is being applied to the action. */
  readonly synced: boolean;
  /** True when a rate was measured and deliberately not applied. */
  readonly overridden: boolean;
  /** True when a camera carries the rig, so an unset `strideSync` keeps the authored rate. */
  readonly cameraCarried: boolean;
  /**
   * True when the clip carries no root motion and its stride was read off the feet instead.
   *
   * `synced: false, overridden: false` is what an idle reports, so without this a game whose walk
   * cycle is silently going unmatched cannot tell itself apart from one with nothing to match. An
   * in-place clip that also yields no foot plant reports `inPlace: true` with a zero
   * `clipGroundSpeed`, which names the asset as the thing to fix.
   */
  readonly inPlace: boolean;
}

/**
 * The band a measured rate is held inside.
 *
 * A rig with one walk cycle cannot honestly represent a sprint or a crawl. Above the ceiling the
 * clip reads as a cartoon; at zero it freezes mid-stride while the body drifts, which is worse
 * than a slow cycle. Both ends are a property of the clip set, so both are the game's to move.
 */
/** Packet-state reads that reuse the last full validation of the action and mixer internals. */
const PACKET_REVALIDATE_READS = 256;
/**
 * While the GPU evaluates a rig's pose, the CPU bones refresh every this many scheduled
 * evaluations. The drawn pose stays exact every frame; only bone readers see the longer interval.
 */
const GPU_POSE_BONE_REFRESH = 4;
const STRIDE_RATE_MIN = 0.15;
const STRIDE_RATE_MAX = 3;
/** Below this the body is standing, and a measured rate would be noise. */
const STRIDE_SPEED_FLOOR = 1e-4;
/** A clip carrying less ground than this per second is not locomotion. */
const CLIP_GROUND_FLOOR = 1e-3;

/** True when `object` is a camera or sits under one: the camera moves it, not its own clip. */
function cameraCarried(object: Object3D): boolean {
  for (let node: Object3D | null = object; node !== null; node = node.parent) {
    if ((node as { isCamera?: boolean }).isCamera === true) return true;
  }
  return false;
}
/** Poses taken across one cycle when reading an in-place clip's stride off its feet. */
const PLANT_SAMPLES = 64;
/** A contact bone is one that reaches this near the lowest point the rig visits. */
const CONTACT_BAND = 0.15;
/** Of a contact bone's own vertical arc, the bottom slice counts as planted. */
const PLANT_BAND = 0.3;

/** What one clip's own locomotion measured out at, cached per clip name. */
interface IClipStride {
  /** Metres of ground the clip carries per clip-second at rate 1. */
  readonly groundSpeed: number;
  /** True when no root track travelled and the number came from the feet — or from nothing. */
  readonly inPlace: boolean;
}

/**
 * The ground a clip's root track carries, per clip-second, in the track's own units.
 *
 * **Net** displacement, not distance walked. Summing every step's magnitude is what made a
 * swinging thigh outscore a still root: a limb that ends the cycle where it began has covered no
 * ground however far it waved, while a travelling root ends the cycle somewhere else — that is
 * what root motion *is*. Measured in `sandbox/wildwood`: `ANIM_DeerStag_Walk` scored 0.1287 under
 * the old sum (from `STAG_-R-Thigh`) and scores 0 under this one, which is the truth.
 */
function clipRootMotionSpeed(clip: AnimationClip): number {
  let best = 0;
  for (const track of clip.tracks) {
    if (!track.name.endsWith(".position")) continue;
    const values = (track as VectorKeyframeTrack).values;
    if (values.length < 6) continue;
    const dx = (values[values.length - 3] ?? 0) - (values[0] ?? 0);
    const dz = (values[values.length - 1] ?? 0) - (values[2] ?? 0);
    best = Math.max(best, Math.hypot(dx, dz) / clip.duration);
  }
  return best;
}

/**
 * The box a mesh's contact point is read from, or undefined for the object's own origin.
 *
 * A procedural boot or sole has its origin wherever the author put the geometry, usually the
 * middle. On a leg that swings from the hip the origin sweeps a smaller circle than the sole does,
 * so reading it reports a stride shorter than the ground the sole covers, and the clip plays too
 * fast. A skinned mesh keeps its bind-pose box under a static matrix, so its bones carry the
 * motion and it stays on the origin path.
 */
function contactBox(object: Object3D): Box3 | undefined {
  const mesh = object as Object3D & { geometry?: BufferGeometry; isSkinnedMesh?: boolean };
  if (mesh.geometry === undefined || mesh.isSkinnedMesh === true) return undefined;
  if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox;
  if (box === null || box.isEmpty()) return undefined;
  const finite = [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];
  return finite.every(Number.isFinite) ? box : undefined;
}

/**
 * Where an object meets the floor: its lowest world-space geometry point, with the horizontal
 * position taken at the middle of the four lowest corners of its box (the sole, however it tilts).
 * An object without geometry is its origin.
 */
function contactPoint(elements: Float64Array, box: Box3 | undefined, target: Vector3): Vector3 {
  if (box === undefined)
    return target.set(elements[12] as number, elements[13] as number, elements[14] as number);
  // Plain arithmetic over one read of the matrix and the box, Vector3.applyMatrix4's own formula:
  // on the owned engine each vector call crosses into the engine, and 8 corners per mesh per sample
  // held Lantern Vale's first walk and first run for 43 ms each.
  const e0 = elements[0] as number;
  const e1 = elements[1] as number;
  const e2 = elements[2] as number;
  const e3 = elements[3] as number;
  const e4 = elements[4] as number;
  const e5 = elements[5] as number;
  const e6 = elements[6] as number;
  const e7 = elements[7] as number;
  const e8 = elements[8] as number;
  const e9 = elements[9] as number;
  const e10 = elements[10] as number;
  const e11 = elements[11] as number;
  const e12 = elements[12] as number;
  const e13 = elements[13] as number;
  const e14 = elements[14] as number;
  const e15 = elements[15] as number;
  const { x: minX, y: minY, z: minZ } = box.min;
  const { x: maxX, y: maxY, z: maxZ } = box.max;
  for (let index = 0; index < 8; index += 1) {
    const x = index & 1 ? maxX : minX;
    const y = index & 2 ? maxY : minY;
    const z = index & 4 ? maxZ : minZ;
    const w = 1 / (e3 * x + e7 * y + e11 * z + e15);
    cornerX[index] = (e0 * x + e4 * y + e8 * z + e12) * w;
    cornerY[index] = (e1 * x + e5 * y + e9 * z + e13) * w;
    cornerZ[index] = (e2 * x + e6 * y + e10 * z + e14) * w;
    // Insert by height as each corner lands: a stable sort of 8 without Array.sort's comparator calls,
    // which cost three quarters of this function on Lantern Vale's first walk.
    const height = cornerY[index] as number;
    let slot = index;
    while (slot > 0 && (cornerY[cornerOrder[slot - 1] as number] as number) > height) {
      cornerOrder[slot] = cornerOrder[slot - 1] as number;
      slot -= 1;
    }
    cornerOrder[slot] = index;
  }
  let x = 0;
  let z = 0;
  for (let index = 0; index < 4; index += 1) {
    const corner = cornerOrder[index] as number;
    x += cornerX[corner] as number;
    z += cornerZ[corner] as number;
  }
  return target.set(x / 4, cornerY[cornerOrder[0] as number] as number, z / 4);
}

/** An object's current world matrix into `target`, identity for none; the engine copies it out. */
function worldOf(object: Object3D | null, target: Float64Array): void {
  if (object === null) {
    target.set(IDENTITY);
    return;
  }
  // The frame's updateMatrixWorld already holds every bone; getWorldPosition re-walks ancestors.
  if (copyMatrixWorld(object, scratchMatrixWorld)) target.set(scratchMatrixWorld.elements);
  else target.set(object.matrixWorld.elements);
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Matrix4.compose from the object's position, quaternion and scale, three's own formula. */
function composeLocal(object: Object3D, te: Float64Array): void {
  const trs = localTrs(object);
  const px = trs !== undefined ? (trs[0] as number) : object.position.x;
  const py = trs !== undefined ? (trs[1] as number) : object.position.y;
  const pz = trs !== undefined ? (trs[2] as number) : object.position.z;
  const x = trs !== undefined ? (trs[3] as number) : object.quaternion.x;
  const y = trs !== undefined ? (trs[4] as number) : object.quaternion.y;
  const z = trs !== undefined ? (trs[5] as number) : object.quaternion.z;
  const w = trs !== undefined ? (trs[6] as number) : object.quaternion.w;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  const sx = trs !== undefined ? (trs[7] as number) : object.scale.x;
  const sy = trs !== undefined ? (trs[8] as number) : object.scale.y;
  const sz = trs !== undefined ? (trs[9] as number) : object.scale.z;
  te[0] = (1 - (yy + zz)) * sx;
  te[1] = (xy + wz) * sx;
  te[2] = (xz - wy) * sx;
  te[3] = 0;
  te[4] = (xy - wz) * sy;
  te[5] = (1 - (xx + zz)) * sy;
  te[6] = (yz + wx) * sy;
  te[7] = 0;
  te[8] = (xz + wy) * sz;
  te[9] = (yz - wx) * sz;
  te[10] = (1 - (xx + yy)) * sz;
  te[11] = 0;
  te[12] = px;
  te[13] = py;
  te[14] = pz;
  te[15] = 1;
}

/**
 * Matrix4.multiplyMatrices(a, b) into `te`, three's own formula. Indexed reads on purpose: this runs
 * on a clip's first play, before the JIT warms, where destructuring a Float64Array runs its
 * iterator at twice the cost.
 */
function multiplyInto(ae: Float64Array, be: Float64Array, te: Float64Array): void {
  const a11 = ae[0] as number;
  const a21 = ae[1] as number;
  const a31 = ae[2] as number;
  const a41 = ae[3] as number;
  const a12 = ae[4] as number;
  const a22 = ae[5] as number;
  const a32 = ae[6] as number;
  const a42 = ae[7] as number;
  const a13 = ae[8] as number;
  const a23 = ae[9] as number;
  const a33 = ae[10] as number;
  const a43 = ae[11] as number;
  const a14 = ae[12] as number;
  const a24 = ae[13] as number;
  const a34 = ae[14] as number;
  const a44 = ae[15] as number;
  const b11 = be[0] as number;
  const b21 = be[1] as number;
  const b31 = be[2] as number;
  const b41 = be[3] as number;
  const b12 = be[4] as number;
  const b22 = be[5] as number;
  const b32 = be[6] as number;
  const b42 = be[7] as number;
  const b13 = be[8] as number;
  const b23 = be[9] as number;
  const b33 = be[10] as number;
  const b43 = be[11] as number;
  const b14 = be[12] as number;
  const b24 = be[13] as number;
  const b34 = be[14] as number;
  const b44 = be[15] as number;
  te[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
  te[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
  te[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
  te[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
  te[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
  te[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
  te[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
  te[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
  te[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
  te[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
  te[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
  te[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
  te[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
  te[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
  te[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
  te[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
}

/**
 * The ground an in-place clip was authored for, read off the feet, in world metres per clip-second.
 *
 * A planted foot sweeps backward relative to the body at exactly the speed the body is meant to be
 * travelling — that is what "planted" means — so the stance phase of a cycle states the clip's
 * speed even though nothing in it translates. Contact bones are found by where they go rather than
 * by what they are called: whatever reaches the bottom of the rig's arc is a foot, in any rig and
 * any language. A mesh counts at its lowest geometry point, not its origin (`contactPoint`). The median over stance frames rejects the toe-off and heel-strike ends of the
 * sweep, and the median over feet rejects a limb that never plants.
 *
 * The rig is driven and then restored to the transforms it arrived with, once per clip.
 */
function tracksTargetRoot(root: Object3D, clip: AnimationClip): boolean {
  const rootName = root.name;
  const rootUuid = root.uuid;
  for (const track of clip.tracks) {
    const name = track.name;
    const dot = name.indexOf(".");
    const bracket = name.indexOf("[");
    let end = name.length;
    if (dot >= 0) end = dot;
    if (bracket >= 0 && bracket < end) end = bracket;
    const node = name.slice(0, end);
    const slash = node.lastIndexOf("/");
    const leaf = slash >= 0 ? node.slice(slash + 1) : node;
    if (node === "" || leaf === rootName || leaf === rootUuid) return true;
  }
  return false;
}

/** Stride measures of players built without a source rig's preparation. */
const standaloneStrides = new RigPreparation();

function footPlantSpeed(root: Object3D, clip: AnimationClip): number {
  const objects: Object3D[] = [];
  root.traverse((object) => objects.push(object));
  const boxes = objects.map(contactBox);

  // The root belongs to the game, which turns it with `rotation.y +=`. A quaternion restore
  // rewrites `rotation` as the equivalent Euler, so a yaw of PI comes back as (PI, 0, PI) and the
  // next increment turns the figure the mirrored way. Bones keep the exact quaternion: a round trip
  // through Euler would lose precision on every joint.
  const rootRotation = tracksTargetRoot(root, clip) ? root.rotation.clone() : null;

  const mixer = new AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.play();
  const paths = objects.map(() => [] as { x: number; y: number; z: number }[]);
  const step = clip.duration / PLANT_SAMPLES;
  // The mixer animates only the rig, so its ancestors need one refresh, not one per sample.
  root.parent?.updateWorldMatrix(true, false);
  // A rig that updates its own matrices gets its world matrices here, with three's own compose and
  // multiply over plain arrays: on the owned engine a world read is one crossing and a matrix read
  // sixteen proxied ones, per node per sample, and those held Lantern Vale's first walk 13 ms on a
  // desktop. A node with a hand-set matrix keeps the engine's world read.
  const composed = objects.every(
    (object) => object.matrixAutoUpdate !== false && object.matrixWorldAutoUpdate !== false,
  );
  const worlds = objects.map(() => new Float64Array(16));
  const local = new Float64Array(16);
  const rootParentWorld = new Float64Array(16);
  const parentOf = new Map(objects.map((object, index) => [object, index]));
  const parents = objects.map((object) =>
    object === root ? -1 : (parentOf.get(object.parent as Object3D) ?? -1),
  );
  if (composed) worldOf(root.parent, rootParentWorld);
  try {
    for (let frame = 0; frame <= PLANT_SAMPLES; frame += 1) {
      mixer.setTime(frame * step);
      if (!composed) root.updateMatrixWorld(true);
      for (let index = 0; index < objects.length; index += 1) {
        const object = objects[index] as Object3D;
        const world = worlds[index] as Float64Array;
        if (composed) {
          composeLocal(object, local);
          const parent = parents[index] as number;
          multiplyInto(
            parent < 0 ? rootParentWorld : (worlds[parent] as Float64Array),
            local,
            world,
          );
        } else worldOf(object, world);
        contactPoint(world, boxes[index], scratchWorld);
        (paths[index] as { x: number; y: number; z: number }[]).push({
          x: scratchWorld.x,
          y: scratchWorld.y,
          z: scratchWorld.z,
        });
      }
    }
  } finally {
    // Stopping restores every animated binding saved by this isolated mixer when it played.
    action.stop();
    mixer.uncacheClip(clip);
    if (rootRotation !== null) root.rotation.copy(rootRotation);
    root.updateMatrixWorld(true);
  }

  const rootPath = paths[0];
  if (rootPath === undefined) return 0;
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (const path of paths)
    for (const point of path) {
      lowest = Math.min(lowest, point.y);
      highest = Math.max(highest, point.y);
    }
  const height = highest - lowest;
  if (!(height > 0)) return 0;

  const speeds: number[] = [];
  for (const path of paths) {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (const point of path) {
      low = Math.min(low, point.y);
      high = Math.max(high, point.y);
    }
    // A contact bone visits the floor and lifts off it again. One that never descends is not a
    // foot, and one that never rises is a stationary prop rather than a cycling limb.
    if (low > lowest + height * CONTACT_BAND) continue;
    const arc = high - low;
    if (!(arc > height * CLIP_GROUND_FLOOR)) continue;
    const planted = low + arc * PLANT_BAND;
    const rates: number[] = [];
    for (let frame = 1; frame < path.length; frame += 1) {
      const previous = path[frame - 1] as { x: number; y: number; z: number };
      const current = path[frame] as { x: number; y: number; z: number };
      if (current.y > planted || previous.y > planted) continue;
      const anchor = rootPath[frame] as { x: number; y: number; z: number };
      const before = rootPath[frame - 1] as { x: number; y: number; z: number };
      const dx = current.x - anchor.x - (previous.x - before.x);
      const dz = current.z - anchor.z - (previous.z - before.z);
      rates.push(Math.hypot(dx, dz) / step);
    }
    if (rates.length < 4) continue;
    rates.sort((first, second) => first - second);
    speeds.push(rates[Math.floor(rates.length / 2)] as number);
  }
  if (speeds.length === 0) return 0;
  speeds.sort((first, second) => first - second);
  return speeds[Math.floor(speeds.length / 2)] as number;
}

export interface IAnimationPlayOptions {
  readonly fade?: number;
  /**
   * `"loop"` (default) repeats; `"once"` plays through and holds the last frame. A `"once"` clip
   * also keeps its authored rate — stride sync re-times locomotion, not events.
   */
  readonly mode?: "loop" | "once";
  /**
   * The playback rate of this play of a `"once"` clip, like Godot's `play(name, blend, speed)`.
   * `1` (the default) is the authored rate; the next play without it returns to `1`. A looping clip
   * keeps its stride-synced rate and ignores it.
   */
  readonly speed?: number;
}

type AnimationMode = "loop" | "once";
let nextAnimationOffset = 0;
const ANIMATION_RATE_STATE_KEY = "threenative.animationRateState";

type LoopListener = EventListener<AnimationMixerEventMap["loop"], "loop", LoopAwareAnimationMixer>;
type FinishedListener = EventListener<
  AnimationMixerEventMap["finished"],
  "finished",
  LoopAwareAnimationMixer
>;
type BeforeFirstLoopListener = (duringUpdate: boolean) => void;

class LoopAwareAnimationMixer extends AnimationMixer<AnimationMixerEventMap> {
  readonly #loopListeners = new Set<LoopListener>();
  readonly #finishedListeners = new Set<FinishedListener>();
  readonly #beforeFirstLoopListener: BeforeFirstLoopListener;
  #updateDepth = 0;

  constructor(
    root: Object3D,
    beforeFirstLoopListener: BeforeFirstLoopListener,
    internalFinishedListener: FinishedListener,
  ) {
    super(root);
    this.#beforeFirstLoopListener = beforeFirstLoopListener;
    super.addEventListener("finished", internalFinishedListener);
  }

  get hasPublicListeners(): boolean {
    return this.#loopListeners.size > 0 || this.#finishedListeners.size > 0;
  }

  override addEventListener(type: "loop", listener: LoopListener): void;
  override addEventListener(type: "finished", listener: FinishedListener): void;
  override addEventListener(
    type: "loop" | "finished",
    listener: LoopListener | FinishedListener,
  ): void {
    if (type === "loop") {
      const loopListener = listener as LoopListener;
      if (!this.hasEventListener(type, loopListener)) {
        if (!this.hasPublicListeners) {
          const duringUpdate = this.#updateDepth > 0;
          this.#beforeFirstLoopListener(duringUpdate);
        }
        this.#loopListeners.add(loopListener);
      }
      super.addEventListener(type, loopListener);
      return;
    }
    const finishedListener = listener as FinishedListener;
    if (!this.hasEventListener(type, finishedListener)) {
      if (!this.hasPublicListeners) this.#beforeFirstLoopListener(this.#updateDepth > 0);
      this.#finishedListeners.add(finishedListener);
    }
    super.addEventListener(type, finishedListener);
  }

  override removeEventListener(type: "loop", listener: LoopListener): void;
  override removeEventListener(type: "finished", listener: FinishedListener): void;
  override removeEventListener(
    type: "loop" | "finished",
    listener: LoopListener | FinishedListener,
  ): void {
    if (type === "loop") {
      const loopListener = listener as LoopListener;
      const wasRegistered = this.hasEventListener(type, loopListener);
      super.removeEventListener(type, loopListener);
      if (wasRegistered) this.#loopListeners.delete(loopListener);
      return;
    }
    const finishedListener = listener as FinishedListener;
    super.removeEventListener(type, finishedListener);
    this.#finishedListeners.delete(finishedListener);
  }

  override update(deltaTime: number): AnimationMixer {
    this.#updateDepth += 1;
    try {
      return super.update(deltaTime);
    } finally {
      this.#updateDepth -= 1;
    }
  }
}

/**
 * `run` on `target` while the game still has it. The engine's mixer keeps the rig and its actions, so a closure on
 * one of them that named the player would keep the player, its mixer and so the rig for good.
 */
function weakly<T extends object, R>(target: T, run: (target: T) => R): () => R | undefined {
  const ref = new WeakRef(target);
  return () => {
    const live = ref.deref();
    return live && run(live);
  };
}

export class AnimationPlayer {
  // Static: a closure made beside one that uses `this` shares its scope, and with it the player.
  static readonly #readPacket = (player: AnimationPlayer) => player.#readPacketState();
  static readonly #readPacketTime = (player: AnimationPlayer) => player.#trustedPacketTime();
  static readonly #syncBones = (player: AnimationPlayer) => player.#flushPending();
  readonly #packetReader = weakly(this, AnimationPlayer.#readPacket);
  readonly #packetTimeReader = weakly(this, AnimationPlayer.#readPacketTime);
  /** The action and clip the last full packet validation accepted, reused for a bounded number of reads. */
  #packetTrust: { action: AnimationAction; clip: AnimationClip; left: number } | undefined;
  readonly mixer: AnimationMixer;
  readonly root: Object3D;
  readonly #rateState: IAnimationRateState = {
    rate: 1,
    effectiveRate: 1,
    frame: 0,
    source: undefined,
    evaluated: true,
    evaluation: 0,
    syncBones: weakly(this, AnimationPlayer.#syncBones),
  };
  readonly #staggerOffset = nextAnimationOffset++;
  #updateRate: "auto" | number = "auto";
  #updateFrame = 0;
  #skippedFrames = 0;
  #pendingDt = 0;
  readonly #pendingActionTimes = new Map<AnimationAction, number>();
  readonly #evaluationScales = new Map<AnimationAction, number>();
  readonly #evaluationPaused = new Set<AnimationAction>();
  readonly #timeScaleInterpolations = new Set<AnimationAction>();
  #evaluating = false;
  #evaluated = false;
  #actions = new Map<string, AnimationAction>();
  #current: string | undefined;
  #mode: AnimationMode = "loop";
  #advancedFrames = 0;
  #finished = false;
  #posed = false;
  #fadeOut: { action: AnimationAction; from: number }[] = [];
  #fadeElapsed = 0;
  #fadeDuration = 0;
  #fadeInFrom = 0;
  #clips = new Map<string, AnimationClip>();
  #clipGroundSpeed = new Map<string, IClipStride>();
  /** Weights `playWeighted` is heading towards. Undefined whenever single-clip `play` owns the rig. */
  #blendTargets: Map<string, number> | undefined;
  #blendDuration = 0;
  #blendElapsed = 0;
  #blendStarts = new Map<string, number>();
  #preparation: RigPreparation | undefined;
  #strideSync: boolean | undefined;
  #strideRoot: Object3D;
  #cameraCarried = false;
  #lastRootPosition = new Vector3();
  #hasLastRootPosition = false;
  /**
   * The clip whose last stride measurement could not change any time scale: it is not locomotion,
   * or the game declined stride sync. While it is still playing, a held tick only banks its `dt`
   * and the next evaluation measures the whole interval, so a held rig pays no world-matrix walk.
   */
  #strideReportOnlyFor: string | undefined;
  /**
   * PRD-828: the tick this player handed to the engine's batch, and what the JS loop was in the middle
   * of when it did. The batch is a whole frame's rigs in one crossing, so each field is one rig's worth.
   */
  #batchQueued = false;
  #batchName: string | undefined;
  #batchStep = false;
  #batchStrideSync = true;
  #batchLocomotion = false;
  /** The player ran ticks the engine did not since its last batched one: its banked advance is spent. */
  #batchReset = true;
  /** The queued tick measured the ground: a hand-back tick never does, and its status is not a reading. */
  #batchMeasured = false;
  /**
   * The engine holds held-tick time for this rig that JS has not handed back or spent. It cannot be
   * spent twice — `#evaluate` sets `#batchReset`, so the engine drops any bank a JS advance has already
   * covered — but dropping it loses the interval, so it is handed back instead.
   */
  #engineBank = false;
  /** Seconds the engine has not measured the body over: its last position is that much out of date. */
  #batchGapDt = 0;
  /** Seconds the JS loop has not measured the body over: its last position is that much out of date. */
  #jsGapDt = 0;
  // The last update's numbers, kept as scalars so a frame that never reads `.stride` builds no
  // report. A read materializes a fresh snapshot, so a retained report never changes under it.
  #strideGroundSpeed = 0;
  #strideRate = 1;
  #strideSynced = false;
  #strideOverridden = false;
  #strideInPlace = false;
  readonly #onFinished = ({ action }: { action: AnimationAction }) => {
    if (action === this.#actions.get(this.#current ?? "")) this.#finished = true;
  };

  constructor(options: IAnimationPlayerOptions) {
    const owner = new.target.name || "AnimationPlayer";
    this.root = options.root;
    this.updateRate = options.updateRate ?? "auto";
    this.#rateState.gpuPoseEnabled = options.gpuPose === true;
    this.mixer = new LoopAwareAnimationMixer(
      options.root,
      (duringUpdate) => {
        if (!duringUpdate) this.#flushPending();
      },
      this.#onFinished,
    );
    this.#preparation = options.preparation;
    this.#strideSync = options.strideSync;
    this.#strideRoot = options.strideRoot ?? options.root;
    for (const clip of options.clips) {
      if (this.#actions.has(clip.name))
        // Two clip sources on one rig is the normal way to assemble a character's vocabulary, and
        // stock libraries all ship a bind pose under the same name. Failing closed is right — a
        // silently dropped clip is a pose bug nobody thinks to look for — but the message says
        // what to do about it, because every game that loads two `.glb` files hits this.
        throw new Error(
          `Duplicate animation clip '${clip.name}'. Two clip sources define it; keep one per name before constructing the player.`,
        );
      const action = this.mixer.clipAction(clip);
      if (action === null)
        throw new Error(`Animation clip '${clip.name}' could not create an action.`);
      AnimationPlayer.#observeTimeScaleInterpolation(new WeakRef(this), action);
      this.#actions.set(clip.name, action);
      this.#clips.set(clip.name, clip);
    }
    for (const name of requiredClipNames(options.requiredClips)) {
      const clip = this.#clips.get(name);
      if (clip === undefined)
        throw new Error(
          `${owner}: missing required clip '${name}'. Available clips: ${options.clips.map((item) => `'${item.name}'`).join(", ") || "(none)"}.`,
        );
      let bound = this.#preparation?.boundCount(options.root, clip);
      if (bound === undefined) {
        bound = clipTrackBindings(options.root, clip).bound;
        this.#preparation?.rememberBound(options.root, clip, bound);
      }
      if (bound === 0)
        throw new Error(
          `${owner}: clip '${name}' binds 0 tracks to '${options.root.name || options.root.type}'.`,
        );
    }
    animationPacketReaders.set(this.root, this.#packetReader);
    animationPacketTimeReaders.set(this.root, this.#packetTimeReader);
    trackAnimationRate(this.root, this.#rateState);
    this.root.userData[ANIMATION_RATE_STATE_KEY] = this.#rateState;
  }

  get updateRate(): "auto" | number {
    return this.#updateRate;
  }

  set updateRate(value: "auto" | number) {
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value) || value < 1)
        throw new Error("AnimationPlayer.updateRate requires 'auto' or a positive safe integer.");
    } else if (value !== "auto") {
      throw new Error("AnimationPlayer.updateRate requires 'auto' or a positive safe integer.");
    }
    this.#updateRate = value;
  }

  get updateRateReport(): IAnimationUpdateRateReport {
    const rate = this.#effectiveUpdateRate();
    return {
      rate,
      overridden: this.#updateRate !== "auto",
      evaluated: this.#evaluated,
      boneRate: this.#boneRate(rate),
    };
  }

  /** An explicit `updateRate` keeps the CPU pose on that interval; auto lets the GPU pose stretch it. */
  #boneRate(rate: number): number {
    return this.#updateRate === "auto" && rate > 1 && this.#rateState.gpuPose === true
      ? rate * GPU_POSE_BONE_REFRESH
      : rate;
  }

  #effectiveUpdateRate(mixerScale = this.mixer.timeScale): number {
    // Public mixer speed overrides and observed events retain ordinary Three.js tick semantics.
    if (mixerScale !== 1) return 1;
    // Event deadlines and changing blend weights remain exactly on the gameplay tick.
    if (
      this.#mode === "once" ||
      this.#fadeOut.length > 0 ||
      this.#blendElapsed < this.#blendDuration
    )
      return 1;
    if (this.mixer instanceof LoopAwareAnimationMixer && this.mixer.hasPublicListeners) return 1;
    if (this.#timeScaleInterpolations.size > 0) return 1;
    if (this.#updateRate !== "auto") return this.#updateRate;
    const state = this.#rateState;
    if (state.source === undefined) return 1;
    // A held pose rides on a moving body, so a stride-synced walk in the 32-128 px band evaluates
    // every frame, or its planted foot slides by the body's travel; smaller rigs keep the band rate.
    return state.frame === state.source.animationFrame
      ? state.rate === 2 && this.#strideSynced && this.#strideGroundSpeed >= STRIDE_SPEED_FLOOR
        ? 1
        : state.rate
      : 8;
  }

  static #observeTimeScaleInterpolation(
    ref: WeakRef<AnimationPlayer>,
    action: AnimationAction,
  ): void {
    const warp = action.warp.bind(action);
    const stopWarping = action.stopWarping.bind(action);
    const crossFadeFrom = action.crossFadeFrom.bind(action);
    const flush = () => {
      const player = ref.deref();
      if (player && !player.#evaluating) player.#flushPending();
      return player ? player.#timeScaleInterpolations : undefined;
    };
    action.warp = (startTimeScale, endTimeScale, duration) => {
      flush()?.add(action);
      return warp(startTimeScale, endTimeScale, duration);
    };
    action.crossFadeFrom = (fadeOutAction, duration, warp) => {
      flush();
      return crossFadeFrom(fadeOutAction, duration, warp);
    };
    action.stopWarping = () => {
      const result = stopWarping();
      const player = ref.deref();
      if (player) player.#timeScaleInterpolations.delete(action);
      return result;
    };
  }

  get current(): string | undefined {
    return this.#current;
  }

  get advancedFrames(): number {
    this.#settle();
    return this.#advancedFrames;
  }

  /** True when a `"once"` clip has reached its end and is holding. */
  get finished(): boolean {
    this.#settle();
    return this.#finished;
  }

  /**
   * Runs a tick this player queued and the frame loop has not reached yet, so a reader never sees the
   * pose, the stride or the counters from before the last `update`.
   */
  #settle(): void {
    if (this.#batchQueued) flushAnimationTicks();
  }

  /**
   * What the feet are doing against what the body is doing, as of the last `update`.
   *
   * Live whether or not the convention is applied. A game that set `strideSync: false` reads
   * `overridden: true` here next to the rate it declined, which is the only way an override can
   * be honest about what it turned off.
   */
  get stride(): IStrideReport {
    this.#settle();
    const name = this.#current;
    const measured = name === undefined ? undefined : this.#measureOf(name);
    // A fresh snapshot each read: what the last update stored, with the clip's own ground speed
    // derived so it is answerable the moment it is played, before any frame has advanced.
    return {
      clipGroundSpeed: measured?.groundSpeed ?? 0,
      groundSpeed: this.#strideGroundSpeed,
      inPlace: measured?.inPlace ?? this.#strideInPlace,
      cameraCarried: this.#cameraCarried,
      overridden: this.#strideOverridden,
      rate: this.#strideRate,
      synced: this.#strideSynced,
    };
  }

  /** The clip behind a name, for a game that wants the action or the raw `AnimationClip`. */
  clip(name: string): AnimationClip {
    const clip = this.#clips.get(name);
    if (clip === undefined) throw new Error(`Unknown animation clip '${name}'.`);
    return clip;
  }

  /**
   * How much ground a clip carries per clip-second, in the world's metres.
   *
   * Horizontal only: a jump's vertical arc is not stride. Measured once per clip and cached,
   * because it is a property of the asset and cannot change between frames.
   *
   * Root motion first, feet second. Most game locomotion is authored **in place** — every ActorX
   * and Unreal export, every Mixamo "in place" clip, every stock animal pack — and a convention
   * that only works on the travelling minority is a convention that does not work.
   */
  #measureOf(name: string): IClipStride {
    const cached = this.#clipGroundSpeed.get(name);
    if (cached !== undefined) return cached;
    const clip = this.#clips.get(name);
    let measured: IClipStride = { groundSpeed: 0, inPlace: true };
    if (clip !== undefined && clip.duration > 0) {
      const shared = this.#sharedStride(clip);
      if (shared !== undefined) {
        measured = {
          groundSpeed: shared.groundSpeed * this.#trackScale(),
          inPlace: shared.inPlace,
        };
      } else {
        const rootMotion = clipRootMotionSpeed(clip);
        measured =
          rootMotion >= CLIP_GROUND_FLOOR
            ? { groundSpeed: rootMotion * this.#trackScale(), inPlace: false }
            : {
                groundSpeed: footPlantSpeed(this.mixer.getRoot() as Object3D, clip),
                inPlace: true,
              };
        this.#rememberSharedStride(clip, measured);
      }
    }
    this.#clipGroundSpeed.set(name, measured);
    return measured;
  }

  /**
   * A stride already measured for an equivalent clone, rescaled into this clone's world.
   *
   * Only a yaw-only, uniformly scaled rig is eligible: the sampled value normalizes for scale and
   * translation, so a tilted, mirrored or non-uniformly scaled instance keeps its own sample.
   */
  #sharedStride(clip: AnimationClip): ISharedStride | undefined {
    const shared = (this.#preparation ?? standaloneStrides).stride(
      this.mixer.getRoot() as Object3D,
      clip,
    );
    // The world read comes after the lookup: a miss owes the engine nothing.
    return shared !== undefined && this.#uniformWorldScale() !== undefined ? shared : undefined;
  }

  #rememberSharedStride(clip: AnimationClip, measured: IClipStride): void {
    const scale = this.#uniformWorldScale();
    if (scale === undefined) return;
    (this.#preparation ?? standaloneStrides).rememberStride(
      this.mixer.getRoot() as Object3D,
      clip,
      {
        groundSpeed: measured.groundSpeed / scale,
        inPlace: measured.inPlace,
      },
    );
  }

  #uniformWorldScale(): number | undefined {
    const root = this.mixer.getRoot() as Object3D;
    const owner = (root.parent ?? root) as Object3D;
    owner.updateWorldMatrix(true, false);
    // Native copies into owned storage so this read cannot escape the live transform alias.
    if (copyMatrixWorld(owner, scratchMatrixWorld)) return uniformYawScale(scratchMatrixWorld);
    return uniformYawScale(owner.matrixWorld);
  }

  /**
   * What one unit of a root track is worth in world metres.
   *
   * A clip's translation values are in the animated node's **parent** space, while the ground the
   * body covers is measured in world metres. `normaliseToMetres` — the framework's own convention
   * for sizing an import — all but guarantees the two differ, and a half-scale rig compared
   * without this reads its own stride at twice the speed. The foot-plant path below needs no such
   * conversion: it reads world positions, which already carry every ancestor's scale.
   */
  #trackScale(): number {
    const root = this.mixer.getRoot() as Object3D;
    (root.parent ?? root).getWorldScale(scratchScale);
    return (Math.abs(scratchScale.x) + Math.abs(scratchScale.z)) / 2;
  }

  /**
   * Hold the current clip's playback rate against the ground the body just covered.
   *
   * Called after `mixer.update`, from the root's world position, so it reads the movement a game
   * already applied this frame rather than asking the game to report it. A game that drives the
   * same object from the clip's own root motion has the two ends of this loop joined and should
   * turn the convention off; that is what the option is for.
   */
  #syncStride(dt: number): void {
    const name = this.#current;
    const action = name === undefined ? undefined : this.#actions.get(name);
    this.#strideRoot.getWorldPosition(scratchWorld);
    const previous = this.#lastRootPosition;
    const moved = this.#hasLastRootPosition
      ? Math.hypot(scratchWorld.x - previous.x, scratchWorld.z - previous.z)
      : 0;
    this.#lastRootPosition.copy(scratchWorld);
    this.#hasLastRootPosition = true;
    this.#cameraCarried = cameraCarried(this.#strideRoot);
    if (name === undefined || action === undefined || dt <= 0) return;
    const strideSync = this.#strideSync ?? !this.#cameraCarried;
    const measured = this.#measureOf(name);
    const clipGroundSpeed = measured.groundSpeed;
    const groundSpeed = moved / dt;
    // A dominant idle must not leave a contributing walk at its authored speed.
    if (this.#blendTargets !== undefined && strideSync && this.#mode === "loop")
      this.#syncBlendParticipants(groundSpeed);
    if (clipGroundSpeed < CLIP_GROUND_FLOOR) {
      // Not locomotion. An idle, a reload or a death is authored at the rate it is authored at,
      // and warping it by how fast the body happens to be sliding is a bug, not a convention.
      if (
        this.#strideSynced &&
        !this.#timeScaleInterpolations.has(action) &&
        action.getEffectiveTimeScale() === this.#strideRate
      )
        action.setEffectiveTimeScale(1);
      this.#strideGroundSpeed = groundSpeed;
      this.#strideRate = 1;
      this.#strideSynced = false;
      this.#strideOverridden = false;
      this.#strideInPlace = measured.inPlace;
      this.#strideReportOnlyFor = this.#blendTargets === undefined ? name : undefined;
      return;
    }
    const wanted =
      groundSpeed < STRIDE_SPEED_FLOOR ? STRIDE_RATE_MIN : groundSpeed / clipGroundSpeed;
    const rate = Math.min(STRIDE_RATE_MAX, Math.max(STRIDE_RATE_MIN, wanted));
    // A `"once"` clip is an event — a death, a flinch, a reload — and plays at the rate the
    // event happens at, however still the body stands: its own root motion is the movement, so
    // re-timing it against a stationary body only slows the event down. A travelling death clip
    // clamped to the rate floor held a corpse upright through its whole death in the sandbox.
    const applies =
      strideSync && this.#mode === "loop" && !this.#timeScaleInterpolations.has(action);
    if (applies && action.timeScale !== rate) action.setEffectiveTimeScale(rate);
    this.#strideGroundSpeed = groundSpeed;
    this.#strideRate = rate;
    this.#strideSynced = applies;
    this.#strideOverridden = !strideSync;
    this.#strideInPlace = measured.inPlace;
    this.#strideReportOnlyFor = !applies && this.#blendTargets === undefined ? name : undefined;
  }

  /**
   * Hold every contributing locomotion clip of a blend against the ground the body covered.
   *
   * One body covers one ground speed, and each clip carries its own distance per clip-second, so
   * each participant gets the rate its own stride implies. Without this the minority clip of a
   * blend slides: it plays at its authored rate against a body moving at another clip's speed.
   */
  #syncBlendParticipants(groundSpeed: number): void {
    for (const [name, action] of this.#actions) {
      if (!action.isScheduled() || action.getEffectiveWeight() <= 0) continue;
      const ground = this.#measureOf(name).groundSpeed;
      if (ground < CLIP_GROUND_FLOOR || this.#timeScaleInterpolations.has(action)) continue;
      const wanted = groundSpeed < STRIDE_SPEED_FLOOR ? STRIDE_RATE_MIN : groundSpeed / ground;
      const rate = Math.min(STRIDE_RATE_MAX, Math.max(STRIDE_RATE_MIN, wanted));
      if (action.timeScale !== rate) action.setEffectiveTimeScale(rate);
    }
  }

  #playAction(action: AnimationAction, mode: AnimationMode, weight: number, speed: number): void {
    const once = mode === "once";
    action
      .reset()
      .setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Number.POSITIVE_INFINITY)
      .setEffectiveWeight(weight)
      .play();
    action.clampWhenFinished = once;
    if (once) action.setEffectiveTimeScale(speed);
  }

  #replayCurrent(action: AnimationAction, mode: AnimationMode, speed: number): void {
    for (const entry of this.#fadeOut) entry.action.stop();
    this.#fadeOut = [];
    for (const other of this.#actions.values()) {
      if (other !== action) other.setEffectiveWeight(0).stop();
    }
    this.#playAction(action, mode, 1, speed);
    this.#mode = mode;
    this.#finished = false;
    this.#advancedFrames = 0;
  }

  #playCurrent(
    action: AnimationAction,
    requestedMode: AnimationMode | undefined,
    speed: number,
  ): void {
    const mode = requestedMode ?? "loop";
    if (!this.#finished && mode === this.#mode) return;
    this.#replayCurrent(action, mode, speed);
  }

  #playNext(name: string, next: AnimationAction, options: IAnimationPlayOptions): void {
    const fade = Math.max(0, options.fade ?? 0);
    const once = options.mode === "once";
    const speed = options.speed ?? 1;
    const from = fade > 0 && next.isScheduled() ? next.getEffectiveWeight() : 0;
    // A loop that is still visible keeps its gait; explicit one-shots and mode changes replay.
    const time = from > 0 && !once && next.loop === LoopRepeat ? next.time : 0;

    // Every clip still contributing ramps out together, from the weight it currently holds.
    //
    // This used to hard-stop anything that was not `previous` and force `previous` to weight 1.
    // Interrupting a blend therefore dropped the older clip's contribution in a single frame
    // and snapped the outgoing clip up to full — a visible pop, and one that appeared only when
    // transitions came faster than the fade, which is exactly when a character is reacting.
    const outgoing: { action: AnimationAction; from: number }[] = [];
    for (const action of this.#actions.values()) {
      if (action === next) continue;
      const weight = action.getEffectiveWeight();
      if (action.isScheduled() && weight > 0) outgoing.push({ action, from: weight });
      else action.setEffectiveWeight(0).stop();
    }

    this.#playAction(
      next,
      once ? "once" : "loop",
      fade > 0 && outgoing.length > 0 ? from : 1,
      speed,
    );
    next.time = time;
    if (outgoing.length === 0 || fade === 0) {
      for (const entry of outgoing) entry.action.setEffectiveWeight(0).stop();
      this.#fadeOut = [];
    } else {
      for (const entry of outgoing) entry.action.play();
      this.#fadeOut = outgoing;
      this.#fadeElapsed = 0;
      this.#fadeDuration = fade;
      this.#fadeInFrom = from;
    }
    this.#current = name;
    this.#mode = once ? "once" : "loop";
    this.#finished = false;
    this.#advancedFrames = 0;
  }

  play(name: string, options: IAnimationPlayOptions = {}): void {
    this.#start(name, options);
    this.#poseAtStart();
  }

  /**
   * Whether a clip has posed the skeleton. False until the first `play` or `playWeighted`, so a
   * rig that never plays a clip stays observably in its bind pose.
   */
  get posed(): boolean {
    return this.#posed;
  }

  /**
   * Pose the skeleton from the clip that just started, before any `update`. `play` only schedules
   * an action, and three applies a pose only inside `mixer.update`, so a character added to the
   * scene on the frame it starts would otherwise render once in its bind pose (a T-pose) and snap
   * to its clip on the next tick. A zero step applies the pose and advances nothing.
   */
  #poseAtStart(): void {
    if (this.#posed) return;
    this.mixer.update(0);
    this.#posed = true;
  }

  #start(name: string, options: IAnimationPlayOptions): void {
    this.#settle();
    const speed = options.speed ?? 1;
    if (!(Number.isFinite(speed) && speed > 0))
      throw new Error(`Animation play speed must be a positive finite number, got ${speed}.`);
    const next = this.#actions.get(name);
    if (next === undefined) throw new Error(`Unknown animation clip '${name}'.`);
    if (this.#current !== name || this.#finished || (options.mode ?? "loop") !== this.#mode)
      this.#flushPending();
    // One owner at a time. A single-clip request takes the rig back from a weighted blend, exactly
    // as it took it back from a crossfade.
    const weighted = this.#blendTargets !== undefined;
    this.#blendTargets = undefined;
    this.#blendDuration = 0;
    this.#blendStarts.clear();
    if (this.#current === name) {
      if (weighted) {
        const time = next.time;
        const keepPhase = this.#mode === "loop" && options.mode !== "once";
        this.#playNext(name, next, options);
        if (keepPhase) next.time = time;
      } else this.#playCurrent(next, options.mode, speed);
      return;
    }
    this.#playNext(name, next, options);
  }

  /**
   * Play several clips at once, at weights the game computed — the plumbing half of a locomotion
   * blend space. The samples, the thresholds and the interpolation domain stay the game's: this
   * takes the answer (`{ clip, weight }[]`) and owns what happens to the actions.
   *
   * What it guarantees, because every blend space needs the same four things:
   *
   * - **One mixer, one updater, one action per clip.** Nothing here creates an `AnimationMixer`.
   * - **A still-contributing clip keeps its phase.** Returning to a walk mid-cycle does not
   *   restart it — the same convention `play` follows.
   * - **An entering clip joins the gait.** Its normalized time is set to the dominant
   *   contributor's, so a walk→run change does not cross the feet mid-stride. Pass
   *   `phaseSync: false` for authored cycles that are deliberately out of phase with each other.
   * - **Weights stay finite, non-negative and summing to 1.** Malformed input throws rather than
   *   producing a pose nobody can explain.
   *
   * `transition` is the bounded authored transition: weights move linearly towards the request
   * over that many seconds, so a large instantaneous intent change cannot pop the pose, and `0`
   * snaps them on the call. A clip that drops out of the request fades to zero and is then
   * stopped, so repeated blends release their actions.
   *
   * Entries are played as loops. Events — a hit, a death, a reload — are `play`'s job.
   */
  playWeighted(
    entries: readonly { readonly clip: string; readonly weight: number }[],
    options: { readonly transition?: number; readonly phaseSync?: boolean } = {},
  ): void {
    this.#settle();
    const transition = options.transition ?? 0;
    if (!Number.isFinite(transition) || transition < 0)
      throw new Error("AnimationPlayer.playWeighted requires a finite non-negative transition.");
    const targets = blendTargets(this.#actions, entries);
    const phaseSync = options.phaseSync ?? true;
    // Per-frame evaluators may repeat their answer; retain the original fade deadline.
    if (
      this.#blendTargets !== undefined &&
      this.#blendDuration === transition &&
      this.#blendTargets.size === targets.size &&
      [...targets].every(([name, weight]) => this.#blendTargets?.get(name) === weight)
    )
      return;
    this.#flushPending();
    // Any crossfade in flight stops owning the rig; its outgoing actions join the blend ramp below
    // as participants with a target of zero, so they leave the same bounded way they arrived.
    this.#fadeOut = [];
    const phase = this.#dominantPhase();
    let current = "";
    let heaviest = -1;
    for (const [name, action] of this.#actions) {
      const target = targets.get(name);
      if (target === undefined) continue;
      if (target > heaviest) {
        heaviest = target;
        current = name;
      }
      this.#startBlendParticipant(action, phase, phaseSync);
    }

    this.#blendStarts.clear();
    let initialWeight = 0;
    for (const [name, action] of this.#actions) {
      if (!action.isScheduled()) continue;
      const weight = action.getEffectiveWeight();
      this.#blendStarts.set(name, weight);
      initialWeight += weight;
    }
    this.#blendTargets = targets;
    // With no contributing pose there is nothing to fade from: start at the requested blend.
    this.#blendDuration = initialWeight > 0 ? transition : 0;
    this.#blendElapsed = 0;
    this.#current = current;
    this.#mode = "loop";
    this.#finished = false;
    this.#advancedFrames = 0;
    // A zero transition is the caller's request for these weights right now, not on the next
    // frame; a positive one leaves them where the previous request left them and ramps from there.
    this.#advanceBlend(0);
    this.#poseAtStart();
  }

  /**
   * The normalized gait phase an entering clip joins: the dominant contributor's own.
   *
   * A returning action is deliberately left alone — its phase is the continuity the reversal
   * repair exists to protect, and re-deriving it here would restart a walk the player is watching.
   */
  #dominantPhase(): number {
    let phase = 0;
    let dominant = 0;
    for (const action of this.#actions.values()) {
      if (!action.isScheduled()) continue;
      const weight = action.getEffectiveWeight();
      if (weight > dominant) {
        dominant = weight;
        const duration = action.getClip().duration;
        phase = duration > 0 ? action.time / duration : 0;
      }
    }
    return phase;
  }

  #startBlendParticipant(action: AnimationAction, phase: number, phaseSync: boolean): void {
    const weight = action.isScheduled() ? action.getEffectiveWeight() : 0;
    const returning = action.isScheduled() && action.loop === LoopRepeat && !action.paused;
    if (!returning) action.reset();
    action.setLoop(LoopRepeat, Number.POSITIVE_INFINITY).setEffectiveWeight(weight);
    action.clampWhenFinished = false;
    action.play();
    if (returning) return;
    const duration = action.getClip().duration;
    action.time = phaseSync && duration > 0 ? phase * duration : 0;
  }

  /**
   * Move every contributing action one step towards its requested weight.
   *
   * `dt` is the frame's own time, so the ramp is linear in real time whatever the frame rate is.
   */
  #advanceBlend(dt: number): void {
    const targets = this.#blendTargets;
    if (targets === undefined) return;
    this.#blendElapsed = Math.min(this.#blendDuration, this.#blendElapsed + dt);
    const progress = this.#blendDuration > 0 ? this.#blendElapsed / this.#blendDuration : 1;
    let total = 0;
    for (const [name, action] of this.#actions) {
      if (!action.isScheduled()) continue;
      const target = targets.get(name) ?? 0;
      const from = this.#blendStarts.get(name) ?? 0;
      const next = progress === 1 ? target : from + (target - from) * progress;
      action.setEffectiveWeight(next);
      total += next;
    }
    this.#settleBlend(targets, total);
  }

  /**
   * Release every action the request no longer includes, then restore the sum-to-one invariant.
   *
   * The renormalization is what keeps the sum at 1 while a blend swaps one clip for another: the
   * arriving clip grows from zero at the same rate the departing one shrinks, so without it the
   * rig under-weights toward the bind pose for the length of the transition.
   */
  #settleBlend(targets: ReadonlyMap<string, number>, total: number): void {
    const scale = total > 0 && total !== 1 ? 1 / total : 1;
    for (const [name, action] of this.#actions) {
      if (!action.isScheduled()) continue;
      if ((targets.get(name) ?? 0) === 0 && action.getEffectiveWeight() === 0) action.stop();
      else if (scale !== 1) action.setEffectiveWeight(action.getEffectiveWeight() * scale);
    }
  }

  /** `force` evaluates accumulated time now, even outside this player's stagger slot. */
  update(dt: number, force = false): void {
    if (!Number.isFinite(dt) || dt < 0)
      throw new Error("AnimationPlayer.update requires a finite non-negative dt.");
    if (this.#batchQueued) flushAnimationTicks();
    const mixerScale = this.mixer.timeScale;
    if (mixerScale !== 1) this.#flushPending();
    const elapsed = dt * mixerScale;
    const rate = this.#effectiveUpdateRate(mixerScale);
    this.#rateState.effectiveRate = force ? 1 : rate;
    this.#updateFrame += 1;
    this.#skippedFrames += 1;
    this.#rateState.evaluated = false;
    const boneRate = this.#boneRate(rate);
    this.#evaluated =
      force ||
      (this.#updateFrame + this.#staggerOffset) % boneRate === 0 ||
      this.#skippedFrames >= boneRate;
    // The batch decides before the JS bank does: a tick it takes must not also be banked per action,
    // or the two paths would each other's time.
    const heldBefore = this.#pendingDt;
    if (this.#queueTick(dt, elapsed, mixerScale)) {
      // The engine banked this tick; JS holds none of it, and measured nothing, so its last position
      // goes stale by one interval.
      if (!this.#batchStep) this.#engineBank = true;
      this.#jsGapDt += dt;
      return;
    }
    this.#pendingDt += elapsed;
    // A full-rate tick with no held time advances through the mixer's own actions; only deferred
    // integration needs per-action elapsed time. Scanning the whole clip library to bank that time
    // costs every full-rate rig every frame.
    if (!this.#evaluated || heldBefore !== 0 || this.#pendingActionTimes.size !== 0 || rate !== 1) {
      for (const action of this.#actions.values()) {
        if (!action.isScheduled()) continue;
        const time = action.paused ? 0 : action.timeScale * elapsed;
        this.#pendingActionTimes.set(action, (this.#pendingActionTimes.get(action) ?? 0) + time);
      }
    }
    this.#batchGapDt += dt;
    if (this.#evaluated) this.#evaluate(dt, mixerScale);
    // Measure the body's movement on every tick, including skipped pose evaluations. A held tick of
    // a clip whose measurement only reports banks its dt: the average speed over the interval is
    // the same number, measured once.
    if (
      !this.#evaluated &&
      this.#strideReportOnlyFor !== undefined &&
      this.#strideReportOnlyFor === this.#current &&
      this.#blendTargets === undefined &&
      dt > 0
    ) {
      this.#jsGapDt += dt;
      return;
    }
    if (dt > 0) {
      const interval = dt + this.#jsGapDt;
      this.#jsGapDt = 0;
      this.#syncStride(interval);
    } else this.#syncStride(dt);
  }

  /**
   * Hand this tick to the engine's batch, or answer false and let the JS loop run it.
   *
   * The batch runs the same three rules over a span of rigs — the weight ramp, the stride rate and the
   * mixer step — so it takes only a tick whose shape it can express exactly: one contributing clip, no
   * fade, no blend, no warp, no held pause. Everything else keeps the JS loop, which is not a fallback
   * mode but the general path; this is the one shape the stress lab's crowd is made of.
   */
  #queueTick(dt: number, elapsed: number, mixerScale: number): boolean {
    if (mixerScale !== 1 || dt <= 0) return false;
    const name = this.#current;
    const action = name === undefined ? undefined : this.#actions.get(name);
    if (name === undefined || action === undefined) return false;
    if (this.#mode !== "loop" || this.#finished) return false;
    if (this.#fadeOut.length !== 0 || this.#blendTargets !== undefined) return false;
    if (this.#timeScaleInterpolations.size !== 0) return false;
    if (this.#evaluationScales.size !== 0 || this.#evaluationPaused.size !== 0) return false;
    if (action.paused) return false;
    // Deferred per-action time is integrated below in JS; the batch takes the frame's own interval.
    if (this.#pendingActionTimes.size !== 0) return false;
    if (this.mixer instanceof LoopAwareAnimationMixer && this.mixer.hasPublicListeners)
      return false;
    if (animationTickExecutor() === undefined) return false;
    this.#queueRig(name, action, dt, elapsed, this.#evaluated);
    return true;
  }

  /**
   * One rig's descriptor, in the shape `tn_anim_tick` takes. The held bank is the engine's, not ours.
   *
   * `strideRoot` is null for a tick that only has to spend the engine's bank: handing the body over would
   * move the engine's last measured position without measuring the interval it belongs to.
   */
  #queueRig(
    name: string,
    action: AnimationAction,
    dt: number,
    elapsed: number,
    step: boolean,
    strideRoot: object | null = this.#strideRoot,
  ): void {
    const measured = this.#measureOf(name);
    this.#cameraCarried = cameraCarried(this.#strideRoot);
    this.#batchName = name;
    this.#batchStep = step;
    this.#batchMeasured = dt > 0;
    this.#batchStrideSync = this.#strideSync ?? !this.#cameraCarried;
    this.#batchLocomotion = measured.groundSpeed >= CLIP_GROUND_FLOOR;
    const rig: IAnimationTickRig = {
      mixer: this.mixer,
      action,
      strideRoot,
      // The interval the ground is measured over: this tick, plus the time the engine stopped measuring
      // while the JS loop had the rig, so a switch never divides a stale displacement by one frame's dt.
      dt: dt + this.#batchGapDt,
      elapsed,
      step,
      reset: this.#batchReset,
      // The engine must not take back a scale the game chose: 0 says the action's scale is not ours.
      lastRate: this.#strideSynced ? this.#strideRate : 0,
      clipGroundSpeed: measured.groundSpeed,
      strideSync: this.#batchStrideSync,
    };
    queueAnimationTick(rig, this.#applyTick);
    this.#batchQueued = true;
  }

  /**
   * The engine holds time this rig banked on held ticks it posed nothing for. Before the JS loop spends
   * any time of its own, hand that bank back as one step: the engine integrates it at the exact rates it
   * ran under, and JS then advances only the time it banked itself. Without this, a `warp()`, a slow-mo
   * frame, a `syncBones` or a clip change would advance the held interval twice.
   */
  #handBackToEngine(): void {
    if (!this.#engineBank) return;
    this.#engineBank = false;
    const name = this.#current;
    const action = name === undefined ? undefined : this.#actions.get(name);
    if (name === undefined || action === undefined) return;
    if (animationTickExecutor() === undefined) return;
    // The step spends only the engine's bank: time JS banked itself, including this tick's, stays pending.
    // It carries no body, so it must measure nothing: a measured interval would read zero ground
    // speed and floor the clip's stride rate.
    const pendingDt = this.#pendingDt;
    const skippedFrames = this.#skippedFrames;
    const gapDt = this.#batchGapDt;
    this.#batchGapDt = 0;
    this.#queueRig(name, action, 0, 0, true, null);
    flushAnimationTicks();
    this.#pendingDt = pendingDt;
    this.#skippedFrames = skippedFrames;
    this.#batchGapDt = gapDt;
  }

  /** The stride scalars `#syncStride` would have written for this clip, from the tick's own answer. */
  #batchStrideReport(name: string | undefined): void {
    if (this.#batchLocomotion) {
      this.#strideSynced = this.#batchStrideSync;
      this.#strideOverridden = !this.#batchStrideSync;
      this.#strideReportOnlyFor = this.#batchStrideSync ? undefined : name;
      return;
    }
    // Not locomotion: authored at its own rate. The report says so, and reports the ground it covered.
    this.#strideSynced = false;
    this.#strideOverridden = false;
    this.#strideReportOnlyFor = name;
  }

  /**
   * A batched tick came back. Writes the same numbers the JS loop would have, from the same rules:
   * the stride scalars the report and `#effectiveUpdateRate` read, the advance counters, and `finished`.
   */
  readonly #applyTick = (result: IAnimationTickResult): void => {
    const name = this.#batchName;
    this.#batchQueued = false;
    this.#batchName = undefined;
    this.#batchReset = false;
    this.#batchGapDt = 0;
    // A tick that only spent the engine's bank measured nothing: its status is not a stride reading.
    if (this.#batchMeasured) {
      this.#strideGroundSpeed = result.groundSpeed;
      this.#strideRate = result.strideRate;
      this.#strideInPlace = name === undefined ? false : this.#measureOf(name).inPlace;
      this.#batchStrideReport(name);
    }
    if (this.#batchStep) {
      this.#batchStep = false;
      this.#engineBank = false;
      if (result.changed) this.#advancedFrames += 1;
      this.#pendingDt = 0;
      this.#skippedFrames = 0;
      this.#rateState.evaluation += 1;
      this.#rateState.evaluated = true;
    }
    if (result.finished) this.#finished = true;
  };

  /**
   * The playhead a trusted packet reads, as a bare number: the same checks as the trusted branch
   * of `#readPacketState` without building a state object. Undefined sends the caller to the full
   * read, which also renews the trust.
   */
  #trustedPacketTime(): number | undefined {
    this.#settle();
    const trust = this.#packetTrust;
    if (
      trust === undefined ||
      trust.left <= 0 ||
      this.#evaluating ||
      this.#actions.size !== 1 ||
      this.#mode !== "loop" ||
      this.#finished ||
      this.#fadeOut.length !== 0 ||
      this.#blendTargets !== undefined ||
      this.#timeScaleInterpolations.size !== 0
    )
      return undefined;
    const name = this.#current ?? "";
    const action = this.#actions.get(name);
    if (action !== trust.action || this.#clips.get(name) !== trust.clip) return undefined;
    trust.left -= 1;
    return animationPacketTime(
      action.time,
      this.#pendingActionTimes.get(action) ?? 0,
      trust.clip.duration,
    );
  }

  #readPacketState(): IAnimationPacketState | undefined {
    this.#settle();
    if (
      this.#evaluating ||
      this.#actions.size !== 1 ||
      this.#mode !== "loop" ||
      this.#finished ||
      this.#fadeOut.length !== 0 ||
      this.#blendTargets !== undefined ||
      this.#timeScaleInterpolations.size !== 0
    )
      return undefined;
    const action = this.#actions.get(this.#current ?? "");
    const clip = this.#clips.get(this.#current ?? "");
    const trust = this.#packetTrust;
    if (trust !== undefined && trust.left > 0 && action === trust.action && clip === trust.clip) {
      trust.left -= 1;
      // Between full validations only the playhead is read: plain data fields, no author code.
      const time = animationPacketTime(
        action.time,
        this.#pendingActionTimes.get(action) ?? 0,
        clip.duration,
      );
      if (time === undefined) return undefined;
      return Object.freeze({
        root: this.root,
        mixer: this.mixer,
        action,
        clip,
        time,
        evaluated: this.#rateState.evaluated,
        evaluation: this.#rateState.evaluation,
      });
    }
    this.#packetTrust = undefined;
    if (
      action === undefined ||
      clip === undefined ||
      !animationPacketMethodsPristine(action, this.mixer)
    )
      return undefined;
    const field = animationPacketField;
    const duration = field(clip, "duration");
    const held = field(action, "time");
    const index = field(action, "_cacheIndex");
    const active = field(this.mixer, "_nActiveActions");
    const actions = field(this.mixer, "_actions");
    if (
      field(action, "_mixer") !== this.mixer ||
      field(action, "_clip") !== clip ||
      field(this.mixer, "_root") !== this.root ||
      field(this.mixer, "timeScale") !== 1 ||
      field(action, "loop") !== LoopRepeat ||
      field(action, "repetitions") !== Number.POSITIVE_INFINITY ||
      field(action, "clampWhenFinished") !== false ||
      field(action, "paused") !== false ||
      field(action, "enabled") !== true ||
      field(action, "weight") !== 1 ||
      field(action, "_effectiveWeight") !== 1 ||
      field(action, "timeScale") !== 1 ||
      field(action, "_effectiveTimeScale") !== 1 ||
      field(action, "_startTime") !== null ||
      field(action, "_weightInterpolant") !== null ||
      field(action, "_timeScaleInterpolant") !== null ||
      active !== 1 ||
      typeof index !== "number" ||
      index !== 0 ||
      !Array.isArray(actions) ||
      field(actions, String(index)) !== action ||
      typeof duration !== "number" ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      typeof held !== "number" ||
      !Number.isFinite(held) ||
      held < 0 ||
      held > duration
    )
      return undefined;
    const time = animationPacketTime(held, this.#pendingActionTimes.get(action) ?? 0, duration);
    if (time === undefined) return undefined;
    this.#packetTrust = { action, clip, left: PACKET_REVALIDATE_READS };
    return Object.freeze({
      root: this.root,
      mixer: this.mixer,
      action,
      clip,
      time,
      evaluated: this.#rateState.evaluated,
      evaluation: this.#rateState.evaluation,
    });
  }

  #flushPending(): void {
    // A tick may be queued with time this would spend a second time: settle it first, always.
    this.#settle();
    if (this.#pendingDt !== 0) this.#evaluate(this.#pendingDt);
  }

  #evaluate(dt: number, mixerScale = this.mixer.timeScale): void {
    this.#handBackToEngine();
    this.#batchReset = true;
    // Read before mixer.update(): the "finished" listener fires inside it for a completing
    // once-clip, and that final frame still counts as advancement.
    const wasFinished = this.#finished;
    const before = this.mixer.time;
    const elapsed = this.#pendingDt;
    const direct =
      this.#skippedFrames === 1 &&
      elapsed === dt * mixerScale &&
      (this.#pendingActionTimes.size === 0 ||
        mixerScale !== 1 ||
        (this.mixer instanceof LoopAwareAnimationMixer && this.mixer.hasPublicListeners));
    if (!direct) {
      this.mixer.timeScale = 1;
      for (const [action, pending] of this.#pendingActionTimes) {
        const wasPaused = action.paused;
        if (wasPaused && pending !== 0) {
          this.#evaluationPaused.add(action);
          action.paused = false;
        }
        let time = pending;
        let seamAdjusted = false;
        const duration = action.getClip().duration;
        if (action.loop === LoopRepeat && duration > 0) {
          const end = action.time + time;
          const seam = Math.round(end / duration) * duration;
          // Grouped addition must not hold the last pose when rate 1 already crossed a loop seam.
          if (Math.abs(end - seam) <= Number.EPSILON * 16 * Math.max(duration, Math.abs(end))) {
            time = seam - action.time;
            seamAdjusted = true;
          }
        }
        // Integrate changing stride rates; the last tick's rate must not own earlier skipped time.
        if (elapsed !== 0) {
          const scale = time / elapsed;
          const equalToActionScale =
            Math.abs(scale - action.timeScale) <=
            Number.EPSILON * 16 * Math.max(1, Math.abs(scale), Math.abs(action.timeScale));
          const warpActive = !wasPaused && action.getEffectiveTimeScale() !== action.timeScale;
          if (!warpActive && (seamAdjusted || !equalToActionScale)) {
            this.#evaluationScales.set(action, action.timeScale);
            action.setEffectiveTimeScale(scale);
          }
        }
      }
    }
    this.#evaluating = true;
    try {
      this.mixer.update(direct ? dt : elapsed);
    } finally {
      this.#evaluating = false;
      if (!direct) this.mixer.timeScale = mixerScale;
      for (const action of this.#evaluationPaused) action.paused = true;
      this.#evaluationPaused.clear();
      for (const [action, scale] of this.#evaluationScales) action.setEffectiveTimeScale(scale);
      this.#evaluationScales.clear();
      this.#pendingDt = 0;
      this.#pendingActionTimes.clear();
      this.#skippedFrames = 0;
    }
    if (this.#fadeOut.length > 0) {
      this.#fadeElapsed = Math.min(this.#fadeDuration, this.#fadeElapsed + dt);
      const linear = this.#fadeDuration === 0 ? 1 : this.#fadeElapsed / this.#fadeDuration;
      // Smoothstep rather than linear. A linear weight ramp changes the pose's velocity
      // instantly at both ends, which reads as a corner on the character even when the fade
      // duration is right.
      const progress = linear * linear * (3 - 2 * linear);
      for (const entry of this.#fadeOut) {
        entry.action.setEffectiveWeight(entry.from * (1 - progress));
      }
      this.#actions
        .get(this.#current ?? "")
        ?.setEffectiveWeight(this.#fadeInFrom + (1 - this.#fadeInFrom) * progress);
      if (linear >= 1) {
        for (const entry of this.#fadeOut) entry.action.setEffectiveWeight(0).stop();
        this.#fadeOut = [];
      }
    }
    // three advances mixer.time unconditionally, finished or not: past a held last frame the
    // pose is frozen, so counting there would report idle frames as animation progress.
    if (this.#current !== undefined && !wasFinished && this.mixer.time !== before)
      this.#advancedFrames += 1;
    this.#advanceBlend(dt);
    this.#rateState.evaluation += 1;
    this.#rateState.evaluated = true;
  }

  stop(): void {
    this.#settle();
    this.#engineBank = false;
    this.#pendingDt = 0;
    this.#pendingActionTimes.clear();
    this.#skippedFrames = 0;
    this.#evaluated = false;
    this.mixer.stopAllAction();
    this.#rateState.evaluation += 1;
    this.#current = undefined;
    this.#mode = "loop";
    this.#finished = false;
    this.#advancedFrames = 0;
    this.#fadeOut = [];
    this.#blendTargets = undefined;
    this.#blendDuration = 0;
    this.#blendElapsed = 0;
    this.#blendStarts.clear();
    this.#timeScaleInterpolations.clear();
    this.#resetStride();
  }

  #resetStride(): void {
    this.#hasLastRootPosition = false;
    this.#strideReportOnlyFor = undefined;
    this.#batchGapDt = 0;
    this.#jsGapDt = 0;
    this.#batchReset = true;
    this.#engineBank = false;
    this.#strideGroundSpeed = 0;
    this.#strideRate = 1;
    this.#strideSynced = false;
    this.#strideOverridden = false;
    this.#strideInPlace = false;
  }

  dispose(): void {
    this.stop();
    this.#batchQueued = false;
    this.#batchName = undefined;
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.mixer.removeEventListener("finished", this.#onFinished);
    this.#actions.clear();
    this.#clips.clear();
    this.#clipGroundSpeed.clear();
    this.#preparation = undefined;
    if (animationPacketReaders.get(this.root) === this.#packetReader)
      animationPacketReaders.delete(this.root);
    if (animationPacketTimeReaders.get(this.root) === this.#packetTimeReader)
      animationPacketTimeReaders.delete(this.root);
    untrackAnimationRate(this.root, this.#rateState);
    if (this.root.userData[ANIMATION_RATE_STATE_KEY] === this.#rateState)
      delete this.root.userData[ANIMATION_RATE_STATE_KEY];
  }
}

/** Reused so a per-frame stride read costs no allocation. See PRD-189. */
const scratchWorld = new Vector3();
const scratchScale = new Vector3();
const scratchMatrixWorld = new Matrix4();
const cornerX = new Float64Array(8);
const cornerY = new Float64Array(8);
const cornerZ = new Float64Array(8);
const cornerOrder = new Uint8Array(8);

/**
 * Validate one weighted request into normalized, non-zero target weights.
 *
 * Fail closed on everything malformed — an unknown clip, a non-finite or negative weight, a clip
 * listed twice, a request with nothing in it — because a blend that silently drops a sample reads
 * as a rig problem long after the request that caused it. Zero weights are dropped rather than
 * rejected: an evaluation over a grid naturally reports every cell it did not pick, and those
 * clips simply leave the blend. The remaining weights are scaled to sum to 1, so the engine holds
 * the invariant the caller does not have to.
 */
function blendTargets(
  actions: ReadonlyMap<string, AnimationAction>,
  entries: readonly { readonly clip: string; readonly weight: number }[],
): Map<string, number> {
  if (entries.length === 0)
    throw new Error("AnimationPlayer.playWeighted requires at least one clip.");
  const targets = new Map<string, number>();
  const seen = new Set<string>();
  let largest = 0;
  for (const entry of entries) {
    if (!actions.has(entry.clip)) throw new Error(`Unknown animation clip '${entry.clip}'.`);
    if (!Number.isFinite(entry.weight) || entry.weight < 0)
      throw new Error(
        `AnimationPlayer.playWeighted: '${entry.clip}' has weight ${entry.weight}; weights must be finite and non-negative.`,
      );
    if (seen.has(entry.clip))
      throw new Error(
        `AnimationPlayer.playWeighted: '${entry.clip}' is listed twice; give each clip one weight.`,
      );
    seen.add(entry.clip);
    if (entry.weight === 0) continue;
    targets.set(entry.clip, entry.weight);
    largest = Math.max(largest, entry.weight);
  }
  if (!(largest > 0))
    throw new Error("AnimationPlayer.playWeighted requires at least one clip above weight zero.");
  let total = 0;
  for (const weight of targets.values()) total += weight / largest;
  for (const [name, weight] of targets) targets.set(name, weight / largest / total);
  return targets;
}

function requiredClipNames(value: IAnimationPlayerOptions["requiredClips"]): readonly string[] {
  if (value === undefined) return [];
  const names = Array.isArray(value) ? value : Object.values(value);
  if (!names.every((name): name is string => typeof name === "string" && name.length > 0))
    throw new Error("AnimationPlayer: requiredClips must contain non-empty strings.");
  return names;
}
