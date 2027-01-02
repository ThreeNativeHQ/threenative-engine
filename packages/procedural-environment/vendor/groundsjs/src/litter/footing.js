// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Bin the projected triangles once. A vertical query returns the highest
// crossing above the substrate, without turning loose litter into solid steps.
export function rootFooting(ground, geo, end, cx, cz) {
  const pos=geo.attributes.position.array
  const indices=geo.index.array
  const bins=new Map()
  const u=x=>Math.floor((x-cx)*10)
  const v=z=>Math.floor((z-cz)*10)
  for(let i=0;i<end;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2]
    if(geo.attributes.blade.array[indices[i]]===0) continue // loose grit
    const x=pos[a],z=pos[a+2]
    const bx=pos[b]-x,bz=pos[b+2]-z,cx1=pos[c]-x,cz1=pos[c+2]-z
    if(Math.abs(bx*cz1-bz*cx1)<1e-10) continue
    const right=u(Math.max(x,pos[b],pos[c]))
    const bottom=v(Math.max(z,pos[b+2],pos[c+2]))
    for(let j=v(Math.min(z,pos[b+2],pos[c+2]));j<=bottom;j++){
      for(let k=u(Math.min(x,pos[b],pos[c]));k<=right;k++){
        const key=j*256+k
        if(!bins.has(key)) bins.set(key,[])
        bins.get(key).push(i)
      }
    }
  }
  function top(x,z,y,out){
    const bin=bins.get(v(z)*256+u(x))
    if(!bin) return y
    for(let j=0;j<bin.length;j++){
      const i=bin[j],a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2]
      const dx=x-pos[a],dz=z-pos[a+2]
      const ux=pos[b]-pos[a],uz=pos[b+2]-pos[a+2]
      const vx=pos[c]-pos[a],vz=pos[c+2]-pos[a+2]
      const det=ux*vz-uz*vx
      const s=(dx*vz-dz*vx)/det,t=(dz*ux-dx*uz)/det
      if(s<0||t<0||s+t>1) continue
      const uy=pos[b+1]-pos[a+1],vy=pos[c+1]-pos[a+1]
      const h=pos[a+1]+uy*s+vy*t
      if(h<=y) continue
      y=h
      if(out){
        const nx=(uz*vy-uy*vz)/det,nz=(uy*vx-ux*vy)/det
        const norm=Math.hypot(nx,1,nz)
        out.normal=[nx/norm,1/norm,nz/norm]
        out.kind='wood'
        out.hard=true
        out.depth=0
      }
    }
    return y
  }
  const {setContacts}=ground
  const shade=(x,z)=>{
    const floor=ground.at(x,z)
    if(floor===null) return 0
    return Math.min(.95,Math.max(0,(floor-at(x,z))*55))
  }
  ground.setContacts=inputs=>setContacts([...inputs,{shade}])
  const {at,surfaceAt}=ground
  ground.at=(x,z)=>{
    const y=at(x,z)
    return y===null?null:top(x,z,y)
  }
  ground.surfaceAt=(x,z,out)=>{
    const hit=surfaceAt(x,z,out)
    if(hit) hit.height=top(x,z,hit.height,hit)
    return hit
  }
}
