// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hashWord } from '../hash.js'

/** Shared shader vocabulary. A surface fills one Surface; blending, wetness and contact shade are applied afterwards. */
export const BASE_GLSL = /* glsl */`
struct Surface { vec3 colour; vec2 slope; float rough, metal, ao, lit, depth, pores, wets; };
vec2 gDx, gDy; float gFp = 0., gDist = 0., gWear = 0.; vec3 gV = vec3(0., 1., 0.), gSunL = vec3(0., 1., 0.), gI = vec3(0.);
#ifdef IMPRINTS
// Barycentric blend of independent texture origins. Explicit derivatives
// keep mip choice independent of hash discontinuities at triangle edges.
vec4 soilSample(sampler2D tex,vec2 q,vec2 dx,vec2 dy){
#ifdef CAMP_SOIL
  // Incommensurate rotations keep blend contrast constant on wet floors.
  const mat2 turn=mat2(.613,.79,-.79,.613);
  return .5+.7071*(textureGrad(tex,q,dx,dy)+textureGrad(tex,turn*q*1.173+.31,
    turn*dx*1.173,turn*dy*1.173)-1.);
#else
  vec2 skew=mat2(1.,0.,-.57735,1.1547)*q*1.56;
  ivec2 id=ivec2(floor(skew));
  vec2 f=fract(skew);
  int dir=1;
  if(f.x+f.y>1.){f=1.-f;id+=ivec2(1);dir=-1;}
  vec3 w=vec3(1.-f.x-f.y,f);
  w=w*w*(3.-2.*w);
  vec4 a=textureGrad(tex,q+hash4(id,523u).rg,dx,dy);
  vec4 b=textureGrad(tex,q+hash4(id+ivec2(dir,0),523u).rg,dx,dy);
  vec4 c=textureGrad(tex,q+hash4(id+ivec2(0,dir),523u).rg,dx,dy);
  return (a*w.x+b*w.y+c*w.z)/dot(w,vec3(1.));
#endif
}
vec3 gTex(vec2 q,float s){
  const mat2 r=mat2(.846,.533,-.533,.846);
  return soilSample(gNoise,r*q,r*gDx*s,r*gDy*s).rgb;
}
#else
vec3 gTex(vec2 q, float s){ return textureGrad(gNoise, q, gDx*s, gDy*s).rgb; }
#endif
// Seam at distance d with half width b. Below one pixel it fades instead of narrowing.
float gSeam(float d, float b){ return (1. - smoothstep(b, b + gFp*1.1, d))*b/(b + gFp*.55); }
float gBox2(vec2 l, vec2 hs, float r){ vec2 q = abs(l) - hs + r; return r - length(max(q, 0.)) - min(max(q.x, q.y), 0.); }

#ifdef COVER
uniform sampler2D gCover; uniform vec2 gCoverRange;
// Planting seen from afar: the ground takes over its colour at the rate at which the plants thin out
void plantCover(vec2 p, float dist, inout vec3 colour, inout vec2 slope){ vec4 c = texture2D(gCover, (p - gBox.xy)/gBox.zw); float on = c.a*smoothstep(gCoverRange.x, gCoverRange.y, dist); if (on < .004) return; vec3 g = gTex(p*1.9, 1.9), h = gTex(p*7.3 + .3, 7.3), k = gTex(mat2(.8,.6,-.6,.8)*p*.47, .47); float gap = smoothstep(.0, .6, on*1.35 - .5*g.r*h.g); on = max(on*on, gap*on); colour = mix(colour, c.rgb*(.30 + .5*g.g + .26*h.r + .62*k.r), on); slope = mix(slope, (g.rb - .5)*.8, on); }
#endif
`

/** Relief from a depth function: parallax and shadow on the high level, slopes on medium, plain tone on low. */
export const reliefGLSL = (name, { relief, feature, mean }) => /* glsl */`
void ${name}Relief(inout vec2 p, inout Surface s){ float fade = 1. - smoothstep(${(feature * 0.12).toFixed(5)}, ${(feature * 0.5).toFixed(5)}, gFp); s.depth = ${(-mean).toFixed(5)}; s.ao = ${(1 - mean / relief / 1.5).toFixed(3)};
#if LEVEL > 1
  s.lit = .88;
#endif
  if (fade <= 0.) return;
#if LEVEL > 1
  float near = 1. - smoothstep(3., 6., gDist); if (near > 0.) { vec2 st = -gV.xz/max(gV.y, .25)*${relief.toFixed(5)}*near, o = p; float tv = 1.;
    for (int j = 1; j <= 7; j++) { float h = 1. - float(j)/7., t = 1. + ${name}Depth(o + st*(1. - h))/${relief.toFixed(5)}; if (t >= h) { float a = t - h, b = h + 1./7. - tv; h += a/max(a + b, 1e-4)/7.; p = o + st*(1. - h); break; } tv = t; p = o + st*(1. - h); } }
#endif
#if LEVEL > 0
  float e = max(.0009, gFp*.6), h = ${name}Depth(p); vec2 g = vec2(h - ${name}Depth(p + vec2(e, 0.)), h - ${name}Depth(p + vec2(0., e)))/e; s.slope = g*min(1., 1.4/max(length(g), 1e-4))*fade; s.depth = mix(s.depth, h, fade);
#else
  s.depth = mix(s.depth, ${name}Depth(p), fade);
#endif
#if LEVEL > 1
  float shade = 1. - smoothstep(5., 12., gDist); if (shade > 0.) { vec2 sl = gSunL.xz/max(gSunL.y, .2); float oc = 0.; for (int j = 1; j <= 3; j++) { float u = float(j)*${(relief / 3).toFixed(5)}; oc = max(oc, ${name}Depth(p + sl*u) - h - u); } s.lit = mix(.88, 1. - .85*smoothstep(0., ${(relief * 0.22).toFixed(5)}, oc), shade*fade); }
#endif
  s.ao = mix(s.ao, clamp(1. + s.depth/${(relief * 1.5).toFixed(5)}, 0., 1.), fade); }
`

/** Grain, year rings and knots along u. v is the distance from the middle of the board, h its random number. */
export const WOOD_GLSL = /* glsl */`
float gRnd(vec2 p){ return hash4(ivec2(floor(p)), 61u).x; }
vec3 gWood(float u, float v, float h, float width, vec3 light, vec3 dark, out float f){
  float near = 1. - smoothstep(.0015, .010, gFp), mid = 1. - smoothstep(.01, .05, gFp); vec3 a = gTex(vec2(u*.11 + h*7.3, v*1.6 + h*3.1), 1.);
  float ring = .5 + .5*sin((v*46. + a.r*9. + h*20.)*2.); vec3 b = gTex(vec2(u*.55 + h, v*9. + h*5.), 6.); f = mix(.5, ring, mid)*.55 + mix(.5, b.g, near)*.45;
  float k = u*.8 + h*13., kr = gRnd(vec2(k, h*91.)); vec2 kd = vec2((fract(k) - .2 - .6*kr)/.8, v - (fract(kr*7.) - .5)*width*.6); float knot = kr > .6 ? 1. - smoothstep(.006, .017, length(kd*vec2(.6, 1.))) : 0.;
  vec3 c = mix(dark, light, .35 + .5*f)*(.90 + .20*a.b); return mix(c, dark*.40, knot*mid*.85); }
`

export const { floor, min, max, abs, hypot, sqrt } = Math
export const clamp = (v, a = 0, b = 1) => min(b, max(a, v))
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }
export const mix = (a, b, t) => a + (b - a) * t
/** Distance to the edge of a rounded box, positive inside. The same as gBox2. */
export const box = (x, z, hx, hz, r) => { const u = abs(x) - hx + r, v = abs(z) - hz + r; return r - hypot(max(u, 0), max(v, 0)) - min(max(u, v), 0) }
/** Smooth value noise from 0 to 1. */
export function swellNoise(x, z, salt) {
  const i = floor(x), j = floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j), h = (a, b) => (hashWord(a,b,salt)&65535)/65536
  return mix(mix(h(i, j), h(i + 1, j), u), mix(h(i, j + 1), h(i + 1, j + 1), u), v)
}
