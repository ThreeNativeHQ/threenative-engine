---
prd_contract: v1
---

# PRD-943 — Capability detail carries the type surface, and the bake kit covers what agents hand-write

**Closed:** 2026-11-30 at `34880476e`, PR #820, archived to `done/`.

**Status:** DONE — 2026-11-30. Every phase and acceptance box verified.
**Priority:** P2
**Complexity:** 3 (LOW) — 1-5 implementation files (1): `build-capability-manifest.ts`, `engine-mcp` detail, `core/src/bake.ts`, the racing template; crosses the MCP server release boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Related: Studio PRD-139 (`threenative-live-studio`, points Studio's prompts at `@threenative/core/bake`), PRD-926 (done, added `@threenative/core/bake`)

## Context

Source: Studio's local loop traces in `threenative-live-studio/loop-data/local/` on 2026-11-29: about 150 runs,
23,308 tool calls, plus the git diff from the scaffold commit to HEAD of 120 game repos. Studio PRD-139 has the method.

**1. Agents read the types because the detail answer has none.**

- Sol made 1,770 reads in `node_modules/@threenative/*` and `create-threenative`. The largest groups were `.d.ts` files
  (579 calls, 3.4M chars), `agent-docs` (355 calls, 2.7M chars) and `playtest/dist` JS (185 calls, 1.0M chars).
- In 85 of 147 Sol sessions, an engine MCP call came before the first read in `node_modules`. The MCP was used first and was not enough.
- The `rg` patterns ask for option fields and members: `interface IRigidBody3DOptions|interface IVehicleBody3DOptions`,
  `forceBrake|setWheelBrake`, `class RigidBody3D|bodyEntered|bodyExited`, `ssrMaxDistance|reflectNonMetals`,
  `interface IPhysicsColliderHandle`.
- Cause: `signature()` (`scripts/build-capability-manifest.ts:453-457`) cuts every declaration at its first `{`.
  655 of 708 catalog entries end in `{ … }`. That is 123 of 124 classes (`export class VehicleBody3D extends RigidBody3D { … }`).
  A function keeps its parameters, but an options interface such as `IExportProceduralGlbOptions` shows only its name.
- The `.d.ts` files already own the facts. The catalog drops them, and the agent rebuilds them with `rg`.

**2. Agents hand-write a bake kit next to the one the engine ships.**

- The game repos hold 101 `scripts/bake-*.mjs` files. 58 use raw `GLTFExporter`, and only 3 use `exportProceduralGlb`.
  The 3 that use it are all from 2026-11-28, after `@threenative/core/bake` shipped on 2026-11-27.
- Most of that gap is Studio's: three Studio prompts still tell agents to use raw `GLTFExporter` plus a `FileReader`
  polyfill. Studio PRD-139 fixes those prompts.
- The engine gaps are real. 17 bake scripts write their own `loft` (a cross-section sweep), across 4 briefs. The racing
  template already has `loftHull` in `templates/racing/src/render/shapes.ts`, but a bake script cannot import game
  `src/`. 31 bake scripts define their own `glass`, `rubber`, `alloy`, `paint` or `carbon` material across 3 briefs.
  `createPbrMaterial` takes raw numbers and names no surface.

Checked and dropped:

- ✅ `SUN_DIRECTION` (61 runs), `SKY_OPTIONS` and the chase-camera constants `BASE_FOV`, `EYE_BACK` and `EYE_UP` (78 runs)
  are template constants that agents retune. `SUN_DIRECTION` sits in 35 templates. Retuning is game work, not a missing abstraction.
- ⚠️ Racing HUD widgets (`Countdown`, `LapPanel`, `Finish.tsx`, `SpeedDial`, `dialArc`) repeat in 10-38 runs, but only
  in the racing brief. 477 of the 751 added files come from that one fixed loop brief. Evidence from one benchmark brief
  is not evidence for an engine API.

## Solution

1. **Detail carries the type surface.** At manifest build, the TypeScript program that already parses each declaration
   also records `members`:
   - for a class: its public constructor parameters and public methods, properties and events, one line each;
   - for a function or constructor: the fields of each options interface parameter (name, type, optional), resolved from the `.d.ts`.
   `engine_capability_detail` returns `members`. `engine_search_capabilities` stays as it is, because its size belongs to
   Studio PRD-136. A member list is capped at 40 lines and 3,000 chars and ends with `+N more in <d.ts path>` when cut.
2. **The bake kit gets `loftSections()` and `pbrPreset()`.**
   - `loftSections(sections, { segments })` moves the racing template's `loftHull` math into `packages/core/src/bake.ts`.
     The racing template imports it from `@threenative/core/bake` and its own copy is deleted.
   - `pbrPreset(name, overrides)` returns `createPbrMaterial` options for `paint`, `glass`, `rubber`, `alloy` and `carbon`.
     The values come from the materials in the template, so there is no new art direction.
   - Both get catalog entries with situations taken from the trace wording ("loft a car body from cross-sections",
     "glass, rubber, alloy material for a baked prop").

Risks:

- ⚠️ `capabilities.json` gets bigger. Only detail answers carry `members`, so search answers keep their size.
- ⚠️ Moving `loftHull` changes the racing template. A pixel diff of the template's first frame must stay equal.

## Non-Goals

- Search answer compaction (Studio PRD-136).
- Racing HUD widgets, camera framing solvers and look presets. The evidence is from one benchmark brief or is retuning.
- Docs for the playtest runner's internals. The 185 `playtest/dist` reads ask for step syntax (`holdTicks`, `atSteps`,
  `SUPPORTED_STEP`). AC-1 covers it when the scenario types are catalog symbols. If they are not, that needs its own PRD.

## Acceptance Criteria

- [x] AC-1 [local]: `engine_capability_detail` for `VehicleBody3D` lists `IVehicleBody3DOptions` fields (`mass`, `wheels`, `shape`) and the public brake and steering members, and for `exportProceduralGlb` lists the `IExportProceduralGlbOptions` fields — proof: `pnpm vitest run packages/engine-mcp/__tests__/search.spec.ts scripts/__tests__/capability-manifest.spec.ts` — Evidence: 167 passed. `VehicleBody3D` members: `options.object`, `options.entity?`, `options.physics?`, `options.world?`, `options.shape`, `options.mass?`, `options.forwardAxis?`, `options.wheels`, `options.collisionLayer?`, `options.collisionMask?`, `object`, `wheels`, `engineForce: number`, `brake: number`, `steering: number`, `speed: number`, `setWheelFrictionSlip(index: number, frictionSlip: number): void`, `wheelFrictionSlip(index)`, `wheelContact(index)`, `wheelSuspensionLength(index)`, `wheelRotation(index)`, `teleport(position, yaw): void`, `dispose(): void`; no `#` field reaches the answer. `exportProceduralGlb` members: `root: Object3D`, `outPath: string`, `options.groundToZero?: boolean`, `options.merge?: boolean`, `options.prompt: string`, `options.validateBounds?: { readonly max?: number; readonly min?: number }`.
- [x] AC-2 [local]: No class entry in the rebuilt `capabilities.json` has an empty `members`, and no `members` exceeds 3,000 chars — proof: `pnpm vitest run scripts/__tests__/capability-manifest.spec.ts` — Evidence: 124 class entries, 0 with an empty list (the one upstream `three/webgpu` row resolves its members from `@types/three`). Longest list 2,653 chars (`PhysicsDirectSpaceState3D`); 23 lists are cut at the 40-line cap and end `+N more in node_modules/<package>/dist/<file>.d.ts`. 5,218 member lines over 627 entries.
- [x] AC-3 [local]: A bake script in a fresh racing scaffold imports `loftSections` and `pbrPreset` from `@threenative/core/bake`, writes a `.glb` through `exportProceduralGlb`, and the file loads with `tnOrigin: "procedural"` — proof: `pnpm vitest run packages/core/__tests__/bake.spec.ts` — Evidence: 7 passed. `packages/core/__tests__/bake.spec.ts` lofts a three-section hull, paints it with `pbrPreset("paint")`, exports through `exportProceduralGlb` and reads back `asset.extras = { tnOrigin: "procedural", tnPrompt: "lofted car body" }`, 108 triangles, grounded (`minY: 0`).
- [x] AC-4 [local]: The racing template uses `loftSections` from `@threenative/core/bake`, keeps no own loft copy, and its first frame pixel-diffs equal to the frame before the change — proof: template playtest frame capture + pixel diff — Evidence: the kit's `loftHull` and its `ringPoint`/`RING_SEGMENTS`/`RING_SHARPNESS` are deleted (`racing-bake-kit.spec.ts`); `shapes.ts` imports `{ type ILoftSection, loftSections }` from `@threenative/core/bake` and keeps only `CAR_STATIONS`/`CABIN_STATIONS`. The moved math is byte-identical: the pre-change `loftHull` (copied from `74c7859ac`) and `loftSections(CAR_STATIONS)` produce the same 3,240 positions (`Object.is`) and the same normals. Frames: a fresh racing scaffold, `pnpm build:web` exit 0, headed Chromium on the real adapter (`vendor: nvidia`, `architecture: turing`), capture settled 6 s after startup, two runs per arm (`/tmp/prd943-visuals`, contact sheet given to a fresh judge). Mean absolute channel delta: 0.194 within BEFORE, 0.147 within AFTER, 0.143 and 0.064 BEFORE-vs-AFTER — the cross-arm difference is at or below run-to-run noise, so the frame is unchanged within the instrument's resolution. The only structured differences are the wall-clock timer and leaderboard digits. Visual judge (fresh read-only subagent, criteria set first): both pairs IDENTICAL, OVERALL NEUTRAL. Browser cost: 35 chunks before and after, total JS 3,905,179 -> 3,905,346 bytes (+167 B, the app chunk only), no `externalized for browser compatibility` warning for `node:fs`/`node:path`; `GLTFExporter` does not reach the bundle. `capabilities.json` grew 769,921 -> 1,027,427 bytes (+33%), all of it `members` on 627 entries (5,218 lines, cap 40 lines/3,000 chars).
- [x] AC-5 [local]: `engine_search_capabilities` with "loft a car body from cross-sections" and with "glass and rubber material for a baked prop" returns the new symbols in its top 3 — proof: `pnpm vitest run packages/engine-mcp/__tests__/search.spec.ts` — Evidence: 137 passed. "loft a car body from cross-sections" returns `loftSections` at rank 1 (score 1.625, the only hit); "glass and rubber material for a baked prop" returns `pbrPreset` at rank 1 (1.215), ahead of `createPbrMaterial` (0.766).

## Integration Ledger

PR #820 also clears two failures inherited from `develop`. Biome formats the browser ABI type. Both PR and base CI built threaded Wasm at 4,457,891 bytes against a 4,456,448-byte cap. With Emscripten 6.0.11, compiling the standard shader emitter at `-Oz` builds 4,333,733-byte single-threaded and 4,343,627-byte threaded modules locally. The single-threaded web host ABI check passed.

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Type surface | Agent → `engine_capability_detail` (`packages/core/mcp/engine-server.mjs`) → `capabilities.json` `members`, built by `scripts/build-capability-manifest.ts` | `signature` stays as the one-line header; agents no longer need `rg` on `.d.ts` for fields | AC-1, AC-2 |
| Bake kit | Agent bake script → `@threenative/core/bake` | The racing template's `loftHull` is deleted, it imports `loftSections` | AC-3, AC-4 |
| Catalog search | Agent → `engine_search_capabilities` | unchanged ranking code, new entries | AC-5 |

## Decisions

- 2026-11-29 (João): one Studio PRD (PRD-139) and one engine PRD (this one). The engine PRD looks for abstractions, not prompt rules.
- 2026-11-29 (João, Claude): Sol has the best outputs, so no rule bans `.d.ts` reads. This PRD puts the facts in the detail answer instead.

## Execution Phases

#### Phase 1: Detail carries the type surface
**Status:** DONE
**Files:** `scripts/build-capability-manifest.ts` (record `members` beside `signature()`), `packages/engine-mcp/src/index.ts` (detail returns `members`), regenerated `packages/core/capabilities.json`.
**Implementation:** Red test first: detail for `VehicleBody3D` asserts option field names. It fails today on `{ … }`. Use the checker the build already holds to resolve option types. Apply the 40-line and 3,000-char cap with a `+N more` pointer.
- [x] Detail answers list option fields and members within the cap — proof: `pnpm vitest run packages/engine-mcp/__tests__/search.spec.ts scripts/__tests__/capability-manifest.spec.ts` — 167 passed. Covers AC-1, AC-2.

#### Phase 2: The bake kit covers loft and material presets
**Status:** DONE
**Files:** `packages/core/src/bake.ts` (`loftSections`, `pbrPreset`), `packages/create-threenative/templates/racing/src/render/shapes.ts` (import, delete the copy), catalog situations.
**Implementation:** Move the math, do not rewrite it. Red test first: a bake spec that imports both symbols fails today. Take the preset values from the template's current materials.
- [x] Both symbols bake a loadable `.glb` and are found by search — proof: `pnpm vitest run packages/core/__tests__/bake.spec.ts packages/engine-mcp/__tests__/search.spec.ts` — `bake.spec.ts` 7 passed, `search.spec.ts` 137 passed. Covers AC-3, AC-5.
- [x] The racing template runs on the moved loft with an equal first frame — proof: template frame capture + pixel diff — covers AC-4: identical geometry bytes, cross-arm frame delta at or below the same-arm noise floor, judge NEUTRAL.
