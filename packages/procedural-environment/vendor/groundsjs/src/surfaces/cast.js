// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to share the concrete mix and corner settlement between road types.
import { smooth } from './base.js'

// The same diagonal marks the fracture in the finish and the corner
// that settles on the supporting mesh. The panel coordinates are centred.
export function cornerFault(t, w, d) {
  const u = w * .5 - Math.sign(t.h[2] - .5) * t.u
  const v = d * .5 - Math.sign(t.h[3] - .5) * t.v
  return u * (.61 + .82 * t.h[0]) + v - .14 - .29 * t.h[1]
}

export function slabLevel(t, w, d, road) {
  const sink = road && t.h[0] > .52 ? .024 * (1 - smooth(-.067, .023, cornerFault(t, w, d))) : 0
  return -sink + (road ? .036 : .008) * (-.7 * t.h[1] + (t.h[2] - .5) * t.u / w + (t.h[3] - .5) * t.v / d)
}

// Red is the paste tone, blue the share of eroded paste. The two
// mineral fractions use different orientations and millimetre scales.
export const fieldMix = `
  vec2 q=p*4.13+.053*stain.gb+.039*(grit.rg-.5);
  vec4 chip=textureGrad(gWashed,q,gDx*4.13,gDy*4.13);
  mat2 turn=mat2(.8,.6,-.6,.8);
  vec4 pin=textureGrad(gMineral,turn*p*2.83,turn*gDx*2.83,turn*gDy*2.83);
  float aggregate=smoothstep(.04,.31,chip.a)*bakedPixel.b;
  float pit=(1.-smoothstep(.082,.20,pin.r))*smoothstep(.33,.68,grit.b);
  vec3 cement=vec3(.439,.422,.405)*(.70+.52*bakedPixel.r+.10*(stain.b-.5));
  vec3 quartz=mix(vec3(.092,.083,.073),vec3(.69,.66,.61),smoothstep(.19,.79,chip.r));
  s.colour=mix(cement,quartz,aggregate)*(1.-.67*pit);
  s.slope=bakedSlope*.48+(chip.gb-.502)*aggregate*.94+(pin.gb-.5)*.25;
  s.rough=.88-.18*aggregate+.07*pit;
  s.ao=1.-.42*pit-.32*bakedPixel.a; s.lit=1.-.16*bakedPixel.a;
  s.pores=.38;
`
// Expose a second, finer fraction of the mix between the large chips.
export const washedFinish = `
  vec4 fines=textureGrad(gMineral,p*2.7,gDx*2.7,gDy*2.7);
  float exposedGrit=smoothstep(.57,.74,fines.r)*(1.-.86*chip.a);
  s.colour=mix(s.colour,vec3(.61,.59,.56),face*exposedGrit*.74);
  s.slope=s.slope*.67+face*(fines.gb-.5)*.24;
`

// A shrinkage line with a wandering centre and tapering branches.
export const concreteFinish = `
  vec3 dust=gTex(p*4.83,4.83);
  float centre=p.x+.048*(grit.b-.5)+.011*(dust.r-.5)+.061*sin(p.y*2.);
  float line=abs(mod(centre+1.6,3.2)-1.6);
  float side=abs(mod(p.y+centre*.63+.014*dust.b+.44,.91)-.455);
  float cut=max(gSeam(line,.00085),gSeam(side,.00048)*(1.-smoothstep(.0,.24,line)));
  s.colour=mix(s.colour,vec3(.318,.309,.29)*(.62+.52*stain.r+.24*grit.b),.42);
  s.colour*=1.-.68*cut;
  s.slope*=.54;
  s.ao=mix(1.,s.ao,.52);
  s.depth=min(s.depth,-.002*cut);
  // Successive pours meet along interrupted saw cuts. Water wicks
  // out of the joints, carrying rust from old fixing holes.
  vec2 pitch=vec2(1.48,2.38);
  vec2 pour=p+vec2(.122,-.077);
  vec4 batch=hash4(ivec2(floor(pour/pitch)),630u);
  vec2 panel=mod(pour,pitch)-.5*pitch;
  vec2 edge=.5*pitch-abs(panel);
  float distanceToCut=min(edge.x,edge.y)+.004*(dust.r-.5);
  // A later pour can bridge the end of an earlier cut. Opposing
  // arrises shed different sized fragments under the same wheel.
  float along=edge.x<edge.y ? pour.y : pour.x;
  vec3 slurry=gTex(vec2(along*.69,distanceToCut*5.2),5.2);
  float seal=smoothstep(.43,.64,.59*slurry.r+.41*stain.g);
  // Integrate the narrow opening across the projected pixel. An intact
  // strip of old filler should close a run, not punctuate every few cm.
  vec2 footprint=.5*(abs(gDx)+abs(gDy));
  float span=max(.0004,edge.x<edge.y ? footprint.x : footprint.y);
  float kerf=.0023+.0017*slurry.g;
  float openCut=clamp((kerf-distanceToCut+span)/(2.*span),0.,1.)
    -clamp((-kerf-distanceToCut+span)/(2.*span),0.,1.);
  float saw=openCut*(1.-.67*seal);
  float shoulder=1.-smoothstep(.001,.012+span,distanceToCut);
  s.colour*=1.-.28*shoulder*(1.-seal);
  float seep=1.-smoothstep(.0,.11,distanceToCut+.063*(grit.b-.5));
  vec2 fixing=edge-vec2(.086,.093);
  float radius=length(fixing);
  float socket=(1.-smoothstep(.005,.009+gFp,radius))*step(.28,batch.b)*(.009/(.009+gFp));
  float rust=1.-smoothstep(.004,.064,length(fixing*vec2(1.32,.56))+.029*(dust.b-.5));
  float stainEdge=smoothstep(.34,.61,grit.g+.46*(stain.b-.5));
  // Stains follow the same downhill corner as the tilted pour.
  vec2 downhill=sign(.5-batch.rb);
  vec2 corner=.5*pitch-panel*downhill;
  float head=dot(corner,abs(batch.rb-.5)+.095);
  float runoff=head+.081*(grit.b-.5)+.022*(dust.g-.5);
  float pool=1.-smoothstep(.082,.122,runoff);
  float tide=1.-smoothstep(.003,.017,abs(runoff-.108));
  float wick=seep*smoothstep(.32,.68,slurry.b+.31*(dust.g-.5));
  float oil=max(smoothstep(.59,.75,.65*stain.r+.35*grit.b+.14*seep),
    max(.87*pool+.12*tide,wick)*(1.-smoothstep(.15,.55,head)));
  s.colour*=1.-.28*tide*stainEdge;
  s.slope*=1.-.41*oil;
  s.colour*=.82+.31*batch.r;
  s.colour*=1.-.44*saw-.32*seep*stainEdge;
  s.colour*=mix(vec3(1.),vec3(.47,.403,.34),oil);
  s.colour=mix(s.colour,vec3(.166,.072,.037),rust*stainEdge*.65);
  s.colour*=1.-.91*socket;
  s.rough=mix(s.rough,.39,oil);
  s.ao*=1.-.54*socket-.24*saw;
  s.depth=min(s.depth,-.007*max(saw,socket));
  s.slope+=.46*shoulder*sign(panel)*step(edge,edge.yx)*(1.-smoothstep(.002,.012,span));
  // A chipped arris exposes aggregate. Follow the actual pour edge,
  // with shallow islands extending farther where the skin is weak.
  vec4 sand=textureGrad(gMineral,p*5.2,gDx*5.2,gDy*5.2);
  float fracture=.46*grit.b+.28*dust.g+.26*sand.r;
  float flake=smoothstep(.51,.68,.55*slurry.b+.31*grit.r+.14*batch.g);
  float lip=distanceToCut-.046*flake*(.43+.75*dust.b)-.009*(sand.b-.5);
  float cavity=(1.-smoothstep(-.001,.006+min(.004,gFp),lip))*flake*
    (1.-smoothstep(.004,.019,gFp));
  float debris=smoothstep(.49,.67,.67*sand.r+.33*dust.g);
  s.depth-=.004*cavity*(1.-.78*debris);
  s.colour=mix(s.colour,mix(vec3(.134,.111,.094),vec3(.39,.337,.26),debris),cavity);
  s.ao*=1.-.29*cavity*(1.-debris);
  s.slope+=cavity*(sand.gb-.5)*.62;
  float spall=1.-smoothstep(.0,.006+min(.004,gFp),distanceToCut-.035*(fracture-.52));
  spall*=smoothstep(.46,.61,fracture)*(1.-smoothstep(.012,.049,gFp));
  float shell=gSeam(abs(radius-.011+.002*(sand.r-.5)),.002)*step(.28,batch.b);
  float gravel=smoothstep(.47,.68,sand.r);
  vec3 core=mix(vec3(.073,.057,.044),vec3(.49,.426,.36),gravel);
  s.colour=mix(s.colour,core,spall);
  s.colour+=vec3(.21,.191,.17)*shell;
  s.slope+=spall*((sand.gb-.5)*.81+sign(panel)*step(edge,edge.yx)*.35);
  s.slope+=shell*sign(panel)*fixing/max(.001,radius)*.47;
  s.depth=min(s.depth,-.0028*spall);
  s.ao*=1.-.32*spall;
  s.rough=mix(s.rough,.86,spall);
`

// Resolve the outlines lost when the chip is smaller than a bake texel.
export const polishedFinish = `
  vec4 gritChip=textureGrad(gMineral,p*2.4,gDx*2.4,gDy*2.4);
  float dark=1.-smoothstep(.29,.385,gritChip.r);
  float light=smoothstep(.61,.71,gritChip.r);
  s.colour=mix(s.colour,vec3(.092,.077,.063),.72*dark);
  s.colour=mix(s.colour,vec3(.72,.67,.59),.64*light);
  // Sparse basalt chips in a finer matrix. Clip with three pairs of
  // planes in a rotated frame, keeping neighbouring chips disjoint.
  vec2 lattice=p/.036;
  vec4 seed=hash4(ivec2(floor(lattice)),916u);
  float size=.024+.192*pow(seed.z,5.);
  vec2 local=fract(lattice)-.5-(.91-2.55*size)*(seed.xy-.5);
  vec2 axis=vec2(cos(seed.w*6.28),sin(seed.w*6.28));
  vec2 grain=mat2(axis,vec2(-axis.y,axis.x))*local;
  grain.y*=.87+.34*seed.y;
  grain.x+=.38*grain.y*(seed.x-.5);
  float d=max(max(abs(grain.x),abs(grain.y)*1.32),abs(grain.x+.84*grain.y)*.86)-size;
  d=max(d,dot(grain,vec2(-.83,.77))-size*(.52+.58*seed.y));
  float aa=max(.009,.5*gFp/.036);
  float chip=(1.-smoothstep(-aa,aa,d+.058*(gritChip.b-.5)))*(1.-smoothstep(.006,.026,gFp));
  vec4 flour=textureGrad(gMineral,p*8.6,gDx*8.6,gDy*8.6);
  // Crushed screenings beneath the coarse basalt. The two cuts leave
  // a narrow broken facet, with the fine grain visible through the gaps.
  vec2 sieve=mat2(.8,.6,-.6,.8)*p/.0072+.93*(grit.gb-.5);
  vec4 batch=hash4(ivec2(floor(sieve)),943u);
  vec2 shard=fract(sieve)-.5-.56*(batch.xy-.5);
  shard.x+=.68*(batch.a-.5)*shard.y;
  float chipSize=.025+.15*batch.b;
  float faceDistance=max(abs(shard.x)+.39*abs(shard.y),abs(shard.y-.38*shard.x))-chipSize;
  float filterWidth=clamp(.51*gFp/.0072,.026,.55);
  float exposed=(1.-smoothstep(-filterWidth,filterWidth,faceDistance))*(1.-smoothstep(.003,.012,gFp));
  vec3 matrixColour=mix(s.colour,vec3(.49,.411,.343),.68);
  vec3 screening=mix(vec3(.045,.037,.029),vec3(.79,.75,.66),smoothstep(.2,.82,batch.a));
  matrixColour=mix(matrixColour,screening,exposed);
  matrixColour*=.39+1.22*gritChip.r;
  vec3 basalt=mix(vec3(.051,.049,.043),vec3(.174,.182,.194),seed.x);
  s.colour=mix(matrixColour,basalt*(.5+gritChip.b),chip)*(.15+1.70*flour.r);
  s.ao=mix(.96,1.,chip);
  s.slope+=.16*(flour.gb-.5);
  s.slope*=.24;
  s.rough=.31+.135*gritChip.a+.09*exposed-.13*chip;
`

// A damp seam colonises the recesses first. The highest clasts stay bare.
export const seamMoss = `
  vec3 tuft=gTex(p*3.1,3.1);
  vec3 colony=gTex(p*.19,.19);
  vec4 leaf=textureGrad(gMineral,p*5.7,gDx*5.7,gDy*5.7);
  float moisture=clamp(gI.g+gWet,0.,1.);
  float fringe=1.-smoothstep(.004,.064,mossDistance+.042*(tuft.b-.5));
  float cover=smoothstep(.43,.64,.41*colony.r+.29*tuft.g+.36*fringe+.49*moisture-.24*proud);
  float cushion=cover*smoothstep(.24,.56,leaf.r+.44*tuft.r-.19);
  float habitat=smoothstep(.35,.64,colony.b+.33*moisture+.18*(tuft.g-.5));
  float mat=mix(cover,cushion,.71)*habitat;
  vec3 shoots=mix(vec3(.041,.056,.013),vec3(.183,.216,.041),tuft.g)*(.31+1.35*leaf.r);
  s.colour=mix(s.colour*(1.-.23*cover),shoots,mat);
  s.depth=mix(s.depth,-.0015,mat);
  s.slope=mix(s.slope,(leaf.gb-.5)*.49+(tuft.gb-.5)*.27,mat);
  s.rough=mix(s.rough,.94,mat);
  s.ao=mix(s.ao,.84,mat);
`
