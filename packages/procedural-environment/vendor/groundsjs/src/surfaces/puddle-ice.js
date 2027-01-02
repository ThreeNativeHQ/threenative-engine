// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { reliefGLSL, smooth } from './base.js'

const shape = { relief: .009, feature: .042, mean: .004 }
// A receding water level leaves thin shelves at successive contours.
export const puddleIce = {
  name: 'puddleIce', title: 'Terraced puddle ice', family: 'paved',
  step: { kind: 'snow', material: 'snow', hard: true }, relief: shape.relief,
  depth(x,z) {
    const u = x*.89 + .09*Math.sin(z*4) + .008*Math.sin(z*29)
    const v = z*.64 + .055*Math.sin(x*5) + .006*Math.cos(x*31)
    const level = Math.min(5.45,8*Math.hypot(u-Math.floor(u)-.5,v-Math.floor(v)-.5))
    return -.0016*(Math.floor(level)+smooth(.82,1,level%1))
  },
  glsl: /* glsl */ `
float puddleLevel(vec2 p) {
  vec2 q=p*vec2(.89,.64)+vec2(.09*sin(p.y*4.)+.008*sin(p.y*29.),.055*sin(p.x*5.)+.006*cos(p.x*31.));
  return min(5.45,8.*length(fract(q)-.5));
}
float puddleIceDepth(vec2 p) {
  float h=puddleLevel(p);
  return -.0016*(floor(h)+smoothstep(.82,1.,fract(h)));
}
${reliefGLSL('puddleIce',shape)}
// Stress cracks show most clearly where air collects below the shell.
float iceFracture(vec2 p){
  vec2 q=mat2(.81,.59,-.59,.81)*p*32.;
  ivec2 cell=ivec2(floor(q));
  vec2 f=fract(q);
  vec2 nearest=vec2(8.);
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    ivec2 off=ivec2(i,j);
    vec2 delta=vec2(off)+.13+.74*hash4(cell+off,697u).xy-f;
    float d=dot(delta,delta);
    nearest=vec2(min(d,nearest.x),min(nearest.y,max(d,nearest.x)));
  }
  float gap=sqrt(nearest.y)-sqrt(nearest.x);
  return 1.-smoothstep(.006,.019+gFp*28.,gap);
}
void puddleIceSurface(vec2 p, inout Surface s) {
  puddleIceRelief(p,s);
  vec3 cloud=gTex(p*.26,.26), grain=gTex(p*3.1,3.1);
  float rim=1.-smoothstep(.004,.028+gFp*3.,abs(fract(puddleLevel(p))-.91));
  float air=smoothstep(.72,.86,grain.b+.27*(cloud.g-.5));
  vec3 crystal=gTex(p*17.3+grain.rg*.74+cloud.gb*.63,17.3);
  air=air*.48+smoothstep(.76,.91,crystal.r)*.8;
  float frost=clamp(.85*rim*(1.-smoothstep(.004,.024,gFp))+air,0.,1.);
  s.colour=mix(mix(vec3(.12,.115,.104),vec3(.43,.51,.56),cloud.r),vec3(.7,.79,.81),frost);
  s.colour*=.82+.36*crystal.g;
  // Air lenses caught below a lifted plate and long tensile seams.
  vec3 ray=refract(normalize(gWp-cameraPosition),vec3(0.,1.,0.),1./1.31);
  vec2 travel=ray.xz/max(.5,-ray.y);
  // A thin shelf shows the silty bed. Deeper, compacted pockets
  // scatter more light and displace the bed further than trapped air.
  float basin=1.-smoothstep(.85,5.2,puddleLevel(p));
  float thickness=.002+.022*basin*(.39+.61*gWear)+.006*cloud.g;
  float scatter=1.-exp(-thickness*47./max(.55,-ray.y));
  vec3 mud=vec3(.122,.082,.051)*(.54+grain.b+.68*crystal.g);
  s.colour=mix(mud,s.colour,max(frost,scatter));
  vec2 trap=mat2(.8,.6,-.6,.8)*(p+travel*thickness*.31)*18.+.075*grain.rg;
  vec4 bubble=hash4(ivec2(floor(trap)),192u);
  vec2 radial=(fract(trap)-.5+.46*(bubble.xy-.5))*vec2(.88,1.31);
  float lens=length(radial);
  float radius=.037+.17*bubble.z*bubble.z;
  float gas=(1.-smoothstep(radius*.71,radius+.025+gFp*10.,lens))*smoothstep(.48,.81,bubble.w+.39*(cloud.g-.5));
  float seam=abs(fract(dot(p,vec2(2.81,1.24))+.28*sin(p.x*7.+p.y*4.)+.36*cloud.r+.043*grain.b)-.5);
  float split=(1.-smoothstep(.001,.005+gFp*2.,seam))*smoothstep(.34,.62,cloud.b);
  // A narrow pocket of sediment under one side of the open seam.
  float wetLip=smoothstep(.002,.008,seam)*(1.-smoothstep(.008,.025,seam));
  s.colour*=1.-.52*wetLip*smoothstep(.32,.68,cloud.b)*(1.-smoothstep(.003,.009,gFp));
  float bevel=gas*smoothstep(radius*.4,radius,lens);
  float satellite=length(radial+vec2(.14,-.11));
  gas=max(gas,(1.-smoothstep(.022,.058+gFp*5.,satellite))*smoothstep(.82,.98,bubble.w)*.82);
  float white=(1.-smoothstep(.005,.021,gFp))*min(1.,gas*(.54+.43*smoothstep(0.,radius,lens))+.83*split);
  s.colour=mix(s.colour,vec3(.91,.97,1.),white);
  s.rough=.09+.26*frost+.12*cloud.b;
  s.slope+=(grain.rg-.5)*(.025+.14*frost);
  s.slope+=bevel*.17*radial/radius;
  s.colour*=1.-bevel*.29*smoothstep(-radius,radius,radial.x+radial.y);
  float nearIce=1.-smoothstep(.0012,.0045,gFp);
  if(nearIce>0.){
    // Refracted litter below the shell. Keep crystals and fractures on top.
    vec2 bed=(p+travel*thickness)*7.+.038*(grain.rg-.5)+.011*(crystal.gb-.5);
    vec4 seed=hash4(ivec2(floor(bed)),947u);
    vec2 q=fract(bed)-.5+.13*(seed.xy-.5);
    float a=seed.z*6.283;
    q=mat2(cos(a),sin(a),-sin(a),cos(a))*q;
    q.y+=q.x*q.x*.31;
    float blade=length(q*vec2(2.85,5.9))+.16*abs(q.x)+.16*(crystal.g-.5);
    float leaf=(1.-smoothstep(.85,1.04,blade))*smoothstep(.63,.86,seed.w);
    float rib=1.-smoothstep(.003,.018,abs(q.y));
    float veins=1.-smoothstep(.01,.08,abs(fract((q.x-abs(q.y)) * 11.)-.5));
    vec3 litter=vec3(.21,.081,.026)*(.53+.74*crystal.r+.65*rib+.24*veins);
    float clearIce=(1.-white)*(1.-frost)*nearIce;
    s.colour=mix(s.colour,litter,(1.-.41*scatter)*leaf*clearIce);
    s.colour*=1.-.39*clearIce*smoothstep(.48,.79,grain.b+.27*cloud.g);
    float edge=fract(puddleLevel(p));
    float pocket=smoothstep(.49,.74,grain.r+.48*(cloud.g-.5)+.22*(crystal.g-.5));
    float line=iceFracture(p+.0012*crystal.rg+.011*grain.gb)*pocket;
    float undercut=smoothstep(.64,.88,edge)*(1.-smoothstep(.88,.94,edge));
    s.colour*=1.-nearIce*undercut*.45;
    s.colour+=nearIce*(.28*line+.14*rim);
    s.rough+=.21*nearIce*line;
    s.slope+=nearIce*(crystal.gb-.5)*(.24*line+.052*pocket);
  }
  s.pores=.02;
}`
}
