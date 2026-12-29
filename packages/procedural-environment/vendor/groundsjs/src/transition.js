// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { smooth, swellNoise } from './surfaces/base.js'

/** One boundary for the overlay, footing, weather and external planting. */
export function transition(shape, { width = 0.18, ragged = 0.16, spill = 0.08, erosion = 0.014, lip = 0, seed = 74 } = {}) {
  if (typeof shape !== 'function' || !(width > 0 && ragged >= 0 && spill >= 0 && erosion >= 0 && lip >= 0))
    throw new TypeError('Expected signed distance and valid edge dimensions')
  function distance(x, z) {
    const tongues = swellNoise(3 * x, 3 * z, seed),
      chips = swellNoise(18 * x, 18 * z, seed + 1)
    return shape(x, z) + ragged * (1.38 * (tongues - 0.5) + 0.62 * (chips - 0.5)) - spill * chips ** 3
  }
  const mask = (x, z) => {
    const d=distance(x,z)
    const reach=width*.5+spill*swellNoise(x*7,z*7,seed+3)
    return 1-smooth(-reach,reach,d)
  }
  mask.distance = distance
  mask.cut = (x, z) => {
    const d = distance(x, z)
    const bank = lip * (1 - smooth(0, width, Math.abs(d + width * 0.38)))
    const cut = erosion * (1 - smooth(0, width, Math.abs(d)))
    return (bank - cut) * (0.4 + 0.6 * swellNoise(6 * x, 6 * z, seed + 2))
  }
  mask.sample = (x, z, out = {}) => {
    const dx = distance(x + 0.015, z) - distance(x - 0.015, z),
      dz = distance(x, z + 0.015) - distance(x, z - 0.015),
      n = Math.hypot(dx, dz) || 1
    out.distance = distance(x, z)
    out.nx = dx / n
    out.nz = dz / n
    out.cover = mask(x, z)
    return out
  }
  return mask
}
