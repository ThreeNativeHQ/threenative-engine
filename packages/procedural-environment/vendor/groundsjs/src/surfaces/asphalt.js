// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
/** Poured floor asphalt: dense, seams every 3 m, trodden bright along the walks. */
export const asphalt = {
  name: 'asphalt', title: 'Poured asphalt', family: 'paved', step: { kind: 'asphalt', material: 'asphalt', hard: true }, relief: 0.001,
  depth: () => 0,
  glsl: /* glsl */`
void asphaltSurface(vec2 p, inout Surface s){ vec3 g = gTex(p*.045, .045), m = gTex(mat2(.8,.6,-.6,.8)*p*.31, .31), k = gTex(p*5.1, 5.1), v = gTex(p*17.+m.rb*.67+k.rg*.18, 17.); float near = 1. - smoothstep(.002, .016, gFp), w = (m.r - .5)*.03; vec2 q = p/3., d = (fract(q + .5) - .5)*3.;
  float j = max(gSeam(abs(d.x + w), .004), gSeam(abs(d.y - w), .004)); vec3 c = vec3(.108,.104,.098)*(.86 + .30*g.r)*(.92 + .16*hash4(ivec2(floor(q)), 81u).x)*(.95 + .10*m.g); c = mix(c, vec3(.185,.175,.158), gWear*smoothstep(.3, .8, g.g*.7 + m.b*.3)*.8);
  c *= 1. + ((k.r - .5)*.35 + (v.g - .5)*.35)*near; c = mix(c, vec3(.33,.31,.27), smoothstep(.62, .83, v.r)*.52*near); c *= 1. - (.15+.32*m.b)*j; s.colour = c; s.rough = mix(.92, .66, gWear) + (k.g - .5)*.16; s.slope = (k.rg - .5)*.16*near + (v.rb - .5)*.22*near; s.ao = 1. - .35*j; s.depth = -.0005; s.pores = .45; }`
}
