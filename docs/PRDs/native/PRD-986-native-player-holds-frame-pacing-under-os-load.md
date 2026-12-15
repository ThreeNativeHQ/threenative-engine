# PRD-986 — The native player holds frame pacing under OS load

**Status:** PARTIAL
**Priority:** P2 — a loaded host still can hitch the player: no load gate, no in-frame GC count and no Windows MMCSS or GPU exports (Phases 1-3).
**Complexity:** 3 (MEDIUM)
**Owner:** João (goal set 2026-12-14); an agent executes
**Depends on:** PRD-859 (thread priority, shipped in #642)

## Problem

A browser game hitches when the OS is busy: its frames cross a GPU-process IPC hop and the browser compositor,
the browser has no OS game profile, and its event loop and GC share the tab. The owned C++ player removes the
IPC hop and the compositor, and PRD-859 raises its frame-critical threads. Four gaps remain:

- A Windows laptop with two GPUs can start the player on the integrated GPU. The player exports neither `NvOptimusEnablement` nor `AmdPowerXpressRequestHighPerformance`. Dawn already asks for `WGPUPowerPreference_HighPerformance` (`src/engine/player/run.cpp:191`), so the exports cover what the driver decides outside Dawn's adapter choice.
- Nobody checked that Windows borderless fullscreen presents as an Independent Flip.
- The Windows frame-critical threads use `THREAD_PRIORITY_ABOVE_NORMAL` only. They do not join the MMCSS "Games" task.
- Nothing reports a V8 GC pause that lands inside a frame, and no gate measures frame pacing under CPU load.

## Pass bar

With all CPU cores loaded (`stress-ng --cpu 0`, or one busy loop per CPU at nice 0), the player's presented
p99 frame time stays within 15% of its idle p99, on Linux and Windows, in the same scene. The proof is a paired
A/B: idle against loaded, before against after, two or more runs per arm.

## Phase boxes

#### Phase 1 — Windows GPU selection and MMCSS (fixes 1, 3)

- [x] Fix 1: the player executable exports `NvOptimusEnablement=1` and `AmdPowerXpressRequestHighPerformance=1`. proof: a cross-compiled Windows executable of the same source shows both in `llvm-objdump -p`. Result 2026-12-14: `node packages/runtime-native/tests/native-engine/windows-scheduling-cross.mjs` exit 0 (`TN_WINDOWS_SCHEDULING_OK`); with the `dllexport` removed it fails `AmdPowerXpressRequestHighPerformance is not exported`. The real player `.exe` link is unverified (no Windows SDK here); `run.cpp` calls `joinGamesTask`, which pulls the object in.
- [ ] Fix 1 override: `display.gpu: "integrated"` (`TN_PLAYER_GPU=integrated`) asks Dawn for the low-power adapter, and the startup log reports `TN_PLAYER_GPU preference=... override=...`. proof: `pnpm exec vitest run packages/create-threenative/__tests__` (config) and the Linux player log of both arms.
- [ ] Fix 3: the game, render and present threads join MMCSS "Games" (`AvSetMmThreadCharacteristicsW`), and the `TN_PROCESS_PRIORITY` line reports `mmcss=<n>/3`. `display.priority: "normal"` skips it. proof: the cross-compiled test executable registers under Wine.
  Partial 2026-12-14: the helper joins under Wine (exit 0) and exits 3 without `avrt.dll`. Wine accepts any task name, and the `run.cpp` Windows branch has not compiled or run on Windows (Blocked on).

#### Phase 2 — GC out of the frame (fix 4)

- [ ] Measure: count V8 GC pauses by kind (scavenge, mark-compact) and by place (inside the frame, between frames) in a 60 s steady-state shooter-kit run. proof: the player frame samples of that run on the laptop.
- [ ] Report the in-frame count in the player frame sample, so `TN_FRAME_BUDGET` consumers read it. proof: the load gate test reads the fields from a real player run.
- [ ] 0 in-frame major GCs in a 60 s steady-state run of the shooter kit. proof: the same 60 s run, field `gcMajorInFrame` summed.

#### Phase 3 — Load gate and pass bar (fixes 5, pass bar)

- [ ] Fix 5: a gate runs the player idle and under one busy loop per CPU, and fails when loaded presented p99 exceeds idle p99 by more than 15%. proof: `node packages/runtime-native/tests/native-engine/player-load-pacing.mjs <player>`. A red-green run proves that the gate fails with `TN_PLAYER_PRIORITY=normal` under load, or the PRD records why that arm does not fail.
- [ ] Linux pass bar: paired idle/loaded runs, 2+ per arm, on the Debian laptop (Iris Xe, real display). proof: the load gate's JSON summary for each run.

## Blocked on

- Windows execution. No Windows host is reachable from this machine, and GitHub-hosted Windows runners do not start (unpaid). This blocks: the Windows pass bar, fix 2 (PresentMon `PresentMode` must read `Hardware: Independent Flip` in borderless fullscreen), the hybrid-GPU `adapter.info` proof for fix 1, and a real-Windows MMCSS readout for fix 3. Unblocked by a Windows machine with a GPU and PresentMon.

## Decisions

- 2026-12-14 (owner goal): add MMCSS. This replaces the PRD-859 decision "add MMCSS only if AC-3's Windows equivalent shows a gap". MMCSS "Games" needs no admin.
- 2026-12-14 (agent): out of scope: exclusive fullscreen (flip-model borderless replaces it), the web build's compositor and IPC (the browser owns them), Linux GameMode (rtkit nice -10 already ships).
