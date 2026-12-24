# PRD-974 — scriptc compiles game logic over the engine ABI (gate T compiler spike)

**Status:** PARKED (owner, 2026-12-24). The whole-game player gets no more work, and its CI census covers only the starter kit and Midway. Open boxes stay open and unproven. Reopen when the C++ engine runs on an iPhone and measured game code misses the frame budget, or when a paired run on a real game shows a Scriptw win. See [where Scriptw fits](../../../architecture/NATIVE-ENGINE-DECISION.md#8-where-scriptw-fits-assessed-2026-12-24).
**Blocker:** Verdict recorded: park. AC-2 (frame time at most V8) waits on a public column and memory ABI in `tn_abi.h`; see Blocked on.
**Priority:** P3 — Spike parked with a verdict; its one open box (AC-2) reopens only after the column ABI lands.
**Complexity:** 6 (MEDIUM) — new spike module, an external compiler's build boundary, a C adapter over `tn_abi.h`; risk override: none
**Owner:** João
**Depends on:** None (informs [PRD-505](../../native-engine/N05-native-typescript-qualification/PRD-505-n05a-the-language-corpus-compiles-on-linux-x64.md), [PRD-506](../../native-engine/N05-native-typescript-qualification/PRD-506-n05b-three-imports-bind-natively-and-callbacks-are-reclaimed.md) and [PRD-530](../../native-engine/PRD-530-n17-strict-native-typescript-game-packaging.md))

## Context

Gate T compiles game TypeScript to native code with no JS engine. Perry was parked on 2026-10-11
because it ran common TypeScript shapes 7 to 321x slower than V8. On 2026-12-11 the owner asked for
a spike of [vercel-labs/scriptc](https://github.com/vercel-labs/scriptc) (Apache-2.0, 0.5.2,
experimental). Two independent probes (Claude, and agy `gemini-4-neon-high`) measured it in scratch
folders, with benchmark inputs read from `process.argv`:

- Typed game-style TypeScript runs 1.4 to 16.8x faster than V8 (`tsx`): classes 8x, arrays of
  objects 16x, vector maths 4.8x, `Map` 2.2 to 2.7x, closures 1.4x.
- three@0.187 compiled by scriptc runs 70 to 102x slower than V8. three.js ships untyped JavaScript
  (`Object.defineProperties`, untyped arrays), so 67% of reached statements land in scriptc's
  dynamic tier. No flag and no `scriptc types patch` fixes it.
- A call between compiled TypeScript and C costs 2.6 to 4.0 ns (`--ffi` and `--lib`).
- `import ... from "three"` redirected by `tsconfig` `paths` to a typed shim compiles with no game
  edit. `--external-types` works for `coverage` only.
- Gaps: `--lib` rejects any reachable `async` or Promise (`SC4005`); `--ffi` executables allow them
  but scriptc owns `main()`. A dynamic key on a typed interface (`p[k as keyof I]`) aborts the
  process (`SIGABRT`) past `try/catch`. scriptc has no DOM or WebGPU types.

So the open question is not "is scriptc fast" but "is it fast and sound when three.js stays in the
C++ engine and only game logic is compiled". The engine already has that boundary:
`packages/runtime-native/include/threenative/abi/tn_abi.h` (`tn_construct`, `tn_get`, `tn_set`,
`tn_invoke`, `tn_update_matrix`, `tn_set_callback`, opaque handles), implemented in
`packages/runtime-native/src/engine/abi/abi.cpp` and `bindings_scene.cpp`. The JS-free check is
`packages/runtime-native/scripts/inspect-js-free.mjs`.

## Solution

```mermaid
flowchart LR
  G["spike game.ts<br/>import { Mesh } from 'three'"] -->|tsconfig paths| S["three shim (typed TS)<br/>handles + scalar calls"]
  S -->|scriptc --ffi manifest| A["tn_scriptc C adapter<br/>scalar params only"]
  A --> ABI["tn_abi.h<br/>tn_construct / tn_set / tn_invoke"]
  ABI --> E["C++ engine scene graph"]
  G -. same source .-> V["V8 arm: tsx + three@0.187"]
```

1. **C adapter.** scriptc FFI passes scalars, strings, byte spans and opaque pointers, not structs,
   so `tn_value_t` cannot cross directly. A small C file exposes scalar entry points
   (`tn_scriptc_construct(class)`, `tn_scriptc_set_vec3(handle, path, x, y, z)`,
   `tn_scriptc_update_matrix(handle)`, `tn_scriptc_get_f64(handle, path)`,
   `tn_scriptc_set_callback(handle, name, fn, ctx)`) over `tn_abi.h`. It holds no maths.
2. **Typed three shim.** `Object3D`, `Mesh`, `Vector3` and `Scene`, only as far as the workload uses
   them. Each class holds a handle and forwards to the adapter (PRD-506 rule: wrappers adapt, never
   compute). `tsconfig` `paths` maps `three` to the shim, so the workload source is the same file the
   V8 arm runs.
3. **Workload.** 4,000 meshes moved every frame by typed game logic (velocity, bounds, a `Map` of
   entities, one closure per entity), then `updateMatrixWorld`. 300 frames, then a checksum of
   world matrices. Built with `scriptc@0.5.2 build --ffi <manifest>` as an executable, so `async`
   stays legal.
4. **Arms.** scriptc + C++ engine vs `tsx` + three@0.187 on the same source, same host, 3 runs
   each, steady-state frame time after 30 warm-up frames.
5. **Validation scene.** Benefit workload: the 4,000-mesh scene above. Worst-case control: 100
   meshes with 10 property writes each per frame, where the per-call adapter cost dominates and game
   logic is small. Both are reported; the pass bar is on the benefit workload, and the control
   shows the boundary cost the bar would hide.

Risks: scriptc 0.x changes its object ABI between releases (pin `0.5.2`); retained FFI callbacks
must be released explicitly or they leak (the churn box measures this); rendering is not in scope,
so a win here does not yet prove a presented frame.

## Non-Goals

- Rendering or presenting a frame from the scriptc binary. That is PRD-530 work after a positive
  verdict.
- Android arm64 and iOS runs (PRD-507 owns Android).
- Compiling three.js or `@threenative/core` with scriptc. The probes showed three.js is 70 to 102x
  slower compiled.
- Changing any shipped package, template or kit.

## Acceptance Criteria

- [x] AC-1 [local]: The workload built by scriptc runs 300 frames on Linux x64 against the C++ engine through the adapter, and its world-matrix checksum equals the V8 arm's checksum. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --arm scriptc --frames 300 --check-against v8` — Evidence: 2026-12-11, Linux x64, scriptw 0.5.1 (`1372cc9`), engine core libs from `86aa83c051`: `CHECKSUM MATCH`, both arms `-18069.729717` with 4,000 meshes after 300 frames (scriptw median 2.662 ms, V8 0.456 ms, by-name ABI only).
- [ ] AC-2 [local]: The scriptc arm's median steady-state frame time is at most the V8 arm's median on the same host (3 runs each, 4,000 meshes), with the 100-mesh control reported beside it. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --arm scriptw --fast --runs 3 --check-against v8` — Evidence: **not met** (2026-12-11, Linux x64, host load about 21 on 12 cores). 4,000 meshes: by-name 2.55 to 2.66 ms; with `--fast` (numbered calls plus `Object3D.position` in engine memory, `direct.cpp`) 0.77 to 1.30 ms; V8 0.43 to 0.67 ms, so 1.7 to 2.1x slower. 100-mesh control: scriptw 0.019 to 0.035 ms, V8 0.023 ms. Checksums match in every run. A perf profile splits the frame about evenly between engine maths, ABI glue (`getValue`, `setNumber`, handle lookup) and compiled game code; the next lever is `rotation` in engine memory with a change hook, which needs a public memory/column ABI.
- [x] AC-3 [local]: The scriptc binary passes the JS-free inspector. proof: `node packages/runtime-native/scripts/inspect-js-free.mjs --binary <scriptc arm binary>` — Evidence: `JS_FREE_OK` on the 6.8 MB `--fast` binary (sha256 `3fe51cec…`), 2026-12-11; `nm` finds no QuickJS or V8 symbol.
- [x] AC-4 [local]: 10,000 create-register-release cycles of a mesh whose callback captures its own wrapper end with RSS within 10% of the RSS after the first 1,000 cycles. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --churn` — Evidence: `CHURN LEVEL`, RSS +0.31% from round 1,000 to the end (14.76 MB to 14.80 MB) after 10,000 rounds of a mesh whose `onBeforeRender` closure captures it, 2026-12-11, Linux x64. Control: the same loop keeping every mesh alive grows +141% (`CHURN GREW`), so the check sees a leak.
- [x] AC-6 [local]: Under Node 24's V8 (see Decisions, 2026-12-11), the same game-phase scene is timed three ways: vanilla three.js, the Wasm engine through today's JS bridge, and the Wasm engine called by a scriptw WasmGC game module. The median game-phase time of each arm is recorded (3 runs per arm, 30 warm-up frames). proof: `node packages/runtime-native/spikes/scriptc/run.mjs --web --runs 3` — Evidence: `CHECKSUM MATCH` across all arms, 3 interleaved rounds, 4,000 meshes, 2026-12-11, Linux x64, host load 21 to 30. Vanilla three.js 0.59 to 0.74 ms; three through today's JS bridge 1.50 to 2.07 ms; scriptw WasmGC by name 4.0 to 4.9 ms; scriptw WasmGC with numbered calls and `position` in engine memory 1.38 to 2.04 ms. scriptw ties the bridge: the cost is the number of engine crossings (about 12,000 property writes a frame), not the JS glue around them. **Read this as a worst case for call cost, not as a game frame.** The workload is only those writes, with no rendering; the shooter census (2026-10-27) counts about 457 crossings a frame. On whole frames the Stress Lab ledger (`docs/stress-loop/ledger.json`, `real` preset, uncapped, RTX 2080, not one paired window) has the owned Wasm engine level with vanilla at p50 (11.36 ms, #413, 2026-11-25, against 11.39 ms, #357, 2026-11-11) and ahead at p95 (14.99 against 17.29 ms) and p99 (18.55 against 35.65 ms).
- [x] AC-5 [local]: The verdict (adopt for PRD-505/506, or park with the blocking gap named) is recorded in the N05 README and in this PRD's Decisions, citing AC-1 to AC-4 and the kit coverage numbers. proof: `pnpm check:docs` — Evidence: verdict **park**, recorded in Decisions and the N05 README, 2026-12-11; `pnpm check:docs` exit 0.

## Blocked on

- AC-2 (scriptw frame time at most V8): the next lever is engine-owned transforms read and written in place (`rotation` and `quaternion` beside `position`, with a change hook), which needs a public column and memory ABI in `tn_abi.h`; today the spike reaches it only through `engine/abi/abi_internal.h`, which outside executables may not include. Unblocked by a PRD that publishes that ABI.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Compiled game logic drives engine objects | spike `game.ts` → three shim → `tn_scriptc_*` adapter → generated `shim.c` → `tn_construct` (`packages/runtime-native/src/engine/abi/abi.cpp:944`) | New spike path; the V8 adapter (`src/adapters/v8/adapter.cpp`) stays untouched | AC-1 |

## Decisions

- 2026-12-11 (owner): run this spike, option 1 of the scriptc evaluation, after the two probes above.
- 2026-12-11 (agent): spike sources live in `packages/runtime-native/spikes/scriptc/`, outside every
  build target and every shipped `files` list. scriptc runs through `npx scriptc@0.5.2`, not a
  workspace dependency, so the catalog and lockfile do not change. Phase 3 deletes the folder or
  promotes it into PRD-505, by the verdict.
- 2026-12-11 (agent): use the `--ffi` executable mode, not `--lib`, because `--lib` rejects
  `async` (`SC4005`) and every kit's `game.start()` path is async.
- 2026-12-11 (agent): stay on upstream `scriptc`, not the knervous/scriptc fork (npm `scriptw`
  0.5.1). The fork adds a WasmGC target and a native host island, but it did not compile the
  three.js workload (`SC3002: wasmgc backend does not support map key of kind dyn`, also after
  `scriptw project-gen`), its own RESULTS.md puts compiled-in three.js at 17x slower than
  JavaScript at 10,000 meshes, it is one maintainer with no npm provenance, and it is 486 commits
  behind upstream. Revisit its WasmGC target for the web arm only.

- 2026-12-11 (owner): after the fork author's note on building against ThreeNative 0.3.37, the
  spike evaluates the scriptw route (npm `scriptw`, knervous/scriptc). It supersedes the "stay on
  upstream" decision above. Phase 1 may reuse the fork's catalog-driven generator
  (`scripts/bindings/generate.mjs`) instead of a hand-written adapter. On 2026-12-11 the fork's
  stub-engine test (`tests/harness/link-engine.test.ts`) passed 6 of 6 on Linux x64 for Node and
  WasmGC (with `FORCE_COLOR` unset).
- 2026-12-11 (agent): AC-6 runs under Node 24 instead of headless Chromium. The game phase draws nothing and never touches WebGPU, and Node runs the same V8, so Chromium adds a page, a bundle and COOP/COEP headers (needed for the shared memory) without changing what is measured. A render-phase comparison would need Chromium and is not in this PRD.
- 2026-12-11 (owner): the web arm is in scope as a measurement (AC-6). A profile on 2026-10-12 put
  the Wasm engine page's game phase at 5.05 ms against 1.75 ms for plain three.js, mostly the JS
  bridge, which a WasmGC game module calling the engine Wasm-to-Wasm would remove. Run it after
  Phase 1.

- 2026-12-11 (agent): **verdict: park scriptw as the gate T compiler; do not adopt it for PRD-505/506 now.**
  What works: the fork's generator binds our `catalog.json` to `tn_abi.h` with no hand-written
  adapter; a game with no JS engine runs on the real engine with world matrices equal to V8's (AC-1,
  AC-3); mesh and closure cycles are reclaimed (AC-4); a WasmGC game links the engine's Emscripten
  module and calls it Wasm to Wasm (AC-6). What blocks adoption: game code runs 1.7 to 2.1x slower
  than V8 per frame at 4,000 meshes (AC-2), and no kit compiles: 22 of 129 kit files compile clean
  and no `game.ts` or `main.ts` passes the type check (Phase 3). Most blockers are ours: catalog gaps
  (about 61 files), TSL bindings over the existing `tn_tsl.h` (11 files), and `@threenative/core`
  itself (10 to 27 files). The rest are scriptw language gaps (default exports, `Map<string,
  Material>`, `readonly` arrays, `performance`), reported to the fork's author, not forked. Reopen
  after the column ABI and the catalog gaps land, and the fork publishes its native target.
- 2026-12-11 (agent): the spike folder `packages/runtime-native/spikes/scriptc/` stays as the
  reproducer for AC-2 and AC-6, outside every build target. A squash merge would drop a commit that
  only held it, so deleting it would lose the proof commands.
- 2026-12-11 (agent): kit coverage ran through scriptw's own `analyze()` (the generator's
  `entry.ts`, `conditions: ["wasmgc"]`) instead of `npx scriptc@0.5.2 coverage`, because the
  bindings that redirect `three` to the engine exist only in scriptw.

## Execution Phases

#### Phase 1: Compiled game logic moves engine meshes
**Status:** DONE
**Files:** `packages/runtime-native/spikes/scriptc/` — `bindings.json` (generator config: prefix `tn`,
by-name calls), `context.c` (`tn_context()`), `parts.ts` (hierarchy members, from the fork), `game.ts`
(workload), `run.mjs` (generate, build, run, compare). Generated files and binaries go to `SPIKE_OUT`.
**Implementation:** link the adapter against the engine library that holds `abi.cpp` (find the
CMake target first). Build the arm with `scriptc build --ffi ffi.json --print=native-link-info` and
link with the reported recipe. The V8 arm runs the same `game.ts` under `tsx` with real three.js.
A status code other than `TN_STATUS_OK` from the ABI aborts the run with the diagnostic text.
- [x] The adapter and shim build, and the scriptc arm runs 300 frames with a matching checksum. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --arm scriptc --frames 300 --check-against v8` — covers AC-1. Result: `CHECKSUM MATCH` (`-18069.729717`, 4,000 meshes); the fork's generator produced the classes and the shim from `catalog.json`, so no hand-written adapter was needed.

#### Phase 2: Measure speed, JS-freedom and reclamation
**Status:** BLOCKED
**Blocker:** AC-2 waits on the public column and memory ABI (Blocked on).
**Files:** `packages/runtime-native/spikes/scriptc/run.mjs`, `game.ts`, `churn.ts`, `direct.cpp`, `bridge-three.ts`, `web-host.mjs`.
**Implementation:** frame time from `performance.now()` around each frame, median of frames 31 to
300, 3 runs per arm, arms alternated. Churn mode registers a retained callback per mesh and releases
it through the paired release binding before `tn_object_release`.
- [ ] Median frame time, scriptc arm at most V8 arm (blocked: public column ABI). proof: `node packages/runtime-native/spikes/scriptc/run.mjs --arm scriptw --fast --runs 3 --check-against v8` — covers AC-2. Measured, not met: 1.7 to 2.1x slower than V8 at 4,000 meshes, parity at 100 (see AC-2).
- [x] JS-free inspector passes on the scriptc binary. proof: `node packages/runtime-native/scripts/inspect-js-free.mjs --binary <binary>` — covers AC-3. Result: `JS_FREE_OK`.
- [x] Web game phase timed for vanilla three.js, the Wasm engine with the JS bridge, and the Wasm engine with scriptw WasmGC. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --web --runs 3` — covers AC-6. Result: vanilla 0.59 to 0.74 ms, bridge 1.50 to 2.07 ms, scriptw fast 1.38 to 2.04 ms.
- [x] RSS stays within 10% across 10,000 churn cycles. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --churn` — covers AC-4. Result: +0.31% (control that keeps the meshes: +141%).

#### Phase 3: Kit coverage and verdict
**Status:** DONE
**Files:** `docs/PRDs/native-engine/N05-native-typescript-qualification/README.md`, this PRD.
**Implementation:** run `scriptc coverage` on the game logic of three kits (`platformer`,
`shooter`, `collectathon`) with `three` and `@threenative/core` mapped to typed shims, and count
static coverage, `SC4005` async hits and dynamic-key aborts (`p[k as keyof I]`). Then record the
verdict and delete or promote the spike folder.
- [x] Coverage of the three kits recorded: percent static and every blocker class with its count. proof: scriptw `analyze()` per `src/` file through the generated bindings (Decisions, 2026-12-11) — covers AC-5 input. Result: files clean 5/43 platformer, 11/52 shooter, 6/34 collectathon (22/129, 17%; 3,324 statements, 0 dynamic); no `game.ts` or `main.ts` passes the type check. Blockers, by files: SC0001 missing or unbound `three` members 61; `TN_NATIVE_TS_UNSUPPORTED_EXPORT three#` 21; `three/tsl#` 11 (35 names, e.g. `uniform`, `mix`, `vec3`); SC1010 unresolved `react`/`@threenative/ui` 22; SC2013 `@threenative/core` needs the dynamic engine 10; setter-only `needsUpdate` 6; attribute-map typing 4; SC2001 `Readonly<...>` 4; SC2011 `Record<...>` 2. Behind them: SC1012 default exports, SC1090/SC2009 `Map<string, Material>`, `readonly Vector3[]`, `performance`, DOM globals.
- [x] Verdict recorded in the N05 README and in Decisions, and the spike folder deleted or promoted (kept as the reproducer, Decisions 2026-12-11). proof: `pnpm check:docs` — covers AC-5. Result: park.
