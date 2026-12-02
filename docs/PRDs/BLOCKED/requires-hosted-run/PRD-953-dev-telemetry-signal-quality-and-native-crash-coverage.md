---
prd_contract: v1
---

# PRD-953 — Close dev telemetry signal-quality and native crash-coverage blind spots

**Status:** BLOCKED — all local acceptance criteria verified. Windows and macOS live qualification remains open.
**Priority:** P2 — Windows and macOS live native crash replay and ingestion still need qualification.
**Complexity:** 6 (HIGH) — 3 implementation files (1), async-signal-safe crash handler & breadcrumb state (+2), TS/C++ build boundary (+2), Cloudflare telemetry API payload (+1); risk override: HIGH — touches security/privacy boundary (dev-only telemetry gate, allowlisted desktop network seam, PII-free signal handler)
**Owner:** João
**Depends on:** None. Prior art: `PRD-905` (`docs/PRDs/done/PRD-905-engine-telemetry-reports-tn-errors-to-cloudflare.md`), `PRD-918` (`docs/PRDs/done/PRD-918-dev-dashboard-studio-theme-settings-and-telemetry.md`). Source audit: `docs/verification/engine-crash-telemetry-cloudflare-2026-12-01.md`. Related: `PRD-951`, `PRD-952`.

## Context

`docs/verification/engine-crash-telemetry-cloudflare-2026-12-01.md` verified that Cloudflare `tn_engine_events` is receiving web dev telemetry cleanly (1,004 sampled rows / ~1,095 est events in 24h) and confirmed `PRD-918`'s production gate keeps `prod` builds silent (`0.3.28` and `0.3.29` sent zero `prod` events), while documenting four measurement and native-coverage blind spots:

1. **No launch denominator & fault cascade amplification:** `packages/core/src/telemetry.ts` emits only `TN_*` errors and warnings with zero session-start/launch count to compute crash rate. Simultaneously, a single underlying fault emits 3-4 separate error rows (`TN_WASM_DEVICE_ERROR` + `TN_WASM_RENDERER_LOST` + `TN_DEVICE_LOST`; `TN_SCENE_LOAD_FAILED` + `TN_STARTUP_FAILED` + `TN_START_FAILED`; duplicate `TN_RENDERER` / `TN_WASM_PREPARE` / `TN_WASM_COMPILE`), inflating raw error totals.
2. **Backend misattribution on early warnings & WebGL2 fallback:** `TN_UI_UNMARKED_CONTROLS` logged `backend: "unknown"` in 2 sessions when emitted before `__TN_ENGINE__` initialized, and `packages/create-threenative/src/web-engine.ts:477-478` sets `globalThis.__tnWebEngineFallback` alongside `globalThis.__TN_ENGINE__ = "threejs"`, making owned-engine fallback sessions indistinguishable from intentional `engine: "threejs"` sessions unless `packages/core/src/telemetry.ts:158` reads `__tnWebEngineFallback`.
3. **Default desktop player telemetry blind spot:** `packages/core/src/telemetry.ts:130` checks `typeof globalValue("__httpRequestAsync") !== "function"` and disables reporting (`TN_TELEMETRY off (no network)`) because the default desktop player (`packages/runtime-native/src/engine/player/core-host.mjs:99-102`) rejects all network URLs (`TN_NATIVE_FETCH_NETWORK_UNSUPPORTED`). Consequently, `tn_engine_events` shows zero Windows records since Nov 26 UTC and zero Linux records since Nov 23 UTC.
4. **Hard native process crashes are invisible:** `packages/runtime-native/src/platform/crash_handlers.cpp:39-56` writes `[Mystral] Caught signal ...` to stderr and exits via `_exit(1)`. Android intentionally leaves fatal signal disposition to `debuggerd` (`LeaveToPlatform`), which must remain untouched, whereas desktop hard crashes leave no durable breadcrumb for the next dev launch to report.
5. **Hard privacy & production invariant:** Production builds (`prod`) must emit zero network telemetry requests, and crash breadcrumbs / telemetry events must contain zero user file paths, game source snippets, or PII.

## Solution

```mermaid
flowchart LR
  P1["Phase 1: Dev launch event + cascade dedup + backend tags in telemetry.ts"] --> S1["Actionable crash rates without fault inflation"]
  P2["Phase 2: Allowlisted dev telemetry POST seam in core-host.mjs"] --> S2["Restores desktop dev telemetry without opening network fetch"]
  P3["Phase 3: Async-signal-safe desktop crash breadcrumb -> next-launch report"] --> S3["Captures native desktop crashes while preserving Android debuggerd"]
```

- **Phase 1 (Launch denominator, cascade dedup, and backend attribution):** Emit one dev-only `TN_SESSION_START` event per dev session under the exact `PRD-918` dev-only gate (`prod` remains silent) inside `packages/core/src/telemetry.ts`. Deduplicate redundant downstream cascade errors within the same fault chain (keeping the root `TN_*` signature) and derive `"wasm"`, `"threejs"`, or `"wasm-fallback"` inside `packages/core/src/telemetry.ts` by reading `globalThis.__TN_ENGINE__` and `globalThis.__tnWebEngineFallback` directly.
- **Phase 2 (Allowlisted desktop player dev telemetry seam):** Expose a narrow dev-only telemetry POST seam inside `packages/runtime-native/src/engine/player/core-host.mjs` allowlisted exclusively to the telemetry ingestion endpoint (all other URLs continue throwing `TN_NATIVE_FETCH_NETWORK_UNSUPPORTED`) and wire `packages/core/src/telemetry.ts:130` to use it in desktop dev mode while making zero network requests in `prod`.
- **Phase 3 (Desktop crash breadcrumb & next-launch dev report):** On desktop platforms inside `packages/runtime-native/src/platform/crash_handlers.cpp:39-56`, write a small async-signal-safe breadcrumb file (signal number, engine version, platform, UTC epoch — zero paths/PII, POSIX `open`/`write`/`close` or Win32 equivalents) before `_exit(1)`, keeping Android's `LeaveToPlatform` invariant unchanged. On the next launch, read and unlink the breadcrumb once, emit `TN_NATIVE_CRASH_PREVIOUS` in dev mode (or unlink silently in `prod`), and guard against duplicate reports.

## Non-Goals

- Sending telemetry from production builds (`prod` stays completely silent per `PRD-918`).
- Enabling general arbitrary network `fetch` inside `packages/runtime-native/src/engine/player/core-host.mjs`.
- Overriding Android `debuggerd` (`LeaveToPlatform`) or uploading native minidumps / symbolicated stack traces containing user paths.

## Acceptance Criteria

- [x] AC-1 [local]: Dev launches emit one `TN_SESSION_START` event per session with `"wasm"`, `"threejs"`, or `"wasm-fallback"` backend attribution (zero `"unknown"` labels and zero network events in `prod`) — proof: `pnpm --filter @threenative/core test` (session-start, prod-gate, and backend-attribution unit specs) — Evidence: focused telemetry specs red (launch event and backend tags absent) → green, 26 passed including production silence. Core package test passed.
- [x] AC-2 [local]: Downstream fault cascades (`TN_WASM_DEVICE_ERROR` -> `TN_WASM_RENDERER_LOST` -> `TN_DEVICE_LOST`; `TN_SCENE_LOAD_FAILED` -> `TN_STARTUP_FAILED` -> `TN_START_FAILED`) emit one primary error per root fault while preserving root-cause fidelity — proof: `pnpm --filter @threenative/core test` (cascade-dedup unit spec) — Evidence: focused cascade specs red (duplicate wrappers and cascading errors) → green, preserving distinct faults and multiline Wasm diagnostics. Oversized startup causes went from three rows to one in `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts` (34 passed). Core package test passed.
- [x] AC-3 [local]: The default desktop player (`core-host.mjs`) delivers dev-only telemetry via an allowlisted POST seam while rejecting arbitrary URLs with `TN_NATIVE_FETCH_NETWORK_UNSUPPORTED` and making zero requests in `prod` — proof: `pnpm --filter @threenative/runtime-native test && pnpm --filter @threenative/core test` (desktop dev-vs-prod transport and allowlist rejection specs) — Evidence: core transport red (no desktop calls) → green. Player seam and package marking red (2 failed) → green. Real Linux V8 player sent only POSTs to the allowlisted route over a loopback TLS capture, rejected arbitrary fetch, and sent zero in prod even with inherited `DEV_MODE=1`.
- [x] AC-4 [local]: On Linux desktop, a fatal signal in `crash_handlers.cpp` writes an async-signal-safe PII-free breadcrumb before `_exit(1)` (Android retains `LeaveToPlatform`), and the next dev launch reports `TN_NATIVE_CRASH_PREVIOUS` once and deletes the breadcrumb (unlinking silently with zero requests in `prod`) — proof: `pnpm native:build`, `node --test packages/runtime-native/tests/crash-breadcrumb.node.mjs`, and `pnpm exec vitest run packages/core/__tests__/telemetry.spec.ts` — Evidence: five core replay and cleanup cases red → green. Compiled Linux SIGABRT subprocess red (missing breadcrumb support) → green, including concurrent next launches and preserved LeaveToPlatform. Real V8 player replayed once and deleted the disk record. Prod deleted it silently with zero POSTs.

## Blocked on

- Live end-to-end verification of Windows and macOS desktop crash breadcrumbs and Cloudflare ingestion on non-Linux hosts remains unverified. Windows and macOS runners or physical hardware unblock this deferred proof. The local Linux transport check used loopback TLS.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Dev launch event & cascade dedup | `packages/core/src/telemetry.ts` `telemetryBackend()` reading `__TN_ENGINE__` & `__tnWebEngineFallback` | Adds dev-only `TN_SESSION_START`, `"wasm-fallback"` tag, and cascade filter | AC-1 / AC-2 |
| Desktop player telemetry POST seam | `packages/runtime-native/src/engine/player/core-host.mjs` `__tnSendTelemetry` -> `telemetry.ts` | Adds narrow allowlisted dev POST transport alongside `TN_NATIVE_FETCH_NETWORK_UNSUPPORTED` | AC-3 |
| Desktop hard-crash breadcrumb | `packages/runtime-native/src/platform/crash_handlers.cpp` `writeCrashBreadcrumb()` -> next launch in `telemetry.ts` | Writes async-signal-safe breadcrumb on desktop (keeps Android `LeaveToPlatform`) | AC-4 |

## Decisions

- Reuse the existing dev launch setting and the existing production build marker. Both desktop packaging paths write a production marker before game code runs.
- Keep one record for each installed bundle in SDL’s per-user preferences directory. The signal handler publishes only the signal, native runtime version, platform and UTC epoch. A launch atomically claims and deletes the record before telemetry applies the existing consent and production gates.

## Execution Phases

#### Phase 1: Dev launch denominator, cascade deduplication, and backend attribution
**Status:** DONE
**Files:** `packages/core/src/telemetry.ts`, `packages/core/__tests__/`
**Implementation:** Record a dev-only launch event under the existing `prod` gate inside `telemetry.ts`, read `globalThis.__tnWebEngineFallback` and `__TN_ENGINE__` so `"wasm-fallback"` stays distinct from `"threejs"` without modifying `renderer.ts`, initialize backend attribution early, and filter redundant downstream cascade codes.
- [x] Emit dev-only `TN_SESSION_START` once per session under the existing `prod` gate, derive `"wasm"` / `"threejs"` / `"wasm-fallback"` backend attribution from `__TN_ENGINE__` and `__tnWebEngineFallback`, and suppress redundant downstream cascade codes — proof: `pnpm --filter @threenative/core test` — covers AC-1, AC-2. Initial focused suite red (9 failed) → green (26 passed). Repeated-marker and multiline-cause regressions also went red → green. Core package test passed.

#### Phase 2: Allowlisted dev telemetry transport for the default desktop player
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/player/`, `packages/runtime-native/src/platform/desktop_telemetry.cpp`, native bundlers, `packages/core/src/telemetry.ts`, `packages/runtime-native/tests/`
**Implementation:** Add a tightly scoped telemetry POST helper in `core-host.mjs` restricted to the dev telemetry endpoint and hook `telemetry.ts:130` to use it without weakening sandbox network restrictions for game code.
- [x] Expose a narrow dev-only telemetry POST seam in `core-host.mjs` strictly allowlisted to the ingestion endpoint (retaining `TN_NATIVE_FETCH_NETWORK_UNSUPPORTED` on all other URLs) and wire `packages/core/src/telemetry.ts:130` with zero requests in `prod` — proof: `pnpm --filter @threenative/runtime-native test && pnpm --filter @threenative/core test` — covers AC-3. Focused runtime suite 16 passed and core transport passed. A real V8 launch delivered two dev POSTs to loopback TLS and zero prod requests.

#### Phase 3: Async-signal-safe desktop crash breadcrumb and next-launch dev report
**Status:** DONE
**Files:** `packages/runtime-native/src/platform/crash_handlers.cpp`, desktop V8 player and legacy runtime entry points, `packages/core/src/telemetry.ts`, `packages/runtime-native` tests
**Implementation:** Pre-open or compute a fixed breadcrumb path at startup, write minimal PII-free crash metadata inside the desktop signal handler using async-signal-safe syscalls before `_exit(1)` (leaving Android `LeaveToPlatform` intact), and emit `TN_NATIVE_CRASH_PREVIOUS` once on the next dev launch while deleting the breadcrumb.
- [x] Write an async-signal-safe PII-free crash breadcrumb before `_exit(1)` on desktop in `crash_handlers.cpp:39-56` (preserving Android `LeaveToPlatform`), emit `TN_NATIVE_CRASH_PREVIOUS` once on next dev launch (silent unlink in `prod`), and delete the breadcrumb — proof: `pnpm native:build && pnpm --filter @threenative/core test && pnpm --filter @threenative/runtime-native test` — covers AC-4. Native build passed. Direct compiled breadcrumb probe passed (1/1) and final focused core telemetry passed (33/33). Real Linux V8 transport probe confirmed one replay, no duplicate on the following run, and silent prod unlink.

- Native coverage refresh for PR #840 passed. The Linux lane measured 82.15% line coverage across 53 native contract targets.
