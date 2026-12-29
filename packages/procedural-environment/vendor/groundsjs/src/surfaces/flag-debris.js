// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { Color, DodecahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import { hash4 } from '../hash.js'
import { swellNoise } from './base.js'

// Sample the same polygon edges as the slab layer. Keep a few fragments
// on the face beside each washed seam. One draw for the whole field.
export function flagDebris([w,h],[cx,cz],at,flag) {
  const x0=cx-w*.5,z0=cz-h*.5
  const x1=cx+w*.5,z1=cz+h*.5
  const hits=[]
  for(let i=Math.floor(x0*10);i<x1*10;i++) for(let j=Math.floor(z0*10);j<z1*10;j++){
    const [u,v,a]=hash4(i,j,445)
    const x=(i+u)*.1,z=(j+v)*.1
    if(a+.79*swellNoise(x*1.6,z*1.3,445)<.97 || flag(x,z).edge>.012) continue
    hits.push(x,z,i,j)
  }
  if(!hits.length) return null
  const mesh=new InstancedMesh(new DodecahedronGeometry(),new MeshStandardMaterial({roughness:.94}),hits.length*2)
  const matrix=new Matrix4(), scale=new Vector3(), color=new Color()
  mesh.count=0
  for(let k=0;k<hits.length;k+=4) for(let n=0;n<8;n++){
    const [a,b,c,d]=hash4(hits[k+2],hits[k+3],453+n)
    const x=hits[k]+.085*(a-.5),z=hits[k+1]+.085*(b-.5)
    const r=.002+.011*c*c
    if(x<x0+r || x>x1-r || z<z0+r || z>z1-r) continue
    const husk=d<.21
    if(!husk && flag(x,z).edge>.018) continue
    matrix.makeRotationY(6*a).scale(scale.set(r,husk ? .001 : r*.46,r*(husk ? .18 : .74)))
    matrix.setPosition(x,at(x,z)+.0005,z)
    mesh.setMatrixAt(mesh.count,matrix)
    color.setHex(husk ? 0xb49051 : d<.54 ? 0x574532 : 0x838071)
    mesh.setColorAt(mesh.count++,color.multiplyScalar(.45+.93*b))
  }
  // Surface dressings dispose their geometry and material. Release
  // the two instanced attributes with the geometry as well.
  mesh.geometry.addEventListener('dispose',()=>mesh.dispose())
  mesh.castShadow=mesh.receiveShadow=true
  return mesh
}
