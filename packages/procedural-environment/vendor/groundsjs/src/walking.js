// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for boot relief shared with the close-range sole atlas.
import {sole as outline, pressure, lip, boot} from './sole.js'
// Index the individual soles once. A query only visits prints touching its tile.
const clamp = x => Math.max(0, Math.min(1, x))
function fade(t) {
  t = clamp(t)
  return t*t*(3-2*t)
}

export function walking(lines, seed, segments, random, moisture) {
  const tiles = new Map(), soles=[]
  for (let i=0; i<lines.length; i++) {
    const { stride=.70, spacing=.18, length=.29, width=.10, depth=.019,
      wander=.04, strength=1, phase=0 } = lines[i]
    if (![stride, spacing, length, width, depth, wander, strength, phase].every(Number.isFinite)
      || stride<.05 || Math.min(length,width)<=0 || Math.min(spacing,depth,wander,strength)<0)
      throw new RangeError('Invalid walking line')
    const {footAngle,wetDepth=depth,tread}=lines[i]
    if(tread!=null && tread!=='boot') throw new RangeError('Invalid walking tread')
    if(!Number.isFinite(wetDepth)||wetDepth<0||(footAngle!=null&&!Number.isFinite(footAngle)))
      throw new RangeError('Invalid step profile')
    const parts = segments(lines[i])
    let distance = ((phase%stride)+stride)%stride, n=0
    for (const a of parts) {
      while (distance < a.start+a.l) {
        const side = n%2 ? 1 : -1
        const shift = side*spacing*.5 + wander*random(i,n,seed+43)
        const x = a.x + a.u*(distance-a.start) - a.v*shift
        const z = a.z + a.v*(distance-a.start) + a.u*shift
        const angle = Math.atan2(a.v,a.u) + side*(footAngle??(.131 + .042*random(i,n,seed+44)))
        const wet=moisture?clamp(moisture(x,z)):0
        if(!Number.isFinite(wet))throw new RangeError('Invalid soil moisture')
        const print = { wet,x,z,u:Math.cos(angle),v:Math.sin(angle), length,width,depth:depth+(wetDepth-depth)*wet,side,strength,tread }
        soles.push(print)
        const reach = Math.hypot(length,width)*2.5
        for(let j=Math.floor(z-reach); j<=z+reach; j++)
          for(let k=Math.floor(x-reach); k<=x+reach; k++) {
            let row = tiles.get(j)
            if(!row) tiles.set(j,row=new Map())
            if(!row.has(k)) row.set(k,[])
            row.get(k).push(print)
          }
        distance += stride*(1+.068*random(i,n++,seed+45))
      }
    }
  }
  stamp.soles=soles
  return stamp
  function stamp(x,z,out) {
    const prints = tiles.get(Math.floor(z))?.get(Math.floor(x))
    let density=0, dx=0, dz=0, depth=0, rim=0, sole=0, damp=0
    if(prints) for(const p of prints) {
      const a=((x-p.x)*p.u+(z-p.z)*p.v)/p.length
      const b=((z-p.z)*p.u-(x-p.x)*p.v)/p.width
      const weight=p.strength*fade(1-(a*.42)**2-(b*.32)**2)
      if(!weight) continue
      dx+=weight*p.u
      dz+=weight*p.v
      density+=weight
      damp+=weight*p.wet
      if(Math.abs(a)>.63 || Math.abs(b)>.84) continue
      const mud=clamp((p.depth-.01)/.016)
      const lug=p.tread==='boot'
      const d=lug ? boot(a,b,p.side,mud) : outline(a,b,p.side)
      const press=clamp(p.strength)*(lug ? Math.max(0,-d) : pressure(a,d,mud))
      sole=Math.max(sole,press)
      depth=Math.max(depth,press*p.depth)
      rim=Math.max(rim,p.depth*clamp(p.strength)*(lug ? d : lip(a,b,p.side,d)))
    }
    const l=Math.hypot(dx,dz)
    out.directionX=l>1e-8?dx/l:0
    out.directionZ=l>1e-8?dz/l:0
    out.density=1-Math.exp(-density)
    out.footprint=sole
    out.walkWet=density?damp/density*out.density:0
    // The tread hollow increases after the first pass, then saturates.
    const hollow=.002*out.density+.022*fade((density-1)/5)
    return rim*(1-sole)-depth-hollow*(1-.79*clamp(rim/.003))
  }
}

// Overlapping discs share a target. Otherwise a later pad might tilt a foot
// already placed on the first one.
export function standingPads(places, at) {
  const pads = places.map(({position:[x,z],radius,fade=radius*.6})=>{
    if(![x,z,radius,fade].every(Number.isFinite)||radius<=0||fade<=0)
      throw new RangeError('Invalid standing place')
    return {x,z,radius,fade,y:at(x,z),group:{}}
  })
  for(const a of pads) for(const b of pads) {
    if(a.group===b.group || Math.hypot(a.x-b.x,a.z-b.z)>a.radius+b.radius) continue
    const old=b.group
    for(const p of pads) if(p.group===old) p.group=a.group
  }
  for(const a of pads) {
    let count=0,total=0
    for(const b of pads) if(a.group===b.group){ count++; total+=b.y }
    a.level=total/count
  }
  return function flatten(x,z,y,padding=0) {
    let strongest=0,target=y
    for(const p of pads) {
      const d=Math.hypot(x-p.x,z-p.z)-p.radius-padding
      const amount=1-fade(d/p.fade)
      if(amount>strongest){ strongest=amount; target=p.level }
    }
    return y+strongest*(target-y)
  }
}
