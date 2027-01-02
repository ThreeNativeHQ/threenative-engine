// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for moulded wheel beds in yielding ground.
import { hashWord } from './hash.js'
import { swellNoise as grain } from './surfaces/base.js'

const { max, min, hypot } = Math, smooth = (a, b, v) => { const t = max(0, min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t) }

// Across is signed from the tyre centre towards the OUTSIDE of either
// wheel. Mirroring this coordinate also mirrors the stagger of the lugs.
export function tyreProfile(r, along, across, end, width, x, z, out) {
  const car = r.tread === 'car'
  const q = out.q = 2 * Math.sqrt(across * across + end * end) / width
  out.bed = out.rim = out.lug = out.bite = 0
  if (q > 1.65 || !out.load) return
  const shift = r.phase + 3.7 * r.offset
  const drag = grain(along * .91, shift, 681)
  const crush = grain(x * 4.1 + z * 1.8, z * 4.1 - x * 1.8, 682)
  const torn = grain(x * 24, z * 23, 683)
  const collapse = grain(8 * x - 5 * z, 8 * z + 5 * x, 684)
  const edge = q + .22 * (crush - .5) + .17 * (torn - .5) + .11 * (collapse - .5)
  out.bed = out.load * (1 - smooth(.79, 1.07, edge))
  out.rim = out.load * smooth(.84, 1.08, edge) * (1 - smooth(1.09, 1.53, edge)) *
    (.09 + .67 * crush + .63 * torn) * (.44 + .91 * collapse)
  if (!out.bed) return
  const u = Math.abs(across)
  const pitch = car ? .047 : .211
  const travel = along + shift + .092 * drag + .028 * (crush - .5) + .012 * (collapse - .5)
  // A rounded elbow, staggered halves and small variations in the pitch
  // keep the two wings distinct without a parting line down the middle.
  const skew = car ? .23 * u + 2.8 * u * u : .51 * u + .69 * u * u
  const phase = (travel - skew) / pitch - .24 * smooth(-.026, .026, across)
  const row = Math.round(phase)
  const seed = hashWord(row, r.index, 687)
  const worn = (seed & 255) / 255
  const slump = smooth(.42, .73, .37 * drag + .36 * crush + .27 * worn)
  const acrossBar = phase - row + .095 * ((seed >>> 8 & 255) / 255 - .5) + .083 * (torn - .5)
  const distance = Math.abs(acrossBar)
  const dragEdge = smooth(-.1, .1, acrossBar) * (.05 + .069 * slump)
  const top = .162 + .038 * worn + .065 * slump + .072 * (collapse - .5) + dragEdge
  const face = 1 - smooth(.067, top + .031, distance)
  const rib = car ? .27 + .73 * smooth(.07, .19, Math.abs(u / .043 - Math.round(u / .043))) : 1
  const plug = smooth(.51, .79, .52 * collapse + .29 * crush + .19 * torn)
  const retention = car ? (1 - .79 * slump) * (1 - .83 * plug) : (1 - .97 * slump) * (1 - .98 * plug)
  out.lug = face * rib * retention
  const rolled = smooth(.17, .30, distance) * (1 - smooth(.30, .44, distance))
  out.rim += out.bed * rolled * retention * (.06 + .50 * torn) * (car ? .26 : 1)
  out.bite = out.bed * ((car ? .43 : .19) + (car ? .57 : .81) * out.lug) * (.93 + .07 * torn)
}

/**
 * Ways that wheels have polished: [{ points, width = 3.7, gauge = 1.45, strength = 1 }].
 * Returns a function that fills [metres right of the nearest line, metres along it, strength from 0 to 1, half the gauge].
 */
export function trackField(tracks) {
  if (!Array.isArray(tracks) || !tracks.length) throw new TypeError('Tracks are a list of { points, width, gauge, strength }')
  const list = tracks.map(({ points, width = 3.7, gauge = 1.45, strength = 1 }) => {
    if (!(points?.length > 1) || !points.flat().every(Number.isFinite)) throw new RangeError('A track needs two or more points [x, z]')
    if (!(gauge > 0 && width > gauge && strength >= 0 && strength <= 1)) throw new RangeError('A track needs width > gauge > 0 and strength from 0 to 1')
    const segments = []; let start = 0
    for (let i = 1; i < points.length; i++) { const [a, b] = [points[i - 1], points[i]], l = hypot(b[0] - a[0], b[1] - a[1]); if (l > 1e-6) { segments.push([a[0], a[1], (b[0] - a[0]) / l, (b[1] - a[1]) / l, l, start]); start += l } }
    if (!segments.length) throw new RangeError('A track needs two different points')
    // The box round the line, so that a way that cannot be the nearest one costs four comparisons
    const xs = points.map(p => p[0]), zs = points.map(p => p[1])
    return { segments, half: width / 2, gauge: gauge / 2, strength, box: [min(...xs), min(...zs), max(...xs), max(...zs)] }
  })
  return (x, z, out = [0, 0, 0, 0]) => {
    let best = Infinity
    out[0] = out[1] = out[2] = 0; out[3] = list[0].gauge
    for (const t of list) {
      const [x0, z0, x1, z1] = t.box, bx = max(x0 - x, 0, x - x1), bz = max(z0 - z, 0, z - z1); let near = best + t.half
      if (near <= 0 || bx * bx + bz * bz >= near * near) continue
      let hit = null, at = 0, square = near * near
      for (const g of t.segments) {
        const dx = x - g[0], dz = z - g[1], q = dx * g[2] + dz * g[3], s = q > 0 ? q < g[4] ? q : g[4] : 0, a = dx - g[2] * s, b = dz - g[3] * s, d = a * a + b * b
        if (d < square) { square = d; hit = g; at = s }
      }
      if (!hit) continue
      const d = Math.sqrt(square); best = d - t.half
      out[0] = (z - hit[1]) * hit[2] - (x - hit[0]) * hit[3] < 0 ? -d : d; out[1] = hit[5] + at; out[2] = t.strength * smooth(0.25, -0.55, best); out[3] = t.gauge
    }
    return out
  }
}

/** Fine streaks along the way: pressed lines, pale dust between them, two preferred lanes. Fills in after a loose surface. */
export const TRACK_GLSL = /* glsl */`
#ifdef TRACKS
uniform sampler2D gTrack; vec4 gTr = vec4(0.); vec2 gTrDx = vec2(0.), gTrDy = vec2(0.), gTrTo = vec2(0.);
vec3 gStreak(vec2 k){ return textureGrad(gNoise, gTr.xy*k + .37*k.x, gTrDx*k, gTrDy*k).rgb; }
void trackStart(vec2 p, vec2 wx, vec2 wy){ vec2 q = (p - gBox.xy)/gBox.zw, e = .2/gBox.zw; gTr = texture2D(gTrack, q); if (gTr.z < .004) return;
  // Derivatives come from the field itself, so they also hold beside its rim
  vec2 a = (texture2D(gTrack, q + vec2(e.x, 0.)).xy - texture2D(gTrack, q - vec2(e.x, 0.)).xy)/.4, b = (texture2D(gTrack, q + vec2(0., e.y)).xy - texture2D(gTrack, q - vec2(0., e.y)).xy)/.4;
  gTrDx = a*wx.x + b*wx.y; gTrDy = a*wy.x + b*wy.y; gTrTo = vec2(a.x, b.x)/max(length(vec2(a.x, b.x)), .2); }
void tracks(inout Surface s){ if (gTr.z < .004) return; float mid = 1. - smoothstep(.01, .06, gFp), near = 1. - smoothstep(.002, .012, gFp);
  // Streaks wander, break off and are ground up again by hooves and feet
  vec3 w = gStreak(vec2(.11, .13)), u = gTex(gWp.xz*.31, .31), v = gTex(gWp.xz*3.7, 3.7); float keep = smoothstep(.36, .62, u.g*.6 + w.b*.4); gTr.x += (w.r - .5)*.22 + (v.b - .5)*.02;
  vec3 a = gStreak(vec2(.62, .07)), b = gStreak(vec2(1.9, .10)), c = gStreak(vec2(5.3, .24)), d = gStreak(vec2(14., .9));
  float lane = exp(-pow((abs(gTr.x) - gTr.w)/.24, 2.)), press = clamp(lane*(.30 + .7*smoothstep(.35, .6, a.r)) + smoothstep(.52, .72, b.r)*.55*keep, 0., 1.)*gTr.z;
  float tone = (b.g - .5)*.26 + ((c.r - .5)*.30*mid + (d.r - .5)*.22*near)*keep + (a.g - .5)*.22 + (v.r - .5)*.22*mid;
  s.colour *= (1. + tone*gTr.z)*(1. - .16*press); s.slope = s.slope*(1. - .40*press) + gTrTo*((c.g - .5)*.30*mid + (d.g - .5)*.22*near)*keep*gTr.z; s.rough = mix(s.rough, .84, press*.6); }
#endif
`
