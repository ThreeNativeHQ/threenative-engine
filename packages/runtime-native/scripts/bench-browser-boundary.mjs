// Run with pnpm exec tsx after wasm:build. Use the same workload as tn-native-engine-host.
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { WEBGPU_BROWSER_ARGS } from "../../playtest/src/runner/browser.ts";

const web = resolve(import.meta.dirname, "../build", process.env.TN_BENCH_WEB ?? "web");
const three = resolve(import.meta.dirname, "../../three-native");
const { outputFiles } = await build({
  stdin: {
    contents:
      'export {createWasmRuntime} from "./browser-backend.ts"; export {bindWebEngine} from "./browser-entry.ts";',
    resolveDir: resolve(three, "src"),
  },
  globalName: "backend",
  bundle: true,
  write: false,
  format: "iife",
});
const browser = await chromium.launch({ headless: false, args: [...WEBGPU_BROWSER_ARGS] });
try {
  const page = await browser.newPage();
  await page.route("http://localhost/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        headers: {
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
        },
        contentType: "text/html",
        body: "<!doctype html>",
      });
    if (path !== "/tn-native-engine-web.mjs" && path !== "/tn-native-engine-web.wasm")
      return route.abort();
    return route.fulfill({
      path: web + path,
      contentType: path.endsWith("wasm") ? "application/wasm" : "text/javascript",
    });
  });
  await page.goto("http://localhost/");
  await page.addScriptTag({ content: outputFiles[0].text });
  const adapter = await page.evaluate(async () => {
    const create = (await import("/tn-native-engine-web.mjs")).default;
    const abi = await create();
    const runtime = backend.createWasmRuntime(abi);
    const classes = await backend.bindWebEngine(
      async () => abi,
      ["Object3D", "Scene", "PerspectiveCamera", "WebGPURenderer"],
    );
    const renderer = new classes.WebGPURenderer();
    renderer.setSize(640, 360);
    document.body.append(renderer.domElement);
    await renderer.init();
    const gpu = await renderer.backend.gpu.requestAdapter();
    // The browser normally computes standalone Vector3 values locally. Exercise native math explicitly.
    class NativeVector {
      ref = runtime.construct("Vector3", []);
      set(x, y, z) {
        runtime.invoke(this.ref, "set", [x, y, z]);
      }
      add(other) {
        runtime.invoke(this.ref, "add", [other.ref]);
      }
      fromArray(slice) {
        runtime.invoke(this.ref, "fromArray", [slice]);
      }
      toArray() {
        return runtime.invoke(this.ref, "toArray", []);
      }
    }
    Object.assign(globalThis, { ...classes, Vector3: NativeVector, abi, renderer, runtime });
    const { vendor, architecture, device, description } = gpu.info;
    return { vendor, architecture, device, description };
  });
  await page.addScriptTag({ path: resolve(import.meta.dirname, "bench-mixed-boundary.js") });
  const result = await page.evaluate(async () => {
    const { scene, camera } = workload.setup(128, 640, 360);
    const frames = [];
    const samples = [];
    const conversion = [];
    const sample = abi._tn_boundary_sample;
    if (!sample) throw Error("Missing ABI conversion counters");
    // Trace one warmed update separately. An exported malloc counts adapter
    // overflow and intern misses, not allocations internal to C++.
    workload.update(0);
    const invoke = abi._tn_invoke;
    const malloc = abi._malloc;
    let bridgeMallocs = 0;
    abi._malloc = (size) => {
      bridgeMallocs++;
      return malloc(size);
    };
    let calls = 0;
    const methods = {};
    abi._tn_invoke = (...args) => {
      calls++;
      const method = abi.UTF8ToString(args[1]);
      methods[method] = (methods[method] ?? 0) + 1;
      return invoke(...args);
    };
    sample(-2);
    workload.update(0);
    const counters = {
      calls: sample(1),
      callbacks: sample(2),
      argumentBytes: sample(3),
      temporaryBuffers: sample(4),
      fallbackLists: sample(5),
    };
    sample(-1);
    if (
      counters.calls !== 896 ||
      counters.callbacks !== 128 ||
      counters.argumentBytes !== 128 * 3 * Float32Array.BYTES_PER_ELEMENT ||
      !Object.values(counters).every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw Error(`Invalid ABI counters ${JSON.stringify(counters)}`);
    for (const name of ["set", "add", "remove", "toArray", "fromArray"]) {
      const expected = name === "set" || name === "add" ? 256 : 128;
      if (methods[name] !== expected) throw Error(`Mismatched work for ${name}`);
    }
    if (calls !== 896) throw Error(`Expected 896 engine calls, got ${calls}`);
    abi._tn_invoke = invoke;
    abi._malloc = malloc;
    if (bridgeMallocs) throw Error(`Warmed bridge made ${bridgeMallocs} heap allocations`);
    for (let frame = 0; frame < 1500; frame++) {
      const start = performance.now();
      workload.update(frame);
      const ms = performance.now() - start;

      renderer.render(scene, camera);
      const frameMs = performance.now() - start;
      if (frame >= 300) {
        samples.push(ms);
        frames.push(frameMs);
      }
      if (frame % 8 === 7) await new Promise(requestAnimationFrame);
    }
    // Time just ABI conversion separately from whole updates. Detailed counting stays off.
    for (let frame = 0; frame < 1500; frame++) {
      sample(-3);
      workload.update(frame);
      const elapsed = sample(0);
      if (frame >= 300) conversion.push(elapsed);
    }
    sample(-1);
    // Independent positions already have a bulk operation. Don't merge across an observable read.
    const slice = new Float32Array(386).subarray(1, 385);
    for (let i = 0; i < 128; i++) slice[i * 3] = i;
    const attr = runtime.construct("BufferAttribute", [slice, 3]);
    const matrix = runtime.construct("Matrix4", []);
    runtime.invoke(matrix, "makeTranslation", [1, 0, 0]);
    sample(-2);
    for (let i = 0; i < 128; i++) {
      const x = runtime.invoke(attr, "getX", [i]);
      if (x !== i) throw Error("Incorrect attribute slice");
      runtime.invoke(attr, "setX", [i, x + 1]);
    }
    const scalarCalls = sample(1);
    if (scalarCalls !== 256) throw Error("Missing scalar calls");
    for (let pass = 1; pass <= 2; pass++) {
      sample(-2);
      runtime.invoke(attr, "applyMatrix4", [matrix]);
      if (sample(1) !== 1 || sample(3) !== 0 || sample(5) !== 0)
        throw Error("Unexpected bulk conversion");
      sample(-1);
      for (let i = 0; i < 128; i++) {
        if (runtime.invoke(attr, "getX", [i]) !== i + pass + 1)
          throw Error("Incorrect batched result");
      }
    }
    runtime.release(matrix);
    let stale = false;
    try {
      runtime.invoke(attr, "applyMatrix4", [matrix]);
    } catch {
      stale = true;
    }
    runtime.release(attr);
    if (!stale) throw Error("Released matrix accepted");
    const conversionP95Ms = conversion.sort((a, b) => a - b)[1139];
    if (!(conversionP95Ms > 0)) throw Error("Missing conversion time");
    return {
      scalarCalls,
      counters,
      conversionP95Ms,
      calls,
      methods,
      bridgeMallocs,
      frames: samples.length,
      frameP95Ms: frames.sort((a, b) => a - b)[1139],
      updateP95Ms: samples.sort((a, b) => a - b)[1139],
    };
  });
  const platform = await build({
    entryPoints: [resolve(import.meta.dirname, "bench-platform-boundary.js")],
    bundle: true,
    write: false,
    format: "iife",
  });
  await page.mouse.click(10, 10);
  await page.addScriptTag({ content: platform.outputFiles[0].text });
  const replay = await page.evaluate(() => globalThis.platformReplay);
  console.log(JSON.stringify({ adapter, ...result, replay }));
} finally {
  await browser.close();
}
