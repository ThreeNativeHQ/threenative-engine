import { stageFlightModel } from "./flight.mjs";
import {stageAutoBatch} from "./auto-batch.mjs";
import {stageOcean} from "./ocean.mjs";
import { stageEdges } from "./edges.mjs";
import {stageScreen} from "./screen.mjs";
import {stageParticles} from "./particles.mjs";
import {stageGPUReadback} from "./gpu-readback.mjs";
import {stageSoftBody} from "./softbody.mjs";
import {stageWater} from "./water.mjs";
import {stageFilmic} from "./filmic.mjs";
import {stageBloom} from "./bloom.mjs";
import {stageSpells,stageVfx} from "./spells.mjs";
import {census,censusMode} from "./census.mjs";
import {stagePose} from "./pose.mjs";
import {nativeKit} from "./kit.mjs";
import {stageWorld} from "./world.mjs";
import {appendFileSync,readFileSync,writeFileSync} from "node:fs";
import {relative,resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";
import {buildHost} from "./host.mjs";
import {buildPhysics,physicsEntry} from "./physics.mjs";
import {buildRenderer} from "./render.mjs";

// Keep the renderer implementation out of the player when importing its public option types.
function coreEntry(out,packages,typed,spells,tileFields) {
 writeFileSync(join(out,"flight.ts"),stageFlightModel(readFileSync(join(packages,"core/src/flight.ts"),"utf8")));
 if(process.platform!=="linux") throw new Error("Scriptw player requires the Linux headless host");
 const source=(name)=> {
  const path=join(packages,"core/src",`${name}.ts`);
  return ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true).statements;
 };
 writeFileSync(join(out,"ui-layer.ts"),source("ui-bridge").find(s=>s.declarationList?.declarations[0].name.text==="UI_READY_INTENT").getText());
 stagePose(out,source);
 writeFileSync(join(out,"animation-composer.ts"),`import { AnimationAction, AnimationClip, LoopRepeat, Object3D, Vector3 } from "three";
import { AnimationPlayer } from "./pose.js";
export interface IAnimationComposerOptions {
  readonly root: Object3D;
  readonly clips: readonly AnimationClip[];
  readonly samples: readonly string[];
  readonly layers?: readonly unknown[];
  readonly rootMotion?: unknown;
}
interface IComposerSample { readonly clip: AnimationClip; readonly duration: number; readonly action: AnimationAction; }
export class AnimationComposer {
  readonly #player: AnimationPlayer;
  readonly #samples: IComposerSample[] = [];
  readonly #weights: number[];
  readonly #targets: number[];
  readonly #starts: number[];
  #clock = 0;
  #speed = 1;
  #duration = 0;
  #elapsed = 0;
  #pending = false;
  #tickDt = 0;
  paused = false;
  constructor(options: IAnimationComposerOptions) {
    const sources: AnimationClip[] = [];
    for (const name of options.samples) {
      let found: AnimationClip | undefined = undefined;
      for (const clip of options.clips) if (clip.name === name) found = clip;
      if (found === undefined) throw new Error("AnimationComposer: missing clip '" + name + "'.");
      sources.push(found);
    }
    if (options.rootMotion !== undefined) throw new Error("TN_NATIVE_ANIMATION_ROOT_MOTION_UNSUPPORTED");
    if (options.layers !== undefined && options.layers.length > 0) throw new Error("TN_NATIVE_ANIMATION_LAYERS_UNSUPPORTED");
    this.#player = new AnimationPlayer({ root: options.root, clips: sources, strideSync: false });
    for (const clip of sources) {
      const action = this.#player.mixer.clipAction(clip);
      action.reset().setLoop(LoopRepeat, Number.POSITIVE_INFINITY).setEffectiveTimeScale(0).setEffectiveWeight(0).play();
      this.#samples.push({ clip, duration: clip.duration, action });
    }
    this.#weights = new Array<number>(this.#samples.length).fill(0);
    this.#targets = new Array<number>(this.#samples.length).fill(0);
    this.#starts = new Array<number>(this.#samples.length).fill(0);
    if (this.#weights.length > 0) { this.#weights[0] = 1; this.#targets[0] = 1; }
  }
  get mixer() { return this.#player.mixer; }
  get root() { return this.#player.root; }
  get phase(): number { return this.#clock % 1; }
  get speed(): number { return this.#speed; }
  set speed(value: number) {
    if (!Number.isFinite(value) || value < 0) throw new Error("AnimationComposer: speed must be nonnegative.");
    this.#speed = value;
  }
  get weights(): readonly number[] { return this.#weights.slice(); }
  get sampleTimes(): readonly number[] { return this.#samples.map((sample) => sample.action.time); }
  get resources() {
    return { actions: this.#samples.length, bindings: 0, scratchBytes: this.#weights.length * 24, clipBuffers: 0, clipBufferBytes: 0, rootBuffers: 0, rootBufferBytes: 0 };
  }
  get motion() {
    return { authority: "phase", requested: new Vector3(), requestedYaw: 0, accepted: new Vector3(), acceptedYaw: 0, blocked: false };
  }
  get blocked(): boolean { return false; }
  setWeights(weights: ArrayLike<number>, transition = 0): void {
    if (weights.length !== this.#weights.length) throw new Error("AnimationComposer: weight count differs from samples.");
    if (!Number.isFinite(transition) || transition < 0) throw new Error("AnimationComposer: transition must be nonnegative.");
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      const weight = weights[i] as number;
      if (!Number.isFinite(weight) || weight < 0) throw new Error("AnimationComposer: weights must be nonnegative.");
      sum += weight;
    }
    if (!(sum > 0) || !Number.isFinite(sum)) throw new Error("AnimationComposer: weights must have a finite positive sum.");
    for (let i = 0; i < weights.length; i += 1) this.#starts[i] = this.#weights[i] as number;
    for (let i = 0; i < weights.length; i += 1) this.#targets[i] = (weights[i] as number) / sum;
    this.#duration = transition;
    this.#elapsed = 0;
    if (transition === 0) for (let i = 0; i < weights.length; i += 1) this.#weights[i] = this.#targets[i] as number;
  }
  setLayerWeight(_name: string, _weight: number): void { throw new Error("TN_NATIVE_ANIMATION_LAYERS_UNSUPPORTED"); }
  restartLayer(_name: string): void { throw new Error("TN_NATIVE_ANIMATION_LAYERS_UNSUPPORTED"); }
  update(dt: number): void { this.advance(dt); this.finish(); }
  advance(dt: number): { readonly translation: Vector3; readonly yaw: number } {
    if (!Number.isFinite(dt) || dt < 0) throw new Error("AnimationComposer: dt must be nonnegative.");
    if (this.#pending) throw new Error("AnimationComposer: finish the previous fixed tick before advance.");
    const elapsed = this.paused ? 0 : dt;
    this.#elapsed = Math.min(this.#duration, this.#elapsed + elapsed);
    const progress = this.#duration > 0 ? this.#elapsed / this.#duration : 1;
    let frequency = 0;
    for (let i = 0; i < this.#samples.length; i += 1) {
      this.#weights[i] = (this.#starts[i] as number) + ((this.#targets[i] as number) - (this.#starts[i] as number)) * progress;
      const duration = (this.#samples[i] as IComposerSample).duration;
      if (duration > 0) frequency += (this.#weights[i] as number) / duration;
    }
    const previous = this.#clock;
    this.#clock = this.#clock + elapsed * this.#speed * frequency;
    const rounded = Math.round(this.#clock);
    if (Math.abs(this.#clock - rounded) < 1e-12) this.#clock = rounded;
    this.#pending = true;
    this.#tickDt = elapsed;
    return { translation: new Vector3(), yaw: 0 };
  }
  finish(): void {
    if (!this.#pending) throw new Error("AnimationComposer: advance must precede finish.");
    for (let i = 0; i < this.#samples.length; i += 1) {
      const sample = this.#samples[i] as IComposerSample;
      sample.action.time = this.phase * sample.duration;
      sample.action.setEffectiveWeight(this.#weights[i] as number);
    }
    this.#pending = false;
    this.mixer.update(this.#tickDt);
  }
  dispose(): void {
    for (const sample of this.#samples) sample.action.stop();
  }
}
`);
 if(spells) stageSpells(out,source);
 // Scriptw cannot spread a record with unknown values. Copy each field explicitly.
 writeFileSync(join(out,"entity-snapshot.ts"),source("entity-snapshot").map(s=>s.getText()).join("\n")
   .replace("snapshotEntities(named: ReadonlyMap<string, object>)", "snapshotEntities(named: ReadonlyMap<string, object>, readers: ReadonlyMap<string,()=>Record<string,unknown>|undefined>)")
   .replace(/const debug = \(entity as Partial<IDebuggable>\).debug;[\s\S]*? : autoFields\(entity\);/, "const fields = readers.get(name)?.() ?? autoFields(entity);")
   .replace(/result\[name\] = \{[\s\S]*?\};/,`const copy: Record<string,unknown> = {};
     for(const key of Object.keys(fields))copy[key]=fields[key];
     if(Array.isArray(tags) && tags.every((tag)=>typeof tag === "string"))copy.tags=[...tags];
     result[name]=copy;`));
 // Keep screen-space entity bounds on the same near-plane clipping code as V8.
 const observations = source("../../playtest/src/three/observations");
 const bounds = observations.find(s=>s.name?.text==="projectedBounds").getText()
   .replace('IPlaytestEntityObservation["bounds"]', "IEntityBounds")
   .replace("const { near } = camera as PerspectiveCamera | OrthographicCamera;",
     "if(!(camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera)) return undefined; const near=camera.near;");
 appendFileSync(join(out,"entity-snapshot.ts"),["",
   'import { Box3, type Camera, Frustum, Matrix4, type Object3D, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";',
   'interface IEntityBounds {x:number;y:number;width:number;height:number}',
   'export '+bounds,
 ].join("\n"));
 writeFileSync(join(out,"world-cells.ts"),readFileSync(new URL("world-cells.ts",import.meta.url),"utf8"));
 writeFileSync(join(out,"world-collar.ts"),readFileSync(join(packages,"core/src/world-collar.ts"),"utf8"));
 writeFileSync(join(out,"world.ts"),stageWorld(source)+'\nexport * from "./world-warm.js";\nexport * from "./world-cells.js";\nexport * from "./world-collar.js";');
 writeFileSync(join(out,"animation-blend.ts"),readFileSync(join(packages,"core/src/animation-blend.ts"),"utf8"));
 for(const module of ["world-warm",...(tileFields?["grass-field","scatter-field","tile-ring"]:[])])
   writeFileSync(join(out,module+".ts"),source(module).map(s=>s.getText()).join("\n")
     .replace(/\bNode<"\w+">/g,'import("three").TslNode')
     .replace('node: { value: number }','node: UniformNode<"float",number>')
     .replace(/get (buildBudgetMs|chunkSize|drawDistance)\(\)/g,'$1()')
     .replace(/readonly (buildBudgetMs|chunkSize|drawDistance): number;/g,'$1(): number;')
     .replace(/(field|this\.#field)\.(buildBudgetMs|chunkSize|drawDistance)\b/g,(value)=>module==="tile-ring"?value+"()":value)
     // Field meshes are decorative. Native camera probes use explicit targets.
     .replace("mesh.raycast = () => {};", "")
     .replace(/override (receiveShadow|castShadow): boolean;/g,"")
     .replace("override dispose():","dispose():")
     .replace("mesh.dispose();","mesh.instanceMatrix.dispose();"));
 const coreLoop=source("loop");
 const settle=coreLoop.find(s=>s.declarationList?.declarations[0].name.text==="FROZEN_SETTLE_STEPS");
 const loop=coreLoop.filter(s=>["IAfterPhysicsPhase","IAfterPhysicsContext","AfterPhysicsCallback","createAfterPhysicsPhase","afterPhysics"].includes(s.name?.text));
 writeFileSync(join(out,"loop.ts"),[`export ${settle.getText()}`,...loop.map(s=>s.getText())].join("\n"));
 // Kits use the callable part of IRandom. Scriptw cannot attach properties to a closure.
 const random=source("random").find(s=>s.name?.text==="createRandom");
 const steps=random.body.statements;
 const draw=steps.find(s=>s.declarationList?.declarations[0].name.text==="random");
 const generator=draw.declarationList.declarations[0].initializer.expression;
 writeFileSync(join(out,"random.ts"),[
  "export type IRandom = () => number;",
  `export function randomRange(random:IRandom,min:number,max:number):number ${steps.find(s=>s.getText().startsWith("random.range =")).expression.right.body.getText()}`,
  `export function randomPick<T>(random:IRandom,items:readonly T[]):T ${steps.find(s=>s.getText().startsWith("random.pick =")).expression.right.body.getText()}`,
  `export function createRandom(${random.parameters[0].getText()}):()=>number {`,
  ...steps.slice(0,steps.indexOf(draw)).map(s=>s.getText()),
  `return ${generator.getText()}; }`,
 ].join("\n"));
 // The native player has physics probes. The ctx.raycast overload needs a scene picker.
 const arm=source("spring-arm");
 const optionsArm=arm.find(s=>s.name?.text==="ISpringArm3DOptions");
 const spring=arm.find(s=>s.name?.text==="SpringArm3D");
 const ctor=spring.members.find(ts.isConstructorDeclaration);
 const branch=ctor.body.statements.find(s=>s.elseStatement);
 writeFileSync(join(out,"spring-arm.ts"),[
  'import {MathUtils,PerspectiveCamera,Vector3} from "three";',
  'import {reportMarkerOnce} from "player-report";',
  arm.find(s=>s.name?.text==="SpringArmProbe").getText(),
  ...arm.filter(ts.isVariableStatement).filter(s=>["SPRING_ARM_MARKER","DEFAULT_MARGIN"].includes(s.declarationList.declarations[0].name.text)).map(s=>s.getText()),
  'interface ISpringArm3DOptions { readonly probe?: SpringArmProbe;',
  ...optionsArm.members.filter(m=>["margin","minLength","collision"].includes(m.name.text)).map(m=>m.getText()),'}',
  spring.getText().replace(branch.getText(),branch.thenStatement.getText()),
  ...arm.slice(arm.findIndex(s=>s.name?.text==="IFollowOffset")).map(s=>s.getText()),
 ].join("\n"));
 const bake=source("bake");
 writeFileSync(join(out,"loft.ts"),[
  'import {BufferAttribute,BufferGeometry} from "three";',
  ...bake.filter(s=>["ILoftSection","ILoftSectionOptions","LOFT_SEGMENTS","LOFT_SHARPNESS","loftPoint","loftSections"].includes(s.name?.text ?? s.declarationList?.declarations[0].name.text)).map(s=>s.getText()),
 ].join("\n"));
 // The static player has no streamed mesh recycling or baked LOD loader. Keep
 // core's capacity policy, placement validation, instance writes and bounds.
 const batch=source("instanced-batch");
 const pool=source("render/mesh-pool");
 const merge=source("merge-parts");
 const streaming=source("streaming");
 writeFileSync(join(out,"streaming.ts"),[
  // Scriptw's native timer queue is the host turn, including during scene load.
  "declare function playerClock():number; const now=():number=>playerClock()*1000;",
  "const yieldSlice=():Promise<void>=>hostTurnYield();",
  "const yieldToHost=yieldSlice;",
  "const sliceBudget=():number=>DEFAULT_SLICE_BUDGET_MS;",
  ...streaming.filter(s=>["loopFrames","initialSliceBudget","loadingBudgetSpent","waitForWindow","IAddInSlicesProgress","IAddInSlicesOptions","IAddInSlicesReport","ILoadAllProgress","ILoadAllOptions","assertWholeAtLeastOne","addInSlices","loadAll","DEFAULT_SLICE_BUDGET_MS","DEFAULT_CONCURRENCY"].includes(s.name?.text??s.declarationList?.declarations[0].name.text))
   .map(s=>s.getText().replace("objects: Iterable<T>","objects: readonly T[]")),
 ].join("\n"));
 const provenance=source("asset-provenance");
 // Use the same vertex hashing and index order as the other engine backends.
 // The player exposes float attributes and cannot reconstruct morph targets.
 const utils=readFileSync(join(packages,"three-native/src/addons/merge-geometries.ts"),"utf8");
 const weld=utils.slice(utils.indexOf("  function mergeVertices("),utils.indexOf("  return { mergeGeometries,"));
 const mergeVertices=weld.trim().replace("function mergeVertices(geometry: IVertexGeometry, tolerance = 1e-4): object {",
   'export function mergeVertices(geometry:BufferGeometry,tolerance=1e-4):BufferGeometry {\nif(Object.keys(geometry.morphAttributes).length)throw new Error("TN_NATIVE_WELD_MORPH");\nconst attrs=geometry.attributes;')
   .replaceAll("geometry.attributes","attrs").replace("const attrs=attrs;","const attrs=geometry.attributes;")
   .replaceAll("IAttributeLike","BufferAttribute")
   .replace(/const morphArrays[\s\S]*?const hashMultiplier/, `for(const name of names){
      const attr=attrs[name]!;
      arrays[name]=new Float32Array(attr.count*attr.itemSize);
    }
    const hashMultiplier`)
   .replace("Record<string, TypedArray>","Record<string, Float32Array>")
   .replaceAll("component(attribute, index, k)","attribute.getComponent(index,k)")
   .replace(/const morphs = geometry.morphAttributes\[name\];/g,"")
   .replace(/store\(arrays\[name\][\s\S]*?\}\);/,"arrays[name]![at]=attribute.getComponent(index,k);")
   .replace(/const rebuilt =[\s\S]*?result.setIndex/, `for(const name of names){
      const size=attrs[name]!.itemSize;
      result.setAttribute(name,new BufferAttribute(arrays[name]!.slice(0,nextIndex*size),size));
    }
    result.setIndex`);
 writeFileSync(join(out,"instances.ts"),[
  mergeVertices,
  'import {BufferAttribute,BufferGeometry,Color,type ColorRepresentation,Euler,InstancedBufferAttribute,InstancedMesh,Material,Matrix4,Mesh,Mesh as MeshBase,Object3D,Quaternion,SkinnedMesh,Vector3} from "three";',
  `export function mergeAttributes(attributes:readonly BufferAttribute[]):BufferAttribute|null {
    if (attributes.length === 0) return null;
    let itemSize = 0;
    let normalized = false;
    let total = 0;
    for (const attribute of attributes) {
      if (itemSize === 0) { itemSize = attribute.itemSize; normalized = attribute.normalized; }
      else if (itemSize !== attribute.itemSize || normalized !== attribute.normalized) return null;
      total += attribute.count;
    }
    if (itemSize === 0) return null;
    const values = new Float32Array(total * itemSize);
    let offset = 0;
    for (const attribute of attributes) {
      for (let i = 0; i < attribute.count; i += 1)
        for (let component = 0; component < itemSize; component += 1)
          values[offset + i * itemSize + component] = attribute.getComponent(i, component);
      offset += attribute.count * itemSize;
    }
    return new BufferAttribute(values, itemSize, normalized);
  }`,
  "function copyMatrixWorld(_object:Object3D,_target:Matrix4):boolean{return false}",
  // Use the portable snapshot path until Scriptw can pass arrays of Object3D handles.
  "const worldSilenced=new Set<Object3D>(), composeSilenced=new Set<Object3D>();",
  ...source("static-transform").filter(s=>["freeze","thaw","IFrozenRoot"].includes(s.name?.text)||
    ["frozen"].includes(s.declarationList?.declarations[0].name.text))
    .map(s=>s.getText().replace("setThreeStatic(object, true);","object.static=true;")),
  `let engineRoots: Object3D[] | undefined;
  let firstRoot: Object3D | undefined;
  const emptySnapshot = new Float64Array(0);
  export function markStatic(root:Object3D):number {
    const existing=frozen.get(root);
    if(existing)thaw(root);
    const objects=freeze(root);
    root.__tnStaticWatch();
    if(existing===undefined){engineRoots=undefined;firstRoot=undefined;}
    const version=(existing?.version??0)+1;
    frozen.set(root,{root,objects,version,snapshot:emptySnapshot});
    return version;
  }
  export function refreshStaticTransforms():void {
    if(frozen.size===0)return;
    if(engineRoots===undefined){
      engineRoots=[];
      for(const root of frozen.keys())engineRoots.push(root);
      firstRoot=engineRoots[0];
      firstRoot?.__tnStaticRoots(engineRoots);
    }
    const first=firstRoot;
    if(first===undefined)return;
    for(const index of first.__tnStaticChanged())markStatic(engineRoots[index]!);
  }
  export function unmarkStatic(root:Object3D):void {
    if(!frozen.delete(root))return;
    engineRoots=undefined;
    firstRoot=undefined;
    thaw(root);
    root.traverse(child=>{child.static=false;});
  }`,
  ...pool.filter(s=>s.name?.text==="pooledCapacity" || s.getText().startsWith("export const MESH_POOL_MIN_CAPACITY")).map(s=>s.getText()),
  source("geometry-capture").find(s=>s.getText().startsWith("export const GEOMETRY_ASSET_KEY ")).getText(),
  ...provenance.filter(s=>ts.isVariableStatement(s) || ["ancestorAssetProvenance","collectUnique","readAssetProvenance","writeAssetProvenance","copyAssetProvenance"].includes(s.name?.text)).map(s=>s.getText()),
  source("instanced-batch-lod").find(s=>s.name?.text==="IInstancedLodOptions").getText(),
  `declare function playerInstancedLodAttach(mesh:number,geometries:Uint8Array,distances:Uint8Array):number;
  function pooledMesh(geometry:BufferGeometry,material:Material,capacity:number):InstancedMesh {
    return new InstancedMesh(geometry,material,pooledCapacity(capacity));
  }
  function attachInstancedLod(mesh:InstancedMesh,options:IInstancedLodOptions):void {
    if(options.lods!==undefined) {
      let previous=0;
      const ids:number[]=[];
      const dists:number[]=[];
      for(const rung of options.lods){
        if(!Number.isFinite(rung.distance)||rung.distance<=previous)
          throw new Error("InstancedBatch.lods distances must be positive and strictly increasing.");
        previous=rung.distance;
        const elements=rung.geometry?.index?.count??(rung.geometry?.hasAttribute("position")?rung.geometry.getAttribute("position").count:0);
        if(rung.geometry===undefined||elements<3) continue;
        ids.push(rung.geometry.handle.id);
        dists.push(rung.distance);
      }
      if(ids.length===0) return;
      const idBuf=new Float64Array(ids);
      const distBuf=new Float64Array(dists);
      if(!playerInstancedLodAttach(mesh.handle.id,new Uint8Array(idBuf.buffer),new Uint8Array(distBuf.buffer)))
        throw new Error("TN_NATIVE_INSTANCED_LOD_FAILED");
      return;
    }
    if(options.autoLod!==undefined && options.autoLod!==false)
      throw new Error("TN_NATIVE_INSTANCED_LOD_UNSUPPORTED");
  }`,
  ...batch.filter(s=>!ts.isImportDeclaration(s)).map(s=>s.getText()
   .replace("addRange(a, index * width, width)", "a.addUpdateRange(index * width, width)")),
  ...merge.filter(s=>ts.isVariableStatement(s) || ["IMergePart","IMergePartsOptions","writeColour","IMergeByMaterialOptions","IMergeGroup","GeometryReads","mergeByMaterial","mergeMeshesByMaterial"].includes(s.name?.text)).map(s=>s.getText()
   // ScriptW checks downcasts at runtime. Narrow native mesh and material types first.
   .replace(/const mesh = object as Mesh & .*?;\s*if \(!mesh.isMesh .*? return;/,
    "if (!(object instanceof Mesh) || object instanceof SkinnedMesh || Array.isArray(object.material)) return; const mesh = object;")
   .replace("meshes: Iterable<Mesh>", "meshes: readonly Mesh[]")
   .replace('Omit<IMergeByMaterialOptions, "skip">', "IMergeByMaterialOptions")
   .replace("if (!copyMatrixWorld(root, toRoot)) ", "")
   .replace("const renderableWorld = new Matrix4();", "")
   .replace(/const renderable = mesh as Mesh<[\s\S]*?: renderable.matrixWorld;/,
    'const renderable = mesh; const material = mesh.material; if (Array.isArray(material)) throw new Error("TN_AUTO_BATCH_MATERIAL"); const world = mesh.matrixWorld;')
   .replaceAll("renderable.material","material")
   .replace("renderable.isInstancedMesh !== true","!(mesh instanceof InstancedMesh)")
   .replace("renderable as InstancedMesh","mesh")
   .replace("kept.push(instanced)","kept.push(renderable)")
   .replace(/^(\s*)instanced,$/m, "$1renderable,")
   .replace("reads.attribute(piece.geometry, channel) !== undefined","piece.geometry.hasAttribute(channel)")
   .replace("mergeList(", "mergeParts(").replace(/\n +reads,\n/, "\n")
   // Keep a concrete constructor but accept every specialization selected by auto-batch.
   .replace(/\bMesh\b/g, "MeshBase").replace("new MeshBase(", "new Mesh(")),
  merge.find(s=>s.name?.text==="floatCopy").getText().replace("BufferAttribute | InterleavedBufferAttribute","BufferAttribute"),
  `declare function playerMerge(target:number,parts:Uint8Array,indexed:number,normal:number,uv:number,color:number):number;
  // A game may catch this and fall back to a proxy. Keep the failure visible to the replay.
  function mergeFailed(message:string):never {
    console.log(message);
    throw new Error(message);
  }
  export function mergeGeometries(parts:readonly BufferGeometry[],useGroups=false):BufferGeometry {
    if(!parts.length)throw new Error("TN_NATIVE_MERGE_EMPTY");
    const first=parts[0]!;
    const indexed=first.index!==null;
    const normal=first.hasAttribute("normal");
    const uv=first.hasAttribute("uv");
    const color=first.hasAttribute("color");
    const ids=new Float64Array(parts.length);
    const result=new BufferGeometry();
    let offset=0;
    for(let i=0;i<parts.length;i++){
      const part=parts[i]!;
      if((part.index!==null)!==indexed||part.hasAttribute("normal")!==normal||part.hasAttribute("uv")!==uv||
         part.hasAttribute("color")!==color||!part.hasAttribute("position")||
         Object.keys(part.attributes).length!==1+Number(normal)+Number(uv)+Number(color)||
         Object.keys(part.morphAttributes).length>0)throw new Error("TN_NATIVE_MERGE_ATTRIBUTES "+i);
      ids[i]=part.handle.id;
    }
    if(!playerMerge(result.handle.id,new Uint8Array(ids.buffer),indexed?1:0,normal?1:0,uv?1:0,color?1:0))
      mergeFailed("TN_NATIVE_MERGE_FAILED");
    if(useGroups)for(let i=0;i<parts.length;i++){
      const part=parts[i]!;
      const count=part.index?.count??part.getAttribute("position").count;
      result.addGroup(offset,count,i);
      offset+=count;
    }
    return result;
  }
  export function mergeParts(parts:readonly IMergePart[],options:IMergePartsOptions):BufferGeometry {
    if(!parts.length)throw new Error("mergeParts("+options.label+"): the part list is empty.");
    const indexed=parts.every(part=>part.geometry.index!==null);
    const normal=options.preserve?.includes("normal")??false;
    const uv=options.preserve?.includes("uv")??false;
    const color=parts[0]!.color!==undefined;
    const provenance:string[]=[];
    const out=new BufferGeometry();
    const temp:BufferGeometry[]=[];
    const ids=new Float64Array(parts.length);
    try {
      for(let i=0;i<parts.length;i++){
        const part=parts[i]!;
        const source=part.geometry;
        if(color!==(part.color!==undefined))throw new Error(options.label+" part "+i+" inconsistent color");
        if(normal && !source.hasAttribute("normal"))throw new Error(options.label+" part "+i+" missing normal");
        if(uv && !source.hasAttribute("uv"))throw new Error(options.label+" part "+i+" missing uv");
        provenance.push(...readAssetProvenance(source.userData));
        const placed=!indexed && source.index!==null ? source.toNonIndexed() : source.clone();
        temp.push(placed);
        // Cooked meshes use normalized integer channels. Decode before applying a placement
        // so translation cannot clamp to the storage range, and merge like channels.
        for(const name of ["position","normal","uv"]){
          if(name==="normal"&&!normal || name==="uv"&&!uv)continue;
          const attr=placed.getAttribute(name);
          if(attr.normalized)placed.setAttribute(name,floatCopy(attr));
        }
        const matrix=part.matrix;
        if(matrix!==undefined)placed.applyMatrix4(matrix);
        if(color){
          const count=placed.getAttribute("position").count;
          const values=new Float32Array(count*3);
          writeColour(values,0,count,new Color(part.color));
          placed.setAttribute("color",new BufferAttribute(values,3));
        }
        ids[i]=placed.handle.id;
      }
      if(!playerMerge(out.handle.id,new Uint8Array(ids.buffer),indexed?1:0,normal?1:0,uv?1:0,color?1:0))
        mergeFailed("TN_NATIVE_MERGE_FAILED "+options.label);
      if(!normal)out.computeVertexNormals();
      writeAssetProvenance(out.userData,provenance);
      return out;
    } finally {
      for(const g of temp)g.dispose();
    }
  }`,
 ].join("\n"));
 writeFileSync(join(out,"instanced-model.ts"),readFileSync(join(packages,"core/src/instanced-model.ts"),"utf8")
  .replace('import {\n  type BufferGeometry,\n  type InstancedMesh,\n  type Material,\n  Matrix4,\n  type Mesh,\n  Object3D,\n} from "three";\n', 'import { BufferGeometry, InstancedMesh, Material, Matrix4, Mesh, Object3D, SkinnedMesh } from "three";\n')
  .replace('import {\n  ancestorAssetProvenance,\n  readAssetProvenance,\n  writeAssetProvenance,\n} from "./asset-provenance.js";\n', 'import { ancestorAssetProvenance, readAssetProvenance, writeAssetProvenance } from "player-instances";\n')
  .replace('import type { IInstancedLodOptions } from "./instanced-batch-lod.js";\n', 'import type { IInstancedLodOptions } from "player-instances";\n')
  .replace('import { type IInstancedPlacement, InstancedBatch, composePlacement } from "./instanced-batch.js";\n', 'import { type IInstancedPlacement, InstancedBatch, composePlacement } from "player-instances";\n')
  .replace('import { baseGeometryOf } from "./model-lod.js";\nimport { meshSections } from "./world-model-sections.js";\n', `function baseGeometryOf(mesh: Mesh): BufferGeometry { return mesh.geometry; }
interface IMeshSection { readonly material: Material | undefined; readonly group?: { readonly start: number; readonly count: number }; }
function meshSections(mesh: Mesh): IMeshSection[] {
  const materials = mesh.material;
  return Array.isArray(materials)
    ? mesh.geometry.groups.map((group: { readonly start: number; readonly count: number; readonly materialIndex?: number }) => ({ material: materials[group.materialIndex ?? 0] as Material | undefined, group }))
    : [{ material: materials }];
}
`)
  .replace(`function extractLocalMatrices(
  mesh: Mesh & { isInstancedMesh?: boolean },
  toRoot: Matrix4,
): Matrix4[] {
  const baseMatrix = new Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld);
  if (mesh.isInstancedMesh !== true) return [baseMatrix];
  const instanced = mesh as InstancedMesh;`, `function extractLocalMatrices(mesh: Mesh, toRoot: Matrix4): Matrix4[] {
  const baseMatrix = new Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld);
  if (!(mesh instanceof InstancedMesh)) return [baseMatrix];
  const instanced = mesh;`)
  .replace(`function isStaticMesh(
  mesh: Mesh & { isMesh?: boolean; isSkinnedMesh?: boolean },
  skip: ((mesh: Mesh) => boolean) | undefined,
): boolean {
  return mesh.isMesh === true && mesh.isSkinnedMesh !== true && skip?.(mesh) !== true;
}

`, "")
  .replace("    slice.userData = { ...slice.userData };", "    slice.userData = {};")
  .replace(`  source.traverse((object) => {
    const renderable = object as Mesh & {
      isMesh?: boolean;
      isSkinnedMesh?: boolean;
      isInstancedMesh?: boolean;
    };
    if (!isStaticMesh(renderable, skip)) return;`, `  source.traverse((object) => {
    if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return;
    if (skip !== undefined && skip(object)) return;
    const renderable = object;`)
  .replace(`      registerPart(
        geometry,
        section.material,
        renderable.name || section.material.name,
        localMatrices,
        provenance,
      );`, `      const material = section.material;
      registerPart(geometry, material, renderable.name || material.name, localMatrices, provenance);`)
  .replace(`  for (const target of [mesh, ...mesh.children]) {
    writeAssetProvenance(target.userData, [...readAssetProvenance(target.userData), ...provenance]);
  }`, `  writeAssetProvenance(mesh.userData, [...readAssetProvenance(mesh.userData), ...provenance]);
  for (const child of mesh.children) {
    writeAssetProvenance(child.userData, [...readAssetProvenance(child.userData), ...provenance]);
  }`)
  .replace(`        const batch = new InstancedBatch({
          geometry: part.geometry,
          material: part.material,
          ...(this.#autoLod !== undefined ? { autoLod: this.#autoLod } : {}),
        });`, `        const batchOptions: { geometry: BufferGeometry; material: Material; autoLod?: IInstancedLodOptions["autoLod"] } = {
          geometry: part.geometry,
          material: part.material,
        };
        if (this.#autoLod !== undefined) batchOptions.autoLod = this.#autoLod;
        const batch = new InstancedBatch(batchOptions);`)
  .replace("    return [...built];", "    return built.slice();"));
 const platform=source("platform").filter(s=>["IPlatformInfo","PlatformRuntime","PlatformOS","PlatformFormFactor","isWeb","isMobile","isConsole","isTouchscreenAvailable"].includes(s.name?.text));
 const settings=source("look/exposure-settings").filter(s=>!ts.isImportDeclaration(s) && !ts.isFunctionDeclaration(s));
 if(typed) {
   stageAutoBatch(out,source);
   stageScreen(out,source);
   stageParticles(out,source);
   writeFileSync(join(out,"tracers.ts"),source("tracers").map(s=>s.getText()).join("\n"));
   stageGPUReadback(out,source);
   writeFileSync(join(out,"atmosphere.ts"),readFileSync(new URL("atmosphere.ts",import.meta.url),"utf8"));
   const billboard=readFileSync(join(packages,"core/src/billboard.ts"),"utf8")
     .replace(/import \{ billboardFace \} from "\.\/engine-hooks\.js";\n/,"")
     .replace(/if \(\s*billboardFace\([\s\S]*?\n {2}\}\n/,"this.object.__tnBillboardFace(camera, this.lockAxis === undefined ? 0 : LOCK_AXIS_CODE[this.lockAxis]);\n    return this;\n  }\n");
   writeFileSync(join(out,"billboard.ts"),billboard);
   const sprite=readFileSync(join(packages,"core/src/sprite-animator.ts"),"utf8")
     .replace(/const image = options\.texture\.image as \{ height\?: unknown; width\?: unknown \} \| null \| undefined;/,
       'const image = options.texture.image as { readonly height: number; readonly width: number } | null | undefined;')
     .replace("return { ...frame };","return { duration: frame.duration, height: frame.height, width: frame.width, x: frame.x, y: frame.y };")
     .replace("    this.texture.updateMatrix();\n","");
   writeFileSync(join(out,"sprite-animator.ts"),sprite);
   stageSoftBody(out,source);
   stageWater(out,source);
   stageOcean(out,source);
   stageBloom(out,source);
   stageFilmic(out,source);
   // Use the same screen-space reach and Jimenez fit as core's indirect AO composite.
   writeFileSync(join(out,"contact.ts"),[...source("look/ao-multibounce"),...source("look/ao-reach")]
     .filter(s=>s.declarationList && s.getText().startsWith("export const ")).map(s=>s.getText()).join("\n"));
   // Use the same histogram, adaptation curve and policy as core. TSL nodes
   // have one LLVM layout and native Loop accepts the end node directly.
   const graph=source("look/exposure-graph").filter(s=>s.moduleSpecifier?.text!=="./exposure-settings.js");
   const policy=source("look/exposure-settings").filter(s=>["exposureMeter","exposureLuminance","exposureReductionSizes","validateExposureSettings"].includes(s.name?.text));
   const apply=source("look/auto-exposure").find(s=>s.name?.text==="applyExposure");
   const checks=settings.find(s=>s.name?.text==="IExposureSettings").members.filter(m=>m.name.text!=="enabled")
    .map(m=>`if(!Number.isFinite(Math.fround(value.${m.name.text}))) throw new Error("Invalid exposure ${m.name.text}");`).join("\n");
   writeFileSync(join(out,"exposure.ts"),[
     'import {dot,vec3} from "three/tsl";',
     'import {type IExposureSettings} from "@threenative/core";',
     ...[...graph,...policy,apply].map(s=>s.getText()),
   ].join("\n").replace("Node, TextureNode","TslNode, TextureNode")
     .replace(/\bNode(<"\w+">)?/g,"TslNode")
     .replace("Loop({ start: 0, end: perTile }","Loop(perTile")
     .replace(/for \(const key of Object.keys\(exposureSettings\)[\s\S]*?\n {2}}/,checks));
   // The player owns the render loop. Keep core's six shaders, sizing and draw order.
   const local=source("look/local-exposure")[0].getSourceFile().text;
   const draws=Array.from(local.matchAll(/\[(this\.#\w+Material), (this\.#\w+Target)\]/g),m=>`draw(${m[1]},${m[2]});`);
   if(draws.length!==6)throw new Error("Local exposure passes changed");
   writeFileSync(join(out,"local.ts"),local
     .replace(/import \{\s+Node,[\s\S]*?type ColourTexture = TextureNode;/,
       'import {NodeMaterial,type TslNode} from "three/webgpu";\nimport {exposureMeter} from "./exposure.js";\nimport {exposureSettings} from "@threenative/core";\ntype ColourTexture=TslNode;')
     .replace("middleGrey: exposureSettings.key,", "get middleGrey(){return exposureSettings.key;},")
     .replace(' extends Node<"float">',"")
     .replace(/ {2}readonly #exposure:.*| {2}#rendererState:.*| {4}super\(.+| {4}this\.#exposure = exposure;| {4}this\.updateBeforeType = .*| {4}super\.dispose\(\);/g,"")
     .replace('constructor(input: ColourTexture, exposure: Node<"float">)',"constructor(input: ColourTexture, side:number,height:number)")
     .replace(/ {2}}\s+override setup[\s\S]*?super\.setup\(builder\);/,"this.resize(side,height);\n  }\n  gain(exposure:TslNode):TslNode {")
     .replace("this.#exposure.log2()","exposure.log2()")
     .replace("const weight = (dx ? fx : fx.oneMinus()).mul","const wx=dx ? fx : fx.oneMinus(); const weight = wx.mul")
     .replace(/ {2}get gainNode[\s\S]*?renderer\.getDrawingBufferSize\(this\.#size\);/,"  private resize(side:number,height:number):void { this.#size.set(side,height);")
     .replace(/ {4}this\.#rendererState \?\?=[\s\S]*?override dispose/,`  }\n  update(draw:(m:NodeMaterial,t:RenderTarget)=>void):void {\n${draws.join("\n")}\n  }\n  dispose`)
     .replace(/Node<"\w+">/g,"TslNode")
     .replace(/const inRange = logs[\s\S]*?;/,`const inRange = ${[..."xyzw"].map(c=>`logs.${c}.greaterThanEqual(LOG_MIN).and(logs.${c}.lessThanEqual(128))`).join(".and(")})));`));

 }
 const quality=source("look/quality").filter(s=>!ts.isImportDeclaration(s));
 const environment=(name)=>source(`render/environment/${name}`).filter(s=>!ts.isImportDeclaration(s));
 const snapshot=environment("environmentSnapshot").map(s=>s.getText()
   .replace("readonly image: unknown;",'readonly image: { readonly canvas: ReturnType<Texture["canvasImage"]>; readonly pixels: ReturnType<Texture["pixelImage"]> | null } | null;')
   .replace("image: source?.image ?? null,","image: source === null ? null : { canvas: source.canvasImage(), pixels: source.canvasImage() === null ? source.pixelImage() : null },")
   .replace("(source?.image ?? null) === snapshot.image","(source === null ? snapshot.image === null : snapshot.image !== null && source.canvasImage() === snapshot.image.canvas && (source.canvasImage() !== null || source.pixelImage() === snapshot.image.pixels))"));
 const contribution=source("render/environment/environmentContribution").map(s=>s.getText());
 const sampling=environment("environmentSampling").find(s=>s.name?.text==="IEnvironmentSample");
 writeFileSync(join(out,"gate.ts"),[
  'import type { QualityTier } from "./core.js";',
  ...environment("gate").map(s=>s.getText()),...snapshot,...contribution,sampling.getText(),
  // Core admits GPU samples only on web. Preserve the refusal and the same stale-readback check.
  `export async function sampleEnvironment(_renderer:unknown,scene:Scene,environment:IMaterialLightingEnvironment):Promise<IEnvironmentSample>{
    if (environment.web) throw new Error("TN_NATIVE_WEB_RENDERER");
    return {...captureEnvironmentSnapshot(scene),measurement:unknown("Environment GPU sampling is unqualified on this platform/renderer.")};
  }`,
 ].join("\n"));
 // Keep WaveField's packed CPU and shader math together. Scriptw needs concrete
 // array and graph types, and distinguishes tuples from records via Array.isArray.
 const waves = readFileSync(join(packages,"core/src/wave-field.ts"),"utf8")
  .replace("Readonly<Float32Array>", "Float32Array")
  .replaceAll("readonly [number, number]", "[number, number]")
  .replace("[directionX, directionZ] as const", "[directionX, directionZ] as [number, number]")
  .replaceAll('"x" in value', "!Array.isArray(value)")
  .replace('import type { Node } from "three/webgpu";', 'import type { TslNode } from "three/webgpu";')
  .replaceAll(/Node<"(?:vec2|vec3|float)">/g, "TslNode");
 writeFileSync(join(out,"wave-field.ts"),waves);
 const world=source("look/world-environment");
 const options=world.find(s=>s.name?.text==="IWorldEnvironmentOptions");
 // Callback graphs have no static layout in Scriptw 0.5.1. Typed kits name the grade fields (filmic.mjs).
 const unsupported=new Set(["authoredStages",...(typed?[]:["colorGrade"]),"filmicCurve","giVisualize"]);
 const fields=options.members.filter(m=>!unsupported.has(m.name.text)).map(m=>m.getText());
 // The fixed surface can build a final, scene-linear stage after the built-in graph.
 fields.push("readonly authoredStages?: () => readonly {readonly name: string;after?:string;before?:string;afterOutputTransform?:boolean;build?:(input:unknown,context:{tier:ChainTier})=>unknown;dispose?:()=>void}[];");
 const types=world.filter(s=>["ChainTier","ScreenSpaceAA","SsgiQuality","TonemapMode"].includes(s.name?.text));
 types.push(source("look/default-tone-mapping").find(s=>s.name?.text==="RendererToneMapping"));
 const path=join(out,"core.ts");
 writeFileSync(path,[
  'export * from "player-lifecycle";',
  typed?'export * from "./tracers.js";export {softCircleDataTexture} from "./particles.js";import type {ColorGradeOptions} from "./filmic.js";':"",
  tileFields?'export * from "./grass-field.js"; export * from "./scatter-field.js";':"",
  'export * from "player-random";',
  'export { reconcileMirroredClips } from "./mirror-clips.js";',
  'export function debugValue(name: string): string | undefined { return debugFlag(name) ? "1" : undefined; }',
  'export async function fetchAsset(assets: import("player-context").Assets, path: string): Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }> { const bytes = await assets.load(path); let text = ""; for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i] ?? 0); return { ok: true, status: 200, json: async () => JSON.parse(text), arrayBuffer: async () => bytes.buffer as ArrayBuffer }; }',
  'export * from "player-flight";',
  'export * from "player-path";',
  'export * from "player-shake";',
  'export * from "./pose.js";',
  'export { InstancedModel, INSTANCED_MODEL_DEFAULT_CELL_SIZE, type IInstancedModelOptions, type IInstancedModelBuildOptions } from "./instanced-model.js";',
  'export { AnimationComposer, type IAnimationComposerOptions } from "./animation-composer.js";',
  'export interface ILodChain { readonly levels: readonly import("three").BufferGeometry[]; }',
  'export function lodChainOf(_geometry: import("three").BufferGeometry): ILodChain | undefined { return undefined; }',
  'export * from "./animation-blend.js";',
  'export { WaveField } from "./wave-field.js";',
  'export { RippleField, type IRippleFieldFlow, type IRippleFieldOptions } from "player-ripple";',
  'export { onLaunchFailure, type ILaunchFailure } from "player-launch";',
  'export * from "player-instances";',
  'export * from "./streaming.js";',
  'export { SpringArm3D, type SpringArmProbe, FollowCamera3D } from "player-arm";',
  'export * from "player-vehicle-mount";',
  source("debug").find(s=>s.name?.text==="envName").getText(),
  `declare function playerDebugFlag(key:Uint8Array):number;
  export function debugFlag(name:string):boolean {
    const flag=playerDebugFlag(new TextEncoder().encode(envName(name)));
    if(flag<0)throw new Error("TN_PLAYER_DEBUG_FLAG "+name);
    return flag===1;
  }`,
  // Same descriptor as the headless Linux host in v8_main.cpp.
  'const platform:Readonly<IPlatformInfo>={runtime:"native",os:"linux",formFactor:"desktop",maxTouchPoints:0};',
  'export function getPlatform():Readonly<IPlatformInfo>{ return platform; }',
  'export function baseGeometryOf(mesh:{ readonly geometry: import("three").BufferGeometry }):import("three").BufferGeometry { return mesh.geometry; }',
  'export interface IGame<TState = object, TPhysics = undefined> { readonly state: { getState(): TState }; }',
  ...(typed?[
    'export interface IComputeRenderer { compute(node: import("three/webgpu").TslNode): void; }',
    'export interface IComputeDriven { readonly warmupNodes: readonly import("three/webgpu").ComputeNode[]; attachRenderer(renderer: IComputeRenderer): void; process(renderer: IComputeRenderer, camera?: import("three").Camera): void; detach(): void; readonly released: boolean; readonly processCadence?: "fixed" | "render"; }',
    'export { GPUReadback } from "./gpu-readback.js";',
    'export * from "./atmosphere.js";',
    'export { Billboard3D, type BillboardLockAxis, type IBillboard3DOptions } from "./billboard.js";',
    'export { SpriteAnimator3D, type ISpriteFrame3D, type ISpriteAnimator3DOptions, type SpritePlaybackMode } from "./sprite-animator.js";',
  ]:[]),
  `export interface IWorldEnvironmentOptions { ${fields.join("\n")} }`,
  `export interface IWorldEnvironmentStageContext { readonly depthNode: import("three/webgpu").TslNode; readonly tier: ChainTier; readonly camera: import("three").Camera; }`,
  typed ? 'export type { ChainStage } from "core-types";' : 'export type { OutputRenderer, ChainStage } from "core-types";',
  ...[...platform,...types,...settings,...quality].map(s=>s.getText()),
 ].join("\n"));
 return path;
}

// A kit with plugin hooks stages the start after its hook loop, at another indent.
export const nativeStart="ctx.goto(game.startScene);";

export function playerEntry(out,sourceGame,ffi,frames,hud,{staticOnly=false}={}){
 const packages=fileURLToPath(new URL("../../../",import.meta.url));
 ffi.functions.push({name:"playerMerge",symbol:"playerMerge",params:["f64","bytes","u32","u32","u32","u32"],returns:"f64"});
 const kit=nativeKit(out,sourceGame,packages,join(packages,"runtime-native/spikes/scriptc/lifecycle.ts"));
 const core=kit.core;
 // PRD-1003: try the native-css lowering first. A HUD it rejects runs as the game's own web UI in
 // the WebKit overlay the V8 player uses (Linux), fed tn:state frames, so no game hits this wall.
 let overlay=false;
 let lowered;
 let hudBefore=census.count;
 const allowWebOverlay=hud?.web!==false;
 if (hud) {
   if (!kit.context) {
     if (censusMode()) census.hole("hud", "TN_SCRIPTW_HUD", relative(resolve(sourceGame,"../.."), resolve(sourceGame)), "TN_SCRIPTW_HUD requires a typed game entry");
     else throw new Error("TN_SCRIPTW_HUD requires a typed game entry");
   } else {
     hudBefore=census.count;
     try { lowered=hud(out,resolve(sourceGame)); } catch (error) {
       const message=String(error?.message ?? error);
       if (allowWebOverlay && message.startsWith("TN_HUD_UNSUPPORTED")) overlay=true;
       else if (censusMode()) census.hole("hud", /^(TN_[A-Z0-9_]+)/u.exec(message)?.[1] ?? "TN_HUD_FAILED", "hud", message.slice(0, 160));
       else throw error;
     }
     if (!overlay && allowWebOverlay && lowered!==undefined && lowered.web!==false && censusMode() && census.count>hudBefore) overlay=true;
   }
 }
 if (overlay && process.platform!=="linux") {
   if (censusMode()) {
     census.hole("hud", "TN_SCRIPTW_WEB_UI", "hud", "the web-overlay HUD route is Linux only");
     overlay=false;
   } else {
     throw new Error("TN_SCRIPTW_WEB_UI: the web-overlay HUD route is Linux only");
   }
 }
 if (overlay) {
   const rejected=census.dropSince("hud", hudBefore);
   console.log(`TN_SCRIPTW_HUD_ROUTE web-overlay${rejected?` (${rejected} native-css lowering rejections)`:""}`);
   hud.overlay=true;
   const present="const presented = playerPresent();";
   const startupPresent="const startupPresent = playerPresent();";
   const contextLine="const ctx = createContext(game, phase);";
   const staged=readFileSync(core,"utf8");
   if(!staged.includes(present)||!staged.includes(startupPresent)||!staged.includes(contextLine))throw new Error("Missing native presentation");
   // The overlay is drained before every present, the startup frames' too: on the web the HUD is in
   // the page when the world shows, so the reveal waits for the overlay's tn:ready (45 s budget).
   const pump=`for(let n=playerWebUiTake(webUiInbox);n!==-1;n=playerWebUiTake(webUiInbox)){
      if(n<-1){webUiInbox=new Uint8Array(-n-2);continue;}
      const intent=webUiIntent(webUiDecoder.decode(webUiInbox.subarray(0,n)));
      if(intent==="tn:ready"){webUiReady=true;game.ui.connected=true;webUiLast="";webUiConnect();}
      else if(intent!==undefined)game.ui.send(intent);
    }
    if(webUiReady){
      // core ui-bridge.ts: covered while any startup hold keeps the cover up, ready from its lift.
      const phase=ctx.startup.phase==="ready"?"ready":"covered";
      if(phase!==webUiPhase){webUiPhase=phase;playerWebUi(webUiEncoder.encode('{"type":"tn:startup","phase":"'+phase+'"}'));}
      const frame='{"type":"tn:state","state":'+JSON.stringify(ctx.state.getState())+'}';
      if(frame!==webUiLast){webUiLast=frame;if(!playerWebUi(webUiEncoder.encode(frame)))throw new Error("TN_SCRIPTW_WEB_UI_POST");}
    }
    `;
   writeFileSync(core,`declare function playerWebUi(frame:Uint8Array):number;
declare function playerWebUiTake(into:Uint8Array):number;
const webUiEncoder=new TextEncoder();
const webUiDecoder=new TextDecoder();
let webUiInbox=new Uint8Array(4096);
let webUiReady=false;
let webUiLast="";
let webUiPhase="";
let webUiConnect:()=>void=()=>{};
// ponytail: intent names only, as every bridge intent so far; a JSON payload needs JSON.parse in Scriptw.
function webUiIntent(frame:string):string|undefined{
  const key='"intent":"';
  const at=frame.indexOf(key);
  if(at<0)return undefined;
  const end=frame.indexOf('"',at+key.length);
  return end<0?undefined:frame.slice(at+key.length,end);
}
`+staged.replace(present,pump+present).replace(startupPresent,pump+startupPresent)
  .replace(contextLine,`${contextLine}
  ctx.startup.hold("ui-overlay",new Promise<void>((done)=>{webUiConnect=done;}));`));
 }
 if (hud && !overlay && lowered) {
   const {interactive,range,weather,web}=lowered;
   if(range){
     ffi.functions.push({name:"playerHudValue",symbol:"playerHudValue",params:[],returns:"f64"});
     ffi.functions.push({name:"playerHudDragging",symbol:"playerHudDragging",params:[],returns:"u32"});
   }
   if(weather)for(const name of ["playerHudCapture","playerHudCaptureBytes","playerHudReducedMotion"])ffi.functions.push({name,symbol:name,params:[],returns:"u32"});
   const weatherTick=weather?'const relay=(name:string,payload?:unknown)=>game.ui.send(name,payload);weatherFrame(ctx.state.getState(),ctx.frameTime,ctx.input.raw.keys.has("Escape"),ctx.input.raw.keys.has("KeyP"),ctx.input.raw.keys.has("KeyF"),relay);':"";
   const timing=range?',ctx.frameTime,ctx.input.raw.keys.has("Escape")':"";
   if(interactive)ffi.functions.push({name:"playerHudAction",symbol:"playerHudAction",params:[],returns:"u32"});
   ffi.functions.push({name:"playerHudFullscreen",symbol:"playerHudFullscreen",params:[],returns:"u32"});
   ffi.functions.push({name:"playerHudSetFullscreen",symbol:"playerHudSetFullscreen",params:["bool"],returns:"i32"});
   ffi.functions.push({name:"playerHudCanvas",symbol:"playerHudCanvas",params:["u32","f64"],returns:"u32"});
   ffi.functions.push({name:"playerHudPointX",symbol:"playerHudPointX",params:[],returns:"f64"});
   ffi.functions.push({name:"playerHudPointY",symbol:"playerHudPointY",params:[],returns:"f64"});
   ffi.functions.push({name:"playerHudButton",symbol:"playerHudButton",params:[],returns:"u32"});
   ffi.functions.push({name:"playerHudModifiers",symbol:"playerHudModifiers",params:[],returns:"u32"});
   ffi.functions.push({name:"playerHud",symbol:"playerHud",params:["bytes"],returns:"u32"});
   ffi.functions.push({name:"playerHudClose",symbol:"playerHudClose",params:[],returns:"void"});
   const present="const presented = playerPresent();";
   const startupPresent="const startupPresent = playerPresent();";
   const staged=readFileSync(core,"utf8");
   if(!staged.includes(present)||!staged.includes(startupPresent))throw new Error("Missing native presentation");
   const start=nativeStart;
   if(!staged.includes(start))throw new Error("Missing native start");
   const enter="active = await enterScene(game, ctx, active, phase, held, settle > 0 && !counted);";
   if(web&&!staged.includes(enter))throw new Error("Missing native scene entry");
   const events=interactive?`
    for(let id=playerHudAction();id>0;id=playerHudAction()){
      const action=hudAction(id,playerHudModifiers()${range?",playerHudValue(),playerHudDragging()!==0":""});
      if(action!==undefined && !ctx.canvasLayer.opaque)${weather?"weatherAction(action,relay)":"game.ui.send(action.name,action.payload)"};
    }`:"";
   const hudPost=`if(!ctx.canvasLayer.opaque){const nextHud=renderHud(ctx.state.getState(),playerSurfaceHeight()${timing});if(nextHud!==lastHud){lastHud=nextHud;if(!playerHud(hudEncoder.encode(nextHud)))throw new Error("TN_SCRIPTW_HUD_POST");}}`;
   writeFileSync(core, `${web?'import {UI_READY_INTENT} from "@threenative/core/ui-layer";':""}
import {renderHud${weather?",weatherFrame,weatherAction":""}${interactive?",hudAction":""}} from "./hud.js";
${interactive?"declare function playerHudAction():number;declare function playerHudModifiers():number;":""}
${range?"declare function playerHudValue():number; declare function playerHudDragging():number;":""}
declare function playerHud(batch:Uint8Array):number;
declare function playerHudClose():void;
const hudEncoder=new TextEncoder();
let lastHud:string|null=null;
`+staged.replace("tslRelease();","playerHudClose(); tslRelease();").replace(enter,
    // V8's web UI mounts after the first scene has loaded and announces ready then, so the
    // announcement follows the scene's initial state instead of being overwritten by it.
    web?`${enter}\n    if (!game.ui.connected) {\n      game.ui.connected = true;\n      game.ui.send(UI_READY_INTENT);\n    }`:enter)
    .replace(startupPresent,`${hudPost}\n    ${startupPresent}`)
    .replace(present,`${weatherTick}${events}
    ${hudPost}
    ${present}`));
 }
 const game=kit.game;
 // Three's Matrix4.setPosition accepts one Vector3 or three coordinates.
 // Generated Scriptw math implements both, but requires y/z on the vector arm.
 const support = join(out,"support.ts");
 writeFileSync(support,readFileSync(support,"utf8")
  .replace("setPosition(x: number | Vector3, y: number, z: number): this {",
    "setPosition(x: number | Vector3, y?: number, z?: number): this {")
  .replace("te[ 12 ] = x;",'if(y === undefined || z === undefined)throw new Error("Matrix4.setPosition needs a Vector3 or three numbers");\n        te[ 12 ] = x;'));
 if(game!==sourceGame) appendFileSync(join(out,"support.ts"),`
export type Renderer = import("player-lifecycle").RawRenderer;
export type WebGPURenderer = import("player-lifecycle").RawRenderer;
export type WebGLRenderer = import("player-lifecycle").RawRenderer;
`);
 // Specialize the shared ThreeNative clipping factory to the player's
 // concrete classes. Scriptw cannot pass constructors inside a record.
 const decalFile=join(packages,"three-native/src/addons/decal.ts");
 const decal=ts.createSourceFile(decalFile,readFileSync(decalFile,"utf8"),ts.ScriptTarget.Latest,true)
   .statements.find(s=>s.name?.text==="defineDecalGeometry").body.statements;
 writeFileSync(join(out,"decal.ts"),[
   'import {BufferGeometry,Euler,Float32BufferAttribute,Matrix3,Matrix4,Mesh,Vector3} from "three";',
   ...decal.slice(1,-1).map(s=>(ts.isClassDeclaration(s)?"export ":"")+s.getText()
     .replace('const normalAttribute = geometry.getAttribute("normal");',
       'const normalAttribute = geometry.hasAttribute("normal") ? geometry.getAttribute("normal") : null;')
     .replace('const positionAttribute = geometry.getAttribute("position");',
       'if(!geometry.hasAttribute("position"))return; const positionAttribute = geometry.getAttribute("position");')),
 ].join("\n"));
 writeFileSync(join(out,"skeleton-clone.ts"),`import {Object3D,SkeletonUtils} from "three";
 export function clone(object:Object3D):Object3D{
    const copy=new SkeletonUtils().clone(object);
    copy.readModelChildren();
    return copy;
 }`);

 // Scriptw has no Uint8Array.indexOf lowering yet; scan for the header newline instead.
 const hdr=join(packages,"three-native/src/addons/hdr.ts");
 writeFileSync(join(out,"hdr.ts"),readFileSync(hdr,"utf8")
  .replace('"./data-utils.js"',JSON.stringify(join(packages,"three-native/src/addons/data-utils.js")))
  .replace("const end = bytes.indexOf(0x0a, pos);","let end = pos;\n    while (end < bytes.length && bytes[end] !== 0x0a) end++;\n    if (end === bytes.length) end = -1;"));
 // The player has no Web Storage. Keep the option's two-method shape for callers that pass one.
 writeFileSync(join(out,"launch.ts"),readFileSync(join(packages,"core/src/launch-diagnostics.ts"),"utf8")
  .replaceAll('Pick<Storage, "getItem" | "setItem">',"{ getItem(key: string): string | null; setItem(key: string, value: string): void }"));
 writeFileSync(join(out,"hdr-loader.ts"),`import {Assets} from "player-context";
 import {DataTexture,LinearFilter,LinearSRGBColorSpace,HalfFloatType,RGBAFormat} from "three";
 import {parseHDR} from "player-hdr";
 export class HDRLoader {
   private dataType:number=HalfFloatType;
   private path="";
   setDataType(type:number):this{this.dataType=type;return this;}
   setPath(path:string):this{this.path=path;return this;}
   async loadAsync(url:string):Promise<DataTexture>{
     const bytes=await new Assets().load(this.path+url);
     const image=parseHDR(bytes.buffer as ArrayBuffer,this.dataType);
     const texture=new DataTexture(image.data,image.width,image.height,RGBAFormat,image.type);
     texture.colorSpace=LinearSRGBColorSpace;
     texture.minFilter=LinearFilter;
     texture.magFilter=LinearFilter;
     texture.flipY=true;
     texture.needsUpdate=true;
     return texture;
   }
 }`);
 const paths={
  "player-ripple":[join(packages,"core/src/ripple-field.ts")],
  "player-launch":[join(out,"launch.ts")],
  "player-browser":[join(packages,"runtime-native/spikes/scriptc/browser.ts")],
  "player-hdr":[join(out,"hdr.ts")],
  "three/addons/loaders/HDRLoader.js":[join(out,"hdr-loader.ts")],
  "three/examples/jsm/loaders/HDRLoader.js":[join(out,"hdr-loader.ts")],
  "@threenative/core":[coreEntry(out,packages,kit.game!==sourceGame,kit.spells,kit.fields)],
  "@threenative/core/render/environment":[join(out,"gate.ts")],
  "@threenative/core/ui-layer":[join(out,"ui-layer.ts")],
  "@threenative/core/world":[join(out,"world.ts")],
  "player-lifecycle":[core],
  "player-context":[kit.context ?? join(packages,"core/src/scriptw.ts")],
  "player-config":[join(packages,"core/src/config.ts")],
  "player-random":[join(out,"random.ts")],
  "player-flight":[join(out,"flight.ts")],
  "player-path":[join(packages,"core/src/path-follow.ts")],
  "player-shake":[join(packages,"core/src/camera-shake.ts")],
  "player-instances":[join(out,"instances.ts")],
  "player-edges":[stageEdges(out)],
  "player-arm":[join(out,"spring-arm.ts")],
  "player-vehicle-mount":[join(packages,"core/src/vehicle-mount.ts")],
  "@threenative/core/bake":[join(out,"loft.ts")],
  "player-report":[join(packages,"core/src/report-once.ts")],
  "player-entities":[join(out,"entity-snapshot.ts")],
  "player-loop":[join(out,"loop.ts")],
  "core-types":[join(packages,"core/dist/index.d.ts")],
  "@threenative/core/playtest":[core],
  "@threenative/physics":[physicsEntry(out)],
  "three/examples/jsm/utils/SkeletonUtils.js":[join(out,"skeleton-clone.ts")],
  "three/addons/loaders/GLTFLoader.js":[join(out,"gen/bindings.ts")],
  "three/examples/jsm/loaders/GLTFLoader.js":[join(out,"gen/bindings.ts")],
  "three/addons/utils/SkeletonUtils.js":[join(out,"skeleton-clone.ts")],
  "three/addons/utils/BufferGeometryUtils.js":[join(out,"instances.ts")],
  "three/examples/jsm/utils/BufferGeometryUtils.js":[join(out,"instances.ts")],
  "three/addons/geometries/RoundedBoxGeometry.js":[join(out,"gen/bindings.ts")],
  "three/addons/libs/meshopt_decoder.module.js":[join(packages,"runtime-native/spikes/scriptc/meshopt.ts")],
  "three/addons/loaders/DRACOLoader.js":[join(packages,"runtime-native/spikes/scriptc/meshopt.ts")],
  "three/addons/loaders/KTX2Loader.js":[join(packages,"runtime-native/spikes/scriptc/meshopt.ts")],
  "three-mesh-bvh":[join(packages,"runtime-native/spikes/scriptc/bvh.ts")],
  "three-mesh-bvh/webgpu":[join(packages,"runtime-native/spikes/scriptc/bvh.ts")],
  "three/addons/tsl/display/GodraysNode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/SharpenNode.js":[join(out,"gen/support.ts")],
  "three/addons/geometries/DecalGeometry.js":[join(out,"decal.ts")],
  "three/addons/tsl/display/TRAANode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/BloomNode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/DenoiseNode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/GTAONode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/SSRNode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/SMAANode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/FilmNode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/Lut3DNode.js":[join(out,"gen/support.ts")],
  "three/addons/tsl/display/SSGINode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/TRAANode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/BloomNode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/DenoiseNode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/GTAONode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/SSRNode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/SMAANode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/FilmNode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/Lut3DNode.js":[join(out,"gen/support.ts")],
  "three/examples/jsm/tsl/display/SSGINode.js":[join(out,"gen/support.ts")],
  "three/addons/loaders/LUTCubeLoader.js":[join(out,"lut-cube-loader.ts")],
  "three/examples/jsm/loaders/LUTCubeLoader.js":[join(out,"lut-cube-loader.ts")],
  "three/addons/controls/OrbitControls.js":[join(out,"orbit-controls.ts")],
  "three/examples/jsm/controls/OrbitControls.js":[join(out,"orbit-controls.ts")],
  "@threenative/core/hot":[join(out,"hot.ts")],
  "@threenative/core/worker":[join(out,"worker.ts")],
  "@threenative/playtest/three":[join(out,"playtest-three.ts")],
  "@threenative/physics/navigation":[join(out,"navigation.ts")],
 };
 writeFileSync(join(out,"lut-cube-loader.ts"),[
  'import {Assets} from "player-context";',
  'import {Data3DTexture,Vector3} from "three";',
  'const lutDecoder = new TextDecoder();',
  readFileSync(join(packages,"three-native/src/addons/lut-cube-loader.ts"),"utf8")
   .replace(/interface ICubeClasses \{[\s\S]*?\n\}\n/u, "")
   .replace(/export function defineLUTCubeLoader\([\s\S]*?\)\s*\{\s*\n\s*return class LUTCubeLoader \{/u, "export class LUTCubeLoader {")
   .replaceAll("classes.textureClass", "Data3DTexture")
   .replaceAll("classes.vectorClass", "Vector3")
   .replaceAll("line.split(\"#\")[0]?.trim().split(/\\s+/u) ?? []", "(line.split(\"#\")[0] ?? \"\").trim().split(/\\s+/u)")
   .replaceAll("const values = (target ? words.slice(1) : words).map(Number);", "const sliceWords = target !== undefined ? words.slice(1) : words;\n  const values = sliceWords.map(Number);")
   .replaceAll("await read(resolved)", "lutDecoder.decode(await new Assets().load(resolved))")
   .replaceAll("this.manager?.itemStart?.(resolved);", "{ const _m = this.manager; if (_m) { const _f = _m.itemStart; if (_f) _f(resolved); } }")
   .replaceAll("this.manager?.itemError?.(resolved);", "{ const _m = this.manager; if (_m) { const _f = _m.itemError; if (_f) _f(resolved); } }")
   .replaceAll("this.manager?.itemEnd?.(resolved);", "{ const _m = this.manager; if (_m) { const _f = _m.itemEnd; if (_f) _f(resolved); } }")
   .replace(/Object\.assign\(texture3D,\s*\{([\s\S]*?)\}\);/u,
     'texture3D.type=this.type;texture3D.magFilter=1006;texture3D.minFilter=1006;texture3D.wrapS=1001;texture3D.wrapT=1001;texture3D.wrapR=1001;texture3D.generateMipmaps=false;texture3D.needsUpdate=true;')
   .replace(/\n\}\s*$/u, "\n"),
 ].join("\n"));
 writeFileSync(join(out,"orbit-controls.ts"),`import {EventDispatcher,type Camera,Spherical,Vector3} from "three";
export class OrbitControls extends EventDispatcher {
  target = new Vector3();
  enabled = true;
  enableDamping = false;
  dampingFactor = 0.05;
  enableZoom = true;
  zoomSpeed = 1;
  enableRotate = true;
  rotateSpeed = 1;
  enablePan = true;
  panSpeed = 1;
  autoRotate = false;
  autoRotateSpeed = 2;
  minDistance = 0;
  maxDistance = Infinity;
  minPolarAngle = 0;
  maxPolarAngle = Math.PI;
  minAzimuthAngle = -Infinity;
  maxAzimuthAngle = Infinity;
  private spherical = new Spherical();
  private target0 = new Vector3();
  private position0 = new Vector3();
  constructor(public object: Camera, _domElement?: unknown) {
    super();
    this.saveState();
  }
  getPolarAngle(): number { return this.spherical.phi; }
  getAzimuthalAngle(): number { return this.spherical.theta; }
  getDistance(): number { return this.object.position.distanceTo(this.target); }
  saveState(): void { this.target0.copy(this.target); this.position0.copy(this.object.position); }
  reset(): void { this.target.copy(this.target0); this.object.position.copy(this.position0); this.update(); }
  update(deltaTime = 1 / 60): boolean {
    if (!this.enabled) return false;
    const offset = new Vector3().copy(this.object.position).sub(this.target);
    this.spherical.setFromVector3(offset);
    if (this.autoRotate && deltaTime > 0) this.spherical.theta -= (2 * Math.PI / 60) * this.autoRotateSpeed * deltaTime;
    this.spherical.phi = Math.max(this.minPolarAngle, Math.min(this.maxPolarAngle, this.spherical.phi));
    this.spherical.radius = Math.max(this.minDistance, Math.min(this.maxDistance, this.spherical.radius));
    offset.setFromSphericalCoords(this.spherical.radius, this.spherical.phi, this.spherical.theta);
    this.object.position.copy(this.target).add(offset);
    this.object.lookAt(this.target);
    return true;
  }
  listenToKeyEvents(_domElement: unknown): void {}
  stopListenToKeyEvents(): void {}
  dispose(): void {}
}
`);
 writeFileSync(join(out,"hot.ts"),`export interface IHotDiagnostics {
  readonly reloads: number;
  readonly entities: number;
  readonly sceneObjects: number;
  readonly canvases: number;
}
export function assertPortableState(_state: unknown): void {}
export function acceptHotUpdate(_game: unknown, _hot?: unknown): void {}
`);
 writeFileSync(join(out,"worker.ts"),`export type WorkerScope = EventTarget & Record<string, unknown> & { postMessage(data: unknown): void };
export function serveWorkerGame(..._args: unknown[]): never {
  throw new Error("TN_NATIVE_WORKER_UNSUPPORTED: Web Workers are not used on the native Scriptw player");
}
export function startWorkerGame(..._args: unknown[]): never {
  throw new Error("TN_NATIVE_WORKER_UNSUPPORTED: Web Workers are not used on the native Scriptw player");
}
`);
 writeFileSync(join(out,"playtest-three.ts"),`export const SCENE_LIGHT_CAP = 32;
export const SCENE_WALK_OBJECT_CAP = 2048;
export const PLAYTEST_PHYSICS_BODY_LIMIT = 512;
export const PLAYTEST_PHYSICS_SAMPLE_LIMIT = 4096;
export interface IThreePlaytestBridgeInstallation { uninstall(): void; }
export function installThreePlaytestBridge(_options?: unknown): IThreePlaytestBridgeInstallation {
  return { uninstall(): void {} };
}
export function observeSceneResources(_scene?: unknown, _camera?: unknown): Record<string, unknown> { return {}; }
export function adviseThreeRenderWorkload(_input?: unknown): Record<string, unknown> { return {}; }
export function connectDevicePlaytestBridge(_bridge?: unknown, _endpoint?: unknown): { uninstall(): void } {
  return { uninstall(): void {} };
}
export function readPlaytestEndpoint(): string | undefined { return undefined; }
export class ThreePlaytestPhysicsRecorder {
  constructor(_physics?: unknown) {}
  record(): void {}
  snapshot(): readonly unknown[] { return []; }
}
`);
 writeFileSync(join(out,"navigation.ts"),`export interface INavigationContext { readonly regions: Set<unknown>; readonly agents: Set<unknown>; readonly obstacles: Set<unknown>; }
export async function recast(): Promise<never> {
  throw new Error("TN_NATIVE_UNSUPPORTED_NAVIGATION: recast-navigation WASM is not linked in Scriptw native host");
}
export class NavigationRegion3D {
  constructor(_options?: unknown) {
    throw new Error("TN_NATIVE_UNSUPPORTED_NAVIGATION: recast-navigation WASM is not linked in Scriptw native host");
  }
}
export class NavigationAgent3D {
  constructor(_options?: unknown) {
    throw new Error("TN_NATIVE_UNSUPPORTED_NAVIGATION: recast-navigation WASM is not linked in Scriptw native host");
  }
}
export class NavigationObstacle3D {
  constructor(_options?: unknown) {
    throw new Error("TN_NATIVE_UNSUPPORTED_NAVIGATION: recast-navigation WASM is not linked in Scriptw native host");
  }
}
`);
 if(kit.audio) paths["player-audio"]=[join(packages,"runtime-native/spikes/scriptc/audio.ts")];
 paths["@threenative/core/net"]=[join(packages,"runtime-native/spikes/scriptc/net.ts")];
 writeFileSync(join(out,"mirror-clips.ts"),`import { Bone, type AnimationClip, type Object3D } from "three";
export function reconcileMirroredClips(root: Object3D, clips: readonly AnimationClip[]): boolean {
  if (clips.length === 0) return false;
  const bones = new Map<string, Bone>();
  root.traverse((object) => {
    if (object instanceof Bone) bones.set(object.name, object);
  });
  if (bones.size === 0) return false;
  let voters = 0, mirrored = 0;
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf(".");
      if (track.name.slice(dot + 1) !== "position") continue;
      const bone = bones.get(track.name.slice(0, dot));
      if (bone === undefined) continue;
      const bindZ = bone.position.z;
      if (Math.abs(bindZ) < 1e-6) continue;
      const values = track.values;
      let sum = 0, count = 0;
      for (let index = 2; index < values.length; index += 3) { sum += values[index] ?? 0; count += 1; }
      if (count === 0) continue;
      const meanZ = sum / count;
      if (Math.abs(meanZ) < Math.abs(bindZ) * 0.25) continue;
      voters += 1;
      if (Math.abs(meanZ + bindZ) < Math.abs(meanZ - bindZ)) mirrored += 1;
    }
  }
  if (voters < 4 || mirrored / voters < 0.8) return false;
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf(".");
      const property = track.name.slice(dot + 1);
      const values = track.values;
      if (property === "position") {
        for (let index = 2; index < values.length; index += 3) values[index] = -(values[index] ?? 0);
      } else if (property === "quaternion") {
        for (let index = 0; index < values.length; index += 4) {
          values[index] = -(values[index] ?? 0);
          values[index + 1] = -(values[index + 1] ?? 0);
        }
      }
    }
  }
  return true;
}
`);
 if(kit.spells) paths["@threenative/core/spells"]=[join(out,"spells/index.ts")];
 if(kit.vfx){stageVfx(out,packages);paths["@threenative/core/vfx"]=[join(out,"vfx/index.ts")];}
 if(kit.storage) {
  const backend=join(packages,"backend/src");
  const select=(name,keys)=>ts.createSourceFile(name,readFileSync(join(backend,name+".ts"),"utf8"),ts.ScriptTarget.Latest,true)
    .statements.filter(s=>keys.includes(s.name?.text ?? s.declarationList?.declarations[0].name.text)).map(s=>s.getText());
  writeFileSync(join(out,"cache.ts"),[
    ...select("protocol",["NAME_RE","isValidName","isRecord"]),
    ...select("cache",["NAMESPACE","ICachedValue","IStorageContext","item","putItem"])
  ].join("\n").replace("Storage | null",'typeof import("@threenative/backend").localStorage | null'));
  paths["@threenative/backend"]=[join(packages,"runtime-native/spikes/scriptc/backend.ts")];
  paths["player-cache"]=[join(out,"cache.ts")];
 }
 for(const lib of [buildHost(out,kit.storage?resolve(sourceGame):undefined,{staticOnly}),buildPhysics(out,{staticOnly}),buildRenderer(out,hud?(overlay?"web":Boolean(lowered)):false,kit.audio,{staticOnly})]){
  ffi.ffi_format=lib.ffi_format??ffi.ffi_format;
  ffi.functions.push(...lib.functions);
  ffi.libraries.splice(1,0,...lib.libraries);
  ffi.system_libraries=[...new Set([...ffi.system_libraries,...lib.system_libraries])];
 }
 const entry=join(out,"player.ts");
 if(!Number.isSafeInteger(frames)||frames<=0)throw new Error("Expected positive frame count");
 const gameImport = JSON.stringify(`./${relative(out,resolve(game)).replace(/\.ts$/, ".js")}`);
const gameSource = readFileSync(resolve(game), "utf8");
const namedGame = !/\bexport\s+default\b/.test(gameSource) && /\bexport\s+(?:async\s+)?function\s+createGame\b/.test(gameSource) ? "createGame" : null;
writeFileSync(entry,`
import "player-browser";
${namedGame ? `import { ${namedGame} } from ${gameImport};\nconst game = ${namedGame}();` : `import game from ${gameImport};`}
import {runGame} from "@threenative/core";
declare function playerRender(scene:number,camera:number):number;
// The frame budget ends the run, as a closed page: a game timer (a HUD publish interval) must not hold it open.
runGame(game,${frames},(scene,camera)=>playerRender(scene.handle.id,camera.handle.id)).then(()=>process.exit(0));
`);
 return {entry,paths,gameEntry:game};
}
