/**
 * PRD-830: a `three` export the Wasm engine refuses fails at the import line, in `pnpm dev` and in
 * `threenative build`, not at the first frame. The refusals here come from the runtime's own
 * binding (`bindUpstreamExports`, the catalog and the registry classes); only the Wasm boot is
 * replaced, because the unit lane has no built engine. Every kit build runs the real boot (AC-3).
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bindUpstreamExports } from "../../three-native/src/browser-entry.js";
import { type ICatalog, loadCatalog } from "../../three-native/src/catalog.js";
import { esmEntry, refusalsOf } from "../src/web-engine.js";

const REPO = process.cwd();
const catalog: ICatalog = loadCatalog(REPO);
const registry = JSON.parse(
  await readFile(path.join(REPO, "packages/three-native/api/native-registry.json"), "utf8"),
) as { classes: Record<string, unknown> };
const classes = Object.fromEntries(
  Object.keys(registry.classes).map((name) => [name, class {}] as const),
);
const fromCore = createRequire(path.join(REPO, "packages/core/package.json"));
const names = [
  ...new Set(
    (
      await Promise.all(
        ["three", "three/webgpu", "three/tsl"].map(
          (id) => import(pathToFileURL(esmEntry(fromCore.resolve(id))).href) as Promise<object>,
        ),
      )
    ).flatMap((module) => Object.keys(module)),
  ),
].filter((name) => name !== "default");
const refusals = refusalsOf(bindUpstreamExports(names, catalog, classes), names);

/** What booting the installed engine yields; a case swaps it to model a failed boot. */
let boot: () => Promise<ReadonlyMap<string, string>> = async () => refusals;
vi.mock("../src/web-engine.js", async (original) => ({
  ...(await original<typeof import("../src/web-engine.js")>()),
  upstreamRefusals: () => boot(),
}));

const { createEngineCatalogPlugin } = await import("../src/engine-catalog.js");

/** An `unsupported` catalog entry the registry does not bind, so its own diagnostic is what throws. */
const unsupported = catalog.entries.find(
  (entry) =>
    entry.source === "three" &&
    entry.status.kind === "unsupported" &&
    entry.kind === "class" &&
    !Object.hasOwn(classes, entry.name),
);
const partial = catalog.entries.find(
  (entry) =>
    entry.source === "three" && entry.status.kind === "partial" && !refusals.has(entry.name),
);

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
  boot = async () => refusals;
});

async function game(engine?: "threejs" | "threenative"): Promise<string> {
  const root = await makeTempDir("threenative-engine-catalog-");
  roots.push(root);
  await mkdir(path.join(root, "src"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fox", type: "module" }));
  await writeFile(
    path.join(root, "threenative.config.ts"),
    engine === undefined
      ? "export default {};\n"
      : `export default { engine: ${JSON.stringify(engine)} };\n`,
  );
  return root;
}

/** A port this shard is not using, for the one case that drives a real dev server. */
async function freePort(): Promise<number> {
  const probe = createNetServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("the probe bound no port");
  return address.port;
}

interface IFailure {
  readonly message: string;
  readonly loc?: { readonly line: number; readonly column: number };
}

/** Runs the plugin's transform on one file as Vite would, returning the error or warning it raised. */
async function transform(
  root: string,
  file: string,
  code: string,
  mode?: "error" | "warn",
  cacheDir?: string,
) {
  const plugin = createEngineCatalogPlugin(mode === undefined ? {} : { mode });
  await plugin.configResolved({ root, cacheDir });
  const raised: { error?: IFailure; warning?: string } = {};
  await plugin.transform
    .call(
      {
        error: (failure: IFailure): never => {
          raised.error = failure;
          throw new Error(failure.message);
        },
        warn: (message: string) => {
          raised.warning = message;
        },
      },
      code,
      path.join(root, file),
    )
    .catch(() => undefined);
  return raised;
}

describe("createEngineCatalogPlugin", () => {
  beforeAll(() => {
    expect(unsupported, "the catalog has an unbound unsupported class").toBeDefined();
    expect(partial, "the catalog has a bound partial entry").toBeDefined();
  });

  it("includes exports from the classic Three.js entry point", () => {
    expect(names).toContain("WebGLRenderer");
  });

  it("accepts a quadratic Bézier tube in the preview transform", async () => {
    const root = await game();
    const code =
      'import { QuadraticBezierCurve3, TubeGeometry } from "three";\n' +
      "export const tube = new TubeGeometry(new QuadraticBezierCurve3());";
    expect(refusals.has("QuadraticBezierCurve3")).toBe(false);
    expect(await transform(root, "src/tube.ts", code)).toEqual({});
  });

  it("refuses an uncatalogued import at its line with the runtime's code", async () => {
    const root = await game();
    const { error } = await transform(
      root,
      "src/shapes.ts",
      'import { Mesh } from "three";\nimport {\n  BoxGeometry,\n  BufferGeometryLoader,\n} from "three";\n',
    );
    expect(error?.message).toContain("TN_NATIVE_UNCATALOGUED_BUFFERGEOMETRYLOADER");
    expect(error?.message).toContain("src/shapes.ts:4:3");
    expect(error?.loc).toEqual({ file: path.join(root, "src/shapes.ts"), line: 4, column: 2 });
  });

  it("refuses an unsupported entry with that entry's own diagnostic", async () => {
    const root = await game();
    const name = unsupported?.name ?? "";
    const { error } = await transform(root, "src/a.ts", `import { ${name} } from "three";\n`);
    expect(unsupported?.status.kind === "unsupported" && unsupported.status.diagnostic).toBe(
      refusals.get(name),
    );
    expect(error?.message).toContain(`${refusals.get(name)}: ${name}`);
  });

  it("passes a partial entry, an import type, a type-only specifier and an aliased bound name", async () => {
    const root = await game();
    const { error, warning } = await transform(
      root,
      "src/b.ts",
      [
        `import { ${partial?.name} as Thing, Mesh } from "three";`,
        'import type { BufferGeometryLoader } from "three";',
        'import { type AONode, Vector3 } from "three/webgpu";',
        '// import { BufferGeometryLoader } from "three";',
        "",
      ].join("\n"),
    );
    expect({ error, warning }).toEqual({});
  });

  it("checks only the game's own files, not a linked engine package outside its root", async () => {
    const root = await game();
    const source = 'import { BufferGeometryLoader } from "three";\n';
    const linked = await transform(root, "../engine/packages/core/dist/index.js", source);
    const installed = await transform(root, "node_modules/@threenative/core/dist/index.js", source);
    expect({ linked, installed }).toEqual({ linked: {}, installed: {} });
    // Vite's prebundled dependencies follow `cacheDir`, which a game may move out of node_modules.
    const cache = path.join(root, ".vite");
    expect(await transform(root, ".vite/deps/core.js", source, "error", cache)).toEqual({});
    expect((await transform(root, "src/a.ts", source, "error", cache)).error).toBeDefined();
  });

  it("names a mismatched engine pair when the installed Wasm engine does not boot", async () => {
    boot = async () => {
      throw new Error("TN_ABI_6: TSL constant:modelViewProjection");
    };
    const root = await game();
    const source = 'import { Mesh } from "three";\n';
    const { error } = await transform(root, "src/a.ts", source);
    expect(error?.message).toMatch(
      /^TN_ENGINE_CATALOG: the installed Wasm engine did not boot .*TN_ABI_6.*pnpm up --latest create-threenative @threenative\/\*/u,
    );
    const { warning } = await transform(root, "src/a.ts", source, "warn");
    expect(warning).toMatch(/^TN_ENGINE_CATALOG: the installed Wasm engine did not boot/u);
  });

  it("is off under engine threejs and says so once", async () => {
    const root = await game("threejs");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const { error } = await transform(
        root,
        "src/c.ts",
        'import { BufferGeometryLoader } from "three";\n',
      );
      expect(error).toBeUndefined();
      expect(info.mock.calls.map((call) => String(call[0]))).toEqual([
        "TN_ENGINE_CATALOG: off (engine threejs)",
      ]);
    } finally {
      info.mockRestore();
    }
  });

  it('downgrades to a warning under mode "warn" and names the override', async () => {
    const root = await game();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const { error, warning } = await transform(
        root,
        "src/d.ts",
        'import { BufferGeometryLoader } from "three";\n',
        "warn",
      );
      expect(error).toBeUndefined();
      expect(warning).toContain("TN_NATIVE_UNCATALOGUED_BUFFERGEOMETRYLOADER");
      expect(String(info.mock.calls[0]?.[0])).toMatch(/^TN_ENGINE_CATALOG: warn/u);
    } finally {
      info.mockRestore();
    }
  });

  it("shows the dev overlay error with the code and file:line after one save (AC-4)", async () => {
    const { createServer } = await import("vite");
    const root = await game();
    const main = path.join(root, "src/main.ts");
    await writeFile(main, "export const ready = true;\n");
    const port = await freePort();
    const server = await createServer({
      root,
      logLevel: "silent",
      configFile: false,
      plugins: [createEngineCatalogPlugin()],
      // `port: 0` is Vite's "unset", not "any port": it fell back to the default 5173, so this
      // server raced every other Vite server in the shard on one shared port — a run talked to a
      // sibling's server and got 200, the next found nothing there and got ECONNREFUSED. A port
      // nothing else is using, on IPv4 loopback, is the only address the request below assumes.
      server: { host: "127.0.0.1", port, strictPort: true, ws: false },
    });
    const overlay: { message?: string; loc?: { line: number; column: number } }[] = [];
    const hot = server.environments.client.hot;
    const send = hot.send.bind(hot);
    hot.send = ((payload: { type: string; err?: (typeof overlay)[number] }) => {
      if (payload.type === "error" && payload.err !== undefined) overlay.push(payload.err);
      return send(payload as never);
    }) as typeof hot.send;
    try {
      await server.listen();
      const url = `http://127.0.0.1:${port}/src/main.ts`;
      expect((await fetch(url)).status).toBe(200);
      await writeFile(
        main,
        'export const ready = true;\nimport { BufferGeometryLoader } from "three";\nexport const t = BufferGeometryLoader;\n',
      );
      // The save is the trigger, not the moment Vite is done. Its own watcher handling — drop the
      // cached transform, re-read the file, send the overlay — runs on its own schedule, so a
      // request issued off the raw `change` event was answered from the pre-save cache on a loaded
      // runner. Wait for what the developer sees, and fail naming the state it stalled in.
      await vi.waitFor(
        async () =>
          expect({ status: (await fetch(url)).status, overlay: overlay.length > 0 }).toEqual({
            status: 500,
            overlay: true,
          }),
        { timeout: 20_000 },
      );
      expect(overlay[0]?.message).toContain(
        'TN_NATIVE_UNCATALOGUED_BUFFERGEOMETRYLOADER: BufferGeometryLoader from "three" is not available on the Wasm engine (src/main.ts:2:10)',
      );
      expect(overlay[0]?.loc).toMatchObject({ line: 2, column: 9 });
    } finally {
      await server.close();
    }
  }, 30_000);

  it("fails a real Vite build at the import line, and the threejs build passes", async () => {
    const { build } = await import("vite");
    const run = async (root: string) =>
      build({
        root,
        logLevel: "silent",
        configFile: false,
        plugins: [createEngineCatalogPlugin()],
        build: {
          write: false,
          lib: { entry: path.join(root, "src/main.ts"), formats: ["es"] },
          rollupOptions: { external: [/^three/u] },
        },
      });
    const source =
      'import { BufferGeometryLoader } from "three";\nexport const t = BufferGeometryLoader;\n';
    const refused = await game();
    await writeFile(path.join(refused, "src/main.ts"), source);
    await expect(run(refused)).rejects.toThrow(
      /TN_NATIVE_UNCATALOGUED_BUFFERGEOMETRYLOADER: BufferGeometryLoader from "three" .*src\/main\.ts:1:10/u,
    );
    const upstream = await game("threejs");
    await writeFile(path.join(upstream, "src/main.ts"), source);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await expect(run(upstream)).resolves.toBeDefined();
    } finally {
      info.mockRestore();
    }
  });
});

describe("the Asset Library story frame (PRD-915)", () => {
  it("imports no three name the engine refuses: a code story runs on the game's engine", async () => {
    // `Spherical` blanked every story in a kit (TN_NATIVE_UNBOUND_SPHERICAL) until the engine bound it;
    // `BufferGeometryLoader` is a name the engine still refuses, so it holds the lock (TetrahedronGeometry was one until PRD-960 bound it).
    const source = await readFile(
      path.join(REPO, "packages/create-threenative/src/asset-library/story-frame.ts"),
      "utf8",
    );
    const imported = [
      ...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"three(?:\/webgpu)?";/gu),
    ].flatMap((match) =>
      (match[1] ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "" && !name.startsWith("type ")),
    );
    // The offline list above also refuses names the runtime binds in JS (GridHelper, WebGPURenderer);
    // the real boot (`upstreamRefusals` on a kit) refused only one name then, and this one is the lock now.
    expect(refusals.has("BufferGeometryLoader")).toBe(true);
    expect(imported.length).toBeGreaterThan(5);
    expect(imported).not.toContain("BufferGeometryLoader");
    // Nor a renderer member the engine refuses: `setAnimationLoop` throws on the Wasm renderer.
    expect(source).not.toContain("setAnimationLoop(");
    // And it resets `info` per frame: the engine's draw count adds up until reset (7 became 3022).
    expect(source).toContain("renderer.info.reset();");
  });
});
