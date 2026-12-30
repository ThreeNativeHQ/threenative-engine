# PRD-459 — Smooth streaming: one admission budget per frame, prefetched ahead of the camera

**Status:** PARTIAL
**Blocker:** Phase 1 landed in #358 (`4f9638c2e`) without updating this file; its boxes are ticked below from a 2026-10-09 run. AC-3 is measured and not met (see AC-3).
**Priority:** P1 — Open: AC-3 pipelines still compile on streamed batches, prefetch has no spec, and the measured frame gate (Phase 3) is unrun.
**Complexity:** 6 (MEDIUM); risk override: none. About 8 implementation files across `core` and `playtest`, one new per-frame budget, and an admission queue that resumes across frames.
**Owner:** lane smooth-by-default (drafted by Claude, 2026-09-26)
**Depends on:** None. Landed prerequisites, already on `feat/world-cells-scatter-lod`: `aded4a85a` (per-instance package `lods` + rebuild skip and the `rebuildsPerUpdate` cap) and `f7164f850` (terrain seam/LOD thrash that cost ~39 ms/frame).

## Context

Machinefall's map-walk playtest (flyover at 60 m/s, RTX Turing WebGPU) is the measured case: a 2 km
package of 218 assets and 128,233 placements over 256 cells of 128 m, streamed with 25 resident
cells at ring 2. Loads never fail — **the hitch is admission cost, not streaming**:

| Window | Frame time |
| --- | --- |
| Steady, nothing streaming | ~10 ms |
| Whole walk, p95 | 92 ms |
| Windows while cells stream in, p95 | 50–200 ms |
| Worst single frame | ~700 ms |

Three of the four admission paths have no time ceiling at all. Verified in this tree:

| Cost | Where | Bounded by |
| --- | --- | --- |
| Model loads | `ModelLoadLimiter` — `packages/core/src/world-cells.ts:360`, default 6 (`:490`, `packages/core/src/streaming.ts:132`) | loads in flight |
| Chunk attach | `addInSlices` — `packages/core/src/world-cells.ts:997`, 8 ms/slice unless the game gives `sliceSize` (`packages/core/src/streaming.ts:131`) | elapsed time, not objects |
| Cell-asset batch build | `#buildBatch` — `packages/core/src/world-cells.ts:825`: one `InstancedBatch` per level (`:835`), a synchronous pass over **every** placement in the run (`:837`), `build()` in the same call (`:859`) | nothing |
| `InstancedBatch.build` | `packages/core/src/instanced-batch.ts:173`: `new InstancedMesh` (`:178`), one `setMatrixAt` per instance (`:180`), `needsUpdate` (`:183`), `computeBoundingSphere` (`:188`) | nothing |
| Refilter | `#updateMaxDistance` — `packages/core/src/world-cells.ts:936` | `rebuildsPerUpdate`, a count (16 by default, `:485`) |
| Terrain tile + collider admission | `packages/core/src/world-tiles.ts:1700`: every level built (`:1707`), `LOD` assembled (`:1714`), the game's `createCollider` called for **every** resident tile (`:1724`) | nothing |
| GLB parse / KTX2 transcode | inside `assets.model` (`packages/core/src/assets.ts:917`) | loads in flight only; the cost lands on the adopting frame, `#admit` → `#acquire` (`packages/core/src/world-cells.ts:691`, `:706`) |
| First-use pipeline compile | `prewarm` (`packages/core/src/renderer.ts:67`) and `warmUpScene` (`packages/core/src/warmup.ts:798`) cover startup and transient effects; a streamed asset's material is adopted per cell long after both | nothing |

Two more reasons the same frames are expensive. The ring is centred on the follow point
(`packages/core/src/world-cells.ts:590`, `:651`), and `IWorldCellsFollow` carries a position and
nothing else (`:34`) — so a 60 m/s camera discovers each cell on the frame it needs it. And a
material first drawn by a cell that streamed in after warm-up pays its pipeline creation on that
frame, which is what the census in `packages/core/src/pipeline-census.ts` exists to attribute.

## Solution

One millisecond budget per frame, shared by every admission path, plus a stream centre that leads
the camera and a warm-up that runs before the first draw.

1. **A shared admission budget.** `WorldCells.update` opens one budget per call from
   `admissionBudgetMs` (default 2) and every admission path draws on it: batch builds, refilters,
   terrain tile + collider creation, chunk attach, and the first draw of a newly attached batch
   (the GPU upload). Work that does not fit is left in a per-cell queue and resumed on the next
   `update`; nothing is dropped, and `stats()` reports the backlog, the deferred count and the
   milliseconds spent. `TerrainTiles.process` takes the same budget as an optional argument, so a
   tile it could not afford is simply not admitted this pass — the `wanted` scan is already
   re-run every step (`packages/core/src/world-tiles.ts:1505`).
2. **Prefetch ahead of the motion.** Landed as `prefetchSeconds` (default 1.5 s, lead capped at three
   quarters of the ring, `packages/core/src/world-cells.ts:470-475`). The stream centre is
   `follow.position + velocity × prefetchSeconds`, with velocity measured from successive follow positions and smoothed; a
   stationary follow point yields no lookahead and costs nothing. Residency, the refilter gates
   and the terrain follow point all read the same centre, so the budget, the ring and the terrain
   cannot disagree about where the player will be.
3. **Warm the pipelines a streamed material needs.** On adopting an asset, the shared
   `prewarm` is called for its levels' surfaces once per asset (refcounted with the asset, not per
   cell), so the first frame that draws the batch finds its pipeline in the cache.

```mermaid
flowchart LR
  U["update() — one budget per frame"] --> A["batch build / refilter"]
  U --> T["tile + collider admission (TerrainTiles)"]
  U --> C["chunk attach"]
  U --> G["first draw of a new batch (GPU upload)"]
  X["deferred work"] -->|next update| U
  P["stream centre = follow + velocity x lookahead"] --> U
  W["prewarm on asset adopt"] --> G
```

4. **Texture uploads pay from the same budget.** `packages/core/src/profiling/FrameCounters.ts:16`
   states that texture uploads are not counted, so a cell that arrives with many new textures
   uploads them all on its first draw, outside the budget. Unreal amortizes this. Its texture
   streamer can cap how many 2D textures move from CPU to GPU memory per frame
   (`r.Streaming.AmortizeCPUToGPUCopy` with `r.Streaming.MaxNumTexturesToStreamPerFrame`,
   UE 5.8.3 `Engine/Source/Runtime/Engine/Private/Streaming/StreamingManagerTexture.cpp:1645-1656`).
   The lowest texture tier turns the cap on at one texture per frame
   (`Engine/Config/BaseScalability.ini:740-744`). Here the budget already measures milliseconds, so
   no count cap is needed. On adoption, each new texture is uploaded through three's
   `renderer.initTexture` (three 0.185.1 `Renderer.js:2921`) as one admission unit charged to the
   frame's budget, and the upload bytes are counted. A texture the budget cannot afford waits for
   the next `update`, and its batch is not attached until its textures are resident.

**Non-goals:** ring size, `maxDistance` and `lods` semantics; anything about how a cell looks;
AutoLOD, GPU-driven culling or impostors (see the folder README's *Later* list); and any
performance claim for the private 2 km map, whose own PRD owns that run.

**Risks:**
- A budget can starve: a player who outruns the backlog sees cells arrive late. The backlog count
  in `stats()` is the honest signal, and the pressure caps still refuse rather than queue forever.
- Deriving velocity from successive follow positions is wrong for a teleporting follow target; the
  derived speed is clamped to a sane maximum per update and an explicit override exists.
- Mobile does not transcode compressed textures at all
  (`packages/runtime-native/AGENTS.md:88`), so the parse cost this PRD slices is smaller there and
  no mobile frame claim is made without a device run.

## Acceptance Criteria

- [x] AC-1 [local; actor: agent]: with a deliberately slow unit of admission work, no `update` spends more than `admissionBudgetMs` plus one unit, the deferred work is admitted on later frames, and `stats()` reports the backlog and the milliseconds spent — proof: `pnpm --filter @threenative/core test world-cells-admission` — Evidence: 2026-10-09, `develop` `1fef8d137`: `world-cells-admission.spec.ts` 9/9 pass — the budget-plus-one-unit ceiling, the deferred admission on later updates and the `spentMs`/`deferred`/`backlog` report are each a named case.
- [ ] AC-2 [local; actor: agent]: a scripted constant-velocity follow path admits cells before the follow point reaches them, and a stationary follow point admits nothing ahead of itself — proof: `pnpm --filter @threenative/core test world-cells-prefetch` — Evidence: pending.
- [ ] AC-3 [local; actor: agent]: a streamed asset's pipelines are created before the first frame that draws its batch; the pipeline census records no creation attributable to a streamed batch after warm-up — proof: `pnpm --filter @threenative/core test world-cells-admission` plus `pnpm --filter abyss-framework playtest:world` — Evidence: **measured 2026-10-04, not met.** The Machinefall map-walk census carries **8** creations attributable to a streamed batch after `startup.compileSettledMs` in each of 5 runs on `origin/develop` (7 main pass, 1 shadow caster half; device service 1.1–1.6 ms). They are `#dressGpu`'s fresh objects: a key dressed after the prewarm gate cannot be re-dressed in place, so its first draw builds the node. `TN_WORLD_PREWARM shadowPrewarmed=0 castersUnbuilt=182` says the same about the prewarm — three's `getDrawParameters()` returns `null` at `count === 0`, so a prewarmed empty batch is never submitted and its "wait for a draw" plan cannot build anything. Two attempts to close it with the engine's `compileAsync` seam both failed on the walk itself: deferring the swap to the compile hangs a live renderer (900 s timeout, `.afk/scratch/walk-a7-r2-1`), and doing it behind the loading gate serialises ~200 key compiles behind `prewarmed` and does the same (`walk-a7b-r2-1`, aborted at 10 min). AC-3 needs a preparation seam that does not borrow the renderer's frame, which is [PRD-387](../performance/critical/PRD-387-shader-variants-are-prepared-off-frame-and-bounded.md)'s open Phase 1; see the runbook's "Where we stand".
- [ ] AC-4 [local; actor: agent]: the `world-flythrough` playtest holds frame p95 ≤ 16.7 ms and max frame ≤ 33 ms while cells stream, on the dev machine's named WebGPU adapter — proof: `node packages/playtest/dist/runner/cli.js examples/abyss-framework/playtests/world-flythrough.playtest.json --url … --browser-recipe webgpu` — Evidence: pending.
- [ ] AC-5 [local; actor: agent]: the same run keeps its residency assertions and reports 0 failed loads, with the new `maxFrameMs` performance key failing when the ceiling is exceeded (red control at 1 ms) — proof: `pnpm --filter @threenative/core test` + the playtest above — Evidence: pending.
- [ ] AC-6 [local; actor: agent; needs a built desktop host]: the same scenario runs `--target desktop` with matching residency counts and 0 failures; the frame ceiling is not claimed for the native lane — proof: `node packages/playtest/dist/runner/cli.js examples/abyss-framework/playtests/world-flythrough.desktop.playtest.json --target desktop --executable <pkg>` — Evidence: pending.
- [x] AC-7 [local; actor: agent]: after the start, a presented gap over 50 ms gives one `TN_FRAME_HITCH` report that names the work, its object, its size and the function that started it, at most one report per second; time that nothing measured stays `unsampled` — proof: `pnpm exec vitest run packages/core/__tests__/freeze-log.spec.ts packages/core/__tests__/frame-hitch-cause.spec.ts` — Evidence: 2026-12-29 on `develop` plus this branch: both files pass.
- [ ] AC-8 [local; actor: agent; needs the NVIDIA card]: the report costs less than 0.05 ms per frame, on against off in turns, 3 runs each — proof: paired run through `tools/capture-lock.sh` — Evidence: 2026-12-28: on against off in one game does not decide (+0.14 ms, 95 % range -0.18 to +0.48). The direct count in the running game gives about 0.001 ms per normal picture (0.95 notes of 1.05 microseconds). Open until the changed proof is accepted.
- [ ] AC-9 [local; actor: agent; needs the NVIDIA card]: in an Omaha Beach test copy, at least 9 of the 10 longest freezes on the walk to Trévières name the same function and object as a CPU profile of the same run — proof: the walk plus a `.cpuprofile` — Evidence: 2026-12-27: FAILED, 6 of 9, 5 of 10 and 6 of 10. A second gate (110 ms or more, at most 1 wrong) failed too, 9 of 13. The report now lists the three largest parts and names no single culprit.
- [x] AC-10 [local; actor: agent]: a playtest can bound the largest gap (`maxFrameMs`) and the number of gaps over 50 ms (`maxFreezes`) — proof: `pnpm exec vitest run packages/playtest/__tests__` for the performance evaluator — Evidence: 2026-12-27 at `0c995de959`: `freeze-bound.spec.ts` passes.
- [ ] AC-11 [local; actor: agent]: after the start, geometry that is new to the scene goes to the GPU over several frames under one shared upload limit with textures; what the camera sees goes first, and a camera cut or a covered screen has no limit — proof: `native-engine-render-database-test` and `native-engine-geometry-cache-test` — Evidence: pending.
- [ ] AC-12 [local; actor: agent; needs the NVIDIA card]: the largest gap on the Omaha walk is smaller than on the old engine, 3 runs each in turns, and a small model does not appear later — proof: paired run plus captures — Evidence: 2026-12-28: NO GAIN for the early uploads. Two clean pairs, freezes over 50 ms: 60 against 57, then 36 against 123.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Admission budget | A game adds `WorldCells` to its scene; the loop calls `update(renderer)` once per rendered frame (`processCadence: "render"`) | Unbounded per-frame admission; `rebuildsPerUpdate` stays as a secondary count cap | AC-1, AC-4 |
| Stream centre | The same `update`, reading the same `follow` object the game already passes | Ring centred on the follow point (`world-cells.ts:590`) | AC-2 |
| Streamed-material warm-up | Asset adoption inside the same `update` path, through the existing `prewarm` export | First-use compile on the first streaming frame | AC-3 |
| `assert.performance.maxFrameMs` | Any playtest scenario JSON through `packages/playtest/src/scenario/` | New key; `maxFrameMsP95` and `maxPhaseMsP95` unchanged | AC-5 |

## Execution Phases

#### Phase 1: One shared admission budget

**Status:** DONE
**Files:** `packages/core/src/world-cells.ts` (budget, queue, `stats()`), `packages/core/src/world-tiles.ts` (optional budget argument on `process`), `packages/core/__tests__/world-cells-admission.spec.ts`.
**Implementation:** a budget object created per `update` and threaded to the terrain call; batch build, refilter and chunk attach stop at the deadline and leave a resumable queue; a deferred cell keeps its residency slot so budgets are not spent on work that will be thrown away; `stats().admission` reports `spentMs`, `deferred` and `backlog`. The clock is injectable the way `IAddInSlicesOptions.yieldFrame` already is, so the spec proves the ceiling instead of hoping.
**Verification:** `pnpm --filter @threenative/core test world-cells-admission world-cells` — AC-1, and the existing residency/cancellation suites must stay green.
- [x] budget ceiling + resumable queue, red first against an unbounded build. proof: `pnpm --filter @threenative/core test world-cells-admission` — 2026-10-09 on `develop` `1fef8d137`: `pnpm exec vitest run packages/core/__tests__/world-cells-admission.spec.ts` 9/9 pass, including "spends at most the budget plus one unit per update, however long the backlog". The red-first run happened in #358 and is not re-observed here.
- [x] terrain tile/collider admission draws on the same budget. proof: `pnpm --filter @threenative/core test world-tiles` — 2026-10-09, same revision: the admission spec's "admits terrain tiles and colliders on the same budget, and still converges" passes, and `world-terrain-tiles.spec.ts` passes 49/49.
- [x] `stats().admission` reported and the existing world suites green. proof: `pnpm --filter @threenative/core test world` — 2026-10-09, same revision: `pnpm exec vitest run packages/core/__tests__/world` 32 files, 439 passed, 2 skipped, exit 0; "reports the deferred work and the backlog while it waits, and empties both" passes.

**Checkpoint:** pending

#### Phase 2: Prefetch and warm-up

**Status:** NOT STARTED
**Files:** `packages/core/src/world-cells.ts` (stream centre, `lookaheadSeconds`, `prewarm` on adopt), `packages/core/src/renderer.ts` (only if `prewarm` cannot reach an adopted level's surface), `packages/core/__tests__/world-cells-prefetch.spec.ts`, `examples/abyss-framework/src/scenes/WorldProbe.ts` (report the new counters).
**Implementation:** measure velocity from successive follow positions with a clamp and an explicit override; one stream centre feeds residency, refilter gates and the terrain follow point; `prewarm` each asset's level surfaces once per asset.
**Verification:** `pnpm --filter @threenative/core test world-cells-prefetch` — AC-2; the census assertion in `world-cells-admission` covers AC-3.
- [ ] stream centre leads the follow point by velocity × lookahead, clamped. proof: `pnpm --filter @threenative/core test world-cells-prefetch`
  Implemented as `prefetchSeconds` (`world-cells.ts:470-475`); no spec asserts the lead yet (existing specs only set `prefetchSeconds: 0`), so this stays open until `world-cells-prefetch.spec.ts` exists and passes.
- [ ] a streamed asset's textures upload through `renderer.initTexture` as budgeted admission units, the batch attaches only after they are resident, and upload bytes are counted. proof: red-green `pnpm --filter @threenative/core test world-cells-admission`
- [ ] adopted asset surfaces prewarmed once per asset, not per cell. proof: `pnpm --filter @threenative/core test world-cells-admission`
- [ ] probe reports the new counters for the playtest. proof: `pnpm --filter abyss-framework build`

**Checkpoint:** pending

#### Phase 3: The measured gate

**Status:** NOT STARTED
**Files:** `packages/playtest/src/scenario/schema-base.ts`, `packages/playtest/src/scenario/generated-assertion-validators.ts`, `packages/playtest/src/evaluators/render-evidence.ts` (new `maxFrameMs` key), `examples/abyss-framework/playtests/world-flythrough.playtest.json`, `world-flythrough.desktop.playtest.json`.
**Implementation:** add the absolute-max frame key next to `maxFrameMsP95`, with its own red-green; set the ceilings from the measured baseline, not from the target.
**Verification:** the playtest runs below — AC-4, AC-5, AC-6.
- [ ] `assert.performance.maxFrameMs` exists, fails closed, and has a red control. proof: `pnpm --filter @threenative/playtest test`
- [ ] web run: p95 ≤ 16.7 ms, max ≤ 33 ms, 0 failures, adapter named. proof: `node packages/playtest/dist/runner/cli.js examples/abyss-framework/playtests/world-flythrough.playtest.json --url 'http://127.0.0.1:5181/?world' --browser-recipe webgpu`
- [ ] desktop-native run: matching residency, 0 failures. proof: `node packages/playtest/dist/runner/cli.js examples/abyss-framework/playtests/world-flythrough.desktop.playtest.json --target desktop --executable <pkg>`

**Checkpoint:** pending

## Smooth by default (2026-12-27, branch `feat/smooth-by-default`)

João: "we should avoid performance issues at all costs, automatically if possible", and "make sure its specific and
tells exactly where". `WorldCells` has its budget since Phase 1. These phases cover each game that loads work after the start.

Measured in Omaha Beach (loaded PC, development build, use the order only): 158 ms for the first draw of a group of new
meshes (80 ms of it in `writeBuffer`), 619 ms after a jump (275 ms in `writeTexture`), 100 to 196 ms for `mergeByMaterial`
and `InstancedModel.build` in one block. The engine reported none of them: the hitch limit is 2000 ms.

**Already shared on `develop`:** `addInSlices` and `yieldForLoading` spend one window per frame, sized from the time that
the frame left free (`packages/core/src/streaming.ts`, `noteSliceFrame`). Phase 5 covers only the work outside that window.

#### Phase 4: The engine reports each freeze and where it came from

**Status:** IN PROGRESS
**Files:** `packages/core/src/profiling/{frame-events,hitch-cause,freeze-log}.ts`, `frame-budget.ts`, `game-frame-loop.ts`, `telemetry.ts`, the C++ upload sites, `packages/create-threenative/src/{freeze-report,web-brand}.ts`, `packages/playtest/src/evaluators/render-evidence.ts`.
The report stays on this computer (owner, 2026-12-27: "keep this one local, it will be too much. make it visible for the agent doing work"). The page posts to its own dev or preview server. The server writes `.threenative/performance/freezes.jsonl` and `REPORT.md` in the checkout that serves the game.

- [x] `TN_FRAME_HITCH` is in `NON_FAULT_MARKERS`, so no freeze goes to ThreeNative. proof: `telemetry.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] A gap over 50 ms after the start is reported with its work, object, size and caller. A normal frame pays one comparison. proof: `freeze-log.spec.ts`, `frame-hitch-cause.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [ ] The engine labels its own costly work: geometry upload, texture upload, shader build, merge, instance build, projection build. proof: `freeze-log.spec.ts` and a native test
- [x] The `long-animation-frame` entries of the browser are joined to the freeze that they overlap. proof: `freeze-log.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] Steady slowness: a window of 5 s or more over the target gives its top 3 costs. proof: `freeze-log.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] A built game keeps its last 50 freezes in memory, sends nothing and shows them with `__tnFreezes()`. proof: `freeze-log.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] The local server checks address, host, origin, size and schema, maps each position to the source line, and escapes page text. proof: `freeze-report.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] `REPORT.md` has at most 10 open causes: what, where, why, fix, check. NEW, old, back and noisy are marked. proof: `freeze-report.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] The files clean themselves: 1 MB, 7 days, fixed and vanished causes leave, a foreign file survives, no symbolic link is followed. proof: `freeze-report.spec.ts` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [x] Playtest keys `maxFrameMs` and `maxFreezes`, both fail closed. proof: `pnpm --filter @threenative/playtest test` — 2026-12-27 at `0c995de959`: the spec files of this phase pass, 153 of 153 with their neighbors.
- [ ] AC-8 and AC-9 measured, and the first real Omaha report is with the manager. proof: paired runs on the NVIDIA card — 2026-12-28: both measured, AC-9 failed. The Omaha reports are with the manager.
- [ ] A fresh agent with one report and nothing else opens the right function and names the right fix, for 3 real causes. proof: three transcripts — 2026-12-27: 2 of 3, so open.
- [ ] The hook adds at most 5 lines, and only for a new or worse cause. `dev`, `build` and `playtest` print the same lines. proof: `freeze-report.spec.ts` — On hold: the naming gates failed. It needs the word of the owner.
- [ ] MCP answer, only if the fresh agent needs it.

#### Phase 5: One upload limit per frame

**Status:** NOT STARTED
- [ ] New geometry and textures after the start share one limit in C++. proof: native tests

#### Phase 6: New things are on the GPU before the camera needs them

**Status:** NOT STARTED
- [ ] New geometry outside the view goes up over several frames. In view goes first. A camera cut or a covered screen lifts the limit. proof: native tests — 2026-12-28: built and tested, but no gain in Omaha. Moved to the branch `feat/early-uploads` (`b07253107f`).
- [ ] A small model does not appear later (control). proof: native test and Omaha captures

#### Phase 7: Merge and instance builds in slices

**Status:** DONE
- [x] `mergeByMaterial` and `InstancedModel.build` have a form that yields to the loading window. proof: core tests — 2026-12-29: `merge-parts.spec.ts` passes for `mergeByMaterialAsync` and `InstancedModel.buildAsync`. No game uses them yet, so a gain in a game is not measured.
