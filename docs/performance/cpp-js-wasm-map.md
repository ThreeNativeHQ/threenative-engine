# C++ / JS↔Wasm optimization map

Updated: 2026-12-25 01:02 -07:00. Audit base: `c8a7d69bd6`. Sole editor: the C++ bridge manager (`w4W:p1`).

**Goal:** profile and map first, then implement worthwhile quick wins, test, get an independent review, measure, repeat. Fewer JS lines or bridge calls are not acceptance. The Three.js API and the browser and native behavior stay intact.

**Limits:** scoped local commits, and a PR only for a real PRD. No merge, push to an integration branch, release or deploy.

## Status words

`discovered` → `profiling` → `selected` → `in progress` → `tests passing` → `independently reviewed` → `ready for integration` → `integrated`. A box is ticked only after its check ran and passed. Nothing on this map is `integrated` yet.

## Board

| ID | Opportunity | Status | Owner | Priority / effort | Branch, commit, PR |
| --- | --- | --- | --- | --- | --- |
| O3 | `posedBounds` uses the C++ envelope build | **independently reviewed**, web gate open | Manager, review by Astra | first quick win / low | `audit/cpp-bridge-opportunities`, `5ce51f1311`, no PR |
| A1 | A silent voice costs a bridge read each frame | **independently reviewed**, web timing open | Manager, review by Astra | quick win / low | `perf/idle-voices`, `114102b585`, no PR |
| L1 | Asset memo hashes 12 MB by 32-bit word, not by byte | **independently reviewed**, measured in 2 built kits | Manager, review by Astra | quick win / low | `perf/memo-one-hash`, `b19c497b27`, no PR |
| K1 | Shooter kit: the fixed town is marked static | **ready for integration**, after S1 | Manager, review by Astra | highest gain so far / low | `perf/shooter-static-town`, `e68e7268d1`, no PR |
| S1 | A frozen root stays in memory after its scene, world block or draw is gone (X057) | **ready for integration** | Manager, review by Astra | needed before K1 / medium | `fix/static-root-release`, `57b5b3d345`, no PR |
| D1 | `dispose()` of an instanced mesh, a batched mesh or a light fires no event on native | **ready for integration** | Manager, review by Astra | bug / low | same branch, `a11cf9fd74`, no PR |
| X089 | The mesh pool keeps the geometry of released models | **ready for integration** | Manager, review by Astra | leak / one line | same branch, `527c387c97`, no PR |
| K | Keyframe tracks: a lost clip repair, copies read for each key (X039), rig bounds (X052) | **ready for integration** | Manager, review by Astra | quick win / low | `fix/keyframe-track-copies`, `d54be65037`, `76b6f0feda`, no PR |
| X093, X095 | The renderer keeps textures of disposed node materials, and temporal AA keeps two matrices for each object ever drawn | **ready for integration** | Manager, review by Astra | leak / low | `fix/renderer-age-sweeps`, `7b3a66b6bc`, no PR |
| X097 | A town's merged sources are read twice in every frame | **ready for integration** | Manager, review by Astra | 0.5 ms a frame in the shooter / low | `perf/merged-source-checks`, `b1a3d30b64`, no PR |
| X098 | RTS kit: the fog of war is blurred and uploaded in each tick, also without a change | **ready for integration** | Manager, review by Astra | 0.17 ms a frame in rts / low | `perf/rts-fog-once`, `72dd34028d`, no PR |
| X099 | Two characters that overlap stay stuck for good and use up to 30% of the busy time | **tests passing**, review of version 5 and timing open | Manager, review by Astra | bug and speed, all physics games / medium | `fix/overlapping-characters`, `957bcec808`, no PR |
| X100 | RTS kit: each unit and building batch is written and uploaded in each frame, also when nothing in it moved | **tests passing**, review open | Manager, review by Astra | about 0.3 ms a frame in rts / low | `perf/rts-still-batches` (on X098), `8e1e52a3ec`, no PR |
| X070 | Impostor handoff uploads the whole buffer | **parked, rejected in review**: the engine reads dirty byte spans, and the ranges would pile up. The finding belongs to PRD-891 | Manager | | none |
| X077 | `playtest()` walks all entities in each tick, also for players | **parked**, no gain shown | Manager | | `perf/playtest-contact-sources`, not committed |
| X008 | Native: text and data URL decoding without one JS string for each character | **independently reviewed**, ships only with a new player build | Manager, review by Astra | high / low | `perf/native-text-decode`, `667ef62411`, no PR |
| X028 | Phones: the frame gate blocks the main thread until the GPU is done | **independently reviewed**, no phone timing | Manager, review by Astra | high for phones / low | `perf/native-host-no-frame-gate`, `ca183f4fa3`, no PR |
| X001 | The camera cull walks what hangs from the camera a second time | **independently reviewed**, no game timing | Manager, review by Astra | quick win / one line | `perf/camera-cull-one-walk`, `144e4f0f86`, no PR |
| T1 | The profiler stopped on a page with a blocked worker | **tests passing** (tool fix) | Manager | tool / low | `fix/profile-blocked-worker`, `c9e896e332`, no PR |
| W1 | Skip merged meshes in the C++ matrix walk | **rejected in review**: a merged mesh can be a light target or take a raycast, so its matrix would be old | Manager | replaced by K1 | none |
| P1 | CPU profile of real kits | **done on web** for load (3 of 4 kits) and play (4 kits) | Manager | | none |
| X | Survey of every engine subsystem and language boundary | **source survey complete**, X001 to X096 (X097 to X100 are from my own profiles). Phones, heap sampling and MetaHuman play are not measured | `cpp-bridge-full-map` | discovery only | `audit/cpp-bridge-full-map` |
| O1 | Item writes (`setXYZ`, `setMatrixAt`, `setColorAt`) without one engine call each | **profiled, blocked on a native build** | Manager | high / medium | none |
| O2 | Draw planning on the render thread | **blocked**: the Omaha owner edits the same files | Omaha lane | later / high | none |
| O4 | `ShallowWaterField` step in C++ | **parked**: one example uses it | Manager | low / medium | none |
| M1 | `geometry.attributes` name list is read twice for each key | **parked**: about 2 ms of a 30 s load | Astra found it | low / one line | none |
| M3 | Weighted animation transitions read the same state twice | **discovered**, no timing | Astra found it | low / low | none |
| M4 | Rapier poses: two reads for each active body | **discovered**, no evidence of cost | Astra found it | low / high | none |
| M5 | Scene BVH reads each vertex of each instance | **discovered**, optional builder | Astra found it | low / medium | none |

## O3: posed bounds

Source: `packages/core/src/pose-measure.ts` (`attachEnvelope`, `posedBounds`), engine side `__tnSphereBoundsBuild` in `packages/runtime-native/src/engine/abi/bindings_scene.cpp`.

**Measured** on the native V8 player, one pinned core, 10,201 vertices and 30 bones, 3 processes of 7 runs:

| | Before | After |
| --- | --- | --- |
| First call for a model | 16.0 to 17.4 ms | 2.4 to 2.5 ms |
| Bridge crossings in that call | 10,262 | 5 |
| Later calls | 0.004 ms | 0.004 ms |
| First `GroundSnap` call | 2.4 ms | 2.4 ms |
| Second mesh selection of a model | 16.0 to 17.8 ms | 13.1 to 13.4 ms |
| Largest box difference, 80 poses | | 7e-16 m |

This is a one-time cost for each model that calls `posedBounds`. It is not a gain for each frame. No shipped kit calls it directly, so a kit frame does not change.

- [x] Failing tests first: 4, then 1, then 3 red cases before each fix.
- [x] `packages/core` tests: 5,612 passed, 6 skipped. The last edit after that run (no empty list for each call) passed typecheck and the 42 related tests.
- [x] Core typecheck passes. Biome reports no error.
- [x] Parity on the real native player, with the scenes that the reviewer proposed.
- [x] Independent review by Astra 6.3 medium: REJECT twice (7 findings, all handled), then APPROVE on the third version.
- [ ] Web Wasm run of the same parity scenes. The web pairs on this machine come from other source versions, so none is valid proof.
- [ ] Representative game run.
- [ ] Integrated.

Behavior changes, all toward the correct answer: Points below a model no longer count as its feet. An unselected child of a skinned mesh stays out of the lowest point. A bone whose vertices all sit at its head keeps its sphere. A second mesh selection of one model is calibrated once at the pose of that call.

## A1: silent voices

Source: `packages/three-native/src/audio.ts` (`updateAudio`), used by the browser and the native player. `AudioBus` (`packages/core/src/audio.ts`) parks up to 48 idle voices in the scene. Each one paid a `parent` read across the bridge on every frame.

**Measured** on the native V8 player, one pinned core: 48 idle voices go from 8.1 to 0.95 µs a frame. 40 idle and 8 playing voices go from about 15 to about 7 µs. In Omaha play this read took 0.9% of the sampled time. A kit gains only a few µs a frame on native.

- [x] Failing test first: 50 parent reads in 50 frames, now 0.
- [x] three-native and core audio tests: 787 passed, 2 skipped. Typecheck and lint are clean.
- [x] Independent review by Astra: APPROVE.
- [ ] Web timing.
- [ ] Before and after in a real game.
- [ ] Integrated.

## L1: asset memo hash

Source: `packages/core/src/asset-memo.ts` (`envelopeChecksum`, `valueHash`), behind `ctx.assets.memo`. Almost every kit stores its sky and clouds there. Each hit hashed the entry byte by byte in JS on the main thread before the reveal: once to verify it and once for the log line. That was 28% of the busy time in a collectathon load profile.

**Measured** in Node, one pinned core, 12.2 MB: 172 ms to 8.4 ms for each hit.

**Measured** in built kits, `pnpm bench:load`, Debian laptop, Intel Iris Xe, WebGPU, 3 alternating blocks for each arm, median time to ready:

| | Before | After |
| --- | --- | --- |
| collectathon, repeat visit (30 runs) | 1,369 ms (1,248 to 1,433) | 1,083 ms (1,041 to 1,134) |
| collectathon, first visit (15 runs) | 2,144 ms (1,934 to 2,219) | 1,872 ms (1,767 to 1,947) |
| open-world, repeat visit (30 runs) | 1,580 ms (1,484 to 1,673) | 1,474 ms (1,434 to 1,541) |
| open-world, first visit (15 runs) | 2,207 ms (2,133 to 2,247) | 2,131 ms (2,073 to 2,174) |

The timed builds carry the second review version. The committed version adds a length check, a safe word count and a JSON label. Its hash loop is the same.

- [x] Failing test first, for a cut entry that still passed the checksum.
- [x] `packages/core` and the starter restart test: 5,613 passed, 6 skipped. Typecheck reports nothing for the file.
- [x] Independent review by Astra: REJECT twice (7 points, 6 fixed, 1 accepted), then APPROVE.
- [x] Before and after in two built web kits.
- [ ] Native player run.
- [ ] Integrated.

Accepted limit: a view that starts off a 4-byte boundary is copied for a moment to hash it.

## X001: camera walk

Source: `packages/core/src/render-camera-cull.ts` (`#prepareCamera`). The survey measured three walks of the camera subtree, 4.4% of an Omaha web camera turn. Only the walk in `apply` (about 1.4%) is safe to remove, because the matrix pass runs just before it. Rig bands, `beforeRender` callbacks and LOD selection read the result of the other two.

- [x] Failing test first: 2 walks in one frame, now 1.
- [x] Core test suite.
- [x] Independent review by Astra: APPROVE on the third version.
- [ ] Before and after in a first-person game.
- [ ] Integrated.

## K1: static town

Source: `packages/create-threenative/templates/shooter/src/render/town.ts`. The town has 8,304 meshes that stay where they are built. The engine composed each matrix and checked each merged source on every frame. The kit now puts the fixed part in one group and calls the shipped `markStatic`. The sea, the boats and the targets stay outside it.

**Measured** in the built kit with S1, Debian laptop, Intel Iris Xe, WebGPU, 3 pairs, CPU work for each frame:

| | Before | After |
| --- | --- | --- |
| CPU work, 3 runs | 5.94, 6.21, 6.71 ms | 4.50, 4.58, 4.90 ms |
| Matrix visits | 9,387 | 1,057 |
| Merged sources, draws | 8,304, 30 | 8,304, 30 |

An earlier set of 3 pairs without S1 gave 6.10 to 4.57 ms.

- [x] Before and after in a built web kit: median 1.63 ms less, 26%.
- [x] Failing test first: 0 frozen meshes, now more than 5,000, and the boats still move.
- [x] Pictures: 6 poses, 2 runs for each arm, all pixels equal. Visual judge (Astra): NEUTRAL on all 6, which is the target.
- [x] 8 shooter playtests and 6 pose scenarios pass on both builds, the restart included.
- [x] Independent review by Astra: APPROVE.
- [ ] Native player and phone runs.
- [ ] Integrated.

## S1, D1 and X089: released objects stay in memory

Source: `packages/core/src/static-transform.ts`, `packages/core/src/render/mesh-pool.ts`, `packages/three-native/src/object-surface.ts`.

- **S1:** `markStatic` kept each root in a module map, and no owner took it out. The survey kept 500 unloaded blocks (58 MB) in a probe. Now a scene releases its roots at its exit, a world its chunks at eviction, the open-world kit its blocks, and an instanced draw itself on `dispose`.
- **Older bug found in review:** eviction of a split chunk skipped every second recorded draw. Fixed there too.
- **D1:** on the native player, `dispose()` did nothing for these classes. Core and game code that waits for three's `dispose` event did not run. Checked on the V8 player before and after.
- **X089:** a released geometry stayed as a key of the pool.
- [x] Failing tests first, for each case.
- [x] core and three-native suites: 6,347 passed on version 3. core alone on the final version: 5,611 passed, 6 skipped.
- [x] Independent review by Astra: five versions rejected, version 6 approved.
- [ ] Integrated.

Accepted limits: a chunk whose own root the caller also froze loses that mark at eviction. A chunk whose attachment throws still takes the older failure path.

## X093 and X095: textures of disposed node materials

Source: `render_database.cpp`, `renderer_frame.cpp` and `graph/history.cpp` in `packages/runtime-native/src/engine/renderer`. Three owners kept a disposed material's node graph, which owns the pixels of its textures: a table for each material, each compiled program, and the hidden object warm-up after its work ended.

**Measured** in the built collectathon kit, Debian laptop, 200 node materials with a 4 MB texture, made and disposed one by one. Wasm memory at the end:

| | Before | After |
| --- | --- | --- |
| Drawn materials | 876 MB | 232 MB |
| Materials that were never visible | 880 MB | 235 MB |

- [x] Browser probe before and after. JavaScript had freed the objects in both arms.
- [x] X095: failing test first, `render_graph` case `objects`, in the Wasm build.
- [x] X093: failing test first for the table, `node_textures_leave_the_database`, in the Wasm build.
- [ ] `node_textures_leave_the_renderer` covers the programs and the warm-up. It needs a GPU context and has not run. The browser probe is the proof until then.
- [x] Engine suite in Node: the same 11 of 292 tests fail on base and with the fix.
- [x] Shooter kit: 14 scenarios pass. Five poses are pixel equal. The dock pose differs by 1 to 2 pixels, as base does from itself.
- [x] Independent review by Astra: three versions rejected, version 4 approved.
- [ ] Integrated.

Accepted limit: a mirror that is alive but no longer draws keeps the graphs of its last programs.

## X097: merged sources

Source: `abi/bindings_scene.cpp` and `renderer/render_database.cpp`. The merge of a town keeps its 8,304 sources in the scene. The guard compared about 2,770 of them in each frame, in an order that missed the cache, and the scene walk asked each one whether it draws. The guard now goes in creation order. The walk skips a slot while it holds the same hidden child.

**Measured** in the shooter kit with K1, Debian laptop, Intel Iris Xe, 5 alternating pairs, CPU work for each frame:

| | Before | After |
| --- | --- | --- |
| CPU work, average | 4.91 ms | 4.37 ms |
| Guard, share of busy time | 10.5% | 7.4% |
| Scene walk, share of busy time | 4.6% | 1.6% |

- [x] Failing tests first: `source_guard` and `merged_sources_are_not_projected`.
- [x] Before and after in a built web kit: 0.53 ms less, 11%. Every pair is lower.
- [x] Engine suite in Node: the same 11 of 292 tests fail on base and with the change.
- [x] 14 scenarios pass on both builds. Five poses are pixel equal, the dock pose is within the noise of base.
- [x] Independent review by Astra: version 1 rejected (it kept child pointers), version 2 approved.
- [ ] Native player and phone runs.
- [ ] Integrated.

## X098: RTS fog of war

Source: `packages/create-threenative/templates/rts/src/render/terrain.ts`. The rules renew the vision each 0.3 s. The kit blurred and uploaded the fog in each tick, 20 times a second. It now compares the cells first.

- [x] Failing test first: 7 uploads where 1 is wanted.
- [x] Built kit, Iris Xe, 4 alternating pairs: 2.56 to 2.39 ms of CPU work for each frame, 7% less.
- [x] 52 unit tests, and 9 of 9 scenarios on both builds. Astra checked that the fog bytes are equal.
- [ ] Native player and phone runs.
- [ ] Integrated.

## X099: overlapping characters

Source: `packages/runtime-native/native/physics/src/lib.rs` (web and native) and `packages/physics/src/simulation.ts` (only for `engine: "threejs"`). The Rapier character controller has no way out of an overlap. It repeats one zero-length hit for 20 iterations, and its platform friction cancels a step away from the other character. A move now ignores a character that it overlaps or touches, when the first millimetre does not start towards it. If a floor or a wall turns the move towards an ignored character, the move is made again with every character solid.

**Measured** in the built open-world kit on the laptop, with positions read from the running page: walkers 96 and 99 spawned on one corner and did not move in 28 s. One walker stuck to the player. The physics step took 1.0 to 1.3 ms for 13 people. With version 1 of the fix it took 0.24 to 0.40 ms, and nobody was stuck.

- [x] Failing tests first, in Rust and on both backends in TypeScript.
- [x] 308 physics tests and 47 crate tests pass. Web equals native bit for bit (`physics-web-parity.node.mjs`).
- [x] Reviews 1 to 4 by Astra: each rejected. They showed ways for a character to pass through another one or to fall from a head. Each case that Astra found in versions 1 to 4 and that became a test passes now.
- [ ] Review of version 5 by Astra.
- [ ] Before and after in the built kit with version 5, and the kit scenarios.
- [ ] Native player and phone runs. A new player build is needed to ship it there.
- [ ] Integrated.

Found on the way, not changed: the kit can spawn two people on one corner, so they walk inside each other until one turns. In the `threejs` path, a read of `collisionGroups()` in a Rapier filter (one-way layers) leaks a borrow, and `world.free()` then throws.

## X100: RTS batches that stand still

Source: `packages/create-threenative/templates/rts/src/render/army.ts`. In the profile, `army.sync` was 23.5% of the busy time and the uploads were 15.4%. A batch now keeps the numbers that place its copies and skips a frame in which none changed.

- [x] Failing test first: 48 meshes were uploaded although nothing moved.
- [x] 53 rts unit tests, and 9 of 9 kit scenarios on the new build.
- [x] Built kit, Iris Xe, against X098: 2.49 to 2.18 ms and 2.71 to 2.34 ms of CPU work for each frame. Three more pairs are not usable, because other jobs ran on the laptop.
- [ ] Review by Astra.
- [ ] Native player and phone runs.
- [ ] Integrated.

Open lead: `needsUpdate` reads the update ranges back from Wasm as JSON, 2.9% of the rts busy time before this fix. Measure again before any work on it.

## K: keyframe tracks and rig bounds

The owned engine answers `track.values` and `track.times` as copies.

- **Bug:** `reconcileMirroredClips` (`packages/core/src/asset-model.ts`) wrote its repair into a copy, so it changed nothing. On the real native player the repaired key read -0.3 before and 0.3 after the fix.
- **X039:** the animation composer read a copy for each key: 1,010 reads became 30 in the test.
- **X052:** the rig bounds loop stops early. Survey probe in Node: 17.8 to 0.5 ms for 30,000 vertices and 65 bones, once for each model load.
- [x] Failing tests first.
- [x] core and three-native suites: 6,342 passed, 8 skipped. Core typecheck is clean.
- [x] Independent review by Astra: APPROVE.
- [ ] Integrated.

## X077: playtest tick, parked

A counter from `Area3D` removed the walk between contacts, with tests. The walk was 43 ms of 2,189 busy ms in open-world and 13 ms of 1,979 in collectathon. Whole-frame CPU work, median: open-world 4.70 to 4.52 ms (3 pairs), collectathon 4.32 to 4.54 ms (7 pairs). The laptop ran near its heat limit, and the loss has no explanation, so nothing is claimed and nothing ships. The patch is in the task folder (`proofs/x077/parked-x077.patch`).

## X008 and X028: native host

- **X008** (`packages/runtime-native/src/runtime-scripts/fetch-polyfill.js`): 1 MB of text 97 to 14 ms, a data URL 224 to 14 ms on the V8 player. In Node, garbage collection for 24 MB 948 to 16 ms. Review: APPROVE, 21 tests pass.
- **X028** (`packages/core/src/renderer.ts`): the gate asked the native host to wait for the GPU on each frame. It now runs in browsers only. Review: APPROVE on the third version. There is no phone timing yet, and João's phone needs João's permission.

## Survey X

By `cpp-bridge-full-map`. The source survey covers 36 of 36 areas. "Measured" here means an isolated probe or a profile share, not a whole-frame gain. The rows below are its evidence, and I verified only the rows that have their own section.

| ID | Lead | Evidence | State on this map |
| --- | --- | --- | --- |
| X016 | Native: the first asset request reads and hashes the whole package | One 1.70 s block in the Omaha start | **blocked on a native build**. Checking each entry at first use is a decision for João. |
| X007 | Native: `needsUpdate` compares the whole attribute in JS | 3.8 ms for 100,000 matrices, `memcpy` 0.13 ms | **blocked on a native build** |
| X019 | A caster that deforms rebuilds its shadow LODs | 3.8 ms at 32,768 triangles | **overlap**: the Omaha lane edits `shadow_lod_auto.cpp` |
| X002, X003, X012 | Web draw recording: batched commands, repeated state, buffer lookups | Measured in part | **overlap**: the Omaha lane edits these renderer files |
| X005 | Interpolated body set changes cost quadratic time | 3.19 to 0.033 ms for each change at 1,000 bodies | discovered, needs a build |
| X015 | World cull re-checks each settled batch | 2.2% of a camera turn, at most 1.3 points to gain | discovered, waits for the P1 play profiles |
| X010 | `WorldCells.stats()` builds a full report | 2.0% of the Strata walk | **parked**: the reader on each frame is the preview example, not a kit |
| X027 | Phones: the frame replay reads the clock twice for each command | About 0.26 ms a frame at desktop clock cost, no phone timing | discovered, needs a build and a phone |
| X017, X013, X014, X004, X009, X011, X021, X022, X020, X026 | See the survey file | Measured or candidate | discovered |
| X087 | Lava, magma and ash compute large grids in JS, also off screen | Probe: 1.3 to 2.4 ms a frame for each effect. No kit uses them | after the leaks, TypeScript |
| X072 | Terrain seams | source only, no shipped kit shows it in a profile | discovered, low |
| X063, X069, X075 | BatchedMesh reports motion each frame, batched skeletons are copied | Not seen in the play profiles of 4 kits | discovered, low |
| X058 | Native: each shader node scans all live nodes | Measured on the V8 player: 35 µs a node at 500 live nodes, 154 µs at 16,000. A shooter scene makes 1,000 to 3,000 nodes (counted on upstream three), so about 40 to 150 ms of a load (estimated) | **blocked on a native build** |
| X059, X064, X067, X094, X096 | Engine renderer and shader nodes | At most 0.5% of busy time each in 4 kits | **closed by the play profiles** |
| X061, X062, X065, X066, X068, X032, X033 | Engine renderer and shader nodes | mixed | discovered, C++ |
| X031, X040, X048 to X051, X053 to X055, X060, X071, X073, X074, X076, X078 to X080, X091, X092 | Core and kit work in TypeScript | mixed | discovered |
| X029, X030, X034 to X038, X041 to X046, X056, X081 to X086, X088, X090 | Phone and native host. X084 keeps the text of each worker message | source only | discovered, needs a native build or a phone |
| X047 | Native: each pass runs each uniform hook, without a camera | 1,000 calls against 109 on web | **overlap**: Omaha edits the player |
| X039, X052, X057, X077, X089, X093, X095, X001, X008, X028 | See their own rows | | owned here |
| X006, X025 | Same as A1 and M4 | | duplicate |
| X-D01, X-D02 | Strata buffer writes, `ctx.raycast` | | owned by PRD-891 and PRD-764 |
| X018, X023, X024, X-N01 to X-N29 | Leads without worthwhile cost | | rejected by the survey |

Not covered by the survey: phones, a heap profile of the Strata walk, and MetaHuman play.

**Correctness notes from the survey, source reading only, not run:** listener options stored as `capture` in the legacy host (`runtime.cpp`), canvas `drawImage` ignores scale there (`canvas2d_bindings.cpp`), instance positions ignored in the texture detail scan (`assets.ts`), a transposed Metal ray tracing transform (`metal_rt.mm`), and recorded image copies that drop `premultipliedAlpha`.

## P1: CPU profiles of real kits

- **Done, existing records (Astra):** one current profile covers a kit path, the Strata forest walk of 2026-12-15 on browser WebGPU. The five largest engine JS functions together take 2.2% of busy time. The largest, `CellPlacements.addPlacements` (`packages/core/src/world-cell-placements.ts`), takes 0.83% on 25 samples. PRD-882 owns that path.
- **Lead used:** `PositionalAudio.sync` and its caller took 2.8% of 11 s of Omaha play on native. This became A1.
- **Load profiles, 2026-12-24:** collectathon, rts and open-world on the Debian laptop, with a Wasm pair built from this exact source (stamp `4210f5d994f4`). Collectathon gave L1. In rts, 36 to 45% of the busy load time is the kit's own ground painting in JS. In open-world no JS function exceeds 3.6%.
- **Open:** the shooter load bench timed out after 180 s, because its page runs in a worker.
- **Play profiles, 2026-12-24**, same laptop, 60 fps. CPU work for each frame: shooter 6.21 ms, open-world 4.99, collectathon 4.36, rts 2.59.
- **Largest items in play:** the shooter matrix walk 18.8% and the merge guard 7.0% (now K1), the open-world physics Wasm 34% (now X099), the rts fog of war in kit JS 7.1% (now X098), `playtest()` 0.9 to 2.9% (X077).
- [x] Wasm pair built from the audit source on the laptop.
- [ ] Load profiles: 3 of 4 done, shooter open.
- [x] Play profiles of 4 kits.
- [x] Ranked list by self time.

**Test route without a native build:** the C++ engine tests run in Node through the laptop Wasm build. 11 of 292 fail on the untouched base there too, because of the environment.

## O1: item writes

Source: `packages/runtime-native/src/engine/player/core-three.mjs`, `packages/runtime-native/src/engine/abi/bindings_geometry.cpp`, `packages/runtime-native/src/engine/abi/bindings_scene.cpp`. The web version shipped with PRD-860 (`packages/three-native/src/browser-attribute-sync.ts`).

- **Measured, one call:** `setMatrixAt` 968 to 1,048 ns, against 26 to 29 ns in JS. `setColorAt` 601 to 676 ns against 14 to 16. `setXYZ` 169 to 190 ns against 1 to 2.
- **Measured, count:** 681,391 of 3,322,781 crossings (20.5%) in one Omaha run of 40 s.
- **Estimated:** 0.27 to 0.32 s in that run. Astra showed that about 10 s of it come after the ready mark, so this is not a pure load gain. StressLab: about 0.1 ms of a 7.76 ms frame.
- **Design answer (Astra, confirmed in source):** a write through the raw view tells the engine nothing. Partial uploads and the caches that watch `BufferStore::writes()` need a small C++ call, `markWritten(offset, length)`. There is no safe version in JS only.
- **Block:** that call needs a new native player build, which this campaign may not start.

## Rejected or already done

| Lead | Reason |
| --- | --- |
| M2: one sphere test for each mesh in the texture mip scan (`packages/core/src/assets.ts`) | The Omaha trace reads `boundingSphere` 452 times, so this scan does not cause its 62,529 `intersectsSphere` calls. No gain shown. |
| Precise `Box3.setFromObject` on native | Already one engine call: 2.5 ms for 10,201 vertices. |
| StressLab writes 2,000 matrices each frame | It writes 100. |
| Attribute reads on native, attribute writes on web, animation and grounding batches | Shipped: #1013, PRD-860, PRD-898, PRD-899, PRD-877, #1017. |
| Omaha menu, hitch, render bundle and startup work | Owned by the Omaha lanes. |
| Bridge crossing count as a ranking | All crossings of the Omaha run cost about 0.4 s of 40 s (estimated from the measured cost of each call). CPU profiles rank the work instead. |

## Helpers

Neither helper edits this map or active code.

- Astra 6.3, medium effort, `astra-bridge-map` (`w4W:p2`), branch `audit/cpp-bridge-astra`: reviews each fix and ranks work by measured CPU time.
- Opus 5.6, high effort, `cpp-bridge-full-map` (`w4W:p3`), branch `audit/cpp-bridge-full-map`: the source survey is complete. Its evidence is in its task folder (`new-findings.md`, `coverage.md`).

Raw proofs, receipts and the review text stay outside git in the campaign task folder (`proofs/`, `receipts/`, `astra/findings.md`).
