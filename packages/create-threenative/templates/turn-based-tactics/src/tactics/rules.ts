// Every number the rules borrow, with the reference card line it comes from.
// Source: reverse-engineer MCP, game `ufo-alien-invasion` (ufoaiorg/ufoai at 763173e). Numbers and
// algorithms only: no code, names or levels are copied.
//
// Scale: the reference grid cell is 32 world units wide (`view-range-cone`, defines.h:121). One cell
// is one metre here, so one world unit is 1/32 m. Every distance below that is in world units
// goes through `UNITS`.

/** Metres per reference world unit. */
export const UNITS = 1 / 32;
/** Metres per grid cell. src/shared/defines.h:121 */
export const CELL = 1;

// --- Time units (`time-unit-budget`, `step-costs`, `crouch-autostand`) --------------------------
/** Pool at the start of the team turn, before the speed bonus. q_shared.h:280 */
export const TU_BASE = 39;
/** Time units a top speed skill adds. q_shared.h:291 */
export const TU_SPEED_BONUS = 20;
/** Skill maximum. q_shared.h:278 */
export const SKILL_MAX = 100;
/** Orthogonal step. defines.h:74 */
export const STEP_STRAIGHT = 2;
/** Diagonal step. defines.h:75 */
export const STEP_DIAGONAL = 3;
/** A crouched horizontal step costs this multiple, rounded down. defines.h:79 */
export const CROUCH_STEP_FACTOR = 1.5;
/** Turning to a new facing, however far. defines.h:73 */
export const TURN_COST = 1;
/** Crouching or standing up. defines.h:72 */
export const STANCE_COST = 3;

// --- Weapon (`shot-spread`, `armour-protection`) -----------------------------------------------
export interface IFireMode {
  readonly id: "snap" | "burst";
  /** Time units per shot action. weapons_human.ufo:60 / :84 */
  readonly tu: number;
  /** Bullets per action. weapons_human.ufo:81 */
  readonly shots: number;
}
export const SNAP: IFireMode = { id: "snap", shots: 1, tu: 8 };
export const BURST: IFireMode = { id: "burst", shots: 3, tu: 12 };
export const FIRE_MODES: readonly IFireMode[] = [SNAP, BURST];
/** Base spread, degrees, pitch and yaw. weapons_human.ufo:55 */
export const SPREAD_DEGREES = 1.2;
/** Spread multiplier while the shooter is crouched. weapons_human.ufo:56 */
export const CROUCH_SPREAD_FACTOR = 0.85;
/** Range, metres (100 cells). weapons_human.ufo:57 */
export const RANGE = 100 * CELL;
/** Damage mean and spread per bullet. weapons_human.ufo:61, armour-protection card */
export const DAMAGE_MEAN = 42;
export const DAMAGE_SPREAD = 5;
/** A hit never drops below this without armour. g_combat.cpp:371 */
export const DAMAGE_MIN = 1;
/** Mock shots the hit-chance estimate fires. g_ai.cpp:260 */
export const MOCK_SHOTS = 10;
/** A crouched friend this close to the muzzle does not block the shot. g_combat.cpp:984 */
export const FRIENDLY_SKIP = 1.4 * CELL;

// --- Sight (`view-range-cone`, `line-of-sight`) -------------------------------------------------
/** Spot distance of a soldier, 4096 world units. g_local.h:52 */
export const SPOT_DISTANCE = 4096 * UNITS;
/** Cosine of the half view angle: a 120 degree cone. mathlib.cpp:679 */
export const VIEW_DOT = 0.5;
/** Head, centre-line and feet offsets of the three body rays, in world units above the actor origin. q_sizes.h:6-9 */
export const HEAD_STAND = 20;
export const HEAD_CROUCH = 5;
export const BODY_BOTTOM = -24;
/** The sideways shift of the three rays across the line of sight. g_vis.cpp:127 / :146 */
export const RAY_SIDE = 7;
/** Clear rays to visibility fraction: none, one, two, three. g_vis.h:61-63 */
export const EXPOSURE_BY_RAYS: readonly number[] = [0, 0.1, 0.5, 1];
/** A reaction shooter needs at least this much of the target. g_vis.h:63 */
export const MIN_REACT_VISIBILITY = 0.1;

// --- Reaction fire (`reaction-fire`) ------------------------------------------------------------
/** Targets one shooter tracks. g_reaction.cpp:82 */
export const MAX_REACTION_TARGETS = 10;

// --- Mission end (`mission-end`) ----------------------------------------------------------------
/** Seconds the end waits while the hostile team is active, and otherwise. g_match.cpp:309 */
export const END_DELAY_HOSTILE_TURN = 10;
export const END_DELAY = 3;

// --- Enemy turn (`enemy-turn-ai`) ---------------------------------------------------------------
/** Seconds between two actors' runs: 10 server frames at 10 Hz. g_ai.cpp:1716 */
export const AI_INTERVAL = 1;
export const AI_HIDING_BONUS = 60; // g_ai.cpp:218
export const AI_CLOSE_BONUS = 20; // g_ai.cpp:219
export const AI_CLOSE_DISTANCE = 1200 * UNITS; // g_ai.cpp:252
export const AI_WANDER_BONUS = 10; // g_ai.cpp:221
export const AI_HERD_DISTANCE = 128 * UNITS; // g_ai.cpp:237
export const AI_HERD_PENALTY = 100; // g_ai.cpp:238

// --- Shortfalls: not on any card; each is a named knob, never a hidden constant -----------------
/** SHORTFALL: no card gives hit points per soldier. 100 means three rifle hits kill. */
export const MAX_HP = 100;
/** SHORTFALL: the skill-to-accuracy mapping is not on the card. 0.5 makes the spread multiplier `0.5 + 1.0 * 0.5 = 1`, so the 1.2 degree base applies unscaled. */
export const ACCURACY_VALUE = 0.5;
/** Spread multiplier = 0.5 + 1.0 x accuracy value. inv_shared.h:43-44 */
export const SPREAD_MULTIPLIER = 0.5 + 1.0 * ACCURACY_VALUE;
/** SHORTFALL: the actor origin, mid-body, is the capsule centre; a shot aims at the body parts it shows. */
export const ORIGIN_HEIGHT = 0.9;
/** Wall and low-cover heights, metres (level data, not a card constant). */
export const WALL_HEIGHT = 2;
export const COVER_HEIGHT = 1.2;
/** Body radius for the bullet trace, metres. */
export const BODY_RADIUS = 0.3;

/** Time-unit pool for a soldier with this speed skill (no load, no wounds). time-unit-budget card */
export function timeUnitPool(speedSkill: number): number {
  return TU_BASE + Math.floor((speedSkill * TU_SPEED_BONUS) / SKILL_MAX);
}
