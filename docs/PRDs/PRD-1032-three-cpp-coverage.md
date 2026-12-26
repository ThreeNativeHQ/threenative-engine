---
prd_contract: v1
---

# PRD-1032 — Track Three.js C++ coverage and close parity gaps

**Status:** IN PROGRESS
**Priority:** P1 — shared Three.js API gaps send games back through JS and obscure native correctness.
**Owner:** João
**Depends on:** PRD-960 (completed)

## Goal

Every Three.js operation reachable through TN should run in the owned C++ engine on desktop and in that engine compiled to Wasm on web. Keep argument conversion and platform I/O thin. Count JS implementations, stubs and unproven paths as open work. Preserve game imports and observable behavior.

The native registry describes bindings. The PRD-960 sweep describes behavior on exercised shapes. Neither proves execution ownership. A shared Material implementation or TSL dispatch can be native without an individual class binding. A registered function can still defer to JS. Count these signals separately.

## Phase 1 — Inventory

- [ ] Publish the pinned upstream inventory with per-surface rates and stable missing IDs. proof: `pnpm --filter @threenative/three-native coverage:cpp`
- [ ] Reject newly missing or lost IDs against a previous report. proof: `node --test packages/three-native/scripts/cpp-coverage.test.mjs`

## Phase 2 — Establish execution evidence

- [ ] Check a freshly built C++ registry against the committed snapshot in CI and compare the report against the base revision. proof: native registry CI job and coverage regression check
- [ ] Trace direct, shared, factory, TSL and addon paths on both targets. Require a native implementation location and an exercised receiver and overload for credit. proof: native and Wasm conformance runs with a JS fallback control

## Phase 3 — Close gaps

- [ ] Move remaining JS computation into C++ by shared cause, retaining the existing facade. proof: native and Wasm execution reports with no uncovered or fallback IDs
- [ ] Resolve observable mismatches and previously untested signatures. proof: PRD-960 sweep and differential fixtures for uncovered shapes

## Iteration contract

1. Pin the upstream package, types, TN revision and build. Run coverage with a fresh registry and save the JSON outside the tree. Compare against the last verified report. Keep core, incremental WebGPU, TSL and addon routes visible. Track inherited receivers, static members and argument shapes separately. Type-only declarations inform test generation.
2. Intersect the missing list with fresh sweep failures and fallback traces. Start with shared failures such as BatchedMesh bounds or Skeleton cloning. Reproduce one mismatch against upstream. Fix its cause in the engine, regenerate affected bindings and run the focused test on both targets.
3. Rerun the same workload and compare IDs. Accept only a strict reduction in unresolved work with no new failures. A verified shared implementation can resolve a path even if the raw direct-binding count stays flat. Retain the raw count. Never drop an API, relax an assertion, accept an empty inventory or refresh a baseline to make a failure disappear.
4. On a repeated unchanged set, stop retrying that cause, record the blocker and select another independent group. Stop the worker if nothing actionable remains. Missing tools, stale evidence and stalled work are incomplete outcomes. Resume from the last verified report.

## Acceptance criteria

- [ ] Every runtime route has current C++ execution proof on both targets, including shared paths. proof: full ownership report with zero unknown, stub or JS implementation IDs
- [ ] All supported signatures agree with upstream on a clean rebuild. proof: fresh native and Wasm differential runs with zero mismatches and zero skipped shapes

The raw registry percentage is a diagnostic. A green regression comparison permits existing gaps. Neither ends the loop. Only both acceptance checks together establish completion.
