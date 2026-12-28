/**
 * Clips packed as `TN_animation_acl` (PRD-1048) for upstream three's GLTFLoader: a page that fell back
 * from the owned engine, and the tools that read a cooked model. The owned engine plays the packed bytes
 * itself. This decodes them once, at load, into the ordinary tracks three's mixer reads, with the
 * engine's own decoder in a small Wasm module that only a page with such a clip compiles.
 */
import { type AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from "three";
import type { GLTFLoader, GLTFLoaderPlugin, GLTFParser } from "three/addons/loaders/GLTFLoader.js";
import { ACL_DECODER_WASM } from "./acl-decoder-wasm.js";

const NAME = "TN_animation_acl";

interface IDecoder extends WebAssembly.Exports {
  readonly memory: WebAssembly.Memory;
  _initialize(): void;
  aclAlloc(bytes: number): number;
  aclFree(pointer: number): void;
  aclOpen(bytes: number, size: number, nodes: number): number;
  aclClose(clip: number): void;
  aclKeys(clip: number): number;
  aclTime(clip: number, key: number): number;
  aclDecode(clip: number, key: number, out: number): void;
}

interface IGltfJson {
  readonly animations?: {
    channels?: unknown[];
    samplers?: unknown[];
    readonly extensions?: Readonly<Record<string, { bufferView: number; rig: number }>>;
  }[];
  readonly extensions?: Readonly<Record<string, { rigs: { nodes: number[] }[] }>>;
}

/** Where a channel's numbers start in a node's ten, how many they are, and the property they drive. */
const CHANNELS = [
  { at: 0, name: "quaternion", size: 4 },
  { at: 4, name: "position", size: 3 },
  { at: 7, name: "scale", size: 3 },
] as const;

let decoder: Promise<IDecoder> | undefined;

async function instantiate(): Promise<IDecoder> {
  const bytes = Uint8Array.from(atob(ACL_DECODER_WASM), (character) => character.charCodeAt(0));
  const module = await WebAssembly.compile(bytes);
  // Its imports are the C library's file calls, which answer WASI ENOSYS: it has no file to touch.
  const imports: Record<string, Record<string, () => number>> = {};
  for (const { module: from, name } of WebAssembly.Module.imports(module))
    imports[from] = { ...imports[from], [name]: () => 52 };
  const exports = (await WebAssembly.instantiate(module, imports)).exports as IDecoder;
  exports._initialize();
  return exports;
}

/** Each driven channel's keys, in node order. */
function decode(acl: IDecoder, data: Uint8Array, nodes: number) {
  const size = data.length - nodes;
  const source = acl.aclAlloc(Math.max(size, 1));
  new Uint8Array(acl.memory.buffer, source, Math.max(size, 0)).set(data.subarray(0, size));
  const clip = size > 0 ? acl.aclOpen(source, size, nodes) : 0;
  acl.aclFree(source);
  if (clip === 0) throw new Error(`${NAME}: the packed clip is damaged.`);
  const keys = acl.aclKeys(clip);
  const times = Float32Array.from({ length: keys }, (_, key) => acl.aclTime(clip, key));
  const tracks = [...data.subarray(size)].flatMap((driven, node) =>
    CHANNELS.filter((_, bit) => (driven >> bit) & 1).map((channel) => ({
      ...channel,
      node,
      values: new Float32Array(keys * channel.size),
    })),
  );
  const out = acl.aclAlloc(nodes * 80);
  for (let key = 0; key < keys; key += 1) {
    acl.aclDecode(clip, key, out);
    const pose = new Float64Array(acl.memory.buffer, out, nodes * 10);
    for (const { at, node, size, values } of tracks)
      for (let c = 0; c < size; c += 1) values[key * size + c] = pose[node * 10 + at + c] ?? 0;
  }
  acl.aclFree(out);
  acl.aclClose(clip);
  return { times, tracks };
}

class AclAnimationPlugin implements GLTFLoaderPlugin {
  readonly name = NAME;

  constructor(readonly parser: GLTFParser) {}

  /** The cook writes no empty arrays, and three reads both from every animation. */
  beforeRoot(): null {
    for (const animation of (this.parser.json as IGltfJson).animations ?? []) {
      animation.channels ??= [];
      animation.samplers ??= [];
    }
    return null;
  }

  loadAnimation(index: number): Promise<AnimationClip> | null {
    const json = this.parser.json as IGltfJson;
    const packed = json.animations?.[index]?.extensions?.[NAME];
    if (packed === undefined) return null;
    const nodes = json.extensions?.[NAME]?.rigs[packed.rig]?.nodes;
    if (nodes === undefined) throw new Error(`${NAME}: animation ${index} names no rig.`);
    return this.#unpack(index, packed.bufferView, nodes);
  }

  async #unpack(index: number, view: number, nodes: readonly number[]): Promise<AnimationClip> {
    decoder ??= instantiate();
    const [acl, clip, data, targets] = await Promise.all([
      decoder,
      this.parser.loadAnimation(index),
      this.parser.getDependency("bufferView", view) as Promise<ArrayBuffer>,
      Promise.all(nodes.map((node) => this.parser.getDependency("node", node))),
    ]);
    const { times, tracks } = decode(acl, new Uint8Array(data), nodes.length);
    for (const { name, node, values } of tracks) {
      const target = targets[node] as { name: string; uuid: string };
      const type = name === "quaternion" ? QuaternionKeyframeTrack : VectorKeyframeTrack;
      // Reflect, because this package types three as the owned engine, which declares no track constructor.
      clip.tracks.push(
        Reflect.construct(type, [`${target.name || target.uuid}.${name}`, times, values]),
      );
    }
    return clip.resetDuration();
  }
}

/** Teaches a GLTFLoader to read packed clips. */
export function registerAclAnimation<T extends GLTFLoader>(loader: T): T {
  loader.register((parser) => new AclAnimationPlugin(parser));
  return loader;
}
