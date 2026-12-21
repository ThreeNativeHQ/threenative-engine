---
prd_contract: v1
---

# PRD-992 — Upload cooked static meshes without parsing GLB again

**Status:** BLOCKED: the 2026-12-20 RTX desktop web and native asset-set re-measurement still found the maximum geometry saving inside benchmark noise. Android native trace parity needs a physical device, and the full forest starter needs native bindings before its desktop trace. Reopen when a shipped scene shows geometry time outside noise.
**Priority:** P1 — Repeated geometry reconstruction can delay the first scene.
**Complexity:** 8 (HIGH) — 6–10 files, binary layout, ownership and cross-build compatibility.
**Depends on:** [515](../../done/PRD-515-n10-native-gltf-cooked-assets-and-decoders.md) and [991](../requires-physical-device/PRD-991-startup-critical-path.md).

## Context

TNPK can carry a scene as a GLB. The owned loader still parses the document and reconstructs accessors. Select a real static environment with measured geometry work on the startup path. Record the maximum possible saving before implementing a format. Defer if the measured wait falls within benchmark noise.

## Solution

Extend TNPK for eligible static primitives. Store validated vertex streams, indices, bounds, transforms, material references and LOD ranges. Preserve compressed texture references. Make the cooker pick one representation per target. Unsupported meshes keep the current GLB route. Reject corrupted prepared data before allocation or upload. Keep buffer ownership valid through upload and disposal.

UE 5.8.3: Engine/Source/Runtime/Engine/Private/StaticMesh.cpp:653–659 serializes position, attribute, color and index streams with a CPU-access decision. Retain CPU data where collision or gameplay requires it.

## Integration Ledger

| Producer | Consumer | Contract |
| --- | --- | --- |
| `packages/assets/src/compile-receipt.ts` and `native-package.ts` | `packages/runtime-native/src/engine/assets/package.cpp` | Version, byte ranges, stride, hashes and upload sizes |
| Native package reader | Owned renderer and Wasm model loader | Shared layout validation, existing resource lifetime and material bindings |

## Execution Phases

#### Phase 1: Cook one static model
- [ ] The same input produces identical entries while skinned and unsupported models retain GLB. proof: `pnpm exec vitest run packages/assets/__tests__/native-package.spec.ts`.
- [ ] The reader rejects overflow, invalid indices, truncated streams and incompatible versions. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with malformed packages.

#### Phase 2: Load through the production scene
- [ ] Prepared entries reach the renderer with zero glTF parse and meshopt calls for those primitives. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with loader counters.
- [ ] The same scene preserves transforms, materials, bounds and LOD selection on desktop and Wasm. proof: `pnpm parity` with paired prepared and GLB captures and an independent visual judge.

## Acceptance Criteria

- [ ] AC-1 The selected environment beats the GLB baseline outside measured spread on first launch. proof: [paired benchmark](../../asset-loading-performance/README.md#first-run) using the environment's production dist and 991 trace.
- [ ] AC-2 Minimal stays within baseline spread. proof: [control run](../../asset-loading-performance/README.md#first-run).
- [ ] AC-3 The web default adds no mandatory first-scene transfer bytes. proof: `TN_LOAD_BENCH_RESOURCES=1 pnpm bench:load --dist "$dist" --network 20000:40 --runs 5 --json` with transfer totals and peak memory recorded for both representations.

## Decision

**2026-12-16 — DEFERRED: the maximum geometry saving measures inside benchmark noise.**

Measurement gate, before any format code. `sailing` and `adventure` production dists were prepared with `pnpm bench:load --kit <kit> --prepare`; the `forest` starter kit was scaffolded into a minimal game and baked exactly as `examples/strata-terrain-preview/scripts/verify/verify-starter-kit.mjs` does (minus the playtest), then built with `pnpm build:web`. Each invocation ran `--network 20000:40 --asset-trace --runs 1 --json` (one cold and two repeat visits) on the hardware `intel/gen-12lp` adapter with 1-minute load under 2 at every accepted invocation. Five paired cycles per arm. The opt-in `TN_ASSET` `parse` span (added in `packages/core/src/assets.ts`, reported as `parseMs` by `scripts/load-bench.ts`) brackets `GLTFLoader.parse` plus attribute widening; it is an upper bound for this format because it also contains the GLB's shared-image fetch and decode.

- **Pick.** The forest environment is a starter kit, not a template: `packages/terrain/starter/forest` ships **39 static GLB models** in its cooked first scene — the Poly Haven CC0 scans plus the rock set (`terrain/forest/**`, manifest sum **134,269 vertices / 141,809 triangles**, 2,571,516 cooked bytes; source `starter-assets` scans total 135,058 vertices / 142,503 triangles, ~19.5 MB). The other shipped static kits are far smaller: `sailing`'s `ship.glb` (29,073 vertices / 18,451 triangles, 378,156 B), `adventure`'s 6 `floor-*.glb` forest-floor props (694 / 840), and `open-world`'s `mannequin-combat.glb` (7,622 / 13,744 but skinned, so it retains GLB by design). **Forest is the primary arm; sailing and adventure are the smaller controls.**
- **Forest laptop caveat.** The shipped forest dist's canvas-layer loading screen (`render/loading.ts`, `loading.enabled` true) loses this laptop's WebGPU device on its first overlay frame (`TN_WASM_DEVICE_LOST` / `[Invalid Texture].CreateView`, also in the Three.js fallback); re-enabling it with `?loading=1` reproduces the loss. Both forest arms therefore ran the same baked game and assets with only `loading.enabled` off (no scene or asset change); the probe marks and asset timings are unaffected. The shipped-loading-screen run remains for an RTX desktop host.
- **Forest (`forest`), 5 paired cycles.** Cold: ready median 54,371 ms (range 52,641–56,017, spread **3,376 ms**), parse median 2,628.0 ms (2,598.3–2,688.7), blocking median 9,754 ms, unexplained median 44,450 ms. Repeat (10 visits): ready median 36,454 ms (35,950–39,715, spread **3,765 ms**), parse median 215.1 ms (178.9–267.0), blocking median 3,310 ms. **Even the whole parse span is 4.8% of cold ready and inside the 3,376 ms spread.**
- **Forest geometry isolation.** A copy of the same dist replaced every model's shared images with 1×1 PNG data URIs (all 39 static GLBs and the player mannequins, geometry, meshopt, `TN_discrete_lod` and widening unchanged; manifest byte counts updated). Five paired cycles: cold ready median 23,582 ms (spread 271 ms), parse median **273.9 ms** (range 212.8–334.4, max **334.4 ms**); repeat ready median 22,936 ms (spread 321 ms), parse median 361.4 ms (197.7–422.9). The 334.4 ms cold maximum is **0.62% of cold ready**, far inside the 3,376 ms cold spread; repeat max 422.9 ms is 1.16% of repeat ready, inside the 3,765 ms repeat spread. The ~2.3 s balance of the cold parse span is shared-image network fetch and decode, which the format keeps.
- **Sailing (`sailing`), 5 paired cycles.** Cold: ready median 2,503 ms (range 2,468–2,545, spread 77 ms), parse median 230.0 ms (225.8–239.5), blocking median 640.2 ms. Repeat (10 visits): ready median 1,068 ms (988–1,130, spread 142 ms), parse median 56.6 ms (48.8–64.7), blocking median 74.6 ms. Geometry probe (6 images replaced by 1×1 PNG): cold parse 27.0 / 27.0 / 30.2 ms; geometry saving ≤ 30 ms cold (1.2% of cold ready, inside the 77 ms spread) and ≤ 51 ms repeat (3.8% of repeat ready, inside the 142 ms spread).
- **Adventure (`adventure`), 5 paired cycles.** Cold: ready median 3,808 ms (range 3,728–3,936, spread 208 ms), parse median 105.5 ms (104.3–106.9), blocking median 695.5 ms. Repeat (10 visits): ready median 2,016 ms (1,901–2,172, spread 271 ms), parse median 23.0 ms (21.4–24.8). Even the whole parse span is 2.8% of cold ready and inside both spreads.
- **Decision.** Defer. On the forest starter with the most static first-scene geometry (39 static GLBs, 134k vertices) and on both smaller kits the maximum possible saving is inside the run-to-run spread and under ~5% of cold ready — forest's whole parse span (2,628 ms) is itself inside its 3,376 ms cold spread and under 5%, and the geometry-only probe measures at most 334 ms cold (0.6%). A prepared static mesh representation, cooker and reader would add a binary format for no measurable first-launch gain. All implementation and acceptance boxes stay open. Reopen when a shipped scene shows GLB parse + accessor reconstruction + meshopt time above the run-to-run spread.

**2026-12-20, RTX desktop web and native asset-set re-measurement: DEFERRED stands.**

The forest starter was scaffolded as above and built with `pnpm build:web` at commit `395f57e600`; the shipped loading overlay stayed enabled (`src/terrain/forest/render/loading.ts:19`, `loading.enabled: true`) and did not lose the RTX 2080 device. Five interleaved paired cycles ran `pnpm bench:load --dist <arm> --network 20000:40 --asset-trace --runs 1 --json --kit forest` on adapter `nvidia/turing` (RTX 2080, driver 620.85.02, 1-minute load 7.38 to 14.02 on 24 cores, GPU use 5 to 32 percent). The full arm was the production dist (sha256 `a811bd71d809`); the geometry probe (sha256 `b2a16373457c`) replaced the images in 59 of 72 GLBs with 1x1 PNG data URIs and kept geometry, meshopt, LOD and widening unchanged.

- **Forest web cold, 5 paired cycles.** Full: ready median **34,646 ms** (33,817 to 45,848; spread **12,031 ms**), parse median 2,619.8 ms (2,590.7 to 2,950.2), blocking median 10,968 ms. Geometry probe: ready median 33,551 ms (31,916 to 43,899; spread 11,983 ms), parse median 102.7 ms (92.2 to 450.9; max **450.9 ms**), blocking median 9,311 ms. Repeat (10 visits each): full ready median 13,484 ms (11,684 to 14,422; spread 2,738 ms), parse median 369.2 ms; probe ready median 12,361 ms (11,508 to 15,176; spread 3,668 ms), parse median 225.0 ms (110.1 to 276.4; max **276.4 ms**). The first full cycle was the outlier (45,848 ms); the remaining four ranged 33,817 to 36,706 ms (spread 2,889 ms), still above the 450.9 ms probe maximum. The 450.9 ms cold maximum is **1.30%** of the 34,646 ms cold ready median (5% = 1,732.3 ms) and inside the 12,031 ms spread; the 276.4 ms repeat maximum is inside the 2,738 ms repeat spread. The balance of the full 2,619.8 ms parse span is shared-image fetch and decode, which the format keeps.
- **Native desktop asset-set harness, 5 paired cycles.** The full forest starter does not package for the native engine at `395f57e600`: `threenative build --target desktop` exits 1 with `TN_NATIVE_ENGINE_UNBOUND` for 11 three imports (`MeshoptDecoder`, `DRACOLoader`, `KTX2Loader`, `ImprovedNoise`, `SkyMesh`, `three/tsl` `bumpMap`, `normalMap`, `rotateUV`, and `three` `CompressedTexture`, `RGBA_ASTC_4x4_Format`, `RedFormat`). The native desktop trace therefore used a native-compatible minimal-template harness whose desktop TNPK carries the same forest asset tree (41 models and 43 textures, plus the baked forest world files; TNPK 213,254,391 bytes full, 206,780,845 bytes probe). Each cold launch used a fresh `XDG_DATA_HOME`, `TN_ASSET_TRACE=1`, `TN_PLAYER_FULLSCREEN=0`, and the owned Linux V8 player under `scripts/xvfb.sh` on the RTX 2080 (1-minute load 29.24 to 43.66 on 24 cores). All launches emitted 41 model `parse` sub-stage spans and 84 `asset` spans with `cache:"off"`. Full: ready median **2,095.0 ms** (2,040.7 to 4,698.0; spread **2,657.3 ms**), whole parse median 116.7 ms (109.0 to 507.6; this includes image decode inside the native glTF load), blocking median 973.7 ms. Probe: ready median 2,547.6 ms (1,614.3 to 3,917.0; spread 2,302.7 ms), parse median **17.1 ms** (11.8 to 24.5; max **24.5 ms**), blocking median 1,102.6 ms. The 24.5 ms probe maximum is **1.17%** of the 2,095.0 ms full cold ready median (5% = 104.8 ms) and inside the 2,657.3 ms spread; against the probe ready median it is 0.96%. The harness omits the starter terrain, sky and water, so this is a conservative floor for native forest cold ready: the shipped scene can only add ready time, which lowers the geometry share further.
- **Decision.** Defer. The maximum possible geometry saving stays inside the run-to-run spread and under about 5% of cold ready on both targets: web probe at most 450.9 ms against a 12,031 ms spread and 1,732.3 ms threshold; native asset-set probe at most 24.5 ms against a 2,657.3 ms spread and 104.8 ms threshold. All implementation and acceptance boxes stay open.

## Blocked on

- A shipped static scene whose measured GLB parse + accessor reconstruction + meshopt wait on the startup path exceeds the run-to-run spread and ~5% of cold ready. (Measured 2026-12-20: forest geometry-only at most 450.9 ms cold on RTX 2080 web against a 12,031 ms spread and 1,732.3 ms threshold; native forest asset harness at most 24.5 ms against a 2,657.3 ms spread and 104.8 ms threshold; earlier sailing at most 30.2 ms against 77 ms and adventure whole parse 105.5 ms against 208 ms.)
- Native TNPK trace parity (PRD-991 follow-up item 4): the Android player now forwards `TN_ASSET_TRACE` (commit b0245d002) and the forwarding is emulator-proven. Android emulator (API 35, KVM), `csg-doorway` APK built with `-PthreenativeJsEngine=quickjs -PthreenativeAbis=x86_64`: red (forwarding hunks reverted) emitted 0 `TN_ASSET` records while the same game reached first frame; green (this branch) emitted the model `asset` and `parse` sub-stage spans for `doorway.glb` and `TN_ASSET_REVEAL` (`Asset trace: 1`, 3 unique records, 6 mirrored lines). Only Pixel-class timing stays blocked on a dedicated physical test device. Desktop parity is measured on the RTX 2080 asset-set harness (41 `parse` sub-stage spans and 84 `cache:"off"` asset spans per launch), but a full native desktop build of the forest starter stays refused by `TN_NATIVE_ENGINE_UNBOUND` for the 11 bindings named above.

## Non-Goals

No new scene language, animation format or renderer. Keep the current route on any unqualified target.
