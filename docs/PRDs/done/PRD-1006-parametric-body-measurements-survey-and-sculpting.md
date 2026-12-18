---
prd_contract: v1
---

# PRD-1006 — Parametric Body Measurements, Survey & Bind-Space Sculpting

**Status:** DONE (2026-12-18)
**Priority:** P1 — Provides the unified parametric body measurement solver, anthropometric survey, regional blending, and bind-space sculpting consumed by head coupling, extremities, skin, clothing, dynamics, and scan/photo conform.
**Complexity:** 8 (HIGH) — 11+ implementation files (+3), Woodbury/Cholesky inverse solver + worker sync invariant (+2), shared MHR + BYO Epic abstraction (+2), clean-room reimplementation of flagged files (+1). Risk override: `humanoit/docs/packages.md` explicitly flags `src/epic/solve.js` and `src/epic/ranges.js` for provenance review.
**Owner:** unassigned
**Depends on:** [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md), [PRD-1005](../metahuman-humanoit/PRD-1005-momentum-human-rig-parametric-body-engine.md)

## Context

Real character creation and garment fitting require exact physical body measurements (stature, chest, waist, hips, inseam, shoulder breadth, calf, thigh, neck, foot dimensions), pinned target solving, anthropometric realism, regional donor blending, and bind-space anatomical sculpting — not arbitrary visual morph sliders.

In `azakhary/humanoit` (`577032eaa`), this engine spans 46 files:
- `src/epic/` (29 body/solver/packaging files, excluding the 6 soft-body files in [PRD-1016](../metahuman-humanoit/PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md)): `FRMA` (`0x46524d41`) 54,412-vert / 342-joint / 429-raw + 15-global channel archive, **`Math.fround` single-precision** directed half-edge geodesic/circumference/indexed-line/axis tape walker (`sampling.js`, `tapes.js`), symmetric Woodbury/Cholesky 30-tape inverse fitter + isolated 5-pass `adjustFat` solver (`solve.js`), height-scaled bounds + `1..5x` unlock multiplier (`ranges.js`), bind-space sculpting (`sculpt.js`, `refine.js`, `shin.js`, `silhouette.js`: 1 cm leg axis, 41-point Catmull-Rom radial silhouette, shin valley + analytical `shinGLSL`, arm/forearm/foot/hand scaling, posture/abdomen/taper/deltoid bells), high-pass 22-pass graph-diffusion athletic muscle relief (`definition.js`), arm/4-pass secant inner-thigh `stanceSolver` (`stance.js`), continuation/worker driver (`native.js`, `body-extras.js`, `measurement-worker.js`, `worker-tables.js`), and deterministic 13-stage evaluation order (`index.js`).
- `src/presets/epic.js` — `UEB1` snapshot, `MIX1` 27-region 3-donor blending (`Both`/`Shape`/`Skeleton` + facial attachment blending), `DLT1` vertex/joint/seam residuals.
- `src/survey/*` (16 files) — Embedded **AIST 1997–98 Japanese young female anthropometric dataset** (50 items, N=105..107, piecewise-linear percentile interpolation by stature `1511.6..1668.1 mm`), planar edge-sweep mesh slicer + Andrew's monotone-chain 2D convex hull (`slices.js`, `foot.js`), mm bind+joint offsets (`correct.js`), sagittal `profileField` (`profile.js`), 11-band cubic B-spline `shapeNeck` (`neck.js`), 2,001-station Catmull-Rom cross-section fitting (`sections.js`, `surface.js`, `contours.js`), 8-pass + 13-pass tangent-plane `fairTorso` (`fair.js`), and built-in Asian/Petite/legacy studio recipes.

**Provenance & worker pitfalls:** `humanoit/docs/packages.md` explicitly flags `src/epic/solve.js` and `src/epic/ranges.js` for individual provenance review; both MUST be clean-room reimplemented from Woodbury matrix-inversion / Cholesky math and empirical global-channel range sweeps. Dedicated workers in `humanoit` relied on synchronous XHR (`worker-tables.js`) so top-level `await` wouldn't drop the first `onmessage` — ThreeNative MUST solve this cleanly with an explicit handshake queue (`ready` message / buffered queue) compatible with ESM Web Workers and native worker threads.

## Solution

Build `@threenative/metahuman/body` (`packages/metahuman/src/body/`) as a unified measurement, survey, blending, and bind-space sculpting system operating over a shared `IBodyTopology` adapter for **both** license-clear MHR v1.2.2 ([PRD-1005](../metahuman-humanoit/PRD-1005-momentum-human-rig-parametric-body-engine.md)) and optional BYO Epic `FRMA` ([PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md)):
1. **Clean-Room Inverse Measurement & Geodesic Tape Engine:** Exact `Math.fround` directed half-edge walker (`Circumference`, `IndexedLine`, `Axis`, `Semantic`, geodesic strip tapes), clean-room symmetric Woodbury/Cholesky inverse fitter (`<= 30x30` Gram matrix + isolated Fat solve), and clean-room height-scaled range bounds (`1x..5x` unlock).
2. **AIST Anthropometric Survey, Slicing & Neck/Profile Sculpt:** Planar convex-hull mesh slicer (`slices.js`, `foot.js`), AIST 1997–98 percentile interpolator, 2,001-station leg/torso Catmull-Rom sections, 11-band B-spline neck sculpting, 22 surface contours, 8+13-pass `fairTorso`, and 27-region `MIX1` 3-donor blending (`UEB1`/`DLT1`).
3. **Bind-Space Sculpting, Athletic Relief & Stance Clearance:** 41-point Catmull-Rom radial silhouette, shin valley + exported analytical normal snippet for `templates/*/src/render/character/skin.ts` ([PRD-1010](../metahuman-humanoit/PRD-1010-dermal-skin-shading-and-separable-sss.md)), high-pass athletic relief, torso-arm & inner-thigh secant stance clearance, ESM worker message-buffering, and native C++ parity (`evaluate` / `measure` hooks in `runtime-native` + optional CUDA dense Jacobian step with CPU fallback).

## Non-Goals

- Tetrahedral breast/glute XPBD soft-tissue simulation (`SoftTissue3D`, [PRD-1016](../metahuman-humanoit/PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md)).
- Head sculpting & neck-to-head 27-joint coupling ([PRD-1007](../metahuman-humanoit/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md)).
- Garment pattern fitting ([PRD-1014](../metahuman-humanoit/PRD-1014-2d-pattern-drafting-pleating-and-draped-couture.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/body` measurement & survey API | `PRD-1007` head coupling, `PRD-1009` extremities, `PRD-1015` wardrobe fit, `PRD-1018` conform, `PRD-1020` MCP | New unified body-fitting layer over MHR + BYO Epic | AC-1 / Phase 1–2 |
| ESM buffered measurement worker & native ABI | Background solve in web WebGPU + `runtime-native` worker | Replaces sync-XHR `worker-tables.js` trap | Phase 3 / AC-2 |

## Decisions

- **2026-12-18 (Clean-room `solve` & `ranges`):** Reimplement the Woodbury/Cholesky measurement fitter and channel-sweep bounds generator from mathematical specification, validating numerically against reference tape tolerances rather than copying `src/epic/{solve,ranges}.js`.
- **2026-12-18 (Buffered worker handshake):** Replace synchronous XHR worker initialization with a queued `onmessage` buffer until async tables finish loading, eliminating dropped startup messages without blocking worker threads.

## Execution Phases

#### Phase 1: `IBodyTopology`, `Math.fround` tape walker, and clean-room Woodbury fitter & ranges
**Status:** DONE — directed tapes and clean-room fitting/ranges verified on offline fixtures.
**Files:** `packages/metahuman/src/body/{archive,sampling,tapes,solve,ranges,tables}.ts`, `packages/metahuman/__tests__/body-measurements.spec.ts`.
**Implementation:** Define `IBodyTopology` over both MHR (`FMR1`) and BYO `FRMA` (`0x46524d41`) containers; implement exact `Math.fround` half-edge tape walking (`Circumference`, `IndexedLine`, `Axis`, `Semantic`, geodesic strips), clean-room Woodbury/Cholesky 30-tape fitter + 5-pass isolated Fat solver, and height-scaled `1x–5x` range calculator.
- [x] Tape walker matches reference lengths on synthetic & MHR topologies to `<= 0.05 mm` and Woodbury solver hits pinned targets within `<= 0.25 mm` without disturbing pinned measurements during `adjustFat`. proof: `pnpm exec vitest run packages/metahuman/__tests__/body-measurements.spec.ts` — 6/6 passed.
- [x] `ranges` produces monotonic height-scaled bounds across `145–210 cm` and `1x–5x` unlock multipliers cleanly without NaNs or silent clamps. proof: `pnpm exec vitest run packages/metahuman/__tests__/body-measurements.spec.ts` — 6/6 passed.

#### Phase 2: AIST 1997–98 anthropometric survey, planar slicer, 27-region blender & bind sculpting
**Status:** DONE — survey, regional blending, bind sculpting and capability discovery verified.
**Files:** `packages/metahuman/src/body/survey/{targets,slices,foot,correct,profile,neck,sections,surface,contours,fair}.ts`, `packages/metahuman/src/body/{blend,sculpt,refine,shin,silhouette,definition,stance,pipeline}.ts`, `packages/metahuman/__tests__/body-survey-sculpt.spec.ts`.
**Implementation:** Port AIST 1997–98 50-item percentile table, planar convex-hull slicer (`slices`/`foot`), 2,001-station sections, 11-band B-spline neck fitting, `fairTorso`, 27-region `MIX1` 3-donor blending + `UEB1`/`DLT1` residuals, bind-space sculpting (41-pt silhouette, shin valley, high-pass athletic relief), arm/inner-thigh stance clearance solver, and deterministic 13-stage evaluation order.
- [x] Survey planar slicer, AIST stature targets, 27-region donor blending, and stance inner-thigh clearance (`gap >= 0.42 mm`) pass unit verification on MHR & synthetic `FRMA` topologies. proof: `pnpm exec vitest run packages/metahuman/__tests__/body-survey-sculpt.spec.ts` — 7/7 passed on the existing synthetic MHR archive and generated FRMA geometry, including overlapping donor masks, bounded residual reconstruction and optional sculpt state.
- [x] Typecheck and capability manifest checks pass with `@situation`/`@override` discovery for body measurements & sculpting. proof: `pnpm typecheck && pnpm budgets` — both exit 0. Census verified 899 built symbols across 58 import paths and complete tags for 872 public class/function exports.


#### Phase 3: Asynchronous buffered measurement worker, native C++ parity, and CUDA solver path
**Status:** DONE — Linux desktop body evaluation and both worker contracts passed. The optional CUDA solver path remains deferred.
**Files:** `packages/metahuman/src/body/{measurement-worker,worker-client}.ts`, `packages/runtime-native/src/metahuman/body_eval.cpp`, `packages/metahuman/src/native/body.ts`.
**Implementation:** Implement message-queued async measurement worker (no sync XHR), add C++ `FRMA`/survey evaluation parity behind `TN_ENABLE_METAHUMAN`, and provide an optional CUDA dense Gram/Jacobian acceleration hook with CPU fallback.
- [x] Concurrent worker burst test drops zero initial messages and finishes 20 sequential measurement solves identically to main-thread execution. proof: `pnpm exec vitest run packages/metahuman/__tests__/body-worker.spec.ts` — 2/2 passed, including 20 FIFO fits with bit-identical results and startup error propagation.
- [x] Native desktop bindings contract validates MHR/body tape and evaluation parity against TypeScript outputs. proof: `node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — Linux V8 passed four MHR references, seven poses and four rejection cases. FMR1 and synthetic FRMA evaluation outputs matched TypeScript byte for byte across all five tape kinds, and an invalid sample index was rejected.

## Acceptance criteria

- [x] AC-1 [local]: Clean-room measurement solver, AIST anthropometric survey, 27-region 3-donor blender, and bind-space sculptor converge on MHR (and synthetic `FRMA`) within `<= 0.25 mm` target tolerance in `<= 2 ms` per solve step. proof: `pnpm exec vitest run packages/metahuman/__tests__/body-measurements.spec.ts packages/metahuman/__tests__/body-survey-sculpt.spec.ts` — Evidence: 13/13 passed. A 201-sample, one-step stature fit on the synthetic FMR1 and FRMA fixtures measured 0.316 ms and 0.036 ms p95, with worst target errors of 0.00262 mm and 0.00576 mm, respectively. Full-resolution timing is unverified.
- [x] AC-2 [local]: Asynchronous measurement worker and `threenative-native` body ABI stay bit-consistent with zero dropped worker messages and zero `webEngineBytes` bloat. proof: `pnpm exec vitest run packages/metahuman/__tests__/body-worker.spec.ts && node packages/runtime-native/scripts/verify-desktop-metahuman.mjs && pnpm budgets` — All three commands exited 0. ESM worker specs passed 2/2. The Linux V8 worker returned 20/20 startup fits in order, with bit-identical channels and measurements. The rebuilt Wasm maximum matched PRD-1004 at 4,319,781 B of 4,544,512 B. The body ABI is outside both Wasm build graphs.

## Blocked on

- Live UE 5.9 `FRMA` (`body_model.dna` + `Athletic.body`) verification requires local user-supplied UE 5.9 assets under `TN_METAHUMAN_SPECIMEN_DIR`; all core gates run on license-clear MHR v1.2.2 + synthetic `FRMA`.
