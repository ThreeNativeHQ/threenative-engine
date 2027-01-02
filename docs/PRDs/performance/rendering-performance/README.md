# Rendering performance

Start with **[PRD-774, the render plan off the main thread](../stress-lab-2026-10-30/PRD-774-render-plan-off-the-main-thread.md)**. It is the only lever here that passed its first gate. A second gate in a real game is open.

This epic takes the 2026-12-27 rendering research (Multi-Draw Indirect, SIMD, Bevy, Niagara, bgfx) and measures the gain of each lever before anyone builds it.

## Order and measured gates

| Order | Lever | Gate reading, 2026-12-27 | Decision |
| --- | --- | --- | --- |
| 0 | [774 · Render plan off the main thread](../stress-lab-2026-10-30/PRD-774-render-plan-off-the-main-thread.md) | At most 2.5 to 2.6 ms of a 12 to 13 ms CPU frame can overlap. The bar is 1.5 ms. A web prototype then cut CPU frame p50 by 17% to 22% in four pairs. | ⚠️ Gate in a real game first: a first-person game showed about 0.8 ms on a busy PC (2026-12-29) |
| 1 | [1050 · SIMD render preparation](PRD-1050-simd-render-preparation.md) | Highway reads 0.98 to 0.99× on the real node layout at 1,504 nodes. The whole kernel costs 0.042 ms. | ❌ Deferred |
| 2 | [1051 · Shared geometry buffers and material tables](PRD-1051-shared-geometry-buffers-and-material-tables.md) | Saves about 0.2 ms at 666 draws, 0.6 ms at 2,000 and 10.6 to 12.6 ms at 10,000. | ⚠️ Deferred until a real scene has the draws |
| 3 | [1052 · Multi-Draw Indirect on native](PRD-1052-multi-draw-indirect-on-native.md) | Against shared buffers: slower at 666 draws, equal at 2,000, 0.86 to 0.89 ms faster at 10,000. | ⚠️ Deferred behind 1051 |
| 4 | Two-pass GPU occlusion culling | [PRD-489](../../done/PRD-489-gpu-scene-occlusion-culling.md) built it and declined it: median 1.3% of triangles culled on Machinefall. | ❌ No new PRD |

```mermaid
flowchart LR
  G0["774: overlap 1.5 ms or more"] -- pass --> B0["Build Phase 3, paired A/B"]
  G1["1050: SIMD kernel wins"] -- fail --> X1["Deferred"]
  G2["1051: real scene with 2,000 draws or more"] -- not found yet --> X2["Deferred"]
  G2 -- found --> B2["Build 1051"] --> G3["1052: MDI beats shared buffers there"]
```

## Reopen triggers

- **1050:** a profile shows one arithmetic kernel at 0.5 ms or more per frame, in memory that is already contiguous.
- **1051:** a shipped game or kit records 2,000 or more draws per frame, all passes together, after batching.
- **1052:** 1051 is merged, and the same scene still spends 0.5 ms or more on draw submission.
- **Occlusion:** `?tnOcclusion=measure` reads a median would-cull share of 20% or more on a forest pose. The forest was not measured in PRD-489.

## Left out

| Item | Reason |
| --- | --- |
| ISPC | It missed the 20% margin over Highway in every arm, and it adds a compiler to each platform build. |
| enkiTS | `JobPool` already does fork-join. |
| bgfx radix sort | `render_database.cpp` already has a radix path. |
| wgpu, Diligent, direct Vulkan, a Rust rewrite | No measured gain over Dawn on this engine. |

[PRD-386](../critical/PRD-386-gpu-driven-rendering-compute-culling-and-indirect-draws.md) keeps its compute cull work. Its indirect submission boxes wait for 1051 and 1052.
