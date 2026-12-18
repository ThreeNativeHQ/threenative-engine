import { multiWeightLayout } from "@threenative/metahuman/rig";
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint32BufferAttribute,
  Vector3,
} from "three";

/**
 * A procedural humanoid built at runtime: 23 bones in metres (+Y up, facing +Z, T-pose bind), one
 * skinned surface whose shoulders and hips blend five to seven bones per vertex (glTF JOINTS_0..1),
 * and four corrective morph targets the RBF solver drives. No binary asset is read or committed.
 */

type Vec = readonly [number, number, number];

const BONES: readonly (readonly [string, number, Vec])[] = [
  ["root", -1, [0, 0, 0]],
  ["pelvis", 0, [0, 0.95, 0]],
  ["spine", 1, [0, 0.14, 0]],
  ["chest", 2, [0, 0.2, 0]],
  ["neck", 3, [0, 0.2, 0]],
  ["head", 4, [0, 0.1, 0]],
  ["jaw", 5, [0, -0.02, 0.02]],
  ["clavicle_l", 3, [0.03, 0.14, 0]],
  ["upperarm_l", 7, [0.14, 0, 0]],
  ["lowerarm_l", 8, [0.28, 0, 0]],
  ["hand_l", 9, [0.25, 0, 0]],
  ["clavicle_r", 3, [-0.03, 0.14, 0]],
  ["upperarm_r", 11, [-0.14, 0, 0]],
  ["lowerarm_r", 12, [-0.28, 0, 0]],
  ["hand_r", 13, [-0.25, 0, 0]],
  ["thigh_l", 1, [0.1, -0.06, 0]],
  ["calf_l", 15, [0, -0.42, 0]],
  ["foot_l", 16, [0, -0.41, 0]],
  ["ball_l", 17, [0, -0.04, 0.13]],
  ["thigh_r", 1, [-0.1, -0.06, 0]],
  ["calf_r", 19, [0, -0.42, 0]],
  ["foot_r", 20, [0, -0.41, 0]],
  ["ball_r", 21, [0, -0.04, 0.13]],
];

export const BONE = Object.fromEntries(BONES.map(([name], index) => [name, index])) as Record<
  string,
  number
>;

/** Corrective morph targets, in the order of `morphTargetInfluences`. */
export const CORRECTIVES = ["shoulder_l", "shoulder_r", "hip_l", "hip_r"] as const;

/** The colour slots a vertex belongs to; `src/render/character.ts` decides how each looks. */
export const Part = { Skin: 0, Cloth: 1, Mouth: 2, Eye: 3, Lip: 4 } as const;
export type Part = (typeof Part)[keyof typeof Part];

interface ISkinRow {
  readonly joints: number[];
  readonly weights: number[];
}

/** Bind-space bone heads and tails, for segment distances. */
function bindJoints(): { heads: Vector3[]; tails: Vector3[] } {
  const heads: Vector3[] = [];
  for (const [, parent, offset] of BONES) {
    const head = new Vector3(...offset);
    if (parent >= 0) head.add(heads[parent] as Vector3);
    heads.push(head);
  }
  const tails = heads.map((head, index) => {
    const child = BONES.findIndex(([, parent]) => parent === index);
    return child >= 0 ? (heads[child] as Vector3).clone() : head.clone();
  });
  return { heads, tails };
}

const JOINTS = bindJoints();
const scratch = new Vector3();

function segmentDistance(point: Vector3, bone: number): number {
  const a = JOINTS.heads[bone] as Vector3;
  const b = JOINTS.tails[bone] as Vector3;
  const ab = scratch.subVectors(b, a);
  const length = ab.lengthSq();
  const t = length < 1e-12 ? 0 : Math.max(0, Math.min(1, point.clone().sub(a).dot(ab) / length));
  return point.distanceTo(a.clone().addScaledVector(ab, t));
}

/**
 * Smooth multi-bone weights: each candidate bone weighs exp(-(d - dmin)^2 / sigma^2) on its distance
 * past the nearest bone, so a joint region blends every bone within reach instead of four.
 */
function skinRow(point: Vector3, candidates: readonly number[], sigma: number): ISkinRow {
  const distances = candidates.map((bone) => segmentDistance(point, bone));
  const nearest = Math.min(...distances);
  const joints: number[] = [];
  const weights: number[] = [];
  for (const [i, bone] of candidates.entries()) {
    const d = (distances[i] as number) - nearest;
    const weight = Math.exp(-(d * d) / (sigma * sigma));
    if (weight > 0.004) {
      joints.push(bone);
      weights.push(weight);
    }
  }
  return { joints, weights };
}

class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly parts: number[] = [];
  readonly rows: ISkinRow[] = [];
  readonly indices: number[] = [];

  vertex(point: Vector3, normal: Vector3, part: Part, row: ISkinRow): number {
    this.positions.push(point.x, point.y, point.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.parts.push(part);
    this.rows.push(row);
    return this.rows.length - 1;
  }

  /** A closed tube along `path` with an elliptical profile, capped at both ends. */
  tube(
    path: readonly Vector3[],
    radius: (t: number, angle: number) => number,
    candidates: readonly number[],
    sigma: number,
    part: (t: number, angle: number) => Part,
    segments = 24,
  ): void {
    const rings: number[][] = [];
    const up = new Vector3();
    for (let r = 0; r < path.length; r++) {
      const t = r / (path.length - 1);
      const here = path[r] as Vector3;
      const ahead = (path[Math.min(path.length - 1, r + 1)] as Vector3)
        .clone()
        .sub(path[Math.max(0, r - 1)] as Vector3)
        .normalize();
      up.set(0, 0, 1);
      if (Math.abs(ahead.dot(up)) > 0.9) up.set(1, 0, 0);
      const side = new Vector3().crossVectors(ahead, up).normalize();
      const front = new Vector3().crossVectors(side, ahead).normalize();
      const ring: number[] = [];
      for (let s = 0; s < segments; s++) {
        const angle = (s / segments) * Math.PI * 2;
        const normal = side
          .clone()
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(front, Math.sin(angle));
        const point = here.clone().addScaledVector(normal, radius(t, angle));
        ring.push(this.vertex(point, normal, part(t, angle), skinRow(point, candidates, sigma)));
      }
      rings.push(ring);
    }
    for (let r = 0; r + 1 < rings.length; r++) {
      const a = rings[r] as number[];
      const b = rings[r + 1] as number[];
      for (let s = 0; s < segments; s++) {
        const n = (s + 1) % segments;
        this.indices.push(a[s] as number, b[s] as number, a[n] as number);
        this.indices.push(a[n] as number, b[s] as number, b[n] as number);
      }
    }
    for (const [end, flip] of [
      [0, true],
      [rings.length - 1, false],
    ] as const) {
      const ring = rings[end] as number[];
      const centre = path[end] as Vector3;
      const normal = (path[end === 0 ? 0 : end - 1] as Vector3)
        .clone()
        .sub(path[end === 0 ? 1 : end] as Vector3)
        .normalize()
        .multiplyScalar(flip ? 1 : -1);
      const cap = this.vertex(
        centre,
        normal,
        part(end === 0 ? 0 : 1, 0),
        skinRow(centre, candidates, sigma),
      );
      for (let s = 0; s < segments; s++) {
        const n = (s + 1) % segments;
        if (flip) this.indices.push(cap, ring[s] as number, ring[n] as number);
        else this.indices.push(cap, ring[n] as number, ring[s] as number);
      }
    }
  }

  /** An ellipsoid whose vertices take their weights from `weigh`. */
  ellipsoid(
    centre: Vector3,
    radii: Vec,
    weigh: (point: Vector3) => ISkinRow,
    part: (point: Vector3) => Part,
    rows = 20,
    columns = 28,
  ): void {
    const start = this.rows.length;
    for (let r = 0; r <= rows; r++) {
      const phi = (r / rows) * Math.PI;
      for (let c = 0; c <= columns; c++) {
        const theta = (c / columns) * Math.PI * 2;
        const unit = new Vector3(
          Math.sin(phi) * Math.sin(theta),
          Math.cos(phi),
          Math.sin(phi) * Math.cos(theta),
        );
        const point = new Vector3(unit.x * radii[0], unit.y * radii[1], unit.z * radii[2]).add(
          centre,
        );
        const normal = new Vector3(
          unit.x / radii[0],
          unit.y / radii[1],
          unit.z / radii[2],
        ).normalize();
        this.vertex(point, normal, part(point), weigh(point));
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const a = start + r * (columns + 1) + c;
        const b = a + columns + 1;
        this.indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
}

function line(points: readonly Vec[], steps: number): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = new Vector3(...(points[i] as Vec));
    const b = new Vector3(...(points[i + 1] as Vec));
    for (let s = 0; s < steps; s++) out.push(a.clone().lerp(b, s / steps));
  }
  out.push(new Vector3(...(points[points.length - 1] as Vec)));
  return out;
}

const fixed =
  (bone: number): ((point: Vector3) => ISkinRow) =>
  () => ({ joints: [bone], weights: [1] });

function buildSurface(): Builder {
  const body = new Builder();
  const B = BONE;
  const torsoBones = [
    B.pelvis,
    B.spine,
    B.chest,
    B.neck,
    B.clavicle_l,
    B.clavicle_r,
    B.upperarm_l,
    B.upperarm_r,
    B.thigh_l,
    B.thigh_r,
  ] as number[];
  // Torso: pelvis to neck, wide enough at the hips to hold the leg tops.
  body.tube(
    line(
      [
        [0, 0.8, 0],
        [0, 0.95, 0],
        [0, 1.1, 0],
        [0, 1.3, 0],
        [0, 1.47, 0],
        [0, 1.56, 0],
      ],
      12,
    ),
    (t, angle) => {
      const profile = (keys: readonly (readonly [number, number])[]) => {
        for (let k = 1; k < keys.length; k++) {
          const [t1, v1] = keys[k] as readonly [number, number];
          const [t0, v0] = keys[k - 1] as readonly [number, number];
          if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
        }
        return (keys[keys.length - 1] as readonly [number, number])[1];
      };
      const width = profile([
        [0, 0.205],
        [0.12, 0.205],
        [0.35, 0.155],
        [0.62, 0.165],
        // Narrow at the shoulders: the arm's shoulder ball covers the torso corner, so the dropped
        // arm meets the torso inside its own surface instead of cutting a seam through it.
        [0.8, 0.115],
        [0.9, 0.085],
        [1, 0.06],
      ]);
      const depth = profile([
        [0, 0.11],
        [0.12, 0.115],
        [0.35, 0.095],
        [0.62, 0.11],
        [0.8, 0.1],
        [0.9, 0.07],
        [1, 0.055],
      ]);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      return 1 / Math.sqrt((c * c) / (width * width) + (s * s) / (depth * depth));
    },
    torsoBones,
    0.07,
    (t) => (t < 0.62 ? Part.Cloth : Part.Skin),
    64,
  );
  for (const side of ["l", "r"] as const) {
    const x = side === "l" ? 1 : -1;
    const arm = [
      B[`clavicle_${side}`],
      B[`upperarm_${side}`],
      B[`lowerarm_${side}`],
      B[`hand_${side}`],
    ];
    // Arm: from inside the shoulder to the fingertips.
    body.tube(
      line(
        [
          [0.08 * x, 1.43, 0],
          [0.17 * x, 1.43, 0],
          [0.45 * x, 1.43, 0],
          [0.7 * x, 1.43, 0],
          [0.84 * x, 1.43, 0],
        ],
        16,
      ),
      (t) =>
        t < 0.15
          ? 0.07 - t * 0.11
          : t < 0.5
            ? 0.058 - t * 0.03
            : t < 0.78
              ? 0.045 - (t - 0.5) * 0.04
              : 0.034,
      [B.chest, B.spine, B.neck, ...arm] as number[],
      0.085,
      () => Part.Skin,
      40,
    );
    const leg = [B[`thigh_${side}`], B[`calf_${side}`], B[`foot_${side}`]];
    // Leg: from inside the hip to the ankle.
    body.tube(
      line(
        [
          [0.1 * x, 0.95, 0],
          [0.1 * x, 0.89, 0],
          [0.1 * x, 0.47, 0],
          [0.1 * x, 0.08, 0],
        ],
        8,
      ),
      (t) => (t < 0.12 ? 0.06 + t * 0.16 : 0.084 - t * 0.04),
      [B.pelvis, B.spine, ...leg] as number[],
      0.09,
      () => Part.Cloth,
    );
    // Foot: heel to toe.
    body.tube(
      line(
        [
          [0.1 * x, 0.05, -0.05],
          [0.1 * x, 0.04, 0.06],
          [0.1 * x, 0.03, 0.17],
        ],
        4,
      ),
      () => 0.04,
      [B[`calf_${side}`], B[`foot_${side}`], B[`ball_${side}`]] as number[],
      0.05,
      () => Part.Cloth,
    );
    // Eye: rigid on the head.
    body.ellipsoid(
      new Vector3(0.035 * x, 1.705, 0.092),
      [0.014, 0.014, 0.01],
      fixed(B.head as number),
      () => Part.Eye,
      8,
      12,
    );
  }
  // Skull, with the neck blending in below.
  body.ellipsoid(
    new Vector3(0, 1.68, 0.005),
    [0.09, 0.115, 0.1],
    (point) => skinRow(point, [B.neck, B.head] as number[], 0.05),
    () => Part.Skin,
  );
  // Mouth interior, rigid on the head and seated behind the chin: a thin slit at rest, open when the jaw drops.
  body.ellipsoid(
    new Vector3(0, 1.603, 0.066),
    [0.03, 0.016, 0.02],
    fixed(B.head as number),
    () => Part.Mouth,
    8,
    12,
  );
  // Lower lip and chin, rigid on the jaw.
  body.ellipsoid(
    new Vector3(0, 1.6, 0.052),
    [0.042, 0.02, 0.04],
    fixed(B.jaw as number),
    (point) => (point.y > 1.606 && point.z > 0.075 ? Part.Lip : Part.Skin),
    10,
    16,
  );
  return body;
}

/** Bind-space corrective deltas: volume pushed out around one joint, along the limb's radial direction. */
function correctiveDeltas(
  positions: readonly number[],
  joint: Vector3,
  axis: Vector3,
  amplitude: number,
  sigma: number,
  bias: Vector3,
): Float32Array {
  const deltas = new Float32Array(positions.length);
  const point = new Vector3();
  const radial = new Vector3();
  for (let i = 0; i < positions.length; i += 3) {
    point.set(positions[i] as number, positions[i + 1] as number, positions[i + 2] as number);
    const offset = point.clone().sub(joint);
    const reach = Math.exp(-offset.lengthSq() / (sigma * sigma));
    if (reach < 1e-3) continue;
    radial.copy(offset).addScaledVector(axis, -offset.dot(axis));
    if (radial.lengthSq() < 1e-10) continue;
    radial.normalize();
    const lean = 0.6 + 0.4 * Math.max(0, radial.dot(bias));
    deltas[i] = radial.x * amplitude * reach * lean;
    deltas[i + 1] = radial.y * amplitude * reach * lean;
    deltas[i + 2] = radial.z * amplitude * reach * lean;
  }
  return deltas;
}

export interface ICharacter {
  readonly mesh: SkinnedMesh;
  readonly bones: readonly Bone[];
  readonly root: Bone;
  /** The most influences any vertex carries, and the JOINTS_n sets the geometry holds. */
  readonly maxInfluences: number;
  readonly skinSets: number;
}

/** Builds the skeleton, the multi-weight geometry and the corrective morphs. */
/** The game assigns the look's material (`src/render/character.ts`) once the geometry exists. */
export function buildCharacter(maxWeights = Number.POSITIVE_INFINITY): ICharacter {
  const surface = buildSurface();
  const count = surface.rows.length;
  // At most `maxWeights` per vertex: the four-weight control arm truncates the same rows.
  const full = surface.rows.map(({ joints, weights }) =>
    joints
      .map((joint, i) => [joint, weights[i] as number] as [number, number])
      .sort((a, b) => b[1] - a[1])
      .slice(0, maxWeights),
  );
  const parents = BONES.map(([, parent]) => parent);
  const layout = multiWeightLayout({
    parents,
    bodyBoneCount: parents.length,
    skin: { offsets: new Uint32Array(count + 1), weights: [], jointIds: [] },
    full,
    anchorVertexCount: count,
    headVertexCount: 0,
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(surface.positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(surface.normals, 3));
  geometry.setAttribute("part", new Float32BufferAttribute(surface.parts, 1));
  geometry.setIndex(new Uint32BufferAttribute(surface.indices, 1));
  layout.apply(
    geometry,
    Array.from({ length: count }, (_, i) => i),
  );

  const { heads } = JOINTS;
  const h = (name: string) => heads[BONE[name] as number] as Vector3;
  geometry.morphAttributes.position = [
    correctiveDeltas(
      surface.positions,
      h("upperarm_l"),
      new Vector3(1, 0, 0),
      0.05,
      0.08,
      new Vector3(0, 1, 0),
    ),
    correctiveDeltas(
      surface.positions,
      h("upperarm_r"),
      new Vector3(1, 0, 0),
      0.05,
      0.08,
      new Vector3(0, 1, 0),
    ),
    correctiveDeltas(
      surface.positions,
      h("thigh_l"),
      new Vector3(0, 1, 0),
      0.1,
      0.13,
      new Vector3(0, 0, -1),
    ),
    correctiveDeltas(
      surface.positions,
      h("thigh_r"),
      new Vector3(0, 1, 0),
      0.1,
      0.13,
      new Vector3(0, 0, -1),
    ),
  ].map((deltas) => new Float32BufferAttribute(deltas, 3));
  geometry.morphTargetsRelative = true;

  const bones = BONES.map(([name, , offset]) => {
    const bone = new Bone();
    bone.name = name;
    bone.position.set(...offset);
    return bone;
  });
  for (const [index, [, parent]] of BONES.entries())
    if (parent >= 0) (bones[parent] as Bone).add(bones[index] as Bone);
  const root = bones[0] as Bone;
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  mesh.add(root);
  mesh.frustumCulled = false;
  root.updateMatrixWorld(true);
  mesh.bind(new Skeleton(bones));
  mesh.morphTargetInfluences = CORRECTIVES.map(() => 0);
  return { mesh, bones, root, maxInfluences: layout.maximum, skinSets: layout.sets };
}
