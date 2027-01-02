// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { debris, fragmentFinish } from './earth-debris.js'
import { smooth, swellNoise as noise } from './base.js'
import { baked, pigment } from './bake.js'

// A pair of intermittent washes. The tributary closes on the main bed
// downstream. Mobile fines settle along the shallower inside margin.
function drainage(x, z) {
  const bend = x - 2.3 + .89 * Math.sin(.47 * z) + .36 * Math.sin(.91 * z + .16 * x)
  const branch = bend + 6.7 * smooth(-9, 6, z) + .37 * Math.sin(z * 1.3)
  const bank = Math.min(Math.abs(bend), 1.61 * Math.abs(branch))
  return bank + .66 * (noise(x * .87, z * .61, 1201) - .5) + .17 * (noise(x * 4, z * 3, 1202) - .5)
}

function mixSoil(a, b, t) {
  const component = shift => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t)
  return (component(16) << 16) | (component(8) << 8) | component(0)
}

// A flood spills over low sections of the bank. Suspended sand fills
// old tread depressions and the coarse fraction stops on the outer lip.
function survival(x, z, distance) {
  const pulse = noise(x * .68 - z * .37, z * .93, 1269)
  const spill = smooth(.31, .76, pulse + .23 * (noise(3 * x, 2 * z, 1270) - .5))
  return smooth(.23 + .66 * spill, .71 + 1.16 * spill, distance)
}

// Failures retreat in blocks. Debris wedges fill the toe beneath each scar.
function collapse(x, z) {
  const block = noise(x * 1.94 + z * .61, z * 1.24, 1431)
  const fault = noise(x * 5.13, z * 4.27, 1432)
  return smooth(.37, .73, block + .46 * (fault - .5))
}

// A pulse spreads from a failed bank into the wider junction.
export function gravelFan(x, z) {
  const run = -z - 1.8
  if (run <= 0 || run >= 4.1) return 0
  const spread = .19 + .38 * run
  const cross = (x - 2.56 - .24 * run) / spread
  if (Math.abs(cross) > 1.31) return 0
  const finger = noise(6 * cross, .73 * run, 1435)
  return smooth(0, .51, run) * (1 - smooth(2.1, 4.1, run))
    * (1 - smooth(.33, .85 + .44 * finger, Math.abs(cross))) * (.32 + .68 * finger)
}

// Angular fragments stop at the foot of a retreating bank. The
// active thread clears the centre except where the fan crosses it.
export function bankFall(x, z) {
  const d = drainage(x, z)
  if (d > 1.18) return 0
  const scar = collapse(x, z)
  const toe = d - .49 * scar
  const wedge = smooth(-.12, .29, toe) * (1 - smooth(.34, .53, toe))
  return Math.max(gravelFan(x, z), wedge * (.21 + .79 * scar))
}

export function washRelief(x, z) {
  const d = drainage(x, z)
  const fan = (1 - survival(x, z, d)) * smooth(.14, .87, d)
  // A broad lower terrace inside a steeper cut. Deposits only refill
  // the excavated volume, never raise a berm above the old surface.
  if (d > 1.9) return 0
  const scar = collapse(x, z)
  const back = d - .49 * scar
  const floor = 1 - smooth(.36, .61, back)
  const terrace = 1 - smooth(.64, 1.39, back)
  const talus = scar * smooth(.09, .63, d) * (1 - smooth(.18, .49, back))
  return (-.31 + .12 * gravelFan(x, z)) * floor + .174 * talus - terrace * (.125 - fan * (.034 + .052 * noise(x * 2.4, z * 1.17, 1271)))
}

// A vehicle crosses the dry wash. Subsequent floods erase the pass on
// the channel floor. Only the study requests this disturbance.
function tyre(x, z) {
  const centre = .32 * z + 1.41 * Math.sin(.33 * z + .71) - 1.65
  return Math.abs(Math.abs(x - centre) - .81 + .033 * Math.sin(2.4 * z))
}

// Tread cuts expose the substrate in short paired blocks. Fragments
// pushed off the crown lodge outside the contact patch.
function tread(x, z) {
  const centre = .32 * z + 1.41 * Math.sin(.33 * z + .71) - 1.65
  const side = Math.abs(x - centre) - .81
  const phase = z * 38 + 19 * side + 1.28 * Math.sin(2.4 * z)
  return smooth(-.41, .47, Math.sin(phase)) * smooth(.18, .79, noise(2 * x, 2 * z, 1235))
}

export function reg(base, driven = false) {
  const pavement = baked(base.name, base.title, base.relief, (x, z) => {
    const d = drainage(x, z)
    // Varnish survives above the previous flood. Successive high-water
    // lines diverge where the channel spread over a shallower shelf.
    const reach = d + .39 * Math.sin(.61 * z + .37 * x) + .14 * Math.sin(2.34 * x - .67 * z)
    const varnish = .38 * smooth(.93, 1.34, reach) + .62 * smooth(1.69, 2.71, reach)
    const grain = noise(3.1 * x + .27 * z, 2.64 * z, 1205)
    const sand = 1 - smooth(.21, 1.28, d)
    const crust = mixSoil(0xab7955, 0x875540, varnish)
    const bed = mixSoil(0x80614b, 0xb48f69, smooth(.11, .57, d + .33 * (grain - .5)))
    const trace = driven ? survival(x, z, d) : 1
    const tone = mixSoil(crust, bed, Math.max(sand, .73 * (1 - trace)))
    const pass = driven ? trace * (1 - smooth(.073, .24, tyre(x, z) + .11 * (grain - .5))) : 0
    const load = pass * (.21 + .51 * noise(x * 2.4, z * 2.1, 1207) + .43 * tread(x, z))
    return pigment(mixSoil(tone, 0xc79e79, Math.min(1, load)), .79 + .38 * grain,
      -.005 * (1 - grain) * (1 - .63 * sand) - .004 * load)
  }, {
    ...base.step,
    pitch: base.pitch,
    clods: {
      ...base.clods, cell: .089, share: .63, radius: [.003, .036], sink: -.21,
      height: .83, palette: [0x6a4838, 0x7d604e, 0xb08768, 0x534135]
    },
    swell(x, z) {
      const raised = base.swell(x, z) + .092 * washRelief(x, z)
      if (!driven) return raised
      const d = tyre(x, z)
      const lip = .003 * Math.exp(-260 * (d - .217) ** 2)
      const rut = (.039 + .009 * tread(x, z)) * (1 - smooth(.074, .22, d))
      return Math.max(-.048, raised + (lip - rut) * survival(x, z, drainage(x, z)))
    },
    finish: `
      vec3 gravel=gTex(p*2.7+.61*stain.gb,2.7);
      float nearGrain=1.-smoothstep(.007,.036,gFp);
      s.colour=bakedPixel.rgb*bakedPixel.rgb*(.81+.33*stain.r+.87*(gravel.b-.5)*nearGrain);
      vec2 flow=vec2(p.x+.89*sin(.47*p.y)+.36*sin(.91*p.y+.16*p.x),p.y);
      vec3 alluvium=gTex(flow*vec2(1.31,.089)+.16*gravel.bg,1.31);
      s.colour*=.83+.34*alluvium.g;
      s.ao=1.-.49*bakedPixel.a;
      s.slope=bakedSlope+(gravel.rg-.5)*nearGrain*.63;
      // Switch to the exposed section where the bank is too steep
      // to retain loose pavement. Project rock in the bank face.
      vec3 plane=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
      float wall=1.-smoothstep(.66,.95,plane.y);
      vec3 marl=mix(gTex(gWp.xy*1.17,1.17),gTex(gWp.zy*1.17,1.17),
        smoothstep(.22,.74,plane.x));
      float bedLine=sin(73.*gWp.y+.43*p.y+2.6*marl.g);
      s.colour=mix(s.colour,vec3(.31,.168,.088)*(.54+.63*marl.r+.16*bedLine),wall);
      s.slope=mix(s.slope,(marl.gb-.5)*.81,wall);
      // Sand streams over low gaps. Only the exposed stone faces
      // retain a dark varnish between mobile ribbons of pale sand.
      vec2 wind=mat2(.92,.39,-.39,.92)*p;
      wind.y+=.31*sin(.91*wind.x+.45*wind.y)+.41*stain.r;
      vec3 drift=gTex(wind*vec2(.036,.56),.56);
      float exposed=smoothstep(.24,.76,.62*stain.g+.38*alluvium.r);
      float lane=smoothstep(.52,.81,drift.b+.32*(alluvium.b-.5))*(1.-exposed);
      float cleared=0.;
      ${driven ? `
        float centre=.32*p.y+1.41*sin(.33*p.y+.71)-1.65;
        float tyre=abs(abs(p.x-centre)-.81+.033*sin(2.4*p.y));
        float bend=flow.x-2.3;
        float branch=bend+6.7*smoothstep(-9.,6.,p.y)+.37*sin(1.3*p.y);
        float intact=smoothstep(.53,1.34,min(abs(bend),1.61*abs(branch))+.28*(alluvium.b-.5));
        cleared=intact*(1.-smoothstep(.06,.24,tyre+.12*(gravel.b-.5)));
        // Resolve the same blocks as the height field until their
        // projected pitch drops below four pixels.
        float phase=38.*p.y+19.*(abs(p.x-centre)-.81)+1.28*sin(2.4*p.y);
        float load=cleared*(1.-smoothstep(.023,.043,gFp))*smoothstep(.2,.6,gravel.g);
        float lug=smoothstep(-.41,.47,sin(phase));
        if(gState.x>=0.){
          s.slope+=load*cos(phase)*vec2(.093*sign(p.x-centre),.19);
          s.ao*=1.-.33*lug*load;
          s.colour*=1.+load*(.17-.38*lug);
          s.rough=mix(s.rough,.74,load*lug);
        }
      ` : ''}
      s.colour=mix(s.colour,vec3(.46,.252,.129),.19*lane);
      #if LEVEL > 0
      if(gState.x>=0. && gFp<.11){
        vec2 bed=mat2(.8,.6,-.6,.8)*p*8.6+.21*alluvium.rg;
        float cap=-2., tone=0.;
        vec2 face=vec2(0.);
        for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
          vec2 o=vec2(i,j);
          vec4 h=hash4(ivec2(floor(bed)+o),1433u);
          vec2 d=(fract(bed)-o-h.rg)/(.12+.46*h.z*h.z);
          float rise=1.-dot(d,d)-.47*abs(d.x+sin(25.*h.w)*d.y);
          if(rise>cap){cap=rise;tone=h.w;face=d;}
        }
        float cover=(1.-wall)*(1.-.86*cleared)*(.31+.69*exposed)*(1.-lane*.73)*(1.-smoothstep(.043,.11,gFp));
        float crown=smoothstep(-.09,.34,cap);
        vec3 stone=mix(vec3(.048,.026,.018),vec3(.32,.213,.14),tone*tone);
        s.colour=mix(s.colour,stone,crown*cover*.85);
        s.slope+=cover*crown*face*.86;
        s.ao*=1.-.63*cover*(1.-crown)*smoothstep(-.91,.0,cap);
      }
      #endif
      ${fragmentFinish}
      if(gState.x<0.) s.colour*=vec3(.86,.64,.50);
    `
  })
  // Atlas carries the banks and tyre footprint. Resolve sand per fragment.
  if (driven) pavement.bakeLimit = 704
  // Flood lag remains on shoulders and on patches stripped of sand.
  pavement.dress = debris((x, z) => {
    const strip = smooth(.44, .83, noise(.59 * x + .21 * z, .39 * z, 1206))
    const d = drainage(x, z)
    const bar = smooth(.02, .38, d) * (1 - smooth(.43, .99, d))
    const swept = driven ? 1 - survival(x, z, d) * (1 - smooth(.06, .31, tyre(x, z))) : 1
    const pocket = smooth(.33, .71, noise(2.33 * x + .93 * z, z * 1.68, 1274))
    return (.014 + (.11 + .92 * pocket) * strip + .62 * bar * pocket + 2.1 * gravelFan(x, z)) * swept
  }, false, true, driven ? (x, z) => {
    const d = tyre(x, z)
    const heap = Math.exp(-124 * (d - .24) ** 2)
    const lag = survival(x, z, drainage(x, z))
    return 2.7 * gravelFan(x, z) + .94 * lag * (1 - lag) + lag * (.79 * heap + .23 * smooth(.15, .41, d) * noise(x, z, 1236))
  } : null, .68, (x, z, size) => {
    // Flow winnows fines from the channel lip. The pavement keeps
    // isolated large survivors where the old surface was stripped.
    const d = drainage(x, z)
    const lip = smooth(.22, .49, d) * (1 - smooth(.58, .98, d))
    return .41 + .84 * gravelFan(x, z) + .38 * lip + .52 * smooth(.89, 1, size) * noise(x, z, 1275)
  })
  if (!driven) pavement.withTracks = () => reg(base, true)
  return pavement
}
