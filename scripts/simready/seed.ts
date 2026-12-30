/**
 * PRD-1055. Puts NVIDIA's SimReady props (CC BY 4.0) into the shared Cloudflare asset catalog.
 *
 *   pnpm tsx scripts/simready/seed.ts --packages <list.json> --out <dir>           # build only, upload nothing
 *   OPS_TOKEN=… pnpm tsx scripts/simready/seed.ts … --studio <studio checkout> --yes
 *   … --every 45      # one package in 45, a pilot across every category
 *   … --shard 0/4     # one of four processes (the cook cache is per process, so shards, not threads)
 *
 * Files and descriptions come from NVIDIA: the packages from the Hugging Face dataset at a pinned
 * revision, the captions and tags from SimReady Central's search API. Per package: download, convert
 * with Blender (`convert.py`), shrink, draw the preview, cook, upload. A slug already in the public
 * catalog is skipped, so a stopped run resumes.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { type Document, NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import { type AssetPipeline, uploadCooks } from "../lib/cook-model.js";
import { openModelPreview } from "../lib/model-preview.js";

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

export const slugOf = (item: ISimReadyItem): string =>
  `simready-${item.package
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "")}`.slice(0, 64);

/** `handTool_socket_a01` → `Hand Tool`: NVIDIA's own first grouping. */
const categoryOf = (item: ISimReadyItem): string =>
  (item.package.split("_")[0] ?? "")
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/^./u, (first) => first.toUpperCase());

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
  const files = await json<{ type: string; path: string }[]>(
    `${HUB}/api/datasets/${DATASET}/tree/${at}?recursive=true`,
  );
  const wanted = files.filter(
    ({ path: file, type }) =>
      type === "file" && !file.includes("/.thumbs/") && !file.split("/").includes(".."),
  );
  await Promise.all(
    wanted.map(async ({ path: file }) => {
      const url = `${HUB}/datasets/${DATASET}/resolve/${item.revision}/${file.split("/").map(encodeURIComponent).join("/")}`;
      const reply = await fetch(url, { signal: AbortSignal.timeout(120_000) });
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

export const creditOf = (item: ISimReadyItem): string =>
  `"${item.facts.caption?.[0]}" (${item.package}) by NVIDIA, SimReady Assets, licensed under CC BY 4.0 (${LICENSE_URL}). Source: ${HUB}/datasets/${DATASET}/tree/${item.revision}/${item.package}. Modified by ThreeNative: converted from OpenUSD to GLB, textures resized to at most ${TEXTURE_EDGE} px, dense meshes simplified, physics data removed. NVIDIA does not endorse this copy.`;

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

interface IRow {
  readonly prompt: string;
  readonly slug: string;
  readonly tags: string;
}
interface IOperator {
  readonly pipeline: AssetPipeline | undefined;
  readonly target: string;
  readonly token: string;
}

/** The cooked entries, then the row with its license text, credit and provenance. */
async function upload(
  item: ISimReadyItem,
  { prompt, slug, tags }: IRow,
  { glb, license }: { readonly glb: Uint8Array; readonly license: Uint8Array },
  picture: Uint8Array,
  { pipeline, target, token }: IOperator,
): Promise<string> {
  // One key: the cook a project with no Basis textures of its own reads. A project that ships its own
  // cooks the other key once on first use (PRD-1055).
  await uploadCooks(slug, glb, target, token, fetch, { keys: "first", pipeline });
  const base64 = (data: Uint8Array | string) => Buffer.from(data).toString("base64");
  const reply = await json<{ id: string }>(`${target}/ops/asset-cache/public`, {
    body: JSON.stringify({
      author: "NVIDIA (SimReady Assets)",
      companions: {
        members: [
          { base64: base64(license), path: "LICENSE.txt", role: "license" },
          { base64: base64(`${creditOf(item)}\n`), path: "CREDITS.txt", role: "attachment" },
        ],
        provenance: {
          author: "NVIDIA",
          importer: { name: "threenative simready seeder" },
          license: { name: "CC-BY-4.0", url: LICENSE_URL },
          nativeId: item.package,
          provider: "huggingface",
          sourceUrl: `${HUB}/datasets/${DATASET}/tree/${item.revision}/${item.package}`,
        },
      },
      glbBase64: base64(glb),
      license: "CC-BY-4.0",
      origin: "custom",
      previewBase64: base64(picture),
      prompt,
      slug,
      tags,
      type: "model",
    }),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    method: "POST",
  });
  return reply.id;
}

/** CC BY grants no trademark right, so a prop that shows NVIDIA's own brand stays out. */
export const isBranded = (item: ISimReadyItem): boolean =>
  /nvidia/iu.test(Object.values(item.facts).flat().join(" "));

/** The packages this process builds: not branded, not live yet, its own share of the list. */
async function selection(values: {
  every: string;
  packages?: string | undefined;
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
    .filter((item) => !live.has(slugOf(item)));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      every: { default: "1", type: "string" },
      out: { type: "string" },
      packages: { type: "string" },
      shard: { default: "0/1", type: "string" },
      studio: { type: "string" },
      target: { default: "https://studio.threenative.com", type: "string" },
      yes: { default: false, type: "boolean" },
    },
  });
  const { out, studio, target, yes } = values;
  if (!out) throw new Error("--out <dir> is required");
  const token = process.env.OPS_TOKEN ?? "";
  if (yes && (!token || !studio)) throw new Error("--yes needs OPS_TOKEN and --studio <checkout>");
  const studioModule = async (name: string) => {
    const from = createRequire(path.resolve(studio ?? ".", "package.json"));
    const manifest = from.resolve(`${name}/package.json`);
    const { main: file } = JSON.parse(await readFile(manifest, "utf8")) as { main: string };
    return await import(pathToFileURL(path.join(path.dirname(manifest), file)).href);
  };
  const pipeline = yes ? await studioModule("@threenative/assets") : undefined;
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
      const slug = slugOf(item);
      const started = Date.now();
      try {
        const built = await build(item, sharp);
        const { glb, size, source, triangles } = built;
        if (glb.byteLength > MAX_BYTES) throw new Error(`${glb.byteLength} bytes is over 25 MB`);
        const picture = await preview.render(glb);
        if (!picture) throw new Error("no preview could be drawn");
        const prompt = promptOf(item, size, triangles);
        const row = {
          bytes: glb.byteLength,
          package: item.package,
          prompt,
          slug,
          source,
          tags: tagsOf(item, prompt),
          triangles,
        };
        await writeFile(path.join(out, `${slug}.png`), picture);
        await writeFile(path.join(out, `${slug}.json`), JSON.stringify(row));
        if (!yes) await writeFile(path.join(out, `${slug}.glb`), glb);
        let id = "";
        if (yes) {
          id = await upload(item, row, built, picture, { pipeline, target, token });
        }
        console.info(
          `[${at + 1}/${items.length}] ${slug} ${(glb.byteLength / 1e6).toFixed(2)} MB ${source}→${triangles} tris ${((Date.now() - started) / 1000).toFixed(1)}s ${id}`,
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
  console.info(`${yes ? "seeded" : "dry run"}: ${items.length - failed} ok, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
