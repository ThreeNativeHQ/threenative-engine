// A menu page on the V8 player's window gets a person's keys, and plays its sound with no gesture first.
// Real X11 keys (xdotool): while <html data-tn-keyboard> is set the page has them and the game does not;
// a focused text field has them too; without either they are the game's.
//   node packages/runtime-native/tests/native-engine/player-ui-keyboard.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";
import { assertPage } from "./ui-page.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-keyboard.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-ui-keyboard-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
writeFileSync(entry, `
import { canvas } from ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
canvas.addEventListener("keydown", (event) => globalThis.tn.log("SEEN game " + event.code));
globalThis.__tnUiGameReceive = (frame) => globalThis.tn.log("SEEN page " + JSON.parse(frame).name);
globalThis.tn.onUpdate(() => {});
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html data-tn-keyboard><body style="margin:0;background:transparent">
<input id="field" style="position:fixed;left:0;top:0"><script>
  const send = (name) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:intent", name }));
  new Audio("silence.wav").play().then(() => send("sound"), (error) => send("sound " + error.name));
  addEventListener("keydown", (event) => {
    send(event.code);
    if (event.code === "KeyB") document.documentElement.removeAttribute("data-tn-keyboard");
    if (event.code === "KeyE") document.getElementById("field").blur();
  });
  addEventListener("keyup", (event) => { if (event.code === "KeyB") setTimeout(() => document.getElementById("field").focus(), 1500); });
  setTimeout(() => send("ready"), 500);
</script></body></html>`);
// One second of 8-bit silence at 8 kHz.
const wav = Buffer.alloc(8044, 128);
wav.write("RIFF", 0); wav.writeUInt32LE(8036, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(8000, 40);
writeFileSync(resolve(work, "ui/silence.wav"), wav);
const logFile = resolve(work, "player.log");
// Return and b: the page. c: the game (no mark). After the field takes the focus, e: the page. Then f: the game.
const script = `
"$PLAYER" "$GAME" > "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "SEEN page ready" "$LOG" 2>/dev/null && break; sleep 0.2; done
sleep 1
xdotool mousemove 300 300
for step in Return b c; do xdotool key $step; sleep 0.6; done
sleep 1.5
for step in e f; do xdotool key $step; sleep 0.6; done
kill $PLAYER_PID
wait $PLAYER_PID
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, SDL_AUDIODRIVER: "dummy" };
delete env.DISPLAY;
delete env.SDL_VIDEODRIVER;
spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], { env, encoding: "utf8", timeout: 120_000 });
const log = readFileSync(logFile, "utf8");
assertPage(log);
const seen = [...log.matchAll(/SEEN (.+)/gu)].map((match) => match[1].trim());
const keys = seen.filter((line) => !/ready|sound/u.test(line));
// Only the refusal: a machine without the system's sound plugins leaves the promise open.
assert(!seen.includes("page sound NotAllowedError"), "the page may not play sound before a gesture");
assert.deepEqual(keys, ["page Enter", "page KeyB", "game KeyC", "page KeyE", "game KeyF"], log.slice(-1500));
// The page is on the screen, so its processes get the game thread's priority and never yield to the PC's other programs.
const priority = [...log.matchAll(/^TN_PROCESS_PRIORITY (.*)$/gmu)].map((match) => match[1]).at(-1) ?? "";
const value = (name) => new RegExp(`(?:^| )${name}=(\\S+)`, "u").exec(priority)?.[1];
console.log(`priority: ${priority}`);
// Lower is more: WebKit may take -15 for its own main thread. Where the system refuses the game's own raise, as rtkit
// does for a remote login, equal values prove nothing.
if (value("source") === "none") console.log("NOT RUN priority not checked here, the raise was refused");
else assert(value("game") === "-10" && Number(value("page")) <= Number(value("game")), `the page runs below the game's priority: ${priority}`);
console.log("PASS a menu page gets the keys while it asks for them, and may play sound without a gesture");
