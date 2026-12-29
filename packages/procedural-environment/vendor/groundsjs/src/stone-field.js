// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { seamGrowth } from './stone-seams.js'
import { socketShadows } from './stone-sockets.js'
import { catchRain } from './stone-water.js'
import { hollows, settlement, traffic, kerbHeight } from './stone-grade.js'
import { trappedChips, windrows } from './stone-debris.js'
import { stoneFooting } from './stone-footing.js'
import { courses, segments, rectangle, reclaimed, carriageway, footway } from './stone-layouts.js'
import { BoxGeometry, InstancedMesh, Matrix4, BufferGeometry, BufferAttribute, Mesh, Color } from 'three'
import { createSurfaces } from './surfaces.js'
import { createPavingMaterial } from './paving.js'
import { hash4 } from './hash.js'
import { smooth, swellNoise as noise } from './surfaces/base.js'

const bed = {
  name: 'jointBed',
  title: 'Sett bedding',
  family: 'paved',
  step: { kind: 'stone', material: 'stone', hard: true },
  depth: () => 0,
  glsl: `void jointBedSurface(vec2 p,inout Surface s){
    vec3 n=gTex(p*0.32,0.32), g=gTex(p*6.,6.);
    s.colour=mix(vec3(0.079,0.058,0.043),vec3(0.078,0.073,0.031),smoothstep(0.53,0.69,n.r+0.27*(g.b-0.5)))*(0.4+g.r);
    vec4 sand=textureGrad(gMineral,p*4.,gDx*4.,gDy*4.);
    s.colour*=0.65+1.25*sand.r;
    s.colour+=vec3(0.21,0.17,0.12)*smoothstep(0.64,0.83,sand.r);
    s.ao=0.89; s.rough=0.95; s.slope=(g.gb-0.5)*0.8;
  }`
}

// Intersect a convex stone with a half plane, keeping the inside edge.
function clip(poly, a, b, d) {
  const out = []
  let prev = poly.at(-1)
  for (const p of poly) {
    const u = a * prev[0] + b * prev[1] - d,
      v = a * p[0] + b * p[1] - d
    if ((u > 0) !== (v > 0)) out.push([prev[0] + (p[0] - prev[0]) * u / (u - v), prev[1] + (p[1] - prev[1]) * u / (u -
      v)])
    if (v <= 0) out.push(p)
    prev = p
  }
  return out
}

function field(w, h, lay, split, guide, flush) {
  const pitch = split ? .157 : .158,
    nx = Math.ceil(w / pitch) + 3,
    nz = Math.ceil(h / pitch) + 3
  const sites = []
  for (let i = -nx; i <= nx; i++) {
    const row = []
    for (let j = -nz; j <= nz; j++) {
      const [u, v] = hash4(i, j, 712)
      row.push([(i + 0.92 * u) * pitch, (j + 0.92 * v) * pitch])
    }
    sites.push(row)
  }
  // Keep the full two-site halo for the Voronoi search, but submit
  // compact patches instead of strips with field-wide bounding spheres.
  const cells=split ? 30 : 36
  for(let x0=2;x0<2*nx-1;x0+=cells) for(let z0=2;z0<2*nz-1;z0+=cells) {
    const endX=Math.min(2*nx-1,x0+cells), endZ=Math.min(2*nz-1,z0+cells)
    for(let i=x0;i<endX;i++) for(let j=z0;j<endZ;j++) {
      const [x, z] = sites[i][j], r = 1.4 * pitch
      // Build independent half-fields. Sites across the header cannot
      // claim a slice of the opposite bank when their bisectors are cut.
      const divider=nx-4, left=i<divider
      let poly = [
        [x - r, z - r],
        [x + r, z - r],
        [x + r, z + r],
        [x - r, z + r]
      ]
      for (let a = i - 2; a <= i + 2; a++)
        for (let b = j - 2; b <= j + 2; b++) {
          if (a === i && b === j) continue
          if (guide && (a<divider)!==left) continue
          const [u, v] = sites[a][b], dx = u - x, dz = v - z
          if (dx * dx + dz * dz < 4 * pitch * pitch) poly = clip(poly, dx, dz, (u * u + v * v - x * x - z * z) * 0.5)
        }
      if (guide && Math.abs(x+4*pitch)<.43)
        poly=clip(poly,left ? 1 : -1,0,(left ? -4 : 4)*pitch)
      // Redistribute the shared vertices in bands of coarse and fine
      // material before cutting the guide course. No independent scaling.
      if (!split) for (const p of poly) {
        const [u,v] = p
        p[0] += .148*(noise(1.9*u,1.53*v,668)-.5)
        p[1] += .151*(noise(1.24*u,1.85*v,294)-.5)
        if (guide) {
          const d=u+4*pitch
          const bank=1-smooth(.03,.81,Math.abs(d))
          const edge=left ? -.65 : -.51
          // Grade the immediate shoulder into smaller cobbles. Keep
          // the header boundary fixed and spread the displaced width.
          p[0]=p[0]*(1-bank)+bank*(edge+d*(.49+.32*smooth(.06,.68,Math.abs(d))))
          p[1]+=.024*bank*Math.sin(11*v)
        }
      }
      // Stretch the whole tessellation in irregular patches. Applying
      // the same transform to shared endpoints keeps fracture lips paired.
      if (split) for (const p of poly) {
        const [u,v]=p
        p[0]=u+.16*(noise(.9*u,3.8*v,908)-.5)
        p[1]=v+.119*(noise(1.7*u,2.4*v,372)-.5)
      }
      if (split && poly.length >= 4 && hash4(i-nx, j-nz, 721)[0] < 0.76) {
        // Cut the tile across two sides at arbitrary distances from the
        // corners. Measure the cut along its normal to keep both pieces.
        const [angle,bias,second]=hash4(i-nx,j-nz,890)
        const a=Math.cos(angle*Math.PI), b=Math.sin(angle*Math.PI)
        let lo=Infinity, hi=-Infinity
        for(const [u,v] of poly) {
          const t=a*u+b*v
          lo=Math.min(lo,t)
          hi=Math.max(hi,t)
        }
        const d=lo+(.22+.56*bias)*(hi-lo)
        const offcut=clip(poly,a,b,d)
        const body=clip(poly,-a,-b,-d)
        lay(offcut)
        if(second<.34 && body.length>4) {
          let mid=0
          for(const [u,v] of body) mid+=a*v-b*u
          mid/=body.length
          const tip=clip(body,-b,a,mid)
          const heel=clip(body,b,-a,-mid)
          lay(tip)
          lay(heel)
        } else lay(body)
      } else lay(poly)
    }
    flush()
  }
  if (guide) {
    const joint=j=>j*.148+.057*(hash4(j,1,833)[0]-.5)
    for (let j = Math.floor(-h/.148)-1; j<=Math.ceil(h/.148); j++) {
      const z=joint(j), end=joint(j+1)
      lay([[-.65,z],[-.51,z],[-.51,end],[-.65,end]])
    }
  }
}

// A fan grows between the two circles in the preceding rank.
// Their centres are one radius away, so the limiting angle follows
// from the cosine rule. End stones meet at the bisector of adjacent fans.
function fans(w, h, lay) {
  const R = 1.07,
    step = R / Math.SQRT2
  const radius = k => k === 8 ? R * Math.sqrt(2 - Math.SQRT2) : k * R / 11
  const angle = r => Math.min(Math.PI / 4 + Math.asin(0.5 * r / R), Math.asin(Math.min(1, step / r)))
  // Only the cut count changes across fans. Cache local vertices before
  // applying the site-specific movement, settlement and damage.
  const rings = Array.from({ length: 11 }, (_, k) => {
    const a = radius(k), b = radius(k + 1), mid = angle((a + b) / 2)
    const length = (a + b) * mid / 0.108
    const base = Math.max(1, Math.floor(length))
    function cut(n) {
      function point(r, t) {
        const phi = t * (Math.abs(t) > 0.999 ? angle(r) : mid * 0.6 + angle(r) * 0.4)
        return [r * Math.sin(phi), r * Math.cos(phi)]
      }
      if (!k) return [[[0, 0], point(b, 1), point(b, 0), point(b, -1)]]
      return Array.from({ length: n }, (_, l) => {
        const u = 2 * l / n - 1, v = 2 * (l + 1) / n - 1
        return [point(a, u), point(a, v), point(b, v), point(b, u)]
      })
    }
    return { short: cut(base), long: cut(base + 1), fraction: length - base }
  })
  for (let j = Math.floor(-h / step) - 2; j <= h / step; j++) {
    const z = j * step
    for (let i = Math.floor(-w / (2 * step)) - 1; i <= w / (2 * step) + 1; i++) {
      const x = (2 * i + j % 2) * step
      for (let k = 0; k < rings.length; k++) {
        const ring = rings[k]
        const cuts = hash4(i,j,k)[0] + ring.fraction >= 1 ? ring.long : ring.short
        // Slide shared cuts along the ring. Leave both springers fixed
        // so the adjoining fan can still meet them at the bisector.
        const shifts=[0]
        for (let l=1;l<cuts.length;l++)
          shifts.push(.039*(hash4(i*37+l,j,k+821)[0]-.5))
        shifts.push(0)
        for(let l=0;l<cuts.length;l++) {
          lay(cuts[l].map(([u,v],corner)=>{
            const shift=shifts[l+(corner===1 || corner===2 ? 1 : 0)]
            const a=shift/Math.max(.09,Math.hypot(u,v))
            return [x+u*Math.cos(a)+v*Math.sin(a),z+v*Math.cos(a)-u*Math.sin(a)]
          }))
        }
      }
    }
  }
}

export function createStoneField({ pattern = 'fan', size = [10, 10], quality = 'high', ...options } = {}) {
  if (!['rows', 'walk', 'yellow', 'river', 'lanes', 'fan', 'segment', 'crazy'].includes(pattern)) throw new RangeError(
    'Unknown laying pattern')
  const w = size[0] / 2,
    h = size[1] / 2
  const crazy = pattern === 'crazy'
  const walk=pattern==='walk'
  const grate = pattern === 'walk' && w > 1.3 && h > 1.2
  const bend = z => pattern === 'walk' ? 0.34 * Math.sin(Math.max(-1.57, Math.min(1.57, z * 0.62))) : 0
  const inlet = (x, z) => grate ? 1 - smooth(0.0, 0.11, Math.max(Math.abs(x + 0.98) - 0.21, Math.abs(z + 0.7) - 0.26)) :
    0
  const framed = pattern === 'fan' || pattern === 'segment'
  const levels=framed ? new Float32Array(hollows.length*5) : null
  const old = pattern === 'rows' || pattern === 'yellow'
  const yellow = pattern === 'yellow'
  const gutter=yellow ? .26 : Infinity
  const sill=gutter+.145
  const river = pattern === 'river' || pattern === 'lanes'
  function rut(x,z) {
    if (pattern !== 'lanes') return 0
    if (Math.abs(x)>1.65) return 0
    // Repeated passes share the same drift but do not follow the same
    // track exactly. Runoff across the route exposes patches of stone.
    const centre=.43*(noise(z*.39,1,345)-.5)+.086*(noise(z*1.41,1,342)-.5)
    const wheel=Math.abs(x+centre)-.71
    const load=noise(x*1.1,z*.64,52)
    const wander=.18*(noise(z*.59,1,343)-.5)
    const runoff=smooth(.41,.72,noise(2.4*x+.67*z,1.81*z,382))
    const main=1-smooth(.045,.273+.24*load,Math.abs(wheel))
    const drift=1-smooth(.02,.24,Math.abs(wheel+.15+wander))
    return Math.min(1,Math.max(main,.71*drift)*(.51+.64*load)*(.99-.72*runoff))
  }
  const surface = {
    ...bed,
    name: pattern,
    shader: 'jointBed',
    swell: (x, z) => (framed ? settlement(x,z) : yellow ? .085*smooth(sill+.04,sill+.21,x) :
      walk ? .084*smooth(4.67,4.84,Math.abs(x-bend(z))) : 0) + 0.013 * (noise(x * 1.6, z * 1.6, 213) - 0.5) - 0.036 * rut(x, z)
  }
  if (framed) surface.glsl = bed.glsl.replace('s.ao=0.89;', `
    float margin=abs(abs(p.x)-1.51);
    float catchment=1.-smoothstep(.085,.44,margin+.17*(n.r-.5));
    float load=smoothstep(.43,.64,n.b+.39*(g.r-.5));
    s.colour=mix(s.colour,vec3(.113,.071,.036)*(.35+1.24*sand.r),catchment*load);
    s.ao=.74+.17*load;
  `)
  if (pattern === 'rows') surface.glsl = bed.glsl.replace('s.ao=0.89;', `
    float mat=smoothstep(.33,.55,n.g+.24*(g.b-.5));
    s.colour=mix(s.colour,vec3(.18,.22,.043)*(.25+1.6*sand.r),mat);
    s.ao=.83;
  `)
  if (grate) surface.glsl = bed.glsl.replace('s.ao=0.89;', `
    vec2 opening=abs(p-vec2(-0.98+0.34*sin(p.y*0.62),-0.7));
    float well=1.-smoothstep(-0.012,0.013,max(opening.x-0.21,opening.y-0.26));
    s.colour*=1.-0.974*well;
    s.ao=0.89-0.66*well;
  `)
  const shadows = (river || pattern==='rows') && quality==='high' ? socketShadows(w,h) : null
  if (shadows && pattern==='rows') {
    surface.glsl='uniform sampler2D gSockets;\n'+surface.glsl.replace('s.ao=.83;',`
      float shade=textureGrad(gSockets,(p-gBox.xy)/gBox.zw,gDx/gBox.zw,gDy/gBox.zw).r;
      float bud=smoothstep(.47,.67,.67*sand.r+.33*g.b)*mat;
      s.colour=mix(s.colour,vec3(.243,.256,.068)*(.63+g.r),bud);
      s.ao=.88-.54*shade+.1*bud;
      s.slope+=.56*bud*(sand.gb-.5);
    `)
  } else if (shadows) surface.glsl = 'uniform sampler2D gSockets;\n'+bed.glsl.replace('s.ao=0.89;',`
    float shelter=textureGrad(gSockets,(p-gBox.xy)/gBox.zw,gDx/gBox.zw,gDy/gBox.zw).r;
    s.ao=.91-.64*shelter;
    s.colour*=1.-.31*shelter;
    ${pattern==='lanes' ? `
    // Fine gravel sits proud of the compacted clay in the open sockets.
    float clast=smoothstep(.55,.69,.66*sand.r+.34*g.b);
    vec3 fill=mix(vec3(.156,.102,.064),vec3(.385,.31,.234),clast);
    s.colour=mix(s.colour,fill*(.14+1.63*sand.r),.79*(1.-shelter));
    s.slope+=.49*clast*(sand.gb-.5);
    ` : ''}
  `)
  if (crazy) surface.glsl = bed.glsl.replace('s.ao=0.89;', 's.colour=vec3(0.39,0.322,0.24)*(0.8+0.4*g.r); s.ao=0.97;')
  const ground = createSurfaces({ ...options, quality, size, layers: [{ surface }] })
  if (shadows) ground.uniforms.gSockets={value:shadows.texture}
  const material = createPavingMaterial(),
    colour = new Color()
  const compile = material.onBeforeCompile
  material.onBeforeCompile = shader => {
    compile(shader)
    if (framed || river || yellow) {
      shader.vertexShader = 'attribute float wearMask; varying float vLoss;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoss=wearMask;')
      shader.fragmentShader = 'varying float vLoss;\n' + shader.fragmentShader
    }
    if (framed) {
      shader.uniforms.basins={value:levels.subarray(0,hollows.length*4)}
      shader.uniforms.waterline={value:levels.subarray(hollows.length*4)}
      shader.fragmentShader=`uniform vec4 basins[${hollows.length}];
        uniform float waterline[${hollows.length}];
        `+shader.fragmentShader
    }
    shader.uniforms.crystals = ground.uniforms.gMineral
    shader.uniforms.rain = ground.uniforms.gWet
    shader.uniforms.bedMap = ground.uniforms.gMap
    shader.uniforms.extent = ground.uniforms.gBox
    shader.uniforms.polish = ground.uniforms.gWearAll
    shader.fragmentShader = 'uniform sampler2D crystals, bedMap; uniform vec4 extent; uniform float rain,polish;\n' +
      shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec4 state=texture2D(bedMap,(vPave.xz-extent.xy)/extent.zw);
        float moisture=clamp(rain+state.g,0.,1.);
        diffuseColor.rgb*=1.-0.7*state.b;
        vec4 grit=texture2D(crystals,(pq+vPave.y*vec2(0.45,-1.7))*6.2);
        vec4 quartz=texture2D(crystals,mat2(0.8,0.6,-0.6,0.8)*pq*1.95);
        ${river ? `
        // Project grit onto the two upright planes as the shoulder turns
        // away from the crown. Use interpolated slopes before normal detail.
        vec3 facet=normalize(vNormal)*mat3(viewMatrix);
        vec3 axis=facet*facet;
        axis/=max(1.e-22,axis.x+axis.y+axis.z);
        vec2 cap=vPave.xz;
        grit=axis.x*texture2D(crystals,vPave.zy*6.2)
          +axis.y*texture2D(crystals,cap*6.2)
          +axis.z*texture2D(crystals,vPave.xy*6.2);
        quartz=axis.x*texture2D(crystals,vPave.zy*1.95)
          +axis.y*texture2D(crystals,cap*1.95)
          +axis.z*texture2D(crystals,vPave.xy*1.95);
        ` : ''}
        diffuseColor.rgb*=max(0.15,1.+1.53*(grit.r-0.5)+0.95*(quartz.r-0.5))*(1.-0.42*moisture);
        ${crazy ? `
        // Blue glazed pottery and iron-red shards retain their skin.
        // On the sawn fragments, broken crystals interrupt the polish.
        float glaze=smoothstep(.04,.12,vColor.b-vColor.r)+
          smoothstep(.095,.16,vColor.r-vColor.g)*(1.-smoothstep(.19,.28,vColor.g));
        vec4 sand=texture2D(crystals,pq*13.9);
        float mica=smoothstep(.57,.69,.66*quartz.r+.34*sand.r);
        float feldspar=1.-smoothstep(.32,.43,.69*grit.r+.31*sand.r);
        vec3 clay=vColor.rgb*(.82+.37*pa.g+.26*(sand.r-.5))*(1.-.39*moisture);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.69,.64,.59),feldspar*.71);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.057,.048,.045),mica*.89);
        diffuseColor.rgb=mix(diffuseColor.rgb,clay,.74*glaze);
        paveRough=mix(.56-.23*feldspar+.12*mica,.29+.17*pb.r,glaze);
        ` : ''}
        float wash=smoothstep(0.57,0.8,pa.g*0.55+pb.g*0.45+0.13*(quartz.r-0.5));
        diffuseColor.rgb*=0.74+0.53*pa.r;
        diffuseColor.rgb*=mix(vec3(1.),vec3(0.55,0.53,0.42),wash);
        ${river ? `
        float crust=smoothstep(0.35,0.68,vLoss+(quartz.r-0.5)*0.63+(grit.r-0.5)*0.52);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.099,0.067,0.041)*(0.35+grit.r+0.51*pb.r),crust);
        ` : ''}
        ${pattern==='yellow' ? `
        // A roller touches the crown first. Its broken print retains
        // small islands in the grain between larger delaminated flakes.
        float laneX=vPave.x+.009*sin(2.*vPave.z);
        vec2 stroke=vec2(laneX, vPave.z);
        vec4 adhesion=texture2D(crystals,stroke*vec2(4.7,1.3));
        float band=abs(abs(laneX)-.125)+.013*(quartz.b-.5)+.014*(adhesion.r-.5);
        float aaBand=max(.0004,.63*fwidth(band));
        float mask=1.-smoothstep(.046-aaBand,.046+aaBand,band);
        float abrasion=smoothstep(.018,.049,band);
        float peel=.23*grit.r+.19*pb.r+.28*pc.b+.30*adhesion.g-.42*vLoss;
        float skin=smoothstep(.319,.405,peel-.102*abrasion);
        float film=mask*skin*smoothstep(.08,.22,vColor.r);
        vec3 ochre=mix(vec3(.69,.388,.058),vec3(.99,.835,.319),.26+.73*adhesion.r);
        diffuseColor.rgb=mix(diffuseColor.rgb,ochre*(.62+.69*grit.r),film*.94);
        paveRough=mix(paveRough,.58,film);
        ` : ''}
        ${framed ? `
        // Compare each fragment with the same horizontal plane that
        // clips the stone. Capillary wetting stops above the waterline.
        float soak=0.;
        for(int i=0;i<${hollows.length};i++){
          vec4 basin=basins[i];
          vec2 d=(vPave.xz-basin.xy)*vec2(1.,basin.z);
          float dh=vPave.y-waterline[i]+.006*(pb.r-.5)+.003*(grit.b-.5);
          float wetEdge=1.-smoothstep(.004,.016,dh);
          soak=max(soak,wetEdge*(1.-smoothstep(.55,1.,dot(d,d)/max(.001,basin.w*basin.w)))*step(.01,basin.w));
        }
        soak*=smoothstep(0.,.09,rain);
        diffuseColor.rgb*=1.-.67*soak;
        paveRough=mix(paveRough,.24,soak);
        float margin=abs(abs(vPave.x)-1.51);
        float catchment=1.-smoothstep(.09,.54,margin+.23*(pa.r-.5));
        float low=1.-smoothstep(-.02,.022,vPave.y);
        float bank=clamp(.65*catchment+.73*low,0.,1.);
        float clay=smoothstep(.655,.793,.39*pa.g+.35*pb.r+.28*pc.r+.24*bank+.22*(grit.r-.5)+.14*(quartz.b-.5)-.33*vLoss);
        vec3 fines=vec3(.139,.086,.051)*(.29+1.36*grit.r)*(.98-.54*moisture);
        diffuseColor.rgb=mix(diffuseColor.rgb,fines,clay*bank*(1.-.38*smoothstep(.14,.37,vColor.r)));
        diffuseColor.rgb*=1.-.28*bank*moisture;
        paveRough=mix(paveRough,.88,clay);
        float tread=smoothstep(.15,.83,vLoss+.18*(pb.g-.5));
        diffuseColor.rgb*=1.-.39*tread;
        // Subpixel mineral normals scatter a polished highlight. Reserve
        // mirror sharpness for the water itself, including in wheel tracks.
        float scatter=length(fwidth(grit.gb));
        paveRough=mix(paveRough,.58+.14*scatter,tread);
        // Bush-hammered flags scatter the grazing sun. Retain the
        // polished reflection only on the roadway and its wet channels.
        float footway=smoothstep(4.58,4.76,abs(vPave.x-.036*sin(.49*vPave.z)));
        float pick=smoothstep(.45,.7,grit.r+.23*(quartz.b-.5));
        diffuseColor.rgb*=1.-footway*(.24+.19*pick);
        paveRough=mix(paveRough,.86+.11*pick,footway);
        ` : ''}
        paveRough=max(0.2,paveRough-0.48*moisture-0.24*polish*state.a);
        ${framed ? 'paveRough=max(paveRough,.43+.12*scatter-.18*soak);' : ''}
      `)
      .replace('normal = normalize(normal + mat3(viewMatrix)',
        'normal = normalize(normal + mat3(viewMatrix)*vec3(grit.g-0.5,0.,grit.b-0.5)*0.57 + mat3(viewMatrix)')
  }
  material.customProgramCacheKey = () => 'laid-granite-' + pattern
  // Keep each batch below 65536 vertices for 16-bit indices.
  const pos = new Float32Array(186000),
    normals = new Int8Array(pos.length),
    rgb = new Uint8Array(pos.length),
    wearMask = framed || river || yellow ? new Uint8Array(pos.length / 3) : null,
    idx = new Uint16Array(310000)
  let count = 0,
    used = 0
  let seams=pattern==='rows' && quality==='high' ? [] : null
  const seamPatches=[]
  const parts = []
  const bedHeight = ground.at
  const drainY = grate ? bedHeight(-0.98 + bend(-0.7), -0.7) + 0.0125 : null
  const indexStone = stoneFooting(ground, parts, w, h, drainY)

  function flush() {
    if (!used) return
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(pos.slice(0, count), 3))
    geo.setAttribute('color', new BufferAttribute(rgb.slice(0, count), 3, true))
    if (wearMask) geo.setAttribute('wearMask', new BufferAttribute(wearMask.slice(0, count / 3), 1, true))
    geo.setIndex(new BufferAttribute(idx.slice(0, used), 1))
    geo.setAttribute('normal', new BufferAttribute(normals.slice(0, count), 3, true))
    const mesh = new Mesh(geo, material)
    mesh.castShadow = mesh.receiveShadow = true
    ground.group.add(mesh)
    parts.push(geo)
    // Keep roots with their host stones. Delay the height queries
    // until the adjacent patch is in the footing index as well.
    if(seams?.length){
      seamPatches.push(seams)
      seams=[]
    }
    used = count = 0
  }

  function lay(poly, flag = false) {
    // Split only blocks that straddle the frame. Each offcut keeps a bevel.
    if (grate && poly.some(p => p[0] > -1.19) && poly.some(p => p[0] < -0.77) &&
      poly.some(p => p[1] > -0.96) && poly.some(p => p[1] < -0.44)) {
      let inner = poly
      for (const [a, b, d] of [
          [1, 0, -0.77],
          [-1, 0, 1.19],
          [0, 1, -0.44],
          [0, -1, 0.96]
        ]) {
        const offcut = clip(inner, -a, -b, -d)
        if (offcut.length >= 3) build(offcut, flag)
        inner = clip(inner, a, b, d)
      }
    } else build(poly, flag)
  }

  function build(poly, flag) {
    if (grate) poly = poly.map(p => p.slice())
    for (const point of poly) {
      const [x, z] = point
      // Long kerbs cannot follow high frequency movement between their
      // endpoints. Fade the short-wave component on both sides of the cut.
      const border = framed ? smooth(0,0.12,Math.abs(Math.abs(x)-1.515)-0.095) : 1
      const threshold = pattern === 'segment' ? smooth(0,0.11,Math.abs(z+0.58)-0.115) : 1
      const warp = (walk && (Math.abs(x)>=1.24 || Math.abs(Math.abs(x)-.68)<.00001)) || x>=gutter || (framed && Math.abs(x)>=4.62) ? 0 : (1 - inlet(x, z)) * border * threshold
      if (framed) point[0] += 0.036*Math.sin(z*0.49)
      point[0] += bend(z) + warp * (0.016 * Math.sin(3 * z + x) + 0.003 * Math.sin(21 * z + 5 * x))
      point[1] += warp * (0.019 * Math.sin(3 * x - z) + 0.004 * Math.cos(23 * x + z))
    }
    if (poly.some(([x, z]) => Math.abs(x) > w || Math.abs(z) > h)) {
      poly = clip(clip(clip(clip(poly, 1, 0, w), -1, 0, w), 0, 1, h), 0, -1, h)
    }
    if (seams && poly.length>=3) {
      // Record one long edge and the return. Shift the colony along
      // the actual joint, letting it spread around the sheltered corner.
      for(let k=0;k<2;k++){
        const [a,b]=poly[k], [c,d]=poly[k+1]
        const cover=noise(.86*(a+c),1.175*(b+d),909)
        if(cover<.55) continue
        const dx=c-a,dz=d-b
        const t=.5+.24*Math.sin(19*a+43*d)
        seams.push(a+dx*t,b+dz*t,dx,dz)
      }
    }
    if (poly.length && quality === "high" && !crazy) {
      const corners = []
      for (let i = 0; i < poly.length; i++) {
        const [u, v] = poly[i]
        for (const offset of [poly.length - 1, 1]) {
          const [a, b] = poly[(i + offset) % poly.length]
          const f = (flag ? 0.017 : river ? 0.202 : old ? 0.119 : framed && Math.abs(u)<1.42 ? .126 : 0.065) * (1 + Math.sin(u * 98 + offset + v * 78) * 0.73)
          corners.push([u + (a - u) * f, v + (b - v) * f])
        }
      }
      // Water rounds projecting points faster than broad faces. Pull
      // the cut vertices inward along the bisector of their neighbours.
      if (river) {
        const last=corners.length-1
        let prev=corners[last], first=corners[0]
        for (let i=0;i<=last;i++) {
          const p=corners[i], next=i===last ? first : corners[i+1]
          corners[i]=[.64*p[0]+.18*(prev[0]+next[0]),.64*p[1]+.18*(prev[1]+next[1])]
          prev=p
        }
      }
      poly = corners
    }
    const n = poly.length
    if (n < 3) return
    let x = 0,
      z = 0
    for (const p of poly) {
      x += p[0] / n
      z += p[1] / n
    }
    const [tone, lift, tx, tz] = hash4(Math.round(x * 1000), Math.round(z * 1000), 773)
    const polish = framed ? traffic(x,z) : 0
    const verge = framed && flag && Math.abs(x)>4.55
    const inner = framed && flag && !verge
    const raised=flag && (yellow || (walk && Math.abs(x)>4))
    let floor = raised ? .096 : verge ? kerbHeight(z) : bedHeight(x, z)
    // A broad flag rests on the highest bearing point along its rim.
    if (walk && flag && !raised) {
      for (const [u,v] of poly) floor=Math.max(floor,bedHeight(u,v))
    }
    // Estimate a support plane across the stone. A single tilted crown
    // bridges the fine noise in the bed, including over a hollow.
    const slopeX = framed && !verge && Math.abs(x)<4.53 ? (settlement(x+0.048,z)-settlement(x-0.048,z))/0.096 : 0
    const slopeZ = verge ? (kerbHeight(z+.2)-kerbHeight(z-.2))/.4 :
      framed && Math.abs(x)<4.53 ? (settlement(x,z+0.048)-settlement(x,z-0.048))/0.096 : 0
    const line = pattern === 'river' && Math.abs(x+0.58)<0.069
    // Field cobbles sit on edge. Keep a flatter guide course.
    const pebble = river && !line
    const wear=pattern==='lanes' ? rut(x,z) : 0
    const compression=pattern==='lanes' ? smooth(.07,.82,wear*(.55+.72*tx)) : 0
    // Clipped pebbles cannot project further than the width supported
    // by their bed. Estimate a hydraulic radius from area and perimeter.
    let support=1
    if (pebble && Math.abs(x+.58)<.45) {
      let area2=0, perimeter=0
      for(let i=0;i<n;i++) {
        const a=poly[i], b=poly[(i+1)%n]
        area2+=a[0]*b[1]-b[0]*a[1]
        perimeter+=Math.hypot(a[0]-b[0],a[1]-b[1])
      }
      support=smooth(.009,.058,Math.abs(area2)/Math.max(.00001,perimeter))
    }
    const rise = pebble ? support*(.006+.018*lift+.005*tone+
      .009*(pattern==='river' ? 1-smooth(.08,.38,Math.abs(x+.58)) : 0))*(1-.94*compression) : 0
    // Wheels press the stones below the soil. Random smooth variation
    // in the fill depth leaves short windows through to hard stone.
    const fines=wear ? wear*(.001+.014*noise(x*5.4,z*3.1,961))*(1-smooth(.52,.79,tx)) : 0
    // Uneven bedding lifts groups of adjacent reclaimed setts.
    const heave=pattern==='rows' ? .013*(noise(x*2.7,z*2.3,453)-.31)+.004*(tz-.5) : 0
    const y = floor + heave - fines - .006*(1-support) - 0.0048*polish + (line ? 0.006 : 0) + (crazy ? 0.003 + 0.001 * lift : 0.005 + 0.006 * lift) - (river ? 0.006 * tz + 0.012 *
      wear * (0.07 + tone) + 0.012 * Math.max(0, noise(x * 1.8, z * 1.9, 19) - 0.46) : 0)
    colour.setHex(tx < 0.18 ? 0xb2a297 : tz < 0.22 ? 0x92949a : 0xa2a0a0).multiplyScalar(0.7 + 0.6 * tone)
    if (river) {
      colour.multiplyScalar(0.58+0.75*noise(x*1.72,z*2.35,618))
      if (line) colour.setHex(0xb5a798).multiplyScalar(0.8+0.4*tx)
    }
    if (old) colour.multiplyScalar(0.78 + 0.39*noise(x*1.1,z*1.3,834))
    if (raised) colour.setHex(0xb7b1a3).multiplyScalar(.74+.34*lift)
    if (crazy) colour.setHex([0xa2b4c5, 0xcdbca3, 0xb7ad9e, 0xd7c9b8, 0xb28e7f, 0x827a76][Math.floor(tone * 6)])
    if (framed && Math.abs(x)>1.61) {
      // Replaced courses use darker stone from a second quarry.
      const quarry=noise(Math.floor(x*1.6)*.3,Math.floor(z*1.1)*.36,428)
      colour.multiplyScalar(.51+.74*quarry)
      if (quarry<.3 && lift<.56) colour.setHex(0x857f7b).multiplyScalar(.69+.58*tone)
    }
    if (framed && flag && Math.abs(x)>4.55)
      colour.setHex(tx<.16 ? 0xb9ae9f : 0xbeb9b1).multiplyScalar(.73+.34*tone)
    if (framed && Math.abs(x)<1.42) {
      const strip = pattern === 'segment' && Math.abs(z+0.58)<0.115
      const repair=pattern==='fan' && z>-4.18 && z< -3.54
      colour.multiplyScalar(strip ? 0.42 : repair ? 0.57 : 1.09)
    }
    // Hand dressed setts keep a wider shoulder on the abraded face.
    const battered=pattern==='rows' ? .054*(tz-.5)+.028*(lift-.5) : 0
    const inset = crazy ? 0.92+.047*lift : flag ? 0.987 : river ? 0.877 + 0.108 * tx : old ? 0.86 + 0.091 * tx + battered : 0.94 + 0.021 * tx
    // The highest point of a water-worn stone need not coincide with
    // the centre of its buried footprint. A broad facet and a steep
    // opposite flank share the same displaced top ring.
    const facet=pebble ? smooth(.16,.86,tone)*(1-.61*compression) : 0
    const cap=pebble ? .51+.29*facet+.075*tz : 1
    const shift=pebble ? (1-cap)*.69 : 0
    const face = crazy ? inset-.017 : flag ? 0.965 : pebble ? inset*cap : inset - 0.066 - .71*battered

    function vertex(u, v, dy, shade, out) {
      const dx = u - x,
        dz = v - z
      const scale = out / Math.sqrt(dx * dx + dz * dz + 1e-10)
      normals[count] = Math.round(123 * dx * scale - 5 * (tx - 0.5))
      normals[count + 1] = Math.round(127 * Math.sqrt(1 - out * out))
      normals[count + 2] = Math.round(123 * dz * scale - 5 * (tz - 0.5))
      if (framed && out<0.9) {
        normals[count] -= Math.round(124*slopeX)
        normals[count+2] -= Math.round(124*slopeZ)
      }
      pos[count] = u
      pos[count + 1] = y + dy + (inner ? bedHeight(u,v)-floor : slopeX*dx) + (inner ? 0 : verge ? kerbHeight(v)-floor : slopeZ*dz) + (tx - 0.5) * (flag || crazy ? 0.009 : 0.06) * (u - x) + (tz - 0.5) * (flag || crazy ?
        0.009 : 0.06) * (v - z)
      pos[count + 2] = v
      if (framed) wearMask[count / 3] = 255 * polish * (1-out)
      if (yellow) wearMask[count / 3] = 255 * Math.min(1, 0.81 * out + 0.94 * (1 - lift) ** 4)
      if (river) wearMask[count / 3] = Math.min(255, Math.max(0, 174 + 18300 * (floor - pos[count + 1])))
      rgb[count++] = colour.r * shade * 255
      rgb[count++] = colour.g * shade * 255
      rgb[count++] = colour.b * shade * 255
    }
    const start = count / 3
    let extent = 0
    for (const [u, v] of poly) extent = Math.max(extent, Math.abs(u - x), Math.abs(v - z))
    const anchor=poly[Math.floor(tx*n)]
    const skewX=(anchor[0]-x)*shift*.51, skewZ=(anchor[1]-z)*shift*.51
    if (shadows) shadows.stamp(x,z,poly,rise+y-floor)
    indexStone(x, z, extent, parts.length, used, 15 * n)
    for (let i = 0; i < n; i++) {
      const [u, v] = poly[i]
      const chip = Math.max(0, Math.sin(164 * u + 285 * v) - 0.73)
      const cut = chip * (flag ? 0.027 : pattern==='rows' ? .37 : 0.18)
      const a = x + (u - x) * (inset - cut),
        b = z + (v - z) * (inset - cut)
      count = (start + i) * 3
      vertex(a, b, verge || raised ? -.16 : pebble ? -.052 : -.03, 0.15, 0.995)
      count += 3 * (n - 1)
      vertex(a, b, pebble ? -.003 : -.004-.009*chip, pebble ? .46 : .62, pebble ? .86 : .72)
      count += 3 * (n - 1)
      vertex(x + skewX + (u - x) * (face - cut), z + skewZ + (v - z) * (face - cut),
        rise*(.72+.21*facet)-.009*chip, 1, flag ? .025 : pebble ? .38+.07*lift-.29*facet : .104)
    }
    vertex(x+skewX, z+skewZ, crazy ? 0.0004 : rise+0.002-0.0015*polish, 1, 0)
    for (let i = 0; i < n; i++) {
      const a = start + i,
        b = start + (i + 1) % n
      for (let k = 0; k < 2 * n; k += n) {
        idx[used++] = a + k;
        idx[used++] = b + k + n;
        idx[used++] = b + k
        idx[used++] = a + k;
        idx[used++] = a + k + n;
        idx[used++] = b + k + n
      }
      idx[used++] = a + 2 * n;
      idx[used++] = start + 3 * n;
      idx[used++] = b + 2 * n
    }
    if (count > 180000) flush()
  }
  if (river || crazy) field(w, h, lay, crazy, pattern === 'river', flush)
  else if (yellow) {
    reclaimed(w,h,poly=>{
      if (poly[0][0]>=gutter) return
      if (poly[1][0]>gutter) poly[1][0]=poly[2][0]=gutter
      lay(poly)
    },flush)
    footway(gutter,w,h,lay)
  }
  else if (old) reclaimed(w,h,lay,flush)
  else if (framed) {
    // Cut in laying coordinates so bedding movement carries both sides of the joint.
    const arch = pattern === 'fan' ? fans : segments
    const edge = 1.42, outside = edge + 0.19
    arch(Math.min(w, edge), h, poly => {
      const cut = clip(clip(poly, 1, 0, edge), -1, 0, edge)
      if (cut.length < 3) return
      if (pattern === 'fan' && cut.some(p=>p[1]>-4.18) && cut.some(p=>p[1]<-3.54)) {
        const before = clip(cut,0,1,-4.18), after = clip(cut,0,-1,3.54)
        if (before.length>=3) lay(before)
        if (after.length>=3) lay(after)
      } else if (pattern === 'segment' && cut.some(p=>p[1]>-0.695) && cut.some(p=>p[1]<-0.465)) {
        const before = clip(cut,0,1,-0.695), after = clip(cut,0,-1,0.465)
        if (before.length >= 3) lay(before)
        if (after.length >= 3) lay(after)
      } else lay(cut)
    })
    // A service trench was reinstated in running bond across the arcs.
    if (pattern === 'fan' && h>3.54) {
      for (let j=0;j<5;j++) {
        const z=-4.18+j*.128
        let x=-edge
        for (let i=0;x<edge;i++) {
          const width=.118+.154*hash4(i,j,686)[0]
          const end=edge-x-width<.067 ? edge : x+width
          lay(rectangle(x,end,z,z+.128))
          x=end
        }
      }
    }
    if (pattern === 'segment' && h>0.465) {
      for (let j=0;j<2;j++) {
        const start=-0.695+j*0.115
        const n=24+j
        for (let i=0;i<n;i++) lay(rectangle(edge*(2*i/n-1),edge*(2*(i+1)/n-1),start,start+0.115))
      }
    }
    if (w > edge) for (const sign of [-1, 1]) {
      const left = sign < 0 ? -outside : edge
      let z = -h
      for (let i = 0; z < h; i++) {
        const end = z + 0.37 + 0.26 * hash4(i, sign, 399)[0]
        lay(rectangle(left, left + 0.19, z, end), true)
        z = end
      }
    }
    flush()
    if (w > outside) carriageway(w,h,outside,lay,flush)
  }
  else if (walk) {
    // Bind the small sett margins with a lengthwise channel before
    // starting the larger carriageway blocks. Bend all three together.
    courses(1.24,h,(poly,flag)=>{
      if (poly[0][0]<-1.24) poly[0][0]=poly[3][0]=-1.24
      if (poly[1][0]>1.24) poly[1][0]=poly[2][0]=1.24
      lay(poly,flag)
    },true)
    for (const sign of [-1,1]) {
      const left=sign<0 ? -1.42 : 1.24
      for (let j=Math.floor(-h/.23);j<h/.23;j++)
        lay(rectangle(left,left+.18,j*.23,(j+1)*.23))
    }
    carriageway(w+.34,h,1.42,lay,flush)
  }
  flush()
  const growth=seamPatches.map(patch=>seamGrowth(ground,bedHeight,patch))
  const chips = framed && quality === "high" ? windrows(ground,bedHeight,w,h) : river && quality === 'high' ? trappedChips(ground, bedHeight, w, h, pattern === 'lanes', rut) : null
  const litter=(yellow || pattern==='lanes') && quality==='high' ? windrows(ground,bedHeight,w,h,pattern) : null
  let drain
  if (grate) {
    const metal = createPavingMaterial({ vertexColors: false, color: 0x938579, roughness: 0.53, metalness: 0.36,
      bump: 0.31 })
    const iron = metal.onBeforeCompile
    metal.onBeforeCompile = shader => {
      iron(shader)
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float edge=abs(vPave.x+.98-.34*sin(.62*vPave.z));
        float crown=abs(mod(vPave.z+.944+.0222,.0444)-.0222);
        float oxide=smoothstep(.48,.69,.49*pb.b+.38*pc.g+.13*pa.r+.2*smoothstep(.126,.19,edge));
        float rub=1.-smoothstep(.004,.012,crown);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.143,.056,.018)*(.29+pc.b),oxide);
        diffuseColor.rgb*=.71+.46*rub;
        paveRough=mix(.53-.22*rub,.92,oxide);
      `)
    }
    metal.customProgramCacheKey=()=>'weathered-inlet'
    drain = new InstancedMesh(new BoxGeometry(), metal, 26)
    const matrix = new Matrix4()

    function bar(i, x, z, width, length) {
      matrix.makeScale(width, 0.019, length)
      matrix.setPosition(x + bend(z), drainY - 0.0095 - (i>=2 ? 0.004 : 0), z)
      matrix.elements[8] = 0.194 * length
      drain.setMatrixAt(i, matrix)
    }
    bar(0, -1.17, -0.7, 0.035, 0.52)
    bar(1, -0.79, -0.7, 0.035, 0.52)
    for (let i = 0; i < 12; i++) bar(i + 2, -0.98, -0.944 + i * 0.0444, 0.348, 0.021)
    // Cast ribs have a narrower bearing surface above each web.
    for (let i=0;i<12;i++) {
      const z=-0.944+i*0.0444
      matrix.makeScale(0.337,0.004,0.014)
      matrix.setPosition(-0.98+bend(z),drainY-0.002,z)
      matrix.elements[8]=0.194*0.014
      drain.setMatrixAt(i+14,matrix)
    }
    drain.castShadow = drain.receiveShadow = true
    ground.group.add(drain)
  }
  const dispose = ground.dispose
  ground.dispose = () => {
    for (const g of parts) g.dispose()
    shadows?.texture.dispose()
    material.dispose();
    for(const patch of growth){
      patch.geometry.dispose()
      patch.material.dispose()
      patch.dispose()
    }
    litter?.geometry.dispose()
    litter?.material.dispose()
    litter?.dispose()
    chips?.geometry.dispose()
    chips?.material.dispose()
    chips?.dispose()
    drain?.dispose();
    drain?.geometry.dispose();
    drain?.material.dispose();
    dispose()
  }
  if (framed) catchRain(ground, bedHeight, w, h, levels, quality)
  return ground
}
