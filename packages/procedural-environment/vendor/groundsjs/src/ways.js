// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { clamp, smooth, swellNoise as noise } from './surfaces/base.js'

const bell = x => Math.exp(-x*x)
const flat = () => 0

/** Compile polylines once. Sample into caller-owned storage in walking loops. */
export function createWays({ lines, terrain = flat, shade = flat, season = 'summer' }) {
  const routes = lines.map(({ points, width = 1, use = 0.85, gauge = 0, ditch = 0, hollow = 0 }) => {
    if (![width,gauge,use,ditch,hollow].every(Number.isFinite) || !(width > gauge && gauge >= 0 && use >= 0 && use <= 1 && ditch >= 0 && hollow >= 0) ||
        points.length < 2 || !points.every(p => p.length === 2 && p.every(Number.isFinite)))
      throw new RangeError('Invalid way profile or coordinates')
    const spans = []
    for (let i = 1; i < points.length; i++) {
      const [x,z] = points[i-1], dx = points[i][0]-x, dz = points[i][1]-z
      const length = Math.hypot(dx,dz)
      if (!length) throw new RangeError('Repeated way point')
      spans.push({ x,z, dx:dx/length, dz:dz/length, length })
    }
    return { spans, width, use, gauge, ditch, hollow }
  })
  const cold = season === 'winter'
  const leaves = season === 'autumn' ? 1 : cold ? .62 : .18
  const thaw = season === 'spring'
  function sample(x,z,out = {}) {
    const base = terrain(x,z), cover = clamp(shade(x,z))
    const slope = Math.hypot(terrain(x+.5,z)-base, terrain(x,z+.5)-base)*2
    const patch = noise(x*.87,z*.87,83), grit = noise(x*6,z*6,39)
    let wear = 0, verge = 0, cut = 0, drain = 0, reach = 0, crossing = 0
    for (let i=0; i<routes.length; i++) {
      const route = routes[i]
      let d2 = Infinity
      for (let j=0; j<route.spans.length; j++) {
        const s = route.spans[j], u = x-s.x, v = z-s.z
        const t = clamp(u*s.dx+v*s.dz,0,s.length)
        d2 = Math.min(d2,(u-t*s.dx)**2+(v-t*s.dz)**2)
      }
      const d = Math.sqrt(d2), half = route.width*.5
      const margin = d-half + (.5-patch)*.29 + (.5-grit)*.13
      const near = 1-smooth(-.2,.95,margin)
      crossing = Math.max(crossing,near*reach*route.use)
      reach = Math.max(reach,near*route.use)
      // A family of overlapping passes. Compaction spreads across
      // the median where damp turf gives way under repeated traffic.
      const softness = patch*.65+grit*.35
      const extent = 1-smooth(-.24,.17,margin)
      let load = route.use*extent
      if(route.gauge && extent>0) {
        const offset = d-route.gauge*.5+.24*(patch-.5)+.095*(grit-.5)
        const spread = smooth(.27,.72,.56*patch+.44*grit)
        const width = Math.min(route.width*.22,(.14+.16*route.use+.105*patch)*(.62+.76*spread))
        const drift = noise(x*.22,z*.21,111)-.5
        const pass = bell(offset/width)
        const scuff = bell((offset+drift*route.gauge*.55)/(width*.81))
        const smear = smooth(.27,.78,softness)*route.use
        load *= clamp(.08+.77*pass+.52*scuff*smear+.19*smear)
      } else {
        const fringe=bell(margin/.29)
        load *= 1-.56*fringe*smooth(.28,.75,softness)
      }
      wear = Math.max(wear,load)
      verge = Math.max(verge,bell((margin-.18)/.36))
      const gutter = bell((margin-.52)/.36)*route.ditch
      drain = Math.max(drain,gutter)
      cut = Math.max(cut,gutter+route.hollow*bell(Math.max(0,d-.61*half)/(half+.52)))
    }
    wear = clamp(Math.max(wear, crossing*1.35))
    out.wear = wear
    out.wet = clamp(.09+.38*cover+drain*2+.32*wear+.27*patch-.8*slope+(cold ? .16 : thaw ? .22 : 0))
    out.growth = clamp((1-wear)**2*(.49+verge*.55+patch*.47)*(1-.55*cover)*(cold ? .21 : 1))
    out.litter = clamp(leaves*(cover+.28)*(.36+verge+drain)*(1-.87*wear))
    out.height = base-cut-wear*(.042+.094*slope+.036*patch)+(.5-grit)*(.038-.026*wear)*reach
    return out
  }
  const scratch = {}
  return { sample, height:(x,z)=>sample(x,z,scratch).height, mask:(x,z)=>smooth(.16,.76,sample(x,z,scratch).wear),
    damp:(x,z)=>sample(x,z,scratch).wet }
}
