// The first start on a PC lets GStreamer read every plugin, which takes seconds. The page waits for that, the game does
// not: its frames run while a plugin still loads, its state reaches the page that comes later, and a page that fails
// after the start leaves the game running with a reason in the log. Needs a C compiler for the slow plugin.
//   node packages/runtime-native/tests/native-engine/player-ui-start.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-start.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-ui-start-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
// The state goes out once at the start and again when the page reports itself, as core's game-ui does.
writeFileSync(entry, `
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
const publish = () => globalThis.__tnUiPost(JSON.stringify({ type: "tn:state", state: { score: 7 } }));
let frames = 0;
globalThis.tn.onUpdate(() => {});
globalThis.tn.onFrame(() => {
  if (++frames === 1) publish();
  if (frames % 30 === 1) globalThis.tn.log("SEEN frame " + frames + " attached=" + globalThis.__tnUiOverlayAttached());
});
globalThis.__tnUiGameReceive = (frame) => {
  const { name } = JSON.parse(frame);
  globalThis.tn.log("SEEN page " + name);
  if (name === "tn:ready") publish();
};
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html><body><script>
  const send = (name) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:intent", name }));
  window.__tnUiReceive = (frame) => send("score " + JSON.parse(frame).state.score);
  send("tn:ready");
</script></body></html>`);

const scan = 4;
mkdirSync(resolve(work, "plugins"));
const built = spawnSync("cc", ["-shared", "-fPIC", "-x", "c", "-", "-o", resolve(work, "plugins/libgstslow.so")],
  { encoding: "utf8", input: `#include <unistd.h>\n__attribute__((constructor)) static void slow(void) { sleep(${scan}); }\n` });
assert.equal(built.status, 0, `no slow plugin: ${built.error ?? built.stderr}`);

const env = { ...process.env, DISPLAY: undefined, SDL_AUDIODRIVER: "dummy", TN_PLAYER_WIDTH: "640", TN_PLAYER_HEIGHT: "360", TN_XVFB_SCREEN: "640x360x24",
  GST_PLUGIN_PATH_1_0: resolve(work, "plugins"), GST_REGISTRY_1_0: resolve(work, "registry.bin") };
const started = Date.now();
const child = spawn("sh", [resolve(native, "scripts/xvfb.sh"), "stdbuf", "-oL", "-eL", resolve(executable), outfile], { env, detached: true });
const lines = [];
let rest = "";
const read = (chunk) => {
  const parts = (rest + chunk).split("\n");
  rest = parts.pop();
  for (const text of parts) lines.push({ at: (Date.now() - started) / 1000, text });
};
child.stdout.on("data", read);
child.stderr.on("data", read);
const why = () => lines.slice(-40).map((line) => `${line.at.toFixed(2)} ${line.text}`).join("\n");
const seen = async (pattern, from = 0, seconds = 40) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((done) => setTimeout(done, 20))) {
    const line = lines.slice(from).find(({ text }) => pattern.test(text));
    if (line) return line.at;
  }
  throw new Error(`the log never said ${pattern}:\n${why()}`);
};
const descendants = (pid) => readdirSync(`/proc/${pid}/task`)
  .flatMap((task) => readFileSync(`/proc/${pid}/task/${task}/children`, "utf8").split(" ").filter(Boolean).map(Number))
  .flatMap((own) => [own, ...descendants(own)]);
try {
  const frame = await seen(/SEEN frame 1 attached=true/u);
  const page = await seen(/SEEN page tn:ready/u);
  assert(page > scan, `the slow plugin did not hold the page, so this proves nothing: the page came at ${page} s\n${why()}`);
  assert(frame < page - scan / 2, `the game waited for the page: its first frame ran at ${frame} s, the page came at ${page} s\n${why()}`);
  await seen(/SEEN page score 7/u);
  if (process.env.TN_UI_PAGE_ENGINE) await seen(new RegExp(`TN_UI_PAGE:\\{"engine":"${process.env.TN_UI_PAGE_ENGINE}"`, "u"));

  // The page's process dies again and again: the player gives the page up, says so, and the game draws on.
  const died = lines.length;
  for (let end = Date.now() + 30_000; Date.now() < end && !lines.slice(died).some(({ text }) => /TN_UI_PAGE_GONE/u.test(text));) {
    for (const pid of descendants(child.pid)) {
      try {
        if (/WebProces/u.test(readFileSync(`/proc/${pid}/comm`, "utf8"))) process.kill(pid, "SIGKILL");
      } catch { /* it ended by itself */ }
    }
    await new Promise((done) => setTimeout(done, 300));
  }
  await seen(/TN_UI_PAGE_GONE: \S/u, died, 1);
  await seen(/SEEN frame/u, lines.length);
  console.log(`PASS the game's first frame ran ${(page - frame).toFixed(1)} s before its page, the state reached the page, and a page that is gone leaves the game running`);
} finally {
  try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
}
