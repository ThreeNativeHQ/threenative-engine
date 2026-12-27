import type { ICapabilityManifestEntry } from "./build-capability-manifest.js";

/**
 * Command-line and scenario-schema capabilities an agent otherwise rediscovers by grepping
 * `node_modules` or by writing a throwaway script (PRD-926).
 *
 * None of these is an importable function, so the manifest cannot find them by walking exports:
 * a playtest flag, a `threenative` subcommand, a scenario step and two runtime members that only
 * exist as interface or class methods. A trace audit counted 939 greps of `@threenative/*` for
 * names like these and about 185 hand-written parsers of one playtest report. The manifest is the
 * thing an agent searches first, so a row absent from it does not exist.
 *
 * `importPath` starts with `src/`: these rows are not imported, and the built-import check skips
 * them the way it skips the `ctx` members.
 */
function tool(entry: {
  readonly symbol: string;
  readonly packageName: string;
  readonly importPath: string;
  readonly signature: string;
  readonly summary: string;
  readonly situations: readonly string[];
  readonly aliases?: readonly string[];
  readonly constraints: readonly string[];
  readonly overrides?: readonly string[];
  readonly example: string;
}): ICapabilityManifestEntry {
  return {
    aliases: entry.aliases ?? [],
    constraints: entry.constraints,
    example: entry.example,
    importPath: entry.importPath,
    kind: "function",
    overrides: entry.overrides ?? [],
    package: entry.packageName,
    signature: entry.signature,
    situations: entry.situations,
    summary: entry.summary,
    supersedes: [],
    symbol: entry.symbol,
  };
}

export const TOOLING_MANIFEST_ENTRIES: readonly ICapabilityManifestEntry[] = [
  tool({
    constraints: [
      "Exit codes are unchanged: 0 pass, 1 assertion failure, 2 runner failure, 75 capture lock busy.",
      "Without these flags stdout is still the full report; a report can pass 12 MB, so an agent should always pass --summary or --out.",
      "`--summary` prints under 4 KB: verdict, movementDelta, failed assertions with details, the top five deduplicated diagnostics, the final state and the artifact directory.",
    ],
    example:
      "threenative-playtest playtests/survives.playtest.json --summary --out .agent/playtests/survives.json --no-observations",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature: "threenative-playtest <scenario> [--summary] [--out <file>] [--no-observations]",
    situations: [
      "read a playtest result without parsing megabytes of JSON",
      "get the pass or fail, failed assertions and final state of a playtest in a few lines",
      "write the full playtest report to a file and print only a summary",
      "stop writing a python or node script to parse a playtest report",
      "drop the huge per-tick observations from a playtest report",
    ],
    summary:
      "Print a compact playtest verdict and keep the full report on disk instead of dumping it to stdout.",
    symbol: "threenative-playtest --summary",
  }),
  tool({
    constraints: [
      "Read-only: it never modifies an asset, a manifest or an image.",
      "`--manifest` and `--frame` exit 1 on a finding; `--frame` reads non-interlaced 8-bit PNG only.",
      "A `.zip` left in `assets/` or an asset with no manifest entry fails `--manifest`; an `assets.exclude` match shows as unlisted.",
    ],
    example:
      "threenative inspect assets/car.glb --json && threenative inspect --manifest && threenative inspect --frame shot.png --sample hero:0.5,0.6",
    importPath: "src/inspect.ts",
    packageName: "create-threenative",
    signature:
      "threenative inspect <file.glb> | --manifest [--project <dir>] | --frame <image.png> [--sample role:u,v ...] [--json]",
    situations: [
      "check that a baked glb stands on the floor (minY is 0)",
      "count the triangles and list the material names of a glb",
      "read the asset extras (tnOrigin procedural) of a glb",
      "audit the assets folder against public/assets.manifest.json",
      "find leftover zip downloads and duplicate asset files",
      "check that a screenshot is not blank or black and read the colour at a point",
    ],
    summary:
      "One command for the glb, manifest and screenshot checks agents otherwise write 120 ad-hoc scripts for.",
    symbol: "threenative inspect",
  }),
  tool({
    constraints: [
      "A step needs `timeoutMs` (1 to 300000); the wait fails the scenario when the resource never matches.",
      "The game must expose the resource through the playtest bridge (`runtime.resources`).",
    ],
    example:
      '{ "waitForResource": { "id": "state", "path": "networkConnected", "equals": true }, "timeoutMs": 5000 }',
    importPath: "src/playtest-scenario.ts",
    packageName: "@threenative/playtest",
    signature:
      "step: { waitForResource: { id: string; path: string; equals?: unknown }; timeoutMs: number }",
    situations: [
      "wait in a playtest until a game resource reaches a value",
      "wait for the game to finish loading or connecting before asserting",
      "wait for a score, a wave or a state flag in a playtest scenario",
    ],
    summary:
      "A playtest scenario step that advances the game until a resource path matches, instead of a fixed tick count.",
    symbol: "waitForResource",
  }),
  tool({
    constraints: [
      "It also drops latched presses, pointer buttons and gamepad claims, so call it on a pause, a focus loss or a scene change, not every frame.",
    ],
    example: "window.addEventListener('blur', () => input.clear());",
    importPath: "src/input.ts",
    packageName: "@threenative/core",
    signature: "InputMap.clear(): void",
    situations: [
      "release every held key when the window loses focus",
      "stop a character running on after pausing or opening a menu",
      "reset the input state between levels",
    ],
    summary: "Forget every held key, pointer button, edge and pad claim on one InputMap.",
    symbol: "InputMap.clear",
  }),
  tool({
    constraints: [
      "On by default in the shared look and off in the low quality tier; read `TN_FRAME_BUDGET` before leaving it on for a phone.",
    ],
    example: "new WorldEnvironment({ localExposureEnabled: true })",
    importPath: "src/look/world-environment.ts",
    packageName: "@threenative/core",
    signature: "IWorldEnvironmentOptions.localExposureEnabled?: boolean",
    situations: [
      "keep a bright sky and a dark interior both readable in one frame",
      "lift shadows and tame highlights locally, like Unreal's local exposure",
      "turn off the local exposure pass for a cheaper frame",
    ],
    summary:
      "Unreal-style local exposure (a bilateral grid) in the world environment's tone chain.",
    symbol: "localExposureEnabled",
  }),
  tool({
    constraints: [
      "Optional on a backend: a missing method means no narrow-phase access, so fail closed.",
      "One PHYSICS_CONTACT_STRIDE record per manifold; a return larger than the buffer means grow it and read again before the next step.",
    ],
    example: "const count = sim.readContacts?.(targetCollider, candidateColliders, buffer);",
    importPath: "src/simulation.ts",
    packageName: "@threenative/physics",
    signature:
      "IPhysicsSimulation.readContacts?(target, colliders: Uint32Array, buffer: Float32Array): number",
    situations: [
      "read the persistent contact points, normals and load between two colliders",
      "tell whether a body is supported by the floor or a platform this step",
      "feed a deformation or footstep system from solved contacts instead of collision events",
    ],
    summary:
      "Persistent solved contacts of one collider against a candidate set, written into a Float32Array.",
    symbol: "readContacts",
  }),
  tool({
    constraints: [
      "Search for a built-in first, and measure the TypeScript version: a kernel pays only for a hot loop over hundreds of items or more.",
      "Needs `pnpm add -D @yowasp/clang@22.0.0-git20695-13` in the game; the build stops with TN_KERNEL_TOOLCHAIN_MISSING without it.",
      "Runs on web, desktop, Android and iOS. iOS has no WebAssembly, so the kernel becomes plain JavaScript there: same results, no speed gain, and the build needs `pnpm add -D binaryen@134.0.0`.",
      "Copy whole arrays and call once per tick; a kernel owns its memory and cannot see scene objects.",
      "Read `kernel.buffer` again after each call; a kept view is empty after the kernel's memory grows.",
      "GPU-only results belong in TSL compute (ComputeDrivenRegistry), and a kernel never decides how something looks.",
      "Guide with a complete example: node_modules/create-threenative/agent-docs/references/cpp-kernels.md.",
    ],
    example:
      'import flock from "./kernels/flock.cpp"; // #include <tn_kernel.h>, TN_BUFFER(float, agents, 4 * 8192), TN_EXPORT(void, tick)(int count, float dt)\nflock.tick(count, dt);',
    importPath: "src/kernels.ts",
    packageName: "create-threenative",
    signature: 'import kernel from "./kernels/<name>.cpp"',
    situations: [
      "write custom C++ for a hot loop the engine has no built-in for",
      "write my own C++ code for the game",
      "a JavaScript loop over thousands of agents is too slow",
      "simulate a flock, swarm or boids of thousands of agents on the CPU",
      "run a custom numeric solver over large arrays every tick",
      "speed up a heavy per-frame CPU simulation with native code",
      "compile game-owned C++ to WebAssembly",
    ],
    summary:
      "Import a C++ file from the game: the build compiles it to WebAssembly and gives its functions and typed-array buffers.",
    symbol: "C++ kernel",
  }),
  tool({
    constraints: [
      '`"auto"` starts at 0.85 on a `mobile-low` GPU and at 1 elsewhere. A desktop stays at 1 unless a temporal upscaler rebuilds the full frame.',
      'Overdraw is a pixel cost: first export leaves and fences as `alphaMode: "MASK"`, because `BLEND` writes no depth.',
      "It answers a GPU overrun only. A slow CPU frame keeps its resolution, because fewer pixels do not help it.",
      "`TN_FRAME_BUDGET` reports the active scale in every window, pinned or not.",
    ],
    example:
      '// threenative.config.ts\nrenderer: { resolutionScale: 0.75, android: { resolutionScale: "auto" } }',
    importPath: "src/game.ts",
    overrides: [
      "renderer.resolutionScale: a number in (0, 1] pins the scale",
      "renderer.android.resolutionScale sets Android alone",
    ],
    packageName: "@threenative/core",
    signature: "renderer.resolutionScale?: number | 'auto' (also renderer.android.resolutionScale)",
    situations: [
      "adaptive resolution scaling",
      "dynamic resolution to hold the frame rate",
      "reduce the render resolution to keep the frame rate on weak devices",
      "the GPU is over budget because of too many pixels",
      "render at half resolution on a phone",
      "the picture looks blurry or low resolution while the game runs",
      "transparent overdraw is slow",
      "pin the render resolution so it stops changing",
      "TN_RESOLUTION_FLOOR",
      "TN_RESOLUTION_SCALE_INSENSITIVE",
    ],
    summary:
      'Render the 3D frame at fewer pixels and leave the UI sharp. The default `"auto"` moves the scale to hold `display.maxFps`; a number in (0, 1] pins it.',
    symbol: "renderer.resolutionScale",
  }),
  tool({
    constraints: [
      "Sampling and resolution spend one pixel budget: weigh it together with `renderer.resolutionScale`.",
      "A mobile tile GPU resolves MSAA in tile memory, so its price differs from a desktop. Measure on the target.",
    ],
    example:
      "// threenative.config.ts\nrenderer: { antialias: true, android: { antialias: false } }",
    importPath: "src/game.ts",
    overrides: ["renderer.android.antialias sets Android alone"],
    packageName: "@threenative/core",
    signature: "renderer.antialias?: boolean (also renderer.android.antialias)",
    situations: [
      "jagged edges on geometry",
      "turn on MSAA antialiasing",
      "turn off antialiasing to save GPU time on a phone",
      "multisampling costs too much on mobile",
    ],
    summary:
      "Turn multisample antialiasing (MSAA) on or off for the whole frame, or for Android alone.",
    symbol: "renderer.antialias",
  }),
  tool({
    constraints: [
      "It needs `renderer.antialias`: on a single-sampled surface it does nothing and `TN_ALPHA_ANTIALIASING` says so.",
    ],
    example: "// threenative.config.ts\nrenderer: { alphaAntialiasing: false }",
    importPath: "src/game.ts",
    overrides: ["renderer.alphaAntialiasing: false keeps the hard edge"],
    packageName: "@threenative/core",
    signature: "renderer.alphaAntialiasing?: boolean (also renderer.android.alphaAntialiasing)",
    situations: [
      "leaf, fence or hair cutout edges shimmer or look jagged",
      "alpha to coverage for foliage",
      "keep a hard pixelated cutout edge",
    ],
    summary:
      "Resolve alpha-tested cutout edges through the multisample coverage mask. On by default, with no extra pass.",
    symbol: "renderer.alphaAntialiasing",
  }),
  tool({
    constraints: [
      "`webglFallback: false` stops with `TN_NO_RENDERER` where the browser has no WebGPU.",
      "Compute-driven features (GPU scene, GPU scatter, meadow) need WebGPU.",
    ],
    example: "// threenative.config.ts\nrenderer: { webglFallback: false }",
    importPath: "src/game.ts",
    overrides: ["renderer.webglFallback: false refuses WebGL2"],
    packageName: "@threenative/core",
    signature: "renderer.webglFallback?: boolean; renderer.preferWebGPU?: boolean",
    situations: [
      "the game runs very slowly in a browser without WebGPU",
      "refuse WebGL2 for a game too heavy to play on it",
      "require WebGPU",
      "fall back to WebGL when WebGPU is missing",
      "TN_NO_RENDERER",
    ],
    summary:
      "Choose what a browser without WebGPU gets: the WebGL2 fallback (the default) or a named refusal.",
    symbol: "renderer.webglFallback",
  }),
  tool({
    constraints: [
      "Use it to diagnose, or when the user asks. The C++ engine is the default because it is faster.",
      "Android and iOS still run the legacy host with either value.",
    ],
    example: '// threenative.config.ts\nengine: "threejs"',
    importPath: "src/game.ts",
    overrides: ['engine: "threejs" selects upstream Three.js'],
    packageName: "@threenative/core",
    signature: "engine?: 'threenative' | 'threejs'",
    situations: [
      "turn off the native engine and use upstream three.js",
      "compare the native engine with plain three.js on the same scene",
      "find out whether a slow frame or a wrong picture comes from the owned engine",
    ],
    summary:
      "Choose the engine that draws on web and desktop: the owned native engine (the default) or upstream Three.js.",
    symbol: "engine",
  }),
  tool({
    constraints: [
      'A mesh the game later moves, hides or re-materials comes back at once, and that costs a frame. Mark objects that will move with `userData.batch = "off"`.',
      "It merges by shared material: a unique material per copy prevents the merge.",
    ],
    example:
      'defineGame({ autoBatch: true, scenes: { Play } });\ndoor.userData.batch = "off"; // this one will move',
    importPath: "src/game.ts",
    overrides: [
      "autoBatch: false turns the pass off",
      'userData.batch = "off" excludes one subtree',
    ],
    packageName: "@threenative/core",
    signature: "autoBatch?: boolean | IAutoBatchConfig",
    situations: [
      "static scenery merges into one draw automatically",
      "turn off automatic static batching",
      "a merged object started moving and the frame hitched",
      "keep one object out of the automatic batch",
      "TN_AUTO_BATCH",
    ],
    summary:
      "The engine merges settled static meshes that share a material into one draw. On by default.",
    symbol: "defineGame({ autoBatch })",
  }),
  tool({
    constraints: [
      'Compression is on by default. `"none"` ships every texture as committed and uses the most GPU memory.',
      "Set a phone's cap in a build profile, so desktop keeps its detail: node_modules/create-threenative/agent-docs/references/build-profiles.md.",
      "Memory arithmetic per device: node_modules/create-threenative/agent-docs/references/mobile-memory-budget.md.",
    ],
    example: "// threenative.config.ts\nassets: { textures: { maxSize: 1024 } }",
    importPath: "src/game.ts",
    overrides: [
      'assets.textures: "none" turns compression off',
      "assets.textures.overrides sets a codec per glob",
    ],
    packageName: "@threenative/core",
    signature: "assets.textures?: 'none' | { maxSize?, quality?, floor?, overrides? }",
    situations: [
      "textures use too much GPU memory",
      "the game runs out of video memory on a phone",
      "cap the texture size for a mobile build",
      "texture download is too big",
      "textures take too long to load",
    ],
    summary:
      "The build compresses every texture to KTX2 by default; this sets the size cap, the quality and per-file codecs.",
    symbol: "assets.textures",
  }),
  tool({
    constraints: [
      "Meshopt, quantize, dedup, prune and reorder run by default. Draco is not used.",
      "`prune` strips vertex attributes no glTF material reads: set `passes.prune: false` when a TSL material reads a custom one.",
      "`lodPass`, `virtual` and `simplify` differ: levels per distance, clusters for one huge body, and one fixed cut.",
    ],
    example:
      "// threenative.config.ts\nassets: { models: { simplify: { ratio: 0.5 }, textures: { maxSize: 1024 } } }",
    importPath: "src/game.ts",
    overrides: ['assets.models: "none" ships every GLB as committed'],
    packageName: "@threenative/core",
    signature:
      "assets.models?: 'none' | { passes?, textures?, simplify?, virtual?, compact?, lightmap? }",
    situations: [
      "compress glb models with meshopt",
      "a glb or mesh file is too large to download",
      "simplify a heavy model at build time",
      "bake a lightmap so static lights cost nothing at run time",
      "too many lights slow the frame",
      "cut the triangle count of an imported model",
    ],
    summary:
      "Configure how the build optimizes GLB files: meshopt geometry, quantization, embedded textures, simplification, virtual geometry and baked lightmaps.",
    symbol: "assets.models",
  }),
  tool({
    constraints: [
      "Unset bakes nothing: `assets.lod: {}` opts in with the balanced preset.",
      "`runtime.maxPixelError` is the budget in raster pixels: raise it for fewer triangles.",
    ],
    example: "// threenative.config.ts\nassets: { lod: { runtime: { maxPixelError: 2 } } }",
    importPath: "src/game.ts",
    overrides: [
      "assets.lod: false turns every level off",
      "assets.lod.overrides sets one asset by its source path",
    ],
    packageName: "@threenative/core",
    signature: "assets.lod?: boolean | { preset?, generation?, runtime?, overrides? }",
    situations: [
      "generate level of detail automatically for every model",
      "distant models cost as many triangles as near ones",
      "too many triangles on screen",
      "automatic LOD for imported models",
    ],
    summary:
      "Bake automatic levels of detail into models; the runtime picks one by its error in screen pixels.",
    symbol: "assets.lod",
  }),
  tool({
    constraints: [
      "`uncooked` defaults to 64,000,000 bytes; `total` defaults to no limit. A plain number sets `uncooked`.",
      "Sizes still print when a gate is off.",
    ],
    example: "// threenative.config.ts\nassets: { budget: { total: 80_000_000 } }",
    importPath: "src/game.ts",
    overrides: ['assets.budget: "none" turns both gates off'],
    packageName: "@threenative/core",
    signature:
      "assets.budget?: number | 'none' | { uncooked?: number | 'none'; total?: number | 'none' }",
    situations: [
      "fail the build when the assets are too big",
      "keep the game download small",
      "set a limit on the total asset size",
      "TN_ASSETS_BUDGET_EXCEEDED",
    ],
    summary: "Fail the build when the shipped assets pass a byte ceiling.",
    symbol: "assets.budget",
  }),
  tool({
    constraints: [
      "The build cannot measure frames. A playtest enforces it with `--build-report`, or put the same fields under `assert.performance` in the scenario.",
      "`maxFrameMsP95` defaults to 16.7; a looser value needs `maxFrameMsReason`.",
    ],
    example:
      '// in a *.playtest.json scenario\n"assert": { "performance": { "minFps": 60, "maxPassDrawCalls": { "shadow": 400 } } }',
    importPath: "src/game.ts",
    packageName: "@threenative/core",
    signature:
      "buildProfiles.<name>.performanceBudget?: { minFps?, maxFrameMsP95?, maxDrawCalls?, maxTriangles?, maxPassDrawCalls?, maxPhaseMsP95? }",
    situations: [
      "fail a test when the game gets slower",
      "set a frame time or draw call limit for the game",
      "performance regression test",
      "enforce 60 fps in a playtest",
    ],
    summary:
      "Set frame-rate, frame-time, draw-call and triangle limits that a playtest enforces for a build profile.",
    symbol: "performanceBudget",
  }),
  tool({
    constraints: [
      "Run it before you change code for a frame-rate complaint. Start the dev server first.",
      "Read p99 and the worst frame before the average: a hitch hides in the tail.",
      "Exit 0 is quotable, 1 has a missing part named with a `TN_TRACE_` code, 2 recorded nothing.",
      "Browser only: use `threenative-playtest perf` for a native or Android frame.",
      "Guide: node_modules/create-threenative/agent-docs/references/trace-a-slow-frame.md.",
    ],
    example:
      "npx @threenative/playtest trace --url http://127.0.0.1:5173 --seconds 20 --key KeyW --text",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature:
      "threenative-playtest trace --url <url> [--seconds <n>] [--key <KeyName>] [--out <path>] [--text]",
    situations: [
      "record a performance trace",
      "profile the game and name the slow function",
      "the game stutters or hitches and the cause is unknown",
      "garbage collection spikes",
      "the game drops frames every few seconds",
      "input latency feels laggy",
      "find which engine function is slow",
      "flame graph or CPU profile of a game",
      "TN_FRAME_HITCH",
    ],
    summary:
      "Record a Chrome performance trace of the running game and name the functions inside its slow frames, native engine functions included.",
    symbol: "threenative-playtest trace",
  }),
  tool({
    constraints: [
      "On by default in every web build, published builds included; `defineGame({ devMenu: false })` removes it.",
      "Both shortcuts can be changed in the menu; `localStorage` keeps them. `?tnMenu=1` opens it on a phone.",
      "A recording is one JSON file plus an optional video with the game's sound, MP4 where the browser can write it. The DOM HUD is in the video where the browser has HTML-in-Canvas (Brave 158, Chrome behind `chrome://flags/#canvas-draw-element`); elsewhere the video shows the engine's canvas alone.",
      "Browser only. The video costs frame time: switch it off for a measurement.",
    ],
    example: "Press Ctrl+Shift+Backquote in the running game, then Ctrl+Shift+9 to record.",
    importPath: "src/dev-menu.ts",
    packageName: "@threenative/core",
    signature: "defineGame({ devMenu?: boolean })",
    situations: [
      "in-game developer menu or debug console with a keyboard shortcut",
      "see which engine is running, Wasm or the Three.js fallback",
      "find out why a published game is slow on a player's computer",
      "record a play session with its frame times to a file",
      "record gameplay video with the HUD and the sound, for a trailer or a bug report",
    ],
    summary:
      "The developer menu in every web game: running engine and fallback reason, frame rate, what limits it, and a recorder for the frame times and a video with HUD and sound.",
    symbol: "devMenu",
  }),
  tool({
    constraints: [
      "It discards window 1 (startup) and exits 2 with too few steady windows.",
      "`--soak` needs `--executable` and at least 1800 frames; it fails with `TN_SOAK_RSS_GROWTH` past 10% growth. For a browser leak use `take_heapsnapshot` in the `threenative-devtools` MCP.",
      "A virtual display has no true frame rate, so no fps is printed there.",
    ],
    example: "npx @threenative/playtest perf --logcat <serial> --text",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature:
      "threenative-playtest perf (--file <log> | --executable <bin> | --logcat <serial>) [--max-frame-p95 <ms>] [--min-fps <fps>] [--soak <frames>] [--text]",
    situations: [
      "measure the frame rate of a desktop or Android build, startup excluded",
      "memory keeps growing over time",
      "find a memory leak in the game",
      "soak test a build for crashes and memory growth",
      "compare update, render and GPU time on a phone",
      "native game runs slower than the web version",
    ],
    summary:
      "Report frame, phase and host-gap times from a log, a desktop build or an Android device, and soak-test for memory growth.",
    symbol: "threenative-playtest perf",
  }),
  tool({
    constraints: [
      "A missing observation is not zero.",
      "`--capture` reads a pipeline census and names the shader compile contributors.",
    ],
    example: "npx @threenative/playtest doctor --url http://127.0.0.1:5173 --text",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature:
      "threenative-playtest doctor [--url <url>] [--device <serial>] [--capture <path>] [--text]",
    situations: [
      "a playtest fails and the machine may be the cause",
      "blank screenshot or no browser in a playtest",
      "check that an Android phone is cool enough to measure",
      "which shaders compiled and what they cost",
      "is WebGPU running on the real GPU or on SwiftShader",
    ],
    summary:
      "Check that this machine or phone can run and measure a playtest, and show the running scene at a glance.",
    symbol: "threenative-playtest doctor",
  }),
  tool({
    constraints: ["Read-only, one sample. The game must expose the playtest bridge."],
    example: "npx @threenative/playtest probe --url http://127.0.0.1:5173",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature: "threenative-playtest probe --url <url>",
    situations: [
      "see what a running game contains before writing a playtest",
      "look inside a running game from the command line",
      "discover what a playtest can assert on",
    ],
    summary:
      "Read the running game once as JSON for writing a scenario: entities, state values, input bindings and recent errors.",
    symbol: "threenative-playtest probe",
  }),
  tool({
    constraints: ["The seed makes a failure repeatable."],
    example: "npx @threenative/playtest explore --url http://127.0.0.1:5173 --seed 7",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature:
      "threenative-playtest explore --url <url> [--seed <n>] [--ticks <n>] [--subject <id>]",
    situations: [
      "smoke test a game without writing a scenario",
      "press random keys to find a crash",
      "monkey test the controls",
    ],
    summary:
      "Press every bound key with a seeded explorer, pause and retry, and fail on errors, broken transforms or a stuck player.",
    symbol: "threenative-playtest explore",
  }),
  tool({
    constraints: ["Exits 2 when a scenario is invalid. It proves the file, not the game."],
    example: "npx @threenative/playtest validate playtests/*.playtest.json",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature: "threenative-playtest validate <scenario...>",
    situations: [
      "check a playtest scenario file for mistakes without running it",
      "a playtest scenario has an unknown key or an empty assertion",
    ],
    summary:
      "Check playtest scenario files for schema errors and empty assertions without a browser.",
    symbol: "threenative-playtest validate",
  }),
  tool({
    constraints: ["`--expect` is required: the game states what each clip should be."],
    example:
      "npx @threenative/playtest audio --expect playtests/audio.json --dir assets/audio --text",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature:
      "threenative-playtest audio --expect <manifest.json> [--dir <dir>] [--out <dir>] [--text]",
    situations: [
      "check that a sound loop does not click at the seam",
      "verify a sound effect without listening to it",
      "find a silent or clipped audio file",
    ],
    summary:
      "Measure sound files (band energy, peak, silence, loop seam) and write a spectrogram for each.",
    symbol: "threenative-playtest audio",
  }),
  tool({
    constraints: [
      "Reads PNG files only, with no browser or display. An empty or unreadable input exits 2.",
    ],
    example: "npx @threenative/playtest tone artifacts/before.png artifacts/after.png",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature: "threenative-playtest tone <png...>",
    situations: [
      "compare the brightness of two screenshots in numbers",
      "check a screenshot for clipped whites or crushed blacks",
    ],
    summary: "Print mean, percentile, clipped and black pixel shares for each screenshot.",
    symbol: "threenative-playtest tone",
  }),
  tool({
    constraints: ["`--oracle` and `--out` are both required."],
    example:
      "npx @threenative/playtest record-to-scenario recording.json --oracle oracle.json --out playtests/run.playtest.json",
    importPath: "src/playtest-cli.ts",
    packageName: "@threenative/playtest",
    signature: "threenative-playtest record-to-scenario <recording> --oracle <json> --out <json>",
    situations: ["turn a recorded play session into a playtest scenario"],
    summary: "Convert a replay recording into a playtest scenario file.",
    symbol: "threenative-playtest record-to-scenario",
  }),
  tool({
    constraints: ["Run it before `threenative-playtest doctor`, which checks the machine instead."],
    example: "npx threenative doctor --text",
    importPath: "src/threenative-cli.ts",
    packageName: "create-threenative",
    signature: "threenative doctor [--fix] [--text]",
    situations: [
      "the project setup is broken or a package version is wrong",
      "an MCP server is missing from the project",
      "repeat the last performance warning of the game",
    ],
    summary:
      "Check the game project: installed versions, MCP servers, engine setup and the last scene-shape verdict.",
    symbol: "threenative doctor",
  }),
  tool({
    constraints: [
      "Off by default because the spans cost time. Compare shares, not absolute times.",
      "Add your own span with `beginSpan` and `endSpan`.",
    ],
    example: "http://127.0.0.1:5173/?tnFrameSpans=1",
    importPath: "src/launch-flags.ts",
    packageName: "@threenative/core",
    signature: "?tnFrameSpans=1 (web) | TN_FRAME_SPANS=1 (native)",
    situations: [
      "split the render phase into its parts",
      "see which render pass or engine stage costs the frame",
      "tnFrameSpans url flag",
    ],
    summary:
      "Launch flag that splits the render phase into named spans in each `TN_FRAME_SPANS` line.",
    symbol: "TN_FRAME_SPANS",
  }),
  tool({
    constraints: [
      "`TN_HOT_CALL` names an update callback whose p95 is longer than a whole frame; a playtest fails on it.",
      "Read a saved report with the `engine_query_telemetry` MCP tool.",
      "Guide: node_modules/create-threenative/agent-docs/references/debug-surface.md.",
    ],
    example: "http://127.0.0.1:5173/?tnDebug=1",
    importPath: "src/launch-flags.ts",
    packageName: "@threenative/core",
    signature: "?tnDebug=1 (web) | TN_DEBUG=1 (native)",
    situations: [
      "name the game system or callback that is slower than the frame",
      "rank the systems of a slow update phase",
      "count shader compiles and texture uploads per frame",
      "physics step is slow",
      "TN_HOT_CALL",
      "TN_DEBUG_REPORT",
    ],
    summary:
      "Launch flag that ranks game systems by cost, counts compiles and uploads, and names slow callbacks.",
    symbol: "TN_DEBUG",
  }),
];
