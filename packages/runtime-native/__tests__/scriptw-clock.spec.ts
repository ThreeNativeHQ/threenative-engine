import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

// A live Scriptw launch steps by wall time like core's FixedStepLoop. One 1/60 step per drawn frame
// ran Snow's snowfall in slow motion below 60 fps (and fast forward above it).
it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "advances simulated time with the wall clock on a live launch",
  () => {
    const out = makeTempDirSync("scriptw-clock-");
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
        `import {Scene,type ICtx} from "@threenative/core";
import {BoxGeometry,Mesh,MeshBasicMaterial} from "three";
export type GameState={running:boolean};
export class Start extends Scene<GameState,undefined>{
 static override readonly initialState:GameState={running:true};
 private frames=0;
 private simulated=0;
 private startMs=0;
 private startSim=0;
 override enter(ctx:ICtx<GameState,undefined>):undefined{
  ctx.camera.position.z=3;
  ctx.scene.add(new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:"#20ff44"})));
  // Skip the pipeline-compile frames: a frame over 1/20 s banks only 1/20 s, on V8 too.
  ctx.beforeRender(()=>{
   this.frames++;
   if(this.frames===40){this.startMs=Date.now();this.startSim=this.simulated;}
   if(this.frames===200)console.log("clock "+((this.simulated-this.startSim)/((Date.now()-this.startMs)/1000)).toFixed(2));
  });
  return undefined;
 }
 override update(_ctx:ICtx<GameState,undefined>,dt:number):void{this.simulated+=dt;}
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", join(out, "src/game.ts"), "--canvas", "--frames", "210"],
        { encoding: "utf8", env: { ...process.env, SPIKE_OUT: out, TN_PLAYER_CLOCK: undefined } },
      );
      const ratio = Number(/clock ([\d.]+)/.exec(log)?.[1]);
      // Simulated seconds per wall second: 1 is real time. A frame-locked step reads frames/60 over
      // the wall time instead, far from 1 whenever the frame rate is not 60.
      expect(ratio).toBeGreaterThan(0.85);
      expect(ratio).toBeLessThan(1.15);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  300000,
);
