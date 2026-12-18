import { HEAD, type IFaceTemplate } from "../archive.js";
import { headIndex, headValue } from "../indexed.js";
import type { SkullAtlas } from "./atlas.js";
import { determinant } from "./elastic.js";
import { type SkullFront, cable } from "./path.js";
import { registerSkull } from "./skull.js";

// Material coordinates in the undeformed template in mm, with y=0 at 1.6 m.
// Each column runs from the sliding deep fascia up through the active layer,
// subcutaneous fat and dermis. The grid excludes the open palpebral region.
export const cols = 23,
  rows = 18,
  plane = cols * rows;
const firstY = -30;
const firstX = -66;
const h = 6;
const clamp = (v: number, max = 1) => Math.max(0, Math.min(max, v));
const ramp = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));
const slot = (x: number, y: number) => ((y - firstY) * cols + x - firstX) / h;
const point = (x: number, y: number, layer: number) => 3 * (slot(x, y) + plane * layer);
const opening = (x: number, y: number) => ((Math.abs(x) - 33) / 18) ** 2 + ((y - 6) / 10) ** 2 < 1;

// A cubic B-spline transfers a piecewise linear cage displacement onto
// the dense face without exposing a tetrahedral seam in the skin normals.
function cubic(t: number) {
  return [
    (1 - t) ** 3 / 6,
    (4 - 6 * t * t + 3 * t ** 3) / 6,
    (1 + 3 * t + 3 * t * t - 3 * t ** 3) / 6,
    t ** 3 / 6,
  ];
}
export function register({ anchor, triangles }: IFaceTemplate) {
  const bind = [];
  const ids = [];
  const weights = [];
  const lidGuard = [];
  const faces = [];
  const affected = new Uint8Array(HEAD);
  const cells: { i: number; z: number; w: number }[][] = Array.from({ length: plane }, () => []);
  for (let i = 0; i < HEAD; i++) {
    const x = headIndex(anchor, i * 3) * 1000;
    const y = headIndex(anchor, i * 3 + 1) * 1000 - 1600;
    const z = headIndex(anchor, i * 3 + 2) * 1000;
    if (z < 35 || Math.abs(x) > 73 || y < firstY - h || y > 78) continue;
    const u = (x - firstX) / h;
    const v = (y - firstY) / h;
    const j = Math.floor(u);
    const k = Math.floor(v);
    for (let b = Math.max(0, k); b <= Math.min(rows - 1, k + 1); b++)
      for (let a = Math.max(0, j); a <= Math.min(cols - 1, j + 1); a++) {
        const d = (u - a) ** 2 + (v - b) ** 2;
        if (d < 1.15) headIndex(cells, b * cols + a).push({ i: i * 3, z, w: (1.15 - d) ** 2 });
      }
    // The orbital margin is free to move. The lash line and palpebral
    // closure remain the ocular rig's boundary, even during a hard blink.
    const orbit = Math.hypot((Math.abs(x) - 33) / 18.8, (y - 6) / 8.5);
    const lock =
      ramp((orbit - 1.19) / 1.38) *
      ramp((z - 49) / 23) *
      ramp((66 - Math.abs(x)) / 10) *
      ramp((y - firstY) / 12) *
      ramp((72 - y) / 12);
    if (!lock) continue;
    affected[i] = 1;
    const a = cubic(u - j);
    const b = cubic(v - k);
    bind.push(3 * i);
    // An unusually deep lid fold may need a broader fixed boundary when
    // tissue and ocular poses conflict. Keep its influence near the orbit.
    lidGuard.push(ramp((orbit - 1.51) / 0.87));
    for (let m = 0; m < 4; m++)
      for (let n = 0; n < 4; n++) {
        ids.push(3 * (plane * 3 + clamp(j + n - 1, cols - 1) + cols * clamp(k + m - 1, rows - 1)));
        weights.push(headIndex(a, n) * headIndex(b, m) * lock * 0.001);
      }
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = headIndex(triangles, i);
    const b = headIndex(triangles, i + 1);
    const c = headIndex(triangles, i + 2);
    if (headIndex(affected, a) || headIndex(affected, b) || headIndex(affected, c))
      faces.push(a, b, c);
  }
  // Track the exterior skin in template coordinates. The forward depth
  // test excludes the inner surface of eyelids and the nasal cavity.
  const samples = cells.map((cell, i) => {
    if (!cell.length) throw Error(`Missing upper face registration sample ${i}`);
    const high = Math.max(...cell.map((p) => p.z));
    const surface = cell.filter((p) => p.z > high - 6);
    const sum = surface.reduce((s, p) => s + p.w, 0);
    return surface.map((p) => [p.i, p.w / sum] as const);
  });
  return {
    samples,
    anchor,
    triangles,
    lidGuard: new Float32Array(lidGuard),
    bind: new Uint32Array(bind),
    ids: new Uint16Array(ids),
    weights: new Float32Array(weights),
    faces: new Uint32Array(faces),
  };
}

// A shell estimate from the fitted neutral, rather than an inferred subject
// scan. Low-pass registration avoids copying fine wrinkles into the support.
function support({ anchor, samples }: ReturnType<typeof register>, rest: Float32Array) {
  const surface = new Float64Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    surface[i * 3] = firstX + h * (i % cols);
    surface[i * 3 + 1] = firstY + h * Math.floor(i / cols);
    for (const [v, w] of headIndex(samples, i)) {
      for (let k = 0; k < 2; k++)
        surface[i * 3 + k] =
          headIndex(surface, i * 3 + k) +
          1000 * w * (headIndex(rest, v + k) - headIndex(anchor, v + k));
      surface[i * 3 + 2] = headIndex(surface, i * 3 + 2) + 1000 * w * headIndex(rest, v + 2);
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const input = surface.slice();
    for (let i = 0; i < plane; i++)
      for (let k = 0; k < 3; k++) {
        const j = 3 * i + k;
        if (i % cols && i % cols < cols - 1)
          surface[j] =
            headIndex(surface, j) +
            0.19 * (headIndex(input, j - 3) + headIndex(input, j + 3) - 2 * headIndex(input, j));
        if (i >= cols && i < plane - cols)
          surface[j] =
            headIndex(surface, j) +
            0.19 *
              (headIndex(input, j - 3 * cols) +
                headIndex(input, j + 3 * cols) -
                2 * headIndex(input, j));
      }
  }
  return surface;
}

function attachMuscles(p: number[], atlas: Float64Array, cast: SkullFront) {
  const fibres: {
    id: string;
    a: number;
    b: number;
    ratio: number;
    stiffness: number;
    length: number;
  }[] = [];
  // Immutable copies of bony origins and superior aponeurosis. Intermediate
  // path points are free tissue nodes. Endpoints insert into the skin side.
  function path(
    id: string,
    ratio: number,
    stiffness: number,
    nodes: [number, number, number][],
    anchorEnd = false,
  ) {
    let a = 0;
    for (let i = 0; i < nodes.length; i++) {
      const [x, y, d] = headIndex(nodes, i);
      let b = point(x, y, d);
      if (i === 0 || (anchorEnd && i === nodes.length - 1)) {
        let y0 = headIndex(p, b + 1);
        let z = headIndex(p, b + 2);
        if (d === 0) {
          const bone = headIndex(atlas, b / 3);
          // At a nasal seam a ray may miss the bone or hit a recessed
          // wall. Look over the local attachment footprint for an anterior
          // lip that would otherwise obstruct the first cable segment.
          if (Number.isFinite(bone)) z = bone + 0.12;
          const reach = Number.isFinite(bone) ? 1.25 : 3;
          for (let step = 0.125; step <= reach; step += 0.125) {
            const candidate = cast(headIndex(p, b), headIndex(p, b + 1) + step);
            if (
              candidate !== null &&
              candidate > z + 0.03 &&
              candidate < headIndex(p, b + 3 * plane * 3 + 2)
            ) {
              y0 = headIndex(p, b + 1) + step;
              z = candidate + 0.22;
            }
          }
        }
        p.push(headIndex(p, b), y0, z);
        b = p.length - 3;
      }
      if (i > 0) fibres.push({ id, a, b, ratio, stiffness, length: 0 });
      a = b;
    }
  }
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // Vertical frontalis fan from the galea to the supraorbital skin.
    for (let i = 1; i <= 9; i++) {
      const x = s * 6 * i;
      const y = i >= 8 ? 24 : 30;
      const region = i <= 4 ? "frontalMedial" : "frontalLateral";
      path(region + side, i === 9 ? 0.16 : 0.23, 35, [
        [x, 66, 1],
        [x, 48, 1],
        [x, y, 2],
      ]);
    }
    // Medial origins on the supraciliary arch, fanning out and forward
    // through the active layer toward the central eyebrow.
    for (const [u, v] of [
      [24, 24],
      [30, 30],
      [36, 30],
      [30, 24],
    ] as const)
      path(`corrugator${side}`, 0.28, 36, [
        [s * 6, 18, 0],
        [s * u, v, 2],
      ]);
    for (const x of [12, 18])
      path(`depressorBrow${side}`, 0.33, 42, [
        [s * 6, 12, 0],
        [s * x, 30, 2],
      ]);
    // Two circumferential bundles around each orbital opening. Both ends
    // attach at the medial rim. The lower arc recruits the malar tissue.
    for (let i = 0; i <= 1; i++) {
      const r = i * 6;
      path(
        `orbitalSqueeze${side}`,
        0.22,
        29,
        [
          [12, 12, 0],
          [24, 24 + r, 2],
          [42, 24 + r, 2],
          [54 + r, 18, 1],
          [60 + r, 6, 1],
          [54 + r, -6, 1],
          [42, -12 - r, 2],
          [24, -12 - r, 2],
          [12, 0, 0],
        ].map(([x, y, d]) => [headValue(x) * s, headValue(y), headValue(d)]),
        true,
      );
    }
  }
  for (const x of [-6, 0, 6])
    path("procerus", 0.23, 33, [
      [x, 0, 0],
      [x, 24, 2],
    ]);
  return fibres;
}

// Near a socket the first triangle along a ray can jump abruptly from
// the orbital wall to the rim. Continue the exterior over the edge with
// bounded slopes for line search. Retain exact mesh casts for the origins.
function contactField(front: SkullFront): SkullFront {
  const h = 1.5;
  const w = 105;
  const r = 85;
  const z = new Float64Array(w * r);
  for (let j = 0; j < r; j++)
    for (let i = 0; i < w; i++) z[j * w + i] = front(h * i - 78, h * j - 42) ?? 0;
  // Upper Lipschitz extension into unsupported cells.
  const step = 1.35 * h;
  for (let i = 0; i < z.length; i++) {
    if (i % w) z[i] = Math.max(headIndex(z, i), headIndex(z, i - 1) - step);
    if (i >= w) z[i] = Math.max(headIndex(z, i), headIndex(z, i - w) - step);
  }
  for (let i = z.length - 1; i >= 0; i--) {
    if (i % w < w - 1) z[i] = Math.max(headIndex(z, i), headIndex(z, i + 1) - step);
    if (i < z.length - w) z[i] = Math.max(headIndex(z, i), headIndex(z, i + w) - step);
  }
  const original = z.slice();
  for (let pass = 0; pass < 4; pass++) {
    const src = z.slice();
    for (let i = w; i < z.length - w; i++)
      if (i % w && i % w < w - 1) {
        const avg =
          (headIndex(src, i - w) +
            headIndex(src, i + w) +
            headIndex(src, i - 1) +
            headIndex(src, i + 1)) *
          0.25;
        z[i] = Math.max(headIndex(original, i), 0.45 * headIndex(src, i) + 0.55 * avg);
      }
  }
  return (x, y, slope) => {
    const u = (x + 78) / h;
    const v = (y + 42) / h;
    const a = Math.floor(u);
    const b = Math.floor(v);
    if (a < 0 || a >= w - 1 || b < 0 || b >= r - 1) return null;
    const i = a + w * b;
    const f = u - a;
    const g = v - b;
    const top = headIndex(z, i) * (1 - f) + headIndex(z, i + 1) * f;
    const bottom = headIndex(z, i + w) * (1 - f) + headIndex(z, i + w + 1) * f;
    if (slope) {
      slope[0] =
        ((headIndex(z, i + 1) - headIndex(z, i)) * (1 - g) +
          (headIndex(z, i + w + 1) - headIndex(z, i + w)) * g) /
        h;
      slope[1] = (bottom - top) / h;
    }
    return top * (1 - g) + bottom * g + 0.48;
  };
}

export function buildCage(
  binding: ReturnType<typeof register>,
  rest: Float32Array,
  sourceAtlas: SkullAtlas,
) {
  const shell = support(binding, rest);
  const p = new Array<number>(plane * 12);
  const normals = new Float64Array(plane * 3);
  const cells: number[] = [];
  const edges: number[] = [];
  const surface = [];
  const fixed = new Set<number>();
  const links = new Set<number>();
  const skull = registerSkull(rest, binding.triangles, sourceAtlas);
  const front = contactField(skull.front);
  const atlas = new Float64Array(plane).fill(Number.NaN);
  const gap = new Float64Array(plane);
  for (let i = 0; i < plane; i++) {
    const x = firstX + h * (i % cols);
    const y = firstY + h * Math.floor(i / cols);
    // Retain soft support across the temples and sockets where a front
    // ray has no anterior hit. Never reach through to the posterior orbit.
    const prior =
      (5.7 + 2 * ramp((48 - y) / 25) + 4 * ramp(-y / 23) * ramp((Math.abs(x) - 10) / 15)) *
      (1 + 0.55 * (Math.abs(x) / 66) ** 3);
    const a = 3 * i;
    const depth = skull.depth(
      headIndex(shell, a),
      headIndex(shell, a + 1),
      headIndex(shell, a + 2),
    );
    gap[i] = prior;
    if (depth !== null) {
      atlas[i] = headIndex(shell, a + 2) - depth;
      gap[i] = Math.min(depth, 1.6 * prior);
    } else {
      // Near a sharp bridge the smoothed shell can lie closer than the
      // cast's lower confidence threshold. Clear the surface regardless.
      const z = skull.front(headIndex(shell, a), headIndex(shell, a + 1));
      if (z != null && headIndex(shell, a + 2) - z < 2) {
        atlas[i] = z;
        gap[i] = 3.4;
      }
    }
  }
  // Fill gaps between bony regions with a regularized support shell.
  // Permit outward smoothing only on measured points. Keep the muscle
  // origins themselves on the atlas even when deeper than the sheet.
  for (let pass = 0; pass < 3; pass++) {
    const source = gap.slice();
    for (let i = cols; i < plane - cols; i++)
      if (i % cols && i % cols < cols - 1) {
        const mean =
          (headIndex(source, i - 1) +
            headIndex(source, i + 1) +
            headIndex(source, i - cols) +
            headIndex(source, i + cols)) *
          0.25;
        gap[i] = Math.min(
          0.55 * headIndex(source, i) + 0.45 * mean,
          headIndex(shell, 3 * i + 2) -
            (Number.isFinite(headIndex(atlas, i)) ? headIndex(atlas, i) : Number.NEGATIVE_INFINITY),
        );
      }
  }
  for (let i = 0; i < plane; i++) {
    const supportZ = front(headIndex(shell, 3 * i), headIndex(shell, 3 * i + 1));
    const limit = Math.max(
      supportZ ?? Number.NEGATIVE_INFINITY,
      Number.isFinite(headIndex(atlas, i)) ? headIndex(atlas, i) : Number.NEGATIVE_INFINITY,
    );
    const depth = Math.max(3.4, Math.min(headIndex(gap, i), headIndex(shell, 3 * i + 2) - limit));
    shell[3 * i + 2] = Math.max(headIndex(shell, 3 * i + 2), limit + depth);
    const dermis = Math.min(1.65, 0.3 * depth);
    const muscle = Math.min(2.25, 0.36 * depth);
    for (let layer = 0; layer < 4; layer++) {
      const a = (i + plane * layer) * 3;
      p[a] = headIndex(shell, 3 * i);
      p[a + 1] = headIndex(shell, 3 * i + 1);
      p[a + 2] = headIndex(shell, 3 * i + 2) - headIndex([depth, depth - muscle, dermis, 0], layer);
      if (!(i % cols) || i % cols === cols - 1 || i < cols || i >= plane - cols) fixed.add(a);
    }
  }
  for (let i = 0; i < plane; i++) {
    const a = i * 3;
    if (fixed.has(a)) continue;
    const l = a - 3;
    const r = a + 3;
    const t = a + 3 * cols;
    const b = a - 3 * cols;
    const x = headIndex(p, r) - headIndex(p, l);
    const y = headIndex(p, r + 1) - headIndex(p, l + 1);
    const z = headIndex(p, r + 2) - headIndex(p, l + 2);
    const u = headIndex(p, t) - headIndex(p, b);
    const v = headIndex(p, t + 1) - headIndex(p, b + 1);
    const w = headIndex(p, t + 2) - headIndex(p, b + 2);
    const f = y * w - z * v;
    const g = z * u - x * w;
    const k = x * v - y * u;
    const length = Math.hypot(f, g, k);
    normals.set([f / length, g / length, k / length], a);
  }
  function link(a: number, b: number) {
    const key = Math.min(a, b) * p.length + Math.max(a, b);
    if (links.has(key)) return;
    links.add(key);
    const i = Math.floor(a / (3 * plane));
    const j = Math.floor(b / (3 * plane));
    const stiffness =
      i === j
        ? headIndex([0.55, 1.2, 1.45, 2.25], i)
        : headIndex([0.85, 0.55, 1.75], Math.min(i, j));
    const len = Math.hypot(
      headIndex(p, a) - headIndex(p, b),
      headIndex(p, a + 1) - headIndex(p, b + 1),
      headIndex(p, a + 2) - headIndex(p, b + 2),
    );
    edges.push(a, b, len, (stiffness * 6) / len);
  }
  function tet(a: number, second: number, third: number, d: number, layer: number) {
    let b = second;
    let c = third;
    let volume = determinant(p, a, b, c, d);
    if (volume < 0) {
      [b, c] = [c, b];
      volume = -volume;
    }
    if (!(volume > 0.01)) throw Error("Degenerate reference tissue cell");
    cells.push(a, b, c, d, 1 / volume, (headIndex([6, 8, 6], layer) * volume) / 12);
    link(a, b);
    link(a, c);
    link(a, d);
    link(b, c);
    link(b, d);
    link(c, d);
  }
  // Six tetrahedra per cell. Mirror connectivity to avoid producing a
  // preferred left/right shear direction during symmetric recruitment.
  for (let x = 0; x < 66; x += h)
    for (let y = firstY; y < 72; y += h)
      for (const s of [-1, 1]) {
        if (opening(x + 3, y + 3)) continue;
        for (let layer = 0; layer < 3; layer++) {
          const a = point(x * s, y, layer);
          const u = s * 3;
          const v = cols * 3;
          const w = plane * 3;
          const ring = [u, u + v, v, v + w, w, w + u];
          for (let i = 0; i < 6; i++)
            tet(a, a + headIndex(ring, i), a + headIndex(ring, (i + 1) % 6), a + u + v + w, layer);
          if (layer === 2)
            surface.push(a + w, a + w + u, a + w + u + v, a + w, a + w + u + v, a + w + v);
        }
      }
  const fibres = attachMuscles(p, atlas, skull.front);
  const measure = cable(front);
  for (const f of fibres) f.length = measure(p, f.a, f.b);
  return {
    rest: new Float64Array(p),
    normals,
    atlas,
    front,
    measure,
    cast: skull.front,
    fixed: [...fixed],
    edges: new Float64Array(edges),
    tets: new Float64Array(cells),
    surface: new Uint16Array(surface),
    fibres,
  };
}
