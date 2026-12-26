// Run with pnpm exec tsx after wasm:build. Use the same workload as tn-native-engine-host.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { WEBGPU_BROWSER_ARGS } from "../../playtest/src/runner/browser.ts";

const web = resolve(import.meta.dirname, "../build/web");
const three = resolve(import.meta.dirname, "../../three-native");
const { outputFiles } = await build({
  entryPoints: [resolve(three, "src/browser-backend.ts")],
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
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    if (path !== "/tn-native-engine-web.mjs" && path !== "/tn-native-engine-web.wasm")
      return route.abort();
    return route.fulfill({
      path: web + path,
      contentType: path.endsWith("wasm") ? "application/wasm" : "text/javascript",
    });
  });
  await page.goto("http://localhost/");
  await page.addScriptTag({ content: outputFiles[0].text });
  const adapter = await page.evaluate(
    async (registry) => {
      const gpu = await navigator.gpu.requestAdapter();
      if (!gpu) throw Error("No WebGPU adapter");
      const create = (await import("/tn-native-engine-web.mjs")).default;
      const abi = await create();
      const runtime = backend.createWasmRuntime(abi);
      const engine = backend.defineBrowserClasses(registry, runtime);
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
      Object.assign(globalThis, { ...engine.classes, Vector3: NativeVector, abi });
      const { vendor, architecture, device, description } = gpu.info;
      return { vendor, architecture, device, description };
    },
    JSON.parse(readFileSync(resolve(three, "api/native-registry.json"), "utf8")),
  );
  await page.addScriptTag({ path: resolve(import.meta.dirname, "bench-mixed-boundary.js") });
  const result = await page.evaluate(() => {
    workload.setup(128, 640, 360);
    const samples = [];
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
    workload.update(0);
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

      if (frame >= 300) samples.push(ms);
    }
    return {
      calls,
      methods,
      bridgeMallocs,
      frames: samples.length,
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
