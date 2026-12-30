// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { flagSites } from './flag-sites.js'
import { cell } from './bake.js'
import { hash4 } from '../hash.js'
import { smooth } from './base.js'

const petals = `
  // Four lenses meet at the edge midpoints of a single square.
  // Leave a narrow unprinted margin inside its arris.
  vec2 local=abs(uv-.5)/.973;
  vec2 q=vec2(local.x,.5-local.y);
  float petal=max(length(q-vec2(0.5,0.)),length(q-vec2(0.,0.5)))-0.5;
  float ivory=(1.-smoothstep(-aa,aa,petal))*(1.-smoothstep(.5-aa,.5+aa,max(local.x,local.y)));
  vec3 pigment=mix(vec3(0.043,0.04,0.039),vec3(0.73,0.673,0.535),ivory);
  vec2 border=(abs(floor(cell)+.5)+sign(p)*(uv-.5)-vec2(6.,10.))*pitch;
  float rim=max(border.x,border.y);
  if(rim>0.){
    float t=border.x>border.y? p.y:p.x;
    float inkAA=max(0.0002,0.64*gFp);
    float u=mod(t,0.1)-0.05;
    float turn=mod(floor(t*10.),2.)*2.-1.;
    vec2 curl=vec2(u,(rim-0.1)*turn);
    float arc=length(curl)-0.05;
    float wave=turn*(curl.y>0.?arc:abs(u)-0.05);
    pigment=mix(vec3(0.39,0.103,0.04),vec3(0.64,0.42,0.18),smoothstep(-inkAA,inkAA,wave));
    pigment=mix(pigment,vec3(0.79,0.71,0.52),1.-smoothstep(0.008-inkAA,0.008+inkAA,abs(wave+0.016)));
    float bead=length(curl);
    float ink=max(abs(rim-0.1)-0.082,max(0.006-abs(wave),0.019-bead));
    pigment=mix(pigment,vec3(0.021),smoothstep(-inkAA,inkAA,ink));
    pigment=mix(pigment,vec3(0.79,0.71,0.52),1.-smoothstep(0.009-inkAA,0.009+inkAA,bead));
    if(rim>0.2) pigment=vec3(0.34,0.07,0.044);
  }
  float detail=1.-smoothstep(0.002,0.008,gFp);
  if(rim<0.2){
    // Pigment is pressed into one continuous tile under the wax.
    vec3 dust=gTex(p*9.76,9.76);
    vec4 grit=textureGrad(gMineral,p*4.6,gDx*4.6,gDy*4.6);
    float pore=smoothstep(.62,.79,.64*grit.r+.36*dust.g);
    pigment*=1.+detail*(.19*(dust.b-.5)+.28*(grit.r-.5)-.38*pore);
  }else if(id.b>0.78){
    vec2 delta=uv-id.rg;
    float angle=atan(delta.y,delta.x)+id.a*4.;
    angle+=0.24*sin(angle*3.+id.r*9.)+0.07*sin(26.*length(delta));
    float split=abs(sin(angle*(2.+floor(id.g*3.))))*length(delta);
    float fissure=1.-smoothstep(0.007,0.018+gFp*5.,split);
    pigment*=1.-0.87*fissure*detail;
  }
`
const roman = `
  float r=(floor(radius)+0.5)*pitch;
  float phase=((floor(cell.x)+0.5)/around-0.5)*24.+4.*r;
  float ring=r*8.;
  float diamond=abs(fract(phase)-0.5)+abs(fract(ring)-0.5);
  vec3 pigment=mix(vec3(0.68,0.58,0.423),mix(vec3(0.19,0.155,0.132),vec3(0.32,0.204,0.123),step(0.7,id.x)),smoothstep(0.48-aa,0.48+aa,diamond));
  if(r<0.28||r>1.75) pigment=vec3(0.54,0.426,0.29);
  if(radius<11.) {
    // An inset of square tesserae with a stepped eight-point star.
    vec2 k=abs(floor(cell));
    float star=min(max(k.x,k.y),.70710678*(k.x+k.y));
    pigment=mix(vec3(.59,.51,.363),vec3(.27,.143,.086),step(5.9,star)*step(star,7.2));
    if(length(k)<2.9) pigment=vec3(.43,.303,.151);
  }
  if(abs(r-1.72)<0.028) pigment=vec3(0.24,0.101,0.063);
`

// Keep entire tesserae at the broken edge of the roundel.
const surround = `
  // Lime fines migrate out of the worn centre. Deep seams fill
  // before the faces, leaving fragmentary traces of the old design.
  vec3 scour=gTex(p*1.67,1.67);
  vec4 dustBed=textureGrad(gMineral,p*6.4,gDx*6.4,gDy*6.4);
  float tread=1.-smoothstep(.19,.97,length(p+vec2(.13,-.04))+.49*(scour.g-.5));
  float powder=.58*scour.r+.28*pores.b+.14*dustBed.r;
  float veil=smoothstep(.35,.78,powder+.26*tread);
  float jointFill=(1.-face)*smoothstep(.18,.63,powder+.24*tread);
  float haze=.39*tread*veil+.095*veil;
  vec3 limeDust=vec3(.46,.382,.267)*(.72+.21*dustBed.r+.19*pores.g);
  s.colour=mix(s.colour,limeDust,max(.62*jointFill,haze));
  s.ao=mix(s.ao,.88,jointFill);
  s.slope=mix(s.slope,.31*(dustBed.gb-.5),jointFill);
  s.rough=mix(s.rough,.84,max(veil,jointFill));
  float loss=max(0.,sin(7.*p.x+2.*p.y)+0.51*cos(12.*p.y));
  if(r>1.82-0.13*loss-0.058*id.w){
    ${flagSites('p/0.38',0.86)}
    float joint=(second-first)*0.19;
    float halfPixel=max(0.003,0.5*gFp);
    float seam=0.005+0.004*(0.5-pores.r);
    float slab=1.-clamp((seam-joint+halfPixel)/(2.*halfPixel),0.,1.)
                  +clamp((-seam-joint+halfPixel)/(2.*halfPixel),0.,1.);
    s.depth=-0.004+(0.004-0.0014*flag.z)*slab;
    s.colour=mix(vec3(0.092,0.067,0.039),mix(vec3(0.29,0.225,0.16),vec3(0.56,0.47,0.37),flag.w),slab)
      *(0.33+0.94*n.r+0.42*pores.r);
    s.ao=0.59+0.41*slab;
    s.slope=(pores.gb-0.5)*0.19+(flag.xy-0.5)*0.044
      +(delta-nextDelta)*0.34*(1.-smoothstep(0.006,0.024,gFp))*(1.-smoothstep(0.002,0.012,joint));
    // Broken limestone gives way to soil washed against the outer
    // courses. Uncovered slab tips remain above the deposits.
    float limit=min(3.08-abs(p.x),p.y+4.05);
    float slope=limit+.63*(n.r-.5)+.19*(pores.b-.5);
    float buried=1.-smoothstep(-.08,.54,slope+.18*slab);
    float run=1.-smoothstep(.0,.053,joint+.025*(pores.g-.5));
    float lichen=smoothstep(.43,.64,n.b+.39*(pores.g-.5)+.1*run);
    float crust=max(buried,run*lichen*.71);
    vec4 grit=textureGrad(gMineral,p*3.1,gDx*3.1,gDy*3.1);
    vec3 fill=mix(vec3(.096,.061,.033),vec3(.074,.086,.021),lichen)*(.22+1.54*grit.r);
    s.colour=mix(s.colour,fill,crust);
    s.ao*=1.-.28*run;
    s.slope+=crust*.46*(grit.gb-.5);
    s.rough=.76+.19*crust;
    // The bedding survives beyond the last intact ring. Lime collects
    // in the neighbouring flag joints, leaving sockets in the broken bed.
    float radiusM=length(p);
    float toe=radiusM+.14*(n.g-.5)+.043*(pores.r-.5)+.018*(grit.b-.5);
    float lime=1.-smoothstep(1.86,1.906,toe-.033*run);
    float socket=(1.-smoothstep(1.76,1.83,r))*step(.46,id.g);
    float lip=socket*(1.-smoothstep(.0,.002+gFp,min(edge.x,edge.y)*pitch));
    vec3 mortar=vec3(.39,.313,.218)*(.24+.78*grit.r+.69*pores.r);
    s.colour=mix(s.colour,mortar*(1.-.26*socket),lime);
    s.depth=mix(s.depth,-.002-.0016*socket+.0011*lip,lime);
    s.ao=mix(s.ao,.89-.25*lip,lime);
    s.slope=mix(s.slope,.46*(grit.gb-.5)+.32*(pores.gb-.5),lime);
    s.rough=mix(s.rough,.92,lime);
  }
`

function inlay(name, title, pitch, design) {
  return {
    name,
    title,
    family: 'paved',
    step: { kind: 'stone', material: 'stone', hard: true },
    relief: 0.004,
    ...(design===roman ? {
      swell(x,z) {
        const radius=Math.hypot(x,z)
        if(radius<=1.82) return 0
        const slab=cell(x,z,.38)
        return smooth(1.82,2.1,radius)*(.022*(slab.h[2]-.5)-.013*(1-smooth(0,.026,slab.edge)))
      }
    } : {}),
    depth(x, z) {
      if (design === roman) {
        const east = x
        // A shared deformation carries both sides of each mortar line.
        // Leave the central keystone and the outer broken edge fixed.
        const worldRadius=Math.hypot(x,z)
        const drift=.0023*smooth(.018,.074,worldRadius)*(1-smooth(1.48,1.65,worldRadius))
        x+=drift*(.45*Math.sin(74*z+13*east)+.31*Math.sin(114*east-61*z))
        z+=drift*(.45*Math.sin(72*east-19*z)+.31*Math.sin(93*z+51*east))
        const radius = Math.hypot(x,z)
        if (radius < 11*pitch) {
          const i=Math.round(x/pitch), j=Math.round(z/pitch)
          const u=pitch*.5-Math.abs(x-i*pitch), v=pitch*.5-Math.abs(z-j*pitch)
          const corner=(u+v-.0038*hash4(i,j,401)[1])*.7071
          const edge=Math.min(11*pitch-radius,u,v,corner)
          return -0.004+(0.004-0.0009*hash4(i,j,401)[0])*smooth(0.0005,0.00165,edge)
        }
        const ring = Math.floor(radius / pitch)
        x = pitch * (Math.atan2(z, x) / (2 * Math.PI) + 0.5) * Math.round((ring + 0.5) * 2 * Math.PI)
        const loss = Math.max(0, Math.sin(7 * east + 2 * z) + 0.51 * Math.cos(12 * z))
        const id = hash4(Math.floor(x / pitch), ring, 401)
        if ((ring + 0.5) * pitch > 1.82 - 0.13 * loss - 0.058 * id[3]) {
          if(radius<1.82) return -.002 - (id[1]>.46 ? .0016 : 0)
          const slab = cell(east, z, 0.38)
          return -0.004 + (0.004 - 0.0014 * slab.h[2]) * smooth(0.002, 0.008, slab.edge)
        }
        z = radius
      }
      const i = Math.floor(x / pitch),
        j = Math.floor(z / pitch)
      let edge = pitch * Math.min(0.5 - Math.abs(x / pitch - i - 0.5), 0.5 - Math.abs(z / pitch - j - 0.5))
      if(design===petals) {
        const [a,b,c,d]=hash4(i,j,401)
        const u=Math.abs(x-pitch*(i+(c>=.5 ? 1 : 0)))
        const v=Math.abs(z-pitch*(j+(d>=.5 ? 1 : 0)))
        if (b>.88) {
          const run=u*(.44+1.53*a)
          edge=Math.min(edge,Math.max(run+v,.62*run+1.58*v-.004)-.022*(b-.88)/.12)
        }
      }
      return -0.004 + (0.004 - 0.0009 * hash4(i, j, 401)[0]) * smooth(0.0005, 0.00165, edge)
    },
    glsl: `void ${name}Surface(vec2 p,inout Surface s){
      const float pitch=${pitch};
      vec2 cell=p/pitch;
      ${design===roman ? `
        float distM=length(p);
        float drift=.0023*smoothstep(.018,.074,distM)*(1.-smoothstep(1.48,1.65,distM));
        cell+=drift/pitch*(.45*sin(vec2(74.*p.y+13.*p.x,72.*p.x-19.*p.y))
          +.31*sin(vec2(114.*p.x-61.*p.y,93.*p.y+51.*p.x)));
        float radius=length(cell);
        float around=floor((floor(radius)+0.5)*6.2831853+0.5);
        cell=radius<11. ? cell+0.5 : vec2(around*(atan(cell.y,cell.x)/6.2831853+0.5),radius);
      ` : ''}
      vec2 uv=fract(cell);
      vec4 id=hash4(ivec2(floor(cell)),401u);
      float aa=max(0.0001,gFp*4.);
      ${design}
      vec3 n=gTex(p*0.35,0.35), pores=gTex(p*5.,5.);
      vec2 edge=0.5-abs(uv-0.5);
      float d=min(edge.x,edge.y)*pitch;
      ${design===roman ? 'if(radius<11.) d=min(min(d,(11.-radius)*pitch),.7071*((edge.x+edge.y)*pitch-.0038*id.y));' : ''}
      ${design===petals ? `
        // A diagonal break across one corner and smaller chips along
        // unsupported glaze edges expose the red cement body.
        vec2 corner=abs(uv-step(.5,id.zw))*pitch;
        float run=corner.x*(.44+1.53*id.x);
        float breakLine=id.y>.88 ? max(run+corner.y,.62*run+1.58*corner.y-.004)
          -.022*(id.y-.88)/.12 : pitch;
        vec4 stone=textureGrad(gMineral,p*5.4,gDx*5.4,gDy*5.4);
        float tooth=.0038*(stone.r-.5)+.0031*(pores.b-.5);
        // Isolate impact scars in tile space so repeated mineral samples
        // cannot stamp a notch at every meeting of the joints.
        vec4 impact=hash4(ivec2(floor(cell)),791u);
        float along=edge.x<edge.y ? uv.y : uv.x;
        float hit=1.-smoothstep(.006,.021+.085*impact.z,abs(along-impact.x));
        float nick=.009*hit*smoothstep(.47,.78,.4*pores.g+.35*stone.b+.25*impact.y);
        float lip=min(breakLine,d-nick)+tooth;
        float exposed=1.-smoothstep(.001,.004+gFp,lip);
        exposed*=(1.-smoothstep(.004,.016,gFp))*smoothstep(.22,.62,pores.g+.28*(id.r-.5));
        pigment=mix(pigment,vec3(.29,.169,.092)*(.28+1.36*stone.r),exposed);
        d=min(d,lip);
      ` : ''}
      d-=0.0016*max(0.,pores.b-0.43);
      float farFade=smoothstep(0.15,0.55,gFp/pitch);
      float face=mix(smoothstep(0.0005,0.00165+gFp*0.21,d),1.-0.004/pitch,farFade);
      ${design===roman ? `
        float wear=smoothstep(0.58,0.78,n.g+0.18*(pores.r-0.5));
        pigment=mix(pigment,vec3(0.44,0.366,0.25),wear);
        face*=1.-wear*mix(step(0.82,id.z),0.18,farFade);
      ` : ''}
      s.depth=-0.004+(0.004-0.0009*id.x)*face;
      s.colour=mix(vec3(0.1,0.081,0.066),pigment*mix(0.83+0.34*id.y,1.,farFade),face)*(0.58+0.57*n.r+0.25*pores.r);
      s.slope=(id.zw-0.5)*0.033+(pores.gb-0.5)*0.086;
      s.ao=0.57+0.43*face;
      s.rough=0.47+0.29*(n.b-0.5);
      s.slope*=1.-0.72*farFade;
      vec2 bevel=sign(uv-0.5)*(0.27*(1.-smoothstep(0.001,0.004+gFp,edge*pitch))*(1.-farFade));
      ${design===roman ? `
        vec2 radial=p/max(length(p),0.0001);
        if(radius>=11.) bevel=mat2(-radial.y,radial.x,radial)*bevel;
      ` : ''}
      s.slope+=bevel;
      ${design===petals ? `
        s.slope+=exposed*(stone.gb-.5)*.81;
        s.ao*=1.-.24*exposed;
      ` : ''}
      ${design===petals ? `
        vec3 scrape=gTex(p*vec2(2.6,.68),2.6);
        float lane=abs(p.x+.17*sin(p.y*1.1)+.26*(n.g-.5));
        float feet=1.-smoothstep(.09,.85,lane);
        float rub=feet*smoothstep(.22,.71,.45*scrape.r+.38*n.r+.17*pores.b);
        float chalk=smoothstep(.55,.74,.43*scrape.b+.32*pores.g+.25*stone.r+.12*rub);
        float scuffed=clamp(.24*rub+.47*chalk+.18*exposed,0.,1.)*face;
        vec3 clay=vec3(.31,.259,.196)*(.44+1.12*stone.r);
        s.colour=mix(s.colour,clay,scuffed);
        s.colour*=mix(vec3(.89,.84,.77),vec3(1.05,1.08,1.12),id.z);
        s.rough=mix(.43+.12*(id.g-.5),.208,rub)+.32*scuffed+.17*exposed;
        s.slope*=1.-.39*rub;
      ` : ''}
      ${design===roman ? surround : ''}
    }`
  }
}
export const inlays = [inlay('encaustic', 'Encaustic carpet', 0.2, petals), inlay('romanMosaic', 'Roman roundel', 0.021,
  roman)]
