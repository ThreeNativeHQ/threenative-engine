import type { MeshStandardMaterial } from "three";
import { cpuMaterial, dress, p1Material } from "../render/fighters.js";
import { ATTACKS, totalFrames } from "../sim/attacks.js";
import {
  DOWN_FRAMES,
  RECOIL_FRAMES,
  SIDESTEP_ANGLE,
  SIDESTEP_FRAMES,
  STEP,
} from "../sim/constants.js";
import type { FighterId, IAttackRun, IFighter } from "../sim/types.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/** The clips `assets/mannequin-combat.glb` ships, by the state this file plays them for. */
const CLIPS = {
  crouch: "Crouch_Idle_Loop",
  down: "Jump_Land",
  guard: "Sword_Idle",
  hit: "Hit_Chest",
  hitHard: "Hit_Head",
  idle: "Idle_Loop",
  ko: "Death01",
  launched: "Jump_Loop",
  sidestep: "Roll",
  walk: "Walk_Loop",
} as const;

/** Above this ground speed the walk clip plays. */
const WALK_CLIP_SPEED = 0.3;
const TURN_RATE = 18;

/** One mannequin driven by one simulated fighter: it reads the sim and never writes to it. */
export class FighterView extends Fighter {
  readonly #skin: MeshStandardMaterial;
  #mode = "";
  #attack: IAttackRun | undefined;
  #life = 0;
  #turn = 0;

  constructor(ctx: GameCtx, model: IMannequin, id: FighterId) {
    super(ctx, model, [...new Set([...Object.values(CLIPS), ...ATTACKS.map((def) => def.clip)])]);
    this.#skin = id === "p1" ? p1Material : cpuMaterial;
    dress(this.character.root, this.#skin);
    this.loop(CLIPS.idle, 0);
  }

  /** Places the mannequin on the simulated fighter and plays the clip the fighter is really doing. */
  sync(f: IFighter, dt: number): void {
    // Feet at `f.y`: the capsule centre is 0.9 m above, plus the 1 cm the figure floats.
    this.mesh.position.set(f.x, f.y + 0.91, f.z);
    // A sidestep rolls toward the side it steps to; everything else faces the heading.
    const heading = f.mode === "sidestep" ? f.heading + f.side * SIDESTEP_ANGLE : f.heading;
    const target = Math.PI / 2 - heading;
    const delta = Math.atan2(Math.sin(target - this.#turn), Math.cos(target - this.#turn));
    this.#turn += delta * Math.min(1, dt * TURN_RATE);
    this.figure.rotation.y = this.#turn;
    this.#animate(f);
    // Hitlag freezes both fighters mid-pose (Smash ftparam.c:1514), so the rig holds too.
    this.advance(f.hitlag > 0 ? 0 : dt);
    this.#mode = f.mode;
    this.#life = f.life;
  }

  #animate(f: IFighter): void {
    const entered = f.mode !== this.#mode;
    const struck = f.life !== this.#life;
    const run = f.attack;
    if (f.mode === "attack" && run !== undefined) {
      if (run !== this.#attack) {
        this.#attack = run;
        this.play(run.def.clip, totalFrames(run.def) * STEP);
      }
      return;
    }
    this.#attack = undefined;
    switch (f.mode) {
      case "sidestep":
        if (entered) this.play(CLIPS.sidestep, SIDESTEP_FRAMES * STEP);
        return;
      case "hitstun":
        if (entered || struck)
          this.play(
            f.reaction === "heavy" ? CLIPS.hitHard : CLIPS.hit,
            Math.max(0.2, f.stun * STEP),
          );
        return;
      case "recoil":
        if (entered) this.play(CLIPS.hit, RECOIL_FRAMES * STEP);
        return;
      case "air":
        if (entered || struck) this.play(CLIPS.hitHard, 0.25);
        else this.loop(CLIPS.launched, 0.1);
        return;
      case "down":
        if (entered) this.play(CLIPS.down, DOWN_FRAMES * STEP);
        return;
      case "ko":
        if (entered) this.play(CLIPS.ko, 1.2);
        return;
      case "guard":
      case "blockstun":
        this.loop(f.prev.crouch ? CLIPS.crouch : CLIPS.guard, 0.06);
        return;
      case "crouch":
        this.loop(CLIPS.crouch, 0.08);
        return;
      default:
        break;
    }
    this.loop(Math.hypot(f.vx, f.vz) > WALK_CLIP_SPEED ? CLIPS.walk : CLIPS.idle, 0.12);
  }
}
