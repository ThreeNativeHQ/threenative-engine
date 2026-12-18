import { type BufferGeometry, Matrix4, Mesh, type SkinnedMesh, Vector3, Vector4 } from "three";
import {
  Fn,
  If,
  Loop,
  atan,
  atomicAdd,
  atomicLoad,
  atomicStore,
  cos,
  cross,
  exp,
  float,
  floor,
  instanceIndex,
  instancedArray,
  ivec3,
  length,
  max,
  min,
  mix,
  sin,
  uint,
  uniform,
  uniformArray,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import type {
  ComputeNode,
  Node,
  NodeMaterial,
  StorageBufferNode,
  UniformArrayNode,
} from "three/webgpu";
import type { IComputeDriven } from "./compute-driven.js";
import { GPUReadback, type IGPUReadbackSample } from "./gpu-readback.js";
import type { IRendererLike } from "./renderer.js";
import {
  type ISkinnedClothState,
  type ISkinnedSoftBody3DOptions,
  type SoftBodyResetCause,
  createSkinnedCloth,
} from "./softbody-skinned.js";
import {
  type IClothCreaseConstraint,
  type IClothReferenceOptions,
  type IClothTopology,
  type IClothTopologyOptions,
  type ISoftBodyCrease,
  type SoftBodyBendMode,
  buildClothTopology,
  buildFramePairs,
  resolveCreaseAngles,
  simulateClothReference,
} from "./softbody-topology.js";
import { windAt } from "./wind-field.js";

export type {
  IClothCreaseConstraint,
  IClothReferenceOptions,
  IClothTopology,
  IClothTopologyOptions,
  ISoftBodyCrease,
  SoftBodyBendMode,
};
export { buildClothTopology, simulateClothReference };

/** Packed collision input supplied by an optional dependency such as `@threenative/physics`. */
export interface ISoftBodyCollision {
  readonly capacity: number;
  writeBoxes(target: Float32Array, worldToLocal: Matrix4): number;
}

export interface ISoftBody3DOptions extends IClothTopologyOptions {
  /** Spring acceleration per metre of stretch. Required; the game owns the cloth response. */
  readonly stiffness: number;
  /** Exponential velocity decay per second. Required; zero disables damping. */
  readonly damping: number;
  /** Local-space acceleration in metres per second squared. */
  readonly gravity: readonly [number, number, number];
  /** Local-space wind acceleration in metres per second squared. */
  readonly wind: readonly [number, number, number];
  /** Existing physics bodies translated by the physics package; omitted when cloth has no world collision. */
  readonly collision?: ISoftBodyCollision;
  /** Framework fixed-step duration. Defaults to the engine convention of 1/60 second. */
  readonly timeStep?: number;
  /** Throttled GPU position readback for gameplay/proof; zero disables it. */
  readonly readbackEveryFrames?: number;
  /** Copies of the GPU state kept in flight for `takeSamples()`; default 1, the gameplay path. */
  readonly readbackInFlight?: number;
  /**
   * Cloth bending model: "spring" (default) keeps the force springs; "rotating-frame" fits a
   * material frame to each vertex patch and matches the rest curvature in that frame, so a pleated
   * cloth hinging through large rotations keeps its folds instead of drifting toward world axes.
   */
  readonly bendMode?: SoftBodyBendMode;
  /** Rotating-frame bend blend per substep, 0..1; default 0.1 (larger values can overshoot on stiff folds). */
  readonly bendStiffness?: number;
  /**
   * Spatial-hash vertex-triangle and edge-edge self-collision between cloth folds, so overlapping
   * pleats never pass through each other. Off by default; needs `selfCollisionThickness` clearance.
   */
  readonly selfCollision?: boolean;
  /** Self-collision clearance in metres; default 0.002. */
  readonly selfCollisionThickness?: number;
  /**
   * Dihedral pleat-crease springs: each edge `a-b` holds the angle between triangles
   * `(a, b, left)` and `(a, b, right)`, measured from the rest cut when `angle` is omitted.
   */
  readonly creaseAngles?: readonly ISoftBodyCrease[];
}

interface IClothBuffers {
  readonly adjacency: StorageBufferNode<"vec2">;
  readonly initial: StorageBufferNode<"vec3">;
  readonly metadata: StorageBufferNode<"uvec2">;
  readonly originalToUnique: StorageBufferNode<"uint">;
  readonly positionsA: StorageBufferNode<"vec3">;
  readonly positionsB: StorageBufferNode<"vec3">;
  readonly velocitiesA: StorageBufferNode<"vec3">;
  readonly velocitiesB: StorageBufferNode<"vec3">;
}

interface IClothCollisionState {
  readonly bounds: UniformArrayNode<"vec4">;
  readonly count: Node<"uint"> & { value: number };
  readonly packed: Float32Array;
  readonly source: ISoftBodyCollision;
  readonly worldToLocal: Matrix4;
}

function finite(name: string, value: number): number {
  if (!Number.isFinite(value)) throw new Error(`SoftBody3D.${name} must be finite.`);
  return value;
}

function positive(name: string, value: number): number {
  finite(name, value);
  if (value <= 0) throw new Error(`SoftBody3D.${name} must be greater than zero.`);
  return value;
}

function nonNegative(name: string, value: number): number {
  finite(name, value);
  if (value < 0) throw new Error(`SoftBody3D.${name} must be non-negative.`);
  return value;
}

function vector(name: string, value: readonly [number, number, number]): Vector3 {
  if (!Array.isArray(value) || value.length !== 3)
    throw new Error(`SoftBody3D.${name} must contain three numbers.`);
  return new Vector3(
    finite(`${name}.x`, value[0]),
    finite(`${name}.y`, value[1]),
    finite(`${name}.z`, value[2]),
  );
}

function nodeMaterial(mesh: Mesh): NodeMaterial {
  if (
    Array.isArray(mesh.material) ||
    (mesh.material as { readonly isNodeMaterial?: boolean }).isNodeMaterial !== true
  )
    throw new Error("SoftBody3D mesh must use one game-owned Three.js node material.");
  return mesh.material.clone() as NodeMaterial;
}

function storageBuffers(topology: IClothTopology): IClothBuffers {
  const zeroVelocities = new Float32Array(topology.positions.length);
  const metadata = new Uint32Array(topology.pinned.length * 2);
  for (let vertex = 0; vertex < topology.pinned.length; vertex += 1) {
    metadata[vertex * 2] = topology.pinned[vertex] ?? 0;
    metadata[vertex * 2 + 1] = topology.neighborCounts[vertex] ?? 0;
  }
  const adjacency = new Float32Array(topology.neighbors.length * 2);
  for (let slot = 0; slot < topology.neighbors.length; slot += 1) {
    adjacency[slot * 2] = topology.neighbors[slot] ?? 0;
    adjacency[slot * 2 + 1] = topology.neighborRestLengths[slot] ?? 0;
  }
  return {
    adjacency: instancedArray(adjacency, "vec2"),
    initial: instancedArray(new Float32Array(topology.positions), "vec3"),
    metadata: instancedArray(metadata, "uvec2"),
    originalToUnique: instancedArray(topology.originalToUnique, "uint"),
    positionsA: instancedArray(new Float32Array(topology.positions), "vec3"),
    positionsB: instancedArray(new Float32Array(topology.positions), "vec3"),
    velocitiesA: instancedArray(zeroVelocities, "vec3"),
    velocitiesB: instancedArray(new Float32Array(zeroVelocities), "vec3"),
  };
}

/** @internal WGSL arrays align vec3 elements to 16 bytes even though the CPU attribute is packed. */
export function compactClothVec3Readback(data: Float32Array, vertices: number): Float32Array {
  if (data.length === vertices * 3) return new Float32Array(data);
  if (data.length !== vertices * 4)
    throw new Error(
      `SoftBody3D position readback expected ${vertices * 3} packed or ${vertices * 4} padded floats, received ${data.length}.`,
    );
  const compact = new Float32Array(vertices * 3);
  for (let vertex = 0; vertex < vertices; vertex += 1)
    compact.set(data.subarray(vertex * 4, vertex * 4 + 3), vertex * 3);
  return compact;
}

interface ICreaseGpu {
  readonly maxSlots: number;
  readonly meta: StorageBufferNode<"uvec2">;
  readonly slots: StorageBufferNode<"uint">;
  readonly ids: StorageBufferNode<"vec4">;
  readonly params: StorageBufferNode<"vec4">;
}

interface ISelfCollisionGpu {
  readonly hashSize: number;
  readonly capacity: number;
  readonly invCell: number;
  readonly gap: number;
  readonly triangleCount: number;
  readonly edgeCount: number;
  readonly triangles: StorageBufferNode<"vec4">;
  readonly edges: StorageBufferNode<"vec4">;
  readonly triCounts: StorageBufferNode<"uint">;
  readonly triItems: StorageBufferNode<"uint">;
  readonly edgeCounts: StorageBufferNode<"uint">;
  readonly edgeItems: StorageBufferNode<"vec4">;
}

interface IBendGpu {
  readonly stiffness: Node<"float">;
  readonly frames: StorageBufferNode<"uvec2">;
}

interface IPleatGpu {
  readonly bend?: IBendGpu;
  readonly creases?: ICreaseGpu;
  readonly selfCollision?: ISelfCollisionGpu;
}

interface IDisposableBuffer {
  readonly value: { dispose(): void };
}

function bendGpuBuffers(
  topology: IClothTopology,
  stiffness: number,
): { readonly gpu: IBendGpu; readonly buffers: IDisposableBuffer[] } {
  const framesNode = instancedArray(buildFramePairs(topology), "uvec2");
  return {
    gpu: { stiffness: uniform(stiffness), frames: framesNode },
    buffers: [framesNode],
  };
}

function creaseGpuBuffers(
  creases: readonly IClothCreaseConstraint[],
  vertexCount: number,
): { readonly gpu: ICreaseGpu; readonly buffers: IDisposableBuffer[] } | undefined {
  if (creases.length === 0) return undefined;
  const counts = new Uint32Array(vertexCount);
  for (const crease of creases) {
    counts[crease.left] = (counts[crease.left] ?? 0) + 1;
    counts[crease.right] = (counts[crease.right] ?? 0) + 1;
  }
  const meta = new Uint32Array(vertexCount * 2);
  let offset = 0;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    meta[vertex * 2] = offset;
    meta[vertex * 2 + 1] = counts[vertex] ?? 0;
    offset += counts[vertex] ?? 0;
  }
  const slots = new Uint32Array(offset);
  const cursor = new Uint32Array(vertexCount);
  const ids = new Float32Array(creases.length * 4);
  const params = new Float32Array(creases.length * 4);
  for (const [index, crease] of creases.entries()) {
    ids.set([crease.left, crease.right, crease.a, crease.b], index * 4);
    params.set([crease.target, crease.stiffness, 0, 0], index * 4);
    for (const vertex of [crease.left, crease.right]) {
      const slot = (meta[vertex * 2] as number) + (cursor[vertex] as number);
      slots[slot] = index;
      cursor[vertex] = (cursor[vertex] as number) + 1;
    }
  }
  const metaNode = instancedArray(meta, "uvec2");
  const slotsNode = instancedArray(slots, "uint");
  const idsNode = instancedArray(ids, "vec4");
  const paramsNode = instancedArray(params, "vec4");
  return {
    gpu: {
      maxSlots: Math.max(1, ...counts),
      meta: metaNode,
      slots: slotsNode,
      ids: idsNode,
      params: paramsNode,
    },
    buffers: [metaNode, slotsNode, idsNode, paramsNode],
  };
}

function selfCollisionGpuBuffers(
  topology: IClothTopology,
  thickness: number,
): { readonly gpu: ISelfCollisionGpu; readonly buffers: IDisposableBuffer[] } {
  const vertexCount = topology.positions.length / 3;
  let hashSize = 1024;
  while (hashSize < vertexCount * 4) hashSize *= 2;
  const capacity = 16;
  const lengths = Array.from(topology.restLengths);
  const pitch = lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, lengths.length);
  const maxEdge = lengths.reduce((maximum, length) => Math.max(maximum, length), pitch);
  if (!(pitch > 1e-9) || !(maxEdge > 1e-9))
    throw new Error("SoftBody3D.selfCollision needs non-degenerate cloth edges.");
  const triangleCount = topology.triangles.length / 3;
  const edgeCount = topology.springs.length / 2;
  const triangles = new Float32Array(Math.max(1, triangleCount) * 4);
  for (let triangle = 0; triangle < triangleCount; triangle += 1)
    triangles.set(
      [
        topology.triangles[triangle * 3] as number,
        topology.triangles[triangle * 3 + 1] as number,
        topology.triangles[triangle * 3 + 2] as number,
        0,
      ],
      triangle * 4,
    );
  const edges = new Float32Array(Math.max(1, edgeCount) * 4);
  for (let edge = 0; edge < edgeCount; edge += 1)
    edges.set(
      [topology.springs[edge * 2] as number, topology.springs[edge * 2 + 1] as number, 0, 0],
      edge * 4,
    );
  const trianglesNode = instancedArray(triangles, "vec4");
  const edgesNode = instancedArray(edges, "vec4");
  const triCounts = instancedArray(new Uint32Array(hashSize), "uint").toAtomic();
  const triItems = instancedArray(new Uint32Array(hashSize * capacity), "uint");
  const edgeCounts = instancedArray(new Uint32Array(hashSize), "uint").toAtomic();
  const edgeItems = instancedArray(new Float32Array(hashSize * capacity * 4), "vec4");
  return {
    gpu: {
      hashSize,
      capacity,
      invCell: 1 / (1.7 * maxEdge),
      gap: Math.min(0.012, 0.43 * pitch) + thickness,
      triangleCount,
      edgeCount,
      triangles: trianglesNode,
      edges: edgesNode,
      triCounts,
      triItems,
      edgeCounts,
      edgeItems,
    },
    buffers: [trianglesNode, edgesNode, triCounts, triItems, edgeCounts, edgeItems],
  };
}

function hashBucket(
  hashSize: number,
  x: Node<"int">,
  y: Node<"int">,
  z: Node<"int">,
): Node<"uint"> {
  return x
    .mul(73856093)
    .bitXor(y.mul(19349663))
    .bitXor(z.mul(83492791))
    .bitAnd(hashSize - 1)
    .toUint();
}

function createGridClearNode(sc: ISelfCollisionGpu): ComputeNode {
  const node = Fn(() => {
    atomicStore(sc.triCounts.element(instanceIndex), uint(0));
    atomicStore(sc.edgeCounts.element(instanceIndex), uint(0));
  })().compute(sc.hashSize);
  node.setName("softbody.self-collision.clear");
  return node;
}

function createGridInsertNode(
  sc: ISelfCollisionGpu,
  source: StorageBufferNode<"vec3">,
  name: string,
): ComputeNode {
  const node = Fn(() => {
    If(instanceIndex.lessThan(uint(sc.triangleCount)), () => {
      const tri = sc.triangles.element(instanceIndex);
      const a = source.element(tri.x.toUint());
      const b = source.element(tri.y.toUint());
      const c = source.element(tri.z.toUint());
      const low = ivec3(floor(min(min(a, b), c).mul(sc.invCell)));
      const high = ivec3(floor(max(max(a, b), c).mul(sc.invCell)));
      Loop(8, ({ i: k }) => {
        const cx = low.x.add(k.bitAnd(1).toInt());
        const cy = low.y.add(k.shiftRight(1).bitAnd(1).toInt());
        const cz = low.z.add(k.shiftRight(2).bitAnd(1).toInt());
        If(
          cx.lessThanEqual(high.x).and(cy.lessThanEqual(high.y)).and(cz.lessThanEqual(high.z)),
          () => {
            const bucket = hashBucket(sc.hashSize, cx, cy, cz);
            const slot = atomicAdd(sc.triCounts.element(bucket), uint(1)).toVar();
            If(slot.lessThan(uint(sc.capacity)), () => {
              sc.triItems.element(bucket.mul(sc.capacity).add(slot)).assign(instanceIndex);
            });
          },
        );
      });
    });
    If(instanceIndex.lessThan(uint(sc.edgeCount)), () => {
      const edge = sc.edges.element(instanceIndex);
      const a = source.element(edge.x.toUint());
      const b = source.element(edge.y.toUint());
      const cell = ivec3(floor(a.add(b).mul(0.5 * sc.invCell)));
      const bucket = hashBucket(sc.hashSize, cell.x, cell.y, cell.z);
      const slot = atomicAdd(sc.edgeCounts.element(bucket), uint(1)).toVar();
      If(slot.lessThan(uint(sc.capacity)), () => {
        sc.edgeItems.element(bucket.mul(sc.capacity).add(slot)).assign(vec4(edge.x, edge.y, 0, 0));
      });
    });
  })().compute(Math.max(1, sc.triangleCount, sc.edgeCount));
  node.setName(name);
  return node;
}

function clothPass(options: {
  readonly name: string;
  readonly vertexCount: number;
  readonly maxNeighbors: number;
  readonly sourcePositions: StorageBufferNode<"vec3">;
  readonly sourceVelocities: StorageBufferNode<"vec3">;
  readonly targetPositions: StorageBufferNode<"vec3">;
  readonly targetVelocities: StorageBufferNode<"vec3">;
  readonly buffers: IClothBuffers;
  readonly forces: UniformArrayNode<"vec4">;
  readonly stiffness: Node<"float">;
  readonly damping: Node<"float">;
  readonly halfStep: Node<"float">;
  readonly collision?: Pick<IClothCollisionState, "bounds" | "count"> & {
    readonly capacity: number;
  };
  readonly pleats?: IPleatGpu;
}): ComputeNode {
  const pass = Fn(() => {
    const position = options.sourcePositions.element(instanceIndex);
    const force = vec3(0).toVar();
    const metadata = options.buffers.metadata.element(instanceIndex);
    const neighborCount = metadata.y;
    Loop({ type: "uint", start: 0, end: options.maxNeighbors }, ({ i }) => {
      If(i.lessThan(neighborCount), () => {
        const slot = instanceIndex.mul(options.maxNeighbors).add(i);
        const adjacency = options.buffers.adjacency.element(slot);
        const neighbor = adjacency.x.toUint();
        const delta = options.sourcePositions.element(neighbor).sub(position);
        const distance = length(delta);
        If(distance.greaterThan(1e-6), () => {
          const stretch = distance.sub(adjacency.y);
          force.addAssign(delta.mul(stretch.div(distance)).mul(options.stiffness));
        });
      });
    });
    const velocity = options.sourceVelocities
      .element(instanceIndex)
      .add(
        force
          .add(options.forces.element(0).xyz)
          .add(options.forces.element(1).xyz)
          .mul(options.halfStep),
      )
      .mul(exp(options.damping.mul(options.halfStep).negate()))
      .toVar();
    const nextPosition = position.add(velocity.mul(options.halfStep)).toVar();
    const pleats = options.pleats;
    if (pleats?.bend !== undefined) {
      const bend = pleats.bend;
      const bendStrength = bend.stiffness;
      const buffers = options.buffers;
      If(metadata.x.lessThan(1).and(neighborCount.greaterThanEqual(2)), () => {
        const pair = bend.frames.element(instanceIndex);
        const neighbor0 = pair.x;
        const neighbor1 = pair.y;
        If(pair.x.notEqual(uint(0xffffffff)), () => {
          const restI = buffers.initial.element(instanceIndex);
          const restE0 = buffers.initial.element(neighbor0).sub(restI);
          const restE1 = buffers.initial.element(neighbor1).sub(restI);
          const restLength = length(restE0);
          const restNormal = cross(restE0, restE1);
          const restNormalLength = length(restNormal);
          If(restLength.greaterThan(1e-9).and(restNormalLength.greaterThan(1e-12)), () => {
            const restX = restE0.div(restLength);
            const restZ = restNormal.div(restNormalLength);
            const restY = cross(restZ, restX);
            const currentE0 = options.sourcePositions.element(neighbor0).sub(position);
            const currentE1 = options.sourcePositions.element(neighbor1).sub(position);
            const currentLength = length(currentE0);
            const currentNormal = cross(currentE0, currentE1);
            const currentNormalLength = length(currentNormal);
            If(currentLength.greaterThan(1e-9).and(currentNormalLength.greaterThan(1e-12)), () => {
              const currentX = currentE0.div(currentLength);
              const currentZ = currentNormal.div(currentNormalLength);
              const currentY = cross(currentZ, currentX);
              const total = vec3(0).toVar();
              const samples = float(0).toVar();
              Loop({ type: "uint", start: 0, end: options.maxNeighbors }, ({ i }) => {
                If(i.lessThan(neighborCount), () => {
                  const neighbor = buffers.adjacency
                    .element(instanceIndex.mul(options.maxNeighbors).add(i))
                    .x.toUint();
                  const restOffset = buffers.initial.element(neighbor).sub(restI);
                  const u = restOffset.dot(restX);
                  const v = restOffset.dot(restY);
                  const w = restOffset.dot(restZ);
                  const predicted = options.sourcePositions
                    .element(neighbor)
                    .sub(currentX.mul(u).add(currentY.mul(v)).add(currentZ.mul(w)));
                  total.addAssign(predicted);
                  samples.addAssign(1);
                });
              });
              If(samples.greaterThan(0), () => {
                // Apply only the bend offset measured from the pre-step patch so rigid
                // translation/free-fall is untouched.
                nextPosition.addAssign(total.div(samples).sub(position).mul(bendStrength));
              });
            });
          });
        });
      });
    }
    if (pleats?.creases !== undefined) {
      const creases = pleats.creases;
      const meta = creases.meta.element(instanceIndex);
      Loop({ type: "uint", start: 0, end: creases.maxSlots }, ({ i }) => {
        If(i.lessThan(meta.y), () => {
          const creaseIndex = creases.slots.element(meta.x.add(i)).toUint();
          const ids = creases.ids.element(creaseIndex);
          const params = creases.params.element(creaseIndex);
          const left = ids.x.toUint();
          const right = ids.y.toUint();
          const a = ids.z.toUint();
          const b = ids.w.toUint();
          const stiffness = params.y;
          const freeLeft = options.buffers.metadata.element(left).x.lessThan(1);
          const freeRight = options.buffers.metadata.element(right).x.lessThan(1);
          const total = freeLeft
            .select(float(1), float(0))
            .add(freeRight.select(float(1), float(0)));
          If(total.greaterThan(0).and(stiffness.greaterThan(0)), () => {
            const pa = options.sourcePositions.element(a);
            const pb = options.sourcePositions.element(b);
            const pl = options.sourcePositions.element(left);
            const pr = options.sourcePositions.element(right);
            const edgeRaw = pb.sub(pa);
            const edgeLength = length(edgeRaw);
            If(edgeLength.greaterThan(1e-12), () => {
              const edge = edgeRaw.div(edgeLength);
              const uVec = pl.sub(pa);
              const vVec = pr.sub(pa);
              const sine = edge.dot(cross(uVec, vVec)).negate();
              const cosine = edge.dot(uVec).mul(edge.dot(vVec)).sub(uVec.dot(vVec));
              If(sine.mul(sine).add(cosine.mul(cosine)).greaterThan(1e-12), () => {
                const angle = atan(sine, cosine);
                const wrapped = atan(sin(params.x.sub(angle)), cos(params.x.sub(angle)));
                const delta = wrapped.mul(stiffness).div(total);
                const uPerp = uVec.sub(edge.mul(uVec.dot(edge)));
                const vPerp = vVec.sub(edge.mul(vVec.dot(edge)));
                If(instanceIndex.equal(left).and(freeLeft), () => {
                  nextPosition.addAssign(cross(uPerp, edge).mul(delta));
                });
                If(instanceIndex.equal(right).and(freeRight), () => {
                  nextPosition.addAssign(cross(edge, vPerp).mul(delta));
                });
              });
            });
          });
        });
      });
    }
    if (pleats?.selfCollision !== undefined) {
      const sc = pleats.selfCollision;
      If(metadata.x.lessThan(1), () => {
        const gap = float(sc.gap);
        const reach = gap.mul(1.5);
        const hashSize = sc.hashSize;
        const capacity = sc.capacity;
        const cell = ivec3(floor(nextPosition.mul(sc.invCell)));
        Loop(27, ({ i: k }) => {
          const ki = k.toInt();
          const dx = ki.mod(3).sub(1);
          const dy = ki.div(3).mod(3).sub(1);
          const dz = ki.div(9).sub(1);
          const bucket = hashBucket(hashSize, cell.x.add(dx), cell.y.add(dy), cell.z.add(dz));
          const count = min(
            float(atomicLoad(sc.triCounts.element(bucket))),
            float(capacity),
          ).toUint();
          Loop({ type: "uint", start: 0, end: count }, ({ i: slot }) => {
            const triIndex = sc.triItems.element(bucket.mul(capacity).add(slot)).toUint();
            const tri = sc.triangles.element(triIndex);
            const ia = tri.x.toUint();
            const ib = tri.y.toUint();
            const ic = tri.z.toUint();
            If(
              ia
                .notEqual(instanceIndex)
                .and(ib.notEqual(instanceIndex))
                .and(ic.notEqual(instanceIndex)),
              () => {
                const aPos = options.sourcePositions.element(ia);
                const ab = options.sourcePositions.element(ib).sub(aPos);
                const ac = options.sourcePositions.element(ic).sub(aPos);
                const normal = cross(ab, ac);
                const doubleArea = length(normal);
                If(doubleArea.greaterThan(1e-10), () => {
                  const n = normal.div(doubleArea);
                  const offset = nextPosition.sub(aPos);
                  const plane = offset.dot(n);
                  If(plane.abs().lessThan(reach), () => {
                    const bb = ab.dot(ab);
                    const cc = ac.dot(ac);
                    const bc = ab.dot(ac);
                    const inverse = float(1).div(doubleArea.mul(doubleArea));
                    const relative = offset.sub(n.mul(plane));
                    const abr = relative.dot(ab);
                    const acr = relative.dot(ac);
                    const v = inverse.mul(abr.mul(cc).sub(acr.mul(bc)));
                    const w = inverse.mul(acr.mul(bb).sub(abr.mul(bc)));
                    const u = float(1).sub(v).sub(w);
                    If(
                      v.greaterThan(-0.06).and(w.greaterThan(-0.06)).and(u.greaterThan(-0.06)),
                      () => {
                        const previousPoint = options.sourcePositions.element(instanceIndex);
                        const side = previousPoint
                          .sub(aPos)
                          .dot(n)
                          .lessThan(0)
                          .select(float(-1), float(1));
                        const signed = plane.mul(side);
                        If(signed.lessThan(gap), () => {
                          const denominator = float(1).add(u.mul(u)).add(v.mul(v)).add(w.mul(w));
                          const amount = side.mul(gap).sub(plane).mul(0.86).div(denominator);
                          nextPosition.addAssign(n.mul(amount));
                        });
                      },
                    );
                  });
                });
              },
            );
          });
        });
        const d0 = gap.mul(1.3);
        Loop({ type: "uint", start: 0, end: options.maxNeighbors }, ({ i: edgeSlot }) => {
          If(edgeSlot.lessThan(neighborCount), () => {
            const neighbor = options.buffers.adjacency
              .element(instanceIndex.mul(options.maxNeighbors).add(edgeSlot))
              .x.toUint();
            const prevP1 = options.sourcePositions.element(instanceIndex);
            const q1 = options.sourcePositions.element(neighbor);
            const d1 = q1.sub(nextPosition);
            const uu = d1.dot(d1);
            const mid = nextPosition.add(q1).mul(0.5);
            const cellMid = ivec3(floor(mid.mul(sc.invCell)));
            Loop(27, ({ i: k }) => {
              const ki = k.toInt();
              const dx = ki.mod(3).sub(1);
              const dy = ki.div(3).mod(3).sub(1);
              const dz = ki.div(9).sub(1);
              const bucket = hashBucket(
                hashSize,
                cellMid.x.add(dx),
                cellMid.y.add(dy),
                cellMid.z.add(dz),
              );
              const count = min(
                float(atomicLoad(sc.edgeCounts.element(bucket))),
                float(capacity),
              ).toUint();
              Loop({ type: "uint", start: 0, end: count }, ({ i: slot }) => {
                const entry = sc.edgeItems.element(bucket.mul(capacity).add(slot));
                const ic = entry.x.toUint();
                const id = entry.y.toUint();
                If(
                  ic
                    .notEqual(instanceIndex)
                    .and(ic.notEqual(neighbor))
                    .and(id.notEqual(instanceIndex))
                    .and(id.notEqual(neighbor)),
                  () => {
                    const p2 = options.sourcePositions.element(ic);
                    const d2 = options.sourcePositions.element(id).sub(p2);
                    const r = nextPosition.sub(p2);
                    const vv = d2.dot(d2);
                    const uv = d2.dot(d1);
                    const uw = d1.dot(r);
                    const vw = d2.dot(r);
                    const det = uu.mul(vv).sub(uv.mul(uv));
                    If(det.abs().greaterThan(1e-13), () => {
                      const s = uv.mul(vw).sub(vv.mul(uw)).div(det);
                      const t = uu.mul(vw).sub(uv.mul(uw)).div(det);
                      If(
                        s
                          .greaterThanEqual(0)
                          .and(s.lessThanEqual(1))
                          .and(t.greaterThanEqual(0))
                          .and(t.lessThanEqual(1)),
                        () => {
                          const separation = r.add(d1.mul(s)).sub(d2.mul(t));
                          const d2sq = separation.dot(separation);
                          If(d2sq.greaterThan(1e-14).and(d2sq.lessThanEqual(d0.mul(d0))), () => {
                            const prevD = options.sourcePositions.element(id);
                            const sideVector = prevP1
                              .mul(float(1).sub(s))
                              .add(q1.mul(s))
                              .sub(p2.mul(float(1).sub(t)))
                              .sub(prevD.mul(t));
                            const sign = sideVector
                              .dot(separation)
                              .lessThan(0)
                              .select(float(-1), float(1));
                            If(sign.lessThan(0).or(d2sq.lessThan(gap.mul(gap))), () => {
                              const freeNeighbor = options.buffers.metadata
                                .element(neighbor)
                                .x.lessThan(1)
                                .select(float(1), float(0));
                              const freeC = options.buffers.metadata
                                .element(ic)
                                .x.lessThan(1)
                                .select(float(1), float(0));
                              const freeD = options.buffers.metadata
                                .element(id)
                                .x.lessThan(1)
                                .select(float(1), float(0));
                              const A = float(1).sub(s);
                              const B = s.mul(freeNeighbor);
                              const C = float(1).sub(t).mul(freeC);
                              const D = t.mul(freeD);
                              const denominator = A.mul(A)
                                .add(B.mul(B))
                                .add(C.mul(C))
                                .add(D.mul(D))
                                .add(1e-8);
                              const correction = sign
                                .mul(gap)
                                .div(d2sq.sqrt())
                                .sub(1)
                                .mul(0.92)
                                .div(denominator);
                              nextPosition.addAssign(separation.mul(correction.mul(A)));
                            });
                          });
                        },
                      );
                    });
                  },
                );
              });
            });
          });
        });
      });
    }
    const collision = options.collision;
    if (collision !== undefined) {
      // Unrolled over the capacity: the owned engine reads a uniform array at a constant index only.
      for (let box = 0; box < collision.capacity; box++) {
        If(collision.count.greaterThan(box), () => {
          const center = collision.bounds.element(box * 2).xyz;
          const halfExtents = collision.bounds.element(box * 2 + 1).xyz;
          const currentRelative = position.sub(center);
          const relative = nextPosition.sub(center);
          const withinX = relative.x.abs().lessThanEqual(halfExtents.x);
          const withinY = relative.y.abs().lessThanEqual(halfExtents.y);
          const withinZ = relative.z.abs().lessThanEqual(halfExtents.z);
          const crossedNegativeX = currentRelative.x
            .lessThanEqual(halfExtents.x.negate())
            .and(relative.x.greaterThanEqual(halfExtents.x.negate()))
            .and(withinY)
            .and(withinZ);
          const crossedPositiveX = currentRelative.x
            .greaterThanEqual(halfExtents.x)
            .and(relative.x.lessThanEqual(halfExtents.x))
            .and(withinY)
            .and(withinZ);
          const crossedNegativeY = currentRelative.y
            .lessThanEqual(halfExtents.y.negate())
            .and(relative.y.greaterThanEqual(halfExtents.y.negate()))
            .and(withinX)
            .and(withinZ);
          const crossedPositiveY = currentRelative.y
            .greaterThanEqual(halfExtents.y)
            .and(relative.y.lessThanEqual(halfExtents.y))
            .and(withinX)
            .and(withinZ);
          const crossedNegativeZ = currentRelative.z
            .lessThanEqual(halfExtents.z.negate())
            .and(relative.z.greaterThanEqual(halfExtents.z.negate()))
            .and(withinX)
            .and(withinY);
          const crossedPositiveZ = currentRelative.z
            .greaterThanEqual(halfExtents.z)
            .and(relative.z.lessThanEqual(halfExtents.z))
            .and(withinX)
            .and(withinY);
          If(crossedNegativeX, () => {
            nextPosition.x.assign(center.x.sub(halfExtents.x));
            velocity.x.assign(0);
          })
            .ElseIf(crossedPositiveX, () => {
              nextPosition.x.assign(center.x.add(halfExtents.x));
              velocity.x.assign(0);
            })
            .ElseIf(crossedNegativeY, () => {
              nextPosition.y.assign(center.y.sub(halfExtents.y));
              velocity.y.assign(0);
            })
            .ElseIf(crossedPositiveY, () => {
              nextPosition.y.assign(center.y.add(halfExtents.y));
              velocity.y.assign(0);
            })
            .ElseIf(crossedNegativeZ, () => {
              nextPosition.z.assign(center.z.sub(halfExtents.z));
              velocity.z.assign(0);
            })
            .ElseIf(crossedPositiveZ, () => {
              nextPosition.z.assign(center.z.add(halfExtents.z));
              velocity.z.assign(0);
            })
            .ElseIf(relative.abs().lessThanEqual(halfExtents).all(), () => {
              const faceDistance = halfExtents.sub(relative.abs());
              If(
                faceDistance.x
                  .lessThanEqual(faceDistance.y)
                  .and(faceDistance.x.lessThanEqual(faceDistance.z)),
                () => {
                  nextPosition.x.assign(
                    center.x.add(halfExtents.x.mul(relative.x.greaterThanEqual(0).select(1, -1))),
                  );
                  velocity.x.assign(0);
                },
              )
                .ElseIf(faceDistance.y.lessThanEqual(faceDistance.z), () => {
                  nextPosition.y.assign(
                    center.y.add(halfExtents.y.mul(relative.y.greaterThanEqual(0).select(1, -1))),
                  );
                  velocity.y.assign(0);
                })
                .Else(() => {
                  nextPosition.z.assign(
                    center.z.add(halfExtents.z.mul(relative.z.greaterThanEqual(0).select(1, -1))),
                  );
                  velocity.z.assign(0);
                });
            });
        });
      }
    }
    If(metadata.x.greaterThan(0), () => {
      options.targetPositions
        .element(instanceIndex)
        .assign(options.buffers.initial.element(instanceIndex));
      options.targetVelocities.element(instanceIndex).assign(vec3(0));
    }).Else(() => {
      options.targetPositions.element(instanceIndex).assign(nextPosition);
      options.targetVelocities.element(instanceIndex).assign(velocity);
    });
  })().compute(options.vertexCount);
  pass.setName(options.name);
  return pass;
}

/**
 * Simulate an ordinary game-authored triangle mesh as cloth on the existing fixed-step GPU lane.
 *
 * The mesh supplies every visible choice. This class welds exporter duplicates, owns spring and
 * position buffers, and replaces only the cloned material's position node. It adds no material,
 * colour, texture, wind, stiffness, damping, or pinning default.
 *
 * Given a `SkinnedMesh`, it is cloth on a character: the vertex mask (1 follows the skin, 0 simulates)
 * pins the cloth to the animated body on the GPU, and the solver runs in world space with Unreal Chaos
 * Cloth's guards: stretch and bend constraints, long-range tethers to the pins, body capsules measured
 * from the character's skin, 75% of the reference bone's motion felt as inertia, and a teleport that
 * carries the cloth with no velocity (`TN_SOFTBODY_RESET`).
 *
 * @situation make a flag, cape, or curtain move as cloth
 * @situation simulate a deforming surface while keeping one edge pinned
 * @situation simulate cloth sails blowing in the wind
 * @situation make cloth sails billow in wind on a ship
 * @constraint the mesh must use one Three.js node material and contain complete triangles
 * @constraint pinned, stiffness, damping, gravity, and wind are required game-owned inputs
 * @constraint Pixel 8 steady upper bound for the shipped 45-vertex pennant with readback every two frames: whole-starter update p95 4.66 ms, render p95 3.56 ms, and GPU timer 0.05 ms across three 300-frame final-rung windows at 552x248 with 4x MSAA; these whole-scene numbers are not isolated solver cost
 * @override timeStep follows the engine 1/60-second convention unless the game overrides it
 * @override readbackEveryFrames enables an explicitly stale CPU position sample; zero disables it
 * @override readbackInFlight keeps up to N copies in flight so a probe sees every step; default 1
 * @override bendMode "spring" (default) or "rotating-frame"; bendStiffness 0.1 per substep; selfCollision false; selfCollisionThickness 0.002 m; creaseAngles rest-cut dihedrals unless angle is given
 * @example const flag = new SoftBody3D(flagMesh, { pinned: topEdge, stiffness: 35, damping: 1.8, gravity: [0, -9.81, 0], wind: [1.5, 0, 0.4] });
 * @situation pleated skirt or accordion folds that keep their pleats while moving
 * @situation multi-layer cloth folds that must not pass through each other
 * @example const pleated = new SoftBody3D(skirt, { pinned: waist, stiffness: 40, damping: 0.6, gravity: [0, -9.81, 0], wind: [0, 0, 0], bendMode: "rotating-frame", selfCollision: true, selfCollisionThickness: 0.001, creaseAngles: pleatCreases });
 * @situation put a cape on a character
 * @situation cape on a character that trails when it runs
 * @situation make a skirt, coat tails or a tabard move on an animated character
 * @situation cloth on a skinned mesh
 * @situation cloth sticks to the body or passes through the legs
 * @situation cloth stretches too much on a running character
 * @constraint a skinned source simulates in world space: add the SoftBody3D to the scene root
 * @constraint a skinned source needs an indexed geometry, at least one vertex with mask 1, and pins weighted to at most 8 bones
 * @override cloth picks the mask (a color channel or one number per vertex); default "color.r", else leaf-bone vertices simulate
 * @override bodyColliders "auto" (default) measures capsules from the skin; pass capsules to replace them or false to turn them off
 * @override velocityScale and angularVelocityScale (Unreal 0.75), teleportDistance (3 m × height / 1.8 m), teleportRotation (π/2), substeps (6)
 * @override extremeDeformationEdgeRatio resets the cloth when an edge stretches past this ratio (off, as in Unreal); needs readbackEveryFrames
 * @override stretchStiffness (1), bendStiffness (0.25), damping (≈0.603 /s, Chaos 0.01 per 60 Hz step), drag and lift (0.035, Chaos per-triangle), fluidDensity (1.225), density (0.35 kg/m²), tetherSlack (0), colliderThickness (0.01 m), friction (0.8), tethers (true), hideSource (true)
 * @example const cape = ctx.add(new SoftBody3D(capeSkinnedMesh, { cloth: "color.r" }));
 */
export class SoftBody3D extends Mesh<BufferGeometry, NodeMaterial> implements IComputeDriven {
  readonly processCadence = "fixed" as const;
  readonly warmupNodes: readonly ComputeNode[];
  readonly stiffness: number;
  readonly damping: number;
  readonly timeStep: number;
  readonly gravity: Vector3;
  readonly wind: Vector3;
  readonly uniqueVertexCount: number;
  readonly springCount: number;
  readonly #buffers: IClothBuffers | undefined;
  readonly #forces: UniformArrayNode<"vec4"> | undefined;
  readonly #collision: IClothCollisionState | undefined;
  readonly #skinned: ISkinnedClothState | undefined;
  readonly #extraBuffers: readonly IDisposableBuffer[];
  readonly #pleatDebug: Record<string, unknown> | undefined;
  readonly #readback: GPUReadback | undefined;
  readonly #ownedMaterial: NodeMaterial;
  #renderer: IRendererLike | undefined;
  #released = false;
  #steps = 0;

  constructor(mesh: Mesh, options: ISoftBody3DOptions);
  constructor(mesh: SkinnedMesh, options?: ISkinnedSoftBody3DOptions);
  constructor(mesh: Mesh, input: ISoftBody3DOptions | ISkinnedSoftBody3DOptions = {}) {
    if ((mesh as SkinnedMesh).isSkinnedMesh === true) {
      const skinnedOptions = input as ISkinnedSoftBody3DOptions;
      const extra = input as {
        readonly bendMode?: SoftBodyBendMode;
        readonly selfCollision?: boolean;
        readonly creaseAngles?: readonly ISoftBodyCrease[];
      };
      if (
        (extra.bendMode !== undefined && extra.bendMode !== "spring") ||
        extra.selfCollision === true ||
        (extra.creaseAngles?.length ?? 0) > 0
      )
        throw new Error(
          'SoftBody3D skinned cloth does not support bendMode "rotating-frame", selfCollision or creaseAngles; use the triangle-mesh SoftBody3D.',
        );
      const material = nodeMaterial(mesh);
      const skinned = createSkinnedCloth(mesh as SkinnedMesh, skinnedOptions);
      material.positionNode = skinned.positions.element(
        skinned.originalToUnique.element(vertexIndex),
      );
      super(mesh.geometry, material);
      this.#ownedMaterial = material;
      this.#buffers = undefined;
      this.#forces = undefined;
      this.#collision = undefined;
      this.#skinned = skinned;
      this.#extraBuffers = [];
      this.#pleatDebug = undefined;
      this.stiffness = skinnedOptions.stretchStiffness ?? 1;
      this.damping = skinnedOptions.damping ?? 0.5;
      this.timeStep = skinnedOptions.timeStep ?? 1 / 60;
      this.gravity = skinned.gravity;
      this.wind = skinned.wind;
      this.uniqueVertexCount = skinned.uniqueVertexCount;
      this.springCount = skinned.springCount;
      this.warmupNodes = skinned.nodes;
      const every = skinnedOptions.readbackEveryFrames ?? 0;
      if (!Number.isInteger(every) || every < 0)
        throw new Error("SoftBody3D.readbackEveryFrames must be a non-negative integer.");
      this.#readback =
        every > 0
          ? new GPUReadback({
              attribute: skinned.positions.value,
              everyFrames: every,
              maxInFlight: skinnedOptions.readbackInFlight ?? 1,
            })
          : undefined;
      if (skinnedOptions.hideSource !== false) mesh.visible = false;
      this.frustumCulled = false;
      this.matrixAutoUpdate = false;
      this.addEventListener("removed", this.#onRemoved);
      return;
    }
    const options = input as ISoftBody3DOptions;
    const topology = buildClothTopology(mesh.geometry, options);
    const gravity = vector("gravity", options.gravity);
    const wind = vector("wind", options.wind);
    const material = nodeMaterial(mesh);
    const buffers = storageBuffers(topology);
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
    const originalCreases = options.creaseAngles;
    let remappedCreases: readonly ISoftBodyCrease[] | undefined;
    if (originalCreases !== undefined) {
      if (!Array.isArray(originalCreases))
        throw new Error("SoftBody3D.creaseAngles must be an array.");
      const originalCount = topology.originalToUnique.length;
      remappedCreases = Array.from(originalCreases, (crease: ISoftBodyCrease, index) => {
        if (crease === null || typeof crease !== "object")
          throw new Error(`SoftBody3D.creaseAngles[${index}] must be an object.`);
        const remap = (id: number): number => {
          if (!Number.isInteger(id) || id < 0 || id >= originalCount)
            throw new Error(
              `SoftBody3D.creaseAngles[${index}] references vertex ${id} outside the cloth.`,
            );
          return topology.originalToUnique[id] as number;
        };
        return {
          left: remap(crease.left),
          right: remap(crease.right),
          a: remap(crease.a),
          b: remap(crease.b),
          ...(crease.angle === undefined ? {} : { angle: crease.angle }),
          ...(crease.stiffness === undefined ? {} : { stiffness: crease.stiffness }),
        };
      });
    }
    const resolvedCreases = resolveCreaseAngles(topology, remappedCreases);
    const vertexCount = topology.positions.length / 3;
    const bendGpu =
      bendMode === "rotating-frame" ? bendGpuBuffers(topology, bendStiffness) : undefined;
    const creaseGpu = creaseGpuBuffers(resolvedCreases, vertexCount);
    const selfGpu =
      options.selfCollision === true
        ? selfCollisionGpuBuffers(topology, selfCollisionThickness)
        : undefined;
    const pleatGpu: IPleatGpu | undefined =
      bendGpu !== undefined || creaseGpu !== undefined || selfGpu !== undefined
        ? {
            ...(bendGpu === undefined ? {} : { bend: bendGpu.gpu }),
            ...(creaseGpu === undefined ? {} : { creases: creaseGpu.gpu }),
            ...(selfGpu === undefined ? {} : { selfCollision: selfGpu.gpu }),
          }
        : undefined;
    const forces: UniformArrayNode<"vec4"> = uniformArray(
      [new Vector4(gravity.x, gravity.y, gravity.z, 0), new Vector4(wind.x, wind.y, wind.z, 0)],
      "vec4",
    );
    const collision = options.collision;
    if (
      collision !== undefined &&
      (!Number.isInteger(collision.capacity) || collision.capacity <= 0)
    )
      throw new Error("SoftBody3D collision capacity must be a positive integer.");
    const collisionState: IClothCollisionState | undefined =
      collision === undefined
        ? undefined
        : {
            bounds: uniformArray(
              Array.from({ length: collision.capacity * 2 }, () => new Vector4()),
              "vec4",
            ),
            count: uniform(0, "uint"),
            packed: new Float32Array(collision.capacity * 8),
            source: collision,
            worldToLocal: new Matrix4(),
          };
    material.positionNode = buffers.positionsA.element(
      buffers.originalToUnique.element(vertexIndex),
    );
    super(mesh.geometry, material);
    this.#ownedMaterial = material;
    this.#skinned = undefined;
    this.#buffers = buffers;
    this.#forces = forces;
    this.#collision = collisionState;
    this.#extraBuffers = [
      ...(bendGpu?.buffers ?? []),
      ...(creaseGpu?.buffers ?? []),
      ...(selfGpu?.buffers ?? []),
    ];
    this.#pleatDebug =
      bendMode !== "spring" || options.selfCollision === true || resolvedCreases.length > 0
        ? {
            bendMode,
            bendStiffness,
            selfCollision: options.selfCollision === true,
            selfCollisionThickness,
            creaseCount: resolvedCreases.length,
          }
        : undefined;
    this.stiffness = positive("stiffness", options.stiffness);
    this.damping = nonNegative("damping", options.damping);
    this.timeStep = positive("timeStep", options.timeStep ?? 1 / 60);
    this.gravity = gravity;
    this.wind = wind;
    const readbackEveryFrames = options.readbackEveryFrames ?? 0;
    if (!Number.isInteger(readbackEveryFrames) || readbackEveryFrames < 0)
      throw new Error("SoftBody3D.readbackEveryFrames must be a non-negative integer.");
    this.uniqueVertexCount = topology.positions.length / 3;
    this.springCount = topology.springs.length / 2;
    const stiffness = uniform(this.stiffness);
    const damping = uniform(this.damping);
    const halfStep = uniform(this.timeStep / 2);
    const common = {
      buffers,
      ...(collisionState === undefined
        ? {}
        : {
            collision: {
              bounds: collisionState.bounds,
              capacity: collisionState.source.capacity,
              count: collisionState.count,
            },
          }),
      damping,
      forces,
      halfStep,
      maxNeighbors: topology.maxNeighbors,
      stiffness,
      vertexCount: this.uniqueVertexCount,
      ...(pleatGpu === undefined ? {} : { pleats: pleatGpu }),
    };
    const passAtoB = clothPass({
      ...common,
      name: "softbody.a-to-b",
      sourcePositions: buffers.positionsA,
      sourceVelocities: buffers.velocitiesA,
      targetPositions: buffers.positionsB,
      targetVelocities: buffers.velocitiesB,
    });
    const passBtoA = clothPass({
      ...common,
      name: "softbody.b-to-a",
      sourcePositions: buffers.positionsB,
      sourceVelocities: buffers.velocitiesB,
      targetPositions: buffers.positionsA,
      targetVelocities: buffers.velocitiesA,
    });
    if (selfGpu === undefined) this.warmupNodes = [passAtoB, passBtoA];
    else {
      const clearA = createGridClearNode(selfGpu.gpu);
      const insertA = createGridInsertNode(
        selfGpu.gpu,
        buffers.positionsA,
        "softbody.self-collision.insert.a",
      );
      const clearB = createGridClearNode(selfGpu.gpu);
      const insertB = createGridInsertNode(
        selfGpu.gpu,
        buffers.positionsB,
        "softbody.self-collision.insert.b",
      );
      this.warmupNodes = [clearA, insertA, passAtoB, clearB, insertB, passBtoA];
    }
    this.#readback =
      readbackEveryFrames > 0
        ? new GPUReadback({
            attribute: buffers.positionsA.value,
            everyFrames: readbackEveryFrames,
            maxInFlight: options.readbackInFlight ?? 1,
          })
        : undefined;
    this.frustumCulled = false;
    this.addEventListener("removed", this.#onRemoved);
  }

  get released(): boolean {
    return this.#released;
  }

  get steps(): number {
    return this.#steps;
  }

  /** Why a skinned cloth last reset ("teleport", "manual" or "extremeDeformation"), if it has. */
  get lastReset(): SoftBodyResetCause | undefined {
    return this.#skinned?.lastReset;
  }

  /** Put a skinned cloth back in its rest pose on the body at the next step. */
  reset(): void {
    if (this.#skinned === undefined)
      throw new Error("SoftBody3D.reset needs a skinned source mesh.");
    this.#skinned.requestReset();
  }

  /** Latest asynchronous GPU positions and their age, when readback was requested. */
  get sample(): IGPUReadbackSample | undefined {
    const sample = this.#readback?.sample;
    if (sample === undefined) return undefined;
    return {
      data: compactClothVec3Readback(sample.data, this.uniqueVertexCount),
      staleFrames: sample.staleFrames,
    };
  }

  /**
   * Every landed GPU position sample since the last call, oldest first, for a probe that must see
   * each step. Empty without `readbackEveryFrames`.
   */
  takeSamples(): IGPUReadbackSample[] {
    const samples = this.#readback?.take();
    if (samples === undefined) return [];
    return Array.from(samples, (sample) => ({
      data: compactClothVec3Readback(sample.data, this.uniqueVertexCount),
      staleFrames: sample.staleFrames,
    }));
  }

  debug(): Record<string, unknown> {
    return {
      released: this.#released,
      softBodySteps: this.#steps,
      springCount: this.springCount,
      uniqueVertexCount: this.uniqueVertexCount,
      ...(this.#pleatDebug ?? {}),
      ...(this.#skinned === undefined
        ? {}
        : {
            skinned: true,
            maskSource: this.#skinned.maskSource,
            bodyCapsules: this.#skinned.capsules.length,
            substeps: this.#skinned.substeps,
            singleDispatch: this.#skinned.singleDispatch,
            fictitiousAngularVelocity: this.#skinned.spin.toArray(),
            teleportDistance: this.#skinned.teleportDistance,
            lastReset: this.#skinned.lastReset,
            resets: this.#skinned.resets,
          }),
      readbackPending: this.#readback?.pending,
      readbackStats: this.#readback?.stats,
      sampleStaleFrames: this.#readback?.staleFrames,
    };
  }

  attachRenderer(renderer: IRendererLike): void {
    if (this.#released) throw new Error("SoftBody3D cannot be attached after release.");
    if (renderer.kind !== "webgpu") throw new Error("SoftBody3D requires the WebGPU renderer.");
    this.#renderer = renderer;
  }

  process(renderer = this.#renderer): void {
    if (this.#released) return;
    if (renderer === undefined) throw new Error("SoftBody3D is not attached to a renderer.");
    const skinned = this.#skinned;
    if (skinned !== undefined) {
      if (this.parent !== null && (this.parent as { isScene?: boolean }).isScene !== true)
        throw new Error(
          "SoftBody3D on a skinned mesh simulates in world space; add it to the scene root.",
        );
      if (skinned.windFromScene) windAt(this.parent, skinned.wind);
      skinned.step((nodes) => renderer.compute(nodes), this.#readback?.data);
      this.#steps += 1;
      this.#readback?.request(renderer);
      return;
    }
    const forces = this.#forces as UniformArrayNode<"vec4">;
    (forces.array[0] as Vector4).set(this.gravity.x, this.gravity.y, this.gravity.z, 0);
    (forces.array[1] as Vector4).set(this.wind.x, this.wind.y, this.wind.z, 0);
    const collision = this.#collision;
    if (collision !== undefined) {
      this.updateWorldMatrix(true, false);
      collision.worldToLocal.copy(this.matrixWorld).invert();
      const count = collision.source.writeBoxes(collision.packed, collision.worldToLocal);
      if (!Number.isInteger(count) || count < 0 || count > collision.source.capacity)
        throw new Error(
          `SoftBody3D collision source returned ${count}; expected 0..${collision.source.capacity}.`,
        );
      collision.count.value = count;
      for (let index = 0; index < collision.source.capacity * 2; index += 1) {
        const offset = index * 4;
        (collision.bounds.array[index] as Vector4).set(
          collision.packed[offset] as number,
          collision.packed[offset + 1] as number,
          collision.packed[offset + 2] as number,
          collision.packed[offset + 3] as number,
        );
      }
    }
    for (const node of this.warmupNodes) renderer.compute(node);
    this.#steps += 1;
    this.#readback?.request(renderer);
  }

  detach(): void {
    if (this.#released) return;
    this.removeEventListener("removed", this.#onRemoved);
    this.#renderer = undefined;
    for (const node of new Set(this.warmupNodes)) node.dispose();
    for (const buffer of [...Object.values(this.#buffers ?? {}), ...this.#extraBuffers])
      buffer.value.dispose();
    this.#readback?.dispose();
    this.#ownedMaterial.dispose();
    this.#released = true;
  }

  #onRemoved = (): void => this.detach();
}
