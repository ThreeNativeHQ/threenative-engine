// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { fillBasins, waterTriangles } from './basins.js'

const fields=['height','wetness','rut','ridge','shoulder','mask','area','density','footprint','directionX','directionZ','shore','puddleLevel']

// Vertex samples include both boundaries. Match buildMesh's diagonal from
// the low X, low Z corner to the high X, high Z corner.
export function bakeGround(grounds,{size=[10,10],centre=[0,0],resolution=[257,257],puddles=false,samples=Math.max(1,Math.min(8,Math.ceil(Math.max(size[0]/(resolution[0]-1),size[1]/(resolution[1]-1))/(grounds.wheelWidth??Infinity))))}={}) {
  const [columns,rows]=resolution
  if(![columns,rows,samples].every(Number.isInteger)||columns<2||rows<2||samples<1||samples>8||
     ![...size,...centre].every(Number.isFinite)||Math.min(...size)<=0)throw new RangeError('Invalid ground grid')
  const dx=size[0]/(columns-1),dz=size[1]/(rows-1),x0=centre[0]-size[0]/2,z0=centre[1]-size[1]/2
  const n=columns*rows
  const grid={columns,rows,dx,dz,x0,z0}
  for(const name of fields)grid[name]=new Float32Array(n)
  grid.puddleLevel.fill(NaN)
  const out={},weight=1/(samples*samples)
  for(let j=0,k=0;j<rows;j++)for(let i=0;i<columns;i++,k++){
    const x=x0+i*dx,z=z0+j*dz
    let meanCut=0, deepest=0, peak=0, peakWet=0
    if(samples===1){
      grounds.sample(x,z,out)
      grid.height[k]=out.y??0
      grid.wetness[k]=out.wet??0
      grid.rut[k]=out.rut??0
      grid.ridge[k]=out.ridge??0
      grid.shoulder[k]=out.shoulder??0
      grid.mask[k]=out.mask??0
      grid.area[k]=out.area??0
      grid.density[k]=out.density??0
      grid.footprint[k]=out.footprint??0
      grid.directionX[k]=out.directionX??0
      grid.directionZ[k]=out.directionZ??0
    }else for(let b=0;b<samples;b++)for(let a=0;a<samples;a++){
      grounds.sample(x+((a+.5)/samples-.5)*dx,z+((b+.5)/samples-.5)*dz,out)
      meanCut+=weight*(out.trackLift??0)
      if(out.trackLift<0){
        deepest=Math.min(deepest,out.trackLift)
        peak=Math.max(peak,out.rut)
        peakWet=Math.max(peakWet,out.wet)
      }
      grid.height[k]+=(out.y??0)*weight
      grid.wetness[k]+=(out.wet??0)*weight
      grid.rut[k]+=(out.rut??0)*weight
      grid.ridge[k]+=(out.ridge??0)*weight
      grid.shoulder[k]+=(out.shoulder??0)*weight
      grid.mask[k]+=(out.mask??0)*weight
      grid.area[k]+=(out.area??0)*weight
      grid.density[k]+=(out.density??0)*weight
      grid.footprint[k]+=(out.footprint??0)*weight
      grid.directionX[k]+=(out.directionX??0)*weight
      grid.directionZ[k]+=(out.directionZ??0)*weight
    }
    // Filter the underlying terrain normally, but retain the deepest
    // resolved wheel cut. Include the centre missed by even sample counts.
    if(samples>1 && grounds.wheelWidth<Infinity){
      if(samples%2===0){
        grounds.sample(x,z,out)
        deepest=Math.min(deepest,out.trackLift??0)
        peak=Math.max(peak,out.rut??0)
        if(out.trackLift<0)peakWet=Math.max(peakWet,out.wet)
      }
      if(deepest<0)grid.height[k]+=deepest-meanCut
      grid.rut[k]=Math.max(grid.rut[k],peak)
      grid.wetness[k]=Math.max(grid.wetness[k],peakWet)
    }
    const m=Math.hypot(grid.directionX[k],grid.directionZ[k])
    if(m>1e-6){grid.directionX[k]/=m;grid.directionZ[k]/=m}
    // Flatten one extra triangle ring so interpolation cannot tip a foot.
    if(grounds.support)grid.height[k]=grounds.support(x,z,grid.height[k],Math.hypot(dx,dz))
    if(!Number.isFinite(grid.height[k]))throw new RangeError('Invalid terrain height')
  }
  const extra=grounds.layerMaps?.(grid)
  if(puddles)fillBasins(grid,puddles)
  const levels=[grid]
  // Build once so changing viewing distance never allocates.
  while(levels.at(-1).columns>2 && levels.at(-1).rows>2)levels.push(reduce(levels.at(-1)))
  function filtered(distance,pixelsPerRadian=720){
    if(!(Number.isFinite(distance)&&distance>=0&&pixelsPerRadian>0))throw new RangeError('Invalid filter distance')
    const target=distance/pixelsPerRadian
    let level=0
    while(Math.min(levels[level].dx,levels[level].dz)*1.5<target){
      const a=levels[level]
      if(a.columns<=2||a.rows<=2)break
      level++
    }
    return levels[level]
  }
  return Object.assign(grid,{
    query:queryFor(grid),filtered,
    waterTriangles:()=>waterTriangles(grid),
    maps:Object.assign(Object.fromEntries(fields.map(key=>[key,grid[key]])),extra)
  })
}

// Tent filter heights before differentiating. Preserve narrow wheel evidence
// in the mask even where a coarse vertex would miss both cut and rim.
function reduce(a){
  const columns=Math.ceil((a.columns-1)/2)+1,rows=Math.ceil((a.rows-1)/2)+1
  const sx=(a.columns-1)/(columns-1),sz=(a.rows-1)/(rows-1)
  const b={columns,rows,x0:a.x0,z0:a.z0,dx:a.dx*sx,dz:a.dz*sz}
  for(const key of ['height','rut','wetness'])b[key]=new Float32Array(columns*rows)
  for(let j=0,k=0;j<rows;j++)for(let i=0;i<columns;i++,k++){
    let total=0,peak=0
    for(let v=Math.max(0,Math.floor(j*sz)-1);v<=Math.min(a.rows-1,j*sz+2);v++)
      for(let u=Math.max(0,Math.floor(i*sx)-1);u<=Math.min(a.columns-1,i*sx+2);u++){
        const w=(2-Math.abs(u-i*sx))*(2-Math.abs(v-j*sz))
        if(w<=0)continue
        const p=v*a.columns+u
        total+=w
        peak=Math.max(peak,a.rut[p])
        b.height[k]+=w*a.height[p]
        b.wetness[k]+=w*a.wetness[p]
        b.rut[k]+=w*a.rut[p]
      }
    b.height[k]/=total
    b.wetness[k]/=total
    b.rut[k]=Math.max(.58*peak,b.rut[k]/total)
  }
  b.query=queryFor(b)
  return b
}

function queryFor(grid) {
  const {columns:w,rows:h,x0,z0,dx,dz,height:y}=grid
  return function query(x,z,out={}) {
    const u=(x-x0)/dx,v=(z-z0)/dz
    if(!(u>=0&&v>=0&&u<=w-1+1e-7&&v<=h-1+1e-7))return null
    const i=Math.min(w-2,Math.floor(u)),j=Math.min(h-2,Math.floor(v)),k=j*w+i
    const a=u-i,b=v-j,diag=k+w+1,third=k+(a>b?1:w)
    const gx=(a>b?y[k+1]-y[k]:y[diag]-y[k+w])/dx
    const gz=(a>b?y[diag]-y[k+1]:y[k+w]-y[k])/dz
    const length=Math.hypot(gx,1,gz)
    out.y=y[k]*(1-Math.max(a,b))+y[diag]*Math.min(a,b)+y[third]*Math.abs(a-b)
    out.nx=-gx/length
    out.ny=1/length
    out.nz=-gz/length
    return out
  }
}
