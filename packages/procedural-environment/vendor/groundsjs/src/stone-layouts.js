// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { hash4 } from './hash.js'

export const rectangle = (a, b, c, d) => [
  [a, c],
  [b, c],
  [b, d],
  [a, d]
]

export function segments(w, h, lay) {
  // Segmental arches meet on a spring line every 1.6 m.
  const point = (x, z) => [x, z + Math.sqrt(1.44 - x * x)]
  for (let i = -Math.ceil(w / 1.6); i <= Math.ceil(w / 1.6); i++) {
    for (let j = Math.floor((-h - 1.3) / 0.1); j <= (h - 0.8) / 0.1; j++) {
      const n = 15 + (j & 1),
        z = 0.1 * j
      let x = -0.8
      for (let k = 1; k <= n; k++) {
        const end = k === n ? 0.8 : -0.8 + 1.6 * k / n + 0.023 * (hash4(k, j, i)[0] - 0.5)
        lay([point(x, z), point(end, z), point(end, z + 0.1), point(x, z + 0.1)].map(([u, v]) => [u + 1.6 * i, v]))
        x = end
      }
    }
  }
}

// Build outwards from a fixed datum. The same stone stays under the
// camera when the detail study uses a smaller patch.
export function reclaimed(w,h,lay,flush) {
  const pitch = 0.126
  const joint = j => j*pitch + 0.042*(hash4(j,0,124)[0]-0.5)
  // Carry the next true arris across a draw boundary. Never trim a
  // sett at a batch limit or restart the sequence of random widths.
  const band=48, cursor=new Float64Array(band), ordinal=new Uint32Array(band)
  const last=Math.ceil(h/pitch)
  for(let first=Math.floor(-h/pitch)-1;first<=last;first+=band){
    const rows=Math.min(band,last-first+1)
    for(const sign of [-1,1]){
      ordinal.fill(0)
      for(let k=0;k<rows;k++) cursor[k]=.15*(hash4(first+k,0,378)[1]-.5)
      for(let start=0;start<w+.04;start+=6){
        const limit=Math.min(w+.04,start+6)
        for(let k=0;k<rows;k++){
          const j=first+k, z=joint(j), end=joint(j+1)
          while(sign*cursor[k]<limit){
            const x=cursor[k]
            const [u,v]=hash4(sign*++ordinal[k],j,98)
            const next=x+sign*(.092+.134*u+.054*v*v)
            lay(rectangle(Math.min(x,next),Math.max(x,next),z,end))
            cursor[k]=next
          }
        }
        flush()
      }
    }
  }
}

export function courses(w, h, lay, walk) {
  const pitch = walk ? 0.084 : 0.113
  for (let j = Math.floor(-h / pitch); j < h / pitch; j++) {
    const [a] = hash4(j, 0, 124)
    let x = -w - 0.1 * a
    for (let i = 0; x < w; i++) {
      const end = x + pitch * (1.1 + hash4(i, j, 468)[0] * (walk ? 0.45 : 1.35))
      const z = j * pitch
      if (!walk || x < -0.68 || end > 0.68) {
        if (walk && x < -0.68 && end > -0.68) lay(rectangle(x, -0.68, z, z + pitch))
        else lay(rectangle(walk && end > 0.68 ? Math.max(0.68, x) : x, end, z, z + pitch))
      }
      x = end
    }
  }
  if (walk)
    for (const [a, b] of [
        [-0.68, 0.06],
        [0.06, 0.68]
      ]) {
      // Set out both runs from survey marks in world space. Keep the
      // stagger when a smaller patch is built for inspection.
      const mark=(j,left)=>(left ? -.12 : .12)+j*.47+.19*(hash4(j,left ? -68 : 6,34)[0]-.5)
      for(let j=Math.floor(-h/.47)-1;j<=Math.ceil(h/.47);j++) {
        const left=a<0
        const start=mark(j,left), end=mark(j+1,left)
        // Share every T junction before the walk bends. Interpolating
        // the long edge across an opposing joint would open a wedge.
        const middle=mark(left ? j : j+1,!left)
        const slab=rectangle(a,b,start,end)
        slab.splice(left ? 2 : 4,0,[.06,middle])
        lay(slab,true)
      }
    }
}

// Start at each kerb, retaining the final cut in each row between batches.
// Keeping batches local lets Three cull the back and sides before upload.
export function carriageway(w,h,edge,lay,flush) {
  // Three metre carriageway, then a continuous header and courses of flags.
  // Stop every row on the same arris, absorbing small closures in the last sett.
  const limitX = 4.62
  const road = Math.min(w,limitX)
  const pitch=0.113
  for (const sign of [-1,1]) {
    for (let group=Math.floor(-h/pitch/46); group*46*pitch<h; group++) {
      const cursor = new Float64Array(46).fill(edge)
      const ordinal = new Uint32Array(46)
      for (let limit=edge; limit<road; limit+=5) {
        for (let k=0;k<46;k++) {
          const j=46*group+k, z=j*pitch
          if (z+pitch < -h || z>h) continue
          while (cursor[k]<Math.min(road,limit+5)) {
            const start=cursor[k]
            const [a,b]=hash4(sign*++ordinal[k],j,468)
            const next=start+pitch*(1.09+a*1.12+b*.29)
            const end=limitX-next<.073 ? limitX : next
            lay(rectangle(sign<0 ? -end : start,sign<0 ? -start : end,z,z+pitch))
            cursor[k]=end
          }
        }
        flush()
      }
    }
    let left=limitX
    for (let i=0;left<w;i++) {
      const right=left+(i===0 ? .21 : .41+.23*hash4(sign,i,712)[0])
      for (const dir of [-1,1]) {
        let start=0.32*hash4(i,sign,401)[1]
        for (let j=0;dir*start<h;j++) {
          const length=(i===0 ? .68 : .37)+.33*hash4(dir*(j+1),sign*i,502)[0]
          const end=start+dir*length
          lay(rectangle(sign<0 ? -right : left,sign<0 ? -left : right,
            Math.min(start,end),Math.max(start,end)),true)
          start=end
        }
      }
      left=right
      if (i%5===4) flush()
    }
    flush()
  }
}

// The gutter is laid lengthwise. Beyond the upstand the longer flags
// start a fresh bond, with a fixed origin for cropped detail studies.
export function footway(edge,w,h,lay) {
  let left=edge
  for (let i=0;left<w+.36;i++) {
    const right=left+(i===0 ? .145 : i===1 ? .194 : .41+.18*hash4(i,0,532)[0])
    for (const sign of [-1,1]) {
      let z=(i%2)*.103
      for (let j=1;sign*z<h;j++) {
        const unit=hash4(i,sign*j,433)[1]
        const length=i===0 ? .14+.14*unit : i===1 ? .52+.33*unit : .38+.31*unit
        const end=z+sign*length
        lay(rectangle(left,right,Math.min(z,end),Math.max(z,end)),i!==0)
        z=end
      }
    }
    left=right
  }
}
