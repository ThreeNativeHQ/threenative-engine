# PRD-774 — Take the render plan off the main thread

**Status:** PARTIAL
**Blocker:** Phase 1 is merged and Phase 2 is closed. Phase 3 passed in the stress lab (17% to 22%), but a first-person game showed less than half of it on a busy PC (2026-12-29). The first box of Phase 3 decides if the build starts. Epic: [rendering-performance](../rendering-performance/README.md).
**Priority:** P1 — the C++ render plan runs on the main thread for about 7 ms per frame while 8 workers idle, which caps every web game's CPU frame (Phases 1-3).
**Owner:** João · 2026-10-30
**Depends on:** PRD-771 Phase 1 to price each step. PRD-770 Phase 1 for the paired A/B.

## Why

`RenderDatabase::render` costs 7.91 ms per frame on the main thread, and only 0.80 ms of it is `encodeFrame`
(`hunt/HUNT-tr1.md`, `tr1-base`, 718 frames). The JobPool sits idle about 99% of the frame.

Unreal lets the render thread run one frame behind the game thread by default:
`UE 5.8.3: Engine/Source/Runtime/RenderCore/Private/RenderingThread.cpp:2435-2439` (`r.OneFrameThreadLag`, default 1).

What blocks a direct port, from lane TR2 (`.worktrees/stress-fix-tr2/FIX-REPORT.md`):

- **The plan is not free of the GPU.**
  - `renderPrepared` is a CPU plan (`renderer.cpp:2927-4430`) followed by a GPU phase (`:4434-5148`).
  - The plan holds about 18 lazy creation sites: programs, pipelines, environments and shadow-map textures.
  - The canvas acquire sits at `:2852`.
- **`DrawItem` holds about 25 live scene pointers.** A job that runs during the JS update races, or reads freed memory.
- **The safe design.** Run the plan as one async pool task, and join it at the first engine export of the next frame.
  JS cannot touch the engine in between, so the task is memory-safe without a scene snapshot.
  - Ceiling: about 3.3 ms of movable CPU per frame.
  - The JS window it can hide behind: 2.0 ms p50.
  - This is arithmetic on one profile, not a measured gain.

Lane state at 2026-10-30 06:00Z, all uncommitted:

- **TR1** (`.worktrees/stress-fix-tr13`): stable per-draw slots in the `instances` storage, plus dirty-range uploads.
  - A camera step that swaps two instanced draws sends 41,028 B on develop and 1,028 B with the change.
  - 112 of 112 native cases pass. Wasm build `4d5e7b87db9b`.
  - Its paired window (`tr13-window.sh`) is queued.
- **TR2 slice** (`.worktrees/stress-fix-tr2`): `JobPool::submit` and `JobPool::join`, with 7 tests.
  - It widens one regex in `cmake/CheckNoBlockingWaits.cmake`. Review that before merge.

## Validation scene

- **Consumer and scene:** the stress lab, `main.html?stress`.
- **Window:** the PRD-770 fair window on the RTX 2080 at 1280x720.
- **Benefit workload:** `?stress`.
- **Inactive control:** `?stress&still`, which must upload 0 instance bytes per frame after TR1.
- **Worst case:** `?stress` with a camera cut every frame, which charges the dirty-range bookkeeping.
- **Pass:** CPU frame p50 lower by more than 3% in both ABBA pairs for each phase, with byte-identical frames.

### Phase 1 — TR1: upload only what changed

- [x] Per-draw slots and dirty-range uploads merge onto develop. A still scene uploads 0 instance bytes on its second frame. proof: native red-green case in `.worktrees/stress-fix-tr13` — landed on perf/stress-lab-120 with TR1b (unchanged instanced draws skip the copy and compare): `static_instances_are_not_recopied` red with the skip off (copies 2 every frame), green with it (still 0, edit 1); renderer 53, render-database 113, vsm 3, vsm-atlas 10, pixel goldens render_vsm / render_vsm_open / render_instanced_geometry / vsm_reference_current pass (2026-10-30).
- [x] Paired A/B: CPU frame p50 lower by more than 3%, and bytes uploaded per frame lower, with no visual change. proof: PRD-770 window rows — rows #85-#88 on top of the stack: uncapped CPU p50 13.55 -> 12.89 and 13.79 -> 12.74 (-4.9%, -7.6%), p95 18.13 -> 17.64, GPU p95 7.52 -> 7.39; vsync -2.5% / -3.7%. Upload 3.32 -> 2.10 MB/frame (TR1 audit). Opus judge NEUTRAL on the TR1b frames (visual/r5-*).

### Phase 2 — TR3: a pooled draw pack

Closed without code: see the 2026-10-30 lane decision under `## Decisions`.

### Phase 3 — TR2: the plan overlaps the next update

- [ ] **Gate, before any engine code:** on a quiet PC (load under 6), the prototype makes a picture with a game step at least 1.0 ms shorter in at least two of the three game views, at fixed High quality, and slower in none. If it fails, record the decision here and close Phase 3. proof: `spike/ab.mjs` with 7 rounds, evaluated in pairs (see "Game reading")
- [ ] The JobPool async task (`submit`/`join`) merges, after review of the `CheckNoBlockingWaits` regex change. proof: `job_pool_test` cases, `native_engine_no_blocking_waits`
  Review 2026-10-30: the regex change is safe. It adds only an optional `taskQueued_ ||` to the one reviewed worker park, and `join()` spins with `yield` like the `forEach` join, so the browser main thread never parks. Merge it in the same commit as its first caller (the box below), not alone: an API with no caller is dead code.
- [ ] `renderPrepared` splits at the GPU phase, and the worker half reads no live scene state. Every engine call joins the plan unless it is on a reviewed list of calls that touch nothing the worker reads. Uniform writes wait in a queue until the join. Rig boxes are read before the hand-off. proof: native red-green case that moves a bone, writes a uniform and releases an object while a plan is in flight, and matches the serial frame
- [ ] A lazy-creation miss runs on the main thread, not on the worker. proof: native case with a program first seen by the worker half
- [ ] The overlap starts only when the CPU frame misses the display interval, because it shows each image one frame later. proof: a case on each side of the limit
- [ ] The same build passes on a native target, and a fresh visual judge returns NEUTRAL or IMPROVEMENT. proof: native playtest and judge verdict on the PR
- [ ] A named override `oneFrameThreadLag: false` restores the serial path and is reported when set. Paired A/B shows CPU frame p50 lower by more than 3%. proof: PRD-770 window rows

## Unreal reference (2026-11-10 read)

Each line was re-checked against the `UE 5.8.3` clone on 2026-11-10. Paths are under `Engine/Source/Runtime/`.

- **Phase 3 is Unreal's late join.** Pass setup runs as a task, and the render thread waits for it only where the pass draws
  (`r.MeshDrawCommands.ParallelPassSetup` 1 and `r.DeferredMeshPassSetupTaskSync` 1, `Renderer/Private/MeshDrawCommands.cpp:22-23,54-55`).
  It hides plan time behind the JS update. It removes no work, so the ceiling stays the 2.0 ms JS window.
- **The lazy-creation guard of box 2 gets smaller when programs are built at add time.** Unreal builds a draw command when the
  primitive is added (`Renderer/Private/PrimitiveSceneInfo.cpp:51-53`). PRD-573 Phase v2.4 box 3 owns that step. With it, fewer
  frames hit a lazy-creation miss and fall back to the serial path.
- **State the lag in frames.** Unreal holds the render thread at most one frame behind (`RenderCore/Private/RenderingThread.cpp:2435`).
  The web `FrameGate` allows 6 unfinished frames (`renderer/frame_gate.h:30`, `kMaxFrames`). The override box should report frames
  in flight beside the CPU gain, so a latency cost cannot hide behind a frame-time win.
- **The join must not park the thread.** Unreal waits on a fence in 1 ms slices and keeps serving OS messages
  (`RenderingThread.cpp:1081-1084,1189`). Our `join()` spins with `yield`, which matches (Phase 3 box 1 review).
- **Flush before a surface change.** Unreal flushes every render command before a viewport resize
  (`SlateRHIRenderer/Private/SlateRHIRenderer.cpp:564`). The plan task must join before a canvas resize, surface loss or device loss.
- **Shadow planning is not this PRD.** PRD-871 Phase 3 (PR #659, lane `perf/stress-lab-audit`) owns `planVirtualPages` and
  `planShadowLists`. Reference for that lane: Unreal gathers shadow subjects in parallel packets and merges them in packet order
  (`Renderer/Private/ShadowSetup.cpp:324-325,331-332`), and it invalidates virtual shadow pages only from instances that moved or
  deform (`Renderer/Private/VirtualShadowMaps/VirtualShadowMapCacheManager.cpp:105,110-112`). On our side, caster selection goes to
  the pool above 16,384 page-caster pairs, a gate the code calls proposed and not measured (`renderer/renderer_internal.h:243`), and
  the row build after it is serial (`renderer/renderer_frame.cpp:1199`).

## Gate 2 reading (2026-12-27)

`?stress&systems&extended`, 1280x720, uncapped, RTX 2080, 8 workers, host load 6 to 9, three runs. Packages: core 0.3.44, runtime-native 0.3.45. p50, ms:

| Stage | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- |
| CPU frame | 11.81 | 12.73 | 12.88 |
| `update` | 3.16 | 3.42 | 3.38 |
| `wasmPlan` | 3.67 | 3.94 | 4.02 |
| `planVirtualPages` + `planDraws` + `planShadowLists` | 2.47 | 2.61 | 2.62 |

- **The gate passes.** The three stages make no direct WebGPU call, so up to 2.5 to 2.6 ms can overlap the update. The bar is 1.5 ms. This is a ceiling, not a gain: it excludes lazy program creation, and overlap adds one frame of latency.
- **The join point above does not work.** `__restoreCull` enters the engine directly after the render ends. A join at the first engine export therefore overlaps almost nothing.
- **An export fence alone is unsafe on the web.** The bridge writes positions and bone poses straight into the Wasm heap, about 1,400 doubles per frame, with no engine call.
- **The window to the first likely conflict is about 2.9 ms.** That is 0.8 to 1.0 ms between callbacks, then 2.1 ms to the first `needsUpdate` on a buffer attribute. `DrawItem` copies `matrixWorld`, but it points at buffer stores, materials and bones. A raw typed-array write before `needsUpdate` was not traced.

So Phase 3 needs a fence on the conflicting writes and on object release, not on the first export. The native prototype in `PERFORMANCE-LEARNINGS.md` cut main-thread CPU by 14.9% but not frame time, because the game waited at `setMatrixAt`.

## Prototype reading (2026-12-28)

Same scene and card, uncapped, web engine with threads. One binary per arm, `?tnOverlap=1` on or off, ABBA pairs through the shared card lock. Host load 8 to 38. CPU frame p50, ms, off to on:

| Version | Pair 1 | Pair 2 | Pair 3 | Pair 4 | Result |
| --- | --- | --- | --- | --- | --- |
| Unsafe: ten calls skip the join | 13.41 to 10.02 | 11.68 to 10.36 | 12.16 to 10.16 | 16.14 to 10.88 | Upper bound only |
| Join at the ground snap | 14.22 to 14.88 | 12.28 to 14.83 | 15.28 to 14.93 | 16.70 to 13.61 | Fails |
| Every caster's rig box before the hand-off | 12.58 to 16.71 | 13.89 to 19.98 | 18.63 to 23.09 | 16.32 to 18.19 | Fails, about 6 ms of extra boxes |
| Only the rigs that the last 8 plans read | 12.89 to 10.00 | 14.80 to 11.86 | 12.07 to 9.58 | 13.07 to 10.78 | **Passes, 17% to 22%** |

- p95 in the passing version: 15.82 to 13.96, 18.83 to 16.51, 14.62 to 12.34 and 17.88 to 13.54 ms.
- The first join is now `needsUpdate` on an attribute or `__tnGuardCheckAncestors`. The main thread waits 0.5 to 0.8 ms per frame for a worker half of about 2.3 ms.
- Not covered yet: instance bytes that the game writes while the worker reads them, a visual check, native, and any engine test.

## Game reading (2026-12-29)

The prototype ran in the first-person WWII game (about 170 soldiers, 500 to 1,000 meshes). RTX 2080, 1440x810, uncapped, web engine with threads. One game switched the overlap on and off each second, in mirrored order, so both arms share the load of the PC. Host load 13 to 24, which is too high for a final answer.

Difference of the CPU time per picture, on against off, median of the pairs with a 95% bootstrap interval:

| Picture | Off | Difference | Pairs that got faster |
| --- | --- | --- | --- |
| Without a game step | 8.0 ms | **-0.75 ms** (-1.48 to -0.40) | 23 of 29 |
| With a game step | 15.1 ms | -0.91 ms (-2.52 to +0.22) | 22 of 33 |

- **The gain is real without a step and not proven with a step.** The step pictures are the slow ones, so they decide.
- **By view, with a step:** hill -0.91 ms, village -2.09 ms, a bunker lookout +0.39 ms. Only the hill interval excludes zero.
- **The ceiling here is about 1.6 ms.** The worker carries 2.1 ms of the plan, and the main thread still waits 0.5 ms for it.
- **More free calls do not help.** The sight query `__tnSightClear` was the most frequent first join. With that query allowed beside the plan, the gain did not grow, because another conflicting call follows soon after. Keep the list of free calls short.
- **`tn_anim_tick` needs a fence.** The first prototype left it open, and it writes bones. With the fence, it was never the first call that forced the wait.
- **The game step costs more than the whole plan.** It adds about 7 ms to a picture. This PRD cannot remove that part.
- **Limits of this reading:** in the first of the two runs, the game lowered its own quality to Low at an unknown moment. The second run was fixed at High. Pictures of both arms looked equal by eye in three views. No visual judge, no ThreadSanitizer run and no native run.

Prototype: local branch `spike/plan-overlap-game` (`6a9623b23c`), on the engine commit `6949b79011` that the game ships. `globalThis.__tnOverlap` switches the arms for each picture. Scripts and raw data: `~/.local/share/omaha-spikes/plan-overlap/`.

## Blocked on

- A quiet PC (load under 6) for the gate of Phase 3 — unblocked by João or by the other agent lanes when they pause.

## Decisions

- 2026-10-30, coordinator: no prototype of the full overlap in one step. Lane TR2 showed the plan touches the GPU and
  live scene memory, so the order is TR1, TR3, then TR2.
- 2026-10-30, lane 774: TR3 rejected on the stage meters, and its two boxes are deleted as moot. `planDraws` reads p50 0.07 ms,
  p95 0.09 ms (`hunt/s771-b5-on.json`, frame p50 14.7 ms). The pack cannot clear a 0.5 ms bar, and the pool join costs the same order.
  Recorded here on 2026-11-02 from `.worktrees/stress-fix-tr2/FIX-REPORT.md`.
- 2026-12-29 (Claude, open to change): no second PRD for "the engine works on one thread". This PRD already owns that fix.
- 2026-12-29 (Claude, open to change): Phase 3 gets a gate in a real game before the engine build. The stress lab promised 17% to 22%, and the game showed about 5% to 10%.
