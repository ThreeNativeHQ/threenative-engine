// The day-night clock. Reference: luanti `day-night-cycle` (src/environment.cpp:281-289,
// src/daynightratio.h:7-45).

/** Time units in a day. environment.cpp:289. */
export const DAY_UNITS = 24000;
/** Game seconds per real second: a day lasts 20 real minutes. defaultsettings.cpp:484. */
export const TIME_SPEED = 72;
/** A new world starts at the end of dawn. defaultsettings.cpp:485. */
export const START_TIME = 6125;
/** Below this the folded clock is full night; above FULL_DAY it is full daylight. daynightratio.h:43,45. */
const NIGHT_END = 4625;
const FULL_DAY = 6125;
/** Sunlight at night and at noon, parts per 1000. daynightratio.h:18,25. */
const NIGHT_RATIO = 175;
const DAY_RATIO = 1000;

/** Time units added per real second: speed x 24000 / 86400. */
export const UNITS_PER_SECOND = (TIME_SPEED * DAY_UNITS) / 86400;

/** Sunlight 0.175 to 1: the clock folded around noon, then a ramp between the night and day values. */
export function sunlight(time: number): number {
  const folded = time > DAY_UNITS / 2 ? DAY_UNITS - time : time;
  if (folded < NIGHT_END) return NIGHT_RATIO / DAY_RATIO;
  if (folded >= FULL_DAY) return 1;
  // The reference steps through a table between the two; this kit ramps it smoothly.
  const t = (folded - NIGHT_END) / (FULL_DAY - NIGHT_END);
  return (NIGHT_RATIO + (DAY_RATIO - NIGHT_RATIO) * t) / DAY_RATIO;
}

/** Night is the span where the sunlight sits at its night value. */
export const isNight = (time: number): boolean => sunlight(time) <= NIGHT_RATIO / DAY_RATIO + 1e-9;

export class Clock {
  time = START_TIME;
  day = 1;
  /** A residue accumulator keeps fractions, so the clock never drifts (environment.cpp:281). */
  advance(seconds: number): void {
    this.time += seconds * UNITS_PER_SECOND;
    while (this.time >= DAY_UNITS) {
      this.time -= DAY_UNITS;
      this.day += 1;
    }
  }
  set(time: number): void {
    this.time = time;
  }
}
