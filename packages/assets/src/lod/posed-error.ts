// PRD-486 — how far a skinned primitive's levels move away from LOD0 once the rig moves them.
//
// The simplifier sees the bind pose only. A level draws a subset of LOD0's vertices, so each LOD0
// vertex is paired once, in the bind pose, with its nearest point on the level's surface. In every
// sampled pose both sides are skinned and the distance between them is measured. The real distance
// to the posed surface is never larger, so the maximum over the poses bounds the level's error.

import type {
  AnimationSampler,
  Document,
  Node as GltfNode,
  Mesh,
  Primitive,
  Skin,
} from "@gltf-transform/core";
import {
  BufferAttribute,
  BufferGeometry,
  type Interpolant,
  Matrix4,
  Quaternion,
  QuaternionKeyframeTrack,
  Triangle,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import { MeshBVH } from "three-mesh-bvh";

/** Poses read from each clip, spread evenly from its first key to its last. */
const POSES_PER_CLIP = 8;

type Path = "rotation" | "scale" | "translation";

interface IClip {
  readonly end: number;
  readonly start: number;
  readonly tracks: ReadonlyMap<GltfNode, Partial<Record<Path, Interpolant>>>;
}

/** Each LOD0 vertex's nearest point on a level: three vertices and their barycentric weights. */
interface ISurfacePairs {
  readonly corners: Uint32Array;
  readonly weights: Float32Array;
}

function interpolantOf(sampler: AnimationSampler, path: Path): Interpolant | undefined {
  const input = sampler.getInput();
  const output = sampler.getOutput();
  if (input === null || output === null || input.getCount() === 0) return undefined;
  const times = Array.from({ length: input.getCount() }, (_, key) => input.getScalar(key));
  // ponytail: a cubic spline is read through its keys with linear interpolation, not its tangents.
  const [stride, first] = sampler.getInterpolation() === "CUBICSPLINE" ? [3, 1] : [1, 0];
  const values = times.flatMap((_, key) =>
    output.getElement(key * stride + first, [0, 0, 0, 0]).slice(0, output.getElementSize()),
  );
  const Track = path === "rotation" ? QuaternionKeyframeTrack : VectorKeyframeTrack;
  return new Track(path, times, values).InterpolantFactoryMethodLinear(
    new Float32Array(output.getElementSize()),
  );
}

function clipsOf(document: Document): IClip[] {
  return document
    .getRoot()
    .listAnimations()
    .map((animation) => {
      const tracks = new Map<GltfNode, Partial<Record<Path, Interpolant>>>();
      let start = Number.POSITIVE_INFINITY;
      let end = 0;
      for (const channel of animation.listChannels()) {
        const node = channel.getTargetNode();
        const sampler = channel.getSampler();
        const path = channel.getTargetPath();
        if (node === null || sampler === null || path === null || path === "weights") continue;
        const interpolant = interpolantOf(sampler, path);
        if (interpolant === undefined) continue;
        tracks.set(node, { ...tracks.get(node), [path]: interpolant });
        const input = sampler.getInput();
        start = Math.min(start, input?.getScalar(0) ?? 0);
        end = Math.max(end, input?.getScalar(input.getCount() - 1) ?? 0);
      }
      return { end, start: Math.min(start, end), tracks };
    })
    .filter((clip) => clip.tracks.size > 0);
}

/** A node's world matrix with `clip` applied at `time`; no clip is the file's own pose. */
function worldAt(
  node: GltfNode,
  clip: IClip | undefined,
  time: number,
  cache: Map<GltfNode, Matrix4>,
): Matrix4 {
  const known = cache.get(node);
  if (known !== undefined) return known;
  const tracks = clip?.tracks.get(node);
  const local = new Matrix4().compose(
    new Vector3().fromArray(tracks?.translation?.evaluate(time) ?? node.getTranslation()),
    new Quaternion().fromArray(tracks?.rotation?.evaluate(time) ?? node.getRotation()).normalize(),
    new Vector3().fromArray(tracks?.scale?.evaluate(time) ?? node.getScale()),
  );
  const parent = node.getParentNode();
  if (parent !== null) local.premultiply(worldAt(parent, clip, time, cache));
  cache.set(node, local);
  return local;
}

/** The nearest point of `level`'s surface to every vertex LOD0 draws, in the bind pose. */
function pairWithSurface(positions: Float32Array, level: Uint32Array): ISurfacePairs {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(level.slice(), 1));
  // The tree sorts the index it is given, so the faces it names are read back from the geometry.
  const tree = new MeshBVH(geometry);
  const index = (geometry.index as BufferAttribute).array;
  const vertices = positions.length / 3;
  const corners = new Uint32Array(vertices * 3);
  const weights = new Float32Array(vertices * 3);
  const point = new Vector3();
  const corner = [new Vector3(), new Vector3(), new Vector3()] as const;
  const barycentric = new Vector3();
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    point.fromArray(positions, vertex * 3);
    const hit = tree.closestPointToPoint(point);
    if (hit === null) throw new Error("TN_LOD_POSED_ERROR: a level has no surface to measure.");
    for (let slot = 0; slot < 3; slot += 1) {
      const at = index[hit.faceIndex * 3 + slot] as number;
      corners[vertex * 3 + slot] = at;
      corner[slot as 0 | 1 | 2].fromArray(positions, at * 3);
    }
    // A degenerate face has no barycentric frame; its first corner still lies on the surface.
    const found = Triangle.getBarycoord(hit.point, ...corner, barycentric);
    (found ?? barycentric.set(1, 0, 0)).toArray(weights, vertex * 3);
  }
  return { corners, weights };
}

/** Reusable skinning of one primitive: writes every vertex's world position for a set of joints. */
function skinner(
  primitive: Primitive,
  positions: Float32Array,
): (joints: readonly Matrix4[], out: Float32Array) => void {
  const joints = primitive.getAttribute("JOINTS_0");
  const weights = primitive.getAttribute("WEIGHTS_0");
  if (joints === null || weights === null)
    throw new Error("TN_LOD_POSED_ERROR: a skinned primitive needs JOINTS_0 and WEIGHTS_0.");
  const vertices = positions.length / 3;
  const slots = new Uint16Array(vertices * 4);
  const shares = new Float32Array(vertices * 4);
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    slots.set(joints.getElement(vertex, [0, 0, 0, 0]), vertex * 4);
    shares.set(weights.getElement(vertex, [0, 0, 0, 0]), vertex * 4);
  }
  return (matrices, out) => {
    out.fill(0);
    for (let influence = 0; influence < slots.length; influence += 1) {
      const share = shares[influence] as number;
      if (share === 0) continue;
      const m = matrices[slots[influence] as number]?.elements;
      if (m === undefined)
        throw new Error("TN_LOD_POSED_ERROR: JOINTS_0 names a joint outside its skin.");
      const at = Math.floor(influence / 4) * 3;
      const x = positions[at] as number;
      const y = positions[at + 1] as number;
      const z = positions[at + 2] as number;
      for (let axis = 0; axis < 3; axis += 1)
        out[at + axis] =
          (out[at + axis] as number) +
          share *
            ((m[axis] as number) * x +
              (m[axis + 4] as number) * y +
              (m[axis + 8] as number) * z +
              (m[axis + 12] as number));
    }
  };
}

/** The largest distance between a posed vertex LOD0 draws and the point it is paired with. */
function deviation(
  posed: Float32Array,
  drawn: Uint8Array,
  { corners, weights }: ISurfacePairs,
): number {
  let worst = 0;
  for (let vertex = 0; vertex < drawn.length; vertex += 1) {
    if (drawn[vertex] === 0) continue;
    let squared = 0;
    for (let axis = 0; axis < 3; axis += 1) {
      let gap = posed[vertex * 3 + axis] as number;
      for (let slot = 0; slot < 3; slot += 1) {
        const corner = corners[vertex * 3 + slot] as number;
        gap -= (posed[corner * 3 + axis] as number) * (weights[vertex * 3 + slot] as number);
      }
      squared += gap * gap;
    }
    worst = Math.max(worst, squared);
  }
  return Math.sqrt(worst);
}

/**
 * The absolute error of each of `levels` over the file's own pose and {@link POSES_PER_CLIP} poses
 * of every clip. The unit is the skinned mesh node's own, so the node's world scale turns it into
 * metres at run time, exactly as it does for a rigid mesh. Quantized rigs keep their metric scale in
 * the inverse bind matrices, which is why the distance is measured after skinning.
 */
export function posedLevelErrors(
  document: Document,
  mesh: Mesh,
  primitive: Primitive,
  positions: Float32Array,
  lod0: Uint32Array,
  levels: readonly Uint32Array[],
): number[] {
  const pairs = levels.map((level) => pairWithSurface(positions, level));
  const drawn = new Uint8Array(positions.length / 3);
  for (const vertex of lod0) drawn[vertex] = 1;
  const skin = skinner(primitive, positions);
  const posed = new Float32Array(positions.length);
  const errors = levels.map(() => 0);
  const owners = document
    .getRoot()
    .listNodes()
    .filter((node) => node.getMesh() === mesh && node.getSkin() !== null);
  const poses: { clip?: IClip; time: number }[] = [{ time: 0 }];
  for (const clip of clipsOf(document))
    for (let pose = 0; pose < POSES_PER_CLIP; pose += 1)
      poses.push({
        clip,
        time: clip.start + ((clip.end - clip.start) * pose) / (POSES_PER_CLIP - 1),
      });
  for (const owner of owners) {
    const rig = owner.getSkin() as Skin;
    const inverses = rig.getInverseBindMatrices();
    const binds = rig
      .listJoints()
      .map((_, joint) =>
        inverses === null
          ? new Matrix4()
          : new Matrix4().fromArray(inverses.getElement(joint, new Array<number>(16).fill(0))),
      );
    const scale = Math.max(
      new Matrix4().fromArray(owner.getWorldMatrix()).getMaxScaleOnAxis(),
      Number.EPSILON,
    );
    for (const { clip, time } of poses) {
      const cache = new Map<GltfNode, Matrix4>();
      const matrices = rig.listJoints().map((joint, at) =>
        worldAt(joint, clip, time, cache)
          .clone()
          .multiply(binds[at] as Matrix4),
      );
      skin(matrices, posed);
      for (const [level, pair] of pairs.entries())
        errors[level] = Math.max(errors[level] as number, deviation(posed, drawn, pair) / scale);
    }
  }
  return errors;
}
