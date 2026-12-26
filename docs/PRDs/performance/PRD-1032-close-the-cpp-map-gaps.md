# PRD-1032 — Close the gaps of the C++ map

**Status:** PARTIAL

**Goal:** each row of `docs/performance/cpp-js-wasm-map.md` says what the code on `develop` does, and each hole that the audit of 2026-12-25 found is fixed or closed with a number.

**Audit, 2026-12-25 (`e13f5a14fd`):** the added lines of the 136 commits that the map and its ledger name were compared with `develop`. The fixes are there. X026 is not, because it was taken back on purpose, but the map called it fixed. The holes below are the rest.

**Complexity:** 7

## Phases

### Phase 1: holes in the code

- [x] **X086.** A new JavaScript object can inherit the native pointer of a collected one at the same address, in the JSC engine (iOS) and in the QuickJS engine (Android rollback). The pointer dies with its object in both. proof: a red and green test for QuickJS, and one for the JSC C API that builds against `javascriptcoregtk-4.1` on Linux. Result: both red before and green after, 0 of 200,000 new objects get a stale pointer (`026f6e446e`, `a14b52a7ca`).
- [x] **X085.** The JSC engine sets a plain property without a descriptor object and without a JavaScript call where no setter can run. proof: the same Linux JSC test, with the time of 100,000 property sets before and after. Result: 208 ms to 69 ms, median of 5 pairs on a loaded host (`890258c6ae`).
- [x] **X-N32, X-N10, X099 rest, L1 rest, X009 rest, X008 rest.** The recorder queue has a limit. Shadow proxy parts read `geometry.groups` once. A new or teleported character does not get stuck on its first movement. A memo field named `__proto__` survives a round trip. A truncated HDR scanline is refused. Text decodes in blocks. proof: one red and green test for each. Result: all six tests are red before and green after (commits in the map, section "Audit after both waves"). The physics tests pass: 314, 1 skipped, and the web and native hosts agree on 300 worlds bit for bit.

- [x] **S-1, S-2** (found by the stress lab). A game that a test runner starts does not stand still at tick 0. A level-of-detail model with a virtual shadow does not end a native game. proof: one red and green test for each, and the stress lab starts. Result so far: both tests are red before and green after (`core-host-fetch.test.mjs`, ctest `native_engine_v8_scene`), 37 of 37 built V8 bridge tests pass, 5 did not run because their driver is not built. The lab starts with both fixes under the test runner on the NVIDIA card: 4 of 4 runs, 0 failures.

### Phase 2: holes in the proof

- [x] **Phones.** The counters of X027, X029, X041, X043, X044, X081 and X083 are read on the Android emulator, before and after. proof: the logcat lines, in this box. Result, 3 minutes on `threenative_api35`, `6c792c66a5` to `e13f5a14fd`: X027 2.05 to 1.05 clock reads a record, X029 599 to 1 textures, X041 20.7 to 16.9 handles an event, X043 the one read left the game thread, X044 181.6 to 2.3 ms of sweeps, X081 805 to 0 sleeps, X083 the same 1 MiB on both.
- [ ] **Games.** The kit scenarios of shooter, rts, open-world and squad-commander pass on the web, and shooter, rts and open-world run in the native player. proof: `packages/playtest` runs. Result on the Iris Xe: shooter 38 of 39, rts 9 of 10, open-world 18 of 19, squad-commander 11 of 12. Each kit fails only its frame time budget (23 to 38 ms at p95 on this chip). The three native runs of 60 s on the NVIDIA card had no game error. On the NVIDIA card with `develop` at `e13f5a14fd` (both waves, not this branch) rts, open-world and squad-commander pass their budget scenario. Shooter gives 17.49, 16.51 and 17.55 ms GPU time at p95 (limit 16.7), so it passes one of three runs. The build from before the map work gives 18.64 and 18.25 ms, so the map work did not cause it. With the code of this branch (engine of `cd43248660`) rts, open-world and squad-commander pass too (2.69, 5.24 and 3.67 ms GPU at p95). Shooter gives 16.0, 19.88 and 22.43 ms on a busy card at 840 to 1500 MHz. The GPU work is the same in all three versions: 115 pipelines with identical shader programs (WGSL hashes), 1920x1080, 142 to 160 draws, 405 000 to 413 000 triangles. So this branch does not cause it. Open: shooter is not reliably below 16.7 ms on this card, before the map work or after it.
- [x] **Numbers.** Load time of the shooter (X101, X102, X103), web time of A1 and O3, memory of a long open-world walk (heap samples), and play profiles of the kits that have none. A new hot spot becomes a new row with an end state. proof: the table in the map. Result: load 5,857 to 4,551 ms, O3 93 to 117 down to 6.6 to 7.5 ms, A1 below the noise on the web, the walk in S-8, profiles of all 35 kits. New rows S-12 (open lead), S-13 and S-14 (closed).
- [x] **S-4**: older Intel chips no longer crash on the first picture with 4x smoothing (`9d7f3446cf`). proof: `aux_targets_without_dynamic_rendering`, exit 139 on the old code, passes now; HD 620 laptop: the lab ran 602 s, 16,682 ticks, 0 faults, memory flat at 694 MB from minute 3.
- [x] **S-7**: the frame meter reads the heap at most once in 50 ms (`02cc80a8b6`). proof: `frame-budget-stages.spec.ts`, 60 reads on the old code, 12 now. In real profiles 2.8 to 4.8% became 0.1 to 0.4%.
- [x] **S-9**: one character that changes its distance level keeps the crowd on the GPU (`95f2366f64`). proof: `gpu_joint_plan_survives_unrelated_hierarchy_changes`, 5 checks fail on the old code, passes now with 5 neighbor tests; lab counters: 120 GPU boundaries (0 before), 3,003 visits (136,851 before).
- [ ] **S-8**: web memory while walking through new land (open-world kit, 30 simulated minutes: Wasm 61 to 153 MB, JS 20.8 to 35.2 MB). Find the owner, fix it if it is a leak. proof: a there-and-back walk that grows less than 5% after minute 5. Cause found and fixed in `2df6b5c184` (dropped characters stayed in `engineRateStates`), unit test red then green. That alone did not stop the growth. Second cause fixed in `5b5a378ab5`: 60 of 60 dropped characters stayed on the Wasm module, now 0. Walk on the full fix: new land, engine memory flat at 73.5 MB (before 152.6 at minute 30), JS +9.7% (before +50%). There and back, run 1: engine memory 0%, JS +5.3%, so 0.3 points over the bar. Rule set before more data: the median of three runs decides. Result: +5.3, +0.1 and +7.8%, median 5.3%, so **the bar of 5% is missed**. Engine memory 0% in all three. The box stays open here, and the rest of the JS growth moves to PRD-1036 with the same bar.
- [x] **S-15**: the warm-up behind a held start is reused when only the engine touched the cutout materials. proof: `startup-timeline.spec.ts`, one held warm-up on the old code, none now, and one when a new material or instances of a known one arrive; `warmup.spec.ts` covers added, shown and changed meshes and a light that starts to cast shadows.
- [x] **S-16**: on JavaScriptCore a `subarray` gives the host its own bytes, not the start of its buffer. proof: `threenative-js-engine-contract-test`, red on the old code ("ignores where a typed array starts"), passes on V8, QuickJS and JavaScriptCore (Linux). The same test raises `src/js/` from 70.15% to above its floor of 74.50%.
- [x] **Stress lab** (owner, 2026-12-25: "make sure we run some stresslabs on these new fixes with the new engine, and it doesnt blow up, you profile it to make sure no bugs"). The lab runs on the desktop player and on the web with the engine of `63caac827c`, `2a9f14d2ab` and this branch: no engine error, equal pictures, no memory growth in 10 minutes, and a CPU profile without a new hot spot. proof: the table in the map. Done: the card comparison (S-9), 10 minutes native on HD 620 and 10 minutes web on Iris Xe, no error, memory flat. CPU profile on the NVIDIA card, main thread, 15 s, 13,407 samples: draw loop 9.2%, draw list 4.1%, ground check 3.6%, everything else below 2%. **Different from the plan:** the engines `63caac827c` and `2a9f14d2ab` cannot start the lab under the test runner (S-1), so the engine of 20 December and `2a9f14d2ab` with the S-1 and S-2 fixes took their place, and the web run is this branch only. The native 10 minutes ran again with the final code (`af0fb33357`, HD 620): 602 s, 14,504 ticks, 0 faults, 685 to 689 MB from minute 1, clean end.

### Phase 3: the map tells the truth

- [x] The map has the correct state for X018, X023, X024, X026, X104, X105 and the correctness notes, contains the exact iOS text that it points to, and holds no box of merged work that is still open. proof: `pnpm check:docs`. Result: exit 0, the six rows and the iOS section are read again on 2026-12-26, and the map has no open box.

## Acceptance criteria

- [x] Local gates pass on the merged tree: typecheck, lint, quality, budgets, the related unit tests, the Wasm engine tests and the native tests. proof: the commands with their exit codes, in the PR. Result on 2026-12-26: typecheck, lint, quality and check:docs exit 0. 6,462 core and bridge tests pass (one ran out of its 60 s at load 95 and passed alone). On the joined code of this PR and #1034 (`7dd6cc4dfa`): 300 of 300 Wasm engine tests, all native tests of the coverage run, and the coverage gate 7 of 7 at 81.61%. That coverage record lands with #1034, directly after this PR: between the two merges the coverage gate of `develop` is red.

## Blocked on

- A run on a real iPhone or iPad (X085, X086): needs a Mac. The Linux test proves the logic of the C API, not the device.
- A run on a real phone: needs the owner's permission for his Pixel 8.

## Decisions

- 2026-12-25: X028 stays closed. Two attempts failed four review rounds, because a game could wait for ever.
- 2026-12-25: one PR for this PRD. The three lanes hand their commits to the coordinator.
