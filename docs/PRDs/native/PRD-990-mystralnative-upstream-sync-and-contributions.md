# PRD-990 — Sync with MystralNative upstream and send our best fixes back

**Status:** IN PROGRESS (all phases done; AC-1 waits on unrelated reds in its proof command)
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
  - Open: both fixes have green red-green tests, and after them `verify-native-contracts.mjs` passed 57/57 (2026-12-15). The named proof command is red for reasons outside this PRD. 3 tests need the absent `build/tn-linux-quickjs`. 6 assert CI YAML, the lockfile SBOM and iOS scripts that recent PRD-987/PRD-904 CI commits changed (`native-sbom`, `native-platform-workflow` x3, `ios-contract`, `conformance-runner`). `player-visibility` runs the Nov 13 `build/tn-engine-ui` player, which these commits never rebuilt. None of these files is in this PRD's diff. Tick when that command is green.
- [x] AC-2: The six ranked upstream PRs are open, each with a passing local `bun test` run in its body. proof: `gh pr list -R mystralengine/mystralnative --author @me` lists #28, #29, #31, #32, #33, #34 (plus #30, the Android build fix #31 needed); each body records red on `main` and green on the branch (2026-12-15).

## Blocked on

- Owner approval before each upstream PR or issue comment, because they publish under João's GitHub account.
- Upstream review and merge (mystralengine maintainers).

## Decisions

- 2026-12-15 (agent, survey): upstream `main` has no commits after `bafab09`, so `NOTICE` keeps its baseline.
- 2026-12-15 (agent, survey): PR #21 ANGLE WebGL2 is skipped; a second renderer is closed by the charter.
- 2026-12-15 (agent): upstream `main` does not build or start on Android (Dawn-only type, duplicate Rust symbols, desktop Skia, missing `libSDL3.so`). Fixed in a seventh PR, [#30](https://github.com/mystralengine/mystralnative/pull/30), because #31 could not be proven without it.
- 2026-12-15 (agent): #27 is a mixer self-deadlock (`unregisterSource` called under `sourcesMutex_` from the audio callback, gdb backtrace), not only the missing `onended`. #28 fixes both.
- 2026-12-15 (agent): Solution step 3, commenting on issues #26 and #27, was skipped. #28 and #29 say `Fixes #27` and `Fixes #26`, which GitHub shows on each issue, and both name `basicer`'s unsent commit. A separate comment would add nothing and would publish under the owner's account.
- 2026-12-15 (agent, fork coverage): checking our fork for each of the six found two gaps, fixed red-green on `develop`. `adapter.features`/`device.features` were arrays with only `has()` (`[...features]` empty, adapter `size` hard-coded 1): fixed in `2ff237f034`. The V8 timestamp-query contract flaked 1 to 2 runs in 10 (a 54 us compute pass inside one 65 536 ns Dawn tick): 16x the loop, 20/20 green, same commit. JS `onended` + replay had no behaviour test: added in `78d59a599f`. After both commits `verify-native-contracts.mjs` passed 57 of 57 targets (Linux, V8 + Dawn, RTX 2080). The QuickJS variant of the timestamp test was not run: `build/tn-linux-quickjs` does not exist here.

## Execution Phases

#### Phase 1: Take the two useful `basicer` fixes
**Status:** DONE
**Files:** `packages/runtime-native/src/webgpu/bindings_frame_stream.cpp`, `packages/runtime-native/src/webgpu/bindings_resources.cpp`, one test each under `packages/runtime-native/tests/`

- [x] A `writeTexture`/`copyBufferToTexture` with an explicit `rowsPerImage: 0` reaches the backend unchanged, and an omitted one still defaults. proof: `a7eee0a627`. Worse than planned: an omitted `bytesPerRow` was sent as 0, so every single-row copy that leaves it out failed. The fix covers the direct bindings and the frame-op stream (JS encoder and C++ reader). The red-green case lives in `webgpu_comprehensive_test.cpp`, which needs a GPU, instead of a new `.mjs` file: a 1x1 round trip with every stride and offset omitted. Red: `The byte size of each row (4) is > bytesPerRow (0)`, read back `0,0,0,0`. Green 3/3; 6 related vitest files, 88 tests pass.
- [x] Every `GPUTextureFormat` string three r185 can request maps both ways in `bindings_resources.cpp`. proof: `5b3514e726`, against the pinned three r187. One `kTextureFormats` table drives both conversions (was 38 and 64 of 100 names), plus `rgb10a2uint`. `tests/texture-format-names.test.mjs` diffs the table against three's `WebGPUConstants.js` (red: no table). The comprehensive test's format loop now asserts enum -> name -> enum (red: format 29 read back as `bgra8unorm`). Green: comprehensive 3/3, 82 related vitest tests.

#### Phase 2: Send the three most useful fixes upstream
**Status:** DONE
**Files:** scratch clone of `mystralengine/mystralnative` only

- [x] PR "audio: fire onended on the JS thread and make `source.buffer` a setter" (fixes #27). proof: [#28](https://github.com/mystralengine/mystralnative/pull/28); `tests/gpu/audio-replay.test.ts` red on `main` (`AUDIO_TIMEOUT ended=0`), green on QuickJS 4/4 and V8 2/2.
- [x] PR "audio: make `AudioContext` constructible on JSC, QuickJS and V8" (fixes #26). proof: [#29](https://github.com/mystralengine/mystralnative/pull/29); `tests/gpu/audio-constructor.test.ts` red on `main` (4/5 checks throw `not a constructor` on QuickJS), green on QuickJS and V8. JSC not run.
- [x] PR "android: 16 KB page-size alignment for the runtime library". proof: [#31](https://github.com/mystralengine/mystralnative/pull/31); `tests/ci/android-16kb-pages.test.ts` 2 fail before (`align 4096`, stored at a 4 KB offset), 2 pass after; installs and starts on the 16 KB AVD, where `main` fails with `INSTALL_FAILED_INVALID_APK`.

#### Phase 3: Send the second wave upstream
**Status:** DONE
**Files:** scratch clone of `mystralengine/mystralnative` only

- [x] PR "webgpu: request the optional features three uses when the adapter has them". proof: [#32](https://github.com/mystralengine/mystralnative/pull/32); `tests/gpu/device-features.test.ts` red on `main` (iteration empty), green on RTX 2080 with a `bc1-rgba-unorm` texture created; `threejs-gltf` render unchanged by eye.
- [x] PR "webgpu: timestamp-query". proof: [#33](https://github.com/mystralengine/mystralnative/pull/33), stacked on #32; `tests/gpu/timestamp-query.test.ts` red on `main` (feature absent), green with 4 non-zero ordered timestamps.
- [x] PR "audio: decode Ogg Vorbis in decodeAudioData". proof: [#34](https://github.com/mystralengine/mystralnative/pull/34); `tests/gpu/audio-ogg.test.ts` red on `main` (`not a Waveform file`), green: 22050 frames, 2 channels, 44100 Hz.

#### Phase 4: Fix the two bugs that testing found, here and upstream

All seven upstream PRs (#28 to #34) merged on 2026-12-15. Testing them found two bugs in the fork.

- [x] `popErrorScope` reports errors from work the frame-op stream recorded inside the scope. proof: `7ce2072187`. Push and pop now replay the recorder first, as `buffer.mapAsync` does. `webgpu_comprehensive_test.cpp` red: pop returned `null` for an invalid `copyTextureToBuffer` inside the scope. Green 3/3; native contract lane 57/57.
- [x] Every source that ends in one mix gets its `onended` in the same delivery. proof: `f962007f23`. A callback that created sources rehashed `g_sourceNodes` mid-walk, which skipped the other ended sources. `audio_graph_test.cpp` red 3/5, green 20/20; native contract lane 57/57. Upstream does not have this bug: its merged #28 already collects first.
- [x] Upstream error scopes report real errors. Upstream has no frame-op stream, so it does not have the first bug, but its `pushErrorScope` did nothing and its `popErrorScope` always resolved `null`. proof: [#35](https://github.com/mystralengine/mystralnative/pull/35); `tests/gpu/error-scopes.test.ts` red on `main` (`OUTER_SCOPE null`, `EMPTY_POP_REJECTED false`), green 3/3 on RTX 2080 Dawn QuickJS. `tests/ci` and 5 GPU tests match `main`; 2 tests fail on `main` too on this machine. wgpu-native and V8 not run.
