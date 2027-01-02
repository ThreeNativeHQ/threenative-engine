// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
const PARS = /* glsl */`
vec3 soil(vec2 p, float y, bool edge, out vec2 n){ vec3 e = texture2D(gNoise, vec2(p.x + p.y, y*3. + p.x*.7)*1.3).rgb, e2 = texture2D(gNoise, p*3.7).rgb; vec3 col = (edge ? vec3(.30,.225,.145) : vec3(.126,.089,.057))*(.39 + .54*e.g + .65*e2.b + .35*smoothstep(.68,.84,e2.r)); n = (e2.rg - .5)*(edge ? .5 : .9); gAo = .6 + .4*e2.g; return col; }
`
/** Raked garden soil. */
export const bed = {
  name: 'bed', title: 'Flower bed', family: 'living', step: { kind: 'soil', material: 'earth', hard: false },
  world: true, pars: PARS, depth: () => 0,
  glsl: /* glsl */`void bedSurface(vec2 p, inout Surface s){ vec2 n; s.colour = soil(p, gWp.y, false, n); s.slope = n; s.rough = 1.; s.pores = .8; s.depth = -.004; }`
}
