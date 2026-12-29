// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from '../hash.js'
import { WOOD_GLSL, floor, min } from './base.js'

const W = 0.09, N = 6
/** Oak herringbone, blocks of 9 × 54 cm. Turn the layer by 45° for the classic view along a room. */
export const parquet = {
  name: 'parquet', title: 'Parquet', family: 'wood', step: { kind: 'wood', material: 'stone', hard: true }, relief: 0.0006,
  /** Block under a point: lower corner cell and whether it lies along X. */
  block(x, z) {
    const i = floor(x / W), j = floor(z / W), k = ((i - j) % (2 * N) + 2 * N) % (2 * N), along = k < N
    return { along, i: along ? i - k : i, j: along ? j : j - (2 * N - 1 - k) }
  },
  depth(x, z) { const b = parquet.block(x, z); return -0.0006 * hash4(b.i, b.j, b.along ? 51 : 52)[0] },
  needs: [], chunks: [WOOD_GLSL],
  glsl: /* glsl */`
void parquetSurface(vec2 p, inout Surface s){ vec2 c0 = floor(p/.09); float k = mod(c0.x - c0.y, 12.); bool along = k < 6.; vec2 o = along ? vec2(c0.x - k, c0.y) : vec2(c0.x, c0.y - 11. + k), q = p - o*.09; if (!along) q = q.yx; vec2 l = q - vec2(.27, .045);
  vec4 h = hash4(ivec2(o), along ? 51u : 52u); float f, near = 1. - smoothstep(.0015, .008, gFp), j = gSeam(min(.27 - abs(l.x), .045 - abs(l.y)), .0009); vec3 a = gTex(p*.09, .09), c = gWood(l.x, l.y, h.w, .09, vec3(.46,.300,.155), vec3(.285,.165,.075), f)*(.78 + .42*h.z);
  c *= along ? 1.05 : .95; float worn = clamp(gWear*(.55 + .9*a.r), 0., 1.); c = mix(c*vec3(.84,.79,.72), mix(c, vec3(1.12,1.03,.90)*dot(c, vec3(.3,.6,.1)), .40), worn); c *= 1. - (.62 + .20*worn)*j; s.colour = c; s.rough = mix(.30, .58, worn) + (f - .5)*.10 + .3*j; vec2 g = vec2((h.x - .5)*.012, (h.y - .5)*.016 + (f - .5)*.05*near); s.slope = along ? g : g.yx; s.depth = -.0006*h.x; s.ao = 1. - .3*j; s.pores = .25; }`
}
