// The page keeps moving while one render uploads a whole world. The first frame of a loaded world uploads every
// texture on the game thread, inside one native call: a menu over it stood still for 0.7 s. The page may draw and take
// input there, but its messages wait for the loop: the game's script must not run in the middle of a render. A second
// load changes the sample count first: the page must not go out over the new, still empty picture of the world.
// Then once more in a window that takes 100 ms for each picture, as one that is copied in software: the page may not take
// all the time, or a load of a second lasts minutes. It needs Xvfb, ffmpeg and a C compiler.
//   node packages/runtime-native/tests/native-engine/player-ui-upload.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-upload.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-ui-upload-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
writeFileSync(entry, `
import { Color, DataTexture, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene } from "three";
const scene = globalThis.tn.scene = new Scene();
const camera = globalThis.tn.camera = new PerspectiveCamera(60, 16 / 9, 0.1, 100);
camera.position.z = 20;
scene.background = new Color(1, 1, 1);
const pixels = new Uint8Array(1024 * 1024 * 4).fill(128), plane = new PlaneGeometry(1, 1);
let updates = -Infinity;  // since the first load
let update = 0;  // the loop hands the messages over right before an update
let messages = [], worst = { gap: 0 };
globalThis.tn.onUpdate(() => {
  updates++;
  const now = performance.now(), gap = now - update;
  if (update && gap > worst.gap) {
    worst = { gap, messages: messages.length, inside: messages.filter((at) => at > update + 50 && at < now - 50).length };
    globalThis.tn.log("SEEN gap " + JSON.stringify(worst));
  }
  update = now;
  messages = [];
});
const build = (count) => {
  for (let i = 0; i < count; i++) {
    const map = new DataTexture(pixels, 1024, 1024);
    map.needsUpdate = true;
    const mesh = new Mesh(plane, new MeshBasicMaterial({ map }));
    mesh.position.set((i % 16) - 8, Math.floor(i / 16) - 5, 0);
    scene.add(mesh);
  }
};
globalThis.__tnUiGameReceive = (frame) => {
  messages.push(performance.now());
  const { name } = JSON.parse(frame);
  if (name === "change" && updates > 30) {  // well after the first load
    updates = -Infinity;
    globalThis.tn.setRendererState({ toneMapping: 0, toneMappingExposure: 1, outputColorSpace: "srgb",
      shadowMap: { enabled: false, type: 1 }, samples: 4 });
    build(60);
    worst = { gap: Infinity };
    globalThis.tn.log("SEEN page change");
  }
  if (name !== "load") return;
  build(160);
  updates = 0;
  update = performance.now();  // from here: the next long gap is the render of all this
  worst = { gap: 0 };
  messages = [];
  globalThis.tn.log("SEEN page load");
};
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), `<!doctype html><html><style>
  body { margin: 0; background: transparent }
  div { position: fixed; top: 300px; width: 80px; height: 80px; background: #fb0 }
</style><body><div></div><script>
  const send = (frame) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify(frame));
  const marker = document.querySelector("div");
  const step = (now) => { marker.style.left = 300 + Math.sin(now / 300) * 250 + "px"; send({ type: "tn:intent", name: "tick" }); requestAnimationFrame(step); };
  requestAnimationFrame(step);
  setTimeout(() => send({ type: "tn:intent", name: "load" }), 2000);
  setInterval(() => send({ type: "tn:intent", name: "change" }), 1000);  // again and again: the ticks of a load push it out
</script></body></html>`);
const logFile = resolve(work, "player.log");
const raw = resolve(work, "corner.gray");
const script = `
LD_PRELOAD="$SLOW" stdbuf -oL "$PLAYER" "$GAME" >> "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 150); do grep -q "SEEN page load" "$LOG" 2>/dev/null && break; sleep 0.2; done
ffmpeg -v error -f x11grab -framerate 120 -video_size 16x16 -i "$DISPLAY+1200,40" -fps_mode passthrough -pix_fmt gray -f rawvideo "$RAW" &
CAPTURE_PID=$!
for i in $(seq 1 150); do grep -q "SEEN page change" "$LOG" 2>/dev/null && break; sleep 0.2; done
sleep 5
kill -INT $CAPTURE_PID
wait $CAPTURE_PID
kill $PLAYER_PID
wait $PLAYER_PID
`;
const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, RAW: raw, SLOW: "", SDL_AUDIODRIVER: "dummy", TN_PLAYER_METRICS: "1",
  TN_PLAYER_WIDTH: "1280", TN_PLAYER_HEIGHT: "720", TN_XVFB_SCREEN: "1280x720x24" };
delete env.DISPLAY;
delete env.SDL_VIDEODRIVER;
spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], { env, encoding: "utf8", timeout: 150_000 });
const log = readFileSync(logFile, "utf8");
const loaded = log.split("SEEN page load")[1];
assert(loaded, `the page did not come up: ${log.slice(-1500)}`);
/** The longest render of a log, with the pictures of the page that went out inside it. */
const longest = (text) => {
  let pictures = 0;
  const frames = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("TN_UI_PICTURE")) pictures++;
    const renderMs = /^TN_PLAYER_FRAME:.*?"renderMs":([\d.]+)/u.exec(line)?.[1];
    if (renderMs) { frames.push({ renderMs: Math.round(renderMs), pictures }); pictures = 0; }
  }
  assert(frames.length > 0, `no frame after the load: ${text.slice(-1500)}`);
  return frames.reduce((a, b) => (b.renderMs > a.renderMs ? b : a));
};
const worst = longest(loaded);
assert(worst.renderMs > 200, `the load was not long enough to test: ${JSON.stringify(worst)}`);
assert(worst.pictures >= worst.renderMs / 100, `the page stood still in a render of ${worst.renderMs} ms: ${worst.pictures} pictures`);
const gap = JSON.parse([...loaded.matchAll(/SEEN gap (\{.*\})/gu)].at(-1)?.[1] ?? "{}");
assert(gap.gap > 200 && gap.messages > 1, `no messages of the page came during the long render: ${JSON.stringify(gap)}`);
assert.equal(gap.inside, 0, `the game's script ran in the middle of a render: ${JSON.stringify(gap)}`);
assert(loaded.includes("SEEN page change"), "the second load did not come");
const corner = readFileSync(raw);  // the white background, beside the page's marker and the meshes
let dark = 0;
let shown = 0;
for (let at = 0; at + 256 <= corner.length; at += 256, shown++) if (corner[at + 136] < 128) dark++;
assert(shown > 100, `only ${shown} captures of the screen`);
assert.equal(dark, 0, `${dark} of ${shown} captures show the page over an empty world`);
console.log(`PASS ${worst.pictures} pictures of the page went out during one render of ${worst.renderMs} ms, and its ${gap.messages} messages waited`);

const slow = resolve(work, "slow.so");
const put = (lib, name, params, args) => `unsigned ${name}(${params}) {
  unsigned (*real)(${params}) = dlsym(dlopen("${lib}", RTLD_LAZY), "${name}");
  if (w > 600 && !strcmp(program_invocation_short_name, strrchr(getenv("PLAYER"), '/') + 1)) usleep(100000);
  return real(${args});
}`;
const image = ["void *c, unsigned char f, unsigned d, unsigned g, unsigned short w, unsigned short h, short x, short y, unsigned char l, unsigned char p, unsigned n, const void *b",
  "c, f, d, g, w, h, x, y, l, p, n, b"];
const shared = ["void *c, unsigned d, unsigned g, unsigned short tw, unsigned short th, unsigned short sx, unsigned short sy, unsigned short w, unsigned short h, short x, short y, unsigned char p, unsigned char f, unsigned char e, unsigned s, unsigned o",
  "c, d, g, tw, th, sx, sy, w, h, x, y, p, f, e, s, o"];
const built = spawnSync("cc", ["-shared", "-fPIC", "-w", "-x", "c", "-", "-o", slow, "-ldl"], { encoding: "utf8", input: `#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
${["xcb_put_image", "xcb_put_image_checked"].map((name) => put("libxcb.so.1", name, ...image)).join("\n")}
${["xcb_shm_put_image", "xcb_shm_put_image_checked"].map((name) => put("libxcb-shm.so.0", name, ...shared)).join("\n")}
` });
assert.equal(built.status, 0, `no slow window: ${built.error ?? built.stderr}`);
rmSync(logFile);
spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], { env: { ...env, SLOW: slow }, encoding: "utf8", timeout: 100_000 });
const slowLog = readFileSync(logFile, "utf8").split("SEEN page load")[1];
assert(slowLog, "the page did not come up in the slow window");
const held = longest(slowLog);
assert(held.pictures > 0, `the page stood still in a slow window: ${JSON.stringify(held)}`);
assert(held.renderMs < 5 * worst.renderMs, `the page's pictures took the load's time: a render of ${worst.renderMs} ms lasted ${held.renderMs} ms`);
console.log(`PASS in a window that takes 100 ms for a picture, ${held.pictures} went out during a render of ${held.renderMs} ms`);
