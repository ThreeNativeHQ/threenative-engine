// node scripts/browser-smoke.mjs <url> [chromium,firefox,webkit]
//
// Opens a built game in each major browser engine and fails unless it starts and plays: the
// starter's HUD appears, the player moves on input, and the page throws nothing. The engine rule
// needs no per-browser list: a browser that hands out a WebGPU adapter must run the game on the
// Wasm engine (a Three.js rescue there is the startup collapse this smoke exists to catch, made
// visible), and a browser without one must end on the Three.js engine, the final attempt. When the
// game fetches a KTX2 texture, the Wasm engine must report its transcode target (BC7, ETC2 or RGBA8).
// Run it under scripts/xvfb.sh.
import { chromium, firefox, webkit } from "@playwright/test";
import { WEBGPU_BROWSER_ARGS } from "../packages/playtest/dist/runner/index.js";

const [url, list = "chromium,firefox,webkit"] = process.argv.slice(2);
if (!url) throw new Error("usage: node scripts/browser-smoke.mjs <url> [chromium,firefox,webkit]");
const launchers = { chromium, firefox, webkit };
const position = () => Number(document.body.innerText.match(/POSITION\n(-?\d+)/)?.[1]);

let failed = false;
for (const name of list.split(",")) {
  const launcher = launchers[name];
  if (!launcher) throw new Error(`unknown browser ${name}; use chromium, firefox or webkit`);
  const record = { browser: name, errors: [], ktx2: 0, lines: [], problems: [] };
  let browser;
  try {
    browser = await launcher.launch({
      headless: false,
      args: name === "chromium" ? WEBGPU_BROWSER_ARGS : [],
    });
    record.browser = `${name} ${browser.version()}`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on("pageerror", (error) => record.errors.push(error.message));
    page.on("response", (response) => {
      if (/\.ktx2(?:[?#]|$)/u.test(response.url())) record.ktx2++;
    });
    page.on("console", (message) => {
      if (/^TN_(ENGINE_FALLBACK|TEXTURE_TRANSCODE_TARGET|NO_RENDERER|WASM_)/u.test(message.text()))
        record.lines.push(message.text().slice(0, 300));
    });
    await page.goto(url);
    // A Wasm start that fails reloads once into Three.js; the bounded boot is 45 s, so allow both.
    const started = await page
      .waitForFunction(() => document.body.innerText.includes("POSITION"), undefined, {
        timeout: 120_000,
      })
      .then(
        () => true,
        () => false,
      );
    record.adapter = await page.evaluate(async () =>
      Boolean(await navigator.gpu?.requestAdapter?.().catch(() => null)),
    );
    // The renderer stamps its real backend on the page canvas, from a worker game too.
    record.backend = await page.evaluate(
      () => document.querySelector("canvas[data-engine]")?.getAttribute("data-engine") ?? "none",
    );
    record.engine = record.backend.startsWith("threenative")
      ? "wasm"
      : record.backend.startsWith("three.js")
        ? "threejs"
        : "none";
    if (!started)
      record.problems.push(
        `the HUD never appeared: ${(await page.locator("body").innerText()).slice(0, 300)}`,
      );
    else {
      const before = await page.evaluate(position);
      await page.keyboard.down("ArrowRight");
      const moved = await page
        .waitForFunction(
          (from) =>
            Math.abs(Number(document.body.innerText.match(/POSITION\n(-?\d+)/)?.[1]) - from) >= 1,
          before,
          { timeout: 30_000 },
        )
        .then(
          () => true,
          () => false,
        );
      await page.keyboard.up("ArrowRight");
      if (!moved) record.problems.push("the player did not move on ArrowRight");
    }
    const want = record.adapter ? "wasm" : "threejs";
    if (record.engine !== want)
      record.problems.push(
        `ended on the ${record.engine} engine; a browser ${record.adapter ? "with" : "without"} a WebGPU adapter must end on ${want}`,
      );
    if (
      record.engine === "wasm" &&
      record.ktx2 > 0 &&
      !record.lines.some((line) => line.startsWith("TN_TEXTURE_TRANSCODE_TARGET"))
    )
      record.problems.push(
        `the Wasm engine fetched ${record.ktx2} KTX2 file(s) but reported no TN_TEXTURE_TRANSCODE_TARGET`,
      );
    if (record.errors.length > 0)
      record.problems.push(`${record.errors.length} uncaught page error(s)`);
  } catch (error) {
    record.problems.push(String(error));
  } finally {
    await browser?.close();
  }
  failed ||= record.problems.length > 0;
  console.log(`${record.problems.length === 0 ? "PASS" : "FAIL"} ${JSON.stringify(record)}`);
}
process.exitCode = failed ? 1 : 0;
