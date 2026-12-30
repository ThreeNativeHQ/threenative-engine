// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { tramHeads } from './tram-heads.js'
import { gutterDebris } from './gutter-debris.js'
import { hash4 } from '../hash.js'
import { smooth, swellNoise } from './base.js'

// Difference between the nearest two distances in lattice units.
// Domain warp is applied before the cell search to keep fractures connected.
const fracture = `
float streetFracture(vec2 p){
  vec2 best=vec2(8.);
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 k=floor(p)+vec2(i,j);
    vec2 d=k+0.1+0.8*hash4(ivec2(k),772u).xy-p;
    float r=dot(d,d);
    best=vec2(min(best.x,r),min(best.y,max(best.x,r)));
  }
  return sqrt(best.y)-sqrt(best.x);
}`

const paint = `
  float aa=max(0.0004,fwidth(dist)*0.55);
  float mask=1.-smoothstep(-aa,aa,dist+0.006*(fine.r-0.5));
  float flake=1.;
#if LEVEL > 0
  if(mask>0. && gFp<0.019) {
    // Binder peels around individual granules. Adjacent flakes can
    // coalesce, leaving intact islands across former fracture lines.
    vec2 shift=.73*(fine.gb-.5)+.52*(sand.gb-.5);
    float plate=streetFracture(p*29.+shift);
    float pit=streetFracture(p*77.+shift.yx);
    float shell=smoothstep(.32,.68,.46*grain.g+.54*fine.b);
    flake=mix(plate,pit,shell);
    flake+=.23*smoothstep(.41,.69,sand.g+.44*(grain.r-.5));
    flake-=.16*smoothstep(.47,.67,fine.r+.56*(grain.g-.5));
  }
#endif
  float chip=smoothstep(0.018,0.105,flake+0.21*(sand.r-0.5));
  float film=smoothstep(0.393,0.50,chip*0.29+0.30*fine.r+0.2*grain.b+0.21*sand.r-loss);
  film=mix(film,clamp(0.89-loss*1.95,0.09,0.88),smoothstep(0.003,0.019,gFp));
  float coat=mask*film;
  s.colour=mix(s.colour,vec3(0.76,0.745,0.68)*(0.78+0.46*sand.r),coat);
  s.slope*=1.-0.6*coat;
  float ragged=coat*(1.-smoothstep(.012,.22,flake));
  s.slope+=ragged*(sand.gb-.5)*.57;
  s.ao*=1.-.24*ragged;
  s.rough-=0.22*coat;
`
const zebra = `
  vec3 scar=gTex(p*vec2(.73,.24),.73);
  float shear=.022*(grain.g-.5)+.011*(fine.b-.5);
  float bar=abs(mod(p.x+shear+0.5,1.)-0.5);
  float divider=max(abs(p.x)-.063, max(2.64-abs(p.y),abs(mod(p.y+1.5,3.)-1.5)-.87));
  float dist=max(abs(p.x)-4.21,min(max(bar-0.205,abs(p.y)-1.9),abs(abs(p.y+shear)-1.9)-0.046));
  dist=min(dist,max(divider,-14.5-p.y));
  vec2 stripe=hash4(ivec2(floor(p.x+0.5),0),419u).xy;
  float drift=0.11*sin(p.y*1.12)+0.12*(grain.b-0.5);
  float wheel=abs(abs(abs(p.x+drift)-1.81)-0.815);
  float tread=1.-smoothstep(0.014,0.16+0.14*patchNoise.r,wheel);
  float footfall=1.-smoothstep(0.035,0.31,abs(p.y+0.21*sin(p.x*0.92)+grain.b*0.25));
  // Paint fails along clusters of exposed aggregate, leaving islands
  // of the old coat even on the wheel path. Avoid a fixed central slot.
  vec3 drag=gTex(p*vec2(2.4,.74),2.4);
  float blade=abs(mod(p.x+shear+.5+.19*(scar.g-.5)+.07*(drag.b-.5),1.)-.5);
  float scuff=(1.-smoothstep(.013,.083+.068*stripe.x,blade))*
    smoothstep(.29,.64,.59*drag.g+.41*scar.b);
  float bond=smoothstep(.35,.68,.39*drag.b+.36*fine.g+.25*sand.g);
  float ends=smoothstep(0.11,0.20,bar);
  float tear=smoothstep(.43,.64,.49*scar.r+.36*grain.r+.15*fine.g);
  float attrition=tear*(.14+.24*ends+.21*tread);
  float loss=attrition+(0.45+0.61*patchNoise.b)*(0.18*scuff+0.165*ends+0.06*stripe.y+
    0.12*footfall+tread*(0.055+0.23*grain.g))*(1.-0.54*smoothstep(1.67,1.9,abs(p.y)));
  loss*=.51+.73*bond;
  // Old brush ridges survive in thin strips within a peeled patch.
  // Elongate the openings along the roller direction.
  vec2 brush=p*vec2(12.,1.4)+vec2(.46*drag.g,.12*scar.g);
  vec4 ridge=textureGrad(gMineral,brush,gDx*vec2(12.,1.4),gDy*vec2(12.,1.4));
  float scab=smoothstep(.41,.64,.54*ridge.r+.46*drag.r);
  float remnant=smoothstep(.4,.69,.76*scar.g+.24*grain.g);
  loss+=.088*tear*bond+.21*scab*(1.-remnant)*(.49+tread);
  loss*=1.-.64*remnant*(1.-scab);
  dist+=.047*tear*ends*(.35+grain.b);
  s.colour*=1.-.21*tread*(.38+scar.g);
`
const junction = `
  vec2 q=mat2(0.96,0.28,-0.28,0.96)*p;
  float dist=min(max(abs(abs(q.y)-3.12)-0.08,abs(mod(q.x,1.)-0.5)-0.32),
    max(abs(abs(p.x)-3.4)-0.055,abs(mod(p.y,4.)-2.)-0.96));
  // Paint ends at each entry. Short transverse stop bars span only
  // the inbound half so opposing trams can clear the junction.
  float approach=sign(p.y)*p.x;
  float bar=max(abs(abs(p.y)-5.67)-.148,abs(approach-1.68)-1.54);
  float limit=max(abs(abs(q.x)-5.94)-.146,abs(-sign(q.x)*q.y-1.51)-1.41);
  dist=min(dist,min(bar,limit));
  // Traffic crosses the transverse markings at an angle. Scrub in
  // the direction of travel, leaving whole islands between wheel paths.
  bool lateralRoad=abs(p.x)>abs(q.y);
  vec2 route=lateralRoad ? q : p.yx;
  float wander=.091*sin(1.41*route.x)+.18*(patchNoise.g-.5);
  float track=abs(abs(abs(route.y+wander)-1.61)-.79);
  vec3 drag=gTex(route*vec2(.65,4.7),4.7);
  float tread=1.-smoothstep(.018,.19+.084*grain.b,track);
  float tear=smoothstep(.37,.65,.41*drag.b+.32*grain.g+.27*patchNoise.r);
  float loss=.034+.14*smoothstep(.43,.64,.65*grain.r+.35*patchNoise.r)
    +tear*(.092+.28*tread);
  dist+=.033*tear*(.24+tread)+.016*(drag.r-.5);
  s.colour*=1.-.19*tread*(.28+drag.g);
`
const rails = `
  // Signed distance outwards from each pair's gauge line. Both
  // flangeways cut through the opposite running head at a crossing.
  vec2 gauge=abs(vec2(p.x,q.y))-vec2(1.62,1.59);
  vec2 d=abs(gauge)-.7175;
  float seal=gSeam(min(abs(d.x),abs(d.y)),.082);
  float channel=gSeam(min(abs(d.x+.019),abs(d.y+.019)),.019);
  float head=gSeam(min(abs(d.x-.029),abs(d.y-.029)),.029);
  float lip=gSeam(min(abs(d.x+.047),abs(d.y+.047)),.009);
  // A single cast crossing widens towards the frog. Preserve both
  // wheel channels through the casting, including the acute corners.
  vec2 web=abs(d+.006);
  float casting=max(max(web.x,web.y)-.275,web.x+web.y-.214);
  float frog=1.-smoothstep(-aa,aa,casting);
  float wing=gSeam(abs(casting),.009);
  float steel=max(max(head,lip),frog)*(1.-channel);
  vec2 lateral=abs(d.x-.029)<abs(d.y-.029) ? vec2(sign(p.x*gauge.x),0.) : vec2(.28,.96)*sign(q.y*gauge.y);
  vec2 bay=vec2(p.x,q.y);
  vec2 id=floor((bay+vec2(1.62,1.3))/vec2(3.24,2.6));
  vec4 batch=hash4(ivec2(id),461u);
  float trench=gBox2(bay-vec2(.21,-1.7),vec2(1.45,.95),.024)+.024*(grain.g-.5);
  float repair=smoothstep(-aa,aa,trench);
  s.colour*=mix(.72+.48*batch.g,.67,repair);
  s.colour*=1.-.61*gSeam(abs(trench),.013);
  float oil=smoothstep(.43,.64,.65*patchNoise.b+.35*grain.g);
  s.colour*=1.-.21*oil;
  s.rough-=.26*oil;
  s.colour=mix(s.colour,vec3(.039,.032,.026)*(.5+grain.r),seal);
  // The wheel burnishes a narrower strip than the full running head.
  // Keep the dull inner guard and rusty shoulders outside the contact band.
  bool longitudinal=abs(d.x-.029)<abs(d.y-.029);
  float across=longitudinal ? d.x : d.y;
  float along=longitudinal ? p.y : q.x;
  vec2 mill=vec2(across*19.,along*.21);
  vec2 dx=vec2(19.*dot(gDx,lateral),.21*(longitudinal ? gDx.y : dot(gDx,vec2(.96,-.28))));
  vec2 dy=vec2(19.*dot(gDy,lateral),.21*(longitudinal ? gDy.y : dot(gDy,vec2(.96,-.28))));
  vec3 scratch=textureGrad(gMineral,mill,dx,dy).rgb;
  float shoulder=abs(across-.026+.003*(grain.g-.5));
  float shine=(1.-smoothstep(.013,.023+gFp,shoulder))*head;
  float rust=smoothstep(.33,.69,.43*grain.r+.32*scratch.b+.25*fine.r)*(1.-shine);
  vec3 iron=mix(vec3(.24,.215,.194),vec3(.65,.665,.667),shine);
  iron=mix(iron,vec3(.146,.061,.024),rust);
  float recess=frog*(1.-head)*(1.-lip);
  iron=mix(iron,vec3(.143,.113,.091)*(.46+grain.r),recess);
  s.colour*=1.-.73*wing;
  s.colour=mix(s.colour,iron*(.64+.72*scratch.r),steel);
  s.colour*=1.-.82*channel;
  s.depth=-.012*channel-.004*max(wing,recess)*(1.-channel);
  s.ao=1.-.69*channel;
  vec2 bevel=lateral*sign(across-.026)*smoothstep(.015,.031,shoulder);
  s.slope=mix(s.slope,bevel*.36+lateral*(scratch.b-.5)*.084,steel);
  s.rough=mix(s.rough,.52-.38*shine+.22*rust+.13*recess,steel);
  s.metal=(.86-.65*rust)*steel;
  // The footways turn around the intersection in the two track frames.
  vec2 margin=abs(bay)-vec2(4.26,4.04);
  vec2 inward=max(vec2(0.),1.16-margin);
  float kerb=1.16-length(inward);
  float apron=smoothstep(-.012,.012,kerb);
  // Three radial kerb blocks around the quadrant. Continue joint
  // spacing from the tangent on either side, clipping flags to the back.
  float theta=atan(inward.y,max(.00001,inward.x));
  float arc=theta*1.07;
  float run=arc+max(.0,margin.x-1.16)-max(.0,margin.y-1.16);
  float span=1.07*1.57079633/3.;
  float crosscut=abs(mod(run+.5*span,span)-.5*span);
  float flags=min(abs(mod(p.x,.61)-.305),abs(mod(p.y,.83)-.415));
  float bed=min(abs(kerb-.18),kerb<.18 ? crosscut : flags);
  float joint=gSeam(abs(bed+.002*(fine.r-.5)),.006);
  vec2 lipDir=sign(bay)*inward/max(.001,length(inward));
  s.slope+=.49*lipDir*sign(kerb-.18)*gSeam(abs(kerb-.18),.011);
  float drain=1.-smoothstep(.0,.21,abs(kerb));
  vec3 slab=vec3(.32,.282,.242)*(.47+1.05*sand.r)*(1.-.73*joint);
  vec4 block=hash4(ivec2(floor(run/span),int(sign(bay.x))),552u);
  slab*=mix(.71+.36*block.b,1.,smoothstep(.17,.19,kerb));
  s.colour=mix(s.colour,slab,apron)*(1.-.38*drain);
  s.depth-=.007*apron*joint;
  s.ao*=1.-.54*drain;
`

function street(name, title, marking, finish = '') {
  return {
    name,
    title,
    family: 'paved',
    step: { kind: 'asphalt', material: 'asphalt', hard: true },
    relief: 0.012,
    depth: () => 0,
    chunks: [fracture],
    glsl: `void ${name}Surface(vec2 p,inout Surface s){
      vec3 patchNoise=gTex(p*0.096,0.096), grain=gTex(p*1.41,1.41),fine=gTex(p*7.7,7.7);
      vec4 sand=textureGrad(gMineral,p*2.7,gDx*2.7,gDy*2.7);
      s.colour=vec3(0.167,0.161,0.156)*(0.61+0.53*patchNoise.r+0.25*grain.r)*(0.6+0.8*sand.r);
      s.slope=(sand.gb-0.5)*0.37+(fine.gb-0.5)*0.11;
      s.rough=0.9; s.pores=0.38;
      ${marking}
      ${paint}
      ${finish}
    }`
  }
}
export const streets = [
  street('zebraCrossing', 'Worn crossing', zebra,`
    float verge=abs(p.x)-4.23;
    float lip=smoothstep(-.012,.012,verge);
    float head=step(.19,verge);
    float j=abs(mod(p.y+.32*head,.84)-.42);
    float cut=min(j,abs(verge-.19));
    if(head>.5) cut=min(cut,abs(mod(verge-.19,.52)-.26));
    float seam=gSeam(cut,.005);
    vec3 flag=mix(vec3(.32,.273,.219),vec3(.267,.244,.22),head)*(.42+1.17*sand.r);
    s.colour=mix(s.colour,flag*(1.-.81*seam),lip);
    s.colour*=1.-.38*(1.-smoothstep(.0,.24,abs(verge)));
    s.ao*=1.-.43*(1.-smoothstep(.0,.11,abs(verge)));
    s.depth-=.007*lip*seam;
  `),
  street('tramJunction', 'Tram junction', junction, rails)
]

const tram=streets.find(surface=>surface.name==='tramJunction')
tram.dress=tramHeads
tram.swell=(x,z)=>{
  const across=Math.abs(.28*x+.96*z)
  const kerb=1.16-Math.hypot(Math.max(0,5.42-Math.abs(x)),Math.max(0,5.2-across))
  return -.039+.084*smooth(-.055,.055,kerb)+.022*(1-smooth(0,4,Math.min(Math.abs(x),across)))
}

// Crossfall and dropped kerbs on the two approaches.
streets.find(surface=>surface.name==='zebraCrossing').swell=(x,z)=>{
  const side=Math.abs(x)
  const rise=.012+.082*smooth(1.95,2.85,Math.abs(z))
  return -.047+.052*(1-smooth(0,4.14,side))+rise*smooth(4.19,4.28,side)
}

const broken = street('brokenAsphalt', 'Failed gutter', `
  float dist=abs(p.x-0.425-0.014*sin(0.66*p.y)-0.015*(grain.g-0.5))-0.047;
  // Paint is carried away with the disintegrating edge, leaving
  // protected islands on the higher parts of the old stripe.
  float runoff=1.-smoothstep(.27,1.96,abs(p.y+.21));
  float loss=.042+runoff*(.17+.28*smoothstep(.35,.68,grain.r+.23*(fine.g-.5)));
`, `
  vec2 warp=(grain.gb-0.5)*0.069+(fine.rb-0.5)*0.018;
  // Three adjoining failures. A narrow upstream tongue and a broken
  // shoulder share the same water table as the deeper wheel hollow.
  vec2 lip=p+warp*.63;
  lip.x+=.035*sin(19.*p.y+4.*p.x)+.014*sin(47.*p.y-17.*p.x);
  float pit=min(length(lip*vec2(1.34,.88))-.31,
    min(length((lip+vec2(.159,.211))*vec2(1.29,.81))-.195,
        length((lip-vec2(.129,.122))*vec2(.94,1.51))-.176));
  vec2 saw=p-vec2(-.9,-1.7);
  // A second saw pass extends one failed corner towards the inlet.
  float notch=gBox2(saw-vec2(.51,-.39)+warp*1.17,vec2(.248,.324),.037);
  float breakup=smoothstep(.22,.68,saw.x+.31*grain.r);
  float repair=gBox2(saw+warp*(.47+2.3*breakup),vec2(.55,.74),.026);
  float peel=breakup*smoothstep(.38,.66,grain.r+.31*(fine.b-.5));
  repair=max(repair,notch);
  repair-=peel*(.024+.072*patchNoise.r);
  vec2 buckle=.022*sin(p.yx*12.+sin(p*7.))+.009*sin(p.yx*29.);
  float fracture=streetFracture((p+buckle+.21*warp)*4.8);
  float fatigue=(1.-smoothstep(0.27,1.26,abs(p.x)+0.62*(patchNoise.r-0.5)))*step(repair,0.);
  fatigue*=max(1.-smoothstep(.15,.55,pit),smoothstep(.36,.63,patchNoise.g+.45*(grain.r-.5)));
  float loose=smoothstep(.28,.65,grain.r+.32*(sand.g-.5));
  float wash=runoff*(1.-smoothstep(.032,.21,abs(p.x-.568+.14*(grain.g-.5))));
  float gritPatch=wash*smoothstep(.24,.62,grain.b+.29*(sand.r-.5));
  vec3 spoil=mix(vec3(.029,.023,.021),vec3(.21,.178,.138),smoothstep(.44,.67,sand.r));
  s.colour=mix(s.colour,spoil,gritPatch);
  s.slope+=gritPatch*(sand.gb-.5)*.8;
  s.ao*=1.-gritPatch*.41;
  float crack=1.-smoothstep(.007,.032+.046*loose+aa*3.,fracture);
  // Secondary breaks leave the first fissure and die inside a plate.
  // Localise the fine network to stressed patches beside the gutter.
  float branch=streetFracture((p+.46*buckle+.16*warp)*12.7);
  float stress=smoothstep(.35,.68,.57*grain.b+.43*patchNoise.r);
  float reach=1.-smoothstep(.035,.12+.38*stress,fracture);
  float hair=(1.-smoothstep(.006,.026+gFp*7.,branch))*reach*stress;
  hair*=1.-smoothstep(.002,.011,gFp);
  crack=max(crack,.79*hair);
  float rubble=(1.-smoothstep(.042,.23,fracture))*fatigue*loose;
  s.slope+=rubble*(sand.gb-.5)*.81;
  s.colour*=1.-rubble*(.29-.51*(sand.r-.5));
  crack*=fatigue*(1.-smoothstep(0.012,0.07,gFp));
  float hole=1.-smoothstep(-0.05,0.014,pit);
  crack*=1.-hole;
  s.depth=-0.012*max(crack,hole);
  s.ao=1.-0.52*crack-0.25*hole;
  s.colour*=1.-0.59*crack-0.31*fatigue;
  s.colour=mix(s.colour,vec3(0.063,0.06,0.058)*(0.6+0.84*sand.r),smoothstep(-0.006,0.002,repair));
  float roll=1.-smoothstep(.0,.11,abs(repair+.053*(grain.r-.5)));
  float tar=roll*smoothstep(.35,.68,.44*fine.g+.32*grain.r+.24*sand.g);
  s.colour*=1.-.52*tar;
  s.rough=mix(s.rough,.34,tar);
  s.slope+=tar*(sand.gb-.5)*.62;
  float scarWidth=.006+.022*grain.r+.024*peel;
  float seal=gSeam(abs(repair),scarWidth);
  float lipLoss=peel*(1.-smoothstep(.0,.11,abs(repair)));
  s.colour*=1.-.64*seal;
  s.colour+=vec3(.17,.13,.087)*lipLoss*smoothstep(.45,.7,sand.r);
  s.depth-=.005*seal+.006*lipLoss;
  s.slope+=(sand.gb-.5)*(seal+1.6*lipLoss);
  s.rough=mix(s.rough,.39,seal*(1.-peel));
  s.colour=mix(s.colour,vec3(0.089,0.078,0.068)*(0.25+1.48*sand.g),hole);
  // The exposed bedding darkens around the high water mark.
  float soaked=hole*smoothstep(.03,.38,gWet);
  s.colour*=1.-.39*soaked;
  s.rough=mix(s.rough,.34,soaked);
  float brokenLip=1.-smoothstep(.01,.08,abs(pit));
  float spall=step(.51,grain.g)*smoothstep(.59,.72,sand.r)*(1.-smoothstep(.01,.21,abs(pit)));
  s.colour=mix(s.colour,vec3(.39,.297,.21),spall);
  s.slope+=brokenLip*(grain.gb-.5)*.8;
  s.ao*=1.-.48*brokenLip;
  vec2 drain=p-vec2(0.48,-0.78);
  float grate=gBox2(drain,vec2(0.196,0.26),0.012);
  float lid=length(p+vec2(0.92,0.03))-0.315;
  float iron=smoothstep(-aa,aa,max(grate,-lid));
  float slots=gSeam(abs(mod(drain.y+0.028,0.056)-0.028),0.013)*step(0.03,grate);
  vec2 grid=mat2(0.8,0.6,-0.6,0.8)*(p+vec2(.92,.03))+vec2(.023);
  float tread=gSeam(min(abs(mod(grid.x,0.046)-0.023),abs(mod(grid.y,0.046)-0.023)),0.006);
  float rim=gSeam(abs(lid+0.034),0.006);
  float grooves=max(slots,max(rim,tread*step(lid,-0.06)*0.51));
  s.colour=mix(s.colour,vec3(0.26,0.24,0.21)*(0.44+grain.r)*(1.-0.96*grooves),iron);
  vec2 bevel=abs(drain)-vec2(.196,.26);
  vec2 frame=bevel.x>bevel.y ? vec2(sign(drain.x),0.) : vec2(0.,sign(drain.y));
  vec2 radial=normalize(p+vec2(.92001,.03));
  s.slope=mix(s.slope,(sand.gb-.5)*.16,iron);
  s.slope+=.69*(frame*gSeam(abs(grate-.009),.004)+radial*gSeam(abs(lid+.012),.005));
  s.slope.y+=iron*step(.03,grate)*.67*sin(drain.y*112.2)*slots;
  float oxidation=smoothstep(.42,.67,.53*grain.b+.27*fine.r+.2*sand.r+.15*grooves);
  s.colour=mix(s.colour,vec3(.113,.047,.021)*(.48+sand.r),iron*oxidation*(1.-slots));
  s.metal=(.64-.5*oxidation)*iron;
  s.rough=mix(s.rough,0.52,iron);
  s.depth=mix(s.depth,-0.012*grooves,iron);
  s.ao=mix(s.ao,1.-0.85*slots,iron);
  s.colour*=1.-0.9*gSeam(abs(max(grate,-lid)),0.009);
  float curb=p.x-0.74;
  float high=smoothstep(-0.01,0.01,curb);
  float joint=min(abs(curb-0.19),abs(mod(p.y,0.92)-0.46));
  if(curb>0.19) joint=min(joint,abs(mod(curb-0.19,0.65)-0.325));
  float seam=gSeam(joint,0.006);
  s.colour=mix(s.colour,mix(vec3(0.32,0.288,0.24),vec3(0.23,0.2,0.17),step(0.19,curb))*(0.36+1.22*sand.r)*(1.-0.78*seam),high);
  s.ao*=0.47+0.53*smoothstep(-0.02,0.08,abs(curb));
  s.depth=mix(s.depth,-0.008*seam,high);
`)
// Match the primary crack network above. Individual pieces sink to
// different levels and crumble at their perimeter.
function subsidence(x,z) {
  const fall = (1 - smooth(0.26, 1.14, Math.abs(x))) * (1 - smooth(1.6, 3.8, Math.abs(z)))
  if (!fall || (x < -0.35 && Math.abs(z+1.7)<0.74)) return 0
  const warp = (u,v) => 4.8 * (u + 0.022*Math.sin(v*12 + Math.sin(u*7)) + 0.009*Math.sin(v*29))
  const u = warp(x,z), v = warp(z,x)
  let first = Infinity, second = Infinity, sink = 0
  for (let i=Math.floor(u)-1; i<=Math.floor(u)+1; i++)
    for (let j=Math.floor(v)-1; j<=Math.floor(v)+1; j++) {
      const [a,b,c] = hash4(i,j,772)
      const d = (i+0.1+0.8*a-u)**2 + (j+0.1+0.8*b-v)**2
      if (d < first) {
        second = first
        first = d
        sink = c
      } else second = Math.min(d,second)
    }
  const edge = Math.sqrt(second) - Math.sqrt(first)
  return fall * (0.011*sink*sink + 0.007*(1-smooth(0,0.18,edge)))
}
broken.swell = (x, z) => {
  const u=x+.035*Math.sin(19*z+4*x)+.014*Math.sin(47*z-17*x)
  const edge=Math.min(Math.hypot(u*1.34,z*.88),
    Math.hypot((u+.159)*1.29,(z+.211)*.81)+.115,
    Math.hypot((u-.129)*.94,(z-.122)*1.51)+.134)
  const curb = 0.045 * smooth(0.714, 0.764, x)
  const drain = Math.max(Math.abs(x-0.48)-0.196,Math.abs(z+0.78)-0.26)
  const lid = Math.hypot(x+0.92,z+0.03)-0.315
  const sag = subsidence(x,z) * smooth(0,0.085,Math.min(drain,lid,0.74-x))
  if (edge > .55) {
    const main=Math.max(Math.abs(x+.9)-.55,Math.abs(z+1.7)-.74)
    const corner=Math.max(Math.abs(x+.39)-.248,Math.abs(z+2.09)-.324)
    const cut=Math.min(main,corner)
    if (cut>.12) return curb-sag
    const seam=1-smooth(.008,.066,Math.abs(cut))
    const roll=(1-smooth(-.09,.03,cut))*(.004+.006*swellNoise(x*3,z*3,348))
    return curb-sag+roll-.009*seam
  }
  const rim = edge + 0.16 * (swellNoise(x*7,z*7,733)-0.5) + 0.065 * (swellNoise(x*22,z*22,734)-0.5)
  const shelf=.017*(1-smooth(.292,.355,rim))
  const bowl=.027*(1-smooth(.177,.286,rim))
  return curb-sag*smooth(.25,.4,edge)-shelf-bowl
}
broken.dress=gutterDebris
streets.push(broken)

// One 38 mm groove on the inside of each running head.
streets.find(surface => surface.name === 'tramJunction').depth = (x,z) => {
  const groove = (position, centre) => Math.abs(Math.abs(Math.abs(position) - centre) - 0.6985)
  const d = Math.min(groove(x,1.62),groove(0.28*x + 0.96*z,1.59))
  return d < 0.019 ? -0.012 : 0
}
