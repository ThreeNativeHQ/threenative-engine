# PRD-1029 — Agents write C++ kernels that the engine runs

**Status:** DONE
**Priority:** P2 — AC-1 to AC-8 are open: a game cannot run its own C++ today, and nothing tells an agent what to do when a hot loop has no built-in.
**Complexity:** 6 (MEDIUM) — 6 to 10 implementation files (2), new module (2), crosses the Vite build and native bundle boundary (2); risk override: none
**Owner:** João
**Depends on:** None (informs [PRD-974](../../BLOCKED/requires-public-column-abi/PRD-974-scriptc-compiles-game-logic-over-the-engine-abi.md))

## Context

When the engine has no built-in for a heavy behavior (a crowd, a flock, a custom solver), an agent has
two choices today: a JavaScript loop over every object, or an engine PR. João asked on 2026-12-23 for a
third: the agent writes C++ in the game, and the engine runs it.

Facts checked on 2026-12-23, Linux x64:

- `@yowasp/clang` (npm, ISC, 104 MB unpacked, no dependencies) is Clang and LLD compiled to Wasm. It
  runs in Node, carries libc++, and compiled a C++20 file with `<vector>`, `<algorithm>` and SIMD in
  2.5 s (4.2 s on the first run). It needs no system compiler.
- It throws `Exit` with code 1 on a source error, and prints the usual `file:line:column` diagnostics.
- A toy all-pairs separation loop over 1,000 agents took 0.79 ms in C++ and 2.1 ms in JavaScript (Node,
  one run, module memory only). This is a reason to spike, not a result for a game.
- `packages/runtime-native/scripts/bundle.mjs` reads the project's own `vite.config.ts`, so a plugin in
  `threenative()` also runs for native bundles. It wraps the bundle in a plain function, so the output
  cannot use top-level `await`.
- `engine_search_capabilities` answers an unmatched search with `GENERIC_GUIDANCE`
  (`packages/engine-mcp/src/index.ts:342`): "write the game-owned behavior in your project's src/".
  `kit-router.md` step 3 says the same. An agent cannot find a C++ path from either.
- `tn_column` in `tn_abi.h` returns null, and the web build does not export `tn_memory`. Direct access
  to engine transforms is therefore not available to a kernel.

## Solution

A kernel is one `.cpp` file in the game. `import flock from "./kernels/flock.cpp"` gives its functions
and its buffers.

```cpp
#include <tn_kernel.h>
TN_BUFFER(float, agents, 4 * 8192)          // flock.agents is a Float32Array over this memory
TN_EXPORT(void, tick)(int count, float dt) { /* ... */ }   // flock.tick(count, dt)
```

```mermaid
flowchart LR
  A["Agent: capability search<br/>finds the kernel row"] --> C["src/kernels/flock.cpp"]
  C -->|threenative Vite plugin| Y["@yowasp/clang"]
  Y -->|error| O["Vite error with file:line"]
  Y -->|wasm, cached by content hash| M["JS module, wasm inline"]
  M --> W["Web page or worker"]
  M --> N["Native V8 bundle"]
  W --> R["bulk copy into instanceMatrix<br/>engine draws, culls, LODs"]
```

1. **Isolated memory.** A kernel has its own Wasm memory. A bad pointer traps in the kernel and cannot
   corrupt the engine. The game copies whole arrays in and out, so the cost is a few crossings a frame.
2. **One compiler for everybody.** The plugin loads `@yowasp/clang` from the game's own
   `node_modules`. The scaffold does not carry it (PRD-942 keeps the scaffold small). A missing
   compiler stops the build with `TN_KERNEL_TOOLCHAIN_MISSING` and the exact install command.
3. **Synchronous start.** The generated module compiles the inline Wasm synchronously, so it works in
   the page, in the game worker and in the native bundle.
4. **Never the look.** A kernel computes numbers. Materials, meshes and shaders stay in game source.

**When to use which layer** (this order is what the authoring layer teaches):

| Need | Layer |
|---|---|
| A built-in covers it | The built-in |
| Ordinary game rules | TypeScript |
| Per-particle or per-vertex work whose result stays on the GPU | TSL compute, `ComputeDrivenRegistry` |
| A measured hot CPU loop over hundreds of items or more, whose result the game reads back | C++ kernel |

**Validation scene.** `examples/game-kernels`: a flock on a uniform grid, drawn as one `InstancedMesh`
on the default Wasm engine. `?arm=js` and `?arm=cpp` run the same algorithm. Benefit workload: 8,000
agents. Control: 50 agents, which charges the copy and the call. Hardware: RTX 2080, headed, paired
runs in ABBA order.

**Verdict: the bar holds** (AC-3). **Pass bar for the spike:** at 8,000 agents the C++ arm lowers the whole-frame CPU time by more than
the run noise, and at 50 agents it is not slower by more than the run noise. If the bar fails, stop
here, record the verdict and do not start Phase 2.

Risks: `@yowasp/clang` tracks LLVM snapshots, so pin the exact version. A kernel can hide an engine
gap, so a kernel that two games repeat becomes an engine built-in.

## Non-Goals

- Kernels that read or write engine memory. That needs a real `tn_column`, and only a measured copy
  cost justifies it.
- Kernel threads, more than one instance per import, or a kernel that calls back into JavaScript.
- Agents that patch or rebuild the engine for one game.
- C++ that draws, or that chooses a look.
- Rust, Zig or AssemblyScript kernels.

## Acceptance Criteria

- [x] AC-1 [local]: A game that imports a `.cpp` file reads its buffers and calls its functions, and a source error stops the build with the file, line and compiler message. proof: `pnpm exec vitest run packages/create-threenative/__tests__/kernels.spec.ts` — 7 passed, 2026-12-23, through a real Vite build and the real compiler
- [x] AC-2 [local]: The flock example runs on the Wasm engine in a real browser with the C++ arm moving the instances. proof: `pnpm --filter game-kernels playtest` — passed 2026-12-23, headed, NVIDIA Turing, 2,000 agents; the same scenario on `?arm=js` fails on `firstX.cpp`
- [x] AC-3 [local]: The spike pass bar holds on the RTX 2080. proof: `node examples/game-kernels/bench.mjs` — 2026-12-23, NVIDIA Turing, headed, ABBA, 4 windows an arm, load 6 to 7. 8,000 agents: whole frame 4.31 ms (3.53 to 6.49) in TypeScript, 2.96 ms (2.37 to 3.01) in C++; update 1.87 to 1.12 ms a tick. 50 agents: 0.84 and 0.84 ms. An earlier run at load 24 to 28 had the same direction with no overlap (14.56 to 24.96 against 10.71 to 12.68 ms)
- [x] AC-4 [local]: `engine_search_capabilities` returns the kernel row for hot-loop situations, and does not return it for ordinary game rules. proof: `pnpm caps:recall` — 173 of 179 rows, the 4 new hot-loop rows all found, no regression, 2026-12-23; score, patrol, chase, wave, door, navmesh crowd and spark searches do not return it
- [x] AC-5 [local]: A cold agent with only a scaffolded kit and a brief that needs a large flock finds the capability, writes a kernel and gets a green playtest without a hint. proof: one `pnpm sandbox` run, with the search call and the `.cpp` file named in the PR — 2026-12-23: from a brief for 6,000 starlings that did not name C++, the agent read `cpp-kernels.md`, installed the compiler, wrote `src/kernels/flock.cpp` and passed its own `hunt` playtest in the browser. It found the worker bug on the way
- [x] AC-6 [local]: A wrong function or buffer name on a kernel fails `tsc`. proof: `pnpm exec vitest run packages/create-threenative/__tests__/kernels.spec.ts` — TS2551 on a wrong name and TS2554 on a missing argument, 2026-12-23
- [x] AC-7 [local]: The same example runs 300 frames on the Linux desktop V8 host with the kernel active. proof: `pnpm --filter game-kernels playtest:desktop` — 300 frames, exit 0, 2026-12-23, published 0.3.44 player, software Vulkan (`--allow-software`)
- [x] AC-8 [local]: The same example runs on the Android V8 emulator with the kernel active. proof: `pnpm --filter game-kernels playtest:android` — 300 frames, exit 0, 8,000 agents, 2026-12-23, API 35 x86_64, published 0.3.44 runtime, software GPU. The JavaScript form passed the same run in the same app

## Not verified (no acceptance criterion needs it)

- iOS on a real device or simulator — unblocked by a Mac with Xcode. The JavaScript form that iOS gets ran in JavaScriptCore (WebKitGTK 4.1, JIT off, 2,000 agents) with the same positions as the TypeScript twin, 2026-12-23. It took 16.4 ms a tick there against 12.9 ms for TypeScript, so iOS gets the behavior and not the speed. Native speed there needs the kernel compiled to arm64 and linked at package time.
- Windows and macOS builds: not run. The compiler is WebAssembly from npm on every host — unblocked by one build on each.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Kernel import | Game `import x from "./x.cpp"` → `threenative()` in `packages/create-threenative/src/kit-plugins.ts` → `kernels.ts` | Nothing; a `.cpp` import fails today | AC-1, AC-2 |
| Discovery by search | `engine_search_capabilities` → row from `scripts/tooling-capabilities.ts` in `packages/core/capabilities.json` | Nothing | AC-4 |
| Discovery on no match | `GENERIC_GUIDANCE`, `packages/engine-mcp/src/index.ts:342` | Text extended with the layer order | AC-5 |
| Discovery in a kit | `agent-docs/kit-router.md` step 3 → `agent-docs/references/cpp-kernels.md` | "the game writes it in `src/`" extended | AC-5 |
| Native bundle | `packages/runtime-native/scripts/bundle.mjs` reads the same Vite config | Nothing | AC-7, AC-8 |

## Decisions

- 2026-12-23 (João): the work lives in the engine, not in a game.
- 2026-12-23 (João): the authoring layer must tell agents about this capability, "otherwise agents wont know". It is Phase 2.
- 2026-12-23 (Claude): isolated memory with bulk copies, not shared engine memory. A stray write in shared memory corrupts the engine, and `tn_column` does not exist yet.
- 2026-12-23 (Claude): `@yowasp/clang` for every machine instead of the system `clang`. The system compiler has no libc++ for Wasm, and two compilers give two results.
- 2026-12-23 (Claude): the plugin writes `flock.cpp.d.ts` beside the source. TypeScript already reads that name for `./flock.cpp`, so no kit needs a new compiler option.
- 2026-12-23 (Claude): the row has no `C++` alias. Search reduces it to an empty word that matches every query; the manifest check caught it.
- 2026-12-23 (Claude): Phase 2 text is written on the branch before the verdict, because the desktop is reserved for a release. It does not merge if AC-3 fails.
- 2026-12-23 (João): the feature must work "smoothly cross platform". A target whose engine has no WebAssembly gets the same kernel converted to plain JavaScript (`binaryen`, installed by the game only for such a target) instead of a refused build.
- 2026-12-23 (Claude): no 64-bit integers in exported functions (`TN_KERNEL_INT64`). The JavaScript form cannot pass them.
- 2026-12-23 (Claude): the kernel plugin mounts itself in `worker.plugins` too. The cold agent of AC-5 found that a standard kit, which runs its game in a worker, could not build with a kernel.
- 2026-12-23 (Claude): do not advertise the capability before the spike passes. A row for something that does not pay sends agents to the wrong layer.

## Execution Phases

#### Phase 1: The spike — a game runs its own C++ on the web, and we know whether it pays
**Status:** DONE
**Files:** `packages/create-threenative/src/kernels.ts` (new: plugin, header, generated module), `packages/create-threenative/src/kit-plugins.ts` (register), `packages/create-threenative/__tests__/kernels.spec.ts` (new), `examples/game-kernels/` (new: scene, both arms, playtest, bench)
**Implementation:** compile through `@yowasp/clang` from the game root; pass the kernel and the headers beside it; cache by content hash; emit a synchronous module with typed-array getters; stub system imports with a named refusal.
- [x] Kernel import, buffers, recompile on a source or header change and error reporting work. proof: `pnpm exec vitest run packages/create-threenative/__tests__/kernels.spec.ts` (7 passed) — covers AC-1
- [x] The flock example plays on the Wasm engine. proof: `pnpm --filter game-kernels playtest` (passed) — covers AC-2
- [x] Verdict recorded against the pass bar: it holds. proof: `node examples/game-kernels/bench.mjs` — covers AC-3

#### Phase 2: The authoring layer — an agent finds it, picks it for the right job and writes it correctly
**Status:** DONE
**Files:** `scripts/tooling-capabilities.ts` (row), the recall corpus that `scripts/capability-recall.ts` reads (hot-loop rows, and ordinary-rule rows that must reject it), `packages/engine-mcp/src/index.ts` (`GENERIC_GUIDANCE`), `packages/create-threenative/agent-docs/kit-router.md` (step 3), `packages/create-threenative/agent-docs/references/cpp-kernels.md` (new: layer order, one complete example, the copy pattern, error codes), `packages/create-threenative/agent-docs/references/performance-basics.md` (link), `packages/create-threenative/src/kernels.ts` (generated `<name>.cpp.d.ts` types)
**Implementation:** the row's constraints say "measure first", "copy arrays, not objects" and "do not keep a buffer view across calls". Each `TN_KERNEL_*` error names its fix, because an agent reads the error before the guide.
- [x] Search returns the row for the right situations only. proof: `pnpm caps:recall && pnpm capabilities:check` (both green) — covers AC-4
- [x] A wrong kernel name fails `tsc`. proof: `pnpm exec vitest run packages/create-threenative/__tests__/kernels.spec.ts` — covers AC-6
- [x] A cold agent reaches a working kernel without a hint. proof: one `pnpm sandbox` run — covers AC-5

#### Phase 3: The same kernel runs in native builds
**Status:** DONE
**Files:** `packages/create-threenative/src/kernels.ts` (both forms), `packages/create-threenative/src/build.ts` (picks the form), `packages/runtime-native/scripts/bundle-native-engine.mjs` and `project-config.mjs` (the native engine's own bundler), `examples/game-kernels/playtests/flock-native.playtest.json`
**Implementation:** the native engine bundles with esbuild, not with the game's Vite config, so both bundlers call one `compileKernel`. `threenative build` asks for the JavaScript form when the target's engine has no WebAssembly.
- [x] Linux desktop V8 runs the kernel. proof: `pnpm --filter game-kernels playtest:desktop` (300 frames, exit 0) — covers AC-7
- [x] Android V8 runs the kernel, and an engine without WebAssembly gets the same results from the JavaScript form. proof: `pnpm --filter game-kernels playtest:android` (300 frames, exit 0) and `pnpm exec vitest run packages/create-threenative/__tests__/kernels.spec.ts` (10 passed) — covers AC-8
