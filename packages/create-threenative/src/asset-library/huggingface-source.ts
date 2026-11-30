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
const FILE_RE = /^file\/([^/]+)\.glb$/u;

/** One row of the dataset's `catalog.json`, as the PRD-950 Contract defines it. */
export interface IHuggingFaceCatalogRow {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly scene: string;
  readonly level: number;
  readonly tris: number;
  readonly bytes: number;
  readonly size: readonly [number, number, number];
  readonly path: string;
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

/** Reject a bad row at the trust boundary; the caller keeps the good ones. */
function isValidRow(value: unknown): value is IHuggingFaceCatalogRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    ID_RE.test(row.id) &&
    typeof row.path === "string" &&
    PATH_RE.test(row.path) &&
    !row.path.includes("..") &&
    typeof row.name === "string" &&
    row.name.length > 0 &&
    typeof row.category === "string" &&
    typeof row.scene === "string" &&
    Number.isFinite(row.level) &&
    Number.isFinite(row.tris) &&
    Number.isFinite(row.bytes) &&
    isFiniteSize(row.size)
  );
}

/** Keep the valid rows and the attribution the dataset declares. */
function parseCatalog(body: unknown): {
  items: IHuggingFaceCatalogRow[];
  license?: string;
  author?: string;
} {
  const parsed = (body ?? {}) as { license?: unknown; author?: unknown; items?: unknown };
  return {
    items: (Array.isArray(parsed.items) ? parsed.items : []).filter(isValidRow),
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

function toAssetElement(
  row: IHuggingFaceCatalogRow,
  url: string,
  license: string,
  author: string,
): IAssetElement {
  return {
    id: row.id,
    name: displayName(row.name),
    kind: KIND,
    source: "huggingface",
    collection: COLLECTION,
    category: row.category,
    styleTags: ["stylized", "kawaii"],
    bake: `// ${license}, ${author} — Fable-Kawaii-3D-ThreeJS\n// ${url}`,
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
      call: `// ${license}, ${author} — Fable-Kawaii-3D-ThreeJS\n// ${resolveUrl(row.path)}`,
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
        elements: items.map((row) => toAssetElement(row, resolveUrl(row.path), license, author)),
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
