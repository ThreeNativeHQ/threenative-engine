import { N, stride, surfaceCount } from "./curves.js";
import { hairline, lerp, random, smooth } from "./math.js";
import { earColliders, scalpOrigin } from "./scalp-field.js";
import type { IFlowMap, IHairGeometry } from "./types.js";
const { hypot, atan2, cos, sin, max, min, abs, sqrt, floor, PI } = Math;
// An azimuthal chart around the crown avoids a seam through the top.
// One cell is roughly two millimetres on the scalp.
const scale = 48;
const w = 320;
const c = w / 2; // Half the chart spans more than π radians.
const makeField = (): Float32Array => new Float32Array(w * w);
const near = [1, -1, w, -w];

function sample(a: Float32Array, x: number, y: number): number {
  const i = floor(x) + floor(y) * w;
  const u = x - floor(x);
  const v = y - floor(y);
  return lerp(lerp(a[i] ?? 0, a[i + 1] ?? 0, u), lerp(a[i + w] ?? 0, a[i + w + 1] ?? 0, u), v);
}

function blur(a: Float32Array, n: number): Float32Array {
  const temp = makeField();
  for (let pass = 0; pass < n; pass += 1) {
    for (let i = w + 1; i < a.length - w - 1; i += 1)
      temp[i] = 0.25 * ((a[i - 1] ?? 0) + 2 * (a[i] ?? 0) + (a[i + 1] ?? 0));
    for (let i = w + 1; i < a.length - w - 1; i += 1)
      a[i] = 0.25 * ((temp[i - w] ?? 0) + 2 * (temp[i] ?? 0) + (temp[i + w] ?? 0));
  }
  return a;
}

export interface ISurfaceChart {
  coverage: Float32Array;
  mask: Float32Array;
  lift: Float32Array;
  tone: Float32Array;
  skin: Float32Array;
  edge: Float32Array;
  cells: number[];
}

// Rasterise the actual triangle UVs. Keep the outermost sample, without
// averaging unrelated texture islands across a seam.
function surfaceChart(
  geo: IHairGeometry,
  map: IFlowMap,
  radius: (a: number, b: number) => number,
): ISurfaceChart | undefined {
  const p = geo.attributes.position.array;
  const idx = geo.index.array;
  const { width, height, gray, uv } = map;
  if (idx.length > 600000) return undefined;
  const xy = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] ?? 0;
    const y = (p[i + 1] ?? 0) - scalpOrigin[1];
    const z = (p[i + 2] ?? 0) - scalpOrigin[2];
    const r = hypot(x, z);
    const d = (scale * atan2(r, y)) / max(1e-10, r);
    xy[i] = c + d * x;
    xy[i + 1] = c + d * z;
    xy[i + 2] = hypot(x, y, z) * 1000;
    if (
      y < -0.118 ||
      hypot(d * x, d * z) > c - 5 ||
      (xy[i + 2] ?? 0) > 180 ||
      (xy[i + 2] ?? 0) < 40
    )
      return undefined;
  }
  const coverage = makeField();
  const depth = makeField();
  const tone = makeField();
  const skin = makeField();
  const mask = makeField();
  const edge = makeField();
  let work = 0;
  let folds = 0;
  for (let k = 0; k < idx.length; k += 3) {
    const a = (idx[k] as number) * 3;
    const b = (idx[k + 1] as number) * 3;
    const d = (idx[k + 2] as number) * 3;
    const x = xy[a] ?? 0;
    const y = xy[a + 1] ?? 0;
    const u = (xy[b] ?? 0) - x;
    const v = (xy[b + 1] ?? 0) - y;
    const s = (xy[d] ?? 0) - x;
    const t = (xy[d + 1] ?? 0) - y;
    const det = u * t - s * v;
    if (abs(det) < 1e-6) continue;
    const x0 = Math.ceil(x + min(0, u, s));
    const x1 = x + max(0, u, s);
    const y0 = Math.ceil(y + min(0, v, t));
    const y1 = y + max(0, v, t);
    // Bound work for a damaged mesh with many overlapping giant faces.
    work += (floor(x1) - x0 + 1) * (floor(y1) - y0 + 1);
    if (work > 6000000) return undefined;
    for (let j = y0; j <= y1; j += 1) {
      for (let i = x0; i <= x1; i += 1) {
        const m = ((i - x) * t - (j - y) * s) / det;
        const n = ((j - y) * u - (i - x) * v) / det;
        const l = 1 - m - n;
        if (min(l, m, n) < -1e-5) continue;
        const r = (xy[a + 2] ?? 0) * l + (xy[b + 2] ?? 0) * m + (xy[d + 2] ?? 0) * n;
        const id = i + j * w;
        if (depth[id] && abs((depth[id] ?? 0) - r) > 15) folds += 1;
        if (r <= (depth[id] ?? 0)) continue;
        const at = (q: number): number =>
          ((uv[q] as number) * l + (uv[q + 2] as number) * m + (uv[q + 4] as number) * n) / 65535;
        const tx = min(width - 1, max(0, floor(at(k * 2) * width)));
        const ty = min(height - 1, max(0, floor((1 - at(k * 2 + 1)) * height)));
        coverage[id] = (map.coverage?.[k / 3] ?? 0) / 255;
        depth[id] = r;
        tone[id] = gray[ty * width + tx] ?? 0;
      }
    }
  }
  const lift = makeField();
  const cells: number[] = [];
  let outside = 0;
  let buried = 0;
  let free = 0;
  let partial = 0;
  for (let i = w + 1; i < depth.length - w - 1; i += 1) {
    const x = (i % w) - c;
    const z = floor(i / w) - c;
    const a = atan2(x, z);
    const b = PI / 2 - hypot(x, z) / scale;
    skin[i] = radius(a, b);
    edge[i] = (b - hairline(a, false)) * scale;
    if (!depth[i]) continue;
    // A loose key may include neck triangles made almost entirely of
    // mannequin colour. Only real overhangs should count against the fit.
    if ((edge[i] ?? 0) < -3) outside += coverage[i] ?? 0;
    if ((edge[i] ?? 0) < 0 || (skin[i] ?? 0) < 45) continue;
    // A skin collision can push hair over an ear, but it cannot decide
    // where short hair should stop. Use the same ellipsoids as motion
    // and leave room for the padded rim in the rendering field.
    const [ex, ey, ez, rx, ry, rz] = earColliders[x < 0 ? 0 : 1] ?? earColliders[0];
    const r = (skin[i] ?? 0) * 0.001;
    const ear = hypot(
      (sin(a) * cos(b) * r - (ex ?? 0)) / (rx ?? 1),
      (sin(b) * r + scalpOrigin[1] - (ey ?? 0)) / (ry ?? 1),
      (cos(a) * cos(b) * r + scalpOrigin[2] - (ez ?? 0)) / (rz ?? 1),
    );
    edge[i] = min(edge[i] ?? 0, (ear - 1.36) * 12);
    if ((edge[i] ?? 0) < 0) continue;
    cells.push(i);
    mask[i] = 1;
    lift[i] = (depth[i] ?? 0) - (skin[i] ?? 0);
    if ((lift[i] ?? 0) < -6) buried += 1;
    if ((lift[i] ?? 0) > 45) free += 1;
    if ((coverage[i] ?? 0) > 0.1 && (coverage[i] ?? 0) < 0.8) partial += 1;
  }
  // Only a supported, predominantly single-layer surface with a measurable
  // mixed-key boundary can describe a taper. Keep overhangs, bangs, loose
  // locks, poor fits and untextured cuts on the volume solver.
  const n = cells.length;
  if (
    n < scale * scale ||
    outside > 0.06 * n ||
    folds > 0.06 * n ||
    buried > 0.1 * n ||
    free > 0.05 * n ||
    partial < 0.025 * n
  )
    return undefined;
  return { coverage, mask, lift, tone, skin, edge, cells };
}

interface IFlowData {
  u: Float32Array;
  v: Float32Array;
  height: Float32Array;
  support: Float32Array;
  extent: Float32Array;
}

// The smaller eigenvector of the image structure tensor runs along a
// ridge. Accumulate in double-angle space so opposite tangents agree.
function flow({ lift, mask, tone, coverage, cells }: ISurfaceChart): IFlowData | undefined {
  const xx = makeField();
  const xz = makeField();
  const mass = makeField();
  const extent = blur(mask.slice(), 18);
  const height = blur(lift.slice(), 8);
  const support = blur(coverage.slice(), 5);
  for (const i of cells) {
    if (near.some((d) => !mask[i + d])) continue;
    for (const src of [tone, lift]) {
      const x = (src[i + 1] ?? 0) - (src[i - 1] ?? 0);
      const z = (src[i + w] ?? 0) - (src[i - w] ?? 0);
      const v = x * x + z * z;
      const k = 1 / (v + (src === tone ? 100 : 9));
      xx[i] = (xx[i] ?? 0) + (z * z - x * x) * k;
      xz[i] = (xz[i] ?? 0) - 2 * x * z * k;
      mass[i] = (mass[i] ?? 0) + v * k;
    }
  }
  blur(xx, 8);
  blur(xz, 8);
  blur(mass, 8);
  const dx = makeField();
  const dz = makeField();
  let sx = 0;
  let sz = 0;
  let total = 0;
  for (const i of cells) {
    const phi = 0.5 * atan2(xz[i] ?? 0, xx[i] ?? 0);
    const x = cos(phi);
    const z = sin(phi);
    const weight = hypot(xx[i] ?? 0, xz[i] ?? 0) / ((mass[i] ?? 0) + 0.06);
    const nx = (extent[i + 1] ?? 0) - (extent[i - 1] ?? 0);
    const nz = (extent[i + w] ?? 0) - (extent[i - w] ?? 0);
    const k = smooth(4, 14, height[i] ?? 0) * (support[i] ?? 0) * weight;
    // At an exposed, lifted rim the hair leaves the scalp and turns
    // inward. On a tapered edge it exits the volume in the other sense.
    const vote = k * (nx * x + nz * z);
    sx += vote * x;
    sz += vote * z;
    total += abs(vote);
    dx[i] = x;
    dz[i] = z;
  }
  const strength = hypot(sx, sz);
  // Require both a substantial rim and agreement about which way it
  // launches. A flat texture or conflicting fronts cannot set the sign.
  if (total < 1 || strength < 0.28 * total) return undefined;
  sx /= strength;
  sz /= strength;
  const u = makeField();
  const v = makeField();
  for (const i of cells) {
    const x = (i % w) - c;
    const z = floor(i / w) - c;
    const gravity = smooth(0, scale * 1.8, hypot(x, z)) * (1 - smooth(3, 16, height[i] ?? 0));
    const a = sx + (x * gravity) / scale;
    const b = sz + (z * gravity) / scale;
    const sign = a * (dx[i] ?? 0) + b * (dz[i] ?? 0) < 0 ? -1 : 1;
    const trust = smooth(0.05, 0.48, hypot(xx[i] ?? 0, xz[i] ?? 0) / ((mass[i] ?? 0) + 0.06));
    u[i] = lerp(a, (dx[i] ?? 0) * sign, trust);
    v[i] = lerp(b, (dz[i] ?? 0) * sign, trust);
  }
  // Transport signs between adjacent cells. Preserve the measured line,
  // relaxing it only where no consistent direction is visible.
  for (let pass = 0; pass < 12; pass += 1) {
    for (const i of cells) {
      let x = 0.25 * (u[i] ?? 0);
      let z = 0.25 * (v[i] ?? 0);
      for (const d of near) {
        x += u[i + d] ?? 0;
        z += v[i + d] ?? 0;
      }
      const dot = x * (dx[i] ?? 0) + z * (dz[i] ?? 0);
      const k = hypot(xx[i] ?? 0, xz[i] ?? 0) / ((mass[i] ?? 0) + 0.06);
      x = lerp(x, (dx[i] ?? 0) * dot, k);
      z = lerp(z, (dz[i] ?? 0) * dot, k);
      const r = hypot(x, z) || 1;
      u[i] = x / r;
      v[i] = z / r;
    }
  }
  for (const i of cells) {
    const nx = (extent[i + 1] ?? 0) - (extent[i - 1] ?? 0);
    const nz = (extent[i + w] ?? 0) - (extent[i - w] ?? 0);
    const r = hypot(nx, nz) || 1;
    const relief = smooth(2, 13, height[i] ?? 0);
    const x = (i % w) - c;
    const z = floor(i / w) - c;
    const radial = (1 - smooth(0.6, 0.97, support[i] ?? 0)) * 0.76;
    const a = lerp(lerp(u[i] ?? 0, sx, 0.26 * relief), x / scale, radial);
    const b = lerp(lerp(v[i] ?? 0, sz, 0.26 * relief), z / scale, radial);
    const launch =
      smooth(0.015, 0.13, r) * smooth(4, 12, height[i] ?? 0) * smooth(0.3, 0.69, support[i] ?? 0);
    u[i] = lerp(a, nx / r, launch * 0.82);
    v[i] = lerp(b, nz / r, launch * 0.82);
  }
  blur(u, 11);
  blur(v, 11);
  return { u, v, height, support, extent };
}

export function surfaceFibers(
  geo: IHairGeometry,
  map: IFlowMap | undefined,
  radius: (a: number, b: number) => number,
  count = 20000,
): { fibers: Float32Array; widths: Uint8Array } | undefined {
  if (!map?.coverage || !radius || count < 2) return undefined;
  const chart = surfaceChart(geo, map, radius);
  if (!chart) return undefined;
  const { cells, mask, skin, edge } = chart;
  const data = flow(chart);
  if (!data) return undefined;
  const { u, v, height, support, extent } = data;
  // Feather the key on the scalp over about 20 mm. Restore the exposed
  // rim wherever the mesh itself stands well above the skull.
  const fade = blur(chart.coverage.slice(), 200);
  for (const i of cells) {
    const raised = smooth(10, 19, height[i] ?? 0);
    fade[i] = lerp(smooth(0.46, 0.99, fade[i] ?? 0) ** 5, 1, raised);
  }
  const out = new Float32Array(count * stride);
  const rng = random(317);
  const widths = new Uint8Array(count * N);
  // The disk stretches the lower scalp. Weight root sampling by solid
  // angle, with extra roots along a lifted hairline.
  const cumulative = new Float64Array(cells.length);
  let total = 0;
  for (let k = 0; k < cells.length; k += 1) {
    const i = cells[k] ?? 0;
    const x = (i % w) - c;
    const z = floor(i / w) - c;
    const theta = hypot(x, z) / scale;
    const factor = theta ? sin(theta) / theta : 1;
    const launch = smooth(2, 12, height[i] ?? 0) * (1 - smooth(0.45, 0.96, extent[i] ?? 0));
    const area = smooth(0.6, 4, edge[i] ?? 0);
    const weight = area * factor * smooth(0.31, 0.86, support[i] ?? 0) * (1 + 7 * launch);
    total += weight;
    cumulative[k] = total;
  }
  if (!total) return undefined;
  const density = makeField();
  const demand = makeField();
  const optical = makeField();
  const coords = new Float32Array(count * N * 2);
  const main = surfaceCount(count);
  for (let id = 0; id < count; id += 1) {
    // Spend the rest of the fixed budget on a lower layer where the
    // traced paths left sparse coverage. Keep intentional openings.
    if (id === main) {
      blur(density, 4);
      let sum = 0;
      let target = 0;
      for (const i of cells) {
        const a = hypot((i % w) - c, floor(i / w) - c) / scale;
        const area = a ? sin(a) / a : 1;
        demand[i] = area * smooth(0.32, 0.87, support[i] ?? 0) * smooth(0.25, 2, edge[i] ?? 0);
        target += demand[i] ?? 0;
        sum += density[i] ?? 0;
      }
      if (!target || !sum) return undefined;
      total = 0;
      for (let k = 0; k < cells.length; k += 1) {
        const i = cells[k] ?? 0;
        total += max(0, (1.05 * (demand[i] ?? 0) * sum) / target - (density[i] ?? 0));
        cumulative[k] = total;
      }
    }
    if (!(total > 0)) return undefined;
    let lo = 0;
    let hi = cells.length - 1;
    const r = total * rng();
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (r < (cumulative[mid] ?? 0)) hi = mid;
      else lo = mid + 1;
    }
    const i = cells[lo] ?? 0;
    const p = id * stride;
    let x = (i % w) + (rng() - 0.5) * 0.98;
    let z = floor(i / w) + (rng() - 0.5) * 0.98;
    const power = smooth(0.4, 0.98, support[i] ?? 0);
    const distance =
      (6 + power * (16 + min(26, max(0, height[i] ?? 0) * 1.6))) * (0.62 + 0.66 * rng());
    const layer = id < main ? 0.45 + 0.64 * sqrt(rng()) : 0.14 + 0.26 * rng();
    const phase = rng() * 2 * PI;
    const twist = (rng() - 0.5) * (id < main ? 0.18 : 1.2);
    const ds = distance / (N - 1);
    let dx = u[i] ?? 0;
    let dz = v[i] ?? 0;
    for (let j = 0; j < N; j += 1) {
      const t = j / (N - 1);
      const k = p + j * 3;
      if (j) {
        dx = lerp(dx, sample(u, x, z), 0.45);
        dz = lerp(dz, sample(v, x, z), 0.45);
        const step = ds / max(0.5, hypot(dx, dz));
        const a = x + step * (dx + twist * dz);
        const b = z + step * (dz - twist * dx);
        const confidence =
          smooth(0.15, 0.86, sample(mask, a, b)) *
          smooth(1, 6, sample(edge, a, b)) *
          smooth(0.48, 0.93, sample(support, a, b));
        x += (a - x) * confidence;
        z += (b - z) * confidence;
      }
      const f = hypot(x - c, z - c) / scale;
      const az = atan2(x - c, z - c);
      coords[2 * (id * N + j)] = x;
      coords[2 * (id * N + j) + 1] = z;
      optical[Math.round(x) + Math.round(z) * w] =
        (optical[Math.round(x) + Math.round(z) * w] ?? 0) + 1;
      const taper = sample(fade, x, z);

      if (j)
        density[Math.round(x) + Math.round(z) * w] =
          (density[Math.round(x) + Math.round(z) * w] ?? 0) + ds * power;
      const vol =
        max(1.5, sample(height, x, z) + 0.52 * sin(phase + 4 * t)) * (0.05 + 1.05 * taper);
      const lift = layer * vol * sin(min(1, t / 0.31) * PI * 0.5) * (1 - 0.22 * t * t);
      const len = (sample(skin, x, z) + lift) * 0.001;
      out[k] = len * sin(f) * sin(az);
      out[k + 1] = scalpOrigin[1] + len * cos(f);
      out[k + 2] = scalpOrigin[2] + len * sin(f) * cos(az);
    }
  }
  // Many tips can converge on one fade cell. Reduce their widths so
  // they do not turn a lightly covered patch into an opaque spike.
  blur(optical, 6);
  for (let i = 0; i < widths.length; i += 1) {
    const x = coords[i * 2] ?? 0;
    const y = coords[i * 2 + 1] ?? 0;
    const area = sample(fade, x, y);
    const step = hypot(x - c, y - c) / scale;
    const target = ((count * N) / cells.length) * (step ? sin(step) / step : 1);
    const amount = min(1, (0.42 * target) / (sample(optical, x, y) + 0.1));
    widths[i] = Math.round(255 * area * lerp(amount, 1, smooth(0.65, 0.96, area)));
  }
  return { fibers: out, widths };
}
