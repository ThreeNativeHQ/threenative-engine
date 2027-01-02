// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { DataTexture, RedFormat, LinearFilter, CircleGeometry, Mesh, MeshStandardMaterial } from 'three'
import { hollows } from './stone-grade.js'

// Sample the lip before adding crowns. The bed and stones clip the horizontal
// water surface, leaving isolated tips and wet channels between blocks.
export function catchRain(ground, bed, w, h, levels, quality) {
  const pools=[]
  // Store only the neighbourhood of each hollow. The reflected ray can
  // strike a nearby crown before it reaches the environment.
  const n=quality==='high' ? 96 : 48
  const samples=new Uint8Array(n*n*hollows.length)
  const relief=new DataTexture(samples,n,n*hollows.length,RedFormat)
  relief.minFilter=relief.magFilter=LinearFilter
  relief.needsUpdate=true
  const geometry=new CircleGeometry(1,48).rotateX(-Math.PI/2)
  const material=new MeshStandardMaterial({
    color:0xbab9b2, roughness:.037, metalness:.86, transparent:true, opacity:0.66, depthWrite:false
  })
  // A shallow pool shows submerged stone underfoot and increasingly
  // reflects the sky towards grazing angles. Keep the water level planar.
  material.onBeforeCompile=shader=>{
    shader.uniforms.bankHeight={value:relief}
    shader.uniforms.poolBounds={value:levels.subarray(0,hollows.length*4)}
    const varyings='varying vec2 poolPoint; varying vec4 poolUV; varying vec2 poolSlope;'
    shader.vertexShader=varyings+'uniform vec4 poolBounds['+hollows.length+'];\n'+shader.vertexShader.replace(
      '#include <begin_vertex>',`#include <begin_vertex>
      poolPoint=(modelMatrix*vec4(position,1.)).xz;
      float slot=0.;
      for(int i=0;i<${hollows.length};i++){
        if(distance(poolBounds[i].xy,modelMatrix[3].xz)<.01) slot=float(i);
      }
      poolUV=vec4(position.xz*.5+.5,slot,modelMatrix[3].y);
      poolSlope=.5/vec2(modelMatrix[0].x,modelMatrix[2].z);`)
    shader.fragmentShader=varyings+'uniform sampler2D bankHeight;\n'+shader.fragmentShader
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        vec2 wave=vec2(dot(poolPoint,vec2(23.,68.)),dot(poolPoint,vec2(-47.,93.)));
        vec2 fade=1.-smoothstep(vec2(.6),vec2(3.),fwidth(wave));
        vec2 bend=vec2(dot(poolPoint,vec2(-13.,17.)),dot(poolPoint,vec2(33.,11.)));
        vec2 swirl=sin(bend+sin(1.7*bend.yx));
        vec2 ripple=.33*fade*sin(wave+3.*swirl)+.29*swirl;
        normal=normalize(normal+mat3(viewMatrix)*vec3(.008*ripple.x,0.,.014*ripple.y));
        float angle=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        vec3 sight=reflect(-normalize(vViewPosition),normal)*mat3(viewMatrix);
        // Resolve depth over the actual submerged crowns, in metres.
        vec2 uvBed=vec2(poolUV.x,(poolUV.y+poolUV.z)/${hollows.length}.);
        float column=max(0.,poolUV.w+.1-.20*textureLod(bankHeight,uvBed,0.).r);
        // The last few millimetres curl up against the stone. Recover
        // the bank direction from the same world-height atlas used for
        // the reflected ray, avoiding a circular outline at the mesh rim.
        vec2 texel=1./vec2(textureSize(bankHeight,0));
        vec2 bank=vec2(
          textureLod(bankHeight,uvBed+vec2(texel.x,0.),0.).r-textureLod(bankHeight,uvBed-vec2(texel.x,0.),0.).r,
          textureLod(bankHeight,uvBed+vec2(0.,texel.y),0.).r-textureLod(bankHeight,uvBed-vec2(0.,texel.y),0.).r);
        float edge=(1.-smoothstep(.0,.0045,column))*smoothstep(.006,.054,length(bank));
        normal=normalize(normal-mat3(viewMatrix)*vec3(bank.x,0.,bank.y)*edge*1.72);
        angle=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        sight=reflect(-normalize(vViewPosition),normal)*mat3(viewMatrix);
        float path=column/max(.23,1.-angle);
        float silt=1.-exp(-14.*path);
        float blocked=0.;
        for(int i=1;i<=12;i++){
          float stepM=.003*float(i*i);
          vec2 probe=poolUV.xy+stepM*sight.xz*poolSlope;
          if(any(greaterThan(abs(probe-.5),vec2(.49)))) break;
          probe.y=(probe.y+poolUV.z)/${hollows.length}.;
          float y=textureLod(bankHeight,probe,0.).r*.20-.10;
          blocked=max(blocked,smoothstep(.0005,.004,y-poolUV.w-sight.y*stepM));
        }
        float reflection=.28+.64*pow(angle,2.)+.07*edge;
        diffuseColor.a=reflection+(1.-reflection)*silt;
      `)
      .replace('#include <opaque_fragment>',`
        vec3 reflectedBank=mix(outgoingLight,vec3(.037,.029,.022),blocked);
        vec3 sediment=vec3(.039,.028,.017);
        outgoingLight=mix(sediment,reflectedBank,reflection/diffuseColor.a);
        #include <opaque_fragment>
      `)
  }
  for (const [x,z,rx,rz] of hollows) {
    if (Math.abs(x)+rx>w || Math.abs(z)+rz>h) continue
    let lip=Infinity
    for (let j=0;j<48;j++) {
      const t=j*Math.PI/24
      lip=Math.min(lip,bed(x+rx*Math.cos(t),z+rz*Math.sin(t)))
    }
    const floor=bed(x,z)
    if (lip-floor<0.014) continue
    const mesh=new Mesh(geometry,material)
    mesh.scale.set(rx,1,rz)
    mesh.position.set(x,floor,z)
    mesh.receiveShadow=true
    const index=pools.length*4
    levels.set([x,z,rx/rz,rx],index)
    for (let j=0;j<n;j++) for (let i=0;i<n;i++) {
      const u=(i+.5)*2/n-1, v=(j+.5)*2/n-1
      if (u*u+v*v>1) continue
      const y=ground.at(x+rx*u,z+rz*v)
      samples[pools.length*n*n+j*n+i]=Math.min(255,Math.max(0,(y+.1)*1275))
    }
    pools.push({mesh,floor,lip:lip-.003,index})
  }
  const {setWetness,surfaceAt,dispose}=ground
  ground.setWetness=value=>{
    setWetness(value)
    const fill=Math.min(1,ground.uniforms.gWet.value*2.35)
    for (const {mesh,floor,lip,index} of pools) {
      mesh.position.y=floor+(lip-floor)*fill
      levels[hollows.length*4+index/4]=mesh.position.y
      if (fill>0 && !mesh.parent) ground.group.add(mesh)
      if (!fill) mesh.removeFromParent()
    }
  }
  ground.setWetness(ground.uniforms.gWet.value)
  ground.surfaceAt=(x,z,out)=>{
    const hit=surfaceAt(x,z,out)
    if (!hit || !ground.uniforms.gWet.value) return hit
    for (let i=0;i<pools.length;i++) {
      const mesh=pools[i].mesh
      if (hit.height>=mesh.position.y) continue
      const u=(x-mesh.position.x)/mesh.scale.x, v=(z-mesh.position.z)/mesh.scale.z
      if (u*u+v*v<1) hit.wet=1
    }
    return hit
  }
  ground.dispose=()=>{
    for (const pool of pools) pool.mesh.removeFromParent()
    relief.dispose()
    geometry.dispose()
    material.dispose()
    dispose()
  }
}
