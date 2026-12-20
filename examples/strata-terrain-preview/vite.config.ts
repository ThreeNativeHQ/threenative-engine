import {
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { terrainEditor } from "@threenative/terrain/editor/server";
import { bakeRelief, starterAssetsDir } from "@threenative/terrain/kit";
import { createWebBrandPlugin } from "create-threenative";
import { type Plugin, defineConfig } from "vite";
import { worldFiles } from "./scripts/bake/world-files.mjs";
import { BIOMES } from "./src/render/biomes.js";

/**
 * The game's own licensed art, served beside the starter's.
 *
 * `publicDir` is one directory, and it is already the terrain package's CC0
 * starter sets. The prepared Fab pines are this example's own art, they are
 * licensed and cannot be committed, and they live in a gitignored folder that
 * only exists on the machine that ran `scripts/prep/prep-fab-pines.py` — so they are
 * a second static root rather than a copy of the first. The Landscape Pro
 * vegetation `scripts/prep/prep-landscape-pro.mjs` copies is a third, for the same
 * reason and with the same failure behaviour.
 *
 * A missing directory is not an error: the loaders in `src/render/props/prepared.ts`
 * and `src/render/props/pack.ts` treat a refused model as "this game has no prepared
 * art" and draw the procedural spruce instead, which is what CI gets.
 *
 * The Landscape Pro root serves a *path*, not a flat namespace, because a
 * cooked pack model names its own textures as `../../../shared/images/<hash>` —
 * reproducing the asset pipeline's own layout is what lets a GLB copied here
 * resolve its images without being repacked. The traversal check is therefore a
 * per-segment test rather than "no separator anywhere".
 */
const manifestName = "assets.manifest.json";
const manifestPath = fileURLToPath(new URL("./assets/assets.manifest.json", import.meta.url));
const MANNEQUIN = "../../packages/create-threenative/template-assets/assets/mannequin.glb";

const WORLD_DIR = fileURLToPath(new URL("./src/world", import.meta.url));

function preparedAssets(): Plugin {
  const roots: { mount: string; dir: string; flat: boolean; file?: string }[] = [
    { dir: "./src/world", flat: true, mount: "/world" },
    { dir: "./assets/assets.manifest.json", flat: true, mount: "/", file: "assets.manifest.json" },
    // The player is the starter kit's mannequin, served from the scaffolder's tracked copy.
    { dir: MANNEQUIN, flat: true, mount: "/", file: "mannequin.glb" },
    { dir: "./local-assets/temperate", flat: false, mount: "/temperate" },
    { dir: "./local-assets/temperate/basis", flat: true, mount: "/basis" },
    { dir: "./local-assets/prepared", flat: true, mount: "/prepared" },
    { dir: "./local-assets/landscape-pro", flat: false, mount: "/landscape-pro" },
    // The Basis transcoder a cooked KTX2 model decodes through, which the engine's asset pipeline
    // copies into `public/basis/` and this example has no pipeline. Same source, same path.
    { dir: "./local-assets/landscape-pro/basis", flat: true, mount: "/basis" },
    // Explicit `?stage=before|after|wildwood` forest arms: each folder is a baked copy of the forest kit.
    { dir: "./local-assets/forest-stage", flat: false, mount: "/forest-stage" },
  ].map((entry) => ({
    ...entry,
    dir: fileURLToPath(new URL(entry.dir, import.meta.url)),
  }));
  const types: Record<string, string> = {
    ".glb": "model/gltf-binary",
    ".json": "application/json",
    ".jpg": "image/jpeg",
    ".ktx2": "image/ktx2",
    ".png": "image/png",
  };
  const serve = (
    server: {
      middlewares: {
        use: (
          route: string,
          handler: (request: IncomingMessage, response: ServerResponse, next: () => void) => void,
        ) => void;
      };
    },
    built = false,
  ) => {
    for (const entry of roots.filter((entry) => !built || !entry.file))
      server.middlewares.use(entry.mount, (request, response, next) => {
        const name = (request.url ?? "").split("?")[0]?.replace(/^\/+/, "") ?? "";
        // No segment may be `..`, on either root: a crafted URL cannot walk out
        // of the folder and read the licensed originals sitting beside it. The
        // prepared root is flat and refuses separators outright, because its
        // resolver only ever asks for a name; the pack root keeps them,
        // because a cooked GLB resolves its own images through them.
        const bad = name === "" || name.includes("..") || (!entry.flat && name.endsWith("/"));
        const fileMismatch = entry.file !== undefined && name !== entry.file;
        const path =
          bad || fileMismatch || (entry.flat && name.includes("/"))
            ? undefined
            : entry.file === undefined
              ? `${entry.dir}/${name}`
              : entry.dir;
        if (path === undefined || !existsSync(path) || !statSync(path).isFile()) {
          next();
          return;
        }
        response.setHeader(
          "content-type",
          types[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream",
        );
        response.setHeader("cache-control", "no-cache");
        createReadStream(path).pipe(response);
      });
  };
  return {
    name: "strata-prepared-assets",
    configureServer: serve,
    configurePreviewServer(server) {
      // Serve the built manifest and player together. The native copies have different byte sizes.
      if (existsSync(join(server.config.build.outDir, manifestName))) {
        serve(server, true);
      } else serve(server);
    },
    async writeBundle({ dir }) {
      if (!dir || process.env.TN_ENGINE !== "threenative") return;
      const { losslessWebModelPass } = await import("@threenative/assets");
      const pass = losslessWebModelPass();
      const manifest = existsSync(manifestPath)
        ? JSON.parse(readFileSync(manifestPath, "utf8"))
        : undefined;
      for (const name of readdirSync(dir, { recursive: true })) {
        if (!name.endsWith(".glb")) continue;
        const path = join(dir, name);
        const logical = name.replaceAll("\\", "/");
        const input = readFileSync(path);
        const result = await pass.apply(input, logical);
        const bytes = Buffer.isBuffer(result) ? result : result.buffer;
        if (bytes.length < input.length) writeFileSync(path, bytes);
        const entry = manifest?.entries[logical];
        if (entry) {
          entry.bytes = Math.min(input.length, bytes.length);
          if (!Buffer.isBuffer(result)) Object.assign(entry, result.entry);
        }
      }
      if (manifest) writeFileSync(join(dir, manifestName), JSON.stringify(manifest));
    },
    generateBundle() {
      // The baked terrain JSON is fetched, never imported: a 7–12 MB JSON module cost about 3 s to
      // compile in dev, where fetch and JSON.parse take a sixth of that. Which world files a build
      // carries is the bake's own manifest (`scripts/bake/world-files.mjs`), so a bake change cannot
      // leave the build short of a prop package the game fetches.
      this.emitFile({
        type: "asset",
        fileName: "mannequin.glb",
        source: readFileSync(fileURLToPath(new URL(MANNEQUIN, import.meta.url))),
      });
      for (const file of worldFiles(WORLD_DIR)) {
        let source = readFileSync(new URL(`./src/world/${file}`, import.meta.url));
        if (file === "horizon.json") {
          const fields = JSON.parse(source.toString());
          for (const [name, field] of Object.entries(fields)) {
            if (!BIOMES[name as keyof typeof BIOMES]?.surveyCollar) continue;
            const { bytes, relief } = bakeRelief(field as Parameters<typeof bakeRelief>[0]);
            fields[name].relief = relief;
            this.emitFile({
              type: "asset",
              fileName: `world/${relief.sha256}.relief.bin`,
              source: bytes,
            });
          }
          source = Buffer.from(JSON.stringify(fields));
        }
        this.emitFile({ type: "asset", fileName: `world/${file}`, source });
      }
    },
  };
}

export default defineConfig({
  // The starter PBR sets are the terrain package's prepared art, served to the game rather than
  // duplicated into this example's `public/`: `/leafy_grass/…` reaches the same bytes in dev and in
  // a build, and `ctx.assets` loads them by that path.
  publicDir: await starterAssetsDir(),
  plugins: [
    // Always on: the plugin writes the page's `__TN_INIT__` record that `game.start()` requires.
    // `TN_ENGINE=threenative pnpm dev` serves the forest on the owned Wasm engine (threenative.config.ts),
    // with the same local art as the three.js path, so the two arms compare one asset set.
    createWebBrandPlugin(),
    terrainEditor({
      documentPath: fileURLToPath(new URL("./terrain/world.json", import.meta.url)),
    }),
    preparedAssets(),
  ],
  server: { host: "127.0.0.1" },
  optimizeDeps: { exclude: ["@threenative/terrain/editor"] },
});
