// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, Mesh, MeshStandardMaterial } from 'three'
import { hash4 } from '../hash.js'

// One static batch. Follow the actual tessellated road so the crumbs
// stay seated on the subsiding shoulder at every mesh resolution.
export function gutterDebris([width,height],[cx,cz],at) {
  const x0=cx-width/2, z0=cz-height/2
  if (x0>1 || x0+width< -1.3 || z0>1 || z0+height< -2) return null
  const positions=[], colors=[], color=new Color()
  function place(shape,x,y,z,w,h,d,angle) {
    const points=shape.attributes.position.array
    const c=Math.cos(angle), s=Math.sin(angle)
    for (let k=0;k<points.length;k+=3) {
      const u=points[k]*w, v=points[k+2]*d
      positions.push(x+c*u+s*v,y+points[k+1]*h,z-s*u+c*v)
      // Dust clings to the upper fracture faces. Keep the underside
      // dark against the bed and leave the metal castings untouched.
      const tone=shape===chip || shape===crust ? .54+.65*points[k+1]+.22*points[k] : 1
      colors.push(color.r*Math.max(.19,tone),color.g*Math.max(.19,tone),color.b*Math.max(.19,tone))
    }
  }
  const chip=new IcosahedronGeometry()
  const crust=new IcosahedronGeometry(1,2)
  const points=crust.attributes.position
  for(let i=0;i<points.count;i++){
    const u=points.getX(i),v=points.getY(i),w=points.getZ(i)
    const fault=.12*Math.sin(13*u+3*w)*Math.cos(8*w-7*v)
    // Sheared cap with two split faces. Repeated vertices use the same
    // deformation to avoid cracks in the non-indexed hull.
    const cap=Math.min(v,.53+.26*u,.65-.41*w)
    points.setXYZ(i,Math.min(.78,u)*(1+fault),cap+fault+.12*u,Math.max(-.71,w)+.81*fault)
  }
  for (let i=0;i<176;i++) {
    const [u,v,a,b]=hash4(i,823,491)
    const t=6.283*u
    const r=.26+.19*v**2
    const ox=i<115 ? r*Math.cos(t)/1.34 : .67-.25*v*v
    const oz=i<115 ? r*Math.sin(t)/.88 : 2.4*u-1.6
    for (let j=0;j<2+9*a;j++) {
      const [m,n,q,p]=hash4(i,j,521)
      const x=ox+.11*(m-.5), z=oz+.15*(n-.5)
      const size=.0012+.016*q**4*(.45+b)
      if (x-size<x0 || x+size>x0+width || z-size<z0 || z+size>z0+height) continue
      if (Math.abs(x-.48)<.2 && Math.abs(z+.78)<.27) continue
      color.setHex(p<.19 ? 0xb9a68c : p<.44 ? 0x726050 : 0x423e3d).multiplyScalar(.49+.83*n)
      place(size>.007 ? crust : chip,x,at(x,z)+size*.08,z,size,size*(.21+.37*p),size*(.35+.53*m),n*5)
    }
  }
  // Islands of bituminous crust break away just above the waterline.
  // Sink each lower edge into the actual road and fracture its exposed
  // face into a darker binder and a granular cap.
  for(let i=0;i<93;i++){
    const [a,b,c,d]=hash4(i,0,782)
    const angle=a*6.283
    const radius=.28+.101*b
    const x=radius*Math.cos(angle)/1.34, z=radius*Math.sin(angle)/.88
    const size=.009+.029*c*c
    if(x-size<x0 || x+size>x0+width || z-size<z0 || z+size>z0+height) continue
    const y=at(x,z)
    if(y<-.036 || d>.47+.42*Math.cos(3*angle)) continue
    const yaw=1.57-angle+.67*(d-.5)
    color.setHex(0x282522)
    place(crust,x,y,z,size,.31*size,.68*size,yaw)
    for(let j=0;j<54;j++){
      const [u,,t,k]=hash4(i,j,821)
      const point=Math.floor(u*points.count)
      const dx=points.getX(point)*size,dz=points.getZ(point)*size*.68
      const lift=.31*size*points.getY(point)
      if(lift<0) continue
      const r=.0009+.004*t*t
      color.setHex(k<.29 ? 0x827264 : 0x443f3d).multiplyScalar(.51+.84*k)
      place(chip,x+dx*Math.cos(yaw)+dz*Math.sin(yaw),y+lift,
        z-dx*Math.sin(yaw)+dz*Math.cos(yaw),r,r*.75,r*.84,6*k)
    }
  }
  // Slivers shear off in groups beside the kerb. Fracture faces
  // project above finer debris, stopping short of the grate casting.
  for(let i=0;i<88;i++){
    const [u,v,a,b]=hash4(i,0,156)
    const x=.68-.23*u*u,z=2.43*v-1.6
    if(z<-.52 && z>-1.07) continue
    for(let j=0;j<12;j++){
      const [m,n,q,t]=hash4(i,j,154)
      const px=x+.108*(m-.5),pz=z+.214*(n-.5)
      const size=.001+.019*q**4*(.36+a)
      if(px+size>.717 || px-size<x0 || px+size>x0+width ||
        pz-size<z0 || pz+size>z0+height || Math.abs(pz+.78)<.28+size) continue
      color.setHex(t<.12 ? 0x958271 : b>.47 ? 0x514b44 : 0x383538)
      place(size>.007 ? crust : chip,px,at(px,pz),pz,size,.32*size,(.29+.48*t)*size,m*6)
    }
  }
  crust.dispose()
  chip.dispose()
  const bar=new BoxGeometry().toNonIndexed()
  if (x0<.28 && x0+width>.68 && z0< -1.05 && z0+height>-.51) {
    // Side rails capture the ends of the transverse bars. Their
    // polished lips stand just above the rusted recessed bearing.
    for(const sign of [-1,1]){
      const x=.48+sign*.181,z=-.78+sign*.244
      color.setHex(0x41332d)
      place(bar,x,at(x,-.78),-.78,.031,.011,.526,0)
      place(bar,.48,at(.48,z),z,.342,.011,.037,0)
      color.setHex(0x887d70)
      place(bar,x,at(x,-.78)+.005,-.78,.019,.004,.516,0)
      place(bar,.48,at(.48,z)+.005,z,.337,.004,.021,0)
      for(const end of [-1,1]){
        color.setHex(0x403931)
        place(bar,x,at(x,z)+.007,-.78+.234*end,.012,.003,.014,.39)
      }
    }
    for (let i=-4;i<4;i++) {
      const z=-.78+.056*(i+.5)
      color.setHex(0x584135)
      place(bar,.48,at(.48,z)-.001,z,.34,.009,.023,0)
      color.setHex(0x89817a)
      place(bar,.48,at(.48,z)+.004,z,.337,.003,.014,0)
    }
  }
  if (x0< -1.24 && x0+width>-.60 && z0<-.35 && z0+height>.29) {
    // Twin turned shoulders with a narrow gap around the cover.
    for(let i=0;i<96;i++){
      const angle=i*Math.PI/48
      for(const r of [.283,.309]){
        const x=-.92+r*Math.cos(angle),z=-.03+r*Math.sin(angle)
        color.setHex(r>.3 ? 0x564537 : 0x897761)
        place(bar,x,at(x,z)+.001,z,.009,.005,r*.066, -angle)
      }
    }
    // Raised lozenges between the two diagonal grooves in the casting.
    for (let i=-5;i<6;i++) for (let j=-5;j<6;j++) {
      const u=i*.046, v=j*.046
      if (u*u+v*v>.23*.23) continue
      const x=-.92+.8*u+.6*v,z=-.03-.6*u+.8*v
      const [a,b]=hash4(i,j,365)
      color.setHex(a<.14 ? 0x705243 : 0x827974).multiplyScalar(.69+.44*b)
      place(bar,x,at(x,z)+.001,z,.029,.004,.021,.644)
    }
  }
  bar.dispose()
  if (!positions.length) return null
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(positions,3))
  geo.setAttribute('color',new Float32BufferAttribute(colors,3))
  geo.computeVertexNormals()
  const mesh=new Mesh(geo,new MeshStandardMaterial({vertexColors:true,roughness:.82}))
  mesh.castShadow=mesh.receiveShadow=true
  return mesh
}
