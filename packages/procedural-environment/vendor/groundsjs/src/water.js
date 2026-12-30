// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to include light scattered by suspended clay.
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial } from 'three'
import { hash4 } from './hash.js'
import { form } from './litter/forms.js'

// Clip in the terrain grid first. The water vertices stay at the spill level.
// Interpolating the bed clearance is exact inside each supporting triangle.
export function basinWater(grid, noise, turbidity = 0) {
  const points = grid.waterTriangles()
  if (!points.length) return null
  const geometry = new BufferGeometry()
  const depth = new Float32Array(points.length / 3),
    hit = {}
  for (let i = 0; i < points.length; i += 3) {
    const p = grid.query(points[i], points[i + 2], hit)
    depth[i / 3] = p ? Math.max(0, points[i + 1] - p.y) : 0
  }
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  geometry.setAttribute('clearance', new Float32BufferAttribute(depth, 1))
  geometry.computeVertexNormals()
  const material = new MeshStandardMaterial({
    metalness: 0,
    roughness: .026 + .041 * turbidity,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
  material.customProgramCacheKey = () => 'grounds-water-v1'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pondNoise = { value: noise }
    shader.uniforms.pondSilt = { value: turbidity }
    const vars = 'varying vec2 pondXZ; varying float waterDepth;\n'
    shader.vertexShader =
      vars +
      'attribute float clearance;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\npondXZ=position.xz; waterDepth=clearance;',
      )
    shader.fragmentShader =
      'uniform sampler2D pondNoise; uniform float pondSilt;\n' +
      vars +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
      // The clipped triangle defines the edge. Filter inward by the
      // projected depth change, capped so small pools keep their mirror.
      float shore=clamp(.8*fwidth(waterDepth),.0013,.0045);
      float facing=clamp(dot(normalize(vViewPosition),normalize(vNormal)),0.,1.);
      float grazing=pow(1.-facing,5.);
      // The clearance is vertical. Estimate the short path through
      // suspended clay along the refracted view into a horizontal pool.
      float path=waterDepth*inversesqrt(1.-.56*(1.-facing*facing));
      float fines=pondSilt>0.?pondSilt*(.75+.25*texture2D(pondNoise,pondXZ*.31).g):0.;
      float absorption=1.-exp(-78.*waterDepth-92.*fines*path);
      diffuseColor.rgb=mix(vec3(.037,.022,.011),vec3(.016,.011,.006),absorption);
      vec3 silt=mix(vec3(.178,.117,.067),vec3(.084,.057,.036),absorption);
      diffuseColor.rgb=mix(diffuseColor.rgb,silt,fines);
      diffuseColor.a=smoothstep(.0,shore,waterDepth)*mix(.39+(.55+.05*fines)*absorption,1.,grazing);
    `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
      // Small capillary waves change only the reflected ray. Filter them
      // out at distance and leave the horizontal water mesh untouched.
      float ripple=1.-smoothstep(.004,.023,length(fwidth(pondXZ)));
      vec2 wave=texture2D(pondNoise,pondXZ*1.56).rg-.5;
      wave+=.37*(texture2D(pondNoise,mat2(3.9,1.3,-1.3,3.9)*pondXZ).gb-.5);
      normal=normalize(normal+mat3(viewMatrix)*vec3(wave.x,0.,wave.y)*(.046*ripple));`,
        )
        .replace(
          '#include <opaque_fragment>',
          `// The standard BRDF supplies the environment and Fresnel term.
      // Preserve the mirror at the shallow edge without whitening deep water.
      outgoingLight+=reflectedLight.indirectSpecular*(1.-grazing)*(1.65-.79*absorption);
      #include <opaque_fragment>`,
        )
  }
  const mesh = new Mesh(geometry, material)
  mesh.name = 'grounds-water'
  mesh.receiveShadow = true
  const litter = floatingLitter(grid, turbidity)
  if (litter) mesh.add(litter)
  return mesh
}

// A single batch of curled blades and folded leaves. Reject pieces whose
// tips would overhang the shore or cross into another basin.
function floatingLitter(grid, turbidity) {
  const { columns: w, rows: h, x0, z0, dx, dz, puddleLevel: levels } = grid
  const pos = [],
    rgb = [],
    tint = new Color(),
    hit = {},
    leaves = []
  for (let k = 0; k < levels.length; k++) {
    const y = levels[k]
    if (!Number.isFinite(y)) continue
    const [a, b, c, d] = hash4(k % w, Math.floor(k / w), 921)
    if (a > dx * dz * 14 || y - grid.height[k] > 0.065) continue
    const x = x0 + (k % w) * dx,
      z = z0 + Math.floor(k / w) * dz
    const u = Math.cos(b * 6.28),
      v = Math.sin(b * 6.28)
    const leaf = c > 0.65,
      l = (leaf ? 0.025 : 0.043) * (0.75 + 0.68 * d),
      r = leaf ? 0.014 : 0.0018
    if (![l, -l].every((t) => (grid.query(x + t * u, z + t * v, hit)?.y ?? Infinity) < y - 0.002)) continue
    tint.setHex(leaf ? 0x784c24 : 0xb89c62).multiplyScalar(0.53 + d * 0.61)
    if (turbidity > .5 && leaf) {
      // Silt weighs down torn leaves so only the folded lobes catch light.
      const variant = Math.floor(d * 3)
      const shape = leaves[variant] ??= form('leaf', true, variant + 3)
      const { position: p, color } = shape.attributes
      tint.multiplyScalar(1 - .63 * turbidity)
      for (const i of shape.index.array) {
        const along = p.getX(i) * l * 1.49, side = p.getZ(i) * r * 2.2
        pos.push(x + along * u - side * v, y + .0003 + p.getY(i) * .014, z + along * v + side * u)
        const light = color.getX(i)
        rgb.push(tint.r * light, tint.g * light, tint.b * light)
      }
      continue
    }
    function point(t, s) {
      pos.push(x + t * l * u - s * r * v, y + 0.001 + (s === 0 ? 0.002 : 0), z + t * l * v + s * r * u)
      rgb.push(tint.r, tint.g, tint.b)
    }
    for (const s of [-1, 1]) {
      point(-1, 0)
      point(0, s)
      point(0, 0)
      point(0, 0)
      point(0, s)
      point(1, 0)
    }
  }
  for (const shape of leaves) shape?.dispose()
  if (!pos.length) return null
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new Float32BufferAttribute(rgb, 3))
  g.computeVertexNormals()
  const mesh = new Mesh(
    g,
    new MeshStandardMaterial({ side: DoubleSide, vertexColors: true, roughness: 0.68 }),
  )
  mesh.name = 'grounds-flotsam'
  return mesh
}
