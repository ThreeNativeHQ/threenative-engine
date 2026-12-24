// The meadow's blade and leaf shaders. Each source is one typed WGSL function (the engine's
// `wgslFn` takes up to four arguments and returns up to a mat4), so many values travel as the
// columns of a matrix. A module may link several of these, so shared helpers carry a per-source
// suffix.

/** Integer hash and a PCG step, so a blade's numbers are the same on every GPU. */
const random = (id: string): string => `
fn mwHash${id}(v: vec2u) -> u32 {
  var h = (v.x * 0x9E3779B1u) ^ (v.y * 0x85EBCA77u + 0x1656667Bu);
  h = (h ^ (h >> 15u)) * 0x2C1B3C6Du; h = (h ^ (h >> 12u)) * 0x297A2D39u;
  return h ^ (h >> 15u);
}
fn mwRnd${id}(s: ptr<function, u32>) -> f32 {
  *s = *s * 747796405u + 2891336453u;
  let w = ((*s >> ((*s >> 28u) + 4u)) ^ *s) * 277803737u;
  return f32((w >> 22u) ^ w) * 2.3283064e-10;
}
fn mwSat${id}(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }`;

/** A blade's raw point in its tile, and the seed the later draws continue from. */
const point = (id: string): string => `
fn mwStart${id}(tile: vec2f, i: u32, s: ptr<function, u32>) -> vec2f {
  *s = mwHash${id}(bitcast<vec2u>(vec2i(tile)));
  let off = vec2f(mwRnd${id}(s), mwRnd${id}(s));
  // R2 low-discrepancy sequence, integer form so it stays exact
  let r2 = vec2f(f32(i * 3242174889u), f32(i * 2447445414u)) * 2.3283064e-10;
  *s = *s ^ mwHash${id}(vec2u(i, 77u));
  let p = (tile + fract(off + r2)) * 4.0;
  return p + (vec2f(mwRnd${id}(s), mwRnd${id}(s)) - 0.5) * 0.12;
}`;

export const POINT = `
fn mwPoint(tile: vec2f, i: u32) -> vec2f { var s = 0u; return mwStartP(tile, i, &s); }
${random("P")}${point("P")}`;

/**
 * Pulls the point toward its tuft and draws every random number the blade needs.
 * Columns: (x, z, away from the tuft xz), (tuft roll, tuft size, hue, -), (r1, r3, r4, r5), (r6, r7).
 */
export const TUFT = `
fn mwTuft(tile: vec2f, i: u32, warp: vec2f, eye: vec2f) -> mat4x4f {
  var s = 0u;
  var p = mwStartT(tile, i, &s);
  // warped and rotated cells: no rows
  let bendy = p + (warp - 0.5) * 1.6;
  let g = vec2f(bendy.x * 0.82 - bendy.y * 0.57, bendy.x * 0.57 + bendy.y * 0.82) / 0.31;
  let cell = floor(g + (vec2f(mwRndT(&s), mwRndT(&s)) - 0.5) * 0.7);
  var cs = mwHashT(bitcast<vec2u>(vec2i(cell)));
  let qd = (g - cell - vec2f(mwRndT(&cs), mwRndT(&cs))) * 0.31;
  let away = clamp(vec2f(qd.x * 0.82 + qd.y * 0.57, -qd.x * 0.57 + qd.y * 0.82), vec2f(-0.3), vec2f(0.3));
  p -= away * 0.3 * (1.0 - smoothstep(6.0, 16.0, distance(p, eye)));
  let c1 = vec4f(mwRndT(&cs), mwRndT(&cs), mwRndT(&cs), 0.0);
  let c2 = vec4f(mwRndT(&s), mwRndT(&s), mwRndT(&s), mwRndT(&s));
  let c3 = vec4f(mwRndT(&s), mwRndT(&s), 0.0, 0.0);
  return mat4x4f(vec4f(p, away), c1, c2, c3);
}
${random("T")}${point("T")}`;

const KINDS = `
const mwFINE = 0u; const mwBROAD = 1u; const mwRUSH = 2u; const mwSTRAW = 3u;
const mwWEED = 4u; const mwOAT = 5u; const mwFOX = 6u; const mwFLOWER = 7u;`;

/**
 * Species, size, posture and wind of one blade.
 * t: TUFT's result. n: noise at 5-20 m, 1.5-6 m and ~10 m patches, then (lodging, density, fade, height).
 * f: (wind xz, strength, variety), (height scale, flowers, distance, clock), (gust, flutter, extra tall 0..1, -),
 * (pusher xz, radius, strength). m: weights (fine, broad, rush, straw), (weed, oat, foxtail, flower), then
 * (umbel share, umbel and cup share, dry shift, browning), (metres to the last seed head).
 * A height of 0 is a blade the mix leaves out. Columns: (x, z, y, height), (wind xz, angle, lean), (dry, kind, width scale, tall), (hue, kink, tip, -).
 */
export const GROW = `
fn mwGrow(t: mat4x4f, n: mat4x4f, f: mat4x4f, m: mat4x4f) -> mat4x4f {
  let p = t[0].xy; let away = t[0].zw;
  let r1 = t[2].x; let r3 = t[2].y; let r4 = t[2].z; let r5 = t[2].w; let r6 = t[3].x; let r7 = t[3].y;
  let nz = n[0]; let nm = n[1]; let nf = n[2];
  let vary = f[0].w; let scale = f[1].x; let d = f[1].z; let fade = n[3].z;
  let tall = mwSatG(f[2].z + 0.85 * smoothstep(0.53, 0.68, nz.r));

  // the tuft picks a species, then single blades may be something else
  let tr = t[1].x / max(vary, 0.001); let tuftSize = t[1].y; var hue = t[1].z;
  var kind = mwFINE;
  let pBroad = min(1.0, (0.16 + 0.62 * smoothstep(0.47, 0.62, nm.g)) * m[0].y);
  let pRush = pBroad + 0.75 * smoothstep(0.60, 0.70, nz.b) * (1.0 - pBroad) * m[0].z;
  let pWeed = pRush + (0.05 + 0.45 * smoothstep(0.58, 0.70, nm.b)) * m[1].x;
  if (tr < pBroad) { kind = mwBROAD; } else if (tr < pRush) { kind = mwRUSH; } else if (tr < pWeed) { kind = mwWEED; }
  // big leaves need fewer blades
  let filler = r6 > select(select(1.0, 0.22, kind == mwWEED), 0.55, kind == mwBROAD);
  if (filler) { kind = mwFINE; }
  let loose = r4 / max(vary, 0.001);
  let c1 = (0.06 + 0.26 * smoothstep(0.54, 0.74, nm.r)) * m[0].w;
  let c2 = c1 + (0.008 + 0.060 * smoothstep(0.45, 0.62, nz.g)) * (0.35 + 0.65 * tall) * m[1].y;
  let c3 = c2 + (0.005 + 0.055 * (1.0 - smoothstep(0.42, 0.55, nz.g)) * smoothstep(0.40, 0.55, nm.g)) * (0.35 + 0.65 * tall) * m[1].z;
  let c4 = c3 + (0.002 + 0.045 * smoothstep(0.56, 0.70, nf.g)) * f[1].y * m[1].w;
  if (loose < c1) { kind = mwSTRAW; } else if (loose < c2) { kind = mwOAT; }
  else if (loose < c3) { kind = mwFOX; } else if (loose < c4) { kind = mwFLOWER; }
  if (kind == mwFLOWER) {
    // the bloom is read from the hue: 0 to 0.5 an umbel, to 0.8 a cup, to 1 a thistle
    let a = m[2].x; let b = m[2].y;
    if (hue < a) { hue = min(hue / max(a, 0.0001) * 0.5, 0.497); }
    else if (hue < b) { hue = clamp(0.5 + (hue - a) / max(b - a, 0.0001) * 0.3, 0.503, 0.797); }
    else { hue = clamp(0.8 + (hue - b) / max(1.0 - b, 0.0001) * 0.2, 0.803, 1.0); }
  }

  // size and posture
  let base = mix(0.17, 0.50, tall) * scale;
  let clump = mix(0.62 + 0.75 * tuftSize, 0.38 + 1.15 * tuftSize * tuftSize + 0.25 * nm.r, vary);
  var h = base * clump * (0.55 + 0.7 * r1) * (0.7 + 0.6 * nf.r);
  let home = atan2(away.y, away.x);
  var ang = home + (r3 - 0.5) * 3.2;
  var lean = 0.10 + 0.95 * r5 * r5 + 0.9 * length(away);
  var kink = 0.0; var stiff = 1.0;
  switch (kind) {
    case mwFINE: { h *= mix(1.0, select(0.95, 0.5, r7 < 0.45), vary); lean *= 1.15; if (filler) { h *= 0.6; } }
    case mwBROAD: { h *= 1.12; lean = 0.45 + 0.85 * r5; if (r7 < 0.07) { kink = 0.45 + 0.3 * r1; } }
    case mwRUSH: { h = base * (1.0 + 0.55 * r1) * (0.8 + 0.4 * tuftSize); lean = 0.04 + 0.22 * r5; stiff = 0.55; }
    case mwSTRAW: { h *= 0.85 + 0.3 * r7; lean = 0.25 + 1.15 * r5; if (r7 < 0.5) { kink = 0.3 + 0.45 * r1; } }
    case mwWEED: {
      h = (0.09 + 0.17 * r1) * (0.7 + 0.6 * tuftSize) * (0.75 + 0.5 * tall) * scale;
      lean = 0.7 + 0.7 * r5; stiff = 0.3; ang = home + (r3 - 0.5) * 1.6;
    }
    case mwOAT: { h = base * (1.25 + 0.6 * r1); lean = 0.08 + 0.5 * r5; }
    case mwFOX: { h = base * (1.0 + 0.55 * r1); lean = 0.05 + 0.35 * r5; }
    default: { h = base * (0.75 + 0.6 * r1); lean = 0.05 + 0.3 * r5; stiff = 0.7; }
  }
  // flattened patches, all combed the same way
  let lodge = smoothstep(0.60, 0.74, n[3].x) * vary * select(1.0, 0.3, kind == mwRUSH);
  if (lodge > 0.0) {
    ang = mix(ang, nz.g * 12.6 + (r3 - 0.5) * 1.4, lodge * 0.85);
    lean = mix(lean, 1.05 + 0.45 * r5, lodge);
  }
  h *= fade;
  if (kind == mwFINE && fract(r1 * 13.7) > m[0].x) { h = 0.0; }
  // step aside for whoever walks here
  let q = p - f[3].xy;
  let push = (1.0 - smoothstep(0.25, 1.0, length(q) / f[3].z)) * f[3].w;
  if (push > 0.0) { ang = mix(ang, atan2(q.y, q.x), push); lean = mix(lean, 1.1, push); h *= 1.0 - 0.45 * push; }

  let g = f[2].x;
  var w = f[0].xy * f[0].z * (0.12 + 1.5 * g * g + 0.35 * (f[2].y - 0.4));
  let ph = r3 * 6.28 + p.x * 0.7;
  w += (vec2f(sin(f[1].w * 2.7 + ph), cos(f[1].w * 2.1 + ph * 1.3)) * 0.05) * (0.25 + length(w));
  w *= stiff / (1.0 + 0.7 * length(w));

  let dry = mwSatG(smoothstep(0.45, 0.8, nf.g) * 0.5 + (r1 * 0.5 + r3 * 0.5 - 0.68) * 1.2 + m[2].z);
  let tip = mwSatG(mwSatG(r7 * 1.3 - 0.45) * (0.4 + 0.9 * nm.r) * m[2].w);
  let ws = min(50.0, pow(1.0 / max(n[3].y, 0.0005), 0.74));
  let head = kind >= mwOAT && d < m[3].x;
  return mat4x4f(vec4f(p, n[3].w, h), vec4f(w, fract(ang / 6.28318530), mwSatG(lean / 1.5)),
    vec4f(dry, f32(kind) + select(0.0, 8.0, head), sqrt(ws / 50.0), tall), vec4f(hue, kink, tip, 0.0));
}
fn mwSatG(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
${KINDS}`;

export const BITS = "fn mwBits(v: f32) -> u32 { return bitcast<u32>(v); }";
export const HALVES = "fn mwHalves(v: vec2f) -> u32 { return pack2x16float(v); }";
export const SNORM = "fn mwSnorm(v: vec2f) -> u32 { return pack2x16snorm(v); }";
export const UNORM = "fn mwUnorm(v: vec4f) -> u32 { return pack4x8unorm(v); }";
export const COLUMN = "fn mwColumn(m: mat4x4f, i: u32) -> vec4f { return m[i]; }";
/** Words 0..3 of a blade as (root, height), (wind xz, -, -). */
export const OPEN_ROOT = `
fn mwOpenRoot(a: u32, b: u32, c: u32, d: u32) -> mat4x4f {
  let yh = unpack2x16float(c);
  return mat4x4f(vec4f(bitcast<f32>(a), yh.x - 0.03, bitcast<f32>(b), yh.y), vec4f(unpack2x16snorm(d), 0.0, 0.0), vec4f(0.0), vec4f(0.0));
}`;
/** Words 4..6 of a blade as the four unorm bytes each. */
export const OPEN_TRAITS = `
fn mwOpenTraits(a: u32, e: u32, g: u32) -> mat4x4f {
  return mat4x4f(unpack4x8unorm(a), unpack4x8unorm(e), unpack4x8unorm(g), vec4f(0.0));
}`;

const blade = (id: string): string => `
struct mwBlade${id} { root: vec3f, h: f32, w: vec2f, ang: f32, lean: f32, r: f32, dry: f32, sh: f32, ws: f32, tall: f32,
  kind: u32, head: bool, hue: f32, kink: f32, tip: f32, seed: f32 };
fn mwOpen${id}(a: mat4x4f, b: mat4x4f) -> mwBlade${id} {
  let k = u32(b[1].y * 255.0 + 0.5);
  return mwBlade${id}(a[0].xyz, a[0].w, a[1].xy, b[0].x * 6.28318530, b[0].y * 1.5, b[0].z, b[0].w,
    b[1].x, b[1].z * b[1].z * 50.0, b[1].w, k & 7u, k >= 8u, b[2].x, b[2].y, b[2].z, b[2].w);
}
struct mwCurve${id} { c: vec3f, tan: vec3f, front: vec3f };
fn mwBend${id}(b: mwBlade${id}, t0: f32) -> mwCurve${id} {   // curved centre line, optionally snapped at the kink
  let front = vec3f(cos(b.ang), 0.0, sin(b.ang));
  let bend = front * b.lean + vec3f(b.w.x, 0.0, b.w.y) * 1.15;
  let bl = dot(bend, bend); let q = 1.0 / (1.0 + 0.55 * bl); let sq = sqrt(q);
  let t = select(t0, min(t0, b.kink), b.kink > 0.0);
  var c = b.root + b.h * (vec3f(0.0, t * (1.0 - 0.42 * t * (1.0 - q)), 0.0) + bend * t * t * 0.8 * sq);
  var tan = normalize(vec3f(0.0, 1.0 - 0.84 * t * (1.0 - q), 0.0) + bend * 1.6 * t * sq);
  if (t0 > t) {
    let d = normalize(front + vec3f(0.0, -0.55, 0.0) + bend * 0.4);
    c += d * (t0 - t) * b.h; tan = normalize(tan * 0.25 + d);
  }
  return mwCurve${id}(c, tan, front);
}`;

/**
 * One vertex of a blade. a, b: OPEN_ROOT and OPEN_TRAITS. f: (eye, -), (-, -, -, variety).
 * v: (side, row, level, pixels per radian).
 * Columns: (world, kind + 8 with a head), (normal, shadow), (tall, dry, hue, seed), (side, t, roll, tip).
 */
export const BLADE = `
fn mwBladeVertex(a: mat4x4f, bb: mat4x4f, f: mat4x4f, v: vec4f) -> mat4x4f {
  let b = mwOpenV(a, bb); let lod = u32(v.z); let row = u32(v.y); let side = v.x; let vary = f[1].w;
  let seeded = b.kind >= mwOATV;
  var t = v.y / array(7.0, 3.0, 1.0)[lod];
  // spend the few rows on the seed head
  if (lod == 1u && seeded && !b.head) {
    t = select(array(0.0, 0.62, 0.84, 1.0)[row], array(0.0, 0.90, 0.955, 1.0)[row], b.kind == mwFLOWERV);
  }
  let k = mwBendV(b, t); let c = k.c; let tan = k.tan;
  let toEye = f[0].xyz - c; let d = length(toEye);
  var sd = vec3f(-k.front.z, 0.0, k.front.x);
  // turn edge-on blades a little toward the viewer so they never vanish
  let face = normalize(cross(tan, toEye / d));
  let turn = select(0.35 + 0.25 * v.z, 0.1, b.kind == mwWEEDV);
  sd = normalize(mix(sd * select(-1.0, 1.0, dot(sd, face) > 0.0), face, turn));

  // half width at the widest point, and the outline from root to tip
  let half = array(0.0025, 0.0056, 0.0021, 0.0027, 0.0165, 0.0011, 0.0012, 0.0013)[b.kind] * (0.7 + 0.65 * b.r);
  var wd = mix(0.0034 + 0.0034 * b.r, half, vary);
  if (lod == 2u) { wd = 0.0052; }
  wd *= select(b.ws, pow(b.ws, 0.6), lod == 1u && seeded);
  var prof = 1.0 - pow(t, 2.2);
  switch (b.kind) {
    case mwBROADV: { prof = min(1.0 - pow(t, 2.8), 0.5 + 1.8 * t); }
    case mwRUSHV: { prof = 1.0 - pow(t, 5.0); }
    case mwWEEDV: { prof = pow(max(sin(3.14159265 * min(pow(t, 0.72) * 0.97 + 0.03, 1.0)), 0.0), 0.8); }
    case mwOATV, mwFOXV, mwFLOWERV: {
      prof = 1.0 - 0.5 * t;
      if (lod == 1u && !b.head) {
        prof = array(1.0, 0.7, select(select(3.0, 3.2, b.kind == mwFOXV), 6.0, b.kind == mwFLOWERV), 0.0)[row];
      }
    }
    default: {}
  }
  wd = max(wd, 0.42 * d / v.w);                       // at least about 1 px wide
  let wp = c + sd * side * wd * prof;
  let nrm = normalize(cross(sd, tan));

  let fold = array(0.45, 0.85, 0.95, 0.5, 0.4, 0.9, 0.9, 0.9)[b.kind];
  var n = normalize(nrm + sd * side * fold);
  if (lod != 0u) { n = normalize(nrm + vec3f(0.0, 0.5 + 0.4 * v.z, 0.0)); }   // far blades are lit per vertex
  return mat4x4f(vec4f(wp, f32(b.kind) + select(0.0, 8.0, b.head)), vec4f(n, b.sh), vec4f(b.tall, b.dry, b.hue, b.seed), vec4f(side, t, b.r, b.tip));
}
${KINDS.replaceAll(/mw([A-Z]+)/gu, "mw$1V")}${blade("V")}`;

/**
 * Colour of a blade at a vertex; x is BLADE's result.
 * a: (short, level), (tall, variety), (dry, -), (straw, -). b: (old straw), (aged tip), (foot), (warm drift).
 * c: (cool drift), (kind tint), (head), (other head).
 */
export const BLADE_COLOR = `
fn mwBladeColor(x: mat4x4f, a: mat4x4f, b: mat4x4f, c: mat4x4f) -> vec3f {
  let code = u32(x[0].w + 0.5); let kind = code & 7u; let seeded = kind >= 5u && code < 8u;
  let hue = x[2].z; let seed = x[2].w; let t = x[3].y; let r = x[3].z; let tip = x[3].w; let vary = a[1].w;
  let base = mix(mix(a[0].rgb, a[1].rgb, x[2].x), a[2].rgb, x[2].y * 0.8);
  // tufts drift between yellow and blue-green
  let drift = mix(b[3].rgb, c[0].rgb, hue);
  var tipc = base * mix(vec3f(1.0), c[1].rgb * drift, vary) * (0.72 + 0.56 * r);
  if (kind == 3u) { tipc = mix(a[3].rgb, b[0].rgb, seed) * c[1].rgb * (0.75 + 0.5 * r); }
  if (seeded) {
    let top = mix(c[2].rgb, c[3].rgb, select(hue, seed, kind == 7u)) * select(0.8 + 0.4 * seed, 1.0, kind == 7u);
    tipc = mix(tipc, top, select(smoothstep(0.6, 0.84, t), smoothstep(0.92, 0.95, t), kind == 7u));
  } else {
    let aged = smoothstep(1.0 - tip * 0.75, 1.02 - tip * 0.3, t) * step(0.02, tip) * vary * 0.85;
    tipc = mix(tipc, b[1].rgb, aged);
  }
  // pale sheaths at the foot of some tufts, dark ones at others
  let sheath = mix(tipc * vec3f(0.40, 0.48, 0.42), b[2].rgb, smoothstep(0.45, 0.9, seed));
  let foot = mix(tipc * vec3f(0.42, 0.5, 0.4), sheath, vary);
  return select(mix(foot, tipc * 1.12, clamp(t * 1.15, 0.0, 1.0)), tipc, a[0].w > 1.5);
}`;

/**
 * Seed heads and flowers: 14 small kites round the top of the stem. f: (eye, -), then the head's two
 * colours and a cup flower's centre. v.x is the vertex, v.w as BLADE. Column 2 is the colour.
 */
export const HEAD = `
fn mwHeadVertex(a: mat4x4f, bb: mat4x4f, f: mat4x4f, v: vec4f) -> mat4x4f {
  let b = mwOpenH(a, bb); let vi = u32(v.x);
  let part = vi / 6u; let fr = f32(part) / 13.0;
  let uv = array(vec2f(0.0, 0.0), vec2f(0.6, -1.0), vec2f(1.0, 0.0), vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.6, 1.0))[vi % 6u];
  var hs = u32(b.seed * 255.0) * 131u + part * 977u + 7u;
  let q1 = mwRndH(&hs); let q2 = mwRndH(&hs);
  let grow = 0.8 + 0.5 * b.r;
  var t = 1.0; var len = 0.02; var wid = 0.004; var up = 0.0; var off = vec3f(0.0);
  let az = f32(part) * 2.39996 + b.ang;
  let flat = vec3f(cos(az), 0.0, sin(az));
  if (b.kind == 5u) { t = 0.66 + 0.34 * fr; len = (0.034 - 0.018 * fr) * (0.6 + 0.8 * q1) * grow; wid = 0.0013; up = mix(0.9, -0.5, q2 * q2); }
  else if (b.kind == 6u) { t = 0.86 + 0.14 * fr; len = 0.017 * grow; wid = 0.0031 * (1.0 - 0.5 * fr * fr); up = 2.4; }
  let k = mwBendH(b, t);
  var out = normalize(flat - k.tan * dot(flat, k.tan));
  var dir = normalize(out + k.tan * up);
  if (b.kind == 5u) { dir = normalize(out * 0.8 + vec3f(0.0, up, 0.0) + vec3f(b.w.x, 0.0, b.w.y) * 0.8); }
  var col = mix(f[1].rgb, f[2].rgb, select(b.hue, b.seed, b.kind == 7u));
  if (b.kind != 7u) { col *= 0.8 + 0.4 * b.seed; }
  if (b.kind == 7u) {
    let x = normalize(cross(k.tan, vec3f(0.3, 0.1, 0.9))); let y = cross(k.tan, x);
    out = x * cos(az) + y * sin(az); dir = out;
    if (b.hue < 0.5) {                                      // flat umbel of tiny florets
      let rad = 0.034 * sqrt(fr) * grow; off = out * rad - k.tan * rad * rad * 7.0 - out * 0.007;
      len = 0.015 * grow; wid = 0.0075 * grow; col *= 0.75 + 0.5 * q1;
    } else if (b.hue < 0.8) {                               // five cupped petals, then the centre
      let a5 = f32(part) * 1.2566; out = x * cos(a5) + y * sin(a5); dir = normalize(out + k.tan * 0.55);
      len = 0.0135 * grow; wid = 0.0078 * grow;
      if (part >= 5u) { len = select(0.0, 0.006, part < 10u); wid = 0.003; off = k.tan * 0.003; col = f[3].rgb; }
    } else { dir = normalize(out + k.tan * (0.25 + 1.1 * q1)); len = 0.017 * grow; wid = 0.0028; col *= 0.7 + 0.6 * q2; }
  }
  let sd = normalize(cross(dir, select(k.tan, normalize(f[0].xyz - k.c), b.kind <= 6u) + vec3f(0.001, 0.0, 0.002)));
  let c = k.c + off + dir * uv.x * len;
  let d = distance(c, f[0].xyz);
  let wp = c + sd * uv.y * max(wid, 0.38 * d / v.w) * step(0.0001, len);
  let n = normalize(out * 0.7 + k.tan * 0.6 + sd * uv.y * 0.3);
  return mat4x4f(vec4f(wp, f32(b.kind)), vec4f(n, b.sh), vec4f(col * (0.8 + 0.4 * uv.x), b.tall), vec4f(0.0, 1.0, 0.0, 0.0));
}
${random("H")}${blade("H")}`;

const grassShade = (id: string): string => `
fn mwShade${id}(alb: vec3f, n0: vec3f, wp: vec3f, k: vec2f, s: mat4x4f) -> vec3f {
  let t = k.x; let v = normalize(s[0].xyz - wp);
  let n = n0 * select(-1.0, 1.0, dot(n0, v) > 0.0);
  let l = s[1].xyz; let nl = dot(n, l);
  let ao = mix(0.16, 1.0, pow(max(t, 0.0), 1.15));
  let sun = s[2].rgb * (1.0 - k.y * 0.93) * mix(0.12, 1.0, smoothstep(0.0, 0.75, t));
  let up = 0.55 + 0.45 * n.y;
  var c = alb * (sun * (0.18 + 0.62 * clamp(nl, 0.0, 1.0)) + s[3].rgb * ao * (0.55 + 0.6 * up));
  // light coming through the blade
  c += alb * vec3f(1.25, 1.15, 0.45) * sun * clamp(-nl * 0.8 + 0.2, 0.0, 1.0) * 0.7;
  let hv = normalize(l + v);
  c += (sun * pow(clamp(dot(n, hv), 0.0, 1.0), 28.0) * 0.10 + s[3].rgb * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0) * 0.07) * ao;
  return c;
}`;

/** Light of a far blade at a vertex. x: BLADE's result. s: (eye), (sun direction), (sun), (sky). */
export const LIT_VERTEX = `
fn mwLitVertex(x: mat4x4f, s: mat4x4f, lod: f32) -> vec3f {
  let t = x[3].y;
  return mwShadeL(x[2].rgb, x[1].xyz, x[0].xyz, vec2f(mix(t, max(t, 0.55), 0.5 * lod), x[1].w), s);
}${grassShade("L")}`;

/** Light and surface detail of a near blade at a pixel; x is BLADE's result, interpolated. */
export const LIT_FRAGMENT = `
fn mwLitFragment(x: mat4x4f, s: mat4x4f) -> vec3f {
  let k = x[3]; let a = abs(k.x); let kind = u32(x[0].w + 0.5) & 7u;
  let det = 1.0 - smoothstep(0.12, 0.5, fwidth(k.x));     // surface detail only where it can be seen
  var m = 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.25, a));
  if (kind == 1u) { m = 1.0 + det * (0.38 * (1.0 - smoothstep(0.03, 0.12, a)) + 0.10 * sin(a * 26.0)); }
  if (kind == 3u) { m = 1.0 + det * 0.16 * sin(a * 15.0 + k.y * 9.0); }
  if (kind == 4u) {
    let ph = k.y * 8.0 - a * 1.7;
    m = 0.92 + det * (0.55 * (1.0 - smoothstep(0.03, 0.10, a)) + 0.28 * smoothstep(0.80, 0.98, abs(fract(ph) - 0.5) * 2.0) - 0.10 * a);
  }
  return mwShadeF(x[2].rgb * m, normalize(x[1].xyz), x[0].xyz, vec2f(k.y, x[1].w), s);
}${grassShade("F")}`;

/**
 * A point of a plant with no wind. plant: (place, scale), (cos, sin, leaf size, tint),
 * (height, -, sway, cover), then the leaf's (width, point, curl, size) factors.
 */
export const PLANT_POINT = `
fn mwPlantPoint(plant: mat4x4f, p: vec4f) -> vec3f {
  let r = plant[1].xy;
  return plant[0].xyz + vec3f(p.x * r.x - p.z * r.y, p.y, p.x * r.y + p.z * r.x) * plant[0].w;
}`;
/** Wind at a point, metres a second on a 0..1 scale. wind: (direction, strength). gust: two layers. */
export const GUST = `
fn mwGust(wind: vec4f, gust: vec2f) -> vec2f {
  return wind.xy * wind.z * (0.12 + 1.5 * gust.x * gust.x + 0.35 * (gust.y - 0.4));
}`;

const sway = (id: string): string => `
fn mwYaw${id}(p: vec3f, r: vec2f) -> vec3f { return vec3f(p.x * r.x - p.z * r.y, p.y, p.x * r.y + p.z * r.x); }
fn mwSway${id}(plant: mat4x4f, lp: vec3f, w: vec2f, t: f32) -> vec3f {
  let tallest = plant[2].x; let f = clamp(lp.y / tallest, 0.0, 1.0); let l = length(w);
  let ph = lp.x * 2.3 + lp.z * 1.9 + plant[0].x;
  let s = vec2f(sin(t * 1.7 + ph), cos(t * 1.4 + ph * 1.2)) * 0.12 * (l + 0.08);
  let o = (w * 0.16 + s * 0.35) * f * f * min(tallest, 4.0) * 0.5 * plant[2].z;
  return vec3f(o.x, -0.15 * length(o), o.y);
}`;

/**
 * One vertex of a leaf. leaf: (place, length), (direction, hue), (normal, seed), (openness, gradient).
 * f: (eye, clock), (sun direction, growth), (wind at the leaf, wind direction), (u, v, blunt, level);
 * level -1 is the leaf at rest. Columns: (world, sun), (normal, sky), (along the leaf, hue), (u, v, seed, -).
 */
export const LEAF = `
fn mwLeafVertex(plant: mat4x4f, leaf: mat4x4f, f: mat4x4f) -> mat4x4f {
  let r = plant[1].xy; let u = f[3].x; let v = f[3].y; let level = f[3].w; let seed = leaf[2].w; let sh = leaf[3];
  var dir = normalize(mwYawF(leaf[1].xyz, r)); var n = normalize(mwYawF(leaf[2].xyz, r));
  let form = plant[3];
  // a bare share of the leaves has fallen
  let fallen = fract((leaf[1].w + seed) * 61.7) >= plant[2].w;
  var size = select(leaf[0].w * plant[0].w * f[1].w * form.w, 0.0, fallen);
  let lp = mwYawF(leaf[0].xyz, r) * plant[0].w;
  var wp = plant[0].xyz + lp;
  if (level >= 0.0) {
    size *= smoothstep(0.15, 0.6, distance(wp, f[0].xyz));        // one leaf never fills the frame
    let w = f[2].xy; let t = f[0].w;
    wp += mwSwayF(plant, vec3f(lp.x, leaf[0].y, lp.z), w, t);
    // flutter: roll and nod round the stalk
    let a = (length(w) * 0.55 + 0.03) * sin(t * (5.0 + 3.0 * seed) + seed * 40.0 + wp.x * 3.0);
    n = normalize(n + cross(dir, n) * a);
    dir = normalize(dir + n * a * 0.4 + vec3f(f[2].z, 0.0, f[2].w) * length(w) * 0.25);
  }
  let sd = normalize(cross(dir, n)); n = cross(sd, dir);
  let hw = select(1.9 * pow(u, 0.62) * pow(max(1.0 - u, 0.0), 0.8 * form.y) * 0.36, 0.36, f[3].z > 0.5) * form.x;
  let curl = (0.18 + 0.22 * seed) * form.z;
  let at = wp + size * (dir * u + sd * v * hw + n * (abs(v) * hw * 0.42 - curl * u * u));
  // the two halves of the blade tilt toward each other, and the tip bends down
  var nn = normalize(n - sd * v * 0.38 + dir * curl * 1.6 * u);
  let s = f[1].xyz; let ls = vec3f(s.x * r.x + s.z * r.y, s.y, -s.x * r.y + s.z * r.x);
  let sv = clamp(sh.x + dot(sh.yzw, ls), 0.0, 1.0);
  let sun = clamp(smoothstep(0.10, 0.62, sv + seed * 0.16), 0.0, 1.0);
  let sky = clamp(0.09 + 1.1 * pow(clamp(sh.x + sh.z * 0.5, 0.0, 1.0), 1.25), 0.0, 1.0);
  // far plants read as volumes, so lean the normal outward from the crown
  let out = normalize(lp - vec3f(0.0, plant[2].x * plant[0].w * 0.45, 0.0) + vec3f(0.0, 0.001, 0.0));
  let lod = max(level, 0.0);
  nn = normalize(mix(nn * select(-1.0, 1.0, dot(nn, out) > 0.0 || lod == 0.0), out, 0.28 * lod));
  return mat4x4f(vec4f(at, sun), vec4f(nn, sky), vec4f(dir, leaf[1].w * 0.5 + 0.5), vec4f(u, v, seed * 0.5 + 0.5, 0.0));
}
${sway("F")}`;

/** Leaf colour. k: (hue, plant tint). c: (dark, turned share), (bright, -), (turned, -), (tint factor). */
export const LEAF_COLOR = `
fn mwLeafColor(k: vec2f, c: mat4x4f) -> vec3f {
  var o = mix(c[0].rgb, c[1].rgb, k.x * k.x);
  o = mix(o, c[2].rgb, smoothstep(1.0 - c[0].w, 1.035 - c[0].w, k.x) * 0.8);
  return mix(o, o * c[3].rgb, k.y);
}`;

const leafLight = (id: string): string => `
fn mwLeafLight${id}(alb: vec3f, n0: vec3f, x: mat4x4f, s: mat4x4f, gloss: f32) -> vec3f {
  let v = normalize(s[0].xyz - x[0].xyz); let l = s[1].xyz;
  let n = n0 * select(-1.0, 1.0, dot(n0, v) > 0.0);
  let nl = dot(n, l); let sun = s[2].rgb * x[0].w; let sky = s[3].rgb * x[1].w;
  var c = alb * (sun * (0.08 + 0.8 * clamp(nl, 0.0, 1.0)) + sky * (0.62 + 0.5 * n.y));
  c += alb * vec3f(1.4, 1.45, 0.4) * sun * clamp(-nl, 0.0, 1.0) * 0.62;
  let h = normalize(l + v); let nv = clamp(dot(n, v), 0.0, 1.0);
  c += sun * pow(clamp(dot(n, h), 0.0, 1.0), 30.0) * 0.20 * gloss;
  c += sky * (0.035 + 0.6 * pow(1.0 - nv, 5.0)) * gloss * (0.8 + 0.8 * clamp(reflect(-v, n).y, 0.0, 1.0));
  return c;
}`;
/** Light of a far leaf at a vertex; x is LEAF's result. */
export const LEAF_LIT_VERTEX = `
fn mwLeafLitVertex(alb: vec3f, x: mat4x4f, s: mat4x4f, gloss: f32) -> vec3f {
  return mwLeafLightV(alb, x[1].xyz, x, s, gloss);
}${leafLight("V")}`;
/** Midrib, side veins and quilting of a near leaf at a pixel. k: (noise along the leaf, gloss). */
export const LEAF_LIT_FRAGMENT = `
fn mwLeafLitFragment(color: vec3f, x: mat4x4f, s: mat4x4f, k: vec2f) -> vec3f {
  let mottle = k.x;
  let n = normalize(x[1].xyz); let u = x[3].x; let a = abs(x[3].y);
  let e = fwidth(x[3].xy);
  let rib = 1.0 - smoothstep(0.03, 0.05 + e.y * 1.5, a);
  let ph = u * 8.5 - a * 2.1;
  let tri = abs(fract(ph) - 0.5) * 2.0;
  let det = 1.0 - smoothstep(0.1, 0.5, e.x * 8.5);
  let vein = smoothstep(0.86, 0.97, tri) * det * (1.0 - 0.5 * a);
  let quilt = sin((ph - 0.25) * 6.28318530) * 0.5 * det * smoothstep(0.0, 0.25, a);
  var alb = color * (0.72 + 0.56 * mottle);
  alb = mix(alb, alb * 1.7 + vec3f(0.012, 0.016, 0.004), max(rib * 0.8, vein * 0.45));
  alb *= 1.0 - 0.25 * smoothstep(0.85, 1.0, a);
  return mwLeafLightP(alb, normalize(n + x[2].xyz * quilt * 0.2), x, s, (1.15 - 0.5 * mottle) * k.y);
}${leafLight("P")}`;

/**
 * One vertex of a stem piece. ends: both ends with their radius, then (wind at the vertex, -, -).
 * f: (eye, clock), (pixels per radian, end, corner, -). Columns: (world, -), (normal, -), (angle, light).
 */
export const STEM = `
fn mwStemVertex(plant: mat4x4f, ends: mat4x4f, f: mat4x4f) -> mat4x4f {
  let r = plant[1].xy; let e = select(ends[0], ends[1], f[1].y > 0.5);
  let ax = normalize(mwYawS(ends[1].xyz - ends[0].xyz, r));
  let u = normalize(cross(ax, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(ax.x) > 0.7)));
  let v = cross(ax, u); let a = f[1].z * 1.25663706;
  let n = u * cos(a) + v * sin(a);
  let lp = mwYawS(e.xyz, r) * plant[0].w;
  var wp = plant[0].xyz + lp;
  wp += mwSwayS(plant, vec3f(lp.x, e.y, lp.z), ends[2].xy, f[0].w);
  wp += n * max(e.w * plant[0].w, 0.3 * distance(wp, f[0].xyz) / f[1].x);
  let open = clamp(length(lp.xz) / (plant[2].x * plant[0].w) * 1.4, 0.0, 1.0);
  return mat4x4f(vec4f(wp, 0.0), vec4f(n, 0.0), vec4f(a, open, 0.0, 0.0), vec4f(0.0));
}
${sway("S")}`;
export const STEM_LIT = `
fn mwStemLit(x: mat4x4f, s: mat4x4f, bark: vec3f, grain: f32) -> vec3f {
  let n = normalize(x[1].xyz);
  let alb = bark * (0.5 + grain);
  return alb * (s[2].rgb * clamp(dot(n, s[1].xyz), 0.0, 1.0) * (0.18 + 0.4 * x[2].y) + s[3].rgb * (0.3 + 0.25 * n.y));
}`;
