---
prd_contract: v1
---

# PRD-975 — Keep live textures counted after a failed upgrade and release unused streams

**Status:** DONE (2026-12-12)
**Priority:** P1 — A failed upgrade can leave a live texture outside the configured camera budget.
**Complexity:** 3 (LOW) — 1–5 implementation files (+1), concurrent requests and release (+2). Risk override none.
**Owner:** João
**Depends on:** None

## Context

The engine can admit detail it cannot afford after a network error. A player should keep the last usable image while other visible textures continue to respect the configured pool. A game unloading a region should also be able to retire its partial downloads without destroying the loader.

### Review at f2dc9a3e6f

| Path | What works | Remaining risk |
| --- | --- | --- |
| Asset delivery | `packages/core/src/asset-cache.ts` prioritizes immediate requests, serves cached ranges and filters background fill. `assets.ts:1233–1254` pauses fill during visible upgrades. | The filter uses URL membership in `ktx2Streams`. An orphaned stream can still suppress an eligible fill. Removing a key does not reschedule an already filtered batch. |
| Models and standalone textures | [PRD-963](PRD-963-real-incremental-ktx2-mip-and-mesh-streaming.md) added coarse-first reads, camera selection and mesh upgrades. `texture-streaming.ts:268–324` grows a prefix and handles a whole response. Model upgrades can reuse that prefix. | A live model, configured copy or pending full parse can still need the bytes after a different owner releases them. Deleting by URL alone risks duplicate reads. |
| Camera budget | `assets.ts:1380–1429,1576–1629` counts live compressed copies, reserves growth and staging separately, and shrinks hidden textures first. | `assets.ts:1671–1679` drops a failed entry from the same set used for accounting and scheduling. Its usable mips remain bound. Both admission and `allocatedMipBytes` can miss them. |
| Lifetime | `assets.ts:2080–2089,2572–2578` disposes a released cache entry. `liveCopies` filters disposed textures. | Per-entry release leaves partial streams reachable. `clear()` drops active entries but only `dispose()` clears the stream map at 2172–2185. Weak texture references do not free the strongly held prefix. |

**Reproduction.** The three existing Vitest suites for assets, texture streaming and asset cache passed 171/171. A temporary variant of the two-texture LRU test used three 2048², 12-level KTX2 inputs, 16-byte blocks, a 120,000-byte pool and 101 ms camera steps. Load A and B, return HTTP 503 on A's first finer read, wait for the warning, load C, then show B. B reached 256 px while A and C retained 128 px. Summing each live mip's rounded 4×4 blocks independently failed the limit assertion at **131,152 bytes**. This measures logical compressed payload, not driver allocations. A separate release/reload probe saw one initial 8 KiB request across both loads. This confirms reuse. Heap growth over many regions is unmeasured.

## Solution

1. Separate eligibility from ownership in the existing tracked entry. After a read or decode failure, suppress further promotions for that entry, warn once and settle all reservations in the existing cleanup path. Keep live copies charged and eligible for safe hidden demotion. Skip failed entries in demand and whole-completion loops so they cannot spin or hold background work. Preserve the current explicit whole-load contract.
2. Retire the entry and its prefix when its last consumer leaves. Cover partial standalone loads, shared model images and outstanding coarse-to-full work. Reuse existing disposal and weak-copy bookkeeping. Prune dead copies on lifecycle events and scans, without depending on a GC deadline. Guard asynchronous updates and map deletion by entry identity, including rejected opens at `assets.ts:1210`. An old completion must not publish into a replacement load. Clear loader-owned state on clear/dispose. Keep persistent disk caching independent.
3. Preserve the public options and historical transfer counters. Use the same live set for admission and reported allocated bytes. Keep mandatory tails, explicit whole loads and the separate 50 MB staging guard as documented exceptions or separate limits. When tails alone exceed the pool, admit no positive growth.

## Non-Goals

No default budget change, automatic retry policy, new scheduler, mesh format change or throughput claim. [PRD-VQ-10](../Unreal/performance/PRD-VQ-10-texture-mip-residency.md) owns physical GPU reclamation. Reuse this accounting fix there before considering alternative texture representations.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Camera admission | `packages/core/src/game-frame-loop.ts:579` → `updateTextureMips` → `reservePool` | Replace unconditional removal on failure with a charged, inactive entry | AC-1 |
| Asset lifetime | `ctx.assets.release` and `clear` → cache disposal → shared stream cleanup | Replace session-long retention for unowned partial reads | AC-2 |

## Execution Phases

#### Phase 1: Keep the fallback in the pool
**Status:** DONE (2026-12-12)

Edit `packages/core/src/assets.ts` and `packages/core/__tests__/assets.spec.ts`. Convert the reproduction into a deterministic regression using settled requests and camera scans. Use the real mip dimensions as the oracle.

- [x] [local, implementing agent] AC-1 — B stays at 128 px while all three tails are live and promotes after A is released. proof: `pnpm exec vitest run packages/core/__tests__/assets.spec.ts` with the 503 and decoder rejection cases. Result 2026-12-12: "keeps a failed upgrade's live mips charged to the pool" (503, decoder) pass; the live block sum of A+B+C stays ≤ 120,000 and B reaches 256 px only after `release("texture", "a.png")`. Red on f2dc9a3e6f: `expected 256 to be 128`.
- [x] [local, implementing agent] AC-1 — A failed level does not retry on repeated scans or starve queued background work. proof: `pnpm exec vitest run packages/core/__tests__/assets.spec.ts` with counted requests, a queued fill and controlled timers. Result 2026-12-12: "never retries a failed level and lets queued background fill run at once" passes. Five scans add zero reads, one warning, and the held fill starts within 100 ms of the failure, inside the 250 ms hold timer. Regression guard: the old code also passed because it dropped the entry.

#### Phase 2: Retire partial streams at the ownership boundary
**Status:** DONE (2026-12-12)

Use the same files. Exercise release before and after settlement, including a configured copy and a shared model URL. Keep the successful demotion/re-promotion reuse test green.

- [x] [local, implementing agent] AC-2 — With disk caching disabled, two owners share one prefix until final release. A new load after final release or clear opens a fresh prefix. proof: `pnpm exec vitest run packages/core/__tests__/{assets,texture-streaming}.spec.ts` with counted Range requests. Result 2026-12-12: "shares one prefix between owners until the final release, then opens a fresh one" passes. It covers two logical paths, a configured copy, a shared model image, release before settlement and `clear()`, with byte-0 reads counted at each step. Red on f2dc9a3e6f.
- [x] [local, implementing agent] AC-2 — A delayed old read or rejection cannot change the replacement texture or evict its stream. proof: `pnpm exec vitest run packages/core/__tests__/{assets,asset-cache}.spec.ts` with deferred fetches resolved out of order. Result 2026-12-12: "keeps a replacement load's texture and stream from a late old read or rejection" passes. A late 503 on the old open leaves the replacement prefix shared, and a late finer read leaves the replacement at its tail. Red on f2dc9a3e6f. The assets, texture-streaming and asset-cache suites pass 176/176.

## Acceptance Criteria

Extend `examples/wasm-engine-boot/playtests/runtime-stability-stream.playtest.json` and its existing asset interceptor with external ranged KTX2 fixtures through the game loader. Keep the current coarse/full GLB control. Run headed WebGPU on a hardware adapter, record adapter.info and compare two baseline and two candidate runs at identical poses. Use a fresh visual judge for the fallback and settled close-up. Record results here or in the PR.

- [x] AC-1 [local, implementing agent] — The scripted 503 produces one expected warning and a drawable fallback. The independent live block sum matches settled pool telemetry and stays within 120,000 bytes for this replay. proof: `runtime-stability-stream.playtest.json` via the playtest runner with `--browser-recipe webgpu`, judge NEUTRAL or IMPROVEMENT for fallback continuity and recovered detail. Result 2026-12-12: two candidate runs pass (exit 0) on adapter NVIDIA Turing (RTX 2080), headed WebGPU on the runner's private Xvfb, with a Wasm engine built for this tree (stamp `39ef3fd9`). Each run records `scriptedFailures` 1, `fallbackWidth` 128, `recoveredWidth` 256, and a live block sum of 103,872 that equals the settled `allocatedMipBytes` of 103,872. Two baseline runs on the cf7dac4c43 core fail at the same poses: live 120,256 > 120,000, telemetry 98,384. The fresh visual judge returned NEUTRAL for all four pairs and NEUTRAL overall: the fallback is drawn and recognizable, the recovered close-up is sharper, there are no artifacts, and the runs agree. Frames: branch `prd-975-screenshots`.
- [x] AC-2 [local, implementing agent] — Across 20 load/release cycles with unique URLs, active stream count and retained prefix bytes return to the warmed baseline after each drain. proof: same playtest with fixture-only lifetime observations, missing samples fail. The original mesh upgrade must still complete. Result 2026-12-12: in both candidate runs, each of the 20 measured drains logs `streams` 4 and `streamBytes` 65,649 in `TN_STREAMING_POOL`, the same as the warm-up drain (`lifetimeSamples` 20, `lifetimeMismatches` 0). A missing sample fails `lifetimeSamples equals 20`. The GLB control still upgrades (`upgradedMeshes` 2, `upgradedDraw` 161). The baseline core reports no stream fields and fails `baselineStreams equals 4`.

## Decisions

- 2026-12-12 (implementing agent) — The acceptance replay uses the in-repo 512 px fixture (`bumps-normal-512.ktx2`, tail 64 px). It needs four textures for the pool to bind: A fails on its 256 px read at 128 px, then B's 256 px request must demote the hidden failed A to stay inside 120,000 bytes. Same pool and same defect as the 2048 px reproduction.
- 2026-12-12 (implementing agent) — Stream ownership is the asset entries that opened a stream plus tracked textures with a live copy. A copy the game disposes counts as dead (dispose event), except the loader's own trim re-upload. `TN_STREAMING_POOL` gained `streams` and `streamBytes` as the lifetime observation, and it logs after a retirement too.
- 2026-12-12 (implementing agent) — Not done: an asset-cache fill batch that skipped a url while its stream was owned is not rescheduled after the retirement. The Solution asks for no new scheduler, and no measured case needs it.

- 2026-12-12 (planning agent) — Fix the reproduced engine accounting defect first. Keep cache retirement in a separate phase because it can trade memory for another cold read. No measured case supports changing download concurrency.
