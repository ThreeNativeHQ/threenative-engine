// Preview renderer: node thumbs.mjs --dest <publish dir> [--size 256] [--pages 4]
// Reads <dest>/catalog.json and writes one PNG per row that has no preview yet, from the published GLB.
// A failed preview is logged and skipped; it never aborts the batch.
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../packages/playtest/package.json", import.meta.url));
const { chromium } = require("playwright");

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TOOL, "..", "..");
const BG = "#dfe3e8";
/** `previews/<scene-id>/<slug>.png`, relative to the publish dir: no `..`, no absolute path. */
const PREVIEW_RE =
  /^previews\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.png$/u;

function parseArgs(argv) {
  const known = new Set(["dest", "size", "pages"]);
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument ${token}`);
    const key = token.slice(2);
    if (!known.has(key)) throw new Error(`unknown option --${key}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} needs a value`);
    flags.set(key, value);
    i++;
  }
  const dest = flags.get("dest");
  if (!dest) throw new Error("--dest is required");
  const size = Number(flags.get("size") ?? 256);
  const pages = Number(flags.get("pages") ?? 4);
  if (!Number.isInteger(size) || size < 16 || size > 2048) throw new Error("--size 16..2048");
  if (!Number.isInteger(pages) || pages < 1) throw new Error("--pages must be 1 or more");
  return { dest: path.resolve(dest), size, pages };
}

/** Prefer the workspace copy of three that the scaffolder installs. */
async function findThreeRoot() {
  for (const candidate of [
    path.join(ROOT, "packages", "create-threenative", "node_modules", "three"),
    path.join(ROOT, "node_modules", "three"),
  ]) {
    if (
      await access(path.join(candidate, "build", "three.module.js")).then(
        () => true,
        () => false,
      )
    ) {
      return candidate;
    }
  }
  throw new Error("three not found in packages/create-threenative/node_modules or node_modules");
}

function pageHtml(size) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:${BG}}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"https://three.local/build/three.module.js","three/addons/":"https://three.local/examples/jsm/"}}</script>
</head><body><script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const SIZE = ${size};
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.setClearColor(0xdfe3e8, 1);
renderer.domElement.id = "view";
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe3e8);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8d99a6, 2.4));
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.position.set(4, 7, 5);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100000);
const root = new THREE.Group();
scene.add(root);
const loader = new GLTFLoader();
function disposeObject(object) {
  object.traverse((node) => {
    node.geometry?.dispose();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose();
    }
  });
}
window.__thumbs = async (base64) => {
  while (root.children.length) disposeObject(root.children.pop());
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const gltf = await new Promise((resolve, reject) => loader.parse(bytes.buffer, "", resolve, reject));
  root.add(gltf.scene);
  root.updateMatrixWorld(true);
  const sphere = new THREE.Box3().setFromObject(gltf.scene).getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 1e-4);
  const distance = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.08;
  camera.position.copy(new THREE.Vector3(1, 0.6, 1).normalize().multiplyScalar(distance).add(sphere.center));
  camera.near = Math.max(distance / 1000, 1e-4);
  camera.far = distance * 12 + radius * 12;
  camera.updateProjectionMatrix();
  camera.lookAt(sphere.center);
  renderer.render(scene, camera);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  renderer.render(scene, camera);
};
window.__thumbsReady = true;
</script></body></html>`;
}

async function openPage(browser, threeRoot, size) {
  const context = await browser.newContext({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.route("https://three.local/**", async (route) => {
    const file = path.join(threeRoot, new URL(route.request().url()).pathname);
    if (!file.startsWith(threeRoot + path.sep)) {
      await route.abort();
      return;
    }
    try {
      await route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: await readFile(file),
      });
    } catch {
      await route.fulfill({ status: 404, body: "not found" });
    }
  });
  await page.setContent(pageHtml(size), { waitUntil: "load" });
  await page.waitForFunction("window.__thumbsReady === true", undefined, { timeout: 60_000 });
  return { context, page };
}

function previewOf(row) {
  if (typeof row.preview === "string") return row.preview;
  // Version-1 catalogs carry no preview: the Contract path is derived from scene and name.
  if (typeof row.scene === "string" && typeof row.name === "string") {
    return `previews/${row.scene}/${row.name}.png`;
  }
  return undefined;
}

function inside(root, relative) {
  const full = path.resolve(root, relative);
  return full.startsWith(root + path.sep) ? full : undefined;
}

async function collectJobs(dest, rows, counts) {
  const queue = [];
  for (const row of rows) {
    const preview = previewOf(row);
    if (!preview || !PREVIEW_RE.test(preview) || preview.includes("..")) {
      counts.failed += 1;
      console.error(`thumbs: failed ${row.id ?? "?"}: bad preview path ${preview ?? "(none)"}`);
      continue;
    }
    const target = inside(dest, preview);
    const glb = typeof row.path === "string" ? inside(dest, row.path) : undefined;
    if (!target || !glb) {
      counts.failed += 1;
      console.error(`thumbs: failed ${row.id ?? "?"}: path escapes the publish dir`);
      continue;
    }
    if (
      await access(target).then(
        () => true,
        () => false,
      )
    ) {
      counts.skipped += 1;
      continue;
    }
    queue.push({ row, target, glb });
  }
  return queue;
}

async function main() {
  const { dest, size, pages } = parseArgs(process.argv.slice(2));
  const threeRoot = await findThreeRoot();
  const catalog = JSON.parse(await readFile(path.join(dest, "catalog.json"), "utf8"));
  const rows = Array.isArray(catalog.items) ? catalog.items : Array.isArray(catalog) ? catalog : [];
  if (rows.length === 0) throw new Error(`${path.join(dest, "catalog.json")} lists no rows`);

  const counts = { rendered: 0, skipped: 0, failed: 0 };
  const queue = await collectJobs(dest, rows, counts);

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: (process.env.TN_GL_ARGS ?? "--enable-unsafe-swiftshader").split(" "),
    });

    const workers = Array.from({ length: Math.min(pages, queue.length) }, async () => {
      let opened = await openPage(browser, threeRoot, size);
      while (queue.length > 0) {
        const job = queue.shift();
        try {
          await opened.page.evaluate(
            (base64) => window.__thumbs(base64),
            (await readFile(job.glb)).toString("base64"),
          );
          const png = await opened.page.screenshot();
          await mkdir(path.dirname(job.target), { recursive: true });
          await writeFile(job.target, png);
          counts.rendered += 1;
        } catch (error) {
          counts.failed += 1;
          console.error(`thumbs: failed ${job.row.id ?? "?"}: ${error.message}`);
          await opened.context.close().catch(() => undefined);
          opened = await openPage(browser, threeRoot, size);
        }
      }
      await opened.context.close().catch(() => undefined);
    });
    await Promise.all(workers);
  } finally {
    await browser?.close().catch(() => undefined);
  }

  console.log(`rendered ${counts.rendered}, skipped ${counts.skipped}, failed ${counts.failed}`);
}

await main();
