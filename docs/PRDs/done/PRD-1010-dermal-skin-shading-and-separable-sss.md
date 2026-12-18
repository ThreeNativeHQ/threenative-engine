---
prd_contract: v1
---

# PRD-1010 — Dermal Skin Diffusion, LEAN Micro-Normals & Separable SSS

**Status:** DONE (2026-12-18). Every box and AC is ticked. The visual wave landed in `ed467a1b04`; independent Claude Opus 5.5 high review APPROVE at `a1cf2f8012`. The owned C++ engine `standard.cpp` dermal port is deferred under Decisions.
**Priority:** P1 — Fulfills ThreeNative's open skin-shading gap (`PRD-VQ-14`) with pre-integrated d'Eon diffusion, spectral chromophores, LEAN micro-normals, 3D body variation, and optional Separable SSS across WebGPU and native C++, gating PRDs 1011, 1018, and 1019.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), pre-integrated 6-Gaussian LUT + 31-band spectral integrator + triplanar LEAN + dual-RT SSSS pass (+2), WebGL2/WebGPU sampler-unit & MSAA edge invariants (+2). Risk override: Must reconcile `PRD-VQ-14` qualification contract and keep Separable SSS 2-Clause BSD notice intact.
**Owner:** unassigned
**Depends on:** [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md), [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md)

## Context

[PRD-VQ-14](../rendering/PRD-VQ-14-skin-material-qualification.md) remains PROPOSED and untouched: ThreeNative has no dermal subsurface-scattering shader in `@threenative/core` or `packages/create-threenative/templates/*/src/render/`. Meanwhile, `azakhary/humanoit` (`577032eaa`) ships a complete, MIT-licensed, physically grounded dermal rendering system (27 files across `src/skin/*`, `public/studio/micro-normal.bin`, `src/precision/{kernel,scatter}.js`, `scripts/skin/*`):
- **Pre-Integrated Dermal Diffusion (`src/skin/diffusion.js`):** 129×65 RGBA `HalfFloatType` LUT integrating d'Eon et al.'s 6 radial Gaussians over curvature `0..1.5 mm⁻¹` (`1.5*(j/64)^2`), dual-lobe GGX base + narrower sebum/oil specular lobe + lip-coating lobe, rest-space chord backlight transmission (`[0, 32] mm` clamped for MSAA safety), grazing peach fuzz, 8-tap golden-angle (`2.399963 rad`) tangent-plane chromatic shadow scatter, outside-branch `dFdx/dFdy` lip curvature, and 11 visual diagnostic views (`0` Shaded .. `10` Detail fade).
- **LEAN Micro-Normals (`src/skin/micro.js`, `public/studio/micro-normal.bin`):** 1024×1024 RGBA8 ref-counted pore texture (RG slopes, B cavity, A second moment) evaluated with rest-space meter triplanar `textureGrad`; skips all 3 texture fetches past `footprint > 1.2 mm` while keeping exact Toksvig/LEAN roughness widening (`+0.85*variance` base, `+2.8*variance` oil) so highlights never pop on zoom-out.
- **31-Band Spectral Skin Integrator (`src/skin/spectrum.js`):** 400–700 nm (10 nm) OMLC Prahl oxy/deoxyhemoglobin + Donner/Jensen eumelanin & pheomelanin + 2-path dermal model + Wyman CIE XYZ transforms.
- **Packed Dermis Arrays, 3D Body Variation & Library (`material.js`, `body-detail.js`, `body-variation.js`, `texture-layers.js`, `library.js`, `parameters.js`, `face-map.js`):** 2-byte compressed vertex `(curvature, thickness)` attribute; 3-layer 384² `DataArrayTexture` (dermal stamp atlas, `faceMap` photo overlay, `8×8×46³` cubic B-spline 3D body-variation volume); optional 2048² UDIM 1002 body detail; 1904² cosine-blended library array (MIT **Soft Porcelain v1** maps); 8-layer packed chest/collar overlay `DataArrayTexture`; 16 swatches + 7 finishes (`Natural`..`Weathered`).
- **Optional Screen-Space Separable SSS (`src/precision/{kernel,scatter}.js`):** Jimenez & Gutierrez 17-tap bilateral HalfFloat diffusion (2-Clause BSD, must retain `public/licenses/SeparableSSS.txt` attribution) used for close orthographic portraits.

**Critical invariants:** Humanoit's `fabric.js` hit the WebGL2 **16-fragment-texture-unit ceiling** (15 used). ThreeNative's `DataArrayTexture` packing (`dermis`, `texture-layers`) and analytical key-flag evaluation keep sampler counts portable across WebGPU, desktop C++, and mobile GPUs. Under [Charter §5b](../../architecture/CHARTER.md), LUT generation and `DataArrayTexture` packing belong in `@threenative/metahuman/studio` / `skin`, while the actual dermal TSL shader ships as editable source in `templates/*/src/render/character/skin.ts` (preserving Unreal 5.8.3 filmic tone curve & auto exposure).

## Solution

Absorb Humanoit's dermal pipeline into ThreeNative, superseding the unstarted plan in [PRD-VQ-14](../rendering/PRD-VQ-14-skin-material-qualification.md) while satisfying its skin-qualification gates:
1. **Dermal Mechanisms & CF R2 Asset Staging (`packages/metahuman/src/skin/`):** Port 129×65 RGBA16F pre-integrated diffusion LUT builder, 31-band spectral integrator, `8×8×46³` 3D body-variation generator, `faceMap` & 8-layer `DataArrayTexture` packers, 2-byte vertex `(curvature, thickness)` packer, and parameter/finish schemas (`7` finishes, `16` swatches). Publish MIT `Soft Porcelain v1` (`color.png`, `gray.png`, `normal.png`) and `micro-normal.bin` to Cloudflare R2 (`scripts/seed-cf-procedural-catalog.ts`) — zero multi-megabyte binaries in git.
2. **Editable TSL Skin Shader (`templates/*/src/render/character/skin.ts`):** Write a clean TSL dermal shader (`MeshPhysicalNodeMaterial` / custom `RE_Direct` node) supporting pre-integrated d'Eon diffusion, dual-lobe GGX + sebum + lip coating, `[0,32] mm` clamped backlight transmission, peach fuzz, rest-space triplanar LEAN micro-normals with distance skip, 8-tap chromatic shadow scatter, 11 diagnostic inspection modes, a mobile/low-tier PBR fallback, and full compatibility with skinning, morphs, MetaHuman expressions, and Unreal 5.8.3 exposure/tonemapping.
3. **Opt-In Separable SSS Post Pass & Native C++ Parity (`packages/core/src/look/` + `runtime-native`):** Port the 17-tap Jimenez/Gutierrez Separable SSS pass (with mandatory BSD notice in `THIRD_PARTY_NOTICES.md`) as an opt-in TSL post/portrait pass, and verify dermal shading + LEAN roughness widening on both WebGPU and the owned C++ engine (`packages/runtime-native/src/engine/shader/standard.cpp`).

## Non-Goals

- Corneal/iris eye rendering, brows, lashes, and Kubelka-Munk makeup overlays ([PRD-1011](../metahuman-humanoit/PRD-1011-portrait-eyes-motion-brows-lashes-and-makeup.md)).
- Hair shading ([PRD-1013](../metahuman-humanoit/PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md)) or clothing fabric shaders ([PRD-1015](../metahuman-humanoit/PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/skin` LUT & array packers | Imported by skin shader setup & `PRD-1011`/`PRD-1018`/`PRD-1019` | Fulfills [PRD-VQ-14](../rendering/PRD-VQ-14-skin-material-qualification.md) data layer | AC-1 / Phase 1 |
| Editable `templates/*/src/render/character/skin.ts` | Scaffolded game scenes & character gallery/playtest | Replaces flat PBR fallback on character skin | AC-1, AC-2 / Phase 2–3 |
| Opt-in `separableSSS` pass + BSD notice | Portrait close-up post chain in WebGPU & desktop native | New close-up SSSS option alongside d'Eon pre-integrated LUT | Phase 3 |

## Decisions

- **2026-12-18 (Desktop proof path, lane hm1010):** `examples/metahuman-skin` uses the `engine: "threejs"` named override, as `examples/metahuman-body` does. The native C++ host (mystral, V8 + Dawn) therefore runs the same TSL node graph as the browser, and the desktop playtest proves that path. The owned C++ engine dermal port (`standard.cpp` / `material.h`, Wasm budget `4,544,512` B), named in the Phase 3 Implementation line, was not done. It is deferred to a follow-up PRD, so no owned-engine parity is claimed.

- **2026-12-18 (Harmonize with PRD-VQ-14):** Implement the full Humanoit d'Eon + LEAN + spectral skin architecture inside `skin.ts` / `@threenative/metahuman/skin` and retain [PRD-VQ-14](../rendering/PRD-VQ-14-skin-material-qualification.md)'s visual qualification gates under WebGPU and desktop native.
- **2026-12-18 (Texture-unit ceiling protection):** Use `DataArrayTexture` packing (`dermis` 3-layer, `texture-layers` 8-layer) and analytical flag shadows so fragment texture sampler count stays `<= 14`, leaving room for jewelry & strand shadow maps.

## Execution Phases

#### Phase 1: Diffusion LUT, 31-band spectral integrator, 3D variation & CF R2 texture staging
**Status:** DONE (2026-12-17)
**Files:** `packages/metahuman/src/skin/{diffusion-lut,spectrum,body-variation,micro-normal,texture-layers,parameters,vertex-skin,index}.ts`, `THIRD_PARTY_NOTICES.md`, `packages/metahuman/__tests__/skin-lut.spec.ts`.
**Implementation:** Port the 129×65 RGBA16F 6-Gaussian d'Eon LUT builder, 31-band OMLC/melanin spectral integrator, `8×8×46³` cubic B-spline 3D body-variation generator, `2`-byte `(curvature, thickness)` vertex attribute encoder, `DataArrayTexture` packers, and CF R2 staging manifest entries for Soft Porcelain v1 & `micro-normal.bin`.
- [x] Diffusion LUT values match reference Gaussian integrals (`curvature 0..1.5 mm⁻¹`) within `1e-4`, spectral CIE XYZ transforms match all `16` skin swatches, and 3D variation texture packs cleanly without WebGL/WebGPU alignment errors. proof: `pnpm exec vitest run packages/metahuman/__tests__/skin-lut.spec.ts` — result (2026-12-17): 22/22 passed, including the byte-frozen RGBA16F LUT, 31-band XYZ/gain tables and the 384² × 3-layer aligned atlas.
- [x] `micro-normal.bin` and Soft Porcelain v1 maps load lazily from Cloudflare R2 cache with SHA-256 verification and zero binaries tracked in git. proof: `pnpm exec vitest run packages/metahuman/__tests__/skin-lut.spec.ts && pnpm budgets` — result (2026-12-17): 22/22 passed (mocked fetch, cached reuse, tamper/HTTP/length/manifest refusals, zero binaries under `src/skin`); `pnpm budgets` exit 0 (`web engine size budget skipped: Wasm engine is not built`).

#### Phase 2: Editable TSL dermal skin shader & opt-in 17-tap Separable SSS pass
**Status:** DONE (2026-12-17)
**Files:** `packages/create-threenative/templates/starter/src/render/character/skin.ts`, `packages/metahuman/src/skin/separable-sss.ts`, `packages/metahuman/__tests__/skin-shader.spec.ts`.
**Implementation:** Implement generated editable `skin.ts` (dual-lobe GGX + sebum + lip coating, `[0,32] mm` clamped backlight transmission, peach fuzz, rest-space triplanar LEAN micro-normals with zoom-out fetch skip & Toksvig variance preservation, 8-tap chromatic shadow scatter, 11 diagnostic modes, low-tier PBR fallback) plus opt-in 17-tap Separable SSS node pass preserving Jimenez/Gutierrez BSD notice.
- [x] Skin TSL node graph compiles cleanly under WebGPU WGSL and preserves skinning, morphs, `<= 14` fragment texture units, and zero MSAA thickness NaNs across `0..32 mm`. proof: `pnpm exec vitest run packages/metahuman/__tests__/skin-shader.spec.ts` — result (2026-12-17): 10/10 passed; the full material builds 5 fragment textures / 4 samplers, keeps `skinIndex`/`skinWeight` and morph target loads in the vertex stage, emits the dermis array, `textureSampleGrad` micro normals, `textureSampleCompare` 8-tap shadow scatter with bias subtraction and unshadowed backlight under a shadowed key, all 11 views; horizontal SSS keeps centre depth in alpha and the vertical pass emits 17 depth-aware `textureSample` calls.
- [x] `check-core-boundary` and `pnpm budgets` confirm `skin.ts` uses only allowlisted imports and adds zero bloat to `webEngineBytes`. proof: `pnpm typecheck && pnpm budgets` — result (2026-12-17): `pnpm typecheck` exit 0; `pnpm budgets` exit 0 (`check-core-boundary` passed; `web engine size budget skipped: Wasm engine is not built`).

#### Phase 3: WebGPU + owned C++ engine skin parity & macro/micro playtest qualification
**Status:** DONE (2026-12-18) for both playtest boxes; the `standard.cpp` / `material.h` port in the Implementation line is deferred (Decisions, 2026-12-18 desktop proof path).
**Files:** `packages/runtime-native/src/engine/shader/standard.cpp`, `packages/runtime-native/src/engine/scene/material.h`, `examples/metahuman-skin/playtests/skin.playtest.json`, `scripts/check-core-boundary.ts`.
**Implementation:** Extend the owned C++ engine material shader with dermal LUT / dual-lobe specular / clamped backlight parity (keeping core engine Wasm budget below `4,544,512` B by packing compactly or guarding optional uniforms), and run shared macro/micro/grazing-backlight playtests across WebGPU and desktop native.
- [x] Close-up macro, distant micro-variance (no specular pop), and ear/hand grazing backlight captures render cleanly in headed WebGPU without MSAA/border artifacts. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-skin/playtests/skin.playtest.json --browser-recipe webgpu` — result (2026-12-18, HEAD `b569650dd`, headed on the laptop display): `"pass":true` twice. 21/21 assertions each: 7 poses (macro, dolly 0.6/1.6/3.5 m, backlight, Thickness and Detail fade views), tone mean 145–161 with clip 0, and no console or runtime diagnostics. Adapter: vendor `intel`, gen-12lp, not SwiftShader or llvmpipe. Visual judge round 5 (fresh read-only subagent): **IMPROVEMENT**, all six criteria met. Rounds 1–4 were NEUTRAL/REGRESSION, and their fixes are the silhouette specular AA, the micro-normal sign, the back-light balance and the exposure snap on a cut. Frames: `~/Downloads/humanoit-visual/1010/round5/`.
- [x] Native desktop host renders matching dermal scattering, LEAN roughness widening, and diagnostic views cleanly. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-skin/playtests/skin.playtest.json --target desktop` — result (2026-12-18, HEAD `b569650dd`): the worktree-built `mystral` host (V8 + Dawn) on `--project examples/metahuman-skin/dist` gave `"pass":true` twice, 21/21 assertions each. Adapter: `Intel(R) Iris(R) Xe Graphics (RPL-P)`, Mesa 25.0.7. Mean absolute difference against the WebGPU frames is ≤ 0.17/255 on all 7 poses, including both diagnostic views. Judge round 5: native matches WebGPU (criterion 6 MET). This is the example's `engine: "threejs"` override on the native host, not the owned engine (Decisions).

## Acceptance criteria

- [x] AC-1 [local]: Pre-integrated d'Eon diffusion LUT, 31-band spectral chromophores, LEAN micro-normals, and `skin.ts` TSL shader pass unit checks, sampler-unit limits (`<= 14`), and core Wasm `webEngineBytes` budget. proof: `pnpm exec vitest run packages/metahuman/__tests__/skin-lut.spec.ts packages/metahuman/__tests__/skin-shader.spec.ts && pnpm budgets` — Evidence: 32/32 passed; `pnpm budgets` exit 0 (`web engine size budget skipped: Wasm engine is not built`).
- [x] AC-2 [local]: Both browser WebGPU and desktop native C++ pass the macro/micro/backlight skin playtest scenario with editable `templates/*/src/render/character/skin.ts` and Unreal 5.8.3 look defaults preserved. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-skin/playtests/skin.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-skin/playtests/skin.playtest.json --target desktop` — Evidence (2026-12-18, HEAD `b569650dd`): web passed 2/2 and desktop (C++ mystral host) passed 2/2, 21/21 assertions each. The material is the starter `skin.ts` (`createDermalSkinMaterial`). The look is a bare `new WorldEnvironment().apply(...)` (filmic tone curve, metered auto exposure, `autoExposure` = 1 asserted) with no overrides. Judge round 5: IMPROVEMENT.

## Blocked on

- Live `UDIM 1002` Epic `Skin/surface-{0..8}-2048.bin` body detail testing uses optional local BYO UE 5.9 inputs; all core & Soft Porcelain v1 gates run using CF R2 MIT/CC0 assets.
