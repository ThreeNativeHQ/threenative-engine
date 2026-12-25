import { GroundSnap, type IGroundSnapRequest } from "@threenative/core";
import { Vector3 } from "three";
import type { Cargo } from "../entities/Cargo.js";
import { FOLLOWER_RADIUS, FOLLOWER_RUN, type Follower, GRAVITY } from "../entities/Follower.js";
import { LEADER_RADIUS, type Leader } from "../entities/Leader.js";
import { BODY_RADIUS, type Predator } from "../entities/Predator.js";
import { BASE, UNIT } from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { pushOutOfRocks } from "./field.js";

/**
 * The formation plate. Reference: pikmin `squad-plate-ellipse` (include/CPlate.h:35-37,
 * src/plugPikiKando/cPlate.cpp:288-292): 12 unit slots on a 24 unit pitch, an inner radius of
 * 2.1 slots times the square root of count over pi (1.9 slots at least), centred its own radius
 * plus a 30 unit start offset from the leader. With no squad stick the plate sits behind the
 * leader (`squad-stick-steering`), and the offset drops while the leader moves faster than 5 units/s.
 */
const SLOT = 12 * UNIT;
const PITCH = 2 * SLOT;
const START_OFFSET = 30 * UNIT;
const OFFSET_CANCEL_SPEED = 5 * UNIT;
/**
 * Lost followers. Reference: pikmin `follower-lost-and-impatience` (include/PikiMgr.h:82-84):
 * a slot farther than 600 units starts a 10 s timer; at 1000 units, or when it runs out, the
 * follower leaves the squad and stands idle where it is.
 */
export const LOST_DISTANCE = 600 * UNIT;
export const BREAK_DISTANCE = 1000 * UNIT;
const LOST_TIMEOUT = 10;
/**
 * Picking the next throw. Reference: pikmin `throw-pickup-and-hand`
 * (include/NaviMgr.h:45, src/plugPikiKando/naviState.cpp:1913-1943, pikiState.cpp:1695):
 * the nearest squad member within 80 units goes to the hand at once, one in front of or beside the
 * leader counts 10 units farther, a farther one runs to the hand (twice as fast past two grab
 * ranges) and the wait is cancelled after 3 s.
 */
export const GRAB_RANGE = 80 * UNIT;
const FRONT_PENALTY = 10 * UNIT;
const HAND_TIMEOUT = 3;
/**
 * The throw arc. Reference: pikmin `throw-arc-to-cursor` (include/NaviMgr.h:38-44,
 * src/plugPikiKando/navi.cpp:2534): released 10 units above the leader's feet on a nominal 1 s
 * flight to the cursor; the apex height blends from 80 to 100 units over three charge levels, one
 * per 2.5/3 s of holding. The leader's own velocity is added, so a running throw carries momentum.
 */
const FLIGHT_TIME = 1;
const RELEASE_HEIGHT = 10 * UNIT;
const HEIGHT_LOW = 80 * UNIT;
const HEIGHT_HIGH = 100 * UNIT;
const CHARGE_MAX = 2.5;
const CHARGE_LEVELS = 3;
/** Free followers take a job within 100 units (pikmin `idle-follower-target-scan`). */
const JOB_SCAN = 100 * UNIT;
/** A thrown follower that lands this close to a load's rim or the predator's body takes it on. */
const LANDING_REACH = 0.35;
/** Damage per strike: the red attack power (include/PikiMgr.h:57), one strike per punch clip. */
const ATTACK_POWER = 15;
/** Where in the punch clip the fist lands, as a share of the clip (read off `Punch_Jab` by this kit). */
const HIT_FRAME = 0.5;
/** Where a held follower dangles: beside the leader's right hand, metres. */
const HAND_SIDE = 0.4;
const HAND_FORWARD = 0.2;

interface ISlot {
  readonly x: number;
  readonly z: number;
}

/** Slot layouts by squad size, built once each: grid points inside the plate, nearest first. */
const PLATES = new Map<number, { readonly slots: readonly ISlot[]; readonly radius: number }>();

function plate(count: number): { readonly slots: readonly ISlot[]; readonly radius: number } {
  const cached = PLATES.get(count);
  if (cached !== undefined) return cached;
  const radius = Math.max(2.1 * SLOT * Math.sqrt(count / Math.PI), 1.9 * SLOT);
  let reach = radius;
  let slots: ISlot[] = [];
  // Grow the search circle until it holds the whole squad; the plate radius stays the card's.
  while (slots.length < count) {
    slots = [];
    const cells = Math.ceil(reach / PITCH);
    for (let row = -cells; row <= cells; row += 1)
      for (let column = -cells; column <= cells; column += 1) {
        // Odd rows shift half a pitch: a staggered crowd, not a parade square.
        const x = (column + (row % 2 === 0 ? 0 : 0.5)) * PITCH;
        const z = row * PITCH;
        if (Math.hypot(x, z) <= reach) slots.push({ x, z });
      }
    reach += SLOT;
  }
  slots.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const result = { radius, slots: slots.slice(0, count) };
  PLATES.set(count, result);
  return result;
}

/** Every follower and the rules that move them: formation, whistle, throw, jobs and losses. */
export class Squad {
  /** Join order: the plate gives slots in this order. */
  readonly #order: Follower[] = [];
  readonly #hand = new Vector3();
  readonly #launch = new Vector3();
  readonly #scratch = new Vector3();
  readonly #point = { x: 0, z: 0 };
  #charge = 0;
  thrown = 0;
  /** Throws asked for with nobody in reach. */
  emptyThrows = 0;
  /** Followers that fell out of the squad by distance. */
  strayed = 0;
  /** How far the last thrown follower landed from the cursor it was thrown at, metres; -1 before. */
  landingError = -1;
  readonly #aimed = { x: 0, z: 0 };

  constructor(
    readonly followers: readonly Follower[],
    /** What a delivery grows at the base; the scene owns the pool. */
    readonly onDelivered: (cargo: Cargo) => void,
  ) {}

  get members(): readonly Follower[] {
    return this.#order;
  }

  /** The farthest any settled-or-running squad member is from its slot, metres. */
  get spread(): number {
    let spread = 0;
    for (const follower of this.#order)
      if (follower.state === "follow") spread = Math.max(spread, follower.slotDistance);
    return spread;
  }

  get held(): Follower | undefined {
    return this.#order.find((follower) => follower.state === "held");
  }

  join(follower: Follower, cargos: readonly Cargo[]): void {
    if (follower.inSquad || !follower.alive) return;
    this.#leaveJob(follower, cargos);
    follower.state = "follow";
    follower.lostTimer = 0;
    this.#order.push(follower);
  }

  leave(follower: Follower, cargos?: readonly Cargo[]): void {
    if (cargos !== undefined) this.#leaveJob(follower, cargos);
    const index = this.#order.indexOf(follower);
    if (index >= 0) this.#order.splice(index, 1);
    follower.slot = -1;
  }

  /** Put every squad member on its slot at once (playtest stations and the dawn line-up). */
  snap(leader: Leader): void {
    this.#layOut(leader);
    for (const follower of this.#order) {
      follower.mesh.position.set(follower.target.x, 0, follower.target.z);
      follower.velocity.set(0, 0, 0);
    }
  }

  update(
    dt: number,
    leader: Leader,
    throwPressed: boolean,
    throwJustPressed: boolean,
    cargos: readonly Cargo[],
    predator: Predator,
  ): void {
    // The whistle recruits every update while it is calling: idle followers, crews and clingers.
    if (leader.whistle === "calling") {
      for (const follower of this.followers) {
        if (follower.inSquad || !follower.alive || follower.state === "thrown") continue;
        const dx = follower.mesh.position.x - leader.cursor.x;
        const dz = follower.mesh.position.z - leader.cursor.z;
        if (Math.hypot(dx, dz) > leader.whistleRadius) continue;
        this.join(follower, cargos);
        follower.mesh.position.y = 0;
        emitPlaytestEvent({ entity: `follower.${follower.id}`, name: "recruited" });
      }
    }
    this.#updateThrow(dt, leader, throwPressed, throwJustPressed);
    this.#layOut(leader);

    for (const cargo of cargos) cargo.holders = 0;
    for (const follower of this.followers) {
      switch (follower.state) {
        case "follow":
          this.#follow(dt, follower);
          break;
        case "toHand":
          this.#toHand(dt, follower);
          break;
        case "held":
          follower.mesh.position.copy(this.#hand);
          follower.face(leader.cursor.x, leader.cursor.z);
          break;
        case "thrown":
          if (follower.fly(dt)) this.#land(follower, cargos, predator);
          break;
        case "idle":
          follower.halt(dt);
          this.#scanForJob(follower, cargos, predator);
          break;
        case "carry":
          this.#carry(dt, follower, cargos);
          break;
        case "attack":
          this.#attack(dt, follower, predator);
          break;
        case "knocked":
          follower.halt(dt);
          follower.timer -= dt;
          if (follower.timer <= 0) follower.free();
          break;
        default:
          break;
      }
    }
    this.#separate(leader);
    for (const cargo of cargos) if (cargo.update(dt)) this.#deliver(cargo);
    this.animate(dt, cargos);
  }

  /** Pose every follower, then ground the whole crowd in one batch. */
  animate(dt: number, cargos: readonly Cargo[] = []): void {
    const grounded: IGroundSnapRequest[] = [];
    for (const follower of this.followers) {
      const load =
        follower.state === "carry" ? cargos.find((cargo) => cargo.id === follower.job) : undefined;
      follower.animate(dt, load?.state === "moving", grounded);
    }
    GroundSnap.applyAll(grounded);
  }

  /** Shake every clinger off the predator. */
  shakeOff(predator: Predator): void {
    for (const follower of this.followers) {
      if (follower.state !== "attack" || follower.mesh.position.y <= 0) continue;
      const away = predator.knockback(follower.mesh.position.x, follower.mesh.position.z);
      follower.knock(away.x, away.z);
      emitPlaytestEvent({ entity: `follower.${follower.id}`, name: "shaken-off" });
    }
  }

  /** Sunset: the squad is kept, idle followers near the base are saved, everyone else is left behind. */
  sunset(): { saved: number; stranded: number } {
    let saved = 0;
    let stranded = 0;
    for (const follower of this.followers) {
      if (!follower.alive) continue;
      const nearBase =
        Math.hypot(follower.mesh.position.x - BASE.x, follower.mesh.position.z - BASE.z) <=
        BASE.safeRange;
      if (follower.inSquad || (follower.state === "idle" && nearBase)) saved += 1;
      else {
        this.leave(follower);
        follower.remove("stranded");
        stranded += 1;
      }
    }
    return { saved, stranded };
  }

  #layOut(leader: Leader): void {
    const seekers = this.#order.filter((follower) => follower.state === "follow");
    if (seekers.length === 0) return;
    const { radius, slots } = plate(seekers.length);
    const yaw = leader.figure.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const offset = leader.speed > OFFSET_CANCEL_SPEED ? 0 : START_OFFSET;
    // The plate centre sits behind the leader; slot x runs to the leader's right, z backwards.
    const cx = leader.mesh.position.x - fx * (radius + offset);
    const cz = leader.mesh.position.z - fz * (radius + offset);
    seekers.forEach((follower, index) => {
      const slot = slots[index] ?? { x: 0, z: 0 };
      follower.slot = index;
      follower.target.set(cx + -fz * slot.x - fx * slot.z, 0, cz + fx * slot.x - fz * slot.z);
    });
  }

  #follow(dt: number, follower: Follower): void {
    const distance = follower.seek(dt, FOLLOWER_RUN);
    follower.slotDistance = distance;
    if (distance <= LOST_DISTANCE) {
      follower.lostTimer = 0;
      return;
    }
    follower.lostTimer += dt;
    if (distance > BREAK_DISTANCE || follower.lostTimer > LOST_TIMEOUT) {
      this.leave(follower);
      follower.free();
      this.strayed += 1;
      emitPlaytestEvent({ entity: `follower.${follower.id}`, name: "strayed" });
    }
  }

  #updateThrow(dt: number, leader: Leader, pressed: boolean, justPressed: boolean): void {
    const yaw = leader.figure.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // The hand: beside the leader's right side, low, so a held follower dangles by the hand.
    this.#hand.set(
      leader.mesh.position.x - fz * HAND_SIDE + fx * HAND_FORWARD,
      RELEASE_HEIGHT,
      leader.mesh.position.z + fx * HAND_SIDE + fz * HAND_FORWARD,
    );
    const busy = this.#order.some(
      (follower) => follower.state === "held" || follower.state === "toHand",
    );
    if (justPressed && !busy) {
      const pick = this.#pick(leader, fx, fz);
      if (pick === undefined) {
        this.emptyThrows += 1;
        emitPlaytestEvent({ entity: "leader", name: "throw-empty" });
      } else {
        const distance = Math.hypot(
          pick.mesh.position.x - this.#hand.x,
          pick.mesh.position.z - this.#hand.z,
        );
        pick.state = distance <= GRAB_RANGE ? "held" : "toHand";
        pick.handTime = 0;
        this.#charge = 0;
      }
    }
    const held = this.held;
    if (held === undefined) return;
    if (pressed) {
      this.#charge = Math.min(CHARGE_MAX, this.#charge + dt);
      return;
    }
    this.#release(held, leader);
  }

  #pick(leader: Leader, fx: number, fz: number): Follower | undefined {
    let best: Follower | undefined;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const follower of this.#order) {
      if (follower.state !== "follow") continue;
      const dx = follower.mesh.position.x - leader.mesh.position.x;
      const dz = follower.mesh.position.z - leader.mesh.position.z;
      // Followers behind the leader are preferred: in front or beside counts 10 units farther.
      const score = Math.hypot(dx, dz) + (dx * fx + dz * fz >= 0 ? FRONT_PENALTY : 0);
      if (score < bestScore) {
        best = follower;
        bestScore = score;
      }
    }
    return best;
  }

  #toHand(dt: number, follower: Follower): void {
    follower.target.copy(this.#hand);
    const distance = Math.hypot(
      follower.mesh.position.x - this.#hand.x,
      follower.mesh.position.z - this.#hand.z,
    );
    follower.seek(dt, FOLLOWER_RUN * (distance > 2 * GRAB_RANGE ? 2 : 1));
    follower.handTime += dt;
    if (distance <= GRAB_RANGE) {
      follower.state = "held";
      this.#charge = 0;
    } else if (follower.handTime > HAND_TIMEOUT) follower.state = "follow";
  }

  #release(held: Follower, leader: Leader): void {
    const level = Math.min(CHARGE_LEVELS, Math.floor(this.#charge / (CHARGE_MAX / CHARGE_LEVELS)));
    const height = HEIGHT_LOW + (HEIGHT_HIGH - HEIGHT_LOW) * (level / CHARGE_LEVELS);
    const half = FLIGHT_TIME / 2;
    // Horizontal speed covers the gap in the nominal flight time; vertical speed is the card's
    // `g * T/2 / 2 + h / (T/2)`, which peaks near `h` and lands a little past the cursor.
    this.#launch.set(
      (leader.cursor.x - this.#hand.x) / FLIGHT_TIME + leader.body.velocity.x,
      0.5 * GRAVITY * half + height / half,
      (leader.cursor.z - this.#hand.z) / FLIGHT_TIME + leader.body.velocity.z,
    );
    this.#aimed.x = leader.cursor.x;
    this.#aimed.z = leader.cursor.z;
    this.leave(held);
    held.launch(this.#hand, this.#launch);
    leader.throwPose();
    this.thrown += 1;
    emitPlaytestEvent({ entity: `follower.${held.id}`, level, name: "thrown" });
  }

  #land(follower: Follower, cargos: readonly Cargo[], predator: Predator): void {
    const at = follower.mesh.position;
    emitPlaytestEvent({
      entity: `follower.${follower.id}`,
      name: "landed",
      x: round(at.x),
      z: round(at.z),
    });
    this.landingError = Math.hypot(at.x - this.#aimed.x, at.z - this.#aimed.z);
    follower.free();
    if (
      predator.alive &&
      Math.hypot(at.x - predator.position.x, at.z - predator.position.z) <=
        BODY_RADIUS + LANDING_REACH
    ) {
      // Landing on the body is the hop: it clings this tick, never standing where the mouth reaches.
      this.#startAttack(follower);
      this.#attack(0, follower, predator);
      return;
    }
    for (const cargo of cargos) {
      if (!cargo.open) continue;
      const reach = Math.hypot(at.x - cargo.root.position.x, at.z - cargo.root.position.z);
      if (reach <= cargo.spec.radius + LANDING_REACH + FOLLOWER_RADIUS) {
        this.#startCarry(follower, cargo);
        return;
      }
    }
    follower.play("land", { fade: 0.05, hold: 0.25 });
  }

  #scanForJob(follower: Follower, cargos: readonly Cargo[], predator: Predator): void {
    const at = follower.mesh.position;
    if (
      predator.alive &&
      Math.hypot(at.x - predator.position.x, at.z - predator.position.z) <= BODY_RADIUS + JOB_SCAN
    ) {
      this.#startAttack(follower);
      return;
    }
    for (const cargo of cargos) {
      if (!cargo.open) continue;
      if (
        Math.hypot(at.x - cargo.root.position.x, at.z - cargo.root.position.z) >
        cargo.spec.radius + JOB_SCAN
      )
        continue;
      this.#startCarry(follower, cargo);
      return;
    }
  }

  #startCarry(follower: Follower, cargo: Cargo): void {
    follower.state = "carry";
    follower.job = cargo.id;
    cargo.crew.push(follower.id);
    emitPlaytestEvent({ entity: `follower.${follower.id}`, name: "carry", cargo: cargo.id });
  }

  #startAttack(follower: Follower): void {
    follower.state = "attack";
    follower.job = "predator";
    follower.timer = 0;
  }

  #carry(dt: number, follower: Follower, cargos: readonly Cargo[]): void {
    const cargo = cargos.find((load) => load.id === follower.job);
    if (cargo === undefined || cargo.state === "delivered") {
      follower.free();
      return;
    }
    cargo.carryPoint(cargo.crew.indexOf(follower.id), this.#point);
    follower.target.set(this.#point.x, 0, this.#point.z);
    const distance = Math.hypot(
      this.#point.x - follower.mesh.position.x,
      this.#point.z - follower.mesh.position.z,
    );
    if (distance > 0.12) {
      follower.seek(dt, FOLLOWER_RUN);
      return;
    }
    // Holding: ride the rim of the load and face it.
    follower.mesh.position.set(this.#point.x, 0, this.#point.z);
    follower.velocity.set(0, 0, 0);
    follower.face(cargo.root.position.x, cargo.root.position.z);
    cargo.holders += 1;
  }

  #attack(dt: number, follower: Follower, predator: Predator): void {
    if (!predator.alive) {
      follower.free();
      return;
    }
    const at = follower.mesh.position;
    const angle = Math.atan2(at.x - predator.position.x, at.z - predator.position.z);
    const onBody = at.y > 0;
    if (!onBody) {
      // Close in on foot, then hop on.
      follower.target.set(predator.position.x, 0, predator.position.z);
      const distance = follower.seek(dt, FOLLOWER_RUN);
      if (distance > BODY_RADIUS + FOLLOWER_RADIUS) return;
    }
    predator.clingPoint(angle, this.#scratch);
    at.copy(this.#scratch);
    follower.velocity.set(0, 0, 0);
    follower.face(predator.position.x, predator.position.z);
    // One strike per punch, on its hit frame: the hit rate follows the clip, as the card says.
    const clip = follower.clipLength("attack") || 0.5;
    if (!follower.busy) follower.play("attack", { fade: 0.05, hold: clip });
    if (!onBody) {
      follower.timer = clip * HIT_FRAME;
      return;
    }
    follower.timer -= dt;
    if (follower.timer > 0) return;
    follower.timer = clip;
    const clingers = this.followers.filter(
      (other) => other.state === "attack" && other.mesh.position.y > 0,
    ).length;
    emitPlaytestEvent({ entity: `follower.${follower.id}`, name: "strike" });
    if (predator.hit(ATTACK_POWER, clingers)) this.shakeOff(predator);
  }

  #leaveJob(follower: Follower, cargos: readonly Cargo[]): void {
    if (follower.state !== "carry") return;
    const cargo = cargos.find((load) => load.id === follower.job);
    if (cargo === undefined) return;
    const index = cargo.crew.indexOf(follower.id);
    if (index >= 0) cargo.crew.splice(index, 1);
  }

  #deliver(cargo: Cargo): void {
    for (const follower of this.followers)
      if (follower.state === "carry" && follower.job === cargo.id) follower.free();
    emitPlaytestEvent({ entity: `cargo.${cargo.id}`, name: "delivered" });
    this.onDelivered(cargo);
  }

  /** Followers on the ground keep a body's width apart, out of the leader's body and out of the rocks. */
  #separate(leader: Leader): void {
    const ground = this.followers.filter(
      (follower) =>
        follower.state === "follow" ||
        follower.state === "idle" ||
        follower.state === "toHand" ||
        follower.state === "knocked" ||
        (follower.state === "attack" && follower.mesh.position.y <= 0),
    );
    const gap = FOLLOWER_RADIUS * 2;
    for (let a = 0; a < ground.length; a += 1) {
      const first = ground[a]?.mesh.position;
      if (first === undefined) continue;
      for (let b = a + 1; b < ground.length; b += 1) {
        const second = ground[b]?.mesh.position;
        if (second === undefined) continue;
        const dx = second.x - first.x;
        const dz = second.z - first.z;
        const distance = Math.hypot(dx, dz);
        if (distance >= gap || distance < 1e-6) continue;
        const push = (gap - distance) / 2 / distance;
        first.x -= dx * push;
        first.z -= dz * push;
        second.x += dx * push;
        second.z += dz * push;
      }
    }
    const clear = LEADER_RADIUS + FOLLOWER_RADIUS;
    for (const follower of ground) {
      const at = follower.mesh.position;
      const dx = at.x - leader.mesh.position.x;
      const dz = at.z - leader.mesh.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance < clear && distance > 1e-6) {
        at.x = leader.mesh.position.x + (dx / distance) * clear;
        at.z = leader.mesh.position.z + (dz / distance) * clear;
      }
      pushOutOfRocks(at, FOLLOWER_RADIUS);
    }
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
