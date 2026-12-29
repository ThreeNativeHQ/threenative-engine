// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
/** Lawn colour in the ground and in every blade. */
export const TONE_GLSL = /* glsl */`
uniform float gPatch;
// Vigour from -1 on lean, dry ridges to 1 in lush hollows, in three sizes turned against each other
float lawnVigour(vec2 p){ if (gPatch <= 0.) return 0.; float a = texture2D(gNoise, mat2(.91,.41,-.41,.91)*p*.0061 + .43).r, b = texture2D(gNoise, mat2(.53,-.85,.85,.53)*p*.0197 + .12).g, c = texture2D(gNoise, mat2(.24,.97,-.97,.24)*p*.083).b, v = (a - .5)*.95 + (b - .5)*.62 + (c - .5)*.30;
  return (smoothstep(.02, .30, v) - smoothstep(.02, .30, -v))*gPatch; }
vec3 lawnTone(vec2 p){ vec3 a = texture2D(gNoise, p*.0135 + .17).rgb, b = texture2D(gNoise, mat2(.8,.6,-.6,.8)*p*.052).rgb;
  vec3 c = mix(vec3(.056,.16,.026), vec3(.147,.22,.043), clamp((a.r*.55 + b.r*.45 - .5)*1.5 + .5, 0., 1.));
  c = mix(c, vec3(.27,.21,.091), .67*smoothstep(.55, .81, b.r*.6 + a.g*.4)); float v = lawnVigour(p); c = mix(c, vec3(.215,.180,.080), .60*max(0., -v)); c *= mix(vec3(1.), vec3(.66,.78,.70), max(0., v)); return mix(c, vec3(.32,.213,.113), .64*smoothstep(.6,.81,b.g*.72+a.b*.28))*(.97 + .05*sin(p.x*5.4)); }
`
const PARS = /* glsl */`${TONE_GLSL}
vec3 lawnBase(vec2 p, vec3 info, float fp){ float k = gTex(p*.057 + .3, .057).r*7., f = fract(k), i = floor(k); vec2 q = p*1.25; vec4 c = two(gLawn, q, gDx*1.25, gDy*1.25, shift(i + 20.), shift(i + 21.), smoothstep(.3, .7, f)); float far = smoothstep(.004, .02, fp); vec3 r = c.rgb/vec3(.0562,.0748,.0113); r = mix(r, vec3(dot(r, vec3(.333))), .55);
  vec3 grain = gTex(mat2(.77,.64,-.64,.77)*p*.21, .21); gAo = mix(.55 + .5*(c.a - .25)*1.3333, .8, far)*(1. - .3*info.b); return lawnTone(p)*(1. + (grain.g - .5)*.45*(1. - smoothstep(.05, .3, fp)))*mix(r, vec3(1.), far*.6); }
`
/** Mown grass. Blades grow where the mask covers more than half. */
export const lawn = {
  name: 'lawn', title: 'Lawn', family: 'living', step: { kind: 'grass', material: 'grass', hard: false },
  world: true, maps: ['lawn'], needs: ['gravel'], blades: true, pars: PARS,
  depth: () => 0,
  glsl: /* glsl */`void lawnSurface(vec2 p, inout Surface s){ s.colour = lawnBase(p, gI, gFp)*mix(vec3(1.), vec3(1.25,1.02,.80), .7*gWear); s.rough = 1.; s.pores = .35; s.depth = -.002; }`
}
