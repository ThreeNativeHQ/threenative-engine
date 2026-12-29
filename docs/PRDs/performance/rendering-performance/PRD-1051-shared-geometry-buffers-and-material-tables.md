---
prd_contract: v1
---

# PRD-1051 — Shared geometry buffers and material tables

**Status:** DEFERRED — the gain at today's draw counts is about 0.2 ms.
**Priority:** P2 — it pays only in a scene with thousands of draws, and no measured scene has them yet.
**Complexity:** 7 (HIGH) — buffer allocation, bind groups, bundle keys, and both the native and Wasm builds.
**Owner:** João
**Depends on:** None. [PRD-1052](PRD-1052-multi-draw-indirect-on-native.md) depends on this one.

## Context

Each `BufferStore` owns one GPU buffer (`renderer/geometry_cache.h`), and each draw sets its own buffers and dynamic offsets. Bevy puts meshes in shared buffers and materials in tables, so consecutive draws need no new bindings.

**Measured.** A Dawn C++ microbenchmark: pinned Dawn, RTX 2080, Vulkan, 40 pipelines, 64 material groups, one triangle per draw, 200 frames, two runs. CPU p50 for encode, finish and submit, in ms:

| Draws | Own buffers, as today | Shared buffers | Saving |
| --- | --- | --- | --- |
| 666 | 0.34 | 0.14 | 0.20 |
| 2,000 | 0.76 to 0.81 | 0.18 to 0.19 | 0.57 to 0.63 |
| 10,000 | 11.8 to 13.8 | 1.16 to 1.21 | 10.6 to 12.6 |

**Real scenes.** StressLab Extended recorded 666 draws on 2026-12-12 (205 main, 461 shadow), and 391 on 2026-12-27 (318 main, 73 shadow). At 666 draws the saving is under 2% of its CPU frame, below the 3% keep rule.

The benchmark is an upper bound. Its shared arm also drops the per-draw bind groups, and it has no culling or real geometry.

## Solution

1. Allocate vertex and index ranges from a few large buffers, grouped by vertex layout.
2. Put per-draw and per-material data in storage tables, read by draw index.
3. Keep a store that JS rewrites each frame in its own buffer.

## Non-Goals

- Bindless textures. Material textures keep their bind groups.
- Multi-Draw Indirect. PRD-1052 owns it.

## Acceptance Criteria

- [ ] AC-1 [local]: on a real scene with 2,000 or more draws, CPU frame p50 falls by more than 3% in both ABBA pairs. proof: paired window rows
- [ ] AC-2 [local]: `?stress&systems&extended` is no more than 1% slower, and the frames match. proof: paired window rows and a fresh visual judge

## Execution Phases

#### Phase 1: The gate
**Status:** PARTIAL
- [x] The gain per draw count is known. proof: the table above, two matching runs, 2026-12-27
- [ ] A shipped game or kit is named that records 2,000 or more draws per frame after batching. proof: `TN_FRAME_BUDGET` `passes`

#### Phase 2: Shared geometry
**Status:** DEFERRED
- [ ] Static stores share buffers by vertex layout, and a freed range is reused. proof: a red-green native case for allocate, free, reuse and device loss
- [ ] The render goldens stay equal on native and web. proof: the conformance registry

#### Phase 3: Material tables
**Status:** DEFERRED
- [ ] Per-draw data comes from a storage table, so equal-material draws set no bind group between them. proof: a native case that counts the bind calls

## Blocked on

- A real scene with 2,000 or more draws.

## Decisions

- 2026-12-27 (agent): the 2,000-draw bar is where the measured saving passes 0.5 ms.
