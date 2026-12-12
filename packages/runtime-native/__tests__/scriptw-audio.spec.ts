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
  this.audio=new EngineAudio(ctx.camera,name=>ctx.assets.audio(name));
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
