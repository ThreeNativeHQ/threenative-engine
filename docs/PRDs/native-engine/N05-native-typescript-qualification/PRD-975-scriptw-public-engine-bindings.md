# PRD-975 — Give scriptw public engine bindings for game code

**Status:** NOT STARTED
**Priority:** P2 — The private adapter cannot support a real game or release its memory views.
**Complexity:** 10 (HIGH) — 11+ implementation files (3), player module (2), shared view lifetime (2), independent compiler build (2), scriptw API (1). Risk override remains HIGH for public ABI compatibility.
**Owner:** João
**Work package:** N05 — [Native TypeScript qualification](README.md)
**Depends on:** None. [PRD-974](../../BLOCKED/requires-public-column-abi/PRD-974-scriptc-compiles-game-logic-over-the-engine-abi.md) supplies evidence. Its open speed target does not gate this work.

## Context

The owner wants to assess ahead-of-time game code on the kits and Stress Lab (2026-12-11).
PRD-974 parked scriptw. Its Linux x64 test changed 4,000 meshes without drawing them.

| PRD-974 evidence | Result |
| --- | --- |
| AC-2, median game time | By name 2.55–2.66 ms, numbered calls with direct position access 0.77–1.30 ms, V8 0.43–0.67 ms. The 100-mesh control reached parity. |
| AC-2, CPU profile | Engine math, ABI work and game code each took about one third. The ABI cost includes handle lookup, getValue and setNumber. |
| AC-3 and AC-4 | The binary passed the JS inspector. RSS grew 0.31% in 10,000 mesh and closure cycles. That test disabled direct memory access. |
| Phase 3, file analysis | Platformer 5/43, shooter 11/52, collectathon 6/34. Only 22/129 files passed. No game.ts or main.ts passed. |

The counts below overlap. See `~/.cache/scriptw-spike/coverage/agg.json` and `runs/<kit>/<file>/result.json`.
The analyzer used the WasmGC condition. A clean file does not prove that the game links.

### Remaining work in priority order

1. **ThreeNative, ABI.** The spike uses private slots and pins views until exit. Rotation and quaternion writes need a change notification.
2. **ThreeNative, Three.js bindings.** SC0001 affects 61 files. Unsupported exports affect 21 for `three`, 11 for `three/tsl` and two for `three/webgpu#StorageBufferNode`. Six hit setter-only fields. Four hit attribute maps.
3. **ThreeNative, game runtime.** SC2013 affects ten core consumers and 17 more through imports. Five reach physics. The native physics crate exists. Its desktop adapter expects V8.
4. **ThreeNative, entry points.** Separate browser startup from game logic. Stress Lab also needs the imported add-ons and a real render loop.
5. **scriptw author, compiler.** Resolve the language errors below after the binding errors no longer hide them.

**Outside the compiled graph.** SC1010 affects 22 files with React or `@threenative/ui` imports.
[PRD-217 runtime rules](../../../../packages/runtime-native/AGENTS.md) put the default HUD in the platform web view.
Linux uses WebKitGTK. The scene stays in the player. Compile the default export of `src/game.ts`.
Keep `src/main.ts`, CSS, hot reload and DOM mounting in the browser shell.

## Solution

Use `packages/runtime-native/` as the base for runtime paths below.
Keep the opt-in player and the public replacement for `spikes/scriptc/direct.cpp` in this package.
Put slot access inside the engine. Keep the old runner as the reproducer.
Use the fork at `~/.cache/scriptw-spike/src`, commit `1372cc9` (knervous/scriptc, scriptw 0.5.1).
Build the native target from source with LLVM 22 and the Zig runtime pack. The npm package lacks this target.

Use `docs/linking.md`, `scripts/bindings/generate.mjs` and `tests/link-engine/engine.h` in that checkout as the consumer contract.
Use the existing generator with `catalog`, `specifiers`, `engine.prefix` set to `tn`, and `engine.numbered` enabled.
Keep `values`, `parts`, `callbacks`, `flush`, `memory`, `columns` and `link` in the binding configuration.
Use the same definitions for native FFI and the Wasm imports. Reject a version mismatch before construction.

## Non-Goals

Keep V8 as the default. Do not change game rules, replace the renderer or implement a second physics engine.
[PRD-976](PRD-976-scriptw-kits-and-stress-lab.md) owns game qualification and timing.

## Acceptance Criteria

- [ ] AC-1 [local, engine agent] The generated native consumer gets the V8 world matrices through public headers alone. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --arm scriptw --fast --runs 3 --check-against v8`
- [ ] AC-2 [local, engine agent] The WasmGC consumer gets the same checksum through the public Wasm exports. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --web --runs 3`

## Blocked on

- The scriptw author owns SC2001 for `Readonly<I…>` (four files), SC2011 for `Record` (two) and SC1012 for default exports.
- The author owns SC1090/SC2009 for `Map<string, Material>`, readonly arrays such as `readonly Vector3[]` and SC2020 for `performance`.
- The author must handle valid metadata that the generator still rejects, including setter-only types or view release hooks. Supply a minimal case with the generated input.
- The author must publish the native target before adoption. The source build suffices for qualification. One maintainer controls the fork and GitHub issues are disabled.

## Integration Ledger

| Consumer | Production path | Proof |
| --- | --- | --- |
| Generated Mesh | `shim.c` → `include/threenative/abi/tn_abi.h` → `src/engine/abi/abi.cpp` | AC-1, AC-2 |
| Kit material | Generated TSL call → `include/threenative/abi/tn_tsl.h` → material | Phase 2 |
| Game plugin | `src/game.ts` → `defineGame` → `rapier` → `include/threenative/physics_native.h` | Phase 3 |

## Decisions

- 2026-12-11 (João) Do not fork scriptw. Send compiler cases to the author.
- 2026-12-11 (plan) Keep the spike speed target separate. Require safe access before testing speed.

## Execution Phases

Commands run from the engine root with the PRD-974 build variables. Build the affected targets before each check.
The new CTest case, Vitest specs and combined churn flags below are planned extensions.

#### Phase 1: Publish safe access to engine storage

**Status:** NOT STARTED
**Files:** `include/threenative/abi/tn_abi.h`, `src/engine/abi/abi.cpp`, `cmake/NativeEngineCore.cmake`, `tests/native-engine/abi_test.cpp`, Wasm exports and `spikes/scriptc/`.

Expose `tn_get_numbered`, `tn_set_numbered` and `tn_invoke_numbered` with the same diagnostics as named calls.
Keep GetterSlot, SetterSlot and MethodSlot private. Validate the context, generation, member and type before cache reuse.
Expose `tn_column`, `tn_memory` and `tn_memory_changed` through the public header. Specify field IDs, layout, stride, byte bounds and ownership.
Use a column only for stable indexed storage. Use per-object memory for other views. Fall back to named access when storage cannot stay stable.

Back each view with a lease over `claimView` or `claimColumn`. Release the last claim on the engine thread before slot reuse.
Invalidate stale handles. Test context destruction with live views. Do not expose a pointer without a release path.
Use `memory.changed` for Euler and quaternion edits. Preserve Euler order, synchronize both representations and update world matrices.
Remove the forced private include from both builds. Exercise these writes during churn.

- [ ] The public fast calls preserve named access semantics across slot reuse. proof: `ctest --test-dir "$TN_ENGINE_LIBS" -R '^native_engine_abi_scriptw$' --no-tests=error --output-on-failure`
- [ ] Direct access releases all claims with at most 10% RSS growth in 10,000 cycles after warm-up. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --churn --fast`

#### Phase 2: Bind the Three.js calls that games use

**Status:** NOT STARTED
**Files:** `packages/three-native/api/catalog.json`, its schema and generator inputs, runtime ABI bindings and `spikes/scriptc/bindings.json`.

Check the author's request for about 90 constructors against `declarations: "three"`. Add missing parameters and defaults from the pinned types.
Complete the existing Texture, AnimationClip and CanvasTexture entries. Bind 2D drawing and pixel upload through the ABI.
Support the 32 requested event members with paired registration and release. Bind typed `BufferGeometry.attributes` and StorageBufferNode.
Represent writes to BufferAttribute.needsUpdate and DataTexture.needsUpdate without adding a getter. Check the upload version after a write.

Map all 35 kit TSL names and the extra Stress Lab calls. Include uniform, min, max, dot, mix, float, vec2/3/4,
smoothstep, positionWorld, materialColor, cameraPosition, fog and select.
Use `tn_tsl_call`, `tn_tsl_build` and `tn_tsl_set`. Update uniforms with `tn_tsl_set_uniform` and release nodes with `tn_tsl_release`.
Check receiver types and reject unknown operations by name. Compare generated calls with the existing engine material path.

- [ ] Generated Three.js calls match the reference fixture for each requested catalog member. proof: `pnpm exec vitest run packages/three-native/__tests__/scriptw-catalog.spec.ts`
- [ ] The generated shader fixture builds the reference material for every required TSL export. proof: `pnpm exec vitest run packages/runtime-native/__tests__/scriptw-tsl.spec.ts`

#### Phase 3: Run the game lifecycle without V8

**Status:** NOT STARTED
**Files:** `packages/core/src/`, `packages/physics/src/native.ts`, `packages/physics/src/native/host.ts`, runtime player and kit entry points.

Expose static imports for the used core APIs. Bind startup, async loading, input, fixed steps, scene changes, rendering and playtest events.
Route clocks, workers and asset access through host services. Keep browser-only code out of shared modules.
Resolve TRAANode, BufferGeometryUtils and other reachable add-ons to typed implementations. Reject missing behavior with the import path.
Use the existing native Rapier crate through `tn_physics_*` calls. Bypass `native_bindings.cpp` and its V8 global.
Keep web physics on Wasm. Test the same fixed inputs, body poses, contacts and controller queries against the reference backend.

- [ ] The opt-in player completes a typed game fixture from async start through its first rendered tick. proof: `pnpm exec vitest run packages/runtime-native/__tests__/scriptw-player.spec.ts`
- [ ] Direct native physics reproduces the reference simulation within the existing physics tolerances. proof: `pnpm exec vitest run packages/physics/__tests__/scriptw-native.spec.ts`
