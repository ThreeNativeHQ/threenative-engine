/**
 * Four mannequins jog, are shot or blown up, and fall as `PhysicalBoneSimulator3D` ragdolls with the
 * engine defaults (PRD-1046). The two who are shot in the chest and the leg have life left. The state says whether they lie still on the floor, and what one step
 * of 1, 8 and 20 falling bodies costs on this platform.
 */
import {
  type ICtx,
  type IPhysicalBoneHit,
  type IPhysicalBoneVector,
  PhysicalBoneSimulator3D,
  Scene,
  SkeletalMesh3D,
  defineGame,
} from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  AmbientLight,
  type AnimationClip,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
} from "three";

type Glb = { animations: AnimationClip[]; scene: Object3D };

const STEP = 1 / 60;
const SHOT_TICK = 150;

interface IState extends Record<string, unknown> {
  tick: number;
  fallen: number;
  settled: number;
  /** Highest pelvis and head, and lowest bone, of the men who fell, in metres. */
  highestPelvis: number;
  highestHead: number;
  highestFoot: number;
  lowestBone: number;
  /** Milliseconds of one step of 1, 8 and 20 falling bodies, before the scene starts. */
  step1: number;
  step8: number;
  step20: number;
  /** The same for 1, 8 and 20 bodies with `liveliness` 1. */
  lively1: number;
  lively8: number;
  lively20: number;
  /** Seconds that the man shot in the head (limp) and the man shot in the leg (`liveliness` 1) stay up. */
  limpUp: number;
  livelyUp: number;
}

type Death = {
  readonly hit?: IPhysicalBoneHit;
  readonly velocity?: IPhysicalBoneVector;
  readonly liveliness?: number;
};

const toward = { x: 0, y: 0, z: -1 };
const deaths = (x: number): readonly Death[] => [
  { hit: { zone: "head", position: { x, y: 1.6, z: 0 }, direction: toward } },
  {
    hit: { zone: "chest", position: { x: x + 0.1, y: 1.3, z: 0 }, direction: toward },
    liveliness: 0.5,
  },
  {
    hit: { zone: "leg", position: { x: x + 0.1, y: 0.5, z: 0 }, direction: toward },
    liveliness: 1,
  },
  { velocity: { x: 0, y: 4, z: -3 } },
];

/** The mean cost of one step of `count` bodies over the 90 steps of their fall. */
function cost(ctx: ICtx<IState>, model: Glb, count: number, liveliness: number): number {
  const men = Array.from({ length: count }, (_, index) => {
    const player = new SkeletalMesh3D({
      source: model.scene,
      clips: model.animations,
      strideSync: false,
    });
    player.root.position.x = index;
    ctx.add(player.root);
    player.play("Jog_Fwd_Loop");
    player.update(STEP);
    const death = deaths(index)[index % 4] as Death;
    const ragdoll = new PhysicalBoneSimulator3D(player.root, {
      ground: () => 0,
      seed: index / count,
      ...death,
      liveliness,
    });
    return { player, ragdoll };
  });
  const start = performance.now();
  for (let step = 0; step < 90; step++) for (const { ragdoll } of men) ragdoll.step(STEP);
  const spent = performance.now() - start;
  for (const { player } of men) player.root.removeFromParent();
  return spent / 90;
}

class Ragdolls extends Scene<IState> {
  static override readonly initialState: IState = {
    tick: 0,
    fallen: 0,
    settled: 0,
    highestPelvis: 9,
    highestHead: 9,
    highestFoot: 9,
    lowestBone: -9,
    step1: 999,
    step8: 999,
    step20: 999,
    lively1: 999,
    lively8: 999,
    lively20: 999,
    limpUp: 0,
    livelyUp: 0,
  };

  #model: Glb | undefined;

  override async load(ctx: ICtx<IState>): Promise<void> {
    this.#model = await ctx.assets.model<Glb>("mannequin.glb");
  }

  override enter(ctx: ICtx<IState>) {
    const model = this.#model;
    if (model === undefined) throw new Error("RAGDOLL_MODEL_NOT_LOADED");
    ctx.scene.background = new Color(0x263346);
    ctx.add(new AmbientLight(0xd5e3ff, 1.6));
    const key = new DirectionalLight(0xffe4c4, 3);
    key.position.set(3, 6, 4);
    ctx.add(key);
    const floor = new Mesh(
      new PlaneGeometry(40, 40),
      new MeshStandardMaterial({ color: 0x526474, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    ctx.add(floor);
    ctx.camera.position.set(0, 2.6, 6.5);
    ctx.camera.lookAt(0, 0.5, 0);

    // The first bodies only warm the compiler up.
    cost(ctx, model, 20, 1);
    cost(ctx, model, 20, 0);
    const costs = {
      step1: cost(ctx, model, 1, 0),
      step8: cost(ctx, model, 8, 0),
      step20: cost(ctx, model, 20, 0),
      lively1: cost(ctx, model, 1, 1),
      lively8: cost(ctx, model, 8, 1),
      lively20: cost(ctx, model, 20, 1),
    };
    console.log(`TN_RAGDOLL_COST:${JSON.stringify(costs)}`);

    const men = [-2.7, -0.9, 0.9, 2.7].map((x, index) => {
      const player = new SkeletalMesh3D({
        source: model.scene,
        clips: model.animations,
        strideSync: false,
      });
      player.root.position.x = x;
      ctx.add(player.root);
      player.play("Jog_Fwd_Loop");
      return {
        player,
        death: deaths(x)[index] as Death,
        seed: 0.2 + 0.2 * index,
        pose: undefined as ReturnType<typeof PhysicalBoneSimulator3D.capture> | undefined,
        ragdoll: undefined as PhysicalBoneSimulator3D | undefined,
        up: 0,
      };
    });
    let tick = 0;

    return (frameCtx: ICtx<IState>) => {
      tick++;
      let settled = 0;
      // Until they fall, the values say that they stand.
      const falling = tick >= SHOT_TICK;
      let highestPelvis = falling ? -9 : 9;
      let highestHead = falling ? -9 : 9;
      let highestFoot = falling ? -9 : 9;
      let lowestBone = falling ? 9 : -9;
      for (const man of men) {
        if (!falling) {
          man.pose = PhysicalBoneSimulator3D.capture(man.player.root);
          man.player.update(STEP);
          continue;
        }
        man.ragdoll ??= new PhysicalBoneSimulator3D(man.player.root, {
          ground: () => 0,
          seed: man.seed,
          ...man.death,
          ...(man.pose ? { previousPose: man.pose } : {}),
        });
        if (man.ragdoll.step(STEP)) settled++;
        for (const [role, place] of PhysicalBoneSimulator3D.capture(man.player.root)) {
          if (role === "Hips") {
            highestPelvis = Math.max(highestPelvis, place.y);
            if (place.y > 0.55) man.up += STEP;
          }
          if (role === "Head") highestHead = Math.max(highestHead, place.y);
          if (role.endsWith("Foot")) highestFoot = Math.max(highestFoot, place.y);
          lowestBone = Math.min(lowestBone, place.y);
        }
      }
      frameCtx.state.set({
        tick,
        fallen: men.filter((man) => man.ragdoll).length,
        settled,
        highestPelvis,
        highestHead,
        highestFoot,
        lowestBone,
        ...costs,
        limpUp: men[0]?.up ?? 0,
        livelyUp: men[2]?.up ?? 0,
      });
    };
  }
}

export default defineGame<IState>({
  camera: { projection: "perspective", fov: 50, near: 0.05, far: 120 },
  plugins: [playtest()],
  renderer: { preferWebGPU: true, projection: false },
  scenes: { ragdolls: Ragdolls },
  start: "ragdolls",
  step: STEP,
});
