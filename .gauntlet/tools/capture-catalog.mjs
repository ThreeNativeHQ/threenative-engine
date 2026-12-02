import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire("/tmp/tn-narva-wave9-capture/package.json");
const { chromium } = require("playwright");
const sharp = require("sharp");
const [catalogFile, output, before = "http://127.0.0.1:15197", after = "http://127.0.0.1:15210"] =
  process.argv.slice(2);
assert(catalogFile && output, "Usage: capture-catalog.mjs catalog.json output [before] [after]");
const rows = JSON.parse(await readFile(catalogFile, "utf8")).elements.filter(
  (row) => row.source === "procedural" && row.kind === "narva",
);
assert.equal(rows.length, 76);
assert.equal(new Set(rows.map((row) => row.id)).size, 76);
const family = (row) =>
  row.category === "Panel apartments"
    ? /^narva-apartment/.test(row.id)
      ? "Apartment blocks"
      : "Facade modules"
    : row.category === "Scatter and salvage"
      ? /-wreck$/.test(row.id)
        ? "Vehicles"
        : "Props and salvage"
      : row.category;
const families = [...new Set(rows.map(family))];
assert.equal(families.length, 12);
await mkdir(output, { recursive: true });
const statusFile = path.join(output, "status.json");
const recordsFile = path.join(output, "captures.jsonl");
const prior = await readFile(recordsFile, "utf8").catch((error) => {
  if (error.code === "ENOENT") return "";
  throw error;
});
const records = prior.split("\n").filter(Boolean).map((line) => JSON.parse(line));
const key = (record) => [record.id, record.label, record.run].join("/");
const completed = new Set();
for (const record of records) {
  assert(rows.some((row) => row.id === record.id), `Unknown recorded id: ${record.id}`);
  assert(["BEFORE", "AFTER"].includes(record.label) && [1, 2].includes(record.run));
  assert(!completed.has(key(record)), `Duplicate capture: ${key(record)}`);
  assert(record.clientSha && record.camera?.eye?.length === 3 && record.camera?.target?.length === 3);
  assert.equal(record.sourceUrl, (record.label === "BEFORE" ? before : after) + "/#/narva/" + record.id);
  assert.equal(createHash("sha256").update(await readFile(path.join(output, record.file))).digest("hex"), record.sha256);
  completed.add(key(record));
}
console.log(JSON.stringify({ state: "resuming", verifiedCaptures: records.length }));
let current;
const update = async (state) =>
  writeFile(
    statusFile,
    JSON.stringify(
      { state, completed: records.length, total: 304, current, updated: new Date().toISOString() },
      null,
      2,
    ),
  );
const browser = await chromium.launch({
  executablePath: "/home/joao/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
  headless: false,
  args: [
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan",
    "--use-angle=vulkan",
    "--ignore-gpu-blocklist",
    "--no-sandbox",
  ],
});
try {
  for (const row of rows)
    for (const run of [1, 2])
      for (const [label, base] of [
        ["BEFORE", before],
        ["AFTER", after],
      ]) {
        current = { id: row.id, label, run };
        if (completed.has(key(current))) continue;
        await update("capturing");
        const page = await browser.newPage({
          viewport: { width: 1440, height: 1000 },
          deviceScaleFactor: 1,
        });
        let rejectPageError;
        const pageError = new Promise((_, reject) => {
          rejectPageError = reject;
        });
        page.on("pageerror", (error) => rejectPageError(error));
        let clientSha;
        const network = [];
        page.on("requestfailed", (request) => network.push({ url: request.url(), failure: request.failure() }));
        page.on("response", (response) => {
          if (response.status() >= 400) network.push({ url: response.url(), status: response.status() });
        });
        try {
          await Promise.race([
            pageError,
            (async () => {
              await page.route("**/asset-library/client.js", async (route) => {
                const response = await route.fetch();
                const body = await response.text();
                assert(
                  body.includes("var J = new e.PerspectiveCamera(40") &&
                    body.includes("var lo = new e.Group()"),
                  "Capture camera symbols changed",
                );
                clientSha = createHash("sha256").update(body).digest("hex");
                const previous = records.find((record) => record.label === label);
                if (previous) assert.equal(clientSha, previous.clientSha, "Asset Library client changed during the capture run");
                await route.fulfill({
                  response,
                  body:
                    body +
                    '\nglobalThis.__narvaCaptureMetadata=()=>{const gl=G.getContext();const ext=gl.getExtension("WEBGL_debug_renderer_info");return {eye:J.position.toArray(),target:co.target.toArray(),fov:J.fov,near:J.near,far:J.far,aspect:J.aspect,bounds:new e.Box3().setFromObject(lo),renderer:"WebGLRenderer",webglRenderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};};',
                });
              });
              await page.goto(base + "/#/narva/" + row.id, {
                waitUntil: "domcontentloaded",
                timeout: 120000,
              });
              await page.waitForFunction(
                () =>
                  document.querySelector("#status")?.hasAttribute("data-error") ||
                  /triangles?/.test(document.querySelector("#status")?.textContent ?? ""),
                null,
                { timeout: 240000 },
              );
              assert.equal(
                await page.locator("#status").getAttribute("data-error"),
                null,
                JSON.stringify({ status: await page.locator("#status").innerText(), network }),
              );
              const adapter = await page.evaluate(async () => {
                const a = await navigator.gpu.requestAdapter();
                if (!a) throw Error("No WebGPU adapter");
                return {
                  vendor: a.info.vendor,
                  architecture: a.info.architecture,
                  device: a.info.device,
                  description: a.info.description,
                };
              });
              assert(
                /intel/i.test(JSON.stringify(adapter)),
                `Expected Intel hardware adapter: ${JSON.stringify(adapter)}`,
              );
              await page.locator("#zoom-in").click();
              await page.evaluate((text) => {
                const badge = document.createElement("div");
                badge.textContent = text;
                badge.style =
                  "position:fixed;right:20px;top:65px;background:#111;color:white;font:bold 28px Arial;padding:10px;z-index:9999";
                document.body.append(badge);
              }, `${label} · RUN ${run}`);
              await page.waitForTimeout(1200);
              assert.equal(await page.locator("#status").getAttribute("data-error"), null);
              const camera = await page.evaluate(() => globalThis.__narvaCaptureMetadata());
              assert(
                !/swiftshader|llvmpipe|software/i.test(camera.webglRenderer),
                camera.webglRenderer,
              );
              const folder = path.join(output, label.toLowerCase());
              await mkdir(folder, { recursive: true });
              const file = path.join(folder, `${row.id}-overview-${run}.png`);
              const png = await page.screenshot({ path: file });
              const record = {
                ...current,
                family: family(row),
                file: path.relative(output, file),
                sourceUrl: base + "/#/narva/" + row.id,
                sourceSnapshot: label === "BEFORE" ? "baseline-5197" : "frozen-wave9-package-5210",
                clientSha,
                adapter,
                camera,
                status: await page.locator("#status").innerText(),
                viewport: { width: 1440, height: 1000 },
                sha256: createHash("sha256").update(png).digest("hex"),
                captured: new Date().toISOString(),
              };
              records.push(record);
              await appendFile(path.join(output, "captures.jsonl"), JSON.stringify(record) + "\n");
              console.log(
                JSON.stringify({
                  completed: records.length,
                  total: 304,
                  ...current,
                  adapter,
                  renderer: camera.webglRenderer,
                }),
              );
            })(),
          ]);
        } catch (error) {
          await writeFile(path.join(output, "last-failure.json"), JSON.stringify({ current, network, error: String(error) }, null, 2));
          throw error;
        } finally {
          await page.close();
        }
      }
  await update("contact-sheets");
  const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  await mkdir(path.join(output, "contact-sheets"), { recursive: true });
  for (const group of families) {
    const members = rows.filter((row) => family(row) === group),
      width = 1440,
      height = 54 + members.length * 274;
    const cells = [];
    cells.push({
      input: Buffer.from(
        `<svg width="${width}" height="54"><rect width="100%" height="100%" fill="#202020"/><text x="16" y="35" fill="white" font-size="24">${escape(group)} — BEFORE 1 | AFTER 1 | BEFORE 2 | AFTER 2</text></svg>`,
      ),
      left: 0,
      top: 0,
    });
    for (const [i, row] of members.entries()) {
      cells.push({
        input: Buffer.from(
          `<svg width="${width}" height="24"><rect width="100%" height="100%" fill="#202020"/><text x="12" y="18" fill="white" font-size="16">${escape(row.id)}</text></svg>`,
        ),
        left: 0,
        top: 54 + i * 274,
      });
      for (const [column, [label, run]] of [
        ["BEFORE", 1],
        ["AFTER", 1],
        ["BEFORE", 2],
        ["AFTER", 2],
      ].entries()) {
        const record = records.find(
          (item) => item.id === row.id && item.label === label && item.run === run,
        );
        assert(record);
        cells.push({
          input: await sharp(path.join(output, record.file))
            .resize(360, 250, { fit: "contain" })
            .png()
            .toBuffer(),
          left: column * 360,
          top: 78 + i * 274,
        });
      }
    }
    await sharp({ create: { width, height, channels: 3, background: "#202020" } })
      .composite(cells)
      .png()
      .toFile(
        path.join(
          output,
          "contact-sheets",
          group.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-") + ".png",
        ),
      );
  }
  assert.equal(records.length, 304);
  await update("complete");
  console.log(JSON.stringify({ state: "complete", captures: 304, contactSheets: 12, output }));
} catch (error) {
  await update("failed");
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
