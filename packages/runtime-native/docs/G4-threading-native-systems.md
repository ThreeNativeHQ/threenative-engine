# G4 — threading and native systems

**Milestones:** M7, M8, M9, M10, M11
**State:** IN PROGRESS — native Rapier plus bounded Linux and Android-emulator positional
audio executed; worker, asset-pipeline, iOS-audio, and physical-output evidence remain open.

The runtime still owes its worker/thread model, JobSystem, native asset pipeline, and mobile
audio evidence. Android QuickJS has no WebAssembly; native physics uses the coarse
host-neutral bulk ABI under `globalThis.__THREENATIVE_NATIVE__.physics`, never a per-object
frame hot path.

PRD-052 removed Recast from the platformer's portable graph in favor of template-local
steering. Recast navigation remains browser-only; a native navigation ABI is not accepted
debt without new measured demand.

## Bounded positional-audio graph — 2026-08-09

The pre-existing native audio types exposed `AudioNode::outputs_` and `GainNode::process`,
but JavaScript `connect()` was a no-op and the SDL callback mixed sources directly. The
repaired path routes each source through its connected nodes, supports gain automation calls
used by Three.js, and adds a listener-relative stereo `PannerNode` with inverse, linear, and
exponential distance models. HRTF convolution and directional cones are not claimed.

The compiled `threenative-audio-graph-test` produced:

```text
audio graph ok: ramp-mid=0.5 gain=0.5 right=0.1 flipped-left=0.1 ended=1
```

An import-free bundle of `tests/audio-play-at-smoke.ts` then ran on the rebuilt Linux V8,
Dawn/Vulkan, SDL host with the dummy audio driver and emitted:

```text
TN_NATIVE_AUDIO_PLAY_AT_OK:createPanner+gain+source+ended
```

The completion edge is atomic: SDL removes the ended source under the mixer lock, then the
runtime loop invokes its JavaScript `onended` callback on the main thread. The host proof
waited for that callback and asserted `AudioBus.voices` returned to zero. Fixed-size,
context-owned 8,192-float scratch arrays keep the callback allocation-free and prevent the
initializer-list overflow found by the host test. The same rebuilt host passed the ordinary
300-frame desktop core gate at 1280×720. This is Linux graph and binding evidence, not audible
hardware quality, Android, iOS, HRTF, or mobile parity evidence. No generated template caller
should become portable until those platform rows execute.

The same `tests/audio-play-at-smoke.ts` source was then bundled as an import-free IIFE,
packaged through `package-android.mjs`, installed, and cold-launched on `emulator-5556`.
Android QuickJS emitted the same completion marker:

```text
TN_NATIVE_AUDIO_PLAY_AT_OK:createPanner+gain+source+ended
```

This executes `AudioContext`, `createPanner`, source → panner → gain routing, the SDL audio
callback, main-thread `onended`, and `AudioBus` voice release on Android x86_64. The proof
process exited successfully after the marker. It does not prove audible speaker output,
device latency, arm64, iOS, or physical-driver quality.

`pnpm budgets` reports 53,851 native runtime LOC, 3,851 above the review trigger. The
kill-switch pass retained only the graph plumbing needed to make the already-public
`AudioBus.playAt()` contract work: node traversal, bounded gain automation, distance/pan,
and the binding/test seam. HRTF, cones, buses, ducking, worker abstractions, and a portable
template caller were not added. Removing this bounded graph would restore the proven native
`connect()` no-op, so the retained code is cheaper than exposing a platform-specific API lie.
The Android evidence added no runtime path; it only made the existing proof source a classic
script and locked that portability constraint in the contract test.

## The game thread wins the CPU (PRD-859) — 2026-11-08

The Linux engine player now gives its frame-critical threads (the game thread, `tn-gpu` and
`tn-render`, which name themselves at creation) nice −10, Unreal's `TPri_AboveNormal` on Unix. It
uses `setpriority` when `RLIMIT_NICE` allows it, else rtkit's `MakeThreadHighPriority` over the
system bus through `libsystemd.so.0` loaded at run time. Every other player thread and every child
process yields at nice +10 (`TPri_Lowest`), which needs no privilege. SDL's own audio device threads
keep what SDL set. A refused raise prints `TN_PROCESS_PRIORITY_RAISE_REFUSED` once and the player runs
on. `TN_PLAYER_PRIORITY=normal` (`display.priority: "normal"`) turns both levers off. Each change
prints one line read back from the OS, for example:

```text
TN_PROCESS_PRIORITY game=-10 render=-10 present=-10 background=16 source=rtkit override=none
```

`tests/native-engine/player-thread-placement.mjs <player> --x11` under `scripts/xvfb.sh` passed four
arms on the Linux desktop (Ryzen, 24 CPUs): the default (`source=setpriority`), `prlimit --nice=0`
(`source=rtkit`), `prlimit --nice=0` with no system bus (`source=none reason=EACCES`, nice values
unchanged, the player still runs) and the override. Background threads read 16, not 10, on this host
because ananicy-cpp files `node` (the test parent) as `BG_CPUIO`; the player only lowers, never raises,
a background thread. Windows and macOS are not covered by this record.

Android (legacy `mystral` host, `src/platform/android_main.cpp`): the SDL game thread is set to nice -4,
which equals the `THREAD_PRIORITY_DISPLAY` that SDL's own `SDLMain` already applies
(`SDLActivity.java:2174`). The gain is elsewhere: every other app thread moves to `SCHED_BATCH` at nice
+10, except the Java main thread, `RenderThread`, `hwui*`, binder threads (`binder:`/`Binder:`, whose
priority the binder driver sets per call) and `SDLAudio*`; and an ADPF hint session (API 33+, resolved
with `dlsym`) gets each frame's work time from `paceToPresentationCap()`. On the `threenative_api35`
emulator (x86_64, `-gpu host`, RTX 2080 adapter, QuickJS build) the device smoke passed and logcat
read `TN_PROCESS_PRIORITY game=-4 background=10 batch=21/21 source=setpriority adpf=on override=none`;
`/proc/<pid>/task/*/stat` read 19 threads at policy 3 (`SCHED_BATCH`). `display.priority: "normal"`
(manifest `TN_PRIORITY`) read `batch=0/20 source=none adpf=off override=normal`. A physical device is
not covered by this record.

## GC between frames and pacing under load (PRD-986) — 2026-12-14

The owned V8 player never pumped V8's foreground task queue, so the scavenge job and
incremental-marking finalization only ran when an allocation failed: inside the game's frame work.
`V8Game::safePoint` now calls `services_->processMicrotasks()` (it pumps the isolate's message loop,
then the microtask checkpoint) at the host's between-frames safe point, and the player frame sample
reports `gcMajorPauses`, `gcInFramePauses` and `gcMajorInFramePauses` through `__tnEngineCounters`
(`TN_FRAME_BUDGET.counters.engine`).

On the Debian laptop (Iris Xe, real display, the gate under `systemd-run --user` so rtkit grants
nice −10) the 20 s synthetic gate scene went from 225/225 GC pauses inside a frame (14 major) to
0/400 (0 major). A 60 s steady-state run of the shooter kit bundle measured `majorInFrame=0` in
both arms (idle: 86 pauses, 3 major, 1 in frame; loaded: 79 pauses, 0 major, 1 in frame), and 0 in
all four runs of a repeated 2-per-arm run. `tests/native-engine/player-load-pacing.mjs <player>
[--game <bundle.js>]` alternates idle and one busy loop per CPU at nice 0 and fails when the median
loaded p99 exceeds the median idle p99 by more than 15%. After the fix it PASSes at 1.087 and 1.120
(idle p99 18.22/17.99 ms, loaded 19.80/20.15 ms); the red arms FAIL: before the fix 1.491/1.496
(idle 21.35 ms, loaded 31.83/31.94 ms), and after the fix with `TN_PLAYER_PRIORITY=normal` 1.200
(before with normal 1.186). On the real shooter kit the gate FAILs: ratio 1.169 (60 s, 1 run per
arm) and 1.235 (2 runs per arm: idle p99 24.72 ms, loaded 30.52 ms), where the idle p99 is itself
far above the 16.7 ms vsync; before the GC fix the same kit read 1.602 (idle 19.94 ms, loaded
31.95 ms, all 64 GC pauses of a run in frame). With the nice +10 lowering skipped (a temporary,
uncommitted `TN_PLAYER_NO_LOWER` check in `ThreadPlacement::lower`; the raise kept) the same 60 s
shooter gate, 2 runs per arm, PASSes at 0.975 (idle p99 26.09 ms, loaded 25.44 ms): the lowering
is the cause of the loaded tail. Threads of the loaded player: game thread, `tn-gpu` and `tn-render`
at −10; 16 `V8 DefaultWorke` threads, `WSI swapchain q`/`WSI swapchain e` and 10 unnamed player
threads at +10; Mesa's own `tn-nati:disk$0` and `tn-nat:traceq0` at 19. Which class starves the
frame is not yet isolated.

Windows (fixes 1 and 3): the player executable exports `NvOptimusEnablement=1` and
`AmdPowerXpressRequestHighPerformance=1`, checked on a cross-compiled object with `llvm-objdump -p`
by `tests/native-engine/windows-scheduling-cross.mjs`, and `display.gpu: "integrated"`
(`TN_PLAYER_GPU=integrated`) picks the low-power adapter Dawn asks for (`TN_PLAYER_GPU
preference=... override=...` in the Linux player log). The MMCSS "Games" join helper registers
under Wine and exits 3 without avrt.dll; `run.cpp`'s Windows branch has not compiled or run on
Windows, so no Windows pacing or MMCSS result is claimed here.
