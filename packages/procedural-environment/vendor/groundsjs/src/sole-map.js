// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to sample boot tread and displaced mud at the same scale as the footing.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter } from 'three'
import { sole, pressure, lip, boot } from './sole.js'
import { hashWord } from './hash.js'

const pitch = 0.0035,
  tile = 128,
  pad = 4,
  span = tile - 2 * pad,
  width = span * pitch
function texture(bytes, w, h, mips) {
  const t = new DataTexture(new Uint8Array(bytes.buffer), w, h)
  t.magFilter = mips ? LinearFilter : NearestFilter
  t.minFilter = mips ? LinearMipmapLinearFilter : NearestFilter
  t.generateMipmaps = mips
  t.needsUpdate = true
  return t
}

// Allocate only occupied pages. Duplicate four texels on each side so that
// gradients and the first two mip levels stay continuous across page edges.
export function soleMap(prints, grid, uniforms) {
  const cols = Math.ceil(((grid.columns - 1) * grid.dx) / width)
  const rows = Math.ceil(((grid.rows - 1) * grid.dz) / width)
  const pages = new Map()
  for (const p of prints) {
    const r = Math.hypot(0.62 * p.length, 0.8 * p.width) + pad * pitch
    const x = p.x - grid.x0,
      z = p.z - grid.z0
    for (let j = Math.max(0, Math.floor((z - r) / width)); j < rows && j * width < z + r; j++)
      for (let i = Math.max(0, Math.floor((x - r) / width)); i < cols && i * width < x + r; i++) {
        const key = j * cols + i
        if (!pages.has(key)) pages.set(key, [])
        pages.get(key).push(p)
      }
  }
  const stride = Math.min(64, Math.max(1, Math.ceil(Math.sqrt(pages.size))))
  const w = stride * tile,
    h = tile * Math.min(64, Math.max(1, Math.ceil(pages.size / stride)))
  const data = new Uint8ClampedArray(w * h * 4),
    lookup = new Uint8Array(cols * rows * 4)
  const neutral = new Uint8Array([128, 128, 128, 0])
  new Uint32Array(data.buffer).fill(new Uint32Array(neutral.buffer)[0])
  const y = new Float32Array(tile * tile)
  let page = 0
  for (const [key, list] of pages) {
    if (page >= 4096) break
    const u = page % stride,
      v = Math.floor(page / stride)
    lookup[key * 4] = u + 1
    lookup[key * 4 + 1] = v + 1
    page++
    const x0 = grid.x0 + (key % cols) * width + (0.5 - pad) * pitch
    const z0 = grid.z0 + Math.floor(key / cols) * width + (0.5 - pad) * pitch
    y.fill(0)
    let left = tile,
      right = 0,
      top = tile,
      bottom = 0
    for (const p of list) {
      const rx = (0.62 * p.length * Math.abs(p.u) + 0.8 * p.width * Math.abs(p.v)) / pitch
      const rz = (0.62 * p.length * Math.abs(p.v) + 0.8 * p.width * Math.abs(p.u)) / pitch
      const cx = (p.x - x0) / pitch,
        cz = (p.z - z0) / pitch
      const mud = Math.min(1, Math.max(0, (p.depth - 0.01) / 0.016))
      // Clip rows to the rotated sole strip before evaluating heel and lip.
      const reach = (0.79 * p.width) / (pitch * Math.abs(p.v))
      for (let j = Math.max(0, Math.floor(cz - rz)); j < tile && j <= cz + rz; j++) {
        const mid = p.v ? cx + ((j - cz) * p.u) / p.v : cx
        const end = Math.min(tile - 1, cx + rx, Math.ceil(mid + reach))
        for (let i = Math.max(0, Math.floor(cx - rx), Math.floor(mid - reach)); i <= end; i++) {
          const a = (((i - cx) * p.u + (j - cz) * p.v) * pitch) / p.length
          const b = (((j - cz) * p.u - (i - cx) * p.v) * pitch) / p.width
          if (Math.abs(b) > 0.79 || Math.abs(a) > 0.62) continue
          const grit =
            (hashWord(Math.round((i - cx) * 0.58), Math.round((j - cz) * 0.58), 81) & 65535) / 65535
          const k = j * tile + i
          let relief
          if (p.tread === 'boot') {
            relief = boot(a, b, p.side, mud, grit)
          } else {
            const d = sole(a, b, p.side) + (0.012 + 0.019 * mud) * (grit - 0.5)
            if (d > 0.32) continue
            const lug = Math.abs(a + 0.052 * Math.abs(b)) % 0.116
            const tread =
              grit > 0.4 && lug < 0.016 && Math.abs(b) > 0.055 && Math.abs(a + 0.13) > 0.065
                ? 0.025 * (1 - mud)
                : 0
            const depression = pressure(a, d, mud) * (1 - tread)
            const crumb = (a > 0.39 || b * p.side > 0.4) && d > 0.074 && grit > 0.84 ? 0.14 * grit : 0
            relief = lip(a, b, p.side, d) + crumb - depression
          }
          const value = p.depth * Math.min(1, p.strength) * relief
          if (Math.abs(value) > 0.000001) {
            left = Math.min(i, left)
            right = Math.max(i, right)
            top = Math.min(j, top)
            bottom = Math.max(j, bottom)
          }
          y[k] = value < 0 ? Math.min(value, y[k]) : y[k] < 0 ? y[k] : Math.max(value, y[k])
        }
      }
    }
    for (let j = Math.max(1, top - 1); j <= Math.min(tile - 2, bottom + 1); j++)
      for (let i = Math.max(1, left - 1); i <= Math.min(tile - 2, right + 1); i++) {
        const k = j * tile + i,
          n = 4 * ((j + v * tile) * w + u * tile + i)
        data[n] = 128 + ((y[k - 1] - y[k + 1]) * 62) / (2 * pitch)
        data[n + 1] = 128 + ((y[k - tile] - y[k + tile]) * 62) / (2 * pitch)
        data[n + 2] = 128 + 4000 * y[k]
        data[n + 3] = 255 * Math.min(1, Math.abs(y[k]) * 700)
      }
  }
  const index = texture(lookup, cols, rows, false),
    atlas = texture(data, w, h, true)
  uniforms.gSolePages = { value: index }
  uniforms.gSoles = { value: atlas }
  return () => {
    index.dispose()
    atlas.dispose()
  }
}

export const soleGLSL = `
#ifdef SOLES
  vec2 pageUV=(p-gBox.xy)/${width};
  vec2 page=texelFetch(gSolePages,ivec2(floor(pageUV)),0).rg*255.-1.;
  float closePrint=1.-smoothstep(.006,.018,fp);
  if(page.x>=0. && closePrint>0.){
    vec2 dims=vec2(textureSize(gSoles,0));
    vec2 uv=(page*128.+4.+fract(pageUV)*120.)/dims;
    vec4 stamp=textureGrad(gSoles,uv,wx/(.0035*dims),wy/(.0035*dims));
    float bed=clamp((128.-255.*stamp.b)/82.,0.,1.);
    vec2 wall=(stamp.rg*255.-128.)/62.;
    // Sample the sunward wall in the same page. Its height above the
    // floor gives a short soft contact shadow at the inside of the lip.
    vec2 ray=gSun.xz/max(.2,gSun.y);
    vec2 ahead=clamp(fract(pageUV)*120.+4.+ray*4.,vec2(1.),vec2(126.));
    float obstacle=textureLod(gSoles,(page*128.+ahead)/dims,0.).b;
    float shade=smoothstep(.08,.27,obstacle-stamp.b);
#ifdef LEAF_MUD
    // Compressed silt stays dark inside the tread, while the squeezed
    // ridge catches diffuse sky light even without direct sun.
    float ridge=clamp((stamp.b*255.-128.)/24.,0.,1.);
    s.colour*=1.+closePrint*(.14*ridge-.35*bed);
    wet*=1.-.44*ridge*closePrint;
    s.ao*=1.-.19*shade*bed*closePrint;
#endif
    s.lit*=1.-.72*shade*bed*closePrint;
    s.slope=s.slope*(1.-.67*bed*closePrint)+closePrint*wall*.72;
    s.ao*=1.-.31*bed*closePrint;
    s.rough=mix(s.rough,.59,bed*closePrint);
    wet=max(wet,.36*bed*closePrint);
  }
#endif
`
