---
prd_contract: v1
---

# PRD-1050 — SIMD render preparation

**Status:** DEFERRED — the kernel gate failed on 2026-12-27.
**Priority:** P3 — the measured kernel costs 0.042 ms per frame, so no speedup of it is visible.
**Complexity:** 3 (LOW) for the gate. A rollout would need a new estimate.
**Owner:** João
**Depends on:** None

## Context

The research proposed Google Highway or Intel ISPC for culling, bounds and transforms. One kernel had to win a benchmark before a rollout.

**Profile.** StressLab Extended, native ScriptW player, RTX 2080, 20 s: the main thread used about 19.4 ms of CPU per frame.
- No frustum or plane function reached 0.015 ms.
- Functions with transform names total about 3.1 ms on the main thread. Most of that is traversal and change tracking, not arithmetic.

**Kernel.** Compose plus parent × local, in doubles, one pinned core, three runs. Every arm gave the same bits as today's C++.

| Arm, speed against today's C++ | 1,504 nodes | 16,384 nodes |
| --- | --- | --- |
| Highway on the graph nodes | 0.98 to 0.99× | 1.48 to 1.65× |
| ISPC on the graph nodes | 0.81 to 0.82× | 1.15 to 1.31× |
| Either one, copied to and from contiguous arrays | 1.10 to 1.12× | 1.18 to 1.34× |
| Contiguous arrays, kernel only | 5.3 to 5.7× | not recorded |

The last row shows that memory layout is the lever, not the instruction set.

## Solution

Keep the current C++. Reopen only on the trigger below.

## Non-Goals

- A second language or compiler in the platform builds.
- Fused multiply-add. `-ffp-contract=off` keeps the results equal to three.js.

## Acceptance Criteria

- [x] AC-1 [local]: one kernel is measured in C++, Highway and ISPC with equal output bits. proof: the table above, three runs, 2026-12-27
- [ ] AC-2 [local]: a rolled-out kernel lowers CPU frame p50 by more than 3% in both ABBA pairs. proof: `pnpm stress:loop fair`

## Execution Phases

#### Phase 1: The gate
**Status:** DONE
- [x] The kernel share of a real frame is known. proof: `perf` on the native player, 2026-12-27, no cull function above 0.015 ms
- [x] ISPC is adopted only if it beats Highway by 20%. proof: it did not in any arm

#### Phase 2: Rollout
**Status:** DEFERRED
- [ ] A kernel of 0.5 ms or more per frame, in contiguous memory, runs on Highway with a scalar fallback and equal bits. proof: a red-green native case and AC-2

## Blocked on

- A profile that shows such a kernel.

## Decisions

- 2026-12-27 (agent): the 20% margin for ISPC and the 0.5 ms reopen bar are proposed values. João can change them.
- 2026-12-27 (agent): the profiled player was built on 2026-12-20, so later fixes are not in the 3.1 ms figure.
