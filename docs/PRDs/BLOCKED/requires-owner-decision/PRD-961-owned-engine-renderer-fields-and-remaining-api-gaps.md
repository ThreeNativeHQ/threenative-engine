---
prd_contract: v1
---

# PRD-961 — Close the owned-engine API gaps PRD-960 left in its baseline

**Status:** BLOCKED (Phases 1, 2 and 3 done; only the owner decisions under Blocked on remain, 2026-12-20)
**Priority:** P2 (777 known gaps stay in `sweep-baseline.json`). A game that writes a material field such as `wireframe`, `alphaMap` or a stencil value on the default engine gets no error and no effect.
**Owner:** João
**Depends on:** `PRD-960` (the sweep and its ratchet). Related: `PRD-952` (transmission, environment mapping).

## Context

PRD-960 built a generated sweep that compares every upstream three call with the owned engine. It took the count from 1 146 to 815 while the sweep grew to 16 348 cases. The 815 gaps that remain are listed by id in `packages/three-native/tests/compatibility/sweep-baseline.json`. Each fix removes its ids, and the ratchet (`ctest -R native_engine_wasm_api_sweep`) fails when an id that should leave the baseline stays in it.

Gap groups on 2026-12-04, from `tsx tests/compatibility/sweep.ts <module> --out <file>`:

| Group | Gaps | What it needs |
| --- | --- | --- |
| Material fields that read `undefined` (`wireframe`, `alphaMap`, `lightMap`, `displacementMap`, stencil, `clippingPlanes`, `dithering`, ...) | about 450 | renderer support per feature, or a named refusal on write |
| Texture and render-target fields (`premultiplyAlpha`, `unpackAlignment`, `channel`, `mipmaps`, `matrix`, ...) and `updateMatrix`/`clearUpdateRanges` | about 140 | upload-path support, or a named refusal on write |
| Classes the engine does not construct (node and GLSL materials, `ShaderMaterial`, `MeshToon/Matcap/Normal/Depth/DistanceMaterial`, `LightProbe`, `RectAreaLight`, `AnimationObjectGroup`, `InterleavedBuffer`, `ShapePath`, `SphericalHarmonics3`, `Matrix2`, WebGL/WebXR classes) | 69 | port, or keep the named refusal |
| `BatchedMesh` merged-geometry members (`geometry`, `boundingBox`, `count`, `computeBounding*`, `optimize`, `intersectsFrustum`) | about 25 | a design decision: the engine draws per-geometry instanced batches, not one merged geometry |
| Small members: `computeTangents`, `Raycaster.params`, `AnimationMixer.time` write, `parameters` on `Extrude/Shape/TubeGeometry` | about 25 | bindings |

## Execution Phases

#### Phase 1: Writes that do nothing fail by name
**Status:** DONE (2026-12-16)
- [x] A write to a material or texture field the renderer ignores warns once per field per process with `TN_NATIVE_FIELD_UNSUPPORTED` naming the field (decision below), on the Wasm engine and on the V8 player. proof: `pnpm exec vitest run packages/three-native/__tests__/unsupported-fields.spec.ts` — 9 passed (material, texture and render-target smoke cases, once-only, value kept, silent for undefined and upstream's default, engine-bound field untouched, table built from the baseline); `tsx tests/compatibility/sweep.ts <abi module> --check tests/compatibility/sweep-baseline.json` — `TN_SWEEP_OK` (785 gaps, 504 warned fields in `src/unsupported-field-table.ts`, `TN_SWEEP_FIELD_TABLE_STALE` guards drift); conformance row `renderer-compat-surface` passes on upstream three (silent), owned Wasm and owned V8 desktop, and fails red on desktop without the player wiring (`got []`).

#### Phase 2: Port the fields games use
**Status:** DONE for the kit-visible slice (2026-12-16)
- [x] Rank the ignored fields by kit, telemetry and conformance-matrix use, and name the ones worth porting. proof: the 164-row matrix at develop head `364f1410a7` on RTX 2080 (adapter `turing`), one upstream-three reference for both owned lanes. Upstream web: 158 pass / 4 fail / 2 blocked. Owned Wasm web: 118 / 44 / 2. Owned V8 desktop: 100 / 58 / 6. PRD-964's earlier counts were 117/45/2 and 98/60/6. Failures split into reference (the upstream lane fails the row too: 4 on web, 2 on desktop) and engine; no owned-lane failure is an unreadable or blank capture of an upstream-passing row (nothing was rerun). **Only two failing rows trace to a sweep id**: `17-shadow-map` (`MeshStandardMaterial` `alphaMap`) and `53-morph-target-animation` (`MeshBasicMaterial` `wireframe`), on web and desktop, each a constructor option refused by name (`TN_BROWSER_PARAMETER_UNSUPPORTED`). The other 42 web and 56 desktop failures are other features: velocity (`TN_NATIVE_UNSUPPORTED_VELOCITY`, 12 web rows), unbound addon and TSL exports (`TN_NATIVE_ENGINE_UNBOUND`), compute, compressed formats, `RenderPipeline.outputNode`, and 21 rows that fail on desktop only, mostly host stubs (`window`, `localStorage`, `Worker`). Writes to a swept field outside the matrix, from `rg` over `packages/create-threenative/templates`, `packages/core/src` and `packages/terrain/src`: no template writes a field the owned engine ignores except the starter temporal replay (`outputNode`, behind the velocity refusal). Core writes `lightMap` (model lightmap manifests, no template ships one) and `depthFunc` (the upstream-three virtual shadow far quad; the owned engine runs its own clipmap and never reaches it). `unpackAlignment`, written by the rain template and core, is ignored by three/webgpu too, so it left the warned table. Telemetry, 30 days: 6 `TN_BROWSER_PARAMETER_UNSUPPORTED` events, one game, one `MeshPhysicalMaterial` option.

#### Phase 3: The small members
**Status:** DONE (2026-12-20)
- [x] `computeTangents` on every geometry class, shared by Wasm and V8. proof: `pnpm exec vitest run packages/three-native/__tests__/compute-tangents.spec.ts` — 4 passed (tangents equal upstream three's on a box, plane and sphere to 5 decimals; a non-indexed geometry is refused as three does); sweep `--check` `TN_SWEEP_OK` after its 23 ids left the baseline; row `renderer-compat-surface` passes on upstream, owned Wasm and owned V8 and fails red on desktop without the wiring (`box.computeTangents is not a function`).
- [x] `Raycaster.params`, `AnimationMixer.time` write, `Extrude/Shape/TubeGeometry.parameters` (and `TubeGeometry` frames). proof: `Points::raycast` honours `pointsThreshold` with `distanceToRay`, `Line::raycast` honours `lineThreshold` (plus `LineLoop` closing segment), and `defineObjectSurface` binds `Raycaster.params` live to `__lineThreshold`/`__pointsThreshold` on Wasm and V8; `AnimationMixer.time` setter writes the C++ clock directly (matching upstream three `AnimationMixer.js`, where `time` is a plain writable clock distinct from `setTime()`); `ShapeGeometry`, `ExtrudeGeometry` and `TubeGeometry` keep constructor inputs and Frenet frames in C++ and expose them via ABI members (copied on `copy()`/`clone()`). `pnpm exec vitest run packages/three-native/__tests__/phase3-small-members.spec.ts` 4 passed; full `packages/three-native/__tests__/` 68/68 files (712 passed, 3 skipped); `ctest` desktop 6/6 (`native_engine_registry_snapshot`, `native_engine_animation_mixer`, `native_engine_raycaster`, `native_engine_lod`, reference checks) and Wasm 3/3 (`native_engine_wasm_browser_backend`, `native_engine_wasm_api_sweep` `TN_SWEEP_OK` with all 8 ids removed 785 -> 777, `native_engine_wasm_browser_gc`); conformance row `renderer-compat-surface` passes on upstream web, owned Wasm web and owned V8 desktop.

## Decisions

- 2026-12-16, coordinator (owner may override): a write to an unported renderer field **warns once per field per process** with `TN_NATIVE_FIELD_UNSUPPORTED` naming the field and keeps the value readable. It does not throw: a throw would crash shipped games that also run on upstream three. The warned fields are `packages/three-native/api/unsupported-fields.json`, written by `sweep.ts --write-baseline` from the baseline and checked by `--check` (`TN_SWEEP_FIELD_TABLE_STALE`).
- 2026-12-16: the committed baseline was already stale on develop head `364f1410a7`: seven ids passed (`Mesh.count`, `QuadMesh.count`, `SkinnedMesh.count`, `BatchedMesh.count`, `Skeleton.boneInverses`, `MeshBasicMaterial.aoMapIntensity`, `MeshBasicNodeMaterial.aoMapIntensity`, all reads), so `--check` exited 1 before this change. They left the baseline (815 -> 808).

- 2026-12-16, coordinator: the "port the top fields" box is deleted as moot (R4). The matrix, the templates and 30 days of telemetry name no kit-visible field gap, so porting `alphaMap` or `wireframe` would serve two conformance rows and no kit. A port also changes the shared C++ renderer and then needs a visual judge and native proof for each field. Both stay under Blocked on.
- 2026-12-16, coordinator: Phase 3 ships `computeTangents` only (pure JS over the shared attribute views, no engine change). The other members need engine-side behaviour (see the open box) and no template or telemetry names them, so they are the next PRD's, not this kit-visible slice.

## Blocked on

- Owner: port `alphaMap` (unblocks `17-shadow-map`) and `wireframe` (unblocks `53-morph-target-animation`) in the shared C++ renderer although no template uses them. Needs a visual judge per field and a native desktop playtest.

- Owner: BatchedMesh model (merged geometry as in three, or the current per-geometry batches).
