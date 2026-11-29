import { CharacterBody3D, CollisionShape3D } from "@threenative/physics";
import { Group, MathUtils, Vector3 } from "three";
import { type ICreatureRig, createWarden } from "../render/creatures.js";
import { type GameCtx, type Hero, LAYER } from "./Hero.js";
import type { ITarget } from "./LockOn.js";

const CAPSULE = { halfHeight: 0.55, radius: 0.75 } as const;
const FOOT_OFFSET = CAPSULE.halfHeight + CAPSULE.radius;

/** The vector from the Warden to the hero: `update` runs every frame, so it uses one instance. */
const toHero = new Vector3();

/** The Warden's numbers, in metres and seconds. Kit design values. */
export const WARDEN_FEEL = {
  health: 3,
  /** It wakes when the hero is this close. */
  wakeRange: 13,
  /** Rearing back before the charge: the tell. */
  windup: 1.1,
  chargeSpeed: 8,
  /** The longest charge, in case it never meets a wall. */
  chargeTime: 3,
  /** Dazed after it meets a wall: the only time a cut lands. */
  stunTime: 3,
  recover: 0.8,
  /** A charge that meets the hero costs a full heart unless the shield takes it, and ends there. */
  hitHalves: 2,
  /** Then it backs off this fast through its recovery, so it never pins her to a wall. */
  recoil: 3,
} as const;

export type WardenState = "dormant" | "windup" | "charge" | "stunned" | "recover" | "dead";

/**
 * The boss. It rears, then charges in a straight line at where the hero stood. A charge that
 * meets a wall or her raised shield stuns it; one that meets the hero knocks her back, stops there and
 * backs off, so stone never runs through her or pins her. Only a stunned Warden takes damage: a cut while
 * it is standing clanks off. Each cut that lands ends the stun. Three stuns, each answered with a
 * cut, defeat it.
 */
export class Warden implements ITarget {
  readonly mesh = new Group();
  readonly rig: ICreatureRig;
  readonly radius = CAPSULE.radius;
  readonly tags = ["hostile", "boss"];
  body: CharacterBody3D | undefined;
  state: WardenState = "dormant";
  health: number = WARDEN_FEEL.health;
  stuns = 0;
  clanks = 0;
  #timer = 0;
  #recoil = false;
  #flash = 0;
  #heading = new Vector3();
  #last = new Vector3();
  /** Charge steps in a row that covered under a third of what they asked for. */
  #blocked = 0;

  constructor(
    readonly id: string,
    at: Vector3,
  ) {
    this.rig = createWarden();
    this.rig.group.position.y = -FOOT_OFFSET;
    this.mesh.add(this.rig.group);
    this.mesh.position.set(at.x, at.y + FOOT_OFFSET, at.z);
  }

  get alive(): boolean {
    return this.state !== "dead";
  }

  get bodyId(): number | undefined {
    return this.body?.body.id;
  }

  spawn(ctx: GameCtx): void {
    ctx.add(this.mesh);
    this.body = new CharacterBody3D({
      collisionLayer: LAYER.foe,
      collisionMask: LAYER.world | LAYER.foe,
      entity: this.id,
      gravity: -20,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(CAPSULE.halfHeight, CAPSULE.radius),
    });
  }

  hurt(damage: number): boolean {
    if (!this.alive) return false;
    if (this.state !== "stunned") {
      this.clanks += 1;
      this.#flash = 0.1;
      return false;
    }
    this.health -= damage;
    this.#flash = 0.3;
    this.#set(this.health <= 0 ? "dead" : "recover");
    return true;
  }

  update(dt: number, hero: Hero): void {
    const body = this.body;
    if (body === undefined) return;
    const feel = WARDEN_FEEL;
    this.#timer += dt;
    this.#flash = Math.max(0, this.#flash - dt);
    const to = toHero.subVectors(hero.mesh.position, this.mesh.position).setY(0);
    let speed = 0;
    switch (this.state) {
      case "dormant":
        if (hero.alive && to.length() < feel.wakeRange) this.#set("windup");
        break;
      case "windup":
        this.#face(Math.atan2(to.x, to.z), dt * 0.6);
        if (this.#timer >= feel.windup) {
          this.#heading.copy(to).normalize();
          this.#face(Math.atan2(to.x, to.z), 1);
          this.#last.copy(this.mesh.position);
          this.#blocked = 0;
          this.#set("charge");
        }
        break;
      case "charge": {
        speed = feel.chargeSpeed;
        // Met a wall: it covered under a third of what it asked for in two steps running. A wall
        // stops every step; a lone short step is the character controller catching a floor
        // triangle's edge, and the charge goes on.
        const moved = this.#last.distanceTo(this.mesh.position);
        this.#last.copy(this.mesh.position);
        this.#blocked = moved < feel.chargeSpeed * dt * 0.3 ? this.#blocked + 1 : 0;
        if (this.#timer > 0.15 && this.#blocked >= 2) {
          this.stuns += 1;
          this.#set("stunned");
          speed = 0;
        } else if (this.#timer >= feel.chargeTime) this.#set("recover");
        const met =
          to.length() < this.radius + 0.6 && hero.takeHit(feel.hitHalves, this.mesh.position);
        if (met === "blocked") {
          // Stone meeting the raised shield dazes it, as a wall does.
          this.stuns += 1;
          this.#set("stunned");
        } else if (met === "hit") {
          this.#set("recover");
          this.#recoil = true;
          speed = 0;
        }
        break;
      }
      case "stunned":
        if (this.#timer >= feel.stunTime) this.#set("recover");
        break;
      case "recover":
        if (this.#recoil) speed = -feel.recoil;
        if (this.#timer >= feel.recover) {
          this.#recoil = false;
          this.#set(hero.alive ? "windup" : "dormant");
        }
        break;
      case "dead":
        if (this.#timer > 1.4) {
          body.dispose();
          this.body = undefined;
          this.mesh.visible = false;
        }
        break;
    }
    body.velocity.x = this.#heading.x * speed;
    body.velocity.z = this.#heading.z * speed;
    body.moveAndSlide(dt);
    this.rig.update(
      dt,
      this.state,
      Math.min(1, this.#timer / (this.state === "windup" ? feel.windup : 1.4)),
      this.#flash,
    );
  }

  debug(): Record<string, unknown> {
    return {
      clanks: this.clanks,
      health: this.health,
      position: this.mesh.position.toArray(),
      state: this.state,
      stuns: this.stuns,
    };
  }

  dispose(): void {
    this.body?.dispose();
    this.mesh.removeFromParent();
  }

  #set(state: WardenState): void {
    this.state = state;
    this.#timer = 0;
  }

  #face(yaw: number, amount: number): void {
    const gap =
      MathUtils.euclideanModulo(yaw - this.rig.group.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
    this.rig.group.rotation.y += gap * Math.min(1, amount * 8);
  }
}
