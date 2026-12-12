import {stagePose} from "./pose.mjs";
import {nativeKit} from "./kit.mjs";
import {appendFileSync,readFileSync,writeFileSync} from "node:fs";
import {relative,resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";
import {buildHost} from "./host.mjs";
import {buildPhysics,physicsEntry} from "./physics.mjs";
import {buildRenderer} from "./render.mjs";

// Keep the renderer implementation out of the player when importing its public option types.
function coreEntry(out,packages,typed) {
 if(process.platform!=="linux") throw new Error("Scriptw player requires the Linux headless host");
 const source=(name)=> {
  const path=join(packages,"core/src",`${name}.ts`);
  return ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true).statements;
 };
 stagePose(out,source);
 const loop=source("loop").filter(s=>["IAfterPhysicsPhase","IAfterPhysicsContext","AfterPhysicsCallback","createAfterPhysicsPhase","afterPhysics"].includes(s.name?.text));
 writeFileSync(join(out,"loop.ts"),loop.map(s=>s.getText()).join("\n"));
 // Kits use the callable part of IRandom. Scriptw cannot attach properties to a closure.
 const random=source("random").find(s=>s.name?.text==="createRandom");
 const steps=random.body.statements;
 const draw=steps.find(s=>s.declarationList?.declarations[0].name.text==="random");
 const generator=draw.declarationList.declarations[0].initializer.expression;
 writeFileSync(join(out,"random.ts"),[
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
  'import {Vector3} from "three";',
  'import {reportMarkerOnce} from "player-report";',
  arm.find(s=>s.name?.text==="SpringArmProbe").getText(),
  ...arm.filter(ts.isVariableStatement).filter(s=>["SPRING_ARM_MARKER","DEFAULT_MARGIN"].includes(s.declarationList.declarations[0].name.text)).map(s=>s.getText()),
  'interface ISpringArm3DOptions { readonly probe?: SpringArmProbe;',
  ...optionsArm.members.filter(m=>["margin","minLength","collision"].includes(m.name.text)).map(m=>m.getText()),'}',
  spring.getText().replace(branch.getText(),branch.thenStatement.getText()),
 ].join("\n"));
 // The static player has no streamed mesh recycling or baked LOD loader. Keep
 // core's capacity policy, placement validation, instance writes and bounds.
 const batch=source("instanced-batch");
 const pool=source("render/mesh-pool");
 const merge=source("merge-parts");
 const provenance=source("asset-provenance");
 writeFileSync(join(out,"instances.ts"),[
  'import {BufferGeometry,InstancedMesh,Material,Matrix4,Mesh,Object3D,Quaternion,SkinnedMesh,Vector3} from "three";',
  ...pool.filter(s=>s.name?.text==="pooledCapacity" || s.getText().startsWith("export const MESH_POOL_MIN_CAPACITY")).map(s=>s.getText()),
  source("geometry-capture").find(s=>s.getText().startsWith("export const GEOMETRY_ASSET_KEY ")).getText(),
  ...provenance.filter(s=>ts.isVariableStatement(s) || ["ancestorAssetProvenance","collectUnique","readAssetProvenance","writeAssetProvenance","copyAssetProvenance"].includes(s.name?.text)).map(s=>s.getText()),
  source("instanced-batch-lod").find(s=>s.name?.text==="IInstancedLodOptions").getText(),
  `function pooledMesh(geometry:BufferGeometry,material:Material,capacity:number):InstancedMesh {
    return new InstancedMesh(geometry,material,pooledCapacity(capacity));
  }
  function attachInstancedLod(_mesh:InstancedMesh,options:IInstancedLodOptions):void {
    if(options.lods!==undefined || (options.autoLod!==undefined && options.autoLod!==false))
      throw new Error("TN_NATIVE_INSTANCED_LOD_UNSUPPORTED");
  }`,
  ...batch.filter(s=>!ts.isImportDeclaration(s)).map(s=>s.getText()),
  ...merge.filter(s=>ts.isVariableStatement(s) || ["IMergeByMaterialOptions","IMergeGroup","verticesOf","trianglesOf","mergeByMaterial"].includes(s.name?.text)).map(s=>s.getText()
   // Scriptw checks a downcast at runtime. Narrow the object before reading mesh members.
   .replace(/const renderable = object as Mesh & .*?;\s*if \(!renderable.isMesh \|\| renderable.isSkinnedMesh\) return;/,
    "if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return; const renderable = object;")
   .replace("kept.push(instanced)","kept.push(renderable)")
   .replace(/^(\s*)instanced,$/m, "$1renderable,")
   .replace("renderable as InstancedMesh","object as InstancedMesh")
   .replace("renderable.isInstancedMesh !== true","!(object instanceof InstancedMesh)")
   .replace("piece.geometry.getAttribute(channel) !== undefined","piece.geometry.hasAttribute(channel)")),
  `interface IMergePart { geometry:BufferGeometry; matrix:Matrix4 }
  declare function playerMerge(target:number,parts:Uint8Array,indexed:number,normal:number,uv:number):number;
  function mergeParts(parts:IMergePart[],options:{label:string;preserve:readonly string[]}):BufferGeometry {
    const indexed=parts.every(part=>part.geometry.index!==null);
    const normal=options.preserve.includes("normal");
    const uv=options.preserve.includes("uv");
    const out=new BufferGeometry();
    const temp:BufferGeometry[]=[];
    const ids=new Float64Array(parts.length);
    try {
      for(let i=0;i<parts.length;i++){
        const part=parts[i]!;
        const source=part.geometry;
        if(uv && !source.hasAttribute("uv")) throw new Error(options.label+" missing uv");
        const placed=!indexed && source.index!==null ? source.toNonIndexed() : source.clone();
        temp.push(placed);
        placed.applyMatrix4(part.matrix);
        ids[i]=placed.handle.id;
      }
      if(!playerMerge(out.handle.id,new Uint8Array(ids.buffer),indexed?1:0,normal?1:0,uv?1:0))
        throw new Error("TN_NATIVE_MERGE_FAILED "+options.label);
      if(!normal)out.computeVertexNormals();
      return out;
    } finally {
      for(const g of temp)g.dispose();
    }
  }`,
 ].join("\n"));
 const platform=source("platform").filter(s=>["IPlatformInfo","PlatformRuntime","PlatformOS","PlatformFormFactor","isMobile","isTouchscreenAvailable"].includes(s.name?.text));
 const settings=source("look/exposure-settings").filter(s=>!ts.isImportDeclaration(s) && !ts.isFunctionDeclaration(s));
 if(typed) {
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
     .replace(/for \(const key of Object.keys\(exposureSettings\)[\s\S]*?\n  }/,checks));
   // The player owns the render loop. Keep core's six shaders, sizing and draw order.
   const local=source("look/local-exposure")[0].getSourceFile().text;
   const draws=Array.from(local.matchAll(/\[(this\.#\w+Material), (this\.#\w+Target)\]/g),m=>"draw("+m[1]+","+m[2]+");");
   if(draws.length!==6)throw new Error("Local exposure passes changed");
   writeFileSync(join(out,"local.ts"),local
     .replace(/import \{\s+Node,[\s\S]*?type ColourTexture = TextureNode;/,
       'import {NodeMaterial,type TslNode} from "three/webgpu";\nimport {exposureMeter} from "./exposure.js";\nimport {exposureSettings} from "@threenative/core";\ntype ColourTexture=TslNode;')
     .replace("middleGrey: exposureSettings.key,", "get middleGrey(){return exposureSettings.key;},")
     .replace(' extends Node<"float">',"")
     .replace(/  readonly #exposure:.*|  #rendererState:.*|    super\(.+|    this\.#exposure = exposure;|    this\.updateBeforeType = .*|    super\.dispose\(\);/g,"")
     .replace('constructor(input: ColourTexture, exposure: Node<"float">)',"constructor(input: ColourTexture, side:number)")
     .replace(/  }\s+override setup[\s\S]*?super\.setup\(builder\);/,"this.resize(side);\n  }\n  gain(exposure:TslNode):TslNode {")
     .replace("this.#exposure.log2()","exposure.log2()")
     .replace("const weight = (dx ? fx : fx.oneMinus()).mul","const wx=dx ? fx : fx.oneMinus(); const weight = wx.mul")
     .replace(/  get gainNode[\s\S]*?renderer\.getDrawingBufferSize\(this\.#size\);/,"  private resize(side:number):void { this.#size.set(side,side);")
     .replace(/    this\.#rendererState \?\?=[\s\S]*?override dispose/,"  }\n  update(draw:(m:NodeMaterial,t:RenderTarget)=>void):void {\n"+draws.join("\n")+"\n  }\n  dispose")
     .replace(/Node<"\w+">/g,"TslNode")
     .replace(/const inRange = logs[\s\S]*?;/,"const inRange = "+[..."xyzw"].map(c=>"logs."+c+".greaterThanEqual(LOG_MIN).and(logs."+c+".lessThanEqual(128))").join(".and(")+")));"));

 }
 const quality=source("look/quality").filter(s=>!ts.isImportDeclaration(s));
 const environment=(name)=>source(`render/environment/${name}`).filter(s=>!ts.isImportDeclaration(s));
 const snapshot=environment("environmentSnapshot").map(s=>s.getText().replace("image: unknown;",'image: Texture["image"] | null;'));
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
 // Callback graphs and mapped grading types have no static layout in Scriptw 0.5.1.
 const unsupported=new Set(["authoredStages","colorGrade","filmicCurve","giVisualize"]);
 const fields=options.members.filter(m=>!unsupported.has(m.name.text)).map(m=>m.getText());
 // A zero-argument factory may yield no stages on the fixed surface. The player
 // refuses nonempty graphs before drawing, including ones without declared names.
 fields.push("readonly authoredStages?: () => readonly {readonly name: string}[];");
 const types=world.filter(s=>["ChainTier","ScreenSpaceAA","SsgiQuality","TonemapMode"].includes(s.name?.text));
 types.push(source("look/default-tone-mapping").find(s=>s.name?.text==="RendererToneMapping"));
 const path=join(out,"core.ts");
 writeFileSync(path,[
  'export * from "player-lifecycle";',
  'export * from "player-random";',
  'export * from "player-flight";',
  'export * from "./pose.js";',
  'export { WaveField } from "./wave-field.js";',
  'export * from "player-instances";',
  'export { SpringArm3D, type SpringArmProbe } from "player-arm";',
  // Same descriptor as the headless Linux host in v8_main.cpp.
  'const platform:Readonly<IPlatformInfo>={runtime:"native",os:"linux",formFactor:"desktop",maxTouchPoints:0};',
  'export function getPlatform():Readonly<IPlatformInfo>{ return platform; }',
  `export interface IWorldEnvironmentOptions { ${fields.join("\n")} }`,
  typed ? 'export type { ChainStage } from "core-types";' : 'export type { OutputRenderer, ChainStage } from "core-types";',
  ...[...platform,...types,...settings,...quality].map(s=>s.getText()),
 ].join("\n"));
 return path;
}

export function playerEntry(out,sourceGame,ffi,frames){
 const packages=fileURLToPath(new URL("../../../",import.meta.url));
 ffi.functions.push({name:"playerRayDistance",symbol:"playerRayDistance",params:Array(8).fill("f64"),returns:"f64"});
 ffi.functions.push({name:"playerMerge",symbol:"playerMerge",params:["f64","bytes","u32","u32","u32"],returns:"f64"});
 const kit=nativeKit(out,sourceGame,packages,join(packages,"runtime-native/spikes/scriptc/lifecycle.ts"));
 const core=kit.core;
 const game=kit.game;
 if(game!==sourceGame) appendFileSync(join(out,"support.ts"),`
export type Renderer = import("player-lifecycle").RawRenderer;
export type WebGPURenderer = import("player-lifecycle").RawRenderer;
export type WebGLRenderer = import("player-lifecycle").RawRenderer;
`);
 const addons=join(packages,"three-native/src/addons");
 const paths={
  "@threenative/core":[coreEntry(out,packages,kit.game!==sourceGame)],
  "@threenative/core/render/environment":[join(out,"gate.ts")],
  "player-lifecycle":[core],
  "player-context":[kit.context ?? join(packages,"core/src/scriptw.ts")],
  "player-config":[join(packages,"core/src/config.ts")],
  "player-random":[join(out,"random.ts")],
  "player-flight":[join(packages,"core/src/flight.ts")],
  "player-instances":[join(out,"instances.ts")],
  "player-arm":[join(out,"spring-arm.ts")],
  "player-report":[join(packages,"core/src/report-once.ts")],
  "player-loop":[join(out,"loop.ts")],
  "core-types":[join(packages,"core/dist/index.d.ts")],
  "@threenative/core/playtest":[core],
  "@threenative/physics":[physicsEntry(out)],
  "three/addons/utils/BufferGeometryUtils.js":[join(addons,"buffer-geometry-utils.ts")],
  "three/addons/geometries/RoundedBoxGeometry.js":[join(out,"gen/bindings.ts")],
  "three/addons/geometries/DecalGeometry.js":[join(addons,"decal-geometry.ts")],
  "three/addons/tsl/display/TRAANode.js":[join(out,"gen/support.ts")],
 };
 for(const lib of [buildHost(out),buildPhysics(out),buildRenderer(out)]){
  ffi.ffi_format=lib.ffi_format??ffi.ffi_format;
  ffi.functions.push(...lib.functions);
  ffi.libraries.splice(1,0,...lib.libraries);
  ffi.system_libraries=[...new Set([...ffi.system_libraries,...lib.system_libraries])];
 }
 const entry=join(out,"player.ts");
 if(!Number.isSafeInteger(frames)||frames<=0)throw new Error("Expected positive frame count");
 writeFileSync(entry,`
import game from ${JSON.stringify(`./${relative(out,resolve(game)).replace(/\.ts$/, ".js")}`)};
import {runGame} from "@threenative/core";
declare function playerRender(scene:number,camera:number):number;
runGame(game,${frames},(scene,camera)=>playerRender(scene.handle.id,camera.handle.id));
`);
 return {entry,paths};
}
