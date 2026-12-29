// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Final mineral detail in course coordinates. Use the same joint distance
// as the base finish so the growth stays in the keys as the layer rotates.
export const keyWeather = `
  vec4 dust=textureGrad(gMineral,p*2.9,gDx*2.9,gDy*2.9);
  vec3 fleck=gTex(p*4.85,4.85);
  float chip=smoothstep(0.64,0.74,dust.r*0.67+fleck.g*0.33);
  // Crushed limestone breaks through in islands where the skin wore off.
  vec2 mixCell=p/.009;
  vec4 clast=hash4(ivec2(floor(mixCell)),811u);
  vec2 corner=fract(mixCell)-.5-(clast.xy-.5)*.39;
  float radius=max(length(corner),abs(corner.x-.48*corner.y)*1.25);
  float exposed=smoothstep(.29,.64,.7*grit.b+.3*fleck.g);
  float aaStone=clamp(.54*gFp/.009,.05,.6);
  float stone=face*exposed*(1.-smoothstep(.26-aaStone,.26+aaStone,radius))*
    (1.-smoothstep(.004,.016,gFp));
  s.colour=mix(s.colour,vec3(.39,.381,.36)*(.25+1.23*clast.b),stone);
  s.slope+=stone*(corner+.3*(dust.gb-.5));
  s.rough=mix(s.rough,.72,stone);
  float bloom=smoothstep(0.635,0.73,0.6*grit.b+0.4*fleck.r+0.13*(dust.b-0.5));
  s.colour=mix(s.colour,vec3(0.5,0.49,0.43),face*max(chip,bloom*0.69));
`

export const firedEnds = `
  vec4 kiln=hash4(ivec2(floor(vec2(columnX,rowZ)/pitch)),592u);
  vec2 spot=offset-(kiln.rg-.5)*pitch*.87;
  vec3 glaze=gTex((p+kiln.gb)*12.31,12.31);
  float blister=length(spot*vec2(.73,1.))+.019*(grit.g-.5);
  float pits=(1.-smoothstep(.004,.012+.035*kiln.b,blister))
     *smoothstep(.53,.71,.58*glaze.b+.42*grit.g)*smoothstep(.48,.95,kiln.a);
  // Ochre cores through red iron oxide to dark vitrified ends.
  vec3 batch=gTex(p*.26,.26);
  float heat=.49*kiln.b+.36*batch.r+.15*grit.b;
  float flash=smoothstep(.57,.84,heat+.16*offset.x/pitch.x+.08*(glaze.g-.5));
  vec3 clay=mix(vec3(.56,.301,.147),vec3(.32,.095,.044),smoothstep(.19,.62,heat));
  clay=mix(clay,vec3(.094,.047,.048),flash);
  clay*=.63+.39*grit.r+.32*glaze.g;
  s.colour=mix(s.colour,clay,face*.79)*(1.-.41*pits);
  s.slope+=pits*(glaze.rg-0.5)*0.51;
  float loss=smoothstep(.0001,.002,bite+.002*corner)*(1.-smoothstep(.002,.012,distanceToJoint));
  s.colour=mix(s.colour,vec3(.183,.091,.042)*(.46+grit.r),loss*.7);
  s.slope+=loss*(fracture.gb-.5)*.81;
  // Vapour escapes through the cut ends. The fired skin blisters in
  // groups with a different penetration depth at each end of a brick.
  float reach=mix(kiln.r,kiln.a,step(0.,offset.x));
  float endZone=1.-smoothstep(.007,.028+.037*reach,edge.x+.018*(fracture.g-.5));
  vec4 ash=textureGrad(gMineral,p*5.6,gDx*5.6,gDy*5.6);
  vec3 froth=gTex(p*19.3,19.3);
  float foam=.5*froth.r+.26*ash.r+.24*fracture.b;
  float zone=face*endZone*smoothstep(.44,.84,reach)*smoothstep(.38,.72,glaze.r);
  // Fine inclusions extend over the face even on evenly fired bricks.
  float speck=face*smoothstep(.61,.74,ash.r+.24*(glaze.b-.5));
  s.colour*=.72+.56*ash.r-.38*speck;
  float crater=zone*smoothstep(.55,.69,foam)*(1.-smoothstep(.002,.011,gFp));
  float rim=zone*(1.-smoothstep(.0,.064,abs(.575-foam)));
  s.colour*=1.-.72*crater+.18*rim;
  s.colour=mix(s.colour,vec3(.118,.054,.03)*(.55+ash.r),crater*.62);
  s.depth-=.0017*crater;
  s.slope+=(ash.gb-.5)*.11+zone*(froth.gb-.5)*(.49+.76*rim);
  s.ao*=1.-.39*crater;
  s.rough=mix(.92,.51-.16*flash+.23*pits+.21*loss+.18*crater,face);
  // Capillary water leaves salts at the drying front. Deposition
  // follows the facing edges of adjacent bricks and breaks into powder.
  float wick=1.-smoothstep(.0,.043,distanceToJoint+.016*(grit.b-.5));
  float path=abs(p.x+.24*sin(p.y*.91)+.26*(batch.g-.5));
  float tread=1.-smoothstep(.15,.83,path+.26*(grit.r-.5));
  float damp=smoothstep(.43,.64,.59*batch.g+.25*grit.b+.16*batch.r);
  float crystals=smoothstep(.47,.69,.36*ash.r+.24*froth.b+.4*grit.g);
  float salt=damp*wick*(.18+.82*crystals)*(1.-tread)*face;
  s.colour=mix(s.colour,vec3(.69,.626,.499)*(.5+ash.r),salt*.81);
  float polish=face*tread*smoothstep(.21,.62,batch.b+.29*(grit.r-.5));
  s.rough=mix(s.rough,.389,polish)+.18*salt;
  s.colour*=1.-.21*polish;
  s.slope*=1.-.59*polish;
`

// Integrate the joint across the projected pixel along each course axis.
// A pixel spanning whole courses sees the mean grout fraction.
export const courseCoverage = `
  vec2 foot=max(vec2(0.36*width),0.5*(abs(gDx)+abs(gDy)));
  foot.x+=keySpread;
  float seam=0.64*width-0.0016*(grit.g-0.5);
  vec2 gap=clamp((seam-edge+foot)/(2.*foot),0.,1.)
          -clamp((-seam-edge+foot)/(2.*foot),0.,1.);
  gap=mix(gap,2.*seam/pitch,smoothstep(vec2(0.25),vec2(0.5),foot/pitch));
  float face=(1.-gap.x)*(1.-gap.y);
  vec2 side=sign(offset)*gap*(1.-gap)*(1.-smoothstep(vec2(width*0.45),vec2(width*2.),foot));
`
