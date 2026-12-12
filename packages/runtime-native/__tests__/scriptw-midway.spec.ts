import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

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
import {BoxGeometry,Float32BufferAttribute,Group,Mesh,MeshBasicMaterial,Vector3} from "three";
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
 }
 override enter(ctx:ICtx<GameState,undefined>):undefined{
  ctx.camera.position.z=3;
  const box=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:"#20ff44"}));
  ctx.scene.add(box);
  new WorldEnvironment({colorGrade:{global:{contrast:[1,1,1,1.12],saturation:[1,1,1,1.15]}}}).apply(ctx.renderer,ctx.scene,ctx.camera);
  const uv=new Float32BufferAttribute(6,2);
  const canvas=document.createElement("canvas");
  const field=new RippleField({resolution:16,size:32,speed:4,damping:.3,foamHalfLife:2,current:{x:0,z:0},step:1/60,maxSteps:4});
  const off=onLaunchFailure(()=>undefined);
  off();
  const node=vec3(new Vector3(1,2,3)).log();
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
            SDL_AUDIO_DRIVER: "disk",
            SDL_AUDIO_DISK_OUTPUT_FILE: join(out, "mix.raw"),
          },
        },
      );
      expect(log).toContain("loaded after frame callback");
      expect(log).toContain("page 1 3 true true true");
      // Two voices: the looping music is exempt from the ceiling, the oldest one-shot is retired.
      expect(log).toContain("audio true 2 0.25 1.5 true");
      expect(log).toContain("frame 3 pixels");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  300000,
);

it("moves Midway's game-class userData into typed side tables", async () => {
  const ts = (await import("typescript")).default;
  const { stageMidway, MIDWAY_USER_DATA } = await import("../spikes/scriptc/midway.mjs");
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
