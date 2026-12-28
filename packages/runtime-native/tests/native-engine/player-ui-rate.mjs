// The page reaches the screen at 60 pictures a second or more at 1920x1080, in step with the game:
// a menu under a moving mouse, a HUD with a marker that moves each frame, and a full-screen CSS animation.
// And `vsync`: on a 60 Hz display a game with 8 ms of script keeps 60 frames a second under the HUD, and the page's
// picture goes to its present at once. It once lost 8 frames a second to extra presents, and the picture waited there
// for the next refresh.
// It needs gamescope (a hidden 240 Hz display on the real graphics card) and xdotool.
//   node packages/runtime-native/tests/native-engine/player-ui-rate.mjs <tn-native-engine-player-v8> [menu|hud|anim|vsync ...]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";
import { assertPage } from "./ui-page.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const [executable, ...only] = process.argv.slice(2);
assert(executable, "Usage: player-ui-rate.mjs <tn-native-engine-player-v8> [menu|hud|anim|vsync ...]");
const LIMIT = 60;

const page = (style, body, script = "") => `<!doctype html><html><style>
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; font: 24px sans-serif; color: #eee }
  ${style}
</style><body>${body}<script>
  const send = (frame) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify(frame));
  ${script}
  setTimeout(() => {
    send({ type: "tn:hit-regions", regions: [{ x: 0, y: 0, width: 1, height: 1 }] });
    send({ type: "tn:intent", name: "ready" });
  }, 500);
</script></body></html>`;

const vignette = `<div style="position:fixed;inset:0;background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.6))"></div>`;
const CASES = {
  // Buttons with a transition, the mouse going over them without a stop.
  menu: page(`
    .back { position: fixed; inset: 0; background: linear-gradient(120deg, rgba(40,30,20,.85), rgba(20,40,60,.6)) }
    button { position: fixed; left: 120px; width: 420px; height: 70px; border: 0; background: #840; color: #fff; font: 28px sans-serif;
             transition: background .25s, transform .25s }
    button:hover { background: #fb0; transform: translateX(30px) }
  `, `<div class="back"></div>${vignette}${[0, 1, 2, 3, 4, 5].map((i) => `<button style="top:${240 + i * 90}px">Button ${i}</button>`).join("")}`),
  // What a game's HUD does in play: a still frame of panels, and a marker the script moves each frame.
  hud: page(`
    .panel { position: fixed; padding: 16px 24px; background: rgba(0,0,0,.45); border: 1px solid #777; text-shadow: 0 1px 3px #000 }
    #marker { position: absolute; width: 48px; height: 48px; border: 4px solid #fc3; border-radius: 50%; box-shadow: 0 0 12px #000 }
  `, `${vignette}<div class="panel" style="left:30px;bottom:30px">Health 100</div><div class="panel" style="right:30px;bottom:30px">8 / 72</div>
    <div class="panel" style="left:30px;top:30px">Take the village</div><div id="marker"></div>`, `
    const marker = document.getElementById("marker");
    const step = (now) => {
      marker.style.left = (900 + Math.sin(now / 700) * 700) + "px";
      marker.style.top = (500 + Math.cos(now / 900) * 300) + "px";
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);`),
  // The worst case: every pixel of the page changes each frame.
  anim: page(`
    .back { position: fixed; inset: -50%; background: repeating-linear-gradient(45deg, #654 0 60px, #346 60px 120px); animation: slide 2s linear infinite }
    @keyframes slide { to { transform: translate(170px, 0) } }
    .panel { position: fixed; left: 30px; top: 30px; padding: 16px 24px; background: rgba(0,0,0,.5) }
  `, `<div class="back"></div>${vignette}<div class="panel">Loading</div>`),
};

CASES.vsync = CASES.hud;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const work = await mkdtemp(resolve(native, "build/player-ui-rate-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
writeFileSync(entry, `
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
let frames = 0, since = performance.now();
let scriptMs = 0;
globalThis.tn.onUpdate(() => {});  // the player asks for one
globalThis.tn.onFrame(() => {
  if (scriptMs) globalThis.tn.pipelineCounts();  // reaches the renderer, as a game that draws a target does
  for (const until = performance.now() + scriptMs; performance.now() < until;);
  frames++;
  const now = performance.now();
  if (now - since < 1000) return;
  globalThis.tn.log("GAME_FPS " + Math.round(frames * 1000 / (now - since)));
  frames = 0; since = now;
});
globalThis.__tnUiGameReceive = (frame) => {
  const { name } = JSON.parse(frame);
  if (name === "script") scriptMs = 8;
  globalThis.tn.log("SEEN page " + name);
};
`);
await bundleNativeEngine({ entry, outfile, boot: false });

const results = {};
for (const [name, html] of Object.entries(CASES)) {
  if (only.length && !only.includes(name)) continue;
  mkdirSync(resolve(work, "ui"), { recursive: true });
  const vsync = name === "vsync";
  writeFileSync(resolve(work, "ui/index.html"), vsync ? html.replace("setTimeout(() => {", `setTimeout(() => {
    send({ type: "tn:intent", name: "script" });`) : html);
  const env = { ...process.env, SDL_VIDEODRIVER: "x11", SDL_AUDIODRIVER: "dummy", TN_PLAYER_METRICS: "1",
    TN_PLAYER_WIDTH: "1920", TN_PLAYER_HEIGHT: "1080" };
  delete env.WAYLAND_DISPLAY;
  const run = spawn("gamescope", ["--backend", "headless", "-W", "1920", "-H", "1080", "-w", "1920", "-h", "1080", "-r", vsync ? "60" : "240", "--",
    "stdbuf", "-oL", resolve(executable), outfile], { env, detached: true });
  let text = "";
  const log = [];
  let display;
  let measuring = false;
  const read = (data) => {
    text += data;
    const parts = text.split("\n");
    text = parts.pop();
    for (const line of parts) {
      display ??= /Xwayland on (:\d+)/u.exec(line)?.[1];
      log.push([measuring, line]);
    }
  };
  run.stdout.on("data", read);
  run.stderr.on("data", read);
  const kill = () => { try { process.kill(-run.pid, "SIGKILL"); } catch {} };
  process.once("exit", kill);
  try {
    for (let i = 0; i < 300 && !log.some(([, line]) => line.includes("SEEN page ready")); i++) await wait(100);
    assert(log.some(([, line]) => line.includes("SEEN page ready")), `${name}: the page did not come up\n${log.map(([, l]) => l).slice(-20).join("\n")}`);
    const x = (...args) => execFileSync("xdotool", args.map(String), { env: { ...process.env, DISPLAY: display } });
    await wait(2000);
    measuring = true;
    const started = Date.now();
    let step = 0;
    while (Date.now() - started < 8000) {
      // Down the column of buttons and back, one move each 40 ms.
      if (name === "menu") { const at = step++ % 60; x("mousemove", 300, 260 + (at < 30 ? at : 59 - at) * 18); }
      await wait(40);
    }
    measuring = false;
  } finally {
    kill();
  }
  assertPage(log.map(([, line]) => line).join("\n"));
  const lines = log.filter(([during]) => during).map(([, line]) => line);
  const reports = lines.flatMap((line) => /TN_UI_SNAPSHOT:(\{.*\})/u.exec(line)?.[1] ?? []).map((json) => JSON.parse(json));
  assert(reports.length >= 6, `${name}: the overlay reported ${reports.length} times`);
  const first = reports[0];
  const last = reports.at(-1);
  const seconds = reports.length - 1;
  const median = (values) => values.filter(Number.isFinite).sort((a, b) => a - b)[values.length >> 1];
  results[name] = {
    // Distinct pictures the game took; an old player reports only the published ones.
    pictures: Math.round((last.taken === undefined ? last.counter - first.counter : last.taken - first.taken) / seconds),
    published: Math.round((last.counter - first.counter) / seconds),
    gameFps: median(lines.flatMap((line) => /GAME_FPS (\d+)/u.exec(line)?.[1] ?? []).map(Number)),
    ageMs: median(reports.map((report) => report.ageMs)),
    drawMs: median(reports.map((report) => report.drawMs)),
    copyMs: median(reports.map((report) => report.copyMs)),
    capture: last.capture,
    presentMs: median(lines.flatMap((line) => /TN_PLAYER_FRAME:.*"uiPresentMs":([\d.]+)/u.exec(line)?.[1] ?? []).map(Number)),
  };
  console.log(name, JSON.stringify(results[name]));
}
for (const [name, result] of Object.entries(results)) {
  if (name === "vsync") {
    assert(result.gameFps >= 58, `vsync: the game ran at ${result.gameFps} frames a second on a 60 Hz display`);
    assert(result.presentMs < 4, `vsync: the page's picture waited ${result.presentMs} ms for its present`);
    continue;
  }
  assert(result.pictures >= LIMIT, `${name}: ${result.pictures} pictures a second, the limit is ${LIMIT} (${JSON.stringify(results)})`);
}
console.log(`PASS ${JSON.stringify(results)}`);
