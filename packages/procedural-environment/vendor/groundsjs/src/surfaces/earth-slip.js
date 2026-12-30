// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to share folded edges with undermined surfaces.
import { BufferGeometry, Float32BufferAttribute, Mesh, DoubleSide } from 'three'
import { swellNoise as noise } from './base.js'

// Sample a strip in material coordinates. The leading edge rolls back
// over itself as faster slip behind catches up with the drying surface.
export function slipFront(age, shearLine) {
  return ([w, h], [cx, cz], height, overview, grid, quality, material) => {
    const positions = [], state = []
    const x0 = Math.max(-2, cx - w / 2), x1 = Math.min(2, cx + w / 2)
    const columns = quality === 'high' ? 440 : 132
    const rows = quality === 'high' ? 54 : 22
    if (x1 <= x0 || Math.abs(cz) > h / 2 + 2) return null
    for (let i = 0; i <= columns; i++) {
      const x = x0 + (x1 - x0) * i / columns
      let z0 = 0
      for (let j = 0; j < 4; j++) z0 -= shearLine(x, z0)
      const soft = (1 - age(x, z0)) ** 1.7
      const heave = soft * (.43 + noise(x * 7, z0 * 8, 1241))
      // Material catches on drier inclusions. A second buckle develops
      // behind the advancing front where the slip slows down.
      const arrest = noise(x * 4.1, z0 * 2.3, 1273)
      const buckle = .59 + .16 * arrest + .031 * Math.sin(17 * x)
      for (let j = 0; j <= rows; j++) {
        const u = j / rows
        const ridge = Math.exp(-317 * (u - buckle) ** 2)
        const lip = Math.exp(-147 * (u - .36 - .09 * arrest) ** 2)
        const seam = Math.exp(-643 * (u - buckle + .066) ** 2)
        const strain = Math.sin(83 * u + 3.2 * Math.sin(13 * x) + 5.1 * noise(x * 23, u * 9, 1242))
        const z = Math.max(cz - h / 2, Math.min(cz + h / 2, z0 + .39 * u - .103 - heave * (.068 * lip + .027 * ridge)))
        const fold = .059 * lip + (.014 + .033 * arrest) * ridge - .014 * seam + (.019 + .006 * strain * noise(x * 14, u * 9, 1243)) * Math.sin(Math.PI * u)
        positions.push(x, height(x, z) + heave * fold - .006, z)
        state.push(-1, seam, ridge, .5)
      }
    }
    return foldedStrip(positions, state, rows + 1, quality, material)
  }
}

export function foldedStrip(positions, state, stride, quality, material, side = DoubleSide) {
  const indices = []
  for (let k = stride; k < positions.length / 3; k++) {
    if (k % stride === 0) continue
    const prev = k - stride
    indices.push(prev - 1, prev, k, prev - 1, k, k - 1)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('groundState', new Float32BufferAttribute(state, 4))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const skin = material.clone()
  skin.side = side
  skin.onBeforeCompile = material.onBeforeCompile
  skin.customProgramCacheKey = material.customProgramCacheKey
  const mesh = new Mesh(geo, skin)
  mesh.castShadow = quality !== 'low'
  mesh.receiveShadow = true
  return mesh
}
