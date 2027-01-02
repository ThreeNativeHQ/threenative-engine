// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to share the same passes with the flooded lane.
import { createGrounds } from '../height.js'
import { baked, cell, pigment } from './bake.js'
import { clamp, smooth, swellNoise as noise } from './base.js'

// The older run turns across the lane. The narrow tyres straddle its
// outer bank on one side and skim the inner bars on the other.
const lane = [[0, -48], [0, 48]]
const traffic = {
  seed: 463,
  wetness: .34,
  paths: [
    { points: [[-14, -48], [14.5, 48]], tread: 'tractor', gauge: 1.53, strength: .73, wander: .085, slip: .028 },
    { points: lane, tread: 'tractor', gauge: 1.55, wander: .082, slip: .012 },
    { points: lane, tread: 'car', gauge: 1.48, passes: [.34], wander: .085, slip: .008 },
  ],
}
const wheels = createGrounds(traffic)
const wheel = {}
function clay(x, z) {
  const w = wheels.sample(x, z, wheel)
  const compact = 1 - smooth(.16, .58, Math.abs(x) + .17 * (noise(x * 3, z * 2, 604) - .5))
  const crumbled = clamp(.52 + 1.63 * w.shoulder - .47 * compact - .16 * w.rut - .68 * w.lug)
  w.compact = compact
  w.crumbled = crumbled
  return w
}

function paint(x, z) {
  const w = clay(x, z)
  const fleck = noise(x * 76 + 31 * z, z * 76 - 31 * x, 608)
  const patch = noise(x * 4.7, z * 5, 609)
  let stone = 0
  if (w.compact > 0 && w.rut < .6) {
    const c = cell(x, z, .023)
    stone = w.compact * smooth(.48, .85, c.h[1] + .23 * (patch - .5)) *
      (1 - smooth(.06, .13 + .25 * c.h[2], c.r))
  }
  // Store pressure, crumbling and exposed aggregate separately so a
  // fresh wall can reflect the sky without wetting the crumbs above it.
  const film = clamp((.29 * w.rut + .86 * w.lug) * (.70 + .52 * patch) - .32 * w.shoulder)
  let grit = .54 + (fleck - .5) * (.22 + .56 * w.crumbled) + .25 * (patch - .5) + .14 * w.shoulder
  if (w.crumbled > .12) {
    const chips = cell(x + .012 * fleck, z + .009 * patch, .041)
    const cleft = 1 - smooth(.0008, .0057, chips.edge)
    grit += w.crumbled * (.59 * (chips.h[1] - .41) - .52 * cleft)
  }
  grit = clamp(grit)
  const rgb = Math.round(255 * film) << 16 | Math.round(255 * grit) << 8 | Math.round(255 * stone)
  const depth = -.008 * clamp(.38 * w.lug + .19 * w.rut + (.34 + .48 * w.crumbled) * (1 - grit) - .48 * stone)
  return pigment(rgb, 1, depth)
}

const surface = baked('tractorTrack', 'Tractor tracks in wet clay', .008, paint, {
  material: 'mud', hard: false, pitch: .004,
  swell(x, z) {
    const rise = noise(9 * x + 3 * z, 9 * z - 3 * x, 605) - .5
    const broken = noise(x * 31, z * 29, 606) - .5
    return .014 * (noise(2 * x, 1.7 * z, 607) - .5) + (.043 * rise + .036 * broken) * clay(x, z).crumbled
  },
  clods: {
    cell: .029, share: .85, radius: [.003, .032], soil: true, height: .86, sink: -.10, broken: true,
    palette: [0x705843, 0x806752, 0x604e41, 0x8a725f],
    accept(x, z) {
      const w = clay(x, z)
      return w.crumbled + .71 * (noise(x * 16, z * 14, 610) - .5) > .51
    },
  },
  finish: `
    float fresh=bakedPixel.r, crumb=bakedPixel.g, pebble=bakedPixel.b;
    vec3 dust=gTex(mat2(.8,.6,-.6,.8)*p*6.37,6.37);
    vec3 clay=mix(vec3(.143,.099,.071),vec3(.294,.219,.156),stain.g);
    float dry=clamp(crumb+.36*(grit.r-.5),0.,1.);
    s.colour=clay*(.34+1.17*dry+.34*(dust.g-.5))*(1.-.30*fresh);
    s.colour=mix(s.colour,vec3(.42,.359,.29)*(.63+.95*grit.b),pebble);
    s.slope=bakedSlope*(.64-.48*fresh)+(dust.rb-.5)*(.37-.28*fresh);
    s.rough=mix(.93,.37+.17*dust.b,smoothstep(.14,.79,fresh));
    s.ao=1.-.37*bakedPixel.a; s.lit=1.-.15*bakedPixel.a;
    s.pores=.49; s.wets=.61+.37*fresh;
  `,
})
surface.fieldStep = .012

export const tractorTrack = {
  grounds: wheels,
  layers: [{ surface }],
  size: [4, 6],
  cell: .016,
  imprints: { puddles: { fill: .16, minDepth: .006, shoreline: .012 } },
  damp: (x, z) => {
    const w = wheels.sample(x, z, wheel)
    return .08 + .21 * w.rut + .39 * w.lug
  },
}

// Scour lowers the bed under the existing traffic. None of the outlines
// below describes a waterline: it is the lowest outlet that sets the head.
const hollows = [
  { points: [[-.80,-1.94], [-.58,-1.12], [-.66,.12], [-.57,.97], [-.81,1.56], [-1,.43], [-.91,-.7]],
    lift: -.066, soft: .24, ragged: .15 },
  { points: [[.64,-1.74], [.88,-1.4], [.92,-.82], [.70,-.82]],
    lift: -.043, soft: .22, ragged: .10 },
  { points: [[-.21,.64], [.48,.04], [1.12,.29], [1.31,.76], [.98,1.3], [.64,1.37], [.03,1.18]],
    lift: -.067, soft: .31, ragged: .23 },
  { points: [[-.34,-.53], [-.27,-.78], [-.11,-.94], [.18,-.88], [.30,-.69], [.19,-.52],
      [.35,-.38], [.14,-.28], [-.06,-.34], [-.25,-.30]],
    lift: -.063, soft: .26, ragged: .21 },
  { points: [[-.83,-.25],[-.65,-.31],[-.71,.14]], lift: .027, soft: .10, ragged: .05 },
  { points: [[.19,.54],[.41,.46],[.46,.63],[.28,.75]], lift: .035, soft: .12, ragged: .08 },
]
export const rutPools = {
  ...tractorTrack,
  grounds: createGrounds({ ...traffic, areas: hollows }),
  imprints: { puddles: { fill: .51, rutBias: .22, shoreline: .046, minDepth: .022, turbidity: .82 } },
}
