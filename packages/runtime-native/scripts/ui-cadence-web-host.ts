// The web arm of verify-ui-cadence: the built fixture in a real browser window, which prints the lines the
// desktop player prints, so one screen capture and one analysis judge both.
//   tsx ui-cadence-web-host.ts <project that built dist/>
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { WEBGPU_BROWSER_ARGS } from "../../playtest/src/runner/browser.js";

const project = resolve(process.argv[2] ?? "");
const vite = createRequire(join(project, "package.json")).resolve("vite");
const { preview } = await import(pathToFileURL(vite).href);
const server = await preview({
  root: project,
  preview: {
    host: "127.0.0.1",
    port: 0,
    // Shared memory, as a deployed game has it.
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
});
const { port } = server.httpServer.address();
const browser = await chromium.launch({
  headless: false,
  args: [...WEBGPU_BROWSER_ARGS, "--window-position=0,0", "--window-size=800,600"],
});
const page = await browser.newPage({ viewport: null });
page.on("console", (message) => console.log(message.text()));
page.on("pageerror", (error) => console.log(`page error: ${error.message}`));
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForSelector("#tn-ui *", { timeout: 60_000 });
// The page starts under the browser's own bars, so the capture needs to know where.
const origin = await page.evaluate(async () => {
  const adapter = await navigator.gpu?.requestAdapter();
  return {
    x: screenX + (outerWidth - innerWidth) / 2,
    y: screenY + (outerHeight - innerHeight),
    adapter: adapter ? `${adapter.info.vendor} ${adapter.info.architecture}` : "none",
  };
});
console.log(`[WebGPU] Adapter: ${origin.adapter}`);
console.log(`TN_UI_ORIGIN:${JSON.stringify({ x: Math.round(origin.x), y: Math.round(origin.y) })}`);
console.log('TN_UI_OVERLAY:{"attached":true}');
