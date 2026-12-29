import { readLaunchFlag } from "../debug.js";
// Generated for you: ordinary Three.js; ThreeNative does not read this file. Delete or
// rewrite it freely — every default in here is a starting point, not a framework look.
//
// `WorldEnvironment` is Godot's name for the node that says which lighting effects a scene
// runs and how strong they are, and the property names below are Godot's `Environment`
// properties where Godot has one (`ssr_enabled`, `glow_enabled`, `tonemap_mode`) and
// Three.js's node names where it does not (`ssgi`, `gtao`). Nothing here is a new word.
//
// What it owns: building the stage factories and handing them to
// `renderer.createRenderChain()`, which decides the order stages run in, whether each can
// run on this target, and prints `TN_RENDER_CHAIN` naming every stage as applied or
// refused **with a reason** — so a stage that silently no-op'd is never mistaken for one
// you turned off. What it does not own: any colour, and any strength that is not a quality
// tier. Those are arguments, supplied by `postprocessing.ts`, yours to change.

import {
  type Camera,
  type DirectionalLight,
  MaterialBlending,
  type PerspectiveCamera,
  type RenderTarget,
  type Scene,
  type Texture,
  Vector2,
} from "three";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { denoise } from "three/addons/tsl/display/DenoiseNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { godrays } from "three/addons/tsl/display/GodraysNode.js";
import { smaa } from "three/addons/tsl/display/SMAANode.js";
import { ssgi } from "three/addons/tsl/display/SSGINode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { sharpen } from "three/addons/tsl/display/SharpenNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import {
  Fn,
  color,
  convertToTexture,
  cross,
  diffuseColor,
  emissive,
  float,
  getViewPosition,
  ivec2,
  max,
  metalness,
  min,
  mrt,
  normalView,
  output,
  pass,
  roughness,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  BlendMode,
  type Node,
  type NodeBuilder,
  NodeUpdateType,
  type TextureNode,
} from "three/webgpu";
import {
  type IRenderChainDroppedStage,
  RENDER_CHAIN_TIERS,
  publishDirectRenderChainReport,
} from "../render/chain.js";
import { isWebGLFallbackRenderer } from "../render/environment/gate.js";
import { GIVisualize, type GIVisualizeMode } from "../render/gi-visualize.js";
import type { TracedReflections } from "../render/traced-reflections.js";
import { rendererFacts } from "../renderer-facts.js";
import { STARTUP_EXPOSURE } from "../renderer.js";
import { aoRefusal } from "./ao-admission.js";
import { AO_MULTIBOUNCE_FIT, UNREAL_AO_MULTIBOUNCE_ALBEDO } from "./ao-multibounce.js";
import { UNREAL_AO_REACH_PX } from "./ao-reach.js";
import { AutoExposureNode, applyExposure } from "./auto-exposure.js";
import {
  RENDERER_TONE_MAPPINGS,
  type RendererToneMapping,
  applyRendererToneMapping,
  isRendererToneMapping,
} from "./default-tone-mapping.js";
import { type IExposureSettings, exposureSettings } from "./exposure-settings.js";
import {
  type ColorGradeOptions,
  FILMIC_CURVE,
  type IFilmicCurve,
  resolveColorGrade,
} from "./filmic-tone-mapping.js";
import { cacheFallback, giCache } from "./gi-registry.js";
import { type ILensFlare, lensFlareLight } from "./lens-flare.js";
import { LocalExposureNode } from "./local-exposure.js";
import { lookDiagnostics } from "./look-diagnostics.js";
import { motionBlur } from "./motion-blur.js";
import { qualityPreset } from "./quality.js";
import { reflectionTrace, skyAmbientCube, tracedReflections } from "./reflection-trace.js";
import { UnrealBloomNode } from "./unreal-bloom.js";
import { vignetteMask } from "./vignette.js";

/** Lumen reflections stop at this roughness, fading to nothing over the length below it. */
const REFLECTION_CUTOFF = 0.4;
const REFLECTION_FADE = 0.1;
/**
 * How far the metre's applied exposure may sit from its target on a startup's first visible frame, in
 * stops: 3%, well inside the 0.25-stop `settleStops` that alone permits about 19% of error.
 */
const STARTUP_EXPOSURE_TOLERANCE = Math.log2(1.03);
/** Godot's `Viewport.screen_space_aa`: which post-process antialiasing smooths the frame's edges. */
export type ScreenSpaceAA = "smaa" | "fxaa" | "disabled";

/**
 * Godot's `Environment.tonemap_mode`: the modes Three.js ships, plus `filmic`, the Unreal 5
 * default curve written in `tonemap.ts`. The list itself is `RendererToneMapping`'s, one owner
 * beside `applyRendererToneMapping`, so a mode this accepts is a mode the renderer can install.
 */
export type TonemapMode = RendererToneMapping;

/**
 * SSGI sample budget. The three tiers are the presets SSGINode's own documentation
 * recommends for the temporally-filtered case, not numbers invented here. An unknown
 * tier throws rather than quietly becoming the default.
 */
export type SsgiQuality = "low" | "medium" | "high" | "epic";

const SSGI_QUALITY: Record<SsgiQuality, { sliceCount: number; stepCount: number }> = {
  low: { sliceCount: 1, stepCount: 12 },
  medium: { sliceCount: 2, stepCount: 8 },
  high: { sliceCount: 3, stepCount: 16 },
  // Unreal's L7-Epic gather without a temporal filter: 32 rays a pixel, meant for half resolution. At 12 the sunlit
  // floor patch, seen by a few rays per pixel, left streaks under the sunlit room's window that a 16 px denoise only
  // broke into speckle (judge round 11); at 32 rays and half resolution the wall reads smooth for 8/12 of the rays.
  epic: { sliceCount: 8, stepCount: 16 },
};

/**
 * Whether this launch draws the transparent draws' own target (see `seesThrough` below).
 *
 * On unless a launch asks for it off: `TN_TRANSLUCENT=0`, `?tnTranslucent=0`, or the global
 * `__tnTranslucent = false` a test sets. Only `0` and `false` count, so an old URL that never
 * named the switch keeps the target. A frame without it takes the occlusion on its sheets, which
 * is wrong to look at, so this is a measurement switch and not a look: a lane prices the pass by
 * running the same pose both ways.
 */
export function translucentTargetWanted(): boolean {
  return !readLaunchFlag(
    { environment: "TN_TRANSLUCENT", global: "__tnTranslucent", query: "tnTranslucent" },
    "off",
  );
}

interface IMrtBudgetState {
  ssgiEnabled: boolean;
  ssrEnabled: boolean;
  gtaoEnabled: boolean;
  seesThrough: boolean;
  readonly motionBlurEnabled: boolean;
  readonly indirectOcclusion: boolean;
  readonly ownedEngine: boolean;
}

function readGlIntParam(
  gl: unknown,
  getParameter: (...args: unknown[]) => unknown,
  key: string,
  fallbackEnum: number,
): number | undefined {
  const enumValue = Reflect.get(gl as object, key);
  const value = Number(
    getParameter.call(gl, typeof enumValue === "number" ? enumValue : fallbackEnum),
  );
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Returns the WebGL2 draw-buffer budget when `raw` uses Three's WebGL backend fallback, or
 * `undefined` on WebGPU / native renderers where no 4-8 attachment WebGL2 ceiling applies.
 */
function webGlMaxDrawBuffers(raw: unknown): number | undefined {
  if (!isWebGLFallbackRenderer(raw)) return undefined;
  const backend = typeof raw === "object" && raw !== null ? Reflect.get(raw, "backend") : undefined;
  const gl =
    typeof backend === "object" && backend !== null ? Reflect.get(backend, "gl") : undefined;
  const getParameter =
    typeof gl === "object" && gl !== null ? Reflect.get(gl, "getParameter") : undefined;
  if (typeof getParameter !== "function") return 4;
  const limits = [
    readGlIntParam(gl, getParameter, "MAX_DRAW_BUFFERS", 0x8824),
    readGlIntParam(gl, getParameter, "MAX_COLOR_ATTACHMENTS", 0x8cdf),
  ].filter((value): value is number => value !== undefined);
  return limits.length > 0 ? Math.min(...limits) : 4;
}

/**
 * The most scene-pass outputs this backend takes, and the limit that says so. On WebGPU each output is an
 * rgba16float target, 8 bytes a sample, against the device's limit, which is 32 by default.
 */
function maxSceneOutputs(raw: unknown): { count: number; reason: string } | undefined {
  const drawBuffers = webGlMaxDrawBuffers(raw);
  if (drawBuffers !== undefined)
    return { count: drawBuffers, reason: `webgl2:max-draw-buffers(${drawBuffers})` };
  const bytes = (raw as { backend?: { device?: { limits?: Record<string, unknown> } } } | undefined)
    ?.backend?.device?.limits?.maxColorAttachmentBytesPerSample;
  return typeof bytes === "number" && bytes > 0
    ? { count: Math.floor(bytes / 8), reason: `webgpu:max-color-attachment-bytes(${bytes})` }
    : undefined;
}

function mrtAttachmentCount(state: IMrtBudgetState): number {
  const velocityCount = state.motionBlurEnabled && !state.ownedEngine ? 1 : 0;
  if (!state.ssgiEnabled && !state.ssrEnabled && !state.gtaoEnabled) return 1 + velocityCount;
  return (
    1 +
    1 +
    (state.ssrEnabled || state.ssgiEnabled || (state.gtaoEnabled && state.indirectOcclusion)
      ? 1
      : 0) +
    (state.ssrEnabled ? 1 : 0) +
    (state.ssgiEnabled || (state.gtaoEnabled && state.indirectOcclusion) ? 1 : 0) +
    (state.gtaoEnabled || state.ssgiEnabled ? 1 : 0) +
    (state.seesThrough && !state.ownedEngine ? 1 : 0) +
    velocityCount
  );
}

/**
 * Fits the scene pass MRT outputs within `maxSceneOutputs`, so no fragment shader declares an output the
 * backend refuses.
 */
function fitMrtToDrawBuffers(
  params: IMrtBudgetState & { readonly maxOutputs: ReturnType<typeof maxSceneOutputs> },
): IMrtBudgetState & { readonly dropped: readonly { name: string; reason: string }[] } {
  const state: IMrtBudgetState = {
    ssgiEnabled: params.ssgiEnabled,
    ssrEnabled: params.ssrEnabled,
    gtaoEnabled: params.gtaoEnabled,
    seesThrough: params.seesThrough,
    motionBlurEnabled: params.motionBlurEnabled,
    indirectOcclusion: params.indirectOcclusion,
    ownedEngine: params.ownedEngine,
  };
  const limit = params.maxOutputs?.count;
  if (limit === undefined || mrtAttachmentCount(state) <= limit) {
    return { ...state, dropped: [] };
  }
  const dropped: Array<{ name: string; reason: string }> = [];
  const reason = params.maxOutputs?.reason ?? "";
  const dropStage = (field: "ssrEnabled" | "ssgiEnabled" | "gtaoEnabled", name: string): void => {
    if (!state[field] || mrtAttachmentCount(state) <= limit) return;
    state[field] = false;
    dropped.push({ name, reason });
  };
  dropStage("ssrEnabled", "ssr");
  if (
    state.ssgiEnabled &&
    mrtAttachmentCount(state) > limit &&
    mrtAttachmentCount({ ...state, seesThrough: false }) <= limit
  ) {
    state.seesThrough = false;
  }
  dropStage("ssgiEnabled", "ssgi");
  if (state.seesThrough && mrtAttachmentCount(state) > limit) state.seesThrough = false;
  dropStage("gtaoEnabled", "ambientOcclusion");
  return { ...state, dropped };
}

/**
 * Publishes this install's exposure readiness for the startup's first visible frame
 * (`rendererFirstWorldFrame`): measured, settled, and within 3% of the meter's own target.
 *
 * Scoped to the install that registered it. A replacement graph registers before the install it
 * replaces is disposed, so the forget leaves a slot it no longer owns alone, and an old graph's
 * asynchronous readback only ever moves its own observation, never the new graph's answer.
 * Returns the forget call the install runs with its own disposal.
 */
function publishStartupExposure(raw: object, exposure: AutoExposureNode | undefined): () => void {
  const probe = (): boolean => {
    // No meter installed: there is nothing to wait for.
    if (exposure === undefined) return true;
    const observation = exposure.getObservation();
    // Disabled after install: no metered target the player is waiting on either.
    if (observation.applied === false) return true;
    if (observation.measured !== true || observation.settled !== true) return false;
    const stops = observation.exposureStops;
    const target = observation.targetStops;
    if (typeof stops !== "number" || typeof target !== "number") return false;
    if (!Number.isFinite(stops) || !Number.isFinite(target)) return false;
    return Math.abs(stops - target) <= STARTUP_EXPOSURE_TOLERANCE;
  };
  Object.defineProperty(raw, STARTUP_EXPOSURE, {
    configurable: true,
    enumerable: false,
    value: probe,
    writable: true,
  });
  return () => {
    if ((raw as Record<symbol, unknown>)[STARTUP_EXPOSURE] !== probe) return;
    Reflect.deleteProperty(raw, STARTUP_EXPOSURE);
  };
}

export interface IWorldEnvironmentOptions {
  /** World-pass MSAA samples. Omit to inherit the renderer; 0 leaves post AA in charge. */
  readonly samples?: number;
  /**
   * How bounce light reaches a pixel, Unreal's `r.Lumen.FinalGatherMethod` by the quality tier's name
   * (`giPreset`). The screen-space gather runs only for `screenProbeGather`; the world cache is
   * installed by the scene (`giCache.ts`) for `irradianceField` and `screenProbeGather`. Omit it and
   * the harness layer decides.
   */
  readonly finalGatherMethod?: "none" | "irradianceField" | "screenProbeGather";
  /** Screen-space indirect diffuse light. Godot calls this `ssil_enabled`. */
  readonly ssgiEnabled?: boolean;
  readonly ssgiQuality?: SsgiQuality;
  /** How much of the gathered indirect light reaches the frame. Godot's `ssil_intensity`. */
  readonly ssgiIntensity?: number;
  /** How far, in world units, indirect light is gathered from. Room scale, not contact scale. */
  readonly ssgiRadius?: number;
  /** Screen-space reflections. Godot's `ssr_enabled`. */
  readonly ssrEnabled?: boolean;
  /**
   * How far, in world units, a reflection ray is traced.
   *
   * `SSRNode` defaults this to **1**, which is one metre. On any scene larger than a
   * tabletop that reads as "screen-space reflections are on and do nothing" — the ray
   * terminates before it reaches the thing that should be standing in the floor.
   */
  readonly ssrMaxDistance?: number;
  /**
   * Fraction of the display resolution the reflection is traced at.
   *
   * A reflection in a rough surface carries almost no high-frequency detail, so tracing it
   * at half resolution costs a quarter of the rays and is very hard to see in the result.
   */
  readonly ssrResolutionScale?: number;
  /**
   * The most steps one reflection ray marches. Defaults to Unreal's count for the render chain
   * tier (`RENDER_CHAIN_TIERS`: 32 on high, 16 on medium, 8 on low). Fewer steps cost less and
   * step over thin objects sooner.
   */
  readonly ssrMaxSteps?: number;
  /** Spatial denoise over the SSGI result. Off is noisier and cheaper. */
  readonly denoiseEnabled?: boolean;
  /** The SSGI denoise's reach in gather pixels; omit for DenoiseNode's 5. A half-resolution gather wants more. */
  readonly ssgiDenoiseRadius?: number;
  /**
   * Gather the SSGI with screen probes (one per 16 x 16 pixels, an 8 x 8 octahedron of rays each) instead of per-pixel
   * rays: Unreal's ScreenProbeGather at its Epic settings (PRD-640). Owned engine only; elsewhere the per-pixel gather runs.
   */
  readonly ssgiScreenProbes?: boolean;
  /** Shows one lighting term alone (`GIVisualize`); `off` draws the finished frame. Needs the gather (`ssgiEnabled`). */
  readonly giVisualize?: GIVisualizeMode;
  /** Screen probes only: 0 keeps every probe's rays on the same octahedron, 1 (default) offsets them per probe. */
  readonly ssgiProbeJitter?: number;
  /** Screen probes only: rays on a side of each probe's octahedron. Omit for 8 (Unreal's real-time Epic; its cinematic setting is 16). */
  readonly ssgiProbeRays?: number;
  /** Screen probes only, diagnosis: 1 draws the probes' weight and trust, 2 the sign of the gathered delta. */
  readonly ssgiProbeDebug?: number;
  /**
   * Diagnosis, owned engine only: label one pass group as the `SSGI` GPU stage and leave the others in the frame, so
   * `info.engine.gpuStages.SSGI` times that group alone (`trace`, `filter`, `gather` of the screen probes, or the chain's
   * `denoise`). Omit to time every GI pass.
   */
  readonly ssgiTimedPass?: "trace" | "filter" | "gather" | "denoise";
  /**
   * Denoise passes over the SSGI gather, each turning the tap pattern by its index. The default is the render chain
   * tier's `denoiseIterations` (high 3, medium 2, low 1): one pass left the sunlit room's walls grainy at `high`.
   */
  readonly giDenoisePasses?: number;
  /** Raymarched shafts. Needs `godraysLight`, and that light must cast shadows. */
  readonly godraysEnabled?: boolean;
  /** How dense the participating medium is. Higher is foggier — and the whole frame brighter. */
  readonly godraysDensity?: number;
  /**
   * Haze below this value is discarded instead of added to the frame.
   *
   * Without it the pass is a uniform brightener rather than a shaft renderer: it returns a
   * non-zero value for nearly every pixel, and that "something" is tiny in linear space and
   * enormous after the tone curve, which lifts shadows hardest. Subtracting a floor keeps
   * the air inside a real beam and discards the ambient lift.
   */
  readonly godraysFloor?: number;
  /** Multiplier applied after the floor, so beams can be bright without the haze returning. */
  readonly godraysIntensity?: number;
  /**
   * Raymarch steps per pixel. `GodraysNode` defaults to 60.
   *
   * Every step is a shadow-map sample, so this multiplies directly into the cost of the
   * whole pass. The pass jitters its sample positions, so a lower count trades a hard shaft
   * edge for a slightly noisier one rather than for banding — which the denoiser then
   * largely absorbs.
   */
  readonly godraysSteps?: number;
  /**
   * Ceiling on shaft brightness.
   *
   * This is also the single strongest control over how bright the *whole* scene looks: the
   * pass adds its accumulated illumination to every pixel, not only to the pixels inside a
   * visible beam, so raising it raises the shadow floor of the entire frame.
   */
  readonly godraysMaxDensity?: number;
  /**
   * Ground-truth ambient occlusion, at contact scale. Godot's `ssao_enabled`.
   *
   * Deliberately a *second* occlusion term next to the one SSGI already produces. SSGI's AO
   * is gathered over `ssgiRadius` — metres — the right scale for "this hall is enclosed"
   * and the wrong one for "this foot is standing on this floor". This pass runs at a radius
   * of centimetres and multiplies on top.
   */
  readonly gtaoEnabled?: boolean;
  /**
   * Occlusion gather radius in world units, a named override. Left out, the radius follows Unreal's rule
   * instead: a fixed reach on the screen (`gtaoReachPx`), so a contact is as wide at any distance.
   */
  readonly gtaoRadius?: number;
  /** Screen reach of the occlusion in pixels at the display height when `gtaoRadius` is not set. Unreal's is 32. */
  readonly gtaoReachPx?: number;
  /** Exponent on the occlusion term: higher is a darker, tighter contact. */
  readonly gtaoScale?: number;
  /** Directions sampled per pixel. Cost is linear in this. */
  readonly gtaoSamples?: number;
  /** Spacing of the samples along a direction: 1 is even, 2 packs them near the pixel, as Unreal's horizon search does. */
  readonly gtaoDistanceExponent?: number;
  /** 0 weighs every sample alike, 1 (the node's default) weighs far samples less. */
  readonly gtaoDistanceFalloff?: number;
  /** Depth difference in world units beyond which a sample is no occluder. */
  readonly gtaoThickness?: number;
  /** The occlusion denoise's reach in pixels (DenoiseNode's 5 when omitted); 0 leaves the occlusion raw. */
  readonly gtaoDenoiseRadius?: number;
  /**
   * The albedo cap of the occlusion's multi-bounce: pale surfaces keep more of the light a crease blocks. Unreal's is
   * 0.5 (`MaxMultibounceAlbedo`); 0 leaves the occlusion as GTAO computed it. Applies where the cache holds the
   * indirect light.
   */
  readonly gtaoMultiBounceAlbedo?: number;
  /**
   * Where the cache holds the indirect light, only that share takes the occlusion (Unreal's AO darkens indirect light
   * only). `false` is the named override: the whole frame takes the occlusion, as an engine without a cache does.
   */
  readonly gtaoIndirectOnly?: boolean;
  /** Fraction of display resolution the occlusion is traced at. */
  readonly gtaoResolutionScale?: number;
  /**
   * The fraction of the frame SSGI actually gathers at. Half by default.
   *
   * `GTAONode` and `SSRNode` both carry a `resolutionScale` of their own; **`SSGINode` does not**,
   * and its `setSize` passes width and height straight into its render target with no factor. So
   * screen-space GI — a low-frequency effect every production renderer gathers at half or quarter
   * res — was the only stage in this chain running at full resolution, and it cost accordingly.
   *
   * Measured on a 46,190-instance forest at 1600x900 on an RTX 2080, with the resolution scaler
   * left on auto so the engine's own verdict is part of the result:
   *
   *                    fps still/walk   scale it settled on   interior median   dead shadow
   *   full res             38.0 / 47.2      0.44  704x396          0.0299          19.19%
   *   off                  60.0 / 60.0      0.61  976x549          0.0987           4.54%
   *   half res             59.8 / 60.0      0.72 1152x648          0.0301          18.58%
   *
   * Half res is better than both: it holds the budget like switching SSGI off, keeps the look
   * within noise of full res, and produces the *sharpest* frame of the three — because the budget
   * it hands back is spent by the scaler on pixels rather than on a gather nobody can see at full
   * rate. Full-res SSGI was not buying quality, it was trading it.
   *
   * Fixed without touching three: `setSize` is public and the pass drives the node through it with
   * the full frame size, so the instance is wrapped to hand it a smaller one. The node's own maths
   * reads the `_resolution` uniform that `setSize` writes, so it stays self-consistent, and the
   * result is sampled by UV rather than by texel — which is what makes the upsample free and is
   * exactly the mechanism `GTAONode` uses internally.
   */
  readonly ssgiResolutionScale?: number;
  /**
   * Contrast-adaptive sharpening (RCAS) over the finished frame.
   *
   * Everything upstream of it blurs: the GI gather is denoised, the reflection is traced at
   * reduced resolution and roughness-blurred. Each is worth its softness on its own and the
   * sum is a frame with no micro-detail left. RCAS is contrast-adaptive, so it puts the
   * edges back without ringing the soft areas.
   */
  readonly sharpenEnabled?: boolean;
  /** RCAS sharpness. **0 is maximum sharpening and 2 is none** — it is a radius, not a gain. */
  readonly sharpenStrength?: number;
  /** Unreal's VignetteIntensity (Scene.cpp default 0.4), the cosine-fourth law. Zero disables it. */
  readonly vignetteAmount?: number;
  /** Glow, streak and ghosts of a light in the lens. Left out, as in a fresh Unreal project, no stage is built. */
  readonly lensFlare?: ILensFlare;
  /** Unreal's default motion blur on the velocity the render chain provisions (harness overlay). */
  readonly motionBlurEnabled?: boolean;
  /**
   * Post-process antialiasing, run last. Godot's `Viewport.screen_space_aa`. Default `"smaa"`.
   *
   * Not optional in practice: the chain renders `pass(scene, camera)` single-sampled, so the moment
   * any stage runs, the renderer's own multisampling no longer reaches the frame and every edge
   * stairsteps — the single loudest "this is a prototype" signal in a frame. It is requested only
   * when some other stage (or a `baseColour`) installs a chain; with nothing installed the renderer
   * draws straight to the canvas with its own MSAA and this would be paying twice.
   */
  readonly screenSpaceAA?: ScreenSpaceAA;
  /**
   * Temporal antialiasing, Unreal's default method (`r.AntiAliasingMethod` 4, temporal super resolution). Default `false`
   * here, and `true` in the `high` and `medium` tiers of `quality.ts`.
   *
   * The engine jitters the camera by a sub-pixel offset every frame, draws each pixel's motion, and blends the frames
   * before it into this one. The `traa` stage resolves the finished frame, after the screen-space stages (occlusion,
   * global illumination, reflections) and ahead of blur, bloom and the grade, so their edges are smoothed with the rest.
   * It replaces `screenSpaceAA` while it runs: Unreal runs one method too. It runs on the owned engine only. On
   * `engine: "threejs"` and on a fallback renderer this option is refused with a reason in the applied report and
   * `screenSpaceAA` stays in charge. Read `debug().temporal` for the live frame, history and jitter.
   */
  readonly temporalAA?: boolean;
  /** Godot's `glow_enabled`. */
  readonly bloomEnabled?: boolean;
  readonly bloomStrength?: number;
  /** How far a bright pixel bleeds, as a fraction of the screen. */
  readonly bloomRadius?: number;
  /** Luminance a pixel must exceed before it blooms at all. */
  readonly bloomThreshold?: number;
  /**
   * Which of this kit's authored stages to run.
   *
   * Separate from the graph below, and not for tidiness: the chain has to know whether anything
   * was requested at all before the scene pass exists — with nothing requested it sets an
   * exposure and returns, and no pass is ever built. So the request is a static decision the kit
   * makes from its own config, and only the graph needs the pass.
   */
  readonly authoredStageNames?: readonly string[];
  /**
   * This kit's own stages, composed after the built-ins.
   *
   * A factory because an authored stage needs the two things only this file can produce: the
   * scene pass's depth texture node, which does not exist until the pass is built, and the
   * resolved tier. It returns the complete graph — including stages left dormant this frame — so
   * that an anchor like `watercolor after kuwahara` keeps naming a stage that exists.
   *
   * Naming specific stages here instead — an `outlineEnabled`, a `kuwaharaRadius` — is what put
   * one kit's look inside the plumbing every kit copies verbatim, which
   * `shared-render-sources.spec.ts` exists to refuse.
   */
  readonly authoredStages?: (context: IWorldEnvironmentStageContext) => readonly ChainStage[];
  /** Quality tier passed to the measured chain; the quality module owns this value. */
  readonly renderChainTier?: ChainTier;
  readonly tonemapMode?: TonemapMode;
  /**
   * The numbers of the `"filmic"` curve, any field of `IFilmicCurve` (slope, toe, shoulder, black clip, white
   * clip, blue correction, expand gamut, glow, red modifier, dither, lutClip). Unreal 5.8.3's project defaults
   * apply to every field left out. Only `tonemapMode: "filmic"` reads it; any other mode with this set throws.
   */
  readonly filmicCurve?: Partial<IFilmicCurve>;
  /**
   * Unreal's colour grade and white balance for `"filmic"`: saturation, contrast, gamma, gain and offset
   * (`[red, green, blue, master]`) for the whole frame and for `shadows`, `midtones` and `highlights`, the
   * luma limits, `whiteTemp` and `whiteTint` in Kelvin and -1 to 1, and `toneCurveAmount`. Left out, the grade
   * is neutral and costs no shader instruction. Only `tonemapMode: "filmic"` reads it.
   */
  readonly colorGrade?: ColorGradeOptions;
  /**
   * Scene-referred exposure: multiplied into the scene pass **before** the tone curve, so
   * the GI gather, reflections and bloom threshold all see the exposed image and the bloom
   * threshold means the same thing at any exposure.
   *
   * `renderer.toneMappingExposure` is live too (measured on three@0.185.1 — see
   * `docs/verification/exposure-ab-2026-08-30.md`), and applies at the same point in the
   * graph, but only when no output node is installed. When every stage here is off, this
   * class falls back to that scalar; when any stage runs, this multiply is the shutter.
   */
  readonly exposure?: number;
  /** Cost opt-in. False retains the direct constant-exposure path. */
  readonly autoExposureEnabled?: boolean;
  /** Unreal's bilateral local exposure on top of the automatic exposure (harness overlay). */
  readonly localExposureEnabled?: boolean;
  /** Unreal's standard bloom in place of the stock bloom stage (harness overlay). */
  readonly unrealBloomEnabled?: boolean;
  /** Editable game policy; disabled application still measures when cost is opted in. */
  readonly exposurePolicy?: Readonly<IExposureSettings>;
}

export interface IWorldEnvironmentTarget {
  /** The directional light godrays are raymarched against. Required only by `godraysEnabled`. */
  readonly godraysLight?: DirectionalLight;
  /**
   * Composes the colour the chain starts from, given the scene pass it renders.
   *
   * The chain builds `pass(scene, camera)` itself, so a game that composes something onto the
   * beauty pass before any stage runs — aerial perspective, read against that pass's own view-Z,
   * is the one in these templates — has nowhere else to put it. The node returned here is the
   * game's; the chain only decides where it is spliced in, which is first, ahead of exposure and
   * every stage.
   */
  readonly baseColour?: (scenePass: ReturnType<typeof pass>) => Node<"vec4">;
  /**
   * The scene's static triangles, for the `ssr` stage: a smooth surface (roughness under the trace's
   * `maxRoughnessToTrace`) then reflects what its ray hits in the scene, as Unreal's Lumen reflections do,
   * not only what the screen drew. Build it after the static scene exists; omit it and the stage marches the screen.
   * @alias Lumen reflections, hit lighting, reflection rays
   */
  readonly reflectionTrace?: TracedReflections;
}

/**
 * What travels down the chain: the composed colour, as TSL's proxied vec4 node — the thing
 * that carries `.mul`, `.add`, `.rgb` and `.r`. Every stage takes one and returns one, so the
 * compiler checks the composition instead of taking a cast's word for it.
 */
type ChainNode = Node<"vec4">;
type ResolutionSubrectView = {
  readonly viewFraction: Vector2;
  readonly halfTexel: Vector2;
};
/**
 * The scene pass's depth texture, as the pass itself types it.
 *
 * Named through `pass()` rather than written out because the addon's return type is the only
 * honest spelling of it, and a hand-written alias here would drift the first time three changes it.
 */
export type DepthTextureNode = ReturnType<ReturnType<typeof pass>["getTextureNode"]>;
type ChainTier = "high" | "medium" | "low" | "off";
type ChainContext = {
  readonly tier: ChainTier;
  readonly resolutionSubrect?: ResolutionSubrectView;
  /**
   * The sampled velocity texture, present only when this chain request provisioned one.
   *
   * Distinct from the accessor TRAANode wants: the chain passes the texture here and installs the
   * accessor on the graph separately, so a stage that handed this node over as the accessor would
   * sample a texture that no fragment stage writes.
   */
  readonly velocityNode?: Node;
};
/**
 * What a kit's `authoredStages` factory is handed. The depth node is the scene pass's, so a
 * stage that reads depth gets the same texture the built-in stages read rather than its own.
 */
export interface IWorldEnvironmentStageContext {
  readonly depthNode: DepthTextureNode;
  readonly tier: ChainTier;
  /** The camera the scene pass renders with, which is the one a temporal stage must jitter. */
  readonly camera: Camera;
}

export type ChainStage = {
  readonly name: string;
  readonly supportsResolutionSubrect?: boolean;
  readonly before?: string;
  readonly after?: string;
  /**
   * This stage reads display-referred colour — tone-mapped and sRGB-encoded — so the chain
   * installs the graph with the renderer's automatic output transform switched off and the stage
   * applies that transform itself (`renderOutput` from `three/tsl`).
   *
   * For effects authored against the picture rather than against light: a `.cube` table, an
   * sRGB-space edge filter. Such a stage runs last and may not declare an anchor, and the chain
   * only hands the renderer its transform back when the stage was actually refused.
   */
  readonly afterOutputTransform?: boolean;
  readonly available?: (context: ChainContext) => boolean | string;
  readonly dispose?: () => void;
  readonly minimumTier?: ChainTier;
  /**
   * A temporal stage's completed rejection measurement. Its shape is the engine's velocity
   * contract, restated here so this file keeps importing nothing, and it is asked once per frame
   * after rendering. A stage that has not built, or has nothing landed yet, answers `undefined` —
   * which the chain reports as absent rather than as zero.
   */
  readonly rejectionMeasurement?: () => { frame: number; rejectionFraction: number } | undefined;
  /** The chain plumbing is stage-agnostic, so it names the node it carries `unknown`. */
  readonly build: (input: unknown, context: ChainContext) => unknown;
};

/**
 * The one seam between the chain's `unknown` and this file's node algebra.
 *
 * What the chain hands a stage is the colour composed so far — the previous stage's return, or
 * the exposed scene pass for the first one — and that is always a `ChainNode`. Saying so once,
 * here, is what lets every stage below be written and *checked* as vec4-in, vec4-out instead of
 * asserting its way through each expression. The wrapper adds no node to the graph.
 */
/**
 * three's `smaa` where no `Image` exists. Its SMAANode builds the area and search lookup textures with
 * `new Image()` from data URIs, so in a worker (a game on `engine: "threejs"` drawing off the page) the
 * stage threw "Image is not defined" and the frame was drawn without antialiasing. There the node gets
 * an unloaded stand-in, which three draws as it draws an image still loading, and each texture takes the
 * decoded ImageBitmap when it arrives. Where `Image` exists this is `smaa` itself.
 */
export function workerSafeSmaa(node: Parameters<typeof smaa>[0]): ReturnType<typeof smaa> {
  if (Reflect.get(globalThis, "Image") !== undefined) return smaa(node);
  Reflect.set(
    globalThis,
    "Image",
    class {
      src = "";
      onload: (() => void) | null = null;
    },
  );
  let effect: ReturnType<typeof smaa>;
  try {
    effect = smaa(node);
  } finally {
    Reflect.deleteProperty(globalThis, "Image");
  }
  for (const key of ["_areaTexture", "_searchTexture"]) {
    const lookup = Reflect.get(effect, key) as Texture | undefined;
    const src = (lookup?.image as { src?: unknown } | undefined)?.src;
    if (lookup === undefined || typeof src !== "string" || src === "") continue;
    void fetch(src)
      .then((response) => response.blob())
      .then((blob) =>
        createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" }),
      )
      .then((bitmap) => {
        lookup.image = bitmap;
        lookup.needsUpdate = true;
      });
  }
  return effect;
}

function stage(definition: {
  readonly name: ChainStage["name"];
  readonly supportsResolutionSubrect?: boolean;
  readonly dispose?: () => void;
  readonly available?: (context: ChainContext) => boolean | string;
  readonly build: (input: ChainNode, context: ChainContext) => ChainNode;
}): ChainStage {
  return {
    ...definition,
    build: (input, context) => definition.build(input as ChainNode, context),
  };
}

/**
 * `three/addons` declares these as raw nodes: `DenoiseNode` for the filter, and the SSGI gather's
 * own `TextureNode` outputs, typed at their channel count rather than as the vec4 the chain reads.
 * Their declarations omit element API (`.mul`, `.rgb`, `.r`) that the proxied node object they
 * hand back at runtime carries — every other stage here is a `ChainNode` on its own, checked by the
 * compiler. This is an assertion and nothing else: no conversion runs, no node is added to the
 * graph, so it cannot move a pixel.
 */
function denoised(node: Node): ChainNode {
  return node as typeof node & ChainNode;
}
type DenoiseFilter = ReturnType<typeof denoise> & {
  gpuStage?: string;
  resolutionScale?: number;
  radius?: { value: number };
  index?: { value: number };
};
/** Sets a denoise radius, or says so when the filter has none: stock three, without the engine's patch. */
function setDenoiseRadius(filter: DenoiseFilter, option: string, value: number): void {
  if (filter.radius) filter.radius.value = value;
  else
    console.warn(
      `TN_DENOISE_RADIUS_UNSUPPORTED: this engine's denoise has no radius; ${option} ${value} is not applied`,
    );
}
type OutputInstallation = { isCurrent(): boolean; dispose(): void };
type ResolutionSubrectTarget = {
  setSize(width: number, height: number, depth?: number): void;
};
type ResolutionSubrectController = {
  readonly active?: boolean;
  readonly view?: ResolutionSubrectView;
  retain(node: ResolutionSubrectTarget, targets: readonly RenderTarget[]): void;
  release(node: ResolutionSubrectTarget): void;
  textureView(texture: Texture): ResolutionSubrectView | undefined;
  dispose(): void;
};
type OutputSetter =
  | ((node: unknown, worldPass?: unknown) => void)
  | ((node: unknown, worldPass?: unknown) => OutputInstallation);

type SampledTexture = TextureNode & {
  setupUV(builder: NodeBuilder, coordinates: Node<"vec2"> | Node<"ivec2">): Node<"vec2">;
};

/** Texels a view-less load may address: the clamp then does nothing. */
const UNCLAMPED_TEXELS = 1 << 16;

/** Cloned neighbourhood samplers retain the same per-texture viewport clamp. */
function bindSubrectSampler(
  node: TextureNode,
  view: ResolutionSubrectController,
  bound: WeakSet<object>,
): void {
  if (bound.has(node)) return;
  bound.add(node);
  const sampled = node as SampledTexture;
  const full = new Vector2(1, 1);
  const zero = new Vector2();
  const fraction = uniform(full).onRenderUpdate(() =>
    view.active ? (view.textureView(node.value)?.viewFraction ?? full) : full,
  );
  const half = uniform(zero).onRenderUpdate(() =>
    view.active ? (view.textureView(node.value)?.halfTexel ?? zero) : zero,
  );
  // The view's texel extent: its fraction of the capacity that the half texel measures.
  const extent = new Vector2();
  const texels = uniform(new Vector2()).onRenderUpdate(() => {
    const retained = view.active ? view.textureView(node.value) : undefined;
    if (retained === undefined) return extent.set(UNCLAMPED_TEXELS, UNCLAMPED_TEXELS);
    const { viewFraction, halfTexel } = retained;
    return extent.set(
      Math.round(viewFraction.x / (2 * halfTexel.x)),
      Math.round(viewFraction.y / (2 * halfTexel.y)),
    );
  });
  const setup = sampled.setupUV;
  sampled.uvNode ??= uv();
  sampled.setupUV = function (builder, coordinates) {
    // three r188 routes integer `load()` texels here too (`TRAANode`'s taps): keep them inside the
    // view's texels rather than scaling them like UVs.
    if (this.sampler === false) {
      // TSL's types give integer vectors no math; float holds every texel index exactly.
      const texel = vec2(coordinates).clamp(vec2(0), texels.sub(1));
      return setup.call(this, builder, ivec2(texel));
    }
    const scaled = vec2(coordinates).mul(fraction);
    return setup.call(this, builder, scaled.clamp(half, fraction.sub(half)));
  };
  const clone = sampled.clone;
  sampled.clone = function () {
    const next = clone.call(this);
    bindSubrectSampler(next, view, bound);
    return next;
  };
}

function bindSubrectTexture(
  node: TextureNode,
  view: ResolutionSubrectController,
  bound: WeakSet<object>,
): void {
  if (Reflect.get(node, "isRTTNode") === true && !bound.has(node)) {
    const rtt = node as TextureNode & {
      width: number | null;
      setSize(w: number, h: number): void;
      renderTarget: RenderTarget;
      updateBefore(frame: unknown): void;
    };
    view.retain(rtt, [rtt.renderTarget]);
    const update = rtt.updateBefore;
    rtt.updateBefore = function (frame) {
      // Stock RTT bypasses setSize during auto-resize; the controller owns it while active.
      this.width = view.active ? 1 : null;
      update.call(this, frame);
    };
  }
  bindSubrectSampler(node, view, bound);
}

export type OutputRenderer = {
  kind: string;
  raw: unknown;
  createResolutionSubrect?: () => ResolutionSubrectController;
  /** The owned engine draws every pass with the renderer's own count, so `samples` goes there. */
  setSampleCount?(samples: number): void;
  /**
   * Installs a node graph directly. Only reached when a `baseColour` is composed and every
   * stage is off: the chain installs nothing for an empty stage list, and dropping the game's
   * own composition on the floor would be the silent no-op this class exists to prevent.
   */
  setOutputNode?: OutputSetter;
  /** Legacy node-only clear. The returned receipt distinguishes same-node reinstalls. */
  clearOutputNode?: (expectedNode?: unknown) => void;
  createRenderChain?: (options: {
    input?: unknown;
    worldPass?: unknown;
    request?: {
      stages?: readonly string[];
      tier?: ChainContext["tier"];
      /**
       * The scene pass that owns the shared velocity output, for a temporal stage to read. Its
       * shape is the engine's velocity contract, restated here so this file keeps importing
       * nothing: `pass(scene, camera)` returns exactly this.
       */
      velocity?: {
        pass?: ReturnType<typeof pass>;
        /** How a host whose scene pass owns the velocity output provides it; the chain's MRT route is the default. */
        provision?: {
          texture(scenePass: ReturnType<typeof pass>): Node;
          attach<T>(node: T, source: unknown): T;
        };
        rejectionMeasurement?: () => { frame: number; rejectionFraction: number } | undefined;
      };
    };
    stages?: readonly ChainStage[];
    resolutionSubrect?: ResolutionSubrectController;
  }) => {
    applied: { dropped: readonly { name: string; reason: string }[]; stages: readonly string[] };
    dispose(): void;
  };
};

/**
 * Builds a Godot-named lighting chain and installs it through the renderer's render chain.
 *
 * Every stage a game turns on reports itself: the chain prints `TN_RENDER_CHAIN` naming
 * each requested stage as applied or refused with a reason that is never blank. A game with
 * GI switched off on a WebGL fallback looks exactly like a game that chose not to use it —
 * unless it reads that line.
 */
type UnsetOptions =
  | "samples"
  | "ssgiDenoiseRadius"
  | "ssgiProbeRays"
  | "ssgiTimedPass"
  | "gtaoRadius"
  | "gtaoDenoiseRadius"
  | "lensFlare";

export class WorldEnvironment {
  // The picked options stay optional: unset, each one keeps the engine's own value.
  readonly #options: Required<Omit<IWorldEnvironmentOptions, UnsetOptions>> &
    Pick<IWorldEnvironmentOptions, UnsetOptions>;
  readonly #ownSamples: number | undefined;

  /**
   * A scene with no options starts from the `high` quality tier, a fresh Unreal 5.8.3 project's look; the tier named by
   * `renderChainTier` ("medium" or "low") starts from that tier instead. An option you give always wins, and an
   * `undefined` one does not count as given.
   */
  constructor(given: IWorldEnvironmentOptions = {}) {
    const tier =
      given.renderChainTier === "medium" || given.renderChainTier === "low"
        ? given.renderChainTier
        : "high";
    const options: IWorldEnvironmentOptions = {
      ...qualityPreset(tier),
      ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)),
    };
    const quality = options.ssgiQuality ?? "medium";
    if (SSGI_QUALITY[quality] === undefined) {
      // Fail closed. A typo'd tier that silently became "medium" is a quality setting
      // nobody can trust afterwards.
      throw new Error(
        `Unknown ssgiQuality '${String(quality)}'. Use one of: ${Object.keys(SSGI_QUALITY).join(", ")}.`,
      );
    }
    const tonemapMode = options.tonemapMode ?? "filmic";
    if (!isRendererToneMapping(tonemapMode)) {
      throw new Error(
        `Unknown tonemapMode '${String(tonemapMode)}'. Use one of: ${RENDERER_TONE_MAPPINGS.join(", ")}.`,
      );
    }
    resolveColorGrade(options.colorGrade);
    if (
      tonemapMode !== "filmic" &&
      (options.filmicCurve !== undefined || options.colorGrade !== undefined)
    ) {
      throw new Error(
        `TN_TONEMAP_OPTIONS_IGNORED: filmicCurve and colorGrade need tonemapMode: "filmic", got '${tonemapMode}'.`,
      );
    }
    const renderChainTier = options.renderChainTier ?? "high";
    if (!isChainTier(renderChainTier)) {
      throw new Error(
        `Unknown render chain tier '${String(renderChainTier)}'. Use high, medium, low, or off.`,
      );
    }
    const finalGatherMethod =
      options.finalGatherMethod ?? (lookDiagnostics.layer >= 7 ? "screenProbeGather" : "none");
    const giVisualize = options.giVisualize ?? lookDiagnostics.giVisualize;
    if (
      giVisualize !== "off" &&
      !(options.ssgiEnabled ?? finalGatherMethod === "screenProbeGather")
    )
      throw new Error(
        `TN_GI_VISUALIZE_NEEDS_GATHER: giVisualize '${giVisualize}' shows a term of the gather, and this chain does not run it.`,
      );
    // The count of the default tier does not move the renderer's own: only one that the caller gave does.
    this.#ownSamples = given.samples;
    this.#options = {
      samples: options.samples,
      // A kit with no stages of its own is the common case, so both default to empty rather
      // than to a branch every call site has to remember.
      authoredStageNames: options.authoredStageNames ?? [],
      authoredStages: options.authoredStages ?? (() => []),
      finalGatherMethod,
      // Harness: Unreal's global illumination enters at ladder layer L7, so the capture's layer decides.
      ssgiEnabled: options.ssgiEnabled ?? finalGatherMethod === "screenProbeGather",
      ssgiQuality: quality,
      ssgiIntensity: options.ssgiIntensity ?? 1,
      ssgiRadius: options.ssgiRadius ?? 4,
      // Harness: Unreal's reflections enter at ladder layer L8, so the capture's layer decides.
      ssrEnabled: options.ssrEnabled ?? lookDiagnostics.layer >= 8,
      ssrMaxDistance: options.ssrMaxDistance ?? 30,
      ssrResolutionScale: options.ssrResolutionScale ?? 1,
      ssrMaxSteps: options.ssrMaxSteps ?? RENDER_CHAIN_TIERS[renderChainTier].ssrMaxSteps,
      denoiseEnabled: options.denoiseEnabled ?? true,
      ssgiDenoiseRadius: options.ssgiDenoiseRadius,
      ssgiScreenProbes: options.ssgiScreenProbes ?? false,
      giVisualize,
      ssgiProbeJitter: options.ssgiProbeJitter ?? 1,
      ssgiProbeRays: options.ssgiProbeRays,
      ssgiProbeDebug: options.ssgiProbeDebug ?? 0,
      ssgiTimedPass: options.ssgiTimedPass,
      giDenoisePasses:
        options.giDenoisePasses ??
        lookDiagnostics.denoisePasses ??
        RENDER_CHAIN_TIERS[renderChainTier].denoiseIterations,
      godraysEnabled: options.godraysEnabled ?? false,
      godraysDensity: options.godraysDensity ?? 0.7,
      godraysFloor: options.godraysFloor ?? 0,
      godraysIntensity: options.godraysIntensity ?? 1,
      godraysSteps: options.godraysSteps ?? 60,
      godraysMaxDensity: options.godraysMaxDensity ?? 0.5,
      gtaoEnabled: options.gtaoEnabled ?? false,
      gtaoRadius: options.gtaoRadius,
      gtaoReachPx: options.gtaoReachPx ?? UNREAL_AO_REACH_PX,
      gtaoScale: options.gtaoScale ?? 1,
      gtaoSamples: options.gtaoSamples ?? 16,
      gtaoDistanceExponent: options.gtaoDistanceExponent ?? 1,
      gtaoDistanceFalloff: options.gtaoDistanceFalloff ?? 1,
      gtaoThickness: options.gtaoThickness ?? 1,
      gtaoDenoiseRadius: options.gtaoDenoiseRadius,
      gtaoResolutionScale: options.gtaoResolutionScale ?? 1,
      gtaoMultiBounceAlbedo: options.gtaoMultiBounceAlbedo ?? UNREAL_AO_MULTIBOUNCE_ALBEDO,
      gtaoIndirectOnly: options.gtaoIndirectOnly ?? true,
      ssgiResolutionScale: options.ssgiResolutionScale ?? 0.5,
      sharpenEnabled: options.sharpenEnabled ?? false,
      sharpenStrength: options.sharpenStrength ?? 0.2,
      vignetteAmount: options.vignetteAmount ?? 0,
      lensFlare: options.lensFlare,
      motionBlurEnabled: options.motionBlurEnabled ?? false,
      screenSpaceAA: options.screenSpaceAA ?? "smaa",
      temporalAA: options.temporalAA ?? false,
      bloomEnabled: options.bloomEnabled ?? true,
      bloomStrength: options.bloomStrength ?? 0.7,
      bloomRadius: options.bloomRadius ?? 0.5,
      bloomThreshold: options.bloomThreshold ?? 0.2,
      renderChainTier,
      tonemapMode,
      filmicCurve: options.filmicCurve ?? {},
      colorGrade: options.colorGrade ?? {},
      exposure: options.exposure ?? 1,
      autoExposureEnabled: options.autoExposureEnabled ?? false,
      localExposureEnabled: options.localExposureEnabled ?? false,
      unrealBloomEnabled: options.unrealBloomEnabled ?? false,
      exposurePolicy: options.exposurePolicy ?? exposureSettings,
    };
  }

  /**
   * Installs the chain. Returns what actually ran — the same applied report the chain
   * printed — so a scene can assert on it instead of scraping the console.
   */
  apply(
    renderer: OutputRenderer,
    scene: Scene,
    camera: Camera,
    target: IWorldEnvironmentTarget = {},
  ): {
    dropped: readonly { name: string; reason: string }[];
    stages: readonly string[];
    dispose?: () => void;
    exposure?: AutoExposureNode;
    /** The engine's live temporal state; present only while `temporalAA` runs. */
    temporalReport?: () => Record<string, unknown>;
  } {
    // The meter is a WebGPU pass: a WebGL fallback keeps the fixed `exposure` and the report says why.
    const exposureRefusal =
      this.#options.autoExposureEnabled && renderer.kind !== "webgpu"
        ? `renderer:${renderer.kind}`
        : undefined;
    const baseOptions =
      exposureRefusal === undefined
        ? this.#options
        : { ...this.#options, autoExposureEnabled: false };
    const raw = renderer.raw as { toneMapping?: number; toneMappingExposure?: number };
    // One writer of `toneMapping` for the whole engine: the curve this game supplies reaches the
    // same library the renderer's own default uses, and a renderer without a node library keeps
    // ACES and reports `TN_TONEMAP` once, here or in the renderer.
    applyRendererToneMapping(raw, baseOptions.tonemapMode, (line) => console.warn(line), {
      curve: {
        ...FILMIC_CURVE,
        ...baseOptions.filmicCurve,
        ...(lookDiagnostics.lutClipOff ? { lutClip: 0 } : {}),
      },
      grade: resolveColorGrade(baseOptions.colorGrade),
    });

    // Temporal AA is the owned engine's: it jitters the camera and blends the frames ahead of every stage. Any other
    // renderer keeps the spatial filter, and the report says why.
    const { ownedEngine } = rendererFacts(renderer);
    const temporalRefusal = !baseOptions.temporalAA
      ? undefined
      : renderer.kind !== "webgpu"
        ? `renderer:${renderer.kind}`
        : ownedEngine
          ? undefined
          : "engine:threejs";
    const temporal = baseOptions.temporalAA && temporalRefusal === undefined;
    // Contact occlusion dims the light that comes from around. The owned engine writes each pixel's indirect diffuse
    // light to its own target, so only that share takes the occlusion and the sun keeps its light, as Unreal's AO
    // (indirect light only) leaves it. Upstream three has no such target, so there the whole frame is dimmed.
    const indirectOcclusion = ownedEngine && baseOptions.gtaoIndirectOnly;
    // Both screen-space stages below darken the frame with an occlusion gathered at the opaque surface's depth, so both
    // must leave the draws composited over it alone (see the MRT's `translucent` output and `translucentFrame`).
    // `TN_TRANSLUCENT=0` or `?tnTranslucent=0` keeps the target off the frame — the occlusion then darkens the sheets
    // over the opaque surface, as it did before the target existed — so one launch can price the pass; a diagnostic,
    // never a look.
    const mrtBudget = fitMrtToDrawBuffers({
      ssgiEnabled: baseOptions.ssgiEnabled,
      ssrEnabled: baseOptions.ssrEnabled,
      gtaoEnabled: baseOptions.gtaoEnabled,
      seesThrough:
        (baseOptions.ssgiEnabled || baseOptions.gtaoEnabled) && translucentTargetWanted(),
      motionBlurEnabled: baseOptions.motionBlurEnabled,
      indirectOcclusion,
      ownedEngine,
      // The owned engine binds its own targets; its limits are not this device's.
      maxOutputs: ownedEngine ? undefined : maxSceneOutputs(raw),
    });
    const seesThrough = mrtBudget.seesThrough;
    const options =
      mrtBudget.dropped.length === 0
        ? baseOptions
        : {
            ...baseOptions,
            ssgiEnabled: mrtBudget.ssgiEnabled,
            ssrEnabled: mrtBudget.ssrEnabled,
            gtaoEnabled: mrtBudget.gtaoEnabled,
          };
    // What the report names beyond the chain's own: why the temporal or MRT stages were refused, and the filter it replaced.
    const reportWith = (
      applied: readonly string[],
      dropped: readonly { name: string; reason: string }[],
    ): { dropped: readonly { name: string; reason: string }[]; stages: readonly string[] } => ({
      stages: applied,
      dropped: [
        ...dropped,
        ...mrtBudget.dropped,
        ...(exposureRefusal === undefined
          ? []
          : [{ name: "autoExposure", reason: exposureRefusal }]),
        ...(temporalRefusal === undefined ? [] : [{ name: "traa", reason: temporalRefusal }]),
        ...(temporal && options.screenSpaceAA !== "disabled"
          ? [{ name: "antialias", reason: "traa resolves the edges" }]
          : []),
      ],
    });

    const requested: string[] = (
      [
        "ssgi",
        "ambientOcclusion",
        "godRays",
        "ssr",
        "motionBlur",
        "sharpen",
        "bloom",
        "lensFlare",
        "vignette",
      ] as const
    ).filter(
      (name) =>
        (name === "ssgi" && options.ssgiEnabled) ||
        (name === "ambientOcclusion" && options.gtaoEnabled) ||
        (name === "godRays" && options.godraysEnabled) ||
        (name === "ssr" && options.ssrEnabled) ||
        (name === "motionBlur" && options.motionBlurEnabled) ||
        (name === "sharpen" && options.sharpenEnabled) ||
        (name === "bloom" && options.bloomEnabled) ||
        (name === "lensFlare" && options.lensFlare !== undefined) ||
        (name === "vignette" && options.vignetteAmount > 0),
    );
    requested.push(...options.authoredStageNames);
    if (temporal && !requested.includes("traa")) requested.push("traa");
    if (
      options.screenSpaceAA !== "disabled" &&
      !temporal &&
      (requested.length > 0 || target.baseColour !== undefined)
    )
      requested.push("antialias");

    // With no stage running there is no node graph to install — the renderer's own
    // tone-mapping path renders the frame, and the exposure scalar is live there (measured:
    // `docs/verification/exposure-ab-2026-08-30.md`). With any stage running, exposure is
    // applied as a multiply on the scene pass instead: scene-referred, so every downstream
    // stage sees the exposed image and the bloom threshold means the same thing at any
    // exposure. Both land at the same point in the graph — before the tone curve.
    if (
      requested.length === 0 &&
      target.baseColour === undefined &&
      !options.autoExposureEnabled &&
      !options.localExposureEnabled
    ) {
      raw.toneMappingExposure = options.exposure;
      const report = reportWith([], []);
      this.#reportApplied(report.stages, report.dropped);
      const forget = publishDirectRenderChainReport(
        renderer,
        options.renderChainTier,
        report.dropped as IRenderChainDroppedStage[],
      );
      return { ...report, dispose: forget };
    }
    if (requested.length === 0 && renderer.kind !== "webgpu") {
      const report = reportWith([], [{ name: "baseColour", reason: `renderer:${renderer.kind}` }]);
      this.#reportApplied(report.stages, report.dropped);
      return report;
    }
    const resolutionSubrectRefusal =
      target.baseColour !== undefined
        ? { name: "baseColour", reason: "custom base colour sampling is not supported" }
        : options.autoExposureEnabled
          ? { name: "autoExposure", reason: "automatic exposure sampling is not supported" }
          : undefined;
    if (resolutionSubrectRefusal !== undefined)
      console.info(
        `TN_RESOLUTION_SUBRECT ${JSON.stringify({ applied: [], refused: [resolutionSubrectRefusal] })}`,
      );
    raw.toneMappingExposure = 1;
    if (this.#ownSamples !== undefined) renderer.setSampleCount?.(this.#ownSamples > 1 ? 4 : 1);

    // The engine counts the frames its temporal pass has resolved, so a graph that never reached it reads `active: false`.
    const temporalReport = temporal
      ? (): Record<string, unknown> => ({
          method: "traa",
          ...(renderer.raw as { info?: { engine?: { temporal?: object } } }).info?.engine?.temporal,
        })
      : undefined;
    // Upstream three has no scene-wide translucent target, so each material writes its own: its output, premultiplied
    // by its alpha, and nothing at all from an opaque material (whose alpha is 1). The owned engine draws the
    // transparent draws into the target itself (renderer.cpp, planAux), so it declares no output for it.
    const translucentMaterial = (): Node<"vec4"> =>
      vec4(output.rgb.mul(diffuseColor.a), diffuseColor.a).mul(
        diffuseColor.a.lessThan(0.999).select(float(1), float(0)),
      );
    const scenePass = pass(scene, camera, { samples: options.samples });
    const resolutionSubrect =
      requested.length === 0 || resolutionSubrectRefusal !== undefined
        ? undefined
        : renderer.createResolutionSubrect?.();
    resolutionSubrect?.retain(scenePass, [scenePass.renderTarget]);
    const boundSamplers = new WeakSet<object>();
    const sample = (node: TextureNode): void => {
      if (resolutionSubrect) bindSubrectTexture(node, resolutionSubrect, boundSamplers);
    };
    // Normals come from the multi-render-target alongside the colour. SSGI can derive them
    // from depth alone, but the derived normal is flat across a triangle, which shows up as
    // faceted bounce on exactly the smooth surfaces GI is bought for. Metalness and
    // roughness ride along only when an active stage consumes them.
    if (options.ssgiEnabled || options.ssrEnabled || options.gtaoEnabled) {
      // The normal target uses the material blend mode. Its alpha is zero, so a transparent card
      // keeps the opaque normal beneath it. GTAO then does not darken a square behind the card.
      // The albedo target is what turns the gathered light into reflected light (the receiver's own colour).
      const sceneMrt = mrt({
        output,
        normal: vec4(normalView, 0),
        ...(options.ssrEnabled || options.ssgiEnabled || (options.gtaoEnabled && indirectOcclusion)
          ? { metalness }
          : {}),
        ...(options.ssrEnabled ? { roughness } : {}),
        ...(options.ssgiEnabled || (options.gtaoEnabled && indirectOcclusion)
          ? { diffuseColor }
          : {}),
        // AO leaves emission alone: an emitter's underside stays its own radiance (Unreal's AO is indirect only).
        ...(options.gtaoEnabled || options.ssgiEnabled ? { emissive } : {}),
        // The occlusion and the gather belong to the opaque surface. A translucent draw composites over it after the
        // opaque pass, so a sheet over an occluded corner took the corner's occlusion with it (a waterfall showed the
        // cliff's stripes). This target carries what those draws composited, and the two composites below add it back
        // instead of darkening it, as they already do for `emissive`. Upstream three writes it from each material's
        // own output; the owned engine draws those draws into it while the graph reads it (renderer.cpp, planAux).
        ...(seesThrough && !ownedEngine ? { translucent: translucentMaterial() } : {}),
      });
      sceneMrt.setBlendMode("normal", new BlendMode(MaterialBlending));
      if (seesThrough && !ownedEngine)
        sceneMrt.setBlendMode("translucent", new BlendMode(MaterialBlending));
      scenePass.setMRT(sceneMrt);
    }
    // Requested lazily, and this is not a micro-optimisation. **Asking a pass for `normal`,
    // `metalness` or `roughness` is what creates the extra render target.** A tier that runs none
    // of the stages needing them — the mobile look is bloom and the tone curve — must not ask, or
    // the pass carries a colour target no fragment shader writes and WebGPU refuses the pipeline:
    // *"Color target has no corresponding fragment stage output but writeMask … is not zero.
    // While validating targets[1]"*. The frame then comes out **black** while the chain still
    // reports every stage as applied, which is the worst shape a failure can take here.
    const nodes = new Map<string, ReturnType<typeof scenePass.getTextureNode>>();
    const textureNode = (name: string): ReturnType<typeof scenePass.getTextureNode> => {
      const cached = nodes.get(name);
      if (cached !== undefined) return cached;
      const node = scenePass.getTextureNode(name);
      sample(node);
      nodes.set(name, node);
      return node;
    };
    const depth = (): ReturnType<typeof scenePass.getTextureNode> => textureNode("depth");
    const normal = (): ReturnType<typeof scenePass.getTextureNode> => textureNode("normal");
    const metal = (): ReturnType<typeof scenePass.getTextureNode> => textureNode("metalness");
    const rough = (): ReturnType<typeof scenePass.getTextureNode> => textureNode("roughness");
    const albedo = (): ReturnType<typeof scenePass.getTextureNode> => textureNode("diffuseColor");
    // Every stage here is perspective-camera maths — view-space reconstruction from depth,
    // and a projection matrix inverse. The scene's camera is the one the pass rendered with.
    const view = camera as PerspectiveCamera;

    const base = target.baseColour?.(scenePass) ?? scenePass.getTextureNode("output");
    const colour = convertToTexture(base);
    sample(colour);
    const exposure = options.autoExposureEnabled
      ? new AutoExposureNode(colour, options.exposurePolicy, options.exposure)
      : undefined;
    // The startup's first-frame seam reads this install's meter, and only while the install lives.
    const forgetExposure = publishStartupExposure(raw as object, exposure);
    // Harness: Unreal's local exposure (ladder layer L9). It acts on the exposed frame, so with the meter
    // off it measures against the fixed exposure, as Unreal's does with r.DefaultFeature.AutoExposure 0.
    const localExposure = options.localExposureEnabled
      ? new LocalExposureNode(colour, exposure?.exposureNode ?? float(options.exposure))
      : undefined;
    // The frame's exposure multiplier. Every chain stage reads pre-exposed light, as Lumen's passes do.
    const gain = exposure === undefined ? float(options.exposure) : exposure.exposureNode;
    const frameGain = localExposure === undefined ? gain : gain.mul(localExposure.gainNode);
    const exposed = applyExposure(colour, frameGain);
    // What the transparent draws composited over the frame, in the frame's own units: scene-referred, so it takes the
    // exposure multiplier the emitted radiance takes. The occlusion darkens the opaque surface only, and this part is
    // added back instead (the `emissive` restore's twin). A frame that runs neither stage never asks for it.
    const translucentFrame: Node<"vec3"> = seesThrough
      ? textureNode("translucent").rgb.mul(gain)
      : vec3(0);
    let released = false;
    const releaseGraph = (): void => {
      if (released) return;
      released = true;
      forgetExposure();
      exposure?.dispose();
      localExposure?.dispose();
      // Only a newly created RTT is ours. A PassNode converts to a borrowed PassTextureNode;
      // supplied TextureNodes/RTTs belong to the caller even when their resources are shared.
      if (colour !== base && Reflect.get(colour, "isRTTNode") === true) {
        const owned = colour as typeof colour & {
          renderTarget: { dispose(): void };
          _quadMesh: { material: { dispose(): void } };
        };
        owned.renderTarget.dispose();
        owned._quadMesh.material.dispose();
      }
      resolutionSubrect?.dispose();
      scenePass.dispose();
    };
    const subrectTexture = (input: ChainNode): ReturnType<typeof convertToTexture> => {
      const texture = convertToTexture(input);
      sample(texture);
      return texture;
    };
    // `singlePass` is the engine patch's name for three r187's filter, which the owned engine also runs:
    // r188's own filter darkens every crease. The owned engine reads `ssgiInput` there and
    // ignores the rest; stock three ignores both.
    const screenDenoise = (node: ChainNode | TextureNode, ssgiInput?: 1 | 2): DenoiseFilter => {
      const guides = { depth: depth(), normal: normal(), camera: view, singlePass: true };
      return denoise(node, {
        ...guides,
        ...(ssgiInput === undefined ? {} : { ssgiInput }),
      } as Parameters<typeof denoise>[1]) as DenoiseFilter;
    };
    const giFilter = (node: ChainNode, pass: number, ssgiInput?: 1 | 2): ChainNode => {
      const filter = screenDenoise(node, ssgiInput);
      if (filter.index) filter.index.value = pass;
      // The owned engine filters at the gather's extent and reports its time with the SSGI stage.
      filter.resolutionScale = options.ssgiResolutionScale;
      if (options.ssgiTimedPass === undefined || options.ssgiTimedPass === "denoise")
        filter.gpuStage = "SSGI";
      return denoised(filter);
    };
    const giDenoise = (node: ChainNode | Node<"float"> | Node<"vec3">): ChainNode => {
      let result = denoised(node);
      if (!options.denoiseEnabled) return result;
      for (let pass = 0; pass < options.giDenoisePasses; pass += 1) result = giFilter(result, pass);
      return result;
    };
    const giFields = (gi: ReturnType<typeof ssgi>, canPack: boolean) => {
      if (
        canPack &&
        gi.aoIntensity?.value === 1 &&
        options.denoiseEnabled &&
        options.giDenoisePasses >= 2 &&
        options.ssgiDenoiseRadius === undefined
      ) {
        // The owned gather packs ray-hit share into alpha. With unit AO intensity the
        // first pass turns it into occlusion. Later filters carry that scalar in alpha.
        let indirect = giFilter(denoised(gi.getGINode()), 0, 2);
        for (let pass = 1; pass < options.giDenoisePasses; pass += 1)
          indirect = giFilter(indirect, pass, 1);
        return { occlusion: indirect.a, indirect };
      }
      const occlusion = giDenoise(gi.getAONode()).r;
      const indirect = giDenoise(gi.getGINode());
      if (options.denoiseEnabled && options.ssgiDenoiseRadius !== undefined)
        setDenoiseRadius(indirect as DenoiseFilter, "ssgiDenoiseRadius", options.ssgiDenoiseRadius);
      return { occlusion, indirect };
    };

    let releaseBloom = (): void => {};
    let releaseAo = (): void => {};
    let contactOcclusion: Node | undefined;
    let releaseAa = (): void => {};
    const stages: ChainStage[] = [
      stage({
        name: "ssgi",
        build: (input) => {
          // The gather reads the lit frame at each ray's hit, so the frame is materialised once and reused.
          const base = convertToTexture(input);
          const wasmEngine = rendererFacts(renderer).ownedEngine;
          // Harness: on the owned engine the gather also answers for the tier below it (the world-space cache), so
          // a ray that hits returns `hit - cache` and the two never add the same light twice (Lumen's tiering,
          // Engine/Source/Runtime/Renderer/Private/Lumen/LumenScreenProbeGather.cpp).
          // The cache holds scene light and the gather reads the exposed frame: the fallback takes the same gain,
          // or every hit returns far less than the miss it replaces and the frame goes black.
          const cache = wasmEngine ? cacheFallback(view) : undefined;
          const fallback =
            cache === undefined
              ? undefined
              : (position: Node<"vec3">, normal: Node<"vec3">) => cache(position, normal).mul(gain);
          const gi = (ssgi as (...args: unknown[]) => ReturnType<typeof ssgi>)(
            base,
            depth(),
            normal(),
            wasmEngine
              ? {
                  camera: view,
                  fallback,
                  ...(options.ssgiScreenProbes
                    ? {
                        probes: {
                          downsampleFactor: 16,
                          viewport: drawingBufferSize(renderer),
                          ...(options.ssgiProbeRays === undefined
                            ? {}
                            : { tracingOctahedronResolution: options.ssgiProbeRays }),
                          ...(options.ssgiTimedPass === undefined
                            ? {}
                            : {
                                timedPass:
                                  options.ssgiTimedPass === "denoise"
                                    ? null
                                    : options.ssgiTimedPass,
                              }),
                        },
                      }
                    : {}),
                }
              : view,
          );
          const tier = SSGI_QUALITY[options.ssgiQuality];
          const probeUniforms = gi as {
            probeJitter?: { value: number };
            probeDebug?: { value: number };
          };
          if (probeUniforms.probeJitter) probeUniforms.probeJitter.value = options.ssgiProbeJitter;
          if (probeUniforms.probeDebug) probeUniforms.probeDebug.value = options.ssgiProbeDebug;
          gi.sliceCount.value = tier.sliceCount;
          gi.stepCount.value = tier.stepCount;
          gi.radius.value = options.ssgiRadius;
          // Gather at a fraction of the frame. See `ssgiResolutionScale` above for why this is a
          // wrapper rather than a property: the node has no scale of its own on upstream three, and
          // `setSize` is the public seam the pass drives it through. The owned engine's node has a
          // `resolutionScale` of its own.
          const ssgiScale = options.ssgiResolutionScale;
          const sizedGi = gi as {
            setSize?: (width: number, height: number) => void;
            resolutionScale?: number;
          };
          if (wasmEngine) sizedGi.resolutionScale = ssgiScale;
          const fullGiSize = sizedGi.setSize?.bind(gi);
          if (!wasmEngine && ssgiScale > 0 && ssgiScale < 1 && fullGiSize !== undefined) {
            sizedGi.setSize = (width: number, height: number): void => {
              fullGiSize(
                Math.max(1, Math.round(width * ssgiScale)),
                Math.max(1, Math.round(height * ssgiScale)),
              );
            };
          }

          // SSGI writes two targets: AO in a single-channel `RedFormat` texture, and the GI
          // term in an RGB one. Multiplying the beauty pass by the whole AO vec4 therefore
          // zeroes green and blue and the entire scene renders monochrome red — take `.r`
          // for the scalar and `.rgb` for the colour.
          //
          // The gathered light is incident radiance (E / pi). The surface returns it times its own
          // albedo, which the scene pass writes as the `diffuseColor` target, and a metal returns none
          // of it as diffuse. `ssgiIntensity` is the game's dial on that term.
          // Both engines answer the occlusion from their own gather, and both are denoised: the gather traces a few
          // rays a pixel, so an undenoised occlusion reads as a speckle rather than a shadowed corner.
          const { occlusion, indirect } = giFields(gi, wasmEngine && cache === undefined);
          const reflected = albedo()
            .rgb.mul(float(1).sub(metal().r))
            .mul(indirect.rgb)
            .mul(options.ssgiIntensity);
          // The gather's own AO leaves emission alone too (see the GTAO stage), and a translucent draw's own colour
          // is in the same position: the gather answered for the surface behind it.
          const emitted = textureNode("emissive").rgb.mul(gain).add(translucentFrame);
          // The contact term multiplied the frame before this stage ran, and the correction below is the one
          // part of the light that frame never carried: it takes the same factor, or a hit darker than the
          // cache subtracts more than the frame still holds and a lit floor under a sphere clips to black.
          const correction =
            contactOcclusion === undefined
              ? reflected
              : reflected.mul(contactOcclusion as Node<"float">);
          const beauty = base
            .mul(vec4(occlusion, occlusion, occlusion, 1))
            .add(vec4(correction.add(emitted.mul(float(1).sub(occlusion))), 0));
          if (options.giVisualize === "off") return beauty;
          // The bounce light alone: the surface's albedo times what the cache holds at the pixel and what the gather
          // added to it. The frame's own copy of the cache term sits in the material, so it is read again here.
          const at = uv();
          const cached = cache?.(
            getViewPosition(at, depth().sample(at).r, uniform(view.projectionMatrixInverse)),
            normal().sample(at).rgb.normalize(),
          );
          const bounce = (
            cached === undefined ? indirect.rgb : cached.mul(gain).add(indirect.rgb)
          ).mul(options.ssgiIntensity);
          const indirectDiffuse = albedo().rgb.mul(float(1).sub(metal().r)).mul(bounce);
          return new GIVisualize({ mode: options.giVisualize, beauty, indirectDiffuse }).node;
        },
      }),
      stage({
        name: "ambientOcclusion",
        supportsResolutionSubrect: true,
        dispose: () => {
          releaseAo();
          releaseAo = () => {};
        },
        build: (input) => {
          // The reach form occludes indirect light only, so a frame that cannot tell its indirect share apart (upstream
          // three with no baked world cache) cannot run it: the whole-frame multiply it would fall back to darkens the sun.
          const refusal = aoRefusal({
            reach: options.gtaoRadius === undefined,
            indirectOnly: options.gtaoIndirectOnly,
            // The preset's own declaration covers the frame whose bake has not finished when the chain is built:
            // the gather's fallback reads the cache at render time, and the registration is the other signal.
            hasIndirect:
              ownedEngine ||
              options.finalGatherMethod !== "none" ||
              giCache.irradiance !== undefined,
          });
          if (refusal !== undefined) throw new Error(refusal);
          // GTAO rebuilds the normal from the depth, so it agrees with the depth's facets. The pass's
          // smooth vertex normal against a faceted depth (a 32-sided capsule) read as one dark stripe per facet and a
          // stair-step band under the cap; the denoiser, GTAO scale and radius did not change them.
          const aoDepth = subrectTexture(depth());
          let reconstructedNormal: { sample: (at: Node<"vec2">) => Node<"vec3"> } | null = null;
          if (!ownedEngine) {
            const extent = new Vector2(1, 1);
            // The pass viewport is the active pixel extent, including for multisampled depth.
            const activeSize = uniform(extent).onRenderUpdate(() =>
              extent.set(scenePass.renderTarget.viewport.z, scenePass.renderTarget.viewport.w),
            );
            const inverseProjection = uniform(view.projectionMatrixInverse);
            // Reconstruct through TextureNode samplers: Three's raw depth path bypasses retained clamps and misqueries MSAA dimensions.
            reconstructedNormal = {
              sample: Fn(([at]: [Node<"vec2">]) => {
                const size = activeSize.toVar();
                const pixel = at.mul(size).floor().add(0.5).div(size);
                const tap = (x: number, y: number) =>
                  aoDepth.sample(pixel.add(vec2(x, y).div(size))).r.toVar();
                const c = tap(0, 0);
                const l2 = tap(-2, 0);
                const l1 = tap(-1, 0);
                const r1 = tap(1, 0);
                const r2 = tap(2, 0);
                const b2 = tap(0, 2);
                const b1 = tap(0, 1);
                const t1 = tap(0, -1);
                const t2 = tap(0, -2);
                const dl = l1.mul(2).sub(l2).sub(c).abs();
                const dr = r1.mul(2).sub(r2).sub(c).abs();
                const db = b1.mul(2).sub(b2).sub(c).abs();
                const dt = t1.mul(2).sub(t2).sub(c).abs();
                const center = getViewPosition(at, c, inverseProjection).toVar();
                const position = (x: number, y: number, z: Node<"float">) =>
                  getViewPosition(at.add(vec2(x, y).div(size)), z, inverseProjection);
                const dx = dl
                  .lessThan(dr)
                  .select(center.sub(position(-1, 0, l1)), position(1, 0, r1).sub(center));
                const dy = db
                  .lessThan(dt)
                  .select(center.sub(position(0, 1, b1)), position(0, -1, t1).sub(center));
                return cross(dx, dy).normalize();
              }),
            };
          }
          const contact = ao(aoDepth, reconstructedNormal as never, view);
          if (options.gtaoRadius !== undefined) {
            contact.radius.value = options.gtaoRadius;
          } else {
            // Unreal's reach is on the screen (see aoReach.ts). The owned engine's GTAO takes it as `reachPx`, in
            // pixels of the occlusion target; upstream three's GTAONode has no such uniform, so that engine needs
            // a world radius and refuses the default.
            const owned = contact as { reachPx?: { value: number } };
            if (owned.reachPx === undefined)
              throw new Error(
                "TN_AO_REACH_UNSUPPORTED: this engine's GTAO has no screen reach; set gtaoRadius (metres)",
              );
            owned.reachPx.value = options.gtaoReachPx * options.gtaoResolutionScale;
          }
          contact.scale.value = options.gtaoScale;
          contact.samples.value = options.gtaoSamples;
          contact.distanceExponent.value = options.gtaoDistanceExponent;
          contact.distanceFallOff.value = options.gtaoDistanceFalloff;
          contact.thickness.value = options.gtaoThickness;
          contact.resolutionScale = options.gtaoResolutionScale;
          const retained = contact as typeof contact & {
            setSize(w: number, h: number): void;
            _aoRenderTarget: RenderTarget;
          };
          resolutionSubrect?.retain(retained, [retained._aoRenderTarget]);
          sample(contact.getTextureNode());
          let filterTexture:
            | (ReturnType<typeof convertToTexture> & {
                setResolutionScale(scale: number): void;
                renderTarget: RenderTarget;
                _quadMesh: { material: { dispose(): void } };
              })
            | undefined;
          releaseAo = () => {
            if (filterTexture) {
              resolutionSubrect?.release(filterTexture);
              filterTexture.renderTarget.dispose();
              filterTexture._quadMesh.material.dispose();
              filterTexture = undefined;
            }
            contactOcclusion = undefined;
            resolutionSubrect?.release(retained);
            contact.dispose();
          };
          // `RedFormat`, like SSGI's AO target: `.r` is the whole occlusion term, and
          // multiplying by the vec4 would zero green and blue and render the scene red.
          // Applied before SSGI by the chain's canonical order; composing it after the GI
          // combine instead darkens crevices the gather re-lit — that is a look choice, and
          // this file is where you make it.
          //
          // Denoised with the same depth-aware filter as the GI gather: GTAO's interleaved
          // sampling otherwise reads as a speckled halo around every contact — around feet on a
          // plain floor most of all — which is exactly the "not smooth" a player notices first.
          const filter =
            options.denoiseEnabled && options.gtaoDenoiseRadius !== 0
              ? screenDenoise(contact.getTextureNode())
              : undefined;
          if (filter && resolutionSubrect && !ownedEngine && !("_resolution" in filter)) {
            // Stock three's filter maps texels over the whole target, so a subrect would misplace the occlusion. The
            // chain reads this after the build, reports the refusal and resizes the targets instead.
            const own = stages.find((entry) => entry.name === "ambientOcclusion");
            if (own) Object.assign(own, { supportsResolutionSubrect: false });
          }
          if (filter && options.gtaoDenoiseRadius !== undefined)
            setDenoiseRadius(filter, "gtaoDenoiseRadius", options.gtaoDenoiseRadius);
          // Filtered at the AO resolution, as Unreal's GTAO spatial filter reads the AO texture at its own size (UE
          // 5.8.3: Engine/Shaders/Private/PostProcessAmbientOcclusion.usf:1600-1602). The owned engine runs the filter
          // as its own pass and sizes it by this; upstream three filters inline and ignores it.
          if (filter)
            (filter as typeof filter & { resolutionScale: number }).resolutionScale =
              options.gtaoResolutionScale;
          if (filter && resolutionSubrect && "_resolution" in filter) {
            const denoiser = filter as typeof filter & {
              textureNode: TextureNode;
              _resolution: { value: Vector2 };
              updateBefore(): void;
            };
            const update = denoiser.updateBefore;
            denoiser.updateBefore = function () {
              update.call(this);
              const fraction = resolutionSubrect.active
                ? resolutionSubrect.textureView(this.textureNode.value)?.viewFraction
                : undefined;
              if (fraction) this._resolution.value.multiply(fraction);
            };
          }
          if (filter && !ownedEngine && options.gtaoResolutionScale < 1) {
            // Upstream Denoise is inline: materialise it at the authored AO extent before the composite.
            filterTexture = convertToTexture(denoised(filter)) as NonNullable<typeof filterTexture>;
            filterTexture.setResolutionScale(options.gtaoResolutionScale);
            filterTexture.updateBeforeType = NodeUpdateType.FRAME;
            sample(filterTexture);
          }
          const occlusion = filterTexture ?? (filter ? denoised(filter) : contact);
          // The factor the indirect diffuse light keeps: the occlusion through multi-bounce for the pixel's own albedo
          // (the diffuse colour target already has the metal's share removed), per channel. The fit is a cubic of the
          // occlusion with linear coefficients of the capped albedo (Jimenez et al. 2016, as Unreal's composite).
          const bounce = (): Node<"vec3"> => {
            const base = min(
              albedo().rgb.mul(float(1).sub(metal().r)),
              options.gtaoMultiBounceAlbedo,
            );
            const [a, b, c] = [
              AO_MULTIBOUNCE_FIT.a,
              AO_MULTIBOUNCE_FIT.b,
              AO_MULTIBOUNCE_FIT.c,
            ].map(([slope, offset]) => base.mul(slope).add(offset)) as [
              Node<"vec3">,
              Node<"vec3">,
              Node<"vec3">,
            ];
            const x = occlusion.r;
            return max(vec3(x), a.mul(x).add(b).mul(x).add(c).mul(x));
          };
          const keeps =
            indirectOcclusion && options.gtaoMultiBounceAlbedo > 0 ? bounce() : undefined;
          contactOcclusion = keeps ?? occlusion.r;
          // Emission is radiance a surface gives off, not light it receives: AO keeps it, as Unreal's AO darkens only
          // indirect light. The emitted part passes at full weight; the rest takes the occlusion. A translucent draw's
          // own colour is in the same position: the occlusion was gathered for the surface behind it.
          // The chain reads exposed light, so the emitted radiance takes the frame's gain too.
          const emitted = textureNode("emissive").rgb.mul(gain).add(translucentFrame);
          // Scale the colour only: `input.mul(occlusion.r)` scales alpha too, which darkens the frame a second time.
          const composited = input
            .mul(vec4(occlusion.r, occlusion.r, occlusion.r, 1))
            .add(vec4(emitted.mul(float(1).sub(occlusion.r)), 0));
          if (!indirectOcclusion) return composited;
          // The indirect diffuse light the materials added, from the engine's own target (hemisphere, ambient,
          // environment and baked irradiance, never a direct light), in the frame's units. Only it takes the
          // occlusion, as Unreal's composite multiplies only the indirect term by the AO (UE 5.8.3:
          // Engine/Shaders/Private/DiffuseIndirectComposite.usf:195). An unlit draw and the sky add none, so
          // they keep their colour. The result is never darker than the whole-frame multiply.
          const indirect = textureNode("indirectDiffuse").rgb.mul(frameGain);
          // Only the opaque part of the frame carries that indirect light: a draw composited over it did not receive it.
          const opaque = input.rgb.sub(translucentFrame);
          return vec4(
            max(
              opaque.sub(indirect.mul(float(1).sub(keeps ?? occlusion.r))).add(translucentFrame),
              composited.rgb,
            ),
            input.a,
          );
        },
      }),
      stage({
        name: "godRays",
        available: () => {
          // Godrays are raymarched against the light's shadow map: the shaft is the volume
          // the shadow map reports as lit. A light that casts no shadow yields a black pass,
          // which would read as "godrays are on and do nothing" — so refuse it by name.
          const light = target.godraysLight;
          if (light === undefined) return "godraysEnabled is true but no godraysLight was passed";
          if (light.castShadow !== true)
            return `light '${light.name || "sun"}' does not cast shadows`;
          // `castShadow` is a request, not a result: three allocates the shadow map on the first
          // render that needs it, and `GodraysNode` reads `shadow.map.depthTexture` while the
          // graph is built. Without this check that read throws inside TSL, the chain build
          // fails, and *every* stage is lost — the frame comes back ungraded with no SSGI, no
          // SSR and no tonemap, which looks like a scene problem rather than a missing map.
          // Refusing by name keeps the rest of the chain, which is this stage list's contract.
          if (light.shadow?.map == null)
            return `light '${light.name || "sun"}' has no shadow map yet: set renderer.shadowMap.enabled on the raw renderer (ctx.renderer.raw), and build the chain after the first frame has rendered`;
          return true;
        },
        build: (input) => {
          const light = target.godraysLight as DirectionalLight;
          const shafts = godrays(depth(), view, light);
          shafts.density.value = options.godraysDensity;
          shafts.maxDensity.value = options.godraysMaxDensity;
          shafts.raymarchSteps.value = options.godraysSteps;
          // The pass jitters its samples with interleaved noise; at low step counts the
          // noise renders as a regular lattice over every hazy pixel. The bilateral
          // denoiser built for the GI gather smooths exactly that — high-frequency,
          // depth-coherent — and the shaft edges survive because they sit on geometry
          // silhouettes the depth term owns. Denoise before the floor: the floor's
          // subtraction amplifies relative noise on near-floor values.
          let shaft: ChainNode = convertToTexture(shafts);
          if (options.denoiseEnabled) shaft = denoised(screenDenoise(shaft));
          // Floor, then scale, then tint. The floor is what turns this from a whole-frame
          // brightener into a shaft renderer; the tint by the light's own colour is what
          // stops a warm sun throwing a white beam.
          const cleaned = shaft.rgb.sub(options.godraysFloor).max(0).mul(options.godraysIntensity);
          return input.add(cleaned.mul(color(light.color)));
        },
      }),
      stage({
        name: "ssr",
        build: (input) => {
          // Three defaults that together make SSR silently do nothing on a real scene, all
          // fixed here and each worth stating:
          //   maxDistance    defaults to 1 world unit — a ray that dies after a metre
          //   reflectNonMetals  defaults to false, so a polished *stone* floor never reflects
          //   roughnessNode  null means every surface is treated as a perfect mirror
          // `normal`, not `normal.xyz`. SSR calls `.sample()` on this node, so it needs the
          // whole TextureNode; a swizzle produces a plain vec3 and the pass dies at shader
          // build. `@types/three` declares the parameter as `Node<"vec3">`, which is what
          // makes the swizzle look correct — the types are wrong here and the runtime is
          // right. Both `colorNode` and `normalNode` are `.sample()`d inside the pass, so
          // the composed input must be materialised ONCE and that texture reused on both
          // sides of the add: passing the unmaterialised node to the pass while adding the
          // reflections onto a second copy builds two parallel graphs, and the frame comes
          // out as the bare background colour.
          const base = convertToTexture(input);
          // A registered trace (`reflectionTrace`) finds the hit among the scene's triangles, so a ray that leaves
          // the frame, or reaches the far side of an object, hits the right surface. It replaces the screen march.
          const trace = target.reflectionTrace ?? reflectionTrace.current;
          if (trace !== undefined) {
            const traced = tracedReflections({
              trace,
              camera: view,
              ...(target.godraysLight === undefined ? {} : { sun: target.godraysLight }),
              ...(reflectionTrace.lamps === undefined ? {} : { lamps: reflectionTrace.lamps }),
              // ponytail: read once per chain build; a game that rebakes its sky at run time keeps the old light until the next build.
              skyIrradiance: skyAmbientCube(scene.environment, scene.environmentIntensity),
              base,
              depth: depth(),
              normal: normal(),
              metalness: metal(),
              roughness: rough(),
              ...(options.ssgiEnabled ? { albedo: albedo() } : {}),
              gain,
              resolutionScale: options.ssrResolutionScale,
            });
            return base.add(traced.mul(trace.weight(rough().g)));
          }
          // Level 0: three's march samples the normal inside its loop, and FXC (D3D12) cannot compile an
          // implicit-gradient sample in a dynamic loop ("X3511: unable to unroll loop"). The target has no mips.
          const reflections = ssr(
            base,
            depth(),
            normal().level(float(0)) as ReturnType<typeof normal> & Parameters<typeof ssr>[2],
            {
              camera: view,
              metalnessNode: metal().r,
              roughnessNode: rough().g,
              reflectNonMetals: true,
            },
          );
          reflections.maxDistance.value = options.ssrMaxDistance;
          reflections.resolutionScale = options.ssrResolutionScale;
          // `maxSteps` is the core three patch's step cap; `@types/three` does not declare it. An
          // engine whose SSR has no cap keeps the reflections, runs the march uncapped and says so.
          const stepCap = (reflections as { maxSteps?: { value: number } }).maxSteps;
          if (stepCap) stepCap.value = options.ssrMaxSteps;
          else
            console.warn(
              `TN_SSR_STEP_CAP_UNSUPPORTED: this engine's SSR has no maxSteps; ssrMaxSteps ${options.ssrMaxSteps} is not applied`,
            );
          // Unreal traces no ray for a surface at or above the roughness cut-off below. An SSR that can skip those pixels
          // (`maxRoughness`) does; the weight below is 0 there either way, so the frame does not change.
          const roughnessGate = (reflections as { maxRoughness?: { value: number } }).maxRoughness;
          if (roughnessGate) roughnessGate.value = REFLECTION_CUTOFF;
          // Unreal traces reflections only for surfaces smoother than a roughness cut-off and fades
          // the trace out over the last stretch: cut-off 0.4 (Engine/Source/Runtime/Engine/Private/
          // Scene.cpp:658), fade 0.1 (Renderer/Private/Lumen/LumenReflections.cpp:129). Above it the
          // captured sky is the reflection, so a rough floor never shows traced speckle.
          const traced = float(1).sub(
            smoothstep(REFLECTION_CUTOFF - REFLECTION_FADE, REFLECTION_CUTOFF, rough().g),
          );
          if (ownedEngine) return base.add(reflections.mul(traced));
          // The owned march weights its reflections by metalness and by 1 - cos² of the view angle, as three r187 did.
          // three r188 returns the light alone, for a material to weight, so the composite does it here.
          const incident = view.isPerspectiveCamera
            ? getViewPosition(uv(), float(0.5), uniform(view.projectionMatrixInverse)).normalize()
            : vec3(0, 0, -1);
          // A background with no mesh clears the normal to zero, and normalize(0) is NaN.
          const surface = normal().xyz;
          const facing = incident.dot(surface.div(surface.length().max(1e-4)));
          const weight = metal().r.mul(float(1).sub(facing.mul(facing)));
          return base.add(vec4(reflections.rgb.mul(weight).mul(traced), 0));
        },
      }),
      stage({
        name: "traa",
        build: (input, chain) => {
          // The chain places this stage after the screen-space stages and ahead of blur, bloom and the grade, which is
          // where Unreal resolves too. The engine reads the scene's depth and velocity itself: they are the names
          // the effect takes, and `depth()` here is that attachment. The input must be a texture the graph drew.
          if (chain.velocityNode === undefined)
            throw new Error(
              "Temporal AA requires the scene pass velocity; it is provisioned per request.",
            );
          return traa(convertToTexture(input), depth(), chain.velocityNode as TextureNode, view);
        },
      }),
      stage({
        name: "motionBlur",
        supportsResolutionSubrect: true,
        // The owned engine draws the velocity for its temporal pass and for nothing else.
        available: () =>
          !ownedEngine || temporal
            ? true
            : "temporalAA is off: the owned engine draws velocity for the temporal pass",
        build: (input, chain) => {
          // The chain provisions the velocity output after `available` runs and before `build`,
          // so only `build` can tell whether it got one.
          if (chain.velocityNode === undefined)
            throw new Error(
              "Motion blur requires the scene pass velocity; it is provisioned per request.",
            );
          const colour = subrectTexture(input);
          const velocity = chain.velocityNode as TextureNode;
          sample(velocity);
          return motionBlur(colour, velocity);
        },
      }),
      stage({
        name: "sharpen",
        build: (input) => {
          // Last of the image stages but one, because RCAS is defined on the finished
          // picture: it looks at the contrast around a pixel and sharpens in proportion to
          // it, so running it before bloom would sharpen edges that bloom then spreads
          // back out. The third argument keeps the node from materialising its own render
          // target; the chain's graph is fused instead.
          return sharpen(convertToTexture(input), options.sharpenStrength, false);
        },
      }),
      stage({
        name: "bloom",
        supportsResolutionSubrect: true,
        dispose: () => {
          releaseBloom();
          releaseBloom = () => {};
        },
        build: (input) => {
          const texture = subrectTexture(input);
          // Reuse the materialized texture when no subrect remapping is active so vignette + Karis squeeze
          // sample the existing RTT instead of re-evaluating the upstream SSR composite.
          const colour = resolutionSubrect ? input : texture;
          // Harness: Unreal's sum-of-Gaussians bloom instead of three's thresholded mip chain.
          const unreal = options.unrealBloomEnabled ? new UnrealBloomNode(texture) : undefined;
          const effect =
            unreal ??
            bloom(texture, options.bloomStrength, options.bloomRadius, options.bloomThreshold);
          if (resolutionSubrect && unreal === undefined) {
            // quality-allow: this branch only runs for stock bloom (`unreal === undefined`), but `effect` is typed as the union with UnrealBloomNode
            const retained = effect as unknown as {
              setSize(w: number, h: number): void;
              setup(builder: NodeBuilder): unknown;
              getResolutionScale(): number;
              _separableBlurMaterials: { invSize: { value: Vector2 } }[];
              _renderTargetBright: RenderTarget;
              _renderTargetsHorizontal: RenderTarget[];
              _renderTargetsVertical: RenderTarget[];
              _textureOutput: TextureNode;
              _textureNodeBright: TextureNode;
              _textureNodeBlur0: TextureNode;
              _textureNodeBlur1: TextureNode;
              _textureNodeBlur2: TextureNode;
              _textureNodeBlur3: TextureNode;
              _textureNodeBlur4: TextureNode;
              _getSeparableBlurMaterial(
                builder: NodeBuilder,
                radius: number,
              ): { colorTexture: TextureNode };
            };
            // Stock bloom floors its last mip to zero on small views; clamp both target and texel size.
            retained.setSize = function (width, height) {
              let x = Math.max(1, Math.floor(width * this.getResolutionScale()));
              let y = Math.max(1, Math.floor(height * this.getResolutionScale()));
              this._renderTargetBright.setSize(x, y);
              for (const [index, horizontal] of this._renderTargetsHorizontal.entries()) {
                horizontal.setSize(x, y);
                this._renderTargetsVertical[index]?.setSize(x, y);
                this._separableBlurMaterials[index]?.invSize.value.set(1 / x, 1 / y);
                x = Math.max(1, Math.floor(x / 2));
                y = Math.max(1, Math.floor(y / 2));
              }
            };
            const setup = retained.setup;
            retained.setup = function (builder) {
              const result = setup.call(this, builder);
              resolutionSubrect.retain(retained, [
                retained._renderTargetBright,
                ...retained._renderTargetsHorizontal,
                ...retained._renderTargetsVertical,
              ]);
              return result;
            };
            for (const node of [
              retained._textureNodeBright,
              retained._textureNodeBlur0,
              retained._textureNodeBlur1,
              retained._textureNodeBlur2,
              retained._textureNodeBlur3,
              retained._textureNodeBlur4,
              retained._textureOutput,
            ])
              sample(node);
            const material = retained._getSeparableBlurMaterial;
            retained._getSeparableBlurMaterial = function (builder, radius) {
              const result = material.call(this, builder, radius);
              sample(result.colorTexture);
              return result;
            };
          }
          releaseBloom = () => {
            resolutionSubrect?.release(effect as typeof effect & ResolutionSubrectTarget);
            effect.dispose();
            // convertToTexture may return its input. Only the newly allocated RTT is ours.
            const scratch = texture as typeof texture & {
              isRTTNode?: boolean;
              renderTarget: { dispose(): void };
              _quadMesh: { material: { dispose(): void } };
            };
            if (texture !== input && scratch.isRTTNode === true) {
              resolutionSubrect?.release(texture as ResolutionSubrectTarget);
              scratch.renderTarget.dispose();
              scratch._quadMesh.material.dispose();
            }
          };
          return unreal === undefined
            ? colour.add(effect)
            : vec4(colour.rgb.add(unreal.bloomNode), colour.a);
        },
      }),
      {
        name: "lensFlare",
        after: "bloom",
        supportsResolutionSubrect: true,
        build: (input) => {
          const picture = input as ChainNode;
          if (options.lensFlare === undefined) return picture;
          const reversed = (raw as { reversedDepthBuffer?: boolean }).reversedDepthBuffer === true;
          const light = lensFlareLight(options.lensFlare, camera, depth(), colour, reversed);
          return vec4(picture.rgb.add(light), picture.a);
        },
      },
      stage({
        name: "vignette",
        supportsResolutionSubrect: true,
        build: (input) => {
          const colour = input;
          return vec4(colour.rgb.mul(vignetteMask(options.vignetteAmount)), colour.a);
        },
      }),
      {
        // Last, after every built-in: antialiasing is defined on the finished picture, and any
        // stage after it would put the stairsteps back.
        name: "antialias",
        after: "gradualBackground",
        supportsResolutionSubrect: true,
        dispose: () => {
          releaseAa();
          releaseAa = () => {};
        },
        build: (input) => {
          const colour = input as ChainNode;
          // SMAA and FXAA find edges by local contrast and expect display-range colour, but this is
          // the linear HDR frame before the tone curve — a sun-lit edge at 20 against sky at 3
          // would blend into a bright halo. The reversible Karis weighting squeezes it into [0, 1)
          // for the filter and expands it back afterwards, so edges resolve without the halo.
          const peak = max(colour.r, max(colour.g, colour.b));
          // The weight is the colour's only. Alpha stays as drawn: squeezed with the colour, it came back as 1 / (peak + 1)
          // over the 1e-4 floor below, so any pixel above 1e4 (a sun glint on chrome reaches 5e4) left the stage translucent.
          const squeezed = lookDiagnostics.aaAlphaSqueezed
            ? colour.div(peak.add(1))
            : vec4(colour.rgb.div(peak.add(1)), colour.a);
          const texture = convertToTexture(squeezed);
          sample(texture);
          const effect = options.screenSpaceAA === "fxaa" ? fxaa(texture) : workerSafeSmaa(texture);
          if (resolutionSubrect && options.screenSpaceAA !== "fxaa") {
            const retained = effect as typeof effect & {
              setSize(w: number, h: number): void;
              _renderTargetEdges: RenderTarget;
              _renderTargetWeights: RenderTarget;
              _renderTargetBlend: RenderTarget;
              _edgesTextureUniform: TextureNode;
              _weightsTextureUniform: TextureNode;
              _textureNode: TextureNode;
            };
            resolutionSubrect.retain(retained, [
              retained._renderTargetEdges,
              retained._renderTargetWeights,
              retained._renderTargetBlend,
            ]);
            for (const node of [
              retained._edgesTextureUniform,
              retained._weightsTextureUniform,
              retained._textureNode,
            ])
              sample(node);
          } else if (resolutionSubrect) {
            const filter = effect as typeof effect & {
              updateBefore(): void;
              _invSize: { value: Vector2 };
            };
            const update = filter.updateBefore;
            filter.updateBefore = function () {
              update.call(this);
              const fraction = resolutionSubrect.active
                ? resolutionSubrect.textureView(texture.value)?.viewFraction
                : undefined;
              if (fraction) this._invSize.value.divide(fraction);
            };
          }
          releaseAa = () => {
            resolutionSubrect?.release(effect as typeof effect & ResolutionSubrectTarget);
            effect.dispose();
            if (Reflect.get(texture, "isRTTNode") === true) {
              resolutionSubrect?.release(texture as typeof texture & ResolutionSubrectTarget);
              const owned = texture as typeof texture & {
                renderTarget: RenderTarget;
                _quadMesh: { material: { dispose(): void } };
              };
              owned.renderTarget.dispose();
              owned._quadMesh.material.dispose();
            }
          };
          const filtered = effect as typeof effect & ChainNode;
          const back = max(filtered.r, max(filtered.g, filtered.b));
          const floor = float(1).sub(back).max(1e-4);
          return lookDiagnostics.aaAlphaSqueezed
            ? filtered.div(floor)
            : vec4(filtered.rgb.div(floor), filtered.a);
        },
      },
    ];

    // The kit's own stages, composed after the built-ins. The factory is called with the two
    // things only this file can produce — the scene pass's depth texture and the resolved tier —
    // and returns the complete authored graph plus the subset to run.
    // A kit stage named in `authoredStageNames` replaces the built-in of its name (the starter's `traa` kit is the
    // three.js path to the built-in `traa`); one that is not named stays out, so the chain sees each name once.
    const authored = options.authoredStages({
      depthNode: depth(),
      tier: options.renderChainTier,
      camera,
    });
    const named = (name: string): boolean => options.authoredStageNames.includes(name);
    const replaced = new Set(authored.filter((a) => named(a.name)).map((a) => a.name));
    const builtIn = stages.filter((s) => !replaced.has(s.name));
    stages.length = 0;
    stages.push(
      ...builtIn,
      ...authored.filter((a) => named(a.name) || !builtIn.some((s) => s.name === a.name)),
    );

    // A composed base colour with every stage off still has to reach the frame. The chain
    // installs nothing for an empty stage list, so this is the one path that goes direct.
    if (requested.length === 0) {
      if (renderer.setOutputNode === undefined || renderer.clearOutputNode === undefined) {
        releaseGraph();
        throw new Error("Output node installation and ownership-aware disposal are required.");
      }
      let installation: OutputInstallation | undefined;
      try {
        const returned = renderer.setOutputNode(exposed, scenePass);
        installation =
          returned &&
          typeof returned.isCurrent === "function" &&
          typeof returned.dispose === "function"
            ? returned
            : undefined;
      } catch (error) {
        releaseGraph();
        throw error;
      }
      const direct = reportWith([], []);
      this.#reportApplied(direct.stages, direct.dropped);
      const forget = publishDirectRenderChainReport(
        renderer,
        options.renderChainTier,
        direct.dropped as IRenderChainDroppedStage[],
      );
      return {
        exposure,
        ...direct,
        temporalReport,
        dispose: () => {
          if (released) return;
          forget();
          if (installation) installation.dispose();
          // Legacy adapters returning void retain node-only, not installation-level safety.
          else renderer.clearOutputNode?.(exposed);
          releaseGraph();
        },
      };
    }

    if (renderer.createRenderChain === undefined) throw new Error("RenderChain is unavailable.");
    // One stage owns the measurement, so the chain is asked for the one that published a callback
    // rather than every stage in turn. A stage that dropped keeps answering `undefined`.
    const rejectionMeasurement = stages.find(
      (entry) => entry.rejectionMeasurement !== undefined,
    )?.rejectionMeasurement;
    const chain = renderer.createRenderChain({
      input: exposed,
      request: {
        stages: requested,
        tier: options.renderChainTier,
        // Asked for on every chain and paid for only when a temporal stage is named: the chain
        // provisions nothing while no requested stage needs velocity.
        velocity: {
          pass: scenePass,
          // The owned engine's scene pass names the velocity its temporal pass draws. No MRT carries it.
          ...(ownedEngine
            ? {
                provision: {
                  texture: (velocityPass: typeof scenePass) =>
                    velocityPass.getTextureNode("velocity"),
                  attach: <T>(node: T): T => node,
                },
              }
            : {}),
          ...(rejectionMeasurement === undefined ? {} : { rejectionMeasurement }),
        },
      },
      stages,
      resolutionSubrect,
      worldPass: scenePass,
    });
    const chained = reportWith(chain.applied.stages, chain.applied.dropped);
    this.#reportApplied(chained.stages, chained.dropped);
    return {
      exposure,
      ...chained,
      temporalReport,
      dispose: () => {
        if (released) return;
        chain.dispose();
        releaseGraph();
      },
    };
  }

  /**
   * Prints `TN_WORLD_ENVIRONMENT`: every stage this class can run, named as applied or refused
   * **with a reason that is never blank**, plus the tone curve and exposure that framed them.
   *
   * The chain prints its own line for the stages it installed, and it prints nothing at all when
   * nothing was requested — which is exactly the case where a reader most needs to know that GI
   * is off because this file says so rather than because a node silently no-op'd. This line is
   * emitted every run, including the run where every stage is off.
   */
  #reportApplied(
    applied: readonly string[],
    dropped: readonly { name: string; reason: string }[],
  ): void {
    const options = this.#options;
    const off: Record<string, string> = {
      ambientOcclusion: "gtaoEnabled is false",
      antialias: 'screenSpaceAA is "disabled", or no other stage installed a chain',
      bloom: "bloomEnabled is false",
      godRays: "godraysEnabled is false",
      motionBlur: "motionBlurEnabled is false",
      sharpen: "sharpenEnabled is false",
      temporalAA: "temporalAA is false",
      ssgi: "ssgiEnabled is false",
      ssr: "ssrEnabled is false",
      lensFlare: "lensFlare is not set",
      vignette: "vignetteAmount is 0",
      kuwahara: "kuwaharaEnabled is false",
      outline: "outlineEnabled is false",
      watercolor: "watercolorEnabled is false",
    };
    const stages = Object.keys(off)
      .sort()
      .map((name) => {
        if (applied.includes(name)) return { applied: true, name };
        const refused = dropped.find((entry) => entry.name === name);
        return { applied: false, name, reason: refused?.reason ?? off[name] };
      });
    console.info(
      `TN_WORLD_ENVIRONMENT:${JSON.stringify({
        denoise: options.denoiseEnabled,
        exposure: options.exposure,
        finalGatherMethod: options.finalGatherMethod,
        localExposure: options.localExposureEnabled,
        marker: "TN_WORLD_ENVIRONMENT",
        screenSpaceAA: options.screenSpaceAA,
        temporalAA: options.temporalAA,
        ssgiQuality: options.ssgiQuality,
        ssgiResolutionScale: options.ssgiResolutionScale,
        ssrMaxSteps: options.ssrMaxSteps,
        stages,
        tonemapMode: options.tonemapMode,
        unrealBloom: options.unrealBloomEnabled,
      })}`,
    );
  }
}

/** The drawing buffer in pixels. The engine answers `{ width, height }` from a target that returns what it is given. */
function drawingBufferSize(renderer: OutputRenderer): { width: number; height: number } {
  const size = (
    renderer.raw as {
      getDrawingBufferSize(target: unknown): {
        width?: number;
        height?: number;
        x?: number;
        y?: number;
      };
    }
  ).getDrawingBufferSize({ set: (width: number, height: number) => ({ width, height }) });
  return { width: size.width ?? size.x ?? 0, height: size.height ?? size.y ?? 0 };
}

function isChainTier(value: unknown): value is ChainTier {
  return value === "high" || value === "medium" || value === "low" || value === "off";
}
