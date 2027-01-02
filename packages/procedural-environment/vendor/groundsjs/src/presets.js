// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to include field ways.
import { tractorTrack, rutPools } from './surfaces/tractor-track.js'
import { fieldRoad } from './surfaces/field-road.js'
import { leafMud } from './surfaces/leaf-mud.js'
import { meadowTrack } from './surfaces/meadow-track.js'
import { fieldPanels } from './surfaces/field-panels.js'
import { campGround } from './camp.js'
import { lawn, TONE_GLSL } from './surfaces/lawn.js'
import { transition } from './transition.js'
import { smooth, swellNoise } from './surfaces/base.js'

// A texture-free understorey for the preset, sharing the mown blade renderer.
const verge = {
  ...lawn,
  name: 'verge',
  maps: undefined,
  needs: [],
  turf: () => true,
  pars: TONE_GLSL,
  glsl: `void vergeSurface(vec2 p,inout Surface s){
    vec3 n=gTex(p*1.37,1.37);
    s.colour=lawnTone(p)*(.42+.67*n.g); s.slope=n.rb-.5;
    s.rough=.96; s.pores=.27;
  }`,
}
const winterVerge = {
  ...verge,
  name: 'winterVerge',
  winterGrass: true,
  turf: (x, z) => .23 + .75 * smooth(.18, .77, .63 * swellNoise(x * 7, z * 8, 756)
    + .37 * swellNoise(x * 27, z * 23, 757)),
  glsl: `void winterVergeSurface(vec2 p,inout Surface s){
    vec3 n=gTex(p*1.37,1.37), sod=gTex(p*.16,.16);
    vec3 mat=gTex(mat2(1.15,.18,-1.7,.14)*p+.12*sod.gb,1.8);
    float hay=smoothstep(.39,.73,.68*sod.b+.32*mat.r);
    vec3 turf=mix(lawnTone(p),vec3(.113,.114,.071),.43);
    s.colour=mix(turf,vec3(.25,.181,.094),hay*.69)*(.21+.74*n.g+.46*mat.g);
    s.slope=n.rb-.5+(mat.gb-.5)*.57;
    s.rough=.96; s.pores=.49;
  }`,
}
const shoulders = transition((x, z) => 1.15 - Math.abs(x + 0.12 * Math.sin(z * 1.3)), { spill: 0.21 })
const lanes = (x, z) => 1 - smooth(0.09, 0.34, Math.abs(Math.abs(x + 0.046 * Math.sin(z * 1.7)) - 0.69))
const heath = (x, z) =>
  smooth(
    0.24,
    0.65,
    0.74 * swellNoise(1.63 * x + 0.57 * z, 1.63 * z - 0.57 * x, 610) + 0.26 * swellNoise(5 * x, 5 * z, 609),
  )
function tyreWear(x, z) {
  const across = Math.abs(x + 0.039 * Math.sin(2.1 * z) + 0.052 * (swellNoise(x * 3, z * 2, 176) - 0.5)) - 0.68
  const rib = smooth(0.01, 0.025, Math.abs(across - 0.063 * Math.round(across / 0.063)))
  return (
    (1 - smooth(0.076, 0.157, Math.abs(across))) *
    (0.37 + 0.17 * rib + 0.46 * swellNoise(across * 37, z * 2.4, 212)) *
    (0.44 + 0.56 * smooth(0.18, 0.62, swellNoise(x * 7, z * 3, 223)))
  )
}
export const groundPresets = {
  tractorTrack,
  rutPools,
  fieldRoad: fieldRoad(winterVerge),
  leafMud: leafMud(winterVerge),
  meadowTrack: meadowTrack(winterVerge),
  fieldPanels,
  campGround: campGround(),
  abandonedSlabRoad: {
    layers: [
      'roadSlabs',
      {
        surface: 'forestFloor',
        mask: transition((x, z) => 1.87 - Math.abs(x + 0.12 * Math.sin(z * 1.3)), { spill: 0.26, lip: 0.032 }),
      },
    ],
    weather: {
      age: 1,
      wear: (x, z) => (0.18 + 0.7 * swellNoise(x * 3, z * 1.8, 180)) * lanes(x, z),
      shade: 0.64,
      moisture: 0.74,
      moss: 0.96,
      weeds: 1,
      litter: 0.74,
      soil: 0.45,
      algae: 0.38,
    },
  },
  gardenPath: {
    patches: 0.67,
    layers: [
      { surface: 'aggregate', tint: [1.03, 0.86, 0.71] },
      {
        surface: verge,
        mask: transition((x, z) => 0.49 - Math.abs(x + 0.15 * Math.sin(z)), { ragged: 0.24, lip: 0.024 }),
      },
    ],
    weather: {
      seed: 88,
      litterBed: (x, z) => 0.74 * Math.exp(-19 * Math.abs(Math.abs(x + 0.15 * Math.sin(z)) - 0.43)),
      litterMix: [0.32, 0.19, 0.05, 0.44],
      age: 0.88,
      wear: (x) => 0.7 * (1 - smooth(0.16, 0.57, Math.abs(x))),
      moss: 1,
      weeds: 1,
      algae: 0.22,
      litter: 0.58,
      shade: 0.72,
    },
  },
  rainyCobbles: {
    layers: ['wildCobbles'],
    wear: tyreWear,
    wetness: 0.38,
    drops: 0.52,
    weather: {
      seed: 123,
      wear: tyreWear,
      moisture: 0.94,
      drainage: 0.28,
      puddles: 0.69,
      mud: 0.84,
      sand: 0.05,
      moss: 0.33,
      litter: 0.08,
    },
  },
  autumnTrack: {
    layers: ['forestTrack'],
    wear: lanes,
    weather: {
      seed: 260,
      litterMix: [0.28, 0.14, 0.1, 0.48],
      litterBed: (x, z) => (0.39 + 0.61 * smooth(0.28, 0.92, Math.abs(x))) * (1 - lanes(x, z)),
      moisture: 0.66,
      shade: 0.82,
      moss: 0.48,
      mud: 0.33,
      litter: 1,
      weeds: 0.54,
      edge: (x) => Math.abs(x) - 1.04,
      wind: [-0.8, 0.2],
    },
    outcrops: [
      {
        kind: 'root',
        points: [
          [-1.42, 0.51],
          [-1.05, 0.24],
          [-0.85, 0.22],
          [-0.56, -0.11],
        ],
        radius: 0.115,
      },
      {
        kind: 'root',
        points: [
          [-1.05, 0.24],
          [-0.94, -0.09],
          [-0.79, -0.28],
        ],
        radius: 0.058,
      },
      { kind: 'stone', centre: [0.96, -0.24], radius: 0.145 },
    ],
  },
  dryLake: { layers: ['crackedClay'], weather: { moisture: 0.03, drainage: 1, sand: 0.39, wind: [0.2, 1] } },
  lavaHeath: {
    layers: ['volcanic'],
    wear: (x, z) => 0.16 * (1 - heath(x, z)),
    weather: { moisture: 0.75, shade: heath, age: heath, moss: 1, algae: 0.16 },
    outcrops: [
      { kind: 'stone', centre: [-0.34, 0.17], radius: 0.14 },
      { kind: 'stone', centre: [-0.17, 0.04], radius: 0.08 },
    ],
  },
  vineyardTrack: {
    layers: ['forestTrack', { surface: 'ploughed', mask: shoulders }],
    wear: lanes,
    weather: { seed: 823, moisture: 0.35, soil: 0.43, sand: 0.11, weeds: 0.81, litter: 0.34 },
  },
}
