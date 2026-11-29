// The launch pad: capture, pull to the centre, wind up, fly a parabola, rest.
//
// Reference: super-mario-galaxy `launch-star-capture-shoot` (SpinDriver.cpp) and
// `launch-star-flight-path` (SpinDriverShootPath.cpp). A spin inside the sensor captures at once;
// a damped spring pulls the body to the centre; a wind-up dips it and fires; the flight follows a
// parabola by normalised time and hands its last displacement back as the release speed.
import { Vector3 } from "three";
import { type ILaunchPad, type IPlanetoid, TICK, UNIT } from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import type { Hero } from "./Hero.js";

/** Capture sensor radius: 300 units (SpinDriver.cpp:169). */
export const CAPTURE_RADIUS = 300 * UNIT;
/** The pad re-arms once the player is 350 units away (SpinDriver.cpp:42). */
const REARM_DISTANCE = 350 * UNIT;
/** Spring pull: direction times 1.5 times distance over 120 units, then times 0.8 each update (SpinDriver.cpp:737-738). */
const PULL_GAIN = 1.5;
const PULL_SPAN = 120 * UNIT;
const PULL_DAMPING = 0.8;
/** The pull ends within 15 units of the centre (SpinDriver.cpp:366), or after 40 updates. */
const PULL_DONE = 15 * UNIT;
const PULL_LIMIT = 40 * TICK;
/** Wind-up: 20 updates, a 200-unit dip below the centre on a fourth-power curve (SpinDriver.cpp:380). */
export const WIND_UP = 20 * TICK;
const WIND_UP_DIP = 200 * UNIT;
/** Rest after a shot: 60 updates (SpinDriver.cpp:414). */
export const PAD_COOLDOWN = 60 * TICK;
/** How high above the surface the pad floats, so the wind-up dip stays above the ground. */
export const PAD_HEIGHT = 2.4;

export type PadState = "ready" | "pull" | "windUp" | "flight" | "cooldown";

const _toward = new Vector3();
const _previous = new Vector3();
const _release = new Vector3();

export class LaunchPad {
  readonly centre = new Vector3();
  readonly up = new Vector3();
  readonly #from = new Vector3();
  readonly #control = new Vector3();
  readonly #to = new Vector3();
  readonly #targetUp = new Vector3();
  readonly #pull = new Vector3();
  state: PadState = "ready";
  /** Seconds in the current state. */
  time = 0;
  shots = 0;
  #armed = true;

  constructor(
    readonly spec: ILaunchPad,
    planetoid: IPlanetoid,
    planetoidCentre: Vector3,
    target: IPlanetoid,
    targetCentre: Vector3,
  ) {
    this.up.set(...spec.up).normalize();
    this.centre.copy(planetoidCentre).addScaledVector(this.up, planetoid.radius + PAD_HEIGHT);
    this.#targetUp.set(...spec.targetUp).normalize();
    this.#to.copy(targetCentre).addScaledVector(this.#targetUp, target.radius + 0.05);
  }

  get id(): string {
    return this.spec.id;
  }

  /** True while the pad holds the hero. */
  get holding(): boolean {
    return this.state === "pull" || this.state === "windUp" || this.state === "flight";
  }

  /** A spin pressed this tick: capture when ready, armed and in reach. Returns true on a capture. */
  tryCapture(hero: Hero): boolean {
    if (this.state !== "ready" || !this.#armed) return false;
    if (hero.mesh.position.distanceTo(this.centre) > CAPTURE_RADIUS) return false;
    this.state = "pull";
    this.time = 0;
    this.#armed = false;
    this.#pull.set(0, 0, 0);
    hero.setLaunched(true);
    emitPlaytestEvent({ entity: this.id, name: "captured" });
    return true;
  }

  update(dt: number, hero: Hero): void {
    this.time += dt;
    const steps = dt / TICK;
    if (this.state === "ready") {
      if (!this.#armed && hero.mesh.position.distanceTo(this.centre) > REARM_DISTANCE)
        this.#armed = true;
      return;
    }
    if (this.state === "cooldown") {
      if (this.time >= PAD_COOLDOWN) {
        this.state = "ready";
        this.time = 0;
      }
      return;
    }
    const body = hero.mesh.position;
    if (this.state === "pull") {
      // In metres per second: units per update times UNIT / TICK.
      _toward.subVectors(this.centre, body);
      const distance = _toward.length();
      if (distance > 1e-6) _toward.divideScalar(distance);
      this.#pull.addScaledVector(
        _toward,
        (PULL_GAIN * (distance / PULL_SPAN) * UNIT * steps) / TICK,
      );
      this.#pull.multiplyScalar(PULL_DAMPING ** steps);
      body.addScaledVector(this.#pull, dt);
      hero.flyPose(dt, hero.facing, this.up, false);
      if (body.distanceTo(this.centre) <= PULL_DONE || this.time >= PULL_LIMIT) {
        body.copy(this.centre);
        this.state = "windUp";
        this.time = 0;
      }
      return;
    }
    if (this.state === "windUp") {
      // Down and back up on a fourth-power curve: deepest at the middle of the wind-up.
      const t = Math.min(1, this.time / WIND_UP);
      const dip = 1 - (2 * t - 1) ** 4;
      body.copy(this.centre).addScaledVector(this.up, -WIND_UP_DIP * dip);
      hero.flyPose(dt, hero.facing, this.up, false);
      if (t >= 1) {
        this.state = "flight";
        this.time = 0;
        this.shots += 1;
        this.#from.copy(this.centre);
        // A parabola through an apex: the control point sits twice the apex height over the
        // midpoint, along the mean of the two ends' up vectors.
        _toward.addVectors(this.up, this.#targetUp).normalize();
        this.#control
          .addVectors(this.#from, this.#to)
          .multiplyScalar(0.5)
          .addScaledVector(_toward, this.spec.apex * 2);
        emitPlaytestEvent({ entity: this.id, name: "launched", target: this.spec.target });
      }
      return;
    }
    // Flight: progress is time over the duration; the last displacement is the release speed.
    const t = Math.min(1, this.time / this.spec.flight);
    _previous.copy(body);
    const u = 1 - t;
    body
      .copy(this.#from)
      .multiplyScalar(u * u)
      .addScaledVector(this.#control, 2 * u * t)
      .addScaledVector(this.#to, t * t);
    _release.subVectors(body, _previous).divideScalar(Math.max(dt, 1e-6));
    _toward.copy(this.up).lerp(this.#targetUp, t).normalize();
    hero.flyPose(dt, _release, _toward, true);
    if (t >= 1) {
      this.state = "cooldown";
      this.time = 0;
      hero.setLaunched(false, _release);
      emitPlaytestEvent({ entity: this.id, name: "released" });
    }
  }
}
