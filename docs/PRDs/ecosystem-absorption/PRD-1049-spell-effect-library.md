---
prd_contract: v1
---

# PRD-1049 — 104 stylized spell effects ship as engine capabilities

**Status:** IN PROGRESS
**Complexity:** 6 (HIGH) — new shader translator (+3), 104 public factories (+3).
**Owner:** João
**Depends on:** None

## Context

João asked on 2026-12-27 to integrate [00vchannel/00GameDevs-VFX-Library](https://github.com/00vchannel/00GameDevs-VFX-Library). The pin is `c3aaa68745cd712c7aee22b79733e6100cc2407a`, MIT. It holds 107 effects in 45 runtime modules for three r187 on WebGL2.

The effects are GLSL text in `ShaderMaterial`. The owned C++ engine and `WebGPURenderer` do not take GLSL, so none of the 107 effects draws in a ThreeNative game today. The effects also build and edit their GLSL text at run time: 953 different programs come out of the 107 defaults.

**Placement.** The 60 effects that the engine has already live in `@threenative/core/vfx` (`packages/core/src/vfx/`), and `examples/vfx-gallery` shows them. These 107 effects are the same kind of thing: code and shaders with a clock. They hold no GLB, so the shared Cloudflare asset library is the wrong place.

## Solution

```mermaid
flowchart LR
  Game["createEnergyShield({ size: 2 })"] --> Effect["LibraryEffect: clock, seed, dispose"]
  Effect --> Donor["vendored donor module (MIT)"]
  Donor -->|"GLSL text, uniforms"| Shim["ShaderMaterial on a node material"]
  Shim --> Glsl["glsl/: parse, then lower to TSL"]
  Glsl --> Engine["owned C++ engine, or stock WebGPURenderer"]
```

- One internal translator (`src/vfx/glsl/`) turns the GLSL of these effects into TSL nodes. It fails closed on a construct that it does not know. It is not exported.
- The donor modules stay close to their source, in `vendor/spell-effects/`, so a later upstream version is a diff.
- Each effect is one factory with typed overrides. A game ships only the effects that it imports.

**Alternatives.** A hand port of 953 programs costs weeks and drifts from the donor. `wgslFn` takes four arguments and no textures in the owned engine. Generated TSL files would freeze the shader text that the effects build from their options.

## Non-Goals

- `impact-frame` and `impact-frame-2`. They are post-process passes over the whole screen, and post-processing stays out of core.
- `interactive-ground-fog`. It is a fluid simulation in WebGL render targets.
- The bloom passes that 15 integrated donor effects can draw through their own `render(renderer, scene, camera)`. A game uses its own bloom.
- `setObject` of `sacred-relic-descent` and `starblade-cataclysm`, which mounts a model of the game. The donor patches the WebGL shader of that model, and a node material has no such hook.
- A public GLSL API, a new renderer or an asset upload.

## Acceptance Criteria

- [x] AC-1 [local]: A counted ledger names all 107 donor effects as integrated or excluded with a reason, and a spec fails when a factory and the ledger disagree. — proof: `pnpm exec vitest run packages/core/__tests__/vfx-library.spec.ts packages/core/__tests__/vfx-glsl.spec.ts`, Node 24.22.1: 648 of 648 pass (2026-12-27); the ledger holds 107 rows, 104 integrated and 3 excluded
- [x] AC-2 [local]: Every integrated effect draws and moves on the default web engine with no shader error. — proof: all 104 effects captured at up to four times on the owned Wasm engine, headed WebGPU, NVIDIA RTX 2080 (`nvidia turing`): 415 frames, 0 page errors (2026-12-27). The gallery tour is not proven on this code: its last run stopped at 9 of 104 because the scenario stepped faster than it drew. The longer scenario is not run
- [x] AC-3 [local]: Create, update, seek, stop, reset and dispose work for every effect; buffers stay finite; repeated create and dispose leaks no geometry, material or texture. — proof: `pnpm exec vitest run packages/core/__tests__/vfx-library.spec.ts packages/core/__tests__/vfx-glsl.spec.ts`, Node 24.22.1: 648 of 648 pass (2026-12-27). In the browser, 11 rounds of create and dispose brought the heap back to 133 MB from 219 MB
- [x] AC-4 [local]: Named overrides are validated and change the effect; a wrong name or value throws. — proof: `pnpm exec vitest run packages/core/__tests__/vfx-library.spec.ts packages/core/__tests__/vfx-glsl.spec.ts`, Node 24.22.1: 648 of 648 pass (2026-12-27); one test plays each control of each effect
- [x] AC-5 [local]: A bundle that imports one effect carries no other effect. — proof: the tree-shaking, volume, constraint and build specs: 77 of 77 pass (2026-12-27)
- [x] AC-6 [local]: A gameplay-words search finds the effects. — proof: `pnpm caps:recall` exits 0 (2026-12-27)
- [x] AC-7 [local]: **Gate before the merge.** A fresh visual judge, who did not write the change, compares every integrated effect with the donor at the same pose and time, two runs of ours, and gives a verdict per effect. Each REGRESSION is fixed and judged again, or the effect leaves the library. — proof: three fresh judges, all 104 effects against the donor on the same card. Round 1: 72 pass, 27 minor, 5 fail. Round 2: 68, 34, 2. Round 3, on the final look: 83 pass, 21 minor, 0 fail, overall NEUTRAL (parity). Two runs of round 2 gave 415 of 415 identical images; the final look has one run
- [ ] AC-8 [local]: The effects run on the native desktop engine. — proof: OPEN. The bundle for the native player builds. The run on the desktop player waits for the graphics card

## Decisions

- 2026-12-27 (João): integrate the library as engine VFX, as with PRD-917 and PRD-1028.
- 2026-12-27 (João): "need visual judge to prove this shit was added properly, before absorbing to the engine". AC-7 is a merge gate: the PR stays a draft until the judge passes every effect.
- 2026-12-27 (agent): one translator in core instead of 953 hand ports.
- 2026-12-27 (agent): the lens pass of `rainbow-black-hole` is not a bloom. It bends the screen, so it is the last mesh of the effect and reads the viewport texture.
- 2026-12-27 (agent): 11 donor effects draw into a linear target for their own pass. Their layers mix in linear light (`linear: true`), and so does each shader that reads the picture behind it. The other effects give the sums of a WebGL canvas.
- 2026-12-27 (agent): a donor control that does nothing here is not an override. That is the strength of an unported bloom pass in 12 effects, and `angleDeg`, `speed` and `density` of the indicators, which the donor holds at one value. A spec plays every other control. Eight of them change only the hit and pull answers, and the spec names those.

## Execution Phases

#### Phase 1: The translator draws the donor effects

**Files:** `packages/core/src/vfx/glsl/*`, `packages/core/src/vfx/library/{effect,three}.ts`, `packages/core/vendor/spell-effects/*`.

- [x] The parser and the lowering have red-green unit tests. — covers AC-2 — proof: `vfx-glsl.spec.ts`, see AC-1
- [x] All integrated effects draw on the owned Wasm engine. — covers AC-2 — proof: see AC-2

#### Phase 2: Factories, overrides and discovery

**Files:** `packages/core/src/vfx/library/*.ts`, `packages/core/src/vfx/index.ts`, `scripts/fixtures/vfx-library-107-effects.json`, `examples/vfx-gallery/src/scenes/*`.

- [x] Every integrated effect has one documented factory with typed, validated overrides. — covers AC-1, AC-4 — proof: see AC-1 and AC-4
- [x] Lifecycle, leak, seed and tree-shaking specs pass. — covers AC-3, AC-5 — proof: see AC-3 and AC-5
- [x] The gallery and the capability search show the effects. — covers AC-6 — proof: `?scene=library` in the gallery, and AC-6
- [x] The root rule, `packages/core/AGENTS.md` and `CHARTER.md` name the exception. — covers AC-6 — proof: `pnpm sync:agents --check` and `pnpm check:docs` exit 0

#### Phase 3: Proof

- [x] Same-pose frames of ours and the donor, with an independent visual verdict. — covers AC-7 — proof: see AC-7
- [ ] An independent code review has no open blocking finding. — covers AC-1, AC-3 — proof: OPEN. The review said "approve with fixes": 14 findings, no blocker. 12 are fixed, 2 are declared. The colour rule and the draw order changed after it and have no second review
- [ ] CPU, frame time, draws and resources are measured on a light and a heavy scene. — covers AC-2 — proof: OPEN. One run on a loaded PC: 16 mixed effects cost 6.3 ms of update and 4.3 ms of render CPU (median). Its frame times do not count, because the empty scene ran at 33 ms
- [ ] Native desktop proof, or the exact open gate. — covers AC-8 — proof: OPEN, see AC-8
