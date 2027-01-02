// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { WOOD_GLSL, box, floor, mix, smooth } from './base.js'

const T = 0.1, L = 1.8, RELIEF = 0.0022
/** Indoor strip floor along X: boards of 10 cm × 1.8 m with tight joints and staggered ends. */
export const floorboards = {
  name: 'floorboards', title: 'Floorboards', family: 'wood', step: { kind: 'wood', material: 'stone', hard: true }, relief: RELIEF,
  depth(x, z) {
    const r = floor(z / T), u = x / L + hash4(r, 0, 55)[0], i = floor(u), h = hash4(i, r, 56), lx = (u - i - 0.5) * L, lz = (z / T - r - 0.5) * T
    return mix(-RELIEF, -0.0006 * h[1], smooth(0, 0.0022, box(lx, lz, L / 2 - 0.0004, T / 2 - 0.0004, 0.001)))
  },
  needs: [], chunks: [WOOD_GLSL],
  glsl: /* glsl */`
vec4 floorboardsCell(vec2 p, out vec2 l){ float r = floor(p.y/.1), u = p.x/1.8 + hash4(ivec2(int(r), 0), 55u).x, i = floor(u); l = vec2((u - i - .5)*1.8, (p.y/.1 - r - .5)*.1); return hash4(ivec2(int(i), int(r)), 56u); }
float floorboardsDepth(vec2 p){ vec2 l; vec4 h = floorboardsCell(p, l); return mix(-.0022, -.0006*h.y, smoothstep(0., .0022, gBox2(l, vec2(.8996, .0496), .001))); }
void floorboardsSurface(vec2 p, inout Surface s){ vec2 l; vec4 h = floorboardsCell(p, l); float f, near = 1. - smoothstep(.0015, .010, gFp), j = max(gSeam(.05 - abs(l.y), .0009), gSeam(.9 - abs(l.x), .0009)); vec3 a = gTex(p*.09, .09), b = gTex(mat2(.8,.6,-.6,.8)*p*.31, .31);
  vec3 c = gWood(l.x, l.y, h.w, .1, vec3(.385,.255,.138), vec3(.240,.148,.072), f)*mix(1., .80 + .40*h.z, 1. - .5*smoothstep(.02, .10, gFp)); c *= mix(vec3(1.), vec3(1.05,.98,.90), h.x*.7);
  // Lanes are grey and matt, the wax between them keeps the wood dark
  float worn = clamp(gWear*(.62 + .76*a.r), 0., 1.); c = mix(c*vec3(.70,.65,.57), mix(c, vec3(1.12,1.03,.90)*dot(c, vec3(.3,.6,.1)), .45), worn); c *= .94 + .12*b.g; c *= 1. - (.55 + .20*worn)*j; s.colour = c;
  s.rough = mix(.36, .66, worn) + .10*(b.r - .5) + (f - .5)*.08 + .2*j; s.slope = vec2((h.x - .5)*.006, (h.y - .5)*.010 + l.y/.05*.006 + (f - .5)*.05*near); s.depth = floorboardsDepth(p); s.ao = 1. - .35*j; s.pores = .45; }`
}
