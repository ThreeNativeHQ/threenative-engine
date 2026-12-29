// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { grain } from './grain.js'
import { roots } from './roots.js'
import { Color, DoubleSide, InstancedMesh, LOD, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import { createSurfaces } from '../surfaces.js'
import { form, spineBend, forkAt, strawBend } from './forms.js'

const beds = {
  crossing:['seed','needle','rot','duff','crumb','splinters','rot'], roots:['rot','chip'], ivy:['rot','needle','crumb','rot','chip','needle','bark','crumb','beech','rot'],
  drift:['splinters','wood','wood','chip','splinters','wood','splinters','bark'],
  autumn:['leaf','oak','leaf','lime','leaf','beech','leaf','rot'],
  mulch:['rot','rot','rot','rot','rot','needle','rot','leaf','bark','rot','chip','rot'],
  needles:['needle','thuja','thuja','cone','needle','thuja','needle','thuja','needle','thuja','thuja','needle','thuja'],
  verge:['straw','straw','chip','straw','straw','straw','straw','straw','wood'],
  wall:['petal','seed','petal']
}
const colours = {
  splinters:[0x987d60,0xd3c3a9,0x645043], bark:[0x493326,0x674737],
  wood:[0x887563,0xb5a490,0x645547,0xccc1aa], chip:[0x694331,0x996742],
  husk:[0xb79962,0xe3c582,0xd1ae75,0xe9d9b8],
  crumb:[0x713421,0x985e29,0xc2833a,0x5d331c],
  oak:[0x884a25,0xa65d32,0xc1894b],lime:[0xe0b636,0xd1ad53,0xadb045],
  beech:[0xae6129,0xc47a38,0xce9056],
  leaf:[0xf6c84c,0xd18a32,0xa95232,0xebaa52,0xd4a347,0xc38f4a,0xecd480], rot:[0x644333,0x855a32,0x483929],
  duff:[0x683e2a,0x966345,0x503b30], needle:[0x946241,0x624437], thuja:[0xb26e49,0x643a28], cone:[0x503329],
  straw:[0xd3b680,0x99805b], seed:[0xb59262], petal:[0xffefd7,0xf5c794,0xf6d8cc,0xe9d8a9]
}
const lengths={husk:.043,crumb:.055,duff:.18,splinters:.24,bark:.13,wood:.49,chip:.11,oak:.115,lime:.093,beech:.081,leaf:.126,rot:.105,needle:.088,thuja:.215,cone:.042,straw:.44,seed:.024,petal:.024}

export function createLitter({bedType='autumn',seed=42,density=160,wind=0,pressure=()=>0,
  deposit, transport, sourceBounds, size=[10,10],centre=[0,0],...options}={}) {
  const kinds=beds[bedType]
  if(!Array.isArray(kinds) || !Number.isFinite(density) || density<0) throw new RangeError('Invalid litter bed or density')
  if(sourceBounds && (sourceBounds.length!==4 || !sourceBounds.every(Number.isFinite)
    || sourceBounds[2]<sourceBounds[0] || sourceBounds[3]<sourceBounds[1]))
    throw new RangeError('Invalid litter source bounds')
  const {layers=['forestFloor'], ...surfaceOptions}=options
  // Only override the built-in forest mix. Preserve weather defaults on paving.
  const forest=layers.length===1 && ['forestFloor','forestTrack'].includes(layers[0]?.surface??layers[0])
  const slabDrift=bedType==='autumn' && layers.length===1 && (layers[0]?.surface??layers[0])==='slabs'
  const ground=createSurfaces({layers,weather:forest?null:undefined,size,centre,...surfaceOptions})
  const material=new MeshStandardMaterial({vertexColors:true,side:DoubleSide})
  material.onBeforeCompile=grain
  const rootSeed=seed
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const [width,depth]=size, x0=centre[0]-width/2,z0=centre[1]-depth/2
  // Build bearing wood before the loose layer. The same triangle query
  // used by shoes then supports chips and leaves crossing a raised root.
  const releaseRoots=['ivy','roots','crossing'].includes(bedType)?roots(ground,material,rand,centre[0]-Math.min(.62,width*.25),centre[1],bedType):null
  seed=rootSeed
  const tiles=new Map(), shapes=new Map(), levels=[]
  const kindIndex=new Map(Object.keys(lengths).map((kind,i)=>[kind,i]))
  const tileColumns=1+Math.ceil(width/4)
  // Staging records are contiguous numbers. Avoid retaining one object
  // per particle until the final heights are known.
  const recordSize=12
  const stride=Math.ceil(width*64)+1
  const heights=new Float32Array(stride*(Math.ceil(depth*64)+1))
  // Retain the sampled path until the piece has settled. Size for the
  // longest possible snag at the finest sampling density.
  const stemCell=new Int32Array(8),stemDelta=new Float64Array(8),stemU=new Float64Array(8)
  const stations=new Int32Array(1+Math.ceil(Math.max(...Object.values(lengths))*1.12*1.57*94))
  const floorDelta=new Float64Array(stations.length)
  const alongX=new Float64Array(stations.length),alongZ=new Float64Array(stations.length)
  const forkCells=new Int32Array(18),forkOffsets=new Float64Array(18),forkDelta=new Float64Array(18)
  // Convert each palette entry once in the current working space.
  const palette=new Map()
  for(const entries of Object.values(colours)){
    for(const hex of entries) if(!palette.has(hex)) palette.set(hex,new Color(hex))
  }
  const tint=new Color(), matrix=new Matrix4(), pitch=new Matrix4(), roll=new Matrix4(), scale=new Vector3()
  // Clip the source before advection. A narrow wall deposit can still draw
  // material from upwind without sampling the whole surrounding landscape.
  const [minX,minZ,maxX,maxZ]=sourceBounds??[x0,z0,x0+width,z0+depth]
  const startX=Math.max(minX,x0),startZ=Math.max(minZ,z0)
  const spanX=Math.max(0,Math.min(maxX,x0+width)-startX)
  const spanZ=Math.max(0,Math.min(maxZ,z0+depth)-startZ)
  const count=spanX*spanZ*density*({low:.24,medium:.55,high:1}[ground.quality])
  for(let i=0;i<count;i++){
    let x=startX+rand()*spanX,z=startZ+rand()*spanZ
    // Trace short streamlines before settling. The callback gives a local
    // displacement in metres for the whole deposition event.
    if(transport){
      for(let step=0;step<4;step++){
        const d=transport(x,z)
        x+=d[0]*.25
        z+=d[1]*.25
      }
      if(x<x0||x>x0+width||z<z0||z>z0+depth) continue
    }
    let trap=0
    if(slabDrift && !transport){
      // Reduce travel at the nearest lip of a staggered 90 × 60 cm slab.
      // Windward corners trap pieces on both axes. Preserve open joints
      // between gusts and keep a loose scatter on the slab faces.
      const row=Math.floor(z/.6)
      const u=x/.9+.5*(row&1)
      const ex=(u-Math.round(u))*.9,ez=z-.6*Math.round(z/.6)
      const gust=.54+.22*Math.sin(7*x+3*z)+.19*Math.sin(11*z-5*x)
      // Near a T-junction the cross seam arrests moving fragments
      // before they can blow across the next slab.
      const lip=Math.exp(-62*ex*ex),seam=Math.exp(-88*ez*ez)
      const corner=lip*seam
      const pullX=Math.min(.97,(gust+.58*corner)*lip)
      const pullZ=Math.min(.97,(gust+.58*corner)*seam)
      trap=Math.min(1,.32*(lip+seam)+.81*corner)*Math.max(0,gust)
      x=Math.max(x0,Math.min(x0+width,x-ex*pullX))
      z=Math.max(z0,Math.min(z0+depth,z-ez*pullZ))
    }
    const cross=(x-centre[0])*Math.cos(wind)-(z-centre[1])*Math.sin(wind)
    const along=(x-centre[0])*Math.sin(wind)+(z-centre[1])*Math.cos(wind)
    const bank=cross-.39*Math.sin(along*1.7)-.14*Math.sin(along*5+x)
    const eddy=.5+.3*Math.sin(along*3+cross*4)+.2*Math.sin(z*12-x*6)
    const amount=deposit?deposit(x,z):.026+(.38+.81*eddy)*Math.exp(-bank*bank*(.7+3*eddy))+.42*eddy**3
    const press=Math.max(0,Math.min(1,pressure(x,z)))
    // A curled leaf shelters the next few centimetres downwind.
    // Probe the existing pile before accepting a new landing.
    let wake=0
    if(slabDrift && !transport && !deposit){
      const offset=.055+.052*eddy
      const u=Math.floor((x-x0-offset*Math.cos(wind))*64)
      const v=Math.floor((z-z0+offset*Math.sin(wind))*64)
      if(u>=0&&u<stride&&v>=0&&v*stride+u<heights.length)
        wake=Math.min(1,heights[v*stride+u]*160)
    }
    if(rand()>(amount+.61*wake)*(1-.68*press)+trap*(deposit?0:.46)) continue
    // Thin fragments catch in depressions and survive trampling.
    const fragments=bedType==='mulch' && i<count*(.14+.52*press)
    // Light broken husks accumulate along the toe before the
    // heavier winged seeds settle. Keep whole flowers on the fringe.
    const toe=bedType==='wall' && amount>.69 && eddy>.28
    const kind=fragments?'crumb':bedType==='wall'&&i<count*(toe?.53:.27)?'husk':bedType==='autumn'&&i<count*(.13+.39*press+.24*trap)?'crumb':bedType==='needles'&&i<count*.42?'duff':bedType==='drift'&&i<count*.18?'splinters':kinds[Math.floor(rand()*kinds.length)], variant=Math.floor(rand()*(kind==='leaf'?6:kind==='petal'?5:3))
    // Heavy branches strand at the leading edge and turn with the
    // current. Lighter twigs collect at wider angles around them.
    const rollSize=rand()
    const sizeRoll=toe && kind==='husk'?.51+.49*rollSize:rollSize*(!fragments && bedType==='mulch'?1-.54*press:1)
    const snag=bedType==='drift' && kind==='wood' && sizeRoll>.944 && eddy>.48
    // Lightweight petals reach further into the wake than heavy cups.
    const petalScale=kind==='petal'?.54+.33*eddy+.13*(variant===1):1
    const length=lengths[kind]*(.12+sizeRoll**1.65)*(snag?1.57:petalScale)
    const spread=wake>.35?1.7:snag?.54:kind==='petal'?1.2+3.1*eddy:bedType==='verge'?1.25:4
    const flow=wind+Math.PI*.5+.7*Math.cos(along*1.7)
    const scuff=bedType==='mulch'?press*press:0
    const angle=flow+(Math.PI*.5-flow)*scuff+(rand()-.5)*spread*(1-.62*scuff)
    const dx=Math.cos(angle)*length,dz=-Math.sin(angle)*length
    const broad=kind==='rot'||kind==='leaf'||kind==='oak'||kind==='lime'||kind==='beech'
    const damp=broad?ground.uniforms.gWet.value:0
    // Capillary patches hold flattened leaves after surrounding slabs dry.
    const film=bedType==='autumn' && broad
      ? Math.max(0,Math.min(1,1.8*(.75*press+.48*Math.sin(5*x+2*z)
        +.36*Math.cos(8*z-3*x)+.24*Math.sin(17*x+12*z)-.32)))
      : 0
    const squash=(1-.87*press)*(1-.48*damp)*(1-.85*film)*(.68+.48*rand())
    const standing=variant===2 && (kind==='oak'||kind==='lime'||kind==='beech')
    const rise=length*squash*(standing?.13:{duff:.016,wood:.042,chip:.051,cone:.39,seed:.17,straw:.016,needle:.02,thuja:.027}[kind]??.041)
    // Settle along the spine before writing the new support heights.
    const n=Math.ceil(length*(kind==='wood'?94:64))
    const y=ground.at(x,z)
    let left=y,right=y,port=y,starboard=y
    const color=colours[kind][Math.floor(rand()*colours[kind].length)]
    const light=.62+.55*rand(),pieceWidth=.79+.39*rand()
    const widthFactor=(kind==='leaf'?.43:kind==='oak'?.21:kind==='beech'?.26:.34)*pieceWidth*(standing?.65:1)
    // Petioles extend beyond the blade. Keep the stalk on top of earlier
    // leaves and let its tip lever up the base of this one.
    const stalk=kind==='lime'?.34:kind==='oak'?.12:kind==='beech'?.17:kind==='rot'?.24:.14+.045*(variant%3)
    const stemSteps=broad?Math.ceil(stalk*length*64):0
    let stems=0
    for(let j=1;j<=stemSteps;j++){
      const u=.5+stalk*j/stemSteps
      const a=x-dx*u,b=z-dz*u
      if(a<x0||a>x0+width||b<z0||b>z0+depth) continue
      const k=Math.floor((b-z0)*64)*stride+Math.floor((a-x0)*64)
      const floor=ground.at(a,b)
      const top=floor+heights[k]
      stemCell[stems]=k
      stemDelta[stems]=y-floor
      stemU[stems++]=u
      left=Math.max(left,top)
    }
    for(let j=0;j<=n;j++){
      stations[j]=-1
      const bend=kind==='wood'?spineBend(j/n,variant,true):kind==='straw'?strawBend(j/n,variant):0
      const a=x+dx*(j/n-.5)-dz*bend, b=z+dz*(j/n-.5)+dx*bend
      if(a<x0||a>x0+width||b<z0||b>z0+depth) continue
      const h=j===0||j===n||j%6===0||bedType==='roots'||bedType==='crossing'?ground.at(a,b):y
      if(h===null) continue
      const k=Math.floor((b-z0)*64)*stride+Math.floor((a-x0)*64)
      stations[j]=k
      alongX[j]=a
      alongZ[j]=b
      floorDelta[j]=y-h
      const top=h+heights[k]
      if(j*2<=n) left=Math.max(left,top)
      if(j*2>=n) right=Math.max(right,top)
      // Keep wide leaves from slicing through neighbours beside the midrib.
      if(broad && j>0 && j<n){
        const half=widthFactor*Math.sin(Math.PI*j/n)
        for(let side=-1;side<=1;side+=2){
          const u=a-side*dz*half,v=b+side*dx*half
          if(u<x0||u>x0+width||v<z0||v>z0+depth) continue
          const edge=heights[Math.floor((v-z0)*64)*stride+Math.floor((u-x0)*64)]
          if(side<0) port=Math.max(port,y+edge)
          else starboard=Math.max(starboard,y+edge)
        }
      }
    }
    // Sample each side branch on the same curved path as its sweep.
    let forkCount=0
    if(kind==='wood' && variant){
      for(let f=0;f<variant;f++){
        const {t,reach,spread}=forkAt(f,variant,true)
        for(let j=1;j<=9;j++){
          const s=j/9,bend=spineBend(s,variant,true)
          const u=t-.5+s*reach-bend*spread
          const v=spineBend(t,variant,true)+s*spread+bend*reach
          const a=x+dx*u-dz*v,b=z+dz*u+dx*v
          if(a<x0||a>x0+width||b<z0||b>z0+depth) continue
          const k=Math.floor((b-z0)*64)*stride+Math.floor((a-x0)*64)
          const floor=ground.at(a,b)
          const top=floor+heights[k]
          if(u<0) left=Math.max(left,top)
          else right=Math.max(right,top)
          forkCells[forkCount]=k
          forkDelta[forkCount]=y-floor
          forkOffsets[forkCount++]=u
        }
      }
    }
    // Short contacts compress into the mat. Keep the two halves free to tilt.
    const across=starboard-port
    const bankAngle=Math.atan2(-.76*across,2*widthFactor*length)
    const spine=(kind==='wood'?.43:.37)*(left+right-2*y)
    // Damp blades conform to the mat. Crisp curled blades instead
    // bridge isolated high spots beneath the lobes.
    const edgeSupport=Math.max(port,starboard)-y
    const baseSupport=broad?Math.max(spine,.42*(port+starboard-2*y),
      edgeSupport*Math.min(.86,.43+.45*squash)):spine
    const slope=.72*(right-left)
    // A long petiole can fall through the support plane when the
    // opposite end rises. Pivot the base up before stamping the stalk.
    let support=baseSupport
    for(let j=0;j<stems;j++){
      const h=heights[stemCell[j]]-stemDelta[j]
      support=Math.max(support,h+slope*stemU[j]-.001)
    }
    const tilt=Math.atan2(slope,length)
    for(let j=0;j<stems;j++){
      const k=stemCell[j]
      heights[k]=Math.max(heights[k],support-slope*stemU[j]+.016*length*squash+stemDelta[j])
    }
    for(let j=0;j<=n;j++){
      const k=stations[j]
      if(k<0) continue
      const a=alongX[j],b=alongZ[j]
      // Heights are relative to the substrate at this station, not
      // the centre. Do not count a raised root again on the next pass.
      const crown=support+rise+slope*(j/n-.5)+floorDelta[j]
      heights[k]=Math.max(heights[k],crown)
      if(broad){
        const span=Math.floor(widthFactor*n*Math.sin(Math.PI*j/n))
        for(let l=-span;l<=span;l++){
          const col=Math.floor((a-x0)*64-l*dz/length)
          const row=Math.floor((b-z0)*64+l*dx/length)
          const cell=row*stride+col
          if(col>=0&&col<stride&&cell>=0&&cell<heights.length)
            heights[cell]=Math.max(heights[cell],crown+.38*across*l/(widthFactor*n))
        }
      }
    }
    for(let j=0;j<forkCount;j++){
      const k=forkCells[j]
      heights[k]=Math.max(heights[k],support+.74*rise+slope*forkOffsets[j]+forkDelta[j])
    }
    const col=Math.floor((x-x0)/4),row=Math.floor((z-z0)/4)
    const key=((row*tileColumns+col)*kindIndex.size+kindIndex.get(kind))*8+variant
    let tile=tiles.get(key)
    if(!tile){
      tile={tx:col*4+x0+2,tz:row*4+z0+2,kind,variant,items:[]}
      tiles.set(key,tile)
    }
    tile.items.push(x,y+support+.0005,z,angle,tilt,bankAngle,length,squash,
      color,light,pieceWidth,support+rise)
  }
  for(const {tx,tz,kind,variant,items} of tiles.values()){
    const lod=new LOD()
    lod.position.set(tx,0,tz)
    for(const far of [false,true]){
      const key=kind+variant+far
      if(!shapes.has(key)) shapes.set(key,form(kind,far,variant))
      const mesh=new InstancedMesh(shapes.get(key),material,items.length/recordSize)
      mesh.castShadow=mesh.receiveShadow=true
      mesh.visible=!far
      if(far){
        // Identical placement at both distances. Keep independent arrays
        // for disposal but avoid repeating every transform and colour.
        const near=lod.children[0]
        mesh.instanceMatrix.array.set(near.instanceMatrix.array)
        mesh.instanceColor=near.instanceColor.clone()
      }else for(let i=0;i<mesh.count;i++){
        const j=i*recordSize
        const x=items[j],y=items[j+1],z=items[j+2]
        const angle=items[j+3],tilt=items[j+4],bankAngle=items[j+5]
        const length=items[j+6],squash=items[j+7],color=items[j+8]
        const light=items[j+9],width=items[j+10],crest=items[j+11]
        matrix.makeRotationY(angle).multiply(pitch.makeRotationZ(tilt)).multiply(roll.makeRotationX(bankAngle)).scale(scale.set(length,length*squash,length*width)).setPosition(x-tx,y,z-tz)
        mesh.setMatrixAt(i,matrix)
        // Measure how much the finished pile overtops this piece.
        // Leave exposed crests untouched, shade the buried layers.
        const k=Math.floor((z-z0)*64)*stride+Math.floor((x-x0)*64)
        const above=Math.max(0,heights[k]-crest)
        const shade=1-.49*above/(above+.004+.035*length)
        mesh.setColorAt(i,tint.copy(palette.get(color)).multiplyScalar(light*shade))
      }
      lod.addLevel(mesh,far?3.6:0,.12)
    }
    items.length=0
    ground.group.add(lod)
    levels.push(lod)
  }
  // Share the contact channel with scene props, including later replacements.
  const contact={shade(x,z){
    const u=Math.floor((x-x0)*64), v=Math.floor((z-z0)*64)
    const h=heights[v*stride+u] || 0
    return .78*h/(.004+h)
  }}
  const {setContacts}=ground
  ground.setContacts=inputs=>setContacts([...inputs,contact])
  ground.setContacts(options.contacts??[])
  const {dispose,setWetness}=ground
  function wet(v){
    material.roughness=.91-.64*v
    material.color.setScalar(1-.48*v)
  }
  wet(ground.uniforms.gWet.value)
  ground.setWetness=v=>{setWetness(v);wet(ground.uniforms.gWet.value)}
  ground.dispose=()=>{
    for(const lod of levels){
      for(const child of lod.children) child.dispose()
      lod.removeFromParent()
    }
    for(const geo of shapes.values()) geo.dispose()
    releaseRoots?.()
    material.dispose()
    dispose()
  }
  return ground
}
