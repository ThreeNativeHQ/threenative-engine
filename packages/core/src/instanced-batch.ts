import {
  type BufferGeometry,
  Euler,
  type InstancedBufferAttribute,
  type InstancedMesh,
  type Material,
  Matrix4,
  type Object3D,
  Quaternion,
  Vector3,
} from "three";
import { copyAssetProvenance } from "./asset-provenance.js";
import { mergeUpdateRange } from "./engine-hooks.js";
import { type IInstancedLodOptions, attachInstancedLod } from "./instanced-batch-lod.js";
import { pooledMesh } from "./render/mesh-pool.js";
import { addRange } from "./world-gpu-types.js";

/** The axis a unit-height geometry is laid out along, and the axis {@link InstancedBatch.span} rotates from. */
const UP = new Vector3(0, 1, 0);
const OUT = new Vector3(0, 0, 1);
/** Shorter than this and `from` and `to` are the same point, so there is no direction to face. */
const MIN_SPAN = 1e-5;

/** One instance's transform, in the units the geometry was authored in. */
export interface IInstancedPlacement {
  /** World position of the instance's origin, as `[x, y, z]`. */
  readonly position: readonly [number, number, number];
  /** Euler rotation in radians, as `[x, y, z]`. Default none. */
  readonly rotation?: readonly [number, number, number];
  /** Per-axis scale as `[x, y, z]`, or one number for all three. Default 1. */
  readonly scale?: readonly [number, number, number] | number;
}

export interface IInstancedBatchOptions extends IInstancedLodOptions {
  /** The shape every instance draws, supplied by the game. */
  readonly geometry: BufferGeometry;
  /**
   * The surface every instance draws with, supplied by the game and used by reference — recolour
   * it and the whole batch recolours. Required: collapsing the draws is the engine's job, what
   * the props look like never is.
   */
  readonly material: Material;
}

export interface IInstancedBatchBuildOptions {
  /** Passed straight to the built mesh. Default `false`, as in Three.js. */
  readonly castShadow?: boolean;
  /** Name on the built mesh, so a capture or a scene dump can tell one batch from another. */
  readonly name?: string;
  /** Added to this object when the batch builds. Omit to take the mesh and place it yourself. */
  readonly parent?: Object3D;
  /** Passed straight to the built mesh. Default `false`, as in Three.js. */
  readonly receiveShadow?: boolean;
  /**
   * An existing mesh to refill instead of creating one: used when it draws this batch's geometry
   * and material and holds at least this many instances. Reusing matters on WebGPU, where three
   * keys an instanced mesh's compiled node program by the mesh itself — every new InstancedMesh
   * rebuilds its shader, and a streamed world creating hundreds a cell stalls on it.
   */
  readonly into?: InstancedMesh;
  /** Instance slots to allocate when a new mesh is created, so later refills fit. Default: count. */
  readonly capacity?: number;
}

/**
 * Collapses many copies of one shape into a single draw, without knowing the count up front.
 *
 * `new InstancedMesh(geometry, material, count)` needs `count` before anything has been placed, so
 * a procedural builder either walks its own layout twice, over-allocates and fixes `.count`
 * afterwards, or gathers transforms into an array first. This is that array, with the
 * `Object3D`-scratch-and-`updateMatrix` dance and the post-fill bookkeeping — `instanceMatrix`
 * invalidation and a bounding sphere the culler can use — done once instead of at every site.
 *
 * It decides nothing about how the result looks: the shape, the surface and every transform are
 * the game's, and the built mesh is handed back so the game can keep animating instances by index.
 */
export class InstancedBatch {
  /** Reusable local transform for setMatrixAt. Set XYZ radians or write the quaternion directly. */
  static pose() {
    const position = new Vector3();
    const scale = new Vector3(1, 1, 1);
    const quaternion = new Quaternion();
    const angles = new Euler();
    const turn = new Quaternion();
    const matrix = new Matrix4();
    return {
      position,
      scale,
      quaternion,
      matrix,
      setRotation(x: number, y: number, z: number) {
        quaternion.setFromEuler(angles.set(x, y, z));
      },
      rotateY(angle: number) {
        quaternion.multiply(turn.setFromAxisAngle(UP, angle));
      },
      rotateZ(angle: number) {
        quaternion.multiply(turn.setFromAxisAngle(OUT, angle));
      },
      updateMatrix() {
        matrix.compose(position, quaternion, scale);
      },
    };
  }

  /** For completely rewritten live instances. Supersedes pending ranges on the supplied streams.
   * Own these streams exclusively. Pass the same attributes every tick, including empty ticks. */
  static uploadPrefix(
    mesh: InstancedMesh,
    ...attributes: (InstancedBufferAttribute | undefined)[]
  ) {
    queueUpdates(mesh, undefined, attributes);
  }

  /** Queue a changed slot without discarding other pending ranges. Use on streams owned by this
   * writer, never with an outstanding unrestricted needsUpdate. Bounds and visibility stay with the caller. */
  static uploadAt(mesh: InstancedMesh, index: number, ...attributes: InstancedBufferAttribute[]) {
    if (!Number.isSafeInteger(index) || index < 0) throw new RangeError("Invalid instance slot");
    queueUpdates(mesh, index, attributes);
  }

  readonly geometry: BufferGeometry;
  readonly material: Material;
  readonly #matrices: Matrix4[] = [];
  readonly #scratch = InstancedBatch.pose();
  readonly #direction = new Vector3();
  readonly #midpoint = new Vector3();
  readonly #rotation = new Quaternion();
  #built = false;
  #mesh: InstancedMesh | undefined;
  readonly #options: IInstancedBatchOptions;

  constructor(options: IInstancedBatchOptions) {
    if (options === undefined || options === null)
      throw new Error("InstancedBatch requires geometry and material options.");
    if (options.geometry === undefined || options.geometry === null)
      throw new Error("InstancedBatch.geometry is required.");
    if (options.material === undefined || options.material === null)
      throw new Error("InstancedBatch.material is required; the batch never chooses one.");
    this.geometry = options.geometry;
    this.material = options.material;
    this.#options = options;
  }

  /** How many instances have been placed so far. */
  get count(): number {
    return this.#matrices.length;
  }

  /**
   * Writes every placed matrix into `target` (a mesh's `instanceMatrix.array`), starting at instance
   * `offset`, and returns how many were written. For a caller that packs several batches into one
   * shared instance buffer instead of building a mesh per batch.
   */
  writeMatrices(target: Float32Array, offset: number): number {
    for (let index = 0; index < this.#matrices.length; index += 1)
      (this.#matrices[index] as Matrix4).toArray(target, (offset + index) * 16);
    return this.#matrices.length;
  }

  /** The built mesh, or `undefined` before {@link build} — never a guess. */
  get mesh(): InstancedMesh | undefined {
    return this.#mesh;
  }

  /**
   * True when this batch holds element-for-element the matrices of `other`.
   *
   * A refilter rebuilds a cell's batch from the same run in the same order, so "did the answer
   * change" is exactly this question, and comparing is what lets the swap skip a rebuild that came
   * back identical instead of writing, clearing and compacting records the buffer already holds.
   */
  equals(other: InstancedBatch | undefined): boolean {
    if (other === undefined || this.#matrices.length !== other.#matrices.length) return false;
    for (let index = 0; index < this.#matrices.length; index += 1) {
      const mine = (this.#matrices[index] as Matrix4).elements;
      const theirs = (other.#matrices[index] as Matrix4).elements;
      for (let field = 0; field < 16; field += 1) if (mine[field] !== theirs[field]) return false;
    }
    return true;
  }

  /**
   * Records one instance from a matrix the game composed itself, and returns its instance index.
   *
   * The matrix is copied, so the caller may reuse a single scratch `Matrix4` across every call.
   */
  add(matrix: Matrix4): number {
    this.#assertOpen("add");
    if (matrix === undefined || matrix === null)
      throw new Error("InstancedBatch.add requires a Matrix4.");
    this.#matrices.push(matrix.clone());
    return this.#matrices.length - 1;
  }

  /** Records one instance from position, scale and Euler rotation, and returns its instance index. */
  place(placement: IInstancedPlacement): number {
    this.#assertOpen("place");
    this.#matrices.push(composePlacement(placement, "InstancedBatch", this.#scratch));
    return this.#matrices.length - 1;
  }

  /**
   * Records one instance stretched between two points, and returns its instance index.
   *
   * Chains, tie rods, railing bars, struts and cables are all "from A to B" rather than "at P with
   * rotation R". Deriving the orientation here is what keeps every caller from hand-computing an
   * Euler angle that goes wrong the moment one endpoint moves.
   */
  span(
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    radius: number,
  ): number {
    this.#assertOpen("span");
    const [fx, fy, fz] = requireTriple(from, "InstancedBatch.span from");
    const [tx, ty, tz] = requireTriple(to, "InstancedBatch.span to");
    if (!Number.isFinite(radius) || radius <= 0)
      throw new Error("InstancedBatch.span radius must be a positive finite number.");
    this.#direction.set(tx - fx, ty - fy, tz - fz);
    const length = this.#direction.length();
    // Fail closed rather than skip. `place` and `span` return the index a game animates by, so a
    // silently dropped instance shifts every later index and the caller's own bookkeeping with it.
    if (length < MIN_SPAN)
      throw new Error(
        "InstancedBatch.span endpoints are the same point, so there is no direction.",
      );
    this.#direction.divideScalar(length);
    this.#rotation.setFromUnitVectors(UP, this.#direction);
    this.#midpoint.set((fx + tx) / 2, (fy + ty) / 2, (fz + tz) / 2);
    this.#scratch.position.copy(this.#midpoint);
    this.#scratch.quaternion.copy(this.#rotation);
    this.#scratch.scale.set(radius, length, radius);
    this.#scratch.updateMatrix();
    this.#matrices.push(this.#scratch.matrix.clone());
    return this.#matrices.length - 1;
  }

  /**
   * Turns everything placed so far into one `InstancedMesh`, and returns it.
   *
   * Returns `undefined` when nothing was placed. That is deliberate: `new InstancedMesh(g, m, 0)`
   * satisfies every type check and draws nothing, so a builder whose layout produced no instances
   * would look identical to one that worked. `undefined` puts that case in the caller's types.
   */
  build(options: IInstancedBatchBuildOptions = {}): InstancedMesh | undefined {
    if (this.#built)
      throw new Error("InstancedBatch.build was already called; the instance count is fixed.");
    this.#built = true;
    const count = this.#matrices.length;
    if (count === 0) return undefined;
    const into = options.into;
    // A mesh with no `into` comes from the pool, so three keeps the node it built for this uuid the
    // last time anything drew these instances; `visible`/`frustumCulled` are set because a pooled
    // mesh is parked with both off.
    const mesh =
      into !== undefined &&
      into.geometry === this.geometry &&
      into.material === this.material &&
      into.instanceMatrix.count >= count
        ? into
        : pooledMesh(this.geometry, this.material, Math.max(count, options.capacity ?? count));
    copyAssetProvenance(this.geometry.userData, mesh.userData);
    mesh.count = count;
    mesh.visible = true;
    mesh.frustumCulled = true;
    if (options.name !== undefined) mesh.name = options.name;
    for (let index = 0; index < this.#matrices.length; index += 1) {
      mesh.setMatrixAt(index, this.#matrices[index] as Matrix4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = options.castShadow ?? false;
    mesh.receiveShadow = options.receiveShadow ?? false;
    // Without this the batch is culled against the bounds of a single un-transformed copy, so a
    // spread-out batch pops out of view long before it leaves the frustum.
    mesh.computeBoundingSphere();
    this.#mesh = mesh;
    attachInstancedLod(mesh, this.#options);
    options.parent?.add(mesh);
    return mesh;
  }

  #assertOpen(method: string): void {
    if (this.#built)
      throw new Error(
        `InstancedBatch.${method} after build(): an InstancedMesh has a fixed instance count.`,
      );
  }
}

/** Validate and compose a placement triple into a standalone matrix. */
export function composePlacement(
  placement: IInstancedPlacement,
  owner: string,
  scratch = InstancedBatch.pose(),
): Matrix4 {
  if (placement === undefined || placement === null)
    throw new Error(`${owner}.place requires a placement.`);
  const [x, y, z] = requireTriple(placement.position, `${owner}.place position`);
  const scale = placement.scale ?? 1;
  const [sx, sy, sz] =
    typeof scale === "number"
      ? requireScalar(scale, owner)
      : requireTriple(scale, `${owner}.place scale`);
  const [rx, ry, rz] =
    placement.rotation === undefined
      ? ([0, 0, 0] as const)
      : requireTriple(placement.rotation, `${owner}.place rotation`);
  scratch.position.set(x, y, z);
  scratch.setRotation(rx, ry, rz);
  scratch.scale.set(sx, sy, sz);
  scratch.updateMatrix();
  return scratch.matrix.clone();
}

function requireScalar(value: number, owner: string): readonly [number, number, number] {
  if (!Number.isFinite(value)) throw new Error(`${owner}.place scale must be a finite number.`);
  return [value, value, value];
}

function requireTriple(
  value: readonly [number, number, number] | undefined,
  label: string,
): readonly [number, number, number] {
  if (value === undefined || value === null || value.length !== 3)
    throw new Error(`${label} must be a [x, y, z] triple.`);
  const [x, y, z] = value;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
    throw new Error(`${label} must be three finite numbers.`);
  return [x, y, z];
}

function queueUpdates(
  mesh: InstancedMesh,
  index: number | undefined,
  attributes: (InstancedBufferAttribute | undefined)[],
) {
  const count = index === undefined ? mesh.count : index + 1;
  const matrices = mesh.instanceMatrix;
  if (!Number.isSafeInteger(count) || count < 0 || count > matrices.count)
    throw new RangeError("Invalid instance count");
  for (const a of attributes) {
    if (a && (a.meshPerAttribute !== 1 || a.count < count))
      throw new RangeError("Expected one attribute per instance");
  }
  markInstances(matrices, index, count);
  for (const a of attributes) if (a) markInstances(a, index, count);
}

function markInstances(a: InstancedBufferAttribute, index: number | undefined, count: number) {
  const width = a.itemSize;
  if (index === undefined) {
    a.clearUpdateRanges();
    if (!count) return;
    if (!mergeUpdateRange(a, 0, count * width)) a.addUpdateRange(0, count * width);
  } else {
    addRange(a, index * width, width);
  }
  a.needsUpdate = true;
}
