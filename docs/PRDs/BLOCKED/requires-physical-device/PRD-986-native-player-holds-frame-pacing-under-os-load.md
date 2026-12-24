# PRD-986 — The native player holds frame pacing under OS load

**Status:** BLOCKED (2026-12-20): Linux fixes shipped (#925, #951); only the Windows pass bar and fixes 1-3 Windows proofs remain, which need a Windows host with a GPU and PresentMon.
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
- [x] Fix 1 override: `display.gpu: "integrated"` (`TN_PLAYER_GPU=integrated`) asks Dawn for the low-power adapter, and the startup log reports `TN_PLAYER_GPU preference=... override=...`. proof: `pnpm exec vitest run packages/create-threenative/__tests__` (config) and the Linux player log of both arms. Result 2026-12-14: create-threenative config, engine-desktop and build specs 215/215 pass (invalid `display.gpu` and `--gpu` fail by name); laptop player prints `TN_PLAYER_GPU preference=high-performance override=none` and, with `TN_PLAYER_GPU=integrated`, `preference=low-power override=integrated`; `nvidia` is refused (`TN_PLAYER_ENV: TN_PLAYER_GPU must be discrete or integrated`). Convention row: `#cpu-priority` widened; kit word cap 1,293 (7853128511).
- [ ] Fix 3: the game, render and present threads join MMCSS "Games" (`AvSetMmThreadCharacteristicsW`), and the `TN_PROCESS_PRIORITY` line reports `mmcss=<n>/3`. `display.priority: "normal"` skips it. proof: the cross-compiled test executable registers under Wine.
  Partial 2026-12-14: the helper joins under Wine (exit 0) and exits 3 without `avrt.dll`. Wine accepts any task name, and the `run.cpp` Windows branch has not compiled or run on Windows (Blocked on).

#### Phase 2 — GC out of the frame (fix 4)

- [x] Measure: count V8 GC pauses by kind (scavenge, mark-compact) and by place (inside the frame, between frames) in a 60 s steady-state shooter-kit run. proof: the player frame samples of that run on the laptop.
  Result 2026-12-14 (laptop, Iris Xe, real display, gate `--game ~/offload/lp-shooter/game.js --seconds 60`; bundle from `bundleNativeEngine` + `cookNativeEngineAssets` with the template's 11 named assets as source): cause found earlier: the owned player never pumped V8's foreground task queue, so collection waited for an allocation failure inside frame work (fix 3d4dde2fc4). 60 s shooter run, 1 run per arm: idle arm 86 pauses (3 major, 1 in frame, 113.4 ms), loaded arm 79 pauses (0 major, 1 in frame, 139.1 ms); repeated run 2 per arm: `majorInFrame=0` in all 4 runs (idle 82/82 pauses, 2 major each, 1-3 in frame; loaded 80/83 pauses, 0 major, 1-3 in frame). Synthetic gate scene 20 s: before 225/225 in frame (14 major) -> after 0/400, 0 major.
- [x] Report the in-frame count in the player frame sample, so `TN_FRAME_BUDGET` consumers read it. proof: the load gate test reads the fields from a real player run. Result: `gcMajorPauses`, `gcInFramePauses`, `gcMajorInFramePauses` in `__tnEngineCounters` (so `TN_FRAME_BUDGET.counters.engine`); the gate read them from every laptop run below.
- [x] 0 in-frame major GCs in a 60 s steady-state run of the shooter kit. proof: the same 60 s run, field `gcMajorInFrame` summed.
  Result 2026-12-14: `gc.majorInFrame=0` in both arms of the 60 s shooter run (idle and loaded) and in all four runs of the repeated 2-per-arm run.

#### Phase 3 — Load gate and pass bar (fixes 5, pass bar)

- [x] Fix 5: a gate runs the player idle and under one busy loop per CPU, and fails when loaded presented p99 exceeds idle p99 by more than 15%. proof: `node packages/runtime-native/tests/native-engine/player-load-pacing.mjs <player>`. A red-green run proves that the gate fails with `TN_PLAYER_PRIORITY=normal` under load, or the PRD records why that arm does not fail. Result 2026-12-14 (laptop, Iris Xe, real display, `systemd-run --user` so rtkit grants nice -10): after-fix player PASS ratio 1.087 and 1.120; red arms FAIL: before-fix binary 1.491/1.496, after-fix with `--priority normal` 1.200, before-fix with `--priority normal` 1.186.
- [x] Linux pass bar: paired idle/loaded runs, 2+ per arm, on the Debian laptop (Iris Xe, real display). proof: the load gate's JSON summary for each run. Result 2026-12-14: two sets of 2 runs per arm, 20 s each: idle p99 18.22/17.99 ms, loaded p99 19.80/20.15 ms (limit 1.15x). Before the GC fix: idle 21.35, loaded 31.83/31.94 ms. ⚠️ Margin is thin (1.12); the synthetic scene only. ❌ The real shooter kit FAILS the bar (60 s, same gate): after the fix 1.169 (1 run/arm) and 1.235 (2 runs/arm, idle p99 24.72 ms, loaded 30.52 ms); before the fix (no GC pump) 1.602 (idle 19.94, loaded 31.95). The idle shooter p99 (~25 ms) is itself far above the 16.7 ms vsync. No shooter pass bar is claimed. Root cause found (temporary uncommitted env check in `ThreadPlacement::lower`, raise kept, lowering skipped): the same 60 s shooter gate, 2 runs per arm, PASSes at 0.975 (idle p99 26.09 ms, loaded 25.44 ms) — PRD-859's nice +10 lowering of every unnamed thread is what stretches the loaded tail (16 `V8 DefaultWorke` threads, `WSI swapchain q`/`e` and 10 unnamed player threads at +10). No fix written yet.
- [x] Linux real-game recheck (epic row 5): priority lowering is limited to known background work — the player's own `tn-bg` workers (asset loads, audio decode, shader compiles, telemetry) and child processes (the WebKit HUD); the engine fork-join pool (`tn-jobs`, the scene walk and render-pass recording) runs inside the frame and is raised with the frame-critical threads; an unnamed or library thread (V8's worker pool, Dawn's swapchain queues) keeps its own priority. proof: `node packages/runtime-native/tests/native-engine/player-thread-placement.mjs` read back from /proc (red on the before binary, green after) and a paired idle/loaded 60 s shooter gate, 2 runs per arm, before against after.
  Result 2026-12-16 (Debian laptop, Iris Xe, real display, `systemd-run --user` so the run starts at nice 0 and rtkit raises; gate `--game <shooter game.js> --seconds 60 --runs 2`): placement test red on the base binary (`thread (V8 DefaultWorke) is not known background work and keeps its own priority: reads nice 10, started at 0`) and green after (exit 0, 3/3 runs; `tn-jobs` threads read -10 when the raise route worked, `TN_PLAYER_PRIORITY=normal` leaves them at the OS default; rtkit sometimes refuses a burst with AccessDenied, logged as `TN_PROCESS_PRIORITY_RAISE_REFUSED`, and the test accepts that arm). Shooter thread dump with lowering restricted: 15 `V8 DefaultWorke` at 0, 2 `WSI swapchain` at 0, `tn-render`/`tn-gpu` at -10, 2 `tn-bg-pipe` at 10. Gate: before (base develop, lowering every unnamed thread) idle p99 23.37 ms, loaded 40.94 ms → 1.751 FAIL; after (lowering only `tn-bg*` workers and child processes) idle 22.52 ms, loaded 29.67 ms → 1.318 FAIL; after also raising the engine job pool with the frame-critical threads idle p99 22.00 ms (21.84, 22.17), loaded p99 24.40 ms (24.39, 24.41) → **1.109 PASS** (limit 1.15). Every run of the passing arm printed `game=-10 render=-10 present=-10 jobs=-10 background=10 source=rtkit override=none` (the pool's worst-read nice is -10); a CI runner slot was busy for part of that window (the idle runs still read 21.84/22.17 ms like the other arms). A scratch binary that skips lowering entirely measured 1.294, so the remaining stretch of the 1.318 arm was not the lowering.

## Blocked on

- Windows execution. No Windows host is reachable from this machine, and GitHub-hosted Windows runners do not start (unpaid). This blocks: the Windows pass bar, fix 2 (PresentMon `PresentMode` must read `Hardware: Independent Flip` in borderless fullscreen), the hybrid-GPU `adapter.info` proof for fix 1, and a real-Windows MMCSS readout for fix 3. Unblocked by a Windows machine with a GPU and PresentMon.

## Decisions

- 2026-12-14 (owner goal): add MMCSS. This replaces the PRD-859 decision "add MMCSS only if AC-3's Windows equivalent shows a gap". MMCSS "Games" needs no admin.
- 2026-12-14 (agent): out of scope: exclusive fullscreen (flip-model borderless replaces it), the web build's compositor and IPC (the browser owns them), Linux GameMode (rtkit nice -10 already ships).
- 2026-12-16 (agent): Linux recheck: limiting lowering to known background work took the 60 s shooter ratio from 1.751 to 1.318, and raising the engine fork-join pool (`tn-jobs`) with the frame-critical threads brought it to 1.109 (limit 1.15). The Windows work stays under Blocked on.
