import { type ICtx, Scene, SkeletalMesh3D } from "@threenative/core";
import {
  AmbientLight,
  type AnimationClip,
  BufferGeometry,
  DirectionalLight,
  type Group,
  Mesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
  PlaneGeometry,
  SkinnedMesh,
} from "three";

const RIGS = 256;
const COLUMNS = 8;
const NEAREST = 4;
const FARTHEST = 120;

/** The same triangles in a geometry no chain knows, which is what an uncooked character draws. */
function withoutChain(source: BufferGeometry): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes))
    geometry.setAttribute(name, attribute);
  geometry.setIndex(source.index);
  return geometry;
}

const trianglesOf = (mesh: Mesh) => Math.floor((mesh.geometry.index?.count ?? 0) / 3);

/**
 * 256 animated characters receding to 120 m, in two crowds that share one cooked model: one selects
 * its baked levels, the other holds LOD0. Space swaps them in place, so one build and one pose give
 * both arms of the comparison (PRD-486).
 */
export class CrowdLod extends Scene {
  static override readonly initialState = {
    arm: "chain",
    crowdTriangles: 0,
    fullTriangles: 0,
    levels: 0,
  };

  #model: { animations: AnimationClip[]; scene: Group } | undefined;

  override async load(ctx: ICtx): Promise<void> {
    this.#model = await ctx.assets.model("mannequin-combat.glb");
  }

  override enter(ctx: ICtx) {
    const model = this.#model;
    if (model === undefined) throw new Error("mannequin-combat.glb did not load");
    const camera = ctx.camera as PerspectiveCamera;
    camera.fov = 50;
    camera.near = 0.1;
    camera.far = 300;
    camera.position.set(0, 3, 0);
    camera.lookAt(0, 1, -20);
    camera.updateProjectionMatrix();
    ctx.add(camera);
    ctx.scene.add(new AmbientLight(0xffffff, 1.2));
    const sun = new DirectionalLight(0xffffff, 2.5);
    sun.position.set(20, 40, 10);
    ctx.scene.add(sun);
    const ground = new Mesh(
      new PlaneGeometry(200, 300),
      new MeshStandardMaterial({ color: 0x6f7c5a, roughness: 0.95 }),
    );
    ground.name = "ground";
    ground.rotation.x = -Math.PI / 2;
    ctx.add(ground);

    const plain = new Map<BufferGeometry, BufferGeometry>();
    const clip = model.animations.find(({ name }) => /run|jog|walk/i.test(name));
    if (clip === undefined) throw new Error("mannequin-combat.glb has no locomotion clip");
    const crowd = (chained: boolean) =>
      Array.from({ length: RIGS }, (_, index) => {
        const player = new SkeletalMesh3D({
          clips: [clip],
          source: model.scene,
          strideSync: false,
          updateRate: 1,
        });
        const row = Math.floor(index / COLUMNS) / (RIGS / COLUMNS - 1);
        const depth = NEAREST + (FARTHEST - NEAREST) * row;
        const spread = 0.8 + depth * 0.06;
        player.root.name = `${chained ? "chain" : "full"}-${index}`;
        player.root.position.set(((index % COLUMNS) - (COLUMNS - 1) / 2) * spread, 0, -depth);
        player.root.rotation.y = index * 0.37;
        player.root.visible = chained;
        const meshes: SkinnedMesh[] = [];
        player.root.traverse((object) => {
          if (!(object instanceof SkinnedMesh)) return;
          meshes.push(object);
          if (chained) return;
          const shared = plain.get(object.geometry) ?? withoutChain(object.geometry);
          plain.set(object.geometry, shared);
          object.geometry = shared;
        });
        ctx.add(player.root);
        player.play(clip.name);
        player.update((index * 0.29) % clip.duration);
        return { meshes, player };
      });
    const arms = { chain: crowd(true), full: crowd(false) };
    const fullTriangles = arms.full
      .flatMap(({ meshes }) => meshes)
      .reduce((sum, mesh) => sum + trianglesOf(mesh), 0);
    let arm: keyof typeof arms = "chain";

    return (frame: ICtx) => {
      if (frame.input.justPressed("toggleNear")) {
        arm = arm === "chain" ? "full" : "chain";
        for (const [name, rigs] of Object.entries(arms))
          for (const { player } of rigs) player.root.visible = name === arm;
      }
      // Both arms advance, so a swap shows the same pose and pays the same animation cost.
      for (const { player } of [...arms.chain, ...arms.full]) player.update(1 / 60);
      const drawn = arms[arm].flatMap(({ meshes }) => meshes);
      frame.state.set({
        arm,
        crowdTriangles: drawn.reduce((sum, mesh) => sum + trianglesOf(mesh), 0),
        fullTriangles,
        levels: new Set(drawn.map((mesh) => mesh.geometry)).size,
      });
    };
  }
}
