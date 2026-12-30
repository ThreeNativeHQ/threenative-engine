// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { cell } from './bake.js'
import { smooth } from './base.js'

// The first generation splits the whole sheet. Sample in metres so
// the joint survives even when narrower than one baked texel.
// An intermittent wash strips the brittle skin in lobes along the bed.
export function stripping(x, z) {
  const d = Math.abs(x + 1.21 * Math.sin(.84 * z + .37 * x) + .28 * Math.sin(3 * z) - .45)
  const lobe = .41 * Math.sin(.73 * x + .56 * z) + .38 * Math.sin(2.31 * x - .35 * z)
  return smooth(.02, .87, Math.max(.92 - d, lobe) + .39 * Math.sin(1.7 * z + x) + .18 * Math.sin(8 * x - 5 * z))
}

export function fissure(x, z) {
  const c = cell(x + .012 * Math.sin(13 * z + 4 * x) + .003 * Math.sin(77 * z),
    z + .02 * Math.sin(9 * x + 2 * z) + .004 * Math.sin(55 * x), .49, .98)
  const w = .004 + .006 * (c.h[2] + c.runner[2])
  return (1 - stripping(x, z)) * (1 - smooth(.28 * w, w, c.edge))
}

export const shrinkage = `
    vec2 q=(p+vec2(.012*sin(13.*p.y+4.*p.x)+.003*sin(77.*p.y),
                   .02*sin(9.*p.x+2.*p.y)+.004*sin(55.*p.x)))/.49;
    vec3 first=vec3(4.), second=first;
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
      vec2 o=vec2(i,j);
      vec3 h=hash4(ivec2(floor(q)+o),239u).xyz;
      vec3 v=vec3(fract(q)-o-.01-.98*h.xy,h.z);
      if(dot(v.xy,v.xy)<dot(first.xy,first.xy)){second=first;first=v;}
      else if(dot(v.xy,v.xy)<dot(second.xy,second.xy)) second=v;
    }
    float joint=.245*(length(second.xy)-length(first.xy));
    float gap=.004+.006*(first.z+second.z);
    float blur=.42*gFp;
    float cut=(1.-smoothstep(.28*gap-blur,gap+blur,joint))*gap/max(gap,blur);
    float scour=abs(p.x+1.21*sin(.84*p.y+.37*p.x)+.28*sin(3.*p.y)-.45);
    float lobe=.41*sin(.73*p.x+.56*p.y)+.38*sin(2.31*p.x-.35*p.y);
    float loss=smoothstep(.02,.87,max(.92-scour,lobe)+.39*sin(1.7*p.y+p.x)+.18*sin(8.*p.x-5.*p.y));
    // Geometric plates already have a cut face. Only etch the floor.
    cut*=gState.x<0.?0.:1.-loss;
    float bank=gState.x<0.?0.:exp(-92.*abs(joint-gap))*(1.-smoothstep(.007,.026,gFp));
    s.slope=s.slope*.34+normalize(first.xy-second.xy)*(.22*bank-.89*cut);
    // Secondary drying follows flaws within a plate and stops in damp clay.
    #if LEVEL > 0
    if(gFp<.014){
      vec2 split=mat2(.8,.6,-.6,.8)*q*3.47+.13*grit.gb;
      // Fine discontinuities deflect the crack tip.
      vec2 flaw=gTex(p*6.37,6.37).rg-.5;
      split+=.067*flaw+.026*sin(51.*q.yx);
      vec2 pair=vec2(4.);
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 o=vec2(i,j);
        float r=length(fract(split)-o-hash4(ivec2(floor(split)+o),1210u).xy);
        pair=vec2(min(pair.x,r),min(pair.y,max(pair.x,r)));
      }
      // Secondary fractures propagate inward from the free wall
      // until the local stress falls below the drying threshold.
      float tension=1.-smoothstep(.004,.107,joint);
      float dry=(1.-loss)*(gState.x<0.?smoothstep(.26,.69,-gState.x):.19)*smoothstep(.32,.68,.39*first.z+.37*grit.b+.37*tension);
      float hair=dry*(1.-smoothstep(.0,.034+gFp*7.,pair.y-pair.x))*(1.-smoothstep(.002,.014,gFp));
      float opening=pair.y-pair.x;
      float rim=exp(-19.*opening)*dry*(1.-smoothstep(.004,.014,gFp));
      s.slope+=rim*(grit.rg-.5)*.81;
      // Third generation fractures start near a secondary split and
      // terminate where the drying front has not reached the surface.
      if(gFp<.005 && dry>.04){
        vec2 micro=mat2(.6,-.8,.8,.6)*split*3.23+.21*flaw;
        vec2 limits=vec2(4.);
        for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
          vec2 o=vec2(i,j);
          float d=length(fract(micro)-o-hash4(ivec2(floor(micro)+o),1430u).rg);
          limits=vec2(min(limits.x,d),min(limits.y,max(limits.x,d)));
        }
        float front=dry*(1.-smoothstep(.04,.44,opening-.24*flaw.x));
        float vein=front*(1.-smoothstep(.003,.051+13.*gFp,limits.y-limits.x));
        hair+=.69*vein*(1.-hair)*(1.-smoothstep(.001,.005,gFp));
        s.slope+=vein*flaw;
      }
      s.lit*=1.-.61*hair;
      s.ao*=1.-.83*hair;
      s.colour*=1.-.51*hair;
    }
    #endif
    if(gState.x<0.) s.ao*=min(1.,-gState.x);
    vec3 crumbs=gTex(p*3.13+.47*grit.gb,3.13);
    s.colour*=.69+.66*stain.r;
    s.colour=mix(s.colour,vec3(.245,.148,.085)*(.51+.94*crumbs.b),loss);
    s.slope+=loss*(crumbs.rg-.5)*1.13;
    #ifdef EARTH_CONTACT
    if(gState.x>=0.){
      float under=texture2D(earthContact,(gWp.xz-gBox.xy)/gBox.zw).r;
      s.ao*=1.-.69*under;
      s.lit*=1.-.29*under;
    }
    #endif
    s.depth=min(s.depth,-.018*cut);
    // Fines settle in sheltered recesses, partially filling the opening.
    float clayDust=cut*smoothstep(.22,.74,.58*crumbs.r+.42*grit.b);
    s.colour=mix(s.colour,vec3(.39,.246,.151)*(.5+crumbs.b),clayDust);
    cut*=1.-.53*clayDust;
    s.ao*=1.-.84*cut;
    s.lit*=1.-.72*cut;
    s.colour*=(.73+.43*first.z)*(1.-.49*cut-.13*lip-.17*bank);
`
