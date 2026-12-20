# Work the engine can take off the developer

Start with [994](../done/PRD-994-standalone-asset-reuse.md). It has a deterministic test for saved work and needs no gameplay API. All four are independent proposals. The order reflects confidence in the benefit, not a dependency chain.

| Order | What a game author can stop doing | What proves the engine did it |
| --- | --- | --- |
| 1 · [994](../done/PRD-994-standalone-asset-reuse.md) | Find identical images and sounds and rewrite references | One encode and one physical output per equivalent group |
| 2 · [995](../done/PRD-995-sky-preparation.md) | Prime cloud noise and maintain a cache key in each scene | Photo sky does zero cloud work. A repeat procedural launch skips generation on a valid hit |
| 3 · [996](../done/PRD-996-scene-cleanup.md) | Mirror every setup call in scene exit and error paths | Each owned resource released once even after a failed entry |
| 4 · [997](../done/PRD-997-model-alias-decode.md) | Track which model names share a file and manage a private cache | One decode for equivalent live aliases, independent mutable instances |

## Existing work to reuse

- [377](../assets/PRD-377-auto-lod-is-on-by-default.md) owns automatic LOD. [397](../assets/PRD-397-build-time-content-pipeline.md) measured runtime batching already. Revisit merging only with new evidence.
- [991](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) owns startup measurement. [992](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) changes the packaged representation. [993](../done/PRD-993-persistent-derived-assets.md) owns persistent generated buffers. These proposals can use the current formats and stores.
- [213](../BLOCKED/requires-physical-device/PRD-213-gpu-memory-is-accounted-and-bounded.md) owns GPU accounting. Cleanup here addresses who releases a resource.

## How to qualify a default

Use the ordinary scaffold with no new settings. Compare to the named bypass on the same inputs, record the actual work avoided and the reason for every skip or override. Keep authored intent when eligibility is uncertain. If the baseline already passes, record the existing proof and drop the redundant change. Counts below describe source occurrences or proposed tests. No speedup has been measured for this batch.

For runtime changes extend an existing scenario or add a focused fixture to the playtest harness. Run the owned web and desktop paths separately. For screen changes use two headed WebGPU runs per arm at matching poses, verify the adapter, label both arms and require a fresh visual judge to find no regression per frame or overall. Record results in the relevant PRD or PR.
