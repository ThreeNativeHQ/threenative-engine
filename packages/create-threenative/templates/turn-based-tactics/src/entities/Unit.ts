import { MathUtils, type Mesh, type Object3D } from "three";
import { cellX, cellZ } from "../level.js";
import {
  RIFLE_HOLD,
  createRifle,
  createViewCone,
  dress,
  hostileMaterial,
  squadMaterial,
} from "../render/props.js";
import type { IUnit } from "../tactics/sim.js";
import { yawOf } from "../tactics/vision.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/**
 * The clips `assets/mannequin-combat.glb` ships, by the rule state they play under.
 * Standing and crouched units each have a walk; a crouched unit idles in the unarmed crouch loop.
 */
const CLIPS = {
  crouchIdle: "Crouch_Idle_Loop",
  crouchWalk: "Rifle_Crouch_Walk",
  death: "Death01",
  hit: "Rifle_Hit",
  idle: "Rifle_Idle",
  shoot: "Rifle_Shoot",
  walk: "Rifle_Walk",
} as const;

const HALF_HEIGHT = 0.6;
const RADIUS = 0.3;
/** Kit tuning (no card): walking speed between cells, metres per second. */
const WALK_SPEED = 3.4;
/** Kit tuning (no card): how fast a unit swings to a new facing, per second. */
const TURN_RATE = 10;

/**
 * One soldier: the combat mannequin on a cell. The rules (`IUnit`) own where it is, how many time
 * units it has and whether it lives; this body only plays them back — it walks to the cell the
 * rules moved it to, faces the way the rules turned it, and plays the clip the state calls for.
 */
export class Unit extends Fighter {
  readonly tags: string[];
  readonly #rifle: Object3D;
  readonly #fan: Mesh;
  #heldClip = "";
  #dead = false;
  /** True while the rules say the squad sees this unit. Squad units are always shown. */
  shown = true;

  constructor(
    ctx: GameCtx,
    model: IMannequin,
    readonly rule: IUnit,
  ) {
    const rifle = createRifle();
    super(ctx, model, CLIPS, { halfExtent: HALF_HEIGHT + RADIUS, weapon: rifle });
    this.#rifle = rifle;
    this.tags = [rule.team, "unit"];
    dress(this.character.root, rule.team === "squad" ? squadMaterial : hostileMaterial);
    this.mesh.position.set(cellX(rule.col), HALF_HEIGHT + RADIUS, cellZ(rule.row));
    this.figure.rotation.y = yawOf(rule.dir);
    // The 120 degree forward cone the rules test against, drawn on the floor under the unit.
    this.#fan = createViewCone(7, Math.PI / 3, rule.team === "squad" ? 0x6aa0ff : 0xd0532a);
    this.#fan.visible = false;
    this.#fan.position.y = 0.04 - (HALF_HEIGHT + RADIUS) - this.figure.position.y;
    this.figure.add(this.#fan);
  }

  /** Show the facing fan: on for the selected unit. */
  set fan(visible: boolean) {
    this.#fan.visible = visible && this.rule.alive;
  }

  /** The clip the rig is playing right now. */
  get clip(): string {
    return this.character.current ?? "";
  }

  /** Cell centre the rules say this unit stands on. */
  get targetX(): number {
    return cellX(this.rule.col);
  }
  get targetZ(): number {
    return cellZ(this.rule.row);
  }

  /** True once the body stands on its rule cell. */
  get arrived(): boolean {
    return (
      Math.hypot(this.targetX - this.mesh.position.x, this.targetZ - this.mesh.position.z) < 0.02
    );
  }

  /** Teleport the body to the rule cell: a playtest station or a restart. */
  snap(): void {
    this.mesh.position.set(this.targetX, HALF_HEIGHT + RADIUS, this.targetZ);
    this.figure.rotation.y = yawOf(this.rule.dir);
  }

  /** Flinch under a hit that did not kill. */
  flinch(): void {
    if (this.rule.alive) this.play("hit", { fade: 0.05, hold: 0.45 });
  }

  /** The shot animation: face the target and fire. */
  fireAt(x: number, z: number): void {
    this.figure.rotation.y = Math.atan2(x - this.mesh.position.x, z - this.mesh.position.z);
    this.play("shoot", { fade: 0.05, hold: 0.6 });
  }

  update(dt: number): void {
    const rule = this.rule;
    this.walkAction = rule.stance === "crouch" ? "crouchWalk" : "walk";
    this.idleAction = rule.stance === "crouch" ? "crouchIdle" : "idle";
    if (!rule.alive) {
      if (!this.#dead) {
        this.#dead = true;
        this.play("death", { fade: 0.1 });
      }
      this.animateStill(dt);
      this.#fan.visible = false;
      return;
    }
    this.#dead = false;
    const dx = this.targetX - this.mesh.position.x;
    const dz = this.targetZ - this.mesh.position.z;
    const distance = Math.hypot(dx, dz);
    const travel = Math.min(distance, WALK_SPEED * dt);
    let heading: number | undefined;
    if (distance > 1e-6) {
      this.mesh.position.x += (dx / distance) * travel;
      this.mesh.position.z += (dz / distance) * travel;
      heading = Math.atan2(dx, dz);
    } else {
      // Standing still: swing toward the facing the rules hold.
      const turn = MathUtils.euclideanModulo(
        yawOf(rule.dir) - this.figure.rotation.y + Math.PI,
        Math.PI * 2,
      );
      this.figure.rotation.y += (turn - Math.PI) * Math.min(1, dt * TURN_RATE);
    }
    this.animateRig(dt, heading, dt > 0 ? travel / dt : 0);
    this.mesh.visible = this.shown;
    const clip = this.clip;
    if (clip !== this.#heldClip) {
      this.#heldClip = clip;
      const hold = RIFLE_HOLD[clip];
      if (hold !== undefined)
        this.#rifle.rotation.set(
          MathUtils.degToRad(hold[0]),
          MathUtils.degToRad(hold[1]),
          MathUtils.degToRad(hold[2]),
        );
    }
  }

  /** What the playtest bridge reads: the rule state and the clip, beside the transform. */
  debug(): Record<string, unknown> {
    const { rule } = this;
    return {
      action: this.action,
      alive: rule.alive ? 1 : 0,
      clip: this.clip,
      col: rule.col,
      hp: rule.hp,
      reaction: rule.reaction ? 1 : 0,
      row: rule.row,
      stance: rule.stance,
      tu: rule.tu,
      visible: this.shown ? 1 : 0,
      yaw: Math.round(this.figure.rotation.y * 1000) / 1000,
    };
  }
}
