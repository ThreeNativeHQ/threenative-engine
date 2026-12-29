// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { box, clamp, floor, mix, reliefGLSL, smooth } from './base.js'

const A = 0.14, B = 0.115, shape = { relief: 0.016, feature: 0.075, mean: 0.0065 }
/** Granite setts of about 13 × 10 cm in straight courses, joints filled with grit. */
export const cobbles = {
  name: 'cobbles', title: 'Cobblestones', family: 'paved', step: { kind: 'stone', material: 'stone', hard: true }, relief: shape.relief,
  depth(x, z) {
    const r = floor(z / B), u = x / A + hash4(r, 0, 21)[0], i = floor(u), h = hash4(i, r, 22), lx = (u - i - 0.5) * A, lz = (z / B - r - 0.5) * B, hx = 0.0655 - 0.005 * h[0], hz = 0.053 - 0.005 * h[1]
    return clamp(mix(-0.016, -0.0018 - 0.003 * h[2] - 0.0035 * ((lx / hx) ** 2 + (lz / hz) ** 2) + (h[3] - 0.5) * 0.05 * lx, smooth(-0.001, 0.014, box(lx, lz, hx, hz, 0.018))), -0.016, 0)
  },
  glsl: /* glsl */`
vec4 cobblesCell(vec2 p, out vec2 l){ float r = floor(p.y/.115), u = p.x/.14 + hash4(ivec2(int(r), 0), 21u).x, i = floor(u); l = vec2((u - i - .5)*.14, (p.y/.115 - r - .5)*.115); return hash4(ivec2(int(i), int(r)), 22u); }
float cobblesDepth(vec2 p){ vec2 l; vec4 h = cobblesCell(p, l); vec2 hs = vec2(.0655, .053) - .005*h.xy, e = l/hs; return clamp(mix(-.016, -.0018 - .003*h.z - .0035*dot(e, e) + (h.w - .5)*.05*l.x, smoothstep(-.001, .014, gBox2(l, hs, .018))), -.016, 0.); }
${reliefGLSL('cobbles', shape)}
void cobblesSurface(vec2 p, inout Surface s){ cobblesRelief(p, s); vec2 l; vec4 h = cobblesCell(p, l); float near = 1. - smoothstep(.0015, .010, gFp), far = smoothstep(.012, .05, gFp), body = mix(smoothstep(-.014, -.009, s.depth), .80, far);
  vec3 a = gTex(p*.19, .19), b = gTex(p*1.7 + h.xy*4., 1.7), k = gTex(p*8.3, 8.3); float t = mix(h.w, .5, far); vec3 c = mix(vec3(.128,.145,.165), vec3(.386,.375,.342), t); c = mix(c, vec3(.300,.225,.185), step(.82, h.z)*.55*(1. - far));
  c *= (.84 + .32*b.r)*(.88 + .24*a.r)*(1. + (k.r - .5)*.42*near); vec3 grit = vec3(.215,.180,.132)*(.48 + 1.04*k.g)*(.8 + .4*a.g); s.colour = mix(grit, c, body);
  s.rough = mix(1., mix(.80, .42, gWear) + (b.g - .5)*.14, body); s.slope += (k.rb - .5)*.22*near*(1. - .7*gWear*body); s.pores = .5; }`
}
