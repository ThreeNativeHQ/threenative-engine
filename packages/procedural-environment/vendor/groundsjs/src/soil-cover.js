// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for living tussocks, low herbs and cut straw over dry wheel beds.
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial } from 'three'
import { hashWord } from './hash.js'
import { clamp, swellNoise } from './surfaces/base.js'
import { form } from './litter/forms.js'
import { plantGeometry } from './scatter.js'

const greens = [0x788c39, 0x566e28, 0x97a548, 0x677e32, 0x536931]

// Each tuft has a dark base, fanned tips and occasional ripe stems.
// Use the same geometry beside lanes and between the two wheel beds.
export function tuft(point, tint, rand, x, y, z, height, count, at) {
  const colours = [0x868840, 0x697737, 0xb7a353, 0x9a9946, 0x758139]
  tint.setHex(colours[Math.floor(rand() * colours.length)]).multiplyScalar(0.69 + 0.72 * rand())
  const radius = height * 0.4
  const green = at && greens[Math.floor(rand() * greens.length)]
  for (let j = 0; j < count; j++) {
    const angle = 6.28 * rand(),
      u = Math.cos(angle),
      v = Math.sin(angle)
    const rootRadius = at ? radius * (.09 + .65 * rand()) : radius
    const a = x + rootRadius * u,
      b = z + rootRadius * v
    const spread = 0.003 + height * 0.016
    if (at) {
      // Stems bend together in a tussock but open in different directions.
      const dry = rand() < .18
      tint.setHex(dry ? 0xb39455 : green).multiplyScalar(.58 + .89 * rand())
      const rise = height * (.56 + .68 * rand()), root = at(a, b) - .003
      const bend = .21 + .62 * rand() + (dry ? .18 : 0), r = spread * (.29 + .22 * rand())
      function blade(t, side) {
        const out = rise * (.08 * t + bend * t * t)
        const edge = side * r * (1 - .63 * t)
        point(a + out * (u + .41) + v * edge, root + rise * (1.29 * t - bend * 1.11 * t * t),
          b + out * (v - .18) - u * edge, .31 + 1.04 * t + .12 * side)
      }
      for (let k = 0; k < 3; k++) {
        const from = k / 3, to = (k + 1) / 3
        blade(from, 1)
        blade(from, -1)
        blade(to, k === 2 ? 0 : -1)
        if (k < 2) {
          blade(from, 1)
          blade(to, -1)
          blade(to, 1)
        }
      }
      continue
    }
    point(a + spread * v, y, b - spread * u, 0.24)
    point(a - spread * v, y, b + spread * u, 0.46)
    point(a + radius * u + 0.25 * height, y + height * (0.45 + 0.73 * rand()), b + radius * v, 1.52)
  }
  if (height > 0.14 && rand() < 0.31) {
    tint.setHex(0xc0ad67)
    const a = x + 0.21 * height,
      b = y + 1.39 * height
    point(x - 0.002, y, z, 0.32)
    point(x + 0.002, y, z, 0.42)
    point(a, b, z, 0.95)
    point(a - 0.006, b - 0.035, z, 0.72)
    point(a + 0.005, b - 0.04, z, 0.85)
    point(a + 0.009, b + 0.022, z, 1.39)
  }
}

export function soilCover(grid, at, { meadow, stubble }, seed, turf, contact) {
  const { columns: w, rows: h, x0, z0, dx, dz, wetness, rut, footprint, density } = grid
  const width = (w - 1) * dx,
    depth = (h - 1) * dz
  const positions = [],
    rgb = [],
    tint = new Color()
  let n = 0
  const rand = () => (hashWord(n++, 319, seed) >>> 0) / 4294967296
  function point(x, y, z, c) {
    positions.push(x, y, z)
    rgb.push(tint.r * c, tint.g * c, tint.b * c)
  }
  // Darken the buried rim of each broken, tilted cap. The base follows
  // the same triangle interpolation as the CPU contact query.
  function clod(x, z, y, r, stone = false) {
    const rock = stone || rand() < 0.32
    contact?.stamp(x, z, r * .98, .62)
    tint.setHex(rock ? (rand() < 0.6 ? 0x897e70 : 0xb6ab99) : rand() < 0.6 ? 0x745239 : 0x9a7850)
    const angle = rand() * 6.28,
      scale = 0.48 + rand() * 0.63,
      peak = y + r * (rock ? 0.54 : 0.69)
    let a = x + r * Math.cos(angle),
      b = z + r * Math.sin(angle) * scale
    for (let j = 1; j <= 6; j++) {
      const theta = angle + (j * Math.PI) / 3
      const radius = j === 6 ? r : r * (0.72 + 0.54 * rand())
      const c = x + radius * Math.cos(theta),
        d = z + radius * Math.sin(theta) * scale
      point(a, y - 0.001, b, 0.36)
      point(x + 0.19 * r, peak, z, 1.12)
      point(c, y - 0.001, d, 0.45)
      a = c
      b = d
    }
  }
  const herb = turf ? plantGeometry(8, 0) : null
  function rosette(x, z) {
    const { position: p, mark } = herb.attributes
    const angle = 6.28 * rand(), size = .64 + .48 * rand()
    const u = size * Math.cos(angle), v = size * Math.sin(angle)
    tint.setHex(rand() < .58 ? 0x92a14c : 0x56722f)
    contact?.stamp(x, z, .045 * size, .87)
    for (const id of herb.index.array) {
      const px = x + p.getX(id) * u - p.getZ(id) * v
      const pz = z + p.getX(id) * v + p.getZ(id) * u
      point(px, at(px, pz) + size * .94 * p.getY(id), pz, mark.getY(id))
    }
  }
  const attempts = Math.min(meadow ? 5200 : 3900, width * depth * 79)
  for (let i = 0; i < attempts; i++) {
    const x = x0 + rand() * width,
      z = z0 + rand() * depth
    const k = Math.round((x - x0) / dx) + w * Math.round((z - z0) / dz)
    if (turf && rut[k] > .1 && wetness[k] < .31 && rand() < .56)
      clod(x, z, at(x, z), .004 + .013 * rand() ** 2, true)
    if (footprint[k] > 0.04 || wetness[k] > 0.82 || density[k] > 0.4 || rut[k] > 0.1) continue
    const patch = swellNoise(0.84 * x + 0.38 * z, 0.84 * z - 0.38 * x, seed + 21)
    const grass = turf ? rand() < turf(x, z) * (.28 + .96 * patch)
      : meadow ? patch > 0.21 : patch > 0.69 && rand() < 0.27
    if (turf && !grass && rand() > .33) continue
    if (!grass && rand() > patch + 0.19) continue
    const y = at(x, z)
    if (grass && turf) {
      if (rand() < .054 + .16 * (1 - turf(x, z))) rosette(x, z)
      else {
        const height = .073 + .143 * patch * rand()
        contact?.stamp(x, z, .30 * height, .72)
        tuft(point, tint, rand, x, y - .003, z, height, 12, at)
      }
    } else if (grass) tuft(point, tint, rand, x, y - 0.003, z, 0.063 + 0.18 * rand(), 9)
    else {
      const radius = turf ? .004 + .013 * rand() ** 2 : 0.007 + (0.021 + 0.018 * Math.min(1, width / 30)) * rand() ** 3
      clod(x, z, y, radius)
      if (rand() < 0.18) {
        const a = x + radius * 1.52,
          b = z + radius * 0.47
        if (a < x0 + width && b < z0 + depth) clod(a, b, at(a, b), radius * 0.48)
      }
    }
  }
  herb?.dispose()
  const cuts = {}
  if (stubble) {
    const steps = turf ? 4 : 2
    const stems = [0, 1, 2].map(variant => form('straw', true, variant, false, steps))
    const straw = form('needle', true, 0, false, steps)
    const samples = Math.ceil(Math.min(width * depth * 234, 6200))
    for (let i = 0; i < samples; i++) {
      // Draw a scattered prefix of whole stems at lower detail.
      const level = i === Math.floor(samples * .17) ? 'low' : i === Math.floor(samples * .49) ? 'medium' : null
      if (level) {
        cuts[level] = positions.length / 3
        contact?.capture(level)
      }
      if (positions.length >= 9 * 112000) break
      const x = x0 + rand() * width, z = z0 + rand() * depth
      const share = typeof stubble === 'function' ? stubble(x, z) : stubble
      if (rand() >= clamp(share)) continue
      const short = rand() < .38
      const stem = short ? straw : stems[Math.floor(rand() * stems.length)]
      const { position: p, color } = stem.attributes
      const length = short ? .034 + .055 * rand() : .089 + .119 * rand() ** 1.5
      const angle = (rand() < .5 ? 0 : Math.PI) + (rand() - .5) * (rand() < .48 ? 1.34 : Math.PI)
      const u = Math.cos(angle), v = Math.sin(angle)
      const sink = .0011 * rand(), bend = (rand() - .5) * .17
      tint.setHex([0xc69b55, 0xb4823d, 0x98703a, 0x997545, 0xd7b775][Math.floor(rand() * 5)])
      tint.multiplyScalar(.68 + .46 * rand())
      // Follow each bend of the shaft with a narrow contact on the bed.
      let ax, az
      function lay(id, shadow) {
        const a = p.getX(id), arch = Math.max(0, 1 - 4 * a * a)
        const b = p.getZ(id) + bend * arch
        const px = x + length * (a * u - b * v)
        const pz = z + length * (a * v + b * u)
        if (shadow) {
          if (id) {
            const n = Math.ceil(Math.hypot(px - ax, pz - az) / .004)
            for (let j = 0; j < n; j++)
              contact.stamp(ax + (px - ax) * j / n, az + (pz - az) * j / n, .0028, .53 - .19 * arch)
          }
          ax = px
          az = pz
          return
        }
        point(px, at(px, pz) + .0009 + length * (p.getY(id) + .014 * arch) - sink, pz, color.getX(id))
      }
      if (contact) for (let j = 0; j <= steps; j++) lay(j * 3, true)
      for (const id of stem.index.array) lay(id, false)
    }
    for (const stem of stems) stem.dispose()
    straw.dispose()
  }
  if (!positions.length) return null
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new Float32BufferAttribute(rgb, 3))
  g.computeVertexNormals()
  const mesh = new Mesh(g, new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.98 }))
  if (stubble) mesh.userData.coverCuts = cuts
  mesh.name = 'grounds-soil-cover'
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}
