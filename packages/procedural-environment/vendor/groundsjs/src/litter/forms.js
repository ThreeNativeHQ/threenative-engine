// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for detailed leaf margins and adjustable sampling along bent stalks.
import { BufferGeometry, Float32BufferAttribute } from 'three'

export function spineBend(t,variant,wood){
  const amplitude=wood?.025+.021*variant:.036
  // A local kink where a side shoot broke off, shared with settling.
  const scar=.26+.19*variant
  // Ease into the break along a short stretch of compressed wood.
  const u=Math.max(0,1-Math.abs(t-scar)*4.5)
  const kink=wood?.047*u*u*(3-2*u):0
  return kink+amplitude*Math.sin((5+variant*2.7)*t+variant)*Math.sin(Math.PI*t)
}

// A crushed node turns the free end away from the original shaft.
export function strawBend(t,variant){
  const node=.41+.11*variant
  const offset=Math.max(0,t-node)
  return spineBend(t,variant,false)+(variant===1?-.42:.24)*offset
}

// Both the mesh and the settling pass use this fork centre line.
export function forkAt(i,variant,wood,far=false){
  const t=.14+i*.7/(wood?variant:far?6:10)+(wood?0:.026*Math.sin(i*7.7+variant))
  const reach=.16+.055*Math.sin(i*12+variant)
  const spread=(i%2?1:-1)*(.18-.011*i+.037*Math.sin(4*i+variant))
  return {t,reach,spread}
}

// Unit length along X. Each sweep closes around a cross section in YZ.
export function form(kind, far, variant, sheet = false, shaftSteps = 2) {
  // A second family shares the same vein axes but loses different
  // sectors of the margin, including one almost missing lateral lobe.
  const damaged=kind==='leaf' && variant>=3
  if(damaged) variant-=3
  let printRim
  const pos = [], rgb = [], indices = [], grainUV=[]
  function sweep(n, sides, section) {
    const start = pos.length / 3
    // The thin sheet needs just the upper half, including both margins.
    const columns=sheet?sides/2+1:sides
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j < columns; j++) {
        const angle=j*2*Math.PI/sides-(sheet?Math.PI/2:0)
        const [x,y,z,c] = section(i/n, angle, j)
        pos.push(x,y,z)
        if(kind==='wood') grainUV.push(i/n,Math.sin(j*2*Math.PI/sides+.34))
        if(sheet) {
          // Keep the vein on the arched midrib, even in a twisted blade.
          const across=Math.sin(angle)
          grainUV.push(Math.max(Math.abs(across),Math.abs(2*i/n-1)**6),
            z-.038*Math.sin(Math.PI*i/n)*Math.sin(5*i/n+variant))
        }
        rgb.push(c,c,c)
        const a = start + i*columns+j, b = j+1 === columns ? a-j : a+1
        // Remove matching upper and lower faces around eaten margins.
        const torn=kind==='rot'&&!far&&(
          (i===6+variant||i===7+variant)&&j>=3&&j<=6 ||
          (i===12-variant||i===13-variant)&&j>=9&&j<=12 ||
          i===10&&(j===2||j===7))
        if (i&&!torn&&(!sheet||j+1<columns)) indices.push(a-columns,b-columns,a, a,b-columns,b)
      }
    }
    if (sheet) return
    for (let j=1; j<sides-1; j++) {
      const end=start+n*sides
      indices.push(start,start+j+1,start+j,end,end+j,end+j+1)
    }
  }
  const bendAt=t=>kind==='straw'?strawBend(t,variant):spineBend(t,variant,kind==='wood')
  function stick(x,z,dx,dz,r,h=0) {
    const length = Math.hypot(dx,dz)
    sweep(far?(kind==='wood'?5:shaftSteps):kind==='thuja'?4:kind==='wood'&&length===1?18:9,far?3:kind==='thuja'?4:7,(t,a)=>{
      const radius=r*(1-(kind==='wood'?.26+.18*variant:.46)*t)*(1+.12*Math.sin(16*t+variant+3*a))
      // Water abrades one face and exposes a pale strip of sapwood.
      const wear=kind==='wood'?Math.max(0,Math.cos(a+.68*Math.sin(7*t)+variant))**4
        *Math.sin(Math.PI*t)**.7:0
      // A longitudinal split opens at the snapped end and cuts
      // through one side of the shaft. Keep the intact lip proud.
      const split=kind==='wood' && length===1
        ? Math.max(0,Math.cos(a-variant*1.76-.4*Math.sin(t*7)))**5
          *Math.max(0,1-t*3.1)**.68 : 0
      const w=radius*(1-.38*wear-.79*split)
      const bend=length*bendAt(t)+w*Math.sin(a)
      return [x+t*dx+split*r*1.52+(t===1?r*(kind==='straw'?3:.9)*Math.sin(5*a+variant):0)-bend*dz/length,h+r+w*Math.cos(a)+r*.5*Math.sin(7*t),z+t*dz+bend*dx/length,
        .82+.21*Math.cos(a)+.21*Math.sin(5*a+variant+3*t)+.64*wear-.57*split]
    })
    if(kind==='wood' && length===1 && !far){
      // A broken lateral shoot leaves a raised collar around a dark,
      // recessed core. Build it on the deformed shaft, not its chord.
      const station=.63-.13*variant
      const angle=.76*Math.cos(4*variant)
      const ny=Math.cos(angle),nz=Math.sin(angle)
      const radius=r*(1-(.26+.18*variant)*station)
      sweep(5,9,(s,b)=>{
        const crown=Math.sin(Math.PI*s)**2
        const reach=radius*(1.45-1.41*s)*Math.cos(b)
        const t=station+1.6*reach
        const side=radius*(1.15-1.11*s)*Math.sin(b)
        const depth=radius*(.51+.65*s+.70*crown+.074*Math.sin(b*3))
        return [t-.5,r+.5*r*Math.sin(7*t)+depth*ny-side*nz,
          bendAt(t)+depth*nz+side*ny,.45+.86*crown-.23*s]
      })
      // Detached splints curl away from the split in unequal strips.
      for(let j=0;j<3;j++){
        const a=variant*1.76+(j-1)*.39
        const reach=.08+.054*j
        sweep(5,3,(s,b)=>{
          const t=reach*(1-s)
          const hair=r*(.19-.145*s)
          const out=r*(.67+.78*s*s+.26*Math.cos(j))
          return [t-.5-.037*s,r+out*Math.cos(a)+hair*Math.cos(b)+r*.5*Math.sin(7*t),
            bendAt(t)+out*Math.sin(a)+hair*Math.sin(b),.92+.48*s+.11*j]
        })
      }
      // A sliver peels away from the crown. Its pale underside is
      // exposed along a jagged split that follows the stick spine.
      sweep(9,6,(s,a)=>{
        const t=.23+.12*variant+.29*s
        const w=r*(1-(.26+.18*variant)*t)
        const edge=Math.sin(a)
        const lift=w*(.93+s*s*(.61+.28*variant))
        const rip=.016*edge*Math.sin(s*9+variant)*s
        return [t-.5+rip,r+lift+r*.5*Math.sin(7*t)+.06*w*Math.cos(a),
          bendAt(t)+w*(.44*edge+.23*Math.sin(s*6+variant)),1.24+.52*s-.41*Math.cos(a)]
      })
    }
    if(!far && length===1 && (kind==='wood'||kind==='straw') && variant!==0){
      // Split fibres start inside the butt and fan out beyond the break.
      for(let j=0;j<variant+1;j++){
        const a=2.4*j+variant
        const reach=r*(1.4+3.1*Math.sin(5*a)**2)
        sweep(2,3,(t,b)=>{
          const w=r*(.53+.54*t)
          const fibre=r*.29*(1-.94*t)
          const u=(1-t)*r*.65
          return [x+u-t*reach,r+w*Math.cos(a)+fibre*Math.cos(b),
            z+w*Math.sin(a)+fibre*Math.sin(b),.84+.86*t+.19*Math.cos(b)]
        })
      }
    }
  }
  if(kind==='leaf'){
    // Five pointed lobes with smaller teeth along each margin.
    // Half-outline sampled every six degrees from the long terminal
    // point to the basal sinus. Short basal lobes flank the stalk.
    const margin=[.81,.63,.61,.66,.48,.51,.37,.34,.47,.54,.52,.67,.53,.45,.48,.36,
      .26,.32,.4,.39,.45,.33,.31,.25,.24,.21,.17,.13,.09,.07,.058]
    const count=far&&!sheet?30:60
    const rings=far?2:6
    const centre=pos.length/3
    pos.push(-.16,.008,0)
    if(sheet) grainUV.push(0,0)
    rgb.push(.85,.76,.58)
    const rim=centre+rings
    if(!far||sheet) printRim=Array.from({length:count},(_,i)=>rim+i*rings)
    for(let i=0;i<=count;i++){
      const a=i/count*Math.PI*2
      // Vein axes pass through the long point and the two pairs of
      // lateral points at outline samples 11 and 20.
      const angle=Math.min(a,2*Math.PI-a)
      const delta=Math.min(angle,Math.abs(angle-11*Math.PI/30),Math.abs(angle-20*Math.PI/30))
      const lobe=Math.exp(-22*delta*delta)
      const serration=.027*Math.sin((16+variant*3)*a+variant)
      const tooth=far?0:serration-.055*Math.max(0,Math.sin(7*a+variant))**6
      // Split one margin down toward the midrib. Leave a small bridge
      // at the base of each tear to keep the surface connected.
      const tear=damaged?
        (.17+.08*variant)*Math.max(0,Math.cos(a-.86-variant*1.54))**(9+variant*19)
        +.12*Math.max(0,Math.cos(a-5.31+variant))**85:variant===1?Math.max(0,Math.cos(a-1.92))**180*.26
        +Math.max(0,Math.cos(a-4.9))**80*.13:0
      const k=Math.round(Math.min(i,count-i)*60/count)
      // Unequal expansion either side of the petiole. Leave the
      // central point intact while one lateral lobe stays stunted.
      const flank=Math.sin(a)
      const wing=.5+.5*Math.cos(variant*2.7+flank*1.65)
      const growth=1-(.11+.32*wing)*Math.exp(-45*(angle-1.15)**2)
        +.19*flank*Math.sin(variant+angle)
      const radius=Math.max(.045,margin[k]*(sheet?.45+.55*growth:growth)-tear*(sheet?.42:1)+tooth*.6)*
        (1+.075*Math.sin(3*a+variant)+.04*Math.sin(9*a))
      for(let j=1;j<=rings;j++){
        const t=j/rings
        const reach=radius*t
        const x=reach*Math.cos(a)
        const z=reach*Math.sin(a)
        const fold=.016+.023*variant+.038*Math.sin(a*3+variant)+.034*Math.cos(a*2+variant)
        const roll=damaged?.72*Math.max(0,Math.cos(a+variant))*t**3:
          variant===2?Math.max(0,Math.sin(a+.7))*t**3:0
        // A crisp dry lobe bends back over the neighbouring blade.
        const hook=variant===2?Math.max(0,Math.cos(a-1.11))**6*t**4:0
        // Fan folds radiate from the petiole. The rib stays raised
        // inside each lobe while the tissue sags on either side.
        const pleat=(.028+.013*variant)*Math.sin(t*Math.PI)*(lobe-.43)
        const curl=Math.max(0,fold)*t*t+.17*roll+.29*tear*t*t+.115*hook
          +pleat+.024*Math.sin(t*Math.PI)
        const rimTurn=(damaged||variant===2)?Math.max(0,Math.sin(4*a+variant))**4*t**9:0
        const pinch=1-.12*rimTurn-.37*hook-.29*roll-(.035+.06*variant)*t**3*(1+Math.sin(a+variant))
        const spread=sheet?.78+.22*pinch:pinch
        pos.push(x*spread-.16,.008+curl+.069*rimTurn+.011*t*(2*lobe-1),z*spread)
        if(sheet) grainUV.push(t,z*spread)
        const c=.79+.46*lobe+.12*Math.sin(a*7+t*4)-.11*t
        rgb.push(c,c,c)
        if(i){
          const p=pos.length/3-1,q=p-rings
          if(j===1) indices.push(centre,p,q)
          else indices.push(q-1,p,q,q-1,p-1,p)
        }
      }
    }
    if(!far){
      for(let i=0;i<=count;i++){
        const a=rim+i*rings, b=pos.length/3
        pos.push(pos[3*a],pos[3*a+1]-.004,pos[3*a+2])
        rgb.push(.34,.26,.17)
        if(i) indices.push(a-rings,a,b,b,b-1,a-rings)
      }
      // The dry stalk thickens at its torn heel and bows back to
      // the petiole junction. Keep its span identical to settling.
      const span=.48+.045*variant
      sweep(10,6,(t,b)=>{
        const w=.007+.009*(1-t)**7+.004*t**3
        return [-.16-span*(1-t),.009+.037*Math.sin(t*Math.PI)+w*Math.cos(b),
          (.028-.034*variant)*Math.sin(t*Math.PI)+w*Math.sin(b),.58+.52*t+.17*Math.cos(b)]
      })
    }
  } else if(kind==='oak'||kind==='lime'||kind==='beech'){
    // A pinched cross section follows the rib. Its two faces meet at
    // the teeth and turn upward independently on each side.
    const oak=kind==='oak',lime=kind==='lime'
    const steps=sheet?20:far?10:36
    if(sheet) printRim=Array.from({length:steps*2},(_,i)=>i<steps?i*5+4:(2*steps-i)*5)
    sweep(steps,sheet?8:far?4:10,(t,a)=>{
      const u=Math.sin(a),s=Math.sign(u)
      const envelope=Math.sin(Math.PI*t)
      // Each side has a different spacing and depth of the sinuses.
      const offset=variant*1.73+s*.88
      const axis=t+.022*Math.sin(13*t+offset)*envelope
      const lobes=.5+.5*Math.cos((28+4*variant)*axis+offset)
      const width=oak?(.16+.13*t)*envelope**.41*(1-(.46+.14*Math.sin(9*t+offset))*lobes**2)
        :lime?.39*envelope**.54*(sheet?1.13-.49*t:1.34-.93*t)
        :.27*envelope**.74*(1.03-.13*t)
      const heart=lime?(sheet?.086:.26)*Math.sin(Math.PI*Math.min(1,t*2.7))**.56*u*u*(1+.18*s):0
      const teeth=sheet?(.016+.007*Math.sin(offset+21*t))*Math.cos(steps*Math.PI*t)*u**6
        :far||oak?0:(lime?.021:.011)*Math.cos(axis*96+offset)
        -.058*Math.max(0,Math.cos((t-.34)*8+offset))**18
      const z=u*(width+teeth*envelope)+.038*envelope*Math.sin(5*t+variant)
      const cup=(.029+.021*variant)*u*u*envelope
      const h=.012+.005*Math.cos(a)+cup+.031*(t-.37)**2
      // Dry lamina folds around the midrib. Roll one side past
      // vertical, leaving the other margin in contact with the bed.
      // Oak dries into a trough, lime twists around the stalk and
      // the narrow beech blade rolls over the opposite margin.
      const crest=oak?1.38+.45*Math.sin(7*t):lime?1.12+.92*t:1.97-.61*t
      const outer=kind==='beech'?u<0:u>0
      const bend=sheet?(.16+.24*variant)*(.58+.42*Math.sin(5*t+offset))*(outer?1:.56)*u*u
        :variant===2?(outer?crest:.28+.25*Math.sin(t*5))*(.74+.26*envelope)
        :variant===1?.36*t*t*(1+.68*s):0
      const lift=Math.abs(z)*Math.sin(bend)+.027*variant*t**4
      return [t-.5-heart,h+lift,z*Math.cos(bend),.91+.19*Math.cos(a)+.13*Math.sin(t*37+u*3)]
    })
    if(!far){
      const stalk=lime?.34:oak?.12:.17
      stick(-.5-stalk,0,stalk,0,.011,.004)
    }
  } else if(kind==='crumb'){
    // Brittle scraps retain one pointed tip or a curled broken edge.
    for(let i=0;i<(far?2:7);i++){
      const phase=i*2.4+variant
      const u=Math.cos(phase),v=Math.sin(phase)
      const reach=.055+.19*Math.sin(7*phase)**2
      sweep(far?1:3,3,(t,a)=>{
        const x=reach*(t-.5)
        const z=reach*(.42-.29*t)*Math.sin(a)
        return [.37*u+x*v-z*u,.016+.014*Math.cos(a)+z*z*5,
          .32*Math.sin(phase*3)+x*u+z*v,.68+.28*Math.sin(i)+.33*t]
      })
    }
  } else if(kind==='petal' && variant===0){
    // Torn corolla fragments collect in small tangles below whole cups.
    for(let i=0;i<(far?4:12);i++){
      const a=i*2.4
      const x=.53*Math.cos(a),z=.39*Math.sin(3*a)
      const u=Math.cos(5*a),v=Math.sin(5*a)
      sweep(far?1:3,4,(t,b)=>{
        const edge=Math.sin(b)
        const w=edge*(.042+.067*t)
        const reach=(t-.5)*(.32+.19*u)+.06*edge*edge
        return [x+reach*u-w*v,.012+.008*Math.cos(b)+.03*t*t+.029*edge*edge,
          z+reach*v+w*u,.68+.28*t+.16*Math.cos(a+b)]
      })
    }
  } else if(kind==='petal' && (variant===1||variant>=3)){
    // Fallen four- and five-petal flowers, with curled notched tips.
    const count=variant===3?4:5
    for(let i=0;i<count;i++){
      if(variant===4 && (i===1||i===2)) continue
      const a=i*6.28318530718/count+.19*Math.sin(i*7+variant)
      const u=Math.cos(a),v=Math.sin(a)
      sweep(far?2:5,far?4:6,(t,b)=>{
        const side=Math.sin(b)
        const r=(.39+.083*Math.sin(i*3+variant))*t+.04*t*t*side*side
        // Split the distal edge into two lips around a narrow sinus.
        const torn=variant===3||i===0
        const sinus=torn?.082*t**4*Math.cos(b)**6:0
        const w=(variant===3?.21:.152)*side*Math.sin(Math.PI*t*.93)**.62
          *(1+.23*Math.cos(5*i+variant)+.13*side)
        const cup=variant===4?.23:.04+.08*Math.sin(i*4)**2
        return [(r-sinus)*u-w*v,.016+.009*Math.cos(b)+cup*t*t+.052*t*side*side,
          (r-sinus)*v+w*u,.61+.59*t+.13*Math.cos(i)]
      })
    }
    sweep(3,6,(t,b)=>[.12*(t-.5),.05+.049*Math.cos(b),
      .074*Math.sin(b),.47+.25*t])
    if(!far) for(let j=0;j<7;j++){
      // Fine stamens break the round central disc.
      const a=j*2.4,x=.058*Math.cos(a),z=.058*Math.sin(a)
      const h=.11+.064*Math.sin(j*5)**2
      sweep(3,3,(t,b)=>{
        const w=t>.8?.024:.008
        return [x*(1+t)+w*Math.cos(b),.052+h*t,z*(1+t)+w*Math.sin(b),.64+.44*t]
      })
    }
  } else if(kind==='petal'){
    // A pinched base opens into a cupped outer lip.
    sweep(far?4:9,far?4:8,(t,a)=>{
      const u=Math.sin(a)
      const width=(.1+.32*t)*Math.sin(Math.PI*t)**.38
      const curl=(.035+.06*variant)*t*t
      return [t-.5-.085*t*u*u,.015+.009*Math.cos(a)+curl+.071*u*u*t,
        u*width+.084*t*t*Math.sin(variant*3+1),.93+.18*u-.21*t]
    })
  } else if(kind==='rot') {
    const curl=.034+.019*variant
    sweep(far?4:18,far?4:14,(t,a,j)=>{
      const u=far?Math.sin(a):[0,.03,.35,.68,.94,1,1,.6,0,-.6,-1,-1,-.68,-.35][j]
      const w=.38*Math.pow(Math.sin(Math.PI*t),.68)
      // Decay bites in from opposite sides, leaving the central rib
      // intact and thinning the margin around larger missing sections.
      const centre=u<0?.29+.084*variant:.69-.063*variant
      const bite=Math.exp(-((t-centre)**2)/.0027)*Math.abs(u)**2
      const lobe=(variant===0?1:.8+(.12+.054*variant)*Math.sin((14+variant*3)*t+variant*.4))
        +.069*Math.sin(t*67+variant+u*3)-.38*bite
      const fold=kind==='rot'?Math.max(0,Math.abs(u)-.58)*Math.sin(11*t+variant)*.17:0
      return [t-.5-(.05+.075*variant)*u*u*t,Math.abs(fold)+.006+curl*(u*u+2*(t-.46)**2)+.014*Math.sin(t*7)*u*(1-u*u*.5)+
        (far?.006*Math.cos(a):j===0?.006:j>=6&&j<=10?-.004:0),u*w*lobe,
        j===0?1.55:.91+.21*Math.sin(t*31+u*5+variant)-.15*Math.abs(u)-.21*bite]
    })
    if (!far) {
      stick(-.74,0,.32,0,.009)
      // Fine vascular strands bridge a missing section of tissue.
      if(variant>0) for(const side of [-1,1]){
        const gap=side<0?.29+.084*variant:.69-.063*variant
        for(let i=0;i<2;i++){
          sweep(4,3,(s,a)=>{
            const t=gap-.11+s*(.14+.027*i)
            const width=.005*(1-.76*s)
            const v=s*(.87+.08*i)
            return [t-.5+.022*i,
              .013+curl*(v*v+2*(t-.46)**2)+width*Math.cos(a),
              side*v*.38*Math.sin(t*Math.PI)**.68+width*Math.sin(a),1.35+.24*Math.cos(a)]
          })
        }
      }
    }
  } else if (kind==='duff'){
    // Overlapping pairs of shed needles, with a much sparser far silhouette.
    for(let i=0;i<(far?5:22);i++){
      const a=i*2.39996+variant*.83
      // A broken spray keeps a common attachment line, then fans out
      // towards the tips. Loose pairs fill the space between sprays.
      const attached=i%3!==0 && variant!==0
      const x=attached?.035*((far?i*5:i)-11):.41*Math.cos(a*4)
      const z=attached?.064*Math.sin(7*x+variant):.36*Math.sin(7*a)
      const reach=.17+.28*Math.sin(a*3)**2
      for(const side of [-1,1]){
        const yaw=(attached?(i%2?1:-1)*(.51+.57*(x+.4)):a)+(.045+.24*Math.cos(i*7+variant)**4)*side
        const reachScale=side===1 && i%4===variant?.53:1
        const base=pos.length/3
        for(let j=0;j<=2;j++){
          const t=j/2,r=t*reach*reachScale
          const bend=.024*side*Math.sin(t*Math.PI)
          const width=(far?.014:.006)*(1-.91*t)
          for(const s of [-1,1]){
            const offset=bend+width*s
            pos.push(x+r*Math.cos(yaw)-offset*Math.sin(yaw),
              .007+.009*Math.sin(i+3*t)+.014*t,z+r*Math.sin(yaw)+offset*Math.cos(yaw))
            const c=.75+.31*Math.cos(a*2)+.18*s
            rgb.push(c,c*.88,c*.73)
          }
          if(j){
            const k=base+j*2
            indices.push(k-2,k-1,k,k,k-1,k+1)
          }
        }
      }
    }
  } else if (kind==='splinters') {
    // Comminute the lower layers into chips that share the same wash line.
    for(let i=0;i<(far?3:12);i++){
      const phase=i*2.39996+variant*3
      const x=.38*Math.cos(phase), z=.23*Math.sin(phase*3)
      const reach=.07+.18*Math.cos(phase*4)**2
      const yaw=.95*Math.sin(phase*7)
      sweep(far?1:3,3,(t,a)=>{
        const u=(t-.5)*reach
        const w=.013*Math.sin(a)*(1-.64*t)+.014*Math.sin(t*4+phase)
        return [x+u*Math.cos(yaw)-w*Math.sin(yaw),.012*(1+Math.cos(a))+.006*i%0.015,
          z+u*Math.sin(yaw)+w*Math.cos(yaw),.84+.32*Math.cos(phase+a)]
      })
    }
  } else if (kind==='bark') {
    sweep(far?3:12,far?4:10,(t,a)=>{
      const u=Math.sin(a)
      return [t-.5+.084*Math.sin(a*7+variant)+.045*Math.sin(a*3),.02+.055*u*u+.018*Math.cos(a)+.012*Math.sin(13*t+a),.155*u*(1-.48*t+.16*Math.sin(24*t+variant)),.75+.29*Math.sin(a*13+t)]
    })
  } else if (kind==='chip') {
    sweep(far?2:6,4,(t,a)=>[t-.5+.06*Math.sin(5*a+variant),.035*(1+Math.cos(a)),.19*Math.sin(a)*(1-.48*t),.84+.25*Math.cos(3*a+t)])
  } else if(kind==='husk'){
    // Small paired bracts form a broken strand below the petals.
    // Dense tangles, a broken pair and a trail of detached bracts.
    const count=variant===0?(far?1:2):variant===1?(far?4:9):(far?8:23)
    for(let i=0;i<count;i++){
      const a=i*2.39+variant
      const x=.42*Math.cos(a*1.7)
      const z=(variant===1?.12:.36)*Math.sin(a*3.2)
      const u=Math.cos(a),v=Math.sin(a)
      const reach=.08+.27*u*u
      sweep(far?1:3,3,(t,b)=>{
        const w=.041*(1-.66*t)*Math.sin(b)
        const d=reach*(t-.5)
        return [x+u*d-w*v,.012+.01*Math.cos(b)+.03*t*t,z+v*d+w*u,.72+.57*t+.24*v]
      })
    }
  } else if (kind==='seed'){
    sweep(far?3:6,far?4:6,(t,a)=>{
      const w=.132*Math.sin(Math.PI*t)**.68
      return [t*.36-.5,.094+.73*w*Math.cos(a),w*Math.sin(a),.73+.19*Math.cos(a)]
    })
    sweep(far?3:7,4,(t,a)=>{
      const wing=.18*Math.sin(t*Math.PI)**.55
      return [t*.84-.34,.093+.012*Math.cos(a)+.11*t*t,
        wing*Math.sin(a)+t*.13,1.44+.26*Math.sin(3*t+a)]
    })
  } else if (kind==='cone') {
    // Spiral scales project from a smaller woody core. Each hood
    // starts inside the cone, then flares over the preceding turn.
    if(!far) for(let j=0;j<39;j++){
      const t=.08+.79*j/39
      const a=j*2.399963+variant
      const u=Math.cos(a),v=Math.sin(a)
      const w=.27*Math.sin(Math.PI*t)**.52
      const open=(.19+.15*variant)*Math.sin(Math.PI*t)**2
      const twist=.035*Math.cos(17*j)
      const base=pos.length/3
      for(const [run,out,side,c] of [[0,.54,0,.37],[.12,.93,-.33,.81],
        [.12,.93,.33,.79],[.16,1.19+open,twist,1.94],[.21-.11*open,1.07+open,twist,1.62]]){
        pos.push(t-.5+run,.31+w*(out*u-side*v),w*(out*v+side*u))
        rgb.push(c,c*.93,c*.81)
      }
      indices.push(base,base+1,base+3,base,base+3,base+2,
        base+1,base+4,base+3,base+3,base+4,base+2)
    }
    sweep(far?3:9,far?4:8,(t,a,j)=>{
      const w=(far?.27:.185)*Math.sin(Math.PI*t)**.52*(1+.11*Math.sin(t*49+j*3))
      return [t-.5,.31+w*Math.cos(a),w*Math.sin(a),.8+.32*Math.sin(t*49+j*3)]
    })
  } else {
    const radius={wood:.019,needle:.012,thuja:.021,chip:.14,straw:.009}[kind]
    stick(-.5,0,1,0,radius)
    if(kind==='straw'){
      // Folded blades are still joined at the node of a collapsed stalk.
      for(let j=0;j<(far?1:1+variant);j++){
        const node=.11+.06*variant+j*.19
        const reach=.22+.17*Math.cos(4*j+variant)**2
        const side=(j+variant)%2?1:-1
        sweep(far?4:14,far?4:8,(t,a)=>{
          // A broad sheath flattens into a ribbon, then turns edge-on
          // at the break. Rotate its cross section around the midrib.
          const split=Math.max(0,t-.65)
          const blade=(.014+.022*Math.sin(j+variant)**2)*(1-t**3)
            *(1-.35*Math.sin(16*t+j)**6)
          const twist=.34*Math.sin(t*5+j)+1.4*Math.max(0,t-.36)*variant
          // Keep a raised keel down the centre of each flattened sheath.
          const keel=.24*blade*(1-Math.abs(Math.sin(a)))**2
          const edge=blade*Math.sin(a)
          const w=edge*Math.cos(twist)-(.002*Math.cos(a)+keel)*Math.sin(twist)
          // Wrap the base around the bent culm before the blade
          // separates. Ease the crease over several cross sections.
          const release=Math.min(1,t*3.5)
          const join=release*release*(3-2*release)
          const fold=t-.31-.14*variant
          const kink=.5*(fold+Math.sqrt(fold*fold+.004))
          const u=node+t*reach-.11*kink
          const x=u-.5-.043*split*(1+Math.sin(a))
          const z=bendAt(u)+(bendAt(node)-bendAt(u))*join
            +side*join*(.056*t+.16*kink+.016*Math.sin(t*5)*variant)+w
          const y=.009+.0045*Math.sin(u*7)*(1-t)+(.013+.019*variant)*Math.sin(t*3.1)
            +(.002*Math.cos(a)+keel)*Math.cos(twist)+edge*Math.sin(twist)-.004*kink
          return [x,y,z,.71+.34*Math.cos(a)+.21*Math.sin(t*7)]
        })
      }
    }
    if(kind==='straw' && variant===2){
      // A ragged seed head retains a few alternating husks. The long
      // awns follow the bent shaft instead of radiating from its base.
      for(let j=0;j<(far?3:9);j++){
        const s=j%2?1:-1
        const joint=.74+j*(far?.074:.027)
        const reach=.062+.054*Math.sin(j*13)**2
        sweep(far?2:5,3,(t,a)=>{
          const w=.011*Math.sin(Math.PI*Math.min(1,t*1.45))+.0015*(1-t)
          const u=joint+reach*t
          return [u-.5,.009+.019*t+w*Math.cos(a),
            bendAt(Math.min(1,u))+s*.051*t+w*Math.sin(a),.73+.56*t+.15*Math.cos(a)]
        })
      }
    }
    if(kind==='straw' && variant===1 && !far){
      stick(.29,bendAt(.79),.22,-.064,.004,.004)
      stick(.33,bendAt(.83),.14,-.079,.003,.006)
    }
    if(kind==='thuja'&&!far){
      // Opposite pairs overlap along the central stem, alternating
      // between the flanks and the upper face of the flattened spray.
      for(let j=0;j<20;j++){
        const t=.045+j*.044
        const base=pos.length/3
        const side=j%2?1:-1
        const width=.037*(1-.5*t)
        const y=.028+.011*Math.sin(7*t)
        const x=t-.5,z=bendAt(t)
        pos.push(x,y,z, x+.041,y-.008,bendAt(t+.041)+side*width,
          x+.10,y+.006,bendAt(t+.10)+side*width*.4,
          x+.052,y+.021,bendAt(t+.052)+side*width*.34)
        rgb.push(.37,.31,.29, .94,.88,.81, 1.53,1.31,1.18, 1.18,1.11,1.)
        indices.push(base,base+1,base+3,base+1,base+2,base+3,base,base+3,base+2)
      }
    }
    if(kind==='thuja'||kind==='wood'&&variant>0){
      const count=kind==='wood'?variant:far?6:10
      for(let i=0;i<count;i++){
        const {t,reach,spread}=forkAt(i,variant,kind==='wood',far)
        const h=radius*(.36+.5*Math.sin(7*t))
        stick(t-.5,bendAt(t),reach,spread,radius*.64,h)
        if(kind==='thuja'&&far){
          // A keeled envelope holds the silhouette of the overlapping
          // scale pairs when a branchlet is only a few pixels wide.
          const start=pos.length/3
          for(let k=0;k<=4;k++){
            const along=k*.27,curve=bendAt(along)
            const x=t-.5+reach*along-curve*spread
            const z=bendAt(t)+spread*along+curve*reach
            const half=.13*Math.sin(along*2.88)**.64
            for(let s=-1;s<=1;s++){
              pos.push(x-s*half*spread,h+(s?.015:.033),z+s*half*reach)
              const c=s?.82:1.32
              rgb.push(c,c*.95,c*.84)
            }
            if(k) for(let j=0;j<2;j++){
              const i=start+k*3+j
              indices.push(i-3,i,i+1,i+1,i-2,i-3)
            }
          }
        }
        if(kind==='thuja'&&!far){
          // Alternating scale leaves lie against each branchlet.
          for(let k=1;k<=8;k++){
            const along=k/10
            const side=k%2?1:-1
            const curve=bendAt(along)
            const x=t-.5+reach*along-curve*spread
            const z=bendAt(t)+spread*along+curve*reach
            const start=pos.length/3
            // A keeled scale wraps the shoot and overlaps the next pair.
            const tip=h+radius*(.75+.32*Math.sin(7*along))
            const wing=side*(.14-.06*along)
            pos.push(x,tip,z,
              x+.13*reach-wing*spread,tip+.009,z+.13*spread+wing*reach,
              x+.31*reach,tip+.004,z+.31*spread,
              x+.15*reach,tip+.021,z+.15*spread)
            rgb.push(.34,.32,.28, 1.26,1.14,1.02, .78,.69,.63, 1.52,1.38,1.18)
            indices.push(start,start+1,start+3,start+1,start+2,start+3,start,start+3,start+2)
          }
        }
      }
    }
  }
  const geo=new BufferGeometry()
  if(printRim) geo.userData.printRim=printRim
  if(kind==='wood'||sheet) geo.setAttribute('uv',new Float32BufferAttribute(grainUV,2))
  geo.setAttribute('blade',new Float32BufferAttribute(new Float32Array(pos.length/3).fill(kind==='leaf'?3+variant/8:kind==='wood'?6:kind==='cone'?5:kind==='seed'||kind==='petal'||kind==='crumb'||kind==='husk'?4:+(['rot','oak','lime','beech'].includes(kind))),1))
  geo.setAttribute('position',new Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}
