---
prd_contract: v1
---

# PRD-952 — Close owned-engine Three.js API parity gaps surfaced by dev telemetry

**Status:** PARTIAL
**Priority:** P1 — resolves AC-1 through AC-5: five owned-engine Three.js API parity gaps causing ~190 est dev-telemetry faults in 24h on `0.3.29` (`Fog`/`FogExp2` CSS colors, color setters, `InstancedMesh.clone`, `scene.environment` mapping, and `MeshPhysicalMaterial` transmission)
**Complexity:** 6 (MEDIUM) — 7 implementation files (2), PMREM environment & Wasm error-isolation state (+2), C++ native & Wasm build boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Source audit: `docs/verification/engine-crash-telemetry-cloudflare-2026-12-01.md`. Related: `PRD-951`, `PRD-953`.

## Context

Inspection of `docs/verification/engine-crash-telemetry-cloudflare-2026-12-01.md`, `0.3.29` Cloudflare `tn_engine_events` logs, and `packages/runtime-native/src/engine/` identified five owned-engine Three.js API parity gaps repeatedly causing `TN_SCENE_LOAD_FAILED` and `TN_RENDERER` failures:

1. **`Fog` / `FogExp2` reject CSS color strings (40 est / 30+ sessions in 24h on `0.3.29`):** `packages/runtime-native/src/engine/abi/bindings_scene.cpp:2013-2022` throws `fog color needs Color or hex` whenever a string is passed, even though `setColor` (`packages/runtime-native/src/engine/abi/bindings_math.cpp:900-914`) already parses `Color`, hex numbers, and CSS styles via `Color::setStyle()`.
2. **Light & Material color arguments / setters reject CSS strings and hex numbers (13 est in 24h on `0.3.29`):** `colorArg` (`packages/runtime-native/src/engine/abi/bindings_material.cpp:47-55`) rejects CSS strings, and `colorSetter` (`packages/runtime-native/src/engine/abi/bindings_material.cpp:84-90`) requires a `Color` ref (`set color: TN_NATIVE_UNSUPPORTED argument is not a Color`), failing valid Three.js `ColorRepresentation` patterns.
3. **`InstancedMesh.clone()` unsupported (16 est in 24h on `0.3.29`; 49 est on `0.3.24`):** `cloneObject` (`packages/runtime-native/src/engine/animation/skinning/skeleton.cpp:530-575`) handles `Scene`, `Object3D`, `Group`, `Bone`, `Mesh`, `Line`, `LineSegments`, `SkinnedMesh`, and lights, but omits `InstancedMesh` (`TN_NATIVE_CLONE_UNSUPPORTED: InstancedMesh`).
4. **`scene.environment` rejects non-`EquirectangularReflectionMapping` textures (37 est in 24h on `0.3.29` across duplicate error codes):** `Renderer::beginEnvironment` (`packages/runtime-native/src/engine/renderer/renderer_material.cpp:865-867`) throws `TN_NATIVE_ENVIRONMENT_UNSUPPORTED: requires EquirectangularReflectionMapping` whenever `equirect.mapping != 303`, rejecting `EquirectangularRefractionMapping` (304), `CubeUVReflectionMapping` (306, e.g. `PMREMGenerator` output), and default `UVMapping` (300) on `CanvasTexture`/`DataTexture` equirectangular skies.
5. **`MeshPhysicalMaterial` `transmission` hard refusal & `TN_RENDERER` 3x error amplification (~100 est across 3 games in 24h on `0.3.29`):** `unsupportedFeatures` (`packages/runtime-native/src/engine/shader/standard.cpp:208-218`) rejects any material with `transmission != 0` (`TN_MATERIAL_UNSUPPORTED transmission`), and `packages/runtime-native/src/engine/wasm/web_host.cpp:521-538` emits up to 3 redundant `TN_RENDERER` lines (`TN_RENDERER:`, `TN_RENDERER: TN_WASM_PREPARE:`, `TN_RENDERER: TN_WASM_COMPILE:`) while aborting `tnw_web_prepare_environment` when an unrelated mesh carries an unsupported material feature.

## Solution

```mermaid
flowchart LR
  P1["Phase 1: Share Color::setStyle parser across Fog and Material/Light bindings"] --> O1["Valid CSS/hex ColorRepresentation parity"]
  P2["Phase 2: Support InstancedMesh.clone + equirect/UV/CubeUV environment mappings"] --> O2["Removes clone and environment blockers"]
  P3["Phase 3: Support physical transmission + isolate/dedup TN_RENDERER"] --> O3["Renders GLB glass cleanly without env-prep aborts"]
```

- **Phase 1 (Unified `ColorRepresentation` parsing):** Reuse the `Color`, hex number, and `Color::setStyle()` parsing helper from `packages/runtime-native/src/engine/abi/bindings_math.cpp:900-914` across `Fog`/`FogExp2` in `packages/runtime-native/src/engine/abi/bindings_scene.cpp:2013-2022` and `colorArg` / `colorSetter` in `packages/runtime-native/src/engine/abi/bindings_material.cpp:47-55`, `:84-90`.
- **Phase 2 (`InstancedMesh.clone()` & `scene.environment` mappings):** Implement `InstancedMesh` cloning inside `cloneObject` (`packages/runtime-native/src/engine/animation/skinning/skeleton.cpp:530-575`), deep-copying `count`, `instanceMatrix`, optional `instanceColor`, geometry/material references, and bounds. Broaden `Renderer::beginEnvironment` (`packages/runtime-native/src/engine/renderer/renderer_material.cpp:865-867`) to accept `EquirectangularRefractionMapping` (304), 2D equirectangular `UVMapping` (300) textures, and prefiltered `CubeUVReflectionMapping` (306) textures, failing closed only on genuinely invalid non-2D/unusable inputs.
- **Phase 3 (`MeshPhysicalMaterial.transmission` & `TN_RENDERER` isolation):** Implement transmissive glass shading for `transmission > 0` in `packages/runtime-native/src/engine/shader/standard.cpp` (removing `"transmission"` from `unsupportedFeatures` at `:214`) compatible with both desktop Vulkan/Metal/DX12 and WebGPU Wasm. Decouple `tnw_web_prepare_environment` from unrelated mesh material compilation failures and deduplicate repeated `TN_RENDERER` emissions per signature in `packages/runtime-native/src/engine/wasm/web_host.cpp:521-538`.

## Non-Goals

- Adding a full second-pass opaque-scene refraction render target unless a dedicated visual-parity PRD asks for it (single-pass physically-approximated Fresnel/environment/attenuation transmission handles GLB `KHR_materials_transmission` glass cleanly across desktop and Wasm).
- Implementing `sheen`, `iridescence`, or `dispersion` (zero hits in `0.3.29` telemetry).
- Changing Cloudflare telemetry collection or native crash handlers (`PRD-953`).

## Acceptance Criteria

- [x] AC-1 [local]: `new Fog("#1a2b3c")`, `new FogExp2("skyblue")`, light constructors with CSS strings, and material/light `.color` assignments with `Color`, hex numbers, or CSS strings match Three.js linear RGB output on Wasm and native desktop — proof: `pnpm native:build && pnpm parity` (color-parity conformance case) — Evidence: exact owned Wasm and desktop RGB against stock Three.js r187 in `color-parity`. [PRD-956 phase 2](https://github.com/ThreeNativeHQ/threenative-engine/pull/860)
- [x] AC-2 [local]: `instancedMesh.clone()` and `Object3D.clone(true)` copy instanced meshes with their draw count and independent matrix and optional color buffers. Writes to a clone leave the source intact. Proof: `ctest --test-dir packages/runtime-native/build/wasm -R '^native_engine_abi_instanced_mesh_clone$'`. Both clone calls reproduced `TN_NATIVE_CLONE_UNSUPPORTED: InstancedMesh` before the fix (0/1, exit 8). After the fix, the regression and three related ABI cases passed (4/4, exit 0).
- [x] AC-3 [local]: `scene.environment` accepts `EquirectangularReflectionMapping`, `EquirectangularRefractionMapping`, 2D `UVMapping` sky textures, and `CubeUVReflectionMapping` textures cleanly without throwing `TN_NATIVE_ENVIRONMENT_UNSUPPORTED` — proof: `pnpm parity` (`scene-environment-mapping` conformance case) — Evidence: all four mappings passed independent pixel checks on owned Wasm and desktop, including authored CubeUV levels. [PRD-956 phase 2](https://github.com/ThreeNativeHQ/threenative-engine/pull/860)
- [ ] AC-4 [local]: `MeshPhysicalMaterial` with `transmission > 0` (including GLB `KHR_materials_transmission` glass) compiles and renders cleanly without `TN_MATERIAL_UNSUPPORTED transmission` on Wasm and native desktop — proof: `pnpm native:build && pnpm parity && pnpm native:verify:desktop` plus browser playtest on `--browser-recipe webgpu` — Evidence: pending.
- [ ] AC-5 [local]: An unsupported material on one mesh emits at most one `TN_RENDERER` error per feature signature across render/compile/prepare and never aborts `tnw_web_prepare_environment` — proof: Wasm/native unit test exercising `tnw_web_prepare_environment` alongside an unsupported mesh material — Evidence: pending.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `ColorRepresentation` ABI helper | `Fog`/`FogExp2` (`bindings_scene.cpp:2013-2022`), lights/materials (`bindings_material.cpp:47-55, 84-90`) | Shares `setColor` (`bindings_math.cpp:900-914`) instead of rejecting strings/hex | AC-1 |
| `InstancedMesh.clone()` | `Object3D.clone` -> `skeleton.cpp:530-575` | Adds `InstancedMesh` branch with matrix/color deep copy | AC-2 |
| `scene.environment` mapping support | `Renderer::beginEnvironment` (`renderer_material.cpp:865-867`) | Supports mapping 300/303/304 equirect and 306 PMREM textures | AC-3 |
| Transmissive glass & prepare isolation | `standard.cpp:208-218` & `web_host.cpp:521-538` | Removes `transmission` refusal; isolates/deduplicates `TN_RENDERER` | AC-4 / AC-5 |

## Execution Phases

#### Phase 1: ColorRepresentation parity across Fog, FogExp2, lights, and material color setters
**Status:** COMPLETE
**Files:** `packages/runtime-native/src/engine/abi/bindings_math.cpp`, `packages/runtime-native/src/engine/abi/bindings_scene.cpp`, `packages/runtime-native/src/engine/abi/bindings_material.cpp`, `packages/runtime-native/conformance/`
**Implementation:** Extract a shared C++ `ColorRepresentation` assignment/conversion helper reusing `Color::setStyle`, hex number decoding, and `Color` ref copy from `bindings_math.cpp:900-914`, then wire it into `Fog`/`FogExp2` and light/material color helpers.
- [x] Share `Color::setStyle` / hex / `Color` ref parsing from `bindings_math.cpp:900-914` across `Fog`/`FogExp2` (`bindings_scene.cpp:2013-2022`) and light/material `colorArg`/`colorSetter` (`bindings_material.cpp:47-55`, `:84-90`) matching stock Three.js on Wasm and desktop — proof: `pnpm native:build && pnpm parity` — covers AC-1. Passed on owned Wasm and desktop. [PRD-956 phase 2](https://github.com/ThreeNativeHQ/threenative-engine/pull/860)

#### Phase 2: Support InstancedMesh.clone() and broader scene.environment texture mappings
**Status:** COMPLETE
**Files:** `packages/runtime-native/src/engine/animation/skinning/skeleton.cpp`, `packages/runtime-native/src/engine/renderer/renderer_material.cpp`, `packages/runtime-native/conformance/`
**Implementation:** Add `InstancedMesh` cloning with independent instance buffers in `skeleton.cpp`, and extend `Renderer::beginEnvironment` to handle `UVMapping` / `EquirectangularRefractionMapping` / `CubeUVReflectionMapping` environments cleanly alongside `EquirectangularReflectionMapping`.
- [x] Implement `InstancedMesh` cloning in `skeleton.cpp` with independent instance buffers and bounds, and shared geometry and material. Proof: `pnpm wasm:build` built both variants (exit 0). The AC-2 Wasm ABI regression passed after the fix, including the uncolored child and draw count below buffer capacity.
  Browser proof: `pnpm parity --target web --engine threenative --only-tests 27-instanced-mesh` reproduced `TN_ABI_6` on the unfixed module (exit 1). After the fix, the selected row passed against the upstream Three.js capture supplied with `--reference`, with zero pixel mismatch, zero perceptual ΔE and no GPU validation errors. The bounded run exited 2 for 161 unselected rows.
- [x] Extend `Renderer::beginEnvironment` (`renderer_material.cpp:865-867`) to accept `UVMapping` (300), `EquirectangularRefractionMapping` (304), and `CubeUVReflectionMapping` (306) alongside 303 — proof: `pnpm parity` (`scene-environment-mapping` conformance case) — covers AC-3. Passed on owned Wasm and desktop. [PRD-956 phase 2](https://github.com/ThreeNativeHQ/threenative-engine/pull/860)

#### Phase 3: Support MeshPhysicalMaterial transmission and isolate/deduplicate TN_RENDERER errors
**Status:** NOT STARTED
**Files:** `packages/runtime-native/src/engine/shader/standard.cpp`, `packages/runtime-native/src/engine/wasm/web_host.cpp`, `packages/runtime-native/conformance/`
**Implementation:** Add physically-based glass transmission shading in `standard.cpp` for `m.transmission > 0`, stop aborting `tnw_web_prepare_environment` due to unrelated mesh materials, and deduplicate `TN_RENDERER` error emissions per feature signature across render/compile/prepare in `web_host.cpp`.
- [ ] Implement transmissive glass shading for `m.transmission > 0` in `standard.cpp` (removing `"transmission"` from `unsupportedFeatures` at `:214`), decouple `tnw_web_prepare_environment` from unrelated mesh material errors, and deduplicate `TN_RENDERER` emissions per signature in `web_host.cpp:521-538` — proof: `pnpm native:build && pnpm parity && pnpm native:verify:desktop` plus Wasm/native error-isolation unit test — covers AC-4, AC-5.
