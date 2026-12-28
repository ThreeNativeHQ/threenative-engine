// A player who switches to another window and back keeps mouse look. The game holds pointer capture, the
// focus leaves for the root window with the cursor outside the game window, and comes back. Relative
// motion (XTEST, by xdotool, under a virtual display) must reach the game's listeners before and after,
// and the game must be told of the loss as a browser tells a page: the capture is released. With `--ui`
// the web HUD covers the window: captured motion is the game's, as under a page's pointer lock.
// Escape under the capture releases it and reaches the game only as that loss; the next Escape is a key.
//   node packages/runtime-native/tests/native-engine/player-focus-input.mjs <tn-native-engine-player-v8> [--ui]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-focus-input.mjs <tn-native-engine-player-v8> [--ui]");
const withUi = process.argv.includes("--ui");
const work = await mkdtemp(resolve(native, "build/player-focus-input-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { canvas } from ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
const log = (line) => globalThis.tn.log("FOCUS_INPUT " + line);
let phase = "start";
canvas.addEventListener("pointerlockchange", () => log("lockchange"));
canvas.addEventListener("mousemove", (e) => log("move " + e.movementX));
canvas.addEventListener("keydown", (e) => {
  log("key " + e.code);
  // A click after the return would capture again. A key does it here.
  if (e.code === "KeyL") canvas.requestPointerLock();
});
let ticks = 0;
globalThis.tn.onUpdate(() => { if (++ticks === 30) { canvas.requestPointerLock(); log("ready"); } });
`);
await bundleNativeEngine({ entry, outfile, boot: false });
if (withUi) {
  // One hit region over the whole window, as a full-screen HUD layer publishes it.
  mkdirSync(resolve(work, "ui"));
  writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><body style="margin:0;background:transparent"><script>
window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:hit-regions", regions: [{ x: 0, y: 0, width: 1, height: 1 }] }));
</script></body>`);
}
const logFile = resolve(work, "player.log");
const script = `
if [ -n "$TN_TEST_WM" ]; then $TN_TEST_WM > "$LOG.wm" 2>&1 & sleep 3; fi
: > "$LOG"  # appended to: the script writes its phase marks into the same file
"$PLAYER" "$GAME" --width 640 --height 360 >> "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "FOCUS_INPUT ready" "$LOG" 2>/dev/null && break; sleep 0.2; done
sleep 1
WINDOW=$(xdotool search --pid $PLAYER_PID | tail -1)
ROOT=$(xwininfo -root | sed -n 's/.*Window id: \\(0x[0-9a-f]*\\).*/\\1/p')
xdotool windowfocus --sync $WINDOW; xdotool mousemove 320 180; sleep 0.3
xdotool key a; xdotool mousemove_relative 11 0; sleep 0.5
echo "PHASE away" >> "$LOG"
xdotool windowfocus $ROOT; sleep 0.3; xdotool mousemove 1200 700; sleep 0.3
echo "PHASE back" >> "$LOG"
xdotool windowfocus $WINDOW; sleep 0.5
xdotool key l; sleep 0.3
echo "PHASE moved" >> "$LOG"
for i in 1 2 3 4 5; do xdotool mousemove_relative 17 0; sleep 0.1; done
sleep 0.5
echo "PHASE escape" >> "$LOG"
xdotool key Escape; sleep 0.5
echo "PHASE free" >> "$LOG"
xdotool key Escape; sleep 0.5
kill $PLAYER_PID
wait $PLAYER_PID
[ -z "$TN_TEST_WM" ] || kill %1 2>/dev/null
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile };
delete env.DISPLAY;
delete env.SDL_VIDEODRIVER;
spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], { env, encoding: "utf8", timeout: 120_000 });
const log = readFileSync(logFile, "utf8");
const seen = log.split("\n").filter((line) => /FOCUS_INPUT|PHASE/.test(line)).map((line) => line.replace(/^.*FOCUS_INPUT /, ""));
const context = `${seen.join("\n")}\n--- player output tail ---\n${log.slice(-1500)}`;
if (process.env.TN_TEST_SHOW) console.log(context);
const away = seen.indexOf("PHASE away");
const back = seen.indexOf("PHASE back");
const moved = seen.indexOf("PHASE moved");
assert(seen.slice(0, away).includes("move 11"), `no relative motion before the switch:\n${context}`);
assert(seen.slice(away, back).includes("lockchange"), `the game was not told that the capture ended:\n${context}`);
assert(seen.slice(moved).filter((line) => line === "move 17").length >= 3, `mouse look is dead after the switch:\n${context}`);
const escaped = seen.indexOf("PHASE escape");
const free = seen.indexOf("PHASE free");
assert(seen.slice(escaped, free).includes("lockchange"), `Escape did not release the capture:\n${context}`);
assert(!seen.slice(escaped, free).includes("key Escape"), `Escape under the capture also came as a key:\n${context}`);
assert(seen.slice(free).includes("key Escape"), `Escape without a capture did not reach the game:\n${context}`);
console.log("PASS mouse look works after the player switches away and back, and Escape gives the mouse back");
