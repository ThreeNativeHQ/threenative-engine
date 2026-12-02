---
prd_contract: v1
---

# PRD-954 — Stop non-fault diagnostic noise and premature `TN_STARTUP_IMAGE_TIMEOUT` telemetry

**Status:** DONE
**Priority:** P1 — resolves AC-1 through AC-4: eliminates ~1,515 non-fault diagnostic & premature startup-timeout telemetry events (`TN_PROGRAM_LATE` 506, `TN_BRIDGE_CENSUS` 489, `TN_STARTUP_IMAGE_TIMEOUT` 294, `TN_STARTUP_OFFSCREEN_BYTES` 226)
**Complexity:** 5 (MEDIUM) — 4 implementation files (1), startup-readiness visibility/hold state machine (+2), C++/Wasm rebuild & telemetry exclusion boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Source telemetry audit: `0.3.29` Cloudflare `tn_engine_events` top-10 breakdown (`TN_PROGRAM_LATE`, `TN_BRIDGE_CENSUS`, `TN_STARTUP_IMAGE_TIMEOUT`, `TN_STARTUP_OFFSCREEN_BYTES`). Related: `PRD-951`, `PRD-952`, `PRD-953`.

## Context

Inspection of the top-10 `TN_*` telemetry events shows that 6 of the 10 codes are already covered by `PRD-951`, `PRD-952`, and `PRD-953`, while the remaining 4 high-volume codes (~1,515 events) stem from local profiling/authoring diagnostics being ingested as crash telemetry and from live-renderer startup-readiness timing bugs:

1. **`TN_PROGRAM_LATE` (`506` events):** `packages/runtime-native/src/engine/renderer/renderer_program.cpp:576` prints debug-only late-shader precache lines to `stderr` (`std::fprintf(stderr, "TN_PROGRAM_LATE ...")`), which Emscripten routes through `console.error` so `packages/core/src/telemetry.ts` reports every late program build as an `error` event.
2. **`TN_BRIDGE_CENSUS` (`489` events):** `packages/three-native/src/bridge-meter.ts:165` explicitly documents *"It is not a warning"*, yet `packages/three-native/src/browser-backend.ts:305` routes the line through `console.warn` instead of `console.log` (unlike `TN_FRAME_BUDGET` at `packages/core/src/frame-budget.ts:801`), causing `telemetry.ts` to upload profiling census lines.
3. **`TN_STARTUP_IMAGE_TIMEOUT` (`294` events):** Beyond the dead-renderer failure fixed in `PRD-951` AC-5, two live-renderer bugs remain in `packages/core/src/startup-readiness.ts`:
   - `#finishFrameWindow()` (`:527`) arms the 3 s `STARTUP_IMAGE_TIMEOUT_MS` deadline before game `startup.hold()` promises settle, triggering spurious timeouts whenever a game hold exceeds 3 s before revealing.
   - `#armImageDeadline()` (`:426-448`) runs a raw 3 s wall-clock `setTimeout` even while `document.hidden === true` in a backgrounded browser tab where `requestAnimationFrame` is paused/throttled; `cancel()` (`:212-222`) also does not clear `#imageTimer`.
4. **`TN_STARTUP_OFFSCREEN_BYTES` (`226` events):** Intentional dev authoring advice emitted via `console.warn` (`packages/core/src/game-startup.ts:583-585`, contract-tested in `packages/core/__tests__/startup-offscreen-bytes.spec.ts`), not an engine fault, yet uploaded to Cloudflare by `packages/core/src/telemetry.ts:142-153`.

## Solution

```mermaid
flowchart LR
  P1["Phase 1: Demote TN_BRIDGE_CENSUS & TN_PROGRAM_LATE channels"] --> O1["Zero console.warn / stderr escalation on profiling markers"]
  P2["Phase 2: Fix live hold & visibility timing in StartupReadiness"] --> O2["3s image deadline waits for holds and visible frames"]
  P3["Phase 3: Filter non-fault local markers in telemetry.ts"] --> O3["Local warnings/playtests preserved, zero noise uploaded"]
```

- **Phase 1 (Bridge census & late-program output channels):** Route `createBridgeMeter` reporting in `packages/three-native/src/browser-backend.ts:305` through `console.log` (matching `packages/core/src/frame-budget.ts:801`) and write `TN_PROGRAM_LATE` in `packages/runtime-native/src/engine/renderer/renderer_program.cpp:576` to `stdout`, preserving playtest `TN_BRIDGE_CENSUS` parsing and `renderer.lateProgramBuilds()` accounting (`late_program_builds_only_after_reveal`).
- **Phase 2 (Startup image timeout on holds & hidden tabs):** Remove the premature `#armImageDeadline()` call from `#finishFrameWindow()` in `packages/core/src/startup-readiness.ts:527` so the 3 s `STARTUP_IMAGE_TIMEOUT_MS` timer only arms in `#resolveIfComplete()` once all `startup.hold()`s settle. Defer/pause the image deadline while `document.hidden === true` and resume on `visibilitychange` when visible, clearing timers and listeners on cancel/finish/fail.
- **Phase 3 (Telemetry exclusion of local authoring/profiling markers):** Exclude non-fault local diagnostic markers (`TN_STARTUP_OFFSCREEN_BYTES`, `TN_ASSET_UNUSED`, `TN_BRIDGE_CENSUS`, `TN_PROGRAM_LATE`, `TN_FRAME_BUDGET`) from Cloudflare crash-telemetry reporting in `packages/core/src/telemetry.ts:147-153` while leaving local console output and playtest capture intact.

## Non-Goals

- Silencing local `TN_STARTUP_OFFSCREEN_BYTES` or `TN_ASSET_UNUSED` console warnings or altering `packages/core/__tests__/startup-offscreen-bytes.spec.ts` warning behavior.
- Changing `TN_ASSETS_STREAM_FAILED`, `TN_SCENE_LOAD_FAILED`, `TN_START_FAILED`, `TN_RENDERER`, `TN_WASM_RENDERER_LOST`, or `TN_DEVICE_LOST` (`PRD-951`, `PRD-952`, `PRD-953`).
- Removing `renderer.lateProgramBuilds()` or disabling playtest `TN_BRIDGE_CENSUS` emission when `engineCost` / `TN_DEBUG` is requested.

## Acceptance Criteria

- [x] AC-1 [local]: `createBridgeMeter` in `packages/three-native/src/browser-backend.ts:305` reports `TN_BRIDGE_CENSUS` via `console.log` with zero `console.warn` calls, while playtest `engineCostWindows` parsing continues to pass — proof: `pnpm exec vitest run packages/three-native/__tests__/debug-telemetry.spec.ts packages/three-native/__tests__/bridge-reads.spec.ts packages/playtest/__tests__/engine-cost.spec.ts` — Evidence: All 38 bridge/debug/playtest tests passed. Census arrives through log, warning output is empty for the census marker, and census windows still parse.
- [x] AC-2 [local]: `TN_PROGRAM_LATE` in `packages/runtime-native/src/engine/renderer/renderer_program.cpp:576` writes to `stdout` rather than `stderr` while preserving `renderer.lateProgramBuilds()` counts — proof: `pnpm --filter @threenative/runtime-native native:build && pnpm --filter @threenative/runtime-native wasm:build && pnpm --filter @threenative/runtime-native native:test:cpp` — Evidence: The focused C++ regression passed both stream checks and the 0-to-1 count. Desktop and both Wasm variants built. All 60 enabled native C++ suite tests passed.
- [x] AC-3 [local]: `StartupReadiness` arms `STARTUP_IMAGE_TIMEOUT_MS` only after all `startup.hold()`s settle, pauses/defers the deadline while `document.hidden === true` until `visibilitychange` restores visibility, and clears image timers/listeners on `cancel()` — proof: `pnpm exec vitest run packages/core/__tests__/startup-readiness.spec.ts` — Evidence: All 40 tests passed, including a hold longer than 3 s, both hidden-tab transitions and cleanup after cancellation, reveal or failure.
- [x] AC-4 [local]: `packages/core/src/telemetry.ts` drops non-fault local authoring/profiling markers (`TN_STARTUP_OFFSCREEN_BYTES`, `TN_ASSET_UNUSED`, `TN_BRIDGE_CENSUS`, `TN_PROGRAM_LATE`, `TN_FRAME_BUDGET`) with zero POST requests while preserving local console output and continuing to report real fault markers — proof: `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts packages/core/__tests__/startup-offscreen-bytes.spec.ts` — Evidence: All 39 telemetry/offscreen-byte tests passed. All five markers printed with zero uploads and all 50 fault quota slots stayed available.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Bridge census log channel | `createBrowserBackend` -> `createBridgeMeter` (`browser-backend.ts:305`) | Routes via `console.log` instead of `console.warn`; `engine-cost.ts` unchanged | AC-1 |
| Late shader precache output stream | `Renderer::buildProgram` (`renderer_program.cpp:576`) | Writes `TN_PROGRAM_LATE` to `stdout` instead of `stderr` | AC-2 |
| Hold-aware & visibility-aware image deadline | `StartupReadiness` (`startup-readiness.ts:426-541`) | Drops premature `#finishFrameWindow()` arm; pauses on `document.hidden` | AC-3 |
| Non-fault local diagnostic filter | `installTelemetry` `record()` (`telemetry.ts:142-153`) | Excludes local authoring/profiling `TN_*` markers from remote POSTs | AC-4 |

## Execution Phases

#### Phase 1: Route `TN_BRIDGE_CENSUS` and `TN_PROGRAM_LATE` out of warning/error streams
**Status:** DONE
**Files:** `packages/three-native/src/browser-backend.ts`, `packages/three-native/__tests__/debug-telemetry.spec.ts`, `packages/runtime-native/src/engine/renderer/renderer_program.cpp`, `packages/runtime-native/tests/native-engine/render_database_test.cpp`
**Implementation:** Red-green test `browser-backend.ts:305` using `console.log` for `TN_BRIDGE_CENSUS`, and switch `renderer_program.cpp:576` from `stderr` to `stdout` while asserting `stdout` vs `stderr` and `lateProgramBuilds()` in C++ tests and rebuilding native + Wasm + native coverage.
- [x] Write red-green unit & C++ tests and switch `TN_BRIDGE_CENSUS` (`browser-backend.ts:305`) to `console.log` and `TN_PROGRAM_LATE` (`renderer_program.cpp:576`) to `stdout`; rebuild native/Wasm and refresh `docs/verification/native-coverage-2026-08-28.md` — proof: `pnpm exec vitest run packages/three-native/__tests__/debug-telemetry.spec.ts packages/three-native/__tests__/bridge-reads.spec.ts packages/playtest/__tests__/engine-cost.spec.ts` and `pnpm --filter @threenative/runtime-native native:test:cpp` and `pnpm --filter @threenative/runtime-native wasm:build` and `pnpm --filter @threenative/runtime-native native:coverage` — covers AC-1, AC-2. Result: Browser census tests, focused native regression, both builds and the C++ suite passed. The coverage report was regenerated from 53 native contract targets and the engine cases.

#### Phase 2: Defer `STARTUP_IMAGE_TIMEOUT_MS` behind active holds and hidden tabs
**Status:** DONE
**Files:** `packages/core/src/startup-readiness.ts`, `packages/core/__tests__/startup-readiness.spec.ts`
**Implementation:** Remove `#armImageDeadline()` from `#finishFrameWindow()`, arm only in `#resolveIfComplete()` after holds settle, gate/pause the 3 s image timer while `document.hidden === true` and resume on `visibilitychange`, and clean up timer + listener on reveal/cancel/fail.
- [x] Write red-green `startup-readiness` specs for >3 s holds, backgrounded `document.hidden === true` tabs, and `cancel()` cleanup, then implement hold-after and visibility-aware image deadline handling — proof: `pnpm exec vitest run packages/core/__tests__/startup-readiness.spec.ts` — covers AC-3. Result: 40 tests passed.

#### Phase 3: Exclude non-fault local diagnostic markers from Cloudflare telemetry
**Status:** DONE
**Files:** `packages/core/src/telemetry.ts`, `packages/core/__tests__/telemetry.spec.ts`
**Implementation:** Add a `NON_FAULT_MARKERS` filter in `telemetry.ts` after extracting `code` so `TN_STARTUP_OFFSCREEN_BYTES`, `TN_ASSET_UNUSED`, `TN_BRIDGE_CENSUS`, `TN_PROGRAM_LATE`, and `TN_FRAME_BUDGET` still log locally via `original.apply(...)` without sending Cloudflare events or consuming session quota.
- [x] Write red-green telemetry specs proving `TN_STARTUP_OFFSCREEN_BYTES` and local profiling markers do not upload while keeping local `console.warn` output and real fault uploads (`TN_SCENE_LOAD_FAILED`, `TN_START_FAILED`), and pass all repo guard/budget checks — proof: `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts packages/core/__tests__/startup-offscreen-bytes.spec.ts` plus `pnpm budgets && pnpm typecheck && pnpm lint && pnpm check:docs` — covers AC-4. Result: All 39 telemetry/offscreen-byte tests and all 162 guard tests passed. Typecheck, lint, budgets and docs each exited 0.
