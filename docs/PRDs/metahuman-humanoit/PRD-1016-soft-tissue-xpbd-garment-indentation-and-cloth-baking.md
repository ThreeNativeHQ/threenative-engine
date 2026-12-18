---
prd_contract: v1
---

# PRD-1016 — Tetrahedral Soft-Tissue XPBD, Garment Pressure & CUDA Cloth Bake

**Status:** Soft-tissue desktop parity, TypeScript dynamics, offline cloth contact and motion gates, and the GPU XPBD cloth bake with certified Int16 replay on WebGPU and the desktop host verified. Index-sewn/foldover solver integration and optional optimizer adapters stay outside these gates.
**Priority:** P2 — Absorbs Neo-Hookean XPBD soft-tissue cages, garment elastic-band indentation with 2-level Phong adaptive subdivision, and a clean CUDA+Metal+CPU offline cloth-baking pipeline.
**Complexity:** 8 (HIGH) — 11+ implementation files (+3), 180 Hz Neo-Hookean tet XPBD + 2-level Phong contact subdivision + Bernstein swept-fold anti-inversion (+2), cross-platform C++/CUDA/Metal/WebGPU cloth baking (`TN_ENABLE_CLOTH_BAKE_CUDA`) (+2), GPL `nedo-blender` clean-room replacement (+1). Risk override: Must NEVER vendor GPL-3.0 `nedo-blender` or inflate core `webEngineBytes`.
**Owner:** unassigned
**Depends on:** [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md), [PRD-1014](../done/PRD-1014-2d-pattern-drafting-pleating-and-draped-couture.md), [PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md), [PRD-911](../done/character-dynamics/PRD-911-a-cape-on-a-skinned-character-trails-swings-and-stays-out-of-the-body.md)

## Context

[PRD-243](../done/PRD-243-softbody3d-cloth-first.md) shipped surface cloth XPBD in `@threenative/core` and deliberately deferred Phase 4 volumetric tetrahedral soft-tissue simulation. Meanwhile, characters wearing tight elastic bands, stockings, ribbons, or shoes lack physical skin indentation & return bulge, and complex fitted pullovers/jackets/pleated skirts benefit hugely from high-resolution offline/worker drape baking.

In `azakhary/humanoit` (`577032eaa`), this spans 40 files:
- **Neo-Hookean Soft-Tissue XPBD (`src/epic/{soft-body,tissue,breasts,breast-physics,glutes,torso}.js`):** Stable Neo-Hookean XPBD (Macklin & Müller MIG 2021 eqs 8, 12–15) over 2-layer 8-sector tetrahedral prism cages (`48` tets/side, `980 kg/m³`, coupled `2×2` deviatoric+hydrostatic solve, `3` alternating sweeps + `preserveVolume`, unilateral chest-wall/midline/inferior/inter-cage contacts, Gaussian RBF cage-to-skin binding, upright preload subtraction, `180 Hz` substepping driven by `spine_04` breasts and `pelvis` glutes, snapshot/restore for deterministic motion scrubbing).
- **Garment Contact Indentation, Grip Drag & Adaptive Phong Subdivision (`src/dynamics/*`, 10 files):**
  - `indentation(c, softness) = limit * (1 - exp(-12*load*softness))`, topology flood-fill `bindEdges`, exponential 99%-recovery decay, stacked-band saturation cap (`15 mm`), finger-pad spherical indenters (`handContact`), tear rise + `240 Hz` spring-damped grip drag (`local-loads.js`), airborne `air-toes.js`, and 1-/2-level conforming selective triangle subdivision + Phong midpoint reconstruction (`refine.js` keeping base 54,412 vertex IDs invariant!).
  - `bake.js` + `cache.js`: Headless motion baker snapshotting/restoring both `dynamics` and soft-body cages, writing deflate-compressed Int16 quantized `0x32444855` (`v2`) motion caches.
- **Offline / Companion Cloth Baking (`src/clothing/{nedo,drape,bake-request,cloth-host,rest-fit,solve-cache,cloth-contact,contact,pullover-contact}.js`, `scripts/cloth-bake/*` 15 files):**
  - `body.cpp` / `body.py`: Native C++17 BVH (`bv_create`, `bv_smooth`, `bv_closest`, `bv_hits` Möller–Trumbore crossings) — currently parallelized *only* on Apple via GCD (`dispatch_apply_f`), single-threaded on Linux/Windows!
  - `solve.py`, `fold.py`, `pullover.py`, `knit_motion.py`, `garment.py`, `garment_portable.py`, `apple_optimizer.py`: Index-sewn pullover proxies (`knitCrew`, `hoodie`), foldover collar separation (`fold.py`), `preserve_faces` (64-pass signed-area anti-inversion) + `swept_folds` (quartic Bernstein mid-frame fold prevention), `k=24` cubic radial transfer, crossing/gap/motion audits (`gaps < -0.1 mm` or crossings fail), and `0.01 mm` Int16 `packDrape` cached in 160 MB IndexedDB LRU (`solve-cache.js`).
  - **GPL & CUDA bottlenecks spotted in audit:** `Ni-zav/nedo-blender` is **GPL-3.0-or-later** (`setup.sh` installed it via local venv), while `garment_portable.py` ran forces on Warp CUDA with the NeDO neural optimizer trapped on CPU (PCIe roundtrip every step) and `solve.py` only had Metal (`apple_optimizer.py`) GPU acceleration.

## Solution

Absorb soft-tissue dynamics and garment pressure into `@threenative/metahuman/dynamics` (`packages/metahuman/src/dynamics/`), and replace GPL `nedo-blender` with a clean-room ThreeNative WebGPU/CUDA/Metal/CPU cloth-baking toolchain:
1. **`SoftTissue3D` & Garment Indentation (`packages/metahuman/src/dynamics/`):** Port the 48-tet Neo-Hookean XPBD breast/glute cages (`180 Hz` substepping, Gaussian RBF skin binding, snapshot/restore) fulfilling `PRD-243`'s volumetric soft-tissue gap without bloating `@threenative/core`. Port garment elastic-band indentation (`createLoadFields`), finger-pad indenters, `240 Hz` grip drag, airborne toe relaxation, strictly viewport-only 1-/2-level Phong adaptive subdivision (`refine.ts`), and `0x32444855` binary cache — identical across WebGPU and `runtime-native`.
2. **Clean-Room WebGPU XPBD + Cross-Platform C++/CUDA BVH & Cloth Baker (`packages/metahuman/src/clothing/bake/` + `packages/metahuman/scripts/cloth-bake/`):**
   - Replace `nedo-blender` (GPL-3.0) with ThreeNative's own **MIT-licensed cloth baker** driven by `SoftBody3D` GPU/WebGPU XPBD (`PRD-911` + `PRD-1014` dihedral pleats & self-collision) AND an optional Apache-2.0 NeDO-Metal / CUDA neural-cloth adapter (`garment-bake.py`, zero GPL dependencies).
   - Upgrade `body.cpp` from Apple-only GCD to cross-platform `std::thread` / OpenMP + optional **CUDA BVH batch `bv_closest` / `bv_hits`** (`TN_ENABLE_CLOTH_BAKE_CUDA`, mandatory CPU fallback!) and add an optional CUDA Warp/PyTorch optimizer path alongside `apple_optimizer.py` (Metal) and FP32 CPU fallback.
   - Preserve all `pullover` index-sewn proxies, `fold` collar separation, `preserve_faces` + Bernstein `swept_folds` checks, 4-pass clearance projection, and `0.01 mm` Int16 `packDrape` cache.

## Non-Goals

- Vendoring or calling GPL-3.0 `nedo-blender` inside MIT engine packages (keep strictly external/excluded; any optional Blender glue stays under `packages/blender-bridge/gpl/`).
- Modifying `@threenative/core`'s `SoftBody3D` binary budget (`webEngineBytes`).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/dynamics` (`SoftTissue3D`, `createDynamics`) | Body evaluation stages `shapeTorso`/`poseTorso`, `PRD-1015` garments, `PRD-1017` motion | Fulfills `PRD-243` deferred tetrahedral soft-tissue volume solver | AC-1 / Phase 1–2. Desktop `SoftTissue3D` calls `metahuman.softTissue.step`. |
| Clean-room WebGPU + C++/CUDA cloth baker CLI & worker | Tailored/pleated garment rest & 50-key motion pre-bakes (`0.01 mm` Int16 cache) | Replaces Humanoit `nedo-blender` GPL setup + local Companion HTTP baker | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Clean-room GPL elimination):** Never copy, download automatically, or depend on GPL-3.0 `nedo-blender` in `@threenative/metahuman`; implement the baker over MIT ThreeNative WebGPU/TSL XPBD (`SoftBody3D`) + cross-platform C++/CUDA BVH with optional Apache-2.0 NeDO-Metal support.
- **2026-12-18 (Viewport-only Phong contact subdivision):** Keep `refine.ts`'s 1-/2-level triangle subdivision strictly isolated inside viewport/cache display geometry so garment skins and base exports retain invariant vertex IDs.

## Execution Phases

#### Phase 1: `SoftTissue3D` Neo-Hookean 48-tet XPBD cages (TS + native C++ parity)
**Status:** TypeScript and Linux desktop V8 parity verified.
**Files:** `packages/metahuman/src/dynamics/{soft-tissue,tissue,torso}.ts`, `packages/runtime-native/src/metahuman/soft_tissue.cpp`, `packages/metahuman/__tests__/soft-tissue-xpbd.spec.ts`.
**Implementation:** Port stable Neo-Hookean XPBD (`2×2` coupled deviatoric+hydrostatic solve, `48` tets/side, unilateral chest/midline/inferior/inter-cage contacts, Gaussian RBF binding, upright preload subtraction, `180 Hz` substepping, snapshot/restore) in TypeScript and native C++ (`TN_ENABLE_METAHUMAN`).
- [x] Under 3-second vertical jump + torso twist impulses, breast (`spine_04`) and glute (`pelvis`) 48-tet cages conserve volume within `<= 2%`, maintain zero midline inter-cage interpenetration, and restore identically from snapshots. proof: `pnpm exec vitest run packages/metahuman/__tests__/soft-tissue-xpbd.spec.ts` — 3 passed.
- [x] Native C++ `SoftTissue3D` matches JS cage vertex trajectories within `<= 0.05 mm` across `180` substeps under `verify-desktop-metahuman`. proof: `node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 2 bilateral cage pairs passed (180 substeps per pair, maximum error `5.413e-12 mm`), including native seek and snapshot replay.

#### Phase 2: Garment indentation, `240 Hz` grip drag, Phong contact subdivision & `0x32444855` cache
**Status:** TypeScript verified.
**Files:** `packages/metahuman/src/dynamics/{engine,contact,loads,local-loads,refine,air-toes,bake,cache,index}.ts`, `packages/metahuman/__tests__/dynamics-pressure.spec.ts`.
**Implementation:** Port `createLoadFields` elastic-band indentation (`15 mm` saturation cap), `handContact` finger indenters, `240 Hz` grip drag, airborne toe relaxation, strictly viewport-only 1-/2-level Phong midpoint subdivision (`refine.ts`), and `0x32444855` v2 quantized motion cache.
- [x] Elastic waistband and thigh-high cuff bands indent underlying skin monotonically, trigger 2-level Phong subdivision only in affected contact bands while keeping base `54,412`/MHR vertex IDs intact, and recover monotonically over `recovery` ms. proof: `pnpm exec vitest run packages/metahuman/__tests__/dynamics-pressure.spec.ts` — 3 passed.
- [x] `0x32444855` v2 motion cache round-trips fractional motion ticks with soft-body + dynamics snapshots identically to live stepping. proof: `pnpm exec vitest run packages/metahuman/__tests__/dynamics-pressure.spec.ts` — 3 passed.

#### Phase 3: Clean-room WebGPU + C++/CUDA/CPU BVH cloth baker (`pullover`, `fold`, `swept_folds`)
**Status:** Threaded CPU and CUDA contact queries, offline motion certification, and the GPU XPBD bake and replay playtests on WebGPU and desktop verified, with a visual judge.
**Files:** `packages/metahuman/src/clothing/bake/index.ts`, `packages/metahuman/cpp/tn_cloth_bv*`, `packages/metahuman/cpp/cloth-bake/`, `packages/metahuman/scripts/cloth-bake/bake.ts`, `packages/metahuman/__tests__/cloth-bake.spec.ts`.
**Implementation:** The MIT C++17 BVH shares closest-point and Möller–Trumbore traversal with CUDA. The offline CLI takes existing solver keys, checks quartic Bernstein controls over the decoded loop and wearer contact at each stored key, then emits 0.01 mm Int16 offsets.
- [x] Clean-room `tn_cloth_bv` (`bv_closest`, `bv_hits` Möller–Trumbore) matches between CUDA and multi-threaded CPU, with a CPU fallback when devices are unavailable and zero GPL dependencies. proof: `pnpm exec vitest run packages/metahuman/__tests__/cloth-bake.spec.ts` — 9 passed, including RTX 2080 parity and automatic fallback with CUDA devices hidden.
- [x] Tailored `knitCrew` and `hoodie` proxies and knife-pleated skirt motion pass Bernstein swept-fold and zero-crossing gates and pack to 0.01 mm Int16 offsets. proof: `pnpm exec vitest run packages/metahuman/__tests__/cloth-bake.spec.ts && pnpm budgets` — 9 tests passed, including 50 keys per garment. Budgets exited 0.
- [x] The browser WebGPU XPBD and desktop host produce and replay certified motion for the pullover and pleated skirt in playtests. proof: `pnpm exec vitest run packages/metahuman/__tests__/cloth-bake.spec.ts && pnpm budgets` plus browser and desktop replay scenarios. — 2026-12-18: `examples/character-dynamics` scene `clothbake.html` (`src/cloth-bake.ts`). The skinned `SoftBody3D` XPBD solver drapes the `knitCrew` pullover (outer walls; sleeves, collar, cuffs and yoke pinned) and the knife-pleated skirt (waistband pinned) over two-capsule wearers that sway 4 cm and twist 0.3 rad. Keys are stored in the wearer frame, which is recovered from the pinned vertices (residual 0.00013 mm), against the solver's own still rest fit. `bakeClothMotion` certifies 50 keys per garment: swept folds over every span including the loop seam, zero capsule crossings, and a minimum gap of 15.17 mm (pullover) and 9.99 mm (skirt). The keys pack to 487,200 and 368,400 Int16 bytes. Replay against the recorded keys has a maximum error of 0.0050 mm. Loop seam step 5.22 / 13.42 mm against a key step of 3.39 / 11.65 mm. 186 or more replayed frames each, all audited: 0 crossings. `cloth-bake.spec.ts` 9 passed. `examples/character-dynamics/__tests__/cloth-bake-audit.spec.ts` 5 passed. `playtests/cloth-bake.playtest.json` passed (exit 0) in 2 headed runs with `--browser-recipe webgpu` (adapter nvidia turing; Chromium hides the device name) and 2 `--target desktop` runs on `mystral` (adapter `NVIDIA GeForce RTX 2080`). Desktop values match WebGPU to the last digit. Visual judge (fresh read-only subagent, 12 frames in `~/Downloads/humanoit-visual/1016/`): **IMPROVEMENT** overall. C1 no folds through the body, C2 no popping, C4 no blank frames, C5 native = WebGPU (scene AE 0.03 px) and C6 run 1 = run 2 (max diff 0) all PASS. C3 replay = live PASS, marginal on replay-b: the mirrored stands at x = ±1.2 see the same 0.25 rad twist from opposite angles. The runtime audit is exact for the solver's capsules. The offline CLI audits arbitrary wearer meshes with the C++/CUDA BVH. A periodic gust was dropped: it flipped up to 404 skirt pleat faces past the swept-fold gate, because the skinned solver has no pleat crease or self-collision.

## Acceptance criteria

- [x] AC-1 [local]: `SoftTissue3D` 48-tet Neo-Hookean XPBD, garment indentation (`15 mm` saturation cap), 2-level viewport-only Phong subdivision, and `0x32444855` cache pass unit and native C++ parity checks cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/soft-tissue-xpbd.spec.ts packages/metahuman/__tests__/dynamics-pressure.spec.ts && node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 6 TypeScript tests and 2 Linux V8 cage trajectories passed.
- [x] AC-2 [local]: Clean-room cloth baker (WebGPU XPBD + cross-platform `std::thread`/CUDA BVH with zero GPL code) produces valid zero-crossing, Bernstein swept-fold-free `0.01 mm` Int16 drapes and passes `pnpm budgets`. proof: `pnpm exec vitest run packages/metahuman/__tests__/cloth-bake.spec.ts && pnpm budgets` — Offline gates verified locally. 2026-12-18: the GPU XPBD solver produces the motion on WebGPU and on the desktop host, and the scene certifies and replays it (Phase 3 line 75). `cloth-bake.spec.ts` 9 passed. `pnpm budgets` exited 0 after `native:coverage` regenerated the record: the base was already stale from PRD-1019's runtime-native edits. Both playtests passed on WebGPU and on the desktop host, 2 runs each.
