// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { smooth, swellNoise } from './surfaces/base.js'

// Drainage hollows in metres. The neighbouring course defines the lip.
export const hollows = [
  [1.06, -1.32, 0.53, 0.91, 0.049],
  [-1.89, -0.39, 0.68, 0.96, 0.054],
  [-0.74, -5.38, 0.66, 1.35, 0.052],
  [2.41, -7.52, 1.06, 1.66, 0.065],
  [0.42, -12.64, 1.76, 1.41, 0.058]
]

// The riser is part of the header stone. Ramp its bedding up behind
// the face to keep the verge filled without rounding the vertical nose.
export function kerbHeight(z) {
  const crossing = smooth(.86,1.96,Math.abs(z+7.13))
  return .014+.096*crossing
}

function wheelDistance(offset,z,centre) {
  return Math.abs(Math.abs(offset-3.1-centre*.68)-.74)
}

export function settlement(x,z) {
  const offset = Math.abs(x)
  const verge = Math.abs(x-.036*Math.sin(z*.49))
  if (verge>=4.62) return (kerbHeight(z)-.016)*smooth(4.62,4.82,verge)
  if (verge>4.22) return -.014*smooth(4.22,4.59,verge)
  // Crossfall to the granite edging. The adjoining street has its own crown.
  let height = 0.023 * (1-smooth(0,1.56,offset)) +
    0.017*smooth(1.7,3.55,offset)*(1-smooth(3.55,4.22,verge))
  height += 0.042*(swellNoise(x*0.68,z*0.51,340)-0.5)*(1-smooth(3.9,4.22,verge))
  if (offset>1.63 && offset<4.2) {
    const centre=.19*Math.sin(.61*z)+.15*Math.sin(.21*z)
    const d=wheelDistance(offset,z,centre)
    const load=swellNoise(.84*x,.48*z,217)
    const rut=1-smooth(.023,.25+.21*load,d)
    const lip=1-smooth(0,.122,Math.abs(d-.25))
    height+=smooth(1.63,2,offset)*(1-smooth(3.96,4.2,offset))*
      (.004*lip*load-(.005+.023*load)*rut)
  }
  for (let i=0;i<hollows.length;i++) {
    const pit=hollows[i]
    const v=(z-pit[1])/pit[3]
    if (v<=-1 || v>=1) continue
    const u=(x-pit[0])/pit[2]
    const d=u*u+v*v
    if (d<1) {
      const shoulder = 1 + 1.65*d*(swellNoise(x*5.7,z*4.4,871)-0.5)
      height-=pit[4]*(1-d)*(1-d)*shoulder
    }
  }
  return height
}

// Polished foot traffic splits across the fan and converges again.
// Outside the edging paired wheels compact the carriageway.
export function traffic(x,z) {
  const offset = Math.abs(x)
  if (offset>4.6) return 0
  const centre = 0.19*Math.sin(0.61*z)+0.15*Math.sin(0.21*z)
  const foot = 1-smooth(0.08,0.61,Math.abs(Math.abs(x-centre)-0.37-0.18*Math.cos(0.88*z)))
  const wheel = 1-smooth(0.035,0.32,wheelDistance(offset,z,centre))
  return Math.max(foot,wheel) * (0.34+0.66*swellNoise(1.47*x,0.78*z,789))
}
