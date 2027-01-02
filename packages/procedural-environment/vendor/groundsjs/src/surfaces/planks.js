// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { WOOD_GLSL, box, floor, min, mix, reliefGLSL, smooth } from './base.js'

const T = 0.145, L = 3.2, shape = { relief: 0.012, feature: 0.012, mean: 0.0012 }
/** Outdoor boards along X, 14 cm wide with open joints and paired nails. */
export const planks = {
  name: 'planks', title: 'Planks', family: 'wood', step: { kind: 'wood', material: 'stone', hard: true }, relief: shape.relief,
  depth(x, z) {
    const r = floor(z / T), u = x / L + hash4(r, 0, 41)[0], i = floor(u), h = hash4(i, r, 42), lx = (u - i - 0.5) * L, lz = (z / T - r - 0.5) * T
    return mix(-shape.relief, min(0, -0.0008 - 0.0016 * h[0] * (lz / T * 2) ** 2 - 0.0012 * h[1]), smooth(-0.001, 0.003, box(lx, lz, L / 2 - 0.0025, T / 2 - 0.003, 0.003)))
  },
  needs: [], chunks: [WOOD_GLSL],
  glsl: /* glsl */`
vec4 planksCell(vec2 p, out vec2 l){ float r = floor(p.y/.145), u = p.x/3.2 + hash4(ivec2(int(r), 0), 41u).x, i = floor(u); l = vec2((u - i - .5)*3.2, (p.y/.145 - r - .5)*.145); return hash4(ivec2(int(i), int(r)), 42u); }
float planksDepth(vec2 p){ vec2 l; vec4 h = planksCell(p, l); float q = l.y/.0725; return mix(-.012, min(0., -.0008 - .0016*h.x*q*q - .0012*h.y), smoothstep(-.001, .003, gBox2(l, vec2(1.5975, .0695), .003))); }
${reliefGLSL('planks', shape)}
void planksSurface(vec2 p, inout Surface s){ planksRelief(p, s); vec2 l; vec4 h = planksCell(p, l); float f, near = 1. - smoothstep(.0015, .010, gFp), j = max(gSeam(.0725 - abs(l.y), .003), gSeam(1.6 - abs(l.x), .0025));
  vec3 a = gTex(p*.13, .13), c = gWood(l.x, l.y, h.w, .145, vec3(.40,.285,.165), vec3(.235,.150,.078), f)*(.82 + .34*h.z); float worn = clamp(.35 + .55*gWear + (a.r - .5)*.7, 0., 1.);
  c = mix(c, dot(c, vec3(.36))*vec3(1.14,1.05,.95), worn*.85); vec2 n = vec2(1.56 - abs(l.x), abs(l.y) - .042); vec2 m = vec2(abs(mod(l.x + .4, .8) - .4), n.y); float nail = 1. - smoothstep(.0035, .0035 + gFp, min(length(n), length(m))); c *= 1. - .65*nail*near;
  // Fine splits follow the grain
  float crack = smoothstep(.80, .87, gTex(vec2(p.x*.7 + h.x*9., l.y*13. + h.y*5.), 9.).r)*near; c *= 1. - .45*crack; c *= 1. - .80*j; s.colour = c; s.rough = .80 - .14*worn + (f - .5)*.12; s.slope.y += (f - .5)*.16*near; s.ao *= 1. - .3*j; s.pores = .85; }`
}
