// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, TextureLoader } from 'three'

/** Tileable value noise, four independent channels centred on 0.5. */
export function noiseTexture(size = 256, seed = 7) {
  let s = seed
  const random = () => (s = (s * 16807) % 2147483647) / 2147483647, data = new Uint8Array(size * size * 4)
  for (let c = 0; c < 4; c++) {
    const sum = new Float32Array(size * size)
    for (let cells = 8, gain = 1; cells <= 64; cells *= 2, gain *= 0.55) {
      const grid = Float32Array.from({ length: cells * cells }, random)
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = x * cells / size, v = y * cells / size, i = Math.floor(u), j = Math.floor(v)
        let a = u - i, b = v - j; a *= a * (3 - 2 * a); b *= b * (3 - 2 * b)
        const next = (i + 1) % cells, top = j * cells, bottom = ((j + 1) % cells) * cells
        sum[y * size + x] += gain * ((grid[top+i] * (1 - a) + grid[top+next] * a) * (1 - b) + (grid[bottom+i] * (1 - a) + grid[bottom+next] * a) * b)
      }
    }
    let lo = Infinity, hi = -Infinity
    for (const v of sum) { if (v < lo) lo = v; if (v > hi) hi = v }
    sum.forEach((v, i) => { data[i * 4 + c] = 255 * (v - lo) / (hi - lo) })
  }
  const t = new DataTexture(data, size, size, RGBAFormat)
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true
  return t
}

/** Loads the supplied maps. Pass another base URL when your bundler moves the files. */
export async function loadTextures(base = new URL('../textures/', import.meta.url).href, anisotropy = 8) {
  const loader = new TextureLoader()
  const [gravel, gravelNormal, lawn] = await Promise.all(['gravel', 'gravel-normal', 'lawn'].map(n => loader.loadAsync(`${base}${n}.webp`)))
  for (const t of [gravel, gravelNormal, lawn]) { t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = anisotropy }
  gravel.colorSpace = lawn.colorSpace = SRGBColorSpace
  return { gravel, gravelNormal, lawn, dispose() { gravel.dispose(); gravelNormal.dispose(); lawn.dispose() } }
}
