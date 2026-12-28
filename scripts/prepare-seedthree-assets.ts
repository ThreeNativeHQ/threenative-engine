/**
 * Prepare SeedThree's donor textures and fruit models for local bakes and for the Cloudflare shared
 * library. Asset binaries are never committed: this reads a pinned donor checkout (MIT code, CC0 /
 * donor-generated assets) and writes a compressed gzip JSON bundle (WebP textures + WebP-packed
 * glass/fruit GLBs) plus the tracked manifest.
 *
 *   pnpm tsx scripts/prepare-seedthree-assets.ts --donor <SeedThree checkout>
 *   pnpm tsx scripts/prepare-seedthree-assets.ts --donor <SeedThree checkout> --out /tmp/seedthree-assets
 *
 * Publication to the shared library is a separate, approval-gated step: upload the bundle to the
 * public asset store and set `seedThreeSharedBundleUrl` (or TN_SEEDTHREE_ASSETS_URL) to its
 * `/api/assets/public/<id>/members/0` URL.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { seedThreeAssetPlan } from "../packages/procedural-environment/src/seedthree-assets.js";
import { seedThreeSpecies } from "../packages/procedural-environment/src/seedthree.js";
import { SPECIES } from "../packages/procedural-environment/vendor/seedthree/bake-api.js";

interface IGlbImage {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly source: string;
}

interface IGlbJson {
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { byteLength: number }[];
  images?: { bufferView?: number; mimeType?: string; uri?: string }[];
  textures?: { source?: number; sampler?: number }[];
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const req = createRequire(path.join(repo, "packages/procedural-environment/package.json"));
// sharp is a dependency of @threenative/procedural-environment, not the repo root.
const sharp = req("sharp") as typeof import("sharp");
const args = process.argv.slice(2);
function arg(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const donor = path.resolve(arg("donor") ?? process.env.SEEDTHREE_DONOR ?? "");
if (!arg("donor") && !process.env.SEEDTHREE_DONOR)
  throw new Error("--donor <SeedThree checkout> or SEEDTHREE_DONOR is required");
const out = path.resolve(
  arg("out") ?? path.join(repo, "packages/procedural-environment/.seedthree-assets"),
);
const manifestPath = path.resolve(
  arg("manifest") ??
    path.join(repo, "packages/procedural-environment/LICENSES/seedthree-assets.json"),
);

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function parseGlb(bytes: Buffer): {
  json: IGlbJson;
  bin: Buffer;
  chunks: { type: number; data: Buffer }[];
} {
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2)
    throw new Error("not a glTF 2.0 GLB");
  let offset = 12;
  let json: IGlbJson | undefined;
  let bin = Buffer.alloc(0);
  const chunks: { type: number; data: Buffer }[] = [];
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8")) as IGlbJson;
    else {
      chunks.push({ type, data });
      if (type === 0x004e4942) bin = data;
    }
    offset = offset + 8 + length + ((4 - (length % 4)) % 4);
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { json, bin, chunks };
}

function packGlbJson(json: IGlbJson, bin: Buffer): Buffer {
  let text = Buffer.from(JSON.stringify(json), "utf8");
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const total = 12 + 8 + text.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(text.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, text, binHeader, bin]);
}

/** Re-encode a donor fruit/bloom GLB's embedded images as WebP, keeping its geometry untouched. */
async function optimizeGlb(bytes: Buffer): Promise<Buffer> {
  const { json, bin, chunks } = parseGlb(bytes);
  if (chunks.length !== 1) return bytes;
  const replaced = new Map<number, Buffer>();
  await Promise.all(
    (json.images ?? []).map(async (image, index) => {
      const viewIndex = image.bufferView;
      if (viewIndex === undefined) return;
      const view = json.bufferViews?.[viewIndex];
      if (!view) return;
      const start = view.byteOffset ?? 0;
      const original = bin.subarray(start, start + view.byteLength);
      const webp = await sharp(original, { limitInputPixels: 4096 * 4096 })
        .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
        .webp({ alphaQuality: 100, effort: 4, quality: 78, smartSubsample: true })
        .toBuffer();
      if (webp.length < original.length) {
        replaced.set(viewIndex, webp);
        image.mimeType = "image/webp";
      }
      void index;
    }),
  );
  if (replaced.size === 0) return bytes;
  const views: Buffer[] = [];
  let offset = 0;
  (json.bufferViews ?? []).forEach((view, index) => {
    const start = view.byteOffset ?? 0;
    const data = replaced.get(index) ?? bin.subarray(start, start + view.byteLength);
    view.byteOffset = offset;
    view.byteLength = data.length;
    const pad = (4 - (data.length % 4)) % 4;
    views.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
  });
  if (json.buffers?.[0]) json.buffers[0].byteLength = offset;
  return packGlbJson(json, Buffer.concat(views));
}

async function encodeWebp(bytes: Buffer, rel: string): Promise<Buffer> {
  const normal = /_(normal|height)\.(png|webp)$/i.test(rel);
  return await sharp(bytes, { limitInputPixels: 4096 * 4096 })
    .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
    .webp({
      alphaQuality: 100,
      effort: 4,
      quality: normal ? 80 : 78,
      smartSubsample: !normal,
    })
    .toBuffer();
}

interface IManifestFile {
  readonly rel: string;
  readonly source: string;
  readonly kind: "texture" | "model";
  readonly donorBytes: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly donorSha256: string;
}

interface IPendingFile {
  readonly rel: string;
  readonly sourceRel: string;
  readonly donorPath: string;
  readonly data: Buffer;
  readonly manifest: IManifestFile;
}

const files: IPendingFile[] = [];
const withheld: { rel: string; reason: string }[] = [];
const seen = new Set<string>();
const missingOptional: string[] = [];

for (const [key, species] of Object.entries(SPECIES)) {
  const plan = seedThreeAssetPlan(species);
  withheld.push(...plan.withheld);
  for (const rel of [...plan.required, ...plan.optional]) {
    if (seen.has(rel)) continue;
    seen.add(rel);
    const sourcePath = path.join(donor, "assets", rel);
    const info = await stat(sourcePath).catch(() => null);
    if (!info) {
      if (plan.required.includes(rel))
        throw new Error(`SeedThree donor ${key}: required asset missing: ${sourcePath}`);
      missingOptional.push(rel);
      continue;
    }
    const donorBytes = await readFile(sourcePath);
    const isModel = rel.endsWith(".glb");
    const outRel = isModel ? rel : rel.replace(/\.png$/u, ".webp");
    const data = isModel ? await optimizeGlb(donorBytes) : await encodeWebp(donorBytes, rel);
    files.push({
      rel: outRel,
      sourceRel: rel,
      donorPath: sourcePath,
      data,
      manifest: {
        rel: outRel,
        source: `assets/${rel}`,
        kind: isModel ? "model" : "texture",
        donorBytes: donorBytes.byteLength,
        bytes: data.byteLength,
        sha256: sha256(data),
        donorSha256: sha256(donorBytes),
      },
    });
  }
}

files.sort((a, b) => a.rel.localeCompare(b.rel));
const map: Record<string, string> = {};
for (const file of files) map[file.rel] = file.data.toString("base64");
const bundle = gzipSync(Buffer.from(JSON.stringify({ version: 1, files: map })), { level: 9 });
await mkdir(out, { recursive: true });
await writeFile(path.join(out, "bundle.json.gz"), bundle);

const speciesStatus = seedThreeSpecies().map((info) => ({
  key: info.key,
  name: info.name,
  latin: info.latin,
  biome: info.biome,
  generator: info.generator,
  materialSlots: info.materialSlots,
  fruitWithheld: info.fruitWithheld,
  fruitInLeafAtlas: info.fruitInLeafAtlas,
}));
const manifest = {
  version: 1,
  donor: {
    repository: "https://github.com/SkyeShark/SeedThree",
    revision: "da12dcc8432317151e00285afe4dbd94620bd271",
    codeLicense: "MIT",
    assetNotes:
      "Textures are CC0/public-domain photographs or donor-generated OpenAI Codex imagegen/Blender Cycles bakes; see LICENSES/seedthree.md. Apple and cherry fruit models are withheld (unresolved AI-generated asset rights).",
  },
  publication: {
    status: "pending_approval",
    sharedLibraryBundleUrl: null,
    bundleFormat:
      "gzip JSON map of relative path -> base64 WebP/GLB (Cloudflare shared-library member 0)",
    compression:
      "textures downscaled to <=512 px WebP (albedo/roughness/translucency q78, normal/height q80, alpha 100); fruit/bloom GLB images <=1024 px q78",
    bundleBytes: bundle.byteLength,
    bundleSha256: sha256(bundle),
    localBundle: "packages/procedural-environment/.seedthree-assets/bundle.json.gz (git-ignored)",
  },
  withheld,
  missingOptional: missingOptional.sort(),
  species: speciesStatus,
  files: files.map((file) => file.manifest),
};
await mkdir(path.dirname(manifestPath), { recursive: true });
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const donorTotal = files.reduce((sum, file) => sum + file.manifest.donorBytes, 0);
const packedTotal = files.reduce((sum, file) => sum + file.manifest.bytes, 0);
console.info(
  `SeedThree assets: ${files.length} files, donor ${(donorTotal / 1e6).toFixed(1)} MB -> ` +
    `${(packedTotal / 1e6).toFixed(1)} MB packed, bundle ${(bundle.byteLength / 1e6).toFixed(1)} MB; ` +
    `${withheld.length} withheld (${withheld.map((entry) => entry.rel).join(", ")}); ` +
    `${missingOptional.length} optional donor maps absent; ` +
    `bundle ${path.join(out, "bundle.json.gz")}; manifest ${manifestPath}`,
);
