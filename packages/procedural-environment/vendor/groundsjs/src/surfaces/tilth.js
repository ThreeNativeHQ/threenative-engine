// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { floor, max, min, reliefGLSL, swellNoise } from './base.js'

const COARSE = 0.12, FINE = 0.047, CRUMB = 0.019, { sin } = Math, shape = { relief: 0.036, feature: 0.04, mean: 0.02 }
/** Broken lumps of one size that lean against each other: the highest of the four nearest heaps. */
function lumps(x, z, cell, salt) {
  const i = floor(x / cell - 0.5), j = floor(z / cell - 0.5); let top = 0
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
    const h = hash4(i + a, j + b, salt), u = x / cell - (i + a + 0.2 + 0.6 * h[0]), v = z / cell - (j + b + 0.2 + 0.6 * h[1]), g = (h[0] - 0.5) * 1.3
    top = max(top, cell * (0.1 + 0.26 * h[2] - (0.62 + 0.5 * h[3]) * (u * u + v * v + g * u * v)))
  }
  return top
}
/** Dug garden or field soil: clods of two sizes in fine crumbs, dry on top and dark below. */
export const tilth = {
  name: 'tilth', title: 'Dug soil', family: 'loose', step: { kind: 'soil', material: 'earth', hard: false }, relief: shape.relief,
  /** Loose clods as geometry: cell in metres, share of the cells that hold one, smallest and largest radius. */
  clods: { cell: 0.07, share: 0.85, radius: [0.004, 0.036] },
  depth(x, z) {
    // Bent coordinates keep the heaps from looking round.
    const u = x + 0.008 * sin(z * 47 + 3 * sin(x * 19)) + 0.0016 * sin(z * 173), v = z + 0.008 * sin(x * 53 + 3 * sin(z * 23)) + 0.0016 * sin(x * 191)
    return min(0, -shape.relief + 0.8 * lumps(u, v, COARSE, 121) + 0.7 * lumps(u, v, FINE, 122) + 0.6 * lumps(v, u, CRUMB, 123))
  },
  swell: (x, z) => 0.05 * (swellNoise(x * 1.7, z * 1.7, 129) - 0.5) + 0.022 * (swellNoise(x * 5.1, z * 5.1, 124) - 0.5),
  glsl: /* glsl */`
float tilthLumps(vec2 p, float cell, uint salt){ vec2 q = p/cell; ivec2 c = ivec2(floor(q - .5)); float top = 0.;
  for (int a = 0; a < 2; a++) for (int b = 0; b < 2; b++) { ivec2 k = c + ivec2(a, b); vec4 h = hash4(k, salt); vec2 d = q - (vec2(k) + .2 + .6*h.xy); top = max(top, cell*(.1 + .26*h.z - (.62 + .5*h.w)*(dot(d, d) + (h.x - .5)*1.3*d.x*d.y))); }
  return top; }
float tilthDepth(vec2 p){ vec2 q = p + .008*sin(p.yx*vec2(47., 53.) + 3.*sin(p*vec2(19., 23.))) + .0016*sin(p.yx*vec2(173., 191.)); return min(0., -.036 + .8*tilthLumps(q, .12, 121u) + .7*tilthLumps(q, .047, 122u) + .6*tilthLumps(q.yx, .019, 123u)); }
${reliefGLSL('tilth', shape)}
void tilthSurface(vec2 p, inout Surface s){ tilthRelief(p, s); float near = 1. - smoothstep(.0015, .010, gFp), mid = 1. - smoothstep(.01, .05, gFp);
  vec3 a = gTex(p*.13, .13), b = gTex(mat2(.8,.6,-.6,.8)*p*.71, .71), k = gTex(p*4.3, 4.3), v = gTex(p*17., 17.); float dry = clamp(.25 + .9*(s.depth + .028)/.022 + (a.g - .5)*.9 + (b.r - .5)*.5, 0., 1.);
  vec3 c = mix(vec3(.076,.056,.041), vec3(.253,.19,.132), dry)*(.86 + .28*b.g); c *= 1. + (k.r - .5)*.55*mid + (v.r - .5)*.60*near; c *= mix(.78 + .3*(b.b - .5), 1., 1. - smoothstep(.005, .02, gFp));
  // Grit, and bits of root and straw
  vec2 cell = floor(p/.034); vec4 h = hash4(ivec2(cell), 125u); vec2 o = p - (cell + .25 + .5*h.xy)*.034; float r = h.z < .16 ? .0015 + .004*h.w*h.w : 0., st = r > 0. ? (1. - smoothstep(r*.8, r*.8 + max(.0008, gFp), length(o)))*mid : 0.; c = mix(c, mix(vec3(.24,.20,.15), vec3(.36,.31,.24), h.x), st*.8);
  vec2 cs = floor(p/.09); vec4 g = hash4(ivec2(cs), 126u); vec2 l = p - (cs + .3 + .4*g.xy)*.09; float an = g.w*6.283; l = vec2(cos(an)*l.x + sin(an)*l.y, cos(an)*l.y - sin(an)*l.x); l.y += l.x*l.x*9.*(g.x - .5); float straw = g.z < .38 ? (1. - smoothstep(.0006, .0006 + max(.0008, gFp), abs(l.y)))*step(abs(l.x), .022)*near : 0.; c = mix(c, vec3(.36,.27,.14), straw*.7);
  s.colour = c; s.slope += (k.rg - .5)*.55*mid + (v.rg - .5)*.60*near; s.rough = 1.; s.pores = 1.; }`
}
