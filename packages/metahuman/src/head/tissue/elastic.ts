import { headIndex, headValue } from "../indexed.js";
import { nativeHeadKernels } from "../native.js";
// All positions in millimetres. Resistance is relative, not calibrated in Pa.
// Six times the signed volume, with columns b-a, c-a, d-a.
export function determinant(p: ArrayLike<number>, a: number, b: number, c: number, d: number) {
  const x = headIndex(p, b) - headIndex(p, a);
  const y = headIndex(p, b + 1) - headIndex(p, a + 1);
  const z = headIndex(p, b + 2) - headIndex(p, a + 2);
  const u = headIndex(p, c) - headIndex(p, a);
  const v = headIndex(p, c + 1) - headIndex(p, a + 1);
  const w = headIndex(p, c + 2) - headIndex(p, a + 2);
  const l = headIndex(p, d) - headIndex(p, a);
  const m = headIndex(p, d + 1) - headIndex(p, a + 1);
  const n = headIndex(p, d + 2) - headIndex(p, a + 2);
  return x * (v * n - w * m) + y * (w * l - u * n) + z * (u * m - v * l);
}

// Each edge stores point offsets, rest length and stiffness. Each tetrahedron
// stores four point offsets, reciprocal rest determinant and K * V0 / 2.
// Derivatives of the determinant are oriented opposite-face area vectors.
export function potential(
  p: Float64Array,
  g: Float64Array,
  edges: Float64Array,
  tets: Float64Array,
) {
  let E = 0;
  g.fill(0);
  for (let j = 0; j < edges.length; j += 4) {
    const a = headIndex(edges, j);
    const b = headIndex(edges, j + 1);
    const x = headIndex(p, b) - headIndex(p, a);
    const y = headIndex(p, b + 1) - headIndex(p, a + 1);
    const z = headIndex(p, b + 2) - headIndex(p, a + 2);
    const length = Math.sqrt(x * x + y * y + z * z);
    const strain = length - headIndex(edges, j + 2);
    const force = headIndex(edges, j + 3) * strain;
    const f = force / Math.max(length, 1e-8);
    E += 0.5 * force * strain;
    g[a] = headIndex(g, a) - f * x;
    g[a + 1] = headIndex(g, a + 1) - f * y;
    g[a + 2] = headIndex(g, a + 2) - f * z;
    g[b] = headIndex(g, b) + f * x;
    g[b + 1] = headIndex(g, b + 1) + f * y;
    g[b + 2] = headIndex(g, b + 2) + f * z;
  }
  for (let j = 0; j < tets.length; j += 6) {
    const a = headIndex(tets, j);
    const b = headIndex(tets, j + 1);
    const c = headIndex(tets, j + 2);
    const d = headIndex(tets, j + 3);
    const x = headIndex(p, b) - headIndex(p, a);
    const y = headIndex(p, b + 1) - headIndex(p, a + 1);
    const z = headIndex(p, b + 2) - headIndex(p, a + 2);
    const u = headIndex(p, c) - headIndex(p, a);
    const v = headIndex(p, c + 1) - headIndex(p, a + 1);
    const w = headIndex(p, c + 2) - headIndex(p, a + 2);
    const l = headIndex(p, d) - headIndex(p, a);
    const m = headIndex(p, d + 1) - headIndex(p, a + 1);
    const n = headIndex(p, d + 2) - headIndex(p, a + 2);
    const bx = v * n - w * m;
    const by = w * l - u * n;
    const bz = u * m - v * l;
    const cx = m * z - n * y;
    const cy = n * x - l * z;
    const cz = l * y - m * x;
    const dx = y * w - z * v;
    const dy = z * u - x * w;
    const dz = x * v - y * u;
    const inv = headIndex(tets, j + 4);
    const J = (bx * x + by * y + bz * z) * inv;
    if (!(J > 0.2)) return Number.POSITIVE_INFINITY;
    // Symmetric compression / dilation barrier, quadratic at rest.
    // Limit tensile dilation during opposing, full-strength activation.
    // A smooth quartic penalty leaves ordinary recruitment unaffected.
    const extension = Math.max(0, J - 1.45);
    const cubic = extension * extension * extension;
    E += headIndex(tets, j + 5) * (((J - 1) * (J - 1)) / J + 12 * cubic * extension);
    const f = headIndex(tets, j + 5) * (1 - 1 / (J * J) + 48 * cubic) * inv;
    g[a] = headIndex(g, a) - f * (bx + cx + dx);
    g[a + 1] = headIndex(g, a + 1) - f * (by + cy + dy);
    g[a + 2] = headIndex(g, a + 2) - f * (bz + cz + dz);
    g[b] = headIndex(g, b) + f * bx;
    g[b + 1] = headIndex(g, b + 1) + f * by;
    g[b + 2] = headIndex(g, b + 2) + f * bz;
    g[c] = headIndex(g, c) + f * cx;
    g[c + 1] = headIndex(g, c + 1) + f * cy;
    g[c + 2] = headIndex(g, c + 2) + f * cz;
    g[d] = headIndex(g, d) + f * dx;
    g[d + 1] = headIndex(g, d + 1) + f * dy;
    g[d + 2] = headIndex(g, d + 2) + f * dz;
  }
  return E;
}

function dot(a: Float64Array, b: Float64Array) {
  let value = 0;
  for (let i = 0; i < a.length; i++) value += headIndex(a, i) * headIndex(b, i);
  return value;
}
function add(a: Float64Array, b: Float64Array, f: number) {
  for (let i = 0; i < a.length; i++) a[i] = headIndex(a, i) + headIndex(b, i) * f;
}

// Jacobi approximation of the rest curvature. Thin skin cells have
// much larger stiffness through their thickness than in the tangent plane.
export function inverseDiagonal(
  p: Float64Array,
  edges: Float64Array,
  tets: Float64Array,
  sliding: number,
) {
  const diag = new Float64Array(p.length).fill(0.15);
  for (let j = 0; j < edges.length; j += 4) {
    const a = headIndex(edges, j);
    const b = headIndex(edges, j + 1);
    const s = headIndex(edges, j + 3) / headIndex(edges, j + 2) ** 2;
    for (let k = 0; k < 3; k++) {
      const h = s * (headIndex(p, a + k) - headIndex(p, b + k)) ** 2;
      diag[a + k] = headIndex(diag, a + k) + h;
      diag[b + k] = headIndex(diag, b + k) + h;
    }
  }
  for (let j = 0; j < tets.length; j += 6) {
    const a = headIndex(tets, j);
    const b = headIndex(tets, j + 1);
    const c = headIndex(tets, j + 2);
    const d = headIndex(tets, j + 3);
    const s = 2 * headIndex(tets, j + 5) * headIndex(tets, j + 4) ** 2;
    for (let k = 0; k < 3; k++) {
      const m = (k + 1) % 3;
      const n = (k + 2) % 3;
      const x = headIndex(p, b + m) - headIndex(p, a + m);
      const y = headIndex(p, b + n) - headIndex(p, a + n);
      const u = headIndex(p, c + m) - headIndex(p, a + m);
      const v = headIndex(p, c + n) - headIndex(p, a + n);
      const l = headIndex(p, d + m) - headIndex(p, a + m);
      const r = headIndex(p, d + n) - headIndex(p, a + n);
      const db = u * r - v * l;
      const dc = l * y - r * x;
      const dd = x * v - y * u;
      diag[b + k] = headIndex(diag, b + k) + s * db ** 2;
      diag[c + k] = headIndex(diag, c + k) + s * dc ** 2;
      diag[d + k] = headIndex(diag, d + k) + s * dd ** 2;
      diag[a + k] = headIndex(diag, a + k) + s * (db + dc + dd) ** 2;
    }
  }
  // One scalar per sliding node keeps search directions tangent.
  for (let i = 0; i < sliding; i += 3)
    diag[i] =
      diag[i + 1] =
      diag[i + 2] =
        (headIndex(diag, i) + headIndex(diag, i + 1) + headIndex(diag, i + 2)) / 3;
  for (let i = 0; i < diag.length; i++) diag[i] = 1 / headIndex(diag, i);
  return diag;
}

// Quasistatic L-BFGS with Armijo backtracking. Begin from the fitted rest
// configuration on every call so reversing an edit cannot leave hysteresis.
export function equilibrium(
  rest: Float64Array,
  diag: Float64Array,
  energy: (p: Float64Array, g: Float64Array) => number,
) {
  let p = rest.slice();
  let g = rest.slice();
  let next = rest.slice();
  let grad = rest.slice();
  const dir = rest.slice();
  const history: { step: Float64Array; change: Float64Array; alpha: number; sy: number }[] = [];
  let E = energy(p, g);
  let iterations = 0;
  let scale = 0.5;
  const initial = E;
  if (!Number.isFinite(E)) throw new Error("Invalid resting tissue energy");
  const host = nativeHeadKernels();
  const packed = host && new Float64Array(10 * rest.length);
  for (; iterations < 52 && E > 1e-12; iterations++) {
    if (host && packed) {
      const width = g.length;
      history.forEach(({ step, change }, i) => {
        packed.set(step, i * 2 * width);
        packed.set(change, (i * 2 + 1) * width);
      });
      dir.set(
        new Float64Array(
          host.direction(g, diag, packed.subarray(0, history.length * 2 * width), scale),
        ),
      );
    } else {
      dir.set(g);
      for (let i = history.length - 1; i >= 0; i--) {
        const r = headIndex(history, i);
        r.alpha = dot(r.step, dir) / r.sy;
        add(dir, r.change, -r.alpha);
      }
      for (let i = 0; i < dir.length; i++)
        dir[i] = headIndex(dir, i) * (scale * headIndex(diag, i));
      for (const r of history) add(dir, r.step, r.alpha - dot(r.change, dir) / r.sy);
    }
    const decrease = dot(g, dir);
    if (decrease <= 1e-8 * initial) break;
    let trial = Number.POSITIVE_INFINITY;
    let step = 1;
    do {
      for (let i = 0; i < p.length; i++) next[i] = headIndex(p, i) - step * headIndex(dir, i);
      trial = energy(next, grad);
      if (trial <= E - 1e-4 * step * decrease) break;
      step *= 0.5;
    } while (step >= 1e-5);
    if (step < 1e-5) break;
    const h =
      history.length === 5
        ? headValue(history.shift())
        : { step: rest.slice(), change: rest.slice(), alpha: 0, sy: 0 };
    for (let i = 0; i < p.length; i++) {
      h.step[i] = headIndex(next, i) - headIndex(p, i);
      h.change[i] = headIndex(grad, i) - headIndex(g, i);
    }
    h.sy = dot(h.step, h.change);
    if (h.sy > 1e-15) {
      let curvature = 0;
      for (let i = 0; i < diag.length; i++)
        curvature += headIndex(diag, i) * headIndex(h.change, i) ** 2;
      scale = h.sy / curvature;
      history.push(h);
    }
    const oldP = p;
    const oldG = g;
    p = next;
    g = grad;
    next = oldP;
    grad = oldG;
    E = trial;
  }
  return { p, initial, energy: E, iterations, residual: Math.sqrt(dot(g, g) / g.length) };
}
