/// <reference types="vite/client" />
/**
 * Cloth bake verification scene (PRD-1016 Phase 3, AC-2). The skinned GPU XPBD solver
 * (`SoftBody3D` on a `SkinnedMesh`: hard stretch, tethers, body capsules) drapes the tailored
 * `knitCrew` pullover and the knife-pleated skirt over still wearers first: that drape is the rest
 * fit every key is stored against. The wearers then sway and twist periodically; after three periods
 * the scene records one more as 50 keys, expressed in the wearer's frame.
 * `bakeClothMotion` from `@threenative/metahuman/clothing/bake` certifies them against the rest fit
 * (Bernstein swept folds over every span, including the loop's closing span; zero wearer crossings
 * and a gap of at least -0.1 mm at every key) and packs 0.01 mm Int16 offsets. The right-hand stands
 * then replay the decoded keys, linearly interpolated, on the same wearer motion beside the live
 * solver.
 *
 * Open `clothbake.html` on web; the desktop bundle takes this file as its entry. The timeline starts
 * on Space (or by itself after 2 s), and the solvers are created at that tick, so every host runs
 * the same solver steps under the same motion. `GameState.bake` holds the certificate and the
 * quantization error; `GameState.replay` audits every replayed frame against the wearer.
 */
import { type ICtx, Scene, SoftBody3D, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { bakeClothMotion, readDrape } from "@threenative/metahuman/clothing/bake";
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  type Object3D,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
} from "three";
import { type IClothCut, capsuleContact, clothCuts, toWearer } from "./cloth-bake-audit.js";
import {
  CLOTH_BAKE_CAMERA,
  CLOTH_BAKE_FINISHES,
  CLOTH_BAKE_STANDS,
  clothBakeStage,
  liveClothMaterial,
  replayClothMaterial,
  wearerMaterial,
} from "./render/cloth-bake.js";

const STEP = 1 / 60;
/** Idle ticks before the timeline starts without its cue. */
const AUTO_START_TICKS = 120;
/** Motion period in ticks; the loop records exactly one period. */
const PERIOD = 100;
/** Still ticks before the motion: the drape at this step is the rest fit. */
const REST = 120;
/** The motion ramps in over one period and settles for two more before the first key. */
const SETTLE = REST + 3 * PERIOD;
/** One key every two solver steps: 50 keys per period. */
const KEY_STEPS = 2;
const KEYS = PERIOD / KEY_STEPS;
const GARMENTS = ["pullover", "skirt"] as const;
type Garment = (typeof GARMENTS)[number];

/** Motion phase and its smooth ramp-in at a timeline tick: still until `REST`. */
function cycle(tick: number): { phase: number; ramp: number } {
  const t = Math.max(tick - REST, 0) / PERIOD;
  const ramp = Math.min(t, 1);
  return { phase: 2 * Math.PI * t, ramp: ramp * ramp * (3 - 2 * ramp) };
}

/** Wearer sway (metres along x) and twist (radians about y) at a timeline tick. */
function motion(tick: number): { sway: number; twist: number } {
  const { phase, ramp } = cycle(tick);
  return { sway: ramp * 0.04 * Math.sin(phase), twist: ramp * 0.3 * Math.sin(phase) };
}

interface IBakeState {
  keys: number;
  certified: boolean;
  error: string;
  bytes: number;
  /** Largest |decoded - solved| over every coordinate of every key, millimetres. */
  maxErrorMm: number;
  /** Largest pinned-vertex residual of the recovered wearer frame, millimetres. */
  pinErrorMm: number;
  /** Smallest wearer gap over the decoded keys, millimetres. */
  minGapMm: number;
  crossings: number;
  /** Largest vertex move between consecutive solved keys, millimetres. */
  keyStepMm: number;
  /** Largest vertex move across the loop's closing span (key 49 to key 0), millimetres. */
  wrapStepMm: number;
  /** Largest vertex move away from key 0 over the recorded period, millimetres. */
  motionMm: number;
}

interface IReplayState {
  frames: number;
  crossings: number;
  minGapMm: number;
  finite: boolean;
}

interface IState extends Record<string, unknown> {
  phase: string;
  tick: number;
  started: boolean;
  bake: Record<Garment, IBakeState>;
  replay: Record<Garment, IReplayState>;
}

const emptyBake = (): IBakeState => ({
  keys: 0,
  certified: false,
  error: "",
  bytes: 0,
  maxErrorMm: 0,
  pinErrorMm: 0,
  minGapMm: -1,
  crossings: -1,
  keyStepMm: 0,
  wrapStepMm: 0,
  motionMm: 0,
});
const emptyReplay = (): IReplayState => ({
  frames: 0,
  crossings: 0,
  minGapMm: -1,
  finite: true,
});

function geometryOf(positions: Float32Array, triangles: Uint32Array) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(triangles, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** Largest per-vertex distance between two keys, metres. */
function largestMove(a: Float32Array, b: Float32Array): number {
  let largest = 0;
  for (let i = 0; i < a.length; i += 3)
    largest = Math.max(
      largest,
      Math.hypot(
        (a[i] as number) - (b[i] as number),
        (a[i + 1] as number) - (b[i + 1] as number),
        (a[i + 2] as number) - (b[i + 2] as number),
      ),
    );
  return largest;
}

/** Pack and certify one garment's solved period, then measure what the replay will show. */
function certify(
  cut: IClothCut,
  rest: Float32Array,
  solved: Float32Array[],
  pinError: number,
): { state: IBakeState; decoded: Float32Array[] } {
  const state = emptyBake();
  state.pinErrorMm = pinError * 1000;
  let minGap = Number.POSITIVE_INFINITY;
  let crossings = 0;
  try {
    const keys = bakeClothMotion({
      poses: solved.map(() => rest),
      solved,
      triangles: cut.triangles,
      contact: (positions, triangles) => {
        const audit = capsuleContact(positions, triangles, cut.capsules);
        minGap = Math.min(minGap, audit.minGap);
        crossings = Math.max(crossings, audit.crossings);
        return audit;
      },
    });
    const decoded = keys.map((key) => readDrape(rest, key));
    let error = 0;
    decoded.forEach((key, k) => {
      const live = solved[k] as Float32Array;
      for (let i = 0; i < key.length; i++)
        error = Math.max(error, Math.abs((key[i] as number) - (live[i] as number)));
    });
    let keyStep = 0;
    let travel = 0;
    for (let k = 1; k < KEYS; k++) {
      const now = solved[k] as Float32Array;
      keyStep = Math.max(keyStep, largestMove(now, solved[k - 1] as Float32Array));
      travel = Math.max(travel, largestMove(now, solved[0] as Float32Array));
    }
    Object.assign(state, {
      keys: keys.length,
      certified: true,
      bytes: keys.reduce((sum, key) => sum + key.byteLength, 0),
      maxErrorMm: error * 1000,
      minGapMm: minGap * 1000,
      crossings,
      keyStepMm: keyStep * 1000,
      wrapStepMm: largestMove(decoded[0] as Float32Array, decoded[KEYS - 1] as Float32Array) * 1000,
      motionMm: travel * 1000,
    });
    return { state, decoded };
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    console.error(`TN_CLOTH_BAKE_REJECTED:${state.error}`);
    return { state, decoded: [] };
  }
}

/** The wearer's visible body, in its frame: the two collision capsules, a pole and, for the pullover, a head. */
function wearerBody(cut: IClothCut, head: boolean): Object3D[] {
  const material = wearerMaterial();
  const parts: Object3D[] = cut.capsules.map(({ start, end, radius }) => {
    const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    const mesh = new Mesh(new CapsuleGeometry(radius, length, 8, 24), material);
    mesh.position.set((start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2);
    return mesh;
  });
  const [first] = cut.capsules;
  const bottom = first ? first.start[1] - first.radius : 0;
  const pole = new Mesh(new CylinderGeometry(0.018, 0.018, bottom, 12), material);
  pole.position.set(0, bottom / 2, first?.start[2] ?? 0);
  parts.push(pole);
  if (head) {
    const neck = new Mesh(new CylinderGeometry(0.05, 0.055, 0.16, 16), material);
    neck.position.set(0, 1.5, 0.01);
    const skull = new Mesh(new SphereGeometry(0.095, 24, 16), material);
    skull.position.set(0, 1.65, 0.02);
    parts.push(neck, skull);
  }
  return parts;
}

/** A garment cut skinned rigidly to one bone, for the skinned solver. */
function skinnedCut(cut: IClothCut, garment: Garment): SkinnedMesh {
  const geometry = geometryOf(cut.positions.slice(), cut.triangles);
  const count = cut.positions.length / 3;
  const weights = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) weights[v * 4] = 1;
  geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(count * 4), 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
  const mesh = new SkinnedMesh(geometry, liveClothMaterial(CLOTH_BAKE_FINISHES[garment]));
  return mesh;
}

class ClothBake extends Scene<IState> {
  static override readonly initialState: IState = {
    phase: "waiting",
    tick: 0,
    started: false,
    bake: { pullover: emptyBake(), skirt: emptyBake() },
    replay: { pullover: emptyReplay(), skirt: emptyReplay() },
  };

  override enter(ctx: ICtx<IState>) {
    ctx.scene.background = clothBakeStage((object) => ctx.add(object));
    const [eyeX, eyeY, eyeZ] = CLOTH_BAKE_CAMERA.eye;
    const [lookX, lookY, lookZ] = CLOTH_BAKE_CAMERA.look;
    ctx.camera.position.set(eyeX, eyeY, eyeZ);
    ctx.camera.lookAt(lookX, lookY, lookZ);

    const cuts = clothCuts();
    interface ILive {
      bone: Bone;
      source: SkinnedMesh;
      cloth?: SoftBody3D;
      solved: Map<number, Float32Array>;
      rest?: Float32Array;
      pinError: number;
    }
    interface IReplay {
      frame: Group;
      mesh: Mesh;
      positions: Float32Array;
      decoded: Float32Array[];
    }
    const live = new Map<Garment, ILive>();
    const replay = new Map<Garment, IReplay>();
    GARMENTS.forEach((garment, g) => {
      const cut = cuts[garment];
      // Live wearer: a stand at its x, one bone that sways and twists, the cut skinned to it. Until
      // the timeline starts, the skinned cut draws the rest pose the solver starts from.
      const liveStand = new Group();
      liveStand.position.x = CLOTH_BAKE_STANDS[g] as number;
      const bone = new Bone();
      const source = skinnedCut(cut, garment);
      for (const part of wearerBody(cut, garment === "pullover")) bone.add(part);
      liveStand.add(bone, source);
      ctx.add(liveStand);
      liveStand.updateMatrixWorld(true);
      source.bind(new Skeleton([bone]));
      live.set(garment, { bone, source, solved: new Map(), pinError: 0 });
      // Replay wearer: the same motion on a plain frame, the decoded keys in that frame.
      const replayStand = new Group();
      replayStand.position.x = CLOTH_BAKE_STANDS[g + 2] as number;
      const frame = new Group();
      for (const part of wearerBody(cut, garment === "pullover")) frame.add(part);
      const positions = cut.positions.slice();
      const mesh = new Mesh(
        geometryOf(positions, cut.triangles),
        replayClothMaterial(CLOTH_BAKE_FINISHES[garment]),
      );
      // The replayed cut joins its wearer once the bake certifies it.
      replayStand.add(frame);
      ctx.add(replayStand);
      replay.set(garment, { frame, mesh, positions, decoded: [] });
    });

    const bake: Record<Garment, IBakeState> = { pullover: emptyBake(), skirt: emptyBake() };
    const replayed: Record<Garment, IReplayState> = {
      pullover: emptyReplay(),
      skirt: emptyReplay(),
    };
    let tick = 0;
    let idle = 0;
    let started = false;
    let drawn = false;
    let baked = false;

    const createSolvers = () => {
      for (const garment of GARMENTS) {
        const cut = cuts[garment];
        const entry = live.get(garment);
        if (!entry) continue;
        const mask = new Float32Array(cut.positions.length / 3);
        for (const index of cut.pinned) mask[index] = 1;
        entry.source.updateMatrixWorld(true);
        const cloth = new SoftBody3D(entry.source, {
          cloth: mask,
          // Hold the knife pleats' folds: full bend stiffness, four constraint passes per substep.
          bendStiffness: 1,
          iterations: 4,
          bodyColliders: cut.capsules.map(({ start, end, radius }) => ({
            bone: entry.bone,
            start: new Vector3(...start),
            end: new Vector3(...end),
            radius,
          })),
          readbackEveryFrames: 1,
          readbackInFlight: 256,
        });
        if (cloth.uniqueVertexCount !== cut.positions.length / 3)
          throw new Error(`CLOTH_BAKE_WELD_MISMATCH:${garment}:${cloth.uniqueVertexCount}`);
        ctx.add(cloth);
        entry.cloth = cloth;
      }
    };

    const pose = (frame: Object3D, at: number) => {
      const { sway, twist } = motion(at);
      frame.position.x = sway;
      frame.rotation.y = twist;
    };

    return (frameCtx: ICtx<IState>) => {
      // The timeline starts on the `start` action (Space), or by itself after 2 s. A scenario presses
      // Space first, so every capture lands on the same timeline tick on every host.
      if (!started) {
        if (frameCtx.input.justPressed("start") || idle >= AUTO_START_TICKS) {
          started = true;
          createSolvers();
        } else if (drawn) {
          idle++;
          return;
        }
      }

      if (started) {
        for (const [garment, entry] of live) {
          const cloth = entry.cloth;
          if (!cloth) continue;
          pose(entry.bone, tick);
          const cut = cuts[garment];
          for (const sample of cloth.takeSamples()) {
            const step = cloth.steps - sample.staleFrames;
            const key = (step - SETTLE) / KEY_STEPS;
            if (step !== REST && !(Number.isInteger(key) && key >= 0 && key < KEYS)) continue;
            // The solver runs in world space: express the key in the wearer's frame.
            const local = toWearer(cut.positions, sample.data, cut.pinned);
            entry.pinError = Math.max(entry.pinError, local.pinError);
            if (step === REST) entry.rest = local.positions;
            else entry.solved.set(key, local.positions);
          }
          bake[garment].keys = Math.min(entry.solved.size, KEYS);
        }
      }

      const ready = (garment: Garment) => {
        const entry = live.get(garment);
        return entry?.rest !== undefined && entry.solved.size === KEYS;
      };
      if (!baked && GARMENTS.every(ready)) {
        baked = true;
        for (const garment of GARMENTS) {
          const entry = live.get(garment);
          const solved = Array.from(
            { length: KEYS },
            (_, k) => entry?.solved.get(k) as Float32Array,
          );
          const rest = entry?.rest ?? cuts[garment].positions;
          const result = certify(cuts[garment], rest, solved, entry?.pinError ?? Number.NaN);
          bake[garment] = result.state;
          const target = replay.get(garment);
          if (target && result.decoded.length === KEYS) {
            target.decoded = result.decoded;
            target.frame.add(target.mesh);
          }
        }
        console.log(`TN_CLOTH_BAKE:${JSON.stringify(bake)}`);
      }

      // The replay runs in phase with the live motion: loop key u = (tick - SETTLE) / 2, interpolated.
      for (const garment of GARMENTS) {
        const target = replay.get(garment);
        if (!target) continue;
        pose(target.frame, tick);
        if (!baked || target.decoded.length !== KEYS) continue;
        const u = ((((tick - SETTLE) / KEY_STEPS) % KEYS) + KEYS) % KEYS;
        const k0 = Math.floor(u);
        const f = u - k0;
        const a = target.decoded[k0] as Float32Array;
        const b = target.decoded[(k0 + 1) % KEYS] as Float32Array;
        for (let i = 0; i < a.length; i++)
          target.positions[i] = (a[i] as number) + ((b[i] as number) - (a[i] as number)) * f;
        const geometry = target.mesh.geometry;
        (geometry.getAttribute("position") as BufferAttribute).needsUpdate = true;
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        const cut = cuts[garment];
        const audit = capsuleContact(target.positions, cut.triangles, cut.capsules);
        const state = replayed[garment];
        state.minGapMm =
          state.frames === 0 ? audit.minGap * 1000 : Math.min(state.minGapMm, audit.minGap * 1000);
        state.crossings = Math.max(state.crossings, audit.crossings);
        state.finite &&= target.positions.every(Number.isFinite);
        state.frames++;
      }

      drawn = true;
      if (started) tick++;
      const phase = !started
        ? "waiting"
        : baked
          ? "replay"
          : tick <= REST
            ? "rest"
            : tick < SETTLE
              ? "settle"
              : "record";
      frameCtx.state.set({
        phase,
        tick,
        started,
        bake: { pullover: { ...bake.pullover }, skirt: { ...bake.skirt } },
        replay: { pullover: { ...replayed.pullover }, skirt: { ...replayed.skirt } },
      });
    };
  }
}

export default defineGame<IState>({
  camera: { projection: "perspective", fov: 45, near: 0.05, far: 80 },
  input: { start: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true, projection: false },
  scenes: { clothBake: ClothBake },
  start: "clothBake",
  step: STEP,
});
