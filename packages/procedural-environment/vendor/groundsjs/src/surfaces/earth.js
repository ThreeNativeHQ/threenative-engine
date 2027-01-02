// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import {
  dryingPool,
  washedSilt,
  ironMud,
  churnedLoam,
  duneTrail,
  slateScree,
  windCrust,
  honeycombRock,
  rainPits,
  lavaRafts,
  ashStripes,
  saltPan,
  wadiGravel,
  clayRills,
  hotEarth
} from './earth-beds.js'
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh } from 'three'
import { contacts } from './earth-debris.js'
import { stripping } from './earth-clay.js'
import { hash4 } from '../hash.js'
import { swellNoise as noise } from './base.js'

function site(i, j, seed, jitter = .98) {
  const [a, b, d, t] = hash4(i, j, seed)
  if (jitter === .98) return [i + .01 + .98 * a, j + .01 + .98 * b, d, t]
  return [i + .5 + jitter * (a - .5), j + .5 + jitter * (b - .5), d, t]
}

// Clip the wet sheet at the perpendicular bisectors between shrinkage centres.
function plate(i, j, x, z, seed, jitter) {
  let poly = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ]
  for (let u = i - 2; u <= i + 2; u++)
    for (let v = j - 2; v <= j + 2; v++) {
      if (u === i && v === j) continue
      const [a, b] = site(u, v, seed, jitter)
      const dx = a - x,
        dz = b - z,
        limit = (dx * dx + dz * dz) / 2
      let prev = poly[poly.length - 1],
        h = prev[0] * dx + prev[1] * dz - limit
      const next = []
      for (const p of poly) {
        const k = p[0] * dx + p[1] * dz - limit
        if ((h > 0) !== (k > 0)) {
          const f = h / (h - k)
          next.push([prev[0] + f * (p[0] - prev[0]), prev[1] + f * (p[1] - prev[1])])
        }
        if (k <= 0) next.push(p)
        prev = p
        h = k
      }
      poly = next
    }
  return poly
}

// Secondary contraction divides a dry slab across a tensile axis.
// Retain the intersection points on both faces so their tears meet.
function splitPlate(poly, angle, bend) {
  const cuts = []
  const x = Math.cos(angle), z = Math.sin(angle)
  const halves = [[], []]
  let prev = poly[poly.length - 1], a = prev[0] * x + prev[1] * z
  for (const point of poly) {
    const b = point[0] * x + point[1] * z
    if ((a < 0) !== (b < 0)) {
      const t = a / (a - b)
      const cross = [prev[0] + t * (point[0] - prev[0]), prev[1] + t * (point[1] - prev[1])]
      cuts.push(cross)
      halves[0].push(cross)
      halves[1].push(cross)
    }
    halves[Number(b < 0)].push(point)
    prev = point
    a = b
  }
  if (bend && cuts.length === 2) {
    // Bridge both halves through the same kink. Limit displacement to
    // the available width on either side of the tensile axis.
    const clearance = Math.min(...halves.map(part => Math.max(...part.map(p => Math.abs(p[0] * x + p[1] * z)))))
    const offset = bend * Math.min(.058, clearance * .27)
    const [a, b] = cuts
    const length = Math.hypot(a[0] - b[0], a[1] - b[1])
    const count = Math.ceil(length * 8)
    const tear = []
    for (let k = 1; k < count; k++) {
      const t = k / count
      const u = a[0] + (b[0] - a[0]) * t, v = a[1] + (b[1] - a[1]) * t
      const shift = Math.sin(Math.PI * t) * (offset + Math.min(.066, clearance * .21)
        * (noise(13 * u, 11 * v, 1461) - .5))
      tear.push([u + shift * x, v + shift * z])
    }
    for (const part of halves) {
      const i = part.indexOf(a), j = part.indexOf(b)
      if ((i + 1) % part.length === j) part.splice(i + 1, 0, ...tear)
      else part.splice(j + 1, 0, ...tear.slice().reverse())
    }
  }
  return halves
}

// Stress is relieved by each fracture. A thin deposit can fail again,
// turning across the previous joint and terminating at its free edge.
function fracture(poly, angle, stress, bend, generation = 0) {
  if (stress < .49 || generation === 3) return [poly]
  const x = poly.reduce((sum, p) => sum + p[0], 0) / poly.length
  const z = poly.reduce((sum, p) => sum + p[1], 0) / poly.length
  const halves = splitPlate(poly.map(([u, v]) => [u - x, v - z]), angle, bend)
  return halves.flatMap((part, i) => fracture(part.map(([u, v]) => [u + x, v + z]),
    angle + 1.37 + .46 * bend + .41 * i, stress * (i ? .52 : .72), .5 - bend * .62, generation + 1))
}

// Peel the red skin along its receding wet front. The mesh follows
// the same sites and inverse distortion as the subsurface joints.
export function bankSkin(at, age, material) {
  const pos = [], state = [], indices = []
  for (let i = -22; i < 22; i++) for (let j = -26; j < 15; j++) {
    const [x, z, flaw, curl] = site(i, j, 239, .86)
    const dry = age(x * .293, z * .293)
    const edge = Math.hypot(x * .293, z * .219)
    if (dry < .26 || edge > 2.2 + 2.6 * flaw) continue
    const base = pos.length / 3
    function vertex(a, b, rise, shade) {
      const px = .293 * (x + a), pz = .293 * (z + b)
      let u = px, v = pz
      for (let k = 0; k < 4; k++) {
        u = px - .032 * Math.sin(9*v + 4*u) - .005 * Math.sin(58*v)
        v = pz - .047 * Math.sin(7*u - 2*v) - .004 * Math.sin(77*u)
      }
      pos.push(u, at(u, v) + rise, v)
      state.push(-1, shade, 0, .5)
    }
    vertex(0, 0, .004, 0)
    const corners = plate(i, j, x, z, 239, .86)
    for (let k = 0; k < corners.length; k++) {
      const [u, v] = corners[k]
      const [a, b] = corners[(k + 1) % corners.length]
      const steps = Math.ceil(7 * Math.hypot(a-u,b-v))
      for (let m = 0; m < steps; m++) {
        const du = u + (a-u)*m/steps, dv = v + (b-v)*m/steps
        const loss = noise(x + du*3, z + dv*3, 1460)
        const r = .996 - .041 * dry - .18 * loss ** 5
        const lift = .009 + dry * curl * (.008 + .043 * loss) * Math.min(1, 4*(du*du + dv*dv))
        vertex(du*r, dv*r, lift, .03)
        vertex(du*r*.97, dv*r*.97, .44 * lift - .009, .93)
      }
    }
    const end = pos.length / 3
    for (let a = base + 1; a < end; a += 2) {
      const b = a + 2 < end ? a + 2 : base + 1
      indices.push(base, b, a, a, b, b+1, a, b+1, a+1)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('groundState', new Float32BufferAttribute(state, 4))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mesh = new Mesh(geo, material)
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

// Differential contraction through the thickness bends the skin. Keep a thin
// return under the rim so grazing light can reach the sediment beneath it.
export function flakes(size, centre, height, _overview, _grid, quality, groundMaterial, coverage, clay = false) {
  const stamp = quality === 'low' ? null : contacts(groundMaterial, size[0], size[1], quality)
  const pitch = clay ? .49 : .225
  const seed = clay ? 239 : 736
  const high = quality === 'high'
  const stride = high ? 3 : 2
  const positions = [],
    state = [],
    indices = []
  const left = centre[0] - size[0] / 2,
    top = centre[1] - size[1] / 2
  for (let i = Math.floor(left / pitch); i < (left + size[0]) / pitch; i++) {
    for (let j = Math.floor(top / pitch); j < (top + size[1]) / pitch; j++) {
      const [x, z, d, t] = site(i, j, seed), X = x * pitch, Z = z * pitch
      if (X < left || X > left + size[0] || Z < top || Z > top + size[1]) continue
      const loss = clay ? stripping(X, Z) : 0
      if (clay && t < loss) continue
      if (coverage && d > coverage(X, Z)) continue
      // A later wash strips loose scales, leaving islands of intact crust.
      const scour = noise(.74 * X, .93 * Z, 787)
      if (!clay && scour < .28 && t > scour * 2) continue
      const corners = plate(i, j, x, z, seed)
      const poly = !high ? corners : corners.flatMap(([u, v], k) => {
        const [a, b] = corners[(k + 1) % corners.length]
        // Trace the warped joint between corners before lifting its lip.
        if (clay) {
          const count = Math.ceil(Math.hypot(a - u, b - v) * pitch / .061)
          return Array.from({ length: count }, (_, n) =>
            [u + (a - u) * n / count, v + (b - v) * n / count])
        }
        return (a - u) ** 2 + (b - v) ** 2 > .30 ? [
          [u, v],
          [(a + u) * .5, (b + v) * .5]
        ] : [
          [u, v]
        ]
      })
      const dry = (.12 + .88 * d) * (.35 + noise(X * .93, Z * .93, 735))
      const stress = dry + .82 * loss + .41 * Math.max(0, .63 - scour)
      const pieces = clay ? fracture(poly, 6.28 * t, high ? stress : Math.min(.83, stress), high ? 2 * d - 1 : 0) : [poly]
      const split = pieces.length > 1
      for (const piece of pieces) {
        const ox = split ? piece.reduce((sum, p) => sum + p[0], 0) / piece.length : 0
        const oz = split ? piece.reduce((sum, p) => sum + p[1], 0) / piece.length : 0
        const base = positions.length / 3

        function point(dx, dz, r, lift, gain) {
          const px = X + (ox + (dx - ox) * r) * pitch,
            pz = Z + (oz + (dz - oz) * r) * pitch
          // Invert the domain warp of the primary clay fracture.
          if (clay) {
            let u = px, v = pz
            for (let n = 0; n < 3; n++) {
              u = px - .012 * Math.sin(13 * v + 4 * u) - .003 * Math.sin(77 * v)
              v = pz - .02 * Math.sin(9 * u + 2 * v) - .004 * Math.sin(55 * u)
            }
            u = Math.max(left, Math.min(left + size[0], u))
            v = Math.max(top, Math.min(top + size[1], v))
            positions.push(u, height(u, v) + lift, v)
            state.push(-gain, 0, 0, .5)
            return
          }
          const a = Math.max(left, Math.min(left + size[0], px + .029 * (noise(px * 10, pz * 10, 782) - .5)))
          const b = Math.max(top, Math.min(top + size[1], pz + .027 * (noise(px * 11, pz * 11, 783) - .5)))
          positions.push(a, height(a, b) + lift, b)
          const l = gain * (.72 + .48 * t)
          state.push(-l, 0, 0, .5)
        }
        const body = .006 + .008 * d
        point(0, 0, 0, clay ? body : .001, 1)
        for (let k = 0; k < piece.length; k++) {
          const [u, v] = piece[k]
          const [flaw, notch] = hash4(i, j, k)
          if (clay) {
            // Tension concentrates at unsupported corners. A windward
            // edge can peel as a unit while the opposite side stays flat.
            const exposure = noise(6 * X + 3 * u, 6 * Z + 3 * v, 1425)
            const rim = .997 - (.018 + .065 * exposure) * dry - (.19 + .38 * loss) * flaw ** 6
            const curl = dry * (.003 + .049 * exposure ** 2 + .019 * notch ** 4)
              * Math.min(1, 5 * ((u - ox) ** 2 + (v - oz) ** 2))
            if (high) point(u, v, .71 * rim, body + .11 * curl, 1)
            point(u, v, rim, body + curl, .89 + .21 * notch)
            point(u, v, rim - .026 * notch, .77 * curl - .004, .29)
          } else {
            const broken = flaw > .81 && dry > .31
            const r = broken ? .51 + .19 * notch : 1 - dry * (.026 + .19 * notch ** 5)
            const rise = dry * (broken ? .044 : .116) * (u * u + v * v) * (.4 + 1.15 * noise(X + u * 5, Z + v * 5, 798))
            // A sheltered deposit builds a thicker skin. Exposed tips
            // taper as the crust stretches, torn faces reveal a full section.
            const deposit = .0016 + .009 * scour * (.44 + .91 * t)
            const wall = deposit * (broken ? 1.18 : (.68 + .46 * flaw) / (1 + 8 * rise))
            if (high) point(u, v, broken ? .57 * r : .58, .001 + .43 * deposit + .13 * rise, 1)
            point(u, v, r, .001 + wall + rise, broken ? .71 : 1.14)
            point(u, v, r - .013 * notch, .001 + rise, .29 + .14 * flaw)
          }
          const a = base + 1 + stride * k,
            b = base + 1 + stride * ((k + 1) % piece.length)
          indices.push(base, b, a, a, b, b + 1, a, b + 1, a + 1)
          if (high) indices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2)
        }
        // Project the underside rim onto the substrate. Use the actual
        // clipped endpoints so the shade follows tears and split halves.
        if (stamp) for (let k = 0; k < piece.length; k++) {
          const a = 3 * (base + stride * (k + 1))
          const b = 3 * (base + stride * (1 + (k + 1) % piece.length))
          const dx = positions[b] - positions[a], dz = positions[b + 2] - positions[a + 2]
          const length = Math.sqrt(dx * dx + dz * dz)
          if (length < .002) continue
          const radius = (clay ? .044 : .032) + .47 * length
          stamp(positions[a] + dx * .5 - left, positions[a + 2] + dz * .5 - top,
            radius, (clay ? .049 : .033) / radius, dx / length, dz / length)
        }
        // A torn tip falls into the gap below the curled sheet. Build
        // after the rim so the extra vertices never interrupt its stride.
        if (high && !clay && dry > .31) {
          for (let k = 0; k < piece.length; k++) {
            const [flaw, notch, scatter, tilt] = hash4(i, j, k)
            if (flaw <= .81) continue
            const [u, v] = piece[k]
            const x = u * (.83 + .22 * scatter), z = v * (.83 + .22 * scatter)
            const r = .061 + .147 * notch
            const a = positions.length / 3
            point(x - r, z - .47 * r, 1, -.001, .36)
            point(x + .86 * r, z - r * tilt, 1, .001, .67)
            point(x + .24 * r, z + .81 * r, 1, .0003, .46)
            point(x + .31 * r, z - .13 * r, 1, .004 + .014 * tilt, 1.24)
            indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 2, a + 2, a + 3, a)
          }
        }
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('groundState', new Float32BufferAttribute(state, 4))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  // Keep the shared weather, contacts and mineral pass on both faces.
  // Negative groundState.x marks a detached skin and carries its dry gain.
  const mat = groundMaterial.clone()
  mat.side = DoubleSide
  mat.onBeforeCompile = groundMaterial.onBeforeCompile
  mat.customProgramCacheKey = groundMaterial.customProgramCacheKey
  const mesh = new Mesh(geo, mat)
  mesh.castShadow = quality !== 'low'
  mesh.receiveShadow = true
  return mesh
}

const curledMud = {
  name: 'curledMud',
  title: 'Curled mud',
  family: 'loose',
  world: true,
  step: { kind: 'earth', material: 'earth', hard: false },
  dress: flakes,
  swell: (x, z) => .054 * (noise(x * .87, z * .87, 731) - .5) + .016 * (noise(x * 5, z * 5, 732) - .5),
  depth: () => 0,
  glsl: `void curledMudSurface(vec2 p,inout Surface s){
    vec3 patchy=gTex(p*.064,.064);
    float dust=smoothstep(.35,.56,patchy.r*.68+.32*gTex(p*.38,.38).r);
    float skin=max(0.,-gState.x);
    s.colour=skin>0.?vec3(.48,.32,.19)*skin*(.56+.86*dust):vec3(.18,.105,.061)*(.4+gTex(p*.7,.7).g);
    #if LEVEL > 0
    if(gFp<.014){
      vec2 q=p*13.+.18*(gTex(p*.52,.52).rg-.5);
      vec2 nearest=vec2(8.);
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
        vec2 offset=vec2(i,j);
        vec2 site=offset+.08+.84*hash4(ivec2(floor(q)+offset),796u).xy;
        float d=distance(fract(q),site);
        nearest=vec2(min(nearest.x,d),min(nearest.y,max(nearest.x,d)));
      }
      float gap=nearest.y-nearest.x, aa=max(.005,gFp*13.);
      float crack=(1.-smoothstep(.004,.012+aa,gap))*.018/(.018+aa);
      s.colour*=1.-crack*smoothstep(.42,.64,patchy.g);
    }
    #endif
    #ifdef EARTH_CONTACT
    if(gState.x>=0.){
      float under=texture2D(earthContact,(gWp.xz-gBox.xy)/gBox.zw).r;
      s.ao*=1.-.69*under;
      s.lit*=1.-.29*under;
    }
    #endif
    s.pores=.93;
  }`
}
export const earth = [curledMud, washedSilt, ironMud, churnedLoam, duneTrail, slateScree, windCrust, honeycombRock, rainPits,
  lavaRafts,
  ashStripes, saltPan, wadiGravel, clayRills, hotEarth, dryingPool
]
