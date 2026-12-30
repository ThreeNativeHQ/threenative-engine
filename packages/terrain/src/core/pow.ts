/**
 * `x ** y` pinned to one implementation.
 *
 * ECMAScript leaves `Math.pow` implementation-approximated, and V8 changed it between Node 22 and
 * Node 24: 1-ulp moves in the fluvial erosion's `A^m` table flip D8 flow routes, so a seeded bake
 * produced a different mountain backdrop on Node 24 than on Node 20/22 (where the goldens were
 * baked). This is the fdlibm `pow` V8 used up to Node 22, ported to JavaScript so the seeded
 * generator's numbers do not depend on the runtime. The special cases keep `Math.pow` semantics.
 *
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 */

const scratch = new DataView(new ArrayBuffer(8));
const high = (x: number): number => {
  scratch.setFloat64(0, x, false);
  return scratch.getInt32(0, false);
};
const low = (x: number): number => {
  scratch.setFloat64(0, x, false);
  return scratch.getUint32(4, false);
};
const setHigh = (x: number, v: number): number => {
  scratch.setFloat64(0, x, false);
  scratch.setInt32(0, v | 0, false);
  return scratch.getFloat64(0, false);
};
const setLow = (x: number, v: number): number => {
  scratch.setFloat64(0, x, false);
  scratch.setUint32(4, v >>> 0, false);
  return scratch.getFloat64(0, false);
};
const fromWords = (h: number, l: number): number => {
  scratch.setInt32(0, h | 0, false);
  scratch.setUint32(4, l >>> 0, false);
  return scratch.getFloat64(0, false);
};

/** `x * 2^n`, the fdlibm scaling used for subnormal outputs. */
function scalbn(x: number, exponent: number): number {
  let n = exponent;
  let y = x;
  const two1023 = fromWords(0x7fe00000, 0);
  const down = fromWords((0x3ff - 1022 + 53) << 20, 0);
  if (n > 1023) {
    y *= two1023;
    n -= 1023;
    if (n > 1023) {
      y *= two1023;
      n -= 1023;
      if (n > 1023) n = 1023;
    }
  } else if (n < -1022) {
    // Keeps the final shift above -53 so subnormal results round only once.
    y *= down;
    n += 1022 - 53;
    if (n < -1022) {
      y *= down;
      n += 1022 - 53;
      if (n < -1022) n = -1022;
    }
  }
  return y * fromWords((0x3ff + n) << 20, 0);
}

// The fdlibm constants below are written as the shortest decimals that round back to the exact
// binary values fdlibm's hex comments name.
const BP = [1.0, 1.5] as const;
const DP_H = [0.0, 0.5849624872207642] as const; // 0x3FE2B803, 0x40000000
const DP_L = [0.0, 1.350039202129749e-8] as const; // 0x3E4CFDEB, 0x43CFD006
const TWO53 = 9007199254740992;
const HUGE = 1e300;
const TINY = 1e-300;
// Polynomial coefficients for (3/2)*(log(x)-2s-2/3*s**3).
const L1 = 0.5999999999999946; // 0x3FE33333, 0x33333303
const L2 = 0.4285714285785502; // 0x3FDB6DB6, 0xDB6FABFF
const L3 = 0.33333332981837743; // 0x3FD55555, 0x518F264D
const L4 = 0.272728123808534; // 0x3FD17460, 0xA91D4101
const L5 = 0.23066074577556175; // 0x3FCD864A, 0x93C9DB65
const L6 = 0.20697501780033842; // 0x3FCA7E28, 0x4A454EEF
const P1 = 0.16666666666666602; // 0x3FC55555, 0x5555553E
const P2 = -0.0027777777777015593; // 0xBF66C16C, 0x16BEBD93
const P3 = 0.00006613756321437934; // 0x3F11566A, 0xAF25DE2C
const P4 = -0.0000016533902205465252; // 0xBEBBBD41, 0xC5D26BF1
const P5 = 4.1381367970572385e-8; // 0x3E663769, 0x72BEA4D0
const LG2 = fromWords(0x3fe62e42, 0xfefa39ef); // 1/ln2's log: ln 2
const LG2_H = 0.6931471824645996; // 0x3FE62E43, 0x00000000
const LG2_L = -1.904654299957768e-9; // 0xBE205C61, 0x0CA86C39
const OVT = 8.008566259537294e-17; // -(1024-log2(ovfl+.5ulp))
const CP = 0.9617966939259756; // 0x3FEEC709, 0xDC3A03FD =2/(3ln2)
const CP_H = 0.9617967009544373; // 0x3FEEC709, 0xE0000000 =(float)cp
const CP_L = -7.028461650952758e-9; // 0xBE3E2FE0, 0x145B01F5 =tail of cp_h
const IVLN2 = fromWords(0x3ff71547, 0x652b82fe); // 1/ln2
const IVLN2_H = 1.4426950216293335; // 0x3FF71547, 0x60000000 =24b 1/ln2
const IVLN2_L = 1.9259629911266175e-8; // 0x3E54AE0B, 0xF85DDF44 =1/ln2 tail

/** True for a NaN or infinite operand; `pow` then returns `x + y`. */
function notFinite(ix: number, lx: number, iy: number, ly: number): boolean {
  return (
    ix > 0x7ff00000 ||
    (ix === 0x7ff00000 && lx !== 0) ||
    iy > 0x7ff00000 ||
    (iy === 0x7ff00000 && ly !== 0)
  );
}

/** Parity of an integer `y` for a negative `x`: 0 non-integer, 1 odd, 2 even. */
function integerParity(hx: number, iy: number, ly: number): number {
  if (hx >= 0) return 0;
  if (iy >= 0x43400000) return 2;
  if (iy < 0x3ff00000) return 0;
  const k = (iy >> 20) - 0x3ff;
  if (k > 20) {
    const j = ly >>> (52 - k);
    if (((j << (52 - k)) | 0) === (ly | 0)) return 2 - (j & 1);
    return 0;
  }
  if (ly !== 0) return 0;
  const j = iy >> (20 - k);
  if (j << (20 - k) === iy) return 2 - (j & 1);
  return 0;
}

/** `pow` for `y = ±∞` with a finite `x`. */
function infinityYResult(y: number, lx: number, hy: number, ix: number): number {
  if (((ix - 0x3ff00000) | lx) === 0) return y - y;
  if (ix >= 0x3ff00000) return hy >= 0 ? y : 0;
  return hy < 0 ? -y : 0;
}

/** `pow` for an integer `y` (including zero) and the exact small cases. */
function integerExponentResult(
  x: number,
  y: number,
  hx: number,
  lx: number,
  hy: number,
  ly: number,
  ix: number,
  iy: number,
): number | undefined {
  if (ly !== 0) return undefined;
  if (iy === 0x7ff00000) return infinityYResult(y, lx, hy, ix);
  if (iy === 0x3ff00000) return hy < 0 ? 1 / x : x;
  if (hy === 0x40000000) return x * x;
  if (hy === 0x3fe00000 && hx >= 0) return Math.sqrt(x);
  return undefined;
}

/** `pow` for the exact bases 0, 1 and ∞, which need no logarithm. */
function simpleBaseResult(
  ax: number,
  hx: number,
  lx: number,
  hy: number,
  ix: number,
  yisint: number,
): number | undefined {
  if (lx !== 0) return undefined;
  if (ix !== 0x7ff00000 && ix !== 0 && ix !== 0x3ff00000) return undefined;
  let z = ax;
  if (hy < 0) z = 1 / z;
  if (hx < 0) {
    if (((ix - 0x3ff00000) | yisint) === 0) z = Number.NaN;
    else if (yisint === 1) z = -z;
  }
  return z;
}

/** Sign of a negative base's result, or `undefined` for a non-integer exponent. */
function resultSign(hx: number, yisint: number): number | undefined {
  const n = (hx >> 31) + 1;
  if ((n | yisint) === 0) return undefined;
  if ((n | (yisint - 1)) === 0) return -1;
  return 1;
}

/** Overflow or underflow for `|y| > 2^63`, or `undefined` when the log path applies. */
function hugeYResult(ix: number, hy: number): number | undefined {
  if (ix <= 0x3fefffff) return hy < 0 ? HUGE * HUGE : TINY * TINY;
  if (ix >= 0x3ff00000) return hy > 0 ? HUGE * HUGE : TINY * TINY;
  return undefined;
}

/** Overflow or underflow for `|y| > 2^63` (called only when `|y| > 2^63`). */
function largeYResult(iy: number, ix: number, hy: number, s: number): number | undefined {
  if (iy > 0x43f00000) {
    const extreme = hugeYResult(ix, hy);
    if (extreme !== undefined) return extreme;
  }
  if (ix < 0x3fefffff) return hy < 0 ? s * HUGE * HUGE : s * TINY * TINY;
  if (ix > 0x3ff00000) return hy > 0 ? s * HUGE * HUGE : s * TINY * TINY;
  return undefined;
}

/** `t1`, `t2`: the log of `2^y` for huge `|y|`, where `ax` is close to 1. */
function logTailNearOne(ax: number): readonly [number, number] {
  const t = ax - 1;
  const w = t * t * (0.5 - t * (0.3333333333333333 - t * 0.25));
  const u = IVLN2_H * t;
  const v = t * IVLN2_L - w * IVLN2;
  const t1 = setLow(u + v, 0);
  const t2 = v - (t1 - u);
  return [t1, t2];
}

/** `t1`, `t2`: the log of `2^y` from the reduced `ax` range (`fdlibm`'s else branch). */
function logTailReduced(ax: number, ixIn: number): readonly [number, number] {
  let scaled = ax;
  let n = 0;
  let ix = ixIn;
  if (ix < 0x00100000) {
    scaled *= TWO53;
    n -= 53;
    ix = high(scaled);
  }
  n += (ix >> 20) - 0x3ff;
  const fragment = ix & 0x000fffff;
  ix = fragment | 0x3ff00000;
  let k: 0 | 1 = 0;
  if (fragment >= 0x3988e && fragment < 0xbb67a) k = 1;
  else if (fragment >= 0xbb67a) {
    k = 0;
    n += 1;
    ix -= 0x00100000;
  }
  const normal = setHigh(scaled, ix);
  const u = normal - BP[k];
  const v = 1 / (normal + BP[k]);
  const ss = u * v;
  const s_h = setLow(ss, 0);
  const t_h = setHigh(0, ((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18));
  const t_l = normal - (t_h - BP[k]);
  const s_l = v * (u - s_h * t_h - s_h * t_l);
  let s2 = ss * ss;
  let r = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
  r += s_l * (s_h + ss);
  s2 = s_h * s_h;
  const logHigh = setLow(3.0 + s2 + r, 0);
  const logLow = r - (logHigh - 3.0 - s2);
  const sumHigh = s_h * logHigh;
  const sumLow = s_l * logHigh + logLow * ss;
  const p_h = setLow(sumHigh + sumLow, 0);
  const p_l = sumLow - (p_h - sumHigh);
  const z_h = CP_H * p_h;
  const z_l = CP_L * p_h + p_l * CP + DP_L[k];
  const t1 = setLow(z_h + z_l + DP_H[k] + n, 0);
  const t2 = z_l - (t1 - n - DP_H[k] - z_h);
  return [t1, t2];
}

/** 0 finite, 1 overflow to `±HUGE²`, 2 underflow to `±TINY²`. */
function overflowKind(j: number, zi: number, z: number, p_h: number, p_l: number): 0 | 1 | 2 {
  if (j >= 0x40900000) {
    if (((j - 0x40900000) | zi) !== 0) return 1;
    if (p_l + OVT > z - p_h) return 1;
    return 0;
  }
  if ((j & 0x7fffffff) >= 0x4090cc00) {
    if (((j - -0x3f6f3400) | zi) !== 0) return 2;
    if (p_l <= z - p_h) return 2;
    return 0;
  }
  return 0;
}

/** Splits `p_h`'s exponent into the integer `n` and the reduced `p_h`. */
function splitExponent(j: number, p_h: number): readonly [number, number] {
  const magnitude = j & 0x7fffffff;
  if (magnitude <= 0x3fe00000) return [0, p_h];
  const k = (magnitude >> 20) - 0x3ff;
  let n = j + (0x00100000 >> (k + 1));
  const nk = ((n & 0x7fffffff) >> 20) - 0x3ff;
  const t = setHigh(0, n & ~(0x000fffff >> nk));
  n = ((n & 0x000fffff) | 0x00100000) >> (20 - nk);
  if (j < 0) n = -n;
  return [n, p_h - t];
}

/** `x ** y` with fdlibm's bits, stable across JS runtimes. */
export function pow(x: number, y: number): number {
  const hx = high(x);
  const lx = low(x);
  const hy = high(y);
  const ly = low(y);
  const ix = hx & 0x7fffffff;
  const iy = hy & 0x7fffffff;

  if ((iy | ly) === 0) return 1;
  if (notFinite(ix, lx, iy, ly)) return x + y;

  const yisint = integerParity(hx, iy, ly);
  const integerResult = integerExponentResult(x, y, hx, lx, hy, ly, ix, iy);
  if (integerResult !== undefined) return integerResult;

  const ax = Math.abs(x);
  const simpleBase = simpleBaseResult(ax, hx, lx, hy, ix, yisint);
  if (simpleBase !== undefined) return simpleBase;

  const s = resultSign(hx, yisint);
  if (s === undefined) return Number.NaN;

  let t1: number;
  let t2: number;
  if (iy > 0x41e00000) {
    const large = largeYResult(iy, ix, hy, s);
    if (large !== undefined) return large;
    [t1, t2] = logTailNearOne(ax);
  } else {
    [t1, t2] = logTailReduced(ax, ix);
  }

  const y1 = setLow(y, 0);
  const p_l = (y - y1) * t1 + y * t2;
  let p_h = y1 * t1;
  let z = p_l + p_h;
  let j = high(z);
  const zi = low(z);
  const overflow = overflowKind(j, zi, z, p_h, p_l);
  if (overflow === 1) return s * HUGE * HUGE;
  if (overflow === 2) return s * TINY * TINY;

  const [en, adjusted] = splitExponent(j, p_h);
  p_h = adjusted;
  const t = setLow(p_l + p_h, 0);
  const u = t * LG2_H;
  const v = (p_l - (t - p_h)) * LG2 + t * LG2_L;
  z = u + v;
  const w = v - (z - u);
  const z2 = z * z;
  const t1e = z - z2 * (P1 + z2 * (P2 + z2 * (P3 + z2 * (P4 + z2 * P5))));
  const r = (z * t1e) / (t1e - 2 - (w + z * w));
  z = 1 - (r - z);
  j = high(z);
  j += en << 20;
  if (j >> 20 <= 0) z = scalbn(z, en);
  else z = setHigh(z, high(z) + (en << 20));
  return s * z;
}
