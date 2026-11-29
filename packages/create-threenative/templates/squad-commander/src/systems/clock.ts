/**
 * The day. Reference: pikmin `world-clock-day-length` (include/gameflow.h:599-610): the day runs
 * from 7 to 19 on a clock of 20 real minutes per 24 game hours (50 s an hour, a 10 minute day),
 * warns once at 16 and counts down from 18.5. At 19 the sun sets and the day is judged.
 */
export const START_HOUR = 7;
export const END_HOUR = 19;
const MINUTES_PER_DAY = 20;
const SECONDS_PER_HOUR = (MINUTES_PER_DAY * 60) / 24;
const WARNING_HOUR = 16;
const COUNTDOWN_HOUR = 18.5;

export type ClockEvent = "warning" | "sunset";

export class DayClock {
  hour = START_HOUR;
  #warned = false;
  #set = false;

  /** Real seconds left before sunset. */
  get secondsLeft(): number {
    return Math.max(0, (END_HOUR - this.hour) * SECONDS_PER_HOUR);
  }

  /** True from 18.5: the HUD shows the seconds left. */
  get countingDown(): boolean {
    return this.hour >= COUNTDOWN_HOUR && !this.#set;
  }

  /** Advance the clock; returns the event this tick crossed, if any. */
  update(dt: number): ClockEvent | undefined {
    if (this.#set) return undefined;
    this.hour += dt / SECONDS_PER_HOUR;
    if (this.hour >= END_HOUR) {
      this.hour = END_HOUR;
      this.#set = true;
      return "sunset";
    }
    if (!this.#warned && this.hour >= WARNING_HOUR) {
      this.#warned = true;
      return "warning";
    }
    return undefined;
  }

  /** Jump the clock (a playtest station); the warning fires again if the new hour passes it. */
  setHour(hour: number): void {
    this.hour = hour;
    this.#warned = hour >= WARNING_HOUR;
  }
}
