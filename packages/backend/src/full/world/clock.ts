// Server clock (PRD-081): the world ticks at 20 Hz and every channel 2
// snapshot carries its tick, so the client estimates the offset from server
// tick time to local time and the round trip from acknowledged inputs.

/** One server tick (D1: 20 Hz). */
export const TICK_MS = 50;

/**
 * Estimates the full host's world tick from snapshot timing.
 *
 * @situation estimate the full host's world tick from snapshots
 * @requires npm i @threenative/backend
 * @example const clock = new ServerClock();
 */
export class ServerClock {
  private offset: number | null = null;
  private roundTrip: number | null = null;
  private pending: { tick: number; at: number } | null = null;

  reset(): void {
    this.offset = null;
    this.roundTrip = null;
    this.pending = null;
  }

  /**
   * Feeds one received snapshot: `arrivalMs` local time, `tick` server tick.
   * The smallest observed difference is the least delayed packet, so it wins.
   */
  observe(tick: number, arrivalMs: number): void {
    const sample = arrivalMs - tick * TICK_MS;
    if (this.offset === null || sample < this.offset) this.offset = sample;
  }

  /** Local time at which the server generated `tick`. */
  timeOf(tick: number): number {
    return tick * TICK_MS + (this.offset ?? 0);
  }

  /** Fractional server tick at the local time `localMs`. */
  tickAt(localMs: number): number {
    return (localMs - (this.offset ?? 0)) / TICK_MS;
  }

  /** Records that an input acknowledging `tick` left at local time `at`. */
  sent(tick: number, at: number): void {
    this.pending = { tick, at };
  }

  /**
   * Feeds a snapshot whose `ackTick` baseline advanced: when it covers the
   * tick an input acknowledged, that input's round trip is the elapsed time
   * up to the snapshot's server tick, quantized to the 20 Hz tick.
   */
  observeAck(ackTick: number, tick: number): void {
    const pending = this.pending;
    if (pending === null || ackTick < pending.tick || this.offset === null) {
      return;
    }
    const roundTrip = this.timeOf(tick) - pending.at;
    if (roundTrip >= 0) this.roundTrip = roundTrip;
    this.pending = null;
  }

  /** Offset from server tick time to local time in ms, `null` before data. */
  get offsetMs(): number | null {
    return this.offset;
  }

  /** Estimated round trip in ms, an upper bound quantized to the tick. */
  get rttMs(): number | null {
    return this.roundTrip;
  }
}
