import type { PhysicsPlugin } from "@threenative/physics";
import { type PerspectiveCamera, Scene as World } from "three";
import { tslRelease, tslUpdateReferences } from "three/tsl";
import { ICtx, type Scene } from "../../../core/src/scriptw.js";
export { ICtx, Scene, playtest } from "../../../core/src/scriptw.js";
export type { IThreeNativeConfig } from "../../../core/src/config.js";
interface IGame {
  start: string;
  scenes: Scene[];
  physics: PhysicsPlugin;
}
export function defineGame(game: IGame): IGame {
  return game;
}
async function enterScene(game: IGame, ctx: ICtx, current: Scene | null): Promise<Scene> {
  let active = current;
  let transitions = 0;
  while (ctx.next !== "") {
    if (++transitions > game.scenes.length) throw new Error("TN_PLAYER_TRANSITION_CYCLE");
    if (active !== null) {
      active.exit(ctx);
      game.physics.exit();
    }
    const name = ctx.next;
    ctx.next = "";
    active = null;
    for (const scene of game.scenes) if (scene.name === name) active = scene;
    if (active === null) throw new Error(`TN_PLAYER_SCENE ${name}`);
    ctx.scene = new World();
    await active.load(ctx);
    active.enter(ctx);
  }
  if (active === null) throw new Error("TN_PLAYER_START");
  return active;
}
export async function runGame(
  game: IGame,
  frames: number,
  render: (world: World, camera: PerspectiveCamera) => number,
): Promise<void> {
  const ctx = new ICtx();
  const dt = 1 / 60;
  let active: Scene | null = null;
  ctx.goto(game.start);
  for (let frame = 1; frame <= frames; frame++) {
    active = await enterScene(game, ctx, active);
    ctx.tick();
    active.update(ctx, dt);
    game.physics.update(dt);
    ctx.scene.updateMatrixWorld();
    tslUpdateReferences(ctx.camera, ctx.scene, frame);
    const pixels = render(ctx.scene, ctx.camera);
    if (!pixels) throw new Error("TN_PLAYER_RENDER");
    console.log(`frame ${frame} pixels ${pixels}`);
  }
  if (active !== null) {
    active.exit(ctx);
    game.physics.exit();
  }
  game.physics.dispose();
  tslRelease();
}
