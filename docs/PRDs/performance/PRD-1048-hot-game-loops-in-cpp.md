# PRD-1048 — Hot game loops run in C++

Status: PARTIAL

## Problem

A DevTools profile of a full battle game (169 soldiers, RTX 2080, Wasm engine) shows 53% of the main thread in game code.
Most of it is generic work that each game writes again in JavaScript, or many small calls into the engine.

| Hotspot in the consumer | Share of game time | Cause |
| --- | --- | --- |
| Line of sight between soldiers | 7.5%, plus 3% ground heights | JavaScript walks blockers and terrain, four samples per metre |
| World positions of limbs and passengers | 5 to 7% | 76 engine calls per tick, one per object |
| Smoke, fire and flash sprites | 5% | JavaScript builds and sorts matrices, then the engine copies them |
| `InstancedBatch.uploadAt` | 1.4% for one call per tank | The `updateRanges` proxy runs `JSON.stringify` and `JSON.parse` on each access |
| Several scatter fields in one frame | 2.6% | Each field builds at least one tile per update, so every game staggers them by hand |

Percentages come from one CPU profile with the profiler on. They rank the work. They are not frame times.

## Rule

The owner's rule for this PRD: work that helps every game goes into the engine and runs in C++. The same kernel serves
the Wasm and the native engine. Plain three.js keeps a small TypeScript path with the same results. Decisions of one
game stay in that game.

### Phase 1 — Queue an instance range in one call

- [x] `InstancedBatch.uploadAt` and `uploadPrefix` queue their range through one C++ call. Adjacent and overlapping ranges merge there.
- [x] The public `updateRanges` behavior does not change.

### Phase 2 — Read many world positions in one call

- [x] `worldPositions(objects).read()` updates each parent chain once and returns packed XYZ.

### Phase 3 — Sprites that face the camera

- [x] `SpriteBatch3D` takes plain numbers. C++ builds the matrices, picks the atlas cell, sorts far to near and queues the upload.

### Phase 4 — Sight over ground and blockers

- [x] `SightField` holds static boxes in groups and samples live `PlaneGeometry` ground. One call answers one line.
- [ ] The answer equals the previous JavaScript of the consumer for 100,000 random lines on its real map.

### Phase 5 — Scatter fields take turns

- [x] `ScatterField3D.inTurns(groups)` updates one field of each group per frame.

### Also in this PR

Three commits that a consumer already ships and that `develop` did not have:

- [x] The `lensFlare` option of `WorldEnvironment` (PRD-667), from the local branch `build/369-lens-flare`.
- [x] After a camera cut, only the maps in the picture grow at once (`ddf6931a5c`, left out of #1065).

### Review before the merge (2026-12-29)

- [x] A sprite batch above 65,535 sprites keeps its order. The sort counted in 16 bits, so the count wrapped. Red, then green, in C++ and in TypeScript with 70,000 sprites.
- [x] The `native_engine_update_scaling` failure is not from this PR. Without the PR it is 40.3x and 28.2x, with the PR 28.2x and 26.7x. The limit is 18x. The test has the label `tn-perf` and is an open performance target of the engine.
- [x] The web engine stays in its size budget of 4,560,896 bytes. Load-time and once-per-frame files are now built for size: 4,531,962 bytes with the freeze report (PRD-459), before that 4,589,732.

## Acceptance criteria

- [ ] Each capability has a test that fails without it, a C++ test for its kernel, and a manifest entry.
- [ ] The consumer removes its own copies, and its test suite passes with the packed engine.
- [ ] A before and after measurement in the browser on the same graphics card shows less time in the consumer's update. Not proven: two undisturbed pairs contradict each other (10.2 to 9.1 ms, then 8.5 to 9.2 ms). Instructions per picture fall by 10%.
- [ ] A blind visual comparison finds no regression.
