// Cloudflare public asset catalog source for the shared Asset Library (PRD-120 / PRD-915).
// Fetches only `catalog.json` on startup, and lazy-loads each `.glb` on demand when a row is
// selected, caching downloads locally under `node_modules/.cache/tn-asset-library/cloudflare/`.
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { IAssetCatalog, IAssetElement, IAssetLibrarySource } from "./types.js";

const DEFAULT_ORIGIN = "https://gateway.threenative.com";
const CATALOG_TTL_MS = 5 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 5000;
const GLB_TIMEOUT_MS = 30_000;
const UUID_FILE_RE = /^file\/([0-9a-f-]{36})\.glb$/iu;
const UUID_RE = /^[0-9a-f-]{36}$/iu;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

const COURTYARD_COLLECTION = "desert-courtyard";
const COURTYARD_KIND = "cloud-desert-courtyard";
const COURTYARD_LABEL = "Desert Courtyard";
const COURTYARD_META =
  /\s*\((Scenes|Wall bays|Roof pieces|Ground pieces|Props); desert-courtyard; [^)]*\)$/iu;
const CARGO_COLLECTION = "cargo-ship";
const CARGO_KIND = "cloud-cargo-ship";
const CARGO_LABEL = "Cargo Ship Kit";
const CARGO_META =
  /\s*\((Scenes|Hull and deck|Ship systems|Access|Interiors|Cargo); cargo-ship; [^)]*\)$/iu;
const isCargoShip = (item: IPublicCatalogItem) => item.slug.startsWith(`${CARGO_COLLECTION}-`);
const NARVA_COLLECTION = "narva";
const NARVA_KIND = "cloud-narva";
const NARVA_LABEL = "Narva City Kit";
const NARVA_META = /\s*\((?:Narva City Kit; ([^;)]+)|([^;)]+); narva); ([^)]*)\)$/iu;
const isNarva = (item: IPublicCatalogItem) =>
  item.origin === "procedural" && item.slug.startsWith(`${NARVA_COLLECTION}-`);
const SHARED_ASSETS = "shared-assets";

/** PRD-950: `Label. Description (food-drink; fable-kawaii; 0.35m; market,town; urban)`, as
 * scripts/fable-kawaii/seed-cf.mjs writes it. Groups: label, description, category, height, settings, biomes. */
const KAWAII_COLLECTION = "fable-kawaii";
const KAWAII_KIND = "cloud-fable-kawaii";
const KAWAII_LABEL = "Kawaii Dioramas";
const KAWAII_META =
  /^(.+?)\. (.*) \(([a-z-]+); fable-kawaii; ([\d.]+)m; ([a-z,-]*); ([a-z,-]*)\)$/su;
/** PRD-1055: `Caption (Food; simready; 0.1 x 0.1 x 0.2 m; …)`, as scripts/simready/seed.ts writes it. */
const SIMREADY_META = /\s*\(([^;)]+); simready; [^)]*\)$/u;
const kawaiiMeta = (item: IPublicCatalogItem) =>
  item.slug.startsWith("kawaii-") ? KAWAII_META.exec(item.prompt) : null;
const titleCase = (id: string, join: string) =>
  id
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(join);
const csv = (text: string | undefined) => (text ? text.split(",").filter((t) => t.length > 0) : []);
const isCourtyard = (item: IPublicCatalogItem) => item.slug.startsWith(`${COURTYARD_COLLECTION}-`);

const CATEGORY_PREFIXES: readonly (readonly [string, string])[] = [
  ["wolf-", "Animals"],
  ["floor-", "Forest Floor"],
  ["tree-", "Trees"],
  ["cover-", "Ground Cover"],
  ["debris-", "Forest Debris"],
  ["rock-", "Rock Formations"],
  ["city-", "City"],
  ["station-", "Station Kit"],
  ["frontier-", "Frontier Kit"],
  ["pickup-", "Pickups"],
  ["mechanism-", "Mechanism Kit"],
  ["rail-", "Rail Kit"],
  ["sports-", "Sports Kit"],
  ["logistics-", "Logistics Kit"],
  ["workshop-", "Workshop Kit"],
  ["tavern-", "Tavern Kit"],
  ["stylized-", "Stylized Biome Kit"],
  ["dungeon-", "Dungeon Kit"],
  ["village-", "Village Kit"],
  ["toybox-", "Toybox Kit"],
];

interface IPublicCatalogItem {
  readonly id: string;
  readonly slug: string;
  readonly prompt: string;
  readonly tags: string;
  readonly type: string;
  readonly origin: string;
  readonly license: string;
  readonly author: string;
  readonly byteSize: number;
}

export interface ICloudflareSourceOptions {
  /** Project root (`save` copies selected `.glb` files into `<root>/assets/models/`). */
  readonly root: string;
  /** Cloudflare gateway base URL. Default `https://gateway.threenative.com`. */
  readonly origin?: string;
  /** Disk cache directory. Default `<root>/node_modules/.cache/tn-asset-library/cloudflare`. */
  readonly cache?: string;
  /** Offer a `save` route copying the cached `.glb` into `<root>/assets/models/<slug>.glb`. */
  readonly save?: boolean;
  /** Custom `fetch` implementation for tests. */
  readonly fetcher?: typeof fetch;
}

function sendJson(res: ServerResponse, status: number, body: unknown): true {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
  return true;
}

function categoryForSlug(slug: string): string {
  for (const [prefix, category] of CATEGORY_PREFIXES) {
    if (slug.startsWith(prefix)) return category;
  }
  return "Models";
}

function displayNameFor(item: IPublicCatalogItem): string {
  // Asset Library prompts carry trailing ` (Category; kind; ...)` metadata; keep the readable title.
  const stripped = item.prompt
    .replace(SIMREADY_META, "")
    .replace(
      /\s*\([^)]*\b(?:tree|cover|debris|rock|city|station|frontier|pickup|mechanism|rail|sports|logistics|workshop|tavern|stylized|dungeon|village|toybox)\b[^)]*\)$/iu,
      "",
    )
    .trim();
  const text = stripped || item.slug.replace(/-/gu, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function courtyardBake(slug: string): string {
  if (slug === "desert-courtyard-scene")
    return "mkdir -p assets/desert-courtyard && pnpm tsx scripts/seed-cf-procedural-catalog.ts --dry-run --only desert-courtyard --out assets/desert-courtyard";
  return `await bakeDesertCourtyard({ module: "${slug}", out: "assets/desert-courtyard" });`;
}

function toAssetElement(item: IPublicCatalogItem): IAssetElement {
  const kawaii = kawaiiMeta(item);
  if (kawaii) {
    const [, label = item.slug, description = "", category = "", height = "", settings, biomes] =
      kawaii;
    return {
      bake: [
        `asset_download({ provider: "threenative", id: "${item.id}", slug: "${item.slug}" })`,
        `// ${description}`,
        `// height: ${height} m · ${item.license}, ${item.author}`,
      ].join("\n"),
      biomes: csv(biomes),
      category: titleCase(category, " & "),
      collection: KAWAII_COLLECTION,
      id: item.slug,
      kind: KAWAII_KIND,
      name: label,
      settingTags: csv(settings),
      source: "cloudflare",
      styleTags: ["stylized", "kawaii"],
    };
  }
  if (isCourtyard(item)) {
    return {
      bake: courtyardBake(item.slug),
      category: COURTYARD_META.exec(item.prompt)?.[1] ?? "Models",
      backdrop: item.slug === "desert-courtyard-scene",
      collection: COURTYARD_COLLECTION,
      id: item.slug,
      kind: COURTYARD_KIND,
      name: item.prompt.replace(COURTYARD_META, ""),
      source: "cloudflare",
      styleTags: ["realistic"],
      settingTags: ["desert", "medieval"],
      biomes: ["desert"],
    };
  }
  if (isCargoShip(item)) {
    return {
      backdrop: item.slug === "cargo-ship-scene",
      bake: `bakeCargoShip({ module: "${item.slug}", out: "assets/cargo-ship" })`,
      category: CARGO_META.exec(item.prompt)?.[1] ?? "Models",
      collection: CARGO_COLLECTION,
      id: item.slug,
      kind: CARGO_KIND,
      name: item.prompt.replace(CARGO_META, ""),
      source: "cloudflare",
      styleTags: ["realistic"],
      settingTags: ["industrial", "modern"],
    };
  }
  if (isNarva(item)) {
    const meta = NARVA_META.exec(item.prompt);
    return {
      bake: `bakeNarva({ module: "${item.slug}", out: "assets/narva" })`,
      category: meta?.[1] ?? meta?.[2] ?? "Models",
      collection: NARVA_COLLECTION,
      id: item.slug,
      kind: NARVA_KIND,
      name: item.prompt.replace(NARVA_META, ""),
      source: "cloudflare",
      styleTags: ["realistic"],
      settingTags: meta?.[3]?.split(/,\s*/u).filter((tag) => tag !== "realistic") ?? ["modern"],
    };
  }
  return {
    bake: `asset_download({ provider: "threenative", id: "${item.id}", slug: "${item.slug}" })`,
    category: SIMREADY_META.exec(item.prompt)?.[1] ?? categoryForSlug(item.slug),
    collection: SHARED_ASSETS,
    id: item.slug,
    kind: "cloud",
    name: displayNameFor(item),
    source: "cloudflare",
    styleTags: [],
  };
}

/** Elements plus the collection, kind, setting and style labels the rows in the catalog use. */
function catalogOf(items: readonly IPublicCatalogItem[]): IAssetCatalog {
  const courtyard = items.some(isCourtyard);
  const cargoShip = items.some(isCargoShip);
  const narva = items.some(isNarva);
  const city = cargoShip || narva;
  const medieval = courtyard || narva;
  const realistic = courtyard || city;
  const elements = items.map(toAssetElement);
  const kawaii = elements.filter((element) => element.kind === KAWAII_KIND);
  const settings: Record<string, string> = {
    ...(courtyard ? { desert: "Desert" } : {}),
    ...(city ? { industrial: "Industrial", modern: "Modern" } : {}),
    ...(medieval ? { medieval: "Medieval" } : {}),
  };
  for (const tag of kawaii.flatMap((element) => element.settingTags ?? []))
    settings[tag] = titleCase(tag, " ");
  return {
    elements,
    collections: {
      ...(courtyard ? { [COURTYARD_COLLECTION]: COURTYARD_LABEL } : {}),
      ...(cargoShip ? { [CARGO_COLLECTION]: CARGO_LABEL } : {}),
      ...(narva ? { [NARVA_COLLECTION]: NARVA_LABEL } : {}),
      ...(kawaii.length ? { [KAWAII_COLLECTION]: KAWAII_LABEL } : {}),
      [SHARED_ASSETS]: "Shared Assets",
    },
    settings,
    kinds: {
      ...(courtyard
        ? {
            [COURTYARD_KIND]: {
              lazy: true,
              lod: false,
              name: COURTYARD_LABEL,
              seed: false,
            },
          }
        : {}),
      ...(cargoShip
        ? { [CARGO_KIND]: { lazy: true, lod: false, name: CARGO_LABEL, seed: false } }
        : {}),
      ...(narva
        ? { [NARVA_KIND]: { lazy: true, lod: false, name: NARVA_LABEL, seed: false } }
        : {}),
      ...(kawaii.length
        ? { [KAWAII_KIND]: { lazy: true, lod: false, name: KAWAII_LABEL, seed: false } }
        : {}),
      cloud: {
        lazy: true,
        lod: false,
        name: "Shared Assets",
        seed: false,
      },
    },
    styles: {
      ...(realistic ? { realistic: "Realistic" } : {}),
      ...(kawaii.length ? { stylized: "Stylized", kawaii: "Kawaii" } : {}),
    },
  };
}

function emptyCatalog(): IAssetCatalog {
  return { elements: [], kinds: {}, styles: {} };
}

/** Lazy-loading Cloudflare public catalog source (`gateway.threenative.com/api/assets/public/*`). */
export function cloudflareCatalogSource(options: ICloudflareSourceOptions): IAssetLibrarySource {
  const root = path.resolve(options.root);
  const origin = options.origin ?? DEFAULT_ORIGIN;
  const cacheDir =
    options.cache ?? path.join(root, "node_modules", ".cache", "tn-asset-library", "cloudflare");
  const fetcher = options.fetcher ?? fetch;

  let cachedItems: IPublicCatalogItem[] = [];
  let cachedAt = 0;
  let catalogInflight: Promise<IPublicCatalogItem[]> | undefined;
  const fileInflight = new Map<string, Promise<string>>();

  async function loadItems(force = false): Promise<IPublicCatalogItem[]> {
    if (!force && cachedAt > 0 && Date.now() - cachedAt < CATALOG_TTL_MS) return cachedItems;
    catalogInflight ??= (async () => {
      try {
        const res = await fetcher(new URL("/api/assets/public/catalog.json", origin), {
          signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
        });
        if (!res.ok) return cachedItems;
        const parsed = (await res.json()) as { items?: IPublicCatalogItem[] };
        cachedItems = (parsed.items ?? []).filter((entry) => entry.type === "model");
        cachedAt = Date.now();
        return cachedItems;
      } catch {
        // Stay resilient offline: fail open so local project/procedural assets still load.
        return cachedItems;
      } finally {
        catalogInflight = undefined;
      }
    })();
    return await catalogInflight;
  }

  async function ensureGlbFile(id: string): Promise<string> {
    if (!UUID_RE.test(id)) throw new Error(`Invalid public asset id "${id}"`);
    const cachedFile = path.join(cacheDir, `${id}.glb`);
    const info = await stat(cachedFile).catch(() => undefined);
    if (info?.isFile() && info.size > 0) return cachedFile;

    const existingJob = fileInflight.get(id);
    if (existingJob) return await existingJob;

    const job = (async () => {
      try {
        const res = await fetcher(new URL(`/api/assets/public/${id}`, origin), {
          signal: AbortSignal.timeout(GLB_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Cloudflare asset ${id} answered ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength === 0) throw new Error(`Cloudflare asset ${id} was empty`);
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cachedFile, bytes);
        return cachedFile;
      } finally {
        fileInflight.delete(id);
      }
    })();
    fileInflight.set(id, job);
    return await job;
  }

  async function handleBake(url: URL, base: string, res: ServerResponse): Promise<true> {
    const slug = url.searchParams.get("id") ?? "";
    const items = await loadItems();
    const item = items.find((entry) => entry.slug === slug);
    if (!item) return sendJson(res, 404, { error: `Unknown Cloudflare asset "${slug}"` });
    const saveUrl = options.save
      ? `${base}save?id=${encodeURIComponent(item.id)}&slug=${encodeURIComponent(item.slug)}`
      : undefined;
    return sendJson(res, 200, {
      bounds: { max: [1, 2, 1], min: [-1, 0, -1] },
      call:
        isCourtyard(item) || isCargoShip(item) || isNarva(item)
          ? `// Shared GLB: ${new URL(`/api/assets/public/${item.id}`, origin)}\n${isCourtyard(item) ? courtyardBake(item.slug) : `await ${toAssetElement(item).bake};`}`
          : `// Download via threenative-assets MCP:\n// asset_download({ provider: "threenative", id: "${item.id}", slug: "${item.slug}" })`,
      ms: 0,
      path: `cloudflare/${item.slug}.glb`,
      ...(saveUrl ? { save: saveUrl } : {}),
      triangles: 0,
      url: `${base}file/${item.id}.glb`,
    });
  }

  async function handleSave(url: URL, res: ServerResponse): Promise<true> {
    const id = url.searchParams.get("id") ?? "";
    const slug = url.searchParams.get("slug") ?? "";
    if (!UUID_RE.test(id) || !SLUG_RE.test(slug)) {
      return sendJson(res, 400, { error: "Invalid Cloudflare asset save parameters" });
    }
    const cachedFile = await ensureGlbFile(id);
    const dest = path.join(root, "assets", "models", `${slug}.glb`);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(cachedFile, dest);
    return sendJson(res, 200, { written: path.relative(root, dest).split(path.sep).join("/") });
  }

  return {
    id: "cloudflare",
    async catalog(): Promise<IAssetCatalog> {
      const items = await loadItems();
      if (items.length === 0) return emptyCatalog();
      return catalogOf(items);
    },
    async handle(
      route: string,
      url: URL,
      req: IncomingMessage,
      res: ServerResponse,
    ): Promise<boolean> {
      const base = url.pathname.slice(0, url.pathname.length - route.length);
      if (route === "bake") return await handleBake(url, base, res);
      const match = UUID_FILE_RE.exec(route);
      if (match?.[1]) {
        const cachedFile = await ensureGlbFile(match[1]);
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
