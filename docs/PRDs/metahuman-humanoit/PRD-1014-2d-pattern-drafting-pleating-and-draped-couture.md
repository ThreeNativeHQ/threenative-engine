---
prd_contract: v1
---

# PRD-1014 — 2D Pattern Drafting, Knife Pleating, `.zmod`/`.zfab` & Couture

**Status:** PARTIAL
**Priority:** P2 — Brings 2D mm pattern drafting/meshing, knife pleating, CLO3D `.zmod`/`.zfab` interop, and real-time draped couture/shawl simulation into ThreeNative.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), Delaunay sewing + 5-col knife pleating + VT/EE self-collision + rotating-frame bending (+2), touches `@threenative/core` `SoftBody3D` + `@threenative/metahuman/clothing` + native C++ parity (+2). Risk override: Must keep `SoftBody3D` additions well within `webEngineBytes` (`4,544,512` B) and preserve Charter §5b look/mechanism boundary.
**Owner:** unassigned
**Depends on:** [PRD-1006](../done/PRD-1006-parametric-body-measurements-survey-and-sculpting.md), [PRD-911](../done/character-dynamics/PRD-911-a-cape-on-a-skinned-character-trails-swings-and-stays-out-of-the-body.md)

## Context

[PRD-911](../done/character-dynamics/PRD-911-a-cape-on-a-skinned-character-trails-swings-and-stays-out-of-the-body.md) gave ThreeNative's `SoftBody3D` skinned XPBD cloth, tethers, body capsules, and inertia carry. However, ThreeNative has no 2D millimeter garment pattern drafter, constrained Delaunay sewing mesher, knife-pleated skirt solver, CLO3D/Marvelous Designer `.zmod`/`.zfab` importer, cloth self-collision (`fold-contact`), rotating-frame bend solver (`cloth-bending`), or multi-layer draped couture (`suntunic`, `sunveil`).

In `azakhary/humanoit` (`577032eaa`), this capability spans 31 files:
- **2D Patterns, Sewing & Pleating (`src/clothing/{pattern,pattern-mesh,pattern-fit,pattern-pleats,pleated-skirt,pleat-physics,seated-pleats,loose,loose-surface,draft,draft-render,draft-tools}.js`, `src/skirt/{fit,index}.js`, `scripts/skirt/*`):**
  - `pattern.js`: 2D mm quadratic-Bézier panels (`{x, y, cx?, cy?, pin?, elastic?}`), interior `pins`, grainlines, parametric seam pairs (`start/end/strength`).
  - `pattern-mesh.js` + `pattern-fit.js`: Ear-clipping + Delaunay edge-flipping + equilateral lattice interior fill; horizontal convex-hull body `sections` slicing + cylindrical front/back panel wrapping with auto-sizing & clearance.
  - `pattern-pleats.js` + `pleated-skirt.js` + `pleat-physics.js` + `seated-pleats.js` + `loose-surface.js`: 5-column-per-pleat knife-pleat mesher (8–32 folds, depth 3–45 mm, press, waist stitch-down, turned hem), dihedral crease-angle & stitch-tack springs, 151-pass seated-lap PBD (`constrainLap`), and 1-level 4× display subdivision preserving sharp crease normals & inter-layer collision clearance. Also `src/skirt/fit.js` pencil-of-planes guide (`35×80` convex half-space envelopes preventing ring inversion in squats).
- **CLO3D / Marvelous Designer Interop (`src/clothing/{wardrobe-zmod,wardrobe-zfab}.js`):** Binary `.zfab` fabric property importer (logarithmic curve mapping) and `.zmod` modular 2D block parser (`.blo` → quadratic Bézier fitting, grainlines, rubber-band elastics, P2P seams).
- **Real-Time Couture &Cloth Self-Collision (`src/clothing/{cloth-sheet,suspended-sheet,cloth-bending,fold-contact,support-field,surface-clearance,couture,couture-cut,shawl,shawl-solve,veil-fit,wrap-inertia,layer-light}.js`):**
  - `cloth-bending.js`: Rotating-frame patch bending resistance (handles large rotations cleanly); `fold-contact.js`: spatial-hash VT & EE cloth self-collision; `support-field.js`: one-sided body heightfield; `layer-light.js`: voxelized trilinear inter-layer ambient occlusion.
  - `couture.js` + `couture-cut.js` (`suntunic`: gathered bodice/shorts, 8-gore box-pleated peplum, suspended cascade flounce, gold piping, sunstone medallions) and `shawl.js` + `shawl-solve.js` + `veil-fit.js` + `wrap-inertia.js` (`sunveil`: 40-station Catmull-Rom rectangular/longWrap shawl with cylindrical sliding-layer skull/shoulder wrap + 3D voxel inertia field).

## Solution

Split cleanly between reusable `SoftBody3D` enhancements in `@threenative/core` and garment pattern/couture synthesis in `@threenative/metahuman/clothing` (`packages/metahuman/src/clothing/`):
1. **`SoftBody3D` Engine Enhancements (`packages/core/src/softbody*.ts`):** Add opt-in **rotating-frame bending** (`bendMode: "rotating-frame"`), **spatial-hash VT/EE self-collision** (`selfCollision: true`), and **dihedral pleat-crease springs** (`creaseAngles`) in TSL compute (and matching C++ engine compute pass in `runtime-native`), keeping core Wasm byte impact minimal (`<= 1 KB`, verified by `pnpm budgets` against the `4,544,512` B hard cap).
2. **2D Pattern Drafting, Knife Pleating & `.zmod`/`.zfab` (`packages/metahuman/src/clothing/patterns/`):** Port quadratic-Bézier pattern model, Delaunay sewing mesher, body convex-hull 2D→3D arrangement, 5-column knife-pleat mesher + 151-pass seated-lap PBD + 4× sharp-crease subdivision, pencil-of-planes skirt guide, and CLO3D `.zmod`/`.zfab` importers with full headless API + serializable pattern JSON.
3. **Draped Couture (`suntunic`, `sunveil`) & Inter-Layer AO (`packages/metahuman/src/clothing/couture/`):** Port `suntunic` and `sunveil` procedural garment generators (editable bake dimensions/slots per ThreeNative's procedural asset contract), cylindrical sliding-layer shawl solver, 3D voxel wrap inertia, and `layer-light` trilinear AO baker feeding template fabric materials ([PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md)). Keep visual SVG drafting UI isolated for the studio/calibrator contract in [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md).

## Non-Goals

- Tailored 3D jacket/sweater/cargo/shoe builders, hosiery tears, and 11 fabric TSL shaders ([PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md)).
- Offline/Companion NeDO cloth baking and tetrahedral breast/glute XPBD cages ([PRD-1016](PRD-1016-soft-tissue-xpbd-garment-indentation-and-cloth-baking.md)).
- Interactive DOM SVG 2D pattern canvas editor UI (`live-studio` / calibrator scope in [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `SoftBody3D` rotating-frame bend, VT/EE self-collision & pleats | Any ThreeNative game + `suntunic`/`sunveil`/pleated skirts | Extends `PRD-911` `SoftBody3D` GPU solver | AC-1 / Phase 1 |
| `@threenative/metahuman/clothing` pattern & `.zmod`/`.zfab` API | Dress/skirt procedural builders, `PRD-1015`, `PRD-1016`, `PRD-1020` MCP | Adds 2D-to-3D garment synthesis missing from ThreeNative | AC-2 / Phase 2–3 |
| Editable `suntunic` / `sunveil` couture + `layer-light` AO | Multi-layer character dressing on WebGPU & desktop native | New draped multi-layer couture capability | Phase 3 |

## Decisions

- **2026-12-18 (fflate runtime dependency, coordinator):** `.zfab` CLO archives are zip files, so `./clothing` imports `fflate` (already a dependency of `@threenative/ueformat`). It is the only runtime dependency of `@threenative/metahuman`. `consumer-package.spec.ts` now allowlists exactly `fflate` and proves the root and native entries never contain it.
- **2026-12-18 (`webEngineBytes` budget discipline):** Implement `SoftBody3D`'s rotating-frame bend, VT/EE self-collision, and pleat springs in TypeScript TSL (`packages/core/src/softbody-skinned.ts`, compiled dynamically by the shader IR rather than baking bloated static tables into the C++ Wasm binary) so `webEngineBytes` remains under `4,544,512` B.

## Execution Phases

#### Phase 1: `SoftBody3D` rotating-frame bend, VT/EE self-collision & dihedral pleat springs
**Status:** DONE
**Files:** `packages/core/src/softbody.ts`, `packages/core/src/softbody-skinned.ts`, `packages/core/__tests__/softbody-pleat-selfcollision.spec.ts`.
**Implementation:** Add rotating-frame patch bending, GPU/TSL spatial-hash vertex-triangle / edge-edge self-collision (`selfCollision`), and dihedral crease springs (`creaseAngles`) to `SoftBody3D`, honoring WebGPU and the owned C++ engine compute barrier contracts.
- [x] Dropped multi-fold cloth ribbon with `selfCollision: true` and `bendMode: "rotating-frame"` settles without self-passing triangles or rigid hinge drift across `120` fixed substeps. proof: `pnpm exec vitest run packages/core/__tests__/softbody-pleat-selfcollision.spec.ts` — 3/3 passed (U-fold ribbon with 4 crease springs: `selfCollision: true` leaves 0 self-passing triangle pairs across 120 fixed substeps while `selfCollision: false` produces 8; exact quarter-turn rotating-frame equivariance <1e-9; option validation and TSL graph construction)
- [x] `pnpm budgets` passes with `webEngineBytes <= 4,544,512` and `@situation`/`@override` entries added for `SoftBody3D` pleat & self-collision options. proof: `pnpm typecheck && pnpm budgets` — exit 0; 18 framework packages, budgets ok; `webEngineBytes` size step skipped because the Wasm engine is not built in this worktree (no native runtime source changed), `@situation`/`@override` added on `SoftBody3D`

#### Phase 2: 2D mm patterns, Delaunay mesher, knife pleats, seated-lap PBD & CLO `.zmod`/`.zfab`
**Status:** DONE
**Files:** `packages/metahuman/src/clothing/patterns/{pattern,mesh,fit,pleats,pleated-skirt,pleat-physics,seated-pleats,loose,loose-surface,skirt-fit,skirt,zmod,zfab,index}.ts`, `packages/metahuman/__tests__/clothing-patterns.spec.ts`.
**Implementation:** Port quadratic-Bézier mm patterns, constrained Delaunay interior mesher, convex-hull 2D→3D wrapping, 5-column knife pleats (8–32 folds) + 151-pass seated-lap PBD + 4× sharp-crease subdivision, pencil-of-planes skirt guide, and `.zmod`/`.zfab` binary parsers.
- [x] Drafting a 6-panel pleated skirt (`18` pleats) produces manifold Delaunay meshes, wraps cleanly without body clipping on MHR/synthetic bodies, preserves sharp pleat normals across seated-lap `constrainLap`, and matches `.zmod`/`.zfab` round-trip schemas. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-patterns.spec.ts` — 6/6 passed (six-panel Delaunay mesh, 6-panel 18-pleat knife skirt manifold + clearance + seated `constrainLap` + sharp crease copies, pencil-of-planes squat guide + skirt geometry, `.zfab`/`.zmod` round-trip and `appendBlock`/`applyZfab`)
- [x] Corrupted/malformed `.zmod` and `.zfab` buffers fail cleanly with typed `MetaHumanAssetError` codes. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-patterns.spec.ts` — 6/6 passed (`TN_MH_LENGTH` and `TN_MH_SCHEMA` asserted on truncated/garbage/wrong-entry buffers)

#### Phase 3: Draped couture (`suntunic`, `sunveil`), sliding shawl, layer AO & WebGPU/native playtest
**Status:** PARTIAL — TypeScript mechanism verified. Browser and desktop playtests are deferred to the coordinator’s visual wave.
**Files:** `packages/metahuman/src/clothing/couture/{couture,couture-cut,shawl,shawl-solve,veil-fit,wrap-inertia,support-field,surface-clearance,layer-light,index}.ts`, `packages/metahuman/__tests__/clothing-couture.spec.ts`, `examples/character-dynamics/playtests/couture-pleats.playtest.json`.
**Implementation:** Port `suntunic` and `sunveil` procedural generators (with full caller dimension/material slot overrides), cylindrical sliding-layer shawl solver, 3D voxel wrap inertia, `layer-light` trilinear AO baker, and verify both pleated skirt + draped shawl on WebGPU and desktop host.
- [x] Cylindrical sliding shawl stays taut over head/neck rotation (`±40°` yaw/pitch) with smooth wrap-inertia train follow and non-zero trilinear inter-layer AO darkening beneath the peplum/shawl. proof: `pnpm exec vitest run packages/metahuman/__tests__/clothing-couture.spec.ts` — 5/5 passed. A triangulated synthetic body sweeps both axes to ±40° over 97 poses with peak wrap-link strain below 20%, continuous train motion and measured follow lag. The AO test measures positive, continuous darkening from both a translated cloth layer and overlapping generated garments. Short and custom cuts, undersized fabric rejection, and the medallion scale and outward winding regressions are covered.
- [ ] Browser WebGPU and native desktop playtests run pleated skirt + `sunveil` shawl over a walking/turning character without self-clipping or body penetration. proof: `node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/couture-pleats.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/couture-pleats.playtest.json --target desktop`

  The checked-in scenario passes schema validation. The visual wave supplies the walking/turning scene and `GameState.couture` observations before running it on either backend.

## Acceptance criteria

- [x] AC-1 [local]: `SoftBody3D` self-collision/rotating-frame bend/pleat springs, 2D pattern Delaunay mesher, 5-column knife pleats + seated-lap PBD, and `.zmod`/`.zfab` parsers pass all unit tests and `pnpm budgets` (`webEngineBytes <= 4,544,512`). proof: `pnpm exec vitest run packages/core/__tests__/softbody-pleat-selfcollision.spec.ts packages/metahuman/__tests__/clothing-patterns.spec.ts packages/metahuman/__tests__/clothing-couture.spec.ts && pnpm budgets` — 2026-12-18 coordinator on desktop at the humanoit-epic head: the three specs pass 15/15; `pnpm budgets` exit 0 with `web engine size budget ok: 4319909/4544512 bytes` after `pnpm wasm:build`.
- [ ] AC-2 [local]: Pleated skirt and `sunveil` draped couture execute and render cleanly across both WebGPU and native desktop playtests. proof: `node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/couture-pleats.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/character-dynamics/playtests/couture-pleats.playtest.json --target desktop` — Evidence: pending.
  Browser and desktop verification are deferred to the coordinator’s visual wave.
