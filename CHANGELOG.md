# Changelog

All notable changes to this project are documented in this file.

The history before 0.2.0 was not reconstructed from git.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `PhysicalBoneSimulator3D` is a ragdoll for humanoid characters (PRD-1046). A character that is shot or
  blown up goes limp in the pose of its clip, crumples, falls and rests on the ground. It finds the bones
  of Godot, Mixamo, Unreal and Blender rigs, or takes their names in `bones`. The game gives it the
  ground height and, when it wants, walls, water, the bullet and other bodies. The defaults are the falls
  of a private game, and every number is a named option. After a hit in the body or a leg the arms keep a
  little tension while the knees give way (`handHold`).

- Backend `@threenative/backend/full` adds `client.session()` (threenative-mmorpg PRD-132): one state
  machine without a UI framework, from login to lobby, room, queue and match and back. It refreshes the
  login, one tab at a time, reconnects a lost lobby, rejoins a running match after a page reload, limits
  each step in time and drops late replies of an older login or match. New calls: `auth.guest`,
  `auth.upgrade`, `auth.freshToken`, `profile`, `matches.list`, `matches.mine`, `leaderboards.get`,
  `lobby.social` (friends), and rooms, quick play, join and picks on `lobby.matchmaking`.
  `createBackendClient`, `BackendClient` and `BackendFullError` replace `createMmoClient`, `MmoClient`
  and `MmoError`, which stay as deprecated aliases for one minor version. `createBackendClient` keeps
  the login for all tabs by default. An HTTP call without a reply now fails with `timeout` after 10 s,
  and `auth.logout()` also ends the refresh token on the server.

- The Dev Dashboard has a Cloth section (Cloth Lab) for any rigged model in the project: pick the skinned
  mesh and the cloth bones, play a clip with the body really moving, tune every look-and-feel option of a
  skinned `SoftBody3D` against its engine default, and copy the settings as JSON for an agent or as a
  Blender script. Core adds `clothMaskFromBones(mesh, boneNames)` (a binary mask: 1 where a vertex has no
  weight on the named bones) and `ISoftBodyClothSettings`. `new SoftBody3D(skinnedMesh)` with no options,
  or `{ fromUserData: true }`, reads the lab's export from `mesh.userData.tn_cloth`, which Blender writes
  into the glTF node's `extras`.

- Backend adds the full-host client at `@threenative/backend/full` (leagueoflosers PRD-036,
  threenative-mmorpg PRD-113): accounts, characters, social, chat, store, notifications, world
  sessions, snapshots and reconnect, copied from the unpublished `@threenative/mmo` SDK. A full-host
  call that reaches the light host (`handleBackend`) throws `MmoError` with code
  `TN_BACKEND_UNSUPPORTED` and the method and path. The `.` and `./cloudflare` bundles import none of
  it; `@threenative/core` is an optional peer that only `./full` needs.

- Backend `@threenative/backend/full` re-syncs the threenative-mmorpg SDK (leagueoflosers PRD-029,
  PRD-015): `client.lobby()` opens a lobby session with the login JWT and no character, and
  `lobby.matchmaking` sends party, queue, ready check and draft calls and emits their pushes as typed
  events (`party`, `queue`, `readyCheck`, `draft`, `matchServer`, `error`). `auth.login` takes an
  optional `clientRuntime` (`tn_web`, `tn_desktop`, `unity_pc`, `unity_mobile`) for the login JWT
  `client_runtime` claim, and `auth.loginFederated` and `auth.linkProvider` add Steam, Apple and
  Google login.

- Backend `ServerClock` takes a tick rate (leagueoflosers PRD-028): `new ServerClock({ tickRate: 30 })`
  runs a 30 Hz match server, and `tickRate` and `tickMs` read it back. The default stays 20 Hz
  (`TICK_MS` 50), so full-host games do not change. `interpolate` takes the tick length as an
  optional third argument for its 250 ms extrapolation cap, and `EntityStore` passes its clock's.

- Core adds `applyEnvironment(scene, renderer, config)` and `applyTriplanarUvs(geometry, scale)`
  (PRD-973). The first sets sky, fog, sun, hemisphere light, IBL, exposure and the `WorldEnvironment`
  post chain from one config, takes every look value from the game, and restores the scene on
  `dispose()`. The second writes box-projected UVs so cliff walls do not stretch a texture. Core also
  exports `SceneContext`, an alias of `ICtx`.

- A hot update or a second `start()` no longer fails with `TN_WASM_RENDERER_SINGLE` (PRD-973):
  `createRenderer` waits for a start still in flight, releases the renderer this page still holds and
  prints `TN_RENDERER_REPLACED`. `GPUParticles3D` queues `emitParticle()` and skips `process()` before
  `attachRenderer`, with one `TN_PARTICLES_UNATTACHED` warning. A particle material with no map,
  alpha map, `colorNode` or `opacityNode` draws a soft round sprite (`TN_PARTICLES_SOFT_SPRITE`);
  `softSprite: false` keeps the material as given.

- Static prop kits support custom color, PBR values and texture maps by material slot. Tavern
  and Workshop models share selectable wood finishes.

- The Tavern Kit adds a storage barrel, wooden bucket, and tankard with adjustable diameters,
  named grips, and a removable barrel lid.

- The realistic Tavern Kit adds a width-adjustable trestle table, plank bench, serving
  counter and assembled dining set with named placement and join points.

- The Asset Library filters by setting and category alongside visual style and biome.
  Procedural assets include setting metadata such as Medieval, Modern and Sci-fi.

- The Asset Library's Workshop Kit adds a height-adjustable floor lamp, tilting desk lamp,
  and wall sconce with lit variants and light attachment points.

- The Asset Library's Workshop Kit adds a bookcase with configurable shelves, a double-door
  wardrobe, and a hinged storage trunk with item placement nodes.

- The Asset Library's Workshop Kit adds an adjustable office desk and swivel chair, a
  tilting monitor with 16:9 UI placement nodes, and an assembled office workstation.

- The Asset Library's Workshop Kit adds a width-adjustable vanity and bathtub, and a toilet
  with separately movable seat and lid.

- The Asset Library's Workshop Kit adds matching kitchen prep, sink and cooktop cabinets, with
  a width-adjustable run, named snap points, recessed basin and individually hinged doors.

- The Asset Library's Workshop Kit adds a dining table, slat-back chair, bench, and a four- or
  six-seat dining set with adjustable table width and named seat placements.

- The Asset Library's Workshop Kit adds a two- or three-seat sofa, armchair, adjustable coffee
  table, hinged media console and assembled lounge, all using the existing compressed wood maps.

- The Asset Library's Workshop Kit bakes seven furniture entries with adjustable work
  surfaces, independently movable storage parts, and compressed Poly Haven wood maps.

- The Asset Library's Logistics Kit adds six cargo, storage and handling models with
  matching fork and load positions, adjustable shelves, and independent container doors.

- The Asset Library's Sports Kit bakes soccer, basketball and court equipment with named
  placement points, adjustable fixture dimensions, and matching ball props.

- The Asset Library's Rail Kit bakes six modular railway GLBs, including a matching minecart
  with separately rotatable axle groups and a cargo attachment point.

- The Asset Library's Mechanism Kit adds six modular puzzle and transport GLBs with
  named signal, conveyor, deck and power cell attachment points.

- The Asset Library's Pickups pack bakes seven stylized recovery, access and equipment props
  as PBR GLBs. Use Accent color and Scale to make variants in the viewer or with `bakePickup`.

- The Asset Library's Frontier Kit bakes eight industrial buildings, utilities, resources
  and an assembled outpost for strategy games, with team color and scale controls.

- The Asset Library's Station Kit bakes 12 modular sci-fi interior pieces, props and an assembled
  junction as PBR GLBs. Set accent paint and optional ceilings in the viewer or with `bakeStation`.

- `@threenative/terrain` exports `paintCanopyCover` and `skyVisibility`, the bake-time canopy and
  sky-occlusion grids a streamed starter world reads.
- `@threenative/core/render/environment` is the one home of the environment measure-and-sample
  mechanism that twelve templates used to copy byte-for-byte: `measureEnvironment`,
  `sampleEnvironment` and its cache, `captureEnvironmentSnapshot`, `reportEnvironmentContribution`,
  `sampledRadiance`, the sampling-source check, and the gate that decides which renderer may run the
  material lane (`IMaterialLightingEnvironment`, `materialLightingEnabled`, `isWebGLFallbackRenderer`).

- `@threenative/procedural-environment` bakes rocks, cliffs, arches, mesas, sea stacks and
  mountains as GLBs (`bakeRock`, from the vendored Outcrop generator), and finds every tree,
  cover, debris and rock element by biome, kind or word (`environmentElements`,
  `environmentBiomes`): `environmentElements({ biome: "jungle", kind: "tree" })`.

### Breaking

- `@threenative/core` removes the zero-caller `AudioBus.reparent(camera)` alias (PRD-208). Replace
  any `bus.reparent(camera)` call with `bus.setCamera(camera)`.
- `@threenative/backend/full`'s `MmoError` is now a deprecated alias of the class `BackendFullError`
  (threenative-mmorpg PRD-132). `instanceof` and `code` work as before, and `error.name` now reads
  `BackendFullError`. `createMmoClient` is a deprecated alias too: its types are now
  `BackendClientOptions` and `BackendClient`, and `storage` also takes `"shared"`, `"tab"` and
  `"memory"`. Existing calls compile and behave as before.
- `@threenative/backend/full`'s `interpolate` takes an optional third argument `tickMs`
  (leagueoflosers PRD-028), the server tick length for its 250 ms extrapolation cap. Existing
  two-argument calls keep the 20 Hz `TICK_MS` and behave as before.
- `@threenative/core`'s `measureBodyCapsules` takes an optional fifth argument, `clothBones`: the
  bones that move the cloth, which never get a capsule. `SoftBody3D` passes every bone that moves a free
  cloth vertex. Existing calls keep the same capsules.
- `@threenative/core`'s `ctx.assets.memo` takes an optional trailing `options?: IMemoOptions`
  (PRD-993): `identity` adds content, version, seed, params and layout to the key, and `bypass`
  forces a rebuild for paired measurements. Existing two-argument calls keep the build-identity key
  and behavior; native hosts now persist the stored arrays in a bounded app-private store.
- `@threenative/core/world` adds an optional third argument to `surfaceSampler` (PRD-998).
  The fallback handles rotated or unevenly scaled meshes. Existing two-argument calls keep
  returning `null` for unsupported transforms and for points outside the field.

- `@threenative/playtest/runner` adds optional trailing arguments (PRD-987): `advanceTimeoutMs` takes
  `headroomMs`, and `bridgeWaitTimeoutMs`, `connectPlaytestBridge` and `connectPlaytestBridgeTransport`
  take `software` to widen waits on a declared software adapter (SwiftShader). Existing callers keep
  the previous defaults.

- Game state types take any object type (PRD-973): `defineGame`, `Scene`, `replay`, `playtest`, `ICtx`, `IGame`,
  `GameStore` and `acceptHotUpdate` constrain `TState extends object` instead of
  `Record<string, unknown>`, so an `interface GameState { ... }` with no index signature compiles. Every
  existing state type still satisfies the wider constraint. `IRendererLike` gains a required
  `shadowMap` getter (the raw renderer's live `{ enabled, type }`): a hand-written renderer stub typed
  as `IRendererLike` adds `shadowMap: { enabled: false, type: 0 }`.

- `@threenative/procedural-animals` is retired: `createAnimalActor`, `createAnimalGeometry`,
  `loadAnimalBake`, `parseAnimalBake` and `@threenative/procedural-animals/build` (`animalBakePass`,
  `bakeWolf`, `bakeWolfToFile`) are gone. The wolf ships as a baked, rigged GLB in ThreeNative's
  public asset catalog instead: `asset_search` with the `threenative` provider finds `wolf-grey` and
  `wolf-grey-high`, and `asset_download` saves the GLB. Version 0.1.19 stays on npm for existing games.

- `@threenative/terrain/kit`'s `bakeKit` also takes `{ look }`: a kit whose `recipe.json` has a
  `world` row bakes a streamed world (`<out>/world/`) with its own look and prop policy. Existing
  `{ sky, cookTerrainWorld }` calls are unchanged; only the declared option type widened.
- `@threenative/procedural-vegetation` is now `@threenative/procedural-environment`, because it
  also bakes rocks. Install the new name; `bakeVegetation` and `vegetationPresets` are unchanged.
  `bakeVegetation` returns `IEnvironmentBake[]`, the renamed `IVegetationBake`, with the same fields.

- `@threenative/core`'s `devGlobal` and `publishDevGlobal` take their `scope` argument explicitly
  rather than defaulting to `globalThis`: a default made an explicit `undefined` read the page's
  global, which is exactly the worker case a caller asks about. Both were new in this branch.

- `@threenative/core/render/environment` does not export `backlightMaterial`, `resolveKey` or
  `validateControls`: the backlight's shader constants decide how a surface looks, so those files
  stay in each game's `src/render/`. A game that imported them from the subpath — only this branch
  ever did — keeps the identical copies its kit already ships.

### Fixed

- Models load again once a web game's memory passes 2 GB. The threaded engine's glTF loader read the address it
  waits on as a negative number, so every later model failed with `Invalid atomic access index` (0.3.37 to 0.3.43).
- `TN_STARTUP_LATE` and `TN_STARTUP_HANDOFF_BOUNDED` no longer count the time a tab is hidden. A hidden tab runs no
  frame, so each 10 s startup bound starts again when the tab is shown.
- The texture streaming scan reads a material that many meshes share once, not once for each mesh, and
  `TN_BRIDGE_WARNING` now needs 0.5 ms of repeated reads as well as 2% of the frame. A repeated `.array` read, which
  sends a whole buffer, keeps the 2% rule alone.
- Error telemetry keeps the start and the end of a long message, names a refused shader by its fault, names the
  browser and its major version, and names the game of a standalone page.
- The web HUD no longer measures every `data-tn-interactive` element after each DOM change, or on every
  frame while a CSS animation loops. Only a native host reads those rectangles, so on the web
  `publishHitRegions` now measures once at mount and when `refresh()` is called.
- An object that waits hidden no longer has its shadow LOD chain built a second time. The hidden precache kept
  a cache of its own, so the engine simplified each mesh again in a match frame; both now share one cache.
- A new copy of a rigged model no longer makes the engine read every vertex again. The bounds of a skinned
  mesh need each bone's reach, and each mesh measured it alone. Clones that share a geometry, bind matrix
  and inverse bind matrices now share one scan, so only the first of them pays for it.
- Skinned `SoftBody3D` cloth (a cape on a GLB character): it no longer collides with capsules measured
  from a mesh skinned to its own bones, which inflated it; its first step starts at rest where the
  character stands then, not where it stood when the cloth was built; a plain `MeshStandardMaterial` or
  `MeshPhysicalMaterial` from `GLTFLoader` is converted to its node twin instead of throwing; the
  material's normals follow the simulated surface; and skin weights of 1e-3 or less no longer count
  toward the 8 pin bones.

- A GPU with ETC2 and no BC (an ARM Chromebook) no longer stops the launch with
  `TN_ASSETS_KTX2_UNSUPPORTED` on the default engine. The engine now reports
  `texture-compression-etc2` when ETC2 is the block format it uploads, so compiled KTX2 textures
  transcode to ETC2 and stay compressed, streamed and inside the texture pool budget. The engine
  uploads three's `RGB_ETC2_Format` (an opaque file) in its own 8-byte blocks, so `texture.format`
  reads what three built and the pool counts 8 bytes a block. Each compressed format takes only its
  own level size: a truncated level fails with `TN_NATIVE_TEXTURE_INVALID`. A BC GPU keeps BC7. A
  renderer with no block format still refuses by name.

## [0.3.11] - 2026-11-03

The entries below were recorded while `develop` moved from 0.3.3 to 0.3.11. Per-version notes for
0.3.4 to 0.3.10 were not reconstructed from git.

### Added

- `threenative-capabilities` step 3 now says how to *see* a mechanic, not only read it: the
  agent fetches `watch.mjs` from `threenative-reverse-engineer-mcp` and slices YouTube gameplay
  frames of a reference game into a tmp contact sheet, so a jump arc or a parry window is looked
  at instead of invented. Frames stay study material and never become game assets or citations.
- `create-threenative` bumped to 0.2.16 for the above; templates pin 0.2.16.

- The optional `@threenative/terrain` authoring addon validates and retains
  stable-key placement overrides through `validatePlacementOverrides` and
  `applyPlacementOverrides`. The example editor offers individual prop selection,
  ordinary Three.js gizmos, numeric transforms and measured grounding overrides.

- `create-threenative` ships an `optimizeModels()` Vite plugin, and every template
  wires it into `vite.config.ts`. At build time it regenerates each `public/assets/*.glb`
  from its source in `assets/models/` via gltf-transform whenever the source is newer
  (quantization + WebP + separate vertex layout; measured ~75–88 % smaller with mesh,
  bone and clip names preserved). Disable per project with
  `optimizeModels({ disabled: true })` or per invocation with `TN_NO_OPTIMIZE_MODELS=1`.
  Projects without an `assets/models/` directory are unaffected. Requires the template's
  new `@gltf-transform/cli` dev dependency only when a model is actually stale.
- `create-threenative` bumped to 0.2.3 for the above; templates pin 0.2.3.
- `TracerPool3D.spawn` accepts per-shot `widthScale`, `segmentLength` and `lifetime`
  overrides, so a game's shot-to-shot variation survives migration onto the pool.

### Breaking

- `@threenative/terrain/export` removes `exportWorldGLB`. Prepare the browser scene with
  `prepareWorldGLTF`, then encode it in Node with `cookTerrainWorld({ preparedWorld: prepared.json })`
  from `@threenative/assets`; the editor already uses this shared cook.

- `@threenative/assets`'s `cookTerrainWorld` declaration adds a prepared-world JSON overload
  for the terrain editor's portable GLB export. Existing state/species/out calls remain valid;
  the new overload embeds the game's frozen scene without instancing or filesystem output.

- `@threenative/terrain`'s `makeExport` declaration adds a `"project"` overload accepting
  a null terrain state, so recipes can be exported before the first evaluation. Existing
  calls remain valid; non-project exports still require an evaluated state.
- `@threenative/core`'s `AutoExposureNode` extends Three's `Node` instead of the `TempNode` that
  Three 0.187 deprecated (PRD-775), so its recorded signature changes. No game code names that
  base class: `exposure` still returns the same node with the same constructor arguments, and the
  `isTempNode` flag r187 no longer reads is gone (`isNode` answers instead).

- `@threenative/blender-bridge` (formerly `threenative-blender-mcp`) is now private and ships
  no MCP server. The `threenative-blender` server is gone from `.mcp.json` and every other host
  config, along with the `blender_status`, `blender_inspect`, `blender_convert`,
  `blender_recipes`, `blender_export_world` and `blender_run_python` tools. Blender conversion at
  build time is unchanged: `blenderImportPass` still converts `.fbx`, `.blend`, `.obj` and `.dae`
  through the same bridge, and the bpy recipes stay in `packages/blender-bridge/gpl/` to run with
  `blender --background --python`. Remove the stale `threenative-blender` entry from an existing
  project's MCP config; a fresh scaffold no longer writes it.

- `@threenative/core#sceneWarning` takes an optional fourth `gpuClass` argument and
  returns no verdict for `"software"`: a CPU rasteriser puts the GPU's work inside the
  render phase, so "the GPU is idle" is false there. Existing three-argument callers
  remain valid.

- `@threenative/playtest/runner#advanceFixedStep` now advances and settles each
  driven world frame individually, so browser HUD work runs between frames. Its
  optional fourth `settle` argument defaults to `true`; existing three-argument
  callers remain valid. Resource polling can pass `false` to keep its deadline.

- The unreleased terrain editor's `mountTerrainEditor` view factory receives
  `(host, controller)`. Its `IEditorView` implements `setDocument(document, revision)`
  so metadata edits can update the scene without dispatching terrain evaluation;
  `update(state)` can return resolved placements. Host-only callbacks remain valid.

- `@threenative/core`'s `renderer.projection` now also accepts
  `{ materialChecks: "spread" | "everyFrame" }` and not only a boolean (PRD-462). This widens the
  accepted values rather than removing one, so a game that passed `true` or `false` needs no
  change: `false` still declines the mirror and `true` still takes the default. The default is
  `materialChecks: "spread"`, which proves a bounded slice of the batched materials per frame
  instead of all of them; `materialChecks: "everyFrame"` is the check exactly as it shipped before
  the sweep existed, at about 1.1 µs a material per frame. Any other value throws at startup rather
  than falling back to a default nobody asked for.

## [0.3.3]

Superseded by 0.3.4 (tag `v0.3.4`, 2026-10-01). The release date of 0.3.3 was not recorded.

### Added

- An installed starter runs real browser gameplay after a game-only edit (PRD-366).
- Desktop release mode builds a complete OS container, and its game brand is inspectable
  (PRD-365, PRD-375); the Android release artifact carries the game brand (PRD-375).
- Rigging and humanoid retargeting through the asset MCP (PRD-383).
- Automatic rendering-performance defaults, render-camera culling, adaptive water and reflection
  budgets, and a force-integrated flight model (PRD-382, PRD-384).
- A searchable site with engine comparisons and evidence-backed benchmarks.

### Changed

- The native performance line: launch diagnostics, frame attribution, off-thread audio and
  cheaper UI overlay snapshots (PRD-442).

## [0.3.2] - 2026-09-12

### Added

- `pnpm release:native` stages, creates and uploads the `runtime-native-v<version>` prebuilt
  payload; `pnpm release` publishes the npm cohort and then the payload (PRD-378).
- Android emits a signed release APK and AAB from the current submission SDK (PRD-212).

### Fixed

- The publish lane waits up to 15 minutes for npm propagation before verifying the cohort.
- The clean-consumer Android lane provisions the debug keystore the aligner re-signs with.

## [0.3.1] - 2026-09-12

### Added

- `pnpm release:prepare` — one safe local command prepares a cohort: it bumps the public
  packages, syncs template pins and derived surfaces, and changes nothing else.
- Core accounts for warm-up candidates and observed pipelines, and holds explicit warm-up first
  use.

### Fixed

- Promoted consumer distribution is gated, and PRD-196 release readiness is publish-safe.

## [0.3.0] - 2026-08-31

### Changed

- First public cohort on the 0.3.x line: `@threenative/core`, `@threenative/physics`,
  `@threenative/playtest`, `@threenative/runtime-native` and `@threenative/ui` at 0.3.0.
- `threenative-engine-mcp` joins the published set.
- Every published tarball carries its README (PRD-133).

## [0.2.0] - 2026-08-16

### Changed

- Moved every publishable package and every template pin to the 0.2.0 release line.

[unreleased]: https://github.com/ThreeNativeHQ/threenative/compare/main...HEAD
[0.2.0]: https://github.com/ThreeNativeHQ/threenative/releases/tag/0.2.0
