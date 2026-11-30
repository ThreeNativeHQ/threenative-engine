import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { type ViteDevServer, createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { huggingFaceCatalogSource } from "../src/asset-library/huggingface-source.js";
import { createAssetLibraryPlugin } from "../src/asset-library/plugin.js";

const WEB_ENGINE_ID = "\0stand-in-web-engine";

const GOOD_ROW = {
  id: "L2_6601--palm-tree",
  name: "palm-tree",
  category: "Nature Terrain",
  scene: "L2_6601",
  level: 2,
  tris: 120,
  bytes: 4096,
  size: [2, 3, 2],
  path: "props/L2_6601/palm-tree.glb",
} as const;

const V2_ROW = {
  id: "L2_6601--palm-pot",
  name: "palm-pot",
  label: "Palm Pot",
  description: "A small potted palm with waxy leaves.",
  category: "plants",
  tags: ["Plant", "pot", "green"],
  styleTags: ["stylized", "kawaii", "toon"],
  settingTags: ["cozy", "unknown-setting", "interior"],
  biomes: ["beach", "unknown-biome"],
  heightMeters: 0.42,
  size: [0.4, 0.42, 0.4],
  scene: "L2_6601",
  level: 2,
  tris: 900,
  bytes: 2048,
  path: "props/L2_6601/palm-pot.glb",
  preview: "previews/L2_6601/palm-pot.png",
} as const;

const V2_UNKNOWN_CATEGORY_ROW = {
  ...V2_ROW,
  id: "L2_6601--mystery",
  name: "mystery",
  label: "Mystery",
  category: "magic",
  path: "props/L2_6601/mystery.glb",
  preview: "previews/L2_6601/mystery.png",
} as const;

const V2_SPLIT_CATEGORY_ROW = {
  ...V2_ROW,
  id: "L2_6601--soup-bowl",
  name: "soup-bowl",
  label: "Soup Bowl",
  category: "food-drink",
  path: "props/L2_6601/soup-bowl.glb",
  preview: "previews/L2_6601/soup-bowl.png",
} as const;

const V2_EVIL_PREVIEW_ROW = {
  ...V2_ROW,
  id: "L2_6601--stolen",
  name: "stolen",
  label: "Stolen",
  path: "props/L2_6601/stolen.glb",
  preview: "previews/../../etc/passwd.png",
} as const;

const GLB_BYTES = Buffer.from("glTF-fake-kawaii-glb");

interface IFakeHuggingFace {
  readonly fetcher: typeof fetch;
  catalogCalls: number;
  readonly glbCalls: string[];
  failCatalog: boolean;
}

function fakeHuggingFace(
  version = 1,
  items: readonly unknown[] = [
    GOOD_ROW,
    { ...GOOD_ROW, id: "L2_6601--evil", path: "props/../../etc/passwd.glb" },
    { ...GOOD_ROW, id: "not a slug", path: "props/L2_6601/other.glb" },
    { ...GOOD_ROW, id: "L2_6601--broken", tris: "many", path: "props/L2_6601/broken.glb" },
  ],
): IFakeHuggingFace {
  const state = { catalogCalls: 0, glbCalls: [] as string[], failCatalog: false };
  const fetcher = (async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/catalog.json")) {
      state.catalogCalls += 1;
      if (state.failCatalog) return new Response("unavailable", { status: 503 });
      return new Response(
        JSON.stringify({
          version,
          source: "Fable-Kawaii-3D-ThreeJS",
          license: "MIT",
          author: "liumindmind",
          items,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith(".glb")) {
      state.glbCalls.push(url);
      return new Response(new Uint8Array(GLB_BYTES), {
        status: 200,
        headers: { "content-type": "model/gltf-binary" },
      });
    }
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof fetch;
  return Object.assign(state, { fetcher });
}

async function startAssetLibrary(
  root: string,
  fetcher: typeof fetch,
): Promise<{ server: ViteDevServer; base: string }> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { port: 0, host: "127.0.0.1", watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [
      {
        name: "stand-in-web-engine",
        enforce: "pre",
        resolveId: (source: string) => (source === "three" ? WEB_ENGINE_ID : null),
        load: (id: string) => (id === WEB_ENGINE_ID ? "export const engine = true;" : null),
      },
      createAssetLibraryPlugin({
        project: false,
        procedural: false,
        vfx: false,
        sources: [huggingFaceCatalogSource({ root, fetcher, save: true })],
      }),
    ],
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("dev server has no port");
  return { server, base: `http://127.0.0.1:${address.port}` };
}

describe("asset library hugging face source", () => {
  let root = "";
  let hf: IFakeHuggingFace;
  let viteServer: ViteDevServer | undefined;
  let base = "";

  beforeAll(async () => {
    root = await makeTempDir("tn-hf-lib-");
    hf = fakeHuggingFace();
    const started = await startAssetLibrary(root, hf.fetcher);
    viteServer = started.server;
    base = started.base;
  }, 60_000);

  afterAll(async () => {
    await viteServer?.close();
    // A `beforeAll` directory is outside any test, so `makeTempDir` only removes it at process exit.
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("lists the valid catalog rows and skips unsafe ones, without downloading any GLB", async () => {
    const res = await fetch(`${base}/__assets/api/catalog`);
    expect(res.status).toBe(200);
    const catalog = (await res.json()) as {
      elements: {
        id: string;
        name: string;
        kind: string;
        category?: string;
        source?: string;
        collection?: string;
        styleTags: string[];
      }[];
      kinds: Record<string, { lazy?: boolean }>;
      collections: Record<string, string>;
    };

    expect(hf.catalogCalls).toBe(1);
    expect(hf.glbCalls).toEqual([]);

    const rows = catalog.elements.filter((entry) => entry.source === "huggingface");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: GOOD_ROW.id,
      name: "Palm Tree",
      kind: "cloud-fable-kawaii",
      category: "Nature Terrain",
      collection: "fable-kawaii",
      styleTags: ["stylized", "kawaii"],
    });
    expect(catalog.collections["fable-kawaii"]).toBe("Kawaii Dioramas");
    expect(catalog.kinds["cloud-fable-kawaii"]?.lazy).toBe(true);
  });

  it("lazy-loads a selected GLB once, serves repeats from cache, then saves a copy", async () => {
    const bakeRes = await fetch(
      `${base}/__assets/api/huggingface/bake?kind=cloud-fable-kawaii&id=${GOOD_ROW.id}`,
    );
    expect(bakeRes.status).toBe(200);
    const bake = (await bakeRes.json()) as {
      url: string;
      save?: string;
      triangles: number;
      call?: string;
      bounds: { min: number[]; max: number[] };
    };
    expect(bake.url).toBe(`/__assets/api/huggingface/file/${GOOD_ROW.id}.glb`);
    expect(bake.save).toBe(`/__assets/api/huggingface/save?id=${GOOD_ROW.id}`);
    expect(bake.triangles).toBe(GOOD_ROW.tris);
    expect(bake.bounds.max).toEqual([1, 3, 1]);
    expect(bake.call).toContain("MIT");
    expect(bake.call).toContain("liumindmind");
    expect(bake.call).toContain("/props/L2_6601/palm-tree.glb");
    expect(hf.glbCalls).toEqual([]);

    const first = await fetch(`${base}${bake.url}`);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("model/gltf-binary");
    expect(Buffer.from(await first.arrayBuffer())).toEqual(GLB_BYTES);
    expect(hf.glbCalls).toHaveLength(1);

    const second = await fetch(`${base}${bake.url}`);
    expect(second.status).toBe(200);
    expect(Buffer.from(await second.arrayBuffer())).toEqual(GLB_BYTES);
    expect(hf.glbCalls).toHaveLength(1);

    const saveRes = await fetch(`${base}${bake.save}`, { method: "POST" });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { written: string };
    expect(saved.written).toBe(`assets/models/${GOOD_ROW.id}.glb`);
    expect(await readFile(path.join(root, saved.written))).toEqual(GLB_BYTES);
    expect(hf.glbCalls).toHaveLength(1);
  });

  it("refuses to serve a path traversal id on the file route", async () => {
    const before = hf.glbCalls.length;
    const res = await fetch(
      `${base}/__assets/api/huggingface/file/${encodeURIComponent("../../etc/passwd")}.glb`,
    );
    expect(res.ok).toBe(false);
    expect(hf.glbCalls).toHaveLength(before);
  });

  it("fails open to an empty listing when the catalog is unreachable", async () => {
    const offlineRoot = await makeTempDir("tn-hf-offline-");
    const dead = fakeHuggingFace();
    dead.failCatalog = true;
    const { server, base: offlineBase } = await startAssetLibrary(offlineRoot, dead.fetcher);
    try {
      const res = await fetch(`${offlineBase}/__assets/api/catalog`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        elements: { source?: string }[];
        kinds: Record<string, unknown>;
      };
      expect(body.elements.filter((entry) => entry.source === "huggingface")).toEqual([]);
      expect(body.kinds["cloud-fable-kawaii"]).toBeUndefined();
    } finally {
      await server.close();
    }
  });
});

describe("asset library hugging face source, catalog v2", () => {
  let root = "";
  let hf: IFakeHuggingFace;
  let viteServer: ViteDevServer | undefined;
  let base = "";

  beforeAll(async () => {
    root = await makeTempDir("tn-hf-v2-");
    hf = fakeHuggingFace(2, [
      V2_ROW,
      V2_UNKNOWN_CATEGORY_ROW,
      V2_SPLIT_CATEGORY_ROW,
      V2_EVIL_PREVIEW_ROW,
      {
        ...V2_ROW,
        id: "L2_6601--bad-height",
        name: "bad-height",
        label: "Bad Height",
        heightMeters: 0,
        path: "props/L2_6601/bad-height.glb",
        preview: "previews/L2_6601/bad-height.png",
      },
      {
        ...V2_ROW,
        id: "L2_6601--no-label",
        name: "no-label",
        label: "",
        path: "props/L2_6601/no-label.glb",
        preview: "previews/L2_6601/no-label.png",
      },
    ]);
    const started = await startAssetLibrary(root, hf.fetcher);
    viteServer = started.server;
    base = started.base;
  }, 60_000);

  afterAll(async () => {
    await viteServer?.close();
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function elements() {
    const res = await fetch(`${base}/__assets/api/catalog`);
    expect(res.status).toBe(200);
    const catalog = (await res.json()) as {
      elements: {
        id: string;
        name: string;
        kind: string;
        source?: string;
        category?: string;
        styleTags: string[];
        settingTags?: string[];
        biomes?: string[];
        bake?: string;
      }[];
    };
    return catalog.elements.filter((entry) => entry.source === "huggingface");
  }

  it("maps a version 2 row: label, category display, styles, settings, biomes and docs text", async () => {
    const rows = await elements();
    expect(rows).toHaveLength(3);
    const soup = rows.find((entry) => entry.id === V2_SPLIT_CATEGORY_ROW.id);
    expect(soup?.category).toBe("Food & Drink");
    const palm = rows.find((entry) => entry.id === V2_ROW.id);
    expect(palm).toMatchObject({
      name: "Palm Pot",
      kind: "cloud-fable-kawaii",
      category: "Plants",
      styleTags: ["stylized", "kawaii", "toon"],
      settingTags: ["cozy", "interior"],
      biomes: ["beach"],
    });
    expect(palm?.bake).toContain(V2_ROW.description);
    expect(palm?.bake).toContain("tags: plant, pot, green");
    expect(palm?.bake).toContain("height: 0.42 m");
    expect(palm?.bake).toContain("MIT");
    expect(palm?.bake).toContain("liumindmind");
    expect(palm?.bake).toContain(V2_ROW.path);
  });

  it("drops an unknown category but keeps the row", async () => {
    const mystery = (await elements()).find((entry) => entry.id === V2_UNKNOWN_CATEGORY_ROW.id);
    expect(mystery).toBeDefined();
    expect(mystery?.category).toBeUndefined();
    expect(mystery?.name).toBe("Mystery");
  });

  it("rejects a version 2 row whose preview path escapes the publish dir", async () => {
    const rows = await elements();
    expect(rows.some((entry) => entry.id === V2_EVIL_PREVIEW_ROW.id)).toBe(false);
  });

  it("uses the metres size for bake bounds and the docs text as the copy call", async () => {
    const res = await fetch(
      `${base}/__assets/api/huggingface/bake?kind=cloud-fable-kawaii&id=${V2_ROW.id}`,
    );
    expect(res.status).toBe(200);
    const bake = (await res.json()) as {
      bounds: { min: number[]; max: number[] };
      call?: string;
      triangles: number;
    };
    expect(bake.bounds.max).toEqual([0.2, 0.42, 0.2]);
    expect(bake.triangles).toBe(V2_ROW.tris);
    expect(bake.call).toContain("height: 0.42 m");
    expect(bake.call).toContain(V2_ROW.description);
    expect(hf.glbCalls).toEqual([]);
  });
});
