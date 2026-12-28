// A cook writes many files into `public/` (models, KTX2 images, the pending receipt), and Vite reloaded
// the page for each: 45 reloads in one second on the racing kit, each reload a new WebGPU device, until
// the GPU ran out of memory (VK_ERROR_OUT_OF_DEVICE_MEMORY). The kit's asset watch now drops every
// `public/` update and reloads the page once per settled cook. This runs the generated plugin in a real
// Vite dev server.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Plugin, type ViteDevServer, createServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { createAssetsWatchPlugin } from "../src/kit-plugins.js";

interface IWatchOptions {
  readonly config?: { readonly source?: string };
  readonly onChange?: (summary: { compiled: string[]; failed: string[] }) => void;
}

const watch = vi.hoisted(() => ({ fn: (_options: IWatchOptions): unknown => undefined }));
vi.mock("@threenative/assets", () => ({
  watchAssets: (options: IWatchOptions) => watch.fn(options),
}));
vi.mock("../src/config.js", () => ({
  loadConfig: async () => ({ assets: { source: "custom-assets" } }),
}));

/** The kit's asset watch, the one `threenative()` mounts, cooking through a stand-in. */
async function generatedPlugin(watchAssets: (options: IWatchOptions) => unknown): Promise<Plugin> {
  watch.fn = watchAssets;
  return createAssetsWatchPlugin() as unknown as Plugin;
}

let server: ViteDevServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("the kit's asset watch under a cook", () => {
  it("holds the server until the first cook settles, then logs that it settled", async () => {
    let settleCook!: () => void;
    const ready = new Promise<void>((resolve) => {
      settleCook = resolve;
    });
    const watchAssets = vi.fn(() => ({ ready, close: () => undefined }));
    watch.fn = watchAssets;
    const logger = { info: vi.fn(), error: vi.fn() };
    let configured = false;
    const setup = createAssetsWatchPlugin()
      .configureServer({
        config: { root: "/game", publicDir: "/game/public", logger },
        ws: { send: vi.fn() },
      })
      .then(() => {
        configured = true;
      });

    await expect.poll(() => watchAssets.mock.calls.length).toBe(1);
    expect(watchAssets).toHaveBeenCalledWith(
      expect.objectContaining({ config: { source: "custom-assets" } }),
    );
    // A page served inside the cook window reads every resource from the source fallback, so the
    // server must not answer until the cook it started has finished, and the settle line is the only
    // signal a bake script outside Vite gets.
    expect(configured).toBe(false);
    expect(logger.info).not.toHaveBeenCalled();

    settleCook();
    await setup;
    expect(configured).toBe(true);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith("threenative assets: first cook settled");
  });

  it("reloads the page once per settled cook, never once per file written into public/", async () => {
    const root = await makeTempDir("tn-assets-reload-");
    await mkdir(path.join(root, "public"), { recursive: true });
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "reload", type: "module" }),
    );
    await writeFile(
      path.join(root, "index.html"),
      '<script type="module" src="/src/main.js"></script>',
    );
    // A module whose import failed to resolve is re-run by every file Vite sees created, so a cook's
    // every output reloaded the page. A game has one whenever an import names a file not written yet.
    await writeFile(path.join(root, "src/main.js"), 'import "./not-written-yet.js";\n');
    let onChange: IWatchOptions["onChange"];
    const plugin = await generatedPlugin((options) => {
      onChange = options.onChange;
      return { ready: Promise.resolve(), close: () => undefined };
    });
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin],
      server: { port: 0, strictPort: false },
    });
    const reloads: unknown[] = [];
    const hot = server.environments.client.hot;
    const send = hot.send.bind(hot);
    hot.send = ((payload: { type?: string }) => {
      if (payload?.type === "full-reload") reloads.push(payload);
      send(payload as never);
    }) as typeof hot.send;
    await server.listen();
    await server.transformRequest("/src/main.js").catch(() => undefined);

    const seen = new Set<string>();
    server.watcher.on("add", (file: string) => seen.add(path.basename(file)));
    const outputs = [
      "track.glb",
      "track.ktx2",
      ".bake.pending-receipt.json",
      "assets.manifest.json",
    ];
    for (const name of outputs) await writeFile(path.join(root, "public", name), name);
    await expect.poll(() => seen.size, { timeout: 5000 }).toBe(outputs.length);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(reloads).toEqual([]);

    // The cook settled: one reload for the whole burst, and none for a burst that published nothing.
    onChange?.({ compiled: [], failed: ["broken.png"] });
    expect(reloads).toEqual([]);
    onChange?.({ compiled: ["track.glb", "track.png"], failed: [] });
    expect(reloads).toEqual([{ type: "full-reload" }]);
  }, 20_000);
});

// Vite serves a `public/` file only once its own watcher has named it, and answers any other with the
// page. On a loaded machine the first request won, and a model's shared image arrived as text/html.
it("serves what a cook wrote before any Vite watch event, on the first cook and after an edit", async () => {
  const root = await makeTempDir("tn-assets-public-");
  await mkdir(path.join(root, "public"));
  await writeFile(path.join(root, "index.html"), "<!doctype html><title>page</title>");
  await writeFile(path.join(root, "package.json"), '{"name":"public-files","type":"module"}\n');
  const cook = async (name: string) => {
    await mkdir(path.join(root, "public/shared/images"), { recursive: true });
    await writeFile(path.join(root, "public/shared/images", name), name);
  };
  let onChange: IWatchOptions["onChange"];
  const plugin = await generatedPlugin((options) => {
    onChange = options.onChange;
    return { ready: cook("first.jpg"), close: () => undefined };
  });
  server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [plugin],
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await server.listen();
  const read = async (name: string) =>
    (await fetch(new URL(`shared/images/${name}`, server?.resolvedUrls?.local[0]))).text();
  // Vite lists an announced file after its plugins have heard of it, a few milliseconds later. With its
  // watcher off, a file that nobody announced never arrives.
  await expect.poll(() => read("first.jpg")).toBe("first.jpg");
  await cook("second.jpg");
  onChange?.({ compiled: ["ship.glb"], failed: [] });
  await expect.poll(() => read("second.jpg")).toBe("second.jpg");
}, 20_000);

it("serves a cold-cooked WorldProbe chunk before any Vite watch events", async () => {
  const root = await makeTempDir("world-capture-public-");
  const logical = "world/chunks/yard_1_1.glb";
  const example = new URL("../../../examples/abyss-framework/", import.meta.url);
  await mkdir(path.join(root, "assets/world/chunks"), { recursive: true });
  await mkdir(path.join(root, "public"));
  await copyFile(new URL(`assets/${logical}`, example), path.join(root, "assets", logical));
  await writeFile(path.join(root, "index.html"), "<!doctype html><title>WorldProbe</title>");
  await writeFile(path.join(root, "package.json"), '{"name":"world-probe","type":"module"}\n');
  await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
  server = await createServer({
    root,
    configFile: fileURLToPath(new URL("vite.config.ts", example)),
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await server.listen();
  const manifest = JSON.parse(
    await readFile(path.join(root, "public/assets.manifest.json"), "utf8"),
  );
  const { bytes, output } = manifest.entries[logical];
  const response = await fetch(new URL(output, server.resolvedUrls?.local[0]));
  expect(response.status).toBe(200);
  const body = Buffer.from(await response.arrayBuffer());
  expect(body.toString("ascii", 0, 4)).toBe("glTF");
  expect(body.byteLength).toBe(bytes);
}, 20_000);
