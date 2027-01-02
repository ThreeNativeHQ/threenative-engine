// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for three boot impressions and a shallow pool beside the leaf drifts.
import { createGrounds } from '../height.js'
import { transition } from '../transition.js'
import { createWays } from '../ways.js'
import { smooth, swellNoise as noise } from './base.js'
import { rammedEarth } from './rammed-earth.js'

const way = createWays({ season: 'winter', lines: [{
  points: [[-.26, -16], [-.08, -2.4], [.07, 1.65], [.04, 14]], width: 2.71, gauge: 1.46, use: .78,
}] })
const margin = transition((x, z) => 1.39 - Math.abs(x) + .25 * (noise(x, z * 1.3, 780) - .5),
  { width: .32, spill: .08, ragged: .17, lip: .019, seed: 782 })
const pressure = (x, z) => smooth(-.04, .18, margin.distance(x, z)) *
  (.91 + .09 * way.mask(x, z))

// The windrow wraps around a worn, nearly bare footpath.
function bed(x, z) {
  const across = x + .44 + .18 * (noise(x * 2, z, 788) - .5)
  const shade = noise(x * .75, z * .86, 789)
  const patch = noise(x * 3.2, z * 2.8, 790)
  const drift = smooth(.38, .69, .35 * shade + .46 * patch + .19 * noise(x * 11, z * 13, 791))
  const bank = smooth(-.38, -.06, margin.distance(x, z))
  const scuff = smooth(.085, .17, Math.hypot(x - .46, z - .68))
  return (.015 + drift * .97) * (.25 + .75 * bank) * smooth(.09, .38, Math.abs(across)) * scuff
}

// The low spot bends along the wheel bed and widens towards its outlet.
// Fine crumbs settle in the bowl, leaving a smoother waterline.
function floor(x, z) {
  const u = x - .69 + .059 * Math.cos(13.5 * (z + .29))
  const v = z + .34 - .23 * u
  const bowl = Math.hypot((u - .034) / .324, (v + .089) / .39)
  const runnel = Math.hypot((u + .062) / .245, (v - .161) / .349)
  const r = Math.min(bowl, runnel) - .38 * Math.max(0, .66 - Math.abs(bowl - runnel)) ** 2
  const bank = r + .19 * (noise(x * 9 + z * 4, z * 8 - x * 4, 794) - .5)
  const lumps = .015 * (noise(x * 8, z * 9, 792) - .5) + .007 * (noise(x * 21, z * 17, 793) - .5)
  const base = .58 * way.height(x, z)
  return base + lumps * (.22 + .78 * smooth(.57, 1.15, r))
    - (.073 + base) * (1 - smooth(.08, 1.1, bank))
}

export function leafMud(verge) {
  const ground = createGrounds({
    height: floor,
    walks: [{
      points: [[.01, 1.277], [.36, .918], [.31, .06]], tread: 'boot', phase: .018, stride: .53,
      length: .296, width: .108, spacing: .17, depth: .012, wetDepth: .016, wander: .016,
    }],
    soilMoisture: (x, z) => smooth(.21, .86, noise(x * 1.6, z * 1.4, 795)),
  })
  return {
    size: [4, 6], cell: .023,
    layers: [
      { surface: { ...rammedEarth, name: 'leafMud', shader: 'rammedEarth', fieldStep: .018,
          step: { kind: 'mud', material: 'mud', hard: false } },
        tint: [.75, .79, .87] },
      { surface: verge, mask: margin },
    ],
    grounds: ground,
    wear: way.mask,
    damp: (x, z) => {
      const { footprint, y } = ground.sample(x, z)
      return .11 + pressure(x, z) * (.17 + .53 * smooth(.012, .038, -y) + .21 * footprint)
    },
    weather: {
      seed: 789, litter: .57, litterBed: bed, litterMix: [0, .11, .018, .872], leafPressure: pressure,
      wear: way.mask, shade: .42, moisture: (x, z) => .14 + .35 * pressure(x, z), mud: .42,
    },
    imprints: { puddles: { fill: .49, minDepth: .019, shoreline: .028, turbidity: .78 } },
  }
}
