import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { type Browser, type Page, chromium } from "@playwright/test";

/**
 * PRD-150 (Studio). Every model in the public catalog carries a picture: the planning screen and the plan
 * review show it beside the name. This draws one — a neutral studio three-quarter view, 256 px — with the
 * pinned Playwright's headless Chromium and the same three the Asset Library renders with, so a bake needs
 * no GPU and no new dependency.
 *
 * One browser and one page server serve a whole catalog: the backfill draws ~500 models in minutes, not a
 * browser launch each. Copied, not imported, from the asset MCP's `renderPreview`: this repository may not
 * reach into that one, and the whole contact-sheet half of it is not needed for one tile.
 */

const SIZE = 256;
const TIMEOUT_MS = 30_000;
/** A frame this far from plain is a model, not an empty room. The same floor the asset MCP's renderer
 * uses: a solid background has a standard deviation of 0. */
const DRAWING = { maxMean: 254, minMean: 1, minStd: 1 };

export interface IModelPreview {
  readonly close: () => Promise<void>;
  /** The model as a PNG, or `undefined` when it could not be drawn (a broken GLB, a blank frame). */
  readonly render: (glb: Uint8Array) => Promise<Uint8Array | undefined>;
}

const pageHtml = (): string => `<!doctype html><html><body style="margin:0">
<script type="importmap">{"imports":{"three":"/three.module.js","three/addons/":"/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
// A baked Asset Library model is meshopt-compressed (the seeder's own exporter compresses with it).
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const SIZE = ${SIZE};
try {
  const renderer = new THREE.WebGLRenderer({antialias:true, preserveDrawingBuffer:true});
  renderer.setSize(SIZE, SIZE);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x202830);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 4));
  const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(2, 5, 3); scene.add(light);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('/model.glb', (gltf) => {
    try {
      const model = gltf.scene; scene.add(model);
      // A skinned mesh keeps the bounding sphere of its first pose; an unculled node still draws.
      model.traverse((node) => { if (node.isMesh) node.frustumCulled = false; });
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3()); const center = box.getCenter(new THREE.Vector3());
      const radius = Math.max(size.x, size.y, size.z) || 1;
      // Scans arrive in millimetres, props in metres: depth follows the bounds, never a fixed range.
      camera.near = Math.max(radius * 0.001, 1e-6); camera.far = radius * 100;
      camera.updateProjectionMatrix();
      // The same angle for every model, so the tiles read as one set: 36° round, 19° up. The height comes
      // from the distance, not the model: a road grime decal is a flat plane and reads as nothing edge-on.
      const distance = radius * 1.7;
      camera.position.set(center.x + Math.sin(Math.PI / 5) * distance, center.y + distance * 0.35,
        center.z + Math.cos(Math.PI / 5) * distance);
      camera.lookAt(center);
      const gl = renderer.getContext();
      const pixels = new Uint8Array(SIZE * SIZE * 4);
      const background = scene.background.getHex();
      const foreground = (p) => {
        const i = 4 * p;
        return ((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]) !== background;
      };
      // Perspective can push the near corners of a deep model outside the tile.
      function fits() {
        renderer.render(scene, camera);
        gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        for (let i = 0; i < SIZE; i++) {
          if (foreground(i) || foreground(SIZE * (SIZE - 1) + i) ||
              foreground(i * SIZE) || foreground((i + 1) * SIZE - 1)) return false;
        }
        return true;
      }
      if (!fits()) {
        camera.position.sub(center).multiplyScalar(1.3).add(center);
        if (!fits()) throw new Error('Model still touches the preview edge');
      }
      let sum = 0, sum2 = 0;
      for (let i = 0; i < pixels.length; i += 4) { const v = pixels[i]; sum += v; sum2 += v * v; }
      const mean = sum / (SIZE * SIZE);
      window.__tnPreview = {
        mean, png: renderer.domElement.toDataURL('image/png'),
        std: Math.sqrt(Math.max(0, sum2 / (SIZE * SIZE) - mean * mean)),
      };
      renderer.dispose();
    } catch (error) { window.__tnPreview = { error: 'render ' + String(error) }; }
  }, undefined, (error) => { window.__tnPreview = { error: 'load ' + String(error) }; });
} catch (error) { window.__tnPreview = { error: 'setup ' + String(error) }; }
</script></body></html>`;

/** The package root of three's browser build: `three.module.js` imports `three.core.js`, and a loader
 * imports its helpers from `three/addons/`. The package's entry sits in `build/`. */
function threeRoot(): string {
  const from = createRequire(
    new URL("../../packages/procedural-environment/package.json", import.meta.url),
  );
  return path.dirname(path.dirname(from.resolve("three")));
}

/** The file a request names on the page's own server: three's build, its loaders' helpers, nothing else. */
function servedFile(root: string, url: string): string | undefined {
  if (url.includes("..")) return undefined;
  if (url.startsWith("/jsm/")) return path.join(root, "examples", "jsm", url.slice("/jsm/".length));
  return /^\/three[\w.-]*\.js$/u.test(url)
    ? path.join(root, "build", path.basename(url))
    : undefined;
}

function send(response: import("node:http").ServerResponse, bytes: Uint8Array, type: string): void {
  response.writeHead(200, {
    "cache-control": "no-store",
    "content-length": bytes.byteLength,
    "content-type": type,
  });
  response.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

interface IDrawn {
  readonly error?: string;
  readonly mean?: number;
  readonly png?: string;
  readonly std?: number;
}

/** Opens the browser and the page server once. Throws when Chromium cannot start: a catalog seeded
 * without pictures is worse than a run that stops and says so. */
export async function openModelPreview(): Promise<IModelPreview> {
  const root = threeRoot();
  let model: Uint8Array = new Uint8Array();
  const server = createServer((request, response) => {
    const url = (request.url ?? "/").split("?")[0] ?? "/";
    if (url === "/") return send(response, Buffer.from(pageHtml(), "utf8"), "text/html");
    if (url === "/model.glb") return send(response, model, "model/gltf-binary");
    const file = servedFile(root, url);
    if (file === undefined) {
      response.writeHead(404);
      response.end();
      return;
    }
    readFile(file).then(
      (bytes) => send(response, bytes, "text/javascript"),
      () => {
        response.writeHead(404);
        response.end();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const launch = async (): Promise<Browser> => {
    try {
      return await chromium.launch({
        // No GPU here: Chromium's WebGL runs on SwiftShader, and a container runs as root.
        args: [
          "--no-sandbox",
          "--use-gl=angle",
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
        ],
        headless: true,
      });
    } catch (error) {
      throw new Error(
        `TN_PREVIEW_UNAVAILABLE: Chromium could not start (${error instanceof Error ? error.message : String(error)}); run \`pnpm exec playwright install chromium\`.`,
      );
    }
  };
  let held: Browser;
  try {
    held = await launch();
  } catch (error) {
    // A failed start must not leave the preview server listening and the process alive.
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw error;
  }
  const draw = async (page: Page): Promise<Uint8Array | undefined> => {
    await page.goto(`http://127.0.0.1:${port}/`, { timeout: TIMEOUT_MS });
    await page.waitForFunction("window.__tnPreview !== undefined", null, { timeout: TIMEOUT_MS });
    const drawn =
      (await page.evaluate(() => (window as unknown as { __tnPreview?: IDrawn }).__tnPreview)) ??
      {};
    if (drawn.png === undefined) {
      console.info(`TN_PREVIEW_FAILED: ${drawn.error ?? "no picture was drawn"}`);
      return undefined;
    }
    const blank =
      (drawn.std ?? 0) < DRAWING.minStd ||
      (drawn.mean ?? 0) < DRAWING.minMean ||
      (drawn.mean ?? 0) > DRAWING.maxMean;
    if (blank) {
      console.info("TN_PREVIEW_FAILED: the frame showed no model");
      return undefined;
    }
    return Buffer.from(drawn.png.split(",")[1] ?? "", "base64");
  };
  return {
    close: async () => {
      await held.close().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    render: async (glb) => {
      model = glb;
      for (let tries = 0; tries < 2; tries += 1) {
        // A crashed renderer closes the browser, and every later newPage would fail: relaunch it.
        if (!held.isConnected()) held = await launch();
        // `browser.newPage` opens its own context, so the next model never comes from this one's cache.
        const page = await held
          .newPage({ viewport: { height: SIZE, width: SIZE } })
          .catch((error) => {
            console.info(
              `TN_PREVIEW_FAILED: newPage: ${error instanceof Error ? error.message : String(error)}`,
            );
            return undefined;
          });
        if (page === undefined) continue;
        try {
          return await draw(page);
        } catch (error) {
          console.info(
            `TN_PREVIEW_FAILED: ${error instanceof Error ? error.message : String(error)}`,
          );
          if (held.isConnected()) return undefined;
        } finally {
          await page.close().catch(() => undefined);
        }
      }
      return undefined;
    },
  };
}
