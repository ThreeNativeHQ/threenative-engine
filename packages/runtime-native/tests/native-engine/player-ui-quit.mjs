// A runner stops a game with a signal to its whole process group, so the page's process ends before the player has seen
// its own signal. That is no page that died: the log names no fault, and the player quits normally.
//   node packages/runtime-native/tests/native-engine/player-ui-quit.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-quit.mjs <tn-native-engine-player-v8>");
const rounds = 5;
const work = await mkdtemp(resolve(native, "build/player-ui-quit-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
// Frames of 80 ms, as on a slow software renderer: the page's end is known long before the player looks at its signals.
writeFileSync(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
globalThis.tn.onFrame(() => { for (const until = performance.now() + 80; performance.now() < until;); });
globalThis.__tnUiGameReceive = (frame) => globalThis.tn.log("SEEN page " + JSON.parse(frame).name);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html><body><script>
  setTimeout(() => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:intent", name: "ready" })), 300);
</script></body></html>`);
const logFile = resolve(work, "player.log");
const script = `
for round in $(seq 1 ${rounds}); do
  setsid stdbuf -oL "$PLAYER" "$GAME" > "$LOG.$round" 2>&1 &
  PLAYER_PID=$!
  for i in $(seq 1 100); do grep -q "SEEN page ready" "$LOG.$round" 2>/dev/null && break; sleep 0.1; done
  sleep 0.3; kill -TERM -- -$PLAYER_PID; wait $PLAYER_PID; echo "ENDED $?" >> "$LOG.$round"
done
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, SDL_AUDIODRIVER: "dummy",
  TN_PLAYER_WIDTH: "640", TN_PLAYER_HEIGHT: "360", TN_XVFB_SCREEN: "640x360x24" };
delete env.DISPLAY;
const run = spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "bash", "-c", script], { encoding: "utf8", env, timeout: 120_000, killSignal: "SIGKILL" });
for (let round = 1; round <= rounds; round++) {
  const log = readFileSync(`${logFile}.${round}`, "utf8");
  const why = `round ${round}: ${run.stderr}\n${log.slice(-1500)}`;
  assert.match(log, /SEEN page ready/u, `the page did not start: ${why}`);
  assert.doesNotMatch(log, /PAGE_DIED/u, `a normal stop is named as a page that died: ${why}`);
  // 143 when a wrapper takes the signal.
  assert.match(log, /ENDED (?:0|143)\n/u, `the player did not quit normally: ${why}`);
  if (process.env.TN_UI_PAGE_ENGINE) assert.ok(log.includes(`TN_UI_PAGE:{"engine":"${process.env.TN_UI_PAGE_ENGINE}"`), `another page than ${process.env.TN_UI_PAGE_ENGINE} ran: ${why}`);
}
console.log(`PASS ${rounds} stops of the whole process group name no page that died`);
