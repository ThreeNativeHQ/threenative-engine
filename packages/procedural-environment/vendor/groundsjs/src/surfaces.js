// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for field grass, grounded fragments, whole litter pieces and broken slab edges.
import {soilCover} from './soil-cover.js'
import { imprints } from './imprints.js'
import { outcropField } from './outcrops.js'
import { swellNoise } from './surfaces/base.js'
import { hash4 } from './hash.js'
import { deposits, setLitterRange } from './weather.js'
import { gravelContact } from './litter/gravel-contact.js'
import { Group, Mesh, Vector3 } from 'three'
import { createBlades } from './blades.js'
import { createGrounds } from './height.js'
import { createSurfaceMaterial, readLayers, toLayer } from './material.js'
import { buildMesh, LAWN_HEIGHT } from './mesh.js'
import { QUALITY } from './quality.js'
import { createClods, createStones } from './scatter.js'

/** A finished piece of ground from one to four blended surfaces. See docs/API.md. */
export function createSurfaces({
  layers,
  grounds = createGrounds(),
  size = [10, 10],
  centre = [0, 0],
  cell,
  quality = 'high',
  ...options
} = {}) {
  const list = readLayers(layers)
  const caps = options.outcrops?.length ? outcropField(options.outcrops) : null
  if (caps) {
    options.caps = caps
    options.contacts = [...(options.contacts ?? []), { shade: (x, z) => Math.min(1, caps(x, z)[2] * 80) }]
  }
  if (list.length === 1 && options.weather === undefined) {
    const name = list[0].surface.name
    if (name === 'forestFloor' || name === 'forestTrack')
      options.weather = {
        litter: 1,
        weeds: name === 'forestFloor' ? 0.085 : 0,
        litterMix: name === 'forestFloor' ? [0.54, 0.32, 0.11, 0.03] : [0.7, 0.21, 0.07, 0.02],
        litterBed: name === 'forestFloor' ? 0.84 : (x, z) => 0.64 * Math.min(1, Math.abs(Math.abs(x) - 0.69) * 3),
        shade: 0.8,
        wear: 0.16,
        moisture: 0.4,
      }
    if (name === 'volcanic')
      options.weather = {
        moss: 0.52,
        age: (x, z) => swellNoise(x * 1.45, z * 1.45, 322) ** 1.5,
        shade: 0.68,
        wear: 0.09,
        moisture: 0.61,
      }
    if (name === 'wildCobbles')
      options.weather = { moss: 0.56, shade: 0.58, moisture: 0.52, weeds: 0.69, wear: 0.18, sand: 0.26 }
    if (name === 'roadSlabs') options.weather = { moss: 0.6, weeds: 0.85, wear: 0.17 }
  }
  const crust = options.weather?.mud > 0.56 && list.length === 1 && list[0].surface.name === 'wildCobbles'
  if (crust) {
    const grit = {
      cell: 0.051,
      share: 0.58,
      radius: [0.0015, 0.005],
      angular: true,
      sink: -0.16,
      palette: [0x827e76, 0x65625a, 0x55514d, 0xaba79e],
    }
    list[0].surface = { ...list[0].surface, clods: grit }
  }
  const pocket = caps && list.length === 1 && list[0].surface.name === 'gravel'
  if (pocket) {
    // Retention is strongest below a fork, away from exposed bark.
    function shelter(x, z) {
      const bank = caps(x - 0.076, z)[2] + caps(x + 0.076, z)[2] + caps(x, z - 0.076)[2] + caps(x, z + 0.076)[2]
      return Math.max(0, Math.min(1, 9 * bank - 64 * caps(x, z)[2]))
    }
    const clods = {
      cell: 0.028,
      share: 0.61,
      radius: [0.004, 0.016],
      angular: true,
      sink: -0.1,
      palette: [0x91857c, 0x67636a, 0xaca59c, 0x756b62],
      accept: (x, z) => shelter(x, z) > 0.24,
    }
    list[0].surface = { ...list[0].surface, clods }
    if (options.weather?.litter && options.weather.litterBed == null)
      options.weather = { ...options.weather, litterBed: shelter }
  }
  const raised =
    options.weather?.snow ||
    options.weather?.moss ||
    options.weather?.soil ||
    options.weather?.mud ||
    options.weather?.sand
  const relief =
    !!caps || !!raised || list.some((l) => (l.surface.paint || l.surface.name === 'aggregate') && l.surface.swell)
  cell ??= relief ? Math.max(caps || raised ? 0.01 : 0.02, Math.sqrt(size[0] * size[1]) / (crust ? 288 : 232)) : 0.08
  if (!(size[0] > 0 && size[1] > 0 && cell > 0)) throw new RangeError('Size and cell must be positive')
  const q0 = QUALITY[quality]
  if (!q0) throw new RangeError(`Unknown quality "${quality}"`)
  const x0 = centre[0] - size[0] / 2,
    z0 = centre[1] - size[1] / 2,
    scratch = {}
  /** Share of every layer at a point, top layer first in line. */
  const weights = (x, z) => {
    const w = list.map(() => 0)
    let left = 1
    for (let i = list.length - 1; i > 0; i--) {
      const m = Math.max(0, Math.min(1, list[i].mask(x, z)))
      w[i] = left * m
      left *= 1 - m
    }
    w[0] = left
    return w
  }
  let deposit
  const swells = !!raised || !!caps || list.some((l) => l.surface.swell || l.mask?.cut),
    lift = (x, z) => {
      if (!swells) return 0
      if (list.length === 1 && !deposit && !caps && !list[0].mask) {
        const {surface, scale, cos, sin} = list[0]
        if (surface.swell) return scale * surface.swell((x*cos+z*sin)/scale,(z*cos-x*sin)/scale)
      }
      const w = weights(x, z)
      let y = caps ? caps(x, z)[2] : 0
      list.forEach((l, i) => {
        if (l.mask?.cut) y += l.mask.cut(x, z)
        if (w[i] && l.surface.swell) y += w[i] * l.surface.swell(...toLayer(l, x, z)) * l.scale
      })
      if (deposit && crust) y *= 0.19
      return y + (deposit ? deposit.sample(x, z, 3) : 0)
    }
  const top = (x, z) => grounds.at(x, z) + lift(x, z),
    normal = (x, z, e = caps || raised ? 0.01 : 0.035) => {
      if (!swells) return grounds.normal(x, z, e)
      const u = top(x - e, z) - top(x + e, z),
        v = top(x, z - e) - top(x, z + e),
        l = Math.hypot(u, 2 * e, v)
      return [u / l, (2 * e) / l, v / l]
    }
  const field = swells
    ? {
        at: top,
        normal: () => [0, 1, 0],
        sample(x, z, out = {}) {
          grounds.sample(x, z, out)
          out.y += lift(x, z)
          return out
        },
      }
    : grounds
  const edges = list.filter((l) => l.mask?.distance)
  if (edges.length && options.weather && !options.weather.edge) {
    options.weather = {
      ...options.weather,
      edge: (x, z) => Math.min(...edges.map((l) => Math.abs(l.mask.distance(x, z)))),
    }
  }
  function scattered(key, x, z) {
    if (!edges.length) return !!list[main(x, z)].surface[key]
    const w = weights(x, z)
    let share = 0
    for (let i = 0; i < w.length; i++) if (list[i].surface[key]) share += w[i]
    return share > hash4(Math.floor(x * 150), Math.floor(z * 150), 87)[0] ** 1.7
  }
  const shade = createSurfaceMaterial({
    ...options,
    wheelBeds: !!(options.imprints&&grounds.wheels),
    moulded: !!options.imprints && grounds.wheels?.routes.some(r => r.tread),
    soles: !!(options.imprints && !options.imprints.overview && grounds.soles?.length),
    height: top,
    layers,
    size,
    centre,
    quality,
    state: true,
    upOnly: false,
  })
  deposit = shade.deposit
  const baked = options.imprints
    ? imprints(field, grounds, size, centre, cell, options.imprints, shade.uniforms)
    : null
  const group = new Group(),
    mesh = new Mesh(baked?.geometry ?? buildMesh({ size, centre, cell, grounds: field, bedHeight: 0, holeDepth: 0 }), shade.material)
  group.name = 'grounds'
  mesh.name = 'grounds-surface'
  mesh.receiveShadow = true
  group.add(mesh)
  if (baked?.water) group.add(baked.water)
  mesh.castShadow = relief || !!edges.length || !!options.weather
  const nearGeometry = mesh.geometry,
    view = new Vector3()
  // Scatter follows the same two triangles per cell as the visible grid.
  const positions = nearGeometry.attributes.position
  const cols = Math.ceil(size[0] / cell),
    rows = Math.ceil(size[1] / cell)
  function onMesh(x, z) {
    const u = Math.max(0, Math.min(cols, ((x - x0) * cols) / size[0])),
      v = Math.max(0, Math.min(rows, ((z - z0) * rows) / size[1]))
    const i = Math.min(cols - 1, Math.floor(u)),
      j = Math.min(rows - 1, Math.floor(v))
    const k = 6 * (j * cols + i),
      indices = nearGeometry.index.array
    const a = u - i,
      b = v - j
    return (
      positions.getY(indices[k]) * (1 - Math.max(a, b)) +
      positions.getY(indices[k + 2]) * Math.min(a, b) +
      positions.getY(indices[k + (a > b ? 5 : 1)]) * Math.abs(a - b)
    )
  }
  const meadow = options.imprints?.meadow && list.length === 2 && list[1].surface.blades
  const w = options.weather
  const shadeLeaves = w?.litter && w.leafPressure != null && list[0].surface.name === 'leafMud'
  const contact = shadeLeaves || (meadow && list[1].surface.winterGrass)
    ? gravelContact({ mesh, quality }, ...centre, Math.max(...size))
    : null
  const dressing = baked && list[0].surface.name === 'rammedEarth' && (list.length === 1 || meadow)
    ? soilCover(baked.grid, onMesh, options.imprints, grounds.seed ?? 815, meadow && list[1].mask, contact)
    : list.length === 1 || list[0].surface.name === 'fieldConcrete'
      ? list[0].surface.dress?.(size, centre, onMesh, options.imprints?.overview, baked?.grid, quality, shade.material)
      : null
  if (dressing) group.add(dressing)
  nearGeometry.computeVertexNormals()
  const farGeometry =
    !baked && mesh.castShadow && cell < 0.075
      ? buildMesh({ size, centre, cell: 0.1, grounds: field, bedHeight: 0, holeDepth: 0 })
      : null
  farGeometry?.computeVertexNormals()
  const main = (x, z) => {
      const w = weights(x, z)
      return w.indexOf(Math.max(...w))
    },
    has = (key) => list.some((l) => l.surface[key]),
    inside = (x, z) => x >= x0 && z >= z0 && x <= x0 + size[0] && z <= z0 + size[1]
  const scatter =
    w && (w.litter || w.moss || w.weeds)
      ? deposits(
          w,
          shade.climate,
          deposit,
          size,
          centre,
          onMesh,
          (x, z) => {
            const l = list[main(x, z)]
            return l.surface.depth(...toLayer(l, x, z)) * l.scale
          },
          list.length === 1 ? list[0].surface.name : null,
          pocket ? caps : null,
          shadeLeaves && contact,
        )
      : null
  if (scatter) group.add(scatter.group)
  let blades = null,
    stones = null,
    clods = null,
    level = ''
  function setQuality(name) {
    const q = QUALITY[name]
    if (!q) throw new RangeError(`Unknown quality "${name}"`)
    if (name === level) return
    level = name
    shade.setQuality(name)
    if (dressing?.userData.coverCuts) {
      const { geometry, userData } = dressing
      geometry.setDrawRange(0, userData.coverCuts[name] ?? geometry.attributes.position.count)
      contact?.select(name)
    }
    if (blades) {
      group.remove(blades.group)
      blades.dispose()
      blades = null
    }
    if (has('blades')) {
      const verge = list.find(l => l.surface.winterGrass)
      blades = createBlades({
        at: (x, z) => onMesh(x, z) - LAWN_HEIGHT,
        normal: () => [0, 1, 0],
        turf: (x, z) => {
          let layer = list[0]
          if (list.length === 2 && edges.length) {
            const share = shade.mask.sample(x, z, 0)
            if (list[0].surface.name === 'lawn' && list[1].surface.name === 'rammedEarth') {
              const tuft = swellNoise(23 * x, 23 * z, 201)
              return Math.min(1, Math.max(0, 1 - share + 3.6 * (tuft - 0.5) * share * (1 - share)))
            }
            layer = share > hash4(Math.floor(x * 150), Math.floor(z * 150), 87)[0] ** 1.7 ? list[1] : list[0]
            if (!layer.surface.blades) return false
          } else if (list.length > 1) {
            if (!scattered('blades', x, z)) return false
            // A tuft can lean out onto the less grassy side of a blend.
            layer = verge ?? list[main(x, z)]
          }
          return !layer.surface.turf || layer.surface.turf(...toLayer(layer, x, z))
        },
        centre,
        size,
        uniforms: shade.uniforms,
        range: q.blades,
        roughGrass: hasTallGrass,
        winter: !!verge,
        lean: verge?.surface.lean,
        meadow: meadow && !!verge,
        density: q.density * (has('turf') ? 1.39 : 1),
      })
      group.add(blades.group)
    }
    if (q.stones && !stones && has('stones')) {
      stones = createStones({
        at: top,
        path: (x, z) => inside(x, z) && (!pocket || !caps(x, z)[2]) && scattered('stones', x, z),
        loose: (x, z) => shade.info.get(x, z, 0),
        centre,
        size,
      })
      group.add(stones.group)
    }
    if (q.stones && !clods && has('clods')) {
      clods = createClods({
        // Embedded stones stay in their sockets while the moss rises.
        at: w?.growth && w.moss && list.length === 1 && list[0].surface.name === 'pebbles'
          ? (x,z) => onMesh(x,z) - Math.min(.018, deposit.sample(x,z,3))
          : crust || pocket || w?.growth === 'lava' || ['pebbles', 'forestTrack', 'tractorTrack', 'fieldConcrete'].includes(list[0].surface.name) ? onMesh : top,
        normal,
        kind: (x, z) => {
          if (!inside(x, z)) return null
          const l = list[main(x, z)],
            k = l.surface.clods
          if (caps && w?.growth && caps(x, z)[2] > .004) return null
          if (w?.growth === 'lava' && deposit.sample(x, z, 0) > .12) return null
          if (crust && deposit.sample(x, z, 1) < 0.25) return null
          if (!k || (k.buried && deposit?.sample(x, z, 0) > 0.44)) return null
          return k.accept && !k.accept(...toLayer(l, x, z)) ? null : k
        },
        mineral: shade.uniforms.gMineral,
        kinds: list.map((l) => l.surface.clods).filter(Boolean),
        centre,
        size,
      })
      group.add(clods.group)
    }
    if (clods) clods.group.visible = q.stones
    if (stones) stones.group.visible = q.stones
    shade.uniforms.gStones.value = q.stones && stones ? 1 : 0
  }
  // Reserve the continuous mesh, then apportion the remaining triangles
  // across nearby detail, counting a shadow submission for every caster.
  // Each producer restores its full distance-dependent range before this pass.
  const hasTallGrass = has('turf') || (list[0].surface.name === 'lawn' && list[1]?.surface.name === 'rammedEarth')
  let fixedCost = 0
  baked?.water?.traverse(m => { fixedCost += m.geometry.attributes.position.count / 3 })
  const batches = []
  function budget() {
    let available = 495000 - fixedCost - (mesh.geometry.index.count / 3) * (mesh.castShadow ? 2 : 1)
    if (dressing) available -= 2 * Math.min(dressing.geometry.drawRange.count, dressing.geometry.attributes.position.count) / 3
    if (stones?.group.visible) stones.group.count = stones.count
    let used = 0,
      weighted = 0,
      n = 0
    for (let i = 0; i < group.children.length; i++) {
      const child = group.children[i]
      // Applications may attach their own meshes or groups to the ground.
      if (
        !child.visible ||
        (child !== scatter?.group && child !== blades?.group && child !== clods?.group && child !== stones?.group)
      )
        continue
      for (let j = 0; j < (child.isMesh ? 1 : child.children.length); j++) {
        const m = child.isMesh ? child : child.children[j]
        if (!m.visible) continue
        const g = m.geometry
        const count = m.isInstancedMesh ? m.count : g.isInstancedBufferGeometry ? g.instanceCount : 1
        const triangles =
          (Math.min(g.drawRange.count, g.index?.count ?? g.attributes.position.count) / 3) *
          count *
          (m.castShadow ? 2 : 1)
        const sphere = m.isInstancedMesh ? m.boundingSphere : g.boundingSphere
        const d = Math.max(0, view.distanceTo(sphere.center) - sphere.radius * 0.65)
        const priority =
          (pocket && child === stones?.group ? 0.085 : child === blades?.group && hasTallGrass ? 2.45 : 1) /
          (1 + d * d * 0.58)
        m.userData.detailWeight = priority
        batches[n++] = m
        used += triangles
        weighted += priority * triangles
      }
    }
    batches.length = n
    if (used <= available) return
    const factor = Math.max(0, available) / weighted
    for (let i = 0; i < n; i++) {
      const m = batches[i],
        g = m.geometry
      const keep = Math.min(1, factor * m.userData.detailWeight)
      if (m.isInstancedMesh) m.count = Math.floor(m.count * keep)
      else if (g.isInstancedBufferGeometry) g.instanceCount = Math.floor(g.instanceCount * keep)
      else setLitterRange(g, g.drawRange.count * keep)
    }
  }
  const centreHeight = top(...centre)
  setQuality(quality)
  return {
    group,
    grid: baked?.grid,
    mesh,
    uniforms: shade.uniforms,
    layers: list,
    setQuality,
    setWetness: shade.setWetness,
    setWear: shade.setWear,
    setSun: shade.setSun,
    setContacts: (inputs) => shade.setContacts(caps ? [...inputs, options.contacts.at(-1)] : inputs),
    setCover: shade.setCover,
    get quality() {
      return level
    },
    /** Height that carries a foot, or null outside. */
    at: (x, z) => (inside(x, z) ? (baked ? onMesh(x,z) : top(x,z)) : null),
    /** Everything a step needs: height, normal, surface name, step kind, wetness and the depth of the joint or ripple below the point. */
    surfaceAt(x, z, out = {}) {
      if (!inside(x, z)) return null
      const l = list[main(x, z)],
        s = l.surface
      grounds.sample(x, z, scratch)
      const hit = baked?.grid.query(x,z,scratch)
      out.height = hit ? hit.y : top(x,z)
      out.normal = hit ? [hit.nx, hit.ny, hit.nz] : normal(x,z)
      out.name = s.name
      out.kind = s.step.kind
      out.material = s.step.material
      out.hard = s.step.hard
      out.depth = s.depth(...toLayer(l, x, z)) * l.scale
      out.wet = Math.max(
        0,
        Math.min(1, shade.info.get(x, z, 1) + shade.uniforms.gWet.value * (0.62 + 0.45 * scratch.wet)),
      )
      if (baked) out.wet = Math.max(out.wet, baked.grid.wetness[Math.round((x-x0)/baked.grid.dx)+Math.round((z-z0)/baked.grid.dz)*baked.grid.columns])
      if (shade.climate) {
        const f = shade.climate.get
        out.wet = Math.max(out.wet, 0.5 * f(x, z, 0) + 0.18 * f(x, z, 2), shade.uniforms.gGrowth.value.z * f(x, z, 3))
      }
      return out
    },
    update(camera, seconds = 0) {
      if (!camera) {
        shade.uniforms.gTime.value = seconds
        return
      }
      if (camera.getWorldPosition) camera.getWorldPosition(view)
      else view.copy(camera.position)
      const dx = Math.max(0, Math.abs(view.x - centre[0]) - size[0] / 2)
      const dz = Math.max(0, Math.abs(view.z - centre[1]) - size[1] / 2)
      const far = dx * dx + dz * dz + (view.y - centreHeight) ** 2 > 121
      if (farGeometry) mesh.geometry = far ? farGeometry : nearGeometry
      if (stones && edges.length) {
        stones.group.visible = !far && QUALITY[level].stones
        shade.uniforms.gStones.value = +stones.group.visible
      }
      if (clods && relief) clods.group.visible = !far && QUALITY[level].stones
      if (clods?.group.visible) clods.update(view)
      shade.uniforms.gTime.value = seconds
      blades?.update(camera)
      scatter?.update(view, Math.min(5, QUALITY[level].blades * 0.5))
      budget()
    },
    dispose() {
      baked?.dispose()
      dressing?.geometry.dispose()
      dressing?.material.dispose()
      scatter?.dispose()
      contact?.dispose()
      nearGeometry.dispose()
      farGeometry?.dispose()
      shade.dispose()
      blades?.dispose()
      stones?.dispose()
      clods?.dispose()
      group.removeFromParent()
    },
  }
}
