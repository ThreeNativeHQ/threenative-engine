// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { swellNoise } from './base.js'

/** Undisturbed snow for the layer registry. Use createReactiveGround for tracks. */
export const snow = {
  name: 'snow', title: 'Snow', family: 'loose',
  step: { kind: 'snow', material: 'snow', hard: false },
  depth: () => 0,
  swell: (x, z) => 0.076 * (swellNoise(x * 0.31, z * 0.58, 761) - 0.5) +
    0.017 * (swellNoise(x * 0.9, z * 1.8, 765) - 0.5),
  glsl: /* glsl */`
void snowSurface(vec2 p, inout Surface s) {
  vec3 bank = gTex(p * .19, .19);
  vec3 frost = gTex(p * 2.4 + bank.rg * .23, 2.4);
  vec3 grain = gTex(p * 11.9, 11.9);
  float nearGrain = 1. - smoothstep(.001, .008, gFp);
  float sparkle = smoothstep(.70, .91, grain.r) * smoothstep(.46, .74, frost.b) * nearGrain;
  s.slope = (bank.rg - .5) * .19 + (frost.rg - .5) * .34 + (grain.gb - .5) * .46 * nearGrain;
  s.colour = vec3(.79, .88, .98) * (.87 + .13 * bank.b + .11 * frost.r) + .61 * sparkle;
  s.rough = .9 - .25 * gWear; s.pores = .23; s.wets = .54;
}`
}
