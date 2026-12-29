import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, createServer } from "vite";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { threenative } from "../src/kit-plugins.js";

/**
 * Every Vite plugin a template imports must actually be in its `plugins` array.
 *
 * `react()` and `tailwindcss()` were dropped from all six React templates by a commit that meant
 * to remove a third plugin from the same line. Nothing failed: the imports stayed, so the file
 * still type-checked, Vite still built, and `@import "tailwindcss"` still produced a stylesheet —
 * the theme and preflight, with an empty `@layer utilities`. Every class name in `src/ui/` became
 * an inert string. The scaffolded HUD rendered unstyled on web, desktop and Android alike for as
 * long as that stood, and the only symptom was a screenshot nobody diffed.
 *
 * An unused import is the signature of the mistake, so that is what this checks.
 */
const TEMPLATE_ROOT = path.resolve("packages/create-threenative/templates");

/** Plugin factories, by the identifier a template imports them under. */
const PLUGIN_IMPORT = /^import\s+(\w+)\s+from\s+"(@tailwindcss\/vite|@vitejs\/plugin-react)";$/gm;

const templates = async (): Promise<readonly string[]> =>
  (await readdir(TEMPLATE_ROOT, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

describe("template vite configs", () => {
  it("wires every plugin the template imports", async () => {
    const unwired: string[] = [];
    for (const template of await templates()) {
      const file = path.join(TEMPLATE_ROOT, template, "vite.config.ts");
      const source = await readFile(file, "utf8").catch(() => null);
      if (source === null) continue;
      const plugins = /plugins:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? "";
      for (const [, identifier] of source.matchAll(PLUGIN_IMPORT)) {
        if (!plugins.includes(`${identifier}(`)) unwired.push(`${template}: ${identifier}`);
      }
    }
    expect(unwired).toEqual([]);
  });

  it("gives every template with a React UI both the React and Tailwind plugins", async () => {
    const missing: string[] = [];
    for (const template of await templates()) {
      const hasReactUi = await readdir(path.join(TEMPLATE_ROOT, template, "src", "ui"))
        .then((entries) => entries.some((entry) => entry.endsWith(".tsx")))
        .catch(() => false);
      if (!hasReactUi) continue;
      const source = await readFile(path.join(TEMPLATE_ROOT, template, "vite.config.ts"), "utf8");
      const plugins = /plugins:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? "";
      // Named rather than inferred: a React UI that Tailwind never scanned still builds, and
      // ships a stylesheet with no utilities in it.
      if (!plugins.includes("react(")) missing.push(`${template}: react()`);
      if (!plugins.includes("tailwindcss(")) missing.push(`${template}: tailwindcss()`);
    }
    expect(missing).toEqual([]);
  });

  it("mounts every shared plugin through threenative(), first, in every template (PRD-915)", async () => {
    // Engine freshness (a stale tarball build called out at boot), the brand and web engine, the
    // engine catalog (a refused three import fails at the edit, PRD-830), the Asset Library, the
    // asset watch and the dev-server defaults: one call, so no kit can drop one of them.
    const unwired: string[] = [];
    for (const template of await templates()) {
      const source = await readFile(path.join(TEMPLATE_ROOT, template, "vite.config.ts"), "utf8");
      const plugins = /plugins:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? "";
      if (!plugins.trimStart().startsWith("threenative()")) unwired.push(template);
    }
    expect(unwired).toEqual([]);
    expect(threenative().map((plugin) => plugin.name)).toEqual([
      "threenative-scaffold-required",
      "threenative-engine-freshness",
      "threenative-web-brand",
      "threenative-freeze-report",
      "threenative-engine-catalog",
      "threenative-kernels",
      "threenative-asset-library",
      "threenative-assets-watch",
      "threenative-pack-animations",
      "threenative-kit-defaults",
    ]);
    expect(
      threenative({ assetLibrary: false, assetsWatch: false }).map((p) => p.name),
    ).not.toContain("threenative-asset-library");
  });

  // PRD-1048. A game that runs plain `vite build` gets the packed clips too, and nothing else changes.
  it("packs the clips of the models a plain vite build copies or imports", async () => {
    const model = await readFile(
      path.resolve("packages/create-threenative/template-assets/assets/mannequin.glb"),
    );
    const built = async (config: object) => {
      const root = await makeTempDir("tn-kit-clips-");
      await mkdir(path.join(root, "public/men"), { recursive: true });
      await writeFile(path.join(root, "package.json"), '{"name":"clips","version":"1.0.0"}\n');
      await writeFile(
        path.join(root, "index.html"),
        '<!doctype html><title>t</title><script type="module" src="/main.js"></script>',
      );
      await writeFile(
        path.join(root, "main.js"),
        'console.log(new URL("./gun.glb", import.meta.url).href);\n',
      );
      await writeFile(path.join(root, "gun.glb"), model);
      await writeFile(
        path.join(root, "threenative.config.ts"),
        `export default ${JSON.stringify(config)};\n`,
      );
      await writeFile(path.join(root, "public/men/hero.glb"), model);
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [
          threenative().filter((p) => p.name === "threenative-pack-animations"),
          {
            name: "own-assets",
            generateBundle() {
              this.emitFile({ type: "asset", fileName: "own.glb", source: model });
            },
          },
        ],
      });
      const read = (file: string) => readFile(path.join(root, file));
      expect((await read("public/men/hero.glb")).equals(model)).toBe(true);
      // The game's own next tool may have to open what its own plugin wrote.
      expect((await read("dist/own.glb")).equals(model)).toBe(true);
      const gun = (await readdir(path.join(root, "dist/assets"))).find((f) => f.endsWith(".glb"));
      return Promise.all(
        ["dist/men/hero.glb", `dist/assets/${gun}`].map(async (file) =>
          (await read(file)).includes("TN_animation_acl"),
        ),
      );
    };
    expect(await built({})).toEqual([true, true]);
    expect(await built({ engine: "threejs" })).toEqual([false, false]);
    expect(await built({ assets: { models: "none" } })).toEqual([false, false]);
  });

  it("keeps a build's own single input: the native HUD build does not get main.html back", async () => {
    // The native build sets one input and turns code splitting off, then calls build(); plugin
    // config hooks run inside build(), so the kit defaults merged main.html back in and Vite refused
    // two inputs without code splitting (merge queue, 2026-11-24, starter desktop artifact).
    const root = await makeTempDir("tn-kit-input-");
    for (const page of ["index.html", "main.html"])
      await writeFile(path.join(root, page), "<!doctype html><title>t</title>");
    const defaults = threenative().filter((p) => p.name === "threenative-kit-defaults");
    const out = (await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: defaults,
      build: {
        outDir: path.join(root, "dist"),
        write: false,
        rolldownOptions: {
          input: { index: path.join(root, "index.html") },
          output: { codeSplitting: false },
        },
      },
    })) as { output: { fileName: string }[] };
    expect(out.output.map((file) => file.fileName)).toContain("index.html");
    expect(out.output.map((file) => file.fileName)).not.toContain("main.html");
  });

  it("holds dev servers that call watchAssets directly until the first cook settles", async () => {
    // A fresh scaffold's `public/` holds only the icon and favicon, so until the dev pipeline
    // cooks `assets/` into it every request answers from the source fallback and
    // `/assets.manifest.json` 404s. The cook is ~19 s on a cold project, and Vite was ready in
    // 431 ms, so the page loaded inside the cook window and the `via` marker read "source" for
    // every resource — a manifest assertion failing on a boot race, reported 2026-10-01 on
    // template-nonvisual (starter 1/3) with every other assertion in the scenario green.
    const ungated: string[] = [];
    for (const root of [TEMPLATE_ROOT, path.resolve("examples")]) {
      for (const entry of await readdir(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const file = path.join(root, entry.name, "vite.config.ts");
        const source = await readFile(file, "utf8").catch(() => null);
        if (source === null || !source.includes("watchAssets(")) continue;
        const gated =
          /async configureServer\(server\)/.test(source) && source.includes("await handle.ready");
        if (!gated) ungated.push(path.relative(process.cwd(), file));
      }
    }
    expect(ungated).toEqual([]);
  });
});

function tailwindSourceProblems(template: string, source: string): string[] {
  if (!source.includes('@import "tailwindcss"')) return [];
  const problems: string[] = [];
  if (!source.includes('@import "tailwindcss" source(none);'))
    problems.push(`${template}: automatic source detection still scans the project root`);
  for (const declaration of ['@source "../index.html";', '@source "./";'])
    if (!source.includes(declaration)) problems.push(`${template}: missing ${declaration}`);
  return problems;
}

async function proofArtifactProject(): Promise<string> {
  const root = await makeTempDir("tn-proof-artifact-reload-");
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(path.join(root, "proof-artifacts", "0"), { recursive: true });
  await writeFile(
    path.join(root, "package.json"),
    JSON.stringify({ name: "proof-reload", type: "module" }),
  );
  await writeFile(
    path.join(root, "index.html"),
    '<script type="module" src="/src/main.js"></script>',
  );
  await writeFile(path.join(root, "src/main.js"), 'import "./style.css";\n');
  await writeFile(path.join(root, "proof-artifacts", "0", "capture.json"), '{"probe":1}\n');
  await copyFile(
    path.join(TEMPLATE_ROOT, "shooter", "src", "style.css"),
    path.join(root, "src", "style.css"),
  );
  return root;
}

describe("template stylesheets", () => {
  it("ignores playtest proof output in the dev server watcher", () => {
    const defaults = threenative().find((plugin) => plugin.name === "threenative-kit-defaults") as
      | { readonly config?: (user: Record<string, unknown>) => unknown }
      | undefined;
    const config = defaults?.config?.({});
    const ignored = (config as { server?: { watch?: { ignored?: readonly string[] } } } | undefined)
      ?.server?.watch?.ignored;
    expect(ignored).toEqual(expect.arrayContaining(["**/proof-artifacts/**", "**/captures/**"]));
  });

  it("pins Tailwind to the game's own sources so a playtest artifact cannot reload the page", async () => {
    const missing: string[] = [];
    for (const template of await templates()) {
      const stylesheet = path.join(TEMPLATE_ROOT, template, "src", "style.css");
      const source = await readFile(stylesheet, "utf8").catch(() => null);
      if (source !== null) missing.push(...tailwindSourceProblems(template, source));
    }
    expect(missing).toEqual([]);
  });

  it("never reloads the page when a proof artifact changes under a kit's dev server", async () => {
    const root = await proofArtifactProject();
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [tailwindcss()],
      server: { port: 0, strictPort: false, watch: { usePolling: true, interval: 50 } },
    });
    try {
      await server.listen();
      await server.transformRequest("/src/style.css");
      const reloads: unknown[] = [];
      const hot = server.environments.client.hot;
      const send = hot.send.bind(hot);
      hot.send = ((payload: { type?: string }) => {
        if (payload?.type === "full-reload") reloads.push(payload);
        send(payload as never);
      }) as typeof hot.send;
      await writeFile(path.join(root, "proof-artifacts", "0", "capture.json"), '{"probe":2}\n');
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(reloads).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it("never paints a background on body, in a stylesheet the UI layer imports", async () => {
    const painted: string[] = [];
    for (const template of await templates()) {
      const stylesheet = path.join(TEMPLATE_ROOT, template, "src", "style.css");
      const source = await readFile(stylesheet, "utf8").catch(() => null);
      if (source === null) continue;
      const uiEntry = path.join(TEMPLATE_ROOT, template, "src", "ui", "main.tsx");
      const ui = await readFile(uiEntry, "utf8").catch(() => null);
      if (ui === null || !ui.includes("style.css")) continue;
      // `src/ui/main.tsx` is what the platform's transparent web view loads over the game. A
      // `body` background in a stylesheet it imports is an opaque sheet over the rendered frame —
      // and it stayed invisible for as long as `@theme` went unprocessed and left the custom
      // property undefined, so the first thing that fixed Tailwind blacked out every native game.
      const body = /^body \{([^}]*)\}/m.exec(source)?.[1] ?? "";
      if (/(^|[\s;])background(-color)?\s*:/.test(body)) painted.push(template);
    }
    expect(painted).toEqual([]);
  });
});

describe("template dependencies", () => {
  it("gives every template on Vite 8 its own esbuild", async () => {
    const missing: string[] = [];
    for (const template of await templates()) {
      const manifest = await readFile(
        path.join(TEMPLATE_ROOT, template, "package.json"),
        "utf8",
      ).catch(() => null);
      if (manifest === null) continue;
      const parsed = JSON.parse(manifest) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const all = { ...parsed.dependencies, ...parsed.devDependencies };
      // Vite 8 builds with rolldown and no longer carries esbuild, which is what the framework's
      // TypeScript config loader transpiles `threenative.config.ts` with. Three templates shipped
      // without it: their scaffolds could not load their own config at all, and said so as a
      // missing transpiler, which reads like a broken install rather than a missing dependency.
      if (all.vite === undefined) continue;
      if (all.esbuild === undefined) missing.push(template);
    }
    expect(missing).toEqual([]);
  });
});
