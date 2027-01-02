// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for compacted meadow soil and damp earth under litter.
import { swellNoise } from './base.js'

/** Trodden earth with small stones, crazed where it dried out. */
export const rammedEarth = {
  name: 'rammedEarth', title: 'Rammed earth', family: 'loose', step: { kind: 'earth', material: 'earth', hard: false }, relief: 0.003,
  depth: () => 0,
  swell: (x, z) => 0.024 * (swellNoise(x * 0.8, z * 0.8, 91) - 0.5) + 0.009 * (swellNoise(x * 2.7, z * 2.7, 92) - 0.5),
  glsl: /* glsl */`
void rammedEarthSurface(vec2 p, inout Surface s){ vec3 a = gTex(p*.071, .071), b = gTex(mat2(.8,.6,-.6,.8)*p*.47, .47), k = gTex(p*2.9, 2.9), v = gTex(p*13., 13.); float near = 1. - smoothstep(.0015, .010, gFp), mid = 1. - smoothstep(.01, .05, gFp), packed = clamp(.35 + .6*gWear + (a.g - .5)*.8, 0., 1.);
  vec3 c = mix(vec3(.265,.190,.118), vec3(.375,.290,.195), packed)*(.80 + .40*b.r)*(.92 + .16*a.b); c *= 1. + ((k.r - .5)*.40*mid + (v.r - .5)*.45*near)*(1. - .4*packed);
#ifdef IMPRINTS
  // Weathered fines show ochre through dry breaks in the compressed skin.
  vec3 crumbs=gTex(p*.93+.17*b.rg,.93);
  c=mix(c,vec3(.298,.219,.146),.52);
  c*=mix(vec3(.72,.58,.47),vec3(.94,.89,.77),smoothstep(.23,.71,.65*a.g+.35*b.b));
  c*=.82+.36*crumbs.r;
  p+=.021*(b.rb-.5);
#endif
  // Embedded stones
  vec2 cell = floor(p/.07); vec4 h = hash4(ivec2(cell), 95u); vec2 o = p - (cell + .25 + .5*h.xy)*.07; float r = h.z < .30 ? .003 + .009*h.w*h.w : 0., st = r > 0. ? 1. - smoothstep(r*.8, r*.8 + max(.001, gFp), length(o*vec2(1., 1.3))) : 0.; st *= mid; c = mix(c, mix(vec3(.30,.27,.23), vec3(.45,.40,.32), h.x), st*.8);
  // Drying cracks between packed plates
  float open = smoothstep(.45, .75, packed)*smoothstep(.47, .68, a.r*.5 + b.b*.5)*mid, crack = 0.;
#ifdef IMPRINTS
  open=max(open,.82*smoothstep(.04,.31,gState.w)*(1.-smoothstep(.36,.71,gState.w))*mid);
#endif
#ifdef LEAF_MUD
  open*=.18*(1.-smoothstep(.22,.40,gI.g));
#endif
#if defined(IMPRINT_MEADOW) && defined(GRASS_MARGIN)
  // Fine, light dust packs into the beds. The torn shoulders retain
  // darker pockets with flecks of old roots between the crumbs.
  open*=.15*(1.-smoothstep(.16,.41,gI.g));
  vec3 roots=gTex(mat2(.81,.59,-.59,.81)*p*1.63+.29*b.gb,1.63);
  float loam=smoothstep(.24,.76,.53*roots.r+.31*b.b+.16*k.g);
  c*=mix(vec3(.52,.52,.49),vec3(1.11,1.07,1.02),loam);
  c=mix(c,vec3(.236,.183,.129)*(.68+.56*b.g+.16*k.g),.64*gWear);
  c*=1.+(.53-.32*gWear)*(roots.g-.5);
#endif
  if (open > .01) { vec2 q = p/.105 + (b.rg - .5)*1.1 + (k.rb - .5)*.12; ivec2 c0 = ivec2(floor(q)); float d1 = 9., d2 = 9.; for (int i = -1; i < 2; i++) for (int j = -1; j < 2; j++) { ivec2 n = c0 + ivec2(i, j); vec2 w = vec2(n) + .1 + .8*hash4(n, 96u).xy - q; float d = dot(w, w); if (d < d1) { d2 = d1; d1 = d; } else d2 = min(d2, d); }
    crack = gSeam((sqrt(d2) - sqrt(d1))*.0525, .0011)*open; c *= 1. - .6*crack; }
  // Grit between the stones
  vec2 cg = floor(p/.021); vec4 hg = hash4(ivec2(cg), 97u); vec2 og = p - (cg + .25 + .5*hg.xy)*.021; float rg = hg.z < .42 ? .0009 + .0032*hg.w*hg.w : 0., gr = rg > 0. ? (1. - smoothstep(rg*.75, rg*.75 + max(.0007, gFp), length(og)))*(1. - smoothstep(.002, .008, gFp)) : 0.; c = mix(c, mix(vec3(.22,.18,.13), vec3(.47,.41,.33), hg.x), gr*.7);
  s.colour = c*vec3(.86,.95,1.05); s.slope = (k.rg - .5)*mix(.55, .22, packed)*mid + (v.rg - .5)*.40*near*(1. - st) + (r > 0. ? o/r*.45*st : vec2(0.)) + (rg > 0. ? og/rg*.4*gr : vec2(0.)); s.rough = 1. - .12*packed; s.ao = 1. - .30*crack - .10*(1. - st)*near*v.b; s.depth = -.0015 - .0015*(1. - packed); s.pores = 1.; }`
}
