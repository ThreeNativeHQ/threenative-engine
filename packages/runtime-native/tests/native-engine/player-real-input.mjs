// A person's keyboard and mouse reach the game on the V8 player's window. The playtest runner injects
// input through the mailbox, which skips the window entirely, so this test sends real X11 events
// (XTEST, by xdotool) to the window under a virtual display and expects the game's canvas listeners
// (where core reads input) to fire: a held key, a tap shorter than a tick, the mouse buttons and
// motion core's right-mouse look reads, and the wheel. With `--ui` the same run has the web HUD
// overlay attached (a player built with TN_ENGINE_PLAYER_UI_OVERLAY), which must not take the focus
// or the events the page has no use for.
//   node packages/runtime-native/tests/native-engine/player-real-input.mjs <tn-native-engine-player-v8> [--ui]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";
import { assertPage } from "./ui-page.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-real-input.mjs <tn-native-engine-player-v8> [--ui]");
const withUi = process.argv.includes("--ui");
const work = await mkdtemp(resolve(native, "build/player-real-input-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { canvas } from ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { Scene, PerspectiveCamera } from "three";
import { InputMap } from ${JSON.stringify(resolve(native, "../core/src/input.ts"))};
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
const log = (line) => globalThis.tn.log("REAL_INPUT " + line);
for (const type of ["keydown", "keyup"]) canvas.addEventListener(type, (e) => log(type + " " + e.code + " " + e.key));
for (const type of ["pointerdown", "pointerup"])
  canvas.addEventListener(type, (e) => log(type + " button=" + e.button + " buttons=" + e.buttons));
canvas.addEventListener("mousemove", (e) => log("mousemove " + Math.round(e.clientX) + "," + Math.round(e.clientY)));
canvas.addEventListener("wheel", (e) => log("wheel " + Math.sign(e.deltaY)));
let ticks = 0, sinceFrame = 0, without = 0, moved = false, told = false;
// Core's own map, and what the game reads from it at each call.
const reader = (name, key) => {
  const input = new InputMap({
    tap: { keys: [key] }, start: { keys: ["KeyM"] }, end: { keys: ["KeyN"] },
    look: { pointerRelative: true, captureOnClick: false },
  }, canvas);
  let sum = 0;
  return (between) => {
    input.tick();
    if (input.justPressed("tap")) log(name + " pressed" + between);
    if (input.justReleased("tap")) log(name + " released" + between);
    sum += input.vector("look").x;
    if (input.justPressed("start")) sum = 0;
    if (input.justPressed("end")) log(name + " moved by " + sum);
  };
};
// One game reads its input at each frame. The other one at each tick, so frames pass between two of its reads.
const readAtFrame = reader("frame", "KeyG"), readAtTick = reader("tick", "KeyH");
globalThis.tn.onUpdate(() => { sinceFrame++; if (++ticks === 30) log("ready"); readAtTick(""); });
// A screen faster than 60 Hz draws frames without a tick. Those get the input too, as a page's frame does.
canvas.addEventListener("mousemove", () => { moved = true; });
globalThis.tn.onFrame(() => {
  if (sinceFrame === 0 && ++without === 10) log("frames without a tick");
  readAtFrame(sinceFrame === 0 ? " between ticks" : "");
  if (sinceFrame === 0 && moved && !told) { told = true; log("input in a frame without a tick"); }
  sinceFrame = 0; moved = false;
  if (!clicking) return;
  for (const until = performance.now() + 10; performance.now() < until;);
  log("frame");
});
// The clicks on the HUD come last, with a script of 10 ms: the page's answer is read before it, in the same frame.
let clicking = false;
canvas.addEventListener("keydown", (e) => { if (e.code === "KeyC") clicking = true; });
globalThis.__tnUiGameReceive = (frame) => { if (JSON.parse(frame).name === "hud") log("hud"); };
`);
await bundleNativeEngine({ entry, outfile, boot: false });
if (withUi) {
  mkdirSync(resolve(work, "ui"));
  writeFileSync(resolve(work, "ui/index.html"), "<!doctype html><body style='margin:0;background:transparent'><button style='position:fixed;left:70%;top:70%;width:20%;height:20%' onclick='send({ type: `tn:intent`, name: `hud` })'>hud</button><script>const send = (frame) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify(frame)); setTimeout(() => send({ type: `tn:hit-regions`, regions: [{ x: 0.7, y: 0.7, width: 0.2, height: 0.2 }] }), 500)</script></body>");
}
const logFile = resolve(work, "player.log");
// xdotool addresses the X server the player's window is on; xvfb.sh exports DISPLAY to this script.
// TN_TEST_WM names a window manager to start first (kwin_x11): focus rules differ from a bare X server's.
const script = `
if [ -n "$TN_TEST_WM" ]; then $TN_TEST_WM > "$LOG.wm" 2>&1 & sleep 3; fi
"$PLAYER" "$GAME" > "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "REAL_INPUT ready" "$LOG" 2>/dev/null && break; sleep 0.2; done
sleep 1
xdotool mousemove 200 150
sleep 0.3
xdotool keydown w; sleep 0.3; xdotool keyup w
xdotool key Down
xdotool key F1
xdotool mousemove 220 160
sleep 0.2
xdotool mousedown 3; sleep 0.2; xdotool mouseup 3
xdotool click 4
xdotool mousemove 200 150
sleep 0.2
xdotool key m
sleep 0.2
for i in $(seq 1 100); do xdotool mousemove $((200 + i)) 150; sleep 0.01; done
sleep 0.2
xdotool key n
for i in $(seq 1 40); do xdotool keydown g; sleep 0.037; xdotool keyup g; sleep 0.041; done
for i in $(seq 1 40); do xdotool key --delay 0 h; sleep 0.061; done
if [ -n "$CLICKS" ]; then
  xdotool key c; xdotool mousemove 1160 650; sleep 0.3
  for i in $(seq 1 20); do xdotool click 1; sleep 0.083; done
  for i in $(seq 1 40); do
    grep -q TN_UI_PAGE_GONE "$LOG" && break
    kill -9 $(pstree -p $PLAYER_PID | grep -oE '(WebKitWebProces|WPEWebProcess)\\([0-9]*\\)' | grep -o '[0-9]*'); sleep 0.3
  done
  sleep 0.3; for i in $(seq 1 5); do xdotool click 1; sleep 0.083; done
fi
sleep 0.5
kill $PLAYER_PID
wait $PLAYER_PID
[ -z "$TN_TEST_WM" ] || kill %1 2>/dev/null
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, CLICKS: withUi ? "1" : "", TN_UI_LATENCY_TRACE: "1" };
delete env.DISPLAY;
delete env.SDL_VIDEODRIVER;
spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], {
  env,
  encoding: "utf8",
  timeout: 120_000,
});
const log = readFileSync(logFile, "utf8");
const seen = log.split("\n").filter((line) => line.includes("REAL_INPUT")).map((line) => line.slice(line.indexOf("REAL_INPUT") + 11));
const context = `${seen.join("\n")}\n--- player output tail ---\n${log.slice(-1500)}`;
for (const want of [
  "keydown KeyW w", "keyup KeyW w", "keydown ArrowDown ArrowDown", "keyup ArrowDown ArrowDown", "keydown F1 F1",
  "pointerdown button=2 buttons=2", "pointerup button=2 buttons=0", "wheel -1",
  "frames without a tick", "input in a frame without a tick", "frame moved by 100", "tick moved by 100",
])
  assert(seen.includes(want), `the game never saw "${want}":\n${context}`);
// Each of the 40 taps is one press and then one release: a tap that a frame between two ticks saw, and a tap that
// came and went before the next tick.
for (const reads of ["frame", "tick"])
  assert.deepEqual(
    seen.filter((line) => new RegExp(`^${reads} (pressed|released)`).test(line)).map((line) => line.split(" ")[1]),
    Array.from({ length: 80 }, (_, i) => (i % 2 ? "released" : "pressed")), `${reads}:\n${context}`);
for (const edge of ["frame pressed between ticks", "frame released between ticks"])
  assert(seen.includes(edge), `no "${edge}":\n${context}`);
assert(seen.some((line) => line.startsWith("mousemove ")), `the game never saw a mousemove:\n${context}`);
if (withUi) {
  assertPage(log);
  // Only a click that the HUD took waits for the page's answer: 20 here, and none for the game's own clicks, keys and
  // moves, or for the 5 clicks after the page died. Those are the game's.
  const gone = log.indexOf("TN_UI_PAGE_GONE");
  assert(gone > 0, `the page did not end:\n${log.slice(-1500)}`);
  assert.equal(log.slice(gone).split("REAL_INPUT pointerup button=0").length - 1, 5, `the clicks on a dead page did not reach the game:\n${log.slice(-1500)}`);
  assert.equal([...log.matchAll(/"event":"click-wait"/gu)].length, 20, `not one wait for each click on the HUD:\n${log.slice(-1500)}`);
  // The game's frames between each of them and the page's answer. The WebKitGTK page often answers later than the wait.
  const clicks = log.slice(log.indexOf("REAL_INPUT frame"));
  const frames = [...clicks.matchAll(/"detail":"pointerup"[^\n]*\n([\s\S]*?)REAL_INPUT hud/gu)].map((match) => match[1].split("REAL_INPUT frame").length - 1);
  assert(frames.length >= 19, `the HUD's clicks did not reach the game: ${frames.join(" ")}`);
  if (/TN_UI_PAGE:\{"engine":"wpe"/u.test(log))
    assert(frames.filter((count) => count === 0).length >= 10, `frames before the game got a click on the HUD: ${frames.join(" ")}`);
}
console.log(`PASS real window keys, mouse and wheel reach the game's listeners${withUi ? " with the HUD overlay attached" : ""}`);
