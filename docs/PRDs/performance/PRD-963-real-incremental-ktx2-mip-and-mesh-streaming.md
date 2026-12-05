---
prd_contract: v1
---

# PRD-963 — True incremental KTX2 mip streaming, post-reveal upgrades, and HTTP/2 asset cache

**Status:** NOT STARTED
**Priority:** P1 — resolves AC-1 through AC-4: fixes full KTX2 byte-0 re-downloads during coarse-to-full streaming, defers full-tier upgrades past the loading screen, enables streaming on `ctx.assets.texture()`, and removes CacheStorage boot bottlenecks
**Complexity:** 8 (HIGH) — ~9 implementation files (+2), camera-driven mip residency scheduler (+2), concurrent Range/CacheStorage/GPU-mip state (+2), TS + C++/Wasm mip-promotion boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Builds on [PRD-860 (first-scene streaming)](../done/assets/PRD-860-the-first-scene-plays-before-the-game-finishes-downloading.md) and the instanced-AutoLOD streaming fix in PRD-951. Coordinates with [PRD-745](../open-world/PRD-745-a-web-game-is-playable-in-ten-seconds-at-twenty-megabits.md).

## Context

[PRD-860](../done/assets/PRD-860-the-first-scene-plays-before-the-game-finishes-downloading.md) introduced `openKtx2Stream()`, coarse `.coarse.<digest>.glb` companions, and `streamedTextureUpgrade()`, while PRD-951 fixed the `TN_ASSETS_STREAM_FAILED` mesh-count mismatch on instanced AutoLOD models. Inspection of the current runtime shows four structural gaps that still waste the majority of streaming bandwidth and delay reveal:

1. **`openKtx2Stream().want()` is dead code — every streamed KTX2 re-downloads from byte 0:**
   - `packages/core/src/assets.ts:992-1006` (`residentImage`) opens `openKtx2Stream(url)` (`packages/core/src/texture-streaming.ts:245-331`), fetches the initial 64 KiB `Range` header + mip tail, returns `file`, and immediately **discards the `IKtx2Stream` instance**. Neither `assets.ts` nor any other file in `packages/core/src/` ever calls `stream.want()`.
   - Immediately after `parse(coarse)` settles, `packages/core/src/assets.ts:1732-1742` queues `parse(url, bytes, "soon", { keptOnly: true, ... })` **while the startup cover is still up**. Because `resident.keptOnly` returns `undefined` for ranged KTX2s (`assets.ts:1013`), `packages/three-native/src/addons/gltf-loader-web.ts:276-294,396` calls plain `fetch(url)` and **re-downloads the entire `.ktx2` file from byte 0**, discarding the 64 KiB read, competing with boot assets, and transcoding every mip even for distant models.
2. **Full-tier upgrades compete with the loading screen and re-parse entire GLBs just for texture mips:** Starting `bytesOf(path)` + `parse(url, ...)` immediately at `assets.ts:1732` steals HTTP connections, main-thread memory, and C++ glTF worker slots before `startBackgroundFill()` marks reveal (`assets.ts:1789-1791`), and forces a second full GLB download/parse even when only finer texture mips are needed.
3. **Standalone `ctx.assets.texture(path)` never streams mips:** `packages/core/src/assets.ts:1107-1127,1815-1817` (`loadCompiledKtx2`) fetches and transcodes 100% of every standalone `.ktx2` before resolving, even for 2048–4096 px textures used on distant props or terrain layers.
4. **HTTP/1.1 concurrency cap and per-entry CacheStorage scans in `asset-cache.ts`:**
   - `packages/core/src/asset-cache.ts:66` caps total `soon`/`idle` downloads at `DEFAULT_CONCURRENCY = 6` (`packages/core/src/streaming.ts:132` uses 6), underutilizing HTTP/2 and HTTP/3 multiplexing for dozens of small coarse GLBs and 64 KiB KTX2 headers.
   - `pruneAndMeasure()` (`asset-cache.ts:227-240`) runs sequential `await cache.match(request.url)` across every entry on disk right at manifest load, `load()` (`:377`) and `installFetchBridge` (`:557`) call `storage.open(name)` on every request, and `installFetchBridge` (`:558-583`) returns a full `200` `ArrayBuffer` instead of honoring `Range` headers with a `206` slice when a cached entry is queried by byte range.

### Unreal reference (`UE 5.8.3` at `/home/joao/projects/UnrealEngine`)

- **Wanted mips from screen size:** `ceil(1 + log2(max(1, Size)))` clamped to `[MinAllowedMips, MaxAllowedMips]`. `UE 5.8.3: Engine/Source/Runtime/Engine/Private/Streaming/StreamingTexture.cpp:305-312`.
- **Visible-first priority:** visible views drive `VisibleWantedMips` ahead of hidden primitives (`HiddenWantedMips`). `UE 5.8.3: Engine/Source/Runtime/Engine/Private/Streaming/StreamingTexture.cpp:362-374`.
- **Pool & temp-memory bounds:** `r.Streaming.PoolSize` (-1 platform default) and `r.Streaming.MaxTempMemoryAllowed` (50 MB cap on in-flight mip staging). `UE 5.8.3: Engine/Source/Runtime/Engine/Private/Streaming/TextureStreamingHelpers.cpp:119-144`.

## Validation Scene & Controls

- **Benefit workloads:**
  - Multi-KTX2 streaming fixture scene (`packages/core/__tests__/texture-streaming.spec.ts` + new playtest fixture in `examples/` with distant and near KTX2-textured glTFs and standalone KTX2 textures) served over a Range-capable local HTTP server throttled to `20000:40` (20 Mbit/s, 40 ms RTT).
  - Cooked Midway (`launch.playtest.json` and `fleet.playtest.json` at `20000:40` and `40000:20`).
- **Control workloads (must not regress):**
  - Static HTTP server returning `200 OK` (ignoring `Range` headers) to prove single-download fallback without corrupting or re-fetching textures.
  - `minimal` kit (`pnpm bench:load --kit minimal --network 20000:40 --runs 5`) to verify camera-mip residency and cache handle caching add zero measurable cost when 0 KTX2 streams exist.
- **Hardware & Pass/Fail Bar:** RTX 2080 (desktop) and Intel Iris Xe (laptop), headed WebGPU (`--browser-recipe webgpu`):
  - **0** byte-0 KTX2 re-downloads on Range-capable servers (every KTX2 level fetched sequentially via `bytes=<start>-<end>`).
  - **0** non-`whole` full-tier model/texture upgrade downloads started before `revealedAtMs` (`startBackgroundFill()`).
  - **≥40%** reduction in pre-reveal KTX2+model wire bytes vs `develop` on the multi-KTX2 streaming scene.
  - Fresh visual judge returns `NEUTRAL` on settled spawn and close-up inspection frames, with **0** `TN_ASSETS_STREAM_FAILED`.

## Solution

Wire `openKtx2Stream().want()` end-to-end through the existing `writeMipLevel` (`CompressedTexture.mipmaps[level].data` + `needsUpdate`) engine path, gate full-model upgrades past reveal, and upgrade `asset-cache.ts` for Range slicing and HTTP/2 multiplexing.

```mermaid
sequenceDiagram
  participant S as Scene / Camera
  participant A as ctx.assets + MipScheduler
  participant C as AssetCache (Range + 206)
  participant E as C++ Engine (writeMipLevel)
  S->>A: model(path) / texture(path) (now)
  A->>C: coarse GLB + Range 0..64KB KTX2 tail
  C-->>E: decode tail mips (64 px) -> reveal
  Note over A,C: Reveal fires -> unlock full-tier & finer-mip queue
  loop per camera step (visible first, 50 MB temp cap)
    S->>A: projectedPx -> wantedMips = ceil(1 + log2(px))
    A->>C: stream.want(wantedMips) (Range start..end only)
    C-->>E: transcode new mips -> mipmaps[L].data = blocks
  end
```

1. **Reveal-gated upgrades & retained `IKtx2Stream` handles (`Phase 1`):** Hold `assets.ts:1732` background full-model upgrades behind a reveal promise settled by `startBackgroundFill()` (unless `{ whole: true }` was requested). Store active `IKtx2Stream` instances in `assets.ts` keyed by canonical URL so both glTF shared KTX2s and standalone `ctx.assets.texture(path)` (`loadCompiledKtx2`) load their 64 KiB mip tail immediately and fetch finer levels exclusively via `stream.want()`.
2. **Camera-driven mip residency + C++ mip-append + VRAM pool cap (`Phase 2`):** Add a per-frame camera mip-residency pass (`ceil(1 + log2(max(1, projectedPx)))`, visible-first priority, 50 MB `maxTempMemoryBytes` in-flight limit) that drives `stream.want(levels)` on tracked model/standalone textures. Add a C++ helper (or `CompressedTexture` / `writeMipLevel` update path) that transcodes only the newly arrived levels from a `stream.want()` delta and updates the existing engine `Texture` (`packages/runtime-native/src/engine/renderer/renderer_material.cpp:515-525` already uploads only `fresh = written & ~record.uploadedLevels`), eliminating redundant full-GLB re-parses when only finer texture mips arrive. Add opt-in `assets.texturePoolBytes` LRU demotion back to the resident tail and report stats in `TN_STREAMING_POOL`.
3. **HTTP/2+ concurrency, cached `CacheLike` handle, 206 Range slicing, and idle pruning (`Phase 3`):** Cache the opened `CacheLike` promise once per cache generation in `asset-cache.ts`, defer `pruneAndMeasure()` until after `startFill()` begins (or read a single metadata index entry), slice cached whole entries to `206 Partial Content` when `installFetchBridge` receives a `Range` request, and raise default HTTP/2+ concurrency (`12` for `now`, configurable override) while preserving strict `now > soon > idle` preemption.

## Non-Goals

- Changing glTF meshopt/cgltf multithreading or `JobPool` concurrency (`PRD-964`).
- Replacing the HTML/CSS loading splash or `StartupReadiness` timers (`PRD-962`).
- Changing the cooked `.ktx2` / `.coarse.<digest>.glb` file formats on disk (`@threenative/assets`).

## Acceptance Criteria

- [x] AC-1 [local]: On a Range-capable server, streamed model KTX2s and standalone `ctx.assets.texture()` KTX2s perform **0** byte-0 re-downloads (every upgrade uses incremental `Range` bytes via `stream.want()`), and **0** non-`whole` full-tier downloads start before `startBackgroundFill()`. proof: `pnpm exec vitest run packages/core/__tests__/texture-streaming.spec.ts packages/core/__tests__/model-lod-loader.spec.ts` — Evidence: the full core suite passed. Two headed NVIDIA Turing runs at 20 Mbit/s and 40 ms RTT issued one byte-zero request each for both model textures and the standalone texture. Both full mesh requests started after reveal in each run.
- [x] AC-2 [local]: A camera-driven residency pass promotes streamed KTX2 textures to full resolution as objects approach and enforces `maxTempMemoryBytes` (50 MB) and optional `texturePoolBytes` demotion, updating the existing GPU texture via `writeMipLevel` with zero `TN_ASSETS_STREAM_FAILED` and zero full-GLB re-parses for texture-only upgrades. proof: `pnpm --filter @threenative/core test` plus C++ `writeMipLevel` / mip-promotion conformance test — Evidence: 5,164 core tests passed (six skipped), including the 50 MB staging and eviction tests. All five native compressed texture tests passed. In both headed Wasm runs, the near model went from seven to nine mips at spawn. The far model and standalone textures kept seven mips until they entered the camera view, then reached nine. Neither run emitted `TN_ASSETS_STREAM_FAILED`. The single-model conformance capture separately observed one model parse through full mip promotion.
- [x] AC-3 [local]: `asset-cache.ts` caches its `CacheLike` handle, defers pruning past reveal, serves `206 Partial Content` byte slices for cached `Range` hits, preserves single-read fallback on HTTP 200 non-Range hosts, and defaults HTTP/2 concurrency to 12. proof: `pnpm exec vitest run packages/core/__tests__/asset-cache.spec.ts` — 39 cache tests passed, 200 tests passed in the combined cache, streaming and startup run. — Evidence: 39 cache tests passed. They verify one open per generation, reveal-time pruning, cached 206 slices, HTTP 200 fallback, and 12-way concurrency.
- [ ] AC-4 [local]: On a throttled (`20000:40`) multi-KTX2 playtest fixture / cooked Midway run, pre-reveal KTX2+mesh wire bytes drop ≥40% vs `develop` and a fresh visual judge rates settled spawn and close-up captures `NEUTRAL`. proof: throttled WebGPU playtest (`--browser-recipe webgpu`) + visual judge on spawn and close-up captures — Evidence: the multi-KTX2 fixture passed this threshold on headed RTX 2080. Two runs per arm measured median **707,658 → 26,720 bytes** before reveal, a **96.2% reduction** against exact `develop` `d6cb74348`. Chromium DevTools accounted for every response-body byte served by the Range-capable fixture server. All four settled visual comparisons were **NEUTRAL** and pixel-identical. This synthetic scene used the production asset loader with two model meshes and three KTX2 textures. Cooked Midway also reduced median pre-reveal response bodies from **20.35 MB to 4.57 MB** at 20 Mbit/s and 40 ms RTT and from **22.05 MB to 6.06 MB** at 40 Mbit/s and 20 ms RTT (two headed runs per build and profile). The median span between the first mesh/texture request and reveal increased from **21.3 s to 37.7 s** and **13.9 s to 19.7 s**, respectively. Three of four candidate traffic runs hit the startup image timeout. The capture at reveal showed gaps in the carrier tower before its full mesh arrived. At both network profiles the candidate passed the authored launch and fleet playtests. The baseline passed fleet and failed launch at the triangle limit and GPU sample minimum. An independent reviewer rated both reveal pairs **REGRESSION** for holes and detached structure on the carrier island, and all four takeoff and cockpit pairs **NEUTRAL**. The Midway reveal and startup regressions remain open. Neon High recommended isolating the post-hold warm-up. Two paired diagnostics at 20 Mbit/s moved median navigation-to-reveal from **31.2 s to 29.7 s** when the warm-up was skipped. All four runs still hit the startup image timeout, and the tower gaps remained in the briefing eight seconds after reveal. A separate local override requested the complete `hornet.glb` for the foreground carrier. Both accepted candidate replays restored its walls, stairs and platforms at reveal, and both independent comparisons against Develop were **NEUTRAL**. The override still reduced median pre-reveal asset bytes **45.2%** versus Develop, while navigation-to-reveal rose from **36.8 s to 48.9 s** versus default candidate streaming. The override was a benchmark experiment. Keeping the original resident-tail allocation before reveal while retaining the geometry gate measured **30.5 s with the default and 33.3 s with resident-only allocation** in one paired diagnostic at 20 Mbit/s. The pair showed no startup improvement and the variant was discarded. A GLB header audit found that the coarse carrier retained all 75 nodes and material assignments. Its 41,773 triangles match the terminal LODs embedded in the 347,281-triangle full asset. The deckhouse dropped from 63,878 to 2,601 triangles and its selected LOD records 40.96 units of simplification error in the mesh’s local coordinates. The bulge records 79.46 local units. These errors identify the coarse geometry as the next bake-quality check. The audit did not identify the individual missing triangles. In two paired RTX 2080 runs, a local bake kept a finer 40,342-triangle deckhouse in the coarse companion. Median pre-reveal mesh and texture payload was **20.42 MB → 4.82 MB** versus Develop, a **76.4% reduction**. The large wall gaps closed, but the independent judge still rated both reveal and both eight-second captures **REGRESSION** for missing guns, guardrails and deck fixtures. Neon High recommended tracing when the full geometry actually commits. In one instrumented run with the original coarse bake, the full carrier was queued at reveal, started **13.36 s** later alongside other deferred meshes, and committed **19.85 s** after reveal. The 30-second screenshot showed the main walls and foreground guns restored. The full carrier waited behind startup-priority fleet traffic in this run.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Reveal gate & retained `IKtx2Stream` map | `assets.ts:992-1018,1732-1770` + `loadCompiledKtx2` (`:1107`) | Replaces discarded `openKtx2Stream` handle, pre-reveal full parse, and whole-only standalone KTX2 load | AC-1 |
| Camera mip residency & C++ mip transcode/append | `MipResidencyScheduler` in `game-frame-loop.ts` → `stream.want()` → `CompressedTexture.mipmaps` / `writeMipLevel` (`renderer_material.cpp:515-525`) | Replaces re-fetching/re-parsing whole GLBs solely to upgrade KTX2 mips | AC-2, AC-4 |
| HTTP/2 concurrency, 206 cache slices & idle prune | `asset-cache.ts:66,227,377,557` | Replaces `open()` per fetch, boot-blocking `pruneAndMeasure()`, and concurrency cap 6 | AC-3 |

## Execution Phases

#### Phase 1: Defer full-tier upgrades until reveal & retain `IKtx2Stream` handles for models and standalone textures

**Status:** VERIFIED
**Files:** `packages/core/src/assets.ts`, `packages/core/src/texture-streaming.ts`, `packages/core/src/streamed-textures.ts`, `packages/core/__tests__/texture-streaming.spec.ts`, `packages/core/__tests__/model-lod-loader.spec.ts`, `packages/core/__tests__/assets-late.spec.ts`.
**Implementation:** Add a reveal barrier in `assets.ts` resolved by `startBackgroundFill()` so non-`whole` `parse(full)` / mip-upgrade tasks never start while the loading cover is up. Persist active `IKtx2Stream` handles in a per-URL `Map` so upgrades call `stream.want(targetLevels)` instead of re-fetching byte 0 through `gltf-loader-web.ts:276`. Route standalone `.ktx2` loads in `loadCompiledKtx2` (`assets.ts:1107`) through `openKtx2Stream` so they also resolve on their resident tail first.
- [x] Gate non-`whole` full-tier upgrades in `assets.ts:1732` behind reveal (`startBackgroundFill()`) and retain `IKtx2Stream` handles per URL so upgrades invoke `stream.want()` with zero byte-0 re-downloads. proof: `pnpm exec vitest run packages/core/__tests__/model-lod-loader.spec.ts packages/core/__tests__/texture-streaming.spec.ts` — 20 model LOD and 13 texture-stream tests passed, including retained ranges and the pre-reveal upgrade barrier.
- [x] Wire `openKtx2Stream` into standalone `ctx.assets.texture(path)` (`loadCompiledKtx2`) with non-Range HTTP 200 fallback preserved. proof: `pnpm exec vitest run packages/core/__tests__/assets*.spec.ts` — 98 asset tests passed, including resident-tail loads, a retained Range handle, single-transfer HTTP 200 with a URL suffix, and raw ASTC support.

#### Phase 2: Camera-driven mip residency scheduler, C++ in-place mip promotion, and VRAM pool cap

**Status:** VERIFIED
**Files:** `packages/core/src/texture-streaming.ts`, `packages/core/src/streamed-textures.ts`, `packages/core/src/assets.ts`, `packages/core/src/game-frame-loop.ts`, `packages/runtime-native/src/engine/assets/gltf/image_decode.cpp`, `packages/runtime-native/src/engine/abi/bindings_material.cpp`, `packages/three-native/src/browser-abi-types.ts`.
**Implementation:** Implement the UE `ceil(1 + log2(max(1, projectedPx)))` wanted-mip scheduler (visible primitives prioritized over hidden, 50 MB `maxTempMemoryBytes` in-flight cap) driving `stream.want(wantedLevels)`. Expose a lightweight C++/Wasm mip-transcode seam (`tnw_web_transcode_ktx2_level` or `CompressedTexture` level transcode) feeding `Texture::writeMipLevel` (`renderer_material.cpp:515-525`) so finer mips transcode and upload directly onto the existing `Texture` without re-parsing the GLB. Add optional `assets.texturePoolBytes` LRU demotion back to resident tail and emit residency metrics in `TN_STREAMING_POOL`.
- [x] Add camera-driven mip residency scheduler (`ceil(1 + log2(px))`, visible-first, 50 MB temp-memory bound) and `assets.texturePoolBytes` LRU demotion in `core`. proof: 185 focused tests including `assets.spec.ts` and `texture-streaming.spec.ts`. The prior engine failed the LRU regression and the fixed engine passed. The 50 MB test kept a 2,048 px mip resident when the 4,096 px level would exceed its staging allowance.
- [x] Transcode and push newly arrived finer KTX2 levels directly to `Texture::writeMipLevel` / `renderer_material.cpp:515` without re-parsing the GLB, and verify native/Wasm parity. proof: `pnpm native:build && pnpm --filter @threenative/runtime-native native:test:cpp` and `pnpm --filter @threenative/core test`

The camera pass requests one finer level at a time for standalone textures and for external KTX2 images on streamed models. A mesh upgrade can still parse the full geometry once. A later texture-only promotion keeps the material texture and transcodes the new KTX2 level directly to its native BC7 or ETC2 format. It reaches the GPU through `Texture::writeMipLevel`. The two new model regression cases failed against the prior commit. All 273 focused tests, both TypeScript typechecks, both Wasm builds, and all five native compressed texture tests passed. The native tests include both transcode targets and a rendered BC7 promotion that uploads only the new level. The RTX 2080 compressed fixture also passed demotion and rendered byte-identical output after restoration. Its in-place promotion, coarse allocation, and restored allocation uploaded 64, 16, and 80 bytes respectively. The opt-in cap counts mip payload for streamed textures. It keeps the minimum tail, honors explicit whole-file loads, and can recreate a larger allocation to restore fine mips. Both Wasm builds and both browser decoder smokes passed. The headed browser diagnostic exposed an omitted binding snapshot. The internal mip accessors are now generated into `native-registry.json`. The same synthetic 256 px model atlas then promoted from seven to nine resident mips on threaded NVIDIA Turing Wasm. It demoted to seven and restored to nine using cached bytes. There was one glTF parse, one byte-zero request, and zero additional transfers for restoration. The 8 KiB probe delivered 8,192 bytes before first draw versus 87,792 bytes for the whole file at 20 Mbit/s and 40 ms RTT. Two independent comparisons were NEUTRAL. Settled and restored captures matched the whole-file control pixel for pixel. The eight-file run passed all 240 focused tests, and the generated snapshot plus all five native compressed texture tests passed. Both Wasm builds succeeded. A single-thread browser attempt was refused by the engine's cross-origin isolation requirement. The synthetic scene verification is recorded under AC-4. Cooked Midway and in-game GPU pool measurements remain open.

#### Phase 3: HTTP/2+ concurrency, cached CacheStorage handle, 206 cache slicing, and idle pruning

**Status:** IN PROGRESS
**Files:** `packages/core/src/asset-cache.ts`, `packages/core/src/streaming.ts`, `packages/core/__tests__/asset-cache.spec.ts`.
**Implementation:** Memoize the opened `CacheLike` promise once per cache generation in `asset-cache.ts`, defer `pruneAndMeasure()` until after `startFill()` starts (so boot skips sequential `cache.match()` loops), serve `206 Partial Content` slices from cached whole bodies when `installFetchBridge` sees a `Range` header, and raise `DEFAULT_CONCURRENCY` from 6 to 12 while keeping `now > soon > idle` preemption strict.
- [x] Cache the `CacheLike` handle, defer `pruneAndMeasure()` off boot, serve `206` byte slices for `Range` requests hitting CacheStorage, and raise default download concurrency to 12. proof: `pnpm exec vitest run packages/core/__tests__/asset-cache.spec.ts` — 39 cache tests passed, 200 tests passed in the combined cache, streaming and startup run.
- [ ] Run throttled (`20000:40`) multi-KTX2 fixture / Midway playtest and visual judge to confirm ≥40% pre-reveal wire-byte reduction and `NEUTRAL` settled visuals (AC-4). proof: throttled WebGPU playtest (`--browser-recipe webgpu`) + visual judge on spawn and close-up captures
