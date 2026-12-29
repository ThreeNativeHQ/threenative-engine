// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { BufferGeometry, Float32BufferAttribute, DoubleSide, Mesh, Color, Vector3, DodecahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial } from 'three'
import { hash4 } from './hash.js'
import { swellNoise } from './surfaces/base.js'

// Trapped chips are small enough to leave the underlying footing unchanged.
export function trappedChips(ground, bed, w, h, lanes, rut) {
  const width = lanes ? Math.min(w, 1.65) : w
  const trials = Math.ceil(4 * width * h * (lanes ? 271 : 17))
  const chips = new InstancedMesh(new DodecahedronGeometry(), new MeshStandardMaterial({ roughness: 0.94 }), trials)
  const scale = new Vector3(), matrix = new Matrix4(), color = new Color()
  let count = 0
  for (let i = 0; i < trials; i++) {
    const [u,v,a,b] = hash4(i, 73, 127)
    const x = (2*u-1)*width, z = (2*v-1)*h
    const r = 0.002 + 0.015*a*a
    if (Math.abs(x)+r >= w || Math.abs(z)+r >= h) continue
    const wear = rut(x,z)
    if (lanes && (wear < 0.07 || (wear > 0.81 && a>.64))) continue
    if (swellNoise(x*5,z*5,93) < 0.38) continue
    const y = bed(x,z)
    if (ground.at(x,z) > y + 0.001) continue
    // A few bundles of dead grass lodge along the downwind edge.
    const straw = b < 0.31 && swellNoise(x*1.76,z*2.8,43)>0.42
    if (straw) {
      const length = 0.012+0.023*a
      if (Math.abs(x)+length>=w || Math.abs(z)+length>=h) continue
      matrix.makeRotationY(0.44+5*b).scale(scale.set(length,0.0017,0.0013+0.001*a))
    } else matrix.makeScale(r, r*0.52, r*(0.48+0.44*b))
    if (!straw) matrix.elements[8] = r*(b-0.5)
    matrix.setPosition(x,y+(straw ? 0.001 : 0),z)
    chips.setMatrixAt(count, matrix)
    chips.setColorAt(count++, color.setHex(straw ? 0xb69b66 : b < 0.34 ? 0x645346 : b < 0.85 ? 0x998474 : 0xbfb8ab))
  }
  chips.count = count
  chips.castShadow = chips.receiveShadow = true
  ground.group.add(chips)
  return chips
}

// A narrow windrow near each kerb. Sample the built surface so particles
// can lodge in a seam or ride up against a stone in the same cluster.
export function windrows(ground, bed, w,h, mode) {
  const track=mode==='lanes', gutter=mode==='yellow'
  const positions=[], pigments=[], faces=[]
  const count=Math.ceil(h*96)
  const chips=new InstancedMesh(new DodecahedronGeometry(),new MeshStandardMaterial({roughness:0.91}),count*6)
  const matrix=new Matrix4(), scale=new Vector3(), color=new Color()
  let used=0
  for (let i=0;i<count;i++) {
    const [u,v,a,b]=hash4(i,621,87)
    const z=(v-.5)*2*h, side=i%2 ? 1 : -1
    const x=gutter ? .382-.16*u*u : track ? side*(.7+.86*(u-.5)) : side*(1.51+(u-.5)*.49)+.036*Math.sin(z*.49)
    if (gutter && swellNoise(.54*z,1,73)+.25*a<.61) continue
    if (track && Math.abs(x)>.98 && b>.55) continue
    if (swellNoise(x*1.42,z*1.16,16)+a*.37<.65) continue
    for (let k=0;k<6;k++) {
      const [m,n,r,t]=hash4(i,k,87)
      const px=x+(m-.5)*(gutter ? .056 : .135), pz=z+(n-.5)*.26
      if (Math.abs(px)+.04>w || Math.abs(pz)+.04>h) continue
      const y=ground.at(px,pz), gap=y-bed(px,pz)
      if (!gutter && gap>.006 && t>.31) continue
      const length=b<.32 ? .004+.023*r*r : .0015+.013*r*r
      const leaf=b<(gutter ? .17 : .32) || (track && t<.24)
      if (leaf) {
        const angle=1.7+(gutter ? 1.24 : 2.6)*(n-.5)+.6*(m-.5)
        const c=Math.cos(angle), s=Math.sin(angle)
        const radius=length*(1+.47*a)*(gutter ? .72 : 1)
        const curl=.002+.009*t*t
        const base=positions.length/3
        color.setHex(r>.65 ? 0xb77b30 : 0x714523).multiplyScalar(.62+.84*m)
        // Each blade straddles the joint. The midrib rests on the local
        // crown and the two margins curl by different amounts.
        for (let j=0;j<=6;j++) {
          const u=j/3-1, width=(1-u*u)*radius*(.29+.2*m)
          const axisX=px+c*u*radius, axisZ=pz-s*u*radius
          const seat=Math.max(y-.002,ground.at(axisX,axisZ))+.0011
          for (let side=-1;side<=1;side++) {
            const v=width*side*(j===4 && t<.24 && side>0 ? .27 : 1)
            const rise=curl*(.52*u*u+Math.abs(v)/radius*(1+side*.48))
            positions.push(axisX+s*v,seat+rise,axisZ+c*v)
            const gain=side===0 ? 1.15 : .76+.13*side
            pigments.push(color.r*gain,color.g*gain,color.b*gain)
            if (j && side>-1) {
              const k=base+j*3+side+1
              faces.push(k-4,k-1,k,k-4,k,k-3)
            }
          }
        }
        continue
      }
      matrix.makeRotationY(1.7+1.65*(n-.5))
      matrix.scale(scale.set(length,.34*length,length*(.41+.48*m)))
      matrix.setPosition(px,y,pz)
      chips.setMatrixAt(used,matrix)
      color.setHex(t<.24 ? 0x796350 : 0x514132)
      chips.setColorAt(used++,color.multiplyScalar(.62+.84*m))
    }
  }
  if (faces.length) {
    const geo=new BufferGeometry()
    geo.setAttribute('position',new Float32BufferAttribute(positions,3))
    geo.setAttribute('color',new Float32BufferAttribute(pigments,3))
    geo.setIndex(faces)
    geo.computeVertexNormals()
    const leaves=new Mesh(geo,new MeshStandardMaterial({vertexColors:true,side:DoubleSide,roughness:.72}))
    leaves.castShadow=leaves.receiveShadow=true
    ground.group.add(leaves)
    const dispose=ground.dispose
    ground.dispose=()=>{
      geo.dispose()
      leaves.material.dispose()
      dispose()
    }
  }
  chips.count=used
  chips.castShadow=chips.receiveShadow=true
  ground.group.add(chips)
  return chips
}
