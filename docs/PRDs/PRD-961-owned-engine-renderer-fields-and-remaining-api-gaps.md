---
prd_contract: v1
---

# PRD-961 — Close the owned-engine API gaps PRD-960 left in its baseline

**Status:** PARTIAL — Phase 1 landed (2026-12-16)
**Priority:** P2 — 815 known gaps stay in `sweep-baseline.json`. A game that writes a material field such as `wireframe`, `alphaMap` or a stencil value on the default engine gets no error and no effect.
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
- [x] A write to a material or texture field the renderer ignores warns once per field per process with `TN_NATIVE_FIELD_UNSUPPORTED` naming the field (decision below). proof: `pnpm exec vitest run packages/three-native/__tests__/unsupported-fields.spec.ts` — 6 passed (material, texture and render-target smoke cases, once-only, value kept, engine-bound field untouched, table equals the baseline); `tsx tests/compatibility/sweep.ts <abi module> --check tests/compatibility/sweep-baseline.json` — `TN_SWEEP_OK` (808 gaps, 569 fields in `api/unsupported-fields.json`); real engine over the Wasm ABI warned for `MeshBasicMaterial.wireframe`, `DataTexture.premultiplyAlpha`, `CubeRenderTarget.samples` and stayed silent on construction.

#### Phase 2: Port the fields games use
**Status:** NOT STARTED
- [ ] Rank the material and texture fields by template and telemetry use, then port the top ones in the renderer — proof: sweep `--check` removes their ids, with a visual judge per look change.

#### Phase 3: The small members
**Status:** NOT STARTED
- [ ] `computeTangents`, `Raycaster.params`, `AnimationMixer.time`, `Extrude/Shape/TubeGeometry.parameters` — proof: sweep `--check` removes their ids.

## Decisions

- 2026-12-16, coordinator (owner may override): a write to an unported renderer field **warns once per field per process** with `TN_NATIVE_FIELD_UNSUPPORTED` naming the field and keeps the value readable. It does not throw: a throw would crash shipped games that also run on upstream three. The warned fields are `packages/three-native/api/unsupported-fields.json`, written by `sweep.ts --write-baseline` from the baseline and checked by `--check` (`TN_SWEEP_FIELD_TABLE_STALE`).
- 2026-12-16: the committed baseline was already stale on develop head `364f1410a7`: seven ids passed (`Mesh.count`, `QuadMesh.count`, `SkinnedMesh.count`, `BatchedMesh.count`, `Skeleton.boneInverses`, `MeshBasicMaterial.aoMapIntensity`, `MeshBasicNodeMaterial.aoMapIntensity`, all reads), so `--check` exited 1 before this change. They left the baseline (815 -> 808).

## Blocked on

- Owner: BatchedMesh model (merged geometry as in three, or the current per-geometry batches).
