// Stable Neo-Hookean XPBD, in metres, seconds, kg and Pa. Each linear
// tetrahedron carries a pair of coupled constraints. Solving the 2x2
// system together cancels the opposing forces at rest even on coarse cages.
// Macklin & Müller, MIG 2021, equations 8, 12–15 and Algorithm 1.
import { Vector3 } from "three";
const vec = () => new Vector3();
type Tet = readonly [number, number, number, number];
interface IParticle {
  rest: Vector3;
  pos: Vector3;
  old: Vector3;
  velocity: Vector3;
  mass: number;
  volumeGrad: Vector3;
  pinned: boolean;
  inv: number;
}
function element(nodes: IParticle[], ids: Tet) {
  const points = ids.map((i) => nodes[i] as IParticle);
  const [o, a, b, c] = points.map((p) => p.rest) as [Vector3, Vector3, Vector3, Vector3];
  const x = a.clone().sub(o);
  const y = b.clone().sub(o);
  const z = c.clone().sub(o);
  const u = vec().crossVectors(y, z);
  const v = vec().crossVectors(z, x);
  const w = vec().crossVectors(x, y);
  const det = x.dot(u);
  if (Math.abs(det) < 1e-11) throw Error("Degenerate tissue element");
  for (const t of [u, v, w]) t.divideScalar(det);
  const volume = Math.abs(det) / 6;
  for (const p of points) p.mass += (volume * 980) / 4;
  return { points, grad: [vec().sub(u).sub(v).sub(w), u, v, w], volume, ld: 0, lh: 0 };
}
export function tissue(rest: readonly Vector3[], indices: readonly Tet[], fixed: number) {
  const nodes = rest.map((r, i) => ({
    rest: r,
    pos: r.clone(),
    old: r.clone(),
    velocity: vec(),
    mass: 0,
    volumeGrad: vec(),
    pinned: i < fixed,
    inv: 0,
  }));
  const elements = indices.map((ids) => element(nodes, ids));
  for (const p of nodes) if (!p.pinned) p.inv = 1 / p.mass;
  const [x, y, z, u, v, w] = [vec(), vec(), vec(), vec(), vec(), vec()];
  const d = [vec(), vec(), vec(), vec()];
  const h = [vec(), vec(), vec(), vec()];
  // F = Ds Dm^-1. grad contains the barycentric shape gradients.
  function gradient(e: ReturnType<typeof element>) {
    x.setScalar(0);
    y.setScalar(0);
    z.setScalar(0);
    for (let i = 0; i < 4; i++) {
      const a = (e.points[i] as (typeof e.points)[number]).pos;
      const g = e.grad[i] as (typeof e.grad)[number];
      x.addScaledVector(a, g.x);
      y.addScaledVector(a, g.y);
      z.addScaledVector(a, g.z);
    }
    u.crossVectors(y, z);
    v.crossVectors(z, x);
    w.crossVectors(x, y);
    return x.dot(u);
  }
  function project(e: ReturnType<typeof element>, mu: number, bulk: number, dt: number) {
    const J = gradient(e);
    const D = Math.sqrt(x.lengthSq() + y.lengthSq() + z.lengthSq()) || 1e-12;
    const ad = 1 / (mu * e.volume * dt * dt);
    const ah = 1 / (bulk * e.volume * dt * dt);
    let a = ad;
    let b = 0;
    let c = ah;
    for (let i = 0; i < 4; i++) {
      const g = e.grad[i] as (typeof e.grad)[number];
      const k = (e.points[i] as (typeof e.points)[number]).inv;
      const r = (d[i] as (typeof d)[number])
        .copy(x)
        .multiplyScalar(g.x)
        .addScaledVector(y, g.y)
        .addScaledVector(z, g.z)
        .divideScalar(D);
      const s = (h[i] as (typeof h)[number])
        .copy(u)
        .multiplyScalar(g.x)
        .addScaledVector(v, g.y)
        .addScaledVector(w, g.z);
      a += k * r.lengthSq();
      b += k * r.dot(s);
      c += k * s.lengthSq();
    }
    const rd = -D - ad * e.ld;
    const rh = 1 + mu / bulk - J - ah * e.lh;
    const det = a * c - b * b;
    const dl = (c * rd - b * rh) / det;
    const hl = (a * rh - b * rd) / det;
    e.ld += dl;
    e.lh += hl;
    for (let i = 0; i < 4; i++) {
      const p = e.points[i] as (typeof e.points)[number];
      if (p.inv)
        p.pos
          .addScaledVector(d[i] as (typeof d)[number], p.inv * dl)
          .addScaledVector(h[i] as (typeof h)[number], p.inv * hl);
    }
  }
  function step(dt: number, mu: number, iterations = 3) {
    for (const e of elements) e.ld = e.lh = 0;
    for (let pass = 0; pass < iterations; pass++) {
      for (let j = 0; j < elements.length; j++) {
        const e = elements[pass % 2 ? elements.length - 1 - j : j] as (typeof elements)[number];
        project(e, mu, mu * 32, dt);
      }
    }
  }
  // Local compressibility still allows a soft cage to lose volume as
  // a whole. Project its integrated volume with a single hard constraint.
  function preserveVolume() {
    for (const p of nodes) p.volumeGrad.setScalar(0);
    let error = 0;
    let denom = 0;
    for (const e of elements) {
      error += (gradient(e) - 1) * e.volume;
      for (let i = 0; i < 4; i++) {
        const g = e.grad[i] as (typeof e.grad)[number];
        const a = (e.points[i] as (typeof e.points)[number]).volumeGrad;
        a.addScaledVector(u, g.x * e.volume)
          .addScaledVector(v, g.y * e.volume)
          .addScaledVector(w, g.z * e.volume);
      }
    }
    for (const p of nodes) denom += p.inv * p.volumeGrad.lengthSq();
    if (denom > 1e-16)
      for (const p of nodes) p.pos.addScaledVector(p.volumeGrad, (-error * p.inv) / denom);
  }
  function stats() {
    let volume = 0;
    let current = 0;
    let minJ = Number.POSITIVE_INFINITY;
    for (const e of elements) {
      const j = gradient(e);
      volume += e.volume;
      current += e.volume * j;
      minJ = Math.min(minJ, j);
    }
    return { mass: volume * 980, volumeRatio: current / volume, minJ, elements: elements.length };
  }
  return { nodes, step, stats, preserveVolume };
}
