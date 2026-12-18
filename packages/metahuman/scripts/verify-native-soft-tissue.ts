import { Quaternion, Vector3 } from "three";
import { SoftTissue3D } from "../src/dynamics/soft-tissue.js";

interface ISoftTissueHost {
  step(cages: Float64Array, state: Float64Array, poses: Float64Array, reset: boolean): ArrayBuffer;
}

export function verifyNativeSoftTissue() {
  const runtime = globalThis as typeof globalThis & {
    __THREENATIVE_NATIVE__?: { metahuman: { softTissue: ISoftTissueHost } };
  };
  const host = runtime.__THREENATIVE_NATIVE__;
  const native = host?.metahuman.softTissue;
  if (!native) throw new Error("native soft-tissue binding missing");

  let calls = 0;
  const nativeHost = {
    metahuman: {
      softTissue: {
        step(...args: Parameters<ISoftTissueHost["step"]>) {
          calls++;
          return native.step(...args);
        },
      },
    },
  };
  const skin = Float32Array.of(-0.088, 1, 0.12, 0.095, 1, 0.12, 0.097, 0.98, 0.12);
  const patches = [
    {
      center: new Vector3(-0.088, 1, 0.12),
      firmness: 44,
      vertices: [{ vertex: 0, u: 0, h: 0.1, edge: 1 }],
    },
    {
      center: new Vector3(0.095, 1, 0.12),
      damping: 65,
      support: 25,
      preload: 0.7,
      vertices: [
        { vertex: 1, u: 0.1, h: 0, edge: 1 },
        { vertex: 2, u: 0.2, h: -0.3, edge: 0.8 },
      ],
    },
  ] as const;
  let maximum = 0;
  function compare(a: Float64Array | Float32Array, b: typeof a, start: number, count: number) {
    if (a.length !== b.length || start + count * 3 > a.length)
      throw new Error("soft-tissue trajectory size mismatch");
    for (let i = start; i < start + count * 3; i += 3) {
      const distance = Math.hypot(
        (a[i] as number) - (b[i] as number),
        (a[i + 1] as number) - (b[i + 1] as number),
        (a[i + 2] as number) - (b[i + 2] as number),
      );
      if (!(distance <= 0.00005)) throw new Error(`soft-tissue trajectory mismatch: ${distance} m`);
      maximum = Math.max(maximum, distance);
    }
  }
  try {
    for (const joint of ["spine_04", "pelvis"] as const) {
      runtime.__THREENATIVE_NATIVE__ = undefined;
      const reference = new SoftTissue3D(joint, skin, patches);
      runtime.__THREENATIVE_NATIVE__ = nativeHost;
      const candidate = new SoftTissue3D(joint, skin, patches);
      const rest = skin.slice();
      const nativeRest = skin.slice();
      reference.settle(rest);
      candidate.settle(nativeRest);
      compare(rest, nativeRest, 0, 3);
      const axis = new Vector3(0.15, 1, -0.2).normalize();
      function pose(sim: SoftTissue3D, tick: number, seek = false) {
        const t = tick / 180;
        const q = new Quaternion().setFromAxisAngle(axis, 0.45 * Math.sin(6 * t));
        const posed = skin.slice();
        sim.apply(
          posed,
          q,
          new Vector3(0.015 * Math.sin(4 * t), 0.19 * Math.abs(Math.sin(8 * t)), 0),
          t,
          seek,
        );
        const snapshot = sim.snapshot();
        if (snapshot === null) throw new Error("missing soft-tissue trajectory");
        return { posed, snapshot };
      }
      function compareTick(tick: number, seek = false) {
        const expected = pose(reference, tick, seek);
        const actual = pose(candidate, tick, seek);
        // Snapshot layout is pose header, then per side 27 goals and 27 (position, velocity) pairs.
        for (let side = 0; side < 2; side++)
          for (let node = 0; node < 27; node++)
            compare(expected.snapshot, actual.snapshot, 9 + side * 243 + 81 + node * 6, 1);
        compare(expected.posed, actual.posed, 0, 3);
        for (const stats of candidate.stats())
          if (
            stats.elements !== 48 ||
            !(Math.abs(1 - stats.volumeRatio) <= 0.02) ||
            !(stats.minJ > 0) ||
            !(stats.midlineGap >= 0)
          )
            throw new Error(
              `soft-tissue invariant failed at ${joint} tick ${tick}: ${JSON.stringify(stats)}`,
            );
        return actual;
      }
      for (let tick = 0; tick <= 180; tick++) compareTick(tick);
      const snapshot = candidate.snapshot();
      const next = compareTick(183);
      candidate.restore(snapshot);
      const resumed = pose(candidate, 183);
      if (
        resumed.snapshot.some((value, index) => value !== next.snapshot[index]) ||
        resumed.posed.some((value, index) => value !== next.posed[index])
      )
        throw new Error("native soft-tissue snapshot replay changed");
      compareTick(18, true);
      compareTick(17);
      compareTick(19);
    }
    if (calls < 362) throw new Error(`only ${calls} native soft-tissue calls observed`);
    let rejected = false;
    try {
      native.step(new Float64Array(), new Float64Array(), new Float64Array(), false);
    } catch (error) {
      rejected = String(error).includes("TN_NATIVE_SOFT_TISSUE_ARGUMENT");
    }
    if (!rejected) throw new Error("native soft-tissue accepted malformed input");
  } finally {
    runtime.__THREENATIVE_NATIVE__ = host;
  }
  return `soft-tissue XPBD parity passed (180 substeps per bilateral cage pair, max ${(maximum * 1000).toExponential(3)} mm)`;
}
