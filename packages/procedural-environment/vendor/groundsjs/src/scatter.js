// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for local fragment grades and low, flowerless rosettes.
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { CELL, hash4, stone } from './hash.js'
import { LAWN_HEIGHT } from './mesh.js'

const STONES = [0xc9bda6, 0xc0ae8d, 0xb59f7c, 0xaea690, 0xd6cfbf, 0x8f8776],
  UP = new Vector3(0, 1, 0)

/** Bodies of the loose stones. Cell, position and radius match the shadows drawn in the ground. */
export function createStones({ at, path, loose, centre, size }) {
  const list = []
  for (let j = Math.floor((centre[1] - size[1] / 2) / CELL); j <= (centre[1] + size[1] / 2) / CELL; j++)
    for (let i = Math.floor((centre[0] - size[0] / 2) / CELL); i <= (centre[0] + size[0] / 2) / CELL; i++) {
      const s = stone(i, j, loose((i + 0.5) * CELL, (j + 0.5) * CELL))
      if (s[2] && path(s[0], s[1])) list.push(s)
    }
  const material = new MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
    mesh = new InstancedMesh(new IcosahedronGeometry(1, 1), material, list.length),
    m = new Matrix4(),
    q = new Quaternion(),
    c = new Color()
  list.forEach(([x, z, r, h], i) => {
    m.compose(
      new Vector3(x, at(x, z) + r * 0.25, z),
      q.setFromAxisAngle(UP, h * 40),
      new Vector3(r, r * 0.62, r * (0.7 + 0.3 * h)),
    )
    mesh.setMatrixAt(i, m)
    mesh.setColorAt(i, c.setHex(STONES[Math.floor(h * 97) % STONES.length]))
  })
  mesh.receiveShadow = true
  mesh.name = 'grounds-stones'
  mesh.computeBoundingSphere()
  return {
    group: mesh,
    count: list.length,
    dispose() {
      mesh.geometry.dispose()
      material.dispose()
      mesh.dispose()
    },
  }
}

// A slice breaks away from a furrow. Join the curved back across rings,
// then duplicate only the cut rim to keep a distinct flat fracture normal.
function turnedClod(seed) {
  const vertices = [],
    indices = []
  const n = seed > 3 ? 9 : 5
  const cut = 0.18 + 0.24 * hash4(seed, 3, 121)[0]
  const sector = Math.acos(cut)
  const lean = 0.13 + 0.33 * Math.sin(seed * 3)
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < n; i++) {
      const [a, b, c] = hash4(i, j, 720 + seed)
      const end = i === 0 || i === n - 1
      const angle = sector + ((Math.PI - sector) * 2 * (i + (end ? 0 : 0.35 * a))) / (n - 1)
      const r = (0.69 + 0.51 * b) * [0.9, 1, 0.68][j]
      const x = end ? cut : r * Math.cos(angle)
      const y = [-0.57, 0.16, 0.54][j] + lean * x + 0.21 * (c - 0.5)
      vertices.push(x + 0.25 * y, y, r * Math.sin(angle) * (0.8 + 0.24 * Math.cos(seed)))
      const u = j * n + i
      if (i < n - 1) {
        if (j < 2) indices.push(u, u + n, u + n + 1, u, u + n + 1, u + 1)
        else indices.push(u, 3 * n, u + 1)
      }
    }
  }
  const crest = 0.64 + 0.12 * Math.sin(seed)
  vertices.push(cut + 0.25 * crest, crest, 0)
  const start = vertices.length / 3
  for (const k of [0, n - 1, 2 * n - 1, 3 * n - 1, 3 * n, 2 * n, n]) {
    vertices.push(...vertices.slice(3 * k, 3 * k + 3))
  }
  for (let i = 1; i < 6; i++) indices.push(start, start + i, start + i + 1)
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}
// Crumbly snow clumps with broken shoulders and a rounded summit.
function shard(seed) {
  const base = [],
    top = [],
    vertices = []
  const n = 7 + (seed % 3)
  for (let i = 0; i < n; i++) {
    const [a, b, c] = hash4(i, seed, 439)
    const theta = ((i + 0.41 * a) * Math.PI * 2) / n
    const x = Math.cos(theta) * (0.78 + 0.46 * b),
      z = Math.sin(theta) * (0.6 + 0.5 * c)
    base.push([x, -0.4, z])
    top.push([x * 0.68, 0.29 + 0.3 * b + 0.14 * x, z * 0.7])
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    vertices.push(...base[i], ...top[i], ...top[j], ...base[i], ...top[j], ...base[j])
    vertices.push(...top[i], 0.14, 0.75, 0, ...top[j])
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
  g.computeVertexNormals()
  const p = g.attributes.position,
    normals = g.attributes.normal
  for (let i = 0; i < p.count; i++) {
    const v = new Vector3().fromBufferAttribute(normals, i).multiplyScalar(0.24)
    v.x += p.getX(i)
    v.y += p.getY(i) + 0.33
    v.z += p.getZ(i)
    v.normalize()
    normals.setXYZ(i, v.x, v.y, v.z)
  }
  return g
}
/** Loose clods of dug soil. `kind(x, z)` returns the entry of `kinds` that applies at a point, or null. */
export function createClods({ at, normal, kind, kinds, centre, size, mineral }) {
  const seeds = [1, 2, 3, 4, 5, 6]
  const shapes = kinds.some((k) => !k.round && !k.shard && !k.soil)
    ? seeds.map((k) => {
        // Broken lumps: an icosphere pushed in and out, flat below. The last three are finer, for the large ones.
        const g = new IcosahedronGeometry(1, k > 3 ? (kinds.some((k) => k.broken) ? 1 : 2) : 0),
          p = g.attributes.position,
          v = new Vector3(),
          seen = new Map()
        for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(p, i)
          const key = [v.x, v.y, v.z].map((c) => Math.round(c * 200))
          let s = seen.get(`${key}`)
          if (!s) {
            const h = hash4(key[0] * 3 + key[2], key[1] * 5 - key[2] * 2, 130 + k)
            s =
              0.8 +
              0.16 * Math.sin(v.x * 3.1 + k) * Math.cos(v.z * 2.7 - k * 2) +
              0.14 * Math.sin(v.y * 4 + v.x * 2.2 + k * 3) +
              (k > 3 ? 0.12 : 0.3) * h[0]
            seen.set(`${key}`, s)
          }
          p.setXYZ(i, v.x * s, Math.max(-0.45, v.y * s * 0.78), v.z * s)
        }
        g.computeVertexNormals()
        return g
      })
    : []
  // Blended layers retain their own silhouettes and material response.
  const iceStart = shapes.length
  if (kinds.some((k) => k.shard)) shapes.push(...seeds.map(shard))
  const soilStart = shapes.length
  if (kinds.some((k) => k.soil)) shapes.push(...seeds.map(turnedClod))
  const rounded = shapes.length
  if (kinds.some((k) => k.round)) {
    const g = new IcosahedronGeometry(1, 1)
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++)
      p.setXYZ(i, p.getX(i) * (1 + 0.12 * p.getZ(i)), p.getY(i) * 0.68, p.getZ(i) * 0.83)
    const normal = g.attributes.normal
    const direction = new Vector3()
    for (let i = 0; i < p.count; i++) {
      direction.set(p.getX(i), p.getY(i) / (0.68 * 0.68), p.getZ(i) / (0.83 * 0.83)).normalize()
      normal.setXYZ(i, direction.x, direction.y, direction.z)
    }
    shapes.push(g)
  }
  const lists = shapes.map(() => [])
  for (const k of new Set(kinds))
    for (
      let j = Math.floor((centre[1] - size[1] / 2) / k.cell);
      j <= (centre[1] + size[1] / 2) / k.cell + (k.round ? 1 : 0);
      j++
    )
      for (
        let i = Math.floor((centre[0] - size[0] / 2) / k.cell);
        i <= (centre[0] + size[0] / 2) / k.cell + (k.round ? 1 : 0);
        i++
      ) {
        if (k.round) {
          for (let t = 0; t < 2; t++) {
            const site = k.site(i, j, t)
            const x = site.x * k.cell,
              z = site.z * k.cell
            if (!site.radius || kind(x, z) !== k) continue
            const e = hash4(i, j, 128 + t)
            e[1] = site.h[3]
            // Leave room for the asymmetric template and its widest stretch.
            lists[rounded].push([x, z, site.radius * k.cell * 0.96, e, k])
          }
          continue
        }
        const h = hash4(i, j, 127)
        const x = (i + h[0]) * k.cell,
          z = (j + h[1]) * k.cell
        if (h[2] > k.share || kind(x, z) !== k) continue
        const e = hash4(i, j, 128)
        const piece = k.grade?.(x, z) ?? k
        const [small, large] = piece.radius
        const r = small + (large - small) * h[3] ** (k.soil ? 3.4 : k.shard ? 1.35 : 4)
        lists[
          (k.soil ? soilStart : k.shard ? iceStart : 0) +
            Math.floor(e[0] * 2.999) +
            (r > (k.broken ? 0.029 : 0.012) && !k.angular && (!k.soil || r > 0.048) ? 3 : 0)
        ].push([x, z, r, e, piece])
      }
  const group = new Group(),
    material = new MeshStandardMaterial({ roughness: 1 }),
    m = new Matrix4(),
    q = new Quaternion(),
    turn = new Quaternion(),
    n = new Vector3(),
    c = new Color()
  group.name = 'grounds-clods'
  if (mineral) {
    const soil = kinds.some((k) => k.soil)
    const river = kinds.some((k) => k.round)
    if (river || soil)
      shapes.forEach((g, i) =>
        g.setAttribute(
          'fragmentKind',
          new BufferAttribute(
            new Uint8Array(g.attributes.position.count).fill(i === rounded ? 1 : i >= soilStart ? 2 : 0),
            1,
          ),
        ),
      )
    material.customProgramCacheKey = () => 'ground-grit-' + soil + river
    material.onBeforeCompile = (shader) => {
      shader.uniforms.gMineral = mineral
      shader.vertexShader =
        (river || soil ? 'attribute float fragmentKind;' : '') +
        'varying vec3 gritPoint; varying float crust; varying float pieceKind;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\npieceKind=' +
            (river || soil ? 'fragmentKind' : '0.') +
            '; crust=position.y; gritPoint=(instanceMatrix*vec4(transformed,1.)).xyz;',
        )
      shader.fragmentShader =
        'uniform sampler2D gMineral; varying vec3 gritPoint; varying float crust; varying float pieceKind;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        vec4 grit=texture2D(gMineral,gritPoint.xz*4.3);
        diffuseColor.rgb*=(.36+1.16*grit.r)*(.45+.63*smoothstep(-.23,.57,crust));
        ${
          river
            ? `// Blend three projections so colonies wrap the steep sides as well as the crown.
          vec3 w=abs(normalize(cross(dFdx(gritPoint),dFdy(gritPoint))));
          w*=w;
          vec3 q=gritPoint*.61;
          float colony=dot(w,vec3(texture2D(gMineral,q.zy).r,texture2D(gMineral,q.xz).r,texture2D(gMineral,q.xy).r));
          float mottling=smoothstep(.625,.716,colony*.87+grit.r*.13)*(1.-step(.5,abs(pieceKind-1.)));
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.39,.403,.306)*(.51+grit.g),mottling*.76);`
            : ''
        }
        ${soil ? 'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.224,.184,.16),smoothstep(.16,.76,crust+.89*(grit.r-.5))*.37*step(1.5,pieceKind));' : ''}`,
        )
      if (soil)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
        vec4 crumbs=texture2D(gMineral,(gritPoint.xz+gritPoint.y*vec2(.51,.81))*.67);
        diffuseColor.rgb*=mix(1.,(.52+1.12*crumbs.r)*(.49+.59*smoothstep(.15,.55,crust)),step(1.5,pieceKind));
        normal=normalize(normal+vec3(crumbs.gb+grit.gb-1.,0.)*.83*step(1.5,pieceKind));`,
        )
    }
  }
  lists.forEach((list, s) => {
    if (!list.length) return
    const tiles = new Map()
    const tile = s === rounded ? 1.5 : 3
    for (const entry of list) {
      const key =
        size[0] * size[1] > 20 || s === rounded ? Math.floor(entry[0] / tile) + 65536 * Math.floor(entry[1] / tile) : 0
      if (!tiles.has(key)) tiles.set(key, [])
      tiles.get(key).push(entry)
    }
    for (const list of tiles.values()) {
      // Every prefix used by the distance budget must cover the entire
      // tile. Retain a bias toward large pieces without dropping all crumbs.
      if (list[0][4].soil || list[0][4].shard) list.sort((a, b) => b[3][2] - a[3][2] + 1.15 * (b[2] - a[2]))
      else list.sort((a, b) => b[2] - a[2])
      const mesh = new InstancedMesh(shapes[s], material, list.length)
      mesh.userData.fullCount = list.length
      mesh.userData.falloff = list[0][4].soil || list[0][4].shard ? 0.38 : s === rounded ? 2.8 : 1.45
      list.forEach(([x, z, r, e, k], i) => {
        if (k.round) n.copy(UP)
        else n.set(...normal(x, z))
        q.setFromUnitVectors(UP, n).multiply(turn.setFromAxisAngle(UP, e[1] * 6.283))
        m.compose(
          new Vector3(x, at(x, z) + r * (k.sink ?? (k.round ? -0.115 : 0.12)), z),
          q,
          new Vector3(
            r,
            r * (k.height ?? 1) * (k.soil ? 0.68 + 0.55 * e[3] : 0.8 + 0.4 * e[2]),
            r * (k.round ? (1.02 + 0.115 * e[3]) * (1 - (k.oval ?? 0) * e[0] ** 2) : k.soil ? 0.58 + 0.48 * e[1] : 0.75 + 0.45 * e[3]),
          ),
        )
        mesh.setMatrixAt(i, m)
        mesh.setColorAt(
          i,
          (k.palette
            ? c.setHex(k.palette[Math.floor(e[1] * k.palette.length)])
            : c.setRGB(0.118, 0.083, 0.054)
          ).multiplyScalar(k.shard ? 0.84 + 0.2 * e[2] : k.soil ? 0.77 + 0.58 * e[2] : 0.75 + 1.05 * e[2] * e[2]),
        )
      })
      mesh.castShadow = s === rounded || s > 2 || list.some((item) => item[4].angular || item[4].broken)
      mesh.receiveShadow = true
      mesh.computeBoundingSphere()
      group.add(mesh)
    }
  })
  function update(view) {
    for (let i = 0; i < group.children.length; i++) {
      const m = group.children[i]
      const sphere = m.boundingSphere
      const d = Math.max(0, view.distanceTo(sphere.center) - sphere.radius)
      m.count = Math.floor(m.userData.fullCount / (1 + d * d * m.userData.falloff))
      m.visible = d < 7 && m.count > 0
    }
  }
  return {
    group,
    update,
    count: lists.reduce((a, l) => a + l.length, 0),
    dispose() {
      for (const g of shapes) g.dispose()
      material.dispose()
      for (const o of group.children) o.dispose()
    },
  }
}

/** One bedding plant: leaf rosette below, simple flowers above. Vertex colour red marks petals. */
export function plantGeometry(leaves = 13, flowers = 6) {
  const p = [],
    c = [],
    ix = []
  const leaf = (o, d, l, w, petal) => {
    const s = new Vector3(-d.z, 0, d.x).normalize(), k = p.length / 3
    if (!flowers) {
      // Short petioles open into cupped leaves with a raised midrib.
      for (let j = 0; j <= 5; j++) {
        const t = j / 5, arch = Math.sin(t * Math.PI)
        const reach = t * l * (.83 + .19 * Math.cos(k))
        const width = w * (.035 + .28 * arch ** .7 * (.47 + t))
        for (let side = -1; side <= 1; side++) {
          const offset = width * (side + .22 * Math.sin(t * 5 + k))
          const y = l * t * (.1 + d.y * (.98 - .63 * t)) + arch * (.013 - .005 * Math.abs(side))
          p.push(d.x * reach + s.x * offset, y, d.z * reach + s.z * offset)
          c.push(0, (.39 + .55 * t + (side ? .09 * side : .26)) * (1 + .21 * Math.sin(k)), 0)
          const a = p.length / 3 - 1
          if (side > -1 && j) ix.push(a - 4, a - 3, a - 1, a - 1, a - 3, a)
        }
      }
      return
    }
    const mid = o.clone().addScaledVector(d, l * 0.55),
      tip = o.clone().addScaledVector(d, l)
    tip.y -= l * 0.25
    for (const v of [o, mid.clone().addScaledVector(s, -w / 2), mid.clone().addScaledVector(s, w / 2), tip]) {
      p.push(v.x, v.y, v.z)
      c.push(petal, Math.min(1, 0.35 + v.y * 5), 0)
    }
    ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
  }
  for (let i = 0; i < leaves; i++) {
    const a = i * 2.4,
      up = 0.25 + 1.1 * (1 - i / leaves)
    leaf(
      flowers ? new Vector3(Math.cos(a) * 0.012, 0.015 + 0.1 * (1 - i / leaves), Math.sin(a) * 0.012) : new Vector3(),
      new Vector3(Math.cos(a), up, Math.sin(a)).normalize(),
      0.09,
      0.055,
      0,
    )
  }
  for (let i = 0; i < flowers; i++) {
    const a = i * 2.4 + 1,
      r = 0.02 + 0.085 * Math.sqrt((i + 0.5) / flowers)
    for (let j = 0; j < 5; j++) {
      const f = j * 1.2566 + a
      leaf(
        new Vector3(Math.cos(a) * r, 0.14 + 0.01 * (i % 4), Math.sin(a) * r),
        new Vector3(Math.cos(f), 0.18, Math.sin(f)).normalize(),
        0.026,
        0.024,
        1,
      )
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
  g.setAttribute('mark', new BufferAttribute(new Float32Array(c), 3))
  g.setIndex(ix)
  g.computeVertexNormals()
  return g
}

/** Bedding plants on a staggered grid inside each bed. */
export function createPlants({ at, bed, rise, colours, spacing = 0.15, centre, size, uniforms }) {
  const group = new Group(),
    material = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.7 }),
    geometry = plantGeometry(),
    spots = []
  group.name = 'grounds-plants'
  for (let j = 0; j < size[1] / spacing; j++)
    for (let i = 0; i < size[0] / spacing; i++) {
      const h = hash4(i, j, 9),
        x = centre[0] - size[0] / 2 + (i + (j & 1) * 0.5 + (h[0] - 0.5) * 0.35) * spacing,
        z = centre[1] - size[1] / 2 + (j + (h[1] - 0.5) * 0.35) * spacing,
        d = bed(x, z)
      if (d < -0.07) spots.push([x, z, d, h])
    }
  material.customProgramCacheKey = () => 'grounds-plants'
  material.onBeforeCompile = (s) => {
    s.uniforms.gTime = uniforms.gTime
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 mark; uniform float gTime; varying vec3 vMark;')
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = position; vMark = mark; transformed.xz += position.y*position.y*.8*sin(gTime*1.9 + instanceMatrix[3].x*1.3 + instanceMatrix[3].z);',
      )
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMark;')
      .replace(
        '#include <color_fragment>',
        'diffuseColor.rgb = mix(vec3(.055,.095,.028), vColor.rgb, step(.5, vMark.r))*vMark.g;',
      )
  }
  const mesh = new InstancedMesh(geometry, material, spots.length),
    m = new Matrix4(),
    q = new Quaternion(),
    c = new Color()
  spots.forEach(([x, z, d, h], i) => {
    const k = 0.85 + 0.3 * h[2],
      ring = Math.min(colours.length - 1, Math.floor(-d / 0.45))
    m.compose(
      new Vector3(x, at(x, z) + LAWN_HEIGHT + rise(d) - 0.012, z),
      q.setFromAxisAngle(UP, h[3] * 6.283),
      new Vector3(k, k, k),
    )
    mesh.setMatrixAt(i, m)
    mesh.setColorAt(i, c.set(colours[ring]).multiplyScalar(0.82 + 0.36 * h[2]))
  })
  mesh.receiveShadow = mesh.castShadow = true
  if (spots.length) mesh.computeBoundingSphere()
  group.add(mesh)
  return {
    group,
    count: spots.length,
    dispose() {
      geometry.dispose()
      material.dispose()
      mesh.dispose()
    },
  }
}
