# Performance learnings

This file is the central record of performance levers tried in this repository, and of the method lessons they
taught. Read it before you choose a lever. Add one entry for each closed lever (keep, reject or inconclusive)
before you start the next one, and an insight from a failure only when it is valuable. Update an existing entry
instead of adding a near-duplicate, and merge or trim entries when the file grows redundant. Keep the conclusion of
every rejected lever so that nobody retries it without a new reason. The `performance-optimization-loop` skill follows this file. Older per-PRD records are in each
PRD's "Tried and rejected" or "Decisions" section, for example
[PRD-610](docs/PRDs/performance/PRD-610-native-engine-wins-on-real-games.md).

## Method lessons

- **Low native IPC was thread placement, not V8 or engine code.** On Xvfb the GPU worker busy-waits inside the NVIDIA present (`__vdso_clock_gettime`, 55% of the player's process cycles) and shares cores with the game thread. The same Midway binary read 32M to 50M cycles per frame at 20.5M instructions as host load changed. An external watcher that gave the game thread its own core moved main-thread CPU 7.22 / 9.41 / 9.77 → 6.11 / 6.64 / 7.74 ms (IPC 0.66 / 0.57 / 0.70 → 0.82 / 0.83 / 0.93) with identical instructions (2026-10-15, campaign `artifacts/native-performance-loop/prd610-placement-20261015`). Before you judge a lever by CPU ms, check where the game thread and the present worker run; a lever smaller than the placement noise cannot be resolved by more pairs.

- **Profile the owning worker before optimizing the main thread.** The PRD-610 exact-window native process recording attributes dominant worker samples to Vulkan presentation/NVIDIA-driver ancestry, including clock reads; main-thread sampling would miss this owner. Retain recorder scope, sample losses and resolved ancestry. CPU samples inside present do not establish whether GPU backlog, driver polling or a virtual display causes the cost; render-pass GPU timestamps also exclude queue waiting and final swapchain presentation. Use a separate discriminator before choosing a fix.

- **Measure full-loop completion separately from render-body cost:** [PRD-610 AC-19](docs/PRDs/performance/PRD-610-native-engine-wins-on-real-games.md) records the unqualified first diagnostic and its missing body-cost attribution. Midway publishes state every six updates, so recorded state-transition timestamps are publication witnesses, not exact simulation-event times. Native-only HUD/player coordinates are not cross-arm equality witnesses; use existing shared state and scene-camera observations while retaining exact-state limitations.

- **Include cache storage in the measured candidate.** The experimental Object3D compose cache compares bitwise TRS/pivot inputs and still verifies published matrix bytes, preserving escaped raw writes. It adds 240 bytes/node (440 → 680), allocated without an environment switch. Baseline edge cases pass before implementation; the candidate passes 80 focused native checks plus startup. This establishes readiness only: unchanged-transform work may shrink, but larger nodes and input comparisons can offset it. Timing, parity and a fresh visual judge are still required before promotion (PRD-610 AC-20).

- **LTO can expose generated-header ODR bugs.** The runtime and math script headers generated different external-inline `runtime_scripts::find` definitions. With global GCC IPO, both audio startup fixtures failed despite identical, complete generated inputs. Giving each generated lookup internal linkage (`static inline`) makes both fixtures pass on IPO and rebuilt non-IPO arms. SDL's existing tray `objcopy` rewrite also requires `SDL3-static` to remain non-LTO. Each corrected arm passes 37 CPU checks plus 27 V8/player checks and warning-free audio startup; this is correctness readiness, not a measured speed win.

- **Count redundant setters before guarding them.** `TN_MATERIAL_DIAGNOSTICS=1` now adds cumulative opacity-write buckets and record/graph rebuild counts plus thread CPU to existing `TN_PLAYER_RENDER_HOLD` boundaries. Default off; setter/version semantics remain unchanged. Four focused ctests pass after missing-member compiler RED. Difference the host-tick markers around the exact 1,000-tick window; cache-miss-body CPU is an upper bound within those bodies, not complete rebuild cost or opacity-only attribution. The first diagnostic acquisition rejected the invalidation guard budget (see the native opacity entry below).

- **Size a lever before you code it.** Measure its ceiling with a counter or a phase timer inside the measured pose
  windows (`TN_PLAYER_CROSSINGS=1`, `TN_RENDER_PREPARE_SPLIT=1`, a temporary env counter). Then project calls per
  frame times cost per call. On 2026-10-14, two levers chosen from profile shares were flat in A/B.
- **A profile window must exclude loading.** A 100 s call-graph capture of the Midway player included load-time
  garbage collections, so it gave the V8 GC prologue 4.9% of samples. Inside the pose windows there was one GC per
  34 frames. `TN_PLAYTEST_CPU_PROFILE_DIR` now records only the existing ACK-controlled 1,000-frame pose windows;
  sampled windows and runs are excluded from benchmark qualification.
- **Bound symbol decoding too.** On the native monolith, full inline expansion left `addr2line` at 99% CPU.
  `perf report --no-inline` decoded all three recordings in under one second each. Set `DEBUGINFOD_URLS=` for
  local-only decoding; use `TN_V8_FLAGS=--perf-basic-prof` before launch when JIT names are needed, and preserve
  that player's `/tmp/perf-<pid>.map`. Unresolved anonymous samples are not proven JavaScript.
- **Instructions per frame are the low-noise metric on a loaded host.** Milliseconds and cycles moved by 13 to 17%
  when only the host load changed (load 18 to 11) on 2026-10-14. Alternate off and on runs, and judge with at least
  two pairs.
- **Retired instructions undercount memory-bound work.** Record cycles or thread CPU time beside them. When the two
  disagree, the change moved memory traffic, not computation.
- **Serialize timed runs with one lock.** An "idle for 40 s" `pgrep` check starved queued runs for 50 minutes,
  because `pgrep -f` matches shells whose command text only contains the script name.
- **A capture timeout is not a game result.** The shared capture queue races for admission and is not FIFO; its default 120 s wait can expire behind a healthy four-minute playtest. Doctor passed after `visible-resume-base-1` exited 75 with zero windows. Existing `CAPTURE_LOCK_TIMEOUT_MS=900000` permits a bounded 15-minute wait; preserve failed attempts and do not retry again on the same queue-timeout cause.
- **Ratio levers live in the engine.** A fix in code that both arms run (for example `@threenative/core`) lowers the
  absolute cost but does not move the native or web Wasm ratio against three.js.
- **On the web Wasm engine, count crossings by class first.** Each bridge get costs ~0.8 µs and a `children` read
  re-wraps every child, so code that is free in plain three.js is slow here. Removing a whole class of crossings
  pays (2026-10-27 bridge cache below); making each crossing cheaper does not (2026-10-14, 2026-10-15 rejects).
  `TN_BRIDGE_WARNING` names the property and the caller.
- **The frame meter must count drawn frames.** Until 2026-10-27 `presented` and `fps` counted rAF ticks; the web
  engine declines a draw while two frames are on the GPU, so 2-63 lost frames per 5 s read as 60 fps.
  `drawnFps`/`drawn` now sit beside them. Read them, and record `nvidia-smi pmon` beside each reading: the skips
  followed another process's GPU load, not engine cost.
- **A 60 Hz panel caps what you can see.** Measure frame cost uncapped (`--disable-gpu-vsync
  --disable-frame-rate-limit`, headed, real GPU) when the target is above the panel rate. On a desktop at load 25-40,
  paired A/B moved to the laptop's Iris Xe; the NVIDIA reading is still owed for those levers.
- **A traced bucket of many tiny JS calls is a rank, not a size.** On 2026-10-27 the trace gave bridge glue 3.6-4.2 ms a
  frame; counting every wrapper entry gave about 0.4-0.5 ms. Count the calls and price them on a bench before you size
  a glue lever from a trace.
- **A named `memcmp` in a Wasm profile is a variable-length compare.** clang inlines constant-size compares (the
  128-byte matrix checks), so the `memcmp` function the profiler names holds string and name compares. On the shooter
  it was uniform names in `putNodes`, not buffers. Attribute its samples to callers before you guess the data.
- **Per-step physics cost moves with host load; read substeps first.** The same shooter step cost 108-184 µs on the
  quiet laptop and 330-910 µs on the desktop at load 17-57, and the fixed-step catch-up ran 1.26-2.71 substeps a frame
  there against 1.00-1.05. A physics bucket that grows only on a loaded host is the host.
- **A thread-pool lever needs tests that hold without threads.** CI also runs the native-engine suite as
  single-thread Wasm under node (`emcmake ... -DTN_ENGINE_CORE_ONLY=ON`, target `tn-native-engine-core-tests`). There
  `JobPool(3)` has 0 workers, no walk shares out, and `std::thread` aborts. Gate the pool's checks on the build
  (`__EMSCRIPTEN_PTHREADS__`) and run that build before you push.

- **On Xvfb, the drawn fps of a web WebGPU game is the virtual display, not the engine.** The RTS kit looped at
  75 fps and drew 10-12 on Xvfb, and the same build drew 70-93 on the real display `:0` (2026-10-28). Take
  drawn fps and presentation from a real display only. On `:0` the drawn fps also follows other GPU users: with
  another job at 100 % GPU it swung from 25 to 95 between consecutive runs of one arm, so read
  `nvidia-smi` before you compare drawn fps across arms, and compare main-thread time instead.
- **Find React dev cost in the trace by component, then count why it renders.** A HUD that reads the whole
  published state re-renders at the publish rate, not the rate of what it shows. `useUiState(selector)` compares
  the result by identity, so a selector that builds a new object or array renders as often as no selector.

## 2026-12-22 Strata forest GPU frame (PRD-1027, Iris Xe, Debian)

### 2026-12-22 — The ground shader reads only the side of a blend that shows — KEEP

`mix(near, far, weight)` pays for both sides at every pixel, even where the weight is 0 or 1. The forest ground did that for four texture layers and for the far mountain rock. `branchedMix` (`@threenative/core/world`) puts each side in an `If` on its own weight. Best of two runs per arm at 1280×720: player 74.0 → 57.7 ms, meadow-close 107.4 → 98.6, overview 118.8 → 91.2, river 88.1 → 75.5, vista 137.0 → 111.0. Visual judge: NEUTRAL in all five views. A TSL `If` must sit inside `Fn`.

### 2026-12-22 — Hiding the far trees makes the frame slower — REJECT (far impostors, cell proxies)

With both far groups hidden, `overview` went from 130 to 186 ms and `vista` from 144 to 173 ms. The trees cover ground that costs more to shade than they do. Hide a group and measure before you plan to make it cheaper.

### 2026-12-22 — Wall projections and the mountain blend also read only what shows — KEEP

`triplanarMix` skips a projection whose weight is 0: player -4%, other views unchanged. The same `branchedMix` on the forest, rock, scree and snow of the far mountain: `overview` -3% in one pair, other views inside the noise.

### 2026-12-22 — Small plants draw 65-95% fewer triangles from a baked ladder — KEEP

In `vista` about 2,000 flowers drew 2,500 triangles each at any distance. The cook locked leaf outlines, so its ladder stopped near half. `generateFoliageChain` (`packages/assets`) lets outlines collapse within 6% error and rejects a level that lost 20% of its leaf area. With the two rows above, one RTX 2080 run against one at 1280×720: player 9.9 → 8.5 ms, meadow-close 15.4 → 11.5, overview 14.2 → 12.6, river 11.9 → 9.9, vista 18.0 → 15.0. The PC was busy.

### 2026-12-22 — Fewer, larger leaf cards on small plants — REJECT

Dropping cards and growing the rest saved the same triangles, but near the eye the petals read as oversized. Visual judge: REGRESSION. Keep that reducer for tree crowns and grass.

### 2026-12-22 — A tree's bark steps down with its leaves — KEEP

Trunks past 105 m drew 957-1,199 triangles, 2.7 of 8.4 M in `vista`, because twigs are open tubes and the border lock kept them. Opaque parts beside cutout leaves now use the foliage ladder at 1% error. No separate price: it is part of the PRD-1027 total.

### 2026-12-22 — A uniform leaf transmission flattens a crown — REJECT

`twoSidedFoliage` with one `subsurfaceColor` drew the crowns as a brown sheet. The black cut-out look came from `envMapIntensity` 0.35 on the crowns; 1.2 gives them depth at no measured cost.

### 2026-12-22 — Method: a shared laptop GPU gives false wins — METHOD

Another lane on the same GPU raised one arm from 58 to 158 ms, which read as a 54% win. The clean repeat gave 4%. Compare arms only when both repeats of each arm agree, and use the minimum. `rps_act_freq_mhz` under `/sys/class/drm` shows clock changes, not sharing. Do not pass `disable_timestamp_query_conversion` to Dawn on Intel: it returns raw ticks, 52.08 times too small.

## 2026-11-11 Physics interpolation in the engine (PRD-877, PRD-875, PRD-876)

- **Keep — blend and restore poses in one engine call (PRD-877).** `PhysicsInterpolation` on the owned engine makes one
  Wasm call per phase instead of a JS write per body. Stress lab, RTX 2080: interpolation 1.05 → 0.10 ms a frame;
  JS shared-transform writes 8,379 → 1,458 a frame; the branch's fair window (#374/#375) read frame p50 9.32 → 8.15 ms.
  Trap found on the way: a settled body was written every frame (blend onto the same pose), which dirtied its
  transform and made the walk recompose an unchanged matrix. Skip the write when the blended pose equals the pose.
- **Inconclusive by sizing gate — pool the animation tick across cores (PRD-875).** The tick is 0.27 ms mean
  (p95 0.44-0.50) on the stress lab; a pool can save about 0.20 ms, under 3% of the frame. Parked WIP: 9d288233b.
- **Inconclusive by sizing gate — prepare pipelines inside a per-frame budget (PRD-876).** On the real GPU the Strata
  forest makes every sync create and program build in the load window; startup warm-up holds 319/319 pipelines
  before reveal. Measure the owned engine on the real adapter (`TN_ENGINE=threenative`, `TN_PLAYTEST_HOST_DISPLAY=1`):
  Xvfb gives SwiftShader, which loses the device and reads every renderer counter as 0.

## 2026-11-10 Stress lab audit (method, the `play` preset, auto batch)

An audit of the stress loop for benchmark tuning. Rows #313-#322 in `docs/stress-loop/ledger.json`.

Method traps found, each one fixed in the tool unless it says open:

- **One GPU per comparison.** The scoreboard put laptop Iris Xe rows of one engine beside desktop RTX 2080 rows of
  Unreal. It now compares engines on the adapter of the latest row only (`86927f76c`).
- **A keep needs a real game.** `record` defaulted to `keep`. It now defaults to `measure`, and a keep needs
  `--holdout "<game>: <metric> <before> -> <after>"`. "No effect" is a valid holdout result when the game does not
  use the path (`3dc61adc8`).
- **The lab scene was benchmark-shaped.** `real` has flat colours, one clip, a fixed orbit and no object that is
  added or removed. `?stress&play` adds textures, a walk with camera cuts, clip changes and ten spawns a second, in
  both labs. The first engine bug below shows only there.
- **fps counted frames the engine did not draw.** The Wasm engine declines a loop frame while the GPU queue is
  full. On Iris Xe the `play` lab read 41.5 fps while it drew 3.6 frames a second (92% declined, 260 ms of GPU per
  drawn frame). `fps` now counts drawn frames and every row carries `renderSkipPct` (`c3f8083a5`).
- **The tail was hidden.** A median of window p95 values hides one bad window. Rows carry frame p99 and the worst
  window p95.
- **A build hash of the Wasm alone cannot tell two arms apart** when the change is in core or the facade (rows
  #319-#322 share one hash). The hash now covers the Wasm and every script the page loads.
- **The bridge census does not bill the auto batch scan** (`unbilled()`), by design. A 4 ms per frame cost had no
  meter. Read `__tnEngineCounters().childrenReads` per frame when the census and the frame time disagree.
- **Lab on the published kit, production bundle.** The lab was pinned to 0.3.12 on the dev server. It now installs
  the develop tarballs and serves `dist`.
- **Desktop host.** A headed GPU browser launch with the RTX 2080 near full memory came just before a hard restart
  of the desktop (cause not proven). Read `nvidia-smi` memory first, and send the run to the laptop when the other
  browsers hold the GPU: the idle guard refuses the run after 10 minutes anyway.
- Open: the goals are proxies (main draws, JS render p50) and fps counts twice in the score. Unreal has no `play`
  arm. The vanilla arm has no physics engine and one sun map.

### 2026-11-10 — A lamp shades only the fragments its range reaches — KEEP

- Where: `packages/runtime-native/src/engine/shader/standard.cpp` (`ranged`, `held`, `shade` in
  `buildStandardProgram` and `buildLit`); `078aae53b`, `fa8f612a1`. UE 5.8.3:
  `Engine/Shaders/Private/DeferredLightingCommon.ush:334-344` (`BRANCH if( LightMask > 0 )`).
- Cause: every lit fragment evaluated the GGX lobe of all 16 torches of the lab, whatever the distance. Past its
  cutoff a lamp's attenuation is exactly 0, so the work changed no pixel.
- Attribution (laptop Iris Xe, `seg-probe`, one run per variant): scene pass 203 ms of a 235 ms GPU frame;
  `&noLights` 7.8 ms; `&noTrees` 192 ms; `&noFires` and `&noRocks` no change; 640x360 82 ms. Shadows were 11 ms.
- Result (laptop paired probe, two runs per arm, uncapped): scene pass 206-224 to 8.6 ms; `real` 3.6 to 25.3 fps,
  adaptive `low` 6.3 to 34.8 fps, `play` 3.35 to 19.9 fps. Desktop RTX 2080 (#334-#335): 95.0 to 96.7 fps, GPU p95
  5.99 to 5.05 ms; that frame is CPU-bound.
- Visual judge (fresh Opus, three poses, two runs per arm): NEUTRAL. The torch glow on a house wall reads
  RGB 214.4/168.7/131.8 in both arms.
- Rules: a value that every light reads (normal map, colour texel, derivatives) goes in a `var` before the first
  branch, because WGSL refuses a texture sample or a derivative in non-uniform control flow. A lamp that reads a
  shadow map keeps the straight path for the same reason.
- Ceiling: 16 lamps now cost 0.6 ms of the Iris Xe scene pass. A light grid pays only past about 64 lamps.
- Holdout (laptop, `docs/stress-loop/ledger.json` #341-#344): the `tower-defense` kit holds, 109.3 to 114.2 fps.

### 2026-11-10 — Method: the owned engine's GPU frame by pass, and staging an engine into a built game

- The owned engine times its passes (`frame_gpu_timer.h`: sun shadow, scene, other, output, gather, lamp shadow),
  but core's `gpuMain`, `gpuShadow` and `gpuOther` stayed empty because the pass recorder cannot reach it. A probe
  read them through `globalThis.__tnGpuSegments`; since `4bd398993` they ride on `TN_FRAME_BUDGET`.
- Pinned `high` is not what an integrated GPU player gets. Measure `?stress&adaptive`: on the Iris Xe the policy
  lands on `low`, and the lane is named `real-adaptive-<tier>`.
- A candidate build of a game can reuse a built `dist`: replace the two engine `.wasm` files and patch the
  `ASM_CONSTS` address of `TN_GPU_PASSES` in the glue chunks, which moves with each Wasm link (the untracked
  `artifacts/stress-lab-audit/tools/stage-engine.sh` of the audit worktree does both). Without the patch the page throws
  `ASM_CONSTS[code] is not a function`.
- The scoreboard reads only arms named `head`, `develop` or `stack`. A fair window with other arm names records
  rows that never reach it.
- The desktop needs a connected monitor for a headed browser: with none, Brave never writes its DevTools port.
- The `tn-local` CI pool on the desktop can raise the load to 27 in the middle of a window. The window voids those
  runs; read the VOID lines before you trust a row count.

### 2026-11-10 — Laptop `low` tier: no shadow pass, no SSR, and a tier that does not flap — KEEP

- Where: starter `src/render/postprocessing.ts` and `quality.ts` (`tierShadows`, `6dd609eca`, `99c719d30`);
  starter `adaptiveQuality.ts` (`97c33a831`, `b3c90884b`); core `look/quality.ts` low preset `ssrEnabled: false`
  (`cac3780a4`). UE 5.8.3: `Engine/Config/BaseScalability.ini:514-515` (`[ReflectionQuality@0] r.SSR.Quality=0`).
- Cause 1: the tier table said `low` casts no shadow, but nothing applied it; the shadow pass was 11.3 ms of the Iris Xe
  frame. Cause 2: the low preset left `ssrEnabled` unset and the default (look layer 8 and up) turned SSR on. SSR's
  normal, metalness and roughness reads made the owned engine redraw the scene into a full-resolution `aux` G-buffer
  pass: 6.7 of 26.7 ms hot. Cause 3: with shadows off, `low` measured 12-13 ms, inside the 20% headroom line, so the
  policy raised to `medium` (27 ms), fell back two windows later and retried each cooldown: shadows blinked.
- Attribution: `pass-probe.mjs` (sets `globalThis.TN_GPU_PASSES = true`, sums the per-pass timer lines per frame).
  The `aux` pass appeared at pinned `low` too, so it was the low graph, not a stale medium graph; a one-time engine
  print of `PostEffects::reads` named the RTT pass that read `normal`, and `TN_RENDER_CHAIN` listed `ssr`.
- Result (laptop windows, uncapped, ABBA): 7.1 fps before PRD-871 (#338) → 36.0 (lamp range, #342) → 63.2 mean
  (no shadow pass, #346) → head runs 84.6 and 67.5 fps (no SSR, #350; base 78.2 and 47.0). GPU p95 12.3 → 9.0 ms.
- Visual judges (fresh Opus, two runs per arm): shadows off NEUTRAL (only cast shadows go, 2% auto-exposure
  re-meter); SSR off NEUTRAL on still, town and closeup (0.02-level difference, sea keeps its sky reflection).
- Rule: a raise that the next change undid keeps its cost ratio, and the tier retries only when the predicted cost
  fits (`reason=predicted`). A doubling backoff alone still blinked the shadows every few cooldowns.
- Holdout (laptop, #351-#352): the `tower-defense` kit holds, 108.6 to 111.4 fps; it settles at `medium`, which the
  change does not touch.
- Next lever on that frame (cool, 8.1 ms): the scene pass is 5.3 ms, about half of it the 120 walkers (1.65 M
  triangles, 13.7 k each, no LOD: `updateModelLods` skips skinned meshes).

### 2026-11-10 — `play`: the shadow LOD sync walked the whole scene each frame for no chain — KEEP

- Where: `packages/three-native/src/shadow-node.ts` `syncVirtualShadowLods` (`e4fe59cb8`).
- Cause: the walk is skipped only while the light root's hierarchy revision holds. `play` adds and removes objects
  every frame, so each frame walked about 10k objects through engine proxies (`child.geometry` is a bridge get, and
  each argument goes through the recursive converter `J`). The lab registers no LOD chain, so every walk found nothing.
- Attribution: the stage split covers the frame (`stageSum` p50 = frame p50). A CPU profile of `?stress&play`
  (`prof-probe.mjs`, 200 µs sampling, 10 s) put 15% of main-thread time under `Pn → traverse → value → J`. Profile
  self time with Wasm names is not readable; inclusive time by JS caller chain found it in one pass.
- Result (same build, the old walk forced by setting `discreteLodChainsVersion` to 0 in an init script, 3 pairs,
  load 7-20): 42.5/35.2/45.6 → 57.8/59.5/54.2 fps, frame p50 27.1/30.9/15.7 → 16.0/17.3/12.6 ms. `update` fell as well
  (less garbage from the converter). No pixel can change: with no chain registered, the walk dispatched nothing.
- Fair window (desktop, `play-lod-walk-c`, rows #364-#365, uncapped ABBA, two runs per arm, load peak 7.0):
  66.0 → 79.7 fps (base 63.9/68.0, head 78.1/81.3), frame p50 11.71 → 11.04 ms, frame p95 26.46 → 18.35 ms. The
  window before it (`play-lod-walk-b`) recorded the base pair and voided half its runs: the `tn-local` pool took the
  host to load 45 mid-window, which is the difference between 60.4 and 78-81 fps on the same head build.
- Holdout (desktop, `td-lod-holdout`, rows #366-#367): the tower-defense kit 286.9 → 306.5 fps, frame p95 3.26 →
  2.38 ms, no effect — as expected, the kit registers no chain either. Staged without a rebuild: the change is one
  guard in a facade chunk, so the head arm is the same built `dist` with that guard patched into the shipped chunk. The
  pair then differs by 25 bytes and no interface moves, which a cross-build chunk swap would not give (the facade
  reads the Wasm's `ASM_CONSTS` indices, and those move with each link).
- Rule: a per-frame scan that a registry gates must also gate on "nothing registered yet". A forced-old-path init
  script gives an exact same-build control when the switch is a global.
- Open: a game that does register chains and churns its hierarchy still walks every frame. Fix it with an
  added/removed subtree walk when such a game shows it.

### 2026-11-10 — The shadow plan's per-caster rebuild and the rig box: 0.13 ms, not 0.6 — and how three runs measured one binary

- Where: `renderer_frame.cpp` (the plan loop), `shadows/virtual/atlas.{h,cpp}` (`CasterSignature`, presence stamp),
  new `shadows/virtual/caster_plan.h` (`da185d67e`); `animation/skinning/skeleton.{h,cpp}` `poseFold`,
  `boneReachBounds` box cache (`f95ea2eb6`).
- What the code did: every frame rebuilt, per caster, its bounds, a `std::to_string` signature, the parent-chain
  tracked/pinned walk and a `CasterState`; and per rig mesh, 65 bone transforms. The plan now compares a caster's
  inputs (world, store, versions, layers, cast bit, cache pointer, one fold of the atlas control sets) and keeps the
  record when they hold; a rig's box is keyed on the fold of the bone locals, `inv(mesh world) * root world` (to
  1e-12) and the mesh scale, so a rigid move keeps it.
- **The trap that cost three runs: the lab is cross-origin isolated, so it loads `tn-native-engine-web-threads.wasm`.**
  `stage-engine.sh` swaps both wasm files, but rebuilding only the non-threads module (`build/wasm`) stages the new
  glue beside an *unchanged* threads engine. Two "identical" windows and several probes compared one binary with
  itself (its `tn-native-engine-web-threads-*.wasm` hash never moved). Rebuild `build/wasm-threads --target
  tn-native-engine-web` too, then check the staged threads hash.
- Result (alternating probes, desktop `?stress`, uncapped, same host minutes, base `c5619ec` vs head `06418f6`):
  `planVirtualPages` 1.09/1.15 → 1.02/0.96 ms; with `&noCrowd` 0.59 → 0.44; cpu p50 9.03 → 8.93 (inside the run-to-run
  spread of 0.5). Fair window `plan-floor-b` (#370-#371, ABBA, load 2.2-3.6): base 105.1 fps / p50 8.98, head 107.3 /
  9.01.
- What that means: the plan's own per-caster work was never 0.6 ms of the frame. The stage is 1.0 ms with the crowd,
  0.44 without it, and 0.44 again with the crowd's boxes free — so a plan change cannot reach the 0.5 ms the
  acceptance criterion asked for while 240 rig meshes are posed every frame.
- The frame on a quiet host: `wasmPlan` 2.0-2.2 (of it `planVirtualPages` 1.0, `planShadowLists` 0.3, the rest the
  frame's own planning), `wasmScene` 1.9-2.1, `jsBefore` 1.29, `update` 1.0, `engineJs` 0.85, `wasmTargets` 0.73. The
  crowd is 5.2 ms of it, and only 0.5 of that is shadow planning.
- Rule: a sub-timer attribution is a hypothesis until a same-binary A/B agrees with it. And a staged engine proves
  nothing until the hash you served is the hash you built.

### 2026-11-10 — Uploads on a still frame: the counter was wrong, then one 4-byte write — KEEP

- Where: `renderer_frame.cpp` (counter at each arena write, `a3ee875b2`), `renderer_output.cpp` (output block written
  only when it differs, `bd1cd887d`).
- `uniformUploadBytes` added the arena size each frame: 39 KB a frame on a static stress frame beside a 516-byte real
  upload. The FM2 diff already sent only changed blocks. A counter that names a cost must count what crossed.
- After: a still frame uploads 0 bytes (`frame_slab_is_per_program`). On `?stress&still` the 74 KB a frame is the
  walking crowd's bone palettes and 6.7 KB of changed uniform blocks.

### 2026-11-10 — Desktop shadow planning: rigid vertex boxes and rig bone stretch — KEEP (partial)

- Where: `renderer.cpp` `virtualShadowBounds` (a moving rigid caster keeps its vertex box, keyed by store, version,
  epoch and writes; `a38190bff`); `skeleton.cpp` (`linearStretch` of a bone alone, the bind inverse folded once;
  `7482c204c`).
- Result (temporary sub-timers): bounds rebuild 1.38 → 1.06 ms a frame. `planVirtualPages` still reads 1.25-1.6 ms;
  the 0.5 ms target is not met. The desktop window `shadow-plan` (#347-#348) is inconclusive (one valid base run).
- `?stress` frame 10-12 ms against 5.6 ms with `&noCrowd`: the 120 rigs are the desktop lever too (bones move in
  world space each frame, so every rig re-plans).
- Sub-timers (1174 items, 1145 casters): bounds 0.95 ms (242 rig meshes about 0.64, 902 rigid cached casters about
  0.28), caster states 0.08, `updateCasters` 0.18, atlas 0.15. The bone joins are only about 0.2 ms. Each mannequin
  binds 2 meshes to 1 skeleton: `3883e79f0` reads the poses once per plan (bounds median 1.21 → 1.08 ms, load 17-23).
  Floor with zero rig cost: about 0.7 ms, because every caster is re-verified each frame; 0.5 ms needs a dirty list.
- Trap: a probe timer that adds a new JS import (`emscripten_get_now`) breaks a staged build, because the staged glue
  is the old one (`writeTexture ... GPUTexelCopyTextureInfo`). Use `std::chrono::steady_clock`, which the engine
  already imports.

### 2026-11-10 — Method traps: laptop probes, prebuilt CLI facade, native engine-only tests

- `offload.sh stop` leaves a probe's detached Chromium running. One rendered the lab for 30 min, held the package at
  97-100 C and voided the next window (`p2c`, not recorded). Probes now kill their browser group on SIGTERM.
- `threenative build` bundles the facade from `create-threenative/dist/web-engine-runtime.js`: a facade change needs
  a rebuilt and repacked create-threenative, or the lab ships the old facade (no `gpuMain` in `TN_FRAME_BUDGET`).
- Native C++ cases outside the Wasm build (render database, player) build in a Dawn engine-only tree:
  `cmake -S . -B build/engine-only -G Ninja -DCMAKE_BUILD_TYPE=Release -DTN_ENGINE_ONLY=ON -DTN_ENGINE_PLAYER=ON
  -DMYSTRAL_USE_V8=ON -DMYSTRAL_USE_QUICKJS=OFF`, with `third_party/{dawn,sdl3,v8}` linked from the main checkout.
  The test binaries take one case name each; ctest names them `native_engine_*`.

### 2026-11-10 — Auto batch scans what arrived, not the scene, after each add or remove — KEEP

- Where: `packages/core/src/auto-batch.ts` (`#pending`, `#hangs`, `#visit`, `#finish`); `744a9321c`.
- Cause: every `childadded` or `childremoved` at the top two scene levels re-walked the whole scene twice (quiet,
  then watching). The facade drops every `children` cache on any hierarchy move, so each walk crossed the bridge
  once per node. Ten spawns a second kept the scan running in every frame.
- Probe (desktop, one run each, diagnosis): crossings 2,085 to 389 per frame, `children` reads 3,030 to 12.
- Laptop paired window, Iris Xe, uncapped, 2 ABBA pairs (#317, #318): CPU frame p50 11.14 to 7.71 ms, p95 55.24 to
  36.34 ms, p99 78.21 to 62.22 ms. Drawn fps is flat at 3.5: that host is GPU-bound.
- Desktop RTX 2080, uncapped, single runs because the GPU guard refused the rest (#319-#322): `play` 39.71 to 49.36
  fps, CPU frame p50 25.52 to 17.01 ms; `real` 86.81 to 92.68 fps (second pair 89.13 to 93.98).
- Holdout: no effect on the tower defense kit (its performance scenario) or on Midway with auto batch on. Neither
  adds objects at the top two levels during play (`hierarchyMoves` 0.01 per frame). The merged meshes and draws
  are equal in both arms on the lab, the kit and Midway.
- Visual judge (fresh, read-only, Midway cockpit, 2 runs per arm): NEUTRAL on all 4 pairs. The control stick and
  every gauge needle are present (the parts that `4a8abe0a3` fixed).
- Tests: `auto-batch.spec.ts` "scans what arrived, not the scene" (the settled town's `children` are not read
  again, 78 reads before), a mover merges after it rests, lone meshes wait for a partner, a hidden subtree merges
  after it is shown.
- Ceiling: a mesh with no partner is walked by every scan, and `heldObjects()` and `mergeByMaterial` are still
  O(scene) per merge. Index by material when a scene holds thousands of lone meshes.

## 2026-10-29 Stress lab (web Wasm engine, Chrome DevTools MCP, RTX 2080)

The sandbox scene `sandbox/stress-lab` (`?stress`, real preset) holds houses, a forest, a skinned crowd, physics
bodies, fires and a virtual shadow map at the same time. Every row is in `docs/stress-loop/ledger.json` and on the
`pnpm dashboard` Stress lab tab. FPS went 1.36 -> 8.27 (six-window medians); the goal is 120.

### 2026-10-29 — Virtual-shadow casters batch in the main pass — KEEP
- Where: `packages/runtime-native/src/engine/renderer/render_database.cpp`; `b4131e881`.
- Result: main draws 2795 -> 1836 at the same FPS (1.36 -> 1.3); visual judge NEUTRAL. A caster's shadow copy stays an
  individual draw, so the per-page shadow cull still sees it.
- Insight: the draw count varied 1803-3168 between windows. A single-window draw claim is invalid; use medians.

### 2026-10-29 — Rig shadow bounds come from bones, not CPU-skinned vertices — KEEP
- Where: `SkinnedMesh::boneReachBounds` (`animation/skinning/skeleton.cpp`), used by the VSM bounds loop in
  `renderer.cpp`; `b95f4c8ef`.
- Result: 1.3 -> 4.8 FPS, GPU p95 125 ms, frame p95 223 ms. The crowd under VSM cost about 760 ms a frame because the
  bounds loop skinned every vertex on the CPU. Now each bone has a reach radius measured once per geometry revision;
  a call costs O(bones). Visual judge NEUTRAL on a close-up of a sunlit walker.
- Insight: UE 5.8.3 fits skinned bounds to bones. A bounds pass that skins vertices costs as much as skinning itself.

### 2026-10-29 — A VSM pan keeps the shadow pages the window still covers — KEEP
- Where: `shadows/virtual/atlas.cpp`, `pages.cpp`; `8401791aa`.
- Result: 4.8 -> 8.27 FPS, frame p95 223 -> 159 ms, GPU p95 125 -> 72 ms, presented p95 533 -> 283 ms. The clipmap
  re-centred at texel precision, so a camera orbit redrew every page of every level each frame. A pan now moves the
  window by whole pages from its last origin (the first placement and a cut keep the exact texel origin, so the GPU
  reference renders still match). Visual judge NEUTRAL; the orbit was frozen at 12 s after a real pan path.
- Insight: a world-grid snap broke the vsm-cut reference render (1.6% pixels). Snap relative to the previous origin
  and only on a pan.

### 2026-10-29 — Method: name web Wasm hot functions with `--profiling-funcs` — KEEP (method)
- A trace of the release Wasm shows `wasm-function[N]`. A symbol map from a relink does not match it, because
  indices move. Relink with `-DCMAKE_EXE_LINKER_FLAGS=--profiling-funcs` and install it; Chrome then names every
  function. Clear the flag and relink afterwards (a clean relink is byte-identical to the release build).
- Trap: any relink that changes the glue (`.mjs`) fails in the sandbox (`ASM_CONSTS[code] is not a function`,
  `reading 'resolveQuerySet'`) until the Vite dev server restarts. Deleting `node_modules/.vite` is not enough: the
  running server keeps the old prebundled glue in memory.
- Trap: removing one system (crowd, bodies or fires) cut `mainPass` from 112 ms to 21-38 ms each, so the costs do not
  add. Bisect with all arms, then profile; do not sum single-system deltas.

### 2026-10-29 — Method: the renderer's CPU stages are engine counters — KEEP (telemetry)
- Where: `Renderer::CpuStage` (`renderer.h`), `tnw_web_frame` 66-70, three-native `CPU_STAGE_FIELDS`; `5c6a695aa`.
- Use: set `window.__THREENATIVE_ENGINE_COST__ = true` (or debug); `TN_FRAME_BUDGET.counters.engine` then carries
  `cpuVirtualPagesMs`, `cpuPlanMs`, `cpuShadowBuildMs`, `cpuPrepareMs`, `cpuEncodeMs` per frame (p50/p95).
- First reading, stress lab: virtual pages 11.3/64.4 ms, shadow build 1.9/89.1 ms, prepare 17/113 ms. The VSM
  stages spike on page-redraw frames, so read p95, not p50.
- Insight: `renderPrepared` runs about 25 times a frame here; per-call checkpoints with a per-call threshold hid a
  70 ms total. Keep running totals and difference them per frame.

### 2026-10-29 — A quaternion write syncs its object's rotation in JS — KEEP
- Where: three-native `eulerFromQuaternion` (`browser-backend.ts`), `d679189ff`.
- Cause: three's `Quaternion._onChangeCallback` called `Euler.setFromQuaternion` in the engine, one crossing per body
  per frame; physics interpolation writes every body's quaternion (census: 1,732 a frame).
- Fix: the bridge runs Euler.cpp's formulas and writes the lanes. The engine's `ieee754.h` is V8's fdlibm, so
  `Math.asin`/`Math.atan2` give the same bits; the spec checks all six orders and gimbal lock against three.
- Result: census 1,732 -> 0 a frame. Frame time not resolved: host load about 22 while a Codex lane linked.

### 2026-10-29 — Animation reads are engine fields — KEEP
- Where: `registerAnimationAction`/`registerAnimationMixer` `b.fields` (`bindings_scene.cpp`), `09598f35a`.
- Cause: `AnimationPlayer.update` reads `action.timeScale`, `action.paused` and `mixer.timeScale` every frame; each
  was a crossing (445 + 330 + 360 a frame).
- Fix: declare them as fields; the generic `fastGetter` reads Wasm memory. Count offsets from the first member of a
  pointer-free block (`&time`): the registry is dumped by a 64-bit build and read by wasm32. A `static_assert`
  pins the block.
- Result: census 3,696 -> 1,400 crossings a frame (plainShadow). Next on the list: `Mesh.updateMatrix` 300,
  `SkinnedMesh.__tnVisibleInWorld` 240, `setEffectiveTimeScale` 174, `Group.getWorldPosition` 120.

### 2026-10-29 — Worker threads forced on, web and native — KEEP (contract); no frame win yet
- Where: `web-engine.ts` (`4de07760e`), `job_pool.cpp` (`9634ebf03`). Owner order: "just force all to use worker
  threads".
- Web pages load only `tn-native-engine-web-threads`; no isolation or no worker throws `TN_WEB_THREADS_OFF`, a missing
  module `TN_WASM_THREADS_MISSING`. Native: `TN_JOB_WORKERS=0` throws `TN_JOB_WORKERS_OFF`; the default is 1-3 workers.
- Insight: the pool runs one job only, the world-matrix walk (`object3d.cpp`). Threads on does not move the frame
  until the hot CPU loops (VSM pages, shadow build, per-pass culling) run on `JobPool::shared().forEach`. Lift the
  3-worker cap only after that work exists and an A/B shows it pays.

## 2026-10-28 RTS kit probe (Chrome DevTools trace, web Wasm engine, real display)

### 2026-10-28 — RTS HUD panels re-render only when a shown value changes — KEEP
- Where: `templates/rts/src/ui/Hud.tsx` (`useUiStateShown`), `Commands.tsx`, `Minimap.tsx` (game layer).
- Ceiling: in an 8.4 s CDP trace while panning, the `ui/react` bucket was 643 ms, 10.1 % of the active main
  thread (`Hud` 203 ms, `Commands` 115 ms inclusive). The game publishes every frame (camera and minimap
  fields), and each panel read the whole snapshot.
- Result: same route, same build: `ui/react` 643 → 68 ms (1.4 %), `Hud` 203 → 8 ms, `Commands` 115 → 4 ms.
  The untraced CDP `TaskDuration` A/B (10 pairs, 3 runs) was lower for NEW in 7 pairs, with mean deltas of
  −34 to −115 ms/s. The host was at load 14-21 with another job at 100 % GPU, so that timing is INCONCLUSIVE.
  The trace attribution is the evidence. RTS template playtests: 8 of 9 scenarios pass, and the kit contract
  passes. `battlefield-performance` failed on GPU p95 (about 31 ms against 16.7 ms, CPU 7-15 ms) in 2 of 2
  runs with the change. A paired A/B of that scenario failed 1 of 2 runs per arm, OLD included (GPU p95
  30.1 ms), while other jobs held the shared GPU at 25-95 %. So the red is GPU contention, not the HUD.
- Cause: a panel subscribed with no selector, so each publish re-rendered all three panels.
- Fix: each panel lists the values it draws, rounded the way it draws them. The hook keeps the previous
  snapshot while that list is unchanged. A field the panel reads but does not list goes stale on screen, so the
  list must name every field the panel reads.

### 2026-10-28 — Native engine draws `material.depthTest = false` over nearer surfaces — KEEP (correctness)
- Where: `runtime-native/src/engine/renderer/` (`renderer.h`, `render_database.cpp`, `renderer.cpp`).
- Symptom: the RTS health bars were cut by buildings and shimmered at their edges. `engine: "threejs"` drew
  them on top, so the engine was the layer.
- Cause: the engine ignored `depthTest`. A bar quad depth-tested against the model under it.
- Result: red-green `depth_test_off_draws_over_nearer`, all 95 `render_database_test` cases pass. In a
  30-frame still stack of the bar box, the max per-pixel std went 19.7 → 4.4. The visual judge (Opus) returned
  IMPROVEMENT on 5 of 5 criteria. `depthTest` is part of the draw key, and order-independent batching now
  requires it.

### 2026-10-28 — `updateRanges` proxy read per geometry upload — REJECT (below the bar)
- Where: `three-native/src/update-ranges.ts`, reached from the RTS `army.sync` uploads.
- Ceiling: about 7 crossings and a JSON parse per upload. After the trace inflation is removed, this is about
  0.03-0.07 ms per frame, under the 0.3 ms bar.
- Revisit when: a game uploads hundreds of ranged attributes per frame.

### 2026-10-28 — Post stages re-run the scene materials' render callbacks — OPEN (sized, not cut)
- Where: `three-native/src/tsl-uniforms.ts` `liveUniforms.sync`, which runs once per `renderer.render()`.
- Ceiling: bloom, auto exposure and local exposure each call `render()` per stage in `updateBefore`. That is
  about 2 ms of the 3.1 ms traced `renderFrame`. `sync` is 419 ms over 997 traced frames, about 0.42 ms per
  frame traced. It runs `onRenderUpdate` callbacks (`backlightMaterial.ts`, `heightFog.ts`, `uniformLanes`)
  for quad passes that do not draw those materials.
- Next: the once-per-frame object re-lane patch (entry below, "HANDED OVER") cuts part of it. Running
  `render` callbacks only for the materials a pass draws needs a per-material owner list. Both need a visual
  judge.

## 2026-10-27 shooter campaign (PR #574, worker mode, web Wasm engine)

Baseline from the owner's trace: worker rAF interval p50 22.3 / p95 33.6 ms, 81% of frames over 17.5 ms, GPU 3-4 ms.
All levers are engine-layer, each with a spec that fails before the fix. Paired A/B from one code state.

| Lever | Commit | Result | Verdict |
| --- | --- | --- | --- |
| AutoBatch counts graph events, not `scene.children` per frame (was 41% of the worker) | `90856171d` | interval p50 22.2 → 16.67 ms, p95 29.9 → 16.9 ms | KEEP |
| Batch `decide` skips hidden subtrees (8,300 hidden sources) | `73ffa779a` | 25 ms spike every 60 frames removed, p99 37 → 20-24 ms | KEEP |
| 5 s projection line stops walking the scene | `9e38c0edf` | that frame 13-16 → under 3 ms | KEEP |
| Native matrix walk: a hidden node defers its own compose | `60846cdbb` | scene update mean 2.40 → 0.43 ms | KEEP |
| Kit backlight reads its controls once per render (12 kits) | `b430a9756` | 0.93 → 0.48 ms; the bridge cache now covers this class | KEEP |
| Camera cull keeps its rig map while the hierarchy holds still | `4fb0c6f26` | cull 2.47-2.69 → 1.85-1.92 ms (laptop, uncapped) | KEEP |
| Bridge cache: `children`/`parent` and JS-only properties read from JS; meter; lint | `b088dc46f` | crossings 3,190 → 1,810, p50 9.95 → 8.9 ms, p95 19.55 → 13.45 ms | KEEP |
| Rapier: a fixed or sleeping body's pose is read once, not every step; forces cleared only on dynamic bodies (same change as bughunt 05, `f683c14ca`) | `8501273d2` | Rapier calls 2,260 → 240 a step (the 144 walls were 95%); `readVisibleTransforms` 93 → 8 µs (node); worker physics update 455/459/448 → 366/389/362 µs a step (laptop Iris Xe, uncapped, load 2, 3 pairs); frame p50 and drawn fps inside noise (GPU-bound at 30-35 fps) | KEEP |
| Web renderer converts a number clear colour once, not per pass | `d02647f41` | laptop, 3 pairs: mean 4.96/4.11/4.02 → 4.46/4.05/3.89 ms | KEEP |
| Camera cull tests its frustum and forward ray in plain numbers (no engine Ray/Frustum/Sphere calls) | `66e637840` | laptop, 3 pairs: cull 0.78/0.76/0.76 → 0.66/0.64/0.64 ms | KEEP |
| Camera cull caches each rig part's visible chain | not kept | laptop, 2 valid pairs: cull 0.81/0.79 unchanged; the profile's 0.68 ms `visibleInWorld` was misattribution | REJECT (tie) |
| AutoBatch guard compares in C++, a whole lap a frame | not kept | guard still fills its 0.5 ms budget (0.58-0.65 ms, C++ costs ~70 ns a source in cache misses); staleness 40 → 1-3 frames, mean tie | REJECT (tie) |
| AutoBatch guard compares in C++, one lap per settle window (3 frames) | this row's commit | laptop: guard 0.60-0.62 → 0.18-0.23 ms in 6/6 runs; mean 5 of 6 valid pairs −0.27 to −0.98 ms; staleness 18-75 → 3 frames | KEEP |
| The sun's ordinary shadow map is kept while nothing it draws changed, as lamps were (render lane); its signature hashes each word through a finalizer | this commit | laptop Iris Xe, 3 pairs, load 6.5-9.2, 97-99 °C: GPU 27.2/29.2/28.5 → 25.9/26.0/28.4 ms, drawn fps 32.8/30.2/30.6 → 34.2/32.9/30.3, main pass span 1.93/2.04/1.99 → 1.93/1.87/1.81 ms; shooter shadow draws 46 → 0 per frame, direct WebGPU state calls about 250 → 30, uploads 230 → 196 KB; visual judge NEUTRAL | KEEP |
| Bridge glue per crossing: heap views by identity, word-zeroed scratch, loan lane copy, in-place single set, address on the object | this lane | crossing mean 466 → 340 ns, 4/4 laptop pairs; about 0.04-0.13 ms a frame at 311-1,000 crossings (estimate) | KEEP |
| A node the engine raycasts nothing for (Group, Bone, light, camera) keeps three's empty `raycast` | this lane | platformer crossings 873-894 → 690-707 a frame (`intersectObject` 309 → 131); spec 7 → 0 | KEEP |
| A material uniform resolves by a name hash taken when the stage is laid out, not by a string compare per field per draw (`putNodes`) | `eb4cf11c6` | 12 fields with 2 bound: name compares 12 → 2 (spec); `putNodes` held 56-59% of the frame's `memcmp` samples, so about 0.30-0.35 ms a frame (estimate: profile share x measured `memcmp`); no A/B (laptop at 98 °C) | KEEP (count) |
| The matrix walk shares out on the job pool (`JobPool`, min(threads - 1, 3) workers) when the last walk recomposed 1,024 nodes or more | `ce6386149`, `136617cac` | Wasm microbench, 9,387 nodes all moved: 0.77 → 0.22 ms on 4 threads; 95% hidden: 0.023 ms on one thread vs 0.037 on four, so the gate counts composes, not visits; shooter A/B void (load 26-87) | KEEP (micro) |
| A texture setter moves `version` only on a real change, and the environment preparer waits on no draw for a sky that is baked or baking | `3df32abef`, `c2b1e0298` | the shooter's restart restated `mapping`/`colorSpace`, moved the sky 10 → 14, dropped the kept bake and waited its 15 s budget; debug-restart on SwiftShader 0/3 → 3/3 | KEEP |
| The camera cull answers a shared geometry from the frame's observation before it reads the buffer `version` | `68ccbf696` | `version` reads 3 → 1 per shared geometry per frame (spec); 102+12 of adventure's 127 repeat reads | KEEP (count) |
| Waste counters (6 classes) on the shooter: crossings 457/frame (0.37 ms, an estimate: count x per-call cost), transform visits 9,387/frame (0.31 ms), uniform write attempts 1,360/frame, geometry classification 0.02 ms, GPU allocations 0 | this lane | see `### 2026-10-27 — Wasted work, counted by class` below | DIAGNOSTIC |
| `kMaxFramesOnGpu` 2 → 3 | not built | absorbs ~40 ms GPU stalls at +1 frame of latency; stalls come from outside the engine | REJECT |

Rapier export names lie: wasm-bindgen folds identical getters into one export, so `rawintegrationparameters_dt`,
`rawkinematiccharactercontroller_offset` and `rawcollidershapecasthit_time_of_impact` (about 320 a step each) were
`RawVector`/`RawRotation` `x`/`y`/`z` reads from `translation()`/`rotation()`. Resolve an export to its JS caller in
`rapier_wasm3d.js` before naming a class. Left after the Rapier fix and closed below the 0.3 ms bar: character pose
replay (about 66 calls, 7 µs a step) and the shooter enemies' per-step `teleport` of a hit-proxy `CharacterBody3D`
(5 zero-motion controller moves, about 35 µs a step). Ceiling: the laptop split after the fix is character
controller 76-188 µs, `world.step` 77-99 µs and JS glue about 150 µs a step, so no physics bucket reaches 0.3 ms a
frame at one step a frame.

Renderer classes counted on the shooter (render lane, 2026-10-27; a JS probe on every WebGPU call, desktop, and a
named-Wasm worker profile at load 15-21): 36 passes per frame, 24 of them post targets that core's bloom and local
exposure nodes draw one `render()` each (0.58 ms of engine CPU, 0.45 ms of JS); the sun's 4096² map redrew 46 casters
every frame although 238 of 240 frames left it unchanged (fixed above); uniforms 33 writes, 230 KB, 0.09 ms, and every
draw's slice changes with the view matrix, so a dirty-range upload saves nothing until view-dependent values leave the
per-draw block; render bundles are replayed while the scene holds still and re-recorded while the camera moves
(about 190 draws), 0.05 ms. Not taken, under 0.3 ms: one command encoder for all target renders (about 0.07 ms).
The `putNodes` field scan was taken later as the name hash in the table above. The renderer's whole C++ share is
about 1.7 ms of a 4.9 ms worker frame; the next class is the pass count of the post chain, which the look nodes own.

Not causes, ruled out by counts: readback staging buffers (steady while skips swing), pipeline or shader creation
(zero after the first frames), heap growth (floor 76.9 MB across 13 major GCs). Wasm threads were off (no `-pthread`,
no COOP/COEP); that lane is open.

## Levers

### 2026-10-27 — Recorded passes survive a camera turn (cached draw rows, indirect counts) — KNOB OFF, owner decision
- Where: `packages/runtime-native/src/engine/renderer/renderer.cpp`, PRD-754 (PRD-573 v3.2), branch
  `lane/perf-stable-passes`, head `7f78a57f4`. Knob: `TN_STABLE_PASSES=0` (native), `?tnStablePasses=0` (web).
- Port: UE 5.8.3 cached mesh draw commands. Opaque draws keep a row each (state-first order, a persistent uniform slot
  per draw), out-of-view rows stay with 0 instances through `drawIndexedIndirect`, and the shadow, normal and velocity
  passes replay bundles keyed like the main pass.
- Ceiling: recording plus shadow encode, 0.33 ms a frame on Midway native and 0.85-1.16 ms on the shooter web turn.
- Result (3 pairs, knob off then on): Midway native 0.164/0.165/0.212 → 0.044/0.061/0.094 ms (63%), order rebuilds
  about 630 → 0; shooter web turn 0.721/0.387/0.440 → 0.243/0.163/0.228 ms (59%), order rebuilds 80-100 → 0.
  `--gpu-calls` 184 → 46 WebGPU calls a frame. Judge NEUTRAL. The PRD gate asks an 80% fall, so it is Deferred.
- 2026-10-28, head `a9caf82d3`: a draw seen for the first time records alone in a delta bundle per pass, after the
  sorted rows, and an unchanged per-draw key skips the row checks. Midway 0.137 → 0.031 ms (77%), shooter web turn
  0.317 → 0.144 ms (55%), frame p50/p95 no worse, judge NEUTRAL again. Midway's remainder is mostly cost both arms
  pay (shadow pass setup 0.017 ms, transparent re-sorts); the web remainder is a pass that still records about 119
  draws on a third of the turn frames.
- 2026-10-28, head `c58d8f16f`: that pass was the velocity pass's transparent responsive marks (a batch's material
  pointer moves every frame); they now record their own tail (web 78%, Midway 75%). A slot asked for after the frame's
  appended blocks overwrote a transparent draw's block for one frame under TRAA; fixed. Then a third judge read
  REGRESSION: the state order swaps exactly coplanar draws (the shooter's door trim), and the first two judges missed
  it. Depth-ordered rows keep the pixels but record 105 rows a camera lap against 57 direct. The knob is off by default.
- Insight: "order is free under the depth test" is false at exactly equal depth. Before porting UE's state order,
  diff BEFORE/AFTER per pixel against all BEFORE runs (pixels where every AFTER differs from every BEFORE), not by eye.
- Rejected inside the lever: keeping transparent draws as rows. Their depth order moves every turn, and the row
  bookkeeping cost what the recording saved (native shooter 0.151 against 0.153 ms). They now record their own
  bundle keyed as direct encode keys them (native shooter 0.115 against 0.142 ms).
- Insight: a retained-row cache pays only where rows hold still. Count the share of draws whose order the camera can
  move (transparent, depth-sorted) before porting a cache: for those, recording again is the cheaper path.
- Left: the shooter's render database alternates its transparent batches between batched and unbatched frames, which
  re-records the tail and adds first-seen rows (PRD-753). Frame p50/p95 needs quiet-host pairs.

### 2026-10-27 — Web engine bridge: keep what game code reads again (three-native back end) — KEEP
- Where: `packages/three-native/src/browser-backend.ts`, PRD-748; commits `b088dc46f` (round 1) and the round-3 commit beside this entry.
- Ceiling: the shooter census read 2,054 crossings per idle frame, at about 0.8 µs each; the top classes were
  JS-written or mixer-written properties read again (light intensity 454, colour 227, `matrixAutoUpdate` 205,
  `parent`/`renderOrder` 102), `AnimationAction.isScheduled` 171, `Layers.test` 51 and geometry bounds 70.
- Round 1 (property mirror, `children`/`parent`/walk kept until `Object3D::hierarchyVersion` moves, JS `Layers.test`):
  idle census 2,022 → 661 crossings per frame; shooter route, 3 pairs, load 10-18: 3,249/3,092/3,241 → 1,557/2,228/1,641
  crossings per frame, worker update+render mean 11.03/9.71/10.37 → 9.16/7.79/8.85 ms.
- Round 3 (an action's schedule kept until its own play/stop or a mixer-wide call; transform-only Object3D methods keep
  the mirror; a mirrored setter drops only its own property and skips a write of the value held; a present geometry
  bound kept): route crossings 3,168/3,448/3,645 → 797/846/1,024 per frame (shooter), 1,443/1,673/1,839 → 997/1,134/1,030
  (adventure). Frame time in that batch is inconclusive: load 15-26, pairs split 1:2 and 1:2.
- Ceiling reached: a quiet shooter frame now makes about 190 crossings, all engine writes (opacity, intensity, lookAt,
  the post chain's quad material and render-target size), world-matrix queries the engine owns (`getWorldPosition`,
  `updateWorldMatrix`), the mixer's per-step calls, and core's camera cull math on engine Ray/Frustum objects
  (`intersectsSphere` 70, attribute `version` 35, render-camera-cull.ts). The two last levers measured (schedule table,
  clipAction exemption) took 825 and 340 crossings; the next candidates are each under 40 per frame.
- Knob: `__THREENATIVE_BRIDGE_CACHE__ = false` turns the whole cache off for a paired A/B in one code state.

### 2026-10-27 — Bridge glue per crossing: heap views by identity, word-zeroed scratch, loans copied lane by lane — KEEP
- Where: `packages/three-native/src/browser-backend.ts` `createWasmRuntime` and the value loans, PRD-748.
- Census first (lane head, shooter worker, NVIDIA, idle, `profile:wasm-page --calls`): 311 crossings per frame. The
  reads the engines lane named on `327167c20` are gone (`DirectionalLight.intensity` 424, `.color` 212,
  `matrixAutoUpdate` 181, `parent`/`renderOrder` 90 each: none in the top 30; `isScheduled` 127 → 3.9). So what is
  left is the cost inside each crossing, not a class of crossings.
- Sizing (node CPU profile of the real Wasm ABI module, 6 crossing kinds): JS glue 67% of a crossing, Wasm 22%. The
  top JS self time was `view()`/`wordView()` reading two `.buffer`s per use, `alloc`'s `fill` per scratch slot, the
  loan's `read`/`write` lists, and a one-item list per `set`.
- Change: the heap views are made again only when `HEAPU8` is replaced (one identity test); a call's scratch (at most
  64 bytes) is zeroed with word stores; a loan copies its lanes with no list between; `set` writes its one value in
  place; an engine object's address is an own property instead of a WeakMap entry.
- Result: paired A/B on the quiet laptop (load 0.3-1.5, node 20, pinned to one CPU, 4 alternating pairs, 15 rounds of
  20,000 calls each): `updateWorldMatrix` 682-714 → 543-565 ns, `getWorldPosition` 1,585-1,650 → 1,161-1,198,
  `__tnVisibleInWorld` 322-342 → 237-246, attribute `version` 222-239 → 134-144, a material `opacity` write 766-788 →
  564-576; a lane read+write 16-17 → 5-9 ns. Crossing mean 733 → 535 ns (-27%), 4/4 pairs.
- Ceiling: at 311 (idle) to about 1,000 (play) crossings per frame this saves 0.06-0.2 ms per frame, and the glue now
  costs about 0.1-0.4 ms per frame (estimates: count x per-call cost). The DevTools traces that read 6.5 ms of glue run
  with async stack tagging, which inflates JS self time several times; read them as a rank, not a size.
- Rejected on the same bench: a special-step-free method wrapper (-5%, 35 duplicated lines, under 0.02 ms per frame)
  and a ref kept per handle slot in `keyOf` (-17% on methods that return `this`, but about 60 such crossings per
  shooter frame: 5 µs; the entry below says the same). What remains is the crossing count itself.
- Bench: `packages/three-native/tests/browser-backend-glue-bench.ts <abi module> [rounds]`; for a CPU profile with
  line numbers, bundle it with esbuild first (tsx's transform puts a file on one line). It also times a cached read
  (31 ns) beside a crossing (171-1,490 ns).
- Gap closed (glue lane, after this entry): the profiler traced 3.6-4.2 ms of glue a frame, the counts gave 0.1-0.24
  ms. The wrapper entries are now counted too (`methodCalls`, `propertyReads` on `TN_FRAME_BUDGET.counters.engine`,
  opt-in with the engine-cost knob). Laptop, one run per kit, moving: shooter 389 calls, 3,158 reads, 455 crossings;
  platformer 325, 3,619, 655. 83-90% of entries never reach Wasm. Priced all at the crossing mean they make 1.2-1.3 ms,
  3x under the trace; counted glue is about 0.37-0.49 ms (estimate). The rest of the traced figure is trace overhead,
  so no glue cut is left to make.

### 2026-10-27 — Regression net: the kit contract's engine-cost row — GUARD
- Where: `packages/playtest/src/kit-contract.ts` (`engine-cost`), `evaluators/engine-cost.ts`, bounds in
  `create-threenative/template-playtests/contract.json`, PRD-748.
- One counter surface: `TN_FRAME_BUDGET.counters.engine`, one getter per source (core `createEngineCounterReader`).
  Read it there before you add a stdout line or a census for a new cost class, and add the class's counter to it.
- Bounds: each kit's after-values from 2 NVIDIA runs, max(1.5x, value + floor), boot window skipped. A floor that
  hides a fix's red is too loose: the `childrenReads` floor went 10 → 5 when the AutoBatch poll read 11 against 12
  on minimal. Adventure needs no such tightening to catch crossings and hierarchy moves, but its picker reads
  `children` 108 times a frame, so the AutoBatch poll (+40) hides under its 1.5x there; the red shows on minimal.
- What does not separate: a once-per-run cost inside the boot window (the 5 s projection line). Guard those
  with a unit spec instead.

### 2026-10-27 — A node with no engine raycast crosses nothing for a ray (three-native back end) — KEEP
- Where: `packages/three-native/src/browser-backend.ts` `defineTraversal`, PRD-748.
- Census (platformer, GPU sweep of the engine-cost row): `call Raycaster.intersectObject` 309 a frame from
  `ScenePicker` `#hitTest`. Each Group and Bone under a pick target crossed to the engine, whose
  `Object3D::raycast` answers nothing; three's `Object3D.raycast` is empty.
- Change: the engine raycasts `Mesh`, `Line`, `Sprite` (each a `Mesh` in C++) and `LOD`, and their kinds, found
  on the catalog chain; any other node gets three's empty `raycast`. Without a catalog every node still asks.
- Proof: `bridge-reads.spec.ts` "ray tests": 7 crossings for 7 non-mesh nodes before, 0 after; the 8 raycasting
  kinds still cross once each. Platformer engine-cost row, NVIDIA, one run per arm: crossings per frame 873-894 →
  690-707 (windows 2-4), `intersectObject` 309 → 131. About 0.06 ms a frame (estimate: 185 x 0.34 µs).
- Next on the same path, not taken: `#treeFor` reads `morphTargetInfluences` (131 a frame on the platformer) and
  the position `version` per mesh per ray, about 0.05 ms a frame together.

### 2026-10-27 — A scratch object's death leaves the hierarchy counter alone (native engine) — KEEP
- Where: `runtime-native/src/engine/scene/object3d.cpp` `Object3D::~Object3D`, PRD-748.
- Cause: the destructor moved `hierarchyVersion` on every destruction, and `InstancedMesh::raycast` builds a stack
  `Mesh` per call. Each ray at an InstancedMesh dropped every cache keyed on the counter: the bridge's `children`
  cache, render_database's shadow lights and batch decision, projected_cull's node list. Adventure's camera arm casts
  at its `lens` instanced meshes each tick: one counted-tick census frame made 136,264 crossings (27,540 each of
  `children`, `updateMatrixWorld`, `intersectObject`).
- Result: only a linked object's death (a parent or children) moves the counter. `native_engine_scene_unlinked_destruction`
  red on the old destructor (2 CHECKs), green after; ctest -L native-engine 215/215. Adventure engine-cost probe,
  SwiftShader, one drawn frame per tick, moving windows: redundant reads 112 -> 6 per frame, crossings 746/938 ->
  503/665 per frame. Web Wasm 4,146,125 bytes.
- Insight: a global "anything changed" counter is only as good as its rarest bump. Next: core's ScenePicker still
  crosses twice per target object per ray (`updateMatrixWorld`, `intersectObject`, 108 each a frame on adventure); one
  engine call for the target set would remove that class.

### 2026-10-27 — Interned engine refs per slot index (`keyOf`) — REJECT
- Where: `createWasmRuntime` `keyOf`, three-native; candidate not committed.
- Result: real Wasm microbench, a `parent` read with the cache off, 4/4 alternating pairs faster: 946/918/1,293/987 →
  883/737/1,042/778 ns (load 25-33).
- Cause: after the bridge cache, a quiet shooter frame makes only tens of handle-returning crossings, so the ceiling is
  a few microseconds a frame. A per-call speedup inside a crossing does not remove the crossing (see the 2026-10-14 decode
  reuse entry). Revisit only with a measured class of handle reads that the cache cannot keep.
### 2026-10-27 — Incremental projection change set and state buckets — REJECT (deferred at sizing)
- Where: [PRD-753](docs/PRDs/Unreal/performance/PRD-753-a-scene-change-updates-only-the-batches-it-touches.md), `projection::decide`, `structureStamp`, `contentClassOf`; counter `TN_PROJECTION_WALKS` (commit `9907ab1f2`).
- Result: the three functions take 0.06% to 0.32% of the game thread on Midway and the shooter, native and web, two runs each (gate 2%). `RenderDatabase::batch` decides 0 to 25 times per 1,000 calls, nearly all on its 60-call cadence; `hostProjectionReport` is not called, because both games set `renderer.projection: false`.
- Cause: the cited 10.8% predates or misattributes the PRD-613 hold above; once `batch` holds its decision, no scene walk is left to remove. The largest piece is `contentClassOf` from `RenderDatabase::record`, once per drawn mesh per frame (0.14% to 0.26%).
- Insight: count the walks before porting a change set. A profile share names a function, not how often its caller runs.

### 2026-10-27 — Wasted work on the shooter, counted by class — DIAGNOSTIC (2 of 6 classes have a fix in another lane)
- Where: lane "waste", worktree `.claude/worktrees/pr574-waste`; counters in
  `packages/runtime-native/src/engine/foundation/waste_counters.h` (first printed as `TN_WASTE:`, one line per 300 drawn
  frames; now running totals read in place into `TN_FRAME_BUDGET.counters.engine`, no stdout line),
  `TN_FRAME_BUDGET.counters.bridgeCrossings` (core), and two reused ones (`TN_PROJECTION.matrixWorld.visited`,
  `TN_FRAME_SPANS`); scratch patches for the two sibling-owned classes. `shareHits`/`shareMints` first counted inside
  `identity()`, which `adoptAlias` also calls, so hits exceeded calls (22,796 vs 23,580); they now count in `share()` only.
- Result (shooter, worker `index.html`, uncapped, desktop at load 31, 900 steady frames):
  contentClassOf 276/frame with 132 `contentVersionKey` recomputes and 0 `classify`; `share` 76/frame all cached
  (0.2 mints); render bundles 0.4 encodes vs 25 replays/frame; GPU buffers/textures 0/frame after warm-up;
  transform visits 9,387/frame = `sceneUpdate` 0.31 ms; crossings 457/frame ≈ 0.37 ms (estimate: count x per-call cost); TSL uniform syncs 34/frame,
  1,360 write attempts/frame of which 99.6 % are unchanged (the array `uniformLanes()` allocates is the cost).
- Cause: the three classes the brief named as leads are about 4 µs, 6 µs and (uniform) ~0.1 ms, estimates (count x per-call cost), not measurements;
  the two ≥0.3 ms buckets are a bridge cache (bridge's file) and the authored `markStatic` freeze the shooter never
  asks for (a settled-subtree freeze the engine decides is feature-sized, not a lane lever).
- Insight: **count the class before naming a fix.** "share allocates a std::string per returned handle" is true and
  worth 4 µs/frame because every call is a cache hit and most type names fit the SSO buffer. The same reading says
  where the 0.3 ms actually is.
- Artifact: `~/.cache/tmp-tn/pr574-waste/counters.md`, `patches/{tsl-uniforms-counters,render-bundle-counters}.patch`,
  `summarize.py`.


### 2026-10-27 — TSL object uniforms re-laned once per frame instead of once per render — HANDED OVER (smooth60's file)
- Where: `packages/three-native/src/tsl-uniforms.ts`, `liveUniforms.sync` (smooth60 owns the file; patch
  described in `~/.cache/tmp-tn/pr574-waste/patches/README.md`, not committed by this lane).
- Ceiling: 50 render syncs a frame, 40 write attempts per sync = 2,000 a frame, and 99.6 % of them unchanged;
  the per-attempt `uniformLanes()` array and compare is the cost, about 0.08-0.15 ms/frame.
- Result (shooter, counter on, same wasm, 900 drawn frames): write attempts **2,000 -> 800 per frame**; the
  remaining 700/frame are `onRenderUpdate` callbacks that run per render by design. CPU not measured: the
  laptop was at its 97 °C admission ceiling with three other lanes' jobs, and the desktop stood at load 25-35,
  so no qualified pair was possible for a lever under 1 % of the frame.
- Cause: the object-uniform re-lane loop exists for in-place `Color`/vector edits, which a game can only make
  between frames; the later passes of one frame compared the same lanes again.
- Insight: it also changes when an in-place edit reaches a later pass of the same frame, so it needs a visual
  judge before it ships — a counter win is not a verdict.
- Artifact: `patches/tsl-uniforms-counters.patch` (the counter), `patches/README.md` (the fix), `probe3.log` /
  `probe5.log` in the lane scratch.
- Status at the PR #574 merge: still not committed. PR #574 holds a different `tsl-uniforms.ts` change (the lane
  scratch is reused, and each sink write gets its own snapshot); the once-per-frame re-lane stays open for a follow-up
  with its visual judge.

### 2026-10-27 — Rapier step grew from 2.1 to 3.4-6.6 ms a frame in profiler round 2 — NOT A CAUSE (host load)
- Where: `packages/physics`, step counters `physicsStepUs`, `physicsAwakeBodies`, `physicsDynamicBodies`,
  `physicsBodies`, `physicsColliders` (lane/pr574-physics2 `5cf55b577`, opt-in with the engine-cost knob; not in PR #574).
- Result: shooter kit, live clock, headed WebGPU. Quiet laptop (load 0.1-2.1), 3 arms x 2 runs (idle, firing,
  walk+fire): 1.00-1.05 substeps, 108-184 µs a step, 110-223 µs a frame, 0 awake and 0 dynamic bodies, 150-162 bodies.
  A shatter arm: 45 awake shards add 0.05-0.08 ms a step. Loaded desktop (load 17-57), 4 runs: 1.26-2.71 substeps,
  330-910 µs a step, 0.42-1.91 ms a frame.
- Cause: per-frame physics is substeps x per-step cost, and both grow with host contention. Load 53-57 at 2-3
  substeps reproduces the traced 3.4 ms. Awake bodies do not track the step.
- Insight: no engine fix. The next cost on that row is the host gap (`TN_HOST_GAP`) on the loaded host.

### 2026-10-27 — Batching holds a projecting decision; render thread on by default — KEEP
- Where: [PRD-613](docs/PRDs/done/PRD-613-native-render-thread.md), `RenderDatabase::batch`, `player/run.cpp`.
- Result (Midway desktop, matched CPU, 3 alternating pairs): main-thread CPU per frame falls 3.4 to 7.5 ms per
  pose; instructions per frame 40-48 M to 29-34 M; parity PASS; visual judge NEUTRAL.
- Cause: a projecting projection decision was judged again every frame (scene walk, content classes, group maps)
  only to read the rigs' verdicts, about 11% of main-thread samples. The render thread alone moves about 0.6 ms of
  encode, inside run-to-run noise in CPU ms; the instruction count shows it in every run.

### 2026-10-15 — Game thread pinned to the CPPC top-ranked core — REJECT
- Where: PRD-610 AC-20, commit `6878c53ff` (superseded by `61c7c1d06` and `c4be636dc`, same `ThreadPlacement` in `player/run.cpp`).
- Result: `q-place-auto-1` 10.65 / 11.07 / 15.56 ms against `q-place-off-1` 8.67 / 9.26 / 10.98 ms (IPC 0.46); load 12 to 16.
- Cause: preferred-core scheduling packs every busy task onto the top-ranked cores first; a foreign Chrome renderer ran on CPU 3 at 82%, and a pinned thread cannot leave. Pick the last-ranked core, or give the game thread a whole L3 domain so it can move.
- Artifact: `~/.cache/tmp-tn/screens/q-place-{auto,off}-1/`; campaign experiment E1.

### 2026-10-15 — Game thread pinned to the CPPC last-ranked core pair — INCONCLUSIVE
- Where: PRD-610 AC-20, commit `61c7c1d06`; placement is always on and needs no setting (commit `72b606bb2`).
- Ceiling: the external-pinning diagnostic moved main-thread CPU 7.22 / 9.41 / 9.77 → 6.11 / 6.64 / 7.74 ms at identical instructions.
- Result: series 1, 3 pairs: median -21 / -33 / -32%, 8 of 9 pose-pairs faster, but one baseline at load 10.7 set margins of 130 / 105 / 35%. Series 2 (load-gated): 2 valid pairs, both faster at every pose (-24 / -5 / -11% and -38 / -34 / -11%), instructions identical, all pass; the third candidate run ended at load 32.7 and then 11.7, and baseline spread set margins of 14 / 29 / 33%.
- Cause: the direction is consistent, but other lanes on this shared host move the baseline by 10-30%, more than the gain at two poses.
- Insight: a placement lever needs a quiet host (other lanes paused) or the real-display lane to qualify; more pairs on a loaded host do not converge.
- Artifact: `~/.cache/tmp-tn/screens/q-place-off-*`, `q-last-auto-*`, `q-e2s2-*`; campaign `artifacts/native-performance-loop/prd610-placement-20261015/`; dashboard cycle `native-main-core-placement`.

### 2026-10-15 — Game thread on a whole L3 domain (CCD split) — REJECT
- Where: PRD-610 AC-20, commit `c4be636dc` (`ThreadPlacement`, auto takes the last-ranked core's `cache/index3` domain).
- Result: `q-l3-off-1/2` 7.81-7.92 / 8.39-8.46 / 10.01-10.08 ms (baseline within 1%); `q-l3-auto-1r` 9.58 / 8.01 / 8.39 ms: takeoff +23%, cockpit -5%, rear gunner -16%. Two more candidate runs ended above load 8 and were excluded.
- Cause: a 12-CPU domain lets the scheduler put the game thread on a CPU that other lanes' work also uses, so the gain depends on what else runs on that CCD. A pinned core pair (E2) is the shape to test.
- Artifact: `~/.cache/tmp-tn/screens/q-l3-*`; campaign experiment E3.

### 2026-10-15 — `__GL_YIELD=USLEEP` to stop the NVIDIA present spin — REJECT
- Where: PRD-610 AC-20, environment variable only.
- Result: `q-yield-rt0-1` 8.37 / 8.95 / 11.98 ms, IPC 0.58 to 0.61, process-tree CPU not lower; one run, second cancelled.
- Cause: the variable does not change the Vulkan present wait on this driver (615.78.08). Move the spinning thread away from the game thread instead.

### 2026-10-15 — Vector3.x V8 Fast API wrapper — REJECT readiness
- Where: PRD-610 AC-20; exact retained V8 13.1.201.22. CFunction requires kThrow while the public scalar setter is constructible; preserve that observable contract.
- Result: constructible JS-wrapper compatibility checks pass, but the required optimized numeric window remains fast0/slow1 after a distinct constant-arity/captured-intrinsic retry. An optimized invalid-handle check reaches CFunction and preserves its exception, which is insufficient proof of normal dispatch. No timed acquisition or runtime improvement claimed.
- Insight: API eligibility and one reachable fast error path do not establish a useful property-assignment fast path. Stop at failed dispatch proof; do not change constructor/validation semantics or keep widening the wrapper. Visible JS function source was an explicitly accepted reflection difference.
- Artifact: exact failed patch `/tmp/prd610-fast-wrapper-constant-trial.patch`, logs `/tmp/prd610-fast-wrapper-*`. Adapter prototype restored; retained constructor characterization and restored focused check PASS 1/1. No integration, CPU/FPS/parity claim; AC-20 remains open.

### 2026-10-15 — Object3D compose cache — REJECT / NO-GO
- Where: PRD-610 AC-20, trial `1766f64ac`; preserve source/results on local `perf/prd610-compose-trial` before cache-only restoration.
- Result: one exploratory pair; instructions −0.13/−0.36/−0.51%, insufficient for +240 bytes/node (440 → 680, +54.5%). CPU is INCONCLUSIVE because all baseline window loads exceed the predeclared ≤12 guard; raw CPU changes are not attributed savings. Full table is in PRD-610. Both PASS 3/3 on RTX 2080, exact 1,000-count windows, identical corresponding tick ranges; dashboard 184.
- Insight: an empty capture queue admission gate never passed (20 observations/19 minutes, no acquisitions). Revised CPU-only quiet admission then joined the existing serializer; both arms passed admission, but baseline load rose inside measurement. Preflight quiet does not guarantee quiet measured windows. Preserve guards and report instructions separately; no second pair or promotion.
- Artifact: `~/.cache/tmp-tn/screens/compose-load-{base,on}-1/`, original PNGs unchanged; matching frozen hashes and nine nonbinary files. No existing compose cycle entry exists, so no duplicate cycle is invented. No CPU causality, qualified parity or visual-judge claim.

### 2026-10-15 — Standard GCC IPO — INCONCLUSIVE
- Where: PRD-610 AC-20; corrected generator/source commit `18839e526`; optional standard CMake IPO, strict FP retained, default dependencies unchanged, SDL non-LTO for objcopy.
- Result: one exploratory pair, instructions −3.85/−3.43/−2.55%; CPU +40.65/+26.22/−8.45%. Both PASS 3/3 on RTX 2080 with exact 1,000-frame/update/render windows; attachment produces a one-tick offset between arms. Full CPU/instruction/cycle/IPC/load table is in PRD-610. Dashboard 182 runs.
- Cause: CPU acceptance fails in two poses; higher candidate host load and changed IPC leave attribution unresolved. Instruction reduction does not establish a qualified CPU improvement. No second pair or integration; IPO remains optional and off by default.
- Insight: KEEP the generator internal-linkage correctness fix independently of IPO timing. Preserve the original failed IPO artifact and startup logs; do not conflate its ODR failure with the corrected trial's performance verdict.
- Artifact: `~/.cache/tmp-tn/screens/ipo-fixed-{base,on}-1/`; `build/tn-engine-ui-ipo/trial-fixed-identity.json`; cycle `native-gcc-ipo` closes INCONCLUSIVE at the final wrapper terminal time.

### 2026-10-15 — Guard redundant opacity writes to avoid native cache invalidation — REJECT (budget)
- Where: PRD-610 AC-20; diagnostic `d8384443f`, `TN_MATERIAL_DIAGNOSTICS=1 TN_RENDER_THREAD=0`. No guard implemented; setters and versions unchanged.
- Result: `perf-opacity-window-1` exits 0, PASS 3/3 assertions on RTX 2080. Each of three HOLD pairs brackets exactly 1,000 host ticks, matching 1,000 frames/updates/renders. Takeoff / cockpit / rear gunner: 94,804 / 100,000 / 100,000 same-value opacity writes, but only 10 / 58 / 12 record misses; record cache-miss-body CPU is 0.0000426 / 0.0001719 / 0.0000579 ms/frame. Graph misses and measured graph CPU are zero; thread timing supported.
- Decision: redundant writes do not establish expensive invalidation. The observed cache-miss bodies are too cheap to budget a useful guard gain. Timers are separate, exclude later materialization, and do not attribute work to opacity; no complete-rebuild-cost or parity claim.
- Artifact: `~/.cache/tmp-tn/screens/perf-opacity-window-1/{run.log,host-load.txt,diagnostic-identity.json}`; dashboard row is diagnostic and excluded, cycle `native-opacity-invalidation` closed reject. Frozen baseline/game/assets preserved; AC-20 remains open.

### 2026-10-15 — Isolated pointer-compressed V8 13.1.201.22 build — REJECT
- Where: PRD-610 AC-20; isolated `player-v8pc`, compression/shared-cage/31-bit-Smi macros, sandbox off, no ThinLTO/PGO. This rejects this build; compiler and configuration differences prevent attributing the result to compression alone.
- Result: baseline → candidate, takeoff / cockpit / rear gunner: CPU 8.897 → 12.210 / 8.194 → 10.747 / 12.242 → 12.875 ms/frame; instructions 20.449 → 20.871 / 22.762 → 23.144 / 29.996 → 30.299 M/frame; IPC 0.577 → 0.420 / 0.704 → 0.529 / 0.607 → 0.575. CPU worsens 37.23 / 31.16 / 5.17%; instructions rise 2.07 / 1.68 / 1.01%.
- Decision: stop after the first pair because every pose worsens CPU and instructions; no second pair needed to reject this candidate. Both runs exit 0, pass 3/3 assertions on RTX 2080, and supply three exact 1,000-frame/update/render windows each. Adapter checks passed 27/27. This is exploratory, with no qualified parity or acceptance claim.
- Artifact: `~/.cache/tmp-tn/screens/v8pc-resume-{base,on}-1/`; auto-published excluded dashboard rows; cycle `native-v8-pointer-compression`. Matching headers/archive and build logs remain under `packages/runtime-native/build/{v8pc-deps,tn-engine-ui-v8pc}`. Default baseline and archive preserved; the optional CMake dependency seam leaves defaults unchanged. Dashboard publication took priority; the cycle ledger records 27.56 minutes (05:38:24–06:05:58 UTC), within the 30-minute target.

### 2026-10-15 — Web binding arena and fixed-arity wrappers — REJECT
- Where: PRD-612 AC-3, candidate `3d08db039` in `perf/prd610-promote`; frozen web game copies.
- Ceiling: the 23–26% engine-JS-glue owner includes all wrappers; this candidate only removes overflow allocation/bookkeeping and generic counter dispatch. Baseline already had a 64 KB arena.
- Result: one exact-window exploratory pair passes four assertions on NVIDIA. Takeoff / cockpit / rear-gunner instructions fall only 0.019 / 0.075 / 0.761%; CPU changes −7.12 / −7.42 / +11.02% with 27-minute separation and load drift. No all-pose CPU win or qualified parity. Network-failed and interrupted attempts are excluded.
- Insight: removing small machinery inside a large owner does not remove that owner. Size the specific crossing class or operation before implementing its replacement; no equivalent retry without a larger measured ceiling.
- Artifact: `~/.cache/tmp-tn/screens/glue-resume-{base-1,on-clean-1}/`; dashboard cycle `web-glue-arena-resume`. Candidate remains unpromoted.

### 2026-10-15 — Exact-window native stack sampling — KEEP (diagnostic)
- Where: PRD-610 AC-15/AC-20, branch `perf/prd610-resume`; existing Linux CPU-window collector and dashboard qualification.
- Ceiling: diagnostic only; removes loading and pose-boundary ambiguity, not game CPU work.
- Result: `perf-rt-exact-off-1` passes runtime assertions and three exact 1,000-update/render windows. Samples: 1,769 / 2,106 / 2,847; zero lost, decoded callchains. `RenderDatabase::project` has 6.10% / 5.41% / 6.06% self cycles. Unresolved shares are 7.11% / 7.96% / 9.25%; no JIT map was enabled. Real sampled run is excluded from CPU qualification, including with a non-`perf-` tag. Focused red/green: eight feature failures, then 179 passing tests; typecheck, build, publint and independent review pass.
- Cause: the recorder has its own FIFO/ACK lifecycle and samples the owned main TID only around the same fixed-step advance as the counters.
- Follow-up: `perf-rt-jit-off-1` enables `TN_V8_FLAGS=--perf-basic-prof`, preserves the owned player map, and passes three assertions plus exact 1,000-frame windows. A self-cycle symbol-prefix split gives engine/host C++ 61.02 / 64.19 / 67.23%, V8 runtime 19.57 / 15.99 / 13.78%, V8 JIT 10.43 / 10.02 / 8.91%, unresolved 1.13 / 1.80 / 1.32% (takeoff / cockpit / rear gunner). The monolith mixes V8 and engine symbols, so these are heuristic owner groups, not independent libraries. Most cycles remain outside V8; compression alone cannot be budgeted as fixing the whole IPC gap.
- Artifact: `~/.cache/tmp-tn/screens/perf-rt-exact-off-1/profiles/`, dashboard cycle `native-exact-window-profile`, and saved source patch in the original handover scratchpad (`exact-window-profile.patch`). No speed winner promoted.

### 2026-10-15 — PRD-613 Stage 1 encode thread, resumed screen — INCONCLUSIVE
- Where: PRD-613, branch `perf/prd610-resume`, candidate `a57423817`; `TN_RENDER_THREAD` remains default off.
- Ceiling: Stage 0 sized encode migration at about 0.2 / 0.6 / 1.0 ms main-thread CPU per frame.
- Result: fresh alternating `rt-resume-off-1` / `rt-resume-on-1`, three exact 1,000-update/render windows, runtime assertions PASS. Takeoff / cockpit / rear gunner CPU: 7.743 / 8.277 / 12.049 ms off versus 9.557 / 11.929 / 14.158 ms on; instructions: 20.482 / 22.748 / 29.980 M off versus 20.060 / 21.095 / 27.036 M on. Host load varied; no qualified CPU win, parity or visual verdict.
- Cause: encode moved off main, but the CPU/instruction disagreement is not yet attributed. Diagnose it before another equivalent timing attempt.
- Insight: relocating work can lower main-thread instructions without lowering its CPU time; instruction-only selection cannot qualify a thread migration against the CPU target.
- Artifact: candidate `a57423817`; raw `~/.cache/tmp-tn/screens/rt-resume-{off,on}-1/` and dashboard cycle `prd613-s1-render-thread-resume`. Current binary/game identities are in the screen host-load records; package provenance remains stale.

### 2026-10-14 — V8 GC prologue `promote()` skips the full wrapper walk while the ownership epoch is unmoved — REJECT
- Where: PRD-610, branch `perf/prd610-promote` (reverted).
- Ceiling: profile share 4.9% of samples. It was wrong (see method lessons).
- Result: second off/on pair flat (takeoff 8.58 / 8.70 ms, cockpit 10.44 / 10.44 ms, rear gunner 11.55 / 10.73 ms);
  instructions unchanged. Counter run: 249 GC prologues in 8,400 frames, 26,447 wrappers.
- Cause: GCs are rare in the pose windows, so the walk costs about 0.04 ms per frame.
- Artifact: patch kept outside the repository by the session; the change is a 20-line edit in
  `packages/runtime-native/src/adapters/v8/adapter.cpp`.

### 2026-10-14 — Crossing path reuses decoded numeric and handle arguments — REJECT
- Where: PRD-610, branch `perf/prd610-crossing` (not committed).
- Ceiling: 613 calls per frame × 60 to 120 ns = 0.04 to 0.07 ms per frame.
- Result: A/B flat on two pairs; adapter ctests 75 of 75 passed on and off.
- Cause: the per-call decode is a small part of a crossing. Remove whole classes of crossings instead.
- Measured on the way: 1,725 crossings per frame on Midway; top names per frame `visible` 315, `count` 152,
  `getY` 120, `getX` 120, `time` 109, `setEffectiveWeight` 104, `material` 98, `getZ` 87, `opacity` 83,
  `getWorldPosition` 58; 34,331 live wrappers.

### 2026-10-14 — `publishUiState` serializes a changed HUD frame once instead of three times — KEEP
- Where: `@threenative/core` (`ui-state.ts`, `ui-bridge.ts`), branch `perf/prd610-promote`, commit b642e5dfb.
- Ceiling: `JSON.stringify` was about 7% of the native main thread in the call-graph profile (the same profile
  that overstated GC, so treat this share as an upper bound).
- Result: red-green spy test 3 calls to 1; 101 UI core specs pass; public surface unchanged. Not timed on Midway.
- Cause: the publisher stringified the store to diff it, again for `lastFrame`, and the bridge stringified the
  message a third time.

### 2026-10-14 — PRD-613 Stage 0: render phase split — KEEP (diagnostic)
- Where: [PRD-613](docs/PRDs/done/PRD-613-native-render-thread.md), commit 4abe3d020.
- Result (loaded host, shares only): the ocean reflection pass is about half the render wall at cockpit and rear
  gunner (0.85 / 2.67 / 4.32 ms); its encode costs about 2 ms for 8 items at cockpit, a per-pass fixed cost.
- Cause: one reflection pass per frame re-runs prepare and encode for its own camera.

### 2026-10-14 — Web Wasm owner profile — KEEP (diagnostic)
- Where: [PRD-612](docs/PRDs/native-engine/PRD-612-web-wasm-engine-beats-threejs-on-midway.md).
- Result: on the browser main thread, Wasm engine code 44 to 48%, engine JS glue 23 to 26%, game JS 12 to 15%,
  V8 `(program)` 8%, WebGPU natives 7 to 8%. Animation, the matrix walk and `RenderDatabase::project` are the same
  top owners as on native.

### 2026-10-15 — Visible setter preserves material cache — INCONCLUSIVE
- Where: PRD-612, candidate `8c5f5ff4d`; result `0b4b321ba`.
- Result: instructions decrease in both pairs at all poses; CPU fails every-candidate-below-every-baseline. Four PASS reports with exact windows; dashboard 179 runs.
- Insight: capture serialization does not establish low CPU load. Higher load and lower IPC confound pair 2 CPU attribution; no causal explanation or qualified win. No third retry or integration.
- Artifact: `screens/visible-queue-{base,on}-{1,2}/`; recovery cycle terminal 2026-10-15T06:49:37.800Z.

### 2026-10-28 — PRD-754 recorded passes survive a camera turn — KEEP (native shadow bundles), DEFER (rows)
- Where: [PRD-754](docs/PRDs/Unreal/performance/PRD-754-a-camera-turn-re-records-no-pass.md), PR #584; `4a7e82414`, `b5021ba1d`.
- Result: state-ordered opaque rows cut recording plus shadow CPU 75-78% on a camera turn, but swapped the winner of
  exactly coplanar draws (shooter door trim): judge REGRESSION, missed by two earlier NEUTRAL judges. Depth-ordered rows
  keep the pixels but record more than direct encode (105 against 57 rows a lap). The owner kept three's order: the
  shadow bundles and uniform slots alone give 17% on Midway native and nothing on the web turn, so the web engine
  compiles them out (it was 74 KB over its 4 MiB budget).
- Insight: a draw order that the camera does not change must still keep the coplanar winner, or the "free" order costs
  pixels. Count pixels where every AFTER run differs from every BEFORE run; a judge reading a sheet misses a thin stripe.
- Revisit when: an opaque order that keeps the coplanar winner exists (depth order only among intersecting bounds).


### 2026-10-28 — Web frame gate reads frame age, not a count of unfinished frames — KEEP
- Where: `packages/runtime-native/src/engine/renderer/frame_gate.h`, `wasm/web_host.cpp` (`tnw_web_frame` field 11); `597faf225`.
- Result: RTS kit, Chrome 153, RTX 2080 shared with other jobs. Frames with no GPU submit 1.52 % -> 0.35 % (1246 vs
  1155 frames, 20 s each); engine `renderSkips` per 5 s window 11-16 -> 0-6. A 3 ms GPU frame's work-done promise
  resolved at p90 24 ms and p99 39 ms, so "two frames unfinished" declined frames the GPU had already drawn.
- Insight: on the web, completion arrives as a promise behind every earlier map; a gate on its count measures browser
  scheduling, not the GPU. Decline only when the oldest unfinished frame is 4 loop intervals old (queue cap 6).
- Revisit when: presentation gets its own completion marker (Codex diagnosis: a per-frame mapped buffer), or skips
  return; the timestamp readback still maps every frame until `trackTimestamp` reaches the native timer.

### 2026-10-28 — AstraCraft (three r140, WebGL) as the RTS reference — KEEP (diagnostic)
- Result: same Chrome, same host load: AstraCraft holds rAF 59.8 with a main thread as busy as ours, and never skips a
  frame. Our Wasm RTS: render phase p50 5.5-6.3 ms (three.js 7.4-9.1), GPU p50 2.6-2.8 ms (three.js 3.8), but update
  phase p50 2.7-3.4 ms against three.js 0.6 ms: about 1,000 ABI crossings per `army.sync`, a 112x112x4 fog texture
  widened to 401 KB of doubles per refresh, timestamp readbacks every frame. Fixes on `fix/wasm-update-crossings`.
- Insight: the existing bridge guard flags only redundant reads; writes and distinct reads passed silently
  (telemetry lane `feat/web-engine-debug-telemetry`).

### 2026-10-29 — Stress lab: virtual shadow pages pick their casters on the job pool (F2) — KEEP
- Where: `packages/runtime-native/src/engine/renderer/renderer.cpp` (`selectFace`), `128419fb5`.
- Result: `sandbox/stress-lab` `main.html?stress` (4000 trees, 6000 rocks, 120 rigs, 300 bodies, 18000 particles,
  16 lights), threaded Wasm, RTX 2080: 12.62 -> 16.33 fps on a loaded host, presented p95 150 -> 100 ms. Visual judge
  NEUTRAL. Serial and pooled shadow plans are byte-identical over 20 frames (`native_engine_virtual_shadow_page_jobs`).
- Insight: per-page caster filtering is read-only on the atlas (`isMover`, `drawsStatic`, `casterGate`, `overlaps` are
  `const`), so each page filters into its own output and the caller merges in page order. Split only when
  `passCount * opaque >= 16384` and never inside a job (`JobPool::inJob()`).
- Revisit when: `kMaxWorkers` (3) rises; the page job is the first to scale with it.

### 2026-10-29 — Stress lab: 660 bridge crossings a frame cut (hierarchy, visibility, matrix restores) — KEEP
- Where: `packages/three-native/src/browser-backend.ts`, `packages/core/src/render-camera-cull.ts`,
  `packages/core/src/interpolation.ts`, `object3d.h` flag block; `d9bfd2aa4`.
- Result: same scene, develop core: 13.45 -> 14.03 fps, crossings p50 2520 -> 1838, frame p50 48.0 -> 45.4 ms. Judge
  NEUTRAL.
- Insight: three cuts: `__hierarchyRevision` is answered from the kept hierarchy (its only writer is `markHierarchy`);
  the camera cull walks visibility in JS instead of one `visibleInWorld()` call per object; the interpolation restore
  writes the `matrixWorldNeedsUpdate` byte in place instead of `updateMatrix()` through the bridge.
- Revisit when: `setEffectiveTimeScale` (174 crossings) gets an engine "no interpolant" answer, and `getWorldPosition`
  (120) has a field that is not one frame stale.

### 2026-10-29 — Stress lab: most of the "12 fps" was host load, not the engine — KEEP (method)
- Result: develop f3215f431 read 12-16 fps while the host load average was 10-75 (a full `vitest run` in another lane,
  two fixer C++ builds, a stray capture tab). After a reboot, at load 2.2 on 16 threads, the same build read
  **25.54 fps** (frame p50 31.1, render p50 24.0, update p50 6.5, GPU p50 5.8 ms).
- Insight: the stress frame is CPU-bound on the main thread, so every busy core costs frame time. Measure only below a
  1-minute load of about 8, with one stress page open, and compare arms back to back. `nice -n 19` on lane builds.
- Revisit when: the frame becomes GPU-bound; then GPU sharing matters more than CPU load.

### 2026-10-29 — Stress lab: shadow bounds on the job pool (F3) — REJECT, then root-caused
- Where: `perf/stress-fix-c` 5b5991370, `renderer.cpp` virtual caster bounds per ownership unit.
- Result: paired, same JS, only the Wasm differs, load 2.3: 25.54 -> 9.50 and 9.44 fps, render p50 24 -> 80 ms. The
  pool itself ran in 1.5 ms. The cause (hunter H4): bone discovery ran `std::find` over the growing bone list for each
  of 15,600 bone references (120 rigs x 65 bones, main and shadow copies): 60.84 million comparisons, 57-59 ms a frame.
- Insight: a byte-identical red-green test proves output, not cost. A lever that adds per-frame bookkeeping over every
  bone or object needs a work-count assertion (comparisons or visits per frame) that fails when the work scales with
  the square of the scene. Fix (F8): an `unordered_set` beside the ordered vector.
- Revisit when: F8 lands; measure F3+F8 against develop before F3 is kept.

### 2026-10-29 — Stress lab: the virtual shadow LOD sync skips its scene walk while nothing it reads moved (FS1) — KEEP
- Where: `packages/three-native/src/shadow-node.ts` (`walkStillCurrent`), `browser-backend.ts` geometry setter,
  `packages/core/src/model-lod.ts` (`bumpChains`); `0465c88e7`.
- Result: three paired runs, same Wasm: 22.43 -> 26.98 fps (+20%), render p50 26.3 -> 20.7 ms. Judge NEUTRAL.
- Insight: `syncVirtualShadowLods` ran from every `[DRAW_TARGET]` (each post stage re-enters the world draw), so one
  JS scene walk cost 3.6-4 ms a frame through `accessor.get`. A per-frame JS walk is cheap to skip when its answer has
  a small set of inputs: here the hierarchy revision, the chain registration count and the geometry assignment count.
  The hunter's skip missed the third input (a `mesh.geometry` swap moves no hierarchy); list every writer of the
  answer before you cache it.
- Revisit when: a fourth writer of a mesh's LOD chain appears (an engine-side geometry swap).

### 2026-10-29 — Stress lab: F3 bounds on the pool + F8 bone hash set — REJECT; FS2 one caster record — REJECT
- Result: F3+F8 paired with develop: 21.98 against 22.77 fps. FS2 (`unordered_map` caster record per light) alone:
  21.65 against 22.43; with FS1: 24.44 against FS1 alone 26.98.
- Insight: F8 did remove the 61M-comparison bone dedupe, but pooled bounds still gave no gain on this scene. FS2 builds
  its container every frame, and an `unordered_map` build (buckets plus one node per caster) costs more than the two
  `std::map` lookups it saves, mostly on workers already. A per-frame container needs reuse or a flat array indexed by
  draw ordinal before its lookups pay.
- Revisit when: the caster record lives in a flat array that survives frames.

### 2026-10-29 — Stress lab: the first frame waits for shadows and exposure (F1+F5) — KEEP
- Where: web host ABI 8 `tnw_web_set_presentation_hold`, `packages/core/src/startup-readiness.ts`; `60de162f0`.
- Result: first revealed frame mean 106-110 with cast shadows, against 140-143 without shadows, a 1 s gap, then a dark
  frame. Steady state unchanged (17.24 against 17.02 fps, paired on a loaded host). Judge IMPROVEMENT 4/4.
- Insight: a held frame does every pass (shadows, post, temporal history, the exposure meter) but takes no canvas
  texture, so the engine warms itself up without presenting. Bound every such wait: 3 s from the frame window or from
  any later cold picture, with one `TN_STARTUP_IMAGE_TIMEOUT` line naming the cold input.

### 2026-10-30 — Stress lab: the job pool takes up to 8 workers (FT2) — KEEP
- Where: `packages/runtime-native/src/engine/foundation/job_pool.h` (`kMaxWorkers`), `job_pool.cpp`; `2ec6ed19d`.
- Result: develop head JS, paired rounds: 27.40 -> 30.30 and 23.96 -> 26.20 fps (+9 to +11%), long tasks down.
- Insight: a bench of the pooled job's shape (132 items x 0.165 ms) scales 3.89 lanes at 3 workers, 7.53 at 8, 8.76 at
  15 and 8.50 at 23: past 8 the item count is the wall, not the cores. The web count is
  `navigator.hardwareConcurrency - 1` capped at 8, and Brave reports a masked value (15 on a 24-thread host), so read
  the reported count before you claim a worker number. A pool where no worker starts now throws
  `TN_JOB_WORKERS_START_FAILED` instead of running on one thread.
- Revisit when: a second pooled job lands, or the page job's items grow past about 8 x 0.2 ms.

### 2026-10-30 — Stress lab: shadow page instancing (FM8) + caster page index (FS9) — KEEP
- Where: `renderer.cpp` virtual shadow selection and row planning, `atlas.cpp` `PageAtlas::pageRange`,
  `standard.cpp` per-instance skin values; `04722134d`.
- Result: develop ~27.3 fps -> 31.1 fps (+14%) in alternating windows; FS9 alone halves long tasks (2469/1704 ->
  1166/1200) and cuts frame p95 by ~3 ms, FM8 alone cuts render p50 21.5 -> 19.5 ms. Judges NEUTRAL.
- Insight: on a shadow page, one row per caster was the cost, not the duplication across pages (FS7 measured
  dedupe at 0.17 ms) and not the casters outside a mover page's window (FS8: the safe x/y test costs what the draw
  costs). Group a page's selection into instanced rows and index the selection by page range; never widen a group
  past the page's own selection. A crowd's shadow skin can reuse the main pass palette per instance.

### 2026-10-30 — Stress lab: FU4 one engine call per rig step — REJECT
- Where: `AnimationMixer.updateAndSample` plus a `scheduled` field on `AnimationAction` (worktree only).
- Result: crossings 1276-1296 -> 994-1002 (-22%) but fps 25.99 -> 24.96 and update p50 7.36 -> 7.42 ms over 3
  runs per arm. Insight: the crossing count is not the cost; a returned list allocates per call, and the profiled
  "glue" self time did not turn into frame time. FS3 (protected-page set built on grant frames only) measured inside
  the noise in its own runs and is parked.

### 2026-10-30 — Stress lab: main-pass plan cuts FM1+FM2+FM3 — KEEP
- Where: `render_database.cpp` (`refresh` guard, `convertedInputs`), `renderer.cpp` (per-program frame slab,
  dirty-block upload, `program.probes`); `07703efaf`.
- Result: stacked on develop with FT2, alternating arms in one lock window: 27.07 -> 27.96 fps mean (+3.3%), render p50
  22.1 -> 21.4 ms. Judge NEUTRAL. Solo runs had read +6 to +8% each: that was noise between lock windows.
- Insight: keep the material half of a draw on its record, guarded by the material's uniform signature plus the
  geometry revision, and list every writer the guard misses before you trust it. The review found two: a converted
  (non-float) attribute copy that `needsUpdate` replaces without a revision, and an `onBeforeRender` write after the
  signature was taken. Both reproduced red in `draw_refresh_guard_holes`. Run-to-run noise on this frame is about +-7%
  between sessions and +-3% inside one: compare render p50 across alternating arms, not fps across sessions, and
  measure a lever under 1 ms by its function's self time in a profile.

### 2026-10-30 — Stress lab: web shadow bundles (FM5), stride copy and unmoved-body skip (FU2+FU3) — REJECT
- Result: FM5 25.23 and FU2a+FU3 24.35 against develop head 26.62 / 26.12 fps in one lock window.
- Insight: FM5 turns PRD-754's recorded shadow bundles on for the web: +53 KB of Wasm and no gain on a moving camera,
  as PRD-754 found for the shooter. FU2a replaced one `getWorldPosition` with `updateWorldMatrix(true, false)` plus a
  matrix copy, and bridge crossings rose 1280 -> 1527: count crossings before you call a bridge read cheaper. FU2b's
  per-frame `isScheduled()` cache was dropped in review: six paths start or stop actions, and only two cleared it.
- Revisit when: FU3 (skip the lerp for a body physics left unmoved) gets its own profile run; it is logic-safe and
  about 0.3 ms, below what fps can show.

### 2026-10-30 — Stress lab: shadow caster records indexed per draw + numeric page ids (FS11+FS12) — KEEP
- Where: `renderer.cpp`/`renderer.h` (`casterRecords_`, one vector per light, indexed by draw position, replaces the
  per-light `std::map`s keyed by `item.key`), `shadows/virtual/pages.{h,cpp}` (`pageId(level,x,y)` replaces string
  page keys), `atlas.cpp` (`protectedIds` as an `unordered_set<uint64_t>`).
- Result: two clean lock windows, alternating arms, 1280x720, RTX 2080: 34.6 / 34.4 / 35.1 / 35.9 fps -> 46.0 / 45.5 /
  44.6 / 45.4 fps (+30%). GPU p95 62 -> 34 ms, frame p95 51 -> 28 ms, presented p95 50-59 -> 33 ms, long tasks 800-1100
  -> 72-96, main draws 150 -> 60 at equal triangles (7.07 M). Native tests 115/116 (material_props fails the same way
  on develop: `tsx` missing in a worktree). Visual judge NEUTRAL: shadow outliers 0 of 4 per arm over 8 alternating
  captures; the first review's 2 outliers (one per arm) were both slow runs, a flake that already existed.
- Insight: the fixer's profile estimate was 0.9 ms of CPU; the gain is ten times that. Read-only trace (verdict LEGIT): on the web build a batched draw group keeps its first member's
  id as its key (`render_database.cpp:1432-1436`), so a casting group and its non-casting main-pass twin share one
  key. The old `lightCasterBounds.count(item.key)` rule made the twin a caster state too, the two states alternated
  under one key, `Motion::moving` never settled, and every mapped level got a mover page every frame
  (`atlas.cpp:290-345`). 87 of the 147 counted draws were those shadow redraws: the web host reports main plus
  shadow draws as `info.render.drawCalls` (`web_host.cpp:787-789`). `DrawItem::key` is not unique on the web build,
  so any map keyed by it can merge two draws. A lever that
  removes a per-frame string or map key can also fix what the key was wrong about: measure the whole frame, not only
  the function the profile named.

### 2026-10-30 — Stress lab: FS13 (plain-shadow lever) — REJECT; FP2 (one pass per re-encoded level) — PARKED
- Result: FS13 on `?stress&plainShadow` 59.59 / 59.81 vs develop 59.81 / 56.4 fps; render p50 11.65 / 11.71 vs 10.46 /
  12.5 ms: no paired gain, the arm already sits on vsync. FP2 37.4 / 37.4 vs develop 35.1 / 35.9 fps (+5%) but GPU p95
  60.4 ms, unchanged: it does not touch the camera-motion burst it was written for.
- Insight: a lever for the camera-motion shadow burst must show GPU p95 falling, not only fps. FP2's worktree mixed two
  workers' changes after the arm wrapper restarted a stopped worker: stop a lane by its wrapper, not its child.
- Revisit when: FP2 is split into its two changes and each is measured on top of FS11+FS12.

### 2026-11-05 — Strata: dlmalloc returns to the threaded web engine (FB1 reverted) — REVERT
- Where: `packages/runtime-native/cmake/NativeEngineCore.cmake`, the `TN_WEB_THREADS` link options (`-sMALLOC=dlmalloc`);
  lock: `packages/runtime-native/__tests__/web-threads-allocator.spec.ts`.
- Result: the Strata preview, owned engine, one page, forest -> coastal -> alpine -> desert. mimalloc: the Wasm heap held
  2.54-2.84 GB after each world and reached the 4 GB cap (65535 pages) on the desert load in 4 of 4 runs. At the cap a
  job pool worker died, the main thread spun on the join, and the page froze or crashed. The desert alone peaked at
  2.6 GB. A forced `gc()` before each switch and a serial image decode changed nothing. dlmalloc: the forest held
  918-925 MB, the whole sequence ended at 1310-1328 MB, 2 of 2 runs with no stall.
- Insight: mimalloc over Emscripten's emmalloc kept the freed multi-MB blocks (decoded images, PNG scratch, model file
  copies) out of reuse, so each large load grew the heap again. A heap that grows only must not carry a big-asset
  world. The FB1 CPU win (frame p50 -4% to -7% on `?stress`) is given back and was not re-measured on this lane.
- Revisit when: an allocator returns freed large blocks on Emscripten, or the engine moves big decode buffers out of
  the Wasm heap. Re-measure `?stress` CPU frame p50 and the Strata switch heap peak together.

### 2026-10-30 — Stress lab: mimalloc on the threaded web engine (FB1) — KEEP
- Where: `packages/runtime-native/cmake/NativeEngineCore.cmake`, the `TN_WEB_THREADS` link options (`-sMALLOC=mimalloc`);
  lock: `packages/runtime-native/__tests__/web-threads-allocator.spec.ts`.
- Result: two fair uncapped windows, ABBA, develop `0974fd3b8` vs the same tree plus mimalloc. Window fb1c (load peak
  4.66): CPU frame p50 14.75 -> 13.76 and 14.65 -> 13.73 ms (-6.7%, -6.3%), fps 64.1 / 65.6 -> 70.7 / 70.7. Window fb1c2
  (load peak 5.26, ledger rows #65-#66): 14.64 -> 13.60 and 14.18 -> 13.63 ms (-7.1%, -3.9%). Pixels cannot move.
- Insight: Emscripten's default dlmalloc takes one global lock in a `-pthread` build, so the job pool's workers and the
  main thread queue on every allocation. The single-thread build has no contention and keeps dlmalloc. Two earlier
  profiled pairs read -5.5% and -23%; the second was voided (a stray stress page shared the GPU 07:30-09:20Z), which is
  why the decision rests on the fair window.
- Revisit when: the engine stops allocating per frame on worker threads, or Emscripten changes its default allocator.

### 2026-10-30 — Stress lab: a virtual shadow page draws only the instances that reach it (FG1, PRD-773) — KEEP
- Where: `renderer.cpp`/`renderer.h` (`DrawCache::shadowInstanceBoxes`, per-level instance index by page cell, compacted
  row per static page), `atlas.cpp` + `waste_counters.h` (refresh-reason counters), lever `TN_SHADOW_INSTANCE_CULL=0`.
- Result: two clean pairs on `?stress`, 1280x720, RTX 2080, alternating arms: GPU p95 34.03 / 33.98 -> 7.54 / 7.33 ms
  (-78%), frame p50 14.02 / 14.63 -> 14.09 / 14.86 (+0.5% / +1.6%, noise), presented p95 16.72 both. `?stress&still`
  frame p50 13.12 / 13.17 -> 13.32 (+1.1 to +1.5%, inside the 3% gate). Native: the new case draws 1,118 instances over
  124 pages instead of 180,224 over 176 on develop, pixels byte-identical.
- Insight: the tail was the instanced static set, drawn whole on every refilled page (14,000 instances x up to 256
  pages). Counting pages or passes was the closed lever (FP2); culling the instances against the pages by their own
  boxes (Unreal `VirtualShadowMapBuildPerPageDrawCommands.usf:299-309`) removes the work itself and costs nothing on a
  still frame. After it, the remaining p95 frames are rebuild grants (0.16 per frame against 0.01 pans), 256 pages each:
  a window that moves while its depth fit changes keeps no page.
- Judge: two Opus rounds; round 2 NEUTRAL (3 AFTER frames inside BEFORE-vs-BEFORE variation). A single odd frame was a
  different camera pose at capture: take 3+ frames per arm before you read a shadow outlier as a cull defect.
- Cost: the fair windows show CPU frame p95 up about 1.3 ms on the granting frames (16.59 -> 17.85 ms vsync, 17.25 ->
  18.64 uncapped, rows #67-#70): the per-level index build, counting sort and 80 B per (page, instance) copy run on the
  main thread when pages are granted. A p50 gate hid it; gate a shadow lever on CPU p95 too.
- Revisit when: GPU p95 on `?stress` rises above 16.7 ms again, or a game keeps casters that are not instanced (they
  still draw whole on a rebuild); then FG2 (fixed depth band with a pan anchor).

### 2026-10-30 — Method: the render phase splits into named stages on every window — KEEP (telemetry)
- Where: `packages/core/src/profiling/FrameStages.ts`, `FrameBudget.addStages` and `stagesAtP95`, `Renderer::CpuStage` +
  `RenderDatabase::sceneMs/rendererMs` + `web_host.cpp` stage totals (`tnw_web_frame` 78).
- Use: every `TN_FRAME_BUDGET` window carries `stages`, `stageSum` and `stagesAtP95`; `?tnStages=0` turns the meters off
  for the A/B of their own cost.
- Result (stress lab, `?stress`, develop Wasm, fair window): frame p50 14.70 ms = plan 4.00 + scene 2.83 + JS before the
  call 2.65 + update 2.26 + engineJs 0.81 + render targets 0.72 + remainders 0.80 + post 0.25 + encode 0.12; submit,
  poll, compute 0. The p95 tail (+5.3 ms) is 71% shadow refresh (encode +1.4, VSM pages +1.4, shadow lists +1.0), 22%
  crowd and JS. Meters on vs off: +0.05 ms (5 valid pairs).
- Insight: publish the subtractions (`engineJs`, `wasmOther`, the gaps) as stages. A named remainder is a number to
  chase; the first build had a 1.25 ms `wasmOther` that two extra meters split into 0.89 ms of render targets and a 0.39
  ms remainder.
- Insight: a meter that nobody reads is not free. Metering sibling renderers (render targets, reflections) cost 0.2 ms a
  frame on Wasm (6 of 6 pairs); gate the meter to the renderer whose totals are published.
- Insight: read engine totals in place from linear memory. The renderer ABI census is pinned, and ten extra host calls a
  frame broke it.
- Revisit when: a Chrome build with precise `performance.memory` runs the stress lab (`jsAllocKbP50` reads 0 under
  Brave's bucketing).

### 2026-10-30 — Stress lab: the sun map culls skinned casters by bone reach (add-on 5, PRD-770) — REJECT

- Where: `RenderDatabase::skinnedShadowSphere` (patch kept in `~/.cache/tmp-tn/stress-loop/lanes/addon5.patch`).
- Result: plain sun shadow triangles 2.06 → 1.29 M (equal to vanilla three), pixels unchanged (native red-green
  `skinned_caster_shadow_culling`). CPU frame p50 on `?stress&plainShadow` 9.09 → 10.17 ms vsync and 9.09 → 10.05 ms
  uncapped (+11%, both pairs), GPU p95 unchanged; `?stress` (VSM) unchanged. Rows #77-#84.
- Insight: 120 posed bone-reach boxes a frame cost more CPU than the 0.77 M culled shadow triangles save on the GPU.
  Price a cull by its per-frame test cost. The plain sun map's 6 ms GPU is not triangle-bound here.
- Revisit when: the skin update already publishes a per-rig bound this frame, so the test reads it in O(1).

### 2026-10-30 — Stress lab: keep the virtual-shadow instance index across frames (FG1b, PRD-773) — REJECT

- Where: `DrawCache::shadowInstanceIndices`, lattice-keyed (`PageAtlas::lattice`, `pageRangeOnLattice`); patch kept in
  `~/.cache/tmp-tn/stress-loop/lanes/fg1b-on-stack.patch`. Native red-green: a pan regrants the level and builds 0
  indices (`virtual_shadow_page_draws_only_its_instances` section c); 197 native cases pass.
- Result on the stack (rows #89-#92): CPU p95 17.79 → 18.04 ms vsync, 18.95 → 18.83 ms uncapped; p50 flat; GPU flat.
- Insight: the mechanism works, but the index build was not FG1's CPU p95 cost. Look for that cost elsewhere in the
  granting frames, and not in the per-level index.
- Revisit when: a per-stage p95 split (PRD-771 meters at p95) names the granting-frame stage that grew with FG1.

### 2026-10-30 — Stress lab: unchanged instanced draws skip the per-frame copy and compare (TR1 + TR1b, PRD-774) — KEEP

- Where: `Renderer::renderPrepared` stable per-draw slots plus a stamp (store epoch, writes, version, count and a
  never-reused `BufferStore::id()`); the stamp commits only after the upload returns Ok. Counter
  `lastFrame().instanceCopies`.
- Result on the stack (rows #85-#88): uncapped CPU frame p50 −4.9% and −7.6%, p95 18.13 → 17.64 ms, GPU p95
  7.52 → 7.39 ms; vsync −2.5% and −3.7%. Upload bytes 3.32 → 2.10 MB a frame. Opus judge NEUTRAL.
- Insight: the stress lab's 14,260 static instances are user `InstancedMesh` batches, not the auto-batcher, so the
  copy sat in `renderPrepared`. TR1 alone (stable slots) moved bytes but not time; skipping the unchanged draw is
  the part that pays.
- Risk: a game that edits `instanceMatrix.array` without `needsUpdate` no longer sees the edit, which matches
  three's own rule.

### 2026-10-30 — Stress lab: image pixels cross into the engine as bytes, not boxed numbers (FL1, PRD-770) — KEEP

- Where: `packages/three-native/src/browser-backend.ts` `toEngine`: a `Uint8ClampedArray` (an image's `getImageData`
  pixels) now takes the typed-array fast path; `setImageBytes` in C++ already accepted it.
- Result (rows #95-#96, vsync): stress-lab `loadMs` 1550 → 542 and 1490 → 501 ms (−65%, both pairs), below vanilla
  three's 548.5 ms; CPU frame p50 +0.5% (inside noise). Red-green spec in `browser-backend-coverage.spec.ts`.
- Insight: one 4096×2048 sky crossed as 33.5 M boxed numbers, written as 268 MB of float64: 1.56 s of a 1.98 s load
  window. The rest of the scene built in 276 ms. Profile the load window before you suspect the scene build.
- Next: FL2, the same image is read back twice through an `OffscreenCanvas` (about 180 ms).

### 2026-10-31 — Stress lab: a slow frame adds at most 1/20 s of simulated time (core FixedStepLoop) — KEEP

- Where: `packages/core/src/loop.ts` `FixedStepLoop`, `maxPhysicsDeltaTime` (default 1/20 s, after Unreal's
  `MaxPhysicsDeltaTime` 1/30, UE 5.8.3 `PhysicsSettings.cpp:22`, `PhysLevel.cpp:212`). Commit 24c5fe53a.
- Cause: from load 1 to load 4 (4x bodies) the physics step grew x24 and the frame fell to 12 fps, because each slow
  frame ran up to 5 whole game updates to catch up, which made the next frame slower still. Profile
  `lanes/prof-ramp/l1.json`, `l4.json`.
- Result at load 4, plain sun, fair ABBA against vanilla three.js (rows #128-#131): vsync 20.07 fps against 16.17,
  presented p95 66.7 against 83.3 ms; uncapped 20.03 against 16.00 fps, p95 65.6 against 82.2 ms. Before the
  clamp, ThreeNative read 15.79 fps and p95 100 ms at load 4 vsync (row #119), behind vanilla.
- Insight: under overload a fixed-step loop must slow the simulation, not catch it up; the catch-up is a spiral.
  1/30 s broke the 30 fps determinism spec (a 34 ms frame dropped a tick), so the default keeps 1/20 s.
- Risk: an overloaded game now runs its simulation slower than wall time (as Unreal does). Vanilla still catches up
  with up to 4 Rapier steps, so the two compare frames delivered, not simulated seconds. Override:
  `maxPhysicsDeltaTime: Infinity`.
- Ramp against vanilla three.js, fair ABBA, plain sun: load 2 vsync 54.3 against 35.3 fps, uncapped 53.2 against
  37.8 (rows #145-#148); load 8 vsync 9.65 against 7.6 fps, uncapped 9.5 against 7.9 (rows #149-#152).
  ThreeNative leads at every load from 2 to 8. Against develop at load 4: vsync 19.1-19.6 against 17.1 fps
  (+12-15%), uncapped 20.1 against 19.2-19.9 (+1-5%, inside noise) (rows #141-#144).
- Open: ThreeNative update p50 is still 28 ms against vanilla's 13 ms at load 4, and GPU p95 is 7.5 against 4.2 ms
  at load 2, 21-24 against 14 ms at load 4 and 44 against 21 ms at load 8.

### 2026-11-02 — Stress lab: three 0.187 (#597) against its merge base: no regression

- Measured at PR head 4f0a79fad (Wasm c49dffb0a349) against merge base b0e1b9ebc (three 0.185.1, Wasm 497f863a1266),
  fair ABBA, uncapped, loaded host (peak 8-13). The PR has since moved to 202ff22c7, which was not measured.
- VSM (rows #158-#159): 55.8 against 57.3 fps, CPU p50 16.63 against 16.37 ms. Plain sun (rows #166-#167):
  88.2 against 89.6 fps, CPU p50 10.77 against 10.63 ms. Pairs disagree: inside the noise. No regression.
- GPU p50 is lower in all four pairs: 6.38 and 6.42 against 5.80 and 5.70 ms (VSM), 4.97 and 4.94 against 4.49 and
  4.49 ms (plain sun), about 9-10%. GPU p95 is mixed. Same draws and triangles. The cause is unverified.
- Risk: a game generated earlier fails `tsc` against 0.187 types at `src/render/temporalAAFrame.ts:40` and
  `temporalResolveDepth.ts:141`. Vite still serves it. #597 changes both files in its templates.

### 2026-11-02 — Stress lab: the load gate, A/A noise and the first Unreal uncapped rows

- The old gate (start under 4, void above 6) was never calibrated. It starved the loop for hours on a 24-thread host
  where the stress page alone adds about 6. It is now 12 and 18 (owner order), and still not calibrated.
- A/A at load 10-12: 50.4-59.4 fps, CPU p50 15.6-18.4 ms. That band settles engine gaps, not a 3% lever. Compare
  only inside one window, and use a control: vanilla lost the same share as ThreeNative (-21% and -23%) under load.
- Unreal uncapped (rows #162-#163): 68.8-70.0 fps, presented p95 18.8 ms, frame p50 13.0-13.4 ms, GPU p95 13.3-16.6 ms.
  ThreeNative VSM: 48-57 fps, presented p95 33 ms, CPU p50 16-19 ms, GPU p95 8 ms. ThreeNative loses on CPU only.
- FG2 (VSM depth band from the level, not the casters): open. Laptop median shadow draws 715-741 against 89-105, but
  the desktop reads 9 on both arms, and no pair shows a frame-time gain. Judge NEUTRAL. A caster more than 200 m along
  the light would lose its top shadow, so a keep needs a guard.
- Traps: `fair` spawned through a forking browser wrapper leaves Brave alive, and it holds the laptop's GPU lock. A
  stress lab needs `tn-native-engine-web.mjs` beside the threads pair (`TN_WASM_ENGINE_MISSING`). `fair` also holds
  `build.lock` for its whole window, which starves a lane's build.

### 2026-11-02 — Stress lab: a calm host settles what load hid; FG2 not kept

- A/A at load peak 7-13, same lab, ABBA (`aacalm`, one window): 67.6 against 65.9 fps, CPU p50 13.78 against 14.26 ms,
  presented p95 30.9 against 31.7 ms. That is about 3%, against about 8% at sustained load 10-12. One window is a first
  band, not a calibration.
- FG2 (rows #172-#173): 65.0 against 66.1 fps, presented p95 31.8 against 31.6 ms, and the CPU p95 pairs disagree. Not
  kept: the lever exists to cut the presented tail, and the tail did not move. Revisit when a scene draws many casters
  per page on the desktop GPU: the laptop's 86% shadow draw cut does not appear here (9 on both arms).
- This corrects the entry above. On a calm host ThreeNative does not lose on CPU p50 alone: 66 fps against Unreal 69, but
  presented p95 31 ms against 19 ms. The tail is the larger gap. `?still` reads 20-23 ms, so camera motion drives it.
- Insight: PRD-775 Phase 1 read as noise at load 11 (rows #160-#161) and its CPU p95 gain is -10.6% and -11.8% at load
  peak 7 (rows #174-#175). Run a 3% lever only on a calm host.

### 2026-11-02 — Method: uncapped presented p95 read a rAF timestamp artifact — KEEP (measurement)

- With vsync off the rAF timestamp misreads a saturated main thread: stamps read 33.6, 18.5, 1.2 ms where the frames
  start 18.4, 18.5, 16.0 ms apart. Develop VSM read 32 ms and its real interval p95 is 21 ms. Vanilla read 30 ms and its
  real one is 19 ms. Plain sun reads about the same either way (13 and 14 ms).
- Unreal reports its real frame interval, so 35 of 100 score points compared unlike numbers. Uncapped `fair` rows now
  read frame starts, in the harness, for every browser arm. `rafStampP95Ms` keeps the old reading. Vsync rows do not
  change: there the stamp is right, and CPU p95 above 16.7 ms is a real 33 ms interval on a 60 Hz display.
- This corrects the previous entry: the tail is not 31 ms against 19 ms. It is 21 ms against 19 ms, and PRD-775 Phase 1
  reads 20.6 ms. The score moved by method: VSM 45 to 56, plain sun 63 to 75, vanilla to 60. The engine did not get faster.
- First window (rows #176-#179): VSM 63.8 fps, frame p95 21.2 ms, CPU p95 20.5 ms, GPU p95 7.3 ms. Unreal no Lumen 70.0,
  18.8, 18.3, 13.3. ThreeNative loses on fps, tail and CPU, and leads on GPU. The score reads a tie.
- Those Unreal rows ran at load peak 7-15. On a calmer host (rows #196-#197, peak 7-13): stock 74.8 fps, frame p95 16.8, CPU p50 10.2,
  CPU p95 13.0, GPU p95 14.3; no Lumen 82.8, 15.3, 10.5, 13.3, 13.0. Develop with FA1 (row #188): 65.8, 19.2, 14.5, 18.5, 6.9. The score
  reads 58 against 59 and 64. The gap is CPU, about 4 ms at p50 and 5 ms at p95. Rerun every rival when the host calms.
- Trap: `record_d10.py` records every file in `rows/`, so an uncapped rerun also adds the old vsync rows with a new date (#198-#199,
  removed). Delete the extra rows before you commit.
- A/A on the corrected metric (two windows, load peak 7 or less): mean-of-2 scores differ by 0.1-0.5 inside a window and
  by about 1 between windows, and single runs read 56.1-58.1. The dashboard reads a gap of 2 points or less as a tie.
- Load limits stay at 12 and 18 by owner order. Data so far: about 1% at peak 7 or less, about 3% at peak 13, about 8% at
  sustained load 10-12. Peak alone does not predict the noise.
- Revisit when: a display-side present timestamp is available on the web, which would check the frame-start reading.
- Insight: log every callback's start beside its timestamp before you trust a tail number. The 0-5 ms bin held as many
  frames as the 30 ms bin, and a real tail has no such partner.

### 2026-11-02 — Stress lab: from 32 rigs, each measures its animation rate one frame in four (FA1) — KEEP

- Where: `packages/core/src/render-camera-cull.ts`, `prepareAnimation` and `#holdRate`. A smaller scene measures every frame.
  A rig just shown measures at once. A nested rig or a stand-in keeps the full walk.
- Result, rows #180-#183, four pairs that agree, load peak 7 or less: 66.5 to 72.2 fps (+8.6%), CPU p50 14.1 to 13.1 ms, CPU p95
  19.4 to 17.9 ms, frame p95 19.9 to 18.5 ms. GPU p95, draws, triangles, uploads and bridge calls did not change.
- Recheck, because the same lab read 66 fps in a later window (rows from `fa1c`, `fa1d`, both arm orders, load peak 8 or less):
  63.1 to 67.5 fps (+7.0%), CPU p50 14.8 to 14.3 ms (-3.6%), CPU p95 20.8 to 17.8 ms (-14.6%), frame p95 22.0 to 18.5 ms. All 8 pairs
  across the four windows favor FA1. Both arms fell together between windows, so compare only inside one window.
- The first windows' p50 gain is near 1 ms against a 0.56 ms forecast from the profile's inclusive time. The extra is not attributed.
- Judge: Opus NEUTRAL on 12 stills. Motion is unverified: a still cannot show a rate change stepping. The red-green test bounds
  the lag: part measures over 4 frames fall from 160 to 40, and a new distance reaches every rig inside 4 frames.
- Insight: an earlier hunt filed this as "no lever" (FU7) because it sat outside that lane's phase. Re-profile the whole frame
  from a fresh tree, and read old "no lever" notes as "not in that lane".
- Stage table for the next lever, PRD-775 Phase 1 build, p50 and p95 frames: plan 3.6 and 5.2 (virtual pages 1.7 and 2.7), update
  2.3 and 4.3, JS before the engine 2.7 and 3.5 (bloom 0.9, auto exposure 0.7, local exposure 0.3), scene 2.8 and 3.3.
- Revisit when: a walker close-up shows a step at a rate change, or a game with 32 or more rigs reports one.

### 2026-11-02 — Stress lab: one rig's bone palette reaches the GPU once (FP1b) — KEEP

- What changed: `Renderer` shares palette copies by bytes, not by pointer. The crowd wrote 4 copies a rig: 2 primitives, main batch and
  shadow draw. Upload fell from 2304 to 841 KB a frame. The palette write fell from 1,996,800 to 499,200 bytes.
- Result against a rebuilt control in a lab of the same age (rows #212-217, both arm orders, load peak 5.6 or less, 4 of 4 pairs):
  fps 68.97 to 72.15 (+4.6%), frame p50 13.64 to 13.03 ms (matches the 0.5-0.64 ms forecast), frame p95 18.91 to 18.19 ms, presented
  p95 19.43 to 18.47 ms, GPU p95 7.38 to 7.36 ms. Native: 18 writes to 9, same pixel hash. Judge: Opus NEUTRAL on 16 shots. One orange
  prop differs in one AFTER closeup (`after-run1-2`) and not in the other. That difference is not explained.
- **First attempt, FP1, did nothing and still read +3.2% fps.** A dedupe by pointer left the write at 1,996,800 bytes, because
  `SkeletonUtils.clone` gives each primitive its own Skeleton. Rows #198-201 carry no lever. Read the byte count before the timing.
- **Two labs with the same bytes differ.** Same Wasm hash, same `src/`, same packages, ports 5783 and 5787: fps 67.47 and 68.97, frame
  p50 14.28 and 13.64 ms, GPU p95 6.91 and 7.38 ms, in all 4 runs of each. The cause is unknown; the old lab's dev server had run for
  2.5 hours. So the same-lab A/A band of about 1% does not cover two labs: compare arms from labs started the same way, or expect
  about 2% fps and 0.5 ms GPU p95 from the lab alone.
- FA1 compared two labs (rows from `fa1*`). Its +7-8% fps stays above that band, but a same-lab recheck has not run.
- Method trap: a control must fail closed. `git apply -R` with the wrong flags did nothing, and rows #206 and #210 ran the patched Wasm.
- Revisit when: a scene's batch palettes stop matching its shadow draws' bytes (placed primitives). The native case shows 9 copies
  for 8 rigs there, not 1.

### 2026-11-02 — Stress lab: a compute kernel finds its bindings with one graph walk (L2) — KEEP

- What changed: `graph::computeBindingNodes` keeps the kernel's storage and texture nodes in the node's memo. It replaces three walks per
  dispatch, at 13.5 dispatches a frame.
- Result, labs restarted cold together (rows #218-225, both arm orders, 7 of 8 pairs): fps 70.92 to 72.88 (+2.8%), frame p50 13.26 to
  12.95 ms (forecast 0.3), frame p95 18.46 to 18.14 ms. GPU and upload did not change. The first 4 pairs read 3 of 4, so the rule was set
  before the second window: 4 more pairs, keep at 6 of 8 with a mean past the 1% band.
- Closed by reading, not measured: a number fast path in the uniform sync setter (hunt L3). `uniformLanes` and `sameLanes` on one
  number are a few operations, so 1340 calls a frame cost far less than the 0.2-0.3 ms the hunt estimated. Most of the time is in the
  callbacks and the object scan. Revisit when: a profile shows the setter by name.

### 2026-11-02 — Stress lab: a clone keeps the skeleton its source meshes share (L4) — KEEP

- What changed: `cloneSkeleton` maps each source `Skeleton` to one copy. A rig with several primitives now updates its bones once a frame,
  not once per primitive.
- Result, labs restarted cold together (rows #226-233, both arm orders, 8 of 8 pairs): fps 72.96 to 76.03 (+4.2%), frame p50 12.86 to
  12.44 ms, frame p95 18.20 to 17.48 ms, presented p95 18.80 to 18.07 ms. GPU p95 did not change. Opus judge: NEUTRAL on 16 shots.
- Revisit when: a game mutates one clone's skeleton and expects its sibling primitives to keep their own copy. No shipped code does this,
  and the source already shares that skeleton.

### 2026-11-02 — Virtual shadows: a pan kept the mirrored page (bug, not a lever) — FIXED

- Symptom: dark roofs and wrong wall shapes in steps of 230-550 ms. Pan off in the same build removed all of them, so one A/B named the code.
- Cause: page keys counted along the view axes, which are -U and -V, so kept pages sat 2 x the shift away. Full redraws hide this.
- Method trap: a whole-frame step in a screencast is a state change, so line its time up with the engine's grants before theorizing.
- Open lever: level 0 still redraws all 256 pages in 51 of 53 grants, because the depth re-fit moves near and far by about 0.001 m.

### 2026-11-02 — Virtual shadows: a level holds its depth range while its casters fit (FG3) — KEEP on GPU p95, frame p95 rule missed

- What changed: a grant re-fits a level's depth range only when a caster leaves it or a re-fit would shrink it past 75%. A re-fit pads
  by the level's extent on each side.
- Result: pages drawn 91 to 12.6 per frame, level 0 full redraws 88 to 7 in about 20 s. One real-display pair, load 12-15: presented p95
  27.95 to 25.43 ms, GPU p95 7.75 to 6.78 ms. Opus judge: NEUTRAL.
- 8 real-display pairs (rows #244-259, both arm orders, load peak 9-15): GPU p95 7.51 to 6.75 ms in 8 of 8, frame p95 22.19 to 21.60 ms in 5 of
  8, presented p95 23.34 to 22.71 ms in 5 of 8, fps 60.11 to 60.25. The rule set before the run asked frame p95 in 6 of 8, and this missed by one
  pair. All 3 losses ran the FG3 arm at the higher load. Kept anyway on the 8 of 8 GPU win and no worse mean: a decision past the rule, not a pass.
- Quiet laptop, Intel GPU, load peak 3.7-4.8 (3 full pairs, not in the ledger): frame p95 24.35 to 20.75 ms in 3 of 3, fps 61.38 to 62.73 in 3 of 3.
  The revert condition set before reading this was a worse mean frame p95, and it did not fire.
- Why a 2% pad was not enough: panning along V slides the ground's depth band by about 0.9 m per metre, so 41 pages per frame stayed.
- Method trap: desktop monitors asleep stop the browser opening its DevTools port, and a private Xvfb under the wrapper does too. Check
  `/sys/class/drm/card1-*/status` before a window. Page counts under Xvfb on the real GPU stay valid; timing there is not a verdict.
- Revisit when: a scene's casters span far more depth than its window (a high flyer), which re-fits and redraws the level each time.

### 2026-11-02 — Virtual shadows: bone lookups take no lock, one shadow copy per draw (L5), and mover pages share one row plan (L6) — KEEP

- L5 (`de7584e47`): `Skeleton::bone(i)` reads a cached raw pointer, not a `weak_ptr::lock`. A shadow copy of a draw is made once and moved,
  not copied twice. Bone reach bounds inline min and max.
- L6 (`474232822`): every mover page of a light draws the same moving casters, so the first mover page plans the rows and the others reuse
  them. Only the camera differs, and that is a per-pass uniform. Test: rows built 6 of 6 to 2 of 6, pixel hash the same.
- Stack window, FG3 against L5+L6, labs restarted cold together (rows #267-280, 6 valid pairs, both arm orders, load peak 9-18): fps 53.3 to
  59.0 (+10.7%, 5 of 6), frame p50 17.82 to 15.55 ms, presented p95 26.87 to 24.40 ms (5 of 6), GPU p95 7.17 to 6.71 ms (4 of 6).
- Score after the stack (rows #284-288): VSM 54 against Unreal 56 without Lumen and 52 stock, both ties. Unreal fps is still higher, 72.4.
- Opus judge (fresh, read-only, 4 poses x 2-3 runs per arm plus 2 startup recordings per arm, NVIDIA Turing, headed): NEUTRAL on every
  pair. Pixel differences sit at walker limbs and match the run-to-run noise inside one arm (108-134 px).
- Method trap: FG3 left `native_engine_vsm_atlas` red because only the render database cases ran. Run `ctest -L native-engine` before a commit.
- Method trap: a holdout runner passed its assertions at 1 Hz with monitors asleep. Pass or fail cannot see that, only fps can: refuse a run
  when `/sys/class/drm/card1-*/status` shows no `connected`.
- Revisit when: a game changes the bone list of a live skeleton (the raw pointers then need a rebuild), or a light has mover pages with
  different caster sets.

### 2026-11-04 — Strata forest load: a model's images decode across the job pool, and the web pool starts with the renderer — KEEP

- Where: `packages/runtime-native/src/engine/assets/gltf/loader.cpp` `predecodeImages` (reads bytes on the loading thread, decodes on
  `JobPool`), `uriImageKey` (8-byte words, once per image per load), and `src/engine/wasm/web_host.cpp` `tnw_web_init` (starts the pool).
- Cause: the forest loads 52 licensed 2048 px PNG atlases (822 MB of RGBA) through `stb_image`, one after another on the web's main
  thread. The pre-decode alone did nothing: the web pool started on its first job, and each pthread needs main-thread turns to start, so
  the workers joined only after the load's long tasks (probe: `wallMs` equal to the item sum on 10 of 12 models).
- Result, paired on one tree with only the threaded Wasm swapped (forest, headed WebGPU, 2 runs per arm): glTF `load()` total 5877, 5755
  to 2988, 2848 ms; glTF long frames 7.4, 7.0 to 4.4, 4.1 s; time to ready 20.8, 21.3 to 18.0, 17.6 s. Pixels are the same decode.
- Test: `gltf_hierarchy_test` "a model's two images decode on the job pool" (0 pool items before, 2 after).
- Revisit when: a single model holds most of the images (the pool then has nothing to share), or the per-model decode wall (about 150 ms
  for one 2048 px PNG in Wasm) matters. The next step there is GPU-compressed textures that the web engine reads without a decode.

### 2026-11-04 — Strata forest boot: `ctx.raycast` honours an object's own `raycast`, so decoration never builds a picking tree — KEEP

- Where: `packages/core/src/picking.ts` `ownsRaycast` (used by `#collect`, `#testBatched` and `#hitTest`), and the forest collar in
  `examples/strata-terrain-preview/src/render/terrain.ts` (`horizon.raycast = () => undefined`).
- Cause: the player's ground-contact ray targets the terrain mesh, which holds the decorative horizon collar (786K triangles) as a
  child. `ScenePicker` built a MeshBVH for every mesh it reached and called `object.raycast` only for a mesh it could not build a tree
  for, so three's standard opt-out (an instance `raycast`, honoured by a stock `Raycaster` and by three-mesh-bvh) did nothing.
- Result (forest, headed WebGPU, NVIDIA Turing): the afterPhysics hook that holds the contact ray went from 1273 ms to 179 ms on its
  first frame; the 165 ms left is the walkable terrain's own tree (131K triangles). Time to ready did not move (15.7, 16.9 s).
- Test: `picking.spec.ts` "honours a mesh's own no-op raycast without building its tree"; `prop-surfaces.spec.ts` "keeps the
  decorative horizon collar out of ground rays".
- Revisit when: the 165 ms terrain tree matters. The field is a heightfield, so a grid walk answers the same ray with no tree.

### 2026-11-04 — Strata forest walk: materials that differ only in their maps share one program — KEEP

- Where: `packages/runtime-native/src/engine/shader/graph/graph.cpp` `serialName` (now also `nodeMapT<ident>`) and
  `Renderer::equalStages` in `renderer.cpp`, which renames the copied program's `graphTextureLabels` to the new material's maps.
- Cause: each streamed spruce, grass and fern batch samples its own textures. The canonical key kept the texture names, so
  `equalStages` missed and `Renderer::program` generated the whole shader again (5-8 ms a program), only to land on WGSL text that
  already existed (`positionalGraphTextures`). Counters hid it: `compiles` stayed 0 and only `textLookups` moved. A temporary
  timer around the program miss in the `CpuPlan` span found it.
- Result (forest, headed WebGPU, NVIDIA Turing, walk 10 s): program builds after reveal 6 -> 0; walk worst frame 33-60 ms ->
  16.76 ms, frames over 20 ms 2-5 -> 0. Visual judge NEUTRAL.
- Test: `render_database_test.cpp` `maps_share_one_pipeline` asserts `equalProgramReuses() == 1`; its pixels prove each draw
  samples its own map.
- Revisit when: the 360-degree turn still shows 1-2 frames over 50 ms. Those are first-time programs for one species and LOD
  level (the level is a baked constant in `worldLodMaterial`'s mask) plus a GPU-process stall from a synchronous shadow-depth
  pipeline (`renderer.cpp` shadow paths call `pipelines_->get`).

### 2026-11-04 — Strata forest turn: far needle cards thinned at equal area, LOD level as a uniform — KEEP

- Where: `packages/core/src/card-lod.ts` `thinCards` (new export) used by the forest's far spruce level
  (`examples/strata-terrain-preview/src/render/pack.ts`, `FAR_NEEDLE_TRIANGLES`), and
  `worldLodMaterial` in `packages/core/src/render/world-impostor-surface.ts` (level and gate distances are uniforms).
- Cause: in a 360-degree turn one view sector drew 21-23 M main-pass triangles (8 M at spawn) and GPU frames
  reached 18.3 ms. Hiding the far needle cards measured the ceiling: 8.7 M triangles, 5 ms of GPU. No simplifier
  reduces disconnected cards, so they stayed at full count to the horizon (no impostor bake on the Wasm engine).
  Separately, `worldLodMaterial` baked the level as constants, so each level of a species was its own program and
  pipeline, compiled the frame it first came into view.
- Result (forest, headed WebGPU, NVIDIA Turing, two runs): turn GPU peak 18.28 -> 15.93 / 15.47 ms, turn frames
  over 20 ms 6 -> 1 / 1, pipeline compiles in the turn 4 -> 0, compiles at reveal 59 -> 47. Visual judge NEUTRAL
  (far crowns slightly lumpier at 3x zoom only).
- Test: `card-lod.spec.ts` (count, equal area, centre-scaled cards, determinism, fail-closed inputs);
  `world-impostor-surface.spec.ts` asserts both levels build one comparison structure with the level as a uniform.
- Revisit when: the last turn hitch is a CPU plan spike (planDraws ~10 ms + planVirtualPages ~7 ms in one frame), and
  far trees hidden behind near crowns still draw: the GPU scene's Hi-Z test only measures (`TN_OCCLUSION=measure`)
  and the forest runs `gpuScene: false`. Real occlusion culling is the next GPU lever.

### 2026-11-04 — Every added program: positional WGSL renames copy text in chunks — KEEP

- Where: `positionalGraphTextures` and `positionalSerialNames` in `packages/runtime-native/src/engine/shader/package.cpp`,
  which `Renderer::add` runs on every program, including each equal-structure copy a streamed batch makes.
- Cause: both passes copied the 120-140 KB fragment WGSL one character at a time: 1.5 + 2.9 ms per program in Wasm
  (a temporary timer split `add()`: layouts 0.1 ms). A forest walk copied three programs in one frame, so `planDraws`
  hit 14.6-15.3 ms and the frame missed vsync. `std::string::find` alone did not help: WGSL is dense in `n`, the
  prefixes' first letter, so the passes now skip with a Boyer-Moore-Horspool searcher and append the text between names.
- Result (forest, headed WebGPU, NVIDIA Turing, two runs): walk `planDraws` peak 14.6-15.3 -> 3.0 ms, walk CPU p95 peak
  28-32 -> 20 ms, turn frames over 20 ms 1 -> 1 / 0, pre-reveal frame `wasmPlan` 1368 -> 910 ms. Native: 16.8 MB of text
  230 -> 26 ms.
- Test: `shader_package_test.cpp` `positional_renames`: exact output on the edge cases, and a time bound against a plain
  copy (30x a copy + 10 ms) that the character loop fails at 230 ms.
- Revisit when: the walk's steady CPU frame (jsBefore ~4.5 ms + planShadowLists ~4.4 ms + planVirtualPages ~2.5 ms +
  encode ~2.7 ms) sits near 17 ms, so any extra work tips a frame over vsync.

### 2026-11-04 — Strata forest load: pipelines compile off the queue while the loading cover holds — KEEP

- Where: `tnw_web_set_presentation_hold` and field 72 in `packages/runtime-native/src/engine/wasm/web_host.cpp`,
  `PipelineCache::pending` in `packages/runtime-native/src/engine/renderer/pipeline_cache.h`.
- Cause: the Wasm host turned `deferUncompiledDraws` on only at the reveal, so every held loading frame compiled its
  missing pipelines synchronously in the draw, one after another: the frame before the reveal spent 865-905 ms in
  `wasmPlan`. Now deferral starts with the hold (Unreal's DelayUntilPSOPrecached), Chrome compiles them in parallel, and
  field 72 (`shadowInputsReady`) stays false while a compile is pending, so the cover never reveals a skipped draw. Core's
  3 s `TN_STARTUP_IMAGE_TIMEOUT` still caps the wait.
- Result (forest, headed WebGPU, NVIDIA Turing, paired A/B, two runs per arm, alternating): time to ready 14.65/14.63 ->
  13.77/13.61 s, pre-reveal `wasmPlan` peak 865/905 -> 384/396 ms, no image timeout, compiles 47 -> 46. The GPU wait after
  it (`hostGap` peak about 1.0 s) did not move.
- Test: `renderer_caches_test.cpp` `deferred_draw` asserts `pending()` is 1 while the compile runs and 0 once it lands.
- Revisit when: the pre-reveal `hostGap` (about 1 s of Chrome GPU-process work) is the load's largest piece; shadow-depth
  draws still compile in the draw (`pipelines_->get` in the shadow build) and the VSM page cache needs an invalidation
  when a caster's pipeline lands before they can defer.

### 2026-11-04 — Strata forest idle and walk: a 33 ms present every 256 frames — PARKED

- Symptom: one frame presents at 33 ms every 4.28 s (256 frames at 60 Hz), at idle and in the walk; it is every walk and
  idle hitch left. The frame's CPU (under 10 ms) and GPU timestamps (under 11 ms) are normal.
- Ruled out, each measured: the main thread (a MessageChannel ticker saw no task over 5 ms around it), GPU headroom
  (render scale 0.5 halved GPU 10.6 -> 5.2 ms, same beat), the page's WebGPU calls (a per-frame census of every
  `GPU*` prototype call showed nothing unusual before it), the renderer's 256-plan instance-slot sweep (a probe: no
  clear, 0 copies), the shadow build (a probe: 0.3 ms per frame, not the 4.4 ms an earlier entry estimated). The walk's
  CPU frame measures 7.7 ms mean, 9.8 ms p95. A plain 2D canvas on the same tab stalled once in 12 s, not three times.
- Revisit when: a quiet lane (no other GPU client: the desktop shares the GPU with KWin, a second browser and a CUDA
  process) or a Chrome GPU-process trace can catch one; a 5 s DevTools trace started a fresh phase and caught none.

### 2026-11-11 — Walking crowd and forest world (PRD-878, PRD-879): the frame fell 16%, the crowd cost 11% — KEEP

- What held, `?stress` fair window `fwfinal` (ABBA, mean of 2 runs, 0 void, RTX 2080, ledger rows 376-381): frame p50 9.22 -> 7.75 ms,
  p95 11.50 -> 10.60, GPU upload 1,191 -> 638 KB a frame, `planVirtualPages` 1.20-1.26 -> 0.79-0.89 ms. The forest walk
  `WorldCells.update` fell from 6.7 to about 3.5 ms in the first lane, and the playtest exits 0 three times. Judges NEUTRAL.
- The crowd cost fell only 4.16 -> 3.70 ms: the whole-frame win came mostly from rows the `&noCrowd` arm shares (engine JS,
  world, startup program builds). Read the `&noCrowd` arm before crediting a crowd cut.
- The largest crowd row after the cuts is the lab's own `update` (+1.42 ms, `AnimationPlayer.update` per walker, game
  scripting). A bar measured as `?stress` minus `&noCrowd` charges the game's script to the engine; name the stage.
- A cache keyed on a version must prove every writer bumps it. `Material::version()` misses plain native writes and aliased
  colour writes, so a `materialSignature` cache on it would freeze draws (stopped, not built). An `onBeforeRender` callback
  rewrote a material after `refresh()` stamped the draw, so the shadow row kept the old depth program for a frame (fixed,
  red-green `native_engine_shadow_row_follows_on_before_render`).
- Test traps that cost hours: the default native build leaves test executables stale ("unknown case" or a pass on old code), so
  build every test target by name under bash (a zsh variable passes one word) and run the whole `ctest -L native-engine` label.
  A fair window refuses to run while another job holds the GPU above 10%; wait for it, and discard figures taken under load.
- Revisit when: PRD-881 (engine stages of the crowd) or PRD-882 (the drain and the desktop forest) lands.

### 2026-11-20 — Stress-lab & instanced foliage/rocks (`selectInstancedLods`): per-partition dirty tracking, cached world spheres, and uniform skips — KEEP

- Where: `packages/runtime-native/src/engine/renderer/lod/instanced_lod.h` and `instanced_lod.cpp` (`selectInstancedLods`, shared by `InstancedBatch` and `@threenative/core`'s `__tnInstancedLodUpdate`); regression tests in `packages/runtime-native/tests/native-engine/abi_test.cpp` (`native_engine_abi_instanced_lod_partial_partition`) and `packages/runtime-native/tests/native-engine/projection/instanced_batch_test.cpp` (`partial_partition_update`), plus `scripts/stress-dashboard.mjs` adding `?stress&extended` dashboard support.
- Cause: `selectInstancedLods` re-read all 14,000+ instance matrices, recomputed world spheres and `conservativeViewDepth` (unused on authored batches) every frame, and — whenever even one partition straddling `FAR_LOD` changed an instance's level — cleared and repacked **all** children across every spatial partition, bumping `instanceMatrix->version()` on clean forest/rock partitions and invalidating VSM shadow pages across the entire static scene (`~1,456` shadow draws on `?stress&systems`). Separately, child property sync (`layers`, `castShadow`, `receiveShadow`) ran unconditionally every frame.
- Fix: Partition source instances once per topology change, cache per-instance world spheres + per-partition center AABBs, compute `conservativeViewDepth` / `maxScale` only on `chainErrors` batches, skip uniform partitions (`levelMin == levelMax && !dirty && partitionUniformLevel == levelMin`) in O(1), scan per-partition matrix/color byte diffs before overwriting history so in-place mutations dirty only affected partitions, and repack (`memcpy` for `F32`) + bump `instanceMatrix`/`instanceColor` versions and `computeBoundingSphere()` on dirty partitions only. Guard child metadata copies on actual change.
- Result (headless RTX 2080 WebGPU, COOP/COEP threaded Wasm `3db8b53c345c` vs `fa513073448d`, interleaved ABBA mean of 2 runs/arm, `0` errors; `stress:loop fair` not appended to `ledger.json` because external desktop processes held GPU util above 10%):
  - `?stress&systems`: FPS `31.58 -> 72.03` (**+128%**), `frameP50Ms` `30.68 -> 13.19 ms` (**-57.0%**), `frameP95Ms` `41.09 -> 19.48 ms`, `renderP50Ms` `23.48 -> 9.20 ms`, `updateP50Ms` `7.08 -> 3.88 ms`, `gpuP50Ms` `9.21 -> 4.92 ms`, `shadowDraws` `1455.5 -> 342.0` (**-76.5%**), `jsBefore` `10.84 -> 1.54 ms` (**-85.8%**), `wasmPlan` `7.36 -> 3.50 ms` (`planVirtualPages` `3.49 -> 0.81 ms`), `wasmEncode` `0.84 -> 0.45 ms`; `rowcost-sm` `J3 instanced LOD` busy share fell from `27.01%` to `1.43%`.
  - `?stress&systems&extended`: FPS `20.16 -> 31.06` (**+54.1%**), `frameP50Ms` `47.89 -> 30.43 ms`, `gpuP50Ms` `11.58 -> 7.12 ms`, `shadowDraws` `5583.5 -> 4291.5`, `gpuUploadKbP50` `8276.5 -> 6485.2 KB`, `jsBefore` `10.48 -> 1.69 ms`.
  - Plain `?stress`: FPS `135.01 -> 139.81`, `frameP50Ms` `6.92 -> 6.67 ms`, `main/shadow` draws `57/15 -> 57/15` (no regression).
  - Real-game holdout (`stress-lab?play`, ABBA): FPS `318.47/327.87 -> 326.80/318.47`, `main/shadow` draws `40/12 -> 40/12`, `0` errors.
- Tests & Visual Judge: `ctest -L native-engine` **309/309** passed; `vitest` (`instanced-batch.spec.ts` + `wasm-size-budget.spec.ts`) **24/24** passed; `web-engine-stamp.mjs --check` passed. Independent research visual judge on 8 headed `nvidia/turing` WebGPU captures (`?stress&systems&still` and `?stress&systems&freezeAt=5&noProps`, 2 runs/arm) returned **NEUTRAL** across every pair and overall. (Note: with `lod-prop.glb` enabled, `resolutionScale: "auto"` already caused both `base` (`2.27M / 3.67M / 4.10M / 5.30M`) and `head` (`2.26M / 4.09M / 5.29M`) to land on different `ModelLod` rungs across runs due to initial frame-time / buffer-height differences.)
- Revisit when: `J4 posedBounds (GroundSnap)` is now the top CPU/bridge hotspot in `?stress&systems` (`11.63%` busy) and triggers a second bone-matrix walk across 7,800 bones; `?stress&systems&extended` spotlights/transparents/billboards/raycasting still cost `30.4 ms` / `4,292` shadow draws.

### 2026-11-21 — Stress-lab & grounded rigs (`GroundSnap.apply` / `__tnGroundSnapApply` + `Object3D::shiftWorldYInPlace`) — KEEP

- Where: `packages/runtime-native/src/engine/scene/object3d.h` and `object3d.cpp` (`Object3D::shiftWorldYInPlace`), `packages/runtime-native/src/engine/abi/bindings_scene.cpp` (`__tnGroundSnapApply`), `packages/three-native/api/native-registry.json`, `packages/three-native/src/browser-backend.ts` (`transformOnly`), `packages/core/src/{engine-hooks,pose-measure,grounding}.ts` (`GROUND_SNAP_APPLY_HOOK`, `groundSnapApplyNative`, `GroundSnap.apply`); regression tests in `packages/runtime-native/tests/native-engine/abi_test.cpp` (`native_engine_abi_ground_snap_apply`), `packages/core/__tests__/grounding-skinned-rig.spec.ts`, and `packages/core/__tests__/grounding.spec.ts`.
- Cause: `GroundSnap.apply` called `__tnSphereBounds`, computed the Y offset in JS, then wrote `group.position.y`, which invoked `markLocalTransformDirty()` on the group and marked descendant bones dirty—causing `Skeleton::poseVersion()` / `MatrixWorldPass` to re-walk the 7,800-bone crowd on the render pass and forcing extra bridge crossings per walker.
- Fix: Added `Object3D::shiftWorldYInPlace(double dy, Object3D* alreadyWalkedDescendant)` and `__tnGroundSnapApply(group, surfaceY, dt, maxRate, enabled, biasY)` to measure attached sphere bounds, clamp the grounding delta, and shift `group` plus all descendants' `matrixWorld` Y elements directly while keeping parent revisions aligned and avoiding `localTransformWritten()` on descendants (preserving `Skeleton::poseVersion()`). Registered `__tnGroundSnapApply` in `transformOnly` so bridge caches survive grounding.
- Result (quiet headless RTX 2080 WebGPU, `threads-wasm=6bf327512611` vs `origin/develop` `fa513073448d`, interleaved ABBA mean of 2 runs/arm, `0` errors; cumulative Lever 1 + Lever 2):
  - `?stress&systems`: FPS `37.86 -> 77.57` (**+104.9%**, up from Lever 1's `72.03`), `frameP50Ms` `25.93 -> 12.28 ms` (**-52.6%**), `frameP95Ms` `30.45 -> 19.56 ms`, `updateP50Ms` `5.50 -> 3.24 ms` (**-41.1%**), `renderP50Ms` `20.63 -> 8.96 ms`, `gpuP50Ms` `6.71 -> 4.88 ms`, `shadowDraws` `1447.0 -> 332.5` (-77.0%), `bridgeCrossingsP50` `518.5 -> 168.0` (**-67.6%** vs base; Lever 1 was `283.0`), `jsBefore` `10.06 -> 1.52 ms`, `wasmPlan` `6.46 -> 3.46 ms`; `rowcost-sm` `J4 posedBounds (GroundSnap)` dropped from `11.00%` busy to **`0.000 ms/f` (`0.00%` busy)** across all 3 stress scenes.
  - `?stress&systems&extended`: FPS `20.71 -> 33.81` (**+63.3%**), `frameP50Ms` `46.30 -> 28.55 ms` (**-38.3%**), `updateP50Ms` `16.30 -> 10.85 ms`, `renderP50Ms` `29.78 -> 17.27 ms`, `gpuP50Ms` `10.84 -> 8.04 ms`, `shadowDraws` `5349.5 -> 3908.0`, `gpuUploadKbP50` `8207.8 -> 6728.4 KB`, `jsAllocKbP50` `1742.2 -> 0.0 KB`, `bridgeCrossingsP50` `3360.5 -> 2035.0` (Lever 1 was `2266.5`).
  - Plain `?stress`: FPS `139.64 -> 147.61`, `frameP50Ms` `6.49 -> 6.17 ms`, `main/shadow` draws `57/15 -> 57/15`, `bridgeCrossingsP50` `43 -> 43`.
  - Real-game holdout (`stress-lab?play`, ABBA): FPS `330.59 -> 326.28`, `frameP50Ms` `1.75 -> 1.65 ms`, `renderP50Ms` `1.46 -> 1.40 ms`, `0` errors.
- Tests & Visual Judge: `ctest -L native-engine` **310/310** passed; `tn-native-engine-registry-dump --check` passed; `web-engine-stamp.mjs --check` passed; Vitest passed (`engine-hooks` 3/3, `wasm-size-budget` 6/6, `grounding-skinned-rig` 6/6, `grounding` 6/6, `catalog-registry` 5/5, `browser-backend-coverage` + `bridge-crossings` + grounding suite 79/79). Independent read-only `research` visual judge on 4 paired sheets + 8 full-res headed `nvidia/turing` captures (`judge-still` and `judge-freeze5-noprops`, BEFORE/AFTER burned labels) returned **NEUTRAL** across both groups and overall.
- Revisit when: Wave 2 next targets `?stress&systems&extended` `SpotLight` frustum/distance culling & FM8 lamp shadow grouping (`shadowDraws 3,908`), `Billboard3D` (`120` walkers × ~10 crossings/tick), and remaining `wasmScene` / `wasmPlan` hotspots.

### 2026-11-21 — Lever 3: SpotLight/PointLight frustum culling, hoisted `lampBounds`, VSM caster reuse, auto-lamp pre-cull, and FM8 lamp shadow grouping (KEEP)
- Change: Updated `renderPrepared` in `packages/runtime-native/src/engine/renderer/renderer_frame.cpp` to (1) skip the auto-lamp receiver footprint scan when no `512x512` auto-lamp exists and otherwise collect camera-frustum-culled receivers once outside the light loop and pre-cull per `SpotLight` frustum, (2) hoist `lampBounds` computation once before the shadow-light loop—reusing VSM `casterRecords_` world bounds in O(1) when available—and cull `SpotLight` (`shadow.far` + `spotFrustum`) and `PointLight` (`shadow.far` + per-face `cubeFrustums[face]`) casters with stack-local thread-safe intersection helpers, and (3) enable FM8 instanced shadow-caster grouping for lamp passes while hashing grouped member pointers into `mapSignatures_` for conservative cache invalidation. Added `native_engine_spot_light_frustum_cull_and_grouping` in `packages/runtime-native/tests/native-engine/render_database_test.cpp` and `packages/runtime-native/cmake/NativeEngine.cmake`.
- Proof (`abba-l3b`, cumulative on `origin/develop` `fa513073448d`, WebGPU `nvidia/turing`, isolated, `0` errors):
  - `?stress&systems&extended`: FPS `20.41 -> 42.91` (`+110.2%`), `frameP50Ms` `47.76 -> 21.87 ms` (`-54.2%`), `p95` `52.48 -> 32.35`, `shadowDraws` `5944.0 -> 502.0` (`-91.6%`), `cross` `3363.0 -> 1067.0` (`-68.3%`), `planShadowLists` `4.86 -> 1.35 ms` (`-72.2%`), `wasmEncode` `3.25 -> 0.71 ms` (`-78.2%`), `gpuP50Ms` `9.36 -> 7.05 ms`.
  - `?stress&systems`: FPS `36.37 -> 70.18`, `frameP50Ms` `27.26 -> 13.43 ms`, `shadowDraws` `1447.0 -> 347.5`, `cross` `520.0 -> 168.0`.
  - `?stress`: FPS `126.83 -> 134.96`, `frameP50Ms` `7.15 -> 6.88 ms`.
  - `?play` holdout: FPS `329.51 -> 330.06`, `frameP50Ms` `1.79 -> 1.78 ms`, `ren` `1.50 -> 1.48 ms`.
  - Gates: `tn-native-engine-render-database-test` `9/9`, core `ctest -L native-engine` `310/310`, `wasm-size-budget.spec.ts` `6/6`, `web-engine-stamp.mjs --check` pass, Visual Judge (`3ed7e235`) `NEUTRAL`.
- Rejections / dead ends noted: Computing `virtualShadowBounds` inside the per-lamp loop re-scanned 960 skinned/instanced casters 4x (`planShadowLists` stayed `4.70 ms`); hoisting `lampBounds` once and reusing `casterRecords_` dropped `planShadowLists` to `1.35 ms`.
- Revisit when: Wave 2 next targets `Billboard3D` (`__tnBillboardFace`) and Wave 3 targets `dynamicBatch` / `Raycaster` / remaining `wasmPlan` (`6.00 ms`) & `wasmScene` hotspots.

### 2026-11-21 — Waves 2–4: Realistic Strata Forest & Extended Stress-Lab Sweep — KEEP

- Where (PR #708, `perf/stress-loop-campaign`, commits `fa3868e63..39d2e07d2` on top of Waves 1–3):
  - **Depth prepass & dead-RGB IR pruning (`prepass.h`, `renderer.cpp`, `renderer_frame.cpp`, `renderer_program.cpp`, `shader/ir.cpp`)**: masked depth prepass (`fa3868e63`) + two-tier solid prepass (`dc0563aa5`) + `alphaToCoverage` in `TN_PREPASS` (`fa685448a`) + bottom-up single-lane `Swizzle(Construct)` collapse in `Program::pruneDeadStatements` (`5bc10800f`) so alpha-only prepasses drop dead RGB texture samples.
  - **VSM & lamp shadows (`standard.cpp`, `lamp_resolution.h`, `renderer_frame.cpp`)**: skip VSM penumbra and PCF taps when `blockerCount == 0` (`8086cdd6a`), uniform VSM derivatives and tighter lamp shadow footprint bounds (`fa685448a`), single-pass Arvo transform in `DrawCache::virtualShadowBounds` (`8fb9e37a8`).
  - **Impostors & GPU dress (`packages/core/src/render/world-impostor-surface.ts`, `world-cell-render-gpu-dress.ts`)**: adaptive ray march steps & empty-hit skip (`a516fb3ce`), AABB ray-march clipping & wide LOD cache-key split (`a8faffdcf`), cut parallax march reads, derivative taps, and low-weight view fetches (`04c808a4c`), reuse idle view projections and widen far single-sample path (`de46e5ef1`).
  - **Bridge, C++ scene & WebGPU uploads (`billboard.ts`, `browser-attribute-sync.ts`, `browser-backend.ts`, `browser-tsl.ts`, `tsl-uniforms.ts`, `audio.ts`, `bindings_scene.cpp`, `object3d.cpp`, `raycaster.cpp`, `render_database.cpp`, `renderer_frame.cpp`, `flags.h`)**: single-call `__tnBillboardFace` (`23d251ae2`), in-place `attributeReadInto` and op-scoped `__tnRecords` sync (`c95978e82`), cached compute uniform read sets (`4a378f714`), reflection pass skip + coalesced dirty instance upload ranges + ground-snap/raycast caches (`dc0563aa5`), per-instance main frustum cull (`TN_INSTANCE_CULL`) + filtered `putNodes` + unconditional ground-snap fast walk (`5bc10800f`), and WebAudio listener/panner pose deduplication (`39d2e07d2`).
- Paired stress-lab ABBA (`nvidia/turing`, COOP/COEP threaded Wasm, `isolated: true`, `dpr: 1`, 2 runs/arm, `0` errors):
  - `?stress&strata`: FPS `22.55 -> 51.65` (`+129.0%`), `frameP50` `41.74 -> 16.82 ms`, `gpuP50` `8.83 -> 4.64 ms`, `shadowDraws` `86.0 -> 15.0`, bridge crossings `859 -> 79`, `jsBefore` `11.39 -> 1.50 ms`, `wasmScene` `11.97 -> 5.89 ms`, `wasmPlan` `6.87 -> 3.49 ms`.
  - `?stress&systems&extended`: FPS `18.86 -> 43.68` (`+131.6%`), `frameP50` `51.70 -> 20.76 ms`, `gpuP50` `13.10 -> 7.29 ms`, `shadowDraws` `4676.0 -> 484.5`, GPU upload `8138.5 -> 3498.4 KB`, bridge crossings `3362 -> 340`, `updateP50` `19.02 -> 6.18 ms`, `wasmPlan` `12.77 -> 6.13 ms`.
  - `?stress&systems`: FPS `32.20 -> 64.94` (`+101.7%`, clears 60 FPS), `frameP50` `29.18 -> 14.35 ms`, `gpuP50` `8.48 -> 5.14 ms`, `shadowDraws` `1445.0 -> 356.0`, bridge crossings `522 -> 168`, `jsBefore` `10.69 -> 1.62 ms`, `wasmPlan` `7.29 -> 3.93 ms`.
  - `?stress` control: FPS `125.50 -> 122.39`, `frameP50` `7.52 -> 7.67 ms`, `frameP95` `10.39 -> 9.92 ms`, `gpuP50` `4.66 -> 4.59 ms`.
  - `?play` holdout: FPS `323.12 -> 324.15`, `frameP50` `1.85 -> 1.67 ms`, `renderP50` `1.52 -> 1.42 ms`, `draws` `40/12 -> 40/12`.
- Real-game Strata Forest (`?world=forest`, `nvidia/turing`, `isolated: true`, `dpr: 1`, `0` errors) across the 5 deterministic fixed views:
  - `player-idle`: `29.91 -> 97.77 FPS` (`3.27x`), `gpuP50` `32.93 -> 9.68 ms`, `triM` `20.754 -> 7.823M`.
  - `meadow-close`: `22.84 -> 62.84 FPS` (`2.75x`), `gpuP50` `42.99 -> 15.43 ms`, `triM` `60.123 -> 21.979M`.
  - `overview`: `17.94 -> 70.29 FPS` (`3.92x`), `gpuP50` `52.28 -> 13.61 ms`, `triM` `30.178 -> 10.308M`.
  - `river`: `24.89 -> 77.72 FPS` (`3.12x`), `gpuP50` `39.76 -> 12.61 ms`, `triM` `45.367 -> 15.722M`.
  - `vista`: `18.14 -> 55.09 FPS` (`3.04x`), `gpuP50` `52.60 -> 17.19 ms`, `triM` `15.639 -> 12.826M`.
- Method trap on `player-walk`: `forest.world.json` extent ends at `minZ = -256` (99.5 m north of spawn `z = -156.5`). At `116 FPS` vs `28 FPS`, a 14 s wall-clock `ShiftLeft+KeyW` macro sprints past `minZ = -256` onto the un-grassed outer collar, so the wall-clock `player-walk` macro is excluded from apples-to-apples comparisons (`walk-diag` captures at `z = -172.3..-237.2` verified all ground grass/ferns/shrubs render normally inside the playable square).
- Gates & Visual Judge: targeted CTest `237/237`, touched TS Vitest `44/44`, `wasm-size-budget.spec.ts` `6/6`, `web-engine-stamp.mjs --check` pass, fresh Visual Judge (`9d774bdb`) `NEUTRAL` across all 7 scenes/poses (28 PNGs: `systems&still`, `strata&still`, and 5 deterministic Strata Forest poses).
- Revisit when: `vista` (`55.09 FPS`, `gpuP50 17.19 ms`, `wasmPlan 3.57 ms`), `stress&strata` (`51.65 FPS`, `wasmScene 5.89 ms`), and `stress&systems&extended` (`43.68 FPS`, `updateP50 6.18 ms`, `wasmPlan 6.13 ms`) target 60+ FPS uniformly, and when quiet-host `pnpm stress:loop fair` refreshes `docs/stress-loop/ledger.json`.

### 2026-11-24 — GPU virtual shadow pages (PRD-775): batched page records clip in hardware, not by fragment `discard` — KEEP

- Where (PR #732, commits `2d1eb70ef`, `df7234dde`, `a983d5b99`, `b572d48db`, `1bdb77d2c`): one depth pass per light draws GPU-culled (instance, page) records; the VSM stage reads the caster change set; the page table and physical pool live on the GPU. The fix that made it a keep: each record clips to its atlas slot with WebGPU `clip-distances` (`@builtin(clip_distances)`, planes `w±x`, `w±y`), so an unmasked batched depth pass has no fragment stage (`shader/standard.cpp` `applyVsmBatchedClip`, `renderer_program.cpp`, `renderer.cpp` requests the feature when the adapter has it).
- Trap: the first version clipped with a fragment `discard` (`vsmPageDiscard`). The remapped triangles still rasterized across other slots and `discard` turned off early depth, so GPU p95 rose on page-granting frames (`systems` `8.17 -> 36.77 ms` in one ABBA run) while the CPU plan got faster. Measure GPU p95 on granting frames, not only `wasmPlan`.
- Fair window (`stress-loop.mjs fair`, RTX 2080 Brave WebGPU, develop `5318dfefe` vs candidate, clean browser, ABBA, runs above load 18 void):
  - `?stress` uncapped (#395/#396): frame p50 `8.01 -> 7.52 ms`, p95 `11.40 -> 10.94 ms`, GPU p95 `5.23 -> 5.20 ms`, FPS `115.7 -> 120.8`.
  - `?stress&systems` uncapped, 6 windows (#397–#410): frame p50 better in 5 of 6 (`12.29/14.45/14.65/12.51/11.81/11.39 -> 11.14/12.76/12.06/11.29/11.19/11.85 ms`, mean `12.85 -> 11.72 ms`, `-8.8%`; #409/#410 `+4%`), frame p95 `-20%` to `-34%`, FPS `+1–30%`; GPU p95 mean `8.74 -> 8.49 ms`. Both arms spike above 9 ms in 4 of 11 valid runs, even at load 4; the `TN_VSM_GPU_PAGES=0` arm (#408/#411) reads `5.89/6.01 ms`. Keep rows #412 (`?stress`) and #413 (`systems`).
  - `?stress&systems` vsync (#391/#392): frame p50 `16.11 -> 14.77 ms`, GPU p95 `18.77 -> 13.03 ms`.
  - Shooter kit holdout, vsync (#393/#394): frame p50 `5.94 -> 5.78 ms`, GPU p95 `7.56 -> 7.72 ms`, 59.95 FPS both: no effect.
- Gates: `ctest -L native-engine` `669/669`; `vsm_batched_depth_clips_in_hardware` red-green; `virtual_shadow_pages_draw_from_gpu_rows` `0` differing pixels of `34,392` on both the clip and the `TN_VSM_CLIP_DISTANCES=0` discard arm; fresh visual judge `NEUTRAL` 8/8 (`prd-775-screenshots` `850b017f6`); threads Wasm `4,456,132` of `4,456,448` bytes.
- Method trap: on this shared host the tn-local CI pool voids most fair runs (load above 18); loop the fair window until it records rows. GPU p95 on `systems` is bimodal (about 5.6 ms or 9–18 ms per run) on both arms: 3 windows read as a regression that 6 windows and a flag-off arm disproved. Decide GPU p95 on 6+ windows. A web build has no `TN_*` env plumbing; patch the glue's empty `ENV` object (`var ENV={}`, minified `_n={}`) in a copied `dist` to A/B a flag.
- Revisit when: the web Wasm budget has only 316 bytes left; the next VSM change must pay for its bytes. A device without `clip-distances` keeps the discard arm and its granting-frame GPU cost.

### 2026-12-10 — GroundSnap: one whole-subtree compose per apply is slower than the measure plus the shift — REJECT

- Tried (`a9b2e438d9`, reverted by `83523ac6e7`): when the group carries every sphere node, `__tnGroundSnapApply` composed
  the subtree once with `updateWorldMatrix` per node, measured the spheres from those world matrices and shifted them
  without a second compose (`shiftWorldYInPlace(..., subtreeComposed)`).
- Result (`?stress&systems&extended`, named-Wasm CPU profiles, same lab, Brave on the RTX 2080): GroundSnap rose from
  10.1% to 14.4% of busy main-thread time (979 -> 1,405 ms per 10 s), and `composeShiftable` alone took 1,224 ms.
- Cause: the measure is not a second full compose. It composes only the sphere chains, in 3x4, from cached deferred
  TRS with a version check per bone and a leaf shortcut. `updateWorldMatrix` per node pays a 4x4 compose plus the dirty
  and revision bookkeeping on all 67 nodes. The commit's premise ("each bone composes three times") was wrong.
- Method: compare a component's share of busy time across two named-Wasm profiles before a fair window. A loaded host
  (load 30-45 here) makes the interleaved A/B useless for a 5% change. Shares also move with load: a later profile
  with no GroundSnap change put it at 12.9% (load 28-35), so a share move under about 3 points is noise. The C1
  verdict rests on the new function's own cost (`composeShiftable` 1,224 ms), not on the share move alone.
- Revisit when: the measure and the shift can share one 3x4 chain result bit-for-bit with the frame walk's compose.

### 2026-12-20 — ScriptW GroundSnap (`pose.mjs`): route through single-call native `__tnSphereBoundsBuild` + `__tnGroundSnapApply` — KEEP

- Where (`packages/runtime-native/spikes/scriptc/parts.ts`, `pose.mjs`, `__tests__/scriptw-stress.spec.ts`): `pose.mjs` previously stripped `groundSnapApplyNative` and forced `flushAnimationTicks()` + `this.model.updateWorldMatrix(true, true)` + JS `rawBounds` per grounded character per substep (~25,200 bone `matrixWorld` FFI reads/frame at `grounded: 120` and 3 catch-up substeps, invalidating deferred bone streams). Restored native envelope build (`__tnSphereBoundsBuild`, fallback `__tnSphereBoundsAttach`) + `__tnGroundSnapApply` on `Object3D`.
- Measured (`?stress&systems&extended&uncapped`, Native ScriptW `1280x720`, DPR 1, 21 layers, RTX 2080, quiet load `12.35`):
  - FPS: `9.74 -> 38.64` (w1/w2 `51.71`, w3 `38.64`), `updateP50Ms` `85.29 -> 6.02 ms` (`4.25 ms` w1), `frameP50Ms` `98.60 -> 19.17 ms`, `presentedP50Ms` `104.34 -> 25.42 ms`.
  - Lifting CPU starvation also ended GPU P-state downclocking (`nvidia-smi` confirmed RTX 2080 boosted to `P2 1545–1665 MHz`, `6800 MHz` mem): `gpuP50Ms` `27.83 -> 6.11 ms` (`gpuMainMs` `6.62 -> 1.71 ms`, `gpuShadowMs` `8.29 -> 1.73 ms`, `gpuOtherMs` `7.60 -> 2.55 ms`).
- Gates: `vitest run packages/runtime-native/__tests__/scriptw-stress.spec.ts` `14/14` passed; `JS_FREE_OK` package verified.
- Next bottleneck exposed: `renderP50Ms` stayed `12.94 ms` (vs V8 `1.85 ms`), plus remaining `updateP50Ms` (`6.02 ms` vs target `<= 2.5 ms`).

### 2026-12-20 — ScriptW Lever 2: Native `Billboard3D`, native `StaticWatch`, and HUD dirty-skip — KEEP

- Where (`packages/runtime-native/spikes/scriptc/parts.ts`, `player.mjs`, `stress.mjs`, `__tests__/scriptw-stress.spec.ts`):
  - Routed `Billboard3D.update()` (`120` walkers) through single-call `Object3D.__tnBillboardFace(camera, axis)`.
  - Replaced `instances.ts` `refreshStaticTransforms()` JS TRS polling (~`30,240` FFI property reads/frame across `720` frozen props every `KitRenderer.draw`) with `Object3D.__tnStaticWatch` / `__tnStaticRoots` / `__tnStaticChanged` dirty checks.
  - Added `lastHud` string change guard around `hudEncoder.encode(...)` + `playerHud(...)` so static HUD frames skip IPC encoding.
- Measured (`?stress&systems&extended&uncapped`, Native ScriptW `1280x720`, DPR 1, 21 layers, RTX 2080, quiet load `9.31 -> 7.18`):
  - `updateP50Ms` `6.02 -> 2.85 ms` (`w1: 2.71 ms`, `-52.7%`; `substepsP50: 2 -> 1`, `substepsMean: 1.55 -> 1`).
  - `renderP50Ms` `12.94 -> 7.41 ms` (`-42.7%` from cutting `720`-object `refreshStaticTransforms()` FFI scans + catch-up reduction), `frameP50Ms` `19.17 -> 10.37 ms`, `presentedP50Ms` `25.42 -> 16.94 ms`, `fps` `38.64 -> 59.92` (`w1/w2: 90.83 FPS`), `gpuP50Ms` `6.11 -> 5.85 ms`.
- Gates: `vitest run packages/runtime-native/__tests__/scriptw-stress.spec.ts` `15/15` passed; `JS_FREE_OK` package verified.
- Next bottleneck exposed: `renderP50Ms` (`7.41 ms`) and `presentedP50Ms - frameP50Ms` (`~6.6 ms` gap). Root-cause inspection of `packages/runtime-native/src/engine/renderer/render_target_pass.cpp:150-165` found `ExposurePass` parents `this.quad.mesh` inside `this.scene`, which disqualifies `encodeFastQuad()` (`quadMesh->parent != nullptr`) on ~29 offscreen `renderTarget` passes per frame.

### 2026-12-20 — ScriptW Lever 3A: Unparented `ExposurePass.offscreenQuad` for `encodeFastQuad()` — KEEP (exposed CPU/yield bottlenecks)

- Where (`packages/runtime-native/spikes/scriptc/kit-runtime.ts`, `__tests__/scriptw-stress.spec.ts`): Added an unparented `private readonly offscreenQuad = new QuadMesh(new NodeMaterial())` (never added to `this.scene`) and routed `ExposurePass` offscreen passes (`reuseWorld`, `passes`, `adapt`, `local`, `bloom`, `authored`) through `this.offscreenQuad` so `render_target_pass.cpp` hits `encodeFastQuad()`.
- Measured (`?stress&systems&extended&uncapped`, Native ScriptW `1280x720`, DPR 1, 21 layers, RTX 2080, quiet load `11.00 -> 9.91..10.53`, `lever3a-fastquad.json`):
  - `gpuP50Ms` `5.85 -> 5.77 ms` (`gpuMainMs: 1.70`, `gpuShadowMs: 1.68`, `gpuOtherMs: 2.53`); `TN_GPU_PASSES=1` confirmed all 32 `scene(seg2)` passes combined dropped to `0.672 ms` GPU.
  - `fps`: `43.92` (`w1/w2 62.54`, `presentedP50Ms: 21.77`, `frameP50Ms: 13.88`, `updateP50Ms: 4.17`, `renderP50Ms: 9.46`).
- Gates: `scriptw-stress.spec.ts` `16/16` passed; `JS_FREE_OK` (`sha256=73cde9380773`) verified; screenshot `lever3a-fastquad-scriptw.png` clean.
- Next bottleneck exposed: `renderP50Ms` (`9.46 ms`) still paid JS `PhysicsInterpolation`, closure-allocating `AnimationPlayer` ticks, and an unconditional `setTimeout(resolve, 0)` (~`1.07 ms` libuv timer sleep per frame in `lifecycle.ts`).

### 2026-12-20 — ScriptW Lever 3B: Native `PhysicsInterpolation`, zero-sleep `hostPendingWork` yield, batched `AnimationPlayer`, and `TN_DEBUG_PHASE_BREAKDOWN=1` — KEEP

- Where (`packages/runtime-native/spikes/scriptc/{parts.ts,kit.mjs,browser.ts,lifecycle.ts,player.mjs,audio.ts,run.mjs,rig.mjs,kit-runtime.ts,starter.mjs}`, `src/engine/player/scriptw_render.cpp`, `render.mjs`):
  - Exposed `__tnPoseWatch/__tnPoseReset/__tnPoseTick/__tnPoseBlend/__tnPoseRestore` on `Object3D` and moved `PhysicsInterpolation` (`300` bodies) to native C++ `poseHistoryOf(*owner)` without per-body `Vector3`/`Quaternion` JS mirrors; placed `ctx.scene.__tnUpdateMatrixWorld(false, true)` and `tslUpdateReferences` inside `ctx.interpolation.render(...)` (after `autoBatch` and `updateAudio`) to match V8's frame loop so blended poses recompose `matrixWorld` cleanly.
  - Replaced unconditional per-frame `setTimeout(resolve, 0)` at `lifecycle.ts:436` with `await Promise.resolve()` whenever `hostPendingWork()` (`hostTurnYield` + `windowTimers` + `armed`) is false.
  - Replaced per-walker `pendingTicks.push(() => ...)` closures in `rig.mjs` with flat parallel arrays and reusable typed buffers dispatching `playerAnimationTickBatch` for multi-rig flushes.
  - Added env-gated zero-overhead `TN_DEBUG_PHASE_BREAKDOWN=1` phase timers across `update`, `render`, and `present`.
- Measured (`?stress&systems&extended&uncapped`, Native ScriptW `1280x720`, DPR 1, 21 layers, RTX 2080):
  - Quiet `bench-extended.mjs` (`lever3b.json`, load `11.57 -> 9.01`): `w1/w2` `fps = 85.03` (`w3 = 57.21`, `substepsP50: 1`, `substepsMean: 1.05`), `presentedP50Ms: 16.85` (`-4.92 ms` vs Lever 3A), `frameP50Ms: 11.58`, `updateP50Ms: 3.35`, `renderP50Ms: 8.18`, `gpuP50Ms: 5.76`. (`TN_PLAYER_FRAME` logs confirmed `presentedMs - frameMs` dropped `~1.07 ms -> 0.011 ms`.)
  - 900-frame `TN_DEBUG_PHASE_BREAKDOWN=1` capture (`phase-after-3b.log`, load `6.40`): `TN_FRAME_BUDGET` `w1: 90.18 -> w2: 108.01 -> w3: 120.45 FPS` (`frame.mean = 8.29 ms`). Breakdown (`w1`, ms): `contact (playerDrawPost): p50 4.90 / mean 7.21`, `stepUpdate: p50 2.72 / mean 1.94`, `particles: p50 0.10 / mean 0.83`, `matrixWorld: 0.45`, `present: 0.42`, `aa: 0.24`, `bloom: 0.15`, `audio: 0.13`, `drawPrep: 0.10`, `finalRender: 0.09`, `autoBatch: 0.09`, `prepAnim: 0.08`, `meterPasses: 0.05`, `local: 0.05`, `tslRefs: 0.05`, `reuseWorld: 0.02`, `interp: 0.00`, `yieldTurn: 0.00`.
- Gates: all 6 ScriptW Vitest suites (`scriptw-{stress,lifecycle,rig-parity,desktop,particles,post-chain}.spec.ts`) `78/78` passed; `JS_FREE_OK` (`sha256=5b25ce8c0b8c`) verified; `lever3b-scriptw.png` and first frames `lever3b-frame0..2.png` visually clean.
- Next bottleneck exposed: `contact` (`playerDrawPost` -> `database.render` for the HDR world pass) accounts for `4.90 ms` P50 of `renderP50Ms`, `particles` averages `0.83 ms` (`12` unbatched `playerCompute` submits), plus redundant `playerDrawPost(..., 1)` SMAA target (`+2` full-res passes, `gpuP50Ms: 5.76 ms` vs `<= 5.4 ms`).
- Lever 3C (`playerSetPostGraph` SMAA on main renderer + `renderQuadTarget` with frozen `offscreenQuad` matrices + `playerComputeBatch` for particle emitters + `TN_CONTACT_SPLIT`, **KEEP**): on quiet RTX 2080 (`load1m=6.77`, `lever3c.json`), `w1/w2 fps=103.2` (from `85.03`), `w3 fps=72.36` (from `57.21`), `presentedP50Ms: 14.04 ms` (`-2.81 ms`), `frameP50Ms: 9.63 ms` (`-1.95 ms`), `updateP50Ms: 2.78 ms` (`-0.57 ms`), `renderP50Ms: 6.68 ms` (`-1.50 ms`), `gpuP50Ms: 5.80 ms` (`mainDraws: 73`, `shadowDraws: 110`). Visual check (`lever3c-scriptw.png`) verified clean SMAA edges and all 21 layers.
- `TN_CONTACT_SPLIT` inside `playerDrawPost` confirmed `lodMs=0.00 ms`, isolating `renderP50Ms` to `RenderDatabase::prepare` (`prepareMs`) + `RenderDatabase::render` / main-thread `wgpuQueueSubmit` (`encodeSubmitMs`) and synchronous `playerPresent` swap/poll blocking (`+4.41 ms` gap between `frameP50Ms` and `presentedP50Ms`). Next: wire `GpuThread` (`run.cpp` pattern) into `scriptw_render.cpp`.
- Lever 4A (`GpuThread` + `waitGpuThread()` in `scriptw_render.cpp`): standalone 1100-frame `TN_DEBUG_PHASE_BREAKDOWN=1` A/B (`task-2376`) proved `TN_GPU_THREAD=1` jumped steady-state throughput from `83.58 -> 116.68 FPS` (w2) and `102.70 -> 133.80 FPS` (w3, `frameP50=7.23 ms`, `prepareMs=1.06-1.33 ms`, `encodeSubmitMs=1.93-2.45 ms`). However, 3-window `bench-extended.mjs` still collapsed in w2/w3 (`97.47 -> 62.58 FPS`, `presentedP50=15.87 ms` vs `frameP50=11.79 ms`, `gpuP50=6.42 ms` under active desktop GPU apps), exposing the real `+4.1-4.4 ms` w2/w3 stall: `StressPanel.tsx` increments `· tick ${stressTick}` at 60 Hz after warmup, causing `native/css-ui` (Blitz + `vello_cpu`) to rasterize synchronously on the game thread inside `playerPresent()`.
- Lever 4A-2 (`CssHudWorker` `tn-hud` worker thread with batch coalescing, `TN_HUD_THREAD=0` and `backdrop-filter` fallbacks, and `flags.h` declarations for `TN_HUD_THREAD` / `TN_DEBUG_PHASE_BREAKDOWN`, **KEEP**): on RTX 2080 (`load1m=6.93`, background GPU utilization `59%` at launch, `lever4a2-hudthread.json`), w3 jumped **`62.58 -> 92.76 FPS`** (`+30.18 FPS`), `presentedP50Ms: 15.87 -> 10.34 ms` (`-5.53 ms`), `frameP50Ms: 9.60 ms`, `updateP50Ms: 2.73 ms`, `renderP50Ms: 7.06 ms`, `gpuP50Ms: 6.67 ms`. Back-to-back `TN_GPU_THREAD=0` (`lever4a2-nogputhread.json`) scored `91.07 FPS` (`presentedP50Ms: 10.75 ms`, `gpuP95Ms: 12.90 ms` vs `11.31 ms`), confirming `GpuThread` beats sync once the CSS UI stall is removed. Visual check (`lever4a2-scriptw.png`) and first frames (`frames4a2/{0,1,2}.png`) are clean. Next: Step 4B (reuse `ContactPass.output` in `BloomPass`, `HalfFloatType` `ExposurePass.input`, `matricesFresh`, `-O3`) and Step 4C (`RenderThread` encode offload).
- Lever 4B (`BloomPass` external input reuse of `ContactPass.output`, `HalfFloatType` `ExposurePass.input`, `matricesFresh` duplicate `updateMatrixWorld` skip, and `-O3` for `scriptw_render.cpp` / C shims, **KEEP**): on RTX 2080 (`lever4b-postopt.json`, `load1m=11.69 -> 9.83`, background GPU sharing `59%`), `gpuP50Ms` dropped **`6.67 -> 6.31 ms`** (`-0.36 ms`; `gpuOtherMs: 2.53 -> 2.30 ms`, `gpuP95Ms: 11.31 -> 10.97 ms`, `gpuMainMs: 2.03 ms`, `gpuShadowMs: 1.92 ms`), while `w1/w2` held `98.04 FPS` and `w3` read `89.13 FPS` (`presentedP50Ms: 10.90 ms`, `frameP50Ms: 10.08 ms`, `updateP50Ms: 2.82 ms`, `renderP50Ms: 7.60 ms`) under higher host load (`9.83-11.69` vs `6.93` on 4A-2). `scriptw-*.spec.ts` `82/82` passed; `JS_FREE_OK` (`sha256=7be883950b6e`) verified. Visual check (`lever4b-scriptw.png`): town/lighting/particles/bloom/SMAA/HUD match `lever4a2-scriptw.png` (clouds were absent in both `lever3c-scriptw.png` and `lever4b-scriptw.png`, so sky clouds vary by capture timing rather than Lever 4B). Next: Step 4C (`RenderThread` encode offload in `scriptw_render.cpp`).

### 2026-12-20 — ScriptW Lever 4C: `RenderThread` encode offload + async-present failure guard — KEEP

- Where (`packages/runtime-native/src/engine/player/scriptw_render.cpp`, `__tests__/scriptw-stress.spec.ts`): the inherited 4C path defers `RenderDatabase::encodeJobs` and offscreen target draws to the `tn-render` worker, keeps `encodeKeepAlive` for target/scene references, then posts `prepareBlit` + `encodeBlit` to `tn-gpu`; `waitGpuThread()` joins both and calls `collectFrame()` for the world stats. My delta makes the async present result observable instead of silent: render/GPU jobs now propagate `TN_SCRIPTW_PRESENT_PLAN`, `TN_SCRIPTW_PRESENT_BEGIN`, `TN_SCRIPTW_PRESENT_ENCODE` and `TN_SCRIPTW_PRESENT_FAILED` into `app.renderError`; `waitGpuThread(false)` logs a lingering error as `TN_SCRIPTW_RENDER_ERROR`; the source test requires those paths.
- Inherited 4C receipt (read-only `~/.cache/scriptw-spike/lever4c-renderthread.json`, RTX 2080, 1280x720 DPR 1, 21 layers, load `2.19-3.16`): `130.04 FPS`, `presentedP50Ms 7.81`, `frameP50Ms 7.77`, `renderP50Ms 5.65`, `updateP50Ms 0`/`substepsMean 0.46`, `gpuP50Ms 5.46`, `mainDraws 73`, `shadowDraws 110`. This was a single run and its GPU timing was collected while `RenderThread` was active, which V8's host refuses; treat it as diagnostic, not an ABBA qualification.
- Independent Astra 6.3 medium review completed read-only (prompt `scratch/astra-review-prompt.txt`, output `scratch/astra-review-current.md`): verdict **keep 4C** (throughput is credible and the optimization is real), but the acceptance target was not proven: `renderP50Ms` exceeds its stated budget, GPU is 0.06 ms over 5.4, update is 0 because more than half the frames take no tick at 130 FPS, async present failures were invisible, deferred target jobs mutate shared quad material state on the render worker, and the V8 benchmark disables V8's RenderThread via `TN_PLAYER_GPU_TIMING=1` while ScriptW keeps it. Those are recorded as follow-ups below.
- Final paired ABBA after the present guard (`scratch/bench-final-abba.json`, order V8, ScriptW, ScriptW, V8, 2 runs/arm, 3 measured windows after 2 warm-up windows, RTX 2080, 1280x720 DPR 1, 21 layers, uncapped; host load `3.21-4.35`, GPU shared with desktop processes, no throttling observed): ScriptW build `4b065206f606` runs `118.76` and `124.84 FPS` (reported median `124.84`, mean `121.80`); `presentedP50` `8.34/7.98 ms`, `frameP50` `8.29/7.94 ms`, `updateP50` `2.51/0 ms`, `renderP50` `6.20/6.06 ms`, `gpuP50` `5.47/5.46 ms`, `mainDraws 73`, `shadowDraws 110`, hitches `0`. Same-block V8 build `75439811b80d` runs `88.42/90.01 FPS` (reported median `90.01`); `presentedP50` `11.47/11.66 ms`, `frameP50` `5.96/6.07 ms`, `updateP50` `3.84/3.82 ms`, `renderP50` `1.89/1.91 ms`, `gpuP50` `5.66/5.54 ms`, `mainDraws 217/218`. Both arms recorded in `docs/stress-loop/ledger.json` rows `#416` (V8) and `#417` (ScriptW, dashboard shows `+38.7%` FPS). The first ScriptW run misses 120 FPS by 1.2 FPS; the second clears it and the pair mean clears it.
- Standalone phase run (`scratch/phase-successor.log`, fixed build, `TN_DEBUG_PHASE_BREAKDOWN=1`, 1100 frames): C++ meter windows 2/3 read `126.60/124.33 FPS` (`frameP50 7.75/7.71 ms`, `gpuP50 5.70/5.71 ms`); window 1 had a startup hitch (`108.67 FPS`, p99 45 ms). Phase split (`window 1`): `contact` p50 `3.32 ms` (mean `5.08`), `particles` p50 `1.75 ms` (mean `2.26`), `matrixWorld` p50 `0.43 ms`, `stepUpdate` p50 `0` (mean `1.58`). `TN_CONTACT_SPLIT` steady `prepareMs 1.15-1.38`, `encodeSubmitMs 1.87-2.52` (the label is `renderDeferred` prepare/plan, encode itself runs on `tn-render`).
- Clean first frames and visual proxy (`scratch/frames4c-fixed/{0,1,2,120}.png`, captured on Xvfb :99 because the benchmark window is not safe to leave on the desktop): all 21 layers, town, trees, particles, shadows, water, sky and native CSS HUD render correctly; frames `0..2` match the pre-fix capture with mean absolute delta `0.0007` and match the inherited `frames4a2/0.png` with mean delta `0.024` (particle timing only). Frame `120` is clean but the capture path disables `RenderThread` by existing design, so it validates the scene/post graph, not the steady async present.
- Matched-worker diagnostic (`scratch/bench-scriptw-rt0.log`, `TN_RENDER_THREAD=0`, same harness env, load `2.18-2.45`, one 3-window run): ScriptW without its render worker reported `84.89 FPS` (`windows 116.96/116.96/84.89`, `frameP50 10.70 ms`), comparable to V8's `90.01 FPS` under the same GPU-timing harness. This supports the review's explanation: most of the 120+ gap over V8 comes from ScriptW's render-thread overlap, not from compiled game logic; V8's host forbids `RenderThread` when GPU timing is enabled. A production-config comparison (both workers enabled) is still required for a matched claim.
- Gates: all 6 ScriptW Vitest suites `82 passed | 1 skipped`; rebuilt package `JS_FREE_OK` (`sha256=4b065206f606`); standalone smoke `TN_RENDER_THREAD=0` passed 80 frames; repaired the inherited `v8_main.cpp` `TN_DEBUG_*` forwarding to read `DebugStress`/`DebugMax` through the declared flags API (fixes the inherited `ablation-flags-never-ship.spec.ts` failure without changing forwarding); final 9 suites (6 ScriptW + `stress-loop`, `stress-dashboard`, `ablation-flags-never-ship`) `134 passed | 1 skipped`; dashboard render includes rows `#416/#417` and the native-extended section. Remaining open gates: meaningful `renderP50` budget (ScriptW `6.06-6.20 ms`, V8 `1.89-1.91`; boundaries differ and dashboard goal is 4 ms), `frameP95`/`presentedP95` targets (`11.86/11.91` vs 8.33), active-tick update cost (not hidden by `substepsP50`), deferred-target/shutdown race fixes, async-first-frame visual judge, and a truly quiet matched comparator block.

### 2026-12-21 — ScriptW: matched V8 comparison, no-JIT arm, and the compute-barrier candidate (REJECT)

- Matched config (RenderThread and GpuThread on in both runtimes, GPU timing off; build `9b3f4ed4c9`, ScriptW `ed8932c5cc4d`, V8 `75439811b80d`; RTX 2080, 1280x720, 21 layers; only runs with load <= 12.9 kept): ScriptW `77.7 FPS` (update p50 3.50 ms, main-thread render p50 8.31 ms); V8 JIT `57.3 FPS` (update 6.01, render 2.95); V8 `--jitless` `39.2 / 33.7 FPS` (update 9.37 / 16.3). ScriptW game code is 1.7x V8 JIT and 2.7x jitless V8: keep ScriptW for no-JIT targets. Receipts: `scratch/bench-fix3-abba.json`, `scratch/bench-fix3-jitless.json`.
- The old ABBA was unfair: `TN_PLAYER_GPU_TIMING=1` makes the V8 player refuse its RenderThread (`run.cpp:1111`), ScriptW kept its own.
- Candidate (REJECT): `playerComputeBatch` posts its dispatch to the render thread and frame-path waits stop joining the GPU present thread (plus a render-thread join of the previous blit, to keep present order). Paired A/B, 4 interleaved pairs, load 6-11.5: baseline `95.6/91.7/100.8/102.0 FPS` against candidate `83.5/83.8/73.5/85.8 FPS`; candidate slower in 4/4 pairs (render p50 +0.8 ms). Xvfb showed the `particles` phase 30 -> 0.5 ms, which did not survive the real display. Patch kept at `fix-compute-barrier/rejected-compute-barrier.patch`.
- Quiet-host baseline (`9b3f4ed4c9`, ScriptW `ed8932c5cc4d`, real display on monitor 2, load 6-11): `92-102 FPS`, presented p50 `9.5-10.6 ms`. The `77.7 FPS` above came from a busier host. Compare arms only inside one paired run.
- Real-display attribution of that baseline (`TN_DEBUG_PHASE_BREAKDOWN=1`, 102.6 FPS, frame p50 9.4 ms): `contact 3.7-4.1 ms` (`prepareMs 1.5` + `encodeSubmitMs 2.1`), `stepUpdate 3.1`, `particles 2.5` (includes the wait on the previous frame's render and present), `matrixWorld 0.55`. GPU p50 is about 5.4 ms, so the frame is CPU-bound on the main thread. GPU cuts give nothing until the main thread drops below about 5.5 ms.
- `encodeSubmitMs` is `Renderer::renderDeferred` -> `renderPrepared(defer=true)` (`render_database.cpp:2931`). Draw planning (sort, batch, uploads) still runs on the main thread, and only `encodePending()` runs on `tn-render`. This is the next lever, with a ceiling of about 2 ms per frame (about 102 -> 125 FPS). An unfinished DeepSeek attempt (an 812-line rewrite of `renderer_frame.cpp`, not built or measured) is saved at `fix-plan-offload/unfinished-plan-offload.patch`. Start again from attribution, not from that patch.
- Lessons:
  - Xvfb throttles present, so a phase that absorbs the present wait looks huge there. The compute-barrier candidate showed `particles 30 -> 0.5 ms` on Xvfb and lost 12-15% FPS on the real display. Decide on real-display pairs only.
  - Removing the per-frame GPU-present join from the main thread loses the backpressure, and present order needs a join somewhere. Moving that join to the render thread did not help.
  - V8 `--jitless` (`TN_V8_FLAGS=--jitless`, the PS4 mode) runs the full StressLab and is a usable no-JIT proxy for iOS and consoles on desktop.
  - Other agents push host load to 20-60. Gate every RTX run on `--quiet-load 12` and record the load per run. Discard any run whose load rose during it.

### 2026-12-21 — ScriptW: game-logic benchmark, x86-64-v2, and the serial frame chain (PAUSED, 200 FPS not reached)

- New benchmark `packages/runtime-native/spikes/scriptc/logic-bench.mjs`: 8 gameplay systems, 1500 agents, no engine call, identical checksum required across arms. Best of 6 on a pinned core at host load about 15, ms per tick: V8 JIT `2.914`, ScriptW baseline x86-64 `2.820`, x86-64-v2 `2.860`, x86-64-v3 `2.702`. V8 `--jitless` was about 10x slower on a busier host. Best-of-N has no uncertainty interval, so read V8 and ScriptW as about equal.
- Per system, V8 / ScriptW v2: grid `.118/.043`, steering `1.402/1.149`, inventory `.389/.189`, brains `.046/.040`; ScriptW loses paths `.155/.280`, terrain `.450/.728`, projectiles `.201/.251`, combat `.067/.079`.
- KEEP: `targetCpu: x86-64-v2` (`target-cpu.mjs`). The compiler defaulted to 2003-era x86-64, so `Math.floor` was a libm call: `5.6 ms` against V8's `1.34` in a micro loop, `1.36` after. The whole benchmark did not move, because `floor` is a small part of it. A player on a CPU without SSE4.2/POPCNT exits with `TN_SCRIPTW_CPU`.
- Upstream compiler, not shipped: Scriptw's `ToInt32` makes two float compares before it converts. A `cvttsd2si` plus sentinel shape in the IR took the benchmark to `2.563 ms` (1.14x faster than V8), same checksum. Array reads also carry an `undefined` check. That is a design cost.
- INCONCLUSIVE: clang ThinLTO, v3 and PGO engine builds. PGO read `1.50/1.27/1.07/0.78x` in 4 pairs at load 20-32. No engine build flag changed.
- Attribution (timestamps on each thread, PGO build, load about 17, medians): matrices and references `1.4 ms`, prepare `1.7`, plan `2.4`, encode `3.8-4.0` on `tn-render`, main-thread work after the post `4.0`, waits on the workers `0.8` (mean about `2.0`). One frame in flight makes prepare, plan and encode serial, about 8 ms. That chain is the limit, not compiled game code (6% of main-thread self time).
- CANDIDATE, not shipped: hold the particle compute batch in `playerComputeBatch` and run it at the next `waitGpuThread()`, so matrix updates overlap the previous encode. One process switched arms every 60 frames. Median frame time was lower in 7 of 8 windows (`0.89-1.00x`, about 5% at the middle) and the mean in 6 of 8, at load 30-77. Still open: a quiet run, frame-capture parity and a visual judge. A uniform bound to an `Object3D` position would read the interpolated pose, and `renderCallbacks` would run before the dispatch: resolve both before it ships.
- Lessons:
  - Compare arms inside one process, alternating every 60 frames and dropping the first 6. It gave a consistent sign at load 30-77, where paired processes swung from `0.78x` to `1.50x`.
  - Cycles and instructions per frame are not a proxy: one binary read `37.9` and `58.0` Mcycles as the host load changed, and spin waits inflate instructions.
  - The `particles` phase is mostly a join, so split it into render wait, GPU wait and dispatch before you optimize it.

### 2026-12-23 — Web engine in a large first-person game: fewer draws, kept bundles, a quiet scene graph — KEEP

- Setup: threaded Wasm on an RTX 2080, 1440x810, uncapped headed Chrome, 62 rigs, about 500 draws and 3,000 visible objects. Three scenes (open ground, walking, fortification). Host shared with other work, load 4-6, GPU clock recorded per scene.
- Result: `144 / 124 / 132 FPS` against `58 / 54 / 52` for the same game on three.js r188, measured one after the other. GPU `2.8-3.0 ms`, so the main thread is the limit.
- Instance partitions (`instanced-batch-lod.ts`): `sqrt(count)` leaves made 127 cells and 131 live draws for 38 sets, 2 cells for a set of 4. A floor of 64 instances on the engine, which culls per instance on the GPU, makes 52 cells and 55 live draws. `108 / 97 / 110 -> 119-136 FPS`. Plain three.js keeps the old split: it can only cull whole partitions.
- Fire-and-forget sounds (`audio.ts`): each world-point cue added and removed a scene node, about 23 changes a second in a gunfight. Each one moves `Object3D::hierarchyVersion()`, and that drops the projected-cull walk, the batching decision, the shadow light list and the mixers' observed poses. Voices now stay parked in the scene. `119-136 -> 123-153 FPS`.
- Main pass bundles: only the blocks whose draws changed record again, and held blocks compare in place.
- `prepare` split on that scene (ms): plan `0.85`, storage and rest `0.50`, uniforms `0.31`, instances `0.12`, everything else below `0.07`. The plan is per draw, so a draw removed pays in every stage.
- Lessons:
  - Count scene-graph changes during play before you optimize a walk. A cached walk that shows in a profile means that something moves its version.
  - A rate below the cap does not show which side is the limit. Read GPU time, main-thread time and the GPU clock together.
  - A new Wasm build with an old cached loader falls back to three.js in silence. Refuse a measurement whose page reports `TN_ENGINE_FALLBACK`.

### 2026-12-24 — Native V8 calls: handle slots, flat ray hits, one call per crowd ground snap — KEEP

- Setup: StressLab with stress, systems and extended on, uncapped, 1280x720 on private Xvfb displays. Both builds run at the same moment, and each number is the median of the paired differences in main-thread CPU. Host load was 29-50, so there is no FPS claim here. Real-display FPS is unverified.
- KEEP, cheap calls (`js/v8_engine.cpp`, `adapters/v8/`, `engine/abi/abi.cpp`, `physics/native_bindings.cpp`): host handles sit in an intrusive table instead of two hash sets, number reads make no handle, ray hits cross as flat records, and a call lends its argument list. CPU `-7.8%`, instructions `-9.4%` (4 pairs). The light scene is flat, `-0.8%` (5 pairs).
- KEEP, leak fix (`V8Game::safePoint`): the player did not end the host frame, so each host handle stayed a GC root. 42,049 were live after 150 ticks in the test scene, now 0. In a 4 minute StressLab run the old build peaked at `1,477 MB` RSS, the new one at `979-997 MB`.
- KEEP, `GroundSnap.applyAll`: one call grounds the crowd on the job pool, bit-identical to one call per character. A further `-7.0%` CPU (3 complete pairs), calls `3,381 -> 2,667` a frame. The game must call it. Total CPU of the workers was not measured. Under 16 characters it runs serially.
- REJECT, billboards in one call: `billboardFace` is `0.14%` of the thread.
- REJECT, caching `paused` and `timeScale` in JS: 720 reads a frame at about 137 ns is about `0.4%` of the frame.
- KEEP, the animation batch on the job pool (`TickBatch::run`): stride rates in order, mixer steps on the workers, events afterwards in the order of the rigs. 120 rigs: `0.87 -> 0.60 ms` a tick (median of eight reports, one process that switched arms every 10 batches, load 60). Too small to see in the paired whole-frame runs (`-0.6%`). It needs a batch: `GroundSnap.apply` in a per-character loop flushes one rig at a time.
- OPEN, draw planning on the render thread. A prototype ran `renderDeferred` in the render-thread job and made the game wait at its first conflicting engine write. Five complete StressLab pairs, one binary, on against off: main-thread CPU `-14.9%`, render thread CPU `1.2 -> 6.8 ms`. Not shipped, for two reasons:
  - Little frame time gained: the game waits for the plan at `setMatrixAt`. In the last pair the game and render wall time went only from `30.2` to `30.1 ms`. The next step is to let `setMatrixAt` run beside the plan, which moves the first wait from about `4 ms` to about `18 ms` into the frame.
  - No thread-safety proof: ThreadSanitizer was not run, and script writes to a raw `attribute.array` cross no fence.
- REJECT, workers inside the plan: each draw's uniform block packed on the job pool. The main draws' packing is `0.17 ms` for 201 draws, `0.16 ms` pooled. The shadow draws' goes from `0.01` to `0.02 ms`. Reverted.
- Lessons:
  - Run both builds at the same moment on a busy host. Runs one after the other moved more than the effect.
  - Measure the overlap window to the first conflicting write, not to the first call. Counting every call gave `0.3 ms` and a wrong REJECT; the first conflict is at about `4 ms`.
  - Time a section before you move it to the pool. A guess of 5 us per uniform block was 0.9 us.
  - `perf record --user-callchains` takes call stacks where `perf_event_paranoid` is 2 and plain `--call-graph` is refused.

### 2026-12-23 — ScriptW WasmGC on heavy game logic: about equal to V8, and slowed by its own array checks (CLOSED: V8 parity)

- Question: PR 990 compared `logic-sim.ts` (8 systems, 1,500 agents) only as a native program. Here the same source runs as WasmGC, `release: true` (wasm-opt -O2), Node 24.22, one pinned core, host load 26 to 43, same checksum in every arm. Best of 6: V8 `3.12 ms`, WasmGC `3.22 ms` per tick. WasmGC wins grid (2.1x), inventory (1.4x), steering (1.15x) and loses paths (0.53x), terrain (0.66x), combat (0.72x), projectiles (0.78x). A build without `release` read slower: do not measure one.
- Is Wasm the limit? No. The terrain and A* parts in C++ (`em++ -O3`), same core, best of 12, three interleaved rounds, medians: terrain V8 `0.500`, WasmGC `0.799`, C++ `0.456 ms`; A* V8 `0.056`, WasmGC `0.122`, C++ `0.031 ms`. The terrain sums match exactly. The C++ A* drew other start and goal cells (344k against 421k route cells), so read that row as a direction, not a ratio.
- Cause in the generated code (`wasm-dis`): one `a[i] = a[j]` on a `number[]` clamps a negative index twice, compares the length twice, tests the hole bitmap twice, compares the value with the "undefined" NaN twice and keeps a call for a delete path. V8 checks the array kind once and then reads a dense array.
- Built, on `scriptw@0.7.1` (`packages/runtime-native/spikes/scriptc/scriptw@0.7.1.patch`, not installed by any package): a numeric `number[]` read tests presence at the site (A* alone 5 to 8% faster, 20 of 31 pairs), and `ToInt32` is an i64 truncation with one integer compare (terrain `0.72` to `0.67 ms`, 9 of 9 pairs). Compiler checks: 183 wasmgc unit tests, and the array, hole and sort gate (1,470 verdicts) before the second fix. The wider compiler suite did not run.
- Result, one pinned core, host load 12, 9 pairs, same checksum: tick V8 `3.47`, patched WasmGC `3.55 ms`. It wins grid, inventory and steering, and loses paths (`0.35` against `0.19`), terrain (`0.67` against `0.47`), combat and projectiles.
- What is left is compiler work of real size: index inference for heap loops, array callbacks as loops (92% of the combat gap), closures that V8 can inline (`call_ref`, not a table call), a faster `Map` with number keys and scalar replacement of small vectors. With those idioms and the array checks removed by hand, steering goes from `1.14` to `0.55 ms`, but V8 takes `0.53 ms` from the same source. So the gain is in the source, not in the compiler.
- Tried and lost: an in-place `pop()` (11 of 24 pairs), V8's check-skipping flags, tier-up, `--traps-never-happen`, `--fast-math`. Steering in C++ with a flat grid takes `0.14 ms`: a hot loop belongs in a C++ kernel.
- 0.7.1 also refuses code that 0.5.1 compiles: a typed-array index that can be `undefined` fails with `SC3002 ... dynamic value from bytes`. Write `index | 0`.

### 2026-12-24 — Web engine, first-person game with 106 rigs: shared draws, ranged writes, and a step that shares its frame — KEEP

- Setup: threaded Wasm on an RTX 2080, 1440x810, uncapped headed Chrome, five fixed views, old and new in turns. The computer was shared, so the numbers below are instructions of the page's main thread per frame, best turn: `73 / 70 / 60 / 63 / 60 M` before, `44 / 39 / 32 / 37 / 29 M` after, engine and game changes together. The engine changes are not measured one by one.
- Engine changes: small scatter tiles share one draw, shadow passes replay from bundles on the web too, rig batches are judged by their rigs, the hidden precache visits only what it compiles, an empty instanced set is not projected, SIMD compares for uniform uploads, and a write with update ranges grows the culling sphere by those points only.
- That sphere: one crater in a 100,000 vertex ground mesh cost `4.2 to 5.3 ms` in the frame after it, because the bound read all points twice. Timing after the change: not measured yet.
- Lessons:
  - Fixed 60 Hz steps make two kinds of frame. With a step: `13 ms` at the median, without: `5.5 ms` (loaded computer). The slowest 1 % were all frames with a step, so split the profile by step before you hunt spikes.
  - `info.frame` grows also when the frame gate refuses the tick. Subtract `info.engine.frameGateSkips`, or the fps is too high.
  - A dev launch walks the scene once per report window for the pool hint, `10 to 18 ms`. Measure tail frames in a production bundle.
  - A CPU profile can hold one sample of 300 ms where the profiler lost data. Cap samples before you add them up.
  - A write to each vertex through `setXYZ` is one engine crossing each: a torn uniform took `45 ms`. Fill an array and hand it over once.

### 2026-12-24 — The web frame gate bounds the GPU's queued work, not six frames — KEEP

- Where: `packages/runtime-native/src/engine/renderer/frame_gate.h`, `web_host.cpp` (`TN_WEB_FRAME_GPU_BUSY`).
- Result: first-person game with 106 rigs, RTX 2080, 1440x810, uncapped, one tab after the other, passes with at least 62 % of the CPU idle. Limit six frames: `112 / 124 / 135 / 133 / 117` fps. Limit 40 ms of GPU work: `131 / 148 / 177 / 162 / 175`. Limit 50 ms against 40 ms, a later pair: `120 / 147 / 195 / 182 / 194` against `139 / 157 / 186 / 171 / 180`; the first view varies with the load.
- Cause: Chrome's work-done promise comes 33 ms (p50) after the submit while the GPU frame costs 4 ms. At 150 Hz that alone is five to six frames, so the gate refused up to 45 % of the attempts with an idle GPU. Uncapped Chrome then sees no damage and waits a whole 60 Hz tick: frames of 18 to 24 ms that looked like spikes in the game.
- At 200 Hz that still refused one frame at a time, each worth 25 ms: fourteen frames are 70 ms there, and the signal wanders from 33 to 67 ms. A GPU that needs clearly less time per frame than the page takes to send the next one (1.2 times, both averaged over about 50 frames) cannot build a queue, so for it only a cap of 24 frames and 40 ms of wander count. One view, 20 s after a jump of the camera: 41 frames over 16.7 ms before, 15 after, and 31 against 1 of them behind a refused frame.
- For a GPU that does not drain, the bound is `50 ms / GPU frame time`, from 6 to 24 frames. A GPU that takes 7.2 ms or more, or has no timer, keeps six, so the input delay of a slow GPU does not grow. Core's port for three.js (`core/src/frame-gate.ts`) has no GPU time and still counts six.
- Lessons:
  - The faster a page gets, the more often a limit in frames bites. Express a queue bound in time.
  - Slow frames in which the page is idle are not a cost in the game. Compare thread time with wall time before you profile functions.
  - A counter around each WebGPU call took 3 to 5 % of the traced frame. Look for your own tool in the profile first.

### 2026-12-24 — A scatter tile's matrices go over in one copy — KEEP

- Where: `packages/core/src/scatter-field.ts`, `InstancedMesh::getMatrixAt` in `scene/nodes.cpp`.
- A tile wrote each instance with `setMatrixAt`, once per part and level: one engine call each, `42 %` of the build. It now packs them once and sets the array. The bounding sphere read each matrix as 16 single components: 20,000 instances took `5.7 ms`, one block read takes `1.3 ms`.
- Result: in the 8 s after a jump into dense plants, frames over 16.7 ms went from 62 to 19, and the 99th percentile from `23.4` to `18.3` and `19.6 ms` (two passes).
- Lesson for games: a field builds at least one tile per update whatever its budget says. Twelve fields updated in one frame are twelve builds. Update them in turns.
- The same game had a loop over all pairs of 106 agents that read each agent's properties: `94 µs`. With the positions in two flat arrays it is `9.7 µs`, and as a C++ kernel `8.9 µs`, all three with the same result. Change the data layout before the language.

### 2026-12-26 — Bulk native geometry reads and indexed merge — CANDIDATE

- Baseline b994567a, Linux GCC 14.2, one pinned cloud Xeon CPU; three A/A and five alternating pairs.
- Reading 2.36M raw values: 41.399 → 11.238 ms (3.68×); assembling twelve indexed meshes:
  65.124 → 32.476 ms (2.01×). All five pairs beat noise in each workload; identical checksums
  of all returned values and merged positions/indexes. The generic per-scalar bounds/pull/type
  path was redundant once a regular buffer's full window was validated.
- Twelve geometry edge cases pass on both arms, including raw normalized reads, limited counts,
  unusual index layouts, nonfinite values and a deferred store that pulls once.
- Candidate only: full native coverage and matched hardware game load remain open. No FPS claim.
  Reproducer and raw timings: [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Bulk material-group index windows — CANDIDATE

- `RenderDatabase::projectGroups` calls `BufferGeometry::groupViews`; on cache rebuild it read
  each index through the generic accessor. Regular U16/U32 ranges can be read directly; unusual
  layouts keep the original path, and group clipping, width selection and cache ownership stay intact.
- Twelve meshes, six groups each, forced cache misses: 4,096 vertices/mesh **8.449 → 0.465 ms
  (18.18×)**; 32,768 vertices/mesh **64.429 → 5.116 ms (12.59×)**. Each workload won five
  alternating pairs beyond A/A noise; all output checksums matched.
- Float transform batching: rejected after smaller workload failed repeatability; no such production
  change retained. Hardware gameplay and native coverage remain open.
  Reproducer and raw timings: [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Precompute triangle BVH partition keys — CANDIDATE

- `TriangleBVH` used the scalar attribute getters while building bounds and repeatedly recalculated
  the same centroid inside the partition comparator. The existing grouped XYZ reader and one cached
  split key per triangle per partition remove that repeated work without changing the comparator.
- Grid rebuilds at 2,048 / 8,192 / 32,768 triangles: **1.51 → 0.80**, **6.72 → 4.71**,
  **29.42 → 19.92 ms**. Five alternating pairs beyond A/A noise per workload; full tree hashes match.
  Small early screening was noisy (3/5 wins); preserved in the PRD. All existing binary64 ray and
  LOD oracles, brute-force comparisons and invalidation tests passed on both arms, zero differences.
- This is first-pick tree construction, not steady-state ray or gameplay FPS. Candidate until
  native coverage and production game qualification. [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Frustum and plane distance call overhead — CANDIDATE

- StressLab Extended's scene projection and lamp/shadow selection use plane tests. Keeping the
  binary64 dot expression inside `Plane::distanceToPoint` enables the compiler to inline it in
  frustum loops; box scratch is local rather than shared.
- Mixed 1k / 4k / 16k object sweeps: **0.056 → 0.021**, **0.344 → 0.201**, **1.525 → 1.130 ms**.
  Isolated 4k sphere, box and point tests: **3.94×, 1.87×, 4.08×**. All six workloads won 5/5
  paired medians beyond A/A noise, every visibility verdict hashed. Camera-cull oracle 17 scenes
  and expanded edge comparisons pass baseline and candidate. No graphics quality change.
- Skipping unchanged world-matrix copies was rejected after four workloads failed repeatability.
- No hardware StressLab measurement on this cloud host. [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Allocation-free world-space box transforms — CANDIDATE

- `Box3::applyMatrix4` used a temporary heap vector and out-of-line calls for all eight corners.
  Accumulate directly in the same corner order, preserving projection, signed zero, NaNs and empty boxes.
- 1k / 4k / 16k moving boxes per sweep: **0.150 → 0.099**, **0.627 → 0.407**,
  **2.543 → 1.682 ms**. 4/5, 5/5, 5/5 paired wins beyond noise; 240 paired output hashes match.
  Existing 17-scene camera oracle and 2,560 exact corner-transform cases pass both arms.
- Component evidence only, not measured StressLab FPS. [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Borrow material roots while binding uniforms — CANDIDATE

- The uniform binding path copied 20 shared graph pointers per draw. Read-only binding can borrow
  those roots in identical order, while generic callers keep snapshot semantics; values and conflicts
  are still evaluated live.
- 128 simple / 1k simple / 1k rich / 4k rich material sweeps: **0.0124 → 0.0108**,
  **0.0988 → 0.0813**, **0.1884 → 0.1633**, **0.8220 → 0.7229 ms**. 4/5, 5/5, 5/5, 5/5
  wins beyond noise; 1,280 complete paired hashes match. Earlier noisy screen retained.
- No measured frame or hardware claim. [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Large outdoor game: reuse clean child spans during projected-cull rebuilds — CANDIDATE

- Actual scene churn used to rebuild every cull-walk entry even when only one chunk changed.
  Retain only exact-version immediate-child spans on large trees, preserve order, rebase subtree ends,
  and discard old attribute lookup state. 5,000-mesh/80-frame full-walk comparison including camera
  swaps, reparent, hide and destruction passes; reuse counter proves the fast path executed.
- 10k meshes/1 or 25 transient edits: **0.489 → 0.427** and **0.490 → 0.450 ms** per cull apply,
  five and four of five pairs beyond noise. Smaller and steady controls are within A/A noise.
  All 640 hashes match. No whole-game claim.
- Added debug-only successful geometry-copy reason and explicit compile-vs-other-sync byte totals;
  pinned Dawn Null backend fixture passed. This is attribution, not a startup speedup. A real game
  hardware trace is required before selecting a GPU allocation sharing/usage policy.
  [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md),
  [spike](https://github.com/ThreeNativeHQ/threenative-engine/pull/1036).

### 2026-12-26 — Packed float bounding-box scan — CANDIDATE

- SSE2 scans the three position axes together, masks the extra lane and uses the original
  scalar non-finite fallback; the final vertex is scalar. Original first-on-tie semantics,
  including signed zero, and shortened counts remain unchanged. Other architectures retain
  the scalar scan.
- 65k / 262k XYZ boxes: **0.188 → 0.062** and **0.819 → 0.248 ms** (5/5 wins).
  Sphere construction (includes box scan): **0.331 → 0.194** and **1.308 → 0.776 ms**.
  1,080 paired hashes match; signed-zero, non-finite, padding and tail oracle and all
  13 candidate geometry tests pass under ASan/UBSan. Small sphere timings are inconclusive.
- Rejected adjacent store memoization, matrix-column-only sync and storage-usage cache after
  screening: no repeatable broad improvement. No hardware or Wasm speedup claim.
  [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-26 — Fixed-width GLB accessor deinterleave — CANDIDATE

- The native glTF importer called variable-sized memcpy per item for interleaved accessor data.
  Dispatch common widths (including six-byte quantized XYZ) once, with exactly the same bytes,
  contiguous path, arbitrary-width fallback and sparse handling.
- Real checked-in terrain fir and mannequin buffers: **0.420 → 0.067** and **0.051 → 0.008 ms**
  per measured set of interleaved accessor copies, 5/5 wins each and 240 identical paired digests.
  3,072 oracle cases pass optimized and under ASan/UBSan; production loader and hierarchy-test
  syntax pass. Full loader runtime and game-startup qualification remain open.
- Rejected quaternion angle cache after testing actual mannequin walk/jog/idle tracks rather
  than synthetic rotations alone; also rejected small/noisy Matrix4 SIMD screen. No frame claim.
  [PRD-1035](docs/PRDs/performance/PRD-1035-bulk-native-geometry-reads.md).

### 2026-12-27 — Rendering research gates: SIMD, shared buffers, Multi-Draw Indirect, plan overlap

Epic: [rendering-performance](docs/PRDs/performance/rendering-performance/README.md). RTX 2080. Nothing here is built.

- REJECT, SIMD transforms (Highway, ISPC): the kernel is 0.042 ms at 1,504 nodes. On the graph nodes Highway read
  0.98 to 0.99x and ISPC 0.81 to 0.82x. Contiguous arrays read 5.3 to 5.7x for the kernel alone, but 1.10 to 1.12x with the
  copies. Layout is the lever. No cull function reached 0.015 ms in a native StressLab Extended profile.
- DEFER, shared geometry buffers (Dawn microbenchmark, an upper bound): saves 0.20 ms at 666 draws, about 0.6 at 2,000 and
  10.6 to 12.6 at 10,000. StressLab Extended now records 391 draws. Revisit when a real scene records 2,000 or more.
- DEFER, Multi-Draw Indirect against shared buffers: 0.26 against 0.14 ms at 666 draws, equal at 2,000, 0.30 against
  1.2 at 10,000. It needs `allow_unsafe_apis` and cannot sit in a render bundle in the pinned Dawn.
- OPEN, plan overlap on the web (PRD-774): ceiling 2.5 to 2.6 ms of a 12 to 13 ms CPU frame. A join at the first engine
  export overlaps almost nothing, because `__restoreCull` runs directly after the render.
- Lesson: on the web, an export is not a fence. The bridge writes about 1,400 doubles per frame straight into the Wasm heap.
- OPEN, PRD-774 prototype: the middle of the plan on one worker cut CPU frame p50 by 17% to 22% in four pairs, p95 better in
  each. Two safe versions failed first. A join at the ground snap left about 1 ms of overlap, and a box for every casting rig
  cost about 6 ms. Reading boxes ahead only for rigs that recent plans used kept the gain. Not merged.
- REJECT, a second depth pipeline place per caster (sun page and lamp map evict each other): lookups in a one-caster native
  case fell from 3 to 1 per frame, but four paired StressLab runs read CPU frame p50 11.61/12.77/15.32/12.59 ms before and
  12.84/11.43/14.33/14.56 after. The lookups are real and cost nothing measurable. Not merged.
- REJECT, sharing the LOD `DrawItem` copies (about 400 per frame, 1,320 bytes each): the shadow stage moved about 3% at most
  against untouched stages in four pairs on a noisy host. Not merged.
- The plan has no single hot spot. A sampling profile gives `renderPrepared` 36% self time and then a long tail.
- Lesson: sub-timers lied here. 15,000 clock reads per frame cost more than the work they timed. Use the sampling profile or
  paired runs.
