// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Store one index range per block. The query checks nearby blocks and
// intersects their actual bevel and top triangles in the horizontal plane.
export function stoneFooting(ground, parts, w, h, drainY) {
  const pitch = 0.5,
    columns = Math.ceil(w * 2 / pitch) + 1
  const bins = Array.from({ length: columns * (Math.ceil(h * 2 / pitch) + 1) }, () => [])
  const col = x => Math.floor((x + w) / pitch)
  const row = z => Math.floor((z + h) / pitch)
  const { at, surfaceAt } = ground

  function top(x, z, y, hit) {
    if (y === null) return null
    if (drainY !== null && Math.abs(z + 0.7) < 0.26 && Math.abs(x + 0.98 - 0.34 * Math.sin(z * 0.62)) < 0.21) return drainY
    const u = col(x),
      v = row(z)
    for (let i = Math.max(0, u - 1); i <= Math.min(columns - 1, u + 1); i++) {
      for (let j = Math.max(0, v - 1); j <= Math.min(row(h), v + 1); j++) {
        const bin = bins[j * columns + i]
        for (let k = 0; k < bin.length; k += 6) {
          if (Math.abs(x - bin[k]) > bin[k + 1] || Math.abs(z - bin[k + 2]) > bin[k + 1]) continue
          const geo = parts[bin[k + 3]],
            p = geo.attributes.position.array,
            indices = geo.index.array
          const start = bin[k + 4],
            end = start + bin[k + 5]
          for (let t = start; t < end; t += 3) {
            const a = 3 * indices[t],
              b = 3 * indices[t + 1],
              c = 3 * indices[t + 2]
            const bx = p[b] - p[a],
              bz = p[b + 2] - p[a + 2],
              cx = p[c] - p[a],
              cz = p[c + 2] - p[a + 2]
            const det = bx * cz - bz * cx
            if (det >= -1e-12) continue
            const s = ((x - p[a]) * cz - (z - p[a + 2]) * cx) / det
            const r = ((z - p[a + 2]) * bx - (x - p[a]) * bz) / det
            if (s < 0 || r < 0 || s + r > 1) continue
            const by = p[b + 1] - p[a + 1],
              cy = p[c + 1] - p[a + 1]
            const height = p[a + 1] + by * s + cy * r
            if (height <= y) continue
            y = height
            if (hit) {
              const nx = by * cz - bz * cy,
                nz = bx * cy - by * cx,
                l = Math.hypot(nx, det, nz)
              hit.normal[0] = nx / l
              hit.normal[1] = -det / l
              hit.normal[2] = nz / l
            }
          }
        }
      }
    }
    return y
  }
  ground.at = (x, z) => top(x, z, at(x, z))
  ground.surfaceAt = (x, z, out) => {
    const hit = surfaceAt(x, z, out)
    if (hit) hit.height = top(x, z, hit.height, hit)
    return hit
  }
  return (x, z, radius, part, start, length) => bins[row(z) * columns + col(x)].push(x, radius, z, part, start, length)
}
