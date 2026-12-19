/**
 * Layered hair-groom scene (PRD-1013 Phase 3): one generated groom drawn by `HairGroom3D` in its
 * three passes (lock coverage, lock fringe, fine silhouette hairs), animated by a looping `UHP1`
 * portrait archive expanded to the 72 x locks palette every tick, beside the four game LODs baked
 * from the same groom. Every byte is generated at load, so the scene ships no binary asset.
 *
 * `?scene=groom` selects it on the web (`src/main.ts`); `src/groom-native.ts` is the desktop entry. `?hair=0`
 * hides the groom (the frame-budget control arm), `?fibers=N` sets the fiber count, and `?fringeDepth=lessequal`
 * gives the fringe the default depth test in place of its strict one (the before arm of that change).
 */
import { type ICtx, Scene, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  LessEqualDepth,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
} from "three";
import type * as Hair from "../../../packages/metahuman/src/hair/index.js";
import { type IGroomHead, layeredGroom } from "./groom-fibers.js";
import {
  groomBackground,
  groomEnvironment,
  groomFrame,
  groomLights,
  groomMaterial,
  groomStrandPixels,
  scalpMaterial,
  shirtMaterial,
  skinMaterial,
} from "./render/groom.js";

/** The hair API the scene uses: the web entry passes the full module, the desktop entry its native build. */
export type GroomHairModule = Pick<
  typeof Hair,
  | "HairGroom3D"
  | "prepareHairGroom"
  | "bakeGameHairLods"
  | "writePortraitArchive"
  | "readPortraitArchive"
  | "expandPortraitPalette"
>;

const STATIONS = 24;
/** Game LOD positions are scalp-local about this point, the hair package scalp origin. */
const HEAD: IGroomHead = { center: [0, 1.61, 0.01], radius: 0.095 };
/** Ticks the scene runs before it reports complete: four full 2 s motion loops at 60 Hz. */
const RUN_TICKS = 480;
const MOTION_KEYS = 8;
const MOTION_FPS = 4;

export interface IGroomState extends Record<string, unknown> {
  complete: boolean;
  finite: boolean;
  tick: number;
  hair: boolean;
  fibers: number;
  locks: number;
  layers: Record<string, number>;
  fineInstances: number;
  uhpBytes: number;
  paletteKeys: number;
  /** Largest palette station move away from rest, metres: the UHP1 motion reached the frames. */
  maxSway: number;
  lods: { id: string; vertices: number; budget: number }[];
  lodNote: string;
}

function search(name: string): string | null {
  return new URLSearchParams(globalThis.location?.search ?? "").get(name);
}

/** `?aa=fxaa`: one sample a pixel with FXAA and 2-pixel fine strands, instead of 4x MSAA. */
const singleSample = search("aa") === "fxaa";

function fiberCount(): number {
  const raw = search("fibers");
  if (raw === null) return 20000;
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 64 || count > 20000)
    throw new Error(`HAIR_GROOM_FIBER_COUNT fibers=${raw}`);
  return count;
}

/** A sway loop: each station moves by its distance down the lock squared, tips most. */
function swayMotion(locks: number): Float32Array[] {
  return Array.from({ length: MOTION_KEYS }, (_, key) => {
    const phase = (key / MOTION_KEYS) * Math.PI * 2;
    const motion = new Float32Array(locks * STATIONS * 4);
    for (let lock = 0; lock < locks; lock++)
      for (let j = 0; j < STATIONS; j++) {
        const w = (j / (STATIONS - 1)) ** 2;
        motion.set(
          [0.014 * w * Math.sin(phase), 0, 0.006 * w * Math.cos(phase), 0],
          (lock * STATIONS + j) * 4,
        );
      }
    return motion;
  });
}

function createGroomScene(hair: GroomHairModule) {
  return class HairGroomScene extends Scene<IGroomState> {
    static override readonly initialState: IGroomState = {
      complete: false,
      finite: true,
      tick: 0,
      hair: true,
      fibers: 0,
      locks: 0,
      layers: {},
      fineInstances: 0,
      uhpBytes: 0,
      paletteKeys: 0,
      maxSway: 0,
      lods: [],
      lodNote: "",
    };

    #prepared: ReturnType<GroomHairModule["prepareHairGroom"]> | undefined;
    #layers: Record<string, number> = {};
    #lods: Awaited<ReturnType<GroomHairModule["bakeGameHairLods"]>> = [];
    #lodNote = "";

    override async load(): Promise<void> {
      const groom = layeredGroom(HEAD, fiberCount());
      this.#layers = { ...groom.layers };
      this.#prepared = hair.prepareHairGroom(groom.fibers, { seams: groom.seams });
      try {
        this.#lods = await hair.bakeGameHairLods(this.#prepared);
        this.#lodNote = "baked";
      } catch (error) {
        // The native build has no meshoptimizer WebAssembly; it names that and draws no LOD row.
        const message = error instanceof Error ? error.message : String(error);
        if (!message.startsWith("TN_NATIVE_GAME_HAIR_BAKE")) throw error;
        this.#lodNote = message;
      }
    }

    override enter(ctx: ICtx<IGroomState>) {
      const groom = this.#prepared;
      if (groom === undefined) throw new Error("HAIR_GROOM_NOT_PREPARED");
      ctx.scene.background = groomBackground;
      for (const light of groomLights()) ctx.add(light);
      // `?aa=fxaa` reads the single-sample path (see src/render/groom.ts). The default keeps 4x MSAA:
      // the visual judge found the FXAA head and neck rims stair-stepped against it.
      if (singleSample) groomEnvironment().apply(ctx.renderer, ctx.scene, ctx.camera, groomFrame);
      const [cx, cy, cz] = HEAD.center;
      const head = new Mesh(new SphereGeometry(HEAD.radius, 48, 32), skinMaterial());
      head.position.set(cx, cy, cz);
      ctx.add(head);
      // The scalp cap under the hair: the crown all round, the back of the head to the nape
      // (three's sphere puts azimuth from +z at phi - pi/2, so the back spans 1.05 pi to 1.95 pi).
      for (const [phiStart, phiLength, thetaLength] of [
        [0, Math.PI * 2, 0.7],
        [Math.PI * 1.05, Math.PI * 0.9, 1.6],
        // The temples and sides, under the fringe dip and the side roots, on both sides.
        [Math.PI * 0.76, Math.PI * 0.36, 0.8],
        [Math.PI * 1.88, Math.PI * 0.36, 0.8],
      ] as const) {
        const scalp = new Mesh(
          new SphereGeometry(HEAD.radius * 1.006, 48, 24, phiStart, phiLength, 0, thetaLength),
          scalpMaterial(),
        );
        scalp.position.copy(head.position);
        ctx.add(scalp);
      }
      const neck = new Mesh(new CylinderGeometry(0.048, 0.055, 0.14, 24), skinMaterial());
      neck.position.set(cx, cy - 0.13, cz - 0.01);
      ctx.add(neck);
      const shoulders = new Mesh(new CapsuleGeometry(0.075, 0.27, 8, 24), shirtMaterial());
      shoulders.rotation.z = Math.PI / 2;
      shoulders.scale.set(1, 1, 0.75);
      shoulders.position.set(cx, cy - 0.235, cz - 0.01);
      ctx.add(shoulders);

      const showHair = search("hair") !== "0";
      const spans = search("spans");
      const groom3d = new hair.HairGroom3D(groom, groomMaterial, {
        strandPixels: singleSample ? groomStrandPixels : 1,
        ...(spans === null ? {} : { spanBudget: Number(spans) }),
      });
      groom3d.visible = showHair;
      // `?passes=solid,fine` draws only the named passes, to read one pass at a time.
      const passes = search("passes")?.split(",");
      if (passes)
        for (const mesh of [groom3d.solid, groom3d.fringe, groom3d.fine])
          mesh.visible = passes.includes(
            mesh === groom3d.solid ? "solid" : mesh === groom3d.fringe ? "fringe" : "fine",
          );
      if (search("fringeDepth") === "lessequal") groom3d.fringe.material.depthFunc = LessEqualDepth;
      ctx.add(groom3d);

      // Game LODs from the same groom, on three stand-in heads to the side, as a crowd sees them.
      const lodHair = new MeshStandardMaterial({ color: 0x5a361f, roughness: 0.7, side: 2 });
      this.#lods.slice(1).forEach((lod, i) => {
        const geometry = new BufferGeometry()
          .setAttribute("position", new BufferAttribute(lod.positions, 3))
          .setIndex(new BufferAttribute(lod.indices, 1));
        geometry.computeVertexNormals();
        const lodHead = new Mesh(head.geometry, head.material);
        // A row behind the portrait head, to the camera's left, as a crowd further away.
        lodHead.position.set(cx - 1.25 - i * 0.24, cy, cz - 0.55 + i * 0.24);
        const lodMesh = new Mesh(geometry, lodHair);
        lodMesh.position.copy(lodHead.position);
        lodMesh.visible = showHair;
        ctx.add(lodHead);
        ctx.add(lodMesh);
      });

      // UHP1: bake the sway clip into a portrait archive, read it back, expand it each tick.
      const bytes = hair.writePortraitArchive(groom, {
        motion: swayMotion(groom.locks.length),
        fps: MOTION_FPS,
        loop: true,
        clipName: "Sway",
      });
      const pose = hair.readPortraitArchive(bytes);
      const rest = groom.locks.map((lock) => lock.centers);
      ctx.camera.position.set(0.62, 1.67, 0.5);
      ctx.camera.lookAt(-0.2, 1.55, -0.28);

      let tick = 0;
      let finite = true;
      let maxSway = 0;
      return (frame: ICtx<IGroomState>) => {
        const palette = hair.expandPortraitPalette(pose, tick / 60);
        groom3d.updatePalette(palette);
        // The largest station move away from rest: proof the UHP1 motion reached the frames.
        rest.forEach((centers, id) => {
          for (let j = 0; j < STATIONS; j++) {
            const p = (id * STATIONS + j) * 12;
            const sway = Math.hypot(
              (palette[p + 3] as number) - (centers[j * 3] as number),
              (palette[p + 7] as number) - (centers[j * 3 + 1] as number),
              (palette[p + 11] as number) - (centers[j * 3 + 2] as number),
            );
            if (sway > maxSway) maxSway = sway;
            if (!Number.isFinite(sway)) finite = false;
          }
        });
        tick++;
        frame.state.set({
          complete: tick >= RUN_TICKS,
          finite,
          tick,
          hair: showHair,
          fibers: groom.paths.length / (STATIONS * 3),
          locks: groom.locks.length,
          layers: this.#layers,
          fineInstances: groom3d.fine.geometry.instanceCount,
          uhpBytes: bytes.length,
          paletteKeys: pose.keys,
          maxSway,
          lods: this.#lods.map((lod) => ({
            id: lod.id,
            vertices: lod.positions.length / 3,
            budget: lod.budget,
          })),
          lodNote: this.#lodNote,
        });
        if (tick === RUN_TICKS)
          console.log(
            `TN_HAIR_GROOM:${JSON.stringify({
              locks: groom.locks.length,
              fineInstances: groom3d.fine.geometry.instanceCount,
              uhpBytes: bytes.length,
              maxSway,
              lods: this.#lodNote,
            })}`,
          );
      };
    }
  };
}

/** The groom scene as its own game, so the web and desktop entries differ only in the hair build. */
export function createGroomGame(hair: GroomHairModule) {
  return defineGame<IGroomState>({
    camera: { projection: "perspective", fov: 35, near: 0.02, far: 40 },
    plugins: [playtest()],
    renderer: { preferWebGPU: true, projection: false, antialias: !singleSample },
    scenes: { groom: createGroomScene(hair) },
    start: "groom",
    step: 1 / 60,
  });
}
