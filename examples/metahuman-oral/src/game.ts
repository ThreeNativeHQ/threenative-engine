import { type ICtx, Scene, type SceneFrame, WorldEnvironment, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  bakeEnamelGlb,
  buildDentition,
  createCrownShadows,
  createDentalSurface,
  fitTongue,
  slidingContact,
  trackDentalJaws,
} from "@threenative/metahuman/head/dentition";
import {
  BufferAttribute,
  type BufferGeometry,
  Color,
  Mesh,
  type PerspectiveCamera,
  Vector2,
  Vector3,
} from "three";
import { crownBlocking, oralGate } from "./measure.js";
import {
  MOUTH_HALF_WIDTH,
  buildCavity,
  buildLips,
  buildTongue,
  countThroughLips,
  jawMotion,
} from "./mouth.js";
import { LOOK, createOralLook } from "./render/look.js";
import { type IPose, KEY_DIRECTION, POSES, createStudio } from "./render/studio.js";

interface IOralState extends Record<string, unknown> {
  pose: number;
  jawOpen: number;
  crowns: number;
  incisalOpeningMm: number;
  closedContactMm: number;
  openContactMm: number;
  closedThroughLips: number;
  openThroughLips: number;
  closedCrownShadow: number;
  openCrownShadow: number;
  tongueCrownShadow: number;
  tongueCrownShadowMax: number;
  oralGateIncisal: number;
  oralGateDeep: number;
  tongueMaxLateralMm: number;
  enamelGlbBytes: number;
  autoExposure: number;
}

// Three rigid non-crown pins per jaw, as a fitted head supplies them: upper, then lower.
const PINS = new Float32Array([
  -0.024, 1.55, 0.079, 0.024, 1.55, 0.079, 0, 1.55, 0.114, -0.024, 1.526, 0.079, 0.024, 1.526,
  0.079, 0, 1.526, 0.114,
]);
// Upper and lower central incisors in crown order.
const INCISORS = new Set([6, 7, 20, 21]);

/** Oral material inputs for a non-crown surface: one tissue tone, the soft-tissue UV band. */
function oralTissue(geometry: BufferGeometry, tone: string, kind: number) {
  const count = geometry.getAttribute("position").count;
  const { r, g, b } = new Color(tone);
  const color = new Float32Array(count * 3);
  const tissue = new Float32Array(count * 4);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    color.set([r, g, b], i * 3);
    tissue.set([kind, 0, 0, 2], i * 4);
    uv.set([0.5, 0.87], i * 2);
  }
  geometry.setAttribute("color", new BufferAttribute(color, 3));
  geometry.setAttribute("tissue", new BufferAttribute(tissue, 4));
  geometry.setAttribute("crownId", new BufferAttribute(new Float32Array(count).fill(-1), 1));
  if (!geometry.hasAttribute("uv")) geometry.setAttribute("uv", new BufferAttribute(uv, 2));
}

class Oral extends Scene<IOralState> {
  static override readonly initialState: IOralState = {
    pose: -1,
    jawOpen: -1,
    crowns: 0,
    incisalOpeningMm: 0,
    closedContactMm: -1,
    openContactMm: -1,
    closedThroughLips: -1,
    openThroughLips: -1,
    closedCrownShadow: 0,
    openCrownShadow: 0,
    tongueCrownShadow: 0,
    tongueCrownShadowMax: 0,
    oralGateIncisal: 0,
    oralGateDeep: 1,
    tongueMaxLateralMm: -1,
    enamelGlbBytes: 0,
    autoExposure: 0,
  };

  override enter(ctx: ICtx<IOralState>): SceneFrame<IOralState> {
    const shape = buildDentition({ wear: LOOK.wear });
    const surface = createDentalSurface(shape, { wear: LOOK.wear, plaque: LOOK.plaque });
    const shadows = createCrownShadows(shape);
    const jaws = trackDentalJaws(PINS, [
      [0, 1, 2],
      [3, 4, 5],
    ]);
    const lips = buildLips();
    const tongue = buildTongue();
    const cavity = buildCavity();
    oralTissue(tongue.geometry, LOOK.tongueTone, 2);
    oralTissue(cavity, LOOK.cavityTone, 3);
    oralTissue(lips.geometry, LOOK.liningTone, 3);
    const light = {
      centre: new Vector3(),
      opening: new Vector2(),
      crowns: shadows.spheres,
    };
    const look = createOralLook(surface, light);
    const teeth = new Mesh(surface.geometry, look.teeth);
    const tongueMesh = new Mesh(tongue.geometry, look.tongue);
    ctx.add(new Mesh(lips.geometry, [look.lip, look.skin, look.lining]));
    ctx.add(teeth);
    ctx.add(tongueMesh);
    ctx.add(new Mesh(cavity, look.cavity));
    for (const mesh of [teeth, tongueMesh]) mesh.frustumCulled = false;

    const tonguePosition = tongue.geometry.getAttribute("position");
    const crownIds = surface.geometry.getAttribute("crownId");
    const tissue = surface.geometry.getAttribute("tissue");
    const dental = surface.geometry.getAttribute("position");
    /** Pose jaws, crowns, tongue and lips; return what the playtest measures for this pose. */
    const place = (pose: IPose) => {
      const motion = jawMotion(pose.jawOpen);
      const pins = PINS.slice();
      for (let at = 9; at < pins.length; at += 3)
        new Vector3().fromArray(PINS, at).applyMatrix4(motion).toArray(pins, at);
      const raw = jaws.pose(pins);
      const solved = jaws.pose(pins, shape);
      surface.pose(solved);
      shadows.pose(solved);
      const animated = tongue.rest.slice();
      for (let at = 0; at < animated.length; at += 3)
        new Vector3().fromArray(tongue.rest, at).applyMatrix4(raw[1]).toArray(animated, at);
      const fitted = fitTongue(shape, tongue.topology, animated, raw[1], solved);
      tonguePosition.array.set(fitted);
      tonguePosition.needsUpdate = true;
      tongue.geometry.computeVertexNormals();
      const aperture = lips.pose(pose);
      light.centre.copy(aperture.centre);
      light.opening.set(MOUTH_HALF_WIDTH, aperture.halfHeight);

      const lowerInverse = solved[1].clone().invert();
      const local = new Vector3();
      // Lateral reach of the fitted body (toothUV v = 0.40); the root ring stays where it was.
      let lateral = 0;
      for (let at = 0; at < fitted.length; at += 3) {
        if ((tongue.topology.toothUV[(at / 3) * 2 + 1] as number) < 0.35) continue;
        local.fromArray(fitted, at).applyMatrix4(lowerInverse);
        lateral = Math.max(lateral, Math.abs(local.x));
      }
      let upperTip = Number.POSITIVE_INFINITY;
      let lowerTip = Number.NEGATIVE_INFINITY;
      for (let v = 0; v < dental.count; v++) {
        const id = crownIds.getX(v);
        if (!INCISORS.has(id)) continue;
        if (id < 14) upperTip = Math.min(upperTip, dental.getY(v));
        else lowerTip = Math.max(lowerTip, dental.getY(v));
      }
      const opening = (upperTip - lowerTip) * 1000;
      return {
        contactMm: slidingContact(shape, solved[0].clone().invert().multiply(solved[1])) * 1000,
        through: countThroughLips(lips.geometry, [
          dental.array as Float32Array,
          tonguePosition.array as Float32Array,
        ]),
        crownShadow: crownBlocking(surface.geometry, shadows.spheres).mean,
        tongueShadow: crownBlocking(tongue.geometry, shadows.spheres),
        incisal: oralGate(surface.geometry, KEY_DIRECTION, light.centre, light.opening, (v) =>
          INCISORS.has(crownIds.getX(v)),
        ),
        deep: oralGate(
          surface.geometry,
          KEY_DIRECTION,
          light.centre,
          light.opening,
          (v) => tissue.getX(v) === 3,
        ),
        lateralMm: lateral * 1000,
        opening,
      };
    };
    const closed = place(POSES[0] as IPose);
    const open = place(POSES[1] as IPose);

    const frame = createStudio(ctx.scene);
    // Stock Unreal 5.8.3 look: filmic tone curve and metered auto exposure. One named override:
    // a 6 mm GTAO radius, so the interproximal gaps and the lip line read at millimetre scale.
    const world = new WorldEnvironment({ gtaoRadius: 0.006 }).apply(
      ctx.renderer,
      ctx.scene,
      ctx.camera,
    );
    console.info(
      `TN_ORAL_LOOK ${JSON.stringify({ stages: world.stages, dropped: world.dropped })}`,
    );
    ctx.state.set({
      crowns: shape.crowns.length,
      jawOpen: (POSES[1] as IPose).jawOpen,
      incisalOpeningMm: open.opening,
      closedContactMm: closed.contactMm,
      openContactMm: open.contactMm,
      closedThroughLips: closed.through,
      openThroughLips: open.through,
      closedCrownShadow: closed.crownShadow,
      openCrownShadow: open.crownShadow,
      tongueCrownShadow: open.tongueShadow.mean,
      tongueCrownShadowMax: open.tongueShadow.max,
      oralGateIncisal: open.incisal,
      oralGateDeep: open.deep,
      tongueMaxLateralMm: Math.max(closed.lateralMm, open.lateralMm),
      enamelGlbBytes: bakeEnamelGlb(surface).byteLength,
      autoExposure: world.exposure === undefined ? 0 : 1,
    });
    console.info(`TN_ORAL_MEASURE ${JSON.stringify({ closed, open })}`);

    let pose = 0;
    const show = () => {
      const shot = POSES[pose];
      if (shot === undefined) throw new Error(`No oral pose ${pose}`);
      place(shot);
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

export default defineGame<IOralState>({
  input: { next: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { oral: Oral },
  start: "oral",
});
