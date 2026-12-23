---
prd_contract: v1
---

# PRD-1028 — Volumetric fire, lava and exhaust join the stock VFX

**Status:** BLOCKED on a native player that matches this base — every other box is done
**Priority:** P2
**Complexity:** 6 (MEDIUM) — 10+ new files in one package (+3), shader port with CPU simulation (+3); risk override: none.
**Owner:** João
**Depends on:** PRD-917 (done)

## Context

`@threenative/core/vfx` has 46 stock effects. All of them are sprites or ribbons. A capability search on 2026-12-23 for a volumetric campfire, a candle flame, a gas ring, shock diamonds, a lava flow, a magma pool, a pyroclastic current and a spreading wildfire returned only sprite fire, or no match.

[FireyJS](https://github.com/maxliebscher/FireyJS/tree/93a4c301167d8f60d8373032b76059d18e4183ad) (MIT, maxliebscher) draws these effects as raymarched or sliced volumes from one shared flow field, with an absolute clock and no per-frame history. João asked to absorb it into the engine VFX (2026-12-23).

FireyJS cannot be a dependency: its peer range stops below `three` 0.188, and it compiles WGSL or GLSL strings with more arguments and textures than the owned engine accepts from `wgslFn`.

## Solution

Port the shader kernels to TSL and the simulations to TypeScript, in `packages/core/src/vfx/`. Each effect is its own factory, so a game ships only what it imports.

```mermaid
flowchart LR
  Clock["ctx.add clock, or effect.update(seconds)"] --> Effect["VolumeEffect (a THREE.Group)"]
  Effect --> CPU["envelope, wind history, fuel field, fire spread, thermal state"]
  CPU --> Uniforms["uniforms + instance attributes + small 3D textures"]
  Uniforms --> TSL["TSL kernels: wood, wick, gas, front, jet, witchfire, arc, exhaust, lava, ash"]
  TSL --> Host["owned engine on web and native, or stock three"]
```

- One object per effect. It is a `Group` that the game adds, moves and disposes. `ctx.add` drives its clock. A game without `ctx` calls `update(seconds)`.
- Named overrides on the call: `seed`, `amount`, `color`, `size`, `lifetime`, plus the options of each effect (ports, wind, preset, heat, path).
- Smoke, sparks and dust stay with the particle effects that exist (`createSmoke`, `createSparkStreaks`, `createEmberFountain`, `createDustCloud`). No second particle manager.
- Root rule 3 names this extension beside the 46 effects.

## Non-Goals

- Donor props (lighter, stove, anvil, dragon head, nozzles) and their generated textures. Two donor images are AI output with no verifiable model terms.
- Donor sound synthesis. The host owns audio. Each effect exposes the state that a sound needs.
- Donor WebGL shaders, scene-depth chord mode, debug views, demo, film and FeldenEngine code.
- A speed claim against the donor.

## Acceptance Criteria

- [x] AC-1 [local]: Each new effect draws and moves in a game that installs the packed packages, on hardware WebGPU with the owned engine. — proof: external consumer run with `adapter.info`, console log and frames — Evidence: ✅ Phase 3 box 1, commit `cdde677f23`.
- [x] AC-2 [local]: Lifecycle, determinism, invalid input, independent instances and resource release hold for each effect. — proof: `pnpm exec vitest run packages/core/__tests__/vfx-volumes.spec.ts` — Evidence: ✅ 55 tests pass at `cdde677f23`. ⚠️ On the owned engine the base keeps the GPU copy of a disposed texture (see Limits).
- [x] AC-3 [local]: A capability search for each effect returns its factory first. — proof: `pnpm caps:recall` — Evidence: ✅ exit 0, Phase 2 box 2.
- [x] AC-4 [local]: A fresh visual judge finds each effect recognizable and close to the donor at a matched pose. — proof: judge verdict on the PR — Evidence: ✅ PASS, all 23 looks NEUTRAL against the donor, Phase 3 box 2. Two still times per look were judged. Motion against the donor was not.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Volumetric effect factories | `import { createWoodFire } from "@threenative/core/vfx"`; first consumer `examples/vfx-gallery` | new; sprite fire stays as the cheap option | AC-1 |
| `FireSpread`, `ThermalBody`, `ThermalStrip` | game code that burns a map or heats metal | new; no engine overlap | AC-2 |
| Asset Library stories | manifest rows for `@threenative/core/vfx` | same source as the 46 | AC-3 |

## Execution Phases

### Phase 1 — Port

- [x] The kernels, simulations and factories are in `packages/core/src/vfx/` with the MIT notice. — proof: `pnpm typecheck && pnpm lint` — ✅ both exit 0 at `cdde677f23`
- [x] Unit tests cover the public API, lifecycle, determinism, bad input, release and tree shaking, and were red first. — proof: `pnpm exec vitest run packages/core/__tests__/vfx-volumes.spec.ts packages/core/__tests__/vfx-tree-shake.spec.ts` — ✅ pass, with the red runs of seven fix rounds kept

### Phase 2 — Discovery

- [x] Rule 3, the charter, the guide and the notices name the extension. — proof: `pnpm sync:agents --check && pnpm check:docs` — ✅ exit 0
- [x] The manifest, API surface, recall corpus and Asset Library list the effects. — proof: `pnpm build && pnpm caps:recall && pnpm exec vitest run packages/create-threenative/__tests__/asset-library.spec.ts` — ✅ exit 0, recall 0.9645

### Phase 3 — Proof

- [x] A clean external game shows the effects in motion on hardware WebGPU. — proof: recording, `adapter.info`, console log — ✅ `minimal` kit from the packed tarballs of `cdde677f23`: owned engine on `nvidia/turing`, 5 views, 16.67 ms p95 frame interval, empty console, recordings on the PR
- [x] An independent judge and an independent code and license reviewer pass the exact commit. — proof: verdicts on the PR — ✅ at `cdde677f23`: visual judge PASS (donor match, web, native), code review APPROVE with one minor limit, license clear

## Blocked on

- A native player that matches this base. The newest one on the desktop is from 2026-12-20, 11 engine commits older, and the task allows no new native build. Unblocked by the next native build of `develop`: run the external game with `--target desktop` on it. ⚠️ On the old player all 5 views pass on Linux (`webgpu:NativeBackend`, RTX 2080) and move between 1.5 s and 3 s. That is a probe, not the gate.
- Android, iOS and Windows are unverified. Each needs its own device or host lane.

## Decisions

- 2026-12-23: the native box became the `Blocked on` line above (rule R3). No matching binary exists, so the box could not be ticked.

## Limits

- Coverage of the 32 donor scenes: 2 ported whole, 27 in part (the fire, not the props or the sound), 2 served by effects that exist, 1 excluded.
- The owned engine keeps the GPU copy of a texture after `dispose()`. A plain box with a plain `DataTexture` does the same on the unchanged base, so the fix belongs in the C++ engine. Per respawn: 0 for lava, magma and exhaust, about 75 KB for wood fire and witchfire, 0.42 MB for the ash flow.
- A backward seek of a spreading fire drops the fires lit after time zero.
- `extinguish()` acts once. It does not put out a fire that the game lights on the grid after a cut. Use `fire.front.extinguish()`, or `ignite()` and then `extinguish()`.
