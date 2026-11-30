// Hugging Face dataset source for the shared Asset Library (PRD-950): lists the Fable-Kawaii props
// from `jonit-dev/fable-kawaii-props`. Fetches only `catalog.json` on startup, lazy-loads each `.glb`
// when a row is selected, and caches downloads under
// `node_modules/.cache/tn-asset-library/huggingface/`.
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { emptyCatalog, sendJson } from "./cloudflare-source.js";
import type { IAssetCatalog, IAssetElement, IAssetLibrarySource } from "./types.js";

const DEFAULT_REPO = "jonit-dev/fable-kawaii-props";
const DEFAULT_REVISION = "main";
const CATALOG_TTL_MS = 5 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 5000;
const GLB_TIMEOUT_MS = 30_000;

const COLLECTION = "fable-kawaii";
const COLLECTION_LABEL = "Kawaii Dioramas";
const KIND = "cloud-fable-kawaii";

/** `<scene-id>--<name>`, scene ids carry capitals and underscores (`L2_6601`). */
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}--[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
/** `props/<scene-id>/<name>.glb`, relative to the repo root: no `..`, no absolute path, no URL. */
const PATH_RE = /^props\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.glb$/u;
/** `previews/<scene-id>/<slug>.png`, same traversal rules as `path`. */
const PREVIEW_RE =
  /^previews\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.png$/u;
const FILE_RE = /^file\/([^/]+)\.glb$/u;

/** PRD-950 Catalog v2 vocabularies; a value outside these sets is dropped from the row. */
const CATEGORIES = new Set([
  "characters",
  "animals",
  "plants",
  "trees",
  "furniture",
  "food-drink",
  "containers-tableware",
  "lighting",
  "signs-labels",
  "vehicles-boats",
  "structures",
  "tools-instruments",
  "decor",
  "rocks-minerals",
  "toys-games",
]);
const SETTING_TAGS = new Set([
  "cozy",
  "fantasy",
  "medieval",
  "rural",
  "town",
  "market",
  "garden",
  "coastal",
  "underwater",
  "night-sky",
  "space",
  "interior",
  "workshop",
  "travel",
  "festival",
  "winter",
  "east-asian",
]);
const STYLE_TAGS = new Set(["stylized", "kawaii", "toon", "glossy"]);
const BIOMES = new Set([
  "forest",
  "meadow",
  "desert",
  "beach",
  "snow",
  "swamp",
  "mountain",
  "underwater",
  "cave",
  "indoor",
  "urban",
  "sky",
]);

/** One row of the dataset's `catalog.json`. Version 2 adds the PRD-950 Contract metadata. */
export interface IHuggingFaceCatalogRow {
  readonly id: string;
  readonly name: string;
  readonly scene: string;
  readonly level: number;
  readonly tris: number;
  readonly bytes: number;
  readonly size: readonly [number, number, number];
  readonly path: string;
  /** Version 1 free-form category, or a version 2 category id once recognised. */
  readonly category?: string;
  readonly label?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly styleTags?: readonly string[];
  readonly settingTags?: readonly string[];
  readonly biomes?: readonly string[];
  readonly heightMeters?: number;
  readonly preview?: string;
}

export interface IHuggingFaceSourceOptions {
  /** Project root (`save` copies selected `.glb` files into `<root>/assets/models/`). */
  readonly root: string;
  /** Hugging Face dataset repo (`<owner>/<name>`). Default `jonit-dev/fable-kawaii-props`. */
  readonly repo?: string;
  /** Branch, tag or commit. Default `main`. */
  readonly revision?: string;
  /** Disk cache directory. Default `<root>/node_modules/.cache/tn-asset-library/huggingface`. */
  readonly cache?: string;
  /** Offer a `save` route copying the cached `.glb` into `<root>/assets/models/<id>.glb`. */
  readonly save?: boolean;
  /** Custom `fetch` implementation for tests. */
  readonly fetcher?: typeof fetch;
}

function isFiniteSize(value: unknown): value is readonly [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

function isSaneText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

/** Reject a bad row at the trust boundary; the caller keeps the good ones. */
function isValidRow(value: unknown, version: number): value is IHuggingFaceCatalogRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  const shared =
    typeof row.id === "string" &&
    ID_RE.test(row.id) &&
    typeof row.path === "string" &&
    PATH_RE.test(row.path) &&
    !row.path.includes("..") &&
    typeof row.name === "string" &&
    row.name.length > 0 &&
    typeof row.scene === "string" &&
    Number.isFinite(row.level) &&
    Number.isFinite(row.tris) &&
    Number.isFinite(row.bytes) &&
    isFiniteSize(row.size);
  if (!shared) return false;
  if (version === 1) return typeof row.category === "string";
  return (
    isSaneText(row.label, 80) &&
    isSaneText(row.description, 500) &&
    (row.heightMeters === undefined ||
      (typeof row.heightMeters === "number" &&
        Number.isFinite(row.heightMeters) &&
        row.heightMeters > 0)) &&
    (row.preview === undefined ||
      (typeof row.preview === "string" &&
        PREVIEW_RE.test(row.preview) &&
        !row.preview.includes("..")))
  );
}

/** Keep the entries that name a Contract value, deduped, in row order. */
function knownValues(value: unknown, vocabulary: ReadonlySet<string>, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim().toLowerCase();
    if (!vocabulary.has(id) || kept.includes(id)) continue;
    kept.push(id);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** Keep lowercase tag strings of a sane length, deduped, in row order. */
function cleanTags(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const tag = entry.trim().toLowerCase();
    if (tag.length === 0 || tag.length > 32 || kept.includes(tag)) continue;
    kept.push(tag);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** Version 2 metadata, filtered to the Contract; an unknown value is dropped, the row kept. */
function withV2Metadata(value: unknown): IHuggingFaceCatalogRow {
  const row = value as IHuggingFaceCatalogRow & Record<string, unknown>;
  const category =
    typeof row.category === "string" && CATEGORIES.has(row.category.trim().toLowerCase())
      ? row.category.trim().toLowerCase()
      : undefined;
  const tags = cleanTags(row.tags, 16);
  const styleTags = knownValues(row.styleTags, STYLE_TAGS, 8);
  const settingTags = knownValues(row.settingTags, SETTING_TAGS, 8);
  const biomes = knownValues(row.biomes, BIOMES, 12);
  const { label, description, heightMeters, preview } = row;
  return {
    id: row.id,
    name: row.name,
    scene: row.scene,
    level: row.level,
    tris: row.tris,
    bytes: row.bytes,
    size: row.size,
    path: row.path,
    ...(category ? { category } : {}),
    ...(typeof label === "string" ? { label: label.trim() } : {}),
    ...(typeof description === "string" ? { description: description.trim() } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(styleTags.length > 0 ? { styleTags } : {}),
    ...(settingTags.length > 0 ? { settingTags } : {}),
    ...(biomes.length > 0 ? { biomes } : {}),
    ...(heightMeters !== undefined ? { heightMeters } : {}),
    ...(preview !== undefined ? { preview } : {}),
  };
}

/** Keep the valid rows and the attribution the dataset declares. */
function parseCatalog(body: unknown): {
  items: IHuggingFaceCatalogRow[];
  version: number;
  license?: string;
  author?: string;
} {
  const parsed = (body ?? {}) as {
    version?: unknown;
    license?: unknown;
    author?: unknown;
    items?: unknown;
  };
  const version = parsed.version === 2 ? 2 : 1;
  const rows = (Array.isArray(parsed.items) ? parsed.items : []).filter((row) =>
    isValidRow(row, version),
  );
  return {
    items: version === 2 ? rows.map((row) => withV2Metadata(row)) : rows,
    version,
    ...(typeof parsed.license === "string" ? { license: parsed.license } : {}),
    ...(typeof parsed.author === "string" ? { author: parsed.author } : {}),
  };
}

/** `palm-tree` -> `Palm Tree`: the row name is a file slug, not a display title. */
function displayName(name: string): string {
  return name
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** `food-drink` -> `Food & Drink`: the v2 category id is a filter key, not a display title. */
function categoryDisplay(id: string): string {
  return id
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" & ");
}

/** Attribution, description, tags and the real height, for the Docs panel. */
function docsText(
  row: IHuggingFaceCatalogRow,
  url: string,
  license: string,
  author: string,
): string {
  const lines = [`// ${license}, ${author} — Fable-Kawaii-3D-ThreeJS`, `// ${url}`];
  if (row.description) lines.push(`// ${row.description}`);
  if (row.tags?.length) lines.push(`// tags: ${row.tags.join(", ")}`);
  if (row.heightMeters !== undefined) lines.push(`// height: ${row.heightMeters} m`);
  return lines.join("\n");
}

function toAssetElement(
  row: IHuggingFaceCatalogRow,
  url: string,
  license: string,
  author: string,
  version: number,
): IAssetElement {
  return {
    id: row.id,
    name: row.label ?? displayName(row.name),
    kind: KIND,
    source: "huggingface",
    collection: COLLECTION,
    ...(row.category
      ? { category: version === 2 ? categoryDisplay(row.category) : row.category }
      : {}),
    styleTags: row.styleTags ?? ["stylized", "kawaii"],
    ...(row.settingTags?.length ? { settingTags: row.settingTags } : {}),
    ...(row.biomes?.length ? { biomes: row.biomes } : {}),
    bake: docsText(row, url, license, author),
  };
}

/** Lazy-loading Hugging Face dataset source for the Fable-Kawaii props (PRD-950). */
export function huggingFaceCatalogSource(options: IHuggingFaceSourceOptions): IAssetLibrarySource {
  const root = path.resolve(options.root);
  const repo = options.repo ?? DEFAULT_REPO;
  const revision = options.revision ?? DEFAULT_REVISION;
  const cacheDir =
    options.cache ?? path.join(root, "node_modules", ".cache", "tn-asset-library", "huggingface");
  const fetcher = options.fetcher ?? fetch;
  const repoPath = repo.split("/").map(encodeURIComponent).join("/");

  let cachedItems: IHuggingFaceCatalogRow[] = [];
  let catalogVersion = 1;
  let license = "MIT";
  let author = "liumindmind";
  let cachedAt = 0;
  let catalogInflight: Promise<IHuggingFaceCatalogRow[]> | undefined;
  const fileInflight = new Map<string, Promise<string>>();

  function resolveUrl(file: string): string {
    const parts = file.split("/").map(encodeURIComponent);
    return `https://huggingface.co/datasets/${repoPath}/resolve/${encodeURIComponent(revision)}/${parts.join("/")}`;
  }

  async function loadItems(): Promise<IHuggingFaceCatalogRow[]> {
    if (cachedAt > 0 && Date.now() - cachedAt < CATALOG_TTL_MS) return cachedItems;
    catalogInflight ??= (async () => {
      try {
        const res = await fetcher(new URL(resolveUrl("catalog.json")), {
          signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
        });
        if (!res.ok) return cachedItems;
        const parsed = parseCatalog(await res.json());
        if (parsed.license !== undefined) license = parsed.license;
        if (parsed.author !== undefined) author = parsed.author;
        cachedItems = parsed.items;
        catalogVersion = parsed.version;
        cachedAt = Date.now();
        return cachedItems;
      } catch {
        // Stay resilient offline, like the Cloudflare source: fail open to what we already listed.
        return cachedItems;
      } finally {
        catalogInflight = undefined;
      }
    })();
    return await catalogInflight;
  }

  async function ensureGlbFile(row: IHuggingFaceCatalogRow): Promise<string> {
    const cachedFile = path.join(cacheDir, `${row.id}.glb`);
    const info = await stat(cachedFile).catch(() => undefined);
    if (info?.isFile() && info.size > 0) return cachedFile;

    const existingJob = fileInflight.get(row.id);
    if (existingJob) return await existingJob;

    const job = (async () => {
      try {
        const res = await fetcher(new URL(resolveUrl(row.path)), {
          signal: AbortSignal.timeout(GLB_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Hugging Face asset ${row.id} answered ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength === 0) throw new Error(`Hugging Face asset ${row.id} was empty`);
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cachedFile, bytes);
        return cachedFile;
      } finally {
        fileInflight.delete(row.id);
      }
    })();
    fileInflight.set(row.id, job);
    return await job;
  }

  async function handleBake(url: URL, base: string, res: ServerResponse): Promise<true> {
    const id = url.searchParams.get("id") ?? "";
    const row = (await loadItems()).find((entry) => entry.id === id);
    if (!row) return sendJson(res, 404, { error: `Unknown Hugging Face asset "${id}"` });
    const [x = 1, y = 1, z = 1] = row.size;
    const saveUrl = options.save ? `${base}save?id=${encodeURIComponent(row.id)}` : undefined;
    return sendJson(res, 200, {
      bounds: { max: [x / 2, y, z / 2], min: [-x / 2, 0, -z / 2] },
      call: docsText(row, resolveUrl(row.path), license, author),
      ms: 0,
      path: `huggingface/${row.path}`,
      ...(saveUrl ? { save: saveUrl } : {}),
      triangles: row.tris,
      url: `${base}file/${encodeURIComponent(row.id)}.glb`,
    });
  }

  async function handleSave(url: URL, res: ServerResponse): Promise<true> {
    const id = url.searchParams.get("id") ?? "";
    const row = (await loadItems()).find((entry) => entry.id === id);
    if (!row) return sendJson(res, 400, { error: "Invalid Hugging Face asset save parameters" });
    const cachedFile = await ensureGlbFile(row);
    const dest = path.join(root, "assets", "models", `${row.id}.glb`);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(cachedFile, dest);
    return sendJson(res, 200, { written: path.relative(root, dest).split(path.sep).join("/") });
  }

  return {
    id: "huggingface",
    async catalog(): Promise<IAssetCatalog> {
      const items = await loadItems();
      if (items.length === 0) return emptyCatalog();
      return {
        elements: items.map((row) =>
          toAssetElement(row, resolveUrl(row.path), license, author, catalogVersion),
        ),
        collections: { [COLLECTION]: COLLECTION_LABEL },
        kinds: {
          [KIND]: { lazy: true, lod: false, name: COLLECTION_LABEL, seed: false },
        },
        styles: { stylized: "Stylized", kawaii: "Kawaii" },
      };
    },
    async handle(
      route: string,
      url: URL,
      req: IncomingMessage,
      res: ServerResponse,
    ): Promise<boolean> {
      const base = url.pathname.slice(0, url.pathname.length - route.length);
      if (route === "bake") return await handleBake(url, base, res);
      const match = FILE_RE.exec(route);
      if (match?.[1] && ID_RE.test(match[1])) {
        const row = (await loadItems()).find((entry) => entry.id === match[1]);
        if (!row) return sendJson(res, 404, { error: `Unknown Hugging Face asset "${match[1]}"` });
        const cachedFile = await ensureGlbFile(row);
        res.statusCode = 200;
        res.setHeader("content-type", "model/gltf-binary");
        res.setHeader("cache-control", "public, max-age=31536000, immutable");
        res.end(await readFile(cachedFile));
        return true;
      }
      if (route === "save" && req.method === "POST" && options.save) {
        return await handleSave(url, res);
      }
      return false;
    },
  };
}
