import {
  BRDF_Lambert,
  Fn,
  If,
  Loop,
  abs,
  attribute,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  diffuseColor,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  int,
  length,
  max,
  min,
  mix,
  mod,
  normalView,
  normalViewGeometry,
  normalize,
  output,
  positionGeometry,
  positionView,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sqrt,
  step,
  struct,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
// Generated for you. An editable dermal skin material: pre-integrated d'Eon diffusion from a
// 129×65 LUT, a dual-lobe GGX + oil/lip coating, clamped 0..32 mm backlight transmission,
// peach-fuzz sheen, rest-space triplanar LEAN micro-normals with a zoom-out fetch skip,
// 8-tap golden-angle chromatic shadow scatter, 3D body variation from the dermis array, eleven
// diagnostic inspection views and a plain PBR low-tier fallback. Every colour, width and gain is
// a named option on this call; the look stays yours. Tonemapping and exposure stay with the kit's
// WorldEnvironment (Unreal 5.8.3 filmic curve and metered auto exposure).
import {
  Color,
  type ColorRepresentation,
  type DepthTexture,
  type Light,
  type Matrix4,
  MeshPhysicalNodeMaterial,
  type Texture,
  Vector2,
} from "three/webgpu";
import type { Node } from "three/webgpu";

/** The eleven diagnostic inspection views, indexed 0..10 on the `view` uniform. */
export const SKIN_DIAGNOSTIC_VIEWS = [
  "Shaded",
  "Albedo",
  "Roughness",
  "Oil",
  "Curvature",
  "Thickness",
  "Scattering",
  "Specular",
  "Normals",
  "Micro relief",
  "Detail fade",
] as const;

/** One diagnostic view name. */
export type SkinDiagnosticView = (typeof SKIN_DIAGNOSTIC_VIEWS)[number];

/** Quality tier: `full` builds the dermal graph, `low` the plain PBR fallback for mobile GPUs. */
export type SkinQualityTier = "full" | "low";

/** A geometry-free optics input, used when the mesh carries no packed `skinOptics` attribute. */
export interface ISkinOpticsOverride {
  /** Rest-space curvature in inverse millimetres, 0..1.5. */
  readonly curvature: number;
  /** Tissue thickness in millimetres, 0..32. */
  readonly thicknessMm: number;
}

/**
 * Chromatic key-tintosecond shadow source for the 8-tap golden-angle scatter: a world-to-shadow
 * matrix and a comparison depth map. Leave it off to skip the extra sampler and taps entirely.
 */
export interface ISkinKeyShadow {
  /** The directional light the scatter applies to; other lights keep their sharp shadows. */
  readonly light?: Light;
  /** World-space matrix mapping a position to shadow UV and compare depth in 0..1. */
  readonly matrix: Matrix4;
  /** Depth map carrying a compare function, sampled with `texture(map, uv).compare(z)`. */
  readonly map: DepthTexture;
  /** Depth bias subtracted from every shadow compare (positive = toward the light, fewer acne hits). @default 0.0002 */
  readonly bias?: number;
  /** Strength of the penumbra tint, 0..1. @default 1 */
  readonly intensity?: number;
}

/** Every knob the dermal material reads. An omitted option keeps the default named beside it. */
export interface ISkinMaterialOptions {
  /** Swatch colour the spectral gain multiplies. @default "#d9a481" */
  readonly color?: ColorRepresentation;
  /** Linear RGB spectral gain from the skin data package's `spectralGain`. @default [1, 1, 1] */
  readonly spectralGain?: readonly [number, number, number];
  /** Base GGX roughness before micro widening. @default 0.52 */
  readonly roughness?: number;
  /** Refractive index controlling dielectric Fresnel. @default 1.42 */
  readonly ior?: number;
  /** Skin weight: 0 disables every dermal term. @default 1 */
  readonly weight?: number;
  /** Oil lobe weight on the base surface. @default 0.28 */
  readonly oil?: number;
  /** Oil gloss: narrows the second GGX lobe. @default 0.45 */
  readonly gloss?: number;
  /** Sweat amount that sharpens the oil lobe and lowers its roughness. @default 0 */
  readonly sweat?: number;
  /** Lip coating weight, 0..1: a smoother, glossier third lobe. @default 0 */
  readonly lipCoating?: number;
  /** Lip coating roughness. @default 0.32 */
  readonly lipRoughness?: number;
  /** Blend weight of the pre-integrated diffusion profile on direct light. @default 0.78 */
  readonly scattering?: number;
  /** Scales all six diffusion widths together. @default 1 */
  readonly diffusionScale?: number;
  /** Per-channel diffusion spread (red, green, blue). @default [1, 1, 1] */
  readonly spread?: readonly [number, number, number];
  /** Backlight transmission strength. @default 0.48 */
  readonly transmission?: number;
  /** Backlight penetration length in millimetres. @default 4 */
  readonly penetrationMm?: number;
  /** Forward-scatter concentration toward the light source. @default 0.45 */
  readonly forwardScatter?: number;
  /** Shadow-diffusion strength for the chromatic key penumbra. @default 0.42 */
  readonly shadowDiffusion?: number;
  /** Peach-fuzz sheen weight along grazing angles. @default 0.22 */
  readonly fuzz?: number;
  /** Pore pattern scale in rest space. @default 1 */
  readonly poreScale?: number;
  /** Micro-relief depth: 0 skips all micro fetches. @default 0.65 */
  readonly poreDepth?: number;
  /** Broad pigment-patch strength below the neck. @default 0 */
  readonly patchTone?: number;
  /** Uneven flush strength below the neck. @default 0 */
  readonly patchFlush?: number;
  /** Broadest pigment patch spacing in millimetres. @default 8 */
  readonly patchSizeMm?: number;
  /** Repeatable patch seed. @default 0 */
  readonly patchSeed?: number;
  /**
   * Silhouette specular antialiasing: base specular fades over the last pixel's worth of N·V before
   * the silhouette, the coverage a thin rim really has, so a strong back light on a finger edge
   * cannot light single pixels. Scales the band width; 0 is the opt-out. @default 1
   */
  readonly silhouetteSpecularAA?: number;
  /** Diagnostic inspection mode, 0 Shaded .. 10 Detail fade. @default 0 */
  readonly view?: number;
  /** `full` builds the dermal graph; `low` returns the plain PBR fallback. @default "full" */
  readonly tier?: SkinQualityTier;
  /** The 129×65 RGBA16F diffusion LUT. Without it direct light stays Lambertian. @default null */
  readonly diffusionLut?: Texture | null;
  /** The 1024² LEAN micro-normal map (RG slopes, B cavity, A second moment). @default null */
  readonly microNormal?: Texture | null;
  /** The 3-layer 384² dermis array whose layer 2 is the body-variation volume. @default null */
  readonly dermis?: Texture | null;
  /** Optional key-tintosecond shadow source. @default null */
  readonly keyShadow?: ISkinKeyShadow | null;
  /** Fixed vertex optics instead of the mesh's packed `skinOptics` attribute. @default null */
  readonly optics?: ISkinOpticsOverride | null;
}

/** The material plus the live inspection uniform and the selected tier. */
export interface IDermalSkinMaterial {
  readonly material: MeshPhysicalNodeMaterial;
  /** Mutable diagnostic view uniform: 0 Shaded .. 10 Detail fade. */
  readonly view: { value: number };
  readonly tier: SkinQualityTier;
}

/** Named defaults applied when an option is omitted. */
export const DERMAL_SKIN_DEFAULTS = {
  color: "#d9a481",
  spectralGain: [1, 1, 1] as readonly [number, number, number],
  roughness: 0.52,
  ior: 1.42,
  weight: 1,
  oil: 0.28,
  gloss: 0.45,
  sweat: 0,
  lipCoating: 0,
  lipRoughness: 0.32,
  scattering: 0.78,
  diffusionScale: 1,
  spread: [1, 1, 1] as readonly [number, number, number],
  transmission: 0.48,
  penetrationMm: 4,
  forwardScatter: 0.45,
  shadowDiffusion: 0.42,
  fuzz: 0.22,
  poreScale: 1,
  poreDepth: 0.65,
  patchTone: 0,
  patchFlush: 0,
  patchSizeMm: 8,
  patchSeed: 0,
  silhouetteSpecularAA: 1,
  view: 0,
  tier: "full" as SkinQualityTier,
} as const;

const MICRO_BIAS = 128 / 255;
const MICRO_VARIANCE = 0.00865;
const GOLDEN_ANGLE = 2.399963;
const BACKLIGHT_TINT = [0.86, 0.46, 0.32] as const;
const BACKLIGHT_ABSORPTION = [1, 2.45, 3.65] as const;
// Widest N·V band the silhouette fade may cover, so a broad grazing surface keeps its rim light.
const SILHOUETTE_BAND_MAX = 0.2;
/** Largest thickness the exponential is evaluated at, in millimetres (MSAA-safe clamp). */
export const SKIN_THICKNESS_CAP_MM = 32;

interface IMicroReliefNode {
  get(name: "slope"): Node<"vec3">;
  get(name: "cavity" | "variance" | "fade"): Node<"float">;
}

// A struct return lets one shared Fn emit the three triplanar fetches once for the normal, the
// roughness widening and the detail-fade diagnostic view.
const microSample = struct({ slope: "vec3", cavity: "float", variance: "float", fade: "float" });

interface IDirectInput {
  readonly lightDirection: Node<"vec3">;
  readonly lightColor: Node<"vec3">;
  readonly lightNode?: {
    readonly light?: unknown;
    readonly baseColorNode?: Node<"vec3"> | null;
  };
  readonly reflectedLight: {
    readonly directDiffuse: Node<"vec3"> & { addAssign(value: Node): void };
    readonly directSpecular: Node<"vec3"> & { addAssign(value: Node): void };
  };
}

interface ILightingModel {
  direct(input: IDirectInput, builder: unknown): void;
}

interface IDermisArrayNode {
  depth(layer: Node<"int">): { rgb: Node<"vec3"> };
}

interface ICompareTextureNode {
  compare(depth: Node<"float">): Node<"float">;
}

function smoothstepNumber(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * CPU mirror of the shader's backlight transmission term. The 0..32 mm clamp and guarded
 * denominator are the same arithmetic the TSL graph emits, so a degenerate MSAA sample at the
 * silhouette (thickness outside the interval) cannot produce a NaN.
 *
 * @situation check the backlight transmission formula on the CPU across 0..32 mm thickness
 * @example const [r, g, b] = dermalBacklightTransmission(4, 4, 1, 0.45, -1);
 */
export function dermalBacklightTransmission(
  thicknessMm: number,
  penetrationMm: number,
  back: number,
  forward: number,
  cosLightView: number,
): readonly [number, number, number] {
  const thickness = Math.min(SKIN_THICKNESS_CAP_MM, Math.max(0, thicknessMm));
  const depth = thickness / Math.max(0.0001, penetrationMm * (0.62 + 0.38 * Math.max(0, back)));
  const phase = 1 + (Math.max(0, -cosLightView) ** 4 - 1) * Math.min(1, Math.max(0, forward));
  const fade = 1 - smoothstepNumber(19, 31, thickness);
  const scale = Math.max(0, back) * phase * fade;
  return [
    BACKLIGHT_TINT[0] * Math.exp(-BACKLIGHT_ABSORPTION[0] * depth) * scale,
    BACKLIGHT_TINT[1] * Math.exp(-BACKLIGHT_ABSORPTION[1] * depth) * scale,
    BACKLIGHT_TINT[2] * Math.exp(-BACKLIGHT_ABSORPTION[2] * depth) * scale,
  ];
}

/**
 * CPU mirror of the shader's silhouette specular antialiasing. At grazing view the GGX lobe peaks
 * where N·V reaches 0 under a light from behind, a band thinner than a pixel on a thin finger, so
 * without supersampling it lights isolated silhouette pixels. The base specular weight is a
 * smoothstep over 1.5 × the pixel's N·V change (capped at N·V 0.2): the band's real coverage.
 *
 * @situation check how much base specular a silhouette pixel keeps before tuning the rim look
 * @example const weight = dermalSilhouetteSpecular(0.004, 0.02); // ~0.05 on a finger rim pixel
 */
export function dermalSilhouetteSpecular(
  nDotV: number,
  nDotVPerPixel: number,
  scale: number = DERMAL_SKIN_DEFAULTS.silhouetteSpecularAA,
): number {
  if (scale <= 0) return 1;
  const band = Math.min(SILHOUETTE_BAND_MAX, Math.max(1e-4, Math.abs(nDotVPerPixel) * 1.5 * scale));
  return smoothstepNumber(0, band, nDotV);
}

type Vec3 = readonly [number, number, number];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/**
 * CPU mirror of the shader's micro-normal perturbation (Mikkelsen surface gradient): the normal
 * moves against the screen-space height gradient, `n - (hx·(dy×n) + hy·(n×dx)) / ((dx×dy)·n)`, so
 * a pore (height falling into it) reads as a dent. A degenerate footprint keeps the normal.
 *
 * @situation check the direction the pore relief tilts a skin normal before editing the micro relief
 * @example const n = dermalMicroNormal([0, 0, 1], [1, 0, 0], [0, 1, 0], 0.1, 0); // tilts toward -x
 */
export function dermalMicroNormal(
  normal: Vec3,
  viewDx: Vec3,
  viewDy: Vec3,
  heightDx: number,
  heightDy: number,
): Vec3 {
  const area = cross3(viewDx, viewDy).reduce((sum, value, i) => sum + value * (normal[i] ?? 0), 0);
  const safe = Math.abs(area) > 1e-12 ? area : 1e-12;
  const a = cross3(viewDy, normal);
  const b = cross3(normal, viewDx);
  const n = normal.map(
    (value, i) => value - ((a[i] ?? 0) * heightDx + (b[i] ?? 0) * heightDy) / safe,
  );
  const length = Math.hypot(...n) || 1;
  return [(n[0] ?? 0) / length, (n[1] ?? 0) / length, (n[2] ?? 0) / length];
}

/** The diffuse LUT lookup: cosine on x, sqrt-scaled per-channel curvature on y. */
function sampleDiffusionProfile(
  lut: Texture,
  cosine: Node<"float">,
  scatter: Node<"vec3">,
): Node<"vec3"> {
  const y = sqrt(clamp(scatter.div(1.5), 0, 1))
    .mul(64)
    .add(0.5)
    .div(65);
  const x = cosine.mul(64).add(64.5).div(129);
  const r = texture(lut, vec2(x, y.x)).r;
  const g = texture(lut, vec2(x, y.y)).g;
  const b = texture(lut, vec2(x, y.z)).b;
  return vec3(r, g, b) as Node<"vec3">;
}

/**
 * Rest-space triplanar LEAN micro-normals: three gradient fetches across the rest-space axes,
 * weighted by the squared projection of the deformed surface, returning the perturbed slope in
 * rest axes, the cavity and the Toksvig second-moment variance. Past a 1.2 mm footprint the fade
 * reaches zero and the whole fetch block is skipped while the exact roughness widening stays.
 */
function createMicroRelief(microNormal: Texture, scale: number, amount: number): Node {
  return Fn(() => {
    const rest = positionGeometry;
    const dx = dFdx(rest);
    const dy = dFdy(rest);
    const footprint = max(length(dx), length(dy)).div(scale);
    const fade = float(1).sub(smoothstep(0.00038, 0.0012, footprint));
    const slope = vec3(0).toVar();
    const cavity = float(0).toVar();
    const variance = float(MICRO_VARIANCE * amount * amount).toVar();
    If(fade.greaterThan(0).and(float(amount).greaterThan(0)), () => {
      const weights = abs(cross(dx, dy)).toVar();
      weights.assign(weights.div(max(weights.x, max(weights.y, weights.z)).max(1e-16)));
      weights.assign(weights.mul(weights));
      weights.assign(weights.mul(weights));
      weights.assign(weights.div(max(weights.x.add(weights.y).add(weights.z), 1e-6)));
      const frequency = float(1 / (0.0512 * scale));
      const uv3 = rest.mul(frequency);
      const dux = dx.mul(frequency);
      const duy = dy.mul(frequency);
      // The rest-space projections keep the pore pattern fixed to the tissue as it deforms.
      const a = texture(microNormal, uv3.zy.add(0.321)).grad(dux.zy, duy.zy);
      const b = texture(microNormal, uv3.xz.sub(0.084)).grad(dux.xz, duy.xz);
      const c = texture(microNormal, uv3.xy).grad(dux.xy, duy.xy);
      const oriented = vec3(0, a.g.sub(MICRO_BIAS), a.r.sub(MICRO_BIAS))
        .mul(weights.x)
        .add(vec3(b.r.sub(MICRO_BIAS), 0, b.g.sub(MICRO_BIAS)).mul(weights.y))
        .add(vec3(c.r.sub(MICRO_BIAS), c.g.sub(MICRO_BIAS), 0).mul(weights.z));
      const moments = a.ba.mul(weights.x).add(b.ba.mul(weights.y)).add(c.ba.mul(weights.z));
      const resolved = max(float(0), moments.y.mul(0.25).sub(dot(oriented, oriented)));
      slope.assign(oriented.mul(amount).mul(fade));
      cavity.assign(moments.x.sub(0.12783).mul(fade).mul(amount));
      variance.assign(mix(float(MICRO_VARIANCE), resolved, fade).mul(amount * amount));
    });
    return microSample(slope, cavity, variance, fade);
  })() as Node;
}

/**
 * Samples the 8×8×46³ body-variation volume from layer 2 of the dermis array and turns it into
 * the albedo factor for broad pigment and flush patches below the neck. Face and neck skin is
 * left untouched by the height weight.
 */
function bodyVariationFactor(
  dermis: Texture,
  rest: Node<"vec3">,
  patchTone: number,
  patchFlush: number,
  patchSizeMm: number,
  patchSeed: number,
): Node<"vec3"> {
  const patchSlice = (xy: Node<"vec2">, z: Node<"float">): Node<"vec3"> => {
    const tile = vec2(mod(z, 8), floor(z.div(8)));
    const position = tile.mul(48).add(1.5).add(xy).div(384);
    const sampled = texture(dermis, position) as unknown as IDermisArrayNode;
    return sampled.depth(int(2)).rgb;
  };
  const patchVolume = (p: Node<"vec3">): Node<"vec3"> => {
    const coord = mod(p, float(46)) as Node<"vec3">;
    const z = floor(coord.z) as Node<"float">;
    const lower = patchSlice(coord.xy, z);
    const upper = patchSlice(coord.xy, mod(z.add(1), 46) as Node<"float">);
    return mix(lower, upper, fract(coord.z)).sub(MICRO_BIAS).mul(6.6) as Node<"vec3">;
  };
  const q = rest
    .mul(1000 / patchSizeMm)
    .add(vec3(0.764, 1.327, 1.891).mul(patchSeed)) as Node<"vec3">;
  const footprint = max(length(dFdx(q)), length(dFdy(q))) as Node<"float">;
  const broad = patchVolume(q).mul(
    float(0.66).mul(float(1).sub(smoothstep(0.45, 1.6, footprint))),
  ) as Node<"vec3">;
  const mid = patchVolume(q.zxy.mul(2.61).add(16.77)).mul(
    float(0.62).mul(float(1).sub(smoothstep(0.17, 0.61, footprint))),
  ) as Node<"vec3">;
  const fine = patchVolume(q.yzx.mul(5.93).add(8.19)).mul(
    float(0.44).mul(float(1).sub(smoothstep(0.076, 0.27, footprint))),
  ) as Node<"vec3">;
  const field = broad
    .add(vec3(mid.y, mid.z, mid.x))
    .add(vec3(fine.z, fine.x, fine.y)) as Node<"vec3">;
  const weight = float(1).sub(smoothstep(1.285, 1.425, rest.y)) as Node<"float">;
  const pigment = clamp(field.x.add(field.z.mul(field.z).sub(0.75).mul(0.18)), -2.8, 2.8).mul(
    patchTone,
  ) as Node<"float">;
  const flush = clamp(field.y.add(field.y.mul(field.z).mul(0.22)), -2.8, 2.8).mul(
    patchFlush,
  ) as Node<"float">;
  return exp(
    weight
      .negate()
      .mul(pigment.mul(vec3(0.082, 0.105, 0.124)).add(flush.mul(vec3(-0.018, 0.049, 0.033)))),
  ) as Node<"vec3">;
}

/**
 * Key shadow diffusion: projects a tangent disk in metres into the shadow map and compares
 * eight golden-angle taps, tinting the penumbra red so the shadow edge scatters into the tissue
 * instead of cutting hard. Only the diffuse term changes; GGX highlights keep the geometric vis.
 */
function shadowScatter(
  keyShadow: ISkinKeyShadow,
  lightDirection: Node<"vec3">,
  lightColor: Node<"vec3">,
  spread: readonly [number, number, number],
  scatterBlend: number,
  shadowDiffusion: number,
): Node<"vec3"> {
  const bias = float(keyShadow.bias ?? 0.0002) as Node<"float">;
  const intensity = float(keyShadow.intensity ?? 1) as Node<"float">;
  const shadowMatrix = uniform(keyShadow.matrix) as unknown as Node<"mat4">;
  const dx = dFdx(positionWorld) as Node<"vec3">;
  const dy = dFdy(positionWorld) as Node<"vec3">;
  const projected = shadowMatrix.mul(vec4(positionWorld, 1)) as Node<"vec4">;
  const raw = projected.xyz.div(projected.w) as Node<"vec3">;
  // WebGPU samples the shadow depth map with a flipped Y, matching three's ShadowNode.
  const shadowPos = vec3(raw.x, raw.y.oneMinus(), raw.z) as Node<"vec3">;
  const du = dFdx(shadowPos) as Node<"vec3">;
  const dv = dFdy(shadowPos) as Node<"vec3">;
  const proj = dot(dx, dy).div(max(dot(dx, dx), 1e-14)) as Node<"float">;
  const sx = du.div(max(length(dx), 1e-7)) as Node<"vec3">;
  const sy = dv.sub(du.mul(proj)).div(max(length(dy.sub(dx.mul(proj))), 1e-7)) as Node<"vec3">;
  const sampleAt = (coordinate: Node<"vec3">): Node<"float"> => {
    const map = texture(keyShadow.map, coordinate.xy) as unknown as ICompareTextureNode;
    return map.compare(coordinate.z.sub(bias));
  };
  const center = sampleAt(shadowPos);
  const visibility = float(0).toVar();
  Loop({ start: int(0), end: int(8), type: "int" }, ({ i }) => {
    const angle = float(i).mul(GOLDEN_ANGLE) as Node<"float">;
    const radius = float(0.00062)
      .add(float(i).mul(0.00034))
      .mul(min(3, spread[0])) as Node<"float">;
    const offset = sx
      .mul(cos(angle))
      .add(sy.mul(sin(angle)))
      .mul(radius) as Node<"vec3">;
    visibility.addAssign(sampleAt(shadowPos.add(offset) as Node<"vec3">));
  });
  const average = visibility.mul(0.125) as Node<"float">;
  const keyCos = clamp(dot(normalViewGeometry, lightDirection), 0, 1) as Node<"float">;
  const strength = float(shadowDiffusion).mul(scatterBlend).mul(keyCos) as Node<"float">;
  const penumbra = average
    .sub(center)
    .mul(intensity)
    .mul(min(vec3(spread[0], spread[1], spread[2]), vec3(1)))
    .mul(vec3(0.66, 0.18, 0.07)) as Node<"vec3">;
  const lambert = BRDF_Lambert({
    diffuseColor: diffuseColor.rgb,
  }) as unknown as Node<"vec3">;
  return penumbra.mul(strength).mul(lightColor).mul(lambert) as Node<"vec3">;
}

/**
 * Builds the editable dermal skin material. With `tier: "full"` the returned
 * `MeshPhysicalNodeMaterial` carries the d'Eon diffusion LUT direct term, the dual-lobe GGX with
 * oil/lip coating, clamped backlight transmission, peach-fuzz sheen, triplanar LEAN micro normals,
 * optional chromatic shadow scatter and the eleven diagnostic views; `tier: "low"` returns a plain
 * PBR material with no texture fetches and no custom lighting.
 *
 * @situation give a character mesh dermal subsurface shading with editable look controls
 * @example const { material, view } = createDermalSkinMaterial({ diffusionLut, microNormal, dermis });
 */
export function createDermalSkinMaterial(options: ISkinMaterialOptions = {}): IDermalSkinMaterial {
  const tier = options.tier ?? DERMAL_SKIN_DEFAULTS.tier;
  const color = options.color ?? DERMAL_SKIN_DEFAULTS.color;
  const roughness = options.roughness ?? DERMAL_SKIN_DEFAULTS.roughness;
  const ior = options.ior ?? DERMAL_SKIN_DEFAULTS.ior;
  if (tier === "low") {
    const material = new MeshPhysicalNodeMaterial();
    material.name = "Dermal skin (PBR fallback)";
    material.color = new Color(color);
    material.roughness = roughness;
    material.ior = ior;
    material.metalness = 0;
    return { material, view: { value: 0 }, tier };
  }

  const weight = options.weight ?? DERMAL_SKIN_DEFAULTS.weight;
  const oil = options.oil ?? DERMAL_SKIN_DEFAULTS.oil;
  const gloss = options.gloss ?? DERMAL_SKIN_DEFAULTS.gloss;
  const sweat = options.sweat ?? DERMAL_SKIN_DEFAULTS.sweat;
  const lipCoating = Math.min(
    1,
    Math.max(0, options.lipCoating ?? DERMAL_SKIN_DEFAULTS.lipCoating),
  );
  const lipRoughness = options.lipRoughness ?? DERMAL_SKIN_DEFAULTS.lipRoughness;
  const scattering = options.scattering ?? DERMAL_SKIN_DEFAULTS.scattering;
  const diffusionScale = options.diffusionScale ?? DERMAL_SKIN_DEFAULTS.diffusionScale;
  const spread = options.spread ?? DERMAL_SKIN_DEFAULTS.spread;
  const transmission = options.transmission ?? DERMAL_SKIN_DEFAULTS.transmission;
  const penetrationMm = options.penetrationMm ?? DERMAL_SKIN_DEFAULTS.penetrationMm;
  const forwardScatter = options.forwardScatter ?? DERMAL_SKIN_DEFAULTS.forwardScatter;
  const shadowDiffusion = options.shadowDiffusion ?? DERMAL_SKIN_DEFAULTS.shadowDiffusion;
  const fuzz = options.fuzz ?? DERMAL_SKIN_DEFAULTS.fuzz;
  const poreScale = options.poreScale ?? DERMAL_SKIN_DEFAULTS.poreScale;
  const poreDepth = options.poreDepth ?? DERMAL_SKIN_DEFAULTS.poreDepth;
  const patchTone = options.patchTone ?? DERMAL_SKIN_DEFAULTS.patchTone;
  const patchFlush = options.patchFlush ?? DERMAL_SKIN_DEFAULTS.patchFlush;
  const patchSizeMm = options.patchSizeMm ?? DERMAL_SKIN_DEFAULTS.patchSizeMm;
  const patchSeed = options.patchSeed ?? DERMAL_SKIN_DEFAULTS.patchSeed;
  const silhouetteAA = options.silhouetteSpecularAA ?? DERMAL_SKIN_DEFAULTS.silhouetteSpecularAA;
  const gain = options.spectralGain ?? DERMAL_SKIN_DEFAULTS.spectralGain;
  const diffusionLut = options.diffusionLut ?? null;
  const microNormal = options.microNormal ?? null;
  const dermis = options.dermis ?? null;
  const keyShadow = options.keyShadow ?? null;
  const spreadRgb = [
    diffusionScale * (spread[0] ?? 1),
    diffusionScale * (spread[1] ?? 1),
    diffusionScale * (spread[2] ?? 1),
  ] as const;

  const material = new MeshPhysicalNodeMaterial();
  material.name = "Dermal skin";
  material.color = new Color(color);
  material.metalness = 0;
  material.ior = ior;
  const swatch = new Color(color);

  const viewUniform = uniform(
    options.view ?? DERMAL_SKIN_DEFAULTS.view,
  ) as unknown as Node<"float">;
  const optics: Node<"vec2"> =
    options.optics === undefined || options.optics === null
      ? (attribute("skinOptics", "vec2") as Node<"vec2">)
      : (uniform(
          new Vector2(options.optics.curvature, options.optics.thicknessMm),
        ) as unknown as Node<"vec2">);
  const curvature = clamp(optics.x, 0, 1.5) as Node<"float">;
  const thickness = clamp(optics.y, 0, SKIN_THICKNESS_CAP_MM) as Node<"float">;
  const scatter = vec3(
    curvature.mul(spreadRgb[0]),
    curvature.mul(spreadRgb[1]),
    curvature.mul(spreadRgb[2]),
  ) as Node<"vec3">;

  // Micro relief: one shared node graph feeds normal, roughness and the diagnostic views.
  const micro: IMicroReliefNode =
    microNormal !== null
      ? (createMicroRelief(microNormal, poreScale, poreDepth) as unknown as IMicroReliefNode)
      : ({
          get: (name: string) =>
            name === "slope"
              ? vec3(0)
              : name === "variance"
                ? float(MICRO_VARIANCE * poreDepth * poreDepth)
                : float(0),
        } as unknown as IMicroReliefNode);
  const microSlope = micro.get("slope");
  const microCavity = micro.get("cavity");
  const microVariance = micro.get("variance");
  const microFade = micro.get("fade");

  // Fitzpatrick colour: spectral gain × swatch × broad body pigmentation.
  const albedo = vec3(
    float(swatch.r).mul(gain[0] ?? 1),
    float(swatch.g).mul(gain[1] ?? 1),
    float(swatch.b).mul(gain[2] ?? 1),
  ) as Node<"vec3">;
  let albedoWithPatches = albedo;
  if (dermis !== null && (patchTone > 0 || patchFlush > 0)) {
    albedoWithPatches = albedo.mul(
      bodyVariationFactor(dermis, positionGeometry, patchTone, patchFlush, patchSizeMm, patchSeed),
    ) as Node<"vec3">;
  }
  material.colorNode = vec4(albedoWithPatches, 1);

  // LEAN roughness: the exact second-moment widening survives the distance skip.
  const skinRoughness = clamp(
    float(roughness).add(microCavity.mul(0.119)).add(microVariance.mul(0.85)),
    0.22,
    0.94,
  ) as Node<"float">;
  material.roughnessNode = skinRoughness;
  // Every grazing-peaked lobe (base, oil, fuzz) keeps only the silhouette band's coverage.
  let silhouette: Node<"float"> = float(1);
  if (silhouetteAA > 0) {
    const nDotV = dot(normalViewGeometry, positionViewDirection) as Node<"float">;
    const band = clamp(fwidth(nDotV).mul(1.5 * silhouetteAA), 1e-4, SILHOUETTE_BAND_MAX);
    silhouette = smoothstep(0, band, nDotV) as Node<"float">;
    // Specular intensity scales F0 and F90 of the base lobe.
    material.specularIntensityNode = silhouette;
  }

  // Oil lobe: narrower GGX roughness whose widening keeps highlights from popping on zoom-out.
  const filmWidth = clamp(
    float(0.49)
      .sub(float(0.214).mul(gloss))
      .sub(float(0.04).mul(sweat))
      .add(microVariance.mul(2.8)),
    0.245,
    0.55,
  ) as Node<"float">;
  const oilWeight = float(oil * weight) as Node<"float">;
  const coatWeight = clamp(mix(oilWeight, float(1), lipCoating), 0, 1) as Node<"float">;
  const coatRoughness = mix(filmWidth, float(lipRoughness), lipCoating) as Node<"float">;
  material.clearcoatNode = coatWeight.mul(silhouette);
  material.clearcoatRoughnessNode = coatRoughness;

  // Peach fuzz: grazing sheen weighted by the fuzz option and the skin weight.
  material.sheenNode = vec3(float(0.19 * weight * fuzz).mul(silhouette)) as Node<"vec3">;

  // Rest-space micro slopes projected into the deformed view-space tangent frame through screen
  // gradients, so skinning and morphs rotate the pore relief with the limb.
  const restDx = dFdx(positionGeometry) as Node<"vec3">;
  const restDy = dFdy(positionGeometry) as Node<"vec3">;
  const viewDx = dFdx(positionView) as Node<"vec3">;
  const viewDy = dFdy(positionView) as Node<"vec3">;
  const heightDx = dot(microSlope, restDx) as Node<"float">;
  const heightDy = dot(microSlope, restDy) as Node<"float">;
  const screenArea = dot(cross(viewDx, viewDy), normalViewGeometry) as Node<"float">;
  const safeArea = abs(screenArea)
    .greaterThan(1e-12)
    .select(screenArea, float(1e-12)) as Node<"float">;
  const microView = cross(viewDy, normalViewGeometry)
    .mul(heightDx)
    .add(cross(normalViewGeometry, viewDx).mul(heightDy))
    .div(safeArea) as Node<"vec3">;
  // Surface gradient: the normal moves against rising height, so pores read as dents.
  material.normalNode = normalize(normalViewGeometry.sub(microView)) as Node<"vec3">;

  // Custom d'Eon diffusion + clamped backlight + golden-angle shadow scatter inside direct light.
  const typedMaterial = material as unknown as {
    setupLightingModel: (builder: unknown) => ILightingModel;
  };
  const originalSetup = typedMaterial.setupLightingModel.bind(material);
  typedMaterial.setupLightingModel = (builder: unknown) => {
    const model = originalSetup(builder);
    const baseDirect = model.direct;
    model.direct = function direct(
      this: ILightingModel,
      input: IDirectInput,
      callBuilder: unknown,
    ) {
      baseDirect.call(this, input, callBuilder);
      const L = input.lightDirection;
      const V = positionViewDirection;
      const nl = clamp(dot(normalView, L), 0, 1) as Node<"float">;
      const t = clamp(dot(normalViewGeometry, L), -1, 1) as Node<"float">;
      const back = max(t.negate(), 0) as Node<"float">;
      const blend = min(
        vec3(1),
        vec3(spreadRgb[0], spreadRgb[1], spreadRgb[2]).mul(vec3(1.4, 0.83, 0.62)),
      ).mul(scattering * weight) as Node<"vec3">;
      let filtered: Node<"vec3"> = vec3(max(t, 0));
      if (diffusionLut !== null) {
        filtered = filtered.add(sampleDiffusionProfile(diffusionLut, t, scatter)) as Node<"vec3">;
      }
      const delta = filtered.sub(nl).mul(blend) as Node<"vec3">;
      const lambert = BRDF_Lambert({
        diffuseColor: diffuseColor.rgb,
      }) as unknown as Node<"vec3">;
      const lit = input.lightColor.mul(lambert) as Node<"vec3">;
      input.reflectedLight.directDiffuse.addAssign(lit.mul(delta));
      // Scatter and backlight read the unshadowed light so shadows stay translucent, not black.
      const unshadowedColor = (input.lightNode?.baseColorNode ?? input.lightColor) as Node<"vec3">;

      const phase = mix(
        float(1),
        pow(clamp(dot(L, V).negate(), 0, 1), 4),
        forwardScatter,
      ) as Node<"float">;
      const depth = thickness.div(
        max(float(penetrationMm * 0.62).add(back.mul(penetrationMm * 0.38)), 0.0001),
      ) as Node<"float">;
      const transmissionRgb = vec3(
        exp(depth.mul(-BACKLIGHT_ABSORPTION[0])).mul(BACKLIGHT_TINT[0]),
        exp(depth.mul(-BACKLIGHT_ABSORPTION[1])).mul(BACKLIGHT_TINT[1]),
        exp(depth.mul(-BACKLIGHT_ABSORPTION[2])).mul(BACKLIGHT_TINT[2]),
      )
        .mul(weight * transmission)
        .mul(back)
        .mul(phase)
        .mul(float(1).sub(smoothstep(19, 31, thickness))) as Node<"vec3">;
      input.reflectedLight.directDiffuse.addAssign(
        unshadowedColor.mul(lambert).mul(transmissionRgb),
      );

      if (
        keyShadow !== null &&
        (keyShadow.light === undefined || keyShadow.light === input.lightNode?.light)
      ) {
        input.reflectedLight.directDiffuse.addAssign(
          shadowScatter(
            keyShadow,
            L,
            unshadowedColor,
            spreadRgb,
            scattering * weight,
            shadowDiffusion,
          ),
        );
      }
    };
    return model;
  };

  // Eleven inspection views mixed over the tonemapped output; mode 0 leaves the shaded frame.
  const inspect = inspectionColor({
    albedo: albedoWithPatches,
    roughness: skinRoughness,
    oil: oilWeight,
    curvature,
    thickness,
    diffusionLut,
    scatter,
    scattering,
    specular: coatWeight,
    normal: normalView as Node<"vec3">,
    microSlope,
    microFade,
    view: viewUniform,
  });
  const modeActive = step(0.5, viewUniform);
  material.outputNode = vec4(
    mix(output.rgb, inspect, modeActive),
    output.a,
  ) as unknown as Node<"vec4">;

  return { material, view: viewUniform as unknown as { value: number }, tier };
}

interface IInspectionState {
  readonly albedo: Node<"vec3">;
  readonly roughness: Node<"float">;
  readonly oil: Node<"float">;
  readonly curvature: Node<"float">;
  readonly thickness: Node<"float">;
  readonly diffusionLut: Texture | null;
  readonly scatter: Node<"vec3">;
  readonly scattering: number;
  readonly specular: Node<"float">;
  readonly normal: Node<"vec3">;
  readonly microSlope: Node<"vec3">;
  readonly microFade: Node<"float">;
  readonly view: Node<"float">;
}

/** The eleven view values, chained in mode order so the last matching step wins. */
function inspectionColor(state: IInspectionState): Node<"vec3"> {
  const view = state.view;
  const scatteringView =
    state.diffusionLut === null
      ? vec3(float(state.scattering))
      : vec3(0.5).add(sampleDiffusionProfile(state.diffusionLut, float(1), state.scatter).mul(2));
  let inspect = state.albedo;
  inspect = mix(inspect, vec3(state.roughness), step(1.5, view)) as Node<"vec3">;
  inspect = mix(inspect, vec3(state.oil), step(2.5, view)) as Node<"vec3">;
  inspect = mix(inspect, vec3(state.curvature.mul(2)), step(3.5, view)) as Node<"vec3">;
  inspect = mix(
    inspect,
    vec3(state.thickness.div(SKIN_THICKNESS_CAP_MM)),
    step(4.5, view),
  ) as Node<"vec3">;
  inspect = mix(inspect, scatteringView, step(5.5, view)) as Node<"vec3">;
  inspect = mix(inspect, vec3(state.specular), step(6.5, view)) as Node<"vec3">;
  inspect = mix(inspect, state.normal.mul(0.5).add(0.5), step(7.5, view)) as Node<"vec3">;
  inspect = mix(inspect, vec3(0.5).add(state.microSlope.mul(2.1)), step(8.5, view)) as Node<"vec3">;
  inspect = mix(inspect, vec3(state.microFade), step(9.5, view)) as Node<"vec3">;
  return inspect;
}
