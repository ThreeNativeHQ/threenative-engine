// The page follows the window's size: after each change its corners lie in the window's corners, sharp and at the new
// size, and no picture of the old size stays. With a page that shares its pictures on the graphics card, each size
// is another set of imported buffers. TN_UI_PICTURES=shared demands that they were shared.
//   node packages/runtime-native/tests/native-engine/player-ui-resize.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-resize.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-ui-resize-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
writeFileSync(entry, `
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
globalThis.tn.onUpdate(() => {});
globalThis.__tnUiGameReceive = (frame) => globalThis.tn.log("SEEN page " + JSON.parse(frame).name);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
// A 40 px square in each corner, over the black frame of the empty scene.
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html><style>
  body { margin: 0; background: transparent }
  i { position: fixed; width: 40px; height: 40px }
</style><body><i style="left:0;top:0;background:#f00"></i><i style="right:0;top:0;background:#0f0"></i>
<i style="left:0;bottom:0;background:#00f"></i><i style="right:0;bottom:0;background:#ff0"></i><script>
  const send = (name) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:intent", name }));
  addEventListener("resize", () => send("size " + innerWidth + "x" + innerHeight));
  setTimeout(() => send("ready"), 500);
</script></body></html>`);
const logFile = resolve(work, "player.log");
const sizes = [[1280, 720], [960, 540], [1600, 900], [1280, 720]];
const script = `
stdbuf -oL "$PLAYER" "$GAME" >> "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "SEEN page ready" "$LOG" 2>/dev/null && break; sleep 0.2; done
WINDOW=$(xdotool search --onlyvisible --name "$TN_PLAYER_TITLE" | tail -1)
xdotool windowmove $WINDOW 0 0
${sizes.map(([width, height], index) => `xdotool windowsize $WINDOW ${width} ${height}; sleep 2; import -window $WINDOW -depth 8 rgb:"$WORK/${index}.rgb"`).join("\n")}
kill $PLAYER_PID
wait $PLAYER_PID
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, WORK: work, SDL_AUDIODRIVER: "dummy",
  TN_PLAYER_TITLE: "tn-ui-resize", TN_PLAYER_WIDTH: "1280", TN_PLAYER_HEIGHT: "720", TN_PLAYER_RESIZABLE: "1",
  TN_PLAYER_FULLSCREEN: "0", TN_XVFB_SCREEN: "1920x1080x24" };
delete env.DISPLAY;
const run = spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "bash", "-c", script], { encoding: "utf8", env, timeout: 90_000, killSignal: "SIGKILL" });
const log = readFileSync(logFile, "utf8");
const why = `${run.stderr}\n${log.slice(-1500)}`;
for (const [index, [width, height]] of sizes.entries()) {
  const pixels = readFileSync(resolve(work, `${index}.rgb`));
  assert.equal(pixels.length, width * height * 3, `the window is not ${width}x${height}: ${why}`);
  const at = (x, y) => [...pixels.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)].map((value) => (value > 200 ? 1 : value < 50 ? 0 : 0.5)).join("");
  const [right, bottom] = [width - 1, height - 1];
  // The outer and inner edge pixel of each square, and the first pixel past it.
  const seen = [at(0, 0), at(39, 39), at(41, 41), at(right, 0), at(right - 39, 39), at(right - 41, 41),
    at(0, bottom), at(39, bottom - 39), at(41, bottom - 41), at(right, bottom), at(right - 39, bottom - 39), at(right - 41, bottom - 41)];
  assert.deepEqual(seen, ["100", "100", "000", "010", "010", "000", "001", "001", "000", "110", "110", "000"],
    `the page does not fill the window at ${width}x${height} (size ${index}): ${why}`);
}
if (process.env.TN_UI_PAGE_ENGINE) assert.ok(log.includes(`TN_UI_PAGE:{"engine":"${process.env.TN_UI_PAGE_ENGINE}"`), `another page than ${process.env.TN_UI_PAGE_ENGINE} ran: ${why}`);
assert.doesNotMatch(log, /-CRITICAL \*\*/u, `GTK or GLib logged a fault: ${why}`);
if (process.env.TN_UI_PICTURES === "shared")
  assert.deepEqual(log.match(/"pictures":"\w+"/gu), ['"pictures":"shared"'], `the page's pictures did not stay on the card: ${why}`);
console.log("PASS the page follows the window's size");
