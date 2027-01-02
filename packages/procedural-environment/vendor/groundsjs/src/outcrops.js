// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { clamp, smooth, swellNoise } from './surfaces/base.js'

// Continuous exposed caps keep footing, shadow caster and litter on one height field.
export function outcropField(features) {
  const pieces = []
  const bare = [0, 0, 0, 0]
  let across = 0,
    left = Infinity,
    right = -Infinity,
    near = Infinity,
    far = -Infinity
  for (const f of features) {
    if (!(Number.isFinite(f.radius) && f.radius > 0)) throw new RangeError('Expected positive radius')
    if (f.kind === 'stone') {
      const [x, z] = f.centre
      pieces.push((a, b) => {
        const u = (a - x) / f.radius,
          v = (b - z) / f.radius
        if (Math.abs(u) > 1.3 || Math.abs(v) > 1.3) return 0
        const d = Math.max(Math.hypot(u + 0.22 * v, 1.26 * v), 1.2 * u - 0.4 * v, -0.75 * u - v)
        const face = Math.sqrt(Math.max(0, 1 - d * d))
        return f.radius * face * (0.52 + 0.19 * swellNoise(a * 22, b * 22, 34))
      })
      pieces[pieces.length - 1].stone = true
    } else if (f.kind === 'root' && f.points.length >= 2) {
      const n = f.points.length - 1
      for (let i = 0; i < n; i++) {
        const [x, z] = f.points[i],
          dx = f.points[i + 1][0] - x,
          dz = f.points[i + 1][1] - z,
          len = dx * dx + dz * dz,
          pad = f.radius * 1.3,
          x0 = x + Math.min(0, dx) - pad,
          x1 = x + Math.max(0, dx) + pad,
          z0 = z + Math.min(0, dz) - pad,
          z1 = z + Math.max(0, dz) + pad
        if (!len) throw new RangeError('Root segments must have length')
        pieces.push((a, b) => {
          if (a < x0 || a > x1 || b < z0 || b > z1) return 0
          const t = clamp(((a - x) * dx + (b - z) * dz) / len),
            u = (i + t) / n
          const r = f.radius * (1 - 0.89 * u) * (1 + 0.17 * Math.sin(17 * u) + 0.08 * Math.sin(53 * u)),
            d = Math.hypot(a - x - dx * t, b - z - dz * t) / r
          if (d >= 1) return 0
          across = ((a - x) * dz - (b - z) * dx) / Math.sqrt(len)
          const ridge = 0.077 * Math.cos(23 * d + 7 * u) + 0.075 * (swellNoise(a * 64, b * 64, 85) - 0.5)
          return r * Math.sqrt(1 - d * d) * (0.74 + 0.25 * Math.sin(13 * u) + ridge)
        })
      }
    } else throw new TypeError('Expected stone or root with two or more points')
  }
  // Keep the bark atlas local even on a large plot. Its clamped border is bare.
  for (const f of features)
    for (const [x, z] of f.kind === 'stone' ? [f.centre] : f.points) {
      const pad = f.radius * 1.6 + 0.01
      left = Math.min(left, x - pad)
      right = Math.max(right, x + pad)
      near = Math.min(near, z - pad)
      far = Math.max(far, z + pad)
    }
  sample.box = [left, near, right - left, far - near]
  return sample
  function sample(x, z) {
    if (x < left || x > right || z < near || z > far) return bare
    let bark = 0,
      root = 0,
      stone = 0
    for (const piece of pieces) {
      const h = piece(x, z)
      if (piece.stone) stone = Math.max(stone, h)
      else if (h > root) {
        root = h
        bark = across
      }
    }
    const lift = Math.max(root, stone)
    if (!lift) return bare
    // A millimetre-scale bark height, sampled again for local slopes.
    let relief = 0
    if (root > stone) {
      const warp = swellNoise(21 * x, 21 * z, 844)
      const phase = bark * 331 + 9 * warp + 44 * root
      const splits = smooth(0.28, 0.92, Math.sin(phase) + 0.36 * Math.sin(2.51 * phase))
      relief = 0.0027 * (0.43 - splits) * smooth(0.003, 0.023, root) * (0.45 + warp)
    }
    return [smooth(0, 0.009, root), smooth(0, 0.009, stone), lift + relief, relief]
  }
}
