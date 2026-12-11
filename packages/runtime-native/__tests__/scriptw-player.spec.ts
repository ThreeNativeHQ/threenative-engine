import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "loads a game, switches scenes and reads back its first native frame",
  () => {
    const out = makeTempDirSync("scriptw-player-");
    try {
      const game = join(out, "src/game.ts");
      mkdirSync(join(out, "src"));
      writeFileSync(join(out, "size.bin"), new Uint8Array(1048577).fill(1));
      writeFileSync(join(out, "src/main.ts"), 'throw new Error("browser shell loaded");');
      writeFileSync(
        game,
        `
import { defineGame, Scene, type ICtx } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { rapier } from "@threenative/physics";
import { BoxGeometry, Mesh, MeshBasicMaterial } from "three";
class Boot extends Scene {
 override enter(ctx:ICtx):void { ctx.goto("play"); }
 override exit(ctx:ICtx):void { playtest("exit"); }
}
class Play extends Scene {
 size=0;
 override async load(ctx:ICtx):Promise<void> {
  const bytes=await ctx.assets.load("size.bin");
  this.size=bytes[1048576]!;
  playtest("loaded");
 }
 override enter(ctx:ICtx):void {
  ctx.camera.position.z=4;
  ctx.scene.add(new Mesh(new BoxGeometry(this.size,this.size,this.size),new MeshBasicMaterial({color:0xffffff})));
 }
 override update(ctx:ICtx,dt:number):void {
  if(ctx.input.pressed("Space") && dt===1/60 && ctx.time>0) playtest("tick");
 }
}
const game=defineGame({start:"boot",scenes:[new Boot("boot"),new Play("play")],physics:rapier(0,-9.81,0)});
export default game;
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(process.execPath, [runner, "--player", game], {
        encoding: "utf8",
        env: { ...process.env, SPIKE_OUT: out, TN_PLAYER_KEYS: "Space", TN_PLAYER_ASSETS: out },
      });
      const inspect = fileURLToPath(new URL("../scripts/inspect-js-free.mjs", import.meta.url));
      expect(
        execFileSync(process.execPath, [inspect, "--binary", join(out, "player/bin/game")], {
          encoding: "utf8",
        }),
      ).toContain("JS_FREE_OK");
      expect(log).toMatch(
        /event exit[\s\S]*event loaded[\s\S]*event tick[\s\S]*frame 1 pixels [1-9]\d*/,
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  180000,
);
