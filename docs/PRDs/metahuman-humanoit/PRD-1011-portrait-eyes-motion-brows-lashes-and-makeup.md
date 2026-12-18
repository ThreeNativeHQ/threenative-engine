---
prd_contract: v1
---

# PRD-1011 — Portrait Physical Eyes, Gaze/Blink Motion, Brows, Lashes & Makeup

**Status:** PARTIAL — Phases 1 and 2 verified in the TypeScript wave. Phase 3 verified on browser WebGPU and the desktop host. Owned C++ engine parity remains.
**Priority:** P2 — Delivers physical corneal/iris eye rendering, procedural saccade/blink/hippus eye motion, articulated brows/lashes, and layered Kubelka-Munk makeup on top of PRDs 1007 and 1010.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), dual-MRT iris/sclera baker + corneal refraction + Kubelka-Munk layered pigment + 1,248 forehead-projected brow ribbons (+2), WebGPU+native parity & clean-room `lash-color.ts` (+2). Risk override: `humanoit/docs/packages.md` explicitly flags `src/portrait/lash-color.js` for provenance review.
**Owner:** unassigned
**Depends on:** [PRD-1007](../done/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md), [PRD-1010](../done/PRD-1010-dermal-skin-shading-and-separable-sss.md)

## Context

In close-up character portraits, eyes, eyelashes, eyebrows, and cosmetic pigmentation define visual believability — yet `@threenative/metahuman` ([PRD-465](../done/PRD-465-metahuman-expression-lab.md)) currently leaves skin/eye/lash shaders unbuilt.

In `azakhary/humanoit` (`577032eaa`), `src/portrait/*` (39 non-dentition files) + `scripts/eyes/*` (9 files) + `scripts/portrait/review.mjs` implement an extraordinary portrait stack:
- **Physical Eyes (`eyes,cornea,sclera,iris,iris-fibres,iris-palette,eye-atlas,eye-defaults,eye-settings,eye-materials,eye-graph,eye-accessories,eye-motion,eye-preview,creator-eyes`):**
  - `26.18 mm` diameter sphere (`R = 13.09 mm`), 72×46 grid, analytic `+0.765 mm` corneal bulge with exact normal gradient.
  - Refracting cornea (`IOR 1.336` procedural / `1.41` Creator mode) subtracting axial refraction, anterior chamber parallax `(1.05 + 3.1*eyeDepth)*(1 - r²)`, real-time shader pupil dilation/hippus without re-baking atlas, `eyeLids[33]` shadow & wet lower tear meniscus, dual-normal shading (concave iris diffuse vs convex corneal specular + crescent internal caustics).
  - Dual texture bakers: (1) 768² procedural sRGB+relief iris + 21 deep/48 superficial scleral vessels; (2) WebGL2 dual-MRT 768² Creator-compatible GPU baker (`MF_customIris` / `MF_pupilScale`) using 512×256 `irisPalette()`, 9 time-sliced 512² `irisFibres` patterns, 1024² `scleraMaps()` (52 recursive tributaries), and 1024² `tearNormals()`.
  - `EyeShell` (`M_eye_occlusion_unified`: 16-tap Vogel-disk blur + 4-edge SphereMask) and `LacrimalFluid` (`M_eye_lacrimal_fluid_unified` tear meniscus).
  - Physiological `eye-motion`: saccades (`0.061 + 0.123*sqrt(dist)`), pointer tracking, microsaccades, physiological tremor, natural asymmetric blink waveform (98 ms close, 33 ms contact, 259 ms open, 11% double blink, 13% partial blink), pupil hippus.
- **Periocular, Brows & Lashes (`periocular,brows,attachment,articulation,lash-coverage,lash-color,head-material,head-properties`):**
  - 2-ring vertex socket occlusion + wet lower lid roughness `0.318` + tarsal crease fold flattening (`lidGLSL`).
  - `1,248` tapered brow ribbons (`2×208×3×6` segments) projected barycentrically onto forehead skin so brows ride expressions cleanly, with subpixel width expansion (`<= 12×`) divided into alpha to kill sparkle.
  - 10-segment Bézier articulated eyelash strands (blink outer-arc lift, length/curl/fan/clumping) + 2048² 6-style coverage cards (`ShortSparse..LongThickCurl`) + physical melanin/redness/YCbCr lash tint.
- **Vermilion, Makeup & Complexion (`vermilion,lip-relief,makeup,makeup-material,paint-skin,paint-eyes,paint-lips,complexion,pigment,accents,scalp,hair,groom,surface,index`):**
  - Rest-space `lipField` + 512×256 diverging procedural furrow relief (`makeLipRelief`), finite-layer **Kubelka-Munk** lipstick/tint (`colourLips`), and dynamic `lipSlopeGain` crease deepening under smile/pucker.
  - Procedural UV makeup painters: Foundation+Concealer (1024² RG), 4 Blush styles (2048² R), 8 Eye makeup styles (2048² RG, time-sliced), 3 Lipstick styles (2048² R) composited with metallic/roughness/cavity/fuzz modulation.
  - Complexion 384² dermal stamp atlas, 8 accent masks, 184×100 `scalp` radius field, lightweight `bun`/`crop` built-in portrait hair, and 4-landmark rigid `surface.follower`.

**Provenance requirement:** `humanoit/docs/packages.md` explicitly flags `src/portrait/lash-color.js`. ThreeNative MUST clean-room reimplement lash color absorption and YCbCr redness transform from optical melanin physics without copying the flagged file.

## Solution

Split cleanly between `@threenative/metahuman/head` (`./eyes`, `./portrait`) for geometry/bakers/physics-motion and editable generated TSL files (`templates/*/src/render/character/{eyes,makeup}.ts`):
1. **Geometry, Bakers & Physiological Eye Motion (`packages/metahuman/src/head/{eyes,portrait}/`):** Port `26.18 mm` corneal-bulge sphere generator, procedural 768² iris/sclera baker + WebGPU dual-MRT Creator baker (time-sliced at 8 ms/yield), `EyeShell` + `LacrimalFluid` builders, `eye-motion` controller (compatible with `HumanMetaHuman.setControls()` gaze/blink overrides), periocular 2-ring AO, 1,248 barycentric forehead brow ribbons, 10-seg articulated lashes + 2048² coverage cards, clean-room `lash-color.ts`, `lipField` + procedural furrow relief, and 4 time-sliced UV makeup mask painters.
2. **Generated TSL Eye, Periocular, Brow/Lash & Makeup Shaders (`templates/*/src/render/character/{eyes,makeup}.ts`):** Editable TSL node materials delivering corneal refraction (`IOR 1.336`/`1.41`), anterior-chamber parallax, shader pupil dilation, `eyeLids[33]` shadow/tear meniscus, crescent internal caustics, subpixel sparkle-free brow ribbons, Kubelka-Munk vermilion tint, and metallic/roughness/fuzz makeup blending on both WebGPU and the owned C++ engine.
3. **Thumbnail Policy:** Generate eye preset swatches procedurally on demand (`eye-preview`) or stage clean-room PNGs to Cloudflare R2 rather than committing static artwork thumbs to git.

## Non-Goals

- 28-crown dentition & lip photo unwrapping ([PRD-1008](PRD-1008-procedural-dentition-occlusion-and-lip-relief.md)).
- Full 20k-strand groom sculpting, AnyHair WASM, and hybrid lock hair cards ([PRD-1012](../done/PRD-1012-hair-groom-authoring-anyhair-wasm-and-alembic.md), [PRD-1013](PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/head/eyes` & `eyeMotion` | Bound automatically onto MetaHuman / MHR portrait heads + gaze controls | Adds live iris/sclera bakers, corneal refraction & physiological blinks/saccades | AC-1 / Phase 1–2 |
| `templates/*/src/render/character/{eyes,makeup}.ts` | Editable game render shaders (`Skin` + `Eye` + `Lash` + `Brow`) | Replaces matte sphere eyes on scaffolded characters | AC-2 / Phase 2–3 |
| Clean-room `lash-color.ts` + makeup UV painters | Character portrait customization (`PRD-1018`, `PRD-1020`) | Replaces provenance-flagged `src/portrait/lash-color.js` | Phase 1 / AC-1 |

## Decisions

- **2026-12-18 (Desktop proof on the desktop host, owned engine kept open):** The `--target desktop` proof runs the portrait on the native desktop host with `engine: "threejs"`. The host runs three.js `WebGPURenderer` on Dawn. The owned C++ engine (`standard.cpp`) has no clearcoat or sheen node slots, so it cannot run these graphs. Adding them is engine work outside this visual wave. Lane hm1011 split the Phase 3 desktop box into a ticked host box and an open owned-engine box.

- **2026-12-18 (Clean-room `lash-color.ts`):** Write melanin/pheomelanin spectral lash tinting and luminance-preserving redness transform cleanly from Donner/Jensen absorption physics rather than copying `src/portrait/lash-color.js`.

## Execution Phases

#### Phase 1: Corneal/iris bakers, physiological eye motion, brow ribbons, lashes & clean-room makeup painters
**Status:** DONE
**Files:** `packages/metahuman/src/head/portrait/{eyes,iris,iris-fibres,iris-palette,sclera,eye-atlas,eye-defaults,eye-settings,eye-motion,eye-accessories,brows,attachment,articulation,lash-coverage,lash-color,periocular,vermilion,lip-relief,makeup,paint-skin,paint-eyes,paint-lips,complexion,scalp,surface}.ts`, `packages/metahuman/__tests__/portrait-geometry.spec.ts`.
**Implementation:** Port the `26.18 mm` corneal-bulge sphere, 768² procedural + WebGPU time-sliced Creator iris/sclera bakers, `eye-motion` state machine, 1,248 forehead-projected brow ribbons, 10-seg articulated lashes + 2048² coverage cards, clean-room `lash-color.ts`, `lipField` + 512×256 furrow generator, and 4 time-sliced UV makeup painters.
- [x] Corneal sphere matches exact `+0.765 mm` apex bulge & normal gradient, dual-MRT iris baker completes without blocking frames (`<= 10 ms` slices), and `eye-motion` produces deterministic saccade/blink curves (`98/33/259 ms`) over fixed timesteps. proof: `pnpm exec vitest run packages/metahuman/__tests__/portrait-geometry.spec.ts` — 6/6 passed. Chromium SwiftShader verified both WebGPU attachments across 48 asynchronous strips and placed the dark iris centre within one texel of the fitted centre.
- [x] Forehead brow projection tracks `jawOpen`/`browRaise` expressions with zero detached ribbons, and 4 makeup painters produce valid non-NaN RG/R UV masks. proof: `pnpm exec vitest run packages/metahuman/__tests__/portrait-geometry.spec.ts` — 6/6 passed (1,248 attached ribbons and four mirrored mask families).

#### Phase 2: Editable TSL eye, lid, brow/lash, vermilion & Kubelka-Munk makeup shaders
**Status:** DONE
**Files:** `packages/create-threenative/templates/starter/src/render/character/{eyes,makeup}.ts`, `packages/metahuman/src/head/portrait/{cornea,eye-materials,makeup-material}.ts`, `packages/metahuman/__tests__/portrait-shaders.spec.ts`.
**Implementation:** Author editable TSL shaders implementing corneal refraction (`IOR 1.336`/`1.41`), anterior-chamber parallax, shader pupil dilation, `eyeLids[33]` shadow & wet tear meniscus, crescent internal caustics, `EyeShell` Vogel blur, subpixel width-compensated brow ribbons, Kubelka-Munk lip tint, and metallic/fuzz makeup blending.
- [x] Eye, brow/lash, and makeup TSL graphs compile under WebGPU WGSL, respect sampler-unit caps alongside `skin.ts` ([PRD-1010](../done/PRD-1010-dermal-skin-shading-and-separable-sss.md)), and pass `check-core-boundary` & `pnpm budgets`. proof: `pnpm exec vitest run packages/metahuman/__tests__/portrait-shaders.spec.ts && pnpm budgets` — 4/4 passed with Chromium SwiftShader validating 14 WGSL stages. The combined skin/makeup graph stays within 14 fragment samplers and textures. Budgets exited 0 and the core boundary passed.
- [x] Real-time shader pupil dilation and `eyeBlink` lid-shadow deformation preserve apparent iris radius under refracting cornea. proof: `pnpm exec vitest run packages/metahuman/__tests__/portrait-shaders.spec.ts` — 4/4 passed. Live pupil updates and lid sample replacement preserve the atlas version and compiled graph. Pupil displacement falls to zero before the iris edge.

#### Phase 3: Cross-platform WebGPU & desktop native portrait eye/makeup verification
**Status:** PARTIAL — `examples/metahuman-portrait` passes on browser WebGPU and on the `--target desktop` host (three.js on Dawn). A fresh visual judge returned IMPROVEMENT. Owned C++ engine parity remains open.
**Files:** `packages/runtime-native/src/engine/shader/standard.cpp` (open), `examples/metahuman-portrait/{src/game.ts,src/face.ts,src/render/portrait.ts,src/render/studio.ts,playtests/portrait.playtest.json}`.
**Implementation:** Wire portrait eye/makeup TSL/material parity into the owned C++ engine (`runtime-native`) and capture close-up iris/corneal-caustic, articulated lash blink, and lipstick/blush renders in both browser WebGPU and desktop host playtests.
- [x] Browser WebGPU playtest captures non-blank close-up iris caustics, lid tear meniscus, articulated lashes, and Kubelka-Munk lip shading across neutral and blink states. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-portrait/playtests/portrait.playtest.json --browser-recipe webgpu` — 2 headed runs at dd7ef8749, EXIT 0, 20/20 assertions each, adapter `intel` `gen-12lp` (Iris Xe). Five poses: portrait-neutral, eye-neutral, eye-blink, eye-closed, portrait-blink. Frames are in `~/Downloads/humanoit-visual/1011/`. A fresh visual judge (round 3) returned IMPROVEMENT with C1-C8 met. Rounds 1 and 2 returned NEUTRAL. Fixes: stronger caustic, sealed shut lid, NaN normal at the shut canthus, and a folded lid band.
- [x] Desktop host playtest renders the same eye refraction, brow/lash articulation, and makeup modulation as WebGPU. proof: `pnpm --filter threenative-metahuman-portrait build:desktop && node packages/playtest/dist/runner/cli.js ../playtests/portrait.playtest.json --project examples/metahuman-portrait/dist --target desktop --executable packages/runtime-native/build/tn-linux/mystral --host-arg run --host-arg metahuman-portrait-native.js` — 2 runs at dd7ef8749, EXIT 0, 20/20 assertions each, on "Intel(R) Iris(R) Xe Graphics (RPL-P)". Mean pixel difference to WebGPU is 0.08-1.08/255 per pose. The judge marked C7 (native matches WebGPU) MET.
- [ ] Desktop native playtest renders identical eye refraction, brow/lash articulation, and makeup modulation on the owned C++ engine. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-portrait/playtests/portrait.playtest.json --target desktop` with `engine` unset
  Open: `standard.cpp` has no `clearcoatNode`, `clearcoatNormalNode` or `sheenNode` slot (grep count 0), so the eye, lash and makeup graphs cannot compile there yet. The example sets `engine: "threejs"`.

## Acceptance criteria

- [x] AC-1 [local]: Procedural + Creator dual-MRT iris/sclera bakers, physiological eye motion, barycentric brow ribbons, articulated lashes, clean-room `lash-color.ts`, and Kubelka-Munk makeup painters pass all unit tests and `pnpm budgets`. proof: `pnpm exec vitest run packages/metahuman/__tests__/portrait-geometry.spec.ts packages/metahuman/__tests__/portrait-shaders.spec.ts && pnpm typecheck && pnpm budgets` — Evidence: 10/10 focused tests and budgets exit 0. Coordinator rerun at 5a22f809fa (2026-12-18): the 2 specs pass 10/10, workspace `pnpm typecheck` exit 0, `pnpm budgets` exit 0.
- [x] AC-2 [local]: Both browser WebGPU and desktop native pass the close-up eye/brow/lash/makeup playtest scenario with editable `templates/*/src/render/character/{eyes,makeup}.ts`. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-portrait/playtests/portrait.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-portrait/playtests/portrait.playtest.json --target desktop` — Evidence: at dd7ef8749 the WebGPU scenario passed 2/2 headed runs on the Intel Iris Xe and the `--target desktop` scenario passed 2/2 runs on the native desktop host, 20/20 assertions each (commands in Phase 3). The example uses the starter's `eyes.ts`, `makeup.ts` and `skin.ts` unchanged. The visual judge returned IMPROVEMENT. The desktop host runs three.js on Dawn (`engine: "threejs"`). Owned C++ engine parity is the open Phase 3 box.
