// The hero's tuning: every borrowed number names its reference card. One update is 1/60 s and
// one unit 1 cm (`level.ts`), so `n` units per update is `n * UNIT / TICK` m/s and `n` units per
// update² is `n * UNIT / TICK²` m/s².
import { TICK, UNIT } from "../level.js";

export const perUpdate = (units: number): number => (units * UNIT) / TICK;
export const perUpdate2 = (units: number): number => (units * UNIT) / (TICK * TICK);

/** Top ground speed: 13 units per update (walk-speed-inertia, MarioConst.cpp:121), 7.8 m/s. */
export const TOP_SPEED = perUpdate(13);
/** Walk-ratio filter: 0.94 at standstill to 0.9 at full ratio, 0.85 released (MarioConst.cpp:122-126). */
export const INERTIA_STILL = 0.94;
export const INERTIA_FULL = 0.9;
export const INERTIA_RELEASED = 0.85;
/** Jump launch by chain step: 22, 26, 36 units per update (jump-launch-and-chain, MarioConst.cpp:4). */
export const JUMP_IMPULSE = [perUpdate(22), perUpdate(26), perUpdate(36)] as const;
/** Forward carry: 12.5 units per update at full walk ratio (MarioConst.cpp:8). */
export const JUMP_CARRY = perUpdate(12.5);
/** A jump within 7 updates of landing advances the chain (MarioConst.cpp:11). */
export const CHAIN_WINDOW = 7 * TICK;
/** The third step needs a walk ratio of 0.6 (MarioConst.cpp:12). */
export const CHAIN_THIRD_RATIO = 0.6;
/** Jump gravity 1.8 units per update² (jump-gravity-variable-height, MarioConst.cpp:5), 64.8 m/s². */
export const GRAVITY = perUpdate2(1.8);
/** Halved while jump is held, while falling, and on the third chain step (MarioConst.cpp:7). */
export const HELD_RATIO = 0.5;
/** Terminal fall speed 35 units per update (MarioConst.cpp:16), 21 m/s. */
export const TERMINAL = perUpdate(35);
/** Steering in the air: the kit's own number, a third of a second to full speed. */
export const AIR_ACCEL = TOP_SPEED * 3;
/** Spin hit window on the ground: 25 updates (star-spin-attack, MarioActorPunch.cpp:67). */
export const SPIN_WINDOW = 25 * TICK;
/** Air spin once the lift is spent: 15 updates, no lift (MarioActorPunch.cpp:48). */
export const AIR_SPIN_WINDOW = 15 * TICK;
/** Spin cooldown: 45 + 0x22 updates (MarioConst.cpp:257, MarioActor.cpp:1383); cleared in the air. */
export const SPIN_COOLDOWN = (45 + 0x22) * TICK;
/** Mid-air spin: 12 units per update of lift, 5 units forward, 0.25 gravity, a 6-unit horizontal cap (MarioConst.cpp:258, :9, :259; MarioJump.cpp:2109). */
export const AIR_SPIN_LIFT = perUpdate(12);
export const AIR_SPIN_FORWARD = perUpdate(5);
export const AIR_SPIN_GRAVITY = perUpdate2(0.25);
export const AIR_SPIN_CAP = perUpdate(6);
/** Hurt: the kit's own numbers. Two seconds of invulnerability, a 5 m/s knock up and back. */
export const INVULNERABLE = 2;
export const KNOCKBACK = 5;
/** Seconds adrift, outside every field, before the fall-out: the kit's own number. */
export const ADRIFT_LIMIT = 1.5;
export const MAX_HEALTH = 3;
export const START_LIVES = 3;
/** How long the landing clip holds before locomotion takes the rig back. */
export const LAND_HOLD = 0.18;
