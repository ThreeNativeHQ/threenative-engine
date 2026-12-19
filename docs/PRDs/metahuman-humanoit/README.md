# Humanoit Absorption Epic: Full Character, Groom, Cloth, Rigging & Studio Parity

**Status:** PROPOSED (2026-12-18)  
**Priority:** P1 — Establishes the complete 17-PRD architecture (`PRD-1004`–`PRD-1020`) absorbing 100% of `azakhary/humanoit` into ThreeNative without breaking Charter §2/§5b/§11.5, the `4,544,512`-byte core Wasm budget, or third-party licensing boundaries.  
**Upstream Baseline Audited:** [`azakhary/humanoit`](https://github.com/azakhary/humanoit) @ commit `577032eaa47d7a0e7d3e17f314a07f1b88553ba8` (`2026-12-18`)  
**Owner:** unassigned

> **Planning & Mapping Only:** This epic and its 17 child PRDs define the complete ThreeNative-adapted design and verification plan. Zero source implementation code has been authored here.

---

## 1. Whole-Repo Mapping — What ThreeNative Already Has

ThreeNative already ships foundational MetaHuman, animation, hair dynamics, cloth physics, asset cook, and MCP infrastructure across its 19 workspace packages. Absorbing Humanoit builds directly on those foundations instead of creating duplicate runtimes or renderers.

| Existing ThreeNative Surface | What Already Exists | Humanoit Capabilities Mapped Here | Gap / Adaptation Strategy |
| --- | --- | --- | --- |
| `@threenative/metahuman` (`packages/metahuman/`) | Shipped via [PRD-465](../done/PRD-465-metahuman-expression-lab.md): checksum-verified OpenRigLogic WASM + native C++ ABI (`tn_riglogic.h`), `bindings.json` sidecar contract, `loadMetaHuman` handle (joints, morphs, `animatedMaps()`, atomic `setLod()`). | Head/body DNA 2.5 codec, MHR v1.2.2 body solver, Epic/survey measurements, 11-stage head/tissue/RF, dentition/lips, extremities, hair authoring/hybrid locks, clothing/hosiery/jewelry, XPBD soft tissue, unified rig/PBIK/speech, conform/align, studio bake/export, character MCP. | Expand `@threenative/metahuman` via clean **subpath exports** (`./dna`, `./body`, `./head`, `./extremities`, `./hair`, `./clothing`, `./dynamics`, `./rig`, `./conform`, `./studio`, `./mcp`) per [Charter §11.5](../../architecture/CHARTER.md), rather than proliferating workspace packages. |
| `@threenative/core` (`packages/core/`) | `SkeletalMesh3D`, `RigPreparation`, `AnimationPlayer`/`Composer`/`BlendSpace`/`Layers`/`RootMotion`, `SkinnedBatch`, `SoftBody3D` (skinned XPBD cloth), `SpringBoneChain3D`, `HairStrands3D` (TSL guide-strand XPBD), `WindField3D`, `DiscreteLodPlugin`, Unreal 5.8.3 `look` defaults. | Multi-game reusable mechanisms only: multi-weight skinning (`>4` weights), `SoftBody3D` rotating-frame bend & VT/EE cloth self-collision + pleat dihedral constraints, `HairStrands3D` integration with `HairGroom3D`, shared pose/IK primitives. | **Budget guardrail:** `scripts/check-budgets.ts` enforces `webEngineBytes <= 4,544,512` (currently ~3.5 KB headroom). Optional evaluators, WASM solvers, and C++ bridges stay in `@threenative/metahuman/*` or behind `TN_ENABLE_METAHUMAN` / `TN_ENABLE_CLOTH_BAKE_CUDA`. No banned ECS tokens (`archetype`, `createQuery`, `defineComponent`, `System`, `Component`). |
| `@threenative/physics` (`packages/physics/`) | Rapier WASM/native ABI (`CharacterBody3D`, `RigidBody3D`, `Area3D`, `Joint3D`, `softbody-collision.ts`). | Character/limb body collision proxies bridging Rapier rigid colliders with `SoftBody3D` & `HairGroom3D`. | Keep rigid-body physics in Rapier; keep tetrahedral breast/glute soft-tissue (`SoftTissue3D`) and cloth/garment indentation in `@threenative/metahuman/dynamics`. |
| `@threenative/runtime-native` (`packages/runtime-native/`) | Owned Mystral host + C++ WebGPU engine (default for web/desktop); `src/metahuman/native_bindings.{h,cpp}` (`TN_ENABLE_METAHUMAN` OFF by default); `engine/animation/*` (mixer, batch, palettes, pose history); `engine/shader/standard.cpp` (anisotropy, clearcoat, sheen, transmission, 4-bone skinning, morphs). | Native C++ parity arms for Momentum body solver, AnyHair native solver, `UHP1` hair-palette compute, multi-weight (`JOINTS_0..N`) skinning, facial transfer, dermal/eye/hair/fabric shaders, and optional CUDA/OpenMP BVH cloth baking. | Gate heavy native solvers behind opt-in CMake flags (`TN_ENABLE_METAHUMAN`, `TN_ENABLE_CLOTH_BAKE_CUDA`) and `threenative-native` export conditions (`globalThis.__THREENATIVE_NATIVE__.*`). All public character APIs fail closed on parity mismatches (`TN_NATIVE_*_MISSING`). |
| `@threenative/assets` (`packages/assets/`) | `threenative build` glTF-Transform pipeline: KTX2/Basis, Meshopt, xatlas, CUDA lightmap baker, `TN_discrete_lod`, Blender pass. | Sparse glTF morph accessor compaction & clock deduplication (`sparse.js`), skinned/morphed LOD mesh patching (`PRD-486`), portable `.glb`/`.abc`/UDIM bake outputs. | Add sparse morph compaction and preview-patch LOD hooks in `@threenative/assets` without coupling asset cook to `@threenative/metahuman`. |
| `@threenative/procedural-environment` & Cloudflare R2 (`scripts/seed-cf-procedural-catalog.ts`, `create-threenative/src/asset-library/`) | Bake-first editable procedural catalog & viewer backed by Cloudflare R2 public CDN (`gateway.threenative.com`) + Poly Haven CC0 scans (`readKitScan`). | License-clear runtime binaries (`momentum.fmr`, `micro-normal.bin`, `Soft Porcelain v1` maps, BodyParts3D skull `atlas.json`, Poly Haven CC0 knit/fabric scans, starter procedural wardrobe/jewelry presets). | **Zero asset binaries in git:** Publish all distributable binaries to Cloudflare R2 (`<= 25 MB`/asset, slugged, with preview PNG). All procedural garments/jewelry expose grouped bake controls, stable material slots, and caller overrides. |
| `create-threenative` (`packages/create-threenative/`) | Scaffolder, 20+ genre templates (`templates/*/src/render/`), `conventions.json`, kit quality lint (`src/quality/`), CF client. | **All visual appearance:** dermal SSS/diffusion shader, corneal/iris eye shader, Marschner/hybrid hair shader, 11 anti-aliased fabric shaders, teeth/enamel shader, portrait studio lighting & contact-floor PCSS. | Generated editable TypeScript/TSL source under `templates/*/src/render/character/` respecting `scripts/check-core-boundary.ts`'s `RENDER_PORTABLE_CORE_SYMBOLS` allowlist. Add character conventions to `conventions.json`. |
| `@threenative/blender-bridge` | Headless installed Blender invoker (`packages/blender-bridge/gpl/`). | Optional Blender `.abc`/`.fbx` verification (`scripts/hair-studio/verify.py`) and optional external GPL-3.0 bridge isolation. | Never vendor GPL-3.0 code (`nedo-blender`) into MIT runtime packages. |
| `threenative-animation-mcp` (`packages/animation-mcp/`) & `threenative-engine-mcp` (`packages/engine-mcp/`) | `animation-mcp` (`pose-lab` web view, `.anim.json` v4 op-log, `inspect`/`attach`/`modify`/`verify` tools); `engine-mcp` (`engine_search_capabilities` over `capabilities.json`). | `@threenative/metahuman/mcp` character MCP server (15+ tools), build-time calibrator view (`--view`), `@situation`/`@constraint`/`@override`/`@example` capability manifest entries, `conformance` & playtest integration. | Register `@threenative/metahuman/mcp` in `packages/core/mcp/servers.mjs` (or delegate cleanly alongside `animation-mcp`) while keeping external npm MCP deps in `core` per `check-budgets.ts`. |
| `@threenative/ueformat` & `@threenative/raw-unreal` | `ueformat`: skeletal LOD + sparse morphs from `.uemodel`; `raw-unreal`: static-mesh `.uasset` only. | Read-only uncooked UE 5.9 `MaterialInstanceConstant` `.uasset` parser (`material-instance.js`) and `PA_MetaHuman_ARKit_Mapping.uasset` table extractor. | Place pure-TS `MaterialInstanceConstant` parser in `@threenative/ueformat` / `@threenative/metahuman/studio` without breaking `raw-unreal` static-mesh invariants. |
| `@threenative/playtest` (`packages/playtest/`) | Unified Playwright + native desktop/Android/iOS scenario runner, frame budget & visual gates. | Conversion of Humanoit's 87 `scripts/qa/*.mjs` + `scripts/rig|head|eyes|skin|portrait|hair-studio|wardrobe/*.mjs` harnesses. | Author reusable `.playtest.json` scenarios proving web WebGPU and `--target desktop` native parity in every child PRD. |

---

## 2. Existing PRD Reconciliation

| Existing PRD | Current State | Relationship to Humanoit Absorption PRDs |
| --- | --- | --- |
| [PRD-465 — MetaHuman Expression Lab](../done/PRD-465-metahuman-expression-lab.md) | DONE | **Foundation:** `PRD-1004` extends `@threenative/metahuman` from expression-only reading into DNA 2.5 authoring, body/head evaluation, and `.body`/`.face` interchange while keeping `loadMetaHuman` backward-compatible. |
| [PRD-243 — SoftBody3D Cloth First](../done/PRD-243-softbody3d-cloth-first.md) | DONE | **Extended:** `PRD-1014` upgrades `SoftBody3D` with rotating-frame bending and VT/EE self-collision; `PRD-1016` fulfills its deferred tetrahedral volume soft-tissue scope via `@threenative/metahuman/dynamics` (`SoftTissue3D`). |
| [PRD-909](../done/character-dynamics/PRD-909-hair-cards-read-as-hair-under-any-light.md), [PRD-910](../done/character-dynamics/PRD-910-a-running-character-proves-its-cape-and-hair-in-one-scene.md), [PRD-911](../done/character-dynamics/PRD-911-a-cape-on-a-skinned-character-trails-swings-and-stays-out-of-the-body.md), [PRD-912](../done/character-dynamics/PRD-912-hair-swings-with-the-head-and-stays-out-of-the-body.md) | DONE | **Extended:** `PRD-1013` layers Humanoit's 3-pass hybrid lock/card/strand hair renderer (`HairGroom3D`), Marschner BSDF, and anisotropic cloth-hair friction onto `HairStrands3D` and the `templates/starter/src/render/effects/hair.ts` shader. |
| [PRD-914 — Character Dynamics Deferred Bars](../Unreal/PRD-914-character-dynamics-meets-the-bars-the-epic-deferred.md) | OPEN | **Directly Assisted:** `PRD-1013` supplies the real layered hair-card groom asset (`HairGroom3D`) needed for `PRD-914`'s visual judge; `PRD-1014`/`PRD-1016` complement its cloth stretch & collision goals. |
| [PRD-671 — Strand Hair Renderer](../Unreal/rendering/PRD-671-a-character-wears-strand-hair-that-catches-light-along-each-strand.md) | NOT STARTED | **Reconciled:** Resolves the `HairStrands3D` symbol collision (`PRD-912` claimed `HairStrands3D` in `packages/core/src/hair-strands.ts` for GPU strand XPBD simulation). `PRD-1013` introduces `HairGroom3D` for hybrid/strand rendering + Marschner shading and aligns `PRD-671`'s 0.5 px floor & cost gate. |
| [PRD-VQ-14 — Skin Material Qualification](../rendering/PRD-VQ-14-skin-material-qualification.md) | PROPOSED | **Superseded / Fulfilled:** `PRD-1010` absorbs Humanoit's complete d'Eon pre-integrated diffusion, spectral chromophores, LEAN micro-normals, 3D variation, and optional Separable SSS pipeline while preserving `PRD-VQ-14`'s qualification gates. |
| [PRD-VQ-15 — Hair Card Material Qualification](../rendering/PRD-VQ-15-hair-card-material-qualification.md) | PROPOSED | **Coordinated:** `PRD-1013` delivers the gutter-safe optical-depth hair-card atlas and coverage/anisotropy/shadow shader atop `PRD-909`. |
| [PRD-486 — Characters Get a LOD Chain](../open-world/PRD-486-characters-get-a-lod-chain.md) & [PRD-678 — Skinned Cluster Cuts](../Unreal/rendering/PRD-678-a-dense-skinned-body-takes-the-cluster-cut-in-every-view-that-sees-it.md) | PROPOSED / NOT STARTED | **Coordinated:** `PRD-1013` (4-LOD Surface-Nets+meshopt hair), `PRD-1015` (2048-tri patch-based screen-space error preview LOD), and `PRD-1017` (sparse glTF morph compaction + 4-weight QP skin reduction) feed into `PRD-486` and `PRD-678` without conflicting. |
| [PRD-730 — Distant Characters Skin Once](../Unreal/animation/PRD-730-distant-characters-skin-once-and-cost-40-percent-less-cpu.md) & [N11 Native Animation](../native-engine/N11-native-animation/README.md) (`PRD-516`–`518`) | DEFERRED / PROPOSED | **Coordinated:** `PRD-1017` builds multi-weight skinning and chunked motion streaming on top of `SkinnedBatch`, `gpuPose`, and N11's native mixer/palette contracts. |
| [PRD-383 — Rig & Retarget Humanoids](../done/PRD-383-rig-and-retarget-humanoids-through-the-asset-mcp.md), [PRD-354](../animation/PRD-354-an-imported-rig-instances-and-poses-correctly-once.md), [PRD-760 — Animation MCP](../animation/PRD-760-animation-mcp.md), [PRD-VQ-05](../animation/PRD-VQ-05-masked-additive-animation.md) | DONE / IN PROGRESS | **Coordinated:** `PRD-1017` (PBIK, MetaHuman/Mixamo/SOMA retargeting, Mixamo 52-joint game rig export) and `PRD-1020` (Character MCP & narrow calibrator view) reuse `RigPreparation`, `clipPoseError`, and `animation-mcp`'s `pose-lab` pattern without duplicating clip ops. |

---

## 3. Master PRD Index & Dependency Graph

| PRD | Title | Priority | Target Surface | Depends On |
| --- | --- | --- | --- | --- |
| [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md) | MetaHuman DNA 2.5 Codec & Creator State Interchange | P1 | `@threenative/metahuman/dna`, stage CLI | [PRD-465](../done/PRD-465-metahuman-expression-lab.md) |
| [PRD-1005](PRD-1005-momentum-human-rig-parametric-body-engine.md) | Momentum Human Rig (MHR v1.2.2) Parametric Body Engine | P1 | `@threenative/metahuman/body`, native C++, CF R2 | None |
| [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md) | Parametric Body Measurements, Survey & Bind-Space Sculpting | P1 | `@threenative/metahuman/body` | PRD-1004, PRD-1005 |
| [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md) | Parametric Head Sculpting, Hyperelastic Tissue & RF Balance | P1 | `@threenative/metahuman/head`, CF R2 skull atlas | PRD-1004, PRD-1006 |
| [PRD-1008](PRD-1008-procedural-dentition-occlusion-and-lip-relief.md) | Procedural 28-Crown Dentition, Occlusion & Lip Relief | P2 | `@threenative/metahuman/head` (`./dentition`, `./lips`), template TSL | PRD-1007 |
| [PRD-1009](../done/PRD-1009-articulated-extremities-soft-contact-and-nail-plates.md) | Articulated Extremities, Soft Contact & Raised Nail Plates | P2 | `@threenative/metahuman/extremities`, template TSL | PRD-1006 |
| [PRD-1010](../done/PRD-1010-dermal-skin-shading-and-separable-sss.md) | Dermal Skin Diffusion, LEAN Micro-Normals & Separable SSS | P1 | `@threenative/metahuman/studio`, template `skin.ts`, CF R2 | PRD-1006, PRD-1007 |
| [PRD-1011](../done/PRD-1011-portrait-eyes-motion-brows-lashes-and-makeup.md) | Portrait Physical Eyes, Gaze/Blink Motion, Brows, Lashes & Makeup | P2 | `@threenative/metahuman/head` (`./eyes`, `./portrait`), template TSL | PRD-1007, PRD-1010 |
| [PRD-1012](../done/PRD-1012-hair-groom-authoring-anyhair-wasm-and-alembic.md) | Hair Groom Authoring, AnyHair WASM/Native & Alembic `.abc` | P2 | `@threenative/metahuman/hair`, `public/hair-solver/` | PRD-1007 |
| [PRD-1013](../done/PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md) | Hybrid `HairGroom3D`, Cloth-Hair Friction & 4-LOD Game Baking | P2 | `@threenative/metahuman/hair`, template `hair.ts`, native engine | PRD-1012, PRD-909, PRD-912 |
| [PRD-1014](../done/PRD-1014-2d-pattern-drafting-pleating-and-draped-couture.md) | 2D Pattern Drafting, Knife Pleating, `.zmod`/`.zfab` & Couture | P2 | `@threenative/metahuman/clothing`, `@threenative/core` `SoftBody3D` | PRD-1006, PRD-911 |
| [PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md) | Tailored Wardrobe, Clean-Room Hosiery, Jewelry & Fabric TSL Library | P2 | `@threenative/metahuman/clothing`, `@threenative/assets`, template TSL, CF R2 | PRD-1006, PRD-1009, PRD-1014 |
| [PRD-1016](../done/PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md) | Tetrahedral Soft-Tissue XPBD, Garment Pressure & CUDA Cloth Bake | P2 | `@threenative/metahuman/dynamics`, native/CUDA cloth bake CLI | PRD-1006, PRD-1014, PRD-1015, PRD-911 |
| [PRD-1017](../done/PRD-1017-unified-rigging-pbik-motion-streaming-and-speech-to-face.md) | Unified 1,185/52-Joint Rigging, PBIK, Motion Stream & Speech-to-Face | P1 | `@threenative/metahuman/rig`, `@threenative/core`, `@threenative/assets`, native C++ | PRD-1004, PRD-1005, PRD-1007 |
| [PRD-1018](../done/PRD-1018-3d-scan-conforming-photo-auto-align-and-photometry.md) | 3D Scan Conforming, MediaPipe Photo Auto-Align & Photometry | P2 | `@threenative/metahuman/conform` (workers + CUDA/CPU) | PRD-1006, PRD-1007, PRD-1010, PRD-1011, PRD-1017 |
| [PRD-1019](../done/PRD-1019-character-studio-rendering-baking-and-export-bundles.md) | Portrait Studio Lighting, UV/Material Bake, `.uasset` & Export Bundles | P2 | `@threenative/metahuman/studio`, `@threenative/ueformat`, template TSL | PRD-1008, PRD-1010, PRD-1011, PRD-1013, PRD-1015, PRD-1017 |
| [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md) | Character MCP, Headless Recipes, CF R2 Pipeline & Studio Handoff | P2 | `@threenative/metahuman/mcp`, `create-threenative`, `playtest`, `live-studio` contract | PRD-1004, PRD-1005, PRD-1013, PRD-1015, PRD-1018, PRD-1019 |

```mermaid
flowchart TD
    P465["PRD-465 (DONE)<br/>@threenative/metahuman"] --> P1004["PRD-1004 (P1)<br/>DNA 2.5 & .body/.face"]
    P1005["PRD-1005 (P1)<br/>MHR v1.2.2 Body"] --> P1006["PRD-1006 (P1)<br/>Body Solver, Survey & Sculpt"]
    P1004 --> P1006
    P1004 --> P1007["PRD-1007 (P1)<br/>Head Sculpt, Tissue & RF"]
    P1006 --> P1007
    P1007 --> P1008["PRD-1008 (P2)<br/>Dentition & Lips"]
    P1006 --> P1009["PRD-1009 (P2)<br/>Extremities & Nails"]
    P1006 --> P1010["PRD-1010 (P1)<br/>Dermal Skin & SSS"]
    P1007 --> P1010
    P1007 --> P1011["PRD-1011 (P2)<br/>Eyes, Brows, Lashes & Makeup"]
    P1010 --> P1011
    P1007 --> P1012["PRD-1012 (P2)<br/>Hair Authoring, AnyHair & .abc"]
    P1012 --> P1013["PRD-1013 (P2)<br/>Hybrid HairGroom3D & 4-LOD Bake"]
    P1006 --> P1014["PRD-1014 (P2)<br/>2D Patterns, Pleats & Couture"]
    P1006 --> P1015["PRD-1015 (P2)<br/>Wardrobe, Hosiery, Jewelry & Fabrics"]
    P1009 --> P1015
    P1014 --> P1015
    P1014 --> P1016["PRD-1016 (P2)<br/>Soft Tissue XPBD & Cloth Bake"]
    P1015 --> P1016
    P1004 --> P1017["PRD-1017 (P1)<br/>Unified Rig, PBIK, Motion & Speech"]
    P1005 --> P1017
    P1007 --> P1017
    P1017 --> P1018["PRD-1018 (P2)<br/>3D Conform, Auto-Align & Photometry"]
    P1011 --> P1018
    P1008 --> P1019["PRD-1019 (P2)<br/>Studio Lighting, Baking & Exports"]
    P1013 --> P1019
    P1015 --> P1019
    P1017 --> P1019
    P1013 --> P1020["PRD-1020 (P2)<br/>Character MCP, CF R2 & Studio Handoff"]
    P1015 --> P1020
    P1018 --> P1020
    P1019 --> P1020
```

---

## 4. 100% Humanoit Directory-to-PRD Coverage Matrix

Every directory, file family, and service in `azakhary/humanoit` (`577032eaa`) is explicitly assigned below — zero omissions.

| Humanoit Path / Directory | File Count | Owning PRD(s) | ThreeNative Adaptation Target |
| --- | --- | --- | --- |
| `src/math/mesh.js` | 1 | [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md) | Shared welded/expanded mesh, CSR topology, top-4 skin helpers in `@threenative/metahuman/dna` |
| `src/assembly/model.js` | 1 | [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md) | Pure-TS DNA 2.5 geometry reader (`870` head / `342` body joints) |
| `src/dna/*` | 12 | [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md) | `@threenative/metahuman/dna` (clean-room `face.js` + `face-eyes.js`) |
| `src/state/*` | 7 | [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md) | Creator `.body` (v14/15) & `.face` (v2/3) Eigen state interchange |
| `services/character*` | 33 | [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md) | Local BYO UE 5.9 staging CLI (`packages/metahuman/scripts/stage-character.mjs`) with optional CUDA BVH baking |
| `src/body/*`, `scripts/body/*`, `public/body/*` | 15 | [PRD-1005](PRD-1005-momentum-human-rig-parametric-body-engine.md) | `@threenative/metahuman/body` MHR v1.2.2 WASM/native C++ provider + CF R2 `momentum.fmr` |
| `src/epic/*` (body/solver/packaging, excl. soft-body) | 29 | [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md) | Clean-room Woodbury measurement solver, `Math.fround` tape sampler, bind-space sculpt, BYO Epic container I/O |
| `src/presets/epic.js` | 1 | [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md) | `UEB1`/`MIX1`/`DLT1` 27-region 3-donor blender |
| `src/survey/*` | 16 | [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md) | AIST 1997–98 anthropometric dataset, convex-hull planar slicer, 2,001-station profile/neck sculptor |
| `src/head/*` (excl. 9 dentition files) & `tissue/*`, `scripts/head/*` | 39 | [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md) | `@threenative/metahuman/head` 11-stage face sculpt, 52-iter L-BFGS skull/tissue cage, 27-joint neck coupling |
| `src/precision/*` (excl. `kernel/scatter` & `solve/*`) & `balance/*`, `scripts/precision/*`, `scripts/face-proof/*` | 24 | [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md) | RF 6-ratio proportion balance (`fitRF`), Face Studio math, BodyParts3D CC BY 4.0 skull atlas builder |
| `src/head/{dentition,occlusal,occlusion,gingival-contact,dental-*,teeth,tongue-fit}.js`, `src/portrait/{dentition,crown-shadows}.js`, `src/studio/enamel-export.js` | 12 | [PRD-1008](PRD-1008-procedural-dentition-occlusion-and-lip-relief.md) | Procedural 28-crown dentition, 128² occlusal contact, tongue corridor, crown shadow, template `teeth.ts` |
| `src/lips/*`, `scripts/lip-scan/` | 19 | [PRD-1008](PRD-1008-procedural-dentition-occlusion-and-lip-relief.md) | MediaPipe + chromatic lip detector, 23-station contour fit, `lip1:` unwrap/relief estimator, ZIP export |
| `src/extremities/*`, `src/content/{hand-presets,foot-presets,crossed-hands}.js` | 52 | [PRD-1009](../done/PRD-1009-articulated-extremities-soft-contact-and-nail-plates.md) | `@threenative/metahuman/extremities` digit sculpting, virtual DIP, plantar/BVH toe contact, veins, raised nails, viewport-only subdivision |
| `src/skin/*`, `public/studio/micro-normal.bin`, `src/precision/{kernel,scatter}.js`, `scripts/skin/*` | 27 | [PRD-1010](../done/PRD-1010-dermal-skin-shading-and-separable-sss.md) | Mechanism LUTs/arrays in `@threenative/metahuman/studio` + editable `templates/*/src/render/character/skin.ts` + CF R2 Soft Porcelain |
| `src/portrait/*` (all 39 non-dentition files), `scripts/eyes/*`, `scripts/portrait/review.mjs` | 49 | [PRD-1011](../done/PRD-1011-portrait-eyes-motion-brows-lashes-and-makeup.md) | Physical cornea/iris baker & shader, saccade/blink eye motion, 1,248 brow ribbons, clean-room lashes, Kubelka-Munk makeup |
| `src/hair-studio/*` (authoring/AnyHair/contact/alembic), `public/hair-solver/*`, `public/hair-bust/*`, `services/hair-python/*`, `scripts/hair-studio/*` (authoring/SAFE-Hair) | ~120 | [PRD-1012](../done/PRD-1012-hair-groom-authoring-anyhair-wasm-and-alembic.md) | `@threenative/metahuman/hair` `HAI1`–`5`, 7 procedural cuts, AnyHair WASM/C++, Ogawa `.abc`, quarantined BYO SAFE-Hair adapter |
| `src/hair-studio/locks/*`, `src/hair-studio/{render,strand-*,settle,dynamics,preview}.js`, `scripts/hair-studio/{hybrid,portrait,game,friction}*` | ~70 | [PRD-1013](../done/PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md) | `HairGroom3D` 3-pass hybrid lock/card/strand renderer, Marschner TSL, anisotropic cloth-hair friction, 4-LOD & `UHP1` game bakes |
| `src/clothing/{pattern*,pleat*,seated-pleats,loose*,wardrobe-z*,cloth-sheet,suspended-sheet,cloth-bending,fold-contact,support-field,surface-clearance,couture*,shawl*,veil-fit,wrap-inertia,layer-light,draft*}`, `src/skirt/*`, `scripts/skirt/*` | 31 | [PRD-1014](../done/PRD-1014-2d-pattern-drafting-pleating-and-draped-couture.md) | 2D mm patterns, Delaunay meshing, knife pleats, `.zmod`/`.zfab`, draped couture/shawl + `@threenative/core` `SoftBody3D` upgrades |
| `src/clothing/{definitions,atelier,wardrobe,outfits,layers,properties,visibility,export,tailored*,jacket-*,sweater-*,sand-*,stretch-*,fitted*,ankle-strain,toe-envelope,pull-contour,knit-*,damage-*,tear-*,stocking-*,night*,jewelry*,accessory-editor,metal,shader*,weave-export,yarn-worker,garment-*,library*,preview-*}`, `src/clothing/night/*`, `src/wardrobe/*`, `src/content/*`, `scripts/clothing-cards/*`, `scripts/wardrobe/*`, `skills/humanoit-clothing/*` | ~175 | [PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md) | 33 garments + 26 After Hours types + 4 mandrel jewelry pieces, clean-room knit/tear hosiery, 11 TSL fabrics, GLB conformer, patch preview LOD |
| `src/dynamics/*`, `src/epic/{soft-body,tissue,breasts,breast-physics,glutes,torso}.js`, `src/clothing/{nedo,drape,bake-request,cloth-host,rest-fit,solve-cache,cloth-contact,contact,pullover-contact}.js`, `scripts/cloth-bake/*` | 40 | [PRD-1016](../done/PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md) | `@threenative/metahuman/dynamics` (`SoftTissue3D` 48-tet XPBD, garment pressure/Phong subdivision, `0x32444855` cache) + clean-room WebGPU/CUDA/Metal cloth baker |
| `src/rig/*`, `src/posing/*`, `src/motion/*`, `scripts/rig/*`, `scripts/posing/*`, `scripts/speech/*`, `services/speech.mjs` | 75 | [PRD-1017](../done/PRD-1017-unified-rigging-pbik-motion-streaming-and-speech-to-face.md) | 1,185/52-joint rig, 4-wt QP & multi-weight skinning, sparse morphs, RBF/PBIK, chunked motion streaming, `UHV1` speech-to-face |
| `src/conform/*`, `src/precision/solve/*`, `src/app/auto-align/*`, `src/app/appearance/*`, `src/app/reference-*.js`, `scripts/conform/*` | 90 | [PRD-1018](../done/PRD-1018-3d-scan-conforming-photo-auto-align-and-photometry.md) | `@threenative/metahuman/conform` 581-DOF & custom scan fitters, MediaPipe photo auto-align, 5-pass photometric solver |
| `src/studio/*`, `src/platform/{linear-png,table,project-file}.js`, `src/app/{export,storage,measurement-report}.js` | 36 | [PRD-1019](../done/PRD-1019-character-studio-rendering-baking-and-export-bundles.md) | Studio lighting/PCSS/gobo (`templates/*/src/render/`), 120 Hz budget integration, GPU UV bake, UE `.uasset` parser, GLB/OBJ/CSV/ZIP exports |
| `mcp/*`, `src/automation/*`, `src/app/*` (workspace/NixieFX/gizmos/settings/tabs), `src/platform/*` (28 remaining), `companion/*`, `services/*` (remaining), `deploy/*`, `scripts/{packages,package-audit,content,accessory-package,qa/*}` | ~300 | [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md) | `@threenative/metahuman/mcp`, headless recipes, CF R2 publishing, `@threenative/playtest` migration, calibrator `--view`, `live-studio` handoff |

---

## 5. ThreeNative Architectural Adaptation Rules

1. **One Source, Two Runtimes ([Charter §7](../../architecture/CHARTER.md)):** Every runtime package addition works across browser WebGPU and native C++ (`@threenative/runtime-native`) with no silent web-only fallbacks. Missing native hooks throw `TN_NATIVE_*_MISSING`.
2. **Core Budget & Subpath Discipline:** Keep `@threenative/core` Wasm `webEngineBytes <= 4,544,512`. Heavy character runtimes, WASM solvers (OpenRigLogic, AnyHair, MediaPipe), and optional native C++ evaluators live in `@threenative/metahuman/*` subpaths and opt-in CMake targets (`TN_ENABLE_METAHUMAN`, `TN_ENABLE_CLOTH_BAKE_CUDA`).
3. **Mechanism vs Look ([Charter §5b](../../architecture/CHARTER.md)):**
   - **Packages (`@threenative/metahuman/*`, `@threenative/core`, `@threenative/assets`):** Geometry synthesis, XPBD/PBIK/L-BFGS/QP/BVH solvers, LUT generators, `DataArrayTexture` packers, contact fields, and rigging/export mechanisms.
   - **Generated Template Source (`packages/create-threenative/templates/*/src/render/character/`):** All dermal, optical eye, Marschner hair, enamel, nail, 11-fabric, and portrait studio shaders — editable TypeScript/TSL owned by the game, preserving Unreal 5.8.3 filmic/auto-exposure defaults unless explicitly overridden.
4. **Editable Procedural Assets & Cloudflare R2 (Owner Decisions 2026-11-25, 2026-12-02):** Never commit `.glb`, `.fmr`, `.wasm` bloat, or scan PNGs for runtime assets into `templates/`. Publish distributable binaries (`momentum.fmr`, `micro-normal.bin`, `Soft Porcelain v1`, BodyParts3D skull atlas, Poly Haven CC0 knit/fabric scans, starter garment/jewelry recipes) via `scripts/seed-cf-procedural-catalog.ts` to Cloudflare R2 and stream via `cloudflare-source.ts`.
5. **CUDA with Mandatory Portable Fallback:** Compute-intensive offline/local jobs (cloth baking, BVH AO/thickness raytracing, scan conforming, ONNX speech-to-face, photo-to-hair) implement a CUDA path where profitable paired with an identical-contract CPU, WebGPU compute, or Metal fallback.
6. **Engine vs Private Studio ([Charter §2](../../architecture/CHARTER.md)):** `threenative-engine` exposes headless APIs, CLI bakes, MCP authoring tools, and a narrow build-time calibrator view (matching `packages/animation-mcp`'s `pose-lab`). The interactive multi-pane Creator GUI, NixieFX steppers/color pickers, 2D SVG pattern drafter, and SaaS deployment are captured in [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md) as the clean-room integration contract for `live-studio`.

---

## 6. Licensing, Clean-Room & Provenance Matrix

| Asset / Upstream | License / Notice | Disposition in ThreeNative |
| --- | --- | --- |
| Humanoit original code & `Soft Porcelain v1` skin PNGs | MIT | Absorbed into `@threenative/metahuman/*` & Cloudflare R2 with upstream copyright notice in `THIRD_PARTY_NOTICES.md`. |
| AnyHair WASM solver (`public/hair-solver/*`) & Ogawa Alembic writer (`alembicExport.ts`) | Apache 2.0 (DSH Studio) | Absorbed into `@threenative/metahuman/hair` with Apache-2.0 notice; isolated in lazy WASM / optional native build. |
| Momentum Human Rig (`MHR v1.2.2`) | Apache 2.0 (Meta Platforms) | Primary default license-clear parametric body engine (`PRD-1005`), staged to Cloudflare R2 with Meta notice. |
| OpenRigLogic + MediaPipe Tasks Vision + NeDO-Metal | MIT / Apache 2.0 | Absorbed into `@threenative/metahuman`, `@threenative/metahuman/conform`, and optional cloth baker with notices. |
| BodyParts3D 4.0 (`20130619` skull atlas) | CC BY 4.0 | Staged as derived JSON atlas on Cloudflare R2 (`PRD-1007`) with DBCLS CC BY 4.0 attribution. |
| Separable SSS (`src/precision/{kernel,scatter}.js`) & NixieFX UI (`src/app/nixie/*`) | 2-Clause BSD (Jimenez & Gutierrez) / MIT (NixieFX) | SSS notice preserved for opt-in screen-space SSS (`PRD-1010`); NixieFX contract handed off to `live-studio` (`PRD-1020`). |
| Epic UE 5.9 MetaHuman (`body_model.dna`, `SKM_Face.dna`, skin 2K maps, `Athletic.body`, `NNE_AudioDrivenAnimation_*.uasset`) | Unreal Engine EULA | **Never committed to git, npm, or CF R2.** Acquired/staged strictly locally by user via BYO CLI (`PRD-1004`, `PRD-1017`), with export copyright injection. |
| Provenance-flagged files (`src/epic/solve.js`, `src/epic/ranges.js`, `src/portrait/lash-color.js`, `src/dna/face.js`) | Flagged in `humanoit/docs/packages.md` | **Clean-room reimplementation required** from published mathematical algorithms & OpenRigLogic API (`PRD-1004`, `PRD-1006`, `PRD-1011`). |
| `Addons/stockings` (Sakura Rabbit Stocking Tears) | Rights review pending | **Excluded.** Clean-room replaced (`PRD-1015`) with procedural TSL knit/folds/tears + Poly Haven CC0 knit textures. |
| `Addons/textiles` (Google Nano Banana private swatches) | No redistribution clearance | **Excluded.** Replaced (`PRD-1015`) with Poly Haven CC0 fabric scans via `readKitScan` / CF R2. |
| `Ni-zav/nedo-blender` | GPL-3.0-or-later | **Never vendored.** Replaced (`PRD-1016`) by ThreeNative `SoftBody3D` WebGPU XPBD + CUDA/Metal/CPU cloth baker. |
| `SAFE-Hair` / USC-HairSalon | Non-commercial research only | **Quarantined (`PRD-1012`).** Never shipped; optional local user-installed adapter gated by `--allow-noncommercial-research`. |

---

## 7. Cross-Cutting Invariants & Upstream Defects Fixed in Absorption

1. **Units, Coordinate Systems & Endianness:** Runtime ThreeNative space is right-handed, `+Y` up, `+Z` forward in **metres**. Raw DNA/MHR codecs run in **centimetres**; head/precision/survey/extremity sculpt charts run in **millimetres**. AnyHair WASM uses Blender `+Z` up metres `(x, -z, y)`; Alembic `.abc` uses UE `+X` fwd / `+Z` up cm `(-y, -x, z)*100`. MetaHuman DNA 2.4/2.5 is **big-endian**; Humanoit binary containers (`FRMA`, `FACE`, `FMR1`, `FBA1`, `FFA1`, `SKN1`, `UFH1`, `MIX1`, `UEB1`, `DLT1`, `HAI1`–`5`, `L1`, `UHP1`, `UHV1`) and `.body`/`.face` files are **little-endian**.
2. **Float32 Determinism & Evaluator Ordering:** Tape walking (`sampling.js`), BVH picking, and cross-CPU DNA/body staging enforce exact `Math.fround` arithmetic and deterministic reduction order. Body DNA export computes `polygonNormals` *before* headless slicing; face DNA export transfers LODs 1–7 from unsnapped LOD 0, runs `fitEyes`, and snaps cartilage/eye-shell seams last.
3. **Viewport Subdivision Isolation (`PRD-1009`, `PRD-1016`):** Adaptive Phong subdivision (nail seats, toe rounding, elastic-band indentation) is strictly viewport-only and must never alter the welded 54,412-vertex simulation/export topology IDs.
4. **Texture-Unit & Atlas Caps (`PRD-1010`, `PRD-1013`, `PRD-1019`):** Keep fragment sampler usage within portable WebGL2/WebGPU limits via analytic key-flag evaluation and `DataArrayTexture` packing; cap hybrid hair-card atlas coverage at `254/255` so optical depth never saturates to `∞`.
5. **Upstream Defect Logged (`src/precision/region-presets.js:64-66`):** In Humanoit upstream, the `Nose` preset array erroneously sets eyebrow-hair parameters (`hairInnerWidth`, `hairMidWidth`, `hairOuterWidth`). Fixed in `PRD-1007`.

---

## 8. Coordinator Decisions

- **2026-12-18 (core tarball budget, coordinator):** `@threenative/core` ships `capabilities.json`, and every public export of this epic adds a row there (about 1 KB raw each, 168 rows after five PRDs). The first five PRDs used the ~30 KB compressed headroom under the PRD-942 `< 4,000,000 B` core tarball limit. The limit is raised to `< 4,250,000 B` (`scripts/check-budgets.ts`) to cover the remaining twelve PRDs. The scalable fix for the owner: each package ships its own manifest slice and `engine-mcp` merges them, so `@threenative/metahuman` rows stop counting against core.
- **2026-12-18 (`fflate`, coordinator):** `@threenative/metahuman` allows exactly one runtime dependency, `fflate`, for CLO `.zfab` zip archives in `./clothing` (PRD-1014). `consumer-package.spec.ts` keeps it out of the root and native entries.
- **2026-12-18 (lane routing):** lanes ran on leanpi DeepSeek V4.1 Flash max until the OpenCode Go weekly limit, then on Codex GPT-6.2 Sol medium.
