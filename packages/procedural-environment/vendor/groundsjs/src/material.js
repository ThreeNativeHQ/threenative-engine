// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for field impressions, fractured cement, trodden mud and ragged root margins.
import { growthDefines } from './moss.js'
import {wheelGLSL} from './wheel-map.js'
import {soleGLSL} from './sole-map.js'
import { mineralMap, mineralGLSL, needleMap } from './mineral.js'
import { bakeLayer } from './surfaces/bake.js'
import { accumulation, weatherField, weatherGLSL } from './weather.js'
import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  FloatType,
  LinearFilter,
  MeshStandardMaterial,
  RGBAFormat,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { contactField } from './contacts.js'
import { INPUT_GLSL } from './shading.js'
import { getSurface } from './surfaces/index.js'
import { noiseTexture } from './textures.js'
import { TRACK_GLSL, trackField } from './tracks.js'

const LEVELS = { high: 2, medium: 1, low: 0 },
  RELIEF = { high: 9, medium: 0, low: 0 }
const clamp = (v) => Math.max(0, Math.min(1, v)),
  fn = (v) => (typeof v === 'function' ? v : () => v),
  num = (v) => {
    const s = String(+v.toFixed(6))
    return /[.e]/.test(s) ? s : s + '.'
  }

/** Checks and completes a list such as ['slabs', { surface: 'sand', mask, angle, scale }]. */
export function readLayers(layers) {
  if (!Array.isArray(layers) || !layers.length || layers.length > 4) throw new RangeError('Give one to four layers')
  return layers.map((l, i) => {
    const o = typeof l === 'string' ? { surface: l } : l,
      surface = typeof o.surface === 'string' ? getSurface(o.surface) : o.surface,
      angle = o.angle ?? 0,
      scale = o.scale ?? 1,
      tint = o.tint == null ? null : Array.isArray(o.tint) ? o.tint : new Color(o.tint).toArray()
    if (!surface?.glsl) throw new TypeError('A layer needs a surface name or description')
    if (i && typeof o.mask !== 'function') throw new TypeError(`Layer ${i} (${surface.name}) needs a mask from 0 to 1`)
    if (!(scale > 0) || !Number.isFinite(angle)) throw new RangeError('Invalid layer angle or scale')
    if (surface.world && (angle || scale !== 1)) throw new RangeError(`${surface.name} cannot be turned or scaled`)
    if (tint && !(tint.length === 3 && tint.every((v) => v >= 0 && Number.isFinite(v))))
      throw new RangeError('A tint is a colour or three linear factors')
    return { surface, mask: i ? o.mask : null, tint, angle, scale, cos: Math.cos(angle), sin: Math.sin(angle) }
  })
}
/** World point in the frame of a layer. */
export const toLayer = (l, x, z) => [(x * l.cos + z * l.sin) / l.scale, (z * l.cos - x * l.sin) / l.scale]

export { chunk as surfaceChunks }
function chunk(layers) {
  const list = layers.flatMap((l, i) => (l.surface.paint ? [`uniform sampler2D gBake${i};`] : [])),
    add = (s) => {
      if (s && !list.includes(s)) list.push(s)
    }
  for (const { surface } of layers) {
    for (const n of surface.needs ?? []) add(getSurface(n).pars)
    for (const c of surface.chunks ?? []) add(c)
    add(surface.pars)
    add(surface.glsl)
  }
  return list.join('\n')
}
function main(layers, state, upOnly, extra, tracks, weather, caps) {
  const finish = ({ surface, tint }) =>
      (tracks && surface.family === 'loose' && !surface.maps ? ' tracks(t);' : '') +
      (tint ? ` t.colour *= vec3(${tint.map(num).join(', ')});` : ''),
    call = (layer) => {
      const { surface, scale } = layer
      if (!surface.paint) return body(layer) + finish(layer)
      return (
        `gDx=wx; gDy=wy; gFp=fp; gV=V; readBake(gBake${layers.indexOf(layer)},p,${num(surface.relief * scale)}); ${surface.name}Surface(mat2(${num(layer.cos)},${num(-layer.sin)},${num(layer.sin)},${num(layer.cos)})*p/${num(scale)},t); t.depth *= ${num(scale)};` +
        finish(layer)
      )
    }
  const body = ({ surface, cos, sin, scale }) =>
    surface.world
      ? `gDx = wx; gDy = wy; gFp = fp; gV = V; gSunL = gSun; gLit = 1.; gAo = 1.; ${surface.shader ?? surface.name}Surface(p, t); if (t.wets < .5 || ${!!surface.maps}) { t.ao = gAo; t.lit = gLit; }`
      : `{ const mat2 R = mat2(${num(cos)}, ${num(-sin)}, ${num(sin)}, ${num(cos)}); gDx = R*wx/${num(scale)}; gDy = R*wy/${num(scale)}; gFp = fp/${num(scale)}; gV = vec3(R*V.xz, V.y).xzy; gSunL = vec3(R*gSun.xz, gSun.y).xzy; ${surface.shader ?? surface.name}Surface(R*p/${num(scale)}, t); t.slope = t.slope*R; }`
  const over = layers
    .slice(1)
    .map(
      (l, k) => `
    { float m = mask[${k}]; if (m > .002) { Surface t = blank; ${call(l)}
      // The upper layer settles into the low parts of the lower one first
      float a = clamp((m + (clamp(-s.depth/${num(Math.max(0.004, layers[k].surface.relief ?? 0.004))}, 0., 1.) - .5 + (edge.g - .5)*.9)*2.*m*(1. - m) - .5)/.16 + .5, 0., 1.);
      ${layers[k].surface.name === 'lawn' && l.surface.name === 'rammedEarth' ? 'a=smoothstep(.32,.68,m+(.7*edge.g+.3*gTex(p*3.1,3.1).b-.5)*3.1*m*(1.-m));' : ''}
      ${l.surface.winterGrass ? `// Loose tufts leave little openings onto the bed, even in dense grass.
      float tuft=.58*edge.g+.42*gTex(p*3.1,3.1).b;
      a=smoothstep(${l.surface.lean ? '.32,.72' : '.06,.97'},m+(tuft-.5)*(3.6*m*(1.-m)+.34*m));` : ''}
      s.colour = mix(s.colour, t.colour, a); s.slope = mix(s.slope, t.slope, a); s.rough = mix(s.rough, t.rough, a); s.metal = mix(s.metal, t.metal, a); s.ao = mix(s.ao, t.ao, a); s.lit = mix(s.lit, t.lit, a); s.depth = mix(s.depth, t.depth, a); s.pores = mix(s.pores, t.pores, a); s.wets = mix(s.wets, t.wets, a); } }`,
    )
    .join('')
  return /* glsl */ `{ vec3 wn = inverseTransformDirection(normal, viewMatrix); vec2 p = gWp.xz, wx = dFdx(p), wy = dFdy(p); ${upOnly ? 'if (wn.y > .6)' : ''} {
    float fx = length(wx), fy = length(wy), fp = min(max(fx, fy), 4.*min(fx, fy)); vec3 V = normalize(cameraPosition - gWp); gDx = wx; gDy = wy; gFp = fp; gDist = distance(cameraPosition, gWp); vec4 info = texture2D(gMap, (p - gBox.xy)/gBox.zw); gI = info.rgb;
    vec3 edge = gTex(p*.9, .9), spot = gTex(p*.23 + .4, .23); gWear = clamp(gWearAll*2.*info.a, 0., 1.);${tracks ? ' trackStart(p, wx, wy);' : ''}
    const Surface blank = Surface(vec3(.5), vec2(0.), 1., 0., 1., 1., 0., .5, 1.); Surface s = blank; ${layers.length > 1 || extra ? 'vec4 mask = texture2D(gMask, (p - gBox.xy)/gBox.zw);' : ''}
    ${layers.length > 1 && layers[0].surface.name === 'fieldConcrete' ? `
    // Keep the folded face exposed, but skip the concrete samples
    // wherever the soil above it is opaque.
    if(gState.x<-.5) mask.rg=vec2(0.);
    bakedPixel=vec4(0.);
    if(mask.r<.999)` : ''}
    { Surface t = blank; ${call(layers[0])} s = t; }${over}
#ifdef THATCH
    // Fine stems pressed into the bed survive on the flanks, thinning
    // out where the next wheel rolls over the same ground.
    vec4 fibre=soilSample(gThatch,p*1.72,1.72*wx,1.72*wy);
    float roots=${layers.length > 1 ? '4.*mask.r*(1.-mask.r)*smoothstep(.24,.66,.64*spot.g+.36*edge.b)' : '0.'};
    float thatch=clamp(fibre.a*((.21+.53*spot.g)*(1.-.91*gWear)+roots),0.,1.);
    vec3 straw=mix(vec3(.043,.027,.014),vec3(.43,.285,.128),fibre.r*fibre.r);
    straw*=1.+.42*roots;
    s.colour*=1.-.23*roots;
    s.colour=mix(s.colour,straw,thatch);
    s.slope+=(fibre.gb-.5)*thatch;
#endif
    /* ground-depth */
${
  caps
    ? `
    { vec4 cap=texture2D(gCaps,(p-gCapBox.xy)/gCapBox.zw);
      float amount=smoothstep(.13,.41,max(cap.r,cap.g));
      vec3 grain=gTex(p*14.37,14.37);
      vec3 knot=gTex(p*1.18,1.18);
      vec2 texel=1./vec2(textureSize(gCaps,0)), uv=(p-gCapBox.xy)/gCapBox.zw;
      vec2 ridge=vec2(texture2D(gCaps,uv+vec2(texel.x,0.)).a,texture2D(gCaps,uv+vec2(0.,texel.y)).a);
      vec2 relief=clamp((cap.a-ridge)/(texel*gCapBox.zw),-.87,.87);
      vec3 bark=mix(vec3(.18,.151,.117),vec3(.317,.285,.239),knot.b);
      s.colour=mix(s.colour,mix(bark,vec3(.21,.185,.16),cap.g)*(.29+1.41*grain.g),amount);
      s.ao=mix(s.ao,(.59+.41*smoothstep(.0,.043,cap.b))*(.8+.2*smoothstep(-.0014,.0008,cap.a)),amount);
      s.slope=mix(s.slope,(grain.rb-.5)*.46+relief*cap.r*(1.-smoothstep(2.,6.,gDist)),amount);
      s.wets*=1.-amount*.76; s.depth*=1.-amount; s.metal*=1.-amount; s.rough=mix(s.rough,.94,amount);
    }`
    : ''
}
${
  extra
    ? `
    // Dust gathers in joints first and leaves the lanes that feet keep clear
    { float low = max(clamp(-s.depth/.004, 0., 1.), clamp((1. - s.ao)*2.5, 0., 1.)), d = clamp(mask.a*(.40 + .70*spot.b + .55*low)*(1. - .55*gWear*(1. - low)), 0., .92); s.colour = mix(s.colour, vec3(.42,.365,.285)*(.90 + .20*edge.r), d); s.rough = mix(s.rough, .94, d); s.metal *= 1. - d; s.slope *= 1. - .6*d; s.pores = mix(s.pores, .9, d); }`
    : ''
}
#ifdef COVER
    plantCover(p, gDist, s.colour, s.slope);
#endif
#ifdef GROWTH
    mossUp=abs(wn.y);
#endif
    float wet = clamp(info.g + gWet*(.62 + .45*gState.w) + (spot.g - .5)*.34*smoothstep(0., .2, gWet), 0., 1.)*s.wets;
    if (gDrops > 0. && info.g > .10 && gDist < 9.) { vec2 c = p*23., f = fract(c) - .5; vec4 h = hash4(ivec2(floor(c)), 83u); wet = max(wet, step(1. - gDrops*smoothstep(.10, .55, info.g)*.7, h.x)*smoothstep(.05 + .30*h.y*h.y, .02 + .22*h.y*h.y, length(f + (h.zw - .5)*.62))*smoothstep(9., 4., gDist)*.62*s.wets); }
    ${weather ? 'weather(p,gTex(p*5.7+spot.rb*.81,5.7),s,wet);' : ''}
#ifdef HEATH
    float pad=smoothstep(.19,.62,texture2D(gDeposit,(p-gBox.xy)/gBox.zw).r);
    vec3 before=s.colour; vec2 beforeSlope=s.slope;
    mineral(p,wx,wy,s);
#ifdef LAVA_MOSS
    // A thick mat hides mineral glints. Grazing light catches hair
    // tips above a softer diffuse surface, particularly on backlit rims.
    float nap=pow(1.-clamp(dot(wn,V),0.,1.),3.);
    float glancing=.24+.76*smoothstep(-.28,.6,dot(wn,gSun));
    s.colour=mix(s.colour,before+vec3(.23,.22,.15)*nap*glancing,pad);
    s.slope=mix(s.slope,beforeSlope*.37,pad);
    s.rough=mix(s.rough,.99,pad);
#else
    s.colour=mix(s.colour,before,pad*.62);
    s.slope=mix(s.slope,beforeSlope,pad*.63);
#endif
#else
    ${layers.length > 1 && layers[0].surface.name === 'fieldConcrete' ? `
    float exposed=mix(.23+.35*bakedPixel.b,1.,mask.r);
    vec3 skin=s.colour; vec2 smoothFace=s.slope;
    mineral(p,wx,wy,s);
    s.colour=mix(skin,s.colour,exposed); s.slope=mix(smoothFace,s.slope,exposed);`
      : layers.length === 1 && layers[0].surface.name === 'crackedClay' ? 'vec3 baseClay=s.colour; vec2 claySlope=s.slope; mineral(p,wx,wy,s); s.colour=mix(baseClay,s.colour,.54); s.slope=mix(claySlope,s.slope,.45);' : 'mineral(p,wx,wy,s);'}
#endif
#ifdef IMPRINTS
    vec2 dims=vec2(textureSize(gImprint,0));
    vec2 gridUV=((p-gBox.xy)/gBox.zw*(dims-1.)+.5)/dims;
    vec4 printMap=texture2D(gImprint,gridUV);
    vec2 horizontal=(printMap.rg*255.-128.)/127.;
    vec3 smoothN=vec3(horizontal.x,sqrt(max(.001,1.-dot(horizontal,horizontal))),horizontal.y);
    wn=normalize(mix(wn,smoothN,smoothstep(.55,1.8,fp*max(dims.x/gBox.z,dims.y/gBox.w))));
#ifdef SOLES
    float soleFade=smoothstep(.002,.016,fp);
    wn=normalize(mix(wn,vec3(0.,1.,0.),.58*printMap.b*(1.-soleFade)));
    s.ao*=1.-.28*soleFade*printMap.b;
    s.lit*=1.-.23*soleFade*printMap.b;
    wet=max(wet,.42*soleFade*printMap.b);
#elif !defined(WHEEL_BEDS)
    s.colour*=1.-.41*printMap.b;
#endif
    ${soleGLSL}
#ifndef MOULDED_TREAD
    s.rough=mix(s.rough,.52,printMap.b);
#endif
    wet=max(wet,printMap.a);
    // Interpolate bank saturation on the same triangles that clip the water.
    s.colour*=1.-mix(.42,.23,smoothstep(5.,18.,gDist))*smoothstep(.38,.93,gState.x);
    ${wheelGLSL}
#endif
    float damp = smoothstep(.22, .55, wet), low = clamp(-s.depth/.006, 0., 1.), film = smoothstep(.62, .92, wet + .30*(low - .5)*wet + (spot.r - .5)*.25);
    s.colour *= mix(1., .46, s.pores*damp); s.rough = mix(s.rough, mix(s.rough*.67, .21, film), damp); s.metal *= 1. - .3*film; s.slope *= 1. - .72*film;
#ifdef CAMP_SOIL
    // Broken mud on steep banks has a broader highlight than the still water.
    s.rough=max(s.rough,.26+.11*smoothstep(.08,.58,length(s.slope)+length(wn.xz)));
#endif
    s.colour *= 1. - .30*gI.b*s.wets; s.ao *= 1. - .30*gI.b*s.wets; gAo = s.ao; gLit = s.lit;
    vec3 reliefNormal=vec3(s.slope.x,0.,s.slope.y);
#ifdef GROWTH
    // Match the wall coordinates used for growth and grit in weather.
    vec3 facet=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
    reliefNormal=mix(reliefNormal,(facet.x>facet.z ? vec3(0.,s.slope.y,s.slope.x) : reliefNormal.xzy),1.-smoothstep(.39,.89,min(wn.y,facet.y)));
    reliefNormal-=wn*dot(wn,reliefNormal);
#endif
    diffuseColor.rgb = s.colour; roughnessFactor = clamp(s.rough, .05, 1.); metalnessFactor = s.metal; normal = normalize((viewMatrix*vec4(normalize(wn + reliefNormal), 0.)).xyz); } }`
}

/** Floating point map over a rectangle, filled from four functions. */
export function fieldMap(size, centre, read, step = 0.1, limit = 1024) {
  const W = Math.max(1, Math.min(limit, Math.ceil(size[0] / step))),
    H = Math.max(1, Math.min(limit, Math.ceil(size[1] / step))),
    data = new Float32Array(W * H * 4),
    x0 = centre[0] - size[0] / 2,
    z0 = centre[1] - size[1] / 2
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++)
      data.set(read(x0 + ((i + 0.5) * size[0]) / W, z0 + ((j + 0.5) * size[1]) / H), (j * W + i) * 4)
  const t = new DataTexture(data, W, H, RGBAFormat, FloatType)
  t.minFilter = t.magFilter = LinearFilter
  t.wrapS = t.wrapT = ClampToEdgeWrapping
  t.needsUpdate = true
  const cell = (x, z) =>
    (Math.min(H - 1, Math.max(0, Math.floor(((z - z0) / size[1]) * H))) * W +
      Math.min(W - 1, Math.max(0, Math.floor(((x - x0) / size[0]) * W)))) *
    4
  /** Rewrites one channel, for contacts of models that load later. */
  const fill = (channel, one) => {
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++)
        data[(j * W + i) * 4 + channel] = one(x0 + ((i + 0.5) * size[0]) / W, z0 + ((j + 0.5) * size[1]) / H)
    t.needsUpdate = true
  }
  // Match linear filtering at texel centres, including the clamped outer rim.
  function sample(x, z, c) {
    const a = Math.max(0, Math.min(W - 1, ((x - x0) * W) / size[0] - 0.5)),
      b = Math.max(0, Math.min(H - 1, ((z - z0) * H) / size[1] - 0.5))
    const i = Math.floor(a),
      j = Math.floor(b),
      k = (j * W + i) * 4 + c
    const u = a - i,
      v = b - j,
      right = i + 1 < W ? 4 : 0,
      down = j + 1 < H ? W * 4 : 0
    return (
      (1 - v) * ((1 - u) * data[k] + u * data[k + right]) + v * ((1 - u) * data[k + down] + u * data[k + down + right])
    )
  }
  return { texture: t, fill, sample, get: (x, z, c) => data[cell(x, z) + c] }
}

/** Colour of a planting for the ground below it. See "Planting" in docs/API.md. Returns the texture or null. */
export function coverMap(cover, size, centre, uniforms) {
  if (!cover) {
    uniforms.gCover.value = null
    return null
  }
  const { colour, near, far } = cover,
    out = [0, 0, 0, 0]
  if (typeof colour !== 'function' || !(near >= 0 && far > near))
    throw new TypeError('A cover needs colour(x, z, out), near and far')
  const { texture } = fieldMap(
    size,
    centre,
    (x, z) => {
      out.fill(0)
      colour(x, z, out)
      return out
    },
    0.06,
  )
  uniforms.gCover.value = texture
  uniforms.gCoverRange.value.set(near, far)
  return texture
}

/**
 * Lays surfaces on any mesh by its world position on XZ. Use it for floors that already exist.
 * With size and centre the masks and local fields cover that rectangle, outside it the rim continues.
 */
export function createSurfaceMaterial({
  layers,
  weather,
  caps,
  height = () => 0,
  size,
  centre = [0, 0],
  textures,
  looseness = 0.45,
  damp = 0,
  wear = 0.5,
  dust = 0,
  patches = 0,
  drops = 0,
  contacts = [],
  tracks = null,
  cover = null,
  wetness = 0,
  tint = 0xffffff,
  sun = new Vector3(0.5, 0.6, 0.4),
  quality = 'high',
  upOnly = true,
  imprints = false, soles=false,wheelBeds=false,moulded=false,
  state = false,
  material = new MeshStandardMaterial({ roughness: 1 }),
} = {}) {
  const list = readLayers(layers)
  if (!(quality in LEVELS)) throw new RangeError(`Unknown quality "${quality}"`)
  if (list.some((l) => l.surface.maps) && !textures)
    throw new TypeError('Gravel, cart track and lawn need the result of loadTextures()')
  const varies =
    list.length > 1 || contacts.length || [looseness, damp, wear, dust].some((v) => typeof v === 'function')
  if ((varies || weather || list.some((l) => l.surface.paint)) && !size)
    throw new TypeError('Masks and local fields need size and centre')
  if (tracks && !size) throw new TypeError('Tracks need size and centre')
  const dusty = typeof dust === 'function' || dust > 0,
    isDusty = fn(dust),
    area = size ?? [1, 1],
    isLoose = fn(looseness),
    isDamp = fn(damp),
    isWorn = typeof wear === 'function' ? wear : () => 0.5
  const near = contactField(contacts),
    info = fieldMap(
      area,
      centre,
      (x, z) => [clamp(isLoose(x, z)), clamp(isDamp(x, z)), near(x, z), clamp(isWorn(x, z))],
      // Resolve narrow tyre ribs on wet sediment without increasing every contact atlas.
      size ? (weather?.mud > 0.56 && typeof wear === 'function' ? 0.014 : list[0].surface.fieldStep ?? 0.1) : 1e9,
    )
  const mask =
      list.length > 1 || dusty
        ? fieldMap(
            area,
            centre,
            (x, z) => [...[1, 2, 3].map((i) => (list[i] ? clamp(list[i].mask(x, z)) : 0)), clamp(isDusty(x, z))],
            size ? (list.some((l) => l.mask?.distance) ? 0.025 : 0.1) : 1e9,
          )
        : null,
    noise = noiseTexture(list[0].surface.name === 'campSoil' ? 128 : 256),
    track = tracks ? fieldMap(area, centre, trackField(tracks)) : null
  const uniforms = {
    gTrack: { value: track?.texture ?? null },
    gGravel: { value: textures?.gravel ?? null },
    gGravelN: { value: textures?.gravelNormal ?? null },
    gLawn: { value: textures?.lawn ?? null },
    gNoise: { value: noise },
    gMap: { value: info.texture },
    gMask: { value: mask?.texture ?? null },
    gBox: { value: new Vector4(centre[0] - area[0] / 2, centre[1] - area[1] / 2, area[0], area[1]) },
    gSun: { value: sun.clone().normalize() },
    gTint: { value: new Color(tint) },
    gWet: { value: clamp(wetness) },
    gWearAll: { value: typeof wear === 'number' ? clamp(wear) : 0.5 },
    gStones: { value: 0 },
    gSpill: { value: 0 },
    gPatch: { value: clamp(patches) },
    gDrops: { value: clamp(drops) },
    gCover: { value: null },
    gCoverRange: { value: new Vector2(0, 1) },
    gTime: { value: 0 },
  }
  const grain = mineralMap(false, list[0].surface.name === 'campSoil')
  uniforms.gMineral = { value: grain }
  const bakes = [grain]
  if (list.some(({surface}) => surface.name === 'aggregate' || surface.needs?.includes('aggregate'))) {
    const value = mineralMap(true)
    uniforms.gWashed = { value }
    bakes.push(value)
  }
  list.forEach((l, i) => {
    if (!l.surface.paint) return
    const value = bakeLayer(l, area, centre)
    uniforms['gBake' + i] = { value }
    bakes.push(value)
  })
  let capsMap
  if (caps) {
    const [x, z, w, h] = caps.box
    capsMap = fieldMap([w, h], [x + w / 2, z + h / 2], caps, 0.0015, 1280)
    uniforms.gCaps = { value: capsMap.texture }
    uniforms.gCapBox = { value: new Vector4(...caps.box) }
  }
  // Sample the drainage catchment once. Adjacent climate samples reuse the
  // same elevations for slope and basin tests instead of re-evaluating the terrain.
  const catchment =
    weather && area[0] * area[1] > 36 && fieldMap(area, centre, (x, z) => [height(x, z), 0, 0, 0], 0.052)
  const elevation = catchment ? (x, z) => catchment.sample(x, z, 0) : height
  const climate =
    weather && fieldMap(area, centre, weatherField(weather, info, wear, elevation, area, centre), 0.035, 256)
  if (catchment) catchment.texture.dispose()
  function substrateDepth(x, z) {
    let remaining = 1,
      depth = 0
    for (let i = list.length - 1; i >= 0 && remaining > 0; i--) {
      const l = list[i],
        weight = remaining * (i ? mask.sample(x, z, i - 1) : 1)
      if (weight) {
        const atlas = uniforms['gBake' + i]?.value.image
        if (atlas && !l.surface.coverage) {
          const u = Math.min(atlas.width - 1, Math.floor(((x - centre[0]) / area[0] + 0.5) * atlas.width))
          const v = Math.min(atlas.height - 1, Math.floor(((z - centre[1]) / area[1] + 0.5) * atlas.height))
          depth -= (weight * atlas.data[4 * (v * atlas.width + u) + 3] * l.surface.relief * l.scale) / 255
        } else depth += weight * l.surface.depth(...toLayer(l, x, z)) * l.scale
      }
      remaining -= weight
    }
    return depth
  }
  // Exclude turf before generating both the cushion height and its shoots.
  const hasTurf = list.some((l) => l.surface.step.kind === 'grass')
  function substrate(x, z) {
    let left = 1,
      share = 0
    for (let i = list.length - 1; i >= 0 && left > 0; i--) {
      const l = list[i],
        weight = left * (i ? mask.sample(x, z, i - 1) : 1)
      if (l.surface.step.kind === 'grass') share += weight
      left -= weight
    }
    return Math.max(0, 1 - 2 * share)
  }
  const deposit =
    weather &&
    fieldMap(
      area,
      centre,
      accumulation(
        weather,
        climate,
        substrateDepth,
        hasTurf ? substrate : null,
        list.length === 1 && list[0].surface.name === 'volcanic',
        list.length === 1 && list[0].surface.name === 'pebbles',
        list.length === 1 && list[0].surface.name === 'wildCobbles' && weather.mud > 0.56,
        list.length === 1 && list[0].surface.name === 'aggregate',
        list.length === 1 && list[0].surface.name === 'forestFloor',
        list.length === 1 && list[0].surface.name === 'schist',
      ),
      0.008,
      640,
    )
  if (weather?.litter) {
    const mix = weather.litterMix
    const value = needleMap(mix && mix[3] > mix[0])
    uniforms.gNeedles = { value }
    bakes.push(value)
  }
  const thatch = imprints?.meadow && list.some(l => l.surface.winterGrass)
  if (thatch) {
    const value = needleMap()
    uniforms.gThatch = { value }
    bakes.push(value)
  }
  if (weather) {
    uniforms.gDeposit = { value: deposit.texture }
    uniforms.gWeather = { value: climate.texture }
    const controls = (...keys) => ({ value: new Vector4(...keys.map((k) => clamp(weather[k] ?? 0)), 0) })
    uniforms.gGrowth = controls('moss', 'algae', 'puddles')
    uniforms.gGrowth.value.w = +(list.length === 1 && list[0].surface.name === 'volcanic')
    uniforms.gCold = controls('frost', 'ice', 'snow')
    uniforms.gWash = controls('soil', 'sand', 'mud')
  }
  let level = quality,
    covered = null
  const single = list.length === 1 ? list[0].surface.name : null
  const defines = [
    moulded && 'MOULDED_TREAD',
    thatch && 'THATCH',
    list[0].surface.name === 'leafMud' && 'LEAF_MUD',
    ...growthDefines(weather?.growth, single),
    imprints && 'IMPRINTS', list[0].surface.name==='campSoil' && 'CAMP_SOIL', imprints?.meadow && 'IMPRINT_MEADOW', soles && 'SOLES',wheelBeds && 'WHEEL_BEDS',
    single === 'pebbles' && 'RIVERBED',
    single === 'wildCobbles' && weather?.mud > 0.56 && 'PACKED_GRIT',
    single === 'forestFloor' && 'FOREST_BED',
    single === 'gravel' && caps && 'ROOT_GRAVEL',
    single === 'volcanic' && weather && 'HEATH',
    list.some((l) => l.surface.name === 'forestTrack') && 'TRACKBED',
    list.some((l) => l.surface.step.kind === 'grass') && 'GRASS_MARGIN',
  ]
    .filter(Boolean)
    .map((name) => '\n#define ' + name + '\n')
    .join('')
  const body = (thatch ? 'uniform sampler2D gThatch;\n' : '') + chunk(list),
    code = main(list, state, upOnly, dusty, !!track, weather, caps)
  material.customProgramCacheKey = () =>
    `grounds-surfaces-${defines}-${level}-${state}-${!!covered}-${!!weather?.litter}-${code}`
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${state ? 'attribute vec4 groundState;' : ''} varying vec4 gState; varying vec3 gWp;`,
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ngState = ' + (state ? 'groundState' : 'vec4(0.)') + ';',
      )
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n{ vec4 q = vec4(transformed, 1.);\n#ifdef USE_BATCHING\n q = batchingMatrix*q;\n#endif\n#ifdef USE_INSTANCING\n q = instanceMatrix*q;\n#endif\n gWp = (modelMatrix*q).xyz; }',
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n#define LEVEL ${LEVELS[level]}\n#define RELIEF ${RELIEF[level]}\n${covered ? '#define COVER\n' : ''}${track ? '#define TRACKS\n' : ''}${defines} ${INPUT_GLSL} ${mineralGLSL} uniform sampler2D gWheelBed,gImprint,gSolePages,gSoles; uniform sampler2D gMask, gCaps; uniform vec4 gCapBox; uniform float gWearAll, gDrops;\n${TRACK_GLSL}${weather?.litter ? '\n#define NEEDLES\n' : ''}${weather ? weatherGLSL : ''}${body}`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + code)
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= gAo; reflectedLight.indirectSpecular *= gAo; reflectedLight.directDiffuse *= gLit; reflectedLight.directSpecular *= gLit;',
      )
  }
  const setCover = (value) => {
    if (value && !size) throw new TypeError('A cover needs size and centre')
    covered?.dispose()
    covered = coverMap(value, area, centre, uniforms)
    material.needsUpdate = true
  }
  if (cover) setCover(cover)
  return {
    material,
    uniforms,
    layers: list,
    info,
    mask,
    track,
    climate,
    deposit,
    setCover,
    /** Replaces the contacts, for example when a model has loaded. */
    setContacts(list) {
      if (!size) throw new TypeError('Contacts need size and centre')
      info.fill(2, contactField(list))
    },
    get quality() {
      return level
    },
    setQuality(name) {
      if (!(name in LEVELS)) throw new RangeError(`Unknown quality "${name}"`)
      if (name !== level) {
        level = name
        material.needsUpdate = true
      }
    },
    setWetness(v) {
      uniforms.gWet.value = clamp(v)
    },
    setWear(v) {
      uniforms.gWearAll.value = clamp(v)
    },
    setSun(d) {
      uniforms.gSun.value.copy(d).normalize()
    },
    dispose() {
      for (const t of bakes) t.dispose()
      capsMap?.texture.dispose()
      deposit?.texture.dispose()
      climate?.texture.dispose()
      material.dispose()
      info.texture.dispose()
      mask?.texture.dispose()
      track?.texture.dispose()
      covered?.dispose()
      noise.dispose()
    },
  }
}
