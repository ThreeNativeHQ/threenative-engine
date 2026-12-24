// The full-engine CDN folder (PRD-967): one entry per bare name a game imports, built with the
// engine's own web-engine plugin so `three` resolves to the Wasm engine. `base: "./"` keeps every
// chunk and .wasm URL relative to the entry, so the folder works from any CDN path.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import {
  ZERO_BUILD_MANIFEST,
  ZERO_BUILD_NOTICES,
  noticeProblems,
  renderNotices,
  sha256Of,
} from "../core/scripts/build-zero-build.mjs";
// Workspace-only: the plugin is not a public export of create-threenative, and Vite bundles this config.
import { createWebEnginePlugin } from "../create-threenative/src/web-engine.ts";
import { engineThirdParty } from "./scripts/engine-notices.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const entries = readdirSync(`${here}engine-src`).filter((file) => file.endsWith(".js"));
// The bare name each entry re-exports (`export * from "<name>";`), so the folder states its own import map.
const importMap = {
  imports: Object.fromEntries(
    entries.map((file) => {
      const name = /from "([^"]+)"/u.exec(readFileSync(`${here}engine-src/${file}`, "utf8"))?.[1];
      if (name === undefined)
        throw new Error(`TN_ENGINE_ENTRY: engine-src/${file} re-exports no module.`);
      return [name, `./${file.replace(/\.js$/u, ".mjs")}`];
    }),
  ),
};
const { version } = JSON.parse(readFileSync(`${here}package.json`, "utf8"));
const outDir = `${here}dist/engine`;
let thirdParty = [];
const wasm = fileURLToPath(
  new URL("../runtime-native/build/web/tn-native-engine-web.mjs", import.meta.url),
);

export default defineConfig({
  plugins: [
    createWebEnginePlugin({ engine: "threenative", singleThread: true, wasm }),
    {
      // Paths are relative to the folder: a page resolves them against the folder URL it pins.
      name: "threenative-engine-import-map",
      generateBundle(_, bundle) {
        this.emitFile({
          type: "asset",
          fileName: "importmap.json",
          source: `${JSON.stringify(importMap, null, 2)}\n`,
        });
        thirdParty = engineThirdParty({
          moduleIds: [...this.getModuleIds()],
          assets: Object.values(bundle)
            .filter((item) => item.type === "asset")
            .map((item) => path.basename(item.fileName)),
          root: here,
        });
        this.emitFile({
          type: "asset",
          fileName: ZERO_BUILD_NOTICES,
          source: renderNotices(version, thirdParty, [
            "The threenative engine folder bundles the packages and native libraries below. Each section",
            "gives the name, its version and the full text of its license file or license notice.",
          ]),
        });
      },
      // Last: every file with its bytes and sha256, then the fail-closed notices check.
      closeBundle() {
        // A failed generateBundle leaves no notices: let its own error stand.
        if (thirdParty.length === 0) return;
        const walk = (dir) =>
          readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
            entry.isDirectory()
              ? walk(path.join(dir, entry.name))
              : [path.relative(outDir, path.join(dir, entry.name))],
          );
        const three = thirdParty.find((item) => item.name === "three");
        const manifest = {
          name: "threenative-engine",
          version,
          importMap: "importmap.json",
          three: three?.version,
          files: walk(outDir)
            .filter((file) => file !== ZERO_BUILD_MANIFEST)
            .sort()
            .map((file) => {
              const bytes = readFileSync(path.join(outDir, file));
              return {
                path: file,
                bytes: statSync(path.join(outDir, file)).size,
                sha256: sha256Of(bytes),
              };
            }),
          thirdParty: thirdParty.map(({ name, version: v, license, licenseFiles, text }) => ({
            name,
            version: v,
            license,
            licenseFiles,
            sha256: sha256Of(text),
          })),
        };
        const problems = noticeProblems(
          manifest,
          readFileSync(path.join(outDir, ZERO_BUILD_NOTICES), "utf8"),
        );
        if (problems.length > 0)
          throw new Error(`TN_ENGINE_NOTICE_MISSING: ${problems.join("; ")}`);
        writeFileSync(
          path.join(outDir, ZERO_BUILD_MANIFEST),
          `${JSON.stringify(manifest, null, 2)}\n`,
        );
      },
    },
  ],
  base: "./",
  // This folder is the HTML route, not a project: core refuses that route where Vite set a mode.
  define: { "import.meta.env.MODE": "undefined" },
  logLevel: "warn",
  build: {
    outDir: "dist/engine",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: Object.fromEntries(
        entries.map((file) => [file.replace(/\.js$/u, ""), `engine-src/${file}`]),
      ),
      preserveEntrySignatures: "strict",
      output: {
        format: "es",
        entryFileNames: "[name].mjs",
        chunkFileNames: "c/[name]-[hash].mjs",
        assetFileNames: "a/[name]-[hash][extname]",
      },
    },
  },
});
