---
prd_contract: v1
---

# PRD-960 — Find every owned-engine Three.js API gap with one generated sweep, then close them by root cause

**Status:** DONE
**Owner:** João
**Depends on:** None. Related: `PRD-952` (renderer-side gaps: transmission, environment mapping), `PRD-957` (telemetry blind spot).

## Context

The owned engine is the default for web and desktop. A game reaches it through the Three.js facade in `packages/three-native` over the C ABI. Each parity hole so far was found by a user, then patched alone: `InstancedMesh.clone` (#857), Fog CSS colours (PRD-952), and on 2026-12-04 a prod `race` scene that failed with `TN_ABI_6: clone(): TN_NATIVE_UNSUPPORTED TN_NATIVE_CLONE_UNSUPPORTED: PerspectiveCamera`.

Two causes keep the holes coming:

1. `api/catalog.json` marks a member `supported` when the C++ side binds it, not when it works for every argument shape and receiver class. `Object3D.clone` is bound, so it reads supported, yet `cloneObject` (`packages/runtime-native/src/engine/animation/skinning/skeleton.cpp`) has no branch for cameras, `Points`, `Sprite`, `LOD` or `BatchedMesh`.
2. The 212 compatibility fixtures are written by hand. They test the shapes someone thought of. Games send every shape `@types/three` allows.

Telemetry (Cloudflare `tn_engine_events`, 30 days to 2026-12-04) ranks the same class of fault: 47 unsupported-API groups, 632 events. It also has a blind spot: no `prod` row after engine `0.3.24` (2026-11-27), and the camera clone above is not recorded. That blind spot belongs to PRD-957, not here.

## Solution

```mermaid
flowchart LR
  U["upstream three (pinned)"] --> S["sweep.ts: every class x method x argument shape"]
  E["bindWebEngine over the Wasm ABI (the game path)"] --> S
  S --> G["gaps grouped by root cause"]
  G --> B["sweep-baseline.json ratchet (ctest native_engine_wasm_api_sweep)"]
  G --> F["fix one shared function per group"]
  F --> B
```

- `packages/three-native/tests/compatibility/sweep.ts` lists methods from upstream's prototype chain and argument types from the catalog overloads along each class's `extends` chain. It expands each type into its shapes (`ColorRepresentation` into Color, hex, CSS string, named colour, `rgb()`; `Object3D` into 19 concrete subclasses; `Camera` into both cameras) and varies one parameter at a time. It runs each case on upstream three and on `bindWebEngine` over `tn-native-engine-abi-module`, under node.
- A gap is a case upstream answers and the engine does not: missing member, throw, or a different scalar answer. A class the engine refuses is one gap. A case upstream throws on is not a gap.
- `sweep-baseline.json` is a ratchet. `--check` fails on a gap it does not list and on a listed gap that now passes, so each fix deletes its lines.
- Fixes go into the shared function each group names: one C++ branch fixes every receiver that reaches it.

## Non-Goals

- Pixel parity. Render fixtures and `pnpm parity` keep that job.
- Renderer features that need shading work (`transmission`, environment mappings): PRD-952.
- Telemetry collection: PRD-957.
- Classes the catalog marks `unsupported` with a diagnostic (node materials the engine does not draw): they stay single `class` gaps in the baseline until a PRD ports them.

## Acceptance Criteria

- [x] AC-1 [local]: the sweep runs on the Wasm ABI module and exits `TN_SWEEP_OK` against the committed baseline — proof: `ctest -R native_engine_wasm_api_sweep` in the `wasm` build — 1/1 passed (2026-12-04).
- [x] AC-2 [local]: `group.add(new PerspectiveCamera()); group.clone()` and the same for `OrthographicCamera`, `Points`, `Sprite` and `LOD` succeed on the web engine — proof: the sweep baseline holds none of `*.clone(*)` for those classes, plus a C++ `abi_test` case — 0 such ids in the baseline; `object3d_clone_cameras_points_sprite_lod` red (`TN_NATIVE_CLONE_UNSUPPORTED: PerspectiveCamera`) then green (2026-12-04).
- [x] AC-3 [local]: the baseline holds no `missing` gap for `BufferGeometry.copy`, `applyQuaternion`, `lookAt`, `Material.setValues`, `Fog.clone`, `Plane.clone` or `Object3D.animations` — proof: `jq` count on `sweep-baseline.json` is 0 for those ids — 0 left in the 1 002-line baseline (2026-12-04).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| API parity sweep + ratchet | `native_engine_wasm_api_sweep` ctest, `tsx tests/compatibility/sweep.ts` | Replaces hand-picked telemetry PRDs as the gap source | AC-1 |
| `cloneObject` camera/points/sprite/LOD branches | `Object3D.clone` on any subtree | Closes the 2026-12-04 prod `race` scene failure | AC-2 |
| Missing core members | Geometry, material, fog, plane, Object3D facades | Closes `is not a function` failures | AC-3 |

## Execution Phases

#### Phase 1: The sweep and its ratchet
**Status:** DONE
**Files:** `packages/three-native/tests/compatibility/sweep.ts`, `packages/three-native/tests/compatibility/sweep-baseline.json`, `packages/three-native/__tests__/api-sweep.spec.ts`, `packages/runtime-native/cmake/NativeEngineCore.cmake`
- [x] Sweep runs every upstream class, method and typed argument shape on upstream three and the Wasm web engine — proof: `pnpm --filter @threenative/three-native exec tsx tests/compatibility/sweep.ts ../runtime-native/build/wasm/tn-native-engine-abi-module.js` — 13 327 cases, 9 387 compared, 1 146 gaps in 346 groups, 1 813 untyped methods counted (2026-12-04).
- [x] Baseline ratchet, registered as ctest `native_engine_wasm_api_sweep` — proof: `sweep.ts <module> --check tests/compatibility/sweep-baseline.json` exit 0, `TN_SWEEP_OK`, on a second run of the same module (deterministic).
- [x] Generator unit spec — proof: `pnpm exec vitest run packages/three-native/__tests__/api-sweep.spec.ts` 5/5 pass.

#### Phase 2: Close the groups that fail a scene load
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/animation/skinning/skeleton.cpp`, `packages/runtime-native/src/engine/abi/bindings_*.cpp`, `packages/three-native/api/native-registry.json`, `packages/three-native/api/catalog.json`, `packages/three-native/tests/compatibility/sweep-baseline.json`
- [x] `cloneObject` clones `PerspectiveCamera`, `OrthographicCamera`, `Points`, `Sprite` and `LOD` (three's `copy` semantics) — proof: red-green `abi_test` case, then the sweep `--check` lists those ids as fixed and the baseline drops them — `abi_test` 82/82 ctests pass; LOD follows three's `LOD.copy` (levels re-cloned, `recursive` ignored).
- [x] Bind the missing core members: `BufferGeometry.copy/applyQuaternion/lookAt`, `Material.setValues`, `Fog.clone`, `FogExp2.clone`, `Plane.clone`, `Vector3.random/randomDirection` — proof: sweep `--check` after the registry regeneration, baseline lines removed — 128 ids fixed, 0 new; `native_engine_registry_snapshot` 1/1; catalog-registry + coverage specs pass.
- [x] `Object3D.animations` reads `[]` and `geometry.parameters` reads an object, not a JSON string — proof: sweep `--check`, baseline lines removed — 22 + 14 ids fixed; `new BoxGeometry(2,3,4).parameters` reads `{width:2,height:3,depth:4,...}` on the web engine.
- [x] `Path.getLength()` and `Shape.getLength()` stop reading out of Wasm bounds — proof: sweep `--check`, baseline lines removed — 2 ids fixed; an empty path's `closePath()` is guarded too.

#### Phase 3: Widen the sweep and close the rest by group
**Status:** DONE
**Files:** `packages/three-native/tests/compatibility/sweep.ts`, `sweep-baseline.json`, the binding files each group names
- [x] Type the 1 813 untyped methods (catalog overloads or shapes) so the sweep calls them — proof: sweep summary `untypedMethods` below 300 — 241 (2026-12-04): types follow upstream's prototype chain, rest parameters spread, renderer-internal `setup*`/`build` hooks and `*Builder` classes are not game API. 16 337 cases, 10 429 compared.
- [x] Close the remaining `missing` and `throws` groups ranked by count, or record each kept one under Decisions with its reason — proof: sweep `--check`, baseline size per group — `TN_SWEEP_OK` at 815 gaps on 16 348 cases (2026-12-04); every kept group is under Decisions and carried by PRD-961.
  Done so far: 13 math and curve classes bound (`Line3`, `Triangle`, `Spherical`, `Cylindrical`, `EllipseCurve`, `ArcCurve`, `LineCurve`, `LineCurve3`, `QuadraticBezierCurve`, `CubicBezierCurve`, `CubicBezierCurve3`, `SplineCurve`, `CurvePath`), 61 ids fixed, 0 new; `getUtoTmapping` and `SplineCurve.getPoint` no longer read out of range. Lane D (2026-12-04): `Int8/16/32`, `Uint8Clamped` and `Float16BufferAttribute`, `LineLoop`, `Tetrahedron/Polyhedron/WireframeGeometry`, writable `BufferAttribute.count/itemSize/normalized/version`, `BufferAttribute.copy`, render-target event listeners: 51 ids fixed; the 13 ids added all belong to classes that were not constructible before (inherited sibling gaps). agy lane (Gemini 4 Neon High, 2026-12-04) on the sweep's blind spots (deep results, identity, events, statics): `Object3D.copy(src, recursive)` now copies subclass state and clones children as three does; `Scene.copy` clones `background` Color and `fog`; `Sprite.center` is a stable `Vector2`; `userData`/`animations` survive `clone`, `copy` and `SkeletonUtils.clone`; `MathUtils.generateUUID/normalize/denormalize/setQuaternionFromProperEuler`, `Vector3.setFromSpherical/Cylindrical`, `Triangle`/`Object3D`/`Texture`/`AnimationClip` statics. Each has a red-green smoke check. Before lane D: 919 gaps / 196 groups — 654 field reads (464 material, 139 texture/render target: see Decisions), 105 throws, 82 missing, 78 classes. Cheapest next: `Int8/16/32`, `Uint8Clamped`, `Float16` buffer attributes, `LineLoop`, `Tetrahedron/Polyhedron/WireframeGeometry`, `BufferAttribute` field writes (`count`, `itemSize`, `normalized`, `version`), typed-attribute `copy`, render-target event listeners.

## Decisions

- 2026-12-04 (owner: "1", "also check 2", "maybe paralelize, just sort this out"): use the generated sweep as the gap source and rank fixes by telemetry where it has data.
- 2026-12-04 (lead): `Material.setValues` throws `TN_NATIVE_MATERIAL_PARAMETER` on a key the engine does not bind, where three only warns. It matches the facade constructor, which already refuses unknown keys (`TN_BROWSER_PARAMETER_UNSUPPORTED`). Revisit with the telemetry `alphaMap` group in Phase 3.

- 2026-12-04 (lead): the 464 material and 139 texture/render-target fields that read `undefined` (`wireframe`, `alphaMap`, stencil, `clippingPlanes`, `lightMap`, `displacementMap`, `premultiplyAlpha`, ...) are renderer features, not ABI shape holes. They stay in the baseline as known gaps; implementing them is renderer work for its own PRD, as PRD-952 does for transmission. Node and GLSL materials the engine does not draw stay single `class` gaps.
- 2026-12-04 (lane C): `Line3`, `Triangle` and the 2D curves copy the vectors passed to their constructor, as `Ray` and `Plane` already do; three keeps the caller's object. Editing the member (`line.start.set(...)`) works on both; editing the original argument afterwards does not reach the engine object.

- 2026-12-04 (lane D): `Int8/16/32Array` attributes keep signed storage (the glTF loader already makes I8/I16 stores, so they take the same draw path). A `count` write past the array throws instead of reading outside it; an `itemSize` write regroups the same elements, so `count` follows (three keeps `count`). `LineLoop` draws as an open strip, as three's WebGPU backend does.

- 2026-12-04 (agy lane, kept): `object.children` is a versioned snapshot, not one live array, and `material.color = new Color()` copies the value into the engine's fixed member instead of replacing the object. Both protect the bridge budget. `Camera.clone(false)` and `DirectionalLight.copy(src, false)` keep uniform `recursive` handling where three 0.187 drops the argument.

- 2026-12-04 (lane E): `pivot` reads `null` until set, `AnimationClip` gains `clone/optimize/resetDuration/trim/validate`, writable `duration` and `userData`, `Fog.name`, writable texture and material `version`, `Object3D.intersectsFrustum`, `BatchedMesh.clone`: 66 ids fixed.
- 2026-12-04 (lead): the ratchet reports a baseline id whose case no longer runs as `TN_SWEEP_UNRUN`, not as fixed. It caught 13 `intersectsFrustum` ids that had vanished when the catalog typed the argument as `Frustum`; a `Frustum` shape now runs them, and 13 of 14 pass.
- 2026-12-04 (lead): gaps kept on purpose, each refused by name: `setIndirect` (one indirect record per geometry), a fractional `setComponent` index, texture extents and `format`/`type` fixed by the data, the fixed size of layered render targets, `AnimationClip.blendMode` outside the two three enums. The rest moves to PRD-961: renderer fields (590), unconstructed classes (69), the BatchedMesh merged-geometry model, `computeTangents`, `Raycaster.params`, `AnimationMixer.time`, `Extrude/Shape/TubeGeometry.parameters`.

## Evidence (2026-12-04, local)

- Sweep before/after Phase 2: 1 146 gaps / 346 groups to 1 002 / 252; 144 fixed, 0 new.
- Phase 3 (lane C + wider sweep): 1 002 to 919 gaps on 16 337 cases; abi_test 82/82, registry snapshot 1/1, three-native 661 + engine-catalog-plugin 12 specs, typecheck, Wasm smoke, V8 player import probe `PASS native imports, identity, picking, clone, TSL and audio`.
- Lane D: 919 to 881 gaps; abi ctests 84/84 (incl. `native_engine_abi_c11` and the new `native_engine_abi_attribute_fields_copy`), registry snapshot 1/1, 675 specs, typecheck, Wasm smoke, V8 player import probe.
- Regression caught by the native fixture run: Phase 2's object-valued `geometry.parameters` turned 15 `geometry-*` fixtures red (`TN_PROTOCOL_REPLY_INVALID: obs N json is missing`); the fixture driver now writes a record observed as `json` as its JSON text. `run-native.ts`: 93 pass / 0 fail / 112 blocked, equal to the pre-PRD baseline.
- After merging lane D and agy (regression gate): sweep `TN_SWEEP_OK` (881 gaps, 0 new), abi ctests 84/84, registry snapshot 1/1, native fixtures 93 pass / 0 fail / 112 blocked, 675 specs, typecheck, `biome check` exit 0, Wasm smoke `TN_BROWSER_BACKEND_OK`, V8 player import probe PASS. Game level on the owned Wasm engine (`pnpm wasm:build`, then `scripts/verify-one-template.ts`): `racing` and `kart` scaffolded playtests pass; frame budget shows the Wasm engine counters.
- Lane E and the ratchet fix: 881 to 815 gaps, 16 348 cases, `TN_SWEEP_OK`; `racing` and `kart` template playtests pass on the rebuilt Wasm engine; abi ctests 84/84, registry snapshot 1/1, native fixtures 93 / 0 / 112, 676 specs, typecheck, biome exit 0, Wasm smoke, V8 player import probe PASS.
- Not run: Android. The clone and binding fixes live in the shared C++ bindings both use, but no desktop or device run proves it.
