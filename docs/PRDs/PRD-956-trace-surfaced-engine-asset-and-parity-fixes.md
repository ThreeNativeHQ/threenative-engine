---
prd_contract: v1
---

# PRD-956 — Fix trace-surfaced asset cook, watcher, API parity, and live readback gaps

**Status:** IN PROGRESS
**Priority:** P1 — resolves AC-1 through AC-6: unaddressed engine failures from Dec 1–2 hosted Studio, local loop, and Cloudflare `tn_engine_events` traces (`TN_ASSETS_MODEL_HELD_RENUMBERED` breaking real GLB cooks, concurrent watcher/cook `ENOENT` races, remaining `PRD-952` color/`scene.environment` parity gaps, live-device `TN_WASM_READ_TARGET` / `TN_AUTO_EXPOSURE` errors on `0.3.30+`, plus `PCFSoftShadowMap` template warnings and KTX2 fallback guards)
**Complexity:** 6 (MEDIUM) — ~10 implementation files (2), async watcher/GPU readback concurrency (+2), TS/C++ native & Wasm build boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Related: `PRD-952` (AC-2 `InstancedMesh.clone` is in flight via PR #857/#858; AC-4/AC-5 `transmission`/refused-mesh handling is in flight via PR #852/#854/#855 and `fix/draw-glass-approx`; this PRD covers the unowned AC-1 and AC-3 remainder alongside newly surfaced asset and readback faults).

## Context

Inspection of live Cloudflare `tn_engine_events` telemetry (through Dec 2), raw session traces from 8 active hosted Studio games (Dec 2), and 53 local/loop traces (Dec 1–3 UTC) against `origin/develop` identified five unaddressed engine issues not covered by recent releases (`PRD-951`, `PRD-953`, `PRD-954`, PR #852–#855) or active Herdr lanes:

1. **Skinned/clustered GLB cook crash (`TN_ASSETS_MODEL_HELD_RENUMBERED`):** Hosted game `e96bf8e0` (*WHITEOUT: FREERIDE*, Dec 2) failed asset cooking 6 times on `ski/skier.glb`, blocking unrelated assets in the same burst (`scenery/CREDITS.md`). `holdDeformingMeshes()` (`packages/assets/src/passes/quantize-static.ts:106-141`) detaches held meshes from their `Node`s but leaves their primitives on the `Mesh` inside `document.getRoot().listMeshes()`. `@gltf-transform/functions`'s `quantize()` still visits those primitives and runs `compactPrimitive(prim)` whenever `getPrimitiveVertexCount(prim, "render") < getPrimitiveVertexCount(prim, "upload") / 2` (common when multiple primitives share a vertex buffer), replacing the index accessor and tripping `primitive.getIndices() !== indices` (`quantize-static.ts:152-155`).
2. **Asset watcher & cook burst `ENOENT` races (`TN_ASSETS_WATCH_FAILED` / `TN_ASSETS_INPUT_UNREADABLE`):** Hosted games `fa93fa49` (*Build Cairn Climb #2*) and `e96bf8e0` (*WHITEOUT: FREERIDE*) plus 6 local runs including `0.3.31` (`2026-12-03T00-25-33`) logged `TN_ASSETS_WATCH_FAILED: ENOENT: no such file or directory, scandir '.../assets/acquisitions/.stage-...'` and `TN_ASSETS_INPUT_UNREADABLE: could not read '...': ENOENT`. `fs.watch(..., { recursive: true })` (`packages/assets/src/watch.ts:207-220`) errors when transient `.stage-*` directories vanish while inotify attaches, and `scanDirectory` (`packages/assets/src/compile-layout.ts:293-298`) / `readInput` (`packages/assets/src/compile-receipt.ts:330-338`) fail the entire cook burst on `ENOENT` instead of tolerating vanished paths and reconciling cleanly (unlike `walkOutputFiles` at `compile-receipt.ts:604-607`).
3. **Remaining `PRD-952` owned-engine Three.js API parity gaps (unowned AC-1 & AC-3):**
   - `Fog` / `FogExp2` (`packages/runtime-native/src/engine/abi/bindings_scene.cpp:2013-2022`) still throw `fog color needs Color or hex` on CSS strings, and light/material `colorArg` / `colorSetter` (`packages/runtime-native/src/engine/abi/bindings_material.cpp:47-55`, `:84-90`) still reject CSS strings and hex numbers instead of reusing `setColor` (`packages/runtime-native/src/engine/abi/bindings_math.cpp:900-914`).
   - `Renderer::beginEnvironment` (`packages/runtime-native/src/engine/renderer/renderer_material.cpp:911-913`) still throws `TN_NATIVE_ENVIRONMENT_UNSUPPORTED: requires EquirectangularReflectionMapping` whenever `equirect.mapping != 303`, rejecting `UVMapping` (300), `EquirectangularRefractionMapping` (304), and `CubeUVReflectionMapping` (306).
4. **Live-device `TN_AUTO_EXPOSURE` readback failures (`TN_WASM_READ_TARGET: the read failed`):** The sole error category emitted on `0.3.30` and `0.3.31` in the last 24h of Cloudflare `tn_engine_events` (5 events on `starter`, plus local run `2026-12-01T01-05-54`). `browser-renderer.ts:1287-1292` omits the `TN_WASM_DEVICE_LOST` suffix only when `module._tnw_web_poll() !== FAILED`, meaning `readRenderTarget` / `readRgba16` failed asynchronously on a live device while `web_host.cpp:715-720` collapses every non-`Ok` `GpuStatus` into `status = -1` with no reason.
5. **Template `PCFSoftShadowMap` deprecation spam & KTX2 loader fallback:** `THREE.WebGPURenderer: PCFSoftShadowMap has been removed. Using PCFShadowMap instead.` appeared 80× across 5 Dec 1–2 runs because starter templates (`open-world`, `turn-based-tactics`, `survival-crafting`, `platform-fighter`, etc.) still set `PCFSoftShadowMap`. In `2026-12-01T23-51-00`, `create-threenative`'s Asset Library logged `TN_ASSETS_STREAM_FAILED ... setKTX2Loader must be called before loading KTX2 textures` when WebGL context creation failed and `shared` resolved `undefined` (`packages/core/src/assets.ts:1596-1600`).

## Solution

```mermaid
flowchart LR
  P1["Phase 1: Asset cook & watcher resilience"] --> O1["No HELD_RENUMBERED or ENOENT cook aborts"]
  P2["Phase 2: ColorRepresentation & scene.environment parity"] --> O2["Closes remaining PRD-952 AC-1 & AC-3 gaps"]
  P3["Phase 3: Live readback diagnostics, PCFShadowMap & KTX2 guard"] --> O3["Clean 0.3.3x exposure readback & zero deprecation spam"]
```

- **Phase 1 (Asset cook & watcher resilience):**
  - In `packages/assets/src/passes/quantize-static.ts` and its caller in `packages/assets/src/passes/model.ts:1060-1069`, prevent `quantize()` from visiting held deforming/clustered primitives at all (exclude held meshes from the root enumeration during `quantize({ ..., cleanup: false })`, restore the enumeration in `finally`, then run `prune` and `dedup` with all meshes visible so no held accessor/material is pruned and `compactPrimitive()` never runs on held geometry).
  - In `packages/assets/src/watch.ts`, `packages/assets/src/compile-layout.ts`, and `packages/assets/src/compile-receipt.ts` / `packages/assets/src/compile.ts`, ignore transient `ENOENT` watcher errors on dot-prefixed staging directories (still scheduling a debounced reconcile), tolerate vanishing subdirectories in `scanDirectory` / `walkSources`, and retry/reconcile once in `watchAssets` when a source file vanishes mid-burst (`ENOENT`) instead of failing the burst permanently.
- **Phase 2 (Remaining `PRD-952` owned-engine parity — AC-1 & AC-3):**
  - Share `Color` ref, hex number, and `Color::setStyle()` parsing from `packages/runtime-native/src/engine/abi/bindings_math.cpp:900-914` across `Fog`/`FogExp2` (`bindings_scene.cpp:2013-2022`) and light/material `colorArg`/`colorSetter` (`bindings_material.cpp:47-55`, `:84-90`).
  - Extend `Renderer::beginEnvironment` (`packages/runtime-native/src/engine/renderer/renderer_material.cpp:911-913`) to accept `UVMapping` (300), `EquirectangularRefractionMapping` (304), and `CubeUVReflectionMapping` (306) alongside `EquirectangularReflectionMapping` (303), failing closed only on genuinely unusable non-2D/invalid inputs.
- **Phase 3 (Live-device readback diagnostics & template/KTX2 cleanup):**
  - Preserve and surface the real `GpuStatus` / `WGPUMapAsyncStatus` failure detail from `gpu_resources.cpp` (`readBuffer` / `readInto`) through `web_host.cpp:699-727` (`TargetRead`) to `browser-renderer.ts:1285-1295`, and handle benign transient live-device readback cancellation (e.g. target resize or teardown during `exposure-readback.ts`) without emitting opaque `TN_AUTO_EXPOSURE` errors on a healthy renderer.
  - Switch remaining starter kit templates from removed `PCFSoftShadowMap` to `PCFShadowMap` (`packages/create-threenative/templates/*/src/render/lighting.ts` and `packages/create-threenative/__tests__/looks.spec.ts`), and fail/fallback cleanly in `packages/core/src/assets.ts:1596-1600` when a KTX2-bearing coarse GLB is parsed without an initialized KTX2 loader (`shared === undefined`) rather than throwing `setKTX2Loader must be called`.

## Non-Goals

- Implementing `InstancedMesh.clone()` or `QuadraticBezierCurve3` (already open in PR #857 and PR #858).
- Implementing `MeshPhysicalMaterial` transmission / refused-mesh rendering or `compileAsync` isolation (already in flight via PR #852/#854/#855 and `fix/draw-glass-approx`).
- Changing Cloudflare telemetry ingestion or Studio-side preview/checkpoint logic.

## Acceptance Criteria

- [x] AC-1 [local]: `compileAssets` model pass cooks a skinned/deforming GLB whose primitives share a vertex buffer (`render < upload / 2`) without throwing `TN_ASSETS_MODEL_HELD_RENUMBERED`, keeping held vertex positions and indices exact while still quantizing static meshes — proof: `pnpm exec vitest run packages/assets/__tests__/compile.spec.ts packages/assets/__tests__/model-pass.spec.ts` — Evidence: the compiler fixture reproduced `TN_ASSETS_MODEL_HELD_RENUMBERED` before the fix. The fixed cook preserves held positions and indices and quantizes the static mesh, including at requested sub-8-bit depth.
- [x] AC-2 [local]: `watchAssets` and `compileAssets` tolerate transient `.stage-*` directory creation/deletion and mid-scan vanishing files without emitting `TN_ASSETS_WATCH_FAILED` or aborting the cook of surviving assets — proof: `pnpm exec vitest run packages/assets/__tests__/watch.spec.ts packages/assets/__tests__/compile.spec.ts` — Evidence: watcher and cook regressions cover startup and live staging ENOENT, vanished files, and nested directory scans with surviving siblings.
- [ ] AC-3 [local]: `new Fog("#1a2b3c")`, `new FogExp2("skyblue")`, light constructors with CSS strings, and material/light `.color` assignments with `Color`, hex numbers, or CSS strings match stock Three.js linear RGB output on Wasm and native desktop — proof: `pnpm native:build && pnpm parity` (`color-parity` conformance case) — Evidence: pending.
- [ ] AC-4 [local]: `scene.environment` accepts `EquirectangularReflectionMapping` (303), `EquirectangularRefractionMapping` (304), 2D `UVMapping` (300) sky textures, and `CubeUVReflectionMapping` (306) textures without throwing `TN_NATIVE_ENVIRONMENT_UNSUPPORTED` — proof: `pnpm parity` (`scene-environment-mapping` conformance case) — Evidence: pending.
- [ ] AC-5 [local]: `tnw_web_read_target` / `browser-renderer.ts` reports the specific `GpuStatus`/map reason when a live-device readback fails, and `WorldEnvironment` auto-exposure on `starter` produces zero `TN_AUTO_EXPOSURE` `TN_WASM_READ_TARGET` errors across normal startup and canvas resizes — proof: `pnpm --filter @threenative/three-native test && pnpm --filter @threenative/core test -- exposure` plus `node packages/runtime-native/tests/web-host-refusal.test.mjs` — Evidence: pending.
- [x] AC-6 [local]: Starter templates emit zero `PCFSoftShadowMap has been removed` warnings on Three 0.187, and `assets.model()` handles a KTX2-textured coarse GLB when `shared` KTX2 support is `undefined` without throwing `setKTX2Loader must be called` — proof: `pnpm exec vitest run packages/create-threenative/__tests__/looks.spec.ts packages/core/__tests__/assets.spec.ts packages/core/__tests__/model-lod-loader.spec.ts` — Evidence: 23 template look and 112 asset/streamed-model tests passed. All 37 kits checked and 33 pins refreshed. Two headed Three.js r187 starter runs per arm on NVIDIA Turing changed the removed-shadow warning from one per run to zero. The visual judge rated both startup and both resized pairs NEUTRAL. The 3D spawn was visible in the resized pairs.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Held-mesh quantization isolation | `packages/assets/src/passes/model.ts:1060-1069` → `quantizeStaticGeometry` (`quantize-static.ts:82-160`) | Keeps held meshes out of `quantize()` root enumeration so `compactPrimitive()` cannot rewrite their indices | AC-1 |
| Concurrent staging `ENOENT` resilience | `watchAssets` (`watch.ts:207-220`) → `compileAssetsInternal` (`compile-layout.ts:293-341`, `compile-receipt.ts:330-338`) | Reconciles vanished staging dirs/files instead of aborting the burst | AC-2 |
| `ColorRepresentation` ABI helper | `Fog`/`FogExp2` (`bindings_scene.cpp:2013-2022`), lights/materials (`bindings_material.cpp:47-55, 84-90`) | Shares `setColor` (`bindings_math.cpp:900-914`) instead of rejecting strings/hex | AC-3 |
| `scene.environment` mapping support | `Renderer::beginEnvironment` (`renderer_material.cpp:911-913`) | Accepts mappings 300/303/304/306 instead of hard-failing on `!= 303` | AC-4 |
| Live-device target readback diagnostics & auto-exposure guard | `exposure-readback.ts:76-95` → `browser-renderer.ts:1285-1330` → `web_host.cpp:708-727` → `gpu_resources.cpp:351-380` | Propagates real `GpuStatus`/map error and avoids spurious live-device exposure errors on resize/teardown | AC-5 |
| Template shadow map & KTX2 coarse fallback | `packages/create-threenative/templates/*/src/render/lighting.ts` & `packages/core/src/assets.ts:1596-1600` | Replaces removed `PCFSoftShadowMap` with `PCFShadowMap`; guards missing KTX2 loader before `GLTFLoader` parse | AC-6 |

## Execution Phases

#### Phase 1: Asset compiler & watcher resilience (`quantize-static` and `ENOENT` staging races)
**Status:** COMPLETE
**Files:** `packages/assets/src/passes/quantize-static.ts`, `packages/assets/src/passes/model.ts`, `packages/assets/src/watch.ts`, `packages/assets/src/compile-layout.ts`, `packages/assets/src/compile-receipt.ts`, `packages/assets/src/compile.ts`, `packages/assets/__tests__/`
**Implementation:** Filter held meshes out of root enumeration across `quantize({ ..., cleanup: false })`. Upstream quantize rejects meshes with no primitives. Restore enumeration before `prune` and `dedup`, and isolate writable index accessors shared with static meshes. Ignore transient `.stage-*` `ENOENT` watcher errors, make `scanDirectory`/`walkSources` tolerate vanished directories, and reconcile `ENOENT` source reads during watch bursts without dropping unaffected assets.
- [x] Skinned multi-primitive GLB cooks without `TN_ASSETS_MODEL_HELD_RENUMBERED` and concurrent `.stage-*` deletions do not abort watch/cook bursts — proof: `pnpm --filter @threenative/assets test` — package build and strict publint passed. Vitest passed all 8 focused regressions in `compile.spec.ts`, `watch.spec.ts` and `model-pass.spec.ts`. Asset typecheck passed. Covers AC-1 and AC-2.

#### Phase 2: Remaining `PRD-952` owned-engine Three.js API parity (AC-1 ColorRepresentation & AC-3 `scene.environment`)
**Status:** IN PROGRESS
**Files:** `packages/runtime-native/src/engine/abi/bindings_math.cpp`, `packages/runtime-native/src/engine/abi/bindings_scene.cpp`, `packages/runtime-native/src/engine/abi/bindings_material.cpp`, `packages/runtime-native/src/engine/renderer/renderer_material.cpp`, `packages/runtime-native/conformance/`
**Implementation:** Extract and reuse `Color`/`hex`/`Color::setStyle()` parsing across `Fog`/`FogExp2` and light/material `colorArg`/`colorSetter`. Broaden `Renderer::beginEnvironment` to support `UVMapping` (300), `EquirectangularRefractionMapping` (304), and `CubeUVReflectionMapping` (306) alongside `EquirectangularReflectionMapping` (303). Update `PRD-952` AC-1/AC-3 references when landing.
- [ ] ColorRepresentation parity (`Fog`/`FogExp2`, light/material colors) and `scene.environment` mappings (300/303/304/306) pass conformance on Wasm and native desktop — proof: `pnpm native:build && pnpm parity` — covers AC-3, AC-4.

#### Phase 3: Live-device `TN_WASM_READ_TARGET` / `TN_AUTO_EXPOSURE` diagnostics and template/KTX2 cleanup
**Status:** IN PROGRESS
**Files:** `packages/runtime-native/src/engine/renderer/gpu_resources.cpp`, `packages/runtime-native/src/engine/wasm/web_host.cpp`, `packages/three-native/src/browser-renderer.ts`, `packages/core/src/look/exposure-readback.ts`, `packages/core/src/assets.ts`, `packages/create-threenative/templates/*/src/render/lighting.ts`, `packages/create-threenative/__tests__/looks.spec.ts`
**Implementation:** Carry failure reason from `gpu_resources.cpp` through `web_host.cpp` (`TargetRead`) to `browser-renderer.ts` and handle benign resize/invalidation readback cancellations in `exposure-readback.ts` cleanly. Replace `PCFSoftShadowMap` with `PCFShadowMap` across starter templates and guard KTX2-textured coarse GLB loads when `shared === undefined`.
- [ ] Live-device readback diagnostics, clean `starter` auto-exposure, `PCFShadowMap` templates, and KTX2 fallback guard all pass — proof: `pnpm --filter @threenative/three-native test && pnpm --filter @threenative/core test && pnpm --filter create-threenative test -- looks && node packages/runtime-native/tests/web-host-refusal.test.mjs` — covers AC-5, AC-6.
