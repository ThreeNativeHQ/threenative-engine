import { type ISpectralOceanOptions, SpectralOcean } from "@threenative/core";
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  type Scene,
  Vector2,
  Vector3,
} from "three";
import {
  BRDF_Lambert,
  F_Schlick,
  Fn,
  V_GGX_SmithCorrelated,
  abs,
  cameraPosition,
  cameraViewMatrix,
  color,
  diffuseColor,
  dot,
  float,
  frontFacing,
  luminance,
  max,
  mix,
  mx_noise_float,
  normalView,
  normalWorld,
  oneMinus,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  reference,
  roughness,
  saturate,
  screenUV,
  smoothstep,
  texture,
  transformNormalToView,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, NodeBuilder } from "three/webgpu";
import { MeshStandardNodeMaterial, PhysicalLightingModel } from "three/webgpu";
import { SeaMaps, sampleBilinear, sampleBilinearFloat } from "./realisticSeaMaps.js";
import {
  type ISeaState,
  capillaryCrossover,
  seaEnergy,
  slopeVarianceTable,
} from "./realisticSpectrum.js";
import { type SierraControls, filmFresnel, lakeLight, lakePatches } from "./sierraWater.js";
// Generated for you. The realistic sea's tuning and its entire look live in these files, and
// ThreeNative does not read them. `SpectralOcean` runs the simulation and draws nothing; this file
// is the mesh, the material, the colours and the shading decisions, and every number in it is yours
// to change: the spectrum in `realisticSpectrum.ts`, the foam's memory in `realisticSeaMaps.ts`.
//
// What it adds to a plain spectral sea, each one adapted from web-ocean (MIT, Copyright (c) 2026
// Maksymilian Dendura; see REALISTIC-OCEAN-LICENSE.txt):
//  - a fetch-limited JONSWAP wind sea plus an independently directed swell, scaled to a target
//    significant wave height, with capillary dispersion at the short end;
//  - three cascades, so one frame holds a swell, a chop and a skin of ripples at once;
//  - slope-moment filtering: the slope a pixel is too far away to resolve is not thrown away, it is
//    spent as roughness, so the sun's glitter path widens with distance instead of vanishing or
//    shimmering;
//  - whitecaps that persist and age, from the Jacobian of the horizontal displacement;
//  - light coming through backlit crests.
//
// It composes with the scene it is in. Light, shadow, image-based reflection, fog and tone mapping
// are the scene's own: this is a standard node material, not a second lighting model.
import { type bakeShore, shoreNodes, type waterControls } from "./ultraWater.js";

/**
 * The sea state. Every number is this game's.
 *
 * `wind.fetch` and `wind.speed` set how long and how tall the wind sea is; `swell` is a second,
 * straighter-crested train that does not care where the wind is blowing; `waveHeight` scales the
 * whole thing so the sea is as tall as you say it is, whatever the grid resolution.
 */
// web-ocean's own sea: a 7 m/s wind sea over 90 km and a 1.8 m, 120 m swell. Directions are set
// against the sailing kit's sun (bearing -0.6 rad) the way web-ocean sets them against its own:
// the wind sea runs 204 degrees from the sun's bearing, the swell straight away from it, so
// looking into the sun is looking along the crests' faces, where glitter and backlight are.
export const SEA_STATE: ISeaState = {
  wind: { speed: 7, direction: 2.96, fetch: 90_000, peakEnhancement: 3.3 },
  swell: { height: 1.8, direction: 2.54, peakFrequency: 0.717, spreading: 48 },
  gravity: 9.81,
  surfaceTension: 7.4e-5,
  // web-ocean's 1.2 mm. Larger cuts into the ripples the finest cascade exists to carry.
  shortWaveCut: 0.0012,
  // The height web-ocean's own spectrum has at these inputs, unscaled: 2.3 m.
  waveHeight: 2.3,
};

/**
 * The cascades, largest patch first. Each one carries only the wavelengths the next-larger patch
 * cannot resolve, so no wave is counted twice. 256 / 48 / 9 metres on a 128 grid resolves from a
 * 4 m swell down to a 14 cm ripple. The first patch also sets the spacing of the CPU height copy
 * (`readbackResolution` over this), which is why it is not larger: a ship cannot float on a grid
 * coarser than it is long.
 */
export const SEA_CASCADES = [{ patchSize: 256 }, { patchSize: 48 }, { patchSize: 9 }] as const;

export const SEA = {
  cascades: SEA_CASCADES,
  resolution: 128,
  // Horizontal displacement scale. Above zero sharpens crests, which is also what folds them into
  // whitecaps, so it is the foam's input as much as the shape's.
  choppiness: 1.25,
  seed: 20_261_020,
  // 128 across a 256 m patch is one height every two metres. See `SEA_CASCADES`.
  readbackResolution: 128,
  readbackEveryFrames: 3,
  gravity: SEA_STATE.gravity,
  windSpeed: SEA_STATE.wind.speed,
  windDirection: SEA_STATE.wind.direction,
  // Ignored while `energy` is set, and required by the option list: there are no defaults.
  amplitude: 1,
  directionality: 1,
  smallWaveCutoff: SEA_STATE.shortWaveCut,
} satisfies Omit<ISpectralOceanOptions, "energy" | "capillaryWavenumber">;

/** The whitecaps' memory. */
export const FOAM = {
  /** Seconds for a patch of foam to halve. */
  halfLife: 3,
  /** Jacobian below which water is breaking. */
  threshold: 0.76,
  gain: 3,
  /**
   * Jacobian below which a crest is breaking this frame, before the grids remember it. Stricter
   * than `threshold`: every steep ripple would otherwise flash white.
   */
  freshThreshold: 0.6,
  /** Foam grids ride on these cascades, finest first. The second is the coarse, far one. */
  cascades: [1, 0] as readonly number[],
} as const;

/** Looks: colours are linear RGB, sizes are metres. */
export const LOOK = {
  // web-ocean's coastal body colour (turbidity 1.6), lit the way a standard material lights it:
  // its scatter times 1.6 on the crests, half that in the troughs.
  deep: 0x123e54,
  shallow: 0x368587,
  foam: 0xe6eef0,
  /** Light coming through a thin backlit crest, and how strongly. */
  subsurface: 0x356252,
  subsurfaceGain: 2.6,
  /**
   * Radiance of the sun for the crest glow only, until `setSun` is given the scene's key light.
   * The scene's own light lights everything else.
   */
  sunRadiance: [3.4, 3.1, 2.5] as readonly [number, number, number],
  /** Fraction of the mirrored hull and marks that shows. A render target is written linear. */
  mirrorGain: 0.55,
  /**
   * Mean-square slope of the capillary ripples no cascade carries, at any distance, plus what
   * grows in with distance (`far`, from `from` to `to` metres). Without it a near pixel is a
   * mirror: the sun lands on a few facets as pinpoints and the glitter path never forms.
   */
  capillarySlope: { near: 0.0016, far: 0.009, from: 30, to: 500 },
  /**
   * Where the sea stops being a skin of ripples and becomes sub-pixel slope, in metres of pixel.
   * The nearest footprint is the finest cascade's texel, measured off the sea: a pixel finer than
   * that still cannot see the ripples no cascade carries.
   */
  slopeTable: { count: 64, farthest: 400 },
} as const;

/** The disc's geometry: rings of quads whose spacing grows with radius, centred on the ship. */
export const SURFACE = { segments: 160, rings: 96, inner: 1.5, reach: 6_000 } as const;

/** How far astern a wake reaches, how fast it opens and how wide it is at the transom. */
export const WAKE = { length: 26, spread: 0.21, waist: 0.5 } as const;
/** The ring of broken water at a hull's waterline, as half its length and beam in metres. */
export const HULL_WASH = { halfBeam: 0.62, halfLength: 2.35 } as const;

/**
 * The one thing the material asks of a planar mirror. Structural, so the type is not an import.
 * Pass `undefined` to the surface for none; the image-based sky reflection stays.
 */
export interface ISeaMirror {
  reflectionAt(offset?: Node<"vec2">): Node<"vec3">;
  dispose(): void;
}

export interface IRealisticWaterSurface {
  readonly mesh: Mesh;
  /** Move the drawn sea to follow a position, keeping the waves anchored to the world. */
  follow(x: number, z: number): void;
  /** The sea's own clock, in seconds. */
  advance(elapsed: number): void;
  /** Where a hull is, which way it points and how hard it pushes water aside (0..1). */
  wake(x: number, z: number, forwardX: number, forwardZ: number, strength: number): void;
  /** Direction toward the sun (any length) and the radiance the crest glow uses. */
  setSun(
    direction: readonly [number, number, number],
    radiance?: readonly [number, number, number],
  ): void;
  /** Forget every whitecap, for a teleport or a restart. */
  reset(): void;
  dispose(): void;
}

/** The simulation. Hand it to `ctx.add` and it runs; it draws nothing. */
export function createRealisticSea(
  state: ISeaState = SEA_STATE,
  choppiness: number = SEA.choppiness,
  physics?: ISpectralOceanOptions["physics"],
  lake?: SierraControls,
): SpectralOcean {
  const cascades = lake ? lakePatches : SEA.cascades;
  const resolution = lake?.resolution ?? SEA.resolution;
  const patchSizes = cascades.map((cascade) => cascade.patchSize);
  return new SpectralOcean({
    ...SEA,
    physics,
    choppiness,
    cascades,
    resolution,
    readbackResolution: lake?.resolution ?? SEA.readbackResolution,
    windSpeed: state.wind.speed,
    windDirection: state.wind.direction,
    gravity: state.gravity,
    smallWaveCutoff: state.shortWaveCut,
    energy: lake?.energy ?? seaEnergy(state, resolution, patchSizes),
    capillaryWavenumber: capillaryCrossover(state.gravity, state.surfaceTension),
  });
}

/** The derivative and foam grids the material reads. Add it to the scene after the sea. */
export function createRealisticMaps(ocean: SpectralOcean, whitecaps = true): SeaMaps {
  return new SeaMaps(ocean, {
    foamHalfLife: FOAM.halfLife,
    foamThreshold: FOAM.threshold,
    foamGain: FOAM.gain,
    foamCascades: whitecaps ? FOAM.cascades : [],
  });
}

/** The logarithmic disc, in the sea patch's own space: one vertex at the centre, then the rings. */
function seaDisc(surf: boolean): BufferGeometry {
  const { inner, reach, rings, segments } = surf
    ? { ...SURFACE, inner: 9, rings: 160, segments: 256 }
    : SURFACE;
  const growth = Math.log(1 + reach / inner) / rings;
  const positions: number[] = [0, 0, 0];
  const indices: number[] = [];
  for (let ring = 0; ring < rings; ring += 1) {
    const radius = inner * (Math.exp((ring + 1) * growth) - 1);
    for (let step = 0; step < segments; step += 1) {
      const angle = (step / segments) * Math.PI * 2;
      positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    }
  }
  for (let step = 0; step < segments; step += 1) {
    indices.push(0, 1 + ((step + 1) % segments), 1 + step);
  }
  for (let ring = 1; ring < rings; ring += 1) {
    for (let step = 0; step < segments; step += 1) {
      const near = 1 + (ring - 1) * segments + step;
      const nearNext = 1 + (ring - 1) * segments + ((step + 1) % segments);
      const far = 1 + ring * segments + step;
      const farNext = 1 + ring * segments + ((step + 1) % segments);
      indices.push(near, farNext, far, near, nearNext, farNext);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * three's physical model with three changes. Foam takes the sky's light as a bubble layer does,
 * below. The sun's highlight is Beckmann, the Gaussian slope
 * distribution sea slopes have: GGX's long tails spread the glitter path into a wide soft band.
 * The environment's mirror term is at the brightness the sky is drawn (`scene.backgroundIntensity`):
 * three scales it by `scene.environmentIntensity`, the fill a scene lights its objects with, which
 * can be lower. The water's body keeps that fill, like every other object.
 */
class SeaLightingModel extends PhysicalLightingModel {
  /** Where the surface is foam, 0 to 1. */
  readonly #foam: Node<"float">;
  readonly #filter?: Node<"float">;

  constructor(foam: Node<"float">, filter?: Node<"float">) {
    super();
    this.#foam = foam;
    this.#filter = filter;
  }

  override direct(light: Parameters<PhysicalLightingModel["direct"]>[0]): void {
    const lightDirection = light.lightDirection as Node<"vec3">;
    const lightColor = light.lightColor as Node<"vec3">;
    const reflected = light.reflectedLight as unknown as Record<
      "directDiffuse" | "directSpecular",
      Node<"vec3">
    >;
    const dotNL = normalView.dot(lightDirection).clamp();
    const dotNV = normalView.dot(positionViewDirection).clamp(1e-4, 1);
    const half = lightDirection.add(positionViewDirection).normalize();
    const cos2 = normalView.dot(half).clamp(1e-4, 1).pow(2);
    const alpha = roughness.pow(2);
    const meanSquareSlope = alpha.pow(2);
    const beckmann = cos2
      .oneMinus()
      .div(cos2.mul(meanSquareSlope))
      .negate()
      .exp()
      .div(meanSquareSlope.mul(Math.PI).mul(cos2.pow(2)));
    const fresnel = F_Schlick({
      f0: float(0.02037),
      f90: float(1),
      dotVH: positionViewDirection.dot(half).clamp(),
    }) as unknown as Node<"float">;
    const visibility = V_GGX_SmithCorrelated({ alpha, dotNL, dotNV }) as unknown as Node<"float">;
    const irradiance = lightColor.mul(dotNL);
    // Light leaving the water's body was scattered from deep below, so it follows the sun's height,
    // not each ripple's facet. Foam is a surface: it takes its facet, half shaded by its own lumps.
    const up = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    const bodyNL = up.dot(lightDirection).clamp();
    const diffuseNL = mix(bodyNL, dotNL.mul(0.5), this.#foam);
    const lambert = BRDF_Lambert({ diffuseColor: diffuseColor.rgb }) as unknown as Node<"vec3">;
    reflected.directDiffuse.addAssign(lightColor.mul(diffuseNL).mul(lambert));
    const specular = irradiance.mul(fresnel.mul(beckmann).mul(visibility));
    reflected.directSpecular.addAssign(this.#filter ? specular.mul(this.#filter) : specular);
  }

  override indirectDiffuse(builder: NodeBuilder): void {
    const context = builder.context as Record<"irradiance", Node<"vec3">>;
    const irradiance = context.irradiance;
    // Foam is a layer of bubbles that scatters the whole sky into the eye, about twice what one
    // Lambert surface returns, and mostly grey: the sky's colour averages out between the bubbles.
    const scattered = mix(irradiance, vec3(luminance(irradiance)), 0.85).mul(2);
    context.irradiance = mix(irradiance, scattered, this.#foam);
    super.indirectDiffuse(builder);
    context.irradiance = irradiance;
  }

  override indirectSpecular(builder: NodeBuilder): void {
    const context = builder.context as Record<"radiance", Node<"vec3">>;
    const radiance = context.radiance;
    const { scene } = builder as unknown as { scene: Scene };
    const drawn = reference("backgroundIntensity", "float", scene);
    const fill = reference("environmentIntensity", "float", scene);
    const sky = radiance.mul(drawn.div(fill.max(1e-4)));
    context.radiance = this.#filter ? sky.mul(this.#filter) : sky;
    super.indirectSpecular(builder);
    context.radiance = radiance;
  }
}

export interface IRealisticWaterOptions {
  readonly lake?: SierraControls;
  readonly capture?: {
    refractionAt(offset: Node<"vec2">): Node<"vec3">;
    thicknessAt(offset: Node<"vec2">): Node<"float">;
  };
  readonly caustics?: number;
  readonly underwater?: boolean;
  readonly shore?: ReturnType<typeof bakeShore>;
  readonly optics?: ReturnType<typeof waterControls>;
  /** A CPU rasteriser cannot draw the full graph fast enough for the height copy to land. */
  readonly software?: boolean;
  /** The spectrum the sea was built from, so the slope table matches it. Defaults to `SEA_STATE`. */
  readonly state?: ISeaState;
  readonly colors?: Readonly<{ deep: number; shallow: number; foam: number }>;
  /** Fraction of the breaking-wave foam field used to form visible crests. Defaults to 1. */
  readonly whitecapCoverage?: number;
  /** Approximate the waterline of a larger hull. Power 2 makes an ellipse. */
  readonly hullWash?: Readonly<{ halfBeam: number; halfLength: number; outlinePower?: number }>;
}

export function createRealisticWaterMesh(
  ocean: SpectralOcean,
  maps: SeaMaps,
  mirror: ISeaMirror | undefined,
  options: IRealisticWaterOptions = {},
): IRealisticWaterSurface {
  const lake = options.lake;
  const cheap = options.software === true;
  const state = options.state ?? SEA_STATE;
  const colors = options.colors ?? LOOK;
  const hullWash = options.hullWash ?? HULL_WASH;
  const outlinePower = options.hullWash?.outlinePower ?? 2;
  const whitecapCoverage = options.whitecapCoverage ?? 1;
  if (!Number.isFinite(whitecapCoverage) || whitecapCoverage < 0 || whitecapCoverage > 1)
    throw new Error("whitecapCoverage must be between zero and one.");
  if (
    ![hullWash.halfBeam, hullWash.halfLength, outlinePower].every(
      (n) => Number.isFinite(n) && n > 0,
    )
  )
    throw new Error("Hull wash dimensions and outlinePower must be positive.");
  const geometry = seaDisc((options.shore?.texture.image.width ?? 0) >= 512);
  const size = ocean.resolution;
  const cascadeCount = ocean.cascades.length;
  const patch = (c: number) => ocean.cascadePatchSize(c);
  const texel = (c: number) => patch(c) / size;

  const seaOrigin = uniform(new Vector2());
  const seaTime = uniform(0);
  const shipOrigin = uniform(new Vector2());
  const shipForward = uniform(new Vector2(0, -1));
  const wakeStrength = uniform(0);
  const sunDirection = uniform(new Vector3(0.4, 0.8, 0.3).normalize());
  const sunRadiance = uniform(new Vector3(...LOOK.sunRadiance));

  // The glitter table: the slope carried by everything a pixel is too far away to resolve.
  const slopeTable = { ...LOOK.slopeTable, nearest: texel(cascadeCount - 1) };
  const table = slopeVarianceTable(
    lake?.energy ??
      seaEnergy(
        state,
        size,
        ocean.cascades.map((_, c) => patch(c)),
      ),
    slopeTable,
  );
  // A uniform array, not a storage buffer: a device made with the default limits allows eight
  // storage buffers in the fragment stage, and the slope and foam grids below already use seven.
  const tableBuffer = uniformArray(Array.from(table), "float");

  const material = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.2 });

  // The rest position of this fragment, straight from the disc's own attribute. `positionLocal` is
  // overwritten by `positionNode`, so reading it in the fragment would hand back the displaced one.
  const rest = varying(
    vec2(positionGeometry.x.add(seaOrigin.x), positionGeometry.z.add(seaOrigin.y)),
  );
  const coords = lake ? rest.sub(lake.offset) : rest;
  const restX = coords.x;
  const restZ = coords.y;

  // Geometry: the cascades the mesh can resolve. The finest is a few centimetres tall and only
  // matters beside the hull, so it fades out with distance rather than aliasing across the disc.
  const eye = cameraPosition.sub(positionWorld);
  const distance = eye.length();
  const rangeToRest = cameraPosition.sub(vec3(rest.x, 0, rest.y)).length();
  const displacementAt = (c: number, weight: Node<"float">) =>
    sampleBilinear(ocean.cascadeDisplacement(c), size, patch(c), restX, restZ).xyz.mul(weight);
  let offset = displacementAt(0, float(1));
  for (let c = 1; c < cascadeCount; c += 1) {
    const fade =
      c === cascadeCount - 1 ? oneMinus(smoothstep(float(8), float(28), rangeToRest)) : float(1);
    offset = offset.add(displacementAt(c, fade));
  }
  const coast = options.shore
    ? shoreNodes(
        options.shore,
        vec2(positionGeometry.x, positionGeometry.z).add(seaOrigin),
        seaTime,
      )
    : undefined;
  if (coast) offset = offset.mul(coast.attenuation).add(coast.offset);
  const local = ocean.physics?.map.rippleAt(rest);
  if (local) offset = offset.add(vec3(0, local.x, 0));
  material.positionNode = positionLocal.add(offset);

  // The pixel's size on the water as the square root of its area. At a grazing view a pixel is a
  // long thin strip: its long side would fade every crest running across the view and spend it as
  // roughness in all directions, which widens the glitter path sideways and blurs the far sea.
  const footprint = positionWorld.dFdx().length().mul(positionWorld.dFdy().length()).sqrt();

  // What a pixel can resolve: each cascade contributes its slope while the pixel is finer than the
  // cascade's own texel, and is faded out above that. The fade is not a loss: the table below hands
  // the same variance back as roughness.
  // Interpolate the long swell and its cross derivatives with the displaced mesh.
  // Three displacement grids + one slope + two shear + two foam = eight vertex bindings.
  const swell = options.optics
    ? varying(sampleBilinear(maps.slope(0), size, patch(0), restX, restZ))
    : undefined;
  const shear = options.optics
    ? FOAM.cascades.map((c) =>
        varying(sampleBilinear(maps.shear(c), size, patch(c), restX, restZ).x),
      )
    : undefined;
  const surface = Fn(() => {
    const slope = vec2(0, 0).toVar();
    const jxx = float(0).toVar();
    const jzz = float(0).toVar();
    const jxz = float(0).toVar();
    for (let c = 0; c < cascadeCount; c += 1) {
      const weight = oneMinus(smoothstep(float(texel(c) * 0.5), float(texel(c) * 2), footprint));
      const read = (
        c === 0 && swell ? swell : sampleBilinear(maps.slope(c), size, patch(c), restX, restZ)
      ).mul(weight);
      slope.addAssign(read.xy);
      jxx.addAssign(read.z);
      jzz.addAssign(read.w);
      // The shear matters only where foam is drawn from the Jacobian; the finest cascade's is a
      // few millimetres and its buffer would be the ninth storage binding.
      if (FOAM.cascades.includes(c))
        jxz.addAssign(
          (
            shear?.[FOAM.cascades.indexOf(c)] ??
            sampleBilinear(maps.shear(c), size, patch(c), restX, restZ).x
          ).mul(weight),
        );
    }
    const jx = max(jxx.add(1), 0.15);
    const jz = max(jzz.add(1), 0.15);
    const jacobian = jxx.add(1).mul(jzz.add(1)).sub(jxz.mul(jxz));
    return vec3(slope.x.div(jx), slope.y.div(jz), jacobian);
  })().toVar();

  let worldSlope = coast
    ? surface.xy.mul(coast.surf.w.mul(0.59).add(0.41)).add(coast.surf.xy)
    : vec2(surface.x, surface.y);
  if (lake) {
    // Cross the short FFT band at Sierra's two oblique angles. Fade each out before
    // its wavelength falls below a pixel, reusing the grid and its animated phase.
    const band = maps.slope(cascadeCount - 1);
    const fine = coords.add(worldSlope.mul(0.061));
    const crossing = (x: number, z: number, period: number, gain: number) => {
      const u = fine.x.mul(x).sub(fine.y.mul(z));
      const v = fine.x.mul(z).add(fine.y.mul(x));
      const h = sampleBilinear(band, size, period, u, v).xy;
      const dx = period / size;
      return vec2(h.x.mul(x).add(h.y.mul(z)), h.y.mul(x).sub(h.x.mul(z))).mul(
        oneMinus(smoothstep(float(dx * 0.5), float(dx * 2.5), footprint)).mul(gain),
      );
    };
    worldSlope = worldSlope
      .add(crossing(0.891, 0.454, 0.962, 0.54))
      .add(crossing(0.2079, 0.9781, 2.67, 0.74));
  }
  if (local) worldSlope = worldSlope.add(local.yz);
  const jacobian = surface.z;

  if (!cheap) {
    material.normalNode = transformNormalToView(
      vec3(worldSlope.x.negate(), 1, worldSlope.y.negate()).normalize(),
    );
  }

  // The unresolved slope, as roughness. `alpha = sqrt(mean-square slope)`, and three's roughness is
  // `sqrt(alpha)`, so the fourth root of the table entry.
  const tableIndex = footprint
    .max(slopeTable.nearest)
    .div(slopeTable.nearest)
    .log()
    .div(Math.log(slopeTable.farthest / slopeTable.nearest))
    .clamp(0, 1)
    .mul(LOOK.slopeTable.count - 1);
  const lower = tableIndex.floor();
  const entry = (index: Node<"uint">) => tableBuffer.element(index) as unknown as Node<"float">;
  const unresolved = mix(
    entry(lower.toUint()),
    entry(
      lower
        .add(1)
        .min(LOOK.slopeTable.count - 1)
        .toUint(),
    ),
    tableIndex.sub(lower),
  );

  // Foam: persistent grids, near (fine) and far (coarse), thresholded by a tearing pattern so it is
  // patches with water between them rather than a decal.
  const nearFoam = !whitecapCoverage
    ? float(0)
    : sampleBilinearFloat(maps.foam(0), size, patch(FOAM.cascades[0] as number), restX, restZ);
  const farFoam = !whitecapCoverage
    ? float(0)
    : sampleBilinearFloat(maps.foam(1), size, patch(FOAM.cascades[1] as number), restX, restZ);
  const foamBlend = smoothstep(float(60), float(220), distance);
  const fresh = saturate(float(FOAM.freshThreshold).sub(jacobian).mul(FOAM.gain));
  // Breaking water is on the crests: foam from the grids is gated to the part of the surface above
  // the mean level, so it sits on tops of waves instead of lying in troughs as confetti.
  const crestGate = smoothstep(
    float((state.waveHeight ?? 1) * -0.05),
    float((state.waveHeight ?? 1) * 0.12),
    positionWorld.y,
  );
  // A crest breaking now is on a crest wherever the swell has carried it, so only the grids' older
  // foam is gated.
  const cover = max(
    mix(
      options.optics ? varying(nearFoam) : nearFoam,
      options.optics ? varying(farFoam) : farFoam,
      foamBlend,
    ).mul(crestGate),
    fresh.mul(oneMinus(foamBlend)),
  ).mul(whitecapCoverage);
  const drift = vec2(restX, restZ).add(seaTime.mul(vec2(0.07, -0.04)));
  const grain = mx_noise_float(drift.mul(5.3));
  const pattern = coast
    ? texture(coast.foam, drift.mul(0.11)).r.mul(0.72).add(0.16)
    : mx_noise_float(drift.mul(0.86)).mul(0.33).add(grain.mul(0.18)).add(0.5);
  const edge = pattern.fwidth().add(0.03);
  const soft = float(0.05).add(oneMinus(saturate(cover)).mul(0.14));
  const whitecap = smoothstep(
    oneMinus(cover).sub(edge).sub(soft),
    oneMinus(cover).add(edge).add(soft),
    pattern,
  )
    .mul(smoothstep(float(0), float(0.5), cover))
    .clamp(0, 1);

  // The wake, computed rather than drawn: the surface knows its own world position, so it can be
  // told where a hull is and work out whether it is standing in its wake. Everything is in the
  // hull's frame, so the wedge is a comparison rather than a rotation.
  const toShip = vec2(positionWorld.x.sub(shipOrigin.x), positionWorld.z.sub(shipOrigin.y));
  const starboard = vec2(shipForward.y.negate(), shipForward.x);
  const astern = dot(toShip, shipForward).negate();
  const across = abs(dot(toShip, starboard));
  const halfWidth = astern.mul(WAKE.spread).add(WAKE.waist);
  const churn = smoothstep(halfWidth.mul(0.62), halfWidth.mul(0.12), across).mul(0.6);
  const arms = smoothstep(halfWidth.mul(0.5), float(0), abs(across.sub(halfWidth)));
  const reach = smoothstep(float(WAKE.length), float(0), astern);
  const begins = smoothstep(float(-1.4), float(1.6), astern);
  const tear = smoothstep(float(0.35), float(0.7), pattern);
  const wake = max(churn, arms).mul(reach).mul(begins).mul(wakeStrength).mul(tear).mul(0.78);
  const plan = vec2(abs(astern).div(hullWash.halfLength), across.div(hullWash.halfBeam));
  const contour =
    outlinePower === 2
      ? plan.length()
      : plan.x
          .pow(outlinePower)
          .add(plan.y.pow(outlinePower))
          .pow(1 / outlinePower);
  const wash = smoothstep(float(1.34), float(0.94), contour).mul(
    smoothstep(float(0.62), float(0.94), contour),
  );
  const bow = smoothstep(float(-1.4), float(-2.5), astern)
    .mul(smoothstep(float(-5), float(-3.5), astern))
    .mul(smoothstep(float(1.3), float(0.2), across))
    .mul(wakeStrength)
    .mul(tear);
  const broken = max(max(wake, bow), wash.mul(tear).mul(wakeStrength));
  const caps = whitecapCoverage ? max(whitecap, broken) : broken;
  let foamMask = caps;
  if (coast) {
    // OceanSurface.js: transport the whitewater at front speed with two cross-faded phases.
    const t = seaTime.div(2.5).fract();
    const tile = texture(coast.foam);
    const lace = (f: Node<"float">, offset: number) =>
      tile.sample(
        positionWorld.xz
          .sub(coast.flow.mul(f.mul(2.5)))
          .mul(0.15)
          .add(offset),
      );
    const bubbles = mix(lace(t, 0), lace(t.add(0.5).fract(), 0.43), t.mul(2).sub(1).abs());
    const patternAtFront = bubbles.r
      .mul(0.3)
      .add(bubbles.g.mul(0.45))
      .add(tile.sample(positionWorld.xz.mul(0.023).add(0.5)).r.mul(0.25));
    const edge = oneMinus(smoothstep(float(0.005), float(0.09), coast.depth)).mul(0.86);
    const cover = max(coast.surf.z.mul(1.22), edge.mul(pattern.mul(1.4))).clamp();
    const froth = smoothstep(float(1), float(1.45), patternAtFront.add(cover.mul(1.1))).mul(
      cover.sqrt(),
    );
    foamMask = max(
      caps.mul(coast.surf.w),
      froth.max(cover.mul(0.22)).mul(bubbles.g.mul(0.63).add(0.45)),
    );
  }

  if (local) {
    const churn = local.w.sqrt().mul(pattern.mul(1.5).add(0.3)).clamp();
    foamMask = max(foamMask, churn.mul(smoothstep(float(0.08), float(0.55), churn)));
  }
  // Colour by height, deep in the troughs and lit on the shoulders. These bands are metres of wave
  // height, so they move with `waveHeight`.
  const height = positionWorld.y;
  const reference = float(state.waveHeight ?? 1);
  const shade = smoothstep(reference.mul(-0.45), reference.mul(0.4), height);
  const optics = options.optics;
  let water = mix(color(colors.deep), color(colors.shallow), shade);
  let refracted: Node<"vec3"> | undefined;
  if (optics) {
    const body = optics.scatter.mul(shade.add(1.32));
    // Remove the view tilt from the refraction bend. Taper before sampling beyond the viewport.
    const edgeUV = screenUV.min(screenUV.oneMinus());
    const shift = lake
      ? normalView.xy
          .sub(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xy)
          .mul(0.041)
          .mul(smoothstep(float(0), float(0.055), edgeUV.x.min(edgeUV.y)))
      : normalView.xy.mul(0.016);
    const path = coast
      ? coast.depth.mul(1.3).div(eye.normalize().y.abs().max(0.32))
      : (options.capture?.thicknessAt(shift) ?? float(64));
    // The water pass records view-space thickness. A refracted ray is shorter than a grazing sightline.
    const viewY = eye.normalize().y.abs();
    const drop = lake
      ? (coast?.depth ??
        mix(path.mul(viewY.max(0.04)), path, smoothstep(float(20), float(24), path)))
      : path;
    const inland = lake
      ? lakeLight(
          lake,
          drop.div(viewY.pow(2).mul(0.56278).add(0.43722).sqrt()),
          drop,
          sunDirection,
          optics.absorption,
          optics.scatter,
          optics.turbidity,
        )
      : undefined;
    const transmission =
      inland?.transmission ?? optics.absorption.add(optics.turbidity).mul(path.negate()).exp();
    if (options.capture) {
      material.transparent = true;
      const depth = coast?.depth ?? drop;
      const bed = positionWorld.sub(
        eye.normalize().mul(depth.div(eye.normalize().y.abs().max(0.32))),
      );
      const flux = optics.light.at?.(bed, depth) ?? float(0);
      refracted = options.capture
        .refractionAt(shift)
        .min(vec3(1.4))
        .mul(transmission)
        .mul(
          flux
            .mul(options.caustics ?? 1)
            .add(1)
            .max(0),
        );
      water = inland?.body ?? body.mul(transmission.oneMinus());
    } else water = mix(body, vec3(0.48, 0.43, 0.31), transmission);
  }
  const toEye = eye.normalize();
  const fresnelOf = (normal: Node<"vec3">) =>
    pow(oneMinus(saturate(dot(normal, toEye))), float(5))
      .mul(0.97963)
      .add(0.02037);
  // Light that enters the water is light the surface did not reflect: the body is lit by what
  // Fresnel leaves, so at a grazing view the sea is its reflection, not its colour. Taken from a
  // partly smoothed normal, because the ripples finer than a pixel still face the eye.
  const film = lake ? filmFresnel(lake) : undefined;
  const filter = film?.div(fresnelOf(normalWorld).max(0.02)).clamp(0.04, 1.5);
  const transmitted = oneMinus(
    film ?? fresnelOf(mix(normalWorld, vec3(0, 1, 0), 0.45).normalize()),
  );
  material.colorNode = cheap
    ? water
    : mix(water.mul(transmitted), optics ? optics.foam : color(colors.foam), foamMask.mul(0.95));

  let emission: Node<"vec3"> = vec3(0);
  if (!cheap) {
    // Light coming through a thin backlit crest: it needs a face turned away from the sun, a
    // height near the surface and the eye looking nearly into the sun, and it fades with distance.
    const crest = saturate(height.sub(reference.mul(0.05)).div(reference.mul(0.8)));
    const toSun = pow(max(dot(sunDirection, toEye.negate()), 0), float(4));
    const thin = pow(saturate(dot(sunDirection, normalWorld).mul(-0.5).add(0.5)), float(3));
    const glow = crest
      .mul(crest)
      .mul(toSun)
      .mul(thin)
      .mul(distance.div(-600).exp())
      .mul(LOOK.subsurfaceGain);
    const tint = new Color(LOOK.subsurface);
    const subsurface = vec3(tint.r, tint.g, tint.b)
      .mul(sunRadiance)
      .mul(glow)
      .mul(oneMinus(foamMask));

    // The hull, the marks and the headland, in the water, sharp: the one thing a prefiltered
    // environment cannot do. Fresnel decides how much, as it does for the sky.
    const fresnel = film ?? fresnelOf(normalWorld);
    emission =
      mirror === undefined
        ? subsurface
        : subsurface.add(
            mirror
              .reflectionAt(normalWorld.xz.mul(0.02))
              .mul(LOOK.mirrorGain)
              .mul(fresnel)
              .mul(oneMinus(foamMask.mul(0.75))),
          );
  }

  if (refracted) emission = emission.add(refracted.mul(transmitted).mul(oneMinus(foamMask)));
  if (optics && options.underwater) {
    material.side = DoubleSide;
    material.forceSinglePass = true;
    const window = smoothstep(float(0.62), float(0.72), dot(normalWorld, toEye).abs());
    const backlight = dot(normalWorld, sunDirection).abs().mul(0.8).add(0.25);
    const below = mix(
      optics.scatter.mul(backlight).mul(1.8),
      vec3(0.38, 0.72, 0.87).mul(backlight),
      window,
    );
    material.colorNode = frontFacing.select(material.colorNode, vec3(0));
    emission = frontFacing.select(emission, below);
  }
  if (!cheap || refracted || options.underwater) material.emissiveNode = emission;
  // Roughness is spent, not lost: the unresolved slope reappears here, and broken water is not a
  // mirror either.
  if (!cheap) {
    const { near, far, from, to } = LOOK.capillarySlope;
    const capillary = smoothstep(float(from), float(to), distance).mul(far).add(near);
    const variance = lake
      ? normalView
          .dFdx()
          .length()
          .pow(2)
          .add(normalView.dFdy().length().pow(2))
          .mul(0.039)
          .min(0.0034)
          .add(smoothstep(float(8), float(50), distance).mul(0.028).add(0.009).pow(2))
      : capillary;
    const filtered = unresolved.max(0).add(variance).sqrt().sqrt();
    material.roughnessNode = max(filtered, foamMask.mul(0.9));
  }

  // The sun's glint, the sky's mirror image and the foam's light are the sea's own; see the model.
  material.setupLightingModel = () => new SeaLightingModel(foamMask, filter);

  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "realistic-sea-surface";

  return {
    mesh,
    advance(elapsed: number): void {
      seaTime.value = elapsed;
      maps.advance(elapsed);
    },
    wake(x: number, z: number, forwardX: number, forwardZ: number, strength: number): void {
      shipOrigin.value.set(x, z);
      shipForward.value.set(forwardX, forwardZ);
      wakeStrength.value = Math.max(0, Math.min(1, strength));
    },
    // Snapped to whole metres: following continuously would slide every vertex through the wave
    // field by a fraction of its size each frame and the surface would crawl.
    follow(x: number, z: number): void {
      const snappedX = Math.round(x);
      const snappedZ = Math.round(z);
      mesh.position.set(snappedX, 0, snappedZ);
      seaOrigin.value.set(snappedX, snappedZ);
    },
    setSun(direction, radiance): void {
      const length = Math.hypot(direction[0], direction[1], direction[2]);
      if (!(length > 0) || !Number.isFinite(length))
        throw new Error("Realistic ocean sun direction must be a finite, non-zero vector.");
      sunDirection.value.set(direction[0] / length, direction[1] / length, direction[2] / length);
      if (radiance !== undefined) sunRadiance.value.set(...radiance);
    },
    reset(): void {
      maps.reset();
    },
    dispose(): void {
      mirror?.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
