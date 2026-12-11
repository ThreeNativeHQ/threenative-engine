import type { PhysicsPlugin } from "@threenative/physics";
import { type IAfterPhysicsPhase, createAfterPhysicsPhase } from "player-loop";
import { type PerspectiveCamera, Scene as World } from "three";
import { tslRelease, tslUpdateReferences } from "three/tsl";
import { ICtx, type Scene } from "../../../core/src/scriptw.js";
export { afterPhysics } from "player-loop";
export { ICtx, Scene, type SceneFrame, playtest } from "../../../core/src/scriptw.js";
export type { IThreeNativeConfig } from "../../../core/src/config.js";
interface IGame {
  start: string;
  scenes: Scene[];
  physics: PhysicsPlugin;
  paused?: boolean;
  finishFrame?: () => void;
  clearEntities?: () => void;
}
export function defineGame(game: IGame): IGame {
  return game;
}
function createContext(_game: IGame, phase: IAfterPhysicsPhase): ICtx {
  return new ICtx(phase.register);
}
function createScene(game: IGame, name: string): Scene | null {
  for (const scene of game.scenes) if (scene.name === name) return scene;
  return null;
}
async function enterScene(
  game: IGame,
  ctx: ICtx,
  current: Scene | null,
  phase: IAfterPhysicsPhase,
): Promise<Scene> {
  let active = current;
  let transitions = 0;
  while (ctx.next !== "") {
    if (++transitions > game.scenes.length) throw new Error("TN_PLAYER_TRANSITION_CYCLE");
    if (active !== null) {
      active.frame = undefined;
      phase.clear();
      active.exit(ctx);
      game.clearEntities?.();
      game.physics.exit();
    }
    const name = ctx.next;
    ctx.next = "";
    active = createScene(game, name);
    if (active === null) throw new Error(`TN_PLAYER_SCENE ${name}`);
    ctx.scene = new World();
    await active.load(ctx);
    active.frame = active.enter(ctx);
  }
  if (active === null) throw new Error("TN_PLAYER_START");
  return active;
}
export async function runGame(
  game: IGame,
  frames: number,
  render: (world: World, camera: PerspectiveCamera) => number,
): Promise<void> {
  const phase = createAfterPhysicsPhase();
  const ctx = createContext(game, phase);
  const dt = 1 / 60;
  let active: Scene | null = null;
  ctx.goto(game.start);
  for (let frame = 1; frame <= frames; frame++) {
    active = await enterScene(game, ctx, active, phase);
    ctx.tick();
    if (!game.paused) {
      if (active.frame !== undefined) active.frame(ctx, dt);
      else active.update(ctx, dt);
      game.physics.update(dt);
      phase.run(dt);
    }
    game.finishFrame?.();
    ctx.scene.updateMatrixWorld();
    tslUpdateReferences(ctx.camera, ctx.scene, frame);
    const pixels = render(ctx.scene, ctx.camera);
    if (!pixels) throw new Error("TN_PLAYER_RENDER");
    console.log(`frame ${frame} pixels ${pixels}`);
  }
  if (active !== null) {
    active.frame = undefined;
    phase.clear();
    active.exit(ctx);
    game.clearEntities?.();
    game.physics.exit();
  }
  game.physics.dispose();
  tslRelease();
}
