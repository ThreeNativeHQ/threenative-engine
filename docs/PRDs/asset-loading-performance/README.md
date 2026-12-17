# Asset loading performance

Start with **[PRD-962, boot and splash](PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md)**. [PRD-860, repeat launch](../done/PRD-860-a-repeat-web-run-is-ready-in-about-a-second.md) is archived: a repeat visit measures 1,022 ms at 20 Mbit/s and 40 ms. Use the same benchmark session to investigate the remaining PRD-962 targets before changing the loader.

The goal is a playable first scene on cold and repeat launches, with correct visuals and smooth movement after reveal. Track time to first paint separately from time to play.

## Finish existing work first

| Order | PRD | First action and exit condition |
| --- | --- | --- |
| 1 | [860 · Repeat web launch](../done/PRD-860-a-repeat-web-run-is-ready-in-about-a-second.md) | Closed 2026-12-16: repeat median 1,022 ms at 20000:40, cold 2,528 ms, Minimal faster on both arms. |
| 2 | [962 · Boot and splash](PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md) | Reuse matching runs. Separate first paint from Wasm startup. Verify the 50 ms splash, 1,900 ms cold and 900 ms repeat targets and the native cover. |
| 3 | [964 · Parallel decode and uploads](../BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) | Blocked 2026-12-16: every box is ticked, with zero conformance regressions on both owned targets and flythrough p95 at 16.70 ms. The flythrough max frame waits on warm-up (370, 368) and world admission (459). |
| 4 | [370 · Warmup accounting](PRD-370-warmup-counts-what-the-gpu-creates.md) | First finish the shared [367 census](../assets/PRD-367-doctor-explains-shader-compilation.md) needed here and in 368. Verify actual pipeline counts through first draw and doctor output. |
| 5 | [368 · Pipeline persistence](PRD-368-compiled-pipelines-survive-a-relaunch.md) | Check backend support and corrupt-cache recovery before measuring the three Pixel 8 cold-process pairs with the cache-disabled control. |
| 6 | [515 · Native packages](../done/PRD-515-n10-native-gltf-cooked-assets-and-decoders.md) | Closed 2026-12-15: all 7 boxes ticked; the glTF model render matches 6/6 goldens on the NVIDIA GeForce RTX 2080. |

The order sets priority. If a device or upstream failure blocks a check, record the exact blocker, leave the box open and continue with the next independent **existing** item. Return to that check when unblocked. Keep hardware-only work under [BLOCKED](../BLOCKED/README.md) once all local work is done.

## New work after the backlog

| Order | PRD | Decision |
| --- | --- | --- |
| 7 | [991 · Startup critical path](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) | Identify which waits delay play on each target. Use the results to choose the first model and generated asset. |
| 8 | [992 · Prepared static meshes](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) | Deferred 2026-12-16: measured geometry saving is inside run-to-run noise on the forest starter (39 static GLBs, 134,269 vertices: geometry-only parse ≤ 334 ms cold against 3,376 ms spread; whole parse 2,628 ms at 4.8% of cold ready), sailing (29,073 vertices: geometry ≤ 30 ms against 77 ms) and adventure (694 vertices: whole parse 105.5 ms against 208 ms). Reopen when a scene shows geometry work outside noise. |
| 9 | [993 · Persistent derived assets](../done/PRD-993-persistent-derived-assets.md) | 2026-12-16: measured Collectathon repeat ready 1,387 ms hit vs 1,692 ms bypass (305 ms saving outside 200 ms spread; read/validate 33 ms vs rebuild 438 ms); implemented bounded native derived-asset store and memo identity. Done: two desktop processes and concurrent writers reuse one store (V8 player), and the Android emulator recovers after eviction; no native readiness gain claimed. |

Keep an experiment off by default if it misses its PRD's benefit or correctness checks. Record the result and the decision in that PRD. Do not trade faster reveal for a late stall or a larger mandatory download without measuring it.

## First run

From the repository root, prepare a clean production build for each kit. The current CLI requires either `--prepare` or `--dist`. Use this invocation for the older PRDs' kit-only examples.

```sh
out=$(mktemp -d)
for kit in collectathon minimal; do
  pnpm bench:load --kit "$kit" --prepare "$out/$kit" &&
    pnpm bench:load --dist "$out/$kit/$kit/dist" --network 20000:40 --runs 5 --json || break
done
```

Run on the same idle laptop and hardware adapter for baseline and candidate. Alternate builds, keep the network at 20 Mbit/s with 40 ms latency and retain all samples. Five cycles give five cold and ten repeat visits per kit. Compare medians with the same machine's baseline. Use a separate traced run to explain a delay. Remove the temporary builds after recording results.

For each PRD run `pnpm prd:progress <file>` before work and after each phase. Record evidence beside its boxes. Preserve its own acceptance gates and link the archived file here when it closes. A benchmark can support two PRDs only when build, device, conditions and metric match.

## Reuse shipped work

[Browser byte cache](../done/PRD-743-a-large-web-game-plays-after-its-first-scene-downloads-and-keeps-its-bytes-on-disk.md) · [First-scene streaming, archived PRD-860](../done/assets/PRD-860-the-first-scene-plays-before-the-game-finishes-downloading.md) · [Incremental mips](../done/PRD-963-real-incremental-ktx2-mip-and-mesh-streaming.md) · [Pipeline precache](../done/PRD-965-precache-hidden-objects-lods-and-shadow-pipelines.md) · [Default asset cook](../done/PRD-349-the-cook-is-on-by-default.md)
