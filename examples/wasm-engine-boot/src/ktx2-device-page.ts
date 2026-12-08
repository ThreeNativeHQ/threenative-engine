/**
 * A compiled KTX2 texture through core's asset loader on the Wasm engine, by the block format the GPU
 * has. `?compression=etc2` hides `texture-compression-bc` from the adapter and the device before the
 * engine asks for them, so a GPU with ETC2 takes the shape of an ARM GPU (a Chromebook): ETC2 and ASTC,
 * no BC. That arm must draw the texture as ETC2 blocks, opaque files in three's own RGB_ETC2; the plain arm keeps BC7. `?compression=none`
 * hides every block format, a device WebGPU does not allow, and must refuse by name. Hidden features on
 * another GPU, not a Chromebook.
 */
import { createAssetLoader } from "@threenative/core";
import {
  CompressedTexture,
  RGBA_BPTC_Format,
  RGBA_ETC2_EAC_Format,
  RenderTarget,
  RepeatWrapping,
  type Texture,
  UnsignedByteType,
} from "three";
import transcoderJs from "three/examples/jsm/libs/basis/basis_transcoder.js?url";
import transcoderWasm from "three/examples/jsm/libs/basis/basis_transcoder.wasm?url";
import { mix, step, texture, uv, vec2 } from "three/tsl";
import {
  Mesh,
  MeshBasicNodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  QuadMesh,
  Scene,
  WebGPURenderer,
} from "three/webgpu";
// A 512 px linear normal map, 140 KB: its 512, 256 and 128 px levels lie past core's first 8 KB read,
// so they arrive by range as the camera asks for them (core's streamed path).
import normalKtx2 from "../../../packages/core/__tests__/fixtures/bumps-normal-512.ktx2?url&no-inline";
// A detailed 64 px UASTC texture with seven levels, shown to the visual judge in both arms.
import detailKtx2 from "../../../packages/core/__tests__/fixtures/compressed-upload.ktx2?url&no-inline";
// Served as a file: core recognises compiled output by its `.ktx2` extension, not a data URL.
import redKtx2 from "./red-etc1s.ktx2?url&no-inline";

const SOFTWARE = /swiftshader|llvmpipe|lavapipe|softwarerasterizer|software adapter|basic render/iu;
const compression = new URLSearchParams(location.search).get("compression") ?? "all";
const probe = {
  adapter: "",
  software: true,
  compression,
  error: "",
  loadError: "",
  refusal: "",
  ticks: 0,
  done: false,
  adapterBc: false,
  adapterEtc2: false,
  deviceBc: false,
  deviceEtc2: false,
  format: 0,
  compressed: false,
  colorSpace: "",
  flipY: true,
  pixel: "",
  red: false,
  detailFormat: 0,
  normalFormat: 0,
  normalColorSpace: "",
  normalLevels: 0,
  normalFinest: -1,
  normalStreamed: false,
  truncated: "",
  warned: false,
  warnings: [] as string[],
};
const started = performance.now();
// Textures load on the scenario's first step, so what they end in is the step's result, not the page's.
let stepped = (): void => undefined;
const firstStep = new Promise<void>((resolve) => {
  stepped = resolve;
});

if (compression !== "all") {
  // GPUSupportedFeatures is the one surface both `requestAdapter` and `requestDevice` answer from.
  const features = GPUSupportedFeatures.prototype as unknown as Record<PropertyKey, unknown>;
  const has = GPUSupportedFeatures.prototype.has;
  const visible = (name: string) =>
    !name.startsWith(compression === "etc2" ? "texture-compression-bc" : "texture-compression-");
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
  // A KTX2 refusal, or a streamed level the engine refused (core logs TN_ASSETS_STREAM_FAILED and goes on).
  if (typeof args[0] === "string" && /^TN_ASSETS_(KTX2|STREAM)/u.test(args[0]))
    probe.warnings.push(args[0]);
  warn(...args);
};

Object.assign(globalThis, {
  __THREENATIVE_PLAYTEST_BRIDGE__: {
    describe: () => ({
      name: "wasm-engine-ktx2-device",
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
      stepped();
      const target = probe.ticks + count;
      while (probe.ticks < target && probe.error === "")
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return { clock: { mode: "fixed-step", tick: probe.ticks }, ticks: count };
    },
    sample: () => ({
      clock: { mode: "fixed-step", tick: probe.ticks, timeMs: performance.now() - started },
      components: { "wasm-ktx2-device": { probe: { ...probe, warnings: [...probe.warnings] } } },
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
  probe.adapterEtc2 = adapter.features.has("texture-compression-etc2");
  probe.deviceBc = renderer.hasFeature("texture-compression-bc");
  probe.deviceEtc2 = renderer.hasFeature("texture-compression-etc2");
  const tick = () => {
    probe.ticks += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  await firstStep;
  const assets = createAssetLoader({ basePath: "/", renderer });
  let map: Texture;
  try {
    map = await assets.texture(redKtx2);
  } catch (error) {
    // The `none` arm's expected end: a named refusal, never a blank texture.
    probe.loadError = error instanceof Error ? error.message : String(error);
    probe.refusal = /TN_ASSETS_KTX2_UNSUPPORTED: the webgpu renderer /u.test(probe.loadError)
      ? "TN_ASSETS_KTX2_UNSUPPORTED"
      : probe.loadError;
    probe.done = true;
    throw error;
  }
  probe.format = map.format;
  probe.compressed = (map as { isCompressedTexture?: boolean }).isCompressedTexture === true;
  probe.colorSpace = map.colorSpace;
  probe.flipY = map.flipY;
  const material = new MeshBasicNodeMaterial();
  material.colorNode = texture(map as CompressedTexture, uv());
  const target = new RenderTarget(8, 8, { type: UnsignedByteType });
  renderer.setRenderTarget(target);
  new QuadMesh(material).render(renderer);
  renderer.setRenderTarget(null);
  const [r = 0, g = 0, b = 0, a = 0] = await renderer.readRenderTargetPixelsAsync(
    target,
    4,
    4,
    1,
    1,
  );
  probe.pixel = [r, g, b, a].join(",");
  // Each GPU rounds its block decode its own way (NVIDIA BC7 251, Intel 250): red is the claim.
  probe.red = r >= 240 && g <= 8 && b <= 8 && a === 255;
  // A level cut to half its size (ETC2 RGBA cut to an RGB_ETC2 level's length) is refused, never reread.
  try {
    new CompressedTexture(
      [{ data: new Uint8Array(8), width: 4, height: 4 }],
      4,
      4,
      probe.deviceEtc2 ? RGBA_ETC2_EAC_Format : RGBA_BPTC_Format,
    );
    probe.truncated = "accepted";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    probe.truncated =
      /TN_NATIVE_TEXTURE_INVALID: compressed level 0 \(4x4\) takes 16 bytes, not 8/u.test(message)
        ? "refused"
        : message;
  }
  // On screen for the screenshot. Left: the detail texture, its left half magnified and its right half
  // minified onto its mips. Right: the streamed normal map, drawn as colour.
  const detail = await assets.texture(detailKtx2, { wrap: RepeatWrapping });
  probe.detailFormat = detail.format;
  const shown = new MeshBasicNodeMaterial();
  const tiled = detail as CompressedTexture;
  shown.colorNode = mix(
    texture(tiled, uv().mul(vec2(2, 2))),
    texture(tiled, uv().mul(vec2(20, 20))),
    step(0.5, uv().x),
  );
  const bumps = (await assets.texture(normalKtx2)) as CompressedTexture;
  probe.normalFormat = bumps.format;
  probe.normalColorSpace = bumps.colorSpace;
  probe.normalLevels = bumps.mipmaps.length;
  const drawnBumps = new MeshBasicNodeMaterial();
  // As a game binds it: core's camera pass finds a streamed texture in the material's slots.
  drawnBumps.map = bumps;
  const scene = new Scene();
  const camera = new OrthographicCamera(-320, 320, 180, -180, 0.1, 10);
  camera.position.z = 5;
  const left = new Mesh(new PlaneGeometry(320, 360), shown);
  left.position.x = -160;
  const right = new Mesh(new PlaneGeometry(320, 360), drawnBumps);
  right.position.x = 160;
  scene.add(left, right);
  // What core does once the start scene has entered: the camera pass may now refine textures.
  assets.openTextureResidency?.();
  const present = () => {
    // What core's game loop does each drawn frame: refine the standalone textures the camera sees.
    assets.updateTextureMips?.(scene, camera, 360);
    renderer.render(scene, camera);
    probe.normalFinest = bumps.mipmaps.findIndex((mip) => mip.data != null);
    // Levels 0-2 are past the first read: level 0 resident means each arrived by range and went up.
    probe.normalStreamed = probe.normalFinest === 0;
    // Read every frame: a level refused while it streams in is logged after the load finished.
    probe.warned = probe.warnings.length > 0;
    requestAnimationFrame(present);
  };
  requestAnimationFrame(present);
  probe.warned = probe.warnings.length > 0;
  probe.done = true;
} catch (error) {
  if (probe.loadError === "") probe.error = error instanceof Error ? error.message : String(error);
}
