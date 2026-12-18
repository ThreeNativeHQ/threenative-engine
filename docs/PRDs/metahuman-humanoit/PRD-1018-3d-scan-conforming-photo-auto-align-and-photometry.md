---
prd_contract: v1
---

# PRD-1018 — 3D Scan Conforming, MediaPipe Photo Auto-Align & Photometry

**Status:** IN PROGRESS
**Priority:** P2 — Absorbs 3D body/head scan conforming to MetaHuman/MHR topology, MediaPipe photo-to-character auto-alignment, and the 5-pass photometric appearance solver.
**Complexity:** 8 (HIGH) — 11+ implementation files (+3), 581-DOF Gauss-Newton Cholesky + 22-region CG + Cauchy BVH custom scan conform + MediaPipe 512px silhouette IoU + 5-pass render-feedback photometry (+2), worker/WASM MediaPipe + optional CUDA dense matrix acceleration (+2), external `.task` landmark model downloads (+1). Risk override: Clearly distinguishes Humanoit's `src/conform/` (human scan conforming) from `src/wardrobe/import.js` (garment GLB conforming).
**Owner:** unassigned
**Depends on:** [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md), [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md), [PRD-1010](../done/PRD-1010-dermal-skin-shading-and-separable-sss.md), [PRD-1011](PRD-1011-portrait-eyes-motion-brows-lashes-and-makeup.md), [PRD-1017](../done/PRD-1017-unified-rigging-pbik-motion-streaming-and-speech-to-face.md)

## Context

ThreeNative currently has no way to turn an existing 3D human scan (OBJ/GLB photogrammetry or sculpted mesh) or multi-view reference photos into a fully parametric, rigged, textured ThreeNative character.

In `azakhary/humanoit` (`577032eaa`), this capability spans **90 files**:
- **3D Human Scan Conforming (`src/conform/*` 28 top-level + 13 `custom/` files = 41 files, `scripts/conform/custom/*` 3 files):**
  - *Matching-Topology Template Conform (`fit,fit-template,fit-worker,fit-step,fit-skeleton,fit-volume,match,topology,apply,body,face*,posed*,scan*,alignment,compensate,import-axis,viewpoints`):* Solves a **581-DOF Gauss-Newton Cholesky** system (`379` local shapes + `50` proportions + `15` global PCA + `6` root + `130` pose drivers + `1` scale) with analytical pose Jacobians and volume-seeded robust pose retry, extracts inverse-skin residuals, spreads neck seams across `12` Laplacian rings, estimates hand/foot joint volumes, fits faces via **22-region block-Cholesky preconditioned CG**, and maps `215` RBF drivers onto posed targets.
  - *Arbitrary-Topology Custom Scan Conform (`src/conform/custom/*`: `body,bounds,camera,curves,fit,icp,landmarks,pose,refine,schedule,scan-camera,scan-face,scan-fit`):* Landmark + non-rigid ICP + `cameraSettings.joint2D` 2D-vs-3D camera-weighted joint fitting (`scripts/qa/camera-weights.mjs`) + schedule optimization.
- **3D Head Scan & 2D Contour Fitting (`src/precision/solve/*` 8 files: `step,parameters,surface,fit,contour,panel,worker`):**
  - `fit.js` + `worker.js`: Rasterizes a `900×900` ortho preview for 7 anchor picks → `solveAlignment` (`<9 mm` RMS) → `MeshBVH` target surface → minimizes Cauchy robust point-to-surface loss (`1.5 mm` forehead / `3 mm` face) + pin penalties + vermilion curvature smoothness over equal-area samples (20% hold-out) with step-bisection (`retain`) against fold/pin violations; `contour.js` fits sliders to 2D photo contours.
- **MediaPipe Photo Auto-Align (`src/app/auto-align/*` 25 files, `src/app/reference-*.js` 7 files):**
  - `detect.js`: `@mediapipe/tasks-vision` (0.10.35, Apache-2.0) `face_landmarker.task` (3.76 MB) & `pose_landmarker_full.task` (9.40 MB, segmentation masks) with mirrored face retry, `hipCrop`, and `detectHead`.
  - `projection.js` & `fit-body.js`: Super-35 inverse-distance/pitch/yaw estimation, arm downweighting (`0.08×`), Charbonnier residuals (`75%` perpendicular), block-coordinate pose+body solve guarded by 512px CPU triangle-rasterized silhouette IoU (`>0.2 pp` regression rejected), plus `fitNeck`, `fitGlutes`, `fitProfile` (for interactive millimeter outline-gap fitting).
  - `fit-face.js`, `face-outline.js`, `fit-iris.js`, `iris-height.js`, `portrait-sampler.js`, `fit-brows.js`, `brow-{image,search,trace,motion}`: Multi-view face contour + offscreen 4× MSAA iris/lid aperture fit + 3-stage structure-tensor eyebrow groom coordinate search (`48, 26, 13` steps).
- **5-Pass Photometric Appearance Solver (`src/app/appearance/*` 6 files: `solve,fit-light,photometry,cheeks,projection,transfer`):**
  - `solveAppearance()` optimizes studio lighting, cheek zygoma contrast, and skin/lip/iris/lash/makeup color across a 5-pass render-feedback loop.

## Solution

Absorb all scan conforming, MediaPipe photo auto-align, and photometric solving into `@threenative/metahuman/conform` (`packages/metahuman/src/conform/`), with heavy dependencies (MediaPipe WASM/tasks) kept completely outside `@threenative/core` and optional CUDA linear/BVH kernels backed by CPU/Worker fallbacks:
1. **581-DOF & Custom Topology Scan Conforming (`packages/metahuman/src/conform/{template,custom,precision}/`):** Port matching-topology 581-DOF Gauss-Newton Cholesky + 22-region block-Cholesky CG face conform, arbitrary-topology `custom/` ICP + `cameraSettings.joint2D` fitter, and `precision/solve/` Cauchy BVH + 2D contour worker solver. Add an optional native C++ / CUDA Cholesky + BVH distance kernel behind `TN_ENABLE_METAHUMAN` / `TN_ENABLE_CLOTH_BAKE_CUDA` with exact JS/Worker CPU fallback. Support conforming both MHR ([PRD-1005](PRD-1005-momentum-human-rig-parametric-body-engine.md)) and BYO Epic topologies ([PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md)).
2. **Headless MediaPipe Photo Auto-Align & Photometric Solver (`packages/metahuman/src/conform/{align,appearance}/`):** Port `detect.ts` (`@mediapipe/tasks-vision`, fetching `.task` weights lazily into cache/CF R2 rather than repo git), Super-35 `estimateCamera()`, `fitBody` with 512px silhouette IoU gate, `fitProfile`, `fitFace` + `fitIris` + `fitBrows`, and 5-pass `solveAppearance()` running over headless WebGPU / WebGL2 `WebGLRenderTarget` and `runtime-native` offscreen targets.
3. **Register MCP & Capability Discovery:** Expose headless scan/photo conform entry points cleanly for `@threenative/metahuman/mcp` ([PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md)) and `engine_search_capabilities`, while keeping interactive reference-board overlay UI contracted cleanly for the calibrator/`live-studio` layer.

## Non-Goals

- Arbitrary GLB *garment* conforming (`importCustomGarmentGlb`, owned by [PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md)).
- Interactive split/overlay UI dialogs (`reference-board.js`, contracted in [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/conform` (`conformScan`, `autoAlignPhotos`, `solveAppearance`) | Headless CLI/API pipeline & `PRD-1020` MCP `character_fit_mesh` | Adds 3D scan & photo-to-character pipelines absent from ThreeNative | AC-1 / Phase 1–3 |
| Lazy `@mediapipe/tasks-vision` `.task` cache | Loaded only when `autoAlignPhotos()` or `detectLip()` executes | Keeps MediaPipe WASM/weights out of core runtime bundles | AC-2 / Phase 2 |

## Decisions

- **2026-12-18 (No static `.task` ML weights in git):** Keep MediaPipe `face_landmarker.task` (3.76 MB) and `pose_landmarker_full.task` (9.40 MB) cached lazily on demand (with SHA-256 verification and Apache-2.0 notice in `THIRD_PARTY_NOTICES.md`) rather than tracking 13 MB of binary models in git.

## Execution Phases

#### Phase 1: 581-DOF template conform, custom ICP/joint2D scan conform & Cauchy BVH face solver
**Status:** VERIFIED — portable fitting and worker proofs passed. Donor-bound integration remains open.
**Files:** `packages/metahuman/src/conform/{index,fit,fit-template,fit-worker,fit-step,fit-skeleton,fit-volume,match,topology,apply,body,face*,posed*,scan*,alignment,compensate}.ts`, `packages/metahuman/src/conform/custom/*`, `packages/metahuman/src/conform/precision/{step,parameters,surface,fit,contour,worker}.ts`, `packages/metahuman/__tests__/conform-scan.spec.ts`.
**Implementation:** Port the 581-DOF Gauss-Newton Cholesky + 22-region block-Cholesky CG template conformer, arbitrary-topology `custom/` ICP + `joint2D` sweep fitter, and worker `MeshBVH` Cauchy scan/contour solver, supporting optional CUDA dense solve with JS/Worker fallback.
- [x] Matching-topology synthetic sculpted scan round-trips back to body/face identity parameters within `<= 0.5 mm` RMS surface residual; custom arbitrary OBJ/GLB scan aligns within `<= 9 mm` anchor RMS and converges cleanly with zero triangle inversions. proof: `pnpm exec vitest run packages/metahuman/__tests__/conform-scan.spec.ts` — 8 passed (dense and regional fits each recover all 581 active controls).
- [x] Cauchy BVH head scan worker holds pinned vertices within `< 0.5 mm` and improves held-out 20% validation error without violating fold guards. proof: `pnpm exec vitest run packages/metahuman/__tests__/conform-scan.spec.ts` — 8 passed. A Chromium smoke on the built worker kept the pin at 0 mm, reduced held-out RMS from 3 mm to 0.000005 mm and reported zero triangle inversions.

Phase 1 uses decoded meshes and caller-supplied model evaluators or linear bases. The optional detail output inverse-skins supplied blend matrices and spreads residuals across 12 seam rings. Defer verification on the donor-bound 581-channel pose/identity adapter, hand/foot volume initialization, and 215 posed RBF records to the licensed donor verification wave. The portable solver and its fixture exercise the math without redistributing the reference packs. Native/CUDA execution is deferred to Phase 3.

#### Phase 2: MediaPipe auto-align, 512px silhouette IoU body fit, face/iris/brow fitting
**Status:** IN PROGRESS — synthetic fit, live model load and core package isolation verified. The web engine size measurement remains open.
**Files:** `packages/metahuman/src/conform/align/{detect,features,projection,controls,fit-body,silhouette,outline,contact,fit-neck,fit-glutes,fit-profile,fit-face,face-outline,fit-iris,iris-height,fit-brows,brow-image,brow-search,brow-trace,fit-brow-motion,portrait-sampler,solve,index}.ts`, `THIRD_PARTY_NOTICES.md`, `packages/metahuman/__tests__/auto-align.spec.ts`.
**Implementation:** Port `detect` (Apache-2.0 MediaPipe + cached `.task` weights), `estimateCamera()`, block-coordinate `fitBody` with 512px silhouette IoU regression guard, `fitProfile` outline gap fitter, multi-view `fitFace` + offscreen `fitIris` + 3-stage `fitBrows` search.
- [x] Synthetic multi-view silhouette & landmark test fixture converges camera lens (`pitch`/`yaw`/distance), pose, body measurements, iris size, and brow shapes while strictly rejecting steps that regress 512px silhouette IoU by `> 0.2 pp`. proof: `pnpm exec vitest run packages/metahuman/__tests__/auto-align.spec.ts` — 6 passed, including silhouette-only profile measurements and side-specific bindings on a mirrored retry. Live browser smoke initialized both pinned models and rejected a generated blank canvas.
- [x] Workspace budgets and package inspection confirm MediaPipe weights and WASM stay external to `@threenative/core`. proof: `pnpm budgets` exited 0 and measured the core tarball at 4,030,036 B against a 4,250,000 B cap. `npm pack --dry-run --ignore-scripts --json ./packages/core` listed 424 files with zero MediaPipe or model paths. The core source and built JS search was also clear.
- [x] Verify the compiled web engine against the unchanged 4,544,512 B `webEngineBytes` cap. proof: `pnpm budgets` — exit 0 at 5a22f809fa after a fresh `pnpm wasm:build` (2026-12-18): web engine 4,303,609 B, threads 4,319,909 / 4,544,512 B.
  Run this check on the desktop with its web engine build.

Phase 2 fits iris and brow geometry from bound observations and supports profile outline normals and measurements against the left or right silhouette envelope. Defer render-based iris aperture scoring and structure-tensor brow extraction to the portrait render wave so those paths can be verified against the browser and desktop targets.

#### Phase 3: 5-pass photometric solver & WebGPU/desktop offscreen parity
**Status:** IN PROGRESS — synthetic CPU recovery verified. Offscreen renderer integration and native acceleration remain open.
**Files:** `packages/metahuman/src/conform/appearance/{solve,fit-light,photometry,cheeks,projection,transfer,index}.ts`, `packages/runtime-native/src/metahuman/conform_accel.cpp`, `examples/metahuman-conform/playtests/conform.playtest.json`.
**Implementation:** Port 5-pass `solveAppearance()` over offscreen WebGPU / WebGL2 / `runtime-native` render targets (studio light fit, zygoma cheek contour, skin/lip/iris/lash/makeup color convergence), add native C++/CUDA linear-system hook behind `TN_ENABLE_METAHUMAN`, and verify in playtest.
- [x] A deterministic CPU-rendered portrait recovers the known studio key direction, skin albedo swatch, and lip/iris colors in five render-feedback passes. proof: `pnpm exec vitest run packages/metahuman/__tests__/appearance-photometry.spec.ts packages/metahuman/__tests__/auto-align.spec.ts` — 3 photometry and 6 auto-align tests passed. The two portraits recover key direction within 2° and each linear RGB channel within 0.015.
- [ ] Verify synthetic portrait recovery with browser and desktop offscreen renderers and integrate cheek, lash and makeup controls. proof: `pnpm exec vitest run packages/metahuman/__tests__/appearance-photometry.spec.ts`
  The visual wave owns the offscreen adapters and the remaining appearance controls.
- [ ] End-to-end conform + auto-align playtest runs in browser WebGPU and native desktop cleanly. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-conform/playtests/conform.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-conform/playtests/conform.playtest.json --target desktop`
  The visual wave owns this playtest and the native acceleration hook.

## Acceptance criteria

- [x] AC-1 [local]: 581-DOF template scan conform, arbitrary `custom/` scan ICP + `joint2D` fitting, and Cauchy BVH head scan fitting pass all accuracy and fold-guard assertions cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/conform-scan.spec.ts` — Evidence: 8 passed, including 581 active controls, registered ICP with projected joint constraints, and Cauchy BVH pin and fold guards.
- [ ] AC-2 [local]: MediaPipe photo auto-align (`512px` IoU guard) and 5-pass photometric appearance solver converge cleanly in browser WebGPU and desktop host with zero core bundle bloat. proof: `pnpm exec vitest run packages/metahuman/__tests__/auto-align.spec.ts packages/metahuman/__tests__/appearance-photometry.spec.ts && node packages/playtest/dist/runner/cli.js examples/metahuman-conform/playtests/conform.playtest.json --target desktop && pnpm budgets` — Evidence: Phase 2 synthetic fit passed. CPU photometry passed in Phase 3. Browser and desktop offscreen parity remain for the visual wave.

## Blocked on

- Offline first-run download of `face_landmarker.task` (3.76 MB) and `pose_landmarker_full.task` (9.40 MB) from MediaPipe / CF cache when running live photo detection; unit & playtest CI gates run against synthetic landmark fixtures cleanly.
