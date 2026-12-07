#!/usr/bin/env node
// Release gate for the Zero Build artifact (`packages/core/dist/zero-build/threenative.mjs`).
//
//   pnpm zero-build:gate                     the exact local artifact, every arm
//   pnpm zero-build:gate --modes webgl2      skip the arms that need a GPU
//   pnpm zero-build:gate --url <https://...> the same arms against a published URL
//
// A clean Chromium (a new profile per arm) loads the example of `docs/guides/zero-build.md`, with
// only its import URL rewritten. The artifact comes from another origin than the page, as from a
// CDN, and every request outside the gate's own servers and the artifact's origin is blocked and
// fails the gate. Each arm proves from screenshots that the scene drew, that the arrow keys moved
// the box and that a tap made it jump; a second page proves that the engine and `THREE` are one
// Three.js and that the loop advances. Arms: WebGL2 (WebGPU off), WebGPU (a real adapter, headed:
// run under `scripts/xvfb.sh` on Linux), a cross-origin iframe, and `file://`.
//
// `--url` checks a published copy the same way. Its report names the URL; a local pass says nothing
// about a published one. Exit 0 only when every requested arm passed.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { PNG } from "pngjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT_DIR = path.join(ROOT, "packages/core/dist/zero-build");
const GUIDE = path.join(ROOT, "docs/guides/zero-build.md");
const DOCS_IMPORT =
  /https:\/\/cdn\.jsdelivr\.net\/npm\/@threenative\/core@[^/"]+\/dist\/zero-build\/threenative\.mjs/u;
const ALL_MODES = ["webgl2", "webgpu", "iframe", "file"];

function option(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}
const publishedUrl = option("--url");
const modes = (option("--modes") ?? ALL_MODES.join(",")).split(",");
const outDir = option("--out") ?? path.join(tmpdir(), `tn-zero-build-gate-${Date.now()}`);

/** The single HTML example of the guide, the one users copy. */
export function guideExample(markdown = readFileSync(GUIDE, "utf8")) {
  const blocks = [...markdown.matchAll(/```html\n([\s\S]*?)```/gu)].map((match) => match[1]);
  if (blocks.length !== 1)
    throw new Error(`TN_ZERO_BUILD_GUIDE: expected one html block, found ${blocks.length}`);
  if (!DOCS_IMPORT.test(blocks[0]))
    throw new Error("TN_ZERO_BUILD_GUIDE: the example does not import the pinned URL");
  return blocks[0];
}

const IDENTITY_PAGE = (artifact) => `<!doctype html>
<html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head>
<body style="margin:0"><div id="game" style="width:320px;height:240px"></div>
<script type="module">
import * as Z from "${artifact}";
const { THREE, defineGame, Scene } = Z;
const out = { revision: THREE.REVISION, hasWebGPURenderer: typeof THREE.WebGPURenderer === "function" };
let steps = 0;
class Check extends Scene {
  static initialState = {};
  enter(ctx) {
    out.sceneIsTHREE = ctx.scene instanceof THREE.Scene;
    out.cameraIsTHREE = ctx.camera instanceof THREE.Camera;
    out.rendererIsTHREE = ctx.renderer.raw instanceof THREE.WebGPURenderer;
    const mesh = ctx.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
    out.meshInScene = mesh.parent instanceof THREE.Object3D;
    return () => { steps += 1; };
  }
}
try {
  await defineGame({ container: document.getElementById("game"), scenes: { check: Check }, start: "check", telemetry: false }).start();
  out.steps = () => steps;
} catch (error) { out.error = String(error); }
window.__identity = out;
</script></body></html>`;

const EMBED_PAGE = (src) => `<!doctype html>
<html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head>
<body style="margin:0;background:#222"><iframe id="game-frame" src="${src}" style="display:block;border:0;width:480px;height:360px"></iframe></body></html>`;

function serve(routes) {
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, "http://gate").pathname;
    const route = routes[pathname];
    if (!route) return response.writeHead(404).end();
    response.writeHead(200, {
      "content-type": route.type,
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    });
    response.end(route.body);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function orange(buffer) {
  const png = PNG.sync.read(buffer);
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const [r, g, b] = [png.data[i], png.data[i + 1], png.data[i + 2]];
    if (r > 180 && g > 80 && g < 190 && b < 120) {
      const p = i / 4;
      sx += p % png.width;
      sy += Math.floor(p / png.width);
      n += 1;
    }
  }
  return n < 200 ? { pixels: n } : { pixels: n, x: Math.round(sx / n), y: Math.round(sy / n) };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch(mode) {
  const webgpu = mode === "webgpu" || (mode === "iframe" && modes.includes("webgpu"));
  const browser = await chromium.launch({
    headless: !webgpu,
    args: webgpu
      ? [
          "--enable-unsafe-webgpu",
          "--enable-features=Vulkan",
          "--ignore-gpu-blocklist",
          "--ozone-platform=x11",
          "--disable-gpu-sandbox",
        ]
      : ["--disable-features=WebGPU"],
  });
  const context = await browser.newContext({
    viewport: { width: 480, height: 360 },
    hasTouch: true,
  });
  if (!webgpu)
    await context.addInitScript(() =>
      Object.defineProperty(navigator, "gpu", { value: undefined, configurable: true }),
    );
  await context.addInitScript(() => {
    window.__backend = { webgpu: 0, webgl2: 0 };
    if (typeof GPUCanvasContext !== "undefined") {
      const configure = GPUCanvasContext.prototype.configure;
      GPUCanvasContext.prototype.configure = function (...args) {
        window.__backend.webgpu += 1;
        return configure.apply(this, args);
      };
    }
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === "webgl2") window.__backend.webgl2 += 1;
      return getContext.call(this, type, ...args);
    };
  });
  return { browser, context, webgpu };
}

/** Requests outside `allowed` origins are aborted and recorded; failed responses are recorded. */
async function watch(context, allowed) {
  const record = { blocked: [], failed: [], errors: [], requests: 0 };
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (
      url.startsWith("data:") ||
      url.startsWith("blob:") ||
      url.startsWith("file:") ||
      allowed.some((origin) => url.startsWith(origin))
    )
      return route.continue();
    record.blocked.push(url);
    return route.abort("blockedbyclient");
  });
  context.on("response", (response) => {
    record.requests += 1;
    // The guide documents this one miss: a page with no compile step has no asset manifest.
    if (response.status() >= 400 && !response.url().endsWith("/assets.manifest.json"))
      record.failed.push(`${response.status()} ${response.url()}`);
  });
  context.on("requestfailed", (request) => {
    if (!record.blocked.includes(request.url()) && !request.url().endsWith("/assets.manifest.json"))
      record.failed.push(`${request.failure()?.errorText} ${request.url()}`);
  });
  context.on("page", (page) => {
    page.on("pageerror", (error) => record.errors.push(String(error).slice(0, 400)));
    // `console` also reports the iframe's errors, which `pageerror` can miss.
    page.on("console", (message) => {
      const manifestMiss =
        message.location().url.endsWith("/assets.manifest.json") ||
        message.text().includes("/assets.manifest.json");
      if (message.type() === "error" && !manifestMiss)
        record.errors.push(`console: ${message.text().slice(0, 400)}`);
    });
  });
  return record;
}

/** Plays the example in `frame` and reads the box from screenshots of `target`. */
async function play(page, frame, target) {
  const shot = async () => orange(await target.screenshot());
  let rest = { pixels: 0 };
  for (let tries = 0; tries < 60 && rest.pixels < 200; tries += 1) {
    await wait(500);
    rest = await shot();
  }
  if (rest.pixels < 200) return { rendered: false, rest };
  await frame.evaluate(() => window.focus());
  await page.keyboard.down("ArrowRight");
  await wait(800);
  await page.keyboard.up("ArrowRight");
  await wait(300);
  const moved = await shot();
  const box = await target.boundingBox();
  await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.2);
  // The jump lasts one second. Keep the highest box seen in that second.
  const tapped = Date.now();
  let jump = { pixels: 0 };
  const jumpSamples = [];
  while (Date.now() - tapped < 1200) {
    const sample = await shot();
    jumpSamples.push({ ms: Date.now() - tapped, y: sample.y });
    if (sample.y !== undefined && (jump.y === undefined || sample.y < jump.y)) jump = sample;
  }
  return {
    rendered: true,
    rest,
    moved,
    jump,
    jumpSamples,
    keyboard: moved.x !== undefined && moved.x - rest.x > 20,
    touch: jump.y !== undefined && moved.y - jump.y > 10,
  };
}

async function runArm(mode, urls) {
  const { browser, context, webgpu } = await launch(mode);
  const record = await watch(context, urls.allowed);
  const page = await context.newPage();
  const result = { mode, webgpuRequested: webgpu };
  try {
    if (mode === "iframe") {
      await page.goto(urls.embed);
      const frame = page.frameLocator("#game-frame");
      await frame.locator("canvas").first().waitFor({ timeout: 60000 });
      const handle = await page.$("#game-frame");
      Object.assign(
        result,
        await play(page, await handle.contentFrame(), page.locator("#game-frame")),
      );
      result.backend = await (await handle.contentFrame()).evaluate(() => window.__backend);
    } else {
      await page.goto(mode === "file" ? urls.file : urls.game);
      await page.locator("#game canvas").first().waitFor({ timeout: 60000 });
      Object.assign(result, await play(page, page, page.locator("#game")));
      result.backend = await page.evaluate(() => window.__backend);
      if (mode === "webgpu")
        result.adapter = await page.evaluate(async () => {
          const adapter = await navigator.gpu?.requestAdapter();
          return adapter
            ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture }
            : null;
        });
    }
    if (mode === "webgl2" || mode === "webgpu") {
      const identityPage = await context.newPage();
      await identityPage.goto(urls.identity);
      await identityPage.waitForFunction(() => window.__identity, null, { timeout: 60000 });
      const first = await identityPage.evaluate(() => ({
        ...window.__identity,
        steps: window.__identity.steps?.(),
      }));
      await wait(1000);
      const second = await identityPage.evaluate(() => window.__identity.steps?.());
      result.identity = { ...first, stepsPerSecond: (second ?? 0) - (first.steps ?? 0) };
    }
  } catch (error) {
    result.error = String(error).slice(0, 400);
  }
  await page.screenshot({ path: path.join(outDir, `${mode}.png`) }).catch(() => {});
  await browser.close();
  Object.assign(result, record);
  result.pass = armPassed(mode, result);
  return result;
}

/** Three.js `REVISION` of the copy this workspace bundles: "187" for 0.187.0. */
const THREE_REVISION = String(
  Number(
    JSON.parse(
      readFileSync(path.join(ROOT, "packages/core/node_modules/three/package.json"), "utf8"),
    ).version.split(".")[1],
  ),
);

function armPassed(mode, result) {
  const backend = result.backend ?? {};
  const backendOk =
    mode === "webgpu"
      ? backend.webgpu > 0
      : mode === "webgl2"
        ? backend.webgl2 > 0 && !backend.webgpu
        : true;
  const identity = result.identity;
  const identityOk =
    identity === undefined ||
    (identity.revision === THREE_REVISION &&
      identity.sceneIsTHREE &&
      identity.cameraIsTHREE &&
      identity.rendererIsTHREE &&
      identity.meshInScene &&
      identity.stepsPerSecond > 30);
  return (
    !result.error &&
    result.rendered === true &&
    result.keyboard === true &&
    result.touch === true &&
    backendOk &&
    identityOk &&
    result.blocked.length === 0 &&
    result.failed.length === 0 &&
    result.errors.length === 0
  );
}

async function checkArtifact(url, local) {
  const response = await fetch(url, { headers: { origin: "https://example.com" } });
  const bytes = Buffer.from(await response.arrayBuffer());
  const check = {
    url,
    status: response.status,
    contentType: response.headers.get("content-type"),
    allowOrigin: response.headers.get("access-control-allow-origin"),
    cacheControl: response.headers.get("cache-control"),
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const manifest = local
    ? JSON.parse(readFileSync(path.join(ARTIFACT_DIR, "manifest.json"), "utf8"))
    : undefined;
  check.localSha256 = manifest?.files.find((file) => file.path === "threenative.mjs")?.sha256;
  check.pass =
    response.status === 200 &&
    /javascript/u.test(check.contentType ?? "") &&
    (check.allowOrigin === "*" || check.allowOrigin === "https://example.com") &&
    (!publishedUrl ? check.sha256 === check.localSha256 : true);
  return check;
}

async function main() {
  if (!publishedUrl && !existsSync(path.join(ARTIFACT_DIR, "threenative.mjs")))
    throw new Error(
      "TN_ZERO_BUILD_GATE_NO_ARTIFACT: run `pnpm --filter @threenative/core build` first.",
    );
  mkdirSync(outDir, { recursive: true });
  const example = guideExample();
  const cdn = publishedUrl
    ? undefined
    : await serve({
        "/threenative.mjs": {
          type: "text/javascript",
          body: readFileSync(path.join(ARTIFACT_DIR, "threenative.mjs")),
        },
      });
  const artifact = publishedUrl ?? `http://127.0.0.1:${cdn.address().port}/threenative.mjs`;
  const html = example.replace(DOCS_IMPORT, artifact);
  const site = await serve({
    "/": { type: "text/html", body: html },
    "/identity.html": { type: "text/html", body: IDENTITY_PAGE(artifact) },
  });
  const sitePort = site.address().port;
  // The page lives on `localhost`, the artifact on `127.0.0.1` (or the published host): two origins.
  const game = `http://localhost:${sitePort}/`;
  const embedHost = await serve({ "/": { type: "text/html", body: EMBED_PAGE(game) } });
  const filePage = path.join(outDir, "index.html");
  writeFileSync(filePage, html);
  const urls = {
    game,
    identity: `http://localhost:${sitePort}/identity.html`,
    embed: `http://127.0.0.1:${embedHost.address().port}/`,
    file: pathToFileURL(filePage).href,
    allowed: [
      `http://localhost:${sitePort}/`,
      `http://127.0.0.1:${embedHost.address().port}/`,
      new URL(artifact).origin,
    ],
  };
  const report = {
    artifact: await checkArtifact(artifact, !publishedUrl),
    published: Boolean(publishedUrl),
    arms: [],
  };
  for (const mode of modes) {
    const arm = await runArm(mode, urls);
    report.arms.push(arm);
    process.stdout.write(
      `${arm.pass ? "PASS" : "FAIL"} ${mode}${arm.error ? ` ${arm.error}` : ""}\n`,
    );
  }
  for (const server of [cdn, site, embedHost]) server?.close();
  report.pass = report.artifact.pass && report.arms.every((arm) => arm.pass);
  writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    `${report.pass ? "PASS" : "FAIL"} zero-build gate (${publishedUrl ? `published ${publishedUrl}` : "local artifact"}), artifact ${report.artifact.pass ? "ok" : "FAIL"}; report ${path.join(outDir, "report.json")}\n`,
  );
  process.exitCode = report.pass ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main();
