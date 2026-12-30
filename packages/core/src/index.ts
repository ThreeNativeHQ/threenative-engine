/**
 * The version this library reports.
 *
 * `version.ts` is the one owner, generated from `package.json` at build time. Declared here rather
 * than re-exported under another name: the native engine's bundler reads this barrel for the
 * bindings a game may import, and `export { CORE_VERSION as version } from …` gave it a name the
 * module does not export, refusing every game that stamps the version into its HUD
 * (`TN_NATIVE_ENGINE_UNBOUND`).
 */
import { CORE_VERSION } from "./version.js";

export const version = CORE_VERSION;

/**
 * Play a skinned or sprite animation from game code.
 *
 * A locomotion clip's playback rate is matched to the ground the body actually covers, so feet
 * do not skate or spin — on by default, `strideSync: false` to keep the authored rate, and
 * `player.stride` reports the measurement either way. Name the body a game moves as
 * `strideRoot` when the rig is a child of it. Clips authored **in place** — every ActorX and
 * Unreal export, every Mixamo "in place" clip, every stock animal pack — are matched too: their
 * stride is read off the ground a planted foot sweeps, and `stride.inPlace` says so. A mesh counts
 * at its lowest geometry point, so a boot's origin may sit anywhere; an in-place clip with no
 * foot plant reports `inPlace: true` and `clipGroundSpeed: 0`, and stride sync stays off.
 * Evaluation is automatic by default: `updateRate: "auto"` follows measured camera visibility
 * and projected size. `updateRate: 1` evaluates every frame; another positive safe integer names
 * that frame interval. `updateRateReport` reports the effective rate, whether a named override is
 * active, and whether the latest update evaluated. One-shots and fades stay full-rate; root-motion
 * `AnimationComposer` advances every tick, and auto camera-ray targets and camera-parented rigs
 * stay full-rate. A public `mixer` `"loop"` listener promotes the player to full-rate and observes
 * only loop events after registration, so skipped pre-registration cycles are not replayed;
 * `updateRateReport` reports that effective rate.
 * @situation play an animation on a character
 * @situation switch a character between idle and attack clips
 * @situation stop a walking character's feet from sliding or spinning
 * @situation match a walk or run cycle to how fast a character is moving
 * @situation match an in-place walk cycle with no root motion to the body's speed
 * @situation find out what speed an animation clip was authored for
 * @situation reduce animation CPU for distant characters
 * @situation inspect the effective animation evaluation rate
 * @constraint name the body a game moves as strideRoot when the animated rig is a child of it
 * @constraint a one-shot clip always plays at its authored rate; the matched rate re-times loops only
 * @constraint a foot mesh is measured at its lowest geometry point (the sole), never its origin; a skinned mesh is measured through its bones
 * @constraint `stride.inPlace: true` with `clipGroundSpeed: 0` means no foot plant was found and stride sync is not active; the playtest `stride` observation carries `inPlace`
 * @constraint the matched rate is held inside 0.15x-3x; a speed outside what the clip's own stride supports is clamped, and `stride.rate` says so
 * @override strideSync controls whether the matched rate is applied while stride is still measured
 * @override updateRate: "auto" chooses the camera-based interval; 1 is full evaluation, and another positive safe integer requests that interval; a public `mixer` `"loop"` listener promotes effective evaluation to 1 to preserve event timing
 * @example const player = new AnimationPlayer({ clips, root: rig, strideRoot: body });
 */
export { AnimationPlayer } from "./animation.js";
/**
 * Pose a crowd whose clip times the game owns in one call: step every mixer by `delta` (default 0) and compose
 * the world matrices under each mixer's root, so the caller can read any bone's `matrixWorld` right after. The
 * Wasm engine runs the rigs on its threads with one crossing for the whole crowd; a loop over `mixer.update`
 * and `updateMatrixWorld` costs two crossings a rig on one thread. A game that lets clips run on their own
 * uses `AnimationPlayer`, which batches by itself.
 * @situation pose many animated characters whose clip time the game owns
 * @situation update a crowd of AnimationMixers in one call on engine threads
 * @situation a crowd of zombies, soldiers or villagers whose animation costs too much CPU time
 * @constraint Compose the parents of the roots first; the call composes from each root down.
 * @constraint Mixer events (`finished`, `loop`) are dispatched after every rig is posed, in the order given.
 * @constraint Rigs that share objects, for example a rider under his horse, are posed in order on one thread.
 * @example for (const man of crowd) man.action.time = man.clipTime;
 * poseMixers(crowd.map((man) => man.mixer));
 */
export { type IPosableMixer, poseMixers } from "./animation-batch.js";
export type {
  IAnimationPlayerOptions,
  IAnimationPlayOptions,
  IAnimationUpdateRateReport,
  IStrideReport,
} from "./animation.js";
/**
 * Compose game-authored locomotion and masked actions on one Three.js mixer.
 * @situation synchronize walk/run/strafe clips with different durations
 * @situation blend walking and running clips smoothly on a rigged character skeleton
 * @situation reload with the upper body while locomotion continues
 * @situation apply an additive recoil clip with an explicit reference pose
 * @situation route root motion through collision-aware character movement
 * @constraint one base phase, one masked override, at most two additive layers and eight actions
 * @constraint root motion requires a separate rig below the body; advance, CharacterBody3D.move, finish with observed accepted motion after physics, then existing IK
 * @constraint root motion excludes velocity-driven stride sync; unsupported parent transforms throw
 * @constraint source clips remain immutable; dispose at scene exit
 * @example const animation = new AnimationComposer({ root: rig, clips, samples: ["walk", "run"] });
 * animation.setWeights([0.5, 0.5]); animation.update(dt);
 */
export { AnimationComposer } from "./animation-composition.js";
export type { IAnimationComposerOptions } from "./animation-composition.js";
export type { IAnimationLayer, IAnimationMask } from "./animation-layers.js";
export type {
  IAnimationMotionDelta,
  IAnimationRootMotionOptions,
} from "./animation-root-motion.js";
/**
 * Select finite, normalized locomotion weights from sorted thresholds or a fixed triangulation.
 * @situation calculate 1D walk/run blend weights from speed
 * @situation calculate 2D locomotion weights from forward and strafe intent
 * @constraint duplicate samples, collinear triangles and invalid/incomplete triangulations throw at initialization
 * @constraint outside 2D queries project to the nearest boundary subedge; output is borrowed scratch
 * @example const blend = new BlendSpace1D([0, 2]); animation.setWeights(blend.sample(speed));
 */
export { BlendSpace1D, BlendSpace2D } from "./animation-blend.js";
/**
 * Shared preparation for an imported rigged character.
 *
 * Instances the rig with a skeleton-safe clone, normalises size with skin-aware measurement,
 * validates requested clips against the file and rig at load time, and sets up AnimationPlayer
 * with honest stride-root accounting.
 * Animation evaluation inherits AnimationPlayer's automatic camera-based `updateRate: "auto"`
 * default; `updateRate: 1` evaluates every frame, another positive safe integer requests that
 * interval, and `updateRateReport` exposes the effective rate, override status and latest result.
 * One-shots and fades stay full-rate; root-motion `AnimationComposer` advances every tick, and
 * auto camera-ray targets and camera-parented rigs stay full-rate. A public `mixer` `"loop"`
 * listener promotes effective evaluation to 1 and observes only loop events after registration,
 * so skipped pre-registration cycles are not replayed.
 * @situation put an animated character in the scene
 * @situation my imported character renders deformed
 * @situation instance an imported rigged character
 * @situation validate animation clips on a character rig at load time
 * @situation prepare a skinned character with safe skeleton cloning and stride sync
 * @situation reduce animation CPU for a crowd of imported rigs
 * @situation inspect an imported rig's effective animation evaluation rate
 * @constraint use strideRoot to name the body moved by game code when the rig is parented under it
 * @constraint requiredClips fails closed at load time if any requested clip is missing or binds 0 tracks
 * @override strideSync controls whether locomotion playback rate matches ground covered
 * @override size normalises the instance to real-world metres with skin-aware measurement
 * @override updateRate: "auto" chooses the camera-based interval; 1 is full evaluation, and another positive safe integer requests that interval; a public `mixer` `"loop"` listener promotes effective evaluation to 1 to preserve event timing
 * @example import { SkeletalMesh3D } from "@threenative/core";
 * const character = new SkeletalMesh3D({
 *   source: gltf.scene, clips: gltf.animations, requiredClips: ["idle", "walk"],
 *   size: { metres: 1.8, axis: "height" }, strideRoot: body,
 * });
 * body.add(character.root); character.play("idle");
 * function update(dt: number): void { character.update(dt); }
 */
export { SkeletalMesh3D } from "./skeletal-mesh.js";
export type { ISkeletalMesh3DOptions } from "./skeletal-mesh.js";
/**
 * Face a game-owned object toward a perspective or orthographic camera.
 * @situation keep a world-space marker or nameplate facing the camera
 * @situation billboard a tree, label, or effect under a rotated parent
 * @constraint call update from the owning scene; no global scene scan is installed
 * @constraint orthographic cameras use their forward direction, and lockAxis restricts world rotation
 * @example const billboard = new Billboard3D(label, { camera });
 * billboard.update();
 */
export { Billboard3D } from "./billboard.js";
export type { BillboardLockAxis, IBillboard3DOptions } from "./billboard.js";
/**
 * Produce a game-authored camera shake offset for a template-owned camera rig.
 * @situation add a hit, explosion, or landing shake to a camera
 * @situation compose a transient camera offset after camera damping
 * @situation the camera and screen jolt and rattle on a stomp, crash or heavy landing
 * @alias jolt the screen
 * @constraint amplitude, rotationAmplitude, frequency, decay, and curve are required game choices
 * @constraint update returns an offset and never writes to a camera
 * @example const shake = new CameraShake({ amplitude, rotationAmplitude, frequency, decay, curve });
 */
export { CameraShake } from "./camera-shake.js";
export type { CameraShakeCurve, ICameraShakeOffset, ICameraShakeOptions } from "./camera-shake.js";
/**
 * Create the portable asset loader a scene also receives as `ctx.assets`.
 * @situation preload models, textures, or audio before a scene enters
 * @situation keep downloaded web assets on disk between visits
 * @situation load and cache a PNG image or texture and assign it to a material map or UI marker
 * @situation download the next scene before the player gets there
 * @situation free the disk cache from a settings menu
 * @situation prefetch settled with zero bytes
 * @situation copy model geometry before a streamed LOD swap
 * @constraint Check `ctx.assets.cache.enabled`, manifest entries and `settledBytes` before claiming prefetch warmed a scene. With the cache disabled or manifest missing, paths can settle with zero bytes. Prefetch does no decoding. Await model or texture loads for spawn content.
 * @situation prefetch assets into the Cache Storage disk cache of a large web game
 * @situation load assets from a nonstandard base path or a compiled asset manifest
 * @situation stream a large game: boot on the spawn bytes and prefetch the rest
 * @situation make the first scene play before the whole game finishes downloading
 * @situation draw a heavy model's coarsest level first and its full detail when the file lands
 * @situation draw a model's textures at their resident mips first and the whole files later
 * @alias different area props
 * @situation coarse first model streaming
 * @situation streamMeshes and streamTextures: stream the meshes and textures of a model
 * @situation mip streaming textures
 * @situation TN_STREAMING_POOL
 * @situation TN_ASSET_LATE
 * @alias first playable screen external assets
 * @situation an asset pops in after the reveal and the game needs to count it
 * @situation a model texture looks blurry or low resolution right after load, then sharpens
 * @situation build a collider or navmesh from a streamed model only once its full file landed
 * @constraint reuse the loader handed to scenes as `ctx.assets` instead of building parallel caches
 * @constraint await everything the spawn camera sees before the reveal; `ctx.assets.prefetch` and the background fill are for content out of view, or the player spawns into a half-built world
 * @constraint a whole-file load requested after the reveal that the game had not `prefetch`ed logs one `TN_ASSET_LATE` line with its bytes, so a pop-in is countable from a playtest
 * @constraint web only: a native host reads installed files, so `ctx.assets.cache` reports `enabled: false` with the reason and `prefetch` resolves at once
 * @constraint streaming is engine-owned and on by default: a cooked LOD-chained model loads its `.coarse.<digest>.glb` companion first, then the full file at "soon" priority, and the full geometry replaces the coarse in place (clones and the projection mirror included); a failed coarse load falls back to the whole file and logs `TN_ASSETS_STREAM_FAILED`
 * @constraint texture streaming rides on the coarse parse: each shared `.ktx2` of that model is read by `Range` as its resident mips (the header and the tail), and the whole files replace them when the full model lands; a host without `Range` sends the whole file and keeps it whole. `TN_STREAMING_POOL` reports `files`, `residentBytes`, `fullBytes`, `deferredBytes`, `upgraded`, and the Range prefixes still shared as `streams` and `streamBytes`, once, two seconds after the last change; a released texture's prefix leaves `streams` once no other asset or drawn copy holds it
 * @override `assets.cache: false` turns the disk cache off and `assets.backgroundFill: false` turns the post-reveal fill off; both are reported on `ctx.assets.cache`
 * @constraint the whole texture keeps what the game set on the resident one (`anisotropy`, wrap, filters, offset, repeat, `userData`), so the swap changes the mips and nothing else
 * @override `ctx.assets.model(path, { whole: true })` resolves only once the full file has replaced the coarse companion, for a collider or navmesh that copies vertices once
 * @override `assets.streamMeshes: false` loads every model whole (reported once as `TN_ASSETS_STREAM_MESHES_OFF`); `assets.streamTextures: false` loads every model texture whole (`TN_ASSETS_STREAM_TEXTURES_OFF`)
 * @situation compressed texture upload on the owned engine (KTX2 to BC7 or ETC2 on the GPU)
 * @situation load a model with KHR_texture_basisu or EXT_meshopt_compression on the owned engine
 * @situation stream a finer mip level into a CompressedTexture that already draws
 * @situation KTX2Loader on the owned engine
 * @situation CompressedTexture upload
 * @situation TN_TEXTURE_TRANSCODE_TARGET
 * @situation TN_NATIVE_TEXTURE_UNSUPPORTED
 * @situation webRuntimeDecoders meshopt ktx2
 * @constraint every web build cooks meshopt geometry and KTX2 textures for both engines (`webRuntimeDecoders` in create-threenative answers `ktx2: true, meshopt: true`); the owned engine's glTF loader decodes both itself, with no JS decoder
 * @constraint the owned engine transcodes a KTX2 image to BC7 on a device with `texture-compression-bc`, else ETC2, else RGBA8 with an engine mip chain, and prints `TN_TEXTURE_TRANSCODE_TARGET <target>` once; a block format needs a width and height that are multiples of 4, so any other size stays RGBA8 and the same line names it
 * @constraint a three `CompressedTexture` (format plus `mipmaps`) uploads one GPU write per level; a block format the device lacks throws `TN_NATIVE_TEXTURE_UNSUPPORTED` by name instead of drawing garbage
 * @constraint levels are coarse-first: a level whose `mipmaps[i].data` is null is not resident and the texture samples its finest resident level; set `mipmaps[i].data` and `needsUpdate = true` to write that one finer level in place, without re-creating the texture or rewriting the other levels
 * @override `engine: "threejs"` runs three's own `KTX2Loader` and `MeshoptDecoder` in JS instead of the owned engine's decoders
 * @example const assets = createAssetLoader({ basePath: "/assets" });
 * const rock = await assets.texture("rock.png");
 */
export { ASSET_LATE_MARKER, createAssetLoader } from "./assets.js";
export { fetchAsset } from "./assets.js";
export { onLaunchFailure } from "./launch-diagnostics.js";
export { resetAudioCueLedger } from "./audio.js";
export type { ILaunchFailure, LaunchFailureKind } from "./launch-diagnostics.js";
export type {
  IAssetCacheState,
  IAssetLoader,
  IAssetLoaderOptions,
  IAssetPrefetchProgress,
  IAssetRequestOptions,
  ITextureOptions,
} from "./assets.js";
export type { AssetPriority, IAssetCacheReport } from "./asset-cache.js";
export type { AssetMemo, IMemoIdentity, IMemoOptions } from "./asset-memo.js";
export type {
  IAudioBusOptions,
  IAudioCompressorOptions,
  IAudioPlayOptions,
} from "./audio.js";
export type {
  AudioStreamState,
  IAudioStream,
  IAudioStreamOptions,
  IAudioStreamStats,
} from "./audio-stream.js";
/**
 * Route effects through a named audio bus.
 * @situation play a sound effect with a volume bus
 * @situation mute or adjust a category of game audio
 * @situation fade background music volume while a pause menu is open
 * @situation play a different looping music track when the scene or quest changes
 * @situation keep a gunshot audible at 20 metres by tuning positional falloff
 * @situation hold a loud mix below clipping with a compressor on the bus
 * @situation play cannon, wave, and ship sound effects
 * @situation lower one category of sound, such as a roaring engine or a narrator voice, without touching the others
 * @situation stream a long music track from a URL without downloading the whole file first
 * @constraint stream takes Ogg Vorbis from https:, http: or an asset path, buffers at most 4 s of decoded audio and needs WebCodecs AudioDecoder
 * @constraint create buses before playing clips and dispose them with the game
 * @constraint refDistance and rolloffFactor tune positional falloff and apply to playAt only
 * @constraint compressor takes threshold, knee, ratio, attack and release from the game and takes effect on the bus sum
 * @supersedes new Audio(
 * @situation duck effects while dialogue is playing and restore the latest volume
 * @constraint duck returns an idempotent release function. The smallest active gain factor wins
 * @example const effects = new AudioBus({ camera });
 */
export { AudioBus } from "./audio.js";
/**
 * Manage a camera or screen-facing canvas layer.
 * @situation place a HUD layer above the Three.js scene
 * @situation attach a canvas layer to a camera
 * @example const hud = new CanvasLayer(ctx.viewport);
 */
export { CanvasLayer } from "./canvas-layer.js";
/**
 * The one owner of a static screen over the world. Use the running game's own: `ctx.cover`.
 * @situation a menu, briefing, pause screen or opening film covers the whole canvas
 * @situation the game draws the world behind a static screen
 * @situation the menu freezes or answers late while the game loads
 * @constraint while it stands, the world is drawn only for the startup, for `warmUnculled` and for `lift()`; `ctx.beforeRender` does not run in other frames
 * @constraint an interactive cover lets the page paint between two load pieces; `TN_COVER` reports the draws and who asked for them
 * @override interactive: false loads at full speed behind a picture that nobody clicks
 * @example ctx.cover.show("menu"); await ctx.cover.lift(); menu.hidden = true;
 */
export { Cover } from "./cover.js";
export type { ICoverOptions } from "./cover.js";
export type {
  IThreeNativeAudioConfig,
  IThreeNativeAudioLoop,
  IThreeNativeAudioOverride,
  IThreeNativeAudioSpectrum,
  IThreeNativeBootSplash,
  IThreeNativeConfig,
  IThreeNativeIconVariants,
  IThreeNativeLodConfig,
  IThreeNativeLodGenerationConfig,
  IThreeNativeLodOverride,
  IThreeNativeLodRuntimeConfig,
  IThreeNativeTexturesConfig,
  ThreeNativeBackgroundMode,
  ThreeNativeLodMinTrianglesScope,
  ThreeNativeLodPreset,
  ThreeNativeOrientation,
  ThreeNativeUiRenderer,
} from "./config.js";
/**
 * Create a deterministic random source for portable gameplay.
 * @situation get a seeded deterministic random number generator — the same mulberry32 a game would hand-roll
 * @situation seed enemy patrol choices
 * @situation reproduce the same procedural level in a playtest
 * @constraint use the returned source instead of Math.random for replayable behavior
 * @supersedes Math.random(
 * @example const random = createRandom(42);
 */
export { createRandom } from "./random.js";
export type { IRandom } from "./random.js";
/**
 * Define the portable game entry shared by web and native.
 * @situation start a ThreeNative game from src/game.ts
 * @situation register physics and gameplay plugins
 * @situation bind a reload input action for a game's magazine and reserve ammo
 * @situation let the player zoom the camera with a wheel, pinch, or gamepad axis
 * @situation frame a camera behind the player
 * @situation use chase camera framing behind a race car
 * @situation make the player readable with an angled arena camera
 * @alias nearest target crosshair spawns
 * @alias third-person camera
 * @alias restart run without page reload
 * @alias field of view while aiming
 * @constraint keep DOM and React mounting in src/main.ts
 * @constraint bind scroll or pinch and read the intent with ctx.input.axis(name); do not add a window wheel listener
 * @constraint scroll: true uses the DOM wheel sign on browser and native: negative deltaY toward the user is positive intent
 * @example const game = defineGame({ input: { zoom: { scroll: true, pinch: true } }, scenes: { Play }, start: "Play" });
 */
export { defineGame } from "./game.js";
export {
  ATMOSPHERE_LUT_RESOLUTIONS,
  Atmosphere,
  AtmosphereLuts,
  LUT_RESOLUTIONS,
  directionFromSolarPosition,
  directionalTransmittance,
  resolveAtmosphereLutResolutions,
  resolveAtmosphereParameters,
  solarPosition,
  solarPositionAt,
  updateAtmosphereParameters,
  zenithTransmittance,
} from "./atmosphere/index.js";
export type {
  AtmosphereDirection,
  AtmosphereRgb,
  IAtmosphereLutResolution,
  IAtmosphereLutResolutions,
  IAtmosphereOptions,
  IAtmosphereParameterPatch,
  IAtmosphereParameters,
  IAtmosphereScenePass,
  IResolvedAtmosphereParameters,
  ISolarPosition,
  ISolarPositionInput,
} from "./atmosphere/index.js";
/**
 * Capture game-owned sky radiance into a sun-triggered, frame-budgeted environment map.
 * @situation light a scene from a procedural sky when its sun moves
 * @constraint use an initialized WebGPURenderer; the game supplies the sky and assigns the texture
 * @example const capture = new SkyCapture(renderer, skyNode); if (capture.update(sun)) scene.environment = capture.texture;
 */
export { SkyCapture, SkyCaptureSchedule } from "./render/sky-capture.js";
export type { ISkyCaptureOptions } from "./render/sky-capture.js";

/**
 * Register game-owned IComputeDriven objects with the shared compute lifetime.
 * @situation use IComputeDriven for a cloth, fluid, boid, or other GPU simulation
 * @situation run a compute shader every frame
 * @situation run a cloth or fluid simulation with ordered GPU passes
 * @situation keep IComputeDriven kernels warm before the first visible frame
 * @constraint add the object through ctx.add so it attaches, dispatches, and releases with its scene
 * @example const registry = new ComputeDrivenRegistry(); registry.add(cloth, ctx.renderer.raw);
 */
export { ComputeDrivenRegistry } from "./compute-driven.js";
export type { IComputeDriven } from "./compute-driven.js";
export { SoftBody3D } from "./softbody.js";
export {
  CLOTH_LAB_OPTION_KEYS,
  clothMaskFromBones,
  measureBodyCapsules,
} from "./softbody-skinned.js";
export { HairStrands3D, type IHairStrands3DOptions } from "./hair-strands.js";
export { WindField3D, windAt } from "./wind-field.js";
export type { ISoftBody3DOptions, ISoftBodyCollision } from "./softbody.js";
export type {
  ISkinnedSoftBody3DOptions,
  ISoftBodyCapsule,
  ISoftBodyClothSettings,
} from "./softbody-skinned.js";
/**
 * Pack a selected static scene into TSL storage nodes for an upstream BVH ray query.
 * @situation trace thousands of scene rays inside a TSL kernel
 * @situation build a contact-occlusion or visibility query over loaded meshes
 * @constraint call rebuild() after a scene transform or geometry change; the snapshot is static by default
 * @constraint rebuild() is an explicit CPU SAH build proportional to selected triangles; process() is a no-op, and the game pays upstream traversal per shader ray
 * @example const bvh = ctx.add(new GPUSceneBVH(ctx.scene, { include: (object) => object.userData.traceable === true }));
 */
export { GPUSceneBVH, bvhIntersectFirstHit, rayStruct } from "./gpu-scene-bvh.js";
export type {
  GPUSceneBVHTraceFunction,
  IGPUSceneBVHMaterialGroup,
  IGPUSceneBVHOptions,
} from "./gpu-scene-bvh.js";
/**
 * Reflection rays against the scene's triangles, in TSL. For a smooth surface, a ray finds what the screen cannot
 * show (a room behind the camera, the far side of an object) and returns the hit's position, normal and material.
 * The game lights the hit in its own stage. The kernel is plain TSL: float textures and a loop, no storage buffer.
 * @situation reflect what is behind the camera in a mirror or a chrome sphere
 * @situation make a glossy or wet floor reflect objects that are off screen
 * @situation trace a shadow ray from a reflected surface toward the sun
 * @situation split a surface's specular by roughness into traced, radiance-cache and diffuse-GI shares
 * @alias lumen reflections
 * @alias dedicated reflection rays
 * @constraint the pack is a snapshot of the static triangles taken when the object is built: build a new one after geometry moves
 * @constraint instanced, skinned, batched and morphing meshes are not in the pack; report.skippedMoving counts them
 * @constraint trace only pixels at or below maxRoughnessToTrace (0.4, Unreal's cut-off): each ray walks the tree
 * @constraint a ray visits at most maxSteps tree nodes, then reports a miss; hit light, the miss colour and the blend with the frame stay in the game's src/render/
 * @constraint the pack needs a device with float32-filterable
 * @override maxRoughnessToTrace, roughnessFadeLength, maxRoughnessToEvaluateRoughSpecular, roughSpecularFadeLength and maxSteps are game-owned choices
 * @example const traced = new TracedReflections(ctx.scene); const hit = traced.trace({ origin, direction, far: 30 }); // light hit.albedo at hit.position in the stage
 */
export { TracedReflections } from "./render/traced-reflections.js";
export type {
  IReflectionRoute,
  ITracedHit,
  ITracedRay,
  ITracedReflectionsOptions,
} from "./render/traced-reflections.js";
/**
 * Lumen's Screen Probe Gather: one probe per 16 x 16 pixels traces an 8 x 8 octahedron of rays, the probes are filtered
 * into an irradiance octahedron each, and a pixel blends the four nearest probes it can see, instead of every pixel
 * tracing its own rays. A ray that hits on screen returns the lit frame minus the cache along it; a ray that leaves the
 * screen continues through the packed scene up to the radiance cache's cell and reads the cache where it ended, so the
 * light that arrives from off screen is that direction's and not the pixel's mean.
 * @situation bounce light that reads the room off screen instead of a flat ambient term
 * @situation global illumination that costs a fraction of one ray per pixel
 * @situation the light a corner sees from around the wall, which a per-pixel screen trace loses
 * @situation lumen screen probe gather
 * @situation lumen final gather
 * @constraint the owned engine only: on engine: "threejs" the upstream node takes the camera as its fourth argument and has no probes, and gather() refuses
 * @constraint the gather is a delta in E / pi: multiply it by the receiver's diffuse colour (mrt({ diffuseColor })) and add it after the scene pass, and give the scene pass no other indirect diffuse or the light is counted twice
 * @constraint a viewport resize needs a new gather: the probe grid is fixed when it is built
 * @constraint the grid is the cost: downsampleFactor 16 and an 8 x 8 octahedron are Unreal's Epic, 32 and 8 its High
 * @constraint radiance answers in the frame's units (the cache read times the frame's gain), and a trace reads it only where the screen has nothing
 * @override downsampleFactor, tracingOctahedronResolution, cacheCellSize, timedPass and the strength of the composite are game-owned choices
 * @example
 * const gather = new ScreenProbeGather({ camera, viewport, radiance, trace });
 * const gi = gather.gather(convertToTexture(input), depth(), normalView());
 * const bounce = gather.getGINode().rgb.mul(diffuseColor.rgb);
 */
export { ScreenProbeGather } from "./render/screen-probe-gather.js";
export type {
  IScreenProbeCamera,
  IScreenProbeGatherOptions,
  IScreenProbeGatherReport,
  ScreenProbePass,
} from "./render/screen-probe-gather.js";
/**
 * Unreal's Short Range AO: a horizon search of 2 sweeps around the view normal, 3 samples each at the squared fraction
 * of a 32 px screen reach, at full resolution, with a bent normal at Epic. It is the occlusion that runs *with* dynamic
 * global illumination — the contact detail Lumen keeps after the screen probe gather has already answered the wide
 * occlusion — so a gathered frame is not darkened twice by two wide treatments. The result is one texture: `rgb` the
 * bent normal in view space, `a` the share of the hemisphere left open, which multiplies indirect light only.
 * @situation contact shadow at the foot of an object while dynamic GI runs
 * @situation dark line where a wall meets the floor, without a second wide AO over the gathered light
 * @situation lumen short range ao
 * @constraint it replaces GTAO when dynamic GI runs; a tier without GI keeps ambientOcclusion
 * @constraint the occlusion multiplies indirect light only: direct light and emission keep their own occlusion
 * @constraint multi-bounce and its albedo cap belong to the game's composite; Unreal caps the albedo at 0.5
 * @constraint an authored stage that carries its name must anchor itself (`before: "ssgi"`), because the chain's built-in order names no shortRangeAO
 * @override horizonSearchSliceCount, horizonSearchStepCount, reachPx, bentNormal and intensity are game-owned choices
 * @example
 * const shortRange = new ShortRangeAO({ camera, viewport: renderer.drawingBufferSize });
 * const contact = shortRange.occlusion(depth(), normalView());
 * const indirect = input.rgb.mul(contact.a);
 */
export { ShortRangeAO } from "./render/short-range-ao.js";
export type {
  IShortRangeAOCamera,
  IShortRangeAOOptions,
  IShortRangeAOReport,
} from "./render/short-range-ao.js";
/**
 * Collapse many copies of one game-authored shape into a single draw, without counting them first.
 *
 * `new InstancedMesh(geometry, material, count)` needs the count before anything is placed, so a
 * procedural builder ends up walking its layout twice or over-allocating. Place as you go and
 * `build()` once; the shape, the surface and every transform stay the game's, and the built mesh
 * is returned so instances can still be animated by the index `place` and `span` hand back.
 * @situation draw hundreds of repeated props without hundreds of draw calls
 * @situation draw thousands of identical instanced blocks or obstacles in one mesh
 * @situation automatically select instanced prop detail from projected screen error using baked AutoLOD chains
 * @situation place repeated props when the count is not known until the layout has been walked
 * @situation build a chain, railing, cable, or tie rod out of point-to-point segments
 * @alias landmarks points of interest
 * @alias obstacles collectibles increasing pace
 * @constraint geometry and material are required and come from the game; the batch chooses neither
 * @situation rewrite a dynamic InstancedMesh with InstancedBatch.pose() and uploadPrefix(mesh, ...attributes), or queue individual edits with uploadAt(mesh, slot, ...attributes)
 * @constraint upload helpers own the specified streams, including instanceMatrix. Use one record per instance. Keep bounds and visibility current separately
 * @constraint span stretches along +Y, so its geometry must be unit-height and centred on the origin
 * @constraint placing after build() throws, and build() returns undefined when nothing was placed
 * @constraint baked AutoLOD chains survive geometry clone/transform preparation and partition instances automatically into spatially bounded draws in the engine frame loop at 4 px projected error; public instance slots remain stable
 * @constraint unavailable authored levels report TN_INSTANCED_LOD_FAILED once naming the batch; a million-triangle batch with no chain reports TN_INSTANCED_LOD_UNAVAILABLE
 * @override autoLod: false leaves selection to the game; autoLod.maxPixelError and hysteresis override the measured-camera budget; lods supplies authored distance/geometry levels and wins over the baked chain
 * @override castShadow and receiveShadow pass through to the built mesh and default to Three.js's own false
 * @example const curbs = new InstancedBatch({ geometry: new BoxGeometry(1, 1, 1), material });
 * curbs.place({ position: [x, 0.08, z], rotation: [0, angle, 0], scale: [length, 0.18, 0.42] });
 * curbs.build({ castShadow: true, name: "curbs", parent: ctx.scene });
 */
export { InstancedBatch } from "./instanced-batch.js";
export type {
  IInstancedBatchBuildOptions,
  IInstancedBatchOptions,
  IInstancedPlacement,
} from "./instanced-batch.js";
/**
 * Instance an entire multi-mesh, multi-material static model across many placements in spatial
 * cells, keeping every child transform, baked AutoLOD chain and loader asset provenance intact.
 *
 * `InstancedBatch` instances one `(geometry, material)` primitive at a time; an imported model is a
 * tree of child meshes, nested transforms and multi-material groups. Calling `InstancedModel`
 * extracts every static part in source space, groups placements into XZ frustum-cullable spatial
 * cells (default 48 m), preserves baked `TN_discrete_lod` chains on single-material meshes, and
 * carries `tnAssetPath` provenance onto the built `InstancedMesh` batches so `TN_ASSET_UNUSED` and
 * `TN_STARTUP_OFFSCREEN_BYTES` recognize instanced scenery without manual `userData` bookkeeping.
 *
 * @situation instance a loaded multi-mesh glTF prop or building many times across a level
 * @situation replace repeated `clone()` calls on static glTF buildings, barriers or roadside scenery with instanced batches
 * @situation bucket scattered or instanced multi-part models into spatial cells for frustum culling
 * @constraint static meshes only: skinned meshes are skipped and an empty source throws; the game supplies source meshes, transforms and materials
 * @constraint multi-material sections clone the base geometry per draw-range slice; single-material parts share the base geometry and its baked AutoLOD chain
 * @constraint placing after build() throws, and build() returns an empty array when nothing was placed
 * @override cellSize sets the XZ spatial cell edge in metres (default 48), or false for one bucket across all placements
 * @override autoLod, skip, castShadow and receiveShadow pass through cleanly to the underlying meshes
 * @situation build a hedge row, a crowd of props or a planted field during play without a freeze: `buildAsync`
 * @constraint `build` fills every batch in one frame; `await model.buildAsync(options)` does the same work in slices
 * @example const trees = new InstancedModel({ source: model.scene, cellSize: 48 });
 * trees.place({ position: [x, 0, z], rotation: [0, yaw, 0], scale });
 * trees.build({ castShadow: true, name: "trees", parent: ctx.scene });
 */
export {
  INSTANCED_MODEL_DEFAULT_CELL_SIZE,
  InstancedModel,
} from "./instanced-model.js";
export type {
  IInstancedModelBuildOptions,
  IInstancedModelOptions,
} from "./instanced-model.js";
/**
 * Merge pieces a game authored out of primitives into one buffer, keeping each piece's own look.
 *
 * `InstancedBatch` collapses many copies of one shape; this collapses many *different* shapes that
 * never move relative to each other — a building, a ship, a character built from boxes, or the
 * static parts of an imported glTF model. Two things go wrong every time and neither is about how
 * any of it looks. `mergeGeometries` hands back `null` on mismatched inputs instead of throwing,
 * and the usual mismatch is invisible: one `ExtrudeGeometry` is non-indexed while every other
 * primitive is indexed, so the merge fails at the first piece and the scene never loads. And a
 * merged buffer draws with one surface, so per-piece colour is gone unless every piece carries a
 * flat `color` attribute written before the merge. Both are mechanical. By default every part is
 * stripped to position and the normals are recomputed from the merged buffer; pass `preserve` to
 * keep authored normals and texture UVs while baking each part's object transform. Geometry,
 * placement, colour and the surface it draws with all stay the game's.
 *
 * @situation bake a building, ship or character authored out of primitives into one draw call
 * @situation merge multiple static Three.js meshes into one mesh per material
 * @situation consolidate the static parts of an imported glTF model into one buffer
 * @situation preserve texture UV coordinates and authored normals while baking object transforms
 * @situation merge many small geometries and keep each piece's own colour
 * @situation stop mergeGeometries from silently returning null on an extruded shape
 * @constraint every part is de-indexed; without preserve it is stripped to position and normals are recomputed from the merged buffer
 * @constraint preserve keeps the listed channels, transforming position and normal by the part's placement matrix while UV values are retained unchanged
 * @constraint a part that does not carry a listed preserve channel throws naming the label, the part and the channel
 * @constraint either every part names a color or none does, and a mix throws
 * @constraint an empty part list throws, and a merge three.js refuses throws naming the label
 * @override color is per part and optional; without it no colour attribute is written and the surface alone decides
 * @override preserve is optional and empty by default: position-only merge with recomputed normals, exactly as before
 * @example const wall = new Mesh(mergeParts(pieces, { label: "gatehouse" }), stone);
 * // pieces are meshes, or { geometry, matrix, color } when the colour is per piece:
 * const banner = mergeParts([{ color: 0x8b2f1a, geometry: cloth, matrix: placement }], { label: "banner" });
 * // keep a model's texture UVs and authored normals while baking its transforms:
 * const hull = mergeParts(hullParts, { label: "hull", preserve: ["uv", "normal"] });
 */
export { mergeParts } from "./merge-parts.js";
export type { IMergePart, IMergePartsOptions } from "./merge-parts.js";
/**
 * Bake a hierarchy's static meshes into one mesh per material, with their transforms baked in.
 *
 * @situation collapse a building or ship of dozens of boxes into one draw call per material
 * @situation consolidate the static parts of a group before adding it to the scene
 * @constraint the material is the game's own instance and the split follows the materials the game
 * already made; nothing here decides appearance
 * @constraint the meshes come back in root's local space and unparented, with the originals still in the
 * tree: add them to root and remove the sources yourself, or both draw
 * @constraint a skinned or instanced mesh, and a mesh with several materials, is left out — its
 * vertices are not its own to bake
 * @constraint a group where only some meshes carry uv throws naming the label rather than losing the
 * texture mapping; a missing normal is recomputed
 * @override skip leaves one mesh out of its group and out of the result
 * @example const [hull, deck] = mergeByMaterial(ship, { label: "ship" });
 * // a piece that must keep moving at run time:
 * const [steady] = mergeByMaterial(ship, { label: "ship", skip: (mesh) => mesh.name === "radar" });
 */
export { mergeByMaterial } from "./merge-parts.js";
/**
 * Merge a hierarchy by material during play without a freeze: `mergeByMaterial` in slices.
 *
 * @situation merge a house, village or ship while the game runs without a freeze or a hitch
 * @situation a frame freezes in mergeByMaterial when a new area loads
 * @constraint the work runs in the time that all loading work shares, so the result comes some frames later: start it before the player can see the place
 * @constraint keep the tree still and its meshes alive until the promise resolves
 * @constraint the merged meshes come back unparented, as from `mergeByMaterial`: attach them with `addInSlices`
 * @override maxGroupVertices sets how large one merged mesh may be (default 131,072 vertices, about 4 MiB)
 * @example const parts = await mergeByMaterialAsync(house, { label: "house" });
 * await addInSlices(parts, (mesh) => scene.add(mesh));
 */
export { mergeByMaterialAsync } from "./merge-parts.js";
export type { IMergeByMaterialOptions } from "./merge-parts.js";
/**
 * Read a debug switch from the URL, or from `TN_DEBUG_*` in the environment on a native launch.
 * @situation read a debug toggle from the URL, an environment variable or a harness global
 * @constraint a name in camelCase becomes UPPER_SNAKE: `debugFlag("freeCam")` reads `?freeCam` or `TN_DEBUG_FREE_CAM`
 * @constraint `0` and `false` are off, so a saved URL cannot turn a switch back on
 * @example import { debugFlag } from "@threenative/core";
 * if (debugFlag("freeCam")) camera.flyMode = true;
 */
export { debugFlag } from "./debug.js";
/**
 * Read the text a debug switch was given by the launch, on the same rule as `debugFlag`.
 * @situation read a debug override whose value is not a boolean
 * @situation override a quality tier or a mode for one run without changing the code
 * @constraint the same name rule as `debugFlag`: `?quality=` on the web, `TN_DEBUG_QUALITY` on a native launch
 * @example import { debugValue } from "@threenative/core";
 * const tier = debugValue("quality");
 */
export { debugValue } from "./debug.js";
/**
 * Publish one game object under `__THREENATIVE__.debug` for a capture script or the console.
 * @situation expose a game object to a capture script or the console in dev builds
 * @constraint development builds only; a production build publishes nothing
 * @example import { exposeDebug } from "@threenative/core";
 * exposeDebug("player", player);
 * // then from the console: __THREENATIVE__.debug.player
 */
export { exposeDebug } from "./debug.js";
/**
 * The one name every dev surface publishes under, and the reader/writer for it.
 * @situation read or extend the `__THREENATIVE__` object a dev launch publishes
 * @constraint every dev surface publishes under this key; the worker's typed mirror tuple names it too
 * @example import { DEV_GLOBAL_KEY, devGlobal } from "@threenative/core";
 * const tools = devGlobal(globalThis);
 */
export {
  DEV_GLOBAL_KEY,
  type DevGlobal,
  type IDevTools,
  devGlobal,
  publishDevGlobal,
} from "./dev-global.js";
/**
 * Draw a model too detailed for the screen to resolve, without submitting the part it cannot.
 *
 * **This is on, and a game does not call it.** Any primitive of 65,536 triangles or more bakes to a
 * cluster DAG in the asset pipeline, the loader returns a `ClusteredMesh` for it, and the engine
 * takes the cut every frame before it renders. Each frame the mesh submits one draw holding only
 * the clusters whose error projects to fewer than `errorPixels` screen pixels; a mesh nothing has
 * cut yet draws in full, so the worst case is an ordinary `Mesh`. Geometry, surface and every
 * appearance parameter stay the game's.
 *
 * @situation draw a model too detailed for the screen to resolve
 * @situation import a scanned or sculpted mesh of millions of triangles and still hold the frame
 * @situation stop a dense rock face or terrain body from costing its full triangle count up close
 * @constraint the bake happens in the asset pipeline, never at run time — there is no runtime flag
 * @constraint the payload costs about 3-4x a baked primitive's bytes; `assets.models.virtual: "none"` opts out and `minSourceTriangles` moves the 65,536 line
 * @constraint needs a perspective camera; a screen-space error has no meaning without one
 * @constraint one shadow cut is chosen at load and does not follow a shadow camera
 * @override errorPixels sets the screen-space error budget, default 1 pixel
 * @override recutDistance sets how far the camera moves before the cut is retaken, default a thousandth of the mesh's radius
 * @example
 * // Nothing to call: the loader returns one of these and the engine cuts it every frame.
 * const face = await ctx.assets.model("quarry-face.glb");
 * ctx.scene.add(face.scene);
 */
export { ClusteredMesh } from "./clustered-mesh.js";
/**
 * Draw many copies of one over-detailed body, each at the detail its own distance earns.
 *
 * `InstancedBatch` collapses repeated props into one draw and gives every copy the same triangles.
 * This gives a copy two hundred metres away a coarser cut than one twelve metres away, and still
 * submits one draw per distance group rather than one per copy — which is what makes four hundred
 * scanned boulders affordable. The shape, the surface and every transform stay the game's.
 *
 * @situation draw hundreds of copies of a scanned or sculpted body without hundreds of draw calls
 * @situation stop distant copies of a dense prop from costing their full triangle count
 * @constraint the body's geometry must carry a cluster table from `assets.models.virtual`
 * @constraint every copy is placed before build(); place() after build() throws
 * @override distanceRatio sets how wide one distance group is, default 1.25
 * @override errorPixels sets the screen-space error budget, default 1 pixel
 * @example
 * const boulders = new ClusteredBatch({ geometry, material, table });
 * boulders.place({ position: [x, y, z], rotation: [0, angle, 0] });
 * boulders.build({ name: "boulders", parent: ctx.scene });
 * // in the scene's update, before the render:
 * boulders.update(ctx.camera, ctx.renderer.domElement.height);
 */
export { ClusteredBatch } from "./clustered-batch.js";
export type {
  IClusteredBatchBuildOptions,
  IClusteredBatchOptions,
  IClusteredPlacement,
} from "./clustered-batch.js";
/**
 * Take every clustered mesh under a root through this frame's cut, before the render.
 *
 * The engine already does this for the scene it renders; reach for it only to cut a subtree the
 * engine does not render, such as one staged for a camera of your own.
 *
 * @situation cut a virtual-geometry subtree the engine does not render itself
 * @example updateClusteredMeshes(stagedRoot, myCamera, ctx.renderer.domElement.height);
 */
export { updateClusteredMeshes } from "./clustered-mesh.js";
// `VirtualGeometryPlugin`, `selectClusterCut` and `pixelsPerUnit` are deliberately not exported: the
// loader registers the plugin itself, and the other two are the rule's internals — a game that had
// to call them would be re-implementing the cut rather than using it.
export type { IClusteredMeshOptions, IClusterTable } from "./clustered-mesh.js";
/**
 * Draw a model at the detail its projected geometric error earns, from a chain the asset cook baked.
 *
 * **This is engine-owned, and a game does not call it.** `assets.lod: {}` opts in — the default-on
 * front door opens after qualification — the `model` pass bakes `TN_discrete_lod` into eligible
 * models, the loader registers the reader, and the engine runs the selection every frame before it
 * renders. Each frame the mesh picks the cheapest baked level whose measured error projects to fewer
 * than the resolved pixel budget, taking the camera's own projection, zoom, viewport and a
 * conservative nearest depth into account. Refinement is immediate; coarsening waits for the
 * resolved hysteresis. A mesh with no baked chain draws its full geometry.
 *
 * @situation draw a vehicle or hull built from many small meshes at distance without its full triangles
 * @situation stop a distant model from costing its authored mesh count and triangle count
 * @situation one source model, right detail by default, no hand-authored LOD files
 * @constraint the chain is baked by the asset cook; there is no runtime generation and no runtime flag
 * @constraint `assets.lod: false` opts out globally and `assets.lod.overrides` per asset, with no runtime controller installed
 * @constraint only static indexed triangles are eligible; skinned, morphed, alpha-blended or authored-LOD meshes keep full detail
 * @constraint the real gate is measured benefit: a level must save at least `minSaving` (20% default) of its predecessor, and a mesh that cannot is skipped, not forced
 * @override `assets.lod.generation.maxLevels`, `.minTriangles`, `.minTrianglesScope`, `.minSaving` and `.errorTargets` move the bake's ceiling, pre-filter, its scope, its saving rule and its error ladder; `assets.lod.runtime.maxPixelError` and `.hysteresis` move the runtime budget and coarsen band; all by project, preset or asset
 * @example
 * // Nothing to call: the loader returns a mesh with the chain and the engine selects every frame.
 * const hull = await ctx.assets.model("hull.glb");
 * ctx.scene.add(hull.scene);
 */
export {
  DISCRETE_LOD_DEFAULT_ERROR_PIXELS,
  DISCRETE_LOD_DEFAULT_HYSTERESIS,
  updateModelLods,
} from "./model-lod.js";
/**
 * The full-detail geometry of a mesh the loader gave an automatic LOD chain.
 *
 * Selection swaps `mesh.geometry`, so a ray test or a collision body built from the current geometry
 * would change with the camera. Framework picking and gameplay collide against this instead: the
 * authored LOD0, which never changes as the camera moves.
 *
 * @situation collide or ray-test the authored geometry of a mesh whose render detail changes with distance
 * @example const geometry = baseGeometryOf(mesh);
 */
export { baseGeometryOf } from "./model-lod.js";
/**
 * True while a geometry is the coarse companion a streamed model draws first (PRD-860), before its
 * full file replaces it in place. A caller that copies vertices (a trimesh collider, a navmesh bake,
 * a merge) waits with `ctx.assets.model(path, { whole: true })` instead of copying the coarse ones.
 *
 * @situation collider or navmesh built from a model is coarser than what is drawn
 * @situation wait for the full model before copying its vertices
 * @situation whole model before collision
 * @situation TN_COLLIDER_COARSE
 * @constraint `CollisionShape3D.fromMesh` with "trimesh" or "convexHull" on a streamed geometry warns `TN_COLLIDER_COARSE` naming the mesh and the `{ whole: true }` override, and still builds
 * @example const coarse = isStreamedGeometry(mesh.geometry);
 */
export { isStreamedGeometry } from "./model-lod.js";
/**
 * The cooked automatic LOD chain (`TN_discrete_lod`) a loaded geometry carries, or `undefined`.
 *
 * Its levels share the base's vertex attributes and differ only in index, and `errors` are each
 * level's world-unit error in the base's own space. A caller that draws one geometry many times
 * (an instanced batch, a streamed world level) reads the reduced shapes here instead of re-cooking.
 *
 * @situation draw a cooked reduced level of a model in an instanced batch or streamed world level
 * @constraint a geometry the loader built no chain for returns undefined
 * @example const chain = lodChainOf(baseGeometryOf(mesh)); const far = chain?.levels.at(-1);
 */
export { lodChainOf } from "./model-lod.js";
/**
 * A far level for a card mesh (needle or leaf quads): keep a share of its cards and grow each kept
 * card about its own centre, so the crown holds its total surface area, as Unreal's Nanite
 * "Preserve Area" foliage does. A simplifier cannot reduce disconnected cards, so the cooked chain
 * leaves them at full count.
 *
 * @situation far trees draw too many alpha-tested needle or leaf card triangles
 * @constraint the geometry must be indexed and carry no material groups, else it throws
 * @constraint keep is in (0, 1]; a share that drops nothing returns the same geometry
 * @constraint the choice is deterministic, and the source geometry is left untouched
 * @example const far = thinCards(needles.geometry, 0.4); // 40% of the cards, same area
 */
export { thinCards } from "./card-lod.js";
/**
 * The screen pixels one world unit covers at `depth` for this camera and viewport.
 *
 * Perspective divides the projected scale by the depth; orthographic has no depth term and uses the
 * frustum height instead. This is the number a level of detail is chosen against: multiply a
 * level's world-space error by it and you have the on-screen error a player can see, which is the
 * comparison `updateModelLods` makes from the baked chain.
 *
 * @situation pick a level of detail from an object's projected size in pixels on screen
 * @situation know how many screen pixels a world-space error covers at a given distance
 * @constraint a non-positive viewport height, a non-positive frustum height or an unprojectable camera throws
 * @constraint a non-positive depth has no projected scale and returns Infinity
 * @example const pixels = lodPixelScale(camera, canvas.clientHeight, mesh.position.distanceTo(camera.position));
 */
export { lodPixelScale } from "./model-lod.js";
/**
 * Keep an object drawn even when the render camera cannot resolve it.
 *
 * The engine's projected-size gate is on by default: an object whose world bounding sphere
 * projects to fewer than 0.5 raster pixels in the camera about to render it is not submitted, per
 * camera. Mark the player's own cockpit, a nameplate, a quest marker, or anything a game never
 * wants to pop out of the frame. `alwaysRender(object, false)` removes the marker. Camera-attached
 * objects and shadow casters are already kept, and the number of marked objects is reported beside
 * the cull in the `TN_PROJECTION` window rather than hidden. The threshold itself is
 * `renderer.minimumProjectedPixels` — a larger number cuts more aggressively, `false` leaves
 * every object drawn while still measuring.
 *
 * @situation keep a small object drawn when the engine would skip it as too far to resolve
 * @situation stop my cockpit, marker or player model popping out at distance
 * @situation a tiny object disappeared at range and I need it always visible
 * @situation widen or narrow the projected-size cull with a named threshold
 * @constraint the marker is per object and is reported as `exemptMarked` in the projection window
 * @constraint `renderer.minimumProjectedPixels: false` leaves the scene drawn and keeps the measurement on
 * @override renderer.minimumProjectedPixels sets the projected-pixel threshold, default 0.5
 * @example import { alwaysRender } from "@threenative/core";
 * alwaysRender(ctx.camera.children[0]); // a camera-attached cockpit stays drawn
 */
export { alwaysRender } from "./render-camera-cull.js";
/**
 * Walk the scene graph's world matrices each frame without recursing into a hidden subtree.
 *
 * On by default as `renderer.matrixWorld: "visible"`. three's `updateMatrixWorld` recurses into
 * every child whatever its `visible` flag, so a hidden LOD body, a merged stand-in and a parked
 * model cost a world-matrix multiply each while nothing under them can draw. This pass mirrors
 * three exactly for every visible node and defers a hidden node's subtree until the frame it shows
 * again. A class that overrides `updateMatrixWorld` (`SkinnedMesh`, `Camera`) runs its own, and a
 * hidden node that holds bones is walked, so no skeleton or view matrix goes stale.
 *
 * @situation update the world matrices of the visible objects each frame instead of the whole scene
 * @situation the per-frame world matrix walk is hot in a profile
 * @situation stop multiplying matrices for hidden models, LOD levels and merged stand-ins
 * @situation a game needs every node walked, exactly as three's own updateMatrixWorld does
 * @constraint a game that reads a hidden object's matrixWorld directly must use getWorldPosition or updateWorldMatrix(true, false) first
 * @constraint `renderer.matrixWorld: "all"` visits every node; `TN_PROJECTION` reports the visited count either way
 * @override renderer.matrixWorld: "all" runs three's full walk instead of the visible-only default
 * @example import { MatrixWorldPass } from "@threenative/core";
 * const pass = new MatrixWorldPass(); // renderer.matrixWorld defaults to "visible"
 */
export { MatrixWorldPass } from "./matrix-world.js";
export type { IMatrixWorldReport, MatrixWorldMode } from "./matrix-world.js";
/**
 * Read where the frame's milliseconds went, per presented frame, on any platform; each
 * `TN_FRAME_BUDGET` window also carries the GPU time per resolved frame and the draw calls and
 * triangles each render pass submitted.
 * @situation show an on-screen frame time meter with p50, p95 and p99 percentiles
 * @situation find out why a game runs slowly on a phone
 * @situation attribute a frame to present wait, simulation, three.js render, or overlay
 * @situation tell whether the GPU is the frame's constraint from a per-frame series, not one lagged timestamp
 * @situation split a frame's draw calls and triangles per render pass (main, shadow, reflection)
 * @situation tell a shadow or reflection pass's cost from the main colour pass
 * @situation retain every asynchronous GPU render frame for a complete paired benchmark
 * @constraint on by default and printed as TN_FRAME_BUDGET; defineGame({ frameBudget: false }) silences the marker, not the measurement
 * @constraint per-pass numbers are attributed to the innermost active render call, so nested shadow and reflection passes do not read as main
 * @constraint GPU is a mean/p50/p95/max series over resolved frames (`gpu`) with `gpuStale` counting frames that had no fresh reading; absent means no timestamps, never zero
 * @constraint `ctx.renderer.observeGpuFrames({ maxFrames, maxQueries })` is opt-in, bounded and fail-closed; `take()` delivers immutable complete render-query groups once, while `status()` reports pending/undrained/queued membership and losses
 * @constraint observation preserves ordinary sampling; a complete benchmark explicitly requests `renderer.gpuTimestampFrameInterval: 1` and joins Three query IDs to actual world renders, including separate overlay IDs
 * @constraint `stop()` fences allocated frames and drains existing resolver work; `dispose()` invalidates late completions, and a failed observation must be disposed before replacement
 * @example defineGame({ frameBudget: { reportEvery: 120 }, scenes: { Play } });
 */
export {
  FRAME_BUDGET_MARKER,
  FRAME_BUDGET_PHASES,
  FRAME_HITCH_MARKER,
  FrameBudget,
} from "./frame-budget.js";
export type {
  FrameBudgetPhase,
  IFrameBudgetOptions,
  IFrameBudgetSimulation,
  IFrameBudgetPassSummary,
  IFrameBudgetSummary,
  IFrameBudgetWindow,
  IFramePhaseSample,
} from "./frame-budget.js";
export type { FramePassKind, IRenderPassSample, MainDrawSource } from "./render-pass-budget.js";
/**
 * Read the GPU milliseconds of each named render pass of the newest resolved frame, such as `SSGI`
 * or `AO`, with the whole frame's total.
 * @situation read the GPU cost of one post-processing stage
 * @situation tell which render pass takes the GPU time
 * @constraint absent before a whole frame resolves and on an adapter without timestamp queries; the frame number counts each reading once
 * @example const reading = stageGpuReading(renderer); const ssgiMs = reading?.stages.SSGI;
 */
export { stageGpuReading } from "./render-pass-budget.js";
export type { IStageGpuReading } from "./render-pass-budget.js";
/**
 * A cost ladder for one render stage: the whole GPU frame against the frame period moves it, by
 * Unreal's DynamicRenderScaling rule. A frame over the period for 2 frames in a row steps the level
 * down at once, a frame over the period less 10% headroom steps it down after the 8-frame change
 * period, and a frame with room steps it up. A stage steps only when it could absorb the overage at
 * zero cost, and a level that failed is retried after a growing wait. It decides when to move; the
 * game applies the move.
 * @situation step a render stage down when the GPU frame goes over the frame period
 * @situation pick a quality level from measured GPU time without oscillating
 * @constraint levels are listed cheapest first, and the frame period is the game's own display target
 * @constraint a frame without a resolved GPU reading never moves the level
 * @override explicit: true keeps the level and only reports a frame over the target
 * @example const ladder = new BudgetLadder({ levels: ["low", "high"], framePeriodMs: 1000 / 60, start: "high" }); const window = ladder.observe(stageMs, frameMs);
 */
export { BudgetLadder } from "./render/budget-ladder.js";
export type { BudgetVerdict, IBudgetLadderOptions, IBudgetWindow } from "./render/budget-ladder.js";
/**
 * Reports what a game's global illumination costs against the frame period: the GI share of the GPU
 * frame and whether the frame fits its period less 10% headroom. The method (`none`,
 * `irradianceField`, `screenProbeGather`) holds its level while the game runs, as Unreal's Lumen
 * does: a frame over its period gets cheaper through the primary resolution scale, and the GI pass
 * follows the lower resolution. The budget is the frame period, never a GI time in milliseconds,
 * because a stage reading moves with the GPU clock.
 * @situation global illumination costs too much on a weak GPU
 * @situation see what share of the GPU frame the bounce light takes
 * @situation quality tier for indirect lighting that follows the hardware
 * @constraint the method never changes while the game runs: the primary resolution scale is the run-time lever
 * @constraint the GPU time of a pass is read by the scene name three or the game gave it, so name every GI pass in `stages`
 * @constraint timestamp queries are needed: without them every window is unobserved
 * @alias lumen scalability
 * @alias sg.GlobalIlluminationQuality
 * @alias final gather method
 * @example
 * const gi = new GIBudget({ method: "screenProbeGather", stages: ["SSGI"], framePeriodMs: 1000 / 60 });
 * ctx.beforeRender(() => gi.observeRenderer(ctx.renderer.raw));
 */
export { GI_METHODS, GIBudget } from "./render/gi-budget.js";
/**
 * Shows the indirect diffuse light of a frame by itself, the counterpart of Unreal's Lumen
 * `Visualize IndirectDiffuse` mode, so a lighting gap against a reference can be told apart from a scene gap.
 * The game's chain builds the term; this class selects it and fails when the term is missing.
 * @situation see only the bounce light of a frame
 * @situation compare indirect lighting alone against Unreal
 * @situation debug global illumination by looking at the indirect diffuse term
 * @constraint the game's render chain builds the indirectDiffuse node (gathered and cached light times albedo); this class draws nothing else
 * @constraint a mode whose term the chain did not build throws instead of showing the finished frame
 * @override mode: "off" returns the finished frame unchanged
 * @alias lumen visualize
 * @alias indirect diffuse only
 * @alias r.Lumen.Visualize.IndirectDiffuse
 * @example
 * const view = new GIVisualize({ mode: "indirectDiffuse", beauty: frame, indirectDiffuse: albedo.mul(bounce) });
 * pipeline.outputNode = view.node;
 */
export { GI_VISUALIZE_MODES, GIVisualize } from "./render/gi-visualize.js";
export type { GIVisualizeMode, IGIVisualizeOptions } from "./render/gi-visualize.js";
/**
 * Steps a game's soft-shadow tier down (`low`, `medium`, `high`) when the whole GPU frame stays over
 * the frame period, and back up when the frame has room, by the settings of Unreal's virtual shadow
 * map budget (a linear model, 5% headroom). A frame that is slow for another reason keeps its
 * shadows: the tier steps only when the shadow passes could absorb the overage. The game owns the
 * sample counts of each tier and rebuilds its filter on each step; the tiers follow Unreal's
 * `sg.ShadowQuality` Low, Medium and Epic.
 * @situation soft shadow filter costs too much on a weak GPU
 * @situation step the shadow quality tier when the GPU frame goes over the frame period
 * @situation shadow quality tier that follows the hardware
 * @constraint the game rebuilds its filter with the tier's sample counts on each step; this class draws nothing
 * @constraint timestamp queries are needed: without them every window is unobserved and the tier holds
 * @constraint the rule reads the whole GPU frame and the `Shadow` stage, which the receiver filter inside the colour pass is not part of
 * @override explicit: true keeps the game's own sample counts and reports an over-budget frame
 * @alias virtual shadow map scalability
 * @alias sg.ShadowQuality
 * @example
 * const filter = new ShadowFilterBudget({ tier: "high", framePeriodMs: 1000 / 60, onStep: (tier) => { light.shadow.filterNode = filterFor(tier); } });
 * ctx.beforeRender(() => filter.observeRenderer(ctx.renderer.raw));
 */
export {
  SHADOW_FILTER_TIERS,
  SHADOW_STAGES,
  ShadowFilterBudget,
} from "./render/shadow-filter-budget.js";
/**
 * Parse a `TN_SHADOW_TIER` console line back into its report, or `undefined`.
 * @situation inspect which shadow filter tier ran and why it stepped
 * @constraint non-marker lines and malformed markers return `undefined`
 * @example const report = readShadowTierMarker(line); if (report?.stepped) console.log(report.reason);
 */
export { readShadowTierMarker } from "./render/shadow-filter-budget.js";
export type {
  IShadowFilterBudgetOptions,
  IShadowFilterReport,
  ShadowFilterTier,
} from "./render/shadow-filter-budget.js";
/**
 * Parse a `TN_GI` console line back into its report, or `undefined`.
 * @situation inspect which global illumination method ran and what the frame cost
 * @constraint non-marker lines and malformed markers return `undefined`
 * @example const report = readGIMarker(line); if (report?.verdict === "over") console.log(report.reason);
 */
export { readGIMarker } from "./render/gi-budget.js";
export type { GIMethod, IGIBudgetOptions, IGIBudgetReport } from "./render/gi-budget.js";
/**
 * Read what frame rate a game gets when its config does not say, and why.
 *
 * `display.maxFps` follows the display — capped at 120 on desktop and web, 60 on mobile — rather
 * than the 60 every template used to ship, and an explicit number still wins with `0` still
 * uncapping. The engine calls this itself; a game calls it when it needs the same number for its
 * own frame-rate-dependent work, and `TN_FRAME_BUDGET` reports the resolved target and its source
 * on every window.
 * @situation my game does frame-rate-dependent work and must not hardcode 60
 * @situation cap the frame rate to save battery
 * @situation limit the game to 30 or 60 fps
 * @situation the device overheats, throttles or drains the battery
 * @situation unlock the frame rate above 60 on a high refresh display
 * @constraint pass the measured display rate when you have one; without it the answer is the 60 fallback and says so
 * @example resolveTargetFps(config, getPlatform()).targetFps;
 */
export {
  DEFAULT_TARGET_FPS,
  MAX_TARGET_FPS,
  resolveTargetFps,
  snapRefreshRate,
} from "./target-fps.js";
export type { ITargetFps, TargetFpsSource } from "./target-fps.js";
/**
 * Attribute the render phase to 100% with a nested span tree, off unless `TN_FRAME_SPANS` asks.
 * Every non-leaf reports its own time minus the spans inside it, so an unmeasured part shows up as
 * a residual instead of being filed under "other"; a child that outlives its parent reports a
 * negative residual rather than a clamped zero.
 * @situation find out what inside the render phase is actually costing the frame
 * @situation tell a shadow pass's traversal from the main pass's, with the residual computed
 * @situation price an optimisation against a measured part of the phase rather than the whole of it
 * @constraint off by default and installed by `TN_FRAME_SPANS=1`; unset, every call site is one guarded return
 * @constraint the tree is closed against the frame budget's own render phase, so `TN_FRAME_SPANS` and `TN_FRAME_BUDGET` describe the same frames
 * @constraint measurement only: no span changes what is drawn, in what order, or with which renderer
 * @example if (spansRequested()) setSpanRecorder(new SpanRecorder());
 */
export {
  SPANS,
  SPANS_FLAG,
  SPANS_MARKER,
  SPAN_COUNT,
  SPAN_NAMES,
  SpanRecorder,
  addSpan,
  beginSpan,
  endSpan,
  formatSpansWindow,
  setSpanRecorder,
  spanNow,
  spanRecorder,
  spansRequested,
} from "./profiling/Spans.js";
export type { ISpanSummary, ISpanWindow, SpanId } from "./profiling/Spans.js";
/**
 * Attach the span probes to a renderer: three's `render`, `_projectObject`, the render list's
 * `sort`, the per-draw submission, and the scene-graph walk. Installed for you when
 * `TN_FRAME_SPANS` asks; exported so a harness can wrap a renderer it owns.
 * @situation measure which part of three's render path costs the frame
 * @situation attach the span tree to a renderer a test or a tool constructed itself
 * @constraint returns an uninstall that restores every wrapper, asserted by test
 * @constraint a renderer whose internals have moved loses that span rather than throwing, and it is absent from the report rather than zero
 * @constraint only the outermost `_projectObject` opens a span, because three's recurses per child
 * @example const uninstall = installSpanProbes(renderer.raw, scene);
 */
export { installSpanProbes } from "./profiling/span-probes.js";
export type { ISpanProbeTarget } from "./profiling/span-probes.js";
/**
 * Count the frame's host-boundary crossings and the bytes it writes into GPU buffers, off unless
 * `TN_FRAME_SPANS` asks for them. On the frame budget's own window as `counters`, so a crossing
 * count and a millisecond split describe the same frames.
 * @situation decide whether a CPU-bound frame is paying for the V8-to-host boundary
 * @situation measure how many bytes a frame writes into GPU buffers, and how many commands it issues
 * @constraint counts command-encoder and queue methods only; `mapAsync` and the presentation path are named, not folded in
 * @constraint `gpuBytes` is `queue.writeBuffer` exactly, so it reconciles against a driver; texture uploads are not included
 * @constraint `jsAllocBytes` needs `performance.memory` and stays absent where the platform lacks it
 * @example const counters = FrameCounters.install(counterDeviceOf(renderer.raw));
 */
export { FrameCounters, counterDeviceOf } from "./profiling/FrameCounters.js";
export type { ICounterDevice, IFrameCounters } from "./profiling/FrameCounters.js";
/**
 * Warn the agent that built the scene before a human plays it: a frame whose GPU is idle while its
 * JS render phase is longer than the display's own period is a scene-shape problem, and the engine
 * already has the shape. On by default in a debug launch, printed at most once per reported window
 * as `TN_SCENE_WARNING`, and silent on a scene that is honestly GPU-bound.
 * @situation find out whether a slow frame is the scene's shape or the device
 * @situation tell an authoring agent what to reduce before it promises a merge
 * @constraint the rule is derived from the frame's own numbers; the display period comes from the host's presentation cap or the game's declared target, never a constant
 * @constraint no verdict without a measured GPU reading and a pass census — an absent measurement is not evidence
 * @constraint the record carries objects considered, draws per pass, triangles per draw and shadow-exempt casters, so the reader is not dependent on the ranking
 * @example defineGame({ display: { maxFps: 60 }, scenes: { Play } });
 */
export {
  SCENE_WARNING_MARKER,
  describeSceneShape,
  describeSceneWarning,
  displayPeriodMs,
  formatSceneWarning,
  sceneWarning,
} from "./profiling/scene-warning.js";
export type { ISceneShape, ISceneWarning } from "./profiling/scene-warning.js";
/**
 * Tell the agent that built the scene that its imported foliage is drawing with no image-based light:
 * an alpha-cutout `MeshStandardMaterial` (or its Node twin) with `scene.environment` unset and no
 * `envMap` of its own gets a hemisphere fill and one flat dark value, which is cardboard. Printed
 * once per scene entry as `TN_UNLIT_FOLIAGE`, after `enter()`, with the fix in the same line.
 * @situation catch the "why does my forest look like cardboard" question before a human plays it
 * @situation audit a scene a game built from imported GLB foliage
 * @constraint derived from the scene graph, not from a constant: cutout PBR with no environment in the scene and none on the material
 * @constraint it changes nothing and never throws — the environment is appearance, so setting it stays the game's decision
 * @override `material.userData.tnUnlitOk = true` on a material a game deliberately renders unlit (the same `userData.tn*` naming the alpha and impostor conventions use)
 * @example defineGame({ scenes: { Forest } }); // one TN_UNLIT_FOLIAGE line when the forest has no sky
 */
export {
  UNLIT_FOLIAGE_FIX,
  UNLIT_FOLIAGE_MARKER,
  formatUnlitFoliageWarning,
  unlitFoliageWarning,
} from "./profiling/unlit-foliage-warning.js";
export type { IUnlitFoliageWarning } from "./profiling/unlit-foliage-warning.js";
/**
 * Catch scene state that silently loses environment fill or ignores authored opacity.
 * After `enter()` the game first applies the opacity convention: a drawn material with
 * `opacity < 1` turns transparent and one `TN_OPACITY_TRANSPARENT` console warning names it
 * (override: `alphaHash: true`, or `opacity: 1`). It then prints `TN_ENVIRONMENT_TOO_SMALL`
 * as a console error with the fix, so playtest `noConsoleErrors` rejects it.
 * @situation audit an equirectangular sky too narrow for three's WebGPU PMREM
 * @situation find visible opaque materials whose authored opacity is ignored
 * @constraint structural scene reads only, one visible-tree walk per entry, at most five material examples
 * @constraint the audit itself changes no scene state; the game loop's opacity convention is the only writer
 * @example renderTrapAudit(ctx.scene); // marker lines with the fixes, or an empty array
 */
export {
  ENVIRONMENT_TOO_SMALL_MARKER,
  OPACITY_IGNORED_MARKER,
  renderTrapAudit,
} from "./profiling/render-trap-audit.js";
/**
 * Stop recomposing the transforms of a subtree nobody moves. `markStatic(root)` composes the
 * subtree once and freezes it; the engine re-arms a root whose own transform the game changes, and
 * `invalidateStatic(object)` announces a write deeper inside one.
 * @situation cut the per-frame matrix work of terrain, buildings, props and other scenery that never moves
 * @situation keep a frozen subtree correct when the game does move it after all
 * @constraint staticness is authored, never guessed; no heuristic watches gameplay and decides for you
 * @constraint it deletes the local and world matrix composes, not the walk itself — three 0.185 recurses into every child regardless
 * @constraint a write deeper inside a frozen subtree must call `invalidateStatic`; `TN_RENDERLIST_VALIDATE=1` is what proves it happened
 * @example invalidateStatic(drawbridge);
 */
export {
  STATIC_TRANSFORM_MARKER,
  invalidateStatic,
  isStatic,
  refreshStaticTransforms,
  resetStaticTransforms,
  staticTransformCensus,
  unmarkStatic,
} from "./static-transform.js";
/**
 * Freeze a subtree nobody moves: `markStatic(root)` composes its transforms once and stops the
 * per-frame recompose.
 *
 * It is the call a game makes on scenery, terrain, buildings and props. The engine re-arms a root
 * whose own transform the game changes; a write deeper inside a frozen subtree is announced with
 * `invalidateStatic(object)`.
 *
 * @situation freeze a static mesh or subtree so its matrices are not recomputed every frame
 * @situation stop the engine recomposing the transforms of props, terrain and buildings each frame
 * @constraint staticness is authored, never guessed; no heuristic watches gameplay and decides for you
 * @constraint a write deeper inside a frozen subtree must call `invalidateStatic`; `TN_RENDERLIST_VALIDATE=1` is what proves it happened
 * @example markStatic(island); invalidateStatic(drawbridge);
 */
export { markStatic } from "./static-transform.js";
export type { IStaticTransformCensus } from "./static-transform.js";
/**
 * Prove that nothing a cache skipped changed the picture: `TN_RENDERLIST_VALIDATE=1` recomputes
 * every world matrix the long way, every frame, and throws on the first element that disagrees
 * with what the frame is about to draw.
 * @situation prove a static freeze did not leave a stale transform on screen
 * @situation gate a scene in CI against silent transform divergence
 * @constraint off by default and expensive by construction — it does the work it is checking, twice
 * @constraint it throws on the first divergence rather than logging; a validation mode that continues is one nobody reads
 * @constraint it proves the frames it ran on and nothing else
 * @example if (renderListValidationRequested()) console.log(formatValidationReport(report));
 */
export {
  RENDERLIST_VALIDATE_FLAG,
  RENDERLIST_VALIDATE_MARKER,
  RenderListValidator,
  formatValidationReport,
  renderListValidationRequested,
  validateWorldMatrices,
} from "./profiling/render-list-validate.js";
export type { IValidationReport } from "./profiling/render-list-validate.js";
export {
  GEOMETRY_CAPTURE_DEFAULT_LIMIT,
  GEOMETRY_CAPTURE_MAX_LIMIT,
  GEOMETRY_CAPTURE_SORTS,
  GEOMETRY_CAPTURE_TIMEOUT_MS,
  GEOMETRY_CAPTURE_WALK_CAP,
  GEOMETRY_ASSET_KEY,
} from "./geometry-capture.js";
export type {
  GeometryCaptureSort,
  IGeometryCaptureAsset,
  IGeometryCaptureMesh,
  IGeometryCapturePass,
  IGeometryCaptureReport,
  IGeometryCaptureRequest,
  IGeometryCaptureRow,
} from "./geometry-capture.js";
/**
 * Register work that reads a body or camera after physics has moved it and before this frame draws.
 * The engine owns the phase ordering; a callback cannot be misplaced by plugin-array order.
 * @situation read a body after physics has moved it
 * @situation place a camera or aim from the solved character transform
 * @constraint register from a scene context; callbacks are cleared when that scene exits
 * @example afterPhysics(ctx, (dt) => camera.position.copy(player.mesh.position));
 */
export { afterPhysics } from "./loop.js";
export type { AfterPhysicsCallback } from "./loop.js";
/**
 * Compose game-provided render nodes in a measured, fail-closed chain. Authored stages use an
 * opaque id and anchor before or after a built-in or another supplied stage; the engine does not
 * need to know the effect's visual vocabulary.
 * @situation compose screen-space effects in a canonical order
 * @situation insert a game-authored post stage into the measured render chain
 * @situation report which render tier and velocity route actually ran
 * @constraint stage factories own colour, strength, and all other appearance choices
 * @constraint authored stages declare exactly one before or after anchor
 * @example const chain = new RenderChain(renderer, { input: colour, stages, request: { stages: ["bloom"], tier: "auto" } });
 */
export {
  RENDER_CHAIN_MARKER,
  RENDER_CHAIN_STAGE_ORDER,
  RENDER_CHAIN_TIERS,
  RenderChain,
  readRenderChainObservation,
  readRenderChainReport,
} from "./render/chain.js";
export type {
  IRenderChainApplied,
  IRenderChainBudgetWindow,
  IRenderChainDroppedStage,
  IRenderChainOptions,
  IRenderChainRenderer,
  IRenderChainRequest,
  IRenderChainStage,
  IRenderChainStageContext,
  IRenderChainVelocityMeasurement,
  IRenderChainVelocityResult,
  IRenderChainVelocityReport,
  IRenderChainVelocityRequest,
  RenderChainSource,
  RenderChainStageId,
  RenderChainStageName,
  RenderChainTier,
  RenderChainTierRequest,
  RenderChainVelocitySource,
} from "./render/chain.js";
/**
 * Bake static diffuse irradiance that reaches surfaces from outside the camera view.
 * @situation light bouncing from a room I cannot see
 * @situation light a wall with an off-screen emitter
 * @situation glass or fog inside a room takes the room's bounce light
 * @alias readable world lighting
 * @alias lumen translucency volume
 * @alias translucency gi
 * @constraint request a bake after static geometry and lights are authored; this is static-lighting-first, not fully dynamic relighting
 * @constraint add the volume with ctx.add() so its incremental work is measured in the render phase
 * @constraint call sample() or sampleNode() from a game-owned material before screen-space GI; the volume owns no light, material, or colour
 * @constraint a translucent material or a fog sample has no side that faces the light: it reads sampleNonDirectional(position), one atlas fetch, the same in every direction (divide by pi for a radiance)
 * @override density, bounds, bakeBudgetMs, and bounces are game-owned choices
 * @example const probes = new ProbeVolume({ bounds, density: 0.5 }); ctx.add(probes); void probes.requestBake(scene);
 */
export {
  ATLAS_PADDING,
  PROBE_VOLUME_MARKER,
  ProbeVolume,
} from "./render/probe-volume.js";
/**
 * A probe field of diffuse irradiance that refreshes by tracing the packed scene, with no scene draw: the
 * radiance cache of a dynamic global-illumination pass. Probes in view refresh first, oldest first, within
 * `numProbesToTraceBudget` a frame; a lamp toggled in game code or a sun that steps more than one degree
 * re-traces them while the old values keep lighting the frame.
 * @situation light follows a lamp that switches on and off in a room
 * @situation bounce light that updates when the sun moves, with no baked lightmap
 * @situation global illumination that refreshes fast enough to read as dynamic
 * @alias lumen radiance cache
 * @alias radiance cache
 * @alias irradiance field
 * @alias dynamic probe gi
 * @constraint build a GPUSceneBVH of the static meshes first and pass it as trace.bvh; the cache reads colour and emissive from each material, a texture or a node is counted as ignored
 * @constraint add the cache with ctx.add() so its refresh is measured in the render phase, and read it with sampleNode(position, normal) from a game-owned material
 * @constraint a one-sided material is not seen from behind, as a cube capture would not draw it
 * @override numProbesToTraceBudget (100), probeResolution (8, so 64 rays a probe; 32 for a small emitter), bounds, density, bounces and the sun and sky values are game-owned
 * @example const bvh = new GPUSceneBVH(ctx.scene); ctx.add(bvh); const cache = new RadianceCache({ bounds, density: 0.5, trace: { bvh, sun, sky, camera: ctx.camera } }); ctx.add(cache);
 */
export { RadianceCache } from "./render/radiance-cache.js";
export type { IRadianceCacheOptions } from "./render/radiance-cache.js";
/**
 * The Surface Cache: what a traced global-illumination ray reads where it hits a surface. A material atlas
 * (base colour and emissive maps reduced to small tiles) answers the albedo and the glow at the hit UV; a flat
 * material keeps its colour. `SurfaceLights` adds the scene's point and spot lamps at the hit, the brightest eight.
 * @situation give a traced bounce ray the texture colour and glow of the surface it hits
 * @alias lumen surface cache
 * @alias lumen scene
 * @alias mesh cards
 * @constraint the materials are fixed when the cache is built; build a new one when a material or a map changes
 * @constraint a map whose image the runtime does not show to JavaScript (the owned engine's glTF maps) returns the flat colour and is listed in `report.fallbacks`; the `images` option hands over its pixels
 * @constraint the cache owns no colour, texture or light; the game's materials and lamps are the only source
 * @override atlasSize and cardTexelDensityScale size the atlas; images supplies the pixels of a map the runtime hides
 * @example const cache = SurfaceCache.from(materials); cache.albedo(slot, hit.uv.x, hit.uv.y, out);
 */
export { SurfaceCache } from "./render/surface-cache.js";
/**
 * The local lamps at the hit of a traced ray: the point and spot lights whose range reaches it, the brightest eight,
 * one shadow ray each. The Surface Cache gives the hit its colour; this gives it the lamps.
 * @situation light the hit of a traced ray with the scene's point and spot lamps
 * @constraint the cap skips the ninth-brightest lamp and every one after it, and counts them in `skipped`
 * @constraint the caller answers each shadow ray; the class owns no scene
 * @override maxLights caps the lamps evaluated at one hit
 * @example const lamps = new SurfaceLights(lights); lamps.shade(point, normal, albedo, out, (i) => !occluded(i));
 */
export { SurfaceLights } from "./render/surface-cache.js";
export type {
  ISurfaceCacheMaterial,
  ISurfaceCacheOptions,
  ISurfaceCacheReport,
  ISurfaceCacheTexture,
  ISurfaceLight,
  ISurfaceLightsOptions,
} from "./render/surface-cache.js";
/**
 * Read the most recent observation from a probe volume.
 * @situation inspect the latest probe bake observation
 * @constraint the returned observation is a measurement; it does not own lighting or materials
 * @example const observation = readProbeVolumeObservation(probes);
 */
export { readProbeVolumeObservation } from "./render/probe-volume.js";
export type {
  IProbeVolumeBakeProgress,
  IProbeVolumeCoefficient,
  IProbeVolumeObservation,
  IProbeVolumeOptions,
  ProbeVolumeDensity,
} from "./render/probe-volume.js";
/**
 * Provision screen-space motion data for temporal nodes and keep per-instance history at the
 * frame boundary.
 * @situation keep a skinned character or instanced crowd stable in a temporal stage
 * @situation add the velocity output to a Three.js scene pass
 * @constraint call `VelocityTracker.update()` before the render and `commit()` after it
 * @constraint a pass is only given a velocity target when a temporal stage consumes it
 * @example
 * const scenePass = pass(scene, camera);
 * ensureVelocityOutput(scenePass);
 * renderer.setOutputNode(scenePass);
 * const tracker = new VelocityTracker();
 * tracker.update(scene);
 * renderer.render(scene, camera);
 * tracker.commit(scene);
 */
export {
  VELOCITY_OUTPUT_NAME,
  VELOCITY_PREVIOUS_BONE_MATRICES,
  VELOCITY_PREVIOUS_INSTANCE_MATRICES,
  VELOCITY_PREVIOUS_WORLD_MATRIX,
  VelocityTracker,
  ensureVelocityOutput,
  readVelocityPreviousBoneMatrices,
  readVelocityPreviousMatrices,
  readVelocityPreviousWorldMatrix,
  velocityTexture,
  withVelocityContext,
} from "./render/velocity.js";
export type { IVelocityRenderPass } from "./render/velocity.js";
/**
 * One directional shadow for a whole open world: camera-centred clip levels, each snapped to its
 * own texel grid and re-rendered only when its window moves. Tracked casters draw into a
 * per-level mover map every frame, so animated casters do not invalidate the cached levels after
 * the one refresh caused by tracking or untracking them.
 * Plugs into three's own `light.shadow.shadowNode` slot, so every material receives it.
 * @situation crisp shadows close to the player across a large outdoor level
 * @situation shadow map too coarse over a big terrain
 * @situation one directional light shadow for a whole open world
 * @situation shadows shimmer when the camera moves
 * @constraint the light must be a DirectionalLight with `castShadow` and a target in the scene
 * @constraint clipExtents are half-widths in world units, finest first, strictly increasing
 * @constraint movers sort themselves: a layer-0 caster whose world matrix, instance matrix or deformation changed draws through the mover maps and leaves the cached levels, and returns to them after `staticAfterFrames` quiet frames; the cache redraws only the region it left
 * @constraint `trackCaster(object)` is the override that pins an object as a mover for good (it enables layer `VIRTUAL_SHADOW_MOVER_LAYER` on the object and its descendants), and `pinStatic(object)` opts an object out of detection; tracking or untracking refreshes only that object's region
 * @constraint call `object.layers.set(VIRTUAL_SHADOW_CASTER_LAYER)` for a mesh that exists only to cast; the level cameras already render that layer and the main camera never does
 * @override bias, biasNode, normalBias, intensity, radius, blurSamples, mapType and filterNode stay on `light.shadow`; mapSize and the other options here have defaults, and `marker: false` silences the TN_VIRTUAL_SHADOW line, not the measurement
 * @example
 * const sun = new DirectionalLight(0xffffff, 3);
 * sun.castShadow = true;
 * sun.shadow.shadowNode = new VirtualShadowNode(sun, { clipExtents: [12, 40, 120] });
 */
export {
  VIRTUAL_SHADOW_CASTER_LAYER,
  VIRTUAL_SHADOW_MARKER,
  VIRTUAL_SHADOW_MOVER_LAYER,
  VIRTUAL_SHADOW_WIDE_CASTER_LAYER,
  VirtualShadowNode,
} from "./render/virtual-shadow.js";
export { readVirtualShadowMarker } from "./render/virtual-shadow.js";
export {
  LAMP_SHADOW_MARKER,
  lampShadowMarker,
  readLampShadowMarker,
} from "./render/virtual-shadow.js";
export type { ILampShadowStats } from "./render/virtual-shadow.js";
/**
 * Source-angle blocker search and variable-radius PCF on three's shadow map.
 * @situation soften a directional shadow as the caster-receiver gap grows
 * @constraint sourceAngleRad is required, in radians in [0, PI/2); orthographic depth shadows only, not VSM
 * @example sun.shadow.filterNode = sourceAngleShadowFilter({ sourceAngleRad: angle });
 */
export { sourceAngleShadowFilter } from "./render/soft-shadow.js";
/**
 * Source-radius blocker search and variable-radius PCF on a spot or point light's shadow map.
 * @situation soften a lamp's shadow by the lamp's size, as Unreal's SourceRadius does
 * @constraint sourceRadius is required, in metres, 0 or more (0 is one hard tap); penumbraScale, the share of the geometric penumbra kept, is in (0, 4] and defaults to 0.6, the width Unreal's lamp ray test resolves; forward-depth maps only
 * @alias PCSS soft shadows
 * @override penumbraScale: 1 gives the geometric penumbra of a disk lamp
 * @example lamp.shadow.filterNode = sourceRadiusShadowFilter({ sourceRadius: 0.05 });
 */
export { sourceRadiusShadowFilter } from "./render/soft-shadow.js";
/**
 * A lamp's penumbra radius in tangent units at a receiver, from the lamp's source radius and the blocker and receiver distances.
 * @situation measure a lamp shadow's penumbra width without a GPU
 * @constraint sourceRadius is 0 or more; both distances are positive metres; the result is the geometric tangent, before penumbraScale
 * @example const tangent = lampPenumbraTangent(0.05, 2, 3);
 */
export { lampPenumbraTangent } from "./render/soft-shadow.js";
/**
 * Convert world-space caster gap to a shadow UV radius, floored at one texel.
 * @situation measure a source-angle shadow's filter radius without a GPU
 * @constraint inputs must be finite and non-negative; sizes must be positive and angle < PI/2 radians
 * @example const radius = penumbraUv(10, angle, 40, 2048);
 */
export { penumbraUv } from "./render/soft-shadow.js";
/**
 * Adds subsurfaceColor times the far-face irradiance to a Two Sided Foliage leaf's emissive node.
 * @situation add bounce light to the far face of a two sided foliage leaf
 * @constraint the material needs the foliage marker and subsurfaceColor, else nothing is added and false is returned; call once per material
 * @example addFoliageBackLight(leaf, backIrradiance);
 */
export { addFoliageBackLight } from "./render/two-sided-foliage.js";
export type { ISourceAngleShadowInputs, ISourceAngleShadowOptions } from "./render/soft-shadow.js";
/**
 * Unreal's Substrate rough diffuse (EON) on standard and physical materials, so direct sun and lamp light meets a rough surface
 * the way Unreal shades it. The same `roughDiffuse` flag works on three's WebGPU renderer and on the owned engine.
 * @situation shade rough surfaces under a sun or a lamp the way Unreal's Substrate does, not as flat Lambert
 * @constraint direct light only, indirect light stays Lambert; standard and physical materials; a lamp's `sourceRadius` in metres fades the effect to Lambert at 20 cm; a material changed after its first draw needs `needsUpdate`
 * @alias Substrate EON, Diffuse_EON, Diffuse_GGX_Rough, rough diffuse, Oren-Nayar
 * @override material.roughDiffuse = false, or useRoughDiffuse(root, false), puts Lambert back
 * @example useRoughDiffuse(scene);
 */
export { useRoughDiffuse } from "./render/rough-diffuse.js";
/**
 * An outdoor daylight rig: physical sky, one sun with open-world shadows that follow the eye,
 * hemisphere fill, sky-coloured haze and the AgX tone curve. Every value is the game's.
 *
 * @situation daytime sky, sun and shadows for a large outdoor map
 * @situation distant terrain should fade into the sky instead of a coloured wall
 * @situation match a Blender look-dev scene's sun, sky and exposure in the game
 * @constraint every value is required; there is no default sun, sky, haze or exposure
 * @constraint `skySize` must keep the sky box's corners inside the camera's far plane
 * @constraint shadowExtents follow `VirtualShadowNode`: half-widths, finest first, strictly increasing
 * @override sky uniforms stay live on `daylight.sky`; the light and fill are `daylight.sun` and `daylight.fill`
 * @example
 * const daylight = new Daylight({ follow: ctx.camera, sunDirection, sunColor, sunIntensity: 4, shadowExtents: [24, 96, 320], sky: { turbidity: 3, rayleigh: 1.4, mieCoefficient: 0.004, mieDirectionalG: 0.8 }, fill: { sky, ground, intensity: 1.1 }, haze: { color: horizon, density: 0.0011 }, exposure: 2 ** -0.6, skySize: 1600 });
 * ctx.add(daylight);
 */
export { Daylight } from "./render/daylight.js";
/**
 * Unreal 5.8.3's tone curve, the default tone mapping of `createRenderer` and `Game`: a filmic curve in ACEScg
 * (slope 0.88, toe 0.55, shoulder 0.26) after the gamut expansion and blue correction of Unreal's colour LUT.
 * `installFilmicToneMapping` registers it as three's custom tone mapping.
 *
 * @situation the frame should tone map the way a fresh Unreal project does
 * @constraint WebGPU renderers only: a renderer without a node library keeps ACES and reports `TN_TONEMAP`
 * @override `createRenderer({ toneMapping: "aces" | "agx" | "neutral" | "none" })` or `game.renderer.toneMapping` in the game config; setting `renderer.raw.toneMapping` later wins
 * @example const renderer = await createRenderer({ toneMapping: "aces" }); // the named override
 */
export { installFilmicToneMapping } from "./look/filmic-tone-mapping.js";
export type { RendererToneMapping } from "./look/default-tone-mapping.js";
/**
 * Auto exposure with Unreal 5.8.3's metering: a 64-bin histogram of log2 luminance (the darkest and brightest 10%
 * ignored), key 0.18 x 2, -10 to +20 EV100, 3 stops/s brighter and 1 stop/s darker. `AutoExposureNode` meters a colour
 * texture and outputs the adapted exposure; `exposureSettings` holds the defaults.
 *
 * @situation the frame should expose itself the way a fresh Unreal project does as the sun and the view change
 * @constraint WebGPU renderers only: a renderer without WebGPU keeps the fixed exposure and says so
 * @override every `IExposureSettings` field, spread over `exposureSettings` and passed to `AutoExposureNode`, replaces the Unreal default
 * @override `setExposureBias(stops)` is Unreal's Exposure Compensation, live: the game changes it per place or weather (`WorldEnvironment.apply` returns the node as `exposure`)
 * @situation a white snowfield or a bright storm should not meter to middle grey, and the compensation changes with the weather
 * @example const slow = { ...exposureSettings, rateDown: 0.5 }; const node = new AutoExposureNode(input, slow, 1);
 */
export { AutoExposureNode } from "./look/auto-exposure.js";
export { exposureSettings } from "./look/exposure-settings.js";
export type { IExposureSettings } from "./look/exposure-settings.js";
/**
 * The node that says which lighting effects a scene runs and how strong they are, with a fresh Unreal 5.8.3 project's
 * defaults: the filmic tone curve, Unreal-metered auto exposure, screen-space GI and ambient occlusion, SMAA, Unreal's
 * bloom and local exposure. It builds the post chain through `renderer.createRenderChain()` and prints `TN_RENDER_CHAIN`
 * naming every stage as applied or refused with a reason. Property names are Godot's `Environment` where it has one.
 *
 * @situation a scene should light and tone map like a fresh Unreal level without wiring each post stage by hand
 * @situation turn one lighting effect off, or pick a cheaper tier, for a weak GPU or a stylised look
 * @situation set night scene lighting and exposure for a foggy city with emissive signs
 * @situation lens flare from the sun: glow, anamorphic streak and ghosts that hide behind things in front of the light
 * @constraint post stages run on WebGPU only: a renderer without it keeps the fixed exposure and reports `TN_AUTO_EXPOSURE_REFUSED`, and a missing node library keeps ACES and reports `TN_TONEMAP`
 * @constraint an unknown option value throws instead of becoming the default
 * @override every option on `IWorldEnvironmentOptions`: `tonemapMode: "aces" | "agx" | "neutral"`, `autoExposureEnabled: false` with a fixed `exposure`, `bloomEnabled`, `gtaoEnabled`, `ssgiEnabled`, `screenSpaceAA`, `lensFlare: { direction, color, sourceSize, glow, streak, ghosts }` (off when left out; the sky must not write depth)
 * @example const world = new WorldEnvironment({ tonemapMode: "aces", autoExposureEnabled: false, exposure: 0.8 }); world.apply(renderer, scene, view);
 */
export { WorldEnvironment } from "./look/world-environment.js";
export type { ILensFlare, ILensFlareGhost } from "./look/lens-flare.js";
export type {
  ChainStage,
  IWorldEnvironmentOptions,
  IWorldEnvironmentStageContext,
  IWorldEnvironmentTarget,
  OutputRenderer,
  ScreenSpaceAA,
  SsgiQuality,
  TonemapMode,
} from "./look/world-environment.js";
/**
 * The diagnosis switches of the calibration harness for the look (ladder layer, the alpha-squeeze BEFORE arm, a denoise
 * pass count, the film curve's channel clip, a GI visualisation). A game never sets them; the defaults are the shipped look.
 *
 * @situation a calibration capture needs one look effect off or one GI term alone
 * @constraint set them before the `WorldEnvironment` is built; the layer is 0 to 9 and 9 is everything on
 * @override each field of `lookDiagnostics`
 * @example lookDiagnostics.layer = 6; // no gather, no reflections
 */
export { lookDiagnostics } from "./look/look-diagnostics.js";
/**
 * The quality tiers of the Unreal 5.8.3 look: what `high` (a desktop, Unreal's Epic), `medium` and `low` (a phone) turn
 * on, how a GPU family picks its start tier, and the global illumination and shadow filter settings per tier named
 * after Unreal's scalability levels. A `WorldEnvironment` with no options starts from `high`.
 *
 * `qualityTiers` holds the tier tables: `resolve` picks a start tier from a GPU class, `gi` and `shadow` read a tier's settings.
 *
 * @situation pick a start tier for the GPU class and read what that tier costs the look
 * @situation build a `WorldEnvironment` for a weaker device from a named tier
 * @constraint an unknown tier name throws with the names it expected
 * @override pass any `IWorldEnvironmentOptions` field after `qualityPreset(tier)`, or an explicit `tier` to `qualityTiers.resolve`
 * @example const world = new WorldEnvironment({ ...qualityPreset(qualityTiers.resolve({ gpuClass: renderer.gpuClass })), bloomEnabled: false });
 */
export { EPIC_SSGI, qualityPreset, qualityTiers } from "./look/quality.js";
export type {
  FinalGatherMethod,
  IGiTier,
  IShadowFilter,
  IShadowTier,
  QualityTier,
} from "./look/quality.js";
export type { IDaylightOptions } from "./render/daylight.js";
/**
 * Photometric exposure units: EV100 to the renderer multiplier and back, a physical camera's
 * EV100, and a meter reading. Conversion only; the exposure and the light values are the game's.
 *
 * @situation expose a frame lit in lux and nits with a physical camera exposure value
 * @constraint arguments must be finite; multipliers, apertures, shutter times, ISO and luminance must be > 0
 * @example renderer.toneMappingExposure = exposureFromEv100(ev100FromCamera(4, 1 / 60, 100));
 */
export {
  ev100FromCamera,
  ev100FromExposure,
  ev100FromLuminance,
  exposureFromEv100,
} from "./render/exposure-units.js";
export type { IVirtualShadowOptions, IVirtualShadowStats } from "./render/virtual-shadow.js";
/**
 * Attach built objects in slices with an 8 ms default budget, which they share with other loading work.
 * @situation add hundreds of built objects to the scene without one multi-second frame
 * @situation keep the page responsive when loading a large level whose objects would freeze the scene if added at once
 * @situation split work over several frames while adding objects
 * @situation stream a detail tier in behind a loading curtain without the page looking hung
 * @constraint the objects, and where each one goes, stay the game's; this decides only when each joins the graph
 * @constraint input order is the attach order and cannot be changed
 * @constraint a false `while` stops the run and is reported as `stopped`, never thrown
 * @override a slice ends on an 8 ms budget unless the game gives `sliceSize`, a fixed item count. On a visible page that budget gets smaller where the frame time asks for it. `yieldFrame` gives the yields to the caller; `marker: false` silences the TN_ADD_SLICES line, not the report
 * @example const report = await addInSlices(objects, (object) => ctx.add(object), {
 *   onProgress: ({ added, total }) => setProgress(added / total),
 *   while: () => generation.live,
 * });
 */
export { addInSlices } from "./streaming.js";
/**
 * Share the streaming frame budget between custom asset builders, yielding only when spent.
 * @situation yield between pieces of loading work while building a scene
 * @situation keep input responsive during procedural asset preparation
 * @constraint await between bounded pieces of work, since one synchronous piece cannot be interrupted
 * @constraint before reveal the host can advance without a rendered frame
 * @example for (const tile of tiles) { buildTile(tile); await yieldForLoading(); }
 */
export { yieldForLoading } from "./streaming.js";
export type {
  IAddInSlicesOptions,
  IAddInSlicesProgress,
  IAddInSlicesReport,
} from "./streaming.js";
/**
 * Load a list with bounded concurrency, returning results in the input's order.
 * @situation load many models or textures in parallel instead of one at a time
 * @situation keep a loading screen moving while a list of assets downloads
 * @constraint results are written to each item's own index and never appended, so a positional lookup finds the same asset on every load
 * @constraint the first rejection rejects the call and no lane starts a load it had not begun
 * @override concurrency defaults to 6; `marker: false` silences the TN_LOAD_ALL line, not onProgress
 * @example const species = await loadAll(names, (name) => ctx.assets.model(`flora/${name}.glb`));
 */
export { loadAll } from "./streaming.js";
/**
 * Send a loaded model's pictures to the graphics card now, not in the first frame that draws them.
 * @situation the first frame after a loading screen freezes while hundreds of textures upload
 * @situation a model loaded with three's own GLTFLoader behind a loading screen
 * @constraint `ctx.assets.model` does this by itself while the game starts; call it for a model that came another way
 * @constraint set `colorSpace`, `flipY` and the filters first: a later change of these sends the picture again
 * @override leave the call out, and a picture is sent by the first draw that shows it
 * @example const gun = await new GLTFLoader().loadAsync("/gun.glb"); void uploadTextures(ctx.renderer.raw, gun.scene);
 */
export { uploadTextures } from "./streamed-textures.js";
/**
 * Start external model loads early and hand each decoded scene to one owner. Textures warm
 * through the renderer's existing upload queue. Scope the queue to one scene.
 * @situation preload GLTFLoader models before assigning each scene to one mutable owner
 * @situation overlap model decoding and texture uploads with independent loading work
 * @constraint the first loadAsync takes a staged result or its error. Subsequent calls load fresh models
 * @constraint pass ctx.sceneResources or call dispose() to cancel pending handoffs and uploads. The external loader owns transport and resources
 * @override use ctx.assets.model for shared cached assets or share one returned promise for read-only consumers
 * @example const models = createModelQueue(new GLTFLoader(), ctx.renderer.raw, ctx.sceneResources);
 * models.preload(["/tree.glb"]); const tree = await models.loadAsync("/tree.glb");
 */
export { createModelQueue } from "./streamed-textures.js";
export type { ILoadAllOptions, ILoadAllProgress } from "./streaming.js";
export { warmUpScene } from "./warmup.js";
export type {
  IWarmUpCacheOptions,
  IWarmUpOptions,
  IWarmUpProgress,
  IWarmUpRenderer,
  IWarmUpReport,
  IWarmUpObservation,
  WarmUpCacheStatus,
  WarmUpObservationStatus,
} from "./warmup.js";
export type {
  IGame,
  IGameObservationContribution,
  IGameObservationSampleRequest,
  IGamePluginHooks,
  IGamePluginRuntime,
  IGamePlatformSource,
} from "./game.js";
/**
 * Upload local ripple height, slope and foam to a filtered GPU texture when the field changes.
 * @situation render a RippleField in a WebGPU water material
 * @constraint call upload after advancing the field and dispose when the material is removed
 * @example const map = createRippleMap(ripples);
 */
export { createRippleMap } from "./ocean/interaction.js";
export type { IOceanPhysicsOptions } from "./ocean/interaction.js";
/**
 * Simulate a spectral ocean — cascaded wave spectra inverse-transformed on the GPU each frame.
 * @situation make an ocean whose surface is the view rather than a background
 * @situation float a boat on waves the GPU is drawing
 * @situation opt into local wakes and impact splashes with FluidForce3D
 * @constraint physics.enabled is off by default and requires height readback and explicit hull registration
 * @situation drive a water material from a wave simulation without writing an FFT
 * @situation sail a ship on simulated ocean waves with buoyancy
 * @constraint it draws nothing; the game supplies the mesh, the material and every colour
 * @constraint CPU height is a throttled copy carrying staleFrames, never this frame and never exact
 * @constraint an exact free CPU height needs an analytic wave field instead; that is a different contract
 * @constraint cascades are ordered largest patchSize first and every tuning number is required
 * @example const sea = ctx.add(new SpectralOcean(oceanOptions));
 */
export { SpectralOcean } from "./ocean/spectral.js";
export type {
  ISpectralOceanCascade,
  ISpectralOceanHeight,
  ISpectralOceanOptions,
} from "./ocean/spectral.js";
/**
 * Copy a GPU buffer back to the CPU on a throttle, and report how old each sample is.
 * @situation read a GPU simulation on the CPU without stalling the frame
 * @situation float a body on a wave field whose height only exists on the GPU
 * @situation count GPU-side survivors for a diagnostic without blocking drawing
 * @situation keep a ship floating on simulated ocean waves
 * @constraint the copy is asynchronous, so every sample carries staleFrames and is never this frame
 * @constraint WebGPU only; the seam throws on a WebGL2 renderer rather than returning nothing
 * @constraint one copy is in flight at a time and requests made during one are dropped, not queued
 * @example const heights = new GPUReadback({ attribute: field.value, everyFrames: 4 });
 */
export { GPUReadback } from "./gpu-readback.js";
export type { IGPUReadbackOptions, IGPUReadbackSample } from "./gpu-readback.js";
/**
 * Stream instanced grass in chunks around the camera; the game owns the blade and its TSL material.
 * @situation grass that sways and parts around the player
 * @situation a meadow, lawn or grassy field over terrain that streams around the camera
 * @situation ground cover grass blades with distance thinning and LOD that does not pop
 * @situation grass flattened or pushed aside where the player, a creature or a vehicle walks
 * @situation grow grass on a terrain biome's grass rows with grassFieldFromBiome
 * @constraint call `update(camera)` once per rendered frame from `ctx.beforeRender`; chunks build nearest first inside `buildBudgetMs`
 * @constraint the material reads `GRASS_FIELD_ATTRIBUTES` and the field's `nodes` uniforms, so its thinning matches the CPU trim
 * @constraint a chunk is built inside 1.3 × the draw distance and discarded past 1.4 ×, so a camera on the edge rebuilds nothing
 * @override densityScale and cullDistanceScale scale every density and distance at once; prewarm() builds all in range on the next update
 * @example // the look lives in the kit's src/render/grass.ts
 * const grass = new GrassField3D({ blade: grassBlade(), material: grassMaterial, getHeight: height });
 * ctx.add(grass);
 * ctx.beforeRender(() => { grass.pushers[0]?.set(hero.x, hero.y, hero.z, 1.2); grass.update(ctx.camera); });
 */
export { GRASS_FIELD_ATTRIBUTES, GrassField3D } from "./grass-field.js";
export type {
  IGrassField3DOptions,
  IGrassFieldBlade,
  IGrassFieldBounds,
  IGrassFieldNodes,
  IGrassFieldStats,
} from "./grass-field.js";

/**
 * Draw a dense, realistic meadow on the GPU: hundreds of thousands of blades in four draw calls
 * @situation realistic dense grass across a whole field or landscape
 * @situation a realistic grass field with flowers and wind
 * @situation a first-person walk through tall wild grass, wildflowers and seed heads
 * @situation grass costs too many draw calls or too much CPU time
 * @situation GPU-driven grass with compute culling and indirect draws
 * @situation a wheat field, a lawn over the hills or an open grassy field
 * @constraint add it with `ctx.add`: it dispatches and culls itself every rendered frame, with no `update` call
 * @constraint WebGPU only, on the browser and the native host; `GrassField3D` is the choice for a WebGL2 fallback
 * @constraint `getHeight` is sampled once over `bounds`; call `resample()` after the ground moves
 * @constraint the look comes from the game or from `meadowGrass()` in `@threenative/procedural-environment/meadow`
 * @override density, fullDensityRadius, drawDistance, heightSampleSpacing; `clock` pins the wind; the look's own options change every plant
 * @example
 * // meadowGrass: @threenative/procedural-environment/meadow
 * const bounds = { minX: -200, minZ: -200, maxX: 200, maxZ: 200 };
 * ctx.add(new MeadowGrass3D({ look: meadowGrass({ sun }), getHeight: height, bounds }));
 */
export { MeadowGrass3D } from "./meadow-grass.js";
export type {
  IGrassAdmitted,
  IGrassCandidate,
  IGrassLook,
  IMeadowGrass3DOptions,
} from "./meadow-grass.js";
/**
 * Draw bushes and trees leaf by leaf on the GPU: thousands of plants in four draw calls
 * @situation many bushes, shrubs or trees with real leaves, close up and out to the horizon
 * @situation a treeline, hedge or undergrowth that costs too many draw calls or triangles
 * @situation tree and bush shade on grass and ground without a shadow map
 * @constraint add it with `ctx.add`: it dispatches and culls itself every rendered frame, with no `update` call
 * @constraint WebGPU only, on the browser and the native host
 * @constraint the plants are fixed once built; a plant that moves or falls is its own mesh
 * @constraint the ground shade reaches what samples `groundShade(xz)`; the leaves cast into no engine shadow map
 * @override leafPixels, shade; `clock` pins the sway; the look's own options change every plant
 * @example
 * // meadowFoliage, meadowGrass: @threenative/procedural-environment/meadow
 * const look = meadowFoliage({ plants: [shrub.scene], sun });
 * const bushes = ctx.add(new LeafFoliage3D({ look, placements: [{ plant: 0, x: 3, y: 0, z: -4 }] }));
 * ctx.add(new MeadowGrass3D({ look: meadowGrass({ sun, shade: (xz) => bushes.groundShade(xz, 1) }), getHeight, bounds }));
 */
export { LeafFoliage3D } from "./leaf-foliage.js";
export type {
  IFoliageLook,
  IFoliagePlacement,
  IFoliagePrototype,
  ILeafFoliage3DOptions,
  ILeafNodes,
  IStemNodes,
} from "./leaf-foliage.js";
export type { IScatterGroup, IScatterView, ScatterEmit } from "./gpu-scatter.js";

/**
 * Stream instanced copies of any baked mesh around a follow point, with distance thinning and levels
 * of detail, from the game's own placement rule. `ScatterField3D.inTurns(groups)` updates one field
 * of each group per frame, since each field builds at least one tile per update whatever its budget.
 * @situation scatter fallen logs, twigs, leaf litter, stones and ferns over a forest floor
 * @situation scatter fallen logs, twigs and leaf litter on the forest floor
 * @situation stream instanced props around the player without one draw per prop
 * @situation place rocks, debris or plants on a heightfield with distance thinning and level of detail
 * @situation small scattered objects or props cost too many draw calls
 * @constraint call `update(follow)` once per rendered frame
 * @constraint `place` runs once per candidate per tile build: return false for paths and clearings
 * @constraint rotating or scaling the field is not supported; translating it is
 * @override mergeBelow: opaque tiles with fewer instances share one draw per part and level (default 128, 0 turns it off)
 * @requires npm i -D @threenative/procedural-environment for the bake these instances come from
 * @example
 * const floor = new ScatterField3D({ parts: [{ lods, material }], getHeight, density: 0.05, place });
 * ctx.add(floor);
 * ctx.beforeRender(() => floor.update(hero.position));
 */
export { ScatterField3D } from "./scatter-field.js";
export type {
  IScatterField3DOptions,
  IScatterFieldBounds,
  IScatterFieldStats,
  IScatterPart,
  IScatterPlacement,
  IScatterPoint,
} from "./scatter-field.js";
/**
 * Dispatch a game-owned particle surface and process function through a pooled system.
 * @situation emit sparks, smoke, or other transient effects
 * @situation update many small visual particles
 * @situation too many particles drop the frame rate
 * @situation emit floating fireflies or drifting dust motes
 * @situation trail dust, exhaust, or spray behind a moving object
 * @situation emit cannon smoke and muzzle flash particles
 * @situation fire a cannonball projectile with cannon smoke particles
 * @situation splash spray droplets with lifetime and gravity
 * @situation spawn water droplets, mist, or foam bubbles above a fluid surface
 * @situation falling snowflakes, rain or ash around the player that thicken into a windy storm or blizzard
 * @situation kick up a spray of powder snow or dust where a foot or a ball lands
 * @situation a hit, impact or explosion burst that starts at the point and moment it is asked for, and a second hit that must not move the first hit's live particles
 * @situation emitParticle a burst of GPU particles at a world position with its own free slots
 * @constraint geometry, color, and timing remain supplied by the game
 * @constraint a `spawn` kernel makes bursts requests: `emitParticle({ count, origin })` reserves ring slots, the engine stamps `buffers.births` and `process` reads age as `runtime.time - births[i]`; there is no readback
 * @constraint a spawn emitter is world space (identity world matrix); `localCoords: true` follows the parent
 * @constraint requests over `amount` or `maxSpawnPerFrame` clamp, add to `stats.clamped` and warn once; `stats.recycledLive` is `undefined` without the `lifetime` option
 * @constraint the emitter measures its own bounds and stops computing and drawing after graceSeconds outside the camera view
 * @constraint a game needs no emitting = visible gate, and an emitter with no measured bounds is never culled for leaving the view
 * @constraint when measured GPU cost passes the frame budget, the smallest projected emitters pause first, and cull.reason reads outside-view or over-budget
 * @override localCoords, maxSpawnPerFrame and lifetime tune a spawn emitter; `restart()` kills every particle and rewinds the ring
 * @override onCull: "clear" restarts a returning effect, the default "pause" resumes it with buffers intact
 * @override bounds supplies a fixed local Box3 and skips GPU measurement, padding enlarges the world box, boundsEveryFrames sets the measurement cadence
 * @override graceSeconds sets the seconds outside the view before culling, and Infinity disables view culling
 * @example const particles = new GPUParticles3D(particleOptions);
 * particles.emitParticle({ count: 220, origin: hit.position });
 */
export { GPUParticles3D } from "./particles.js";
export type {
  IEmitParticleRequest,
  IGPUParticles3DOptions,
  IGPUParticles3DRuntime,
  IGPUParticles3DSpawnBuffers,
  IGPUParticles3DSpawnRequest,
  IGPUParticles3DStats,
} from "./particles.js";
/**
 * Simulate a deterministic 2D velocity-and-dye field on the GPU while exposing its data to game-owned rendering.
 * @situation simulate smoke, fire, fog, wind, or fluid response on a grid
 * @situation inject a touch, pointer, or gameplay impulse into a fluid field
 * @situation sample fluid dye or velocity in a game-owned render node
 * @situation simulate ocean currents and wind affecting a sailing ship
 * @situation simulate ocean fluid dynamics and currents that affect a ship
 * @constraint add the field through `ctx.add` so renderer attachment, fixed-step dispatch, and release are automatic
 * @constraint `dye` and `velocity` are numeric samplers; appearance stays in the game's `src/render/` code
 * @constraint the conformance sample measures mean absolute velocity divergence at 0.001732 after four 32² steps with pressureIterations 2, below the 0.0025 threshold
 * @override pressureIterations, viscosity, vorticity, and splatRadius tune the solver without changing its pass order
 * @example const field = new FluidField2D({ resolution: 256, pressureIterations: 20 });
 * ctx.add(field);
 * field.splat({ x: 0.5, y: 0.5 }, { x: 0.2, y: 0 }, 1);
 */
export { FluidField2D } from "./fluid-field.js";
export type { IFluidFieldOptions, IFluidFieldSampler, IFluidFieldVector2 } from "./fluid-field.js";
/**
 * Solve rising smoke and gas in a closed 3D room on the GPU.
 * @situation simulate buoyant smoke filling a three-dimensional room
 * @situation sample gas density, temperature or velocity in a game-owned volume renderer
 * @constraint add through `ctx.add` for fixed-step simulation and automatic GPU cleanup
 * @constraint resolution is an even integer from 2 to 128; the domain is a sealed unit box
 * @constraint the samplers are numeric and use normalized box coordinates
 * @override pressureIterations, timeStep, vorticity, splatRadius, gravity, thermalBuoyancy and densityBuoyancy
 * @example const gas = new FluidField3D({ resolution: 32 });
 * ctx.add(gas);
 * gas.splat({ x: 0.5, y: 0.1, z: 0.5 }, { x: 0, y: 0, z: 0 }, 1, 2);
 */
export { FluidField3D } from "./fluid-field-3d.js";
export type { IFluidField3DOptions, IFluidFieldVector3 } from "./fluid-field-3d.js";
/**
 * Simulate liquid as GPU particles (pour, splash, dam break, waterfall) and expose positions, a density volume and a surface height while the game owns every look.
 * @situation pour, splash, or dam-break water that fills a container and flows around obstacles
 * @situation simulate water or another liquid as particles in a fluid simulation
 * @situation drop a ball or box into liquid and let it displace and float on the water
 * @situation emit a stream or waterfall of particle fluid and drain it somewhere else
 * @situation sample particle-fluid density or surface height in a game-owned render node
 * @constraint add the fluid through `ctx.add` so renderer attachment, fixed-step dispatch, and release are automatic
 * @constraint a renderer without WebGPU compute throws a named error at attach; it never draws nothing
 * @constraint `emit` recycles the oldest slot once `capacity` slots have been used; `fill` stops at capacity
 * @constraint `sample` and `stats` read a throttled GPU copy and report `staleFrames`; they are never live
 * @override iterations, viscosity, cohesion, vorticity, gravity and maxSpeed tune the solver without changing its pass order
 * @example const water = new FluidParticles3D({ capacity: 6000 });
 * ctx.add(water);
 * water.fill([-2.8, 0.1, -1.5], [-0.6, 3, 1.5]);
 */
export { FluidParticles3D } from "./fluid-particles.js";
export type {
  IFluidBounds,
  IFluidCollider,
  IFluidParticlesOptions,
  IFluidParticlesStats,
} from "./fluid-particles.js";
/**
 * Propagate a disturbance across a patch of water surface and let it fade.
 * @situation make a splash or explosion ripple outward across water
 * @situation show the sea reacting to a bomb, shell, or torpedo hitting it
 * @situation leave a foam trail behind something moving through water
 * @situation disturb a water surface the player can see respond
 * @situation spread and drift foam on a water surface over time
 * @situation reflect water rings off the walls of a closed pool
 * @situation drop a ball into a pool and the water rises
 * @constraint it draws nothing; the game supplies the mesh, the material and every colour
 * @constraint use a fixed patch for a pool; add its height to an analytic swell and recenter for open water
 * @constraint displace uses the before and after depths from sphere bottom to waterline in metres; pass each non-overlapping sphere separately
 * @override boundary: "absorb" (default) for open water or boundary: "reflect" for closed walls; debug() reports the active boundary
 * @override speed, damping, foamHalfLife, current, step and maxSteps tune the solve; the default
 * step is 1/60s or the CFL stability limit for the given resolution and speed, whichever is smaller
 * @example const ripples = new RippleField({ resolution: 64, size: 8, boundary: "reflect" });
 * ripples.displace(ball.x, ball.z, ball.radius, depthBefore, depthAfter);
 * ripples.advance(dt);
 * const lift = ripples.heightAt(ball.x, ball.z);
 */
export { RippleField } from "./ripple-field.js";
export type { IRippleFieldFlow, IRippleFieldOptions } from "./ripple-field.js";
/**
 * Evaluate analytic waves on CPU and displace game-owned vertices with the matching TSL graph.
 * @situation float a boat on waves
 * @situation make water move
 * @situation animate open ocean waves with analytic displacement and use domain warp to break repeating patterns
 * @situation find the water surface height at a point
 * @constraint supply every wave amplitude, wavelength, direction, speed and warp value
 * @constraint call setTime for the default graph clock when the game advances its own time
 * @constraint sample allocates a result and a normal vector; ask heightAt when only the height is
 * wanted, and the warp jacobian, every slope and both allocations are skipped
 * @example const field = new WaveField({ waves });
 * const { height, normal } = field.sample(x, z, elapsed);
 * const lift = field.heightAt(x, z, elapsed);
 */
export { WaveField } from "./wave-field.js";
export type {
  IWaveFieldDomainWarp,
  IWaveFieldGraphOptions,
  IWaveFieldOptions,
  IWaveFieldSample,
  IWaveFieldWave,
  WaveDirection,
} from "./wave-field.js";
/**
 * Give a horizontal water surface the world mirrored in it, the world beneath it, and the metres
 * of water between them.
 * @situation reflect the sky and the shoreline in a lake, pond or river
 * @situation see the bed through the water and have the shallows fade at the shore
 * @situation know how deep the water is under a pixel without a second render pass
 * @situation stop a water surface repeating in visible bands or stripes
 * @situation keep a crowd of small actors out of the water's reflection so the frame can afford it
 * @situation stop the water reflection redrawing the whole world every frame
 * @situation automatically reflect terrain and large casters without redrawing instanced small props
 * @constraint it draws nothing; the game supplies the mesh, the material and every colour
 * @constraint the material must be transparent so the frame beneath it is already drawn
 * @constraint thickness is metres, saturating at maxThickness; sky behind the surface reads deep
 * @constraint one reflection is a second draw of the world; resolutionScale is its pixels only
 * @constraint omitted reflection.layers automatically reflects terrain-sized surfaces and large non-instanced casters, excluding instanced/skinned props; TN_WATER_REFLECTION_DEFAULT reports the set once
 * @override reflection.layers is an explicit Three Layers mask and wins over automatic filtering, including layer-0 mask 1; reflection.minSize overrides the default 10 metre minimum extent
 * @constraint reflection.refreshInterval is in presented frames; 1 is every frame, and the default
 * @constraint the mirror plane is level, from level alone; do not parent target to a scaled mesh
 * @example const surface = new WaterSurface3D({ level: 0, maxThickness: 3, reflection: { resolutionScale: 0.5 } });
 * material.colorNode = mix(surface.refractionAt(offset), surface.reflectionAt(offset), fresnel);
 */
export { WaterSurface3D } from "./water-surface.js";
export type { IWaterReflectionOptions, IWaterSurfaceOptions } from "./water-surface.js";
/**
 * Build a soft round sprite as pixel data instead of painting a canvas.
 * @situation give smoke, flash, or glow sprites a radial alpha falloff
 * @situation generate sprite images that render identically under every backend
 * @constraint canvas-painted images sample black under WebGPURenderer; write sprites as pixel data there
 * @example const puff = softCircleDataTexture(64, 0.25);
 */
export { softCircleDataTexture } from "./textures.js";
/**
 * Paint a procedural reflection environment (dark ground, bright horizon, broken cloud, sun glow and its
 * path on wet ground) into a 256x128 half-float equirectangular texture, in one C++ call at load.
 * @situation polished metal looks like painted plastic because the sky picture has little contrast
 * @situation a material needs a sun and horizon to reflect and the sky is an 8-bit image with no sun energy
 * @situation make a procedural environment map for metal reflections from the sun and the sky colours
 * @constraint sun direction and the four colours come from the game; every shape value is a named override
 * @constraint assign it as `material.envMap`; the engine filters it (PMREM) like any equirectangular map
 * @constraint call it once at load; it has no per-frame update, so make a new one when the light changes
 * @override every number of the picture is an option: cloud, horizon, ground, shine, glow lobes, seed, size
 * @example steel.envMap = reflectionSkyTexture({ sunDirection: sun.position, sunColor: 0xffc6a0, lowColor: 0xbdaea9, highColor: 0xadaeb8, groundColor: 0x4a4038 });
 */
export { reflectionSkyTexture } from "./reflection-sky.js";
export type { IReflectionSkyOptions } from "./reflection-sky.js";
/**
 * Set a scene's sky, fog, sun, sky/ground fill, image-based lighting, exposure and post chain from one config,
 * and get back a handle whose `dispose` restores the scene. A second call on the same scene disposes the first
 * and prints `TN_ENVIRONMENT_REPLACED`, so separate sky, fog, lighting and post files stop overriding each other.
 * @situation configure sky, fog, sun, hemisphere light, IBL, exposure and post processing in one place
 * @situation stop several look files from fighting over scene.fog, scene.background or exposure
 * @situation set a foggy sky colour and a shadow-casting sun for a level
 * @constraint every colour, density, intensity, position and exposure comes from the config; an omitted key leaves that part of the scene untouched
 * @constraint fog colours take any three `ColorRepresentation`; a height fog is the game's own TSL node, passed as `fogNode`
 * @constraint exposure is set once: with `world`, put it in `world.options`; an invalid value throws before the scene changes
 * @override `world.options` is every `IWorldEnvironmentOptions` field; `dispose()` on the handle restores the earlier scene values
 * @example const env = applyEnvironment(ctx.scene, ctx.renderer, { background: sky, fog: { color: "#9fb4c8", density: 0.01 }, sun: { color: 0xfff1d6, intensity: 3, position: { x: 30, y: 50, z: 10 }, castShadow: true }, hemisphere: { skyColor: "#bcd", groundColor: "#432", intensity: 0.4 } });
 */
export { applyEnvironment } from "./look/environment-preset.js";
export type {
  EnvironmentFog,
  IEnvironmentConfig,
  IEnvironmentHandle,
  IEnvironmentHemisphere,
  IEnvironmentSun,
  IEnvironmentVector,
} from "./look/environment-preset.js";
/**
 * Write box-projected UVs on a geometry so a cliff's or rock's vertical faces sample a texture at the same density
 * as its top, instead of stretching one planar projection down the wall.
 * @situation stop a texture or caustic from stretching down vertical rock, cliff or wall faces
 * @situation texture a generated rock or cliff mesh that has no UVs
 * @constraint scale is UV units per metre, finite and greater than 0; a geometry without normals gets computed vertex normals
 * @constraint projects in the geometry's own axes, per vertex: smooth-shaded corners blend between two projections
 * @example applyTriplanarUvs(cliff.geometry, 0.25); // 4 m per texture repeat on every face
 */
export { applyTriplanarUvs } from "./look/environment-preset.js";
/**
 * Pool travelling bullet-streak meshes for hitscan shots.
 * @situation show where a hitscan round went
 * @situation pool bullets instead of creating a mesh for each shot
 * @situation show each round a weapon fires, one tracer per trigger press
 * @situation draw incoming fire without spawning projectiles
 * @constraint the surface comes from the game; pooling, travel, and fading belong to the engine
 * @constraint update once per frame and dispose with the owning scene
 * @example const tracers = new TracerPool3D(ctx.scene, tracerOptions);
 * tracers.spawn(muzzle, shotDirection, hit.distance);
 */
export { TracerPool3D } from "./tracers.js";
export type { ITracerPool3DOptions, ITracerSpawnOptions } from "./tracers.js";
/**
 * Move an object along a Three.js curve with Godot-style path following.
 * @situation move an enemy or prop along a patrol path
 * @situation sample a racing line from a curve
 * @example const follower = new PathFollow3D({ points: patrolPoints, loop: true, speed: 3 });
 */
export { PathFollow3D } from "./path-follow.js";
/**
 * Keep a rendered model's feet on a surface while preserving an auditable override.
 * @situation keep a character's feet on the floor
 * @situation correct visual grounding after an animation update
 * @situation a crowd, horde or army floats, or grounding it makes the frame slow
 * @constraint import from `@threenative/core`; this moves the rendered model, not its physics collider
 * @override enabled controls whether correction is applied while clearance is still measured
 * @example import { GroundSnap } from "@threenative/core";
 * const snap = new GroundSnap(character, { enabled: true });
 * // A crowd: update every character first, then ground them all in one engine call.
 * GroundSnap.applyAll(crowd.map((npc) => ({ snap: npc.snap, group: npc.root, surfaceY: npc.floorY, dt })));
 */
export { GroundSnap } from "./grounding.js";
/**
 * Keep a third-person camera out of walls: an arm from the subject to the lens that shortens in front of what the probe hits.
 * @situation stop the chase camera clipping into a wall, pillar or cliff behind the player
 * @situation pull an orbit camera in front of geometry between it and the character
 * @situation camera spring arm collision like Godot SpringArm3D or Unreal USpringArmComponent
 * @constraint collision is on by default and needs `probe`: a ray function or `ctx` itself; with neither the constructor throws
 * @constraint the pivot, the lens and the probe come from the game; the arm decides no framing
 * @override `collision: false` lets the lens pass through walls and reports `TN_SPRING_ARM` once
 * @override `margin` and `minLength` are metres; `targets` and `exclude` scope a `ctx` probe
 * @example const arm = new SpringArm3D({ probe: ctx, exclude: player, minLength: 1.5 });
 * arm.resolve(pivot, wantedLens, camera.position);
 */
export { SpringArm3D } from "./spring-arm.js";
/**
 * A third-person follow camera on a SpringArm3D: eased heading, damped lens, look-ahead, boost FOV, bank and orbit.
 * @situation chase camera behind a race car that follows its velocity and widens in a boost
 * @situation follow camera that trails a platformer hero and leads the run
 * @situation third-person orbit camera with pointer or stick pitch limits
 * @situation camera state that survives a scene change or hot reload without stale globals
 * @constraint every offset, rate, FOV and limit comes from the game's `src/render/camera.ts`; the rig ships no framing
 * @constraint call `update(camera, input, dt)` from `afterPhysics(ctx, cb)` so it frames where the body ended up
 * @constraint keep the rig on the scene or entity, not in a module-level `let`; `snap()` after a teleport, `reset()` on restart
 * @override `arm: { collision: false }` turns wall pullback off and reports `TN_SPRING_ARM`
 * @override `positionLag: 0` and `rotationLag: 0` make the lens rigid
 * @example const rig = new FollowCamera3D({ offset: { y: 3, z: 6.6 }, arm: { probe: ctx }, positionLag: 5, rotationLag: 7.7 });
 * afterPhysics(ctx, (dt) => rig.update(camera, { target: car.position, heading: car.forward, velocity: car.velocity }, dt));
 */
export { FollowCamera3D } from "./spring-arm.js";
export type {
  IFollowCamera3DInput,
  IFollowCamera3DOptions,
  IFollowOffset,
  ISpringArm3DOptions,
  ISpringArmRaycaster,
  SpringArmProbe,
} from "./spring-arm.js";
/**
 * Reject or slide roadside buildings and props clear of a track's spline corridor.
 * @situation keep a generated building's footprint off the road
 * @situation slide a prop out of the corridor instead of rejecting it
 * @constraint the footprint's oriented outline is measured against the corridor polyline, not its centre against a radius
 * @example const placer = new SceneryPlacer(circuitPoints, { halfWidth: 11, margin: 2 });
 * const { position } = placer.place({ center, halfExtents: { x: 6, z: 4 }, rotationY: yaw });
 */
export { SceneryPlacer, clearOfCorridor } from "./scenery.js";
export type {
  ICorridorClearance,
  ICorridorOptions,
  ICorridorPoint,
  ISceneryFootprint,
  ISceneryPlacement,
  ISceneryPlacerOptions,
} from "./scenery.js";
/**
 * Mount a sculpted body and its wheel nodes on a ray-cast vehicle, and ground it on the road.
 * @situation replace a kit's placeholder car with a sculpted body and its own wheels
 * @situation stop a vehicle body being drawn a strut height above its collider
 * @constraint every wheel, its radius and the suspension come from the game's sculpt and handling
 * @example const mount = mountVehicleBody({ visual: car, wheelNames, suspension: { gravity: 24, restLength: 0.24, stiffness: 220 } });
 * mount.settle(body);
 */
export { mountVehicleBody, vehicleHeadingRotation, vehicleRideHeight } from "./vehicle-mount.js";
export type {
  IVehicleMount,
  IVehicleMountOptions,
  IVehicleSuspension,
  IVehicleWheelMount,
  IVehicleWheelState,
} from "./vehicle-mount.js";
/**
 * Fly a fixed-wing aircraft with a real force balance instead of a steered velocity.
 * @situation fly an airplane with lift, drag, stall and control authority
 * @situation launch an aircraft off a moving carrier deck
 * @situation apply component damage or a loadout to an aircraft's performance
 * @constraint every mass, area, power and inertia value comes from the game's airframe
 * @constraint damage, stores and configuration arrive as the game's own modifier sample
 * @example const model = new FlightModel({ airframe: sbd, state: aircraft, wind: seaWind });
 * model.step(1 / 60, { turn: -1, pitch: 0.4 });
 */
export {
  FlightModel,
  NEUTRAL_FLIGHT_MODIFIERS,
  aerodynamicCoefficients,
  airDensity,
  aircraftMass,
  attitudeAxes,
  gearClearance,
  setAttitude,
} from "./flight.js";
export type {
  IAircraftAirframe,
  IFlightAxes,
  IFlightControls,
  IFlightDeck,
  IFlightEnvironment,
  IFlightForces,
  IFlightModelOptions,
  IFlightModifiers,
  IFlightQuaternion,
  IFlightState,
  IFlightVector3,
} from "./flight.js";
export type { IGroundSnapOptions, IGroundSnapRequest } from "./grounding.js";
/**
 * Measure a Three.js pose for grounded or attachment-aware checks.
 * @situation inspect a skinned model's posed bounds
 * @situation verify a character's visual pose
 * @constraint precise per-vertex measurement is opt-in and not for frame loops
 * @example const measurement = measureThreePose(model);
 */
export { measureThreePose, posedBounds } from "./pose-measure.js";
export type {
  IMeasureThreePoseOptions,
  IThreePoseBounds,
  IThreePoseMeasurement,
  ThreePoseQuaternion,
  ThreePoseVector,
} from "./pose-measure.js";
export type {
  IPathFollow3DOptions,
  IPathFollow3DProjection,
  IPathFollow3DSample,
} from "./path-follow.js";
/**
 * Dispatch portable pointer events from the game surface to registered Three.js objects.
 * @situation let the player click on a thing in the world
 * @situation show a 3D object while a pointer hovers over it
 * @situation handle touch and mouse taps on a loaded model without naming its child meshes
 * @situation drag a crate or prop with the mouse or a finger
 * @situation click points of interest to inspect them as the player explores
 * @constraint listeners are side-table registrations; Three.js prototypes are never patched
 * @constraint one raycast serves each active pointer and no raycast runs when nothing is registered
 * @example ctx.pointer.on(tile, "tapped", (event) => place(event.point));
 */
export { PointerEvents3D } from "./pointer-events.js";
export type {
  IPointerDragHandle,
  IPointerEvent3D,
  IPointerEvents3D,
  IPointerEvents3DOptions,
  IPointerEvents3DPicker,
  IPointerState,
  PointerEvent3DListener,
  PointerEvent3DType,
} from "./pointer-events.js";
/**
 * Read the host platform without reaching for browser globals.
 * @situation branch a portable game on web or native
 * @situation choose touch controls for a mobile device
 * @situation can I raytrace on native
 * @constraint only use the returned platform facts; native globals are host-owned
 * @constraint image ray tracing is unavailable on native until buffer-to-texture copy-out interop exists; `mystralRT.traceRays` refuses instead of resolving success without a readable result
 * @constraint a native desktop host with ray tracing hardware traces ray batches with `mystralRT.traceRayBatch`, which writes hit records into a typed array you own; read `mystralRT.capabilities().rayBatch` first, and keep the software BVH trace for the web and every other host
 * @constraint when `mystralRT.capabilities().sharedTransport` is true, `mystralRT.traceRayBatchGpu({ tlas, rays, hits, rayCount })` traces between two GPUBuffers with no copy through CPU memory; `rays` needs the CopySrc usage and `hits` the CopyDst usage, and each call costs CPU time, so measure it against the software trace for your batch size
 * @situation show gamepad prompts and bind pad buttons on a games console such as the PS4
 * @example if (isMobile()) showTouchControls();
 * @example if (isConsole()) showPadPrompts(isPs4() ? "dualshock" : "generic");
 */
export {
  getPlatform,
  isConsole,
  isMobile,
  isNative,
  isPs4,
  isTouchscreenAvailable,
  isWeb,
} from "./platform.js";
export type {
  IPlatformInfo,
  PlatformFormFactor,
  PlatformOS,
  PlatformRuntime,
} from "./platform.js";
/**
 * Raycast the game scene using the framework's picker.
 * @situation select an object under the pointer
 * @situation raycast against a large scene every frame is slow
 * @situation interact with the first collider or mesh hit
 * @situation find which target a shot hit, so the struck target can score and react
 * @supersedes new Raycaster(
 * @example const picker = new ScenePicker({ camera: ctx.camera, scene: ctx.scene, pointer: () => ctx.input.raw.pointer, viewport: ctx.viewport });
 */
export { ScenePicker } from "./picking.js";
export type { IRaycastOptions, IScenePickerOptions } from "./picking.js";
/**
 * Record or replay deterministic game input and state.
 * @situation reproduce a gameplay bug from recorded input
 * @situation run a deterministic replay in a playtest
 * @alias fixed seed fixed-step simulation
 * @constraint use a seeded random source and fixed-step simulation for meaningful replays
 * @example const driver = createReplayDriver(recording, ctx.renderer.domElement);
 */
export { createReplayDriver, replay } from "./replay.js";
export type { IReplayOptions, Recording } from "./replay.js";
/**
 * Validate and parse a replay recording file.
 * @situation validate a recording before replaying it in another host
 * @constraint recordings are version 1; the parser fails closed with TN_REPLAY_* codes
 * @example const recording = parseReplayRecording(rawRecording);
 */
export { parseReplayRecording } from "./replay-protocol.js";
export type {
  IReplayRecording,
  IReplayRecordingSample,
  ReplayPointer,
} from "./replay-protocol.js";
/**
 * Schedule delayed and repeating callbacks or tween numeric properties with game-owned cleanup.
 * @situation delay an enemy patrol transition
 * @situation run a callback every simulation tick
 * @situation tween a numeric property with a game-owned curve
 * @situation a countdown timer: end the level when its time limit runs out
 * @situation tick a race start countdown and unlock the controls on GO
 * @alias tower defense game
 * @alias spawn waves
 * @constraint dispose returned handles when the owning scene exits
 * @constraint ease receives progress in the range 0 to 1 and its return value is the interpolation factor
 * @example const door = { y: 0 };
 * await ctx.tween(door, { y: 2.4 }, 0.5, { ease: (t) => 1 - (1 - t) ** 3 });
 */
export { Scheduler } from "./schedule.js";
export type { ITweenOptions, ScheduleHandle } from "./schedule.js";
/**
 * Implement a portable Godot-shaped game scene lifecycle.
 * @situation add a playable level or menu scene
 * @situation move scene setup and per-frame gameplay out of the entry point
 * @situation run scene work once per actual world draw, after the frame's last fixed update and before the projection packs
 * @situation interpolate transforms in Scene.render using ctx.alpha after the fixed update
 * @constraint scene code must stay portable across web and native
 * @example class Play extends Scene { update(ctx, dt) {} }
 * @example ctx.beforeRender(() => packBatches()); // cleared on scene change and stop, like ctx.afterPhysics
 */
export { Scene } from "./scene.js";
export type {
  ICtx,
  ISceneResourceOptions,
  ISceneResources,
  SceneContext,
  SceneFrame,
} from "./scene.js";
/**
 * Advance a game-owned non-uniform sprite atlas on the fixed step.
 * @situation play an animated pickup or sprite-sheet effect
 * @situation sequence atlas frames with different authored durations
 * @constraint the game supplies the atlas texture, surface, filtering, layout, and every frame duration
 * @constraint update is driven by the scene fixed step; no wall clock or default frame rate is used
 * @example const animator = new SpriteAnimator3D({ texture: atlas, frames, mode: "pingPong" });
 */
export { SpriteAnimator3D } from "./sprite-animator.js";
export type {
  ISpriteAnimator3DOptions,
  ISpriteFrame3D,
  SpritePlaybackMode,
} from "./sprite-animator.js";
/**
 * Draw many camera-facing atlas sprites in one instanced draw.
 * @situation draw smoke, fire, sparks or flashes from one atlas in a single draw call
 * @situation billboard thousands of sprites toward the camera each frame
 * @situation sort translucent sprites far to near before drawing
 * @constraint geometry and material come from the game; the atlas layout and every sprite's look stay there
 * @constraint call begin(camera) once per frame, then put(...) per sprite, then flush()
 * @constraint the owned engine fills matrices, atlas cells, lighting and sorting in C++; plain three.js runs the same algorithm in JavaScript
 * @override columns and rows set the atlas grid; sorted draws far to near; light adds the spriteLight direction attribute
 * @example const smoke = new SpriteBatch3D({ geometry: new PlaneGeometry(), material, capacity: 1600, columns: 8, rows: 8, sorted: true, light: new Vector3(0.3, 0.6, 0.4) });
 * smoke.begin(camera);
 * smoke.put(x, y, z, width, height, frame, 1, alpha, rotation);
 * smoke.flush();
 */
export { SpriteBatch3D } from "./sprite-batch.js";
export type { ISpriteBatchOptions } from "./sprite-batch.js";
/**
 * Keep transient render surfaces in the renderer's pipeline cache before first use.
 * @situation prewarm a projectile, tracer, particle, or other transient effect
 * @situation avoid a long first-use frame for a newly visible effect
 * @constraint keep the surface visible with zero opacity; do not hide it with `visible = false`
 * @supersedes .visible = false
 * @example prewarm(tracerPool);
 */
export { prewarm } from "./renderer.js";
/**
 * Read the renderer's bounded, versioned pipeline capture in a diagnostic or playtest tool.
 * @situation inspect shader and pipeline creation work during a real launch
 * @situation correlate pipeline creation with material, object, pass, and shader identities
 * @constraint the capture is bounded and incomplete when the backend cannot expose an observation
 * @example const capture = game.runtime.pipelineCensus?.();
 * // The game normally reaches this through `runtime.pipelineCensus`; direct construction exists
 * // for renderer adapters and contract tests, not for gameplay.
 */
export {
  DEFAULT_PIPELINE_CENSUS_LIMIT,
  PIPELINE_CENSUS_CAPABILITY,
  PIPELINE_CENSUS_VERSION,
  createPipelineCensus,
  PipelineCensus,
} from "./pipeline-census.js";
export type {
  IPipelineCensus,
  IPipelineCensusCounts,
  IPipelineCensusEvent,
  IPipelineCensusOptions,
  IPipelineProvenance,
  IPipelineShaderObservation,
  PipelineCensusMode,
  PipelineCensusStatus,
} from "./pipeline-census.js";
/**
 * Scale an asset to a real-world measurement and return the applied factor.
 * @situation make a character exactly 1.8 metres tall
 * @situation normalize a prop or weapon to a known longest axis
 * @constraint skinned height uses a crown bone; game-specific asset expectations stay in render code
 * @supersedes new Box3().setFromObject(
 * @example normaliseToMetres(character, { metres: 1.8, axis: "height" });
 */
export { normaliseToMetres } from "./scale.js";
export type { INormaliseToMetresOptions, NormaliseAxis } from "./scale.js";
/**
 * Repair an exported rig whose animation clips are z-mirrored against its own bind pose.
 * @situation find out why a skinned character renders deformed
 * @situation repair an imported character that walks backwards with its spine folded
 * @situation load a rigged GLB through a custom loader and keep the framework's repair
 * @constraint the model loader already applies this automatically; only a game loading GLBs around it needs the call
 * @constraint detection votes per tracked bone and converts only on an overwhelming signature; a file that does not carry it is left byte-identical
 * @example import { reconcileMirroredClips } from "@threenative/core";
 * if (reconcileMirroredClips(gltf.scene, gltf.animations)) console.info("clips were z-mirrored; repaired");
 */
export { reconcileMirroredClips } from "./assets.js";
/**
 * Attach a game-owned object to a named skeleton bone.
 * @situation put a weapon in a character's hand
 * @situation hold a rifle in a character's right hand
 * @situation add an enemy that patrols the level, chases the player when it sees them, and holds a rifle in its right hand
 * @situation attach an accessory to a skinned model
 * @situation equip crew with swords and pistols
 * @situation put a sword or pistol in a crew member's hand
 * @constraint when a request is to hold or attach a weapon to a hand, import and call `attachToBone` from `@threenative/core`; do not manually parent, position, or rotate the rifle
 * @constraint if a stock visual has no skeleton, add a portable Three.js Bone named `RightHand` under the character, then call `attachToBone`; do not replace the helper with manual parenting
 * @example import { attachToBone } from "@threenative/core";
 * attachToBone(character, "RightHand", rifle);
 */
export { attachToBone } from "./skeleton.js";
/**
 * List the names of every bone in a character hierarchy.
 * @situation inspect the available bones before attaching a game-owned object
 * @situation debug a missing skeleton bone name
 * @example import { skeletonBones } from "@threenative/core";
 * const bones = skeletonBones(character);
 */
export { skeletonBones } from "./skeleton.js";
/**
 * Measure whether a named bone reaches the object it is supposed to be touching, in metres.
 * @situation check that a seated character's hands reach the keyboard
 * @situation check that a character's hips meet the chair it is sitting on
 * @situation turn "the character is not touching the prop" into a number a scenario can assert
 * @constraint this walks the target's vertices; call it on a check or a debug sample, not every frame
 * @example import { boneContact } from "@threenative/core";
 * const contact = boneContact(worker, "hand_r", keyboard);
 */
export { boneContact } from "./skeleton.js";
export type { IBoneContactReport } from "./skeleton.js";
/**
 * Score a retargeted clip against the source it came from, per bone, in degrees.
 * @situation find out why a retargeted animation looks wrong on a character
 * @situation tell a fixed retarget from one that merely moved
 * @situation catch a retarget that rolled every limb about its own axis
 * @constraint each bone is compared as a whole quaternion relative to its own rig's bind pose, so the two rigs never have to share a bind convention; a bone-direction check reports zero on the roll this catches
 * @constraint both rigs must face the same way in world space, and both are driven and then restored to the transforms they arrived with
 * @override bones maps one rig's bone names onto the other's when they differ; samples sets how many poses are compared
 * @example import { clipPoseError } from "@threenative/core";
 * const report = clipPoseError({ root: rig, clip: retargeted }, { root: source, clip: original });
 */
export { clipPoseError } from "./clip-audit.js";
/**
 * Report which of a clip's tracks bind to nothing on a character.
 * @situation find out why a character plays its bind pose instead of the animation
 * @situation check that a loaded clip actually drives the model it was written for
 * @constraint the reason is Three.js's own, captured off its console hook so a scenario's console assertions stay clean
 * @example import { clipTrackBindings } from "@threenative/core";
 * const bindings = clipTrackBindings(character, clip);
 */
export { clipTrackBindings } from "./clip-audit.js";
/**
 * Report which bones of a character a clip does not drive.
 * @situation find out why a character keeps the previous animation's hand shape
 * @situation check how much of a rig a clip covers before shipping it
 * @constraint a track that binds nothing counts as driving nothing
 * @example import { clipBoneCoverage } from "@threenative/core";
 * const coverage = clipBoneCoverage(character, clip);
 */
export { clipBoneCoverage } from "./clip-audit.js";
export type {
  IBonePoseError,
  IClipBindingReport,
  IClipCoverageReport,
  IClipPoseErrorOptions,
  IClipPoseErrorReport,
  IClipPoseSubject,
  IClipTrackBinding,
} from "./clip-audit.js";
/**
 * Measure a rig's parent→child bone distances, in world space, as it stands right now.
 * @situation capture a rig's bind-pose bone lengths before any clip plays
 * @situation measure a skeleton for the bone-length invariance check
 * @constraint the baseline and the later comparison must come from the same rig under the same ancestor transform, so a uniform scale cancels
 * @example import { boneLengths } from "@threenative/core";
 * const baseline = boneLengths(character);
 */
export { boneLengths } from "./bone-lengths.js";
/**
 * Compare a rig's bone distances now against a captured snapshot and name every bone that moved.
 * @situation find out why a skinned character renders deformed
 * @situation check that an animated pose keeps the skeleton rigid
 * @situation name the bone that breaks a posed skeleton without taking a screenshot
 * @constraint a rigid skeleton preserves every parent→child distance under any pose; a named bone is a defect with an address
 * @constraint this is a diagnostic — it reports numbers and names; it moves nothing and decides no appearance
 * @example import { boneLengths, boneLengthDeviations } from "@threenative/core";
 * const report = boneLengthDeviations(character, boneLengths(character));
 * if (!report.rigid && report.worst !== null) console.log(report.worst.bone, report.worst.ratio);
 */
export { boneLengthDeviations } from "./bone-lengths.js";
export type {
  IBoneLengthDeviation,
  IBoneLengthDeviationReport,
  IBoneLengthDeviationsOptions,
  IBoneLengthSnapshot,
} from "./bone-lengths.js";
export {
  SpringBoneChain3D,
  type ISpringBoneCapsule,
  type ISpringBoneChain3DOptions,
} from "./spring-bone-chain.js";
export {
  PhysicalBoneSimulator3D,
  type HumanoidBone,
  type IPhysicalBoneHit,
  type IPhysicalBoneSimulator3DOptions,
  type IPhysicalBoneTrunk,
  type IPhysicalBoneVector,
  type PhysicalBoneJoint,
  type PhysicalBonePose,
} from "./physical-bone-simulator.js";
export type {
  ContextMenuPolicy,
  IDescribeBindingsOptions,
  IInputAction,
  IInputBindingDescription,
  IInputGamepad,
  IInputMapOptions,
  InputBindings,
  InputPlatformSource,
  IRawInputPointer,
  IRawInputPointerEdge,
  IRawInputState,
} from "./input.js";
/**
 * The map a game reads input through: named actions, 2D vectors and scalar axes resolved from
 * keyboard, gamepad, mouse, wheel, pinch and touch.
 *
 * `defineGame({ input })` builds one and hands it to the running game as `ctx.input`, so the usual
 * route is a binding in the config and `ctx.input.axis("move")` in the update. Construct one
 * directly to drive a menu, a replay or a test outside a running game.
 *
 * @situation map WASD keys to a movement axis instead of reading the held key set in the update loop
 * @situation read a jump, a fire or a reload as one named action bound to key, gamepad button and mouse button together
 * @situation read mouse look, wheel zoom or a two-finger pinch as an axis the frame loop already ticks
 * @situation support an Xbox pad, a generic XInput clone, an 8BitDo or a Steam Deck controller
 * @situation the character drifts while the controller stick is idle
 * @situation the controller does nothing in Firefox on Linux
 * @situation a second controller or a wheel steals the input from the pad the player holds
 * @situation show a controls hint or key legend that follows the live bindings instead of a hardcoded string
 * @situation suppress a held fire action after a menu click until release
 * @constraint suppressUntilRelease consumes current button state and edges for one action
 * @alias gamepad
 * @alias controller
 * @alias joypad
 * @alias xbox
 * @alias 8bitdo
 * @alias steam deck
 * @constraint `buttons` is the gamepad and `mouseButtons` the mouse; `up`/`down`/`left`/`right` are the directions of `vector(name)`, not the keys that press it
 * @constraint scroll, pinch and pointer-relative sources are declared on the binding and read through `axis(name)`; a game adds no window listener of its own
 * @constraint gamepad buttons are W3C standard indices on every pad: 0 south (A/Cross), 1 east, 2 west, 3 north, 4/5 shoulders, 6/7 triggers, 8 select, 9 start, 10/11 stick clicks; axes 0..3 are the sticks
 * @constraint both sticks carry a radial dead zone, `0.2` by default, reported per connected pad as `TN_GAMEPAD`; a pad the browser reports unmapped and the table does not know is ignored, never read with raw indices
 * @constraint a pad claims the input when a button goes down or a stick travels past half tilt, and keeps it while idle so its releases read; a stick resting past the dead zone or jittering across it claims nothing, so an idle pad in the first slot cannot steal input
 * @constraint `describeBindings(actions?)` prints the live bindings for a hint; publish its JSON in game state for the UI, never hardcode key names in a HUD
 * @override defineGame({ gamepadDeadZone: 0 }) publishes raw axes
 * @override describeBindings(actions, { gamepadStyle: "playstation" }) prints ✕/R2 instead of A/RT
 * @example const game = defineGame({ input: { move: { up: ["KeyW"], down: ["KeyS"], left: ["KeyA"], right: ["KeyD"] } }, scenes: { Play } });
 * // inside the scene, per frame: ctx.input.axis("move") is 0 at rest and 1 at full tilt
 */
export { InputMap } from "./input.js";
/**
 * Lock the pointer to the game's surface: the capture every first-person mouse look needs.
 *
 * A browser grants capture only from a user gesture, so call it from a click or a pointerdown
 * handler. A relative binding such as `look: { pointerRelative: true }` already requests capture on
 * the first canvas click; this is the same request for a game that starts capture from another
 * named gesture, and `ctx.input.captureMouse()` is the map's own way to ask.
 *
 * @situation lock the mouse pointer so first-person mouse look keeps the cursor out of the way
 * @situation stop the cursor leaving the window in the middle of a turn
 * @constraint the browser grants capture only from a user gesture and a refusal is reported, never swallowed
 * @constraint a relative binding requests capture on canvas click unless `captureOnClick: false` opts out
 * @example canvas.addEventListener("click", () => captureMouse(canvas));
 */
export { captureMouse } from "./input.js";

export { PARTICLE_KINDS } from "./particle-kinds.js";
export { VFX_PRESETS, createVfxPreset } from "./vfx/catalog.js";
export type {
  IVfxPreset,
  IVfxPresetEffect,
  IVfxPresetOverrides,
  VfxPresetCategory,
} from "./vfx/catalog.js";

/**
 * Count external Three loader completions and custom work toward a startup hold.
 * @situation keep startup responsive while loading files outside ctx.assets
 * @constraint counts all completions on the manager, including errors. Call finish in finally to release the hold and restore the prior listener
 * @example const loads = trackStartupLoads(ctx.startup, manager, "models"); try { await loadModels(); } finally { loads.finish(); }
 */
export { trackStartupLoads } from "./streaming.js";

/**
 * Prepare the latest crowd poses once per rendered frame, then settle attachments after all matrices update.
 * @situation coalesce crowd animation poses across fixed steps before rendering
 * @constraint call beginStep once per simulation step. Earlier requests are discarded and their elapsed time is carried forward. Keep gameplay events outside the queue
 * @example const batch = createPoseBatch(ctx); batch.beginStep(dt); batch.push((elapsed, mixers) => { mixers.push(mixer); });
 */
export { createPoseBatch } from "./animation-batch.js";

/**
 * Signal two slow drawn windows after excluding the worst frame in each.
 * @situation detect sustained low frame rate without changing graphics settings
 * @constraint ignore marks the current window ineligible. Compiling windows and fewer than five samples do not count. The threshold is 95% of the target
 * @example const speed = createSlowdownMonitor(); if (speed.observe(report, 60)) showPerformanceHint();
 */
export { createSlowdownMonitor } from "./slowdown.js";
/**
 * Keep world-space instances or merged pieces at their original offsets from changing ground.
 * @situation move loose objects after local terrain edits without scanning every vertex
 * @situation shift fixed ranges of a merged mesh together after a height change
 * @constraint use packed Float32 buffers in world space with stable horizontal positions and counts
 * @constraint provide conservative bounds for vertical movement. Tilt follows height changes on instances only
 * @override give edit centres to refresh nearby pieces or omit them to refresh the entire binding
 * @example const refresh = await bindGroundOffsets(meshes, heightAt, { radius: 5 });
 * refresh([{ x: 2, z: 3 }]);
 */
export { bindGroundOffsets } from "./ground-offsets.js";
export type { IGroundOffsetOptions } from "./ground-offsets.js";
/**
 * Query a stretched XZ plane at its drawn triangles and limit submitted rows without a per-frame vertex walk.
 * @situation ground props on a nonuniform PlaneGeometry whose heights change in place
 * @situation clip a large wave grid to visible rows and a horizontal viewing wedge
 * @constraint fixed increasing X columns and Z rows, packed Float32 positions, original PlaneGeometry diagonal
 * @constraint cached by geometry identity. Keep the position buffer and horizontal coordinates stable
 * @override use Heightfield for a canonical uniform field. Clipping is opt-in and owns the index and draw range
 * @example const grid = planeGrid(terrain); const y = grid.surfaceAt(x, z);
 */
export { planeGrid } from "./plane-grid.js";
export type { IPlaneGrid } from "./plane-grid.js";
/**
 * Read the world positions of a fixed set of objects in one engine call.
 * @situation read the world positions of many bones and props per tick
 * @situation avoid one engine call per object when following several limbs or passengers
 * @constraint the answer is packed x,y,z per object in the order given and is valid until the next read
 * @constraint the engine path attaches the set once; plain three.js updates each shared ancestor once
 * @example const positions = worldPositions([leftHand, rightHand]); const read = positions.read(); const x = read[0];
 */
export { worldPositions } from "./world-positions.js";
/**
 * Ask whether one point sees another over live terrain and static boxes, in one engine call.
 * @situation check line of sight between many soldiers, turrets or guards per tick
 * @situation let hills, walls, trenches and craters block a shot or a look
 * @constraint boxes are static; put boxes that come and go in a named `group` and call `show(group, visible)`
 * @constraint terrain must be a packed PlaneGeometry in XZ; its heights are read live, so a crater counts at once
 * @constraint `heightAt` runs in JavaScript for each sample in a `special` area, so keep those areas small
 * @constraint the owned engine runs the query in C++; plain three.js gets the same answer in JavaScript
 * @override `step` metres between two ground samples (0.25) and `floor` the lowest height that blocks, for water
 * @example const sight = new SightField(); sight.add({ x: 4, z: -10, halfX: 2, halfZ: 0.3, top: 1.6 });
 * sight.setGround([{ grid: terrain, minX: -100, maxX: 100, minZ: -100, maxZ: 100 }], () => 0);
 * const seen = sight.clear(ax, ay, az, bx, by, bz);
 */
export { SightField } from "./sight-field.js";
export type {
  ISightArea,
  ISightBox,
  ISightFieldOptions,
  ISightGround,
} from "./sight-field.js";
