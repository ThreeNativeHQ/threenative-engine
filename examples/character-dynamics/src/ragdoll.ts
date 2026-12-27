/**
 * `?arm=ragdoll`: four mannequins jog, are shot or blown up, and fall as `PhysicalBoneSimulator3D`
 * ragdolls with the engine defaults (PRD-1046). The state says whether they lie still on the floor.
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
const SHOT_TICK = 30;

interface IState extends Record<string, unknown> {
  tick: number;
  fallen: number;
  settled: number;
  /** Highest pelvis and head, and lowest bone, of the men who fell, in metres. */
  highestPelvis: number;
  highestHead: number;
  lowestBone: number;
}

type Death = { readonly hit?: IPhysicalBoneHit; readonly velocity?: IPhysicalBoneVector };

const toward = { x: 0, y: 0, z: -1 };
const deaths = (x: number): readonly Death[] => [
  { hit: { zone: "head", position: { x, y: 1.6, z: 0 }, direction: toward } },
  { hit: { zone: "chest", position: { x: x + 0.1, y: 1.3, z: 0 }, direction: toward } },
  { hit: { zone: "leg", position: { x: x + 0.1, y: 0.5, z: 0 }, direction: toward } },
  { velocity: { x: 0, y: 4, z: -3 } },
];

class Ragdolls extends Scene<IState> {
  static override readonly initialState: IState = {
    tick: 0,
    fallen: 0,
    settled: 0,
    highestPelvis: 9,
    highestHead: 9,
    lowestBone: -9,
  };

  #model: Glb | undefined;

  override async load(ctx: ICtx<IState>): Promise<void> {
    this.#model = await ctx.assets.model<Glb>("mannequin.glb");
  }

  override enter(ctx: ICtx<IState>) {
    const model = this.#model;
    if (model === undefined) throw new Error("CHARACTER_DYNAMICS_MODEL_NOT_LOADED");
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
      };
    });
    let tick = 0;

    return (frameCtx: ICtx<IState>) => {
      tick++;
      let settled = 0;
      let highestPelvis = -9;
      let highestHead = -9;
      let lowestBone = 9;
      for (const man of men) {
        if (tick < SHOT_TICK) {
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
          if (role === "Hips") highestPelvis = Math.max(highestPelvis, place.y);
          if (role === "Head") highestHead = Math.max(highestHead, place.y);
          lowestBone = Math.min(lowestBone, place.y);
        }
      }
      frameCtx.state.set({
        tick,
        fallen: men.filter((man) => man.ragdoll).length,
        settled,
        highestPelvis,
        highestHead,
        lowestBone,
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
