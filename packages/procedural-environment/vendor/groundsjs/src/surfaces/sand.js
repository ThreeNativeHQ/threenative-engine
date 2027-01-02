// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { reliefGLSL, swellNoise } from './base.js'

const shape = { relief: 0.007, feature: 0.11, mean: 0.0035 }, { sin, floor } = Math
const wave = (x, z) => { const q = z + 0.05 * sin(x * 2.1 + 1.3 * sin(z * 0.9)) + 0.018 * sin(x * 7.3 + z * 2.0), t = q / 0.085 - floor(q / 0.085); return t < 0.68 ? t / 0.68 : (1 - t) / 0.32 }
/** Dry sand with wind ripples. The steep flank faces +Z. Wear treads the ripples flat in the picture. */
export const sand = {
  name: 'sand', title: 'Sand', family: 'loose', step: { kind: 'sand', material: 'earth', hard: false }, relief: shape.relief,
  depth(x, z) { const w = wave(x, z); return -shape.relief * (1 - w * w * (3 - 2 * w)) },
  swell: (x, z) => 0.05 * (swellNoise(x * 0.45, z * 0.45, 96) - 0.5) + 0.012 * (swellNoise(x * 1.7, z * 1.7, 97) - 0.5),
  glsl: /* glsl */`
float sandDepth(vec2 p){ float q = p.y + .05*sin(p.x*2.1 + 1.3*sin(p.y*.9)) + .018*sin(p.x*7.3 + p.y*2.), t = fract(q/.085), w = t < .68 ? t/.68 : (1. - t)/.32; return -.007*(1. - w*w*(3. - 2.*w)); }
${reliefGLSL('sand', shape)}
void sandSurface(vec2 p, inout Surface s){ sandRelief(p, s); vec3 a = gTex(p*.083, .083), b = gTex(p*.71, .71), v = gTex(p*19., 19.); float near = 1. - smoothstep(.0008, .006, gFp), calm = clamp(smoothstep(.32, .68, a.r)*.8 + gWear*.9, 0., 1.); s.slope *= 1. - .85*calm; s.lit = mix(s.lit, 1., calm); s.ao = mix(s.ao, 1., .5 + .5*calm);
  vec3 c = vec3(.560,.440,.285)*(.76 + .48*a.g)*(.95 + .10*b.r)*mix(1., .93 + .10*s.ao, 1. - calm); vec4 h = hash4(ivec2(floor(p/.0016)), 98u); c *= 1. + ((h.x - .5)*.34 + (v.r - .5)*.20)*near; c = mix(c, vec3(.16,.13,.10), step(.965, h.y)*near*.6);
  s.slope += (h.zw - .5)*.30*near + (b.gb - .5)*.28*(1. - smoothstep(.02, .08, gFp))*(.4 + .6*calm); s.colour = c; s.rough = 1.; s.pores = .95; }`
}
