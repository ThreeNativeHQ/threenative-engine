// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to validate the optional suspended silt fraction.
// Priority flood from the open boundary. The first path reaching a vertex
// minimises its highest saddle. Use only edges present in the terrain mesh.
export function fillBasins(grid, options) {
  const { columns:w, rows:h, height:y, puddleLevel:water, wetness, shore } = grid
  const { fill=1, shoreline=.025, minDepth=.003 } = options
  if (!(fill>=0 && fill<=1 && minDepth>=0 && Number.isFinite(minDepth) && shoreline>0 && Number.isFinite(shoreline))) throw new RangeError('Invalid basin options')
  const preference=options.rutBias??0
  const {turbidity=0}=options
  if(!Number.isFinite(turbidity)||turbidity<0||turbidity>1)throw new RangeError('Invalid water turbidity')
  if(!(preference>=0&&preference<=1))throw new RangeError('Invalid rut bias')
  const n=y.length, heap=new Int32Array(n), spill=new Float32Array(n).fill(Infinity)
  let count=0
  function visit(i, level) {
    if(spill[i]!==Infinity) return
    const key=spill[i]=Math.max(y[i],level)
    let k=count++
    while(k>0) {
      const parent=(k-1)>>1
      if(spill[heap[parent]]<=key) break
      heap[k]=heap[parent]
      k=parent
    }
    heap[k]=i
  }
  for(let i=0;i<w;i++){visit(i,-Infinity);visit(n-1-i,-Infinity)}
  for(let j=1;j<h-1;j++){visit(j*w,-Infinity);visit(j*w+w-1,-Infinity)}
  const steps=[1,-1,w,-w,w+1,-w-1]
  function boundary(i) {
    return i<w || i>=n-w || i%w===0 || i%w===w-1
  }
  while(count) {
    const i=heap[0], last=heap[--count]
    let k=0
    while(2*k+1<count){
      let child=2*k+1
      if(child+1<count && spill[heap[child+1]]<spill[heap[child]]) child++
      if(spill[last]<=spill[heap[child]]) break
      heap[k]=heap[child]
      k=child
    }
    heap[k]=last
    for(const step of steps) {
      const j=i+step
      if(j>=0 && j<n && !boundary(j)) visit(j,spill[i])
    }
  }
  const seen=new Uint8Array(n)
  for(let i=0;i<n;i++) {
    if(seen[i] || y[i]>=spill[i]) continue
    let size=1, bottom=i, rut=0
    seen[i]=1;heap[0]=i
    for(let k=0;k<size;k++){
      const p=heap[k]
      rut=Math.max(rut,grid.rut[p])
      if(y[p]<y[bottom])bottom=p
      for(const d of steps){
        const j=p+d
        if(!seen[j] && y[j]<spill[i] && spill[j]===spill[i]){
          heap[size++]=j;seen[j]=1
        }
      }
    }
    const requested=options.level?.(grid.x0+bottom%w*grid.dx,grid.z0+Math.floor(bottom/w)*grid.dz,y[bottom],spill[i])
    const level=Math.fround(Math.min(spill[i],requested??(y[bottom]+(fill+(1-fill)*preference*rut)*(spill[i]-y[bottom]))))
    if(!Number.isFinite(level)) throw new RangeError('Invalid water level')
    if(level-y[bottom]<minDepth)continue
    for(let k=0;k<size;k++){
      const p=heap[k]
      if(y[p]>=level)continue
      water[p]=level
      wetness[p]=1
      for(const d of steps){
        const j=p+d
        if(y[j]<level)continue
        shore[j]=Math.max(shore[j],Math.max(0,1-(y[j]-level)/shoreline))
        wetness[j]=Math.max(wetness[j],shore[j]*.93)
      }
    }
  }
  // Diffuse moisture across the dry bank without raising the water surface.
  const stepsOut=Math.min(32,Math.ceil(.3/Math.min(grid.dx,grid.dz)))
  const prev=new Float32Array(n)
  const neighbours=[...steps,w-1,1-w]
  for(let pass=1;pass<stepsOut;pass++){
    prev.set(shore)
    for(let i=0;i<n;i++)if(prev[i]>.04&&!boundary(i)){
      for(const d of neighbours){
        const j=i+d
        if(Number.isFinite(water[j]))continue
        const rise=Math.max(0,y[j]-y[i])
        const distance=d===1||d===-1?grid.dx:Math.abs(d)===w?grid.dz:Math.hypot(grid.dx,grid.dz)
        const moisture=prev[i]-Math.max(distance/.30,rise/shoreline)
        if(moisture<=shore[j])continue
        shore[j]=moisture
        wetness[j]=Math.max(wetness[j],moisture*.93)
      }
    }
  }
}

// Clip each wet triangle at its own horizontal plane. Dry vertices never
// pull the plane uphill. Shared crossings use the same low endpoint.
export function waterTriangles(grid) {
  const {columns:w,rows:h,height:y,puddleLevel:levels,x0,z0,dx,dz}=grid
  const points=[]
  function triangle(a,b,c) {
    const level=levels[a]??NaN
    const l=Number.isFinite(level)?level:Number.isFinite(levels[b])?levels[b]:levels[c]
    if(!Number.isFinite(l))return
    const ids=[a,b,c],poly=[]
    for(let k=0;k<3;k++){
      const p=ids[k],q=ids[(k+1)%3]
      if(y[p]<l)poly.push([p%w,Math.floor(p/w)])
      if((y[p]<l)===(y[q]<l))continue
      const u=y[p]<l?p:q,v=u===p?q:p,t=(l-y[u])/(y[v]-y[u])
      poly.push([u%w+(v%w-u%w)*t,Math.floor(u/w)+(Math.floor(v/w)-Math.floor(u/w))*t])
    }
    for(let k=2;k<poly.length;k++)for(const p of [poly[0],poly[k-1],poly[k]])points.push(x0+p[0]*dx,l,z0+p[1]*dz)
  }
  for(let j=0;j<h-1;j++)for(let i=0;i<w-1;i++){
    const a=j*w+i
    triangle(a,a+w,a+w+1)
    triangle(a,a+w+1,a+1)
  }
  return new Float32Array(points)
}
