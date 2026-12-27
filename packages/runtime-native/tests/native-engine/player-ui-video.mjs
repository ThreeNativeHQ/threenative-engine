// A game's intro film plays in the V8 player's web page: picture and sound, streamed as the web build
// streams it (MediaSource, H.264 + AAC in fragmented MP4), proven by the presented frame and by the
// samples the page's audio graph gets. A player that cannot decode it leaves the frame black: red.
// A second run takes GStreamer's plugins away: the player must say so, and `play()` must reject, so the
// page goes on. The tone goes to a silent gain, so the test makes no noise. Needs ffmpeg to make the
// clip, and the plugins of gst-plugins-good: installed, or a folder of them in TN_TEST_GST_PLUGINS,
// which is then packaged as `gstreamer-1.0/` beside the game.
//   node packages/runtime-native/tests/native-engine/player-ui-video.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repo = resolve(native, "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-ui-video.mjs <tn-native-engine-player-v8>");
const { PNG } = createRequire(resolve(repo, "packages/assets/package.json"))("pngjs");
const work = await mkdtemp(resolve(native, "build/player-ui-video-"));
process.once("exit", (code) => {
  if (code === 0) rmSync(work, { recursive: true, force: true });
  else console.error(`UI diagnostic artifacts retained: ${work}`);
});

const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Scene, PerspectiveCamera } from "three";
import { assertPage } from "./ui-page.mjs";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
globalThis.tn.onUpdate(() => {});
globalThis.__tnUiGameReceive = (frame) => globalThis.tn.log("UI_RECEIVED " + frame);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
const encoded = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=0xc00000:s=640x360:r=30:d=20",
  "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=20",
  "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
  "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", resolve(work, "ui/film.m4s")], { encoding: "utf8" });
assert.equal(encoded.status, 0, `ffmpeg could not make the clip: ${encoded.error ?? encoded.stderr}`);
// An `<audio src>` file, which WebKit fetches by byte ranges from the player's own scheme.
const toned = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=20",
  "-c:a", "libmp3lame", resolve(work, "ui/tone.mp3")], { encoding: "utf8" });
assert.equal(toned.status, 0, `ffmpeg could not make the tone: ${toned.error ?? toned.stderr}`);
await writeFile(resolve(work, "ui/index.html"), `<!doctype html><html><body style="margin:0;background:#000">
<video playsinline style="position:fixed;left:0;top:0;width:100%;height:90%;object-fit:fill"></video>
<div style="position:fixed;left:0;top:92%;width:100%;height:8%;background:linear-gradient(90deg,#ff0000,#ffff00,#0000ff)"></div>
<script>
  const send = (name) => window.webkit.messageHandlers.tnHost.postMessage(JSON.stringify({ type: "tn:intent", name }));
  const film = document.querySelector("video");
  const mixer = new AudioContext(), heard = mixer.createAnalyser(), mute = new GainNode(mixer, { gain: 0 });
  mixer.createMediaElementSource(film).connect(heard).connect(mute).connect(mixer.destination);
  const samples = new Float32Array(heard.fftSize);
  let peak = 0;
  const tone = new Audio("/tone.mp3");
  tone.volume = 0;
  tone.play().catch((error) => send("tone " + error.name + " " + error.message));
  for (const type of ["error", "stalled", "playing", "waiting"]) tone.addEventListener(type, () => send("tone " + type + " ready=" + tone.readyState + " code=" + (tone.error?.code ?? "-")));
  setInterval(() => {
    heard.getFloatTimeDomainData(samples);
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    send("state time=" + film.currentTime.toFixed(1) + " ready=" + film.readyState + " peak=" + peak.toFixed(2) + " mixer=" + mixer.state + " tone=" + tone.currentTime.toFixed(0));
  }, 500);
  const once = (target, type) => new Promise((done) => target.addEventListener(type, done, { once: true }));
  // A player with no media backend refuses the film at once, so a page goes on without it.
  setTimeout(() => { if (!film.readyState) film.play().catch((error) => send("refused " + error.name)); }, 3000);
  (async () => {
    const source = new MediaSource();
    film.src = URL.createObjectURL(source);
    await once(source, "sourceopen");
    const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.640028,mp4a.40.2"');
    const added = once(buffer, "updateend");
    buffer.appendBuffer(await (await fetch("/film.m4s")).arrayBuffer());
    await added;
    source.endOfStream();
    await mixer.resume();
    await film.play();
    send("playing");
  })().catch((error) => send("failed " + error.name + " " + error.message));
</script></body></html>`);

if (process.env.TN_TEST_GST_PLUGINS) symlinkSync(resolve(process.env.TN_TEST_GST_PLUGINS), resolve(work, "gstreamer-1.0"));

// Wall time, not playtest ticks: the clip plays at its own rate. The frame is taken once the film is 2 s in.
const play = (name, until, extra) => {
  const logFile = resolve(work, `${name}.log`);
  const picture = resolve(work, `${name}.png`);
  const script = `
stdbuf -oL "$PLAYER" "$GAME" >> "$LOG" 2>&1 &
PLAYER_PID=$!
for i in $(seq 1 100); do grep -qE '${until}' "$LOG" 2>/dev/null && break; sleep 0.2; done
import -window root "$PICTURE"
kill $PLAYER_PID
wait $PLAYER_PID
`;
  const env = { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: logFile, PICTURE: picture,
    SDL_AUDIODRIVER: "dummy", PULSE_SINK: process.env.PULSE_SINK ?? "tn_tests", TN_PLAYER_WIDTH: "1280", TN_PLAYER_HEIGHT: "720", TN_XVFB_SCREEN: "1280x720x24", ...extra };
  delete env.DISPLAY;
  delete env.SDL_VIDEODRIVER;
  spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", script], { env, encoding: "utf8", timeout: 100_000 });
  const logged = readFileSync(logFile, "utf8");
  const why = logged.split("\n").filter((line) => /UI_RECEIVED|TN_UI|GStreamer/u.test(line)).slice(-12).join("\n");
  assert.match(logged, /TN_UI_OVERLAY:\{"attached":true\}/u, `the overlay never reported attached: ${why}`);
  return { logged, why, picture };
};

const { logged, why, picture } = play("film", 'state time=([2-9]|1[0-9]).*tone=[1-9]|"name":"(failed|refused)', {});
assertPage(logged);
assert.match(logged, /state time=([2-9]|1[0-9])/u, `the film never played: ${why}`);
assert.match(logged, /state time=[1-9][^"]* peak=0\.(?!00)/u, `the film's sound never reached the page's audio graph: ${why}`);
assert.match(logged, /tone=[1-9]/u, `the page's MP3 file never played: ${why}`);
const shot = PNG.sync.read(readFileSync(picture));
const at = (Math.floor(shot.height * 0.45) * shot.width + Math.floor(shot.width / 2)) * 4;
const [red, green, blue] = shot.data.subarray(at, at + 3);
// Red, because an empty YUV picture is green: WebKit's GL video sink showed that on an NVIDIA card.
assert(red > 120 && green < 80 && blue < 80, `the film is not in the presented frame (centre ${red},${green},${blue}): ${why}`);

rmSync(resolve(work, "gstreamer-1.0"), { force: true });
const bare = play("bare", '"name":"refused', {
  GST_PLUGIN_SYSTEM_PATH_1_0: resolve(work, "none"), GST_PLUGIN_PATH_1_0: "", GST_PLUGIN_PATH: "",
  GST_REGISTRY_1_0: resolve(work, "bare-registry.bin"),
});
assert.match(bare.logged, /TN_UI_MEDIA_UNAVAILABLE/u, `a player with no media backend did not say so: ${bare.why}`);
assert.match(bare.logged, /"name":"refused NotSupportedError"/u, `the page was never told the film cannot play: ${bare.why}`);
console.log("PASS the page's film plays in the V8 player, with picture and sound, and a player that cannot play it says so");
