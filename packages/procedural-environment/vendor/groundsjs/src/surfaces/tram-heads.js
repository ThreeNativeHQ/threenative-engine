// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { BufferGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial } from 'three'

// Sweep the worn rail section in the oblique crossing frame (x, .28x+.96z).
// Cut every strip at the other track's flangeways before raising the tread.
export function tramHeads([w,h],[cx,cz],at) {
  const pos=[],uv=[],rgb=[],index=[]
  const x0=cx-w*.5,x1=cx+w*.5,z0=cz-h*.5,z1=cz+h*.5
  const main=[-2.3665,-.8735,.8735,2.3665]
  const diagonal=[-2.3365,-.8435,.8435,2.3365]
  const section=[[-.03,-.002,.16],[-.027,.001,.32],[-.02,.003,.48],
    [-.012,.0037,.81],[.012,.0037,.81],[.021,.003,.5],[.028,.001,.24],[.03,-.002,.12]]
  const n=section.length
  for(const cross of [false,true]) for(const centre of cross ? diagonal : main) {
    const lines=cross ? main : diagonal
    // Gauge faces point inward. The head lies on the outer side.
    const outward=Math.sign(centre)*(Math.abs(centre)>1.6 ? 1 : -1)
    const lo=cross ? x0 : .28*centre+.96*z0
    const hi=cross ? x1 : .28*centre+.96*z1
    const boundaries=[lo,hi]
    for(const rail of lines) {
      const sign=Math.sign(rail)*(Math.abs(rail)>1.6 ? 1 : -1)
      const width=cross ? [-.068,.03] : [-.068,-.03]
      for(const d of width) {
        const v=rail+sign*d
        if(v>lo && v<hi) boundaries.push(v)
      }
    }
    boundaries.sort((a,b)=>a-b)
    for(let b=1;b<boundaries.length;b++) {
      const start=boundaries[b-1],end=boundaries[b],mid=(start+end)/2
      if(lines.some(rail=>{
        const offset=(mid-rail)*Math.sign(rail)*(Math.abs(rail)>1.6 ? 1 : -1)
        return offset>-.068 && offset<(cross ? .03 : -.03)
      })) continue
      const steps=Math.ceil((end-start)/.094)
      let previous=-1
      for(let j=0;j<=steps;j++) {
        const t=start+(end-start)*j/steps
        const base=pos.length/3
        const x=cross ? t : centre,z=((cross ? centre : t)-.28*x)/.96
        if(x<x0 || x>x1 || z<z0+.036 || z>z1-.036 || (!cross && (x<x0+.031 || x>x1-.031))) {
          previous=-1
          continue
        }
        const y=at(x,z)
        for(let i=0;i<n;i++) {
          const [offset,rise,tone]=section[i]
          const s=offset*outward
          pos.push(cross ? x : x+s,y+rise,z+(cross ? s : -.28*s)/.96)
          uv.push(offset,t)
          rgb.push(tone,tone*.94,tone*.88)
          if(i && previous>=0) {
            const a=previous+i,d=base+i
            if(cross===(outward>0)) index.push(a-1,a,d,d,d-1,a-1)
            else index.push(a-1,d,a,d,a-1,d-1)
          }
        }
        previous=base
      }
    }
  }
  if(!index.length) return null
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geo.setAttribute('uv',new Float32BufferAttribute(uv,2))
  geo.setIndex(index)
  geo.computeVertexNormals()
  const mesh=new Mesh(geo,new MeshStandardMaterial({vertexColors:true,metalness:.78,roughness:.27}))
  mesh.material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 railUV;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\nrailUV=uv;')
    shader.fragmentShader='varying vec2 railUV;\n'+shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        float u=railUV.x+.00036*sin(railUV.y*28.);
        float variation=sin(440.*u+railUV.y*6.)+sin(1041.*u);
        float lines=sin(2680.*u+variation)*(1.-smoothstep(.00027,.0011,fwidth(u)))
          +sin(5830.*u+variation*2.)*(1.-smoothstep(.00012,.00049,fwidth(u)));
        // Contact wanders with the wheelset. Narrow polished bands
        // overlap dark mill scale and transverse weld repairs.
        float travel=railUV.y;
        float contact=u+.0034*sin(travel*2.7)+.0016*sin(travel*7.);
        float score=sin(contact*3870.+.74*sin(travel*36.));
        float resolved=1.-smoothstep(.00024,.0015,fwidth(u));
        float groove=smoothstep(.52,.98,score)*resolved;
        float weld=abs(mod(travel+1.62,3.8)-1.9);
        float heat=1.-smoothstep(.012,.065,weld+.007*lines);
        float shoulder=smoothstep(.007,.023,abs(contact)+.002*lines);
        vec2 speck=floor(vec2(u*822.,travel*463.));
        vec3 seed=fract(speck.xyx*vec3(.1031,.103,.0973));
        seed+=dot(seed,seed.yzx+33.33);
        float scale=fract((seed.x+seed.y)*seed.z);
        float oxide=shoulder*scale*(1.-smoothstep(.002,.011,fwidth(travel)));
        diffuseColor.rgb*=1.-.49*oxide-.25*groove-.31*heat-.23*scale*resolved;
        roughnessFactor+=.19*oxide+.13*groove+.17*heat;
        diffuseColor.rgb*=mix(vec3(1.),vec3(.59,.36,.19),shoulder)*(.93+.19*lines);
        roughnessFactor+=.18*shoulder+.052*lines;
      `)
  }
  mesh.castShadow=mesh.receiveShadow=true
  return mesh
}
