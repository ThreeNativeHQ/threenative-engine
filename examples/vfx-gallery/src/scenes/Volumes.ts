import { type ICtx, Scene } from "@threenative/core";
import {
  type VolumeEffect,
  createAfterburner,
  createDistantSmoke,
  createFireJet,
  createGasBurner,
  createHallThruster,
  createLavaFlow,
  createMagmaPool,
  createMethaloxExhaust,
  createPyroclasticFlow,
  createSpreadingFire,
  createVacuumPlume,
  createWeldingArc,
  createWickFlame,
  createWitchfire,
  createWoodFire,
} from "@threenative/core/vfx";
import {
  ACESFilmicToneMapping,
  CircleGeometry,
  Color,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
} from "three";
import type { WebGPURenderer } from "three/webgpu";
import { Gallery, type GalleryState } from "./Gallery.js";
import { type IVolumePose, VOLUME_POSES, type VolumeId } from "./volumePoses.js";

function burning(preset: "forest" | "city"): VolumeEffect {
  const fire = createSpreadingFire({ preset });
  fire.front.ignite(-3, 0, 3);
  return fire;
}

const EFFECTS: Record<VolumeId, () => VolumeEffect> = {
  campfire: () => createWoodFire(),
  torch: () => createWoodFire({ preset: "torch" }),
  stove: () => createWoodFire({ preset: "stove" }),
  forge: () => createWoodFire({ preset: "forge" }),
  wall: () => createWoodFire({ preset: "wall" }),
  candle: () => createWickFlame(),
  match: () => createWickFlame({ preset: "match" }),
  lighter: () => createWickFlame({ preset: "lighter" }),
  lamp: () => createWickFlame({ preset: "lamp" }),
  burner: () => createGasBurner(),
  balloon: () => createFireJet({ preset: "balloon" }),
  dragon: () => createFireJet(),
  witchfire: () => createWitchfire(),
  arc: () => createWeldingArc(),
  afterburner: () => createAfterburner(),
  methalox: () => createMethaloxExhaust(),
  vacuum: () => createVacuumPlume(),
  hall: () => createHallThruster(),
  lava: () => createLavaFlow(),
  magma: () => createMagmaPool(),
  ashflow: () => createPyroclasticFlow(),
  forestfire: () => burning("forest"),
  cityfire: () => burning("city"),
  smoke: () => createDistantSmoke(),
};

const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);

class VolumeEntity {
  readonly mesh: VolumeEffect;
  constructor(
    readonly effectId: VolumeId,
    effect: VolumeEffect,
  ) {
    this.mesh = effect;
  }
  debug(): Record<string, unknown> {
    return { effectId: this.effectId, seconds: this.mesh.time, lit: this.mesh.lit };
  }
}

/** One volumetric effect at its reference pose: `?scene=volumes&effect=campfire&t=2`. */
export class Volumes extends Scene<GalleryState> {
  static override readonly initialState = Gallery.initialState;
  #effect: VolumeEffect | undefined;
  #still: number | undefined;

  override enter(ctx: ICtx<GalleryState>): void {
    const wanted = query.get("effect") ?? "campfire";
    const id = (Object.hasOwn(EFFECTS, wanted) ? wanted : "campfire") as VolumeId;
    const pose: IVolumePose = VOLUME_POSES[id];
    (ctx.renderer.raw as WebGPURenderer).toneMapping = ACESFilmicToneMapping;
    // Dark smoke needs a day sky behind it.
    ctx.scene.background = new Color(id === "smoke" ? 0xa9bccb : 0x0b1120);
    const camera = ctx.camera as PerspectiveCamera;
    camera.position.fromArray(pose.eye);
    camera.fov = pose.fov;
    const reach = camera.position.length();
    camera.near = reach / 200;
    camera.far = reach * 60;
    camera.lookAt(...pose.at);
    camera.updateProjectionMatrix();
    const floor = new Mesh(
      new CircleGeometry(reach * 1.5, 64),
      new MeshStandardMaterial({ color: 0x786665 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.visible = id !== "lava" && id !== "magma";
    ctx.scene.add(floor, new HemisphereLight(0xbad6ff, 0x283140, 0.17));
    const effect = EFFECTS[id]();
    this.#effect = effect;
    ctx.add(effect);
    ctx.entities.add(id, new VolumeEntity(id, effect));
    const still = query.get("t");
    if (still !== null) {
      this.#still = Number(still);
      effect.paused = true;
      effect.update(this.#still);
    }
  }

  override exit(): void {
    this.#effect?.dispose();
  }
}
