// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
/** The same integer hash in JavaScript and GLSL, so that a stone and its shadow agree on their cell. */
export const CELL = 0.115
export function hashWord(i, j, salt) {
  const u = Math.imul
  let h = u(i + 32768, 73856093) ^ u(j + 32768, 19349663) ^ u(salt, 83492791)
  h ^= h >>> 13
  h = u(h, 1274126177)
  h ^= h >>> 16
  return h
}
export function hash4(i, j, salt) {
  const h = hashWord(i, j, salt),
    u = Math.imul
  let k = (u(h, 747796405) + 2891336453) >>> 0
  k ^= k >>> 15
  k = u(k, 277803737)
  k ^= k >>> 13
  return [(h & 65535) / 65536, (h >>> 16) / 65536, (k & 65535) / 65536, (k >>> 16) / 65536]
}
/** Stone of a cell: x, z, radius (0 for none), random value. */
export function stone(i, j, loose) {
  const h = hash4(i, j, 1),
    on = h[2] < 0.1 + 0.85 * loose * loose
  return [
    (i + 0.22 + 0.56 * h[0]) * CELL,
    (j + 0.22 + 0.56 * h[1]) * CELL,
    on ? 0.0034 + 0.008 * h[3] ** 4 + 0.0022 * h[3] : 0,
    h[3],
  ]
}
export const HASH_GLSL = /* glsl */ `
vec4 hash4(ivec2 c, uint s){ uvec2 q = uvec2(c + 32768); uint h = (q.x*73856093u)^(q.y*19349663u)^(s*83492791u); h ^= h >> 13; h *= 1274126177u; h ^= h >> 16; uint k = h*747796405u + 2891336453u; k ^= k >> 15; k *= 277803737u; k ^= k >> 13; return vec4(float(h & 65535u), float(h >> 16), float(k & 65535u), float(k >> 16))/65536.; }
vec4 stoneAt(ivec2 c, float loose){ vec4 h = hash4(c, 1u); return vec4((vec2(c) + .22 + .56*h.xy)*${CELL}, h.z < .10 + .85*loose*loose ? .0034 + .0080*h.w*h.w*h.w*h.w + .0022*h.w : 0., h.w); }
`
