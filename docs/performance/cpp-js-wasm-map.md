# C++, JavaScript and Wasm optimization map

**This is the one report for the C++ bridge campaign.** It merges three sources: the implementation map of the manager (`w4W:p1`), the reviews and leads of Astra (`w4W:p2`) and the full engine survey of Opus (`w4W:p3`). Merged on 2026-12-25 from the map version of 2026-12-25 01:02 -07:00 (sha256 `6ee1bbb15755`). Audit base: `c8a7d69bd6`. Editor from here on: the manager.

**Result, 2026-12-25 09:32**

1. **Wave 1 is on develop:** `63d14cbaa5` (#1025). X028 stays out: see its row.
2. **Wave 2 is on develop:** `63caac827c` (#1026). The renderer part has 23 rows, 19 fixed and 4 closed.
   **Audit after both waves (PRD-1032, 2026-12-25):** the commits of this file and of the lane ledger were compared with `develop`. Each fix is there. X026 was marked as fixed but was taken back, so its row is corrected. The audit found holes that had no row or no proof. They are in the section "Audit after both waves".
3. **Whole games, web, main-thread instructions for each drawn frame** (CachyOS laptop, runs in A B B A order):

| Game | Wave 1 against #1018 alone | Wave 2 against develop |
| --- | --- | --- |
| shooter | 22.65 to 18.71 M, 17% less | 18.78 to 18.66 M, 0.6% less |
| rts | 21.90 to 12.72 M, 42% less | 12.71 to 12.39 M, 2.5% less |
| open-world | 70.30 to 26.11 M, 63% less | 26.04 to 26.06 M, no change |
| collectathon | 15.76 to 15.99 M, inside the noise | 15.66 to 15.43 M, inside the noise |
| Outdoor game, boat | 142.9 to 143.2 M, no change | not measured |
| Outdoor game, first 65 s of the beach | 122.2 to 121.5 M, no change | not measured |
| Outdoor game web build on the desktop RTX, boat, beach, village | median of two runs each: 70.4 to 67.1 M (4.7% less), 57.0 to 56.9 M, 54.5 to 54.0 M | not measured |

4. **The kit gains do not carry over to the outdoor game.** The open-world gain comes from one fault, X099: a kit with only the old physics package needs 70 M again. The section "Outdoor game beach profile" shows why the outdoor game gains nothing.
5. **Wave 2 on the desktop engine, the outdoor game** (coordinator, two runs each, develop `63d14cbaa5` against wave 2 `940ba05515`): 27.3 and 27.9 M down to 25.1 and 25.4 M for each frame in the steady part, 8.6% less. Beach and village are lower too, but host load makes the size uncertain. The boat part was higher, 45.5 and 55.0 M against 56.4 and 61.6 M, and is too short to decide. Memory shows no difference.
6. **Phones:** the counters were read on the Android emulator, before and after. Not measured: a real phone and an iOS device.

All rows of table A except X028 are on develop. The branches are removed: their commit ids name the work before the squash.

## Outdoor game beach profile

Measured on 2026-12-25: web build of game commit 10a9448 with engine 63d14cbaa5, 40 s of the beach, CachyOS laptop, 30.9 s busy and 9.7 s idle. The profiler makes many small calls look larger than they are, so read the shares as a rank.

| Part of the busy main thread | Share |
| --- | --- |
| Game code and its simulation | 28.2% |
| Engine C++ | 29.1% |
| Browser and garbage collection | 17.3% |
| Engine JavaScript in the web facade | 16.3% |
| Engine JavaScript in core | about 4% |
| Wasm glue | 3.9% |

**No new row comes out of it.** The checked leads and the reason each one is closed:

- **General method call of the facade:** 6.0% with all JavaScript below it. It is spread over many callers, the largest has 1.1%. The counted cost of all crossings is about 1% of the time.
- **Camera subtree walks:** 1.65% in total. The game asks for 0.9%, two different steps of core ask for 0.45% and 0.28%. The walk that X001 removed is gone.
- **Uploads:** 524 KB a frame on the beach, 66 KB in open-world. The large buffers change on nearly every write. The upload call takes 0.5% of the busy time.
- **C++ draw recording:** `renderPrepared` is the largest single function with 4.9%. No other C++ function is above 1.6%.

The wave 1 and wave 2 fixes remove work that the outdoor game has little of. X099 needs characters on the physics package, and the outdoor game has its own simulation.

## How the order works

**Score = impact x evidence / effort.**

- **Impact, 1 to 5.** 5: a second of load time, or more than 1 ms in each frame of a common game. 3: about 1% of a frame, a visible hitch or a leak in some games. 1: almost nothing, or not seen in a profile.
- **Effort, 1 to 5.** 1: a few lines. 3: one or two days with tests. 5: a project.
- **Evidence.** 1 for a measured cost, 0.6 for a cost read only in the source. "Measured" means a probe or a profile share, not always a whole-frame gain.

Impact and effort are judgments from the evidence in this file, not measurements. A profile of a real game can change them. Table A is ordered by proven gain and by what depends on what.

## A. Wave 1: fixes, on develop with #1025

| Order | ID | What | Gain | Risk | State | Branch, commit |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | S1 (X057) | Frozen roots stay in memory after their scene or block is gone | 500 blocks, 58 MB kept in a probe. **Needed before K1** | low | on develop | `fix/static-root-release`, `57b5b3d345`, test `4f1bf91cd9` |
| 2 | K1 | Shooter kit: the fixed town is marked static | 1.63 ms a frame less, 26%, in 3 pairs | low | on develop | `perf/shooter-static-town`, `e68e7268d1`, merge `62a719f6bc` |
| 3 | X093, X095 | Textures of disposed node materials stay in the renderer. Temporal AA history never shrinks | 876 to 232 MB after 200 materials with 4 MB each | low | on develop | `fix/renderer-age-sweeps`, `7b3a66b6bc` |
| 4 | L1 | Asset memo hashes by word, not by byte | collectathon repeat visit 1,369 to 1,083 ms, open-world 1,580 to 1,474 ms | low | on develop | `perf/memo-one-hash`, `b19c497b27` |
| 5 | X097 | Merged sources of a town are read twice a frame | 0.53 ms a frame less, 11%, in 5 pairs | low | on develop | `perf/merged-source-checks`, `b1a3d30b64` |
| 6 | X099 | Overlapping characters stay stuck and use physics time | Physics step 1.0 to 1.3 ms down to 0.28 to 0.6 ms, with version 6 | medium | on develop | `fix/overlapping-characters`, `ac994e2b13` |
| 7 | X028 | Phones: the frame gate waits for the GPU | CLOSED without a gain: a host change in wave 2 failed its review and is reverted | low | closed | `66a0991b42`, `656108f05f`, both reverted |
| 8 | X008 | Native: text and data URL decoding | 1 MB of text 97 to 14 ms | low | on develop | `perf/native-text-decode`, `667ef62411` |
| 9 | X100 | RTS batches that stand still are uploaded each frame | About 0.3 ms a frame less, in 2 pairs | low | on develop | `perf/rts-still-batches`, `9b7db405de`, on X098 |
| 10 | X098 | RTS fog of war is blurred and uploaded each tick | 2.56 to 2.39 ms a frame, 7% | low | on develop | `perf/rts-fog-once`, `72dd34028d` |
| 11 | D1 | dispose() of instanced or batched meshes and lights fires no event on native | Correctness bug | low | on develop | `fix/static-root-release`, `a11cf9fd74` |
| 12 | K (X039, X052) | Lost clip repair, track copies, rig bounds | Bug fix. Rig bounds 17.8 to 0.5 ms per model load in a probe | low | on develop | `fix/keyframe-track-copies`, `d54be65037`, `76b6f0feda`, test `3b27d5c746` |
| 13 | X089 | The mesh pool keeps the geometry of released models | Leak, source only | very low | on develop | `fix/static-root-release`, `527c387c97` |
| 14 | X001 | Camera cull walks the camera subtree a second time | About 1.4% of an outdoor game web camera turn | very low | on develop | `perf/camera-cull-one-walk`, `144e4f0f86` |
| 15 | O3 | posedBounds uses the C++ envelope build | First call 16 to 2.4 ms. No kit calls it. In Chromium (Iris Xe, 10,000 vertices, 30 bones, 7 new rigs a run, 3 runs): 93 to 117 ms down to 6.6 to 7.5 ms | low | on develop | `audit/cpp-bridge-opportunities`, `5ce51f1311` |
| 16 | A1 (X006) | A silent voice costs a bridge read each frame | 8.1 to 0.95 µs for 48 voices. In Chromium the 48 voices cost 37 ms in 20 s before and 15 ms after, with about 25 ms of noise, so the web gain is not proven | low | on develop | `perf/idle-voices`, `114102b585` |
| 17 | T1 | Profiler stopped on a page with a blocked worker | Tool fix | low | on develop | `fix/profile-blocked-worker`, `c9e896e332` |
| 18 | X009 | Sky decode and noise volume on the main thread at load | First call in Node: 2K sky 120 to 48 ms, noise 126 to 93 ms. No kit uses them | very low | on develop | `perf/load-loops`, `e3c18daac4` (`02a1ea49bf` plus a test) |
| 19 | X078 | The pipeline record hashed each shader with BigInt | In Node: 40 KB of source 1.4 to 0.26 ms. No phone timing | very low | on develop | `087c3912f2` (replaces `8215472e79`) |
| 20 | X101 | The web engine finds each JavaScript object by a text key | In Node: a repeated read 0.47 to 0.74 µs down to 0.25 to 0.42 µs. The lookup was about 205 ms (7%) of a shooter load profile. In Chromium on the Iris Xe the shooter is ready in 4,551 ms instead of 5,857 ms on a first visit (median of 10) and in 3,418 ms instead of 3,933 ms on a repeat visit (median of 20). That is X101, X102, X103 and four other commits together. M1 is in the same branch | low | on develop | `perf/wrapper-by-number`, `becbaa27b5` |
| 21 | X102 | The level merge read each geometry again for each material kind | Counted, small scene: 3 scene walks to 1, 61 geometry reads to 12. Load time: see X101 | low | on develop | `perf/merge-reads-once`, `78e60c37d3` |
| 22 | X103 | The shooter town made geometry copies that nobody used | Counted: 7,717 thrown-away geometries to 117. Load time: see X101 | low | on develop | `perf/shooter-town-copies`, `c6f945f631` |

## B. End state of every open row

Owner, 2026-12-25: "i need all holes found on the reports fixed". Each row ends FIXED with a test, or CLOSED with a number. Source: the results table of the lanes.

| Rank | ID | Finding | End state | Commit | Before | After |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | X019 | A shadow-casting mesh that deforms rebuilds its automatic shadow LODs each time | FIXED | 712c4897c2, 65f4e02a64 | 0.93 to 1.45 ms a frame for a deforming caster of 33,000 triangles | 0.001 ms |
| 2 | X058 | Native: each shader node scans all live shader nodes when it is made | FIXED in wave 1. GAIN | `be64911652` | Make 8,000 shader nodes (native test): 889 ms, 24.09 KB a node | 27 ms, 0.06 KB a node (1 run) |
| 3 | X016 | Native: the first asset request reads and hashes the whole game package on the main thread | FIXED: check at first use, fails closed with the file name, the 2 GiB limit is gone | `2dc07d29eb` | 952 ms before the first asset | 0.25 ms to open, then 45 ms for the largest file (50 MB). All 500 files one by one: 981 ms, so a game that uses every file saves no total time |
| 4 | X005 | A change to the interpolated body set costs quadratic time | FIXED in wave 1. GAIN | `0906904ce0` | Add one body to 8,000 watched bodies (native test): 190 ms | 0.99 ms (1 run) |
| 6 | X061 | Native: every frame waits for the render thread while a shader compile is pending | FIXED, counted only | `139ec0d479` | one wait for the render thread in each frame with a compile open (5 of 5, 11 of 11), and each wait holds the present back for 120 frames | one wait for each compile |
| 7 | X084 | Phones: a worker keeps the text of every message it ever received | FIXED | 6d839df942 | 411 engine handles held after 200 messages | 0 |
| 7 | X084 | Phones: a worker keeps the text of every message it ever received | UNVERIFIED: the row is V8 worker handles and the APK runs QuickJS |  |  |  |
| 9 | X040 | Snow kit: each press rebuilds the whole 401 x 401 snow collider | FIXED recover window. CLOSED step 2: Rapier 0.19.3 JS has no heightfield writer; native Rust belongs to map-phones | 2a829876ba | two far tracks: 104,329 samples, 3.23 ms | 18 samples, 0.042 ms |
| 10 | X087 | Lava, magma and ash effects compute large grids in JavaScript each frame, also when off screen | FIXED in wave 1. GAIN | `27ea4855fb` | Lava flow, one frame, NOT in view: 6.86 ms | 0.04 ms (31 of 31) |
| 10 | X087 | Lava, magma and ash effects compute large grids in JavaScript each frame, also when off screen | FIXED in wave 1. GAIN | `27ea4855fb` | Magma pool / ash flow, one frame, NOT in view: 5.86 / 3.38 ms | 0.04 / 0.02 ms (31 of 31) |
| 10 | X087 | Lava, magma and ash effects compute large grids in JavaScript each frame, also when off screen | FIXED in wave 1. NEUTRAL | `27ea4855fb` | The same three effects, in view, CPU time: 3.6 to 7.6 ms | the same (398 of 909) |
| 11 | P1a | RTS kit: ground painting in JavaScript at load | FIXED in wave 1. GAIN, 22% (the commit title says a third) | `5cdf2fe693` | Paint the RTS ground, CPU time, at load: 797 ms | 625 ms (26 of 27) |
| 12 | X027 | Phones: the frame replay reads the clock two times for every recorded command, always | FIXED | e1a6208102 | 44 clock reads for 21 records | 23 (25 ns each) |
| 12 | X027 | Phones: the frame replay reads the clock two times for every recorded command, always | MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: 2.05 to 1.05 clock reads for each replayed record |  |  |  |
| 13 | X068 | A run of transparent draws marks its instance data changed each frame | FIXED | 0d95d53254 | a still transparent run uploads each frame | 0 uploads |
| 14 | X081 | Phones: each upload batch sleeps at least 50 microseconds, also when its buffer is ready | FIXED | fa4b0f3550 | 8 sleeps per frame (8 batches), 108 us each | 0 |
| 14 | X081 | Phones: each upload batch sleeps at least 50 microseconds, also when its buffer is ready | MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: 805 sleeps in 901 frames to 0 |  |  |  |
| 15 | X091 | Batched meshes upload all previous matrices each frame when motion vectors are on | FIXED in wave 1. GAIN in uploads, NEUTRAL in CPU (the pairs show noise) | `953589d310`, replaces it | 500 still meshes in one batch, full projection pass: 5.38 ms, one 50 KB upload a frame | 5.86 ms, no upload (13 of 31) |
| 16 | X007 | Native: every needsUpdate compares the whole attribute in JavaScript | FIXED: the comparison runs in C++ in 1 KB blocks and marks only the changed blocks. The third copy stays, it is what tells a game write from an engine write | `89c66779e4` | needsUpdate, one matrix changed: 482 to 532 us for 10,000 matrices, 4.3 to 8.8 ms for 100,000 | 38 to 44 us and 0.56 to 2.8 ms. All 100,000 changed: no clear gain (4.7 to 10.1 ms, now 3.3 to 5.5 ms, fill included) |
| 17 | X047 | Native V8 player: every pass runs every uniform hook, with no camera and no frame gate | FIXED (correct image, no time gain measured): uniform hooks got no camera, and frame hooks ran again for each target draw | `ee59ec6ae1` | a frame hook ran 5 times in one frame, height fog about 4 times too strong at 40 m | once in a frame, fog agrees with the shared formula within 1 level |
| 18 | X065 | Any object added or removed resets caches that belong to one root or rig | FIXED | 0b9b6df3da | tree walk 0.050 ms, rig bands 0.050 ms with a spawn off the scene | 0.017 ms, 0.020 ms |
| 19 | X088 | Phones: one animated character draws an extra shadow map for each cascade in every frame | CLOSED: cascades are nested around the focus, so the player character lies in every level window and no pass can be skipped (gain 0 for the named case). Far movers only would gain; path is engine "threejs", not the default | none | one mover pass per level | unchanged |
| 20 | O1 | Item writes (setXYZ, setMatrixAt, setColorAt) cost one engine call each | FIXED, and one bug: a frame with setMatrixAt and a write to instanceMatrix.array lost the second write on screen | `89c66779e4` | setMatrixAt 1.9 to 4.0 us, setColorAt 1.3 to 2.0 us, setXYZ 0.38 to 0.77 us | 59 to 143 ns, 57 to 141 ns, 26 to 75 ns |
| 21 | X002 | Web draw recording: one batched command stream instead of one glue call per WebGPU command | CLOSED: small ceiling. The lookup of the glue (getJsObject) is 0.12% to 1.07% of busy time in the play profiles of 4 kits. The probe gives 60 to 10 ns a command, and X003 with X012 leaves 4 commands a draw: at most 0.1 ms in a frame that records 500 draws again. A Map in place of the sparse array: about 20% of that 1% | none | up to 1.07% | unchanged |
| 22 | X017 | Native: model decode blocks the main thread | FIXED: a model that reads more than 256 KB decodes on its own thread | `23429f576d` | game thread stops for 627 ms | 18 to 29 ms. Total time is in the same range (585 to 1,320 ms against 627 ms on a busy host). 30 small models in sequence: 32 to 38 ms, no loss. 12 models of 2.9 MB: in sequence 0 to 10% slower, together 2% faster to 34% slower (3 pairs, busy host) |
| 23 | X048 | A bullet decal transforms the receiver's whole mesh in JavaScript | FIXED in wave 1. GAIN | `a262de2dd5` | One bullet decal on a 20,000-face wall: 24.35 ms | 1.45 ms (31 of 31) |
| 24 | O2 | Draw planning on the render thread | CLOSED: no frame gain. Five StressLab pairs of a prototype: main-thread CPU 14.9% less, frame time 30.2 to 30.1 ms. The game waits at its first conflicting write | none | 30.2 ms | 30.1 ms |
| 25 | X022 | Web: each image or canvas texture is read back to the CPU before upload | FIXED in #1018 | a0f137af8f | 20 to 32 ms of the main thread for one 2048 x 2048 picture | about 2 ms |
| 26 | X043 | Phones: asset reads block the game thread | FIXED for Android and iOS reads; embedded-bundle reads left in place (one bounded read of a local file) | 320d02da0f | a read ran on the game thread (16 MiB cached read: 11.9 ms desktop) | off the game thread |
| 26 | X043 | The same, found in review: a read outlived its runtime | FIXED | a954bf735a | "a read was still pending after its runtime was destroyed" | the read ends with its runtime |
| 26 | X043 | The same, found in review: a FIFO or device blocked the shutdown | FIXED | 0d72054a9b, c6426d6238 | the shutdown hangs, `ETIMEDOUT` | refused with `TN_FILE_NOT_REGULAR` |
| 26 | X043 | Phones: asset reads block the game thread | 204 streamed reads of 4 MiB, no error. MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: the one asset read of the proof app moved from the game thread to another thread. A streamed read under this counter is not measured |  |  |  |
| 27 | X066 | One streamed texture step drops every bind group and render bundle | FIXED | 51024a737a | each finer texture level dropped all bind groups and bundles | no drop |
| 28 | X086 | iOS: the table from JavaScript objects to native data never shrinks | FIXED (PRD-1032) for host objects on QuickJS and JSC: the native pointer lives in the object and dies with it. On JSC, arrays, functions and game objects keep the table, and no engine code stores private data on them. Tested with the real JSC engine file on Linux, not on an iOS device | see "iOS rows X085 and X086" | 1,000 dropped wrappers left 1,000 table entries, and a new object got the pointer of a collected one | 0 of 200,000 new objects get a stale pointer |
| 29 | X090 | Phones: each added or removed object makes the shadow node read the whole scene again | FIXED the re-listen part; the caster table walk and the per-receiver box pass stay | 824ae7f053 | 2,000 objects: 0.79 ms of listener work per spawn frame (10,000: 5.8 ms) | 0.23 ms (10,000: 1.0 ms) |
| 30 | X011 | Terrain tile meshes are built vertex by vertex in JavaScript although a tested C++ tile system exists | FIXED | 7b59d1740b | 129x129 tile 5.0 ms; 65x65 0.94 ms | 1.37 ms; 0.40 ms |
| 31 | P1b | RTS kit: needsUpdate reads update ranges back from Wasm as JSON | FIXED | 21c23cb8ca, 118490898c and "kept upload ranges end with every upload and copy" | the read back is 2.8% of rts busy time on #1018 alone, 1.75% after wave 1 | no read back between a clear and the next upload. No browser time with the fix yet |
| 32 | X055 | Reflection setup reads the full environment and groups per triangle in JavaScript | FIXED in wave 1. GAIN | `b44e8711c6` | Ambient cube of a 1024x512 byte sky, at load: 130 ms | 25 ms (21 of 21) |
| 32 | X055 | Reflection setup reads the full environment and groups per triangle in JavaScript | FIXED in wave 1. GAIN (the native and web engines parse JSON at each read) | `b44e8711c6` | Group reads for a two-material sphere: 9,800 | 1 (counted) |
| 33 | X079 | Dense skinned cloth searches all vertices for each vertex when it is made | FIXED in wave 1. GAIN | `e3c8394399` | Tethers of a cloth with 3,025 vertices, at load: 29.9 ms | 2.9 ms (21 of 21) |
| 34 | M1 | geometry.attributes name list is read twice for each key | FIXED in wave 1 | becbaa27b5 |  |  |
| 35 | X012 | Draw recording finds each vertex buffer by name and by hash, once per attribute per draw | FIXED | 98b6ee2757 | buffers, index and view group sent again at each pipeline change | sent once a pass: 3 pipelines on one mesh send the state commands of 1 |
| 36 | X015 | The world GPU cull re-checks every settled batch and re-reads all uniforms each frame | FIXED | aca1cb435a | 120 engine reads in 10 settled frames of 4 keys, 1 flag read per key and frame | 0 reads, 1 flag read per world |
| 37 | X003 | Draw recording sets state that is already set | FIXED | 98b6ee2757 | buffers, index and view group sent again at each pipeline change | sent once a pass: 3 pipelines on one mesh send the state commands of 1 |
| 38 | X029 | Phones: a scaled or sRGB canvas creates and drops a full-size texture every frame | FIXED | 4a370f9537 | new texture each frame: 3.5 ms CPU a frame, 120 textures in 120 frames | 0.17 ms, 1 texture |
| 38 | X029 | The same, found in review: a failed frame handed its texture out again | FIXED | 34a67cca31 | old pixels after a failed encoder finish | the texture is replaced |
| 38 | X029 | Phones: a scaled or sRGB canvas creates and drops a full-size texture every frame | MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: 599 canvas textures in 901 frames to 1 in 355 frames |  |  |  |
| 39 | X032 | GPU shadow page manager: the pack kernel compares every page slot with every other slot | FIXED | 0b6b7fb57d | 2,072 page slots ranked in a frame with no miss | 0 |
| 40 | X038 | Native: a decoded image is cleared and copied on the main thread | FIXED | `db0f94c6f5` | longest main-thread stall during a 2048 x 2048 decode: about 4.3 ms (median) | 0.2 to 0.8 ms |
| 41 | X041 | Legacy host: each input event builds two objects and four functions, and mouse moves are not merged | FIXED | b3b2651528 | 1386 handles for 33 moves and a click with no listener; 33 events delivered | 0 handles; 3 events |
| 41 | X041 | Legacy host: each input event builds two objects and four functions, and mouse moves are not merged | Touch drags move the character on both arms. MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: 20.7 to 16.9 script handles for each input event, 18% less. The proof app listens to input, so the handles for its listeners stay |  |  |  |
| 42 | X051 | Web: each return visit reads the whole cached release from disk and throws it away | FIXED in wave 1. GAIN in disk reads. Time not measured | `580e7be4a7` | Bodies read from disk by the fill on a return visit: every stored file | none (counted) |
| 43 | X073 | Terrain computes the detail level of every loaded tile in every frame | FIXED | b845f3082f | 289 tiles: 4.56 ms a still process, 18.2 ms moving | 0.003 ms; 1.6 ms |
| 44 | X082 | Phones: each texture upload ends the current buffer batch | FIXED (ready-pool limit not added: 3 ready blocks after a 40 MiB burst) | 817642a9aa | 8 upload submits per frame | 1 |
| 45 | X083 | Phones: the command recording buffer never gets smaller after loading | FIXED | bcaedc7ce9 | 8 MiB arena kept after one 8 MiB upload | 1 MiB after 60 small frames |
| 45 | X083 | Phones: the command recording buffer never gets smaller after loading | MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: 1,048,592 bytes in the steady state on both arms. The proof app loads nothing large, so the shrink after a large load has only its unit test |  |  |  |
| 46 | X092 | Each spell builds 64 hidden meshes, and 16 of them are never shown | FIXED in wave 1. GAIN | `f11785ff9e` | Build a fireball, 16 slots, at load: 42.5 ms, 64 meshes | 6.7 ms, 32 meshes (21 of 21) |
| 46 | X092 | Each spell builds 64 hidden meshes, and 16 of them are never shown | FIXED in wave 1. GAIN | `f11785ff9e` | Build a thunderstrike / an aegis, 16 slots: 31.4 / 15.5 ms | 6.0 / 1.8 ms (20 / 21 of 21) |
| 47 | X030 | Native: one TN_SURFACE_FRAME log line is written and flushed for every presented frame | FIXED, counted only | `82343ee111` | one flushed TN_SURFACE_FRAME line for each frame, without end | the first 60 frames only |
| 48 | X037 | Native: a game that draws on a 2D main canvas copies the whole frame for a screenshot each frame | FIXED | `d765543d48` | a 2D main canvas runs with no frame cap (0.5 to 0.6 ms a frame) and copies each frame for a screenshot | 16.7 ms a frame, copy only on request |
| 49 | X069 | BatchedMesh tells the renderer that it moved in every frame | FIXED | 09e3aa9f14 | a resting batch moved its revision each frame | revision holds |
| 50 | X072 | A terrain detail blend checks every seam of the map in each blend frame | FIXED in wave 1. GAIN, small. Time not measured | `5d6c9f83fc` | Seam jobs asked for during one GPU terrain blend: one more | one less (counted) |
| 51 | X014 | Native: each new object handle is entered in four separate maps | FIXED, and a leak: two of the maps kept an entry for each address ever seen | `be27386420` | 1,699 ns to make and drop an Object3D (median) | 1,218 ns, faster in 15 of 15 pairs, no record without a live handle |
| 52 | X033 | Each shader variant of a material builds its whole shader again | FIXED (key). The rest is CLOSED: a second build of a variant costs 0.06 ms for a plain material | c247b8c51f | 0.084 ms for a standard material, 2.04 ms for the largest case, 971 and 20,896 allocations | 0.064 ms, 1.62 ms, 584 and 10,459. Same shader text |
| 53 | X049 | Placing a mountain scans every vertex with one Vector3 each | FIXED in wave 1. GAIN | `f5268506ae` | Rim of a crag with 10,140 vertices, at load: 2.01 ms | 0.98 ms (29 of 31) |
| 54 | X021 | No kit and no example calls the grounding batch that #1017 shipped | FIXED (squad-commander template) | 1306c51a64 | up to 24 grounding calls a tick | 1 |
| 55 | X060 | Automatic batching walks the whole scene once per material flag group, and one returned mesh refreshes all | FIXED | 33a3ebcae6, 6a98206ddc, 6ad4c6bab8 | 10 full list sends when 10 of 100 sources return one at a time | 0 |
| 56 | X071 | Cell stand-ins (HLOD) read all their source meshes again in every frame | FIXED | ca8fc3abd8 | 91 us a material pair | 6.4 us |
| 57 | X074 | Loading a world cell composes all its placements in one step outside the time budget | FIXED | 12179510be | 10,000 placements reload 1.36 ms | 0.001 ms |
| 58 | X076 | Web property reads and writes look up names as text although numbered calls exist | FIXED | 552b139ebc | 185 to 193 ns a read of a long name | 165 to 173 ns, short names the same |
| 59 | X080 | Each character measures its own walking speed from the same clip | FIXED | 0d9dd3e4b9 | standalone 65-bone player 9.06 ms | 1.4-2.6 ms |
| 60 | X085 | iOS: each property that the host sets costs a descriptor object and a call into JavaScript | FIXED (PRD-1032): a new plain property of a host object is set directly. All other cases keep the descriptor. Timed with the JSC engine on Linux, not on an iOS device | see "iOS rows X085 and X086" | 208 ms for 100,000 property sets, 58 ms for 100,000 index sets | 69 ms and 11.6 ms |
| 61 | X013 | Bone palettes are composed one rig at a time on the main thread | CLOSED: the job pool cannot pay. One 65-bone palette takes 0.99 to 1.03 us, so the 13 people of open-world cost 13 us a frame, and a held pose composes none (PRD-878) | none | 1.0 us a rig | unchanged |
| 62 | X034 | Phones: render pipelines and layouts are never released | FIXED (blend state copies stay, about 24 bytes a target) | 4d31825459 | 33 pipelines held after 32 were dropped | 1 pipeline, 0 bind group layouts |
| 62 | X034 | The same, found in review: a live pipeline layout at exit | FIXED | d8593ff2f2 | 1 layout left at exit | 0 |
| 63 | X056 | The native player has none of the web's read caches for hierarchy, labels and numbers | CLOSED: small ceiling. A saved outdoor game run (start1.log) has 7.5 M crossings, and names, children, parent, material numbers and action fields are under 2% of them. One read costs 0.1 to 0.2 us, a list of 4 children 0.6 to 0.9 us: about 0.05 s of a 40 s run (estimate) | none | 0.1 to 0.9 us a read | unchanged |
| 64 | X062 | Native: one added or removed object makes the host re-check every object handle | FIXED | `11c8d5e4a8` | one spawn a frame checks all handles: 890 to 1,470 us with 10,000 handles, 1,700 to 1,970 us with 30,000 | 45 to 54 us; 100 to 121 us. A full round takes 16 frames, live handles stay at the old level |
| 65 | M3 | Weighted animation transitions read the same state twice | CLOSED: getEffectiveWeight is a field read; it saves 2-3 reads a fading rig a frame, and reuse needs an `enabled` read to stay equal | none | not timed | unchanged |
| 66 | X031 | Each streamed GPU placement goes through the updateRanges proxy, and scattered writes cost quadratic time | FIXED | 215cef2155 | 204 upload marks for a streamed block | 1 mark, 3 ranges |
| 67 | X036 | Native exit waits for every queued pipeline to compile | FIXED | `817e389d48` | exit runs all 40 of 40 queued compiles | the open ones finish, the rest drop and free what they own |
| 68 | X042 | Legacy host: getGamepads() builds the full pad, with a new function, on every tick | FIXED | 1ec5c96837 | pad, actuator, function, axes and 15+ button objects per pad per call | 0 new objects while the pad is unchanged; actuator once per slot |
| 69 | X044 | Android: small repeated work on the game and UI threads | FIXED (both parts) | 5f3132bbb1 | sweep 561 us on the game thread each second (61 threads); one log line per page message | 42 us thread start; one line per change |
| 69 | X044 | The same, found in review: two sweeps could run at once | FIXED | b819dfd808 | `most=2 running=2` | `most=1 running=0` |
| 69 | X044 | Android: small repeated work on the game and UI threads | Overlay `attached:true` log lines 3 to 1. MEASURED on the Android emulator, 3 minutes, `6c792c66a5` to `e13f5a14fd`: sweeps on the game thread 181.6 ms (197 sweeps) to 2.3 ms (the first sweep only) |  |  |  |
| 70 | X046 | Legacy host: a streamed file body is copied one extra time | FIXED | 70ac41dbe2 | 200 KiB file: 2 chunks, one 204800 byte join copy | 1 chunk, 0 copy (64 KiB read twice) |
| 70 | X046 | Legacy host: a streamed file body is copied one extra time | SHOWN: a 4 MiB `fetch` body arrives in 1 chunk, base 2 |  |  |  |
| 71 | X050 | Grass and scatter fields redo work for unchanged or slightly changed chunks | FIXED grass. CLOSED ScatterField merge: ceiling 0.07 ms (512) to 0.48 ms (4096), only on a tile count change | c7729500c7 | 77 mesh reads a still frame | 0 |
| 72 | X053 | Joined detail rung repeats its full member check every frame | CLOSED: the check costs 0.49 us an instance a frame; a slower clock delays the moved-member refusal; no kit ships a joined rung | none | 0.49 us | unchanged |
| 73 | X054 | The texture detail scan walks all visible meshes every 100 ms | FIXED: instance positions. The project-once part was already fixed by 979131d693 | ed0c62bbaa | texture stayed at 128 px for a near instance | sized by the instance |
| 74 | X075 | Batched characters update the skeleton twice and copy all bones into a new list | CLOSED: tried in fe407e710c and taken back in b643621326. A palette of 65 bones costs 1.0 us, and the kept palette missed new inverses and a matrix changed in place | none | 1.0 us a read | unchanged |
| 75 | O4 | ShallowWaterField step in C++ | FIXED in JavaScript (faces walked in place). C++ kernel not built: it would save about 0.5 ms more for one example, plus a second solver | 3d19f7fd14 | 160x160: 2.39 ms a step (1.54 no advection) | 1.26 ms (0.61) |
| 76 | X063 | Morph target data is copied and compared in full each frame | FIXED | 4b970e8e34 and "a face at rest keeps its morph targets" | 32 floats for two faces of one model | 16. A face at rest keeps its copy, because the shader reads it before it weighs |
| 77 | X035 | Phones: each getCurrentTexture and each render bundle installs its methods again | CLOSED: getCurrentTexture part is within noise (createTexture 44 us with and without its method install). Bundle encoder part was built (150 us to 8 us per recorded bundle, not per frame) and reverted: a shared table rejects detached method calls, which the reentrant-GC safety contract in webgpu_bindings_reentrancy_test pins | none | 44 us / 150 us | no change |
| 78 | X045 | Legacy host: canvas gradients, canvas contexts and audio nodes are never released | FIXED gradients; CLOSED contexts and audio nodes: 4000 cues at peak concurrency 4 made 4 gain nodes (core AudioBus probe, pooled=4), so audio nodes grow with concurrency, not time; one filter per voice; one context per canvas; the audio graph holds raw node pointers | dba5bd4fea | 101 gradients kept after 100 were dropped | 1 |
| 79 | M5 | Scene BVH reads each vertex of each instance | CLOSED: vertex push is 36 ms of an 882 ms SceneBVH build (4%); the SAH build dominates | none | 882 ms | unchanged |
| 80 | X004 | Every quaternion write computes Euler angles at once | FIXED | 3951058873 | blend and restore 178 to 183 ns a body; rotation.y 2.5 came back as other angles | 125 to 136 ns; the same angles |
| 81 | X020 | MetaHuman: joint and morph outputs are applied one property at a time in JavaScript | CLOSED: ceiling 0.15 ms a head (875 joints) an update in node; a batch call needs an engine kernel. Engine-host cost not measured | none | 0.154 ms | unchanged |
| 82 | X026 | Crowd avoidance looks up each moving agent on the navmesh two times per tick | CLOSED: tried in `b9edaa876a`, taken back in `8f3aead9fe`. A kept polygon goes stale when another polygon becomes eligible or the query filter changes, and the agent cannot see either. A test holds this case | none | 1 search (3 to 4 us) a moved agent a tick | unchanged |
| 83 | M4 | Rapier poses: two reads for each active body (X025 is the C++ writer for it) | CLOSED: node writes are 0.08 us a body in node; Rapier reads are 0.94 us and the engine loop cannot remove them. Engine-host write cost not measured | none | 0.08 us a body | unchanged |

### Rows that the table above did not have

| ID | Finding | End state | Commit | Before | After |
| --- | --- | --- | --- | --- | --- |
| X018 | Native worker messages carry binary data as JSON number lists | FIXED | `015ea98606` | 8 MB posted to a worker: 520 to 600 ms | 2.7 to 3.0 ms |
| X023 | Small items of 1.1% of a frame or less each | FIXED: the text key per draw and the flag read per shadow draw. CLOSED: the other items, no clear single fix | `ad999c158e` | one text key per draw per frame (0.24% of a web camera turn) | none in a still frame |
| X024 | Load-time vertex loops that push into JavaScript arrays | FIXED | `be93c6eccc` | navmesh input 7.8 ms per 100,000 vertices, 64 x 64 cloth 12 ms | 1.5 ms, 8.8 ms |
| X104 | The starter crashed on Android emulators: 56 bytes a sample against a limit of 32 | FIXED | `a97f668a57`, `703b76e216` | dies before the first or second sample | alive in 14 of 14 samples, 0 limit errors |
| X105 | Desktop builds did not use the `define` values of the Vite config | FIXED | `ad76b82b83` | `import.meta.env` is empty on desktop | the values of the config |
| Note 1 | Legacy host: listener options stored as `capture` | FIXED | `617d40fa25` | 3 calls where 1 is right | 1 |
| Note 2 | Legacy host: canvas `drawImage` ignored scale, and host canvases drew nothing | FIXED | `feadcbbe8c` | wrong size or nothing, 325 us a draw | correct size, 5 us |
| Note 3 | Recorded image copies dropped `premultipliedAlpha` and the BGRA swap | FIXED | `66e56d7f91` | 200,100,40,128 | 100,50,20,128 |
| Note 4 | Metal ray tracing: transposed instance transform | FIXED, not compiled on a Mac | `55cf8650da` | translation lost | column order as on Vulkan |
| Found by the X017 test | `setTimeout(fn)` from its own callback hung the player | FIXED | `8e321298cb` | endless loop in one tick | one run a tick |
| Found in wave 2 | Without a window, frames piled up on a slow GPU | FIXED | `5ffd73b8bd` | slowest readback 53 s | 0.5 s |

### iOS rows X085 and X086

PRD-1032 built this. The real engine file runs on Linux against `javascriptcoregtk-4.1`. A Mac or an iOS device has not run it.

- **X086, stale pointer and table growth** (`packages/runtime-native/src/js/jsc_engine.mm`). `newObject()` already makes objects of `ordinaryObjectClass_`, and private data of such an object dies with it. `setPrivateData` and `getPrivateData` use `JSObjectSetPrivate` and `JSObjectGetPrivate` when `JSValueIsObjectOfClass` is true, and keep the table for all other objects. The receiver lookup in `nativeCallback` calls `getPrivateData`.
- **X085, cost of a property.** For an object of that class, when `JSObjectHasProperty` is false, no setter can run, so `JSObjectSetProperty` is safe. All other cases keep the descriptor. The four descriptor strings are made once.
- **Proof:** `threenative-js-engine-contract-test` runs each check on QuickJS and JSC. It is red without the fix: the first new object (QuickJS) and object 30,626 (JSC) got the pointer of a collected object.
- **Still to do on a device:** the same test on iOS. It needs a Mac.

## Audit after both waves

PRD-1032 owns these rows.

| ID | Hole | State |
| --- | --- | --- |
| X086 | QuickJS (Android rollback) and JSC (iOS): a new object can inherit the native pointer of a collected one | FIXED, tested on Linux. No device run |
| X085 | JSC: a plain property costs a descriptor object and a JavaScript call | FIXED, 3.0 times faster on Linux. No device run |
| X-N32 | The screen recorder keeps full frames without a limit | FIXED. The queue stops at 2 GB, about 580 frames at 720p, and reports the dropped ones. The first version stopped at 30 frames. The final review found that a normal short video then lost most of its frames, and that an MP4 played too fast (`e5797d4a49`). A dropped frame keeps its time in the WebP and in the MP4 (`bae57c08c6`): the lengths come from the finished WebP, because its encoder joins equal pictures. Checked with the real encoder and ffmpeg: 10 frames with 4 equal and 2 dropped give 10 MP4 frames in the correct order. No recording of a game: `webpmux` is not on this computer |
| X-N10 | Shadow proxy parts read `geometry.groups` once for each part. A probe gave 4.33 ms for 128 parts against 0.031 ms with one read | FIXED (`c44d802b8f`). One read for each proxy call, red and green test. No kit run |
| X099 rest | A new or teleported character can get stuck on its first movement | FIXED (`9976129238`, `8ae28d40f2`, `bd47047860`), in the Wasm and in the JavaScript host. A teleport on each tick does not hold a neighbor. Only changed colliders go into the search tree: one added box in each step with 5,000 boxes costs 1.45 ms for a step, before 1.68 ms (noisy host). A new wall in the JavaScript host is still missing from the tree for one step, as before. The JavaScript host rejects a distant new character before it asks Rapier (`baf58e6946`, not timed) |
| L1 rest | A memo field with the name `__proto__` is lost | FIXED (`f883e5b538`), red and green test |
| X009 rest | A truncated HDR file gives a black part instead of an error | FIXED (`f7cea1a30f`). The decoder refuses the file with `TN_HDR_INVALID` |
| X008 rest | Text decoding uses twice the input size as scratch memory | FIXED (`a71cfa0b4b`). The scratch memory is at most 8,192 units. 1 MB of ASCII text: 11.7 to 10.0 ms in Node. No run on the player |
| S-1 | A native game that a test runner starts stands still at tick 0 when its start takes more than 12 ms before the first file load. A load waits for a tick, and the runner gives no tick before the scene is loaded (since #1013) | FIXED (`6198b35a48`), found by the stress lab. Red and green test |
| S-2 | The V8 bridge refuses a list of engine objects in an options object. A native game with a level-of-detail model and a virtual shadow ends in its first frames with `TN_ABI error` | FIXED, found by the stress lab. Red and green test |
| S-3 | JS Rapier host (`engine: "threejs"`): no sensor exit event after `setBodyTransform` | NOT REPRODUCED. A reviewer saw it one time. A new probe moved each of 4 body types into and out of 2 sensor types with `setBodyTransform`, in the JavaScript and in the Wasm host: both hosts gave the same events, and a dynamic body gave enter and exit |
| S-4 | Every native game with the default look and 4x smoothing ends in a segmentation fault on its first picture on Intel Gen9 chips and older (seen on HD Graphics 620, Linux). Dawn keeps 9 clear values for a pass, and a 4x scene pass with five colours writes 11 of them over its own attachment count. The switch that avoids this (`vulkan_use_dynamic_rendering`) is forced off by Dawn on these chips. The engine of 20 December does the same | FIXED: without that switch a 4x scene pass resolves 4 colours at most, and the post targets take their own pass (`TN_MSAA_AUX_SPLIT`). `native_engine_renderer_aux_targets_without_dynamic_rendering` crashes on the old code (exit 139 on lavapipe) and passes with the fix. On that laptop the old player ends at tick 16, the fixed one ran the full lab for 90 s (3,264 ticks) and 120 s under the Vulkan validation layer with no message. Other chips keep one pass |
| S-5 | Web: a weight change of an animation action threw away its kept clip and root, so each read crossed the bridge again. Beach game, `getClip` calls: 3,596 in 65 pictures at the shore and 4,060 in 66 pictures on a walk | FIXED in #1033 (`b994567a07`): 121 in 69 pictures and 58 in 65. 50,000 weight changes with a clip read: 163.81 to 86.05 ms of Wasm thread time (median). No stable frame time gain: base 111 to 125 ms a picture, new 110 to 113 ms, and busy walks were 2.5 to 3.6 ms slower. The owner of #1033 measured it |
| S-6 | Web: `getWorldPosition` and the other world queries uploaded all waiting geometry edits first, also of other objects | FIXED in #1033 (`b994567a07`). 3 full vertex uploads to 0 until a draw or a raycast needs them |
| S-7 | Web: the frame meters read `performance.memory` on each picture, also with debug off. In 40 s profiles of production builds this is 2.8 to 4.8% of the busy time in 7 of 11 kits (farming: 1,493 ms in 42 s, about 0.6 ms a picture) | FIXED: `createWorkReader` uses `readHeapBytes`, which asks at most once in 50 ms. Test: 60 reads in 600 ms become 12, the sum of `jsAllocBytes` stays complete. New share in 40 s profiles: 0.1 to 0.4% in all 26 kits, shooter 0.1%, farming 0.3% |
| S-8 | Web, open-world kit: memory grows while the player walks. 30 simulated minutes over new land: JS heap 20.8 to 35.2 MB, Wasm memory 61 to 153 MB. There and back: JS +17% after minute 5. The base engine grows more, so this is older than the map work | two owners FIXED. Walk of 30 minutes with the full fix, minute 5 to 30: over new land engine memory +108% to 0% (flat at 73.5 MB) and JS +50% to +9.7%, there and back engine memory +20% to 0% and JS +17.5% to +5.3% (median of three runs: +5.3, +0.1, +7.8). The bar was 5%, so the JS part stays open in PRD-1036. It peaks at 22.2 to 22.3 MB in all three runs. The rest of the JS growth has no owner yet: two snapshots 10 minutes apart show no more players, and about half of the 0.4 MB between them is compiled code. **First** (`2df6b5c184`): `engineRateStates` (`render-camera-cull.ts`) held every character that was ever spawned, with its bones, when a kit dropped it without disposing its player (12 at minute 10, 29 at minute 20). The table is weak now. `render-camera-cull.spec.ts` was red before and is green after. This alone did not stop the growth (+20% there and back). **Second** (`5b5a378ab5`): `AnimationPlayer` put closures on the character and on its actions, and the C++ mixer holds both, so the player, its mixer and the character kept each other. On the Wasm module 60 of 60 dropped characters stayed, now 0. `animation.spec.ts` was red before and is green after |
| S-9 | Native and web: the stress lab did 11% more instructions per tick than on 20 December (54.5 to 60.3 million, median of 900 ticks, two runs each). One character that changed its distance level cancelled the GPU route for the bones of the whole crowd (120 characters), and no later frame brought it back: `gpuBoundaryVisits` 120 to 0, `joinDependencyVisits` 3 to 136,851 per frame | FIXED: a swapped geometry or material keeps the route while it still qualifies (`GpuJointScene::current`), test `gpu_joint_plan_survives_unrelated_hierarchy_changes` red on the old code. In the lab: 120 boundaries again, 3,003 visits. On the NVIDIA card, two runs an arm, 900 ticks: 51.7 million instructions a tick, against 54.4 on 20 December and 60.3 before the fix. First picture after 1.0 to 1.3 s, before 5.6 to 5.7 s. Equal pictures, 5.29 to 2.80 million triangles. CPU profile of the main thread on the same card: draw loop 9.2%, draw list (`RenderDatabase::project`) 4.1%, ground check 3.6%, all else below 2%. The milliseconds are not usable, the host had a load of 33. Known limit: a character that turns transparent still takes the crowd off the GPU |
| S-10 | Native: a game with more than 12 ms of its own work in each tick or picture could stop loading for good. The time budget for loads started before that work, so each waiting load found it spent (since #1013) | FIXED (`93c0afa0ac`): the budget starts at the first load of a turn, and the oldest waiting load always gets a place (`a174a335e8`). Two test cases, red on the old code. Found by the final review |
| S-11 | Web and native: a removed object is not freed when its own data points back at something that holds it, for example `hitbox.userData.owner = enemy` or `enemy.userData.mixer = mixer`. Plain three.js frees these | FIXED on web and desktop (PRD-1036, #1042). All 11 tested cases are freed, 8 of them stayed before. A random test compares each game step with a model of what must live. Known cost: the first safe point after 50,000 new objects, 20 to 59 ms on web and 2 to 7.3 ms on desktop |
| S-12 | Web, shooter: the C++ check that merged objects stand still (`SourceGuard::same`, `bindings_scene.cpp`) takes 5.9% of the busy time, about 0.4 ms a picture on an Iris Xe | OPEN LEAD, not a bridge cost: the check runs in C++. It compares every ancestor of the merged objects in each picture. A change counter on the object could replace the compare |
| S-13 | Web, all 26 kits of the second profile pass: the engine reads the clock (`emscripten_get_now`) for its own stage times, four times for each offscreen pass. 0.02 to 0.2 ms a picture | CLOSED: cost of the frame report, and `cpuMetersOff` switches it off |
| S-14 | Web, `rain` kit: 15 pictures a second on an Iris Xe | CLOSED: not the bridge. GPU time 63 ms a picture, frame work in the page 3.2 ms |
| S-15 | A game that holds its start always gets a second warm-up when it has a cutout material: setting `alphaToCoverage` raises `material.version` in the owned engine, so the engine takes its own change for new content | FIXED: the renderer converts the cutouts before the snapshot, and the snapshot compares the meshes and lights themselves. Test: one held warm-up before, none now. A mesh that was added, shown or changed, and a light that starts to cast shadows, still get one. Reported from a game: about 100 ms on Intel and 150 ms on an RTX 2080 at each start. The gain with the fix is not measured yet |
| S-16 | On iOS (JavaScriptCore) the host reads a typed array from the start of its backing buffer, not from its own start: `data.subarray(1, 3)` in a `writeBuffer` uploads the wrong bytes. V8 and QuickJS are right | FIXED: `getArrayBufferData` adds the byte offset of the view. Found by the new value contract in `js_engine_contract_test.cpp`, which gives V8, QuickJS and JavaScriptCore the same questions on types, buffers, properties and errors. JavaScriptCore ran on Linux, not on an iOS device |

## E. Closed, parked or rejected

| ID | Lead | Reason |
| --- | --- | --- |
| X010 | WorldCells.stats() builds its full report for one number | The only reader on each frame is a preview example, not a kit |
| X059 | The shadow cull slot list only grows and is searched from the start for each draw | At most 0.5% of busy time in 4 kit play profiles |
| X064 | Automatic lamp shadow size is computed again each frame for a still scene | At most 0.5% of busy time in 4 kit play profiles |
| X067 | Each draw joins and hashes the full shader text while its pipeline compiles | At most 0.5% of busy time in 4 kit play profiles |
| X070 | Walking past one impostor cell uploads the far impostor buffer of the whole map | Rejected in review: the engine reads dirty byte spans, and the ranges would pile up. PRD-891 owns the finding |
| X077 | The test helper that every kit installs walks all game entities in every tick, also for players | Tried. Whole-frame result was mixed in two kits, so nothing ships |
| X094 | The per-frame projection report walks the whole scene after any add or remove | At most 0.5% of busy time in 4 kit play profiles |
| X096 | A sky, or one two-sided transparent object, moves the whole draw list each frame | At most 0.5% of busy time in 4 kit play profiles |
| X025 | The C++ physics pose writer exists, but no game reaches it | Merged into M4 |
| W1 | Skip merged meshes in the C++ matrix walk | Rejected in review: a merged mesh can be a light target or take a raycast. K1 replaces it |
| M2 | One sphere test for each mesh in the texture mip scan | The outdoor game trace shows that this scan is not the cause. No gain shown |
| - | Precise `Box3.setFromObject` on native | Already one engine call: 2.5 ms for 10,201 vertices. |
| - | StressLab writes 2,000 matrices each frame | It writes 100. |
| - | Attribute reads on native, attribute writes on web, animation and grounding batches | Shipped: #1013, PRD-860, PRD-898, PRD-899, PRD-877, #1017. |
| - | Outdoor game menu, hitch, render bundle and startup work | Owned by the outdoor game lanes. |
| - | Bridge crossing count as a ranking | All crossings of the outdoor game run cost about 0.4 s of 40 s (estimated from the measured cost of each call). CPU profiles rank the work instead. |

**Owned by other work**

| ID | Finding | Owner |
| --- | --- | --- |
| X-D01 | Strata walk: writeBuffer is 41% of the main thread | PRD-891 (OPEN, not started) owns it: 44 MB a frame at an overview. This is the missing CPU number for its priority: raise it above P2. |
| X-D02 | ctx.raycast walks the whole scene in JavaScript for every ray | PRD-764 owns it. PRD-748 removed the non-mesh crossings only. |
| X006 | The per-voice audio pose sync crosses the bridge several times per voice | Board A1, manager w4W:p1. Found by both of us at the same time. |

## Not covered

- **Phones:** no physical phone and no iOS run. The Android emulator ran both arms of the phone rows.
- **Memory:** heap samples exist for one web kit (open-world, 30 minutes, S-8), the stress lab (web 10 minutes: engine 115 MB flat, JS 47.6 to 48.4 MB from minute 2; native 10 minutes on the final code: 685 to 689 MB) and one private game (flat at 1,290 MB of engine memory). S-11 is fixed (PRD-1036). The JS part of S-8 misses its bar and stays open there.
- **GPU time:** only the shooter budget scenario on the desktop RTX 2080, web, two runs an arm, clock not locked (1,005 to 1,380 MHz), GPU p95: 18.64 and 18.25 ms on `c8a7d69bd6`, 16.51 and 17.55 ms on `e13f5a14fd`. CPU p95 in the same runs: 14.43 and 11.60 to 8.61 and 9.87 ms. X032 and X088 have no GPU timing of their own.
- **Play profiles:** all 35 kits have a 40 s web profile on the Iris Xe: 11 on `e13f5a14fd`, and the other 24 plus shooter and farming on the branch of PRD-1032. No console error in the second pass, 59 to 60 pictures a second except `rain` (S-14). The walk key was held, so fights, menus and later levels are not covered. MetaHuman has no profile. `snow` (7.6%) and `racing` (5.8%) have a hot function in the physics Wasm module, which has no names.

**Correctness notes from the survey:** all five are fixed. Four have a row above, the instance positions in the texture detail scan are X054.

## Proof for each fix

Copied from the map of the manager. A box is ticked only after its check ran and passed. All fixes are on develop since #1025 and #1026.

### Red-green proof of every branch

2026-12-25, against base `c8a7d69bd6`: each source file with a behavior change was put back alone, and a committed test failed. With the fix, the tests passed.

- [x] All 17 TypeScript, script and physics Wasm changes. Logs: `proofs/red-green/summary.txt` and `per-file.txt` in the task home.
- [x] Three tests were too weak and are fixed: K tested the built package instead of the source, X009 did not notice a lost noise fix, and S1 had no test for the open-world kit.
- [x] X093, X095 and X097 (C++): red on a base Wasm build and green with the fix, on the laptop, before this pass.
- Not covered by a failing test of their own: the call sites of D1 in `browser-entry.ts`, `browser-backend.ts` and `core-three.mjs`. They pass on one shared function, which has a test.

### X101: engine objects found by number

- **Branch:** `perf/wrapper-by-number`, `3fcbffb529`. No PR.
- **Cause:** each object that the engine hands out got a text key such as `5:2:7:9`, and the map hashed that text. This also happened when the JavaScript object already existed, for example for each `children` read in a walk.
- **Fix:** the map keys on one exact number made of slot, generation and context. The text is built only when something reads it. A handle too large for an exact number keeps its text key.
- [x] Red on base: 103 text reads for 101 object reads, 1 with the fix (the one in the test).
- [x] 740 package tests pass, typecheck clean.
- [x] Benchmark of the bundled bridge code: `proofs/x101/wrapbench.ts`, 3 pairs.
- [x] Independent review by Astra: APPROVE in round 2.
- [x] Shooter load in Chromium, Iris Xe, 10 first visits and 20 repeat visits an arm: 5,857 to 4,551 ms and 3,933 to 3,418 ms. The two arms differ by 7 commits, not only by this one.

### O3: posed bounds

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
- [x] The same scenes on the Wasm engine under Node, with plain three.js as the reference: 145 boxes, largest difference 4e-16 m (PRD-1032). When the two mesh selections of one model get their first call at different poses, they differ by up to 1.4 mm. That is the last behavior change below.
- No shipped kit calls it, so there is no game run.
- [x] Integrated: on develop with #1025.

Behavior changes, all toward the correct answer: Points below a model no longer count as its feet. An unselected child of a skinned mesh stays out of the lowest point. A bone whose vertices all sit at its head keeps its sphere. A second mesh selection of one model is calibrated once at the pose of that call.

### A1: silent voices

Source: `packages/three-native/src/audio.ts` (`updateAudio`), used by the browser and the native player. `AudioBus` (`packages/core/src/audio.ts`) parks up to 48 idle voices in the scene. Each one paid a `parent` read across the bridge on every frame.

**Measured** on the native V8 player, one pinned core: 48 idle voices go from 8.1 to 0.95 µs a frame. 40 idle and 8 playing voices go from about 15 to about 7 µs. In outdoor game play this read took 0.9% of the sampled time. A kit gains only a few µs a frame on native.

- [x] Failing test first: 50 parent reads in 50 frames, now 0.
- [x] three-native and core audio tests: 787 passed, 2 skipped. Typecheck and lint are clean.
- [x] Independent review by Astra: APPROVE.
- [x] Web timing in Chromium, Iris Xe, 20 s, 4 runs an arm: 48 idle voices cost 37 ms before and 15 ms after, with about 25 ms of noise. The web gain is not proven.
- No before and after in a game: 48 voices are already below the noise on the web.
- [x] Integrated: on develop with #1025.

### L1: asset memo hash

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
- [x] Native player: shooter, rts and open-world ran 60 s each on the NVIDIA card with develop `e13f5a14fd`, no game error (PRD-1032).
- [x] Integrated: on develop with #1025.

Accepted limit: a view that starts off a 4-byte boundary is copied for a moment to hash it.

### X001: camera walk

Source: `packages/core/src/render-camera-cull.ts` (`#prepareCamera`). The survey measured three walks of the camera subtree, 4.4% of an outdoor game web camera turn. Only the walk in `apply` (about 1.4%) is safe to remove, because the matrix pass runs just before it. Rig bands, `beforeRender` callbacks and LOD selection read the result of the other two.

- [x] Failing test first: 2 walks in one frame, now 1.
- [x] Core test suite.
- [x] Independent review by Astra: APPROVE on the third version.
- No before and after of this change alone in a game. The shooter as a whole went from 22.65 to 18.71 M instructions a frame with wave 1.
- [x] Integrated: on develop with #1025.

### K1: static town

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
- [x] Native player: shooter, rts and open-world ran 60 s each on the NVIDIA card with develop `e13f5a14fd`, no game error (PRD-1032).
- Phones: no run of a kit. The emulator ran only the counter app of the phone rows.
- [x] Integrated: on develop with #1025.

### S1, D1 and X089: released objects stay in memory

Source: `packages/core/src/static-transform.ts`, `packages/core/src/render/mesh-pool.ts`, `packages/three-native/src/object-surface.ts`.

- **S1:** `markStatic` kept each root in a module map, and no owner took it out. The survey kept 500 unloaded blocks (58 MB) in a probe. Now a scene releases its roots at its exit, a world its chunks at eviction, the open-world kit its blocks, and an instanced draw itself on `dispose`.
- **Older bug found in review:** eviction of a split chunk skipped every second recorded draw. Fixed there too.
- **D1:** on the native player, `dispose()` did nothing for these classes. Core and game code that waits for three's `dispose` event did not run. Checked on the V8 player before and after.
- **X089:** a released geometry stayed as a key of the pool.
- [x] Failing tests first, for each case.
- [x] core and three-native suites: 6,347 passed on version 3. core alone on the final version: 5,611 passed, 6 skipped.
- [x] Independent review by Astra: five versions rejected, version 6 approved.
- [x] Integrated: on develop with #1025.

Accepted limits: a chunk whose own root the caller also froze loses that mark at eviction. A chunk whose attachment throws still takes the older failure path.

### X093 and X095: textures of disposed node materials

Source: `render_database.cpp`, `renderer_frame.cpp` and `graph/history.cpp` in `packages/runtime-native/src/engine/renderer`. Three owners kept a disposed material's node graph, which owns the pixels of its textures: a table for each material, each compiled program, and the hidden object warm-up after its work ended.

**Measured** in the built collectathon kit, Debian laptop, 200 node materials with a 4 MB texture, made and disposed one by one. Wasm memory at the end:

| | Before | After |
| --- | --- | --- |
| Drawn materials | 876 MB | 232 MB |
| Materials that were never visible | 880 MB | 235 MB |

- [x] Browser probe before and after. JavaScript had freed the objects in both arms.
- [x] X095: failing test first, `render_graph` case `objects`, in the Wasm build.
- [x] X093: failing test first for the table, `node_textures_leave_the_database`, in the Wasm build.
- [x] `node_textures_leave_the_renderer` covers the programs and the warm-up. It passes on the software Vulkan driver (PRD-1032).
- [x] Engine suite in Node: the same 11 of 292 tests fail on base and with the fix.
- [x] Shooter kit: 14 scenarios pass. Five poses are pixel equal. The dock pose differs by 1 to 2 pixels, as base does from itself.
- [x] Independent review by Astra: three versions rejected, version 4 approved.
- [x] Integrated: on develop with #1025.

Accepted limit: a mirror that is alive but no longer draws keeps the graphs of its last programs.

### X097: merged sources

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
- [x] Native player: shooter, rts and open-world ran 60 s each on the NVIDIA card with develop `e13f5a14fd`, no game error (PRD-1032).
- Phones: no run of a kit. The emulator ran only the counter app of the phone rows.
- [x] Integrated: on develop with #1025.

### X098: RTS fog of war

Source: `packages/create-threenative/templates/rts/src/render/terrain.ts`. The rules renew the vision each 0.3 s. The kit blurred and uploaded the fog in each tick, 20 times a second. It now compares the cells first.

- [x] Failing test first: 7 uploads where 1 is wanted.
- [x] Built kit, Iris Xe, 4 alternating pairs: 2.56 to 2.39 ms of CPU work for each frame, 7% less.
- [x] 52 unit tests, and 9 of 9 scenarios on both builds. Astra checked that the fog bytes are equal.
- [x] Native player: shooter, rts and open-world ran 60 s each on the NVIDIA card with develop `e13f5a14fd`, no game error (PRD-1032).
- Phones: no run of a kit. The emulator ran only the counter app of the phone rows.
- [x] Integrated: on develop with #1025.

### X099: overlapping characters

Source: `packages/runtime-native/native/physics/src/lib.rs` (web and native) and `packages/physics/src/simulation.ts` (only for `engine: "threejs"`). The Rapier character controller has no way out of an overlap. It repeats one zero-length hit for 20 iterations, and its platform friction cancels a step away from the other character. A move now ignores a character that it overlaps or touches, when the first millimetre does not start towards it. If a floor or a wall turns the move towards an ignored character, the move is made again with every character solid.

**Measured** in the built open-world kit on the laptop, with positions read from the running page: walkers 96 and 99 spawned on one corner and did not move in 28 s. One walker stuck to the player. The physics step took 1.0 to 1.3 ms for 13 people. With version 1 of the fix it took 0.24 to 0.40 ms, and nobody was stuck.

- [x] Failing tests first, in Rust and on both backends in TypeScript.
- [x] 308 physics tests and 47 crate tests pass. Web equals native bit for bit (`physics-web-parity.node.mjs`).
- [x] Reviews 1 to 4 by Astra: each rejected. They showed ways for a character to pass through another one or to fall from a head. Each case that Astra found in versions 1 to 4 and that became a test passes now.
- [x] Review 5 by Astra: rejected. The contact query of Rapier can be wrong by 12 mm for two overlapping capsules, and one walker then pushed another one back at walking speed. Version 6 uses the exact distance for upright capsules and balls. A mixed pair, such as a capsule and a box, stays solid as before.
- [x] Version 5 in the built open-world kit: nobody stays stuck, 0.27 to 0.44 ms for each physics step after the start.
- [x] Review of version 6 by Astra: approved. Two limits stay: a dip inside the first millimetre, and a small noise in the query for two boxes.
- [x] Version 6 in the built kit: 0.28 to 0.6 ms for each physics step.
- [x] Kit scenarios with version 6: 18 of 19 pass on the Iris Xe. The one that fails is the frame time budget (PRD-1032). The before and after of the whole kit is in the table at the top: 70.30 to 26.11 M instructions a frame.
- [x] Native player: shooter, rts and open-world ran 60 s each on the NVIDIA card with develop `e13f5a14fd`, no game error (PRD-1032).
- Phones: no run of a kit. The emulator ran only the counter app of the phone rows.
- [x] Integrated: on develop with #1025.

Found on the way, not changed: the kit can spawn two people on one corner, so they walk inside each other until one turns. In the `threejs` path, a read of `collisionGroups()` in a Rapier filter (one-way layers) leaks a borrow, and `world.free()` then throws.

### X100: RTS batches that stand still

Source: `packages/create-threenative/templates/rts/src/render/army.ts`. In the profile, `army.sync` was 23.5% of the busy time and the uploads were 15.4%. A batch now keeps the numbers that place its copies and skips a frame in which none changed.

- [x] Failing test first: 48 meshes were uploaded although nothing moved.
- [x] 53 rts unit tests, and 9 of 9 kit scenarios on the new build.
- [x] Built kit, Iris Xe, against X098: 2.49 to 2.18 ms and 2.71 to 2.34 ms of CPU work for each frame. Three more pairs are not usable, because other jobs ran on the laptop.
- [x] First review by Astra: rejected. With `engine: "threejs"` a still frame sent the whole buffer, because the mesh had dynamic usage. A copy that came back could keep an old place. Both are fixed, each with a test that failed first.
- [x] Second review by Astra: approved. A still frame sends 0 bytes, and one moved worker sends 640.
- [x] Kit scenarios with version 2: 9 of 10 pass on the Iris Xe. The one that fails is the frame time budget (PRD-1032).
- [x] Native player: shooter, rts and open-world ran 60 s each on the NVIDIA card with develop `e13f5a14fd`, no game error (PRD-1032).
- Phones: no run of a kit. The emulator ran only the counter app of the phone rows.
- [x] Integrated: on develop with #1025.

The read back of update ranges, 2.9% of the rts busy time, is fixed as P1b.

### K: keyframe tracks and rig bounds

The owned engine answers `track.values` and `track.times` as copies.

- **Bug:** `reconcileMirroredClips` (`packages/core/src/asset-model.ts`) wrote its repair into a copy, so it changed nothing. On the real native player the repaired key read -0.3 before and 0.3 after the fix.
- **X039:** the animation composer read a copy for each key: 1,010 reads became 30 in the test.
- **X052:** the rig bounds loop stops early. Survey probe in Node: 17.8 to 0.5 ms for 30,000 vertices and 65 bones, once for each model load.
- [x] Failing tests first.
- [x] core and three-native suites: 6,342 passed, 8 skipped. Core typecheck is clean.
- [x] Independent review by Astra: APPROVE.
- [x] Integrated: on develop with #1025.

### X077: playtest tick, parked

A counter from `Area3D` removed the walk between contacts, with tests. The walk was 43 ms of 2,189 busy ms in open-world and 13 ms of 1,979 in collectathon. Whole-frame CPU work, median: open-world 4.70 to 4.52 ms (3 pairs), collectathon 4.32 to 4.54 ms (7 pairs). The laptop ran near its heat limit, and the loss has no explanation, so nothing is claimed and nothing ships. The patch is in the task folder (`proofs/x077/parked-x077.patch`).

### X008 and X028: native host

- **X008** (`packages/runtime-native/src/runtime-scripts/fetch-polyfill.js`): 1 MB of text 97 to 14 ms, a data URL 224 to 14 ms on the V8 player. In Node, garbage collection for 24 MB 948 to 16 ms. Review: APPROVE, 21 tests pass.
- **X028** (`packages/core/src/renderer.ts`): the gate asked the native host to wait for the GPU on each frame. It now runs in browsers only. Review: APPROVE on the third version. There is no phone timing yet, and the owner's phone needs the owner's permission. **End state: closed.** This change stays out of both waves. A second attempt in the host (`66a0991b42`, `656108f05f`) is reverted, because its wait was not correct in four cases. A correct version needs a recorder that can hand over submitted work while another encoder is open.

### Desktop HUD and present path (PRD-1034, on develop)

- **Script guard:** it counted the wait for the vblank as a long script turn and presented one frame more. A vsync game under a HUD had 56 to 57 pictures a second, now 60.
- **Page picture:** it was taken before the world draw. Taken right before the present, mouse to screen at 60 Hz fell from 70 to about 49 ms. Web needs about 30.
- **Page process:** the offscreen page waited for a 60 Hz clock of its own. The median wait fell from 33 to 3 ms (`native/ui-overlay/src/offscreen.rs`).
- **Quit:** 9 of 180 stress runs hung, now 0 of 180.
- **Rule:** a present that is prepared late must go out before `Renderer::setSize` releases its targets, or one picture is black.
- **Closed lever:** hold the present until just before the vblank. Two tests, no gain.
- **Cause of the gap to web:** WebKitGTK composes and reads back the full 1920 x 1080 picture for each change of the page. In a large game the desktop HUD takes about half of the pictures: 54 to 76 a second with it, 113 to 140 with the page paused (one run each).
- **Closed levers:** `UseSkiaForComposition=0` (about 5% more pictures), `UnifyDamagedRegions=0` (the page still repaints 100%), and a read in strips of 64 rows (31% more CPU on the HUD thread).
- **The default on Linux since #1046** where WPE WebKit 2.54 is installed and the device imports pictures (`TN_UI_WPE=0` turns it off): the page of WPE WebKit stays on the graphics card, as DMA-BUF pictures that Dawn imports. Card memory of the page process in a large game: 563 to 584 MB, against 572 to 589 MB for the old page.
- **Against web, one run (load 12 to 15), with that page:** the large game runs at 139 and 118 pictures a second against 80 and 80. The HUD changes 54 and 53 times a second against 59 and 56.
- **Late game state, cause found:** the headless window of WPE has no screen, so WebKit drew the page on a 16 ms timer of its own. A state waited 9.3 ms (median) for its picture, now 0.8 ms. The player supplies a screen, and its beat follows the game (`native/ui-overlay/src/wpe.rs`).
- **Two levers open again:** a page clock that starts when news arrives, and a present that waits for the page, were closed here with the reason that the page needs longer to draw. That reason was wrong. With the supplied screen both work.
- **Input:** the player gave keys and mouse to the game at the 60 Hz tick only. It now gives them before each picture, as a browser does.
- **Against web at 60 Hz, four paired runs of 25 samples (load 6 to 11), medians:** key 32 to 35 ms, before 48 to 61 ms, web 16 to 31 ms. Mouse 31 to 34 ms, before 33 to 35 ms, web 17 to 31 ms. In two of the four runs web was one refresh faster than in the other two.
- **Open:** the slowest 5% of the keys take 47 to 51 ms, on web 27 to 37 ms. A finished picture waits 7 to 24 ms in the display queue, because the frame loop drifts against the refresh. [PRD-1034](../PRDs/performance/PRD-1034-the-react-hud-costs-the-same-on-native-as-on-web.md) holds the numbers.
- **Closed as a default, measured with a test layer only (2026-12-26), 2 swapchain images:** Dawn creates the vsync swapchain with 3 images, so a finished picture waits one place longer in the queue. With 2 images, at 60 Hz, 25 samples a cell, load 6 to 9: mouse median 25 and 28 ms against 30 to 32, key 23 and 29 ms against 32 to 36, p95 39 to 45 ms against 45 to 50, still 60 presents a second. But a large game on a 144 Hz display loses frames, two pairs in both orders, load 6 to 9, frames a second with 3 against 2 images: 118 and 125 against 97 and 90 in one place, 72 and 72 against 65 and 64 in another. So 3 images stay and Dawn is not changed.
- **Closed as a default, measured with a test layer only (2026-12-26), a later frame start while there is spare time:** default HUD page, 60 Hz, load 3 to 6. A steady light game gains, two pairs: mouse median 42 and 45 ms to 32 and 33, key 51 and 52 ms to 36 and 37, no refresh lost. A light game with a rare jump of 20 ms loses 2 to 3 refreshes in 12 s against 0 today (Chrome loses 1). With 13 ms of script there is no gain. The guard that protects a heavy game also turns the lever off in many light runs.
- **Cause of the last delay at 60 Hz:** the display queue of about 24 ms is also the buffer that hides a slow frame. Input delay and hidden jumps are one trade, so only an opt-in is left.
- **The hidden test display was part of that delay (2026-12-26):** gamescope without a screen hands images back in pairs, so a 60 Hz game steps after 2 to 5 ms and then after 30 to 33 ms. On a real screen the same player steps every 16.3 to 16.8 ms. All delays above come from the hidden display, so native is up to one refresh better than they say. The two closed levers were not measured again. Measure delays in a gamescope window on a real screen.
- **Click and hover on a real screen (Intel HD 620, 60 Hz, six rounds in turns, 8 ms of script, a moving page), medians:** click 32 to 34 ms against 32 to 50 on web, hover 27 to 29 ms against 32 to 50. A page at rest needed 50 to 59 ms for a hover and now needs 30 to 35 ms.
- **What the HUD costs a large game (2026-12-26, RTX 2080, 240 Hz):** the default page adds 5 to 6 ms to the mean frame, the page of `TN_UI_WPE=1` adds -0.3 to 1.2 ms, and web -0.2 to 1.9 ms. About 1 ms is noise. A click is answered after 36 to 38 ms at 60 Hz with `TN_UI_WPE=1`, 64 to 65 ms with the default page and 17 to 31 ms on web.

### P1: CPU profiles of real kits

- **Done, existing records (Astra):** one current profile covers a kit path, the Strata forest walk of 2026-12-15 on browser WebGPU. The five largest engine JS functions together take 2.2% of busy time. The largest, `CellPlacements.addPlacements` (`packages/core/src/world-cell-placements.ts`), takes 0.83% on 25 samples. PRD-882 owns that path.
- **Lead used:** `PositionalAudio.sync` and its caller took 2.8% of 11 s of outdoor game play on native. This became A1.
- **Load profiles, 2026-12-24:** collectathon, rts and open-world on the Debian laptop, with a Wasm pair built from this exact source (stamp `4210f5d994f4`). Collectathon gave L1. In rts, 36 to 45% of the busy load time is the kit's own ground painting in JS. In open-world no JS function exceeds 3.6%.
- **Open:** the shooter load bench timed out after 180 s, because its page runs in a worker.
- **Play profiles, 2026-12-24**, same laptop, 60 fps. CPU work for each frame: shooter 6.21 ms, open-world 4.99, collectathon 4.36, rts 2.59.
- **Largest items in play:** the shooter matrix walk 18.8% and the merge guard 7.0% (now K1), the open-world physics Wasm 34% (now X099), the rts fog of war in kit JS 7.1% (now X098), `playtest()` 0.9 to 2.9% (X077).
- [x] Wasm pair built from the audit source on the laptop.
- [x] Load profiles: 4 of 4 done. Shooter: about 3.0 s of main thread work, with and without the static town. The largest single item is the lookup of X101.
- [x] Play profiles of 4 kits.
- [x] Ranked list by self time.

**Test route without a native build:** the C++ engine tests run in Node through the laptop Wasm build. 11 of 292 fail on the untouched base there too, because of the environment.

### O1: item writes

Source: `packages/runtime-native/src/engine/player/core-three.mjs`, `packages/runtime-native/src/engine/abi/bindings_geometry.cpp`, `packages/runtime-native/src/engine/abi/bindings_scene.cpp`. The web version shipped with PRD-860 (`packages/three-native/src/browser-attribute-sync.ts`).

- **Measured, one call:** `setMatrixAt` 968 to 1,048 ns, against 26 to 29 ns in JS. `setColorAt` 601 to 676 ns against 14 to 16. `setXYZ` 169 to 190 ns against 1 to 2.
- **Measured, count:** 681,391 of 3,322,781 crossings (20.5%) in one outdoor game run of 40 s.
- **Estimated:** 0.27 to 0.32 s in that run. Astra showed that about 10 s of it come after the ready mark, so this is not a pure load gain. StressLab: about 0.1 ms of a 7.76 ms frame.
- **Design answer (Astra, confirmed in source):** a write through the raw view tells the engine nothing. Partial uploads and the caches that watch `BufferStore::writes()` need a small C++ call, `markWritten(offset, length)`. There is no safe version in JS only.
- **Shipped in wave 2:** `89c66779e4`, see rank 20.

### O2: draw planning on the render thread

Five StressLab pairs on one binary (`PERFORMANCE-LEARNINGS.md:1610-1613`): main-thread CPU 14.9% less, frame time 30.2 to 30.1 ms. The game waits at the first conflicting write, `setMatrixAt`. There is no ThreadSanitizer proof. Astra: planning also reads live colors, so each input that a game can write needs a snapshot. Closed, see rank 24.

### O4: shallow water step

Node 24.22.1, 160 x 160 cells: 2.3 to 2.6 ms in JavaScript, 0.73 to 0.81 ms in Wasm. After 600 steps no bit differs. `examples/prd948-flood` is the only user in the repository. Astra: one call must handle the changing substep count inside, and skip the transfer when there is no step.

## Survey details

Line numbers refer to `c8a7d69bd6`. Paths that start with `core/` or `runtime-native/` are under `packages/`. `proofs/` and `work/` are in the local task folders, not in this repository.

### X019: A shadow-casting mesh that deforms rebuilds its automatic shadow LODs each time

- **Host:** web + native. **Evidence type:** isolated C++ probe of the real function, plus source.
- **Evidence:** proofs/x019-shadow-lod compiles the engine's own shadow_lod_auto.cpp (g++ -O3, one pinned core): 1.2 ms per rebuild at 8,192 triangles, 3.8 ms at 32,768, 12.6 ms at 131,072. Expect more in Wasm (not measured).
- **Benefit:** Removes 1 to 13 ms from each frame that deforms a dense caster. Zero for scenes without one.
- **Path:** autoShadowLodFor keys its cache on the position version. Any needsUpdate on the positions of a caster with 6,144 or more indices sorts and simplifies the complete mesh three times on the main thread, in the next prepare. Cloth, waves, craters and snow do this each frame or on each hit.
- **Source:** packages/runtime-native/src/engine/renderer/render_database.cpp:486-528,945-950,2219-2221; renderer/shadows/shadow_lod_auto.cpp:62-270
- **Proposal:** The content classes already solve this: a geometry whose bytes moved once is marked contentStreamed_ and is never hashed again (projection/plan.h:470-486). Use the same mark here: build once, and stop when the positions change. A streamed caster then draws its full mesh in the shadow pass. For a static mesh with a large count, build on the job pool.
- **Risk:** low
- **Uncertainty:** No recorded profile contains such a caster, so the number of affected games is unknown. The shadow pass draws more triangles for streamed casters.
- **Related work:** No entry. FS1 and the play entry (2026-11-10) are about the page-level sync walk, not this builder. The manager found (2026-12-24) that the outdoor game lane has edited shadow_lod_auto.cpp, so coordinate there first.
- **Test:** Red: autoShadowLodBuilds() grows by one per position version. Green: at most two builds. The unit file already reads that counter (render_database_test.cpp:14483-14492).

### X058: Native: each shader node scans all live shader nodes when it is made

- **Host:** native V8 player. **Evidence type:** isolated C++ probe of the pattern; node counts of real games unknown.
- **Evidence:** Tsl::wrap loops over every live wrapper to find an existing one, which a new node never matches (adapters/v8/tsl.cpp:209). Probe: 2,000 live nodes 8 ms in total, 10,000 nodes 375 ms, 30,000 nodes 3,805 ms; with a hash map 0.2, 3.6 and 8.6 ms (proofs/x058-tsl-wrap/result.txt). The node template also carries more than 100 methods and about 1,000 swizzle accessors as own properties of each node (:628-721), not timed.
- **Path:** runtime-native/src/adapters/v8/tsl.cpp:208-228,628-721; tsl.h:41
- **Proposal:** Keep a map from node to wrapper. Move methods and swizzles to a prototype.
- **Risk:** low
- **Uncertainty:** The number of live nodes at the start of a real game is not counted. Count it first: it decides between nothing and seconds.

### X016: Native: the first asset request reads and hashes the whole game package on the main thread

- **Host:** native. **Evidence type:** isolated C++ probe plus a native start profile.
- **Evidence:** outdoor game native start profile: one block of 1.70 s at second 1.3, inside the first loadAsset call. proofs/x016-package: the engine's SHA-256 runs at 333 MB/s on one core and OpenSSL with the CPU's SHA instructions at 2,099 MB/s, same digest.
- **Benefit:** Most of 1.7 s in that game's start, and one package size less private memory.
- **Path:** loadAsset reads the complete .tnpk into a vector (up to 2 GiB), then verifyPackage hashes every entry on the job pool while the main thread waits. The bytes stay in memory for the life of the game, and each asset copies its part again.
- **Source:** packages/runtime-native/src/engine/player/v8_main.cpp:728-750; packages/runtime-native/src/engine/assets/package.cpp:118-143; assets/sha256.cpp:28-60
- **Proposal:** 1. Use the SHA instructions (x86 SHA-NI, ARMv8 crypto) behind a CPU check, with the current code as the fallback. 2. Map the file instead of copying it. 3. Start both on a worker while the engine boots. 4. Owner decision: check each entry at its first use instead of all at start.
- **Risk:** low for the hash kernel, medium for on-demand checks
- **Uncertainty:** The package size of that run was not recorded, and the split between file read and hash is not measured. Step 4 changes when a damaged unused entry is reported, so it is not a pure speed change. Steps 1 to 3 keep the check as it is.
- **Related work:** No entry in PERFORMANCE-LEARNINGS or the PRDs. The code comment names a mapped file as the later step. Coordinate with the outdoor game v8-player-web-loading lane.
- **Test:** Digest equality on the published SHA-256 vectors for both kernels; a corrupt entry still fails with TN_PACKAGE_HASH; TN_FIRST_FRAME paired runs.

### X005: A change to the interpolated body set costs quadratic time

- **Host:** web + native. **Evidence type:** isolated C++ probe.
- **Evidence:** proofs/x005-watch (g++ -O3, one pinned core, medians of 101): 300 bodies 0.28 -> 0.017 ms, 600 bodies 1.15 -> 0.019 ms, 1000 bodies 3.19 -> 0.033 ms for each change. The cost falls on the frame that spawns or removes a body.
- **Benefit:** Removes a spawn hitch in games with hundreds of bodies (debris, ragdolls). Near zero below 100 bodies.
- **Path:** PhysicsInterpolation sends the whole tracked list after any add or remove. watch() finds each object with a linear search that locks a weak_ptr per entry.
- **Source:** packages/runtime-native/src/engine/scene/pose_history.cpp:38-64 (watch), :66-77 (reset, same search); packages/core/src/interpolation.ts:114-118
- **Proposal:** Build one pointer-to-entry map at the start of watch(). A later step sends only added and removed bodies.
- **Risk:** low
- **Uncertainty:** The number of tracked bodies and changes per second in a real game was not counted.
- **Related work:** PRD-877 moved the blend to C++ and kept this search. No entry about its cost.
- **Test:** Existing pose-history parity cases, plus a 1,000-body change that must stay under a fixed comparison count.

### X078: The pipeline record hashes each shader byte by byte with BigInt

- **Host:** phones, desktop engine threejs; owned engine unverified. **Evidence type:** isolated Node 24 probe of the function.
- **Fixed:** `8215472e79` keeps the old 64-bit FNV-1a value with exact double products and one encode. The proposal and the uncertainty below are from before the fix.
- **Evidence:** hashText multiplies a BigInt for each byte of the shader, and utf8Bytes encodes the text a second time (pipeline-census.ts:1395-1413). It runs for each shader module while the record is on, which is the default (renderer.ts:2030-2034). Probe: 0.45 ms for 10 KB, 0.81 ms for 40 KB, 2.05 ms for 100 KB on the desktop CPU; two 32-bit lanes take 0.02, 0.09 and 0.20 ms (proofs/x078-census-hash/result.txt).
- **Path:** core/src/profiling/pipeline-census.ts:1052-1064,1395-1413
- **Proposal:** Use two Math.imul lanes and take the byte count from the same encoded array.
- **Risk:** low
- **Uncertainty:** A phone CPU is several times slower, and the number of modules at start was not counted. The hash value changes; check that no saved report compares it.

### X061: Native: every frame waits for the render thread while a shader compile is pending

- **Host:** native V8 player. **Evidence type:** source, no timing.
- **Evidence:** pollCompilations calls idleRenderer() before it checks whether any item needs the renderer (v8_main.cpp:1551-1553), and safePoint calls it each frame (:2364). The barrier waits for the render thread (run.cpp:1185-1188). Only the first step of a compile uses the renderer; later polls only ask each pipeline whether it is ready.
- **Path:** runtime-native/src/engine/player/v8_main.cpp:1551-1590,2360-2364
- **Proposal:** Call idleRenderer only when an item has no pipelines yet.
- **Risk:** low
- **Uncertainty:** Applies during loading and to compiles in play. Time lost per frame is not measured.

### X084: Phones: a worker keeps the text of every message it ever received

- **Host:** Android, iOS, desktop engine threejs. **Evidence type:** source, no run.
- **Evidence:** Each message makes an object, a number and a string with the whole JSON payload through engine handles (worker_thread.cpp:244-254). Each wake adds one more handle (:583). Such handles are released only by clearFrameHandles, and the worker loop never calls it: the only callers are the main runtime loop (runtime.cpp:1782) and the V8 player. V8 holds a persistent per handle (v8_engine.cpp:738-743,1452), JSC protects each value (jsc_engine.mm:1128). Terrain merge and seam jobs send whole meshes to such a worker (terrain-jobs.ts:291).
- **Path:** runtime-native/src/workers/worker_thread.cpp:211-258,575-612
- **Proposal:** Call clearFrameHandles once per turn of the worker loop, after the result was read.
- **Risk:** medium
- **Uncertainty:** Not run. Functions and objects that the setup keeps must be protected first, or the call frees them. The growth per minute depends on the messages; count them in a streamed world.
- **Test:** Red-green: send 1,000 messages of 1 MB to a worker; the handle count and the memory stay flat.

### X009: Noise volume and HDR sky decode run on the main thread at load

- **Host:** web + native. **Evidence type:** isolated Node probe of the real source.
- **Evidence:** proofs/load-loops (Node 24.22.1, one pinned core): bakeNoiseVolume 64x64x64x4 90 ms, parseHDR 1024x512 17 to 21 ms, 2048x1024 74 to 79 ms.
- **Benefit:** 90 ms once per game that uses world noise, 75 ms per 2K sky. On a phone the cost is several times larger (not measured).
- **Source:** packages/core/src/world-noise.ts:96-172; packages/three-native/src/addons/hdr.ts:60-140; packages/runtime-native/src/engine/player/core-hdr.mjs:22
- **Proposal:** The noise volume is a constant: bake it at build time, or run one C++ kernel on the job pool. Decode RGBE in C++ (one call, bytes in, half floats out).
- **Risk:** low
- **Uncertainty:** The Wasm engine has a size limit. A build-time bake of 1 MB costs download bytes, so the kernel is the better web route.
- **Related work:** PRD-898 follow-up candidate 2 names both loops and gives no times. No PRD owns them.
- **Test:** Byte equality against the JS result; the JS stays as the plain-three path.

### X040: Snow kit: each press rebuilds the whole 401 x 401 snow collider

- **Host:** web + native. **Evidence type:** isolated Rapier 0.19.3 probe, web backend only.
- **Evidence:** proofs/x040-snow-collider/result.txt: 0.34 ms to copy the 160,801 heights plus 0.53 ms for the new height field, 0.87 ms for each tick that moves the snow by more than 0.5 mm (101 x 101: 0.06 ms). SnowField.recover also builds bounds objects per active cell and flushes one box around all of them, so two distant tracks rewrite the area between (core/src/snow-field.ts:671-686); the snow kit calls it every 0.5 s.
- **Benefit:** Up to 0.87 ms per tick while a body presses the snow.
- **Path:** physics/src/snow.ts:446-456 -> Heightfield.toColliderHeights (core/src/world-heightfield.ts:656) -> setColliderShape (simulation.ts:1697; native/physics/src/lib.rs:1810). Kit: templates/snow/src/terrain.ts:11, scenes/Snow.ts:186.
- **Proposal:** The changed window is already known. First write only that window into the installed height array (saves the copy). Then a kernel call that writes the window into the live Rapier height field.
- **Risk:** low / medium
- **Uncertainty:** The window write into a live Rapier shape needs a Rust change and a contact test. No profile of the snow kit in play.
- **Related work:** PRD-469 owns the snow kit. The render side already uploads only the changed window.
- **Test:** physics snow specs; a contact test at the window edge; snow kit scenario

### X087: Lava, magma and ash effects compute large grids in JavaScript each frame, also when off screen

- **Host:** all. **Evidence type:** shipped modules run in Node 24.22.1 with upstream three, one pinned core, busy host (load 18).
- **Evidence:** Median per frame and effect: magma pool 2.42 ms, pyroclastic flow 1.44 ms, lava flow 1.27 ms, wall fire 0.52 ms, campfire 0.23 ms, torch 0.19 ms; wick flame, exhaust and distant smoke 0.00 (proofs/x087-volumes/result.txt). The upload of the result (up to about 1.4 MB for a lava bed) is not in these numbers. process() takes a camera and a covered flag and ignores both (effect.ts:94-106), so an effect behind the player costs the same.
- **Path:** core/src/vfx/volumes/effect.ts:94-106; lava-beds.ts:226-262,506-560; pyroclastic.ts:190-215; ash-field.ts:93-193; fuel-field.ts:92-215
- **Proposal:** Step 1: skip the update when the effect is outside the view or covered, as GPUParticles3D does; the state depends only on the time, so it can jump. Step 2: move the lava and ash kernels to C++/Wasm.
- **Risk:** low
- **Uncertainty:** No kit uses these effects yet; examples/vfx-gallery does. A phone CPU is several times slower and was not measured. shadowAt and sample read the field, so an off-screen effect that a game queries must still update.

### X027: Phones: the frame replay reads the clock two times for every recorded command, always

- **Host:** native legacy host (Android, iOS). **Evidence type:** source, plus a desktop clock probe. No device timing.
- **Evidence:** replayFrameRecords calls steady_clock::now() before and after each record and adds the difference to a per-opcode table. The table is printed only when a whole replay takes 250 ms or more. A clock read costs 23 ns on this desktop. PRD-227 counted 5,713 crossings a frame in Bayview on a Pixel 8. At that count the clock costs about 0.26 ms a frame at desktop speed; the phone cost is unknown.
- **Benefit:** About 0.13 to 0.26 ms a frame at desktop clock cost.
- **Source:** packages/runtime-native/src/webgpu/bindings_frame_stream.cpp:158-184,294-295,323,1039-1041,1055-1056
- **Proposal:** Read the clock once per record and use it as the end of one record and the start of the next (half the cost), or time records only in the first frames, where the slow uploads happen.
- **Risk:** very low
- **Uncertainty:** No phone timing. Present cadence, not CPU work, limited Bayview when PRD-227 measured it.
- **Related work:** PRD-227 and PRD-214 do not mention it.
- **Test:** TN_SLOW_FRAME_OPS still names the slow opcode in a slow first frame; one device pair.

### X068: A run of transparent draws marks its instance data changed each frame

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** Groups of transparent draws rewrite their matrices and colors and then call needsUpdate with no comparison (render_database.cpp:2070,2102). Opaque groups compare first (:1925-1927,2408-2444). An unchanged run of glass or foliage cards is sent to the GPU again each frame.
- **Path:** runtime-native/src/engine/renderer/render_database.cpp:2050-2104
- **Proposal:** Compare while writing, and mark only on a difference, as the opaque path does.
- **Risk:** low
- **Uncertainty:** The upload per run is small: 64 bytes per member. The number of runs in kits is not measured.

### X081: Phones: each upload batch sleeps at least 50 microseconds, also when its buffer is ready

- **Host:** Android, iOS, desktop engine threejs (wgpu builds). **Evidence type:** source, no timing.
- **Evidence:** The wait for a mapped staging block polls the device and then always sleeps 50 us before it looks at the result (bindings.cpp:228-234). The comment there says that a recycled block is ready on the first round. Each frame has at least one flush, and texture uploads add more (X082). A real sleep is longer than 50 us, because the system timer adds slack.
- **Path:** runtime-native/src/webgpu/bindings.cpp:220-236
- **Proposal:** Check completed directly after the poll and leave the loop before the sleep.
- **Risk:** low
- **Uncertainty:** Not timed on a phone. The minimum is 0.05 ms per flush.
- **Related work:** Beside X028; the block pool itself was measured on Pixel 8 and must stay.

### X091: Batched meshes upload all previous matrices each frame when motion vectors are on

- **Host:** engine threejs, phones. **Evidence type:** source, no timing.
- **Evidence:** setBatchedMeshPreviousMatrix marks the texture changed for each live slot in each projected frame, also when the matrix is the same (batched-velocity.ts:74-90).
- **Path:** core/src/render/batched-velocity.ts:74-90; callers projection-apply.ts:1302, velocity.ts:310
- **Proposal:** Compare the 16 values and mark only on a change.
- **Risk:** low
- **Uncertainty:** Runs only with temporal effects on.

### X007: Native: every needsUpdate compares the whole attribute in JavaScript

- **Host:** native. **Evidence type:** isolated Node probe of the exact loop.
- **Evidence:** proofs/x007-native-attr (Node 24.22.1, one pinned core): the loop costs 0.38 ms for 10,000 matrices and 3.8 ms for 100,000, the same when one element changed. A whole memcpy costs 0.015 and 0.13 ms. The names-only native start profile shows the wrapped constructor under mergeByMaterial, but that profile does not size native time.
- **Benefit:** 25 times less time per upload in the probe, and one to two fewer copies of all JS-built geometry in memory.
- **Path:** core-three.mjs wraps each BufferAttribute built from a typed array. It keeps the handed array and a full `synced` copy beside the engine's own storage, so each attribute exists three times. needsUpdate then walks every element with a three-way comparison and ignores updateRanges.
- **Source:** packages/runtime-native/src/engine/player/core-three.mjs:195-245
- **Proposal:** Move the reconcile into one C++ call that honours updateRanges and uses memcmp blocks. Drop the `synced` copy: when the engine's revision for the store has not moved since the last sync, copy the handed array straight in. Only a store that both sides wrote needs the third copy.
- **Risk:** medium
- **Uncertainty:** No native frame trace counts these calls in a real game. Particles, ribbons and instance arrays that the game owns are the expected callers.
- **Related work:** Not on the board. O1 covers per-item setters, not this path. The web back end already sends ranges (browser-attribute-sync.ts).
- **Test:** Keep both-sides-wrote parity (game writes source, engine runs computeVertexNormals). Red: element visits per needsUpdate equal array length. Green: range length.

### X047: Native V8 player: every pass runs every uniform hook, with no camera and no frame gate

- **Host:** native V8 player. **Evidence type:** call counts from the shipped module; no native frame time.
- **Evidence:** core-webgpu.mjs calls syncUniforms() with no argument at 70, 188, 203, 211, 220, 234, 297 and 360, and core-tsl.mjs:18-24 passes no reads callback. tsl-uniforms.ts then cannot gate FRAME hooks by frame and cannot select hooks by graph. Probe of the shipped module, one frame with 10 syncs and 100 hooks: native shape 500 frame + 500 render callbacks, web shape 50 + 59 (proofs/x047-native-hooks/result.txt; the web filter answer is simulated as one hook per pass). On web the same change cut callbacks from 1,690 to 48 a frame and the sync from 0.698 to 0.132 ms (PRD-878, web only). The high and medium looks add more passes for auto exposure, local exposure and bloom, and each pass repeats the full hook walk.
- **Benefit:** Fewer callbacks and engine reads per pass on desktop. It also corrects behavior: callbacks receive no camera today, so the kits' heightFogNode uses camera height 0 (heightFog.ts:94-97), and FRAME hooks run once per pass.
- **Path:** runtime-native/src/engine/player/core-tsl.mjs:18-28; core-webgpu.mjs; three-native/src/tsl-uniforms.ts:371-378,520-552
- **Proposal:** Pass camera, scene, renderer and frame number at each call, as the web back end does. Then add the graph filter; tn_tsl_reads exists in the shared C++ (abi.cpp:1435) but no V8 binding for it was found.
- **Risk:** low-medium
- **Uncertainty:** Native time per frame is not measured. The fog fix changes pixels on native, so it needs a visual judge.
- **Test:** Red-green unit test on callback counts and camera; native before/after capture of a kit with height fog.

### X055: Reflection setup reads the full environment and groups per triangle in JavaScript

- **Host:** web + native. **Evidence type:** isolated Node 24.22.1 probe of the copied sky loop; groups part source only.
- **Evidence:** skyAmbientCube loops over each texel to produce six averages: 32 ms at 1024x512, 107 ms at 2048x1024 (proofs/x052-rig-reach/result.txt). packTraceScene reads geometry.groups once per triangle on multi-material meshes, and each read parses JSON (scene-trace.ts:217-221; object-surface.ts:84-98).
- **Path:** core/src/look/reflection-trace.ts:111-145; core/src/render/scene-trace.ts:215-221
- **Proposal:** Sample every fourth texel or cache by texture. Read groups once per mesh.
- **Risk:** low
- **Uncertainty:** Only for games with traced reflections. Half-float skies return early, so most kit skies skip the first part.

### X079: Dense skinned cloth searches all vertices for each vertex when it is made

- **Host:** all. **Evidence type:** isolated Node 24.22.1 run of the unchanged function.
- **Evidence:** buildTethers scans every vertex to pick the next one (softbody-skinned.ts:551-560). Probe: 1,024 vertices 10.7 ms, 3,025 vertices 13.1 ms, 10,000 vertices 118 ms; a heap takes 1.9, 4.0 and 11.2 ms with the same distances (proofs/x079-tethers/result.txt).
- **Path:** core/src/softbody-skinned.ts:535-574,943
- **Proposal:** Use a binary heap.
- **Risk:** low
- **Uncertainty:** The source has a note that accepts this for a few thousand vertices. It matters only for dense capes. A heap can pick a different anchor on equal distances; check the cloth result.

### X065: Any object added or removed resets caches that belong to one root or rig

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** Object3D::hierarchyVersion() is one counter for the whole process. A spawned bullet therefore makes these walk again: the screen-size cull list (projected_cull.cpp:159), every animated rig's node list (:240-250), the light list (render_database.cpp:1104-1120), and the skinned palette plan (:1748-1753). A game that spawns every frame gets no benefit from these caches. subtreeVersion() already exists on each object (object3d.h:311) and only the ray query uses it. trackRate (projected_cull.cpp:311) and the nested-rig test (:338-340) are also linear searches over all rigs. Third consumer, found 2026-12-24: on web, the hidden-object precompile walks the whole scene again after any add or remove (render_database.cpp:2938-2949, on after a held start, web_host.cpp:242,412). X094 is a fourth, in the projection report.
- **Path:** runtime-native/src/engine/scene/projected_cull.cpp; runtime-native/src/engine/renderer/render_database.cpp
- **Proposal:** Compare the subtree version of the root or rig in place of the global one.
- **Risk:** low
- **Uncertainty:** subtreeVersion covers added and removed children; check that it also covers every other reason for a reset. Spawn rates in kits are not measured.

### X088: Phones: one animated character draws an extra shadow map for each cascade in every frame

- **Host:** Android, iOS, engine threejs. **Evidence type:** source, no timing.
- **Evidence:** When any moving caster is tracked, the shadow node renders the mover map of every level per frame (virtual-shadow.ts:2799-2812). A skinned mesh always counts as a mover (virtual-shadow-casters.ts:110). A character near the player is thus drawn in each level, also in levels whose window does not hold it alone. The shared daylight helper uses this node (daylight.ts:129), and the starter kit uses it only when shadowExtents is set (starter lighting.ts:80-92).
- **Path:** core/src/render/virtual-shadow.ts:2799-2812
- **Proposal:** Render a level's mover map only when a mover touches its window, plus one clearing render after the last one leaves.
- **Risk:** medium
- **Uncertainty:** Cascades are nested around the camera, so a character close to the player touches all of them; the gain is for far movers, or needs a rule that uses only the finest level that holds the mover. No phone run.

### X002: Web draw recording: one batched command stream instead of one glue call per WebGPU command

- **Host:** web. **Evidence type:** measured share plus isolated Node probe.
- **Evidence:** turn.cpuprofile: encodeFrame's bundle path 711 ms inclusive = 11.5% of busy time. Glue inside it: getJsObject 170.2 ms, bigintToI53Checked 79.3 ms, wasm-to-js about 50 ms, growMemViews part of 29.6 ms, about 300 ms = 4.8%. Probe proofs/x002-glue (Node 24.22.1, one pinned core, load 15, mock encoder, 500 draws x 8 commands): 60 ns a command through the emdawnwebgpu shape, 10 ns through a u32 stream; 0.24 -> 0.04 ms.
- **Benefit:** About 3 to 4% of web main-thread time while blocks re-record (camera turn). Near zero while bundles are kept.
- **Path:** TN_ENCODE calls wgpuRenderBundleEncoder* once per command. Each wrapper looks up the pass and the resource in jsObjects, an array keyed by heap pointer (V8 dictionary elements), and passes 64-bit offsets as BigInt.
- **Source:** packages/runtime-native/src/engine/renderer/renderer.cpp:1210-1290 (encode, TN_ENCODE); packages/runtime-native/cmake/NativeEngineCore.cmake:261 (emdawnwebgpu port)
- **Proposal:** On Emscripten only, encode writes u32 records to a scratch buffer and one EM_JS import replays them per bundle. Resources use a dense handle table filled when a buffer, group or pipeline is created. Native keeps the direct Dawn calls.
- **Risk:** medium
- **Uncertainty:** Mock encoder in Node, not Chrome. The browser's own setBindGroup and setVertexBuffer time (337 ms) stays.
- **Related work:** Not in learnings. FM5 (web shadow bundles, REJECT) and PRD-754 are about when to record, not the cost of a command. Renderer files are owned by the outdoor game lanes: coordinate.
- **Test:** Red: a counter of glue calls per bundle. Green: one. Parity: web conformance pixels; resource release while a bundle holds it. Performance: paired camera-turn trace.

### X012: Draw recording finds each vertex buffer by name and by hash, once per attribute per draw

- **Host:** web + native. **Evidence type:** measured share, one web profile.
- **Evidence:** turn.cpuprofile: GeometryCache::resolved and its hash walk 53 ms plus vertexSourceOf string compares 30.5 ms = 83 ms, 1.3% of busy time, all inside encodeFrame.
- **Benefit:** Up to 1.3% of web main-thread time when passes re-record. A pass that replays its bundle pays nothing.
- **Path:** renderPrepared already syncs every store of a stable pass in bundleKeyOf and gets its handle. encodeFrame then looks the same stores up again by address in a node-based hash map, after comparing each attribute name with up to eight literals.
- **Source:** packages/runtime-native/src/engine/renderer/renderer.cpp:1224-1262; renderer_internal.h:358-372; geometry_cache.cpp:123-127; renderer_frame.cpp:5600-5630
- **Proposal:** Give shader::VertexAttribute a small source enum, set once when the program is built. Let resolved() use the same quick slot table that sync() uses, or carry the resolved buffer and size in the planned draw.
- **Risk:** low
- **Uncertainty:** The encode can run on the render thread on native, so a quick slot written by the game thread is not safe to share there. Carry the handle in the plan instead.
- **Related work:** No entry in PERFORMANCE-LEARNINGS or the board. X003 is about redundant commands, this is about lookups.
- **Test:** Pixel and command-stream equality; count of hash lookups per draw is zero.

### X015: The world GPU cull re-checks every settled batch and re-reads all uniforms each frame

- **Host:** web + native. **Evidence type:** measured share, one web profile.
- **Evidence:** turn.cpuprofile: cullMainPass 139 ms = 2.2% of busy time. dispatch 68 ms, of which the uniform sync inside compute() is 33 ms and uniform writes 9 ms; dressGpu 31 ms on its fast path, of which bridged geometry and mesh reads are 19.5 ms; boxesInFrustum 14 ms; launch-flag parsing 7 ms.
- **Benefit:** Up to about 1.3% of web main-thread time (dress reads, flags, extra sync).
- **Path:** dressGpu runs for each key each frame and reads geometry.indirect, indirectOffset and mesh.instanceMatrix from the engine to learn that nothing changed. The flag check parses the page URL again (readLaunchSeams, 15 ms in total over all callers).
- **Source:** packages/core/src/world-cell-render-main-cull.ts:201-285; world-cell-render-gpu-dress.ts (dressGpu); world-gpu-scene.ts:789,875-915; debug.ts:47; world-gpu-flags.ts (askedOn)
- **Proposal:** 1. Read each launch flag once. 2. Compare one scene generation number against the number stored at the last dress, and skip the key. 3. Let a compute submit sync only the uniforms of the kernels it runs.
- **Risk:** low
- **Uncertainty:** The generation must also move when a game rebinds a mesh or a bundle re-homes it: the fast path has six conditions today.
- **Related work:** PRD-882 covers cull map copies, not these reads. No board entry.
- **Test:** Bridge reads per settled key per frame equal zero; the regrow case (args and drawn at different generations) stays red-green.

### X017: Native: model decode blocks the main thread

- **Host:** native. **Evidence type:** measured share, one native start profile.
- **Evidence:** outdoor game native start profile: __tnLoadGltf 1,298 ms and later loadAsset calls about 1,300 ms, with single blocks of 551, 221 and 196 ms.
- **Benefit:** The loading screen stays alive and several models decode at once. A model loaded during play stops costing a hitch.
- **Path:** assets.model() returns a promise, but gltf::load runs inside the synchronous binding. Image and meshopt decodes use the job pool while the main thread waits; accessor copies, skin weight loops and node building are serial.
- **Source:** packages/runtime-native/src/engine/player/v8_main.cpp:664-712,760-790; assets/gltf/loader.cpp:742-765,1235-1270
- **Proposal:** Run gltf::load on a worker thread (it makes no V8 call) and only wrap the finished objects on the main thread. The JS side already awaits a promise.
- **Risk:** medium
- **Uncertainty:** Object ids, the hierarchy counter and texture registration must be safe off the main thread. Total CPU does not fall.
- **Related work:** PRD-997 rejected shared decodes, not background decodes. Legacy PRD-360 covers pipeline compiles.
- **Test:** Same scene graph and ids order for concurrent loads; longest main-thread block during a load; ThreadSanitizer.

### X048: A bullet decal transforms the receiver's whole mesh in JavaScript

- **Host:** web + native, worse on native. **Evidence type:** source, no timing.
- **Evidence:** DecalGeometry transforms and clones every indexed vertex of the receiver and then clips six times, with no box test first (addons/decal.ts:154-196). The shooter kit does this for each bullet mark (Play.ts:651, render/decals.ts:442).
- **Path:** three-native/src/addons/decal.ts:130-215
- **Proposal:** Reject triangles outside the decal box with plain numbers before any object is made.
- **Risk:** low
- **Uncertainty:** Triangle counts of the shooter receivers and the time per shot are unknown.

### X003: Draw recording sets state that is already set

- **Host:** web + native. **Evidence type:** source, share measured.
- **Evidence:** renderer.cpp:1217-1221 clears boundVertex and boundIndex on each pipeline change, but WebGPU keeps vertex and index buffers across setPipeline. renderer.cpp:1252-1257 sets group 2 (the shared view group) for every draw, with the same group and offset for a whole view. In turn.cpuprofile SetBindGroup is 178 ms and SetVertexBuffer 220 ms inclusive (2.9% and 3.5% of busy).
- **Benefit:** Up to a third of SetBindGroup calls (about 1% of web main-thread time) plus the buffers shared by neighbours with different pipelines.
- **Source:** packages/runtime-native/src/engine/renderer/renderer.cpp:1214-1257
- **Proposal:** Track the last group 2 and offset, and skip an equal one. Keep the vertex and index tracking across pipelines. Reset all of it only where a new pass or bundle starts.
- **Risk:** low
- **Uncertainty:** The number of equal rebinds was not counted. encode() must still reset state at each pass and bundle start: check every place that sets bound = nullptr.
- **Related work:** No entry. Same file as the outdoor game renderer lane: hand over, do not edit in parallel.
- **Test:** Red: count SetBindGroup(2) for 3 draws of one view (3 now, 1 after). Dawn validation on, conformance pixels equal.

### X029: Phones: a scaled or sRGB canvas creates and drops a full-size texture every frame

- **Host:** native legacy host. **Evidence type:** source. No timing.
- **Evidence:** When the canvas size differs from the drawable size, or the surface is sRGB, getCurrentSwapchainTexture creates a new canvas-size texture for each frame. The blit then makes a new bind group, encoder and submit. At 2.59 megapixels and 4 bytes a pixel that is about 10 MB created and released each frame.
- **Benefit:** One texture creation, one bind group and about 10 MB of churn per frame.
- **Source:** packages/runtime-native/src/webgpu/bindings_presentation.cpp:166-170,253-265,545-558
- **Proposal:** Keep one texture and bind group until the size or the format changes.
- **Risk:** low
- **Uncertainty:** No timing. The driver can recycle the memory cheaply. The texture wrapper gets a new id per frame, and the reuse must keep the view bookkeeping correct.
- **Related work:** PRD-329, PRD-385 and PRD-259 cover the bridge; none mentions the per-frame creation.
- **Test:** srgb-presentation.test.mjs; a resize; a resume; the resource counters.

### X032: GPU shadow page manager: the pack kernel compares every page slot with every other slot

- **Host:** web + native (owned engine). **Evidence type:** source, slot counts computed with the real sizing function; no GPU timing.
- **Evidence:** proofs/x033-vsm-pack/result.txt: the default extents give 768 to 3,072 slots at 720p to 1440p, so up to 9.4 million slot reads per dispatch and light. The added levels of maxLevelRatio are not in this count; the hard cap is 4,096 slots.
- **Benefit:** Removes the quadratic pass on most dispatches and one full dispatch after each grant.
- **Path:** shadows/virtual/gpu_pages.cpp:327-348 (every slot loops over the capacity, also for empty slots). Dispatch: renderer.cpp:1360-1366. Guard: renderer_frame.cpp:4218-4237. A frame that grants a level lists that level first with flags (atlas.cpp:350), the next frame lists all pages in level order with flags 0 (atlas.cpp:371-386), so the ordered hash differs and the manager runs one more time with no residency change.
- **Proposal:** Skip the LRU ranking when the misses fit in the empty slots: counts[2] and counts[3] already hold both numbers. End the empty-slot loop at q < p. Compare an order-independent hash of (id, tableEntry) when no request carries a flag.
- **Risk:** medium
- **Uncertainty:** No GPU timestamp of this pass exists. A desktop GPU can hide it; an integrated GPU is the likely case to matter. Skipping the extra dispatch delays the lastUsedFrame refresh, as idle frames do today.
- **Related work:** PRD-775 shipped the manager. No PRD or board row covers its cost.
- **Test:** PRD-775 oracle test: the GPU manager maps the same pages as the CPU PageAtlas

### X038: Native: a decoded image is cleared and copied on the main thread

- **Host:** native. **Evidence type:** source, no timing.
- **Evidence:** The completion builds a new ArrayBuffer on the main thread (bindings.cpp:1168). newArrayBuffer (v8_engine.cpp:803-814) allocates a cleared store and then copies over it.
- **Benefit:** Two passes over the pixels less for each image: 16 MB each for a 2048 x 2048 image.
- **Path:** js/v8_engine.cpp:803-814
- **Proposal:** Give the decoded pixels to V8 as an external backing store with a deleter, so there is no copy and no clear.
- **Risk:** low
- **Uncertainty:** Compressed KTX2 textures do not use this path.
- **Related work:** Close to X022 (web readback) and X017 (native model decode)
- **Test:** image decode tests, sanitizer run for the deleter

### X041: Legacy host: each input event builds two objects and four functions, and mouse moves are not merged

- **Host:** native legacy host (Android, iOS, desktop threejs). **Evidence type:** source, no timing.
- **Evidence:** runtime.cpp:4375-4470 builds a mouse object and a pointer object per motion, each with new preventDefault and stopPropagation functions, even with no listener. Browsers merge moves per frame.
- **Benefit:** Unknown. A 1,000 Hz mouse gives about 16 moves per frame at 60 FPS (computed).
- **Path:** runtime.cpp:4344-4470; platform/window.cpp:525; core/src/input.ts:586,598
- **Proposal:** Create the two empty functions once. Return early when no target listens for the type. Merge moves per poll and add up movementX and movementY.
- **Risk:** low
- **Uncertainty:** Not timed. Phones send far fewer events than a fast mouse.

### X051: Web: each return visit reads the whole cached release from disk and throws it away

- **Host:** web. **Evidence type:** source, no timing.
- **Evidence:** After the reveal, runFill asks for every manifest file at idle priority (asset-cache.ts:728-745, started at game-frame-loop.ts:973). For a file already on disk, readWhole loads the full body with arrayBuffer() and the fill discards it (:331-346). An entry whose stamp is over one hour old is also written back whole. pruneAndMeasure has just listed the same keys (:310-326).
- **Path:** core/src/asset-cache.ts:310-346,718-750
- **Proposal:** Keep the key set from pruneAndMeasure and skip files that are present. Refresh the stamp without rewriting the body.
- **Risk:** low
- **Uncertainty:** Size and time per game are not measured. Reads are asynchronous and spread over 12 lanes, so the visible effect is extra disk, memory and collection work in the first seconds of play.

### X073: Terrain computes the detail level of every loaded tile in every frame

- **Host:** web + native + phones. **Evidence type:** source, no timing.
- **Evidence:** TerrainTiles.process selects a level for all resident tiles per frame, each with updateWorldMatrix, a world sphere and two matrix reads (world-tiles.ts:933-943,1486-1505). On a frame with a residency pass, follow does the same work first (world-cell-residency.ts:191-192).
- **Path:** core/src/world-tiles.ts:933-943,1486-1505
- **Proposal:** Keep the world sphere and scale per tile, and skip the pass when camera, projection and viewport are unchanged.
- **Risk:** low
- **Uncertainty:** Same narrow reach as X072.

### X082: Phones: each texture upload ends the current buffer batch

- **Host:** Android, iOS, desktop engine threejs (wgpu builds). **Evidence type:** source, no timing.
- **Evidence:** writeTexture and copyExternalImageToTexture call flushUploadStaging first (bindings_frame_stream.cpp:906,952). A flush maps a block, makes an encoder, submits it and retires a 1 MiB block. A load frame that mixes textures with buffer writes pays that for each switch, and the pool of ready blocks is not trimmed (bindings.cpp:150-160). External images are also copied row by row when no crop or flip is needed (:940-947), and that buffer keeps its largest size.
- **Path:** runtime-native/src/webgpu/bindings_frame_stream.cpp:900-960; bindings.cpp:138-250
- **Proposal:** Do not flush for texture writes: they read no staged buffer, and no copy in the batch writes a texture. Limit the ready pool.
- **Risk:** medium
- **Uncertainty:** Order against earlier buffer writes must be proved: a later submit still flushes first. The mix of uploads in a real load is not counted.

### X083: Phones: the command recording buffer never gets smaller after loading

- **Host:** Android, iOS, desktop engine threejs. **Evidence type:** source, no timing.
- **Evidence:** The recorder's buffer starts at 1 MiB and doubles; all texture and buffer data go through it (frame-op-stream.js:76-136). After a load with large textures it keeps that size, and one or two such buffers stay for the session. A partial drain or a plan hand-over makes a new buffer of the full size (:1337,:1360), even for a small tail. Each upload also builds a new view of the buffer (:151).
- **Path:** runtime-native/src/runtime-scripts/frame-op-stream.js:76-156,1325-1375
- **Proposal:** After a large frame, start the next one with a small buffer. Size the tail buffer to the tail. Use arenaBytes.set in raw().
- **Risk:** low
- **Uncertainty:** The peak size in a real phone load is not measured.

### X092: Each spell builds 64 hidden meshes, and 16 of them are never shown

- **Host:** all. **Evidence type:** source, no timing.
- **Evidence:** A spell makes four drawables for each of 16 cast slots, each with its own geometry and material (spell.ts:202; mechanisms.ts:279-293). ShieldBubble has no caller that shows it. All stay in the scene for each traversal and matrix pass.
- **Path:** core/src/spells/spell.ts:190-206; core/src/spells/mechanisms.ts:231-300
- **Proposal:** Do not build the shield bubble. Share one geometry per kind, and build only what the recipe uses.
- **Risk:** low
- **Uncertainty:** Not timed. Six spells give 384 meshes.

### X030: Native: one TN_SURFACE_FRAME log line is written and flushed for every presented frame

- **Host:** native legacy host. **Evidence type:** source. No timing.
- **Evidence:** presentPendingSurface writes the line with std::endl to stdout, and again to logcat on Android, for each present.
- **Benefit:** One or two write calls per frame.
- **Source:** packages/runtime-native/src/webgpu/bindings_presentation.cpp:724-735
- **Proposal:** Print it only when a harness asks for it.
- **Risk:** low
- **Uncertainty:** No timing; probably tens of microseconds.
- **Related work:** None found.
- **Test:** srgb-presentation, production-profile and conformance-runner tests.

### X037: Native: a game that draws on a 2D main canvas copies the whole frame for a screenshot each frame

- **Host:** native legacy host. **Evidence type:** source, no run.
- **Evidence:** compositeCanvas2DToWebGPU (bindings_canvas2d_composite.cpp:303-353) copies the surface to the screenshot buffer with no request check. The normal path checks screenshotRequested (bindings_screenshot.cpp:108-111). This path also presents without presentCount, so the frame cap does not see it.
- **Benefit:** One full-frame copy less per frame for such a game.
- **Path:** webgpu/bindings_canvas2d_composite.cpp:303-353
- **Proposal:** Copy only when screenshotRequested is set, and use the shared present accounting.
- **Risk:** low
- **Uncertainty:** No shipped kit draws its world on a 2D main canvas. The kit uses of getContext('2d') are separate small canvases.
- **Related work:** None
- **Test:** screenshot capture of a 2D canvas

### X069: BatchedMesh tells the renderer that it moved in every frame

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** drawBatches writes render order and layers to each inner batch per frame, and both setters raise the revision with no equality test (nodes.cpp:308-318; object3d.cpp:396-404). For a shadow caster that reads as a moved object, so virtual shadow pages can be drawn again. Any change to one instance also rebuilds all inner batches (nodes.cpp:289-307).
- **Path:** runtime-native/src/engine/scene/nodes.cpp:286-320; runtime-native/src/engine/scene/object3d.cpp:396-404
- **Proposal:** Return early in the two setters when the value is equal, as setCastShadow does. Then update only the touched batch.
- **Risk:** low
- **Uncertainty:** No kit creates a BatchedMesh; projection-apply.ts:1202 and one example do. A test must show that nothing depends on the extra revision.

### X072: A terrain detail blend checks every seam of the map in each blend frame

- **Host:** web + native + phones. **Evidence type:** source, no timing.
- **Evidence:** #advanceLodTransitions raises the ring epoch in each blend frame, also when validation is off (world-tiles.ts:1668-1671). The comment there says that GPU blends keep shared edges correct. The seam pass then builds string keys and checks all neighbor pairs, about 544 for 289 tiles.
- **Path:** core/src/world-tiles.ts:1655-1676,952,1763-1800
- **Proposal:** Raise the epoch in that branch only when #validate is on. Blend start and end already raise it.
- **Risk:** medium
- **Uncertainty:** Only multi-level terrain uses it; the starters stream one level. A seam test must cover a blend that overlaps a neighbor's change.

### X014: Native: each new object handle is entered in four separate maps

- **Host:** native + web at load. **Evidence type:** isolated C++ probe plus a native perf profile from before #1017.
- **Evidence:** proofs/x014-handle-ledger (g++ -O3, one pinned core): a mint and a release cost 145 to 205 ns with the four maps and 45 to 47 ns with one record per address (1,000 to 50,000 live objects). StressLab perf before #1017: hold 1.42%, ownCopy 0.88%, dropHandle 0.62%, identity map 0.36%.
- **Benefit:** About 100 to 160 ns per handle. It counts for objects that scripts create each frame and for scene load.
- **Path:** hold() writes objects, ownCopies_ (a std::map ordered by control block), owners_, values and primary_, and identities_ on the alias path. Release searches the same maps again.
- **Source:** packages/runtime-native/src/engine/abi/abi.cpp:125-163,270-280,455-477,807-826
- **Proposal:** Keep one record per object address: owner, the context's own copy count, primary handle and class aliases.
- **Risk:** medium
- **Uncertainty:** #1017 already merged two of the searches, so the remaining share in StressLab is not measured. The web profile shows no handle churn in steady play.
- **Related work:** Continues the #1017 work (KEEP, 2026-12-24). Custom V8 stays closed; this is in the engine's own ledger.
- **Test:** handle_lifetime_test and abi_test alias cases (a first member shares its owner's address).

### X033: Each shader variant of a material builds its whole shader again

- **Host:** web + native (owned engine). **Evidence type:** isolated C++ probe of the real shader builder.
- **Evidence:** proofs/x032-shader-build/result.txt. Build both stages plus write the fragment: 0.13 ms for a plain material (6.6 KB WGSL), 0.32 ms with one shadow level (14 KB), 0.93 ms with four (38 KB), 3.7 ms for the largest case (199 KB, two directional lights with four shadow levels each and the source-angle filter, plus two plain lights). About 37,000 allocations for that case.
- **Benefit:** Up to 0.1 to 3.7 ms of main-thread time for each late program.
- **Path:** renderer_program.cpp auxFragment :204, basePassAuxFragment :311, prepassFragment :394 call the material builder again. equalStages :513 reuses only the main stages. velocity key renderer_frame.cpp:4338 includes colour nodes. Program::pure (ir.cpp:80-95) allocates a string key on each call. buildMaskedDepth (standard.cpp:2369) builds a basic fragment and drops it.
- **Proposal:** Copy the first build's fragment program for the post variants, and keep the variants on the equal-program entry. Use a fixed-size key in Program::pure. The other parts are not worth a change alone.
- **Risk:** medium
- **Uncertainty:** The GPU compile of the same program is not in these numbers and is normally larger. buildMaskedDepth wastes 0.007 ms.
- **Related work:** PRD-774, PRD-752 and PRD-1027 own load and warm-up
- **Test:** shader golden texts must not change

### X049: Placing a mountain scans every vertex with one Vector3 each

- **Host:** web + native, native not timed. **Evidence type:** isolated Node 24.22.1 probe of the shipped function.
- **Evidence:** baseRingGap: 2.2 ms at 10,201 vertices, 6.6 ms at 40,401 (proofs/x049-rock-pose/result.txt). Only placements of the mountain asset use it, once each at load. footprintGap (0.08 ms) and the repeated computeBoundingBox (0.26 ms) are too small to matter at 40,401 vertices.
- **Path:** core/src/world-static-pose.ts:112-163; terrain/src/runtime/prop-pose.ts:216-245
- **Proposal:** Keep the vertices as plain numbers, or cache the rim per geometry.
- **Risk:** low
- **Uncertainty:** The probe uses upstream JavaScript math. On native each Vector3 is an engine object, so the cost there is higher and unmeasured. Mountain count per world is not checked.

### X022: Web: each image or canvas texture is read back to the CPU before upload

- **Host:** web. **Evidence type:** source only, no timing.
- **Evidence:** assets.texture() decodes to an ImageBitmap. The facade draws that into a CPU canvas, calls getImageData, copies the pixels into Wasm and then writes the texture. A 2048x2048 image moves 16.8 MB at each step. A CanvasTexture pays it at every needsUpdate.
- **Benefit:** Three large copies fewer per PNG, JPEG or WebP texture, and no Wasm heap for the pixels.
- **Path:** pixelsOf() in the texture facade. three itself uses queue.copyExternalImageToTexture, which skips the CPU copies. The renderer never calls it: only a comment names it.
- **Source:** packages/three-native/src/texture-sources.ts:44-80,113-165; packages/core/src/assets.ts:785-802
- **Proposal:** Give the web host an entry that creates the texture and lets JS call copyExternalImageToTexture on it, then build the mips on the GPU as today. Keep the CPU path for DataTexture and for code that reads image.data.
- **Risk:** medium
- **Uncertainty:** No shipped profile shows getImageData: the three new kit load profiles cover only the first 1.1 to 1.5 s. Kits mostly ship KTX2, which does not take this path. Color space, flipY and premultiplied alpha must match exactly.
- **Related work:** No entry in learnings or PRDs. PRD-762 added texture-to-texture copies only.
- **Test:** Byte-equal readback of the first mip against the CPU path for flipY on and off, sRGB and linear, and alpha.

### X043: Phones: asset reads block the game thread

- **Host:** Android, iOS (desktop legacy host for bundled files). **Evidence type:** source, no timing.
- **Evidence:** Android: __readFileAsync and __readFileRangeAsync call readAndroidAsset and readAndroidAssetRange in place; only the callback is queued (runtime.cpp:2652-2660,2696-2702). iOS: the stub reader reads at once (fs/async_file.cpp:241-249). Bundled desktop files: readEmbeddedFile opens and reads the file in place (vfs/embedded_bundle.cpp:28-42). The 4 ms callback budget does not cover the read.
- **Benefit:** Fewer hitches while a phone game streams assets.
- **Path:** runtime.cpp:2652-2660,2696-2702; callers fetch-polyfill.js:939,985,1006
- **Proposal:** Read on a worker thread and queue the result, as the desktop reader does.
- **Risk:** medium
- **Uncertainty:** No phone run. The Android asset API must be used from the worker in a safe way.
- **Related work:** X016 and X017 are the same class on the owned desktop engine.

### X066: One streamed texture step drops every bind group and render bundle

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** texturesChanged() clears all material groups, all shadow groups and all bundles (renderer_material.cpp:1050-1066). It runs for each new texture, each mip level that arrives (:805,:830) and each finished progressive upload (:891). After the reveal, uploads are spread over frames, so a streamed world can rebuild everything many times while the player walks. The reason given in the code is that a released view address can come back.
- **Path:** runtime-native/src/engine/renderer/renderer_material.cpp:773,805,830,891,1050-1066
- **Proposal:** Key groups on a texture's own revision number, not its address, and drop only the groups that bind it.
- **Risk:** medium
- **Uncertainty:** Not timed. First count texturesChanged calls per second in a Strata walk; the generation counter already exists. If it is near zero, close this entry.

### X086: iOS: the table from JavaScript objects to native data never shrinks

- **Host:** iOS (JSC), QuickJS rollback. **Evidence type:** source, no run.
- **Evidence:** setPrivateData adds an entry per wrapper by object address, and JSC has no removal (jsc_engine.mm:868-877); QuickJS clears only at the end (:225). createNativeWrapper uses it for each buffer, texture, bind group and encoder that the host makes (wrapper_factories.cpp:126-136). Correctness risk: after a wrapper is collected, a new object at the same address finds the old native pointer.
- **Path:** runtime-native/src/js/jsc_engine.mm:868-877,1176; runtime-native/src/webgpu/wrapper_factories.cpp:126-136
- **Proposal:** Make wrappers from a JSClass with JSObjectSetPrivate and a finalizer. The comment in the source already names this.
- **Risk:** medium
- **Uncertainty:** How many wrappers are made per frame with the frame recorder on is not counted. The wrong-pointer case is a reading of the source and was not reproduced.

### X090: Phones: each added or removed object makes the shadow node read the whole scene again

- **Host:** Android, iOS, engine threejs. **Evidence type:** source, no timing.
- **Evidence:** A child event marks the table stale; the next frame removes two listeners from every object, traverses the scene, adds them again and rebuilds the motion records (virtual-shadow.ts:445-455,937-985). A game that spawns bullets pays it in each such frame. With the camera pointing down and no terrain height source, the focus also transforms the box of every receiver per frame (:2344-2354).
- **Path:** core/src/render/virtual-shadow.ts:445-455,937-1000,2335-2370
- **Proposal:** Add or remove only the changed subtree in the tables.
- **Risk:** medium
- **Uncertainty:** Same kind as X065, but in the TypeScript node. The world cell path marks some twins to avoid this; check the event rate in a kit first.

### X021: No kit and no example calls the grounding batch that #1017 shipped

- **Host:** web + native. **Evidence type:** source, plus the shipped measurement.
- **Evidence:** GroundSnap.applyAll cut StressLab main-thread CPU by 7.0% (PERFORMANCE-LEARNINGS 2026-12-24). A search of templates/ and examples/ finds no caller. All kits call applyGrounding per character inside the update loop, which also flushes the animation batch one rig at a time.
- **Benefit:** Up to the measured 7% in a crowd of 120. Nothing under 16 characters: the engine runs those serially.
- **Path:** GroundSnap.apply returns its clearance at once, so the engine must finish that rig's animation and measure its pose immediately.
- **Source:** packages/core/src/grounding.ts:60-120; packages/create-threenative/templates/*/src/conventions.ts (applyGrounding)
- **Proposal:** First option: the kits with many characters collect their requests and call applyAll once. Second option, automatic: apply() queues the request and the engine runs the batch before the next read of the group or the clearance.
- **Risk:** medium
- **Uncertainty:** Most kits have fewer than 16 characters. The automatic form must keep reads inside the same tick correct.
- **Related work:** #1017 shipped the call and wrote 'the game must call it'. PRD-881 owns crowd stages.
- **Test:** Same positions as the per-character path; one engine call per tick for the crowd.

### X060: Automatic batching walks the whole scene once per material flag group, and one returned mesh refreshes all

- **Host:** web + native + phones. **Evidence type:** source, no timing.
- **Evidence:** #mergeKind calls mergeByMaterial on the whole scene for each flag kind, with a forced matrix update and a full traverse (auto-batch.ts:793-815; merge-parts.ts:728-770). When one batched mesh changes, #verify filters all records, scans all ancestors and sends every source to C++ again (:875-894,986-995). Meshes without a partner stay pending and are read again after each add under the top two scene levels (:683-728).
- **Path:** core/src/auto-batch.ts
- **Proposal:** Walk once for all kinds. Keep returned entries as holes and rebuild the list only when many are out.
- **Risk:** low-medium
- **Uncertainty:** Hitches appear on adds and give-backs, not in a steady frame. The manager is changing the scene walk for merged sources now; check that work first.

### X071: Cell stand-ins (HLOD) read all their source meshes again in every frame

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** For each loaded cell with a stand-in model, stepCellProxies restores the source, traverses all chunks, builds sets and reads geometry, material and instance facts, then selects (world-cell-chunks.ts:768-845,624-726). Only the distance changes from frame to frame.
- **Path:** core/src/world-cell-chunks.ts:624-845
- **Proposal:** Keep the source facts per cell and refresh them when the cell loads or changes.
- **Risk:** low
- **Uncertainty:** Reach is narrow: it needs a cooked world with authored chunks and stand-ins. The terrain starters pass none.

### X074: Loading a world cell composes all its placements in one step outside the time budget

- **Host:** web + native + phones. **Evidence type:** source, no timing.
- **Evidence:** cullResident composes a matrix and a bound for each placement of the cell, only to grow one box (world-cell-render-main-cull.ts:355-380). It runs in the admission step (world-cell-residency.ts:450). The sliced step composes the same placements again later.
- **Path:** core/src/world-cell-render-main-cull.ts:355-380
- **Proposal:** Compute the box when the placements are packed or on the first load of the run, and keep it. It depends only on the data.
- **Risk:** low
- **Uncertainty:** Placements per cell in real maps are not counted.

### X076: Web property reads and writes look up names as text although numbered calls exist

- **Host:** web. **Evidence type:** source, no timing.
- **Evidence:** tn_get and tn_set find the property in std::map<std::string> tables, up to two finds per read, and build a string from the name each time (abi.cpp:1183-1220; binding.h:244-256). The Wasm module exports tn_get_numbered, tn_set_numbered and tn_invoke_numbered (NativeEngineCore.cmake:1251), and nothing outside the tests calls them.
- **Path:** runtime-native/src/engine/abi/abi.cpp:1183-1232; binding.h:244-256
- **Proposal:** Give the maps a transparent comparator (std::less<>), so no string is built. Then route the busiest names through the numbered calls.
- **Risk:** low
- **Uncertainty:** Cost per crossing is not measured. The caches in the web facade already remove many reads. The caller must still send the path text to the numbered calls; read their fast path before you count on a gain.

### X080: Each character measures its own walking speed from the same clip

- **Host:** all. **Evidence type:** source, no timing.
- **Evidence:** footPlantSpeed plays a clip at 65 points over all nodes to find the foot speed, on the first tick that needs it (animation.ts:407-515,901). SkeletalMesh3D shares the result between copies, but a game that makes AnimationPlayer itself measures again for each copy: shooter Rifle.ts:171, collectathon Hero.ts:270. A shared hit still hashes every key value of the clip for each character (rig-preparation.ts:144-160).
- **Path:** core/src/animation.ts:407-515,885-915; core/src/rig-preparation.ts:144-190
- **Proposal:** Keep the hash per clip object, checked against its value arrays, and let AnimationPlayer use the shared preparation by default.
- **Risk:** low
- **Uncertainty:** The comment says that hashing values is deliberate, so an edit in place is seen. The kits named have one such character each, so the gain appears only with crowds.

### X085: iOS: each property that the host sets costs a descriptor object and a call into JavaScript

- **Host:** iOS (JSC). **Evidence type:** source, no run.
- **Evidence:** setProperty builds the name, a new descriptor object with four named fields, and calls Object.defineProperty (jsc_engine.mm:551-558,995-1030). setPropertyIndex calls Reflect.set for each item (:732). Objects made by the WebGPU bindings and the event objects of X023 pay this per field.
- **Path:** runtime-native/src/js/jsc_engine.mm:551-575,728-740,985-1035
- **Proposal:** Use JSObjectSetProperty for objects that the host has just made. Keep the five JSStringRefs for the descriptor names. Fill arrays with JSObjectSetPropertyAtIndex.
- **Risk:** medium
- **Uncertainty:** Not timed: no iOS device or simulator ran here. The define call exists so that a setter on the prototype is not run; keep it for objects from the game. The frame recorder already avoids most per-draw objects.

### X011: Terrain tile meshes are built vertex by vertex in JavaScript although a tested C++ tile system exists

- **Host:** web + native. **Evidence type:** isolated Node probe, source.
- **Evidence:** proofs/load-loops: three levels of one tile cost 4.9 ms to build and 2.3 ms for morph targets at 129x129 (warm); 1.3 and 2.4 ms at 65x65; the first cold tile took 21 ms. Normal tiles are time-sliced. #syncMorphEdges is not: it runs the whole rebuild for a tile when a neighbour arrives, and copies every morph array.
- **Benefit:** Shorter time to a full ring, less garbage (positions are pushed into boxed arrays), and no unsliced morph rebuild.
- **Source:** packages/core/src/world-tile-geometry.ts:115-230; packages/core/src/world-tile-lod.ts:118-198; packages/core/src/world-tiles.ts:1512-1552; unused by games: packages/runtime-native/src/engine/world/tiles/terrain_tiles.cpp (801 lines), consumed only by player/world_walk.cpp and tests
- **Proposal:** Bind one kernel: height grid in, packed positions, normals, indices and morph deltas out, on the job pool. Reuse the arithmetic that the C++ tile tests already compare with the TypeScript.
- **Risk:** medium
- **Uncertainty:** Time slicing already hides most of the frame cost, so expect load and hitch gains, not frame rate.
- **Related work:** PRD-882 owns the world drain and tile bookkeeping, not this geometry kernel. PRD-478 moved merges and seams to a worker, not the level build.
- **Test:** Byte equality of positions, normals and indices against buildLevel; hitch trace on the forest walk.

### X013: Bone palettes are composed one rig at a time on the main thread

- **Host:** web + native. **Evidence type:** measured share, one web profile.
- **Evidence:** turn.cpuprofile: Skeleton::updateAfterWorldWalk 81.6 ms = 1.3% of busy time. 46 ms runs in prepare, 35 ms in the batch that packs palettes.
- **Benefit:** Most of 1.3% on a crowd with free workers. None on a machine with no free core.
- **Source:** packages/runtime-native/src/engine/animation/skinning/skeleton.cpp:188-226; renderer/render_database.cpp:1525-1535; animation/skinning/palette.cpp:140-180
- **Proposal:** Collect the due rigs of a frame and run them in one JobPool::forEach, as TickBatch::run now does for mixers. Each rig writes only its own palette.
- **Risk:** medium
- **Uncertainty:** materializeWorldTransformIfPending can write shared parents, so rigs that share an ancestor chain need the dependency check that TickBatch uses. The GPU joint path already removes this work for rigs that qualify.
- **Related work:** PRD-898 J6 and #1017 pooled the mixers, not the palettes. FP1b shares palette uploads.
- **Test:** Bit-equal palettes serial against pooled, ThreadSanitizer run.

### X034: Phones: render pipelines and layouts are never released

- **Host:** native legacy host (Android, iOS). **Evidence type:** source, no run.
- **Evidence:** createPipelineWrapper (wrapper_factories.cpp:166-192) registers no release. The registry release functions are called only after a failed install and at shutdown (bindings.cpp:406-411). createPipelineLayout (bindings_pipelines.cpp:632) and createBindGroupLayout (:886) also register none. Each blend state stays in registries.blendStates (:1321).
- **Benefit:** A game that changes scenes or materials stops keeping old pipelines until exit.
- **Path:** webgpu/wrapper_factories.cpp:166-192
- **Proposal:** Register a release, as buffers, views, samplers and bind groups do. A recorded frame stream finds a pipeline by its ID, so release it only after the stream that names it has replayed.
- **Risk:** medium
- **Uncertainty:** The size of the growth is not known. Upstream three shares pipelines with equal keys, so a game with a fixed material set grows once and stops.
- **Related work:** PRD-573 closed the leaks of the owned engine, not of this host
- **Test:** native registry count before and after a material dispose

### X056: The native player has none of the web's read caches for hierarchy, labels and numbers

- **Host:** native V8 player. **Evidence type:** source; the native binding layer was 16.9% of a StressLab sample before #1017.
- **Evidence:** On web, children, parent and the hierarchy revision come from a kept entry checked against one engine counter read in place, and names, material numbers and animation action fields come from a mirror (browser-backend.ts:488-520,1711-1757). The V8 adapter keeps only fixed members (adapters/v8/adapter.cpp:1231-1325), so each other read calls the engine, and children builds a new array of wrapped objects.
- **Benefit:** A part of the binding layer share. The part is not known.
- **Path:** runtime-native/src/adapters/v8/adapter.cpp:1231-1335; three-native/src/browser-backend.ts:1711-1757
- **Proposal:** First count native reads by property name in a frame. Then keep children and parent against the same hierarchy counter, which the engine already exposes.
- **Risk:** medium
- **Uncertainty:** A V8 crossing is cheaper than a web one, so a cache may gain little for plain numbers. No count of native reads by name exists.
- **Related work:** X014 is the cost of a new handle, not of a repeated read.

### X062: Native: one added or removed object makes the host re-check every object handle

- **Host:** native V8 player. **Evidence type:** source, no timing.
- **Evidence:** Adapter::collect visits all wrappers when the ownership epoch moved, and that epoch includes the scene hierarchy counter (adapter.cpp:616-632; abi.cpp:984). A game that spawns or removes one object per frame pays for all handles each frame. promote() makes the same full pass before each garbage collection (:656-663).
- **Path:** runtime-native/src/adapters/v8/adapter.cpp:608-663
- **Proposal:** Record the handles whose ownership changed and visit only those.
- **Risk:** medium
- **Uncertainty:** Lifetime code: a missed handle is a use-after-free or a leak. Handle counts per game are not measured.

### X031: Each streamed GPU placement goes through the updateRanges proxy, and scattered writes cost quadratic time

- **Host:** web + native. **Evidence type:** isolated Node probe of the real sources with a stub engine.
- **Evidence:** proofs/x031-update-ranges/result.txt. 800 writes: contiguous 2.98 ms (web) and 1.76 ms (native source); scattered 179 ms and 290 ms. The stub has no real crossing cost. The native source makes 648,800 engine calls for 800 scattered writes because every needsUpdate replays the whole list.
- **Benefit:** Removes the quadratic case and about 3 of the 5 engine calls for each streamed placement.
- **Path:** core addRange (world-gpu-types.ts:225-242) reads updateRanges twice, then edits the last record, for every record written by #writePlacement and #writeKey (world-gpu-scene.ts:1088-1130). three-native/src/update-ranges.ts:71-181 re-parses the JSON and stringifies the mirror; adapters/v8/adapter.cpp:1538-1602 clears and re-adds every range on needsUpdate.
- **Proposal:** Merge a touching or overlapping range inside the C++ addUpdateRange, and let addRange call only that. Set needsUpdate once for a placed block instead of once for each record.
- **Risk:** low
- **Uncertainty:** The real write order is mostly contiguous: a cell releases its records in order and the free list hands them back in reverse, so the quadratic case needs interleaved cells. No game run shows how many ranges a slice holds.
- **Related work:** Not in PRD-857 (record edits in place) and not X007 (needsUpdate value scan).
- **Test:** update-ranges.spec.ts, world-gpu-scene specs, adapter range contract

### X036: Native exit waits for every queued pipeline to compile

- **Host:** native legacy host (Android, iOS). **Evidence type:** source, no run.
- **Evidence:** A worker returns only when stopping is set and the queue is empty (bindings_pipelines.cpp:265), so the join at :1600-1618 compiles the whole queue. The queue.clear() that follows is always empty, although its comment says it drops jobs.
- **Benefit:** A faster exit or restart when a player leaves during warm-up.
- **Path:** webgpu/bindings_pipelines.cpp:259-272,1600-1625
- **Proposal:** Return on stopping. First give the compute job an owner for its references, or a dropped job leaks them.
- **Risk:** medium
- **Uncertainty:** Not a frame cost.
- **Related work:** None
- **Test:** shutdown with a full queue

### X042: Legacy host: getGamepads() builds the full pad, with a new function, on every tick

- **Host:** native legacy host. **Evidence type:** source, no timing.
- **Evidence:** runtime.cpp:4278-4335: per connected pad a pad object, an actuator, a new playEffect function, an axes array and one object per button. InputMap reads it each tick (core/src/input.ts:420,893). With no pad: four nulls.
- **Path:** runtime.cpp:4278-4335
- **Proposal:** Keep one object per pad slot and update it in place.
- **Risk:** low
- **Uncertainty:** Only with a pad connected.

### X044: Android: small repeated work on the game and UI threads

- **Host:** Android. **Evidence type:** source, no timing.
- **Evidence:** Once per second the game thread opens a /proc file and makes several system calls for each thread of the process (android_main.cpp:147-207). Each page message writes a log line and marks the overlay attached again (TnUiOverlay.java:326, ui_overlay.cpp:1349).
- **Path:** see evidence
- **Proposal:** Move the thread sweep to a background thread. Report the overlay only on the first message.
- **Risk:** low
- **Uncertainty:** Cost unknown.

### X046: Legacy host: a streamed file body is copied one extra time

- **Host:** native legacy host. **Evidence type:** source, no timing.
- **Evidence:** A file over 64 KiB arrives as a first chunk plus the rest, and readAllChunks joins both into a new buffer (fetch-polyfill.js:585-607,945-992). arrayBuffer() on an unread body uses readAll and avoids this join.
- **Path:** runtime-scripts/fetch-polyfill.js:585-607,945-992
- **Proposal:** Let a bulk body reader get the whole file in its first read.
- **Risk:** low
- **Uncertainty:** How often three's FileLoader takes the body path was not checked.

### X050: Grass and scatter fields redo work for unchanged or slightly changed chunks

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** GrassField3D.#applyLod reads five or more engine properties per visible chunk each frame (grass-field.ts:387-419), while ScatterField3D already avoids that with a plan cache (scatter-field.ts:411-416). ScatterField3D gathers a whole merged batch again and recomputes its sphere whenever one small tile's kept count changes, which happens often while the camera moves through the thinning band (:424, :466-498).
- **Path:** see evidence
- **Proposal:** Use the scatter field's plan cache in the grass field. Take the merged sphere from tile bounds.
- **Risk:** low
- **Uncertainty:** Users found: the adventure kit only. Merged tiles hold under 128 instances each, so the copy is small.

### X053: Joined detail rung repeats its full member check every frame

- **Host:** legacy hosts (phones) and unbatched containers. **Evidence type:** source, no timing.
- **Evidence:** JoinedRung.activate traverses the container, compares layers and builds a relative matrix per member before it returns early for an active rung (model-lod.ts:882-919). #updateJoined calls it each frame while the rung shows.
- **Path:** core/src/model-lod.ts:589-600,882-919
- **Proposal:** Return early when active and keep the moved-member check on a slower clock.
- **Risk:** low
- **Uncertainty:** Needs a cooked asset with a joined rung. The number of such assets in kits was not counted.

### X054: The texture detail scan walks all visible meshes every 100 ms

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** scanMips traverses every visible mesh and, for each streamed texture of each mesh, reads the bounds and does the sphere and frustum work again (assets.ts:1608-1665). It runs while any texture still waits for detail; a hidden or distant one can keep it alive for the session.
- **Path:** core/src/assets.ts:1608-1665
- **Proposal:** Compute the projected size once per mesh. It also ignores instance positions, so it can hold back textures of distant instance fields.
- **Risk:** low
- **Uncertainty:** No profile with the scan active was taken.

### X075: Batched characters update the skeleton twice and copy all bones into a new list

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** For each batched rig with a new pose, core calls skeleton.update() and then reads boneMatrices (projection-skinned.ts:936-939). The engine getter runs update() again, widens all floats to doubles and returns a new plain array (bindings_scene.cpp:2826-2830), so 16 values per bone cross one by one. Core then copies that array into the batch texture. Skinned cloth and the velocity pass read the same property.
- **Path:** runtime-native/src/engine/abi/bindings_scene.cpp:2826-2830; core/src/projection-skinned.ts:916-960
- **Proposal:** Return the floats as bytes, or add one engine call that writes the bones into the batch array. Drop the second update when nothing changed.
- **Risk:** low
- **Uncertainty:** Not timed, and the number of batched rigs in kits is not counted. The second update may stop early on an unchanged pose. Different from X013, which is palette math inside C++.

### X063: Morph target data is copied and compared in full each frame

- **Host:** web + native. **Evidence type:** isolated C++ probe of the copy and compare.
- **Evidence:** Each morphed draw appends its whole pack to a frame buffer that is compared with the last upload in 64-byte steps (renderer_frame.cpp:1379-1417,5070-5125). A mesh counts as morphed when its influence list is not empty, even if all are zero (render_database.cpp:1514). Probe: 0.06 ms for 1 MB and 0.37 ms for 8 MB when nothing changed (proofs/x057-frame-plan/result.txt). When draw order changes, the offsets move and the data goes to the GPU again. TerrainTiles with its default three detail levels gives most tiles morph targets, but Strata sets one level and is not affected.
- **Path:** runtime-native/src/engine/renderer/renderer_frame.cpp:1379-1417
- **Proposal:** Give each geometry a lasting slot and upload it when its revision moves. Skip draws whose influences are all zero.
- **Risk:** low
- **Uncertainty:** Matters for detailed faces and default terrain. No kit with default terrain levels was found. The cost of a changed order is not measured. Wasm is not timed.

### X035: Phones: each getCurrentTexture and each render bundle installs its methods again

- **Host:** native legacy host (Android, iOS). **Evidence type:** source, no timing.
- **Evidence:** createTextureWrapper sets five properties and installs two methods with a checked transaction (wrapper_factories.cpp:138-163, registration_table.cpp:256-). createRenderBundleEncoder installs nine (bindings_commands.cpp:247-290). The command encoder and render pass already use class tables.
- **Benefit:** A few binding calls less for each frame, and nine less for each recorded bundle.
- **Path:** webgpu/wrapper_factories.cpp:138-163
- **Proposal:** Use a shared GPUTexture and GPURenderBundleEncoder class table.
- **Risk:** low
- **Uncertainty:** Once per frame is small. A world that records many bundles while it streams is the case that can matter.
- **Related work:** X-N07 is the same pattern for audio
- **Test:** wrapper install contract tests

### X045: Legacy host: canvas gradients, canvas contexts and audio nodes are never released

- **Host:** native legacy host; audio nodes also on the V8 player. **Evidence type:** source, no timing.
- **Evidence:** Each createLinearGradient or createRadialGradient adds an entry to gradients_ and nothing erases it (canvas2d.cpp:640-648). ownedContexts is erased only on a failed creation. Gain, panner, filter, compressor and analyser nodes stay in global maps until shutdown (audio_bindings.cpp:661-745); only sources and buffers have a release.
- **Benefit:** Bounded memory for games that redraw a gradient or create an audio object per sound.
- **Path:** see evidence
- **Proposal:** Release each native object when its JavaScript object is collected, as sources and buffers already do.
- **Risk:** low
- **Uncertainty:** No engine package or kit was found that does this in a loop; AudioBus reuses its voices. Audio nodes need care: the graph holds raw pointers.

### X004: Every quaternion write computes Euler angles at once

- **Host:** web + native. **Evidence type:** measured share, one web profile.
- **Evidence:** turn.cpuprofile: Object3D::onQuaternionChange inclusive 56.8 ms = 0.9% of busy time, 46.2 ms of it under PhysicsInterpolation.render (blend, then restore).
- **Benefit:** At most 0.9% of web main-thread time.
- **Source:** packages/runtime-native/src/engine/scene/pose_history.cpp:87-95 (writePose); packages/runtime-native/src/engine/world/ physics_sync.cpp:112-115; Object3D::onQuaternionChange in scene/object3d.cpp
- **Proposal:** Mark the Euler stale on a quaternion write and compute it on the next rotation read. Smaller first step: the blend and restore pair writes without the notify, because restore puts the same solved pose back.
- **Risk:** medium
- **Uncertainty:** rotation is a live aliased member: every reader (JS mirror, ABI getter, clone, serializer) must resolve the stale flag.
- **Related work:** No entry found.
- **Test:** Euler equals three after each write path; blend and restore leave rotation bit-equal.

### X020: MetaHuman: joint and morph outputs are applied one property at a time in JavaScript

- **Host:** web + native. **Evidence type:** source only, no timing.
- **Evidence:** RigLogic itself is one C++ or Wasm call. The result is then written by JS: position, quaternion and scale for each driven joint, plus one influence per morph target, on every update().
- **Benefit:** Grows with joints and heads. One head is not a frame problem.
- **Path:** MetaHuman.#evaluate copies the joint buffer out, converts axes in JS and makes at least three engine writes per joint. Each quaternion write also pays X004.
- **Source:** packages/metahuman/src/metahuman.ts:480-540; wasm-evaluator.ts:290-355
- **Proposal:** Hand the joint list, rest poses and axis map to the engine once, then apply one flat output array per update in C++ (the same shape as the animation pose packet).
- **Risk:** low
- **Uncertainty:** No profile holds a MetaHuman, and the real joint count of the shipped head was not read.
- **Related work:** No PRD found for this step.
- **Test:** Bone matrices equal to the JS path for each LOD.

### X026: Crowd avoidance looks up each moving agent on the navmesh two times per tick

- **Host:** web + native. **Evidence type:** source only, no timing.
- **Evidence:** An agent that moved is teleported (a nearest-polygon search inside agentTeleport), then its target is re-sent with a second nearest-polygon search. Every walking agent moved, so this runs for each one on each tick.
- **Benefit:** One Recast search and about four crossings less per moving agent per tick.
- **Source:** packages/physics/src/navigation/NavigationAgent3D.ts:300-330,392-443; navigation/index.ts:80-92
- **Proposal:** Cache the target's polygon until the target or the navmesh changes. That removes one of the two searches in JS alone. Batch the rest in one call only if a profile names it.
- **Risk:** medium
- **Uncertainty:** Only agents with avoidance on pay it. No kit profile names it.
- **Related work:** PRD-171 fixed path queries, not this step.
- **Test:** Same avoidance velocities for a fixed crowd; one findNearestPoly per retarget.

### X001: Camera update walks the whole camera subtree 3+ times a frame

- **Host:** web + native. **Evidence type:** measured share, one web profile.
- **Evidence:** turn.cpuprofile (outdoor game, web threads Wasm 0.3.45-393fd364e1, RTX 2080 desktop, camera turning, 7.26 s, 6.21 s busy): Object3D::updateMatrixWorld(bool) inclusive 343.6 ms. #prepareCamera from prepareAnimation 96.3, updateModelLods 89.6, #prepareCamera from apply 87.0 = 273 ms = 4.4% of busy main-thread time. Function names come from a size-aligned named build (5,853 of 6,023 mapped).
- **Benefit:** Up to 4.4% of main-thread time in a first-person game. About zero for a camera with no children.
- **Path:** core calls camera.updateMatrixWorld(), which in three and in Camera::updateMatrixWorld recurses into every child. A first-person camera carries a skinned viewmodel, so each call recomposes all its bones. MatrixWorldPass has already walked (or will walk) that subtree in the same frame.
- **Source:** packages/core/src/render-camera-cull.ts:671; packages/core/src/model-lod.ts:1712,1767; packages/core/src/particles.ts:279,523; packages/core/src/displaced-surface.ts:177; packages/runtime-native/src/engine/scene/camera.cpp:59; packages/runtime-native/src/engine/abi/bindings_scene.cpp:1181 (__boundsInView); packages/runtime-native/src/engine/renderer/projection/instanced_batch.cpp:389; packages/runtime-native/src/engine/renderer/render_database.cpp:2525; packages/runtime-native/src/engine/renderer/visibility/camera_cull.cpp:49
- **Proposal:** Callers that need only the view use camera.updateWorldMatrix(false, false): it composes the camera alone and still refreshes matrixWorldInverse (camera.cpp:64). Other call sites already do this (billboard.ts:67, clustered-mesh.ts:388).
- **Risk:** low
- **Uncertainty:** One game, one profile. The first walk of the frame can be the one that pays for changed bones; a later MatrixWorldPass then pays it instead, so the real gain can be nearer two of the three walks.
- **Related work:** No entry in PERFORMANCE-LEARNINGS.md, manager board or Astra findings.
- **Test:** Red: a camera with a 60-bone child; count matrix evaluations across one frame. Green: one walk. Parity: matrixWorldInverse equal, child world matrices equal at draw. Then paired first-person run.

### X008: Native: text and data URLs are decoded one character at a time in JavaScript

- **Host:** native. **Evidence type:** isolated Node probe of the shipped polyfill, plus a native start profile.
- **Evidence:** proofs/x008-text (real fetch-polyfill.js in a Node 24.22.1 context): TextDecoder 192 ms per MB against 0.4 ms for the platform; TextEncoder 11 ms per MB; a base64 data URL 269 ms per MB against 22 ms. outdoor game native start profile: decodeUtf8 224 ms and decodePercentBytes 244 ms, both pure JS frames. readGltf runs twice for one file (externalFiles and assignExtras), 114 and 110 ms. GARBAGE COLLECTION, added later: 943 ms of the 1,685 ms of collection in the same native start comes directly after this data URL path (20 + 6 collections, up to 189 ms each). proofs/x008-text/gc.mjs confirms the cause: decoding 24 MB of data URLs with the shipped polyfill causes 38 collections (about 150 ms, up to 39 ms each) and takes 6.1 s, a platform decoder causes none and takes about 11 ms. The legacy WebSocket polyfill also decodes each received text frame and encodes each sent string with the same JavaScript codec (websocket-polyfill.js:92,187), so it runs per network message, not only at start.
- **Benefit:** Up to about 1.4 s of the profiled outdoor game native start: 470 ms of decoding and about 940 ms of collection after it. Pause length depends on heap size, so confirm with a start trace.
- **Path:** The V8 player installs fetch-polyfill, whose TextDecoder pushes one string per byte and joins them. A data URL is percent-decoded into a boxed array, rebuilt as a string by appending, then base64-decoded in 4-character slices.
- **Source:** packages/runtime-native/src/runtime-scripts/fetch-polyfill.js:119-145,743-809; packages/runtime-native/src/engine/player/v8_main.cpp:121
- **Proposal:** Bind one C++ decode and one encode (V8 NewFromUtf8 after a strict UTF-8 check) and one base64 decode, and let the polyfill classes call them. Keep the JS as the fallback for hosts without the binding. Parse one glTF header once and pass it on.
- **Risk:** low
- **Uncertainty:** Streaming, fatal and BOM semantics must stay the same as the polyfill, which has its own strict tests.
- **Related work:** No performance entry. networking/EXECUTION.md 4c-utf8 owns the strict semantics. The outdoor game v8-player-web-loading lane works near this startup path: coordinate.
- **Test:** Run the existing strict UTF-8 and fetch shim suites against the binding. Red: ms per MB bound in a ctest or a node test.

### X028: Phones: every drawn frame blocks the main thread until the GPU finishes the work submitted before it

- **Host:** native legacy host (Android, iOS) and native desktop with engine: "threejs". **Evidence type:** source traced end to end. No run and no timing.
- **Evidence:** Commit 8b1032d46f (2026-12-07, #883) put a FrameGate in front of upstream three. After each world draw it calls queue.onSubmittedWorkDone(). In a browser that call returns a promise at once. The native handler registers the callback and then runs waitForWebGpuCallback: it polls the device and sleeps in steps of up to 1 ms, for up to 10 s, until the GPU reports completion, and only then returns. The frame recorder does not wrap this call, and the handler does not flush recorded work, so the current frame's submit is normally still in the recorder. The wait therefore covers the frames submitted earlier. The CPU and the GPU cannot overlap as they should when GPU work is longer than the script part of a frame. The gate also never has more than one unfinished frame, so on this host it declines nothing and only costs time.
- **Benefit:** Up to the remaining GPU time of the previous frame, every frame. Unknown until a device pair runs. Zero when the GPU is already idle.
- **Path:** renderer.render -> gate.submitted -> workDone -> handleGpuQueueOnSubmittedWorkDone -> waitForWebGpuCallback
- **Source:** packages/core/src/renderer.ts:861-877,1603-1618; packages/core/src/frame-gate.ts:46-56; packages/runtime-native/src/webgpu/bindings.cpp:836-854,1340-1373; packages/runtime-native/src/runtime-scripts/frame-op-stream.js:895-942
- **Proposal:** Fix the binding: return a pending promise and settle it from the event poll, as buffer.mapAsync already does (drainAsyncBufferMaps). Do the same for popErrorScope, which uses the same blocking wait once per pipeline that three compiles. The gate then works on native as it was designed.
- **Risk:** low to medium
- **Uncertainty:** No device or host run. An observer must confirm that the call blocks inside a real frame. Present pacing can hide part of the wait.
- **Related work:** No PRD, bug note or board entry found. PRD-227 and PRD-214 measured before this commit. The owned engine has its own gate with an asynchronous callback and is not affected.
- **Test:** A binding test in which onSubmittedWorkDone returns before the GPU completes; the existing timeout and error cases; then one Pixel 8 A/B. The Pixel 8 is the owner's phone: ask first.

### X039: AnimationComposer reads each keyframe track's values again for every key

- **Host:** web + native (owned engine). **Evidence type:** isolated Node probe with a stand-in getter, no engine run.
- **Evidence:** proofs/x039-track-values/result.txt. The checks of one quaternion track: 1.7 ms at 60 keys, 8.8 ms at 150, 36 ms at 300 (constant tracks: 2.9, 15.6 and 74 ms). With one read: 0.01 to 0.07 ms. The stand-in copies a Float64Array; the native host also creates one V8 number per element. The same construction calls makeClipAdditive, whose loop reads track.times.length once per key (animation-utils.ts:242); that getter also returns a copy, so it has the same quadratic shape (source only, not timed).
- **Benefit:** Load time only: each clip, sample and layer passes through this check when an AnimationComposer is built. About 0.3 s for 200 tracks of 60 keys (1.7 ms x 200, computed, not run).
- **Path:** core/src/animation-layers.ts:78,91-98,260 -> getter bindings_scene.cpp:3408 -> list build adapters/v8/adapter.cpp:362-375. Also animation-root-motion.ts:158-159 (two reads per key, one track).
- **Proposal:** Read `track.values` and `track.times` once into a local before the loops. The same file already does so at :214.
- **Risk:** low
- **Uncertainty:** No engine run and no profile of a composer load. No starter kit builds an AnimationComposer today; examples/animation-composition does.
- **Related work:** Same trap as X031 and X-N10: a property that looks like a field and returns a copy.
- **Test:** animation-composition specs, plus one spec that counts reads of `values` per track.

### X052: Rig bounds test every vertex against every bone at load

- **Host:** web + native, native not timed. **Evidence type:** isolated Node 24.22.1 probe of the copied loop.
- **Evidence:** 17.8 ms for 30,000 vertices and 65 bones, 8.3 ms for 10,000. With an early stop when the radius passes the best one: 0.5 ms and 0.1 ms, same bone chosen (proofs/x052-rig-reach/result.txt). Runs once for each skinned mesh with a detail chain.
- **Path:** core/src/model-lod.ts:369-393
- **Proposal:** Stop a bone's vertex loop when its radius reaches the best radius so far.
- **Risk:** very low
- **Uncertainty:** The probe uses upstream JavaScript math. On native each vector is an engine object, so the cost there is higher and unmeasured.
- **Test:** Unit test: same bone and radius with and without the early stop.

### X057: Unloaded world blocks stay in memory: the frozen-root list never shrinks

- **Host:** web + native + phones. **Evidence type:** shipped module run in Node 24.22.1 with upstream three.
- **Evidence:** markStatic adds each streamed block to a module map. No package or kit calls unmarkStatic or resetStaticTransforms; both are only exported and tested. Probe: 500 blocks loaded and unloaded as the open-world kit does it leave 500 of 500 held and 58 MB; with unmarkStatic, 0 held and 0 MB (proofs/x057-static-roots/result.txt). The per-frame check also covers each dead block, and each new one sends the whole list to C++ again. PRD-396:83 states that the list is dropped with the scene; no code does that.
- **Path:** core/src/static-transform.ts:56,184-240,387; callers world-cell-chunks.ts:1058, world-chunk-shadow.ts:106, world-cell-render-bundles.ts:309, world-cell-render-gpu-dress.ts:319, templates/open-world/src/systems/streaming.ts:85-98
- **Proposal:** Call unmarkStatic where a block, proxy or replaced batch is released, and resetStaticTransforms at scene exit. Better: hold roots weakly or drop a root that has no scene above it, so a kit cannot forget it.
- **Risk:** low
- **Uncertainty:** The 58 MB comes from the probe's geometry. The growth per hour in a real game was not measured.
- **Test:** Red-green: load and unload N blocks, the list returns to its start size.

### X089: Released models stay in the mesh pool's index until the world closes

- **Host:** web + native + phones. **Evidence type:** source, no timing.
- **Evidence:** dropPooledFor deletes the material entry and leaves the outer entry, whose key is the geometry (mesh-pool.ts:110-120). The geometry with its arrays stays reachable after the asset was released. Only drainMeshPool clears the map, when the world is disposed (world-cells.ts:1455). A model that loads again gets a new geometry, so the map grows as the player travels.
- **Path:** core/src/render/mesh-pool.ts:110-121; callers world-cell-models.ts:976, world-cell-impostors.ts:1381
- **Proposal:** Delete the geometry entry when its material map is empty.
- **Risk:** low
- **Uncertainty:** Size depends on how often models are released and loaded again; not measured.
- **Test:** Red-green: park, drop, and expect an empty pool map.

### X093: Disposed node materials keep their textures alive in the renderer

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** graphSources_ (render_database.h:182) has one use, the insert at render_database.cpp:960, and no erase. Each entry owns graph nodes that hold texture objects, and shared pointers to reflector passes. The object records of the same class are swept each frame (:2662-2680); this map is not. Two independent readers found it. A kept reflector also keeps its mirror pass and its second renderer (render_database.cpp:3130, renderer.cpp:322). A comment at render_database.h:169 names the limit: prune if materials churn. texture.dispose() still frees the GPU memory.
- **Path:** runtime-native/src/engine/renderer/render_database.cpp:950-974; render_database.h:170-182
- **Proposal:** Erase the entry when the material is disposed, or sweep entries by last-seen frame as boneChains_ does.
- **Risk:** low
- **Uncertainty:** Grows with each new material that has TSL nodes. A game that reuses its materials does not grow it. No count from a game.
- **Test:** Red-green: draw and drop 100 node materials, expect the map to return to its start size.

### X095: Temporal AA keeps two matrices for every object ever drawn

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** HistoryTracker::objectFrame inserts with try_emplace, and no code erases from objects_ (history.cpp:59-76). The similar deformationFrames_ table drops entries after 120 frames (renderer.cpp:2136-2142). skeletonOwner_ (history.h:57) has the same gap.
- **Path:** runtime-native/src/engine/renderer/graph/history.cpp:59-76
- **Proposal:** Use the same age sweep.
- **Risk:** low
- **Uncertainty:** About 256 bytes of matrices for each object. Only with TRAA on.

### X010: WorldCells.stats() builds its full report for one number

- **Host:** web + native. **Evidence type:** measured share, one web profile.
- **Evidence:** move.cpuprofile (Strata walk): 60.6 ms = 2.0% of busy main-thread time in stats() called for residentCells sums; impostorStats another 5.9 ms. The five Strata starters also call props.stats() for every streamed world and publish() about 40 state keys on each physics tick (terrain/starter/forest/scene.ts:573-595; coastal, desert, tundra and alpine alike), while publish() is documented as twice per second (terrain/src/runtime/diagnostics.ts:436). With a web view HUD attached, each store flush then serializes the whole state (ui-state.ts:126-141). Publish on the existing 30-tick gate.
- **Benefit:** Up to 2% of main-thread time in a streamed forest.
- **Path:** stats() copies pressure and admission, filters every resident cell, builds and sorts the resident key list, and reads impostor and HLOD state. Readiness and overlay code calls it each frame for one field.
- **Source:** packages/core/src/world-cells.ts:1332-1402; callers packages/terrain/src/runtime/prop-world.ts:763, packages/terrain/src/runtime/prop-prepare.ts:111, examples/strata-terrain-preview/src/game.ts:305,723-734
- **Proposal:** Make residentKeys, loadedCells and impostor lazy getters on the returned object, or let readiness read the counters directly.
- **Risk:** very low
- **Uncertainty:** The caller that dominates that profile is the preview game's per-frame reader. Each kit pays only what it polls.
- **Related work:** Not in PRD-882 (its rows are the drain) or the learnings.
- **Test:** Same stats object by deep equality; count of resident-cell visits when only residentCells is read is zero.

### X059: The shadow cull slot list only grows and is searched from the start for each draw

- **Host:** web + native. **Evidence type:** isolated C++ probe of the pattern.
- **Evidence:** shadowGpuCullSlots_ gets one entry per light and draw key ever seen, and each GPU-culled shadow draw searches it linearly (renderer_frame.cpp:3657-3666). It is cleared only when the instance storage starts over (:1059). Probe: 0.04 ms a frame at 500 live entries, 0.55 at 2,000, 9.1 at 8,000 (proofs/x057-frame-plan/result.txt).
- **Path:** runtime-native/src/engine/renderer/renderer_frame.cpp:3645-3668,1055-1060
- **Proposal:** Use a hash map on light and draw key, and age entries as instanceSlots_ does.
- **Risk:** low
- **Uncertainty:** Applies to spot and plain sun maps with 8 or more instances per draw, not to virtual shadow pages. Real entry counts are not measured.

### X064: Automatic lamp shadow size is computed again each frame for a still scene

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** Each lamp left at the default 512 map tests all visible receivers and samples up to 125 points per pair (renderer_frame.cpp:850-945). A frustum list and an early bound limit it, and there is no result cache.
- **Path:** runtime-native/src/engine/renderer/renderer_frame.cpp:850-945
- **Proposal:** Keep the sizes while the camera, the lamps and the receivers are unchanged.
- **Risk:** low
- **Uncertainty:** PERFORMANCE-LEARNINGS.md:1439 already records one cut here. Lamp counts per kit are not checked.

### X067: Each draw joins and hashes the full shader text while its pipeline compiles

- **Host:** web + native. **Evidence type:** isolated C++ probe of the pattern.
- **Evidence:** getOrDefer finds a finished pipeline by number, but a pending one only by its text: it joins both WGSL texts, hashes them twice, and polls all pending compiles, for each draw and frame (pipeline_cache.cpp:320-335,244-262). Probe: 10 KB of WGSL: 0.5 us per draw (hits 4000); 40 KB of WGSL: 3.6 us per draw (hits 4000); 100 KB of WGSL: 46.7 us per draw (hits 4000) (proofs/x067-pipeline-key/result.txt). Draws that share one pending pipeline each pay it.
- **Path:** runtime-native/src/engine/renderer/pipeline_cache.cpp:262-335
- **Proposal:** Keep pending pipelines in a map by the same number key as finished ones, and poll once per frame.
- **Risk:** low
- **Uncertainty:** Applies only while pipelines compile, which is when hitches are seen. The shader size and draw count in a real load are not measured.

### X070: Walking past one impostor cell uploads the far impostor buffer of the whole map

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** When a cell with an impostor species comes near or leaves, the engine changes that cell's slots and then marks the whole instanceMatrix changed, with no addUpdateRange (world-cell-impostors.ts:1180-1232). The buffer holds every placement of that species on the map at 64 bytes each, plus 4 bytes each for the cull gate. On native the full compare of X007 also applies. restoreFar composes all of the run's matrices again. The terrain starters and Strata turn impostors on when a species has an impostor distance (prop-world.ts:655; propWorld.ts:623).
- **Path:** core/src/world-cell-impostors.ts:1180-1232; callers world-cell-render.ts:417, world-cell-residency.ts:700
- **Proposal:** Add the segment's range to both attributes before needsUpdate, one contiguous range per segment, so the X031 cost does not apply.
- **Risk:** low
- **Uncertainty:** The number of far placements per species in a real map is not counted; 10,000 would be 640 KB per event. Check first that the upload path honours ranges for this mesh.
- **Related work:** One named source for X-D01 (writeBuffer, PRD-891), whose total in the Strata walk is 1,271 ms of 9 s. The share of this path in it is unknown.

### X077: The test helper that every kit installs walks all game entities in every tick, also for players

- **Host:** web + native + phones. **Evidence type:** share of the manager's web play profiles (Debian laptop, Intel GPU).
- **Evidence:** playtest() is in the plugin list of the kits. Its update walks the object graph of each entity to depth 4 with new sets and arrays to look for contact sources, copies the contact history, and compares all state (playtest.ts:60-65,703-745,828-845). It runs whenever the game runs; no test runner has to be present. Profiles: open-world 70.5 ms = 2.9% of busy time, collectathon 32.3 ms = 1.5%, shooter 26.3 ms = 0.9%. In rts it is compiled into its caller; its compare step alone is 10.5 ms = 0.8% (proofs/x077-playtest-tick/result.txt).
- **Path:** core/src/playtest.ts:60-65,703-745,828-845; caller core/src/game-frame-loop.ts:901-910
- **Proposal:** Find the contact sources of an entity once, when it is registered, and return no history copy. Second step: start the per-tick record only when a runner is present.
- **Risk:** low-medium
- **Uncertainty:** A runner can attach after the start and may need earlier contacts, so the second step can change test results. The first step does not. An entity can also gain an area later; the cache must cover that.
- **Test:** Contact and transition playtests stay green; a spec counts zero graph walks for a tick with no new entity.

### X094: The per-frame projection report walks the whole scene after any add or remove

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** The core calls __tnProjectionReport once per frame (renderProjection.ts:596). It skips the walk only while the process-wide hierarchy version holds. One spawn or removal anywhere starts a stamp walk over all nodes, and a changed stamp starts decide(), a second walk that builds a verdict map this caller does not read (bindings_scene.cpp:908-945). The renderer's own batching avoids this on purpose (render_database.cpp:1700-1730).
- **Path:** runtime-native/src/engine/abi/bindings_scene.cpp:908-945
- **Proposal:** The result is only counts and reason text: judge again on the 60-frame cadence, or when the scene or minMeshes changes.
- **Risk:** low
- **Uncertainty:** The renderer comment gives about 1.5 ms for one decide per frame in Midway, before that part was fixed. This caller was not timed.
- **Related work:** Same trigger as X065, other consumer.

### X096: A sky, or one two-sided transparent object, moves the whole draw list each frame

- **Host:** web + native. **Evidence type:** source, no timing.
- **Evidence:** The sky draw is inserted at the front of the list, which moves every draw by one place (render_database.cpp:2826). One transparent double-sided draw moves all draws to a second list (:2754-2768). A draw is 1.4 KB by the file's own comment (:2114), which puts one such copy at 0.1 ms in the stress lab crowd.
- **Path:** runtime-native/src/engine/renderer/render_database.cpp:2754-2768,2826
- **Proposal:** Reserve slot 0 for the sky before the projection. Append only the back-side copies and shift from the end.
- **Risk:** low
- **Uncertainty:** The order of draws and the shadow layout hash must stay the same. Each reflection pass pays it too.

### X025: The C++ physics pose writer exists, but no game reaches it

- **Host:** web + native. **Evidence type:** source only.
- **Evidence:** world::PhysicsSync steps Rapier and writes body poses straight into engine nodes. Only its own unit test uses it. Games go through RigidBody3D.applyTransform: about four engine accesses per active body per step (board M4).
- **Benefit:** Limited to active rigid bodies. Characters need their seat logic and stay in JS.
- **Path:** The transforms already arrive as one Float32Array. JS then loops over bodies and writes each node.
- **Source:** packages/runtime-native/src/engine/world/physics_sync.cpp:1-134; packages/physics/src/plugin.ts:285-310; packages/physics/src/RigidBody3D.ts:236-267
- **Proposal:** Reuse only its write loop: hand the array and the bound node list to one engine call. The plugin keeps the step, the events and the characters.
- **Risk:** medium
- **Uncertainty:** No profile shows this loop as a hotspot, so this is board M4 with an existing kernel, not a new cost.
- **Related work:** Extends board M4. Sibling case: X011 (terrain tiles).
- **Test:** physics-sync-reference.ts already holds the reference poses.

## Leads that the survey rejected

Do not search these again without new evidence.

| ID | Lead | Why |
| --- | --- | --- |
| X-N01 | updateAudio takes as much time as the game step on native | run.cpuprofile shows updateAudio 9.4 s inclusive. The same session timed it directly: 0.07 ms a call. V8 --cpu-prof credits C++ time to the wrong JS frame on native. |
| X-N02 | The scene's world matrices are walked several times a frame | core sets scene.matrixWorldAutoUpdate=false and runs one MatrixWorldPass; RenderDatabase::prepare then skips its walk. The other per-frame scene calls (pose blend, cull, bands, model LOD) keep flat lists by hierarchyVersion. |
| X-N03 | Engine code reads vertices one bridge call at a time | Refuted: getX, getComponent and count read a JS view on both hosts (browser-backend.ts:2140-2205, core-three.mjs:245-305). |
| X-N04 | mergeParts as a C++ kernel | The loops already read flat typed arrays with no bridge call. In the native start profile 903 of 1,127 ms of concatenate is the attribute constructor (X007 removes its extra copies), not the merge. |
| X-N05 | Vector3.unproject costs 1.4% of a camera turn | Refuted: the profiler put the game's own inlined beach code under that name. Its children are game functions and an attribute flush. |
| X-N06 | Spell pools and small effect loops as C++ kernels | CPU loops are bounded by small pools: 16 lights, at most 16 ground probes (async readback, one at a time), a few shockwave slots. Particles and fluids run on the GPU. Correction, 2026-12-24: this holds for the spell pools only. The volumetric effects fill whole grids in JavaScript per frame; see X087. |
| X-N07 | Native: each sound that starts evaluates two scripts | createBufferSource evaluates audio-param.js and audio-source-properties.js again and makes about ten functions. proofs/xn07-audio-voice: 12 us median for the scripts, about 310 us the first time. Voices are pooled, so only the source node is new. At 20 sounds a second that is about 0.02% of a core. The native function part is not in this number. |
| X-N08 | Garbage collection as a frame problem of its own | Outdoor game camera turn 0.4% (longest 1.1 ms). Kit loads 1.9 to 3.1%. Native outdoor game start 5.0%, of which more than half is X008. Strata walk 6.1%, and three large collections (57, 52 and 41 ms) are 150 of its 188 ms. They land in unrelated small functions, so a CPU profile cannot name the owner. |
| X-N09 | Hardware ray tracing: a scene update waits for the GPU and allocates scratch memory | The Vulkan updateTLAS allocates a scratch buffer, submits, and calls vkQueueWaitIdle. The DXR and Metal traceRays functions also wait, and the binding refuses traceRays before it reaches a back end. No game or engine package calls updateTLAS or the trace functions: only conformance scenes do. Reopen when a shipped GI path traces rays each frame. |
| X-N10 | Shadow proxy parts read geometry.groups once for each part, and each read parses JSON | proofs/x032-groups-read/result.txt: 32 parts 0.26 ms, 128 parts 4.33 ms for each proxy call, against 0.008 ms and 0.031 ms with one read. |
| X-N11 | A localStorage write does two fsync calls on the frame thread | runtime.cpp:1790-1793 flushes at most once a frame and only when a value changed. local_storage.cpp:363-455 syncs the file and its folder. |
| X-N12 | Post targets are rebuilt each frame when two size formulas disagree | effects.cpp:263 rounds with a float scale, :312 and three-native/src/rtt.ts:206-212 with a double. They disagree at scale 0.35, 0.65 and 0.7 with a side of 720 or 1440. Shipped scales are 0.25, 0.4, 0.48, 0.5, 0.6, 0.75 and 1. |
| X-N13 | Small WebGPU host items: validation flag, pipeline event lines, cache load | context.cpp:663 always asks wgpu for backend validation, which acts only where a Vulkan validation layer is installed. TN_PIPELINE_EVENT is written once per pipeline. The pipeline cache file is read and hashed once per launch; a save holds a lock during the backend snapshot. |
| X-N14 | Native: each buffer upload is copied into a new vector for the GPU thread | proofs/x039-upload-copy/result.txt: a new vector and a reused buffer cost the same on the game thread, 21.7 and 22.0 us for 1 MB, 99.5 and 98.0 us for 4 MB. |
| X-N15 | Terrain neighbour pairs build two string keys per tile per call | proofs/xn15-neighbor-keys/result.txt: 31 us per call for 289 tiles, 6 us for 49. A settled ring skips the level pass (hasPendingTarget) and the seam pass runs only after a change or with validation on. |
| X-N16 | Small runtime shell items: gap report, iOS message script, in-frame UI copy | TN_HOST_GAP sorts and prints once per 300 frames, and the networking proof reads it. The in-frame Android UI is off by default. HUD messages are sent only on a change. |
| X-N17 | Small canvas, WebSocket and physics query items on the native host | drawImage(canvas) reads all source pixels back and ignores scaling (canvas2d_bindings.cpp:470-503) while an unused fast version exists (canvas2d.cpp:1173); arc() copies the path to test if it is empty; an open WebSocket allocates 64 KiB per poll; font strings are parsed again when they change; a ray query reads its fields one by one. No engine or kit caller with a real frequency was found. |
| X-N18 | Each wheel getter of VehicleBody3D reads the whole vehicle state again | proofs/xn18-vehicle-reads/result.txt: 0.88 us for one full read, about 0.06 ms per tick for eight cars with nine reads each. |
| X-N19 | Small facade items: uniform WeakRefs, shadow LOD walk, GLB JSON parse, TRAA matrix, pointer raycast | Each write to a vector lane adds a new WeakRef (tsl-uniforms.ts:289); the shadow LOD walk repeats after any hierarchy change (shadow-node.ts:111-141); one GLB's JSON is parsed up to three times (gltf-loader-web.ts); TRAA sends 16 numbers as 16 calls (post-effects.ts:210); pointer hover raycasts on every tick when targets are registered. Each has a guard, a small fixed count or no kit user. |
| X-N20 | Small look and stats items: renderInfo per getter, VelocityTracker, mirror filter | Each info getter on native builds the whole renderInfo object (core-webgpu.mjs:105-135), a few times a frame; the JavaScript VelocityTracker runs only with projection off and an opt-in effect (renderProjection.ts:436); the water mirror filter runs only on the upstream renderer (water-surface.ts:191,240). |
| X-N21 | Fluid steps send 20 to 30 separate compute calls; ocean ripple upload loop | fluid-field.ts:344-408, fluid-field-3d.ts:400-415 and fluid-particles.ts:1184-1213 call compute once per node. The C++ queue already merges the dispatches (compute.cpp:460-491) and only examples use these classes. The uniform sync per call falls under X047 on native. ocean/interaction.ts upload is a 128x128 loop on ripple changes only. |
| X-N22 | Small renderer items: shader variant copy, group keys, velocity names, diagnostics | The variant's node copy and compare costs 0.06 ms for 2,000 draws (proofs/x057-frame-plan/result.txt). vertexGroupOf returns before it builds a key unless the program needs per-draw textures; only masked casters with node textures build a string (:5531). Moving draws match velocity uniforms by name (:4452-4475). Skip notes build a string per skipped draw (:4310). A kept shadow map is detected after its rows are planned (:3949). |
| X-N23 | Small native player items: file lookup, pads, mouse moves, live arrays | loadAsset scans package entries in order and builds a name for each (v8_main.cpp:715-779); getGamepads makes new objects per sample (:198); mouse moves are not merged (:2163); morphTargetInfluences and drawRange build a proxy or holder with new functions at each read (adapter.cpp:1045-1084,1386-1440); attribute.array makes two key strings per read (:1522). |
| X-N24 | Small frame loop items: interpolation report, camera cull setup, picking rebuild | PhysicsInterpolation.render builds a JSON string each frame only to detect a change (interpolation.ts:214); prepareAnimation sets up the full camera even when C++ does the banding (render-camera-cull.ts:477-484); a returned mesh makes the next pick rebuild the merged mesh's tree (picking.ts:364); a worker game posts the full pad state each frame (worker.ts:676-698). |
| X-N25 | Small scene items: instanced ray test, target texture map, plan rebuilds | InstancedMesh ray tests make a temporary mesh and loop all instances for each ray that meets the bound (raycaster.cpp:654-675); core picking uses its own path, so it affects direct three ray calls only. renderTargetTextures_ has no erase (renderer_material.cpp:671), one small record per target ever sampled. The per-frame material hash is deliberate, because plain writes raise no version. A frame graph is built each virtual shadow frame only to validate it (renderer.cpp:1328-1346). |
| X-N26 | Small bridge items: sweeps per call, cache drops, attribute names | instancedLodOf sweeps all batches on each call, so N batches cost N x N small steps (bindings_scene.cpp:785-791); the same pattern at sourceGuardOf (:793) has one entry per root. Internal per-frame calls such as __tnModelLodSelect and __cullProjected drop the web label cache of the camera and one root (browser-backend.ts:1118,1175). names() reads the attribute list twice (object-surface.ts:129-160). The cast to Float32Array at projection-skinned.ts:932 is false on the owned engine, but that branch needs upstream three internals, so it does not run there. |
| X-N27 | Small startup and batching items: draw wrapper, clustered mesh camera reads, clustered batch | With upstream three, the pipeline record wraps each renderObject call with one object, one closure and a parent walk, also when no warm-up target exists (pipeline-census.ts:581-615,1425-1440); the owned engine has no renderObject. Each ClusteredMesh reads the camera across the bridge per frame before its settled check (clustered-mesh.ts:732-756); no kit or example uses it. The clustered batch rewrites matrices one by one on each new cut (clustered-batch.ts:310-345); no caller in the repository. |
| X-N28 | Small world and animation items: clip check, capsules, bundle watch, shadow proxies | bindTrack searches each bone a second time although only a failed track needs it (clip-audit.ts:114); measureBodyCapsules clones a vector per vertex pair at load (softbody-skinned.ts:588-684); the bundle check sends its whole material list again for each new material (world-bundle-safety.ts:204); shadow proxies read indices one by one per copy (world-chunk-shadow.ts:201); terrain texture groups load one after another (world-terrain-splat.ts:535). The noise bake is already X009. posedBounds in JavaScript is already fixed by the manager in 5ce51f1311. |
| X-N29 | Small native items: box transform, image copy, kernels without a caller | Box3::applyMatrix4 makes a heap list of eight points per call, once per moved shadow caster per frame (Primitives.cpp:238; render_database.cpp:817-823). Each decoded image is copied once from the decoder's memory (image_decode.cpp:132,184). The C++ terrain tile, physics sync, static transform, animation schedule, fluid and chunk merge kernels have no caller in a game path; their inner loops cost nothing today. |
| X-N30 | Small engine items: QuickJS handles, derived asset writes, physics query closure | QuickJS walks all handles at the end of each frame, also the protected ones (quickjs_engine.cpp:870); it is the rollback engine. Derived assets are written with a checksum and fsync on the calling thread (derived_asset_store.cpp:202), once per asset on first load. Web shape and point queries build the same filter function for each candidate collider (simulation.ts:1580,1608). |
| X-N31 | Small effect items: ultra ground field, noise bake, reaction field | The ultra spell ground field draws two full passes per tick with nothing alive (GroundField.ts:1318), its particle pass dispatches the full pool, and its noise bake takes about 0.6 s at 64 cubed by its own comment (noise.ts:211). Only examples/spell-lab uses ultra. The reaction field scans 6 x 96 x 96 cells per tick while a mark fades (reaction-field.ts:251). |
| X-N32 | Screen recorder queues frames without a limit | gpu_readback_recorder.cpp pushes full RGBA frames to frameQueue_ with no bound, so a slow encoder grows memory. The Windows capture path stops at 30 frames. Only the capture option of the CLI uses it. |
| X-N33 | Tiny lists that only grow: compile-scope records, cancelled phone timers, cull slots, compiled hidden ids | Each adds a few bytes or one small record for each event: warm-up scopes, one or two per prepared world cell (pipeline-census.ts:813); one integer for each pending timer that a phone game cancels (runtime.cpp:2106, erased only at :3277); engineRateStates, one empty slot for each rig (render-camera-cull.ts:161); hiddenPrecached_ (render_database.cpp:2964); reflectionFilterCache_ (render_database.cpp:1364). Two more from the last reader: one shared record for each phone image decode, released only at shutdown (webgpu/bindings.cpp:384,1151), and one entry for each freed versioned geometry in the projected cull (engine/scene/projected_cull.cpp:66-73). |
| X018 | Fixed later, see section B. Native worker messages carry binary data as JSON number lists | proofs/x018-worker-wire: 1 MB costs 45 ms to send and 12 ms to receive, against 0.05 ms for a copy. |
| X023 | Two items are fixed later, see section B. Small items: 1.1% of a frame or less each, no clear single fix | collectRenderables residual 71 ms = 1.1% (J5 already shipped, its epoch moves each frame here); contentClassOf 56 ms; materialTexture 30 ms; refreshStaticTransforms 27 ms; markSourceDiffs compare of LOD instance matrices 24 ms; basePassAuxFragment builds a string key per draw 15 ms; native getenv per frame 0.32%; DrawItem copies 0.96% native. Added in the final reading: compute dispatch builds name maps for each dispatch (about 0.1% of the camera turn; its 0.8% total is mostly WebGPU calls, see X002); native input events are built one property at a time (12 to 24 properties per event, no profile share found). |
| X024 | Fixed later, see section B. Load-time vertex loops that push into JavaScript arrays | Navigation mesh input, static colliders, triplanar UVs, scene BVH input, cloth topology and lava pools read each vertex in JS. Reads are local (X-N03), so the cost is boxed arrays, once per load. |

## Survey coverage

36 areas, 1,011 files, 392,454 lines. All files were opened at the depth in this table.

| Area | Files | Lines | State | Depth | Findings |
| --- | --- | --- | --- | --- | --- |
| C1 frame loop, stats, profiling | 66 | 28482 | measured | complete read of all files except type and export files; web play profiles of four kits by the manager | X-N24, X-N27, X023, X077, X078 |
| C2 projection, batching, transforms | 24 | 14235 | measured | complete read of all 24 files; one probe of the shipped static module | X-D02, X-N02, X-N04, X001, X057, X060, X091 |
| C3 animation and posing | 27 | 11248 | measured | profile + complete read of all animation and soft body files; one isolated probe | X021, X039, X079, X080 |
| C4 world streaming | 65 | 32603 | measured | Strata walk profile + complete read of all world and terrain runtime files except type files | X-D01, X-N10, X-N15, X-N28, X009, X010, X011, X015, X031, X049, X070, X071, X072, X073, X074, X089 |
| C5 assets, textures, LOD | 12 | 8404 | measured | complete read of assets, asset cache, asset model, model LOD, streaming and texture streaming; load profiles of three kits; one isolated probe | X050, X051, X052, X053, X054 |
| C6 fields, foliage and particles | 22 | 11184 | candidate | complete read of grass, scatter, snow, water, wave, wind, fluid, ripple, ocean, leaf, tracer and particle files | X-N20, X-N21 |
| C7 look and render graph | 66 | 21596 | measured | complete read, with the TypeScript shadow node and the impostor files; one isolated probe | X024, X055, X088, X090 |
| C8 VFX and spells | 50 | 24178 | measured | complete read of every CPU path in the VFX and spell files; GPU kernel text of ten files by search; probe of ten shipped volumetric effects | X-N06, X-N31, X087, X092 |
| C9 audio and net | 4 | 1512 | already shipped/active | source + profile | X-N01, X006 |
| C10 ScriptW glue | 1 | 422 | rejected/parked | complete read (422 lines) |  |
| G1 terrain runtime | 49 | 15192 | source-reviewed | complete read of the six largest runtime and ground files plus prop pose; the remaining files by callers and loop detection |  |
| M1 metahuman evaluator | 43 | 8350 | candidate | source | X020 |
| N1 V8 host bridge | 15 | 10372 | measured | profile + complete read, with the QuickJS and JSC engines and the module loader | X-N08, X-N30, X056, X058, X062, X085, X086 |
| N2 ABI and binding tables | 17 | 14266 | measured | complete read of all eight binding files | X-N26, X014, X075, X076 |
| N3 player loop and boot | 28 | 10069 | measured | start profile + complete read of v8_main, run, world walk, mailbox, gamepads and all core-*.mjs files | X-N23, X007, X061 |
| N4 web Wasm host | 2 | 1715 | source-reviewed | complete read |  |
| N5 scene graph, math, buffers | 60 | 18386 | measured | complete read; the ported math library ieee754.cpp by function list | X-N29, X004, X005, X065, X069 |
| N6 animation and skinning | 14 | 4129 | candidate | complete read | X013 |
| N7 renderer plan and submit | 51 | 25478 | measured | profiles + complete read of the frame, shadow, target, compute, database, material, output, program, resource, pipeline and plan files | X-N14, X-N22, X-N25, X002, X003, X012, X059, X063, X064, X066, X067, X068 |
| N8 renderer LOD, shadows, probes, post | 24 | 7282 | measured | complete read of the page atlas, page pool, GPU page manager, TRAA, post effects, LOD selection, instanced LOD, probe capture, volume and schedule | X-N12, X019, X032 |
| N9 shader build | 28 | 10019 | measured | complete read; build time measured in an isolated C++ probe | X033 |
| N10 world kernels (tiles, fluids, cells, physics sync) | 26 | 4683 | candidate | complete read of every kernel; callers checked in code | X025 |
| N11 engine assets and inspect | 14 | 3388 | measured | start profile + complete read + probe | X016, X017 |
| N12 native WebGPU bindings and frame stream | 33 | 18261 | candidate | complete read of all files except small headers | X-N11, X-N13, X027, X028, X029, X030, X034, X035, X036, X037, X038, X081, X082, X083 |
| N13 native physics bindings | 2 | 1682 | source-reviewed | complete read of native_bindings.cpp (1,381 lines) |  |
| N14 audio host | 18 | 6698 | source-reviewed | complete read | X-N07 |
| N15 platform, input, UI overlay | 22 | 6730 | already shipped/active | complete read, with crash and telemetry files |  |
| N16 canvas, workers, net, fs, storage, async | 32 | 13663 | candidate | complete read, with storage, workers and the file watcher | X-N17, X018, X045, X046, X084 |
| N17 raytracing, video, metahuman host | 18 | 9883 | rejected/parked | complete read of the three ray tracing back ends; only conformance scenes reach them | X-N09 |
| N18 runtime shell | 48 | 10697 | candidate | complete read of runtime.cpp (4,663 lines); headers read where a caller needed them | X-N16, X008, X041, X042, X043, X044 |
| P1 physics simulation and hosts | 12 | 5317 | already shipped/active | complete read of simulation, hosts and plugin; PRD-191 |  |
| P2 physics nodes | 17 | 4450 | measured | bodies, areas, vehicle, buoyancy, fluid force, navigation agent, scatter colliders and snow binding read; two isolated Rapier probes | X-N03, X-N18, X026, X040 |
| T1 three-native web back end | 21 | 11418 | measured | complete read of 12 source files (browser back end, renderer, TSL, views, Wasm runtime, attribute sync); generated files by class sweep | X-N05 |
| T2 three-native facades and addons | 46 | 9598 | measured | complete read of the facade, add-ons and uniform code; one isolated probe of the shipped uniform module | X-N19, X022, X047, X048 |
| U1 UI and input | 24 | 6847 | source-reviewed | complete read of the UI package, core React renderer, input, pointer and state files |  |
| Z facade | 10 | 17 | source-reviewed | complete |  |
