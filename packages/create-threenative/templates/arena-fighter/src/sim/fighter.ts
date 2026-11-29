import { type AttackDef, HIGH, LAUNCHER, LOW, MID, totalFrames } from "./attacks.js";
import {
  ARENA_HALF,
  BUFFER_FRAMES,
  DOWN_FRAMES,
  GRAVITY,
  LIFE_MAX,
  MAX_SEPARATION,
  PUSH_FRICTION,
  SIDESTEP_ANGLE,
  SIDESTEP_FRAMES,
  SIDESTEP_SPEED,
  STEP,
  TURN_SHARE,
  WALK_ACCEL,
  WALK_SPEED,
} from "./constants.js";
import type { FighterId, IFighter, Mode, Pad, SimEvent } from "./types.js";

export interface IWorld {
  readonly emit: (event: SimEvent) => void;
}

export function createFighter(id: FighterId, x: number, z: number): IFighter {
  return {
    attack: undefined,
    buffered: undefined,
    combo: 0,
    heading: id === "p1" ? 0 : Math.PI,
    hitlag: 0,
    id,
    launch: 0,
    life: LIFE_MAX,
    mode: "free",
    prev: {
      crouch: false,
      high: false,
      launcher: false,
      low: false,
      mid: false,
      sidestep: 0,
      toward: 0,
    },
    reaction: "",
    side: 1,
    stun: 0,
    timer: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    wins: 0,
    x,
    y: 0,
    z,
  };
}

export function setMode(f: IFighter, mode: Mode): void {
  f.mode = mode;
  f.timer = 0;
}

const edge = (f: IFighter, pad: Pad, key: "high" | "mid" | "low" | "launcher"): boolean =>
  pad[key] && !f.prev[key];

/** The attack a fresh press asks for, strongest first, or undefined. */
function pressedAttack(f: IFighter, pad: Pad): AttackDef | undefined {
  if (edge(f, pad, "launcher")) return LAUNCHER;
  if (edge(f, pad, "low")) return LOW;
  if (edge(f, pad, "mid")) return MID;
  if (edge(f, pad, "high")) return HIGH;
  return undefined;
}

export const headingTo = (f: IFighter, to: IFighter): number => Math.atan2(to.z - f.z, to.x - f.x);

/** Shortest signed angle from `a` to `b`. */
export const angleDelta = (a: number, b: number): number =>
  Math.atan2(Math.sin(b - a), Math.cos(b - a));

export function startAttack(f: IFighter, def: AttackDef, opponent: IFighter): void {
  // On-entry facing: the swing aims at the opponent once, then commits (fighter.c:643).
  f.heading = headingTo(f, opponent);
  f.attack = { def, frame: 0, heading: f.heading, live: false, phase: "startup", spent: false };
  f.vx = f.vz = 0;
  setMode(f, "attack");
}

/** Modes the separation tether holds (card `separation-tether`: not falls or hit reactions). */
const TETHERED: ReadonlySet<Mode> = new Set([
  "free",
  "guard",
  "crouch",
  "attack",
  "sidestep",
  "down",
]);

/** Moves on the floor plane by the velocity, cancelled if it would stretch past the tether. */
function movePlane(f: IFighter, opponent: IFighter): void {
  const x = f.x + f.vx * STEP;
  const z = f.z + f.vz * STEP;
  const now = Math.hypot(f.x - opponent.x, f.z - opponent.z);
  const next = Math.hypot(x - opponent.x, z - opponent.z);
  // A step that ends past the limit and farther than now is cancelled; closer is always allowed (fighter.c:866).
  if (TETHERED.has(f.mode) && next > MAX_SEPARATION && next > now) return;
  f.x = Math.max(-ARENA_HALF, Math.min(ARENA_HALF, x));
  f.z = Math.max(-ARENA_HALF, Math.min(ARENA_HALF, z));
}

function slow(f: IFighter): void {
  const speed = Math.hypot(f.vx, f.vz);
  if (speed === 0) return;
  const kept = Math.max(0, speed - PUSH_FRICTION * STEP) / speed;
  f.vx *= kept;
  f.vz *= kept;
}

function walk(f: IFighter, pad: Pad, opponent: IFighter): void {
  const toward = headingTo(f, opponent);
  const target = pad.toward > 0.5 ? WALK_SPEED : 0;
  const along = f.vx * Math.cos(toward) + f.vz * Math.sin(toward);
  const next =
    target > along
      ? Math.min(target, along + WALK_ACCEL * STEP)
      : Math.max(target, along - WALK_ACCEL * STEP);
  f.vx = Math.cos(toward) * next;
  f.vz = Math.sin(toward) * next;
}

function free(f: IFighter, pad: Pad, opponent: IFighter, world: IWorld): void {
  const attack = pressedAttack(f, pad);
  if (attack !== undefined) {
    startAttack(f, attack, opponent);
    return;
  }
  if (pad.sidestep !== 0 && f.prev.sidestep === 0) {
    f.side = pad.sidestep > 0 ? 1 : -1;
    f.stun = SIDESTEP_FRAMES;
    setMode(f, "sidestep");
    world.emit({ entity: f.id, name: "sidestep", side: f.side });
    return;
  }
  const mode: Mode = pad.crouch ? "crouch" : pad.toward < -0.5 ? "guard" : "free";
  if (mode !== f.mode) setMode(f, mode);
  if (mode === "free") walk(f, pad, opponent);
  else slow(f);
}

function sidestep(f: IFighter, opponent: IFighter): void {
  // A quarter turn off the line to the opponent (fighter.c:721).
  const direction = headingTo(f, opponent) + f.side * SIDESTEP_ANGLE;
  f.vx = Math.cos(direction) * SIDESTEP_SPEED;
  f.vz = Math.sin(direction) * SIDESTEP_SPEED;
  f.stun -= 1;
  if (f.stun <= 0) {
    f.vx = f.vz = 0;
    setMode(f, "free");
  }
}

function attackStep(f: IFighter, world: IWorld): void {
  const run = f.attack;
  if (run === undefined) {
    setMode(f, "free");
    return;
  }
  const { def } = run;
  const index = run.frame;
  run.phase =
    index < def.startup ? "startup" : index < def.startup + def.active ? "active" : "recovery";
  run.live = run.phase === "active" && !run.spent;
  if (index === def.startup) world.emit({ attack: def.id, entity: f.id, name: "strike" });
  run.frame = index + 1;
  if (run.frame >= totalFrames(def)) {
    if (!run.spent) world.emit({ attack: def.id, entity: f.id, name: "whiff" });
    f.attack = undefined;
    setMode(f, "free");
  }
}

/** Hitstun, blockstun and recoil: count down, collect a late press, fire it when the stun ends. */
function stunStep(f: IFighter, pad: Pad, opponent: IFighter, world: IWorld): void {
  slow(f);
  f.stun -= 1;
  const pressed = pressedAttack(f, pad);
  // Presses in the last 11 frames at 30 Hz are kept (fighter.c:1443).
  if (pressed !== undefined && f.stun < BUFFER_FRAMES) f.buffered = pressed;
  if (f.stun > 0) return;
  f.combo = 0;
  f.reaction = "";
  setMode(f, "free");
  const buffered = f.buffered;
  f.buffered = undefined;
  if (buffered !== undefined) {
    startAttack(f, buffered, opponent);
    world.emit({ attack: buffered.id, entity: f.id, name: "buffered" });
  }
}

function airStep(f: IFighter, world: IWorld): void {
  f.vy -= GRAVITY * STEP;
  f.y += f.vy * STEP;
  if (f.y > 0) return;
  f.y = 0;
  f.vy = 0;
  f.vx = f.vz = 0;
  if (f.mode === "ko") return;
  f.stun = DOWN_FRAMES;
  setMode(f, "down");
  world.emit({ combo: f.combo, entity: f.id, name: "land" });
}

function downStep(f: IFighter): void {
  f.stun -= 1;
  if (f.stun > 0) return;
  f.combo = 0;
  f.reaction = "";
  f.launch = 0;
  setMode(f, "free");
}

/** Modes that keep re-aiming at the opponent each frame (card `auto-face-opponent`, automatic mode). */
const AUTO_FACING: ReadonlySet<Mode> = new Set([
  "free",
  "guard",
  "crouch",
  "sidestep",
  "hitstun",
  "blockstun",
  "recoil",
]);

/** Advances one fighter by one frame of the pad. Hitlag freezes it entirely. */
export function stepFighter(f: IFighter, opponent: IFighter, pad: Pad, world: IWorld): void {
  if (f.hitlag > 0) {
    f.hitlag -= 1;
    // A press during the freeze still counts toward the recovery buffer.
    const pressed = pressedAttack(f, pad);
    if (
      pressed !== undefined &&
      (f.mode === "hitstun" || f.mode === "blockstun") &&
      f.stun < BUFFER_FRAMES
    )
      f.buffered = pressed;
    f.prev = { ...pad };
    return;
  }
  if (AUTO_FACING.has(f.mode))
    f.heading += angleDelta(f.heading, headingTo(f, opponent)) * TURN_SHARE;
  const before = f.mode;
  switch (f.mode) {
    case "free":
    case "guard":
    case "crouch":
      free(f, pad, opponent, world);
      break;
    case "sidestep":
      sidestep(f, opponent);
      break;
    case "attack":
      attackStep(f, world);
      break;
    case "hitstun":
    case "blockstun":
    case "recoil":
      stunStep(f, pad, opponent, world);
      break;
    case "air":
    case "ko":
      if (f.y > 0 || f.vy > 0) airStep(f, world);
      break;
    case "down":
      downStep(f);
      break;
  }
  if (f.mode !== "air" && f.mode !== "ko") movePlane(f, opponent);
  else {
    f.x = Math.max(-ARENA_HALF, Math.min(ARENA_HALF, f.x + f.vx * STEP));
    f.z = Math.max(-ARENA_HALF, Math.min(ARENA_HALF, f.z + f.vz * STEP));
  }
  if (f.mode === before) f.timer += 1;
  f.prev = { ...pad };
}
