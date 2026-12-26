# Engine performance in a large outdoor game

## Outcome

**Four proposals screened, four rejected. No demonstrated frame or launch gain.** The [follow-up experiments](#follow-up-experiments-on-the-split-launch) measure a split launch and repeated settlement entries. The original profile below explains the order of investigation.

| Proposal | Deciding observation |
| --- | --- |
| Share first-use buffers | 80 bytes widened. A content scan took 159.72 ms against at most 4.92 ms in matching allocations and widening. |
| Reuse light-list branches on wide roots | Ordered lights matched and the walk got cheaper. Entry p99 cleared baseline noise in 0 of 5 pairs in each of two runs. |
| Add a second main-draw decision cache | Existing program hits reached 97.73% at spawn and 98.35% at entry. |
| Admit two model image batches at once | Peak bytes awaiting a copy stayed at 72,613,888. |

## Original spike decision

**Start with geometry residency at first use.** On a real campaign launch, 2,108 of 15,480 main-thread self samples landed in WebGPU buffer writes beneath geometry creation. The same wrapper took three samples in 3,971 at the spawn point. Separate startup from steady state.

**For sustained play, measure scene work before changing shaders.** The two spawn runs used 10.18 and 10.35 ms of main-thread task time per observation, with 3.98 and 4.16 ms mean sampled GPU time. A 120 Hz target gives 8.33 ms. Even the mean task budget needs about 1.84–2.02 ms back on this setup. No single proposed change has demonstrated that gain. The map is a counterexample with significant GPU backpressure.

**For area changes, test hierarchy invalidation.** Two recursive cache builders accounted for 8.88% of self samples during settlement entry. Establish whether scene edits are avoidable before making the engine cache more complex. This is a research queue, with no candidate build or measured speedup.

## What was measured

| Layer | Identity and boundary |
| --- | --- |
| Workload | Frozen outdoor level, built-in content only. Private input retained by the owner. No pending settlement revisions. Default local single-player simulation, 60 Hz fixed step, no seed override or deterministic lockstep. |
| Browser | Playwright 1.62.1, headed Chromium on private X11 virtual display, Vulkan, unsafe WebGPU, disabled Vulkan surface, uncapped with vsync disabled. Ryzen 9 5900X, RTX 2080. CPU affinity limited to six cores with their siblings. Loopback Vite 8.2.0 development server, fresh browser per run, 1440 × 810 viewport, High held fixed. |
| Installed consumer | Frozen offline install. Core, UI and three-native 0.3.44, runtime-native 0.3.45, assets 0.3.46, terrain 0.1.40, create-threenative 0.2.49 with package filename revision [2a9f14d2ab](https://github.com/ThreeNativeHQ/threenative-engine/tree/2a9f14d2abbb69d35cf46478153112064ac4ef07). Procedural environment 0.1.30 carries revision 63caac827c. Patched Three 0.188.0. |
| Source audit | All line numbers below use [b994567a07](https://github.com/ThreeNativeHQ/threenative-engine/tree/b994567a0706433c0da6569a59572156e19e7771). The only production change between 2a9f14d2ab and b994567a07 is #1033 in `packages/three-native/src/browser-backend.ts`. The C++ tree matches. Package filenames and matching binary bytes establish a source candidate, without an independent reproducible build. |

### Reading the measurements

The campaign profiler exposes the scene and renderer in memory, suppresses player death and skips the opening sequence. Walk and sprint use held input. The overview toggles the map. Later views reposition the player and camera, so they exercise changes in visibility without replaying the whole mission. The settlement and landmark views test existing content only. They do not certify a room-by-room interior run.

- Browser cadence uses one observation per animation callback with an advancing raw renderer frame counter. Check its delta against observations. A gate refusal returns before increment in `packages/three-native/src/browser-renderer.ts:738–749,785–798`. Do not subtract refusals twice. This measures render opportunities, including a partial first interval. It cannot establish scanout, input latency or physical FPS.
- Main thread uses the change in CDP Performance `TaskDuration` with `threadTicks` over the window divided by observations. Includes page and probe work. Worker CPU, blocked wall time and GPU execution require separate measurements.
- GPU samples use advancing source IDs. The renderer receives results asynchronously (`browser-renderer.ts:831–854`). They can cross phase boundaries. Stage values are nested or overlapping. Do not add CPU, GPU and wall columns or assign a late result to a particular hitch.
- Under `packages/runtime-native/src/engine/`, `wasm/web_host.cpp:189–206,439–450,494–532` publishes cumulative CPU clocks and work. Subtract endpoints. The host wraps database work, prepare contains planning and shadow building, encode contains post (`renderer/renderer.h:1063–1066`). These are elapsed scopes, distinct from exclusive profiler samples. The frame split is the last render, including shadow geometry (`browser-renderer.ts:812–830`).

Chromium 151.0.7922.34 reported NVIDIA Turing via the engine device. The measured response was the threaded engine. SHA-256 identities follow. The Vite transform changes loader bytes.

| Artifact | SHA-256 |
| --- | --- |
| Threaded Wasm, installed and fetched | `3e6524985870290e159076f981c4b88088897e5b0cb1c9f13f37660ddb1901db` |
| Installed threaded loader | `60794b68619b67b7202d804006d622d550f1aa34e79c40020ae5ab8e69ca7b1f` |
| Served main loader | `37349dec6140b7f7dd27c0022890c9e842f1fa20de12f55882a926ef7b3f7ccc` |
| Served worker loader | `b4ce6be5d7e2826b72875f8d73a6600fdbf6c091fbfed547e596569ce4a40fdb` |
| Threaded symbols | `db9cbd259d350b9456ba3120d5b4e847cef0ec73425d288de1a90222c242551c` |

The loader bindings and binary export section agree with symbol indices 1741 (poll), 2401 (frame) and 3711 (render). Resolve indices only for the engine module. Another Wasm module belongs to gameplay.

## Timing runs

A and B are repeats of **the same build**, separated by diagnostic run D. The shared GPU lock and local suite lock were held. At 113 monitor polls about two seconds apart, no sampled compiler or build driver appeared. One-minute load ranged from 5.51 to 10.39 and graphics clocks from 630 to 1,995 MHz across startup and play. The machine was shared. These checks reduce contamination without ruling out short jobs or other GPU clients.

Each row uses 4.1 s after a 4.8 s initial settle or at least 2.4 s on later views, plus a pending vegetation check. Movement begins at the sample boundary. Walk covered about 10.4 m and sprint 26.2 m. Both runs stayed on High with ambient occlusion and antialiasing. No `TN_ENGINE_FALLBACK` appeared. The 232 s lease expired in B's landmark window, which is excluded. No repeat of that view is implied.

Times in ms. N counts callbacks observing new renderer work, Δ counts raw frame advances, skips count gate refusals. Percentiles use sorted index floor(p × N). Tail counts use 33.4 ms. Draws and triangles are renderer counters sampled at those callbacks, including shadow work. These can differ from the last-pass split and do not measure rasterized triangles. Where N differs from Δ, treat the row as a callback diagnostic only, especially the map. Short p99s describe these runs only.

| View | N / Δ / skips | p50 / p95 / p99 | Max / tail count | Mean interval / thread | GPU mean / p95 (N) | Draws / M triangles |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Spawn A | 397 / 397 / 0 | 11.22 / 15.83 / 23.67 | 26.93 / 0 | 10.35 / 10.18 | 3.98 / 4.28 (50) | 383 / 14.16 |
| Spawn B | 391 / 391 / 0 | 11.10 / 16.61 / 20.22 | 28.00 / 0 | 10.51 / 10.35 | 4.16 / 5.25 (48) | 383 / 14.17 |
| Walk A | 389 / 389 / 0 | 11.10 / 16.36 / 21.46 | 24.81 / 0 | 10.55 / 10.42 | 4.17 / 4.77 (48) | 382 / 14.43 |
| Walk B | 450 / 450 / 0 | 9.90 / 13.65 / 16.64 | 25.14 / 0 | 9.12 / 9.02 | 4.28 / 4.94 (56) | 379 / 14.35 |
| Sprint A | 414 / 414 / 0 | 10.40 / 14.85 / 17.61 | 23.77 / 0 | 9.90 / 9.78 | 4.40 / 4.90 (52) | 364 / 14.54 |
| Sprint B | 414 / 414 / 0 | 9.98 / 16.12 / 19.72 | 23.38 / 0 | 9.90 / 9.78 | 4.54 / 5.08 (51) | 364 / 14.55 |
| Map A | 615 / 627 / 197 | 6.44 / 12.93 / 15.94 | 33.05 / 0 | 6.68 / 6.51 | 7.19 / 7.68 (33) | 465 / 12.00 |
| Map B | 758 / 781 / 352 | 5.11 / 12.38 / 17.66 | 28.03 / 0 | 5.41 / 5.18 | 7.45 / 8.07 (29) | 377 / 9.71 |
| Trench A | 530 / 531 / 3 | 6.89 / 14.29 / 18.45 | 39.45 / 1 | 7.74 / 7.64 | 4.22 / 4.68 (51) | 337 / 15.49 |
| Trench B | 761 / 769 / 76 | 4.51 / 10.87 / 12.38 | 18.31 / 0 | 5.39 / 5.26 | 4.14 / 4.75 (41) | 304 / 14.05 |
| Fortified post A | 567 / 567 / 0 | 5.92 / 12.31 / 14.95 | 22.15 / 0 | 7.25 / 7.15 | 3.92 / 4.34 (64) | 385 / 17.38 |
| Fortified post B | 564 / 564 / 0 | 6.29 / 11.87 / 15.51 | 22.16 / 0 | 7.28 / 7.21 | 3.91 / 4.35 (67) | 386 / 17.38 |
| Lookout A | 522 / 522 / 0 | 7.38 / 12.47 / 16.72 | 26.39 / 0 | 7.86 / 7.73 | 4.17 / 4.65 (55) | 394 / 17.22 |
| Lookout B | 540 / 540 / 0 | 6.94 / 11.86 / 14.62 | 17.25 / 0 | 7.60 / 7.52 | 4.29 / 4.85 (58) | 397 / 17.26 |
| Settlement A | 315 / 315 / 0 | 12.03 / 26.48 / 35.18 | 42.29 / 4 | 13.04 / 12.89 | 4.50 / 6.98 (36) | 341 / 15.35 |
| Settlement B | 754 / 754 / 0 | 4.75 / 9.07 / 10.23 | 19.40 / 0 | 5.44 / 5.40 | 3.77 / 4.22 (47) | 309 / 14.69 |
| Landmark A | 758 / 760 / 2 | 4.37 / 10.08 / 14.79 | 28.37 / 0 | 5.41 / 5.33 | 3.21 / 3.69 (60) | 210 / 12.68 |

The spawn and sprint are consistent with a main-thread limit. The map has 197 and 352 gate refusals and GPU samples averaging over 7 ms. A callback rate faster than that does not prove the GPU finished each picture. Resolve submission IDs and frame presentation before tuning the gate. The two settlement runs diverge sharply. The pending check took the total settle to 6.70 s in A and 3.08 s in B. This is not a stable camera benchmark or evidence of a repeatable 35 ms p99.

### Launch, first interaction and streaming

- Navigation to scene-ready was 16.56 / 16.21 s. Fresh browser profiles, local files, warm filesystem possible, no WAN simulation. The briefing transition to game state took 756 / 777 ms from the observed state change, excluding menu dwell. The largest animation callback gap near entry was 92.5 / 97.7 ms. These are UI and scheduler observations, not time to first visible pixel.
- Resource Timing recorded 137 model and image responses totaling 188,135,568 encoded body bytes before ready on both launches, including 80 GLBs totaling 157,355,200 bytes. Through the completed settlement windows only two further JPEGs appeared in this filter, totaling 559,050 bytes. That puts 99.70% of this class of bytes before ready. The filter uses GLB, PNG, JPEG (.jpg), WebP and KTX2 suffixes, excluding audio, scripts and other payloads. It measures response bodies, not unique assets, expanded texture memory or necessity for spawn.
- The last of those early responses completed at 11.67 / 10.34 s. Later entry work can include assembly and upload of resident assets. There is no evidence for blaming an inland network fetch. Inspect first-visible dependencies with the game owner before deferring content. The engine already offers `addInSlices` in `packages/core/src/streaming.ts:220–300` and `AdmissionBudget` in `packages/core/src/world-load-limiter.ts:90–111`. A single expensive unit can overrun a slice.
- At settlement entry the largest animation callback gap starting from 100 ms before repositioning through 2.4 s after was 44.9 / 31.5 ms. Outside measurement windows the probe serializes results and collects resource entries. Discard gaps at those boundaries. No cold interior traversal, sustained firefight replay with identical AI, or continuously scripted camera orbit was verified.

## Diagnostic run D

One separate launch with CDP CPU sampling through briefing, then five 4.1 s profiles. It skipped the walk and the map, post and lookout measurement windows. The map toggles and rapid post and lookout repositions still occurred and may have added churn before settlement entry. Settlement sampling began about 0.23 s after repositioning, **without** waiting for the pending check. This deliberately captures change. Other measured views used the usual settle. Instrumentation included scene inventories before samples, per-observation engine snapshots and WebGPU method counters. Treat all D timings as diagnostic. For example, spawn mean interval was 14.52 ms here versus 10.35 / 10.51 ms above.

### Where the main thread was sampled

Exclusive CDP node hit counts over all hits, including idle and unattributed program time. Each named Wasm index belongs to the verified engine URL. Unmapped indices stay unassigned. A self hit at a JS API boundary may include synchronous driver waits. No conversion from hit counts to execution milliseconds or total speedup is assumed.

| Window | Total | Render prepared #908 | Project #1444 | Skeleton #1187 | Cull walk #2239 / light walk #2238 | Queue write wrapper | GC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Launch | 15480 | 55 | 41 | 9 | 16 / 5 | 2110 | 134 |
| Spawn | 3971 | 160 | 151 | 83 | 6 / 6 | 3 | 16 |
| Sprint | 3999 | 140 | 141 | 64 | 3 / 2 | 3 | 15 |
| Trench | 4036 | 216 | 142 | 47 | 6 / 1 | 6 | 13 |
| Settlement entry | 3951 | 145 | 96 | 14 | 236 / 115 | 1 | 42 |
| Landmark | 4023 | 169 | 147 | 8 | 8 / 5 | 6 | 17 |

Of 2,110 startup `_wgpuQueueWriteBuffer` hits, 2,108 have the stack from `Renderer::renderPrepared` through `GeometryCache::sync`, `GpuResources::createBuffer` and Wasm-to-JS. The wrapper samples clustered 8–12 and 13–16 seconds into the profile. The 13.62% share is a diagnostic ceiling on the observed leaf samples that eliminating this path entirely could remove. It gives no estimate of avoidable bytes.

Image copies had 720 launch self hits and `decodePicture` 276. Before ready, 394 observed bitmap promises completed with median 275 ms and p95 864 ms from request to resolution. These waits overlap. The 412 external copy calls had median 0.66 ms and p95 11.63 ms synchronous duration. Counts need not pair one-to-one. Worker parse time, decode CPU and GPU completion remain unattributed.

### Work per observed interval in D

Endpoint differences divided by N minus one, across successive observations. Times are mean elapsed ms. GPU splits use changing source IDs after the first row. WebGPU calls count all main-realm producers. The engine queue byte counter excludes initial creation writes and can differ from the browser total. A changing snapshot can cover multiple advances.

| View | N | Host render / scene / prepare (plan) / encode | Dirty transforms | Queue bytes / browser writes | Render / compute passes | GPU main / shadow / other (N) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Spawn | 283 | 4.64 / 1.90 / 2.14 (0.83) / 0.44 | 3663 | 436148 / 139.1 | 12.4 / 2.0 | 2.92 / 0.04 / 1.19 (35) |
| Sprint | 301 | 4.59 / 1.76 / 2.07 (0.76) / 0.59 | 3659 | 429566 / 125.4 | 12.4 / 2.0 | 2.88 / 0.05 / 1.30 (37) |
| Trench | 512 | 3.00 / 1.05 / 1.53 (0.62) / 0.32 | 2086 | 222169 / 90.9 | 12.2 / 2.0 | 3.13 / 0.04 / 1.12 (53) |
| Settlement entry | 276 | 4.38 / 1.18 / 1.74 (0.67) / 0.41 | 1811 | 239155 / 65.3 | 12.4 / 2.0 | 2.97 / 0.13 / 0.91 (34) |
| Landmark | 533 | 2.44 / 0.92 / 1.10 (0.41) / 0.31 | 1472 | 128595 / 42.9 | 11.8 / 1.9 | 2.21 / 0.09 / 0.97 (61) |

The diagnostic spawn inventory contained 9,720 scene nodes, 1,574 meshes, 535 skinned meshes, 75,635 declared instances and 296 distinct material references. At the landmark those counts were 10,400, 2,228, 535, 285,964 and 300. These include hidden objects and instance capacity. Skinned meshes are not character counts. Last-render mean main/shadow draws were 363/28 at the spawn and 273/62 during settlement entry. One spawn `TN_PROJECTION` window reported 615 considered, two culled and 280 frustum exemptions. Automatic render projection was disabled by the consumer. Do not infer the number of redundant draws from either fact.

The spawn produced 110.7 uniform-usage writes carrying about 45,468 bytes per interval, within 139.1 browser writes. The mean logical uniform arena was 584,759 bytes. The difference matters because ranged uploads already exist. No spawn pipeline compile or buffer creation was observed between snapshot endpoints. Managed heap endpoints were 129, 153, 182, 127 and 167 MB in D order. These are neither allocation rates nor proof of a leak. Symbols containing `tn::binding::` accounted for 151 spawn self hits. This is a name filter, not a count of JS↔Wasm calls. Count by ABI entry before proposing another bridge rewrite.

## Ranked implementation queue

Paths below are relative to `packages/runtime-native/src/engine/` unless otherwise indicated. Confidence concerns the measured site. Gains remain hypotheses. Effort estimates cover the first experiment by one engineer, excluding full release qualification.

### 1. Reduce first-use geometry traffic

**High confidence in site, unknown avoidable fraction. High startup impact if redundant. Two days, medium risk.** Large streamed worlds with repeated props and multiple levels of detail can allocate many stores before first play.

- `renderer/geometry_cache.cpp:28–80`, `GeometryCache::sync`, reuses by store identity and version. First use, usage widening, resize, epoch change or GPU release can lead to creation with CopyDst. `renderer/gpu_resources.cpp:35–38,167–202`, `GpuResources::createBuffer`, then writes aligned chunks of up to 128 KiB plus a padded tail. This bypasses the running byte counter at `gpu_resources.cpp:235–260`. A low queue delta cannot clear startup. The shipped chunk size already beat mapping in the recorded comparison. Do not simply switch it back.
- First record count, bytes, first-visible frame and creation reason per store generation, separating compilation, shadow and visible use. Compare distinct stores with identical content offline. If widening dominates, union known uses before the first allocation. If duplicate immutable payloads dominate, test sharing the GPU allocation with detach on mutation. Keep Three attribute identity, dirty ranges and disposal independent. Avoid hashing every hot frame.
- Keep handles device-local, preserve zero padding and indexed types, and retire only after queued readers finish. A CPU copy or extra residency can erase fewer crossings. Test alias mutation, growth, release/recreate and device loss. Reject if most bytes are unique and immediately needed, or if reduced creation bytes fail to improve cold scene-ready without a first-turn hitch.

### 2. Contain scene edits during streaming

**High confidence in rebuilds, medium in remedy. Potentially large entry-tail effect. Two days, medium to high risk.** Applies to chunked open worlds and games spawning crowds or effects.

- `scene/object3d.cpp:332–335`, `Object3D::markHierarchy`, updates ancestor revisions. `scene/projected_cull.cpp:180–204`, `ProjectedCull::walk`, discards the node list on key change. `renderer/render_database.cpp:1112–1146`, `RenderDatabase::lightsUnder`, recursively rediscovers lights on a miss. The two recursive helpers received 236 and 115 self hits out of 3,951 at entry versus six each on the spawn. This establishes work, not the mutation responsible for a particular stall.
- In a repeated entry trace join rebuild counts to changed roots, camera swaps and add/remove sites. First test attaching fully assembled chunks through existing sliced admission. If the game repeatedly reparents unchanged objects, fix that caller. If legitimate edits dominate, prototype retaining clean child spans in C++ and rebuilding only changed branches. Keep a full walk for ambiguous changes.
- Preserve child order, camera ancestry, visibility, layers, LOD and shadow membership. Do not retain raw pointers past detach or publish partial lists from workers. Extra indexing costs memory and CPU on highly dynamic scenes. Compare ordered visible IDs and lights against a full walk across reparent, removal and two cameras. Reject if rebuilds disappear after owner fixes, if edits touch most branches or if entry p99 stays within noise.

### 3. Separate stable draw decisions from moving poses

**High confidence in sustained work, medium to low in savings. Three days, high risk.** Relevant to repeated materials, large static backdrops and skinned crowds.

- `renderer/render_database.cpp:3003–3046,1303–1349`, `RenderDatabase::render` and `project`, prepare joints and traverse renderables. `scene/object3d.cpp:965–980` and `animation/skinning/skeleton.cpp:188–215` already skip eligible subtrees and unchanged palettes. `renderer/renderer_frame.cpp:1614–1640,2228–2290`, `Renderer::renderPrepared`, builds the plan including per-view cull inputs. The 0.83 ms mean spawn plan is part of 2.14 ms prepare in D. Remeasure without the extra instrumentation before setting any savings bound. Index 908 covers a large function, not just planning.
- Split inventory into static, rigid movers and rigs. Count plan hits, miss reasons, matrix visits versus writes, palette versions and visible batches per fixed step. Recheck after #1032. Only if stable decisions are repeatedly rebuilt, prototype reuse of immutable program and binding decisions for consecutive compatible opaque draws. Keep per-camera transforms, dynamic offsets and cull data fresh. Compare against an unchanged busy view and a scene with continuous material edits.
- Preserve Three object identity, callbacks, transparent order, depth, shadows and skinning. Invalidate on layout, material version, topology, target, light or instance storage changes. Retaining bindings increases memory and can pin released resources. Keep lifetime on the owning renderer thread. Reject on stale poses, extra GPU work, cache churn or unchanged thread time. Avoid a new batching API. The current consumer opts out of automatic batching.

### 4. Bound image staging only if the launch trace warrants it

**Medium confidence in blocking work, low in scheduling benefit. One day, medium risk.** Useful for many textured models arriving together.

- `packages/three-native/src/browser-abi-types.ts:512–544`, `gltfOf.loadGltfAsync`, awaits the embedded picture set before starting a parse ticket. `packages/three-native/src/decode-picture.ts:9–20` uses browser bitmaps. `wasm/web_host.cpp:66–74,255` crosses back to the browser to copy them. The promise durations include queueing. The trace cannot say which model blocked first play.
- Track ready-to-copy backlog, live bitmap bytes and time to first visible material by ticket. Test bounded admission of later independent models with existing loading primitives before altering scheduling. Keep device work on the owner thread, preserve indexed image mapping, color and alpha semantics, decoder fallback and release on cancellation. Smaller batches may reduce peak memory but starve parallel decoders or postpone first use. Reject if the queue stays shallow or first-visible time worsens.

## Work to keep separate

| Owner or existing mechanism | Consequence for the next experiment |
| --- | --- |
| #1033 merged | `packages/three-native/src/browser-backend.ts:1141–1162,1188–1196,1340–1347` retains action clip/root identities and avoids flushing unrelated geometry before world reads. The PR records fewer calls and 764 passed tests with two skips. No consistent whole-game uplift established. Rebaseline before attributing old bridge samples. |
| #1032 and PRD-1036 | Heap reads each frame, mixed crowd GPU skinning fallback, dropped character retention and native load starvation already have fixes under review. Cross-language object cycles have an owner. Do not open duplicates or assume these patches ran here. |
| #1035 and #1031 | Bulk attributes, material groups, BVH and plane distance work are covered by #1035. Keep shutdown safety and engine verification with #1031. Component throughput cannot predict a campaign frame. |
| #1034 | Independent native HUD investigation reports roughly 33 ms waiting at 60 Hz with vsync versus 2 ms without. Separate player and workload protocol, no native rerun here. Keep input and presentation with that investigation. Disabling sync is a diagnostic only. |
| Existing render work | [Previous measurements](../../PERFORMANCE-LEARNINGS.md) include scatter batching, main and shadow bundle reuse, ranged uploads and a GPU-work frame gate. Do not repeat a blanket worker split for small uniform blocks. Check cache misses and actual changed bytes first. |

## Reproduction and acceptance

From the engine root with built playtest tools, an authorized game server and a private evidence directory outside the repository, use these for source comparison, runtime identity and independent diagnostics. Run the browser command on an isolated display inside the same exclusive GPU lease as the game profiler. Set the URL to a workload that enters gameplay automatically for the generic trace. It cannot navigate a private menu.

```sh
git diff --stat 2a9f14d2ab b994567a07 -- packages
sha256sum "$GAME_ROOT"/node_modules/@threenative/runtime-native/build/web/tn-native-engine-web*
node packages/playtest/dist/runner/cli.js trace --url "$GAME_URL" --seconds 30 --key KeyW --out "$PRIVATE_DIR/trace.json" --text
node packages/playtest/dist/runner/cli.js perf --file "$PRIVATE_DIR/frame.log" --text
```

The log reader summarizes engine windows. It cannot reconstruct the callback distribution above. For an exact rerun use the authorized frozen input and private capture probe, or reproduce the phase schedule above with the campaign profiler. A public checkout alone cannot reproduce the private scene.

1. Repackage the current baseline and candidate from known commits. Verify loaded bytes, adapter, resolution and quality on every launch. Start the isolated server before taking the shared capture lock. Exclude builds. Keep captures under four minutes per lease.
2. Run three A/A pairs to measure noise, then five alternating A/B pairs with the same replay, timing-only, at least 30 s per measured view after settling. Split movement by fixed-step count. Repeat cold navigations separately. Use production bundles for acceptance. Record CPU load, GPU clocks, gate skips and actual submitted and presented counts.
3. Require the predicted counter to move and the targeted frame metric to improve beyond the largest paired A/A difference in at least four pairs. Reject worse p99, GPU time or peak memory beyond noise. Repeat on a second heavy scene and a small control. For shared C++ changes run native conformance and a desktop replay.
4. Preserve Three.js mutation and disposal semantics. Compare same-pose captures twice per arm with an independent visual judge. Require neutral or better, including animated shadows, occlusion and transition frames. Keep private pictures local. No quality reductions, new public switches or game-specific paths.

## Follow-up experiments on the split launch

These are mechanism screens. The earlier sample percentages predate split loading. The production bundle used #1033 browser bindings and threaded Wasm from b994567a07 plus #1035 at 6cf07c6b8c with private probes. Compiler output, packaged Wasm and browser response matched. The same browser recipe ran muted on NVIDIA Turing at 1440 × 810, High, under the shared GPU lease. Concurrent CPU work and tracing preclude FPS claims.

### 1. Reject usage widening and general content sharing

Two cold launches reached scene-ready with 463 allocations and 66,064,670 payload bytes (66,064,700 aligned) each. The first continued through three settlement circuits. The second ran out of Vulkan device memory during later streaming. Only its completed launch contributes here.

| Creation reason | Allocations | Payload bytes |
| --- | ---: | ---: |
| First observed store | 462 | 66,064,590 |
| Additional usage | 1 | 80 |
| Growth, other resize or epoch change | 0 | 0 |
| Release and recreation, including a repeated ID after eviction | 0 | 0 |

Compilation created 435 buffers (51,731,738 bytes), main draws 19 (2,852,952), other syncs nine (11,479,980) and shadow draws none. The probe tracked first sync by store ID and pass. Main and shadow references started at renderer plan 6. By the end of the first replay, 393 launch allocations (45,882,178 bytes) had main-pass references. This does not establish visible pixels. The five-second warm spawn control added 13 first uses (1,270,008 bytes) with no widening or recreation.

Matching length and 64-bit FNV-1a across distinct store IDs gave an **upper bound of 9,415,196 bytes (14.25%)** in 90 later allocations. Fingerprints cannot certify equality, overlapping lifetimes or immutability. Of these, 45 (8,444,496 bytes) were repeated float conversions of 15 source attributes at unchanged versions. The other 45 accounted for 970,700 bytes.

The second launch timed the creation call and fingerprint loop separately. Creating all buffers took 349.16 ms of host elapsed time. Matching allocations plus the widened store took 4.92 ms, including 3.90 ms for the converted stores. Scanning all payloads took 159.72 ms. Even free reuse could remove only about 1.4% of that measured creation scope. Pre-union saves at most 80 bytes. Keep ownership unchanged. Background streaming to the settled spawn added 314,814,090 bytes including 75,628,958 possible repeats outside the launch boundary.

### 2. Reject changing the wide-root light walk

The application’s grass change did not alter scene parenting. The first split-load replay showed 108, 108 and 107 light-list rebuilds in three entry windows. They visited 1,052,770, 1,060,108 and 1,059,767 nodes, respectively. The projected walk already reused 1,002,452 of 1,072,219 nodes in the first window. Both caches come from #1035. Its light walk falls back to full traversal above 256 immediate children regardless of depth.

For the next screen the split loader included the grass fix and sequential settlement admission. A passive wait expired after 85 seconds. Opening the map requested settlement readiness before returning to the spawn. These runs form a separate series. The candidate kept the small-tree fallback and tested the wide-tree fallback only after measuring fewer than four nodes per direct child. A standalone 320-child hierarchy with 24 descendants per child reproduced the problem. After editing one branch, unchanged/edited probe visits went from 1/1 to 0/1.

In five entries the same camera and root accounted for 864 projected rebuilds, reusing 7,937,607 of 8,553,432 nodes. For lights, a diagnostic rotated two stock collectors and the candidate on the same root and compared ordered pointers. Across 1,713 calls, 857 rebuilt, with median fan-out 608 and zero output differences. The candidate visited 82,070 nodes across these calls. Median rebuild time was 1.030 and 0.540 ms for the stock copies versus 0.015 ms for the candidate. Calling multiple walks changes cache warmth. Only the separate single-walk replay can test the effect on frames.

The single-walk screen used the joined engine sources (5da2c57905, unchanged in the runtime at fda560f8fa), with a private selector between stock and candidate, one active collector at a time. Packaged and fetched threaded Wasm SHA-256 was `5ccb6a22e9ca0cf38a28fdd5269d073e0cf5903bb0c1c861b45fcb4b3353bbc1`. Each visit returned to the approach for 1.8 seconds and measured 4.5 seconds from entry. Three A/A pairs preceded five alternating A/B pairs. The primary screen was entry p99. The comparison below uses medians of window values. These short, live simulation windows can reject a change. They cannot qualify a gain under the 30-second protocol above.

| Run, stock → candidate | Light walk ms per observation | Main thread ms per observation | GPU mean ms | Callback p99 ms | Largest A/A p99 gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| First | 0.4335 → 0.0046 | 8.949 → 9.062 | 3.414 → 3.508 | 20.595 → 19.600 | 35.925 |
| Repeat | 0.4826 → 0.0038 | 9.793 → 7.918 | 3.467 → 3.277 | 19.655 → 18.665 | 32.895 |

Entry p99 moved in the desired direction in three of five pairs each time. **Zero pairs beat their run’s A/A gap.** In the first comparison, callbacks / frame advances / skips totaled 2,214 / 2,218 / 63 versus 2,565 / 2,565 / 0. The repeat recorded 2,190 / 2,244 / 370 versus 2,842 / 2,886 / 639. Draw counts also varied. These are callback diagnostics on unequal live workloads. They establish no frame gain. An earlier attempt timed out before entry and contributes no samples. Keep the patch and standalone visit test in the PR record only.

### 3. Reject a second cache for stable main-draw programs and pipelines

On the updated split load, the warm spawn window had 111,026 program hits in 113,607 lookups (97.73%) and 111,023 pipeline hits in 113,604 lookups. Of 2,581 program misses, 1,420 lacked a populated record and none with a populated record changed the light key. Across five entries, 297,110 of 302,092 program lookups and 297,019 of 302,076 pipeline lookups hit. Of 4,982 program misses, 3,406 lacked a populated record. The remaining 1,576 required different material kind or vertex variant. Skinned rows accounted for 27,395 of 301,941 planned rows.

The proposed trigger was repeated resolution of identical decisions. The existing record already returns both handles for unchanged keys. No additional stable miss class appeared. Keep transforms, offsets and cull inputs fresh. These counts do not measure every binding operation, palette update or matrix visit, and say nothing about the cost of #1032.

### 4. Reject limiting concurrent model image batches to two

Two fresh browsers used the same updated production bundle, first unrestricted and then capped at two model batches through decode completion. Both processed eight image-bearing tickets, 39 embedded images and 162,267,136 bytes estimated as width × height × 4 before scene-ready. Peak overlapping batches fell from six to two and the maximum decoded-but-uncopied count fell from 21 to 16. **Peak waiting bytes remained 72,613,888 in both arms.** Peak decoded bytes without an observed close also stayed at 162,267,136. These are bitmap estimates, not measured VRAM.

Median ticket request to first external copy rose from 483.6 to 1,045.6 ms. The last copy occurred at 3.50 versus 5.69 s from navigation, and scene-ready at 6.62 versus 15.27 s. All 39 had been copied by readiness in both runs. A copy is a prerequisite for sampling, not proof of a visible material. With one pair on a shared machine, the timings are directional. Reject this limit for the unchanged peak byte backlog and lack of a positive launch signal. No decoder or cancellation behavior changed.
