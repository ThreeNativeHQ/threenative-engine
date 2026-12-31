/**
 * PRD-1055. Puts NVIDIA's SimReady props (CC BY 4.0) into the shared Cloudflare asset catalog.
 *
 *   pnpm tsx scripts/simready/seed.ts --packages <list.json> --out <dir>           # build the GLBs only
 *   pnpm tsx scripts/simready/seed.ts … --build --studio <checkout>                # build, draw, cook; store in out
 *   OPS_TOKEN=… pnpm tsx scripts/simready/seed.ts … --upload                       # upload what --build stored
 *   OPS_TOKEN=… pnpm tsx scripts/simready/seed.ts … --studio <checkout> --yes      # build and upload in one pass
 *   … --every 45      # one package in 45, a pilot across every category
 *   … --shard 0/4     # one of four processes (the cook cache is per process, so shards, not threads)
 *
 * Files and descriptions come from NVIDIA: the packages from the Hugging Face dataset at a pinned
 * revision, the captions and tags from SimReady Central's search API. Per package: download, convert
 * with Blender (`convert.py`), shrink, draw the preview, cook, upload. A slug already in the public
 * catalog is skipped, so a stopped run resumes. `--build` holds no token, so the slow half can run on
 * another machine and the desktop only uploads what it stored.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { type Document, NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import {
  type AssetPipeline,
  type ICookedBundle,
  cookModel,
  uploadCooked,
} from "../lib/cook-model.js";
import { type IModelPreview, openModelPreview } from "../lib/model-preview.js";

const DATASET = "nvidia/simready-assets";
const HUB = "https://huggingface.co";
const CENTRAL = "https://nvidia-simready-central.hf.space/search";
const CATALOG = "https://gateway.threenative.com/api/assets/public/catalog.json";
const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
const TEXTURE_EDGE = 1024;
const MAX_TRIANGLES = 50_000;
/** How far a simplified surface may move, as a share of the mesh's size. The cap yields to it. */
const SIMPLIFY_ERROR = 0.002;
const MAX_BYTES = 25 * 1024 * 1024;
/**
 * SHA-256 of `convert.py`, written into every built row: a stored result from another converter stands
 * unless its glass came out opaque (PRD-1055 glass).
 */
const CONVERTER = createHash("sha256")
  .update(readFileSync(fileURLToPath(new URL("./convert.py", import.meta.url))))
  .digest("hex");
const run = promisify(execFile);

export interface ISimReadyItem {
  readonly package: string;
  readonly revision: string;
  /** The stage to open, relative to the package. */
  readonly entry: string;
  /** SimReady Central's image analysis: caption, object_type, tags, queries, environment, … */
  readonly facts: Readonly<Record<string, readonly string[]>>;
}

interface ICentralRow {
  readonly url: string;
  readonly vision_generated_metadata?: Record<string, { name: string; value_text: string[] }[]>;
}

/** `…/datasets/nvidia/simready-assets/blob/<revision>/<package>/<entry>` and its image analysis. */
export function simReadyItem(row: ICentralRow): ISimReadyItem | undefined {
  const at = /\/simready-assets\/blob\/([0-9a-f]{40})\/([\w.-]+)\/(.+\.usd[ac]?)$/u.exec(row.url);
  if (!at?.[1] || !at[2] || !at[3] || at[3].split("/").includes("..")) return undefined;
  const facts = Object.fromEntries(
    Object.values(row.vision_generated_metadata ?? {})
      .flat()
      .map(({ name, value_text }) => [name, value_text]),
  );
  return facts.caption?.[0] === undefined
    ? undefined
    : { entry: at[3], facts, package: at[2], revision: at[1] };
}

const slugOfPackage = (pkg: string): string =>
  `simready-${pkg
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "")}`.slice(0, 64);
export const slugOf = (item: ISimReadyItem): string => slugOfPackage(item.package);

/** `handTool_socket_a01` → `Hand Tool`: NVIDIA's own first grouping. */
const categoryOf = (item: ISimReadyItem): string =>
  (item.package.split("_")[0] ?? "")
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/^./u, (first) => first.toUpperCase());

/**
 * The material NVIDIA's glass carries (`m_trans__…`), when the GLB still draws it opaque. The glass lives
 * in the OmniGlass MDL and UsdPreviewSurface opacity stays 1, so a converter that only reads that surface
 * writes an opaque white material: the upload refuses it (PRD-1055 glass).
 */
export function opaqueGlassMaterial(glb: Uint8Array): string | undefined {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (glb.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error("the GLB's first chunk is not JSON");
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as {
    materials?: { alphaMode?: string; name?: string }[];
  };
  return (json.materials ?? []).find(
    (material) =>
      typeof material.name === "string" &&
      /^m_trans__/u.test(material.name) &&
      (material.alphaMode ?? "OPAQUE") === "OPAQUE",
  )?.name;
}

/** Caption, then the facts a chooser needs. The catalog has no metadata columns, so search reads them here. */
export function promptOf(item: ISimReadyItem, size: readonly number[], triangles: number): string {
  const { facts } = item;
  const list = (name: string) => (facts[name] ?? []).join(", ");
  const meta = [
    categoryOf(item),
    "simready",
    `${size.map((edge) => Number(edge.toPrecision(3))).join(" x ")} m`,
    `${triangles} triangles`,
    list("materials"),
    list("colors"),
    list("environment"),
    list("state"),
    "realistic",
  ].filter(Boolean);
  return `${facts.caption?.[0]} (${meta.join("; ").replace(/[()]/gu, "")})`.slice(0, 600);
}

/** Up to 200 characters of distinct search words the prompt does not already hold, best source first. */
export function tagsOf(item: ISimReadyItem, prompt: string): string {
  const { facts } = item;
  const held = new Set(prompt.toLowerCase().match(/[a-z0-9]+/gu));
  const sources = ["object_type", "tags", "queries", "physical_attributes", "visible_text"];
  let out = "nvidia";
  for (const word of sources
    .flatMap((name) => facts[name] ?? [])
    .flatMap((text) => text.toLowerCase().match(/[a-z0-9]{2,}/gu) ?? [])) {
    if (held.has(word) || out.length + 1 + word.length > 200) continue;
    held.add(word);
    out += ` ${word}`;
  }
  return out;
}

/** Hugging Face rate-limits anonymous pulls per address; the machine's token lifts that limit. */
const huggingFaceToken = (() => {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN;
  try {
    return readFileSync(path.join(homedir(), ".cache/huggingface/token"), "utf8").trim();
  } catch {
    return "";
  }
})();

/** Hugging Face answers 429 and names its wait when a whole queue pulls packages at once. */
async function huggingFace(url: string): Promise<Response> {
  const headers = huggingFaceToken ? { authorization: `Bearer ${huggingFaceToken}` } : undefined;
  for (let attempt = 0; ; attempt += 1) {
    const reply = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
    if (reply.status !== 429 || attempt >= 4) return reply;
    const wait = Number(reply.headers.get("retry-after") ?? 30) * 1000;
    await reply.arrayBuffer().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, wait + 1000));
  }
}

const json = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const reply = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  if (!reply.ok)
    throw new Error(
      `${new URL(url).pathname}: ${reply.status} ${(await reply.text()).slice(0, 200)}`,
    );
  return (await reply.json()) as T;
};

async function index(): Promise<ISimReadyItem[]> {
  const items = new Map<string, ISimReadyItem>();
  for (let offset = 0; ; offset += 500) {
    const rows = await json<ICentralRow[]>(CENTRAL, {
      body: JSON.stringify({
        file_extension_include: "usd,usda,usdc",
        filter_url_regexp: `.*datasets/${DATASET}/.*`,
        limit: 500,
        offset,
        return_vision_generated_metadata: true,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    for (const row of rows) {
      const item = simReadyItem(row);
      if (item) items.set(item.package, item);
    }
    if (rows.length < 500) break;
  }
  return [...items.values()].sort((a, b) => (a.package < b.package ? -1 : 1));
}

async function download(item: ISimReadyItem, into: string): Promise<void> {
  const at = `${item.revision}/${item.package}`;
  const tree = await huggingFace(`${HUB}/api/datasets/${DATASET}/tree/${at}?recursive=true`);
  if (!tree.ok) throw new Error(`${item.package}: tree ${tree.status}`);
  const files = (await tree.json()) as { type: string; path: string }[];
  const wanted = files.filter(
    ({ path: file, type }) =>
      type === "file" && !file.includes("/.thumbs/") && !file.split("/").includes(".."),
  );
  await Promise.all(
    wanted.map(async ({ path: file }) => {
      const url = `${HUB}/datasets/${DATASET}/resolve/${item.revision}/${file.split("/").map(encodeURIComponent).join("/")}`;
      const reply = await huggingFace(url);
      if (!reply.ok) throw new Error(`${file}: ${reply.status}`);
      const to = path.join(into, file);
      await mkdir(path.dirname(to), { recursive: true });
      await writeFile(to, Buffer.from(await reply.arrayBuffer()));
    }),
  );
}

function trianglesOf(document: Document): number {
  let total = 0;
  document
    .getRoot()
    .listScenes()[0]
    ?.traverse((node) => {
      for (const part of node.getMesh()?.listPrimitives() ?? [])
        total += (part.getIndices() ?? part.getAttribute("POSITION"))?.getCount() ?? 0;
    });
  return total / 3;
}

/** The pinned Hugging Face package page a row names as its source. */
export const sourceUrlOf = (item: ISimReadyItem): string =>
  `${HUB}/datasets/${DATASET}/tree/${item.revision}/${item.package}`;

export const creditOf = (item: ISimReadyItem): string =>
  `"${item.facts.caption?.[0]}" (${item.package}) by NVIDIA, SimReady Assets, licensed under CC BY 4.0 (${LICENSE_URL}). Source: ${sourceUrlOf(item)}. Modified by ThreeNative: converted from OpenUSD to GLB, textures resized to at most ${TEXTURE_EDGE} px, dense meshes simplified, physics data removed. NVIDIA does not endorse this copy.`;

async function build(item: ISimReadyItem, sharp: unknown) {
  const work = await mkdtemp(path.join(tmpdir(), "tn-simready-"));
  try {
    await download(item, work);
    const raw = path.join(work, "raw.glb");
    const convert = fileURLToPath(new URL("convert.py", import.meta.url));
    const entry = path.join(work, item.package, item.entry);
    await run(
      "blender",
      ["-b", "-t", "2", "--python-exit-code", "1", "-P", convert, "--", entry, raw],
      {
        maxBuffer: 1 << 26,
        timeout: 180_000,
      },
    );
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const document = await io.read(raw);
    document.setLogger({ debug() {}, error: console.error, info() {}, warn() {} });
    const source = trianglesOf(document);
    await document.transform(dedup(), prune());
    if (source > MAX_TRIANGLES)
      await document.transform(
        weld(),
        simplify({
          error: SIMPLIFY_ERROR,
          ratio: MAX_TRIANGLES / source,
          simplifier: MeshoptSimplifier,
        }),
      );
    await document.transform(
      textureCompress({
        encoder: sharp,
        quality: 90,
        resize: [TEXTURE_EDGE, TEXTURE_EDGE],
        targetFormat: "webp",
      }),
    );
    document.getRoot().getAsset().copyright = creditOf(item);
    const scene = document.getRoot().listScenes()[0];
    if (!scene) throw new Error("the GLB holds no scene");
    const { max, min } = getBounds(scene);
    const license = await readFile(path.join(work, item.package, ".metadata/LICENSE.txt"));
    if (!license.toString("utf8").startsWith("Attribution 4.0 International"))
      throw new Error("the package's license is not CC BY 4.0");
    return {
      glb: await io.writeBinary(document),
      license,
      size: max.map((edge, axis) => edge - (min[axis] ?? 0)),
      source,
      triangles: trianglesOf(document),
    };
  } finally {
    await rm(work, { force: true, recursive: true });
  }
}

/** What `--build` stores for one slug: the row `--upload` sends, plus the files beside it. */
export interface ISeedRow {
  readonly bytes: number;
  /** SHA-256 of the `convert.py` that built this GLB. */
  readonly converter: string;
  readonly credit: string;
  /** The generation of files this manifest publishes: `<slug>.<generation>.*`. */
  readonly generation?: string;
  /** The package's `LICENSE.txt`, base64. */
  readonly licenseBase64: string;
  readonly package: string;
  readonly prompt: string;
  readonly slug: string;
  readonly source: number;
  readonly sourceUrl: string;
  readonly tags: string;
  readonly triangles: number;
}
interface IOperator {
  readonly target: string;
  readonly token: string;
}

/** The stored file of one slug: `<out>/<slug><extension>`. */
const stored = (out: string, slug: string, extension: string): string =>
  path.join(out, `${slug}${extension}`);

/** One generation of a slug's files: `<out>/<slug>.<generation><extension>`; legacy rows have none. */
const generated = (
  out: string,
  slug: string,
  generation: string | undefined,
  extension: string,
): string =>
  generation === undefined
    ? stored(out, slug, extension)
    : path.join(out, `${slug}.${generation}${extension}`);

/** The cooked entries, then the row with its license text, credit and provenance. */
async function uploadRow(
  row: ISeedRow,
  {
    glb,
    picture,
    cooked,
  }: {
    readonly glb: Uint8Array;
    readonly picture: Uint8Array;
    readonly cooked: readonly ICookedBundle[];
  },
  { target, token }: IOperator,
): Promise<string> {
  const glass = opaqueGlassMaterial(glb);
  if (glass !== undefined)
    throw new Error(
      `${row.slug}: ${glass} is opaque; rebuild it with the glass converter (PRD-1055)`,
    );
  await uploadCooked(row.slug, cooked, target, token, fetch);
  const base64 = (data: Uint8Array | string) => Buffer.from(data).toString("base64");
  const reply = await json<{ id: string }>(`${target}/ops/asset-cache/public`, {
    body: JSON.stringify({
      author: "NVIDIA (SimReady Assets)",
      companions: {
        members: [
          { base64: row.licenseBase64, path: "LICENSE.txt", role: "license" },
          { base64: base64(`${row.credit}\n`), path: "CREDITS.txt", role: "attachment" },
        ],
        provenance: {
          author: "NVIDIA",
          importer: { name: "threenative simready seeder" },
          license: { name: "CC-BY-4.0", url: LICENSE_URL },
          nativeId: row.package,
          provider: "huggingface",
          sourceUrl: row.sourceUrl,
        },
      },
      glbBase64: base64(glb),
      license: "CC-BY-4.0",
      origin: "custom",
      previewBase64: base64(picture),
      prompt: row.prompt,
      slug: row.slug,
      tags: row.tags,
      type: "model",
    }),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    method: "POST",
  });
  return reply.id;
}

/** Uploads what `--build` stored for one slug: its cooked entries, then the row. */
async function uploadStored(out: string, row: ISeedRow, operator: IOperator): Promise<string> {
  const [glb, picture, cooked] = await Promise.all([
    readFile(generated(out, row.slug, row.generation, ".glb")),
    readFile(generated(out, row.slug, row.generation, ".png")),
    readFile(generated(out, row.slug, row.generation, ".cook.json"), "utf8").then(
      (text) => JSON.parse(text) as ICookedBundle[],
    ),
  ]);
  return uploadRow(row, { cooked, glb, picture }, operator);
}

/** Uploads every row `--build` stored in `out` that is not live yet, and stores nothing itself. */
async function uploadBuilds(
  out: string,
  operator: IOperator,
  replace: boolean,
  packages: string | undefined,
): Promise<void> {
  const names = (await readdir(out))
    .filter((name) => name.endsWith(".json") && !name.endsWith(".cook.json"))
    .sort();
  const live = new Set(
    (await json<{ items: { slug: string }[] }>(CATALOG)).items.map(({ slug }) => slug),
  );
  // `--replace --packages <file>` re-seeds just those rows, live or not: the gateway swaps by slug.
  const only = packages
    ? new Set((JSON.parse(await readFile(packages, "utf8")) as string[]).map(slugOfPackage))
    : undefined;
  let uploaded = 0;
  let failed = 0;
  const fail = (slug: string, error: unknown) => {
    failed += 1;
    console.error(
      `FAIL ${slug}: ${error instanceof Error ? error.message.slice(0, 400) : String(error)}`,
    );
  };
  if (replace && only !== undefined) {
    // Every requested slug is checked and uploaded from one manifest read: a missing or stale bundle fails.
    for (const slug of [...only].sort()) {
      try {
        const row = JSON.parse(
          await readFile(stored(out, slug, ".json"), "utf8").catch(() => {
            throw new Error("no stored bundle to replace the live row with");
          }),
        ) as ISeedRow;
        if (row.converter !== CONVERTER)
          throw new Error("no bundle built by the current converter to replace the live row with");
        const id = await uploadStored(out, row, operator);
        uploaded += 1;
        console.info(`[${uploaded + failed}/${only.size}] ${slug} ${id}`);
      } catch (error) {
        fail(slug, error);
      }
    }
    console.info(`uploaded ${uploaded}, ${failed} failed of ${only.size} rows in ${out}`);
    if (failed > 0) process.exitCode = 1;
    return;
  }
  for (const name of names) {
    const row = JSON.parse(await readFile(path.join(out, name), "utf8")) as ISeedRow;
    if (only !== undefined && !only.has(row.slug)) continue;
    if (live.has(row.slug)) continue;
    if (!(await isStored(out, row.slug))) continue;
    try {
      const id = await uploadStored(out, row, operator);
      uploaded += 1;
      console.info(`[${uploaded + failed}/${names.length}] ${row.slug} ${id}`);
    } catch (error) {
      fail(row.slug, error);
    }
  }
  console.info(`uploaded ${uploaded}, ${failed} failed of ${names.length} rows in ${out}`);
  if (failed > 0) process.exitCode = 1;
}

/** A `--build` run already finished this slug: its manifest points at a complete generation of files. */
export async function isStored(
  out: string,
  slug: string,
  requireCurrentConverter = false,
): Promise<boolean> {
  const row = JSON.parse(
    await readFile(stored(out, slug, ".json"), "utf8").catch(() => "null"),
  ) as { converter?: string; generation?: string } | null;
  if (row === null) return false;
  const files = [".png", ".glb", ".cook.json"].map((extension) =>
    generated(out, slug, row.generation, extension),
  );
  const present = await Promise.all(
    files.map((file) =>
      access(file).then(
        () => true,
        () => false,
      ),
    ),
  );
  if (!present.every(Boolean)) return false;
  if (row.converter === CONVERTER) return true;
  // `--replace` must not publish an older converter's GLB, even one whose glass looks fine.
  if (requireCurrentConverter) return false;
  // A result from an earlier converter stands unless its glass came out opaque: that one is rebuilt.
  return (
    opaqueGlassMaterial(await readFile(generated(out, slug, row.generation, ".glb"))) === undefined
  );
}

interface IStore {
  readonly cook: boolean;
  readonly out: string;
  readonly pipeline: AssetPipeline | undefined;
  readonly preview: IModelPreview;
  readonly sharp: unknown;
}

/** One package through build, preview and (unless a plain run) cook, its files written into `out`. */
async function storeOne(
  item: ISimReadyItem,
  { cook, out, pipeline, preview, sharp }: IStore,
): Promise<{
  readonly cooked: readonly ICookedBundle[];
  readonly glb: Uint8Array;
  readonly picture: Uint8Array;
  readonly row: ISeedRow;
}> {
  const slug = slugOf(item);
  const built = await build(item, sharp);
  const { glb, size, source, triangles } = built;
  if (glb.byteLength > MAX_BYTES) throw new Error(`${glb.byteLength} bytes is over 25 MB`);
  const picture = await preview.render(glb);
  if (!picture) throw new Error("no preview could be drawn");
  const prompt = promptOf(item, size, triangles);
  // Unique per attempt: a rebuild never writes into the generation the live manifest points at.
  const generation = randomBytes(8).toString("hex");
  const row: ISeedRow = {
    bytes: glb.byteLength,
    converter: CONVERTER,
    credit: creditOf(item),
    generation,
    licenseBase64: Buffer.from(built.license).toString("base64"),
    package: item.package,
    prompt,
    slug,
    source,
    sourceUrl: sourceUrlOf(item),
    tags: tagsOf(item, prompt),
    triangles,
  };
  // All files of one generation first, then the manifest rename publishes them atomically: an interrupted
  // rebuild never leaves a cook from other GLB bytes looking complete.
  await writeFile(generated(out, slug, generation, ".png"), picture);
  await writeFile(generated(out, slug, generation, ".glb"), glb);
  // One key: the cook a project with no Basis textures of its own reads. A project that ships its own
  // cooks the other key once on first use (PRD-1055).
  const cooked = cook ? await cookModel(slug, glb, { keys: "first", pipeline }) : [];
  if (cook) await writeFile(generated(out, slug, generation, ".cook.json"), JSON.stringify(cooked));
  const manifest = stored(out, slug, ".json");
  const temporary = `${manifest}.${generation}.tmp`;
  await writeFile(temporary, JSON.stringify(row));
  await rename(temporary, manifest);
  return { cooked, glb, picture, row };
}

/** CC BY grants no trademark right, so a prop that shows NVIDIA's own brand stays out. */
export const isBranded = (item: ISimReadyItem): boolean =>
  /nvidia/iu.test(Object.values(item.facts).flat().join(" "));

/** The packages this process builds: not branded, not live yet, its own share of the list. */
async function selection(values: {
  every: string;
  packages?: string | undefined;
  replace: boolean;
  shard: string;
}): Promise<ISimReadyItem[]> {
  const only = values.packages
    ? new Set(JSON.parse(await readFile(values.packages, "utf8")) as string[])
    : undefined;
  const [shard = 0, shards = 1] = values.shard.split("/").map(Number);
  const catalog = await json<{ items: { slug: string }[] }>(CATALOG);
  const live = new Set(catalog.items.map(({ slug }) => slug));
  return (await index())
    .filter((item) => (only?.has(item.package) ?? true) && !isBranded(item))
    .filter((_, at) => at % Number(values.every) === 0)
    .filter((_, at) => at % shards === shard)
    .filter((item) => values.replace || !live.has(slugOf(item)));
}

/** Loads a module from a checkout that installs it (Studio's `@threenative/assets`). */
async function checkoutModule(checkout: string, name: string): Promise<unknown> {
  const from = createRequire(path.resolve(checkout, "package.json"));
  const manifest = from.resolve(`${name}/package.json`);
  const { main: file } = JSON.parse(await readFile(manifest, "utf8")) as { main: string };
  return await import(pathToFileURL(path.join(path.dirname(manifest), file)).href);
}

interface ISettings {
  readonly buildOnly: boolean;
  readonly cook: boolean;
  readonly out: string;
  readonly pause: string | undefined;
  readonly pipeline: AssetPipeline | undefined;
  readonly replace: boolean;
  readonly target: string;
  readonly token: string;
  readonly uploadOnly: boolean;
  readonly values: {
    every: string;
    packages?: string | undefined;
    replace: boolean;
    shard: string;
  };
  readonly yes: boolean;
}

/** The command line, its required companions, and the cook pipeline when this run builds. */
async function settings(): Promise<ISettings> {
  const { values } = parseArgs({
    options: {
      build: { default: false, type: "boolean" },
      every: { default: "1", type: "string" },
      out: { type: "string" },
      packages: { type: "string" },
      pause: { type: "string" },
      replace: { default: false, type: "boolean" },
      shard: { default: "0/1", type: "string" },
      studio: { type: "string" },
      target: { default: "https://studio.threenative.com", type: "string" },
      upload: { default: false, type: "boolean" },
      yes: { default: false, type: "boolean" },
    },
  });
  const { out, studio, target, yes, build: buildOnly, upload: uploadOnly } = values;
  const replace = Boolean(values.replace);
  if (!out) throw new Error("--out <dir> is required");
  if (replace && values.packages === undefined)
    throw new Error("--replace needs --packages <file>: it selects those rows, live or not");
  if (yes && uploadOnly)
    throw new Error("--yes builds and uploads; --upload uploads only; pick one");
  const token = process.env.OPS_TOKEN ?? "";
  if ((yes || uploadOnly) && !token) throw new Error("--yes and --upload need OPS_TOKEN");
  if ((yes || buildOnly) && !studio)
    throw new Error("--build and --yes need --studio <checkout> for the cook pipeline");
  const pipeline = studio
    ? ((await checkoutModule(studio, "@threenative/assets")) as AssetPipeline)
    : undefined;
  return {
    buildOnly,
    cook: yes || buildOnly,
    out,
    pause: values.pause,
    pipeline,
    replace,
    target,
    token,
    uploadOnly,
    values,
    yes,
  };
}

async function main(): Promise<void> {
  const { buildOnly, cook, out, pause, pipeline, replace, target, token, uploadOnly, values, yes } =
    await settings();
  if (uploadOnly) return await uploadBuilds(out, { target, token }, replace, values.packages);
  const { default: sharp } = await import(
    pathToFileURL(
      createRequire(new URL("../../packages/assets/package.json", import.meta.url)).resolve(
        "sharp",
      ),
    ).href
  );
  const items = await selection(values);
  await mkdir(out, { recursive: true });
  await MeshoptSimplifier.ready;
  const preview = await openModelPreview();
  let failed = 0;
  try {
    for (const [at, item] of items.entries()) {
      // `--pause <file>`: the desktop stops between models while João plays (ctl.sh stop writes it).
      while (pause !== undefined && existsSync(pause))
        await new Promise((resolve) => setTimeout(resolve, 15_000));
      const slug = slugOf(item);
      const started = Date.now();
      try {
        if (buildOnly && (await isStored(out, slug, replace))) continue;
        const { cooked, glb, picture, row } = await storeOne(item, {
          cook,
          out,
          pipeline,
          preview,
          sharp,
        });
        const id = yes ? await uploadRow(row, { cooked, glb, picture }, { target, token }) : "";
        console.info(
          `[${at + 1}/${items.length}] ${slug} ${(glb.byteLength / 1e6).toFixed(2)} MB ${row.source}→${row.triangles} tris ${((Date.now() - started) / 1000).toFixed(1)}s ${id}`,
        );
      } catch (error) {
        failed += 1;
        console.error(
          `FAIL ${slug}: ${error instanceof Error ? error.message.slice(0, 400) : String(error)}`,
        );
      }
    }
  } finally {
    await preview.close();
  }
  console.info(
    `${yes ? "seeded" : buildOnly ? "built" : "dry run"}: ${items.length - failed} ok, ${failed} failed`,
  );
  if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
