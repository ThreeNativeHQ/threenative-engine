// A game's web HUD is drawn and takes input on the V8 player's window (PRD-554), proven by the frame a
// player sees: the presented frame read back through the playtest runner, the page composited over it.
// The page paints a green block and publishes a button's hit region. The first shot must hold the
// block, a pointer press on the button must reach the page (it turns the block blue and posts an
// intent the game logs), and the second shot must hold the blue block. A player built without the
// overlay (TN_ENGINE_PLAYER_UI_OVERLAY off) logs TN_UI_LOAD_FAILED and its frame stays black: red.
// TN_UI_PICTURES=shared with TN_UI_WPE=1, on a machine with a graphics card, also demands that the page's pictures
// stayed on the card: no picture may go through memory.
// Runs on the runner's own Xvfb (COMPOSITE and SHAPE), like the render goldens:
//   node packages/runtime-native/tests/native-engine/player-ui-overlay.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repo = resolve(native, "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-overlay.mjs <tn-native-engine-player-v8>");
// A KDE system has no WebKitGTK, and a program that links it does not start there.
const linked = spawnSync("readelf", ["-d", executable], { encoding: "utf8" }).stdout.match(/NEEDED.*(?:webkit|javascriptcore|soup).*/g);
assert.equal(linked, null, `the player does not start without ${linked}`);
const { PNG } = createRequire(resolve(repo, "packages/assets/package.json"))("pngjs");
const work = await mkdtemp(resolve(native, "build/player-ui-overlay-"));
process.once("exit", (code) => {
  if (code === 0 && !process.env.TN_UI_SNAPSHOT_TRACE) rmSync(work, { recursive: true, force: true });
  else console.error(`UI diagnostic artifacts retained: ${work}`);
});

// A gradient strip along the bottom keeps the capture clear of the runner's blank-frame check.
// The block: x 10..30 %, y 10..30 % of the window. The button: x 40..60 %, y 70..90 %.
const BLOCK = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
const BUTTON = { x: 0.4, y: 0.7, width: 0.2, height: 0.2 };
// Taken away by the press: the overlay keeps what the page did not repaint, so a removal must reach it too.
const REMOVED = { x: 0.4, y: 0.1, width: 0.2, height: 0.2 };
// A lit layer behind a plate's text, as a menu button's glow: a composited ::before at z-index -1 is drawn over the
// plate's background, not behind it (WebKit's graphics path once dropped it under).
const GLOW = { x: 0.7, y: 0.4, width: 0.2, height: 0.2 };
// Lights up under the mouse, by a rule inside `@media (hover:hover)`: there Tailwind puts each `hover:` class. A page
// that names no mouse drops them all, while a plain `:hover` rule still works.
const HOVER = { x: 0.1, y: 0.4, width: 0.2, height: 0.2 };
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
globalThis.tn.onUpdate(() => {});
globalThis.__tnUiGameReceive = (frame) => globalThis.tn.log("UI_RECEIVED " + frame);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
const percent = (rect) => `left:${rect.x * 100}%;top:${rect.y * 100}%;width:${rect.width * 100}%;height:${rect.height * 100}%`;
await writeFile(resolve(work, "ui/index.html"), `<!doctype html><html><body style="margin:0;background:transparent">
<div id="block" style="position:fixed;${percent(BLOCK)};background:#00ff00"></div>
<div style="position:fixed;left:0;top:92%;width:100%;height:8%;background:linear-gradient(90deg,#ff0000,#ffff00,#0000ff)"></div>
<div id="removed" style="position:fixed;${percent(REMOVED)};background:#ffffff"></div>
<style>#glow::before{content:"";position:absolute;inset:-24px;z-index:-1;border:24px solid transparent;
  border-image:linear-gradient(#ff8800,#ff8800) 24 fill;will-change:opacity}</style>
<div id="glow" style="position:fixed;${percent(GLOW)};isolation:isolate;background:#223344"></div>
<style>#hover{background:#00ffff}@media (hover:hover){#hover:hover{background:#ff0000}}</style>
<div id="hover" style="position:fixed;${percent(HOVER)}"></div>
<button id="plain" style="visibility:hidden">unstyled</button>
<button id="button" style="position:fixed;${percent(BUTTON)};border:0;background:#ff00ff"></button>
<script>
  const send = (frame) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify(frame));
  document.getElementById("button").addEventListener("click", () => {
    document.getElementById("block").style.background = "#0000ff";
    document.getElementById("removed").remove();
    send({ type: "tn:intent", name: "hud-click" });
  });
  document.getElementById("button").addEventListener("dblclick", () => send({ type: "tn:intent", name: "hud-double" }));
  const media = ["(hover: hover)", "(any-hover: hover)", "(pointer: fine)", "(any-pointer: fine)", "(any-pointer: coarse)"];
  const facts = [matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", getComputedStyle(document.getElementById("plain")).fontSize, navigator.language];
  const touch = "ontouchstart" in window || "ontouchstart" in document.documentElement;
  setTimeout(() => {
    send({ type: "tn:hit-regions", regions: ${JSON.stringify([BUTTON, HOVER])} });
    send({ type: "tn:intent", name: "media " + media.map((query) => Number(matchMedia(query).matches)).join("") + (touch ? " touch" : "") });
    send({ type: "tn:intent", name: "desktop " + facts.join(" ") });
  }, 200);
</script></body></html>`);

const scenario = resolve(work, "ui.playtest.json");
const centre = (rect, buttons = 1) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, buttons });
await writeFile(scenario, JSON.stringify({
  schemaVersion: 1, name: "player-ui-overlay", target: "desktop", warmupFrames: 8,
  steps: [
    { label: "hud-drawn", waitTicks: 180, release: true, screenshot: "before" },
    { label: "hover", pointerPosition: centre(HOVER, 0), waitTicks: 180, screenshot: "hovered" },
    { label: "press", pointerPosition: centre(BUTTON), release: true, waitTicks: 30 },
    { label: "hud-clicked", waitTicks: 180, release: true, screenshot: "after" },
    ...[0, 1].map((n) => ({ label: `double-${n}`, pointerPosition: centre(BUTTON), release: true, waitTicks: 3 })),
    { label: "double-clicked", waitTicks: 60, release: true },
  ],
}));
const artifacts = resolve(work, "artifacts");
// A desktop of the test's own: dark, with a 15 point font (20 pixels), in Portuguese.
mkdirSync(resolve(work, "config/gtk-3.0"), { recursive: true });
writeFileSync(resolve(work, "config/gtk-3.0/settings.ini"), "[Settings]\ngtk-application-prefer-dark-theme=1\ngtk-font-name=Sans 15\n");
const desktop = { XDG_CONFIG_HOME: resolve(work, "config"), LC_ALL: "pt_BR.UTF-8", LANGUAGE: "", GTK_THEME: "" };
// WebKit's own word on its sandbox: while the page lives, its process has bwrap among its parents.
const processes = resolve(work, "processes.txt");
const watch = spawn("sh", ["-c", `while sleep 0.3; do echo; ps -eo pid=,ppid=,comm=; done > "${processes}"`], { detached: true, stdio: "ignore" });
const run = spawnSync(process.execPath, [resolve(repo, "packages/playtest/dist/runner/cli.js"), scenario,
  "--target", "desktop", "--executable", resolve(executable), "--host-arg", outfile, "--artifacts", artifacts],
{ encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, ...desktop, SDL_AUDIO_DRIVER: "dummy", TN_PLAYER_METRICS: "1" } });
process.kill(-watch.pid);
writeFileSync(resolve(work, "runner.stdout.json"), run.stdout);
writeFileSync(resolve(work, "runner.stderr.log"), run.stderr);
let report = {};
try { report = JSON.parse(run.stdout); } catch { /* reported below */ }
const logged = (report.observations?.console ?? []).map((entry) => entry.text).join("\n");
const why = `runner exit ${run.status}; diagnostics ${JSON.stringify(report.diagnostics ?? run.stderr.slice(-800))}\n${logged.slice(-1200)}`;
assert.doesNotMatch(logged, /TN_UI_LOAD_FAILED/u, `the overlay could not attach: ${why}`);
assert.match(logged, /TN_UI_OVERLAY:\{"attached":true\}/u, `the overlay never reported attached: ${why}`);

assert.equal([...logged.matchAll(/^TN_UI_PAGE:\{"engine":"(?:wpe|webkitgtk)"/gmu)].length, 1, `the player does not say which page it runs: ${why}`);
assert.doesNotMatch(logged, /-CRITICAL \*\*/u, `GTK or GLib logged a fault: ${why}`);
// The player says once that the slower page runs, unless the user asked for it.
const slow = logged.includes('TN_UI_PAGE:{"engine":"webkitgtk"') && process.env.TN_UI_WPE !== "0" ? 1 : 0;
assert.equal([...logged.matchAll(/^Warning: TN_UI_PAGE_SLOW: the HUD runs on the slower WebKitGTK page: \S/gmu)].length, slow, `the warning of the slower page: ${why}`);
if (process.env.TN_UI_PAGE_ENGINE) assert.ok(logged.includes(`TN_UI_PAGE:{"engine":"${process.env.TN_UI_PAGE_ENGINE}"`), `another page than ${process.env.TN_UI_PAGE_ENGINE} ran: ${why}`);
const said = /TN_UI_PAGE:\{"engine":"wpe","sandbox":(true|false)\}/u.exec(logged)?.[1];
if (said) {
  const pages = readFileSync(processes, "utf8").split("\n\n").flatMap((sample) => {
    const known = new Map(sample.trim().split("\n").map((line) => line.trim().split(/\s+/u)).map(([pid, parent, name]) => [pid, { parent, name }]));
    return [...known].filter(([, { name }]) => name?.startsWith("WPEWebProcess")).map(([pid]) => {
      const parents = [];
      for (let at = known.get(pid)?.parent; known.has(at); at = known.get(at).parent) parents.push(at === String(process.pid) ? "this test" : known.get(at).name);
      return parents;
    });
  }).filter((parents) => parents.includes("this test"));
  assert(pages.length > 0, `the page's process was not seen: ${why}`);
  assert(pages.every((parents) => parents.includes("bwrap") === (said === "true")), `the player says "sandbox":${said}, and the page's process runs under ${pages[0]}`);
}
if (process.env.TN_UI_PICTURES === "shared") {
  const pictures = [...logged.matchAll(/TN_UI_WPE:\{"pictures":"(\w+)"[^\n]*/gu)].map((line) => line[0]);
  assert(pictures.length === 1 && pictures[0].includes('"shared"'), `the page's pictures did not stay on the card: ${JSON.stringify(pictures)} ${why}`);
  console.log(pictures[0]);
}

// The share of a rectangle's pixels within 40 of `colour` on every channel.
const share = (png, rect, colour) => {
  let hits = 0;
  let total = 0;
  for (let y = Math.floor((rect.y + 0.02) * png.height); y < (rect.y + rect.height - 0.02) * png.height; y++) {
    for (let x = Math.floor((rect.x + 0.02) * png.width); x < (rect.x + rect.width - 0.02) * png.width; x++) {
      const at = (y * png.width + x) * 4;
      total++;
      if (colour.every((value, channel) => Math.abs(png.data[at + channel] - value) <= 40)) hits++;
    }
  }
  return hits / total;
};
const shot = (name) => {
  const file = join(artifacts, `${name}.png`);
  assert(existsSync(file), `no ${name} frame was captured (${existsSync(artifacts) ? readdirSync(artifacts) : "no artifacts"}): ${why}`);
  return PNG.sync.read(readFileSync(file));
};
const before = shot("before");
const hovered = shot("hovered");
const after = shot("after");
assert(share(before, BLOCK, [0, 255, 0]) > 0.95, `the HUD block is not in the presented frame (green share ${share(before, BLOCK, [0, 255, 0])})`);
assert(share(before, BUTTON, [255, 0, 255]) > 0.95, "the HUD button is not in the presented frame");
assert(share(before, { x: 0.7, y: 0.1, width: 0.2, height: 0.2 }, [0, 0, 0]) > 0.95, "the frame outside the HUD is not the game's");
assert(share(before, REMOVED, [255, 255, 255]) > 0.95, "the element to remove is not in the presented frame");
assert(share(before, GLOW, [255, 136, 0]) > 0.95, `a composited ::before is behind its parent (share ${share(before, GLOW, [255, 136, 0])})`);
assert.match(logged, /UI_RECEIVED [^\n]*"name":"media 11110"/u, `the page does not know the player's mouse: ${/media [^"]+/u.exec(logged)?.[0]} ${why}`);
const facts = /"name":"desktop ([^"]+)"/u.exec(logged)?.[1] ?? "";
assert.match(facts, /^dark 20px /u, `the page does not follow the desktop's dark mode and font: ${facts} ${why}`);
// WebKitGTK reads the language from the C library, which needs that locale installed.
if (logged.includes('TN_UI_PAGE:{"engine":"wpe"')) assert.match(facts, / pt-BR$/u, `the page has another language than the desktop: ${facts}`);
assert(share(before, HOVER, [0, 255, 255]) > 0.95, "the element to hover is not in the presented frame");
assert(share(hovered, HOVER, [255, 0, 0]) > 0.95, `a hover: class does nothing under the mouse (red share ${share(hovered, HOVER, [255, 0, 0])})`);
assert(share(after, HOVER, [0, 255, 255]) > 0.95, "a hover: class stays after the mouse left");
assert.match(logged, /UI_RECEIVED [^\n]*"name":"hud-click"/u, `the press never reached the page's button: ${why}`);
assert.match(logged, /UI_RECEIVED [^\n]*"name":"hud-double"/u, `two quick presses are no double click: ${why}`);
assert(share(after, BLOCK, [0, 0, 255]) > 0.95, `the page's reaction to the press is not in the presented frame (blue share ${share(after, BLOCK, [0, 0, 255])})`);
assert(share(after, REMOVED, [0, 0, 0]) > 0.95, "an element that the page removed is still in the presented frame");
// The page is still but for the mouse: one picture loads it, one lights the hovered element, one takes that light away,
// and the press makes the next. WPE WebKit may show the loading page in two pictures.
assert.match(logged, /TN_UI_PICTURE:\{"uiPicture":[45]\}/u, `a measured run does not name the picture that the press made: ${why}`);
console.log("PASS the web HUD is drawn over the V8 player's frame and takes a press");
