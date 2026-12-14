---
prd_contract: v1
---

# PRD-982 — Bake bounce light and ambient occlusion into static lightmaps, on CUDA or on every CPU core

**Status:** DONE (2026-12-14)
**Priority:** P2 — Baked static scenes had direct light only: shadowed areas were flat black with no bounce or colour bleed, and the CPU bake used one core.
**Complexity:** 5 (MEDIUM): 1–5 implementation files (+1), a GPU kernel that must match the CPU reference bit for bit (+2), worker threads with shared memory (+2). Risk override none.
**Owner:** João
**Depends on:** [PRD-981](PRD-981-optional-cuda-lightmap-bake.md), the CUDA bake and the `auto` fallback this PRD extends.

## Context

PRD-981 moved the direct-light lightmap bake onto CUDA with byte-identical output. The owner then
asked for the next two ideas from the same list: bounce light (GI) and ambient occlusion in the
bake, because hundreds of rays per texel suit the GPU, and faster cooks on machines without an
NVIDIA GPU. A stage profile of the CUDA pass on this branch's base (e1cc214e70) answered the
second question before any code changed:

| Atlas | Pass total | Bake (CUDA) | KTX2 encode | xatlas unwrap and the rest |
| --- | --- | --- | --- | --- |
| 2056x2072 | 19.3 s | 1.7 s | 15.1 s (78%) | 2.4 s |
| 3692x4296 | 68.6 s | 4.7 s | 52.8 s (77%) | 11.0 s |

The KTX2 encode is one Basis ETC1S call with one global codebook. Splitting it changes the output,
and the vendored encoder has no threads. Separate assets already cook in parallel through the pass
pool. The CPU bake itself, 29 to 37 s at the largest atlas, ran on one core, and bounce light
multiplies its cost by about 200. That is the part this PRD moves onto every core.

## Solution

The pass bakes 3 bounces with 64 cosine-weighted paths per texel by default, as Unreal Lightmass
bakes 3 bounces (UE 5.8.3: `Engine/Source/Runtime/Engine/Classes/GameFramework/WorldSettings.h:212`).
Ambient occlusion is off by default, as in Lightmass (`:221`), and takes the Lightmass defaults
when on: 2 m reach, 0.5 direct, 1 indirect, fully occluded at 100% (`:231-235`). `bounces: 0`
bakes direct light only, with the same bytes and the same cook-cache key as before.

- Each path gathers direct light, with shadow rays, at every hit, times the diffuse albedo it has
  crossed: base colour factor x mean base colour texture x (1 - metallic). The nearest hit breaks
  distance ties toward the lower triangle index on both backends.
- The sampler is a PCG hash seeded by texel and path and uses only `+ - * / sqrt`, so the CUDA
  kernel reproduces every bit. Both backends return raw float32 bounce light and occlusion. One
  shared JavaScript step filters it (5x5 tent inside each UV chart, not across a seam or a face
  that turns more than 60 degrees) and adds it to the direct bytes.
- The spot check also compares the raw float32 bounce light, on a sample capped at 500,000 paths.
- The CPU bake shades triangle chunks (direct light) and texel chunks (bounce light) on one worker
  thread per core. Each texel's result depends only on its own triangle and seed, so any thread
  count writes the same bytes.
- The kernel stays exact where it decides and uses float32 where it only prunes. The RTX 2080
  runs double precision at 1/32 of the float32 rate, and bounce light casts billions of rays. BVH
  boxes and each triangle's own bounds use a padded float32 slab test. The closest-hit search
  visits the nearer child first. A float32 pre-test of the edge functions rejects a triangle only
  when the miss exceeds about 170 float32 roundings, 10 times the worst-case error. Every hit and
  close call still goes through the double-precision test, so the answer does not change.

```mermaid
flowchart LR
  Cover["coverage: last writer per texel"] --> Direct["direct light per triangle chunk"]
  Cover --> Gather["bounce paths per texel chunk: PCG, NEE, albedo"]
  Direct --> Compose["shared JS: chart tent filter + AO + add"]
  Gather -->|raw float32| Compose
  Compose --> Dilate["dilate + KTX2 (unchanged)"]
```

## Non-Goals

- Irradiance probes, emissive and sky light, and path-traced reference renders.
- A faster KTX2 encode. A split codebook changes the output, which needs its own decision.
- A runtime dependency. Players load the same GLB and KTX2.

## Execution Phases

#### Phase 1: Bounce light and ambient occlusion, the same bytes on the CPU and on CUDA

- [x] [local, implementing agent] Bounce light and AO on the CPU. proof: `pnpm exec vitest run packages/assets/__tests__/lightmap-gi.spec.ts -t "on the CPU"`. Result 2026-12-14: 12/12 pass. Bounce light only adds light, AO only darkens, a reach shorter than any gap changes nothing, a black or all-metal room adds nothing, the filter stays inside its chart, and the nearest-hit search matches a brute-force scan over 300 random rays.
- [x] [local, implementing agent] CUDA writes the CPU's bytes and raw float32 values. proof: `TN_REQUIRE_CUDA=1 pnpm exec vitest run packages/assets/__tests__/lightmap-gi.spec.ts`. Result 2026-12-14: 19/19 pass on an RTX 2080. GI, GI with AO and AO only match the CPU bytes, also with the room 5,000 m from the origin under an axis-aligned light. Mutations of the kernel seed, the spot check, the worker split and the chart filter each turn their own case red.
- [x] [local, implementing agent] `auto` uses CUDA for bounce light from a 64x64 atlas and falls back as before. proof: `TN_REQUIRE_CUDA=1 pnpm exec vitest run packages/assets/__tests__/lightmap-bake-cuda.spec.ts`. Result 2026-12-14: pass, including a 512 room pass with bounce light that cooks the CPU's GLB, KTX2 and metadata under `auto`.

#### Phase 2: Faster cooks without NVIDIA

- [x] [local, implementing agent] The direct-light bake keeps the bytes of e1cc214e70 on 1 and 3 threads. proof: the pinned SHA-256 cases in `lightmap-gi.spec.ts` (room atlas) and `lightmap-bake-cuda.spec.ts` (overlapping charts, last writer, 600 shadowed writes). Result 2026-12-14: pass. A worker that skips a triangle, and a shadow count that skips overwritten texels, each turn a pin red.
- [x] [local, implementing agent] The built package runs its workers. proof: a default bake through `packages/assets/dist/index.js` against the source pass. Result 2026-12-14: the same GLB and KTX2 hashes.
- [x] [local, implementing agent] Paired A/B of e1cc214e70 (A) against this branch (B), direct light, in one process, A B B A, median of 2 after a warm-up. proof: an in-process probe that imports both code states on the same cooked room. Result 2026-12-14 on an RTX 2080 host shared with other lanes (load average 33 to 52 on 22 threads), identical bake bytes, cooked GLB and KTX2, and cache key at every size:

| Atlas | CPU bake A | B, 1 thread | B, workers | CPU cook A → B | CUDA bake A → B |
| --- | --- | --- | --- | --- | --- |
| 544x540 | 1,119 ms | 1,113 ms | 1,155 ms | 4.4 s → 3.4 s | 650 → 535 ms |
| 1036x1036 | 3,806 ms | 4,147 ms | 3,990 ms | 10.4 s → 9.2 s | 932 → 638 ms |
| 2056x2072 | 16,929 ms | 19,578 ms | 7,331 ms | 37.3 s → 26.8 s | 2,061 → 1,615 ms |
| 3692x4296 | 54,913 ms | 54,884 ms | 20,296 ms | 102.4 s → 70.5 s | 4,500 → 3,284 ms |

  Below about 1 s of work the bake stays on one thread, so the two smaller rows are the same code path and their spread is host noise. The 2048 single-thread row is 16% slower in this run and 8% faster in an earlier one (15.8 s against 17.2 s), so it is noise too. A worker pool on a quiet machine should scale further than 2.7x; the other lanes held most of the cores.

#### Phase 3: Look and cost

- [x] [local, implementing agent] Bounce light (3 bounces x 64 paths, the default) on the CPU workers against CUDA. proof: `pnpm exec tsx scripts/bench-lightmap-backends.ts --gi --reps 1`, under the shared GPU slot. Result 2026-12-14, final kernel, 0 differing bytes at every size:

| Atlas | CPU bake (workers) | CUDA bake (+ spot check) | CUDA device span | Speedup | Cook CPU → CUDA |
| --- | --- | --- | --- | --- | --- |
| 544x540 | 15.8 s | 3.4 s | 2.0 s | 4.7x | 14.4 s → 4.5 s |
| 1036x1036 | 46.4 s | 9.8 s | 7.9 s | 4.7x | 68.8 s → 16.1 s |
| 2056x2072 | 212.1 s | 44.2 s | 37.3 s | 4.8x | 211.3 s → 53.6 s |

  The first kernel, all double precision, reached only 1.8x to 1.9x (2056: 115.0 s, device span 108.5 s). The float32 pruning cut the device span 2.9x with the same bytes. Thread scaling at 172x176 with AO: 1 thread 8.3 s, 4 threads 2.7 s, 22 threads 3.3 s on the loaded host, CUDA 1.3 s, 0 differing bytes.
- [x] [local, implementing agent] Visual judge, before (`bounces: 0`, the shipped bytes) against after (default bounce light), three poses of the room at a 1024 atlas, two headless WebGPU runs per arm on `nvidia / turing` (runs differ by at most 1 level). proof: a fresh read-only judge subagent against criteria set before judging (fill light, colour bleed, no new artifacts, a more natural baked look). Result 2026-12-14: IMPROVEMENT in all three views and overall. Fill, bleed and look improve. Artifacts NEUTRAL: a faint blotchy noise on the floor at 64 paths, smoothed by `samples: 256`. Images: `~/Downloads/PRD-982-lightmap-bounce-light/` and the PR.

## Acceptance Criteria

- [x] AC-1 [local, implementing agent] — A direct-light bake (`bounces: 0`) cooks the same GLB, KTX2 and cook-cache key as before this PRD, on any thread count. proof: the Phase 2 pins and `lightmap-pass.spec.ts`. Result 2026-12-14: pass.
- [x] AC-2 [local, implementing agent] — A bounce-light bake writes the same bytes on CUDA, on one CPU thread and on many. proof: Phase 1. Result 2026-12-14: pass, 0 differing bytes.
- [x] AC-3 [local, implementing agent] — The default bounce light looks better than the direct-only bake to an independent judge. proof: Phase 3 visual judge. Result 2026-12-14: IMPROVEMENT.

## Decisions

- 2026-12-14, owner: bounce light and AO in the CUDA bake (option 1, 5/5) and faster cooks without CUDA (option 2, 4/5), in PR #916 with PRD-981.
- 2026-12-14, implementing agent: bounce light is on by default (3 bounces, 64 paths), so every cooked lightmap and its cache key change once. That is the point of the request: baked scenes look better. 64 paths with the chart filter showed only mild noise on the room; 256 is smooth at 4x the cost. `bounces: 0` keeps the old output.
- 2026-12-14, implementing agent: the KTX2 encode stays single-call. It is 77% of a CUDA cook, but one global ETC1S codebook is what makes the output what it is.
- 2026-12-14, implementing agent: each CPU worker copies the triangles and builds its own BVH (about 1 KB per triangle); the worker count drops so all copies stay under about 4 GB. A shared flat buffer waits for a million-triangle level that needs every core.
- 2026-12-14, implementing agent: 64 paths stay the default after the judge's noise note. 256 paths remove it at 4x the bake time, and `samples` is the named override. Turning off runtime GI in a static scene to gain FPS is a separate, unmeasured step.
- 2026-12-14, implementing agent: own PRD, not phases 4 and 5 of PRD-981, which already holds 3 phases (R5).
- 2026-12-14, implementing agent: no Unreal feature-map row. The map tracks runtime systems, and this PRD borrows only three Lightmass defaults (bounce count, AO off, AO fractions and reach), not its photon-mapping algorithm.
