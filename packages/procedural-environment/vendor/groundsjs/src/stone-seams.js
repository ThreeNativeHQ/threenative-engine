// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { Color, Float32BufferAttribute, IcosahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import { hash4 } from './hash.js'
import { swellNoise } from './surfaces/base.js'

// Sample from actual laid edges. Cushion centres live in the bed while
// their smaller outer shoots can rest against the adjacent bevel.
function cushionMaterial() {
  const mat=new MeshStandardMaterial({roughness:.96,vertexColors:true})
  mat.onBeforeCompile=shader=>{
    const decl='varying vec3 tipPoint;\n'
    shader.vertexShader=decl+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      tipPoint=(instanceMatrix*vec4(position,1.)).xyz;
    `)
    shader.fragmentShader=decl+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 p=tipPoint.xz+tipPoint.y*vec2(.31,-.48);
      float fade=1.-smoothstep(.00075,.0032,length(fwidth(p)));
      vec2 k=floor(p*940.);
      vec3 seed=fract(k.xyx*vec3(.1031,.103,.0973));
      seed+=dot(seed,seed.yzx+33.33);
      float tip=fract((seed.x+seed.y)*seed.z);
      diffuseColor.rgb*=1.+fade*(tip-.5)*1.48;
    `)
  }
  return mat
}

export function seamGrowth(ground, bed, seams, size=1) {
  const crown=new IcosahedronGeometry(1,size<1 ? 1 : 0)
  const points=crown.attributes.position, tips=[]
  for (let i=0;i<points.count;i++) {
    const light=.62+.52*points.getY(i)+.21*points.getX(i)
    tips.push(light,light,.74*light)
  }
  crown.setAttribute('color',new Float32BufferAttribute(tips,3))
  const mesh=new InstancedMesh(crown,
    cushionMaterial(),seams.length)
  const matrix=new Matrix4(), scale=new Vector3(), color=new Color()
  let count=0
  for (let i=0;i<seams.length;i+=4) {
    const x=seams[i],z=seams[i+1],dx=seams[i+2],dz=seams[i+3]
    const patch=swellNoise(x*1.72,z*2.35,909)
    if (patch<.52) continue
    const facing=Math.atan2(-dz,dx)
    for (let j=0;j<4;j++) {
      const [u,v,a,b]=hash4(Math.round(x*1000),Math.round(z*1000),j+917)
      const base=j===0
      const t=base ? 0 : .21*(u-.5)
      const jitter=base ? 0 : .008
      const px=x+dx*t+jitter*(v-.5), pz=z+dz*t+jitter*(a-.5)
      const y=bed(px,pz)
      if (y===null) continue
      const gap=ground.at(px,pz)-y
      if (gap>.004) continue
      const r=(.0016+.005*b)*(.38+patch)
      if (base) {
        matrix.makeRotationY(facing).scale(scale.set(.19*Math.hypot(dx,dz),.0028,.006))
      } else {
        matrix.makeRotationY(facing+.82*(v-.5)).scale(scale.set(2.1*r,r*.71,r))
      }
      if (size<1) matrix.scale(scale.setScalar(size))
      // Plump shoots reach the worn lip only in the wettest seams.
      const rise=size===1 ? .008*Math.max(0,patch-.51)*(1.2+a) : 0
      matrix.elements[5]+=rise
      matrix.setPosition(px,y+gap*.65,pz)
      mesh.setMatrixAt(count,matrix)
      color.setHex(!base && a>.64 ? 0x92944b : 0x646e30)
      mesh.setColorAt(count++,color.multiplyScalar((.39+.83*b)*size))
    }
  }
  mesh.count=count
  mesh.castShadow=mesh.receiveShadow=true
  ground.group.add(mesh)
  return mesh
}
