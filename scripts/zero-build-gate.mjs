#!/usr/bin/env node
// Browser gate for the Zero Build artifact (`packages/threenative/dist/threenative.mjs`, npm `threenative`).
//
//   pnpm zero-build:gate                                   release qualification: the four arms
//   pnpm zero-build:gate --artifact-dir <dir>              the same, for another built or packed copy
//   pnpm zero-build:gate --modes webgl2,file               a diagnostic run: never release evidence
//   pnpm zero-build:gate --url <https://...> --expect-sha256 <hex> --expect-version <v>
//                                                          the four arms against a published copy
//
// A clean Chromium (a new profile per arm) loads the example of `docs/guides/zero-build.md`, with
// only its import URL rewritten. The artifact comes from another origin than the page, as from a
// CDN. Every request whose exact origin is not one of the gate's own servers or the artifact's
// origin is blocked and fails the arm. Each arm proves from screenshots that the scene drew, that
// the arrow keys moved the box and that a tap made it jump, and hashes every module the browser
// actually loaded from the artifact origin: the runtime must be the expected sha256, and anything
// else must be a one-line re-export stub (the `latest/` pointer). A second page proves that the
// engine and `THREE` are one Three.js and that the loop advances.
//
// Arms: `webgl2` (WebGPU off, headless), `webgpu` (headed, a hardware adapter, no fallback),
// `iframe` (a cross-origin iframe, on WebGPU when the run includes `webgpu`) and `file`. The
// report is release (or published) evidence only when all four ran and every check holds; any
// other mode set is labelled `diagnostic`. The GPU arms hold the playtest capture lease, so they do
// not run beside another GPU measurement. Run it through `tsx` (the package script does), because
// the lease lives in TypeScript.
//
// Three failure probes run the same page headless and must fail visibly, never blank: an adapter
// that WebGPU refuses must fall back to WebGL2 and draw; a browser with no graphics API must show
// `TN_NO_RENDERER` in the page's status line; a blocked module must show the load failure. A release
// or published report needs all three.
//
// `validateGateReport` re-derives every verdict from the evidence in a report; it never trusts a
// `pass` field. The report is an unsigned local receipt bound to the artifact's sha256 and version,
// not a cryptographic attestation.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ZERO_BUILD_DIR,
  ZERO_BUILD_ENTRY,
  artifactVersion,
  installedThreeVersion,
  verifyZeroBuildArtifact,
} from "../packages/core/scripts/build-zero-build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUIDE = path.join(ROOT, "docs/guides/zero-build.md");
const DOCS_IMPORT =
  /https:\/\/cdn\.jsdelivr\.net\/npm\/threenative@[^/"]+\/dist\/threenative\.mjs/u;
export const ALL_MODES = Object.freeze(["webgl2", "webgpu", "iframe", "file"]);
export const REPORT_SCHEMA = "threenative-zero-build-gate/2";
export const FAILURE_PROBES = Object.freeze(["adapter-denied", "no-graphics", "module-blocked"]);
/** The `latest/threenative.mjs` pointer: one re-export line, nothing else. */
export const STUB = /^export \* from "[^"\s]+";\s*$/u;
const SOFTWARE_ADAPTER = /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render/iu;
const SHA256 = /^[0-9a-f]{64}$/u;

const fail = (code, message) => {
  throw new Error(`${code}: ${message}`);
};

/** Distinct, known, non-empty modes in the order given; anything else throws. */
export function parseModes(value) {
  const modes = String(value ?? "")
    .split(",")
    .map((mode) => mode.trim());
  const unknown = modes.filter((mode) => !ALL_MODES.includes(mode));
  if (modes.length === 0 || unknown.length > 0)
    fail(
      "TN_ZERO_BUILD_GATE_BAD_MODES",
      `unknown or empty mode(s) '${unknown.join(",")}'; use ${ALL_MODES.join(",")}`,
    );
  if (new Set(modes).size !== modes.length)
    fail("TN_ZERO_BUILD_GATE_BAD_MODES", `duplicate mode in '${value}'`);
  return modes;
}

const VALUE_FLAGS = [
  "--url",
  "--modes",
  "--out",
  "--artifact-dir",
  "--expect-sha256",
  "--expect-version",
];

/** Parses the command line; a flag without a value, an unknown flag or a conflict throws. */
export function parseGateArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!VALUE_FLAGS.includes(flag))
      fail("TN_ZERO_BUILD_GATE_BAD_ARGS", `unknown argument '${flag}'`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--") || value === "")
      fail("TN_ZERO_BUILD_GATE_BAD_ARGS", `${flag} needs a value`);
    if (flag in options) fail("TN_ZERO_BUILD_GATE_BAD_ARGS", `${flag} is given twice`);
    options[flag] = value;
    index += 1;
  }
  const url = options["--url"];
  if (url !== undefined) {
    if (options["--artifact-dir"] !== undefined)
      fail("TN_ZERO_BUILD_GATE_BAD_ARGS", "--url and --artifact-dir name two different artifacts");
    if (!SHA256.test(options["--expect-sha256"] ?? ""))
      fail(
        "TN_ZERO_BUILD_GATE_BAD_ARGS",
        "--url needs --expect-sha256 <64 hex>: the digest of the release it checks",
      );
    if (!/^\d+\.\d+\.\d+$/u.test(options["--expect-version"] ?? ""))
      fail("TN_ZERO_BUILD_GATE_BAD_ARGS", "--url needs --expect-version <x.y.z>");
    if (!/^https?:$/u.test(new URL(url).protocol))
      fail("TN_ZERO_BUILD_GATE_BAD_ARGS", "--url must be http(s)");
  } else if (options["--expect-sha256"] !== undefined || options["--expect-version"] !== undefined)
    fail(
      "TN_ZERO_BUILD_GATE_BAD_ARGS",
      "--expect-* apply to --url; a local run reads them from the artifact",
    );
  return {
    url,
    modes: options["--modes"] === undefined ? [...ALL_MODES] : parseModes(options["--modes"]),
    out: options["--out"] ?? path.join(tmpdir(), `tn-zero-build-gate-${Date.now()}`),
    artifactDir: options["--artifact-dir"] ?? ZERO_BUILD_DIR,
    expectSha256: options["--expect-sha256"],
    expectVersion: options["--expect-version"],
  };
}

/** `release` and `published` need all four arms; any other run is a diagnostic. */
export const qualificationOf = (modes, published) =>
  modes.length === ALL_MODES.length && ALL_MODES.every((mode) => modes.includes(mode))
    ? published
      ? "published"
      : "release"
    : "diagnostic";

/** Exact-origin allowlist: `https://cdn.example.com.attacker.test` is not `https://cdn.example.com`. */
export function requestAllowed(url, allowedOrigins, fileUrl) {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  if (url.startsWith("file:")) return url === fileUrl;
  try {
    return allowedOrigins.has(new URL(url).origin);
  } catch {
    return false;
  }
}

/** A real GPU: an adapter that names a vendor and is not a software or fallback adapter. */
export function hardwareAdapter(adapter) {
  if (adapter === null || typeof adapter !== "object") return false;
  if (adapter.isFallbackAdapter === true) return false;
  if (typeof adapter.vendor !== "string" || adapter.vendor.length === 0) return false;
  return !SOFTWARE_ADAPTER.test(
    [adapter.vendor, adapter.architecture, adapter.device, adapter.description].join(" "),
  );
}

/** Three.js `REVISION` for a version: "187" for 0.187.0. */
export const threeRevision = (version) => String(Number(String(version).split(".")[1]));

function identityProblems(identity, expected) {
  if (identity === null || typeof identity !== "object")
    return ["no single-THREE identity evidence"];
  const problems = [];
  if (identity.error !== undefined) problems.push(`identity page error: ${identity.error}`);
  if (identity.revision !== threeRevision(expected.three))
    problems.push(`THREE.REVISION ${identity.revision}, expected ${threeRevision(expected.three)}`);
  for (const key of ["sceneIsTHREE", "cameraIsTHREE", "rendererIsTHREE", "meshInScene"])
    if (identity[key] !== true) problems.push(`identity ${key} is not true`);
  if (!(identity.stepsPerSecond > 30)) problems.push(`loop ran ${identity.stepsPerSecond} steps/s`);
  return problems;
}

function gpuProblems(arm) {
  const backend = arm.backend ?? {};
  const problems = [];
  if (!(backend.webgpu > 0)) problems.push("WebGPU never configured a canvas");
  if (backend.webgl2 !== 0)
    problems.push(`WebGL2 contexts ${backend.webgl2}: a fallback or second backend ran`);
  if (!hardwareAdapter(arm.adapter))
    problems.push(`no hardware adapter (${JSON.stringify(arm.adapter)})`);
  if (!Array.isArray(arm.fallbackMarkers) || arm.fallbackMarkers.length > 0)
    problems.push(`renderer fallback: ${JSON.stringify(arm.fallbackMarkers)}`);
  return problems;
}

function webgl2Problems(arm) {
  const backend = arm.backend ?? {};
  return backend.webgl2 > 0 && backend.webgpu === 0
    ? []
    : [`expected WebGL2 only, got ${JSON.stringify(arm.backend)}`];
}

/** Every reason one arm's evidence fails; empty means it passed. `arm.pass` is never read. */
export function armProblems(arm, expected, qualification = "diagnostic") {
  if (arm === null || typeof arm !== "object") return ["arm is not an object"];
  const problems = [];
  if (arm.error !== undefined) problems.push(`error: ${arm.error}`);
  if (arm.rendered !== true) problems.push("the scene did not draw");
  if (arm.keyboard !== true) problems.push("the arrow key did not move the box");
  if (arm.touch !== true) problems.push("the tap did not make the box jump");
  if (arm.status !== "") problems.push(`the status line shows ${JSON.stringify(arm.status)}`);
  for (const key of ["blocked", "failed", "errors"]) {
    if (!Array.isArray(arm[key])) problems.push(`${key} is missing`);
    else if (arm[key].length > 0) problems.push(`${key}: ${arm[key].slice(0, 3).join(" | ")}`);
  }
  const modules = Array.isArray(arm.modules) ? arm.modules : [];
  if (!modules.some((module) => module.sha256 === expected.sha256))
    problems.push(`the browser never loaded a module with sha256 ${expected.sha256}`);
  for (const module of modules)
    if (module.sha256 !== expected.sha256 && module.stub !== true)
      problems.push(`unexpected module ${module.url} (${module.sha256})`);
  if (arm.mode === "webgl2" || arm.mode === "file") problems.push(...webgl2Problems(arm));
  if (arm.mode === "webgpu") problems.push(...gpuProblems(arm));
  if (arm.mode === "iframe") {
    // A release run puts the iframe on the GPU; only a diagnostic may run it on WebGL2.
    if (qualification !== "diagnostic" && arm.webgpuRequested !== true)
      problems.push("the iframe arm did not run on WebGPU");
    problems.push(...(arm.webgpuRequested === true ? gpuProblems(arm) : webgl2Problems(arm)));
  }
  if (arm.mode === "webgl2" || arm.mode === "webgpu")
    problems.push(...identityProblems(arm.identity, expected));
  return problems;
}

/** The status line a failure probe must show: the stage that failed, on the page. */
const FAILURE_STATUS = {
  "no-graphics": /^The game did not start: TN_NO_RENDERER: /u,
  "module-blocked": /^ThreeNative did not load from /u,
};

/** Every reason one failure probe's evidence fails; empty means the page behaved. */
export function failureProblems(probe) {
  if (probe === null || typeof probe !== "object") return ["probe is not an object"];
  if (!FAILURE_PROBES.includes(probe.probe)) return [`unknown failure probe ${probe.probe}`];
  const problems = [];
  if (probe.error !== undefined) problems.push(`error: ${probe.error}`);
  if (probe.probe === "adapter-denied") {
    if (probe.rendered !== true) problems.push("the scene did not draw on WebGL2");
    problems.push(...webgl2Problems(probe));
    if (!Array.isArray(probe.fallbackMarkers) || probe.fallbackMarkers.length === 0)
      problems.push("the engine logged no TN_RENDERER_FALLBACK line");
    if (!Array.isArray(probe.errors) || probe.errors.length > 0)
      problems.push(`errors: ${JSON.stringify(probe.errors)}`);
    if (probe.status !== "") problems.push(`the status line shows ${JSON.stringify(probe.status)}`);
    return problems;
  }
  if (probe.rendered !== false) problems.push("the scene drew, or the probe did not look");
  if (probe.statusVisible !== true) problems.push("the status line is not visible");
  if (!FAILURE_STATUS[probe.probe].test(probe.status ?? ""))
    problems.push(`the status line shows ${JSON.stringify(probe.status)}`);
  return problems;
}

/**
 * Every reason a report is not the evidence `qualification` needs for `expected`
 * (`{ sha256, version, three }`); empty means it is. Re-derives each arm from its evidence.
 */
export function validateGateReport(report, expected, qualification = "release") {
  if (report === null || typeof report !== "object") return ["the report is not an object"];
  const problems = [];
  if (report.schema !== REPORT_SCHEMA)
    problems.push(`schema ${report.schema}, expected ${REPORT_SCHEMA}`);
  if (report.qualification !== qualification)
    problems.push(`qualification ${report.qualification}, expected ${qualification}`);
  const published = qualification === "published";
  if (qualification !== "diagnostic" && report.published !== published)
    problems.push(`published is ${report.published}, expected ${published}`);
  if (report.version !== expected.version)
    problems.push(`version ${report.version}, expected ${expected.version}`);
  if (report.three !== expected.three)
    problems.push(`three ${report.three}, expected ${expected.three}`);
  if (report.expected?.sha256 !== expected.sha256)
    problems.push(`report is for sha256 ${report.expected?.sha256}, expected ${expected.sha256}`);
  const artifact = report.artifact ?? {};
  if (artifact.status !== 200) problems.push(`artifact answered ${artifact.status}`);
  if (!/javascript/u.test(artifact.contentType ?? ""))
    problems.push(`artifact content-type ${artifact.contentType}`);
  if (artifact.allowOrigin !== "*" && artifact.allowOrigin !== "https://example.com")
    problems.push(`artifact access-control-allow-origin ${artifact.allowOrigin}`);
  if (!published && artifact.sha256 !== expected.sha256)
    problems.push(`served artifact sha256 ${artifact.sha256}, expected ${expected.sha256}`);
  const arms = Array.isArray(report.arms) ? report.arms : [];
  const modes = arms.map((arm) => arm?.mode);
  if (new Set(modes).size !== modes.length) problems.push(`duplicate arms: ${modes.join(",")}`);
  const required = qualification === "diagnostic" ? [] : ALL_MODES;
  for (const mode of required) if (!modes.includes(mode)) problems.push(`arm ${mode} is missing`);
  if (arms.length === 0) problems.push("the report has no arms");
  for (const arm of arms) {
    if (!ALL_MODES.includes(arm?.mode)) problems.push(`unknown arm ${arm?.mode}`);
    for (const problem of armProblems(arm, expected, qualification))
      problems.push(`${arm?.mode}: ${problem}`);
  }
  const failures = Array.isArray(report.failures) ? report.failures : [];
  const probes = failures.map((probe) => probe?.probe);
  if (new Set(probes).size !== probes.length)
    problems.push(`duplicate probes: ${probes.join(",")}`);
  if (qualification !== "diagnostic")
    for (const probe of FAILURE_PROBES)
      if (!probes.includes(probe)) problems.push(`failure probe ${probe} is missing`);
  for (const probe of failures)
    for (const problem of failureProblems(probe)) problems.push(`${probe?.probe}: ${problem}`);
  return problems;
}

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

async function orange(buffer) {
  const { PNG } = await import("pngjs");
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
const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function launch(mode, modes) {
  const { chromium } = await import("@playwright/test");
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

/** Blocks and records requests outside the exact allowed origins; hashes every artifact module. */
async function watch(context, urls) {
  const record = { blocked: [], failed: [], errors: [], fallbackMarkers: [], requests: 0 };
  const modules = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (requestAllowed(url, urls.allowed, urls.file)) return route.continue();
    record.blocked.push(url);
    return route.abort("blockedbyclient");
  });
  context.on("response", (response) => {
    record.requests += 1;
    // The guide documents this one miss: a page with no compile step has no asset manifest.
    if (response.status() >= 400 && !response.url().endsWith("/assets.manifest.json"))
      record.failed.push(`${response.status()} ${response.url()}`);
    if (
      new URL(response.url()).origin === urls.artifactOrigin &&
      response.request().resourceType() === "script"
    )
      modules.push(
        response
          .body()
          .then((body) => ({
            url: response.url(),
            bytes: body.length,
            sha256: sha256Of(body),
            stub: body.length < 256 && STUB.test(body.toString("utf8")),
          }))
          .catch((error) => ({ url: response.url(), error: String(error).slice(0, 200) })),
      );
  });
  context.on("requestfailed", (request) => {
    if (!record.blocked.includes(request.url()) && !request.url().endsWith("/assets.manifest.json"))
      record.failed.push(`${request.failure()?.errorText} ${request.url()}`);
  });
  context.on("page", (page) => {
    page.on("pageerror", (error) => record.errors.push(String(error).slice(0, 400)));
    // `console` also reports the iframe's errors, which `pageerror` can miss.
    page.on("console", (message) => {
      if (message.text().includes("TN_RENDERER_FALLBACK"))
        record.fallbackMarkers.push(message.text().slice(0, 200));
      const manifestMiss =
        message.location().url.endsWith("/assets.manifest.json") ||
        message.text().includes("/assets.manifest.json");
      if (message.type() === "error" && !manifestMiss)
        record.errors.push(`console: ${message.text().slice(0, 400)}`);
    });
  });
  return { record, modules };
}

/** True when the box stood more than 10 pixels higher after a tap than before it. */
export const jumped = (moved, jump) => jump.y !== undefined && moved.y - jump.y > 10;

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
  // The jump lasts one second, and on a busy machine one screenshot takes longer than that (1.2 to
  // 5.6 s, 2026-12-24). So the taps go on while the screenshots run, and one of them meets the box
  // in the air. A game that ignores taps fails every screenshot.
  let jump = { pixels: 0 };
  const jumpSamples = [];
  const tapped = Date.now();
  let sampling = true;
  const tapping = (async () => {
    while (sampling) {
      await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.2);
      await wait(100);
    }
  })();
  try {
    while (jumpSamples.length < 12 && !jumped(moved, jump)) {
      const sample = await shot();
      jumpSamples.push({ ms: Date.now() - tapped, y: sample.y });
      if (sample.y !== undefined && (jump.y === undefined || sample.y < jump.y)) jump = sample;
    }
  } finally {
    sampling = false;
    await tapping;
  }
  return {
    rendered: true,
    rest,
    moved,
    jump,
    jumpSamples,
    keyboard: moved.x !== undefined && moved.x - rest.x > 20,
    touch: jumped(moved, jump),
  };
}

const adapterInfo = async () => {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return null;
  const info = adapter.info ?? {};
  return {
    vendor: info.vendor,
    architecture: info.architecture,
    device: info.device,
    description: info.description,
    isFallbackAdapter: info.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false,
  };
};

async function runArm(mode, urls, run) {
  const { browser, context, webgpu } = await launch(mode, run.modes);
  const { record, modules } = await watch(context, urls);
  const page = await context.newPage();
  const result = { mode, webgpuRequested: webgpu };
  try {
    let frame = page;
    if (mode === "iframe") {
      await page.goto(urls.embed);
      await page.frameLocator("#game-frame").locator("canvas").first().waitFor({ timeout: 60000 });
      frame = await (await page.$("#game-frame")).contentFrame();
      Object.assign(result, await play(page, frame, page.locator("#game-frame")));
    } else {
      await page.goto(mode === "file" ? urls.file : urls.game);
      await page.locator("#game canvas").first().waitFor({ timeout: 60000 });
      Object.assign(result, await play(page, page, page.locator("#game")));
    }
    result.backend = await frame.evaluate(() => window.__backend);
    result.status = await frame.evaluate(() => document.getElementById("status")?.textContent);
    if (webgpu) result.adapter = await frame.evaluate(adapterInfo);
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
  await page.screenshot({ path: path.join(run.out, `${mode}.png`) }).catch(() => {});
  await browser.close();
  Object.assign(result, record, { modules: await Promise.all(modules) });
  const problems = armProblems(result, run.expected, run.qualification);
  return { ...result, problems, pass: problems.length === 0 };
}

/** What each failure probe changes in a headless, WebGPU-less browser before the page loads. */
const PROBE_SETUP = {
  // `navigator.gpu` exists, as in a WebView that exposes the API, but no adapter is granted.
  "adapter-denied": () =>
    Object.defineProperty(navigator, "gpu", {
      configurable: true,
      value: {
        requestAdapter: async () => null,
        getPreferredCanvasFormat: () => "bgra8unorm",
        wgslLanguageFeatures: new Set(),
      },
    }),
  // No WebGPU and no WebGL context of any kind.
  "no-graphics": () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return /webgl|webgpu/u.test(type) ? null : getContext.call(this, type, ...args);
    };
  },
  "module-blocked": () => {},
};

/** Loads the guide's page under one failure and records what the player sees. */
async function runFailureProbe(probe, urls, run) {
  const { browser, context } = await launch("webgl2", []);
  await context.addInitScript(PROBE_SETUP[probe]);
  const { record } = await watch(context, urls);
  const page = await context.newPage();
  if (probe === "module-blocked")
    await page.route(`${urls.artifactOrigin}/**`, (route) => route.abort("blockedbyclient"));
  const result = { probe };
  try {
    await page.goto(urls.game);
    const settled =
      probe === "adapter-denied"
        ? () => document.getElementById("status")?.textContent === ""
        : () => !document.getElementById("status")?.textContent.startsWith("Starting");
    await page.waitForFunction(settled, null, { timeout: 60000 });
    if (probe === "adapter-denied") await wait(1000);
    Object.assign(
      result,
      await page.evaluate(() => {
        const status = document.getElementById("status");
        const box = status?.getBoundingClientRect();
        return {
          status: status?.textContent,
          statusVisible: Boolean(status?.textContent.trim()) && box.width > 0 && box.height > 0,
          backend: window.__backend,
        };
      }),
    );
    result.rendered = (await orange(await page.screenshot())).pixels >= 200;
  } catch (error) {
    result.error = String(error).slice(0, 400);
  }
  await page.screenshot({ path: path.join(run.out, `failure-${probe}.png`) }).catch(() => {});
  await browser.close();
  Object.assign(result, { fallbackMarkers: record.fallbackMarkers, errors: record.errors });
  const problems = failureProblems(result);
  return { ...result, problems, pass: problems.length === 0 };
}

async function checkArtifact(url) {
  const response = await fetch(url, { headers: { origin: "https://example.com" } });
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    url,
    status: response.status,
    contentType: response.headers.get("content-type"),
    allowOrigin: response.headers.get("access-control-allow-origin"),
    cacheControl: response.headers.get("cache-control"),
    bytes: bytes.length,
    sha256: sha256Of(bytes),
    stub: bytes.length < 256 && STUB.test(bytes.toString("utf8")),
  };
}

/** Holds the playtest capture lease while the browser runs, so no GPU measurement shares the GPU. */
async function withGpuLease(run) {
  const { acquireCaptureLock } = await import("../packages/playtest/src/runner/captureLock.ts");
  const lease = await acquireCaptureLock({
    command: `zero-build-gate ${process.argv.slice(2).join(" ")}`.slice(0, 200),
    timeoutMs: Number(process.env.TN_ZERO_BUILD_GATE_LEASE_MS ?? 30 * 60 * 1000),
  });
  try {
    return await run();
  } finally {
    await lease.release();
  }
}

export async function runGate(options) {
  const published = options.url !== undefined;
  const qualification = qualificationOf(options.modes, published);
  const three = installedThreeVersion();
  let expected;
  let served;
  if (published) expected = { sha256: options.expectSha256, version: options.expectVersion, three };
  else {
    // Read the bytes once: the hash, the served body and the browser's module are the same bytes.
    served = readFileSync(path.join(options.artifactDir, ZERO_BUILD_ENTRY));
    const verified = verifyZeroBuildArtifact(options.artifactDir, {
      version: artifactVersion(),
      three,
      sha256: sha256Of(served),
    });
    expected = { sha256: verified.sha256, version: verified.version, three };
  }
  mkdirSync(options.out, { recursive: true });
  // `guideMarkdown` lets a replay run an older guide; the CLI always runs the current one.
  const example = guideExample(options.guideMarkdown);
  const cdn = published
    ? undefined
    : await serve({ "/threenative.mjs": { type: "text/javascript", body: served } });
  const artifact = options.url ?? `http://127.0.0.1:${cdn.address().port}/threenative.mjs`;
  const html = example.replace(DOCS_IMPORT, artifact);
  const site = await serve({
    "/": { type: "text/html", body: html },
    "/identity.html": { type: "text/html", body: IDENTITY_PAGE(artifact) },
  });
  const sitePort = site.address().port;
  // The page lives on `localhost`, the artifact on `127.0.0.1` (or the published host): two origins.
  const game = `http://localhost:${sitePort}/`;
  const embedHost = await serve({ "/": { type: "text/html", body: EMBED_PAGE(game) } });
  const filePage = path.join(options.out, "index.html");
  writeFileSync(filePage, html);
  const artifactOrigin = new URL(artifact).origin;
  const urls = {
    game,
    identity: `http://localhost:${sitePort}/identity.html`,
    embed: `http://127.0.0.1:${embedHost.address().port}/`,
    file: pathToFileURL(filePage).href,
    artifactOrigin,
    allowed: new Set([
      `http://localhost:${sitePort}`,
      `http://127.0.0.1:${embedHost.address().port}`,
      artifactOrigin,
    ]),
  };
  const report = {
    schema: REPORT_SCHEMA,
    qualification,
    published,
    version: expected.version,
    three,
    expected: { sha256: expected.sha256 },
    url: options.url,
    artifact: await checkArtifact(artifact),
    arms: [],
    failures: [],
  };
  try {
    await withGpuLease(async () => {
      for (const mode of options.modes) {
        const arm = await runArm(mode, urls, { ...options, expected, qualification });
        report.arms.push(arm);
        process.stdout.write(
          `${arm.pass ? "PASS" : "FAIL"} ${mode}${arm.pass ? "" : `: ${arm.problems.join("; ")}`}\n`,
        );
      }
      if (qualification === "diagnostic") return;
      for (const name of FAILURE_PROBES) {
        const probe = await runFailureProbe(name, urls, options);
        report.failures.push(probe);
        process.stdout.write(
          `${probe.pass ? "PASS" : "FAIL"} failure probe ${name}${probe.pass ? "" : `: ${probe.problems.join("; ")}`}\n`,
        );
      }
    });
  } finally {
    for (const server of [cdn, site, embedHost]) server?.close();
  }
  report.problems = validateGateReport(report, expected, qualification);
  report.pass = report.problems.length === 0;
  writeFileSync(path.join(options.out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

async function main() {
  const options = parseGateArgs(process.argv.slice(2));
  if (!options.url && !existsSync(path.join(options.artifactDir, ZERO_BUILD_ENTRY)))
    throw new Error(
      `TN_ZERO_BUILD_GATE_NO_ARTIFACT: ${options.artifactDir} has no ${ZERO_BUILD_ENTRY}; run \`pnpm --filter threenative build\` first.`,
    );
  const report = await runGate(options);
  for (const problem of report.problems) process.stdout.write(`  - ${problem}\n`);
  process.stdout.write(
    `${report.pass ? "PASS" : "FAIL"} zero-build gate, ${report.qualification} (${options.url ? `published ${options.url}` : `local ${report.expected.sha256}`}); report ${path.join(options.out, "report.json")}\n`,
  );
  process.exitCode = report.pass ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
