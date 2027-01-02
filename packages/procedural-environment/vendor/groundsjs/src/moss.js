// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to combine crustose colonies and joint growth on field panels.
import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, Color } from 'three'
import { hash4 } from './hash.js'
import { clamp, smooth, swellNoise } from './surfaces/base.js'

export const growthModes = Object.freeze(['carpet', 'joints', 'dry', 'lava', 'mint', 'gold', 'rust', 'round', 'cups', 'film'])

export function growthDefines(mode, single) {
  if (!mode) return []
  const round = mode === 'round' || (mode === 'joints' && single === 'fieldPanels')
  return [
    'GROWTH',
    mode === 'joints' && 'MOSS_JOINTS',
    single === 'slabs' && mode === 'joints' && 'MOSS_MASONRY',
    (single === 'oldConcrete' || single === 'schist') && mode === 'carpet' && 'LEDGE_MOSS',
    single === 'aggregate' && 'WASHED_MOSS',
    mode === 'dry' && 'DRY_MOSS',
    mode === 'film' && 'ALGAE_FILM',
    mode === 'cups' && 'CUP_LICHEN',
    mode === 'lava' && 'LAVA_MOSS',
    (round || ['mint','rust','gold'].includes(mode)) && 'LICHEN',
    mode === 'mint' && 'MINT_LICHEN',
    mode === 'gold' && 'GOLD_LICHEN',
    mode === 'rust' && 'RUST_LICHEN',
    round && 'ROUND_LICHEN',
  ]
}

// Sweep the coordinates along a slow moisture front before separating
// hummocks and daughter tufts. The same profile drives the mesh and footing.
export function mossTuft(x, z, patch, tufts, grit) {
  const u = x + .082 * patch + .015 * tufts
  const v = z + .057 * swellNoise(x * 4, z * 5, 624) + .008 * grit
  const ridge = swellNoise(5 * u - 3 * v, 4 * u + 6 * v, 140)
  const bud = swellNoise(13 * v - 9 * u, 13 * u + 9 * v, 141)
  return smooth(.33, .85, ridge * .61 + bud * .32 + .13 * tufts)
}

export function mossBed(mode, x, z, refuge, patch, tuft, grit, tufts) {
  if (mode === 'lava') {
    // Dieback crosses the shoulders of the same ridges as the bed.
    // Follow a contour through overlapping colonies instead of clipping
    // individual circles at the boundary of the nearest site.
    const host = heathRidge(x, z)
    const u = 3.6*x + 1.7*z + .59*patch + .25*tuft
    const v = 4.1*z - 1.9*x + .69*host + .16*tufts
    const fold = swellNoise(u, v, 611)
    const branch = swellNoise(2.4*v-u, 2.2*u+v, 612)
    const front = .56*fold + .23*branch + .21*host + .056*(grit-.5)
    const exposure = smooth(.31,.67,.52*patch+.31*host+.17*tuft)
    const arc = 1-smooth(.021,.105,Math.abs(front-.63))
    const basin = smooth(.43,.64,.59*host+.27*fold+.14*tufts)
    // Slow fronts wrap a living core on older hummocks. Each focus
    // stays well inside its tile, with gaps on the sheltered flank.
    const sx=(x+.12*patch+.045*tuft)/.83
    const sz=(z+.16*host+.076*fold)/.83
    const i=Math.floor(sx), j=Math.floor(sz)
    const [a,b,c,d]=hash4(i,j,907)
    const dx=sx-i-.5+.23*(a-.5), dz=sz-j-.5+.23*(b-.5)
    // A colony spreads faster along the bedding. Vary the radius
    // slowly enough to retain a living centre under the torn rim.
    const along=dx+.26*dz, across=dz-.26*dx
    const r=Math.sqrt(along*along+across*across*(.74+.79*d))
    const frontRadius=.157+.083*c+.056*(branch-.5)
    const shell=1-smooth(.019,.074,Math.abs(r-frontRadius))
    const lee=smooth(.19,.62,.56*fold+.44*host+dx*(a-.5)+dz*(b-.5))
    const torn=smooth(.19,.57,.45*branch+.55*tuft+.53*dx-.22*dz)
    const live=1-smooth(.015,.086,Math.abs(r)-frontRadius+.099)
    const loop=shell*smooth(.09,.49,lee)*smooth(.06,.68,torn)*smooth(.13,.48,c+.18*(branch-.5))
    const erosion=arc*exposure*.57+(1-basin)*smooth(.57,.91,branch)
    // Fingers of recovering growth cross the front along the ridge.
    const rib=swellNoise(6*u-2*v+branch,2*v+fold,913)
    const regrowth=smooth(.41,.72,rib*.55+host*.29+grit*.16)
    // Connected, dry runnels cross the old rings. A low-frequency
    // wind corridor exposes only one flank of each settlement.
    const wind=swellNoise(.71*x+.4*z,.83*z-.21*x,922)
    const scoured=smooth(.41,.69,wind+.17*(tuft-.5))
    const channel=1-smooth(.012,.085,Math.abs(.62*fold+.38*host-.55+.061*(branch-.5)))
    const loss=clamp(Math.max(loop*(.39+.73*scoured),erosion*(1-.83*live),
      channel*scoured*(1.12-.43*live)))*(1-.51*regrowth)
    return (1-.81*loss)*(.59+.41*smooth(.21,.46,.64*host+.21*patch+.15*tufts))
  }
  const broad = swellNoise(x * 1.3 - z * .7 + .31 * patch, z * 1.4 + x * .8, 177)
  if (mode === 'cups') {
    // Primary scales occupy fissures. Expose old stone through the thallus
    // and reserve the deeper pockets for fruiting clusters.
    const pocket = swellNoise(4*x-2*z+.46*patch,5*z+x,274)
    return Math.max(.58*refuge,smooth(.33,.69,.34*broad+.42*pocket+.24*tuft))
  }
  if (mode === 'round') {
    const pillow = smooth(.53, .74, .44 * broad + .31 * tuft + .15 * patch + .10 * grit)
    return Math.max(pillow, refuge * smooth(.22, .61, broad))
  }
  if (mode === 'joints') return refuge * smooth(.28, .67, .69 * broad + .31 * patch)
  return Math.max(refuge, smooth(.18, .66, .54 * broad + .25 * patch + .32 * tuft))
}

export function mossRise(mode, moss, tuft, grit, washed) {
  if (mode === 'cups') {
    // Primary scales stay close to the rock. Only the fertile stalk
    // rises clear of the thallus.
    return smooth(.14,.66,moss)*(.001+.0025*grit+.003*tuft)
  }
  if (washed && mode === 'carpet') {
    const fringe = smooth(.07,.38,moss)
    const buds = smooth(.33,.86,moss) * smooth(.19,.87,tuft)
    return fringe*(.001+.0025*grit) + buds*(.006+.012*tuft)
  }
  const height = washed ? .14 : mode === 'dry' ? .38 : mode === 'joints' ? .46 : 1
  return height * smooth(.08, .74, moss) * (.009 + .008 * grit + .021 * tuft)
}

// A creeping shoot arches over the duff. Paired blades get shorter
// towards the growing tip, with the older leaves folded down.
function featherShoot() {
  const pos = [], rgb = []
  for (let i=0; i<10; i++) {
    const t=i/10, x=.037*t, y=.026*t-.015*t*t
    const spine=.008*t*t
    for (const sign of [-1,1]) {
      const span=(.002+.008*Math.sin(t*3.1))*sign
      const a=[x,y-.002,spine], b=[x+.004,y+.001,spine]
      const c=[x+.002,y+.004,spine+.65*span], d=[x+.009,y+.009*t,spine+span]
      const fold=[x+.007,y+.002,spine+.62*span]
      pos.push(...a,...b,...c,...c,...b,...fold,...fold,...c,...d)
      rgb.push(.09,.15,.06,.61,.77,.34,.81,.97,.56,
        .81,.97,.56,.61,.77,.34,.45,.69,.27,
        .45,.69,.27,.81,.97,.56,1.35,1.52,.98)
    }
  }
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geo.computeVertexNormals()
  return geo
}

// Interlocking shoots curve away from the packed centre. Give each
// pale hair point a dark, folded base rather than a vertical blade.
function heathSpray(pos,rgb) {
  for(let i=0;i<9;i++){
    const yaw=i*2.4, dx=Math.cos(yaw), dz=Math.sin(yaw)
    const length=.01+.0017*i
    for(let j=0;j<3;j++){
      const side=j===1 ? -1 : 1
      const x=dx*length*.42, z=dz*length*.42
      const tip=length*(1-.18*j), off=side*.0022*j
      const h=.003+.0009*((i+j)%4)
      const knee=.27*length+.46*tip
      const mx=dx*knee-off*.43*dz, mz=dz*knee+off*.43*dx
      const left=[mx-.00056*dz,h*.76,mz+.00056*dx]
      const right=[mx+.00056*dz,h*.76,mz-.00056*dx]
      pos.push(x,-.003,z,...left,...right,...right,...left,dx*tip-off*dz,h,dz*tip+off*dx)
      rgb.push(.24,.19,.09,.69,.76,.51,.89,.92,.62,
               .89,.92,.62,.69,.76,.51,1.33,1.29,1.09)
    }
  }
}

export function shoots(group, material, map, top, size, centre, weather, surface) {
  const pos = [], rgb = []
  const heath = weather.growth === 'lava'
  if (heath) heathSpray(pos,rgb)
  else if (weather.growth !== 'cups') for (let i = 0; i < 6; i++) {
    const a = i * 2.4, x = Math.cos(a), z = Math.sin(a)
    const r = .007 - i * .00087, h = .004 + i * .00092
    const base = [0,-.001,0], tip = [x*r,h,z*r]
    const shoulder = [.52*x*r,.73*h,.52*z*r]
    const left = [shoulder[0]-z*.0014, h*.44, shoulder[2]+x*.0014]
    const right = [shoulder[0]+z*.0014, h*.44, shoulder[2]-x*.0014]
    // Fold each lanceolate blade over its brighter midrib.
    pos.push(...base,...left,...shoulder, ...shoulder,...left,...tip,
      ...base,...shoulder,...right, ...shoulder,...tip,...right)
    const foot = [.06,.12,.04], vein = [.95,1.12,.51]
    const side = [.41,.62,.22], end = [1.32,1.57,.81]
    rgb.push(...foot,...side,...vein, ...vein,...side,...end,
      ...foot,...vein,...side, ...vein,...end,...side)
  }
  const fertile = weather.growth === 'carpet' && surface !== 'aggregate'
  // Short daughter shoots shelter the stem. Sink each base into the pad
  // and bend the outer leaf tips away from the centre of the family.
  if (!heath && weather.growth !== 'cups') {
    for(let i=0;i<4;i++){
      const angle=i*2.4, r=.004+.0014*i
      const x=r*Math.cos(angle), z=r*Math.sin(angle)
      const foot=[x,-.003,z]
      for(let j=0;j<5;j++){
        const yaw=angle+j*2.4, u=Math.cos(yaw), v=Math.sin(yaw)
        const height=.004+.00083*((j+3*i)%6)
        const side=[x-.0016*v+.002*u,height*.36,z+.0016*u+.002*v]
        const tip=[x*1.25+.004*u,height,z*1.25+.004*v]
        pos.push(...foot,...side,...tip)
        rgb.push(.04,.09,.02,.54,.73,.27,1.48,1.63,.88)
      }
    }
  }
  const runner = weather.growth === 'joints' || weather.growth === 'dry'
  if (runner) {
    // Layer low daughter rosettes over exposed margins. Sink the
    // outermost blades so a runner can bridge a small mortar pit.
    for(let i=0;i<6;i++){
      const angle=i*2.4, radius=.009+.0017*i
      const x=radius*Math.cos(angle), z=radius*Math.sin(angle)
      for(let j=0;j<6;j++){
        const yaw=angle+j*2.4
        const u=Math.cos(yaw), v=Math.sin(yaw)
        const height=.004+.001*((3*i+j)%5)
        pos.push(x,-.005,z, x+.003*u-.002*v,height*.41,z+.003*v+.002*u,
          x+.007*u,height,z+.007*v)
        rgb.push(.052,.074,.017,.66,.78,.28,1.66,1.73,.92)
      }
    }
  }
  if (fertile) {
    // Two crossing ribbons keep the bent seta visible edge-on.
    const stem = [1.9,.53,.19]
    const path = [[0,-.002,0],[-.001,.013,0],[.002,.021,.001],[.005,.023,.001]]
    for(let i=1;i<path.length;i++){
      for(const axis of [0,2]){
        const side=(k,d)=>path[k].map((v,j)=>v+(j===axis?d*.00029:0))
        const a=side(i-1,-1), b=side(i-1,1), c=side(i,-1), d=side(i,1)
        pos.push(...a,...b,...c,...c,...b,...d)
        for(let j=0;j<6;j++) rgb.push(...stem)
      }
    }
    const ring = k => [.007+.00039*Math.cos(k),.0226+.0013*Math.cos(k),.001+.0013*Math.sin(k)]
    for(let i=0;i<5;i++){
      const a=ring(i*2*Math.PI/5), b=ring((i+1)*2*Math.PI/5)
      pos.push(...path[3],...a,...b,...a,.010,.0215,.001,...b)
      rgb.push(...stem, 5,.85,.23, 5,.85,.23, 5,.85,.23, 7,2.4,.31, 5,.85,.23)
    }
  }
  if (weather.growth === 'cups') {
    // The primary thallus spreads outward under the podetium.
    // Turn the pale underside up at the end of each split scale.
    for(let i=0;i<11;i++){
      const yaw=i*2.4, u=Math.cos(yaw), v=Math.sin(yaw)
      const length=.006+.0011*i
      const blade=(r,h,w)=>[u*r*length-v*w,h,v*r*length+u*w]
      const foot=blade(.09,-.002,0), mid=blade(.66,.003,0)
      for(const sign of [-1,1]){
        const edge=blade(.75,.001,.004*sign)
        const tip=blade(1,.004+.001*(i%3),.002*sign)
        pos.push(...foot,...mid,...edge,...edge,...mid,...tip)
        rgb.push(.09,.13,.06,.74,.85,.66,.33,.41,.32,
          .33,.41,.32,.74,.85,.66,1.67,1.65,1.46)
      }
    }
    // Trace the outside of the podetium, roll over its scalloped lip
    // and descend into a recessed, darker fertile bowl. Dimensions in mm.
    const profile = [
      [1.9,-2,.22,.25,.19], [1.2,9,.71,.83,.62], [5,16,1.1,1.2,.89],
      [4.3,16.3,1.84,1.73,1.32], [1.1,12,.16,.21,.11],
    ]
    const point = (k,[r,h]) => {
      const t=k*Math.PI/4
      const y=h+.97*Math.cos(3*t)*r/5
      return [(r*Math.cos(t)+y*.19)*.001,y*.001,r*Math.sin(t)*.001]
    }
    for (let i=0;i<8;i++){
      for (let j=1;j<profile.length;j++){
        const lo=profile[j-1], hi=profile[j]
        const a=point(i,lo), b=point(i+1,lo), c=point(i,hi), d=point(i+1,hi)
        const base=lo.slice(2), rim=hi.slice(2)
        pos.push(...a,...c,...b,...b,...c,...d)
        rgb.push(...base,...rim,...base,...base,...rim,...rim)
        if(j===profile.length-1){
          pos.push(...d,...c,...point(0,[0,11]))
          rgb.push(...rim,...rim,.04,.05,.03)
        }
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3))
  geometry.computeVertexNormals()
  const feather = fertile && surface === 'forestFloor' ? featherShoot() : null
  const transform = new Matrix4(), colour = new Color()
  const x0 = centre[0] - size[0]/2, z0 = centre[1] - size[1]/2
  // Bound instance storage for large plots. Tiles use stable prefixes for distance culling.
  const trials = Math.min(850, Math.ceil(120000 / (size[0]*size[1])))
  for (let i = Math.floor(x0); i < x0 + size[0]; i++)
    for (let j = Math.floor(z0); j < z0 + size[1]; j++) {
      const batches = []
      for (let n = 0; n < trials; n++) {
        const [u,v] = hash4(i,j,(weather.seed ?? 0) + (n >> (heath ? 0 : fertile || runner ? 1 : 3)))
        const [a,b,c,d] = hash4(i,j,7231+n)
        // Fruit in spreading colonies rather than stacking eight
        // overlapping bowls around the very same point.
        const span=weather.growth==='cups' ? .105 : .041
        const x = i+u+span*(a-.5), z = j+v+span*(b-.5)
        if (x<x0 || z<z0 || x>x0+size[0] || z>z0+size[1]) continue
        const cover = map.sample(x,z,0)
        if (weather.growth === 'cups' && cover < .48) continue
        const dead = heath && cover < .34 && map.sample(x,z,3) > .038
        const occupied = dead ? .68*smooth(.018,.19,cover) : smooth(.24,.81,cover)
        if (c >= occupied * (1-clamp(weather.snow ?? 0))) continue
        const scale = surface === 'aggregate' ? .52+d*.61 : .65+d*.91
        // The stable prefix survives distance culling. Keep the
        // mature sporulating cohort visible past the small buds.
        const adult = weather.growth === 'cups' && n<trials*.21
        const stretch = weather.growth === 'cups' ? (adult ? 1.43+.4*a : .68+.65*a) : dead ? .48 : fertile ? .68+.62*c : 1
        transform.makeRotationY(6.28*b).scale({x:scale,y:scale*stretch,z:scale})
        if(adult){
          transform.elements[4]=scale*(a-.5)*.51
          transform.elements[6]=scale*(c-.5)*.46
        }
        if(fertile){
          // Lean out of the bank while retaining an upward bias.
          const e = transform.elements
          const dx=top(x-.006,z)-top(x+.006,z)
          const dz=top(x,z-.006)-top(x,z+.006)
          if ((surface === 'oldConcrete' || surface === 'schist') && dx*dx+dz*dz > .022**2) continue
          e[4] = scale*clamp(dx*23,-.52,.52)
          e[6] = scale*clamp(dz*23,-.52,.52)
        }
        transform.setPosition(x,top(x,z),z)
        const creeping = feather && (map.sample(x,z,3) < .032 + .009*(a-.5) || (cover>.64 && a<.44))
        const slot = creeping ? 1 : 0
        if (!batches[slot]) {
          const batch = new InstancedMesh(creeping ? feather : geometry, material, trials)
          batch.count = 0
          batches[slot] = batch
        }
        const mesh = batches[slot]
        mesh.setMatrixAt(mesh.count,transform)
        const tint = weather.growth === 'cups' ? (adult ? 0xb9c9ad : 0x98ac96)
          : dead ? (a>.56 ? 0x835f47 : 0x604d49)
          : heath ? (d>.63 ? 0xe8e5ac : 0xbeb670)
          : weather.growth === 'dry' ? 0xb28b44
          : surface === 'aggregate' || surface === 'fieldPanels' ? (a > .61 ? 0x87833b : 0x566025)
          : creeping ? 0x728559
          : feather ? (d > .73 ? 0x989143 : 0x626e29)
          : d > .73 ? 0x799533 : 0x487625
        mesh.setColorAt(mesh.count++, colour.setHex(tint))
      }
      for (const mesh of batches) {
        if (!mesh) continue
        mesh.name = 'grounds-moss'
        mesh.userData.fullCount = mesh.count
        mesh.computeBoundingSphere()
        mesh.castShadow = fertile || runner || weather.growth === 'cups'
        mesh.receiveShadow = true
        group.add(mesh)
      }
    }
  return { dispose() { geometry.dispose(); feather?.dispose() } }
}

export const growthGLSL = /* glsl */`
#ifdef GROWTH
float mossUp;
#ifdef ALGAE_FILM
float stranded=0.;
#endif
#if defined(WASHED_MOSS) && LEVEL > 1
float chipShade=0.;
// March down through the exposed 3 mm of aggregate, then test
// whether a nearer chip blocks sunlight from the cement or moss.
void traceChips(sampler2D stones,vec2 uv,float face,inout vec4 chip){
  float nearChip=1.-smoothstep(.0018,.006,gFp);
  if(nearChip<=0. || face<=0.) return;
  vec2 du=2.5*gDx,dv=2.5*gDy;
  vec2 stepUV=-.0075*gV.xz/max(.27,gV.y);
  vec2 hit=uv;
  vec4 sampleChip=chip;
  for(int k=1;k<=5;k++){
    if(sampleChip.a>=1.-float(k-1)*.2) break;
    hit=uv+stepUV*(float(k)*.2);
    sampleChip=textureGrad(stones,hit,du,dv);
  }
  chip=mix(chip,sampleChip,nearChip);
  for(int k=1;k<=3;k++){
    float run=float(k)*.002;
    float height=textureGrad(stones,hit+2.5*run*gSun.xz,du,dv).a;
    chipShade=max(chipShade,smoothstep(.04,.31,height-chip.a-run*gSun.y/.003));
  }
  chipShade*=nearChip*face;
}
#endif
vec3 growthHash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.xxy+q.yzz)*q.zyx);
}
void groundGrowth(vec2 p,vec4 f,vec4 deposit,vec3 grain,vec3 fleck,float moss,inout Surface s){
#ifdef ALGAE_FILM
  vec3 bank=gTex(p*.43,.43);
  vec2 runoff=p*vec2(2.4,.74)+.27*bank.gb+.17*grain.rb;
  float streak=gTex(runoff,2.4).g;
  // The water retreats inside the older bloom. Fine grains break
  // the exposed tide line while the lower bed keeps a smooth skin.
  float capillary=smoothstep(.001,.008,-s.depth);
  float level=(f.g+.37*f.r*capillary)*(.4*streak+.43*grain.g+.23*fleck.r+.24*f.a);
  float film=smoothstep(.29,.44,level)*gGrowth.y;
  float skin=smoothstep(.44,.55,level)*film;
  float residue=(1.-smoothstep(.009,.058,abs(level-.38)))*film;
  vec2 strands=p*vec2(8.7,3.8)+.64*grain.rb+2.7*bank.gb+vec2(1.37*streak,0.);
  vec3 runnels=gTex(strands,12.);
  float rivulet=smoothstep(.54,.78,runnels.g+.16*(fleck.g-.5));
  skin*=.58+.42*rivulet;
  float bloom=smoothstep(.31,.67,.48*bank.r+.37*streak+.23*fleck.b-.19*rivulet);
  vec3 pigment=mix(vec3(.032,.068,.011),vec3(.39,.42,.089),bloom);
  s.colour=mix(s.colour,pigment*(.51+.79*grain.g)+s.colour*.17,film);
  s.colour=mix(s.colour,vec3(.39,.42,.14),residue*(.24+.55*fleck.r));
  // Scum breaks up the water surface. Open streamlets stay glossy
  // and dark while the stranded material scatters the grazing light.
  float scum=film*bloom*(1.-rivulet);
  // Rafts collect on the upstream side of high grains. Retain the
  // exposed rim through the final wet coat, leaving open water between.
  vec3 eddy=gTex(p*1.7+.61*bank.br+.14*runnels.gb,1.7);
  float raft=smoothstep(.43,.58,.47*eddy.g+.31*grain.b+.22*bank.r-.23*rivulet);
  stranded=max(scum,raft*film*(1.-.79*capillary));
  scum=stranded;
  s.slope+=.27*stranded*(eddy.rb-.5);
  s.colour*=1.-.33*skin;
  s.colour=mix(s.colour,vec3(.62,.67,.22)*(.48+.84*fleck.r),scum*.71);
  s.pores*=1.-.68*scum;
  s.slope*=1.-.91*skin;
  s.slope+=residue*(fleck.rg-.5)*.24;
  s.rough=mix(s.rough,.21,skin);
  s.rough=mix(s.rough,.84,scum);
  return;
#endif
#ifdef LICHEN
  // The nearest two sites give an edge distance for the crack and raised lip.
  // Keep slow distortion coherent across the plate. A coarser
  // generation breaks into groups where the smaller plates fuse.
  vec2 bedrock=mat2(.91,.42,-.42,.91)*p;
  vec2 driftPlate=gTex(bedrock*.27,.27).rb;
#ifdef MINT_LICHEN
  // Small contiguous areoles leave only hairline gaps.
  const float plateFrequency=124.;
#else
  const float plateFrequency=79.;
#endif
  vec2 tile=bedrock*plateFrequency+2.38*driftPlate+.52*grain.gb+.092*fleck.rb;
  vec2 clusterUV=bedrock*23.+driftPlate+.13*grain.rb;
  vec3 parentPlate=gTex(clusterUV*.064,1.47);
  float core=.65*parentPlate.b+.22*grain.r+.13*fleck.g;
  float cluster=smoothstep(.43,.75,core)*(1.-smoothstep(.006,.021,gFp));
  vec2 best=vec2(8.);
  vec2 radial=vec2(0.); float tint=0.;
#if LEVEL > 0
  if(gFp<.006) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 shift=vec2(i,j);
    vec3 site=growthHash(floor(tile)+shift);
    vec2 delta=shift+.05+.90*site.xy-fract(tile);
    float dist=dot(delta,delta);
    if(dist<best.x){best.y=best.x;best.x=dist;tint=site.z;radial=delta;}
    else best.y=min(best.y,dist);
  }
#endif
  float seam=sqrt(best.y)-sqrt(best.x);
  #if LEVEL > 0
  float aa=smoothstep(.001,.006,gFp);
#else
  float aa=1.;
#endif
  // Hairline splits widen along dry faults. Keep the integrated
  // dark fraction when the camera no longer resolves individual chips.
  float fissure=.085+.15*grain.r;
  float plate=mix(smoothstep(.027,fissure,seam),.91-.28*grain.r,aa);
#if defined(RUST_LICHEN) || defined(ROUND_LICHEN)
  // New growth bridges fine seams, leaving the deep faults exposed.
  float bridge=smoothstep(.27,.64,.65*parentPlate.r+.35*grain.b);
  plate=mix(plate,1.,.87*bridge);
#endif
#if LEVEL > 0 && !defined(ROUND_LICHEN)
  // Older colonies split into larger rafts before the individual
  // areoles separate. Keep these faults visible past the plate cutoff.
  vec2 faultUV=clusterUV+.31*parentPlate.gb;
  vec2 nearest=vec2(9.);
  if(gFp<.023) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 shift=vec2(i,j);
    vec2 site=shift+.1+.8*growthHash(floor(faultUV)+shift).xy;
    vec2 delta=site-fract(faultUV);
    float r=dot(delta,delta);
    nearest=vec2(min(nearest.x,r),min(nearest.y,max(nearest.x,r)));
  }
  float splitWidth=sqrt(nearest.y)-sqrt(nearest.x);
  float fracture=(1.-smoothstep(.012,.098,splitWidth))*smoothstep(.24,.62,core)
                 *(1.-smoothstep(.005,.023,gFp));
  plate*=1.-.86*fracture;
#endif
  float chalk=(1.-aa)*smoothstep(.0,.06,seam)*(1.-smoothstep(.09,.21,seam));
  // Colonies spread at different speeds over weathered facets. The fine
  // plate field stays independent of the broad pigment boundaries.
  vec3 facet=gTex(p*.19+grain.gb*.034,.19);
#ifdef GOLD_LICHEN
  vec2 bed=mat2(.8,.6,-.6,.8)*p;
  float field=.52*gTex(bed*.86+facet.rg*.26,.86).g+.25*facet.b+.23*grain.b;
#elif defined(RUST_LICHEN)
  float field=.48*gTex(p*.34+facet.gb*.18,.34).r+.32*facet.g+.2*grain.r;
#else
  float field=.52*gTex(p*.52,.52).g+.27*facet.r+.21*grain.r;
#endif
  field+=.12*(fleck.b-.5)+.055*(mix(tint,.5,aa)-.5);
#ifdef ROUND_LICHEN
  vec2 spot=mat2(.8,.6,-.6,.8)*p*5.7+.17*grain.rg+.068*fleck.gb;
  float groupSize=smoothstep(.22,.69,facet.g+.32*(grain.b-.5));
  field=0.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 shift=vec2(i,j);
    vec3 colony=growthHash(floor(spot)+shift);
    vec2 offset=fract(spot)-shift-colony.xy;
    float radius=.017+(.24+.44*groupSize)*colony.b*colony.b;
    // Older centres fragment first. Leave a broken collar and let
    // younger lobes grow across its sheltered side.
    float age=smoothstep(.57,.96,colony.b)*smoothstep(.26,.66,facet.r);
    float hollow=length(offset+radius*.16*growthHash(colony.xy).xy)-radius*age*(.13+.48*grain.g);
    float parent=radius-length(offset);
    // Lobed thallus growing around an older circular centre.
    vec2 growthDir=normalize(colony.xy-vec2(.4997,.5011));
    vec2 axis=mat2(growthDir.x,-growthDir.y,growthDir.y,growthDir.x)
      *offset/max(.0001,length(offset));
    vec2 twice=vec2(axis.x*axis.x-axis.y*axis.y,2.*axis.x*axis.y);
    float lobeWave=twice.x*twice.y*(twice.x*twice.x-twice.y*twice.y);
    parent+=radius*((.19+.44*colony.x)*lobeWave+.12*twice.y);
    float bud=.52*radius-length(offset+radius*(colony.yx-.5)*2.5);
    vec2 lobe=radius*vec2(colony.x-.5,.54-colony.y);
    float child=.36*radius-length(offset-2.6*lobe);
    float satellite=.15*radius-length(offset-vec2(lobe.y,-lobe.x)*3.1);
    parent=mix(parent,min(parent,hollow),age);
    field=max(field,.47+max(max(parent,bud),max(child,satellite)));
  }
  // Small outliers establish on the same rough stone just beyond
  // a mature thallus. Fade before the smallest scales alias.
  vec2 scatterUV=bedrock*47.+1.2*driftPlate+.24*grain.gb;
  vec3 spore=growthHash(floor(scatterUV));
  float sporeReach=smoothstep(.04,.39,field)*(1.-smoothstep(.41,.54,field));
  float radiusSeed=.27*spore.z*(.31+.69*groupSize);
  float small=radiusSeed-length(fract(scatterUV)-.5+.43*(spore.xy-.5));
  field=max(field,(.47+small)*sporeReach*(1.-smoothstep(.002,.009,gFp)));
#endif
  float cover=(1.-moss)*smoothstep(.42,.49,field)*smoothstep(.15,.83,f.g)*(1.-smoothstep(.003,.011,-s.depth));
  vec3 pigment=mix(vec3(.20,.42,.34),vec3(.65,.71,.39),smoothstep(.42,.63,field));
#ifdef GOLD_LICHEN
  pigment=mix(vec3(.41,.36,.25),vec3(.86,.78,.28),smoothstep(.45,.61,field));
  float voids=smoothstep(.39,.8,cluster+.26*mix(tint,.5,aa));
  plate*=mix(smoothstep(.28,.44,tint),.65,aa)*(1.-.84*voids);
  pigment=mix(pigment,vec3(.88,.9,.61),.65*cluster);
  s.ao*=1.-.49*cover*voids;
#endif
#ifdef RUST_LICHEN
  float iron=gTex(p*.96,.96).g+.18*(cluster-.22)+.11*(grain.g-.5)+.095*(mix(tint,.5,aa)-.5);
  vec3 oxide=mix(vec3(.37,.051,.023),vec3(.83,.27,.112),smoothstep(.46,.79,iron));
  pigment=mix(vec3(.41,.5,.46),oxide,smoothstep(.46,.55,iron));
#endif
#ifdef ROUND_LICHEN
  float chalkEdge=1.-smoothstep(.015,.083,abs(field-.514));
  cover=max(cover,(1.-moss)*smoothstep(.43,.5,field)*smoothstep(.12,.52,f.g)
    *(1.-smoothstep(.003,.011,-s.depth)));
  plate=mix(plate,1.,.65);
  pigment=mix(vec3(.39,.42,.41),vec3(.84,.86,.83),grain.r)+.19*chalkEdge;
  #ifdef MOSS_JOINTS
    // Thin colonies admit some of the grey cement and rough grains.
    pigment*=vec3(.77,.74,.64);
    cover*=(.64+.26*grain.b)*(1.-smoothstep(.31,.59,s.pores));
  #endif
#endif
  // Newly broken facets interrupt both the pigment and the pale rim.
  // Keep the plate field on shallow shelves, expose grit on scarps.
  vec3 facetDx=dFdx(gWp), facetDy=dFdy(gWp);
  vec3 facetNormal=abs(normalize(cross(facetDx,facetDy)));
  // Colonies fade over a weathered shoulder. A per-triangle
  // slope threshold would cut a sawtooth along the boundary.
  float intact=smoothstep(.44,.9,mossUp+.21*(grain.g-.5)+.12*(fleck.b-.5));
  cover*=intact;
  if(intact<1.){
    vec2 sideUV=facetNormal.x>facetNormal.z ? gWp.zy : gWp.xy;
    vec2 sideDx=facetNormal.x>facetNormal.z ? facetDx.zy : facetDx.xy;
    vec2 sideDy=facetNormal.x>facetNormal.z ? facetDy.zy : facetDy.xy;
    vec3 splitGrain=textureGrad(gMineral,sideUV*2.7,sideDx*2.7,sideDy*2.7).rgb;
    float level=gWp.y+.16*p.x-.21*p.y+.028*(grain.g-.5);
    float fault=abs(fract(level*23.+.11*splitGrain.g)-.5);
    float lamina=(1.-smoothstep(.012,.14,fault))*(1.-smoothstep(.004,.023,gFp));
    vec3 splitStone=vec3(.143,.132,.107)*(.33+splitGrain.r+.47*fleck.g);
    s.colour=mix(splitStone*(1.-.62*lamina),s.colour,intact);
    s.slope+=(1.-intact)*.69*(splitGrain.gb-.5);
    s.ao*=.68+.32*intact;
  }
  // Apothecia collect in old patches. Off-centre dark discs sit inside
  // a narrow raised exciple. Fade to local mean coverage at distance.
  float mature=smoothstep(.37,.68,facet.g*.58+grain.g*.42);
  float meanDisc=.021+.14*mature;
  float fruit=smoothstep(.72-.38*mature,.91-.28*mature,tint+.32*cluster);
#ifdef MINT_LICHEN
  float sparse=smoothstep(.71,.91,parentPlate.g);
  fruit*=sparse;
  meanDisc*=sparse;
  pigment=mix(vec3(.24,.43,.36),vec3(.62,.79,.51),.31*grain.g+.69*facet.r);
#endif
  vec2 cup=radial+.12*(grain.rb-.5);
  float radiusFruit=.09+.19*tint*tint;
  float border=length(cup)-radiusFruit;
#if defined(RUST_LICHEN) || defined(ROUND_LICHEN)
  // Fertile patches span several areoles. Attach a smaller daughter
  // disc to some mothers and use the nearer rim for the light response.
  float nursery=smoothstep(.35,.68,gTex(bedrock*1.41,1.41).r+.13*(grain.g-.5));
  fruit*=nursery;
  meanDisc*=nursery;
  vec2 axis=vec2(cos(tint*41.),sin(tint*41.));
  cup+=.135*axis;
  border=length(cup)-radiusFruit;
  vec2 bud=cup-(radiusFruit*1.72+.025)*axis;
  float budEdge=length(bud)-.57*radiusFruit;
  if(tint>.69 && budEdge<border){
    cup=bud;
    border=budEdge;
  }
#endif
  float disc=fruit*(1.-smoothstep(-.075,.008,border));
  float lip=fruit*(1.-aa)*(1.-smoothstep(.012,.065,abs(border)));
  vec2 flank=mat2(.91,-.42,.42,.91)*cup/max(.05,length(cup));
  s.slope+=flank*(lip*sign(border)*.65-.31*disc*(1.-aa))*cover;
  s.ao*=1.-cover*.31*lip;
  plate*=1.-.29*cluster*smoothstep(.32,.68,mature);
  pigment+=vec3(.22,.23,.19)*chalk;
  pigment+=vec3(.48,.39,.27)*lip;
  pigment=mix(pigment,vec3(.017,.012,.02),mix(disc,meanDisc,aa));
  // Build a low rolled rim around the entire thallus. Recover its
  // world-space fall line from screen derivatives on the carrier.
  float rim=1.-smoothstep(.0,.046,abs(field-.477));
  vec2 px=dFdx(p), py=dFdy(p);
  float area=px.x*py.y-px.y*py.x;
  vec2 fringeFall=(dFdy(field)*px.yx-dFdx(field)*py.yx)*vec2(1.,-1.);
  fringeFall*=sign(area)/max(length(fringeFall),1e-8);
  float front=dot(fringeFall,gSun.xz);
  float skirt=smoothstep(.35,.44,field)*(1.-smoothstep(.44,.49,field));
  float host=intact*(1.-moss)*smoothstep(.15,.83,f.g)*(1.-smoothstep(.003,.011,-s.depth));
  s.ao*=1.-.52*skirt*host;
  s.lit*=1.-.65*skirt*host*max(0.,-front);
  s.slope+=.46*fringeFall*rim*cover;
  pigment*=1.+.32*front*rim;
  pigment=mix(pigment,vec3(.77,.78,.57),rim*.61);
  // The nearest site vector points inward. Lift the outer plate margin
  // and darken the exposed side of cracks under oblique light.
  float bevel=(1.-aa)*cover*(1.-smoothstep(.05,.25,seam));
  vec2 inward=mat2(.91,-.42,.42,.91)*radial;
  s.slope-=inward*bevel*.87;
  s.ao*=1.-.49*cover*(1.-plate);
  s.lit*=1.-bevel*clamp(dot(inward,gSun.xz),0.,.61);
  pigment*=.73+.39*mix(tint,.5,aa)+.27*fleck.r;
  s.colour=mix(s.colour,pigment*(.14+.86*plate),cover);
  s.rough=mix(s.rough,.91,cover);
#ifndef ROUND_LICHEN
  return;
#endif
#endif
#ifdef LAVA_MOSS
  // At grazing distance the repeated fine grain beats against the
  // screen. Follow the folds with a second, slower rotated weave.
  vec2 drift=gTex(p*.32,.32).rb-.5;
  float overview=smoothstep(.005,.019,gFp);
  vec3 weaveGrain=gTex(mat2(.8,.6,-.6,.8)*p*1.73+drift*.49,1.73);
  grain=mix(grain,weaveGrain,overview*.86);
#endif
  // Rotate fine growth onto steep faces without moving the footing mask.
  vec3 dx=dFdx(gWp), dy=dFdy(gWp);
  vec3 wall=abs(normalize(cross(dx,dy)));
  // Smooth vertex normals can point upward even on a narrow
  // vertical bevel. Use the actual face for texture projection.
  float steep=1.-smoothstep(.39,.91,min(mossUp,wall.y));
  vec2 face=wall.z>wall.x ? gWp.xy : gWp.zy;
#ifdef MOSS_MASONRY
  steep=max(steep,1.-smoothstep(.72,.975,wall.y));
#endif
  if(steep>0.){
    vec2 ux=wall.z>wall.x ? dx.xy : dx.zy;
    vec2 uy=wall.z>wall.x ? dy.xy : dy.zy;
    vec3 pores=textureGrad(gNoise,face*10.,ux*10.,uy*10.).rgb;
    grain=mix(grain,pores,steep);
    fleck=mix(fleck,textureGrad(gNoise,face*19.,ux*19.,uy*19.).rgb,steep);
    vec3 chips=textureGrad(gNoise,face*1.6,ux*1.6,uy*1.6).rgb;
#ifndef FOREST_BED
    // Replace stretched plan-view grain with broken laminae in elevation.
    vec2 bedding=vec2(1.7,7.3);
    vec3 beds=textureGrad(gNoise,face*bedding+.12*chips.gb,ux*bedding,uy*bedding).rgb;
    float split=smoothstep(.64,.81,beds.g+.17*(pores.r-.5));
    vec3 mineral=mix(vec3(.119,.106,.091),vec3(.253,.239,.216),chips.g);
    mineral*=.51+.65*pores.g+.36*beds.g;
#ifdef LEDGE_MOSS
    // Curtains stop at exposed ledges. Shed vertical strands in patches.
    moss*=mix(1.,smoothstep(.42,.69,chips.g+.3*(pores.b-.5)),steep*(1.-smoothstep(.012,.036,deposit.a)));
#endif
#ifdef MOSS_MASONRY
    // Keep fine broken aggregate in the riser even when the horizontal
    // stone texture has collapsed to a single row of samples.
    vec4 grit=textureGrad(gMineral,face*4.3,ux*4.3,uy*4.3);
    vec4 sand=textureGrad(gMineral,face*.84,ux*.84,uy*.84);
    mineral=mix(mineral,vec3(.19,.178,.153),.52);
    // A diagonal side return exposes the second plane as well.
    vec2 other=wall.z>wall.x ? gWp.zy : gWp.xy;
    vec2 ox=wall.z>wall.x ? dx.zy : dx.xy;
    vec2 oy=wall.z>wall.x ? dy.zy : dy.xy;
    vec4 crossGrain=textureGrad(gMineral,other*3.1,ox*3.1,oy*3.1);
    grit=mix(grit,crossGrain,.5*smoothstep(.19,.65,min(wall.x,wall.z)));
    mineral*=max(.15,1.+1.8*(grit.r-.5)+1.2*(sand.r-.5));
    float pits=smoothstep(.57,.72,sand.a+.27*(grit.r-.5));
    mineral*=1.-.48*pits;
    // Moisture collects along broken bedding below the coping.
    float splitY=face.y+.018*(sand.r-.5)+.004*(grit.b-.5);
    float seamY=abs(fract(splitY*17.+.23*chips.g)-.5);
    float recess=(1.-smoothstep(.017,.097,seamY))*smoothstep(.38,.72,beds.r+.23*chips.g);
    mineral*=1.-.59*recess;
    s.lit*=1.-.43*recess*steep;
#endif
    #ifdef LEDGE_MOSS
    mineral=mix(mineral,s.colour,.82);
#endif
    s.colour=mix(s.colour,mineral,steep*.91*(1.-moss));
    s.ao=mix(s.ao,.72+.26*pores.g,steep*.83);
    s.lit=mix(s.lit,.81+.19*beds.g,steep*.72);
    s.ao*=1.-.49*steep*split;
#endif
    s.colour*=1.+steep*(.58*(pores.g-.5)+.36*(chips.r-.5));
    s.ao*=1.-.39*steep*smoothstep(.57,.84,chips.b+.14*(pores.g-.5));
  }
  float tips=.28;
#if LEVEL > 0
#if defined(LAVA_MOSS)
  // Narrow bent hair points overlap in two directions over the peat.
  // Use elevation coordinates on the flanks to retain their scale.
  vec2 heathUV=steep>.5 ? face : p;
  float fibreLight=0.;
  float fibreFade=1.-smoothstep(.0008,.005,gFp);
  if(fibreFade>0.) for(int j=0;j<2;j++){
    vec2 weave=(j==0 ? heathUV : mat2(.6,-.8,.8,.6)*heathUV);
    vec2 q=weave*137.+1.72*grain.gb+.22*fleck.rb;
    vec3 fibre=growthHash(floor(q));
    vec2 direction=normalize(fibre.xy-.4997);
    vec2 local=mat2(direction.x,-direction.y,direction.y,direction.x)*(fract(q)-.5+.34*(fibre.yx-.5));
    float bend=abs(local.x)-.39*max(0.,local.y+.09);
    float hair=(1.-smoothstep(.02,.115-.09*local.y,abs(bend)))*(1.-smoothstep(.26,.5,abs(local.y)));
    fibreLight=max(fibreLight,hair*(.45+local.y)*(.53+.81*fibre.z));
  }
  tips=mix(.28,.11+fibreLight,fibreFade);
  // Overlapping wind-combed branchlets resolve between individual
  // hair points and the larger peat rolls. Curl around local hollows.
  float loft=(1.-smoothstep(.004,.016,gFp))*smoothstep(.17,.61,grain.g+.23*fleck.b);
  if(loft>0.){
    vec2 flow=gTex(heathUV*.93,.93).gb;
    float curl=0.;
    for(int k=0;k<2;k++){
      vec2 q=heathUV*58.+.53*float(k)+flow*1.35+.19*grain.gb;
      vec3 bud=growthHash(floor(q));
      float angle=6.28*flow.x+3.1*bud.z;
      vec2 axis=vec2(cos(angle),sin(angle));
      vec2 pith=mat2(axis.x,-axis.y,axis.y,axis.x)*(fract(q)-.5);
      pith.x+=.42*pith.y*pith.y;
      float spur=abs(pith.x);
      float tip=abs(fract(pith.y*5.2-2.7*spur+bud.x)-.5);
      float sheath=1.-smoothstep(.12,.43,length(pith));
      float hair=max(1.-smoothstep(.01,.06,spur),1.-smoothstep(.04,.26,tip));
      curl=max(curl,sheath*hair*(.59+.79*bud.y));
    }
    tips+=loft*(curl*.48-.076);
    s.ao*=1.-.19*loft*(1.-curl)*moss;
    s.slope+=loft*(flow-.5)*curl*.64*moss;
  }
#elif !defined(CUP_LICHEN)
  if(gFp<.004 && moss>0.){
    // Two interleaved cohorts. Spiral the leaf edges around the shoot,
    // leaving a dark axil below the folded, sun-facing half of each blade.
    vec2 drift=gTex(p*.37,.37).rg;
    vec2 uvLeaf=mat2(.96,.28,-.28,.96)*(steep>.5 ? face : p)+(.023*drift+.003*grain.rb+.00031*fleck.gr)*(1.-steep);
    float crown=0.;
    vec2 bladeSlope=vec2(0.);
    for(int layer=0;layer<2;layer++){
      vec2 q=layer==0 ? uvLeaf*83. : mat2(.8,.6,-.6,.8)*uvLeaf*142.;
      vec3 seed=growthHash(floor(q));
      vec2 d=fract(q)-.5+.25*(seed.xy-.5);
      float r=length(d)*mix(1.95,2.85,seed.y);
      float phase=atan(d.y,d.x+.00001)*(5.+floor(seed.z*4.))+seed.x*34.+r*3.;
      float fold=abs(fract(phase*.159155)-.5)*2.;
      float width=.89-.76*r*r;
      float blade=(1.-smoothstep(width-.18,width+.08,fold))*(1.-smoothstep(.77,1.,r));
      float rib=1.-smoothstep(.0,.32,fold);
      float light=blade*(.27+.58*r+.52*rib)*(.57+.65*seed.x);
      if(light>crown){
        // Fold the blade down on both sides of the midrib. Undo
        // the rotation of the smaller cohort before lighting.
        vec2 axis=d/max(.001,length(d));
        vec2 bend=vec2(-axis.y,axis.x)*sin(phase)*.61-axis*.38;
        bladeSlope=layer==0 ? bend : mat2(.8,-.6,.6,.8)*bend;
        crown=light;
      }
    }
    float detail=1.-smoothstep(.0008,.004,gFp);
    tips=mix(.28,crown,detail);
    s.slope+=mat2(.96,-.28,.28,.96)*bladeSlope*detail*moss*(1.-steep);
    s.ao*=1.-detail*moss*.44*(1.-smoothstep(.04,.31,crown));
  }
#endif
#endif
#if LEVEL > 0
  // Contact darkening in hollows between cushions, including bare margins.
  vec2 uv=(p-gBox.xy)/gBox.zw;
  vec2 reach=max(vec2(.019)/gBox.zw,1./vec2(textureSize(gDeposit,0)));
  vec2 diagonal=vec2(reach.x,-reach.y);
  float a=texture2D(gDeposit,uv+reach).a;
  float b=texture2D(gDeposit,uv-reach).a;
  float c=texture2D(gDeposit,uv+diagonal).a;
  float d=texture2D(gDeposit,uv-diagonal).a;
  float hollow=smoothstep(.001,.043,a+b+c+d-4.*deposit.a);
  s.ao*=1.-.52*hollow*gGrowth.r;
  // Resolve the sun-facing crest at deposit resolution even where the
  // underlying triangles span several clumps. Trace one longer shadow.
  vec2 fall=vec2(b-a+d-c,b-a+c-d)/(.001+4.*reach*gBox.zw);
  // Light the lip inside a coarse triangle using the local fall,
  // tapering across a footprint wider than the sampled cushion.
  float resolvedLip=1.-smoothstep(.007,.032,gFp);
  s.slope+=.56*clamp(fall,vec2(-.86),vec2(.86))*moss*resolvedLip;
  float facing=dot(fall,gSun.xz);
  float blocker=texture2D(gDeposit,uv+.046*gSun.xz/gBox.zw).a;
  float shadow=smoothstep(.0,.015,blocker-deposit.a-.046*gSun.y);
  s.lit*=1.-.76*shadow*gGrowth.r;
  s.ao*=1.-.24*shadow*gGrowth.r;
  tips+=clamp(facing,-.34,.53)*.67;
#endif
  float lush=smoothstep(.02,.035,deposit.a);
  vec3 mat=mix(vec3(.134,.203,.029),vec3(.072,.19,.032),lush);
#ifdef LEDGE_MOSS
  // Crust settles around the foot of the mat on both bed and return.
  vec2 crustUV=steep>.5 ? face : p;
  vec3 host=texture2D(gNoise,crustUV*.81+.073*grain.rb).rgb;
  float zone=smoothstep(.023,.16,deposit.r)*(1.-smoothstep(.19,.62,deposit.r));
  float crustField=.56*host.g+.26*grain.r+.18*fleck.g+.19*zone;
  float crustCover=smoothstep(.582,.638,crustField)*(1.-moss);
  vec2 lobes=mat2(.8,.6,-.6,.8)*crustUV*92.+1.51*grain.rb+.22*fleck.gb;
  vec2 delta=fract(lobes)-.5+.25*(growthHash(floor(lobes)).xy-.5);
  float discs=1.-smoothstep(.29,.49,length(delta)+.27*(fleck.g-.5));
  float chips=mix(discs,.68,smoothstep(.001,.006,gFp));
#if LEVEL > 0
  // Coarse thalli remain readable beyond the individual scales.
  vec2 plates=crustUV*36.+.92*host.gb+.27*grain.rb;
  vec2 pair=vec2(8.);
  if(gFp<.018) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 shift=vec2(x,y);
    vec2 off=shift+.1+.8*growthHash(floor(plates)+shift).rg-fract(plates);
    float d2=dot(off,off);
    pair=vec2(min(pair.x,d2),min(pair.y,max(pair.x,d2)));
  }
  float seam=sqrt(pair.y)-sqrt(pair.x);
  float detail=1.-smoothstep(.004,.018,gFp);
  chips=mix(chips,.19+.81*smoothstep(.025,.16,seam),detail*.86);
  crustCover*=1.-detail*.7*(1.-chips);
#endif
  float fresh=1.-smoothstep(.61,.71,crustField);
  vec3 chalk=mix(vec3(.24,.28,.18),vec3(.48,.53,.39),fresh);
  s.colour=mix(s.colour,chalk*(.57+.76*fleck.r),crustCover*(.29+.7*chips));
  s.ao*=1.-.41*crustCover*(1.-chips);
  float young=smoothstep(.007,.027,deposit.a+.009*(grain.r-.5));
  float dryTip=smoothstep(.51,.81,gTex(p*.42,.42).b+.17*(grain.g-.5));
  vec3 leaf=mix(vec3(.073,.143,.05),vec3(.27,.185,.049),dryTip);
  mat=mix(vec3(.071,.077,.022),leaf,young);
  s.ao*=1.-.44*(1.-young)*moss;
#endif
#ifdef WASHED_MOSS
#if LEVEL > 1
  float contact=chipShade*(1.-smoothstep(.002,.011,deposit.a));
  s.lit*=1.-.73*contact;
  s.ao*=1.-.25*contact;
#endif
  float cushion=smoothstep(.003,.018,deposit.a);
  mat=mix(vec3(.131,.146,.039),vec3(.124,.168,.038),cushion);
  s.ao*=1.-.13*moss*(1.-cushion);
#endif
#ifdef LAVA_MOSS
  // Exposed rock between the mats has a fresh black fracture,
  // including the vertical faces where the generic mineral is pale.
  float cleft=1.-smoothstep(.06,.32,deposit.r);
  vec3 clinker=vec3(.012,.011,.014)*(.44+1.17*grain.r+.49*fleck.g);
  clinker+=vec3(.033,.014,.006)*smoothstep(.59,.79,grain.b);
  s.colour=mix(s.colour,clinker,cleft*.93);
  s.ao*=1.-.39*cleft;
  // Streaks of combed fibre break up the angular deposit normals.
  vec2 comb=mat2(.8,.6,-.6,.8)*(steep>.5 ? face : p);
  vec3 pile=gTex(comb*vec2(4.2,12.)+.32*grain.rb,9.);
  tips=mix(.28,tips,.64)+.51*(pile.g-.5);
  float thatch=smoothstep(.04,.19,deposit.r)*(1.-smoothstep(.2,.62,deposit.r));
  vec3 spent=mix(vec3(.071,.041,.035),vec3(.31,.23,.17),fleck.g);
  // Forked, flattened stems survive below the new canopy.
  vec2 straw=(steep>.5 ? face : p)*49.+.33*grain.rg;
  vec3 seedling=growthHash(floor(straw));
  vec2 axis=normalize(seedling.xy-.499);
  vec2 twig=mat2(axis.x,-axis.y,axis.y,axis.x)*(fract(straw)-.5);
  float branch=abs(abs(twig.y)-max(0.,twig.x+.11)*.54);
  float skein=(1.-smoothstep(.017,.069,branch))*(1.-smoothstep(.21,.46,length(twig)));
  skein*=thatch*(1.-smoothstep(.001,.005,gFp));
  spent+=vec3(.31,.22,.11)*skein;
  s.slope+=axis.yx*skein*.32;
  s.colour=mix(s.colour,spent*(.56+.83*grain.b),thatch);
  vec3 heath=mix(vec3(.23,.18,.066),vec3(.69,.66,.23),grain.g);
  float exposed=smoothstep(.077,.125,deposit.a+.021*(fleck.b-.5));
  heath=mix(heath,vec3(.63,.67,.39),exposed*.58);
  // Pale regrowth crosses old centres, leaving the deep brown of the
  // exposed stems only in sheltered cracks at the bottom of the mat.
  float felt=smoothstep(.042,.083,deposit.a);
  float regrowth=deposit.r+.23*(fleck.r-.5)+.19*(grain.b-.5);
  // Faded ochre tips persist over the peat on isolated dead spots.
  // Reserve the black inner branches for deep exposed fissures.
  float oldBank=smoothstep(.057,.092,deposit.a+.012*(fleck.r-.5));
  spent=mix(spent,vec3(.39,.268,.122)*(.62+.65*grain.r),oldBank*.72);
  float stalks=smoothstep(.31,.67,regrowth+.06*felt);
  // Silvery lower stems remain caught across the torn edge.
  float mulch=felt*(1.-stalks)*smoothstep(.32,.68,.57*fleck.g+.43*grain.r);
  mat=mix(spent,heath,stalks)+vec3(.18,.13,.066)*mulch;
  s.ao*=1.-.24*(1.-stalks)*felt;
  mat*=.78+.48*fleck.g;
  moss=max(moss,felt*smoothstep(.04,.19,deposit.r));
  mat=mix(mat,spent,.44*oldBank*(1.-stalks));
#endif
#ifdef CUP_LICHEN
  // Basal squamules cluster around the same drawn-out moisture pockets.
  vec2 scaleUV=p*39.+.87*grain.gb;
  vec3 family=growthHash(floor(scaleUV));
  vec2 local=fract(scaleUV)-.5+.24*(family.xy-.5);
  float blade=length(local*vec2(1.,1.45))+.17*(fleck.r-.5);
  float cluster=smoothstep(.36,.67,grain.g+.23*(family.z-.5));
  float scales=cluster*(1.-smoothstep(.27,.44,blade));
  // Smaller, overlapping squamules spread beyond the fruiting core.
  vec2 nurseryUV=mat2(.8,-.6,.6,.8)*scaleUV*2.15+.23*fleck.rb;
  vec3 juvenile=growthHash(floor(nurseryUV));
  vec2 seed=fract(nurseryUV)-.5+.32*(juvenile.xy-.5);
  float bladelet=length(seed*vec2(1.34,.88));
  float young=(1.-smoothstep(.12,.32,bladelet))*(1.-smoothstep(.001,.006,gFp));
  float refuge=smoothstep(.41,.69,.38*grain.b+.31*f.g+.31*juvenile.z);
  float buds=young*refuge*(1.-moss);
  s.colour=mix(s.colour,vec3(.39,.46,.32)*(.63+fleck.g),buds);
  s.slope+=seed*buds;
  s.ao*=1.-.32*buds;
  float pioneer=smoothstep(.04,.31,deposit.r)*(1.-moss)*f.g;
  s.colour=mix(s.colour,vec3(.31,.41,.29)*(.71+fleck.g),pioneer*scales);
  float fringe=1.-smoothstep(.01,.085,abs(blade-.31));
  float resolved=1.-smoothstep(.002,.011,gFp);
  float nursery=smoothstep(.35,.76,deposit.r+.32*(grain.b-.5));
  float overlap=max(nursery*.79,mix(cluster*.49,scales,resolved));
  mat=mix(mat,vec3(.25,.33,.27)*(.82+.68*fringe*resolved),overlap);
  s.ao*=1.-.39*moss*cluster*resolved*smoothstep(.33,.51,blade);
#endif
#ifdef DRY_MOSS
  mat=mix(vec3(.16,.073,.018),vec3(.61,.26,.025),smoothstep(.24,.62,grain.g));
  mat=mix(mat,vec3(.69,.54,.11),smoothstep(.37,.84,tips)*grain.r);
#endif
#ifdef FOREST_BED
  // Brown stems show through the thin skirt. Reduce skylight at the
  // contact even where an individual leaf falls outside the green mask.
  float crownHeight=smoothstep(.008,.053,deposit.a+.009*(grain.g-.5));
  float skirt=smoothstep(.07,.38,deposit.r)*(1.-crownHeight);
  s.ao*=1.-.53*skirt;
  // Changed forest carpets to keep the yellow tips below the olive canopy.
  mat=mix(vec3(.048,.033,.014),vec3(.061,.093,.028),crownHeight);
  float fern=smoothstep(.31,.77,f.r+.21*(grain.g-.5))*(1.-smoothstep(.019,.046,deposit.a));
  mat=mix(mat,vec3(.058,.107,.049),fern*.83);
  mat=mix(mat,vec3(.104,.095,.032),crownHeight*(1.-smoothstep(.33,.68,f.r)));
  tips*=.48+.21*crownHeight;
#endif
  mat*=.62+.67*smoothstep(.006,.026,deposit.a);
#if defined(ROUND_LICHEN) && defined(MOSS_JOINTS)
  mat=mix(mat,vec3(.085,.079,.032),.44)*.81;
#endif
  mat*=.45+.84*grain.g+.64*(fleck.r-.5);
  s.colour=mix(s.colour,mat*(.71+tips*1.23),moss);
}
#endif
`

export function mossClimate(x, z, seed = 0) {
  const drift = swellNoise(x * 2.3, z * 2.1, seed + 154)
  return .54 * swellNoise(x * 1.6 + drift, z * 1.6, seed + 105)
    + .28 * swellNoise(x * 4 - z * 3, z * 4 + x * 3 + drift, seed + 106)
    + .18 * swellNoise(x * 9 + drift, z * 11 - drift, seed + 107)
}

// A slow fractured ridge field shared by lava relief and colonisation.
export function heathRidge(x, z) {
  const fault = swellNoise(x * .67 + z * .42, z * .83 - x * .26, 811)
  return .69 * fault + .31 * swellNoise(x * 2.4 - z + fault, z * 3.3, 812)
}
