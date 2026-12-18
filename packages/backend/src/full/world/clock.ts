// Server clock (PRD-081): the world ticks at 20 Hz by default and every
// channel 2 snapshot carries its tick, so the client estimates the offset from
// server tick time to local time and the round trip from acknowledged inputs.
// A server on another rate (a 30 Hz MOBA match server) passes `tickRate`.

/** One server tick at the default 20 Hz (D1). */
export const TICK_MS = 50;

/** Options for {@link ServerClock}. */
export interface ServerClockOptions {
  /** Server ticks per second; 20 (the full host) by default. */
  readonly tickRate?: number;
}

/**
 * Estimates the full host's world tick from snapshot timing.
 *
 * @situation estimate the full host's world tick from snapshots
 * @requires npm i @threenative/backend
 * @example const clock = new ServerClock({ tickRate: 30 });
 */
export class ServerClock {
  /** Server ticks per second. */
  readonly tickRate: number;
  /** Length of one server tick in ms. */
  readonly tickMs: number;
  private offset: number | null = null;
  private roundTrip: number | null = null;
  private pending: { tick: number; at: number } | null = null;

  constructor(options: ServerClockOptions = {}) {
    const tickRate = options.tickRate ?? 1000 / TICK_MS;
    if (!Number.isFinite(tickRate) || tickRate <= 0) {
      throw new RangeError(`ServerClock tickRate must be a positive number, got ${tickRate}`);
    }
    this.tickRate = tickRate;
    this.tickMs = 1000 / tickRate;
  }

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
    const sample = arrivalMs - tick * this.tickMs;
    if (this.offset === null || sample < this.offset) this.offset = sample;
  }

  /** Local time at which the server generated `tick`. */
  timeOf(tick: number): number {
    return tick * this.tickMs + (this.offset ?? 0);
  }

  /** Fractional server tick at the local time `localMs`. */
  tickAt(localMs: number): number {
    return (localMs - (this.offset ?? 0)) / this.tickMs;
  }

  /** Records that an input acknowledging `tick` left at local time `at`. */
  sent(tick: number, at: number): void {
    this.pending = { tick, at };
  }

  /**
   * Feeds a snapshot whose `ackTick` baseline advanced: when it covers the
   * tick an input acknowledged, that input's round trip is the elapsed time
   * up to the snapshot's server tick, quantized to the server tick.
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
