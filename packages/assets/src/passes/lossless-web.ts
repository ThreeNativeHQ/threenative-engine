import type { GLTF } from "@gltf-transform/core";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import type { IAssetPass } from "../compile-types.js";
import { createGltfReader, readGltfDocument } from "../gltf-io.js";
import { packGlb, padded, unpackGlb } from "./shared-images.js";

const MESHOPT = "EXT_meshopt_compression";
const WEBP = "EXT_texture_webp";

function requireExtension(json: GLTF.IGLTF, name: string) {
  json.extensionsUsed ??= [];
  json.extensionsRequired ??= [];
  if (!json.extensionsUsed.includes(name)) json.extensionsUsed.push(name);
  if (!json.extensionsRequired.includes(name)) json.extensionsRequired.push(name);
}

export async function smallerWebP(bytes: Buffer) {
  const sharp = (await import("sharp")).default;
  const image = sharp(bytes);
  const meta = await image.metadata();
  if (meta.depth !== "uchar" || meta.hasProfile || meta.orientation || meta.pages) return;
  if (meta.width > 16383 || meta.height > 16383) return; // WebP dimension limit.
  const candidate = await image.webp({ lossless: true, exact: true }).toBuffer();
  if (candidate.length >= bytes.length) return;
  const pixels = (data: Buffer) => sharp(data).ensureAlpha().raw().toBuffer();
  if ((await pixels(bytes)).equals(await pixels(candidate))) return candidate;
}

async function packImage(json: GLTF.IGLTF, index: number, bytes: Buffer) {
  const image = json.images?.[index];
  if (image?.mimeType !== "image/png") return bytes;
  const textures = json.textures?.filter((t) => t.source === index);
  // A PNG can be the fallback of an authored WebP texture.
  if (!textures?.length || textures.some((t) => t.extensions?.[WEBP])) return bytes;
  const smaller = await smallerWebP(bytes);
  if (!smaller) return bytes;
  image.mimeType = "image/webp";
  for (const texture of textures) {
    texture.extensions ??= {};
    texture.extensions[WEBP] = { source: index };
    texture.source = undefined;
  }
  requireExtension(json, WEBP);
  return smaller;
}

function packView(
  view: GLTF.IBufferView,
  count: number,
  indices: boolean,
  bytes: Buffer,
  fallback: number,
) {
  const stride = view.byteStride ?? bytes.length / count;
  const valid = indices
    ? stride === 2 || stride === 4
    : stride >= 4 && stride <= 252 && stride % 4 === 0;
  if (!valid || stride * count !== bytes.length) return bytes;
  // TRIANGLES may cyclically rotate a face. INDICES preserves the exact sequence.
  const mode = indices ? "INDICES" : "ATTRIBUTES";
  const encoded = MeshoptEncoder.encodeGltfBuffer(bytes, count, stride, mode);
  if (encoded.length >= bytes.length) return bytes;
  const decoded = Buffer.alloc(bytes.length);
  MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, encoded, mode);
  if (!decoded.equals(bytes))
    throw new Error("TN_ASSETS_MODEL_DRIFT: Meshopt round trip changed a buffer view");
  view.extensions ??= {};
  view.extensions[MESHOPT] = {
    buffer: 0,
    byteOffset: view.byteOffset,
    byteLength: encoded.length,
    byteStride: stride,
    count,
    mode,
  };
  view.buffer = 1;
  view.byteOffset = fallback;
  return Buffer.from(encoded);
}

function viewBytes(view: GLTF.IBufferView, bin: Uint8Array, logicalPath: string) {
  const start = view.byteOffset ?? 0;
  if (
    view.buffer !== 0 ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(view.byteLength) ||
    view.byteLength <= 0 ||
    start + view.byteLength > bin.length
  )
    throw new Error(`TN_ASSETS_MODEL_UNREADABLE: invalid view in ${logicalPath}`);
  return Buffer.from(bin.buffer, bin.byteOffset + start, view.byteLength);
}

const supported = new Set([
  WEBP,
  "KHR_texture_transform",
  "KHR_mesh_quantization",
  "EXT_mesh_gpu_instancing",
  "KHR_materials_specular",
  "KHR_materials_emissive_strength",
  "KHR_materials_clearcoat",
  "KHR_materials_ior",
  "KHR_materials_unlit",
]);

function imagesByView(json: GLTF.IGLTF) {
  const images = new Map<number, number>();
  for (const [i, image] of (json.images ?? []).entries()) {
    if (image.bufferView === undefined) continue;
    // Shared image views must keep the original MIME type for every reference.
    images.set(image.bufferView, images.has(image.bufferView) ? -1 : i);
  }

  return images;
}

function supportsRepacking(json: GLTF.IGLTF) {
  // An unknown extension can own byte ranges outside the standard views.
  const extensions = [...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])];
  return (
    extensions.every((name) => supported.has(name)) &&
    json.buffers?.length === 1 &&
    !json.buffers[0]?.uri &&
    !json.images?.some((i) => i.uri)
  );
}

async function packViews(
  json: GLTF.IGLTF,
  views: GLTF.IBufferView[],
  source: Uint8Array,
  logicalPath: string,
) {
  const chunks: Buffer[] = [];
  let offset = 0;
  let fallback = 0;
  const indices = new Set(json.meshes?.flatMap((m) => m.primitives.map((p) => p.indices)));
  const accessors = new Map(json.accessors?.map((a, i) => [a.bufferView, i]));
  const images = imagesByView(json);
  let changed = false;
  for (const [index, view] of views.entries()) {
    const original = viewBytes(view, source, logicalPath);
    let bytes: Buffer = original;
    view.byteOffset = offset;
    const accessorIndex = accessors.get(index);
    const imageIndex = images.get(index);
    if (imageIndex !== undefined && accessorIndex === undefined) {
      bytes = await packImage(json, imageIndex, original);
      view.byteLength = bytes.length;
    } else if (accessorIndex !== undefined && imageIndex === undefined) {
      const count = json.accessors?.[accessorIndex]?.count ?? 0;
      bytes = packView(view, count, indices.has(accessorIndex), original, fallback);
      if (view.buffer === 1) fallback += Math.ceil(original.length / 4) * 4;
    }
    if (bytes !== original) changed = true;
    const chunk = padded(bytes, 0);
    chunks.push(chunk);
    offset += chunk.length;
  }
  return changed ? { data: Buffer.concat(chunks), fallback } : undefined;
}

async function packModel(input: Buffer, logicalPath: string) {
  if (!logicalPath.toLowerCase().endsWith(".glb")) return input;
  const { json, bin } = unpackGlb(input);
  if (!supportsRepacking(json)) return input;
  if (!bin || !json.bufferViews?.length) return input;
  // Preserve any additional application-specific GLB chunks.
  if (input.readUInt32LE(12) + 28 + bin.length !== input.length) return input;
  const buffer = json.buffers?.[0];
  if (!buffer || !json.buffers) return input;
  if (
    !Number.isSafeInteger(buffer.byteLength) ||
    buffer.byteLength < 1 ||
    buffer.byteLength > bin.length
  )
    throw new Error(`TN_ASSETS_MODEL_UNREADABLE: invalid buffer in ${logicalPath}`);
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const packed = await packViews(
    json,
    json.bufferViews,
    bin.subarray(0, buffer.byteLength),
    logicalPath,
  );
  if (!packed) return input;
  if (packed.fallback) {
    requireExtension(json, MESHOPT);
    json.buffers.push({
      byteLength: packed.fallback,
      extensions: { [MESHOPT]: { fallback: true } },
    });
  }
  buffer.byteLength = packed.data.length;
  const result = packGlb(json, packed.data);
  if (result.buffer.length >= input.length) return input;
  await readGltfDocument(await createGltfReader(result.buffer), result.buffer);
  return { buffer: result.buffer, entry: { extensions: result.extensionsUsed } };
}

/** Keep the source JSON graph and accessor order. Only the storage of whole views changes. */
export function losslessWebModelPass(): IAssetPass {
  return {
    name: "lossless-web-model",
    appliesTo: ["model"],
    cacheKey: "v1",
    needsRuntimeDecoder: true,
    apply: packModel,
  };
}
