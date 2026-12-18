/**
 * The couture scene's walking mannequin and its measurements (PRD-1014 Phase 3), pure math with no
 * scene objects so `__tests__/couture-body.spec.ts` runs it in node.
 *
 * The body is generated in code: tubes of elliptical rings and spheres, each rigid on one bone, in
 * the MetaHuman neutral frame (metres, +Y up, facing +Z, the left side on +X, feet at y = 0) with the
 * couture anchors at the package defaults (head 1.525, spine 1.281, pelvis 0.935), so the
 * `@threenative/metahuman/clothing` cuts take their stock dimensions. Every mesh vertex lies on the
 * analytic surface of its part, so the faces lie inside it: a cloth point outside every analytic part
 * is outside the drawn body, and `bodyPenetrations` counting the analytic insides is conservative.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";

export const JOINT_NAMES = [
  "pelvis",
  "spine_03",
  "neck_01",
  "head",
  "thigh_l",
  "thigh_r",
  "calf_l",
  "calf_r",
  "foot_l",
  "foot_r",
] as const;
type Joint = (typeof JOINT_NAMES)[number];

const PARENT: Record<Joint, Joint | null> = {
  pelvis: null,
  spine_03: "pelvis",
  neck_01: "spine_03",
  head: "neck_01",
  thigh_l: "pelvis",
  thigh_r: "pelvis",
  calf_l: "thigh_l",
  calf_r: "thigh_r",
  foot_l: "calf_l",
  foot_r: "calf_r",
};

/** Rest joint positions. The mannequin is a dress form with no arms: the shawl solver supports
 * only body points within its sheet reach, so an arm under the sheet would read as uncovered. */
const REST: Record<Joint, readonly [number, number, number]> = {
  pelvis: [0, 0.935, 0],
  spine_03: [0, 1.281, 0],
  neck_01: [0, 1.46, 0],
  head: [0, 1.525, 0],
  thigh_l: [0.09, 0.93, 0],
  thigh_r: [-0.09, 0.93, 0],
  calf_l: [0.09, 0.5, 0.005],
  calf_r: [-0.09, 0.5, 0.005],
  foot_l: [0.09, 0.085, -0.01],
  foot_r: [-0.09, 0.085, -0.01],
};

/** Couture anchors: the points `createSunveil` reads its pose deltas about. */
const ANCHOR = { head: 1.525, spine: 1.281, pelvis: 0.935 } as const;

interface ITube {
  readonly kind: "tube";
  readonly bone: Joint;
  readonly a: Vector3;
  readonly b: Vector3;
  /** Generated rings: t along a->b, radius along `side`, radius along `third`. */
  readonly rings: readonly (readonly [number, number, number])[];
  readonly side: Vector3;
  readonly third: Vector3;
  readonly center: Vector3;
  readonly bound: number;
}

interface ISphere {
  readonly kind: "sphere";
  readonly bone: Joint;
  readonly center: Vector3;
  readonly radius: number;
  readonly bound: number;
}

type Part = ITube | ISphere;

const AROUND = 64;

/** Catmull-Rom radii between key rings, `steps` generated rings per key interval. */
function smoothRings(
  keys: readonly (readonly [number, number, number])[],
  steps: number,
): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let k = 0; k < keys.length - 1; k++) {
    const p0 = keys[Math.max(0, k - 1)] as readonly [number, number, number];
    const p1 = keys[k] as readonly [number, number, number];
    const p2 = keys[k + 1] as readonly [number, number, number];
    const p3 = keys[Math.min(keys.length - 1, k + 2)] as readonly [number, number, number];
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const ring = [0, 0, 0].map((_, c) => {
        const a = p0[c] as number;
        const b = p1[c] as number;
        const d = p2[c] as number;
        const e = p3[c] as number;
        return (
          0.5 *
          (2 * b +
            (-a + d) * u +
            (2 * a - 5 * b + 4 * d - e) * u * u +
            (-a + 3 * b - 3 * d + e) * u ** 3)
        );
      }) as [number, number, number];
      out.push(ring);
    }
  }
  out.push([...(keys[keys.length - 1] as readonly [number, number, number])]);
  return out;
}

function tube(
  bone: Joint,
  a: readonly number[],
  b: readonly number[],
  keys: readonly (readonly [number, number, number])[],
  steps = 4,
): ITube {
  const va = new Vector3().fromArray(a);
  const vb = new Vector3().fromArray(b);
  const axis = vb.clone().sub(va).normalize();
  // Ellipse axes: world X projected off the axis (or Y for an axis along X), then the third.
  const reference = Math.abs(axis.x) > 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const side = reference.addScaledVector(axis, -reference.dot(axis)).normalize();
  const third = new Vector3().crossVectors(side, axis).normalize();
  const rings = smoothRings(keys, steps);
  const length = va.distanceTo(vb);
  const widest = Math.max(...rings.map(([, ra, rb]) => Math.max(ra, rb)));
  return {
    kind: "tube",
    bone,
    a: va,
    b: vb,
    rings,
    side,
    third,
    center: va.clone().lerp(vb, 0.5),
    bound: Math.hypot(length / 2, widest),
  };
}

function sphere(bone: Joint, center: readonly number[], radius: number): ISphere {
  return { kind: "sphere", bone, center: new Vector3().fromArray(center), radius, bound: radius };
}

function headRings(): [number, number, number][] {
  // An ellipsoid 0.077 x 0.113 x 0.097 m about (0, 1.56, 0.005), as rings from chin to crown.
  const rings: [number, number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const theta = Math.PI * (1 - i / 24);
    const s = Math.max(1e-4, Math.sin(theta));
    rings.push([(1 - Math.cos(theta)) / 2, 0.077 * s, 0.097 * s]);
  }
  return rings;
}

function headTube(): ITube {
  const base = tube(
    "head",
    [0, 1.447, 0.005],
    [0, 1.673, 0.005],
    [
      [0, 0.01, 0.01],
      [1, 0.01, 0.01],
    ],
  );
  return { ...base, rings: headRings(), bound: 0.115 };
}

function limb(side: 1 | -1): Part[] {
  const s = (joint: string) => `${joint}_${side > 0 ? "l" : "r"}` as Joint;
  const x = (value: number) => value * side;
  const legs = [
    // The thigh top rounds off inside the hip, so no cap edge stands proud of the torso.
    tube(
      s("thigh"),
      [x(0.09), 0.965, 0],
      [x(0.09), 0.5, 0.005],
      [
        [0, 0.05, 0.055],
        [0.08, 0.079, 0.082],
        [0.25, 0.08, 0.083],
        [0.6, 0.068, 0.07],
        [1, 0.054, 0.056],
      ],
    ),
    sphere(s("calf"), [x(0.09), 0.5, 0.005], 0.054),
    tube(
      s("calf"),
      [x(0.09), 0.5, 0.005],
      [x(0.09), 0.085, -0.01],
      [
        [0, 0.053, 0.055],
        [0.25, 0.05, 0.058],
        [0.75, 0.036, 0.04],
        [1, 0.032, 0.034],
      ],
    ),
    sphere(s("foot"), [x(0.09), 0.085, -0.01], 0.034),
    tube(
      s("foot"),
      [x(0.09), 0.045, -0.06],
      [x(0.09), 0.035, 0.16],
      [
        [0, 0.032, 0.035],
        [0.3, 0.04, 0.042],
        [0.8, 0.043, 0.03],
        [1, 0.03, 0.02],
      ],
    ),
  ];
  return legs;
}

/** Torso key rings, `[t, rx, rz]` along 0.80 to 1.50 m. */
export const TORSO_KEYS: readonly (readonly [number, number, number])[] = [
  [0, 0.12, 0.09],
  [0.11, 0.165, 0.115],
  [0.2, 0.174, 0.119],
  [0.33, 0.152, 0.101],
  [0.43, 0.137, 0.092],
  [0.57, 0.151, 0.103],
  [0.69, 0.166, 0.112],
  [0.8, 0.162, 0.097],
  [0.886, 0.138, 0.076],
  [0.943, 0.078, 0.056],
  [1, 0.054, 0.05],
];

const PARTS: readonly Part[] = [
  tube("pelvis", [0, 0.8, 0], [0, 1.5, 0], TORSO_KEYS, 5),
  tube(
    "neck_01",
    [0, 1.43, -0.005],
    [0, 1.53, 0.0],
    [
      [0, 0.054, 0.052],
      [1, 0.047, 0.046],
    ],
  ),
  headTube(),
  ...limb(1),
  ...limb(-1),
];

export interface ICoutureBodyMesh {
  /** Neutral positions (the skirt guide's `anchor`) and their triangles. */
  readonly rest: Float32Array;
  readonly restNormals: Float32Array;
  readonly indices: Uint32Array;
  /** Bone index of each vertex. */
  readonly bones: Uint8Array;
  /** Waist ring samples for the skirt guide: `[i, j, k, a, b, c]` barycentric triples. */
  readonly waist: number[][];
}

/** Tessellate every part: vertices on the analytic surface, closed with flat caps. */
export function buildBody(): ICoutureBodyMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const bones: number[] = [];
  const p = new Vector3();
  const n = new Vector3();
  let waistRing = -1;
  for (const part of PARTS) {
    const bone = JOINT_NAMES.indexOf(part.bone);
    const base = positions.length / 3;
    if (part.kind === "sphere") {
      const rows = 16;
      for (let j = 0; j <= rows; j++) {
        const theta = (Math.PI * j) / rows;
        for (let i = 0; i < AROUND / 2; i++) {
          const phi = (2 * Math.PI * i) / (AROUND / 2);
          n.set(Math.sin(theta) * Math.sin(phi), Math.cos(theta), Math.sin(theta) * Math.cos(phi));
          p.copy(part.center).addScaledVector(n, part.radius);
          positions.push(p.x, p.y, p.z);
          normals.push(n.x, n.y, n.z);
          bones.push(bone);
        }
      }
      const around = AROUND / 2;
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < around; i++) {
          const a = base + j * around + i;
          const b = base + j * around + ((i + 1) % around);
          indices.push(a, a + around, b, b, a + around, b + around);
        }
      continue;
    }
    const axis = part.b.clone().sub(part.a);
    const length = axis.length();
    const dir = axis.clone().normalize();
    part.rings.forEach(([t, ra, rb], j) => {
      if (part.bone === "pelvis" && waistRing < 0 && part.a.y + t * length >= 1.03)
        waistRing = base + j * AROUND;
      const prev = part.rings[Math.max(0, j - 1)] as readonly [number, number, number];
      const next = part.rings[Math.min(part.rings.length - 1, j + 1)] as readonly [
        number,
        number,
        number,
      ];
      const dt = Math.max(1e-6, (next[0] - prev[0]) * length);
      for (let i = 0; i < AROUND; i++) {
        const phi = (2 * Math.PI * i) / AROUND;
        const s = Math.sin(phi);
        const c = Math.cos(phi);
        p.copy(part.a)
          .addScaledVector(dir, t * length)
          .addScaledVector(part.side, ra * s)
          .addScaledVector(part.third, rb * c);
        positions.push(p.x, p.y, p.z);
        // Ellipse normal, tilted by the radius change along the axis.
        const slope = -((next[1] - prev[1]) * s * s + (next[2] - prev[2]) * c * c) / dt;
        n.copy(part.side)
          .multiplyScalar(s / Math.max(1e-6, ra))
          .addScaledVector(part.third, c / Math.max(1e-6, rb))
          .normalize()
          .addScaledVector(dir, slope)
          .normalize();
        normals.push(n.x, n.y, n.z);
        bones.push(bone);
      }
    });
    for (let j = 0; j < part.rings.length - 1; j++)
      for (let i = 0; i < AROUND; i++) {
        const a = base + j * AROUND + i;
        const b = base + j * AROUND + ((i + 1) % AROUND);
        indices.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
      }
    // Flat caps at both ends: a centre vertex fanned to the end ring.
    for (const end of [0, part.rings.length - 1]) {
      const [t] = part.rings[end] as readonly [number, number, number];
      const centre = positions.length / 3;
      p.copy(part.a).addScaledVector(dir, t * length);
      const out = end === 0 ? dir.clone().negate() : dir;
      positions.push(p.x, p.y, p.z);
      normals.push(out.x, out.y, out.z);
      bones.push(bone);
      const ring = base + end * AROUND;
      for (let i = 0; i < AROUND; i++) {
        const a = ring + i;
        const b = ring + ((i + 1) % AROUND);
        if (end === 0) indices.push(centre, b, a);
        else indices.push(centre, a, b);
      }
    }
  }
  if (waistRing < 0) throw new Error("COUTURE_BODY_NO_WAIST");
  const waist = Array.from({ length: 8 }, (_, k) => {
    const v = waistRing + (k * AROUND) / 8;
    return [v, v, v, 1, 0, 0];
  });
  return {
    rest: Float32Array.from(positions),
    restNormals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
    bones: Uint8Array.from(bones),
    waist,
  };
}

/** The motion script's phases, by fixed tick at 60 Hz. */
export const SETTLE_TICKS = 70;
export const WALK_TICKS = 150;
const SPEED = 0.75; // m/s
const CADENCE = 1.55; // strides per second (one stride = two steps)
const TURN_RATE = 0.45; // rad/s in the turn phase

export type CouturePhase = "settle" | "walk" | "turn";

export function phaseAt(tick: number): CouturePhase {
  return tick < SETTLE_TICKS ? "settle" : tick < SETTLE_TICKS + WALK_TICKS ? "walk" : "turn";
}

export interface ICouturePoseFrame {
  readonly phase: CouturePhase;
  /** World transform of each bone (posed from rest), indexed like JOINT_NAMES. */
  readonly bones: readonly Matrix4[];
  readonly inverse: readonly Matrix4[];
  readonly root: Vector3;
  readonly heading: number;
}

/** Gait amplitude: zero while standing, eased in over half a second of walking. */
function gaitWeight(tick: number): number {
  const t = Math.min(1, Math.max(0, (tick - SETTLE_TICKS) / 30));
  return t * t * (3 - 2 * t);
}

/**
 * Root path: stand at the origin facing +Z, walk straight, then walk a steady left turn. Integrated
 * in closed form so any tick is reachable without history.
 */
function rootAt(tick: number): { root: Vector3; heading: number } {
  const t = Math.max(0, tick - SETTLE_TICKS) / 60;
  // Distance with the 0.5 s ease-in: the ramp covers half its duration at full speed.
  const ramp = 0.5;
  const travelled = (time: number) =>
    time < ramp ? (SPEED * time * time) / (2 * ramp) : SPEED * (time - ramp / 2);
  const straight = WALK_TICKS / 60;
  if (t <= straight) return { root: new Vector3(0, 0, travelled(t)), heading: 0 };
  const start = travelled(straight);
  const turn = t - straight;
  const radius = SPEED / TURN_RATE;
  const heading = TURN_RATE * turn;
  return {
    root: new Vector3(radius * (1 - Math.cos(heading)), 0, start + radius * Math.sin(heading)),
    heading,
  };
}

const rad = Math.PI / 180;

/** Local joint rotations for a tick: a walking cycle, a turn lean and a look into the turn. */
function localRotations(tick: number, phase: CouturePhase): Record<Joint, Euler> {
  const w = gaitWeight(tick);
  const cycle = 2 * Math.PI * CADENCE * (Math.max(0, tick - SETTLE_TICKS) / 60);
  const s = Math.sin(cycle);
  const turning = phase === "turn" ? Math.min(1, (tick - SETTLE_TICKS - WALK_TICKS) / 40) : 0;
  const swing = (sign: number) => 21 * rad * w * s * sign;
  // The knee bends through the swing phase, when its thigh moves forward.
  const knee = (sign: number) => -(6 + 34 * Math.max(0, Math.cos(cycle - 0.35) * sign)) * rad * w;
  return {
    pelvis: new Euler(0, 4 * rad * w * s, (-3 * rad * w * s - 3 * rad * turning) as number, "YXZ"),
    // The torso mesh is rigid on the pelvis, so the spine anchor the shawl reads stays with it.
    spine_03: new Euler(0, 0, 0),
    neck_01: new Euler(0, 0, 0),
    head: new Euler(5 * rad * w * Math.sin(2 * cycle) * 0.3, 6 * rad * turning, 0, "YXZ"),
    thigh_l: new Euler(-swing(1), 0, 0),
    thigh_r: new Euler(-swing(-1), 0, 0),
    calf_l: new Euler(-knee(1), 0, 0),
    calf_r: new Euler(-knee(-1), 0, 0),
    foot_l: new Euler(swing(1) * 0.4 + knee(1) * 0.5, 0, 0),
    foot_r: new Euler(swing(-1) * 0.4 + knee(-1) * 0.5, 0, 0),
  };
}

/** Pose every bone for `tick`: world matrices taking rest positions to posed world positions. */
export function poseAt(tick: number): ICouturePoseFrame {
  const phase = phaseAt(tick);
  const { root, heading } = rootAt(tick);
  const local = localRotations(tick, phase);
  const w = gaitWeight(tick);
  const cycle = 2 * Math.PI * CADENCE * (Math.max(0, tick - SETTLE_TICKS) / 60);
  const bob = 0.012 * w * Math.cos(2 * cycle) - 0.01 * w;
  const world = new Map<Joint, Matrix4>();
  const rootMatrix = new Matrix4().makeRotationY(heading).setPosition(root.x, root.y + bob, root.z);
  const q = new Quaternion();
  for (const joint of JOINT_NAMES) {
    const [x, y, z] = REST[joint];
    // Rotate about the rest joint: T(j) R T(-j), under the parent's world transform.
    const about = new Matrix4()
      .makeTranslation(x, y, z)
      .multiply(new Matrix4().makeRotationFromQuaternion(q.setFromEuler(local[joint])))
      .multiply(new Matrix4().makeTranslation(-x, -y, -z));
    const parent = PARENT[joint];
    world.set(
      joint,
      (parent ? (world.get(parent) as Matrix4) : rootMatrix).clone().multiply(about),
    );
  }
  const bones = JOINT_NAMES.map((joint) => world.get(joint) as Matrix4);
  return { phase, bones, inverse: bones.map((m) => m.clone().invert()), root, heading };
}

/** Posed positions and normals of the body mesh. */
export function skinBody(
  body: ICoutureBodyMesh,
  pose: ICouturePoseFrame,
  positions: Float32Array,
  normals: Float32Array,
): void {
  const p = new Vector3();
  const normal = new Matrix4();
  const normalMatrices = pose.bones.map((m) => normal.clone().extractRotation(m));
  for (let v = 0; v < body.bones.length; v++) {
    const bone = body.bones[v] as number;
    p.fromArray(body.rest, v * 3)
      .applyMatrix4(pose.bones[bone] as Matrix4)
      .toArray(positions, v * 3);
    p.fromArray(body.restNormals, v * 3)
      .applyMatrix4(normalMatrices[bone] as Matrix4)
      .toArray(normals, v * 3);
  }
}

/** Posed world joint positions, 3 per joint, in JOINT_NAMES order (the skirt guide's `joints`). */
export function jointPositions(pose: ICouturePoseFrame): Float32Array {
  const out = new Float32Array(JOINT_NAMES.length * 3);
  const p = new Vector3();
  JOINT_NAMES.forEach((joint, i) => {
    p.fromArray(REST[joint])
      .applyMatrix4(pose.bones[i] as Matrix4)
      .toArray(out, i * 3);
  });
  return out;
}

/** The couture anchors and their world rotations (deltas from rest) for `createSunveil.update`. */
export function coutureAnchors(pose: ICouturePoseFrame) {
  const at = (joint: Joint, y: number) =>
    new Vector3(0, y, 0).applyMatrix4(pose.bones[JOINT_NAMES.indexOf(joint)] as Matrix4);
  const rotation = (joint: Joint) =>
    new Quaternion().setFromRotationMatrix(pose.bones[JOINT_NAMES.indexOf(joint)] as Matrix4);
  return {
    head: at("head", ANCHOR.head),
    spine: at("spine_03", ANCHOR.spine),
    pelvis: at("pelvis", ANCHOR.pelvis),
    headRotation: rotation("head"),
    spineRotation: rotation("spine_03"),
    pelvisRotation: rotation("pelvis"),
  };
}

function insidePart(part: Part, q: Vector3, scratch: Vector3): number {
  if (q.distanceToSquared(part.center) > part.bound * part.bound) return 0;
  if (part.kind === "sphere") {
    const d = part.radius - q.distanceTo(part.center);
    return d > 0 ? d : 0;
  }
  const axis = scratch.copy(part.b).sub(part.a);
  const length = axis.length();
  axis.divideScalar(length);
  const rel = q.clone().sub(part.a);
  const t = rel.dot(axis) / length;
  const rings = part.rings;
  const first = rings[0] as readonly [number, number, number];
  const last = rings[rings.length - 1] as readonly [number, number, number];
  if (t <= first[0] || t >= last[0]) return 0;
  let k = 0;
  while (k < rings.length - 2 && ((rings[k + 1] as readonly number[])[0] as number) < t) k++;
  const [t0, a0, b0] = rings[k] as readonly [number, number, number];
  const [t1, a1, b1] = rings[k + 1] as readonly [number, number, number];
  const f = (t - t0) / Math.max(1e-9, t1 - t0);
  const ra = a0 + (a1 - a0) * f;
  const rb = b0 + (b1 - b0) * f;
  const u = rel.dot(part.side) / ra;
  const w = rel.dot(part.third) / rb;
  const r = Math.hypot(u, w);
  // Depth inside the ellipse, in metres along the smaller radius: conservative and only a report.
  return r < 1 ? (1 - r) * Math.min(ra, rb) : 0;
}

/**
 * Count cloth vertices inside the body and the deepest one, in metres. Each point is taken back to
 * each bone's rest frame and tested against that bone's analytic parts.
 */
export function bodyPenetrations(
  pose: ICouturePoseFrame,
  cloth: ArrayLike<number>,
): { count: number; depth: number } {
  const p = new Vector3();
  const q = new Vector3();
  const scratch = new Vector3();
  let count = 0;
  let depth = 0;
  const byBone = JOINT_NAMES.map((joint) => PARTS.filter((part) => part.bone === joint));
  for (let v = 0; v < cloth.length; v += 3) {
    p.set(cloth[v] as number, cloth[v + 1] as number, cloth[v + 2] as number);
    let deepest = 0;
    for (let b = 0; b < byBone.length; b++) {
      const parts = byBone[b] as Part[];
      if (parts.length === 0) continue;
      q.copy(p).applyMatrix4(pose.inverse[b] as Matrix4);
      for (const part of parts) deepest = Math.max(deepest, insidePart(part, q, scratch));
    }
    if (deepest > 0) {
      count++;
      depth = Math.max(depth, deepest);
    }
  }
  return { count, depth };
}

/** A triangle soup to test for crossings: positions and triangle indices. */
export interface IClothSurface {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
}

const EPS = 1e-9;

function segmentCrossesTriangle(
  p: ArrayLike<number>,
  s0: number,
  s1: number,
  a: number,
  b: number,
  c: number,
): boolean {
  const ox = p[s0] as number;
  const oy = p[s0 + 1] as number;
  const oz = p[s0 + 2] as number;
  const dx = (p[s1] as number) - ox;
  const dy = (p[s1 + 1] as number) - oy;
  const dz = (p[s1 + 2] as number) - oz;
  const ax = p[a] as number;
  const ay = p[a + 1] as number;
  const az = p[a + 2] as number;
  const e1x = (p[b] as number) - ax;
  const e1y = (p[b + 1] as number) - ay;
  const e1z = (p[b + 2] as number) - az;
  const e2x = (p[c] as number) - ax;
  const e2y = (p[c + 1] as number) - ay;
  const e2z = (p[c + 2] as number) - az;
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < EPS * EPS) return false;
  const inv = 1 / det;
  const sx = ox - ax;
  const sy = oy - ay;
  const sz = oz - az;
  const u = (sx * hx + sy * hy + sz * hz) * inv;
  if (u <= 0 || u >= 1) return false;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v <= 0 || u + v >= 1) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 0 && t < 1;
}

/**
 * Count edge-through-triangle crossings among cloth triangles: two triangles intersect exactly when
 * an edge of one passes through the other. Triangles sharing a vertex index (or a welded position) are
 * neighbours, not crossings. The surfaces keep their topology, so welds and unique edges are found
 * once, at the positions of the first call; each call then bins the triangles in a counting-sort hash
 * grid and tests every edge against the triangles in its cells.
 */
export function createClothCrossings(
  surfaces: readonly IClothSurface[],
  cell = 0.012,
): () => number {
  let vertexCount = 0;
  let triangleCount = 0;
  for (const s of surfaces) {
    vertexCount += s.positions.length / 3;
    triangleCount += s.indices.length / 3;
  }
  const p = new Float64Array(vertexCount * 3);
  const tri = new Uint32Array(triangleCount * 3);
  const gather = () => {
    let vo = 0;
    for (const s of surfaces) {
      for (let i = 0; i < s.positions.length; i++) p[vo * 3 + i] = s.positions[i] as number;
      vo += s.positions.length / 3;
    }
  };
  let vo = 0;
  let to = 0;
  for (const s of surfaces) {
    for (let i = 0; i < s.indices.length; i++) tri[to * 3 + i] = (s.indices[i] as number) + vo;
    vo += s.positions.length / 3;
    to += s.indices.length / 3;
  }
  gather();
  // Weld coincident positions (seams, crease copies) so they read as shared vertices.
  const weld = new Uint32Array(vertexCount);
  const seen = new Map<string, number>();
  for (let v = 0; v < vertexCount; v++) {
    const key = `${Math.round((p[v * 3] as number) * 1e6)},${Math.round((p[v * 3 + 1] as number) * 1e6)},${Math.round((p[v * 3 + 2] as number) * 1e6)}`;
    const id = seen.get(key);
    if (id === undefined) {
      seen.set(key, v);
      weld[v] = v;
    } else weld[v] = id;
  }
  // Unique welded edges, each with one owning triangle.
  const edges: number[] = [];
  const edgeSeen = new Set<number>();
  for (let t = 0; t < triangleCount; t++)
    for (let e = 0; e < 3; e++) {
      const i = tri[t * 3 + e] as number;
      const j = tri[t * 3 + ((e + 1) % 3)] as number;
      const wi = weld[i] as number;
      const wj = weld[j] as number;
      const edgeKey = Math.min(wi, wj) * vertexCount + Math.max(wi, wj);
      if (edgeSeen.has(edgeKey)) continue;
      edgeSeen.add(edgeKey);
      edges.push(i, j, t);
    }
  let size = 1024;
  while (size < triangleCount * 4) size *= 2;
  const mask = size - 1;
  const start = new Int32Array(size + 1);
  const fill = new Int32Array(size);
  let entries = new Int32Array(triangleCount * 8);
  const stamp = new Int32Array(triangleCount).fill(-1);
  const hash = (x: number, y: number, z: number) =>
    ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & mask;
  const box = new Int32Array(6);
  const bounds = (a: number, b: number, c: number) => {
    for (let k = 0; k < 3; k++) {
      box[k] = Math.floor(
        Math.min(p[a + k] as number, p[b + k] as number, p[c + k] as number) / cell,
      );
      box[k + 3] = Math.floor(
        Math.max(p[a + k] as number, p[b + k] as number, p[c + k] as number) / cell,
      );
    }
  };
  const visit = (a: number, b: number, c: number, each: (h: number) => void) => {
    bounds(a, b, c);
    for (let x = box[0] as number; x <= (box[3] as number); x++)
      for (let y = box[1] as number; y <= (box[4] as number); y++)
        for (let z = box[2] as number; z <= (box[5] as number); z++) each(hash(x, y, z));
  };
  return () => {
    gather();
    // Counting sort of triangles into hash cells: count, prefix sum, place.
    start.fill(0);
    let total = 0;
    for (let t = 0; t < triangleCount; t++) {
      const a = (tri[t * 3] as number) * 3;
      visit(a, (tri[t * 3 + 1] as number) * 3, (tri[t * 3 + 2] as number) * 3, (h) => {
        start[h + 1] = (start[h + 1] as number) + 1;
        total++;
      });
    }
    if (entries.length < total) entries = new Int32Array(total * 2);
    for (let h = 0; h < size; h++) start[h + 1] = (start[h + 1] as number) + (start[h] as number);
    fill.set(start.subarray(0, size));
    for (let t = 0; t < triangleCount; t++) {
      const a = (tri[t * 3] as number) * 3;
      visit(a, (tri[t * 3 + 1] as number) * 3, (tri[t * 3 + 2] as number) * 3, (h) => {
        entries[fill[h] as number] = t;
        fill[h] = (fill[h] as number) + 1;
      });
    }
    stamp.fill(-1);
    const crossed = new Set<number>();
    for (let e = 0; e < edges.length; e += 3) {
      const i = edges[e] as number;
      const j = edges[e + 1] as number;
      const t = edges[e + 2] as number;
      const wi = weld[i] as number;
      const wj = weld[j] as number;
      visit(i * 3, j * 3, j * 3, (h) => {
        for (let q = start[h] as number; q < (start[h + 1] as number); q++) {
          const other = entries[q] as number;
          if (stamp[other] === e) continue;
          stamp[other] = e;
          const a = tri[other * 3] as number;
          const b = tri[other * 3 + 1] as number;
          const c = tri[other * 3 + 2] as number;
          const wa = weld[a] as number;
          const wb = weld[b] as number;
          const wc = weld[c] as number;
          if (wa === wi || wa === wj || wb === wi || wb === wj || wc === wi || wc === wj) continue;
          // One crossing per triangle pair: the edge's owner and the pierced triangle.
          if (segmentCrossesTriangle(p, i * 3, j * 3, a * 3, b * 3, c * 3))
            crossed.add(t < other ? t * triangleCount + other : other * triangleCount + t);
        }
      });
    }
    return crossed.size;
  };
}
