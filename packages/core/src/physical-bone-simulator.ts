import { type Bone, Matrix4, type Object3D, Quaternion, Vector3 } from "three";

/** Fixed simulation step in seconds. */
const STEP = 1 / 60;
const PASSES = 6;
/** The thigh of the man that the default distances were tuned on, in metres. Others scale from it. */
const REFERENCE_THIGH = 0.43;
/** Joint limits open from the pose of the handover at this pace, m/s: all at once would throw him up. */
const OPEN = 0.5;

/** Godot's `SkeletonProfileHumanoid` names for the bones that the simulator moves. */
export type HumanoidBone =
  | "Hips"
  | "Spine"
  | "Chest"
  | "Neck"
  | "Head"
  | `${"Left" | "Right"}${"UpperArm" | "LowerArm" | "Hand" | "UpperLeg" | "LowerLeg" | "Foot" | "Toes"}`;

/** The joints that carry flesh and weight. Left and right share one entry. */
export type PhysicalBoneJoint =
  | "hips"
  | "waist"
  | "shoulders"
  | "head"
  | "knees"
  | "feet"
  | "elbows"
  | "hands";

export interface IPhysicalBoneVector {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The bullet behind a fall. It snaps the part that it struck and leaves the rest to go limp. */
export interface IPhysicalBoneHit {
  /** Where it struck. Default "chest". */
  readonly zone?: "head" | "chest" | "leg";
  /** The hand that goes to the wound while he has life. Default: the nearer one. Name the hand that holds no weapon. */
  readonly hand?: "Left" | "Right";
  readonly position: IPhysicalBoneVector;
  /** Unit direction of the flight. */
  readonly direction: IPhysicalBoneVector;
  /** 1 is a rifle bullet. Default 1. */
  readonly power?: number;
}

/** A body that lies there already: a line from the pelvis to the shoulders. */
export interface IPhysicalBoneTrunk {
  readonly from: Vector3;
  readonly to: Vector3;
}

/** Joint positions of one earlier frame, from {@link PhysicalBoneSimulator3D.capture}. */
export type PhysicalBonePose = ReadonlyMap<HumanoidBone, Vector3>;

export interface IPhysicalBoneSimulator3DOptions {
  /** Height of the ground under (x, z), in world metres. Asked once per joint and step. */
  readonly ground: (x: number, z: number) => number;
  /** Move a joint out of walls and cover, in place. Called once per joint and step. */
  readonly collide?: (point: Vector3) => void;
  /** Bone names of this rig, for each bone that the simulator does not find by itself. */
  readonly bones?: Partial<Record<HumanoidBone, string>>;
  /** Launch velocity in m/s, from a blast or a push. Default (0, 0.15, 0). Over 2 m/s without a hit it is a blast. */
  readonly velocity?: IPhysicalBoneVector;
  readonly hit?: IPhysicalBoneHit;
  /** His joints `previousAge` seconds ago. They give each limb the speed that it had in the clip. */
  readonly previousPose?: PhysicalBonePose;
  /** Default 1/60. */
  readonly previousAge?: number;
  /** 0 to 1: which way he goes over, which knee gives first, how long his legs hold. Default 0.5. */
  readonly seed?: number;
  /** Bodies that he can fall on: the `trunk` of other simulators. */
  readonly bodies?: readonly IPhysicalBoneTrunk[];
  /** Surface height of the water, in world metres. Default none. */
  readonly waterLevel?: number;
  /** Runs after each fixed step, for what falls with him. He rests only when it returns true. */
  readonly onStep?: (step: number) => boolean;

  /** Metres per second squared. Default 9.81. */
  readonly gravity?: number;
  /** Friction of the ground. Default 0.6. */
  readonly friction?: number;
  /** Share of the speed that a joint keeps in one step, in the first second. Default 0.988. */
  readonly airDrag?: number;
  /** Share of the speed that a joint keeps in one step under water. Default 0.9. */
  readonly waterDrag?: number;
  /** Share of the weight that is left under water. Default 0.35. */
  readonly waterWeight?: number;
  /**
   * How much life the hit leaves in him, 0 to 1. At 0 he is limp at once. With more he stays on his legs for a moment, staggers
   * after his balance, holds his wound, sinks, and puts his hands out as he falls. Default 0.
   */
  readonly liveliness?: number;
  /** Seconds until that life is gone. Default 1 to 1.8 times `liveliness`, by `seed`. */
  readonly livelyTime?: number;
  /** How hard the muscles hold the pose of the handover while they fade. 0 is limp at once. Default 1. */
  readonly muscleStrength?: number;
  /** Seconds until the muscles let go. Default 0.15 to 0.45 by `seed`, 0.08 for a hit in the head. */
  readonly muscleTime?: number;
  /** How hard a leg folds under him in the first moments. Default 0.02. */
  readonly kneeFold?: number;
  /** Seconds that the folding lasts. Default 0.45. */
  readonly kneeFoldTime?: number;
  /** Speed in m/s with which the knees give way after a hit. Default 0.55, 0.9 for a hit in the head. */
  readonly kneeGive?: number;
  /** Speed in m/s that a hit with power 1 gives the struck part. Defaults: head 3.4, chest 0.9, leg 3.2. */
  readonly hitSpeed?: Partial<Record<"head" | "chest" | "leg", number>>;
  /** How fast a blast turns him head over heels, in radians per second. Default 7.5. */
  readonly blastSpin?: number;
  /** Largest speed of elbows and hands against the shoulder, m/s. Default 3. */
  readonly maxArmSpeed?: number;
  /** Radians between the shin and the toes of a limp foot. A standing man has about 1.3. Default 0.8. */
  readonly ankleAngle?: number;
  /** Tips over a body that balances on its legs, m/s². 0 lets him sit or kneel. Default 7. */
  readonly toppleAcceleration?: number;
  /** How far the trunk bows forward, as a sine. Default 0.7. */
  readonly spineBend?: number;
  /** How far the trunk leans to a side, as a sine. Default 0.2. */
  readonly spineLean?: number;
  /** How far the shoulders turn against the pelvis, in radians. Default 0.38. */
  readonly spineTwist?: number;
  /** How far the head leaves the line of the chest, in radians. Default 0.65. */
  readonly neckBend?: number;
  /** Flesh in front of and behind the ribs, and how much of the back lies at the sides (0 to 1). Default 0.07, 0.08, 0. */
  readonly chestDepth?: { readonly front?: number; readonly back?: number; readonly side?: number };
  /** Flesh radius in metres (for a thigh of 0.43 m) and weight of the joints. */
  readonly joints?: Partial<
    Record<PhysicalBoneJoint, { readonly radius?: number; readonly mass?: number }>
  >;
  /** Seconds after which he stops in any case. Default 6. */
  readonly maxTime?: number;
}

/** A joint of the falling body. l: where it was on the last step. w: 1 / weight. load: how far the ground pushed it back in this step. */
interface IPoint {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
  readonly w: number;
  radius: number;
  floor: number;
  load: number;
  lies: boolean;
  readonly clearance: number;
}

/** Keeps two joints between a least and a largest distance. hold: how hard his muscles keep the distance of the clip. */
interface ILink {
  readonly a: IPoint;
  readonly b: IPoint;
  readonly least: number;
  readonly most: number;
  readonly from: number;
  readonly hold: number;
  readonly rub: number;
}

interface IFrame {
  readonly side: Vector3;
  readonly up: Vector3;
  readonly ahead: Vector3;
  readonly turn: Quaternion;
  readonly back: Quaternion;
}

/** turn: how far the bone has turned since the handover, in the world. */
interface IPart {
  readonly bone: Bone;
  readonly rest: Quaternion;
  readonly world: Quaternion;
  readonly above: Quaternion;
  readonly start: Vector3;
  readonly now: Vector3;
  readonly turn: Quaternion;
  readonly on?: IPart;
  to?: IPoint;
  axis?: Vector3;
  frame?: IFrame;
  boot?: {
    readonly tip: Vector3;
    readonly ankle: IPoint;
    readonly hip: IPoint;
    readonly other: IPoint;
  };
}

interface ILeg {
  readonly way: number;
  readonly hip: IPoint;
  readonly other: IPoint;
  readonly knee: IPoint;
  readonly foot: IPoint;
}

/** A step to catch his balance. */
/** Where he was hit: on the chest, across, up and ahead of the middle of his shoulders, or a part of the way down a thigh. */
interface IWound {
  readonly arm: number;
  readonly leg?: number;
  readonly at: Vector3;
}

interface IStride {
  readonly leg: ILeg;
  readonly x: number;
  readonly z: number;
  time: number;
}

interface IArm {
  readonly shoulder: IPoint;
  readonly elbow: IPoint;
  readonly hand: IPoint;
}

const OPTIONAL: ReadonlySet<HumanoidBone> = new Set(["Spine", "Neck", "LeftToes", "RightToes"]);
const JOINTS: Readonly<Record<PhysicalBoneJoint, readonly [radius: number, mass: number]>> = {
  hips: [0.14, 5],
  waist: [0.13, 6],
  shoulders: [0.12, 4],
  head: [0.15, 4.5],
  knees: [0.08, 3],
  feet: [0.08, 2],
  elbows: [0.065, 2],
  hands: [0.055, 1.2],
};

const SPELLINGS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Hips", ["hips", "pelvis"]],
  ["Spine", ["spine", "spine01"]],
  ["Chest", ["chest", "spine1", "spine02", "spine2", "spine03"]],
  ["Neck", ["neck", "neck01"]],
  ["Head", ["head"]],
  ["UpperArm", ["upperarm", "arm"]],
  ["LowerArm", ["lowerarm", "forearm"]],
  ["Hand", ["hand", "wrist"]],
  ["UpperLeg", ["upperleg", "thigh", "upleg"]],
  ["LowerLeg", ["lowerleg", "calf", "shin", "leg"]],
  ["Foot", ["foot", "ankle"]],
  ["Toes", ["toes", "toebase", "toe", "ball"]],
]);

function plain(name: string): string {
  return name
    .replace(/^.*[:|]/, "")
    .replace(/^mixamorig\d*/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Names that a side gives a bone: Godot and Mixamo (`LeftFoot`), Unreal (`foot_l`), Blender (`foot.L`). */
function candidates(bone: HumanoidBone): readonly string[] {
  const [, side = "", part = ""] = /^(Left|Right)?(.*)$/.exec(bone) ?? [];
  const names = SPELLINGS.get(part) ?? [];
  const word = side.toLowerCase();
  if (!word) return names;
  return names.flatMap((name) => [word + name, name + word[0], word[0] + name, name + word]);
}

const HUMANOID: readonly HumanoidBone[] = [
  "Hips",
  "Spine",
  "Chest",
  "Neck",
  "Head",
  ...(["Left", "Right"] as const).flatMap((side) =>
    (["UpperArm", "LowerArm", "Hand", "UpperLeg", "LowerLeg", "Foot", "Toes"] as const).map(
      (part): HumanoidBone => `${side}${part}`,
    ),
  ),
];

function resolveBones(
  root: Object3D,
  named: Partial<Record<HumanoidBone, string>> = {},
): Map<HumanoidBone, Bone> {
  const all: Bone[] = [];
  root.traverse((object) => {
    if ((object as Bone).isBone === true) all.push(object as Bone);
  });
  const byName = new Map<string, Bone>();
  for (const bone of all) if (!byName.has(plain(bone.name))) byName.set(plain(bone.name), bone);
  const found = new Map<HumanoidBone, Bone>();
  const missing: string[] = [];
  for (const role of HUMANOID) {
    const name = named[role];
    let bone: Bone | undefined;
    if (name !== undefined) bone = all.find((candidate) => candidate.name === name);
    else
      for (const candidate of candidates(role)) {
        bone = byName.get(candidate);
        if (bone) break;
      }
    if (bone) found.set(role, bone);
    else if (name !== undefined || !OPTIONAL.has(role))
      missing.push(name === undefined ? role : `${role} ('${name}')`);
  }
  if (missing.length)
    throw new Error(
      `PhysicalBoneSimulator3D: no bone for ${missing.join(", ")}. Name them in the bones option. Available bones: ${all.map((bone) => bone.name || "(unnamed)").join(", ") || "(none)"}.`,
    );
  return found;
}

function finite(name: string, value: number, least = Number.NEGATIVE_INFINITY): number {
  if (!Number.isFinite(value) || value < least)
    throw new Error(
      `PhysicalBoneSimulator3D.${name} must be ${least === 0 ? "a finite, non-negative number" : "finite"}.`,
    );
  return value;
}

function length(a: IPoint, b: IPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function kick(p: IPoint, x: number, y: number, z: number): void {
  p.lx -= x * STEP;
  p.ly -= y * STEP;
  p.lz -= z * STEP;
}

function shift(p: IPoint, v: Vector3, by: number): void {
  p.x += v.x * by;
  p.y += v.y * by;
  p.z += v.z * by;
}

function clamp(value: number, least: number, most: number): number {
  return Math.max(least, Math.min(most, value));
}

function frame(): IFrame {
  return {
    side: new Vector3(),
    up: new Vector3(),
    ahead: new Vector3(),
    turn: new Quaternion(),
    back: new Quaternion(),
  };
}

const basis = new Matrix4();
function spun(f: IFrame): Quaternion {
  return f.turn.setFromRotationMatrix(basis.makeBasis(f.side, f.up, f.ahead));
}

/**
 * A ragdoll: a character goes limp in the pose of its clip, crumples, falls and rests on the ground.
 *
 * Fourteen joints with flesh and weight, held together by the limits of a human body: knees and
 * spine bend one way, the neck and the ankles go limp, arms do not whip, and nobody rests on his
 * knees with his rear in the air. It needs no physics backend. The bones are found by their Godot,
 * Mixamo, Unreal or Blender names; `bones` names the others. Stop the animation mixer at the
 * handover, then call {@link step} once per frame until it returns true.
 *
 * The defaults are tuned for a rifle hit on a grown man. Every one is a named option.
 *
 * @situation a dead character goes limp and falls as a ragdoll
 * @situation ragdoll physics for a shot soldier or enemy
 * @situation a body crumples when it dies instead of playing a canned death clip
 * @situation an explosion throws a character through the air
 * @constraint humanoid skeletons only; stop the AnimationMixer before the first step
 * @constraint CPU, fixed 1/60 s step; ground and collide run once per joint and step
 * @override liveliness, livelyTime: a man who is not dead at once staggers and sinks before he falls
 * @override velocity, hit, seed, muscleStrength, muscleTime, kneeFold, kneeGive, hitSpeed, blastSpin, friction, gravity
 * @override spineBend, spineLean, spineTwist, neckBend, ankleAngle, maxArmSpeed, toppleAcceleration, chestDepth, joints
 * @example
 * import { PhysicalBoneSimulator3D } from "@threenative/core";
 * const ragdoll = new PhysicalBoneSimulator3D(soldier, {
 *   ground: (x, z) => terrain.heightAt(x, z),
 *   hit: { zone: "chest", position: point, direction: ray.direction },
 *   seed: Math.random(),
 * });
 * const atRest = ragdoll.step(dt); // each frame in update(ctx, dt), until it returns true
 */
export class PhysicalBoneSimulator3D {
  /** The pelvis in world space, for culling and a contact shadow. */
  readonly center: Vector3;
  /** His trunk, for the `bodies` option of the next one who falls here. */
  readonly trunk: IPhysicalBoneTrunk;
  readonly #hips: Bone;
  readonly #hipsStart: Vector3;
  readonly #parts: IPart[] = [];
  readonly #points: IPoint[] = [];
  readonly #links: ILink[] = [];
  readonly #legs: readonly [ILeg, ILeg];
  readonly #arms: readonly [IArm, IArm];
  readonly #waist: IPoint;
  readonly #head: IPoint;
  readonly #pelvis = frame();
  readonly #chest = frame();
  readonly #seat: Vector3;
  readonly #size: number;
  readonly #first: boolean;
  readonly #upright: boolean;
  readonly #folded: number;
  readonly #strength: number;
  readonly #mass: number;
  readonly #seen: Float64Array;
  readonly #depth: { readonly front: number; readonly back: number; readonly side: number };
  readonly #waistRadius: number;
  readonly #shoulderRadius: number;
  readonly #flesh = 0.15;
  readonly #options: IPhysicalBoneSimulator3DOptions;
  readonly #gravity: number;
  readonly #friction: number;
  readonly #airDrag: number;
  readonly #waterDrag: number;
  readonly #waterWeight: number;
  readonly #water: number;
  readonly #muscle: number;
  readonly #fold: number;
  readonly #foldTime: number;
  #give = 0;
  readonly #armSpeed: number;
  readonly #ankle: number;
  readonly #topple: number;
  readonly #bend: number;
  readonly #lean: number;
  readonly #twist: number;
  readonly #neck: number;
  readonly #vigor: number;
  readonly #lifeTime: number;
  /** How long each leg is while it carries him, and how high his hips were: he does not get up from there. */
  readonly #stance: [number, number];
  readonly #height: number;
  readonly #heading: number;
  #stride: IStride | undefined;
  #stepped: ILeg | undefined;
  #wound: IWound | undefined;
  /** He went down: he does not get up again. */
  #down = false;
  #cap: number;
  #elapsed = 0;
  /** When the last push came. */
  #pushed = 0;
  #quiet = 0;
  /** Steps that he has balanced on his knees, and the way that he is pushed over then. */
  #propped = 0;
  /** A leg that balances in the air, and for how many steps. */
  #hanging: ILeg | undefined;
  #hung = 0;
  readonly #over = new Vector3();
  #debt = 0;
  readonly #aim = new Vector3();
  readonly #thigh = new Vector3();
  readonly #shin = new Vector3();
  readonly #plane = new Vector3();
  readonly #fore = new Vector3();
  readonly #probe = new Vector3();
  readonly #arm = new Vector3();
  readonly #shank = new Vector3();
  readonly #q = new Quaternion();
  readonly #above = new Quaternion();
  readonly #inverse = new Matrix4();

  /** Where the joints are now. Take it one frame before the handover and pass it as `previousPose`. */
  static capture(
    root: Object3D,
    bones?: Partial<Record<HumanoidBone, string>>,
  ): Map<HumanoidBone, Vector3> {
    root.updateWorldMatrix(true, true);
    const pose = new Map<HumanoidBone, Vector3>();
    for (const [role, bone] of resolveBones(root, bones))
      pose.set(role, new Vector3().setFromMatrixPosition(bone.matrixWorld));
    return pose;
  }

  constructor(root: Object3D, options: IPhysicalBoneSimulator3DOptions) {
    if (typeof options?.ground !== "function")
      throw new Error("PhysicalBoneSimulator3D.ground must be a function (x, z) => height.");
    this.#options = options;
    const { ground, hit, previousPose, velocity = { x: 0, y: 0.15, z: 0 } } = options;
    const previousAge = finite("previousAge", options.previousAge ?? STEP);
    if (!(previousAge > 0))
      throw new Error("PhysicalBoneSimulator3D.previousAge must be positive.");
    const seed = finite("seed", options.seed ?? 0.5);
    for (const axis of ["x", "y", "z"] as const) finite(`velocity.${axis}`, velocity[axis]);
    if (hit)
      for (const axis of ["x", "y", "z"] as const) {
        finite(`hit.position.${axis}`, hit.position[axis]);
        finite(`hit.direction.${axis}`, hit.direction[axis]);
      }
    this.#gravity = finite("gravity", options.gravity ?? 9.81, 0);
    this.#friction = finite("friction", options.friction ?? 0.6, 0);
    this.#airDrag = finite("airDrag", options.airDrag ?? 0.988, 0);
    this.#waterDrag = finite("waterDrag", options.waterDrag ?? 0.9, 0);
    this.#waterWeight = finite("waterWeight", options.waterWeight ?? 0.35, 0);
    this.#water =
      options.waterLevel === undefined
        ? Number.NEGATIVE_INFINITY
        : finite("waterLevel", options.waterLevel);
    this.#muscle = finite("muscleStrength", options.muscleStrength ?? 1, 0);
    this.#fold = finite("kneeFold", options.kneeFold ?? 0.02, 0);
    this.#foldTime = finite("kneeFoldTime", options.kneeFoldTime ?? 0.45, 0);
    this.#armSpeed = finite("maxArmSpeed", options.maxArmSpeed ?? 3, 0);
    this.#ankle = finite("ankleAngle", options.ankleAngle ?? 0.8, 0);
    this.#topple = finite("toppleAcceleration", options.toppleAcceleration ?? 7, 0);
    this.#bend = finite("spineBend", options.spineBend ?? 0.7, 0);
    this.#lean = finite("spineLean", options.spineLean ?? 0.2, 0);
    this.#twist = finite("spineTwist", options.spineTwist ?? 0.38, 0);
    this.#neck = finite("neckBend", options.neckBend ?? 0.65, 0);
    this.#vigor = Math.min(1, finite("liveliness", options.liveliness ?? 0, 0));
    this.#lifeTime = this.#vigor
      ? finite("livelyTime", options.livelyTime ?? this.#vigor * (1 + 0.8 * seed), 0)
      : 0;
    this.#pushed = this.#lifeTime;
    this.#cap = finite("maxTime", options.maxTime ?? 6, 0) + this.#lifeTime;
    const { front = 0.07, back = 0.08, side = 0 } = options.chestDepth ?? {};
    this.#depth = {
      front: finite("chestDepth.front", front, 0),
      back: finite("chestDepth.back", back, 0),
      side: finite("chestDepth.side", side, 0),
    };

    root.updateWorldMatrix(true, true);
    const bones = resolveBones(root, options.bones);
    const joint = (role: HumanoidBone) => bones.get(role) as Bone;
    const spot = (role: HumanoidBone) =>
      new Vector3().setFromMatrixPosition(joint(role).matrixWorld);
    const hips = joint("Hips");
    this.#hips = hips;
    this.#hipsStart = hips.position.clone();
    const size = spot("LeftUpperLeg").distanceTo(spot("LeftLowerLeg")) / REFERENCE_THIGH;
    if (!(size > 0)) throw new Error("PhysicalBoneSimulator3D: the upper leg has no length.");
    this.#size = size;
    const launch = new Vector3(velocity.x, velocity.y, velocity.z);
    const blast = !hit && Math.hypot(launch.x, launch.y, launch.z) > 2;

    const particle = (role: HumanoidBone, kind: PhysicalBoneJoint, off?: Vector3): IPoint => {
      const p = spot(role);
      const was = blast ? undefined : previousPose?.get(role);
      // His own speed in the clip, and the launch when there is none. A shot man does not get up.
      const v = was
        ? new Vector3().subVectors(p, was).divideScalar(previousAge).clampLength(0, 6)
        : launch;
      const vy = was ? Math.min(0, v.y) : v.y;
      if (off) p.add(off);
      const [radius, mass] = JOINTS[kind];
      const own = options.joints?.[kind];
      const weight = finite(`joints.${kind}.mass`, own?.mass ?? mass);
      if (!(weight > 0))
        throw new Error(`PhysicalBoneSimulator3D.joints.${kind}.mass must be positive.`);
      const point: IPoint = {
        x: p.x,
        y: p.y,
        z: p.z,
        lx: p.x - v.x * STEP,
        ly: p.y - vy * STEP,
        lz: p.z - v.z * STEP,
        w: 1 / weight,
        radius: finite(`joints.${kind}.radius`, own?.radius ?? radius, 0) * size,
        floor: 0,
        load: 0,
        lies: false,
        clearance: p.y - finite("ground(x, z)", ground(p.x, p.z)),
      };
      this.#points.push(point);
      return point;
    };
    const hipL = particle("LeftUpperLeg", "hips");
    const hipR = particle("RightUpperLeg", "hips");
    const waist = particle("Chest", "waist");
    // The joint of the head is at the top of the neck. What lies on the sand is the skull.
    const skull = bones.has("Neck")
      ? spot("Head")
          .sub(spot("Neck"))
          .setLength(0.11 * size)
      : undefined;
    const armL = particle("LeftUpperArm", "shoulders");
    const armR = particle("RightUpperArm", "shoulders");
    const head = particle("Head", "head", skull);
    const kneeL = particle("LeftLowerLeg", "knees");
    const kneeR = particle("RightLowerLeg", "knees");
    const footL = particle("LeftFoot", "feet");
    const footR = particle("RightFoot", "feet");
    const elbowL = particle("LeftLowerArm", "elbows");
    const elbowR = particle("RightLowerArm", "elbows");
    const handL = particle("LeftHand", "hands");
    const handR = particle("RightHand", "hands");
    this.#waist = waist;
    this.#head = head;
    this.#waistRadius = waist.radius;
    this.#shoulderRadius = armL.radius;
    this.#legs = [
      { way: 1, hip: hipL, other: hipR, knee: kneeL, foot: footL },
      { way: -1, hip: hipR, other: hipL, knee: kneeR, foot: footR },
    ];
    this.#arms = [
      { shoulder: armL, elbow: elbowL, hand: handL },
      { shoulder: armR, elbow: elbowR, hand: handR },
    ];
    this.#connect();

    // The burst of a shell turns him head over heels about his middle. In water the water holds his legs.
    const points = this.#points;
    if (blast) {
      const lean = new Vector3(launch.x, 0, launch.z);
      if (lean.lengthSq() < 0.01)
        lean.set(0, 0, -1).applyQuaternion(hips.getWorldQuaternion(new Quaternion()));
      lean.normalize();
      const middle = points.reduce((sum, p) => sum + p.y, 0) / points.length;
      const wet = ground(hipL.x, hipL.z) < this.#water;
      const spin = wet
        ? 0
        : finite("blastSpin", options.blastSpin ?? 7.5) * Math.min(1, launch.y / 4);
      for (const p of points)
        kick(p, lean.x * spin * (p.y - middle), 0, lean.z * spin * (p.y - middle));
    }
    // Which way a body goes over, and which knee gives first, differs from man to man.
    const first = Math.sin(seed * 77) > 0;
    this.#first = first;
    if (hit) this.#strike(hit);
    for (const [f, l, r, way] of [
      [this.#pelvis, hipL, hipR, 1],
      [this.#chest, armL, armR, -1],
    ] as const) {
      this.#face(f, l, r, way);
      f.back.copy(spun(f)).invert();
      f.turn.identity();
    }
    if (hit) {
      this.#give = finite("kneeGive", options.kneeGive ?? (hit.zone === "head" ? 0.9 : 0.55));
      if (this.#lifeTime) this.#wound = this.#woundOf(hit);
      else this.#buckle();
    }
    this.#strength = finite(
      "muscleTime",
      options.muscleTime ?? (blast ? 0 : hit?.zone === "head" ? 0.08 : 0.15 + 0.3 * seed),
      0,
    );
    // One leg folds more than the other and stays bent.
    this.#folded = (0.5 + 0.2 * seed) * size;
    this.#upright = hit !== undefined && hipL.y - ground(hipL.x, hipL.z) > 0.4;
    this.#stance = [length(hipL, footL), length(hipR, footR)];
    this.#height = Math.min(
      (hipL.y + hipR.y - footL.y - footR.y) / 2 + Math.abs(footL.y - footR.y) / 2,
      0.95 * (length(hipL, kneeL) + length(kneeL, footL)),
    );
    this.#heading = Math.atan2(this.#pelvis.side.x, this.#pelvis.side.z);
    // A runner is hit with one foot in the air: it comes down first.
    if (this.#lifeTime)
      for (const leg of this.#legs)
        if (leg.foot.clearance > leg.foot.radius + 0.08 * size && !this.#stride)
          this.#stride = { leg, x: leg.foot.x, z: leg.foot.z, time: 0.4 };
    this.#mass = points.reduce((sum, p) => sum + 1 / p.w, 0);
    this.#seen = new Float64Array(3 * points.length);

    // The bones, from the pelvis out. Everything they need is read once, here.
    const part = (
      role: HumanoidBone,
      on: IPart | undefined,
      to?: IPoint,
      turned?: IFrame,
    ): IPart => {
      const bone = joint(role);
      const start = spot(role);
      const made: IPart = {
        bone,
        rest: bone.quaternion.clone(),
        world: bone.getWorldQuaternion(new Quaternion()),
        above: bone.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion(),
        start,
        now: start.clone(),
        turn: new Quaternion(),
        ...(on ? { on } : {}),
      };
      if (turned) made.frame = turned;
      else if (to) {
        made.to = to;
        made.axis = new Vector3(to.x, to.y, to.z).sub(start).normalize();
      }
      this.#parts.push(made);
      return made;
    };
    const base = part("Hips", undefined, undefined, this.#pelvis);
    const spine = bones.has("Spine") ? part("Spine", base) : base;
    const ribs = part("Chest", spine, undefined, this.#chest);
    if (bones.has("Neck")) part("Neck", ribs, head);
    for (const [i, name] of (["Left", "Right"] as const).entries()) {
      const { knee, foot, hip, other } = this.#legs[i] as ILeg;
      const { elbow, hand } = this.#arms[i] as IArm;
      const boot = part(
        `${name}Foot`,
        part(`${name}LowerLeg`, part(`${name}UpperLeg`, base, knee), foot),
      );
      // From the ankle to the end of the sole.
      if (bones.has(`${name}Toes`))
        boot.boot = {
          tip: spot(`${name}Toes`).sub(boot.start).multiplyScalar(1.6),
          ankle: foot,
          hip,
          other,
        };
      part(`${name}LowerArm`, part(`${name}UpperArm`, ribs, elbow), hand);
    }
    this.#seat = base.start
      .clone()
      .sub(new Vector3(hipL.x + hipR.x, hipL.y + hipR.y, hipL.z + hipR.z).divideScalar(2));
    this.center = base.start.clone();
    this.trunk = {
      from: this.center,
      to: new Vector3((armL.x + armR.x) / 2, (armL.y + armR.y) / 2, (armL.z + armR.z) / 2),
    };
  }

  /** How much life is left in him now, 0 to 1: time for the game to let go of his weapon, or to end a cry. */
  get life(): number {
    const spent = this.#lifeTime ? this.#elapsed / this.#lifeTime : 1;
    return spent < 1 ? (0.4 + 0.6 * this.#vigor) * (1 - spent * spent) : 0;
  }

  /** True when he lies still. */
  get settled(): boolean {
    return this.#quiet >= 10 || this.#elapsed >= this.#cap;
  }

  /** Move the body `dt` seconds on and write the bones. Returns true when he lies still. */
  step(dt: number): boolean {
    finite("step(dt)", dt, 0);
    if (this.settled) return true;
    this.#debt += dt;
    while (this.#debt >= STEP && !this.settled) {
      this.#simulate();
      this.#debt -= STEP;
    }
    this.#draw();
    return this.settled;
  }

  /** Push the body with `velocity` (m/s) near `position` and let it move again. */
  applyImpulse(velocity: IPhysicalBoneVector, position: IPhysicalBoneVector): void {
    const { x, y, z } = position;
    for (const p of this.#points) {
      const near = 1 / (1 + 9 * ((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2));
      kick(p, velocity.x * near, velocity.y * near, velocity.z * near);
    }
    this.#quiet = 0;
    this.#pushed = this.#elapsed;
    this.#cap = this.#elapsed + 4;
  }

  /** Give the bones back the pose of the handover, for a replay or a respawn. */
  reset(): void {
    this.#hips.position.copy(this.#hipsStart);
    for (const { bone, rest } of this.#parts) bone.quaternion.copy(rest);
  }

  #link(
    a: IPoint,
    b: IPoint,
    least?: number,
    most = Number.POSITIVE_INFINITY,
    hold = 0,
    rub = 0,
  ): void {
    const from = length(a, b);
    this.#links.push({
      a,
      b,
      least: least === undefined ? from : least * this.#size,
      most: least === undefined ? from : Math.max(from, most * this.#size),
      from,
      hold: hold * this.#muscle,
      rub,
    });
  }

  #connect(): void {
    const [legL, legR] = this.#legs;
    const [armL, armR] = this.#arms;
    const waist = this.#waist;
    const head = this.#head;
    for (const [a, b] of [
      [legL.hip, legR.hip],
      [legL.hip, waist],
      [legR.hip, waist],
      [armL.shoulder, armR.shoulder],
      [armL.shoulder, waist],
      [armR.shoulder, waist],
      [armL.shoulder, head],
      [armR.shoulder, head],
    ] as const)
      this.#link(a, b);
    // The two halves of the trunk against each other: bend and twist.
    this.#link(legL.hip, armL.shoulder, 0.38, 0.55, 0.25);
    this.#link(legR.hip, armR.shoulder, 0.38, 0.55, 0.25);
    this.#link(legL.hip, armR.shoulder, 0.42, 0.6, 0.25);
    this.#link(legR.hip, armL.shoulder, 0.42, 0.6, 0.25);
    this.#link(head, waist, 0.36, 0.53, 0.2);
    const far = Number.POSITIVE_INFINITY;
    for (const [{ hip, knee, foot }, { shoulder, elbow, hand }] of [
      [legL, armL],
      [legR, armR],
    ] as const) {
      this.#link(hip, knee, undefined, far, 0, 0.12);
      this.#link(knee, foot, undefined, far, 0, 0.06);
      this.#link(shoulder, elbow, undefined, far, 0, 0.08);
      this.#link(elbow, hand, undefined, far, 0, 0.06);
      this.#link(hip, foot, 0.36, far, 0.12);
      this.#link(shoulder, hand, 0.16);
      // Closer than this he comes to rest on his knees, with his rear in the air.
      this.#link(shoulder, knee, 0.58);
      this.#link(shoulder, foot, 0.62);
      this.#link(waist, elbow, 0.2);
      this.#link(waist, hand, 0.18);
      this.#link(waist, foot, 0.34);
    }
    this.#link(legL.knee, legR.knee, 0.17);
    this.#link(legL.foot, legR.foot, 0.13);
    this.#link(armL.hand, armR.hand, 0.1);
  }

  #strike(hit: IPhysicalBoneHit): void {
    const power = Math.min(1.2, 0.4 + 0.6 * finite("hit.power", hit.power ?? 1, 0));
    const { position, direction } = hit;
    const blow = (p: IPoint, speed: number) =>
      kick(
        p,
        direction.x * speed * power,
        direction.y * speed * power,
        direction.z * speed * power,
      );
    const near = (a: IPoint, b: IPoint) =>
      (a.x - position.x) ** 2 + (a.z - position.z) ** 2 <
      (b.x - position.x) ** 2 + (b.z - position.z) ** 2;
    const speed = this.#options.hitSpeed ?? {};
    if (hit.zone === "head") blow(this.#head, finite("hitSpeed.head", speed.head ?? 3.4));
    else if (hit.zone === "leg") {
      // The struck leg is swept from under him: his weight carries on over it.
      const [left, right] = this.#legs;
      const { knee, foot } = near(left.knee, right.knee) ? left : right;
      const swept = finite("hitSpeed.leg", speed.leg ?? 3.2);
      blow(knee, swept);
      blow(foot, swept / 2);
    } else {
      // Through the chest: one shoulder goes back and the trunk twists.
      const [left, right] = this.#arms;
      const struck = finite("hitSpeed.chest", speed.chest ?? 0.9);
      blow(near(left.shoulder, right.shoulder) ? left.shoulder : right.shoulder, struck);
      blow(this.#head, struck / 3);
    }
  }

  #woundOf({ zone, hand, position: { x, y, z } }: IPhysicalBoneHit): IWound {
    const { side, up, ahead } = this.#chest;
    const [{ shoulder: l }, { shoulder: r }] = this.#arms;
    const size = this.#size;
    const at = new Vector3(x - (l.x + r.x) / 2, y - (l.y + r.y) / 2, z - (l.z + r.z) / 2);
    const across = at.dot(side);
    const arm = hand ? (hand === "Left" ? 0 : 1) : across > 0 ? 0 : 1;
    if (zone === "leg") {
      const [left, right] = this.#legs;
      const near = ({ knee }: ILeg) => Math.hypot(knee.x - x, knee.z - z);
      const leg = near(left) < near(right) ? 0 : 1;
      const { hip, knee } = this.#legs[leg] as ILeg;
      // A hand reaches the thigh, not the shin.
      return { arm, leg, at: at.setX(clamp((hip.y - y) / (hip.y - knee.y || 1), 0.25, 0.7)) };
    }
    // He holds the front of his chest: a hand does not reach his back.
    return {
      arm,
      at: at.set(
        clamp(across, -0.12 * size, 0.12 * size),
        clamp(at.dot(up), -0.35 * size, -0.05 * size),
        clamp(at.dot(ahead), 0.12 * size, 0.16 * size),
      ),
    };
  }

  /** Across to the left, up, ahead. waistUp: the waist lies above the pair (pelvis) or under it (shoulders). */
  #face(f: IFrame, l: IPoint, r: IPoint, waistUp: number): void {
    const waist = this.#waist;
    f.side.set(l.x - r.x, l.y - r.y, l.z - r.z).normalize();
    f.up
      .set(waist.x - (l.x + r.x) / 2, waist.y - (l.y + r.y) / 2, waist.z - (l.z + r.z) / 2)
      .multiplyScalar(waistUp);
    f.ahead.crossVectors(f.side, f.up).normalize();
    f.up.crossVectors(f.ahead, f.side);
  }

  /** Move the outer end of a limb one way and what it hangs on the other way, by their weights. */
  #swing(outer: IPoint, along: Vector3, by: number, ...inner: readonly IPoint[]): void {
    let share = 0;
    for (const p of inner) share += p.w;
    share /= inner.length;
    shift(outer, along, (by * outer.w) / (outer.w + share));
    for (const p of inner) shift(p, along, (-by * share) / (outer.w + share));
  }

  /** The spine bows forward, hardly backward, leans and twists a little. The head stays in a cone about it. */
  #limitTrunk(firm: number): void {
    const [{ hip: hipL }, { hip: hipR }] = this.#legs;
    const [{ shoulder: armL }, { shoulder: armR }] = this.#arms;
    const waist = this.#waist;
    const head = this.#head;
    const { side, ahead } = this.#pelvis;
    const nx = (armL.x + armR.x) / 2;
    const fore = this.#fore.set(
      nx - waist.x,
      (armL.y + armR.y) / 2 - waist.y,
      (armL.z + armR.z) / 2 - waist.z,
    );
    const spine = fore.length();
    const front = fore.dot(ahead);
    const arch = -0.25 * spine - front;
    // The waist goes back between the shoulders and the pelvis. Moving those two against each other would tip the pelvis and arch him more.
    if (arch > 0) this.#swing(waist, ahead, -arch * 0.5 * firm, armL, armR, hipL, hipR);
    else if (front > this.#bend * spine)
      this.#swing(waist, ahead, (front - this.#bend * spine) * 0.5, armL, armR, hipL, hipR);
    const lateral = fore.dot(side);
    const tilt = lateral - clamp(lateral, -this.#lean * spine, this.#lean * spine);
    if (tilt) this.#swing(waist, side, tilt * 0.5, armL, armR, hipL, hipR);
    // The shoulders turn against the pelvis about the spine.
    const ax = armL.x - armR.x;
    const ay = armL.y - armR.y;
    const az = armL.z - armR.z;
    const turned = Math.atan2(
      ax * ahead.x + ay * ahead.y + az * ahead.z,
      ax * side.x + ay * side.y + az * side.z,
    );
    const wrung = turned - clamp(turned, -this.#twist, this.#twist);
    const plane = this.#plane;
    if (wrung) {
      // Along ahead for the hips, and for the shoulders along the way that they face.
      plane.copy(side).multiplyScalar(-Math.sin(turned)).addScaledVector(ahead, Math.cos(turned));
      const top = (Math.hypot(ax, ay, az) / 2) * wrung * 0.3;
      const low = (length(hipL, hipR) / 2) * wrung * 0.3;
      shift(armL, plane, -top);
      shift(armR, plane, top);
      shift(hipL, ahead, low);
      shift(hipR, ahead, -low);
    }
    const mx = (armL.x + armR.x) / 2;
    const my = (armL.y + armR.y) / 2;
    const mz = (armL.z + armR.z) / 2;
    const line = this.#thigh.set(mx - waist.x, my - waist.y, mz - waist.z).normalize();
    const nape = this.#shin.set(head.x - mx, head.y - my, head.z - mz);
    const neck = nape.length();
    const bent = nape.dot(line);
    if (bent < Math.cos(this.#neck) * neck) {
      plane.copy(nape).addScaledVector(line, -bent);
      const across = plane.length() || 1;
      const aim = this.#aim
        .copy(line)
        .multiplyScalar(Math.cos(this.#neck) * neck)
        .addScaledVector(plane, (Math.sin(this.#neck) * neck) / across)
        .sub(nape);
      this.#swing(head, aim, 0.6, armL, armR);
    }
  }

  /**
   * A thigh opens 38 degrees out, 22 in and 15 behind the pelvis. A knee is a hinge: it folds back and not forward.
   * The thigh turns 40 degrees each way in the hip, so a bent shin swings to the side. A straight knee does not bend that way.
   */
  #limitLeg({ way, hip, other, knee, foot }: ILeg, firm: number): void {
    const { side, ahead, up } = this.#pelvis;
    const plane = this.#plane;
    const fore = this.#fore;
    const thigh = this.#thigh.set(knee.x - hip.x, knee.y - hip.y, knee.z - hip.z);
    const long = thigh.length();
    const out = thigh.dot(side) * way;
    const behind = -thigh.dot(ahead) - 0.26 * long;
    if (behind > 0) this.#swing(knee, ahead, behind * 0.5 * firm, hip, other);
    const excess = out - clamp(out, -0.38 * long, 0.62 * long);
    if (excess) this.#swing(knee, side, -excess * way * 0.5 * firm, hip, other);
    thigh.set(knee.x - hip.x, knee.y - hip.y, knee.z - hip.z).normalize();
    plane.copy(side).addScaledVector(thigh, -side.dot(thigh)).normalize();
    fore.crossVectors(plane, thigh).negate();
    const shin = this.#shin.set(foot.x - knee.x, foot.y - knee.y, foot.z - knee.z);
    const down = shin.length();
    const aside = shin.dot(plane);
    const forward = shin.dot(fore);
    const turn = 0.1 * down + 0.85 * Math.max(0, -forward);
    const skew = aside - clamp(aside, -turn, turn);
    const over = Math.max(0, forward - 0.02 * down);
    // A thigh in line with the trunk stretches its muscle, and the knee cannot fold far: a man on his belly does not keep his shins up.
    const near = length(hip, foot);
    const short = (0.36 + 0.3 * clamp(-2.5 * thigh.dot(up) - 1.25, 0, 1)) * this.#size - near;
    if (short > 0) {
      const aim = this.#aim.set(foot.x - hip.x, foot.y - hip.y, foot.z - hip.z).divideScalar(near);
      this.#swing(foot, aim, short * 0.3 * firm, knee);
    }
    if (skew) this.#swing(foot, plane, -skew * 0.6 * firm, knee);
    if (over) this.#swing(foot, fore, -over * 0.6 * firm, knee);
  }

  /**
   * The limits, without a push or a turn of the whole body. A limit moves a limb against the part that it hangs on, and that leaves a turn behind:
   * taken as it is, it feeds itself, and a dead man whirls round. So the turn of the whole body is measured and taken out again.
   */
  #confine(): void {
    const points = this.#points;
    const seen = this.#seen;
    let i = 0;
    for (const p of points) {
      seen[i++] = p.x;
      seen[i++] = p.y;
      seen[i++] = p.z;
    }
    const [left, right] = this.#legs;
    // The clip can hold a limb outside of its limits. It comes in within a third of a second, not in one step.
    const firm = Math.min(1, 0.05 + this.#elapsed * 3);
    this.#face(this.#pelvis, left.hip, right.hip, 1);
    this.#limitTrunk(firm);
    this.#limitLeg(left, firm);
    this.#limitLeg(right, firm);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let mx = 0;
    let my = 0;
    let mz = 0;
    i = 0;
    for (const p of points) {
      const m = 1 / p.w / this.#mass;
      cx += m * p.x;
      cy += m * p.y;
      cz += m * p.z;
      mx += m * (p.x - (seen[i++] as number));
      my += m * (p.y - (seen[i++] as number));
      mz += m * (p.z - (seen[i++] as number));
    }
    let lx = 0;
    let ly = 0;
    let lz = 0;
    let xx = 0;
    let yy = 0;
    let zz = 0;
    let xy = 0;
    let xz = 0;
    let yz = 0;
    i = 0;
    for (const p of points) {
      const m = 1 / p.w;
      const x = p.x - cx;
      const y = p.y - cy;
      const z = p.z - cz;
      const a = p.x - (seen[i++] as number) - mx;
      const b = p.y - (seen[i++] as number) - my;
      const c = p.z - (seen[i++] as number) - mz;
      lx += m * (y * c - z * b);
      ly += m * (z * a - x * c);
      lz += m * (x * b - y * a);
      xx += m * (y * y + z * z);
      yy += m * (x * x + z * z);
      zz += m * (x * x + y * y);
      xy -= m * x * y;
      xz -= m * x * z;
      yz -= m * y * z;
    }
    // The turn that the limits gave him: his inertia solved for it.
    const p0 = yy * zz - yz * yz;
    const p1 = xz * yz - xy * zz;
    const p2 = xy * yz - xz * yy;
    const det = xx * p0 + xy * p1 + xz * p2;
    if (!(det > 1e-9)) return;
    const wx = (p0 * lx + p1 * ly + p2 * lz) / det;
    const wy = (p1 * lx + (xx * zz - xz * xz) * ly + (xy * xz - xx * yz) * lz) / det;
    const wz = (p2 * lx + (xy * xz - xx * yz) * ly + (xx * yy - xy * xy) * lz) / det;
    // Hips on the ground cannot roll with it: taken out there, the roll holds a leg in the air. He still must not whirl.
    const roll = left.hip.lies || right.hip.lies ? 0 : 1;
    for (const p of points) {
      const x = p.x - cx;
      const y = p.y - cy;
      const z = p.z - cz;
      p.x -= mx + wy * z - roll * wz * y;
      p.y -= my + roll * (wz * x - wx * z);
      p.z -= mz + roll * wx * y - wy * x;
    }
  }

  /** He comes to lie on the other body, or slides off at its side. He is not thrown off. */
  #lieOn(p: IPoint, { from, to }: IPhysicalBoneTrunk): void {
    const x = to.x - from.x;
    const y = to.y - from.y;
    const z = to.z - from.z;
    const along = (p.x - from.x) * x + (p.y - from.y) * y + (p.z - from.z) * z;
    const k = clamp(along / (x * x + y * y + z * z || 1), 0, 1);
    const ox = p.x - from.x - k * x;
    const oy = p.y - from.y - k * y;
    const oz = p.z - from.z - k * z;
    const d = Math.hypot(ox, oy, oz);
    const gap = this.#flesh + p.radius - d;
    if (gap <= 0 || d <= 1e-4) return;
    const by = Math.min(gap, 0.03) / d;
    p.x += ox * by;
    p.y += Math.max(0, oy) * by;
    p.z += oz * by;
    p.load += Math.max(0, oy) * by;
    p.lies = true;
  }

  /** His knees give way, one before the other. */
  #buckle(): void {
    const { ahead } = this.#pelvis;
    for (const [i, { knee }] of this.#legs.entries()) {
      const give = this.#give * ((i === 0) === this.#first ? 1 : 0.45);
      kick(knee, ahead.x * give, 0, ahead.z * give);
    }
    this.#give = 0;
  }

  /** A man who sank down with life in him can end with his chest up, on his arms or on a leg under him. */
  #sits(): boolean {
    if (!this.#lifeTime) return false;
    const { ground } = this.#options;
    const [{ shoulder: l }, { shoulder: r }] = this.#arms;
    return (l.y + r.y) / 2 - ground((l.x + r.x) / 2, (l.z + r.z) / 2) > 0.26 * this.#size;
  }

  /**
   * Nobody balances on dead legs. A man who squats or sits still goes over, to one side and backward.
   * One who fell forward over his knees slides off them.
   */
  #tipOver(seat: number, lay: boolean): void {
    const [{ hip: hipL }, { hip: hipR }] = this.#legs;
    const [{ shoulder: armL }, { shoulder: armR }] = this.#arms;
    const head = this.#head;
    const sits = this.#sits();
    if (this.#elapsed <= 0.2 || this.life > 0.15) return;
    if (seat <= (lay && !sits ? 0.24 : 0) || seat >= 0.8) return;
    const drift = Math.hypot(
      head.x - head.lx - hipL.x + hipL.lx,
      head.z - head.lz - hipL.z + hipL.lz,
    );
    if (drift >= 1.2 * STEP) return;
    const { side, ahead } = this.#pelvis;
    const way = this.#first ? 1 : -1;
    const slides = lay && !sits;
    const back = slides ? 0 : 0.5;
    const tip = this.#topple * STEP * ((slides ? 0.5 : 1) + this.#propped / 10);
    // The way stays the same once he is stuck: a push that turns with him spins him on his knees.
    if (!this.#propped)
      this.#over.set(side.x * way - ahead.x * back, 0, side.z * way - ahead.z * back);
    const { x, z } = this.#over;
    for (const p of slides ? [hipL, hipR] : [armL, armR, head]) kick(p, x * tip, 0, z * tip);
  }

  /**
   * What a living man does about his fall. His trunk stays over his hips and he bows over the wound. When his weight runs away from
   * his feet, he steps after it, each time a little too short. When he goes down, his hands go out.
   */
  #live(life: number, seat: number): void {
    const { ground } = this.#options;
    const size = this.#size;
    const wound = this.#wound;
    const [left, right] = this.#legs;
    const { hip: hipL } = left;
    const { hip: hipR } = right;
    const [{ shoulder: armL }, { shoulder: armR }] = this.#arms;
    const { side, ahead } = this.#pelvis;
    this.#face(this.#pelvis, hipL, hipR, 1);
    const top = [armL, armR, this.#head];
    const low = [hipL, hipR, this.#waist];
    // Where his weight is and where it goes.
    const x = (hipL.x + hipR.x + armL.x + armR.x) / 4;
    const z = (hipL.z + hipR.z + armL.z + armR.z) / 4;
    const vx = (x - (hipL.lx + hipR.lx + armL.lx + armR.lx) / 4) / STEP;
    const vz = (z - (hipL.lz + hipR.lz + armL.lz + armR.lz) / 4) / STEP;
    // On his knees he still holds himself up. Seated, or with his trunk over, he is down.
    const kneels = left.knee.lies || right.knee.lies;
    if (!this.#upright || seat < 0.3 || (seat < 0.5 && !kneels) || this.#chest.up.y < 0.45)
      this.#down = true;
    const falls = this.#down || this.#chest.up.y < 0.6;
    if (!this.#down) {
      // The trunk over the hips. He bows deeper as he weakens.
      const bow = (0.06 + 0.2 * (1 - life)) * size;
      const ex = (armL.x + armR.x - hipL.x - hipR.x) / 2 - ahead.x * bow;
      const ez = (armL.z + armR.z - hipL.z - hipR.z) / 2 - ahead.z * bow;
      const ux = (armL.x - armL.lx + armR.x - armR.lx - hipL.x + hipL.lx - hipR.x + hipR.lx) / 2;
      const uz = (armL.z - armL.lz + armR.z - armR.lz - hipL.z + hipL.lz - hipR.z + hipR.lz) / 2;
      const ax = -life * (50 * ex * STEP + 10 * ux);
      const az = -life * (50 * ez * STEP + 10 * uz);
      for (const p of top) kick(p, ax, 0, az);
      for (const p of low) kick(p, -0.78 * ax, 0, -0.78 * az);
      // His ankles hold a small error. A step catches a large one.
      const under = (leg: ILeg) => (leg.knee.lies ? leg.knee : leg.foot);
      const mx = (under(left).x + under(right).x) / 2;
      const mz = (under(left).z + under(right).z) / 2;
      const bx = clamp(-10 * (x - mx) - 2.5 * vx, -1.2, 1.2) * life * STEP;
      const bz = clamp(-10 * (z - mz) - 2.5 * vz, -1.2, 1.2) * life * STEP;
      for (const p of [...top, ...low]) kick(p, bx, 0, bz);
      // He keeps his face to where he was going, give or take 30 degrees.
      for (const [f, l, r] of [
        [this.#pelvis, hipL, hipR],
        [this.#chest, armL, armR],
      ] as const) {
        const dx = l.x - r.x;
        const dz = l.z - r.z;
        const wide = Math.hypot(dx, dz) || 1;
        const heading = Math.atan2(f.side.x, f.side.z) - this.#heading;
        const off = Math.atan2(Math.sin(heading), Math.cos(heading));
        const rate =
          (dz * (l.x - l.lx - r.x + r.lx) - dx * (l.z - l.lz - r.z + r.lz)) / (wide * wide);
        const turn = (-life * (90 * STEP * (off - clamp(off, -0.35, 0.35)) + 14 * rate) * wide) / 2;
        const px = (dz / wide) * turn;
        const pz = (-dx / wide) * turn;
        kick(l, px, 0, pz);
        kick(r, -px, 0, -pz);
      }
      const cx = x + 0.3 * vx;
      const cz = z + 0.3 * vz;
      if (!this.#stride && !kneels && life > 0.12 && Math.hypot(cx - mx, cz - mz) > 0.1 * size) {
        // The foot that is farther off, and not the same one twice.
        const far = (leg: ILeg) =>
          Math.hypot(leg.foot.x - cx, leg.foot.z - cz) - (leg === this.#stepped ? 0.2 * size : 0);
        const leg = far(left) > far(right) ? left : right;
        this.#stride = { leg, x: leg.foot.x, z: leg.foot.z, time: 0 };
      }
      if (kneels) this.#stride = undefined;
      const stride = this.#stride;
      if (stride) {
        const { hip, foot, way } = stride.leg;
        stride.time += STEP / 0.24;
        const k = Math.min(1, stride.time);
        const lands = k === 1 && (foot.lies || stride.time > 1.5);
        const short = Math.min(1, 0.5 + 0.6 * life);
        const tx = stride.x + (cx + side.x * way * 0.1 * size - stride.x) * short;
        const tz = stride.z + (cz + side.z * way * 0.1 * size - stride.z) * short;
        const reach = Math.min(1, (0.6 * size) / (Math.hypot(tx - hip.x, tz - hip.z) || 1));
        const gx = hip.x + (tx - hip.x) * reach;
        const gz = hip.z + (tz - hip.z) * reach;
        const wx = stride.x + (gx - stride.x) * k;
        const wz = stride.z + (gz - stride.z) * k;
        const wy =
          ground(wx, wz) + foot.radius + 0.09 * size * Math.sin(Math.PI * k) - (k === 1 ? 0.05 : 0);
        const pull = this.#aim.set(wx - foot.x, wy - foot.y, wz - foot.z).divideScalar(2.5);
        pull.clampLength(0, 5 * STEP);
        foot.lx += (foot.x - pull.x - foot.lx) * 0.6;
        foot.ly += (foot.y - pull.y - foot.ly) * 0.6;
        foot.lz += (foot.z - pull.z - foot.lz) * 0.6;
        if (lands) {
          this.#stepped = stride.leg;
          this.#stance[way > 0 ? 0 : 1] = Math.min(
            Math.hypot(foot.x - hip.x, this.#height, foot.z - hip.z),
            0.97 * (length(hip, stride.leg.knee) + length(stride.leg.knee, foot)),
          );
          this.#stride = undefined;
        }
      }
      this.#holdHead(life);
    } else this.#stride = undefined;
    const { ahead: front, side: across, up } = this.#chest;
    const speed = Math.hypot(vx, vz);
    for (const [i, { shoulder, hand }] of this.#arms.entries()) {
      const aim = this.#aim.set(shoulder.x, shoulder.y, shoulder.z);
      const way = i ? -1 : 1;
      if (falls) {
        // His hands go to the ground before his face does.
        const dx = speed > 0.3 ? vx / speed : front.x;
        const dz = speed > 0.3 ? vz / speed : front.z;
        aim.x += (dx * 0.3 + across.x * way * 0.12) * size;
        aim.z += (dz * 0.3 + across.z * way * 0.12) * size;
        aim.y = Math.max(ground(aim.x, aim.z) + hand.radius, aim.y - 0.42 * size);
      } else if (wound?.arm === i && wound.leg !== undefined) {
        // One hand on the wound, the other out for balance.
        const { hip, knee } = this.#legs[wound.leg] as ILeg;
        const t = wound.at.x;
        aim
          .set(
            hip.x + (knee.x - hip.x) * t,
            hip.y + (knee.y - hip.y) * t,
            hip.z + (knee.z - hip.z) * t,
          )
          .addScaledVector(front, 0.1 * size);
      } else if (wound?.arm === i)
        aim
          .set((armL.x + armR.x) / 2, (armL.y + armR.y) / 2, (armL.z + armR.z) / 2)
          .addScaledVector(across, wound.at.x)
          .addScaledVector(up, wound.at.y)
          .addScaledVector(front, wound.at.z);
      else
        aim
          .addScaledVector(across, way * 0.26 * size)
          .addScaledVector(up, -0.32 * size)
          .addScaledVector(front, 0.12 * size);
      const pull = life * 70 * STEP;
      const damp = life * 12;
      const hx = (aim.x - hand.x) * pull - (hand.x - hand.lx - shoulder.x + shoulder.lx) * damp;
      const hy = (aim.y - hand.y) * pull - (hand.y - hand.ly - shoulder.y + shoulder.ly) * damp;
      const hz = (aim.z - hand.z) * pull - (hand.z - hand.lz - shoulder.z + shoulder.lz) * damp;
      kick(hand, hx, hy, hz);
      // The shoulder takes the force: an arm cannot turn him round.
      const share = shoulder.w / hand.w;
      kick(shoulder, -hx * share, -hy * share, -hz * share);
    }
  }

  /** He keeps his head up and looks ahead, and lower as he weakens. */
  #holdHead(life: number): void {
    const head = this.#head;
    const { ahead } = this.#chest;
    const [{ shoulder: l }, { shoulder: r }] = this.#arms;
    const x = head.x - (l.x + r.x) / 2;
    const y = head.y - (l.y + r.y) / 2;
    const z = head.z - (l.z + r.z) / 2;
    const long = Math.hypot(x, y, z);
    const down = 0.3 + 0.4 * (1 - life);
    const flat = Math.hypot(ahead.x, ahead.z) || 1;
    const aim = this.#aim.set(
      (ahead.x / flat) * down,
      Math.sqrt(1 - down * down),
      (ahead.z / flat) * down,
    );
    const pull = life * 90 * STEP;
    const damp = life * 14;
    const hx =
      (aim.x * long - x) * pull - (head.x - head.lx - (l.x - l.lx + r.x - r.lx) / 2) * damp;
    const hy =
      (aim.y * long - y) * pull - (head.y - head.ly - (l.y - l.ly + r.y - r.ly) / 2) * damp;
    const hz =
      (aim.z * long - z) * pull - (head.z - head.lz - (l.z - l.lz + r.z - r.lz) / 2) * damp;
    kick(head, hx, hy, hz);
    const share = l.w / head.w / 2;
    for (const p of [l, r]) kick(p, -hx * share, -hy * share, -hz * share);
  }

  /** His legs carry him, less and less. His arms break the fall. They push two joints apart and never pull. */
  #carry(life: number): void {
    const prop = (a: IPoint, b: IPoint, least: number, firm: number) => {
      const d = length(a, b);
      if (d >= least || d < 1e-6) return;
      const k = ((least - d) * firm) / d / (a.w + b.w);
      const x = (b.x - a.x) * k;
      const y = (b.y - a.y) * k;
      const z = (b.z - a.z) * k;
      a.x -= x * a.w;
      a.y -= y * a.w;
      a.z -= z * a.w;
      b.x += x * b.w;
      b.y += y * b.w;
      b.z += z * b.w;
    };
    if (this.#down) {
      for (const { shoulder, hand } of this.#arms)
        if (hand.lies) prop(shoulder, hand, 0.45 * life * this.#size, 0.3);
      return;
    }
    for (const [i, leg] of this.#legs.entries()) {
      // A foot in the air carries nobody. One that stands does not slip.
      const { foot } = leg;
      if (leg === this.#stride?.leg || foot.y > foot.floor + 0.04) continue;
      foot.x += (foot.lx - foot.x) * 0.5 * life;
      foot.z += (foot.lz - foot.z) * 0.5 * life;
      // One leg is weaker, the one that was hit: he sinks to that side.
      const wounded = this.#wound?.leg;
      const strong =
        wounded === i ? 0.6 : wounded === undefined && (i === 0) === this.#first ? 0.8 : 1;
      prop(leg.hip, leg.foot, (this.#stance[i] as number) * (0.55 + 0.45 * life * strong), 0.5);
    }
  }

  #solveLinks(tone: number, free: number): void {
    for (const { a, b, least, most, from, hold } of this.#links) {
      const x = b.x - a.x;
      const y = b.y - a.y;
      const z = b.z - a.z;
      const d = Math.hypot(x, y, z);
      const low = least < from ? least : Math.min(least, from + free);
      const want = d < low ? low : d > most ? most : d;
      // Muscles pull weakly toward the pose he was hit in, and let go.
      const by = want - d + (hold && tone ? (from - d) * hold * tone : 0);
      if (!by || d < 1e-6) continue;
      const k = by / d / (a.w + b.w);
      a.x -= x * k * a.w;
      a.y -= y * k * a.w;
      a.z -= z * k * a.w;
      b.x += x * k * b.w;
      b.y += y * k * b.w;
      b.z += z * k * b.w;
    }
    // A lively man folds when his strength ends.
    const limp = this.#elapsed - this.#lifeTime;
    if (!this.#upright || limp < 0 || limp >= this.#foldTime) return;
    const { hip, foot } = this.#legs[this.#first ? 0 : 1];
    const d = length(hip, foot);
    const by =
      (Math.min(0, this.#folded - d) * this.#fold * (1 - limp / this.#foldTime)) /
      d /
      (hip.w + foot.w);
    const x = (foot.x - hip.x) * by;
    const y = (foot.y - hip.y) * by;
    const z = (foot.z - hip.z) * by;
    hip.x -= x * hip.w;
    hip.y -= y * hip.w;
    hip.z -= z * hip.w;
    foot.x += x * foot.w;
    foot.y += y * foot.w;
    foot.z += z * foot.w;
  }

  /** The ground and the walls do not move within a step: ask for each of them once. */
  #contact(p: IPoint, pass: number, free: number): void {
    const { ground, collide, bodies } = this.#options;
    if (pass === PASSES - 1) {
      if (collide) {
        const probe = this.#probe.set(p.x, p.y, p.z);
        collide(probe);
        if (probe.x !== p.x || probe.z !== p.z) {
          p.x = probe.x;
          p.z = probe.z;
          p.lies = true;
        }
      }
    } else if (pass === 0)
      p.floor = ground(p.x, p.z) + Math.min(p.radius, Math.max(0.02, p.clearance) + free);
    if (bodies && pass > 3) for (const body of bodies) this.#lieOn(p, body);
    if (p.y < p.floor) {
      p.load += p.floor - p.y;
      p.y = p.floor;
      p.lies = true;
    }
  }

  #simulate(): void {
    const { ground, onStep } = this.#options;
    const points = this.#points;
    const [left, right] = this.#legs;
    const [armL, armR] = this.#arms;
    const waist = this.#waist;
    const elapsed = this.#elapsed;
    const onTrunk = () => waist.lies || armL.shoulder.lies || armR.shoulder.lies || this.#head.lies;
    const fall = this.#gravity * STEP * STEP;
    const life = this.life;
    const tone = Math.max(
      this.#strength ? Math.max(0, 1 - elapsed / this.#strength) : 0,
      life * 0.5,
    );
    const seat = (left.hip.y - ground(left.hip.x, left.hip.z)) / this.#size;
    if (life) this.#live(life, seat);
    else if (this.#give) {
      this.#face(this.#pelvis, left.hip, right.hip, 1);
      this.#buckle();
    }
    this.#tipOver(seat, onTrunk());
    const free = elapsed * OPEN;
    let before = 0;
    let after = 0;
    let lifted = 0;
    for (const p of points) {
      // Water drags the limbs and carries most of the weight.
      const deep = p.y < this.#water && ground(p.x, p.z) < this.#water;
      const keep = deep
        ? this.#waterDrag
        : elapsed < 1
          ? this.#airDrag
          : Math.min(0.95, this.#airDrag);
      const { x, y, z } = p;
      before += ((x - p.lx) ** 2 + (y - p.ly) ** 2 + (z - p.lz) ** 2) / p.w;
      lifted -= y / p.w;
      p.x += (x - p.lx) * keep;
      p.y += (y - p.ly) * keep - (deep ? this.#waterWeight : 1) * fall;
      p.z += (z - p.lz) * keep;
      p.lx = x;
      p.ly = y;
      p.lz = z;
      p.lies = false;
      p.load = 0;
    }
    this.#face(this.#chest, armL.shoulder, armR.shoulder, -1);
    // The chest is deeper than it is wide.
    const { front, back, side } = this.#depth;
    const facing = this.#chest.ahead.y;
    const deeper = Math.max(back * Math.min(1, facing + side), -front * facing);
    waist.radius = this.#waistRadius + deeper;
    armL.shoulder.radius = armR.shoulder.radius = this.#shoulderRadius + deeper;
    for (let pass = 0; pass < PASSES; pass++) {
      this.#solveLinks(tone, free);
      if (life) this.#carry(life);
      if (pass) this.#confine();
      for (const p of points) this.#contact(p, pass, free);
    }
    // On uneven ground two limits can push against each other for ever. Once he is down, what still moves comes to a stop.
    const down =
      (left.hip.lies || right.hip.lies || left.knee.lies || right.knee.lies || elapsed > 2.5) &&
      onTrunk();
    // A leg that still hangs comes down first.
    const flat = left.foot.lies && right.foot.lies;
    const from = (flat && seat < 0.3 ? 1.8 : 3.5) + this.#lifeTime;
    if (down && elapsed > from && !this.#propped && !this.#hung) {
      const stop = Math.min(1, elapsed - from);
      for (const p of points) {
        p.x += (p.lx - p.x) * stop;
        p.y += (p.ly - p.y) * stop;
        p.z += (p.lz - p.z) * stop;
      }
    }
    this.#rub();
    this.#calmArms();
    // The ground, the walls and his own joints stop a body. They never drive it: without this, a man who lies on a limit kicks.
    // Height counts too: what lifts him costs him speed.
    const slow = down && flat ? 4e-6 : 2.5e-7;
    let still = true;
    for (const p of points) {
      const moved = (p.x - p.lx) ** 2 + (p.y - p.ly) ** 2 + (p.z - p.lz) ** 2;
      after += moved / p.w;
      lifted += p.y / p.w;
      if (moved > slow) still = false;
    }
    before = Math.max(0, before - 2 * fall * lifted);
    // Only living muscles add to it.
    const tame = after > before ? (1 - Math.sqrt(before / after)) * (1 - life) : 0;
    for (const p of points) {
      // A leg that balances would be held up for ever.
      if (tame && p !== this.#hanging?.knee && p !== this.#hanging?.foot) {
        p.lx += (p.x - p.lx) * tame;
        p.ly += (p.y - p.ly) * tame;
        p.lz += (p.z - p.lz) * tame;
      }
      if (!p.lies) continue;
      // The ground holds a joint as hard as it is pressed down, and not harder: else his chest stops dead, his hips run on, and he folds up.
      const x = p.x - p.lx;
      const z = p.z - p.lz;
      const slide = Math.hypot(x, z);
      const grip = slide > 1e-9 ? Math.min(1, (this.#friction * p.load) / slide) : 0;
      p.lx += x * grip;
      p.lz += z * grip;
      if (p.y > p.ly) p.ly += (p.y - p.ly) * 0.8;
    }
    this.#elapsed += STEP;
    const landed = onStep?.(STEP) ?? true;
    const lies = onTrunk();
    this.#quiet = landed && still && lies ? this.#quiet + 1 : 0;
    // Nobody rests on his knees, upright or with his rear in the air: he is pushed over harder until he falls.
    const afloat = left.hip.y < this.#water;
    const sits = this.#sits();
    const kneels = !afloat && (sits || (seat > 0.3 && !left.hip.lies && !right.hip.lies));
    const stuck =
      this.#quiet >= 10 || ((!lies || sits) && this.#elapsed - this.#pushed > (sits ? 0.4 : 2.5));
    if (!kneels) this.#propped = 0;
    else if (stuck || this.#propped) {
      this.#propped++;
      this.#quiet = 0;
    }
    this.#dropLegs(lies && !afloat && !kneels);
  }

  /** Nobody rests with a leg in the air: a leg that balances there is let go, toward his feet, until it falls. */
  #dropLegs(down: boolean): void {
    const { ground } = this.#options;
    const high = ({ foot }: ILeg) =>
      !foot.lies && foot.y - ground(foot.x, foot.z) > 0.36 * this.#size;
    const leg = down ? this.#legs.find(high) : undefined;
    // A lively man goes down late: his leg does not wait until all of him is still.
    const late = this.#lifeTime > 0 && this.#elapsed > this.#lifeTime + 0.2;
    if (!leg || !(this.#quiet >= 10 || this.#hung || late)) {
      this.#hanging = undefined;
      this.#hung = 0;
      return;
    }
    this.#hanging = leg;
    this.#hung++;
    this.#quiet = 0;
    const [armL, armR] = this.#arms;
    const [left, right] = this.#legs;
    const x = left.hip.x + right.hip.x - armL.shoulder.x - armR.shoulder.x;
    const z = left.hip.z + right.hip.z - armL.shoulder.z - armR.shoulder.z;
    const push = (STEP * (1 + this.#hung / 5)) / (Math.hypot(x, z) || 1);
    for (const p of [leg.knee, leg.foot]) if (!p.lies) kick(p, x * push, 0, z * push);
  }

  /** Joints are not oiled: the two ends of a limb lose a part of their speed against each other. A knee that stands up stays up. */
  #rub(): void {
    const [armL, armR] = this.#arms;
    for (const { a, b, rub } of this.#links) {
      if (!rub) continue;
      const arm =
        a === armL.shoulder || a === armR.shoulder || a === armL.elbow || a === armR.elbow;
      const stiff = this.#elapsed < 0.5 && !arm ? 0.015 : rub;
      const x = (b.x - b.lx - a.x + a.lx) * stiff;
      const y = (b.y - b.ly - a.y + a.ly) * stiff;
      const z = (b.z - b.lz - a.z + a.lz) * stiff;
      a.lx -= x;
      a.ly -= y;
      a.lz -= z;
      b.lx += x;
      b.ly += y;
      b.lz += z;
    }
  }

  /** The arms of a limp man follow his chest. They do not whip. */
  #calmArms(): void {
    const most = this.#armSpeed * STEP;
    for (const { shoulder, elbow, hand } of this.#arms)
      for (const p of [elbow, hand]) {
        const x = p.x - p.lx - shoulder.x + shoulder.lx;
        const y = p.y - p.ly - shoulder.y + shoulder.ly;
        const z = p.z - p.lz - shoulder.z + shoulder.lz;
        const speed = Math.hypot(x, y, z);
        const over = speed > most ? 1 - most / speed : 0;
        p.x -= x * over;
        p.y = Math.max(p.floor, p.y - y * over);
        p.z -= z * over;
      }
  }

  /** The boot goes with the shin. The ankle is limp: the toes sink away from the shin. */
  #hangFoot(p: IPart, on: IPart, { tip, ankle, hip, other }: NonNullable<IPart["boot"]>): void {
    const aim = this.#aim.copy(tip).applyQuaternion(on.turn);
    const long = aim.length();
    const rise = (ankle.floor - ankle.radius + 0.03 - p.now.y) / long;
    const arm = this.#arm.copy(aim.divideScalar(long));
    const shank = this.#shank.subVectors(p.now, on.now).normalize();
    const bent = Math.acos(clamp(arm.dot(shank), -1, 1));
    const ease = Math.min(1, this.#elapsed / 0.4);
    const limp = bent + (this.#ankle - bent) * ease;
    aim
      .copy(arm)
      .addScaledVector(shank, -arm.dot(shank))
      .normalize()
      .multiplyScalar(Math.sin(limp))
      .addScaledVector(shank, Math.cos(limp));
    // Where they would be in the ground, the foot lies down beside it, along the shin and outward.
    if (aim.y < rise && rise < 1) {
      const by = 1.5 * Math.min(1, (rise - aim.y) * 3, ease);
      const x = aim.x + (hip.x - other.x) * by;
      const z = aim.z + (hip.z - other.z) * by;
      const wide = Math.sqrt(1 - rise * rise) / (Math.hypot(x, z) || 1);
      aim.set(x * wide, rise, z * wide);
    }
    p.turn.copy(on.turn).premultiply(this.#q.setFromUnitVectors(arm, aim));
  }

  /** Put the bones where the joints are, from the pelvis out, without a read from the engine. */
  #draw(): void {
    const [{ hip: hipL }, { hip: hipR }] = this.#legs;
    const [{ shoulder: armL }, { shoulder: armR }] = this.#arms;
    const pelvis = this.#pelvis;
    const chest = this.#chest;
    const q = this.#q;
    const above = this.#above;
    this.#face(pelvis, hipL, hipR, 1);
    this.#face(chest, armL, armR, -1);
    for (const f of [pelvis, chest]) spun(f).multiply(f.back);
    for (const p of this.#parts) {
      const { on } = p;
      if (on) p.now.subVectors(p.start, on.start).applyQuaternion(on.turn).add(on.now);
      else
        p.now
          .copy(this.#seat)
          .applyQuaternion(pelvis.turn)
          .add(this.#aim.set((hipL.x + hipR.x) / 2, (hipL.y + hipR.y) / 2, (hipL.z + hipR.z) / 2));
      if (p.frame) p.turn.copy(p.frame.turn);
      else if (on && p.boot) this.#hangFoot(p, on, p.boot);
      else if (on && p.to && p.axis) {
        // Each limb turns with what it hangs on first, then swings to its own line.
        const aim = this.#aim.set(p.to.x, p.to.y, p.to.z).sub(p.now).normalize();
        const arm = this.#arm.copy(p.axis).applyQuaternion(on.turn);
        p.turn.setFromUnitVectors(arm, aim).multiply(on.turn);
      } else p.turn.copy(pelvis.turn).slerp(chest.turn, 0.5);
      // The bone above has turned with the part that this one hangs on.
      if (on)
        p.bone.quaternion
          .copy(above.copy(on.turn).multiply(p.above).invert())
          .multiply(q.copy(p.turn).multiply(p.world));
    }
    const base = this.#parts[0] as IPart;
    // What carries him can move, such as a landing craft.
    const parent = this.#hips.parent;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      this.#hips.quaternion
        .copy(parent.getWorldQuaternion(above).invert())
        .multiply(q.copy(base.turn).multiply(base.world));
      this.#hips.position
        .copy(base.now)
        .applyMatrix4(this.#inverse.copy(parent.matrixWorld).invert());
    }
    this.center.copy(base.now);
    this.trunk.to.set((armL.x + armR.x) / 2, (armL.y + armR.y) / 2, (armL.z + armR.z) / 2);
  }
}
