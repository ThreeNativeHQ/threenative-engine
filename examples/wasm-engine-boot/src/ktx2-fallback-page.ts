/**
 * A compiled KTX2 texture through core's asset loader on the Wasm engine, on a GPU with and without
 * compressed texture formats. `?compression=none` hides every `texture-compression-*` feature from
 * the adapter and the device before the engine asks for them, which is what a Chromebook GPU that
 * exposes no BC, ETC2 or ASTC feature reports. That arm must still draw the texture (as RGBA8, with
 * `TN_ASSETS_KTX2_UNCOMPRESSED`); the plain arm keeps BC7. Simulated features, not a Chromebook.
 */
import { createAssetLoader } from "@threenative/core";
import {
  type CompressedTexture,
  RenderTarget,
  RepeatWrapping,
  type Texture,
  UnsignedByteType,
} from "three";
import transcoderJs from "three/examples/jsm/libs/basis/basis_transcoder.js?url";
import transcoderWasm from "three/examples/jsm/libs/basis/basis_transcoder.wasm?url";
import { mix, step, texture, uv, vec2 } from "three/tsl";
import { MeshBasicNodeMaterial, QuadMesh, WebGPURenderer } from "three/webgpu";
// A detailed 64 px UASTC texture with seven levels, shown to the visual judge in both arms.
import detailKtx2 from "../../../packages/core/__tests__/fixtures/compressed-upload.ktx2?url&no-inline";
// Served as a file: core recognises compiled output by its `.ktx2` extension, not a data URL.
import redKtx2 from "./red-etc1s.ktx2?url&no-inline";

const SOFTWARE = /swiftshader|llvmpipe|lavapipe|softwarerasterizer|software adapter|basic render/iu;
const hidden = new URLSearchParams(location.search).get("compression") === "none";
const probe = {
  adapter: "",
  software: true,
  hidden,
  error: "",
  ticks: 0,
  done: false,
  adapterBc: false,
  deviceBc: false,
  format: 0,
  dataTexture: false,
  colorSpace: "",
  flipY: true,
  pixel: "",
  detailFormat: 0,
  uncompressedWarned: false,
  warnings: [] as string[],
};
const started = performance.now();

if (hidden) {
  // GPUSupportedFeatures is the one surface both `requestAdapter` and `requestDevice` answer from.
  const features = GPUSupportedFeatures.prototype as unknown as Record<PropertyKey, unknown>;
  const has = GPUSupportedFeatures.prototype.has;
  const visible = (name: string) => !name.startsWith("texture-compression-");
  features.has = function (this: GPUSupportedFeatures, name: string) {
    return visible(name) && has.call(this, name);
  };
  const values = GPUSupportedFeatures.prototype.values;
  const filtered = function (this: GPUSupportedFeatures) {
    return [...values.call(this)].filter(visible)[Symbol.iterator]();
  };
  features.values = filtered;
  features.keys = filtered;
  features[Symbol.iterator] = filtered;
  features.forEach = function (this: GPUSupportedFeatures, callback: (name: string) => void) {
    for (const name of [...values.call(this)].filter(visible)) callback(name);
  };
}
// core's loader asks for the transcoder under `<basePath>basis/`: the compile step's copy in a game.
const fetchAsset = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith("/basis/basis_transcoder.js")) return fetchAsset(transcoderJs, init);
  if (url.endsWith("/basis/basis_transcoder.wasm")) return fetchAsset(transcoderWasm, init);
  return fetchAsset(input, init);
};
const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith("TN_ASSETS_KTX2"))
    probe.warnings.push(args[0]);
  warn(...args);
};

Object.assign(globalThis, {
  __THREENATIVE_PLAYTEST_BRIDGE__: {
    describe: () => ({
      name: "wasm-engine-ktx2-fallback",
      protocolVersion: 1,
      capabilities: ["runtime.components", "runtime.fixedStep"],
      limits: {
        maxEntitiesPerSample: 100,
        maxEventsPerDrain: 1000,
        maxPayloadBytes: 1000000,
        operationTimeoutMs: 5000,
      },
    }),
    ready: async () => {
      while (probe.ticks < 1 && probe.error === "")
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return { ready: true };
    },
    advance: async (count: number) => {
      const target = probe.ticks + count;
      while (probe.ticks < target && probe.error === "")
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return { clock: { mode: "fixed-step", tick: probe.ticks }, ticks: count };
    },
    sample: () => ({
      clock: { mode: "fixed-step", tick: probe.ticks, timeMs: performance.now() - started },
      components: { "wasm-ktx2-fallback": { probe: { ...probe, warnings: [...probe.warnings] } } },
    }),
  },
});

try {
  const canvas = document.querySelector<HTMLCanvasElement>("#c");
  if (canvas === null) throw new Error("Missing #c canvas.");
  const renderer = new WebGPURenderer({ canvas });
  renderer.setSize(640, 360, false);
  await renderer.init();
  // The page's own adapter read: the same (possibly filtered) features the engine's request saw.
  const adapter = await navigator.gpu.requestAdapter();
  if (adapter === null) throw new Error("No WebGPU adapter.");
  const facts = [adapter.info.vendor, adapter.info.architecture, adapter.info.description].join(
    " ",
  );
  probe.adapter = facts;
  probe.software = SOFTWARE.test(facts) || facts.trim() === "";
  probe.adapterBc = adapter.features.has("texture-compression-bc");
  probe.deviceBc = renderer.hasFeature("texture-compression-bc");
  const tick = () => {
    probe.ticks += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const assets = createAssetLoader({ basePath: "/", renderer });
  const map: Texture = await assets.texture(redKtx2);
  probe.format = map.format;
  probe.dataTexture = (map as { isDataTexture?: boolean }).isDataTexture === true;
  probe.colorSpace = map.colorSpace;
  probe.flipY = map.flipY;
  const material = new MeshBasicNodeMaterial();
  material.colorNode = texture(map as CompressedTexture, uv());
  const target = new RenderTarget(8, 8, { type: UnsignedByteType });
  renderer.setRenderTarget(target);
  new QuadMesh(material).render(renderer);
  renderer.setRenderTarget(null);
  probe.pixel = Array.from(await renderer.readRenderTargetPixelsAsync(target, 4, 4, 1, 1)).join(
    ",",
  );
  // On screen for the screenshot: the left half magnified, the right half minified onto its mips.
  const detail = await assets.texture(detailKtx2, { wrap: RepeatWrapping });
  probe.detailFormat = detail.format;
  const shown = new MeshBasicNodeMaterial();
  const tiled = detail as CompressedTexture;
  shown.colorNode = mix(
    texture(tiled, uv().mul(vec2(4, 2))),
    texture(tiled, uv().mul(vec2(40, 20))),
    step(0.5, uv().x),
  );
  const screen = new QuadMesh(shown);
  const present = () => {
    screen.render(renderer);
    requestAnimationFrame(present);
  };
  requestAnimationFrame(present);
  probe.uncompressedWarned = probe.warnings.some((line) =>
    line.startsWith("TN_ASSETS_KTX2_UNCOMPRESSED:"),
  );
  probe.done = true;
} catch (error) {
  probe.error = error instanceof Error ? error.message : String(error);
}
