---
prd_contract: v1
---

# PRD-1017 — Unified 1,185/52-Joint Rigging, PBIK, Motion Stream & Speech-to-Face

**Status:** PARTIAL
**Priority:** P1 — Delivers the unified 1,185-joint & 52-joint Mixamo game rig, exact 4-weight QP & multi-weight (`>4`) skinning, full-body PBIK & RBF correctives, chunked motion streaming, and `UHV1` audio-to-face speech animation, gating PRDs 1018 and 1019.
**Complexity:** 9 (HIGH) — 11+ implementation files (+3), unified 1,185-joint rig + branch-and-bound QP 4-wt reducer + `>4`-wt `enableFullSkin` + PBIK + 215-ctrl RBF + sparse `LDL^T` facial transfer + paged streaming + ONNX `UHV1` speech (+2), crosses `@threenative/core`, `@threenative/assets`, `@threenative/metahuman/rig`, and `runtime-native` C++ shader/skinning (+2), external Speech2Face UE 5.9 ONNX BYO dependency (+1). Risk override: Coordinates directly with open PRDs 354, 486, 760, and N11 without duplicating mixer or clip-op semantics.
**Owner:** unassigned
**Depends on:** [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md), [PRD-1005](PRD-1005-momentum-human-rig-parametric-body-engine.md), [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md)

## Context

ThreeNative has `SkeletalMesh3D`, `AnimationPlayer`/`Composer`/`BlendSpace`, `SkinnedBatch`, `RigPreparation`, and `threenative-animation-mcp` ([PRD-760](../animation/PRD-760-animation-mcp.md)), plus open work on rig unification ([PRD-354](../animation/PRD-354-an-imported-rig-instances-and-poses-correctly-once.md)), character LOD ([PRD-486](../open-world/PRD-486-characters-get-a-lod-chain.md)), and native animation ([N11](../native-engine/N11-native-animation/README.md)). However, ThreeNative currently lacks:
- A unified 1,185-joint MetaHuman rig (`342` body + `843` `FACIAL_*`) AND a 52-joint Mixamo game-rig reducer (`reduceGameRig`),
- Exact branch-and-bound QP `>4→4` skin weight reduction (`bestFour`) AND full multi-weight (`JOINTS_0..N`/`WEIGHTS_0..N`) GPU skinning (`>4` weights per vertex),
- Sparse glTF morph compaction + tangent repair,
- 215-control Gaussian/Z-twist RBF pose correctives + load-bearing dual-leg IK + sagittal torso clearance + full-body PBIK (`createFBIK`),
- Paged chunked long-take streaming (`4,655+` frame sitting takes, `<= 30,000` keys) & parallel worker garment/hair-checkpoint baking,
- Audio-to-face (`UHV1` 50 fps ONNX Speech2Face + open viseme providers).

In `azakhary/humanoit` (`577032eaa`), this spans 75 files:
- **`src/rig/*` (16 files) & `scripts/rig/*` (6 files):** `combined.js` (1,185 joints bridging body + teeth/eyes/brows/lashes), `alignment.js`, `reduce.js` (exact branch-and-bound / Schur-complement QP `bestFour` across 51 ARKit + body/finger poses + neck-seam penalty `250`), `body-fit.js`, `multi.js` + `influences.js` (full-weight `JOINTS_0..N`/`WEIGHTS_0..N` shader + `MeshDepthMaterial`/`MeshDistanceMaterial` + `applyBoneTransform()`), `morphs.js` (`ARK1` 51-ARKit binary + `<1e-6` noise filter), `surface.js` (welded morph normals + orthogonal tangents), `sparse.js` (hoist root, glTF 2.0 sparse morphs, clock dedup), `transfer.js` (sparse $LDL^T$ `facialTransfer` residual solver clamped at `8 mm`), `animation.js` (`5500` frames, quaternion hemisphere continuity, `0.35s` `shapeReel`), `game.js` (52-joint Mixamo reduction + rigid prop attach + 51 blendshapes), `garments.js`, `schema.js`.
- **`src/posing/*` (14 files) & `scripts/posing/bench.mjs`:** FK + sparse LBS (`3×4` palette), `7` stances + JSON pose templates (`asian`, `kawaii`, `sitting`), auto-grounding `y=0`, analytic two-link limb IK + knee/elbow ray aiming + `hipDrag` + 4-vertebra `torso` (`ik.js`), load-bearing dual-leg IK + ankle-safe `prepareFootLock` (`legs.js`), 215-control LU Gaussian swing/Z-twist RBF correctives (`correctives.js`), symmetric `balanceShoulders` (`shoulders.js`), sagittal `64×64` torso-heightfield arm clearance + `19`-pass contact relaxation (`clearance.js`), bind-pose fold cleanup (`cleanup.js`), and `SKN1` shape-dependent 12-weight skinning (`skin.js`).
- **`src/motion/*` (36 files):** Seamless procedural 45.3s `Idle` (`clip.js`), 5s routines (`routines.js`), `faceCSV` (`<= 100k` samples, `sequences.js`), self-contained `.glb`/`.fbx` MetaHuman/Mixamo/SOMA retargeter with T/A-pose auto-calibration (`external.js`), PBIK (`createFBIK`, `20` sub-iters, hinge limits) + `plantedStance` (`retarget*.js`), parallel worker standing/long-take dynamic preview & paged chunked IndexedDB streaming (`take.js`, `sitting*.js`, `preview-*.js`, `Int16` `0.05 mm` body / `0.01 mm` face + `packLockMotion` hair checkpoints), and `voice.js` (`16 kHz` PCM -> `/api/voice/bake`).
- **`scripts/speech/*` (2 files) & `services/speech.mjs`:** `metahuman.py` extracting ONNX from UE 5.9 `NNE_AudioDrivenAnimation_{AudioEncoder,AnimationDecoder}.uasset`, mapping `81` GUI -> `251` raw channels at `50 fps` -> `UHV1` (`0x55485631`) Uint16 stream.

## Solution

Split cleanly across `@threenative/core` (generic multi-weight skinning), `@threenative/assets` (sparse glTF morph compaction), `@threenative/runtime-native` (owned C++ multi-weight skinning + RBF/PBIK parity), and `@threenative/metahuman/rig` (`packages/metahuman/src/rig/`):
1. **Multi-Weight Skinning & Sparse glTF Compaction (`packages/core/src/multi-skin.ts`, `packages/assets/src/passes/sparse-morphs.ts`, `runtime-native`):** Promote full multi-weight skinning (`JOINTS_0..N`/`WEIGHTS_0..N`, depth/distance shadow & CPU `applyBoneTransform()` bounds) to `@threenative/core` + owned C++ engine skinning shader (keeping `webEngineBytes <= 4,544,512` B), and add sparse `VEC3` glTF morph target compaction + animation clock deduplication in `@threenative/assets` (reusable by `PRD-486` and all skeletal characters).
2. **Unified 1,185/52-Joint Rig, QP Reducer, RBF Correctives & PBIK (`packages/metahuman/src/rig/`):** Port `combined.ts` (`1,185` joints across body + teeth/eyes/brows/lashes), exact Schur-complement branch-and-bound QP 4-weight reducer (`bestFour` with neck penalty `250`), `game.ts` (`52`-joint Mixamo reduction), `ARK1` 51-ARKit morphs, sparse $LDL^T$ `facialTransfer`, `SKN1` shape skinning, `215`-control Gaussian/Z-twist RBF correctives + `balanceShoulders`, load-bearing dual-leg IK + `prepareFootLock`, sagittal `64×64` arm clearance + 19-pass contact relaxation, and full-body PBIK + retargeting (integrating cleanly with `RigPreparation` in [PRD-354](../animation/PRD-354-an-imported-rig-instances-and-poses-correctly-once.md) and clip verification in [PRD-760](../animation/PRD-760-animation-mcp.md)). Expose C++ RBF/PBIK parity under `TN_ENABLE_METAHUMAN`.
3. **Chunked Motion Streaming & Pluggable Speech-to-Face (`packages/metahuman/src/rig/{motion,stream,voice}/`):** Port procedural `Idle`/routines, `faceCSV`, external GLB/FBX retargeting, worker-pooled standing/long-take paged chunk streaming (`Int16` 0.05/0.01 mm + lock-hair checkpoints), and `UHV1` `50 fps` speech-to-face (`ISpeechToFaceProvider` supporting BYO UE 5.9 ONNX Speech2Face with CUDA `CUDAExecutionProvider` + `CPUExecutionProvider` fallback, plus pluggable open audio-viseme providers so apps work without Epic speech weights).

## Non-Goals

- Replacing `AnimationMixer` or `animation-mcp`'s clip ops ([PRD-760](../animation/PRD-760-animation-mcp.md), [N11](../native-engine/N11-native-animation/README.md)).
- Bundling Epic's proprietary `NNE_AudioDrivenAnimation_*.uasset` weights inside ThreeNative.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Multi-weight skinning (`JOINTS_0..N`) & sparse morph pass | `SkeletalMesh3D` / glTF cook (`@threenative/assets`) + owned C++ engine | Eliminates 4-bone truncation distortion on necks/faces | AC-1 / Phase 1 |
| `@threenative/metahuman/rig` (`1,185` / `52` rigs, QP, RBF, PBIK) | Character assembly, export (`PRD-1019`), pose gizmos, retargeting (`PRD-1018`) | Adds missing body+face unification, RBF, and PBIK | AC-1 / Phase 1–2 |
| Chunked motion streamer & `UHV1` speech-to-face | Character animation/talking playback across web + desktop | Enables streaming multi-minute takes & audio lip-sync | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Multi-weight skinning in `core` + native engine):** Because 4-bone truncation on MetaHuman neck/face seams affects any multi-bone character (`PRD-465` explicitly logged this limitation), multi-weight `JOINTS_0..N`/`WEIGHTS_0..N` support belongs in `@threenative/core` + `runtime-native`, with exact `bestFour` QP reduction in `@threenative/metahuman/rig` for strict 4-bone game exports.
- **2026-12-18 (Pluggable speech-to-face provider):** Support Epic UE 5.9 `NNE_AudioDrivenAnimation` ONNX models as an optional BYO local provider (CUDA + CPU ONNX) behind `ISpeechToFaceProvider`, paired with a clean open PCM-envelope/viseme fallback for CI and commercial games without UE weights.

## Execution Phases

#### Phase 1: Unified 1,185/52-joint rig, QP 4-wt reducer, multi-weight skinning & sparse morphs
**Status:** PARTIAL (2026-12-18) — TypeScript rig assembly and export pass on synthetic head DNA. Rendered GPU parity and the native `standard.cpp` implementation remain open.
**Files:** `packages/core/src/multi-skin.ts`, `packages/assets/src/passes/sparse-morphs.ts`, `packages/runtime-native/src/engine/shader/standard.cpp`, `packages/metahuman/src/rig/{combined,alignment,reduce,body-fit,multi,morphs,surface,sparse,transfer,animation,game,garments,schema,index}.ts`, `packages/metahuman/__tests__/rig-unification.spec.ts`.
**Implementation:** Port 1,185-joint unification, Schur-complement QP `bestFour` 4-weight reducer, `JOINTS_0..N`/`WEIGHTS_0..N` multi-weight skinning across WebGPU TSL + owned C++ engine + `applyBoneTransform()`, sparse morph glTF compactor, `ARK1` 51-ARKit mapper, sparse $LDL^T$ `facialTransfer`, and 52-joint Mixamo game rig reducer.
- [x] Unified 1,185-joint and 52-joint Mixamo GLB exports bind all sub-parts cleanly, QP `bestFour` beats naive top-4 truncation across 51 ARKit + finger poses (zero neck-seam spikes), `facialTransfer` holds residuals `<= 8 mm`, and sparse morph GLBs load cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/rig-unification.spec.ts`
  - Wave 2 proof: the rig spec passed 17/17. Both GLBs load through `GLTFLoader` with skeletal bindings and 51 synthetic ARKit morphs. The weighted transfer reduces the test residual below 2 mm and clamps each joint correction to 8 mm. The body/face test uses generated DNA and preview targets. Production head output from PRD-1007 remains unverified.
- [ ] Multi-weight `JOINTS_0..N` skinning passes CPU/GPU parity & `pnpm budgets` (`webEngineBytes <= 4,544,512`). proof: `pnpm typecheck && pnpm budgets`
  - Wave 1 proof: the rig spec covers CPU reference results, generated WGSL for morphs and displacement in main and shadow passes, and classic shader/depth-material hooks. `pnpm typecheck && pnpm budgets` exited 0. Rendered GPU parity and native `standard.cpp` remain open. The budget check skipped `webEngineBytes` because the Wasm engine was absent.

#### Phase 2: 215-ctrl RBF pose correctives, `SKN1` skinning, load-bearing IK, clearance & PBIK
**Status:** DONE (2026-12-18) — TypeScript posing and desktop C++ RBF/PBIK transform parity pass on synthetic rigs and coefficient tables.
**Files:** `packages/metahuman/src/rig/posing/{index,poses,ik,legs,correctives,shoulders,clearance,cleanup,skin,retarget,retarget-data,retarget-pbik}.ts`, `packages/runtime-native/src/metahuman/rig_pbik.cpp`, `packages/metahuman/__tests__/rig-posing-pbik.spec.ts`.
**Implementation:** Port 215-control Gaussian/Z-twist RBF solvers + `balanceShoulders`, `SKN1` shape-dependent skinning, load-bearing dual-leg IK + `prepareFootLock`, limb/hip/torso drag IK, sagittal `64×64` arm clearance + 19-pass contact relaxation, bind fold cleanup, and full-body PBIK + MetaHuman/Mixamo/SOMA retargeting with native C++ parity (`TN_ENABLE_METAHUMAN`).
- [x] Dual-leg IK + `prepareFootLock` level soles within `<= 0.2 mm` across `stride`/`squat`/`contrapposto`/`sitting`, `createFBIK` converges within 20 sub-iterations respecting knee/elbow hinge limits, and `balanceShoulders` preserves asymmetric arm elevation. proof: `pnpm exec vitest run packages/metahuman/__tests__/rig-posing-pbik.spec.ts`
  - Wave 2 proof: the posing spec passed 14/14, including planted sole tolerance, independent shoulder activations, hinge-limited pins, 215-control RBF, SKN1 and sagittal contact. The native review added late LU pivoting and missing-binding rejection regressions. `pnpm exec vitest run packages/metahuman/__tests__/rig-posing-pbik.spec.ts` passed 16/16.
- [x] Native C++ RBF/PBIK contract matches TypeScript transforms within `0.05 mm` / `0.05°` under `verify-desktop-metahuman`. proof: `node packages/runtime-native/scripts/verify-desktop-metahuman.mjs`
  - Native wave proof: `CMAKE_BUILD_PARALLEL_LEVEL=6 nice -n 10 node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` exited 0 on Linux V8. The public rig APIs dispatched to C++ for six RBF and six PBIK poses. Maximum differences were 0 mm / 0.000001708° for RBF and 0.000003037 mm / 0.0008175° for PBIK, including Float32 rotations. Four malformed inputs were rejected and the existing bindings contracts passed. The desktop gate passed again after rebasing onto epic head `b08f3c0b24`, with MHR, head tissue/RBF and RBF/PBIK reporting parity in the same run. The `native:coverage` retry executed 56 native contract targets and met the WebSocket floor at 90.43%. `pnpm budgets` and the changed-file Biome check exited 0. The gate passed on epic head `7e75f168e8` with extremity articulation/contact parity in the same run (seven frames, two malformed inputs rejected). After rebasing onto `a0e7cce98b`, the desktop gate and `pnpm budgets` exited 0 again, with the same native sources and coverage digest.

#### Phase 3: Paged chunked motion streaming & `UHV1` speech-to-face pipeline
**Status:** PARTIAL (2026-12-18) — Wave 3 TypeScript paging and UHV1 pass on synthetic motion and PCM. The shared playtest and optional BYO model remain open.
**Files:** Wave 3 ships `packages/metahuman/src/rig/motion/{sitting-stream,voice}.ts` and `packages/metahuman/__tests__/motion-speech.spec.ts`. Remaining Phase 3 files cover animation authoring/import, preview workers, BYO speech staging and the shared playtest.
**Implementation:** Port procedural `Idle`/routines, `faceCSV`, external GLB/FBX clip loader, worker-pooled paged chunk streaming (`Int16` 0.05/0.01 mm + lock-hair checkpoints), and `UHV1` 50 fps audio-to-face (`ISpeechToFaceProvider` with CUDA/CPU ONNX script + clean open audio-viseme fallback); verify on WebGPU and desktop host.
- [x] Paged motion stream scrubs smoothly backward/forward across page seams without frame pops or leaks, and `UHV1` speech pipeline encodes deterministic 50 fps `Uint16` channels from synthetic 16 kHz audio via the open PCM fallback and the pluggable provider contract. proof: `pnpm exec vitest run packages/metahuman/__tests__/motion-speech.spec.ts`
  - Wave 3 proof: 8/8 passed. A synthetic 4,655-frame take covers both scrub directions, the bounded page cache and the short final key interval. Separate cases check cold body/face/groom seams, disposal, malformed data and exact little-endian UHV1 bytes from synthetic PCM and provider weights. The page source owns worker baking and persistent hair checkpoints. BYO ONNX CUDA/CPU inference remains pending under Blocked on.
- [ ] Shared WebGPU and native desktop playtests run multi-weight skeletal deformation, RBF shoulder/hip correctives, PBIK, and `Idle`/speech facial animation cleanly. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-rig/playtests/rig-motion.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-rig/playtests/rig-motion.playtest.json --target desktop`
  - Deferred to the shared desktop/WebGPU wave, including `Idle`/routine playback. Procedural clip authoring, CSV/GLB/FBX import, preview-worker baking and BYO speech staging were outside the Wave 3 TypeScript brief.

## Acceptance criteria

- [ ] AC-1 [local]: Unified 1,185/52-joint rig, QP 4-wt reducer, multi-weight skinning (`JOINTS_0..N`), sparse morphs, 215-ctrl RBF correctives, and full-body PBIK match across TypeScript, WebGPU, and native C++ within `<= 0.05 mm` while keeping `webEngineBytes <= 4,544,512`. proof: `pnpm exec vitest run packages/metahuman/__tests__/rig-unification.spec.ts packages/metahuman/__tests__/rig-posing-pbik.spec.ts && node packages/runtime-native/scripts/verify-desktop-metahuman.mjs && pnpm budgets` — Evidence: 31/31 synthetic TypeScript tests passed in Wave 2. Linux V8 RBF/PBIK parity passed in the native wave. `pnpm budgets` exited 0 after refreshing native coverage and measured the existing Wasm pair at a maximum 4,319,781 B against the 4,544,512 B ceiling. Rendered WebGPU/C++ skinning parity remains open.
- [ ] AC-2 [local]: Paged motion streaming, `UHV1` speech-to-face (`ISpeechToFaceProvider`), and multi-weight character animation pass both browser WebGPU and native desktop playtests. proof: `pnpm exec vitest run packages/metahuman/__tests__/motion-speech.spec.ts && node packages/playtest/dist/runner/cli.js examples/metahuman-rig/playtests/rig-motion.playtest.json --target desktop` — Evidence: Wave 3 motion/speech spec passed 8/8. The shared browser and desktop playtests remain open.

## Blocked on

- UE 5.9 `NNE_AudioDrivenAnimation_{AudioEncoder,AnimationDecoder}.uasset` ONNX neural validation requires user-supplied UE 5.9 Speech2Face assets locally; open audio-viseme fallback and synthetic `UHV1` fixtures run unblocked in CI.
