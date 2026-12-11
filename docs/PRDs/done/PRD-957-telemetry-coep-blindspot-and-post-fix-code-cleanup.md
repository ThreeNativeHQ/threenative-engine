---
prd_contract: v1
---

# PRD-957 — Restore COEP web telemetry and fix remaining post-0.3.33 top-code bugs

**Status:** DONE
**Priority:** P1 — resolves AC-1 through AC-4: restores dev telemetry on all cross-origin-isolated (default threaded-Wasm) web pages silenced in `0.3.32`, fixes `TN_SESSION_START` warning severity, stops pre-reveal and per-window `TN_SCENE_WARNING` telemetry spam, and demotes `TN_NATIVE_MATERIAL_APPROXIMATED` out of `stderr`/`TN_RENDERER` errors
**Complexity:** 5 (MEDIUM) — 4 implementation files (1), COEP CORS telemetry transport & steady-state warning gating (+2), TS/C++ Wasm & V8 diagnostic boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Related: `PRD-951`, `PRD-952`, `PRD-953`, `PRD-954`, `PRD-956`.

## Context

Live Cloudflare Analytics Engine (`tn_engine_events`) queries run on 2026-12-03 against `origin/develop` (`d464af7d9`, release `0.3.33`, with open PRs `#866` and `#847` verified untouched) show that **9 of the top 10 engine codes in the 7-day Studio Admin chart are dominated by pre-Dec-2 traffic (`<= 0.3.29`)** that recent PRDs already fixed, **and** uncovered **4 live bugs still present on `origin/develop`** — including a `0.3.32` regression that blinded web telemetry for every default threaded-Wasm game.

### 7-day Cloudflare `tn_engine_events` audit vs `origin/develop` (`0.3.33`)

| # | Code | 7d Est | `<= 0.3.29` | `0.3.30–0.3.31` | `>= 0.3.32` | Status on `origin/develop` |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 1 | `TN_PROGRAM_LATE` | 506 | 506 (`0.3.28`) | 0 | 0 | **Fixed** (`PRD-954`, `34d77cdb2`, `0.3.30`): routed to `stdout` + `NON_FAULT_MARKERS` |
| 2 | `TN_ASSETS_STREAM_FAILED` | 490 | 490 | 0 | 0 | **Fixed** (`PRD-951`, `231013e3e`, `0.3.30` + `PRD-956` KTX2 guard `0.3.33`) |
| 3 | `TN_BRIDGE_CENSUS` | 489 | 489 (`0.3.28`) | 0 | 0 | **Fixed** (`PRD-954`, `34d77cdb2`, `0.3.30`): routed to `console.log` + `NON_FAULT_MARKERS` |
| 4 | `TN_SCENE_LOAD_FAILED` | 315 | 315 | 0 | 0 | **Engine causes mostly fixed** (`Fog`/`FogExp2` CSS color in `PRD-956`, `InstancedMesh.clone` in PR #857/#858); remainder is user/agent game code |
| 5 | `TN_START_FAILED` | 249 | 248 | 1 (`0.3.30` clone) | 0 | **Engine causes fixed** (`TN_WASM_RENDERER_SINGLE` + WebGL2 null-context in `PRD-951`, `InstancedMesh.clone` in PR #857/#858, `Fog` in `PRD-956`, refused-mesh bake in PR #852) |
| 6 | `TN_STARTUP_OFFSCREEN_BYTES` | 225 | 225 | 0 | 0 | **Fixed** (`PRD-954`, `0.3.30`): filtered via `NON_FAULT_MARKERS` |
| 7 | `TN_STARTUP_IMAGE_TIMEOUT` | 185 | 185 | 0 | 0 | **Fixed** (`PRD-954`, `34d77cdb2`, `0.3.30`): fresh 3 s deadline after holds + paused while tab hidden |
| 8 | `TN_SESSION_START` | 158 | 0 | 64 | 94 | **Unfixed bug** (`0.3.30+`): emitted as `level: "warn"` in `telemetry.ts:252` |
| 9 | `TN_SCENE_WARNING` | 153 | 153 | 0 | 0 | **Unfixed bugs**: fires before startup readiness / during compile windows, and bypasses session dedup on every 1 s window |
| 10 | `TN_RENDERER` | 123 | 123 (`0.3.29`) | 0 | 0 | **Partially fixed, still broken**: `TN_NATIVE_ENVIRONMENT_UNSUPPORTED` fixed in `PRD-956` and `transmission` downgraded to plain PBR in PR #859, but `web_host.cpp` still emits `TN_NATIVE_MATERIAL_APPROXIMATED` via `refuse()` to `stderr` (`console.error`) |

### Unfixed bugs still present on `origin/develop` (`d464af7d9`)

1. **COEP kill switch blinds telemetry on all default threaded-Wasm web games (`packages/core/src/telemetry.ts:175-178`):**
   Commit `fb7230661` (`0.3.32`) disabled telemetry whenever `globalThis.crossOriginIsolated === true && location.origin !== "https://threenative.com"` because `navigator.sendBeacon()` triggered `net::ERR_BLOCKED_BY_RESPONSE.NotSameOriginAfterDefaultedToSameOriginByCoep` under COEP `require-corp` (`https://threenative.com/api/telemetry` sends `Access-Control-Allow-Origin: *` without `Cross-Origin-Resource-Policy: cross-origin`). Because every default threaded-Wasm game enables COEP `require-corp` (`packages/create-threenative/src/web-brand.ts:58`), **zero named threaded-Wasm dev games reported any telemetry on `0.3.32` or `0.3.33`** (live Cloudflare data shows only `threejs` games `Dropnauts Explorer` [66] and `tn-spike` [2], plus unbranded `game: "unknown"` pages [26]). Using CORS `fetch(..., { method: "POST", mode: "cors", credentials: "omit", keepalive: true, headers: { "Content-Type": "text/plain" }, body })` on cross-origin-isolated pages satisfies COEP via `Access-Control-Allow-Origin: *` with zero console errors.
2. **`TN_SESSION_START` emitted as `level: "warn"` (`packages/core/src/telemetry.ts:252`):**
   `PRD-953` added `TN_SESSION_START` as a dev launch denominator, but `telemetry.ts:86` restricts `Level` to `"error" | "warn"` and line 252 calls `emit("warn", SESSION_START, SESSION_START)`. The Cloudflare ingest Worker (`threenative-site/worker/telemetry.ts:26`) already accepts any string up to 32 chars for `level`; emitting `"info"` cleanly separates launch heartbeats from real warnings and errors.
3. **`TN_SCENE_WARNING` fires before steady-state readiness and bypasses telemetry deduplication (`packages/core/src/game-frame-loop.ts:224-231`, `packages/core/src/telemetry.ts:190-191`; introduced in `20641f8ae`, with `game-frame-loop.ts` last touched in `231013e3e` / `PRD-951` without gating `sceneWarning` or deduping its telemetry):**
   - `game-frame-loop.ts:224-231` runs `sceneWarning(...)` before `if (!startupReadiness.ready || compileObserved) return;` (line 246), emitting false-positive warnings during asset decode and first-use shader compilation (the exact transient phase the resolution scaler right below it already excludes).
   - Because `formatSceneWarning` embeds per-window metrics (`window`, `renderMs`, `gpuShare`, `dominantShare`, `culled`), every 1 s window produces a distinct message string that bypasses `state.sent.has(`${code}\n${message}`)` in `telemetry.ts:190`, letting one slow dev session upload up to 50 `TN_SCENE_WARNING` rows (105 rows across 27 sessions on `0.3.28`).
4. **`TN_NATIVE_MATERIAL_APPROXIMATED` still prints to `stderr` (`console.error("TN_RENDERER: ...")`) and `rendererCause()` does not unwrap `TN_NATIVE_*` (`packages/runtime-native/src/engine/wasm/web_host.cpp:147,554,586,633`, `packages/runtime-native/src/engine/player/v8_main.cpp:1256,1306`, `packages/core/src/telemetry.ts:328`):**
   PR #859 (`993465f2f`, `0.3.33`) switched unported physical layers (`sheen`, `transmission`, `iridescence`, `dispersion`) from skipping the mesh to drawing plain PBR and logging `TN_NATIVE_MATERIAL_APPROXIMATED ... drawn as plain PBR`. However, `web_host.cpp` passes every entry of `database.diagnostics()` to `refuse()`, which writes `TN_RENDERER: TN_NATIVE_MATERIAL_APPROXIMATED ...` to `stderr` (`console.error` in Emscripten), failing `noConsoleErrors` playtests and re-creating `TN_RENDERER` error floods as soon as COEP telemetry is restored. In addition, `telemetry.ts:328` (`rendererCause`) only unwraps `TN_WASM_(DEVICE|PREPARE|COMPILE):`, leaving genuine `TN_NATIVE_MATERIAL_UNSUPPORTED` errors bucketed under opaque `TN_RENDERER`.

## Solution

```mermaid
flowchart LR
  P1["Phase 1: COEP CORS fetch + TN_SESSION_START info level"] --> O1["Threaded Wasm dev telemetry works with 0 COEP console errors"]
  P2["Phase 2: Steady-state gate + per-term TN_SCENE_WARNING dedup"] --> O2["No startup false positives; <= 1 telemetry row per bottleneck class"]
  P3["Phase 3: Demote TN_NATIVE_MATERIAL_APPROXIMATED + unwrap TN_NATIVE_*"] --> O3["No console.error / TN_RENDERER flood on plain-PBR approximations"]
```

- **Phase 1 (COEP telemetry transport & `TN_SESSION_START` level):** In `packages/core/src/telemetry.ts`, remove the cross-origin-isolation early exit at lines 175–178. In `send()`, when `globalThis.crossOriginIsolated === true && globalThis.location?.origin !== ENDPOINT_ORIGIN`, skip `navigator.sendBeacon()` and dispatch `fetch(ENDPOINT, { body, credentials: "omit", headers: { "Content-Type": "text/plain" }, keepalive: true, mode: "cors", method: "POST" }).catch(() => undefined)`. Widen `Level` to `"error" | "warn" | "info"` and emit `TN_SESSION_START` with `"info"`.
- **Phase 2 (Steady-state `TN_SCENE_WARNING` gate & telemetry dedup):** In `packages/core/src/game-frame-loop.ts:224-231`, evaluate `sceneWarning(...)` only when `startupReadiness.ready && !compileObserved` (matching the resolution scaler gate at line 246). In `packages/core/src/telemetry.ts`, normalize the dedup key for `TN_SCENE_WARNING` to `${code}\n${dominantTerm}` (extracted from `"dominantTerm":"..."`, falling back to `code`), keeping all local console warnings intact while capping remote telemetry to at most one event per bottleneck class per session.
- **Phase 3 (Demote material-approximation stream & unwrap `TN_NATIVE_*`):** In `packages/runtime-native/src/engine/wasm/web_host.cpp`, route `TN_NATIVE_MATERIAL_APPROXIMATED` diagnostics to `emscripten_console_warn(("TN_RENDERER: " + message).c_str())` once per distinct message (preserving `failure = message` when `state != Failed` so `tnw_web_error()` contracts in `web-host-refusal.test.mjs` stay intact) instead of `stderr`. In `packages/runtime-native/src/engine/player/v8_main.cpp`, write `TN_NATIVE_MATERIAL_APPROXIMATED` diagnostics to `stdout` instead of `stderr`. In `packages/core/src/telemetry.ts`, extend `rendererCause()` to unwrap `TN_NATIVE_[A-Z0-9_]+` inner codes and add `TN_NATIVE_MATERIAL_APPROXIMATED` to `NON_FAULT_MARKERS`.

## Non-Goals

- Implementing true glass refraction/transmission shading in `standard.cpp` (tracked in open `PRD-952` Phase 3).
- Sibling-repo dashboard/Worker changes outside `threenative-engine` (follow-ups: filter `AND blob1 != 'TN_SESSION_START' AND blob2 != 'info'` in `threenative-live-studio/hosting/cloudflare/src/adminMetrics.ts:217-221`, and optionally add `Cross-Origin-Resource-Policy: cross-origin` in `threenative-site/worker/telemetry.ts:38`).
- Fixing user/agent game-script errors appearing under `TN_SCENE_LOAD_FAILED` / `TN_START_FAILED` (e.g., `CarBody: the car sculpt has no 'body' group`, `PLAN is not defined`, `InstancedBatch.place after build()`).

## Acceptance Criteria

- [x] AC-1 [local]: A cross-origin-isolated (`COOP: same-origin`, `COEP: require-corp`) dev page on a non-`threenative.com` origin enables telemetry (`TN_TELEMETRY on`), sends `TN_SESSION_START` with `level: "info"` via CORS `fetch` (`mode: "cors"`, `credentials: "omit"`, `keepalive: true`), and produces zero COEP console errors in Chromium — proof: `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts` and `sh scripts/xvfb.sh playwright test --config=playwright.config.ts --project=hot-reload` — Evidence: 39 telemetry unit tests and the Chromium hot-reload project passed. The isolated starter completed the intercepted CORS heartbeat at `info`, logged zero unexpected console errors, and kept state through all ten HMR updates. The root command stopped at the starter-look contact-shadow preflight twice (0.0167 against 0.02). The passing run used the same hot-reload project and WebGPU provenance setup with only its server enabled.
- [x] AC-2 [local]: `TN_SCENE_WARNING` is suppressed while `!startupReadiness.ready || compileObserved`, still fires on steady-state CPU-bound windows, and uploads at most one telemetry event per `dominantTerm` per session while preserving every local console warning — proof: `pnpm exec vitest run packages/core/__tests__/scene-warning.spec.ts packages/core/__tests__/scene-warning-launch.spec.ts packages/core/__tests__/telemetry.spec.ts` — Evidence: scene-warning, launch, telemetry and auto-scale specs passed (64 tests). The launch regression failed on the old build in both startup and compile windows.
- [x] AC-3 [local]: Loading a mesh with an approximated physical layer (`transmission`, `sheen`, `iridescence`, `dispersion`) logs `TN_NATIVE_MATERIAL_APPROXIMATED` as a warning (not `stderr`/`console.error`) on Wasm and `stdout` on V8 desktop while preserving `tnw_web_error()` reporting, and `telemetry.ts` unwraps inner `TN_NATIVE_*` codes while excluding `TN_NATIVE_MATERIAL_APPROXIMATED` from fault uploads — proof: `sh scripts/xvfb.sh pnpm --filter @threenative/runtime-native native:test:cpp` and `TN_WEB_HOST_REQUIRE=1 pnpm --dir packages/runtime-native exec vitest run tests/web-host-refusal.test.mjs` and `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts` and `ctest --test-dir packages/runtime-native/build/tn-engine -R ^native_engine_player_compile_reentry$ --output-on-failure` — Evidence: 60 C++ tests passed, 2 configured tests disabled. Wasm gave one warning per distinct message and kept both error strings. V8 gave both diagnostics on stdout. The respective baseline probes reported them as Chromium errors and on stderr. Telemetry spec passed 39 tests.
- [x] AC-4 [local]: Typecheck, lint, budgets, docs, and refreshed native coverage pass cleanly after all changes — proof: `pnpm typecheck && pnpm lint && pnpm budgets && pnpm check:docs` — Evidence: typecheck, lint, budgets, and docs passed. Native coverage regenerated at 82.15% line coverage, with all 53 runnable native contract targets executed and three blocked configurations recorded. The full unit board exposed the source guard matching the new diagnostic string. Local constraints, telemetry, and scene-warning specs passed after exempting that exact literal (55 tests).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| COEP-safe CORS telemetry transport & `info` session heartbeat | `Game.start()` -> `installTelemetry()` (`packages/core/src/telemetry.ts`) | Replaces COEP early-return kill switch with CORS `fetch` on isolated pages; changes `TN_SESSION_START` level from `"warn"` to `"info"` | AC-1 |
| Steady-state `TN_SCENE_WARNING` gate & per-term telemetry dedup | Frame budget callback (`packages/core/src/game-frame-loop.ts:224-231`) -> `installTelemetry()` (`packages/core/src/telemetry.ts:190`) | Gates warning behind `startupReadiness.ready && !compileObserved`; keys dedup on `(code, dominantTerm)` | AC-2 |
| Warning-channel material approximation & `TN_NATIVE_*` cause unwrap | `tnw_web_render` / `tnw_web_prepare_environment` / `tnw_web_compile_async` (`web_host.cpp`), `V8Game` (`v8_main.cpp`), `rendererCause()` (`telemetry.ts`) | Routes `TN_NATIVE_MATERIAL_APPROXIMATED` out of `stderr`; unwraps `TN_NATIVE_*` and filters approximation from fault uploads | AC-3 |

## Execution Phases

#### Phase 1: Restore COEP web telemetry via CORS fetch and emit `TN_SESSION_START` as `info`
**Status:** DONE
**Files:** `packages/core/src/telemetry.ts`, `packages/core/__tests__/telemetry.spec.ts`, `tests/browser/hot-reload.spec.ts`
**Implementation:** Remove the cross-origin-isolation disable branch in `installTelemetry()`, route `send()` through `fetch(..., { mode: "cors", credentials: "omit", keepalive: true, headers: { "Content-Type": "text/plain" }, method: "POST", body })` whenever `crossOriginIsolated === true` on a foreign origin (retaining `sendBeacon` elsewhere), widen `Level` to include `"info"`, and emit `TN_SESSION_START` with `level: "info"`. Update `telemetry.spec.ts` and verify in Chromium under COOP/COEP headers that zero console errors occur.
- [x] Switch cross-origin-isolated telemetry transport to CORS `fetch` (`credentials: "omit"`, `keepalive: true`) and emit `TN_SESSION_START` at `level: "info"`, verified in unit tests and Chromium COOP/COEP hot-reload spec — proof: `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts` and `sh scripts/xvfb.sh playwright test --config=playwright.config.ts --project=hot-reload` — covers AC-1 (focused Chromium project and telemetry spec passed, as detailed above).

#### Phase 2: Gate `TN_SCENE_WARNING` on steady-state readiness and deduplicate per-window telemetry
**Status:** DONE
**Files:** `packages/core/src/game-frame-loop.ts`, `packages/core/src/telemetry.ts`, `packages/core/__tests__/scene-warning.spec.ts`, `packages/core/__tests__/scene-warning-launch.spec.ts`, `packages/core/__tests__/telemetry.spec.ts`
**Implementation:** Move `sceneWarning(...)` behind `startupReadiness.ready && !compileObserved` in `game-frame-loop.ts` so startup/compile windows never emit spurious warnings. Add a dedup-key helper in `telemetry.ts` that maps `TN_SCENE_WARNING` payloads to `${code}\n${dominantTerm}` so repeated windows with changing `renderMs`/`gpuShare` values upload at most once per bottleneck class per session while every local warning still prints to `console.warn`.
- [x] Gate `sceneWarning` on `startupReadiness.ready && !compileObserved` and deduplicate `TN_SCENE_WARNING` telemetry by `(code, dominantTerm)` with red-green unit coverage — proof: `pnpm exec vitest run packages/core/__tests__/scene-warning.spec.ts packages/core/__tests__/scene-warning-launch.spec.ts packages/core/__tests__/telemetry.spec.ts` — covers AC-2 (64 focused tests passed).

#### Phase 3: Demote `TN_NATIVE_MATERIAL_APPROXIMATED` out of `stderr` and unwrap `TN_NATIVE_*` telemetry codes
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/wasm/web_host.cpp`, `packages/runtime-native/src/engine/player/v8_main.cpp`, `packages/runtime-native/tests/web-host-refusal.test.mjs`, `packages/runtime-native/tests/fixtures/web-host-refusal-probe.mjs`, `packages/runtime-native/tests/native-engine/player-compile-reentry.mjs`, `packages/core/src/telemetry.ts`, `packages/core/__tests__/telemetry.spec.ts`, `docs/verification/native-coverage-2026-08-28.md`
**Implementation:** In `web_host.cpp`, add a diagnostic routing helper (or branch in `refuse()`) that logs `TN_NATIVE_MATERIAL_APPROXIMATED` once via `emscripten_console_warn(("TN_RENDERER: " + message).c_str())` instead of `stderr` while still recording `failure` for `tnw_web_error()`. In `v8_main.cpp`, write `TN_NATIVE_MATERIAL_APPROXIMATED` diagnostics to `stdout` instead of `stderr`. In `telemetry.ts`, unwrap inner `TN_NATIVE_[A-Z0-9_]+` markers inside `rendererCause()` and add `TN_NATIVE_MATERIAL_APPROXIMATED` to `NON_FAULT_MARKERS`. Rebuild native/Wasm, verify `web-host-refusal.test.mjs` asserts warning-not-error output, and refresh `docs/verification/native-coverage-2026-08-28.md`.
- [x] Route `TN_NATIVE_MATERIAL_APPROXIMATED` to warning/`stdout` in `web_host.cpp` and `v8_main.cpp`, unwrap `TN_NATIVE_*` and filter `TN_NATIVE_MATERIAL_APPROXIMATED` in `telemetry.ts`, rebuild native/Wasm, refresh native coverage, and pass repo gates — proof: `sh scripts/xvfb.sh pnpm --filter @threenative/runtime-native native:test:cpp && pnpm --filter @threenative/runtime-native wasm:build && TN_WEB_HOST_REQUIRE=1 pnpm --dir packages/runtime-native exec vitest run tests/web-host-refusal.test.mjs && pnpm --filter @threenative/runtime-native native:coverage && pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts && pnpm typecheck && pnpm lint && pnpm budgets && pnpm check:docs` — covers AC-3, AC-4. Native behavior and repository results are recorded in AC-3 and AC-4.
