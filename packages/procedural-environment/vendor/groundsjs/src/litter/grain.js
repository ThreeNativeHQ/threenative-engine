// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for lit leaf margins, branching veins and silt on pressed leaves.
// Evaluate veins on the curled blade itself. Local coordinates stay attached
// to the instance, while world-space pores break up repeated silhouettes.
export function grain(shader, laid = false) {
  const varying='varying vec3 vPiece, vBed; varying float vBlade, vPressed;\n'
  const attributes=laid?'attribute vec3 leafState;\n':'attribute float blade;\n'
  const piece=laid ? `
    vPiece=vec3(uv.x,leafState.z,uv.y);
    #ifdef USE_INSTANCING
      vBlade=4.;
      vPressed=0.;
    #else
      vBlade=leafState.y;
      vPressed=leafState.x;
    #endif` : `
    vBlade=blade;
    vPressed=0.;
    #ifdef USE_INSTANCING
      if(blade==1. || (blade>=3. && blade<3.5)){
        float heightRatio=length(instanceMatrix[1].xyz)/max(.00001,length(instanceMatrix[0].xyz));
        vPressed=1.-smoothstep(.15,.55,heightRatio);
      }
    #endif
    vPiece=(blade==2.||blade==6.||blade<0.)?vec3(uv.x,0.,uv.y):position;`
  shader.vertexShader=varying+attributes+shader.vertexShader.replace(
    '#include <begin_vertex>', `#include <begin_vertex>
    ${piece}
    #ifdef USE_INSTANCING
      vBed=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
    #else
      vBed=(modelMatrix*vec4(position,1.)).xyz;
    #endif`)
  shader.fragmentShader=varying+`
    float speck(vec2 p){
      vec3 q=fract(p.xyx*.1031);
      q+=dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float grainAt(vec2 p){
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(speck(i),speck(i+vec2(1,0)),f.x),
                 mix(speck(i+vec2(0,1)),speck(i+1.),f.x),f.y);
    }
    // Blend orthogonal sections over steep root flanks. A single
    // overhead projection pulls short moss fibres into vertical stripes.
    float rootGrain(vec3 p,vec3 w){
      return dot(w,vec3(grainAt(p.yz),grainAt(p.zx),grainAt(p.xy)));
    }
  `+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec2 grainPlane=vBed.xz+vBed.y*vec2(.36,.88);
    float pores=grainAt(grainPlane*900.);
    float stain=grainAt(grainPlane*94.)*.6+pores*.4;
    float closeUp=1.-smoothstep(.001,.005,length(fwidth(grainPlane)));
    float relief=0.;
    float mark=.53+.85*stain;
    ${laid ? 'float midrib=0., lateral=0.;' : ''}
    float wax=${laid ? '(.91+.09*smoothstep(.35,.68,stain))' : '.94'}*vPressed;
    diffuseColor.rgb*=mix(vec3(1.),${laid ? 'vec3(.41,.37,.35)' : 'vec3(.48,.37,.31)'},vPressed);
    if(vBlade>5.5){
      vec2 fibre=vec2(vPiece.x*8.,vPiece.z*10.+.46*stain);
      float streak=grainAt(fibre+vec2(.31*stain,.22*pores));
      mark=.18+.96*streak+.57*stain;
    }else if(vBlade>4.5){
      // A scaly cone needs the rims to catch light independently of
      // the dark core. Avoid wood stripes across the bracts.
      float radius=length(vPiece.yz-vec2(.31,0.));
      float rim=smoothstep(.15,.32,radius);
      mark=.58+.69*rim+.44*stain;
      diffuseColor.rgb*=mix(vec3(.86,.74,.66),vec3(1.34,1.29,1.16),rim);
      wax=.28*rim;
    }else if(vBlade>3.5){
      float fluting=cos(36.*vPiece.z+1.6*vPiece.x);
      mark=.76+.37*stain+.085*fluting+.12*vPiece.x;
    }else if(vBlade>2.5){
      vec2 q=vPiece.xz+vec2(.16,0.);
      float d=length(q);
      float a=atan(q.y,q.x);
      // Match the five lobe maxima of the deformed fan in forms.js.
      float angle=abs(a);
      float delta=min(angle,min(abs(angle-1.1519173),abs(angle-2.0943951)));
      float vein=delta*d;
      // The narrow stalk continues the central rib through the sinus.
      if(q.x<0.) vein=min(vein,abs(q.y));
      float branch=abs(fract(15.*d-7.*vein+.23*sin(7.*a+vBlade))-.5);
      ${laid ? `midrib=1.-smoothstep(.002,.021-.015*min(d,1.),vein);
      float forks=abs(fract(10.5*d-5.8*vein+.16*sin(17.*vein+4.*d))-.5);
      lateral=(1.-smoothstep(.016,.117,forks))*(1.-smoothstep(.05,.21,vein));` : ''}
      mark+=.44*(1.-smoothstep(.002,.016-.012*min(d,1.),vein));
      mark+=.18*(1.-smoothstep(.01,.085,branch))*(1.-smoothstep(.03,.23,vein));
      mark*=.39+.61*smoothstep(.15,.35,stain);
    }else if(vBlade>1.5){
      vec2 leaf=vec2(vPiece.x,abs(vPiece.z));
      // Limit each rib to its own lobe. Curved lateral veins join the
      // main rib at intervals and fade into the outer tissue.
      float r=length(leaf);
      float bend=grainAt(vBed.xz*9.);
      float side=abs(leaf.x-(.21+.28*bend)*leaf.y-.043*sin(5.*leaf.y))+.6*max(0.,r-.62);
      float heel=abs(leaf.x+.81*leaf.y)+max(0.,r-.32);
      float mid=min(leaf.y+max(0.,-leaf.x),min(side,heel));
      // Secondary veins branch at changing angles on successive ribs.
      float path=r*7.-mid*(3.1+.92*bend)+.17*sin(18.*mid+6.*r);
      float minor=abs(fract(path)-.5);
      float split=abs(fract(path+1.9*max(0.,mid-.074))-.5);
      mark=.65+.66*stain+.21*(1.-smoothstep(.0,.065,minor));
      // Preserve the narrowing vein under a screen pixel at eye level.
      float width=.021-.015*min(r,1.);
      float footprint=min(.11,fwidth(mid)*.55);
      float rib=(1.-smoothstep(.001,width+footprint,mid))*width/(width+.38*footprint);
      float network=(1.-smoothstep(.005,.062,minor))*(1.-smoothstep(.03,.24,mid));
      float fork=(1.-smoothstep(.005,.051,split))*smoothstep(.075,.1,mid)
        *(1.-smoothstep(.12,.22,mid));
      diffuseColor.rgb+=vec3(.068,.102,.026)*(rib+.31*network+.18*fork)*(.62+.52*bend);
      // Exposed patches abrade first. Waxy islands survive on the
      // sheltered tissue alongside the branching ribs.
      // A folded margin exposes the matte underside. Copper damage
      // follows the most exposed tips, interrupted by surface pores.
      float bruise=smoothstep(.33,.56,r)*smoothstep(.59,.8,.67*bend+.33*stain);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.21,.086,.038),bruise);
      if(!gl_FrontFacing) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.26,.32,.16),.58);
      float scuff=smoothstep(.22,.62,grainAt(leaf*8.+stain*.37));
      wax=gl_FrontFacing?clamp(.54+.37*(1.-scuff)+.12*bend-.19*rib,0.,.97):.16;
      relief+=closeUp*(.00032*rib+.00008*network+.00004*fork+.000045*(pores-.5)*scuff);
    }else if(vBlade>.5){
      float rib=abs(vPiece.z);
      float side=abs(fract(7.*vPiece.x-4.*rib+.12*sin(13.*rib))-.5);
      ${laid ? `midrib=1.-smoothstep(.001,.016-.008*(vPiece.x+.5),rib);
      lateral=1.-smoothstep(.014,.081,side);` : ''}
      mark+=.38*(1.-smoothstep(.002,.012,rib))+.23*(1.-smoothstep(.01,.055,side));
      mark*=.4+.6*smoothstep(.15,.34,stain);
      diffuseColor.g*=.76+.43*stain;
    }else{
      vec2 fibre=vec2(vPiece.x*9.,(vPiece.z+vPiece.y)*220.);
      if(vBlade< -1.5){
        vec3 face=cross(dFdx(vBed),dFdy(vBed));
        vec3 weight=abs(face)/max(1.e-12,dot(abs(face),vec3(1.)));
        float knot=rootGrain(vBed*19.,weight);
        float plate=rootGrain(vBed*63.+knot*1.6,weight);
        float fleck=rootGrain(vBed*175.+plate,weight);
        float split=smoothstep(.61,.78,plate*.8+fleck*.2);
        relief=.0017*plate+.0009*fleck-.0021*split;
        diffuseColor.rgb*=.72+.36*fleck+.26*knot-.21*split;
        // Use the exposed face to carry the damp seam up the shady
        // side. Avoid a level green stripe around the whole trunk.
        float shade=dot(face,vec3(.86,0.,-.51))/max(length(face),1.e-9);
        float mat=rootGrain(vBed*9.,weight)+.24*plate+.15*fleck;
        float moss=smoothstep(.57,.84,mat)*smoothstep(-.24,.52,shade);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.061,.098,.019)*(.44+1.23*fleck),moss);
        relief+=moss*(.0011+.00079*fleck);
        fibre=grainPlane*225.;
      }else if(vBlade<0.){
        // Tangential coordinates follow each root instead of slicing it
        // with a common plane. Break fissures into short overlapping scales.
        vec2 bark=vPiece.xz*vec2(15.,72.);
        // Wider broken plates survive the eye-level footprint.
        float weather=grainAt(vBed.xz*12.+vBed.yy*7.);
        // Blend in a second projection near tangencies of the collar.
        float grainShift=grainAt(vBed.xz*vec2(23.,17.)+vBed.y*2.);
        bark+=vec2(.51*grainShift,2.4*grainShift);
        bark.y+=weather*1.9;
        float warp=grainAt(bark*.24);
        fibre=bark+vec2(stain,warp*2.7);
        float seam=grainAt(fibre*.7+pores*.28);
        float splitMask=smoothstep(.57,.74,seam)*smoothstep(.2,.48,warp);
        float plates=grainAt(fibre*vec2(1.7,.93));
        // Short longitudinal splits fade independently along the grain.
        float crack=grainAt(bark*vec2(.31,2.1)+vec2(0.,warp*.84));
        float fissure=smoothstep(.57,.84,crack)*smoothstep(.19,.62,warp)*smoothstep(.25,.68,plates);
        float visible=1.-smoothstep(.006,.021,length(fwidth(grainPlane)));
        // Surface pores must survive beyond the close fibre cutoff.
        vec2 face=vBed.xz+vBed.y*vec2(-.73,.63);
        float flake=grainAt(face*74.+warp*.63);
        float scab=grainAt(face*179.+plates);
        diffuseColor.rgb*=mix(1.,.51+.62*flake+.38*scab,visible);
        relief=visible*(.001*warp-.0016*fissure-.0008*splitMask+.00065*flake+.00031*scab);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.86,.95,1.04)*
          (.66+.62*weather+.34*plates)*(1.-.56*fissure),visible);
        mark*=(1.03-.69*splitMask)*(.73+.52*pores);
      }
      float split=grainAt(fibre+stain*1.6);
      mark*=.26+1.35*split;
    }
    ${laid ? `if(vBlade>.5 && vBlade<3.5){
      // The dry rim rolls into the light. Low edges catch more silt.
      float edge=smoothstep(.924,.995,vPiece.y);
      float silt=vPressed*smoothstep(.50,.75,.41*stain+.59*grainAt(grainPlane*30.)+.095*vPiece.y);
      vec3 tissue=mix(diffuseColor.rgb,vec3(.064,.046,.032),.24*vPressed);
      float vein=max(midrib,.65*lateral)*(1.-.65*edge);
      tissue+=vec3(.115,.079,.044)*vein*(1.-.56*vPressed)*closeUp;
      diffuseColor.rgb=mix(tissue,vec3(.087,.062,.043),silt*.84);
      diffuseColor.rgb+=vec3(.16,.095,.043)*edge*(1.-vPressed);
      wax*=1.-.62*silt;
      relief+=closeUp*(.00018*vein+.000038*pores+.00024*silt+.00012*edge);
    }` : ''}
    diffuseColor.rgb*=mix(1.,mark,closeUp);`).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
    // Convert millimetre-scale bark height to a view-space surface
    // gradient. Derivatives are evaluated before the blade test.
    vec3 du=dFdx(-vViewPosition),dv=dFdy(-vViewPosition);
    vec2 dh=vec2(dFdx(relief),dFdy(relief));
    if(vBlade<0. || wax>0.){
      vec3 a=cross(dv,normal),b=cross(normal,du);
      float det=dot(du,a);
      vec3 grad=(a*dh.x+b*dh.y)*sign(det)/max(abs(det),1e-10);
      normal=normalize(normal-grad/(1.+length(grad)));
    }`).replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
      // Thin ivy blades transmit warm light strongest between veins.
      if(vBlade==2.){
        float back=max(0.,-dot(normal,directionalLights[0].direction));
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.18,.13,.035)
          *directionalLights[0].color*back*(.42+.58*stain);
      }
    #endif
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
    roughnessFactor=mix(roughnessFactor,${laid ? '.128+.13*stain' : '.18+.15*stain'},wax);`)
}
