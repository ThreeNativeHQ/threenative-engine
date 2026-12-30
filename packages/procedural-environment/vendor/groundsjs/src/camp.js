// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { bakeGround } from './grid.js'
import { tuft } from './soil-cover.js'
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial } from 'three'
import { createGrounds } from './height.js'
import { baked, pigment } from './surfaces/bake.js'
import { hashWord } from './hash.js'
import { smooth, swellNoise as noise } from './surfaces/base.js'

// Use the same approaches for grass loss, wet mud and individual footsteps.
// Index by metre so paint work is independent of the total length of a walk.
function lanes(routes, wheels = false) {
  const cells = new Map(),
    long = []
  for (const route of routes) {
    const points = route.points ?? route
    for (let j = 1; j < points.length; j++) {
      const [x, z] = points[j - 1],
        [a, b] = points[j]
      const u = a - x,
        v = b - z,
        inv = 1 / (u * u + v * v)
      if (!Number.isFinite(inv)) continue
      const segment = { x, z, u, v, inv, gauge: wheels ? (route.gauge ?? 1.47) * 0.5 : 0 }
      if (inv < 1 / 65536) {
        long.push(segment)
        continue
      }
      for (let i = 0, n = Math.ceil(Math.sqrt(1 / inv)); i <= n; i++) {
        const X = Math.floor(x + (i * u) / n),
          Z = Math.floor(z + (i * v) / n)
        for (let k = X - 2; k <= X + 2; k++)
          for (let m = Z - 2; m <= Z + 2; m++) {
            const key = k + m * 65536
            if (!cells.has(key)) cells.set(key, [])
            const cell = cells.get(key)
            if (cell.at(-1) !== segment) cell.push(segment)
          }
      }
    }
  }
  function distance(x, z, candidates) {
    let best = 4
    if (candidates)
      for (const a of candidates) {
        const dx = x - a.x,
          dz = z - a.z
        const t = Math.max(0, Math.min(1, (dx * a.u + dz * a.v) * a.inv))
        const d2 = (dx - t * a.u) ** 2 + (dz - t * a.v) ** 2
        best = Math.min(best, wheels ? (Math.sqrt(d2) - a.gauge) ** 2 : d2)
      }
    return best
  }
  return (x, z) =>
    Math.sqrt(
      Math.min(distance(x, z, long), distance(x, z, cells.get(Math.floor(x) + 65536 * Math.floor(z)))),
    )
}

export function campGround({
  seed = 815,
  burns = [{ position: [0, 0], radius: 0.64 }],
  walks,
  masks,
  ...terrain
} = {}) {
  for (const {
    position: [x, z],
    radius,
  } of burns)
    if (!Number.isFinite(x + z + radius) || radius <= 0) throw new RangeError('Invalid burn radius')
  const [cx, cz] = burns[0]?.position ?? [0, 0]
  const routes =
    walks ??
    Array.from({ length: 5 }, (_, i) => {
      const a = seed * 0.017 + i * 1.29 + 1.01 * noise(i, 3, seed),
        u = Math.cos(a),
        v = Math.sin(a)
      const points = [-1.6, 1, 3.8, 7.6, 13, 22].map((t, j) => {
        const bend = 1.04 + (0.51 + 0.31 * Math.abs(t)) * (noise(i, j, seed + 7) - 0.5)
        return [cx + u * t - v * bend, cz + v * t + u * bend]
      })
      if (i && burns[i]) points.splice(2, 4, [burns[i].position[0] + burns[i].radius, burns[i].position[1]])
      return {
        points,
        phase: 0.6 * noise(i, 7, seed),
        wander: 0.12,
        stride: 0.58 + 0.17 * noise(i, 4, seed),
        depth: 0.013,
      }
    })
  const grounds = createGrounds({ seed, uneven: 0.034, ...terrain, walks: routes })
  const lane = lanes(routes)
  const tyres = terrain.paths?.length ? lanes(terrain.paths, true) : null
  function heat(x, z) {
    let best = 4
    for (const b of burns) {
      const u = (x - b.position[0]) / b.radius,
        v = (z - b.position[1]) / b.radius
      best = Math.min(best, u * u + v * v)
    }
    if (best >= 3) return 0
    return 1 - smooth(0.22, 1.43, Math.sqrt(best) + 0.28 * (noise(x * 5, z * 5, seed + 39) - 0.5))
  }
  function wear(x, z) {
    const grain = noise(0.81 * x + 0.47 * z, 0.81 * z - 0.47 * x, seed + 18) - 0.5
    const centre = 1 - smooth(1.45, 4.1, Math.sqrt((x - cx) ** 2 + (z - cz) ** 2) + 1.4 * grain)
    const travel = tyres ? 1 - smooth(0.1, 0.45, tyres(x, z) + 0.52 * grain) : 0
    return Math.max(travel, centre, 1 - smooth(0.05, 1.45, lane(x, z) + 0.92 * grain))
  }
  // Mask values are local multipliers, so a caller can exclude individual
  // layers without needing to reproduce the procedural distribution.
  function mask(name, x, z) {
    const value = masks?.[name] ?? 1
    const amount = typeof value === 'function' ? value(x, z) : value
    if (!Number.isFinite(amount)) throw new RangeError('Invalid camp mask')
    return Math.max(0, Math.min(1, amount))
  }
  function ashAt(x, z, hot, patches, grain) {
    return smooth(0.34, 1, hot + 0.48 * (patches - 0.5) + 0.32 * (grain - 0.5)) * mask('ash', x, z)
  }
  // Split wood accumulates in pockets just outside the hot centre.
  function wood(x, z) {
    let edge = 0
    for (const {
      position: [a, b],
      radius,
    } of burns) {
      const d = Math.sqrt((x - a) ** 2 + (z - b) ** 2) - radius
      edge = Math.max(edge, smooth(-0.12, 0.14, d) * (1 - smooth(0.25, 1.08, d)))
    }
    return edge && edge * smooth(0.41, 0.72, noise(x * 3.1 + z, z * 3.1 - x, seed + 72)) * mask('chips', x, z)
  }
  function mudAt(x, z) {
    return (
      cachedWear(x, z) *
      smooth(0.21, 0.88, noise(x * 0.63 + 0.36 * z, z * 0.63 - 0.36 * x, seed + 8)) *
      (1 - heat(x, z)) *
      mask('mud', x, z)
    )
  }
  const earth = baked(
    'campSoil',
    'Camp ground',
    0.008,
    (x, z) => {
      const hot = heat(x, z)
      const broad = noise(0.23 * x - 0.17 * z, 0.23 * z + 0.17 * x, seed + 9)
      const patches = noise(1.9 * x + 0.71 * z, 1.9 * z - 0.71 * x, seed + 4)
      const grain = noise(x * 9, z * 9, seed + 10)
      const gap =
        1 -
        smooth(
          0.08,
          0.27,
          noise(0.76 * x + 0.51 * z, 0.76 * z - 0.51 * x, seed + 57) + 0.38 * (patches - 0.5),
        )
      const bare = smooth(
        0.19,
        0.89,
        wear(x, z) + 0.57 * (patches - 0.5) + 0.26 * (grain - 0.5) + hot * 2 + gap * (0.38 + 0.48 * broad),
      )
      const earth = 1 - 0.24 * smooth(0.42, 0.78, 0.63 * patches + 0.37 * broad)
      let r = 83 + 31 * broad + 17 * patches,
        g = 87 + 24 * broad + 14 * patches,
        b = 42 + 37 * broad
      r += (139 * earth - r) * bare
      g += (115 * earth - g) * bare
      b += (91 * earth - b) * bare
      if (hot > 0) {
        const ash = ashAt(x, z, hot, patches, grain)
        const coal = 55 + ash * (53 + 49 * patches) + 17 * (grain - 0.5)
        const scorch = smooth(0, 0.56, hot) * Math.max(mask('burn', x, z), ash)
        r += (coal + 6 - r) * scorch
        g += (coal + 1 - g) * scorch
        b += (coal - 3 - b) * scorch
      }
      return pigment(
        (r << 16) | (g << 8) | Math.floor(b),
        0.66 + 0.44 * grain + 0.24 * patches,
        -0.002 * grain,
      )
    },
    {
      hard: false,
      material: 'earth',
      pitch: 0.024,
      swell: (x, z) => -0.017 * heat(x, z) + 0.013 * (noise(x * 6, z * 6, seed + 1) - 0.5),
      finish: `
        float tuft=smoothstep(.03,.13,bakedPixel.g-bakedPixel.b)*(1.-gWear);
        float fade=smoothstep(6.,22.,gDist);
        float tips=mix(smoothstep(.44,.77,grit.g),.31,fade*.9);
        s.colour=bakedPixel.rgb*bakedPixel.rgb*(.62+.76*grit.r);
        s.colour*=1.+tuft*(tips*.92-.29);
        // Keep broad clumps visible when individual stems are subpixel.
        s.colour*=1.+tuft*fade*(stain.g*.49+grit.g*.46-.475);
        s.colour*=mix(vec3(1.),vec3(.98,.89,.76),gWet*gWear);
        s.slope+=tuft*(grit.rb-.5)*(.8-.69*fade);
        s.pores=.86;`,
    },
  )
  earth.bakeLimit = 176
  earth.fieldStep = 0.31
  earth.dress = (size, centre, at, overview, grid) =>
    dress(size, centre, at, seed, burns, wear, heat, mask, wood, overview, grid)
  // The field baker requests both masks at the same sample location.
  let lastX, lastZ, lastWear
  function cachedWear(x, z) {
    if (x !== lastX || z !== lastZ) {
      lastWear = wear(x, z)
      lastX = x
      lastZ = z
    }
    return lastWear
  }
  function layerMaps(grid, retain = true) {
    const { columns: w, rows: h, x0, z0, dx, dz, wetness } = grid
    const layers = {}
    if (retain)
      for (const key of ['burn', 'ash', 'mud', 'straw', 'chips']) layers[key] = new Float32Array(w * h)
    for (let j = 0, k = 0; j < h; j++)
      for (let i = 0; i < w; i++, k++) {
        const x = x0 + i * dx,
          z = z0 + j * dz
        const mud = mudAt(x, z)
        wetness[k] = Math.max(wetness[k], 0.37 * mud)
        if (!retain) continue
        const hot = heat(x, z)
        if (hot > 0) {
          layers.burn[k] = smooth(0, 0.56, hot) * mask('burn', x, z)
          layers.ash[k] = ashAt(
            x,
            z,
            hot,
            noise(1.9 * x + 0.71 * z, 1.9 * z - 0.71 * x, seed + 4),
            noise(x * 9, z * 9, seed + 10),
          )
        }
        layers.mud[k] = mud
        if (hot <= 0.25) {
          const open = Math.min(1, 0.26 + cachedWear(x, z))
          layers.straw[k] = open * mask('straw', x, z)
          layers.chips[k] = wood(x, z)
        }
      }
    return layers
  }
  // Existing presets keep the old grid size. Only an explicit masks
  // request retains the extra five fields in a renderer.
  grounds.layerMaps = (grid) => layerMaps(grid, !!masks)
  function bake(options) {
    return bakeGround(
      {
        support: grounds.support,
        wheelWidth: grounds.wheelWidth,
        layerMaps,
        sample(x, z, out) {
          grounds.sample(x, z, out)
          out.y += earth.swell(x, z)
          return out
        },
      },
      options,
    )
  }
  return {
    grounds,
    layers: [{ surface: earth }],
    imprints: true,
    wear: cachedWear,
    wetness: 0.12,
    damp: masks ? 0 : (x, z) => 0.265 * mudAt(x, z),
    bake,
  }
}

// Combine grass, grit, kindling and spent wood into a single shadow caster.
function dress([w, h], [cx, cz], at, seed, burns, wear, heat, mask, wood, overview, grid) {
  const rgb = [],
    pos = [],
    tint = new Color()
  let index = 0
  const rand = () => (hashWord(index++, 11, seed) >>> 0) / 4294967296
  const inside = (x, z) => Math.abs(x - cx) < w * 0.5 && Math.abs(z - cz) < h * 0.5
  function point(x, y, z, k) {
    pos.push(x, y, z)
    rgb.push(k * tint.r, k * tint.g, k * tint.b)
  }
  // Splinter the ends and break the charcoal into segments. Each section
  // shares the same grain direction but has its own ash coating.
  function ember(x, z, r) {
    const angle = rand() * 6.28,
      u = Math.cos(angle),
      v = Math.sin(angle)
    const length = r * (6 + rand() * 8),
      base = at(x, z)
    const slices = 4 + Math.floor(rand() * 5)
    // A flake is recessed along the split and lifted in the centre.
    // Split cells share their dark edges, with no overlapping decals.
    function flake(a, b, c, d, ash) {
      const corners = [a, b, d, c]
      const middle = a.map((_, i) => (a[i] + b[i] + c[i] + d[i]) * 0.25)
      const inset = corners.map((p, k) => {
        const chip = (hashWord(index, k, 77) & 65535) / 65536
        const loss = 0.09 + 0.52 * chip ** 2
        return p.map((v, i) => v + loss * (middle[i] - v) + (i === 1 ? r * (0.05 + 0.09 * chip) : 0))
      })
      tint.setHex(ash)
      // Clip each corner independently. Sample by index to leave the
      // placement stream for later embers and straw untouched.
      const crown = []
      for (let m = 0; m < 4; m++) {
        for (const step of [3, 1]) {
          const neighbour = inset[(m + step) % 4]
          const cut = 0.08 + (0.32 * (hashWord(index, m, step + 87) >>> 0)) / 4294967296
          crown.push(inset[m].map((v, i) => v + cut * (neighbour[i] - v)))
        }
      }
      // Offset the peak towards a surviving corner. Let ash thin out
      // along the exposed grain instead of lighting the entire facet.
      const peak = hashWord(index, 2, 39) & 7
      for (let k = 0; k < 3; k++) middle[k] += 0.27 * (crown[peak][k] - middle[k])
      middle[1] += r * 0.14
      const shade = crown.map((_, i) => 0.24 + 0.52 * (0.5 + 0.5 * Math.cos(((i - peak) * Math.PI) / 4)))
      for (let i = 0; i < 8; i++) {
        const a = crown[i],
          b = crown[(i + 1) % 8]
        const edge = corners[i >> 1]
        point(...edge, 0.13)
        if (i % 2) {
          const end = corners[((i >> 1) + 1) % 4]
          point(...end, 0.13)
          point(...a, shade[i])
          point(...end, 0.13)
        }
        point(...b, shade[(i + 1) % 8])
        point(...a, shade[i])
        point(...a, shade[i])
        point(...b, shade[(i + 1) % 8])
        point(...middle, 1.08)
      }
    }
    let last
    for (let j = 0; j <= slices; j++) {
      const t = (j / slices - 0.5) * length
      const section = []
      const y = Math.min(base + r, at(x + t * u, z + t * v))
      const bend = r * ((rand() - 0.5) * 0.62 + 0.61 * Math.sin(j * 0.83 + angle))
      const taper = 0.5 + 0.5 * Math.sin(j * 1.6 + angle)
      const bevel = j === 0 || j === slices ? 0.21 + 0.32 * taper : 0.58 + 0.48 * taper
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI * k) / 3
        const side = bend + r * bevel * Math.cos(a) * (0.65 + 0.4 * rand())
        const d = t + (j === 0 || j === slices ? 2.13 * r : 0.73 * r) * (rand() - 0.5)
        section.push([
          x + d * u - side * v,
          y + r * (0.15 + bevel * Math.sin(a) * (0.62 + 0.26 * rand())),
          z + d * v + side * u,
        ])
      }
      if (last)
        for (let k = 0; k < 6; k++) {
          const m = (k + 1) % 6
          const pale = rand() < 0.23,
            value = rand()
          if (k < 3) {
            flake(last[k], last[m], section[k], section[m], pale ? 0x89857e : value < 0.48 ? 0x514c46 : 0x36302c)
          } else {
            tint.setHex(0x453e39).multiplyScalar(0.62 + value)
            point(...last[k], 0.49)
            point(...last[m], 0.42)
            point(...section[k], 1)
            point(...last[m], 0.42)
            point(...section[m], 0.87)
            point(...section[k], 1)
          }
        }
      if (!j || j === slices) {
        tint.setHex(0x302722)
        for (let k = 1; k < 5; k++) {
          point(...section[0], 0.64)
          point(...section[k], 1)
          point(...section[k + 1], 0.81)
        }
      }
      last = section
    }
  }
  function clinker(x, z, r) {
    // Use the same four draws as a splinter so straw and turf remain fixed.
    const a = rand() * 6.28,
      length = r * (0.72 + rand() * 0.84),
      h = r * (0.5 + 0.52 * rand())
    tint.setHex(rand() < 0.38 ? 0x88847b : 0x4c4540)
    const y = at(x, z),
      ring = [],
      cap = []
    for (let i = 0; i < 7; i++) {
      const t = (hashWord(index, i, 36) >>> 0) / 4294967296
      const angle = ((i + 0.32 * t) * 2 * Math.PI) / 7
      const u = length * Math.cos(angle),
        v = r * 0.72 * Math.sin(angle)
      const dx = u * Math.cos(a) - v * Math.sin(a),
        dz = v * Math.cos(a) + u * Math.sin(a)
      ring.push([x + dx, y - 0.003, z + dz])
      const scale = 0.34 + 0.32 * t
      cap.push([x + dx * scale, y + h * (0.86 - 0.43 * t), z + dz * scale])
    }
    for (let i = 0; i < 7; i++) {
      const m = (i + 1) % 7
      point(...ring[i], 0.24)
      point(...ring[m], 0.24)
      point(...cap[i], 0.74)
      point(...cap[i], 0.74)
      point(...ring[m], 0.24)
      point(...cap[m], 0.74)
      point(...cap[i], 0.74)
      point(...cap[m], 0.74)
      point(x, y + h, z, 1.1)
    }
  }
  function piece(x, z, l, r, height, color) {
    const angle = rand() * 6.28,
      u = Math.cos(angle),
      v = Math.sin(angle)
    const tip = 0.31 + 0.55 * rand(),
      base = 0.45 + 0.46 * rand()
    tint.setHex(color).multiplyScalar(0.64 + 0.72 * rand())
    function vertex(t, b, k) {
      b *= t > 0 ? tip : base
      const px = x + t * l * u - b * r * v,
        pz = z + t * l * v + b * r * u
      point(px, at(px, pz) + height * (b === 0 ? 0.63 : -0.48), pz, k)
    }
    for (const s of [-1, 1]) {
      vertex(-1, s, 0.6)
      vertex(0.87, s, 0.7)
      vertex(1, 0, 1.1)
      vertex(-1, s, 0.6)
      vertex(1, 0, 1.1)
      vertex(-0.89, 0, 1)
    }
  }
  for (const {
    position: [a, b],
    radius,
  } of burns)
    for (let i = 0; i < 62; i++) {
      const angle = rand() * 6.28,
        d = (0.16 + 0.84 * rand()) * radius
      const x = a + d * Math.cos(angle),
        z = b + d * Math.sin(angle)
      if (!inside(x, z)) continue
      // Advance the same seeded sequence even for masked-out fragments.
      // Editing a single layer must leave the other scatter positions fixed.
      const start = pos.length
      const r = 0.004 + 0.021 * rand()
      if (i < 14) ember(x, z, r)
      else clinker(x, z, r)
      if (mask('burn', x, z) <= (hashWord(i, 13, seed) >>> 0) / 4294967296) pos.length = rgb.length = start
    }
  if (!overview)
    for (let i = 0; i < Math.min(4050 + Math.min(1150, w * h), w * h * 65); i++) {
      const x = cx + w * (rand() - 0.5),
        z = cz + h * (rand() - 0.5)
      const worn = wear(x, z)
      if (heat(x, z) > 0.25) continue
      if (rand() < 0.87 * (1 - smooth(0.23, 0.98, worn))) {
        const patch = noise(0.76 * x + 0.51 * z, 0.76 * z - 0.51 * x, seed + 57)
        if (patch < 0.23) continue
        const height = (0.12 + 0.25 * patch) * (0.67 + rand() * 0.65) * (1 - smooth(0.12, 0.99, worn) * 0.93)
        tuft(point, tint, rand, x, at(x, z) - 0.003, z, height, worn > 0.5 ? 6 : 10)
      } else if (rand() < 0.058) {
        const r = 0.004 + 0.021 * rand() ** 2
        piece(x, z, 1.17 * r, r, r, rand() < 0.5 ? 0x998e7c : 0x75634e)
      } else if (rand() < 0.085) {
        const start = pos.length
        piece(x, z, 0.015 + 0.059 * rand(), 0.0016, 0.003, 0xe2be7e)
        if (mask('straw', x, z) <= (hashWord(i, 15, seed) >>> 0) / 4294967296) pos.length = rgb.length = start
      }
    }
  // A second, low fringe extends individual bent blades into the worn edge.
  if (!overview)
    for (let i = 0; i < Math.min(1100, w * h * 90); i++) {
      const x = cx + w * (rand() - 0.5),
        z = cz + h * (rand() - 0.5)
      const pressure = wear(x, z)
      if (pressure < 0.25 || pressure > 0.95 || heat(x, z) > 0.1) continue
      const hBlade = (0.028 + 0.094 * rand()) * (1 - 0.82 * pressure)
      tuft(point, tint, rand, x, at(x, z) - 0.002, z, hBlade, 5)
    }
  // Sample in hearth coordinates, independent of sheet area and grass density.
  let pocket = 0
  for (const {
    position: [a, b],
    radius,
  } of burns) {
    for (let i = 0; i < 680; i++) {
      index = hashWord(i, pocket, seed + 71)
      const angle = rand() * Math.PI * 2,
        d = radius + rand() * 1.08
      const x = a + d * Math.cos(angle),
        z = b + d * Math.sin(angle)
      const length = 0.006 + 0.042 * rand() ** 3
      if (!inside(x, z) || wood(x, z) <= (hashWord(i, 16, seed) >>> 0) / 4294967296) continue
      piece(x, z, length, length * (0.15 + 0.28 * rand()), 0.23 * length, rand() < 0.66 ? 0xc99662 : 0xe9bc89)
    }
    pocket++
  }
  // Anchor sparse stones and grass to the submerged bed. Keep the existing
  // scatter sequence and the open mirror in the centre of each pool.
  if (!overview && grid) {
    const { columns, x0, z0, dx, dz, puddleLevel, height, rut } = grid
    for (let k = 0; k < height.length; k++) {
      const depth = puddleLevel[k] - height[k]
      if (!(depth > 0.002 && depth < 0.022) || grid.footprint[k] > 0.03 || grid.density[k] > 0.33) continue
      index = hashWord(k, 19, seed)
      if (rand() > Math.min(0.12, dx * dz * 42)) continue
      const x = x0 + (k % columns) * dx,
        z = z0 + Math.floor(k / columns) * dz
      if (rut[k] < 0.34 && wear(x, z) < 0.76 && rand() < 0.7) {
        tuft(point, tint, rand, x, height[k] - 0.004, z, 0.063 + 0.073 * rand(), 6)
      } else {
        const r = depth + 0.009 + 0.022 * rand()
        const y = height[k] - 0.004
        tint.setHex(rand() < 0.46 ? 0x998e7c : 0x705e4b)
        const ring = [],
          cap = []
        for (let i = 0; i < 7; i++) {
          const a = (2 * Math.PI * i) / 7,
            b = r * (0.78 + 0.38 * rand())
          const u = b * Math.cos(a),
            v = 0.77 * b * Math.sin(a)
          ring.push([x + u, y, z + v])
          cap.push([x + 0.63 * u + 0.08 * r, y + r * (0.61 + 0.13 * rand()), z + 0.63 * v])
        }
        for (let i = 0; i < 7; i++) {
          const j = (i + 1) % 7
          point(...ring[i], 0.42)
          point(...ring[j], 0.45)
          point(...cap[i], 0.78)
          point(...ring[j], 0.45)
          point(...cap[j], 0.78)
          point(...cap[i], 0.78)
          point(...cap[j], 0.78)
          point(...cap[i], 0.78)
          point(x + 0.16 * r, y + 0.88 * r, z, 1.08)
        }
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new Float32BufferAttribute(rgb, 3))
  g.computeVertexNormals()
  const mesh = new Mesh(
    g,
    new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.96 }),
  )
  mesh.castShadow = mesh.receiveShadow = true
  mesh.name = 'grounds-camp-debris'
  return mesh
}
