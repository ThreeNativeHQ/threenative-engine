# PRD-966 — The engine's own unload is not a device loss, and a flat background does not blank the start

**Status:** DONE
**Priority:** P2 — AC-1 removes a false error from every closed tab, and AC-2/AC-3 let a valid three.js scene start. Neither one blocks a release.
**Complexity:** 1 (LOW)
**Owner:** unassigned
**Depends on:** None

## Context

Dev telemetry, 2026-12-04 to 2026-12-06 (`tn-telemetry.mjs engine|code --days 2`), shows two engine-side faults:

1. **`TN_WASM_DEVICE_LOST: Device was destroyed.`** (starter, 0.3.36, wasm). The engine reports its own teardown
   as a crash.
   - `packages/three-native/src/browser-renderer.ts:529` calls `gpuDevice?.destroy()` on `pagehide` (#723,
     "devices freed on unload").
   - `packages/runtime-native/src/engine/wasm/web_host.cpp:283`: the device-lost callback ignores its
     `WGPUDeviceLostReason` and calls `fail("TN_WASM_DEVICE_LOST: …")` for every loss, including
     `WGPUDeviceLostReason_Destroyed`.
   - The desktop host already ignores that reason: `packages/runtime-native/src/webgpu/context.cpp:299`,
     `if (reason == WGPUDeviceLostReason_Destroyed) return;`.
   - Effect: a false error in the session's telemetry, which raises the 0.3.36 error rate (1 of 15 sessions).
2. **`TN_NATIVE_BACKGROUND_UNSUPPORTED: scene.background.mapping is 300`** (`studio-local-uvfnka`, 0.3.34, wasm,
   4 sessions). The full chain is `TN_START_FAILED: TN_WASM_PREPARE: TN_NATIVE_BACKGROUND_UNSUPPORTED`.
   - A game that sets `scene.background` to a plain loaded texture (`UVMapping`, 300) gets a flat full-screen
     image in three.js.
   - `packages/runtime-native/src/engine/renderer/render_database.cpp:2494` throws for any mapping other than 303.
     The start then fails, and the game shows nothing.
   - PRD-894 made this throw name its property, and PRD-895 made a refused **mesh** skip its draw instead of
     failing the frame (`diagnostics_` + `refuse()`, `web_host.cpp:534`). The background is still on the old
     whole-frame throw.

Out of scope: `TN_STARTUP_FAILED: exposeDebug is not defined` ("Dropnauts Explorer", 0.3.32). `exposeDebug` has
been exported from `@threenative/core` since PRD-451 (2026-09-25). A ReferenceError means that the game calls it
without an `import`, so this is a game fault.

## Solution

1. **Device loss.** In the `web_host.cpp` device-lost callback, return early on `WGPUDeviceLostReason_Destroyed`.
   This is the same rule as `context.cpp:299`. Any other reason still calls `fail()`, so a real loss still
   reaches `#noticeLost` and `TN_GPU_MEMORY_RELOAD`.
2. **Flat background.** In `render_database.cpp`, replace the mapping throw with the PRD-895 mesh pattern:
   - Push the same `TN_NATIVE_BACKGROUND_UNSUPPORTED: scene.background.mapping is <n>; …` text to `diagnostics_`.
   - Skip the sky draw item, so the frame clears to the clear color.
   - `web_host.cpp:534` already names the first diagnostic once through `refuse()` and answers 0, so the start
     continues.
   - The desktop host shares `render_database.cpp`, so it gets the same behavior.

## Non-Goals

- Drawing a `UVMapping` background as a screen-space image (three.js parity). That is a separate rendering
  feature.
- `scene.backgroundBlurriness != 0`: it keeps its current refusal. Telemetry shows no hits for it.
- The `exposeDebug` ReferenceError in a third-party game.
- Turning the prod telemetry reporter back on (PRD-918).

## Acceptance Criteria

- [x] AC-1 [local]: When the page's own `pagehide` destroys the device, the Wasm host does not go Failed, and `tnw_web_error` holds no `TN_WASM_DEVICE_LOST`. proof: a new last step in `tests/fixtures/web-host-refusal-probe.mjs` destroys the captured device and pumps events, then `pnpm wasm:build && TN_WEB_HOST_REQUIRE=1 pnpm --filter @threenative/runtime-native exec vitest run tests/web-host-refusal.test.mjs`. The step must fail on the base source. Evidence (2026-12-06, local, Chromium WebGPU under Xvfb): fixed build `Tests 1 passed (1)`. Base Wasm, same probe: `stateAfterDestroy: 2` (Failed), `destroyError: "TN_WASM_DEVICE_LOST: Device was destroyed."`, the telemetry message.
- [x] AC-2 [local]: `RenderDatabase::prepare` with a `UVMapping` background does not throw. Its `diagnostics()` names `scene.background.mapping is 300` and `303`, and the prepared draw list has no background item. proof: the updated `background_refusal` case in `tests/native-engine/render_database_test.cpp`, run with `ctest --test-dir build/tn-engine-render -R native_engine_background_refusal`. Red on the base source. Evidence (2026-12-06, `cmake --preset tn-linux -DTN_ENGINE_ONLY=ON -DTN_ENGINE_PLAYER=ON -DTN_ENABLE_NATIVE_PHYSICS=OFF`): fixed `100% tests passed out of 1`. Base: `render_database_test.cpp:912: CHECK failed: refusal().empty()`, `0% tests passed`.
- [x] AC-3 [local]: In the real Wasm host, preparing and rendering a scene with a `UVMapping` background succeeds. The host stays Ready, and the refusal is named once in `tnw_web_error`. proof: the PRD-894 assertions in `tests/web-host-refusal.test.mjs` change from "refused" to "skipped and named", with the same command as AC-1. Evidence (2026-12-06): fixed `Tests 1 passed (1)` (`prepared` 1, `rendered` 0, both named `TN_NATIVE_BACKGROUND_UNSUPPORTED: scene.background.mapping is 300;`, host Ready). Base: `AssertionError: a UVMapping background is skipped, and the bake goes on` (`prepared` -1, `rendered` 1).
- [x] AC-4 [local]: A game with `scene.background = <flat texture>` launches on the wasm backend with no `TN_START_FAILED`, and its meshes draw. A fresh visual judge rates the frame against the base (blank) as IMPROVEMENT (engine `CLAUDE.md` visual-judge rule). proof: `examples/csg-doorway` with a flat background patched in, `pnpm playtest:web` (`--browser-recipe webgpu`, `adapter.info` checked), 2 runs per arm. Evidence (2026-12-06): `csg-doorway` sets no `engine` in its Vite config, so its web run draws with upstream three.js and cannot show the fault (its base arm passed). The proof used `examples/wasm-engine-boot` (`engine: "threenative"`, the core game on the Wasm engine) with a 2x2 `DataTexture` background patched in, not committed. `pnpm playtest:game`, 2 runs per arm, adapter `nvidia`/`turing`: base `TN_PLAYTEST_STARTUP_NOT_READY` after 180 s and console `TN_START_FAILED: TN_NATIVE_BACKGROUND_UNSUPPORTED: scene.background.mapping is 300`. Fixed: frames 60 -> 90, visual region 0.39 non-blank, no `TN_START_FAILED`. The one remaining console error is the named refusal (`TN_RENDERER: TN_NATIVE_BACKGROUND_UNSUPPORTED …`). Fresh visual judge (Sonnet subagent, read-only), 2 frames per arm, BEFORE/AFTER burned in: **IMPROVEMENT** (BEFORE all black; AFTER the shaded box and sphere on the clear colour, no corruption). Frames: orphan branch `prd-966-screenshots`.

## Follow-up after release

- Telemetry confirmation that `TN_WASM_DEVICE_LOST: Device was destroyed.` stops on the released version (`tn-telemetry.mjs code TN_WASM_DEVICE_LOST --days 7 --engine <version>`). Unblocked by the next engine release that carries this fix.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Device-lost filter | Browser `pagehide` → `browser-renderer.ts:529` `destroy()` → `web_host.cpp:283` callback | The unconditional `fail()` becomes conditional | AC-1 |
| Flat background skip | Game sets `scene.background` → `tnw_web_prepare`/frame → `render_database.cpp:2494` | The throw is replaced by a `diagnostics_` entry, reported through `web_host.cpp:534` | AC-2, AC-3, AC-4 |

## Decisions

- 2026-12-06 (Claude, for João): AC-4 ran on `examples/wasm-engine-boot`, not `csg-doorway`. Reason: `csg-doorway` draws with upstream three.js on web, so it cannot reach the Wasm engine.
- 2026-12-06 (Claude, for João): the skipped background prints as a console error through `refuse()`, as a skipped unsupported material does, not as a warning. Reason: the authored background is not drawn, and the message tells the author to set `EquirectangularReflectionMapping`. A game playtest with `noConsoleErrors` still flags it.
- 2026-12-06 (Claude, for João): skip the flat background and warn, instead of drawing it as a screen-space image. Reason: this is the smallest diff, and it follows the PRD-895 refused-mesh precedent. Screen-space drawing is a Non-Goal.

## Execution Phases

#### Phase 1: The engine's own unload is not a device loss

**Status:** DONE
**Files:** `packages/runtime-native/src/engine/wasm/web_host.cpp` (filter the reason),
`packages/runtime-native/tests/fixtures/web-host-refusal-probe.mjs` (destroy-device step).
**Implementation:** Name the `WGPUDeviceLostReason` parameter, and return before `events.post` when the reason is
`Destroyed`. Add a comment that cites `context.cpp:299`.

- [x] Destroying the device on `pagehide` leaves the host not Failed, with no `TN_WASM_DEVICE_LOST`. proof: the AC-1 command. Covers AC-1. Result: green fixed, red base (see AC-1).

#### Phase 2: A flat background is skipped and named, and the start continues

**Status:** DONE
**Files:** `packages/runtime-native/src/engine/renderer/render_database.cpp` (diagnostic and skip),
`packages/runtime-native/tests/native-engine/render_database_test.cpp`,
`packages/runtime-native/tests/web-host-refusal.test.mjs` and its probe.
**Implementation:** Where `mapping != 303`, push the existing message to `diagnostics_`, and skip the
`backgroundTexture` arm of the sky draw. The `backgroundBlurriness` throw stays.

- [x] The render database skips a flat background and names it once. proof: the AC-2 command. Covers AC-2. Result: green fixed, red base (see AC-2).
- [x] The real Wasm host prepares and draws a scene with a flat background and stays Ready. proof: the AC-3 command. Covers AC-3. Result: green fixed, red base (see AC-3).
- [x] A game with a flat background launches, and a visual judge rates it IMPROVEMENT over the blank base. proof: the AC-4 playtest and the judge verdict, with images on the PR. Covers AC-4. Result: IMPROVEMENT (see AC-4).
