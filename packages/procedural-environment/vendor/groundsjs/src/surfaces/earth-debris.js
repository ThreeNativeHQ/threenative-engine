// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { DataTexture, RedFormat, LinearFilter, LinearMipmapLinearFilter, BufferGeometry, Float32BufferAttribute,
  Mesh } from 'three'
import { hash4 } from '../hash.js'


// Bake soft occlusion from the actual accepted footprints. The ground
// alone samples it so an overhanging shard never darkens its own top.
export function contacts(material, width, depth, quality) {
  const scale = Math.min(quality === 'high' ? 54 : 26, 2048 / Math.max(width, depth))
  const w = Math.ceil(width * scale),
    h = Math.ceil(depth * scale)
  const data = new Uint8Array(w * h)
  const map = new DataTexture(data, w, h, RedFormat)
  map.magFilter = LinearFilter
  map.minFilter = LinearMipmapLinearFilter
  map.generateMipmaps = map.needsUpdate = true
  const compile = material.onBeforeCompile
  const key = material.customProgramCacheKey
  material.customProgramCacheKey = () => key() + '-earth-contact'
  material.onBeforeCompile = shader => {
    compile(shader)
    shader.uniforms.earthContact = { value: map }
    shader.fragmentShader = '#define EARTH_CONTACT\nuniform sampler2D earthContact;\n' + shader.fragmentShader
  }
  material.addEventListener('dispose', () => map.dispose())
  return (x, z, r, aspect, cos, sin) => {
    const x0 = Math.max(0, Math.floor((x - r) * w / width))
    const z0 = Math.max(0, Math.floor((z - r) * h / depth))
    const x1 = Math.min(w, Math.ceil((x + r) * w / width))
    const z1 = Math.min(h, Math.ceil((z + r) * h / depth))
    for (let j = z0; j < z1; j++)
      for (let i = x0; i < x1; i++) {
        const dx = ((i + .5) * width / w - x) / r,
          dz = ((j + .5) * depth / h - z) / r
        const d = (dx * cos + dz * sin) ** 2 + ((dz * cos - dx * sin) / aspect) ** 2
        const k = j * w + i
        data[k] = Math.max(data[k], 255 * Math.max(0, 1 - d) ** 2)
      }
  }
}

// Large fragments persist beyond the small clod draw range. The lowest ring
// intersects the bed, carrying a darker contact band up the buried face.
export function debris(density, slate = false, shingle = false, gravel = null, chipScale = 1, grading = null) {
  return ([width, depth], [cx, cz], height, overview, grid, quality, groundMaterial) => {
    const positions = [],
      colours = [],
      indices = []
    const pitch = (quality === 'high' ? 1 : 1.65) * (shingle ? .219 : slate ? .214 : .34)
    const left = cx - width / 2,
      bottom = cz - depth / 2
    // Capture the original shader before installing ground-only occlusion.
    const material = groundMaterial.clone()
    material.onBeforeCompile = groundMaterial.onBeforeCompile
    material.customProgramCacheKey = groundMaterial.customProgramCacheKey
    const stamp = contacts(groundMaterial, width, depth, quality)
    for (let i = Math.floor(left / pitch); i < (left + width) / pitch; i++) {
      for (let j = Math.floor(bottom / pitch); j < (bottom + depth) / pitch; j++) {
        const [u, v, size, keep] = hash4(i, j, 971)
        const x = (i + u) * pitch,
          z = (j + v) * pitch
        if (keep > density(x, z, height)) continue
        const [a, b, c, tone] = hash4(i, j, 972)
        const radius = shingle ? .024 + .154 * size ** 2.8 : slate ? .048 + .32 * size ** 1.73 : .038 + .45 * size ** 3.8
        const r = grading ? radius * grading(x, z, size) : radius
        if (Math.abs(x - cx) + r > width / 2 || Math.abs(z - cz) + r > depth / 2) continue
        // Larger boulders settle under their own weight while the current
        // exposes one shoulder. Slates retain their thin cleavage edge.
        const y = height(x, z) - r * (slate ? 0 : shingle ? .08 + .21 * a : .11 + .16 * b)
        // Rest each shard on a plane fitted across its footprint. A vertical
        // skirt would turn the downhill edge into a thick pedestal.
        const gx = (height(x + r, z) - height(x - r, z)) / (2 * r)
        const gz = (height(x, z + r) - height(x, z - r)) / (2 * r)
        if (gx * gx + gz * gz > (slate ? 1.6 : .38)) continue
        const start = positions.length / 3,
          sides = (slate ? 5 : 6) + Math.floor(b * 3)
        const spin = slate ? 2.71 * (a - .5) + .52 * Math.sin(z * 1.6) : a * 6.28,
          cos = Math.cos(spin),
          sin = Math.sin(spin)
        stamp(x - left, z - bottom, 1.42 * r, (slate ? .36 : .63) + .35 * b, cos, sin)
        const h = r * (slate ? .054 + .19 * c : shingle ? .31 + .72 * c : .38 + .47 * c)
        for (let k = 0; k < sides; k++) {
          const [cut, tip, warp] = hash4(i, j, 980 + k)
          const angle = 6.283185 * k / sides + .34 * cut
          const dx = Math.cos(angle) * r * (.73 + .26 * warp),
            dz = Math.sin(angle) * r * ((slate ? .29 : .51) + .38 * b)

          function vertex(scale, lift, shade) {
            const tilt = slate ? dx * (.07 + .36 * (b - .5)) + dz * (c - .5) * .41 : (dx * (tone - .5) + dz * (a - .5))
              * .46
            const px = x + scale * (dx * cos - dz * sin),
              pz = z + scale * (dx * sin + dz * cos)
            const incline = gx * (px - x) + gz * (pz - z)
            const py = y + h * lift + tilt * (slate ? .58 : 1) + incline * (slate ? 1 : .53)
            positions.push(px, lift < 0 && !slate ? Math.min(py, height(px, pz) - .004) : py, pz)
            const l = (.13 + .28 * tone) * shade
            colours.push(-l, l * (.69 + .27 * b), l * (.53 + .46 * b), .45)
          }
          if (slate) {
            // A thin dark split face, a bevel, then the inclined cleavage plane.
            vertex(.88 + .09 * tip, -.54, .18)
            vertex(1, .29 + .19 * tip, .48)
            vertex(.74 + .24 * warp, .55 + .12 * cut, 1.08)
          } else {
            vertex(.94, -.48, .09)
            vertex(.78 + .22 * warp, .09 + .24 * tip, .47)
            // Abrasion removes the high corner and leaves a broader facet.
            if (shingle) vertex(.49 + .29 * tip, .63 + .23 * warp + .11 * Math.cos(angle), .81 + .31 * cut)
            else vertex(.33 + .41 * tip, .62 + .37 * warp, 1.04)
          }
          const m = start + k * 3,
            n = start + ((k + 1) % sides) * 3
          indices.push(m, m + 1, n, n, m + 1, n + 1, m + 1, m + 2, n + 1, n + 1, m + 2, n + 2)
          if (k > 0 && k < sides - 1) {
            indices.push(start + 2, n + 2, m + 2)
            if (slate) indices.push(start, m, n)
          }
        }
      }
    }
    // A lower fraction lodges in bars between the cobbles. A single
    // displaced summit splits into a short ridge on broad shingle.
    if (gravel && quality !== 'low') {
      const spacing = quality === 'high' ? .113 : .21
      for (let i = Math.floor(left / spacing); i < (left + width) / spacing; i++)
        for (let j = Math.floor(bottom / spacing); j < (bottom + depth) / spacing; j++) {
          const [u, v, size, keep] = hash4(i, j, 1211)
          const x = (i + u) * spacing, z = (j + v) * spacing
          if (keep > gravel(x, z, height)) continue
          const r = chipScale * (.012 + .037 * size ** 1.8)
          if (Math.abs(x - cx) + r > width / 2 || Math.abs(z - cz) + r > depth / 2) continue
          const [a, b, c, tone] = hash4(i, j, 1212)
          const spin = slate ? 1.94 * (a - .5) + .43 * Math.sin(z * 2.8) : 6.28 * a
          const cos = Math.cos(spin), sin = Math.sin(spin)
          const l = .11 + .43 * tone ** 2, aspect = slate ? .23 + .41 * b : .48 + .49 * b
          stamp(x - left, z - bottom, 1.52 * r, aspect, cos, sin)
          const start = positions.length / 3
          const rise = r * (slate ? .08 + .25 * c : .34 + .57 * c)
          const split = shingle && size > .57 && quality === 'high'
          const y = height(x, z)
          if (split) {
            positions.push(x - .41 * r * cos, y + rise * (.57 + .36 * b), z - .41 * r * sin)
            colours.push(-l * .84, l * .71, l * .68, .45)
            indices.push(start, start + 3, start + 1, start, start + 1, start + 6)
          }
          const peak = split ? start + 1 : start
          positions.push(x + .31 * r * cos, y + rise, z + .31 * r * sin)
          colours.push(-l, l * .87, l * .78, .45)
          for (let k = 0; k < 5; k++) {
            const angle = k * 1.256637 + .29 * Math.sin(k + spin)
            const dx = Math.cos(angle) * r, dz = Math.sin(angle) * r * aspect
            const px = x + dx * cos - dz * sin, pz = z + dx * sin + dz * cos
            positions.push(px, height(px, pz) - .002, pz)
            colours.push(-.26 * l, .23 * l, .21 * l, .45)
            indices.push(split && k >= 1 && k <= 3 ? start : peak, peak + 1 + (k + 1) % 5, peak + 1 + k)
          }
        }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('groundState', new Float32BufferAttribute(colours, 4))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const mesh = new Mesh(geometry, material)
    mesh.receiveShadow = true
    mesh.castShadow = quality !== 'low'
    return mesh
  }
}

export const fragmentFinish = `
    #ifdef EARTH_CONTACT
      float footprint=texture2D(earthContact,(gWp.xz-gBox.xy)/gBox.zw).r;
      s.ao*=1.-.91*footprint;
      s.lit*=1.-.57*footprint;
    #endif
    if(gState.x<0.){
      vec3 face=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
      vec3 grain=mix(gTex(p*1.36,1.36),mix(gTex(gWp.xy*1.36,1.36),
        gTex(gWp.zy*1.36,1.36),smoothstep(.26,.82,face.x)),1.-smoothstep(.22,.91,face.y));
      float vein=smoothstep(.04,.12,abs(fract(gWp.y*59.+grain.r*.62+p.x*3.)-.5));
      s.colour=vec3(-gState.x,gState.yz)*(.42+.79*grain.r+.25*vein);
      s.slope=(grain.gb-.5)*.51;
      s.depth=0.;
      s.ao=.43+.53*smoothstep(.02,.17,-gState.x);
      s.lit=1.;
    }
`
