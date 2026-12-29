// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { gravelContact } from './gravel-contact.js'
import { ivyLeaf } from './ivy.js'
import { rootFooting } from './footing.js'
import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three'

// Branches start on their parent's centre line and disappear under the bed.
export function roots(ground,material,rand,cx,cz,bedType) {
  const ivy=bedType==='ivy'
  const occlusion=bedType==='roots'?gravelContact(ground,cx,cz):null
  const pos=[],rgb=[],index=[],blade=[],uv=[]
  // Sample the actual shoulder paths before lofting the collar over them.
  const shoulders=[],tufts=[]
  const canopy=new Map()
  // Gravel fragments trapped at the shoulders. Loose grit keeps
  // the original substrate footing.
  function grit(x,y,z,phase,scale=1){
    const base=pos.length/3
    const radius=scale*(.004+.013*Math.cos(phase*7)**4)*(bedType==='crossing'?.78:1)
    occlusion?.stamp(x,z,radius)
    const lean=.34*Math.sin(phase*4)
    const exposed=.32+.27*Math.cos(phase*3)**2
    const c=.16+.26*Math.cos(phase*11)**2
    for(let i=0;i<2;i++) for(let j=0;j<6;j++){
      const a=phase+j*Math.PI/3
      const r=radius*(1-.44*i+.23*Math.sin(5*j+phase))
      pos.push(x+r*Math.cos(a)+i*radius*lean,
        y+radius*((exposed+.29)*i-.36+.16*Math.sin(a*2)+i*lean*Math.cos(a)*.5),
        z+r*(.66+.23*Math.cos(phase))*Math.sin(a))
      uv.push(phase+r*Math.cos(a),r*Math.sin(a))
      blade.push(0)
      const value=c*(i?.94:.45)
      if(bedType==='crossing') rgb.push(value*.68,value*.54,value*.41)
      else rgb.push(value,value*.97,value*.92)
      const p=base+j,q=base+(j+1)%6
      if(i) index.push(p,p+6,q,q,p+6,q+6)
    }
    for(let j=1;j<5;j++) index.push(base+6,base+7+j,base+6+j)
  }
  function tube(x,z,angle,length,radius,order,parentY=null,overburden=0){
    const steps=48, sides=ivy?8:16
    const phase=rand()*6.28
    const rings=[]
    let previous=-1
    for(let i=0;i<=steps;i++){
      const t=i/steps
      if(bedType==='crossing' && order===2) angle+=.094*Math.sin(21*t+phase)-.043*Math.cos(8*t)
      else angle+=(ivy?.22:.088)*Math.sin(16*t+phase)+.21*(rand()-.5)
      if(i){
        x+=length*Math.cos(angle)/steps
        z+=length*Math.sin(angle)/steps
      }
      const floor=ground.at(x,z)
      if(floor===null) break
      // Constrict the exposed tip before burial so the ground cuts
      // through a fine feeder instead of across the thick shaft.
      const toe=.5+.15*Math.sin(phase*3)
      const fade=bedType==='roots'?Math.min(1,Math.max(0,(t-toe+.11)/.34)):0
      const taper=1-.81*fade*fade*(3-2*fade)
      const r=radius*taper*((1-t)**.81*(.91+.13*Math.sin(23*t+phase)))
      const sink=bedType==='crossing'&&order===2?r*(2.45*Math.exp(-16*t)+1.4*t**3):0
      // Soil covers feeder roots away from the sinuous worn centre.
      const track=x-cx-.18*Math.sin(4*(z-cz))
      const cover=bedType==='crossing'&&order<2
        ? r*(1.6-.99*Math.exp(-12*track*track)+.51*Math.sin(13*t+phase))*Math.min(1,t*9)
        : 0
      // Let tips dive under the bed while still thick. A fixed depth
      // term keeps the taper from surfacing again at its final vertex.
      const dive=bedType==='roots'?Math.max(0,(t-toe)*1.48)
        :bedType==='crossing'?Math.max(0,(t-.68-.08*Math.cos(phase))*4):0
      const burial=overburden+(radius*.61+.017)*dive*dive
      const natural=floor-sink-cover-burial+(ivy?r*(1.12+.74*Math.sin(t*32+phase))+.012*Math.sin(5*t+phase)**2:r*((bedType==='crossing'?-.11:-.04)+.48*Math.cos(t*14+phase))+.88*r*Math.exp(-10*t))
      // Seat each fork inside the parent. Excess height fades over
      // the first few centimetres as the branch follows the soil.
      const y=parentY===null?natural:natural+(parentY-natural)*Math.exp(-18*t)
      if(bedType==='roots' && order===2 && t<.44)
        shoulders.push({x:x-cx,z:z-cz,r,y:y-floor,t})
      if(order && (i===13||i===28||i===36))
        tube(x,z,angle+(i===28?-1:1)*(.45+rand()),length*.43,r*.56,order-1,y,burial)
      // Pairs of adventitious roots pin the older nodes into the bed.
      if(ivy && i%6===0 && t<.82){
        for(const side of [-1,1]){
          const start=pos.length/3
          for(let j=0;j<=5;j++){
            const s=j/5,run=side*(.013*s+.004*Math.sin(5*s))
            const w=r*.48*(1-.82*s)
            for(let k=0;k<4;k++){
              const a=k*Math.PI/2
              pos.push(x-run*Math.sin(angle)+w*Math.cos(a),
                y+(.003-r)*Math.sin(s*Math.PI)-(y-floor+.008)*s,
                z+run*Math.cos(angle)+w*Math.sin(a))
              rgb.push(.102,.049,.024)
              uv.push(s*.026,w*Math.sin(a))
              blade.push(-1)
              const p=start+4*j+k,q=start+4*j+(k+1)%4
              if(j) index.push(p-4,q-4,p,p,q-4,q)
            }
          }
        }
      }
      // Stagger immature leaves toward the tip. Leave a bare internode
      // along the older runner and break the regular alternating cadence.
      if(ivy && i>0 && (i%2===0 || (i%7===1 && t<.69)) && Math.sin(phase+i*1.78) > -.71){
        // New growth forms a smaller, paler cohort near shoot tips.
        const young=t>.68+.13*Math.cos(phase) || (!order && t>.43)
        const age=.5+.5*Math.cos(phase+i*.69)
        const side=i%4?1:-1
        const yaw=angle+side*(1.16+.42*Math.cos(i+phase))
        // Established nodes hold broad blades, with a much smaller flush
        // of new leaves at the runner tip.
        const size=young?.013+.032*age:.039+.069*Math.sqrt(age)
        // Search three positions along the petiole arc. Prefer gaps
        // over stacking every new blade directly above its neighbour.
        let best=Infinity,heading=yaw
        for(const offset of [0,.48,-.48]){
          const a=yaw+offset
          let score=Math.abs(offset)*.01
          const dx=size*Math.cos(a),dz=size*Math.sin(a)
          for(const d of [.35,.72,1.05]){
            // Probe both lateral lobes as well as the midrib.
            const reach=d===1.05?.16:d===.72?.42:.29
            for(let s=-1;s<=1;s++){
              const col=Math.floor((x+d*dx-s*reach*dz)*32)
              const row=Math.floor((z+d*dz+s*reach*dx)*32)
              const cover=Math.max(0,(canopy.get(row*1024+col)??y)-y)
              score+=cover*(s===0?.46:.27)
            }
          }
          if(score<best){best=score;heading=a}
        }
        const centre=ivyLeaf(pos,rgb,index,uv,x,y,z,heading,size,phase+i,Math.min(.58,best/(2.4*size)),young)
        // A tilted side lobe can still fall below the sampled canopy.
        // Raise the blade as a unit and extend its attached stalk gradually.
        let clearance=0
        for(let j=centre*3;j<pos.length;j+=9){
          const key=Math.floor(pos[j+2]*32)*1024+Math.floor(pos[j]*32)
          const top=canopy.get(key)
          if(top!==undefined) clearance=Math.max(clearance,top+.001-pos[j+1])
        }
        const lift=Math.min(clearance,size*(young?.94:.61))
        if(lift>0){
          for(let j=centre-30;j<centre;j++) pos[3*j+1]+=lift*Math.floor((j-centre+30)/5)/5
          for(let j=centre*3;j<pos.length;j+=3) pos[j+1]+=lift
        }
        for(let j=centre*3;j<pos.length;j+=3){
          const key=Math.floor(pos[j+2]*32)*1024+Math.floor(pos[j]*32)
          canopy.set(key,Math.max(canopy.get(key)??-Infinity,pos[j+1]))
        }
        while(blade.length<pos.length/3) blade.push(2)
      }
      if((bedType==='roots'||bedType==='crossing') && order>0 && r>.012 && burial<r && i>5){
        for(let k=0;k<4;k++){
          const a=phase*5+i*13.73+k*5.4
          if(Math.cos(a*.34)<(bedType==='crossing'?.48:-.3)) continue
          const d=(k%2?1:-1)*(r+.009+.048*Math.sin(a)**4)
          const px=x-d*Math.sin(angle),pz=z+d*Math.cos(angle)
          const h=ground.at(px,pz)
          if(h===null) continue
          grit(px,h,pz,a)
          if(bedType==='crossing' && Math.abs(track)>.25 && Math.cos(9*a)>.64)
            tufts.push({x:px,z:pz,phase:a})
          // Fines lodge in the sheltered space behind a larger fragment.
          if(bedType==='roots' && Math.cos(7*a)**4>.26){
            for(let s=1;s<=10;s++){
              const bearing=a+2.4*s,offset=.008+.005*s
              const gx=px+offset*Math.cos(bearing),gz=pz+offset*Math.sin(bearing)
              const gy=ground.at(gx,gz)
              if(gy!==null) grit(gx,gy,gz,bearing,.41+.54*Math.sin(a+s)**2)
            }
          }
        }
      }
      const base=pos.length/3
      for(let j=0;j<sides;j++){
        const a=j*6.283185307179586/sides
        // Draw out knots along the fibre, then let neighbouring ridges
        // close over them. Avoid a continuous groove along the entire run.
        const knot=Math.sin(9*t+phase+2*a)
        const pocket=Math.max(0,Math.cos(5*a+phase+4*t))**4
          *Math.max(0,Math.sin(26*t+phase))**2
        const ridge=.052*Math.sin(5*a+3*knot)+.038*Math.cos(9*a+phase+19*t)
          +.048*rand()-.14*pocket
        // Compression wood builds up on one side of a bend. Carry
        // the raised lip around the shoulder and pinch the opposite side.
        const bulge=ivy?0:Math.exp(-((t-.34-.13*Math.sin(phase))**2)/.006)
        const lip=bulge*Math.cos(a-phase-5*t)
        const w=r*(1+ridge+.24*lip+.13*bulge)
        const side=w*Math.sin(a)
        {
          const shoulder=bedType==='roots'&&order===2?Math.exp(-((t-.12)**2)/.013):0
          const flare=parentY!==null&&!ivy?.46*Math.exp(-t*14):0
          const width=side*(1+.47*shoulder+flare)
          const crown=w*Math.cos(a)*(1+1.36*shoulder+flare)
          pos.push(x-width*Math.sin(angle),y+crown,z+width*Math.cos(angle))
        }
        const c=(.71+.12*lip+ridge*1.1+.44*rand())*(.64+.35*Math.cos(a))
        blade.push(ivy?-1:-2)
        uv.push(t*length+phase,Math.sin(a)*Math.sqrt(radius*.06))
        if(ivy) rgb.push(.34*c,.105*c,.062*c)
        else rgb.push(.17*c,.132*c,.097*c)
        const p=base+j,q=base+(j+1)%sides
        if(previous>=0) index.push(previous+j,previous+q-base,p,p,previous+q-base,q)
      }
      previous=base
      if(!ivy && order===2 && !burial) rings.push(base)
    }
    // A plate is lofted from consecutive root sections. Follow the
    // sampled bends even when a fork inserts geometry between rings.
    for(let i=2;i+3<rings.length;i++){
      for(let flank=-3;flank<3;flank++){
        if(Math.sin(phase+flank*19+i*2.7)<.52) continue
        const base=pos.length/3
        for(let j=0;j<=3;j++) for(let s=0;s<3;s++){
          const k=rings[i+j]+(flank+s+sides)%sides
          const ridge=s===1 && j>0 && j<3
          const h=ridge?.003+.0015*Math.cos(i+flank):-.001
          pos.push(pos[k*3],pos[k*3+1]+h,pos[k*3+2])
          const light=ridge?.77:.58
          rgb.push(.17*light,.132*light,.097*light)
          blade.push(-2)
          uv.push(uv[k*2],uv[k*2+1])
          const p=base+j*3+s
          if(s&&j) index.push(p-4,p-1,p-3,p-3,p-1,p)
        }
      }
    }
  }
  // A low fan of coarse gravel collects on the downstream side of
  // exposed bends. Match the sampled shoulder width, not a trunk ring.
  function gravelFans(){
    for(let i=0;i<shoulders.length;i++){
      const node=shoulders[i],prev=shoulders[i-1]
      if(node.t<.15||node.t>.41||Math.sin(i*2.39)<.53) continue
      const angle=Math.atan2(node.z-prev.z,node.x-prev.x)
      const u=Math.cos(angle),v=Math.sin(angle)
      const side=v>.15?1:-1
      // Tension cracks open across the compacted lip, tapering away
      // from the bend. Store them in the same local map as pebble AO.
      for(let k=0;k<64;k++){
        const t=k/63
        const along=.067*t+.01*Math.sin(13*t+i)+.003*Math.cos(32*t)
        const across=side*(node.r*.83+t*(.082+.036*Math.cos(i)))
        occlusion.stamp(cx+node.x+along*u-across*v,cz+node.z+along*v+across*u,.0048*(1-.82*t),1-t*t)
      }
      for(let j=0;j<25;j++){
        const along=.23*rand()**2
        const across=side*(node.r*(1.51+.7*rand())+.132*rand()-.044*along)
        const x=cx+node.x+along*u-across*v,z=cz+node.z+along*v+across*u
        const floor=ground.at(x,z)
        if(floor===null) continue
        const phase=rand()*6.28,scale=(.68+1.41*rand())*(1-2.7*along)
        grit(x,floor,z,phase,scale)
        // Rest angular chips against the upstream face of larger grains.
        if(along<.085 && scale>1.1){
          const radius=scale*(.004+.013*Math.cos(phase*7)**4)
          grit(x+.57*radius*u,floor+.29*radius,z+.57*radius*v,phase+2.3,.73*scale)
          grit(x-.65*radius*u,floor+.23*radius,z-.65*radius*v,phase-1.6,.64*scale)
        }
      }
    }
  }
  let footingEnd=0
  if(bedType==='crossing'){
    tube(cx-.55,cz-.32,.28,2.8,.057,2)
    tube(cx+.32,cz+.85,-1.21,2.3,.049,2)
  } else {
    for(let i=0;i<(ivy?32:10);i++){
      tube(cx,cz,i*2.4+.34*Math.sin(i*9),1.1+1.7*rand(),ivy?.002+.005*rand():.062+.075*rand(),ivy?1:2)
    }
  }
  footingEnd=index.length
  if(bedType==='roots') gravelFans()
  if(bedType==='roots'||ivy){
    // A continuous skirt shares the trunk silhouette and wraps the strongest
    // shoulders. Use the same triangles for contact below the steep collar.
    const sides=112
    const collar=pos.length/3
    const floor=ground.at(cx,cz)
    let last=-1
    // Each bark furrow starts and stops independently. Keep the
    // lower metre dense enough to resolve their tapered ends.
    const cuts=Array.from({length:78},()=>({
      a:rand()*Math.PI*2,y:rand()*1.7-.12,span:.055+.34*rand(),
      width:.025+.049*rand(),slope:(rand()-.5)*.49
    }))
    for(let i=0;i<=110;i++){
      const base=pos.length/3
      const t=Math.min(1,i/48)
      for(let j=0;j<sides;j++){
        const a=j*2*Math.PI/sides
        const u=Math.cos(a),v=Math.sin(a)
        // Break long flutes into offset ridges as growth changes direction.
        const height=Math.max(0,i-48)*.023+Math.max(0,i-94)*.25
        const level=t+height*1.14
        const grain=a+.056*Math.sin(5*a+3*level)+.033*Math.cos(9*a-5*level)
        const ridge=.015*Math.sin(6*grain+level)+.011*Math.cos(11*grain+2*level)
          +.006*Math.sin(23*grain-4*level)
        const radius=.23+ridge*(1-.69*t)+.63*(1-t)**2
        let lift=0
        if(t<1){
          for(const node of shoulders){
            const dx=radius*u-node.x,dz=radius*v-node.z
            const d=(dx*dx+dz*dz)/(node.r*node.r+.0001)
            const crest=node.y+node.r*(1+1.4*Math.exp(-((node.t-.12)**2)/.013))
            if(d<9) lift=Math.max(lift,crest*Math.exp(-.32*d))
          }
        }
        // Fade the apron into gravel even where a long shoulder crosses
        // the outer ring. Keep the valleys buried between buttresses.
        const edge=Math.min(1,t/(.21+.06*Math.cos(5*a)))
        const blend=edge*edge*(3-2*edge)
        const valley=Math.max(0,1-lift*7)
        const y=.62*t**3-.045+blend*lift*(1-t**4)-.08*valley*(1-t)+height
        const flare=Math.max(0,1-y*1.6)
        let notch=0
        for(const cut of cuts){
          const dy=y-cut.y
          if(Math.abs(dy)>=cut.span) continue
          const d=a-cut.a-dy*cut.slope-.029*Math.sin(18*dy+cut.a)
          const arc=d-2*Math.PI*Math.round(d/(2*Math.PI))
          const q=arc*arc/(cut.width*cut.width)+(dy/cut.span)**2
          if(q<1) notch=Math.max(notch,(1-q)**2)
        }
        // Broken plates curl up at the edges of deep fissures.
        const rim=4*notch*(1-notch)
        const plate=.5+.5*Math.sin(13*grain+5*y+1.6*Math.cos(21*y-3*a))
        const w=radius+.008*flare*Math.sin(18*grain+7*y)*plate
          +.006*rim*plate
          -.009*notch+.005*Math.sin(3*a+9*y)
        pos.push(cx+w*u,floor+y,cz+w*v)
        const c=(.56+ridge*3+.18*rand()+.17*t)*(1-.54*notch+.19*rim*plate)
        rgb.push(.17*c,.132*c,.097*c)
        blade.push(i<46?-2:-1)
        // Follow actual growth around the collar, avoiding repeated
        // mirrored stripes on each of the three old UV folds.
        // Follow radial growth through the flare without mapping each
        // equal elevation to the same bark stripe.
        uv.push(height+.96*t,w*Math.sin(grain))
        if(last>=0){
          const k=(j+1)%sides
          index.push(last+j,base+j,last+k,last+k,base+j,base+k)
        }
      }
      last=base
      if(i===29) footingEnd=index.length
    }
    if(ivy){
      // Walk the measured collar rows so that each stem hugs the flare.
      function climb(shoot,first,last,parent){
        const start=pos.length/3, path=[]
        const phase=shoot*2.39
        for(let row=first;row<=last;row++){
          const run=row-first
          const swing=Math.sin(run*.116+phase)-Math.sin(phase)
          const col=parent
            ? parent.col+run*.49*Math.cos(phase)+swing*2.6
            : shoot*sides/9+run*.19*Math.sin(phase)+4*swing
          const a=col*2*Math.PI/sides,u=Math.cos(a),v=Math.sin(a)
          const left=(Math.floor(col)+sides)%sides
          const k=3*(collar+row*sides+left)
          const next=k+(left===sides-1?1-sides:1)*3
          const f=col-Math.floor(col)
          const x=pos[k]+f*(pos[next]-pos[k])+.004*u
          const y=pos[k+1]+f*(pos[next+1]-pos[k+1])
          const z=pos[k+2]+f*(pos[next+2]-pos[k+2])+.004*v
          path.push({x,y,z,u,v,col})
          for(let j=0;j<5;j++){
            const b=j*2*Math.PI/5
            const radius=(parent?.004:.008)*(1-.52*run/(last-first))
            const w=radius*Math.cos(b),lateral=radius*Math.sin(b)
            pos.push(x+w*u-lateral*v,y,z+w*v+lateral*u)
            rgb.push(.25+.082*Math.cos(b),.115,.042)
            blade.push(-1)
            uv.push(y,w)
            const p=start+run*5+j,q=start+run*5+(j+1)%5
            if(run) index.push(p-5,p,q,q,q-5,p-5)
          }
        }
        // Clusters of short adhesive roots bridge the air gap from
        // each node back into the measured trunk, fanning sideways.
        for(let i=3;i<path.length-3;i+=4){
          const {x,y,z,u,v}=path[i]
          for(let hair=0;hair<7;hair++){
            const start=pos.length/3,reach=(hair-3)*.0042
            for(let j=0;j<=4;j++){
              const t=j/4,w=.0013*(1-.76*t)
              const side=reach*t+.002*Math.sin(t*5+hair)*t
              const d=.002-.012*t*t
              for(let k=0;k<3;k++){
                const a=k*2*Math.PI/3
                const r=d+w*Math.cos(a)
                pos.push(x+r*u-side*v,y-.012*t+w*Math.sin(a),z+r*v+side*u)
                rgb.push(.18-.09*t,.082-.04*t,.032)
                uv.push(t*.015,side)
                blade.push(-1)
                const p=start+3*j+k,q=start+3*j+(k+1)%3
                if(j) index.push(p-3,p,q,q,q-3,p-3)
              }
            }
          }
        }
        if(!parent){
          const node=27+shoot%4*6
          climb(shoot+11,first+node,first+node+18+shoot%5*2,path[node])
        }
        // Mature internodes lengthen through shaded sections. The
        // small terminal leaves bunch together near the tip.
        for(let j=2,node=0;j<path.length;j+=j>path.length-9?2:3+node%3,node++){
          const {x,y,z,u,v}=path[j],first=pos.length
          const age=Math.min(1,(path.length-j)/10)
          const yaw=(node%2?1:-1)*(.51+.84*Math.sin(j*2.7+phase)**2)
          const size=(.052+.034*Math.sin(j+shoot)**2)*(.42+.58*age)
          ivyLeaf(pos,rgb,index,uv,0,0,0,Math.PI-yaw,size,j+shoot,.26,age<.85)
          // Tilt the entire petiole around its insertion. Keep a right-handed
          // frame so the waxy upper face sees sky instead of the bark.
          const pitch=.38+.39*Math.max(0,(-5*u+3*v)/5.83)
          const c=Math.cos(pitch),s=Math.sin(pitch)
          for(let k=first;k<pos.length;k+=3){
            const h=pos[k],out=pos[k+1],side=pos[k+2]
            const reach=out*c-h*s
            pos[k]=x+reach*u+side*v
            pos[k+1]=y+h*c+out*s
            pos[k+2]=z+reach*v-side*u
            blade.push(2)
          }
        }
      }
      for(let shoot=0;shoot<9;shoot++) climb(shoot,8,92-shoot%3*7,null)
    }
    // Each raised plate follows consecutive rings. Recess both sides
    // and both ends into the trunk to form dark, tapered seams.
    for(let i=0;i<650;i++){
      const row=11+Math.floor(rand()*75),col=Math.floor(rand()*sides)
      const span=3+Math.floor(rand()*7),width=2+Math.floor(rand()*3)
      const start=pos.length/3,lean=rand()-.5
      for(let j=0;j<=span;j++) for(let s=0;s<=width;s++){
        const t=j/span,f=s/width
        const k=3*(collar+(row+j)*sides+(col+s+Math.round(lean*j)+sides)%sides)
        const dx=pos[k]-cx,dz=pos[k+2]-cz
        const crown=Math.sin(Math.PI*t)**1.25*Math.sin(Math.PI*f)**1.1
        const rise=((row<30?.004:.009)*crown-.001)/Math.hypot(dx,dz)
        pos.push(pos[k]+rise*dx,pos[k+1]+.006*Math.sin(i+3*s),pos[k+2]+rise*dz)
        // Pick up the parent colour at the rim to avoid pasted-on scales.
        const c=1+crown*(.21+.11*Math.cos(i))
        rgb.push(rgb[k]*c,rgb[k+1]*c,rgb[k+2]*c)
        uv.push(uv[k/3*2],uv[k/3*2+1])
        blade.push(blade[k/3])
        const p=start+j*(width+1)+s,q=p-width-1
        if(j&&s) index.push(q-1,p-1,q,q,p-1,p)
      }
    }
    // Lift small strips from the measured collar itself. Their roots
    // start inside the bark and their tips curl away into the light.
    for(let i=0;i<270;i++){
      const row=33+Math.floor(rand()*45),col=Math.floor(rand()*sides)
      const span=2+Math.floor(rand()*4)
      const base=pos.length/3
      const drift=rand()<.5?1:-1
      for(let j=0;j<=span;j++) for(let side=0;side<=1;side++){
        const t=j/span
        const k=collar+(row+j)*sides+(col+side+Math.floor(t*1.1)*drift+sides)%sides
        const dx=pos[3*k]-cx,dz=pos[3*k+2]-cz
        const lift=(.007*t*t-.0015+.001*rand())/Math.hypot(dx,dz)
        pos.push(pos[3*k]+lift*dx,pos[3*k+1]+.006*rand(),pos[3*k+2]+lift*dz)
        uv.push(uv[2*k],uv[2*k+1])
        blade.push(blade[k])
        const c=1+.28*t+.08*rand()
        rgb.push(rgb[k*3]*c,rgb[k*3+1]*c,rgb[k*3+2]*c)
        if(j && side){
          const p=base+2*j
          index.push(p-2,p,p-1,p-1,p,p+1)
        }
      }
    }
  }
  // Sediment catches against the collar. Cushions prefer damp seams
  // on the side facing away from the study light. Exclude from footing.
  if(bedType==='roots'){
    for(let i=0;i<shoulders.length;i++){
      const n=shoulders[i]
      if(n.t<.12||Math.sin(i*2.39)<.05) continue
      const x=cx+n.x,z=cz+n.z
      for(let j=0;j<21;j++){
        const a=j*2.4+i,dist=n.r*(.99+.76*rand())
        const px=x+dist*Math.cos(a),pz=z+dist*Math.sin(a)
        const floor=ground.at(px,pz)
        if(floor===null) continue
        const shade=(px-x)*.86-(pz-z)*.51
        const green=shade>0 && Math.sin(px*12+4*pz)>.03
        const start=blade.length
        grit(px,floor+.003,pz,a,green?1.45:.93)
        for(let k=start;k<blade.length;k++){
          const tone=rgb[k*3]
          rgb[k*3]=tone*(green?.36:.52)
          rgb[k*3+1]=tone*(green?.49:.32)
          rgb[k*3+2]=tone*(green?.094:.18)
        }
      }
    }
  }
  // Grass survives in the sheltered cleft beside a crossing. Locate
  // tufts from the actual first-order runs, outside the walked strip.
  for(const node of tufts){
    for(let i=0;i<17;i++){
      const a=i*2.4+node.phase,u=Math.cos(a),v=Math.sin(a)
      const spread=.022*rand()
      const x=node.x+u*spread,z=node.z+v*spread
      const floor=ground.at(x,z)
      if(floor===null) continue
      const height=.018+.073*rand()**2
      const lean=.012+.058*rand(),base=blade.length
      for(let j=0;j<=4;j++){
        const t=j/4,w=.0021*(1-.96*t)
        const y=floor-.004+height*(t-.46*t**3)
        for(const s of [-1,1]){
          pos.push(x+lean*t*t*u+s*w*v,y,z+lean*t*t*v-s*w*u)
          rgb.push(.052+.16*t,.089+.21*t,.017+.046*t)
          uv.push(t,s)
          blade.push(0)
        }
        const k=base+2*j
        if(j) index.push(k-2,k-1,k,k,k-1,k+1)
      }
    }
  }
  const geo=new BufferGeometry()
  geo.setAttribute('blade',new Float32BufferAttribute(blade,1))
  geo.setAttribute('uv',new Float32BufferAttribute(uv,2))
  geo.setAttribute('position',new Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  if(!ivy) rootFooting(ground,geo,footingEnd,cx,cz)
  else {
    // Occlusion from the actual leaf canopy, softened by neighbouring
    // cells. Keep this independent of directional shadow maps.
    const {setContacts}=ground
    const underLeaves={shade(x,z){
      const col=Math.floor(x*32),row=Math.floor(z*32)
      const key=row*1024+col
      let cover=canopy.has(key)?4:0
      for(let d=-1;d<=1;d+=2){
        if(canopy.has(key+d)) cover++
        if(canopy.has(key+d*1024)) cover++
      }
      return cover*.063
    }}
    ground.setContacts=inputs=>setContacts([...inputs,underLeaves])
  }
  const mesh=new Mesh(geo,material)
  mesh.castShadow=mesh.receiveShadow=true
  ground.group.add(mesh)
  return ()=>{mesh.removeFromParent();geo.dispose();occlusion?.dispose()}
}
