// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { box, floor, min, mix, reliefGLSL, smooth } from './base.js'

const W = 0.9, D = 0.6, shape = { relief: 0.008, feature: 0.012, mean: 0.0012 }
/** Sawn limestone slabs, 90 × 60 cm, half a slab offset from row to row. */
export const slabs = {
  name: 'slabs', title: 'Stone slabs', family: 'paved', step: { kind: 'stone', material: 'stone', hard: true }, relief: shape.relief,
  depth(x, z) {
    const r = floor(z / D), u = x / W + (r & 1) * 0.5, i = floor(u), h = hash4(i, r, 31), lx = (u - i - 0.5) * W, lz = (z / D - r - 0.5) * D
    return mix(-shape.relief, min(0, -0.0014 + (h[0] - 0.5) * 0.0022 * lx / W + (h[1] - 0.5) * 0.0022 * lz / D - 0.001 * h[2]), smooth(-0.001, 0.006, box(lx, lz, W / 2 - 0.004, D / 2 - 0.004, 0.006)))
  },
  glsl: /* glsl */`
vec4 slabsCell(vec2 p, out vec2 l){ float r = floor(p.y/.6), u = p.x/.9 + mod(r, 2.)*.5, i = floor(u); l = vec2((u - i - .5)*.9, (p.y/.6 - r - .5)*.6); return hash4(ivec2(int(i), int(r)), 31u); }
float slabsDepth(vec2 p){ vec2 l; vec4 h = slabsCell(p, l); return mix(-.008, min(0., -.0014 + (h.x - .5)*.0022*l.x/.9 + (h.y - .5)*.0022*l.y/.6 - .001*h.z), smoothstep(-.001, .006, gBox2(l, vec2(.446, .296), .006))); }
${reliefGLSL('slabs', shape)}
void slabsSurface(vec2 p, inout Surface s){ slabsRelief(p, s); vec2 l; vec4 h = slabsCell(p, l); float near = 1. - smoothstep(.0015, .010, gFp), d = min(.45 - abs(l.x), .3 - abs(l.y)), j = gSeam(d, .0045);
  vec3 a = gTex(p*.21 + h.xy*5., .21), b = gTex(mat2(.8,.6,-.6,.8)*p*.83 + h.zw*3., .83), k = gTex(mat2(.8,.6,-.6,.8)*p*4.91+a.rb*.24,4.91), v = gTex(p*17.3+b.rb*.33,17.3); vec3 c = mix(vec3(.37,.36,.34), vec3(.50,.49,.47), h.w)*(.86 + .28*a.r)*(.92 + .16*b.g);
  c = mix(c, c*vec3(.92,.84,.70), smoothstep(.55, .80, b.r)*.6); c *= 1. + (k.r - .5)*.22*near; float pit = smoothstep(.62, .82, v.g*.7 + k.g*.3)*smoothstep(.45, .7, a.b)*near; c *= 1. - .35*pit;
  c *= 1. - .28*gWear*smoothstep(.35, .75, a.g); s.rough = mix(.82, .46, gWear*(1. - pit)) + (b.b - .5)*.12; s.slope += (k.rb - .5)*.10*near*(1. - .6*gWear);
  c = mix(c, vec3(.115,.100,.078)*(.7 + .6*k.b), j); s.rough = mix(s.rough, 1., j); s.colour = c; s.pores = .55; }`
}
