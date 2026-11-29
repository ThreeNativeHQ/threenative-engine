// Every number the fighters feel, in one file, with the reference card it comes from.
//
// Movement, guard, stance, camera, CPU and round flow come from the `bushido-blade` card set of the
// reference MCP (a 1997 one-on-one 3D duel, 30 Hz). Hitlag and hitstun come from the
// `super-smash-bros-vetritheretri` set (60 Hz). Only algorithms and default numbers are borrowed.
// A value with no card says "tuned for this kit" and is listed as a shortfall in the kit notes.
//
// The sim runs at 60 Hz. A 30 Hz card count is doubled; a 30 Hz per-frame easing share `s` becomes
// `1 - (1 - s) ** 0.5` per 60 Hz frame, so the motion per second is the same.

/** Fixed 60 Hz frames. */
export const STEP = 1 / 60;
/**
 * Metres per card world unit. Chosen so the card's jump (510 up, 62 gravity) peaks near 0.95 m and
 * its maximum separation (18316) is about 8 m for a 1.8 m mannequin.
 */
export const UNIT = 0.00045;
const speed30 = (unitsPerFrame: number): number => unitsPerFrame * UNIT * 30;
const accel30 = (unitsPerFrameSquared: number): number => unitsPerFrameSquared * UNIT * 900;
const ease30 = (share: number): number => 1 - (1 - share) ** 0.5;

// --- Bodies. Tuned for this kit to the mannequin (1.8 m standing).
export const HURT_RADIUS = 0.32;
export const STAND_HEIGHT = 1.8;
/** Crouch_Idle_Loop holds the head near 1.1 m, under a high attack's box. */
export const CROUCH_HEIGHT = 1.1;
/** A fighter on its back. Only a low attack reaches this. */
export const DOWN_HEIGHT = 0.4;

// --- Moving on the axis. Card `sidestep-and-run-steering`.
/** Walk speed cap: 25/32 of the 4096 stature scale is 3200 sixteenths, 200 units per frame (fighter.c:802). */
export const WALK_SPEED = speed30(200);
/** Stature 4096 over 16 is 256 sixteenths, 16 units per frame, added each frame (fighter.c:801). */
export const WALK_ACCEL = accel30(16);
/** A sidestep heads a quarter turn off the line to the opponent (fighter.c:721, 1024 of 4096). */
export const SIDESTEP_ANGLE = Math.PI / 2;
/**
 * Tuned for this kit, no card gives a sidestep's length: 1.2 m in 20 frames, so a step taken as a
 * mid starts clears the swing's lane before the swing goes live.
 */
export const SIDESTEP_FRAMES = 20;
export const SIDESTEP_SPEED = 1.2 / (SIDESTEP_FRAMES / 60);

// --- Facing. Card `auto-face-opponent`: a sixth of the remaining turn per 30 Hz frame (fighter.c:1638).
export const TURN_SHARE = ease30(1 / 6);

// --- Tether. Card `separation-tether`: a step that ends farther than this is cancelled (match_setup.c:26).
export const MAX_SEPARATION = 18316 * UNIT;
/** The square floor, metres from the centre. Tuned for this kit. */
export const ARENA_HALF = 9;

// --- Hit feel. Cards `hitlag-freeze` (via the kit's knockback) and `hitstun-and-damage-levels`.
/** Hitlag: damage over 3 plus 5 frames, for both fighters (ftparam.c:1514). */
export const hitlagFrames = (damage: number): number => Math.floor(damage / 3 + 5);
/** Hitstun frames are knockback divided by this (ftparam.c:1507). */
export const HITSTUN_DIVISOR = 1.875;
/** Reaction ceilings in hitstun frames: light, medium, heavy; above heavy lifts (ftcommon.h:101,103,106). */
export const LIGHT_CEILING = 12;
export const MEDIUM_CEILING = 24;
export const HEAVY_CEILING = 32;
/** Blockstun is 1.62 frames per damage point plus 4 (ftcommon.h:241,245). */
export const blockstunFrames = (damage: number): number => Math.round(damage * 1.62 + 4);
/** Pushback: two card units per blockstun frame, in metres per second (ftcommon.h:246; 0.003 m Smash units). */
export const BLOCK_PUSH_PER_STUN = 2 * 0.003 * 60;
/** Pushback sheds at floor friction 4 times traction 1.5 units per frame squared (mpcollision.c:15). */
export const PUSH_FRICTION = 4 * 1.5 * 0.003 * 3600;

// --- Reactions. Card `forced-reaction-recovery`.
/** Presses in the last 11 frames at 30 Hz of a stun fire the moment it ends (fighter.c:1443). */
export const BUFFER_FRAMES = 22;
/** A clash recoil lasts as long as its clip: Hit_Chest is 0.333 s, 20 frames. The clip sets the stun. */
export const RECOIL_FRAMES = 20;
/** Lying down after a juggle lasts the Jump_Land clip, 1.267 s: the clip sets the stun. */
export const DOWN_FRAMES = 76;

// --- Launch and juggle. Card `jump-and-homing-leap`.
/** A launched fighter leaves at the jump's vertical speed, 510 units per frame (fighter.c:275). */
export const LAUNCH_SPEED = speed30(510);
/** Airborne gravity, 62 units per frame per frame (fighter.c:1946). */
export const GRAVITY = accel30(62);
/** Each juggle hit relaunches at 70 percent of the last launch, the card's homing share (fighter.c:1930). */
export const JUGGLE_SHARE = 0.7;

// --- Life and rounds. The reference has no life bar, clock or rounds (card `bout-end-flow`).
/** Tuned for this kit: no card grounds a life total. */
export const LIFE_MAX = 100;
/** Tuned for this kit: no card grounds a round length. */
export const ROUND_SECONDS = 60;
/** Tuned for this kit: the reference bouts are one kill. Wins counted as the card counts them. */
export const WINS_TO_TAKE_MATCH = 2;
/** A new round starts 60 frames at 30 Hz after its call, as a rematch does (story_state.c:269). */
export const ROUND_INTRO_FRAMES = 120;
/** A decided round ends 106 frames at 30 Hz after the kill (combat_state.c:97). */
export const ROUND_END_FRAMES = 212;

// --- CPU. Card `cpu-defend-and-attack`.
/** Skill: 4096 hard, 1024 easy (fighter.c:545). The kit plays hard. */
export const CPU_SKILL = 4096;
/** Reaction delay: 0x2000 over skill plus 2 frames at 30 Hz (fighter_ai.c:48). */
export const CPU_DELAY = 2 * (Math.floor(0x2000 / CPU_SKILL) + 2);
/** Guards an attack inside 3000 units (fighter_ai.c:354). */
export const CPU_GUARD_RANGE = 3000 * UNIT;
/** Defence chance 2048 of 4096, scaled by skill (fighter_ai.c:266). */
export const CPU_DEFENCE_CHANCE = (2048 / 4096) * (CPU_SKILL / 4096);
/** Range score noise in metres, shrinking with skill. Tuned for this kit. */
export const CPU_NOISE = 0.4 * (1 - CPU_SKILL / 8192);
