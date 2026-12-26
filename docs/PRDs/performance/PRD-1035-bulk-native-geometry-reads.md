# PRD-1035: bulk native geometry reads, indexed merging and material groups

Status: PARTIAL — portable CPU component evidence complete; full engine qualification open.

**Priority:** P2 — reduce CPU work when large models and world chunks assemble geometry.

## Problem

The shared C++ engine reads every scalar through its generic element accessor when extracting
an attribute's raw array or assembling indexed geometry. Bounds have already been established
for these loops. In a component benchmark with twelve 32,768-vertex meshes, this was an
expensive part of their geometry assembly; the same code builds into the native and Wasm
engines. This is a load/assembly lever, not evidence of a per-frame rendering bottleneck.

### Phase 1 — measure and remove redundant per-element work

- [x] Measure two actual engine methods with three baseline repeats and five alternating pairs. proof: `bash benchmark/geometry-cpu/run.sh b994567a /tmp/geometry-results 3`; see receipt below.
- [x] Extract raw numbers in a single typed loop while preserving entire backing storage, scalar semantics, signed zero, non-finite values and a deferred read's write-count behavior. proof: `geometry_edges_test floats_match_components`; baseline and candidate green.
- [x] Read regular unsigned indexed mesh data in the same bulk loop while preserving active count, offset and normalized or interleaved fallback behavior. proof: `geometry_edges_test merge_from`; baseline and candidate green.

- [x] Bulk-copy regular index windows on material-group view rebuilds; preserve draw clipping, index-width selection, cache invalidation and unusual layouts. proof: five alternating paired runs at each of two sizes, full checksums identical; expanded `merge_from` controls.

- [x] Build the raycast triangle BVH with grouped XYZ reads and one cached split key per triangle per partition. proof: three mesh sizes, complete tree checksums and existing binary64 raycast suite on both arms.

- [x] Remove per-plane dot-call overhead from camera and shadow visibility tests, and use local box-test scratch. proof: six paired workloads, exact visibility checksums, 17 camera scenes and scalar edge oracle on both arms.

- [x] Remove per-box allocation and out-of-line corner calls in world-space bound transforms. proof: three paired workloads, exact corner checksums and 2,560 scalar-reference transforms.

- [x] Borrow material graph roots in per-draw uniform binding without shared-pointer copies. proof: four paired material workloads, exact values, existing shader uniform tests and expanded slot-order controls.

- [x] Keep clean top-level projected-cull spans during large scene hierarchy edits, with fresh-walk oracle. proof: 5,000-mesh churn/reparent/two-camera test and paired 10k-mesh benchmarks.
- [x] Expose initial geometry allocation reasons and compile-versus-other-sync provenance to existing debug counters. proof: real pinned Dawn Null backend counter fixture; no upload savings claim.

### Phase 2 — qualify the engine change

- [x] Run all thirteen geometry edge cases on both arms, including expanded controls. proof: standalone build of `geometry_edges_test.cpp`, 13/13 on both; ASan/UBSan 13/13 on the candidate (LeakSanitizer unavailable under sandbox ptrace).
- [ ] Refresh native coverage using the exact candidate and verify the full native suite. proof: `pnpm --filter @threenative/runtime-native native:coverage`.
- [ ] Measure the equivalent production game load on a real graphics adapter, with matched assets. proof: existing packed-game playtest and loading report on both arms.

## Acceptance criteria

- [x] All retained component benchmarks improve beyond the baseline noise in at least four of five pairs, with matching checksums. proof: `benchmark/geometry-cpu/results-2026-12-26.json`.
- [ ] Confirm full product correctness and no material regression on the matched real game. proof: full native qualification, browser playtest and matched load report.

## Results

Baseline: `b994567a0706433c0da6569a59572156e19e7771`, GCC 14.2, Linux cloud CPU
(Intel Xeon Platinum 8573C), one logical CPU, `-O3 -ffp-contract=off`. The first two iterations
of each process warm up and are excluded from medians. Full output checksum is computed outside
the timed region; no GPU or browser engine participates.

| Workload | Baseline median (ms) | Candidate median (ms) | Baseline noise (ms) | Pairs won |
| --- | ---: | ---: | ---: | ---: |
| Raw reads, 2,359,296 scalar values | 41.399 | 11.238 | 3.650 | 5/5 |
| Indexed merge, 12 meshes | 65.124 | 32.476 | 4.728 | 5/5 |

These are medians of the five per-process medians (eight measured iterations per process).
All 80 timed output signatures match across the corresponding arms. Each merge also hashes
the resulting positions, outside the timer. No GPU FPS, visual equivalence or mobile timing
claim. The normal coverage record still refers to the previous source tree and must not be
restamped without real measurement.

### Follow-up: material-group view rebuilds

The renderer calls `BufferGeometry::groupViews` from `RenderDatabase::projectGroups` when a mesh
uses multiple materials. On a cache miss it used a generic checked read for each index. The follow-up
copies ordinary U16/U32 index windows directly, retaining the original conversion for all other layouts.
The existing cache and width-selection rules have not changed.

Against the first published PR commit `adc1dede9f775f0b7adb2805b4e2769a069f7294`, the same portable
host benchmark rebuilt six groups per mesh across twelve meshes. Three A/A processes, five alternating
pairs, sixteen measurements per process, two warmups excluded:

| Vertices per mesh | Baseline median (ms) | Candidate median (ms) | A/A noise (ms) | Pairs won |
| ---: | ---: | ---: | ---: | ---: |
| 4,096 | 8.449 | 0.465 | 1.151 | 5/5 |
| 32,768 | 64.429 | 5.116 | 2.185 | 5/5 |

Speedups are 18.18× and 12.59× respectively, with all 160 corresponding timed output signatures
identical. These represent forced cache rebuilds, not recurring steady-state draw cost. Direct
float transform/normal batching was also explored, then rejected because the smaller workload's gain
did not consistently exceed noise and large position transforms failed the final four-of-five bar.
It is not part of the candidate.

Reproducer: `bash benchmark/geometry-cpu/run-extra.sh /tmp/geometry-groups 3`. The raw receipt is
[here](../../../benchmark/geometry-cpu/results-groups-2026-12-26.json).

### Follow-up: triangle BVH build

First picks of imported geometry construct a triangle acceleration tree. The builder read three
components separately and recalculated the same triangle center on every partition comparison.
Use the existing grouped XYZ reader, then calculate the split-axis center once per triangle per
partition. The key is exactly the previous arithmetic, including the NaN mapping, and the tree
still uses the same partitioning comparator.

Portable GCC benchmark against `a334b38be45e53aad0dccfbe30500ffaab12af82`, grid terrain,
three A/A and five alternating pairs, 24 measured builds per process, two warmups excluded:

| Grid triangles | Baseline median (ms) | Candidate median (ms) | A/A noise (ms) | Pairs won |
| ---: | ---: | ---: | ---: | ---: |
| 2,048 | 1.511 | 0.803 | 0.165 | 5/5 |
| 8,192 | 6.725 | 4.706 | 1.109 | 5/5 |
| 32,768 | 29.417 | 19.918 | 2.741 | 5/5 |

All 360 paired measurements have identical full tree checksums (node bounds, ranges, links,
and triangle order). The earlier noisy 2,048-triangle screening round won only 3/5 beyond noise;
the 32,768-triangle round won 5/5. Retained both rather than dropping the unfavorable observation.
The existing raycaster/LOD tests pass on both arms: 107 reference rays, 2,048 accelerated versus
brute-force rays, 72 LOD cases, direct reads, edge bounds, and invalidation, zero differences.
This is tree construction speed, not measured per-ray or gameplay FPS.

Reproducer: `bash benchmark/geometry-cpu/run-bvh.sh /tmp/geometry-bvh 3`.
[Final paired rows](../../../benchmark/geometry-cpu/results-bvh-2026-12-26.json),
[screening rows](../../../benchmark/geometry-cpu/results-bvh-screen-2026-12-26.json),
and [raycast suite log](../../../benchmark/geometry-cpu/raycast-oracle-2026-12-26.txt).

### Follow-up: per-frame frustum and plane tests

The StressLab Extended diagnostic in PRD-978 attributes significant frame cost to scene projection
and shadow caster planning. Both use plane-distance tests for camera and light frusta; this is a
shared per-frame path. `Plane::distanceToPoint` delegated to an out-of-line vector dot method
even within tight frustum loops. Keep the identical ordered multiply/add expression in the same
translation unit so that it can inline. Make the box test's scratch local instead of shared.

Against `e696191a4578849f8780e1472fe31a3a30de9d84`, 3 A/A and 5 alternating pairs,
16 iterations per process, 100 camera sweeps per iteration; medians below are per sweep.
Each sweep changes a plane constant. Every verdict, not just the final sweep, is checksummed.

| Workload | Baseline (ms) | Candidate (ms) | Speedup |
| --- | ---: | ---: | ---: |
| 1,000 spheres + boxes + points | 0.05635 | 0.02063 | 2.73× |
| 4,000 spheres + boxes + points | 0.34380 | 0.20052 | 1.71× |
| 16,000 spheres + boxes + points | 1.52516 | 1.12991 | 1.35× |
| 4,000 spheres only | 0.08512 | 0.02160 | 3.94× |
| 4,000 boxes only | 0.14872 | 0.07950 | 1.87× |
| 4,000 points only | 0.08636 | 0.02117 | 4.08× |

All six workloads won five of five pairs beyond A/A noise; 480 paired checksums match.
The camera-cull suite passed both arms: 17 reference scenes plus 32,768 distance checks and
4,608 visibility decisions, including signed zero, infinities, NaNs and boundary points.
No cull thresholds or shadow quality change. Attempts to avoid unchanged transform copies
were rejected (0–2 of 5 wins across four workloads); no transform change retained.
StressLab hardware was unavailable; these are component timings and cannot establish whole-frame FPS.

Reproducer: `bash benchmark/geometry-cpu/run-cull.sh /tmp/frustum-results 3`.
[Raw timing and checksum rows](../../../benchmark/geometry-cpu/results-cull-2026-12-26.json).

### Follow-up: world-space box transforms

`Box3::applyMatrix4` is shared by world bounds, scene projection, picking and shadow fallback
paths. It allocated a temporary vector of eight transformed corners and called out-of-line
vector math for each corner. Transform and accumulate the same eight corners directly in
the same binary order with identical perspective division and JS-style extrema. No affine
approximation or changed bounds are admitted.

Against `338ad73dce64e8fe334bb8654f2f40da80b57f3b`: 3 A/A, 5 alternating A/B pairs,
16 measurement iterations, 32 moving-box sweeps per iteration. All 240 paired checksums match.

| Boxes per sweep | Before (ms) | After (ms) | Speedup | Pairs beyond noise |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0.1503 | 0.0994 | 1.51× | 4/5 |
| 4,000 | 0.6270 | 0.4072 | 1.54× | 5/5 |
| 16,000 | 2.5432 | 1.6821 | 1.51× | 5/5 |

Existing 17-scene camera-cull suite plus 2,560 transforms comparing the actual prior eight-corner
form passed on both arms (identity, affine, projective, singular, nonfinite, empty, signed zero).
Component result only: actual StressLab frame impact remains unmeasured.

Reproducer: `bash benchmark/geometry-cpu/run-box.sh /tmp/box-results 3`.
[Raw rows](../../../benchmark/geometry-cpu/results-box-2026-12-26.json).

### Follow-up: shared-pointer-free material uniform root walks

Every node-material binding walked 20 fixed graph slots by first copying their shared pointers.
Read-only uniform binding now borrows the material slots directly, including the same custom MRT
order; generic graph-walk callers retain their prior snapshot semantics. The fixed slot order
is centralized, and every value is still read live. Conflict and collision checks are unchanged.

Baseline `be4c0dbb82df97e3499d121c1f09a2230550d199`; 3 A/A, 5 alternating pairs, 64 iterations
of 16 complete draw sweeps per process. A material with nodes has one uniform (simple) or five
(rich), and 25% of materials have no node graphs; each draw resolves nine fields.

| Materials / graph load | Baseline (ms) | Candidate (ms) | Speedup | Pairs beyond noise |
| --- | ---: | ---: | ---: | ---: |
| 128 simple | 0.01239 | 0.01082 | 1.15× | 4/5 |
| 1,000 simple | 0.09883 | 0.08126 | 1.22× | 5/5 |
| 1,000 rich | 0.18844 | 0.16328 | 1.15× | 5/5 |
| 4,000 rich | 0.82202 | 0.72291 | 1.14× | 5/5 |

Every one of 1,280 paired output hashes matches. The 24-iteration screening round was
inconclusive for 1,000 simple draws (1/5); retained separately. The confirmation used the same
binaries with more observations, not a changed workload or relaxed threshold. Existing
material uniform suite tests include graph-slot order, live mutation, conflict and shadow field
identity. This is CPU binding work in isolation, not measured frame time.

Reproducer: `bash benchmark/geometry-cpu/run-uniform.sh /tmp/uniform-results 3`.
[Confirmation](../../../benchmark/geometry-cpu/results-uniform-2026-12-26.json) and
[screening](../../../benchmark/geometry-cpu/results-uniform-screen-2026-12-26.json).

### Omaha Beach spike follow-up (#1036)

The [research report](https://github.com/ThreeNativeHQ/threenative-engine/pull/1036) identifies
startup allocation/write-buffer work, hierarchy rebuilds on settlement entry, and recurring
projection/prepare work. The private campaign and RTX host were not available in this environment.

1. Initial geometry copy attribution: successful allocation copies and source bytes are split into
   new cache misses, usage widening, resize and explicit release recreation, with exclusive precedence
   release > resize > widen > new. A release already removed by sweep is a new miss. Explicit
   compilation preflight is separated from other sync calls, which may include storage preparation
   and shadow work. Existing debug counters deliver the numbers without sampling the steady-state
   hit path. Real pinned Dawn Null backend fixture validates 4 allocations (96 payload bytes),
   no count for a steady sync, correct reason bytes and origin, and no debug-disabled increment.
   This is instrumentation only. It does not identify duplicate content or actual first visible frame.
   Do not change the 128 KiB native initial upload chunk or share GPU buffers until the real campaign
   inventory establishes sufficient avoidable bytes.
2. Streaming hierarchy: the projected cull flat walk now reuses only unchanged direct-child spans
   on large trees (4,096 entries or more), keyed by object identity, subtree revision, camera and
   ancestry. It preserves order, rebases subtree-end indices, discards prior raw geometry/position
   lookup state, and rebuilds changed branches. The small-scene full-walk path remains. Existing
   debug counters expose rebuilt and reused node counts. The 5,000-mesh, 80-frame oracle compares
   against a new full walk on every frame, covering node removal/free, reparenting, visibility,
   two cameras and camera attachment. It confirms actual reuse occurred. Renderer draw ownership is unchanged.

Against `fe9cde59254eec27a9a2f2f3a84a4ff8b2acf44a`: actual projected-cull apply with 100
groups, three A/A and five alternating pairs per row, each process 32 timed iterations of
32 applies; creation and mutation outside the timer, cull results and all visibility states
hashed. Debug off; ordinary cloud CPU:

| Mesh count / transient edits per application | Before (ms) | After (ms) | Pairs beyond noise |
| --- | ---: | ---: | ---: |
| 2,000 / 1 (small control) | 0.06987 | 0.07160 | 0/5 |
| 10,000 / 1 | 0.48929 | 0.42729 | 5/5 |
| 10,000 / 25 | 0.48957 | 0.44964 | 4/5 |
| 10,000 / 0 (stable control) | 0.36258 | 0.36477 | 0/5 |

The two large churn cohorts save 0.062 and 0.040 ms per application. All 640 paired hashes match.
Controls have no demonstrated improvement; their median changes fall inside measured A/A noise,
though the stable-control baseline noise is large. The earlier threshold-free screen is retained
and its small control was inconclusive. This is an isolated cull path, not campaign settlement p99,
and not the complete scene or draw preparation cost.

Reproducer: `bash benchmark/geometry-cpu/run-streaming-cull.sh /tmp/streaming-cull 3`.
[Paired rows](../../../benchmark/geometry-cpu/results-streaming-cull-2026-12-26.json),
[threshold-free screen](../../../benchmark/geometry-cpu/results-streaming-cull-screen-2026-12-26.json).
3. Shadow-light inventory under hierarchy churn: cache immediate-child results keyed by
   stable object id and subtree revision, sharing the last root across render databases as before.
   Preserve exact supported light set and traversal order, even for hidden nodes; visibility and layers
   remain live in the caller. Large flat roots and small trees use full walks. In the locked-CPU
   10,000-node / 100-branch synthetic fixture with 20 point lights, one edit per frame reduced
   light-inventory median 0.0590 ms → 0.00110 ms (98.1%, 5/5 pairs beyond A/A noise).
   25 edits: 0.0643 → 0.0116 ms (81.9%, 5/5). Small/flat/steady controls are within measured
   A/A noise; no improvement claimed for them. All 800 paired checksums match, and the ordered
   full-tree oracle and red/green traversal counter cover all five supported types, unsupported Light, hidden nodes, reparenting,
   detach/destroy, replacement, root switching and sibling reorder. These are component CPU
   measures; no campaign frame-time or appearance result.
   Reproduce: `bash benchmark/geometry-cpu/run-light-walk.sh /tmp/light-walk-results 3`.
   [Raw paired observations](../../../benchmark/geometry-cpu/results-light-walk-2026-12-26.json).

4. Repeated GPU geometry-handle lookup: the old 256-slot cache hashes allocator addresses,
   even when thousands of stores recur in several passes. Index by never-reused store id and grow
   the direct table from 256 to at most 16,384 slots with resident entry count. Invalidation, usage
   widening, upload version and sweep semantics remain unchanged. Store identity also prevents a
   new untracked store at a reused address from receiving the dead store's GPU handle. Real Dawn
   Null backend: that regression fails on baseline and passes on candidate, with collision,
   resize/release, growth to 1,025 entries, removal and existing allocation telemetry controls green.
   Three passes per frame, 64 repetitions per observation, 32 observations per process, three A/A
   processes and five alternating pairs; 1,120 matching handle checksums, no steady uploads.
   CPU lookup only: measured by actual cache sync, excluding creation, not campaign FPS.

   | Stores / visitation | Before (ms) | After (ms) | Pairs beyond A/A noise |
   | --- | ---: | ---: | ---: |
   | 64 / sequential (small control) | 0.001259 | 0.001313 | 1/5 |
   | 256 / sequential | 0.008132 | 0.006474 | 5/5 |
   | 1,024 / sequential | 0.059483 | 0.031405 | 4/5 |
   | 4,096 / sequential (noisy) | 0.229516 | 0.197006 | 2/5 |
   | 1,024 / shuffled (noisy) | 0.058428 | 0.037214 | 3/5 |
   | 4,096 / shuffled | 0.349914 | 0.247400 | 5/5 |
   | 8,192 / shuffled | 1.126416 | 0.836896 | 5/5 |

   Four cohorts clear the paired bar; two are inconclusive and the small control differs by
   about 0.054 microseconds. The larger 4,096-slot fixed-table screen regressed at 8,192 stores,
   motivating bounded adaptive growth. Memory is 4 KiB initially and at most 256 KiB per
   shared geometry cache on this 64-bit build, excluding map entries. GPU data/quality unchanged.
   Reproduce: `bash benchmark/geometry-cpu/run-geometry-cache.sh /tmp/geometry-cache-results 3 /path/to/pinned-dawn`.
   [Raw paired observations](../../../benchmark/geometry-cpu/results-geometry-cache-2026-12-26.json).
   Compact draw sorting was screened separately. The candidate had small-cohort regression or
   inconsistent gains beyond noise, so the original draw ordering implementation remains unchanged.

5. A draw whose program reads authored material uniforms in both vertex and fragment stages
   now walks the live graph once, sharing the bound values while still writing each stage's
   own offsets and keeping conflict and type checks. The one-stage writer is unchanged;
   no material data survives a draw. Used immediately adjacent in the primary draw and fast-quad
   paths, not across passes or callbacks. Portable test on the actual renderer helpers proves
   one fewer redundant conflict comparison (baseline 4, candidate 3), live edits, conflicts,
   both one-stage orders, missing fields, untouched padding and type rejection. Production
   renderer TU syntax checked on the pinned Dawn headers.

   | Draws / stage contents | Before (ms) | After (ms) | Pairs beyond noise | Repeat before → after (ms) / pairs |
   | --- | ---: | ---: | ---: | ---: |
   | 64 / fragment only | 0.003536 | 0.003354 | 0/5 | 0.003935 → 0.004278 / 1/5 |
   | 1,000 / fragment only | 0.079881 | 0.067597 | 4/5 | 0.069187 → 0.062614 / 0/5 |
   | 1,000 / both | 0.122355 | 0.087520 | 5/5 | 0.118503 → 0.092383 / 5/5 |
   | 4,000 / both | 0.472836 | 0.409155 | 3/5 | 0.413563 → 0.345342 / 4/5 |
   | 4,000 / richer both | 0.939178 | 0.736552 | 1/5 | 0.896502 → 0.664031 / 2/5 |

   The 1,000-draw two-stage lane saves 22–28% in two independent runs, both 5/5 beyond
   A/A spread. Large lanes directionally improve but are noisy; do not claim those as stable
   gains. Single-stage controls do not establish a gain or regression; the original fragment-only
   writer was restored after the first refactoring screen regressed it. Each final run uses the
   same binaries, three A/A processes and five alternating pairs per row; 1,600 matching paired
   output hashes combined. This measures uniform CPU binding, excluding actual draw/GPU execution.
   Reproduce: `bash benchmark/geometry-cpu/run-node-stages.sh /tmp/node-stages 3 /path/to/pinned-dawn`.
   [Final observations](../../../benchmark/geometry-cpu/results-node-stages-2026-12-26.json),
   [repeat](../../../benchmark/geometry-cpu/results-node-stages-repeat-2026-12-26.json),
   [rejected factored one-stage writer screen](../../../benchmark/geometry-cpu/results-node-stages-screen-2026-12-26.json).

6. Geometry resolution during draw preparation and encode: reuse the read-only identity slots
   already populated by sync rather than hash the store pointer again. Only the immutable id
   is read from the store; allocation metadata is read from the published cache. The fallback
   map now also checks identity. The old path returned a dead buffer for a fresh unsynced
   store at a reused address, and replacement cleared the newly set scalar/size metadata.
   Actual Dawn Null red/green proves both; collision, resize, eviction and frame-snapshot
   regressions ensure encode never reads the live mutable size. The renderer thread already
   joins before the next prepare; no encode writes or new cache allocations.

   | Stores / visitation | Before (ms) | After (ms) | Pairs beyond noise |
   | --- | ---: | ---: | ---: |
   | 64 / sequential | 0.000882 | 0.000764 | 5/5 |
   | 256 / sequential | 0.004344 | 0.003753 | 4/5 |
   | 1,024 / sequential | 0.033108 | 0.016348 | 5/5 |
   | 4,096 / sequential | 0.121429 | 0.093844 | 5/5 |
   | 1,024 / shuffled | 0.037613 | 0.019337 | 5/5 |
   | 4,096 / shuffled | 0.153590 | 0.133994 | 3/5 |
   | 8,192 / shuffled | 0.437078 | 0.339693 | 5/5 |

   Three passes, 64 repeats per sample, 32 samples per process, 3 A/A and 5 alternating
   pairs. All 1,120 paired hashes of resolved handle, byte length and scalar match;
   no uploads during timing. 4,096 shuffled is noisy; the other six clear the pair bar.
   This is read-only cache lookup CPU time (Dawn Null), not actual draw encode or frame FPS.
   Reproduce: `bash benchmark/geometry-cpu/run-resolved-cache.sh /tmp/resolved-cache 3 /path/to/pinned-dawn`.
   [Raw observations](../../../benchmark/geometry-cpu/results-resolved-cache-2026-12-26.json).

7. Pipeline instance step mask: iterate the usually sparse per-instance custom attributes first.
   Regular custom attributes (tangent, secondary UV, etc.) cannot set any slot bit. No caching or
   layout change; all matching shader slots still receive their bit, including duplicate names.
   Actual renderer helper oracle on both arms: 64 generated masks, including missing names, duplicate
   entries, mixed per-instance flags, and bit 63 with larger layouts. Paired CPU benchmark with
   32 draws-loop repeats per observation, 32 observations, 3 A/A and 5 alternating A/B processes.

   | Draws / shader and custom attributes | Before (ms) | After (ms) | Pairs beyond noise |
   | --- | ---: | ---: | ---: |
   | 64 / no custom | 0.000475 | 0.000053 | 5/5 |
   | 1,000 / no custom | 0.008670 | 0.000872 | 5/5 |
   | 1,000 / regular custom | 0.027699 | 0.003183 | 5/5 |
   | 4,000 / regular custom | 0.113738 | 0.019024 | 5/5 |
   | 4,000 / sparse instanced custom | 0.119925 | 0.027148 | 5/5 |
   | 4,000 / mixed custom | 0.188001 | 0.069859 | 5/5 |
   | 4,000 / three slots, regular custom | 0.037200 | 0.019338 | 5/5 |
   | 4,000 / three slots, all custom instanced | 0.039802 | 0.040798 | 0/5 |
   | 4,000 / dense all-instanced stress control | 0.497962 | 0.510309 | 0/5 |

   1,440 identical paired mask hashes. The all-instanced controls are within A/A noise;
   no gain or meaningful regression established there. Actual renderer component only, not
   pipeline creation, frame time or GPU performance. Reproduce:
   `bash benchmark/geometry-cpu/run-instance-mask.sh /tmp/instance-mask 3 /path/to/pinned-dawn`.
   [Raw observations](../../../benchmark/geometry-cpu/results-instance-mask-2026-12-26.json).

- [x] Native x86 SSE2 bounding-box scan (proof: ordered_float_bounds and paired-bounds-simd.py): compare the three float axes at once, with scalar
  tail, exact ties (including signed zero), and non-finite fallback. AABB construction is used
  in both geometry box and sphere creation. The fourth lane is masked and the final vertex is
  scalar, preventing an overread or interpretation of padding. Other architectures keep the
  existing scalar implementation. An ordered scalar oracle covers 120 stride/count/edge cases
  and non-finite positions, signed zero, read-only operation and partial tails. All 13 geometry
  cases pass baseline/candidate and candidate ASan/UBSan (leak detection disabled).

  | Vertices / stride / method | Before (ms) | After (ms) | Pairs beyond noise |
  | --- | ---: | ---: | ---: |
  | 8 / 3 / box | 0.0000605 | 0.0000470 | 4/5 |
  | 4,096 / 3 / box | 0.011696 | 0.003141 | 5/5 |
  | 65,536 / 3 / box | 0.188077 | 0.061663 | 5/5 |
  | 262,144 / 3 / box | 0.818659 | 0.248147 | 5/5 |
  | 65,536 / 4 / box | 0.379500 | 0.108861 | 4/5 |
  | 4,096 / 3 / sphere | 0.019513 | 0.011285 | 0/5 |
  | 65,536 / 3 / sphere | 0.330623 | 0.194223 | 5/5 |
  | 262,144 / 3 / sphere | 1.308218 | 0.776333 | 5/5 |
  | 4,096 / 3 / non-finite box | 0.073436 | 0.064541 | 5/5 |

  All 1,080 paired output digests match. Small sphere timings are inconclusive. Portable
  Linux x86 component benchmark only; the Wasm, ARM and hardware game results remain unmeasured.
  Reproduce: `bash benchmark/geometry-cpu/run-bounds-simd.sh /tmp/bounds-simd 3`.
  [Raw observations](../../../benchmark/geometry-cpu/results-bounds-simd-2026-12-26.json).
  Rejected additional per-row geometry-handle memoization and specialized matrix-column sync:
  steady selection did not reproducibly improve ordinary and mixed rows. A storage usage lookup
  cache also regressed larger workloads and is not shipped.

- [x] Specialize the glTF loader's interleaved accessor copy for common byte widths (proof:
  `bash benchmark/geometry-cpu/run-interleaved-assets.sh /tmp/interleaved-assets 3`).
  Quantized positions and normals are frequently six-byte records in padded buffers.
  Dispatch once per validated accessor rather than calling a variable-width memcpy for every
  item. Keep packed copy and arbitrary-width fallback; sparse overrides still follow the copy
  unchanged. No storage sharing, semantic conversion or upload scheduling changes.

  | Shipped asset / interleaved payload | Before (ms) | After (ms) | Pairs beyond noise |
  | --- | ---: | ---: | ---: |
  | Terrain fir-c-lod2, 12 accessors / 633,368 bytes | 0.420399 | 0.066588 | 5/5 |
  | Mannequin, 4 accessors / 91,464 bytes | 0.051212 | 0.007511 | 5/5 |

  These use the actual GLB buffer views, component widths, offsets and strides from the two
  checked-in assets, not generated vertex arrays. Identical 240 paired payload digests.
  The 3,072 exact width/stride/count/alignment/canary cases pass optimized and ASan/UBSan
  (leak detection disabled), and the loader plus native hierarchy test syntax compile against
  the locked cgltf 1.15 header. The oracle is also included in the normal hierarchy test;
  the full loader test and hardware launch remain open. This is only accessor-copy CPU cost
  (about 0.35 ms saved for the measured tree), not complete model-load time.
  [Raw observations](../../../benchmark/geometry-cpu/results-interleaved-assets-2026-12-26.json).

  Fresh real-clip screening rejected quaternion dot-angle caching despite synthetic gains:
  actual 195-track walk, jog, and idle mannequin clips failed to establish broad improvement.
  The x86 Matrix4 multiply screen also had a small/inconclusive aggregate win. Neither ships.

  The revised outdoor-game spike #1036 independently rejected first-use buffer content sharing,
  broader light-list reuse and another draw-decision cache on hardware. Its image throttle did
  not reduce queued bytes. Upload pacing is separately owned by #1039. Do not repeat these
  hypotheses without new evidence. Existing component gains above do not establish a frame-time win.

Remaining work: current hardware first-use trace; per-store content duplicate and use chronology;
actual settlement A/B; draw-plan miss counters and targeted reuse; image
staging only if the real trace warrants it. Keep other open PR owners' changes separate.

## Reproduce

From this repository root, use `bash benchmark/geometry-cpu/run.sh b994567a /tmp/geometry-results 3`
with a free logical CPU number and a fresh output directory. This compiles actual baseline and
candidate geometry translation units plus identical current supporting engine sources and
records both binary hashes, compiler, load and per-iteration checksums. The checked-in raw
receipt is [here](../../../benchmark/geometry-cpu/results-2026-12-26.json).

## Blocked on

- Cloud environment has no hardware GPU or full native build toolchain. Full native coverage and
  matched real-game browser/desktop testing require the existing qualified hardware/build host.
