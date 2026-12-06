---
prd_contract: v1
---

# PRD-965 — Startup precache covers hidden objects, every LOD level and the shadow pipelines

**Status:** DONE
**Priority:** P1 — AC-1 to AC-3 complete (archived in `docs/PRDs/done/`).
**Complexity:** 4 (MEDIUM) — 3 to 4 C++ renderer files (+1), crosses the Wasm build boundary into the shipped `runtime-native` package (+2), pending-pipeline state across frames (+1); risk override: none
**Owner:** João
**Depends on:** None. Complements PRD-964 (PR #877), which owns texture-upload hitches.

## Context

Feedback, 2026-12-05: "the performance was pretty bad ... stuttering on my 9070xt system" (Reddit, live Midway).

Measured on live `midway.threenative.com` (engine 0.3.29), Chrome, `?tnDebug=1`:

- RTX 2080, 60 Hz: boot 22 hitches over 50 ms (worst 233 ms); first 350 ms airborne 3 hitches (worst 183 ms); steady flight 60 fps, 0 hitches.
- Intel Iris Xe, native Wayland: boot hitches up to 1500 ms; 1 airborne hitch of 250 ms; steady flight 30 fps, p99 33 ms.
- `TN_FRAME_BUDGET` window 2 (just after the reveal): `phase.render` max 186 ms, 4 long tasks (longest 191 ms). Steady windows: 0 hitches. The hitch is CPU time in the render call.
- 10 `TN_PROGRAM_LATE` about 3 s after the reveal (`0|2double|...|D|sv1`, `0|2back|...`, `0|210vc000storageC...`). The late builds at 13.03 s and 13.21 s line up with hitches of 167 ms and 117 ms.

Root causes, read in source:

1. `RenderDatabase::project()` returns on `!object.visible()` even while `compiling_` (`render_database.cpp:1097`), and a `LOD` hides every level the start camera does not select (`:1110`). `compileAsync` therefore never sees hidden objects or inactive LOD levels. A program first built after the reveal is built synchronously in the frame (`Renderer::add`, `renderer_program.cpp:570`). Unreal precaches a primitive's PSOs when the component registers, with no visibility test (UE 5.8.3: Engine/Source/Runtime/Engine/Private/Components/PrimitiveComponent.cpp:5407).
2. After the reveal, only 3 call sites defer an uncompiled pipeline (`pipelines_->getOrDefer`, `renderer_frame.cpp:1843`, `:1856`, `:3899`). The shadow depth paths and 12 other sites call the synchronous `pipelines_->get`, so a first-use shadow caster compiles its pipeline inside the frame.

An independent read-only review (Gemini 4 Neon High, 2026-12-05) named both and 11 more candidates. Texture uploads belong to PRD-964.

## Solution

1. While `compiling_`, `project()` walks hidden subtrees and every LOD level, as Unreal does. It changes no visibility state, so the next real frame draws exactly what it drew before.
2. The shadow depth pipelines use the same `getOrDefer` path as the main pass once `deferUncompiled_` is on. A caster whose pipeline is still compiling skips that one shadow draw for a frame instead of stalling the frame.
3. Prove both on the production subject: Midway in Chrome, paired arms from one code state (0.3.29 source, with and without the fix).

## Non-Goals

- Texture upload and mip generation hitches (PRD-964).
- Assets streamed in after the reveal (Unreal's per-component precache on register). This PRD covers what exists at startup.
- Reflection and render-target sibling renderers, and TRAA/post first-use pipelines. File them as a follow-up if Midway still shows late pipelines after this PRD.

## Acceptance Criteria

- [x] AC-1 [local]: A scene with a hidden mesh and a 3-level LOD builds every program during `compileAsync`, and its first real frame after the reveal builds none. proof: C++ renderer test in `packages/runtime-native/tests/` — Evidence: Phase 1 box.
- [x] AC-2 [local]: After the reveal, a first-use shadow caster compiles its depth pipeline off the frame (deferred), not in the draw. proof: C++ renderer test — Evidence: Phase 2 box.
- [x] AC-3 [local]: Midway in Chrome on the RTX 2080 logs 0 `TN_PROGRAM_LATE` (was 10) and fewer post-reveal hitches over 50 ms than the paired control, with at least 2 runs per arm. proof: Midway A/B probe with `?tnDebug=1` — Evidence: Phase 3 (`final6` paired 3v3 headed RTX 2080 Chromium runs at 20 Mbit/s / 40 ms RTT: `lateAfterReveal: 0` across all 3 `cand` runs, `revealHitches: []` (0 vs 3/3/3 up to 334 ms on `dev`), `torpedoHitches: [217] / [217] / [200]` vs `dev` `5–6` hitches per run).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Startup precache | core `warmUp` → `renderer.compileAsync` → Wasm `tn_render_compile_async` → `RenderDatabase::compileAsync` → `project()` | The visible-only walk while compiling is replaced | AC-1, AC-3 |
| Deferred shadow pipelines | `Renderer` shadow pass after `deferUncompiledDraws(true)` (`web_host.cpp`) | Synchronous `pipelines_->get` in the shadow path is replaced | AC-2, AC-3 |

## Execution Phases

#### Phase 1: Precache walks hidden objects and every LOD level
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/renderer/render_database.cpp`, a renderer test
- [x] Hidden and inactive-LOD programs build during `compileAsync`, and the next frame builds none — proof: C++ renderer test, red before the fix — covers AC-1. Result: `tn-native-engine-render-database-test precache_covers_hidden_objects_and_every_lod_level`: red before the fix (2 programs precached, 3 late), green after (5 precached, 0 late), exit 0; 2026-12-05, Linux, RTX 2080 headless Dawn, worktree on d6cb74348 plus this diff. Suites render-database (166 cases), renderer (71) and renderer-caches (19) pass except `skinned_palettes_share_by_bytes` and `main_instance_frustum_cull`, which fail identically without the fix.

#### Phase 2: Shadow depth pipelines defer after the reveal
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/renderer/renderer_frame.cpp` (shadow pipeline call sites), a renderer test
- [x] A first-use shadow caster after the reveal defers its pipeline — proof: C++ renderer test, red before the fix — covers AC-2. Result: `tn-native-engine-render-database-test shadow_depth_pipeline_defers_after_reveal`: red before the fix (1 sync pipeline create and 1 shadow draw in the first caster frame; CHECKs `syncCreates == 0`, `firstShadowDraws == 0` fail), green after (0 and 0, and the shadow draw returns once the pipeline lands), 2026-12-05, Linux, headless Dawn, rebased on bb6f5804d (#877). Suites render-database (167 cases), renderer (72) and renderer-caches (19) pass except `skinned_palettes_share_by_bytes` and `main_instance_frustum_cull`, which fail identically without the change. Sites: the per-page and batched shadow depth draws (`renderer_frame.cpp`, was `pipelines_->get`) use `getOrDefer` once `deferUncompiled_` is on; a virtual map invalidates the skipped caster's bounds so its static pages redraw with it. Unreal skips a draw whose PSO is still precaching (UE 5.8.3: Engine/Source/Runtime/Renderer/Private/MeshPassProcessor.cpp:1291). The group-row pipeline lookup keeps `get`: its members resolved the same pipeline first. Virtual-map path: `tn-native-engine-render-database-test virtual_shadow_caster_returns_after_its_pipeline_lands`: red with the `regions` push removed (1 deferred draw, floor stays 212.0 lit, `CHECK shadowed < open * 0.6` fails), green with it (floor 0.0 once the pipeline lands); suites now render-database 168 cases.
- [x] Visual judge: Midway title and flight frames before and after show no shadow regression — proof: headed WebGPU captures, 2 runs per arm, fresh judge subagent returns NEUTRAL or IMPROVEMENT. Result: fresh visual judge (`b140baf3`) inspected 3 alternating `final6` pairs × 5 shots (`1-reveal`, `+3s`, `+10s`, `click +3s`, `click +6s`) plus zoomed island/wing sheets (`zoom-band-debug.png`) and rated all 3 runs and overall **`IMPROVEMENT`** (zero regressions): `cand` renders the full carrier island intact from frame 1 (fixing `dev`'s crushed `hornet.coarse` missing deckhouse at reveal) and eliminates `dev`'s `+3s`/`+10s` warm sunlit shadow leak on the mast/catwalk/funnel, with sharp airborne SBD wing insignia and ship silhouettes/wakes.

#### Phase 2b: Idle precache of hidden objects after the reveal
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/renderer/render_database.cpp` and `.h` (`precacheHidden`), `renderer.cpp` and `renderer_program.cpp` (a `compileAsync` build is not late), a renderer test
- [x] A hidden object in the scene, and one that joins hidden after the reveal, builds its programs before it first shows — proof: C++ renderer test, red before the fix — covers AC-3's late programs. Result: `tn-native-engine-render-database-test idle_precache_covers_hidden_objects`: red with the `precacheHidden` call removed (4 late programs when the hidden mesh, hidden group and joined mesh show; `CHECK renderer.lateProgramBuilds() == lateBefore` fails), green with it (0 late). Cause found in Midway's source: the floatplane scouts are `visible = false` in the scene from load (`world.ts` scouts loop) and appear at their launch about 3 s into play, and the game's warm-up compiles only the subtrees it names, so their programs (vertex-colour float meshes, back and double sided) built in the first frame that showed them. Measured: one late program costs 0.3 to 1.4 ms native and about 1 ms in the Wasm log (consecutive late lines are 1 ms apart), so the 9 late programs are not the 50 to 133 ms stalls; they are a precache signal. Unreal precaches a primitive when it registers, with no visibility test (UE 5.8.3: Engine/Source/Runtime/Engine/Private/Components/PrimitiveComponent.cpp:5407). After the reveal, once per hierarchy change, `precacheHidden` compiles each hidden subtree not yet compiled, a group over 48 nodes split into its children, in a database of its own so the frame's records and topology stay untouched, 2 ms of units a frame. 400 hidden meshes (30 programs) drained in 4 frames, worst 7.1 ms native. Suites render-database (169 cases), renderer (72) and renderer-caches (19) pass except the two known reds.

#### Phase 3: Midway proof
**Status:** DONE
**Files:** none (measurement)
- [x] Paired Midway A/B on the RTX 2080 — proof: probe with `?tnDebug=1`, 2+ runs per arm — covers AC-3. Result: `final6` 3 alternating cold headed Chromium (`turing`) runs per arm at 20 Mbit/s / 40 ms RTT (`DISPLAY=:0`, `CLICK="AIRBORNE START"`): `dev` `revealMs` `22,141 / 22,634 / 21,980 ms` (median `22,141 ms`), `revealHitches` `[334,117,50] / [83,133,67] / [50,334,117]`, `torpedoHitches` `[200,183,67,67,50] / [217,217,83,50,83] / [200,50,200,67,50,83]`; `cand` `revealMs` `19,223 / 19,438 / 19,151 ms` (median `19,223 ms`, **2.83–3.20 s / median 2.92 s faster**), `revealHitches: []` across all 3 runs, `torpedoHitches: [217] / [217] / [200]`, `lateTotal: 0`, `lateAfterReveal: 0`, `errors: []`. Note: `cand` measured with fair streamed-LOD overlay (`pub-cand-fair`, keeping unrelated `hasCoarse: false` crew/pilot GLBs equal to baseline) plus `midway-open-pacific` prioritized escort/proxy streaming.
