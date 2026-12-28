import { gzipSync } from "node:zlib";
import type {
  Accessor,
  Animation,
  AnimationChannel,
  Document,
  GLTF,
  Node,
} from "@gltf-transform/core";
import { PropertyType, getBounds } from "@gltf-transform/core";
import { createGltfReader, readGltfDocument } from "../gltf-io.js";
import { dropChannel } from "../passes/prune-rest-tracks.js";
import { type IRawClip, POSE_STRIDE, type TAclCodec, aclCodec } from "./acl-codec.js";
import {
  type IRigsDef,
  type PackedAnimation,
  TNAnimationAcl,
  TN_ANIMATION_ACL,
  packedAnimationOf,
} from "./extension.js";

/**
 * Packs a model's transform clips with ACL (PRD-1048).
 *
 * Timing is gameplay, so a channel is packed only when each of its keys sits on one common frame rate:
 * the grid then holds every authored key, and the mixer interpolates between two of them as it always
 * did. A clip whose decoded pose leaves the error bound stays as it was.
 */

/** Moves when the packed bytes would change, so a warm cook cache does not serve older ones. */
export const ANIMATION_ACL_VERSION = 1;

/** Frame rates a clip is tried at, slowest first. */
const RATES = [24, 25, 30, 48, 50, 60, 120];
/** Measured poses to a grid frame: the key, and three between it and the next. */
const PHASES = 4;
/** The error ACL aims for: a twenty-thousandth of the model, and 0.1 mm at most. */
const PRECISION = { fraction: 1 / 20_000, max: 1e-4 };
/** What a clip may reach, hierarchy included, before it stays ordinary: a multiple of that aim. */
const ERROR_LIMIT = 5;
/** The nearest an error is measured from a joint, for what a game may hang on it. */
const REACH = { fraction: 0.1, max: 0.2 };
/** Keys a grid may have for each one the clip has: past this, sparse keys are the smaller form. */
const MAX_GROWTH = 16;

const PATHS = {
  rotation: { offset: 0, size: 4 },
  scale: { offset: 7, size: 3 },
  translation: { offset: 4, size: 3 },
} as const;
type TPath = keyof typeof PATHS;
const CHANNEL_BIT: Record<TPath, number> = { rotation: 1, scale: 4, translation: 2 };

export interface IAnimationAclSummary {
  readonly clips: number;
  readonly packed: number;
  /** The farthest any measured point moved, in metres. */
  readonly maxError: number;
}

/** One channel's keys as plain numbers. */
interface ITrack {
  readonly channel: AnimationChannel;
  readonly node: Node;
  readonly path: TPath;
  readonly times: ArrayLike<number>;
  readonly values: Float64Array;
}

interface IRig {
  readonly nodes: readonly Node[];
  readonly index: ReadonlyMap<Node, number>;
  readonly parents: Int32Array;
  readonly shells: Float32Array;
  readonly precisions: Float32Array;
  readonly rest: Float32Array;
  /** Each root's scale to the world, so an error reads in metres. */
  readonly scales: Float32Array;
}

function valuesOf(accessor: Accessor): Float64Array {
  const size = accessor.getElementSize();
  const out = new Float64Array(accessor.getCount() * size);
  const element = new Array<number>(size).fill(0);
  for (let key = 0; key < accessor.getCount(); key += 1)
    out.set(accessor.getElement(key, element), key * size);
  return out;
}

const unit = (values: Float64Array, at: number): boolean =>
  Math.abs(
    Math.hypot(values[at] ?? 0, values[at + 1] ?? 0, values[at + 2] ?? 0, values[at + 3] ?? 0) - 1,
  ) < 1e-3;

/** The channel as a track this pass can pack, or undefined for one that stays ordinary. */
function trackOf(channel: AnimationChannel): ITrack | undefined {
  const node = channel.getTargetNode();
  const path = channel.getTargetPath();
  const sampler = channel.getSampler();
  const input = sampler?.getInput();
  const output = sampler?.getOutput();
  if (node === null || path === null || !(path in PATHS) || !input || !output) return undefined;
  if (sampler?.getInterpolation() !== "LINEAR" || output.getCount() !== input.getCount())
    return undefined;
  const times = input.getArray();
  const values = valuesOf(output);
  if (times === null || times.length === 0 || !values.every(Number.isFinite)) return undefined;
  for (let key = 0; key < times.length; key += 1) {
    const time = times[key] ?? Number.NaN;
    if (!(time >= 0) || (key > 0 && time <= (times[key - 1] ?? 0))) return undefined;
    if (path === "rotation" && !unit(values, key * 4)) return undefined;
  }
  return { channel, node, path: path as TPath, times, values };
}

/** A key's time as the engine reads it back. */
const gridTime = (key: number, rate: number): number => Math.fround(key / rate);

/** True when each key is a frame at `rate`, to the round-off of a float32 clock. */
function onGrid(times: ArrayLike<number>, rate: number): boolean {
  for (let key = 0; key < times.length; key += 1) {
    const time = times[key] ?? 0;
    if (Math.abs(gridTime(Math.round(time * rate), rate) - time) > 1e-6 * Math.max(1, time))
      return false;
  }
  return true;
}

/** three's linear and spherical interpolation at `time`, clamped outside the keys, into `out`. */
function sampleTrack(track: ITrack, time: number, out: Float32Array | Float64Array, at: number) {
  const { times, values, path } = track;
  const { size } = PATHS[path];
  let low = 0;
  let high = times.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((times[middle] ?? 0) <= time) low = middle;
    else high = middle - 1;
  }
  const next = Math.min(low + 1, times.length - 1);
  const span = (times[next] ?? 0) - (times[low] ?? 0);
  const ratio = span > 0 ? Math.max(0, Math.min(1, (time - (times[low] ?? 0)) / span)) : 0;
  let from = 1 - ratio;
  let to = ratio;
  if (size === 4) {
    let dot = 0;
    for (let c = 0; c < 4; c += 1) dot += (values[low * 4 + c] ?? 0) * (values[next * 4 + c] ?? 0);
    const sign = dot < 0 ? -1 : 1;
    const angle = Math.acos(Math.min(1, dot * sign));
    if (angle > 1e-4) {
      from = Math.sin(from * angle) / Math.sin(angle);
      to = Math.sin(to * angle) / Math.sin(angle);
    }
    to *= sign;
  }
  for (let c = 0; c < size; c += 1)
    out[at + c] = (values[low * size + c] ?? 0) * from + (values[next * size + c] ?? 0) * to;
}

const restOf = (node: Node): number[] => [
  ...node.getRotation(),
  ...node.getTranslation(),
  ...node.getScale(),
];

const worldScale = (node: Node | null): number =>
  node === null ? 1 : Math.max(...node.getWorldScale().map(Math.abs), 1e-9);

/** The nodes `animated` names and those between them, each parent before its children. */
function rigNodes(document: Document, animated: ReadonlySet<Node>): Node[] {
  const kept = new Set(animated);
  for (const node of animated) {
    const between: Node[] = [];
    for (let up = node.getParentNode(); up !== null; up = up.getParentNode()) {
      if (animated.has(up)) {
        for (const each of between) kept.add(each);
        break;
      }
      between.push(up);
    }
  }
  const ordered: Node[] = [];
  const visit = (node: Node): void => {
    if (kept.has(node)) ordered.push(node);
    node.listChildren().forEach(visit);
  };
  for (const node of document.getRoot().listNodes()) if (node.getParentNode() === null) visit(node);
  return ordered;
}

/** `m * (x, y, z, 1)` for a column-major matrix, as a distance from the origin. */
function reach(m: ArrayLike<number>, x: number, y: number, z: number): number {
  const row = (r: number): number =>
    (m[r] ?? 0) * x + (m[4 + r] ?? 0) * y + (m[8 + r] ?? 0) * z + (m[12 + r] ?? 0);
  return Math.hypot(row(0), row(1), row(2));
}

/** The farthest skinned vertex from each joint, in the joint's own space. */
function skinReach(document: Document, grow: (node: Node, distance: number) => void): void {
  for (const node of document.getRoot().listNodes()) {
    const skin = node.getSkin();
    if (skin === null) continue;
    const joints = skin.listJoints();
    const inverse = skin.getInverseBindMatrices();
    const matrices = joints.map((_, j) =>
      inverse === null
        ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        : inverse.getElement(j, new Array<number>(16).fill(0)),
    );
    const far = new Float64Array(joints.length);
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const position = primitive.getAttribute("POSITION");
      if (position === null) continue;
      const points = valuesOf(position);
      for (let set = 0; ; set += 1) {
        const index = primitive.getAttribute(`JOINTS_${String(set)}`)?.getArray();
        const weight = primitive.getAttribute(`WEIGHTS_${String(set)}`)?.getArray();
        if (!index || !weight) break;
        for (let slot = 0; slot < index.length; slot += 1) {
          const matrix = matrices[index[slot] ?? 0];
          if (matrix === undefined || (weight[slot] ?? 0) <= 0) continue;
          const v = (slot >> 2) * 3;
          const distance = reach(matrix, points[v] ?? 0, points[v + 1] ?? 0, points[v + 2] ?? 0);
          far[index[slot] ?? 0] = Math.max(far[index[slot] ?? 0] ?? 0, distance);
        }
      }
    }
    for (const [j, joint] of joints.entries()) grow(joint, far[j] ?? 0);
  }
}

function buildRig(document: Document, animated: ReadonlySet<Node>): IRig {
  const nodes = rigNodes(document, animated);
  const index = new Map(nodes.map((node, at) => [node, at]));
  const owner = (node: Node | null): number => {
    for (let up = node; up !== null; up = up.getParentNode()) {
      const at = index.get(up);
      if (at !== undefined) return at;
    }
    return -1;
  };
  const scales = new Float32Array(nodes.length);
  const parents = Int32Array.from(nodes, (node) => owner(node.getParentNode()));
  for (const [at, node] of nodes.entries()) {
    const parent = parents[at] ?? -1;
    scales[at] = parent < 0 ? worldScale(node.getParentNode()) : (scales[parent] ?? 1);
  }
  const size = modelSize(document, nodes);
  const world = nodes.map(worldScale);
  const shells = Float32Array.from(
    world,
    (scale) => Math.min(size * REACH.fraction, REACH.max) / scale,
  );
  const grow = (at: number, distance: number): void => {
    if (at >= 0 && Number.isFinite(distance)) shells[at] = Math.max(shells[at] ?? 0, distance);
  };
  skinReach(document, (joint, distance) => {
    // A joint no clip drives moves with the rig node above it.
    const at = owner(joint);
    if (index.has(joint)) grow(at, distance);
    else if (at >= 0)
      grow(at, (distance * worldScale(joint) + apart(joint, nodes[at])) / (world[at] ?? 1));
  });
  for (const node of document.getRoot().listNodes()) {
    if (node.getMesh() === null || node.getSkin() !== null) continue;
    const at = owner(node);
    const pivot = nodes[at]?.getWorldTranslation();
    if (pivot === undefined) continue;
    const { min, max } = getBounds(node);
    const far = [0, 1, 2].map((axis) =>
      Math.max(
        Math.abs((min[axis] ?? 0) - (pivot[axis] ?? 0)),
        Math.abs((max[axis] ?? 0) - (pivot[axis] ?? 0)),
      ),
    );
    grow(at, Math.hypot(...far) / (world[at] ?? 1));
  }
  const aim = Math.min(size * PRECISION.fraction, PRECISION.max);
  return {
    index,
    nodes,
    parents,
    precisions: scales.map((scale) => aim / scale),
    rest: Float32Array.from(nodes.flatMap(restOf)),
    scales,
    shells,
  };
}

const apart = (a: Node, b: Node | undefined): number => {
  const from = a.getWorldTranslation();
  const to = b?.getWorldTranslation() ?? from;
  return Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
};

/** The model's largest side in metres: its meshes, or its rig when the file is clips alone. */
function modelSize(document: Document, nodes: readonly Node[]): number {
  const low = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const high = low.map((value) => -value);
  const include = (min: readonly number[], max: readonly number[]): void => {
    for (let axis = 0; axis < 3; axis += 1) {
      low[axis] = Math.min(low[axis] ?? 0, min[axis] ?? 0);
      high[axis] = Math.max(high[axis] ?? 0, max[axis] ?? 0);
    }
  };
  for (const scene of document.getRoot().listScenes()) {
    const { min, max } = getBounds(scene);
    if (min.every(Number.isFinite) && max.every(Number.isFinite)) include(min, max);
  }
  for (const node of nodes) {
    const at = node.getWorldTranslation();
    include(at, at);
  }
  const size = Math.max(...high.map((value, axis) => value - (low[axis] ?? 0)));
  return size > 0 && Number.isFinite(size) ? size : 1;
}

/** `parent * local` for two poses of ten numbers, as the engine composes rotation, scale and offset. */
function compose(
  parent: Float64Array,
  p: number,
  local: ArrayLike<number>,
  l: number,
  out: number,
) {
  const q = (i: number): number => parent[p + i] ?? 0;
  const v = (i: number): number => local[l + i] ?? 0;
  const [x, y, z] = rotate(parent, p, v(4) * q(7), v(5) * q(8), v(6) * q(9));
  const rotation = [
    q(3) * v(0) + q(0) * v(3) + q(1) * v(2) - q(2) * v(1),
    q(3) * v(1) - q(0) * v(2) + q(1) * v(3) + q(2) * v(0),
    q(3) * v(2) + q(0) * v(1) - q(1) * v(0) + q(2) * v(3),
    q(3) * v(3) - q(0) * v(0) - q(1) * v(1) - q(2) * v(2),
  ];
  parent.set([...rotation, x + q(4), y + q(5), z + q(6)], out);
  for (let c = 7; c < 10; c += 1) parent[out + c] = q(c) * v(c);
}

function rotate(
  pose: ArrayLike<number>,
  at: number,
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  const [a = 0, b = 0, c = 0, w = 1] = [pose[at], pose[at + 1], pose[at + 2], pose[at + 3]];
  const tx = 2 * (b * z - c * y);
  const ty = 2 * (c * x - a * z);
  const tz = 2 * (a * y - b * x);
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx];
}

const IDENTITY_POSE = [0, 0, 0, 1, 0, 0, 0, 1, 1, 1];

/** Both poses down the hierarchy, and the farthest a point at each node's reach moved, in metres. */
class PoseError {
  readonly #a: Float64Array;
  readonly #b: Float64Array;

  constructor(readonly rig: IRig) {
    // One pose past the last node is the identity, the parent of each root.
    this.#a = new Float64Array((rig.nodes.length + 1) * POSE_STRIDE);
    this.#a.set(IDENTITY_POSE, rig.nodes.length * POSE_STRIDE);
    this.#b = this.#a.slice();
  }

  measure(expected: ArrayLike<number>, actual: ArrayLike<number>): number {
    const { nodes, parents, scales, shells } = this.rig;
    let worst = 0;
    for (let node = 0; node < nodes.length; node += 1) {
      const parent = parents[node] ?? -1;
      const above = (parent < 0 ? nodes.length : parent) * POSE_STRIDE;
      const at = node * POSE_STRIDE;
      compose(this.#a, above, expected, at, at);
      compose(this.#b, above, actual, at, at);
      const shell = shells[node] ?? 0;
      for (let axis = 0; axis < 3; axis += 1) {
        const a = this.#point(this.#a, at, axis, shell);
        const b = this.#point(this.#b, at, axis, shell);
        const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * (scales[node] ?? 1);
        // NaN fails too: it is not at or under any limit.
        worst = distance <= worst ? worst : distance;
      }
    }
    return worst;
  }

  #point(pose: Float64Array, at: number, axis: number, shell: number): [number, number, number] {
    const offset = [0, 0, 0];
    offset[axis] = shell * (pose[at + 7 + axis] ?? 1);
    const [x, y, z] = rotate(pose, at, offset[0] ?? 0, offset[1] ?? 0, offset[2] ?? 0);
    return [x + (pose[at + 4] ?? 0), y + (pose[at + 5] ?? 0), z + (pose[at + 6] ?? 0)];
  }
}

interface ICandidate {
  readonly animation: Animation;
  readonly tracks: readonly ITrack[];
  readonly rate: number;
  readonly keys: number;
}

/** The clip's channels that share the slowest rate they all fit, or undefined when none do. */
function candidateOf(animation: Animation): ICandidate | undefined {
  if (packedAnimationOf(animation) !== null) return undefined;
  const all = animation.listChannels().flatMap((channel) => trackOf(channel) ?? []);
  // Two channels on one property take turns in the mixer; the packed form has one slot for them.
  const seen = new Map<Node, number>();
  for (const { node, path } of all) {
    const bits = seen.get(node) ?? 0;
    if (bits & CHANNEL_BIT[path]) return undefined;
    seen.set(node, bits | CHANNEL_BIT[path]);
  }
  let best: ICandidate | undefined;
  for (const rate of RATES) {
    const tracks = all.filter((track) => onGrid(track.times, rate));
    if (tracks.length <= (best?.tracks.length ?? 0)) continue;
    const last = Math.max(...tracks.map((track) => track.times[track.times.length - 1] ?? 0));
    const keys = Math.round(last * rate) + 1;
    const authored = tracks.reduce((sum, track) => sum + track.times.length, 0);
    if (keys < 2 || keys * tracks.length > authored * MAX_GROWTH) continue;
    best = { animation, keys, rate, tracks };
    if (tracks.length === all.length) break;
  }
  return best;
}

/** The clip on its grid, the nodes it does not drive held at rest. */
function rawClip(rig: IRig, { tracks, keys, rate }: ICandidate): IRawClip {
  const width = rig.nodes.length * POSE_STRIDE;
  const poses = new Float32Array(keys * width);
  const drop = rig.rest.slice();
  for (let key = 0; key < keys; key += 1) poses.set(rig.rest, key * width);
  for (const track of tracks) {
    const { offset, size } = PATHS[track.path];
    const at = (rig.index.get(track.node) ?? 0) * POSE_STRIDE + offset;
    drop.set(IDENTITY_POSE.slice(offset, offset + size), at);
    for (let key = 0; key < keys; key += 1)
      sampleTrack(track, gridTime(key, rate), poses, key * width + at);
  }
  const { parents, precisions, shells } = rig;
  return { drop, keys, parents, poses, precisions, rate, shells };
}

/**
 * The farthest the decoded clip is from the authored one, at every authored key and between grid
 * frames, or infinity when the engine would refuse the bytes.
 */
function clipError(codec: TAclCodec, rig: IRig, clip: ICandidate, bytes: Uint8Array): number {
  const decoded = codec.open(bytes, rig.nodes.length);
  if (decoded === undefined) return Number.POSITIVE_INFINITY;
  const times = Float64Array.from({ length: clip.keys }, (_, key) => decoded.time(key));
  const tracks = clip.tracks.map((track) => {
    const { offset, size } = PATHS[track.path];
    const at = (rig.index.get(track.node) ?? 0) * POSE_STRIDE + offset;
    const packed: ITrack = { ...track, times, values: new Float64Array(clip.keys * size) };
    return { at, packed, size, track };
  });
  for (let key = 0; key < clip.keys; key += 1) {
    const pose = decoded.decode(key);
    for (const { at, packed, size } of tracks)
      packed.values.set(pose.subarray(at, at + size), key * size);
  }
  decoded.close();
  const error = new PoseError(rig);
  const expected = Float64Array.from(rig.rest);
  const actual = Float64Array.from(rig.rest);
  let worst = 0;
  for (let step = 0; step <= (clip.keys - 1) * PHASES; step += 1) {
    const key = Math.floor(step / PHASES);
    const time = step % PHASES === 0 ? (times[key] ?? 0) : step / PHASES / clip.rate;
    for (const { at, packed, track } of tracks) {
      sampleTrack(track, time, expected, at);
      sampleTrack(packed, time, actual, at);
    }
    const moved = error.measure(expected, actual);
    worst = moved <= worst ? worst : moved;
  }
  return worst;
}

/** Packs what it can in place, or returns undefined with the document unchanged. */
export async function packAnimations(
  document: Document,
): Promise<IAnimationAclSummary | undefined> {
  const animations = document.getRoot().listAnimations();
  const candidates = animations.flatMap((animation) => candidateOf(animation) ?? []);
  if (candidates.length === 0) return undefined;
  const codec = await aclCodec();
  const animated = new Set(candidates.flatMap(({ tracks }) => tracks.map(({ node }) => node)));
  const rig = buildRig(document, animated);
  const limit = (rig.precisions[0] ?? 0) * (rig.scales[0] ?? 1) * ERROR_LIMIT;
  const extension = document.createExtension(TNAnimationAcl).setRequired(true);
  let maxError = 0;
  let packed = 0;
  for (const candidate of candidates) {
    const bytes = codec.encode(rawClip(rig, candidate));
    if (bytes === undefined) continue;
    const error = clipError(codec, rig, candidate, bytes);
    if (!(error <= limit)) continue;
    maxError = Math.max(maxError, error);
    packed += 1;
    const data = new Uint8Array(bytes.length + rig.nodes.length);
    data.set(bytes);
    for (const { node, path } of candidate.tracks) {
      const at = bytes.length + (rig.index.get(node) ?? 0);
      data[at] = (data[at] ?? 0) | CHANNEL_BIT[path];
    }
    const property = extension.createPackedAnimation().setData(data);
    for (const node of rig.nodes) property.addNode(node);
    for (const { channel } of candidate.tracks) dropChannel(candidate.animation, channel);
    candidate.animation.setExtension(TN_ANIMATION_ACL, property);
  }
  if (packed === 0) {
    // Disposing the extension would take the clips an earlier run packed with it.
    if (!animations.some((animation) => packedAnimationOf(animation) !== null)) extension.dispose();
    return undefined;
  }
  // The keys the packed clips replaced, which the writer would otherwise still lay out.
  for (const accessor of document.getRoot().listAccessors())
    if (accessor.listParents().every((parent) => KEY_OWNERS.has(parent.propertyType)))
      accessor.dispose();
  return { clips: animations.length, maxError, packed };
}

/** What holds an accessor that nothing reads: the document and the buffer it is stored in. */
const KEY_OWNERS: ReadonlySet<string> = new Set([PropertyType.ROOT, PropertyType.BUFFER]);

interface IBytes {
  buffer: number;
  byteLength: number;
  byteOffset?: number;
}

interface IClip {
  readonly animation: Animation;
  readonly channels: readonly AnimationChannel[];
  /** What the clip held before this run. */
  readonly held: PackedAnimation | null;
}

/** Points each newly packed clip of `json` at a buffer view past its last one, and returns their bytes. */
function writeClips(
  json: GLTF.IGLTF,
  clips: readonly IClip[],
  nodes: readonly Node[],
): Uint8Array[] {
  const rigs = [...((json.extensions?.[TN_ANIMATION_ACL] as IRigsDef | undefined)?.rigs ?? [])];
  const first = json.bufferViews?.length ?? 0;
  const added: Uint8Array[] = [];
  for (const [index, { animation, channels, held }] of clips.entries()) {
    const packed = packedAnimationOf(animation);
    const def = json.animations?.[index];
    if (packed === null || packed === held || def === undefined) continue;
    if (added.length === 0)
      rigs.push({ nodes: packed.listNodes().map((node) => nodes.indexOf(node)) });
    def.extensions = {
      ...def.extensions,
      [TN_ANIMATION_ACL]: { bufferView: first + added.length, rig: rigs.length - 1 },
    };
    added.push(packed.getData());
    const kept = def.channels.filter((_, channel) => channels[channel]?.isDisposed() === false);
    const used = [...new Set(kept.map(({ sampler }) => sampler))];
    const samplers = used.flatMap((sampler) => def.samplers[sampler] ?? []);
    for (const channel of kept) channel.sampler = used.indexOf(channel.sampler);
    // glTF allows no empty list.
    const { channels: _channels, samplers: _samplers, ...rest } = def;
    (json.animations as Partial<GLTF.IAnimation>[])[index] =
      kept.length === 0 ? rest : { ...rest, channels: kept, samplers };
  }
  json.extensions = { ...json.extensions, [TN_ANIMATION_ACL]: { rigs } };
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), TN_ANIMATION_ACL])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), TN_ANIMATION_ACL])];
  return added;
}

const viewsOf = (accessor: GLTF.IAccessor | undefined): number[] =>
  [
    accessor?.bufferView,
    accessor?.sparse?.indices.bufferView,
    accessor?.sparse?.values.bufferView,
  ].filter((view) => view !== undefined);

/** Makes each accessor of `dead`, and each buffer view only they read, a one-element stub. */
function stubKeys(json: GLTF.IGLTF, dead: ReadonlySet<number>): void {
  const { accessors = [], bufferViews = [] } = json;
  const live = new Set(accessors.flatMap((def, at) => (dead.has(at) ? [] : viewsOf(def))));
  for (const at of dead) {
    for (const view of viewsOf(accessors[at]))
      if (!live.has(view)) bufferViews[view] = { buffer: 0, byteLength: 1 };
    accessors[at] = { componentType: 5126, count: 1, type: "SCALAR" };
  }
}

/** The GLB of `json`: the bytes its buffer views name in `binary`, then `added`, then the chunks of `rest`. */
function writeGlb(
  json: GLTF.IGLTF,
  binary: Buffer,
  added: readonly Uint8Array[],
  rest: Buffer,
): Buffer {
  const parts: Uint8Array[] = [];
  let length = 0;
  const append = (bytes: Uint8Array): number => {
    const at = length;
    const padding = -bytes.length & 3;
    parts.push(bytes, Buffer.alloc(padding));
    length += bytes.length + padding;
    return at;
  };
  const views = json.bufferViews ?? [];
  // A compressed view names its bytes in the extension, and an empty fallback buffer beside it.
  for (const view of views)
    for (const place of [view, ...Object.values(view.extensions ?? {})] as Partial<IBytes>[]) {
      if (place.buffer !== 0 || place.byteLength === undefined) continue;
      const offset = place.byteOffset ?? 0;
      place.byteOffset = append(binary.subarray(offset, offset + place.byteLength));
    }
  for (const data of added)
    views.push({ buffer: 0, byteLength: data.length, byteOffset: append(data) });
  json.bufferViews = views;
  json.buffers = [{ ...json.buffers?.[0], byteLength: length }, ...(json.buffers?.slice(1) ?? [])];
  const text = Buffer.from(JSON.stringify(json));
  const head = Buffer.concat([text, Buffer.alloc(-text.length & 3, " ")]);
  const header = Buffer.from("glTF\x02\0\0\0\0\0\0\0\0\0\0\0JSON", "latin1");
  header.writeUInt32LE(28 + head.length + length + rest.length, 8);
  header.writeUInt32LE(head.length, 12);
  const chunk = Buffer.from("\0\0\0\0BIN\0", "latin1");
  chunk.writeUInt32LE(length);
  return Buffer.concat([header, head, chunk, ...parts, rest]);
}

/**
 * The clips of a finished GLB packed, or `input` itself when that would not make the download smaller.
 *
 * Only the clips change: every other block keeps its bytes, so whatever the last tool compressed stays
 * as it left it. No index moves either, because an extension this package does not know may hold one.
 */
export async function packModelAnimations(input: Buffer): Promise<Buffer> {
  const glb = input.length >= 20 && input.subarray(0, 4).toString("latin1") === "glTF";
  const end = glb ? 20 + input.readUInt32LE(12) : Number.POSITIVE_INFINITY;
  const json = (end <= input.length ? JSON.parse(input.toString("utf8", 20, end)) : undefined) as
    | GLTF.IGLTF
    | undefined;
  // A file without clips may have no binary chunk at all.
  if (json !== undefined && !json.animations?.length) return input;
  const rest =
    end + 8 <= input.length ? end + 8 + input.readUInt32LE(end) : Number.POSITIVE_INFINITY;
  const whole = rest <= input.length && input.readUInt32LE(end + 4) === 0x004e4942;
  if (json === undefined || !whole || json.buffers?.[0]?.uri !== undefined)
    throw new Error("TN_ASSETS_ANIMATION_GLB: a GLB with its bytes in its binary chunk is needed.");
  const document = await readGltfDocument(await createGltfReader(input), input);
  const root = document.getRoot();
  const nodes = root.listNodes();
  const accessors = root.listAccessors();
  const clips = root.listAnimations().map((animation) => ({
    animation,
    channels: animation.listChannels(),
    held: packedAnimationOf(animation),
  }));
  if ((await packAnimations(document)) === undefined) return input;
  const keys = (json.animations ?? []).flatMap(({ samplers }) =>
    (samplers ?? []).flatMap((sampler) => [sampler.input, sampler.output]),
  );
  const added = writeClips(json, clips, nodes);
  stubKeys(json, new Set(keys.filter((key) => accessors[key]?.isDisposed())));
  const output = writeGlb(json, input.subarray(end + 8, rest), added, input.subarray(rest));
  return gzipSync(output).length < gzipSync(input).length ? output : input;
}
