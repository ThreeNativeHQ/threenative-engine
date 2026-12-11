import {readFileSync,writeFileSync} from "node:fs";
import {relative,resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";
import {buildHost} from "./host.mjs";
import {buildPhysics,physicsEntry} from "./physics.mjs";
import {buildRenderer} from "./render.mjs";

// Keep the renderer implementation out of the player when importing its public option types.
function coreEntry(out,packages) {
 if(process.platform!=="linux") throw new Error("Scriptw player requires the Linux headless host");
 const source=(name)=> {
  const path=join(packages,"core/src",`${name}.ts`);
  return ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true).statements;
 };
 const loop=source("loop").filter(s=>["IAfterPhysicsPhase","IAfterPhysicsContext","AfterPhysicsCallback","createAfterPhysicsPhase","afterPhysics"].includes(s.name?.text));
 writeFileSync(join(out,"loop.ts"),loop.map(s=>s.getText()).join("\n"));
 const platform=source("platform").filter(s=>["IPlatformInfo","PlatformRuntime","PlatformOS","PlatformFormFactor","isMobile","isTouchscreenAvailable"].includes(s.name?.text));
 const settings=source("look/exposure-settings").filter(s=>!ts.isImportDeclaration(s) && !ts.isFunctionDeclaration(s));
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
 const world=source("look/world-environment");
 const options=world.find(s=>s.name?.text==="IWorldEnvironmentOptions");
 // Callback graphs and mapped grading types have no static layout in Scriptw 0.5.1.
 const unsupported=new Set(["authoredStages","colorGrade","filmicCurve","giVisualize"]);
 const fields=options.members.filter(m=>!unsupported.has(m.name.text)).map(m=>m.getText());
 const types=world.filter(s=>["ChainTier","ScreenSpaceAA","SsgiQuality","TonemapMode"].includes(s.name?.text));
 types.push(source("look/default-tone-mapping").find(s=>s.name?.text==="RendererToneMapping"));
 const path=join(out,"core.ts");
 writeFileSync(path,[
  'export * from "player-lifecycle";',
  // Same descriptor as the headless Linux host in v8_main.cpp.
  'const platform:Readonly<IPlatformInfo>={runtime:"native",os:"linux",formFactor:"desktop",maxTouchPoints:0};',
  'export function getPlatform():Readonly<IPlatformInfo>{ return platform; }',
  `export interface IWorldEnvironmentOptions { ${fields.join("\n")} }`,
  'export type { OutputRenderer, ChainStage } from "core-types";',
  ...[...platform,...types,...settings,...quality].map(s=>s.getText()),
 ].join("\n"));
 return path;
}

export function playerEntry(out,game,ffi,frames){
 const packages=fileURLToPath(new URL("../../../",import.meta.url));
 const core=join(packages,"runtime-native/spikes/scriptc/lifecycle.ts");
 const addons=join(packages,"three-native/src/addons");
 const paths={
  "@threenative/core":[coreEntry(out,packages)],
  "@threenative/core/render/environment":[join(out,"gate.ts")],
  "player-lifecycle":[core],
  "player-loop":[join(out,"loop.ts")],
  "core-types":[join(packages,"core/dist/index.d.ts")],
  "@threenative/core/playtest":[core],
  "@threenative/physics":[physicsEntry(out)],
  "three/addons/utils/BufferGeometryUtils.js":[join(addons,"buffer-geometry-utils.ts")],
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
