import type { BufferGeometry } from "three";

export interface IClothTopologyOptions {
  /** Original geometry vertex indices that never move. Duplicate positions pin together. */
  readonly pinned: readonly number[];
}

export interface IClothTopology {
  /** Unique local-space xyz values after exact exporter-duplicate welding. */
  readonly positions: Float32Array;
  /** Original geometry vertex index to unique simulation vertex index. */
  readonly originalToUnique: Uint32Array;
  /** Undirected endpoint pairs, one pair per triangle edge. */
  readonly springs: Uint32Array;
  readonly restLengths: Float32Array;
  readonly pinned: Uint32Array;
  readonly neighborCounts: Uint32Array;
  readonly neighbors: Uint32Array;
  readonly neighborRestLengths: Float32Array;
  readonly maxNeighbors: number;
  /** Unique welded triangle corner triples, non-degenerate, one triple per geometry triangle. */
  readonly triangles: Uint32Array;
}

/** Cloth bending model: force springs (default) or rotating-frame rest-curvature patches. */
export type SoftBodyBendMode = "spring" | "rotating-frame";

/** A dihedral pleat crease across edge `a-b`, between the triangles `(a, b, left)` and `(a, b, right)`. */
export interface ISoftBodyCrease {
  readonly left: number;
  readonly right: number;
  readonly a: number;
  readonly b: number;
  /** Target dihedral angle in radians; measured from the rest geometry when omitted. */
  readonly angle?: number;
  /** 0..1 constraint stiffness per substep; default 1. */
  readonly stiffness?: number;
}

/** A validated crease with its resolved target angle and stiffness. */
export interface IClothCreaseConstraint {
  readonly left: number;
  readonly right: number;
  readonly a: number;
  readonly b: number;
  readonly target: number;
  readonly stiffness: number;
}

export interface IClothReferenceOptions {
  readonly topology: IClothTopology;
  readonly duration: number;
  readonly frameStep: number;
  readonly gravity: readonly [number, number, number];
  readonly wind: readonly [number, number, number];
  readonly stiffness: number;
  readonly damping: number;
  /** Bending model; "spring" (default) keeps the existing force springs. */
  readonly bendMode?: SoftBodyBendMode;
  /** Rotating-frame bend blend per substep, 0..1; default 0.1. */
  readonly bendStiffness?: number;
  /** Spatial-hash vertex-triangle and edge-edge self-collision; default false. */
  readonly selfCollision?: boolean;
  /** Self-collision clearance in metres; default 0.002. */
  readonly selfCollisionThickness?: number;
  /** Dihedral pleat-crease springs across the listed edges. */
  readonly creaseAngles?: readonly ISoftBodyCrease[];
}

const REFERENCE_STEP = 1 / 120;

function finite(name: string, value: number): number {
  if (!Number.isFinite(value)) throw new Error(`SoftBody3D ${name} must be finite.`);
  return value;
}

function positive(name: string, value: number): number {
  finite(name, value);
  if (value <= 0) throw new Error(`SoftBody3D ${name} must be greater than zero.`);
  return value;
}

function nonNegative(name: string, value: number): number {
  finite(name, value);
  if (value < 0) throw new Error(`SoftBody3D ${name} must be non-negative.`);
  return value;
}

function valueAt(values: ArrayLike<number>, index: number, label: string): number {
  const value = values[index];
  if (value === undefined) throw new Error(`SoftBody3D ${label} ${index} is missing.`);
  return value;
}

function vertexKey(x: number, y: number, z: number): string {
  return `${x}|${y}|${z}`;
}

function triangleIndices(geometry: BufferGeometry, originalCount: number): Uint32Array {
  const source = geometry.getIndex();
  const count = source?.count ?? originalCount;
  if (count === 0 || count % 3 !== 0)
    throw new Error("SoftBody3D geometry must contain complete triangles.");
  const result = new Uint32Array(count);
  for (let index = 0; index < count; index += 1) {
    const vertex = source === null ? index : source.getX(index);
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= originalCount)
      throw new Error(`SoftBody3D triangle index ${vertex} is outside the geometry.`);
    result[index] = vertex;
  }
  return result;
}

function restLength(positions: Float32Array, a: number, b: number): number {
  const offsetA = a * 3;
  const offsetB = b * 3;
  const x = valueAt(positions, offsetB, "position") - valueAt(positions, offsetA, "position");
  const y =
    valueAt(positions, offsetB + 1, "position") - valueAt(positions, offsetA + 1, "position");
  const z =
    valueAt(positions, offsetB + 2, "position") - valueAt(positions, offsetA + 2, "position");
  return Math.hypot(x, y, z);
}

function adjacency(
  positions: Float32Array,
  springs: Uint32Array,
): Pick<IClothTopology, "maxNeighbors" | "neighborCounts" | "neighborRestLengths" | "neighbors"> {
  const vertexCount = positions.length / 3;
  const lists = Array.from({ length: vertexCount }, () => [] as { index: number; rest: number }[]);
  for (let spring = 0; spring < springs.length; spring += 2) {
    const a = valueAt(springs, spring, "spring");
    const b = valueAt(springs, spring + 1, "spring");
    const rest = restLength(positions, a, b);
    lists[a]?.push({ index: b, rest });
    lists[b]?.push({ index: a, rest });
  }
  const maxNeighbors = Math.max(1, ...lists.map((list) => list.length));
  const neighborCounts = new Uint32Array(vertexCount);
  const neighbors = new Uint32Array(vertexCount * maxNeighbors);
  const neighborRestLengths = new Float32Array(vertexCount * maxNeighbors);
  for (let vertex = 0; vertex < lists.length; vertex += 1) {
    const list = lists[vertex] as { index: number; rest: number }[];
    neighborCounts[vertex] = list.length;
    for (let neighbor = 0; neighbor < list.length; neighbor += 1) {
      const entry = list[neighbor] as { index: number; rest: number };
      const slot = vertex * maxNeighbors + neighbor;
      neighbors[slot] = entry.index;
      neighborRestLengths[slot] = entry.rest;
    }
  }
  return { maxNeighbors, neighborCounts, neighborRestLengths, neighbors };
}

/** Derive one spring graph from ordinary indexed or non-indexed triangle geometry. */
export function buildClothTopology(
  geometry: BufferGeometry,
  options: IClothTopologyOptions,
): IClothTopology {
  const attribute = geometry.getAttribute("position");
  if (attribute === undefined || attribute.itemSize !== 3 || attribute.count === 0)
    throw new Error("SoftBody3D geometry needs a non-empty vec3 position attribute.");
  if (!Array.isArray(options.pinned) || options.pinned.length === 0)
    throw new Error("SoftBody3D pinned must name at least one original vertex.");

  const originalToUnique = new Uint32Array(attribute.count);
  const uniqueValues: number[] = [];
  const uniqueByPosition = new Map<string, number>();
  for (let original = 0; original < attribute.count; original += 1) {
    const x = finite(`position[${original}].x`, attribute.getX(original));
    const y = finite(`position[${original}].y`, attribute.getY(original));
    const z = finite(`position[${original}].z`, attribute.getZ(original));
    const key = vertexKey(x, y, z);
    let unique = uniqueByPosition.get(key);
    if (unique === undefined) {
      unique = uniqueValues.length / 3;
      uniqueByPosition.set(key, unique);
      uniqueValues.push(x, y, z);
    }
    originalToUnique[original] = unique;
  }
  const positions = new Float32Array(uniqueValues);
  const triangle = triangleIndices(geometry, attribute.count);
  const springKeys = new Set<string>();
  const springValues: number[] = [];
  const triangleValues: number[] = [];
  for (let offset = 0; offset < triangle.length; offset += 3) {
    const vertices = [
      originalToUnique[valueAt(triangle, offset, "triangle")],
      originalToUnique[valueAt(triangle, offset + 1, "triangle")],
      originalToUnique[valueAt(triangle, offset + 2, "triangle")],
    ] as const;
    if (vertices[0] !== vertices[1] && vertices[1] !== vertices[2] && vertices[0] !== vertices[2])
      triangleValues.push(vertices[0] as number, vertices[1] as number, vertices[2] as number);
    for (const [left, right] of [
      [vertices[0], vertices[1]],
      [vertices[1], vertices[2]],
      [vertices[2], vertices[0]],
    ] as const) {
      if (left === undefined || right === undefined || left === right) continue;
      const a = Math.min(left, right);
      const b = Math.max(left, right);
      const key = `${a}:${b}`;
      if (springKeys.has(key)) continue;
      springKeys.add(key);
      springValues.push(a, b);
    }
  }
  if (springValues.length === 0) throw new Error("SoftBody3D geometry produced no springs.");
  const springs = new Uint32Array(springValues);
  const restLengths = new Float32Array(springs.length / 2);
  for (let spring = 0; spring < springs.length; spring += 2)
    restLengths[spring / 2] = restLength(
      positions,
      valueAt(springs, spring, "spring"),
      valueAt(springs, spring + 1, "spring"),
    );

  const pinned = new Uint32Array(positions.length / 3);
  for (const original of options.pinned) {
    if (!Number.isInteger(original) || original < 0 || original >= attribute.count)
      throw new Error(`SoftBody3D pinned vertex ${original} is outside the geometry.`);
    const unique = originalToUnique[original];
    if (unique === undefined) throw new Error(`SoftBody3D pinned vertex ${original} is missing.`);
    pinned[unique] = 1;
  }

  return {
    ...adjacency(positions, springs),
    originalToUnique,
    pinned,
    positions,
    restLengths,
    springs,
    triangles: new Uint32Array(triangleValues),
  };
}

function referenceStep(
  positions: Float64Array,
  velocities: Float64Array,
  options: IClothReferenceOptions,
): void {
  const { topology } = options;
  const forces = new Float64Array(positions.length);
  for (let spring = 0; spring < topology.springs.length; spring += 2) {
    const a = valueAt(topology.springs, spring, "spring");
    const b = valueAt(topology.springs, spring + 1, "spring");
    const ax = a * 3;
    const bx = b * 3;
    const dx = valueAt(positions, bx, "position") - valueAt(positions, ax, "position");
    const dy = valueAt(positions, bx + 1, "position") - valueAt(positions, ax + 1, "position");
    const dz = valueAt(positions, bx + 2, "position") - valueAt(positions, ax + 2, "position");
    const length = Math.hypot(dx, dy, dz);
    if (length <= 1e-9) continue;
    const scale =
      ((length - valueAt(topology.restLengths, spring / 2, "rest length")) * options.stiffness) /
      length;
    for (const [offset, value] of [
      [0, dx * scale],
      [1, dy * scale],
      [2, dz * scale],
    ] as const) {
      forces[ax + offset] = valueAt(forces, ax + offset, "force") + value;
      forces[bx + offset] = valueAt(forces, bx + offset, "force") - value;
    }
  }
  const decay = Math.exp(-options.damping * REFERENCE_STEP);
  for (let vertex = 0; vertex < topology.pinned.length; vertex += 1) {
    if (topology.pinned[vertex] === 1) continue;
    for (let axis = 0; axis < 3; axis += 1) {
      const index = vertex * 3 + axis;
      const acceleration =
        valueAt(forces, index, "force") +
        valueAt(options.gravity, axis, "gravity") +
        valueAt(options.wind, axis, "wind");
      velocities[index] =
        (valueAt(velocities, index, "velocity") + acceleration * REFERENCE_STEP) * decay;
      positions[index] =
        valueAt(positions, index, "position") +
        valueAt(velocities, index, "velocity") * REFERENCE_STEP;
    }
  }
}

/** Signed dihedral angle across edge `a-b` between the triangles `(a, b, left)` and `(a, b, right)`. */
export function dihedralAngle(
  points: ArrayLike<number>,
  left: number,
  right: number,
  a: number,
  b: number,
): number {
  const ax = valueAt(points, a * 3, "position");
  const ay = valueAt(points, a * 3 + 1, "position");
  const az = valueAt(points, a * 3 + 2, "position");
  let ex = valueAt(points, b * 3, "position") - ax;
  let ey = valueAt(points, b * 3 + 1, "position") - ay;
  let ez = valueAt(points, b * 3 + 2, "position") - az;
  const edgeLength = Math.hypot(ex, ey, ez);
  if (edgeLength < 1e-12) return 0;
  ex /= edgeLength;
  ey /= edgeLength;
  ez /= edgeLength;
  const ux = valueAt(points, left * 3, "position") - ax;
  const uy = valueAt(points, left * 3 + 1, "position") - ay;
  const uz = valueAt(points, left * 3 + 2, "position") - az;
  const vx = valueAt(points, right * 3, "position") - ax;
  const vy = valueAt(points, right * 3 + 1, "position") - ay;
  const vz = valueAt(points, right * 3 + 2, "position") - az;
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  const sine = -(ex * cx + ey * cy + ez * cz);
  const cosine =
    (ex * ux + ey * uy + ez * uz) * (ex * vx + ey * vy + ez * vz) - (ux * vx + uy * vy + uz * vz);
  return Math.hypot(sine, cosine) < 1e-12 ? 0 : Math.atan2(sine, cosine);
}

/** Validate crease descriptors against a topology and resolve omitted targets from the rest cut. */
export function resolveCreaseAngles(
  topology: IClothTopology,
  creases: readonly ISoftBodyCrease[] | undefined,
): IClothCreaseConstraint[] {
  if (creases === undefined) return [];
  if (!Array.isArray(creases)) throw new Error("SoftBody3D.creaseAngles must be an array.");
  const count = topology.positions.length / 3;
  const resolved: IClothCreaseConstraint[] = [];
  for (const [index, crease] of creases.entries()) {
    if (crease === null || typeof crease !== "object")
      throw new Error(`SoftBody3D.creaseAngles[${index}] must be an object.`);
    const ids = [crease.left, crease.right, crease.a, crease.b];
    for (const id of ids)
      if (!Number.isInteger(id) || id < 0 || id >= count)
        throw new Error(
          `SoftBody3D.creaseAngles[${index}] references vertex ${id} outside the cloth.`,
        );
    if (new Set(ids).size !== 4)
      throw new Error(`SoftBody3D.creaseAngles[${index}] needs four distinct vertices.`);
    if (crease.angle !== undefined) finite(`creaseAngles[${index}].angle`, crease.angle);
    const stiffness = crease.stiffness === undefined ? 1 : crease.stiffness;
    if (!Number.isFinite(stiffness) || stiffness < 0 || stiffness > 1)
      throw new Error(
        `SoftBody3D.creaseAngles[${index}].stiffness must be a finite number in [0, 1].`,
      );
    resolved.push({
      left: crease.left,
      right: crease.right,
      a: crease.a,
      b: crease.b,
      target:
        crease.angle ??
        dihedralAngle(topology.positions, crease.left, crease.right, crease.a, crease.b),
      stiffness,
    });
  }
  return resolved;
}

interface IRotatingPatch {
  readonly vertex: number;
  readonly j0: number;
  readonly j1: number;
  readonly neighbors: number[];
  readonly local: number[];
}

interface IFramePair {
  readonly j0: number;
  readonly j1: number;
  readonly length0: number;
  readonly x: readonly [number, number, number];
  readonly y: readonly [number, number, number];
  readonly z: readonly [number, number, number];
}

function selectFramePair(
  rest: ArrayLike<number>,
  base: number,
  list: readonly number[],
): IFramePair | undefined {
  if (list.length < 2) return undefined;
  const j0 = list[0] as number;
  const e0x = (rest[j0 * 3] as number) - (rest[base] as number);
  const e0y = (rest[j0 * 3 + 1] as number) - (rest[base + 1] as number);
  const e0z = (rest[j0 * 3 + 2] as number) - (rest[base + 2] as number);
  const length0 = Math.hypot(e0x, e0y, e0z);
  if (length0 < 1e-9) return undefined;
  const Xx = e0x / length0;
  const Xy = e0y / length0;
  const Xz = e0z / length0;
  // Pick the most non-collinear neighbour for the frame normal: an arbitrary pair can
  // be collinear across a straight grid row and make the normal jump under tiny motion.
  let j1 = -1;
  let bestZ = 0;
  let Zx = 0;
  let Zy = 0;
  let Zz = 0;
  for (let candidateIndex = 1; candidateIndex < list.length; candidateIndex += 1) {
    const candidate = list[candidateIndex] as number;
    const e1x = (rest[candidate * 3] as number) - (rest[base] as number);
    const e1y = (rest[candidate * 3 + 1] as number) - (rest[base + 1] as number);
    const e1z = (rest[candidate * 3 + 2] as number) - (rest[base + 2] as number);
    const crossX = Xy * e1z - Xz * e1y;
    const crossY = Xz * e1x - Xx * e1z;
    const crossZ = Xx * e1y - Xy * e1x;
    const crossLength = Math.hypot(crossX, crossY, crossZ);
    if (crossLength > bestZ) {
      bestZ = crossLength;
      j1 = candidate;
      Zx = crossX;
      Zy = crossY;
      Zz = crossZ;
    }
  }
  if (j1 < 0 || bestZ < 1e-9) return undefined;
  Zx /= bestZ;
  Zy /= bestZ;
  Zz /= bestZ;
  const Yx = Zy * Xz - Zz * Xy;
  const Yy = Zz * Xx - Zx * Xz;
  const Yz = Zx * Xy - Zy * Xx;
  return {
    j0,
    j1,
    length0,
    x: [Xx, Xy, Xz],
    y: [Yx, Yy, Yz],
    z: [Zx, Zy, Zz],
  };
}

/** Per-vertex `(j0, j1)` most non-collinear rest neighbour pairs for the GPU bend pass. */
export function buildFramePairs(topology: IClothTopology): Uint32Array {
  const count = topology.positions.length / 3;
  const pairs = new Uint32Array(count * 2).fill(0xffffffff);
  for (let vertex = 0; vertex < count; vertex += 1) {
    const list: number[] = [];
    const neighborCount = topology.neighborCounts[vertex] ?? 0;
    for (let slot = 0; slot < neighborCount; slot += 1)
      list.push(topology.neighbors[vertex * topology.maxNeighbors + slot] as number);
    const selected = selectFramePair(topology.positions, vertex * 3, list);
    if (selected === undefined) continue;
    pairs[vertex * 2] = selected.j0;
    pairs[vertex * 2 + 1] = selected.j1;
  }
  return pairs;
}

function buildRotatingPatches(topology: IClothTopology): IRotatingPatch[] {
  const patches: IRotatingPatch[] = [];
  const rest = topology.positions;
  const count = rest.length / 3;
  for (let vertex = 0; vertex < count; vertex += 1) {
    const list: number[] = [];
    const neighborCount = topology.neighborCounts[vertex] ?? 0;
    for (let slot = 0; slot < neighborCount; slot += 1)
      list.push(topology.neighbors[vertex * topology.maxNeighbors + slot] as number);
    const base = vertex * 3;
    const selected = selectFramePair(rest, base, list);
    if (selected === undefined) continue;
    const { j0, j1, x, y, z } = selected;
    const [Xx, Xy, Xz] = x;
    const [Yx, Yy, Yz] = y;
    const [Zx, Zy, Zz] = z;
    const local: number[] = [];
    for (const neighbor of list) {
      const rx = (rest[neighbor * 3] as number) - (rest[base] as number);
      const ry = (rest[neighbor * 3 + 1] as number) - (rest[base + 1] as number);
      const rz = (rest[neighbor * 3 + 2] as number) - (rest[base + 2] as number);
      local.push(
        rx * Xx + ry * Xy + rz * Xz,
        rx * Yx + ry * Yy + rz * Yz,
        rx * Zx + ry * Zy + rz * Zz,
      );
    }
    patches.push({ vertex, j0, j1, neighbors: list, local });
  }
  return patches;
}

// Rotating-frame bending: fit a material frame to each vertex patch from its current neighbours
// and match the rest offset of each neighbour in that frame, never to a world orientation.
function projectRotatingFrame(
  positions: Float64Array,
  patches: readonly IRotatingPatch[],
  pinned: Uint32Array,
  stiffness: number,
  scratch: Float64Array,
): void {
  scratch.set(positions);
  for (const patch of patches) {
    const i = patch.vertex;
    if (pinned[i] === 1) continue;
    const base = i * 3;
    const px = positions[base] as number;
    const py = positions[base + 1] as number;
    const pz = positions[base + 2] as number;
    const c0x = (positions[patch.j0 * 3] as number) - px;
    const c0y = (positions[patch.j0 * 3 + 1] as number) - py;
    const c0z = (positions[patch.j0 * 3 + 2] as number) - pz;
    const len0 = Math.hypot(c0x, c0y, c0z);
    if (len0 < 1e-9) continue;
    const Xx = c0x / len0;
    const Xy = c0y / len0;
    const Xz = c0z / len0;
    const c1x = (positions[patch.j1 * 3] as number) - px;
    const c1y = (positions[patch.j1 * 3 + 1] as number) - py;
    const c1z = (positions[patch.j1 * 3 + 2] as number) - pz;
    let Zx = Xy * c1z - Xz * c1y;
    let Zy = Xz * c1x - Xx * c1z;
    let Zz = Xx * c1y - Xy * c1x;
    const lenZ = Math.hypot(Zx, Zy, Zz);
    if (lenZ < 1e-12) continue;
    Zx /= lenZ;
    Zy /= lenZ;
    Zz /= lenZ;
    const Yx = Zy * Xz - Zz * Xy;
    const Yy = Zz * Xx - Zx * Xz;
    const Yz = Zx * Xy - Zy * Xx;
    let tx = 0;
    let ty = 0;
    let tz = 0;
    for (let k = 0; k < patch.neighbors.length; k += 1) {
      const j = patch.neighbors[k] as number;
      const u = patch.local[k * 3] as number;
      const v = patch.local[k * 3 + 1] as number;
      const w = patch.local[k * 3 + 2] as number;
      tx += (positions[j * 3] as number) - (u * Xx + v * Yx + w * Zx);
      ty += (positions[j * 3 + 1] as number) - (u * Xy + v * Yy + w * Zy);
      tz += (positions[j * 3 + 2] as number) - (u * Xz + v * Yz + w * Zz);
    }
    const inverse = 1 / patch.neighbors.length;
    tx *= inverse;
    ty *= inverse;
    tz *= inverse;
    scratch[base] = px + stiffness * (tx - px);
    scratch[base + 1] = py + stiffness * (ty - py);
    scratch[base + 2] = pz + stiffness * (tz - pz);
  }
  positions.set(scratch);
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

// Dihedral pleat-crease springs: rotate the two opposite vertices around the shared edge until the
// crease reaches its target angle, split between the free opposite vertices by inverse mass.
function projectCreases(
  positions: Float64Array,
  creases: readonly IClothCreaseConstraint[],
  pinned: Uint32Array,
): void {
  for (const crease of creases) {
    const { left, right, a, b, target, stiffness } = crease;
    if (stiffness <= 0) continue;
    const freeLeft = pinned[left] !== 1;
    const freeRight = pinned[right] !== 1;
    const total = Number(freeLeft) + Number(freeRight);
    if (total === 0) continue;
    const current = dihedralAngle(positions, left, right, a, b);
    const delta = wrapAngle(target - current) * stiffness;
    if (!Number.isFinite(delta) || delta === 0) continue;
    const base = a * 3;
    const ax = positions[base] as number;
    const ay = positions[base + 1] as number;
    const az = positions[base + 2] as number;
    let ex = (positions[b * 3] as number) - ax;
    let ey = (positions[b * 3 + 1] as number) - ay;
    let ez = (positions[b * 3 + 2] as number) - az;
    const edgeLength = Math.hypot(ex, ey, ez);
    if (edgeLength < 1e-12) continue;
    ex /= edgeLength;
    ey /= edgeLength;
    ez /= edgeLength;
    if (freeLeft) {
      let ux = (positions[left * 3] as number) - ax;
      let uy = (positions[left * 3 + 1] as number) - ay;
      let uz = (positions[left * 3 + 2] as number) - az;
      const along = ux * ex + uy * ey + uz * ez;
      ux -= ex * along;
      uy -= ey * along;
      uz -= ez * along;
      const length = Math.hypot(ux, uy, uz);
      if (length > 1e-9) {
        // Direction that rotates `left` around the edge to increase the dihedral angle.
        const scale = delta / total;
        const dx = (uy * ez - uz * ey) * scale;
        const dy = (uz * ex - ux * ez) * scale;
        const dz = (ux * ey - uy * ex) * scale;
        positions[left * 3] = (positions[left * 3] as number) + dx;
        positions[left * 3 + 1] = (positions[left * 3 + 1] as number) + dy;
        positions[left * 3 + 2] = (positions[left * 3 + 2] as number) + dz;
      }
    }
    if (freeRight) {
      let vx = (positions[right * 3] as number) - ax;
      let vy = (positions[right * 3 + 1] as number) - ay;
      let vz = (positions[right * 3 + 2] as number) - az;
      const along = vx * ex + vy * ey + vz * ez;
      vx -= ex * along;
      vy -= ey * along;
      vz -= ez * along;
      const length = Math.hypot(vx, vy, vz);
      if (length > 1e-9) {
        // Direction that rotates `right` around the edge to increase the dihedral angle.
        const scale = delta / total;
        const dx = (ey * vz - ez * vy) * scale;
        const dy = (ez * vx - ex * vz) * scale;
        const dz = (ex * vy - ey * vx) * scale;
        positions[right * 3] = (positions[right * 3] as number) + dx;
        positions[right * 3 + 1] = (positions[right * 3 + 1] as number) + dy;
        positions[right * 3 + 2] = (positions[right * 3 + 2] as number) + dz;
      }
    }
  }
}

interface IFoldContactModel {
  readonly triangles: Uint32Array;
  readonly edges: Uint32Array;
  readonly pinned: Uint32Array;
  readonly pitch: number;
  readonly maxEdge: number;
  readonly vertexFirst: Int32Array;
  readonly vertexNext: Int32Array;
  readonly edgeFirst: Int32Array;
  readonly edgeNext: Int32Array;
}

function buildFoldContactModel(topology: IClothTopology): IFoldContactModel {
  const vertexCount = topology.positions.length / 3;
  let hashSize = 1024;
  while (hashSize < vertexCount * 4) hashSize *= 2;
  const lengths = Array.from(topology.restLengths);
  const pitchSum = lengths.reduce((sum, length) => sum + length, 0);
  const pitch = pitchSum / Math.max(1, lengths.length);
  const maxEdge = lengths.reduce((maximum, length) => Math.max(maximum, length), pitch);
  return {
    triangles: topology.triangles,
    edges: topology.springs,
    pinned: topology.pinned,
    pitch,
    maxEdge,
    vertexFirst: new Int32Array(hashSize),
    vertexNext: new Int32Array(vertexCount),
    edgeFirst: new Int32Array(hashSize),
    edgeNext: new Int32Array(topology.springs.length / 2),
  };
}

// Spatial-hash vertex-triangle and edge-edge cloth self-collision, ported from Humanoit
// `src/clothing/fold-contact.js` (MIT) to metres over arbitrary triangle topology. A vertex may land
// between samples even when all pairs of particles are separated, so it projects along the triangle
// normal on its previous side; a crossing can also start between two edges with no vertex in a face.
function projectFoldContact(
  current: Float64Array,
  previous: Float64Array,
  thickness: number,
  model: IFoldContactModel,
): void {
  const p = current;
  const prev = previous;
  const { triangles, edges, pinned, pitch, maxEdge } = model;
  if (!(pitch > 1e-9)) return;
  const gap = Math.min(0.012, 0.43 * pitch) + thickness;
  const inv = 1 / (1.7 * maxEdge);
  const reach = gap * 1.5;
  const mask = model.vertexFirst.length - 1;
  const hash = (i: number, j: number, k: number): number =>
    ((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) & mask;
  const vertexCount = p.length / 3;
  model.vertexFirst.fill(-1);
  for (let t = 0; t < vertexCount; t += 1) {
    if (pinned[t] === 1) continue;
    const i = t * 3;
    const bucket = hash(
      Math.floor((p[i] as number) * inv),
      Math.floor((p[i + 1] as number) * inv),
      Math.floor((p[i + 2] as number) * inv),
    );
    model.vertexNext[t] = model.vertexFirst[bucket] as number;
    model.vertexFirst[bucket] = t;
  }
  for (let face = 0; face < triangles.length; face += 3) {
    const a = (triangles[face] as number) * 3;
    const b = (triangles[face + 1] as number) * 3;
    const c = (triangles[face + 2] as number) * 3;
    const ax = p[a] as number;
    const ay = p[a + 1] as number;
    const az = p[a + 2] as number;
    const abx = (p[b] as number) - ax;
    const aby = (p[b + 1] as number) - ay;
    const abz = (p[b + 2] as number) - az;
    const acx = (p[c] as number) - ax;
    const acy = (p[c + 1] as number) - ay;
    const acz = (p[c + 2] as number) - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 1e-10) continue;
    nx /= len;
    ny /= len;
    nz /= len;
    const bb = abx * abx + aby * aby + abz * abz;
    const cc = acx * acx + acy * acy + acz * acz;
    const bc = abx * acx + aby * acy + abz * acz;
    const d = 1 / (len * len);
    const u0 = Math.floor((ax + Math.min(0, abx, acx) - reach) * inv);
    const u1 = Math.floor((ax + Math.max(0, abx, acx) + reach) * inv);
    const v0 = Math.floor((ay + Math.min(0, aby, acy) - reach) * inv);
    const v1 = Math.floor((ay + Math.max(0, aby, acy) + reach) * inv);
    const w0 = Math.floor((az + Math.min(0, abz, acz) - reach) * inv);
    const w1 = Math.floor((az + Math.max(0, abz, acz) + reach) * inv);
    for (let h = w0; h <= w1; h += 1)
      for (let k = v0; k <= v1; k += 1)
        for (let l = u0; l <= u1; l += 1) {
          for (
            let t = model.vertexFirst[hash(l, k, h)] as number;
            t >= 0;
            t = model.vertexNext[t] as number
          ) {
            const i = t * 3;
            if (i === a || i === b || i === c) continue;
            const x = (p[i] as number) - ax;
            const y = (p[i + 1] as number) - ay;
            const z = (p[i + 2] as number) - az;
            const dotValue = x * nx + y * ny + z * nz;
            if (dotValue >= reach || dotValue <= -reach) continue;
            const ab = x * abx + y * aby + z * abz;
            const ac = x * acx + y * acy + z * acz;
            const v = d * (ab * cc - ac * bc);
            const w = d * (ac * bb - ab * bc);
            const u = 1 - v - w;
            if (v < -0.06 || w < -0.06 || u < -0.06) continue;
            const dx =
              (prev[i] as number) -
              u * (prev[a] as number) -
              v * (prev[b] as number) -
              w * (prev[c] as number);
            const dy =
              (prev[i + 1] as number) -
              u * (prev[a + 1] as number) -
              v * (prev[b + 1] as number) -
              w * (prev[c + 1] as number);
            const dz =
              (prev[i + 2] as number) -
              u * (prev[a + 2] as number) -
              v * (prev[b + 2] as number) -
              w * (prev[c + 2] as number);
            const side = dx * nx + dy * ny + dz * nz < 0 ? -1 : 1;
            if (dotValue * side >= gap) continue;
            const A = pinned[a / 3] === 1 ? 0 : u;
            const B = pinned[b / 3] === 1 ? 0 : v;
            const C = pinned[c / 3] === 1 ? 0 : w;
            const amount = ((side * gap - dotValue) * 0.86) / (1 + A * A + B * B + C * C);
            const X = nx * amount;
            const Y = ny * amount;
            const Z = nz * amount;
            p[i] = (p[i] as number) + X;
            p[i + 1] = (p[i + 1] as number) + Y;
            p[i + 2] = (p[i + 2] as number) + Z;
            p[a] = (p[a] as number) - A * X;
            p[a + 1] = (p[a + 1] as number) - A * Y;
            p[a + 2] = (p[a + 2] as number) - A * Z;
            p[b] = (p[b] as number) - B * X;
            p[b + 1] = (p[b + 1] as number) - B * Y;
            p[b + 2] = (p[b + 2] as number) - B * Z;
            p[c] = (p[c] as number) - C * X;
            p[c + 1] = (p[c + 1] as number) - C * Y;
            p[c + 2] = (p[c + 2] as number) - C * Z;
          }
        }
  }
  // Edge-edge: a crossing can start between two edges with no vertex entering a face.
  const extent = inv * 0.625;
  const edgeCount = edges.length / 2;
  model.edgeFirst.fill(-1);
  const d0 = gap * 1.3;
  for (let e = 0; e < edgeCount; e += 1) {
    const a = (edges[e * 2] as number) * 3;
    const b = (edges[e * 2 + 1] as number) * 3;
    const ax = p[a] as number;
    const ay = p[a + 1] as number;
    const az = p[a + 2] as number;
    const x = (p[b] as number) - ax;
    const y = (p[b + 1] as number) - ay;
    const z = (p[b + 2] as number) - az;
    const x0 = ax + 0.5 * x;
    const y0 = ay + 0.5 * y;
    const z0 = az + 0.5 * z;
    const uu = x * x + y * y + z * z;
    const h = Math.floor(x0 * extent);
    const k = Math.floor(y0 * extent);
    const l = Math.floor(z0 * extent);
    const loX = Math.min(ax, p[b] as number) - d0;
    const hiX = Math.max(ax, p[b] as number) + d0;
    const loY = Math.min(ay, p[b + 1] as number) - d0;
    const hiY = Math.max(ay, p[b + 1] as number) + d0;
    const loZ = Math.min(az, p[b + 2] as number) - d0;
    const hiZ = Math.max(az, p[b + 2] as number) + d0;
    for (let v = l - 1; v <= l + 1; v += 1)
      for (let r = k - 1; r <= k + 1; r += 1)
        for (let u = h - 1; u <= h + 1; u += 1) {
          for (
            let f = model.edgeFirst[hash(u, r, v)] as number;
            f >= 0;
            f = model.edgeNext[f] as number
          ) {
            const c = (edges[f * 2] as number) * 3;
            const d = (edges[f * 2 + 1] as number) * 3;
            if (a === c || b === c || a === d || b === d) continue;
            if (
              ((p[c] as number) < loX && (p[d] as number) < loX) ||
              ((p[c] as number) > hiX && (p[d] as number) > hiX) ||
              ((p[c + 1] as number) < loY && (p[d + 1] as number) < loY) ||
              ((p[c + 1] as number) > hiY && (p[d + 1] as number) > hiY) ||
              ((p[c + 2] as number) < loZ && (p[d + 2] as number) < loZ) ||
              ((p[c + 2] as number) > hiZ && (p[d + 2] as number) > hiZ)
            )
              continue;
            const dx = (p[d] as number) - (p[c] as number);
            const dy = (p[d + 1] as number) - (p[c + 1] as number);
            const dz = (p[d + 2] as number) - (p[c + 2] as number);
            const vv = dx * dx + dy * dy + dz * dz;
            const uv = dx * x + dy * y + dz * z;
            const wx = ax - (p[c] as number);
            const wy = ay - (p[c + 1] as number);
            const wz = az - (p[c + 2] as number);
            const uw = x * wx + y * wy + z * wz;
            const vw = dx * wx + dy * wy + dz * wz;
            const det = uu * vv - uv * uv;
            if (det < 1e-13) continue;
            const s = (uv * vw - vv * uw) / det;
            const t = (uu * vw - uv * uw) / det;
            if (s < 0 || s > 1 || t < 0 || t > 1) continue;
            const X = wx + x * s - dx * t;
            const Y = wy + y * s - dy * t;
            const Z = wz + z * s - dz * t;
            const d2 = X * X + Y * Y + Z * Z;
            if (d2 > d0 * d0 || d2 < 1e-14) continue;
            const nx =
              (prev[a] as number) * (1 - s) +
              (prev[b] as number) * s -
              (prev[c] as number) * (1 - t) -
              (prev[d] as number) * t;
            const ny =
              (prev[a + 1] as number) * (1 - s) +
              (prev[b + 1] as number) * s -
              (prev[c + 1] as number) * (1 - t) -
              (prev[d + 1] as number) * t;
            const nz =
              (prev[a + 2] as number) * (1 - s) +
              (prev[b + 2] as number) * s -
              (prev[c + 2] as number) * (1 - t) -
              (prev[d + 2] as number) * t;
            const sign = nx * X + ny * Y + nz * Z < 0 ? -1 : 1;
            if (sign === 1 && d2 >= gap * gap) continue;
            const A = pinned[a / 3] === 1 ? 0 : 1 - s;
            const B = pinned[b / 3] === 1 ? 0 : s;
            const C = pinned[c / 3] === 1 ? 0 : 1 - t;
            const D = pinned[d / 3] === 1 ? 0 : t;
            const m =
              (((sign * gap) / Math.sqrt(d2) - 1) * 0.92) / (A * A + B * B + C * C + D * D + 1e-8);
            p[a] = (p[a] as number) + m * A * X;
            p[a + 1] = (p[a + 1] as number) + m * A * Y;
            p[a + 2] = (p[a + 2] as number) + m * A * Z;
            p[b] = (p[b] as number) + m * B * X;
            p[b + 1] = (p[b + 1] as number) + m * B * Y;
            p[b + 2] = (p[b + 2] as number) + m * B * Z;
            p[c] = (p[c] as number) - m * C * X;
            p[c + 1] = (p[c + 1] as number) - m * C * Y;
            p[c + 2] = (p[c + 2] as number) - m * C * Z;
            p[d] = (p[d] as number) - m * D * X;
            p[d + 1] = (p[d + 1] as number) - m * D * Y;
            p[d + 2] = (p[d + 2] as number) - m * D * Z;
          }
        }
    const bucket = hash(h, k, l);
    model.edgeNext[e] = model.edgeFirst[bucket] as number;
    model.edgeFirst[bucket] = e;
  }
}

/** Scalar oracle for determinism and fixed-substep tests; the runtime solver remains on the GPU. */
export function simulateClothReference(options: IClothReferenceOptions): Float64Array {
  positive("duration", options.duration);
  positive("frameStep", options.frameStep);
  positive("stiffness", options.stiffness);
  nonNegative("damping", options.damping);
  for (const [name, values] of [
    ["gravity", options.gravity],
    ["wind", options.wind],
  ] as const)
    for (const value of values) finite(name, value);
  const bendMode = options.bendMode ?? "spring";
  if (bendMode !== "spring" && bendMode !== "rotating-frame")
    throw new Error('SoftBody3D.bendMode must be "spring" or "rotating-frame".');
  const bendStiffness = options.bendStiffness ?? 0.1;
  if (!Number.isFinite(bendStiffness) || bendStiffness < 0 || bendStiffness > 1)
    throw new Error("SoftBody3D.bendStiffness must be a finite number in [0, 1].");
  if (options.selfCollision !== undefined && typeof options.selfCollision !== "boolean")
    throw new Error("SoftBody3D.selfCollision must be a boolean.");
  const selfCollisionThickness = options.selfCollisionThickness ?? 0.002;
  positive("selfCollisionThickness", selfCollisionThickness);
  const creases = resolveCreaseAngles(options.topology, options.creaseAngles);
  const frames = Math.round(options.duration / options.frameStep);
  const substeps = Math.round(options.frameStep / REFERENCE_STEP);
  if (
    Math.abs(frames * options.frameStep - options.duration) > 1e-9 ||
    Math.abs(substeps * REFERENCE_STEP - options.frameStep) > 1e-9
  )
    throw new Error("SoftBody3D reference duration and frameStep must align to 1/120 s.");
  const positions = new Float64Array(options.topology.positions);
  const velocities = new Float64Array(positions.length);
  const previous = options.selfCollision === true ? new Float64Array(positions.length) : undefined;
  const patches =
    bendMode === "rotating-frame" ? buildRotatingPatches(options.topology) : undefined;
  const scratch = patches ? new Float64Array(positions.length) : undefined;
  const fold = options.selfCollision === true ? buildFoldContactModel(options.topology) : undefined;
  for (let frame = 0; frame < frames; frame += 1)
    for (let substep = 0; substep < substeps; substep += 1) {
      if (previous !== undefined) previous.set(positions);
      referenceStep(positions, velocities, options);
      if (patches !== undefined && scratch !== undefined)
        projectRotatingFrame(positions, patches, options.topology.pinned, bendStiffness, scratch);
      if (creases.length > 0) projectCreases(positions, creases, options.topology.pinned);
      if (fold !== undefined && previous !== undefined)
        projectFoldContact(positions, previous, selfCollisionThickness, fold);
    }
  return positions;
}
