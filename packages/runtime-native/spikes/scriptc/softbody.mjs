import {writeFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

// Stage the ordinary, unskinned solver. Its two compute passes use the same
// topology and spring equations as core. The Scriptw profile has no collision provider.
export function stageSoftBody(out,source) {
 const topology=source("softbody-topology");
 const cloth=source("softbody");
 const take=(module,names)=>names.map(name=>module.find(s=>s.name?.text===name).getText()).join("\n");
 const body=cloth.find(s=>s.name?.text==="SoftBody3D");
 const member=name=>body.members.find(m=>m.name?.getText()===name).getText();
 const ctor=body.members.find(m=>ts.isConstructorDeclaration(m)&&m.body).body.statements.map(s=>s.getText()).join("\n");
 const start=ctor.indexOf("const topology = buildClothTopology");
 const init=ctor.indexOf("this.stiffness = positive",start);
 const end=ctor.indexOf("const common =",init);
 if(start<0||init<start||end<init)throw new Error("Missing SoftBody3D setup");
 const pass=take(cloth,["clothPass"])
   .replace(/ {2}readonly collision\?:[\s\S]*?\n\}\): ComputeNode/,"\n}): ComputeNode")
   .replace(/ {4}const collision = options\.collision;[\s\S]*? {4}If\(metadata\.x/,"    If(metadata.x")
   .replace('Loop({ type: "uint", start: 0, end: options.maxNeighbors },','Loop(options.maxNeighbors,')
   .replace("    });\n    const velocity", '    }, "uint");\n    const velocity')
   .replace('readonly forces: UniformArrayNode<"vec4">;', 'readonly gravity:TslNode; readonly wind:TslNode;')
   .replace("options.forces.element(0).xyz","options.gravity")
   .replace("options.forces.element(1).xyz","options.wind")
   .replaceAll('Node<"float">','TslNode');
 const buffers=cloth.find(s=>s.name?.text==="IClothBuffers").members.map(m=>m.name.text);
 writeFileSync(join(out,"softbody.ts"),[
  'import { BufferGeometry, Mesh, Material, Vector3 } from "three";',
  'import { MeshStandardNodeMaterial, MeshBasicNodeMaterial, NodeMaterial, type StorageBufferNode, type ComputeNode, type TslNode, type UniformNode } from "three/webgpu";',
  'import { Fn, If, Loop, exp, instanceIndex, instancedArray, length, uniform, vec3, vertexIndex } from "three/tsl";',
  'import { GPUReadback, type IGPUReadbackSample, dispatchPasses, releaseStorage } from "./gpu-readback.js";',
  take(topology,["IClothTopologyOptions","IClothTopology","finite","positive","nonNegative","valueAt","vertexKey","triangleIndices","restLength","adjacency","buildClothTopology"])
   .replace("values: ArrayLike<number>", "values: Uint32Array | Float32Array")
   .replace("attribute === undefined","attribute == null")
   .replace("    ...adjacency(positions, springs),","    maxNeighbors:links.maxNeighbors, neighborCounts:links.neighborCounts, neighbors:links.neighbors,neighborRestLengths:links.neighborRestLengths,")
   .replace("  return {\n    maxNeighbors:links","  const links=adjacency(positions,springs);\n  return {\n    maxNeighbors:links"),
  take(cloth,["ISoftBody3DOptions","IClothBuffers","vector","storageBuffers","compactClothVec3Readback"])
   .replace("readonly collision?: ISoftBodyCollision;", "readonly collision?: never;"),
  pass,
  `function positionedMaterial(mesh:Mesh, node:TslNode):Material {
    const source=mesh.material;
    if(source instanceof MeshBasicNodeMaterial){const m=source.clone();m.positionNode=node;return m;}
    if(source instanceof MeshStandardNodeMaterial){const m=source.clone();m.positionNode=node;return m;}
    if(source instanceof NodeMaterial){const m=source.clone();m.positionNode=node;return m;}
    throw new Error("SoftBody3D mesh must use one game-owned Three.js node material.");
  }
  export class SoftBody3D extends Mesh<BufferGeometry, Material> {
    ${["processCadence","warmupNodes","stiffness","damping","timeStep","gravity","wind","uniqueVertexCount","springCount","#readback","#released","#steps","released","steps","sample","takeSamples"].map(member).join("\n")}
    readonly #buffers:IClothBuffers;
    readonly #ownedMaterial:Material;
    readonly #gravityNode:UniformNode<string,Vector3>;
    readonly #windNode:UniformNode<string,Vector3>;
    constructor(mesh:Mesh,options:ISoftBody3DOptions) {
      if(options.collision!==undefined)throw new Error("TN_NATIVE_SOFTBODY_COLLISION_UNSUPPORTED");
      ${ctor.slice(start,ctor.indexOf("const material = nodeMaterial",start))}
      const buffers=storageBuffers(topology);
      const material=positionedMaterial(mesh,buffers.positionsA.element(buffers.originalToUnique.element(vertexIndex)));
      super(mesh.geometry,material);
      this.#buffers=buffers;
      this.#ownedMaterial=material;
      ${ctor.slice(init,end)}
      this.#gravityNode=uniform(gravity);
      this.#windNode=uniform(wind);
      this.warmupNodes=[${["A","B"].map((from,i)=>{const to=i?"A":"B";return `clothPass({
       name:"softbody.${from.toLowerCase()}-to-${to.toLowerCase()}",vertexCount:this.uniqueVertexCount,maxNeighbors:topology.maxNeighbors,buffers,
       gravity:this.#gravityNode,wind:this.#windNode,stiffness,damping,halfStep,
       sourcePositions:buffers.positions${from},sourceVelocities:buffers.velocities${from},
       targetPositions:buffers.positions${to},targetVelocities:buffers.velocities${to}
      })`;}).join(",")}];
      ${ctor.slice(ctor.indexOf("this.#readback =",end),ctor.indexOf("this.addEventListener",end))}
    }
    debug(){return {released:this.#released, softBodySteps:this.#steps,springCount:this.springCount,uniqueVertexCount:this.uniqueVertexCount,readbackStats:this.#readback?.stats};}
    process():void {
      if(this.#released)return;
      this.#gravityNode.value=this.gravity;
      this.#windNode.value=this.wind;
      dispatchPasses(this.warmupNodes);
      this.#steps++;
      this.#readback?.request();
    }
    detach():void {
      if(this.#released)return;
      this.#released=true;
      this.#readback?.dispose();
      for(const node of this.warmupNodes)node.dispose();
      ${buffers.map(b=>"releaseStorage(this.#buffers."+b+".value);").join("\n")}
      this.#ownedMaterial.dispose();
    }
  }`
 ].join("\n"));
}
