---
prd_contract: v1
---

# PRD-1013 — Hybrid `HairGroom3D`, Cloth-Hair Friction & 4-LOD Game Baking

**Status:** PARTIAL — Phases 1 and 2, the Phase 3 TypeScript bake and export, and WebGPU and desktop C++ palette expansion are complete. Visual and performance qualification remain.
**Priority:** P2 — Unifies Humanoit's hybrid lock/card/strand hair renderer, anisotropic hair-cloth friction physics, 4-LOD game baker, and `UHP1` portrait archive with ThreeNative's `HairStrands3D` and open `PRD-671`/`PRD-914`/`PRD-VQ-15`.
**Complexity:** 8 (HIGH) — 11+ implementation files (+3), 3-pass lock/fringe/fine-strand renderer + anisotropic cloth-hair friction + `meshoptimizer` Surface-Nets 4-LOD baker (+2), WebGPU + owned C++ engine + `UHP1` palette compute (+2), naming/shader coordination across 4 existing PRDs (+1). Risk override: Resolves `HairStrands3D` symbol collision with `PRD-671` and supplies `PRD-914`'s missing layered groom asset.
**Owner:** unassigned
**Depends on:** [PRD-1012](../done/PRD-1012-hair-groom-authoring-anyhair-wasm-and-alembic.md), [PRD-909](../done/character-dynamics/PRD-909-hair-cards-read-as-hair-under-any-light.md), [PRD-912](../done/character-dynamics/PRD-912-hair-swings-with-the-head-and-stays-out-of-the-body.md)

## Context

ThreeNative shipped dynamic guide strands (`HairStrands3D` in `packages/core/src/hair-strands.ts`, [PRD-912](../done/character-dynamics/PRD-912-hair-swings-with-the-head-and-stays-out-of-the-body.md)) and starter hair-card shading (`templates/starter/src/render/effects/hair.ts`, [PRD-909](../done/character-dynamics/PRD-909-hair-cards-read-as-hair-under-any-light.md)). However, three open hair PRDs leave critical gaps:
- [PRD-914](../Unreal/PRD-914-character-dynamics-meets-the-bars-the-epic-deferred.md) notes that the hair-card visual judge still needs a real layered hair-card groom asset.
- [PRD-671](../Unreal/rendering/PRD-671-a-character-wears-strand-hair-that-catches-light-along-each-strand.md) proposed strand-ribbon hair rendering (`0.5 px` floor, Marschner BSDF) under the class name `HairStrands3D` *before* `PRD-912` took `HairStrands3D` for GPU strand physics.
- [PRD-VQ-15](../rendering/PRD-VQ-15-hair-card-material-qualification.md) highlights advanced hair-card coverage/anisotropy/OIT composition.

In `azakhary/humanoit` (`577032eaa`), `src/hair-studio/locks/*` (42 files) + `src/hair-studio/{render,strand-*,settle,dynamics,strand-worker,follower-contact,preview}.js` (~70 files) deliver the full solution:
- **Two-Level Lock Clustering, Bishop Frames & 3D Tensor Sheen (`cluster,frames,optics,optics-sheen`):** Divides up to `960` fine locks / `240` coarse parent locks respecting hard seams (`<= 216`); builds parallel-transport Bishop `(N, B, T)` frames + double-angle roll; splats `55 µm` fibers into a `densityGrid()` (`visibilityMap` along `±N, ±B`) and deposits length-weighted `T T^T` into a 10 mm trilinear grid for orientation-tensor sheen.
- **Gutter-Safe Hair-Card Atlas & 3-Pass Hybrid Renderer (`cards,cards-atlas,view-bins,exposure,section-bindings,contact-bends,render*,build,prepare,worker,cache,session`):** Fits flat/arched/crossed lock card profiles (`batches`); bakes replicated-gutter mipmapped atlases capping optical coverage at `254/255` (never `255` = `∞` optical depth!) + `4` virtual staggered children + fringe attenuation/temple reinforcement; builds 66-direction octahedral view exposure bitmasks; renders **3 passes sharing one `72×locks` RGBA32F `framesMap`**: (1) opaque `Lock coverage` (`alpha < 0.92` discard), (2) transparent `Lock fringe` (Nyquist-attenuated grain minus `represented` fine-hair coverage), (3) instanced 4-span `Fine hairs` (`9` lanes, octahedral 11+11-bit tangent, cubic Hermite close-up midpoint).
- **Direct Fine-Strand Renderer, Adaptive Span Budget & Volumetric Strand Shadow (`render,strand-detail,strand-light,strand-shadow,strand-spans,strand-reduction,strand-visibility,strand-budget,strand-preview*,strand-order-worker,strand-lookahead`):** DP optimal span subdivision capped to `149k`/`249k`/`158k` spans with 26-dir volumetric pruning, `view.suspend()`/`resume()`, and `strand-shadow` raymarching `strandDensity` onto body/clothing (safely managing 16-texture-unit GPU limits).
- **120 Hz Dense XPBD + 60 Hz Hierarchical Lock Solver + Cloth-Hair Friction (`settle,dynamics,follower-contact,locks/{motion,motion-contact,friction,field,support,live,codec}`):** 28-step rest drape settle, 120 Hz dense XPBD + `R32UI` `slotMap`/`RGBA8` follower offsets, 60 Hz hierarchical lock solver with automatic leaf splitting, rail-edge roll torque, `createLockField()` moving-garment flow + `81×97×4` RGBA8 support bounds, anisotropic static/kinetic cloth-hair friction (`1.14×`/`0.77×`, `1.28×` on fabric) driving `fan` spread, and `L1` (`0x4c31`) `Int16` motion packet codec.
- **4-LOD Game Baker & `UHP1` Portrait Archive (`locks/{game*,portrait-*,runtime*,package*}`):** Surface-Nets + `meshoptimizer` voxel-to-card 4-LOD generator (`Portrait` 64k verts / 30k strands / 32 bones, `Near` 3k / 15 bones, `Mid` 1.5k / 4 bones, `Crowd` 500 verts rigid) + binary `UHP1` (`<= 64 MB`) console archive with `UHP_WRITE_PALETTE` compute shader & `forma.hair.locks` raw ZIP export.

## Solution

Reconcile [PRD-671](../Unreal/rendering/PRD-671-a-character-wears-strand-hair-that-catches-light-along-each-strand.md), [PRD-914](../Unreal/PRD-914-character-dynamics-meets-the-bars-the-epic-deferred.md), and [PRD-VQ-15](../rendering/PRD-VQ-15-hair-card-material-qualification.md) by establishing **`HairGroom3D`** in `@threenative/metahuman/hair` (`packages/metahuman/src/hair/groom/`) — leaving `@threenative/core`'s `HairStrands3D` intact for GPU strand physics — while keeping all Marschner R/TT/TRT & dual-lobe hair TSL shading editable in `templates/starter/src/render/effects/hair.ts`:
1. **Mechanism Layer (`@threenative/metahuman/hair/groom`):** Port 960/240 lock clustering, Bishop frames, 3D density + orientation-tensor sheen grids, gutter-safe `254/255` card atlas baker, 66-view octahedral exposure, DP span-budget & strand suspension, 60 Hz hierarchical lock solver with anisotropic cloth-hair friction & `L1` codec, and 4-LOD Surface-Nets+`meshoptimizer` baker (`Portrait`/`Near`/`Mid`/`Crowd`) + `UHP1` binary archive. Integrate `HairStrands3D` & `WindField3D` so dynamic locks and strands reuse ThreeNative's GPU collider capsules and wind.
2. **Generated TSL Hair Shader (`templates/*/src/render/effects/hair.ts`):** Extend `PRD-909`'s hair-card TSL shader with Marschner R (`h - 0.042`), TRT (`h + 0.109`), TT transmission, double-dyed interior bounce, log-space `rootPigmentGLSL`, `254/255` optical-depth hybrid lock/fringe blending, 4-span cubic-Hermite fine-strand rendering (`0.5 px` floor from `PRD-671`), and sampler-safe volumetric strand shadow injection on skin/cloth.
3. **WebGPU + Owned C++ Engine (`UHP_WRITE_PALETTE` & `HairGroom3D`):** Implement native C++ engine support for `UHP1` palette compute, instanced 4-span fine-hair lanes, and Marschner TSL nodes (`packages/runtime-native/src/engine/`), proving steady-state frame cost on both WebGPU (`PRD-671`'s `<= 2.0 ms` bar on 50k strands) and desktop native.

## Non-Goals

- Mesh-to-groom authoring tools, AnyHair WASM, and Alembic `.abc` export ([PRD-1012](../done/PRD-1012-hair-groom-authoring-anyhair-wasm-and-alembic.md)).
- Replacing `HairStrands3D` in `packages/core/src/hair-strands.ts` (preserved as the physics solver; `HairGroom3D` composes with it).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `HairGroom3D` (3-pass hybrid + adaptive strands) | Character portrait/gameplay grooms & [PRD-914](../Unreal/PRD-914-character-dynamics-meets-the-bars-the-epic-deferred.md) layered groom fixture | Reconciles `PRD-671` (`HairStrands3D` naming conflict) & extends `PRD-909` | AC-1 / Phase 1–2 |
| `createLockMotion()` + `lockFriction()` | Coupled with dressed `SoftBody3D` garments & `WindField3D` | Adds anisotropic cloth-hair stick/slip friction & `fan` spread | Phase 2 / AC-1 |
| `bakeGameHairLods()` (`Portrait`/`Near`/`Mid`/`Crowd` & `UHP1`) | Build-time export in `PRD-1019` / `PRD-1020` & console/mobile GLB targets | New 4-LOD Surface-Nets + `meshoptimizer` hair pipeline | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Symbol reconciliation with `PRD-671` & `PRD-912`):** Preserve `@threenative/core`'s `HairStrands3D` as the GPU guide-strand XPBD solver (`PRD-912`) and name the hybrid 3-pass lock/card/strand groom renderer `HairGroom3D` under `@threenative/metahuman/hair`, updating `PRD-671`'s naming cross-reference when implemented.
- **2026-12-18 (Optical-depth atlas cap invariant):** Enforce the strict `min(254, alpha)` clamp in hybrid lock card atlases so `opticalScale` and fine-strand replacement remain mathematically invertible without opaque saturation artifacts.

## Execution Phases

#### Phase 1: Lock clustering, Bishop frames, `254/255` card atlas, 66-view exposure & Marschner TSL
**Status:** COMPLETE
**Files:** `packages/metahuman/src/hair/groom/{cluster,frames,optics,optics-sheen,cards,cards-atlas,view-bins,exposure,section-bindings,render,render-geometry,render-sections,render-shaders,strand-detail,strand-spans,strand-light,strand-shadow}.ts`, `packages/create-threenative/templates/starter/src/render/effects/hair.ts`, `packages/metahuman/__tests__/hair-hybrid-render.spec.ts`.
**Implementation:** Port 960/240 lock clustering, Bishop `(N, B, T)` frames, 3D density/sheen grids, gutter-safe `254/255` card atlas baker, 66-direction octahedral exposure, DP span budget & 3-pass `HairGroom3D` renderer (`SOLID` `<0.92` discard / `fringe` / 4-span instanced `fine`), plus extended Marschner R/TT/TRT & log-pigment TSL nodes in `templates/starter/src/render/effects/hair.ts`.
- [x] Lock atlas enforces `coverage.r <= 254`, replicated mip gutters bleed zero edge texels down to mip 3, and 3-pass renderer preserves exact lock depth + `represented` coverage subtraction. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-hybrid-render.spec.ts` — 6 passed (exit 0).
- [x] Volumetric `strand-shadow` strips safely on simulated 16-sampler constraints without runtime WebGPU/shader compilation errors, and `check-core-boundary` passes. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-hybrid-render.spec.ts && pnpm budgets` — 6 passed, budgets and core boundary exit 0. Dawn validated 10 shader stages and rendered with the density sample enabled at 15/16 and omitted at 16/16 on Intel HD 620 Vulkan.

#### Phase 2: Anisotropic cloth-hair friction physics, dense XPBD bridge & `L1` motion codec
**Status:** COMPLETE
**Files:** `packages/metahuman/src/hair/groom/{settle,dynamics,strand-worker,follower-contact,motion,motion-contact,friction,field,support,live,codec}.ts`, `packages/metahuman/__tests__/hair-friction.spec.ts`.
**Implementation:** Port rest settle, 120 Hz dense XPBD + `R32UI` `slotMap` follower compression, 60 Hz hierarchical lock solver with automatic leaf splitting, rail-edge torque, `createLockField()` moving-garment flow & `supportA`/`B` bounds, anisotropic cloth-hair friction (`1.14×`/`0.77×`, `fan` spread), and `L1` (`0x4c31`) `Int16` motion codec + seam loop smoother.
- [x] Cloth-hair friction distinguishes static stick vs kinetic slip (`1.28×` fabric-vs-skin factor), computes non-zero anisotropic `fan` spread (zero on braids), and `L1` packets round-trip within `<= 0.02 mm` / `1e-4 rad`. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-friction.spec.ts` — 4 passed (exit 0).
- [x] Dynamic guide strands couple cleanly with `WindField3D` and body capsule colliders from `@threenative/core` without head-intersection. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-friction.spec.ts` — 4 passed (exit 0). On Dawn Vulkan, 28 dense guide steps read the 4 m/s scene wind. The final nearest free point was 54.925 mm from the 50 mm head capsule axis.

#### Phase 3: 4-LOD game hair baker, `UHP1` console archive & WebGPU/native perf parity
**Status:** PARTIAL — TypeScript game LODs, GLB and runtime ZIP export, UHP1 codec, CPU reference and WebGPU palette complete. The desktop C++ palette matches the CPU and WebGPU references. Visual and performance playtests remain with the coordinator.
**Files:** `packages/metahuman/src/hair/groom/{game,game-core,game-glb,game-rig,game-clip,portrait-bake,portrait-pose,portrait-player,portrait-compute,runtime,package}.ts`, `packages/metahuman/__tests__/hair-game-lod.spec.ts`, `packages/runtime-native/src/metahuman/hair_palette.cpp`, `examples/character-dynamics/playtests/hair-groom.playtest.json`.
**Implementation:** Implement voxel Surface-Nets + `meshoptimizer` 4-LOD game baker (`Portrait`/`Near`/`Mid`/`Crowd` + k-means weighted 32/15/4 bone chains), binary `UHP1` archive + `UHP_WRITE_PALETTE` compute shader (WGSL + owned C++ engine), `forma.hair.locks` runtime ZIP exporter, and WebGPU + desktop native performance playtests.
- [x] 4-LOD game baker hits vertex budgets (`64k`/`3k`/`1.5k`/`500`), preserves silhouette locks, and ships GLBs, raw locks and the `UHP1` archive with a CPU palette reference. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-game-lod.spec.ts` — 5 passed (exit 0).
- [x] WebGPU `UHP_WRITE_PALETTE` expands a `UHP1` archive to a 72 × locks RGBA32F texture. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-game-lod.spec.ts -t UHP_WRITE_PALETTE` — 1 passed (exit 0). Chromium WebGPU texture readback agrees with the CPU reference within 0.000002 per channel for fixed and moving stations, loop and clamped playback, and near-orthogonal packed rotations.
- [x] Desktop C++ `UHP_WRITE_PALETTE` expands the same archive with parity against the CPU reference and WebGPU. proof: `CMAKE_BUILD_PARALLEL_LEVEL=6 nice -n 10 node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 1 focused spec passed (exit 0). The Linux V8 binding supplied 18 palettes at the texture upload boundary within 0.000002 per channel of both the CPU reference and Chromium WebGPU readback. Four malformed packed inputs were rejected.
- [ ] Layered hair-groom scene passes visual & steady-state `TN_FRAME_BUDGET` playtest on both WebGPU and native desktop (`<= 2.0 ms` strand/card hair pass at 1080p). proof: `node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/hair-groom.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/hair-groom.playtest.json --target desktop`
  - Visual judging and the steady-state frame-budget measurement are assigned to the coordinator’s visual wave.

## Acceptance criteria

- [x] AC-1 [local]: `HairGroom3D` 3-pass hybrid rendering, Marschner TSL shading, anisotropic cloth-hair friction physics, and `L1` motion codec pass all unit checks cleanly without conflicting with `@threenative/core`'s `HairStrands3D`. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-hybrid-render.spec.ts packages/metahuman/__tests__/hair-friction.spec.ts packages/metahuman/__tests__/hair-game-lod.spec.ts` — 15 passed (exit 0).
- [ ] AC-2 [local]: 4-LOD Surface-Nets+meshopt game baker, `UHP1` compute palette, and `HairGroom3D` playtest meet frame budget across browser WebGPU and native desktop with zero `webEngineBytes` regression. proof: `node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/hair-groom.playtest.json --target desktop && pnpm budgets` — Evidence: desktop palette parity passed. The coordinator’s visual wave owns the cross-runtime frame budget.
