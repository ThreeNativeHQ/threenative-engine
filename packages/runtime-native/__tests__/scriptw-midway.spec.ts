import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
// @ts-expect-error The spike generator has no declarations.
import { MIDWAY_USER_DATA, stageMidway, stagePlayerRead } from "../spikes/scriptc/midway.mjs";

// The page and engine surface Midway Open Pacific reaches beyond the starter kits.
it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "binds Midway's positional audio, frame callbacks, colour grade and page globals",
  () => {
    const out = makeTempDirSync("scriptw-midway-");
    try {
      mkdirSync(join(out, "src"));
      writeFileSync(
        join(out, "src/game.ts"),
        `import {defineGame} from "@threenative/core";
import {playtest} from "@threenative/core/playtest";
import {Start,type GameState} from "./scene.js";
const game=defineGame<GameState>({input:{},plugins:[playtest()],scenes:{start:Start},start:"start",seed:42,step:1/60,autoBatch:false});
export default game;`,
      );
      writeFileSync(
        join(out, "src/scene.ts"),
        `import {AudioBus,RippleField,Scene,WorldEnvironment,onLaunchFailure,type ICtx} from "@threenative/core";
import {BoxGeometry,Euler,Float32BufferAttribute,Group,InstancedBufferAttribute,Mesh,MeshBasicMaterial,RenderTarget,Vector3,type Camera,type Object3D,type WebGLRenderer} from "three";
import type {Node} from "three/webgpu";
import {vec3} from "three/tsl";
export type GameState={running:boolean};
type Buffers=Map<string,AudioBuffer>;
export class Start extends Scene<GameState,undefined>{
 static override readonly initialState:GameState={running:true};
 private bus:AudioBus|undefined;
 private readonly buffers:Buffers=new Map();
 override async load(ctx:ICtx<GameState,undefined>):Promise<void>{
  // A scene load presents no frame; a frame callback must still run.
  await new Promise<void>((done)=>requestAnimationFrame(()=>setTimeout(done,0)));
  this.buffers.set("engine",await ctx.assets.audio("engine-loop.wav"));
  console.log("loaded after frame callback");
  // Midway warms pipelines through the raw renderer's optional methods, as on the V8 player.
  const probe=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:"#2040ff"}));
  ctx.scene.add(probe);
  const view=(ctx.renderer.raw as WebGLRenderer) as unknown as {compileAsync?:(root:Object3D,camera:Camera,scene:Object3D)=>Promise<void>;render?:(scene:Object3D,camera:Camera)=>void};
  if(typeof view.compileAsync==="function"&&typeof view.render==="function"){
   await view.compileAsync!(probe,ctx.camera,ctx.scene);
   view.render!(ctx.scene,ctx.camera);
   console.log("raw warm");
  }
  // Midway's stand-in mean colour renders into an RGBA8 target and reads it back.
  const raw=(ctx.renderer.raw as WebGLRenderer) as unknown as {render?:(scene:Object3D,camera:Camera)=>void;getRenderTarget?:()=>RenderTarget|null;setRenderTarget?:(target:RenderTarget|null)=>void;readRenderTargetPixelsAsync?:(target:RenderTarget,x:number,y:number,w:number,h:number)=>Promise<Uint8Array>};
  if(raw.render&&raw.getRenderTarget&&raw.setRenderTarget&&raw.readRenderTargetPixelsAsync){
   const target=new RenderTarget(4,4);
   ctx.camera.position.z=3;
   const before=raw.getRenderTarget!();
   raw.setRenderTarget!(target);
   raw.render!(ctx.scene,ctx.camera);
   raw.setRenderTarget!(before);
   const pixels=await raw.readRenderTargetPixelsAsync!(target,0,0,4,4);
   let lit=0;
   for(let i=0;i<pixels.length;i+=4)if(pixels[i+2]!>200)lit++;
   console.log("target "+pixels.length+" "+(lit>0)+" "+(raw.getRenderTarget!()===before));
  }
  ctx.scene.backgroundRotation.copy(new Euler(0,1,0,"YXZ"));
  console.log("rotation "+ctx.scene.backgroundRotation.order);
  ctx.scene.remove(probe);
  // A held startup must reveal before a counted replay's first tick, as the V8 runner's render-only pump.
  let draws=0;
  ctx.startup.hold("probe",new Promise<void>((done)=>{const off=ctx.beforeRender(()=>{if(++draws===1)this.settled=this.ticks;if(draws<3)return;off();done();});}),45000);
  void ctx.startup.whenReady().then(()=>console.log("held ticks "+(this.ticks-this.settled)));
 }
 private ticks=0;
 private settled=-1;
 override update(_ctx:ICtx<GameState,undefined>,_dt:number):void{this.ticks++;}
 override enter(ctx:ICtx<GameState,undefined>):undefined{
  ctx.camera.position.z=3;
  const box=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:"#20ff44"}));
  ctx.scene.add(box);
  new WorldEnvironment({colorGrade:{global:{contrast:[1,1,1,1.12],saturation:[1,1,1,1.15]}}}).apply(ctx.renderer,ctx.scene,ctx.camera);
  const uv=new Float32BufferAttribute(6,2);
  const canvas=document.createElement("canvas");
  // The shim drops trailing undefined arguments: arc's anticlockwise flag arrives absent.
  document.createElement("canvas").getContext("2d")!.arc(8,8,4,0,Math.PI*2);
  const parent=new Group();
  parent.position.set(30,0,0);
  parent.updateMatrixWorld();
  const child=new Group();
  child.matrixWorld.multiplyMatrices(parent.matrixWorld,child.matrix);
  console.log("world "+child.matrixWorld.elements[12]);
  // A game interval must not hold the player open past its frame budget.
  setInterval(()=>undefined,1000);
  const field=new RippleField({resolution:16,size:32,speed:4,damping:.3,foamHalfLife:2,current:{x:0,z:0},step:1/60,maxSteps:4});
  const off=onLaunchFailure(()=>undefined);
  off();
  const node=vec3(new Vector3(1,2,3)).log();
  const height:Node<"float">=node.ba.x;
  const instanced=new InstancedBufferAttribute(new Float32Array(3),3);
  console.log("nodes "+(height!==undefined)+" "+instanced.isInstancedBufferAttribute+" "+uv.isInstancedBufferAttribute);
  console.log("page "+devicePixelRatio+" "+uv.count+" "+(canvas.getContext("2d",{willReadFrequently:true})!==null)+" "+(field!==undefined)+" "+(node!==undefined));
  const buffer=this.buffers.get("engine");
  if(!buffer)throw new Error("missing buffer");
  const bus=new AudioBus({camera:ctx.camera,maxVoices:2});
  this.bus=bus;
  const loop=bus.music(buffer,{volume:.5,fade:.2});
  loop.gain.gain.setTargetAtTime(.25,bus.listener.context.currentTime,.1);
  loop.source.playbackRate.setTargetAtTime(1.5,bus.listener.context.currentTime,.1);
  const ship=new Group();
  ship.position.set(30,0,0);
  ctx.scene.add(ship);
  bus.playAt(buffer,ship,{volume:.8,refDistance:60,rolloffFactor:.7});
  bus.playAt(buffer,{x:0,y:0,z:-40},{volume:.8,refDistance:80,rolloffFactor:.8});
  bus.play(buffer,{volume:.3});
  console.log("audio "+(buffer.duration>0)+" "+bus.voices+" "+loop.gain.gain.value+" "+loop.source.playbackRate.value+" "+(bus.listener.context.currentTime>=0));
  return undefined;
 }
 override exit(_ctx:ICtx<GameState,undefined>):void{this.bus?.dispose();}
}
`,
      );
      const racing = resolve("packages/create-threenative/templates/racing");
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", join(out, "src/game.ts"), "--canvas", "--frames", "3"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            SPIKE_OUT: out,
            TN_PLAYER_ASSETS: join(racing, "assets"),
            TN_PLAYER_CLOCK: "fixed-step",
            SDL_AUDIO_DRIVER: "disk",
            SDL_AUDIO_DISK_OUTPUT_FILE: join(out, "mix.raw"),
          },
        },
      );
      expect(log).toContain("loaded after frame callback");
      expect(log).toContain("raw warm");
      expect(log).toContain("nodes true true false");
      expect(log).toContain("page 1 3 true true true");
      // Two voices: the looping music is exempt from the ceiling, the oldest one-shot is retired.
      expect(log).toContain("audio true 2 0.25 1.5 true");
      expect(log).toContain("target 64 true true");
      expect(log).toContain("rotation YXZ");
      expect(log).toContain("world 30");
      expect(log).toContain("held ticks 0");
      expect(log).toContain("frame 3 pixels");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  300000,
);

it("moves Midway's game-class userData into typed side tables", async () => {
  const ts = (await import("typescript")).default;
  const text = `root.userData.pilotRig = pilot.player;
if (root.userData.crew) root.userData.crew[0].visible = false;
const station = mesh?.userData.rearStation;
root.userData.propeller!.visible = true;
root.userData.speed = 3;`;
  const file = ts.createSourceFile("/game/src/render/world.ts", text, ts.ScriptTarget.Latest, true);
  const edits: [number, number, string][] = [];
  stageMidway(file, edits);
  const staged = edits
    .sort((a, b) => b[0] - a[0])
    .reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
  expect(staged).toContain("userDataPilotRig.set(root, pilot.player);");
  expect(staged).toContain(
    "if (userDataCrew.get(root)) userDataCrew.get(root)![0].visible = false;",
  );
  expect(staged).toContain("(mesh == null ? undefined : userDataRearStation.get(mesh))");
  expect(staged).toContain("userDataPropeller.get(root)!.visible = true;");
  expect(staged).toContain("root.userData.speed = 3;");
  expect(staged).toContain('from "../midway-user-data.js";');
  expect(MIDWAY_USER_DATA).toContain("export const userDataPilotRig = new Map<Object3D,");
});

it("checks the union discriminator before a structural assertion can trap in Scriptw", async () => {
  const ts = (await import("typescript")).default;
  const text = `export function isShipDamage(target: IAircraft | ShipDamage): target is ShipDamage {
  const record = target as ShipDamage;
  return typeof record.capacity === "object" && record.capacity !== null;
}`;
  const file = ts.createSourceFile("/game/src/sim/damage.ts", text, ts.ScriptTarget.Latest, true);
  const edits: [number, number, string][] = [];
  stageMidway(file, edits);
  const staged = edits.reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
  expect(staged).toContain('if (!("capacity" in target)) return false;');
  expect(staged).toContain("record.capacity !== null");
});

it("treats an unset Midway timer as inactive before a numeric comparison", async () => {
  const ts = (await import("typescript")).default;
  const text = "return [flags.lastAttack! > 0, s.rejoinUntil! > now];";
  const file = ts.createSourceFile("/game/src/sim/battle.ts", text, ts.ScriptTarget.Latest, true);
  const edits: [number, number, string][] = [];
  stageMidway(file, edits);
  const staged = edits
    .sort((a, b) => b[0] - a[0])
    .reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
  const timers = new Function("flags", "s", "now", staged);
  expect(timers({}, {}, 0)).toEqual([false, false]);
  expect(timers({ lastAttack: 1 }, { rejoinUntil: 2 }, 1)).toEqual([true, true]);
});

it("keeps one mutable player record at native aircraft call sites", async () => {
  const ts = (await import("typescript")).default;
  const text = "export interface IPlayer extends IAircraft {\n  loadout: string;\n}\n";
  const file = ts.createSourceFile("/game/src/sim/entities.ts", text, ts.ScriptTarget.Latest, true);
  const edits: [number, number, string][] = [];
  stageMidway(file, edits);
  const staged = edits.reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
  expect(staged).toContain("export type IPlayer = IAircraft;");
});

it("paints a HUD action before exposing its new state to the next pointer", () => {
  const player = readFileSync(new URL("../spikes/scriptc/player.mjs", import.meta.url), "utf8");
  const post = player.slice(
    player.indexOf(".replace(present,"),
    player.indexOf("const game=kit.game"),
  );
  // The HUD post is built once (hudPost) and spliced between the frame's events and its present.
  const start = player.indexOf("const hudPost=");
  const hudPost = player.slice(start, player.indexOf("\n", start));
  expect(hudPost).toMatch(/renderHud\(ctx\.state\.getState\(\)/);
  expect(post).toMatch(/\$\{events\}[\s\S]*\$\{hudPost\}[\s\S]*\$\{present\}/);
});

it("preserves the extended record type through every flight state write", async () => {
  // @ts-expect-error The spike has no declarations.
  const { stageFlightModel } = await import("../spikes/scriptc/flight.mjs");
  const model = stageFlightModel(readFileSync(resolve("packages/core/src/flight.ts"), "utf8"));
  for (const name of [
    "setAttitude",
    "initFlight",
    "updateActuators",
    "advanceQuaternion",
    "stepDeck",
    "stepFlight",
  ]) {
    expect(model).toMatch(new RegExp(`function ${name}<T extends IFlightState>\\(\\s*state: T,`));
  }
  expect(model).toContain("function gearClearance(state: IFlightState)");
});

it("omits a missing volume override before Scriptw specializes the call to a number", async () => {
  const ts = (await import("typescript")).default;
  const text =
    'this.#play(cue, Math.max(0, 1 - d / (FALLOFF[cue] ?? 1)), own === undefined ? "" : "own:", own);';
  const file = ts.createSourceFile("/game/src/audio.ts", text, ts.ScriptTarget.Latest, true);
  const edits: [number, number, string][] = [];
  stageMidway(file, edits);
  const staged = edits.reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
  expect(staged).toContain("if (own === undefined) this.#play(cue, attenuation);");
  expect(staged).toContain('else this.#play(cue, attenuation, "own:", own);');
});

it("preserves null when reading the player's optional landing selection", async () => {
  const ts = (await import("typescript")).default;
  const file = ts.createSourceFile(
    "entities.ts",
    "interface IPlayer { landingAssist: string | null; nav: string }",
    ts.ScriptTarget.Latest,
    true,
  );
  const player = file.statements.find(ts.isInterfaceDeclaration);
  if (!player) throw new Error("Missing test player");
  const edits: [number, number, string][] = [];
  for (const field of player.members) {
    const read = { name: field.name, end: edits.length, parent: file };
    stagePlayerRead(read, { getSymbolAtLocation: () => ({ valueDeclaration: field }) }, edits);
    if (field.name?.getText() === "landingAssist") expect(edits).toEqual([]);
  }
  expect(edits).toEqual([[0, 0, "!"]]);
});
