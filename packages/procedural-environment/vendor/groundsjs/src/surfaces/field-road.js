// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for a broken corner, tyre-borne silt and mottled, matte cement.
import { createGrounds } from '../height.js'
import { tyreProfile } from '../tracks.js'
import { transition } from '../transition.js'
import { createWays } from '../ways.js'
import { baked, pigment } from './bake.js'
import { clamp, mix, smooth, swellNoise as noise } from './base.js'
import { fieldMix } from './cast.js'
import { foldedStrip } from './earth-slip.js'
import { rammedEarth } from './rammed-earth.js'

const way = createWays({ lines: [{
  points: [[-.14, -18], [.06, -2.35], [0, .6], [0, 18]], width: 2.67, gauge: 1.44, use: .94,
}] })
const shoulder = (x, z) => 1.32 - Math.abs(x) + .19 * (noise(x * 1.8, z * 1.3, 723) - .5)
  - .22 * smooth(.57, .86, noise(x * 2.4, z * 2.9, 724))
const perimeter = transition((x, z) => Math.min(shoulder(x, z), z - .63 + .028 * x), {
  ragged: .084, spill: .052, seed: 725,
}).distance
const seam = x => 1.46 + .088 * x - .012 * (noise(x * 7, 0, 747) - .5)
const joint = (x, z) => Math.abs(z - seam(x))
  - .011 - .013 * noise(x * 11, z, 749)
// A wedge is missing from just one side of the transverse joint.
const fracture = x => 1.42 + .65 * (x + .46) + .073 * (noise(x * 9, 0, 754) - .5)
  + .017 * (noise(x * 38, 0, 755) - .5)
const corner = (x, z) => Math.max(fracture(x) - z, z - seam(x))
const rim = (x, z) => Math.min(perimeter(x, z), corner(x, z))
const earth = transition((x, z) => Math.min(rim(x, z), 1.7 * joint(x, z)), {
  width: .039, ragged: .007, spill: .002, erosion: .004, seed: 750,
})
const turf = transition((x, z) => {
  const beyond = .18 - z + .37 * (noise(x * 3, z * 2, 728) - .5)
  const median = Math.max(-beyond, .68 * (way.mask(x, z) - .20) + .21 * (noise(x * 4, z * 5, 730) - .5))
  const edge = shoulder(x, z) + .059 + .23 * (noise(x * 2.7, z * 2.3, 729) - .5)
  const shoots = 5 * joint(x, z) + .20 * noise(x * 6, z, 751) - .015
  const regrowth = 2.4 * (corner(x, z) + .099) + .29 * (noise(x * 7, z * 9, 759) - .5)
  return Math.min(edge, median, shoots, regrowth)
}, { width: .135, ragged: .106, spill: .012, erosion: .003, lip: .014, seed: 731 })

// Dirt can bank against the outside of the slab without raising its top.
// The kerf only cuts the top centimetre, even where it fills with soil.
function bed(x, z) {
  const d = rim(x, z)
  const bank = smooth(.44, .76, noise(x * 2.8, z * 2.3, 733)) * smooth(-.24, -.018, d)
  const chips = (1 - smooth(0, .068, Math.abs(d))) * noise(x * 23, z * 22, 734)
  const broken = 1 - smooth(0, .076, corner(x, z))
  const slab = .064 - .024 * chips * (1 - broken) - .013 * (1 - smooth(-.008, .016, joint(x, z)))
  const dirt = .057 * bank * (1 - broken) - .014 * broken + .69 * way.height(x, z) * (1 - smooth(.14, .77, z))
  return mix(dirt, slab, smooth(-.025 + .024 * broken, .006 + .009 * broken, d))
}

// The front lip returns underneath itself. The soil floor stays below it.
function ledge([w, h], [cx, cz], at, overview, grid, quality, material) {
  const lo = Math.max(-1.38, cx - w / 2), hi = Math.min(-.43, cx + w / 2)
  if (lo >= hi || cz - h / 2 > 1.45 || cz + h / 2 < .75) return null
  const positions = [], state = []
  const n = Math.ceil((hi - lo) / (quality === 'high' ? .005 : .012))
  for (let i = 0; i <= n; i++) {
    const x = mix(lo, hi, i / n), z = fracture(x)
    const reach = smooth(-.01, .07, perimeter(x, z)) * smooth(.01, .095, seam(x) - z)
    const crown = at(x, z - .049)
    const chip = .012 * noise(x * 68, 0, 760)
    const under = .027 + .012 * noise(x * 18, 0, 761)
    // Keep the outside face distinct from the roll into the dark return.
    for (const [offset, drop, light, arc] of [
      [-.054, .004, 1, 0], [-.024, -.002, 1, .030], [.009, chip * .40, .97, .063],
      [.021, .009 + chip, .91, .079], [.024 - chip, under, .78, .101],
      [.018 - chip, under + .009, .23, .111], [-.029, under + .012, .07, .16],
    ]) {
      const pz = clamp(z + offset, cz - h / 2, cz + h / 2)
      positions.push(x, mix(at(x, pz) - .034, crown - drop, reach), pz)
      state.push(-1, light, arc, 0)
    }
  }
  const mesh = foldedStrip(positions, state, 7, quality, material, material.side)
  mesh.name = 'grounds-slab-edge'
  return mesh
}

const wheel = { tread: 'tractor', phase: .83, index: 0, offset: 0 }
const imprint = { load: 1 }
function film(x, z, distance, across, lane, fines) {
  const travel = Math.max(0, z - .63)
  const residue = Math.exp(-1.11 * travel)
  const streak = noise(x * 31 + 1.61 * z, z * 4.1, 738)
  const grit = noise(x * 58, z * 63, 739)
  const torn = .46 * fines + .29 * grit + .25 * noise(x * 17, z * 27, 740)
  tyreProfile(wheel, travel, across, 0, .51, x, z, imprint)
  const rubber = Math.sqrt(imprint.lug) * imprint.bed * smooth(.18, .49, torn)
  const carried = lane * (.21 + .25 * streak + .18 * residue) + rubber * (.45 + .72 * residue)
  // Splashes are anchored to the kerf and the slab boundary. Some
  // strands of silt dry to a darker, narrow rim around a paler interior.
  const edge = Math.min(distance, joint(x, z) * 1.39)
  const spray = Math.exp(-13 * Math.max(0, edge))
  const deposit = .23 * streak + .77 * torn + .31 * spray + .18 * lane * residue - .784
  const crust = (1 - smooth(.006, .045, Math.abs(deposit))) * smooth(.26, .67, grit)
  const drops = smooth(.58, .69, torn) * spray
  return clamp(carried * (.57 + .63 * torn) + .29 * smooth(-.016, .016, deposit)
    + .41 * crust + .63 * drops + .18 * spray)
}

// Two long splits with a tapering fork. The infill shares the same
// sub-centimetre atlas as the pits, so the colour follows the relief.
function splits(x, z, grit) {
  const wander = .108 * (noise(x * 4, z * 5, 735) - .5) + .043 * (noise(x * 25, z * 23, 736) - .5)
    + .013 * (grit - .5)
  const left = Math.abs(z - 1.28 + .36 * (x + .63) + wander) + .032 * Math.max(0, x + .47)
    + .5 * Math.max(0, z - 1.46 - .088 * x)
  const fork = Math.abs(x + .63 + .45 * (z - 1.28) + wander) + .22 * Math.max(0, z - 1.28)
  const right = Math.abs(x - .72 + .52 * (z - 1.46) + wander) + .075 * Math.max(0, 1.49 - z)
  return 1 - smooth(.001, .006 + .0045 * grit, Math.min(left, fork, right))
}

// A few low spots leave incomplete tide lines. The fine cracks taper into
// the paste, without deepening the soil-filled splits or moving the film.
function weatherMarks(x, z, patch, grain, fines) {
  const ripple = .32 * (patch - .5) + .13 * (grain - .5) + .042 * (fines - .5)
  const basin = Math.hypot((x + .064 + .62 * (z - .885)) / .212, (z - .885) / .114)
  const hollow = Math.hypot((x - .168 - .36 * (z - 1.65)) / .154, (z - 1.65) / .096)
  const stain = Math.min(basin, hollow) + ripple
  const ring = 1 - smooth(.012, .064, Math.abs(stain - 1))
  const salts = 1 - smooth(.024, .093, Math.abs(stain - .905))
  const kink = .094 * ripple + .008 * (fines - .5)
  const branch = Math.abs(z - 1.105 - .19 * x + kink) + .045 * Math.max(0, x - .12)
  const split = Math.abs(z - 1.72 + .52 * x - kink) + .029 * Math.max(0, Math.abs(x) - .26)
  const fissure = 1 - smooth(.0008, .0045, Math.min(branch, split))
  return (.52 * ring - .46 * salts) * smooth(.08, .48, grain) + .59 * fissure
}

const concrete = baked('fieldConcrete', 'Worn field concrete', .004, (x, z) => {
  const d = rim(x, z)
  if (d < -.06) return pigment(0x00ff00)
  const fines = noise(x * 57 + z * 25, z * 57 - x * 25, 744)
  const broad = noise(x * 1.38, z * 1.15, 745)
  const mottling = noise(x * 5, z * 4.5, 746)
  const across = Math.abs(x) - .72 + .075 * (noise(x, z * 1.2, 737) - .5)
  const lane = 1 - smooth(.14, .41, Math.abs(across) + .045 * (mottling - .5))
  const broken = 1 - smooth(0, .084, Math.abs(d))
  const kerf = 1 - smooth(-.003, .023, joint(x, z))
  const crack = splits(x, z, fines)
  const gap = Math.max(crack, kerf)
  const coat = Math.max(film(x, z, d, across, lane, fines), gap)
  const grain = noise(x * 21 - z * 6, z * 18 + x * 7, 753)
  const wash = smooth(.47, .94, .42 * mottling + .33 * grain + .25 * broad + .215 * lane)
  const wear = clamp(.63 * wash ** 2 + .68 * broken + .51 * kerf + .49 * (1 - smooth(0, .086, corner(x, z))))
  let paste = .300 + .058 * (broad - .5) + .032 * (mottling - .5) + .019 * (grain - .5) - .038 * lane
  let etch = 0
  if (Math.abs(x) < .57) {
    const patch = noise(x * 2.4 + z * .7, z * 2.6 - x, 762)
    const border = Math.abs(x) + .125 * (patch - .5) + .097 * (mottling - .5) + .043 * (grain - .5)
    const clear = 1 - smooth(.285, .436, border)
    const trace = clear * weatherMarks(x, z, mottling, grain, fines)
    // Leave the relief beneath every nonzero byte of deposited mud intact.
    if (coat < .5 / 255) etch = Math.max(0, trace)
    const skin = .325 + .034 * (patch - .5) + .039 * (mottling - .5) + .040 * (grain - .5)
      + .033 * (fines - .5)
    paste = mix(paste, skin, clear) - .12 * trace
  }
  paste = clamp(paste, .28, .36)
  const pit = smooth(.66, .90, fines)
  const depth = -.004 * clamp(gap + etch + .44 * pit * (.45 + wear) + broken * (.19 + .40 * fines))
  return pigment(Math.round(paste * 510) << 16 | Math.round(coat * 255) << 8 | Math.round(wear * 255), 1, depth)
}, {
  pitch: .0038,
  swell: (x, z) => .004 * noise(x * 1.5, z * 1.5, 748) - .003 * Math.min(2.2, x * x),
  finish: `
    ${fieldMix}
    // Cement skin over the two grain sizes. Fines appear first, then gravel.
    float coat=bakedPixel.g, wear=bakedPixel.b;
    vec3 paste=vec3(1.032,.99,.92)*(.5*bakedPixel.r+.041*(stain.b-.5)+.047*(grit.r-.5));
    float sand=wear*(pin.r-.5);
    s.colour=mix(paste*(1.+sand),quartz,.53*aggregate)*(1.-.39*pit);
    float dust=clamp(coat+coat*(1.-coat)*(1.74*(grit.g-.5)+1.1*(pin.r-.5)+pit-1.1*aggregate),0.,1.);
    // Repeated traffic works fine grey silt into the pores before the
    // next wheel deposits distinct brown bars over the older film.
    float track=abs(p.x)-.72+.091*(stain.r-.5)+.047*(grit.b-.5);
    float rubbed=(1.-smoothstep(.24,.57,track))*(.84+.16*gWear);
    vec3 silt=mix(vec3(.112,.097,.083),vec3(.058,.052,.044),rubbed);
    float verge=abs(p.x)+max(-.043,.25*(grit.g-.5)+.13*(grit.r-.5));
    float middle=(1.-smoothstep(.367,.504,verge))*(1.-smoothstep(.07,.38,coat));
    float patina=mix(.40+.31*rubbed+.17*(stain.g-.5),
      .864-.32*(bakedPixel.r-.64)+.059*(grit.g-.5),middle);
    s.colour=mix(s.colour,silt*(.83+.34*grit.b),patina);
    // Sand, gravel and dark pinholes break through the old silt in
    // small clusters. The fresh deposits below retain their own coverage.
    float flake=smoothstep(.59,.76,bakedPixel.r+.19*(grit.b-.5));
    float stones=smoothstep(.14,.46,chip.a)*flake;
    float pores=smoothstep(.55,.73,grit.r)*smoothstep(.55,.68,chip.r);
    s.colour*=1.+middle*((pin.r-.5)*(.58+.65*flake)-.63*max(pores,pit)
      +.15*smoothstep(.689,.72,bakedPixel.r));
    s.colour=mix(s.colour,quartz*.34,middle*.55*stones);
    float moss=smoothstep(.54,.70,grit.g+.36*(stain.r-.5))*smoothstep(.45,.63,pin.r);
    s.colour=mix(s.colour,vec3(.063,.075,.028),middle*.59*moss);
    s.slope+=middle*((chip.gb-.5)*(.12+.46*stones)+(pin.gb-.5)*.16);
    s.rough=mix(s.rough,1.,middle);
    vec3 soil=mix(vec3(.069,.048,.033),vec3(.030,.022,.015),bakedPixel.a);
    s.colour=mix(s.colour,soil*(.66+.63*grit.b),dust);
    s.slope=mix(s.slope,(grit.rb-.5)*.37,dust*.72)+bakedSlope*.38;
    s.rough=mix(s.rough,.97,dust);
    s.pores=mix(s.pores,.86,dust);
    if(gState.x<-.5){
      vec2 face=vec2(p.x*2.35,gState.z*2.06)+.005*(grit.rg-.5);
      vec4 gravel=textureLod(gWashed,face,min(log2(max(1.,930.*gFp)),4.));
      vec3 grain=mix(vec3(.093,.082,.070),vec3(.44,.40,.35),smoothstep(.20,.67,gravel.r));
      vec3 broken=mix(paste*.73,grain,smoothstep(.08,.30,gravel.a));
      s.colour=mix(s.colour,broken,smoothstep(.012,.065,gState.z))*gState.y;
      s.slope=(gravel.gb-.5)*.81;
      s.ao=gState.y; s.lit=gState.y;
    }
  `,
})
concrete.needs = ['aggregate']
concrete.dress = ledge
concrete.bakeLimit = 1580
concrete.fieldStep = .016
const chips = {
  cell: .039, share: .39, angular: true, radius: [.003, .030], height: .50,
  palette: [0xaba49b, 0x8e8477, 0x9b958c, 0x72695e],
  accept: (x, z) => {
    const d = rim(x, z)
    return d < -.03 && d > -.12 - .13 * noise(x * 4, z * 4, 752)
  },
}
const vergeGrit = {
  cell: .043, share: .41, angular: true, radius: [.002, .013], height: .75,
  palette: [0x65594e, 0x7d7466, 0xb7ac98, 0x51483e],
  grade: (x, z) => chips.accept(x, z) ? chips : null,
}

export function fieldRoad(verge) {
  const grass = {
    ...verge, clods: chips,
    turf: (x, z) => {
      if (earth(x, z) <= .5) return 0
      const tuft = verge.turf(x, z)
      return rim(x, z) > 0 ? smooth(.35, .59, tuft) : tuft
    },
    lean: (x, z) => {
      const d = rim(x, z)
      if (d > 0) return [.4 * Math.sin(57 * x), 0]
      const reach = smooth(-.20, -.035, d)
      const side = smooth(.56, .74, z)
      return [-Math.sign(x) * reach * side, reach * (1 - side)]
    },
  }
  return {
    size: [4, 6], cell: .021,
    layers: [
      { surface: concrete },
      { surface: { ...rammedEarth, clods: vergeGrit }, mask: earth, tint: [.59, .66, .74] },
      { surface: grass, mask: turf },
    ],
    grounds: createGrounds({ height: bed }),
    contacts: [{ shade: (x, z) => 1 - smooth(.016, .085, Math.abs(rim(x, z) + .032)) }],
    wear: way.mask, patches: .84,
    damp: (x, z) => .11 + .28 * earth(x, z) * (.42 + way.damp(x, z)),
  }
}
