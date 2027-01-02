// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { BufferGeometry, Float32BufferAttribute } from 'three'

export const LAWN_HEIGHT = 0.045
/** Splits a polygon along the zero line of a vertex value. Returns [negative, positive, cut]. */
function split(poly, k) {
  const neg = [], pos = [], cut = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    ;(a[k] < 0 ? neg : pos).push(a)
    if ((a[k] < 0) !== (b[k] < 0)) {
      // Interpolate from the same end on both sides of an edge, so that neighbours share the point exactly
      const flip = a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]), p = flip ? b : a, q = flip ? a : b, t = p[k] / (p[k] - q[k])
      const m = p.map((v, n) => v + (q[n] - v) * t); m[k] = 0
      neg.push(m); pos.push(m); cut.push(m)
    }
  }
  return [neg, pos, cut]
}

/** Grid clipped at the outlines of holes, lawns and beds. Kinds: 0 gravel, 1 lawn, 2 earth edge, 3 soil. On edges the third state value is 1 under the turf and 0 at the foot. */
export function buildMesh({ size: [w, d], centre: [cx, cz], cell, grounds, lawn, bed, hole, bedHeight, holeDepth }) {
  const nx = Math.ceil(w / cell), nz = Math.ceil(d / cell), pos = [], nor = [], aux = [], index = [], s = {}
  const far = () => 9, L = lawn ?? far, B = bed ?? far, H = hole ?? far
  const rise = v => { const k = Math.max(0, Math.min(1, -v[3] / 0.35)); return bedHeight * k * (2 - k) }
  const put = (v, kind, y, n, sod) => {
    grounds.sample(v[0], v[1], s)
    const m = n ?? grounds.normal(v[0], v[1])
    pos.push(v[0], s.y + y, v[1]); nor.push(...m); aux.push(kind, s.rut, sod ?? s.ridge, s.wet)
    return pos.length / 3 - 1
  }
  const face = (poly, kind, lift) => {
    if (poly.length < 3) return
    const ids = poly.map(v => put(v, kind, lift(v)))
    for (let i = 2; i < ids.length; i++) index.push(ids[0], ids[i - 1], ids[i])
  }
  const wall = (cut, k, sign, kind, top, bottom, field) => {
    if (cut.length !== 2) return
    let [a, b] = cut
    const e = 0.01, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2
    let gx = (field(mx + e, mz) - field(mx - e, mz)) * sign, gz = (field(mx, mz + e) - field(mx, mz - e)) * sign
    const l = Math.hypot(gx, gz) || 1, n = [gx / l, 0, gz / l]
    if ((b[0] - a[0]) * n[2] - (b[1] - a[1]) * n[0] < 0) [a, b] = [b, a]
    const green = +(top === LAWN_HEIGHT), i = put(a, kind, top, n, green), j = put(b, kind, top, n, green), p = put(a, kind, bottom, n, 0), q = put(b, kind, bottom, n, 0)
    index.push(i, p, j, j, p, q)
  }
  const shared = new Map(), corner = (i, j) => { const x = cx - w / 2 + w * i / nx, z = cz - d / 2 + d * j / nz; return [x, z, L(x, z), B(x, z), H(x, z)] }
  let row = Array.from({ length: nx + 1 }, (_, i) => corner(i, 0))
  for (let j = 0; j < nz; j++) {
    const next = Array.from({ length: nx + 1 }, (_, i) => corner(i, j + 1))
    for (let i = 0; i < nx; i++) {
      const q = [row[i], next[i], next[i + 1], row[i + 1]], same = k => q.every(v => v[k] < 0) || q.every(v => v[k] >= 0)
      if (same(2) && same(3) && same(4)) {
        if (q[0][4] < 0) continue
        const kind = q[0][2] >= 0 ? 0 : q[0][3] < 0 ? 3 : 1
        const id = q.map((v, n) => { const key = ((j + (n === 1 || n === 2)) * (nx + 1) + i + (n > 1)) * 4 + kind; let a = shared.get(key); if (a === undefined) shared.set(key, a = put(v, kind, kind === 0 ? 0 : LAWN_HEIGHT + (kind === 3 ? rise(v) : 0))); return a })
        index.push(id[0], id[1], id[2], id[0], id[2], id[3])
        continue
      }
      for (const t of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) {
        const [, solid, rim] = split(t, 4)
        const inLawn = L((t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3) < 0
        wall(rim, 4, -1, 2, inLawn ? LAWN_HEIGHT : 0, -holeDepth, H)
        if (solid.length < 3) continue
        const [green, path, edge] = split(solid, 2)
        face(path, 0, () => 0); wall(edge, 2, 1, 2, LAWN_HEIGHT, 0, L)
        if (green.length < 3) continue
        const [soil, turf] = split(green, 3)
        face(turf, 1, () => LAWN_HEIGHT); face(soil, 3, v => LAWN_HEIGHT + rise(v))
      }
    }
    row = next
    for (const key of shared.keys()) if (key < (j + 1) * (nx + 1) * 4) shared.delete(key); else break
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new Float32BufferAttribute(nor, 3)); g.setAttribute('groundState', new Float32BufferAttribute(aux, 4))
  g.setIndex(index); g.computeBoundingBox(); g.computeBoundingSphere()
  return g
}
