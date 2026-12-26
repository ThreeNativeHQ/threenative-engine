// A `<select>` opens its list in the page and takes a choice, by mouse and by keyboard: the page is drawn off screen, so
// the browser's own popup has nowhere to open. Then the page's process dies while it holds the keyboard: the game goes on,
// the HUD comes back, and a key is the game's again. A page that dies again and again leaves the screen, by name, and the
// game quits normally.
//   node packages/runtime-native/tests/native-engine/player-ui-select.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-select.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-ui-select-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
writeFileSync(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
let ticks = 0;
globalThis.tn.onUpdate(() => { if (++ticks % 30 === 0) globalThis.tn.log("TICK " + ticks); });
globalThis.canvas.addEventListener("keydown", (event) => globalThis.tn.log("GAME " + event.code));
globalThis.__tnUiGameReceive = (frame) => globalThis.tn.log("SEEN page " + JSON.parse(frame).name);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html><style>
  body { margin: 0; background: transparent }
  select { position: fixed; left: 100px; top: 100px; width: 300px; height: 40px }
  [data-tn-native-select-option] { height: 40px; background: #f0f }
  #menu { position: fixed; left: 900px; top: 500px; width: 100px; height: 100px; background: #0f0 }
</style><body><div id="menu"></div><select><option>low</option><option>medium</option><option>high</option></select><script>
  const send = (name) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:intent", name }));
  document.querySelector("select").addEventListener("change", (event) => send("chose " + event.target.value));
  // A press on the green block takes the keyboard, as an open menu does.
  document.getElementById("menu").addEventListener("pointerdown", () => { document.documentElement.setAttribute("data-tn-keyboard", ""); setTimeout(() => send("menu"), 200); });
  setTimeout(() => {
    window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:hit-regions", regions: [{ x: 0, y: 0, width: 1, height: 1 }] }));
    send("ready");
  }, 500);
</script></body></html>`);
const logFile = resolve(work, "player.log");
// The list starts 2 px under the control: its rows are at y 142, 182 and 222.
const script = `
stdbuf -oL "$PLAYER" "$GAME" >> "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "SEEN page ready" "$LOG" 2>/dev/null && break; sleep 0.2; done
sleep 1
dot() { import -window root -crop $2 -depth 8 rgb:- | od -An -tu1 | sed "s/^/$1/" >> "$LOG"; }
row() { dot $1 1x1+380+238; }
# The page's process, a second after the page is there. WebKit keeps a spare one, so each death ends all of them.
die() { kill -9 $(pstree -p $PLAYER_PID | grep -oE '(WebKitWebProces|WPEWebProcess)\\([0-9]*\\)' | grep -o '[0-9]*'); echo "KILLED" >> "$LOG"; sleep $1; }
row CLOSED; xdotool mousemove 200 120 click 1; sleep 1; row OPEN
xdotool mousemove 200 202 click 1; sleep 1; row CLOSED
xdotool mousemove 200 120 click 1; sleep 1; xdotool key Down; sleep 0.3; xdotool key Return; sleep 1
xdotool mousemove 950 550 click 1; sleep 1; xdotool key j; sleep 0.5; dot BLOCK 1x1+950+550
die 4; dot BLOCK 1x1+950+550; xdotool key k; sleep 0.5
die 3; die 3; die 3; dot GONE 1x1+950+550
echo "QUIT" >> "$LOG"; kill $PLAYER_PID; wait $PLAYER_PID; echo "ENDED $?" >> "$LOG"
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, SDL_AUDIODRIVER: "dummy",
  TN_PLAYER_WIDTH: "1280", TN_PLAYER_HEIGHT: "720", TN_XVFB_SCREEN: "1280x720x24" };
delete env.DISPLAY;
const run = spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "bash", "-c", script], { encoding: "utf8", env, timeout: 90_000, killSignal: "SIGKILL" });
const log = readFileSync(logFile, "utf8");
const why = `${run.stderr}\n${log.slice(-2500)}`;
assert.match(log, /OPEN +25\d +0 +25\d\n/u, `the list is not in the presented frame: ${why}`);
assert.equal(log.match(/CLOSED +0 +0 +0\n/gu)?.length, 2, `the list shows while it is closed: ${why}`);
assert.deepEqual(log.match(/chose \w+/gu), ["chose medium", "chose high"], `the page did not get the choices: ${why}`);
assert.match(log, /SEEN page menu/u, `the page did not take the keyboard: ${why}`);
assert.equal(log.match(/BLOCK +0 +25\d +0\n/gu)?.length, 2, `the HUD did not come back after its page died: ${why}`);
assert.deepEqual(log.match(/GAME Key\w/gu), ["GAME KeyK"], `the keys: the open menu's J is the page's, and K after the page died is the game's: ${why}`);
assert.match(log, /TN_UI_PAGE_GONE/u, `a page that dies again and again is not named: ${why}`);
assert.match(log, /GONE +0 +0 +0\n/u, `a dead HUD stays on the screen: ${why}`);
if (process.env.TN_UI_PAGE_ENGINE) assert.ok(log.includes(`TN_UI_PAGE:{"engine":"${process.env.TN_UI_PAGE_ENGINE}"`), `another page than ${process.env.TN_UI_PAGE_ENGINE} ran: ${log.slice(-1500)}`);
const after = log.slice(log.indexOf("KILLED"), log.indexOf("QUIT"));
assert((after.match(/TICK/gu)?.length ?? 0) >= 4, `the game stood still after its page died: ${why}`);
// 143 when a wrapper takes the signal.
assert.match(log, /ENDED (?:0|143)\n/u, `the game did not quit normally after its page died: ${why}`);
assert.doesNotMatch(log, /-CRITICAL \*\*/u, `GTK or GLib logged a fault: ${why}`);
if (process.env.TN_UI_PICTURES === "shared")
  assert.deepEqual(log.match(/"pictures":"\w+"/gu), ['"pictures":"shared"'], `the page's pictures did not stay on the card: ${why}`);
console.log("PASS a select list opens in the page, and the game outlives its page");
