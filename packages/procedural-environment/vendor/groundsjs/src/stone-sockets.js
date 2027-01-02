// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { DataTexture, RedFormat, LinearFilter, LinearMipmapLinearFilter } from 'three'

// Approximate lost skylight at the bedding plane. Accumulate contributions
// from opposing shoulders so a narrow channel is darker than an open gap.
export function socketShadows(w,h) {
  const nx=Math.min(2048, Math.ceil(w*160)), nz=Math.min(2048, Math.ceil(h*160))
  const sx=nx/(2*w), sz=nz/(2*h)
  const data=new Uint8Array(nx*nz)
  const texture=new DataTexture(data,nx,nz,RedFormat)
  texture.magFilter=LinearFilter
  texture.minFilter=LinearMipmapLinearFilter
  texture.generateMipmaps=true
  texture.needsUpdate=true
  function stamp(x,z,poly,height) {
    if (height<=0) return
    let rx=0, rz=0
    for (const [u,v] of poly) {
      rx=Math.max(rx,Math.abs(u-x))
      rz=Math.max(rz,Math.abs(v-z))
    }
    const a=(.98*rx+height+.013)*sx, b=(.98*rz+height+.013)*sz
    const cx=(x+w)*sx-.5, cz=(z+h)*sz-.5
    const strength=Math.min(236,height*10700)
    const end=Math.min(nx-1,cx+a)
    for (let j=Math.max(0,Math.ceil(cz-b));j<nz && j<=cz+b;j++) {
      const row=1-((j-cz)/b)**2
      for (let i=Math.max(0,Math.ceil(cx-a));i<=end;i++) {
        const weight=row-((i-cx)/a)**2
        if (weight>0) {
          const k=j*nx+i
          data[k]=Math.min(255,data[k]+strength*weight)
        }
      }
    }
  }
  return {texture,stamp}
}
