/**
 * Skinned cloth for `SoftBody3D` (PRD-911): a cape, skirt or coat tail on an animated character.
 *
 * The solver follows Unreal Chaos Cloth's per-substep order (UE 5.8.3:
 * Engine/Source/Runtime/Experimental/Chaos/Private/Chaos/SoftsEvolution.cpp:428-640): kinematic
 * particles take the interpolated animation, free particles integrate, then stretch and bend
 * constraints, long-range tethers and body collisions run. It simulates in world space and gives the
 * cloth back only part of the reference bone's motion, as Unreal's velocity scales do
 * (ChaosClothConfig.h:413,446, default 0.75). A root jump past the teleport distance carries the cloth
 * with no velocity (SkeletalMeshComponent.cpp:471-473). Body capsules follow bones and are
 * interpolated per substep with thickness 1 cm and friction 0.8 (PBDSoftBodyCollisionConstraint.h:215-217).
 *
 * The algorithms borrow from two MIT projects, ported rather than copied:
 * three-simplecloth (c) 2026 bandinopla — the vertex-colour mask (1 follows the skin, 0 simulates) and
 * the world-space skinned pins; threejs-particle-fluids (c) Dominic Greenheck — the geodesic tether
 * build (Kim 2012 long-range attachments). See THIRD_PARTY_NOTICES.md.
 *
 * Every per-vertex table is a static storage buffer and every per-frame value is a uniform read at a
 * constant index, because the owned engine reads uniform arrays only at constant indices. Positions
 * never leave the GPU unless the game asks for readback.
 */
import {
  Box3,
  type BufferGeometry,
  Matrix4,
  type Object3D,
  Quaternion,
  type SkinnedMesh,
  Vector3,
  Vector4,
} from "three";
import {
  Fn,
  If,
  Loop,
  cross,
  exp,
  float,
  instanceIndex,
  instancedArray,
  length,
  max,
  min,
  mix,
  uniform,
  uniformArray,
  vec3,
  vec4,
  workgroupArray,
  workgroupBarrier,
} from "three/tsl";
import type { ComputeNode, Node, StorageBufferNode, UniformArrayNode } from "three/webgpu";
import { buildClothTopology } from "./softbody-topology.js";
import { compactClothVec3Readback } from "./softbody.js";

/** A vec4 uniform array built from vectors: three r188 types `array` as nullable, these never are. */
type Vector4Rows = UniformArrayNode<"vec4"> & { array: Vector4[] };

/** A capsule that follows a bone: from `start` to `end`, both in the bone's local space. */
export interface ISoftBodyCapsule {
  readonly bone: Object3D;
  /** Bone-local start point; the bone origin by default. */
  readonly start?: Vector3;
  /** Bone-local end point. */
  readonly end: Vector3;
  /** World-space radius in metres. */
  readonly radius: number;
}

export type SoftBodyMaskSource = "color.r" | "color.g" | "color.b" | "color.a" | ArrayLike<number>;

/** Options for a `SoftBody3D` built on a `SkinnedMesh`. Every value is a named override. */
export interface ISkinnedSoftBody3DOptions {
  /**
   * Per-vertex cloth mask: 1 follows the skin (pinned), 0 simulates, values between blend. A vertex
   * colour channel or one number per source vertex. Default: "color.r" when the mesh has colours,
   * else the vertices skinned only to leaf bones simulate and the rest follow the skin.
   */
  readonly cloth?: SoftBodyMaskSource;
  /** Substeps per fixed step. Default 6. */
  readonly substeps?: number;
  /**
   * Constraint iterations per substep. On the one-dispatch path (see `singleDispatch`) each is a sweep
   * of per-constraint coloured Gauss-Seidel, any whole number from 1 (Chaos's stock count). On the multi-dispatch
   * path each is a Jacobi pass, and the count must be even and at least 2. Default 2.
   */
  readonly iterations?: number;
  /**
   * Solve a whole frame (carry, every substep, every constraint sweep and the collision pass) in one
   * compute dispatch with one workgroup of 256 threads, one per particle, and workgroup barriers
   * between the steps (PRD-913). Default: true when the cloth has at most 256 particles. `false` keeps
   * one compute call per substep with Jacobi passes. `true` with more than 256 particles throws.
   */
  readonly singleDispatch?: boolean;
  /**
   * Strength of the centrifugal force the reference bone's turning puts on the cloth, 0..2: 1 is Chaos
   * Cloth's FullScale model, 0 is none. The force is -w x (w x (x - bone position)) with w the bone's full
   * turn rate this step, whatever `angularVelocityScale` removes from the carry
   * (UE 5.8.3: Engine/Plugins/ChaosCloth/Source/ChaosCloth/Public/ChaosCloth/ChaosClothConfig.h:475-492,
   * Engine/Plugins/ChaosCloth/Source/ChaosCloth/Private/ChaosCloth/ChaosClothingSimulationSolver.cpp:1341-1349,
   * Engine/Source/Runtime/Experimental/Chaos/Public/Chaos/SoftsExternalForces.h:61-65,226). Default 1.
   */
  readonly fictitiousAngularScale?: number;
  /** Stretch constraint stiffness, 0..1. Default 1. */
  readonly stretchStiffness?: number;
  /** Bend constraint stiffness, 0..1. Default 0.25. */
  readonly bendStiffness?: number;
  /**
   * Global velocity damping per second. Default -ln(1 - 0.01) × 60 ≈ 0.603: Chaos Cloth's stock
   * DampingCoefficient 0.01 per step at its 60 Hz solver frequency
   * (UE 5.8.3: Engine/Plugins/ChaosCloth/Source/ChaosCloth/Public/ChaosCloth/ChaosClothConfig.h:289,
   * Engine/Source/Runtime/Experimental/Chaos/Private/Chaos/SoftsEvolution.cpp:60).
   */
  readonly damping?: number;
  /** World gravity, m/s². Default (0, -9.81, 0). */
  readonly gravity?: readonly [number, number, number];
  /** World wind velocity, m/s. Default: the sum of the `WindField3D`s at the scene root, read every step. */
  readonly wind?: readonly [number, number, number];
  /**
   * Per-triangle aerodynamic drag coefficient, Chaos Cloth's model: each triangle feels
   * ¼ρ·2A·((Cd − Cl)(V·N)V + Cl|V|²N) with V the wind relative to the triangle. Default 0.035
   * (UE 5.8.3: Engine/Plugins/ChaosCloth/Source/ChaosCloth/Public/ChaosCloth/ChaosClothConfig.h:318,
   * Engine/Source/Runtime/Experimental/Chaos/Public/Chaos/VelocityField.h:228).
   */
  readonly drag?: number;
  /** Per-triangle aerodynamic lift coefficient. Default 0.035 (ChaosClothConfig.h:344). */
  readonly lift?: number;
  /** Air density, kg/m³. Default 1.225 (VelocityField.h:21). */
  readonly fluidDensity?: number;
  /** Cloth areal density, kg/m², which sets each particle's mass. Default 0.35 (ChaosClothConfig.h:120). */
  readonly density?: number;
  /** Share of the reference bone's linear motion the cloth feels as inertia. Unreal default 0.75. */
  readonly velocityScale?: number;
  /** Share of the reference bone's rotation the cloth feels as inertia. Unreal default 0.75. */
  readonly angularVelocityScale?: number;
  /** The bone whose motion `velocityScale` splits. Default: the skeleton's first bone. */
  readonly referenceBone?: Object3D;
  /** A reference-bone move longer than this in one step is a teleport. Default 3 m × height / 1.8 m. */
  readonly teleportDistance?: number;
  /** A reference-bone turn larger than this in one step (radians) is a teleport. Default π/2. */
  readonly teleportRotation?: number;
  /** Body capsules: "auto" measures them from the character's skin; false turns them off. */
  readonly bodyColliders?: "auto" | false | readonly ISoftBodyCapsule[];
  /** Collision thickness in metres. Unreal default 0.01. */
  readonly colliderThickness?: number;
  /** Collision friction. Unreal default 0.8. */
  readonly friction?: number;
  /** Long-range tethers from each free particle to its nearest pin. Default true. */
  readonly tethers?: boolean;
  /**
   * Tether slack as a fraction of the geodesic rest distance. Default 0: Chaos Cloth's stock
   * TetherScale 1 (UE 5.8.3: Engine/Plugins/ChaosCloth/Source/ChaosCloth/Public/ChaosCloth/ChaosClothConfig.h:211).
   */
  readonly tetherSlack?: number;
  /** Hide the source SkinnedMesh, which this node draws in its place. Default true. */
  readonly hideSource?: boolean;
  /** Fixed step in seconds. Default 1/60. */
  readonly timeStep?: number;
  /**
   * Reset the cloth to its rest pose when any stretch edge exceeds this multiple of its rest
   * length. Off by default, as in Chaos Cloth (UE 5.8.3:
   * Engine/Source/Runtime/Experimental/Chaos/Public/Chaos/PBDExtremeDeformationConstraints.h:20,40,
   * Engine/Plugins/ChaosCloth/Source/ChaosCloth/Private/ChaosCloth/ChaosClothingSimulationSolver.cpp:2278,2293-2330).
   * Needs `readbackEveryFrames`: without a CPU sample there is nothing to measure, so it throws.
   */
  readonly extremeDeformationEdgeRatio?: number;
  /** Copy positions to the CPU every N steps; 0 (default) never reads back. */
  readonly readbackEveryFrames?: number;
  /** Copies of the GPU state kept in flight for `takeSamples()`; default 1, the gameplay path. */
  readonly readbackInFlight?: number;
  /**
   * Take the settings the Dev Dashboard's Cloth Lab wrote into the mesh's `userData.tn_cloth` (a
   * glTF node's `extras`, set from Blender with the lab's script). Any option given here wins over
   * the stored one. Omitting the options argument altogether reads `userData.tn_cloth` the same way.
   */
  readonly fromUserData?: boolean;
}

/**
 * The Cloth Lab's export, as it rides on a mesh in `userData.tn_cloth`. `model`, `clip` and
 * `moveSpeed` describe the lab view only; `clothBones` and `options` are what the solver takes.
 */
export interface ISoftBodyClothSettings {
  readonly model?: string;
  readonly mesh?: string;
  /** Names of the bones that move the cloth: a vertex with no weight on them follows the skin. */
  readonly clothBones?: readonly string[];
  readonly clip?: string;
  readonly moveSpeed?: number;
  /** Only the values that differ from the engine defaults. */
  readonly options?: Partial<ISkinnedSoftBody3DOptions>;
}

/** The solver options a lab export may carry: the ones that change look and feel. */
export const CLOTH_LAB_OPTION_KEYS = [
  "substeps",
  "iterations",
  "stretchStiffness",
  "bendStiffness",
  "damping",
  "gravity",
  "wind",
  "drag",
  "lift",
  "fluidDensity",
  "density",
  "velocityScale",
  "angularVelocityScale",
  "colliderThickness",
  "friction",
  "tethers",
  "tetherSlack",
] as const;

function boneTable(mesh: SkinnedMesh): Float32Array {
  const table = mesh.skeleton.boneMatrices;
  if (table === null)
    throw new Error("SoftBody3D skinned cloth needs an initialised skeleton (boneMatrices).");
  return table;
}

const skinScratch = {
  sum: new Vector3(),
  base: new Vector3(),
  part: new Vector3(),
  bone: new Matrix4(),
};

/**
 * @internal A vertex's skinned world position: meshWorld · bindInverse · Σ wₖ boneWorldₖ · boneInverseₖ · bind · p.
 * three's `applyBoneTransform` math, written out because the owned engine's SkinnedMesh does not bind it.
 * It reads `skeleton.boneMatrices` (boneWorld · boneInverse), the one skinning table both engines expose;
 * call `skeleton.update()` first.
 */
export function skinnedWorldPosition(mesh: SkinnedMesh, vertex: number, out: Vector3): Vector3 {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  const { sum, base, part, bone } = skinScratch;
  base.fromBufferAttribute(position, vertex).applyMatrix4(mesh.bindMatrix);
  sum.set(0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const weight = skinWeight.getComponent(vertex, k);
    if (weight === 0) continue;
    const index = skinIndex.getComponent(vertex, k);
    bone.fromArray(boneTable(mesh), index * 16);
    sum.addScaledVector(part.copy(base).applyMatrix4(bone), weight);
  }
  return out.copy(sum).applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
}

/**
 * The cloth mask for a set of bones: 1 (follows the skin) for a vertex with no weight on any of the
 * named bones, 0 (simulates) for the rest. Binary on purpose: a partial mask puts every bone of the
 * blended vertices among the pins, and the pins take at most `MAX_PIN_BONES`. A weight at or below
 * 1e-3 counts as none, as it does for the pins.
 * @situation pick which part of a rigged mesh is cloth from its bone names
 * @example const cloth = clothMaskFromBones(capeSkinnedMesh, ["CapeL0", "CapeC0", "CapeR0"]); new SoftBody3D(capeSkinnedMesh, { cloth });
 */
export function clothMaskFromBones(mesh: SkinnedMesh, boneNames: Iterable<string>): Float32Array {
  const names = new Set(boneNames);
  const index = mesh.geometry.getAttribute("skinIndex");
  const weight = mesh.geometry.getAttribute("skinWeight");
  if (index === undefined || weight === undefined)
    throw new Error("clothMaskFromBones needs skinIndex and skinWeight attributes.");
  const bones = mesh.skeleton.bones;
  const mask = new Float32Array(index.count).fill(1);
  for (let v = 0; v < index.count; v++)
    for (let k = 0; k < 4; k++) {
      const bone = bones[index.getComponent(v, k)];
      if (bone !== undefined && names.has(bone.name) && weight.getComponent(v, k) > MIN_BONE_WEIGHT)
        mask[v] = 0;
    }
  return mask;
}

/**
 * @internal The lab settings stored on a mesh, or undefined. `userData.tn_cloth` is a JSON string
 * (what Blender writes) or an object; the options keep only the lab's own keys, and a boolean that
 * Blender stored as 0 or 1 is read as a boolean.
 */
export function clothSettingsFromUserData(mesh: SkinnedMesh): ISoftBodyClothSettings | undefined {
  // quality-allow: tn_cloth is the Blender custom property name the lab writes into extras.
  // biome-ignore lint/style/useNamingConvention: the key is the Blender custom property name.
  const stored: unknown = (mesh.userData as { tn_cloth?: unknown }).tn_cloth;
  if (stored === undefined || stored === null) return undefined;
  const parsed = (typeof stored === "string" ? JSON.parse(stored) : stored) as Record<
    string,
    unknown
  >;
  if (typeof parsed !== "object" || parsed === null)
    throw new Error(`SoftBody3D: ${mesh.name}.userData.tn_cloth must be a JSON object.`);
  const given = (parsed.options ?? {}) as Record<string, unknown>;
  const options: Record<string, unknown> = {};
  for (const key of CLOTH_LAB_OPTION_KEYS) {
    const value = given[key];
    if (value === undefined) continue;
    options[key] = key === "tethers" ? value === true || value === 1 : value;
  }
  return { ...(parsed as object), options } as ISoftBodyClothSettings;
}

/**
 * @internal The options a skinned `SoftBody3D` runs with: the ones given, or, when none were given or
 * `fromUserData` is true, the mesh's stored lab settings with the cloth mask built from its bones.
 */
export function resolveClothOptions(
  mesh: SkinnedMesh,
  given: ISkinnedSoftBody3DOptions | undefined,
): ISkinnedSoftBody3DOptions {
  if (given !== undefined && given.fromUserData !== true) return given;
  const stored = clothSettingsFromUserData(mesh);
  if (stored === undefined) {
    if (given === undefined) return {};
    throw new Error(
      `SoftBody3D fromUserData: ${mesh.name || "the mesh"} has no userData.tn_cloth.`,
    );
  }
  const mask =
    stored.clothBones === undefined ? {} : { cloth: clothMaskFromBones(mesh, stored.clothBones) };
  return { ...stored.options, ...mask, ...given };
}

/** @internal Up to this many bones move the pinned vertices (unrolled at constant indices). */
export const MAX_PIN_BONES = 8;
/** A skin weight at or below this does not make a bone a pin or a cloth bone: exporters leave quantised dust (1e-4) on neighbouring bones. */
const MIN_BONE_WEIGHT = 1e-3;
/** Unreal's FPhysAssetCreateParams::MinBoneSize, 20 cm, in metres. */
const MIN_BONE_SIZE = 0.2;
/** @internal Up to this many body capsules (unrolled at constant indices). */
export const MAX_BODY_CAPSULES = 16;
/** A counted loop whose index has its own name, so nested loops keep every index in reach; three's types fix it to `i`. */
export const countLoop = <T extends "uint" | "int" = "uint">(
  name: string,
  end: number,
  body: (index: Node<T>) => void,
  type?: T,
): void =>
  // quality-allow: three's Loop types fix the index name to `i`; the runtime takes any `name`.
  (Loop as unknown as (p: object, f: (inputs: Record<string, Node<T>>) => void) => void)(
    { type: type ?? "uint", start: 0, end, name },
    (inputs) => body(inputs[name] as Node<T>),
  );

/** A workgroup-shared vec3 array, one slot per thread; three's types omit its `element`. */
export const workgroupVec3 = (count = SINGLE_DISPATCH_MAX): StorageBufferNode<"vec3"> =>
  // quality-allow: three's WorkgroupInfoNode types omit `element`, which the runtime node has.
  workgroupArray("vec3", count) as unknown as StorageBufferNode<"vec3">;

/** One workgroup of this many threads solves the whole cloth in one dispatch; WebGPU's default invocation limit. */
export const SINGLE_DISPATCH_MAX = 256;
/** @internal Jacobi over-relaxation over the stretch constraints. */
const RELAXATION = 1.8;

export type SoftBodyResetCause = "teleport" | "manual" | "extremeDeformation";

function check(name: string, value: number, min = 0, maxValue = Number.POSITIVE_INFINITY): number {
  if (!Number.isFinite(value) || value < min || value > maxValue)
    throw new Error(`SoftBody3D.${name} must be a finite number in [${min}, ${maxValue}].`);
  return value;
}

function vec(
  name: string,
  value: readonly [number, number, number] | undefined,
  fallback: Vector3,
) {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length !== 3)
    throw new Error(`SoftBody3D.${name} must contain three numbers.`);
  return new Vector3(
    check(`${name}.x`, value[0], -1e9),
    check(`${name}.y`, value[1], -1e9),
    check(`${name}.z`, value[2], -1e9),
  );
}

/** @internal Per-source-vertex mask; 1 follows the skin. */
export function readClothMask(
  geometry: BufferGeometry,
  source: SoftBodyMaskSource | undefined,
  leafWeighted: (vertex: number) => boolean,
): { readonly mask: Float32Array; readonly chosen: string } {
  const count = geometry.getAttribute("position").count;
  const mask = new Float32Array(count);
  if (source !== undefined && typeof source !== "string") {
    if (source.length !== count)
      throw new Error(`SoftBody3D.cloth has ${source.length} values for ${count} vertices.`);
    for (let v = 0; v < count; v++) mask[v] = check("cloth[]", source[v] as number, 0, 1);
    return { mask, chosen: "array" };
  }
  const colour = geometry.getAttribute("color");
  if (source !== undefined || colour !== undefined) {
    const channel = source ?? "color.r";
    if (colour === undefined)
      throw new Error(`SoftBody3D.cloth is "${channel}" but the mesh has no color attribute.`);
    const lane = "rgba".indexOf(channel.slice(-1));
    if (lane >= colour.itemSize)
      throw new Error(
        `SoftBody3D.cloth is "${channel}" but the color attribute has ${colour.itemSize} lanes.`,
      );
    for (let v = 0; v < count; v++)
      mask[v] = Math.min(1, Math.max(0, colour.getComponent(v, lane)));
    return { mask, chosen: channel };
  }
  for (let v = 0; v < count; v++) mask[v] = leafWeighted(v) ? 0 : 1;
  return { mask, chosen: "leaf-bones" };
}

/** @internal Padded adjacency: stretch edges (rest > 0) and bend pairs across shared edges (rest < 0). */
export function buildClothAdjacency(
  unique: Float32Array,
  triangles: Uint32Array,
): {
  readonly neighbors: Float32Array;
  readonly counts: Uint32Array;
  readonly maxNeighbors: number;
  readonly edges: Map<number, number[]>;
} {
  const vertexCount = unique.length / 3;
  const lists: Array<Array<[number, number]>> = Array.from({ length: vertexCount }, () => []);
  const distance = (a: number, b: number) =>
    Math.hypot(
      (unique[a * 3] as number) - (unique[b * 3] as number),
      (unique[a * 3 + 1] as number) - (unique[b * 3 + 1] as number),
      (unique[a * 3 + 2] as number) - (unique[b * 3 + 2] as number),
    );
  const edges = new Map<number, number[]>();
  const opposite = new Map<number, number[]>();
  const key = (a: number, b: number) => (a < b ? a * vertexCount + b : b * vertexCount + a);
  for (let t = 0; t < triangles.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = triangles[t + e] as number;
      const b = triangles[t + ((e + 1) % 3)] as number;
      const c = triangles[t + ((e + 2) % 3)] as number;
      if (a === b) continue;
      const k = key(a, b);
      if (!opposite.has(k)) {
        opposite.set(k, []);
        lists[a]?.push([b, distance(a, b)]);
        lists[b]?.push([a, distance(a, b)]);
        const list = edges.get(a) ?? [];
        list.push(b);
        edges.set(a, list);
        const back = edges.get(b) ?? [];
        back.push(a);
        edges.set(b, back);
      }
      opposite.get(k)?.push(c);
    }
  for (const corners of opposite.values()) {
    if (corners.length !== 2) continue;
    const [c, d] = corners as [number, number];
    if (c === d || lists[c]?.some(([n]) => n === d)) continue;
    lists[c]?.push([d, -distance(c, d)]);
    lists[d]?.push([c, -distance(c, d)]);
  }
  const maxNeighbors = Math.max(1, ...lists.map((list) => list.length));
  const neighbors = new Float32Array(vertexCount * maxNeighbors * 2);
  const counts = new Uint32Array(vertexCount);
  lists.forEach((list, v) => {
    counts[v] = list.length;
    list.forEach(([n, rest], slot) => {
      neighbors[(v * maxNeighbors + slot) * 2] = n;
      neighbors[(v * maxNeighbors + slot) * 2 + 1] = rest;
    });
  });
  return { neighbors, counts, maxNeighbors, edges };
}

/** One colour of the cloth's constraints: rows `start..start+count` of the packed table share no particle. */
export interface IClothConstraintBatch {
  readonly start: number;
  readonly count: number;
  /** True for bend pairs; bend batches come first, so each sweep ends on the stretch constraints. */
  readonly bend: boolean;
}

/**
 * @internal Chaos Cloth's constraint colouring (UE 5.8.3: PBDSpringConstraints.cpp:37-71): the spring
 * constraints are coloured apart so each colour's constraints touch distinct particles and apply their
 * whole correction in place at once. Bend pairs and stretch edges are coloured apart, bend first so a sweep ends on stretch. A
 * constraint between two pinned particles moves neither and is dropped. Rows are `(i, j, rest, share)`
 * with `rest < 0` for a bend pair and `share` the part of the correction particle `i` takes: 0 when it
 * is pinned, 1 when only `j` is, else one half.
 */
export function colourClothConstraints(
  adjacency: Pick<ReturnType<typeof buildClothAdjacency>, "neighbors" | "counts" | "maxNeighbors">,
  pinned: (vertex: number) => boolean,
): { readonly data: Float32Array; readonly batches: readonly IClothConstraintBatch[] } {
  const springs: Array<{ i: number; j: number; rest: number }> = [];
  adjacency.counts.forEach((count, i) => {
    for (let slot = 0; slot < count; slot++) {
      const entry = (i * adjacency.maxNeighbors + slot) * 2;
      const j = adjacency.neighbors[entry] as number;
      if (i < j && !(pinned(i) && pinned(j)))
        springs.push({ i, j, rest: adjacency.neighbors[entry + 1] as number });
    }
  });
  const rows: typeof springs = [];
  const batches: IClothConstraintBatch[] = [];
  for (const bend of [true, false]) {
    const used: Array<Set<number>> = Array.from(
      { length: adjacency.counts.length },
      () => new Set(),
    );
    const colours: Array<typeof springs> = [];
    for (const spring of springs) {
      if (spring.rest < 0 !== bend) continue;
      let colour = 0;
      while (
        (used[spring.i] as Set<number>).has(colour) ||
        (used[spring.j] as Set<number>).has(colour)
      )
        colour++;
      (used[spring.i] as Set<number>).add(colour);
      (used[spring.j] as Set<number>).add(colour);
      if (colours[colour] === undefined) colours[colour] = [];
      colours[colour]?.push(spring);
    }
    for (const colour of colours) {
      batches.push({ start: rows.length, count: colour.length, bend });
      rows.push(...colour);
    }
  }
  const data = new Float32Array(rows.length * 4);
  rows.forEach(({ i, j, rest }, row) =>
    data.set([i, j, rest, pinned(i) ? 0 : pinned(j) ? 1 : 0.5], row * 4),
  );
  return { data, batches };
}

/** @internal Nearest pin and geodesic distance per vertex (multi-source Dijkstra over edges). */
export function buildTethers(
  unique: Float32Array,
  edges: Map<number, number[]>,
  pinned: (vertex: number) => boolean,
): { readonly anchor: Int32Array; readonly distance: Float32Array } {
  const count = unique.length / 3;
  const anchor = new Int32Array(count).fill(-1);
  const distance = new Float32Array(count).fill(Number.POSITIVE_INFINITY);
  const done = new Uint8Array(count);
  for (let v = 0; v < count; v++)
    if (pinned(v)) {
      anchor[v] = v;
      distance[v] = 0;
    }
  // A binary heap ordered by distance, then by vertex. An improved vertex is pushed again, and its
  // older entry is skipped because the vertex is done by then.
  const heap: number[] = [];
  const keys: number[] = [];
  const before = (a: number, b: number) =>
    (keys[a] as number) < (keys[b] as number) ||
    (keys[a] === keys[b] && (heap[a] as number) < (heap[b] as number));
  const swap = (a: number, b: number) => {
    [heap[a], heap[b]] = [heap[b] as number, heap[a] as number];
    [keys[a], keys[b]] = [keys[b] as number, keys[a] as number];
  };
  const push = (vertex: number) => {
    let at = heap.push(vertex) - 1;
    keys.push(distance[vertex] as number);
    for (let up = (at - 1) >> 1; at > 0 && before(at, up); up = (at - 1) >> 1) {
      swap(at, up);
      at = up;
    }
  };
  const pop = (): number => {
    const top = heap[0] as number;
    swap(0, heap.length - 1);
    heap.pop();
    keys.pop();
    for (let at = 0; ; ) {
      let least = at;
      for (const child of [2 * at + 1, 2 * at + 2])
        if (child < heap.length && before(child, least)) least = child;
      if (least === at) return top;
      swap(at, least);
      at = least;
    }
  };
  for (let v = 0; v < count; v++) if (anchor[v] === v) push(v);
  while (heap.length > 0) {
    const best = pop();
    if (done[best]) continue;
    done[best] = 1;
    for (const n of edges.get(best) ?? []) {
      const step = Math.hypot(
        (unique[best * 3] as number) - (unique[n * 3] as number),
        (unique[best * 3 + 1] as number) - (unique[n * 3 + 1] as number),
        (unique[best * 3 + 2] as number) - (unique[n * 3 + 2] as number),
      );
      const through = (distance[best] as number) + step;
      if (through < (distance[n] as number)) {
        distance[n] = through;
        anchor[n] = anchor[best] as number;
        push(n);
      }
    }
  }
  return { anchor, distance };
}

/**
 * Measure body capsules from every other SkinnedMesh on the same skeleton: one per bone that carries
 * at least 24 skin vertices, longest-weighted first. Each radius stops `clearance` short of every point
 * in `clearOf` (the cloth's rest world positions). The skinned `SoftBody3D` calls it with its own rest
 * pose and collision thickness, so a probe that calls it the same way reads the solver's capsules.
 * `clothBones` are the cloth's own simulated bones: no capsule rides them, because a capsule glued to the
 * bones that move the cloth (an outline shell skinned to the same cape bones) would push the cloth away from itself.
 * @situation measure the body capsules a cape or skirt collides with
 * @situation check whether cloth is inside a skinned character's body
 * @example const capsules = measureBodyCapsules(capeSkinnedMesh); // [{ bone, start, end, radius }, ...]
 */
export function measureBodyCapsules(
  source: SkinnedMesh,
  maxCapsules = MAX_BODY_CAPSULES,
  clearOf: ArrayLike<number> = [],
  clearance = 0,
  clothBones: ReadonlySet<Object3D> = new Set(),
): ISoftBodyCapsule[] {
  let top: Object3D = source;
  while (top.parent !== null) top = top.parent;
  const bones = new Set<Object3D>(source.skeleton.bones);
  const bodies: SkinnedMesh[] = [];
  top.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh === source || mesh.isSkinnedMesh !== true) return;
    if (mesh.skeleton.bones.some((bone) => bones.has(bone))) bodies.push(mesh);
  });
  const byBone = new Map<Object3D, Vector3[]>();
  const point = new Vector3();
  for (const body of bodies) {
    body.updateWorldMatrix(true, false);
    body.skeleton.update();
    const skinIndex = body.geometry.getAttribute("skinIndex");
    const skinWeight = body.geometry.getAttribute("skinWeight");
    const count = body.geometry.getAttribute("position").count;
    for (let v = 0; v < count; v++) {
      let lane = 0;
      for (let k = 1; k < 4; k++)
        if (skinWeight.getComponent(v, k) > skinWeight.getComponent(v, lane)) lane = k;
      const bone = body.skeleton.bones[skinIndex.getComponent(v, lane)];
      if (bone === undefined || clothBones.has(bone)) continue;
      skinnedWorldPosition(body, v, point);
      const list = byBone.get(bone) ?? [];
      list.push(point.clone());
      byBone.set(bone, list);
    }
  }
  // Unreal's physics-asset rule: walk the skeleton from the leaves up, and a bone whose skin (plus what
  // merged into it) spans less than MinBoneSize merges into its parent, so fingers and toes become part
  // of the hand and foot instead of taking capsule slots (UE 5.8.3:
  // Engine/Source/Developer/PhysicsUtilities/Private/PhysicsAssetUtils.cpp:321-345, size from
  // CalcBoneInfoLength :160-177, MinBoneSize 20 cm in PhysicsAssetUtils.h:46).
  const merged = new Map<Object3D, number>();
  const inverse = new Matrix4();
  for (let index = source.skeleton.bones.length - 1; index >= 0; index--) {
    const bone = source.skeleton.bones[index] as Object3D;
    const points = byBone.get(bone) ?? [];
    bone.updateWorldMatrix(true, false);
    inverse.copy(bone.matrixWorld).invert();
    const box = new Box3();
    for (const p of points) box.expandByPoint(point.copy(p).applyMatrix4(inverse));
    const size = (merged.get(bone) ?? 0) + (box.isEmpty() ? 0 : box.getSize(point).length() / 2);
    merged.set(bone, size);
    const parent = bone.parent;
    if (size >= MIN_BONE_SIZE || parent === null || !bones.has(parent)) continue;
    merged.set(parent, (merged.get(parent) ?? 0) + size);
    if (points.length > 0) byBone.set(parent, [...(byBone.get(parent) ?? []), ...points]);
    byBone.delete(bone);
  }
  const capsules: Array<ISoftBodyCapsule & { readonly weight: number }> = [];
  const a = new Vector3();
  const b = new Vector3();
  for (const [bone, points] of byBone) {
    if (!((merged.get(bone) ?? 0) >= MIN_BONE_SIZE) || points.length < 4) continue;
    bone.updateWorldMatrix(true, false);
    // Unreal's auto capsule (UE 5.8.3: PhysicsAssetUtils.cpp:864-868, 881-889, 944-965): the principal
    // axis of the skin's covariance, the skin's box in that frame, then a capsule along the box's longest
    // side whose segment is that half-side and whose radius is the larger other half-side, both x1.01.
    const fit = fitCapsule(points);
    a.copy(fit.start);
    b.copy(fit.end);
    const ab = b.clone().sub(a);
    let radius = fit.radius;
    // A cloth that fits at rest stays at rest: no capsule may reach a rest cloth vertex, or collision and
    // the pins fight from the first step and the fight turns into velocity once the body moves.
    for (let v = 0; v + 2 < clearOf.length; v += 3) {
      point.set(clearOf[v] as number, clearOf[v + 1] as number, clearOf[v + 2] as number);
      const t =
        ab.lengthSq() > 1e-10
          ? Math.min(1, Math.max(0, point.clone().sub(a).dot(ab) / ab.lengthSq()))
          : 0;
      radius = Math.min(radius, point.distanceTo(a.clone().addScaledVector(ab, t)) - clearance);
    }
    if (!(radius > 1e-3)) continue;
    inverse.copy(bone.matrixWorld).invert();
    capsules.push({
      bone,
      start: a.clone().applyMatrix4(inverse),
      end: b.clone().applyMatrix4(inverse),
      radius,
      weight: points.length,
    });
  }
  return capsules
    .sort((x, y) => y.weight - x.weight)
    .slice(0, maxCapsules)
    .map(({ weight: _weight, ...capsule }) => capsule);
}

/** @internal Unreal's FKSphylElem fit to a point set, in the points' own frame. */
export function fitCapsule(points: readonly Vector3[]): {
  readonly start: Vector3;
  readonly end: Vector3;
  readonly radius: number;
} {
  const mean = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);
  let xx = 0;
  let xy = 0;
  let xz = 0;
  let yy = 0;
  let yz = 0;
  let zz = 0;
  for (const p of points) {
    const dx = p.x - mean.x;
    const dy = p.y - mean.y;
    const dz = p.z - mean.z;
    xx += dx * dx;
    xy += dx * dy;
    xz += dx * dz;
    yy += dy * dy;
    yz += dy * dz;
    zz += dz * dz;
  }
  // Power iteration for the covariance's largest eigenvector (Unreal's ComputeEigenVector).
  const axis = new Vector3(1, 1, 1).normalize();
  for (let n = 0; n < 32; n++) {
    const next = new Vector3(
      xx * axis.x + xy * axis.y + xz * axis.z,
      xy * axis.x + yy * axis.y + yz * axis.z,
      xz * axis.x + yz * axis.y + zz * axis.z,
    );
    if (next.lengthSq() < 1e-20) break;
    axis.copy(next.normalize());
  }
  const x = axis
    .clone()
    .cross(Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0))
    .normalize();
  const frame = [x, axis.clone().cross(x).normalize(), axis];
  const low = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const high = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const p of points)
    frame.forEach((direction, k) => {
      const t = p.dot(direction);
      low[k] = Math.min(low[k] as number, t);
      high[k] = Math.max(high[k] as number, t);
    });
  const extent = frame.map((_, k) => ((high[k] as number) - (low[k] as number)) / 2);
  const center = frame.reduce(
    (sum, direction, k) =>
      sum.addScaledVector(direction, ((high[k] as number) + (low[k] as number)) / 2),
    new Vector3(),
  );
  const longest = extent.indexOf(Math.max(...extent));
  const half = ((extent[longest] as number) * 1.01) / 2;
  const along = frame[longest] as Vector3;
  return {
    start: center.clone().addScaledVector(along, -half),
    end: center.clone().addScaledVector(along, half),
    radius: Math.max(...extent.filter((_, k) => k !== longest)) * 1.01,
  };
}

/** @internal Fraction of the reference motion carried rigidly: x' = pivot + t + R (x - pivot). */
export function frameCarry(
  prevPosition: Vector3,
  prevQuaternion: Quaternion,
  position: Vector3,
  quaternion: Quaternion,
  linearShare: number,
  angularShare: number,
  out: { readonly rotation: Quaternion; readonly translation: Vector3 },
): void {
  const delta = quaternion.clone().multiply(prevQuaternion.clone().invert());
  out.rotation.identity().slerp(delta, 1 - angularShare);
  out.translation
    .copy(position)
    .sub(prevPosition)
    .multiplyScalar(1 - linearShare);
}

/**
 * @internal Chaos's fictitious angular velocity: the reference bone's whole turn this step, as axis times
 * angle taken in its old frame and carried into world space by its new rotation, per second, times the
 * scale (UE 5.8.3: ChaosClothingSimulationSolver.cpp:1170-1176,1341-1348). A zero step gives zero.
 */
export function fictitiousAngularVelocity(
  prevQuaternion: Quaternion,
  quaternion: Quaternion,
  timeStep: number,
  scale: number,
  out: Vector3,
): Vector3 {
  const delta = prevQuaternion.clone().invert().multiply(quaternion);
  if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
  const sine = Math.hypot(delta.x, delta.y, delta.z);
  if (sine < 1e-9 || timeStep <= 0) return out.set(0, 0, 0);
  const angle = 2 * Math.atan2(sine, delta.w);
  return out
    .set(delta.x, delta.y, delta.z)
    .multiplyScalar(angle / sine)
    .applyQuaternion(quaternion)
    .multiplyScalar(scale / timeStep);
}

function rotate(q: Node<"vec4">, v: Node<"vec3">): Node<"vec3"> {
  const u = q.xyz;
  const t = u.cross(v).mul(2);
  return v.add(t.mul(q.w)).add(u.cross(t));
}

export interface ISkinnedClothState {
  readonly positions: StorageBufferNode<"vec3">;
  /** World-space, unnormalised vertex normal of a welded particle, from the simulated positions. */
  readonly normalAt: (vertex: Node<"uint">) => Node<"vec3">;
  readonly originalToUnique: StorageBufferNode<"uint">;
  readonly nodes: readonly ComputeNode[];
  readonly uniqueVertexCount: number;
  readonly springCount: number;
  /** The fictitious angular velocity of the last step, rad/s in world space (see `fictitiousAngularScale`). */
  readonly spin: Vector3;
  /** True when the whole frame is one dispatch (PRD-913). */
  readonly singleDispatch: boolean;
  readonly capsules: readonly ISoftBodyCapsule[];
  readonly maskSource: string;
  readonly teleportDistance: number;
  readonly substeps: number;
  readonly gravity: Vector3;
  readonly wind: Vector3;
  /** True when no `wind` option was given: the cloth reads the scene's `WindField3D`s each step. */
  readonly windFromScene: boolean;
  /** @internal The per-step carry uniforms; element 3 is (teleport, rest-on-GPU, 0, 0). */
  readonly carry: Vector4Rows;
  /** Uploads this step's bone, capsule and carry uniforms, then dispatches the carry and every substep. */
  step(dispatch: (nodes: readonly ComputeNode[]) => void, sample?: Float32Array): void;
  requestReset(): void;
  readonly lastReset: SoftBodyResetCause | undefined;
  readonly resets: number;
}

/** @internal Build the skinned cloth solver for `SoftBody3D`. */
export function createSkinnedCloth(
  source: SkinnedMesh,
  options: ISkinnedSoftBody3DOptions,
): ISkinnedClothState {
  if (source.isSkinnedMesh !== true)
    throw new Error("SoftBody3D skinned cloth needs a SkinnedMesh.");
  const geometry = source.geometry;
  if (geometry.getIndex() === null)
    throw new Error("SoftBody3D skinned cloth needs an indexed geometry.");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  if (skinIndex === undefined || skinWeight === undefined)
    throw new Error("SoftBody3D skinned cloth needs skinIndex and skinWeight attributes.");
  const substeps = check("substeps", options.substeps ?? 6, 1, 32);
  const iterations = check("iterations", options.iterations ?? 2, 1, 16);
  if (!Number.isInteger(substeps)) throw new Error("SoftBody3D.substeps must be an integer.");
  if (!Number.isInteger(iterations)) throw new Error("SoftBody3D.iterations must be an integer.");
  const stretchK = check("stretchStiffness", options.stretchStiffness ?? 1, 0, 1);
  const bendK = check("bendStiffness", options.bendStiffness ?? 0.25, 0, 1);
  const dampingValue = check("damping", options.damping ?? -Math.log(1 - 0.01) * 60);
  const dragValue = check("drag", options.drag ?? 0.035);
  const liftValue = check("lift", options.lift ?? 0.035);
  const fluidDensity = check("fluidDensity", options.fluidDensity ?? 1.225);
  const density = check("density", options.density ?? 0.35, 1e-6);
  const teleportRotation = check(
    "teleportRotation",
    options.teleportRotation ?? Math.PI / 2,
    0,
    Math.PI,
  );
  const linearShare = check("velocityScale", options.velocityScale ?? 0.75, 0, 1);
  const angularShare = check("angularVelocityScale", options.angularVelocityScale ?? 0.75, 0, 1);
  const thicknessValue = check("colliderThickness", options.colliderThickness ?? 0.01);
  const frictionValue = check("friction", options.friction ?? 0.8);
  const tetherSlack = check("tetherSlack", options.tetherSlack ?? 0);
  const timeStep = check("timeStep", options.timeStep ?? 1 / 60, 1e-4, 1);
  const fictitiousScale = check(
    "fictitiousAngularScale",
    options.fictitiousAngularScale ?? 1,
    0,
    2,
  );
  const extremeDeformationEdgeRatio =
    options.extremeDeformationEdgeRatio === undefined
      ? undefined
      : check("extremeDeformationEdgeRatio", options.extremeDeformationEdgeRatio, 1);
  if (extremeDeformationEdgeRatio === 1)
    throw new Error("SoftBody3D.extremeDeformationEdgeRatio must be greater than 1.");
  if (extremeDeformationEdgeRatio !== undefined && (options.readbackEveryFrames ?? 0) === 0)
    throw new Error(
      "SoftBody3D.extremeDeformationEdgeRatio needs readbackEveryFrames above zero: the check reads CPU positions, and 0 never reads them back.",
    );
  const gravity = vec("gravity", options.gravity, new Vector3(0, -9.81, 0));
  const wind = vec("wind", options.wind, new Vector3());
  const bones = source.skeleton.bones;
  const reference = options.referenceBone ?? bones[0];
  if (reference === undefined)
    throw new Error("SoftBody3D skinned cloth needs a skeleton with bones.");

  source.updateWorldMatrix(true, true);
  // The skeleton's bones need not be the mesh's descendants: bring every bone to its current pose, or the
  // rest pose below is measured from stale bone matrices.
  for (const bone of bones) bone.updateWorldMatrix(true, false);
  source.skeleton.update();
  // Leaf-bone rule for the auto mask: a vertex skinned only to bones without bone children simulates.
  const leaf = (vertex: number): boolean => {
    for (let k = 0; k < 4; k++) {
      if (skinWeight.getComponent(vertex, k) <= 0) continue;
      const bone = bones[skinIndex.getComponent(vertex, k)];
      if (bone?.children.some((child) => (child as { isBone?: boolean }).isBone === true))
        return false;
    }
    return true;
  };
  const { mask: sourceMask, chosen } = readClothMask(geometry, options.cloth, leaf);
  const topology = buildClothTopology(geometry, { pinned: [0] }); // welding only; the mask pins;
  const vertexCount = topology.positions.length / 3;
  const firstOriginal = new Int32Array(vertexCount).fill(-1);
  topology.originalToUnique.forEach((unique, original) => {
    if ((firstOriginal[unique] as number) < 0) firstOriginal[unique] = original;
  });

  // World rest positions in the current pose, and the raw positions skinning reads.
  const raw = new Float32Array(vertexCount * 4);
  const world = new Float32Array(vertexCount * 3);
  const mask = new Float32Array(vertexCount);
  const point = new Vector3();
  for (let v = 0; v < vertexCount; v++) {
    const original = firstOriginal[v] as number;
    point.fromBufferAttribute(geometry.getAttribute("position"), original);
    raw.set([point.x, point.y, point.z, 1], v * 4);
    skinnedWorldPosition(source, original, point);
    world.set([point.x, point.y, point.z], v * 3);
    mask[v] = sourceMask[original] as number;
  }
  const index = geometry.getIndex() as NonNullable<ReturnType<BufferGeometry["getIndex"]>>;
  const triangles = new Uint32Array(index.count);
  for (let i = 0; i < index.count; i++)
    triangles[i] = topology.originalToUnique[index.getX(i)] as number;
  const adjacency = buildClothAdjacency(world, triangles);
  const pinned = (v: number) => (mask[v] as number) >= 1;
  const single = options.singleDispatch ?? vertexCount <= SINGLE_DISPATCH_MAX;
  if (single && vertexCount > SINGLE_DISPATCH_MAX)
    throw new Error(
      `SoftBody3D.singleDispatch solves in one workgroup of at most ${SINGLE_DISPATCH_MAX} particles; this cloth has ${vertexCount}.`,
    );
  if (!single && iterations % 2 !== 0)
    throw new Error(
      "SoftBody3D.iterations must be even, at least 2: the passes ping-pong two buffers.",
    );
  if (!mask.some((m) => m >= 1))
    throw new Error(
      "SoftBody3D skinned cloth has no vertex with mask 1; nothing holds it on the body.",
    );
  const tethers =
    options.tethers === false ? undefined : buildTethers(world, adjacency.edges, pinned);

  // Pin bones: every bone that moves a vertex with a mask above zero.
  const pinBones: Object3D[] = [];
  const slotOf = new Map<number, number>();
  const weights = new Float32Array(vertexCount * MAX_PIN_BONES);
  for (let v = 0; v < vertexCount; v++) {
    if ((mask[v] as number) <= 0) continue;
    const original = firstOriginal[v] as number;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(original, k);
      if (w <= MIN_BONE_WEIGHT) continue;
      const boneIndex = skinIndex.getComponent(original, k);
      let slot = slotOf.get(boneIndex);
      if (slot === undefined) {
        slot = pinBones.length;
        if (slot >= MAX_PIN_BONES)
          throw new Error(
            `SoftBody3D skinned cloth pins follow more than ${MAX_PIN_BONES} bones; weight the pinned vertices to fewer bones.`,
          );
        slotOf.set(boneIndex, slot);
        pinBones.push(bones[boneIndex] as Object3D);
      }
      weights[v * MAX_PIN_BONES + slot] = (weights[v * MAX_PIN_BONES + slot] as number) + w;
    }
  }
  const pinBoneIndices = [...slotOf.keys()];

  // The cloth's own rig: every bone that moves a free vertex. Never a body collider.
  const clothBones = new Set<Object3D>();
  for (let v = 0; v < sourceMask.length; v++) {
    if ((sourceMask[v] as number) >= 1) continue;
    for (let k = 0; k < 4; k++) {
      if (skinWeight.getComponent(v, k) <= MIN_BONE_WEIGHT) continue;
      const bone = bones[skinIndex.getComponent(v, k)];
      if (bone !== undefined) clothBones.add(bone);
    }
  }

  // Body capsules.
  const capsules: readonly ISoftBodyCapsule[] =
    options.bodyColliders === false
      ? []
      : options.bodyColliders === undefined || options.bodyColliders === "auto"
        ? measureBodyCapsules(source, MAX_BODY_CAPSULES, world, thicknessValue, clothBones)
        : options.bodyColliders;
  if (capsules.length > MAX_BODY_CAPSULES)
    throw new Error(
      `SoftBody3D.bodyColliders holds ${capsules.length}; at most ${MAX_BODY_CAPSULES}.`,
    );
  for (const capsule of capsules) check("bodyColliders[].radius", capsule.radius, 1e-4);

  // Height from the skeleton's vertical extent, for the auto teleport distance.
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const bone of bones) {
    const y = bone.getWorldPosition(point).y;
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  const height = Math.max(0.1, high - low);
  const teleportDistance = check(
    "teleportDistance",
    options.teleportDistance ?? (3 * height) / 1.8,
    1e-3,
  );

  // Rest pose relative to the reference bone, for reset().
  reference.updateWorldMatrix(true, false);
  const refPosition = new Vector3();
  const refQuaternion = new Quaternion();
  const refScale = new Vector3();
  reference.matrixWorld.decompose(refPosition, refQuaternion, refScale);
  // Rest pose in the reference frame (xyz) and inverse mass (w): one buffer, so the one-dispatch kernel
  // stays inside WebGPU's baseline of 8 storage buffers per stage.
  const restRefMass = new Float32Array(vertexCount * 4);
  const inverseRef = refQuaternion.clone().invert();
  for (let v = 0; v < vertexCount; v++) {
    point
      .fromArray(world, v * 3)
      .sub(refPosition)
      .applyQuaternion(inverseRef);
    restRefMass.set([point.x, point.y, point.z], v * 4);
  }
  const info = new Float32Array(vertexCount * 4);
  for (let v = 0; v < vertexCount; v++) {
    const anchor = tethers?.anchor[v] ?? -1;
    const reach = tethers?.distance[v] ?? 0;
    info.set(
      [mask[v] as number, anchor, Number.isFinite(reach) ? reach * (1 + tetherSlack) : -1, 0],
      v * 4,
    );
  }
  const meta = new Uint32Array(vertexCount);
  meta.set(adjacency.counts);
  // Triangles around each vertex, and its mass from the cloth density over a third of their rest area.
  const around: number[][] = Array.from({ length: vertexCount }, () => []);
  const restArea = new Float32Array(vertexCount);
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const [i0, i1, i2] = [triangles[t], triangles[t + 1], triangles[t + 2]] as [
      number,
      number,
      number,
    ];
    const origin = new Vector3().fromArray(world, i0 * 3);
    const e1 = new Vector3().fromArray(world, i1 * 3).sub(origin);
    const area = e1.cross(new Vector3().fromArray(world, i2 * 3).sub(origin)).length() / 2;
    for (const v of [i0, i1, i2]) {
      (around[v] as number[]).push(t);
      restArea[v] = (restArea[v] as number) + area / 3;
    }
  }
  const maxTriangles = Math.max(1, ...around.map((list) => list.length));
  const triangleData = new Float32Array(vertexCount * maxTriangles * 4);
  around.forEach((list, v) => {
    info[v * 4 + 3] = list.length;
    restRefMass[v * 4 + 3] =
      (restArea[v] as number) > 0 ? 1 / (density * (restArea[v] as number)) : 0;
    list.forEach((t, k) =>
      triangleData.set(
        [triangles[t] as number, triangles[t + 1] as number, triangles[t + 2] as number, 0],
        (v * maxTriangles + k) * 4,
      ),
    );
  });
  const triangleBuffer = instancedArray(triangleData, "vec4");

  const x = instancedArray(new Float32Array(world), "vec3");
  const velocity = instancedArray(new Float32Array(vertexCount * 3), "vec3");
  const pA = instancedArray(new Float32Array(world), "vec3");
  const pB = instancedArray(new Float32Array(world), "vec3");
  const rawBuffer = instancedArray(raw, "vec4");
  // Pin weights: two vec4 rows per particle (slots 0-3, 4-7), one buffer for the same storage limit.
  const weightRows = instancedArray(weights, "vec4");
  const infoBuffer = instancedArray(info, "vec4");
  const restRefMassBuffer = instancedArray(restRefMass, "vec4");
  const neighborBuffer = instancedArray(adjacency.neighbors, "vec2");
  const countBuffer = instancedArray(meta, "uint");
  const originalToUnique = instancedArray(topology.originalToUnique, "uint");

  // Per-step uniforms. Bone rows: slot s, frame f (0 prev, 1 now), row r -> index (s * 2 + f) * 3 + r.
  const boneRows = uniformArray(
    Array.from({ length: Math.max(1, pinBones.length) * 6 }, () => new Vector4()),
    "vec4",
  ) as Vector4Rows;
  // Capsules: c * 4 + [prevA(r), prevB, nowA(r), nowB].
  const capsuleRows = uniformArray(
    Array.from({ length: Math.max(1, capsules.length) * 4 }, () => new Vector4()),
    "vec4",
  ) as Vector4Rows;
  // Carry: [rotation q, pivot, translation, flags(zeroVelocity, reset)], reset frame [q, position].
  const carry = uniformArray(
    Array.from({ length: 6 }, () => new Vector4()),
    "vec4",
  ) as Vector4Rows;
  const alpha = uniform(1);
  const alphaPrev = uniform(0);
  const h = uniform(timeStep / substeps);
  // Gravity, wind, then the fictitious angular velocity and the reference bone's position.
  const forces = uniformArray(
    Array.from({ length: 4 }, () => new Vector4()),
    "vec4",
  ) as Vector4Rows;
  const damping = uniform(dampingValue);
  const drag = uniform(dragValue);
  const lift = uniform(liftValue);
  const quarterRho = uniform(fluidDensity / 4);
  const stretch = uniform(stretchK);
  const bend = uniform(bendK);
  const thickness = uniform(thicknessValue);
  const friction = uniform(frictionValue);

  const pinCount = pinBones.length;
  const skin = (vertex: Node<"uint">, at: Node<"float">): Node<"vec3"> => {
    const p = rawBuffer.element(vertex);
    const wa = weightRows.element(vertex.mul(2));
    const wb = weightRows.element(vertex.mul(2).add(1));
    const sum = vec3(0).toVar();
    for (let s = 0; s < pinCount; s++) {
      const lane = (["x", "y", "z", "w"] as const)[s % 4] as "x" | "y" | "z" | "w";
      const weights = s < 4 ? wa : wb;
      const w =
        lane === "x" ? weights.x : lane === "y" ? weights.y : lane === "z" ? weights.z : weights.w;
      const row = (r: number) =>
        mix(boneRows.element(s * 6 + r), boneRows.element(s * 6 + 3 + r), at);
      sum.addAssign(vec3(row(0).dot(p), row(1).dot(p), row(2).dot(p)).mul(w));
    }
    return sum;
  };

  // The carry: each particle moves rigidly with the reference bone's share of the frame motion.
  const carried = () => {
    const flags = carry.element(3);
    const position = x.element(instanceIndex).toVar();
    const v = velocity.element(instanceIndex).toVar();
    If(flags.y.greaterThan(0.5), () => {
      position.assign(
        rotate(carry.element(4), restRefMassBuffer.element(instanceIndex).xyz).add(
          carry.element(5).xyz,
        ),
      );
      v.assign(vec3(0));
    }).Else(() => {
      const pivot = carry.element(1).xyz;
      position.assign(
        pivot.add(carry.element(2).xyz).add(rotate(carry.element(0), position.sub(pivot))),
      );
      v.assign(rotate(carry.element(0), v).mul(float(1).sub(flags.x)));
    });
    return { position, v };
  };

  const carryPass = Fn(() => {
    const { position, v } = carried();
    x.element(instanceIndex).assign(position);
    velocity.element(instanceIndex).assign(v);
  })().compute(vertexCount);
  carryPass.setName("softbody.skinned.carry");

  // Chaos Cloth aerodynamics: every adjacent triangle pushes this particle with its whole force.
  const aeroAt = (
    readX: (index: Node<"uint">) => Node<"vec3">,
    readV: (index: Node<"uint">) => Node<"vec3">,
  ): Node<"vec3"> => {
    const wind = forces.element(1).xyz;
    const aero = vec3(0).toVar();
    const triangleCount = infoBuffer.element(instanceIndex).w;
    Loop({ type: "uint", start: 0, end: maxTriangles }, ({ i }) => {
      If(float(i).lessThan(triangleCount), () => {
        const t = triangleBuffer.element(instanceIndex.mul(maxTriangles).add(i));
        const a0 = t.x.toUint();
        const a1 = t.y.toUint();
        const a2 = t.z.toUint();
        const x0 = readX(a0);
        const normal = cross(readX(a2).sub(x0), readX(a1).sub(x0)).toVar();
        const doubleArea = length(normal);
        If(doubleArea.greaterThan(1e-12), () => {
          const n = normal.div(doubleArea);
          const surface = readV(a0).add(readV(a1)).add(readV(a2)).div(3);
          const flow = wind.sub(surface);
          const vn = flow.dot(n);
          const v2 = flow.dot(flow);
          // The flow can hit either side of the triangle, so the normal flips with it.
          const force = vn
            .greaterThanEqual(0)
            .select(
              flow.mul(drag.sub(lift).mul(vn)).add(n.mul(lift.mul(v2))),
              flow.mul(lift.sub(drag).mul(vn)).sub(n.mul(lift.mul(v2))),
            );
          aero.addAssign(force.mul(quarterRho.mul(doubleArea)));
        });
      });
    });
    return aero;
  };

  // World-space vertex normal from the simulated positions: the area-weighted sum of the face normals
  // around the welded particle, wound as the source mesh is. Welded seams share one smooth normal.
  const normalAt = (vertex: Node<"uint">): Node<"vec3"> =>
    Fn(() => {
      const sum = vec3(0).toVar();
      const triangleCount = infoBuffer.element(vertex).w;
      Loop({ type: "uint", start: 0, end: maxTriangles }, ({ i }) => {
        If(float(i).lessThan(triangleCount), () => {
          const t = triangleBuffer.element(vertex.mul(maxTriangles).add(i));
          const x0 = x.element(t.x.toUint());
          sum.addAssign(cross(x.element(t.y.toUint()).sub(x0), x.element(t.z.toUint()).sub(x0)));
        });
      });
      return sum;
    })();

  // Semi-implicit step of one particle: gravity and aerodynamics, damping, then the kinematic blend.
  const predict = (
    v: ReturnType<Node<"vec3">["toVar"]>,
    from: Node<"vec3">,
    aero: Node<"vec3">,
    at: Node<"float">,
  ): Node<"vec3"> => {
    const m = infoBuffer.element(instanceIndex).x;
    // Centrifugal acceleration of a reference frame that turns: -w x (w x r).
    const w = forces.element(2).xyz;
    const centrifugal = w.cross(w.cross(from.sub(forces.element(3).xyz))).negate();
    v.addAssign(
      forces
        .element(0)
        .xyz.add(aero.mul(restRefMassBuffer.element(instanceIndex).w))
        .add(centrifugal)
        .mul(h),
    );
    v.mulAssign(exp(damping.mul(h).negate()));
    const p = from.add(v.mul(h)).toVar();
    If(m.greaterThan(0), () => {
      p.assign(mix(p, skin(instanceIndex, at), min(m, 1)));
    });
    return p;
  };

  // After the constraints: long-range tether, body capsules with friction, and the kinematic pins.
  const collide = (
    p: ReturnType<Node<"vec3">["toVar"]>,
    previous: Node<"vec3">,
    at: Node<"float">,
    atBefore: Node<"float">,
  ) => {
    const data = infoBuffer.element(instanceIndex);
    If(data.y.greaterThanEqual(0).and(data.z.greaterThan(0)).and(data.x.lessThan(1)), () => {
      const anchor = skin(data.y.toUint(), at);
      const d = p.sub(anchor);
      const distance = length(d);
      If(distance.greaterThan(data.z), () => {
        p.assign(anchor.add(d.mul(data.z.div(distance))));
      });
    });
    for (let c = 0; c < capsules.length; c++) {
      const a = mix(capsuleRows.element(c * 4), capsuleRows.element(c * 4 + 2), at);
      const b = mix(capsuleRows.element(c * 4 + 1), capsuleRows.element(c * 4 + 3), at);
      const aBefore = mix(capsuleRows.element(c * 4), capsuleRows.element(c * 4 + 2), atBefore);
      const bBefore = mix(capsuleRows.element(c * 4 + 1), capsuleRows.element(c * 4 + 3), atBefore);
      const ab = b.xyz.sub(a.xyz);
      const t = p
        .sub(a.xyz)
        .dot(ab)
        .div(max(ab.dot(ab), 1e-10))
        .clamp(0, 1);
      const closest = a.xyz.add(ab.mul(t));
      const normal = p.sub(closest);
      const distance = length(normal);
      const reach = a.w.add(thickness);
      If(distance.lessThan(reach).and(data.x.lessThan(1)), () => {
        const n = distance.greaterThan(1e-7).select(normal.div(distance), vec3(0, 1, 0));
        p.assign(closest.add(n.mul(reach)));
        // Friction against the surface's own motion this substep (PBD Coulomb).
        const surfaceMotion = closest.sub(aBefore.xyz.add(bBefore.xyz.sub(aBefore.xyz).mul(t)));
        const slide = p.sub(previous).sub(surfaceMotion);
        const tangent = slide.sub(n.mul(slide.dot(n)));
        const tangentLength = length(tangent);
        If(tangentLength.greaterThan(1e-7), () => {
          p.subAssign(tangent.mul(min(friction.mul(reach.sub(distance)).div(tangentLength), 1)));
        });
      });
    }
    If(data.x.greaterThanEqual(1), () => {
      p.assign(skin(instanceIndex, at));
    });
  };

  let singleKernel: ComputeNode | undefined;
  const substepPasses: ComputeNode[] = [];
  if (single) {
    // PRD-913: the whole frame is one dispatch of one 256-thread workgroup, one thread per particle (the
    // threads past the last particle idle but reach every barrier). x, v and the solve's positions live in
    // workgroup memory; a barrier separates each colour of constraints, which touch distinct particles and
    // so apply their whole correction in place (Chaos's Gauss-Seidel), and each phase that reads neighbours.
    const { data: constraintData, batches } = colourClothConstraints(adjacency, pinned);
    const constraintBuffer = instancedArray(constraintData, "vec4");
    // A colour wider than the workgroup splits into chunks of at most one row per thread.
    const chunks = batches.flatMap((batch, colour) =>
      Array.from({ length: Math.ceil(batch.count / SINGLE_DISPATCH_MAX) }, (_, c) => ({
        colour,
        bend: batch.bend,
        start: batch.start + c * SINGLE_DISPATCH_MAX,
        count: Math.min(SINGLE_DISPATCH_MAX, batch.count - c * SINGLE_DISPATCH_MAX),
        last: (c + 1) * SINGLE_DISPATCH_MAX >= batch.count,
      })),
    );
    const kernel = Fn(() => {
      const live = instanceIndex.lessThan(vertexCount);
      const wx = workgroupVec3();
      const wv = workgroupVec3();
      const wp = workgroupVec3();
      // Each thread's constraint of every chunk, read once: the loops below touch only workgroup memory.
      const springs = chunks.map((chunk) => {
        const spring = vec4(0).toVar();
        If(instanceIndex.lessThan(chunk.count), () => {
          spring.assign(constraintBuffer.element(instanceIndex.add(chunk.start)));
        });
        return spring;
      });
      If(live, () => {
        const { position, v } = carried();
        wx.element(instanceIndex).assign(position);
        wv.element(instanceIndex).assign(v);
      });
      workgroupBarrier();
      countLoop("s", substeps, (s) => {
        const at = float(s).add(1).div(substeps);
        const atBefore = float(s).div(substeps);
        const aero = vec3(0).toVar();
        If(live, () => {
          aero.assign(
            aeroAt(
              (index) => wx.element(index),
              (index) => wv.element(index),
            ),
          );
        });
        workgroupBarrier();
        If(live, () => {
          const v = wv.element(instanceIndex).toVar();
          wp.element(instanceIndex).assign(predict(v, wx.element(instanceIndex), aero, at));
          wv.element(instanceIndex).assign(v);
        });
        workgroupBarrier();
        const sweep = () =>
          chunks.forEach((chunk, c) => {
            const spring = springs[c];
            if (spring === undefined) return;
            const i = spring.x.toUint();
            const j = spring.y.toUint();
            const d = wp.element(i).sub(wp.element(j)).toVar();
            const distance = length(d);
            If(distance.greaterThan(1e-7), () => {
              const k = spring.z.lessThan(0).select(bend, stretch);
              const correction = d.mul(distance.sub(spring.z.abs()).div(distance)).mul(k).toVar();
              wp.element(i).subAssign(correction.mul(spring.w));
              wp.element(j).addAssign(correction.mul(float(1).sub(spring.w)));
            });
            if (chunk.last) workgroupBarrier();
          });
        countLoop("k", iterations, () => sweep());
        If(live, () => {
          const previous = wx.element(instanceIndex).toVar();
          const p = wp.element(instanceIndex).toVar();
          collide(p, previous, at, atBefore);
          wv.element(instanceIndex).assign(p.sub(previous).div(h));
          wx.element(instanceIndex).assign(p);
        });
        workgroupBarrier();
      });
      If(live, () => {
        x.element(instanceIndex).assign(wx.element(instanceIndex));
        velocity.element(instanceIndex).assign(wv.element(instanceIndex));
      });
    })().compute(SINGLE_DISPATCH_MAX, [SINGLE_DISPATCH_MAX]);
    kernel.setName("softbody.skinned.frame");
    singleKernel = kernel;
  }

  const predictPass = Fn(() => {
    const aero = aeroAt(
      (index) => x.element(index),
      (index) => velocity.element(index),
    );
    const v = velocity.element(instanceIndex).toVar();
    pA.element(instanceIndex).assign(predict(v, x.element(instanceIndex), aero, alpha));
  })().compute(vertexCount);
  predictPass.setName("softbody.skinned.predict");

  const maxNeighbors = adjacency.maxNeighbors;
  const solve = (from: StorageBufferNode<"vec3">): Node<"vec3"> => {
    const p = from.element(instanceIndex).toVar();
    const wi = infoBuffer.element(instanceIndex).x.greaterThanEqual(1).select(0, 1);
    const delta = vec3(0).toVar();
    const stretchCount = float(0).toVar();
    const count = countBuffer.element(instanceIndex);
    Loop({ type: "uint", start: 0, end: maxNeighbors }, ({ i }) => {
      If(i.lessThan(count), () => {
        const entry = neighborBuffer.element(instanceIndex.mul(maxNeighbors).add(i));
        const n = entry.x.toUint();
        const wj = infoBuffer.element(n).x.greaterThanEqual(1).select(0, 1);
        const d = p.sub(from.element(n));
        const distance = length(d);
        const total = float(wi).add(wj);
        If(distance.greaterThan(1e-7).and(total.greaterThan(0)), () => {
          const k = entry.y.lessThan(0).select(bend, stretch);
          stretchCount.addAssign(entry.y.greaterThan(0).select(1, 0));
          const c = distance.sub(entry.y.abs());
          delta.subAssign(d.mul(c.div(distance)).mul(k).mul(float(wi).div(total)));
        });
      });
    });
    // Jacobi averaging over the stretch constraints with over-relaxation: stable at any valence,
    // and bend pairs (weighted by their own stiffness) do not dilute the stretch solve.
    return p.add(delta.mul(float(RELAXATION).div(max(stretchCount, 1))));
  };

  const iteratePass = Fn(() => {
    pB.element(instanceIndex).assign(solve(pA));
  })().compute(vertexCount);
  iteratePass.setName("softbody.skinned.iterate");
  const iterateBackPass = Fn(() => {
    pA.element(instanceIndex).assign(solve(pB));
  })().compute(vertexCount);
  iterateBackPass.setName("softbody.skinned.iterateBack");

  const finalizePass = Fn(() => {
    const p = solve(pB).toVar();
    const previous = x.element(instanceIndex);
    collide(p, previous, alpha, alphaPrev);
    velocity.element(instanceIndex).assign(p.sub(previous).div(h));
    x.element(instanceIndex).assign(p);
  })().compute(vertexCount);
  finalizePass.setName("softbody.skinned.finalize");
  substepPasses.push(predictPass, iteratePass);
  for (let k = 2; k < iterations; k += 2) substepPasses.push(iterateBackPass, iteratePass);
  substepPasses.push(finalizePass);
  const firstSubstepPasses = [carryPass, ...substepPasses];

  // Per-step CPU state.
  const boneMatrix = new Matrix4();
  const carryMatrix = new Matrix4();
  const bind = source.bindMatrix;
  const bindInverse = source.bindMatrixInverse;
  const prevRefPosition = refPosition.clone();
  const prevRefQuaternion = refQuaternion.clone();
  const nowPosition = new Vector3();
  const nowQuaternion = new Quaternion();
  const spin = new Vector3();
  const carryOut = { rotation: new Quaternion(), translation: new Vector3() };
  const a = new Vector3();
  const b = new Vector3();
  let first = true;
  let pendingReset: SoftBodyResetCause | undefined;
  let pendingRatio = 0;
  let lastSample: Float32Array | undefined;
  let lastReset: SoftBodyResetCause | undefined;
  let resets = 0;
  const writeBones = (frame: 0 | 1) => {
    // boneMatrices reads bone.matrixWorld, which the renderer refreshes only at draw time: bring each
    // pin bone up to this step's pose first, or the pins lag the capsules and the carry by one step.
    for (const boneIndex of pinBoneIndices)
      (bones[boneIndex] as Object3D).updateWorldMatrix(true, false);
    source.skeleton.update();
    const table = boneTable(source);
    pinBoneIndices.forEach((boneIndex, slot) => {
      // World = meshWorld · bindInverse · boneWorld · boneInverse · bind, applied to the raw position.
      boneMatrix
        .copy(source.matrixWorld)
        .multiply(bindInverse)
        .multiply(skinScratch.bone.fromArray(table, boneIndex * 16))
        .multiply(bind);
      const e = boneMatrix.elements;
      for (let r = 0; r < 3; r++)
        (boneRows.array[(slot * 2 + frame) * 3 + r] as Vector4).set(
          e[r] as number,
          e[4 + r] as number,
          e[8 + r] as number,
          e[12 + r] as number,
        );
    });
  };
  const writeCapsules = (frame: 0 | 1) => {
    capsules.forEach((capsule, c) => {
      capsule.bone.updateWorldMatrix(true, false);
      a.copy(capsule.start ?? point.set(0, 0, 0)).applyMatrix4(capsule.bone.matrixWorld);
      b.copy(capsule.end).applyMatrix4(capsule.bone.matrixWorld);
      (capsuleRows.array[c * 4 + frame * 2] as Vector4).set(a.x, a.y, a.z, capsule.radius);
      (capsuleRows.array[c * 4 + frame * 2 + 1] as Vector4).set(b.x, b.y, b.z, 0);
    });
  };

  // The cloth is built where the character stood at construction, but its first step runs wherever the
  // game then placed, scaled or animated it (a loader builds the cloth, a later frame spawns the
  // character). Particles left at the old pose sit far from the pins, which are skinned at the new one:
  // the tethers and the pins turn that gap into velocity and the cloth blows up. So the first step
  // re-measures the rest pose where the character is now and starts every particle there, at rest.
  const syncRestPose = () => {
    for (const bone of bones) bone.updateWorldMatrix(true, false);
    source.skeleton.update();
    reference.matrixWorld.decompose(refPosition, refQuaternion, refScale);
    inverseRef.copy(refQuaternion).invert();
    const buffers = [x, pA, pB].map((node) => node.value.array as Float32Array);
    const rest = restRefMassBuffer.value.array as Float32Array;
    for (let v = 0; v < vertexCount; v++) {
      skinnedWorldPosition(source, firstOriginal[v] as number, point);
      for (const array of buffers) point.toArray(array, v * 3);
      point
        .sub(refPosition)
        .applyQuaternion(inverseRef)
        .toArray(rest, v * 4);
    }
    (velocity.value.array as Float32Array).fill(0);
    for (const node of [x, pA, pB, velocity, restRefMassBuffer]) node.value.needsUpdate = true;
  };

  const state: ISkinnedClothState = {
    positions: x,
    carry,
    normalAt,
    originalToUnique,
    nodes:
      singleKernel === undefined
        ? [carryPass, predictPass, iteratePass, iterateBackPass, finalizePass]
        : [singleKernel],
    singleDispatch: single,
    uniqueVertexCount: vertexCount,
    springCount: adjacency.counts.reduce((sum, n) => sum + n, 0) / 2,
    capsules,
    maskSource: chosen,
    teleportDistance,
    substeps,
    gravity,
    wind,
    spin,
    windFromScene: options.wind === undefined,
    get lastReset() {
      return lastReset;
    },
    get resets() {
      return resets;
    },
    requestReset() {
      pendingReset = "manual";
    },
    step(dispatch, sample) {
      if (
        extremeDeformationEdgeRatio !== undefined &&
        sample !== undefined &&
        sample !== lastSample
      ) {
        lastSample = sample;
        const positions = compactClothVec3Readback(sample, vertexCount);
        let maxRatio = 0;
        for (let v = 0; v < vertexCount; v++) {
          const count = adjacency.counts[v] as number;
          for (let s = 0; s < count; s++) {
            const entry = (v * adjacency.maxNeighbors + s) * 2;
            const rest = adjacency.neighbors[entry + 1] as number;
            if (rest <= 0) continue;
            const n = adjacency.neighbors[entry] as number;
            const ratio =
              Math.hypot(
                (positions[v * 3] as number) - (positions[n * 3] as number),
                (positions[v * 3 + 1] as number) - (positions[n * 3 + 1] as number),
                (positions[v * 3 + 2] as number) - (positions[n * 3 + 2] as number),
              ) / rest;
            if (ratio > maxRatio) maxRatio = ratio;
          }
        }
        if (maxRatio > extremeDeformationEdgeRatio && pendingReset === undefined) {
          pendingReset = "extremeDeformation";
          pendingRatio = maxRatio;
        }
      }
      // The previous frame's rows become this frame's start; the new pose is the end.
      for (let i = 0; i < pinBoneIndices.length; i++)
        for (let r = 0; r < 3; r++)
          (boneRows.array[i * 2 * 3 + r] as Vector4).copy(
            boneRows.array[(i * 2 + 1) * 3 + r] as Vector4,
          );
      for (let c = 0; c < capsules.length; c++) {
        (capsuleRows.array[c * 4] as Vector4).copy(capsuleRows.array[c * 4 + 2] as Vector4);
        (capsuleRows.array[c * 4 + 1] as Vector4).copy(capsuleRows.array[c * 4 + 3] as Vector4);
      }
      source.updateWorldMatrix(true, false);
      reference.updateWorldMatrix(true, false);
      // The first step also puts every particle at rest on the GPU, the path reset() takes. The CPU
      // copy syncRestPose writes does not reach storage buffers that the warm-up compute already
      // owns on a real GPU: without this, the particles start at the construction pose, far from
      // their pins, and the tethers fling them onto a sphere.
      const firstStep = first;
      if (first) syncRestPose();
      writeBones(1);
      writeCapsules(1);
      reference.matrixWorld.decompose(nowPosition, nowQuaternion, refScale);
      if (first) {
        writeBones(0);
        writeCapsules(0);
        prevRefPosition.copy(nowPosition);
        prevRefQuaternion.copy(nowQuaternion);
        first = false;
      }
      const jump = nowPosition.distanceTo(prevRefPosition);
      const turn = nowQuaternion.angleTo(prevRefQuaternion);
      // A turn past teleportRotation in one step has no physical in-between, and interpolating the
      // pin matrices through it would collapse them toward the bone.
      const teleport = jump > teleportDistance || turn > teleportRotation;
      if (teleport) {
        lastReset = "teleport";
        resets++;
        pendingReset = undefined;
        console.info(
          `TN_SOFTBODY_RESET cause=teleport distance=${jump.toFixed(3)} turn=${turn.toFixed(3)} thresholds=${teleportDistance.toFixed(3)},${teleportRotation.toFixed(3)}`,
        );
        // A teleport has no in-between: the pins and capsules start this step where they end it.
        writeBones(0);
        writeCapsules(0);
      }
      frameCarry(
        prevRefPosition,
        prevRefQuaternion,
        nowPosition,
        nowQuaternion,
        teleport ? 0 : linearShare,
        teleport ? 0 : angularShare,
        carryOut,
      );
      const q = carryOut.rotation;
      // The previous pin and capsule poses ride the same carry as the particles, so the first substep
      // starts the pins where the carried cloth hangs from them. Uncarried, they trail it by the
      // carried share of the frame motion and the constraint snap turns that gap into velocity.
      carryMatrix
        .makeTranslation(prevRefPosition.x, prevRefPosition.y, prevRefPosition.z)
        .multiply(boneMatrix.makeTranslation(carryOut.translation))
        .multiply(boneMatrix.makeRotationFromQuaternion(q))
        .multiply(
          boneMatrix.makeTranslation(-prevRefPosition.x, -prevRefPosition.y, -prevRefPosition.z),
        );
      if (!teleport) {
        for (let i = 0; i < pinBoneIndices.length; i++) {
          const [r0, r1, r2] = [0, 1, 2].map((r) => boneRows.array[i * 6 + r] as Vector4) as [
            Vector4,
            Vector4,
            Vector4,
          ];
          boneMatrix
            .set(r0.x, r0.y, r0.z, r0.w, r1.x, r1.y, r1.z, r1.w, r2.x, r2.y, r2.z, r2.w, 0, 0, 0, 1)
            .premultiply(carryMatrix);
          const e = boneMatrix.elements;
          for (let r = 0; r < 3; r++)
            (boneRows.array[i * 6 + r] as Vector4).set(
              e[r] as number,
              e[4 + r] as number,
              e[8 + r] as number,
              e[12 + r] as number,
            );
        }
        for (let c = 0; c < capsules.length * 4; c += 4)
          for (const row of [c, c + 1]) {
            const v4 = capsuleRows.array[row] as Vector4;
            point.set(v4.x, v4.y, v4.z).applyMatrix4(carryMatrix);
            v4.set(point.x, point.y, point.z, v4.w);
          }
      }
      (carry.array[0] as Vector4).set(q.x, q.y, q.z, q.w);
      (carry.array[1] as Vector4).set(prevRefPosition.x, prevRefPosition.y, prevRefPosition.z, 0);
      (carry.array[2] as Vector4).set(
        carryOut.translation.x,
        carryOut.translation.y,
        carryOut.translation.z,
        0,
      );
      (carry.array[3] as Vector4).set(
        teleport ? 1 : 0,
        pendingReset !== undefined || firstStep ? 1 : 0,
        0,
        0,
      );
      (carry.array[4] as Vector4).set(
        nowQuaternion.x,
        nowQuaternion.y,
        nowQuaternion.z,
        nowQuaternion.w,
      );
      (carry.array[5] as Vector4).set(nowPosition.x, nowPosition.y, nowPosition.z, 0);
      if (pendingReset !== undefined) {
        lastReset = pendingReset;
        resets++;
        console.info(
          pendingReset === "extremeDeformation"
            ? `TN_SOFTBODY_RESET cause=extremeDeformation ratio=${pendingRatio.toFixed(3)} threshold=${extremeDeformationEdgeRatio}`
            : "TN_SOFTBODY_RESET cause=manual",
        );
        pendingReset = undefined;
      }
      (forces.array[0] as Vector4).set(gravity.x, gravity.y, gravity.z, 0);
      (forces.array[1] as Vector4).set(wind.x, wind.y, wind.z, 0);
      // A teleport has no turn: the carry takes all of it, so no centrifugal force follows it.
      fictitiousAngularVelocity(
        prevRefQuaternion,
        nowQuaternion,
        teleport ? 0 : timeStep,
        fictitiousScale,
        spin,
      );
      (forces.array[2] as Vector4).set(spin.x, spin.y, spin.z, 0);
      (forces.array[3] as Vector4).set(nowPosition.x, nowPosition.y, nowPosition.z, 0);
      prevRefPosition.copy(nowPosition);
      prevRefQuaternion.copy(nowQuaternion);
      // One compute call per substep: a call uploads the uniforms once and then encodes its passes
      // in order, so each substep still interpolates its own pose. A call per pass paid that upload
      // 25 times a frame (0.7-1.5 ms of CPU submission on the owned engine).
      if (singleKernel !== undefined) {
        dispatch([singleKernel]);
        return;
      }
      for (let s = 0; s < substeps; s++) {
        alphaPrev.value = s / substeps;
        alpha.value = (s + 1) / substeps;
        dispatch(s === 0 ? firstSubstepPasses : substepPasses);
      }
    },
  };
  return state;
}
