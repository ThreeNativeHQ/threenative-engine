---
prd_contract: v1
---

# PRD-1008 — Procedural 28-Crown Dentition, Occlusion & Lip Relief

**Status:** PARTIAL — TypeScript dentition and oral surface wave. Chromatic lip-crop detection and lip-map ZIP export are implemented. Browser and native playtests and the remaining personal lip mapping work are open.
**Priority:** P2 — Delivers procedural 28-crown anatomical dentition, runtime jaw-occlusion/tongue fitting, and personal lip contour/relief unwrapping on top of PRD-1007.
**Complexity:** 6 (MEDIUM) — 11+ files (+3), 128×128 triangle-triangle bite occlusion + 31-column lip-map solver (+2), MediaPipe vision + optional external relief hook (+1). Risk override: none.
**Owner:** unassigned
**Depends on:** [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md)

## Context

In close-up MetaHuman and stylized portraits, broken mouth interiors, floating or interpenetrating teeth, static tongues, and flat plastic lips immediately break realism. `@threenative/metahuman` ([PRD-465](../done/PRD-465-metahuman-expression-lab.md)) has no dentition synthesis, jaw-excursion occlusion, gingival contact shading, tongue corridor clamping, or lip-relief mapping.

In `azakhary/humanoit` (`577032eaa`), this domain spans 31 files:
- **Dentition & Oral Geometry (`src/head/{dentition,occlusal,occlusion,gingival-contact,dental-color,dental-frame,dental-identity,teeth,tongue-fit}.js`, `src/portrait/{dentition,crown-shadows}.js`, `src/studio/enamel-export.js`):**
  - `dentition.js` & `occlusal.js` synthesize **28 full anatomical crowns** (6 anterior blade-grid incisors/canines + 8 posterior premolar/molar crowns with cusps, oblique ridges, Carabelli/5th cusps, developmental fissures per arch), 448-step scalloped gingival cuff, and concave pharyngeal curtain with fixed topology.
  - `occlusion.js` evaluates exact 3D triangle-triangle overlap height on a 128×128 bite-plane grid (vertex-in-triangle + edge-edge crossings), runs 3-pass lingual relief + per-crown intrusion, and provides runtime `slidingContact` jaw clearance during excursions.
  - `gingival-contact.js` maintains a 72×72×48 spatial hash (1.35 mm band) computing crown-to-gum proximity for plaque & sulcus shading; `dental-frame.js` tracks 3 non-crown rigid vertices per jaw (`FACIAL_C_TeethUpper`/`Lower`) to reconstruct moving jaw matrices.
  - `tongue-fit.js` extracts a lingual convex support corridor across all 28 crowns, clamps animated tongue & oral lining (`toothUV.v` 0.30..0.40 blend), and runs 22-pass Laplacian pressure diffusion + fullness restoration.
  - `dental-identity.js`, `dental-color.js`, `teeth.js` handle 6 smile presets + sulcus/interproximal plaque risk; `portrait/dentition.js` + `crown-shadows.js` add 3D procedural enamel striae/mottling/pits, dentin-glaze layering, elliptical `oralLight()` lip-aperture ray gating, and 28-sphere dynamic tooth self-occlusion; `enamel-export.js` bakes 512² portable glTF enamel/gingiva textures.
- **Personal Lips (`src/lips/*`, 18 files: `detect,fit,fit-projection,map,registration,surface,preview,nano,export,recipe,library,library-render,panel,dialog,trace-editor`, `scripts/lip-scan/`):**
  - `detect.js`: MediaPipe portrait landmarks (`face_landmarker.task`) OR mouth-crop chromatic fallback `(r+b-2g)/(r+35)` + 31-column rim refinement distinguishing neutral teeth (`l > 0.62 && |c| < 0.085`).
  - `fit.js` + `fit-projection.js`: Projects 4 canonical mesh lip curves at 23 stations with `reliefHints` + Cupid's bow dip; solves 2–3 stages guarded by pin preservation (`40000` weight), fold checks, and 4-pose `motionGuard`.
  - `map.js`, `registration.js`, `surface.js`, `preview.js`, `export.js`: Encodes `lip1:` 512×256 RGBA8 dual-strip maps (`R` height, `G` pigment variation, `B` roughness, `A` wetness — zero source photo retained), compensates pose/yaw/roll foreshortening, decomposes log-luminance/chroma surface maps + 3-pass closed-loop `refineLipColors`, exports PNG+`material.json` ZIPs, and optionally accepts high-pass detail from external generators (`nano.js`) without ever making it required.

## Solution

Split cleanly along [Charter §5b](../../architecture/CHARTER.md) into mechanisms in `@threenative/metahuman/head` (`./dentition`, `./lips`) and editable TSL shaders in `packages/create-threenative/templates/*/src/render/character/teeth.ts`:
1. **Procedural 28-Crown Dentition & Oral Mechanics (`packages/metahuman/src/head/dentition/`):** Pure-TS crown/gingiva/pharyngeal synthesizer, 128×128 bite occlusion & runtime sliding contact, 72×72×48 gingival spatial hash, 22-pass tongue corridor solver, 28-sphere crown occlusion weights, and 512² glTF enamel/gingiva texture baker — identical behavior across web WebGPU and native C++.
2. **Generated Oral/Enamel TSL Shader (`templates/*/src/render/character/teeth.ts`):** Editable user-owned TSL material implementing enamel striae, dentin-glaze depth, incisal translucency, sulcus/plaque coloration, elliptical `oralLight()` aperture gating, and 28-sphere shadow response on both WebGPU and the owned C++ engine.
3. **Lip Contour Fit, `lip1:` Map Extractor & Exporter (`packages/metahuman/src/head/lips/`):** MediaPipe (`@mediapipe/tasks-vision`, Apache-2.0) + chromatic mouth-crop fallback, 23-station contour solver, 512×256 `lip1:` height/pigment/roughness/wetness unwrap & ZIP exporter, and an opt-in pluggable high-pass lip-relief hook (`ILipReliefProvider`) replacing direct Companion HTTP dependencies.

## Non-Goals

- Facial bone sculpting and L-BFGS soft-tissue skull cage ([PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md)).
- Vermilion Kubelka-Munk lipstick/makeup shader layering (paired with portrait makeup in [PRD-1011](PRD-1011-portrait-eyes-motion-brows-lashes-and-makeup.md)).
- Interactive 2D canvas lip-trace UI dialog (contracted for `live-studio` / narrow calibrator in [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/head/dentition` | `HeadSculpt` stage 11 (`fitVariants`) & mouth/jaw runtime loop | Replaces static unoccluded teeth meshes in `PRD-465` | AC-1 / Phase 1 |
| Generated `teeth.ts` oral shader | `templates/*/src/render/character/teeth.ts` rendered in WebGPU + desktop | New editable TSL oral appearance module | Phase 2 / AC-1 |
| `@threenative/metahuman/head/lips` | Headless photo/mouth-crop lip contour fit & `lip1:` generator | Replaces Humanoit `src/lips` + Companion endpoint | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Pluggable high-pass lip relief):** Replace Humanoit's hardcoded Companion Gemini endpoint in `nano.js` with an optional `ILipReliefProvider` interface enforcing the same grayscale/non-clipped high-pass blend invariant `(1 - 0.75 * confidence)` with zero required external API key.

## Execution Phases

#### Phase 1: 28-crown anatomical dentition, 128² occlusal contact & tongue corridor
**Status:** COMPLETE — TypeScript dentition and jaw mechanics.
**Files:** `packages/metahuman/src/head/dentition/{dentition,occlusal,occlusion,gingival-contact,dental-frame,dental-identity,dental-color,teeth,tongue-fit,index}.ts`, `packages/metahuman/__tests__/dentition.spec.ts`.
**Implementation:** Port the 28-crown generator, 448-step gingiva, pharyngeal curtain, 128×128 triangle-triangle bite occlusion + runtime `slidingContact`, 72×72×48 gingival proximity hash, 3-vertex rigid jaw tracker, and 22-pass Laplacian tongue corridor fitter.
- [x] Generated 28-crown arch exhibits zero occlusal triangle-triangle interpenetration after intrusion + runtime excursion sliding, and keeps animated tongue within the lingual corridor across `jawOpen` `0..1`. proof: `pnpm exec vitest run packages/metahuman/__tests__/dentition.spec.ts` — 4 passed.
- [x] 6 dental smile presets + gingival plaque proximity map execute deterministically across repeated resets with stable fixed topology counts. proof: `pnpm exec vitest run packages/metahuman/__tests__/dentition.spec.ts` — 4 passed.

#### Phase 2: Generated TSL oral/enamel shader, 28-sphere crown shadows & 512² glTF baker
**Status:** PARTIAL — TypeScript oral material, moving crown shadows and portable baker. Runtime captures are deferred.
**Files:** `packages/create-threenative/templates/starter/src/render/character/teeth.ts`, `packages/metahuman/src/head/dentition/{enamel-export,crown-shadows}.ts`, `packages/metahuman/__tests__/enamel-export.spec.ts`, `examples/metahuman-oral/`.
**Implementation:** Author editable `teeth.ts` TSL shader (enamel striae, dentin-glaze, sulcus shading, elliptical `oralLight()`, 28-sphere crown shadow), add `enamel-export.ts` 512² PNG/glTF baker, and qualify in WebGPU and desktop native playtests.
- [x] Portable 512² glTF enamel/gingiva bake emits valid albedo, normal, and roughness buffers matching live TSL oral shading, and passes `check-core-boundary` template lint. proof: `pnpm exec vitest run packages/metahuman/__tests__/enamel-export.spec.ts && pnpm budgets` — 3 passed, budgets exit 0.
- [ ] Browser WebGPU and native desktop playtests capture open-mouth (`jawOpen = 0.7`) oral shading with active `oralLight` aperture occlusion and non-zero crown shadow attenuation. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-oral/playtests/oral.playtest.json --browser-recipe webgpu`
  Deferred by the wave brief. The later runtime wave owns the oral example, browser and desktop captures, and visual judgment.

#### Phase 3: Lip contour detector, 23-station solver & `lip1:` surface unwrapper
**Status:** PARTIAL — Chromatic mouth-crop detection and ZIP export are verified. Landmark detection, contour fitting and chart extraction remain open.
**Files:** `packages/metahuman/src/head/lips/{detect,fit-projection,fit,map,registration,surface,preview,export,recipe,index}.ts`, `packages/metahuman/__tests__/lips-fit-map.spec.ts`.
**Implementation:** Port portrait MediaPipe + chromatic mouth-crop detector with 31-column rim refinement, 23-station orthographic contour solver with 4-pose `motionGuard`, 512×256 `lip1:` unwrap/registration/surface decomposition, 3-pass closed-loop color refiner, optional `ILipReliefProvider` high-pass hook, and PNG+JSON ZIP exporter.
- [x] Synthetic open-mouth and closed-mouth crops trigger chromatic detection with one aperture across neutral teeth in either or both jaws and a closed contact line despite gloss. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts` — 9 passed, 7 detector cases.
- [ ] Lip sliders converge without folds across 4 `motionGuard` poses and personal lip crops produce valid `lip1:` 512×256 RGBA8 buffers. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts`
  The remaining personal lip mapping wave owns MediaPipe, contour fitting, surface estimation and the `lip1:` codec.
- [x] ZIP export contains valid `height.png`, `+Y` `normal.png`, `pigment-variation.png`, `roughness.png`, `wetness.png`, and `material.json` with zero source photo bytes. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts` — 9 passed, 2 archive cases.

## Acceptance criteria

- [ ] AC-1 [local]: 28-crown dentition + 128² occlusal clearance + tongue corridor + 512² enamel glTF baker + `teeth.ts` TSL shader pass unit checks and render non-clipping jaws in browser WebGPU and native desktop playtests. proof: `pnpm exec vitest run packages/metahuman/__tests__/dentition.spec.ts packages/metahuman/__tests__/enamel-export.spec.ts && node packages/playtest/dist/runner/cli.js examples/metahuman-oral/playtests/oral.playtest.json --target desktop` — Unit coverage passes for the TypeScript wave (7 tests). The later runtime wave owns browser and desktop playtests.
- [ ] AC-2 [local]: Personal lip detector (`MediaPipe` + chromatic fallback), contour solver, and `lip1:` surface estimator pass roundtrip and ZIP export verification cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts && pnpm typecheck && pnpm budgets` — Chromatic detection and ZIP export pass. MediaPipe, contour fitting, surface estimation and `lip1:` roundtrip remain for the personal lip mapping wave.
