# PRD-979 — Stream music from a URL or packaged asset

**Status:** NOT STARTED
**Priority:** P2 — Long tracks currently require a complete download and decode before playback.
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

## Non-Goals

- Adaptive playlists, live radio protocols, seeking, offline caching and spatial streaming.

## Integration Ledger

| Capability | Reachable consumer or trigger | Existing path | Evidence |
| --- | --- | --- | --- |
| Start a URL or packaged song | Extend examples/native-smoke/src/game.ts:144 alongside the decode probe with a scenario calling the exported bus | Buffered loader stays opt-in through its existing API | AC-1, AC-5–8 |
| Keep playback bounded | Source reader → decoder → bus output on web and native | Bypass whole-file fetch, decode and cache for streams | AC-2 |
| Control and release playback | Game pause, bus gain and disposal at packages/core/src/audio.ts:590 → stream owner | Share existing bus lifecycle | AC-3, AC-4 |

Record new entry lines here as each phase lands.

## Acceptance Criteria

Use the proposed `examples/native-smoke/playtests/audio-stream.playtest.json` in each platform phase. Extend the existing playtest runner with a controlled HTTPS origin and the same generated song packaged locally. Use stereo 48 kHz Vorbis at approximately 128 kbps with distinct timed tones. Serve only the first 64 KiB, withholding the remainder until the output probe detects the opening tone after bus gain. Fail after five seconds from prefix delivery on an unlocked context. Compare against server byte counts or local read offsets. Missing observations fail. Repeat with and without Range support. A completed request, advancing clock or silent output cannot pass.

- [ ] AC-1 [local] Agent — Web main thread and worker reproduce the opening tone before the source gate opens for each source. proof: Phase 1 browser scenario with request and output timestamps. Evidence pending.
- [ ] AC-2 [local] Agent — Working set stays bounded on browser and desktop. Compare 60 seconds of playback of 2-minute and 60-minute songs. Enforce both queue caps, no duration-sized allocation or full-file cache, and at most 1 MiB additional peak live audio allocation for the longer song. proof: instrumented Phase 1 and 2 scenario runs with byte and allocation counters. Evidence pending.
- [ ] AC-3 [local] Agent — The mixed tone sequence follows gain, mute, pause, forced starvation, recovery and one loop boundary without skipping or replaying frames on recovery. proof: Phase 1 and 2 output traces against the fixture timeline. Evidence pending.
- [ ] AC-4 [local] Agent — Stop, disposal, denied URL, corrupt stream and interrupted transfer each reach one terminal result with no active reader, subsequent fetch or late sound. proof: extend `pnpm exec vitest run packages/core/__tests__/audio.spec.ts packages/core/__tests__/worker-audio.spec.ts` and inject failures in the same desktop and web scenario, including stop during startup. Evidence pending.

## Execution Phases

#### Phase 1: Play a URL through the web mixer
**Status:** NOT STARTED

**Files:** packages/core/src/{audio,worker-audio,index,assets}.ts, core audio tests and examples/native-smoke.
**Implementation:** Add the public contract, incremental web source and fixture. Run the existing buffered music tests alongside stream tests. Document the signature, supported sources and errors in the capability manifest source.

- [ ] AC-5 [local] Agent — The public stream plays through the browser bus and passes AC-1 through AC-4 for web. proof: `node packages/playtest/dist/runner/cli.js examples/native-smoke/playtests/audio-stream.playtest.json --url http://127.0.0.1:5173 --browser-recipe webgpu` against the running fixture in each mode. Evidence pending.

#### Phase 2: Play incrementally on desktop
**Status:** NOT STARTED

**Files:** packages/runtime-native/src/audio/{audio_bindings.cpp,audio_context.cpp,vorbis_impl.c}, host asset and HTTP readers, native audio tests.
**Implementation:** Connect the same handle to native incremental reads, decoder and mixer. Exercise cancellation while the producer is blocked and verify the existing decode probe still passes.

- [ ] AC-6 [local] Agent — Linux desktop passes the gated tone test for both sources and the native portions of AC-2 through AC-4. proof: Phase 1 scenario via the playtest CLI with `--target desktop` on the rebuilt host. Evidence pending.

#### Phase 3: Qualify mobile hosts
**Status:** NOT STARTED

**Files:** packages/runtime-native mobile asset and network adapters, .github/workflows/native-platforms.yml.
**Implementation:** Run the same fixture in the existing jobs with a reachable test origin and valid certificate. Include background and resume during buffering. The implementing agent triggers full native qualification and records the candidate SHA, job URL and trace in each box. Simulator evidence covers mixer output only.

- [ ] AC-7 [shared] Agent — Android emulator plays both sources before EOF within the queue caps and resumes the expected tone after foregrounding. proof: `android-emulator-parity` running the stream scenario. Evidence pending.
- [ ] AC-8 [shared] Agent — iOS simulator meets the same playback and resume contract. proof: `ios-simulator` running the stream scenario. Evidence pending.
