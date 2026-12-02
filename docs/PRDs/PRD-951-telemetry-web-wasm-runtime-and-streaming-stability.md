---
prd_contract: v1
---

# PRD-951 — Fix top web/Wasm runtime, streamed instanced-LOD, and startup handoff faults

**Status:** IN PROGRESS
**Priority:** P1 — resolves AC-1 through AC-5: the #1 telemetry error (`TN_ASSETS_STREAM_FAILED`, 260 est / 102 sessions in 24h on `0.3.29`; 1,025 est / 786 sessions in 7d across 15+ games), launch-leak `TN_WASM_RENDERER_SINGLE`, WebGL2 null-context fallback crashes, WebGPU texture/surface device errors, and 10 s startup handoff stalls
**Complexity:** 6 (MEDIUM) — 7 implementation files (2), async streaming & GPU lifecycle state (+2), TS/C++ Wasm build boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Source audit: `docs/verification/engine-crash-telemetry-cloudflare-2026-12-01.md`. Related: `PRD-952`, `PRD-953`.

## Context

Inspection of `docs/verification/engine-crash-telemetry-cloudflare-2026-12-01.md`, live Cloudflare `tn_engine_events` SQL logs (`0.3.29`), and the underlying engine source reveals five concrete runtime and startup faults driving the highest-volume web/Wasm failures:

1. **Streamed instanced AutoLOD upgrade always fails (`TN_ASSETS_STREAM_FAILED`):** The #1 highest-volume event in all telemetry — 260 estimated events across 102 sessions in 24h on `0.3.29`, and 1,025 estimated events across 786 sessions in 7d across 15+ games (including `little-fish.glb`: full 8 vs coarse 2, `nautical-winch.glb`: 24 vs 12, `brass-lantern.glb`: 14 vs 6, `mini-sub.glb`: 51 vs 27, `night-coupe.glb`: 78 vs 72). Root cause is a two-part mismatch between coarse-to-full streaming and instanced LOD attachment:
   - `compactModel` (`packages/assets/src/passes/compact.ts`) converts repeated/symmetric geometry into `EXT_mesh_gpu_instancing` nodes (`InstancedMesh`), while `coarseDocument` (`packages/assets/src/lod/coarse.ts`) writes `.coarse.<digest>.glb` with `TN_discrete_lod` stripped.
   - When `packages/core/src/assets.ts:1712` parses the coarse GLB, `TN_discrete_lod` is absent so `discreteLod.attach()` does not run, and `meshesOf(value)` (`packages/core/src/assets.ts:865`, `:1721`) counts 1 `InstancedMesh` per instanced node.
   - When `packages/core/src/assets.ts:1736` parses the full GLB, `discreteLod.attach(root, ..., attachInstancedLod)` (`packages/core/src/assets.ts:1685` -> `packages/core/src/model-lod.ts:1224` -> `packages/core/src/instanced-batch-lod.ts:72`) runs synchronously inside the parse path, replacing `mesh.geometry` with an empty 0-triangle `carrier` (`packages/core/src/instanced-batch-lod.ts:139-149`) and calling `ensureChildren()` (`packages/core/src/instanced-batch-lod.ts:181-204`, `:305`), which appends `groups.length * levels.length` synthetic `:cell<P>:lod<L>` child `InstancedMesh`es to the mesh.
   - `meshesOf(full)` (`packages/core/src/assets.ts:1750-1757`) then traverses those synthetic children, throws `the full model has N mesh(es), the coarse M`, logs `TN_ASSETS_STREAM_FAILED`, and leaves every affected model permanently stuck on its coarse LOD. Even ignoring synthetic children, `fullMesh.geometry` is already the empty 0-triangle carrier, so `upgradeStreamedGeometry()` would overwrite coarse geometry with 0 triangles. Unmerged prior art in commit `013b251db` (`origin/fix/coarse-model-mesh-count`) skips partition children and reads `baseGeometryOf`, but `origin/develop` does not yet carry that fix and active scene clones of coarse `InstancedMesh`es must also receive and render the upgraded geometry and instanced LOD cleanly.

2. **Failed `#launch()` leaks the Wasm single-renderer slot (`TN_WASM_RENDERER_SINGLE`):** 23 estimated events across 23 sessions in 8 games in 24h on `0.3.29`. `packages/core/src/game-startup.ts:160-192` registers `renderer.dispose()` in `game.cleanup`, but `packages/core/src/game.ts:711-714` catches `#launch()` failures by calling `this.#ui.disconnect()` without calling `this.#teardown()`. As a result, `claimed` in `packages/three-native/src/browser-renderer.ts:455` stays `true`, and any retry or HMR reload immediately fails with `TN_WASM_RENDERER_SINGLE`.

3. **WebGL2 fallback null-context crash & stale canvas reuse (`TN_START_FAILED` / `TN_NO_RENDERER`):** 29 estimated events across 9 games in 24h on `0.3.29`. When WebGPU is unavailable (`packages/create-threenative/src/web-engine.ts:476-485`), `packages/core/src/renderer.ts:2165` falls back to `new WebGPURenderer({ canvas, forceWebGL: true }).init()`, whose `WebGLBackend.init()` calls `canvas.getContext("webgl2")` without a null check and throws `TypeError: Cannot read properties of null (reading 'getExtension')`. Worse, when an earlier WebGPU attempt already bound a `"webgpu"` context to `canvas`, `packages/core/src/renderer.ts:2237` reuses that same `canvas` for `WebGLRenderer`, where `getContext("webgl2")` returns `null` per the HTML Canvas spec, and `packages/core/src/renderer.ts:2257` overwrites the real `webEngineFallback` cause.

4. **Unvalidated WebGPU texture creation & surface status (`TN_WASM_DEVICE_ERROR` -> `TN_WASM_RENDERER_LOST`):** 10+ sessions in 24h on `0.3.29`, cascading into `TN_AUTO_EXPOSURE`, `TN_STARTUP_IMAGE_TIMEOUT`, and `TN_STARTUP_HANDOFF_BOUNDED`. `packages/runtime-native/src/engine/renderer/renderer_material.cpp:263-333`, `:501-539` creates textures and views without validating positive dimensions, `maxTextureDimension2D`, compressed block alignment / non-empty mipmap payloads, or render-attachment format support. `packages/runtime-native/src/engine/wasm/web_host.cpp:427-431` checks only `frame.texture == nullptr` and ignores `frame.status` (`Outdated`, `Lost`, `Timeout`, `OutOfMemory`) before calling `wgpuTextureCreateView`. Any resulting validation error hits `uncapturedErrorCallbackInfo` (`packages/runtime-native/src/engine/wasm/web_host.cpp:279-281`) and permanently transitions the renderer to `Failed`.

5. **Startup presentation-hold & `firstPresentedSerial` deadlocks (`TN_STARTUP_IMAGE_TIMEOUT`: 104 est in 24h; `TN_STARTUP_HANDOFF_BOUNDED` with `retiredFrames: 0`: 42 est across 10 games; `TN_STARTUP_LATE`: 39 est across 7 games):** `packages/runtime-native/src/engine/wasm/web_host.cpp:394-402`, `:515` never resets `firstPresentedSerial` on presentation-hold transitions, and when the renderer enters `Failed` or environment/material preparation fails (`submission` stays `0`), the startup cover stalls for 3 s (`TN_STARTUP_IMAGE_TIMEOUT`) and another 10 s (`TN_STARTUP_HANDOFF_BOUNDED` with `retiredFrames: 0`) instead of failing or handing off promptly with the real root cause.

## Solution

```mermaid
flowchart LR
  P1["Phase 1: Pair authored meshes + attach instanced LOD to coarse & clones"] --> R1["Eliminates TN_ASSETS_STREAM_FAILED"]
  P2["Phase 2: Call teardown on failed launch + fresh fallback canvas"] --> R2["Eliminates TN_WASM_RENDERER_SINGLE and WebGL null-context crash"]
  P3["Phase 3: Validate WebGPU textures and surface status + release lost cover"] --> R3["Eliminates Invalid Texture CreateView and 10 s startup stalls"]
```

- **Phase 1 (Streamed instanced-LOD upgrade):** Skip synthetic instanced-LOD partition children (or defer `attachInstancedLod`) while parsing and matching the streamed full GLB in `packages/core/src/assets.ts:1685-1757`, upgrade coarse `InstancedMesh` geometry from `baseGeometryOf` and propagate upgraded geometry + instanced LOD state to both the coarse template mesh and any active scene clones already instantiated from it, and dispose temporary full containers cleanly with zero `TN_ASSETS_STREAM_FAILED`.
- **Phase 2 (Renderer lifecycle & WebGL2 fallback isolation):** Drain `this.#teardown()` inside `#launch()` failure handling (`packages/core/src/game.ts:711-714`) so `renderer.dispose()` always clears `claimed` (`packages/three-native/src/browser-renderer.ts:455`). Before invoking WebGL2 fallback in `packages/core/src/renderer.ts:2165-2258`, replace any `"webgpu"`-bound canvas with a fresh canvas and pre-check `getContext("webgl2")`, failing closed with a typed `TN_NO_RENDERER` that preserves the original `webEngineFallback` reason instead of crashing inside `WebGLBackend.init()`.
- **Phase 3 (WebGPU texture/surface validation & startup handoff):** Guard `wgpuDeviceCreateTexture` and `wgpuTextureCreateView` in `packages/runtime-native/src/engine/renderer/renderer_material.cpp:263-333`, `:501-539` (dimensions > 0, `maxTextureDimension2D`, compressed block alignment and non-empty mip data, renderable format check) and handle non-`Success` `WGPUSurfaceGetCurrentTextureStatus` (`Outdated`, `Lost`, `Timeout`, `OutOfMemory`) in `packages/runtime-native/src/engine/wasm/web_host.cpp:427-431` by reconfiguring or skipping frame view creation instead of triggering `[Invalid Texture].CreateView`. Reset `firstPresentedSerial` cleanly on hold transitions (`packages/runtime-native/src/engine/wasm/web_host.cpp:394-402`, `:515`) and abort the startup cover immediately when the renderer enters `Failed`/lost or preparation fails.

## Non-Goals

- Changing asset pipeline compaction or LOD thresholds (`@threenative/assets` bake parameters).
- Adding new Three.js API bindings or material features in `packages/runtime-native` (`PRD-952`).
- Changing Cloudflare telemetry transport, launch denominators, or native crash breadcrumbs (`PRD-953`).

## Acceptance Criteria

- [ ] AC-1 [local]: A compacted GLB with `EXT_mesh_gpu_instancing` and `TN_discrete_lod` (`.coarse.<digest>.glb` and full `.glb`) loads, streams, and upgrades every coarse `InstancedMesh` and active scene clone to full instanced LOD with zero `TN_ASSETS_STREAM_FAILED` errors and non-zero rendered triangles — proof: `pnpm --filter @threenative/core test` plus browser playtest scenario exercising a streamed instanced-LOD GLB — Evidence: focused Vitest red reproduced the full/coarse mesh mismatch (3 vs 1). Green: model-lod-loader, model-lod-clone and model-lod-runtime, 47 passed. Browser proof pending.
- [x] AC-2 [local]: A failed `game.start()` tears down the renderer and clears the Wasm renderer slot claim so a subsequent `game.start()` or HMR reload succeeds without `TN_WASM_RENDERER_SINGLE` — proof: `pnpm --filter @threenative/core test` (launch-failure retry spec) — Vitest RED: renderer slot remained claimed after scene construction failed. GREEN: the slot is released, and the same game starts again. `game-stop-order.spec.ts`.
- [x] AC-3 [local]: WebGPU-unavailable or WebGPU-bound-canvas fallback succeeds on a fresh WebGL2 canvas or reports a typed `TN_NO_RENDERER` preserving the original `webEngineFallback` reason, never throwing `Cannot read properties of null (reading 'getExtension')` — proof: `pnpm --filter @threenative/core test` (WebGL2 fallback & canvas-isolation spec) — Vitest RED: WebGL2 reused the WebGPU-bound canvas and replaced the launch diagnostic with a null-context error. GREEN: fresh canvas and typed failure preserve the original cause. `renderer.spec.ts` and `renderer-texture-preparation.spec.ts`.
- [ ] AC-4 [local]: Invalid texture descriptors and `Outdated`/`Lost`/`Timeout`/`OutOfMemory` surface frames are rejected or reconfigured before `wgpuTextureCreateView`, producing zero `[Invalid Texture].CreateView` `TN_WASM_DEVICE_ERROR` faults — proof: `pnpm native:build && pnpm parity` plus C++/Wasm invalid-texture and surface-status conformance tests — Evidence: pending.
- [ ] AC-5 [local]: A lost or failed Wasm renderer aborts the startup presentation hold promptly with `firstPresentedSerial` reset cleanly on hold transitions, eliminating 3 s / 10 s `TN_STARTUP_IMAGE_TIMEOUT` and `TN_STARTUP_HANDOFF_BOUNDED` (`retiredFrames: 0`) stalls — proof: `pnpm --filter @threenative/core test` plus browser playtest verifying immediate handoff/failure release on a lost renderer — Evidence: pending.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Streamed instanced-LOD upgrade | `loadAsset` -> `packages/core/src/assets.ts:1712-1757` -> `model-lod.ts` -> `instanced-batch-lod.ts` | Pairs authored meshes, upgrades coarse & active clones with instanced LOD | AC-1 |
| Launch failure renderer cleanup | `Game.start` -> `packages/core/src/game.ts:711-714` -> `game-startup.ts:160-192` -> `browser-renderer.ts:455` | Drains `#teardown()` on `#launch()` rejection | AC-2 |
| WebGL2 fallback canvas isolation | `packages/core/src/renderer.ts:2165-2258` & `packages/create-threenative/src/web-engine.ts:476-485` | Swaps WebGPU-touched canvas, prechecks `webgl2`, keeps fallback cause | AC-3 |
| WebGPU texture/surface & handoff guard | `renderer_material.cpp:263-333, 501-539` & `web_host.cpp:394-431, 515` -> `renderer.ts` | Pre-validates descriptors/surface status & releases cover on lost renderer | AC-4 / AC-5 |

## Execution Phases

#### Phase 1: Fix streamed model upgrade on instanced AutoLOD models
**Status:** IN PROGRESS
**Files:** `packages/core/src/assets.ts`, `packages/core/src/model-lod.ts`, `packages/core/src/instanced-batch-lod.ts`, `packages/core/__tests__/`
**Implementation:** Building on prior art `013b251db`, exclude synthetic `:cell:lod` partition children (or defer `attachInstancedLod`) before `meshesOf(full)` compares full vs coarse mesh counts, read `baseGeometryOf` instead of the empty carrier, upgrade coarse `InstancedMesh`es and active scene clones with full geometry plus instanced LOD state, and dispose temporary full containers cleanly.
- [ ] Skip synthetic `:cell:lod` partitions (or defer `attachInstancedLod`) during streamed full-GLB parse, upgrade coarse `InstancedMesh`es and active scene clones with full `baseGeometryOf` plus instanced LOD state, clean up temporary full containers, and verify runtime WebGPU rendering with zero `TN_ASSETS_STREAM_FAILED` — proof: `pnpm --filter @threenative/core test` and `pnpm test:playtest` on `--browser-recipe webgpu` — covers AC-1.

#### Phase 2: Fix `#launch()` teardown leak and WebGL2 fallback null-context crash
**Status:** DONE
**Files:** `packages/core/src/game.ts`, `packages/core/src/game-startup.ts`, `packages/core/src/renderer.ts`, `packages/three-native/src/browser-renderer.ts`, `packages/core/__tests__/`
**Implementation:** Ensure startup failures release the Wasm single-renderer claim before rethrowing, isolate WebGL2 fallback onto an untouched canvas, pre-verify `webgl2` availability before `WebGPURenderer({ forceWebGL: true }).init()`, and preserve upstream `webEngineFallback` diagnostics.
- [x] Drain `this.#teardown()` on `#launch()` rejection in `packages/core/src/game.ts:711-714`, replace any `"webgpu"`-bound canvas with a fresh canvas before WebGL2 fallback in `packages/core/src/renderer.ts:2165-2258`, precheck `getContext("webgl2")`, and preserve `webEngineFallback` causes in `TN_NO_RENDERER` — proof: `pnpm --filter @threenative/core test` — covers AC-2, AC-3. RED reproduced all three failures. GREEN: 152 focused Vitest tests passed and `pnpm --filter @threenative/core test` passed.

#### Phase 3: Guard WebGPU texture/surface creation and eliminate startup-cover deadlocks
**Status:** NOT STARTED
**Files:** `packages/runtime-native/src/engine/renderer/renderer_material.cpp`, `packages/runtime-native/src/engine/wasm/web_host.cpp`, `packages/core/src/renderer.ts`, `packages/runtime-native` tests
**Implementation:** Add explicit descriptor/surface validation before calling `wgpuTextureCreateView`, handle `Outdated`/`Lost`/`Timeout`/`OutOfMemory` surface status via reconfiguration or skipped frame presentation, reset `firstPresentedSerial` cleanly on hold state transitions, and fail closed / abort startup hold on fatal renderer errors.
- [ ] Validate texture dimensions, limits, compressed mipmaps, and render-attachment formats in `renderer_material.cpp:263-333`, `:501-539`, handle non-`Success` `WGPUSurfaceGetCurrentTextureStatus` in `web_host.cpp:427-431` before `wgpuTextureCreateView`, reset `firstPresentedSerial` on hold transitions (`:394-402`, `:515`), and abort the startup cover immediately on `Failed`/lost renderer state — proof: `pnpm native:build && pnpm parity && pnpm --filter @threenative/core test` plus browser playtest — covers AC-4, AC-5.
