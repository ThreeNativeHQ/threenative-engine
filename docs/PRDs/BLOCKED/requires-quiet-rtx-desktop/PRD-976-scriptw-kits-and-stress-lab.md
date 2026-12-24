# PRD-976 — Can Scriptw ship all 37 kits without JavaScript on Linux?

**Status:** PARKED (owner, 2026-12-24). The whole-game player gets no more work, and its CI census covers only the starter kit and Midway. Open boxes stay open and unproven. Reopen when the C++ engine runs on an iPhone and measured game code misses the frame budget, or when a paired run on a real game shows a Scriptw win. See [where Scriptw fits](../../../architecture/NATIVE-ENGINE-DECISION.md#8-where-scriptw-fits-assessed-2026-12-24).
**Priority:** P2 — We lack full-kit parity and paired frame measurements to decide whether Scriptw can replace desktop V8.
**Complexity:** 7 (HIGH) — 6–10 implementation files (2), player integration (2), sandbox build boundary (2), Scriptw API (1). Risk override is none.
**Owner:** João
**Work package:** N05 — [Native TypeScript qualification](../../native-engine/N05-native-typescript-qualification/README.md)
**Depends on:** [PRD-975](../../native-engine/N05-native-typescript-qualification/PRD-975-scriptw-public-engine-bindings.md) for compiled runs. V8 baselines can start independently.

## Context

Can we remove the JavaScript runtime from the **whole Linux desktop game**, including the HUD, without sacrificing gameplay, graphics or speed?
Keep V8 as the default until the evidence supports a change.

[PRD-975](../../native-engine/N05-native-typescript-qualification/PRD-975-scriptw-public-engine-bindings.md) compiled Platformer and passed the binary inspector.
The game stopped at `TN_NATIVE_POST_UNSUPPORTED autoExposure` before frame one.
The 4,000-mesh test excluded drawing. Neither result predicts playable FPS.
On web, three kits took 1.90× to 3.83× as long per simulation tick with the split WasmGC build as with JS.
That was a simulation test. Web stays on the current engine.

At `2da8e16cbe`, the scaffolder discovers 37 kits. Of these, 35 explicitly select a web HUD.
A native game executable can still launch a web view or load scripts. Report **compiled gameplay** and **JS-free application** separately.

## Solution

### Build the real games

Use `discoverTemplateNames()` from `packages/create-threenative/src/index.ts` and scaffold every kit from the same checkout.
Record the sorted names and hashes. Reject missing, duplicate or skipped entries. Include new kits and explain any removal.
Use each generated `src/game.ts` default export, its transitive imports, assets, UI and configured quality.
Add the sibling `../threenative-sandbox/stress-lab` relative to the primary checkout (initial revision `f2a76a0`).

| Arm | Build and launch |
| --- | --- |
| A · V8 | From the generated project, run `env -u THREENATIVE_ENGINE_PLAYER pnpm build --target desktop`. Launch `./dist-native/<project>/<project>` and verify `tn-native-engine-player-v8`. |
| B · Scriptw | Start with `node packages/runtime-native/spikes/scriptc/run.mjs --player "$GAME" --canvas` for compile diagnostics. Stage a separate release package under `SPIKE_OUT` using the same C++ engine, assets and native Rapier. Launch the staged app through its desktop entry point for parity and timing. |

Pin Scriptw `1372cc9`, compiler flags, engine and asset hashes. Check the running binary and loaded game against the build.
Inspect every shipped executable, library and resource tree using
`node packages/runtime-native/scripts/inspect-js-free.mjs --binary "$PLAYER" --resources "$RESOURCES"`.
Check loaded libraries and child processes during the replay too. Require no JS VM, script payload, web view or JS sidecar in B.
Keep the HUD visible and interactive wherever the kit ships one. A missing HUD, stubbed import, disabled effect or V8 fallback fails qualification.
Build-time Node is allowed. A headless frame with pixel readback cannot stand in for presentation.

Group failures by first reproducible cause and affected kits. Fix shared engine bindings once in PRD-975.
For a compiler limitation, isolate the smallest failing TypeScript, diagnostic and pin. For a slow path, profile the paired replay
and estimate the maximum recoverable milliseconds per frame from the measured cost. Rank engine fixes and possible compiler
changes by kits unblocked or time recoverable. Distinguish estimates from measured gains. Do not modify the compiler.

### Match the work

Run the same input sequence from reset on both arms. Adapt only scenario transport to desktop.
Use each kit’s `playtests/performance.playtest.json` (35 kits), `minimal/playtests/jump.playtest.json` and
`starter/playtests/movement.playtest.json`. Preserve input ticks, viewport, warm-up, assertions and tolerances.
Add a gameplay checkpoint after input and at the end where the scenario checks only render budgets.
Compare published state, physics, exact event counts, HUD response, camera, scene counts and active render passes.
A blank or unchanged frame alone cannot pass. Require the kit’s expected state change.

| Timed case | Additional check |
| --- | --- |
| Platformer | ArrowRight for 60 ticks, then wait 600. Compare pose and grounded state. |
| Shooter | Replay the advance and remaining steps. Compare camera, targets and events. |
| Collectathon | KeyW for 60 ticks, then wait 600. Compare pose and collectible count. |
| Stress Lab real | Set `TN_DEBUG_STRESS=1`. Verify the Stress scene, seeded orbit, 120 crowd members and 300 bodies. |
| Stress Lab max | Also set `TN_DEBUG_MAX=1`. Verify 300 crowd members and 800 bodies. |

Use load 1 and all base layers for both Stress presets. Capture matched poses twice per arm outside timing.
A fresh visual judge compares movement, HUD, geometry, lighting and effects. Require NEUTRAL or IMPROVEMENT with no visible regression.
Record the verdict and captures on [PR #907](https://github.com/ThreeNativeHQ/threenative-engine/pull/907).

### Measure five workloads against V8

Use one Linux x64 RTX 2080 host. Record CPU, GPU, driver, available memory and build pins.
Fix seed, timestep, quality, camera, physics, cache policy and viewport per pair (1920×1080 for the three kits, 1280×720 for the lab, DPR 1).
Use the ordering, locks and load limits in `scripts/stress-fair.mjs`. Reject software rendering and incomplete windows.

1. Establish noise with three baseline windows per workload using distinct tags for the same V8 build.
2. Run three paired windows in ABBA order, alternating the starting arm. Start below load 12 for 60 seconds. Discard the window above 18.
3. Measure cold process launch to first visible game frame separately. Warm up at least 60 frames, then replay at least 30 seconds per run. Repeat from reset as needed. Keep vsync results separate and rank uncapped runs.
4. Parse host logs with `node packages/playtest/dist/runner/cli.js perf --file "$LOG"`. Report FPS, presented frame p50/p95/p99 in ms, CPU and GPU time, hitches over 33.3 ms, steady and peak process-tree RSS, cold startup and stripped package bytes. Include per-window results and the worst p95 here or on #907.

For each workload and metric, compute the percentage change between the two arm means within each window.
Use the largest absolute V8 versus V8 change as the noise floor. Compare the median paired change against that floor.
A speed win requires lower whole-frame p50 beyond noise in the same direction in all three windows.
Report the actual percentage and milliseconds saved. Treat differences within noise as ties and conflicting directions as inconclusive.

### Decision

**Recommend adoption on Linux** only if every kit and the lab pass the full application and parity checks,
at least one kit and Stress Lab real win, and no timed case regresses beyond noise in frame p50/p95/p99, CPU, GPU or RSS.
Report startup and size trade-offs separately. Otherwise **keep V8** and name the limiting results.
A verified loss is a valid verdict. A compile failure or JS dependency rules out adoption today but supplies no timing.
Continue independent cases. Leave incomplete proof open and label missing measurements unverified.

**2026-12-11 decision so far — keep V8.** The initial Platformer probe stopped at auto exposure. Native exposure, bloom and contact shadows have since reached GPU probes. Several other render stages still refuse to run. The V8 UI build for Platformer emitted JavaScript. Reusing that overlay would fail the whole-application rule. No paired timing or visual verdict is available.

**2026-12-14 decision — keep V8.** The laptop proved 38/38 links and 39/39 V8 replay matches at one revision. The paired RTX 2080 timing never ran, so no kit and no lab preset has a measured Scriptw win. The rule above needs one. V8 stays the Linux default until the timed suite runs.

## Non-Goals

- Web work, Android, iOS, macOS and Windows qualification.
- Switching defaults, shipping a compiler fork, replacing the UI framework or rewriting games for the benchmark.

## Acceptance Criteria

- [x] AC-1 [local, runtime agent] Every discovered kit and Stress Lab compile and link their full game entry on Linux x64. proof: Phase 1 verified 38/38 Linux x64 links, including two retries.
- [ ] AC-2 [local, runtime agent] Each launched candidate package runs without JavaScript, including its HUD. proof: Phase 1 inspection and Phase 2 runtime checks.
- [ ] AC-3 [local, playtest agent] All kit replays and both lab presets match V8 gameplay and presentation. proof: Phase 2 replay and visual verdict on PR #907.
- [ ] AC-4 [local, benchmark agent] Five paired results yield the Linux decision under the rule above, with measured bottlenecks and prioritized fixes for any losses. proof: Phase 3 comparison on PR #907.

## Blocked on

- A quiet RTX 2080 desktop window (owner away 10 min, load1 < 4, GPU < 15% and < 60 °C, Tctl < 80 °C, no foreign GPU tests) for `bench-final.sh all`: the desktop inspect row (AC-2), the desktop replay row and its captures (AC-3), and the timed suite with its decision (AC-4). The 2026-12-13/14 admission monitor waited its full 6 h over 1,007 checks. Load stayed between 30 and 107 and foreign Playwright and CI GPU jobs ran throughout.

## Integration Ledger

| Consumer | Entry and observable result | Evidence |
| --- | --- | --- |
| Generated game | `packages/create-threenative/src/index.ts:391` → scaffold → `src/game.ts` → `packages/runtime-native/spikes/scriptc/run.mjs:100` → linked native player | AC-1 |
| Desktop player | `packages/runtime-native/scripts/package-engine-desktop.mjs` supplies the V8 control. The isolated Scriptw package must present the same game and HUD from its own launcher. | AC-2, AC-3 |
| Benchmark | Desktop playtest inputs or `stress-lab/src/game.ts:46` → presented frames and state → paired host metrics | AC-4 |

## Decisions

- 2026-12-14 (wrap-up) Keep V8 on Linux: no paired timing exists, so no Scriptw win is measured. File the PRD under BLOCKED; the remaining rows need the quiet RTX window only.
- 2026-12-11 (João) Keep the work on PR #907. Assess compiler changes without forking Scriptw.
- 2026-12-11 (plan) Refocus the unstarted PRD-976 on native after the web simulation results. Remove the Chromium baseline, inspection, replay and ranking boxes. Retain the five desktop comparisons and expand compilation and parity to every kit.
- 2026-12-11 (plan) Require the whole app to be JS-free for adoption. The earlier game-only inspection excluded the web HUD and could miss a runtime dependency.

## Execution Phases

The build command runs the compile diagnostic matrix. Inspection, replay and timing remain **planned extensions** to `packages/runtime-native/spikes/scriptc/run.mjs`.
Run from the engine root with `runner=packages/runtime-native/spikes/scriptc/run.mjs`. Keep these flags private to the spike.

#### Phase 1: Build every native entry

**Status:** IN PROGRESS
**Files:** Runtime `spikes/scriptc/run.mjs`, `spikes/scriptc/player.mjs` and `scripts/inspect-js-free.mjs`.
**Implementation:** Isolate output per game, continue after errors and return failure if any row fails. Record the first diagnostic per entry.

Run with a fresh `SPIKE_OUT`, Node 24.22.1, built workspace dependencies, the clean compiler checkout in `SCRIPTW_SRC`, core archives in `TN_ENGINE_LIBS` and renderer archives in `TN_RENDER_LIBS`. The runner prints sorted inventory, compiler and engine revisions, spike and source tree digests, entry SHA-256 and each linked binary SHA-256 or first error. Each child has its own `desktop/<name>/compile.log`. Exit 1 means at least one failed. The linked diagnostic uses Dawn readback and the existing Rust debug archive. It cannot qualify a presented release build.

**Linux x64 run, 2026-12-11.** Base `5936ed9f5a` with this change, Scriptw `1372cc9`, LLVM, numbered bindings, canvas, Stress Lab `f2a76a0`. Exit 1. All 38 distinct entries returned a result. Only Platformer linked. SHA-256 of sorted `name sourceDigest\n` rows was `534e4948ee2eb2af7c5ee9bce401d1eb914b7dbf42f4ed1143b63352f10a509c`. The inspector passed for binary `a83a9b5ed975813d16579a648511498ef0678618434727af73576b0c6155e751` and its scaffold public directory. That check excludes the HUD and packaged resources. The binary exited 1 before frame one.

| First diagnostic | Affected entries |
| --- | --- |
| Missing GroundSnap (20) | action-rpg, arena-fighter, board-party, farming, metroidvania, military-shooter, minimal, open-world, planet-platformer, platform-fighter, portal-puzzle, rhythm, roguelike, rpg, runner, squad-commander, stealth, survival-horror, tomb-explorer, turn-based-tactics |
| Missing AnimationPlayer | adventure, collectathon |
| Missing normaliseToMetres | flight, sailing |
| Missing PathFollow3D | rail-shooter, tower-defense |
| Unbound Renderer, followed by PassNode | starter, stress-lab |
| Missing IVehicleWheel3D, missing RigidBody3D.syncToPhysics | car-combat, puzzle respectively |
| Race incompatible with Scene, orthogonal camera rejected, Prop rejected by user data type | kart, rts, shooter respectively |
| Unbound Audio.setPlaybackRate, frameGroup, fwidth, EdgesGeometry | racing, rain, snow, survival-crafting respectively |

The initial run identified shared character bindings. GroundSnap accounted for 20 first errors, with additional missing skeletal, asset and animation APIs behind it. Address Renderer and PassNode next for the lab and starter. Counts are upper bounds on first errors removed. No compiler change or performance gain follows from these diagnostics. This run moved four explicit undefined physics contexts, one imported physics alias and two kits using previously unbound TSL operations past their original errors.

**Character follow-up.** The Linux player now stages the core grounding, scale and bone helpers. A native frame verified a 2× height adjustment, disabled snap, rate-limited clearance of 1.5, final clearance of 0 and audit error of 0. The single-scene test exercised viewport resize and distinct mouse and gamepad actions. Farming fell from nine diagnostics to three (SkeletalMesh3D, an untyped callback and Assets.model). Minimal also passed its previous GroundSnap error. Neither linked.

**Model loading.** All three native player tests passed before adding model loading. The extended single-scene test then passed with the real mannequin GLB. The native loader exposed 65 bones and seven clips starting with Idle_Loop. The separate lab asset probe walked 70 nodes and rendered one headless frame. This covers the default scene and clips, with no gameplay or visual parity claim.

**Farming follow-up.** Full scaffold entry linked with the native mixer, cloned skeleton, typed sky graph, live lighting controls and normal-map scale components. The Dawn binary and public resources passed `inspect-js-free.mjs` (SHA-256 `9504c601787a7e849b0f1a12e358c86e2d013f0cdadaa4b8c8cb7a3d26c34acb`). The previous binary stopped at `MeshStandardMaterial.normalScale.x`. With the component setter it rebuilt clouds, computed the environment sky and selected high quality, then stopped at `TN_NATIVE_POST_UNSUPPORTED autoExposure` before frame one. No HUD or full application claim.

All three Linux player tests passed, including an independent moving head bone, an unchanged source rig and a crossfade. The player stages single-clip transitions only. Stride retiming, weighted blends and scheduling remain unqualified. Four desktop tests and the root type check passed. One TSL test failed to link against the UI build's image decoder. Both TSL tests passed with the intended core-only archives.

**Second full matrix.** The same 38 sources linked Farming and Platformer (2/38). Targeted follow-ups also linked Arena Fighter, Minimal, Platform Fighter and Rhythm. Each of those four passed binary and public-resource inspection and reached the same auto-exposure refusal before presentation. The targeted runs used staged compiler changes, including incremental builds for Arena Fighter and Minimal. A fresh matrix is required for a combined count.

**Shared kit support.** Native Rapier sensor pairs now feed the shared Area3D implementation. A moving capsule produced one entry and one exit. A seed-42 input fixture exercised the shared random stream, rounded geometry and functional state updates. The HDR test sampled a texture by screen coordinate with a frame-group uniform and read the expected float pixel. These fixtures do not establish parity for the real scenes.

**Third full matrix at `b76932ff76`.** The Linux build visited all 38 entries. Seven linked (Arena Fighter, Farming, Minimal, Platform Fighter, Platformer, Rhythm and Stealth). Thirty-one still failed, including Starter and Stress Lab at the WebGPU renderer binding. These are diagnostic players only.

**Targeted Linux follow-ups.** Military Shooter, Metroidvania, Roguelike and Puzzle each linked and passed the binary and public-resource inspector in individual probes. This brings the cumulative count to 11 distinct entries across revisions. It is not a single-revision result. The first two stopped at auto exposure in the input probe. Puzzle loaded a texture and GLB before stopping at bloom. Roguelike passed bloom in a later probe and refused the remaining high-tier render chain.

**Native bindings.** Focused probes exercised seeded range and pick, geometry merging, mouse edges, mixed vector and record coordinates, Rapier shape hits and wheel state, paths and camera shake. The native mixer produced a weighted foot position of 0.172 and a 2× stride rate. Repeated track access now retains the clip's wrappers. Animation scheduling and external warp tracking remain unqualified.

**Fourth full matrix at `8c49146e83`.** All 38 entries visited. The previous seven plus Metroidvania, Military Shooter, Portal Puzzle, Puzzle and Roguelike linked (12/38). Separate staging probes linked Board Party, Car Combat, Flight and Rail Shooter. They do not count toward this revision. Starter and Stress Lab still fail in temporal rendering bindings.

**Focused checks.** Flight's live glider and belt views passed both touchdown checks and all 60 sampled motion values matched the source simulation. Rail Shooter interpolated position and yaw at fractional ticks. Rain's unmodified noise generator produced 1,048,576 matching bytes in the native volume texture and its material drew a frame. These checks cover components only.

**Structural types.** Squad Commander, Survival Horror, Tomb Explorer and Turn-Based Tactics linked in targeted probes after specializing mutable positions, traversal and target types and expanding fixed tracer tuples. This brings cumulative diagnostic links to 20 across revisions. A shared mesh material slot fixed the generic class trap during Arena Fighter enrollment. Farming and Survival Horror then exposed a second trap in ground measurement.

**Particle and world probes.** Runner and Open World also linked in isolation, bringing the cumulative count to 22 across revisions. A closed-form GPU sprite moved from x=36 to 91 and back to 36 on restart. The Runner dust kernels drew three frames. Spawn-driven particles remain unsupported. A separate world probe exercised the core admission budget, static heightfield mesh and normals and entity snapshots. The synchronous scene loader regression passed for Kart. These are diagnostic checks only.

**Fifth full matrix at `bf247e0f9a`.** All 38 original entry and source hashes were present, with the same aggregate source digest as the first run. 22/37 kits linked. Stress Lab did not link. The ten additions since the fourth run were Board Party, Car Combat, Flight, Open World, Rail Shooter, Runner, Squad Commander, Survival Horror, Tomb Explorer and Turn-Based Tactics.

| First diagnostic on this revision | Affected entries |
| --- | --- |
| Sprite emission | Action RPG, Adventure, Collectathon, Kart |
| Material visibility override | Starter, Stress Lab |
| Audio rate, bus or volume | Racing, Rain, Snow |
| Structural types or camera projection | Planet Platformer, RPG, RTS, Shooter, Tower Defense |
| Soft bodies or edge geometry | Sailing, Survival Crafting |

**Separate Linux builds after the fifth revision.** Action RPG, Kart, Planet Platformer, RPG, RTS, Survival Crafting, Racing and Collectathon linked in focused runs. RPG, RTS and Collectathon reached three frames after fixes to event payloads, camera matrices, mesh access and optional texture maps. Racing presented one 1280×720 frame. The isolated tests compared edge coordinates against Three.js, ran Racing audio on the SDL disk driver with playback rates 0.62 and 2.05, and exercised offline save and reload. These builds do not replace a fresh full matrix. An additional compile probe on the sibling Midway Open Pacific at sandbox revision `f2a76a0` found missing audio types, GLTFLoader, mouse capture and other bindings. Midway is outside the original denominator.

Run `node "$runner" --inspect desktop --suite all` with a fresh `SPIKE_OUT/release` destination. This stages a windowed build per entry, requires an executable launcher and checks the package inspector output against the copied player hash.

**Sixth full matrix at `91807e2540`.** The same 38 source trees produced aggregate SHA-256 `534e4948ee2eb2af7c5ee9bce401d1eb914b7dbf42f4ed1143b63352f10a509c`. 30/37 kits linked. Adventure, Rain, Sailing, Shooter, Snow, Starter, Tower Defense and Stress Lab failed. All 30 matching binaries passed the JS-free inspector against 30 public directories and 27 asset directories, and returned a frame. Seventeen first frames shared checksum 3754689238. Each binary also completed 60 ordered frames in a debugger probe that extended the frame count in memory and supplied keyboard input. These probes do not qualify a packaged game or prove that a loading screen cleared.

**Subsequent focused builds.** The remaining games except Shooter have linked individually, bringing the cumulative count to 37/38 across builds. Sailing and Snow completed 14 frames each, including a 1280×720 Snow window. Starter and the plain Stress scene ran three frames at high quality. Rain rendered three frames with its post effect and loaded three WAVs. Enabling audio produced nonzero SDL disk samples. An X11 test exercised press, drag, release, scroll, pointer capture and keyboard input over 350 frames. Adventure ran three frames at high quality after guarding optional colour attributes, preserving GLB material classes and handling empty material slots. All three had the same checksum, so motion is unverified. Recheck all entries together before counting a pass.

**Seventh matrix at `21d71ba1e9`.** The fresh release run reproduced the sixth source digest. It inspected 16/38 packages. The other 22 failed at staging, compilation or CSS extraction. The first error now takes precedence over catalog startup output. The desktop compiler now distinguishes a fixed post tier from a live getter, annotates empty mapped arrays once, and preserves native material and mesh identities. Separate Linux builds linked Shooter and Stress Lab, bringing cumulative diagnostic coverage to 38/38 across revisions. The single-revision gate below remains open.

- [x] Every game links from a fresh scaffold or pinned lab checkout. proof: `node "$runner" --build desktop --suite all` linked 36/38 directly and 2/2 on retry (AC-1).
- [ ] The staged applications pass binary and resource inspection. proof: `node "$runner" --inspect desktop --suite all` (AC-2).

**Linux link coverage.** All 37 fresh scaffolds and Stress Lab at `f2a76a0e` linked with Scriptw `1372cc95` and the same staged compiler bindings (SHA-256 `f87457ee1c7eaed6d78be48db8a19b4760012e7164885e783038fcf47ff7cfef`). A simultaneous core rebuild temporarily removed generated declarations. Portal Puzzle and Puzzle linked on retry from the same scaffolds after the declarations returned. Rechecked source and entry hashes and executable x86-64 headers for all 38. SHA-256 over sorted source rows was `534e4948ee2eb2af7c5ee9bce401d1eb914b7dbf42f4ed1143b63352f10a509c`. The combined name, source and executable digest was `5d847d92db004436bf8f9a1eefb283693ef41a22f1939125841236ebd6aae4c8`. This checks diagnostic linking only.

**Package follow-up.** The composed Racing HUD lost TypeScript narrowing by repeating a score lookup. Evaluating the helper once fixed the package. Racing passed JS-free inspection and presented 721 frames with 2,926 process samples. Speed rose from 0.012 to 10.303 at the input checkpoint. Its first timing probe produced one GPU timestamp in 721 frames and one usable budget window. The parser rejected the incomplete run. After adding a nonblocking renderer poll at present, a fresh inspected package returned 120 resolved GPU samples in 120 frames with matching speed and progress at both checkpoints. These are separate diagnostic runs. The larger focused suite passed 106 tests, including 40 HUD checks. Both native fixtures for state publication, events, bounds and physics steps passed.

#### Phase 2: Play the packaged games

**Status:** IN PROGRESS
**Files:** Runtime `spikes/scriptc/run.mjs`, desktop player and existing playtest scenarios.
**Implementation:** Verify the running package identity, loaded modules and process tree through the final checkpoint. Compare replays and judge captures before timing each case.

**Native HUD probes.** 24 kit components matched the original React CSS mutations in unit tests. The native layout tests exercised definition lists, keyboard labels, line breaks and live inline SVG geometry and paint. Portal Puzzle and Metroidvania each passed the JS-free package inspector and presented three frames at 1280×720. For a clean scaffold the packager resolves stylesheet dependencies from the workspace without installing into the game. The native host passed all 15 Rust tests. The 53 React, HUD and desktop tests passed. Static HUD generation does not yet cover all game UI or interactive controls. These checks cover neither full interaction nor the reference replays.

**Native CSS and canvas.** The CSS host passed 92 tests across the library, animation and interaction suites with one ignored. The React CSS host and stylesheet checks passed 31 tests. All 36 separately styled kits passed CSS extraction in isolation. Scriptw uses an explicit stylesheet profile for the supported paint operations. The default build keeps the existing compatibility checks. The canvas path test caught a line drawn from the origin when a minimap path started with `lineTo`. After the fix all 61 canvas checks passed. RTS presented 12 frames and the two captures showed the stray line was gone. Independent visual review remains open. In Snow, a slider drag changed the value from 58 to 96. Opening Help and pausing exposed an unbalanced nested colour layer. The new regression test reproduces the panic before the fix and passes with the corrected layer stack.

**Scriptw exposure probe.** A Linux offscreen test using the shared core histogram, temporal adaptation and six local passes measured +1 EV at 0.18 luminance. Doubling luminance to 0.36 produced the expected decay at 1/60 s and the expected local highlight gain. Five three-frame launches exited cleanly after releasing the engine context while the renderer is alive. This fixed-size probe does not qualify any kit, presentation, HUD or visual parity. Other requested post effects still block the full chain.

**Bloom and vignette.** On the Linux RTX 2080, 18% grey produced 0.3920 in the centre and 0.2267 in the corner. A red stripe produced a stronger red halo at x=73 than at x=100. These probes cover a fixed square surface. The full high-quality chain and visual comparison remain open.

**V8 control probes.** Built Platformer, Collectathon, Shooter and the lab with `env -u THREENATIVE_ENGINE_PLAYER pnpm build --target desktop`. Used local workspace links in disposable scaffolds and the lab copy because its old tarball paths were absent. Removed the unused procedural-animals dependency from the copy. The first three used the prebuilt player. Platformer reported a startup stall, Collectathon exceeded the p95 budget and both recorded console errors. Desktop declined Shooter’s visual assertion. A separate capture attempt timed out after 180 seconds. None counts as parity.

The original packaged host omitted both lab switches. The rebuilt V8 player (SHA-256 `50f7f122ab422f5ca87fc8fd02fef783b2af5e29a6327a064d92094648acec4a`) passed both switch checks. Launched the repackaged lab with the two requested environments. Verified the running executable and game.js path through /proc, native V8 profile, wall clock, first present, startup ready and published stress reports at 1280×720. Both reported all eight base layers at load 1, seed 90210, real 120 crowd and 300 bodies, max 300 and 800. Camera parity and HUD interaction remain unverified.

**Scriptw diagnostic player.** Roguelike submitted its GPU sky but the first contact pass returned false before the sibling renderer had finished filtering the environment. Polling that bake with a 30-second deadline allowed three frames and clean termination in an isolated probe with ACES fallback. A separate native filmic probe returned RGBA (182, 182, 182, 255) at 2× exposure for mid-grey. A five-tick native recording replayed through the core driver with seed 90210, key and pointer releases and 2× pointer scaling. No packaged replay, HUD or visual verdict follows from these tests.

**Native frame readback.** Roguelike, Puzzle, Arena Fighter and Turn-Based Tactics each completed three frames. The Puzzle startup callback now creates crates before teardown. Transparent draws report their depth-derived normals without failing presentation. I inspected the 128×128 readbacks for the first three games. The repeated first checksum 3754689238 in Roguelike and Arena Fighter was the loading bar. Subsequent captures showed a dungeon, two fighters and the Puzzle board with crates. Binary and public resource inspection passed for Roguelike, Puzzle, Arena Fighter and Farming. Farming initially aborted during ground measurement. A shared geometry slot and native skin matrix refresh then produced three frames with the farmer visible on the field. The rebuilt binary passed inspection again. Survival Horror and Tomb Explorer also completed three frames with native skin updates. These probes have no interactive HUD or matched V8 captures.

**Linux window and HUD probe.** Build the workspace and renderer archives with SDL3 and build the native CSS library with `cargo build --release --locked --lib --manifest-path packages/runtime-native/native/css-ui/Cargo.toml`. For an installed Roguelike scaffold, run `node "$runner" --player "$GAME" --canvas --frames 720 --package` in a fresh `SPIKE_OUT`, then launch `"$SPIKE_OUT/linux/play"` on X11. Omit `--frames` for interactive play. The build lowers the supported read-only HUD JSX to native CSS mutations and extracts styles at build time. Unsupported components still fail compilation. The default window is 1920×1080. Set `TN_SCRIPTW_WINDOW=1280x720` for the smaller viewport. A supplied `TN_PLAYER_KEYS` replay takes precedence over SDL keyboard input.

Roguelike passed binary and resource inspection. With scripted input at 1920×1080, turn 0 at tick 60 became turn 1 at tick 120 and stayed there through tick 720. At the final debugger checkpoint no script libraries or children were observed. Explicit HUD teardown removed the Rust shutdown panic. In a separate 1280×720 window the same live Right key that previously left the HUD at turn 0 advanced it to 1. The latter executable passed inspection and presented 720 frames. The Scriptw scene looked brighter than V8. The meter read 0 stops and invalid luminance at ticks 10, 60 and 120. The target renderer had deferred the GPU submissions needed for its environment bake. Flushing those submissions and waiting for completion before sampling gave 0.313487 luminance and 0.199663 stops at tick 10, against 0.313366 and 0.200150 in the V8 control. A fresh 1920×1080 run showed turn 0 changing to 1 on live input and reached 720 presented frames. No matched visual verdict or qualified timing yet.

**Package checks.** The corrected Roguelike package, Runner (180 presented frames) and Minimal (20 presented frames) passed binary and resource inspection. Minimal has an in-scene HUD. The packager rejects a separate native UI directory it cannot lower. A mixed-version build of Roguelike omitted CSS and failed at attach. Repackaging the same binary with the active HUD selection restored the overlay. Treat the static inspector as a check for scripts only.

**Linux replay transport.** The planner loads all 37 scenarios, preserving their assertions for evaluation. It handles the opening resource barrier in Arena Fighter, release ticks and a separate warm-up clock. The 721-frame Platformer diagnostic presented at 1920×1080. At frames 60, 120 and 721 the published x coordinates were −5, 3.18278431892395 and 4.015480041503906. Coins were 0, 5 and 6. Record the mesh pose separately because the published position can precede the physics solve. Arena Fighter reached the requested phase after 120 neutral ticks. Both desktop and replay suites passed (17 tests). V8 comparison remains open.

- [ ] All applications pass runtime inspection and replay against V8. proof: `node "$runner" --replay desktop --suite all` and PR #907 captures (AC-2, AC-3).

**Native replay checks.** Platformer presented 721 frames. Restoring automatic batching closed a ten-object difference. Object counts matched V8 at 767, 783 and 743 at frames 60, 120 and 721. Camera position, player pose and 20 published gameplay fields matched. Scriptw completed 960 frames in both lab presets with 120/300 and 300/800 crowd/body counts. These runs predate the expanded scene checks. Rain and Snow responded to live slider, preset and pause input. The full visual review and all-kit comparison remain open.

**Midway and Starter, 2026-12-12.** Midway's native UI parity passed 1,015 samples, including opening the map with a real click. Launch and cockpit reached a second failure after the audio repair. A debugger caught the generated union check rejecting a legitimate null landing selection in updatePlayer. The focused nullable-read test now passes and the rebuilt package passed JS-free inspection. Flight retest pending. Starter's screenshot trace jumped from 12,928 to 8,914 ms when the renderer alternated between two clock origins. The runner now uses one monotonic clock. The native timer regression test failed before the fix and passed afterward.

**Racing and state probes.** [Racing's two runs](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/race-new) received NEUTRAL at frames 60, 120 and 721. The camera, cars, trees, shadows and lap HUD matched after splitting the tree instances into arcs. Survival Horror and Open World preserve HUD readiness through reset. Snow samples pending rows after its surface probe. Sibling renderers share the owner's shader clock so a late draw measures the same particle age.

**[Platformer](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/timed/platformer) · NEUTRAL.** All six matched views passed review after correcting capture timing. Both arms show 00:12, six coins and checkpoint 1 at frame 721. The HUD blur and waterfall particles vary slightly.

**Counted frames and budgets.** The laptop V8 host now draws each counted tick and stops idle redraws between replay commands. Open World, Portal Puzzle, Squad Commander and Tower Defense matched after queuing mixer ticks through scene update. [Open World](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/timed/open-world) and [Collectathon](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/timed/collectathon) each received NEUTRAL on six frame pairs, two runs per arm. Open World's HUD text was slightly narrower. Collectathon showed dust, sparkles and one coin at frames 120 and 721. The [V8 Rain pass sizing comparison](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/rain-size) received NEUTRAL on all six pairs. Rain passed replay without differences or capture drift. The [Scriptw HUD fix](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/rain-hud) received IMPROVEMENT on six pairs. The four slider fills meet the thumbs and the lightning notification clears by frame 721. [V8 versus Scriptw](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/timed/rain) received NEUTRAL on six pairs, with a more opaque panel on Scriptw. FPS differed between captures.

The previous 20,000-object observation cap truncated the 24,575-object Max scene. Both observers now share a 32,768-object cap. The focused tests cover resolved GPU sample age, frame counts, post draws, storage reads during settle and compute order. The laptop root typecheck passed before the projected animation rate experiment.

**Debian replay, 2026-12-12.** The 1280×720 Intel Iris Xe runs matched Adventure, Tomb Explorer, Survival Horror, Puzzle, Racing, Runner, Portal Puzzle, Squad Commander, Snow, Collectathon and Tower Defense after the initial 22 passes. The comparison records frame costs separately from authored state and checks the quality policy, including the fallback reason. On Stress Lab Max the Scriptw fixed-step replay took 189.02 s for 900 counted ticks (15 simulated seconds). The last reporting window showed 4.74 FPS on Scriptw and 20.29 FPS on V8. These are diagnostic runs. Draw counts still differ and neither rate qualifies as an RTX 2080 result.

**Replays and presentation.** The laptop's V8 texture test reproduced a fresh image object on every read of an unchanged native sky. It passed with a stable live image view. The [paired Scriptw captures on PR #907](https://github.com/ThreeNativeHQ/threenative-engine/pull/907) received IMPROVEMENT on Platformer and Kart, two runs each. The original Midway Scriptw loading and briefing scenarios passed, including the click after 420 ticks. The native selection, throttle and boot scenarios also passed. The launch trace reached AudioBus.start with a missing per-cue override converted into a numeric NaN. The corrected call omits the optional argument and keeps volume validation. The revised package passed JS-free inspection. Launch and the full click sequence still need a rerun.

**Sky and post effects.** The sky uniform test reproduced two draws without the in-place vector edits. Both draws now see their own values and the frame callback runs once. The [12 paired sky frames](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/sky) received IMPROVEMENT. On Platformer, independent two-run comparisons at 60, 120 and 721 received IMPROVEMENT for [SMAA](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/post/smaa) and NEUTRAL for [SSR](https://github.com/ThreeNativeHQ/threenative-engine/tree/prd976-screenshots/parity/post/ssr). The judge could not distinguish a repeatable reflection on these surfaces. A separate V8 comparison found a stale HUD at 721 and remains open.

**Replay coverage.** 32 of 39 distinct rows passed across laptop runs. Tower Defense passed after a second draw in the same simulation tick stopped counting as another tick of stationary geometry.

**Animation.** After a transition, Portal Puzzle advanced the jog clip at 0.707 instead of 0.15. Using the same native mixer tick as V8 on steady loops and resetting stride history after a fade cleared the Portal Puzzle and Squad Commander differences on the laptop. Both replay rows passed with no uncompared fields.

**Capture cadence.** The native host previously rendered the V8 control per tick only with metrics enabled. It also kept drawing idle frames during mailbox requests (304 draws in a 300-tick Max window). Counted captures now request the same per-tick draws without a meter. After the first driven step the host services idle requests without extra frames except for screenshots. The laptop player relinked, and the capture and flag tests passed.

**Stress Lab build mismatch.** Scriptw's Max profile included native physics in 312 of 500 main-thread stack samples. Scriptw had built the unoptimized Rust archive while the V8 CMake cache selected release physics. The Scriptw linker now takes that same archive, rejects a configured debug path and builds with Cargo release flags on renderer-only builds. The unit check passed. The rebuilt Max package passed JS-free inspection and its link manifest names V8's release archive. On the same laptop the final 300-frame Max window improved from 4.74 to 11.41 FPS, with median update time down from 195.09 to 6.56 ms and a GPU median of 85.57 ms. Real reported 19.14 FPS with 2.53 ms median update and 50.10 ms median GPU time. These are fixed-step diagnostics. Both lab presets still differed on shadow triangle counts.

**Debian gate, 2026-12-13.** Midway ran live at 13.3 FPS on the laptop because 92% of main-thread samples sat in its own per-node matrix walk. Midway installs that walk only when the scene walks itself. Core turns that off at startup and runs one native walk that skips hidden subtrees. Scriptw now does the same (6141f21ebd). In one job on the same laptop, live Midway reached 32.6 to 32.8 FPS on Scriptw and 25.2 to 25.4 FPS on V8, with V8 GPU p50 near 35 ms. All 15 Midway Scriptw scenarios passed on the build before the walk change. After it, 14 passed in one run and `briefing` passed 3 of 3 reruns. The Scriptw suite passed 191 of 191 tests and all 38 kits built from current templates. The replay passed 36 of 39 rows. Action RPG and Car Combat reset `uiReady` on scene entry after V8's UI had already announced itself. They pass after the reset leaves the UI connection alone (ffb01651a1). Shooter differed in enemy walk phase from frame 180 because of two bugs in core's hand-back tick, which V8 runs and Scriptw mirrors correctly. The tick cleared the JS-banked time of the current tick, and it measured stride with no body, so it floored the incoming clip's rate to 0.15 for one tick. Core now keeps that time and measures nothing on a hand-back, as its own comment says. `animation-batch-player.spec.ts` failed before each fix (0.3 then 0.315 against 0.4) and passes after them. The core suite passes 5274 of 5274 tests and the shooter row passes with 0 differences. The V8 canvas `globalCompositeOperation` support was judged NEUTRAL on 8 of 8 Midway explosion frames, 2 runs per arm.

**Scout fixes, 2026-12-13.** Two read-only DeepSeek scouts compared Scriptw with core and found four behavior gaps. Each one has a test that failed before its fix and passes after it. A paused frame no longer reads input, ticks the scheduler or dispatches pointer events, as in core (`game-frame-loop.ts:831`). Game state now publishes after the world draw, so a value written at render time reaches the UI in the same frame (`game-frame-loop.ts:754-757`). The rig honors the `updateRate` override and reports `updateRateReport` (`animation.ts:735-753`). It also has `stop()`, and `dispose()` clears its state (`animation.ts:1743-1765`). A fifth finding, a clip map in `requiredClips`, is not supported: Scriptw's compiler rejects its union array type (SC2009), and no kit uses that form. On the laptop, after these fixes, the Scriptw suite passed 195 of 195 tests, all 15 Midway scenarios passed, all 38 kits built and the replay passed 39 of 39 rows.

**Wrap-up gate, 2026-12-14 (`682bd73f67`, `develop` merged).** One revision on the Debian laptop: the Scriptw suite passed 199/199 tests in 23 files, all 38 entries linked and all 39 replay rows matched V8, Stress Lab Max and Real included. Root `pnpm typecheck` passed. The merged native contracts passed: CSS overlay, audio graph, QuickJS host and 43 runtime-next contract tests. Midway certified 15/15 and its briefing scenario passed 10 runs in a row. Fixes, each with a test that failed first: Scriptw reduced motion follows `TN_UI_REDUCED_MOTION`, else GTK `gtk-enable-animations` (Rain at pin 1 and pin 0 matched V8 in both players). A stylesheet posted after a hover no longer panics stylo. The source-list guard excludes the Scriptw render glue. Every kit ships the Shooter's backlight source. The Scriptw texture option takes three's `Wrapping`.

#### Phase 3: Decide whether to replace V8

**Status:** IN PROGRESS
**Files:** Runtime `spikes/scriptc/run.mjs`, `scripts/stress-fair.mjs` and playtest performance parser.
**Implementation:** Start V8 noise checks independently. Rank only matched, parity-qualified pairs. Apply the decision rule to all five cases.

**Timing harness.** The cold launch probes reached first presentation on both players. The builds differed and host load exceeded the limit. Two V8 Platformer replays produced 1,322 measured frames. No qualifying window or adoption verdict yet.

**Timing excluded.** Ryzen 9 5900X, RTX 2080, driver 620.73.04. The perf parser accepted both lab logs and marked absolute results invalid under host load (40.98 at parse time). The measurement and build locks were held by another run when checked. No noise floor, paired window, frame saving or regression estimate is qualified.

**Timing blocked, 2026-12-14.** The admission monitor kept every gate and waited its 6 h limit. The last check read load1 45.55, GPU 42 %, Tctl 80 °C and three foreign headless Chromium GPU processes. No timed row ran.

- [ ] The timed suite produces noise bounds and a paired verdict per workload. proof: `node "$runner" --baseline desktop --suite timed` followed by `node "$runner" --assess desktop --suite timed` (AC-4).
