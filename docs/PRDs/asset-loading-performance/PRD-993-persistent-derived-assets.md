---
prd_contract: v1
---

# PRD-993 — Reuse generated asset buffers across launches

**Status:** PARTIAL — Phase 1 and the web Phase 2 box landed; desktop two-process and Android eviction boxes remain open on unavailable hardware.
**Priority:** P2 — Native launches rebuild generated arrays that the browser can already memoize.
**Complexity:** 8 (HIGH) — 6–10 files, persistent storage, concurrent writers and native integration.
**Depends on:** [991](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) and the [992](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) measurements or documented deferral.

## Context

Choose the highest remaining deterministic generation cost on repeat startup. Start with one real seeded terrain or placement workload. Compare cache read plus validation against regeneration. Defer persistence if the saved wait is within noise.

## Solution

Extend `ctx.assets.memo` with a bounded app-private native store and retain browser CacheStorage. Include content identity, generator version, seed, parameters and layout in the key. Keep build identity for callers without explicit dependency identity. Validate lengths, types and checksum before use. Coalesce concurrent work, publish complete entries atomically and evict within a byte budget. Missing storage, quota errors or invalid data must regenerate safely and report the reason. Preserve an explicit bypass for paired measurements.

UE 5.8.3: Engine/Source/Developer/DerivedDataCache/Private/DerivedDataCacheKey.cpp:209 validates both bucket and hash. Separate namespaces from content identity.

## Integration Ledger

| Producer | Consumer | Contract |
| --- | --- | --- |
| `packages/core/src/asset-memo.ts` | Browser cache and native filesystem host | Same named typed arrays and safe fallback |
| `TN_ASSET_MEMO` | 991 trace and load benchmark | Hit, miss, rejected entry, read time and rebuilt bytes |

## Execution Phases

#### Phase 1: Reuse only valid results
- [x] Identical inputs share work while changed inputs invalidate only dependent entries. proof: `pnpm exec vitest run packages/core/__tests__/asset-memo.spec.ts`.
  — 2026-12-16: 15/15 passed. Covers concurrent coalescing and retry, pending cache-write coalescing, canonical identity invalidation (content, version, seed, params, layout; order-insensitive params), explicit bypass, corrupt-entry rejection/delete/rebuild with reason, quota failure reporting, checksum/length/type validation, and the mocked native store bridge including corrupt native entries and quota failure.
- [x] Quota exhaustion, corrupt lengths and partial writes regenerate valid arrays under the storage cap. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with filesystem faults.
  — 2026-12-16: `threenative-derived-asset-store-test` passed (direct and CTest #25): round-trip across relaunch, corrupt header/length/checksum/key-digest rejection+deletion, partial temp file ignored, budget eviction and over-budget refusal, read-only directory fail-soft, and namespace separation. Full `sh scripts/xvfb.sh pnpm --filter @threenative/runtime-native native:test:cpp`: 60/63 passed, with the same 3 pre-existing X11-display failures PRD-991 recorded (`threenative-webgpu-comprehensive-test`, `threenative-runtime-platform-comprehensive-test`, `threenative-cli-network-fs-test` XIO); `pnpm exec vitest run packages/core/__tests__/asset-memo.spec.ts` covers quota failure, corrupt entries and native bridge faults through JS.

#### Phase 2: Verify process restarts
- [x] A relaunched browser skips generation on a hit and reproduces the bypassed output hash. proof: [paired benchmark](README.md#first-run) with memo counters.
  — 2026-12-16: five alternating paired cycles at 20000:40 on `intel/gen-12lp` (accepted loads before 1.77–1.97, max 1.79–2.33): repeat ready hit median **1,387 ms** (1,293–1,483) vs bypass **1,692 ms** (1,572–1,772), saving **305 ms** vs 200 ms bypass spread; hit read/validate median 26 ms sky + 7 ms planting = 33 ms vs bypass rebuild 351 ms + 87 ms = 438 ms; hit and bypass values hashed identically (`ef7b3d5e`, `d53f10f4`).
- [ ] Two desktop processes reuse the same completed entry. proof: `pnpm native:verify:desktop` twice against one app-private store with generation counts.
  — 2026-12-16: BLOCKED on this Debian laptop: no RTX desktop host; exact command recorded for a desktop lane in `## Blocked on`. Not claimed.
- [ ] Android recovers after eviction. proof: `node packages/runtime-native/scripts/measure-cold-start.mjs --device "$serial" --config "$config" --launches 3 --optimization -O2` with an empty, populated and evicted test cache.
  — 2026-12-16: BLOCKED: no physical Android device attached; `measure-cold-start.mjs` refuses emulator serials. Exact command recorded in `## Blocked on`. Not claimed.

## Acceptance Criteria

- [x] AC-1 Repeat readiness beats regeneration outside baseline spread for the measured workload. proof: [five paired cycles](README.md#first-run) with the 991 trace and cache bypass.
  — 2026-12-16: hit repeat median 1,387 ms vs bypass 1,692 ms, saving 305 ms > 200 ms bypass spread and > ~85 ms (5% of repeat ready); paired cycle median savings 397, 352.5, 261.5, 301 and 172 ms.
- [x] AC-2 Cold readiness stays within baseline spread. proof: [first visits](README.md#first-run) with writes enabled and bypassed.
  — 2026-12-16: writes-enabled cold median 2,761 ms (2,717–2,938, spread 221) vs bypassed 3,002 ms (2,918–3,049, spread 131); the 241 ms difference is inside the combined 332 ms cold range (2,717–3,049) and writes-enabled was faster, so no cold regression.

## Decision

**2026-12-16 — PERSIST: repeat readiness saves 305 ms outside noise and above 5%; bounded native store and memo identity implemented.**

- **Pick.** Caller search found 28 shipped templates using `ctx.assets.memo`: 27 memoize `cloudTextures()` (3,145,728 bytes of Float32 arrays), while Collectathon memoizes both its island sky (`skyPixels(1, 2048)` plus fill and ripples: 8,683,688 bytes) and its planting record (`planPlanting`: 3,509,736 bytes) on the blocking load path, 12,193,424 bytes total. Same-laptop generator probe: Collectathon sky+ripples 765–770 ms vs starter clouds 272–345 ms; in the browser bypass arm Collectathon rebuilds sky in median 351 ms plus planting in 87 ms. Collectathon is the largest deterministic generation cost.
- **Gate method.** Production Collectathon dist (`pnpm bench:load --kit collectathon --prepare ~/.cache/fleet-p993/collectathon3`), five alternating paired cycles, each invocation `sh scripts/xvfb.sh pnpm --silent bench:load --dist <dist> --network 20000:40 --runs 1 --asset-trace --json` with `TN_LOAD_BENCH_MARKS`; bypass arm adds `TN_LOAD_BENCH_INIT=~/.cache/fleet-p993/memo-bypass.js` setting `globalThis.__TN_ASSET_MEMO_BYPASS__ = true`. Every invocation waited for 1-minute load < 2 and recorded load before and every 300 ms during; accepted runs all used `intel/gen-12lp` with sampled max ≤ 2.33. 10 of 45 attempts accepted (35 adapter-none flakes discarded); the foreign rpg-api load test was waited out before timing. Raw runs/marks remain in `~/.cache/fleet-p993/runs3/` until review.
- **Repeat result.** Hit median 1,387 ms (1,293–1,483, spread 190) vs bypass 1,692 ms (1,572–1,772, spread 200), saving 305 ms; `TN_ASSET_MEMO` read median 26 ms sky + 7 ms planting = 33 ms validate/read vs 351 ms + 87 ms = 438 ms rebuild. Blocking median 179 ms vs 517 ms; both arms' `hash` fields matched per key.
- **Decision.** The saved wait is outside noise and above 5% of repeat ready: keep browser CacheStorage and add the bounded app-private native store, envelope checksum, atomic publish, byte-budget eviction and explicit dependency identity/bypass described in Solution. Desktop two-process and Android eviction proofs require unavailable hardware and remain open below.

## Blocked on

- Two desktop processes reusing one completed entry: needs the RTX desktop host; run `pnpm native:verify:desktop` twice against one app-private store with generation counts. This Debian laptop has no RTX host and Intel/Xvfb presentation cannot run the packaged scene.
- Android eviction recovery: needs a physical Android device; `adb devices` shows none here and `measure-cold-start.mjs` refuses emulator serials. Exact command: `node packages/runtime-native/scripts/measure-cold-start.mjs --device "$serial" --config "$config" --launches 3 --optimization -O2` with empty, populated and evicted test caches.

## Non-Goals

Keep packaged meshes in the cook. Defer OPFS, PCM, GPU-specific texture payloads, navigation and collider storage until separately measured. [PRD-252](../done/PRD-252-imported-meshes-cook-portable-compound-colliders.md) documents a failed determinism check.
