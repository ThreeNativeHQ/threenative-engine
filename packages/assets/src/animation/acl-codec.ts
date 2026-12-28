import { readFile } from "node:fs/promises";

/**
 * The Animation Compression Library as one plain Wasm module (`scripts/acl-codec.cpp`), encoder and
 * decoder. The decoder is the engine's own `packed_clip.cpp`, so what the cook reads back is what a
 * game plays, and bytes the engine would refuse are refused here.
 */
interface IAclExports extends WebAssembly.Exports {
  readonly memory: WebAssembly.Memory;
  _initialize(): void;
  aclAlloc(bytes: number): number;
  aclFree(pointer: number): void;
  aclOpen(bytes: number, size: number, nodes: number): number;
  aclClose(clip: number): void;
  aclKeys(clip: number): number;
  aclTime(clip: number, key: number): number;
  aclDecode(clip: number, key: number, out: number): void;
  aclEncode(
    poses: number,
    drop: number,
    parents: number,
    shells: number,
    precisions: number,
    nodes: number,
    keys: number,
    rate: number,
    size: number,
  ): number;
}

/** Floats a node takes in a pose: quaternion, translation, scale. */
export const POSE_STRIDE = 10;

export interface IRawClip {
  /** `keys * nodes * POSE_STRIDE` floats, key by key. */
  readonly poses: Float32Array;
  /** `nodes * POSE_STRIDE`: a channel that holds this value in every key is not stored. */
  readonly drop: Float32Array;
  /** Each node's parent in the rig, or -1. A parent comes before its children. */
  readonly parents: Int32Array;
  /** How far from each node, in its own space, its error is measured. */
  readonly shells: Float32Array;
  /** The error allowed at that distance, in the rig root's space. */
  readonly precisions: Float32Array;
  readonly keys: number;
  readonly rate: number;
}

export interface IDecodedClip {
  readonly keys: number;
  time(key: number): number;
  /** Every node's pose at `key`, in a buffer the next call overwrites. */
  decode(key: number): Float64Array;
  close(): void;
}

let modulePromise: Promise<IAclExports> | undefined;

async function instantiate(): Promise<IAclExports> {
  const bundled = import.meta.url.endsWith(".js");
  const file = bundled ? "./acl-encoder.wasm" : "../../vendor/acl/acl-encoder.wasm";
  const module = await WebAssembly.compile(await readFile(new URL(file, import.meta.url)));
  // Its imports are the C library's file calls, which answer WASI ENOSYS: it has no file to touch.
  const imports: Record<string, Record<string, () => number>> = {};
  for (const { module: from, name } of WebAssembly.Module.imports(module))
    imports[from] = { ...imports[from], [name]: () => 52 };
  const exports = (await WebAssembly.instantiate(module, imports)).exports as IAclExports;
  exports._initialize();
  return exports;
}

export async function aclCodec() {
  modulePromise ??= instantiate();
  const acl = await modulePromise;
  const allocate = (bytes: number): number => {
    const pointer = acl.aclAlloc(bytes);
    if (pointer === 0) throw new Error("TN_ASSETS_ANIMATION_ACL: the encoder ran out of memory.");
    return pointer;
  };
  const place = (values: Float32Array | Int32Array | Uint8Array): number => {
    const pointer = allocate(Math.max(values.byteLength, 1));
    new Uint8Array(acl.memory.buffer, pointer, values.byteLength).set(
      new Uint8Array(values.buffer, values.byteOffset, values.byteLength),
    );
    return pointer;
  };
  return {
    /** The compressed clip, or undefined when ACL refuses the input. */
    encode(clip: IRawClip): Uint8Array | undefined {
      const { poses, drop, parents, shells, precisions } = clip;
      const pointers = [poses, drop, parents, shells, precisions].map(place);
      const size = allocate(4);
      const [p = 0, d = 0, n = 0, s = 0, e = 0] = pointers;
      const packed = acl.aclEncode(p, d, n, s, e, parents.length, clip.keys, clip.rate, size);
      const length = new DataView(acl.memory.buffer).getUint32(size, true);
      const bytes =
        packed === 0 ? undefined : new Uint8Array(acl.memory.buffer, packed, length).slice();
      for (const pointer of [...pointers, size, packed]) acl.aclFree(pointer);
      return bytes;
    },
    /** The clip as the engine opens it, or undefined when the engine would refuse it. */
    open(bytes: Uint8Array, nodes: number): IDecodedClip | undefined {
      const source = place(bytes);
      const clip = acl.aclOpen(source, bytes.length, nodes);
      acl.aclFree(source);
      if (clip === 0) return undefined;
      const out = allocate(nodes * POSE_STRIDE * 8);
      return {
        keys: acl.aclKeys(clip),
        time: (key) => acl.aclTime(clip, key),
        decode(key) {
          acl.aclDecode(clip, key, out);
          return new Float64Array(acl.memory.buffer, out, nodes * POSE_STRIDE);
        },
        close() {
          acl.aclFree(out);
          acl.aclClose(clip);
        },
      };
    },
  };
}

export type TAclCodec = Awaited<ReturnType<typeof aclCodec>>;
