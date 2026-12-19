import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  AppearanceSchema,
  EntityUpdateSchema,
  PosSchema,
  ReliableEventsSchema,
  SnapshotSchema,
  SpawnSchema,
} from "../../../src/full/gen/snapshot_pb.js";
import { ServerClock, TICK_MS } from "../../../src/full/world/clock.js";
import {
  INTERPOLATION_DELAY_MS,
  MAX_EXTRAPOLATION_MS,
  type Sample,
  interpolate,
} from "../../../src/full/world/interpolate.js";
import { SnapshotStream } from "../../../src/full/world/snapshot.js";
import { EntityStore } from "../../../src/full/world/store.js";
import type { Vec3 } from "../../../src/full/world/types.js";

const DOWN_MS = 30;
const TICKS = 240;
const FRAME_MS = 1000 / 60;
const CENTER = { x: 200, z: 200 };
const RADIUS = 40;
const SPEED = 4; // m/s along the circle (PRD-031 run speed is 7 m/s)

/** The reference path as a function of local time; tick T is generated at T * TICK_MS. */
function referenceAt(localMs: number): Vec3 {
  const angle = (SPEED / RADIUS) * (localMs / 1000);
  return {
    x: CENTER.x + RADIUS * Math.cos(angle),
    y: 0,
    z: CENTER.z + RADIUS * Math.sin(angle),
  };
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

interface Quantized {
  x: number;
  y: number;
  z: number;
}

function quantize(p: Vec3): Quantized {
  return {
    x: Math.round(p.x * 100),
    y: Math.round(p.y * 100),
    z: Math.round(p.z * 100),
  };
}

function posPb(p: Quantized) {
  return create(PosSchema, p);
}

interface Delivery {
  arrival: number;
  snapshot: Uint8Array;
  spawn?: Uint8Array;
}

/**
 * Replays a 20 Hz server stream on the reference path to the SDK: delta
 * snapshots against the last acknowledged tick, 10% of snapshots dropped,
 * arriving 30 ms later with deterministic jitter.
 */
function replay() {
  const clock = new ServerClock();
  const store = new EntityStore(clock);
  const snapshots = new SnapshotStream(store, clock);

  const history = new Map<number, Quantized>();
  let baselineTick = 0;
  let baseline: Quantized | undefined;
  let appliedByClient = 0;
  const deliveries: Delivery[] = [];
  for (let tick = 1; tick <= TICKS; tick += 1) {
    // The ack rides the next input and reaches the server on the next tick.
    if (appliedByClient > baselineTick) {
      baselineTick = appliedByClient;
      baseline = history.get(baselineTick);
    }
    const current = quantize(referenceAt(tick * TICK_MS));
    history.set(tick, current);
    const position =
      baseline === undefined
        ? { case: "absolute" as const, value: posPb(current) }
        : {
            case: "delta" as const,
            value: posPb({
              x: current.x - baseline.x,
              y: current.y - baseline.y,
              z: current.z - baseline.z,
            }),
          };
    const update = create(EntityUpdateSchema, { entityId: 1n, position });
    const snapshot = toBinary(
      SnapshotSchema,
      create(SnapshotSchema, {
        tick,
        ackTick: baselineTick,
        updates: [update],
      }),
    );
    let spawn: Uint8Array | undefined;
    if (tick === 1) {
      spawn = toBinary(
        ReliableEventsSchema,
        create(ReliableEventsSchema, {
          spawns: [
            create(SpawnSchema, {
              entityId: 1n,
              position: posPb(current),
              yaw: 0,
              appearance: create(AppearanceSchema, {}),
            }),
          ],
        }),
      );
    }
    // 10% loss: every tenth snapshot never arrives.
    if (tick % 10 !== 0) {
      deliveries.push({
        arrival: tick * TICK_MS + DOWN_MS + (tick % 4) * 2,
        snapshot,
        spawn,
      });
      appliedByClient = tick;
    }
  }

  let next = 0;
  let delivered = 0;
  let maxError = 0;
  let maxJump = 0;
  let previous: Vec3 | undefined;
  const end = TICKS * TICK_MS;
  for (let now = 0; now <= end; now += FRAME_MS) {
    while (next < deliveries.length) {
      const delivery = deliveries[next];
      if (delivery === undefined || delivery.arrival > now) break;
      next += 1;
      delivered += 1;
      if (delivery.spawn !== undefined) {
        snapshots.applyReliable(delivery.spawn);
      }
      snapshots.apply(delivery.snapshot, delivery.arrival);
    }
    const entity = store.get(1n);
    if (entity === undefined) continue;
    const rendered = entity.renderTransform(now);
    if (previous !== undefined) {
      maxJump = Math.max(maxJump, distance(previous, rendered.pos));
    }
    previous = rendered.pos;
    // Steady state: the 100 ms buffer is full and the clock has converged.
    if (now >= 1_500 && now <= end - 500) {
      // PRD-081: the client renders 100 ms behind the newest snapshot.
      const expected = referenceAt(now - 100 - DOWN_MS);
      maxError = Math.max(maxError, distance(rendered.pos, expected));
    }
  }
  return { delivered, maxError, maxJump, snapshots, store };
}

describe("interpolation", () => {
  it("replays a 10% loss snapshot stream within 5 cm of the reference path", () => {
    expect(INTERPOLATION_DELAY_MS).toBe(100);
    const result = replay();
    console.log(
      `[interpolation] delivered=${result.delivered}/${TICKS} max_error_m=${result.maxError.toFixed(4)} max_jump_m=${result.maxJump.toFixed(4)}`,
    );
    expect(result.delivered).toBe(TICKS - TICKS / 10);
    expect(result.maxError).toBeLessThanOrEqual(0.05);
    expect(result.maxJump).toBeLessThanOrEqual(1);
    expect(result.snapshots.ackTick).toBe(TICKS - 1); // tick 240 was lost
  });

  it("renders between the two snapshots around the render time", () => {
    const samples: Sample[] = [
      { tick: 10, pos: { x: 10, y: 0, z: 0 }, yaw: 0 },
      { tick: 11, pos: { x: 20, y: 0, z: 0 }, yaw: 0 },
    ];
    expect(interpolate(samples, 10.5)?.pos.x).toBeCloseTo(15, 6);
    expect(interpolate(samples, 10.25)?.pos.x).toBeCloseTo(12.5, 6);
    // Before the first sample it holds the first sample.
    expect(interpolate(samples, 9)?.pos.x).toBeCloseTo(10, 6);
  });

  it("extrapolates at most 250 ms on loss, then holds", () => {
    const samples: Sample[] = [
      { tick: 10, pos: { x: 0, y: 0, z: 0 }, yaw: 0 },
      { tick: 11, pos: { x: 1, y: 0, z: 0 }, yaw: 0 },
    ];
    const capTicks = MAX_EXTRAPOLATION_MS / TICK_MS;
    expect(capTicks).toBe(5);
    expect(interpolate(samples, 11.5)?.pos.x).toBeCloseTo(1.5, 6);
    expect(interpolate(samples, 11 + capTicks)?.pos.x).toBeCloseTo(6, 6);
    expect(interpolate(samples, 11 + capTicks + 20)?.pos.x).toBeCloseTo(6, 6);
    // A single sample has no velocity to extrapolate: it holds.
    expect(interpolate([{ tick: 10, pos: { x: 3, y: 0, z: 0 }, yaw: 0 }], 30)?.pos.x).toBe(3);
    expect(interpolate([], 1)).toBeNull();
  });

  it("estimates the server clock offset and RTT from snapshot ticks", () => {
    const clock = new ServerClock();
    clock.observe(10, 530); // generated at tick 10, arrived 30 ms later
    expect(clock.offsetMs).toBe(30);
    clock.observe(11, 581); // +1 ms jitter: the minimum keeps the best estimate
    expect(clock.offsetMs).toBe(30);
    expect(clock.timeOf(10)).toBe(530);
    expect(clock.tickAt(530)).toBe(10);

    clock.sent(10, 560); // an input acknowledging tick 10 left at t = 560
    clock.observeAck(9, 12); // not yet processed
    expect(clock.rttMs).toBeNull();
    clock.observeAck(10, 12); // tick 12 carries the new baseline
    expect(clock.rttMs).toBe(clock.timeOf(12) - 560);
  });
});
