// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to sample the same tyre bars as the supporting grid.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter } from 'three'
import { swellNoise as noise, smooth } from './surfaces/base.js'

// Restrict rasterisation to short stretches of each wheel, even when a long
// diagonal crosses a large sheet. The profile follows the CPU centreline.
export function wheelMap(wheels, size, centre, overview = false, pitch = 0.006) {
  const [w, h] = size.map((s) => Math.min(overview ? 432 : 1280, Math.ceil(s / pitch)))
  const dx = size[0] / w,
    dz = size[1] / h,
    x0 = centre[0] - size[0] / 2 + dx * 0.5,
    z0 = centre[1] - size[1] / 2 + dz * 0.5
  const data = new Uint8ClampedArray(w * h * 4)
  const profile = {}
  for (const r of wheels.routes) {
    const width = r.rutWidth ?? 0.16
    for (const a of r.segments)
      for (const sign of [-1, 1]) {
        const margin = width * (r.wheels === 4 ? 2.55 : 2.12) + r.wander + r.slip
        for (let start = 0; start < a.l; start += 1.4) {
          const end = Math.min(a.l, start + 1.4)
          const x = a.x + a.v * (r.offset + 0.5 * r.spacing * sign),
            z = a.z - a.u * (r.offset + 0.5 * r.spacing * sign)
          const left = Math.max(0, Math.floor((x + Math.min(start * a.u, end * a.u) - margin - x0) / dx))
          const right = Math.min(w - 1, Math.ceil((x + Math.max(start * a.u, end * a.u) + margin - x0) / dx))
          const top = Math.max(0, Math.floor((z + Math.min(start * a.v, end * a.v) - margin - z0) / dz))
          const bottom = Math.min(h - 1, Math.ceil((z + Math.max(start * a.v, end * a.v) + margin - z0) / dz))
          for (let j = top; j <= bottom; j++)
            for (let i = left; i <= right; i++) {
              const X = x0 + i * dx,
                Z = z0 + j * dz
              const projection = (X - a.x) * a.u + (Z - a.z) * a.v
              const l = Math.max(0, Math.min(a.l - 1e-9, projection))
              if (l < start || l >= end) continue
              const cross = (X - a.x) * a.v - (Z - a.z) * a.u - r.offset
              if (
                Math.sign(cross) !== sign ||
                Math.abs(projection - l) > width * 2.6 ||
                Math.abs(cross - sign * r.spacing * 0.5) > margin
              )
                continue
              wheels.profile(r, l + a.start, cross, projection - l, profile, X, Z)
              const q = profile.q
              if (q > (r.tread ? 1.65 : 1.3)) continue
              const k = 4 * (i + j * w)
              if (r.tread) {
                // Later rubber presses the previous ridges and bars back
                // into the bed. The alpha channel follows the actual cut.
                const press = Math.min(1, r.strength * profile.bed)
                data[k] = Math.max(data[k], 255 * press)
                data[k + 1] = Math.max(data[k + 1], 255 * r.zones * press)
                data[k + 2] = Math.max(data[k + 2] * (1 - press), 255 * profile.rim * r.strength)
                data[k + 3] += (255 * profile.lug - data[k + 3]) * press
                continue
              }
              const g = noise(39 * X + Z * 19, 39 * Z - X * 19, 941)
              const tread = r.slip
                ? 0.34 * smooth(0.48, 0.85, g)
                : smooth(0.3, 0.72, Math.cos(73 * (l + a.start) + 1.4 * q)) * smooth(0.32, 0.68, g)
              const mud = noise(X * 3, Z * 3, 927)
              const cover =
                profile.load *
                Math.min(1, r.strength * Math.sqrt(r.rutDepth / 0.078)) *
                (1 - smooth(0.13, 0.91, q + (g - 0.5) * 0.19)) *
                (0.64 + 0.36 * mud)
              const wet =
                Math.min(1, Math.max(0, r.zones / 0.6)) * smooth(0.38, 0.75, mud + 0.29 * (g - 0.5)) * cover
              data[k] = Math.max(data[k], cover * 255)
              data[k + 1] = Math.max(data[k + 1], 255 * wet)
              data[k + 2] = Math.max(
                data[k + 2],
                255 *
                  Math.min(1, r.strength * Math.sqrt(r.rutDepth / 0.078)) *
                  profile.rim *
                  (0.23 + 0.77 * g),
              )
              data[k + 3] = Math.max(data[k + 3], 255 * cover * tread)
            }
        }
      }
  }
  const map = new DataTexture(new Uint8Array(data.buffer), w, h)
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return map
}

export const wheelGLSL = `
#ifdef WHEEL_BEDS
    vec2 st=(p-gBox.xy)/gBox.zw;
    vec2 texel=1./vec2(textureSize(gWheelBed,0));
    vec4 wheel=texture2D(gWheelBed,st);
    vec4 ex=texture2D(gWheelBed,st+vec2(texel.x,0.))-texture2D(gWheelBed,st-vec2(texel.x,0.));
    vec4 ez=texture2D(gWheelBed,st+vec2(0.,texel.y))-texture2D(gWheelBed,st-vec2(0.,texel.y));
#ifdef MOULDED_TREAD
    // Keep the banks in the mesh. Only small ridges unresolved by a
    // coarse cell and the wet sheen on the pressure face need adding.
    float retained=wheel.a*(1.-smoothstep(.007,.027,fp));
    s.slope+=.003*vec2(ex.a,ez.a)/(2.*max(texel*gBox.zw,vec2(fp)));
    s.rough=mix(s.rough,.39,retained*.48);
    s.ao*=1.-.12*retained;
    wet=max(wet,.26*wheel.g+.55*retained);
#else
    vec4 heights=vec4(.021,0.,-.006,.0025);
    vec2 grade=vec2(dot(ex,heights),dot(ez,heights))/(2.*max(texel*gBox.zw,vec2(fp)));
    float distant=smoothstep(.003,.022,fp);
    float cover=mix(wheel.r,sqrt(wheel.r),distant);
#ifdef CAMP_SOIL
    cover*=1.-.52*distant;
#endif
    float ridge=wheel.b;
#if defined(IMPRINT_MEADOW) && !defined(GRASS_MARGIN)
    float scale=log2(max(1.,.29/(texel.x*gBox.z)));
    float zone=textureLod(gWheelBed,st,scale).r;
    float grass=1.-smoothstep(.006,.113,zone+wheel.r+ridge*.6+.024*(edge.b-.5));
    vec3 stems=gTex(p*2.35+spot.gb*.48,2.35);
    vec3 verge=mix(vec3(.085,.117,.037),vec3(.205,.194,.071),spot.r);
    s.colour=mix(s.colour,verge*(.43+.97*stems.g),grass);
    s.slope+=grass*(stems.rb-.5)*.51;
#endif
    float flattenBed=min(1.,printMap.b*2.7+cover+ridge+.7*distant*printMap.b);
#ifdef CAMP_SOIL
    // Keep the mesh bank normals up close. The fine wheel texture only
    // supplies details below the grid pitch.
    float bank=(1.-smoothstep(.006,.021,fp))*smoothstep(.01,.28,wheel.r+ridge);
    flattenBed*=1.-.93*bank;
    grade*=1.-.72*bank;
    s.ao*=1.-.36*bank*wheel.r;
#endif
    wn=normalize(mix(wn,vec3(0.,1.,0.),flattenBed));
    s.slope+=clamp(grade,vec2(-.83),vec2(.83))*(1.-.6*wheel.g)*(1.-.84*distant);
    s.ao*=1.-.13*cover-.14*wheel.a;
    s.colour*=1.-(.025+.48*distant)*cover+.12*ridge*(1.-distant);
    s.rough=mix(s.rough,.59,cover);
#ifdef CAMP_SOIL
    wet=max(wet,.36*cover+.53*wheel.g);
#else
    wet=max(.18*cover+(.77-.46*distant)*wheel.g,mix(wet,min(wet,.18+.2*cover),smoothstep(.0,.08,printMap.b)*(1.-step(.99,printMap.a))));
#endif
#endif
#endif
`
