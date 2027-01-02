// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to share the aggregate sampler and corner settlement with field concrete.
import { flagDebris } from './flag-debris.js'
import { flagSites } from './flag-sites.js'
import { seamMoss, concreteFinish, polishedFinish, washedFinish, cornerFault, slabLevel } from './cast.js'
import { courseCoverage, keyWeather, firedEnds } from './firing.js'
import { baked, cell, joint, pick, pigment } from './bake.js'
import { hash4 } from '../hash.js'
import { swellNoise as noise, smooth } from './base.js'

// Shared course boundaries with independent end cuts, inset and chipped corners.
function block(x, z) {
  const row =
    (z + 0.095 * noise(x * 2.7, z * 2.3, 61) + 0.029 * noise(x * 9, z * 6, 64) + 0.009 * noise(53 * x, 53 * z, 63)) /
    0.126
  const j = Math.floor(row),
    v = row - j - 0.5
  const col =
    (x + 0.071 * noise(5 * x, 6 * z, 37) + 0.009 * noise(x * 72, z * 72, 62)) / 0.148 +
    hash4(j, 0, 73)[0] +
    v * 0.43 * Math.sin(j * 17.1 + x * 5)
  const i = Math.floor(col),
    u = col - i - 0.5,
    h = hash4(i, j, 74)
  const a = 0.166 * (0.5 - Math.abs(u)),
    b = 0.139 * (0.5 - Math.abs(v))
  const bevel = 0.014 + 0.031 * h[2]
  // Only split a wide block through its middle, away from a bevel.
  const cut = h[3] > 0.89 && h[0] < 0.55 && bevel < 0.032 ? 0.135 * Math.abs(u + (h[2] > 0.5 ? 0.41 : -0.41) * v) : 1
  const edge = Math.min(a, b, (a + b - bevel) * 0.74, cut) - 0.016 * h[0] ** 3
  return { edge, h, r: Math.hypot(u, v) }
}
function flags(wild) {
  const depth = wild ? 0.029 : 0.014
  const flag = wild ? block : (x, z) => cell(1.31 * x + 0.44 * z, z, 0.294, 0.99)
  const palette = wild
    ? [0xb0aaa3, 0xbeb9b1, 0xac9f98, 0x939698, 0xa59c92, 0x93918f]
    : [0x70716f, 0x897f79, 0x8e8982, 0xa59989, 0x686967]
  function stone(x, z) {
    const c = flag(x, z)
    const face = noise(21 * x + 9 * z, 21 * z - 9 * x, 66)
    const gain = 0.62 + 0.24 * c.h[3] + 0.5 * face
    if (!wild) return joint(pick(palette, c.h[2]), gain, c.edge, 0.006, depth, 0xaaa18c)
    const crown = smooth(0.001, 0.012, c.edge)
    const split = Math.abs(face - 0.51)
    return pigment(
      c.edge < 0.004 ? 0xa18e71 : pick(palette, c.h[1]),
      gain * (0.65 + 0.35 * crown),
      -depth * (1 - crown) - crown * (0.009 * c.r * c.r + 0.004 * split),
    )
  }
  if (!wild) return {
    name: 'polygonSlabs', title: 'Polygonal slabs', family: 'paved', relief: depth,
    step: {material:'stone', kind:'stone', hard:true},
    depth: (x,z) => stone(x,z).depth,
    dress: (size,centre,at) => flagDebris(size,centre,at,flag),
    swell(x,z) {
      const c=flag(x,z)
      return (c.h[3]-0.5)*0.012 - 0.016*(1-smooth(0,0.019,c.edge))
    },
    glsl: `void polygonSlabsSurface(vec2 p,inout Surface s){
      ${flagSites('vec2(1.31*p.x+.44*p.y,p.y)/.294',0.99)}
      vec3 grain=gTex(p*2.7,2.7), variation=gTex(p*.26,.26);
      vec4 chip=textureGrad(gMineral,p*4.,gDx*4.,gDy*4.);
      float joint=(second-first)*.147;
      float width=.004+.003*(grain.b-.5);
      float aa=max(.002,.5*gFp);
      float face=1.-clamp((width-joint+aa)/(2.*aa),0.,1.)+clamp((-width-joint+aa)/(2.*aa),0.,1.);
      vec3 base=mix(vec3(.16,.154,.146),vec3(.397,.333,.295),flag.z);
      s.colour=mix(vec3(.073,.051,.035),base,face)*(.16+.51*variation.r+.45*grain.g+.69*chip.r);
      s.depth=-.014*(1.-face);
      s.slope=(delta-nextDelta)*.49*(1.-smoothstep(.002,.011,joint))*(1.-smoothstep(.007,.03,gFp))
        +(grain.gb-.5)*.24+(chip.gb-.5)*.31;
      s.ao=.51+.49*face;
      s.rough=.89;
      float mossDistance=joint*mix(.32,1.34,smoothstep(.35,.68,variation.b+.31*(grain.r-.5)));
      float proud=face*.65;
      ${seamMoss}
    }`
  }
  return baked('wildCobbles', 'Wild cobbles', depth, stone, {
    finish: `
      float jointMask=smoothstep(.19,.62,bakedPixel.a+.31*(grit.g-.5));
      s.colour*=.96+.34*(stain.r-.5);
      s.colour=mix(s.colour,vec3(.255,.207,.142)*(.44+grit.r),jointMask*.8);
      s.ao=mix(1.,.74,jointMask);
      s.slope*=.78;
    `,
    pitch: 0.004,
    swell(x, z) {
      const c = flag(x, z)
      return (c.h[3] - 0.5) * 0.012 - 0.016 * (1 - smooth(0, 0.042, c.edge))
    },
  })
}
// Shared displacement for both sides of each interlock, in metres.
export function keyOffset(x,z) {
  return [.007*Math.sin(3.1*z+1.6*x)+.0023*Math.sin(14*z-4*x),
          .006*Math.sin(3.9*x-2*z)+.002*Math.sin(17*x+8*z)]
}

function course(name, title, w, d, depth, base, { lock = false, road = false, aggregate = false } = {}) {
  function tile(x, z) {
    if(name==='clinker'){
      // Alternate pairs of stretchers across square modules. Swap the
      // local axes only, keeping the module address stable for firing.
      const i=Math.floor(x/w),j=Math.floor(z/w)
      const u=x-i*w,v=z-j*w, turn=(i+j)&1
      const across=turn ? u : v, half=Math.floor(across/d)
      return {u:(turn ? v : u)-w/2,v:across-half*d-d/2,h:hash4(i,2*j+half,55)}
    }
    if (road) x += w * 0.5
    if (lock) {
      const [dx,dz]=keyOffset(x,z)
      x+=dx
      z+=dz+.012*Math.tanh(3*Math.sin((x*2*Math.PI)/w))
    }
    const j = Math.floor(z / d),
      v = z - j * d - d / 2
    const key = lock ? 0.022 * (1 - smooth(0.015, 0.034, Math.abs(v))) : 0
    const u = x + (road || aggregate || lock ? 0 : (j & 1) * w * 0.5) + key,
      i = Math.floor(u / w)
    return { u: u - i * w - w / 2, v, h: hash4(i, j, 55) }
  }
  const surface = baked(
    name,
    title,
    depth,
    (x, z) => {
      const t = tile(x, z),
        edge = Math.min(w / 2 - Math.abs(t.u), d / 2 - Math.abs(t.v))
      if (aggregate) return joint(base, 0.87 + 0.23 * t.h[0], edge, 0.008, depth)
      const grit = noise(x * 143 + z * 79, z * 143 - x * 79, 98)
      const stain = noise(x * 4, z * 4, 99)
      const gain = (0.61 + 0.28 * t.h[0] + 0.43 * grit) * (0.71 + 0.53 * stain)
      if (road) {
        if(t.h[0]>.52){
          const split=Math.abs(cornerFault(t,w,d)+.037*(grit-.5)+.011*Math.sin(61*t.v))
          if(split<.024) {
            const lip=smooth(.002,.021,split)
            return pigment(grit<.46 ? 0x746456 : base,gain*(.29+.71*lip),-.016*(1-lip))
          }
        }
        const du = Math.abs(t.u) - w * 0.37,
          dv = Math.abs(t.v) - d * 0.39
        const socket = Math.max(Math.abs(du) - 0.033, Math.abs(dv) - 0.047) + 0.031 * (grit - 0.5)
        if (socket < 0.006) {
          // Soil and aggregate collect in individual lifting sockets.
          const pocket = hash4(
            Math.floor((x + w * 0.5) / w),
            Math.floor(z / d),
            (t.u < 0 ? 61 : 63) + (t.v < 0 ? 5 : 0),
          )
          const opening = (1 - smooth(-0.007, 0.006, socket)) * (0.21 + 0.79 * pocket[0])
          return pigment(pocket[1] > 0.6 ? 0x9b9886 : base, gain * (1 - 0.82 * opening), socket < 0 ? -0.02 : 0)
        }
        const gap = 0.012 + 0.025 * noise(x * 1.1, z * 1.4, 102) + 0.006 * grit
        return joint(grit > 0.78 ? 0xc1beb6 : base, gain, edge, gap, depth)
      }
      if (name === 'clinker') {
        const firing = noise(x*1.21,z*1.63,432)
        return pigment(base, gain*(.79+.41*firing), depth * (smooth(0.00112, 0.004, edge) - 1))
      }
      return pigment(base, gain, depth * (smooth(0.00252, 0.009, edge + 0.003 * (grit - 0.5)) - 1))
    },
    {
      // The pigment can be coarsely sampled. Keep narrow end joints continuous
      // even across a 12 m sheet by measuring them in the course frame.
      finish:
        road || aggregate
          ? ''
          : `
        vec2 pitch=vec2(${w},${d});
        ${lock ? `
        vec2 key=p+vec2(.007*sin(3.1*p.y+1.6*p.x)+.0023*sin(14.*p.y-4.*p.x),
          .006*sin(3.9*p.x-2.*p.y)+.002*sin(17.*p.x+8.*p.y));
        float rowZ=key.y+.012*tanh(3.*sin(key.x*31.4159265));
        float v=mod(rowZ,pitch.y)-.5*pitch.y;
        float columnX=key.x+.022*(1.-smoothstep(.015,.034,abs(v)));
        vec2 offset=vec2(mod(columnX,pitch.x)-.5*pitch.x,v);
        ` : `
        vec2 bayId=floor(p/pitch.x);
        bool turn=mod(bayId.x+bayId.y,2.)>0.;
        vec2 local=p-bayId*pitch.x;
        if(turn) local=local.yx;
        float columnX=bayId.x*pitch.x+local.x;
        float rowZ=bayId.y*pitch.x+local.y;
        vec2 offset=vec2(local.x,mod(local.y,pitch.y))-.5*pitch;
        `}
        vec2 edge=.5*pitch-abs(offset);
        ${lock ? '' : `
        vec4 cut=hash4(ivec2(floor(vec2(columnX,rowZ)/pitch)),918u);
        vec3 fracture=gTex(p*8.46,8.46);
        float flaw=max(0.,fracture.r+.29*(grit.b-.5)-.49);
        float bite=flaw*flaw*.036*smoothstep(.22,.91,cut.b);
        float corner=1.-smoothstep(.0,.015,edge.x+edge.y);
        edge-=vec2(bite+corner*(.002+.004*cut.g));
        `}
        float width=${lock ? '.009' : '.004'};
        float distanceToJoint=min(edge.x,edge.y)+.0016*(grit.g-.5);
        float keySpread=${lock ? ".011*smoothstep(.002,.036,gFp)" : "0."};
        ${lock ? courseCoverage : courseCoverage.replace('foot.x+=keySpread;', 'if(turn) foot=foot.yx;')}
        s.depth=${depth}*(face-1.);
        s.colour=mix(vec3(.094,.087,.078)*(.65+.7*grit.b),s.colour,face);
        s.slope=(grit.rb-.5)*.24+side*2.7*(1.-smoothstep(.004,.023,gFp));
        s.ao=.48+.52*face;
        s.lit=.76+.24*face;
        ${lock ? keyWeather : firedEnds+'\n        if(turn) s.slope=s.slope.yx;'}
        ${lock ? `
        float mossDistance=distanceToJoint*mix(.57,3.8,smoothstep(.34,.66,stain.r+.19*(fleck.b-.5)));
        float proud=face*(1.17+.28*fleck.g);
        ${seamMoss}` : ''}
      `,
      pitch: aggregate ? 0.009 : road ? 0.005 : 0.0025,
      swell(x, z) {
        return slabLevel(tile(x, z), w, d, road)
      },
    },
  )
  if (aggregate) {
    delete surface.paint
    surface.chunks = []
    surface.pars = 'uniform sampler2D gWashed;'
    surface.glsl = `
    void aggregateSurface(vec2 p,inout Surface s){
      vec2 edge=.25-abs(mod(p,.5)-.25);
      vec3 variation=gTex(p*.21,.21);
#ifdef WASHED_MOSS
      // Local spalls widen one side of the seam while mortar survives
      // along intact lengths. Filter with the same footprint as the gap.
      vec3 spall=gTex(p*2.7+.17*variation.gb,2.7);
      edge=max(vec2(0.),edge+(.0038*variation.rb+.005*spall.rg-.0044));
#endif
      // Average each narrow joint across its projected pixel width.
      vec2 aa=max(vec2(.0025),.55*(abs(gDx)+abs(gDy)));
      vec2 gap=clamp((.0045-edge+.002*(.5-variation.g)+aa)/(2.*aa),0.,1.)
              -clamp((-.0045-edge+.002*(variation.g-.5)+aa)/(2.*aa),0.,1.);
      float face=(1.-gap.x)*(1.-gap.y);
      vec2 uv=p*2.5+.052*variation.rb;
      vec4 chip=textureGrad(gWashed,uv,gDx*2.5,gDy*2.5);
#if defined(WASHED_MOSS) && LEVEL > 1
      traceChips(gWashed,uv,face,chip);
#endif
      float exposed=smoothstep(0.,.21,chip.a)*face;
      vec3 stone=vec3(chip.r*chip.r)*mix(vec3(.81,.93,1.),vec3(1.14,1.,.79),smoothstep(.2,.62,chip.r));
      s.colour=mix(vec3(.065,.055,.039),mix(vec3(.26,.26,.24),stone,exposed),face)*(.68+1.04*variation.r);
      s.depth=-.012*(1.-face)-.003*face*(1.-chip.a);
      s.slope=(chip.gb-.502)*1.76*face;
      s.ao=.36+.39*face+.25*exposed;
      s.rough=.96-.23*exposed;
      ${washedFinish}
      // Water carried out of the joints collects in low mortar pockets.
      // Let the same colony appear between stones beyond the original seam.
      float basin=1.-smoothstep(.07,.61,chip.a);
      float runoff=smoothstep(.35,.68,variation.g+.22*(variation.r-.5));
      float mossDistance=min(edge.x,edge.y)*mix(3.1,.29,runoff);
      mossDistance+=.039*(variation.b-.43)+.019*(chip.a-.36);
      mossDistance*=1.-.78*basin*runoff;
      float proud=exposed*(.49+.94*chip.a);
      ${seamMoss}
      float toe=mat*basin;
      s.depth+=.0018*toe;
      s.ao*=1.-.26*toe;
      s.slope+=.69*toe*(chip.gb-.5);
    }`
  }
  return surface
}
// A squared-distance margin has straight bisectors, even well inside the
// cell. Clip a second pair of asymmetric planes to break up parallel edges.
function marble(x, z) {
  const c = cell(x + 0.26 * z, z, 0.115, 0.96)
  const [a, b, h, t] = c.h
  const cut = Math.max(Math.abs(c.u + 0.63 * c.v) - 0.28 - 0.46 * h, Math.abs(c.v - 0.36 * c.u) - 0.27 - 0.44 * a)
  const margin = Math.min((c.margin - 0.054 - 0.105 * h) * 0.55, -cut)
  const flake = margin > 0
  if (margin < -0.093) {
    const small = cell(x - 0.3 * z, z, 0.029)
    const inset = Math.min(small.margin-.17, .54-Math.abs(small.u-.51*small.v))
    const gain = .78+.45*small.h[1]
    if (small.h[0]>.46 && inset>-.08) {
      return {rgb: pick([0x685954,0xc3b9ab,0x897d72],small.h[2]),
        gain,depth:0,coverage:smooth(-.08,.12,inset)}
    }
    const fleck=cell(z+.51*x,x,.011)
    return {rgb: fleck.h[1]>.61 ? 0x67605a : 0xbeb3a4,gain,depth:-.00004,
      coverage:fleck.h[0]>.52 ? smooth(.11,.38,fleck.margin) : 0}
  }
  const vein = Math.abs(c.u * (0.62 + a) + c.v * (b - 0.5) + 0.088 * noise(55 * x, 55 * z, 187))
  const rgb = pick([0x5d5653, 0x897d72, 0xc3b9ab, 0xaca498, 0x847b76, 0xb6aea7], t)
  return {
    rgb,
    gain: (0.73 + 0.33 * noise(x * 31, z * 31, 146)) * (1 + 0.43 * (1 - smooth(0.006, 0.036, vein))),
    depth: flake ? 0 : -0.00004,
    coverage: 0.5 + margin * 4.8,
  }
}
function terrazzo(large) {
  const surface = baked(
    large ? 'largeTerrazzo' : 'terrazzo',
    large ? 'Large chip terrazzo' : 'Fine terrazzo',
    0.0005,
    large
      ? marble
      : (x, z) => {
          const c = cell(1.24 * x + 0.31 * z, z, 0.006, 0.99)
          const flake = c.edge > 0.0006 && c.r < 0.3 + 0.49 * c.h[2]
          return pigment(
            flake ? pick([0x847b70, 0xb8ab94, 0x6e6257, 0xbcae9c, 0xaea492], c.h[3]) : 0xbdb2a4,
            0.81 + 0.35 * noise(x * 258, z * 258, 142),
            flake ? 0 : -0.00009,
          )
        },
    {
      rough: large ? 0.21 : 0.58,
      pitch: large ? 0.003 : 0.0015,
      finish: large
        ? `
      // Resolve smaller mineral inclusions down to the binder. Fines
      // collect on the paste side of each aggregate boundary.
      vec4 fines=textureGrad(gMineral,p*3.86,gDx*3.86,gDy*3.86);
      float boundary=bakedPixel.a+.14*(fines.b-.5);
      float face=smoothstep(.35,.65,boundary);
      float rind=1.-smoothstep(.0,.21,abs(boundary-.49));
      float gritStone=smoothstep(.56,.68,fines.r+.21*(grit.g-.5));
      vec3 cement=mix(vec3(.387,.35,.305),vec3(.113,.097,.082),gritStone);
      cement*=.41+1.23*fines.r;
      vec3 marble=bakedPixel.rgb*bakedPixel.rgb*(.64+.53*grit.b);
      float vein=abs(gTex(p*.64+.024*grit.rg,.64).g-.45);
      marble*=.83+.24*smoothstep(.0,.046,vein);
      marble=mix(marble,vec3(.44,.399,.362),.19);
      s.colour=mix(cement,marble,face)+vec3(.074,.067,.054)*rind;
      s.depth=-.00004*(1.-face);
      s.lit=1.; s.ao=.99;
      s.slope=(grit.gb-.5)*.032;
      s.slope+=(1.-face)*.132*(fines.gb-.5);
      s.rough=.17+.08*grit.b+.16*(1.-face)+.084*rind;
    `
        : polishedFinish,
    },
  )
  if (large) {
    surface.bakeLimit = 1536
    surface.coverage = true
  }
  return surface
}
// Two signed distances survive linear filtering even when a fracture
// crosses between texels. The fork starts on the main line and tapers out.
function asphaltPaint(x, z) {
  const column = Math.floor(x / 1.53 + 0.68)
  const origin = column * 1.53 - 0.29
  const wander =
    0.29 * (noise(column, z * 1.8, 334) - 0.5) +
    0.085 * (noise(column, z * 8, 335) - 0.5) +
    0.025 * (noise(column, z * 34, 336) - 0.5)
  const main = x - origin - wander
  const row = Math.floor(z / 1.23 + 0.46)
  const t = z - 1.23 * row
  const side = hash4(column, row, 242)[0] > 0.5 ? 1 : -1
  const fork = t - side * main * 0.64 - 0.034 * (noise(x * 28, z * 3, 312) - 0.5)
  const reach = side * main
  const branch = reach < 0 || reach > 0.38 ? 0 : 1 - smooth(0.16, 0.38, reach)
  const repair = Math.max(Math.abs(x - 0.36) - 0.325, Math.abs(z - 0.16) - 0.51) < 0
  const opening = Math.max(
    1 - smooth(0.0008, 0.0032, Math.abs(main)),
    branch * (1 - smooth(0.0005, 0.002, Math.abs(fork))),
  )
  const byte = (v) => Math.round(Math.max(0, Math.min(255, 128 + v * 3100)))
  return {
    rgb: (byte(column & 1 ? -main : main) << 16) | (byte(row & 1 ? -fork : fork) << 8) | Math.round(branch * 255),
    gain: 1,
    depth: repair ? 0 : -0.007 * opening,
  }
}
function fractured(road) {
  return baked(
    road ? 'roadAsphalt' : 'oldConcrete',
    road ? 'Repaired asphalt' : 'Stained concrete',
    0.007,
    (x, z) => {
      if (road) return asphaltPaint(x, z)
      const stain = noise(x * 1.6, z * 1.6, 94),
        grit = noise(x * 44, z * 44, 95)
      const c = cell(x + 0.08 * noise(x * 7, z * 7, 87) + 0.015 * grit, z + 0.06 * noise(x * 9, z * 9, 88), 0.68)
      const speck = noise(34 * x + 21 * z, 34 * z - 21 * x, 108)
      const streak = noise(x * 18, z * 2.6, 109)
      const base = speck < 0.11 ? 0x666054 : 0xa3a5a4
      const gain = (0.38 + stain * 0.68 + streak * 0.34) * (0.78 + 0.42 * speck)
      return joint(base, gain, stain < 0.39 ? 1 : c.edge, 0.0027, 0.007, 0x413b36)
    },
    {
      // Individual pours rock on their bed. Let both edges settle at
      // the same cut with independent tilt and a crumbling shoulder.
      swell: road ? undefined : (x,z) => {
        const u=(x+.122)/1.48, v=(z-.077)/2.38
        const i=Math.floor(u), j=Math.floor(v)
        const a=u-i-.5, b=v-j-.5
        const [tilt,drop,roll,wear]=hash4(i,j,630)
        const edge=Math.min((.5-Math.abs(a))*1.48,(.5-Math.abs(b))*2.38)
        const lip=1-smooth(.002,.054,edge)
        return .012*((tilt-.5)*a+(roll-.5)*b-drop)
          -.013*lip*wear*noise(13*x,13*z,117)
      },
      material: road ? 'asphalt' : 'stone',
      pitch: 0.003,
      finish: road
        ? `
        float cut=max(abs(p.x-.36)-.325,abs(p.y-.16)-.51);
        vec2 dist=abs(bakedPixel.rg-vec2(128./255.))*.08226;
        float crack=max(1.-smoothstep(.001,.0035+gFp,dist.r),bakedPixel.b*(1.-smoothstep(.0007,.002+gFp,dist.g)))*step(0.,cut);
        s.colour=mix(vec3(.069,.065,.063),vec3(.148,.141,.129),step(0.,cut))*(.84+.32*grit.b);
        s.colour*=1.-.79*crack;
        s.depth=-.007*crack;
        s.lit=1.;s.ao=1.-.39*crack;
        s.slope=(grit.gb-.5)*.24;
        float seal=1.-smoothstep(.004,.007+gFp,abs(cut));
        s.colour=mix(s.colour,vec3(.023,.021,.019),seal);
        s.rough=mix(.88,.49,seal);
        float width=abs(p.x+.16);
        vec3 chips=gTex(mat2(.8,.6,-.6,.8)*p*6.37,6.37);
        float gritLoss=textureGrad(gMineral,p*3.,gDx*3.,gDy*3.).r;
        float wear=.19*(1.-smoothstep(.002,.021,width))+.21*smoothstep(.04,.077,width);
        float paint=smoothstep(.464,.53,gritLoss*.24+.58*chips.r+.32*grit.b-wear-.19*crack);
        paint*=1.-smoothstep(.073,.075+gFp,width+.006*(chips.g-.5));
        paint*=smoothstep(-.54,-.48,cos(p.y*2.7));
        s.colour=mix(s.colour,vec3(.74,.725,.68)*(.67+.56*chips.b),paint);
        s.slope*=1.-paint*.49;
      `
        : `
        float bloom=smoothstep(.43,.75,stain.r*.56+grit.r*.44);
        ${concreteFinish}
        s.colour*=mix(vec3(1.),vec3(.51,.52,.43),bloom);
      `,
    },
  )
}
export const masonry = [
  flags(true),
  course('aggregate', 'Exposed aggregate', 0.5, 0.5, 0.012, 0xa1998b, { aggregate: true }),
  fractured(false),
  course('roadSlabs', 'Settled road slabs', 1.24, 1.65, 0.026, 0xa4a4a0, { road: true }),
  course('pavers', 'Interlocking pavers', 0.2, 0.105, 0.011, 0x77756f, { lock: true }),
  course('clinker', 'Fired clinker', 0.21, 0.105, 0.008, 0x976956),
  flags(false),
  terrazzo(false),
  terrazzo(true),
  fractured(true),
]
