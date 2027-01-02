// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { debris, fragmentFinish } from './earth-debris.js'
import { swellNoise as noise, smooth } from './base.js'

// Successive surges stall in curved transverse bars. The trailing
// edge grades into sand while the steep front traps coarser fragments.
export function surge(x, z) {
  const phase = z + .34 * x + .62 * Math.sin(.89 * x + .43 * z) + .27 * Math.sin(2.4 * x - .61 * z)
  // A younger oblique flow overtakes and truncates old fronts.
  const cross = x - .58 * z + .59 * Math.sin(1.33 * z - x)
  const front = Math.abs(.76 * Math.sin(1.89 * phase) + .61 * Math.sin(1.42 * cross)
    + .27 * Math.sin(2.81 * phase - 2.64 * cross))
  return (1 - smooth(.08, .68, front)) * smooth(.21, .76, noise(.31 * x, .57 * z, 1233))
}

// A pulse leaves a steep gravel nose and a tapering apron of fines.
export function surgeRelief(x, z) {
  const nose = surge(x, z)
  const apron = surge(x, z - .19)
  return .103 * nose + .094 * nose ** 3 + .049 * apron - .065 * surge(x, z + .16)
}

function sorting(x, z) {
  const channel = noise(.74 * x + .24 * z, .37 * z, 1104)
  return .029 + .71 * surge(x, z) + .29 * smooth(.38, .79, channel)
}

export function scoriaCover(detail = () => 1) {
  return debris(sorting, false, true, (x, z) => {
    // At distance the material already resolves the same size fraction.
    const weight = detail(x, z)
    return weight > 0 ? weight * (.08 + 3.2 * sorting(x, z)) : 0
  }, .81, (x, z) => .27 + 1.13 * Math.sqrt(surge(x, z)))
}

export const scoriaBank = scoriaCover()

export const buriedGravel = {
  sink: -.31,
  height: .81,
  radius: [.003, .044],
  palette: [0x434047, 0x857971, 0x68676a, 0x554d49],
}

// Sorted glass and weathered tuff. Warp the sampling frame with the
// long wavelength wash so gravel does not line up across adjacent bars.
export const scoriaFinish = `
    vec2 wash=mat2(.91,.42,-.42,.91)*p;
    vec3 stream=gTex(wash*vec2(.124,.031),.124);
    vec3 lag=gTex(wash*.57+.38*stream.rb,.57);
    vec3 glass=gTex(p*3.23+.46*lag.bg,3.23);
    float fines=smoothstep(.29,.72,stream.r+.54*(lag.b-.5));
    float phase=p.y+.34*p.x+.62*sin(.89*p.x+.43*p.y)+.27*sin(2.4*p.x-.61*p.y);
    float transverse=p.x-.58*p.y+.59*sin(1.33*p.y-p.x);
    float front=abs(.76*sin(1.89*phase)+.61*sin(1.42*transverse)
      +.27*sin(2.81*phase-2.64*transverse));
    float crest=1.-smoothstep(.08,.68,front+.23*(lag.r-.5));
    float drift=crest*smoothstep(.31,.67,stream.b);
    fines*=1.-.84*drift;
    float drainage=(1.-crest)*smoothstep(.48,.71,stream.g+.43*(lag.g-.5));
    s.rough=mix(.99,.31,drainage);
    float cavities=smoothstep(.55,.78,.62*glass.g+.38*lag.g);
    vec3 sand=mix(vec3(.09,.094,.104),vec3(.224,.211,.195),fines);
    s.colour=(sand+.56*bakedPixel.rgb*bakedPixel.rgb)
      *(.32+.83*glass.b+.57*lag.r)*(1.-.56*cavities);
    s.ao=1.-.36*bakedPixel.a-.27*cavities;
    s.lit=1.-.17*bakedPixel.a;
    s.slope=bakedSlope+.65*(glass.rb-.5)+.47*(lag.gb-.5);
    float distant=smoothstep(4.,12.,gDist);
    s.colour=mix(s.colour,sand+.54*bakedPixel.rgb*bakedPixel.rgb,distant);
    s.slope=mix(s.slope,bakedSlope,distant);
    // Aggregate the highlights from the coarse crest before the individual
    // caps disappear into a pixel. Keep fine sand in the troughs quieter.
    vec2 rubble=mat2(.77,.64,-.64,.77)*p*13.4+.22*lag.rb;
    vec3 aggregate=hash4(ivec2(floor(rubble)),1453u).rgb;
    float facet=1.-smoothstep(.21,.56,length(fract(rubble)-.5));
    aggregate=mix(vec3(.5,.5,.577),aggregate,facet);
    float resolve=distant*(1.-smoothstep(.067,.17,gFp))*(.24+.56*crest);
    s.colour*=1.+resolve*(1.71*aggregate.b*aggregate.b-.57);
    s.slope+=resolve*(aggregate.rg-.5)*.81;
    // Keep an integrated colour for unresolved pumice and dark troughs.
    float pumice=smoothstep(.38,.73,lag.g+.24*(glass.g-.5));
    s.colour*=1.+(.16+.84*distant)*(.43*crest+.77*drift*pumice-.26);
    s.ao*=1.-.21*(1.-crest)*distant;
    s.colour*=1.-.36*drainage;
    s.slope*=1.-.52*drainage;
    vec2 gravel=mat2(.72,.69,-.69,.72)*p*19.;
    float fleck=hash4(ivec2(floor(gravel)),1234u).r;
    float flank=smoothstep(.011,.026,gFp)*(1.-smoothstep(.043,.11,gFp));
    s.colour*=1.+flank*(fleck-.5)*(.61+drift);
    #if LEVEL > 0
    // Fine load settles in streaks between bars. Leave a dark lag
    // of dense grains on the upstream side of each pale tongue.
    if(gState.x>=0. && gFp<.085){
      vec2 channel=wash+vec2(.24*stream.b,.21*lag.g+.47*stream.r);
      vec3 tail=gTex(channel*vec2(.21,2.4),2.4);
      float bedload=(1.-crest)*(.36+.64*fines)*(1.-smoothstep(.032,.085,gFp));
      float lens=smoothstep(.35,.68,tail.r+.27*(glass.r-.5));
      s.colour*=1.+bedload*(.61*lens-.35);
      if(gFp<.014){
        vec2 sandCell=channel*115.+.26*glass.rb;
        vec4 gritSeed=hash4(ivec2(floor(sandCell)),1741u);
        vec2 delta=fract(sandCell)-.5-.42*(gritSeed.rg-.5);
        float grain=1.-smoothstep(.06,.21,dot(delta,delta));
        float scatter=bedload*grain*(1.-smoothstep(.003,.014,gFp));
        s.colour*=1.+scatter*(2.14*gritSeed.b*gritSeed.b-.71);
        s.slope+=scatter*delta*1.7;
      }
    }
    // Exposed lapilli collect upstream of the fines. Select the nearest
    // angular face and soften its boundary over the projected footprint.
    if(gState.x>=0. && gFp<.078){
      vec2 bed=wash*22.3+.49*lag.rg+.15*glass.rb;
      vec2 side=vec2(0.);
      float best=3., nextBest=3., basalt=0.;
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        vec4 a=hash4(ivec2(floor(bed)+o),1213u);
        vec2 d=fract(bed)-o-a.xy;
        float r=length(d)+.21*abs(d.x+.48*d.y)-.23*a.z;
        if(r<best){nextBest=best;best=r;side=d;basalt=a.w;}
        else nextBest=min(nextBest,r);
      }
      float load=(1.-smoothstep(.012,.078,gFp))*(1.-.49*fines);
      float cap=1.-smoothstep(.21,.52,best);
      float gap=1.-smoothstep(.01,.17,nextBest-best);
      vec2 axis=vec2(cos(16.*basalt),sin(16.*basalt));
      float facet=smoothstep(-.06,.08,dot(side,axis));
      vec3 chip=vec3(.11,.115,.132)*(.43+1.72*basalt*basalt+.44*facet);
      s.colour=mix(s.colour,chip,cap*load*.72);
      s.slope+=load*cap*(side*.71+axis*(facet-.5)*.49);
      s.ao*=1.-load*(.39*gap+.22*(1.-cap));
    }
    // A second size fraction settles between the larger clasts. Resolve
    // the highest exposed cap and its occluded skirt in a single pass.
    if(gFp<.027 && gState.x>=0.){
      vec2 q=wash*39.+.23*(lag.rb-.5);
      float cap=-1.,tone=0.;
      vec2 tilt=vec2(0.);
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        vec4 a=hash4(ivec2(floor(q)+o),1142u);
        vec2 d=(fract(q)-o-a.xy)/(.23+.53*a.z*a.z);
        d.y*=1.+.42*a.w;
        float h=1.-dot(d,d)-.36*abs(d.x+d.y);
        if(h>cap){cap=h;tilt=d;tone=a.w;}
      }
      float load=(1.-smoothstep(.006,.027,gFp))*(1.-.78*fines);
      float crown=smoothstep(.03,.34,cap);
      float skirt=smoothstep(-.86,.05,cap)*(1.-crown);
      s.ao*=1.-.68*skirt*load;
      s.slope+=load*crown*tilt;
      s.colour=mix(s.colour,vec3(.105,.109,.119)*(.53+1.91*tone*tone+.36*glass.b),load*crown);
    }
    #endif
    ${fragmentFinish}
    if(gState.x<0.) s.colour*=vec3(.58,.68,.82);
`
