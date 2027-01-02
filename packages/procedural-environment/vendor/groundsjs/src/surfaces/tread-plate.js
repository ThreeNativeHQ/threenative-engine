// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { abs, floor, mix, reliefGLSL, smooth } from './base.js'

const C = 0.036, X = 1.2, Z = 0.9, shape = { relief: 0.004, feature: 0.014, mean: 0.0024 }
/** Rolled steel plates with raised lozenges, screwed down in fields of 120 × 90 cm. */
export const treadPlate = {
  name: 'treadPlate', title: 'Tread plate', family: 'metal', step: { kind: 'metal', material: 'stone', hard: true }, relief: shape.relief,
  depth(x, z) {
    const i = floor(x / C), j = floor(z / C); let u = (x / C - i - 0.5) * C, v = (z / C - j - 0.5) * C; if ((i + j) & 1) [u, v] = [v, u]
    const px = X / 2 - abs((x / X - floor(x / X) - 0.5) * X), pz = Z / 2 - abs((z / Z - floor(z / Z) - 0.5) * Z), rim = Math.min(px, pz)
    return mix(-shape.relief, -0.003 + 0.003 * (1 - smooth(0.72, 1.08, abs(u) / 0.017 + abs(v) / 0.0062)) * smooth(0.012, 0.016, rim), smooth(0.001, 0.0025, rim))
  },
  glsl: /* glsl */`
float treadPlateRim(vec2 p){ vec2 P = vec2(1.2, .9), l = P*.5 - abs((fract(p/P) - .5)*P); return min(l.x, l.y); }
float treadPlateBar(vec2 p){ vec2 c = floor(p/.036), l = (p/.036 - c - .5)*.036; if (mod(c.x + c.y, 2.) > .5) l = l.yx; return abs(l.x)/.017 + abs(l.y)/.0062; }
float treadPlateDepth(vec2 p){ float r = treadPlateRim(p); return mix(-.004, -.003 + .003*(1. - smoothstep(.72, 1.08, treadPlateBar(p)))*smoothstep(.012, .016, r), smoothstep(.001, .0025, r)); }
${reliefGLSL('treadPlate', shape)}
void treadPlateSurface(vec2 p, inout Surface s){ treadPlateRelief(p, s); float near = 1. - smoothstep(.006, .022, gFp), r = treadPlateRim(p), aa = gFp/.0062; float bar = mix(.17, 1. - smoothstep(.9 - aa*.5, 1.05 + aa*.5, treadPlateBar(p)), near)*smoothstep(.012, .016, r); vec2 P = vec2(1.2, .9), id = floor(p/P), l = abs((fract(p/P) - .5)*P) - P*.5 + .035; vec4 h = hash4(ivec2(id), 71u);
  vec3 a = gTex(p*.23 + h.xy, .23), k = gTex(p*4.7, 4.7); float shine = clamp(bar*(.35 + .75*gWear) + .10*gWear + (a.r - .5)*.25*bar, 0., 1.), rust = smoothstep(.60, .84, a.g*.6 + k.b*.4)*(1. - .7*shine);
  vec3 c = vec3(.085,.087,.090)*(.80 + .4*k.r)*(.90 + .2*h.z); c = mix(c, vec3(.42,.415,.40), shine*.85); c = mix(c, vec3(.115,.058,.028)*(.7 + .6*k.g), rust*.7); float screw = 1. - smoothstep(.0075, .0075 + gFp, length(l)); c = mix(c, vec3(.17), screw*.7*near); c *= 1. - .8*gSeam(r, .0015);
  s.colour = c; s.rough = mix(.60, .30, shine) + .3*rust + (k.g - .5)*.10; s.metal = mix(.55, .92, shine)*(1. - .85*rust); s.pores = .15; }`
}
