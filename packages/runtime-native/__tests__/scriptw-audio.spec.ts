import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "starts Racing loops before a single native tick and fires one nitro cue per rising edge",
  () => {
    const out = makeTempDirSync("scriptw-audio-");
    try {
      mkdirSync(join(out, "src"));
      const racing = resolve("packages/create-threenative/templates/racing");
      copyFileSync(join(racing, "src/audio/engine.ts"), join(out, "src/engine.ts"));
      writeFileSync(
        join(out, "src/game.ts"),
        `
import {defineGame} from "@threenative/core";
import {playtest} from "@threenative/core/playtest";
import {Start,type GameState} from "./scene.js";
const game=defineGame<GameState>({input:{},plugins:[playtest()],scenes:{start:Start},start:"start",seed:42,step:1/60,autoBatch:false});
export default game;`,
      );
      writeFileSync(
        join(out, "src/scene.ts"),
        `
import {Scene,type ICtx} from "@threenative/core";
import {Mesh,BoxGeometry,MeshBasicMaterial} from "three";
import {EngineAudio} from "./engine.js";
export type GameState={running:boolean};
export class Start extends Scene<GameState,undefined>{
 static override readonly initialState:GameState={running:true};
 private audio:EngineAudio|undefined;
 override enter(ctx:ICtx<GameState,undefined>):undefined{
  ctx.camera.position.z=3;
  ctx.scene.add(new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:0x20ff44})));
  const children=ctx.camera.children.length;
  this.audio=new EngineAudio(ctx.camera,name=>ctx.assets.audio(name));
  if(ctx.camera.children.length!==children+1)throw new Error("listener missing");
  return undefined;
 }
 override update(ctx:ICtx<GameState,undefined>,dt:number):void{
  const audio=this.audio;
  if(!audio)throw new Error("missing audio");
  audio.update({running:true,rpm:0,driftAngle:0,sliding:false,nitroActive:false});
  const idle=audio.rate;
  for(let i=0;i<2;++i)audio.update({running:true,rpm:1,driftAngle:.55,sliding:true,nitroActive:true});
  console.log("RPM "+idle+" "+audio.rate);
 }
 override exit(ctx:ICtx<GameState,undefined>):void{this.audio?.dispose();}
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", join(out, "src/game.ts"), "--canvas"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            SPIKE_OUT: out,
            TN_PLAYER_CLOCK: "frame-step",
            TN_PLAYER_ASSETS: join(racing, "assets"),
            SDL_AUDIO_DRIVER: "disk",
            SDL_AUDIO_DISK_OUTPUT_FILE: join(out, "mix.raw"),
          },
        },
      );
      for (const cue of ["engine", "tyre-squeal", "nitro-burst"])
        expect(log.split(`TN_AUDIO_CUE ${cue}`)).toHaveLength(2);
      expect(log).toContain("RPM 0.62 2.05");
      expect(log).toContain("frame 1 pixels");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  240000,
);

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "plays Rain thunder, releases queued strikes and pauses both loops",
  () => {
    const out = makeTempDirSync("scriptw-audio-");
    try {
      mkdirSync(join(out, "src/audio"), { recursive: true });
      const rain = resolve("packages/create-threenative/templates/rain");
      copyFileSync(join(rain, "src/audio/storm.ts"), join(out, "src/audio/storm.ts"));
      writeFileSync(
        join(out, "src/game.ts"),
        `import {defineGame} from "@threenative/core";
import {playtest} from "@threenative/core/playtest";
import {Start} from "./scene.js";import type {GameState} from "./state.js";
const game=defineGame<GameState>({input:{},plugins:[playtest()],scenes:{start:Start},start:"start",seed:42,step:1/60,autoBatch:false});
export default game;
`,
      );
      writeFileSync(
        join(out, "src/state.ts"),
        `export type GameState={elapsed:number;audioEnabled:boolean;muted:boolean;safe:boolean;weather:{rain:number;wind:number}};
`,
      );
      writeFileSync(
        join(out, "src/scene.ts"),
        `import {Scene,type ICtx} from "@threenative/core";
import {Mesh,BoxGeometry,MeshBasicMaterial} from "three";
import {createStormAudio,type IStormAudio} from "./audio/storm.js";
import type {GameState} from "./state.js";
export class Start extends Scene<GameState,undefined>{
 static override readonly initialState:GameState={elapsed:1,audioEnabled:true,muted:false,safe:false,weather:{rain:1,wind:.5}};
 private audio:IStormAudio|undefined;
 override enter(ctx:ICtx<GameState,undefined>):void{
  ctx.camera.position.z=3;
  ctx.scene.add(new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:0x20ff44})));
  this.audio=createStormAudio(ctx);
 }
 override update(ctx:ICtx<GameState,undefined>,dt:number):void{
  const a=this.audio;if(!a)throw new Error("no audio");
  const state=ctx.state.getState();
  a.update(state);
  if(a.debug().loaded!==3)return;
  a.queueStrike({at:0,metres:100});
  a.update(state);
  if(a.debug().voices!==3)throw new Error("missing thunder");
  state.safe=true;
  a.update(state);
  a.setSilenced(true);
  state.safe=false;
  a.queueStrike({at:0,metres:100});
  a.update(state);
  if(a.debug().queued!==1)throw new Error("queued thunder");
  state.safe=true;
  a.update(state);
  console.log("storm "+JSON.stringify(a.debug()));
  a.setSilenced(false);
  state.audioEnabled=false;
  a.update(state);
  if(a.debug().voices!==0)throw new Error("stop all");
 }
 override exit(ctx:ICtx<GameState,undefined>):void{this.audio?.dispose();}
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", join(out, "src/game.ts"), "--canvas"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            SPIKE_OUT: out,
            TN_PLAYER_CLOCK: "frame-step",
            TN_PLAYER_ASSETS: join(rain, "assets"),
            SDL_AUDIO_DRIVER: "disk",
            SDL_AUDIO_DISK_OUTPUT_FILE: join(out, "mix.raw"),
          },
        },
      );
      expect(log.split("TN_AUDIO_CUE thunder")).toHaveLength(3);
      expect(log).toContain('"voices":2,"queued":0,"pausedVoices":2');
      expect(log).toContain('"compressor":true,"loaded":3');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  240000,
);
