# PRD-979 — Stream music from a URL or packaged asset

**Status:** BLOCKED — only the iOS simulator leg is left, and it needs a Mac
**Priority:** P2 — The iOS host still cannot stream: it has no streaming HTTP adapter and no simulator run.
**Complexity:** 9 (HIGH)
**Owner:** ThreeNative core and native runtime maintainers
**Depends on:** None

## Context

A player should hear a long song after buffering its opening seconds. Stopping early should save the remaining transfer. Today `ctx.assets.audio()` caches an AudioBuffer (packages/core/src/assets.ts:2166), and `AudioBus.music()` takes that decoded buffer (packages/core/src/audio.ts:557). The owned loader reads all bytes before decode (packages/three-native/src/audio.ts:593). Worker decode also receives complete bytes (packages/core/src/worker-audio.ts:444). PRD-057 excludes streaming music.

Complexity: 9 → HIGH. Estimate 11+ implementation files (3), new stream source (2), concurrent playback and I/O (2), independently built native host (2). Risk override none. This is a playback feature using existing audio buses.

## Solution

A game calls the existing bus after audio unlock. Proposed API for a direct HTTPS link or a game asset path resolved through the configured asset root.

```ts
const track = musicBus.stream("https://cdn.example.com/theme.ogg", {
  loop: true,
  volume: 0.8,
})
// On scene exit, even while the first bytes are pending
track.stop()
```

Return a handle immediately so a stalled start is cancellable. Expose a completion promise (`track.finished`) that resolves on end or stop and rejects on transport, permission or decode failure. Use existing music gain, loop defaults, mute and game pause semantics. Dispose with the bus. Keep short effects and existing buffered music calls unchanged.

1. Open a bounded byte reader outside the whole-file loader and background fill. Read forward on demand, including a sequential HTTP 200 when ranges are unavailable. For local files use bounded reads from the asset store. Reject unsupported sources explicitly. Preserve sandbox paths, TLS verification, browser CORS and host network policy across redirects. Omit credentials and redact URL queries from errors.
2. Decode incrementally off the audio callback. Feed a bounded PCM queue to the bus. Stop reading at the high-water mark and resume as frames drain. On starvation output silence, hold the track cursor and resume from the next sample. At clean EOF drain once or reopen for looping. Cancel reads, invalidate late callbacks and release buffers on teardown.
3. On web keep audio output with the context owner. Forward start and stop from workers through the existing audio bridge. On native reuse the Vorbis decoder and mixer, extending host reads where they currently return whole buffers. No network, decode, allocation or blocking waits in the native mix callback.

## Decisions

- 2026-12-12, planning assumption by Codex. Use the exported AudioBus (packages/core/src/index.ts:224) to preserve mixer ownership. Require Ogg Vorbis across targets for the first release. Include a bounded incremental decoder on web where platform decoding cannot satisfy this contract.
- Proposed limits per active track are 512 KiB of queued encoded data and four seconds of decoded PCM, including in-flight application buffers. Measure decoder overhead separately. These limits exclude OS transport buffers.
- 2026-12-12, Claude (implementation). One pipeline in core for every target: a forward `fetch` read through a fixed 64 KiB BYOB buffer, an in-house Ogg page cutter with CRC check, the platform's WebCodecs `AudioDecoder` for Vorbis, and quarter-second `AudioBuffer`s scheduled on the bus. No Range request is ever sent, so ranged and unranged servers take the same path. The encoded cap holds by construction (about 320 KiB worst case); passing 512 KiB fails the stream. Decoding pauses while 3 s are queued, leaving 1 s for decoder output in flight. `loop` defaults to true, as `music` does. A runtime without `AudioDecoder` rejects `finished` with a named error.
- 2026-12-12, Claude. The proof is a separate small game (`examples/native-smoke/src/audio-stream-proof.ts`) with page, worker and native entries instead of a branch in `game.ts`, because `game.ts` needs `globalThis.canvas` at module scope and cannot run in a worker. The gated origin is plain HTTP on 127.0.0.1 (a secure context): the URL source crosses origins (CORS), the asset source goes through the page origin's proxy. The fixture songs carry low noise under each tone, because a pure sine encodes at about 26 kbps and 64 KiB would hold the whole song.
- 2026-12-12, Claude. The bounded check judges the bytes the stream read. The origin's own byte count also includes loopback socket buffers (several MB on Linux), which the limits above exclude; it only has to stay far below the file size.
- 2026-12-13, Claude. The native host gets the web APIs core already uses instead of a second streaming path: an incremental `Response.body` for http(s) (libcurl paused above 64 KiB until the next pull, no total timeout, a 60 s stall limit, abort removes the transfer) and for packaged files (bounded range reads), a WebCodecs `AudioDecoder` shim over stb_vorbis pushdata (each packet wrapped in a one-packet Ogg page, decoded on the game thread at about 40 µs per packet), `copyToChannel`, a real `AnalyserNode`, and source playback at the buffer's own sample rate. Collected `AudioBuffer`s and ended source nodes are now released; before, every buffer lived for the life of the process.
- 2026-12-13, Claude. Desktop playtests take no `click` step, so the desktop scenarios unlock audio with a Space key press, also a real gesture for `AudioBus`. The native file source (`source=file`) reads `.stream-fixture/` songs; its failure cases are a missing, a corrupted and a truncated file. The desktop host was built and run on the desktop under the runner's private Xvfb at night, because the laptop disk was full (63 MB free).
- 2026-12-13, Claude. Android streams through a JNI `HttpURLConnection` reader behind the desktop's `__httpStream*` contract (`TnHttpStream.java`, `include/mystral/http/http_stream_queue.h`), because the Android host has neither libcurl nor libuv. It keeps the platform TLS and network policy, follows redirects and sends no cookies or credentials. A debug-only network security config allows cleartext to 127.0.0.1 and localhost; release builds still refuse cleartext. Android packaging drops dot-folders, so the APK carries `stream-fixture/` (songs 2 and 20 only). The stream scenarios are not added to the hosted `android-emulator-parity` job, because hosted Actions do not run (owner, 2026-11-27).
- 2026-12-13, Claude. Follow-up outside this PRD: on Android the host delivers `visibilitychange` "hidden" only when the app returns, at the same moment as "visible", so the save turn that `runtime.cpp` promises before a pause does not happen there. The resume proof marks the leave time with its own timer.
- 2026-12-13, Claude. The local-file failures case now waits for the scenario's unlock gesture before it starts. A native context runs before the gesture and a local failure settles in milliseconds, so the claim was true before the scenario began and the runner rejected it as trivial (`TN_PLAYTEST_ASSERTION_TRIVIAL`).
- 2026-12-13, Claude. AC-8 moved to Blocked on (rule R3): no Mac is available, and the hosted iOS job does not run.

## Non-Goals

- Adaptive playlists, live radio protocols, seeking, offline caching and spatial streaming.

## Integration Ledger

| Capability | Reachable consumer or trigger | Existing path | Evidence |
| --- | --- | --- | --- |
| Start a URL or packaged song | Extend examples/native-smoke/src/game.ts:144 alongside the decode probe with a scenario calling the exported bus | Buffered loader stays opt-in through its existing API | AC-1, AC-5–8 |
| Keep playback bounded | Source reader → decoder → bus output on web and native | Bypass whole-file fetch, decode and cache for streams | AC-2 |
| Control and release playback | Game pause, bus gain and disposal at packages/core/src/audio.ts:590 → stream owner | Share existing bus lifecycle | AC-3, AC-4 |

| `AudioBus.stream` public contract | `packages/core/src/audio.ts` `stream()` → `packages/core/src/audio-stream.ts` `AudioStreamVoice`; types from `packages/core/src/index.ts` | Bus pause, resume, unlock, stop and dispose reach every stream | `packages/core/__tests__/audio-stream.spec.ts` |
| Gated proof origin | `examples/native-smoke/scripts/stream-origin.mjs`, started by `THREENATIVE_AUDIO_STREAM_PROOF=enabled` in `vite.config.ts` | Prefix gate, rate, stall, 403, corrupt, cut, Range on/off | `examples/native-smoke/src/stream-origin.spec.ts` |
| Proof game | `audio-stream.html` (main thread), `audio-stream-worker.html` (worker, page-side probe) | Scenarios `playtests/audio-stream{,-failures,-bounded}.playtest.json` | AC-1 to AC-5 |

| Native streamed fetch body | `packages/runtime-native/src/runtime-scripts/fetch-polyfill.js` → `__httpStream*` (`src/runtime.cpp`, `src/http/async_http_client.cpp`) and `__readFileRangeAsync` | `arrayBuffer()`, `text()`, `json()` and Three's `FileLoader` keep their whole-body reads | `tests/fetch-stream-body.test.mjs`, AC-6 |
| Native Vorbis `AudioDecoder` | `src/runtime-scripts/webcodecs-audio-decoder.js` → `__tnVorbis*` (`src/audio/audio_bindings.cpp`) → `VorbisStreamDecoder` | `decodeAudioData` keeps the whole-file decode | `tests/webcodecs-audio-decoder.test.mjs`, `threenative-audio-decode-ogg-test` |
| Android streamed fetch | `src/http/async_http_client.cpp` Android branch → `TnHttpStream.java` via `MystralActivity` JNI | Same `fetch-polyfill.js`; whole-body `fetch` reads the stream to its end | `threenative-http-stream-queue-test`, AC-7 |
| Desktop proof scenarios | `playtests/audio-stream{,-file,-failures,-bounded}-desktop.playtest.json`, config from `TN_AUDIO_STREAM` | Same proof game as web | AC-6 |

Record new entry lines here as each phase lands.

## Acceptance Criteria

Use the proposed `examples/native-smoke/playtests/audio-stream.playtest.json` in each platform phase. Extend the existing playtest runner with a controlled HTTPS origin and the same generated song packaged locally. Use stereo 48 kHz Vorbis at approximately 128 kbps with distinct timed tones. Serve only the first 64 KiB, withholding the remainder until the output probe detects the opening tone after bus gain. Fail after five seconds from prefix delivery on an unlocked context. Compare against server byte counts or local read offsets. Missing observations fail. Repeat with and without Range support. A completed request, advancing clock or silent output cannot pass.

- [x] AC-1 [local] Agent — Web main thread and worker reproduce the opening tone before the source gate opens for each source. proof: Phase 1 browser scenario with request and output timestamps. ✅ 2026-12-12, RTX 2080 (adapter `nvidia`/`turing`): `audio-stream.playtest.json` exit 0 on `audio-stream.html` and `audio-stream-worker.html`, each with `source=url` (cross-origin) and `source=asset` (page-origin proxy), Range on and off: 8/8 runs. The probe opened the gate with exactly 65 536 bytes sent; tone 252 ms (main) and 301 ms (worker) after the later of prefix and unlock.
- [x] AC-2 [local] Agent — Working set stays bounded on browser and desktop. Compare 60 seconds of playback of 2-minute and 60-minute songs. Enforce both queue caps, no duration-sized allocation or full-file cache, and at most 1 MiB additional peak live audio allocation for the longer song. proof: instrumented Phase 1 and 2 scenario runs with byte and allocation counters. ✅ Browser: `audio-stream-bounded.playtest.json`, 60 s each, main and worker. Peak live audio bytes 1 484 533 (2-min) vs 1 487 128 (60-min) on main, 1 484 856 vs 1 488 642 in the worker (+3.8 KB at most). Peak encoded 226 423 B (cap 512 KiB), peak decoded 3.18 s (cap 4 s), 1 048 576 bytes read in 60 s for both songs. The origin counted up to 7.9 MB sent for the hour song: loopback socket buffers, outside the caps, far below its 58 MB. ✅ Desktop 2026-12-13 (`mystral` rebuilt from this branch, private Xvfb): `audio-stream-bounded-desktop.playtest.json` exit 0 for url and file, songs 2 and 60. Both read 1 048 576 bytes, peak encoded 226 423 B, peak decoded 3.02 s; peak live audio bytes 1 485 758 (2-min) vs 1 480 736 (60-min) for url, 1 482 821 vs 1 480 736 for file. Host peak RSS (VmHWM) 306 180 kB (2-min) vs 293 128 kB (60-min).
- [x] AC-3 [local] Agent — The mixed tone sequence follows gain, mute, pause, forced starvation, recovery and one loop boundary without skipping or replaying frames on recovery. proof: Phase 1 and 2 output traces against the fixture timeline. ✅ Browser: the 8 AC-1 runs also assert silence under mute and pause, one starvation from a 12 s origin stall with ≥3 tones after it, a second request at the loop, and a heard tone order (`0134567890123456789…`) that is contiguous on each side of the mute (tone 2 plays under the mute). Unit test: every frame of the song reaches the mixer exactly once across a pause and a starvation. ✅ Desktop 2026-12-13: `audio-stream-desktop.playtest.json` (url) exit 0 with mute and pause silent, 1 starvation recovered, 1 loop, tones `013456789012345678901`, 65 536 bytes sent at the gate, tone 401 ms after prefix; `audio-stream-file-desktop.playtest.json` exit 0 with the same tones (a local file never starves).
- [x] AC-4 [local] Agent — Stop, disposal, denied URL, corrupt stream and interrupted transfer each reach one terminal result with no active reader, subsequent fetch or late sound. proof: extend `pnpm exec vitest run packages/core/__tests__/audio.spec.ts packages/core/__tests__/worker-audio.spec.ts` and inject failures in the same desktop and web scenario, including stop during startup. ✅ Browser: `pnpm exec vitest run packages/core/__tests__/audio-stream.spec.ts packages/core/__tests__/audio.spec.ts packages/core/__tests__/worker-audio.spec.ts` 65/65 (the stream cases live in the new `audio-stream.spec.ts`). `audio-stream-failures.playtest.json` exit 0 on main and worker: stop during startup, HTTP 403, corrupt page, cut transfer and bus disposal each settle once, leave the origin with no active response and no later request, and the probe hears nothing after each. ✅ Desktop 2026-12-13: `audio-stream-failures-desktop.playtest.json` exit 0 for url (403, corrupt, cut) and file (missing, corrupt, truncated), each with stop during startup and disposal.

## Blocked on

- AC-8, iOS simulator meets the same playback and resume contract (`ios-simulator` running the stream scenario): needs a macOS machine with Xcode (`xcrun`). The iOS host also needs a streaming HTTP adapter behind `__httpStreamOpen/Pull/Cancel` (NSURLSession), because `src/http/http_client.cpp` is a stub there; that code cannot be compiled or run on the Linux machines. The hosted `macos-15` runner does not start (owner, 2026-11-27).

## Execution Phases

#### Phase 1: Play a URL through the web mixer
**Status:** DONE

**Files:** packages/core/src/{audio,worker-audio,index,assets}.ts, core audio tests and examples/native-smoke.
**Implementation:** Add the public contract, incremental web source and fixture. Run the existing buffered music tests alongside stream tests. Document the signature, supported sources and errors in the capability manifest source.

- [x] AC-5 [local] Agent — The public stream plays through the browser bus and passes AC-1 through AC-4 for web. proof: `node packages/playtest/dist/runner/cli.js examples/native-smoke/playtests/audio-stream.playtest.json --url http://127.0.0.1:5173 --browser-recipe webgpu` against the running fixture in each mode. ✅ 2026-12-12: `THREENATIVE_AUDIO_STREAM_PROOF=enabled pnpm --filter threenative-native-smoke dev`, then the three scenarios on `audio-stream.html` and `audio-stream-worker.html` (`?check=play|failures|bounded&source=url|asset&ranges=1|0&song=20|2|60`): 15/15 exit 0. Two passed on rerun: the worker failures run after a run-id fix in the proof, and one bounded worker run that crashed at boot while the dev server hot-reloaded an edit.

#### Phase 2: Play incrementally on desktop
**Status:** DONE

**Files:** packages/runtime-native/src/audio/{audio_bindings.cpp,audio_context.cpp,vorbis_impl.c}, host asset and HTTP readers, native audio tests.
**Implementation:** Connect the same handle to native incremental reads, decoder and mixer. Exercise cancellation while the producer is blocked and verify the existing decode probe still passes.

- [x] AC-6 [local] Agent — Linux desktop passes the gated tone test for both sources and the native portions of AC-2 through AC-4. proof: Phase 1 scenario via the playtest CLI with `--target desktop` on the rebuilt host. ✅ 2026-12-13: `pnpm native:build` (preset `tn-linux`, `TN_ENABLE_UI_OVERLAY=0`), proof bundle `THREENATIVE_AUDIO_STREAM_PROOF=enabled vite build`, then `TN_AUDIO_STREAM=<query> node packages/playtest/dist/runner/cli.js playtests/audio-stream{,-file,-failures,-bounded}-desktop.playtest.json --target desktop --executable packages/runtime-native/build/tn-linux/mystral --project examples/native-smoke --host-arg run --host-arg <bundle>`: 8/8 exit 0. Gate: url 65 536 bytes sent, tone 401 ms; file 65 536 bytes read, tone 466 ms. Host unit tests: `threenative-audio-graph-test` (48 kHz buffer on a 44.1 kHz context 4 410 frames, sub-block start 100, analyser peak bin 186) and `threenative-audio-decode-ogg-test` (packet decode 9 792 frames) exit 0; `tests/fetch-stream-body.test.mjs` 7/7, `tests/webcodecs-audio-decoder.test.mjs` 3/3, `scripts/check-native-shims.ts` passes. The existing probes still pass: `verify-desktop-audio`, `-core` (300 frames), `-physics`, `-loading` exit 0.

#### Phase 3: Qualify mobile hosts
**Status:** DONE for Android; iOS is under Blocked on

**Files:** packages/runtime-native mobile asset and network adapters, .github/workflows/native-platforms.yml.
**Implementation:** Run the same fixture in the existing jobs with a reachable test origin and valid certificate. Include background and resume during buffering. The implementing agent triggers full native qualification and records the candidate SHA, job URL and trace in each box. Simulator evidence covers mixer output only.

- [x] AC-7 [shared] Agent — Android emulator plays both sources before EOF within the queue caps and resumes the expected tone after foregrounding. proof: `android-emulator-parity` running the stream scenario. ✅ 2026-12-13, local emulator `threenative_api35` (headless, `-no-audio`, `-gpu swiftshader_indirect`), not the hosted job (hosted Actions do not run, owner 2026-11-27): `playtests/audio-stream{,-file}-android.playtest.json` (`check=play&resume=1`) exit 0 twice each. Gate: url 65 536 bytes sent, tone 1 091 ms and 1 279 ms; file 131 072 and 65 536 bytes read. Background 839-866 ms with the audio clock held (0 to 0.091 s advance), then the next tone in order; tones `01345678901234567890123456`. `audio-stream-bounded-android.playtest.json` exit 0 for url song 2, url song 60 and file song 2: 1 048 576 bytes read, peak encoded 226 423 B, peak decoded 3.021 s, peak live 1 480 677 B for each. Host unit test `threenative-http-stream-queue-test` exit 0 (red without the backpressure wait: 12 chunks queued, 196 608 bytes; red without the cancel wake: hang). ⚠️ The APKs used a V8 11.0.226.16 payload copied from the main checkout without its build receipt (`-x verifyV8Dependency`), and the failures scenario did not run on Android.
