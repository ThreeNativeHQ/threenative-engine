// The wind: one direction and one strength, and how well a heading uses them. Pure functions, so
// a playtest and a unit test read the same numbers the ship does.
//
// Reference: The Legend of Zelda: The Wind Waker, mechanic cards `sail-speed-from-wind` and
// `world-wind-state` (zeldaret/tww at d217e2b5).
import { MathUtils } from "three";

/**
 * The wind's direction: the heading the air is blowing **toward**, in the same convention as the
 * ship's heading (0 is -Z, positive turns to port). It blows from the east-south-east, which makes
 * the default course a series of reaches, so the first passage needs no tack. Override it here.
 * The Wind Waker lets a script set the direction (`d_kankyo_wether.cpp:1328`).
 */
export const WIND_HEADING = 1.213;

/**
 * The base strength, the Wind Waker's middle stage level (`d_kankyo_wether.cpp:1031`). The kit's
 * `wind` state fades it to zero over the passage; at zero the passage is lost.
 */
export const WIND_STRENGTH = 0.6;

/** The strength at which the strength term reaches one (`d_a_ship.cpp:1596`). */
const STRENGTH_DIVISOR = 0.5;

/** Ninety degrees off the wind: the first heading band edge (`d_a_ship.cpp:1600`). */
const BEAM = Math.PI / 2;
/** One hundred and thirty-five degrees off the wind: the second band edge (`d_a_ship.cpp:1602`). */
const CLOSE_HAULED = (3 * Math.PI) / 4;
/** Heading factor at the first band edge (`d_a_ship.cpp:1603`). */
const FACTOR_AT_BEAM = 0.75;
/** Heading factor at the second band edge (`d_a_ship.cpp:1605`). */
const FACTOR_AT_CLOSE_HAULED = 0.3;
/**
 * Where the factor reaches zero. The card says it "falls steeply to zero within a few degrees" past
 * the second band edge and gives no angle; this kit ends it five degrees later, so the no-go zone is
 * the forty degrees either side of the wind's own source.
 */
export const NO_GO_EDGE = CLOSE_HAULED + (5 * Math.PI) / 180;

/** The angle between a heading and the way the wind blows, folded into 0..PI. 0 runs downwind. */
export function angleOffWind(heading: number, windHeading = WIND_HEADING): number {
  return Math.abs(
    MathUtils.euclideanModulo(heading - windHeading + Math.PI, Math.PI * 2) - Math.PI,
  );
}

/** Which side of the wind axis a heading is on: +1 to port of the wind's line, -1 to starboard. */
export function windSide(heading: number, windHeading = WIND_HEADING): number {
  const signed = MathUtils.euclideanModulo(heading - windHeading + Math.PI, Math.PI * 2) - Math.PI;
  return signed >= 0 ? 1 : -1;
}

/** How much of the sail's push a heading keeps, 1 running downwind and 0 inside the no-go zone. */
export function headingFactor(off: number): number {
  if (off <= BEAM) return 1 - (1 - FACTOR_AT_BEAM) * (off / BEAM);
  if (off <= CLOSE_HAULED)
    return (
      FACTOR_AT_BEAM +
      (FACTOR_AT_CLOSE_HAULED - FACTOR_AT_BEAM) * ((off - BEAM) / (CLOSE_HAULED - BEAM))
    );
  if (off >= NO_GO_EDGE) return 0;
  return FACTOR_AT_CLOSE_HAULED * (1 - (off - CLOSE_HAULED) / (NO_GO_EDGE - CLOSE_HAULED));
}

/** The strength term: wind strength over a half, capped at one (`d_a_ship.cpp:1596`). */
export function strengthTerm(strength: number): number {
  return Math.min(1, Math.max(0, strength) / STRENGTH_DIVISOR);
}

/** The sailor's name for a heading's angle off the wind, for the HUD. */
export function pointOfSail(off: number): string {
  if (off >= NO_GO_EDGE) return "in irons";
  if (off >= CLOSE_HAULED - 0.02) return "close-hauled";
  if (off >= BEAM + Math.PI / 8) return "close reach";
  if (off >= BEAM - Math.PI / 8) return "beam reach";
  if (off >= Math.PI / 4) return "broad reach";
  return "running";
}
