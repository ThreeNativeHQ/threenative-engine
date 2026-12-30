import { type ICtx, Scene, type SceneFrame } from "@threenative/core";
import * as vfx from "@threenative/core/vfx";
import {
  CircleGeometry,
  Color,
  Mesh,
  MeshBasicMaterial,
  NoToneMapping,
  Object3D,
  type PerspectiveCamera,
} from "three";
import type { WebGPURenderer } from "three/webgpu";
import { Gallery, type GalleryState } from "./Gallery.js";
import { type ILibraryPose, LIBRARY_POSES, type LibraryId } from "./libraryPoses.js";

const IDS = Object.keys(LIBRARY_POSES) as LibraryId[];
const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
const factories = vfx as unknown as Record<string, () => vfx.LibraryEffect>;

/** What the tour shows now, and how many effects it has played to the end of their slot. */
class LibraryEntity {
  mesh: Object3D = new Object3D();
  effectId = "";
  shown = 0;
  debug(): Record<string, unknown> {
    const { mesh } = this;
    const seconds = mesh instanceof vfx.LibraryEffect ? mesh.time : 0;
    return { effectId: this.effectId, seconds, shown: this.shown, total: IDS.length };
  }
}

/**
 * The spell effects, one after the other: `?scene=library`. `&effect=energy-shield&t=2` holds one at a
 * time, and `&effect=energy-shield` alone plays one again and again. `&pace=0.5` gives each one half a
 * second. `N` goes to the next one.
 */
export class Library extends Scene<GalleryState> {
  static override readonly initialState = Gallery.initialState;

  override enter(ctx: ICtx<GalleryState>): SceneFrame<GalleryState> {
    // The donor shows its display colours with no tone curve.
    (ctx.renderer.raw as WebGPURenderer).toneMapping = NoToneMapping;
    ctx.scene.background = new Color(0x11141c);
    const floor = new Mesh(new CircleGeometry(60, 64), new MeshBasicMaterial({ color: 0x2a2f3a }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    ctx.scene.add(floor);
    const camera = ctx.camera as PerspectiveCamera;
    camera.fov = 45;
    camera.far = 400;
    camera.updateProjectionMatrix();

    const wanted = query.get("effect");
    if (wanted !== null && !Object.hasOwn(LIBRARY_POSES, wanted))
      throw new Error(`No spell effect "${wanted}". Use one of: ${IDS.join(", ")}.`);
    const still = query.get("t");
    const pace = Number(query.get("pace") ?? Number.POSITIVE_INFINITY);
    const entity = new LibraryEntity();
    ctx.entities.add("spell", entity);
    // A blade for the two effects that trail behind a weapon.
    const blade = new Object3D();
    let index = wanted === null ? 0 : IDS.indexOf(wanted as LibraryId);
    let effect: vfx.LibraryEffect | undefined;

    const show = (): void => {
      effect?.dispose();
      const id = IDS[index] as LibraryId;
      const pose: ILibraryPose = LIBRARY_POSES[id];
      camera.position.fromArray(pose.eye);
      camera.lookAt(...pose.at);
      effect = ctx.add((factories[pose.make] as () => vfx.LibraryEffect)());
      if (id === "weapon-smear" || id === "spatial-smear") effect.attachTo(blade);
      entity.mesh = effect;
      entity.effectId = id;
      if (still !== null) {
        effect.paused = true;
        effect.update(Number(still));
      }
    };
    show();

    return () => {
      const seconds = effect?.time ?? 0;
      blade.position.set(Math.sin(seconds * 7) * 1.2, 1.2, Math.cos(seconds * 7) * 1.2);
      blade.rotation.set(0, seconds * 7, -0.5);
      blade.updateMatrixWorld(true);
      const life = Math.min(pace, LIBRARY_POSES[IDS[index] as LibraryId].life);
      const next = ctx.input.justPressed("nextPage");
      if (still !== null || (seconds < life && !next)) return;
      entity.shown++;
      if (wanted === null || next) index = (index + 1) % IDS.length;
      show();
    };
  }
}
