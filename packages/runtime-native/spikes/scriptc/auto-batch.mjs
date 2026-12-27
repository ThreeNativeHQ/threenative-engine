import {writeFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

// Use core's settle, group, guard and restore algorithms on the Scriptw mesh wrappers.
export function stageAutoBatch(out,source){
 const code=source("auto-batch").flatMap(s=>{
  const name=s.name?.text??s.declarationList?.declarations[0]?.name.text;
  if(ts.isImportDeclaration(s)||["HOLE","engineGuardOf","IEngineGuard","isAutoBatchSource","IAutoBatchPick","autoBatchOf","sourceAtVertex","mergedMeshes","isAutoBatchMerged","countEngineCost","ownLayers","drawWorld","drawingWorld","bakeableCache","isMesh","isNeverBatchableLeaf","plainDraw","setBatchHidden","sourceGroups"].includes(name))return [];
  return [s.getText()];
 }).join("\n");
 const projection=source("projection-plan").filter(s=>["hasMorphAttributes"].includes(s.name?.text)).map(s=>s.getText()).join("\n");
 writeFileSync(join(out,"auto-batch.ts"),`
 import {BufferAttribute,BufferGeometry,Material,MeshBasicNodeMaterial,MeshStandardNodeMaterial,NodeMaterial,BatchedMesh,Mesh as MeshBase,Object3D,LOD,Points,Sprite,Line} from "three";
 import {mergeMeshesByMaterial} from "./instances.js";
 type Registry = Map<string,object>;
 declare function playerClock():number;
 function isNeverBatchableLeaf(object:Object3D):boolean {
  return !object.children.length && (object instanceof BatchedMesh||object.isInstancedMesh||object.isSkinnedMesh||object instanceof Sprite||object instanceof Points||object instanceof Line);
 }
 function displacesVertices(material:Material):boolean {
  if(material instanceof MeshBasicNodeMaterial || material instanceof MeshStandardNodeMaterial || material instanceof NodeMaterial)
   return material.positionNode!==null || material.castShadowPositionNode!==null;
  return false;
 }
 function remember(held:Set<Object3D>,node:Object3D):void{held.add(node);}
 function plainDraw(mesh:MeshBase):boolean {
  if(mesh instanceof BatchedMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.userData.autoBatch!==undefined ||
   mesh.__hasRenderHook)return false;
  const material=mesh.material;
  return !Array.isArray(material)&&!material.transparent&&!displacesVertices(material);
 }
 function setBatchHidden(mesh:MeshBase,hidden:boolean):void{mesh.__tnBatchHidden=hidden;}
 ${projection.replace("Object.hasOwn(targets, name) && ","")}\n${code
 // Scriptw allocates each Mesh generic separately, so a checked cast to Mesh cannot accept every subclass.
 .replace(/\bMesh\b/g,"MeshBase")
 .replaceAll("const { geometry } = mesh;","const geometry=mesh.geometry;")
 .replace("new WeakSet<Object3D>()","new Set<Object3D>()")
 .replace("readonly #scene: Object3D;", "readonly #scene:Object3D; readonly #sources = new Set<Object3D>();")
 .replaceAll("sourceGroups.has(","this.#sources.has(")
 .replaceAll("sourceGroups.delete(","this.#sources.delete(")
 .replace("sourceGroups.set(mesh, group);","this.#sources.add(mesh);")
 // The native picker intersects authored source meshes directly. Drop the recursive JS pick map.
 .replace("readonly sources: IRecord[];","")
 .replace("sources: [], live: sources.length","live: sources.length")
 .replace("group.sources.push(record);","")
 .replace("mergedMeshes.add(merged);","merged.__autoBatchMerged=true;")
 .replace("held.add(value as Object3D);","remember(held,value);")
 .replace("(geometry as { indirect?: unknown }).indirect","geometry.indirect")
 .replace("if (isMesh(object))","if (object instanceof MeshBase)")
 .replace("if (isMesh(child)","if (child instanceof MeshBase")
 .replace("geometry.getAttribute(\"position\") === undefined",'!geometry.hasAttribute("position")')
 .replace(/geometry.getAttribute\(("(?:uv|normal)")\) === undefined/g,"!geometry.hasAttribute($1)")
 .replace(/const cached = bakeableCache[\s\S]*?return cached;/,"")
 .replace("bakeableCache.set(geometry, ok);","")
 // The static player loads only complete geometry, without streamed coarse replacements.
 .replace("!isStreamedGeometry(mesh.geometry) &&","")
 .replace(/\((child|node) as \{ isLOD\?: boolean \}\).isLOD === true/g,"$1 instanceof LOD")
 .replace("entities.forEach((_name, entity) => visit(entity, 3));","for(const entity of entities.values()) visit(entity, 3);")
 .replace("(value as Object3D).isObject3D === true","value instanceof Object3D")
 .replace("console.info(line)","console.log(line)")
 .replaceAll("performance.now()","(playerClock()*1000)")
 .replace(/(?:noteFrameEvent|countEngineCost)\(.*\);/g,"")
 .replace("return unbilled(() => {","")
 .replace("return found;\n    });","return found;")
 .replaceAll("event: { type: string; child: Object3D }): void => {","event: {type:string; child?:Object3D}):void=>{if(!event.child)return;")
 .replaceAll("IEngineGuard","Object3D")
 .replace("this.#engine = engineGuardOf(scene);","this.#engine = scene;")
 .replace("engine?.__tnGuardCheckAncestors !== undefined","engine !== undefined")
 // ScriptW records require all fields. Compact restored slots and refresh the native
 // guard together instead of substituting core's partial { out: true } sentinel.
 .replace(/if \(this\.#holes \* 4 >= this\.#records\.length\) \{[\s\S]*?\n {4}\} else \{[\s\S]*?\n {4}\}/,
   "this.#closeHoles(); this.#watchEngine();")
 // BufferAttribute.array is a copy here. Write through the native attribute.
 .replace("const array = position.array as Float32Array;","")
 .replace("array.fill(0, start, start + count);","for(let i=0;i<record.vertexCount;i++)position.setXYZ(record.vertexStart+i,0,0,0);")}`
 );
}
