// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { BufferAttribute, BufferGeometry, Color, DoubleSide, LinearFilter, Mesh, OrthographicCamera, Scene, ShaderMaterial, Vector2, WebGLRenderTarget } from 'three'

const REACH = 0.16
/** Strength of the contact shade from a list of signed distances and { shape, reach } or { shade } entries. */
export function contactField(list) {
  const read = list.map(c => {
    if (typeof c === 'function') return (x, z) => Math.exp(-((Math.max(0, c(x, z)) / REACH) ** 2))
    if (typeof c?.shade === 'function') return c.shade
    const { shape, reach = REACH } = c ?? {}
    if (typeof shape !== 'function' || !(reach > 0)) throw new TypeError('A contact is a signed distance, { shape, reach } or the result of bakeContacts()')
    return (x, z) => Math.exp(-((Math.max(0, shape(x, z)) / reach) ** 2))
  })
  return (x, z) => { let near = 0; for (const r of read) near = Math.max(near, r(x, z)); return Math.min(1, near) }
}

const FLAT = 'void main(){ vUv = position.xy*.5 + .5; gl_Position = vec4(position.xy, 0., 1.); }'
/**
 * Footprints of finished models, seen from below. Everything between `below` and `above` metres around `level` counts as touching the ground.
 * Call it when a building or prop has loaded and hand the result to setContacts().
 */
export function bakeContacts(renderer, objects, { size, centre = [0, 0], level = 0, below = 0.3, above = 0.5, reach = 0.35, texel = 0.1 } = {}) {
  if (!(size?.[0] > 0 && size[1] > 0 && reach > 0 && texel > 0)) throw new RangeError('bakeContacts needs size, reach and texel')
  const W = Math.max(1, Math.min(1024, Math.ceil(size[0] / texel))), H = Math.max(1, Math.min(1024, Math.ceil(size[1] / texel))), target = () => new WebGLRenderTarget(W, H, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false })
  const a = target(), b = target(), scene = new Scene(), camera = new OrthographicCamera(-size[0] / 2, size[0] / 2, size[1] / 2, -size[1] / 2, 0, 1)
  // The shader places vertices itself: row 0 of the picture is the smallest z, x is not mirrored
  scene.overrideMaterial = new ShaderMaterial({ side: DoubleSide, depthTest: false, depthWrite: false, uniforms: { box: { value: new Vector2(...size) }, mid: { value: new Vector2(...centre) }, span: { value: new Vector2(level - below, level + above) } },
    vertexShader: `#include <common>
      #include <batching_pars_vertex>
      uniform vec2 box, mid; varying float vY;
      void main(){
      #include <batching_vertex>
      vec4 q = vec4(position, 1.);
      #ifdef USE_BATCHING
      q = batchingMatrix*q;
      #endif
      #ifdef USE_INSTANCING
      q = instanceMatrix*q;
      #endif
      q = modelMatrix*q; vY = q.y; gl_Position = vec4((q.xz - mid)/box*2., 0., 1.); }`,
    fragmentShader: 'uniform vec2 span; varying float vY; void main(){ if (vY < span.x || vY > span.y) discard; gl_FragColor = vec4(1.); }' })
  const blur = new ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { map: { value: null }, by: { value: new Vector2() } }, vertexShader: 'varying vec2 vUv; ' + FLAT, fragmentShader: 'varying vec2 vUv; uniform sampler2D map; uniform vec2 by; void main(){ float s = 0., w = 0.; for (int i = -8; i <= 8; i++) { float g = exp(-float(i*i)/28.); s += texture2D(map, vUv + by*float(i)).r*g; w += g; } gl_FragColor = vec4(s/w); }' })
  const whole = new BufferGeometry(); whole.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); const quad = new Mesh(whole, blur); quad.frustumCulled = false
  const old = { target: renderer.getRenderTarget(), colour: renderer.getClearColor(new Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadow: renderer.shadowMap.autoUpdate }, culled = [], data = new Uint8Array(W * H * 4)
  // The models stay in their own scene, only their matrices are read
  renderer.shadowMap.autoUpdate = false; renderer.autoClear = true; renderer.setClearColor(0, 0)
  for (const o of objects) o.updateWorldMatrix(true, true)
  try {
    objects.forEach(o => { o.traverse(c => { if (c.frustumCulled) { c.frustumCulled = false; culled.push(c) } }); scene.children.push(o) })
    scene.matrixWorldAutoUpdate = false; camera.layers.enableAll(); renderer.setRenderTarget(a); renderer.render(scene, camera)
    const step = reach / 8; for (const [from, to, x, y] of [[a, b, step / size[0], 0], [b, a, 0, step / size[1]]]) { blur.uniforms.map.value = from.texture; blur.uniforms.by.value.set(x, y); renderer.setRenderTarget(to); renderer.render(quad, camera) }
    renderer.readRenderTargetPixels(a, 0, 0, W, H, data)
  } finally {
    scene.children.length = 0; for (const c of culled) c.frustumCulled = true
    renderer.setRenderTarget(old.target); renderer.setClearColor(old.colour, old.alpha); renderer.autoClear = old.auto; renderer.shadowMap.autoUpdate = old.shadow
    a.dispose(); b.dispose(); scene.overrideMaterial.dispose(); blur.dispose(); whole.dispose()
  }
  const x0 = centre[0] - size[0] / 2, z0 = centre[1] - size[1] / 2
  return { size: [W, H], shade(x, z) { const i = Math.floor((x - x0) / size[0] * W), j = Math.floor((z - z0) / size[1] * H); return i < 0 || j < 0 || i >= W || j >= H ? 0 : Math.min(1, data[(j * W + i) * 4] / 255 * 1.6) } }
}
