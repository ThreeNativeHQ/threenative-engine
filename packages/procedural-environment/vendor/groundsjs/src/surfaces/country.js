// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { flakes } from './earth.js'
import { fissure, shrinkage, stripping } from './earth-clay.js'
import { reg } from './earth-reg.js'
import { scoriaFinish, scoriaBank, buriedGravel } from './earth-volcanic.js'
import { hash4 } from '../hash.js'
import { baked, cell, pick, pigment } from './bake.js'
import { clamp, smooth, swellNoise as noise } from './base.js'

const rubble = [
  ['ballast', 'Crushed ballast', 0.045, [0x68676b, 0x897d73, 0x4f4b4b, 0x746e6c]],
  ['pebbles', 'River pebbles', 0.133, [0x938e8a, 0x736d79, 0xbfb9af, 0x888684, 0x74645a, 0x514f50]],
  ['desert', 'Desert pavement', 0.11, [0x754133, 0x4e3432, 0x734939, 0x865446]],
]
// Fractured clinker with irregular vesicles. Broad swells carry the heath.
function scoria(x, z) {
  return (
    0.54 * noise(1.63 * x + 0.57 * z, 1.63 * z - 0.57 * x, 610) +
    0.32 * noise(5 * x, 5 * z, 609) +
    0.14 * noise(x * 21, z * 21, 608)
  )
}
const volcanic = baked(
  'volcanic',
  'Volcanic gravel',
  0.026,
  (x, z) => {
    const ridge = noise(12 * x + 3 * z, 12 * z - 3 * x, 621)
    const grain = noise(53 * x - 20 * z, 53 * z + 20 * x, 622)
    const pore = smooth(0.6, 0.81, grain)
    const glass = ridged(ridge) * (0.45 + 0.55 * grain)
    return pigment(
      ridge > 0.69 ? 0x503c32 : grain > 0.58 ? 0x302927 : 0x393638,
      (0.66 + 0.72 * grain + 0.51 * glass) * (1 - 0.68 * pore),
      -0.026 * clamp(0.24 + 0.63 * (1 - glass) + 0.29 * pore),
    )
  },
  {
    hard: false,
    material: 'earth',
    kind: 'gravel',
    pitch: 0.009,
    clods: {
      cell: 0.092,
      share: 0.71,
      radius: [0.005, 0.098],
      broken: true,
      sink: -0.16,
      buried: true,
      palette: [0x231f20, 0x544943, 0x302c2c, 0x3e3734],
      ...buriedGravel,
    },
    swell(x, z) {
      return 0.069 * (scoria(x, z) - 0.5) + 0.013 * (noise(28 * x, 28 * z, 610) - 0.5)
    },
    finish: `
    float pore=smoothstep(.57,.72,grit.g*.6+gTex(p*8.6,8.6).r*.4);
    s.colour*=1.-.72*pore;
    s.ao*=1.-.45*pore;
    s.slope+=(grit.rb-.5)*.49;
    ${scoriaFinish}
  `,
  },
)
volcanic.dress = scoriaBank

function ridged(v) {
  return 1 - Math.abs(2 * v - 1)
}
// Cache only a moving window of deterministic sites. Both the baked bed and
// close meshes use the same circles, including smaller stones in the voids.
const riverSites = new Array(8192)
// Packing repeatedly visits the same eight neighbours before their
// final radius is known. Cache their seeds separately from fitted sites.
const riverSeeds = new Array(4096)
function riverSeed(i,j) {
  const key=(i & 511)+512*(j & 7)
  const old=riverSeeds[key]
  if(old && old.i===i && old.j===j) return old.h
  const h=hash4(i,j,239)
  riverSeeds[key]={i,j,h}
  return h
}
// Shared offsets let adjacent rows meander while keeping the main
// centres inside their cells and preserving the local packing search.
const riverJitter = 0.62
const bends = Float32Array.from({ length: 256 }, (_,i) =>
  .12*Math.sin(i*Math.PI*18/256)+.055*Math.cos(i*Math.PI*52/256))
const oval = 0.32
function riverSite(i, j, infill = false) {
  // Hold full scanlines of a 40 m plot down to 80 mm spacing. Eight rows
  // retain both the 3 × 3 search and the adjacent sites used for infill.
  const key = (i & 511) + 512 * (j & 7) + (infill ? 4096 : 0)
  const old = riverSites[key]
  if (old && old.i === i && old.j === j) return old
  const h = infill ? hash4(i,j,323) : riverSeed(i,j)
  const x = i + (infill ? 0 : 0.5 + bends[j & 255]) + (0.5 - h[0]) * (infill ? 0.18 : riverJitter)
  const z = j + (infill ? 0 : 0.5 + bends[(i+57) & 255]) + (0.5 - h[1]) * (infill ? 0.18 : riverJitter)
  // Divide each available span in proportion to the two target
  // diameters. Equal halves made adjacent crowns look like twins.
  const target = .19 + .52 * h[2]
  let radius = infill ? 0.39 : target
  for (let u = i - 1; u <= i + 1; u++)
    for (let v = j - 1; v <= j + 1; v++) {
      if (infill) {
        const big = riverSite(u, v)
        const dx=x-big.x, dz=z-big.z
        const squared=dx*dx+dz*dz
        if(squared < (radius+big.radius)**2) radius=Math.sqrt(squared)-big.radius
      } else if (u !== i || v !== j) {
        const n = riverSeed(u,v)
        const dx=x-u-.5-bends[v & 255]-riverJitter*(.5-n[0])
        const dz=z-v-.5-bends[(u+57) & 255]-riverJitter*(.5-n[1])
        const share=.984*target/(target+.19+.52*n[2])
        radius=Math.min(radius,share*Math.sqrt(dx*dx+dz*dz))
      }
    }
  // Project along the compressed local Z axis of the corresponding clod.
  const e = hash4(i,j,infill ? 129 : 128)
  const angle = h[3]*6.283
  const aspect = 1 - oval*e[0]**2
  const scale = Math.sqrt(1/(aspect*aspect)-1)
  const ax = Math.sin(angle)*scale, az = Math.cos(angle)*scale
  return (riverSites[key] = { i, j, x, z, h, ax, az, radius: radius < 0.128 ? 0 : radius })
}
// The bake visits multiple texels per cell and scanline. Fit the
// neighbourhood once and reuse the list for adjacent rows of texels.
const riverWindows = Array.from({length:512},()=>({sites:[]}))
function nearbyRiverSites(i,j) {
  const window=riverWindows[i & 511]
  if(window.i!==i || window.j!==j){
    window.i=i
    window.j=j
    const sites=window.sites
    let count=0
    for(let u=i-1;u<=i+1;u++) for(let v=j-1;v<=j+1;v++){
      const primary=riverSite(u,v)
      if(primary.radius) sites[count++]=primary
      if(u>=i && v>=j){
        const small=riverSite(u,v,true)
        if(small.radius) sites[count++]=small
      }
    }
    sites.length=count
  }
  return window.sites
}
function riverBed(x, z, pitch) {
  x /= pitch
  z /= pitch
  const i = Math.floor(x),
    j = Math.floor(z)
  let dist = Infinity,
    site
  const sites=nearbyRiverSites(i,j)
  for(let k=0;k<sites.length;k++){
    const c=sites[k]
    const dx=x-c.x, dz=z-c.z
    const r=(dx*dx+dz*dz+(dx*c.ax+dz*c.az)**2)/(c.radius*c.radius)
    if(r<dist){
      dist=r
      site=c
    }
  }
  return { h: site.h, lift: Math.sqrt(Math.max(0, 1 - dist)) }
}
function stones([name, title, pitch, palette]) {
  const round = name === 'pebbles',
    desert = name === 'desert'
  function crown({ r, h, edge }) {
    const dome = 1 - smooth(0.05, 0.22 + 0.55 * h[2] ** 2, r)
    const facet = Math.max(0.1, 0.93 - 0.69 * r - 0.38 * Math.abs(r - h[0]))
    const lift = desert ? 0.49 * dome * smooth(0.28, 0.92, h[0]) : facet
    return smooth(0, 0.006, edge) * lift
  }
  const surface = baked(
    name,
    title,
    0.019,
    (x, z) => {
      if (round) {
        const { h, lift } = riverBed(x, z, pitch)
        return pigment(pick(palette, h[3]), 0.53 + 0.42 * lift + 0.23 * h[2], 0.019 * (lift - 1))
      }
      const c = cell(x, z, pitch),
        lift = crown(c)
      const grit = cell(x, z, pitch * 0.23)
      const rgb = lift < 0.12 ? (desert ? 0x875340 : pick(palette, grit.h[2])) : pick(palette, c.h[3])
      return pigment(
        rgb,
        (0.68 + 0.46 * c.h[2]) *
          (0.61 + 0.45 * lift + 0.25 * grit.h[3]) *
          (0.62 + 0.63 * grit.h[1] + 0.31 * noise(x * 7, z * 2, 53)),
        0.019 * (lift - 1) + (1 - lift) * 0.003 * smooth(0, 0.004, grit.edge),
      )
    },
    {
      material: 'earth',
      kind: 'gravel',
      hard: false,
      pitch: 0.0028,
      clods: {
        cell: round ? pitch : desert ? 0.136 : 0.068,
        oval: round ? oval : 0,
        height: round ? 0.58 : 1,
        share: round ? 1 : desert ? 0.32 : 0.61,
        radius: round ? [0.026, 0.148] : [0.006, 0.022],
        round,
        site: round ? riverSite : null,
        angular: !round,
        palette,
      },
      finish: round
        ? `// Resolve the crown before deposits. The wide baked gradient is a height, not opacity.
      float rim=bakedPixel.a-mix(.31,.53,smoothstep(.55,2.4,gDist));
      float aa=max(.012,fwidth(rim)*.62);
      float crown=1.-smoothstep(-aa,aa,rim);
      s.depth=mix(-.018,-.0006,crown);
      s.colour*=.48+.5*crown;
      s.ao=.39+.56*crown;
#if defined(RIVERBED) && defined(GROWTH)
      // Recover the slope of the filtered dome without the forward
      // texel offset. Blend out when a pixel spans the whole stone.
      float det=gDx.x*gDy.y-gDx.y*gDy.x;
      vec2 grad=.019*vec2(dFdx(bakedPixel.a),dFdy(bakedPixel.a));
      vec2 dome=vec2(grad.x*gDy.y-grad.y*gDx.y,grad.y*gDx.x-grad.x*gDy.x)
                *sign(det)/max(1.e-10,abs(det));
      float shoulder=smoothstep(.02,.26,bakedPixel.a)*(1.-smoothstep(.51,.89,bakedPixel.a));
      float resolved=1.-smoothstep(.008,.047,gFp);
      s.slope=mix(s.slope,clamp(dome,vec2(-.92),vec2(.92)),resolved*.83);
      float lee=smoothstep(-.06,.43,-dot(s.slope,gSun.xz));
      s.lit*=1.-.53*lee*shoulder*resolved;
      s.rough-=.21*crown*shoulder*resolved;
#endif
      float lichen=smoothstep(.72,.86,grit.g*.7+stain.r*.3);
      s.colour=mix(s.colour,vec3(.31,.34,.21),lichen*.72);`
        : '',
      rough: round ? 0.74 : 0.96,
      swell: (x, z) =>
        (round ? 0.004 * riverBed(x, z, pitch).lift : 0.016 * crown(cell(x, z, pitch))) +
        0.012 * (noise(3 * x, 3 * z, 33) - 0.5),
    },
  )
  if (desert) return reg(surface)
  if (round) surface.bakeLimit = 1152
  return surface
}
const clods = {
  cell: 0.071,
  share: 0.91,
  radius: [0.005, 0.125],
  broken: true,
  soil: true,
  sink: -0.18,
  height: 0.87,
  palette: [0x65554d, 0x51433c, 0x756861],
}
function field(sown) {
  const pitch = sown ? 0.16 : 0.34
  const ridge = (x, z) => {
    const wave = Math.cos(((x + (sown ? 0.015 : 0.15) * noise(x * 5, 3 * z, 81)) * Math.PI * 2) / pitch)
    return sown ? wave : wave * (0.31 + 0.69 * smooth(0.16, 0.71, noise(x * 2, z * 3, 84)))
  }
  return baked(
    sown ? 'sown' : 'ploughed',
    sown ? 'Seed drills' : 'Ploughed field',
    0.012,
    (x, z) => {
      const a = noise(34 * x, 34 * z, 21),
        r = ridge(x, z)
      const seed = sown && r < -0.92 && noise(x * 60, z * 60, 27) > 0.72
      const chunk = cell(x, z, sown ? 0.027 : 0.093)
      const peak = smooth(0, 0.021, chunk.edge) * chunk.h[0]
      return pigment(
        seed ? 0x8c8553 : sown ? 0x433833 : 0x76685f,
        (0.37 + 0.77 * a + 0.35 * peak) * (1 + r * (sown ? 0.17 : 0.26)),
        -0.012 * (1 - a * peak),
      )
    },
    {
      material: 'earth',
      kind: 'soil',
      hard: false,
      clods: sown ? { cell: 0.09, share: 0.28, radius: [0.004, 0.012] } : clods,
      swell: (x, z) => (sown ? 0.006 : 0.027) * ridge(x, z) + (sown ? 0.013 : 0.044) * (noise(x * 12, z * 9, 13) - 0.5),
    },
  )
}

function offset(x, z) {
  return Math.abs(x + 0.046 * Math.sin(z * 1.7) + 0.043 * (noise(x * 3, z * 3, 45) - 0.5)) - 0.69
}
function lanes(x, z, across) {
  if (Math.abs(across) > 0.314) return 0
  return 1 - smooth(0.067, 0.195 + 0.118 * noise(x * 2, z * 3, 87), Math.abs(across))
}
// Signed distance to the broad centre of the frozen track, shared by
// the bake, the supporting terrain and the loose fragments.
function iceMargin(x, z) {
  return (
    Math.abs(x + 0.052 * Math.sin(z * 1.73)) -
    0.39 +
    0.24 * (noise(x * 5, z * 5, 103) - 0.5) +
    0.086 * (noise(17 * x, 19 * z, 107) - 0.5)
  )
}
// Low drifts break up the snow beyond the broken ice margin.
function snowDrift(x, z) {
  const drift = noise(x * 2.7, z * 2.3, 210)
  const bump = noise(8 * x + 3 * z + drift, 8 * z - 3 * x, 211)
  return smooth(0.37, 0.84, 0.38 * drift + 0.62 * bump)
}
function trail(name, title) {
  const frozen = name === 'ruttedIce' || name === 'slush',
    track = name !== 'forestFloor',
    ice = name === 'ruttedIce'
  const surface = baked(
    name,
    title,
    0.011,
    (x, z) => {
      const fleck = noise(89 * x + 46 * z, 89 * z - 46 * x, 15),
        patch = noise(4 * x, 4 * z, 16)
      if (ice) {
        const d = iceMargin(x, z) + 0.043 * (fleck - 0.5)
        const dirt = noise(x * 22 + z * 13, z * 22 - x * 13, 219)
        const bank = smooth(-0.09, 0.07, d)
        const crumb = smooth(0.19, 0.89, 0.53 * fleck + 0.47 * dirt)
        const drift = snowDrift(x, z)
        const smear = noise(13 * x + 0.75 * patch, 4 * z + 2 * x, 214)
        const dirty =
          smooth(0.56, 0.81, 0.56 * smear + 0.25 * dirt + 0.19 * patch) *
          (1 - 0.69 * drift) *
          (1 - 0.87 * smooth(0.17, 0.61, d))
        const shade = 0.61 + 0.12 * patch + 0.14 * crumb + 0.14 * drift - 0.39 * dirty
        return { ...pigment(0xe9decd, shade, -0.01 * bank * crumb), coverage: 0.5 + 3 * d }
      }
      const across = offset(x, z)
      const rut = track ? lanes(x, z, across) : 0
      const scratch = track && !rut && !frozen ? 0 : noise(61 * across + patch * 0.85, 5 * z, 80)
      if (frozen) {
        const tread =
          rut *
          smooth(0.32, 0.68, patch) *
          smooth(0.19, 0.62, scratch) *
          smooth(
            0.08,
            0.71,
            Math.sin(z * 54 + Math.abs(across) * 39 + patch * 3 + fleck * 1.35 + (across > 0 ? 1.8 : 0)),
          )

        const c = cell(x + fleck * 0.006, z, 0.038)
        const rim = smooth(0.03, 0.13, Math.abs(across)) * (1 - smooth(0.16, 0.33, Math.abs(across)))
        const shard = smooth(0, 0.006, c.edge) * rim * c.h[1]
        const crust = clamp(0.24 + 0.54 * patch + 0.39 * fleck - 0.37 * rut + 0.19 * scratch)
        const snow = 0xe2dfd9
        const brightness = 0.24 + 0.49 * crust + 0.25 * shard + 0.27 * scratch - 0.12 * tread
        return pigment(snow, brightness, -0.003 * fleck - 0.006 * (rim - shard) - 0.002 * tread)
      }
      if (track) {
        const mark = clamp(rut + 0.38 * (patch - 0.5) + 0.19 * (fleck - 0.5))
        const sod = (1 - smooth(0.21, 0.64, mark)) * smooth(0.32, 0.68, patch)
        const earth = 0.76 + 0.59 * fleck + 0.22 * patch + 0.31 * (scratch - 0.5) * rut
        // Blend soil and grass coverage before the track bake is mipmapped.
        const cover = smooth(0.44, 0.98, sod)
        const base =
          (Math.round(128 - 28 * cover) << 16) | (Math.round(110 - 12 * cover) << 8) | Math.round(94 - 32 * cover)
        return pigment(base, earth * (1 - 0.18 * mark), -0.002 * fleck - 0.002 * scratch * rut)
      }
      // Changed the forest substrate to dark humus with occasional bark chips.
      const base = fleck > 0.89 && patch < 0.4 ? 0x967555 : patch > 0.62 ? 0x71533d : 0x4a372e
      return pigment(base, 0.33 + 0.36 * patch + 0.57 * fleck + 0.28 * scratch, -0.004 * fleck)
    },
    {
      material: frozen ? 'snow' : track ? 'mud' : 'leaves',
      hard: ice,
      clods: ice
        ? {
            cell: 0.031,
            shard: true,
            height: 0.71,
            sink: -0.22,
            share: 0.83,
            radius: [0.004, 0.055],
            broken: true,
            accept: (x, z) => {
              const d = iceMargin(x, z)
              return (
                Math.abs(x) > 0.21 &&
                d > -0.064 &&
                d < 0.77 &&
                noise(x * 6, z * 6, 105) > 0.18 + smooth(0.02, 0.43, d) * 0.38
              )
            },
            palette: [0xbab4aa, 0xb6aea1, 0xc5bfb3, 0xb6aea4],
          }
        : track && !frozen
          ? {
              soil: true,
              broken: true,
              cell: 0.043,
              share: 0.74,
              radius: [0.009, 0.046],
              height: 0.83,
              sink: -0.09,
              palette: [0x655545, 0x776451, 0x584d44, 0x796c61],
              accept: (x, z) => {
                const d = Math.abs(offset(x, z))
                return d > 0.096 && d < 0.28 && noise(6 * x, 9 * z, 109) > 0.31
              },
            }
          : undefined,
      finish: ice
        ? `
        // A signed margin keeps the packed bank continuous across coarse texels.
        float edge=bakedPixel.a-.5+.26*(grit.r-.5)+.12*(grit.g-.5);
        float bank=smoothstep(-.105,.075,edge);
        float chips=smoothstep(.1,.45,edge);
        vec2 below=p-.023*gV.xz;
        vec3 silt=gTex(below*.39,.39);
        // Refract two oblique scales through the unique snow and dirt field.
        vec2 shift=vec2(bakedPixel.r,stain.b);
        vec3 gritBed=gTex(mat2(.8,.6,-.6,.8)*below*5.91+.64*silt.gb+.46*shift,5.91);
        vec3 dust=gTex(mat2(.3846,-.9231,.9231,.3846)*below*11.37+.4*shift,11.37);
        float trapped=smoothstep(.58,.8,silt.r*.26+gritBed.b*.43+dust.g*.31+.17*bank-.045);
        vec3 under=mix(vec3(.31,.306,.287),vec3(.69,.7,.67),silt.g);
        under=mix(under,vec3(.185,.127,.074),trapped);
        vec2 q=below*48.;
        vec4 seed=hash4(ivec2(floor(q)),735u);
        float r=length(fract(q)-.5+.56*(seed.xy-.5));
        float bubble=gSeam(abs(r-.099*seed.z),.029)*step(.78,seed.w)*(1.-smoothstep(.002,.006,gFp));
        vec3 score=gTex(vec2(22.*p.x-1.42*p.y+.17*stain.r,.77*p.y),1.2);
        float scratch=smoothstep(.64,.86,score.g)*smoothstep(.46,.79,grit.b);
        vec3 ice=mix(under,vec3(.94,.95,.94),min(1.,.31*grit.b+.8*bubble+.39*scratch));
        vec3 snow=bakedPixel.rgb*bakedPixel.rgb*(.88+.1*dust.g);
        s.colour=mix(ice,snow,bank);
        s.rough=mix(.104+.17*scratch+.113*silt.b,.68,bank);
        s.slope=(grit.gb-.5)*(.084+.32*bank)+(silt.rb-.5)*.084;
        s.ao=1.-.17*bank*(1.-chips)-.1*bank*dust.r;
        s.depth=-.003*bank; s.lit=1.;
      `
        : frozen
          ? `
        // Changed slush to retain translucent grains over saturated fines.
        float melt=smoothstep(.29,.64,bakedPixel.a+.16*(grit.g-.5));
        float thawed=smoothstep(.45,.77,bakedPixel.a+.12*(stain.b-.5));
        vec3 fines=vec3(.083,.059,.044)*(.54+.83*grit.r);
        s.colour=mix(s.colour*mix(vec3(1.),vec3(.49,.65,.79),melt),fines,thawed);
        s.slope*=1.-.83*thawed;
        s.rough=mix(.78,.17,melt);
        s.pores*=1.-.75*melt;
      `
          : track
          ? `
        float side=abs(p.x+.046*sin(p.y*1.7))-.69;
        float lane=abs(side);
        // Slippage stretches runs of impressions. Individual blocks can
        // disappear under the loose fines already baked into the wheel bed.
        float along=p.y+.21*lane+.063*step(0.,side)+.026*sign(p.x)+.043*(stain.g-.5);
        vec4 block=hash4(ivec2(sign(p.x)*2.+sign(side),floor(along/.146)),107u);
        float smear=smoothstep(.35,.91,block.w);
        vec2 local=vec2(lane-.074,mod(along,.146)-.073)+.023*(block.xy-.5);
        local.y+=smear*(.025*(grit.r-.5)+.19*local.x);
        vec2 edge=abs(local)-vec2(.049+.009*block.x,.022+.016*smear);
        float sd=max(edge.x,edge.y)+.015*(grit.r-.5);
        float fill=smoothstep(.16,.29,bakedPixel.a+.07*(grit.b-.5));
        float retained=smoothstep(.18,.45,block.z)*(1.-.94*fill)
          *smoothstep(.21,.57,.53*grit.b+.47*stain.r)*(1.-.41*smear);
        float aa=.0015+gFp*.64+.008*smear;
        float lug=(1.-smoothstep(-aa,aa,sd))*retained;
        float lip=(1.-smoothstep(.001,.007+aa,abs(sd)))*retained;
        float dx=sign(side*p.x);
        vec2 wall=edge.x>edge.y?vec2(dx*sign(local.x),0.):vec2((.21+.19*smear)*dx,1.)*sign(local.y);
        float trough=1.-smoothstep(.078,.204,lane+.06*(grit.b-.5));
        s.depth-=.007*lug;
        s.slope-=wall*lip*.86;
        s.rough=mix(.95,.68+.23*grit.b,trough);
        s.colour*=(1.24+.58*(grit.r-.5)-.34*trough-.18*4.*trough*(1.-trough))*(1.-.26*lug+.22*lip);
        s.pores=.49;s.ao=mix(s.ao,1.,.58)*(1.-.21*lip*lug); s.lit=mix(s.lit,1.,.44);
      `
          : '',
      rough: ice ? 0.4 : frozen ? 0.69 : 0.96,
      swell(x, z) {
        if (ice) {
          const d = iceMargin(x, z)
          return (
            -0.014 +
            smooth(-0.094, 0.088, d) *
              (0.014 +
                0.018 * noise(x * 14, z * 14, 71) +
                smooth(0.03, 0.24, d) * 0.03 * snowDrift(x, z) +
                0.025 * (1 - smooth(0.03, 0.24, d)))
          )
        }
        const across = track ? offset(x, z) : 0
        const rut = track ? lanes(x, z, across) : 0
        const shoulder = 4 * rut * (1 - rut)
        if (track && !frozen) {
          if (!rut) return 0.014 * (noise(x * 11, z * 13, 15) - 0.5)
          const press = noise(x * 2, z * 1.5, 39)
          const rake = noise(across * 58, z * 4, 80)
          return clamp(
            0.014 * (noise(x * 11, z * 13, 15) - 0.5) * (1 - rut) +
              0.008 * (rake - 0.5) * rut +
              0.047 * shoulder * (0.38 + 0.73 * noise(x * 9, z * 10, 54) + 0.47 * noise(24 * x, 24 * z, 81)) -
              (0.032 + 0.013 * press) * rut,
            -0.049,
            0.049,
          )
        }
        return (
          0.012 * (noise(9 * x, 11 * z, 15) - 0.5) +
          0.009 -
          (0.036 + 0.016 * noise(2 * x, z, 39)) * rut +
          0.033 * shoulder * (0.49 + noise(11 * x, 14 * z, 54))
        )
      },
    },
  )
  if (ice) surface.coverage = true
  if (!frozen) surface.bakeLimit = track ? 970 : 800
  if (track && !frozen) {
    surface.blades = true
    surface.turf = (x, z) =>
      smooth(0.212, 0.34, Math.abs(offset(x, z))) *
      smooth(0.33, 0.69, noise(4 * x, 4 * z, 16) + 0.31 * noise(28 * x, 28 * z, 78))
  }
  return surface
}
function plate(x, z) {
  const u = x + 0.154 * noise(2.6 * x, 2.1 * z, 9) + 0.018 * noise(17 * x, 17 * z, 13)
  const v = z + 0.123 * noise(2.3 * x, 2.9 * z, 10) + 0.014 * noise(15 * x, 15 * z, 14)
  return cell(u, v, 0.247, 0.99)
}
// Secondary splits only cross the driest patches. Plate interiors stay flat.
function lipHeight(c) {
  return 0.011 * c.h[1] ** 2 * smooth(0.001, 0.008, c.edge) * (1 - smooth(0.007, 0.023, c.edge))
}
const clay = baked(
  'crackedClay',
  'Cracked clay',
  0.018,
  (x, z) => {
    const c = plate(x, z)
    const dryness = noise(x * 1.72, z * 1.54, 78)
    const dust = smooth(0.42, 0.82, noise(x * 3.1, z * 2.7, 85))
    let edge = c,
      width = 0.00045 + 0.0069 * smooth(0.21, 0.93, noise(x * 3, z * 4, 79)) ** 1.5
    if (dryness > 0.61) {
      const split = cell(x + 0.017 * noise(17 * x, 19 * z, 33), z + 0.009 * c.h[2], 0.109)
      if (split.edge < c.edge - 0.014) {
        edge = split
        width = 0.0022 * smooth(0.61, 0.8, dryness)
      }
    }
    // Opposite signs on adjacent plates keep even sub-texel fissures sharp.
    // Alpha holds the unsigned distance to reject false crossings at ridges.
    const d = clamp(edge.edge / 0.028)
    const signed = 128 + Math.round((edge.h[3] > edge.runner[3] ? 127 : -127) * d)
    const tone = Math.round(155 + 37 * c.h[2] + 38 * noise(0.51 * x, 0.46 * z, 83))
    const depth = (1 - smooth(0.25 * width, width + 0.0001, edge.edge)) * (1 - 0.79 * dust)
    return { ...pigment((signed << 16) | (Math.round(width * 32000) << 8) | tone, 1, -0.015 * depth), coverage: d }
  },
  {
    material: 'earth',
    finish: `
    float aa=clamp(.65*gFp,.00045,.009);
    float d=max(abs(bakedPixel.r-.502)*.0562,.028*bakedPixel.a-.0033);
    float width=.00797*bakedPixel.g;
    float gate=1.-smoothstep(.007,.013+aa,.028*bakedPixel.a);
    float dust=smoothstep(.39,.69,gTex(p*.44,.44).b);
    float e=d-width+.0012*(grit.b-.5);
    float seam=(1.-smoothstep(-aa,aa,e))*gate*smoothstep(0.,aa,width);
    float lip=(1.-smoothstep(.0008,.004+aa,abs(e-.001)))*gate*smoothstep(0.,.002,width);
    float openSeam=seam*(1.-.78*dust);
    s.depth=-.015*openSeam;
    s.ao=1.-.37*openSeam;
    s.lit=1.-.18*openSeam;
    s.colour=vec3(.343,.236,.153)*bakedPixel.b*(1.-.47*openSeam+.24*lip);
    s.slope=-bakedSlope*1.52*lip*(1.-.74*dust);
    ${shrinkage}
    `,
    swell(x, z) {
      const c = plate(x, z)
      return lipHeight(c) - 0.008 * (1 - smooth(0.0, 0.005, c.edge))
    },
  },
)
clay.coverage = true
clay.clods = {
  cell: .054, radius: [.004, .056], height: .32, soil: true, share: .87, broken: true, angular: true,
  palette: [0xad8469, 0x976548, 0x744b37], accept: (x, z) => stripping(x, z) > .21
}
clay.dress = (...args) => flakes(...args, undefined, true)
const clayDepth = clay.depth
clay.depth = (x, z) => Math.min(clayDepth(x, z), -.018 * fissure(x, z))
export const country = [
  ...rubble.map(stones),
  volcanic,
  trail('forestFloor', 'Forest floor'),
  trail('forestTrack', 'Forest track'),
  field(false),
  field(true),
  clay,
  trail('slush', 'Slush'),
  trail('ruttedIce', 'Rutted ice'),
]
