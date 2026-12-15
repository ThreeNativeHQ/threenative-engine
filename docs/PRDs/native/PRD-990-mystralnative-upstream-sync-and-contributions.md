# PRD-990 — Sync with MystralNative upstream and send our best fixes back

**Status:** NOT STARTED
**Priority:** P3 — no product defect depends on it; the open boxes add two small fork fixes and send six upstream PRs that fix open MystralNative issues.
**Complexity:** 3 → LOW — 2 fork files, 6 small upstream PRs prepared in a scratch clone; no new module.
**Owner:** João
**Depends on:** None. Related: [PRD-614](../done/PRD-614-mystralnative-upstream-catch-up-v0.1.6.md) (last catch-up) and PRD-989 (native `WebSocket` host, reserved by PRD-988).

## Context

`packages/runtime-native/` is a maintained fork of
[MystralNative](https://github.com/mystralengine/mystralnative). `packages/runtime-native/NOTICE`
records upstream baseline `bafab09` (v0.1.6 + PR #23). PRD-614 absorbed everything up to it.

Survey of 2026-12-15 (upstream cloned at `main`, compared with `gh api .../compare`):

```mermaid
flowchart LR
  U["upstream main = bafab09<br/>0 new commits"] --> N["Nothing new to port"]
  P["Open upstream PRs<br/>#24 WebSocket, #21 ANGLE WebGL2"] --> D["#24 feeds PRD-989<br/>#21 skipped"]
  F["Fork basicer/mystralnative<br/>10 commits, no PR sent"] --> B["2 small fixes worth taking"]
  O["Our fork<br/>322 src commits since import"] --> C["6 upstream PRs, ranked below"]
```

### What upstream has that we lack

| Source | Change | Our fork | Disposition |
| --- | --- | --- | --- |
| upstream `main` | none after `bafab09` | — | Nothing to port. |
| upstream PR #24 (open, 1,117 lines, Copilot-written, `ws://` only) | Native `WebSocket` client and server | No `WebSocket` global (PRD-988 Context) | Input for PRD-989: review its design there. Do not merge it here. |
| upstream PR #21 (open, 5,035 lines) | Optional ANGLE WebGL2 context | WebGPU-only host | Skip: the charter closes a second renderer. |
| `basicer` `8ea390cf` | Omitted `bytesPerRow`/`rowsPerImage` differ from an explicit `0` | `bindings_frame_stream.cpp:757,780` turns `rowsPerImage == 0` into `height` | **Take** if a red test shows an explicit `0` is rewritten (Phase 1). |
| `basicer` `3e48aa5d` | Integer, depth and compressed texture format names | `rgb10a2uint` has no mapping in `src/webgpu/` | **Take** the names three r185 can request and we lack (Phase 1). |
| `basicer` `60fe768d` | Canvas `viewFormats` kept across reconfigure | Absent | Skip: three never passes `viewFormats` to `context.configure`. |
| `basicer` `57ebd9fa`, `63bf9697`, `320206dd`, `4e9d8798`, `e573dad6`, `3bd256f6` | Native constructors, audio property sync, printable keys, optional Skia, Abseil sealing, Hermes | Present in another form (`audio-context-constructor.js`, `audio-source-properties.js`, `input.cpp:236`, `TN_ENABLE_CANVAS2D`, `CMakeLists.txt:2075`) or not used (Hermes) | Skip. |

### What we have that upstream lacks, ranked by use to upstream users

Each row was checked against upstream `bafab09` source.

| Rank | Our change | Upstream gap (checked) | Upstream demand | Value |
| --- | --- | --- | --- | --- |
| 1 | `onended` runs on the JS thread; `source.buffer` is a real setter (`audio_bindings.cpp:950-985`, `runtime-scripts/audio-source-properties.js`) | The C++ `onended` is never assigned (`rg 'onended\s*='` has no hit); `examples/test-audio.js` needs `_setBuffer` | Issue #27 "Can't play multiple sounds" | ⭐⭐⭐⭐⭐ |
| 2 | `new AudioContext()` works on every JS engine (`runtime-scripts/audio-context-constructor.js`) | JSC `newFunction` is not a constructor (`JSObjectMakeFunctionWithCallback`) | Issue #26 "@pixi/sound: not a constructor" | ⭐⭐⭐⭐⭐ |
| 3 | Android 16 KB page alignment (`CMakeLists.txt:1834`, PRD-221 for V8) | No `max-page-size` in `android/` or CMake | Google Play rejects new apps and updates without 16 KB support on Android 15+ | ⭐⭐⭐⭐ |
| 4 | Device features that three needs: `float32-filterable`, `float32-blendable`, `rg11b10ufloat-renderable`, `texture-compression-bc/etc2/astc` (`webgpu/context.cpp`) | Requests only `indirect-first-instance` (`context.cpp:352`) | three KTX2 textures, HDR targets, shadow filtering (issue #13 class) | ⭐⭐⭐⭐ |
| 5 | `timestamp-query` bindings (`tests/timestamp-query.test.mjs`) | "timestamp-query is NOT supported yet" (`bindings.cpp:1546`) | GPU profiling in three and q5 | ⭐⭐⭐ |
| 6 | Ogg Vorbis in `decodeAudioData` (`audio/vorbis_impl.c`, `tests/audio-decode-ogg.test.mjs`) | No Vorbis decoder | Web games ship `.ogg`; pixi/sound users | ⭐⭐⭐ |
| later | Android background and resume (`platform/lifecycle.cpp`), natural-scroll wheel sign (`window.cpp:500`), high-refresh present mode | Absent | No open issue | ⭐⭐ — tied to our player; revisit on demand |

## Solution

1. Take the two `basicer` fixes behind red tests in the fork.
2. For each ranked row, write the smallest upstream-style patch on a branch of a scratch clone of
   `mystralengine/mystralnative` at `bafab09`. Add one `bun test` case under its `tests/`, red before
   and green after. Port behaviour, not our frame-stream or player plumbing.
3. Before opening PRs 1 and 2, comment on issues #26 and #27 and mention `basicer`'s unsent
   `57ebd9fa`/`63bf9697`, so no two people send the same fix.
4. One upstream PR per row. Keep ThreeNative-only names, telemetry codes and Studio out of the diff.

## Non-Goals

- Porting upstream PR #24 here (PRD-989 owns the native `WebSocket`).
- WebGL2/ANGLE, Hermes, IndexedDB (upstream issue #25).
- Merging upstream PRs: the maintainers decide.

## Acceptance Criteria

- [ ] AC-1: The fork has the two Phase 1 fixes with green red-green tests. proof: `pnpm --filter @threenative/runtime-native test`
- [ ] AC-2: The six ranked upstream PRs are open, each with a passing local `bun test` run in its body. proof: `gh pr list -R mystralengine/mystralnative --author @me`

## Blocked on

- Owner approval before each upstream PR or issue comment, because they publish under João's GitHub account.
- Upstream review and merge (mystralengine maintainers).

## Decisions

- 2026-12-15 (agent, survey): upstream `main` has no commits after `bafab09`, so `NOTICE` keeps its baseline.
- 2026-12-15 (agent, survey): PR #21 ANGLE WebGL2 is skipped; a second renderer is closed by the charter.

## Execution Phases

#### Phase 1: Take the two useful `basicer` fixes
**Status:** NOT STARTED
**Files:** `packages/runtime-native/src/webgpu/bindings_frame_stream.cpp`, `packages/runtime-native/src/webgpu/bindings_resources.cpp`, one test each under `packages/runtime-native/tests/`

- [ ] A `writeTexture`/`copyBufferToTexture` with an explicit `rowsPerImage: 0` reaches the backend unchanged, and an omitted one still defaults. proof: new `tests/texture-copy-stride.test.mjs`, red first.
  - If the red test cannot be made red (the explicit `0` already behaves), record that under Decisions and delete this box.
- [ ] Every `GPUTextureFormat` string three r185 can request maps both ways in `bindings_resources.cpp`. proof: a unit test that diffs three's format list against the map.

#### Phase 2: Send the three most useful fixes upstream
**Status:** NOT STARTED
**Files:** scratch clone of `mystralengine/mystralnative` only

- [ ] PR "audio: fire onended on the JS thread and make `source.buffer` a setter" (fixes #27). proof: upstream `bun test` case plays one buffer twice and sees two `onended` calls.
- [ ] PR "audio: make `AudioContext` constructible on JSC, QuickJS and V8" (fixes #26). proof: upstream `bun test` case runs `new AudioContext()` and `Reflect.construct(AudioContext, [])`.
- [ ] PR "android: 16 KB page-size alignment for the runtime library". proof: `llvm-readelf -l libmystral.so` shows every `LOAD` segment `Align 0x4000`.

#### Phase 3: Send the second wave upstream
**Status:** NOT STARTED
**Files:** scratch clone of `mystralengine/mystralnative` only

- [ ] PR "webgpu: request the optional features three uses when the adapter has them". proof: upstream `bun test` case reads `device.features` for `float32-filterable` and a texture-compression feature on a capable adapter.
- [ ] PR "webgpu: timestamp-query". proof: upstream `bun test` case resolves two timestamps with `end >= begin`.
- [ ] PR "audio: decode Ogg Vorbis in decodeAudioData". proof: upstream `bun test` case decodes a short `.ogg` to the expected length and sample rate.
