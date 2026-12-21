import { readFileSync,writeFileSync } from "node:fs";
import { join } from "node:path";
export function stageStress(out, core, source){
 const rewrite=(file,transform)=>writeFileSync(file,transform(readFileSync(file,"utf8")));
 const dir=join(out,"kit/src");
 const shadow=source("render/virtual-shadow-options").match(/^export const (BASE_INVALIDATION_DELAY|DEFAULT_MIN_CASTER_TEXELS|DEFAULT_STATIC_AFTER_FRAMES|DEFAULT_EXPENSIVE_REFRESH_SHARE) = .*;$/gm).join("\n");
 const billboard=source("billboard").replace(/import \{ billboardFace .*?;\n/,"").replace(/if \(\s*billboardFace\([\s\S]*?\n {2}\}\n/,"this.object.__tnBillboardFace(camera, this.lockAxis === undefined ? 0 : LOCK_AXIS_CODE[this.lockAxis]);\n    return this;\n  }\n");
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
 .replace(/let audioListener: AudioListener[\s\S]*?counts.audio = audioVoices.length;\s*\}/,`let audioBus: AudioBus | undefined;
  if (extended("audio")) {
    audioBus = new AudioBus({ camera: ctx.camera });
    const silent = audioBus.listener.context.createBuffer(1, 256, 48000);
    for (let i = 0; i < EXTENDED_SIZES.audio; i += 1) {
      const walker = walkers[i];
      if (i >= EXTENDED_SIZES.audio / 2 && walker !== undefined) {
        audioBus.playAt(silent, walker.holder, { loop: true, volume: 0, refDistance: 4, rolloffFactor: 1 });
      } else {
        const [fx, fz] = fires[i % Math.max(1, fires.length)] ?? [0, 0];
        const anchor = new Object3D();
        anchor.position.set(fx, 1.5, fz);
        ctx.add(anchor);
        audioBus.playAt(silent, anchor, { loop: true, volume: 0, refDistance: 4, rolloffFactor: 1 });
      }
    }
    counts.audio = EXTENDED_SIZES.audio;
  }`)
 .replace(/for \(const voice of audioVoices\)[\s\S]*?audioListener\?\.removeFromParent\(\);/,"audioBus?.dispose();")
 .replace("get preset() {","preset:()=>{")
 .replace("light.dispose();","light.castShadow=false;")
 .replace("  Billboard3D,","  AudioBus,\n  Billboard3D,numericOption,")
 .replace("  AudioListener,\n","")
 .replace("  PositionalAudio,\n","")
 );
 rewrite(join(dir,"stressReport.ts"),s=>`import { nativeGpuSegments } from "@threenative/core";\n${s.replace(/\(globalThis as \{ __TN_STRESS__[\s\S]*?__TN_STRESS__ = report;/, 'console.log("TN_STRESS_REPORT "+JSON.stringify(report));')
 .replace(/\(globalThis as \{ __tnGpuSegments.*?;/,"nativeGpuSegments.length = 0;")
 .replaceAll('Omit<IStressReport, "schema" | "seconds" | "windows" | "metrics">','{commit:string;preset:()=>string;layers:string[];adapter:string;viewport:string;counts:Record<string,number>}')
 .replaceAll("this.#scene.preset","this.#scene.preset()")
 .replace("    jsAllocKbP50: number | null;\n  };",`    jsAllocKbP50: number | null;
    loopStartP50Ms: number;
    loopStartP95Ms: number;
    presentPosted: number;
    presentCompleted: number;
    presentFailed: number;
    presentMissedCompletions: number;
    presentCompletedFps: number | null;
    presentCompletedP50Ms: number | null;
    presentCompletedP95Ms: number | null;
    activeUpdateP50Ms: number | null;
    activeRenderP50Ms: number | null;
    zeroStepUpdateP50Ms: number | null;
    zeroStepRenderP50Ms: number | null;
  };`)
 .replace(/const median = \(values: readonly number\[\]\): number => \{[\s\S]*?\n\};/,`const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return Number.NaN;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};`)
 .replace(/const stages = Object.fromEntries\([\s\S]*?\n {4}\);/,'const stages:Record<string,number>={}; for(const name of stageNames){const v=pick(w=>w.stages?.[name]?.p50);if(v!==null)stages[name]=v;}')
 .replace(/const samples = \(globalThis as .*?;(?=\n)/,"const samples:number[][]=nativeGpuSegments;")
 .replace("    const stageNames = new Set<string>();",`    let presentPosted = 0, presentCompleted = 0, presentFailed = 0, presentMissedCompletions = 0;
    for (const w of windows) {
      const p = w.presentation;
      if (p) {
        presentPosted += p.posted;
        presentCompleted += p.completed;
        presentFailed += p.failed;
        presentMissedCompletions += p.missedCompletions;
      }
    }
    const stageNames = new Set<string>();`)
 .replace("        loadMs: this.#loadMs,",`        loadMs: this.#loadMs,
        loopStartP50Ms: required("presented.p50", (w) => w.presented.p50),
        loopStartP95Ms: required("presented.p95", (w) => w.presented.p95),
        presentPosted,
        presentCompleted,
        presentFailed,
        presentMissedCompletions,
        presentCompletedFps: pick((w) => w.presentation?.completedFps ?? undefined),
        presentCompletedP50Ms: pick((w) => w.presentation?.completedIntervals?.p50),
        presentCompletedP95Ms: pick((w) => w.presentation?.completedIntervals?.p95),
        activeUpdateP50Ms: pick((w) => w.phases?.activeUpdate?.p50),
        activeRenderP50Ms: pick((w) => w.phases?.activeRender?.p50),
        zeroStepUpdateP50Ms: pick((w) => w.phases?.zeroStepUpdate?.p50),
        zeroStepRenderP50Ms: pick((w) => w.phases?.zeroStepRender?.p50),`)}`);
 const stats=readFileSync(new URL("stats.ts",import.meta.url),"utf8");
 rewrite(core,s=>`${s}\nexport { CORE_VERSION as version, nativeGpuSegments };export {Billboard3D} from "./billboard.js";\n${source("render/virtual-shadow-layers")}\n${shadow}\n${stats.slice(0,stats.indexOf("interface ISummary"))}`);
}
