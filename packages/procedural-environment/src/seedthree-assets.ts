// SeedThree's textures and fruit models live outside git: the package reads a prepared local
// directory/bundle (the prepare script compresses donor PNGs to WebP) or the gzipped JSON bundle
// published to the Cloudflare shared library. Only the MIT code and the asset manifest are tracked.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";
import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  FrontSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  NearestMipmapLinearFilter,
  NearestMipmapNearestFilter,
  NoColorSpace,
  Quaternion,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  type Texture,
  UnsignedByteType,
  Vector3,
} from "three";

/** Files withheld for unresolved third-party rights. Only the two AI-generated fruit meshes are affected. */
export const seedThreeWithheldAssets: Readonly<Record<string, string>> = {
  "fruits/apple.glb":
    "the AI-generated apple fruit (OpenAI image generation; see donor README) has no recorded license in the pinned SeedThree revision",
  "fruits/cherry_pair.glb":
    "the AI-generated cherry pair (OpenAI image generation; see donor README) has no recorded license in the pinned SeedThree revision",
};

const BUNDLE_MAX_OUTPUT = 192 * 1024 * 1024;

/** Filled once the prepared bundle has a public shared-library id; env vars override it meanwhile. */
export const seedThreeSharedBundleUrl: string | null = null;

export interface ISeedThreeAssetReader {
  readonly provider: string;
  has(rel: string): Promise<boolean>;
  bytes(rel: string): Promise<Buffer>;
}

export interface ISeedThreeReaderOptions {
  /** Directory of raw donor assets or prepared WebP assets (bark/, leaves/, fruits/). */
  readonly assetsDir?: string;
  /** Prepared gzipped JSON bundle path, file URL or http(s) URL. */
  readonly bundle?: string;
  /** In-memory prepared bundle (tests). */
  readonly bundleBytes?: Uint8Array;
}

interface IBundleSource {
  readonly kind: "bundle";
  readonly provider: string;
  readonly files: ReadonlyMap<string, string>;
}

interface IDirectorySource {
  readonly kind: "directory";
  readonly provider: string;
  readonly dir: string;
}

type ReaderSource = IBundleSource | IDirectorySource;

const readers = new Map<string, Promise<ISeedThreeAssetReader>>();

function normalizeRel(rel: string): string {
  let clean = rel.replaceAll("\\", "/");
  while (clean.startsWith("./")) clean = clean.slice(2);
  if (clean.startsWith("assets/")) clean = clean.slice("assets/".length);
  if (
    !clean ||
    clean.startsWith("/") ||
    clean.split("/").some((part) => part === ".." || part === "")
  )
    throw new Error(`SeedThree asset path "${rel}" is invalid`);
  return clean;
}

function candidatePaths(rel: string): string[] {
  const candidates = [rel];
  if (rel.endsWith(".png")) candidates.unshift(`${rel.slice(0, -4)}.webp`);
  return candidates;
}

function parseBundle(bytes: Uint8Array, provider: string): IBundleSource {
  let raw = Buffer.from(bytes);
  if (raw[0] === 0x1f && raw[1] === 0x8b)
    raw = gunzipSync(raw, { maxOutputLength: BUNDLE_MAX_OUTPUT });
  if (raw.byteLength > BUNDLE_MAX_OUTPUT)
    throw new Error(`SeedThree asset bundle exceeds ${BUNDLE_MAX_OUTPUT} bytes`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    throw new Error(`SeedThree asset bundle ${provider} is not valid JSON`, { cause: error });
  }
  const object = parsed as { files?: unknown } | null;
  if (!object || typeof object !== "object")
    throw new Error(`SeedThree asset bundle ${provider} is empty`);
  const table = (object.files !== undefined ? object.files : object) as Record<string, unknown>;
  if (!table || typeof table !== "object" || Array.isArray(table))
    throw new Error(`SeedThree asset bundle ${provider} has no file map`);
  const files = new Map<string, string>();
  for (const [key, value] of Object.entries(table)) {
    if (typeof value !== "string")
      throw new Error(`SeedThree asset bundle entry "${key}" is not base64`);
    files.set(normalizeRel(key), value);
  }
  return { kind: "bundle", provider, files };
}

async function readUrl(url: string, provider: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${provider}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function sourceFromPath(file: string, provider: string): Promise<ReaderSource | null> {
  const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return null;
  if (info.isDirectory()) return { kind: "directory", provider, dir: path.resolve(file) };
  return parseBundle(await readFile(file), provider);
}

async function resolveSource(options: ISeedThreeReaderOptions = {}): Promise<ReaderSource> {
  if (options.bundleBytes) return parseBundle(options.bundleBytes, "memory bundle");
  if (options.bundle) {
    if (/^https?:\/\//u.test(options.bundle))
      return parseBundle(await readUrl(options.bundle, options.bundle), options.bundle);
    const explicit = await sourceFromPath(options.bundle, options.bundle);
    if (!explicit) throw new Error(`SeedThree asset bundle not found: ${options.bundle}`);
    return explicit;
  }
  if (options.assetsDir) {
    const explicit = await sourceFromPath(options.assetsDir, options.assetsDir);
    if (!explicit) throw new Error(`SeedThree assets directory not found: ${options.assetsDir}`);
    if (explicit.kind !== "directory")
      throw new Error(`SeedThree assetsDir must be a directory: ${options.assetsDir}`);
    return explicit;
  }
  const env = process.env;
  if (env.TN_SEEDTHREE_ASSETS_BUNDLE) {
    const file = env.TN_SEEDTHREE_ASSETS_BUNDLE;
    const source = /^https?:\/\//u.test(file)
      ? parseBundle(await readUrl(file, file), file)
      : await sourceFromPath(file, file);
    if (!source) throw new Error(`TN_SEEDTHREE_ASSETS_BUNDLE not found: ${file}`);
    return source;
  }
  if (env.TN_SEEDTHREE_ASSETS_DIR) {
    const source = await sourceFromPath(env.TN_SEEDTHREE_ASSETS_DIR, env.TN_SEEDTHREE_ASSETS_DIR);
    if (!source)
      throw new Error(`TN_SEEDTHREE_ASSETS_DIR not found: ${env.TN_SEEDTHREE_ASSETS_DIR}`);
    if (source.kind !== "directory")
      throw new Error(
        `TN_SEEDTHREE_ASSETS_DIR must be a directory: ${env.TN_SEEDTHREE_ASSETS_DIR}`,
      );
    return source;
  }
  if (env.TN_SEEDTHREE_ASSETS_URL)
    return parseBundle(
      await readUrl(env.TN_SEEDTHREE_ASSETS_URL, env.TN_SEEDTHREE_ASSETS_URL),
      env.TN_SEEDTHREE_ASSETS_URL,
    );
  if (env.TN_SEEDTHREE_ASSETS) {
    const value = env.TN_SEEDTHREE_ASSETS;
    const source = /^https?:\/\//u.test(value)
      ? parseBundle(await readUrl(value, value), value)
      : await sourceFromPath(value, value);
    if (!source) throw new Error(`TN_SEEDTHREE_ASSETS not found: ${value}`);
    return source;
  }
  // Locally prepared by `pnpm tsx scripts/prepare-seedthree-assets.ts` (git-ignored).
  const local = fileURLToPath(new URL("../.seedthree-assets/bundle.json.gz", import.meta.url));
  const prepared = await sourceFromPath(local, local).catch(() => null);
  if (prepared) return prepared;
  if (seedThreeSharedBundleUrl)
    return parseBundle(
      await readUrl(seedThreeSharedBundleUrl, seedThreeSharedBundleUrl),
      seedThreeSharedBundleUrl,
    );
  throw new Error(
    "SeedThree textures and fruit models are not installed. Not published to the shared library yet: " +
      "run `pnpm tsx scripts/prepare-seedthree-assets.ts --donor <SeedThree checkout>` from the repo root " +
      "or set TN_SEEDTHREE_ASSETS_DIR / TN_SEEDTHREE_ASSETS_BUNDLE.",
  );
}

function readerOf(source: ReaderSource): ISeedThreeAssetReader {
  const { provider } = source;
  if (source.kind === "bundle") {
    const get = (rel: string): string | undefined => {
      for (const candidate of candidatePaths(rel)) {
        const encoded = source.files.get(candidate);
        if (encoded !== undefined) return encoded;
      }
      return undefined;
    };
    return {
      provider,
      async has(rel) {
        return get(normalizeRel(rel)) !== undefined;
      },
      async bytes(rel) {
        const clean = normalizeRel(rel);
        const withheld = seedThreeWithheldAssets[clean];
        if (withheld) throw new Error(`SeedThree asset "${clean}" is withheld: ${withheld}`);
        const encoded = get(clean);
        if (encoded === undefined)
          throw new Error(`SeedThree asset "${clean}" is missing from ${provider}`);
        return Buffer.from(encoded, "base64");
      },
    };
  }
  return {
    provider,
    async has(rel) {
      const clean = normalizeRel(rel);
      for (const candidate of candidatePaths(clean))
        if (
          await stat(path.join(source.dir, candidate)).then(
            () => true,
            () => false,
          )
        )
          return true;
      return false;
    },
    async bytes(rel) {
      const clean = normalizeRel(rel);
      const withheld = seedThreeWithheldAssets[clean];
      if (withheld) throw new Error(`SeedThree asset "${clean}" is withheld: ${withheld}`);
      for (const candidate of candidatePaths(clean)) {
        try {
          return await readFile(path.join(source.dir, candidate));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      throw new Error(`SeedThree asset "${clean}" is missing from ${provider}`);
    },
  };
}

export function openSeedThreeAssets(
  options: ISeedThreeReaderOptions = {},
): Promise<ISeedThreeAssetReader> {
  const key = JSON.stringify([
    options.assetsDir ?? null,
    options.bundle ?? null,
    options.bundleBytes ? createHash("sha256").update(options.bundleBytes).digest("hex") : null,
    process.env.TN_SEEDTHREE_ASSETS_BUNDLE ?? null,
    process.env.TN_SEEDTHREE_ASSETS_DIR ?? null,
    process.env.TN_SEEDTHREE_ASSETS_URL ?? null,
    process.env.TN_SEEDTHREE_ASSETS ?? null,
  ]);
  const cached = readers.get(key);
  if (cached) return cached;
  const pending = resolveSource(options).then(readerOf);
  readers.set(key, pending);
  pending.catch(() => {
    if (readers.get(key) === pending) readers.delete(key);
  });
  return pending;
}

/** The donor buildAssets/buildTree expects `assets/...` paths; the reader keys omit `assets/`. */
function assetRel(donorPath: string): string {
  return normalizeRel(donorPath);
}

/**
 * Load one donor PNG as a bottom-up DataTexture with `flipY = false`, matching SeedThree's browser
 * loader convention (the coverage-mip code and exporter expect raw RGBA rows).
 */
export async function loadSeedThreeTexture(
  reader: ISeedThreeAssetReader,
  relOrDonorPath: string,
  srgb: boolean,
): Promise<Texture> {
  const rel = assetRel(relOrDonorPath);
  const bytes = await reader.bytes(rel);
  const { data, info } = await sharp(bytes, { limitInputPixels: 4096 * 4096 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const stride = width * 4;
  const flipped = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1)
    flipped.set(data.subarray((height - 1 - y) * stride, (height - y) * stride), y * stride);
  const texture = new DataTexture(flipped, width, height, RGBAFormat, UnsignedByteType);
  texture.flipY = false;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.name = path.basename(rel);
  texture.needsUpdate = true;
  return texture;
}

const COMPONENT_BYTES: Readonly<Record<number, number>> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};
const TYPE_COMPONENTS: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

interface IGltfJson {
  readonly scene?: number;
  readonly scenes?: readonly { readonly nodes?: readonly number[] }[];
  readonly nodes?: readonly {
    readonly name?: string;
    readonly mesh?: number;
    readonly children?: readonly number[];
    readonly matrix?: readonly number[];
    readonly translation?: readonly number[];
    readonly rotation?: readonly number[];
    readonly scale?: readonly number[];
  }[];
  readonly meshes?: readonly {
    readonly name?: string;
    readonly primitives: readonly {
      readonly attributes: Readonly<Record<string, number>>;
      readonly indices?: number;
      readonly material?: number;
    }[];
  }[];
  readonly materials?: readonly {
    readonly name?: string;
    readonly pbrMetallicRoughness?: {
      readonly baseColorFactor?: readonly number[];
      readonly baseColorTexture?: { readonly index: number };
      readonly metallicFactor?: number;
      readonly roughnessFactor?: number;
      readonly metallicRoughnessTexture?: { readonly index: number };
    };
    readonly normalTexture?: { readonly index: number; readonly scale?: number };
    readonly alphaMode?: string;
    readonly alphaCutoff?: number;
    readonly doubleSided?: boolean;
  }[];
  readonly textures?: readonly { readonly source?: number; readonly sampler?: number }[];
  readonly samplers?: readonly {
    readonly wrapS?: number;
    readonly wrapT?: number;
    readonly magFilter?: number;
    readonly minFilter?: number;
  }[];
  readonly images?: readonly {
    readonly bufferView?: number;
    readonly mimeType?: string;
    readonly uri?: string;
  }[];
  readonly accessors?: readonly {
    readonly sparse?: unknown;
    readonly bufferView?: number;
    readonly byteOffset?: number;
    readonly componentType: number;
    readonly normalized?: boolean;
    readonly count: number;
    readonly type: string;
  }[];
  readonly bufferViews?: readonly {
    readonly buffer?: number;
    readonly byteOffset?: number;
    readonly byteLength: number;
    readonly byteStride?: number;
  }[];
}

interface IParsedGlb {
  readonly json: IGltfJson;
  readonly bin: Buffer;
}

function parseGlb(bytes: Uint8Array): IParsedGlb {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    buffer.byteLength < 20 ||
    buffer.readUInt32LE(0) !== 0x46546c67 ||
    buffer.readUInt32LE(4) !== 2
  )
    throw new Error("SeedThree model is not a glTF 2.0 binary");
  if (buffer.readUInt32LE(8) !== buffer.byteLength)
    throw new Error("SeedThree model has a mismatched GLB length");
  let offset = 12;
  let json: IGltfJson | undefined;
  let bin: Buffer = Buffer.alloc(0);
  while (offset + 8 <= buffer.byteLength) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > buffer.byteLength)
      throw new Error("SeedThree model has a truncated chunk");
    const chunk = buffer.subarray(start, start + length);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString("utf8")) as IGltfJson;
    else if (type === 0x004e4942) bin = chunk;
    offset = start + length + ((4 - (length % 4)) % 4);
  }
  if (!json) throw new Error("SeedThree model has no JSON chunk");
  return { json, bin };
}

function readAccessor(
  parsed: IParsedGlb,
  index: number,
): {
  readonly array: ArrayBufferView;
  readonly components: number;
  readonly count: number;
  readonly componentType: number;
  readonly normalized: boolean;
} {
  const accessor = parsed.json.accessors?.[index];
  if (!accessor) throw new Error(`SeedThree model references missing accessor ${index}`);
  if (accessor.sparse)
    throw new Error("SeedThree model uses sparse accessors, which are unsupported");
  const view =
    accessor.bufferView === undefined ? undefined : parsed.json.bufferViews?.[accessor.bufferView];
  if (!view) throw new Error(`SeedThree model accessor ${index} has no bufferView`);
  const components = TYPE_COMPONENTS[accessor.type] ?? 0;
  const size = COMPONENT_BYTES[accessor.componentType] ?? 0;
  const stride = view.byteStride ?? size * components;
  if (!stride || !components || !size)
    throw new Error(`SeedThree model accessor ${index} has an unsupported layout`);
  const base = parsed.bin.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(
    parsed.bin.buffer,
    base,
    parsed.bin.byteLength - (base - parsed.bin.byteOffset),
  );
  const ArrayType =
    accessor.componentType === 5120
      ? Int8Array
      : accessor.componentType === 5121
        ? Uint8Array
        : accessor.componentType === 5122
          ? Int16Array
          : accessor.componentType === 5123
            ? Uint16Array
            : accessor.componentType === 5125
              ? Uint32Array
              : Float32Array;
  const out = new ArrayType(accessor.count * components);
  let at = 0;
  for (let item = 0; item < accessor.count; item += 1) {
    const start = item * stride;
    for (let c = 0; c < components; c += 1) {
      const offset = start + c * size;
      let value: number;
      switch (accessor.componentType) {
        case 5120:
          value = data.getInt8(offset);
          break;
        case 5121:
          value = data.getUint8(offset);
          break;
        case 5122:
          value = data.getInt16(offset, true);
          break;
        case 5123:
          value = data.getUint16(offset, true);
          break;
        case 5125:
          value = data.getUint32(offset, true);
          break;
        case 5126:
          value = data.getFloat32(offset, true);
          break;
        default:
          throw new Error(
            `SeedThree model accessor ${index} has component type ${accessor.componentType}`,
          );
      }
      out[at] = value;
      at += 1;
    }
  }
  return {
    array: out,
    components,
    count: accessor.count,
    componentType: accessor.componentType,
    normalized: accessor.normalized === true,
  };
}

function makeNodeMatrix(node: NonNullable<IGltfJson["nodes"]>[number]): Matrix4 {
  if (node.matrix) return new Matrix4().fromArray(node.matrix);
  const translation = new Vector3(...((node.translation ?? [0, 0, 0]) as [number, number, number]));
  const rotation = new Quaternion(
    ...((node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]),
  );
  const scale = new Vector3(...((node.scale ?? [1, 1, 1]) as [number, number, number]));
  return new Matrix4().compose(translation, rotation, scale);
}

const GLTF_ATTRIBUTES: Readonly<Record<string, string>> = {
  POSITION: "position",
  NORMAL: "normal",
  TANGENT: "tangent",
  TEXCOORD_0: "uv",
  TEXCOORD_1: "uv1",
  COLOR_0: "color",
  WEIGHTS_0: "skinWeight",
  JOINTS_0: "skinIndex",
};

function gltfWrap(value: number | undefined): typeof RepeatWrapping | typeof ClampToEdgeWrapping {
  return value === 33071 || value === 33070 ? ClampToEdgeWrapping : RepeatWrapping;
}

/** Load a donor fruit/bloom GLB into a Three scene, decoding embedded images to DataTextures. */
export async function loadSeedThreeModel(
  reader: ISeedThreeAssetReader,
  relOrDonorPath: string,
): Promise<{ scene: Scene }> {
  const rel = assetRel(relOrDonorPath);
  const parsed = parseGlb(await reader.bytes(rel));
  const { json, bin } = parsed;
  const imageBytes = (json.images ?? []).map((image) => {
    if (image.bufferView !== undefined) {
      const view = json.bufferViews?.[image.bufferView];
      if (!view) throw new Error(`SeedThree model ${rel} has an invalid image bufferView`);
      const offset = view.byteOffset ?? 0;
      return bin.subarray(offset, offset + view.byteLength);
    }
    if (image.uri?.startsWith("data:")) return Buffer.from(image.uri.split(",")[1] ?? "", "base64");
    throw new Error(`SeedThree model ${rel} has an external image URI`);
  });
  const imagePixels = new Map<
    number,
    Promise<{ data: Uint8Array; width: number; height: number }>
  >();
  const pixelsOf = (imageIndex: number) => {
    let pending = imagePixels.get(imageIndex);
    if (!pending) {
      const bytes = imageBytes[imageIndex];
      if (!bytes) throw new Error(`SeedThree model ${rel} references missing image ${imageIndex}`);
      pending = sharp(bytes, { limitInputPixels: 4096 * 4096 })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
        .then(({ data, info }) => ({
          data: new Uint8Array(data),
          width: info.width,
          height: info.height,
        }));
      imagePixels.set(imageIndex, pending);
    }
    return pending;
  };
  const magFilter = (value: number | undefined) => (value === 9728 ? NearestFilter : LinearFilter);
  const minFilter = (value: number | undefined) => {
    switch (value) {
      case 9984:
        return NearestMipmapNearestFilter;
      case 9985:
        return LinearMipmapNearestFilter;
      case 9986:
        return NearestMipmapLinearFilter;
      default:
        return LinearMipmapLinearFilter;
    }
  };
  const textures = new Map<string, Promise<Texture>>();
  const textureOf = (textureIndex: number, srgb: boolean): Promise<Texture> => {
    const key = `${textureIndex}:${srgb ? "srgb" : "linear"}`;
    let pending = textures.get(key);
    if (!pending) {
      const definition = json.textures?.[textureIndex];
      if (!definition || definition.source === undefined)
        throw new Error(`SeedThree model ${rel} has an invalid texture ${textureIndex}`);
      const sampler =
        definition.sampler === undefined ? undefined : json.samplers?.[definition.sampler];
      pending = pixelsOf(definition.source).then(({ data, width, height }) => {
        const texture = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
        texture.flipY = false;
        texture.wrapS = gltfWrap(sampler?.wrapS);
        texture.wrapT = gltfWrap(sampler?.wrapT);
        texture.magFilter = magFilter(sampler?.magFilter);
        texture.minFilter = minFilter(sampler?.minFilter);
        texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
        texture.name = `${path.basename(rel)}:${textureIndex}`;
        texture.needsUpdate = true;
        return texture;
      });
      textures.set(key, pending);
    }
    return pending;
  };
  const materials = await Promise.all(
    (json.materials ?? []).map(async (definition) => {
      const pbr = definition.pbrMetallicRoughness ?? {};
      const [map, normalMap, roughnessMap] = await Promise.all([
        pbr.baseColorTexture ? textureOf(pbr.baseColorTexture.index, true) : Promise.resolve(null),
        definition.normalTexture
          ? textureOf(definition.normalTexture.index, false)
          : Promise.resolve(null),
        pbr.metallicRoughnessTexture
          ? textureOf(pbr.metallicRoughnessTexture.index, false)
          : Promise.resolve(null),
      ]);
      const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
      const material = new MeshStandardMaterial({
        color: new Color().setRGB(factor[0] ?? 1, factor[1] ?? 1, factor[2] ?? 1),
        metalness: pbr.metallicFactor ?? 1,
        roughness: pbr.roughnessFactor ?? 1,
        map,
        normalMap,
        roughnessMap,
        metalnessMap: roughnessMap,
        alphaTest: definition.alphaMode === "MASK" ? (definition.alphaCutoff ?? 0.5) : 0,
        side: definition.doubleSided ? DoubleSide : FrontSide,
      });
      if (definition.normalTexture?.scale !== undefined)
        material.normalScale.setScalar(definition.normalTexture.scale);
      material.name = definition.name ?? "";
      return material;
    }),
  );
  const scene = new Scene();
  scene.name = path.basename(rel);
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
  const visit = (nodeIndex: number, parentMatrix: Matrix4, parent: Group | Scene) => {
    const node = json.nodes?.[nodeIndex];
    if (!node) throw new Error(`SeedThree model ${rel} has a missing node ${nodeIndex}`);
    const world = parentMatrix.clone().multiply(makeNodeMatrix(node));
    const group = new Group();
    group.name = node.name ?? "";
    parent.add(group);
    if (node.mesh !== undefined) {
      const meshDefinition = json.meshes?.[node.mesh];
      if (!meshDefinition)
        throw new Error(`SeedThree model ${rel} has a missing mesh ${node.mesh}`);
      for (const primitive of meshDefinition.primitives) {
        const geometry = new BufferGeometry();
        for (const [name, accessorIndex] of Object.entries(primitive.attributes)) {
          const accessor = readAccessor(parsed, accessorIndex);
          const attribute = new BufferAttribute(
            accessor.array as never,
            accessor.components,
            accessor.normalized,
          );
          geometry.setAttribute(GLTF_ATTRIBUTES[name] ?? name, attribute);
        }
        if (primitive.indices !== undefined) {
          const indices = readAccessor(parsed, primitive.indices);
          geometry.setIndex(new BufferAttribute(indices.array as never, 1));
        }
        geometry.applyMatrix4(world);
        const material = materials[primitive.material ?? 0] ?? new MeshStandardMaterial();
        const mesh = new Mesh(geometry, material);
        mesh.name = node.name ?? meshDefinition.name ?? "";
        group.add(mesh);
      }
    }
    for (const child of node.children ?? []) visit(child, world, group);
  };
  const identity = new Matrix4();
  for (const root of roots) visit(root, identity, scene);
  scene.updateMatrixWorld(true);
  return { scene };
}

/** The donor file list a species needs, separated into required, optional and withheld paths. */
export interface ISeedThreeAssetPlan {
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly withheld: readonly { readonly rel: string; readonly reason: string }[];
}

function mapFiles(dir: "bark" | "leaves", file: string, suffixes: readonly string[]): string[] {
  const base = file.replace(/(_albedo)?\.png$/u, "");
  return [`${dir}/${file}`, ...suffixes.map((suffix) => `${dir}/${base}_${suffix}.png`)];
}

export function seedThreeAssetPlan(
  species: {
    readonly bark: string;
    readonly leaf: string;
    readonly corkBark?: string;
    readonly thatchBark?: string;
    readonly headBark?: string;
    readonly cactus?: boolean;
    readonly bloomMesh?: string;
    readonly fruit?: { readonly mesh?: string; readonly atlas?: boolean } | false;
    readonly foliage?: { readonly bunchMesh?: string } | false;
  },
  options: { readonly fruit?: "auto" | boolean } = {},
): ISeedThreeAssetPlan {
  const required = new Set<string>();
  const optional = new Set<string>();
  const withheld: { rel: string; reason: string }[] = [];
  for (const file of mapFiles("bark", species.bark, ["normal", "roughness"])) required.add(file);
  for (const file of mapFiles("leaves", species.leaf, ["normal", "roughness", "translucency"]))
    required.add(file);
  const leafBase = species.leaf.replace(/(_albedo)?\.png$/u, "");
  optional.add(`leaves/${leafBase}_dry_albedo.png`);
  optional.add(`leaves/${leafBase}_dryest_albedo.png`);
  if (species.cactus && species.corkBark)
    for (const file of mapFiles("bark", species.corkBark, ["normal", "roughness", "height"]))
      required.add(file);
  if (species.thatchBark) {
    for (const file of mapFiles("bark", species.thatchBark, ["normal"])) required.add(file);
    optional.add(`bark/${species.thatchBark.replace(/(_albedo)?\.png$/u, "")}_roughness.png`);
    if (species.headBark)
      for (const file of mapFiles("bark", species.headBark, ["normal", "roughness"]))
        required.add(file);
  }
  const fruitMesh = species.fruit && "mesh" in species.fruit ? species.fruit.mesh : undefined;
  const bunchMesh =
    species.foliage && "bunchMesh" in species.foliage ? species.foliage.bunchMesh : undefined;
  const modelMesh = fruitMesh ?? bunchMesh;
  const mode = options.fruit ?? "auto";
  if (mode !== false && modelMesh) {
    const rel = `fruits/${modelMesh}`;
    const reason = seedThreeWithheldAssets[rel];
    if (reason) {
      if (mode === true) throw new Error(`SeedThree asset "${rel}" is withheld: ${reason}`);
      withheld.push({ rel, reason });
    } else required.add(rel);
  }
  if (species.bloomMesh) required.add(`fruits/${species.bloomMesh}`);
  return {
    required: [...required],
    optional: [...optional].filter((rel) => !required.has(rel)),
    withheld,
  };
}

/** Verify every required donor map/model is present before allowing the donor loader to swallow ENOENT. */
export async function requireSeedThreeAssets(
  reader: ISeedThreeAssetReader,
  files: readonly string[],
): Promise<void> {
  const missing: string[] = [];
  await Promise.all(
    files.map(async (rel) => {
      if (!(await reader.has(rel))) missing.push(rel);
    }),
  );
  if (missing.length > 0)
    throw new Error(
      `SeedThree assets missing from ${reader.provider}: ${missing.sort().join(", ")}. Prepare them with scripts/prepare-seedthree-assets.ts.`,
    );
}

/**
 * Whether a usable prepared SeedThree asset source is reachable, and why not when it is missing.
 * @constraint resolves with available: false and the error instead of throwing; bakeSeedThree itself throws without assets
 * @situation check that the SeedThree plant textures are prepared before baking a tree
 * @requires npm i -D @threenative/procedural-environment
 * @example const { available, error } = await seedThreeAssetsAvailable();
 */
export async function seedThreeAssetsAvailable(options: ISeedThreeReaderOptions = {}): Promise<{
  readonly available: boolean;
  readonly provider?: string;
  readonly error?: string;
}> {
  try {
    const reader = await openSeedThreeAssets(options);
    return { available: true, provider: reader.provider };
  } catch (error) {
    return { available: false, error: error instanceof Error ? error.message : String(error) };
  }
}
