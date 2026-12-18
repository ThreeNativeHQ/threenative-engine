import { describe, expect, it } from "vitest";
import { ServerClock, TICK_MS } from "../../../src/full/world/clock.js";
import { type Sample, interpolate } from "../../../src/full/world/interpolate.js";
import { EntityStore } from "../../../src/full/world/store.js";

describe("ServerClock tick rate", () => {
  it("defaults to 20 Hz, so full-host games keep TICK_MS = 50", () => {
    const clock = new ServerClock();
    expect(TICK_MS).toBe(50);
    expect(clock.tickRate).toBe(20);
    expect(clock.tickMs).toBe(50);
    clock.observe(100, 5_200);
    expect(clock.offsetMs).toBe(200);
    expect(clock.timeOf(101)).toBe(5_250);
    expect(clock.tickAt(5_225)).toBe(100.5);
  });

  it("runs a 30 Hz server on 33.3 ms ticks", () => {
    const clock = new ServerClock({ tickRate: 30 });
    expect(clock.tickRate).toBe(30);
    expect(clock.tickMs).toBeCloseTo(1000 / 30, 9);
    clock.observe(300, 10_100);
    expect(clock.offsetMs).toBeCloseTo(100, 9);
    expect(clock.timeOf(330)).toBeCloseTo(11_100, 9);
    expect(clock.tickAt(10_100 + 50)).toBeCloseTo(301.5, 9);
  });

  it("measures the round trip on the 30 Hz tick", () => {
    const clock = new ServerClock({ tickRate: 30 });
    clock.observe(300, 10_000);
    clock.sent(300, 10_000);
    clock.observeAck(300, 303);
    expect(clock.rttMs).toBeCloseTo(100, 9);
  });

  it("rejects a tick rate that is not a positive finite number", () => {
    for (const tickRate of [0, -30, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new ServerClock({ tickRate })).toThrow(RangeError);
    }
  });

  it("caps extrapolation at 250 ms of the clock's own tick", () => {
    const samples: Sample[] = [
      { tick: 0, pos: { x: 0, y: 0, z: 0 }, yaw: 0 },
      { tick: 1, pos: { x: 1, y: 0, z: 0 }, yaw: 0 },
    ];
    // 250 ms is 5 ticks at 20 Hz and 7.5 ticks at 30 Hz.
    expect(interpolate(samples, 100)?.pos.x).toBeCloseTo(6, 9);
    expect(interpolate(samples, 100, 1000 / 30)?.pos.x).toBeCloseTo(8.5, 9);
  });

  it("renders store entities on the store clock's tick", () => {
    const clock = new ServerClock({ tickRate: 30 });
    const store = new EntityStore(clock);
    store.spawn(1n, { pos: { x: 0, y: 0, z: 0 }, yaw: 0 });
    clock.observe(0, 1_000);
    store.update(1n, 0, { pos: { x: 0, y: 0, z: 0 }, yaw: 0 }, null);
    store.update(1n, 3, { pos: { x: 3, y: 0, z: 0 }, yaw: 0 }, null);
    // Tick 1.5 at 30 Hz is generated 50 ms after tick 0; the store renders 100 ms behind.
    const at = store.get(1n)?.renderTransform(1_000 + 50 + 100);
    expect(at?.pos.x).toBeCloseTo(1.5, 9);
  });
});
