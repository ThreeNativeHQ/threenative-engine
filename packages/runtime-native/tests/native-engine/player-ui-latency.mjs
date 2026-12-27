// A still page costs the player nothing, and a hover on it shows at once, however much the page costs to paint.
// The same while the game's script holds the game thread, as a load behind a menu does: each hover is answered in
// the middle of a 1.5 s turn, and a press and release that arrive together in one are a click on the page. A screen that
// opened during the turn has its buttons at once: the press is tested against the places the page published last.
// The page is a full-screen menu: blurred and blended layers under one button. The overlay once repainted all
// of it for every capture (130 to 280 ms each at 1920x1080), so the page held a core and a hover came seconds late.
//   node packages/runtime-native/tests/native-engine/player-ui-latency.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-latency.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-ui-latency-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
writeFileSync(entry, `
import { Scene, PerspectiveCamera } from "three";
import { assertPage } from "./ui-page.mjs";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
let busy = false;
globalThis.__tnUiGameReceive = (frame) => {
  const { name } = JSON.parse(frame);
  globalThis.tn.log("SEEN page " + name);
  if (name === "load") busy = true;
};
globalThis.tn.onUpdate(() => {
  if (!busy) return;
  const until = performance.now() + 1500;
  let sum = 0;
  while (performance.now() < until) for (let i = 0; i < 1000; i++) sum += Math.sqrt(i);
  globalThis.tn.log("TURN " + (sum > 0));
});
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html><style>
  body { margin: 0; background: transparent }
  .layer { position: fixed; inset: -5%; background: repeating-conic-gradient(#654 0 10deg, #346 0 20deg); filter: blur(22px) }
  .blend { mix-blend-mode: screen; opacity: .5 }
  button { position: fixed; left: 100px; top: 400px; width: 300px; height: 60px; border: 0; background: #840 }
  button:hover { background: #fb0 }
</style><body><div class="layer"></div><div class="layer blend"></div><div class="layer blend"></div><button>Play</button><script>
  const send = (frame) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify(frame));
  const button = document.querySelector("button");
  button.addEventListener("click", () => send({ type: "tn:intent", name: "click" }));
  // Two screens with one small button each, and only the shown one is published: "n" starts them, each click changes them.
  const screens = [[100, 400], [900, 800]];
  let shown = -1;
  const next = () => {
    shown = (shown + 1) % 2;
    const [left, top] = screens[shown];
    button.style.left = left + "px";
    button.style.top = top + "px";
    send({ type: "tn:hit-regions", regions: [{ x: left / 1920, y: top / 1080, width: 300 / 1920, height: 60 / 1080 }] });
  };
  button.addEventListener("click", () => { if (shown >= 0) next(); });
  addEventListener("keydown", (event) => event.key === "n" ? next() : send({ type: "tn:intent", name: "load" }));
  document.documentElement.setAttribute("data-tn-keyboard", "");
  setTimeout(() => {
    send({ type: "tn:hit-regions", regions: [{ x: 0, y: 0, width: 1, height: 1 }] });
    send({ type: "tn:intent", name: "ready" });
  }, 500);
</script></body></html>`);
const logFile = resolve(work, "player.log");
// CPU ticks of the page's process over 4 s of a still page, then the mouse goes on and off the button.
const script = `
stdbuf -oL "$PLAYER" "$GAME" >> "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "SEEN page ready" "$LOG" 2>/dev/null && break; sleep 0.2; done
xdotool mousemove 1500 900
sleep 4
WEB=$(pstree -p $PLAYER_PID | grep -oE '(WebKitWebProces|WPEWebProcess)\\([0-9]*\\)' | grep -o '[0-9]*' | head -1)
ticks() { awk '{ print $14 + $15 }' /proc/$WEB/stat; }
A=$(ticks); sleep 4; B=$(ticks)
echo "STILL_TICKS $((B - A))" >> "$LOG"
for i in 1 2 3 4 5 6; do
  echo "MOVE" >> "$LOG"; xdotool mousemove 200 430; sleep 1.2
  echo "MOVE" >> "$LOG"; xdotool mousemove 1500 900; sleep 1.2
done
xdotool key l
sleep 2
echo "BUSY" >> "$LOG"
# A picture of the button half a second into each hover: the turn that holds the game thread is still running.
for i in 1 2 3 4 5 6; do
  xdotool mousemove 200 430; sleep 0.4; import -window root -crop 1x1+350+410 -depth 8 rgb:- | od -An -tu1 | sed 's/^/HOVER_ON/' >> "$LOG"; sleep 0.33
  xdotool mousemove 1500 900; sleep 0.4; import -window root -crop 1x1+350+410 -depth 8 rgb:- | od -An -tu1 | sed 's/^/HOVER_OFF/' >> "$LOG"; sleep 0.33
done
xdotool mousemove 200 430
for i in 1 2 3; do xdotool click 1; sleep 0.7; done
sleep 4
echo "SCREENS" >> "$LOG"
xdotool key n; sleep 0.4
for i in 1 2 3 4; do
  xdotool mousemove 200 430 click 1; sleep 0.4
  xdotool mousemove 1000 830 click 1; sleep 0.4
done
sleep 4
kill $PLAYER_PID
wait $PLAYER_PID
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, SDL_AUDIODRIVER: "dummy",
  TN_PLAYER_WIDTH: "1920", TN_PLAYER_HEIGHT: "1080", TN_XVFB_SCREEN: "1920x1080x24" };
delete env.DISPLAY;
delete env.SDL_VIDEODRIVER;
spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], { env, encoding: "utf8", timeout: 150_000 });
const whole = readFileSync(logFile, "utf8");
assertPage(whole);
const [log, afterwards = ""] = whole.split("BUSY\n");
const [busy, changing = ""] = afterwards.split("SCREENS\n");
const cpu = Number(/STILL_TICKS (\d+)/u.exec(log)?.[1] ?? Number.NaN) / 4;
const reports = [...log.slice(log.indexOf("STILL_TICKS")).matchAll(/TN_UI_SNAPSHOT:(\{.*\})/gu)].map((match) => JSON.parse(match[1]));
const times = reports.map((report) => report.lastRoundTripMs).filter(Number.isFinite).sort((a, b) => a - b);
const median = times[times.length >> 1];
const pictures = (reports.at(-1)?.counter ?? 0) - (reports[0]?.counter ?? 0);
const seen = `a still page used ${cpu}% of a core, a hover took ${median} ms (${times.join(" ")}), ${pictures} new pictures`;
assert(reports.length > 5, `the overlay reported nothing: ${whole.slice(-1500)}`);
// WPE WebKit says how it hands a picture over: `shared` on the graphics card, else through `memory`.
assert(reports.every((report) => ["compositor", "shared", "memory"].includes(report.capture)), `the overlay gave up on the page's own frames: ${seen}`);
assert(cpu < 10, seen);
assert(median < 100, seen);
assert(pictures >= 10, `the hovers did not reach the picture: ${seen}`);
// #fb0 has a green of 187, #840 one of 68.
const greens = (name) => [...busy.matchAll(new RegExp(`${name}\\s+\\d+\\s+(\\d+)`, "gu"))].map((match) => Number(match[1]));
const answered = greens("HOVER_ON").filter((green) => green > 130).length + greens("HOVER_OFF").filter((green) => green < 130).length;
const clicks = [...busy.matchAll(/SEEN page click/gu)].length;
assert((busy.match(/TURN true/gu) ?? []).length >= 4, `the game thread was not busy: ${busy.slice(-800)}`);
assert(answered >= 11, `${answered} of 12 hovers showed within 0.4 s while the game's script ran (${greens("HOVER_ON")} / ${greens("HOVER_OFF")})`);
assert.equal(clicks, 3, "each click during a long turn reaches the page once");
const changed = [...changing.matchAll(/SEEN page click/gu)].length;
assert.equal(changed, 8, "a click on a screen that opened during the turn reaches its button");
console.log(`PASS ${seen}; under a busy game thread ${answered} of 12 hovers showed within 0.4 s, and ${clicks} of 3 clicks and ${changed} of 8 on changing screens arrived`);
