---
prd_contract: v1
---

# PRD-1009 — Articulated Extremities, Soft Contact & Raised Nail Plates

**Status:** IN PROGRESS (2026-12-18) — Phases 1–2 TypeScript and Phase 3 Linux desktop geometry verified. Phase 3 template and visual work remains open.
**Priority:** P2 — Absorbs articulated hand/foot sculpting, virtual lesser-toe DIP & plantar/interdigital soft contact, dorsal veins/tendons, and raised fingernails/toenails with viewport-only local subdivision.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), unilateral BVH interdigital soft contact + virtual DIP + quadratic-bed nail generation (+2), shared vertex-attribute GPU packing + viewport-only subdivision isolation (+2). Risk override: Must strictly keep adaptive nail-seat/toe subdivision out of simulation/export base vertex IDs.
**Owner:** unassigned
**Depends on:** [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md)

## Context

In close-up character scenes, hands and feet often suffer from rigid plank-like digits, stiff 2-phalanx MetaHuman lesser toes lacking DIP curl, interpenetrating curled toes, missing plantar floor squash, absent dorsal tendon/vein micro-relief, and painted-on flat nails.

In `azakhary/humanoit` (`577032eaa`), `src/extremities/*` (all 49 files) plus `src/content/{hand-presets,foot-presets,crossed-hands}.js` (3 files) solve this end-to-end:
- **Articulation, Virtual DIP & Soft Contact (`angles,capture,captured-toes,controls,folds,foot-contact,foot-rig,lift,pads,relax,rest-profile,toe-contact,wrist-relief`):**
  - `170+` hand/foot controls with neighbor-pushing finger/toe splay (`support`/`toeSupport`), 30-DoF captured toe poses, preview 2-bone foot-lift IK (`rise = 5.8 cm, advance = 3.8 cm, pitch = 8°`), airborne toe-curl floor-contact bisection, and ulnar-head/thenar `wrist-relief`.
  - `foot-rig.js` synthesizes missing lesser-toe DIP flexion (native DNA lesser toes only have 2 phalanges), arch flex, metatarsal fan, 7-pass 5-toe transverse separation, and plantar folds; `foot-contact.js` evaluates 8-zone plantar floor compression (55% vertical crush + lateral bulge); `toe-contact.js` resolves unilateral BVH adjacent-toe collisions (`shell = 0.54 mm, search = 3.5 mm`, 1-ring volume bulge `<= 0.32 mm`) + 5th-toe `webLimit`.
- **Rest-Space Sculpting & Measurement Inversion (`sculpt,finger-shape,toe-sections,measure,outline,digit-presets,hand-presets,foot-presets`):**
  - Medial-axis digit frames (`digitFrame`), `thumbWeb`, phalanx redistribution, 6-station edge-intersection toe sections, automatic toe push-apart spacing, plantar ball-to-toe web creases, `alignFoot`, edge-sweep `measureExtremity` + 10-iter secant/bisection `solveMeasurement` (`tolerance = 0.012 mm`).
- **Dorsal Detail, Veins, Occlusion & Attribute Sharing (`foot-detail,dorsal-contours,lateral-relief,foot-veins,foot-skin,toe-occlusion,hand-detail,hand-landmarks,hand-veins,hand-skin,hand-color,local-normals`):**
  - `foot-detail` + `dorsal-contours` + `lateral-relief` (extensor tendons, 49/51% mesh-vs-analytical `ankleNormalGLSL`, 9 oblique 3D quadratic-form lobes preventing `2×2` quad derivative artifacts), **29 foot + 6 hand cubic-Hermite dorsal venous arch routes** with analytical 2×2 Jacobian normal chain rule + L4 softmax junctions, Bunnell `32³` oriented-disk `toeOcclusion`, exact 2-ring `localNormals`, and **disjoint vertex GPU attribute sharing** (hands reuse `footField`/`footVein`/`footStyle`/`footRelief` gated by `y >= 0.45 && |x| >= 0.22` to stay under WebGL attribute caps).
- **Canonical Nail Masks, Raised Plates & Viewport-Only Subdivision (`nails,nail-bed,nail-contact,nail-controls,nail-seat,finger-nail-{fit,plate,film,overlap},finger-{nails,cuticle},toe-{plates,enamel,refinement},enamel-light`):**
  - Canonical 10-digit superellipse nail beds; 64-segment closed raised fingernails with C1 contact lift, transverse C-arch, longitudinal bow, `palmPhase` bounce, `MeshBVH` non-self overlap guard, and up to 6 analytical elliptical-Gaussian studio `enamel-light` catchlights; 56-segment quadratic-bed raised toenails (`[1, u, v, u², uv, v²]` normal equations tracking any body shape/pose via bone/surface weights) + 128² procedural keratin profilometry & Beer-Lambert transmission + `nail-contact` pad crevice shadow; **strictly viewport-only** 1-level toe rounding (`0.35 mm`) & 2-level `nail-seat` sidewall grooves decoupled from base 54,412-vertex simulation/export IDs.

## Solution

Absorb all extremity mechanics into `@threenative/metahuman/extremities` (`packages/metahuman/src/extremities/`) and place all hand/foot/nail visual shaders in generated template source `templates/*/src/render/character/extremities.ts`:
1. **Extremity Articulation, Virtual DIP, Plantar/BVH Contact & Rest Sculpting:** Port all `170+` hand/foot controls, neighbor splay, virtual lesser-toe DIP flexion, 8-zone plantar floor crush, unilateral BVH adjacent-toe soft contact, wrist relief, medial-axis & 6-station section sculpting, `0.012 mm` measurement inverter, and 2-ring `localNormals`. Ensure full compatibility with both MHR's carved forefoot ([PRD-1005](PRD-1005-momentum-human-rig-parametric-body-engine.md)) and BYO Epic topology ([PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md)).
2. **Dorsal Tendons/Veins, Bunnell Toe Occlusion & Viewport-Only Subdivision:** Port the 29 foot + 6 hand cubic-Hermite dorsal vein builders, Bunnell `32³` oriented-disk `toeOcclusion`, disjoint hand/foot vertex-attribute packing, and strictly viewport-only 1-/2-level `nail-seat` & toe-rounding subdivision (reusing `createPatch`/`reconstruct` helpers shared with [PRD-1016](../done/PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md) while guaranteeing base welded vertex IDs remain untouched).
3. **Raised Fingernails, Raised Toenails & Generated TSL Shaders:** Build the 64-seg fingernail & 56-seg quadratic-bed toenail geometry generators + 128² procedural keratin profilometry texture + `MeshBVH` overlap checker + `portableNailFilm` glTF baker; emit editable TSL hooks for analytical dorsal/vein normals, Beer-Lambert keratin transmission, `palmPhase`, `nailContact` pad occlusion, and `enamel-light` catchlights running across WebGPU and the owned C++ engine.

## Non-Goals

- Whole-body pose dragging, full-body PBIK, and hip/knee IK ([PRD-1017](../done/PRD-1017-unified-rigging-pbik-motion-streaming-and-speech-to-face.md)).
- Dynamic stocking toe-envelope bridging and hosiery ankle strain ([PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/extremities` | Body pipeline stages `digits.sculpt` & `digits.finish` ([PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md)), jewelry toe bore (`PRD-1015`) | Adds missing finger/toe sculpting, virtual DIP, contact & raised nails | AC-1 / Phase 1–2 |
| Generated `extremities.ts` TSL hooks | `templates/*/src/render/character/{skin,extremities}.ts` + nail `portableNailFilm` export | Editable hand/foot/nail appearance on WebGPU + native desktop | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Strict viewport-only subdivision boundary):** Keep `toe-refinement` and `nail-seat` adaptive subdivision inside an explicit viewport display buffer wrapper that never leaks subdivided vertex indices into body skinning caches, cloth BVHs, or glTF exports.

## Execution Phases

#### Phase 1: Digit articulation, virtual lesser-toe DIP, soft contact & measurement sculpting
**Status:** DONE (2026-12-18) — welded TypeScript articulation, sculpt, contact and local normals.
**Files:** `packages/metahuman/src/extremities/{index,controls,angles,capture,captured-toes,lift,relax,rest-profile,sculpt,finger-shape,toe-sections,measure,outline,folds,foot-rig,foot-contact,toe-contact,pads,wrist-relief,digit-presets,local-normals}.ts`, `packages/metahuman/__tests__/extremities-contact.spec.ts` — 10/10 passed..
**Implementation:** Port hand/foot controls, neighbor splay, virtual lesser-toe DIP flexion, 8-zone plantar floor crush, unilateral BVH adjacent-toe contact, wrist relief, medial-axis/6-station digit sculpt, `0.012 mm` measurement inverter, and 2-ring `localNormals`.
- [x] Unilateral BVH adjacent-toe contact prevents mesh interpenetration under extreme `toeCurl`/`toeGather`, plantar compression preserves sole ground contact (`minY >= 0`), and `solveMeasurement` converges within `<= 0.012 mm`. proof: `pnpm exec vitest run packages/metahuman/__tests__/extremities-contact.spec.ts` — 10/10 passed.
- [x] 2-ring `localNormals` matches full-mesh normal recomputation on modified hand/foot vertices to `<= 1e-5`. proof: `pnpm exec vitest run packages/metahuman/__tests__/extremities-contact.spec.ts` — 10/10 passed.

#### Phase 2: Dorsal tendons/veins, Bunnell toe occlusion & raised finger/toe nail plates
**Status:** DONE (2026-12-18) — headless dorsal fields, posed nail plates and owned viewport buffers.
**Files:** `packages/metahuman/src/extremities/{foot-detail,dorsal-contours,lateral-relief,foot-veins,hand-detail,hand-landmarks,hand-veins,toe-occlusion,nails,nail-bed,nail-contact,nail-controls,nail-seat,toe-plates,toe-refinement,finger-nail-fit,finger-nail-plate,finger-nail-overlap,finger-cuticle,finger-nails}.ts`, `packages/metahuman/__tests__/extremities-nails.spec.ts` — 4/4 passed..
**Implementation:** Implement 29 foot + 6 hand cubic-Hermite dorsal vein builders, disjoint hand/foot vertex-attribute sharing, Bunnell `32³` `toeOcclusion`, canonical 10-digit nail beds, 64-seg fingernails, 56-seg quadratic-bed toenails tracking pose deformations (`fitLivingFold`), `MeshBVH` skin-overlap validator, and strictly viewport-only 1-/2-level nail-seat/toe-rounding subdivision.
- [x] Raised fingernails and quadratic-bed toenails pass `MeshBVH` zero-overlap checks across sculpted digit dimensions and flexed poses, and keep `<= 0.10 mm` bed clearance. proof: `pnpm exec vitest run packages/metahuman/__tests__/extremities-nails.spec.ts` — 4/4 passed.
- [x] Viewport-only nail-seat subdivision leaves base simulation/export vertex counts and indices invariant (`54,412` / MHR counts unchanged). proof: `pnpm exec vitest run packages/metahuman/__tests__/extremities-nails.spec.ts` — 4/4 passed.

#### Phase 3: Editable TSL extremity/nail shaders, portable enamel bake & dual-platform playtest
**Status:** PARTIAL (2026-12-18) — Linux desktop V8 geometry parity passed. Generated TSL, portable enamel baking and native/browser playtests are assigned to the visual wave.
**Files:** `packages/runtime-native/src/metahuman/extremities.{h,cpp}`, `packages/metahuman/scripts/verify-native-extremities.ts`, `packages/create-threenative/templates/starter/src/render/character/extremities.ts`, `packages/metahuman/src/extremities/{foot-skin,hand-skin,hand-color,toe-enamel,finger-nail-film,enamel-light}.ts`, `examples/metahuman-extremities/`.
**Implementation:** Author generated TSL shader hooks for analytical Jacobian veins, lateral/ankle slopes, Beer-Lambert keratin transmission + 128² profilometry normal/roughness, `palmPhase` bounce, `nailContact` pad occlusion, `enamel-light` catchlights, and `portableNailFilm` glTF baking; prove on WebGPU and desktop host.
- [x] Linux desktop V8 uses native phalanx rotation, plantar compression and unilateral BVH contact from `evaluateExtremities`. proof: `CMAKE_BUILD_PARALLEL_LEVEL=6 nice -n 10 node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` — 7/7 synthetic frames matched TypeScript positions, pressure and normals within `1e-6`, and 2/2 malformed inputs were rejected.
- [ ] Template lint (`check-core-boundary`), typecheck, and `pnpm budgets` pass cleanly after adding `extremities.ts`. proof: `pnpm typecheck && pnpm budgets`
  - Pending generated shader source in the visual wave.
- [ ] Shared WebGPU and native desktop playtests capture close-up hand fan + tiptoe foot poses verifying raised nail plates, keratin sheen, and non-zero plantar/dorsal relief. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-extremities/playtests/extremities.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-extremities/playtests/extremities.playtest.json --target desktop`
  - Pending close-up browser and desktop playtests with visual judgment.

## Acceptance criteria

- [x] AC-1 [local]: Articulated hands/feet, virtual lesser-toe DIP, unilateral BVH toe contact, raised fingernails/toenails, and viewport-only nail-seat subdivision pass all geometric and invariant checks with zero base-topology mutation. proof: `pnpm exec vitest run packages/metahuman/__tests__/extremities-contact.spec.ts packages/metahuman/__tests__/extremities-nails.spec.ts` — Evidence: 14/14 passed across both specs, including bilateral fan and palm/sole sculpt regressions.
- [ ] AC-2 [local]: Generated `extremities.ts` TSL shader (veins, analytical contours, keratin transmission, nail-groove AO, studio catchlights) and portable glTF nail bake pass both WebGPU and desktop native playtests. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-extremities/playtests/extremities.playtest.json --target desktop && pnpm budgets` — Evidence: shader and glTF proof pending the visual wave.
