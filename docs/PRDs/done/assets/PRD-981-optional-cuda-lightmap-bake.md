---
prd_contract: v1
---

# PRD-981 — Bake static lightmaps on an NVIDIA GPU when the build machine has one

**Status:** DONE (2026-12-13)
**Priority:** P2 — The CPU bake took 31.5 s of an 80 s cook for a 65k-triangle room at a 3692x4296 atlas. Large static levels pay that on every rebake.
**Complexity:** 5 (MEDIUM): 1–5 implementation files (+1), a new native child process and toolchain boundary (+2), a GPU kernel that must match the CPU reference (+2). Risk override none.
**Owner:** João
**Depends on:** [PRD-256](../PRD-256-static-light-is-a-standard-baked-asset.md), the CPU bake this PRD accelerates.

## Context

The owner supplied a list of CUDA ideas with suggested ratings. They are hypotheses, not
measurements. The top idea was 5/5: offline lightmap and GI baking. `packages/assets/src/passes/lightmap-bake.ts`
on `origin/develop` (25f370d722) bakes on the CPU in three steps. It rasterizes the UV2 atlas,
shades each texel with Lambert light from every `KHR_lights_punctual` light, and casts one
`three-mesh-bvh` shadow ray per light. A profile of the 2048 room bake put about 45% of the
pass in `raycastFirst` and BVH node tests. No PRD, open PR or branch covered a GPU bake. A
repo-wide search found no CUDA or OptiX code. No OptiX SDK is installed on the build machine,
so this PRD uses the CUDA toolkit that is present (13.5).

## Solution

`assets.models.lightmap.backend` is a new optional key, `"cpu"` (default) or `"cuda"`. The same
key exists on `lightmapPass()`. With `"cuda"`, `bakeStaticLightmap` sends the world triangles and
lights to a CUDA executable over stdin and reads pixels, valid flags and the occluded count from
stdout. The executable is built once from source embedded in
`packages/assets/src/passes/lightmap-bake-cuda.ts`. It has four steps:

1. Count each triangle's covered texels and take a prefix sum. This puts the writes in the CPU's
   order: triangles first, then row-major.
2. Emit the write records and resolve the last writer on each texel with `atomicMax`.
3. Shade one thread per write. Each thread casts any-hit shadow rays through a median-split BVH
   that is built on the host.
4. Copy the result back to the host. Dilation stays in the shared JavaScript.

The kernel repeats the CPU arithmetic in double precision and is built with `-fmad=false`. It uses
three's watertight triangle test against the same Float32-rounded positions, and the
three-mesh-bvh near/far distance check. The output is therefore byte-identical, not just close.

```mermaid
flowchart LR
  Pass["lightmapPass(backend)"] --> Bake["bakeStaticLightmap"]
  Bake -->|cpu default| CPU["rasterize + three-mesh-bvh"]
  Bake -->|cuda opt-in| Runner["lightmap-bake-cuda.ts: nvcc compile once, spawn, no shell"]
  Runner --> Kernel["CUDA: coverage, last writer, shade + BVH any-hit"]
  CPU --> Dilate["dilate + KTX2 (unchanged)"]
  Kernel --> Dilate
```

## Non-Goals

- Multi-bounce GI, AO, irradiance probes and path-traced reference renders. The bake still
  computes direct Lambert light and visibility.
- OptiX, NVIDIA hardware RT cores, NVTT texture processing, WebGPU terrain baking and native
  hardware ray tracing.
- A runtime dependency. Players load the same GLB and KTX2.
- Automatic backend selection. An `"auto"` mode would make the cooked bytes depend on the machine.

## Execution Phases

#### Phase 1: CUDA backend behind the existing bake

- [x] [local, implementing agent] The kernel compiles with the machine's nvcc and runs on the GPU from the asset pass. proof: `TN_REQUIRE_CUDA=1 pnpm exec vitest run packages/assets/__tests__/lightmap-bake-cuda.spec.ts`. Result 2026-12-13: 11/11 pass on an RTX 2080 (sm_75), driver 620.73.04, CUDA 13.5. The cold compile takes 2.7 s and later bakes reuse the cached binary. Red on 25f370d722: 4/9 fail, because the bake has no backend parameter and the pass ignores `backend`.
- [x] [local, implementing agent] CUDA output is byte-identical to the CPU. proof: the same spec covers open and occluded texels, dilated borders, and a chart that crosses the atlas edge. Two charts that overlap in UV are baked in both node orders: the CPU answers differ, and CUDA matches each order. A first-writer mutation of the kernel turns only this case red. The room fixture adds a sun, a ranged point light, a coned spot light, a mirrored non-uniform transform and xatlas seams through `createLightmapPass`. Result 2026-12-13: the pixels, the valid/occluded/dilated counts, the cooked GLB and the KTX2 are all equal. The metadata differs only by `backend: "cuda"`.
- [x] [local, implementing agent] An explicit CUDA request fails closed with the reason. proof: the same spec. Result 2026-12-13: these cases all reject with a named `TN_ASSETS_LIGHTMAP_CUDA_*` error and no texels: no nvcc (`UNAVAILABLE ... no nvcc was found`), a hidden GPU (`CUDA_VISIBLE_DEVICES=""`, `UNAVAILABLE ... no CUDA-capable device`), a truncated request (`FAILED: the request ended early`) and a run past its deadline (`TIMEOUT`). Relative PATH entries are ignored. A cached kernel whose folder others can write is refused.
- [x] [local, implementing agent] The default CPU bake is unchanged. proof: SHA-256 of the 512 room pass output on 25f370d722 against this branch, plus the cacheKey assertion in `lightmap-pass.spec.ts`. Result 2026-12-13: GLB `7fa5fabde67b7806`, KTX2 `f23c9f9aa0f3efc3` and the metadata JSON are identical. `backend: "cpu"` keeps the old cache key, so existing cook-cache entries stay valid.

#### Phase 2: Config, discovery and docs

- [x] [local, implementing agent] Both sides of the config seam accept `backend` and reject other values. proof: `pnpm exec vitest run packages/create-threenative/__tests__/config.spec.ts packages/assets/__tests__/compile-config.spec.ts packages/assets/__tests__/lightmap-pass.spec.ts`. Result 2026-12-13: 226/226 pass across the 4 lightmap and config files. `"optix"` is rejected by the loader (`TN_CONFIG_ASSETS_INVALID`) and by the compiler (`TN_ASSETS_CONFIG_INVALID`).
- [x] [local, implementing agent] Capability search and the assets README describe the backend and its limits. proof: `pnpm exec tsx scripts/build-capability-manifest.ts`, `pnpm check:docs`. Result 2026-12-13: `lightmapPass` lists `options.backend?: LightmapBackend`, a CUDA situation and the development-time constraint.

#### Phase 3: Measure it

- [x] [local, implementing agent] CPU and CUDA bake times on matched room fixtures. proof: `pnpm exec tsx scripts/bench-lightmap-backends.ts --reps 3`, run under the shared GPU slot. Result 2026-12-13 on the final code (after review fixes), median of 3 in A B B A order after one warm-up per arm, with the same atlas, padding and lights (3), and 0 differing bytes at every size:

| Atlas | Triangles | CPU bake | CUDA bake (spawn + transfer + dilate) | CUDA device span | Speedup | Device alloc | Full pass CPU → CUDA |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 544x540 | 2,184 | 473 ms | 273 ms | 130 ms | 1.73x | 5 MiB | 1.8 s → 1.4 s |
| 1036x1036 | 7,824 | 1,992 ms | 415 ms | 197 ms | 4.79x | 17 MiB | 4.8 s → 3.4 s |
| 2056x2072 | 29,568 | 8,038 ms | 904 ms | 282 ms | 8.89x | 68 MiB | 18.2 s → 11.4 s |
| 3692x4296 | 65,264 | 29,272 ms | 1,930 ms | 796 ms | 15.17x | 249 MiB | 71.8 s → 39.0 s |

Hardware: NVIDIA GeForce RTX 2080 8 GiB (driver 620.73.04, CUDA 13.5, sm_75), Linux 7.3.6, Node 20.19.6. The host load average was 12 at the start and 11 at the end because other lanes shared the CPU. An earlier run on the first commit, at load average 29, gave 1.49x, 4.01x, 12.87x and 14.04x, also with 0 differing bytes. The cold nvcc compile took 1.7 s and 2.7 s in the two runs. The device span covers the BVH build, upload, kernels and download, but not the process or CUDA context start. The allocation excludes the CUDA context. The full-pass rows include xatlas and KTX2 encoding. Those steps do not change, so the pass gains less than the bake. This is cook time only. Runtime FPS does not change.

## Acceptance Criteria

- [x] AC-1 [local, implementing agent] — An explicit CUDA bake produces the same portable GLB and KTX2 as the CPU, or fails with a named reason. proof: `TN_REQUIRE_CUDA=1 pnpm exec vitest run packages/assets/__tests__/lightmap-bake-cuda.spec.ts`. Result 2026-12-13: 11/11 pass, byte-equal outputs, five fail-closed cases.
- [x] AC-2 [local, implementing agent] — A project that does not set `backend` cooks the same bytes as before and needs no CUDA. proof: the hash comparison and cacheKey test in Phase 1. On a machine with no nvcc the GPU suite is skipped and the toolkit guards still run. `TN_REQUIRE_CUDA=1` turns that skip into a failure. Result 2026-12-13: identical hashes.

## Decisions

- 2026-12-13, implementing agent: plain CUDA, not OptiX. No OptiX SDK is installed. The SDK is gated behind an NVIDIA licence agreement that only the owner can accept.
- 2026-12-13, implementing agent: no visual judge. The CUDA output is byte-identical to the CPU reference and the default output is unchanged, so nothing on screen changes. The bench script writes both atlases as PNGs for anyone who wants to look.
- 2026-12-13, implementing agent: explicit opt-in only, with no crossover policy. The GPU was faster at every measured size, from 544x540 up. A tiny bake (16x16) is still dominated by the about 200 ms CUDA start-up.
- 2026-12-13, implementing agent: Linux and POSIX only for now. The runner looks for `nvcc`, not `nvcc.exe`. Windows support waits for a Windows build machine to prove it.
- 2026-12-13, implementing agent: unselected owner ideas. These stay deferred: photorealistic reference rendering (5/5, it needs path tracing, which this PRD does not add), Strata terrain baking on WebGPU (4/5), NVTT texture processing (4/5) and native hardware RT (4/5, very high complexity). All 3/5-and-lower ideas are out of scope.
