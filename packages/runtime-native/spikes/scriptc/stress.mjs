import { readFileSync,writeFileSync } from "node:fs";
import { join } from "node:path";
export function stageStress(out, core, source){
 const rewrite=(file,transform)=>writeFileSync(file,transform(readFileSync(file,"utf8")));
 const dir=join(out,"kit/src");
 const shadow=source("render/virtual-shadow-options").match(/^export const (BASE_INVALIDATION_DELAY|DEFAULT_MIN_CASTER_TEXELS|DEFAULT_STATIC_AFTER_FRAMES|DEFAULT_EXPENSIVE_REFRESH_SHARE) = .*;$/gm).join("\n");
 const billboard=source("billboard").replace(/import \{ billboardFace .*?;\n/,"").replace(/if \(\s*billboardFace\([\s\S]*?return this;/,"");
 writeFileSync(join(out,"billboard.ts"),billboard);
 rewrite(join(dir,"render/stressStrata.ts"),s=>`import {debugFlag} from "@threenative/core";\n${s.slice(s.indexOf("export const STRATA"),s.indexOf("export interface IStrataContext"))}${s.slice(s.indexOf("const LAKE_CENTER"),s.indexOf("function groundY("))}`);
 rewrite(join(dir,"scenes/Stress.ts"), s=>s
 .replace(/(?:type IStrataPreparedWorld|prepareStrataWorldCells|setupStrataLayers),/g,"")
 .replace(/#strataWorld: .*?;/,"").replaceAll(/this\.#strataWorld = .*?;/g,"")
 .replace(/const \[mannequin, sky, lodProp, strataWorld\]/,'if(debugFlag("strata"))throw new Error("TN_NATIVE_UNSUPPORTED strata");const [mannequin, sky, lodProp]')
 .replace(/\s*strataEnabled\("worldCells"\)[\s\S]*?\: undefined,/,"")
 .replace(/const strataSetup = setupStrataLayers\([\s\S]*?this\.#disposeStrata = strataSetup.dispose;/,"")
 .replace("strataSetup.tick(clock, dt, still);","")
 .replace(/\s*#disposeStrata:.*?;/,"").replaceAll(/this\.#disposeStrata.*?;/g,"")
 .replace("key.shadow.shadowNode = shadowNode;","shadowNode.attach(key);")
 .replace(/new URLSearchParams\(globalThis.location\?\.search \?\? ""\)\.get\("(\w+)"\)/g,'numericOption("$1")')
 .replace(/let audioListener: AudioListener[\s\S]*?counts.audio = audioVoices.length;\s*\}/,'if(extended("audio"))throw new Error("TN_NATIVE_UNSUPPORTED WebAudio");')
 .replace(/for \(const voice of audioVoices\)[\s\S]*?audioListener\?\.removeFromParent\(\);/,"")
 .replace("get preset() {","preset:()=>{")
 .replace("light.dispose();","light.castShadow=false;")
 .replace("  Billboard3D,","  Billboard3D,numericOption,")
 );
 rewrite(join(dir,"stressReport.ts"),s=>s.replace(/\(globalThis as \{ __TN_STRESS__[\s\S]*?__TN_STRESS__ = report;/,'console.log("TN_STRESS_REPORT "+JSON.stringify(report));')
 .replace(/\(globalThis as \{ __tnGpuSegments.*?;/,"")
 .replaceAll('Omit<IStressReport, "schema" | "seconds" | "windows" | "metrics">','{commit:string;preset:()=>string;layers:string[];adapter:string;viewport:string;counts:Record<string,number>}')
 .replaceAll("this.#scene.preset","this.#scene.preset()")
 .replace(/const stages = Object.fromEntries\([\s\S]*?\n {4}\);/,'const stages:Record<string,number>={}; for(const name of stageNames){const v=pick(w=>w.stages?.[name]?.p50);if(v!==null)stages[name]=v;}')
 .replace(/const samples = \(globalThis as .*?;(?=\n)/,"const samples:number[][]=[];"));
 rewrite(core,s=>`${s.replace('import("./kit/src/render/adaptiveQuality.js").IQualityWindow','IFrameBudgetWindow').replace("readonly gpuClass?: { class: string };","readonly gpuClass?: { class: string; fields?:{vendor:string;architecture:string} };")
 .replace('let window=0; let prior=0;', 'let window=0; let prior=0;const budget=new NativeBudget();')
 .replace('game.finishFrame?.(); active.render();','const simulationEnd=playerClock(); game.finishFrame?.(); active.render();')
 .replace('frameMs.push((endTime-startTime)*1000);','frameMs.push((endTime-startTime)*1000);budget.observe((simulationEnd-startTime)*1000,(endTime-simulationEnd)*1000,game.paused);')
 .replace(/const rank=\(samples:number\[\]\)=>[\s\S]*?game.config.frameBudget.onWindow\(.*?;\n/, 'game.config.frameBudget.onWindow(budget.close(++window,intervals,frameMs));\n')}\nexport { CORE_VERSION as version };export {Billboard3D} from "./billboard.js";\n${shadow}\n${readFileSync(new URL("stats.ts",import.meta.url),"utf8")}`);
}
