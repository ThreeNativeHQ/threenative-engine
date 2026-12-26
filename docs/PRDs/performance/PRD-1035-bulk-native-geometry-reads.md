# PRD-1035: bulk native geometry reads and indexed merging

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

### Phase 2 — qualify the engine change

- [x] Run all twelve existing geometry edge cases on both arms, including expanded controls. proof: standalone build of `geometry_edges_test.cpp`, 12/12 on both; ASan/UBSan 12/12 on the candidate (LeakSanitizer unavailable under sandbox ptrace).
- [ ] Refresh native coverage using the exact candidate and verify the full native suite. proof: `pnpm --filter @threenative/runtime-native native:coverage`.
- [ ] Measure the equivalent production game load on a real graphics adapter, with matched assets. proof: existing packed-game playtest and loading report on both arms.

## Acceptance criteria

- [x] Both component benchmarks improve beyond the baseline noise in at least four of five pairs, with matching checksums. proof: `benchmark/geometry-cpu/results-2026-12-26.json`.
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

## Reproduce

From this repository root, use `bash benchmark/geometry-cpu/run.sh b994567a /tmp/geometry-results 3`
with a free logical CPU number and a fresh output directory. This compiles actual baseline and
candidate geometry translation units plus identical current supporting engine sources and
records both binary hashes, compiler, load and per-iteration checksums. The checked-in raw
receipt is [here](../../../benchmark/geometry-cpu/results-2026-12-26.json).

## Blocked on

- Cloud environment has no hardware GPU or full native build toolchain. Full native coverage and
  matched real-game browser/desktop testing require the existing qualified hardware/build host.
