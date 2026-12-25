# C++ / JS↔Wasm optimization map

Updated: 2026-12-24 20:13 -07:00. Audit base: `c8a7d69bd6`. Sole editor: the C++ bridge manager (`w4W:p1`).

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
| X008 | Native: UTF-8, base64 and data URL decoding without one JS string for each character | **selected**, not started | Manager, found by the survey | high / low | none yet |
| X001 | The camera cull walks what hangs from the camera a second time | **in progress**, waits for review | Manager, found by the survey | quick win / one line | `perf/camera-cull-one-walk`, not committed, no PR |
| P1 | CPU profile of real kits on web and native | **profiling** | Manager | next / low | none |
| X | Exhaustive survey of every engine subsystem and language boundary | **survey closed**: 37 rows, see [Survey](#survey-x) | `cpp-bridge-full-map` | discovery only | `audit/cpp-bridge-full-map` |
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
- [ ] Core test suite.
- [ ] Independent review.
- [ ] Before and after in a first-person game.
- [ ] Integrated.

## Survey X

By `cpp-bridge-full-map`, 36 of 36 areas have a disposition. "Measured" here means an isolated probe or a profile share, not a whole-frame gain. The rows below are its evidence, and I verified only the rows that have their own section.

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
| X006, X025 | Same as A1 and M4 | | duplicate |
| X-D01, X-D02 | Strata buffer writes, `ctx.raycast` | | owned by PRD-891 and PRD-764 |
| X018, X023, X024, X-N01 to X-N08 | Ten leads and one group of small items | | rejected by the survey |

Not covered by the survey: phones, a heap profile of the Strata walk, and MetaHuman play.

## P1: CPU profiles of real kits

- **Done, existing records (Astra):** one current profile covers a kit path, the Strata forest walk of 2026-12-15 on browser WebGPU. The five largest engine JS functions together take 2.2% of busy time. The largest, `CellPlacements.addPlacements` (`packages/core/src/world-cell-placements.ts`), takes 0.83% on 25 samples. PRD-882 owns that path.
- **Lead used:** `PositionalAudio.sync` and its caller took 2.8% of 11 s of Omaha play on native. This became A1.
- **Load profiles, 2026-12-24:** collectathon, rts and open-world on the Debian laptop, with a Wasm pair built from this exact source (stamp `4210f5d994f4`). Collectathon gave L1. In rts, 36 to 45% of the busy load time is the kit's own ground painting in JS. In open-world no JS function exceeds 3.6%.
- **Open:** the shooter load bench timed out after 180 s, cause unknown.
- **Running:** play profiles of the same four kits.
- [x] Wasm pair built from the audit source on the laptop.
- [ ] Load profiles: 3 of 4 done, shooter open.
- [ ] Play profiles.
- [ ] Ranked list by self time.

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
- Opus 5.6, high effort, `cpp-bridge-full-map` (`w4W:p3`), branch `audit/cpp-bridge-full-map`: the survey is closed. Its evidence is in its task folder (`new-findings.md`, `coverage.md`).

Raw proofs, receipts and the review text stay outside git in the campaign task folder (`proofs/`, `receipts/`, `astra/findings.md`).
