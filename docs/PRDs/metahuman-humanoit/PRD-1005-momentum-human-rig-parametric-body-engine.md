---
prd_contract: v1
---

# PRD-1005 — Momentum Human Rig (MHR v1.2.2) Parametric Body Engine

**Status:** IN PROGRESS (2026-12-18) — Phases 1–2 DONE (`FMR1` codec and exact solver, 28 sliders + height, 7 poses, sculpt/creases/forefoot, `@threenative/metahuman/body` subpath, capability manifest); Phase 3 native parity and browser/Linux playtests passed. The compact official LOD 0 pack is staged locally under the asset cap. Catalog publication remains with the coordinator.
**Priority:** P1 — Delivers the license-clear Apache-2.0 humanoid body engine (`MHR v1.2.2`) so CI, templates, and Cloudflare R2 ship realistic parametric humans without Epic EULA blockers, gating PRDs 1006, 1017, and 1020.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), 1-layer sparse MLP + 3,000 pose-corrective blendshapes (+2), browser WASM + native C++ parity (`TN_ENABLE_METAHUMAN`) (+2). Risk override: First commercial-safe full parametric body in ThreeNative R2 catalog.
**Owner:** unassigned
**Depends on:** None

## Context

ThreeNative currently ships only low-poly mannequin rigs in `create-threenative` and head-only expressions in `@threenative/metahuman` ([PRD-465](../done/PRD-465-metahuman-expression-lab.md)). While Epic MetaHuman DNA assets carry Unreal Engine EULA distribution restrictions, Meta Platforms' **Momentum Human Rig (MHR v1.2.2)** is **Apache 2.0** (`humanoit/public/body/{LICENSE,NOTICE}.txt`), giving ThreeNative a commercially distributable, studio-grade parametric human body that can live on the Cloudflare R2 shared library (`scripts/seed-cf-procedural-catalog.ts`) and run in CI without local private downloads.

In `azakhary/humanoit` (`577032eaa`), MHR comprises 13 files (`src/body/*` + `scripts/body/*`):
- `src/body/archive.js` & `scripts/body/pack.py` — Gzipped `FMR1` (`0x464d5231`, `momentum.fmr`): `73,639` welded vertices, `147,274` triangles, `127` joints, `204` parameters (`0–129` pose, `130–203` proportions/fingers), `45` identity + `72` expression blendshapes (`117` total), `3,000` pose-corrective blendshapes compressed as contiguous RLE vertex spans with symmetric `int16` quantization (`max / 32766`).
- `src/body/rig.js` & `scripts/body/parity.py` — Pure JS port of PyTorch MHR evaluation in cm: sparse `parameter_transform` → FK (`preRot * RxRyRz`, `2**log2Scale`, `6D` rotation features from first 2 columns of `Rz Ry Rx - I` for joints `2..126` → `750` features) → sparse 1-layer ReLU MLP (`nnRow`/`nnCol`/`nnData` → `3,000` hidden units) → RLE pose-corrective blendshapes → `8`-weight LBS (plus top-4 renormalized export). Verified by Humanoit to `<0.012 mm` vertex max, `<0.002 mm` RMS, `<0.001 mm` joint max, `<2e-6` quat error.
- `src/body/{parameters,pose-data,poses,regions,rig-controls,shape,creases,forefoot,index}.js` & `scripts/body/poses.py` — `28` ergonomic body sliders (height `145–210 cm`, others `-100..100`) mapped to `45` identity + bone-length parameters with arm/leg collision abduction cushions; `7` built-in poses (`a`, `t`, `relaxed`, `contrapposto`, `stride`, `squat`, `reach`) with 2-pass ankle/sole pelvis balancing; Catmull-Rom leg centerline sculpting; `18`-pass welded Laplacian shoulder/collar/hip/knee/crease fairing + `tanh` lip separation; watertight forefoot toe break (`4`) and toe pad/toenail (`5`) carving preserving topology & skinning.

## Solution

Add the license-clear MHR body engine to `@threenative/metahuman/body` (`packages/metahuman/src/body/momentum/`) and `packages/runtime-native/src/metahuman/`, distributing `momentum.fmr` strictly through the Cloudflare R2 shared library (`scripts/seed-cf-procedural-catalog.ts`) with zero binaries committed to git:
1. **Binary `FMR1` Archive & Core Solver (TS + Native C++):** Implement `FMR1` loader, `parameter_transform`, FK, 750→3,000 sparse ReLU MLP + RLE `int16` corrective blendshapes, and 8-weight / top-4 LBS in both TypeScript (`packages/metahuman/src/body/momentum/rig.ts`) and optional native C++ (`packages/runtime-native/src/metahuman/mhr_solver.{h,cpp}` behind `TN_ENABLE_METAHUMAN`, leaving default `webEngineBytes` unchanged). Provide an optional SIMD/CUDA batch pose-evaluation kernel for offline baking/crowds with exact CPU/TS fallback.
2. **Parametric Sculpt, Creases, Forefoot & Poses:** Port all `28` body parameters, `7` balanced poses (`a`..`reach`), Catmull-Rom leg sculpting, `18`-pass Laplacian crease fairing, and watertight forefoot toe carving behind clean option bags (`ICharacterBodyEngine`) shared with Epic bodies in [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md). Register `@situation` / `@constraint` / `@override` / `@example` capability entries so `engine_search_capabilities` discovers parametric MHR bodies.
3. **Cloudflare R2 Packaging & Attribution:** Port `pack.py` to stage `momentum.fmr` via `scripts/seed-cf-procedural-catalog.ts` (`slug: "mhr-v122-body"`), cache locally on demand via `cloudflare-source.ts`, and record Meta's Apache-2.0 notice in `THIRD_PARTY_NOTICES.md`. Commit only a tiny lightweight synthetic `FMR1` test fixture (`<64 KB`) for offline CI unit tests.

## Non-Goals

- Facial rig logic or Epic UE 5.9 DNA interchange ([PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md)).
- Dermal skin shaders ([PRD-1010](../done/PRD-1010-dermal-skin-shading-and-separable-sss.md)) or clothing layers ([PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md)).
- Committing the multi-megabyte `momentum.fmr` binary into git or npm tarballs.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `createMomentumBody()` | `@threenative/metahuman/body` factory & `PRD-1006` unified body provider | First Apache-2.0 parametric body in ThreeNative | AC-1 / Phase 1–2 |
| Native C++ MHR evaluator | `globalThis.__THREENATIVE_NATIVE__.metahuman.mhr` (`threenative-native` export) | Prevents silent web-only fork per Charter §7 | AC-2 / Phase 3 |
| CF R2 `mhr-v122-body` catalog item | `scripts/seed-cf-procedural-catalog.ts` & `cloudflare-source.ts` | Replaces Humanoit Companion HTTP pack download | Phase 3 |

## Decisions

- **2026-12-18 (License-clear default body):** Adopt Meta's Apache-2.0 MHR v1.2.2 as the default distributable ThreeNative character body so templates, sandbox games, and CI playtests operate cleanly without Epic EULA downloads.
- **2026-12-18 (No binary bloat in git):** Keep `momentum.fmr` on Cloudflare R2 (`<= 25 MB` asset cap); keep a minimal synthetic `FMR1` fixture under `packages/metahuman/fixtures/` for unit tests.

## Execution Phases

#### Phase 1: `FMR1` archive codec and exact ReLU MLP + RLE blendshape solver
**Status:** DONE (2026-12-18) — synthetic `FMR1` fixture + dense reference vectors, codec, solver and error guards verified.
**Files:** `packages/metahuman/src/body/momentum/{archive,rig,index}.ts`, `packages/metahuman/fixtures/synthetic-mhr.fmr`, `packages/metahuman/__tests__/mhr-rig.spec.ts`.
**Implementation:** Implement gzipped `FMR1` reader/writer, `parameter_transform`, FK (`preRot * RxRyRz`, `2**log2Scale`), 750-feature 6D rotation extractor, sparse 1-layer ReLU MLP, RLE `int16` corrective blendshape decompression, and 8-weight / top-4 LBS. Build a minimal synthetic `FMR1` fixture with PyTorch reference test vectors.
- [x] TypeScript MHR solver matches synthetic reference vectors to `<= 0.012 mm` vertex max, `<= 0.002 mm` RMS, `<= 0.001 mm` joint max, and `<= 2e-6` quaternion error. proof: `pnpm exec vitest run packages/metahuman/__tests__/mhr-rig.spec.ts` — Evidence: 9/9 pass; 4 reference cases (neutral, sculpted_identity, pose_no_correctives, expression), worst vertex max 1.27e-4 mm, RMS 4.84e-5 mm, joint max 4.99e-6 mm, quaternion 4.99e-10, scale 4.63e-9. Reference vectors come from the independent float64 NumPy evaluator in `packages/metahuman/scripts/synthetic-mhr.py` because PyTorch is not installed and no real `momentum.fmr` exists on this machine; the committed fixture is synthetic.
- [x] `FMR1` reader rejects bad magic, truncated streams, and out-of-range bone/RLE spans cleanly with `MetaHumanAssetError`. proof: `pnpm exec vitest run packages/metahuman/__tests__/mhr-rig.spec.ts` — Evidence: 9/9 pass; bad magic (`TN_MH_FMR_MAGIC`), truncated gzip/payload/header (`TN_MH_FMR_TRUNCATED`), malformed or wrongly typed descriptors (`TN_MH_FMR_TABLE`), out-of-range bone/parent/RLE spans and unsorted skin influences (`TN_MH_FMR_RANGE`), and HTTP body read failures (`TN_MH_FMR_UNAVAILABLE`) all reject as `MetaHumanAssetError`.

#### Phase 2: 28 parametric sliders, 7 balanced poses, leg sculpting, creases & forefoot carving
**Status:** DONE (2026-12-18) — sliders, poses, sculpt, creases, forefoot, subpath export and capability manifest entries verified.
**Files:** `packages/metahuman/src/body/momentum/{parameters,poses,pose-data,regions,shape,creases,forefoot}.ts`, `packages/metahuman/__tests__/mhr-sculpt.spec.ts`.
**Implementation:** Port all 28 parameters (`height` `145–210 cm`, collision abduction cushions), 7 balanced poses with 2-pass ankle/sole leveling, Catmull-Rom leg centerline sculpting, 18-pass Laplacian crease fairing + lip separation, and watertight 4-toe-break / 5-toe-pad forefoot carving. Preserve topological watertightness and joint skinning invariants.
- [x] Parametric height/proportion sweeps, all 7 poses, leg sculpting, crease fairing, and watertight forefoot carving maintain Euler manifold invariants and sole ground clearance `<= 0.2 mm`. proof: `pnpm exec vitest run packages/metahuman/__tests__/mhr-sculpt.spec.ts` — Evidence: 6/6 pass; 7 poses and 10 height/proportion sweeps plus every control at min/max keep Euler 2 (V72/E210/F140, zero non-manifold/reversed/degenerate), sole clearance `<= 0.2 mm`, crown `= height/100` within 1e-5 m, unit normals within 1e-3, UV-seam weld preserved; sculpt direction, 18-pass knee/shoulder fairing, `tanh` lip shift and forefoot carve deltas asserted.
- [x] Package typecheck, capability manifest entries (`@situation`/`@override`), and workspace budgets pass. proof: `pnpm --filter @threenative/metahuman typecheck && pnpm budgets` — Evidence: both exit 0 (capability docs census, recall, manifest freshness, package budgets). The Wasm engine size check was skipped because the Wasm engine was not built; `pnpm capabilities:sync` registered `createMomentumBody` and `loadMomentumBody` under `@threenative/metahuman/body` with `@situation`/`@constraint`/`@override`/`@example`.

#### Phase 3: Native C++ MHR parity, Cloudflare R2 packer & multi-platform playtest
**Status:** LOCAL PROOF COMPLETE (2026-12-18). The cap-compliant FMR1 format 2 archive is staged. Catalog publication remains with the coordinator.
**Files:** `packages/runtime-native/src/metahuman/{mhr_solver.h,mhr_solver.cpp,native_bindings.cpp}`, `packages/metahuman/src/native/mhr.ts`, `packages/metahuman/scripts/pack-momentum.{py,ts}`, `packages/metahuman/src/body/momentum/{archive,spatial}.ts`, `THIRD_PARTY_NOTICES.md`, `examples/metahuman-body/` playtest fixture.
**Implementation:** Implement the C++ MHR solver under `TN_ENABLE_METAHUMAN` exposing the same typed-array ABI (`globalThis.__THREENATIVE_NATIVE__.metahuman.mhr`), add CUDA/SIMD batch path with CPU fallback, wire `pack-momentum.py` for Cloudflare R2 publishing + Apache-2.0 attribution, and prove browser WebGPU + Linux desktop playtest parity.
- [x] Native C++ MHR solver matches JS and the independent NumPy reference transforms within `0.01 mm`. proof: `node packages/runtime-native/scripts/verify-desktop-metahuman.mjs --sanitize` — Passed under ASan/UBSan with four dense reference cases, all seven poses and four malformed-table rejections. Plain run also passed. The optional CUDA/SIMD batch path remains deferred.
- [x] Representative MHR body scene renders posed and sculpted geometry in browser WebGPU and the desktop host. proof: `pnpm exec vitest run packages/metahuman/__tests__/mhr-parity.spec.ts` passed 2/2. The playtest CLI ran `examples/metahuman-body/playtests/posed.playtest.json --browser-recipe webgpu` and `examples/metahuman-body/playtests/posed-desktop.playtest.json --target desktop` (1/1 each). Both advanced to stride over eight scenario ticks and measured 0.532508 m deformation on the synthetic mesh. Repeating with locally packed Meta v1.2.2 LOD 0 confirmed 75,666 render vertices and 0.550991 m deformation on both platforms. Browser capture recorded an NVIDIA Turing WebGPU adapter.

- [x] Stage the official MHR v1.2.2 common and LOD 0 assets under 25,000,000 bytes with the original UV seams, welded topology, skeleton and skin weights. proof: `python3 packages/metahuman/scripts/pack-momentum.py --source ~/.cache/tmp-tn/mhr --out ~/.cache/tmp-tn/mhr/hm1005-staging` — exit 0, 24,911,427 bytes (17,747,099 bytes smaller than legacy format 1), SHA-256 `f255ca19440d57c42e6c613e60d43a2ec8331689ed125171f279ba65e5e79c7b`, manifest and license in that staging directory. Format 2 restores the same solver array types before evaluation. `pnpm exec vitest run packages/metahuman/__tests__/mhr-rig.spec.ts packages/metahuman/__tests__/mhr-sculpt.spec.ts packages/metahuman/__tests__/mhr-parity.spec.ts` — 19/19 pass, including compact round-trip through the browser and portable gzip paths and split-span rejection. Five staged LOD 0 frames compared with Meta's v1.2.2 PyTorch evaluator gave 0.004395 mm vertex max, 0.000848 mm RMS, 0.000241 mm joint max and 1.193e-7 quaternion error. All seven poses over four profiles compared with the legacy archive gave 0.004859 mm max, 0.000808 mm RMS and 0.000675 mm joint max. Fixed rig and mesh tables matched byte for byte.

## Acceptance criteria

- [x] AC-1 [local]: `createMomentumBody()` evaluates `FMR1` meshes (`73,639` verts / `127` joints on full MHR, exact synthetic match in CI) with `28` sliders, `7` balanced poses, creases, and carved toes within `0.012 mm` max / `0.002 mm` RMS error across both browser and native C++. proof: `pnpm exec vitest run packages/metahuman/__tests__/mhr-rig.spec.ts packages/metahuman/__tests__/mhr-sculpt.spec.ts && node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 15/15 Vitest cases and the Linux native contract passed. Worst vertex max was 0.000127 mm, vertex RMS 0.000049 mm, and joint max 0.000005 mm across the synthetic comparisons. The local full LOD 0 archive decoded 73,639 welded vertices, 147,274 triangles and 127 joints.
- [ ] AC-2 [local]: Cloudflare R2 asset packer publishes `mhr-v122-body` (`<= 25 MB` asset cap) cleanly with Apache-2.0 attribution in `THIRD_PARTY_NOTICES.md` and zero binaries added to git or `webEngineBytes`. proof: `pnpm budgets && pnpm check:docs` — Local cap, fidelity, and staging proof passed above. The coordinator owns the R2 publication.
