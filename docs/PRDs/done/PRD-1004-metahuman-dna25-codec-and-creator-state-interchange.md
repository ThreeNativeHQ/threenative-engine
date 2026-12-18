---
prd_contract: v1
---

# PRD-1004 — MetaHuman DNA 2.5 Codec & Creator State Interchange

**Status:** DONE (2026-12-18; live BYO specimen validation stays under Blocked on)
**Priority:** P1 — Unblocks MetaHuman DNA 2.5 read/write, deterministic BYO staging, and `.body`/`.face` Creator state interchange gating PRDs 1006, 1007, 1017, and 1020.
**Complexity:** 8 (HIGH) — 11+ files (+3), multi-endian binary DNA/Eigen codecs (+2), crosses native/WASM/Python BYO boundary (+2), external UE 5.9 provenance pipeline (+1). Risk override: Clean-room reimplementation required for `src/dna/face.js` flagged in `humanoit/docs/packages.md`.
**Owner:** unassigned
**Depends on:** [PRD-465](../done/PRD-465-metahuman-expression-lab.md)

## Context

[PRD-465](../done/PRD-465-metahuman-expression-lab.md) shipped `@threenative/metahuman` (`packages/metahuman/src/`) with read-only OpenRigLogic WASM and native C++ expression evaluation (`loadMetaHuman`, `RigEvaluator`, `validateMetaHumanAssets`), documented in [docs/guides/metahuman.md](../../guides/metahuman.md) and [packages/metahuman/README.md](../../../packages/metahuman/README.md). However, ThreeNative currently cannot read/write DNA 2.5 geometry/behavior/RBF layers in TypeScript, derive LODs 1–7 from LOD 0, convert between combined 1,185-joint and headless body DNA, fit eye-shell/tear-line meshes, or import/export MetaHuman Creator `.body` and `.face` binary project states.

In `azakhary/humanoit` (`577032eaa`), this foundation spans 54 files:
- `src/math/mesh.js` — Welded/expanded mesh utilities, CSR triangle-edge topology, `applySkin4`, smoothstep.
- `src/assembly/model.js` — Pure-JS DNA 2.5 geometry/skin reader (`870` head joints / `8` LODs, `342` body joints / `4` LODs).
- `src/dna/*` (12 files: `archive.js`, `compatibility.js`, `face-eyes.js`, `face.js`, `fixed-hashes.js`, `format.js`, `geometry.js`, `identity.js`, `index.js`, `posed-rig.js`, `rig.js`, `state.js`) — Big-endian DNA 2.5 codec (`desc`, `defn`, `bhvr`, `geom`, `rbfb`), barycentric TBN LOD transfer (`54412`/`13575`/`4597`/`1239`), pre-slice `polygonNormals`, 12/8/8/4 skin reduction, 72-RBF behavior regression, 18 FixedCompatibility SHA-256 rigs, Cholesky `estimatePrior`, 20-ring Dirichlet Laplacian `fillHead`, and Gauss-Newton + 20-step Jacobi-CG eye-shell/tear-line fitting (`face-eyes.js`).
- `src/state/*` (7 files: `binary.js`, `body.js`, `face.js`, `index.js`, `normals.js`, `source.js`, `sources.json`) — Little-endian Eigen `.body` (`0x8c3b5f5e` v14/15, 580 GUI floats, 54,412 verts) and `.face` (`0x8c3b5f6e` v2/3, 22 patches / 1,198 modes, 30,705 points, 73,823 LOD normals) codecs with byte-identical passthrough when unmodified.
- `services/character*` (33 files) — Pinned UE 5.9 (`6f69c116a9`) BYO asset downloader & bit-exact archive baker (`character-body/` 120-bit/240-bit BigInt `sincos`/`fma` -> `FRMA`, `character-head/` -> `FACE`, `character-rig/` -> `SKN1`/`UFH1`/`MIX1`, `character-dna/` -> `FBA1`/`FFA1`, `character-maps/` multi-threaded BVH ray baker -> `epic.ao`/`epic.skin`, `character-tools/` deterministic BLAS & Darwin-normalized `pako` archiving, `character/verify.mjs` provenance audit).

**License & clean-room note:** `humanoit/docs/packages.md` flags `src/dna/face.js` for individual provenance review. ThreeNative MUST reimplement the face DNA pack/unpack orchestration cleanly from published OpenRigLogic DNA 2.5 specs and existing `@threenative/metahuman` contracts without copying flagged lines verbatim. Epic UE 5.9 inputs remain strictly local user-supplied BYO assets under Unreal Engine EULA — never committed to git, npm, or Cloudflare R2.

## Solution

Extend `@threenative/metahuman` with a new subpath export `@threenative/metahuman/dna` (`packages/metahuman/src/dna/`) and build-time BYO staging CLI (`packages/metahuman/scripts/stage-character.mjs`), keeping `@threenative/core` and `webEngineBytes` (`4,544,512` B hard limit) untouched:
1. **Mesh & DNA 2.5 Codec (`packages/metahuman/src/dna/`):** Pure-ESM TypeScript big-endian DNA 2.5 reader/writer enforcing `(cm, deg)` units, `(Y-up, +Z fwd)`, `32 MB` size caps, exact `polygonNormals`-before-slice and unsnapped-LOD→`fitEyes`→seam-snap ordering invariants, plus clean-room `face-dna.ts` and `eye-seam-fit.ts`. Zero Node-only deps so the codec runs identically in browser WebGPU workers and the native runtime host (`packages/runtime-native/src/metahuman/`).
2. **Creator `.body` & `.face` State Interchange (`packages/metahuman/src/dna/state/`):** Strict dimension-validated little-endian codecs matching MetaHuman Creator v14/15 `.body` and v2/3 `.face` Eigen memory layouts, including 4-LOD normal recomputation (`state-lods`) and residual-preserving passthrough.
3. **Deterministic BYO UE 5.9 Staging & CUDA Ray-Map Acceleration (`packages/metahuman/scripts/stage-character.mjs`):** Port the 5-stage UE 5.9 staging pipeline (`body`, `head`, `rig`, `dna`, `maps`) with deterministic `Math.fround` / BigInt math and hash-verified provenance ledger. Upgrade the `character-maps` raytracer (`epic.ao` 192 rays, `epic.skin` 48 thickness rays) with an optional CUDA BVH batch kernel (`TN_ENABLE_CLOTH_BAKE_CUDA` / node native addon) and automatic multi-threaded CPU `worker_threads` fallback.

## Non-Goals

- Parametric MHR v1.2.2 body engine ([PRD-1005](../metahuman-humanoit/PRD-1005-momentum-human-rig-parametric-body-engine.md)).
- Body measurement solving, survey slicing, and sculpt fields ([PRD-1006](../metahuman-humanoit/PRD-1006-parametric-body-measurements-survey-and-sculpting.md)).
- Committing Epic MetaHuman `.dna`, `.uasset`, `.pca`, or `FRMA`/`FACE` binaries to git, npm tarballs, or public Cloudflare R2.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/dna` codec | Imported by `@threenative/metahuman/body`, `/head`, `/rig`, and `stage-character.mjs` | Extends read-only `RigEvaluator` from `PRD-465` | AC-1 / Phase 1–2 |
| Creator `.body`/`.face` codec | `@threenative/metahuman/dna` state import/export & `PRD-1020` MCP | New interchange format alongside `bindings.json` | Phase 2 |
| Native + BYO staging CLI | `pnpm --filter @threenative/metahuman stage:character` & native contract test | Replaces Humanoit `companion` auto-converter | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Clean-room `face.js` boundary):** Reimplement DNA face assembly and eye-shell seam fitting from documented OpenRigLogic DNA 2.5 layouts and Gauss-Newton / Jacobi-CG math instead of copying Humanoit's provenance-flagged `src/dna/face.js`.
- **2026-12-18 (Subpath modularity):** Export via `@threenative/metahuman/dna` rather than creating a new workspace package, keeping [Charter §11.5](../../architecture/CHARTER.md) dependency boundaries clean.

## Execution Phases

#### Phase 1: Pure-TS DNA 2.5 codec, LOD transfer, and clean-room eye-seam fitter
**Status:** DONE
**Files:** `packages/metahuman/src/dna/{format,mesh,geometry,rig,rbf,compatibility,identity,face-dna,eye-seam-fit,index}.ts`, `packages/metahuman/package.json`, `packages/metahuman/__tests__/dna-codec.spec.ts`.
**Implementation:** Implement big-endian DNA 2.5 parser/writer (`desc`/`defn`/`bhvr`/`geom`/`rbfb`), CSR mesh topology, barycentric TBN LOD transfer (`54412`→`1239`), pre-slice `polygonNormals`, 12/8/8/4 skin reduction, 72-RBF regression, 18 FixedCompatibility hashes, Cholesky `estimatePrior`, 20-ring Dirichlet `fillHead`, and clean-room Gauss-Newton/Jacobi-CG `eye-seam-fit` enforcing unsnapped-LOD→`fitEyes`→seam-snap order.
- [x] Synthetic body and head DNA 2.5 round-trips bit-identically with `polygonNormals`, 4/8 LOD transfer, skin reduction, and `eye-seam-fit` seam error `<= 0.05 mm`. proof: `pnpm exec vitest run packages/metahuman/__tests__/dna-codec.spec.ts` — 6/6 passed.
- [x] Clean-room DNA/state validation rejects corrupted offsets, endian mismatch, `>32 MB` payloads, and missing required layers with typed `MetaHumanAssetError` codes. proof: `pnpm exec vitest run packages/metahuman/__tests__/dna-codec.spec.ts` — 6/6 passed.

#### Phase 2: Creator `.body` and `.face` Eigen binary state interchange
**Status:** DONE
**Files:** `packages/metahuman/src/dna/state/{binary,body,face,normals,index}.ts`, `packages/metahuman/__tests__/creator-state.spec.ts`.
**Implementation:** Port little-endian Eigen `.body` (v14/15, 580 GUI floats, 54,412 verts) and `.face` (v2/3, 22 patches / 1,198 modes, 30,705 points, 73,823 4-LOD normals) encoders/decoders with strict dimension guards, quaternion hemisphere alignment, and byte-exact passthrough on unmodified inputs. Expose identical state codecs under both web and `threenative-native` exports.
- [x] Synthetic and fixture `.body` (v14/v15) and `.face` (v2/v3) states round-trip within `5e-5` RMS normal delta and preserve exact original bytes when unmodified. proof: `pnpm exec vitest run packages/metahuman/__tests__/creator-state.spec.ts` — 4/4 passed.
- [x] Workspace budgets confirm zero `webEngineBytes` inflation and intact package boundaries after adding `@threenative/metahuman/dna`. proof: `pnpm budgets && pnpm typecheck` — both passed.

#### Phase 3: Native C++ parity, BYO UE 5.9 staging CLI, and CUDA/CPU map baking
**Status:** DONE — synthetic native and staging proofs passed. Licensed specimen validation remains under Blocked on.
**Files:** `packages/metahuman/scripts/stage-character.mjs`, `packages/metahuman/scripts/bake-ray-maps.mjs`, `packages/runtime-native/src/metahuman/{native_bindings.cpp,dna_interchange.cpp}`, `packages/metahuman/src/native/dna.ts`.
**Implementation:** Wire native DNA/state validation parity in `runtime-native` (`TN_ENABLE_METAHUMAN`), implement the deterministic UE 5.9 BYO staging CLI (BigInt `sincos`/`fma`, exact BLAS order, provenance ledger verification, zero bundled Epic bytes), and build dual-path ray-baked AO/thickness (`epic.ao` 192 rays, `epic.skin` 48 rays) with CUDA acceleration and `worker_threads` CPU fallback.
- [x] Native C++ desktop contract (`verify-desktop-metahuman`) validates DNA 2.5 buffer/LOD/rig invariants matching the TypeScript/WASM outputs on synthetic DNA. proof: `CMAKE_BUILD_PARALLEL_LEVEL=6 nice -n 10 node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 14 DNA/state parity cases and the original rig reference contract passed.
- [x] `bake-ray-maps.mjs` produces bit-equivalent AO/thickness maps between the CUDA kernel (when GPU present) and CPU `worker_threads` fallback on a synthetic body mesh, and provenance audit passes with zero Epic assets in tracked trees. proof: `TN_TEST_CUDA=1 pnpm exec vitest run packages/metahuman/__tests__/stage-provenance.spec.ts` — 7/7 passed, including CUDA on RTX 2080 and fallback with no compiler.

## Acceptance criteria

- [x] AC-1 [local]: `@threenative/metahuman/dna` reads/writes synthetic DNA 2.5 (`4` body / `8` face LODs) and Creator `.body`/`.face` states identically on Node/browser and `threenative-native`, with zero core `webEngineBytes` growth. proof: `TN_TEST_CUDA=1 pnpm exec vitest run packages/metahuman` and `pnpm budgets` — 87 passed, 3 licensed specimen checks skipped, budgets exit 0. Node and Chromium agreed on 14 synthetic interchange cases, and all 14 matched desktop native. The rebuilt Wasm maximum is 4,319,781 B of 4,544,512 B, with the web engine source and build path identical to the Phase 1–2 baseline.
- [x] AC-2 [local]: Deterministic BYO staging CLI verifies provenance hashes, exercises CPU and CUDA (when available) ray-map fallback, and passes clean-tree audit without committing any Epic binary. proof: `TN_TEST_CUDA=1 pnpm exec vitest run packages/metahuman/__tests__/stage-provenance.spec.ts` and `CMAKE_BUILD_PARALLEL_LEVEL=2 nice -n 10 node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 7/7 staging tests and 14/14 native interchange cases passed. The licensed specimen is outside this synthetic proof.

## Blocked on

- Local UE 5.9 MetaHuman binary inputs (`body_model.dna`, `SKM_Face.dna`, `geo_and_bindpose.pca`, `hf_variants.binary`, `eyelashes_variants.binary`, `PA_MetaHuman_ARKit_Mapping.uasset`) under gitignored `TN_METAHUMAN_SPECIMEN_DIR` for live BYO full-specimen validation — unblocked by user supplying licensed Unreal Engine MetaHuman content locally.
