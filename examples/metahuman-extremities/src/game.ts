import { type ICtx, Scene, type SceneFrame, WorldEnvironment, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { portableNailFilm } from "@threenative/metahuman/extremities";
import { BufferAttribute, BufferGeometry, Mesh, type PerspectiveCamera, Vector4 } from "three";
import { HAND_ORIGIN, buildExtremities } from "./extremities.js";
import { createExtremityLook } from "./render/look.js";
import { POSES, createStudio } from "./render/studio.js";

interface IExtremityState extends Record<string, unknown> {
  pose: number;
  nailPlates: number;
  fingerSegments: number;
  toeSegments: number;
  maxBedClearanceMm: number;
  baseVertices: number;
  displayVertices: number;
  baseUnchanged: number;
  dorsalReliefMm: number;
  plantarCrushMm: number;
  heelRiseMm: number;
  handVeinMm: number;
  portableFilmBytes: number;
  autoExposure: number;
}

type Built = ReturnType<typeof buildExtremities>;

class Extremities extends Scene<IExtremityState> {
  static override readonly initialState: IExtremityState = {
    pose: -1,
    nailPlates: 0,
    fingerSegments: 0,
    toeSegments: 0,
    maxBedClearanceMm: -1,
    baseVertices: 0,
    displayVertices: 0,
    baseUnchanged: 0,
    dorsalReliefMm: 0,
    plantarCrushMm: 0,
    heelRiseMm: 0,
    handVeinMm: 0,
    portableFilmBytes: 0,
    autoExposure: 0,
  };
  #built?: Built;

  override async load(): Promise<void> {
    this.#built = buildExtremities();
  }

  override enter(ctx: ICtx<IExtremityState>): SceneFrame<IExtremityState> {
    const built = this.#built;
    if (!built) throw new Error("Extremities did not build");
    // The opposite palm the fingernails see: the hand's own palm centre, 4 cm across.
    const palm = new Vector4(HAND_ORIGIN[0], HAND_ORIGIN[1] + 0.038, HAND_ORIGIN[2] - 0.014, 0.04);
    const look = createExtremityLook(palm);
    ctx.add(new Mesh(built.geometry, look.skin));
    for (const nail of built.nails) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(nail.plate.positions, 3));
      geometry.setAttribute("normal", new BufferAttribute(nail.plate.normals, 3));
      geometry.setAttribute("uv", new BufferAttribute(nail.film.uv, 2));
      geometry.setAttribute("nailFilm", new BufferAttribute(nail.film.film, 4));
      geometry.setIndex(new BufferAttribute(nail.plate.triangles, 1));
      const toe = nail.plate.segments === 56;
      const plate = new Mesh(geometry, toe ? look.toes : look.fingers);
      plate.renderOrder = 1;
      ctx.add(plate);
    }
    // The glTF-portable bake of the index plate: vertex RGBA plus the keratin maps.
    const index = built.nails.find((nail) => nail.id === "index");
    if (!index) throw new Error("No index nail");
    const portable = portableNailFilm(index.plate, index.film, look.film);

    const frame = createStudio(ctx.scene);
    // Stock Unreal 5.8.3 look: filmic tone curve and metered auto exposure. One named override:
    // a 12 mm GTAO radius, so toes, cuticles and the floor contact read at millimetre scale.
    const world = new WorldEnvironment({ gtaoRadius: 0.012 }).apply(
      ctx.renderer,
      ctx.scene,
      ctx.camera,
    );
    console.info(
      `TN_EXTREMITY_LOOK ${JSON.stringify({ stages: world.stages, dropped: world.dropped })}`,
    );

    const segments = (toe: boolean) =>
      built.nails.find((n) => (n.plate.segments === 56) === toe)?.plate.segments ?? 0;
    ctx.state.set({
      ...built.stats,
      nailPlates: built.nails.length,
      fingerSegments: segments(false),
      toeSegments: segments(true),
      portableFilmBytes: portable.glb.byteLength,
      autoExposure: world.exposure === undefined ? 0 : 1,
    });
    let pose = 0;
    const show = () => {
      const shot = POSES[pose];
      if (shot === undefined) throw new Error(`No extremity pose ${pose}`);
      frame(ctx.camera as PerspectiveCamera, shot);
      ctx.state.set({ pose });
    };
    show();
    return (frameCtx) => {
      if (!frameCtx.input.justPressed("next") || pose >= POSES.length - 1) return;
      pose += 1;
      show();
    };
  }
}

export default defineGame<IExtremityState>({
  input: { next: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { extremities: Extremities },
  start: "extremities",
});
