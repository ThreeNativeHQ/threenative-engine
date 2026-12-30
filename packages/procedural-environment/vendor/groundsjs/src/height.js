// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to carry ordered tractor and car impressions through the height field.
import { bakeGround } from './grid.js'
import { tyreProfile } from './tracks.js'
import { walking, standingPads } from './walking.js'
// GroundsJS. Paths and queries are in metres (XZ). Y is the height of the support surface.
// The same continuous function drives mesh vertices, normals, puddles and foot placement.
// The profile uses twin wheel beds, displaced shoulders and varying crown.
const {sin,cos,hypot,floor,max,min,exp}=Math
const clamp=(x,lo=0,hi=1)=>max(lo,min(hi,x))
const smooth=(a,b,x)=>{const u=clamp((x-a)/(b-a));return u*u*(3-2*u)}
const bell=x=>exp(-x*x)
const lerp=(a,b,u)=>a+u*(b-a)
const originals=new WeakMap()
function hash(i,j,k){
 let v=Math.imul(i,0x293d3ec5)^Math.imul(j,0x73ea2039)^k
 v=Math.imul(v^(v>>>16),0x7feb352d);v=Math.imul(v^(v>>>15),0x846ca68b)
 return ((v^(v>>>16))>>>0)/2147483648-1
}
function noise(x,z,seed){
 const i=floor(x),j=floor(z),u=smooth(0,1,x-i),v=smooth(0,1,z-j)
 return lerp(lerp(hash(i,j,seed),hash(i+1,j,seed),u),
             lerp(hash(i,j+1,seed),hash(i+1,j+1,seed),u),v)
}
// Quadratic fillets smooth steering at waypoints without moving the ends.
function guide(points,gauge){
 if(!points || points.length<3)return points
 const path=[points[0]]
 for(let i=1;i<points.length-1;i++){
   const [x,z]=points[i], [a,b]=points[i-1],[u,v]=points[i+1]
   const left=min(.42,1.7*gauge/hypot(a-x,b-z)),right=min(.42,1.7*gauge/hypot(u-x,v-z))
   // Nearly straight approaches only need a few chords.
   const angle=Math.atan2(Math.abs((x-a)*(v-z)-(z-b)*(u-x)),(x-a)*(u-x)+(z-b)*(v-z))
   const steps=Math.max(2,Math.ceil(angle*8))
   for(let j=0;j<=steps;j++){
     const t=j/steps,k=left*(1-t)**2,m=right*t*t
     path.push([x+(a-x)*k+(u-x)*m,z+(b-z)*k+(v-z)*m])
   }
 }
 path.push(points.at(-1))
 return path
}
function segmentList(route){
 const pts=route.points||route,out=[]
 if(!pts||pts.length<2)throw new RangeError('Two distinct centreline points required')
 let start=0
 for(let i=1;i<pts.length;i++){
  const [x,z]=pts[i-1],[X,Z]=pts[i],l=hypot(X-x,Z-z)
  if(![x,z,X,Z,l].every(Number.isFinite))throw new RangeError('Invalid XZ coordinate')
  if(l<1e-6)continue
  out.push({x,z,u:(X-x)/l,v:(Z-z)/l,l,start})
  start+=l
 }
 if(!out.length)throw new RangeError('Degenerate path')
 return out
}
// Signed distance to a polygon in metres, negative inside.
function polygonDistance(p,x,z){
 let inside=false,d2=Infinity
 for(let i=0,j=p.length-1;i<p.length;j=i++){
  const [a,b]=p[j],[c,d]=p[i],u=c-a,v=d-b,q=clamp(((x-a)*u+(z-b)*v)/(u*u+v*v||1))
  if(b>z!==d>z&&x<u*(z-b)/(v||1e-9)+a)inside=!inside
  d2=min(d2,(x-a-q*u)**2+(z-b-q*v)**2)
 }
 return inside?-Math.sqrt(d2):Math.sqrt(d2)
}
// paths: `sink` lays the way below its surroundings, `bank` is the width of the ragged slope beside it.
// areas: [{points,lift,soft,ragged,reach,uneven}] raises (or lowers) ground inside a polygon. With `reach` the step runs out that far inside.
// `uneven` is the height in metres of bumps and hollows on trodden ground, everywhere or per area.
export function createGrounds({paths=[],areas=[],walks=[],standing=[],uneven=0,height=()=>0,seed=815,wetness=.6,soilMoisture}={}){
 const routes=paths.flatMap((r,i)=>{
  const width=r.width??3.7,strength=clamp(r.strength??1,0,2.5),spacing=r.gauge??min(1.47,width*.41)
  if(!(width>0&&spacing>0&&spacing<width&&Number.isFinite(width+spacing+strength)))throw new RangeError('Invalid path width or gauge')
  const {tread,passes=[0]}=r
  if(tread!==undefined && tread!=='tractor' && tread!=='car')throw new RangeError('Invalid tyre tread')
  const {rutDepth=tread==='tractor' ? .058 : tread==='car' ? .017 : .078}=r
  if(!Number.isFinite(rutDepth)||rutDepth<0||!Array.isArray(passes)||!passes.length||!passes.every(Number.isFinite))
    throw new RangeError('Invalid wheel pass')
  const rutWidth=r.rutWidth??(tread==='tractor' ? .49 : tread==='car' ? .19 : r.rutDepth!=null||r.passes ? .16 : undefined)
  const {wheels=2, wander=0, slip=0, order=0}=r
  if(![2,4].includes(wheels)||![wander,slip,order].every(Number.isFinite)||wander<0||slip<0||
     (rutWidth!=null&&(!Number.isFinite(rutWidth)||rutWidth<=0)))throw new RangeError('Invalid wheel profile')
  const segments=segmentList(rutWidth||wheels===4||wander||slip?guide(r.points,spacing):r),xs=segments.flatMap(a=>[a.x,a.x+a.u*a.l]),zs=segments.flatMap(a=>[a.z,a.z+a.v*a.l])
  return passes.map(offset=>({segments,index:i,offset,rutDepth,rutWidth,tread,wheels,wander,slip,order,box:[min(...xs),min(...zs),max(...xs),max(...zs)],strength,half:width*.5,sink:r.sink??0,bank:r.bank??.7,spacing,phase:((seed^Math.imul(17,i+1))&1023)*.024,zones:r.wetness??wetness}))
 })
 routes.sort((a,b)=>a.order-b.order)
 const fields=areas.map((a,i)=>{
  const {points,lift=.15,soft=.5,ragged=.2,reach=Infinity,uneven=0}=a
  if(!points||points.length<3||!points.flat().every(Number.isFinite)||![lift,uneven].every(Number.isFinite)||!(soft>0&&ragged>=0&&reach>0))throw new RangeError('Invalid area')
  const m=soft+ragged,xs=points.map(p=>p[0]),zs=points.map(p=>p[1])
  return {points,lift,soft,ragged,reach,uneven,seed:seed+101*i,box:[min(...xs)-m,min(...zs)-m,max(...xs)+m,max(...zs)+m]}
 })
 const bumps=(x,z)=>.5*noise(x*.31,z*.31,seed+51)+.32*noise(x*.83+4,z*.83,seed+52)+.18*noise(x*2.3,z*2.3+7,seed+53)
 const stamp=walking(walks,seed,segmentList,hash,soilMoisture)
 let flatten
 const wheel={}
 const explicit=routes.filter(r=>r.strength>0&&r.rutDepth>0&&(r.rutWidth!=null||r.wheels===4||r.wander||r.slip))
 function profile(r,l,cross,end,out,x,z){
   const sign=cross<0?-1:1,width=r.rutWidth??.16
   const sway=r.wander*noise(l*.46,r.phase,seed+91)
   const skid=r.slip*noise(l*1.9,sign*r.phase,seed+92)
   const lateral=Math.abs(cross-sway-skid)-.5*r.spacing
   const offset=r.wheels===4?Math.abs(lateral)-.74*width:lateral
   const breathing=1+.14*noise(l*2.7,r.phase*sign,seed+102)+.052*noise(l*14,r.phase,seed+103)
   const radius=Math.sqrt(offset*offset+end*end)/(width*breathing)
   // Hard dry stretches support most of the load. Wet fines yield sideways.
   const soft=soilMoisture&&radius<2.8 ? clamp(soilMoisture(x,z)) : 0
   out.load=soilMoisture ? smooth(.035,.57,soft) : 1
   if(r.tread)return tyreProfile(r,l,offset,end,width*(.72+.28*breathing+.07*soft),x,z,out)
   // Paired wheels share the yielding centre strip. Keep the land
   // between their contact patches even on saturated ground.
   const q=radius/(1+(r.wheels===4 ? .15 : .61)*soft)
   out.q=q
   // Wet, slipping wheels displace soft banks beyond the firm profile.
   const slump=soft*min(1,r.slip/width*4)
   out.bed=out.load*(1-smooth(.11-.05*slump,.64+.17*slump,q))
   out.rim=out.load*bell((q-.73-.14*slump)/(.225+.105*slump))*smooth(.45,.64,q)
 }
 function sample(x,z,out={}){
  const base=height(x,z)
  let raise=0,area=0,rough=uneven,sunk=0
  for(const a of fields){
   if(x<a.box[0]||z<a.box[1]||x>a.box[2]||z>a.box[3])continue
   const d=polygonDistance(a.points,x,z)+a.ragged*(.65*noise(x*.7,z*.7,a.seed)+.35*noise(x*2.9,z*2.9,a.seed+1))
   const k=1-smooth(-a.soft,a.soft*.5,d)
   if(k<=0)continue
   raise+=a.lift*k*(a.reach<Infinity?1-smooth(a.soft,a.soft+a.reach,-d):1);rough=max(rough,a.uneven*k);area=max(area,k)
  }
  let lift=0,cut=0,bankTop=0,over=0,ruts=0,crown=0,edge=0,moisture=0,distance=1e7,mask=0,id=-1,side=1,along=0,lug=0
  for(let i=0;i<routes.length;i++){
   const r=routes[i],h=r.half,b=r.box
   // A way far off leaves no trace. It only counts if it could still be the nearest one.
   const ox=max(b[0]-x,0,x-b[2]),oz=max(b[1]-z,0,z-b[3]),off=Math.sqrt(ox*ox+oz*oz)
   if((off-Math.abs(r.offset))*1.85/h>max(2.43,distance)&&(!r.sink||off>h+r.bank+.4))continue
   let d2=Infinity,l=0,cross=0
   for(const a of r.segments){
    const dx=x-a.x,dz=z-a.z,q=clamp(dx*a.u+dz*a.v,0,a.l)
    const vx=dx-a.u*q,vz=dz-a.v*q,m=vx*vx+vz*vz
    if(m<d2){d2=m;l=a.start+q;cross=vx*a.v-vz*a.u}
   }
   const end2=max(0,d2-cross*cross)
   if(r.offset){
     cross-=r.offset
     d2=cross*cross+end2
   }
   const dist=Math.sqrt(d2),d=dist*1.85/h
   if(d<distance){distance=d;id=r.index;side=cross<0?-1:1;along=l}
   if(r.sink){
    const e=dist-h+.22*noise(x*.9,z*.9,seed+61)+.09*noise(x*3.1,z*3.1,seed+62)
    sunk=max(sunk,r.sink*(1-smooth(0,r.bank,e)))
   }
   if(d>2.42||r.strength<=0||!r.rutDepth)continue
   if(r.rutWidth!=null||r.wheels===4||r.wander||r.slip){
    // Work in metres. Only the verge scales with lane width.
    const lane=1-smooth(.7,1.08,dist/h)
    const reach=(r.rutWidth??.16)*(r.wheels===4?3.8:3.1)+r.wander+r.slip
    if(Math.abs(Math.abs(cross)-r.spacing*.5)>reach){
      moisture=max(moisture,clamp(.16*lane*r.zones))
      mask=max(mask,lane)
      continue
    }
    profile(r,l,cross,Math.sqrt(end2),wheel,x,z)
    const bed=wheel.bed
    const lip=min(.035,r.rutDepth*(r.tread ? .46 : .014/.078))*wheel.rim*r.strength
    const refill=!r.tread&&(r.wander||r.slip)?smooth(-.8,.78,noise(l*1.72,r.phase*2,seed+57)):0
    const bite=r.rutDepth*r.strength*(r.tread?wheel.bite:bed*(1-.59*refill))
    if(r.tread){
      // Repacked clay partly fills an older print between the new bars.
      const press=clamp(bed*r.strength)
      cut=lerp(cut,min(cut,bite),press*.88)
      edge*=1-press
      lug=press===1 ? wheel.lug : lerp(lug,wheel.lug,press)
    }else if(lug)lug*=1-clamp(bed*r.strength)
    if(bite>0){cut=max(cut,bite);over*=1-bed}
    over=max(over,lip)
    bankTop=max(bankTop,lip)
    ruts=max(ruts,bed);edge=max(edge,lip/.035)
    moisture=max(moisture,clamp((.16*lane+.84*bed)*r.zones))
    mask=max(mask,lane,bed)
    continue
   }
   const s=l+r.phase,sign=cross<0?-1:1
   const bend=.09*sin(s*.33)+.052*sin(.897*s)+.06*cos(.17*s)
   const shift=sign*bend*smooth(.0,.32,d)*(1-smooth(.97,1.9,d))
   const a=d-shift+.045*noise(x*1.6,z*1.6,seed+21)
   const life=smooth(-.61,.62,noise(x*.51,z*.51,seed))
   const fill=smooth(.03,.81,noise(x*1.95,z*1.95,seed+8))
   const worn=.5+.36*sin(s*.71+sign*.17)+.14*sin(s*.37)
   const wet=.5+.5*noise(x*1.04,z*1.04,seed+11)
   const rutPos=r.spacing*.925/h+.027*sin(.627*s)+.013*cos(1.9*s)
   const w=.185+.065*worn+.038*wet
   const bed=bell((a-rutPos)/w),comp=bell((a-rutPos)/(.65*w))
   const track=(.64*bed+.36*comp)*(1-.68*fill)
   const middle=bell(a/.422)*(.34+.66*life)
   const shoulder=bell((a-1.42-.096*sin(x*2+z))/.297)
   const folds=.44*noise(4.3*x,4.3*z,seed+3)+.56*noise(7.86*x,7.86*z,seed+17)
   const damage=(.056+.031*wet+.026*worn)*track
   const lip=.017*bell((a-rutPos-.312)/.113)+.009*bell((a-rutPos+.259)/.123)
   const relief=.039*middle+.029*shoulder+lip-damage+.024*folds*(1.-.77*comp)
   const influence=1-smooth(1.24,2.12,a+.13*noise(x*1.32,z*1.32,seed+33))
   const gain=influence*r.strength
   const bite=max(0,-relief*gain)
   cut=max(cut,bite)
   bankTop=max(bankTop,relief*gain)
   // Only displaced soil can cover an older cut. A crossing crown cannot fill it.
   over=max(over*(1-smooth(0,.01,bite)),lip*gain*(1-smooth(0,.01,bite)))
   ruts=max(ruts,track*influence);crown=max(crown,middle*influence);edge=max(edge,shoulder*influence)
   moisture=max(moisture,influence*clamp((.36+.36*wet+.83*track-.35*middle)*r.zones))
   mask=max(mask,influence)
  }
  // A later crown cannot refill a shallow cut. Only its displaced rim can.
  lift=(explicit.length && cut>0 ? over : lerp(bankTop,over,smooth(0,.035,cut)))-cut
  out.trackLift=lift;out.lug=lug
  out.distance=distance;out.route=id;out.side=side;out.along=along
  out.area=area
  out.lift=lift+raise-sunk+(rough?rough*bumps(x,z):0);out.y=base+out.lift;out.rut=ruts;out.ridge=crown;out.shoulder=edge
  const delta=stamp(x,z,out)
  out.y+=delta
  if(flatten)out.y=flatten(x,z,out.y)
  out.lift=out.y-base
  out.wet=max(moisture,out.walkWet,clamp(wetness*(out.density*.24+out.footprint*.18)))
  out.mask=max(mask,out.density)
  return out
 }
 const scratch={}
 function at(x,z){return sample(x,z,scratch).y}
 function normal(x,z,step=.035){
   const u=at(x-step,z)-at(x+step,z),v=at(x,z-step)-at(x,z+step),l=hypot(u,2*step,v)
   return [u/l,2*step/l,v/l]
 }
 // Apply only once per build. Repeated calls use the source positions without accumulating displacements.
 function apply(geometry,{absolute=false,attribute=null}={}){
  const p=geometry.getAttribute('position')
  let base=originals.get(p)
  if(!base){base=Float32Array.from({length:p.count},(_,i)=>p.getY(i));originals.set(p,base)}
  const out={}
  for(let i=0;i<p.count;i++){
   sample(p.getX(i),p.getZ(i),out)
   p.setY(i,absolute?out.y:base[i]+out.lift)
   if(attribute)attribute.setXYZW(i,out.rut,out.ridge,out.wet,out.mask)
  }
  p.needsUpdate=true
  if(attribute)attribute.needsUpdate=true
  geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere()
  return geometry
 }
 if(standing.length)flatten=standingPads(standing,at)
 const wheelWidth=routes.reduce((w,r)=>min(w,r.rutWidth??(r.wheels===4 || r.slip || r.wander ? .16 : Infinity)),Infinity)
 const grounds={seed,sample,at,normal,apply,wheels:explicit.length?{routes:explicit,profile}:null,soles:stamp.soles,support:flatten,wheelWidth,bake:options=>bakeGround(grounds,options)}
 return grounds
}
