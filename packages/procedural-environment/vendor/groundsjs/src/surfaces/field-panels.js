// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { baked, pigment } from './bake.js'
import { clamp, mix, smooth, swellNoise as noise } from './base.js'
import { cornerFault, fieldMix, slabLevel } from './cast.js'

const width = 2.21, length = 2.77
const cos = Math.cos(.24), sin = Math.sin(.24)
const boundary = i => width * i + .59 * (hash4(i, 0, 850)[0] - .5)

// Each end cut belongs to both neighbouring pours. Independent endpoints
// meet the long joints at a T. Jitter below half a pitch keeps cuts ordered.
function panel(x, z) {
  const across = cos * x - sin * z - .12, along = sin * x + cos * z + .16
  let i = Math.floor(across / width)
  if (across < boundary(i)) i--
  else if (across >= boundary(i + 1)) i++
  const a = boundary(i), b = boundary(i + 1)
  const u = (across - a) / (b - a)
  function line(j) {
    const h = hash4(i, j, 851)
    const run = 2.12 * (h[1] - h[0])
    return { z: length * j + 2.12 * (h[0] - .5) + run * u, slope: run / (b - a) }
  }
  let j = Math.floor(along / length)
  let start = line(j), end = line(j + 1)
  if (along < start.z) {
    j--
    end = start
    start = line(j)
  } else if (along >= end.z) {
    j++
    start = end
    end = line(j + 1)
  }
  const v = (along - start.z) / (end.z - start.z)
  const edge = Math.min(across - a, b - across,
    (along - start.z) / Math.sqrt(1 + start.slope ** 2),
    (end.z - along) / Math.sqrt(1 + end.slope ** 2))
  return { u: (u - .5) * width, v: (v - .5) * length, h: hash4(i, j, 55), edge }
}

function paint(x, z) {
  const t = panel(x, z)
  const grain = noise(x * 91 + z * 52, z * 91 - x * 52, 852)
  const spall = noise(x * 21 - z * 17, z * 21 + x * 17, 853)
  const split = t.h[0] > .52 ? Math.abs(cornerFault(t, width, length) + .018 * (spall - .5)) : 1
  const bite = .018 * smooth(.57, .86, spall) + .005 * (grain - .5)
  const gap = .008 + .009 * noise(x * 1.8, z * 1.8, 854)
  const joint = 1 - smooth(.29 * gap, gap + .006, t.edge - bite)
  const crack = 1 - smooth(.001, .009, split)
  const loss = 1 - smooth(0, .057, Math.min(t.edge, split) - bite)
  const weather = noise(x * 1.38, z * 1.61, 855)
  const old = clamp(.58 * t.h[2] + .55 * weather + .23 * (spall - .5))
  const paste = clamp(.19 + .52 * t.h[1] + .23 * weather + .32 * (grain - .5))
  const exposed = clamp(.26 + .67 * old + .36 * loss + .12 * (grain - .5))
  const stain = smooth(.36, .83, .51 * old + .29 * noise(x * 8, z * 8, 856) + .20 * spall)
  const depth = -.022 * clamp(.90 * joint + .56 * crack + .10 * loss + .06 * grain ** 5)
  return pigment(Math.round(paste * 255) << 16 | Math.round(stain * 255) << 8 | Math.round(exposed * 255), 1, depth)
}

const panels = baked('fieldPanels', 'Settled field panels', .022, paint, {
  pitch: .0045,
  swell(x, z) {
    const t = panel(x, z)
    const level = slabLevel(t, width, length, true)
    return mix(-.024, level, smooth(0, .073, t.edge)) - .005 * (1 - smooth(0, .035, t.edge))
  },
  finish: `
    ${fieldMix}
    vec4 stone=textureGrad(gWashed,turn*p*1.78+.12*stain.gr,turn*gDx*1.78,turn*gDy*1.78);
    float wash=smoothstep(.43,.88,bakedPixel.b)*smoothstep(.06,.37,stone.a);
    s.colour*=vec3(.80,.81,.82)*(.78+.36*stain.b)*(1.-.47*bakedPixel.g);
    s.colour=mix(s.colour,vec3(.71,.68,.63)*stone.r*stone.r,wash*.88);
    s.slope=mix(s.slope,(stone.gb-.5)*1.31,wash*.76);
    float soil=smoothstep(.13,.74,bakedPixel.a+.17*(grit.b-.5));
    s.colour=mix(s.colour,vec3(.081,.056,.037)*(.37+1.35*grit.g),soil);
    s.slope=mix(s.slope,(pin.gb-.5)*.49,soil*.76);
    s.rough=mix(s.rough,.97,soil);
    s.pores=mix(.26,.9,soil);
  `,
})
panels.needs = ['aggregate']
panels.bakeLimit = 1440

export const fieldPanels = {
  size: [5.2, 7.2], cell: .019, layers: [{ surface: panels }],
  weather: {
    seed: 861, growth: 'joints', moss: .56, soil: .38, shade: .49, moisture: .48,
    wear: (x, z) => .05 + .25 * noise(x * 1.6, z * .68, 858),
    age: (x, z) => .11 + .61 * panel(x, z).h[2] + .28 * noise(x * 1.1, z * .86, 857),
    edge: (x, z) => panel(x, z).edge,
  },
}
