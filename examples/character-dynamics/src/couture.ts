/// <reference types="vite/client" />
/**
 * Couture verification scene (PRD-1014 Phase 3, AC-2): a knife-pleated skirt and the `sunveil`
 * shawl from `@threenative/metahuman/clothing` on a dress form that stands, walks and turns.
 *
 * Open `couture.html` on web; the desktop bundle takes this file as its entry. Every tick the scene
 * poses the body, regenerates the skirt, advances the shawl over the skirt and measures the result
 * in `GameState.couture`: cloth points inside the body, crossing cloth triangles (the skirt and the
 * shawl's cloth panels, every tick), the shawl's peak strain and the largest per-tick cloth step
 * relative to the walker. The window closes at tick `MEASURE_TICKS`; the scene keeps animating so
 * the last screenshot still shows the turn.
 */
import { type ICtx, Scene, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { createSkirt, createSunveil } from "@threenative/metahuman/clothing";
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from "three";
import {
  JOINT_NAMES,
  SETTLE_TICKS,
  WALK_TICKS,
  bodyPenetrations,
  buildBody,
  coutureAnchors,
  createClothCrossings,
  jointPositions,
  poseAt,
  skinBody,
} from "./couture-body.js";
import {
  COUTURE_CAMERA,
  COUTURE_FINISHES,
  coutureMaterial,
  coutureStage,
} from "./render/couture.js";

const STEP = 1 / 60;
/** Idle ticks before the timeline starts without its cue. */
const AUTO_START_TICKS = 120;
/** Stand 70 ticks, walk 150, turn 140. */
const MEASURE_TICKS = SETTLE_TICKS + WALK_TICKS + 140;
/** Shawl slots that are cloth: the piping cords and the medallion are rigid trim. */
const CLOTH_SLOTS = new Set(["wrap", "lining", "mantle", "veil", "hood", "chiffon", "train"]);

interface ICoutureState {
  settleSamples: number;
  walkSamples: number;
  turnSamples: number;
  peakStrain: number;
  bodyIntersections: number;
  maxPenetration: number;
  selfIntersections: number;
  crossingChecks: number;
  maxStep: number;
  finite: boolean;
  complete: boolean;
}

interface IState extends Record<string, unknown> {
  phase: string;
  /** Ticks since the timeline started; 0 while the form waits for its cue. */
  tick: number;
  started: boolean;
  couture: ICoutureState;
}

function dynamicGeometry(
  positions: Float32Array,
  normals: Float32Array,
  indices: ArrayLike<number>,
) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setIndex(Array.from(indices));
  return geometry;
}

function touch(geometry: BufferGeometry) {
  (geometry.getAttribute("position") as BufferAttribute).needsUpdate = true;
  (geometry.getAttribute("normal") as BufferAttribute).needsUpdate = true;
  geometry.computeBoundingSphere();
}

class Couture extends Scene<IState> {
  static override readonly initialState: IState = {
    phase: "settle",
    tick: 0,
    started: false,
    couture: {
      settleSamples: 0,
      walkSamples: 0,
      turnSamples: 0,
      peakStrain: 0,
      bodyIntersections: 0,
      maxPenetration: 0,
      selfIntersections: 0,
      crossingChecks: 0,
      maxStep: 0,
      finite: true,
      complete: false,
    },
  };

  override enter(ctx: ICtx<IState>) {
    ctx.scene.background = coutureStage((object) => ctx.add(object));
    const body = buildBody();
    const positions = body.rest.slice();
    const normals = body.restNormals.slice();
    const skirt = createSkirt({
      anchor: body.rest,
      triangles: body.indices,
      jointNames: [...JOINT_NAMES],
    });
    const start = coutureAnchors(poseAt(0));
    const veil = createSunveil(
      {
        head: start.head,
        spine: start.spine,
        pelvis: start.pelvis,
        positions: body.rest,
        indices: body.indices,
      },
      { longWrap: false },
    );
    const finish = (slot: string) => ({
      ...COUTURE_FINISHES[slot],
      ...veil.mesh.materials[slot as keyof typeof veil.mesh.materials],
    });

    const bodyGeometry = dynamicGeometry(positions, normals, body.indices);
    ctx.add(new Mesh(bodyGeometry, coutureMaterial(COUTURE_FINISHES.body)));
    const skirtGeometry = dynamicGeometry(skirt.positions, skirt.normals, skirt.indices);
    ctx.add(new Mesh(skirtGeometry, coutureMaterial(COUTURE_FINISHES.skirt)));
    const veilGeometry = dynamicGeometry(veil.mesh.positions, veil.mesh.normals, veil.mesh.indices);
    const slots = veil.mesh.groups.map((group, index) => {
      veilGeometry.addGroup(group.start, group.count, index);
      return group.slot;
    });
    ctx.add(
      new Mesh(
        veilGeometry,
        slots.map((slot: string) => coutureMaterial(finish(slot))),
      ),
    );

    const veilCloth: number[] = [];
    for (const group of veil.mesh.groups)
      if (CLOTH_SLOTS.has(group.slot))
        for (let i = group.start; i < group.start + group.count; i++)
          veilCloth.push(veil.mesh.indices[i] as number);
    const surfaces = [
      { positions: skirt.positions, indices: skirt.indices },
      { positions: veil.mesh.positions, indices: veilCloth },
    ];
    const countCrossings = createClothCrossings(surfaces);
    const skirtLayer = [
      { positions: skirt.positions, indices: Uint32Array.from(skirt.indices), thickness: 0.001 },
    ];
    const previous = {
      skirt: new Float32Array(skirt.positions.length),
      veil: new Float32Array(veil.mesh.positions.length),
    };
    const lastRoot = new Vector3();
    const eye = new Vector3();
    const look = new Vector3();

    let tick = 0;
    const metrics: ICoutureState = { ...Couture.initialState.couture };
    const step = (now: Float32Array, before: Float32Array, dx: number, dz: number) => {
      let largest = 0;
      for (let i = 0; i < now.length; i += 3) {
        const x = (now[i] as number) - (before[i] as number) - dx;
        const y = (now[i + 1] as number) - (before[i + 1] as number);
        const z = (now[i + 2] as number) - (before[i + 2] as number) - dz;
        largest = Math.max(largest, Math.sqrt(x * x + y * y + z * z));
      }
      return largest;
    };

    let idle = 0;
    let started = false;
    let drawn = false;
    return (frameCtx: ICtx<IState>) => {
      // The timeline starts on the `start` action (Space), or by itself after 2 s. A scenario presses
      // Space as its first step, so every capture lands on the same timeline tick on every host,
      // however many ticks the host ran before the scenario began. Until then the first pose holds.
      if (!started) {
        if (frameCtx.input.justPressed("start") || idle >= AUTO_START_TICKS) started = true;
        else if (drawn) {
          idle++;
          return;
        }
      }
      const pose = poseAt(tick);
      skinBody(body, pose, positions, normals);
      skirt.update(
        {
          positions,
          joints: jointPositions(pose),
          stature: 170,
          samples: [[], [], [], [], body.waist],
        },
        0,
      );
      const { maxStrain } = veil.update(
        { ...coutureAnchors(pose), positions },
        tick === 0 ? 0 : STEP,
        skirtLayer,
      );
      touch(bodyGeometry);
      touch(skirtGeometry);
      touch(veilGeometry);

      if (started && tick < MEASURE_TICKS) {
        const finite =
          skirt.positions.every(Number.isFinite) && veil.mesh.positions.every(Number.isFinite);
        const skirtInside = bodyPenetrations(pose, skirt.positions);
        const veilInside = bodyPenetrations(pose, veil.mesh.positions);
        const crossings = countCrossings();
        metrics.finite &&= finite;
        metrics.peakStrain = Math.max(metrics.peakStrain, maxStrain);
        metrics.bodyIntersections = Math.max(
          metrics.bodyIntersections,
          skirtInside.count + veilInside.count,
        );
        metrics.maxPenetration = Math.max(
          metrics.maxPenetration,
          skirtInside.depth,
          veilInside.depth,
        );
        metrics.selfIntersections = Math.max(metrics.selfIntersections, crossings);
        metrics.crossingChecks++;
        if (tick > 0) {
          const dx = pose.root.x - lastRoot.x;
          const dz = pose.root.z - lastRoot.z;
          metrics.maxStep = Math.max(
            metrics.maxStep,
            step(skirt.positions, previous.skirt, dx, dz),
            step(veil.mesh.positions, previous.veil, dx, dz),
          );
        }
        if (pose.phase === "settle") metrics.settleSamples++;
        else if (pose.phase === "walk") metrics.walkSamples++;
        else metrics.turnSamples++;
        metrics.complete = tick === MEASURE_TICKS - 1;
        previous.skirt.set(skirt.positions);
        previous.veil.set(veil.mesh.positions);
        lastRoot.copy(pose.root);
        if (metrics.complete) console.log(`TN_COUTURE:${JSON.stringify(metrics)}`);
      }

      const { side, height, front, lookHeight } = COUTURE_CAMERA;
      const sin = Math.sin(pose.heading);
      const cos = Math.cos(pose.heading);
      eye.set(
        pose.root.x + side * cos + front * sin,
        height,
        pose.root.z - side * sin + front * cos,
      );
      look.set(pose.root.x, lookHeight, pose.root.z);
      frameCtx.camera.position.copy(eye);
      frameCtx.camera.lookAt(look);

      drawn = true;
      if (started) tick++;
      frameCtx.state.set({ phase: pose.phase, tick, started, couture: { ...metrics } });
    };
  }
}

export default defineGame<IState>({
  camera: { projection: "perspective", fov: 45, near: 0.05, far: 80 },
  input: { start: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true, projection: false },
  scenes: { couture: Couture },
  start: "couture",
  step: STEP,
});
