---
prd_contract: v1
---

# PRD-983 — Encode textures and unwrap UVs on several cores, with the same bytes

**Status:** DONE (2026-12-14)
**Priority:** P2 — After PRD-982 a lightmap cook spent most of its time in one-core work: the KTX2 encode and the xatlas UV unwrap.
**Complexity:** 4 (MEDIUM): 1–5 implementation files (+1), two rebuilt third-party Wasm modules (+2), worker threads (+1). Risk override none.
**Owner:** João
**Depends on:** [PRD-982](PRD-982-lightmap-bounce-light-and-ambient-occlusion.md), whose stage profile named the encode and the unwrap as the cost that is left.

## Context

PRD-982 measured a CUDA lightmap cook: the KTX2 encode was 77% of it and the xatlas unwrap most of
the rest. It kept the encode on one call, because one global ETC1S codebook decides the output,
and it recorded that the vendored encoder has no threads. That last fact was only true of the
build: Basis Universal ships a threaded encoder target (`basis_encoder_threads.js`), and its
threads split the work inside one encode, with one codebook. xatlas has a task scheduler too,
turned off in the xatlasjs build (`-DXA_MULTITHREADED=0`).

Both upstreams were checked for byte identity before any code changed:

| Encoder | Thread counts | Result |
| --- | --- | --- |
| Native `basisu` ETC1S, 4 images | 1 and 24 | same bytes |
| Threaded Wasm ETC1S, 3 images to 4096² | 1, 2, 4, 8, 16 | same bytes as the single build |
| Threaded Wasm plain UASTC, 2 images | 1 and 4 | same bytes |
| Threaded Wasm RDO UASTC | 1, 2 and 4 | **different bytes for each count** |
| Threaded xatlas, room at 3 sizes | 1, 2, 4, 8, 23 | same atlas as npm xatlasjs 0.2.0 |

## Solution

- **Encoder:** the threaded Basis build replaces the single build. One build is enough, because on
  one thread it writes the same bytes. `scripts/basis-encoder-node-threads.patch` lets it run on
  Node and start the caller's thread count with the module: a thread that starts while the encode
  blocks the main thread would wait forever for its worker. Images of 256² and more use threads.
  RDO UASTC stays on one thread, because its bytes depend on the thread count.
- **Unwrap:** `scripts/build-xatlas.sh` rebuilds xatlasjs 0.2.0 (its npm gitHead) with pthreads,
  `-O3` and no assertions. `scripts/xatlas-thread-count.patch` takes the thread count from the
  caller, at least 2: with 1, upstream's scheduler still starts a worker at an index past its
  per-thread arrays and corrupts memory. The pass makes the module once per thread, because a
  module per pass would leave its threads running, and frees the atlas before the bake's first
  `await`.
- **Thread budget:** `cookThreadBudget` gives the main thread the cores, at most 8. A compile pool
  worker gets `floor(cores / concurrency)`, so a 12-worker cook does not start 96 threads.
- **Fail closed:** without its thread file the Basis module never finishes loading, so a missing
  `basis_encoder_threads.js` throws `TN_ASSETS_KTX2_ENCODER_MISSING` instead of hanging. A missing
  `xatlas.wasm` throws `TN_ASSETS_LIGHTMAP_XATLAS_MISSING`.
- **Heap views (found in review):** `api.mjs` reads the module's exported heap views. An unwrap
  thread that grows the shared memory leaves this thread's views at the old length, and a read past
  it returns an empty array. The pass rebuilds the views from the exported `wasmMemory` before
  `api.mjs` reads or writes, and rejects an unwrap whose index count changed. The Basis glue does
  not need this: its embind readers refresh their views first, and the encoder reads no view.
- **16-bit limit (found with the review test):** xatlasjs returns 16-bit indices. An unwrap whose
  seams push a primitive past 65,536 vertices wrapped its indices into garbage, and the bake then
  ran for over 30 minutes. HEAD had the same limit. The pass now rejects that unwrap with
  `TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED`.

The bytes do not change, so `KTX2_ENCODER_VERSION` and every cache key stay as they are.

## Non-Goals

- Threads for RDO UASTC. Its output would then depend on the machine.
- A new encode or unwrap algorithm. This PRD changes time only.

## Execution Phases

#### Phase 1: Threaded KTX2 encode

- [x] The threaded Basis build is reproducible and replaces the single build. proof: `BASIS_UNIVERSAL_DIR=<1b33fd50 checkout> bash packages/assets/scripts/build-basis-encoder.sh`, both hashes `OK`
- [x] Six encodes keep the single build's bytes, and RDO UASTC stays single-threaded. proof: `pnpm exec vitest run packages/assets/__tests__/cook-threads.spec.ts`, 9/9. With the RDO guard removed, the RDO pin goes red (`b6c7…` became `d050…`)
- [x] A missing thread file fails with a named error, not a hang. proof: `package-dist.spec.ts` with `dist/basis_encoder_threads.js` removed fails with `TN_ASSETS_KTX2_ENCODER_MISSING` in 2 s (before: a 120 s timeout)

#### Phase 2: Threaded UV unwrap

- [x] The threaded xatlas build is reproducible. proof: `XATLAS_JS_DIR=<517dae99 checkout> bash packages/assets/scripts/build-xatlas.sh`, both hashes `OK` on two builds
- [x] The lightmap cook keeps HEAD's GLB (which carries the UV2 atlas) and KTX2 bytes, in source and from `dist/`. proof: `cook-threads.spec.ts` and `package-dist.spec.ts`, pins `4b247fca…` and `f23c9f9a…`. `blockAlign: false` turns the GLB pin red, and a removed `dist/xatlas.cjs` turns the dist test red
- [x] Two concurrent passes on one thread keep their own atlas. proof: `cook-threads.spec.ts`. An `await` inside the atlas window turns it red (`RuntimeError: Aborted()`)

- [x] A large mesh keeps every triangle when an unwrap thread grows the Wasm memory. proof: `lightmap-large-unwrap.spec.ts`, a 33k-vertex grid cooks to HEAD's GLB `3f72c773…` and KTX2 `f83cc970…`. Without the heap-view refresh it fails with `TN_ASSETS_LIGHTMAP_ATLAS_INVALID: … returned 0 indices for 135000`
- [x] An unwrap past 65,536 vertices fails with a named error instead of a corrupt cook. proof: `lightmap-large-unwrap.spec.ts`, a 215-cell grid is rejected with `TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED` in 10 s. Without the guard the cook resolves with wrapped indices

#### Phase 3: Net gain

- [x] A paired A/B of HEAD against this branch shows a faster lightmap cook with the same bytes. proof: the whole lightmap pass, run in A B B A order, with the same GLB and KTX2 hashes in all 20 runs (host load 41–85 on 22 threads):

  | Cook | HEAD median | Branch median | Change |
  | --- | --- | --- | --- |
  | CPU, 3692x4296 | 59.1 s | 39.2 s | −34% |
  | CPU, 2056x2072 | 22.2 s | 16.2 s | −27% |
  | CUDA, 3692x4296 | 56.3 s | 41.5 s | −26% |
  | CUDA, 2056x2072 | 17.1 s | 16.4 s | −4%, inside the noise |
  | Default (`auto`, bounce light), 1036x1036 | 23.4 s | 19.6 s | −16% |

  The encode alone, timed again after each pass, fell from 31.4 s to 23.2 s (CPU, 4096) and from 12.6 s to 8.5 s (CPU, 2048). The unwrap alone fell from 5.0 s to 1.5 s on the 65 264-triangle room. The small CUDA row gains least, because its 2.2 s unwrap and 10 s encode ran beside a loaded host.

## Acceptance Criteria

- [x] Every cooked byte is the same as before: the encoder pins, the lightmap cook pins and the existing determinism gate at concurrency 4. proof: `pnpm exec vitest run packages/assets/__tests__/cook-threads.spec.ts packages/assets/__tests__/determinism.spec.ts`
- [x] A lightmap cook is faster on every backend measured. proof: the Phase 3 A/B, 4–34% faster on all five rows

## Decisions

- 2026-12-14, implementing agent: the threaded Basis build replaces the single build instead of
  shipping beside it. On one thread it writes the same bytes, so the Basis files grow by 40 KB
  instead of 3.3 MB. The rebuilt xatlas adds 290 KB.
- 2026-12-14, implementing agent: xatlas runs at least 2 threads, so a pool worker whose share is
  one core runs one extra thread during an unwrap. This is accepted, because the upstream scheduler
  corrupts memory with 1.
- 2026-12-14, implementing agent: the `xatlasjs` dependency stays for `api.mjs`, its JavaScript
  wrapper. Only the Wasm module and its glue are rebuilt.
