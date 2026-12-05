---
prd_contract: v1
---

# PRD-962 — Instant loading screen and zero-waterfall boot

**Status:** PARTIAL
**Priority:** P1 — resolves AC-1 through AC-4: eliminates the blank boot screen before Wasm/WebGPU bring-up, the ~147 ms 3D loading-cover CPU cost, serial manifest/KTX2Loader boot stalls, and unnecessary multi-frame startup-readiness delays
**Complexity:** 6 (MEDIUM) — ~8 implementation files (+2), DOM/worker boot splash handoff (+2), startup-readiness gate timing changes (+2); risk override: none
**Owner:** João
**Depends on:** None. Builds on [PRD-860](./PRD-860-a-repeat-web-run-is-ready-in-about-a-second.md) and the startup handoff/timeout fixes in PRD-951 and PRD-954.

## Context

ThreeNative games currently incur a strict boot waterfall before showing progress to the player and before reaching the first playable frame:

1. **Blank page until Wasm + WebGPU + plugin setup finishes:** Every worker-hosted template (`packages/create-threenative/templates/*/index.html`, e.g., `platformer/index.html:1-12`, and `platformer/src/worker-page.ts:12-29`) renders an empty dark `bg-ink` container while the browser fetches `worker-page.ts`, spawns `worker.ts`, downloads and compiles the ~4.3 MB (~1.36 MB Brotli) Wasm engine, initializes WebGPU, creates `AssetLoader`, awaits plugins, and enters the start scene. Only after `startScenes()` runs does `packages/create-threenative/templates/*/src/render/loading.ts:150-296` draw its first progress bar as WebGPU `PlaneGeometry` meshes on `canvasLayer` — which [PRD-860](./PRD-860-a-repeat-web-run-is-ready-in-about-a-second.md#L75) measured at **147 ms** of repeat-run CPU overhead just painting the cover.
2. **Serial manifest fetch and eager JS `KTX2Loader` setup block `scene.load()`:**
   - `packages/create-threenative/src/web-brand.ts:219-266` (`withEnginePreload`) preloads the Wasm engine and Rapier chunk from `<head>`, but never preloads (or inlines) `assets.manifest.json`.
   - `packages/core/src/game-startup.ts:160-251` awaits `createRenderer(...)` first, only then constructs `createAssetLoader(...)` (`:249`), and immediately awaits `assets.compressedTextures.ready` (`:250`), which forces `manifestOnce()` (`packages/core/src/assets.ts:1090-1092`), dynamic `import("three/addons/loaders/KTX2Loader.js")`, and `loader.detectSupport(...)` (`assets.ts:736-746`) before `startScenes()` even calls `scene.load()`. On the default owned Wasm engine, `GLTFLoader` transcodes KTX2 in C++ and sets `failClosed = true` so Three's `KTX2Loader` goes unused for models (`assets.ts:1573-1577`).
3. **Artificial post-ready latency and redundant warm-up:**
   - `packages/core/src/startup-readiness.ts:104` requires `STARTUP_STABLE_FRAMES = 5` consecutive ≤50 ms frames after compilation settles (`:492-504`), followed by an `afterHolds` pass (`packages/core/src/game-startup.ts:435-437`) that unconditionally invokes `warmUpSceneWithCompletion(...)` and `queue.onSubmittedWorkDone()` (`packages/core/src/warmup.ts:1337-1347`) even when `hold()` added zero new materials/shaders.
   - After `afterHoldsDone`, `StartupReadiness` requires `#quietFrames >= 2` (`startup-readiness.ts:485`), and reveal then waits `STARTUP_HANDOFF_FRAMES = 3` rendered frames (`game-startup.ts:89`, `game-frame-loop.ts:908-925`) before lifting `stateHandOffFrames` and revealing the UI. Together these gates add **10+ frames (170–300+ ms)** of dead time on fast GPUs.

## Validation Scene & Controls

- **Benefit workloads:**
  - `collectathon` kit via `pnpm bench:load --kit collectathon --network 20000:40 --runs 5` (1 cold visit + 5 relaunches at 20 Mbit/s, 40 ms RTT, Brotli enabled).
  - `platformer` worker-page boot (`packages/create-threenative/templates/platformer/index.html` + `src/worker-page.ts`) under headed WebGPU playtest to measure first-paint DOM splash timing and worker handoff.
- **Control workloads (must not regress):**
  - `minimal` kit (`pnpm bench:load --kit minimal --network 20000:40 --runs 5`) — minimal assets, verifying splash/preload/dirty-tracker bookkeeping costs zero extra time on small games.
  - Native desktop verification (`pnpm native:verify:desktop`) — host without DOM, proving the 3D `CanvasLayer` cover fallback still presents cleanly with zero regressions.
- **Hardware & Pass/Fail Bar:** Quiet laptop (Intel Iris Xe) and desktop RTX 2080, paired BEFORE/AFTER runs in one window:
  - DOM splash visible (non-blank `#tn-boot-splash`) within **≤50 ms** of navigation (`firstContentfulPaint` / `DOMContentLoaded`) on web.
  - `collectathon` repeat `readyMs` **≤900 ms** median (vs ~1,274 ms baseline) and cold `readyMs` **≤1,900 ms** median (vs ~2,521 ms baseline).
  - `minimal` repeat & cold `readyMs` equal to or faster than baseline within run spread.
  - Fresh visual judge returns `NEUTRAL` or `IMPROVEMENT` on the first uncovered world frame (zero black flash or unmetered exposure).

## Solution

Replace the blank-to-3D-cover startup with an instant HTML/CSS splash driven over the worker bridge, break the renderer → manifest → KTX2Loader → `scene.load()` serial chain at `t = 0 ms`, and trim redundant post-compile waits when shaders and presentation are already settled.

```mermaid
flowchart LR
  T0["t=0 ms: inline #tn-boot-splash + preload Wasm & assets.manifest.json"] --> P["Parallel: WebGPU init + manifest/KTX2 prep + worker boot"]
  P --> L["scene.load() + coarse assets (splash updates via worker postMessage)"]
  L --> G{"New shaders added during holds?"}
  G -- yes --> W["afterHolds warmup"]
  G -- no --> Q["Skip redundant warmup (0 ms)"]
  W --> Q
  Q --> R["2 stable frames (HW GPU) + 1 handoff frame -> hide splash & reveal world"]
```

1. **Zero-JS HTML/CSS splash (`Phase 1`):** Inject `#tn-boot-splash` markup and inline styles in `web-brand.ts` `transformIndexHtml` (derived from `threenative.config.ts` `bootSplash` / loading palette), wire `worker.ts` to emit lightweight progress/reveal messages (`tn-worker-progress`, `tn-worker-revealed`) from `startup.progress` and `uiRevealed`, and update `templates/*/src/render/loading.ts` to skip creating 3D `CanvasLayer` backdrop/bar meshes when a DOM splash owns the cover (preserving `loading.canvasCover: true` override and automatic 3D cover on native hosts where `document` is absent).
2. **Zero-waterfall `t = 0 ms` boot (`Phase 2`):** Preload `assets.manifest.json` in `withEnginePreload` (`web-brand.ts:219-266`) alongside Wasm (or inline manifests ≤64 KB directly in HTML on `build`), kick off `manifestOnce()` before awaiting `createRenderer()` in `game-startup.ts`, and stop blocking `startGameWorld()` on `assets.compressedTextures.ready` (`game-startup.ts:250`) when the owned Wasm engine is active (initializing JS `KTX2Loader` lazily only for `engine: "threejs"` or standalone non-Wasm `.ktx2` texture loads).
3. **Minimal-wait readiness gates (`Phase 3`):** Track a material/shader dirty generation on `threeScene` so `afterHolds()` (`game-startup.ts:435-437`) resolves immediately in 0 ms when holds attached no uncompiled materials/compute nodes; reduce `STARTUP_STABLE_FRAMES` (`startup-readiness.ts:104`) from 5 to 2 on hardware GPUs once `compileSettled && imageReady` (keeping 5 on software adapters); reduce `STARTUP_HANDOFF_FRAMES` (`game-startup.ts:89`) from 3 to 1 on hardware paths once `rendererWorldPresented` confirms the first uncovered frame retired.

## Non-Goals

- Changing how KTX2 mips or coarse GLBs download and upgrade (`PRD-963`).
- Modifying C++ glTF multithreading or GPU texture upload budgeting (`PRD-964`).
- Removing the 3D `CanvasLayer` cover from native desktop/Android/iOS targets where DOM is unavailable.

## Acceptance Criteria

- [ ] AC-1 [local]: On web (`platformer` and `collectathon`), `#tn-boot-splash` paints in ≤50 ms before Wasm finishes loading, animates via worker progress updates, lifts cleanly on reveal with 0 3D cover draws (`CanvasLayer` bar skipped), while `pnpm native:verify:desktop` keeps its 3D cover. proof: Playwright first-paint & console check on `platformer` plus `pnpm native:verify:desktop` — Evidence: Platformer on headed RTX 2080 showed progress and removed the DOM splash in both runs. First contentful paints were 449 ms and 106 ms at 20 Mbit/s / 40 ms RTT. Desktop cover passed. Collectathon showed progress and revealed in both headed runs. First paints were 312 ms and 108 ms. All four runs missed ≤50 ms. The later nonblocking CSS build painted Platformer at 487 and 103 ms. With CSS deliberately delayed to 3,618/3,569 ms, it painted at 543/102 ms and kept the splash up until 3,619/3,570 ms. A follow-up followed Neon High’s paired static-cover diagnostic, with five headed Platformer runs per variant at loopback and at 20 Mbit/s / 40 ms RTT. The exact bar-only cover produced first paint in 88–102 ms on loopback and 110–170 ms when throttled, with no first contentful paint event. In the full throttled game, the cover DOM was present at a 61 ms median and first paint at 129 ms. Median FCP was 384 ms with the original HTML and 134 ms with an experimental visible text label. The label was measured as a local control. The 50 ms gate remains open.
- [x] AC-2 [local]: `assets.manifest.json` preloads/inlines at `t = 0 ms` and `startGameWorld` on the owned Wasm engine runs zero serial `await assets.compressedTextures.ready` or eager `KTX2Loader.js` dynamic import before `scene.load()`. proof: `pnpm exec vitest run packages/core/__tests__/game.spec.ts packages/create-threenative/__tests__/web-brand.spec.ts` plus cold-profile CDP network trace on `collectathon` — Two cold-profile headed RTX 2080 Chromium runs at 20 Mbit/s and 40 ms RTT read the 11,551-byte, 13-entry manifest embedded in the production Collectathon HTML. Each run requested 12 hashed assets, made zero manifest network requests and reached the owned WebGPU world. In the final HTML the splash styling and charset declaration appear before the inline payload, and the payload appears before the deferred game module. The 249 focused tests cover the lazy owned-engine loader, manifest read order, inline escaping, and custom URL fallback.
- [ ] AC-3 [local]: Paired `pnpm bench:load` at `20000:40` reaches `collectathon` repeat `readyMs` ≤900 ms and cold `readyMs` ≤1,900 ms median, with `minimal` control no slower than baseline. proof: `pnpm bench:load --kit collectathon --network 20000:40 --runs 5` and `pnpm bench:load --kit minimal --network 20000:40 --runs 5` — Evidence: At 20 Mbit/s, 40 ms RTT on Intel Iris Xe, Collectathon cold/repeat medians moved from 10,128/7,022 ms to 7,104/6,160 ms (5/10 visits per arm). Minimal moved from 2,840/3,078 ms to 5,281/6,225 ms. The baseline laptop session reached 100°C, so the comparison needs a quiet-machine rerun. A shorter diagnostic on an idle laptop measured Minimal at 2,763/3,079 ms baseline and 3,081/3,029 ms candidate (2 cold and 4 repeat visits per arm). The trace exposed a new warm-up pass despite Minimal disabling its authored cover. The regression test reproduced it, then passed when DOM cover rendering and the scene’s warm-up opt-in became separate. All 219 focused tests and core typecheck passed. A fresh 5-cold/10-repeat pair on Intel Iris Xe at the same network profile measured 2,829/3,079 ms baseline and 3,069/3,034 ms with the fix. No startup warm-up appeared in any of the 15 candidate traces. Minimal cold launch is still 240 ms slower. The new Collectathon pair (5 cold and 10 repeat visits per arm) measured 10,129/7,022 ms baseline and 3,952/3,035 ms candidate. The laptop reached 100°C during this rerun. Both Collectathon targets remain open. A separate three-arm run started each browser group below 55°C. On Intel Iris Xe the median navigation-to-ready was **10.12 s cold / 7.02 s repeat** on Develop, **3.95 s / 3.50 s** with preload, and **3.95 s / 3.53 s** with the first inline build. There were three cold and six repeat samples per build. The CPU reached 100°C in the preload arm and 97°C in the inline arm. Neither candidate met the target. Three paired headed RTX 2080 groups on exact Develop and the final inline build at the same network profile measured **3,731 → 2,690 ms cold** (n=3 per arm) and **2,999 → 2,161 ms repeat** (n=6 per arm). A separate candidate rAF probe found no one-second gap during either repeat. Startup warm-up finished at 1,074/1,056 ms and the first exposure reading arrived at 1,296/1,281 ms. The laptop’s one-second rAF gaps do not explain the desktop misses. A measurement fix freezes browser readiness time and traffic before optional profile and screenshot output. With an intentionally blocked profile write, the 150 ms fixture previously reported 3,219 ms and now reports 172 ms. The corrected benchmark ran five alternating RTX 2080 pairs at the same network profile. Median ready time moved from **3,590 to 2,693 ms cold** (five visits per build) and **2,265 to 2,155 ms repeat** (ten visits per build). A separate probe recorded the ready flag at 2,119 ms and the benchmark at 2,121 ms. The visible page’s longest animation-frame gap was 183 ms. Exposure readings at 1,269, 1,573 and 2,088 ms moved from 0.551 to 0.124 to 0.031 stops away from the target. Only the last passed the 3% gate. A diagnostic reduced the pre-reveal exposure readback interval from 500 to 50 ms and kept the 3% tolerance. Three alternating pairs measured **2,693 → 2,702 ms cold** and **2,151 → 2,012 ms repeat**. Both arms still had slow repeat runs above 2,100 ms. The diagnostic did not change shipped behavior.
- [x] AC-4 [local]: A fresh visual judge rates the first uncovered frame `NEUTRAL` or `IMPROVEMENT` against current `develop` (two headed WebGPU runs per arm, zero black frames or unsettled exposure). proof: visual judge on headed `--browser-recipe webgpu` launch captures of `collectathon` and `platformer` — Evidence: Independent reviews rated both pairs in Platformer and both pairs in Collectathon NEUTRAL. Successful Collectathon captures had settled exposure and zero page errors. The preview-server baseline attempt hit a physics-init race. A retry with the load benchmark asset server reached spawn. Four candidate clips at 25 fps show the reveal without a detected near-black frame. A follow-up Chromium compositor capture compared exact Develop and the final inline candidate on RTX 2080 at 20 Mbit/s and 40 ms RTT, with two launches per build in each game. Fresh independent judges rated the first captured uncovered frames NEUTRAL in all four pairs and found no blank, washed-out, underexposed, or partial world image in the 135 frames sampled around reveal. The captures include the last loading cover and the first complete world. Receipts retain sample timestamps so the coverage is visible. The review covers sampled frames.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Inline DOM boot splash & worker progress | `web-brand.ts` `transformIndexHtml` → `worker-page.ts` ← `worker.ts` → `templates/*/src/render/loading.ts` | Replaces blank `bg-ink` + ~147 ms per-frame 3D cover on web; native keeps 3D cover (`canvasCover` override) | AC-1, AC-4 |
| `t=0` manifest preload & lazy KTX2Loader | `web-brand.ts` `withEnginePreload` + `game-startup.ts:160-250` + `assets.ts:1085-1096` | Replaces post-renderer manifest start and eager JS `KTX2Loader` boot await on owned engine | AC-2, AC-3 |
| Dirty-tracked `afterHolds` & tightened gate frames | `startup-readiness.ts:104`, `game-startup.ts:89,435-437`, `game-frame-loop.ts:908` | Replaces unconditional 2nd warmup and 5+2+3 frame delays on hardware GPUs | AC-3, AC-4 |

## Execution Phases

#### Phase 1: Zero-JS HTML/CSS boot splash and worker progress handoff

**Status:** PARTIAL
**Files:** `packages/create-threenative/src/web-brand.ts`, `packages/core/src/worker.ts`, `packages/create-threenative/templates/*/src/worker-page.ts`, `packages/create-threenative/templates/*/src/render/loading.ts`, `packages/create-threenative/__tests__/web-brand.spec.ts`, `packages/core/__tests__/worker.spec.ts`.
**Implementation:** Inject inline `#tn-boot-splash` HTML and critical CSS in `transformIndexHtml` using the project's configured `bootSplash` / palette colors. Add `tn-worker-progress` and `tn-worker-revealed` outbound messages in `worker.ts` driving the DOM bar from `worker-page.ts` and removing the splash on reveal. Skip building 3D `CanvasLayer` cover meshes in `loading.ts` when a DOM splash is active (`loading.canvasCover: true` opts back in; native hosts without DOM keep the 3D cover automatically).
- [x] Inject inline `#tn-boot-splash` markup/CSS in `web-brand.ts` and drive/dismiss it from `worker.ts` + `worker-page.ts` progress messages. proof: `pnpm exec vitest run packages/create-threenative/__tests__/web-brand.spec.ts packages/core/__tests__/worker.spec.ts` — 16 web-brand and 45 worker tests passed. Headed GPU capture remains AC-1.
- [x] Update template `loading.ts` + `scaffold.spec.ts` fingerprints so web builds skip the per-frame 3D cover while native hosts retain it (`loading.canvasCover` override works). proof: `pnpm exec vitest run packages/create-threenative/__tests__/scaffold.spec.ts` and `pnpm native:verify:desktop` — 201 related scaffolder tests passed. Desktop gate passed with 222,720 startup cover pixels and zero settled cover pixels.

#### Phase 2: Parallelize `t = 0 ms` preloads and remove serial `compressedTextures.ready` boot stall

**Status:** PARTIAL
**Files:** `packages/create-threenative/src/web-brand.ts`, `packages/core/src/game-startup.ts`, `packages/core/src/assets.ts`, `packages/core/__tests__/game.spec.ts`, `packages/core/__tests__/assets-cache.spec.ts` (and related `assets*.spec.ts`).
**Implementation:** Extend `withEnginePreload` (`web-brand.ts:219-266`) to preload `assets.manifest.json` (or inline it for manifests ≤64 KB when `assets.manifest.json` exists in bundle/public) right at page parse. In `game-startup.ts:160-251`, start manifest prefetching concurrently with `await createRenderer(...)`, and omit awaiting `assets.compressedTextures.ready` at boot when running on the owned Wasm engine unless raw ASTC validation or `engine: "threejs"` requires JS `KTX2Loader`.
- [x] Preload/inline `assets.manifest.json` in `web-brand.ts` and overlap manifest loading with `createRenderer()` in `game-startup.ts`. proof: `pnpm exec vitest run packages/create-threenative/__tests__/web-brand.spec.ts packages/core/__tests__/game.spec.ts` — 18 web-brand and 91 game tests passed. The production Collectathon inline path is verified under AC-2.
- [x] Skip eager `KTX2Loader.js` dynamic import and `compressedTextures.ready` boot wait on the owned Wasm engine while preserving lazy detection for standalone `.ktx2` textures and `engine: "threejs"`. proof: `pnpm exec vitest run packages/core/__tests__/assets*.spec.ts` — 345 related core tests passed, including KTX2 disposal, raw ASTC support, fetch order and lazy probe.

#### Phase 3: Trim artificial startup-readiness waits and skip redundant `afterHolds` warmups

**Status:** PARTIAL
**Files:** `packages/core/src/startup-readiness.ts`, `packages/core/src/game-startup.ts`, `packages/core/src/game-frame-loop.ts`, `packages/core/src/warmup.ts`, `packages/core/__tests__/startup-readiness.spec.ts`.
**Implementation:** Record a scene shader/material/compute version before `startup.hold()` executes so `afterHolds()` (`game-startup.ts:435-437`) skips `warmUpSceneWithCompletion` + `onSubmittedWorkDone()` when no new materials or compute nodes were attached. Tighten `STARTUP_STABLE_FRAMES` (`startup-readiness.ts:104`) from 5 to 2 on non-software GPUs and `STARTUP_HANDOFF_FRAMES` (`game-startup.ts:89`) from 3 to 1 when `rendererWorldPresented` is verified, then benchmark `collectathon` and `minimal`.
- [x] Skip `afterHolds()` warm-up when no new materials/compute nodes joined during holds and lower hardware-GPU gate waits (`STARTUP_STABLE_FRAMES` 5 → 2, `STARTUP_HANDOFF_FRAMES` 3 → 1). proof: `pnpm exec vitest run packages/core/__tests__/startup-readiness.spec.ts packages/core/__tests__/game.spec.ts` — 345 related core tests passed, including material and compute invalidation and startup readiness.
- [ ] Qualify cold/repeat load times and visual stability on `collectathon` (benefit) and `minimal` (control) via `pnpm bench:load` and visual judge (AC-1 through AC-4). proof: `pnpm bench:load --kit collectathon --network 20000:40 --runs 5` and `pnpm bench:load --kit minimal --network 20000:40 --runs 5`
