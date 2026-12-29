// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Alternate petioles from the runner. The five main veins fan out from
// the petiole junction and lift the blade between its pointed lobes.
const outline = [
  [-.21,.26],[-.07,.35],[.14,.33],[.22,.63],[.42,.45],
  [.48,.27],[.73,.19],[1,0],[.73,-.19],[.48,-.27],
  [.42,-.45],[.22,-.63],[.14,-.33],[-.07,-.35],[-.21,-.26]
]
export function ivyLeaf(pos,rgb,index,uv,x,y,z,angle,size,phase,clearance=0,young=false){
  const u=Math.cos(angle),v=Math.sin(angle)
  const base=pos.length/3
  const lift=clearance+.18+.22*Math.sin(phase)
  const tilt=.54*Math.cos(phase*3)
  function vertex(a,b,h,c){
    pos.push(x+size*(a*u-b*v),y+size*h,z+size*(a*v+b*u))
    uv.push(a-.36,b)
    const age=.94+.32*Math.sin(phase*4)
    if(young) rgb.push(.117*c*age,.226*c*age,.047*c)
    else rgb.push(.058*c*age,.142*c*age,.036*c)
  }
  // A bowed round stalk remains visible from the side.
  for(let i=0;i<=5;i++){
    const t=i/5,w=.013-.005*t
    for(let j=0;j<5;j++){
      const a=j*2*Math.PI/5
      const r=w*Math.cos(a)
      vertex(.36*t-.09*Math.sin(Math.PI*t)+r,
        .064*Math.sin(t*Math.PI)*Math.cos(phase)+w*Math.sin(a),
        t*(.4+lift)-r*.48,.6+.18*Math.cos(a))
      const p=base+i*5+j,q=base+i*5+(j+1)%5
      if(i) index.push(p-5,p,q,q,q-5,p-5)
    }
  }
  const centre=base+30
  vertex(.36,0,.4+lift,1.12)
  const n=outline.length*2
  const rings=young?3:5
  const cup=(young?.16:.085)+.065*Math.cos(phase*1.7)
  const droop=.14+.16*Math.sin(phase*2.7)
  const sweep=.17*Math.cos(phase*.83)
  const aspect=(young?.74:.96)+.16*Math.sin(phase*2)
  // Interpolated edges leave the main points sharper than the sinuses.
  // Interpolate toward a cordate outline on less lobed leaves.
  const roundness=young?.83:.44+.4*Math.sin(phase*3.23)
  // Mature blades turn back on one side along a dry fold.
  const fold=young?0:Math.max(0,Math.sin(phase*1.83))**6
  const side=Math.cos(phase*2.7)>0?1:-1
  const contour=[]
  for(let i=0;i<outline.length;i++){
    const p=outline[i],before=outline[(i+outline.length-1)%outline.length]
    const after=outline[(i+1)%outline.length]
    const corner=[0,3,7,11,14].includes(i)?.09:.28
    for(const t of [-1,0]){
      const weight=t===0?corner*.45:.5
      const x=p[0]+weight*((t<=0?before[0]-p[0]:0)+(t>=0?after[0]-p[0]:0))
      const z=p[1]+weight*((t<=0?before[1]-p[1]:0)+(t>=0?after[1]-p[1]:0))
      // Mature blades broaden at the basal lobes. Young blades retain
      // rounded shoulders and shallow sinuses.
      const basal=Math.max(0,.39-x)
      const bite=Math.cos(phase*13+i*3.71)>.94 && !young?.12:0
      const extension=young?-.22:.26*Math.cos(phase*2.7)
      const theta=(i-7+(t===0?0:-.5))*Math.PI/7.5
      const ovalX=.34+.65*Math.cos(theta)+.19*basal
      const ovalZ=-.44*Math.sin(theta)*(1-.35*Math.cos(theta))
      contour.push([x+basal*extension+roundness*(ovalX-x),
        (z+roundness*(ovalZ-z))*aspect*(1-bite+extension*basal)])
    }
  }
  for(let ring=1;ring<=rings;ring++){
    for(let i=0;i<n;i++){
      const [a,b]=contour[i],t=ring/rings
      const vein=i===15||i===7||i===23||i===1||i===29
      // A domed centre falls into a folded midrib and rolled margin.
      const u=t*a,v=t*b
      const rim=t**4
      // Press channels beside each raised lateral rib. Their ends
      // taper toward the margin, instead of meeting in a flat star.
      const offset=Math.min(Math.abs(v),Math.abs(u-.35*Math.abs(v)),Math.abs(u+.81*Math.abs(v)))
      const rib=.03*Math.exp(-580*offset*offset)*Math.sin(Math.PI*t)
      const h=.4+lift+tilt*v+cup*Math.sin(Math.PI*t)-droop*u*u+rib
        +.44*v*v+.09*rim*Math.sin(i*.63+phase)+.43*u*v*Math.sin(phase)
      const width=Math.max(0,v*side-.09)
      const theta=fold*Math.min(2.56,width*9)
      const turned=side*width*(1-Math.cos(theta))
      vertex(.36+u*(1-.12*rim),v*(1-.19*rim)+sweep*u*u-turned,
        h+width*Math.sin(theta)+.08*fold*rim,
        vein?1.08:.87+.13*Math.cos(i*.51+phase))
      const p=centre+1+(ring-1)*n+i,q=i===n-1?p-i:p+1
      if(ring===1) index.push(centre,p,q)
      else index.push(p-n,p,q,q,q-n,p-n)
    }
  }
  return centre
}
