/**
 * Model bytes and geometry helpers for the asset loader: what a compiled model's extensions say,
 * whether its GLB is a shareable static one (PRD-997), how a decoded template is instantiated per
 * logical name, and the quantized-attribute and mirrored-clip repairs a loaded model needs.
 */
import {
  type AnimationClip,
  type Bone,
  BufferAttribute,
  type BufferGeometry,
  type InterleavedBufferAttribute,
  Mesh,
  Object3D,
} from "three";
import { localTrs } from "./engine-hooks.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extensions whose presence in a model's `extensionsUsed`/`extensionsRequired` triggers lazy
 * decoder wiring. Read off the fetched bytes rather than out of the compile step's manifest
 * so uncompiled paths and compiled outputs take exactly one code path.
 */
export const MESHOPT_EXTENSIONS: readonly string[] = [
  "EXT_meshopt_compression",
  "KHR_meshopt_compression",
];
export const DRACO_EXTENSION = "KHR_draco_mesh_compression";

/**
 * Reads `extensionsUsed`/`extensionsRequired` from a `.glb` or `.gltf` payload without full
 * parsing. Malformed input yields an empty set here; GLTFLoader itself fails on it with its
 * own error moments later.
 */
export function declaredExtensions(data: ArrayBuffer): {
  used: ReadonlySet<string>;
  required: ReadonlySet<string>;
} {
  try {
    const bytes = new Uint8Array(data);
    const magic = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);
    const json =
      magic === "glTF"
        ? JSON.parse(
            new TextDecoder().decode(
              bytes.subarray(20, 20 + new DataView(data).getUint32(12, true)),
            ),
          )
        : JSON.parse(new TextDecoder().decode(bytes));
    const required = new Set<string>(
      Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [],
    );
    const used = new Set<string>(Array.isArray(json.extensionsUsed) ? json.extensionsUsed : []);
    for (const extension of required) used.add(extension);
    return { used, required };
  } catch {
    return { used: new Set(), required: new Set() };
  }
}

/** Extensions whose decoded result carries no parser, image or skin state to isolate. */
const SHAREABLE_MODEL_EXTENSIONS = new Set([
  "EXT_meshopt_compression",
  "KHR_materials_unlit",
  "KHR_mesh_quantization",
  "KHR_meshopt_compression",
]);

/**
 * Whether a compiled model's bytes are a self-contained static GLB (PRD-997): one embedded
 * buffer, one triangle-mode primitive per mesh without morph targets, and no animation, camera,
 * image or skin state. An incompatible file keeps its current one-parse-per-name path.
 */
export function shareableStaticGlb(data: ArrayBuffer): boolean {
  try {
    if (data.byteLength < 20) return false;
    const view = new DataView(data);
    if (
      view.getUint32(0, true) !== 0x46546c67 ||
      view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== data.byteLength ||
      view.getUint32(16, true) !== 0x4e4f534a
    )
      return false;
    const jsonLength = view.getUint32(12, true);
    if (20 + jsonLength > data.byteLength) return false;
    const json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)),
    ) as Record<string, unknown>;
    const emptyOrAbsent = (key: string): boolean => {
      const value = json[key];
      return value === undefined || (Array.isArray(value) && value.length === 0);
    };
    if (!["animations", "cameras", "images", "skins"].every(emptyOrAbsent)) return false;
    const buffers = json.buffers;
    if (
      !Array.isArray(buffers) ||
      buffers.length !== 1 ||
      !isRecord(buffers[0]) ||
      buffers[0].uri !== undefined
    )
      return false;
    const extensions = [
      ...(Array.isArray(json.extensionsUsed) ? json.extensionsUsed : []),
      ...(Array.isArray(json.extensionsRequired) ? json.extensionsRequired : []),
    ];
    if (
      !extensions.every(
        (extension) => typeof extension === "string" && SHAREABLE_MODEL_EXTENSIONS.has(extension),
      )
    )
      return false;
    const meshes = json.meshes;
    return (
      Array.isArray(meshes) &&
      meshes.every(
        (mesh) =>
          isRecord(mesh) &&
          Array.isArray(mesh.primitives) &&
          mesh.primitives.every(
            (primitive) =>
              isRecord(primitive) &&
              (primitive.mode === undefined || primitive.mode === 4) &&
              primitive.targets === undefined,
          ),
      )
    );
  } catch {
    return false;
  }
}

/** A fresh mutable model graph over one immutable decoded template: every geometry and material
 * is copied, so editing one logical name never reaches another or the template. */
export function instantiateStaticModel<T>(value: T): T {
  const model = value as {
    scene: Object3D;
    scenes?: Object3D[];
    asset?: Record<string, unknown>;
  };
  const geometries = new Map<BufferGeometry, BufferGeometry>();
  const materials = new Map<unknown, unknown>();
  const roots = new Map<Object3D, Object3D>();
  const cloneUserData = (userData: unknown): Record<string, unknown> =>
    isRecord(userData) ? (JSON.parse(JSON.stringify(userData)) as Record<string, unknown>) : {};
  const copyMaterial = (material: unknown): unknown => {
    if (material === null || material === undefined) return material;
    if (Array.isArray(material)) return material.map(copyMaterial);
    let copy = materials.get(material);
    if (copy === undefined) {
      const source = material as { clone(): unknown; userData?: unknown };
      copy = source.clone();
      (copy as { userData?: unknown }).userData = cloneUserData(source.userData);
      materials.set(material, copy);
    }
    return copy;
  };
  const copyRoot = (root: Object3D): Object3D => {
    const existing = roots.get(root);
    if (existing !== undefined) return existing;
    const copy = root.clone(true);
    roots.set(root, copy);
    copy.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const source = object.geometry as BufferGeometry | undefined;
      if (source === undefined) return;
      let geometry = geometries.get(source);
      if (geometry === undefined) {
        geometry = source.clone();
        geometry.userData = cloneUserData(source.userData);
        geometries.set(source, geometry);
      }
      object.geometry = geometry;
      object.material = copyMaterial(object.material) as Mesh["material"];
    });
    return copy;
  };
  const scene = copyRoot(model.scene);
  const sourceScenes = Array.isArray(model.scenes) ? model.scenes : [model.scene];
  return {
    ...model,
    animations: [],
    asset: isRecord(model.asset) ? { ...model.asset } : { version: "2.0" },
    cameras: [],
    nativeImageUris: [],
    parser: undefined,
    scenes: sourceScenes.map(copyRoot),
    scene,
    userData: {},
  } as T;
}

export interface ISharedModelDecode {
  promise: Promise<unknown>;
  waiters: number;
  settled: boolean;
  template?: unknown;
}

/** Replace a texture's image record; the native bindings expose `image` read-only. */
export function assignImage(texture: { image: unknown }, image: unknown): void {
  (texture as { image: unknown }).image = image;
}

/** three's `denormalize` divisor and floor for each normalized integer array type. */
const DENORMALIZE: ReadonlyArray<{
  readonly type: new (n: number) => ArrayLike<number>;
  readonly divisor: number;
  readonly floor: number;
}> = [
  { type: Int8Array, divisor: 127, floor: -1 },
  { type: Uint8Array, divisor: 255, floor: 0 },
  { type: Int16Array, divisor: 32_767, floor: -1 },
  { type: Uint16Array, divisor: 65_535, floor: 0 },
  { type: Int32Array, divisor: 2_147_483_647, floor: -1 },
  { type: Uint32Array, divisor: 4_294_967_295, floor: 0 },
];

/**
 * The first `size` components of every vertex as floats, read from the backing array once. On the owned
 * engine each `getX` is one engine call, and a streamed Midway carrier spent ~80 ms of main thread on them
 * mid-flight. The values are exactly `getX`'s; an attribute whose array cannot be read falls back to it.
 */
function readFloats(
  attribute: BufferAttribute | InterleavedBufferAttribute,
  size: number,
): Float32Array {
  const values = new Float32Array(attribute.count * size);
  const interleaved =
    (attribute as InterleavedBufferAttribute).isInterleavedBufferAttribute === true;
  const data = interleaved ? (attribute as InterleavedBufferAttribute).data : undefined;
  const array: ArrayLike<number> | undefined = interleaved
    ? data?.array
    : (attribute as BufferAttribute).array;
  const stride = interleaved ? data?.stride : attribute.itemSize;
  const offset = interleaved ? (attribute as InterleavedBufferAttribute).offset : 0;
  const scale =
    !attribute.normalized || array instanceof Float32Array
      ? { divisor: 1, floor: Number.NEGATIVE_INFINITY }
      : DENORMALIZE.find((entry) => array instanceof entry.type);
  const divisor = scale?.divisor;
  const floor = scale?.floor;
  for (let i = 0; i < values.length; i += 1) {
    const index = Math.floor(i / size);
    const c = i % size;
    values[i] =
      array === undefined || stride === undefined || divisor === undefined || floor === undefined
        ? attribute.getComponent(index, c)
        : Math.max((array[offset + index * stride + c] as number) / divisor, floor);
  }
  return values;
}

/**
 * Widen every quantized `POSITION` a loaded model carries back to float32.
 *
 * The asset pipeline emits `KHR_mesh_quantization`, so positions arrive as *normalized* int16:
 * each component encodes a value in [-1, 1] and the real metre scale lives on the node (or, for a
 * skinned mesh, in the inverse bind matrices). That is a correct glTF file and three renders it
 * correctly — but it is a landmine for the game, because three's own geometry helpers write back
 * through `BufferAttribute.setXYZ`, which **re-normalizes and clamps to +/-1**. `applyMatrix4`,
 * `translate`, `scale`, `rotateX/Y/Z`, `center` and `toNonIndexed` all take that path. A game that
 * bakes a node transform into an imported prop — the most ordinary thing there is to do with one —
 * gets every vertex past 1 unit slammed onto the faces of the unit cube, with no error, no warning
 * and a perfectly valid draw of ruined geometry. Wildwood lost 99.7% of a pine's canopy that way.
 *
 * Widening costs 2 bytes per component in RAM and changes nothing on screen: the values written are
 * exactly what `getX/getY/getZ` already returned. The wire payload keeps the pipeline's win.
 *
 * Meshopt-compressed models decode to `InterleavedBufferAttribute`, which is not a `BufferAttribute`
 * at all — an `instanceof BufferAttribute` guard here silently skips every compressed model, which
 * is most of them. Read through the attribute interface both types share instead.
 */
export function widenQuantizedPositions(root: Object3D): void {
  const widened = new Set<BufferGeometry>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    if (widened.has(geometry)) return;
    const position = geometry.getAttribute("position");
    if (position === undefined) return;
    const plain = position instanceof BufferAttribute;
    if (plain && !position.normalized && position.array instanceof Float32Array) return;
    geometry.setAttribute("position", new BufferAttribute(readFloats(position, 3), 3));
    widened.add(geometry);
  });
}

/**
 * Widens every normalized one-component integer attribute to float. three picks a one-component
 * WebGPU vertex format from the array type alone and ignores `normalized`, so a cooked scalar in
 * [0, 1] — a baked wind weight, say — reaches the pipeline as `uint16` where a TSL float attribute
 * expects a float, and the pipeline fails to build. Same values, read through `getX`, so a meshopt
 * interleaved attribute widens too.
 */
export function widenNormalizedScalars(root: Object3D): void {
  const widened = new Set<BufferGeometry>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    if (widened.has(geometry)) return;
    widened.add(geometry);
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      if (attribute.itemSize !== 1 || !attribute.normalized) continue;
      geometry.setAttribute(name, new BufferAttribute(readFloats(attribute, 1), 1));
    }
  });
}

/** The `{ scene }` a GLTF result carries, when it carries one. */
/** A loaded model's meshes in traversal order: the coarse companion and the full model list them alike. */
export function meshesOf(value: unknown): Mesh[] {
  const meshes: Mesh[] = [];
  modelRoot(value)?.traverse((object) => {
    if ((object as Mesh).isMesh === true) meshes.push(object as Mesh);
  });
  return meshes;
}

export function modelRoot(value: unknown): Object3D | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const scene = (value as { scene?: unknown }).scene;
  return scene instanceof Object3D ? scene : undefined;
}

/** The `{ animations }` a GLTF result carries, when it carries well-formed ones. */
export function modelClips(value: unknown): readonly AnimationClip[] {
  if (typeof value !== "object" || value === null) return [];
  const animations = (value as { animations?: unknown }).animations;
  return Array.isArray(animations) ? (animations as AnimationClip[]) : [];
}

/** Below this a bone's bind translation along Z carries no vote: there is nothing to negate. */
const MIRROR_VOTE_FLOOR = 1e-6;
/** A translation track must actually hold the offset for its vote to count, not pass through zero. */
const MIRROR_VOTE_HOLD = 0.25;
/** The share of voting bones that must read mirrored before the loader repairs the clips. */
const MIRROR_VOTE_SHARE = 0.8;
/** Fewer voting bones than this cannot carry the decision, whatever they read. */
const MIRROR_VOTE_MINIMUM = 4;

/**
 * Repair an exported rig whose clips are Z-mirrored against its own bind pose, in place.
 *
 * The signature (PRD-324, the whole Wildwood animal pack): the file's bind faces its own +Z, but
 * every animation track is expressed in a Z-mirrored frame — position tracks hold `(x, y, −z)`
 * where the bind holds `(x, y, z)`, and quaternion tracks hold `(−x, −y, z, w)`, the conjugation
 * of the same mirror. Played as authored, every animal faces backwards with its spine folded:
 * head behind pelvis, healthy bone lengths, zero errors anywhere.
 *
 * An exporter writes exactly this when it converts a rig's bind to one convention and forgets its
 * animation tracks. The loader repairs it before the game ever sees it: detection votes per
 * tracked bone on whether the clip's translation Z sits negated against the bind, and only an
 * overwhelming vote (at least `MIRROR_VOTE_MINIMUM` bones, `MIRROR_VOTE_SHARE` of them) converts
 * every track — positions negate Z, quaternions negate X and Y, once, across all clips. A file
 * that does not carry the signature is left byte-identical.
 */
export function reconcileMirroredClips(root: Object3D, clips: readonly AnimationClip[]): boolean {
  if (clips.length === 0) return false;
  const bones = new Map<string, Bone>();
  root.traverse((object) => {
    if ((object as Bone).isBone === true) bones.set(object.name, object as Bone);
  });
  if (bones.size === 0) return false;

  let voters = 0;
  let mirrored = 0;
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf(".");
      if (track.name.slice(dot + 1) !== "position") continue;
      const bone = bones.get(track.name.slice(0, dot));
      if (bone === undefined) continue;
      const trs = localTrs(bone);
      const bindZ = trs !== undefined ? (trs[2] as number) : bone.position.z;
      if (Math.abs(bindZ) < MIRROR_VOTE_FLOOR) continue;
      const values = track.values;
      let sum = 0;
      let count = 0;
      for (let index = 2; index < values.length; index += 3) {
        sum += values[index] ?? 0;
        count += 1;
      }
      if (count === 0) continue;
      const meanZ = sum / count;
      // A track that never holds the offset votes neither way.
      if (Math.abs(meanZ) < Math.abs(bindZ) * MIRROR_VOTE_HOLD) continue;
      voters += 1;
      if (Math.abs(meanZ + bindZ) < Math.abs(meanZ - bindZ)) mirrored += 1;
    }
  }
  if (voters < MIRROR_VOTE_MINIMUM || mirrored / voters < MIRROR_VOTE_SHARE) return false;

  for (const clip of clips) {
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf(".");
      const property = track.name.slice(dot + 1);
      const values = track.values;
      if (property === "position") {
        for (let index = 2; index < values.length; index += 3) {
          values[index] = -(values[index] ?? 0);
        }
      } else if (property === "quaternion") {
        for (let index = 0; index < values.length; index += 4) {
          values[index] = -(values[index] ?? 0);
          values[index + 1] = -(values[index + 1] ?? 0);
        }
      } else continue;
      // Written back whole: the owned engine's `values` reads as a copy (three's is the array itself).
      track.values = values;
    }
  }
  return true;
}
