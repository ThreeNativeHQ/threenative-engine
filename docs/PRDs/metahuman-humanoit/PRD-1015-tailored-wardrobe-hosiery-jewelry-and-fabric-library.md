---
prd_contract: v1
---

# PRD-1015 — Tailored Wardrobe, Clean-Room Hosiery, Jewelry & Fabric TSL Library

**Status:** PARTIAL — Phases 1 and 2 pass. Phase 3 fabric shaders, publishing and playtests are deferred.
**Priority:** P2 — Absorbs all 33 tailored/After Hours procedural garments, hosiery & clean-room tension/tear system, procedural mandrel jewelry, custom GLB garment conforming, patch preview LOD, and 11 anti-aliased fabric shaders.
**Complexity:** 8 (HIGH) — 11+ implementation files (+3), 33 parametric garments + custom GLB conformer + 128-tear hosiery + mandrel jewelry + 2048-tri patch preview LOD (+2), multi-layer skin-transfer & GPU sampler budgets (+2), clean-room replacement of Sakura Rabbit stockings & private After Hours textile PNGs (+1). Risk override: Strict zero-contamination licensing boundary — ZERO Sakura Rabbit assets or Gemini After Hours fabric scans may enter ThreeNative.
**Owner:** unassigned
**Depends on:** [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md), [PRD-1009](../done/PRD-1009-articulated-extremities-soft-contact-and-nail-plates.md), [PRD-1014](../done/PRD-1014-2d-pattern-drafting-pleating-and-draped-couture.md)

## Context

In `azakhary/humanoit` (`577032eaa`), ~175 files implement a massive procedural wardrobe ecosystem:
- **33 Built-In Garment Presets across 26 After Hours Types + 6 Curated Looks (`src/clothing/{definitions,atelier,wardrobe,outfits,layers,properties,visibility,export,tailored,tailored-bind,jacket-*,sweater-*,sand-*,stretch-*,night,night-surface}`, `src/clothing/night/*` 42 files, `src/wardrobe/{index,core,ease,tailor,satin,wrap}.js`, `src/content/{starter,night}.js`):**
  - *Core Tailored:* `jacket` (16-station Hermite blazer, 3-pleat sleeves, cord seams, lapels, grosgrain bows), `sweater` (asymmetric off-shoulder cable-knit pullover with dual-cut spread collar), `sandTop` & `sandShorts` (set-in athletic jersey + double-fold bias tape + 12-pass welded `settle()` + horizon AO), plus legacy `warmup`/`trousers` (`wardrobe/tailor.js`), `satin` long skirt, `wrap` silk headscarf.
  - *After Hours 26 Types (`src/clothing/night/*`):* **4 Footwear** (`boots`, `buckles`, `strider`, `highTops` sharing ankle/shin quaternion `pose()`); **2 Outerwear/Overshirt** (`motoJacket` 5-zip leather biker, `checkShirt` 512² brushed plaid flannel); **2 Pullover Knits** (`hoodie` 33,672-vert pouch/hood/drawstrings, `knitCrew` 576² 3D ball-swept V-knit + 22,500 flyaway fibers); **4 Tops** (`longTee`, `meshTop` analytic diamond bias-net, `tourTee` 768×896 screen-printed band tee, `laceTie` 1152² rose tulle cardigan); **2 Headwear/Eyewear** (`beanie` 6-dart cuff, `glasses` landmark-pinned frames with thick-lens refraction pass); **5 Bottoms/Dresses** (`cargo`, `cutoff` 343 fray yarns + 125 weft loops, `plaidMini`/`plaidInk` analytic tartan sett, `plaidDress`, `slipDress`); **7 Neckwear/Belts** (`choker` adaptive subdivision cords, `velvetBand`, `pendant`/`crossChain`/`lockChain`, `hipChain`, `eyeletBelt` 29 dished grommets).
- **Fitted Hosiery, Pulling & Tearing (`src/clothing/{fitted*,ankle-strain,toe-envelope,pull-contour,knit-*,damage-*,tear-*,stocking-*,night-hosiery}.js`):** Skin-clipped thigh-high/waist-high hosiery, `ConvexHull` + 189-ray dynamic `toeEnvelope`, 1D `ankle-strain`, geodesic `connectedPatch` 5 Hz/11 Hz pull spring, `pull-contour` 64-seg sheen silhouette, 128-slot opening/run `knit-damage`, CPU `knit-atlas` glTF baker, and `DataArrayTexture` custom mipmap pyramid (`tear-mip.js`).
- **Procedural Jewelry (`src/clothing/{jewelry,jewelry-design,jewelry-shadow,accessory-editor}.js`, `src/content/{accessories,silver-jewelry}.json`):** Zod-validated mandrel-unrolled bands/paths (`diamondCuff`, `railCuff`, `silverStack`, `silverRing`) with superelliptic sweeps, `toeTracker`, and real-time `1024×(256·N)` soft contact-shadow atlas projected onto skin via `mat4 jewelryToLocal[JEWELRY_SLOTS]`.
- **Custom GLB Garment Conformer & Patch Preview LOD (`src/wardrobe/import.js`, `src/clothing/{library*,preview-geometry,preview-index,preview-patches,preview-patches-worker}.js`):** Self-contained GLB garment conformer (`align` + BVH `(t, b, n)` frame offsets + top-4 skin weight transfer) and Nanite-style 2,048-tri patch LOD simplified in `meshoptimizer` workers (`0.04..2.88 mm`, `20%` hysteresis).
- **11 Anti-Aliased Fabric Shaders (`src/clothing/shader*.js`, `weave-export.js`, `yarn-worker.js`):** `hosiery`, `silk`, `woven`, `jersey`, `rib`, `satin`, `denim`, `velvet`, `leather`, `lace`, `wool` with `fwidth`-gated `clothResolved` anti-aliasing, analytic tartan & bias-net AA, and worker-baked 384²/512² weave/wool tiles.

**Strict Clean-Room Licensing Replacements (Non-Negotiable):**
1. **`Addons/stockings` (Sakura Rabbit — pending rights review):** NEVER vendor or ingest Sakura Rabbit's PSDs, `stocking-tears.bin`, `stocking-weave.png`, or `stocking-folds.png`. Replace cleanly with procedural TSL/canvas knit weave, procedural ankle/knee compression folds, clean-room procedural 128-slot ladder/tear generator, and compressed Poly Haven CC0 knit normals on CF R2.
2. **`Addons/textiles` (private Google Nano Banana swatches — no redistribution):** NEVER copy or ingest those 9 PNGs. Replace cleanly with Poly Haven CC0 fabric scans (`readKitScan` from `@threenative/procedural-environment` / CF R2 shared library).

## Solution

Absorb all wardrobe builders, hosiery/jewelry systems, custom GLB conforming, and patch preview LOD into `@threenative/metahuman/clothing` (`packages/metahuman/src/clothing/`), place the 11 anti-aliased fabric shaders into editable generated source (`templates/*/src/render/character/fabrics.ts`), and stage Poly Haven CC0 fabric/knit finishes + rendered wardrobe card assets on Cloudflare R2:
1. **Tailored Builders, 26 After Hours Types & Editable Procedural Contract:** Port `jacket`, `sweater`, `sandTop`, `sandShorts`, legacy `warmup`/`trousers`/`satin`/`wrap`, and all 26 `night/` garment/shoe/eyewear/chain/belt builders as validated bake functions exposing dimensions, ease, sleeve/hem states, stable material slots, and full caller PBR/color/map overrides (satisfying root `AGENTS.md` editable procedural asset rules). Add `garmentBinder` top-4 glTF skin transfer + GPU/canvas weave baking.
2. **Clean-Room Hosiery, Mandrel Jewelry & Custom GLB Conformer:** Implement `fitted-shell`, dynamic 189-ray `toeEnvelope`, `ankle-strain`, geodesic grip pull, clean-room procedural 128-mark tear/ladder system (using Poly Haven CC0 knit maps + procedural weave/folds, zero Sakura Rabbit files), procedural mandrel jewelry (`humanoit-accessories-1` schema, `jewelryToLocal` real-time skin contact-shadow projection, 4 silver jewelry presets), and `importCustomGarmentGlb()` BVH `(t,b,n)` conformer.
3. **11 Anti-Aliased Fabric TSL Shaders & Patch Preview LOD:** Author editable `templates/*/src/render/character/fabrics.ts` supporting all 11 fabric classes (`hosiery`..`wool`), analytic `plaidMini` sett & `meshTop` harmonic AA, yarn-worker procedural weave tiles, Poly Haven CC0 swatch overlays (`readKitScan`), and `meshoptimizer` 2,048-tri screen-space patch preview LOD (`packages/assets/src/lod/patch-preview.ts`, coordinated with [PRD-486](../open-world/PRD-486-characters-get-a-lod-chain.md)). Register Asset Library entries (`scripts/seed-cf-procedural-catalog.ts`) with generated thumbnails (`scripts/clothing-cards/form.mjs` synthetic dressmaker form).

## Non-Goals

- 2D pattern meshing, knife pleats, `.zmod`/`.zfab`, and draped couture (`suntunic`/`sunveil`) ([PRD-1014](../done/PRD-1014-2d-pattern-drafting-pleating-and-draped-couture.md)).
- Offline/Companion NeDO cloth bake solver & tetrahedral breast/glute physics ([PRD-1016](../done/PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md)).
- Importing Sakura Rabbit PSDs/masks or Gemini After Hours private textile PNGs.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/clothing` 33-preset tailored & accessory catalog | Game clothing API, Asset Library viewer, `PRD-1016` baking, `PRD-1020` MCP | First parametric multi-layer wardrobe & jewelry system in ThreeNative | AC-1 / Phase 1–2 |
| Clean-room hosiery + custom GLB conformer (`importCustomGarmentGlb`) | Arbitrary external `.glb` garments & interactive hosiery/tears | Replaces Sakura Rabbit/textile proprietary inputs cleanly | Phase 2 |
| `templates/*/src/render/character/fabrics.ts` + patch LOD | WebGPU & owned C++ engine garment materials + distance LOD | Zero moiré at distance; respects 14–16 sampler limits | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Clean-room hosiery & textile assets):** Explicitly forbid Sakura Rabbit `Addons/stockings` and Gemini `Addons/textiles` files; wire procedural weave/tears/folds + Poly Haven CC0 scans (`readKitScan`) via Cloudflare R2 instead.
- **2026-12-18 (Editable procedural garment contract):** Every procedural garment and jewelry builder registers its dimensions, states, material slots, and override examples in the procedural Asset Library metadata so callers can override colors, roughness, and textures without modifying geometry or anchors.

## Execution Phases

#### Phase 1: Tailored core cuts (`jacket`/`sweater`/`sand*`) & all 26 After Hours procedural garments
**Status:** DONE — All 35 IDs (33 presets and two variants) passed the MHR v1.2.2 LOD 0 bind and stride intersection sweep and the synthetic fitting and skinned export checks.
**Files:** `packages/metahuman/src/clothing/{definitions,atelier,wardrobe,outfits,layers,export,tailored,tailored-bind,stretch-fit,stretch-worker,sand-finish}.ts`, `packages/metahuman/src/clothing/cuts/{jacket-*,sweater-*,sand-*,warmup,trousers,satin,wrap}.ts`, `packages/metahuman/src/clothing/night/*`, `packages/metahuman/__tests__/clothing-tailored.spec.ts`.
**Implementation:** Port all 33 garment presets across core & After Hours (`boots`/`buckles`/`strider`/`highTops`, `motoJacket`, `checkShirt`, `hoodie`, `knitCrew`, `longTee`, `meshTop`, `tourTee`, `laceTie`, `beanie`, `glasses`, `cargo`, `cutoff`, `plaidMini`/`Ink`, `plaidDress`, `slipDress`, `choker`, `velvetBand`, `pendant`/`crossChain`/`lockChain`, `hipChain`, `eyeletBelt`), BVH neutral-bind skinning, pose overrides, 12-pass `settle()`, and `garmentBinder` GLB export.
- [x] All 33 presets build valid manifold/bounded geometry across default MHR & synthetic Epic bodies, survive `bind` + custom `pose()` + BVH `project()` with zero interpenetration, and export portable top-4 skinned GLBs via `garmentBinder`. proof: `TN_WARDROBE_MHR_LOD0=/path/to/mhr-v1.2.2-lod0.fmr pnpm exec vitest run packages/metahuman/__tests__/clothing-tailored.spec.ts` — PASS, 13 tests. All 35 IDs passed posed clearance and portable GLB export on two code-generated fitting forms. The six closed-front cuts also passed every material part against official MHR LOD 0 in bind and stride. A separate full-catalog triangle SAT sweep against the same 147,274-triangle body found zero intersections for all 35 IDs in both poses.
- [x] Procedural bake controls expose material slots + PBR overrides cleanly in Asset Library descriptors without losing anchors or seams. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-tailored.spec.ts && pnpm typecheck` — PASS, 13 tests with the MHR fixture enabled and workspace typecheck. The wardrobe catalog publishes one Asset Library descriptor per ID, with grouped fit and material controls and exact bake calls. Live Cloudflare catalog publication and viewer assets are in Phase 3.

#### Phase 2: Clean-room hosiery/tears, mandrel jewelry, custom GLB conformer & patch preview LOD
**Status:** DONE — Headless hosiery, mandrel jewelry, custom GLB conforming and patch preview checks pass.
**Files:** `packages/metahuman/src/clothing/hosiery/{fitted,fitted-shell,fitted-grip,fitted-bow,fitted-patch,ankle-strain,toe-envelope,pull-contour,knit-surface,knit-damage,knit-atlas,knit-export,tear-pattern,tear-render,tear-mip}.ts`, `packages/metahuman/src/clothing/jewelry/{jewelry,jewelry-design,jewelry-shadow,silver-jewelry}.ts`, `packages/metahuman/src/clothing/import.ts`, `packages/assets/src/lod/patch-preview.ts`, `packages/metahuman/__tests__/clothing-hosiery-jewelry.spec.ts`.
**Implementation:** Port clean-room hosiery shell + 189-ray `toeEnvelope` + 128-slot procedural tear/ladder state + custom mipmaps + CPU `knit-atlas` bake; mandrel jewelry + `jewelryToLocal` contact-shadow atlas + 4 silver presets; self-contained GLB `importCustomGarmentGlb()` BVH conformer; and 2,048-tri `meshoptimizer` patch preview LOD.
- [x] Clean-room hosiery solves `toeEnvelope`, geodesic grip pulls, and procedural tear/ladder atlases cleanly with zero Sakura Rabbit assets; custom GLB conformer transfers top-4 weights and `(t,b,n)` offsets across morphed/posed bodies. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-hosiery-jewelry.spec.ts` — PASS, 8 tests.
- [x] Mandrel jewelry preserves rigid bore alignment under toe curl (`toeTracker`), `jewelryToLocal` stays within WebGL2/WebGPU sampler bounds, and 2,048-tri patch preview LOD switches with 20% hysteresis without touching master export geometry. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-hosiery-jewelry.spec.ts` — PASS, 8 tests.

#### Phase 3: 11 anti-aliased fabric TSL shaders, Poly Haven CF R2 swatches & dual-platform playtest
**Status:** DEFERRED — The lane brief assigns shader, Cloudflare and browser/native playtest work to a later wave.
**Files:** `packages/create-threenative/templates/starter/src/render/character/fabrics.ts`, `packages/metahuman/src/clothing/{shader-data,shader-wool,shader-twill,weave-export,yarn-worker}.ts`, `examples/metahuman-wardrobe/playtests/wardrobe.playtest.json`.
**Implementation:** Author editable `fabrics.ts` TSL shader supporting all 11 fabric classes (`hosiery`..`wool`), `fwidth` `clothResolved` AA, analytic tartan sett & bias-net harmonic AA, worker-baked wool/twill tiles, Poly Haven CC0 swatch loading (`readKitScan` / CF R2), and `glassesPass` still/preview toggle; verify across WebGPU and native desktop playtests.
- [ ] `fabrics.ts` passes `check-core-boundary`, compiles cleanly for all 11 fabrics in WebGPU WGSL, and shows zero distant moiré on tartan/mesh/knit garments. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-fabrics.spec.ts && pnpm budgets`
- [ ] Shared WebGPU and native desktop playtests render a layered After Hours outfit (`motoJacket`/`knitCrew` + `plaidMini`/`cargo` + `boots` + `silverStack` + `tights`) cleanly across walk and pose frames. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-wardrobe/playtests/wardrobe.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-wardrobe/playtests/wardrobe.playtest.json --target desktop`

## Acceptance criteria

- [ ] AC-1 [local]: All 33 procedural wardrobe presets, clean-room hosiery/tears, mandrel jewelry + contact shadows, custom GLB conformer, and 2,048-tri patch preview LOD pass unit & budget checks with zero Sakura Rabbit or private Gemini textile files. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-tailored.spec.ts packages/metahuman/__tests__/clothing-hosiery-jewelry.spec.ts packages/metahuman/__tests__/clothing-fabrics.spec.ts && pnpm budgets` — Evidence: pending.
- [ ] AC-2 [local]: Editable `fabrics.ts` (11 anti-aliased fabrics + Poly Haven CC0 finishes) and multi-layer outfit rendering pass both WebGPU and desktop native playtests. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-wardrobe/playtests/wardrobe.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-wardrobe/playtests/wardrobe.playtest.json --target desktop` — Evidence: pending.
