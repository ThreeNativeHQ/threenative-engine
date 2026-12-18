import { type ICtx, Scene, type SceneFrame, defineGame, enableFullSkin } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { type IUhv1Clip, createCorrectives, createFBIK } from "@threenative/metahuman/rig";
import { type Bone, type PerspectiveCamera, Quaternion, Vector3 } from "three";
import { BONE, CORRECTIVES, type ICharacter, buildCharacter } from "./character.js";
import { type IParityProbe, createParityProbe } from "./parity.js";
import { characterMaterial, stage } from "./render/character.js";
import { speechClip } from "./speech.js";

interface IRigState extends Record<string, unknown> {
  engine: string;
  skinSets: number;
  maxInfluences: number;
  parityRuns: number;
  parityMaxMm: number;
  parityCoveredPixels: number;
  truncatedMm: number;
  extentM: number;
  finite: boolean;
  shoulderCorrectiveTicks: number;
  hipCorrectiveTicks: number;
  correctiveHipPeak: number;
  pbikSolves: number;
  pbikIterationsMax: number;
  pbikConverged: boolean;
  footSlipMm: number;
  pelvisDropM: number;
  speakingTicks: number;
  jawTravel: number;
  speechFrames: number;
  speechBytes: number;
  ticks: number;
}

// Web-only switches for the visual judge's controls: `?skin=4` truncates every vertex to its four
// largest weights, `?correctives=0` disables the RBF corrective morphs. Native runs the defaults.
const params = new URLSearchParams(globalThis.location?.search ?? "");
const MAX_WEIGHTS = params.get("skin") === "4" ? 4 : Number.POSITIVE_INFINITY;
const CORRECTIVES_ON = params.get("correctives") !== "0";
// The mouth stays shut through idle and the knee dip; the talk screenshot of
// playtests/rig-motion.playtest.json is taken at tick 460 (7.67 s), on the first loud syllable.
const SPEECH_PEAK_S = 460 / 60;
// `?view=side` shows the knees and planted feet, `?view=face` the mouth.
const VIEW = params.get("view");

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
const axisAngle = (axis: Vector3, angle: number) => new Quaternion().setFromAxisAngle(axis, angle);
/** Thighs point down: their swing is read in a frame whose X runs along the bone, like the arms. */
const THIGH_FRAME = axisAngle(Z, -Math.PI / 2);
const toThighFrame = (q: Quaternion) =>
  THIGH_FRAME.clone().invert().multiply(q).multiply(THIGH_FRAME);

class RigMotion extends Scene<IRigState> {
  static override readonly initialState: IRigState = {
    engine: "",
    skinSets: 0,
    maxInfluences: 0,
    parityRuns: 0,
    parityMaxMm: 0,
    parityCoveredPixels: 0,
    truncatedMm: 0,
    extentM: 0,
    finite: true,
    shoulderCorrectiveTicks: 0,
    hipCorrectiveTicks: 0,
    correctiveHipPeak: 0,
    pbikSolves: 0,
    pbikIterationsMax: 0,
    pbikConverged: true,
    footSlipMm: 0,
    pelvisDropM: 0,
    speakingTicks: 0,
    jawTravel: 0,
    speechFrames: 0,
    speechBytes: 0,
    ticks: 0,
  };
  #speech?: { clip: IUhv1Clip; bytes: number };

  override async load(): Promise<void> {
    this.#speech = await speechClip();
  }

  /** Speech starts after the knee dip, so its loudest early syllable peaks at `SPEECH_PEAK_S`. */
  #speechStart(clip: IUhv1Clip): number {
    let peak = 0;
    let peakFrame = 0;
    for (let frame = 0; frame < Math.min(clip.frameCount, 2.5 * clip.fps); frame++) {
      const jawOpen = clip.sample(frame / clip.fps)[0] ?? 0;
      if (jawOpen > peak) [peak, peakFrame] = [jawOpen, frame];
    }
    return SPEECH_PEAK_S - peakFrame / clip.fps;
  }

  override enter(ctx: ICtx<IRigState>): SceneFrame<IRigState> {
    const speech = this.#speech;
    if (!speech) throw new Error("Speech track did not load");
    stage(ctx.scene);
    const character: ICharacter = buildCharacter(MAX_WEIGHTS);
    const { mesh, bones } = character;
    mesh.material = characterMaterial(mesh.geometry);
    ctx.add(mesh);
    enableFullSkin(mesh);
    const probe: IParityProbe = createParityProbe(mesh);
    const camera = ctx.camera as PerspectiveCamera;
    if (VIEW === "side") camera.position.set(2.1, 1.0, 0.25);
    else if (VIEW === "face") camera.position.set(0.22, 1.7, 0.62);
    else camera.position.set(0.85, 1.25, 1.95);
    if (VIEW === "face") camera.lookAt(0, 1.65, 0.04);
    else camera.lookAt(0, 0.9, 0);

    const bone = (name: string) => bones[BONE[name] as number] as Bone;
    const pelvis = bone("pelvis");
    const speechStart = this.#speechStart(speech.clip);
    const speechLength = speech.clip.frameCount / speech.clip.fps;
    const jaw = bone("jaw");
    const jawRest = jaw.position.clone();
    const identity = new Quaternion();
    const evaluateCorrectives = createCorrectives([
      {
        joint: BONE.upperarm_l as number,
        radius: 1,
        kernel: "swing",
        controls: [0, 1],
        targets: [identity, axisAngle(Z, -1.25)],
      },
      {
        joint: BONE.upperarm_r as number,
        radius: 1,
        kernel: "swing",
        controls: [0, 2],
        targets: [identity, axisAngle(Z, 1.25)],
      },
      {
        joint: BONE.thigh_l as number,
        radius: 1,
        kernel: "swing",
        controls: [0, 3],
        targets: [identity, toThighFrame(axisAngle(X, -0.9))],
      },
      {
        joint: BONE.thigh_r as number,
        radius: 1,
        kernel: "swing",
        controls: [0, 4],
        targets: [identity, toThighFrame(axisAngle(X, -0.9))],
      },
    ]);
    const solve = createFBIK(pelvis, [
      { bone: bone("calf_l"), axis: X.clone(), min: 0, max: 2.3 },
      { bone: bone("calf_r"), axis: X.clone(), min: 0, max: 2.3 },
    ]);
    mesh.updateMatrixWorld(true);
    const feet = [bone("foot_l"), bone("foot_r")];
    const plants = feet.map((foot) => foot.getWorldPosition(new Vector3()));
    const flat = new Quaternion();
    const legBones = ["thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r"].map(bone);
    const pelvisRest = pelvis.position.clone();
    const footWorld = new Vector3();
    // The face view follows the head down the knee dip, so the mouth stays in frame.
    let headRest: Vector3 | undefined;
    const headNow = new Vector3();
    const faceEye = camera.position.clone();
    const faceTarget = new Vector3(0, 1.65, 0.04);

    let time = 0;
    let ticks = 0;
    let parityBusy = false;
    let parityStarted = 0;
    let lastJaw = 0;
    const renderer = ctx.renderer.raw;
    ctx.state.set({
      engine: String(ctx.renderer.kind),
      skinSets: character.skinSets,
      maxInfluences: character.maxInfluences,
      speechFrames: speech.clip.frameCount,
      speechBytes: speech.bytes,
    });

    return (frame, dt) => {
      time += dt;
      ticks++;
      const state = frame.state.getState();
      // Idle: breathing, a slow weight shift and a knee dip; the arms hang and swing a little.
      const dip = 0.035 + 0.13 * (0.5 - 0.5 * Math.cos(time * 0.9));
      pelvis.position.set(
        pelvisRest.x + 0.025 * Math.sin(time * 0.45),
        pelvisRest.y - dip,
        pelvisRest.z,
      );
      pelvis.quaternion.copy(identity);
      bone("spine").quaternion.copy(axisAngle(X, 0.03 + 0.02 * Math.sin(time * 1.6)));
      bone("chest").quaternion.copy(axisAngle(X, 0.015 * Math.sin(time * 1.6 + 0.6)));
      bone("head").quaternion.setFromEuler(
        bone("head").rotation.set(0.05 * Math.sin(time * 0.7), 0.14 * Math.sin(time * 0.4), 0),
      );
      const swing = 0.12 * Math.sin(time * 0.7);
      bone("upperarm_l").quaternion.copy(axisAngle(Z, -1.2 - swing));
      bone("upperarm_r").quaternion.copy(axisAngle(Z, 1.2 - swing));
      bone("lowerarm_l").quaternion.copy(axisAngle(new Vector3(0, 1, 0), -0.35));
      bone("lowerarm_r").quaternion.copy(axisAngle(new Vector3(0, 1, 0), 0.35));
      // PBIK: legs restart from bind every tick, feet pinned flat where they stood.
      for (const leg of legBones) leg.quaternion.copy(identity);
      mesh.updateMatrixWorld(true);
      const result = solve(
        feet.map((end, i) => ({ end, position: plants[i] as Vector3, rotation: flat })),
      );
      let slip = 0;
      for (const [i, foot] of feet.entries())
        slip = Math.max(slip, foot.getWorldPosition(footWorld).distanceTo(plants[i] as Vector3));
      if (VIEW === "face") {
        bone("head").getWorldPosition(headNow);
        headRest ??= headNow.clone();
        const follow = headNow.clone().sub(headRest);
        camera.position.copy(faceEye).add(follow);
        camera.lookAt(faceTarget.clone().add(follow));
      }
      // Speech: the UHV1 track drives the jaw and the lip funnel.
      const talking = time >= speechStart;
      const weights = talking ? speech.clip.sample((time - speechStart) % speechLength) : undefined;
      const jawOpen = weights?.[0] ?? 0;
      const funnel = weights?.[1] ?? 0;
      jaw.quaternion.copy(axisAngle(X, 0.5 * jawOpen));
      jaw.position.set(jawRest.x, jawRest.y, jawRest.z + 0.006 * funnel);
      // RBF correctives from the posed rotations (thighs read in their bone frame).
      const rotations = bones.map((b) => b.quaternion);
      rotations[BONE.thigh_l as number] = toThighFrame(bone("thigh_l").quaternion);
      rotations[BONE.thigh_r as number] = toThighFrame(bone("thigh_r").quaternion);
      const controls = evaluateCorrectives(rotations);
      const influences = mesh.morphTargetInfluences as number[];
      for (let k = 0; k < CORRECTIVES.length; k++)
        influences[k] = CORRECTIVES_ON ? Math.min(1, controls[k + 1] ?? 0) : 0;
      frame.state.set({
        ticks,
        shoulderCorrectiveTicks:
          state.shoulderCorrectiveTicks +
          (Math.min(influences[0] ?? 0, influences[1] ?? 0) > 0.5 ? 1 : 0),
        hipCorrectiveTicks:
          state.hipCorrectiveTicks +
          (Math.min(influences[2] ?? 0, influences[3] ?? 0) > 0.5 ? 1 : 0),
        correctiveHipPeak: Math.max(
          state.correctiveHipPeak,
          influences[2] ?? 0,
          influences[3] ?? 0,
        ),
        pbikSolves: state.pbikSolves + 1,
        pbikIterationsMax: Math.max(state.pbikIterationsMax, result.iterations),
        pbikConverged: state.pbikConverged && result.converged,
        footSlipMm: Math.max(state.footSlipMm, slip * 1000),
        pelvisDropM: Math.max(state.pelvisDropM, dip),
        speakingTicks: state.speakingTicks + (jawOpen > 0.3 ? 1 : 0),
        jawTravel: state.jawTravel + Math.abs(jawOpen - lastJaw),
      });
      lastJaw = jawOpen;
      // GPU skinning parity from tick 135, at least 90 ticks apart, one readback in flight.
      if (!parityBusy && ticks >= 135 && ticks - parityStarted >= 90) {
        parityBusy = true;
        parityStarted = ticks;
        void probe
          .measure(renderer, ctx.scene, camera)
          .then((parity) => {
            const current = ctx.state.getState();
            ctx.state.set({
              parityRuns: current.parityRuns + 1,
              parityMaxMm: Math.max(current.parityMaxMm, parity.maxMm),
              parityCoveredPixels:
                current.parityRuns === 0
                  ? parity.coveredPixels
                  : Math.min(current.parityCoveredPixels, parity.coveredPixels),
              truncatedMm: Math.max(current.truncatedMm, parity.truncatedMm),
              extentM: Math.max(current.extentM, parity.extentM),
              finite: current.finite && parity.finite,
            });
          })
          .finally(() => {
            parityBusy = false;
          });
      }
    };
  }
}

export default defineGame<IRigState>({
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { rig: RigMotion },
  start: "rig",
});
