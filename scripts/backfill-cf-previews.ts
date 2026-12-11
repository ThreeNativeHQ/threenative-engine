/**
 * PRD-150 (Studio). Every public catalog model has a preview picture. The catalog listed 608 rows with 101
 * pictures: the planning screen and the plan review showed the rest by name only. This renders the missing
 * ones and re-seeds each row by slug with its picture, so nothing else about the row changes.
 *
 *   pnpm tsx scripts/backfill-cf-previews.ts --dry-run              # draw and write PNGs, upload nothing
 *   OPS_TOKEN=… pnpm tsx scripts/backfill-cf-previews.ts            # upsert each row with its picture
 *   OPS_TOKEN=… pnpm tsx scripts/backfill-cf-previews.ts --limit 5  # the first five, to watch it work
 *   OPS_TOKEN=… pnpm tsx scripts/backfill-cf-previews.ts --out .cache/previews
 *
 * The operator route upserts by slug and keeps a row's id while its bytes stay the same, so this only adds
 * the `preview` object and its key. The GLB is fetched from the public tier and sent back byte for byte.
 * A PNG already in `--out` is reused, so a stopped run resumes without drawing the same model twice.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type IModelPreview, openModelPreview } from "./lib/model-preview.js";

const DEFAULT_OPS_TARGET = "https://studio.threenative.com";
const DEFAULT_PUBLIC_ORIGIN = "https://gateway.threenative.com";
const OPS_PATH = "/ops/asset-cache/public";
const CATALOG_PATH = "/api/assets/public/catalog.json";

/** One row of `catalog.json`, as the public tier answers it. */
export interface ICatalogItem {
  readonly id: string;
  readonly slug: string;
  readonly prompt: string;
  readonly tags: string;
  readonly type: string;
  readonly origin: "custom" | "procedural";
  readonly license: string;
  readonly author: string;
  readonly hasPreview: boolean;
  readonly memberCount?: number | undefined;
}

export interface IBackfillOptions {
  readonly dryRun: boolean;
  readonly limit: number | undefined;
  readonly out: string;
  readonly target: string;
  readonly publicOrigin: string;
  readonly token: string;
}

/** The rows a picture is missing from: every public model without one. A texture or a sound needs none. */
export function missingPreviews(items: readonly ICatalogItem[]): ICatalogItem[] {
  return items.filter((item) => item.type === "model" && item.hasPreview !== true);
}

/** The body the operator route upserts by slug: the row's own facts and the bytes it already serves. */
export function seedBody(item: ICatalogItem, glb: Uint8Array, previewPng: Uint8Array) {
  return {
    author: item.author,
    glbBase64: Buffer.from(glb).toString("base64"),
    license: item.license,
    origin: item.origin,
    previewBase64: Buffer.from(previewPng).toString("base64"),
    prompt: item.prompt,
    slug: item.slug,
    tags: item.tags,
    type: "model",
  };
}

/** The picture for one row: the PNG already in `--out`, else one drawn from the GLB and written there. */
async function previewPng(
  item: ICatalogItem,
  glb: Uint8Array,
  out: string,
  preview: IModelPreview,
): Promise<Uint8Array | undefined> {
  const held = path.join(out, `${item.slug}.png`);
  if (existsSync(held)) return new Uint8Array(await readFile(held));
  const png = await preview.render(glb);
  if (png === undefined) return undefined;
  await writeFile(held, png);
  return png;
}

/** The public tier allows 60 reads a minute per address (PRD-120): a row waits out a 429 rather than
 * failing, `retry-after` saying how long. 507 models take about nine minutes either way. */
async function fetched(url: URL, fetcher: typeof fetch, tries = 4): Promise<Response> {
  let reply = await fetcher(url);
  for (let attempt = 1; reply.status === 429 && attempt < tries; attempt += 1) {
    const wait = Number(reply.headers.get("retry-after") ?? "60");
    await new Promise((done) => setTimeout(done, Math.max(wait, 1) * 1_000));
    reply = await fetcher(url);
  }
  return reply;
}

/** One row: fetch its model, draw its picture, and (unless this is a dry run) re-seed it. */
async function backfillRow(
  item: ICatalogItem,
  options: IBackfillOptions,
  fetcher: typeof fetch,
  renderer: IModelPreview,
): Promise<"drawn" | "failed" | "seeded"> {
  const glbReply = await fetched(
    new URL(`/api/assets/public/${item.id}`, options.publicOrigin),
    fetcher,
  );
  if (!glbReply.ok) {
    console.info(`failed    ${item.slug}: the model answered ${glbReply.status}`);
    return "failed";
  }
  const glb = new Uint8Array(await glbReply.arrayBuffer());
  const png = await previewPng(item, glb, options.out, renderer);
  if (png === undefined) {
    console.info(`failed    ${item.slug}: the model could not be drawn`);
    return "failed";
  }
  const file = path.join(options.out, `${item.slug}.png`);
  if (options.dryRun) {
    console.info(`drawn     ${item.slug}: ${png.byteLength} B → ${file}`);
    return "drawn";
  }
  const reply = await fetcher(new URL(OPS_PATH, options.target), {
    body: JSON.stringify(seedBody(item, glb, png)),
    headers: {
      authorization: `Bearer ${options.token}`,
      "content-type": "application/json",
    },
    method: "POST",
  });
  if (!reply.ok) {
    console.info(`failed    ${item.slug}: the seed answered ${reply.status} ${await reply.text()}`);
    return "failed";
  }
  console.info(`seeded    ${item.slug}: ${png.byteLength} B → ${file}`);
  return "seeded";
}

/** The whole run: read the catalog, draw what is missing, upsert what was drawn. Returns its counts. */
export async function backfill(
  options: IBackfillOptions,
  fetcher: typeof fetch = fetch,
  preview?: IModelPreview,
): Promise<{ failed: number; missing: number; rendered: number; uploaded: number }> {
  const catalogReply = await fetched(new URL(CATALOG_PATH, options.publicOrigin), fetcher);
  if (!catalogReply.ok) throw new Error(`${CATALOG_PATH}: ${catalogReply.status}`);
  const { items = [] } = (await catalogReply.json()) as { items?: ICatalogItem[] };
  const missing = missingPreviews(items);
  const chosen = options.limit === undefined ? missing : missing.slice(0, options.limit);
  await mkdir(options.out, { recursive: true });
  console.info(`${missing.length} public models have no preview; drawing ${chosen.length}`);
  const renderer = preview ?? (await openModelPreview());
  let rendered = 0;
  let uploaded = 0;
  let failed = 0;
  try {
    for (const item of chosen) {
      // react-doctor-disable-next-line async-await-in-loop -- one row at a time: one model in memory, one phone
      const outcome = await backfillRow(item, options, fetcher, renderer);
      if (outcome === "failed") failed += 1;
      else rendered += 1;
      if (outcome === "seeded") uploaded += 1;
    }
  } finally {
    if (preview === undefined) await renderer.close();
  }
  return { failed, missing: missing.length, rendered, uploaded };
}

async function main(argv: string[]): Promise<void> {
  const flag = (name: string): string | undefined =>
    argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined;
  const rawTarget = flag("--target") ?? DEFAULT_OPS_TARGET;
  const limit = flag("--limit");
  const dryRun = argv.includes("--dry-run");
  const token = process.env.OPS_TOKEN ?? "";
  if (!dryRun && !token) throw new Error("OPS_TOKEN is required to upload (or pass --dry-run)");
  const counts = await backfill({
    dryRun,
    limit: limit === undefined ? undefined : Number(limit),
    out: flag("--out") ?? ".cache/asset-previews",
    publicOrigin: flag("--public") ?? DEFAULT_PUBLIC_ORIGIN,
    target: rawTarget.includes("://") ? rawTarget : `https://${rawTarget}`,
    token,
  });
  const done = dryRun ? `drawn ${counts.rendered}` : `seeded ${counts.uploaded}`;
  console.info(`\n${done} of ${counts.missing} missing, ${counts.failed} failed`);
  if (counts.failed > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
