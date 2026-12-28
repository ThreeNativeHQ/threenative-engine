# PRD-975 — Give scriptw public engine bindings for game code

**Status:** PARKED (owner, 2026-12-24). The whole-game player gets no more work, and its CI census covers only the starter kit and Midway. Open boxes stay open and unproven. Reopen when the C++ engine runs on an iPhone and measured game code misses the frame budget, or when a paired run on a real game shows a Scriptw win. See [where Scriptw fits](../../../architecture/NATIVE-ENGINE-DECISION.md#8-where-scriptw-fits-assessed-2026-12-24).
**Priority:** P2 — The private adapter cannot support a real game or release its memory views.
**Complexity:** 10 (HIGH) — 11+ implementation files (3), player module (2), shared view lifetime (2), independent compiler build (2), scriptw API (1). Risk override remains HIGH for public ABI compatibility.
**Owner:** João
**Work package:** N05 — [Native TypeScript qualification](README.md)
**Depends on:** None. [PRD-974](../../BLOCKED/requires-public-column-abi/PRD-974-scriptc-compiles-game-logic-over-the-engine-abi.md) supplies evidence. Its open speed target does not gate this work.

## Context

The owner wants to assess ahead-of-time game code on the kits and Stress Lab (2026-12-11).
PRD-974 parked scriptw. Its Linux x64 test changed 4,000 meshes without drawing them.

| PRD-974 evidence | Result |
| --- | --- |
| AC-2, median game time | By name 2.55–2.66 ms, numbered calls with direct position access 0.77–1.30 ms, V8 0.43–0.67 ms. The 100-mesh control reached parity. |
| AC-2, CPU profile | Engine math, ABI work and game code each took about one third. The ABI cost includes handle lookup, getValue and setNumber. |
| AC-3 and AC-4 | The binary passed the JS inspector. RSS grew 0.31% in 10,000 mesh and closure cycles. That test disabled direct memory access. |
| Phase 3, file analysis | Platformer 5/43, shooter 11/52, collectathon 6/34. Only 22/129 files passed. No game.ts or main.ts passed. |

The counts below overlap. See `~/.cache/scriptw-spike/coverage/agg.json` and `runs/<kit>/<file>/result.json`.
The analyzer used the WasmGC condition. A clean file does not prove that the game links.

### Remaining work in priority order

1. **ThreeNative, ABI.** The spike uses private slots and pins views until exit. Rotation and quaternion writes need a change notification.
2. **ThreeNative, Three.js bindings.** SC0001 affects 61 files. Unsupported exports affect 21 for `three`, 11 for `three/tsl` and two for `three/webgpu#StorageBufferNode`. Six hit setter-only fields. Four hit attribute maps.
3. **ThreeNative, game runtime.** SC2013 affects ten core consumers and 17 more through imports. Five reach physics. The native physics crate exists. Its desktop adapter expects V8.
4. **ThreeNative, entry points.** Separate browser startup from game logic. Stress Lab also needs the imported add-ons and a real render loop.
5. **scriptw author, compiler.** Resolve the language errors below after the binding errors no longer hide them.

**Outside the compiled graph.** SC1010 affects 22 files with React or `@threenative/ui` imports.
[PRD-217 runtime rules](../../../../packages/runtime-native/AGENTS.md) put the default HUD in the platform web view.
Linux uses WebKitGTK. The scene stays in the player. Compile the default export of `src/game.ts`.
Keep `src/main.ts`, CSS, hot reload and DOM mounting in the browser shell.

## Solution

Use `packages/runtime-native/` as the base for runtime paths below.
Keep the opt-in player and the public replacement for `spikes/scriptc/direct.cpp` in this package.
Put slot access inside the engine. Keep the old runner as the reproducer.
Use the fork at `~/.cache/scriptw-spike/src`, commit `1372cc9` (knervous/scriptc, scriptw 0.5.1).
Build the native target from source with LLVM 22 and the Zig runtime pack. The npm package lacks this target.

Use `docs/linking.md`, `scripts/bindings/generate.mjs` and `tests/link-engine/engine.h` in that checkout as the consumer contract.
Use the existing generator with `catalog`, `specifiers`, `engine.prefix` set to `tn`, and `engine.numbered` enabled.
Keep `values`, `parts`, `callbacks`, `flush`, `memory`, `columns` and `link` in the binding configuration.
Use the same definitions for native FFI and the Wasm imports. Reject a version mismatch before construction.

## Non-Goals

Keep V8 as the default. Do not change game rules, replace the renderer or implement a second physics engine.
[PRD-976](../../BLOCKED/requires-quiet-rtx-desktop/PRD-976-scriptw-kits-and-stress-lab.md) owns game qualification and timing.

## Acceptance Criteria

- [x] AC-1 [local, engine agent] The generated native consumer gets the V8 world matrices through public headers alone. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --arm scriptw --fast --runs 3 --check-against v8` Three 4,000-mesh runs matched V8 at -18069.729717.
- [x] AC-2 [local, engine agent] The WasmGC consumer gets the same checksum through the public Wasm exports. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --web --runs 3` Node 24.22.1, three rounds, all five arms matched -18069.729717.

## Adoption decision, 2026-12-11

**Web. Keep the current engine and prioritize its JS bridge.** The scriptw version beats the existing bridge in this workload. A small JS control that uses the same leased memory beats scriptw in every paired round. It only implements the position and rotation operations exercised by the workload. Production integration would need the complete API, heap growth, ownership and tracked-transform tests. Measure rendered frames before changing defaults.

**Native. Keep V8 as default and retain the JS-free player as an experiment.** The Linux fixture proves that a rendered tick and direct physics can run without a JS engine. Platformer compiles without JS but stops at auto-exposure before frame one. Collectathon and Shooter still fail type checking. The opt-in host now reuses Dawn across frames but still reads back every offscreen frame. Its time cannot represent a shipping game loop. A web-view HUD would also reintroduce JS.

| Game entry | Chromium WasmGC with JS host | Linux LLVM with no JS engine |
| --- | --- | --- |
| Platformer | Matched state through tick 420 | Compiled and passed JS_FREE_OK. Stopped at auto-exposure before frame one. |
| Collectathon | Matched state through tick 420 | 2 missing exports at initial type checking. AnimationPlayer and GPUParticles3D still pull in unsupported dependencies. |
| Shooter | Matched state through tick 420 | 55 SC0001 diagnostics. The extra plugins take it outside the typed scene adapter. Missing replay, skeletal animation and gameplay record support. |

The latest Linux check used the updated Platformer and Collectathon scaffolds and the original Shooter snapshot. The browser runs used the PRD-974 snapshots. These results cover game entries, excluding the browser HUD. No complete native kit has a measured gameplay frame.

### Returning to V8

From the kit directory on Linux, run `env -u THREENATIVE_ENGINE_PLAYER pnpm build --target desktop` and launch `./dist-native/<project>/<project>`. The standard build picks `tn-native-engine-player-v8`. The opt-in Scriptw runner writes only under `SPIKE_OUT`. Keep failures visible and measure each engine separately. All 17 desktop packaging tests passed, including the player resolution and launcher assertions. These tests do not run the full game.

### Native device reuse

The Linux headless player created a Dawn device, renderer and render database per frame. Reusing all three reduced median process time for 12 frames from 3,150.4 ms to 457.3 ms (6.9×). Five runs per binary alternated order. Each included startup, physics, rendering, pixel readback and shutdown. The fixed-camera player fixture returned the same 128×128 checksum (4223126981) on all 120 frames. Device initialization dropped from 12 to one per process. These timings compare two Scriptw binaries, with no V8 control or kit FPS measurement.

### What improved the web result

Eleven fresh-process rounds on Linux x64, pinned to CPU 8, alternating order. Each process ran 300 frames of the same 4,000-mesh update with 30 warm-ups. Every checksum was `-18069.729717`. Cells are medians of the process medians in ms. Node 24.22.1 ran the web code without drawing. Concurrent load varied. Each row uses its own median, while the paired percentages below use the median of per-round ratios.

| Game path | 4,000 meshes | 100 meshes |
| --- | ---: | ---: |
| JS bridge before the Vector3 change | 1.451 | 0.038 |
| JS with public memory views | 0.712 | 0.028 |
| scriptw WasmGC with public memory views | 0.850 | unmeasured |
| Vanilla Three.js in V8 | 0.553 | 0.012 |
| scriptw native | 0.663 | 0.010 |

- At 4,000 meshes, WasmGC used 25% less time than the original bridge in the median pair. Direct JS used 21% less than WasmGC. Both won 11/11 of those comparisons. Native scriptw took 18% longer than vanilla V8 in the median pair. The native control runs upstream Three.js, so it does not compare the two players on the same renderer.
- `run.mjs --web --runs 3` includes both bridge paths, vanilla and both WasmGC variants. The final three rounds measured 3.112–4.961 ms by name versus 0.695–0.808 ms with direct views. Numbered calls and memory access were enabled together.
- A sampled WasmGC mover phase attributed 1,574 of 2,441 samples to engine Wasm. About half of those were under rotation notification and half outside it. Try reducing notification and matrix work before maintaining a compiler fork. Preserve immediate quaternion reads and Euler order.
- A private copy of generated bindings tried direct typed-array access guarded by `place.direct`. It won 7/15 follow-up pairs with a median time ratio of 1.005. More aggressive inlining and changing the optional Vector3.set parameter also showed no reliable benefit. Investigate optional-number boxing and redundant index checks with the compiler author. The fork remains unchanged.

### Kit decision after measurement

**Keep JS for web gameplay.** A release WasmGC build of each game reached the play scene, but each took more simulation time than its JS control. The host supplies the installed core, physics and upstream Three.js modules. Shooter's GPU sky extends the page's WebGPU Node and stays on that page. This check uses the game default export, with no React entry. It does not measure the owned Wasm renderer or establish FPS.

Chromium 151.0.7922.34, three fresh page pairs per kit and configuration, reversing order each round. The playtest bridge advanced seven batches of 60 fixed ticks with no input and rendering disabled on the advance. Drop the first batch and take the median of the remaining six times per tick, then the median across runs. All 18 pairs reached tick 420. Initial states matched exactly (55 fields total). Final published states matched within 1e-10 for numbers and exactly for other leaves. No assertion covers every internal transform or the pixels.

| Kit | JS ms/tick | WasmGC ms/tick | JS paired with split ms/tick | Split WasmGC ms/tick |
| --- | ---: | ---: | ---: | ---: |
| Platformer | 0.542 | 0.940 | 0.517 | 0.782 |
| Shooter | 0.557 | 1.150 | 0.512 | 1.489 |
| Collectathon | 0.417 | 1.891 | 0.290 | 1.039 |

Each JS control is the same source. Load varied, so compare within a run. With the split, the median paired WasmGC/JS ratios were 1.90, 2.89 and 3.83 respectively. The split speeds up startup on collectathon. There is no consistent simulation win across kits.

Run from this worktree with the PRD-974 scaffold snapshots, built workspace packages, Playwright Chromium and Node 24.22.1. Omit `--host-render` for the first pair of columns. The option moves render modules except indexed quality tables, Course and Pickup onto the page. It prints the host imports. Scriptw compiles the remaining bundled code with its native dynamic value model, release checks on and no runtime error fences allowed.

```sh
for kit in platformer shooter collectathon; do
  node --experimental-wasm-rab-integration packages/runtime-native/spikes/scriptc/run.mjs \
    --web --player "$HOME/.cache/scriptw-spike/coverage/kits/$kit/src/game.ts" \
    --host-render --ticks --runs 3 || exit 1
done
```

- The compiler cannot extend an imported host class. Bundle the engine's Scene base and pass the start scene's static state through the public initialState option. Lower the platformer's fixed backdrop tuple into indexed loads. Collectathon initially hung in quaternion interpolation because flatMap kept 33 host arrays nested. Returning four compiled numbers per sample gave 132 numbers for 33 keys. The load check now rejects a bad stride.
- In the first Chromium probes, collectathon sky preparation took 10.7–15.7 seconds under Scriptw. With the split the recorded times were 414, 478 and 323 ms. Planting took 201, 195 and 144 ms after moving Course with its foliage callbacks. These are development cache misses. In an isolated Node run, moving smoothstep and sun coordinates inside the compiled loop cut the two 2048-wide calls from 7.47–7.60 s to 5.38–5.87 s. A typed specialization with fixed palette inputs took 0.70–0.76 s and JS took 0.37–0.64 s. The 8,388,608 output bytes had the same SHA-256 in all four paths (`dbd51cc0b795389103e0c9a6d12197e11718810b226c804c5679dfcb07bfed49`). Only the module split ships in this experiment.
- A CPU profile of the render-helper split found 567 of 995 fixed-step samples under playtest contact discovery. Reading compiled entity fields through proxies costs time. The engine test requires discovery of newly attached contact adapters on every tick. Keep it active. A compiler bulk field reader that respects dynamic properties would be worth testing.
- The existing browser bridge now fetches the current heap once per contiguous Vector3.set. Debug tracking and coercion retain scalar writes. Red before the fix (six scalar writes), green after it, including heap replacement and omitted z. In 13 alternating pairs of 4,000-mesh runs pinned to CPU 8, the new bridge won 10, with median paired time down 9.5%. Medians were 1.623 and 1.502 ms. The separate three-round AC-2 rerun gave 0.842 ms for the updated bridge, 0.561 ms for the partial direct JS control and 0.926 ms for fast WasmGC. All checksums matched.
- Local checks passed on the changed paths. 78 native ABI tests, 13 scriptw and registry tests, 80 browser math and binding tests, root and three-native typechecks. Churn repeated with 300 claims after warm-up and zero at exit, RSS +3.88%. No full CI, mobile run or rendered performance qualification.

## Blocked on

- The raw generator treated Skeleton's bone array as an internal Handle and refused CompressedTexture's mipmaps. The Linux adapter now passes bone handles and lends inverse matrices for the duration of construction. The real Three.js comparison matched a two-bone rest pose (2, 3) and supplied inverse matrices (4, 6). A two-level 4×4 BC7 texture preserved the caller's array, dimensions, sampler, format, color space and version (2 after two updates). Replacing level zero with 15 bytes instead of 16 was rejected by the native ABI. Tested resident Uint8Array levels only. All 15 focused tests, root typecheck and both three-run checksum checks passed.
- The pinned generator truncates optional object-array and unknown-image constructors. Minimal input is the checked-in catalog and bindings with `new AnimationClip("move", -1, [track])` or `new Texture(image)`. The declaration test inspects the generator's unbound list. The spike now adapts AnimationClip tracks, blend mode, canvas-backed Texture, ExtrudeGeometry and RenderTarget. Other browser image sources remain unsupported. BufferAttribute.array is a Float32 snapshot and cannot promise live integer storage.
- All three native kit entries passed binding generation. Before the output binding, all three failed Scriptw type checking. `run.mjs --player <kit>/src/game.ts --canvas` reported one SC0001 diagnostic on the updated platformer (34 initially, 28 before InstancedBatch, 27 before mergeByMaterial, 25 before the typed scene adapter, 17 before the spring arm, viewport and loading mesh fixes, 13 before the renderer bridge and 2 before loading services). Collectathon last reported 26 diagnostics before the viewport changes. Shooter last reported 55 before the adapter and uses additional plugins. The player and Skia shared a duplicate dl link entry. Deduplicating it cleared SC5001 and the JS-free player fixture passed with canvas enabled. Shooter also stores gameplay records in userData. The native fixture uses direct Rapier with shared character, rigid body, collider and moving-platform logic. Full native games remain unqualified.
- A compile-only probe re-exported WorldEnvironment from the declarations in the generated build directory. This exposed 16 later diagnostics, including failures caused by importing declarations themselves. Nine remained after giving setupLighting the shadow settings record it expects, using Fox directly as the checkpoint target, narrowing the optional body before reading velocity and keeping the material restoration map at Material width. The material changes below cleared two more. The seven remaining diagnostics in the probe involve the declaration import or setupPost. At this point the normal build still needed a WorldEnvironment binding. Live exposure and Unreal bloom require per-frame render targets, so substituting a static exported graph would not qualify the kit. The native shadow fixture, 202 scaffold, Platformer and backlight tests and root typecheck passed. Chromium 151 matched the initial 20 fields and 420 fixed ticks with host render helpers. No native FPS claim.
- The native fixture now imports Platformer’s material lighting controller and checks the browser-only material gate. Scriptw rejected object-literal accessors and lost the live getter on conversion to a record. The kit now owns a concrete control class, and the generated native module retains that type across the shared shader interface. The standard material binding reports the physical subtype, so the shader’s physical-material guard narrows without a dynamic object. Live overrides, stale environment rejection and original material restoration passed. All 14 Scriptw checks, 207 Platformer, backlight, shared render and scaffolding tests and root typecheck passed. Chromium 151 again matched all 20 initial fields and 420 fixed ticks with host render helpers. No visual comparison or frame-rate claim.
- The typed fixture now uses Platformer’s loading screen. It decodes a 1 × 1 PNG with the engine decoder, draws an opaque orthographic cover, exits during startup and checks that the next scene lifts its cover. Exiting early left the first cover attached, so Play now calls its loading controller’s finish on exit. Scene progress covers entry, and launch readiness follows the first successful world readback. Transparent overlay composition remains unsupported. The Scriptw build specializes the loading host parameter and carries the mesh factory’s return type onto its constructor in generated sources only. All 14 Scriptw checks, 40 Platformer and shared loading tests and root typecheck passed.
- The pinned compiler emitted a promise adapter without linking scr_dyn_new_promise_adapting (SC5004). The Linux player includes the existing runtime pack’s scr_async_dyn.o in its archive for on-demand linking. No compiler source changed.
- Rebuilt Collectathon after binding core’s WaveField and accepting zero-argument authored stage factories. The initial Linux typecheck now reports AnimationPlayer and GPUParticles3D. These two imports hide larger failures. In separate throwaway generated modules, re-exporting core/src/animation.ts produced 387 diagnostics and core/src/particles.ts produced 230. Both probes included transitive browser renderer and asset modules. Counts overlap and predate the deltaTime fix. The compiler needs a smaller native dependency graph and concrete track, mixer and compute bindings.
- The generated WaveField retains core’s CPU and TSL math with concrete arrays, node types and tuple narrowing. In the typed Linux player a 2×2 float target stored the first two Collectathon waves’ XYZ normal and height at (1.5, 2.5) and 0.125 s. All four components matched the CPU sample within 0.0001. All 11 wave-field tests passed. The headless direct path accepts an empty authoredStages factory and rejects a nonempty list. The real kit still needs the post chain. The shader fixture first rejected the missing deltaTime export and then matched WGSL with time.sub(deltaTime) on Linux and WasmGC.
- The typed scene adapter now specializes asset builders using the TypeScript return type at each call. It keeps one concrete signature for a callback passed by value, refusing conflicting shapes. Like native core without CacheStorage, each call rebuilds the arrays. The single-scene test failed on missing IAssetLoader and memo before the change. It passed with mixed Uint8/Float32 data, async Uint16 generation, two different Float64 planting results for the same key and an empty-key rejection. All three player tests and root typecheck passed. Rebuilding Collectathon reported four SC0001 diagnostics, down from seven. Its sky and planting records now typecheck. Whole-kit execution remains open.
- The headless player now reports no pointer capture or temporal upscaling and a fixed resolution scale of one. The single-scene test first failed on those queries and lodPixelScale. It then passed for both a 57-degree perspective camera and an orthographic camera at zoom two. The full Platformer binary again passed inspect-js-free.mjs and stopped at TN_NATIVE_POST_UNSUPPORTED autoExposure. Collectathon dropped from 11 diagnostics to seven.
- Compiler reproducer for generated assets. Storing `async function memo<T extends object>(key: string, build: () => T | Promise<T>): Promise<T> { return await build() }` as a field (`readonly memo = memo`) produced SC2005 on the generic function value. Collectathon passes the function into buildCourse. Importing the memo shape directly also pulled browser Cache API dependencies into native type checking. Removed this experiment. The compiler needs concrete callback signatures for sky and planting records.
- Rechecked Linux builds with `run.mjs --player <kit>/src/game.ts --canvas`. Midway reported 129 SC0001 diagnostics after adding flight math, reference-valued userData, frame callbacks and chained shader operations. Collectathon reported 11 and Shooter 55. The three player fixtures checked callback removal, dispatch order across scene changes, air density and object identity. All 15 focused tests and the root typecheck passed.
- The next Midway build resolved the remaining imports by projecting the headless renderer type and specializing a local helper whose first argument is always the imported Three namespace. That exposed 11 missing members. The player fixture verified four runtime type tags, linear and radial Skia gradients, a clamped RGBA pixel round trip, native animation track types and aliasing, and recursive versus shallow ray hits. Ray hits currently expose distance and point only. Gradient fills are scoped to one context. The full game passed binding generation and failed type checking with 204 SC0001 diagnostics, including AudioBuffer, asset model loading, pointer input, userData and missing core exports. All 15 focused checks and root typecheck passed. No Midway executable or gameplay result.
- Midway Open Pacific (fac4126, isolated source copy) first failed TN_PLAYER_CONFIG because the player required Rapier. A single-scene fixture now verifies a scene-local state import, spread key bindings, perspective camera settings and a 60 Hz step without a physics plugin. All three player fixtures passed. Midway next reported 10 unsupported exports. Exposing six existing engine shader operations and live uniform arrays reduced that to three (WebGPURenderer, WebGLRenderer and a Three namespace argument to createGeometryTools). The two shader tests passed with 21 material graphs and one compute graph on Linux and WasmGC, including a dynamic array index. Midway still fails before type checking. No flight or FPS result.
- The full Platformer game.ts compiled and started in the JS-free Linux headless player on an RTX 2080. The standalone player has no production collector, so the generated setupPost reads the actual adapter without an injected hosted-software override. A shadow record lacked the light's dotted mapSize accessors. Sharing them fixed the startup failure. The rebuilt game passed JS_FREE_OK, reported 33 colliders, collapsed 1,302 meshes into 24 groups, selected high and stopped at TN_NATIVE_POST_UNSUPPORTED autoExposure before frame one. No gameplay FPS. The typed fixture verified ACES at fixed exposure 1.5 with no post stages and rejection of Platformer’s low preset. Both shader checks including native and WasmGC shadow size access and root typecheck passed.
- Two JS-free Linux player fixtures passed. The typed scene rendered a 4 × 4 half-float target, sampled it into a 2 × 2 float target and read back RGBA (0.25, 0.5, 2, 1) exactly. It rejected an out-of-bounds read. The player pumps GPU events on the calling thread during readback and rejects null warmup pipelines. This proves the multipass primitive only.
- The typed Linux player identifies the Dawn adapter type and exposes the engine's PCF and soft PCF settings. A scene loaded twice, checked the typed shadow settings and awaited RenderDatabase::compileAsync on a box before entering. This bridge waits on the calling thread while pumping GPU events, with a 30-second deadline. It does not classify GPU families. Both JS-free player tests passed. Shadow appearance and end-to-end performance remain unverified.
- The typed Linux fixture uses the public Raycaster ABI for the spring arm's single recursive target. A unit box at the origin returned distance 3.5 from z=4 and no hit with far=3. Only distance is projected. The viewport matched the 128 × 128 headless surface with no insets or pointers. Touch input remains untested. Explicit loading plane type arguments cleared the Mesh diagnostic. Both native player fixtures, all 14 Platformer unit tests and root typecheck passed.
- Platformer's seeded static stage merge ran through core's material grouping and the engine's existing __mergeFrom operation via tn_invoke. All 24 groups matched Three.js on vertex, normal, UV and index counts and millimetre-rounded bounds (79,176 vertices, 200,214 indices). The player refused a group missing UVs on one part. The fixture still draws the original stage. Merged rendering, quantized inputs and FPS are unverified. The catalog test also reproduced stale parent and child links after removeFromParent and matched Three.js after the fix. All 13 focused tests, root typecheck and both three-run checksum comparisons passed.
- The Linux player now compiles core's InstancedBatch and Platformer's cloudLobes. At seed 4242, all 124 matrices matched Three.js to five decimal places (1,984 components), with 128 slots, parent, name, bounds presence and asset provenance checked. The fixture keeps this group offscreen. Static batches use core's capacity policy without streamed mesh recycling. Explicit LOD requests fail because this player lacks the baked LOD loader. All 13 focused tests and root typecheck passed.
- The Linux player test imported Platformer’s Stage and camera modules directly. The typed adapter uses the callable part of core’s createRandom and the function probe overload of SpringArm3D. The player still lacks the attached range, pick and state members and the scene picker overload. The kit now allocates a fresh spawn vector per call because Scriptw rejects Readonly<Vector3> as a record. The material cache narrows color objects before building its key because the compiler rejects string conversions of unions with object members. All 14 Platformer tests passed. Chromium matched the 20 initial fields and 420 fixed ticks in one run with the host render helpers.
- The Linux player compiled and ran the three templates’ actual quality modules with core’s tier selection, configuration type and exposure settings. The player test checked the medium tier, invalid tier refusal, software fallback, material gate and kit meter keys (0.18, 0.14, 0.18). It uses core/dist declarations for OutputRenderer and ChainStage. This does not install a postprocessing chain. Authored stages, grading, custom filmic curves and GI visualization are outside the static options record. The native player now compiles core’s environment measurement, reporting and snapshot code. As on the regular native host, the browser-only GPU sampling path returns an unknown measurement.
- The typed player accepts scene frame callbacks. Scriptw 0.5.1 requires every enter override to declare the exact return type `SceneFrame | undefined`. A narrower callback or void override triggers SC1090 at scene construction. The kit generator specializes the scene base for GameState and IPhysicsContext and normalizes enter signatures in generated sources. It supports the named scene map with Rapier and playtest plugins.
- Mesh type inference remains limited. Specializing the generated Mesh constructor fixed the loading-screen return type but caused SC1090 when widening to Mesh and a runtime abort in the static collider fixture. Kept the shared constructor representation.
- A second Linux player test ran Platformer’s actual game.ts, Boot, state type, playtest queue and config with a test Play scene. It passed JS_FREE_OK and rendered two frames. A transition through Boot preserved coins, held KeyD moved right, Space triggered jump only on the first tick, and the event queue reported player landed. The test also verified object identity from ctx.add, duplicate name rejection, entity disposal, patch publication and pause/resume intents. Capturing disposal at registration fixed a missed callback after Scriptw erased the entity type. The headless test exercises the intent handler internally. It has no external HUD, gamepad or pointer input. Both player tests, 20 core entity and state tests, root typecheck and targeted Biome checks passed. This does not qualify gameplay FPS.
- The typed LLVM compiler rejects extending a generic Scene (SC1090). An isolated generic scene with a named constructor map passed in the experimental native-any mode with the fork's offline Rust host and passed the JS-free inspector. A separate experimental compile of the whole platformer browser bundle was stopped after ten minutes without a binary. That bundle would still require a renderer adapter. No compiler fork changes or JS fallback.

- The scriptw author owns SC2001 for `Readonly<I…>` (four files), SC2011 for `Record` (two) and SC1012 for default exports.
- The author owns SC1090/SC2009 for `Map<string, Material>`, readonly arrays such as `readonly Vector3[]` and SC2020 for `performance`.
- The author must handle valid metadata that the generator still rejects, including setter-only types or view release hooks. Supply a minimal case with the generated input.
- The author must publish the native target before adoption. The source build suffices for qualification. One maintainer controls the fork and GitHub issues are disabled.

## Integration Ledger

| Consumer | Production path | Proof |
| --- | --- | --- |
| Generated Mesh | `shim.c` → `include/threenative/abi/tn_abi.h` → `src/engine/abi/abi.cpp` | AC-1, AC-2 |
| Kit material | Generated TSL call → `include/threenative/abi/tn_tsl.h` → material | Phase 2 |
| Game plugin | `src/game.ts` → `defineGame` → `rapier` → `include/threenative/physics_native.h` | Phase 3 |

## Decisions

- 2026-12-11 (João) Do not fork scriptw. Send compiler cases to the author.
- 2026-12-11 (plan) Keep the spike speed target separate. Require safe access before testing speed.

## Execution Phases

Commands run from the engine root with the PRD-974 build variables. Build the affected targets before each check.
Use Node 24.22.1 for WasmGC. Set `SCRIPTW_SRC`, `SPIKE_OUT`, `TN_ENGINE_LIBS` and `TN_WASM_LIBS` to the fork, output directory and two CMake builds. Put Emscripten, LLVM 22 and Zig on PATH. The Linux player also needs the `TN_ENGINE_ONLY` build with `tn_engine_renderer`, `tn_host_services` and `tn_engine_gltf` (including Basis and WebP) in `TN_RENDER_LIBS` (defaults to `build/tn-engine-only` under runtime-native). The optional `--canvas` host uses staged Linux Skia.

#### Phase 1: Publish safe access to engine storage

**Status:** DONE
**Files:** `include/threenative/abi/tn_abi.h`, `src/engine/abi/abi.cpp`, `cmake/NativeEngineCore.cmake`, `tests/native-engine/abi_test.cpp`, Wasm exports and `spikes/scriptc/`.

Expose `tn_get_numbered`, `tn_set_numbered` and `tn_invoke_numbered` with the same diagnostics as named calls.
Keep GetterSlot, SetterSlot and MethodSlot private. Validate the context, generation, member and type before cache reuse.
Expose `tn_column`, `tn_memory` and `tn_memory_changed` through the public header. Specify field IDs, layout, stride, byte bounds and ownership.
Use a column only for stable indexed storage. Use per-object memory for other views. Fall back to named access when storage cannot stay stable.

Back each view with a lease over `claimView` or `claimColumn`. Release the last claim on the engine thread before slot reuse.
Invalidate stale handles. Test context destruction with live views. Do not expose a pointer without a release path.
Use `memory.changed` for Euler and quaternion edits. Preserve Euler order, synchronize both representations and update world matrices.
Remove the forced private include from both builds. Exercise these writes during churn.

- [x] The public fast calls preserve named access semantics across slot reuse. proof: `ctest --test-dir "$TN_ENGINE_LIBS" -R '^native_engine_abi_scriptw$' --no-tests=error --output-on-failure` Passed, including context replacement, stale handles, order and world transform checks. All 78 related ABI tests passed.
- [x] Direct access releases all claims with at most 10% RSS growth in 10,000 cycles after warm-up. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --churn --fast` 10,000 cycles, 51 claims at warm-up and zero at exit, RSS 15,171,584 → 15,220,736 bytes (+0.32%). The first mesh held three views. Every cycle checked both orientation notifications and YXZ order.

#### Phase 2: Bind the Three.js calls that games use

**Status:** IN PROGRESS
**Files:** `packages/three-native/api/catalog.json`, its schema and generator inputs, runtime ABI bindings and `spikes/scriptc/bindings.json`.

Check the author's request for about 90 constructors against `declarations: "three"`. Add missing parameters and defaults from the pinned types.
Complete the existing Texture, AnimationClip and CanvasTexture entries. Bind 2D drawing and pixel upload through the ABI.
Support the 32 requested event members with paired registration and release. Bind typed `BufferGeometry.attributes` and StorageBufferNode.
Represent writes to BufferAttribute.needsUpdate and DataTexture.needsUpdate without adding a getter. Check the upload version after a write.

Map all 35 kit TSL names and the extra Stress Lab calls. Include uniform, min, max, dot, mix, float, vec2/3/4,
smoothstep, positionWorld, materialColor, cameraPosition, fog and select.
Use `tn_tsl_call`, `tn_tsl_build` and `tn_tsl_set`. Update uniforms with `tn_tsl_set_uniform` and release nodes with `tn_tsl_release`.
Check receiver types and reject unknown operations by name. Compare generated calls with the existing engine material path.

- [ ] Generated Three.js calls match the reference fixture for each requested catalog member. proof: `pnpm exec vitest run packages/three-native/__tests__/scriptw-catalog.spec.ts` Four tests passed including a native comparison with Three.js and Skia RGBA readback. The 32 event entries share registration and removal. Pinned declarations filled 66 signatures. After the fill, 105 constructors have parameters. The raw generator reports 17 incomplete signatures. The adapter now passes mixed vector and quaternion tracks to the native mixer. At one second, the inferred two-second clip matched Three.js on position Y and quaternion X rounded to three decimals. Basic and standard material type tags matched too. RenderTarget resizing from 4×4 to 7×9 preserved image identity and returned the new dimensions. The ten-argument Texture sampler and initial versions matched Three.js. With Skia, Texture(canvas) retained image identity and advanced from version 0 to 1 on upload. CanvasTexture advanced from 1 to 2. Both read back green after repainting. All 78 ABI tests and 13 focused tests passed. Both three-run checksum checks matched again. The generated Path, Shape and SplineCurve now accept optional point arrays. Against Three.js the 3–4 profile matched length 7, endpoint Y 4, three face vertices, spline midpoint X 3 and length 10 after editing the endpoint. LineCurve writes, empty and zero-length paths, the default lathe (39 vertices) and a six-segment Catmull-Rom tube (35 vertices) matched. The adapter also accepts QuadraticBezierCurve3 as a tube path, unverified. Root typecheck passed. Full catalog coverage remains open.
- [ ] The generated shader fixture builds the reference material for every required TSL export. proof: `pnpm exec vitest run packages/runtime-native/__tests__/scriptw-tsl.spec.ts` The fixture now runs the same expressions through the shipping browser facade and Scriptw. It replays the browser calls through the public C ABI on each target. All 21 material shaders matched the target’s WGSL byte for byte on Linux x64 and WasmGC, including fog, live procedural noise, depth, custom WGSL, textures, lighting, MRT, render targets and instanced storage. The two engine builds can order uniforms differently. This caught a mismatch in fractal noise weights and missing render target and quad bindings. Root typecheck passed. Of 89 imports, 85 contribute to the compared materials. The other two supported imports, atomicStore and atomicAdd, produced byte-identical compute WGSL against the reference on both targets through tn_tsl_compile_compute. The test rejects wrong and released nodes. It does not dispatch the kernel. All 78 ABI tests and 13 focused tests passed, and both three-round checksum checks matched. The native backend refuses context and velocity by name on the raw4 path.

#### Phase 3: Run the game lifecycle without V8

**Status:** Fixture and web game loads passed. Native kit integration remains open.
**Files:** `packages/core/src/`, `packages/physics/src/native.ts`, `packages/physics/src/native/host.ts`, runtime player and kit entry points.

Expose static imports for the used core APIs. Bind startup, async loading, input, fixed steps, scene changes, rendering and playtest events.
Route clocks, workers and asset access through host services. Keep browser-only code out of shared modules.
Resolve TRAANode, BufferGeometryUtils and other reachable add-ons to typed implementations. Reject missing behavior with the import path.
Use the existing native Rapier crate through `tn_physics_*` calls. Bypass `native_bindings.cpp` and its V8 global.
Keep web physics on Wasm. Test the same fixed inputs, body poses, contacts and controller queries against the reference backend.

- [x] The opt-in player completes a typed game fixture from async start through its first rendered tick. proof: `pnpm exec vitest run packages/runtime-native/__tests__/scriptw-player.spec.ts` Passed on Linux x64. A typed default export switched from boot to play, loaded a 1,048,577-byte asset on a worker, sampled Space, stepped physics and returned nonuniform 128×128 Dawn pixels. The executable passed inspect-js-free.mjs. Four frames initialized Dawn once. The first rendered the seeded Platformer route from its follow camera using a native physics probe. All ten checkpoint positions, spawn, goal, 1,672 nodes, 34 solid tags and 33 colliders matched the JS and web Rapier reference. The other three frames exercised a separate scene. Moving the camera changed the checksum and returning it restored the original checksum. The process exited cleanly. The extended fixture also passed static trimesh, ray, character movement, teleport, dynamic body, moving-platform carry and scene cleanup checks. The browser shell was excluded. Platformer’s 256×128 sky and half-float environment constructors ran. The measured sky radiance matched Three.js (0.396204 to six decimal places). Half-float radiance stayed unqualified, a texture update invalidated the snapshot and the ABI rejected a short upload. The returned frame observed a body before gravity and the shared afterPhysics phase observed it below its initial position. The test rejects duplicate update dispatch, stale scene callbacks and callbacks that were removed.
- [x] Direct native physics reproduces the reference simulation within the existing physics tolerances. proof: `pnpm exec vitest run packages/physics/__tests__/scriptw-native.spec.ts` Passed. The compiled consumer called the native Rapier 0.30.0 crate directly. At 90 steps, poses, first contact and controller values matched web Rapier 0.19.3 within 0.02.
