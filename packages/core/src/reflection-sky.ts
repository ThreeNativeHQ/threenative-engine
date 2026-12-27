import {
  ClampToEdgeWrapping,
  Color,
  type ColorRepresentation,
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  RGBAFormat,
  RepeatWrapping,
  type Vector3Like,
} from "three";

/** Everything the picture is made of. The five required values are the light of the scene. */
export interface IReflectionSkyOptions {
  /** From the ground toward the sun; any length. */
  readonly sunDirection: Vector3Like;
  /** The sun's glow, and the colour of its path on the ground. */
  readonly sunColor: ColorRepresentation;
  /** The sky at the horizon. */
  readonly lowColor: ColorRepresentation;
  /** The sky higher up. */
  readonly highColor: ColorRepresentation;
  readonly groundColor: ColorRepresentation;
  readonly width?: number;
  readonly height?: number;
  /** Moves the cloud, ground and sparkle noise. */
  readonly seed?: number;
  /** Cells of the broad cloud noise around the horizon and from nadir to zenith. */
  readonly cloudPatches?: readonly [number, number];
  /** Cells of the fine cloud noise, and its share of the cloud from 0 to 1. */
  readonly cloudDetail?: readonly [number, number];
  readonly cloudDetailShare?: number;
  /** The amount of bright cloud: a higher power leaves less of it. */
  readonly cloudCurve?: number;
  /** Contrast: the sky's brightness inside the thickest shade and inside the brightest break. */
  readonly cloudDark?: number;
  readonly cloudLight?: number;
  /** Elevation in radians at which the sky has its high colour. */
  readonly gradientTop?: number;
  /** Brightness toward the zenith, and the elevations in radians between which it falls to that. */
  readonly zenithShade?: number;
  readonly zenithRange?: readonly [number, number];
  /** Share of the low colour at the horizon, and how fast it ends going up. */
  readonly horizonHaze?: readonly [number, number];
  /** Extra brightness of the clear line under the cloud, and how fast it ends going up. */
  readonly horizonLine?: readonly [number, number];
  readonly groundPatches?: readonly [number, number];
  /** Brightness of the darkest and lightest ground patch. */
  readonly groundDark?: number;
  readonly groundLight?: number;
  /** Share of the low sky colour that the ground mirrors at the horizon, and how fast it ends going down. */
  readonly groundSky?: readonly [number, number];
  /** Brightness at the feet, and how fast it recovers toward the horizon. */
  readonly groundNear?: readonly [number, number];
  /** Strength of the sun's path on the wet ground; 0 for dry ground. */
  readonly groundShine?: number;
  /** Tightness of that path around the sun's bearing, and how fast it ends toward the feet. */
  readonly shineShape?: readonly [number, number];
  readonly shinePatches?: readonly [number, number];
  /** Scales the sun's glow. */
  readonly sunGlow?: number;
  /** How far below the horizon the glow still shows, as an elevation in radians. */
  readonly glowDip?: number;
  /** Three glow lobes, each a gain and a power of the cosine to the sun: wide, middle, disc. */
  readonly sunLobes?: readonly [number, number, number, number, number, number];
}

/** The documented defaults: an overcast, broken sky over wet sand. */
const DEFAULTS = {
  width: 256,
  height: 128,
  seed: 0,
  cloudPatches: [9, 11],
  cloudDetail: [23, 27],
  cloudDetailShare: 0.4,
  cloudCurve: 1.6,
  cloudDark: 0.28,
  cloudLight: 1.75,
  gradientTop: 0.5,
  zenithShade: 0.62,
  zenithRange: [0.2, 1.4],
  horizonHaze: [0.8, 11],
  horizonLine: [1.1, 9],
  groundPatches: [31, 40],
  groundDark: 0.35,
  groundLight: 0.95,
  groundSky: [0.75, 8],
  groundNear: [0.4, 1.6],
  groundShine: 5,
  shineShape: [60, 2.2],
  shinePatches: [60, 90],
  sunGlow: 1,
  glowDip: 0.02,
  sunLobes: [0.9, 14, 3, 90, 6, 420],
} as const;

/** The flat list the C++ kernel reads; the order is `engine/assets/reflection_sky.h`. */
export function reflectionSkyValues(options: IReflectionSkyOptions): number[] {
  const o = { ...DEFAULTS, ...options };
  const rgb = (color: ColorRepresentation) => {
    const c = new Color(color);
    return [c.r, c.g, c.b];
  };
  const { x, y, z } = o.sunDirection;
  const values = [
    x,
    y,
    z,
    ...rgb(o.sunColor),
    o.sunGlow,
    ...rgb(o.lowColor),
    ...rgb(o.highColor),
    ...rgb(o.groundColor),
    o.seed,
    ...o.cloudPatches,
    ...o.cloudDetail,
    o.cloudDetailShare,
    o.cloudCurve,
    o.cloudDark,
    o.cloudLight,
    o.gradientTop,
    o.zenithShade,
    ...o.zenithRange,
    ...o.horizonHaze,
    ...o.horizonLine,
    ...o.groundPatches,
    o.groundDark,
    o.groundLight,
    ...o.groundSky,
    ...o.groundNear,
    o.groundShine,
    ...o.shineShape,
    ...o.shinePatches,
    o.glowDip,
    ...o.sunLobes,
  ];
  if (values.length !== 53 || !values.every(Number.isFinite))
    throw new Error("reflectionSkyTexture: every value must be a finite number.");
  if (x === 0 && y === 0 && z === 0)
    throw new Error("reflectionSkyTexture: sunDirection must not be zero.");
  return values;
}

/**
 * The C++ kernel's loop for plain three.js, which has no engine to run it. It is the same arithmetic in
 * the same order; `engine/assets/reflection_sky.h` changes with it.
 */
function paint(v: readonly number[], width: number, height: number, out: Uint16Array): void {
  const at = (i: number) => v[i] as number;
  const length = Math.sqrt(at(0) * at(0) + at(1) * at(1) + at(2) * at(2));
  const sx = at(0) / length;
  const sy = at(1) / length;
  const sz = at(2) / length;
  const flat = Math.hypot(sx, sz);
  const seed = at(16);
  const mix = (a: number, b: number, t: number) => (1 - t) * a + t * b;
  const step = (x: number, from: number, to: number) => {
    const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const c = [0, 0, 0];
  for (let j = 0; j < height; j++) {
    const row = (j + 0.5) / height;
    const up = (row - 0.5) * Math.PI;
    const cosUp = Math.cos(up);
    const sinUp = Math.sin(up);
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width;
      const turn = (u - 0.5) * 2 * Math.PI;
      // Smooth noise that closes around the horizon.
      const patches = (grid: number, salt: number) => {
        const across = at(grid);
        const x = u * across;
        const y = row * at(grid + 1);
        const cx = Math.floor(x);
        const cy = Math.floor(y);
        const hash = (k: number, l: number) => {
          const s =
            Math.sin((((k % across) + across) % across) * 127.1 + l * 311.7 + salt + seed) *
            43758.5453;
          return s - Math.floor(s);
        };
        const a = step(x - cx, 0, 1);
        const b = step(y - cy, 0, 1);
        return mix(
          mix(hash(cx, cy), hash(cx + 1, cy), a),
          mix(hash(cx, cy + 1), hash(cx + 1, cy + 1), a),
          b,
        );
      };
      const rx = Math.cos(turn) * cosUp;
      const rz = Math.sin(turn) * cosUp;
      const near = Math.max(0, rx * sx + sinUp * sy + rz * sz);
      if (up > 0) {
        const cloud = (1 - at(21)) * patches(17, 3) + at(21) * patches(19, 9);
        const gradient = step(up, 0, at(25));
        const brightness =
          mix(at(23), at(24), cloud ** at(22)) * mix(1, at(26), step(up, at(27), at(28)));
        const hazed = Math.exp(-up * at(30)) * at(29);
        const lift = 1 + at(31) * Math.exp(-up * at(32)); // the clear line under the cloud
        for (let k = 0; k < 3; k++) {
          const low = at(7 + k);
          const lit = (low + (at(10 + k) - low) * gradient) * brightness;
          c[k] = (lit + (low - lit) * hazed) * lift;
        }
      } else {
        // Wet ground: dark at the feet, and it takes more of the sky toward the horizon.
        const side = flat > 0 ? Math.max(0, (rx * sx + rz * sz) / flat / Math.max(1e-3, cosUp)) : 0;
        const patch = mix(at(35), at(36), patches(33, 5));
        const sky = at(37) * Math.exp(up * at(38));
        const far = mix(at(39), 1, Math.exp(up * at(40)));
        const shine = side ** at(42) * Math.exp(up * at(43)) * patches(44, 7);
        for (let k = 0; k < 3; k++) {
          const wet = at(13 + k) * patch;
          c[k] = (wet + (at(7 + k) - wet) * sky) * far + at(3 + k) * shine * at(41); // the sun's path
        }
      }
      let glow = 0;
      if (up > -at(46)) for (let k = 47; k < 53; k += 2) glow += near ** at(k + 1) * at(k);
      glow *= at(6);
      const texel = (j * width + i) * 4;
      for (let k = 0; k < 3; k++) {
        const radiance = (c[k] as number) + at(3 + k) * glow;
        out[texel + k] = DataUtils.toHalfFloat(Math.min(Math.max(radiance, 0), 65504));
      }
      out[texel + 3] = 0x3c00; // 1
    }
  }
}

/** The method the owned engine puts on `DataTexture`; `runtime-native/src/engine/abi/bindings_material.cpp`. */
export const FILL_REFLECTION_SKY_HOOK = "__tnFillReflectionSky";

/**
 * Paint a reflection environment for metal and wet surfaces: dark ground, a bright horizon, broken cloud,
 * the sun's glow and its path on the ground, in linear half floats. Call it once, at load.
 */
export function reflectionSkyTexture(options: IReflectionSkyOptions): DataTexture {
  const values = reflectionSkyValues(options);
  const { width, height } = { ...DEFAULTS, ...options };
  for (const size of [width, height])
    if (!Number.isInteger(size) || size < 2 || size > 4096)
      throw new Error(
        "reflectionSkyTexture: width and height must be whole numbers from 2 to 4096.",
      );
  const texture = new DataTexture(null, width, height, RGBAFormat, HalfFloatType);
  // Set, not passed: the owned engine's DataTexture constructor reads no argument after the type.
  texture.mapping = EquirectangularReflectionMapping;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.colorSpace = LinearSRGBColorSpace;
  const engine = texture as DataTexture & { __tnFillReflectionSky?: (values: number[]) => void };
  if (engine[FILL_REFLECTION_SKY_HOOK]) engine[FILL_REFLECTION_SKY_HOOK](values);
  else {
    const data = new Uint16Array(width * height * 4);
    paint(values, width, height, data);
    texture.image.data = data;
  }
  texture.needsUpdate = true;
  return texture;
}
