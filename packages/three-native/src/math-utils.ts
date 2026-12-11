/**
 * The rest of three r185's number-only `MathUtils` (MIT), verbatim, for the Wasm web back end. The
 * engine binds clamp, lerp, degToRad and euclideanModulo (its registry is the catalog's supported
 * set), and a game written against three calls the others by name (`MathUtils.damp`), so they sit
 * beside the engine class as plain JS and add no engine call.
 */
let seed = 1234567;
const lerp = (x: number, y: number, t: number): number => (1 - t) * x + t * y;
const euclideanModulo = (n: number, m: number): number => ((n % m) + m) % m;
const lut = Array.from({ length: 256 }, (_, i) => (i < 16 ? "0" : "") + i.toString(16));

function normalizationScale(array: { constructor: unknown }): number | undefined {
  switch (array.constructor) {
    case Uint32Array:
      return 4294967295.0;
    case Uint16Array:
      return 65535.0;
    case Uint8Array:
    case Uint8ClampedArray:
      return 255.0;
    case Int32Array:
      return 2147483647.0;
    case Int16Array:
      return 32767.0;
    case Int8Array:
      return 127.0;
    default:
      return undefined;
  }
}

export const mathUtilsExtras = {
  // quality-allow: three's MathUtils constant names.
  // biome-ignore lint/style/useNamingConvention: three's constant names.
  DEG2RAD: Math.PI / 180,
  // quality-allow: three's MathUtils constant names.
  // biome-ignore lint/style/useNamingConvention: three's constant names.
  RAD2DEG: 180 / Math.PI,
  generateUUID(): string {
    const d0 = (Math.random() * 0xffffffff) | 0;
    const d1 = (Math.random() * 0xffffffff) | 0;
    const d2 = (Math.random() * 0xffffffff) | 0;
    const d3 = (Math.random() * 0xffffffff) | 0;
    return (
      `${lut[d0 & 0xff]}${lut[(d0 >> 8) & 0xff]}${lut[(d0 >> 16) & 0xff]}${lut[(d0 >> 24) & 0xff]}-` +
      `${lut[d1 & 0xff]}${lut[(d1 >> 8) & 0xff]}-` +
      `${lut[((d1 >> 16) & 0x0f) | 0x40]}${lut[(d1 >> 24) & 0xff]}-` +
      `${lut[(d2 & 0x3f) | 0x80]}${lut[(d2 >> 8) & 0xff]}-` +
      `${lut[(d2 >> 16) & 0xff]}${lut[(d2 >> 24) & 0xff]}` +
      `${lut[d3 & 0xff]}${lut[(d3 >> 8) & 0xff]}${lut[(d3 >> 16) & 0xff]}${lut[(d3 >> 24) & 0xff]}`
    ).toLowerCase();
  },
  mapLinear: (x: number, a1: number, a2: number, b1: number, b2: number): number =>
    b1 + ((x - a1) * (b2 - b1)) / (a2 - a1),
  inverseLerp: (x: number, y: number, value: number): number =>
    x !== y ? (value - x) / (y - x) : 0,
  damp: (x: number, y: number, lambda: number, dt: number): number =>
    lerp(x, y, 1 - Math.exp(-lambda * dt)),
  pingpong: (x: number, length = 1): number =>
    length - Math.abs(euclideanModulo(x, length * 2) - length),
  smoothstep(x: number, min: number, max: number): number {
    if (x <= min) return 0;
    if (x >= max) return 1;
    const t = (x - min) / (max - min);
    return t * t * (3 - 2 * t);
  },
  smootherstep(x: number, min: number, max: number): number {
    if (x <= min) return 0;
    if (x >= max) return 1;
    const t = (x - min) / (max - min);
    return t * t * t * (t * (t * 6 - 15) + 10);
  },
  randInt: (low: number, high: number): number =>
    low + Math.floor(Math.random() * (high - low + 1)),
  randFloat: (low: number, high: number): number => low + Math.random() * (high - low),
  randFloatSpread: (range: number): number => range * (0.5 - Math.random()),
  seededRandom(s?: number): number {
    if (s !== undefined) seed = s;
    // Mulberry32 generator
    seed += 0x6d2b79f5;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  },
  radToDeg: (radians: number): number => radians * (180 / Math.PI),
  isPowerOfTwo: (value: number): boolean => (value & (value - 1)) === 0 && value !== 0,
  ceilPowerOfTwo: (value: number): number => 2 ** Math.ceil(Math.log(value) / Math.LN2),
  floorPowerOfTwo: (value: number): number => 2 ** Math.floor(Math.log(value) / Math.LN2),
  setQuaternionFromProperEuler(
    q: { set(x: number, y: number, z: number, w: number): unknown },
    a: number,
    b: number,
    c: number,
    order: string,
  ): void {
    const c2 = Math.cos(b / 2);
    const s2 = Math.sin(b / 2);
    const c13 = Math.cos((a + c) / 2);
    const s13 = Math.sin((a + c) / 2);
    const c1Minus3 = Math.cos((a - c) / 2);
    const s1Minus3 = Math.sin((a - c) / 2);
    const c31 = Math.cos((c - a) / 2);
    const s31 = Math.sin((c - a) / 2);
    switch (order) {
      case "XYX":
        q.set(c2 * s13, s2 * c1Minus3, s2 * s1Minus3, c2 * c13);
        break;
      case "YZY":
        q.set(s2 * s1Minus3, c2 * s13, s2 * c1Minus3, c2 * c13);
        break;
      case "ZXZ":
        q.set(s2 * c1Minus3, s2 * s1Minus3, c2 * s13, c2 * c13);
        break;
      case "XZX":
        q.set(c2 * s13, s2 * s31, s2 * c31, c2 * c13);
        break;
      case "YXY":
        q.set(s2 * c31, c2 * s13, s2 * s31, c2 * c13);
        break;
      case "ZYZ":
        q.set(s2 * s31, s2 * c31, c2 * s13, c2 * c13);
        break;
      default:
        console.warn(
          `MathUtils: .setQuaternionFromProperEuler() encountered an unknown order: ${order}`,
        );
    }
  },
  denormalize(value: number, array: { constructor: unknown }): number {
    if (array.constructor === Float32Array) return value;
    const scale = normalizationScale(array);
    if (scale === undefined) throw new Error("THREE.MathUtils: Invalid component type.");
    return Math.max(value / scale, -1.0);
  },
  normalize(value: number, array: { constructor: unknown }): number {
    if (array.constructor === Float32Array) return value;
    const scale = normalizationScale(array);
    if (scale === undefined) throw new Error("THREE.MathUtils: Invalid component type.");
    return Math.round(value * scale);
  },
};

/** The engine's MathUtils class with the extras on each instance, which is how three's namespace binds. */
export function withMathUtilsExtras(MathUtils: new () => object): new () => object {
  return class extends MathUtils {
    constructor() {
      super();
      Object.assign(this, mathUtilsExtras);
    }
  };
}
