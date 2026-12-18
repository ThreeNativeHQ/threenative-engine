---
prd_contract: v1
---

# PRD-1019 — Portrait Studio Lighting, UV/Material Bake, `.uasset` & Export Bundles

**Status:** PARTIAL — Studio lighting, material baking and non-visual export round-trips are verified. Studio playtests and viewport capture remain open.
**Priority:** P2 — Delivers portrait studio lighting/PCSS/gobo, adaptive 120 Hz quality/framing optics, GPU UV/material baking, uncooked UE `.uasset` `MaterialInstanceConstant` parsing, and full GLB/OBJ/CSV/ZIP character export bundles.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), analytic PCSS/key-disk/key-flag + GPU UV dilation baker + uncooked UE 5.9 `.uasset` parser + multi-target archive exporter (+2), integrates cleanly with ThreeNative Unreal post-chain (`PRD-636`/`PRD-756`) without creating a second renderer (+2). Risk override: Charter §2 forbids a second renderer; portrait quality passes compose strictly onto ThreeNative's existing Unreal 5.8.3 post pipeline.
**Owner:** unassigned
**Depends on:** [PRD-1008](PRD-1008-procedural-dentition-occlusion-and-lip-relief.md), [PRD-1010](PRD-1010-dermal-skin-shading-and-separable-sss.md), [PRD-1011](PRD-1011-portrait-eyes-motion-brows-lashes-and-makeup.md), [PRD-1013](PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md), [PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md), [PRD-1017](../done/PRD-1017-unified-rigging-pbik-motion-streaming-and-speech-to-face.md)

## Context

Turning a customized character into a shippable game asset or studio portrait requires calibrated portrait optics/lighting, GPU UV texture baking, Unreal `MaterialInstanceConstant` import, and comprehensive portable export bundles.

In `azakhary/humanoit` (`577032eaa`), this pipeline covers 36 files across `src/studio/*` (30 files), `src/platform/{linear-png,table,project-file}.js`, and `src/app/{export,storage,measurement-report}.js`:
- **Portrait Lighting, Analytical Gobos & Floor Shadows (`rig-light,close-light,key-disk,key-flag,softbox,floor`):** 4 directional lights (`key` 2048² + `fill`/`edge`/`back`), `HemisphereLight`, 2 hidden-when-zero `PointLight`s, 5 studio moods (`nocturne`, `daylight`, `sand`, `graphite`, `softbox`); close finite-distance `SpotLight` with `CLOSE_KEY_DISK` single-pass `6×6` analytic disk PCSS (feeding `diskVisibility` into `shadowScatterGLSL`); analytical 5-control `STUDIO_KEY_FLAG` gobo (avoiding a 16th fragment sampler unit!); directional 14+32-tap Vogel-disk `softbox` PCSS; 5-pass `768²`/`1536²` `MaxEquation` height-decay floor contact shadow with 25-tap Gaussian blur + adaptive shoe sweep.
- **Optics, Framing & Adaptive 120 Hz Budget (`optics,stage,view,preview,quality,quality-pipeline,quality-glsl,frame-budget,preview-stats`):** Super-35 `24.89 mm` filmback (`18.001738°` horizontal FOV ≈ `78.6 mm`), 11 anatomical camera crops (`full`..`feet`), turntable, 3 Unreal-style quality profiles (`Epic`/`High`/`Medium`), 120 Hz `8.33 ms` timer-query controller (`1.0`/`0.86`/`0.72`/`0.625` resolution ladder, `5`-sample jittered temporal accumulation, 11-tap glare, bokeh DoF, 10-tap SSGI, filmic shoulder).
- **Material Layout, Uncooked UE `.uasset` Reader & GPU UV Baker (`material-slots,material-layout,slot-surface,overrides,material-instance,fabric,figure,base-layer,bake`):** 13 MetaHuman LOD material slots + up to `8K` overrides in `DataArrayTexture`s; pure-JS read-only parser for uncooked UE 5.9 `MaterialInstanceConstant` `.uasset` (`0x9e2a83c1`, extracting `Parent`, scalar/vector/texture params); welded-vs-UV-split lazy geometry (`figure.js`); GPU UV baker (`bakeOutfit` rendering BaseColor, Roughness/Metalness, tangent Normal, AO/Cavity/Mask + BFS dilation + zero-canvas `linear-png.js` encoder).
- **Exporters & Safe File Codecs (`material-export,rig-export,export,storage,measurement-report,project-file,table`):**
  - Exports: posed GLB (`512`–`4096` baked atlas), neutral 1,185-joint & 52-joint Mixamo animation GLB (+ optional standalone `three/influences.js`), OBJ, Alembic `.abc`, `measurements.csv`, UDIM `1001`/`1002` PNG ZIP, voice `<name>-voice.zip`, transparent PNG viewport capture, and `.humanoit` ZIP v3 archive (`<= 256 MB`, 200× inflation guard, SHA-256 stores, `safe()` prototype-pollution sanitizer, `acorn` static-literal `.js` table evaluator).

**Charter §2 & §5b alignment:** Studio lighting (`rig-light`, `close-light`, `softbox`, `key-disk`, `key-flag`, `floor`) decides how screenshots look, so it MUST ship as editable generated TSL/Three.js source in `packages/create-threenative/templates/*/src/render/character/studio-lighting.ts`! Quality post-effects MUST compose into ThreeNative's existing Unreal 5.8.3 post-chain ([PRD-636](../Unreal/look/PRD-636-the-finishing-post-chain-matches-unreal-defaults.md), [PRD-756](../Unreal/performance/PRD-756-the-temporal-resolve-feeds-one-shared-post-chain.md)) — NEVER a second custom renderer.

## Solution

Organize studio mechanisms, exporters, and `.uasset` parsing in `@threenative/metahuman/studio` & `@threenative/ueformat`, while putting portrait lighting/shadows in editable `templates/*/src/render/character/studio-lighting.ts`:
1. **Generated Portrait Lighting, PCSS, Analytical Gobo & Floor Shadows (`templates/*/src/render/character/studio-lighting.ts`):** Author editable Three.js/TSL portrait studio rig supporting the 5 moods, finite-distance `SpotLight` `CLOSE_KEY_DISK` 6×6 analytic disk shadow, analytical `STUDIO_KEY_FLAG` gobo, 14+32-tap Vogel-disk `softbox` PCSS, Super-35 `24.89 mm` camera crops, and 5-pass `MaxEquation` floor contact shadows — compatible with WebGPU and the owned C++ engine while preserving Unreal 5.8.3 tone curve/auto-exposure defaults unless explicitly overridden. Compose optional portrait DoF/jitter/glare cleanly onto ThreeNative's existing post-chain (`PRD-636`/`PRD-756`).
2. **Material Slots, Uncooked `.uasset` Parser & GPU UV Baker (`packages/metahuman/src/studio/`, `packages/ueformat/src/`):** Port the 13-slot MetaHuman material layout, pure-TS read-only UE 5.9 `MaterialInstanceConstant` `.uasset` parser (into `@threenative/ueformat` so all UE imports benefit), `figure` welded/UV-split switcher, `bakeOutfit` GPU UV baker with BFS dilation, `linear-png` zero-canvas encoder, and `acorn` static-literal pack reader (`table.ts`).
3. **Full Export Suite & Safe `.humanoit` ZIP Interchange (`packages/metahuman/src/studio/export/`):** Implement deterministic posed GLB, neutral 1,185-joint & 52-joint Mixamo GLB, OBJ, Alembic `.abc`, `measurements.csv`, UDIM `1001`/`1002` PNG ZIP, `<name>-voice.zip`, transparent PNG capture, and `.humanoit` v3 ZIP interchange (enforcing `256 MB` / `200×` inflation / `safe()` prototype-pollution checks and Epic copyright/attribution notices when Epic data is active).

## Non-Goals

- Creating a second standalone post-processing renderer separate from `PRD-636`/`PRD-756`.
- Interactive UI toolbar/settings/NixieFX panels (handled in [PRD-1020](PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md)).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `templates/*/src/render/character/studio-lighting.ts` | Portrait character templates, conform photometry (`PRD-1018`), capture tools (`PRD-1020`) | Adds Super-35 portrait lighting, analytic gobo & floor contact shadows | AC-1 / Phase 1 |
| `MaterialInstanceConstant` `.uasset` parser (`@threenative/ueformat`) + GPU UV baker | `PRD-1004` BYO imports, `bakeOutfit()`, UDIM 1001/1002 exports | Complements `.uemodel` skeletal parser in `@threenative/ueformat` | Phase 2 / AC-1 |
| `@threenative/metahuman/studio` export bundle suite & `.humanoit` ZIP | `PRD-1020` MCP `character_export` / `project_save` & game build exports | Unified GLB/OBJ/ABC/CSV/UDIM/Voice/ZIP character exporters | AC-2 / Phase 3 |

## Decisions

- **2026-12-18 (Unreal post-chain composition):** Reuse ThreeNative's `PRD-636` / `PRD-756` temporal resolve, bloom, and filmic tone-mapping stack for studio quality presets instead of shipping Humanoit's standalone `quality-pipeline.js` GLSL screen quad.
- **2026-12-18 (`MaterialInstanceConstant` placement):** Place the read-only `.uasset` material parser in `@threenative/ueformat` ([README](../../../packages/ueformat/README.md)) and re-export from `@threenative/metahuman/studio` so static/skeletal UE imports share one parser.

## Execution Phases

#### Phase 1: Generated portrait studio lighting, PCSS/gobo, Super-35 crops & floor contact shadows
**Status:** COMPLETE — editable lighting, optics and shared post-chain options verified.
**Files:** `packages/create-threenative/templates/starter/src/render/character/studio-lighting.ts`, `packages/metahuman/src/studio/{optics,view,quality-bridge}.ts`, `packages/metahuman/__tests__/studio-lighting.spec.ts`.
**Implementation:** Author editable `studio-lighting.ts` implementing 5 studio moods, close finite `SpotLight` `CLOSE_KEY_DISK` 6×6 analytic disk PCSS, analytical `STUDIO_KEY_FLAG` gobo, directional 14+32-tap Vogel-disk softbox, 5-pass floor contact shadows, Super-35 `24.89 mm` 11-crop framing, and Unreal post-chain presets.
- [x] Studio lighting & analytical `STUDIO_KEY_FLAG` compile under WebGPU WGSL without adding fragment samplers to skin/cloth shaders, and Super-35 crops frame all 11 anatomical regions deterministically. proof: `pnpm exec vitest run packages/metahuman/__tests__/studio-lighting.spec.ts && pnpm budgets` — 4 tests passed, budgets exit 0. The tests verify initialized shadow cameras and Chromium WebGPU validates both shadow filters and the gobo shader.
- [x] `check-core-boundary` passes on `studio-lighting.ts` and Unreal 5.8.3 look defaults remain overridable and reported. proof: `pnpm typecheck && pnpm budgets` — both exit 0. `pnpm exec vitest run packages/core/__tests__/world-environment-defaults.spec.ts` passed 29 tests.

#### Phase 2: 13-slot material layout, UE `.uasset` `MaterialInstanceConstant` parser & GPU UV baker
**Status:** COMPLETE — material parsing and UV baking verified on synthetic inputs.
**Files:** `packages/ueformat/src/material-instance.ts`, `packages/metahuman/src/studio/{material-slots,material-layout,slot-surface,overrides,figure,bake,linear-png,table}.ts`, `packages/metahuman/__tests__/studio-bake-uasset.spec.ts`.
**Implementation:** Port the 13 MetaHuman LOD material slots, pure-TS read-only UE 5.9 `MaterialInstanceConstant` parser (`0x9e2a83c1`, `<= 32 MB`), lazy welded/UV-split switcher, `bakeOutfit` GPU UV baker + BFS seam dilation, zero-canvas `linear-png` encoder, and `acorn` static-literal pack evaluator.
- [x] Synthetic uncooked UE 5.9 `MaterialInstanceConstant` `.uasset` extracts `Parent` + scalar/vector/texture parameters accurately and rejects crafted `> 32 MB` or malformed headers; `acorn` `table.ts` rejects any executable/call-expression script input. proof: `pnpm exec vitest run packages/metahuman/__tests__/studio-bake-uasset.spec.ts` — 6 tests passed, including Chromium WebGPU atlas readback, floor contact shading and repeated lit frames with both studio keys.
- [x] `bakeOutfit` + BFS dilation + `linear-png` produces non-bleeding BaseColor, Roughness/Metalness, and tangent-space Normal PNGs invariant to browser gamma shifts. proof: `pnpm exec vitest run packages/metahuman/__tests__/studio-bake-uasset.spec.ts` — 6 tests passed, including Chromium WebGPU atlas readback, floor contact shading and repeated lit frames with both studio keys.

#### Phase 3: Full GLB/OBJ/ABC/CSV/UDIM/Voice exporters, `.humanoit` ZIP v3 & playtest
**Status:** PARTIAL — Archive guards and headless export round-trips verified. Browser and native studio playtests remain open.
**Files:** `packages/metahuman/src/studio/export/`, `examples/metahuman-studio/playtests/studio-export.playtest.json`.
**Implementation:** Implement full posed/animation/game GLB, OBJ, Alembic, CSV measurement, UDIM 1001/1002 ZIP, voice ZIP, transparent PNG capture, and `.humanoit` v3 ZIP archive serialization (`256 MB` / `200×` zip-bomb guard, `safe()` sanitizer), then verify studio rendering & exports on WebGPU and desktop host.
- [x] `.humanoit` v3 ZIP parser blocks prototype pollution (`__proto__`), zip bombs (`> 200×`), and oversized entries. Posed, animation and game GLBs reload through `ctx.assets.model`. OBJ, Alembic, CSV, UDIM PNG ZIP and Voice ZIP round-trip through the asset fetch path. proof: `pnpm exec vitest run packages/metahuman/__tests__/studio-exports.spec.ts` — 9 tests passed.
- [ ] Browser WebGPU and native desktop playtests capture lit portrait studio + floor contact shadow frames within `120 Hz` adaptive budget rules. proof: `node packages/playtest/dist/runner/cli.js examples/metahuman-studio/playtests/studio-export.playtest.json --browser-recipe webgpu && node packages/playtest/dist/runner/cli.js examples/metahuman-studio/playtests/studio-export.playtest.json --target desktop`

The browser and desktop studio playtests and transparent viewport capture are deferred to the visual wave.

## Acceptance criteria

- [x] AC-1 [local]: Editable `studio-lighting.ts` (analytical gobo, key-disk/softbox PCSS, 5-pass floor shadow, Super-35 framing), UE `.uasset` `MaterialInstanceConstant` parser, GPU UV baker with BFS dilation, and `linear-png` pass all unit and `pnpm budgets` gates. proof: `pnpm exec vitest run packages/metahuman/__tests__/studio-lighting.spec.ts packages/metahuman/__tests__/studio-bake-uasset.spec.ts && pnpm budgets` — 10 tests passed, budgets exit 0.
- [ ] AC-2 [local]: Posed/animation/game GLB, OBJ, ABC, CSV, UDIM PNG ZIP, Voice ZIP, and zip-bomb-guarded `.humanoit` ZIP exports round-trip cleanly, and WebGPU + desktop native studio playtests pass. proof: `pnpm exec vitest run packages/metahuman/__tests__/studio-exports.spec.ts && node packages/playtest/dist/runner/cli.js examples/metahuman-studio/playtests/studio-export.playtest.json --target desktop` — Export spec passed 9 tests. Browser WebGPU and native desktop playtests remain open.
