---
prd_contract: v1
---

# PRD-1026 — Temporary chain: the most frame time for the least work

**Status:** DONE. The skinned levels stay and save 3.53 ms GPU in the stress scene. Steps 2 and 3 are reverted under their stop rules
**Priority:** P1 — a crowd still draws every character at full detail, and local exposure still costs about 2.4 ms on Iris Xe.
**Complexity:** 5 (MEDIUM) — 1–5 implementation files in the work this PRD owns (+1), a compute path with a raster fallback (+2), web Wasm and native builds (+2); risk override: none
**Owner:** João
**Depends on:** None. The linked PRDs keep their own dependencies.

**Temporary file.** This PRD sets the order and owns the local exposure work. The linked PRDs keep their own scope, boxes and proofs. When the chain ends, move this file to `docs/PRDs/done/`.

## Context

Owner, 2026-12-21: "im trying to get the most amount of performance gains from the 'least amount of work' possible". The chain therefore holds three small steps. Work with high risk, a large diff or an unproven cost is parked below.

The port order in the [Unreal feature map](../Unreal/research/unreal-visuals-and-performance-feature-map.md) dates from 2026-10-21. Most of its performance rows are shipped, or measured as too small.

Costs come from existing records. Gains are estimates, not measurements.

| Step | Work | Size of the change | Measured cost | Expected gain | Stop rule |
| --- | --- | --- | --- | --- | --- |
| 1 | [PRD-486](../open-world/PRD-486-characters-get-a-lod-chain.md), skinned characters only | Medium: admit skins in the bake, select a level at run time | 120 walkers at 13.7k triangles each take about half of a 5.3 ms scene pass (Iris Xe, `low`, 2026-11-10) | 1 to 1.6 ms GPU in a crowd, about 0 with few characters | Under 1 ms saved in the crowd: stop |
| 2 | [PRD-756](../Unreal/performance/PRD-756-the-temporal-resolve-feeds-one-shared-post-chain.md) Phase 2, history format only | Small: two textures, one pipeline target and the alpha reads in `traa.cpp` | The resolve costs 2.6 to 4.5 ms (Iris Xe, 1080p) | Up to 1 to 2 ms GPU, only where temporal AA is on | Under 1 ms saved: revert, mark `DEFERRED` |
| 3 | **This PRD:** local exposure builds its grid in compute | Medium: one kernel, plus a facade binding | The grid passes cost 1.28 ms of a 2.36 ms chain (Iris Xe, `medium`, 1080p, [PRD-741](../done/PRD-741-the-owned-engine-shades-fewer-pixels-and-its-temporal-resolve-writes-the-display-frame.md)) | 0.5 to 1 ms GPU in each game on `high` or `medium` | Under 0.5 ms saved: revert |

```mermaid
flowchart LR
  S1["1. PRD-486<br/>skinned LOD"] --> S2["2. PRD-756<br/>history format"] --> S3["3. Compute<br/>local exposure"]
  S3 -.only if the frame still misses its target.-> P["Parked work"]
```

The arrows show priority, not code dependencies. The steps touch different systems, so separate lanes can build them at the same time. Timed runs stay serial on each host.

### Parked

| Work | Why it waits |
| --- | --- |
| [PRD-774](../performance/stress-lab-2026-10-30/PRD-774-render-plan-off-the-main-thread.md) Phase 3, the render plan overlaps the next update | 2 to 3 ms CPU at best, but it is a high-risk threading change |
| [PRD-456](../open-world/PRD-456-distant-world-cell-proxies.md) cell proxies, or occlusion culling, for the forest | The forest cost dates from 2026-11-14 and later cuts changed it. Hide `strata-props:far` and `strata-props:horizon` and read the scene pass before anyone builds this |
| [PRD-914](../Unreal/performance/PRD-914-unified-base-pass-mrt-dynamic-velocity-and-traa-gpu-culling.md), the Iris Xe reading | The code is in `develop` and on by default. The reading proves a gain and adds none |
| PRD-753, PRD-754, PRD-755 | Measured below their gates |
| PRD-602, PRD-696, PRD-785 | The full clustered quarry costs 1.28 ms |

### What Unreal does (UE 5.8.3, read 2026-12-21; clean-room summary, no code copied)

- **Temporal history.** `r.TSR.History.R11G11B10` is 1 at quality levels 0 to 3 and 0 only at Cinematic. `UE 5.8.3: Engine/Config/BaseScalability.ini:55,66,77,88,99`.
- **Exposure grid.** One compute dispatch builds it. Each thread group fills histograms in group-shared memory, merges them, then writes the grid. `UE 5.8.3: Engine/Shaders/Private/PostProcessHistogram.usf:70-107,218-225`.

## Solution

**Step 1.** Build the skinned half of PRD-486 and leave its morph boxes open. The bake refuses skins at `packages/assets/src/lod/eligibility.ts:233,241`. The run-time selector takes a posed sphere built from the bones, as PRD-486 states.

**Step 2.** Change `historyColor_` in `packages/runtime-native/src/engine/renderer/post/traa.cpp:518-519` from `RGBA16Float` to `RG11B10Ufloat`. The shader reads history alpha today, so take alpha from the current frame. Keep `RGBA16Float` where the adapter lacks `rg11b10ufloat-renderable`. The 16-bit math and the shared post chain of PRD-756 stay out. Only the Strata worlds turn temporal AA on: `high` sets `temporalAA: false` and `medium` inherits it (`packages/core/src/look/quality.ts:140`).

**Step 3.** `packages/core/src/look/local-exposure.ts` builds the grid with a row pass (480×576) and a column pass (480×9). A compute kernel reads each log-luminance texel once and adds it to its two bins. The grid layout, the blur and the final lookup stay the same, so the look does not change. The raster passes stay as the fallback for a renderer without compute, and the render report names the path that ran. The owned engine's shader IR has workgroup memory ([PRD-913](../done/PRD-913-owned-engine-shader-ir-gains-workgroup-memory-and-barriers.md)), but the facade catalog has no `workgroupArray` row. Try `atomicAdd` on a storage buffer first, because the catalog already has it.

### Validation scene

| Step | Benefit workload | Control | Host |
| --- | --- | --- | --- |
| 1 | StressLab `?stress&adaptive` and the PRD-486 crowd scene | `?play` (few characters) | Iris Xe |
| 2 | Strata forest with temporal AA on | Hop Garden `medium` (temporal AA off) | Iris Xe |
| 3 | Hop Garden, `medium`, 1920×1080, fixed spawn pose | Hop Garden at `low` (local exposure off) | Iris Xe |

Compare arms from one code state, at least three pairs in alternating order. Record load, temperature and `adapter.info`. A saving counts only above the run-to-run spread, with frame p95 at most 5% worse and a fresh visual judge at NEUTRAL or IMPROVEMENT.

## Non-Goals

- A change to the look, the default tiers or the temporal AA default.
- Morph-target LOD, bone reduction and anything in the parked table.

## Acceptance Criteria

- [x] AC-1 [local]: On Iris Xe, `?stress&adaptive` GPU p50 falls by at least 1 ms from the chain's start commit to its end commit, and `?play` stays within 5%. proof: `pnpm stress:loop fair` paired rows on the laptop — Evidence: 2026-12-22, Iris Xe (`intel / gen-12lp`), 1280×720, start commit `34c264aef6` against end code `c747dc6f81`, both GPU slots held. `?stress&adaptive`, eight pairs in alternating order, load 1 to 4.2: GPU p50 17.17 → 13.64 ms (**3.53 ms less**, spread 0.41 and 0.37), presented p95 17.73 → 17.65 ms, 54 → 67 fps. CPU frame p95 rises from 15.00 to 15.72 ms (+4.8%). `?play`, four pairs in alternating order: GPU p50 13.22 → 13.37 ms (**+1.1%**), presented p95 17.75 → 17.76 ms. Two earlier `?play` pairs ran while another job used the GPU (load up to 8.2) and the host stopped that attempt. With them included the change is +1.9%.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Skinned LOD | The ledger of PRD-486 | As PRD-486 states | Phase 1 |
| Smaller history | None: reverted | The `RGBA16Float` history stays | Phase 2 |
| Compute exposure grid | None: reverted | The row and grid raster passes stay | Phase 3 |

## Execution Phases

#### Phase 1: Far characters draw fewer triangles
**Status:** DONE
**Files:** the asset and core files that PRD-486 names
- [x] A skinned character gets a chain in the bake and draws its far level at run time, on web and native desktop. proof: `pnpm exec vitest run packages/assets/__tests__/lod-skinned.spec.ts packages/core/__tests__/model-lod-runtime.spec.ts`, then `crowd-lod.playtest.json` on both targets — 2026-12-22: both specs pass. `crowd-lod.playtest.json` passes in Chromium on Iris Xe and `crowd-lod-desktop.playtest.json` passes on the native desktop player on RTX 2080. Both draw 1,290,912 of 3,518,464 triangles (36.7%) with six levels in use on the web, and the desktop run fails (exit 2) with the old player.
- [x] The crowd costs at least 1 ms less GPU time on Iris Xe, with a NEUTRAL or IMPROVEMENT judge verdict. proof: three `?stress&adaptive` pairs and the judge sheets on the PR — 2026-12-22, Iris Xe (`intel / gen-12lp`): `?stress&adaptive` GPU p50 falls 3.53 ms in eight pairs (AC-1). The crowd scene falls from 6.36 to 4.25 ms in four pairs. **Judge: NEUTRAL**, from two fresh judges. The first judged four held stress poses (still, close-up, orbit, aerial), tier pinned to `high`, two runs per arm. It marked the first crowd sheets as weak, because the poses did not match and the scene had no shadows. The second judged a held-pose crowd with shadows on, 1,290,912 against 3,518,464 triangles: characters, shadows and world are all NEUTRAL, and 0.14% of the pixels differ at all. Not judged: motion, and the moment a character changes level.

#### Phase 2: The temporal history takes half the memory
**Status:** DEFERRED, reverted under its stop rule
**Files:** `packages/runtime-native/src/engine/renderer/post/traa.cpp` and its native test
- [x] The history uses `RG11B10Ufloat` where the adapter allows it and `RGBA16Float` where it does not. proof: a native ctest on both paths — 2026-12-21, NVIDIA RTX 2080: `ctest -R 'lod|abi|gltf_hierarchy|traa'` passes 129 of 129, both formats included. The narrow path without its dither fails, as it must. The code left the branch with the revert; commit `e7333b69b2` holds it.
- [x] The resolve costs at least 1 ms less on Iris Xe with a NEUTRAL or IMPROVEMENT judge verdict, or PRD-756 Phase 2 is `DEFERRED` with the number. proof: `?tnGpuPasses=1`, three pairs, recorded in PRD-756 — 2026-12-22: **DEFERRED and reverted, 0.00 ms saved.** Hop Garden `medium` with `temporalAA: true`, 1920×1080, Iris Xe (`intel / gen-12lp`), four pairs in alternating order. The `traaResolve` pass costs 2.681 ms with `RGBA16Float` and 2.686 ms with `RG11B10Ufloat` (spread 0.16 and 0.19). A probe of the created textures shows the two `rg11b10ufloat` history targets only in the new arm.

#### Phase 3: Local exposure builds its grid in compute
**Status:** DONE, reverted under its stop rule
**Files:** `packages/core/src/look/local-exposure.ts`, a facade binding in `packages/three-native/` only if `atomicAdd` does not fit, `packages/core/__tests__/local-exposure-compute.spec.ts` (new), one conformance case
- [x] The compute grid matches the raster grid within float tolerance on web and native desktop, and a renderer without compute reports and uses the raster path. proof: red-green `pnpm exec vitest run packages/core/__tests__/local-exposure-compute.spec.ts`, then `pnpm parity --only-tests local-exposure-compute` — 2026-12-21: the spec went red (3 of 4) then green (4 of 4). The conformance scene passes in Chromium on Iris Xe and on the owned desktop player on RTX 2080: largest grid error 0.0029, largest gain error 1.4e-6, all 230,400 samples counted. The desktop row passes against the Iris Xe web capture with no pixel more than one 8-bit step apart. A 1% weight error fails it. The scene ran through the lane scripts, not through `pnpm parity`, because the browser and the native host are on two machines. The kernel, its spec and its scene left the branch with the revert; commits `564d1f5dcf`, `7088bf6d7a` and `442c447d16` hold them.
- [x] The local exposure chain costs at least 0.5 ms less GPU time on Iris Xe with a NEUTRAL or IMPROVEMENT judge verdict, or the work is reverted with the number. proof: `?tnGpuPasses=1`, three pairs, and the judge sheets on the PR — 2026-12-22: **REVERTED, 0.32 ms saved.** Hop Garden `medium`, 1920×1080, Iris Xe (`intel / gen-12lp`), four pairs in alternating order, load under 4. The two raster grid passes cost 0.367 + 0.051 = 0.418 ms (spread 0.02). The compute grid costs 0.100 ms (spread 0.007). All GPU passes together cost 22.66 ms before and 22.51 ms after, inside the run-to-run spread. No visual judge ran, because the code did not stay.

## Decisions

- 2026-12-21 (João): rank by gain for the least work. The render-plan overlap, the forest gate and the PRD-914 reading left the chain for the parked table.
- 2026-12-21 (agent): step 1 covers skinned characters only. PRD-486 keeps its morph boxes and stays open after this chain.
- 2026-12-21 (agent): step 2 is a format trial. It leaves out the 16-bit math and the shared chain of PRD-756.
- 2026-12-21 (agent, proposed): the chain uses one draft PR, because the steps are one body of related work.
- 2026-12-21 (agent): the crowd scene lives in `examples/auto-lod` (`?crowdLod`, and `src/crowd-lod.ts` as the native entry), not in `examples/skinned-crowd`. That example already cooks models with baked detail levels.
- 2026-12-21 (agent): the crowd playtest found two defects that predate this chain, and both are fixed here. The owned desktop player read no baked chain, so static props and characters both drew LOD0. The level selector fell back to the current level when only the coarsest level was marginal, so 5 of 32 crowd rows held LOD0 at 90 to 107 m. The desktop crowd now draws 1,290,912 of 3,518,464 triangles (37%).
- 2026-12-21 (agent): follow-up, not fixed here. Mesh quantization moves a rigid model's scale into its node, and the runtime then multiplies the baked error by that scale again. Models larger than 2 m keep too much detail and smaller ones lose too much. `lod-far-desktop.playtest.json` shows it: the hull passes at 368 triangles, and the cards stay at 2,400 because their error reads 0.87 px where 0.77 px is correct. Skinned models are not affected. The correction moves the detail of every quantized prop, so it needs its own change and judge.
- 2026-12-22 (agent): Phase 3 is reverted under its stop rule. The estimate came from PRD-741, where the grid passes cost 1.28 ms. They cost 0.42 ms now, so even a free grid could not save 0.5 ms. The Phase 3 cost box now names the revert as an outcome, as the stop rule in the step table already did.
- 2026-12-22 (agent): Phase 2 was measured in Hop Garden with `temporalAA: true`, not in the Strata forest. The owned engine drops the forest's `?on=traa` stage (`TN_NATIVE_UNSUPPORTED_VELOCITY`), so a first forest run compared two frames without temporal AA and proves nothing. Hop Garden runs the engine's own resolve.
- 2026-12-22 (agent): Phase 2 is reverted under its stop rule. The format halves the history memory and saves no time on Iris Xe, so memory traffic of the history is not what sets the resolve cost.
- 2026-12-22 (agent): the judge crowd is a capture-only copy of `examples/auto-lod` with a held animation and a shadow light. It is not in the repository, because the shipped scene keeps its animation for the playtest and the timing.
- 2026-12-22 (agent): this branch also clears `develop` reds that blocked its checks. The wait test names the ScriptW waits of #987. The template exporter accepts `SinglePassDenoiseNode` from the r188 patch. The 108 r188 render goldens are recorded on NVIDIA again, because #996 recorded them on Intel, where flat areas round one level differently and 29 native coverage tests failed. The native coverage report is regenerated.
- 2026-12-22 (agent): still red, not required: the ScriptW census. Midway holds its loading cover for cockpit pipelines, at one batch per presented frame. A frame costs about 5 s on a CPU driver, so the 45 s hold expires. Two loop changes were tried and reverted: the unchanged player reached the game after 88 s, and the changed one was still loading after 300 s.
