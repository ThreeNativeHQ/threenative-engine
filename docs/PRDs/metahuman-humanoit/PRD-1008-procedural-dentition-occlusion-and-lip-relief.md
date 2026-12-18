---
prd_contract: v1
---

# PRD-1008 — Procedural 28-Crown Dentition, Occlusion & Lip Relief

**Status:** PARTIAL (2026-12-18) — TypeScript dentition, oral surface and personal lip mapping are implemented. Oral rendering is verified on browser WebGPU and the desktop host (three.js on Dawn), with a visual judge pass. Owned C++ engine parity remains open.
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

- **2026-12-18 (Desktop proof on the desktop host, owned engine kept open):** `examples/metahuman-oral` sets `engine: "threejs"`, so the `--target desktop` proof runs three.js `WebGPURenderer` on Dawn inside the `mystral` desktop host. The owned C++ engine (`standard.cpp`) has no clearcoat node slot and no lighting-model hook, and `teeth.ts` uses both. PRD-1009 and PRD-1011 recorded the same gap, and lane hm1011 is adding the slots. A run with `engine` unset rendered the same frames (mean difference 0.28/255) because the `mystral` host always runs upstream three. The owned engine is the separate `tn-engine-ui` V8 player, so that run is not owned-engine proof. Phase 2 splits the desktop box into a ticked host box and an open owned-engine box.
- **2026-12-18 (Tongue shares the oral material):** A tongue or oral lining the game adds uses `createTeethMaterial` with tissue kind 2 and `crownId` -1. Kind 2 takes soft shadow from all 28 crown spheres with a broader, doubled `coverage^1.5` falloff. Crowns keep the adjacent and opposing `coverage^2` response. Upstream gates the spheres to crowns only. This keeps the crown shadow on the tongue analytic, so it needs no shadow map and behaves the same on every runtime.

- **2026-12-18 (Pluggable high-pass lip relief):** Replace Humanoit's hardcoded Companion Gemini endpoint in `nano.js` with an optional `ILipReliefProvider` interface enforcing the same grayscale/non-clipped high-pass blend invariant `(1 - 0.75 * confidence)` with zero required external API key.

## Execution Phases

#### Phase 1: 28-crown anatomical dentition, 128² occlusal contact & tongue corridor
**Status:** COMPLETE — TypeScript dentition and jaw mechanics.
**Files:** `packages/metahuman/src/head/dentition/{dentition,occlusal,occlusion,gingival-contact,dental-frame,dental-identity,dental-color,teeth,tongue-fit,index}.ts`, `packages/metahuman/__tests__/dentition.spec.ts`.
**Implementation:** Port the 28-crown generator, 448-step gingiva, pharyngeal curtain, 128×128 triangle-triangle bite occlusion + runtime `slidingContact`, 72×72×48 gingival proximity hash, 3-vertex rigid jaw tracker, and 22-pass Laplacian tongue corridor fitter.
- [x] Generated 28-crown arch exhibits zero occlusal triangle-triangle interpenetration after intrusion + runtime excursion sliding, and keeps animated tongue within the lingual corridor across `jawOpen` `0..1`. proof: `pnpm exec vitest run packages/metahuman/__tests__/dentition.spec.ts` — 4 passed.
- [x] 6 dental smile presets + gingival plaque proximity map execute deterministically across repeated resets with stable fixed topology counts. proof: `pnpm exec vitest run packages/metahuman/__tests__/dentition.spec.ts` — 4 passed.

#### Phase 2: Generated TSL oral/enamel shader, 28-sphere crown shadows & 512² glTF baker
**Status:** PARTIAL (2026-12-18) — TypeScript oral material, moving crown shadows, the portable baker, and the WebGPU and desktop-host oral playtests passed. A fresh visual judge returned IMPROVEMENT. Owned C++ engine parity remains open (no clearcoat slot or lighting-model hook).
**Files:** `packages/create-threenative/templates/starter/src/render/character/teeth.ts`, `packages/metahuman/src/head/dentition/{enamel-export,crown-shadows}.ts`, `packages/metahuman/__tests__/enamel-export.spec.ts`, `examples/metahuman-oral/` (`src/{game,mouth,measure}.ts`, `src/render/{look,studio}.ts`, `playtests/oral.playtest.json`).
**Implementation:** Author editable `teeth.ts` TSL shader (enamel striae, dentin-glaze, sulcus shading, elliptical `oralLight()`, 28-sphere crown shadow), add `enamel-export.ts` 512² PNG/glTF baker, and qualify in WebGPU and desktop native playtests.
- [x] Portable 512² glTF enamel/gingiva bake emits valid albedo, normal, and roughness buffers matching live TSL oral shading, and passes `check-core-boundary` template lint. proof: `pnpm exec vitest run packages/metahuman/__tests__/enamel-export.spec.ts && pnpm budgets` — 3 passed, budgets exit 0.
- [x] Browser WebGPU and desktop-host playtests capture open-mouth (`jawOpen = 0.7`) oral shading with active `oralLight` aperture occlusion and non-zero crown shadow attenuation. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-oral/playtests/oral.playtest.json --browser-recipe webgpu --url http://127.0.0.1:5197 --server-command "pnpm --filter threenative-metahuman-oral exec vite --host 127.0.0.1 --port 5197 --strictPort"` (headed, `TN_PLAYTEST_HOST_DISPLAY=1`) and `pnpm --filter threenative-metahuman-oral build:desktop && TN_PLAYTEST_HOST_DISPLAY=1 node packages/playtest/dist/runner/cli.js ../playtests/oral.playtest.json --project examples/metahuman-oral/dist --target desktop --executable <abs>/mystral --host-arg run --host-arg metahuman-oral-native.js --host-arg --width --host-arg 960 --host-arg --height --host-arg 720 --timeout 120000` — at 06abfa1cb: WebGPU 2/2 runs EXIT 0, 31/31 assertions each, adapter `intel` `gen-12lp` (the Iris Xe, not SwiftShader). Desktop host 2/2 runs EXIT 0, 31/31 each, on "Intel(R) Iris(R) Xe Graphics (RPL-P)". Measured values: crown shadow mean 0.446 at closed bite and 0.173 at `jawOpen = 0.7`; tongue crown shadow mean 0.146, max 0.384; `oralLight` gate 0.565 on the central incisors and 0.062 on the pharyngeal curtain. Captured pixels: the incisors are 135 levels brighter than the deep mouth, and the tongue is 26 levels brighter. A red arm with the tongue term off measured 87.8 on the incisors-minus-tongue-flank comparison, which fails the `minDelta` 94. The green runs measure 109.5 to 111.3. Mean pixel difference to WebGPU is 0.15 (closed bite), 0.56 (open mouth) and 3.47 (incisal macro) per 255. A fresh read-only judge returned IMPROVEMENT overall: `open-mouth` and `incisal-macro` IMPROVEMENT, `closed-bite` NEUTRAL (the lip slit hides C2 and C3). C1, C4, C5, C6 and C7 were MET on every pose. C2 and C3 were MET on the macro, and C3 is subtle. Non-blocking defects it named: the shadowed left molars read flat grey, and the closed-bite upper incisors are dark. Frames: `~/Downloads/humanoit-visual/1008/`.
- [ ] Desktop native playtest renders the same oral poses on the owned C++ engine. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-oral/playtests/oral.playtest.json --target desktop` on the `tn-engine-ui` owned-engine player
  - Open: the owned engine has no clearcoat slot or lighting-model hook (see Decisions). Lane hm1011 is adding the slots.

#### Phase 3: Lip contour detector, 23-station solver & `lip1:` surface unwrapper
**Status:** COMPLETE — External face landmarks with chromatic fallback, guarded contour fit, surface chart capture, and portable ZIP export.
**Files:** `packages/metahuman/src/head/lips/{curves,detect,fit,map,surface,export,index}.ts`, `packages/metahuman/__tests__/lips-fit-map.spec.ts`.
**Implementation:** Accept caller-provided MediaPipe landmarks with chromatic mouth-crop fallback and 31-column rim refinement. Fit 23 orthographic stations across four curves with rest, blink, smile and jaw motion guards. Register and decompose the 512×256 lip1 chart, with optional three-pass color feedback and high-pass relief, and export its maps as a PNG+JSON ZIP.
- [x] Synthetic open-mouth and closed-mouth crops trigger chromatic detection with one aperture across neutral teeth in either or both jaws and a closed contact line despite gloss. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts` — 9 passed, 7 detector cases.
- [x] Lip sliders converge without folds across 4 motion-guard poses and personal lip crops produce valid `lip1:` 512×256 RGBA8 buffers. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts` — 15 passed, including injected landmarks, guarded fit, registration, scalar detail, relief and color feedback.
- [x] ZIP export contains valid `height.png`, `+Y` `normal.png`, `pigment-variation.png`, `roughness.png`, `wetness.png`, and `material.json` with zero source photo bytes. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts` — 9 passed, 2 archive cases.

## Acceptance criteria

- [x] AC-1 [local]: 28-crown dentition + 128² occlusal clearance + tongue corridor + 512² enamel glTF baker + `teeth.ts` TSL shader pass unit checks and render non-clipping jaws in browser WebGPU and native desktop playtests. proof: `pnpm exec vitest run packages/metahuman/__tests__/dentition.spec.ts packages/metahuman/__tests__/enamel-export.spec.ts && node packages/playtest/dist/runner/cli.js examples/metahuman-oral/playtests/oral.playtest.json --target desktop` — Evidence: the two specs passed 7/7. At 06abfa1cb the scenario passed 2/2 headed WebGPU runs on the Intel Iris Xe and 2/2 `--target desktop` runs on the native desktop host (three.js on Dawn), 31/31 assertions each (commands in Phase 2). Non-clipping jaws: `slidingContact` on the solved closed bite and on `jawOpen = 0.7` measured 0 mm. Posed crown, gum and tongue vertices in front of the rasterized lip shell measured 0 in both poses. A negative control that moved the lips back 8 mm counted 857. The incisal opening is 26.9 mm. The fitted tongue body reaches 19.7 mm laterally, inside the corridor. The scenario also asserts the enamel glTF bake (6,442,860 bytes). `pnpm budgets` exited 0. The owned C++ engine leg stays open in Phase 2.
- [x] AC-2 [local]: Personal lip detector (injected MediaPipe landmarks and chromatic fallback), contour solver, and `lip1:` surface estimator pass roundtrip and ZIP export verification. proof: `pnpm exec vitest run packages/metahuman/__tests__/lips-fit-map.spec.ts && pnpm typecheck && pnpm budgets` — 15 tests passed, workspace typecheck and budgets both exited 0.
