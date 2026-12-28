<!-- Generated mirror of AGENTS.md. Do not edit; edit AGENTS.md. -->

# AGENTS.md — @threenative/core

Read `/AGENTS.md` first. This file covers only what is different here.

## What belongs in this package

The wiring every game repeats and no game should write: renderer bootstrap and WebGPU
fallback, the fixed-step loop, scene lifecycle, plugin wiring, input mapping, asset loading,
animation playback, skinned-pose measurement and clip conformance diagnostics, hot-reload state
preservation, the coalesced state store, accelerated scene ray queries, queryable heightfield
storage shared by rendering and physics, and the entity registry that makes a running game
inspectable.

That list is closed. Adding to it needs a PRD and a line in `CHARTER.md`. Pooled tracer streaks
(`TracerPool3D`) and sprite pixel-data generation (`softCircleDataTexture`) are admitted under
that rule — see `docs/architecture/CHARTER.md`'s "Tracer streaks and sprite pixel data are
mechanism" and `docs/PRDs/done/PRD-162-tracer-streaks-and-sprite-pixel-data-are-mechanism.md`.
Clip conformance (`clipPoseError`, `clipTrackBindings`, `clipBoneCoverage`, `boneContact`) is
admitted the same way — see `CHARTER.md`'s "Pose conformance measurement is mechanism" and
`docs/PRDs/done/PRD-314-a-broken-retarget-is-a-number-not-a-screenshot.md`. It measures and
reports; it moves nothing and decides no appearance.
`FlightModel` is admitted as mechanism by PRD-382: it integrates lift, drag, thrust, stall,
control moments and the carrier-deck run for a fixed-wing aircraft, and takes every airframe
constant, wind value and damage multiplier from the game. It moves the aircraft the game gives it
and ships no airframe, geometry, material or colour of its own. See `CHARTER.md`'s "Mechanism is
not appearance".
Road-corridor clearance (`SceneryPlacer`, `clearOfCorridor`) and vehicle mounting
(`mountVehicleBody`) are admitted as mechanism by PRD-173: the first measures a footprint's oriented
outline against a corridor polyline and reports the gap or slides it out; the second measures a
sculpt's named wheel nodes into suspension descriptions, hides the placeholders the game names,
grounds the chassis by the strut's settled sag and writes the solved spin and steer back. The
corridor, footprints, sculpt, wheel names, suspension constants and yaw all come from the game, and
neither decides a material or a colour. See `CHARTER.md`'s "`SceneryPlacer` / `clearOfCorridor` and
`mountVehicleBody` are mechanism".
The camera rig (`SpringArm3D`, `FollowCamera3D`) is admitted as mechanism by PRD-969: collision
pullback on by default (`collision: false` reports `TN_SPRING_ARM`), frame-rate-independent lag and
instance-owned state. Every offset, rate, FOV and probe comes from the game's `src/render/camera.ts`,
so camera framing still never enters this package. See `CHARTER.md`'s "`SpringArm3D` and
`FollowCamera3D` are mechanism".
The ragdoll (`PhysicalBoneSimulator3D`) is admitted as mechanism by PRD-1046: it moves the bones of a
humanoid skeleton as a limp body against the ground and walls that the game gives it. Every tuned
number is a named constructor option. It needs no physics backend and draws nothing. See
`CHARTER.md`'s "`PhysicalBoneSimulator3D` is mechanism".
Automatic static-mesh batching (`AutoBatch`, PRD-748) is admitted as mechanism: once the scene has
settled it merges static meshes that share a material into one draw, hides their sources instead of
removing them, and gives a source back the moment the game changes it. It reads materials and
render flags to decide and decides no appearance. Named overrides: `userData.batch = "off"` on a
mesh or ancestor, `autoBatch: false`, and `autoBatch: { guard: "everyFrame" }`; `TN_AUTO_BATCH`
reports each one.
The cover (`Cover`, `ctx.cover`) is admitted as mechanism by PRD-047 of the Omaha Beach game: it owns
"a static screen stands over the world", draws the world behind it only on request, and leaves the page
time to paint. The screen itself, its look and its timing belong to the game. See `CHARTER.md`'s
"`Cover` is mechanism".
Optional portable message transport is admitted by PRD-359 at the `@threenative/core/net` subpath.
`connect` opens an authenticated HTTPS WebTransport session first and, with the default
`transport: "auto"`, falls back to WebSocket on the same host, port and path (`https:` → `wss:`)
with the same wire v1 frames when WebTransport is absent, its `ready` rejects, or it is not ready
within `min(3000, connectTimeoutMs)` ms. The fallback needs a `globalThis.WebSocket`; hosts without
one (Mystral native until PRD-989) keep the WebTransport-only error. `transport: "webtransport"` or
`"websocket"` pins one transport, and `http://localhost` / `http://127.0.0.1` connect over `ws:`
only (any other plain-HTTP URL is rejected before a socket opens). Credentials come from the game's
identity flow. Defaults are a 10-second connect timeout, 65,536-byte reliable messages, a 1 MiB
reliable queue, and 256 queued datagrams; the named per-connection overrides are `transport`,
`connectTimeoutMs`, `maxReliableMessageBytes`, `maxQueuedReliableBytes`, and `maxQueuedDatagrams`.
Reliable overflow returns `false`. Unreliable messages are bounded and may be dropped: on WebSocket,
once `bufferedAmount` passes 65,536 bytes each unreliable channel keeps only its newest pending
message and the replaced ones count in `droppedDatagrams`, and `maxDatagramPayload` reports 1192 so
game sizing does not change with the transport. `stats.transport` says which transport carried the
session. The Go reference server is `packages/runtime-native/examples/webtransport/server` (one port
answers WebTransport over UDP and WebSocket over TLS TCP). Native support depends on the installed
host bridge; iOS is unverified. Core owns only connection lifecycle, bounded queues, framing and
delivery semantics. Gameplay serialization, authoritative simulation, snapshots, prediction,
interpolation, replication and rejoin policy remain game/server code.

### World subpath

The optional `@threenative/core/world` subpath owns numeric heightfield storage, ordered world
passes, bounded terrain-tile residency, LOD composition, skirts, collider lifetime and capability
reporting. `Heightfield` and `TerrainTiles` require the game's sampler and surface input; the
subpath never selects a terrain shape, material, biome, species, lighting or platform path.
`residentTileBudget` and `residentByteBudget` are hard limits, and `getWorldCapabilities` must
report `gpu`, `cpu-fallback` with its reduced iteration count, or `unsupported` with the reason.
Use `heightAt`, `normalAt` and `sample` on the resident field so queries stay tied to the same
stored values that produce geometry and collision. `follow` is the only residency update entry
point; a tile is evicted as one unit with its collider, geometry and asset release. The per-frame
measurements — seam gap, LOD pop and the rendered-vertex finiteness scan — are opt-in, because a
six-second walk on a 289-tile ring paid ~270 ms for them: `TN_TERRAIN_VALIDATE=1`,
`?tnTerrainValidate=1` or `validate: true` runs them, and `maxSeamGap`, `maxVisualSeamGap` and
`maxLodPop` report `undefined` while they are off, never an unmeasured `0`.

`SnowField` is the subpath's numerical snow record: indentation, displaced bank, compaction and
disturbance channels over one canonical `Heightfield`, plus load-dependent penetration and bounded
sparse recovery. It writes `terrain + depth + bank - indent` back through
`Heightfield.updateHeights`, so queries, rendered geometry and collider export keep reading one
surface. The game supplies the terrain, the snow depth, the contact footprint, the load in newtons
and the supported area; the field owns no boot, tread, material, particle or camera. `depth`,
`hardness`, `yieldFraction`, `maxBank` and `responseTime` are its only response coefficients.
`heightAt` and `normalAt` keep `Heightfield`'s out-of-region error contract; `sample` returns zeros
outside the resident region so a broad sweep needs no bounds check. It is a heightfield
approximation, never granular snow, avalanche simulation, melting or a calibrated material law,
and it does not encode to a texture — GPU encoding belongs in `src/render/`.

`picking.ts` is the one place a third-party dependency other than `three` and `zustand`
reaches core. It is contained deliberately: `ScenePicker` builds a hierarchy on first use,
patches no `three` prototype, and a game that never calls `ctx.raycast` never builds one.
Changing that containment is a `CHARTER.md` question, not an implementation detail. See
`docs/PRDs/done/PRD-056-scene-picking-abstraction.md`.

## What must never enter this package

- **Anything a screenshot shows** — materials, shaders, TSL, lights, tonemapping, exposure,
  post-processing, camera framing. Not as code, and not as a `defineGame` option.
  `postprocessing: ['bloom']` was a real v1 mistake and is deliberately absent from the API.
  Those defaults ship as generated source in `create-threenative/templates/*/src/render/`.
  Two subpaths are the exception, as root rule 3 says: `@threenative/core/spells` and
  `@threenative/core/vfx` ship a stock look with named overrides on each call. In `src/vfx/`, the
  recipes are particle data and `src/vfx/volumes/` holds the 14 volumetric effects (PRD-1028). Each
  volume is one `Group` with an absolute clock, no per-frame history on the GPU and no scene-depth
  read, so it needs no compute support. `src/vfx/library/` holds the 104 spell effects of PRD-1049:
  `packages/core/vendor/spell-effects/` is donor code with its GLSL, `effect.ts` checks the overrides and feeds the clock, and
  `src/vfx/glsl/` turns the GLSL into TSL when an effect is made. The translator is internal, takes only
  what those effects use, and throws `TN_VFX_GLSL` on the rest.
- **React from the main entry or scene graph.** The optional `@threenative/core/react` subpath is
  UI plumbing: its peer dependencies are optional, the main entry cannot reach it, and it renders
  generated game appearance into `CanvasLayer`. Core stays consumable from R3F; React never owns
  the game loop or world scene.

## This package runs on the native host unmodified

Core has no export condition and must never need one — it is the same build on web and
native. Concretely:

- Use only globals the host shims (`fetch`, `localStorage`, `Worker`, `OffscreenCanvas`,
  `createImageBitmap`, WebGPU, streams). `document` and `window` exist on native as a
  **Three.js compatibility stub** — `document.body.appendChild` is a no-op and
  `createElement('canvas')` returns a fake. Treat any DOM reach beyond canvas acquisition as
  a native break.
- No dynamic `import()` and nothing that forces code splitting; the native bundle is a
  single import-free ESM file, asserted by `examples/native-smoke`.
- No WASM. If a capability needs it, it belongs behind a plugin (like physics), not here.

## The API is one page

`src/index.ts` is the whole public surface and is meant to fit on one page. Adding an export
is a design decision, not an implementation detail. Subpath exports (`./*`) provide
modularity — a new package does not.

Public and module-local interfaces use an `I` prefix. Classes and type aliases do not; in
particular, Godot-borrowed node names stay unchanged.

## Shape of the runtime

- `defineGame(config)` returns an `IGame` with `start()` / `stop()`. `stop()` must fully
  reverse `start()`: loop stopped, scene exited, registry cleared, plugin `dispose` called,
  cleanups drained, input disposed, store stopped, renderer disposed. A throwing scene exit must
  still reach every plugin/setup cleanup and renderer release; the original failure is retained.
  Every boot phase pushes its own release onto `cleanup` as it acquires a resource, and `#teardown`
  only drains that stack, newest first. A new acquisition pushes its release at the acquisition.
- A `Scene` is a class with five optional methods — `load`, `enter`, `update`, `exit`,
  `render`. Do not add a sixth.
- `ICtx` hands out the real objects: `ctx.scene` is a `THREE.Scene`, `ctx.camera` is a real
  camera, `ctx.physics` is whatever the plugin installed. There is no wrapper to unwrap, and
  none may be introduced.
- `ctx.state.set()` coalesces simulation and render-hook writes; the game publishes the latest
  snapshot once per rendered frame. `stateFlushMs` explicitly selects a slower interval.
- `Registry.snapshot()` prefers an entity's own `debug()` and falls back to `autoFields`. It
  is exposed as `window.__THREENATIVE__` in dev builds only, and playtest reads it.
- Scene-owned time lives behind `ctx.after`, `ctx.every`, `ctx.tween`; `Scheduler` and
  `ScheduleHandle` are the public supporting types, and transitions cancel it.
- `frameBudget.report` also receives window projection/span/static/validation/scene-warning telemetry.
  Its default preserves the existing console info/warn severities. A custom sink changes reporting,
  never measurement or validation.
- `TN_DEBUG=1`, `?tnDebug=1` or `globalThis.__THREENATIVE_DEBUG__ = true` before boot enables
  diagnostic producers and incumbent spans/counters. Each `TN_FRAME_BUDGET` window carries numeric
  observations in `counters.engine` and one ranked `TN_DEBUG_REPORT`, emitted in the task after
  the closing frame (at most one pending; `queryTelemetry` and `dispose` flush it). Measured CPU shares,
  getter-equivalent estimates, asynchronous wall times and counts/bytes have distinct bases;
  absent observations stay absent. `TN_HOT_CALL` names a measured system exceeding the observed
  frame interval; playtest fails that warning, while `TN_DEBUG_REPORT` remains informational.
  Keep GPU sample identities and parent/child CPU spans separate when interpreting the ranking.
- Each `TN_FRAME_BUDGET` window carries `stages` (PRD-771): the callback's frame split into the render phase's stages
  (`jsBefore`, `engineJs`, `wasmScene`, `wasmPlan`, `wasmCompute`, `wasmEncode`, `wasmPost`, `wasmSubmit`, `wasmPoll`,
  `wasmTail`, `wasmRendererGap`, `wasmDatabaseGap`, `wasmTargets`, `wasmOther`, `jsAfter`) plus the `update`, `overlay`, `ui` and `residual` phases, and `stageSum`, their per-frame sum. `wasmOther`,
  `wasmRendererGap`, `wasmDatabaseGap` and `engineJs` are subtractions, so unlocated time is a number. `stagesAtP95` is each
  stage's mean over the window's slowest frames, so the p95 frame has a cause. Pieces of `wasmPlan` ride beside it and stay out of the sum.
  On by default for one clock read per boundary; `?tnStages=0`, `TN_STAGES=0` or `globalThis.__tnStages = false` turns
  the meters off in core and in the engine, for the paired A/B of their own cost.
- In a browser page, `start()` routes each `console.log` / `console.info` line that starts with `TN_` to
  `console.debug` (DevTools "Verbose", still read by Playwright); `stop()` restores the console. `warn`,
  `error`, other lines and native hosts are untouched. `TN_LOG=1`, `?tnLog=1` or
  `globalThis.__THREENATIVE_LOG__ = true` prints markers at their own level.
- `ctx.renderer.observeGpuFrames({ maxFrames, maxQueries })` opts into complete, immutable render-query groups from the existing asynchronous timestamp resolver. Capacities bound pending, undrained and queued membership; losses and unavailable timestamp support fail explicitly. `take()` delivers each group once. `stop()` fences allocated frames and permits their drain; `dispose()` invalidates late completions. Observation preserves ordinary timestamp sampling. A benchmark needing every world frame requests the named `renderer.gpuTimestampFrameInterval: 1` override and joins query IDs to actual world renders, separating overlays. Ordinary games allocate no observation receipt. Browser/Linux correctness before this observer remains separate proof; actual observer performance qualification is still required.
- `ctx.beforeRender(cb)` runs once per actual world draw, after the frame's last fixed update and
  before the projection reconciles and the renderer draws; a held loader frame draws no world and
  dispatches nothing. It is scene-owned and cleared on scene change and stop, like `ctx.afterPhysics`.
- `AudioBus` is the audio sink; `IAudioBusOptions` and `IAudioPlayOptions` configure listener
  and voice cleanup.
- `ctx.random` is the seeded randomness surface playtest reports; `createRandom` and `IRandom`
  are its public types.

## Tests

`__tests__/*.spec.ts`, vitest, node environment — anything touching the DOM or a GPU needs a
stub. `constraints.spec.ts` and `build.spec.ts` guard the rules above; if one fails, the
change is the problem, not the test.
