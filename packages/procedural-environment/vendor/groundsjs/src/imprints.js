// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to pass suspended silt to the clipped water material.
import { basinWater } from './water.js'
import { wheelMap } from './wheel-map.js'
import { soleMap } from './sole-map.js'
import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter } from 'three'
import { bakeGround } from './grid.js'

// Build once after the layer relief and deposits are known. Vertex state,
// the CPU sampler and the clipped water all share the same grid.
export function imprints(field, grounds, size, centre, cell, options, uniforms) {
  const resolution = size.map((s) => Math.ceil(s / cell) + 1)
  const grid = bakeGround(
    {
      sample: field.sample,
      support: grounds.support,
      layerMaps: grounds.layerMaps,
      wheelWidth: grounds.wheelWidth,
    },
    { ...options, size, centre, resolution },
  )
  const { columns: w, rows: h, height: y, dx, dz } = grid
  const pixels = new Uint8ClampedArray(w * h * 4)
  for (let j = 0, k = 0; j < h; j++)
    for (let i = 0; i < w; i++, k++) {
      const sx = (y[i ? k - 1 : k] - y[i < w - 1 ? k + 1 : k]) / ((i === 0 || i === w - 1 ? 1 : 2) * dx)
      const sz = (y[j ? k - w : k] - y[j < h - 1 ? k + w : k]) / ((j === 0 || j === h - 1 ? 1 : 2) * dz)
      const l = Math.hypot(sx, 1, sz)
      pixels[k * 4] = 128 + (127 * sx) / l
      pixels[k * 4 + 1] = 128 + (127 * sz) / l
      pixels[k * 4 + 2] = 255 * Math.max(grid.rut[k], grid.footprint[k], 0.54 * grid.density[k])
      pixels[k * 4 + 3] = 255 * grid.wetness[k]
    }
  const map = new DataTexture(new Uint8Array(pixels.buffer), w, h)
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.needsUpdate = true
  uniforms.gImprint = { value: map }

  const freeSoles = !options.overview && grounds.soles?.length ? soleMap(grounds.soles, grid, uniforms) : null
  const tracks =
    grounds.wheels &&
    wheelMap(grounds.wheels, size, centre, options.overview, grounds.layerMaps ? 0.012 : 0.006)
  if (tracks) uniforms.gWheelBed = { value: tracks }
  const water = options.puddles ? basinWater(grid, uniforms.gNoise.value, options.puddles.turbidity) : null
  return {
    grid,
    water,
    geometry: terrainGrid(grid),
    dispose() {
      freeSoles?.()
      tracks?.dispose()
      map.dispose()
      water?.traverse((m) => {
        m.geometry.dispose()
        m.material.dispose()
      })
    },
  }
}

// A baked sheet has no clipping walls. Emit its existing regular grid directly,
// preserving the diagonal and triangle order used by grid.query and scatter.
function terrainGrid({
  columns: w,
  rows: h,
  x0,
  z0,
  dx,
  dz,
  height,
  rut,
  ridge,
  wetness,
  shore,
  puddleLevel,
}) {
  const n = w * h
  const pos = new Float32Array(3 * n),
    state = new Float32Array(4 * n)
  const Index = n >= 65535 ? Uint32Array : Uint16Array
  const ids = new Index(6 * (w - 1) * (h - 1))
  for (let j = 0, k = 0, t = 0; j < h; j++)
    for (let i = 0; i < w; i++, k++) {
      pos[k * 3] = x0 + i * dx
      pos[k * 3 + 1] = height[k]
      pos[k * 3 + 2] = z0 + j * dz
      state[4 * k] = Number.isFinite(puddleLevel[k]) ? 1 : shore[k]
      state[4 * k + 1] = rut[k]
      state[4 * k + 2] = ridge[k]
      state[4 * k + 3] = wetness[k]
      if (i === w - 1 || j === h - 1) continue
      ids[t++] = k
      ids[t++] = k + w
      ids[t++] = k + w + 1
      ids[t++] = k
      ids[t++] = k + w + 1
      ids[t++] = k + 1
    }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('groundState', new BufferAttribute(state, 4))
  g.setIndex(new BufferAttribute(ids, 1))
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}
