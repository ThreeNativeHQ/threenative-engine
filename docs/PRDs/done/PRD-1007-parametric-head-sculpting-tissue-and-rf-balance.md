---
prd_contract: v1
---

# PRD-1007 — Parametric Head Sculpting, Hyperelastic Tissue & RF Balance

**Status:** DONE (2026-12-18)
**Priority:** P1 — Provides parametric head identity/sculpting, anatomical skull/soft-tissue mechanics, neck coupling, and RF proportion balancing gating dentition/lips, skin, eyes/portrait, hair, rigging, and scan/photo conform.
**Complexity:** 8 (HIGH) — 11+ implementation files (+3), 11-stage head solver + 52-iter L-BFGS volumetric cage + Wendland C2 RBF + quadratic MLS (+2), head-to-body cross-rig boundary (+2), external CC BY 4.0 BodyParts3D atlas build (+1). Risk override: Fixes upstream `region-presets.js` Nose preset defect and reconciles neck-seam coordinates cleanly.
**Owner:** unassigned
**Depends on:** [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md), [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md)

## Context

[PRD-465](../done/PRD-465-metahuman-expression-lab.md) enables expression sliders on an already-prepared static MetaHuman head GLB, but provides no way to parametrically sculpt facial anatomy, transfer skin across skull soft-tissue thickness priors, smoothly couple a sculpted head onto a sculpted body, enforce mathematical proportion balance, or prevent eyelid/brow folding under extreme deformation.

In `azakhary/humanoit` (`577032eaa`), this system covers 63 files:
- `src/head/*` (31 non-dentition files + `tissue/*` 6 files) + `scripts/head/*`:
  - `FACE` (`0x46414345`) archive: `24,049` head vertices, `870` joints, `22` anatomical PCA patches (`1,198` int16 modes), `263` raw expressions + `545` PSD combinations, `153` high-frequency skin relief variants, `211` eyelash strips.
  - Deterministic **11-stage evaluation pipeline** (`index.js:fit`): (1) 22-patch `identity`/`shapeDelta` + `headScale` around joint 84; (2) `relief.js` (153 HF variants + 30-iter quad-edge Laplacian delta-mush); (3) `jaw.js` (hinge 698, upper 697, lower 787 with `tanh` pitch guard); (4) `support.js` (`22` skeleton + `13` fat-pad tissue controls with local 3-pt frame transport); (5) `anatomy.js` (`~90` Gaussian ellipsoid lobes) + `lip-shape.js` (13 B-spline cross-sections with L2 `tanh` limiter) + `cheek-volume.js` (41×33 finite-volume membrane solver `(I - L^2 \nabla^2)h = pA` over 26 Gauss-Seidel passes); (6) `browRest`; (7) `ocular.js` (16 periorbital controls isolating rest vs open state so blink fades mobile lid lift); (8) `precision.js` (up to `256` Wendland C2 RBF pins `<0.001 mm` via cached LU partial-pivot); (9) `neck.js` seam fade; (10) `smoothing.js` (3-scale quadratic Moving Least Squares in tangent frame, `σ = 5.2, 7.5, 9.0 mm`, `tanh` 0.65 mm clamp); (11) `fitVariants`.
  - Direct Manipulation Tool (`dmt.js`, 1,374 floats with quaternion-moment compensation), non-commutative 512-step blend history (`operations.js`), ridge Cholesky marker sculpting (`sculpt.js`), `3D` ray gizmo (`handle-math.js`), `MeshBVH` unsplit picking (`picking.js`), `27`-joint head-body `coupling.js` & 14-step 4-landmark `weld.js`, `11`-brow-muscle projected coordinate descent + fold guard (`brow-muscles.js`), and `tissue/*`: stereographic skull atlas (`atlas.json` built from 15 BodyParts3D CC BY 4.0 bones in `scripts/face-proof/atlas*.mjs`) + 23×18×4 4-layer hyperelastic volumetric cage (`52`-iter Jacobi-preconditioned L-BFGS `m=5`, Armijo backtracking, symmetric tet volume barrier `J > 0.20`, 24-step convex-hull wrapping cables, 9-step lid bisection).
- `src/precision/*` (`balance/*` 7 files + `studio/viewport/document/features/anatomy-panel/preview-body/region-presets` 7 files) + `scripts/precision/*` (7 files):
  - Orthographic Face Studio math (`forma.face.saved.1` schema), **RF proportion balance (`fitRF`)** solving 6 facial ratios against MBA RF (`497×618`), Studio mean, snapshot, or custom targets via box-constrained damped Gauss-Seidel (`motionGuard` over `rest`, `blink`, `smile`, `jawOpen: 0.65`, fold guard `0.07*area`, pin error `<0.1 mm`).
  - **Defect identified during audit:** `src/precision/region-presets.js` lines 64–66 mistakenly place eyebrow-hair presets (`Fine`, `Full`, `Tapered` modifying `hairInnerWidth`/`Mid`/`Outer`) inside the `Nose` category.

## Solution

Absorb the complete parametric head, tissue/skull mechanics, neck coupling, and RF balance engine under `@threenative/metahuman/head` (`packages/metahuman/src/head/`), while staging the derived CC BY 4.0 BodyParts3D skull `atlas.json` onto Cloudflare R2 (`scripts/seed-cf-procedural-catalog.ts`) with DBCLS attribution:
1. **11-Stage Head Solver & Direct Sculpting (`packages/metahuman/src/head/`):** Port `FACE` reader, DMT/ridge Cholesky sculpting, 11-stage `fit()` pipeline, `256`-pin Wendland C2 RBF solver, 3-scale quadratic MLS tangent smoother, `MeshBVH` unsplit picking, and non-commutative operation history. Fix the `region-presets.js` Nose-vs-Brow bug (`Fine`/`Full`/`Tapered` placed under `Brows`; real nose presets added under `Nose`).
2. **Hyperelastic Upper-Face Tissue, Skull Atlas & Brow Muscles (`packages/metahuman/src/head/tissue/`):** Port the 13-bone CC BY 4.0 skull atlas builder (`scripts/build-skull-atlas.mjs`), stereographic soft-tissue depth warp, 23×18×4 volumetric cage, and 52-iter L-BFGS solver + 11 brow muscles. Expose optional SIMD/WASM/C++ L-BFGS step in `runtime-native` (`TN_ENABLE_METAHUMAN`) with exact TS fallback.
3. **Head-to-Body Coupling & RF Balance (`packages/metahuman/src/head/{coupling,weld,balance}.ts`):** Implement 27-joint body↔head matching (compatible with both MHR's unified head topology in [PRD-1005](../metahuman-humanoit/PRD-1005-momentum-human-rig-parametric-body-engine.md) and BYO Epic combined/headless DNA in [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md)) plus the 2-stage RF proportion balance solver (`fitRF`) with 4-pose `motionGuard`.

## Non-Goals

- Procedural 28-crown dentition, occlusion, tongue fitting, and personal lip relief ([PRD-1008](../metahuman-humanoit/PRD-1008-procedural-dentition-occlusion-and-lip-relief.md)).
- Full interactive Face Studio Chrome/Nixie GUI (deferred to `live-studio` contract in [PRD-1020](../metahuman-humanoit/PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md); only headless document/solver/balance logic lives here).
- Photo-to-face alignment and 3D scan conforming ([PRD-1018](../metahuman-humanoit/PRD-1018-3d-scan-conforming-photo-auto-align-and-photometry.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/head` 11-stage `HeadSculpt` | Head customization API, `PRD-1008`, `PRD-1011`, `PRD-1012`, `PRD-1017`, `PRD-1018` | Upgrades static head GLB in `PRD-465` to live sculpted head | AC-1 / Phase 1 |
| Hyperelastic tissue L-BFGS + CF R2 skull atlas | `HeadSculpt` upper-face brow/lid solve | Replaces browser fetch of `atlas.json` with CF R2 + R2 cache | Phase 2 |
| `balanceHeadProportions()` (`fitRF`) & neck coupling | `PRD-1006` body pipeline & `PRD-1020` MCP tools | Enables automated body-head weld and proportion balancing | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Fix upstream `region-presets.js` defect):** Move `Fine`, `Full`, and `Tapered` brow-width presets out of `Nose` into `Brows` during porting and add explicit unit assertions preventing cross-category parameter writes.
- **2026-12-18 (Cloudflare R2 for BodyParts3D skull atlas):** Publish the derived watertight `atlas.json` (`13` skull/orbital bones, verified by manifold/positive-volume checks) to Cloudflare R2 with CC BY 4.0 attribution rather than shipping raw DBCLS assets in git.

## Execution Phases

#### Phase 1: `FACE` archive, 11-stage evaluation pipeline, Wendland C2 RBF & MLS smoothing
**Status:** COMPLETE
**Files:** `packages/metahuman/src/head/{archive,index,identity,relief,jaw,support,anatomy,lip-shape,cheek-volume,ocular,precision,neck,smoothing,dmt,sculpt,operations,picking,region-presets}.ts`, `packages/metahuman/__tests__/head-pipeline.spec.ts`.
**Implementation:** Port the 11-stage `fit()` evaluator, `256`-pin Wendland C2 RBF solver (`<0.001 mm`), 41×33 finite-volume cheek solver, 3-scale tangent-frame quadratic MLS smoother, DMT + ridge Cholesky marker sculpt, `MeshBVH` picking, and fix `region-presets.ts` Nose/Brow categorization.
- [x] All 11 pipeline stages evaluate deterministically on synthetic head fixtures with `256` precision pins accurate to `< 0.001 mm` and zero Nose/Brow preset parameter bleed. proof: `pnpm exec vitest run packages/metahuman/__tests__/head-pipeline.spec.ts` — 13 passed.
- [x] `ocular.ts` preserves rest-vs-open separation across blink closure (`eyeBlinkL/R = 1`) and `smoothing.ts` keeps pinned vertices fixed (`0.0 mm` drift). proof: `pnpm exec vitest run packages/metahuman/__tests__/head-pipeline.spec.ts` — 13 passed.

#### Phase 2: Hyperelastic tissue cage (52-iter L-BFGS), brow muscles & BodyParts3D skull atlas
**Status:** COMPLETE
**Files:** `packages/metahuman/src/head/tissue/{atlas,skull,cage,elastic,path,index}.ts`, `packages/metahuman/src/head/brow-muscles.ts`, `packages/metahuman/scripts/build-skull-atlas.mjs`, `THIRD_PARTY_NOTICES.md`, `packages/metahuman/__tests__/head-tissue.spec.ts`.
**Implementation:** Implement BodyParts3D CC BY 4.0 atlas builder (`atlas-check` manifold + positive volume assertions), stereographic skull warp, 23×18×4 4-layer tet cage with 52-iter Jacobi-preconditioned L-BFGS (`J > 0.20`), wrapping muscle cables, lid bisection, and 11-brow-muscle projected coordinate descent.
- [x] Atlas validator confirms positive volume & watertightness on skull meshes, and 52-iter L-BFGS tissue solver converges with `min(J) > 0.20` and zero eyelid inversion under extreme brow/squint inputs. proof: `pnpm exec vitest run packages/metahuman/__tests__/head-tissue.spec.ts` — 3 passed. Synthetic cage: 6,156 cells, 52 iterations, min(J) 0.684, no eyelid folds. A local 13-bone atlas built from checksum-verified BodyParts3D source also passed `build-skull-atlas.mjs --check` and the extreme activation fixture (min(J) 0.537).
- [x] Capability manifest includes head sculpting & tissue capabilities and `pnpm budgets` passes. proof: `pnpm typecheck && pnpm budgets` — both exited 0. Capability census verified complete doc tags on 922 public classes and functions.

#### Phase 3: 27-joint neck coupling, RF proportion balance (`fitRF`) & native parity
**Status:** COMPLETE
**Files:** `packages/metahuman/src/head/{coupling,weld}.ts`, `packages/metahuman/src/head/balance/{geometry,rf,solver}.ts`, `packages/runtime-native/src/metahuman/head_tissue.cpp`, `packages/metahuman/__tests__/head-coupling-rf.spec.ts`.
**Implementation:** Port 27-joint body-head coupling, 14-step 4-landmark frame recovery (`weld`), 2-stage RF proportion balance (`fitRF` + 4-pose `motionGuard`), and native C++ L-BFGS/RBF parity hooks (`TN_ENABLE_METAHUMAN`).
- [x] Head-to-body coupling maintains `<= 0.05 mm` neck-seam discontinuity across sculpted bodies, and `fitRF` reduces RF ratio error while maintaining `pinError < 0.1 mm` and zero triangle folds across all 4 `motionGuard` poses. proof: `pnpm exec vitest run packages/metahuman/__tests__/head-coupling-rf.spec.ts` — 4 passed. Exact collar matches on three synthetic MHR evaluations, four-landmark recovery after a previous sculpt, six RF residuals below 0.001, and unsafe blink edits rejected.
- [x] Desktop native C++ validation passes tissue/RBF parity checks matching TypeScript outputs. proof: `node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — Exit 0 on Linux V8. The 52-iteration tissue result and both 256-pin RBF edits matched TypeScript with 0 mm maximum vertex difference, and tissue min(J) was 0.684.

## Acceptance criteria

- [x] AC-1 [local]: Head 11-stage sculptor, 52-iter L-BFGS upper-face tissue cage (`J > 0.20`), and 27-joint neck coupling evaluate cleanly on synthetic/MHR targets with zero `region-presets` category leakage. proof: `pnpm exec vitest run packages/metahuman/__tests__/head-pipeline.spec.ts packages/metahuman/__tests__/head-tissue.spec.ts packages/metahuman/__tests__/head-coupling-rf.spec.ts` — 20 passed across the three specs, including the synthetic FACE and MHR integration.
- [x] AC-2 [local]: RF proportion balancer satisfies all 6 ratio targets under 4-pose `motionGuard` (`< 0.1 mm` pin drift, zero folds) with native parity passing. proof: `node packages/runtime-native/scripts/verify-desktop-metahuman.mjs && pnpm budgets` — Both exited 0. The RF spec met all six synthetic targets within 0.001 with less than 0.1 mm pin drift and zero folds in the four poses. Linux native returned 0 mm vertex discrepancy in both kernels.

## Blocked on

- Cloudflare R2 atlas publication and BYO specimens are outside the current wave. The local builder, synthetic fixtures and Linux native contract cover the local acceptance criteria. Playtest and visual review remain with the coordinator.
- Live full-resolution `FACE` binary verification uses local BYO MetaHuman `SKM_Face.dna` inputs staged via [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md); all unit/integration gates run on synthetic head + MHR + BodyParts3D CC BY 4.0 fixtures.
