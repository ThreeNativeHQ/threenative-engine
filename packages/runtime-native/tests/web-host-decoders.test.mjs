import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

/**
 * PRD-861: the browser Wasm engine decodes meshopt geometry and KTX2 textures, so the web bake can
 * emit both for it.
 *
 * Loads the built web engine in Chromium and hands `tnw_web_load_gltf` each fixture the C++ tests
 * use: the 912-byte meshopt GLB whose compressed buffer views carry no fallback bytes
 * (meshopt_decode_test.cpp), and the KTX2 GLB whose two images exist only as ETC1S and UASTC+zstd
 * (ktx2_decode_test.cpp). An engine without a decoder refuses its model by name
 * (TN_NATIVE_GLTF_EXTENSION_UNSUPPORTED); one with it returns the scene handle. A load needs no GPU,
 * so the page runs headless. It needs the built engine (`pnpm wasm:build`) and Chromium, so a tree
 * without them skips it; `TN_WEB_HOST_REQUIRE=1` makes that a failure. `TN_WEB_DIR` points it at
 * another build.
 *
 * PRD-964 phase 2: on a cross-origin isolated page the same fixtures go through the threaded engine
 * (`tn-native-engine-web-threads`, same `pnpm wasm:build`), whose glTF loads run on bounded
 * concurrent workers. Every model is its own ticket: `tnw_web_load_gltf_begin` copies the bytes and
 * answers a ticket, `tnw_web_load_gltf_completion` names the ticket's completion word, the facade's
 * own `Atomics.waitAsync` waits on it, `tnw_web_load_gltf_done` refreshes the heap views and confirms
 * the end, and `tnw_web_load_gltf_finish` gives that ticket's handles or that ticket's refusal. One
 * batch begins every ticket before waiting on any, so ten valid models down both decoders and two
 * different refusals interleaved between them run at once and each still answers on its own ticket.
 */
const webDirectory =
  process.env.TN_WEB_DIR ?? fileURLToPath(new URL("../build/web/", import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`./native-engine/assets/${name}`, import.meta.url));
const built = ["tn-native-engine-web.mjs", "tn-native-engine-web.wasm"].every((file) =>
  existsSync(join(webDirectory, file)),
);
// PRD-964: the threaded engine a cross-origin isolated page loads instead, built beside it.
const threadedBuilt = ["tn-native-engine-web-threads.mjs", "tn-native-engine-web-threads.wasm"].every(
  (file) => existsSync(join(webDirectory, file)),
);
if (process.env.TN_WEB_HOST_REQUIRE === "1") {
  assert.ok(
    built,
    `TN_WEB_HOST_REQUIRE=1 needs ${webDirectory}tn-native-engine-web.{mjs,wasm}: run pnpm wasm:build`,
  );
  assert.ok(
    threadedBuilt,
    `TN_WEB_HOST_REQUIRE=1 needs ${webDirectory}tn-native-engine-web-threads.{mjs,wasm}: run pnpm wasm:build`,
  );
}
const hostTest = built && process.platform === "linux" ? test : test.skip;
const isolatedTest = threadedBuilt && process.platform === "linux" ? test : test.skip;

const types = { ".mjs": "text/javascript", ".wasm": "application/wasm" };
// Same-origin isolation: what gives the page a SharedArrayBuffer, so the engine can start its workers.
const isolation = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
};

/** Serves `directory` on a free port; `headers` ride every response (isolation when the caller asks). */
async function serve(directory, headers = {}) {
  const server = createServer((request, response) => {
    const name = request.url === "/" ? "" : request.url.slice(1);
    try {
      const body =
        name === ""
          ? "<!doctype html><script>globalThis.tnImport = (url) => import(url);</script>"
          : readFileSync(join(directory, name));
      response.writeHead(200, { "content-type": types[extname(name)] ?? "text/html", ...headers });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

hostTest.each(["meshopt-compressed.glb", "ktx2-textured.glb"])(
  "the web engine loads %s through its own glTF loader",
  { timeout: 120_000 },
  async (name) => {
    const require = createRequire(new URL("../../playtest/package.json", import.meta.url));
    const { chromium } = require("playwright");
    const { origin, close } = await serve(webDirectory);
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const lines = [];
      page.on("console", (message) => lines.push(message.text()));
      await page.goto(`${origin}/`);
      const result = await page.evaluate(
        async ({ origin, glb }) => {
          // The page's own import(): vitest rewrites import() inside this function it transforms.
          const { default: create } = await globalThis.tnImport(
            `${origin}/tn-native-engine-web.mjs`,
          );
          const module = await create({ locateFile: (file) => `${origin}/${file}` });
          const heap = () => new DataView(module.HEAPU8.buffer);
          const version = module._malloc(32);
          module._tn_engine_version(version);
          const contextOut = module._malloc(4);
          const diagnostic = module._malloc(8);
          const created = module._tn_context_create(contextOut, version, diagnostic);
          const context = heap().getUint32(contextOut, true);
          const bytes = module._malloc(glb.length);
          module.HEAPU8.set(glb, bytes);
          const out = module._malloc(4 * 8);
          const count = module._malloc(4);
          const scenes = module._malloc(4);
          const status = module._tnw_web_load_gltf(context, bytes, glb.length, out, 8, count, scenes);
          return {
            created,
            status,
            error: module.UTF8ToString(module._tnw_web_load_error()),
            count: heap().getUint32(count, true),
            scenes: heap().getUint32(scenes, true),
            scene: heap().getUint32(out, true),
          };
        },
        { origin, glb: [...readFileSync(fixture(name))] },
      );
      assert.equal(result.created, 0, "tn_context_create failed");
      assert.equal(result.error, "", "the engine refused the model");
      assert.equal(result.status, 0);
      // ABI 13: the default scene, the clips, then every scene of the file.
      assert.equal(result.scenes, 1, "one scene");
      assert.equal(result.count, 2, "the default scene, no clips, the one scene");
      assert.notEqual(result.scene, 0, "a scene handle");
      // PRD-867: no renderer took a device here, so a KTX2 keeps RGBA8, and the engine says so.
      if (name.startsWith("ktx2"))
        assert.ok(
          lines.some((line) => line.startsWith("TN_TEXTURE_TRANSCODE_TARGET rgba8")),
          `no transcode target line in ${JSON.stringify(lines)}`,
        );
    } finally {
      await browser.close();
      close();
    }
  },
);

isolatedTest(
  "the isolated threaded host answers a concurrent ticket batch, one ticket per model",
  { timeout: 150_000 },
  async () => {
    const require = createRequire(new URL("../../playtest/package.json", import.meta.url));
    const { chromium } = require("playwright");
    const valid = (name) => ({ name, error: null, glb: [...readFileSync(fixture(name))] });
    const refused = [
      // No glTF container at all: the parse refuses the ticket, not the host.
      { name: "not-a-glb", error: "TN_NATIVE_GLTF_PARSE_FAILED", glb: [0xde, 0xad, 0xbe, 0xef] },
      // A glTF this loader has no decoder for: refused by name, with the extension in the message.
      {
        name: "draco.gltf",
        error: "TN_NATIVE_GLTF_EXTENSION_UNSUPPORTED KHR_draco_mesh_compression",
        glb: [
          ...new TextEncoder().encode(
            JSON.stringify({
              asset: { version: "2.0" },
              extensionsRequired: ["KHR_draco_mesh_compression"],
              scene: 0,
              scenes: [{ nodes: [] }],
            }),
          ),
        ],
      },
    ];
    const meshopt = valid("meshopt-compressed.glb");
    const ktx2 = valid("ktx2-textured.glb");
    // Ten valid tickets down both decoders, two different refusals between them.
    const batch = [
      meshopt, ktx2, meshopt, refused[0],
      ktx2, meshopt, ktx2, refused[1],
      meshopt, ktx2, meshopt, ktx2,
    ];
    const { origin, close } = await serve(webDirectory, isolation);
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const lines = [];
      page.on("console", (message) => lines.push(message.text()));
      await page.goto(`${origin}/`);
      const result = await page.evaluate(
        async ({ origin, batch, deadline }) => {
          // The page's own import(): vitest rewrites import() inside this function it transforms.
          const { default: create } = await globalThis.tnImport(
            `${origin}/tn-native-engine-web-threads.mjs`,
          );
          const module = await create({ locateFile: (file) => `${origin}/${file}` });
          const heap = () => new DataView(module.HEAPU8.buffer);
          const version = module._malloc(32);
          module._tn_engine_version(version);
          const contextOut = module._malloc(4);
          const diagnostic = module._malloc(8);
          const created = module._tn_context_create(contextOut, version, diagnostic);
          const context = heap().getUint32(contextOut, true);
          const handle = 12; // sizeof(tn_handle_t): type, context, index, generation
          const capacity = 8; // handles in one ticket's out: the default scene, the clips, the scenes
          const until = Date.now() + deadline;
          /** One ticket's completion word, waited on as the facade waits: Atomics, then done(). */
          const ended = async (ticket) => {
            const address = module._tnw_web_load_gltf_completion(ticket);
            if (address === 0) return { ended: false, error: `ticket ${ticket} has no completion word` };
            const word = address >>> 2;
            let parked = false;
            // done() answers the ended ticket and refreshes the heap views a worker's growth left behind.
            while (module._tnw_web_load_gltf_done(ticket) === 0) {
              parked = true;
              if (Date.now() > until)
                return { ended: false, error: `ticket ${ticket} never finished` };
              // A shared heap keeps its views across growth, so the word's index stays the ticket's.
              await Atomics.waitAsync(new Int32Array(module.HEAPU8.buffer), word, 0, 1000).value;
            }
            // The word the wait was on is the one the job set: 1, live until finish takes the ticket.
            return {
              ended: true,
              error: "",
              address,
              parked,
              completed: Atomics.load(new Int32Array(module.HEAPU8.buffer), word),
            };
          };
          // Every ticket begins before any of them is awaited, so the batch is genuinely concurrent.
          const tickets = batch.map(({ glb }) => {
            const bytes = module._malloc(Math.max(1, glb.length));
            module.HEAPU8.set(glb, bytes);
            return module._tnw_web_load_gltf_begin(bytes, glb.length);
          });
          const answers = await Promise.all(
            tickets.map(async (ticket, index) => {
              if (ticket === 0) return { ticket, status: -1, error: "no ticket" };
              const waited = await ended(ticket);
              if (!waited.ended) return { ticket, status: -2, error: waited.error };
              const out = module._malloc(handle * capacity);
              const count = module._malloc(4);
              const scenes = module._malloc(4);
              module.HEAPU8.fill(0, out, out + handle * capacity);
              const status = module._tnw_web_load_gltf_finish(context, ticket, out, capacity, count, scenes);
              // tn_handle_t: type, context, index, generation (tn_abi.h). All zero is no handle at all.
              return {
                name: batch[index].name,
                ticket,
                address: waited.address,
                parked: waited.parked,
                completed: waited.completed,
                status,
                error: module.UTF8ToString(module._tnw_web_load_error()),
                count: heap().getUint32(count, true),
                scenes: heap().getUint32(scenes, true),
                scene: [
                  heap().getUint16(out, true),
                  heap().getUint16(out + 2, true),
                  heap().getUint32(out + 4, true),
                  heap().getUint32(out + 8, true),
                ],
              };
            }),
          );
          return {
            created,
            isolated: globalThis.crossOriginIsolated === true,
            shared: module.HEAPU8.buffer instanceof SharedArrayBuffer,
            threads: module._tnw_web_threads(),
            answers,
          };
        },
        { origin, batch, deadline: 60_000 },
      );
      assert.equal(result.created, 0, "tn_context_create failed");
      // Without isolation there is no SharedArrayBuffer, so the engine could only run single-threaded.
      assert.equal(result.isolated, true, "the page is not cross-origin isolated");
      assert.equal(result.shared, true, "the engine's heap is not shared");
      assert.ok(result.threads > 0, `the engine started no worker thread (tnw_web_threads ${result.threads})`);
      assert.equal(result.answers.length, batch.length);
      // A load that answered before the page could park never proved the ticket's wake path.
      assert.ok(
        result.answers.some(({ parked }) => parked),
        `no ticket made the page wait: ${JSON.stringify(result.answers)}`,
      );
      const scenes = [];
      for (const [index, answer] of result.answers.entries()) {
        const { name, error } = batch[index];
        const at = `${name} (ticket ${answer.ticket}): ${JSON.stringify(lines)}`;
        assert.notEqual(answer.ticket, 0, `no ticket for ${at}`);
        assert.equal(answer.completed, 1, `the ticket's completion word never read 1 ${at}`);
        if (error === null) {
          assert.equal(answer.status, 0, `the engine refused ${name}: ${answer.error} ${at}`);
          assert.equal(answer.error, "", `a refusal left on a successful ticket: ${at}`);
          assert.equal(answer.scenes, 1, `one scene for ${at}`);
          assert.equal(answer.count, 2, `the default scene, no clips, the one scene for ${at}`);
          assert.notEqual(answer.scene[0], 0, `a scene handle for ${at}`);
          scenes.push(answer.scene.join(":"));
        } else {
          // The refusal is the ticket's own: its message, and no handle in its own `out`.
          assert.equal(answer.status, 1, `a refusal for ${at}`);
          assert.equal(answer.error, error, `the wrong refusal for ${at}`);
          assert.deepEqual(answer.scene, [0, 0, 0, 0], `a handle on a refused ticket ${at}`);
        }
      }
      // One ticket per model, and each shares its own model into the context: no shared out, no
      // shared answer.
      assert.equal(new Set(result.answers.map(({ ticket }) => ticket)).size, batch.length);
      // Each ticket owns the word it is waited on: one answer cannot wake another ticket's wait.
      assert.equal(new Set(result.answers.map(({ address }) => address)).size, batch.length);
      assert.equal(new Set(scenes).size, batch.filter(({ error }) => error === null).length, JSON.stringify(scenes));
    } finally {
      await browser.close();
      close();
    }
  },
);

// A cooked external image stays in the C++ cache while the first model has a scene handle.
// The second model sends the URI lease without sending the image back through the Wasm heap.
for (const [variant, run] of [["", hostTest], ["-threads", isolatedTest]]) {
  run(`the ${variant || "single-thread"} host loads two models sharing one cooked image`,
    { timeout: 120_000 }, async () => {
      const { chromium } = createRequire(new URL("../../playtest/package.json", import.meta.url))("playwright");
      const { origin, close } = await serve(webDirectory, variant ? isolation : {});
      const browser = await chromium.launch({ headless: true });
      try {
        const model = JSON.parse(readFileSync(fixture("image-textures.gltf"), "utf8"));
        const pixels = Buffer.from(model.images[0].uri.split(",")[1], "base64");
        const uri = "../shared/images/0123456789abcdef.png.png";
        model.images[0].uri = uri;
        model.nodes[0].name = "first shared atlas model";
        const firstModel = JSON.stringify(model);
        model.nodes[0].name = "second shared atlas model";
        const page = await browser.newPage();
        await page.goto(origin);
        const receipt = await page.evaluate(async ({ origin, variant, uri, pixels, models }) => {
          const { default: create } = await globalThis.tnImport(`${origin}/tn-native-engine-web${variant}.mjs`);
          const host = await create({ locateFile: (file) => `${origin}/${file}` });
          const put = (bytes) => {
            const at = host._malloc(bytes.length);
            host.HEAPU8.set(bytes, at);
            return at;
          };
          const encode = new TextEncoder();
          const name = put(encode.encode(`${uri}\0`));
          const version = host._malloc(32);
          const contextOut = host._malloc(4);
          host._tn_engine_version(version);
          const created = host._tn_context_create(contextOut, version, host._malloc(8));
          const context = host.HEAPU32[contextOut >>> 2];
          const out = host._malloc(8 * 12);
          const count = host._malloc(4);
          const scenes = host._malloc(4);
          const load = async (source) => {
            const bytes = encode.encode(source);
            const ticket = host._tnw_web_load_gltf_begin(put(bytes), bytes.length);
            if (ticket === 0) throw new Error("GLTF load failed to allocate a ticket");
            const word = host._tnw_web_load_gltf_completion(ticket) >>> 2;
            const deadline = performance.now() + 10_000;
            while (!host._tnw_web_load_gltf_done(ticket)) {
              if (!word || performance.now() >= deadline) throw new Error("GLTF load did not finish");
              await Atomics.waitAsync(new Int32Array(host.HEAPU8.buffer), word, 0, 1000).value;
            }
            const status = host._tnw_web_load_gltf_finish(context, ticket, out, 8, count, scenes);
            return { status, error: host.UTF8ToString(host._tnw_web_load_error()) };
          };
          const initialHit = host._tnw_web_has_decoded_image(name);
          const emptyFileBeforeDecode = host._tnw_web_gltf_file(name, 0, 0, 1);
          const coldStaging = host._tnw_web_gltf_file(name, put(pixels), pixels.length, 1);
          const cold = await load(models[0]);
          const residentHit = host._tnw_web_has_decoded_image(name);
          const warmStaging = host._tnw_web_gltf_file(name, 0, 0, 1);
          const warm = await load(models[1]);
          return { created, initialHit, emptyFileBeforeDecode, coldStaging, cold,
            residentHit, warmStaging, warm, coldImageBytes: pixels.length, warmImageBytes: 0 };
        }, { origin, variant, uri, pixels: [...pixels], models: [firstModel, JSON.stringify(model)] });
        assert.deepEqual(receipt, {
          created: 0, initialHit: 0, emptyFileBeforeDecode: 2, coldStaging: 0,
          cold: { status: 0, error: "" }, residentHit: 1, warmStaging: 0,
          warm: { status: 0, error: "" }, coldImageBytes: pixels.length, warmImageBytes: 0,
        });
        console.info("TN_WASM_SHARED_IMAGE_RECEIPT", JSON.stringify({ variant: variant || "single-thread", ...receipt }));
      } finally {
        await browser.close();
        close();
      }
    });
}
