// Generated for you: ordinary Three.js; ThreeNative does not read this file.
//
// Traced reflections: what a smooth surface shows of the scene, from the scene's triangles and not from
// the screen. The `ssr` stage finds a hit among the pixels the camera drew, so a ray that leaves the frame,
// or reaches the far side of an object, meets the camera-facing pixel near the silhouette (lit, wrong side).
// This stage walks `TracedReflections` (the engine mechanism) for the exact surface, then lights
// that surface here. How a hit is lit is a look, so it lives in this file and not in the package.
//
// Unreal traces dedicated reflection rays for roughness up to 0.4 and lights each hit from its surface cache
// (Engine/Source/Runtime/Renderer/Private/Lumen/LumenReflectionTracing.cpp). Without a surface cache the hit
// takes the sun with one shadow ray, the world-space radiance cache for the bounce, and its own emission.

import type { DirectionalLight, PerspectiveCamera, PointLight, SpotLight, Texture } from "three";
import { HalfFloatType, SRGBColorSpace } from "three";
import {
  Fn,
  If,
  clamp,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  pow,
  reflect,
  rtt,
  saturate,
  select,
  smoothstep,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import type { TracedReflections } from "../render/traced-reflections.js";
import { giCache } from "./gi-registry.js";

/** The traced scene the reference scene registers, read by the `ssr` stage when it builds. */
export const reflectionTrace: {
  current?: TracedReflections;
  /** The scene's point and spot lamps: each lights a hit like the sun (the scene registers them with the trace). */
  lamps?: readonly (PointLight | SpotLight)[];
} = {};

export interface ITracedReflectionStage {
  readonly trace: TracedReflections;
  /** The scene camera the pass draws with: a post quad has its own, so the stage reads this one every render. */
  readonly camera: PerspectiveCamera;
  /** The sun, for the hit's direct light. Unset: a hit takes only the cache and its own emission. */
  readonly sun?: DirectionalLight;
  /**
   * The point and spot lamps, for the hit's direct light: each lights a hit through one shadow ray, as the sun does. Unreal's
   * surface cache takes the direct light of every light in the scene, not only the sun
   * (Engine/Source/Runtime/Renderer/Private/Lumen/LumenSceneDirectLighting.cpp).
   */
  readonly lamps?: readonly (PointLight | SpotLight)[];
  /** The lit frame, the scene pass's depth, view-space normal, metalness (r) and roughness (g). */
  readonly base: TextureNode;
  readonly depth: TextureNode;
  readonly normal: TextureNode;
  readonly metalness: TextureNode;
  readonly roughness: TextureNode;
  /** The surface's own colour (the scene pass's `diffuseColor`), which tints a metal's reflection. */
  readonly albedo?: TextureNode;
  /** The frame's exposure multiplier: scene light times this is what the chain holds. */
  readonly gain: Node<"float">;
  /** Metres a ray travels before it counts as a miss. Unset: the whole scene, and no fade. */
  readonly maxDistance?: number;
  readonly resolutionScale?: number;
  /**
   * The sky light a hit takes when no world-space radiance cache is registered: E / pi on the six axes
   * (+X, -X, +Y, -Y, +Z, -Z), from `skyAmbientCube`. Unset: a hit in shadow is black.
   */
  readonly skyIrradiance?: readonly (readonly [number, number, number])[];
}

/** The environment's pixels as linear radiance per channel, or undefined when they are not on the CPU. */
function linearPixels(
  environment: Texture | null | undefined,
): { width: number; height: number; at: (index: number) => number } | undefined {
  const image = environment?.image as
    | { data?: ArrayLike<number>; width?: number; height?: number }
    | undefined;
  const data = image?.data;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (data === undefined || width < 1 || height < 1 || data.length < width * height * 4)
    return undefined;
  if (data instanceof Float32Array) return { width, height, at: (index) => data[index] ?? 0 };
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) return undefined;
  const srgb = environment?.colorSpace === SRGBColorSpace;
  // A byte has 256 values, so each is decoded once.
  const linear = Float64Array.from({ length: 256 }, (_, byte) => {
    const v = byte / 255;
    if (!srgb) return v;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return { width, height, at: (index) => linear[data[index] ?? 0] as number };
}

/**
 * The sky light a surface facing each axis receives, E / pi on +X, -X, +Y, -Y, +Z, -Z, from an equirectangular
 * environment whose pixels are on the CPU (a `DataTexture`): Unreal lights a reflection hit with the sky light
 * among the rest (Lumen's surface cache carries it). Undefined when the pixels are not readable (an image, a GPU
 * target): the hit then takes no sky light.
 */
export function skyAmbientCube(
  environment: Texture | null | undefined,
  intensity = 1,
): [number, number, number][] | undefined {
  const pixels = linearPixels(environment);
  if (pixels === undefined) return undefined;
  const { width, height } = pixels;
  // +X, -X, +Y, -Y, +Z, -Z: a direction lights the axis on its own side of each component by that component.
  const sums = Array.from({ length: 6 }, () => [0, 0, 0] as [number, number, number]);
  // three's equirectUV: u = atan2(z, x) / 2pi + 0.5, v = asin(y) / pi + 0.5, with row 0 at v = 0 (no flip).
  const turns = Array.from({ length: width }, (_, column) => {
    const azimuth = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
    return [Math.cos(azimuth), Math.sin(azimuth)] as const;
  });
  const add = (axis: number, cosine: number, weight: number, r: number, g: number, b: number) => {
    const sum = sums[2 * axis + (cosine >= 0 ? 0 : 1)] as [number, number, number];
    const share = Math.abs(cosine) * weight;
    sum[0] += r * share;
    sum[1] += g * share;
    sum[2] += b * share;
  };
  for (let row = 0; row < height; row++) {
    const elevation = ((row + 0.5) / height - 0.5) * Math.PI;
    const level = Math.cos(elevation);
    const up = Math.sin(elevation);
    // The texel's solid angle, (2 pi / width) (pi / height) cos(elevation), over pi.
    const weight = (2 * Math.PI * level * intensity) / (width * height);
    let at = row * width * 4;
    for (const [x, z] of turns) {
      const r = pixels.at(at);
      const g = pixels.at(at + 1);
      const b = pixels.at(at + 2);
      add(0, level * x, weight, r, g, b);
      add(1, up, weight, r, g, b);
      add(2, level * z, weight, r, g, b);
      at += 4;
    }
  }
  return sums;
}

/** With a `maxDistance`, a hit's reflection fades out over the last half of the reach, so a far surface does not pop. */
const FADE_FROM = 0.5;
/** Depth buffers lose precision with distance, so the ray starts off the surface by more the farther it is. */
const START_OFFSET = 0.01;
const START_OFFSET_PER_METRE = 0.004;
/** The shadow ray starts this far off the hit, along its normal. */
const SHADOW_OFFSET = 0.02;
const SHADOW_FAR = 2000;
const NO_CACHE_RADIANCE = 0;

/** The six-axis sky light at a normal, weighted by the normal's squared components (the ambient cube). */
function ambientCube(
  cube: ITracedReflectionStage["skyIrradiance"],
  normal: Node<"vec3">,
): Node<"vec3"> {
  if (cube === undefined || cube.length !== 6) return vec3(NO_CACHE_RADIANCE);
  const face = (index: number) => vec3(...(cube[index] as [number, number, number]));
  const squared = normal.mul(normal);
  return select(normal.x.greaterThanEqual(0), face(0), face(1))
    .mul(squared.x)
    .add(select(normal.y.greaterThanEqual(0), face(2), face(3)).mul(squared.y))
    .add(select(normal.z.greaterThanEqual(0), face(4), face(5)).mul(squared.z));
}
/** Share of a metal's colour, per unit of roughness, that a hit takes as diffuse: calibrated on the rough metal sphere. */
const METAL_DIFFUSE = 0.12;

/**
 * The delta to add to the lit frame (zero where nothing is traced or the ray finds nothing): for a metal the
 * traced hit replaces the frame's own environment reflection, for a dielectric it adds the Fresnel-weighted
 * reflection. Multiply by `trace.weight(roughness)` before adding. The same shape `ssr` returns.
 */
export function tracedReflections(stage: ITracedReflectionStage): Node<"vec4"> {
  const { camera, trace } = stage;
  const live = (read: () => number): Node<"float"> =>
    uniform(read()).onRenderUpdate(read) as Node<"float">;
  const projection = (index: number) => live(() => camera.projectionMatrix.elements[index] ?? 0);
  const [p00, p11, p02, p12, p22, p32] = [0, 5, 8, 9, 10, 14].map(projection) as [
    Node<"float">,
    Node<"float">,
    Node<"float">,
    Node<"float">,
    Node<"float">,
    Node<"float">,
  ];
  const world = (index: number) => live(() => camera.matrixWorld.elements[index] ?? 0);
  const column = (first: number) => vec3(world(first), world(first + 1), world(first + 2));
  const [right, up, back, at] = [column(0), column(4), column(8), column(12)];
  const direction = (v: Node<"vec3">): Node<"vec3"> =>
    right.mul(v.x).add(up.mul(v.y)).add(back.mul(v.z));

  const sun = stage.sun;
  const sunDirection = vec3(
    live(() => sunVector(sun)[0]),
    live(() => sunVector(sun)[1]),
    live(() => sunVector(sun)[2]),
  );
  const sunRadiance = vec3(
    live(() => (sun === undefined ? 0 : (sun.color.r * sun.intensity) / Math.PI)),
    live(() => (sun === undefined ? 0 : (sun.color.g * sun.intensity) / Math.PI)),
    live(() => (sun === undefined ? 0 : (sun.color.b * sun.intensity) / Math.PI)),
  );

  const lamps = stage.lamps ?? [];
  const lampDirect = (
    lamp: PointLight | SpotLight,
    hit: ReturnType<typeof trace.trace>,
  ): Node<"vec3"> => {
    const lampAt = vec3(
      live(() => lamp.position.x),
      live(() => lamp.position.y),
      live(() => lamp.position.z),
    );
    // three's lamp: colour times candela over the squared distance, windowed to its cut-off distance, then the BRDF's 1/PI.
    const radiance = vec3(
      live(() => (lamp.color.r * lamp.intensity) / Math.PI),
      live(() => (lamp.color.g * lamp.intensity) / Math.PI),
      live(() => (lamp.color.b * lamp.intensity) / Math.PI),
    );
    const cutoff = live(() => lamp.distance);
    const toLamp = lampAt.sub(hit.position);
    const distance = max(length(toLamp), 0.01);
    const direction = toLamp.div(distance);
    const facing = max(dot(hit.normal, direction), 0);
    const window = select(
      cutoff.greaterThan(0),
      pow(saturate(float(1).sub(pow(distance.div(cutoff), 4))), 2),
      float(1),
    );
    let cone: Node<"float"> = float(1);
    if ("angle" in lamp) {
      const axis = vec3(
        live(() => lamp.target.position.x - lamp.position.x),
        live(() => lamp.target.position.y - lamp.position.y),
        live(() => lamp.target.position.z - lamp.position.z),
      );
      const outerCos = live(() => Math.cos(lamp.angle));
      const innerCos = live(() => Math.cos(lamp.angle * (1 - lamp.penumbra)));
      cone = smoothstep(outerCos, innerCos, dot(direction.negate(), normalize(axis)));
    }
    const blocked = float(0).toVar();
    If(facing.greaterThan(0), () => {
      const shadow = trace.trace({
        origin: hit.position.add(hit.normal.mul(SHADOW_OFFSET)),
        direction,
        far: distance.sub(SHADOW_OFFSET),
        anyHit: true,
      });
      blocked.assign(shadow.hit);
    });
    return radiance
      .mul(facing.mul(window).mul(cone).div(distance.mul(distance)))
      .mul(float(1).sub(blocked));
  };

  const graph = Fn(() => {
    const coordinate = uv();
    const result = vec4(0, 0, 0, 0).toVar();
    const depth = stage.depth.r;
    const roughness = stage.roughness.g;
    const gate = depth.lessThan(1).and(roughness.lessThan(trace.maxRoughnessToTrace));
    If(gate, () => {
      // View-space position from depth: depth is (A z + B) / -z, so z = -B / (depth + A).
      const z = p32.negate().div(depth.add(p22));
      const position = vec3(
        z.negate().mul(coordinate.x.mul(2).sub(1).add(p02)).div(p00),
        z.negate().mul(float(1).sub(coordinate.y).mul(2).sub(1).add(p12)).div(p11),
        z,
      );
      const normalView = normalize(stage.normal.xyz);
      const incidentView = normalize(position);
      const normalWorld = direction(normalView);
      const reflected = normalize(reflect(direction(incidentView), normalWorld));
      const start = max(float(START_OFFSET), z.negate().mul(START_OFFSET_PER_METRE));
      const origin = direction(position).add(at).add(normalWorld.mul(start));
      const hit = trace.trace({
        origin,
        direction: reflected,
        ...(stage.maxDistance === undefined ? {} : { far: stage.maxDistance }),
      });
      If(hit.hit.greaterThan(0), () => {
        // The hit's light, in scene units: the sun through one shadow ray, the cache for everything else.
        const facing = max(dot(hit.normal, sunDirection), 0);
        const blocked = float(0).toVar();
        If(facing.greaterThan(0), () => {
          const shadow = trace.trace({
            origin: hit.position.add(hit.normal.mul(SHADOW_OFFSET)),
            direction: sunDirection,
            far: SHADOW_FAR,
            anyHit: true,
          });
          blocked.assign(shadow.hit);
        });
        const sunDirect = sunRadiance.mul(facing).mul(float(1).sub(blocked));
        const direct = lamps.reduce((sum, lamp) => sum.add(lampDirect(lamp, hit)), sunDirect);
        const indirect =
          giCache.irradiance?.(hit.position, hit.normal) ??
          ambientCube(stage.skyIrradiance, hit.normal);
        // A metal has almost no diffuse colour: the sun and the bounce light it only a little, more the rougher it is
        // (Unreal's reflection hit shows a rough metal as a dark shape, not black and not a lit diffuse one).
        const metalShare = hit.roughness.mul(METAL_DIFFUSE);
        const diffuse = hit.albedo.mul(float(1).sub(hit.metalness.mul(float(1).sub(metalShare))));
        const radiance = diffuse.mul(direct.add(indirect)).add(hit.emissive).mul(stage.gain);

        const facingView = clamp(dot(normalView, incidentView.negate()), 0, 1);
        const schlick = float(1).sub(facingView).pow(5);
        const metalness = clamp(stage.metalness.r, 0, 1);
        const tint = stage.albedo === undefined ? vec3(1) : stage.albedo.rgb;
        const f0 = mix(vec3(0.04), tint, metalness);
        const fresnel = f0.add(vec3(1).sub(f0).mul(schlick));
        const frame = stage.base.rgb;
        const delta = mix(radiance.mul(fresnel), radiance.mul(fresnel).sub(frame), metalness);
        const reach =
          stage.maxDistance === undefined
            ? float(1)
            : float(1).sub(smoothstep(FADE_FROM, 1, hit.distance.div(stage.maxDistance)));
        result.assign(vec4(delta.mul(reach), 0));
      });
    });
    return result;
  })();

  const node = rtt(graph, null, null, { type: HalfFloatType }) as Node<"vec4"> & {
    setResolutionScale?: (scale: number) => unknown;
  };
  if (stage.resolutionScale !== undefined && stage.resolutionScale !== 1)
    node.setResolutionScale?.(stage.resolutionScale);
  return node;
}

const toSun = [0, 1, 0] as [number, number, number];
/** The unit vector from the scene toward the sun: where the light sits, seen from where it aims. */
function sunVector(sun: DirectionalLight | undefined): readonly [number, number, number] {
  if (sun === undefined) return toSun;
  const x = sun.position.x - sun.target.position.x;
  const y = sun.position.y - sun.target.position.y;
  const z = sun.position.z - sun.target.position.z;
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}
