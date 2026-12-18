// Generated for you. A hair-card material for strand atlases: coverage decides the edge, the
// root-to-tip gradient colours the strand, and the highlight follows the card tangent.
import * as THREE from "three/webgpu";
// @ts-expect-error -- the vendored upstream module is JavaScript with no declaration file.
import { createHairMaterials } from "./vendor/hair-shader.js";

/**
 * Every knob the card material reads. An omitted option keeps the upstream default named beside it.
 *
 * @situation hair material options
 * @constraint every colour, root gradient, anisotropy and density is a named option on this object
 */
export interface IHairCardMaterialOptions {
  /** Strand data atlas: R coverage, G root→tip, B per-strand seed. No atlas renders plain cards. */
  atlas?: THREE.Texture | null;
  /** Tangent-space map whose RG channel holds the strand direction; anisotropy needs it. */
  tangent?: THREE.Texture | null;
  /** Strand colour at the tip. @default DEFAULTS.color (#3a2a1e) */
  color?: THREE.ColorRepresentation;
  /** Root colour; it reaches the surface only in `rootMode: "multi"`. @default DEFAULTS.rootColor */
  rootColor?: THREE.ColorRepresentation;
  /** `mono` darkens one colour at the root; `multi` runs the root colour into the tip colour. @default "mono" */
  rootMode?: "mono" | "multi";
  /** How dark the root end of a mono strand is, 0…1. @default 0 */
  rootDarkening?: number;
  /** How far up the strand the root colour reaches, 0…1. @default 1 */
  rootStrength?: number;
  /** Per-strand brightness variance from the atlas seed. @default 0.36 */
  seedVariation?: number;
  /** Base roughness before the seed and tip offsets. @default 0.5 */
  roughness?: number;
  /** Lower bound on roughness, so the head is never one uniform mirror. @default 0.55 */
  roughnessFloor?: number;
  /** Per-strand roughness jitter from the atlas seed. @default 0.08 */
  roughnessSeedAmp?: number;
  /** GGX highlight strength along the strand tangent; it needs `atlas` and `tangent`. @default 0.44 */
  anisotropy?: number;
  /** Anisotropic highlight rotation, in radians. @default -1.09 */
  anisotropyRotation?: number;
  /** Coverage gain for the blended fringe. @default DEFAULTS.density (2.5 with MSAA, 1.0 without) */
  density?: number;
  /** Alpha-to-coverage resolves the edge through MSAA; without it the opaque core is the solid layer. */
  alphaToCoverage?: boolean;
  /** Force one pass set instead of detecting MSAA: `a2c`, `blend` or `both`. */
  mode?: "a2c" | "blend" | "both";
  /** The renderer, so alpha-to-coverage follows its sample count. */
  renderer?: {
    readonly isWebGPURenderer?: boolean;
    readonly samples?: number;
    readonly currentSamples?: number;
    readonly getContext?: () => WebGL2RenderingContext | null;
  } | null;
  /** Opaque core clip against raw coverage, no-MSAA fallback only. @default 0.5 */
  innerThreshold?: number;
  /** Fringe opacity. @default 0.4 */
  blendOpacity?: number;
  /** Matte roughness for the fringe, which owns no sharp specular. @default 0.6 */
  blendRoughness?: number;
  /** Atlas channel that holds coverage. @default "r" */
  alphaChannel?: "r" | "g" | "b" | "a";
  /** Name the passes carry. @default "hair" */
  materialName?: string;
}

/** The passes upstream builds: the hair itself, plus the fallback core or the blended fringe. */
export interface IHairCardMaterials {
  /** The hair. Alpha-to-coverage when MSAA is on, the depth-writing blended pass otherwise. */
  readonly outer: THREE.MeshPhysicalNodeMaterial;
  /** Opaque core, built only without MSAA; otherwise null. */
  readonly inner: THREE.MeshPhysicalNodeMaterial | null;
  /** Blended fringe, built only with MSAA; `mode: "a2c"` keeps it hidden. */
  readonly blend: THREE.MeshPhysicalNodeMaterial | null;
  readonly mode: "a2c" | "blend" | "both";
  readonly useA2C: boolean;
  /** Coverage gain actually in force. */
  readonly density: number;
}

/**
 * Hair cards that read as hair under any light: a coverage mask resolves the edge instead of a
 * hard cut, the root gradient and per-strand seed break up the flat sheet, and an anisotropic
 * highlight follows the strand.
 *
 * @situation hair cards look flat
 * @situation hair material
 * @situation anisotropic hair highlight
 * @situation hair alpha sorting
 * @constraint every colour, gradient, anisotropy and density is a named option; the upstream defaults apply when omitted
 * @override alphaToCoverage, mode, density, innerThreshold, blendOpacity, blendRoughness, alphaChannel
 * @example const hair = createHairCardMaterial({ atlas, tangent, alphaToCoverage: true });
 */
export function createHairCardMaterial(options: IHairCardMaterialOptions = {}): IHairCardMaterials {
  // Only defined keys travel: an explicit `undefined` would override an upstream default.
  const opts: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) opts[key] = value;
  }
  // A ThreeNative game always renders with WebGPU. Without a renderer, upstream guesses from the
  // namespace, and the owned engine's `three/webgpu` also exports `WebGLRenderer`, so it would pick
  // GLSL patches that the node renderer never runs.
  opts.renderer ??= { isWebGPURenderer: true };
  const materials = createHairMaterials(THREE, undefined, opts) as IHairCardMaterials;
  // three r187 NodeMaterial.maskShadowNode: the shadow depth pass discards a texel where this node
  // is false. Under alpha-to-coverage the visible pass clips nothing (`alphaTest` 0), so without it
  // every card texel casts and the shadow is the card rectangle, not the strands. Keep a texel
  // exactly when the visible pass shows it at half coverage or more, on the raw atlas channel.
  if (options.atlas) {
    const channel = options.alphaChannel ?? "r";
    for (const pass of [materials.outer, materials.inner, materials.blend]) {
      if (pass)
        pass.maskShadowNode = THREE.TSL.texture(options.atlas)[channel].greaterThanEqual(0.5);
    }
  }
  return materials;
}

/** Editable lighting for the hybrid lock, fringe and fine-strand passes. */
export interface IGroomMaterialOptions {
  color: THREE.ColorRepresentation;
  rootColor: THREE.ColorRepresentation;
  lightColor: THREE.ColorRepresentation;
  /** Unit direction toward the light, in view space. */
  lightDirection: THREE.Vector3;
  roughness: number;
  rootLength: number;
  rootFeather: number;
  ambient: number;
}

/** Passed by HairGroom3D's material factory. The inputs are groom-local. */
interface IGroomSurface {
  readonly tangent: THREE.Node<"vec3">;
  readonly station: THREE.Node<"float">;
  readonly reach: THREE.Node<"float">;
}

/** Marschner R, TT and TRT lobes with optical-density dye interpolation. */
export function createGroomMaterial(
  surface: IGroomSurface,
  settings: IGroomMaterialOptions,
): THREE.MeshBasicNodeMaterial {
  const {
    cameraViewMatrix,
    float,
    mix,
    modelWorldMatrix,
    positionViewDirection,
    uniform,
    varying,
    vec3,
  } = THREE.TSL;
  const pigment = (value: THREE.ColorRepresentation) => {
    const color = new THREE.Color(value);
    return vec3(color.r, color.g, color.b);
  };
  // The view matrix times the world matrix: the owned engine binds both, not modelViewMatrix.
  // Transformed per vertex and renormalized per fragment, so no fragment runs a matrix product.
  const tangent = varying(
    surface.tangent.transformDirection(cameraViewMatrix.mul(modelWorldMatrix)),
  ).normalize();
  const light = uniform(settings.lightDirection.clone().normalize());
  const roughness = float(settings.roughness).clamp(0.04, 1);
  const h = tangent
    .dot(light)
    .clamp(-1, 1)
    .asin()
    .add(tangent.dot(positionViewDirection).clamp(-1, 1).asin());
  const lobe = (offset: number, spread: number) =>
    h.sub(offset).div(roughness.mul(spread)).pow2().mul(-0.5).exp();
  const root = pigment(settings.rootColor).max(1e-4).log();
  const tip = pigment(settings.color).max(1e-4).log();
  const growth = surface.station.smoothstep(
    settings.rootLength,
    settings.rootLength + Math.max(1e-5, settings.rootFeather),
  );
  const dye = mix(root, tip, growth).exp();
  const fresnel = float(0.0465).add(
    float(0.9535).mul(float(1).sub(positionViewDirection.dot(light).add(1).mul(0.5)).pow(5)),
  );
  const r = lobe(0.042, 0.55).mul(fresnel);
  const tt = lobe(-0.015, 0.8).mul(float(1).sub(fresnel).pow2());
  const trt = lobe(-0.109, 1.55).mul(fresnel).mul(1.65);
  const bounce = dye.mul(dye);
  const reach = surface.reach.clamp();
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec3(r)
    .add(dye.mul(tt))
    .add(bounce.mul(trt))
    .mul(pigment(settings.lightColor))
    .mul(reach)
    .add(dye.mul(settings.ambient).mul(reach.mul(0.5).add(0.5)));
  return material;
}

/** Modulate a skin or cloth shader with an optional groom density texture. */
export function groomShadowTransmission(
  density: THREE.Data3DTexture | null,
  position: THREE.Node<"vec3">,
  light: THREE.Node<"vec3">,
  origin: THREE.Vector3,
  extent: THREE.Vector3,
): THREE.Node<"float"> {
  const { Fn, If, float, texture3D, vec3 } = THREE.TSL;
  if (!density) return float(1);
  const densityTexture = texture3D(density);
  return Fn(() => {
    const depth = float(0).toVar();
    for (let i = 0; i < 8; i++) {
      const q = position
        .add(light.mul((i + 0.5) * 0.007))
        .sub(vec3(origin))
        .div(vec3(extent))
        .toVar();
      If(
        q.x
          .greaterThanEqual(0)
          .and(q.x.lessThan(1))
          .and(q.y.greaterThanEqual(0))
          .and(q.y.lessThan(1))
          .and(q.z.greaterThanEqual(0))
          .and(q.z.lessThan(1)),
        () => {
          depth.addAssign(densityTexture.sample(q).level(float(0)).r);
        },
      );
    }
    return depth.negate().exp();
  })();
}
