// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { slipFront } from './earth-slip.js'
import { debris, fragmentFinish } from './earth-debris.js'
import { hash4 } from '../hash.js'
import { baked, cell, pigment } from './bake.js'
import { smooth, swellNoise as noise } from './base.js'

const { abs, sin, floor, exp } = Math
const earth = { kind: 'earth', material: 'earth', hard: false }
const mud = { kind: 'mud', material: 'mud', hard: false }
const chips = {
  cell: .097,
  share: .58,
  radius: [.004, .043],
  angular: true,
  broken: true,
  palette: [0x8c7965, 0x736356, 0x968474, 0x65594f]
}

// Follow a parcel backwards through a laterally varying current. Converging
// paths scour the fines. Slow pockets retain the lighter fraction.
function stream(x, z) {
  return x + .74 * sin(z * .64) + .5 * sin(x * .57 + z * .38)
}

// Inside bends accumulate a tongue of sand. Reverse the active bank
// with curvature and widen the tongue downstream of each bend.
function pointBar(x, z) {
  const centre = stream(x, z)
  const turn = stream(x, z + 1.4) + stream(x, z - 1.4) - 2 * centre
  const side = Math.tanh(5 * turn)
  const spread = smooth(-6, 1, z)
  const axis = centre + side * (.25 + .48 * spread) + .13 * sin(1.71 * z + x)
  return exp(-axis * axis * (6 + 13 * abs(side))) * (.17 + .83 * abs(side))
}

// Flow splits around a stranded tongue then rejoins below its tip.
export function distributary(x, z) {
  const branch = smooth(-5, -1.2, z) * (1 - smooth(1.74, 4.1, z))
  const offset = stream(x, z) + .21 * sin(z * 1.71 + x)
  return Math.min(abs(offset + branch * (.84 + .26 * sin(2 * z))),
    abs(offset - branch * (.57 + .21 * sin(1.3 * z))))
}

export function floodplain(x, z) {
  const d = abs(stream(x, z)) + .29 * (noise(3 * x, 2 * z, 773) - .5)
  // At the foot of the slope the unconfined current spreads and
  // divides around bars left by earlier pulses.
  const fan = smooth(-6, 1, z)
  const width = 1 + .83 * fan
  const lag = pointBar(x, z)
  const cut = 1 - smooth(.09, .49, distributary(x, z))
  return smooth(.39 * width, 1.46 * width, d) * (.11 + .23 * noise(.51 * x, .72 * z, 774))
    - .081 * cut + .027 * noise(4 * x, .83 * z, 775) - .036 * wash(x, z) + .089 * fan * lag * (.38 + noise(x * 2.4, z, 1245))
}

function wash(x, z) {
  const channel = stream(x, z)
  const active = .09 + .91 * (1 - smooth(.36, 1.42, abs(channel)))
  let a = channel + .32 * (noise(x * 1.52, z * 1.71, 772) - .5),
    b = a + .025
  for (let i = 0; i < 5; i++) {
    a -= .042 * (noise(a * 5 + z * .55, z * 2, 771) - .5)
    b -= .042 * (noise(b * 5 + z * .55, z * 2, 771) - .5)
    z -= .075
  }
  return active * smooth(.013, .039, b - a)
}
const siltBed = baked('washedSilt', 'Washed silt', .012, (x, z) => {
  const speed = wash(x, z)
  return pigment(0xb39f86, 1 - .18 * speed, -.004 * speed)
}, {
  ...mud,
  rough: .64,
  swell: (x, z) => .036 * (noise(x * 1.6, z * .53, 776) - .5) - .008 * wash(x, z),
  clods: {
    ...chips,
    angular: false,
    sink: -.21,
    height: .87,
    cell: .057,
    radius: [.003, .051],
    share: .87,
    accept: (x, z) => wash(x, z) > .26 && noise(5 * x, 2 * z, 777) > .42
  },
  finish: `
    vec2 q=vec2(p.x*1.5+.11*stain.r+.038*gTex(p*.19,.19).g,p.y*.065);
    float flow=gTex(q,1.5).g;
    s.colour=mix(s.colour,vec3(.23,.184,.128),smoothstep(.42,.71,flow*.55+bakedPixel.a));
    s.colour*=1.+.62*(flow-.5)*smoothstep(.01,.17,bakedPixel.a);
    // Transport streaks along the meander. Broken laminae collect at
    // the boundary between the slow apron and the current.
    float crossFlow=p.x+.74*sin(p.y*.64)+.5*sin(p.x*.57+p.y*.38);
    float fan=smoothstep(-6.,1.,p.y);
    float strand=(crossFlow+.21*sin(1.71*p.y+p.x)+.067*(stain.b-.5)+.011*(grit.r-.5))/(1.+.83*fan);
    float turn=1.48*sin(p.y*.64)*(cos(.896)-1.)+sin(p.x*.57+p.y*.38)*(cos(.532)-1.);
    float lag=abs(crossFlow+tanh(5.*turn)*(.25+.48*fan)+.13*sin(1.71*p.y+p.x)+.13*(stain.b-.5));
    float bed=(1.-smoothstep(.013,.18,lag))*(.48+.52*grit.b);
    vec3 streak=gTex(vec2(strand*.78,p.y*.081)+.037*stain.rb,.78);
    float braid=sin(29.*strand+1.3*sin(p.y*1.6)+3.6*stain.b+2.7*streak.g);
    s.colour=mix(s.colour,vec3(.44,.314,.174)*(.79+.49*grit.g),bed);
    s.colour*=1.-.28*smoothstep(.35,.68,streak.r)*exp(-4.*braid*braid)*(1.-smoothstep(.56,1.14,abs(strand)));
    float branch=smoothstep(-5.,-1.2,p.y)*(1.-smoothstep(1.74,4.1,p.y));
    float off=crossFlow+.21*sin(1.71*p.y+p.x);
    float path=min(abs(off+branch*(.84+.26*sin(2.*p.y))),abs(off-branch*(.57+.21*sin(1.3*p.y))));
    float sorted=1.-smoothstep(.17,.61,path);
    float strandline=path+.048*(grit.b-.5)+.086*(stain.r-.5);
    float ledge=exp(-92.*(strandline-.28)*(strandline-.28));
    s.colour=mix(s.colour,vec3(.39,.282,.148)*(.61+.76*streak.g),ledge*.87);
    s.ao*=1.-.28*sorted;
    s.slope.x+=ledge*(streak.r-.5);
    vec3 silk=gTex(vec2(strand*.68,p.y*.038),.68);
    float seam=sin(173.*strand+3.*silk.g);
    float load=sorted*(1.-smoothstep(.006,.036,gFp));
    float slip=sorted*smoothstep(.15,.83,streak.g+.31*(silk.r-.5))*(1.-bed);
    s.colour=mix(s.colour,vec3(.17,.142,.112)*(.62+.93*silk.b),slip);
    s.rough=mix(s.rough,.34,slip);
    s.colour*=1.+load*(.75*(silk.r-.5)+.16*seam);
    s.slope.x+=load*(.49*(silk.b-.5)+.13*seam);
    s.pores=.93;
    ${fragmentFinish}
    if(gState.x<0.) s.colour*=vec3(.69,.73,.81);
  `
})

// The inner bank of a bend traps bed load as the current slows.
export const washedSilt = {
  ...siltBed,
  dress: debris((x, z) => {
    const channel = stream(x, z)
    const bend = stream(x, z + 1) + stream(x, z - 1) - 2 * channel
    const inside = smooth(-.12, .17, -channel * bend)
    const margin = abs(channel) + .27 * (noise(x * 3, z * 2, 1140) - .5)
    const bar = smooth(.34, .68, margin) * (1 - smooth(.81, 1.49, margin))
    return bar * (.21 + .74 * inside) + .13 * smooth(.48, .87, noise(x, z, 1141))
  }, false, true, (x, z) => {
    return .59 * pointBar(x, z) + .86 * exp(-111 * (distributary(x, z) - .29) ** 2)
  })
}

export function basin(x, z) {
  const draw = noise(x * .45, z * .45, 818)
  // A feeder supplies the main hollow. Sheltered margins retain oxide.
  const feeder = abs(x + .52 * sin(1.7 * z) + .21 * sin(3.2 * z))
  const local = Math.min(Math.hypot(x * .78, z * .53), .13 + .62 * feeder + .22 * smooth(1.5, 6, abs(z)))
  return Math.min(local, .12 + draw * .86) + .32 * (noise(x * 3, z * 3, 821) - .5) + .1 * (noise(x * 14, z * 14, 822) - .5)
}
// Small overlapping clasts between physical stones. Keep the highest
// exposed face and leave contact shade in the spaces between faces.
const lagGravel = `
  #if LEVEL > 0
  if(gFp<.044 && gState.x>=0.){
    vec2 uv=mat2(.93,.37,-.37,.93)*p*43.+.34*stain.rg;
    float high=-1., tint=0.;
    vec2 slope=vec2(0.);
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
      vec2 o=vec2(i,j);
      vec4 chip=hash4(ivec2(floor(uv)+o),1262u);
      vec2 q=(fract(uv)-o-chip.xy)/(.18+.58*chip.z);
      float angle=6.28*chip.w;
      vec2 axis=vec2(cos(angle),sin(angle));
      vec2 local=vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x))*(1.+chip.x));
      float cap=1.-max(.79*dot(q,q),.67*abs(local.x)+abs(local.y)*.71)+.42*(grit.b-.5);
      if(cap>high){high=cap; slope=q; tint=chip.w;}
    }
    float show=deposit*(1.-smoothstep(.007,.044,gFp));
    float face=smoothstep(.03,.46,high);
    s.ao*=1.-show*(1.-face)*.63;
    s.slope+=slope*face*show*.87;
    s.colour*=1.+show*(face*(.39+1.24*tint)-.53);
  }
  #endif
`

const ferricBed = baked('ironMud', 'Iron mud', .018, (x, z) => {
  // Changed the oxide deposit to a continuous basin with a finer, drier rim.
  const grit = noise(x * 19, z * 19, 824)
  const bank = smooth(.29, .55, basin(x, z) + .048 * (grit - .5))
  const colour = bank > .81 ? (grit > .64 ? 0x977453 : 0x785442) : grit > .71 ? 0x724735 : 0x53332a
  return pigment(colour, .72 + .52 * grit, -.014 * (1 - bank) - .003 * grit * bank)
}, {
  ...mud,
  swell: (x, z) => -.034 + .052 * smooth(.28, .65, basin(x, z)) + .024 * noise(x * 7, z * 7, 825),
  clods: {
    ...chips,
    cell: .071,
    radius: [.003, .038],
    share: .67,
    sink: -.29,
    angular: false,
    palette: [0x776357, 0x97816a, 0x5c4337, 0x635952],
    accept: (x, z) => abs(basin(x, z) - .39) < .17 || noise(x * 4, z * 4, 826) > .68
  },
  finish: `
    float line=bakedPixel.a+.13*(grit.r-.5)+.086*(gTex(p*5.2,5.2).b-.5);
    float pool=smoothstep(.47,.59,line),damp=smoothstep(.19,.48,line);
    float rim=damp*(1.-pool);
    s.colour=mix(s.colour*(.72+.59*grit.b)*(1.-.44*rim),vec3(.064,.037,.026)*(.67+.54*stain.r),pool);
    s.ao=mix(s.ao,.97,pool);
    s.rough=mix(.88-.46*damp,.126,pool);
    s.slope*=1.-.96*pool;
    s.pores=mix(.94,.12,pool);
    float deposit=.68*(1.-smoothstep(.06,.32,abs(line-.27)))*smoothstep(.19,.62,stain.r+.26*(grit.b-.5));
    ${lagGravel}
    ${fragmentFinish}
    if(gState.x<0.){
      // Low faces retain oxide as the water retreats.
      vec3 dust=gTex((p+gWp.y*vec2(.41,.78))*3.19,3.19);
      float coat=smoothstep(.04,.33,-gState.x+.21*(dust.b-.5));
      s.wets=1.-.46*coat;
      s.rough=.95;
      s.slope+=(dust.rg-.5)*.84;
      s.colour=mix(vec3(.21,.059,.023)*(.32+.83*grit.b),vec3(-gState.x,gState.yz)*(.71+1.63*dust.b),coat);
    }
  `
})

export const ironMud = {
  ...ferricBed,
  // The atlas stores only the bank mask and bulk oxide. Fine grit
  // and edge breakup are evaluated in the fragment shader.
  bakeLimit: 832,
  dress: debris((x, z) => {
    const rim = 1 - smooth(.034, .26, abs(basin(x, z) - .38))
    return (.051 + .56 * rim) * smooth(.21, .71, noise(x * 1.63, z * .86, 1155))
  }, false, true, (x, z) => {
    // Lag left on the inside of the receding waterline.
    const d = basin(x, z)
    const pocket = smooth(.27, .61, noise(x * 3.41, z * 1.94, 1265))
    return (.14 + .84 * pocket) * smooth(.04, .26, d) * (1 - smooth(.39, .63, d))
  }, 1.31)
}

// Compression between tread blocks pushes material out to each shoulder.
function lane(x, z) {
  return x - .29 * sin(.53 * z) - .08 * sin(1.84 * z)
}

// Where the field dried before the pass, the lugs scuff the skin
// without heaving a berm. The two wheels see different bearing strength.
function yieldAt(x, z) {
  return smooth(.23, .79, noise(x * .86, z * .68, 1221) + .36 * (noise(3 * x, 4 * z, 1222) - .5))
}

function rut(x, z) {
  const d = abs(lane(x, z)) - .74 + .042 * (noise(8 * x, 8 * z, 844) - .5)
  const contact = 1 - smooth(.11, .19, abs(d))
  const travel = z + .017 * sin(7 * z) + .008 * (noise(17 * x, 19 * z, 845) - .5)
  const lug = smooth(-.24, .24, sin(36 * travel + 21 * abs(d) + (d > 0 ? .8 : 0)))
  return contact * (.19 + .81 * yieldAt(x, z)) * (.63 + .37 * lug)
}
// Water eats into the outside of bends. Slumped spoil intermittently
// plugs the opposite drain. Dampness and excavation share the banks.
export function ditch(x, z) {
  const offset = lane(x, z)
  const side = Math.sign(offset)
  const slump = noise(offset * 1.52, z * 1.17, 956)
  const reach = noise(side, z * .47, 1264)
  const bend = .17 * sin(1.27 * z) * side
  // A slump on one side narrows the drain, displacing water
  // toward the opposite bank instead of copying both shoulders.
  const breach = smooth(.32, .78, noise(side * 2.4, z * .61, 1449))
  const spread = .46 * reach + .18 * slump + .31 * breach
  const d = abs(abs(offset) - 1.28 - spread + bend + .14 * (noise(6 * x, 7 * z, 951) - .5))
  const plug = smooth(.23, .72, reach + .34 * (slump - .5))
  return (.16 + .84 * plug) * (1 - smooth(.061, .19 + spread, d))
}

export function tornLip(x, z) {
  const edge = abs(abs(lane(x, z)) - .74)
  if (edge < .11 || edge > .36) return 0
  // Follow the tread just inside the compressed edge. Mud is ejected
  // behind each lug where the wheel releases it.
  const lug = sin(36 * (z + .017 * sin(7 * z) - .042) + 21 * edge)
  return smooth(.11, .19, edge) * (1 - smooth(.21, .36, edge))
    * yieldAt(x, z) * (.17 + .83 * smooth(-.61, .44, lug))
}

// A crown between two excavated ditches. Keep the decimetre-scale cut
// in the height field so the load-bearing path includes the banks.
export function roadCut(x, z) {
  const offset = lane(x, z)
  const rough = noise(6 * x, 7 * z, 951) - .5
  const shoulder = abs(offset) + .08 * rough
  const slump = noise(offset * 1.52, z * 1.17, 956)
  const outer = smooth(1.59, 2.73, shoulder + .62 * (slump - .5))
  // Material collapses into the ditch where the spoil has lost cohesion.
  const ridge = exp(-31 * (shoulder - 1.08 - .18 * rough) ** 2)
  const pile = noise(x * 8, z * 9, 957) * noise(x * 3, z * 4, 958)
  const loose = yieldAt(x, z)
  const lumps = .24 * pile * (.12 + loose) * smooth(.87, 1.05, shoulder) * (1 - smooth(1.23, 1.44, shoulder))
  const excavation = ditch(x, z)
  const berm = smooth(.43, .76, slump) * exp(-12 * (shoulder - 1.36) ** 2)
  const squeeze = exp(-14 * (shoulder - .41) ** 2) * loose * pile
  const furrow = .5 + .5 * sin(15 * x + 1.65 * slump + .29 * sin(2 * z))
  const spoil = outer * (.102 * furrow * (.25 + pile) + .11 * pile)
  return outer * (.105 + .104 * noise(x * .83, z * .58, 954) + .028 * shoulder) - excavation * (.11 + .13 * noise(x, z * .39,
      952))
    + .062 * tornLip(x, z) + .127 * berm + .16 * squeeze + spoil + lumps + ridge * loose * (.021 + .18 * rough + .054 * slump) - .061 * rut(x, z) + (.022 + .081 * smooth(.85, 1.34, shoulder))
    * (1 - .89 * outer)
    * rough
}

export const churnedLoam = baked('churnedLoam', 'Churned loam', .028, (x, z) => {
  const wheel = rut(x, z),
    dirt = noise(x * 16, z * 16, 846)
  const edge = smooth(.88, 1.48, abs(lane(x, z)))
  if (edge > .3) return pigment(dirt > .54 ? 0x856041 : 0x725440, .55 + .85 * dirt, -.019 * edge * dirt)
  return pigment(0xa98260, (.55 + .79 * dirt) * (1 - .49 * wheel), -.028 * (wheel * .76 + .23 * dirt))
}, {
  ...mud,
  finish: `
    // Successive blocks displace soft soil to one side. Resolve the
    // squeezed edge analytically below the physical road mesh pitch.
    float offset=p.x-.29*sin(.53*p.y)-.08*sin(1.84*p.y);
    float d=abs(offset)-.74+.029*(grit.b-.5);
    vec3 crumble=gTex(p*.76+stain.rg*.43,.76);
    vec3 gritBed=gTex(p*3.86+crumble.gb*.15,3.86);
    float intact=smoothstep(.22,.62,.56*crumble.r+.27*gritBed.b+.17*stain.g);
    float pressure=(1.-smoothstep(.092,.187,abs(d)+.071*(crumble.b-.5)))
      *smoothstep(.05,.46,bakedPixel.a)*(.24+.76*intact);
    pressure*=.53+.47*smoothstep(.0,.026,abs(d));
    float roll=36.*(p.y+.017*sin(7.*p.y))+21.*abs(d)+(d>0.?.8:0.)+.87*(grit.g-.5)+1.2*(crumble.g-.5)+.47*(gritBed.r-.5);
    float lug=sin(roll);
    float block=smoothstep(-.35,.27,lug);
    float lip=exp(-19.*(lug+.42)*(lug+.42));
    float load=pressure*(1.-smoothstep(.017,.048,gFp));
    vec2 side=vec2(.58*sign(offset*d),1.);
    s.slope+=load*side*cos(roll)*(1.-smoothstep(.0,.56,abs(lug)));
    s.ao*=1.-.27*block*load;
    s.colour*=(.63+.69*crumble.r)*(1.+load*(.15*lip-.19*block));
    s.slope+=pressure*(gritBed.gb-.5)*.8;
    s.rough=mix(.91,.58,bakedPixel.a)-.19*pressure;
    s.pores=.93;
  `,
  swell(x, z) {
    const d = abs(abs(lane(x, z)) - .74)
    const track = .029 * yieldAt(x, z) * exp(-190 * (d - .21) ** 2) - .037 * rut(x, z)
    const water = ditch(x, z)
    return -.049 * water + (1 - water) * (track + .018 * (noise(x * 5, z * 5, 849) - .5))
  },
  clods: {
    ...chips,
    soil: true,
    sink: -.14,
    cell: .056,
    share: .92,
    radius: [.004, .089],
    palette: [0x886141, 0x684d39, 0xa78565],
    accept(x, z) {
      const water = ditch(x, z)
      return abs(abs(abs(lane(x, z)) - .74) - .21) < .127 || (water > .13 && water < .69) || abs(abs(lane(x, z)) - 1.1)
        < .18
    }
  },
})

// Migrating crests have a shallow stoss face and a short slip face.
// Alternating loads squash the wave and push a narrow collar outwards.
function stride(x, z) {
  const i = Math.round(z / .69)
  const side = Math.cos(i * Math.PI)
  const v = z - .69 * i - .087 * sin(7.7 * i) + .032 * sin(3.21 * i)
  const u = x - .63 * sin(i * .27) + .039 * sin(i * 1.72) - .105 * side + (.16 * side + .13 * sin(i * 3.6)) * v
  const arch = 1 - smooth(0, .068, abs(v - .039))
  const width = .061 + .007 * (1 - smooth(-.06, 0, v)) + .005 * sin(4.3 * i + 23 * v) * sin(i) - .017 * smooth(-.04, .06, v) - .011 * arch
  const edge = (u - .012 * arch * side + .003 * sin(98 * v + i)) / width
  const end = Math.max(0, abs(v) - .092) / .055
  return Math.hypot(edge, end) + .21 * arch + .08 * sin(i * 4.1)
}

function wave(x, z) {
  const q = (z + .037 * sin(x * 6 + z * 2) + .012 * sin(x * 13 + z * 4) + .011 * sin(x * 24 + sin(7 * z)) + .052 * sin(z * 9
      + x * 3) + .108 * sin(.83 * x + 2.8 * z))
    / .108
  const t = q - floor(q)
  return smooth(0, 1, Math.min(t / .65, (1 - t) / .35)) * (.68 + .32 * sin(4 * x - 7 * z))
}
export const duneTrail = {
  name: 'duneTrail',
  title: 'Wind ripples and prints',
  family: 'loose',
  step: { kind: 'sand', material: 'earth', hard: false },
  relief: .038,
  swell: (x, z) => .074 * (noise(.43 * x, .47 * z, 861) - .5),
  depth(x, z) {
    const d = stride(x, z)
    // Partial backfill of older tracks leaves the ripple train untouched.
    const i = Math.round(z / .69)
    const v = z - .69 * i - .087 * sin(7.7 * i) + .032 * sin(3.21 * i)
    const heel = smooth(.028, .084, v)
    const toe = 1 - smooth(-.12, -.046, v)
    const load = .5 + .5 * sin(i * 3.73)
    const drift = sin(z * .94) ** 2 * (.39 + .54 * smooth(-.1, .1, v))
    const bed = .022 + .012 * wave(x, z)
    const fill = .006 * (1 - heel * load - toe * (1 - load))
    const exposed = smooth(.55, 1.14, d)
    const rim = .004 * exp(-32 * (d - 1.2) ** 2) * (.36 + .64 * toe)
    return -.038 + bed * exposed + (1 - exposed) * (fill + drift * (bed - fill)) + rim * (1 - drift)
  },
  glsl: `
    float duneHeight(vec2 p) {
      float i=floor(p.y/.69+.5);
      vec2 t0=p-vec2(.63*sin(i*.27)-.039*sin(i*1.72)+.105*cos(i*3.14159265),i*.69+.087*sin(7.7*i)-.032*sin(3.21*i));
      float side=cos(i*3.14159265), v=t0.y;
      float u=t0.x+(.16*side+.13*sin(i*3.6))*v;
      float arch=1.-smoothstep(0.,.068,abs(v-.039));
      float width=.061+.007*(1.-smoothstep(-.06,0.,v))+.005*sin(4.3*i+23.*v)*sin(i)-.017*smoothstep(-.04,.06,v)-.011*arch;
      float edge=(u-.012*arch*side+.003*sin(98.*v+i))/width;
      float d=length(vec2(edge,max(0.,abs(v)-.092)/.055))+.21*arch+.08*sin(i*4.1);
      float t=fract((p.y+.037*sin(p.x*6.+p.y*2.)+.012*sin(p.x*13.+p.y*4.)+.011*sin(p.x*24.+sin(7.*p.y))+.052*sin(p.y*9.+p.x*3.)+.108*sin(.83*p.x+2.8*p.y))/.108);
      float heel=smoothstep(.028,.084,v),toe=1.-smoothstep(-.12,-.046,v);
      float load=.5+.5*sin(i*3.73);
      float drift=sin(.94*p.y);
      drift*=drift*(.39+.54*smoothstep(-.1,.1,v));
      float bed=.022+.012*smoothstep(0.,1.,min(t/.65,(1.-t)/.35))*(.68+.32*sin(4.*p.x-7.*p.y));
      float fill=.006*(1.-heel*load-toe*(1.-load));
      float rim=.004*exp(-32.*(d-1.2)*(d-1.2))*(.36+.64*toe);
      return -.038+mix(mix(fill,bed,drift),bed,smoothstep(.55,1.14,d))+rim*(1.-drift);
    }
    void duneTrailSurface(vec2 p,inout Surface s) {
      float e=max(.001,gFp*.6), h=duneHeight(p);
      s.depth=h;
      s.slope=vec2(h-duneHeight(p+vec2(e,0)),h-duneHeight(p+vec2(0,e)))/e*(1.-smoothstep(.018,.062,gFp));
      s.ao=1.+h*15.;
      s.lit=1.-.48*smoothstep(.018,.035,-h);
      s.colour=vec3(.54,.353,.197)*(.68+.59*gTex(p*.08,.08).g);
      s.pores=.93;
    }`
}

const rock = { kind: 'gravel', material: 'stone', hard: true }
// A widening talus fan splits around ribs of exposed bedrock.
export function screeLoad(x, z) {
  const offset = x - 1.8 * sin(.34 * z) + noise(x * .68, z * .56, 976)
  const width = 1.6 + .24 * Math.max(0, z + 10)
  const fan = 1 - smooth(.46, 1.17, abs(offset) / width)
  return .09 + .91 * fan * smooth(.21, .59, noise(offset * .71, z * .24, 977))
}

const slate = baked('slateScree', 'Slate scree', .034, (x, z) => {
  const c = cell(x, z * 1.72 + .28 * x, .19)
  return pigment(c.h[0] > .62 ? 0x635653 : 0x9b7660, .77 + .38 * c.h[2], -.034 * (1 - smooth(0, .026, c.edge)))
}, {
  ...rock,
  finish: fragmentFinish + `
    if(gState.x<0.){
      // Alternating mica-rich seams on freshly exposed cleavage planes.
      float layer=sin(376.*gWp.y+9.*p.x+2.7*stain.g);
      float mica=(1.-smoothstep(.004,.027,gFp))*layer;
      s.colour*=vec3(1.09,.94,.87)*(1.+.18*mica);
      s.rough=.77-.16*mica;
    }else{
      float bedding=gWp.y+.096*p.x+.132*stain.r+.06*gTex(p*.71,.71).b;
      float ledge=fract(8.*bedding);
      float cleft=1.-smoothstep(.02,.23,ledge);
      float face=.36+.55*smoothstep(.22,.74,stain.b);
      s.colour=mix(s.colour, vec3(.24,.15,.097)*(.66+.51*stain.g-.32*cleft),face*.91);
      s.slope+=vec2(.09,.18)*face*cleft;
    }
  `,
  swell: (x, z) => .054 * (noise(x * 2, z * 3, 864) - .5) + .028 * (noise(x * 8, z * 14, 865) - .5),
  clods: {
    ...chips,
    shard: true,
    cell: .087,
    share: .94,
    accept: (x, z) => screeLoad(x, z) > noise(x * 9, z * 9, 978),
    height: .128,
    sink: .014,
    radius: [.009, .083],
    palette: [0x524642, 0x795b49, 0xa98166, 0x625455, 0x937158]
  }
})

export const slateScree = {
  ...slate,
  dress: debris((x, z) => screeLoad(x, z) * (.12 + .88 * smooth(.18, .67, noise(x * .83, z * 2.35, 991))), true, false,
    (x, z) => screeLoad(x, z) * (.32 + .62 * noise(x * .98, z * 1.76, 1252)), 1.93)
}

// Upwind obstacles shelter the surface downwind. Fines collect behind
// resistant caps and the windward face is left exposed.
function shelter(x, z) {
  let cap = 0
  z += .19 * sin(x * 2 + z) + .087 * sin(z * 5 + x)
  for (let i = 0; i < 5; i++) cap = Math.max(cap, noise(x * 1.7 - i * .23, z * 3, 869) - .074 * i)
  return smooth(.58, .73, cap + .1 * (noise(x * 13, z * 17, 870) - .5))
}
// Resistant ribs cast elongated wind shadows. Sample farther upstream
// for the large relief than for the thin crust attached to the floor.
export function windRib(x, z) {
  let cap = 0
  const path = z + .27 * sin(.94 * x + .59 * z) + .13 * noise(x * .87, z * 1.8, 1253)
  for (let i = 0; i < 9; i++) {
    const reach = i * .29
    const spine = noise((x - reach) * .79, path * 1.18, 1254)
    cap = Math.max(cap, spine - .118 * reach)
  }
  return smooth(.46, .74, cap) * (.38 + .62 * noise(.27 * x, .61 * z, 1255))
}
// Read sedimentary beds in vertical sections where planar projection stretches.
const strata = `
    float wall=1.-smoothstep(.72,.975,abs(normalize(cross(dFdx(gWp),dFdy(gWp))).y));
    vec3 section=gTex(vec2(p.y+.37*p.x,gWp.y)*.45,.45);
    float seam=fract(1.63*gWp.y+.97*stain.r+.34*section.b+.18*sin(3.9*gWp.y));
    float layer=smoothstep(.0,.13,seam)*(1.-smoothstep(.76,1.,seam));
    s.colour=mix(s.colour,vec3(.31,.185,.102)*(.37+.31*layer+.69*section.r),wall);
    s.slope=mix(s.slope,(section.gb-.5)*.8,wall);
`
const crust = baked('windCrust', 'Wind-cut crust', .022, (x, z) => {
  const cap = shelter(x, z)
  return pigment(cap > .54 ? 0xb69e83 : 0xc9a680, .91 + .23 * cap, -.018 * (1 - cap))
}, {
  ...earth,
  swell: (x, z) => .041 * (shelter(x, z) - .5) + .036 * (noise(x * .33, z * .87, 871) - .5),
  finish: `
    ${strata}
    vec2 scrape=vec2(p.x*.083,p.y+.27*sin(.94*p.x+.59*p.y));
    vec3 flute=gTex(scrape*1.41+.042*stain.gr,1.41);
    float crest=smoothstep(.39,.68,flute.g+.34*(grit.b-.5));
    s.colour*=.67+.46*crest+.19*flute.r;
    s.slope.y+=.39*(flute.b-.5);
    float ripple=sin(p.x*53.+stain.g*12.+grit.r*1.2);
    s.slope.x+=.12*ripple*bakedPixel.a*(1.-smoothstep(.013,.05,gFp));
    vec3 n=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
    float bedding=gWp.y-.09*p.y;
    // Blend fixed projections so neighbouring triangles share the same beds.
    float turn=smoothstep(.22,.81,n.x);
    vec3 crossBed=mix(gTex(vec2(p.x,bedding)*1.46,1.46),
                      gTex(vec2(p.y,bedding)*1.46,1.46),turn);
    float seamDepth=abs(fract(bedding*2.34+.38*section.b+.17*crossBed.g+.31*sin(3.2*bedding))-.46);
    float rebate=wall*(1.-smoothstep(.0,.104,seamDepth))*smoothstep(.41,.70,section.r+.31*(crossBed.r-.5));
    s.ao*=1.-.72*rebate;
    s.lit*=1.-.48*rebate;
    s.colour=mix(s.colour,vec3(.29,.181,.113)*(.17+.85*crossBed.r+.59*section.b),wall);
    s.slope=mix(s.slope,(crossBed.bg-.5)*1.17,wall);
  ` + fragmentFinish + `
    if(gState.x<0.) {
      float chips=smoothstep(.04,.21,-gState.x);
      s.colour=mix(s.colour,vec3(.46,.31,.19)*(.56+.84*grit.b),.84*chips);
    }
  `
})

export const windCrust = {
  ...crust,
  // Exposed cap remnants cluster where the lee deposit thins.
  dress: debris((x, z) => {
    const cap = shelter(x, z)
    return 3.7 * cap * (1 - cap) * smooth(.19, .59, noise(x * .58, z * .74, 992))
  }, true, false, (x, z) => .058 + .43 * shelter(x, z), 1.14)
}

// Rain runs into shallow swales. Saturation softens the beds and runoff
// leaves the coarser fragments on the shoulders.
export function swale(x, z) {
  const d = x + .47 * sin(z * 1.41 + x * .62) + .21 * sin(4 * x + z * 2.7)
  const grit = .21 * noise(x * 5, z * 3, 875)
  const trunk = 1 - smooth(.09, .74, abs(d) + grit)
  // Two smaller catchments join at different heights. Their incisions
  // widen downhill, then lose definition inside the saturated bed.
  const west = smooth(-.61, 4.26, -z)
  const east = smooth(-1.36, 6.53, -z)
  const left = d + west * (3.19 + .51 * sin(z * 1.86))
  const right = d - east * (4.87 + .32 * sin(z * 1.23 + x))
  const feed = Math.max((1 - smooth(.03, .54 - .24 * west, abs(left) + grit)) * .78,
    (1 - smooth(.04, .61 - .29 * east, abs(right) + grit)) * .86)
  return Math.max(trunk, feed)
}

// Soft pockets enlarge until only the mineral web between them remains.
export function alveoli(x, z) {
  const c = cell(x + .066 * noise(x * 3, z * 3, 931), z + .058 * noise(x * 4, z * 4, 932), .47)
  const soluble = smooth(.19, .77, noise(.83 * x, 1.3 * z, 933) + .31 * (c.h[2] - .5))
  // A leached cell drains into its neighbour after the shared
  // wall fails. An insoluble collar remains around the deepest void.
  const weak = smooth(.44, .75, noise(3.1*x, 2.7*z, 1462))
  const throat = smooth(.076, .137, c.edge + .072 * weak)
  const lip = smooth(.003, .064, c.edge) * (1 - throat)
  return soluble * (.34 * smooth(.009, .124, c.edge) + .66 * throat - .18 * lip)
}

// A depression with a displaced rim, evaluated in metres at every scale.
function pits(name, title, pitch, depth, stone) {
  const scale = pitch.toFixed(5),
    h = depth.toFixed(5)
  return {
    name,
    title,
    family: stone ? 'paved' : 'loose',
    step: stone ? { ...rock, kind: 'stone' } : earth,
    relief: depth,
    clods: stone ? undefined : {
      ...chips,
      soil: true,
      sink: -.14,
      cell: .049,
      radius: [.002, .029],
      height: .62,
      accept: (x, z) => noise(x * 4, z * 4, 876) > .36 + .45 * swale(x, z),
      palette: [0x77523c, 0x956b4b, 0x493729, 0xb0977c]
    },
    swell: (x, z) => stone ? .038 * noise(2 * x, 2 * z, 874) - .047 * alveoli(x, z)
      : .038 * (noise(3 * x, 3 * z, 874) - .5) + .019 * noise(13 * x, 13 * z, 877) - .027 * swale(x, z),
    depth(x, z) {
      const q = x / pitch + (stone ? .075 * sin(64 * z + .52 * sin(112 * x)) : 0)
      const w = z / pitch + (stone ? .082 * sin(79 * x + .56 * sin(83 * z)) : 0)
      let r = 10
      for (let i = floor(q) - 1; i <= floor(q) + 1; i++)
        for (let j = floor(w) - 1; j <= floor(w) + 1; j++) {
          const [u, v, size, chance] = hash4(i, j, 239)
          const soluble = stone ? .54 + .23 * sin((7 * i + 2 * j) * pitch) * sin((6 * j - 5 * i) * pitch) : 0
          if (chance < (stone ? soluble : .34 + .45 * hash4(floor(i / 7), floor(j / 7), 882)[0])) continue
          const dx = q - i - .5 - .86 * (u - .5), dz = w - j - .5 - .86 * (v - .5)
          if (stone) {
            // Leaching follows a weak vein. Adjacent pockets undercut
            // the dividing wall until their mouths coalesce.
            const along = dx + (u - .5) * dz
            const across = dz - (v - .5) * dx + .046 * sin(21 * dx + 9 * chance)
            const limit = Math.max(.69 * abs(along), abs(across), .57 * abs(along + across))
            r = Math.min(r, limit / (.045 + .381 * size ** 2))
          } else r = Math.min(r, Math.hypot(dx, dz) / (.05 + .31 * size ** 2))
        }
      return depth * (-.18 - .82 * (1 - smooth(.36, 1, r)) + .18 * exp(-21 * (r - 1.11) ** 2))
    },
    glsl: `void ${name}Surface(vec2 p,inout Surface s){
      vec2 q=p/${scale};
      ${stone?'q+=vec2(.075*sin(64.*p.y+.52*sin(112.*p.x)),.082*sin(79.*p.x+.56*sin(83.*p.y)));':''}
      vec2 v=vec2(0.);
      float best=10.,radius=.1;
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        vec4 a=hash4(ivec2(floor(q)+o),239u);
        vec2 d=fract(q)-o-.5-.86*(a.xy-.5);
        float rad=.05+.31*a.z*a.z;
        float dist=dot(d,d)/(rad*rad);
        ${stone ? `
        rad=.045+.381*a.z*a.z;
        vec2 vein=vec2(d.x+(a.x-.5)*d.y,d.y-(a.y-.5)*d.x+.046*sin(21.*d.x+9.*a.w));
        float limit=max(max(.69*abs(vein.x),abs(vein.y)),.57*abs(vein.x+vein.y));
        dist=limit*limit/(rad*rad);` : ''}
        vec2 centre=(floor(q)+o)*${scale};
        float threshold=${stone ? '.54+.23*sin(7.*centre.x+2.*centre.y)*sin(6.*centre.y-5.*centre.x)' : '.34+.45*hash4(ivec2(floor((floor(q)+o)/7.)),882u).x'};
        if(a.w>=threshold && dist<best){best=dist; v=d; radius=rad;}
      }
      float fade=1.-smoothstep(.15,.55,gFp/${scale});
      float r=sqrt(best);
      float rim=exp(-21.*(r-1.11)*(r-1.11));
      float hole=(1.-smoothstep(.36,1.,r))*fade;
      s.depth=${h}*(-.18-.82*hole+.18*rim*fade);
      float t=clamp((r-.36)/.64,0.,1.);
      float grad=7.6875*t*(1.-t)-7.56*(r-1.11)*rim;
      s.slope=-v/max(.001,length(v))*clamp(grad*${h}/(${scale}*radius),-1.,1.)*fade;
      s.colour=${stone?'vec3(.62,.44,.255)':'vec3(.26,.16,.094)'}*(.58+.8*gTex(p*.42,.42).r);
      ${stone ? `
      vec3 mineral=gTex(p*.22,.22);
      s.slope*=.43+.51*mineral.g;
      // Iron collects behind the sheltered rim of a dissolved pocket.
      float collar=fade*exp(-19.*(r-1.22)*(r-1.22));
      float shade=hole*(.57+.39*mineral.b);
      vec3 scale=gTex(p*1.3+.39*mineral.gb,1.3);
      float stain=smoothstep(.15,.53,hole+.38*(scale.b-.5));

      float oxide=smoothstep(.33,.68,mineral.g+.23*mineral.r);
      float inclusion=smoothstep(.34,.62,hole+.38*(mineral.b-.5));
      s.colour=mix(vec3(.74,.59,.39),vec3(.39,.28,.18),oxide)*(.72+.58*mineral.b);
      s.colour=mix(s.colour,vec3(.094,.067,.041),max(inclusion,stain)*(.31+.56*scale.b));
      s.colour*=1.-shade*.66+collar*.27;
      s.slope+=collar*(mineral.rb-.5)*.49;
      s.slope+=(mineral.rb-.5)*.51+(gTex(p*2.7,2.7).rg-.5)*.38;` : `
      vec3 mud=gTex(p*.071,.071);
      float washout=smoothstep(.35,.68,mud.r+.19*(mud.g-.5));
      s.colour*=.81+.28*washout+.09*rim;
      // Coalescing drops hit soft patches after the first shower.
      // A low ejecta ring survives on the dry side of each hollow.
      vec2 splash=p*16.3+.16*mud.gb;
      vec2 radial=vec2(0.);
      float impact=5., wetLip=0.;
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        vec4 drop=hash4(ivec2(floor(splash)+o),1443u);
        vec2 delta=fract(splash)-o-drop.rg;
        delta.y*=.87+.34*drop.a;
        float range=length(delta)/(.084+.43*drop.b*drop.b);
        if(range<impact){impact=range;radial=delta;wetLip=drop.a;}
      }
      float survive=(1.-smoothstep(.007,.032,gFp))*(1.-.84*gI.g)
        *smoothstep(.17,.61,mud.b+.47*(wetLip-.5));
      float bowl=survive*(1.-smoothstep(.34,1.08,impact));
      // Oblique impacts throw more soil downwind. Later runoff
      // cuts through the weak side and strands small ejecta clumps.
      vec2 outward=radial/max(.01,length(radial));
      float throwSide=dot(outward,vec2(.81,-.58));
      vec3 spatter=gTex(p*6.4+.12*mud.bg,6.4);
      float torn=smoothstep(.15,.72,spatter.b+.29*throwSide);
      float lipDist=impact-1.12-.29*(spatter.r-.5);
      float bead=survive*exp(-16.*lipDist*lipDist)*(.14+1.41*torn);
      float ejecta=survive*smoothstep(1.11,1.44,impact)*(1.-smoothstep(1.53,2.4,impact))
        *smoothstep(.48,.79,spatter.g+.21*throwSide);
      s.slope+=ejecta*(spatter.br-.5)*2.1;
      s.colour*=1.+ejecta*(1.9*spatter.r-.37);
      s.slope+=outward*(1.12*bead-1.61*bowl);
      s.colour*=1.-.61*bowl+.21*bead;
      s.depth-=.004*bowl;
      s.slope+=(gTex(p*2.1,2.1).gb-.5)*(.21+.42*washout);
      s.slope*=.31+.52*washout;
      // Dark splash shadows and stranded sand outside the saturated run.
      vec2 uv=p*48.+.23*mud.rg;
      vec4 grain=hash4(ivec2(floor(uv)),1248u);
      vec2 shift=fract(uv)-.24-.52*grain.xy;
      float dotR=length(shift);
      float sand=(1.-smoothstep(.006,.026,gFp))*smoothstep(.42,.79,mud.g+grain.z*.34);
      float lift=1.-smoothstep(.04,.12+.17*grain.w,dotR);
      s.slope+=sand*shift*lift*3.1;
      s.colour*=1.+sand*(lift*(.41+grain.w)-.44*exp(-49.*dotR*dotR));
      s.rough=.71+.23*washout;`}
      s.ao=1.-.51*hole${stone ? '' : '-.49*bowl'};
      s.lit=1.-${stone ? '.64' : '.47'}*hole;
      s.pores=.92;
      ${stone ? '' : fragmentFinish + 'if(gState.x<0.) s.colour*=vec3(.88,.64,.48);'}
    }`
  }
}
export const honeycombRock = pits('honeycombRock', 'Honeycomb rock', .084, .022, true)
export const rainPits = pits('rainPits', 'Rain craters', .023, .0034, false)
// Runoff removes fine aggregates from the saturated centre. The larger
// pieces stop where the flow spreads and loses its carrying capacity.
rainPits.dress = debris((x, z) => {
  const wet = swale(x, z)
  return .19 * wet * (1 - wet) * noise(x * 2, z * 2, 1249)
}, false, true, (x, z) => {
  const wet = swale(x, z)
  return (1 - wet) * (1.86 * wet + noise(2.1 * x, 1.4 * z, 1250) ** 2)
}, .53)

function cooling(x, z, uplift = false) {
  const u = x + .19 * (noise(x * 2, z * 2, 881) - .5) + .063 * (noise(13 * x, z * 13, 882) - .5)
  const v = z + .29 * (noise(x * 2, z * 2, 883) - .5)
  const c = cell(u, v, 3.63, .99)
  // Opposing blocks retreat in proportion to their combined contraction.
  const spread = .017 + .089 * (c.h[2] + c.runner[2]) ** 2
  const stress = smooth(.26, .71, noise(.43 * x, .36 * z, 886))
  const primary = smooth(.22 * spread, .72 * spread, c.edge)
  if (uplift) {
    // Rafts lock at different levels. The face stays planar until the
    // broken edge drops into the cooling joint.
    const tip = .19 * c.u * (c.h[0] - .5) + .16 * c.v * (c.h[1] - .5)
    const split = smooth(.13 * spread, .029 + .42 * spread, c.edge)
    const spall = (1 - smooth(.02, .19, c.edge)) * smooth(.53, .78, noise(6 * x, 7 * z, 1230))
    // Where a corner loses support, a second flake shears off
    // behind the lip. Leave a sharp scar above the broken joint.
    const fault = c.edge + .061 * (noise(4 * x, 6 * z, 1444) - .5)
    const scar = (1 - smooth(.13, .16, fault)) * smooth(.49, .63, noise(x, z, 1445))
    return split * (.038 + .136 * c.h[3] + .69 * tip - .074 * spall - .057 * scar)
  }
  // Late fractures terminate inside hotter parts of the raft.
  if (stress === 0 || primary === 0) return primary
  const joint = cell(u + .11 * v, v - .32 * u, 1.04, .98)
  const secondary = 1 - smooth(.004, .079 * stress + .012, joint.edge)
  return primary * (1 - .83 * stress * secondary)
}
export function raftHeight(x, z) {
  return cooling(x, z, true) + .12 * noise(.17 * x, .22 * z, 981)
}

const rafts = baked('lavaRafts', 'Fractured lava', .042, (x, z) => {
  const slab = cooling(x, z),
    vesicle = noise(10 * x - 6 * z, 10 * z + 6 * x, 884)
  return pigment(slab > .46 ? 0x85817d : 0x282428, .53 + .78 * vesicle, -.042 * (1 - slab * (.73 + .27 * vesicle)))
}, {
  ...rock,
  kind: 'stone',
  swell: (x, z) => .074 * (cooling(x, z) - .5) + .018 * (noise(x * 2, z * 2, 885) - .5),
  clods: {
    ...chips,
    palette: [0x312c29, 0x585352, 0x4c4141],
    radius: [.006, .083],
    accept: (x, z) => cooling(x, z)
      < .69
  },
  finish: `
    vec3 glass=gTex(mat2(.71,.63,-.63,.71)*p+.53*stain.gb,.95);
    grit=gTex(p*3.13+.64*glass.rg+.51*stain.gb,3.13);
    float hole=smoothstep(.57,.74,grit.g*.7+.3*gTex(p*6.3,6.3).r);
    float exposed=1.-smoothstep(.17,.61,bakedPixel.a);
    vec3 basalt=mix(bakedPixel.rgb*bakedPixel.rgb,vec3(.243,.231,.222),.83*exposed);
    s.colour=basalt*(.82+.37*stain.r+.29*glass.g);
    s.slope=bakedSlope*(1.-.88*exposed);
    s.ao=mix(.19,.94,exposed);
    // Stretched gas channels follow the moving skin. Broken bubbles
    // darken their lee faces while the top stays planar.
    vec2 shear=vec2(.38*p.x,p.y+.12*p.x+.066*sin(2.4*p.x)+.015*glass.r);
    vec3 rope=gTex(shear*2.7+.31*glass.bg+.42*stain.rg,2.7);
    float trench=smoothstep(.53,.69,rope.g+.26*(grit.r-.5));
    float foam=smoothstep(.57,.74,grit.r+.24*(glass.g-.5));
    s.ao*=1.-.27*trench-.18*foam;
    s.slope.y+=.61*trench*(rope.r-.5);
    s.colour*=.82+.48*rope.b-.27*foam;
    vec3 flow=gTex(vec2(.12*p.x,.86*p.y+.027*sin(p.x*3.1))+.29*stain.rg,.86);
    float farBed=smoothstep(2.,7.,gDist);
    float seam=smoothstep(.57,.72,flow.b)*(.64+.36*grit.b);
    s.ao*=1.-.24*hole;
    vec2 poreUV=shear*vec2(31.,87.)+.31*glass.rg;
    vec3 pit=hash4(ivec2(floor(poreUV)),1232u).rgb;
    float bubble=(1.-smoothstep(.06,.32,length(fract(poreUV)-.18-.64*pit.xy)))
      *smoothstep(.39,.66,pit.z)*(1.-smoothstep(.004,.023,gFp));
    s.ao*=1.-.79*bubble;
    s.slope.y+=.19*seam*(1.-farBed);
    s.colour*=mix(.93+.37*flow.g-.32*seam,1.,farBed);
    // Stretch the vesicle trains along flow even when individual bubbles
    // are below pixel size. Suppress the repeating grain normal at range.
    vec2 channel=vec2(.34*p.x,p.y+.13*p.x+.041*sin(3.2*p.x)+.022*stain.r);
    vec3 cord=gTex(channel*1.7+.17*glass.gr,1.7);
    float strand=smoothstep(.54,.77,cord.g+.19*(grit.b-.5));
    s.colour=mix(s.colour,basalt*(.93+.47*cord.b-.33*strand),.86*farBed);
    s.ao=mix(s.ao,mix(.21,.89,exposed)*(1.-.24*strand),farBed);
    s.slope=(s.slope+(grit.rb-.5)*.51)*(1.-.81*farBed);
    // Fused vesicles open where the glassy surface is torn.
    vec2 vein=vec2(p.x*11.,channel.y*33.)+.37*glass.rg;
    vec4 gas=hash4(ivec2(floor(vein)),1446u);
    vec2 voidOffset=fract(vein)-.21-.58*gas.rg;
    float cavity=(1.-smoothstep(.06,.16+.28*gas.b,length(voidOffset)))
      *smoothstep(.32,.68,rope.b+.31*(gas.a-.5))*(1.-smoothstep(.012,.049,gFp));
    s.ao*=1.-.81*cavity;
    s.slope-=voidOffset*cavity*2.7;
    s.colour*=1.-.41*cavity;
    ${fragmentFinish}
    if(gState.x<0.) s.colour*=vec3(.39,.46,.54);
  `
})

export const lavaRafts = {
  ...rafts,
  dress: debris((x, z) => .93 * (1 - cooling(x, z))
    + .32 * smooth(.56, .81, noise(x * 1.7, z * 2.3, 1447)), false, true,
    (x, z) => .87 * (1 - cooling(x, z)) * smooth(.14, .56, noise(2 * x, 3 * z, 1268)), 1.21)
}

// Advancing pulses stall on the upstream side of each bar. Coarse
// material drops first, with dark fines settling between pulses.
export function bar(x, z) {
  // Several adjacent pulses can overlap. A pulse fans out from its
  // feeder while weaker ones disappear behind the previous bar.
  const path = z + .87 * sin(.42 * x + .24 * z) + .36 * sin(.87 * x + .69 * z) + .36 * noise(x * .7, z * .6, 888)
  const u = x + 1.35 * noise(x * .28, z * .32, 897)
  const grit = .143 * noise(x * 5, z * 5, 889)
  let deposit = 0
  const head = floor(path / .61)
  for (let i = head - 1; i <= head + 1; i++) {
    const supply = noise(u * .34, i, 898)
    const advance = .76 * supply + .14 * noise(u * 1.1, i, 899)
    const lag = i * .61 + advance - path + grit
    const front = smooth(-.034, .036, lag) * (1 - smooth(.047, .14 + .32 * supply, lag))
    // As the pulse wanes a thinner tongue overruns the coarse toe.
    // Diverging rivulets cut gaps before the next surge arrives.
    const stream = noise(3.1 * u + .36 * i, path * .94, 1802)
    const toe = lag + .051 + .14 * stream * supply
    const finger = smooth(-.018, .013, toe) * (1 - smooth(.021, .084, toe))
    const retained = smooth(.16, .71, supply) * (.44 + .56 * smooth(.09, .47, stream))
    deposit = Math.max(deposit, retained * Math.max(front, .78 * finger))
  }
  // Sediment bypasses exposed crests and accumulates on the apron.
  return deposit * (1 - smooth(.32, .94, noise(x * .49, z * .48, 1003) + .58 * smooth(5, 14, -z)))
}
const ashBed = baked('ashStripes', 'Sorted black sand', .012, (x, z) => {
  const front = bar(x, z)
  return pigment(0x676669, .17 + .17 * noise(8 * x + 5 * z, 8 * z - 5 * x, 891)
    + .27 * noise(.84 * x + .24 * z, .61 * z, 1121) + .69 * front, -.009 * (1 - front))
}, {
  ...rock,
  hard: false,
  material: 'earth',
  swell: (x, z) => .026 * bar(x, z) + .034 * (noise(x * .45, z * .72, 892) - .5),
  clods: {
    ...chips,
    cell: .054,
    share: .61,
    radius: [.003, .032],
    sink: -.16,
    palette: [0x28272a, 0x939097, 0xbbb9b6],
    accept: (x, z) => bar(x, z) > .29
  },
  finish: `
    vec3 runoff=gTex(mat2(.8,.6,-.6,.8)*p*.17,.17);
    vec3 eddy=gTex(p*.46+.61*runoff.bg,.46);
    vec2 sweep=mat2(.91,.42,-.42,.91)*p+.35*runoff.gb;
    grit=gTex(sweep*1.73+.09*eddy.rg,1.73);
    s.slope=bakedSlope+(grit.gb-.5)*.56;
    float front=1.-smoothstep(.2,.72,bakedPixel.a);
    vec3 grains=gTex(mat2(.71,.7,-.7,.71)*sweep*3.16+.14*eddy.rb,3.16);
    s.colour=bakedPixel.rgb*bakedPixel.rgb*(.31+.64*grains.g+.56*grit.b+.31*front+.45*eddy.g);
    s.ao=.71+.23*front+.12*(eddy.g-.5);
    s.lit=.88+.12*front;
    // At grazing angles resolve the deposit from the non-repeating
    // world bake. Subpixel slopes should broaden rather than stripe it.
    float distant=smoothstep(3.,10.,gDist);
    s.colour=mix(s.colour,bakedPixel.rgb*bakedPixel.rgb*(1.22+.32*front),distant);
    s.slope=mix(s.slope,bakedSlope,distant);
    #if LEVEL > 0
    // Resolve the coarse grains in the sun-facing lip before the
    // individual millimetre grains become visible.
    if(gFp<.064){
      vec2 uv=mat2(.91,-.42,.42,.91)*p*32.+.39*eddy.bg;
      float top=-1., tint=0.;
      vec2 face=vec2(0.);
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        vec4 a=hash4(ivec2(floor(uv)+o),1247u);
        vec2 d=(fract(uv)-o-a.xy)/(.21+.41*a.z+.16*front);
        float h=1.-dot(d,d)-.27*abs(d.x+.61*d.y);
        if(h>top){top=h; face=d; tint=a.w;}
      }
      float load=(.61+.39*front)*(1.-smoothstep(.009,.064,gFp));
      float skin=smoothstep(-.14,.41,top);
      s.slope+=load*skin*face*(.67+.34*front);
      s.lit*=1.-.41*load*front*(1.-skin);
      s.ao*=1.-.52*load*(1.-skin);
      s.colour*=1.+load*(skin*(.47+1.79*tint*tint)-.53);
    }
    // Fine shingle fills spaces below the geometric scatter cutoff.
    if(gFp<.014){
      vec2 q=mat2(.8,.6,-.6,.8)*p*76.+1.47*(grit.rg-.5);
      float mound=0.,tone=0.;
      vec2 slope=vec2(0.);
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 id=floor(q)+vec2(i,j);
        vec4 a=hash4(ivec2(id),935u);
        vec2 delta=(q-id-a.xy)/(.13+.54*a.z);
        float h=1.-dot(delta,delta);
        if(h>mound){mound=h;tone=a.w;slope=delta;}
      }
      float fade=1.-smoothstep(.002,.011,gFp);
      float bed=fade*(.51+.49*front);
      s.slope+=slope*bed;
      s.colour*=mix(1.,.51+smoothstep(.0,.32,mound)*(.35+1.53*tone*tone),bed);
    }
    #endif
    ${fragmentFinish}
    if(gState.x<0.) s.colour*=vec3(.69,.78,.89);
  `
})

export const ashStripes = {
  ...ashBed,
  dress: debris((x, z) => .58 * bar(x, z) + .09 * smooth(.49, .85, noise(x, z, 1120)), false, true,
    (x, z) => .14 + .79 * bar(x, z) + .27 * noise(x * .74, z * .61, 1246), .69)
}

// Brine wicks up polygon margins. Evaporation thickens ridges there first.
export function saltWash(x, z) {
  const bed = z + .37 * sin(1.7 * x + z * .61) + .21 * noise(3 * x, 3 * z, 913)
  return smooth(.52, .78, noise(.28 * x, 1.41 * bed, 912))
}

export function bloom(x, z, wash = saltWash(x, z)) {
  // Salt wicks through joints and grows outward until neighbouring
  // crusts coalesce. A fresh wash dissolves part of the old ridge.
  const brine = noise(x * .72, z * .63, 893)
  const crystal = noise(x * 12, z * 12, 895)
  const c = cell(x + .31 * brine + .09 * crystal, z + .18 * noise(4 * x, 4 * z, 894), .89, .99)
  const width = .035 + .19 * brine ** 2 + .052 * crystal
  const ridge = (1 - smooth(.006, width, c.edge)) * smooth(.12, .58, brine + .34 * (crystal - .5))
  const sheet = smooth(.64, .89, brine + .26 * crystal)
  return Math.max(.54 * sheet, ridge) * (.36 + .64 * crystal) * (1 - wash)
}
export const saltPan = baked('saltPan', 'Salt crust', .023, (x, z) => {
  const wash = saltWash(x, z)
  const ridge = bloom(x, z, wash)
  return pigment(ridge > .19 ? 0xf6f2e7 : wash > .53 ? 0xaa8569 : 0xcabaac, .74 + .29 * noise(x * 23, z * 23, 896), -.012 * (1 - ridge))
}, {
  ...rock,
  kind: 'stone',
  swell: (x, z) => .043 * bloom(x, z) - .014,
  // New heads nucleate along the live brine fringe and fuse through
  // overlapping shoulders. The exhausted centre remains comparatively bare.
  clods: {
    ...chips,
    cell: .052,
    radius: [.009, .063],
    height: .69,
    sink: -.16,
    share: .91,
    angular: false,
    palette: [0xe8e5de, 0xede8d3, 0xcbbfaf, 0xf6f1e4],
    accept: (x, z) => bloom(x, z) > .11 + .16 * noise(5 * x, 6 * z, 1272)
  },
  finish: `
    // Adjacent nodules fuse where brine reaches the surface. Keep the
    // exposed surface of the tallest crystal and shade its perimeter.
    #if LEVEL > 0
    if(gFp<.023){
      vec2 q=p*26.+.38*(grit.rg-.5);
      float bloom=smoothstep(.03,.41,.53-bakedPixel.a+.27*(stain.g-.5));
      float cap=0.,second=0.;
      vec2 tilt=vec2(0.);
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 id=floor(q)+vec2(i,j);
        vec4 a=hash4(ivec2(id),1117u);
        vec2 d=(q-id-a.xy)/(.36+.62*a.z);
        float dome=(1.-dot(d,d))*(.36+.64*a.w);
        if(dome>cap){second=cap;cap=dome;tilt=d;}
        else second=max(second,dome);
      }
      float crust=bloom*(1.-smoothstep(.006,.023,gFp));
      s.slope+=tilt*crust*smoothstep(.0,.21,cap-second);
      s.colour=mix(s.colour,vec3(.94,.88,.77)*(.73+.47*grit.b),crust*smoothstep(.0,.34,cap));
      s.lit*=1.-.52*crust*(1.-smoothstep(.01,.29,cap));
    }
    #endif
    float pocket=smoothstep(.22,.56,bakedPixel.a);
    s.ao*=1.-.29*pocket;
    s.colour*=1.-vec3(.21,.17,.13)*pocket;
    ${fragmentFinish}
    if(gState.x<0.){
      float crystal=smoothstep(.0,.21,-gState.x);
      s.colour=vec3(.94,.89,.82)*(.32+.51*crystal+.27*grit.b);
      s.ao=.43+.53*crystal;
    }
    s.rough=.94-.57*smoothstep(.64,.77,grit.r);
    s.slope+=(grit.gb-.5)*.51;
  `
})

// Secondary nuclei occupy a wider fringe than the large fused heads.
saltPan.dress = debris((x, z) => .63 * smooth(.21, .58, bloom(x, z)), false, true,
  (x, z) => .91 * smooth(.07, .42, bloom(x, z)))

// Curvature switches the sheltered bank at the inflection point.
export function wadiBar(x, z) {
  const centre = 1.42 * sin(.36 * z) + .32 * sin(.94 * z)
  const turn = -.184 * sin(.36 * z) - .283 * sin(.94 * z)
  const lateral = (x - centre) * Math.sign(turn)
  const front = lateral + .23 * (noise(3 * x, z, 1800) - .5)
  return smooth(.034, .33, abs(turn)) * smooth(.13, .52, front)
    * (1 - smooth(.57, 1.51, front)) * (.34 + .66 * noise(4 * x, 2 * z, 1801))
}

function thalweg(x, z) {
  return abs(x - 1.42 * sin(.36 * z) - .32 * sin(z * .94) + .21 * noise(4 * x, 4 * z, 901))
}
const pavement = baked('wadiGravel', 'Wadi pavement', .025, (x, z) => {
  const d = thalweg(x, z)
  const c = cell(x, z * 1.41, .138)
  const exposed = smooth(.3, 1.3, d) * smooth(.001, .019, c.edge)
  return pigment(exposed > .32 ? (c.h[1] > .5 ? 0x987360 : 0x735447) : 0xc6a681, .69 + .55 * c.h[2], -.015 * (1
    - exposed))
}, {
  ...rock,
  finish: strata + `
    vec3 chips=gTex(p*3.4+stain.bg*.53,3.4);
    vec3 faceN=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
    vec3 ferric=mix(texture2D(gNoise,gWp.xy*.69).rgb,texture2D(gNoise,gWp.zy*.69).rgb,
      smoothstep(.19,.81,faceN.x));
    float ledge=gWp.y+.093*p.x+.13*section.r+.059*ferric.b;
    float cleft=abs(fract(ledge*1.72+.29*sin(5.*ledge)+.21*section.g)-.5);
    float joint=abs(fract(.63*p.y+.24*p.x+.13*gWp.y+.34*section.r+.13*ferric.g)-.5);
    cleft=min(cleft+.28*max(0.,section.b-.37),joint+.31*max(0.,.61-ferric.r));
    float cavity=wall*(1.-smoothstep(.0,.12,cleft))*(1.-smoothstep(.06,.32,fwidth(ledge)));
    s.ao*=1.-.73*cavity;
    s.lit*=1.-.55*cavity;
    float cliff=wall;
    // Successive bed failures expose vertically fractured faces.
    vec2 side=vec2(p.y+.32*p.x+.19*gWp.y,gWp.y*.77);
    vec2 block=side*1.48+.41*section.rg+.18*ferric.rb;
    block.x+=.51*sin(3.21*block.y+.64*block.x);
    vec2 gaps=abs(fract(block)-.5);
    float split=1.-smoothstep(.0,.053,min(gaps.x,gaps.y));
    float faceTone=hash4(ivec2(floor(block+.5)),1452u).b;
    s.ao*=1.-.44*split*wall;
    ferric*=.71+.53*faceTone;
    s.colour=mix(s.colour,vec3(.29,.118,.074)*(.17+1.13*ferric.g+.39*layer),cliff);
    s.slope=mix(s.slope,(ferric.rb-.5)*.81,cliff);
    s.colour*=.39+1.19*mix(chips.r,ferric.b,wall);
    s.slope+=(chips.gb-.5)*.51*(1.-wall);
    float deposit=(1.-wall)*(.14+.72*smoothstep(.27,.76,stain.r+.37*(chips.r-.5)));
    s.colour=mix(s.colour,vec3(.21,.19,.18)*(.39+chips.g),deposit*.73);
    ${lagGravel}
  ` + fragmentFinish,
  swell: (x, z) => .054 * (smooth(.4, 1.94, thalweg(x, z)) - .5) + .028 * (noise(x * 1.4, z * 2, 902) - .5),
  clods: {
    ...chips,
    cell: .084,
    angular: false,
    sink: -.08,
    radius: [.008, .124],
    height: .84,
    share: .92,
    accept: (x, z) => thalweg(x, z) > .51 || noise(x * 2, z * 2, 903) > .77
  }
})

export const wadiGravel = {
  ...pavement,
  dress: debris((x, z, height) => {
    // Relative bank height works on translated plots too.
    const channel = 1.42 * sin(.36 * z) + .32 * sin(z * .94)
    const toe = Math.max(0, height(x, z) - Math.min(height(x - 2, z), height(x + 2, z), height(channel, z)))
    const bar = smooth(.32, 1.35, thalweg(x, z))
    return Math.max(.96 * wadiBar(x, z), bar * smooth(.28, .71, noise(x * .84, z * .64, 970)))
      * (1 - smooth(.36, 1.34, toe))
  }, false, false, (x, z, height) => {
    const d = thalweg(x, z)
    if (d > 4.1 || abs(height(x - .12, z) - height(x + .12, z)) > .13) return 0
    if (height(x, z) > height(1.42 * sin(.36 * z) + .32 * sin(z * .94), z) + .47) return 0
    return (1 - smooth(2.6, 4.1, d)) * (.19 + .81 * smooth(.21, .73, noise(x * 2.8, z * .91, 1263)))
  }, 1.27)
}

// Lateral drift decreases downslope as tributaries join the larger grooves.
// A catchment drains towards +Z. Feeder channels narrow uphill and
// converge on a trunk whose width increases after each junction.
export function runoff(x, z, bank = 0) {
  // Concentration over a sloping bed draws side channels toward
  // a wandering base level. A trunk captures more area downslope.
  const capture = smooth(-10, 1, z)
  const bend = .57 * sin(.62 * z) + .21 * sin(1.47 * z)
  const xw = x + capture * (bend + .37 * sin(1.62 * x + .47 * z)) + .85 * (noise(.59 * x, .23 * z, 921) - .5) + .24 * (noise(1.4 * x, .84 * z, 909) - .5) + .16 * sin(1.3 * z)
    + .022 * noise(17 * x, 17 * z, 908)
  // Catchments occupy unequal spans. Find the closest trunk before
  // attaching the tributaries so a wide basin can capture a smaller one.
  const centre = Math.round(xw / 1.26)
  let i = centre, offset = Infinity
  for (let k = centre - 1; k <= centre + 1; k++) {
    const delta = xw - k * 1.26 - .91 * (noise(k, 0, 1156) - .5)
    if (abs(delta) < abs(offset)) {
      i = k
      offset = delta
    }
  }
  const side = offset < 0 ? -1 : 1
  const phase = z / (1.13 + 1.62 * noise(i, side, 1019)) + 3.2 * noise(i, side, 910)
  const age = phase - floor(phase)
  const flow = smooth(-10, 1, z + 3 * noise(i, 0, 912))
  const width = (.036 + .084 * flow) * (.58 + noise(i, 0, 1157))
  const trunk = 1 - smooth(0, width + bank, abs(offset))
  const reach = .21 + .51 * noise(i + side, floor(phase), 920)
  const fork = abs(abs(offset) - reach * (1 - age) ** 1.37)
  const feeder = smooth(0, .35, age) * (1 - smooth(0, .015 + .05 * age + .48 * bank, fork))
  // A second cut runs along the outside bank before entering its feeder.
  const spur = abs(abs(offset) - reach * (1 - age) ** 1.37 - .23 * (.79 - age))
  const branch = smooth(.18, .57, age) * (1 - smooth(.77, .84, age)) * (1 - smooth(.003, .047 + .24 * bank, spur))
  const erosion = .24 + .76 * noise(i, z * .36, 923)
  const incised = erosion * Math.max(trunk, .79 * feeder, .51 * branch)
  const main = (1 - smooth(.02, .13 + .36 * capture + bank, abs(xw + .28))) * (.32 + .65 * capture)
  return Math.max(main, incised)
}
const clayFace = baked('clayRills', 'Eroded clay', .028, (x, z) => {
  const cut = runoff(x, z)
  return pigment(0xd79c86, 1 - .68 * cut, -.027 * cut)
}, {
  ...earth,
  swell: (x, z) => .026 * (noise(3 * x, z, 911) - .5) - .034 * runoff(x, z),
  finish: `
    float strata=sin(25.*gWp.y+stain.r*5.7);
    s.colour*=vec3(1.,.94,.88)+vec3(.049,.071,.085)*strata;
    vec3 ribs=gTex(vec2(p.x*.61,p.y*.087)+.085*stain.rg,.61);
    vec3 normalBed=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
    vec3 wall=mix(gTex(gWp.xy*2.7,2.7),gTex(gWp.zy*2.7,2.7),smoothstep(.2,.72,normalBed.x));
    float face=1.-smoothstep(.57,.98,normalBed.y);
    s.colour*=mix(.68+.62*ribs.b,.42+.98*wall.r,face);
    s.slope+=face*(wall.gb-.5);
    float stress=3.4*gWp.y+.34*p.x+.16*ribs.r+.058*wall.b;
    float seam=fract(stress+.5)-.5;
    float fine=(1.-smoothstep(.006,.026,gFp))*smoothstep(.29,.64,stain.r);
    float split=fine*(1.-smoothstep(.004,.045,abs(seam)));
    s.ao*=1.-.72*split;
    s.slope.y+=sign(seam)*split*.64;
    s.colour*=1.-.46*split;
    float scour=smoothstep(.04,.59,bakedPixel.a);
    s.ao*=1.-.42*scour;
    vec3 chips=gTex(p*2.7+.35*ribs.bg,2.7);
    float band=fract(3.17*gWp.y+.73*ribs.g+.29*chips.b+.41*sin(4.3*gWp.y));
    s.colour*=.82+.39*chips.r-.29*(1.-smoothstep(.0,.13,band));
    s.slope.x+=.53*(ribs.g-.5)+.46*scour*(chips.r-.5);
    ${fragmentFinish}
    if(gState.x<0.) s.colour*=vec3(1.34,.99,.85);
  `
})

export const clayRills = {
  ...clayFace,
  dress: debris((x, z) => {
    const fan = runoff(x, z, .24)
    return smooth(.06, .46, fan) * (.19 + .51 * noise(x * 2, z * 2, 1158))
  }, false, true)
}

export const vents = [
  [.09, -.24, .81],
  [-1.64, -3.6, 1.53],
  [3.1, -7.2, 1.14],
  [-3.8, -9.6, .69]
]

export function ventDistance(x, z) {
  let d = 99
  for (const [a, b, size] of vents) {
    const dx = x - a,
      dz = z - b
    d = Math.min(d, ((dx + .52 * dz) ** 2 + .76 * dz * dz) / (size * size))
  }
  if (d > 6) return 3
  d = Math.sqrt(d)
  return d * (.68 + .62 * noise(x * 3, z * 3, 913))
}
// Condensate drains across the flanks, leaving pale deposits in
// channels below each fumarole. Transport stops on the lower apron.
export function condensate(x, z) {
  let load = 0
  for (const [a, b, size] of vents) {
    const run = (z - b) / size
    if (run <= 0 || run > 4) continue
    const cross = (x - a) / size + .22 * sin(2.7 * run + a) + .21 * sin(1.63 * run)
    const d = abs(cross + .16 * (noise(x * 6, z * 4, 1256) - .5))
    const drain = (1 - smooth(.012, .13 + .079 * run, d)) * smooth(.08, .51, run)
    load = Math.max(load, drain * (1 - smooth(1.3, 4, run)))
  }
  return load
}

export function chimney(x, z) {
  const d = ventDistance(x, z)
  if (d > 1.35) return 0
  const rim = exp(-24 * (d - .29) ** 2)
  const split = smooth(.003, .079, cell(x, z, .31).edge)
  return .098 * rim * (.69 + .31 * split) - .13 * exp(-32 * d * d) + .069 * (1 - smooth(.2, 1.35, d))
}
const thermalBed = baked('hotEarth', 'Hot earth', .033, (x, z) => {
  const d = ventDistance(x, z)
  const oxide = .51 * noise(x * .33, z * .21, 1016) + .49 * noise(x * .81, z * .81, 914) + .27 * noise(x * 7, z * 7, 915)
  const tone = d < .094 ? 0x372927 : d < .22 + .59 * noise(x * 4, z * 4, 919) ? 0xeaded4 : oxide > .73 ? 0xa86655 : oxide
    > .47 ? 0xbd9166 : 0x9a7a69
  const drain = condensate(x, z)
  return pigment(drain > .36 && d > .24 ? 0xd4b997 : tone, .72 + .5 * noise(x * 15, z * 15, 916),
    -.03 * Math.max(.41 * drain, 1 - smooth(.05, .17, d)))
}, {
  ...earth,
  finish: fragmentFinish + `
    if(gState.x<0.) s.colour*=vec3(1.34,.97,.78);
    else {
      float sulphur=smoothstep(.57,.84,bakedPixel.b);
      vec3 scale=gTex(p*2.39+.34*stain.rg,2.39);
      float vein=smoothstep(.04,.19,abs(fract(gWp.y*39.+.87*scale.g+.89*grit.b+.29*sin(19.*p.x+14.*p.y))-.5));
      s.ao*=1.-sulphur*.54*(1.-vein)*smoothstep(.31,.67,scale.r);
      s.slope+=sulphur*(scale.rb-.5)*.81;
    }
  `,
  swell(x, z) {
    const d = ventDistance(x, z)
    return .029 * exp(-18 * (d - .23) ** 2) - .034 * exp(-144 * d * d) + .031 * (noise(x * 1.5, z * 1.5, 917) - .5)
  },
  clods: {
    ...chips,
    sink: -.31,
    height: .79,
    share: .47,
    radius: [.006, .061],
    palette: [0xc4a590, 0x985e42, 0xe6dbca, 0x7d5346],
    accept: (x, z) => noise(x * 2, z * 2, 918) > .38 && ventDistance(x, z) > .69
  }
})

export const hotEarth = {
  ...thermalBed,
  dress: debris((x, z) => {
    const d = ventDistance(x, z)
    const rim = smooth(.18, .41, d) * (1 - smooth(.44, .98, d))
    return .39 * rim + .21 * smooth(.48, .85, noise(x, z, 1122))
  }, false, true, (x, z) => {
    const d = ventDistance(x, z)
    const skirt = smooth(.21, .45, d) * (1 - smooth(.57, 1.65, d))
    return smooth(.42, .78, d) * (.57 * skirt + .42 * condensate(x, z) + .69 * noise(.88 * x, .71 * z, 1257) ** 2)
  }, .86)
}

// Slow drying leaves large slabs in the low centre. A second generation
// breaks through only where the bank has lost enough moisture.
export function bankAge(x, z) {
  const d = Math.hypot(x + .13 * sin(4 * z), z * 1.32 + .09 * sin(6 * x))
  const trough = abs(x + 1.24 * sin(z * .94) + .29 * sin(z * 2.7))
    + .24 + .18 * sin(z * 1.72) + .87 * smooth(1.7, 5.3, abs(z))
  return smooth(.14, .87, Math.min(d, trough) + .043 * sin(23 * x + 7 * z) + .018 * sin(41 * z - 9 * x))
}

// Viscous clay displaced across a slipping bank piles up on the leading lip.
function shearLine(x, z) {
  return z + .48 * x + .056 * sin(12 * x) + .014 * sin(31 * x + 7 * z)
}

export function shear(x, z) {
  const d = shearLine(x, z)
  return (1 - bankAge(x, z)) * (.078 * exp(-85 * (d - .092) ** 2) - .042 * exp(-190 * d * d))
}

function drying(x, z) {
  const age = bankAge(x, z)
  const u = x + .032 * sin(9 * z + 4 * x) + .005 * sin(58 * z)
  const v = z + .047 * sin(7 * x - 2 * z) + .004 * sin(77 * x)
  const edge = cell(u, v, .293).edge
  const fine = cell(v, -u, .081).edge
  const slip = (1 - age) * exp(-46 * shearLine(x, z) ** 2)
  const dry = Math.max(.81 * (1 - age) * (1 - slip), smooth(.03, .46, age))
  return -.025 * Math.max(dry * (1 - smooth(.002, .012, edge)),
    .42 * smooth(.52, .98, age) * (1 - smooth(.0005, .003, fine)))
}

export const dryingPool = {
  name: 'dryingPool',
  dress: slipFront(bankAge, shearLine),
  title: 'Drying red clay',
  family: 'loose',
  step: mud,
  relief: .025,
  depth: drying,
  swell: (x, z) => .04 * (bankAge(x, z) - .5) + .018 * (noise(x * 5, z * 5, 920) - .5) + .66 * drying(x, z),
  clods: {
    ...chips,
    soil: true,
    cell: .082,
    share: .7,
    radius: [.004, .052],
    sink: -.16,
    height: .47,
    palette: [0x904631, 0xc17b59, 0xab5532],
    accept: (x, z) => bankAge(x, z) > .42 && abs(x) < 2.45 && noise(x * 3, z * 3, 970) > .32
  },
  glsl: `
    vec3 clayEdge(vec2 q,float pitch){
      vec2 f=fract(q/pitch), first=vec2(4.), second=first;
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        vec2 v=f-o-.5-.86*(hash4(ivec2(floor(q/pitch)+o),239u).xy-.5);
        if(dot(v,v)<dot(first,first)){second=first;first=v;}
        else if(dot(v,v)<dot(second,second)) second=v;
      }
      return vec3(normalize(second-first),.5*pitch*(length(second)-length(first)));
    }
    void dryingPoolSurface(vec2 p,inout Surface s){
      float d=length(vec2(p.x+.13*sin(4.*p.y),1.32*p.y+.09*sin(6.*p.x)));
      float trough=abs(p.x+1.24*sin(p.y*.94)+.29*sin(p.y*2.7))+.24+.18*sin(p.y*1.72)+.87*smoothstep(1.7,5.3,abs(p.y));
      float age=smoothstep(.14,.87,min(d,trough)+.043*sin(23.*p.x+7.*p.y)+.018*sin(41.*p.y-9.*p.x));
      vec2 q=p+vec2(.032*sin(9.*p.y+4.*p.x)+.005*sin(58.*p.y),.047*sin(7.*p.x-2.*p.y)+.004*sin(77.*p.x));
      vec3 a=clayEdge(q,.293);
      vec3 b=clayEdge(vec2(q.y,-q.x),.081);
      float crossFlow=p.y+.48*p.x+.056*sin(12.*p.x)+.014*sin(31.*p.x+7.*p.y);
      float wet=1.-age;
      float slip=wet*exp(-46.*crossFlow*crossFlow);
      float dry=max(.81*wet*(1.-slip),smoothstep(.03,.46,age)), old=smoothstep(.52,.98,age);
      float cut=(gState.x<0. ? .21 : 1.)*dry*(1.-smoothstep(.002,.012+gFp,a.z))*.012/(.012+gFp);
      float hair=old*(1.-smoothstep(.0005,.003+gFp,b.z))*.003/(.003+gFp);
      s.depth=-.025*max(cut,.42*hair);
      s.slope=a.xy*(.27*dry*exp(-42.*a.z)-1.51*cut)+vec2(b.y,-b.x)*hair*.72;
      s.slope+=(gTex(p*1.8,1.8).rg-.5)*(.07+.35*age);
      s.ao=1.-.94*max(cut,.69*hair);
      s.lit=1.-.79*cut;
      vec2 fold=gTex(vec2(p.x*3.1,crossFlow*10.)+.049*gTex(p*1.8,1.8).rg,10.).rg-.5;
      s.slope+=vec2(.48+.67*cos(12.*p.x),1.)*slip*(fold.x+.52*fold.y);
      // A sheared skin wrinkles against the advancing lip. Repeated
      // folds narrow as material piles up, and flatten outside the slip.
      float compression=abs(crossFlow-.092);
      float crease=log(1.+27.*compression)*13.+1.8*fold.y+.6*sin(27.*p.x);
      vec3 silt=gTex(p*3.1+fold*.07,3.1);
      float wrinkle=wet*(1.-smoothstep(.025,.16,compression))
        *smoothstep(.18,.68,silt.g+.41*fold.x)*(1.-smoothstep(.002,.012,gFp));
      s.slope+=wet*(silt.rg-.5)*.49;
      s.slope+=wrinkle*vec2(.48+.67*cos(12.*p.x),1.)*(.46*cos(crease)+.24*sin(crease*2.1));
      s.rough=.21+.71*age;
      s.colour=mix(vec3(.39,.118,.053),vec3(.58,.253,.127),age)*(.56+.8*gTex(p*.35,.35).r);
      float glint=pow(max(0.,dot(normalize(vec3(s.slope.x,1.,s.slope.y)),normalize(gV+gSunL))),38.);
      float sky=1.-smoothstep(-.4,.28,dot(s.slope,gV.xz/max(.01,length(gV.xz))));
      s.colour+=wet*vec3(.39,.28,.18)*(glint+.44*sky*sky);
      vec3 reflected=reflect(-gV,normalize(vec3(s.slope.x,1.,s.slope.y)));
      float gleam=smoothstep(.15,.83,reflected.y);
      s.colour+=vec3(.39,.29,.21)*wet*(.16+wrinkle)*gleam*gleam*(1.-cut);
      if(gState.x<0.){
        s.ao*=1.-.67*gState.y;
        s.lit*=1.-.53*gState.y;
        s.colour*=1.+.47*gState.z+.27*(silt.g-.5);
        s.rough=mix(s.rough,.18,gState.z);
      }
      s.pores=.93;
    }`
}
