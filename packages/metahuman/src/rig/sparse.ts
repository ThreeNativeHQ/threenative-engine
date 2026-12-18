/**
 * Binary GLB compaction for rig exports: hoist skinned roots, store sparse morph targets and
 * deduplicate animation clocks.
 *
 * Ported from Humanoit's `src/rig/sparse.js` (MIT, see THIRD_PARTY_NOTICES.md). glTF 2.0 sparse
 * `VEC3` accessors avoid carrying millions of zeroes for lower-body vertices in a morph target
 * that moves a single eyelid, and tracks of the same clip usually share their time samples.
 */

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const VEC3_FLOAT_BYTES = 12;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;

export interface IGlbAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
  count?: number;
  type?: string;
  min?: readonly number[];
  max?: readonly number[];
  sparse?: unknown;
  [key: string]: unknown;
}

export interface IGlbBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
  byteStride?: number;
  [key: string]: unknown;
}

export interface IGlbNode {
  skin?: number | null;
  matrix?: unknown;
  translation?: unknown;
  rotation?: unknown;
  scale?: unknown;
  children?: number[];
  name?: string;
  [key: string]: unknown;
}

export interface IGlbScene {
  nodes?: number[];
  name?: string;
  [key: string]: unknown;
}

export interface IGlbJson {
  scenes?: IGlbScene[];
  scene?: number;
  nodes?: IGlbNode[];
  meshes?: { primitives?: { targets?: Record<string, number>[] }[] }[];
  accessors?: IGlbAccessor[];
  bufferViews?: IGlbBufferView[];
  buffers?: { byteLength?: number }[];
  animations?: { samplers: { input: number; output?: number }[] }[];
  [key: string]: unknown;
}

/** The parsed JSON chunk and binary chunk of a GLB container. */
export interface IGlbChunks {
  readonly json: IGlbJson;
  readonly bin: Uint8Array;
}

const align4 = (n: number): number => Math.ceil(n / 4) * 4;

function word(a: Uint8Array, i: number): number {
  return new DataView(a.buffer, a.byteOffset, a.byteLength).getUint32(i, true);
}

/**
 * Splits and validates one binary glTF container.
 * @situation read the JSON and binary chunks of a GLB rig export
 * @constraint rejects a malformed header, version, total length, chunk type or trailing bytes instead of scanning garbage
 * @example const { json, bin } = chunks(glbBytes);
 */
export function chunks(a: Uint8Array): IGlbChunks {
  const n = word(a, 12);
  const start = n + 28;
  if (
    word(a, 0) !== GLB_MAGIC ||
    word(a, 4) !== 2 ||
    word(a, 8) !== a.length ||
    word(a, 16) !== JSON_CHUNK ||
    word(a, start - 4) !== BIN_CHUNK ||
    word(a, start - 8) + start !== a.length
  )
    throw new Error("Invalid binary glTF output.");
  const json = JSON.parse(new TextDecoder().decode(a.subarray(20, 20 + n))) as IGlbJson;
  return { json, bin: a.subarray(start) };
}

/**
 * Writes a GLB container from JSON and binary chunks with four-byte alignment.
 * @situation write a compacted rig GLB with aligned JSON and binary chunks
 * @constraint both chunks are padded to a four-byte multiple and the header length matches the output
 * @example const glb = writeGlb(json, bin);
 */
export function writeGlb(json: IGlbJson, bin: Uint8Array): Uint8Array {
  const str = new TextEncoder().encode(JSON.stringify(json));
  const n = align4(str.length);
  const b = align4(bin.byteLength);
  const out = new Uint8Array(n + 28 + b);
  const v = new DataView(out.buffer);
  const put = (k: number, value: number): void => v.setUint32(k, value, true);
  put(0, GLB_MAGIC);
  put(4, 2);
  put(8, out.length);
  put(12, n);
  put(16, JSON_CHUNK);
  out.set(str, 20);
  out.fill(32, 20 + str.length, 20 + n);
  put(n + 20, b);
  put(n + 24, BIN_CHUNK);
  out.set(bin, 28 + n);
  return out;
}

/**
 * Compacts one GLB for a skeletal rig: hoists skinned roots, converts sparse VEC3 morph targets
 * to glTF 2.0 sparse accessors and aliases identical animation clocks.
 * @situation shrink a rig GLB whose morph targets and animation clocks carry redundant zero samples
 * @constraint animation samples are never resampled and sparse values preserve every nonzero component; only identical clocks are aliased
 * @example const compact = compactGlb(await readFile("character.glb"));
 */
export function compactGlb(bytes: Uint8Array): Uint8Array {
  const { json, bin } = chunks(bytes);
  // glTF skinning is in world space. Keep skinned meshes at scene level so
  // importers never expect a parent transform to change a bound vertex.
  const scene = json.scenes?.[json.scene ?? 0];
  if (scene === undefined) throw new Error("Invalid binary glTF output.");
  const nodes = json.nodes ?? [];
  for (const id of (scene.nodes ?? []).slice()) {
    const root = nodes[id];
    if (
      root === undefined ||
      root.matrix !== undefined ||
      root.translation !== undefined ||
      root.rotation !== undefined ||
      root.scale !== undefined ||
      root.children === undefined
    )
      continue;
    const skins = root.children.filter((child) => nodes[child]?.skin != null);
    if (skins.length === 0) continue;
    root.children = root.children.filter((child) => nodes[child]?.skin == null);
    if (root.children.length === 0) root.children = undefined;
    scene.nodes ??= [];
    scene.nodes.push(...skins);
    scene.name = root.name;
  }
  const views = json.bufferViews ?? [];
  const contents = views.map((q) =>
    bin.subarray(q.byteOffset ?? 0, (q.byteOffset ?? 0) + (q.byteLength ?? 0)),
  );
  const ids = new Set<number>();
  for (const mesh of json.meshes ?? []) {
    for (const p of mesh.primitives ?? []) {
      for (const target of p.targets ?? []) {
        for (const id of Object.values(target)) ids.add(id);
      }
    }
  }
  const accessors = json.accessors ?? [];
  for (const id of ids) {
    const a = accessors[id];
    if (a === undefined) continue;
    const k = a.bufferView;
    if (k === undefined) continue;
    const view = views[k];
    if (
      a.type !== "VEC3" ||
      a.componentType !== FLOAT ||
      view === undefined ||
      a.byteOffset !== undefined ||
      (view.byteStride !== undefined && view.byteStride !== VEC3_FLOAT_BYTES) ||
      view.byteLength !== (a.count ?? 0) * VEC3_FLOAT_BYTES
    )
      continue;
    const count = a.count ?? 0;
    const data = new Float32Array(bin.buffer, bin.byteOffset + (view.byteOffset ?? 0), 3 * count);
    const writer = count > 65535 ? Uint32Array : Uint16Array;
    let active = 0;
    for (let i = 0; i < data.length; i += 3) {
      if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 0) active += 1;
    }
    active = Math.max(active, 1);
    if (active * (VEC3_FLOAT_BYTES + writer.BYTES_PER_ELEMENT) >= (view.byteLength ?? 0)) continue;
    const indices = new writer(active);
    const values = new Float32Array(active * 3);
    for (let i = 0, j = 0; i < data.length; i += 3) {
      if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 0) {
        indices[j] = i / 3;
        values[3 * j] = data[i] as number;
        values[3 * j + 1] = data[i + 1] as number;
        values[3 * j + 2] = data[i + 2] as number;
        j += 1;
      }
    }
    a.sparse = {
      count: active,
      indices: {
        bufferView: k,
        componentType: writer === Uint32Array ? UNSIGNED_INT : UNSIGNED_SHORT,
      },
      values: { bufferView: views.length },
    };
    a.bufferView = undefined;
    a.byteOffset = undefined;
    views[k] = { buffer: 0, byteLength: indices.byteLength };
    views.push({ buffer: 0, byteLength: values.byteLength });
    contents[k] = new Uint8Array(indices.buffer);
    contents.push(new Uint8Array(values.buffer));
  }
  // All tracks of the same clip often share time samples. Reuse identical
  // input accessors and keep original view numbering for textures and skins.
  const clocks = new Map<string, number>();
  const aliases = new Map<number, number>();
  for (const animation of json.animations ?? []) {
    for (const sampler of animation.samplers) {
      const accessor = accessors[sampler.input];
      if (accessor === undefined) continue;
      const k = accessor.bufferView;
      if (k === undefined) continue;
      const data = contents[k];
      if (data === undefined) continue;
      const key = [accessor.count, accessor.min?.[0], accessor.max?.[0]].join("/");
      const earlier = clocks.get(key);
      if (earlier === undefined) {
        clocks.set(key, k);
        continue;
      }
      const other = contents[earlier];
      if (
        k !== earlier &&
        other !== undefined &&
        data.length === other.length &&
        data.every((value, j) => value === other[j])
      )
        aliases.set(k, earlier);
    }
  }
  let size = 0;
  for (const [i, view] of views.entries()) {
    if (aliases.has(i)) continue;
    view.byteOffset = size;
    size += align4(view.byteLength ?? 0);
  }
  for (const [i, k] of aliases) {
    const target = views[k];
    const alias = views[i];
    if (target !== undefined && alias !== undefined) alias.byteOffset = target.byteOffset;
  }
  const compact = new Uint8Array(size);
  for (const [i, arr] of contents.entries()) {
    if (aliases.has(i)) continue;
    const offset = views[i]?.byteOffset ?? 0;
    compact.set(arr, offset);
  }
  const buffer = json.buffers?.[0];
  if (buffer === undefined) throw new Error("Invalid binary glTF output.");
  buffer.byteLength = size;
  json.accessors = accessors;
  json.bufferViews = views;
  return writeGlb(json, compact);
}
