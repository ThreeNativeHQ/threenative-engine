---
prd_contract: v1
---

# PRD-1052 — Multi-Draw Indirect on native

**Status:** DEFERRED — it loses to shared buffers at 666 draws and ties at 2,000.
**Priority:** P3 — it saves less than 1 ms, and only near 10,000 draws.
**Complexity:** 6 (MEDIUM) — a second submission path on native, with the bundle path kept as fallback.
**Owner:** João
**Depends on:** [PRD-1051](PRD-1051-shared-geometry-buffers-and-material-tables.md)

## Context

The engine records one `DrawIndexedIndirect` per draw into cached render bundles. Multi-Draw Indirect sends many draws in one call, but they must share buffers and bindings, so PRD-1051 comes first.

**Measured** in the same microbenchmark as PRD-1051. CPU p50, in ms:

| Draws | Shared buffers in a bundle | Multi-Draw Indirect |
| --- | --- | --- |
| 666 | 0.14 | 0.26 |
| 2,000 | 0.18 to 0.19 | 0.17 |
| 10,000 | 1.16 to 1.21 | 0.30 to 0.31 |

At 666 and 2,000 draws it also waited longer after submit: about 0.29 ms, against 0.06 to 0.09 ms.

**Two limits in the pinned Dawn:**
- The call is on the render pass encoder. The header has no render bundle version, so this path gives up the cached bundles.
- The feature appeared only after the `allow_unsafe_apis` toggle was set on the adapter and the device. `webgpu/context.cpp` does not set it.

## Solution

On native, group draws by pipeline and binding, and submit each group with one call. Web and adapters without the feature keep the bundles.

## Non-Goals

- A web path.
- The compute cull. PRD-386 owns it.

## Acceptance Criteria

- [ ] AC-1 [local]: on the PRD-1051 scene, native CPU frame p50 falls by more than 3% against shared buffers. proof: paired native runs
- [ ] AC-2 [local]: an adapter without the feature draws the same image through the bundles, and says so. proof: a native case with the feature off

## Execution Phases

#### Phase 1: The gate
**Status:** PARTIAL
- [x] The pinned Dawn runs the call on Vulkan, and its cost per draw count is known. proof: the table above, two matching runs, 2026-12-27
- [ ] The PRD-1051 scene still spends 0.5 ms or more on draw submission after sharing. proof: the native stage meters

#### Phase 2: The native path
**Status:** DEFERRED
- [ ] Grouped draws use one call each, with bundles as the reported fallback. proof: AC-1, AC-2 and equal render goldens
- [ ] The risk of `allow_unsafe_apis` in a shipped player is reviewed. proof: a dated entry under Decisions

## Blocked on

- PRD-1051.

## Decisions

- 2026-12-27 (agent): this PRD takes the native side of indirect submission from PRD-386 Phase 2. The compute cull and its parity case stay in PRD-386.
