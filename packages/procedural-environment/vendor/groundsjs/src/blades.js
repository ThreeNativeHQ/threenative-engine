// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for matted verges, upright meadow clumps and blades arching over a raised edge.
import {
  BufferAttribute,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  Sphere,
  Vector3,
} from 'three'
import { hash4 } from './hash.js'
import { LAWN_HEIGHT } from './mesh.js'
import { TONE_GLSL } from './surfaces/lawn.js'

const FIELD = 1.5
/** From here on a blade is one triangle of the same area instead of three. */
const PLAIN = 4
/** Share of blades drawn at a distance. The shader repeats it, widening what is left. */
const share = (d) => Math.min(1, 1 / (1 + (Math.max(0, d - 1.6) / 2.6) ** 1.75) + 0.012)

/** Mown blades in 1.5 m fields. Fields are built when they come into range and keep fixed roots. */
export function createBlades({ at, normal, turf, centre, size, uniforms, range, density, roughGrass = false, winter = false, lean, meadow }) {
  const group = new Group(),
    fields = new Map(),
    base = new Float32Array([
      0, -1, 0, 0, 1, 0, 0.5, -1, 0, 0.5, 1, 0, 1, 0, 0, 0, -1.15, 0, 0, 1.15, 0, 1, 0, 0, 0, -1, 1, 0, 1, 1, 1, 0, 1,
      0, -1, -1, 0, 1, -1, 1, 0, -1,
    ])
  group.name = 'grounds-blades'
  const position = new BufferAttribute(base, 3),
    index = new BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3, 2, 3, 4, 8, 9, 10, 11, 12, 13, 5, 6, 7]), 1),
    uRange = { value: range }
  const material = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.85 })
  material.customProgramCacheKey = () => 'grounds-blades-' + roughGrass + (winter ? '-winter' : '') + (lean ? '-lean' : '') + (meadow ? '-meadow' : '')
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, { uRange })
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
      attribute vec4 root, form; attribute float vigour; uniform sampler2D gNoise; uniform float gTime, uRange; varying vec3 vTone; ${TONE_GLSL}
      float share(float d){ return min(1., 1./(1. + pow(max(0., d - 1.6)/2.6, 1.75)) + .012); }`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `float axis=form.x*6.283+position.z*(1.4+form.y); float d = distance(root.xyz, cameraPosition), calm = smoothstep(1.7, 6.4, d); vec3 up = ${lean ? 'vec3(0.,1.,0.)' : 'vec3(form.z, sqrt(max(0., 1. - dot(form.zw, form.zw))), form.w)'}, objectNormal = normalize(up + vec3(sin(axis), 0., cos(axis))*.84*(1. - .8*calm));`,
      )
      .replace(
        '#include <begin_vertex>',
        `float keep = 1. - smoothstep(share(d)*.8, share(d), root.w), out_ = 1. - smoothstep(uRange*.7, uRange, d);
        float H = (.027 + .059*form.y*form.y)*(1. + .30*lawnVigour(root.xz))*keep*out_, W = .0011*(1. + .9*fract(form.y*7.))/sqrt(share(d)), a = axis, t = position.x; vec2 side = vec2(cos(a), sin(a)), lean = vec2(-side.y, side.x);
        ${
          roughGrass
            ? `float tuft=smoothstep(.26,.73,texture2D(gNoise,root.xz*.19).g);
        H*=1.16+.81*tuft; W*=1.56+.86*tuft;`
            : ''
        }
        ${winter ? `float matting=smoothstep(.28,.76,texture2D(gNoise,root.xz*.107).b+.24*(form.x-.5));
        ${meadow ? 'H*=.98-.25*matting; W*=.80;' : 'H*=.73-.28*matting; W*=.53;'}` : ''}
        ${lean ? `float overhang=length(form.zw)*(1.-.53*abs(position.z));
        H*=1.+overhang*(.53+1.12*vigour);
        matting*=1.-.86*overhang;
        W*=1.+.21*overhang;
        lean=mix(lean,form.zw+.51*lean,overhang);` : ''}
        H*=1.-abs(position.z)*(.12+.26*form.y);
        float wind = sin(gTime*1.7 + root.x*1.1 + root.z*.8)*.12 + sin(gTime*4.3 + root.z*3.)*.05;
        vec3 transformed = root.xyz + vec3(side.x*position.y*W*(1. - t*.7), H*t*(.24+.76*vigour), side.y*position.y*W*(1. - t*.7)); transformed.xz += side*${roughGrass ? '.011' : '.004'}*position.z+(lean*(.28+.62*(1.-vigour)+.84*fract(form.y*13.)) + wind)*H*t*t;
        float straw=smoothstep(.57,.84,texture2D(gNoise,root.xz*.53).r+.24*(form.y-.5));
        vec3 baseTone=lawnTone(root.xz); vTone = mix(baseTone,vec3(.31,.22,.096),max(straw,.56*(1.-vigour)))*mix(mix(.33, 1.47, t), 1., calm*.84)*mix(.8 + .4*fract(form.y*5.), 1., .5*calm);
        ${roughGrass ? 'vTone*=mix(vec3(.79,.76,.53),vec3(1.22,1.29,.94),tuft)*mix(.65+.83*t,.92,calm);' : ''}
        vTone=mix(vTone,baseTone*.83,.69*calm);
        ${meadow ? `transformed.y-=H*t*t*(.24+.76*vigour)*(.09+.37*matting);
        transformed.xz+=H*t*t*matting*vec2(.32,-.57);
        vTone*=mix(vec3(.83,.96,.78),vec3(.93,.85,.66),straw)*(.73+.39*vigour);
        vTone=mix(vTone,vec3(dot(vTone,vec3(.28,.55,.17))),.19);`
          : winter ? `transformed.y-=H*t*t*(.24+.76*vigour)*(.14+.58*matting);
        transformed.xz+=H*t*t*matting*vec2(.56,-.88);
        float grey=dot(vTone,vec3(.31,.53,.16));
        vTone=mix(vTone,grey*vec3(.98,1.02,1.07),.33+.18*matting)*vec3(.66,.76,.87);` : ''}`,
      )
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTone;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vTone;')
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
      )
  }
  const x0 = centre[0] - size[0] / 2,
    z0 = centre[1] - size[1] / 2,
    nx = Math.ceil(size[0] / FIELD),
    nz = Math.ceil(size[1] / FIELD),
    v = new Vector3()
  function field(i, j) {
    const key = j * nx + i
    if (fields.has(key)) return fields.get(key)
    const n = Math.round(density * FIELD * FIELD),
      root = [],
      vigour = [],
      form = []
    for (let k = 0; k < n; k++) {
      const r = hash4(key & 32767, k, 3),
        q = hash4(k, key & 32767, 5),
        x = x0 + (i + r[0]) * FIELD,
        z = z0 + (j + r[1]) * FIELD
      if (x > x0 + size[0] || z > z0 + size[1]) continue
      const share = +turf(x, z)
      if (!share || r[2] >= share) continue
      vigour.push(share)
      root.push(x, at(x, z) + LAWN_HEIGHT - 0.002, z, k / n)
      // The upright verge reuses the two horizontal normal components.
      const m = lean ? lean(x, z) : normal(x, z)
      form.push(q[0], q[1], m[0], lean ? m[1] : m[2])
    }
    let mesh = null
    if (root.length) {
      const g = new InstancedBufferGeometry()
      g.setAttribute('position', position)
      g.setAttribute('normal', position)
      g.setIndex(index)
      g.setAttribute('root', new InstancedBufferAttribute(new Float32Array(root), 4))
      g.setAttribute('vigour', new InstancedBufferAttribute(new Float32Array(vigour), 1))
      g.setAttribute('form', new InstancedBufferAttribute(new Float32Array(form), 4))
      const count = root.length / 4,
        mid = Math.floor(count / 2) * 4
      g.boundingSphere = new Sphere(
        new Vector3(x0 + (i + 0.5) * FIELD, root[mid + 1], z0 + (j + 0.5) * FIELD),
        FIELD * 0.9,
      )
      g.instanceCount = count
      mesh = new Mesh(g, material)
      mesh.receiveShadow = true
      mesh.userData.count = count
      group.add(mesh)
    }
    fields.set(key, mesh)
    return mesh
  }
  return {
    group,
    get fields() {
      return fields.size
    },
    update(camera) {
      camera.getWorldPosition(v)
      const R = uRange.value
      for (let k = 0; k < group.children.length; k++) group.children[k].visible = false
      for (
        let j = Math.max(0, Math.floor((v.z - R - z0) / FIELD));
        j <= Math.min(nz - 1, Math.floor((v.z + R - z0) / FIELD));
        j++
      )
        for (
          let i = Math.max(0, Math.floor((v.x - R - x0) / FIELD));
          i <= Math.min(nx - 1, Math.floor((v.x + R - x0) / FIELD));
          i++
        ) {
          const x = x0 + (i + 0.5) * FIELD,
            z = z0 + (j + 0.5) * FIELD,
            d = Math.hypot(x - v.x, z - v.z, at(x, z) - v.y)
          if (d > R + FIELD) continue
          const m = field(i, j)
          if (m) {
            m.visible = true
            if (d > PLAIN) m.geometry.setDrawRange(15, 3)
            else if (roughGrass && d > 1.3) m.geometry.setDrawRange(9, 9)
            else m.geometry.setDrawRange(0, d < 2.36 ? 15 : 9)
            m.geometry.instanceCount = Math.ceil(
              m.userData.count * Math.min(1, share(Math.max(0, d - FIELD * 0.75)) * 1.03),
            )
          }
        }
      if (fields.size > 900)
        for (const [k, m] of fields)
          if (!m?.visible) {
            if (m) {
              group.remove(m)
              m.geometry.dispose()
            }
            fields.delete(k)
          }
    },
    dispose() {
      for (const m of fields.values()) m?.geometry.dispose()
      fields.clear()
      material.dispose()
    },
  }
}
