// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for compact dry wheel beds, live tufts and broken straw.
import { createGrounds } from '../height.js'
import { transition } from '../transition.js'
import { createWays } from '../ways.js'
import { smooth, swellNoise as noise } from './base.js'

// Broad, older wear determines what grows back. A narrower recent pass
// moves the soil and presses through the surviving tufts.
const lane = {
  points: [[-.51, -30], [-.13, -2.84], [.065, .42], [.093, 2.45], [-.23, 30]],
  width: 2.86, gauge: 1.53,
}
const way = createWays({ lines: [{ ...lane, use: .82 }], season: 'winter' })
const tuft = (x, z) => .58 * noise(x * 5.2, z * 4.2, 810) + .42 * noise(x * 17, z * 18, 812)
const turf = transition((x, z) => .55 * (way.mask(x, z) - .38) + .38 * (tuft(x, z) - .5),
  { width: .31, ragged: .16, spill: .024, erosion: .002, lip: .008, seed: 814 })
const moisture = (x, z) => .10 + .14 * noise(x * 1.6, z * .86, 817) + .11 * way.damp(x, z)

function bed(x, z) {
  const load = way.sample(x, z)
  const packed = smooth(.26, .65, load.wear)
  return .20 * load.height - .011 * packed + .010 * (noise(x * 17, z * 21, 818) - .5)
    + .023 * (tuft(x, z) - .5) * (1 - packed)
}

export function meadowTrack(verge) {
  return {
    size: [4, 6], cell: .023,
    layers: [
      { surface: 'rammedEarth', tint: [.98, .99, .98] },
      { surface: { ...verge, turf: (x, z) => .06 + .94 * smooth(.29, .60, tuft(x, z)) },
        mask: turf, tint: [1.02, 1.24, .93] },
    ],
    grounds: createGrounds({
      seed: 813,
      paths: [
        { ...lane, rutDepth: .054, rutWidth: .49, wetness: .13 },
        { ...lane, tread: 'tractor', rutDepth: .033, rutWidth: .39, strength: .22, wander: .068, slip: .026, wetness: .14 },
      ],
      height: bed,
    }),
    wear: way.mask, patches: .83,
    damp: (x, z) => moisture(x, z) * (.83 - .37 * turf(x, z)),
    imprints: {
      meadow: true,
      stubble: (x, z) => (.09 + .42 * smooth(.27, .79, noise(x * 2.9, z * 2.1, 819))) *
        (1 - .93 * turf(x, z)),
    },
  }
}
