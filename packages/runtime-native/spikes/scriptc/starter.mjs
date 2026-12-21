import {stageStress} from "./stress.mjs";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";
function stageTimers(out,core,source){
  const schedule=source("schedule").replace(/export type ScheduleHandle[\s\S]*?export interface ITweenOptions/,`
    export interface ScheduleHandle { cancel():void; }
    export interface ITweenOptions`)
    .replace(/function createHandle[\s\S]*?export class Scheduler/,"export class Scheduler")
    .replaceAll("IScheduleEntry & { handle: ScheduleHandle }","IScheduleEntry")
    .replace("handle: undefined as never,","").replaceAll("return entry.handle;","return {cancel:entry.cancel};")
    .replace("let resolve!: () => void;", "")
    .replace("let settled = false;", "let resolve: () => void;let settled = false;")
    .replace("entry.handle = createHandle(entry.cancel, () => entry.active);","")
    .replace(/tween<T extends object>\([\s\S]*?if \(duration === 0\)/,`
    tween(target:Vector3|Euler, properties:{x?:number;y?:number;z?:number}, duration:number,options?:ITweenOptions):Promise<void>{
      assertDelay(duration,"duration");
      const ease=options?.ease;
      const x=target.x,y=target.y,z=target.z;
      const tx=properties.x,ty=properties.y,tz=properties.z;
      if((tx!==undefined&&(!Number.isFinite(x)||!Number.isFinite(tx)))||
         (ty!==undefined&&(!Number.isFinite(y)||!Number.isFinite(ty)))||
         (tz!==undefined&&(!Number.isFinite(z)||!Number.isFinite(tz))))throw new TypeError("Tween needs finite coordinates.");
      const apply=(weight:number)=>{
       if(tx!==undefined)target.x=weight===1?tx:x+(tx-x)*weight;
       if(ty!==undefined)target.y=weight===1?ty:y+(ty-y)*weight;
       if(tz!==undefined)target.z=weight===1?tz:z+(tz-z)*weight;
      };
      if (duration===0)`)
    .replaceAll('for (const { end, key } of values) (target as Record<string, unknown>)[key] = end;','apply(1);')
    .replace(/for \(const \{ end, key, start \} of values\) \{[\s\S]*?\n {6}}/,"apply(easedProgress);");
  writeFileSync(join(out,"scheduler.ts"),`import {Vector3,Euler} from "three";\n${schedule}`);
  writeFileSync(core,`import {Scheduler,type ITweenOptions} from "./scheduler.js";\n${readFileSync(core,"utf8")
  .replace("class KitContext extends BaseContext {",`class KitContext extends BaseContext {
      readonly scheduler=new Scheduler();
      every(fn:(dt:number)=>void){return this.scheduler.every(fn);}
      after(delay:number,fn:()=>void){return this.scheduler.after(delay,fn);}
      tween(target:Vector3|import("three").Euler,to:{x?:number;y?:number;z?:number},seconds:number,opts?:ITweenOptions){return this.scheduler.tween(target,to,seconds,opts);}
`)
  .replace("this.ctx?.renderCallbacks.clear();","this.ctx?.scheduler.clear();this.ctx?.renderCallbacks.clear();")
  .replace("while (!loadDone) {","while (!loadDone) { if (!game.paused) ctx.scheduler.tick(1 / 60);")
  .replace("ctx.tick();","ctx.tick();if(!game.paused)ctx.scheduler.tick(dt);")}`
  );
}
export function stageControls(out,packages,core,context,timers=false){
  const source=name=>readFileSync(join(packages,`core/src/${name}.ts`),"utf8");
  const adaptive=existsSync(join(out,"kit/src/render/adaptiveQuality.ts"));
  if(timers||adaptive)stageTimers(out,core,source);
  if(!adaptive)return;
  const parse=name=>ts.createSourceFile(`${name}.ts`,source(name),ts.ScriptTarget.Latest,true);
  const random=parse("random").statements.find(s=>s.name?.text==="createRandom");
  const draw=random.body.statements.find(s=>s.declarationList?.declarations[0].name.text==="random");
  const randomGenerator=`function trackedRandom(seed?:number) {
    ${random.body.statements.slice(0,random.body.statements.indexOf(draw)).map(s=>s.getText()).join("\n")}
    return {draw:${draw.declarationList.declarations[0].initializer.expression.getText()},
      state:()=>{if(!deterministic)throw new Error("state is unavailable on an unseeded random.");return state;}};
  }`;
  const input=parse("input");
  const names=["IInputBindingDescription","IDescribeBindingsOptions","IInputAction","KEY_LABELS","KEY_PREFIXES","MOUSE_LABELS","PAD_LABELS","PAD_SHARED","AXIS_LABELS","keyLabel","keyLabels","describeAction"];
  const controls=input.statements.filter(s=>names.includes(s.name?.text??s.declarationList?.declarations[0].name.text)).map(s=>s.getText()).join("\n");
  const describe=input.statements.find(s=>s.name?.text==="InputMap").members.find(s=>s.name?.getText()==="describeBindings").getText()
    .replace("this.#bindingNames","this.descriptions.map(a=>a.name)")
    .replace("Object.hasOwn(this.#bindings, action) ? this.#bindings[action] : undefined","this.descriptions.find(a=>a.name===action)?.binding");
  writeFileSync(context,`${controls}\n${readFileSync(context,"utf8")
    .replace("bind(actions: IAction[]): void {",`private descriptions: IAction[]=[];\n${describe}\n bind(actions: IAction[]): void {this.descriptions=actions;`)}`);
  const target=source("target-fps").replace('from "./platform.js"','from "@threenative/core"');
  const standard=source("render/rough-diffuse").split("export function useRoughDiffuse(")[1]
    .replace("installRoughDiffuse();","")
    .replace("const material = (object as Partial<Mesh>).material;","if(!(object instanceof Mesh))return;const material=object.material;")
    .replace("!isStandard(each)","!(each instanceof MeshStandardMaterial || each instanceof MeshStandardNodeMaterial || each instanceof MeshPhysicalMaterial || each instanceof MeshPhysicalNodeMaterial)");
  writeFileSync(join(out,"extras.ts"),[target,'import {Mesh,MeshStandardMaterial,MeshStandardNodeMaterial,MeshPhysicalMaterial,MeshPhysicalNodeMaterial,Object3D} from "three";',`export function useRoughDiffuse(${standard}`].join("\n"));
  const budget=source("frame-budget");
  const period=budget.match(/const DEFAULT_REPORT_EVERY = (\d+);/)[1];
  const stats=readFileSync(new URL("stats.ts",import.meta.url),"utf8");
  let text=readFileSync(core,"utf8");
  text=`${randomGenerator}\nexport * from "./extras.js";
export type {IInputBindingDescription} from "./context.js";
${text
        .replace("class KitContext extends BaseContext {",`class KitContext extends BaseContext {
      raycastMany(ray:{origin:Vector3;direction:Vector3;far:number;targets:import("three").Mesh[]}){
        let best:{distance:number}|undefined;
        for(const target of ray.targets){
          const hit=this.raycast({origin:ray.origin,direction:ray.direction,far:ray.far,targets:target});
          if(hit!==undefined && (best===undefined||hit.distance<best.distance))best=hit;
        }
        return best;
      }`)
  .replace("render(_ctx: ICtx): void {}", "render(): void {}").replace("active.render(ctx);","active.render();")
  .replace("stepSimulation(steps, active, settle > 0 && held.warming);",`{
      const pt = phaseTimingOn() ? playerClock() : 0;
      stepSimulation(steps, active, settle > 0 && held.warming);
      if (pt > 0) phaseRecord(23, playerClock() - pt);
    }`)
  .replace("if (frame > warmup) game.finishFrame?.();",`const simulationEnd=playerClock();
    if (phaseTimingOn()) {
      const pt = playerClock();
      if (frame > warmup) game.finishFrame?.();
      phaseRecord(0, playerClock() - pt);
    } else {
      if (frame > warmup) game.finishFrame?.();
    }`)
  .replace("ctx.autoBatch?.update(ticks);",`if (phaseTimingOn()) {
      const pt = playerClock();
      ctx.autoBatch?.update(ticks);
      phaseRecord(6, playerClock() - pt);
    } else {
      ctx.autoBatch?.update(ticks);
    }`)
  .replaceAll(" updateAudio();",` if (phaseTimingOn()) {
      const pt = playerClock();
      updateAudio();
      phaseRecord(7, playerClock() - pt);
    } else {
      updateAudio();
    }`)
  .replace(
    `    let pixels = ctx.interpolation.render(ctx.alpha, () => {
      ctx.scene.__tnUpdateMatrixWorld(false, true);
      tslUpdateReferences(ctx.camera, ctx.scene, frame + waited, ctx.renderer.quadRenderer);
      return ctx.renderer.draw(ctx.scene, ctx.camera, render, true);
    });`,
    `    const interpStart = phaseTimingOn() ? playerClock() : 0;
    let bodyElapsed = 0;
    let pixels = ctx.interpolation.render(ctx.alpha, () => {
      if (interpStart > 0) {
        const mw0 = playerClock();
        ctx.scene.__tnUpdateMatrixWorld(false, true);
        const mw1 = playerClock();
        phaseRecord(9, mw1 - mw0);
        tslUpdateReferences(ctx.camera, ctx.scene, frame + waited, ctx.renderer.quadRenderer);
        const tsl1 = playerClock();
        phaseRecord(10, tsl1 - mw1);
        const px = ctx.renderer.draw(ctx.scene, ctx.camera, render, true);
        bodyElapsed = playerClock() - mw0;
        return px;
      }
      ctx.scene.__tnUpdateMatrixWorld(false, true);
      tslUpdateReferences(ctx.camera, ctx.scene, frame + waited, ctx.renderer.quadRenderer);
      return ctx.renderer.draw(ctx.scene, ctx.camera, render, true);
    });
    if (interpStart > 0) phaseRecord(8, playerClock() - interpStart - bodyElapsed);
    const afterWorldStart = phaseTimingOn() ? playerClock() : 0;`
  )
  .replace("class Scene {", "class Scene { applicationPaused(_ctx:ICtx):void{} applicationResumed(_ctx:ICtx):void{}")
  .replace("interface IConfig {",`interface IConfig { frameBudget?: {onWindow:(w:IFrameBudgetWindow)=>void};`)
  .replace("  const dt = 1 / 60;",`  const dt = 1 / 60;
  const frameMs:number[]=[]; const intervals:number[]=[];
  let window=0; let prior=0; let windowTicks=0; let phaseWindow=0;
  const budget=new NativeBudget();
  const reportEvery=${period};`)
  .replace('    if (!playerBeginFrame(frame)) throw new Error("TN_PLAYER_METRICS");\n', '$&    const startTime=playerClock();\n')
  .replace("if (settle === 0) ctx.beginDraw();","const ticksAtStart=ticks; $&")
  // Close the window on the world draw. player.mjs inserts HUD paint immediately before presentation.
  .replace("const presented = playerPresent();",`
  const endTime = playerClock();
  if (phaseTimingOn()) phaseRecord(20, endTime - afterWorldStart);
  if(game.config.frameBudget){
    if(prior>0)intervals.push((startTime-prior)*1000);
    prior=startTime;
    frameMs.push((endTime-startTime)*1000);
    const substeps = ticks - ticksAtStart;
    budget.observe((simulationEnd-startTime)*1000,(endTime-simulationEnd)*1000,substeps);
    windowTicks += substeps;
    // Core reports on simulation ticks. A live, entirely held window counts frames.
    if(windowTicks >= reportEvery || (!clock && !windowTicks && frameMs.length>=reportEvery)){
      game.config.frameBudget.onWindow(budget.close(++window,intervals,frameMs));
      if (phaseTimingOn()) phaseWindow=window;
      windowTicks=0;
    }
  }
    const presentStart = phaseTimingOn() ? playerClock() : 0;
    const presented = playerPresent();
    const afterPresent = phaseTimingOn() ? playerClock() : 0;
    if (presentStart > 0) phaseRecord(21, afterPresent - presentStart);`)
  .replace(
    `    if (ctx.startup.phase === "ready") {
      if (hostPendingWork()) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      } else {
        await Promise.resolve();
      }
    }`,
    `$&
    if (phaseTimingOn()) {
      phaseRecord(22, playerClock() - afterPresent);
      phaseCommitFrame();
      if (phaseWindow) { phaseFlushWindow(phaseWindow); phaseWindow=0; }
    }`
  )}
${stats.slice(stats.indexOf("interface ISummary"))}`;
  writeFileSync(core,text);
  if(existsSync(join(out,"kit/src/scenes/Stress.ts")))stageStress(out,core,source);
}
