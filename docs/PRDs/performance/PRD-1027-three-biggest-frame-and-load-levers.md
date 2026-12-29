---
prd_contract: v1
---

# PRD-1027 — The three biggest levers: cheaper far forest, overlapped render plan, faster cold start

**Status:** IN PROGRESS — AC-1 and AC-3 pass. Open: Phase 2 (Gate 2 passed, the overlap is not built), the kit proof on native desktop, and the 120 FPS goal
**Priority:** P1 — AC-2 is open: the web render plan blocks the game thread.
**Complexity:** 6 (MEDIUM) — 6–10 implementation files (+2), a plan that runs beside the game update (+2), web Wasm and native builds (+2); risk override: HIGH for Phase 2, because a race there affects every web game.
**Owner:** João
**Depends on:** None to start. Phase 1 reads its baseline after [PR #991](https://github.com/ThreeNativeHQ/threenative-engine/pull/991) (PRD-1026) merges, because that PR changes the same GPU frame.

## Context

Owner, 2026-12-21: create a PRD for the three levers of the performance assessment, and link existing work.

Most of the implementation already has an owner. This PRD owns the **three gates** that decide what to build, and the **three outcomes**. The linked PRDs keep their own scope and boxes.

| Lever | Existing work | What this PRD adds |
| --- | --- | --- |
| 1. Draw and shade less | PRD-1026 (in progress, [PR #991](https://github.com/ThreeNativeHQ/threenative-engine/pull/991)), [PRD-456](../open-world/PRD-456-distant-world-cell-proxies.md), [PRD-858](../../../packages/terrain/docs/PRDs/P1/PRD-858-world-impostors-bake-on-the-owned-web-engine.md), [PRD-888](../rendering/PRD-888-a-masked-depth-prepass-pays-for-itself-on-the-forest.md), [PRD-489](../done/PRD-489-gpu-scene-occlusion-culling.md) | The Iris Xe price of the far forest, and one ruling between these routes |
| 2. Overlap the render plan | [PRD-774](stress-lab-2026-10-30/PRD-774-render-plan-off-the-main-thread.md) Phase 3, [PRD-752](PRD-752-web-games-run-in-a-worker-so-the-page-cannot-stall-them.md) | A new size reading on the heavier scene, then a go or stop |
| 3. Load faster | [PRD-998](../../../packages/terrain/docs/PRDs/P1/PRD-998-the-strata-forest-loads-in-under-five-seconds.md), [PRD-745](../open-world/PRD-745-a-web-game-is-playable-in-ten-seconds-at-twenty-megabits.md), [PRD-962](../asset-loading-performance/PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md) | One time budget for the forest on a slow link |

### What was measured

**Lever 1.**
- Shadow culling ([PRD-978](../done/PRD-978-stresslab-extended-60-30-fps.md)) gave +75% FPS on Iris Xe. The frame is still GPU-limited there: 22.4 ms, of which post and other passes are 10.2, the main pass 8.4 and shadows 3.75 (2026-12-16).
- PRD-888 hid one group at a time in the forest on the RTX 2080 (2026-11-14). The `far` and `horizon` props cost 23.7 ms of a 36.9 ms scene pass at `vista`. Later work cut that frame, so the price is stale.
- **Triangles were not the cost there.** A cut from 16.8 M to 6.6 M changed GPU time by zero. The cost followed the fragments shaded.
- **Occlusion culling is not the first choice.** PRD-489 built it and measured a median of 1.3% culled triangles in Machinefall. The forest was not measured. The code is on `feat/prd489-cull`.

**Lever 2.**
- On the RTX 2080, `?stress&systems&extended` read 4.0–4.9 ms of update, then 4.4 ms of render plan, in series, in a 14.1–17.7 ms frame. That reading is diagnostic: the host load was 15 to 50.
- The shorter of the two terms sets the ceiling, so it is about 4 ms. PRD-1026 parked this work at "2 to 3 ms", a figure from the lighter `?stress` scene.
- Overlap hides CPU time and removes none. It cannot raise FPS on a GPU-limited frame, so expect no FPS gain on Iris Xe in this scene.
- PRD-774 describes `JobPool::submit` and `join` as built in a lane worktree. That worktree is gone, and neither `develop` nor the lane branch holds the code. Plan to write it again.

**Lever 3.**
- The forest cold start at 20 Mbit/s took 34.6 s on the RTX 2080, with 11.0 s of blocking asset work ([PRD-992](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md), 2026-12-20). Geometry was at most 0.45 s of it.
- With no network limit, PRD-998 reached 12.0 s. Its main cost is the spawn hold, 8.0 s.
- **Two readings disagree.** With all model images replaced by 1×1 pixels, the laptop fell from 54.4 to 23.6 s, but the RTX 2080 only from 34.6 to 33.6 s. Phase 3 explains this before anyone builds a fix.

### Validation scene

| Phase | Benefit workload | Control | Pass bar |
| --- | --- | --- | --- |
| 1 | Forest at `player`, `overview` and `vista`, 1280×720 | `?play`, few props | AC-1 |
| 2 | `?stress&systems&extended` | `?play`; and a page without cross-origin isolation, which has no workers and stays serial | AC-2 |
| 3 | Forest cold start, `--network 20000:40`, 5 runs | `minimal` kit | AC-3 |

- **Host:** the Debian laptop (Iris Xe) through `offload.sh run --sync --gpu --quiet`. Owner, 2026-12-21: no playtests, browsers or benchmarks on the desktop.
- Compare arms from one code state, at least three pairs in alternating order. Record load, temperature and `adapter.info`.
- A gain counts only above the A/A spread, with frame p95 at most 5% worse, peak memory within 5%, and a fresh visual judge at NEUTRAL or IMPROVEMENT.

## Solution

```mermaid
flowchart TD
  P0["PRD-1026 merges"] --> G1{"Gate 1: do the far props<br/>cost 2 ms or more on Iris Xe?"}
  G1 -- "fragments" --> R1["PRD-858 / PRD-888:<br/>cheaper cards and prepass"]
  G1 -- "vertices or draws" --> R2["PRD-456: cell proxies"]
  G1 -- "hidden behind terrain" --> R3["PRD-489 branch: occlusion"]
  G1 -- no --> X1["Stop, record the number"]
  G2{"Gate 2: can 1.5 ms or more<br/>overlap?"} -- yes --> S2["PRD-774 Phase 3"]
  G2 -- no --> X2["PRD-774 Phase 3 is DEFERRED"]
  G3["Gate 3: split the cold start"] --> S3["PRD-998 / PRD-745 / PRD-962:<br/>largest term first"]
```

The phases touch different systems, so separate lanes can build them at the same time. Timed runs stay serial on each host.

## Non-Goals

- A new engine, a change of scripting runtime, or more bridge-crossing cuts. Stress Lab Extended is down to about 331 crossings a frame.
- A lower default quality tier, a lower resolution or a changed look.
- A prepared mesh format (PRD-992 deferred it on measurement).

## Acceptance Criteria

- [x] AC-1 [local]: On Iris Xe, forest GPU frame p50 falls by at least 2 ms at `overview` and `vista`, and `player` is not worse. proof: three `?tnGpuPasses=1` pairs per pose on Debian, plus the judge verdict — Evidence: 2026-12-22, Debian, `intel/gen-12lp`, 1280×720, host load 2 to 4. GPU p50, three loads per arm, best of three samples in each load, ms. `player` 75.2, 75.5, 74.6 → 52.4, 51.6, 53.0. `overview` 124.1, 120.2, 122.9 → 87.4, 101.4, 87.9. `vista` 148.8, 144.2, 147.3 → 100.8, 100.2, 101.2. Medians: **-22.8, -35.0 and -46.5 ms**. Two pairs ran in both orders; the third pair joins loads from the same hour. One disturbed load per arm is left out (before 92.6 and 156.2, after 63.9 and 113.6 at `player` and `overview`). Judge: **IMPROVEMENT** in all five views, 80% confidence.
- [ ] AC-2 [local]: On `?stress&systems&extended`, CPU frame p50 falls by more than 3% and more than the A/A spread, in both orders. proof: `pnpm stress:loop fair` ABBA and BAAB on Debian — Evidence: pending.
- [x] AC-3 [local]: On Debian at 20 Mbit/s, the forest cold-start median falls by at least 40% from the Phase 3 baseline, and `minimal` stays inside its spread. proof: `pnpm bench:load --dist <dist> --network 20000:40 --runs 5 --json` for both kits — Evidence: 2026-12-22, Debian, `intel/gen-12lp`, five cold runs per arm in alternating order, host load 1 to 4. Forest median 33.1 → 19.3 s (**-41.8%**; before 32.7 to 33.7, after 18.9 to 19.3). `minimal` median 2.60 → 2.59 s (before 2.59 to 2.67, after 2.56 to 2.70). Before = `34c264aef6`, after = `a9b76c830d`, both without the later `develop` merge. The visual judge passes that build (NEUTRAL). `scripts/load-bench.ts` ran once per arm and cycle instead of `--runs 5`, so the arms alternate.

## Blocked on

- The RTX 2080 readings: the FPS gain of Phase 2 (the laptop is GPU-limited, so it shows only the CPU saving) and the forest cold start against 34.6 s. Unblocked by João, who picks a quiet window on the desktop.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Cheaper far forest | Forest kit → `packages/terrain/src/runtime/prop-world.ts` → `WorldCells` | The ledger of the PRD that Gate 1 selects | AC-1 |
| Overlapped plan | Web frame → `wasm/web_host.cpp` → `RenderDatabase::render` | The serial path stays as the reported `oneFrameThreadLag: false` override and as the path with no workers | AC-2 |
| Faster cold start | Forest kit → startup holds in `packages/core/src/startup-readiness.ts` | The ledger of the PRD that owns the largest term | AC-3 |

## Execution Phases

#### Phase 1: The far forest costs less on a small GPU
**Status:** IN PROGRESS
**Files:** set by the selected PRD
- [x] Gate 1: the Iris Xe price of the far props is known, and one route is selected under `## Decisions`. proof: `?tnGpuPasses=1` at the three poses with `strata-props:far` hidden, `strata-props:horizon` hidden, both hidden, and all shown at half resolution. Under 2 ms with both hidden: stop. A cost that falls with resolution selects PRD-858 or PRD-888. A cost that does not selects PRD-456. Select occlusion only if a would-cull reading on the forest predicts 1 ms or more after its own cost — Evidence: 2026-12-22, Debian, `intel/gen-12lp`, 1280×720, GPU p50. With both far groups hidden the frame costs more, not less: player 74 → 101 ms, overview 130 → 186, vista 144 → 173, because the trees hide a ground that costs more to shade. Half resolution: 37.5, 73.7 and 79.4 ms. No far-prop route is selected. The selected route is the ground shader (see `## Decisions`)
- [ ] The selected route is on by default in the forest kit, on web and native desktop, with its override reported. proof: the boxes of the selected PRD, plus `KIT=forest pnpm --filter strata-terrain-preview test:kit`

#### Phase 2: The render plan runs beside the game update
**Status:** NOT STARTED
**Files:** the files of PRD-774 Phase 3
- [x] Gate 2: the time that can overlap is known. It is the smaller of update p50 and the plan time that touches no GPU object. proof: `TN_FRAME_BUDGET` stages on `?stress&systems&extended`, two quiet runs, recorded in PRD-774. At 1.5 ms or more, build PRD-774 Phase 3. Below that, set it to `DEFERRED` with the number — PASS 2026-12-27, RTX 2080, three runs at load 6 to 9: at most 2.5 to 2.6 ms can overlap (update p50 3.2 to 3.4). Reading and the join-point problem: [PRD-774](stress-lab-2026-10-30/PRD-774-render-plan-off-the-main-thread.md)

#### Phase 3: The forest starts faster on a slow link
**Status:** DONE
**Files:** set by the PRD that owns the largest term
- [x] Gate 3: one table splits the forest cold start into transfer, decode, each startup hold, pipeline compile and unexplained time, at 20 Mbit/s and unlimited. It explains why the image probe disagreed between hosts. proof: `pnpm bench:load --asset-trace --json` joined with `TN_STARTUP_HOLDS`, five cold runs per arm

  First table, RTX 2080 on a LOADED desktop (2026-12-22, host load 17 to 65 on 24 threads), first visit, medians in seconds. Before = develop `34c264aef6`. After = `64a3234d10`. The Debian table below is the proof of record.

  | Arm | Runs | Ready | Transfer | Decode | Compile | Holds | Unexplained | `strata-spawn` | `strata-props` |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Before, 20 Mbit/s | 5 | 39.6 | 22.9 | 0.1 | 3.5 | 11.7 | 1.4 | 21.8 | 15.1 |
  | After, 20 Mbit/s | 5 | 23.6 | 11.2 | 0.1 | 3.1 | 6.8 | 1.5 | 13.5 | 9.1 |
  | Before, unlimited | 5 | 26.0 | 0.9 | 1.8 | 5.9 | 15.2 | 2.2 | 18.2 | 8.6 |
  | After, unlimited | 4 | 15.7 | 0.5 | 3.9 | 3.9 | 5.7 | 1.7 | 8.7 | 4.4 |

  `Holds` counts only the time that no other column claims. The last two columns are the full length of each hold, so they overlap the others. Each column is its own median, so a row does not add up to `Ready`.

  At 20 Mbit/s all five pairs were faster, by 33% to 50%. Transfer is the largest term there: the body bytes fell from 54.0 MB to 25.9 MB.

  RTX half of the host disagreement: the image probe removed only 3.8 MB, about 1.5 s at 20 Mbit/s, which fits 34.6 → 33.6 s.

  The held warm-up took 3.0 to 3.2 s on the RTX in all four traced loads (two per arm, unlimited link): one main-thread task of 1.4 to 1.8 s first, then a wait of about 1.1 to 1.6 s for the last 50 to 57 asynchronous pipelines. On Iris Xe it reached its cap of about 5 s.

  Visual judge, 2026-12-22, fresh read-only agent, five views, two loads per arm: **REGRESSION**. Four views are NEUTRAL. At view `v1` the near grass is brighter and fuller: mean RGB rows 500 to 620 went from (46, 69, 19) to (58, 89, 27), the same in both loads. The settled instance counts match, so no plant is missing or added by count. The load gain of that build does not count.

  Cause, proven on Iris Xe: the renderer converts alpha-tested foliage to alpha-to-coverage only during the warm-up. The props that now stream later arrived after it, so their grass kept hard edges. One flag in the built bundle restored the old brightness in 14 of 14 shots (68 to 69, old build 68, broken build 88).

  An engine-wide fix (`d695e5fdc5`) was judged **REGRESSION** at `v4`: it also softened grass that has always arrived late, and bright-green pixels on the front hill fell from 31.9% to 18.7%. It is reverted. The replacement (`a9b76c830d`) changes only the props that this PRD split off.

  Second defect in the same split, fixed in `56187a6a38`: after a jump to `v1` 3 s after the reveal, the grass was complete after 14 and 17 s before the split and up to 40 s after it. It is now complete after 9 s in both loads.

  Visual judge, 2026-12-22, build `a9b76c830d`, fresh read-only agent, Iris Xe, five views, two loads per arm, 25 s settle: **NEUTRAL** in all five views, confidence medium. The sky is not visibly softer. Stills do not cover shimmer, pop-in or the first 25 s. Run-to-run difference is larger in the new build (for example 6.4 against 2.8 at `v1`), on moving foliage. The judge suspects the wind phase, unverified.

  Debian table, Iris Xe, 2026-12-22, load 1 to 4, first visit, medians of five runs in seconds. Before = `34c264aef6`. After = `a9b76c830d`.

  | Arm | Ready | Transfer | Decode | Compile | Holds | Unexplained | `strata-spawn` | `strata-props` | Body MB |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Before, 20 Mbit/s | 33.1 | 22.4 | 0.1 | 2.7 | 6.8 | 0.9 | 16.6 | 12.7 | 54.0 |
  | After, 20 Mbit/s | 19.3 | 12.4 | 0.1 | 2.8 | 3.3 | 0.9 | 11.6 | 8.3 | 28.1 |
  | Before, unlimited | 11.6 | 0.5 | 0.9 | 3.1 | 6.2 | 1.0 | 7.8 | 4.0 | 54.0 |
  | After, unlimited | 10.9 | 0.4 | 1.6 | 2.9 | 5.1 | 0.8 | 6.7 | 2.8 | 39.8 |

  The gain comes from the slow link: with no limit it is 6%, inside the spread of the old build (11.0 to 13.3 s). The deferred props load under the cover, so a fast link fetches them before the reveal and counts more bytes.
  The host disagreement is explained. Three alternating pairs on the quiet Debian laptop (2026-12-22, load 2 to 3) with all model images replaced by 1×1 pixels: 33.2 → 31.7 s, 54.0 → 50.2 MB. That is the same 1.6 s that the RTX 2080 showed, and it is the transfer time of 3.8 MB. The older laptop pair (54.4 → 23.6 s) does not reproduce. Its first value matches single runs on a loaded laptop (49.5 and 61.8 s), where the hold for the spawn area took 31 to 42 s because the loader admitted a fixed amount of work per frame at about 9 fps. So the old pair compared two host loads, not two image sets. This last step is an inference: the load of the old pair was not recorded. Images are not the lever.
- [x] The largest term is cut in the PRD that owns it: startup holds in PRD-998, bytes before reveal in PRD-745, boot order in PRD-962. proof: the box of that PRD, and the same table measured again — 2026-12-22: transfer is the largest term at 20 Mbit/s. It fell from 22.4 to 12.4 s (PRD-745), and the holds fell from 6.8 to 3.3 s (PRD-998). Both PRDs carry the record, and the Debian table above is the second measurement.

## Decisions

- 2026-12-21 (João): one PRD targets the three levers and links the existing work.
- 2026-12-21 (agent): occlusion culling is the last route in Gate 1, not the plan. PRD-489 measured it as too small in Machinefall.
- 2026-12-21 (agent, proposed): the bars are 2 ms (AC-1), 1.5 ms (Gate 2) and 40% (AC-3). The 40% bar sits under the 57% that the laptop image probe reached. João can change them.
- 2026-12-22 (João): "do it here". The Phase 3 and Gate 2 runs may use the desktop RTX 2080. The Debian proofs named in AC-1 to AC-3 stay as written.
- 2026-12-22 (João): finish the runs on the laptops. The desktop runs stay paused.
- 2026-12-22 (agent): the engine still draws every cutout that arrives after the warm-up with hard edges, while the same material present at startup is soft. A general fix changes how shipped games look, so it needs its own PRD and visual review. This PRD fixes only the props it split.
- 2026-12-22 (João): new goal, 120 FPS on the forest: profile with Chrome DevTools and find the levers. Phase 1 carries it. The agent reads it as the RTX 2080, 1280×720, all five fixed views, because the Iris Xe is far slower.
- 2026-12-22 (agent): Gate 1 rejects PRD-456, PRD-858 and PRD-888 as the route, because the far trees save more ground shading than they cost. The route is the forest ground shader, then the triangles of the small plants. The ground read every layer, wall projection and far rock at every pixel; `branchedMix` reads only the side that shows. The visual judge returns NEUTRAL in all five views (95% confidence).
- 2026-12-22 (João): "the vegetation dont look too realistic in terms of GI/shadows etc. They have a cardboard look effect". The crowns now take 1.2 of the sky light instead of 0.35, ferns, weeds, flowers and saplings cast shadows, and weeds darken at the base. The first judge found near flower leaves almost black and saplings too bright. Both are fixed, and the second judge returns IMPROVEMENT.
- 2026-12-22 (agent): dandelions stand up to 19% taller. The old bake appended enlarged leaf cards that inflated the measured height, so the kit drew the plant too small.
- 2026-12-22 (João): wrap up, squash to `develop`, skip CI when the local tests pass.
- 2026-12-22 (agent): the 120 FPS goal is **not met**. RTX 2080, 1280×720, one loaded run, before the bark and lighting changes: `player` 8.5 ms, `river` 9.9, `meadow-close` 11.5, `overview` 12.6, `vista` 15.0, against 8.33 ms. The next levers are the near tree bark (5,000 triangles up to 80 m, 1,264 hide the error past 40 m) and the CPU frame.
- 2026-12-22 (agent): still open in the look: flat blue tree patches on the mountain, near-black soil between meadow grass, and a black ridge at `vista`. The alpine, coastal, desert and tundra kits do not have the ground, plant or lighting changes yet.
- 2026-12-21 (agent, proposed): do the phases in the order 1, 2, 3 when only one lane is free.
