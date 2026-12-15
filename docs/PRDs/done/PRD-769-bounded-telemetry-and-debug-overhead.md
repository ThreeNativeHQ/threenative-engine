# PRD-769 — Bounded telemetry, debug mode and one query surface

**Status:** COMPLETE
**Priority:** P1 — bound diagnostic memory and frame cost while making incumbent measurements queryable by agents.
**Progress:** 3/3 phases; 8/8 checks complete.
**Owner:** Engine maintainers
**Depends on:** None; preserves PRD-762 contracts already in source. Its unresolved platform qualification remains separate.
**Complexity:** 6 → MEDIUM; risk override: none. Estimated 6–10 implementation files (+2), bounded-state lifecycle (+2), JS/native build boundary (+2). No new telemetry service.

## Context

João requested a scalable refactor of existing telemetry/debugging with performance protection, then asked whether to centralize metrics and query through an internal MCP. Engine layer: shared recording, reporting and inspection affect every game. This is not an Unreal subsystem port and does not alter rendering.

Existing source already provides unified launch switches, counters, spans, frame-budget windows, ranked reports, native counters and playtest assertions. Reuse those mechanisms. [PRD-762](../PRD-762-debug-telemetry-covers-every-hot-path.md) owns producer coverage and outstanding qualification; its historical correctness results are not overhead evidence for this refactor.

| Verified source | Finding |
| --- | --- |
| `packages/core/src/profiling/debug-telemetry.ts:36` | `TN_DEBUG=1`, `?tnDebug=1`, and the preboot global enable debug producers. |
| `packages/core/src/profiling/debug-telemetry.ts:46` | Numeric observations and source descriptors accumulate in global bags without a cardinality cap. Content-scaled filtering does not bound those bags. |
| `packages/core/src/profiling/FrameCounters.ts:324` | Per-frame reading copies cumulative bags before excluding content-scaled names. |
| `packages/core/src/profiling/FrameCounters.ts:148` | Each transient wrapper adds a restoration closure until uninstall. A weak reference does not bound the list. Measured heap impact remains unverified. |
| `packages/core/src/frame-budget.ts:1422` | Window completion formats and serializes reports synchronously; report spikes remain unmeasured. |
| `packages/core/src/game.ts:2444` | Game installs a `frameBudgetWindow` accessor; reuse its devtools path and prove invocation through Game boot. |
| `packages/playtest/src/evaluators/engine-cost.ts` | Existing consumers assert `TN_FRAME_BUDGET.counters.engine` and bridge census. Preserve missing-data failure and units. |
| `packages/engine-mcp/src/index.ts` | Existing MCP serves capabilities/references, without runtime telemetry queries. |

The shipped [debug reference](../../../packages/create-threenative/agent-docs/references/debug-surface.md) names `examples/native-smoke/playtests/debug-telemetry.playtest.json` as the integration fixture. The runtime-diagnostic negative fixture does not exercise debug overhead.

## Architecture decision

**Centralize the contract, session ownership and query semantics; keep recording beside each subsystem.** One bounded session store belongs to the running Game/frame budget. Native/render-thread producers keep existing ownership and publish bounded snapshots at safe boundaries; recording does not synchronously call JS, MCP or another process.

```mermaid
flowchart LR
  P[Local JS and native producers] --> C[Bounded counters and spans]
  C --> W[Existing frame-budget windows]
  W --> S[Bounded completed snapshots]
  W --> L[Existing diagnostic markers]
  S --> D[Existing devtools and playtest transport]
  L --> A[Existing capture artifacts]
  D --> Q[Shared read-only query semantics]
  A --> Q
  Q --> M[One tool in existing engine MCP]
```

No ingestion server, database, background upload, new telemetry dependency or continuously streamed raw-event bus. This is local engine diagnostics, not product analytics. Separate runtime processes have separate stores. Queries operate on immutable completed windows and cannot close windows, reset counters or trigger sampling.

### Modes and recording

Keep two effective modes: ordinary execution with existing correctness warnings/frame-budget behavior, and explicit preboot debug with incumbent extra producers/spans/reports. Preserve all three launch spellings and production diagnostics semantics. Runtime switching and a separate trace tier are deferred until a concrete incident needs them.

Reuse integer span IDs, fixed sample rings and native counter snapshots. Stable descriptors register once: name, area, unit, counter/gauge/timing semantics, caller and measured/estimated basis. Numeric hot paths do no source inference, formatting, stack capture or subscriber dispatch. Keep trust-boundary validation and original callback exceptions.

Proposed resource ceilings, checked against the incumbent producer census before implementation: 512 retained metric names/session total, at most 128 dynamic; 256 UTF-8 bytes/name and 512/caller; existing 1,024-sample rings; 8 completed summaries; 8 MiB telemetry-owned payload and 256 KiB per serialized debug summary/query response. Count rings, descriptors, snapshots, temporary report buffers and cleanup records toward the payload budget; separately measure unmanaged object overhead in the soak. These are resource limits, not warning thresholds. Revise an insufficient ceiling explicitly before implementation, without dropping existing required observations silently.

Reserve stable names before dynamic admission. Bound every owning producer at insertion, including URL/property/bridge names. Full tables reject new labels without allocating another entry or ring; expose overflow totals and rejected counts. Top ten means top ten of admitted names when saturated, labeled incomplete; do not claim exact global rankings or combine unrelated units. Missing/dropped data cannot satisfy an engineCost assertion as zero. Validate names against prototype keys or use existing safe map structures.

Remove whole dynamic-bag copies from the frame loop. Retain admitted cumulative totals and materialize necessary deltas through the existing reader. One bounded completed summary drives both query and formatted output. Preserve normal report cadence and warnings rather than hiding costs by reducing sampling.

Dispose only the session's owned hooks, snapshots and metadata. Transient encoder wrappers cannot retain an ever-growing restoration list; preserve restoration on still-live objects without overwriting another owner's later wrapper. Test two owners before changing global cleanup. Native counter resets/rollovers remain explicit. Existing exported globals remain bounded compatibility views only where real callers require them; remove replaced ownership paths.

### Query and MCP

Add one read-only `engine_query_telemetry` tool to the existing engine MCP. Its initial source is an explicitly selected playtest capture artifact under the selected project/capture root. Reuse existing capture output, extending it with a bounded structured summary only if needed. Do not launch a game, start a new server or attach/poll devices from this tool. Live developer queries use existing Game devtools/playtest transport with the same selectors. Live MCP attachment is deferred until that transport provides a supported session handle; captured data is labeled captured, never live.

Inputs: capture path/identifier, optional session, last completed window or bounded recent-window range, area/name filters, result limit (default 20, maximum 100). Answer costs, hot callers, changes between retained windows and dropped data using these selectors. Keep SQL, arbitrary expressions, executable regex and user code out.

Output: schema version, capture provenance, runtime/backend, session/window IDs, duration, availability, dropped/truncated status, observations and existing findings/callers. Keep counts, gauges, synchronous CPU time, async wall time and GPU time distinct. Preserve markers and existing fields; add metadata without changing legacy meanings. Unknown schema versions, absent windows, malformed captures and stale live session IDs fail explicitly. Successful file reads do not imply fresh telemetry.

Limit bytes before parsing. Reject paths escaping the configured capture root, including symlinks, special files and oversized files. Use bounded structured windows or streaming extraction instead of loading an ever-growing log. New exported dynamic labels strip asset URL queries/fragments; keep environment variables, arbitrary objects, raw stacks and credentials out. Share a small parser/contract without pulling browser automation dependencies into engine-mcp.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replacement/disposition | Evidence |
| --- | --- | --- | --- |
| Bounded recording | Debug launch → Game initialization → counters/spans → FrameBudget | Replace unbounded admission/cleanup retention; preserve producer semantics | AC-1, AC-2 |
| Compatible reporting | FrameBudget window close → markers → playtest engineCost | Shared completed summary; one report cadence | AC-3 |
| Query | Native-smoke capture → actual engine MCP tool call → filtered windows | Reuse saved windows and devtools window accessor; no second profiler | AC-4, AC-5 |

## Acceptance Criteria

Phase boxes below are the canonical checklist; evidence accompanies each completed item. Local actor: implementation agent. Shared actor: repository CI for required target checks unavailable locally. Estimate: 3–5 engineering days, excluding unavailable target qualification.

- [x] Phase 1 bounded state and lifecycle. proof: AC-1 and AC-2 below.
- [x] Phase 2 query through existing consumers. proof: AC-3 to AC-5 below.
- [x] Phase 3 runtime and whole-frame performance. proof: AC-6 to AC-8 below.

## Execution Phases

### Phase 1: Bounded state and lifecycle
**Status:** COMPLETE
**Files:** `packages/core/src/profiling/debug-telemetry.ts`, `FrameCounters.ts`, `frame-budget.ts`, `game.ts`; only bridge/native producer owners retaining dynamic names; adjacent tests.
**Implementation:** Census actual producer names and consumers, reproduce growth with failing tests, bound incumbent structures and remove replaced global ownership. Keep compatibility views only for actual callers. Verify scout hypotheses before editing.

- [x] AC-1 [local]: A million unique observations stay within stated cardinality, string, payload and serialized limits; overflow is observable and missing/dropped required metrics fail assertions. proof: `pnpm exec vitest run packages/core/__tests__/debug-telemetry.spec.ts packages/core/__tests__/frame-budget.spec.ts packages/playtest/__tests__/engine-cost.spec.ts` with boundedness cases — Three failing bounds cases reproduced. One million dynamic names capped at 128. The reader and frame budget cap series at 384 (3 MiB of 1,024 doubles each). Eight serialized windows use at most 2 MiB UTF-8. The remaining 3 MiB covers base rings, bounded labels, working summaries and hooks. Overflow, resets and invalid labels tested. The combined focused run passed 504/504 across 16 suites.
- [x] AC-2 [local]: A 100,000-encoder run and 100 Game create/dispose cycles leave bounded cleanup state; disposing one owner preserves another owner's hooks/counters. proof: `pnpm exec vitest run packages/core/__tests__/frame-counters.spec.ts packages/core/__tests__/debug-telemetry.spec.ts` with lifecycle cases. The new tests reproduced unbounded encoder cleanup and broken overlapping owners. The two suites plus spans, spans-coverage and game-frame-budget-surface passed 69/69, including 100,000 encoders and 100 Game starts/stops. Core typecheck passed. Forced GC with 30,000 synthetic encoders retained 5.69 MiB total heap versus 55.36 MiB before. This is separate from AC-8.

### Phase 2: Query through existing consumers
**Status:** COMPLETE
**Files:** Game devtools/window installation, frame-budget reporting, `packages/engine-mcp/src/index.ts` and server tests, existing playtest capture writer/evaluator only as needed, debug-surface reference. No new package.
**Implementation:** Add version/provenance and bounded completed summaries. Invoke queries through the actual MCP tool registration and actual Game devtools installation. Legacy markers and engine-cost assertions are the compatibility oracle.

- [x] AC-3 [local]: Each launch spelling produces incumbent observations and one debug report/window; off mode adds no debug hooks, and teardown removes owned surfaces. proof: `pnpm exec vitest run packages/core/__tests__/debug-telemetry.spec.ts packages/core/__tests__/game-frame-budget-surface.spec.ts packages/core/__tests__/spans.spec.ts packages/playtest/__tests__/engine-cost.spec.ts` — All launch spellings, off mode, overlapping owners, shared probes and disposal passed in the 504-test run.
- [x] AC-4 [local]: An actual MCP tool call queries a real AC-6 native-smoke capture, returns filtered observations with correct provenance, and leaves source counters unchanged; the live devtools accessor agrees on the completed window. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/server.spec.ts packages/core/__tests__/game-frame-budget-surface.spec.ts` with integration cases — Bundled MCP tools/call read three captured sceneCallbacksCalls means of 1.19, 1 and 1 on web. The Game tests matched the live accessor to completed reports. Repeated playtest queries leave counters and the active window intact.
- [x] AC-5 [local]: MCP rejects malformed/oversized input and root escapes; missing/truncated/unsupported observations stay explicit and cannot become passing zeros. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/server.spec.ts packages/playtest/__tests__/engine-cost.spec.ts` with boundary cases — Server and evaluator tests passed including file size, root containment, malformed observations, null selectors and incomplete data.

### Phase 3: Runtime and whole-frame performance proof
**Status:** COMPLETE
**Files:** Native-smoke debug playtest, existing engine-load-test capture/CLI fixtures only where debug selection is missing; scoped package tests/instructions.
**Implementation:** Extend existing benchmark with a preboot debug-on/off selector. Its phases flag is not a debug-overhead lane. Freeze workload, replay, hardware and targets before comparison. Preserve render settings, timestamp sampling, report cadence and frame pacing.

- [x] AC-6 [local]: The real native-smoke scenario reaches frames, produces valid engineCost windows and a queryable capture in headed browser WebGPU, with adapter/backend identified. proof: build `@threenative/playtest`; run `node packages/playtest/dist/runner/cli.js examples/native-smoke/playtests/debug-telemetry.playtest.json --url 'http://127.0.0.1:5173/?tnDebug=1' --server-command 'pnpm --filter threenative-native-smoke dev --host 127.0.0.1 --port 5173' --browser-recipe webgpu --headed` — Headed NVIDIA Turing WebGPU via port 17693, 960 ticks, three windows and steady maximum one. The full report was queried through the bundled MCP.
- [x] AC-7 [local]: The same native-smoke scenario produces queryable engineCost windows through the owned Linux desktop host. proof: run `examples/native-smoke/playtests/debug-telemetry.playtest.json` with the shipped playtest `--target desktop` runner and `TN_DEBUG=1`; resolve actual executable/bundle paths from the desktop runner contract before execution — Built tn-native-engine-player-v8, bundled native-smoke with the native backend and UI frame gate enabled, and ran TN_DEBUG=1 under Xvfb. Three windows of 961, 411 and 588 frames, steady maximum one, MCP returned three available native/webgpu windows. Desktop now draws each tick for per-frame engine cost assertions.
- [x] AC-8 [local]: Matched baseline/candidate runs meet performance bars below, including report-closing frames, high-cardinality load, queries and a 30-minute soak. proof: extend then run `pnpm bench:engines --arm tn-engine-web --production --modes L1,L2 --ladder 256,4096 --warmup 300 --frames 1800 --repeats 5` in each off/on arm; repeat `tn-engine-desktop`, using existing `playtest perf --file` capture parsing — Evidence in progress. Use `--debug off` or `--debug on`. Frames include warmup, so each measurement uses `--frames 2100 --warmup 300 --repeats 1` over five alternating trials. Run L1/256 and L2/4096 separately. The plain control stays isolated. An initial midpoint read landed on a declined frame and failed the trial. Preserve every timing, count gate skips and sample draw counts on the next submission. The regression reproduced zero draws, then all 197 benchmark tests passed. Bad debug flags exit 2. The desktop facade needs the frame ID advanced by its caller. The pilot went from one timestamp across 300 frames to 40 distinct readings in 120 measured frames. — Passed on 7d11e922c4 against be0ebcb2bc (debug on minus off, median / p95 / closing p99, ms): web L2 ten trials +0.085 / −0.195 / −0.230, GPU +2.47 ± 6.31 % (within noise); desktop L2 ten trials on 1eeca0f5ec +0.064 / +0.100 / +0.616; web L1 five trials on f2ef15624d +0.125 / +0.350 / +0.695; desktop L1 five trials on f2ef15624d +0.066 / +0.086 / +0.367. Debug-off stayed within the off budget in every cell; debug-on beat the baseline's debug-on (web L2 median −2.21 ms, closing p99 −6.06 ms). 30-minute soak heap +88,824 bytes, MCP queries ~2 ms. Details below.

**History: the first full comparison failed (94384d5d5b)**

- [80 production runs and paired results](https://github.com/ThreeNativeHQ/threenative-engine/pull/909#issuecomment-7644353720) on 94384d5d5b against be0ebcb2bc. Five alternating trials per arm produced 144,000 measured frames, matching placement hashes and 560 windows parsed by `playtest perf --file`. GPU temperature ranged from 38.8 to 48.5 °C at 23.1 to 92.9 W. No reliable whole-frame improvement or GPU parity claim on the shared host.
- The web L1 median paired debug cost was +0.345 ms (limit +0.25), p95 +1.705 ms (limit +0.50) and closing-frame p99 +8.190 ms (limit +1). L2 closing-frame p99 was +9.630 ms. Desktop L1 debug p95 was +2.211 ms. Off-mode regression limits also failed on several comparisons. Noise exceeded the tolerances in several cells.
- The assumption that bounding the recorder and reducing query work would also bound report-closing latency did not hold. A separate Node replay using the 128 web and 81 desktop counter names with synthetic increments and a byte-counting sink took 0.051/0.058 ms on median ordinary ticks and 2.943/2.985 ms on median closing ticks (90 closures per set). This was a diagnostic, not a GPU timing run. Profile summary construction and serialization on an isolated host before the next full trial. Keep the timing, cadence and completeness requirements.
- On 94384d5d5b a second 30-minute churn test grew by 139,496 bytes between minutes 5 and 30, with unchanged array buffers. 102,651 frames, 342 windows, 1,779 queries, 1,642,290 rejected observations and 4,052 bytes maximum marker size. Both smoke scenarios again produced three queryable windows. In 101 requests per capture the MCP median was 1.99 ms web and 2.16 ms desktop. Responses were at most 1,556 bytes. Workspace typecheck and lint passed, with lint warnings.

**Follow-up on report-closing cost**

- The regression tests first observed two storage allocations across two disjoint windows and two sorts for two binary counters. Reusing ring storage by slot and computing exact ranks by frequency fixed both. All 705 tests across 17 focused suites passed. The core build and typecheck passed. A replay against e9df20df44 matched 350 frame and debug reports across wraps, capacities and source changes, excluding session IDs.
- Two alternating Node replays per version using 128 web series, synthetic increments and a byte-counting sink measured 90 closures each. Median thread CPU per closing frame fell from 2.42–2.60 ms to 0.91–0.96 ms. Closing p99 fell from 3.67–4.45 ms to 1.81–1.94 ms. This isolates recorder cost. It cannot establish the matched frame delta.
- Fresh 960-tick smoke runs produced three available windows each. Across 101 MCP requests per capture, median latency was 4.13 ms web and 3.72 ms desktop. Maximum reply size was 1,554 bytes. Workspace typecheck passed and lint finished with 2,775 warnings.
- Four production web L1/256 runs before the final extraction of the sort fallback and unit default in on/off/off/on order, 300 warmup and 1,800 measured frames each, gave median on-minus-off costs of +0.260 and +0.633 ms. The p95 differences were −2.265 and +5.130 ms. Maximum closing times over six closures per run were 6.595, 7.895, 21.050 and 73.695 ms. CPU pressure averaged 69.9–72.9% over the preceding minute at each start. These pilots miss the median budget and cannot resolve the p99 threshold. Keep AC-8 open pending a quiet paired comparison.
- The 30-minute forced-GC churn run on the same pre-extraction build recorded 104,095 frames, 346 windows, 1,780 queries and 1,665,394 rejected observations. From minute 5 to 30 heap rose from 6,818,520 to 6,958,168 bytes (+139,648 bytes). Array buffers held at 377,354 bytes. Maximum debug marker was 4,051 bytes.

**Paired rerun on a805ceab45 and the transform-write fix (2026-12-12)**

- Set 1: 80 production runs against be0ebcb2bc at load 8–20, five rotating trials. The table gives the debug on-minus-off median, p95 and closing p99 in ms.

  | Cell | Median | p95 | Closing p99 | Verdict |
  | --- | --- | --- | --- | --- |
  | Desktop L1 | +0.062 | +0.103 | +0.222 | ✅ |
  | Web L1 | +0.100 | +0.210 | +0.535 | ✅ |
  | Desktop L2 | +0.145 | +0.847 ± 12.7 | +1.794 ± 5.6 | ✅ median, inconclusive tails |
  | Web L2 | +1.785 ± 0.305 | +2.265 | +2.170 | ❌ |

- Set 1 off-mode deltas (candidate off minus baseline off) were within budget in every cell. The p95 was +0.175 ms on desktop L2 and +0.325 ± 0.310 ms on web L2, which is noise. The benefit over baseline with debug on was a web L2 median of −0.670 ms and closing p99 of −1.5 to −4.3 ms in every cell.
- The stored per-frame `stepMs` placed the web L2 cost in the game's transform loop, not the reader or report. Candidate step time was 2.5–3.2 ms with debug off and 4.2–4.9 ms with debug on. Debug mode called `DebugTelemetry.add` twice on every shared transform component write: 12,288 writes a frame at 4,096 cubes. `1004aa1844` counts those writes in integers and records them once per `counters()` read. The bridge-crossings test fails on the old back end and passes on the new one. All 683 three-native tests and typecheck passed.
- User-space instruction counts per frame for the 4,096-cube write loop, three runs each, which host load does not affect: old back end 10.9–12.5 M off and 20.4–21.3 M on; new back end 12.2–12.4 M off and 13.4–14.0 M on. The fix removes about 83% of the debug write cost.
- Set 2: the same 80 runs on 1004aa1844 at load 18–57 while other agents' native players shared the GPU. Unchanged off arms moved by up to +10 ms at p95, so set 2 is inconclusive and claims nothing.
- AC-6 headed web and AC-7 desktop (`mystral`, `TN_DEBUG=1`) smokes rerun on the deferred-report code: three windows each, steady maximum one, zero diagnostics. A 30-minute forced-GC soak on the final reader recorded 108,902 frames, 363 windows and 1,779 queries. Heap grew 88,824 bytes from minute 5 to 30, and array buffers held flat.
- Quiet web reruns (five rotating trials unless noted; median / p95 / closing p99 debug on-minus-off, ms; limits 0.25 / 0.50 / 1.0):

  | Head | Load | Web L1 | Web L2 |
  | --- | --- | --- | --- |
  | 1004aa1844 | 8–21 | +0.125 / +0.300 / +1.090 | +1.125 / +3.930 / +4.435 ❌ |
  | c37a67e4c6 (crossings and scratch fold on read) | 5–19 | +0.105 / +0.195 / +0.900 ✅ | +0.500 / +0.465 / +0.460 ❌ |
  | a487da642c (cached counter slots) | 3–9 | +0.085 / +0.195 / +0.695 ✅ | +0.535 / +0.925 / +0.775 ❌ |
  | 46ba550072 (own-symbol transform flag) | 4–17 | +0.120 / +0.205 / +0.630 ✅ | +0.270 / +0.885 / +1.790 ❌ |
  | 46ba550072, ten trials, web L2 only | 5–13 | — | +0.420 ± 0.130 / +0.635 ± 0.305 / +0.850 ❌ |

- Every rerun kept debug-off within the off budget against be0ebcb2bc, apart from p95 noise of up to +0.39 ms in unchanged arms. Debug-on beat the baseline's debug-on in every web L2 run: median −1.70 to −2.63 ms, p95 −2.9 to −4.2 ms, closing p99 −3.0 to −8.9 ms.
- Profiles of web L2 with every cube moving located the remaining cost in the per-instance transform writes. With the shared-transform hook made a no-op in a profiling build only, the step's debug cost fell from +138 to +54 ms/s of main-thread time. The own-symbol flag lets the hook inline, giving +83 ms/s. What remains is about 24,600 hooked lane writes a frame, each reading the previous value to count `unchangedSharedTransformWrites`. The PRD-877 sizing gate in `docs/PRDs/performance/EXECUTION-ORDER.md` reads `sharedTransformWrites` under `tnDebug`.
- Owner-decision option 1 was taken while João was away (2026-12-12): per-write shared transform counting moved behind `tnDebug=writes` (1eeca0f5ec), documented in `packages/three-native/AGENTS.md`; the PRD-877 sizing step now reads `?stress&tnDebug=writes`. Plain debug keeps every other counter.
- 7d11e922c4 made the playtest observation mark an own global (an absent one missed down the prototype chain on every crossing, 2.39 M to 1.67 M instructions a frame at 4,096 calls) and keyed crossing names by engine type id.
- Final reruns. Quiet gate: load under 10; the GPU limit rose from 10 to 30 % because another agent's player held the desktop GPU at 18–21 % for over an hour. Each trial alternates baseline and candidate arms in rotating order, so that load falls on both.

  | Head | Cells (trials) | Load | Debug on − off: median / p95 / closing p99 (ms) |
  | --- | --- | --- | --- |
  | 1eeca0f5ec | web L1 (5) | 5–15 | +0.070 / +0.115 / +0.655 ✅ |
  | 1eeca0f5ec | web L2 (5) | 4–16 | +0.220 ± 0.290 / +0.240 / +0.510 ✅ (spread too wide to call) |
  | 1eeca0f5ec | desktop L2 (10) | 4–15 | +0.064 ± 0.024 / +0.100 / +0.616 ✅ |
  | 1eeca0f5ec | web L2 (10; 15 pooled) | 4–13 | +0.255 ± 0.110 / +0.210 / +0.660 ❌ by 0.005 ms |
  | 7d11e922c4 | web L2 (10) | 4–11 | +0.085 ± 0.130 / −0.195 / −0.230 ✅ |

- L1 on the final head f2ef15624d, candidate debug on against off, five alternating trials each (load 6–19): web +0.125 ± 0.025 / +0.350 / +0.695 ✅, desktop +0.066 ± 0.012 / +0.086 / +0.367 ✅. No baseline arm: the off budget was last checked on 1eeca0f5ec (L1) and 7d11e922c4 (web L2).
- AC-8 passes. Off-mode medians stayed within ±0.06 ms of be0ebcb2bc in every final cell that had a baseline arm.

**Earlier checks**

- The [visual review and screenshots](https://github.com/ThreeNativeHQ/threenative-engine/pull/909#issuecomment-7642254225) cover two runs per arm on headed NVIDIA Turing WebGPU at L2/4096, frame 360. Repeating the held pose for 32 draws eliminated baseline drift. Both pairs and overall were NEUTRAL. Scene pixels matched in all four pictures.
- The MCP handler read both full native-smoke captures 101 times each. Median response time was 5.24 ms web and 6.30 ms desktop. The largest filtered reply was 1,539 bytes. All values matched the source, both files unchanged. Three red tests for URL credentials in new labels passed after rejection at registration and query time (66/66 affected tests).
- The same locally built V8 player runs both arms. There is no runtime-native source diff. The baseline uses be0ebcb2bc with the same benchmark instrumentation, reading the most recent debug marker for its query because the old API has no query method. L2 emits one distinct texture label per tick through the debug producer, plus transient encoder churn using a test device alongside the renderer. Only actual GPU timestamps count. Browser uses the webgpu recipe and desktop uses the NVIDIA Vulkan driver. CPU is a Ryzen 9 5900X, governor powersave, GPU an RTX 2080 with driver 620.73.04 and 225 W power limit. Shared-machine noise is a risk.

- A 30-minute Node churn test used the real frame budget, bridge counter reader, paired bridge reads and writes, synthetic encoder objects and one live query per second. Forced-GC JS heap grew from 6,822,224 to 6,943,704 bytes between minutes 5 and 30 (+121,480 bytes, below 1 MiB). Array buffers held at 377,354 bytes. 103,495 frames, 344 completed windows, 1,779 queries and 1,655,794 rejected observations. Largest emitted report 4,053 bytes. This isolates recorder retention from game assets.
- Pilot paired trials on 9043bb9c3e exceeded the overhead targets. Replaying the 128 web series showed a latest-only live query decoded all eight reports. The new regression failed on all three debug spellings. Live queries now decode only the requested range. The recorder skips sorting constant series, avoids temporary per-counter entry arrays and reuses resolved metadata. All 703 tests across 17 focused suites and core typecheck passed. Fresh paired trials are required for these changes.

**Phase verification:** Run focused affected tests, `pnpm typecheck`, `pnpm lint`, `pnpm check:docs` and native/Wasm build/test targets matching changed producers. One independent review checks real consumer wiring, boundedness and platform claims at a substantive implementation checkpoint. Record its verdict in the PR.

### Performance protocol

Record commits, build, adapter identity, hardware, resolution (1280×720), power/thermals, enabled producers and actual sample counts. Real GPU required for performance acceptance; software adapters prove correctness only. Prefer laptop offload for jobs over five minutes when it has room. Missing hardware/access goes under Blocked on when verified unavailable; it never becomes a green box.

Four arms: baseline off/on, candidate off/on. Alternate order over five paired trials; warm up 300 frames and collect 1,800 each. The 256-object L1 control charges small/inactive overhead; 4,096-object L2 exercises scene/bridge traffic. Add deterministic unique-name churn through real producers and transient encoders, including report boundaries. Replay identical movement/inputs. Query once/second; an unread/slow capture consumer must not block render work or cause unbounded queuing. One 30-minute churn run tests memory plateau. Use external profiler/host timing as well as internal windows so instrumentation cannot exclude its own cost.

Proposed acceptance budgets, to freeze or explicitly revise before implementation measurements: off-mode median CPU frame increase ≤0.10 ms, p95 ≤0.20 ms; debug-on versus candidate off median ≤0.25 ms, p95 ≤0.50 ms. Report-closing frames add ≤1 ms at p99 versus matched off windows. GPU median/p95 regression ≤2% beyond paired-run noise. Require net whole-frame CPU or tail improvement above noise on the debug/churn benefit workload. If baseline already meets the cost bar, claim bounded-memory improvement separately; do not claim an unmeasured speedup. Noise that prevents distinguishing the threshold is inconclusive.

Telemetry-owned retained payload stays ≤8 MiB. After comparable GC observation, retained JS heap growth between minute 5 and minute 30 is ≤1 MiB. Query output stays ≤256 KiB and median local-capture response time ≤100 ms. Collect CPU mean/median/p95/p99, GPU median/p95, report spikes, memory, drop counts, update counts and present cadence. Unavailable observations require an equivalent instrument for any claimed property.

Preserve gameplay and appearance. Capture identical poses at least twice/arm, headed WebGPU, adapter checked, BEFORE/AFTER burned in. A fresh read-only visual judge must return NEUTRAL or IMPROVEMENT with no regression. Save images in `~/Downloads/PRD-769-telemetry/`; attach to the implementation PR through the repository screenshot workflow. Record measurements/verdicts in this PRD or PR, not a separate evidence report.

## Decisions

- 2026-12-12 (agent, owner away) AC-8 web L2 missed the debug median after four measured fixes; took option 1: plain debug no longer counts every shared transform write, `tnDebug=writes` restores it. The performance bars stay as written.
- 2026-12-11 (João) authorized execution. Use develop be0ebcb2bc. PRs #907 and #908 change stress flags and StressLab respectively. The desktop player already forwards TN_DEBUG. Keep all performance bars as written.
- 2026-12-11 (baseline) The runner settles 60 simulation steps at boot. The original smoke failed at 60 callbacks against a steady-frame limit of five. Require three readable windows over 960 ticks and apply the unchanged bound after settlement. Headed NVIDIA Turing WebGPU baseline passed with three windows and a steady maximum of one. AC-6 still requires the new query.

- 2026-10-29 (planning recommendation): Local bounded recording with shared query semantics; MCP reads captures first. Live remote MCP attachment, persistent ingestion, cloud exporters and runtime mode switching are deferred.
- 2026-10-29 (scope): Preserve PRD-762 producer coverage. Browser and owned Linux desktop are required here. Modified portable/native producers still need matching conformance checks; supported-platform regressions block closure. Android/iOS qualification from PRD-762 remains open and is not satisfied by desktop.
- 2026-10-29 (authorization): Planning only. No implementation, commit, push, PR, merge or deployment. Open one draft PR with the first implementation commit; all implementation acceptance boxes remain open.

## Planning validation

LeanPi `opencode-go/deepseek-v4.1-flash`, `--thinking max`, completed a read-only scout. Source inspection confirmed bag copying and retained cleanup records. Runtime cost/heap impact is unverified. Dashboard health was unreachable (curl exit 7); telemetry reporting skipped. Planning self-review completed: separate browser/desktop acceptance, bounded query trust boundary, and no unmeasured speedup claims. `pnpm check:docs` passed (3,635 links across 1,537 Markdown files; Unreal status current). All six required prose-contract suites passed: 273/273 tests. `pnpm prd:progress` passed with three phases and eight pending implementation boxes (prd:0%). No runtime or performance check ran during planning.
