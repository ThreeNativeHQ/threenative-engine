# Native engine — architecture decision record (N00)

**Status:** binding. The owner took the decision on 2026-10-04 (interview) and accepted the agent
calls below the same day. On 2026-10-12 the owner accepted the charter amendment: ThreeNative owns
one C++ engine (renderer plus internal shader IR) behind the Three.js API, **opt-in per game**, and
the legacy host stays the default until the engine proves itself.

**Amended 2026-10-15 (owner):** the engine is now the default for web and desktop. A game that sets
nothing runs on it, and `engine: "threejs"` in `threenative.config.ts` is the named override. Android
and iOS still run the legacy host. The legacy engine stays until one clean release has passed (item
10). The earlier "switch at 2x" rule is superseded. PRD-610 ships PARTIAL: its open boxes stay open.

**What it changes today:** the rule text of [`CHARTER.md`](CHARTER.md) §2, §7 and §11.1 and of root
`AGENTS.md` rule 5 admits the engine. [`NATIVE-RUNTIME.md`](NATIVE-RUNTIME.md) and
[`packages/runtime-native/AGENTS.md`](../../packages/runtime-native/AGENTS.md) keep describing the
shipped host. They change in the commit that ships the first native-engine artifact, because primary
docs name only shipped things.

**Work package:** N00 of the native-engine batch (source PRD-497). The engine reaches `develop` in
small slices. Each slice is inert or opt-in until the next one lands.

---

## 1. What is decided

ThreeNative adds an owned engine underneath the Three.js API, in C++. Every engine system of that
engine runs in native code on every target; game code keeps its JavaScript VM. A game selects the
engine; a game that does not select it runs on the legacy host exactly as before. The compatibility
denominator is measured from what games actually import, not asserted as a percentage.

```mermaid
flowchart LR
    api["Three.js API<br/>what games write"] --> legacy["Legacy host + upstream three<br/>default"]
    api --> engine["One C++ engine<br/>opt-in per game"]
    engine --> v8["V8 game runtime<br/>desktop and Android"]
    engine --> wasm["Browser Wasm port<br/>browser JS game runtime"]
```

## 2. The charter rules this amends, in plain words

The charter outranks every `AGENTS.md`, so the reversal is quoted here rather than paraphrased.

- **"A second *renderer*."** The charter's closed list of things that killed v1 names a second
  renderer: the moment the host starts drawing instead of running Three.js, it has become v1.
  **Amended:** ThreeNative owns one C++ engine behind the Three.js API, opt-in per game. The row's
  objection — 32% of v1's commits went to a runtime no benchmark ever measured — is answered by
  measurement instead of by a ban: the CP1 checkpoint (PRD-534) can stop the program, and the
  engine becomes the default only on measured evidence. Any renderer beyond that one engine stays
  closed.
- **"The runtime is a host, not a renderer."** The charter's platform section says the runtime must
  not own Three's renderer, fork Three.js, or replace the JavaScript `GLTFLoader`. **Amended:** the
  rule stays for the default host. The opt-in engine *is* the renderer, and native glTF replaces the
  JavaScript loader inside it.
- **"An IR, a compiler, a serialized scene format."** The ban is kept exactly where it was aimed: no
  authored IR, no scene format, and no compiler of game code as a **required authoring step**. The
  engine's shader IR is internal and never authored.

Everything else in the charter stands, including the kill switch, "never own the look", and the
rule that the supported API is the measured denominator.

## 3. The decisions

Owner decisions, João, 2026-10-04 (interview):

1. **The engine runs in C++.** Every system of the native engine runs in C++: traversal,
   transforms, animation, batching, materials and TSL, visibility, streaming and rendering. No JS
   implementation of an engine system ships inside the native engine on any target. Gate E is
   mandatory.
2. **Speed first; game code stays on a JS VM.** Game code runs on a JS VM (V8 on desktop and
   Android, the browser's own engine on web) through generated bindings. The V8 game runtime
   adapter (PRD-531, N18) is the shipping game runtime. Compiling game code to native is not part
   of this decision.
3. **An early perf checkpoint can stop the program.** CP1 (PRD-534) measures the native engine
   against current ThreeNative after N06 + N09. With no CPU win in the engine hot paths, N11–N15 do
   not start until the owner re-plans.
4. **One engine everywhere.** The web runs the same C++ core in Wasm (PRD-532, N19, is mandatory).
   The core is Wasm-safe from day one: single-thread fallback, retained views that survive memory
   growth, no blocking waits.

Calls made from the code by the agent, accepted by the owner ("go with what you think will be
best"), 2026-10-04:

5. **Charter amendment, in plain words:** "a second renderer" and "the runtime is a host, not a
   renderer" admit one owned C++ engine behind the Three.js API. The closed list keeps banning an
   authored IR, a scene format and a compiler of game code *as a required authoring step*. The
   shader IR is internal and never authored.
6. **The game API stays vanilla Three.js.** The charter's training-data thesis is the reason. The
   supported surface is the measured denominator (§7), published in
   `packages/core/capabilities.json`. An unsupported symbol fails at build, or at
   scene preparation, with a named diagnostic. A game that selected the engine gets no silent
   fallback to the legacy host.
7. **`ctx.renderer.raw` survives as the compatible `WebGPURenderer`.** Templates read only public
   renderer fields through it (`toneMapping`, `toneMappingExposure`, `shadowMap`, and setup passed
   to `setupLighting`), so it returns the engine's Three-compatible renderer object.
   Renderer-private fields and the raw GPU device are unsupported and named as such.
8. **Bindings are generated from one catalog for several VMs:** V8 first (N18), browser JS over
   Wasm next (N19), JSC when iOS returns. iOS is out of the first program but not designed out.
9. **Binding crossing cost:** the per-object API stays Three-compatible. Bulk typed-array paths,
   shaped like the existing physics ABI, are added only where CP1 shows that crossings cost real
   frame time.
10. **The legacy JS-owned engine stays the default until the native engine proves itself.**
    Promotion to default (PRD-533, N20) needs the owner's call on measured evidence. The legacy
    engine is deleted (PRD-535, N21) only one release after that promotion. **Amended 2026-10-15:**
    the owner promoted the engine to the default for web and desktop on this date, ahead of the 2x
    bar, and `engine: "threejs"` is the override.

Fixed by the proposal: C++20 for the engine, Dawn and wgpu-native retained, no upstream Three.js
bundle inside the native engine.

11. **The web build: Wasm engine, JavaScript game code (owner decision, 2026-10-05).** On the web
    the C++ engine compiles to WebAssembly with Emscripten and renders through the browser's WebGPU
    (PRD-532, N19); the game's TypeScript stays ordinary JavaScript run by the browser's JIT. A page
    starts from JavaScript, and Wasm reaches WebGPU, input and the DOM through JS glue, so the
    engine replaces only the three.js engine code in JS. Rules:
    - **The GPU-side design comes first:** the engine owns scene state in Wasm memory; static draws
      are recorded once as render bundles; culled instances draw indirectly; uniforms share one
      buffer with dynamic offsets; the renderer runs in a Web Worker on an `OffscreenCanvas`;
      animation, culling and decode use Wasm threads over `SharedArrayBuffer` where the host serves
      cross-origin isolation (COOP/COEP).
    - **The game-to-engine API is bulk by default:** typed-array views into Wasm memory and dirty
      flags, not per-property calls every frame. Per-object calls stay available for authoring and
      tooling.

## 4. The gate

**E — native engine.** A native application creates a scene, runs engine systems and renders with
no dependency on V8, QuickJS, JavaScriptCore, Hermes, an engine JavaScript bundle or a WebView. A
C++ test driver can establish it. **Mandatory**, per decision 1.

Gate E is proved from the build dependency graph, linker and symbol inspection, the packaged
resource inventory and runtime module inspection together — a filename scan for `.js` proves
nothing, since a binary can embed a VM.

## 5. Definitions

| Term | Means |
| --- | --- |
| **Native engine** | The C++ implementation of scene state, traversal, transforms, animation, materials and TSL, visibility, streaming and rendering, behind the Three.js API. One engine, every platform, including web in Wasm. |
| **Legacy host** | The shipped default: the game and upstream Three.js run on a JS VM, and the host maps WebGPU calls onto Dawn or wgpu. |
| **Game runtime** | Whatever executes the game's own code: V8 on desktop and Android, the browser's own engine on web, JSC when iOS returns. |
| **Native-engine artifact** | A game build that selected the engine: the engine runs in C++ and the game code runs on a VM. |
| **WebView-UI labelling** | A WebView UI carries its own browser runtime, so a native-engine artifact shipping one is labelled as such. |

Gate E's "no JavaScript engine" is scoped to the engine: no JavaScript engine executes an engine
system. Build tools, binding generation, asset cooking and test drivers may use Node.js or
TypeScript.

**Non-goals.** No new Vulkan/Metal/D3D12 backend, no universal ECMAScript compiler, no mandatory ECS
programming model, no replacement physics engine, no complete browser/DOM implementation, no editor
rewrite. No iOS qualification in the first program. No Unreal-level visuals from changing the
implementation language.

## 6. Configuration dimensions and rejected combinations

Three dimensions are configured separately: **engine implementation** × **game runtime** × **UI**.
Contradictory combinations are rejected at packaging time, not tolerated at runtime.

| Engine | Game runtime | UI | Artifact |
| --- | --- | --- | --- |
| Legacy host | VM | WebView or native | the default |
| Native C++ | VM (V8, browser JS, JSC) | WebView or native | **native-engine artifact**, opt-in |
| Native C++ | VM | WebView | allowed, labelled per §5 |

Two rules follow. **There is no automatic fallback** from a native-engine artifact to the legacy
host; the legacy host is a separately selected build, preserved until N21. And a target that claims
native-engine independence must be inspected and proved as one, not assumed from a build flag.

## 7. The pinned reference

**`three@0.188.0` plus the ThreeNative patch
[`packages/core/patches/three@0.188.0.patch`](../../packages/core/patches/three@0.188.0.patch) is
the behavioural oracle.** Every compatibility claim — object semantics, numerics, animation,
materials, shader packages — is measured against that exact pair, resolved through the workspace
`catalog:` in [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml).

**Upgrading it is a deliberate batch, never drift.** TSL's API changes between three releases with no
deprecation cycle, so a bump re-opens the measured denominator, the reference outputs and the
baseline it was measured against; it is its own change with its own evidence, and never rides along
with engine work.

The compatibility denominator lands with the API catalog slice: every module reachable from
`packages/core/src` is classified, and every `three*` symbol that templates and examples import
becomes a row of the catalog.

## 8. Where Scriptw fits (assessed 2026-12-24)

Scriptw compiles TypeScript ahead of time. It helps where a platform bans a JIT. **For us that means
heavy gameplay modules on iOS, and only when a measurement on an iPhone shows the need.** V8 stays the
game runtime on desktop and Android, and the browser's own engine stays the runtime on web.

| Target | Use Scriptw? | Reason |
| --- | --- | --- |
| Web | No | Three kits took 1.9x to 3.8x as long per simulation tick as JS ([PRD-975](../PRDs/native-engine/N05-native-typescript-qualification/PRD-975-scriptw-public-engine-bindings.md), [PRD-976](../PRDs/BLOCKED/requires-quiet-rtx-desktop/PRD-976-scriptw-kits-and-stress-lab.md)) |
| Desktop, Android | No | A JIT is allowed, and game logic runs at about the same speed |
| iOS, whole game | No | Scriptw builds libraries only for iOS, without async code or outbound FFI. Our player is an executable that needs FFI |
| iOS, heavy gameplay module | Candidate, unverified on iOS | Library mode compiled a plain simulation without source changes |
| Consoles | Not planned | The no-JIT reasoning applies, but the Scriptw docs list no console target |

**Why the player needs patches and V8 does not.** V8 runs the bundle that the web runs. The Scriptw
player in `packages/runtime-native/spikes/scriptc/` edits the text of core, kit and game source, then
compiles that copy. A rename in core or a new pattern in a game can break the copy. The compiler adds
its own limits. Of 13 small valid programs on the pinned 0.5.1, native target, 8 gave the right result
and 4 were rejected: a live getter passed as a typed record, a class passed as `Pick<Class>`, a spread
of `unknown` values, and destructured `Math`. One gave a **wrong result with no error**: a class
instance stored in an interface-typed field was copied, so later changes did not show. 0.7.1 rejects
the same 4 programs. The other 9 are unverified there.

**Library-mode spike.** `logic-sim.ts` (8 gameplay systems, 1,500 agents, no engine calls) was built
as a static library and called from C. Linux x64, host load 23 to 29, 300 warm-up ticks and 900
measured ticks:

| Arm | Tick p50, 3 runs | Result |
| --- | ---: | --- |
| Scriptw library | 2.79, 3.02, 3.36 ms | Checksum equal to V8 |
| V8 with JIT (Node 24) | 3.11, 3.19, 3.84 ms | Reference |
| V8 `--jitless` | above about 37 ms on average | Stopped at 45 s, before 1,200 ticks |

The first two arms are a tie at this load. Resident memory grew about 0.6 MB over the 900 ticks in each
run, and no test separates normal growth from a leak. `--jitless` V8 is a stand-in for JavaScriptCore on
iOS, not a measurement of it.

**Evidence against this conclusion.** One matched desktop StressLab comparison gave Scriptw 77.7 FPS and
V8 57.3 FPS ([PERFORMANCE-LEARNINGS](../../PERFORMANCE-LEARNINGS.md), 2026-12-21). It is one scene on a
busy host. The paired kit timing in PRD-976 did not run.

**Order of work for iOS.**

1. Bring the C++ engine to iOS. Its renderer rejects iOS today, so Three.js runs there without a JIT.
2. Measure game code on an iPhone. If it fits the frame budget, Scriptw is not needed.
3. If a module is too slow, compare a Scriptw library with a C++ kernel
   ([PRD-1029](../PRDs/done/authoring/PRD-1029-agents-write-cpp-kernels-the-engine-runs.md)) built for
   arm64. Keep the module to plain TypeScript with numbers in and out: no Three.js, UI or async code.

**Parked 2026-12-24 (owner).** The whole-game player gets no more work, and PRD-974, PRD-975 and PRD-976
are parked with their open boxes unproven. The source stays in `packages/runtime-native/spikes/scriptc/`.
The advisory `scriptw-census` CI job checks only that the starter kit and Midway still compile. It builds
no engine and runs no player, so it cannot see a runtime break. A red there is a note, not a task: do not
add patches to clear it. `pnpm scriptw:census` runs the full census locally.
