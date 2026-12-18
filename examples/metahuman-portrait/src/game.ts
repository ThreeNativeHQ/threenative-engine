import { type ICtx, Scene, type SceneFrame, WorldEnvironment, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  bindBrowRibbons,
  bindPeriocular,
  buildCornealSphere,
  buildEyeAccessory,
  lashGeometry,
  lipField,
  sampleEyeLids,
} from "@threenative/metahuman/head/portrait";
import {
  BufferAttribute,
  type BufferGeometry,
  Mesh,
  type PerspectiveCamera,
  Vector2,
  Vector3,
} from "three";
import { EYE_MM, buildPortraitFace, lipBottomMm, lipTopMm } from "./face.js";
import { createPortraitLook } from "./render/portrait.js";
import { KEY_DIRECTION, POSES, createStudio } from "./render/studio.js";

interface IPortraitState extends Record<string, unknown> {
  pose: number;
  blink: number;
  browRibbons: number;
  lashStrands: number;
  makeupMasks: number;
  browDropMm: number;
  lashTipDropMm: number;
  autoExposure: number;
}

const LID_SPAN_MM = new Vector2(-12, 24);
const SIDES = [1, -1] as const;

/** Mean height of every strand tip (the ribbon's last two vertices) in millimetres. */
function tipHeightMm(geometry: BufferGeometry, perStrand: number): number {
  const position = geometry.getAttribute("position");
  let sum = 0;
  let count = 0;
  for (let i = perStrand - 2; i < position.count; i += perStrand) {
    sum += position.getY(i) + position.getY(i + 1);
    count += 2;
  }
  return (sum / count) * 1000;
}

class Portrait extends Scene<IPortraitState> {
  static override readonly initialState: IPortraitState = {
    pose: -1,
    blink: -1,
    browRibbons: 0,
    lashStrands: 0,
    makeupMasks: 0,
    browDropMm: 0,
    lashTipDropMm: 0,
    autoExposure: 0,
  };
  #look?: Awaited<ReturnType<typeof createPortraitLook>>;

  override async load(): Promise<void> {
    this.#look = await createPortraitLook(KEY_DIRECTION, LID_SPAN_MM);
  }

  override enter(ctx: ICtx<IPortraitState>): SceneFrame<IPortraitState> {
    const look = this.#look;
    if (!look) throw new Error("Portrait look did not load");
    const face = buildPortraitFace();
    const { geometry, rest, triangles } = face;
    geometry.setAttribute(
      "lipBand",
      lipField(rest, lipTopMm, lipBottomMm, () => 0, face.lipCentre),
    );
    const periocular = bindPeriocular(rest, triangles);
    const shade = new BufferAttribute(periocular(rest).slice(), 1);
    geometry.setAttribute("periocularAO", shade);
    ctx.add(new Mesh(geometry, look.skin));

    const brows = bindBrowRibbons(rest, triangles, face.browCentres, 0.04);
    const browRest = tipHeightMm(brows.geometry, 14);
    const browMesh = new Mesh(brows.geometry, look.brow);
    browMesh.renderOrder = 2;
    ctx.add(browMesh);

    const lashes = SIDES.flatMap((side) =>
      [true, false].map((upper) => {
        const mesh = new Mesh(
          lashGeometry(face.lashRoots(side, upper, 0), 0, { upper }),
          look.lash,
        );
        mesh.renderOrder = 3;
        ctx.add(mesh);
        return { side, upper, mesh };
      }),
    );
    const lashRest = tipHeightMm(lashes[0]?.mesh.geometry as BufferGeometry, 22);
    const eyes = SIDES.map((side) => {
      const centre = new Vector3(side * EYE_MM.x, EYE_MM.y, EYE_MM.z).divideScalar(1000);
      const material = side > 0 ? look.eyes.right : look.eyes.left;
      material.lids.value = sampleEyeLids(face.opening(side, 0), centre);
      const globe = new Mesh(
        buildCornealSphere(side > 0 ? [-0.37, -1.18] : [0.37, -1.18]),
        material.material,
      );
      globe.position.copy(centre);
      ctx.add(globe);
      const film = new Mesh(buildEyeAccessory(face.opening(side, 0), "lacrimal"), look.tear);
      film.renderOrder = 1;
      ctx.add(film);
      return { side, material, film };
    });

    const frame = createStudio(ctx.scene);
    // Stock Unreal 5.8.3 look: filmic tone curve and metered auto exposure, no overrides.
    const world = new WorldEnvironment().apply(ctx.renderer, ctx.scene, ctx.camera);
    console.info(
      `TN_PORTRAIT_LOOK ${JSON.stringify({ stages: world.stages, dropped: world.dropped })}`,
    );

    let pose = 0;
    const show = () => {
      const shot = POSES[pose];
      if (shot === undefined) throw new Error(`No portrait pose ${pose}`);
      const posed = face.pose(shot.blink);
      shade.array.set(periocular(posed));
      shade.needsUpdate = true;
      brows.update(posed);
      for (const lash of lashes) {
        const roots = face.lashRoots(lash.side, lash.upper, shot.blink);
        lash.mesh.geometry.dispose();
        lash.mesh.geometry = lashGeometry(roots, shot.blink, { upper: lash.upper });
      }
      for (const eye of eyes) {
        eye.material.blink.value = shot.blink;
        eye.film.geometry.dispose();
        eye.film.geometry = buildEyeAccessory(face.opening(eye.side, shot.blink), "lacrimal");
      }
      frame(ctx.camera as PerspectiveCamera, shot);
      const lashTip = tipHeightMm(lashes[0]?.mesh.geometry as BufferGeometry, 22);
      ctx.state.set({
        pose,
        blink: shot.blink,
        browDropMm: browRest - tipHeightMm(brows.geometry, 14),
        lashTipDropMm: lashRest - lashTip,
      });
    };
    ctx.state.set({
      browRibbons: brows.geometry.getAttribute("position").count / 14,
      lashStrands: lashes.reduce(
        (sum, { mesh }) => sum + mesh.geometry.getAttribute("position").count / 22,
        0,
      ),
      makeupMasks: look.masks,
      autoExposure: world.exposure === undefined ? 0 : 1,
    });
    show();
    return (frameCtx) => {
      if (!frameCtx.input.justPressed("next") || pose >= POSES.length - 1) return;
      pose += 1;
      show();
    };
  }
}

export default defineGame<IPortraitState>({
  input: { next: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { portrait: Portrait },
  start: "portrait",
});
