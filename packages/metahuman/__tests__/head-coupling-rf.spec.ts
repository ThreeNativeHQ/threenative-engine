import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { loadMomentumBody } from "../src/body/index.js";
import { HEAD, JOINTS, LIDS } from "../src/head/archive.js";
import {
  type HeadControls,
  type IFaceArchive,
  balanceHeadProportions,
  createHeadCoupling,
  createHeadSculpt,
} from "../src/head/index.js";
import { headIndex } from "../src/head/indexed.js";
import { folded } from "../src/head/tissue/folds.js";

function face(
  points: ReadonlyArray<readonly [number, number, number, number]>,
  jointNames?: readonly string[],
): IFaceArchive {
  const anchor = new Float32Array(HEAD * 3);
  const native = new Float32Array((LIDS + 2144) * 3);
  const mask = new Float32Array(HEAD);
  const mirror = Uint16Array.from({ length: HEAD }, (_, i) => i);
  for (const [id, x, y, z] of points) {
    anchor.set([x / 1000, 1.6 + y / 1000, z / 1000], id * 3);
    native.set(
      anchor.subarray(id * 3, id * 3 + 3).map((v) => v * 100),
      id * 3,
    );
    mask[id] = 1;
  }
  const skinIds = new Uint16Array(LIDS + 2144);
  for (const [id, joint] of [
    [3896, 1],
    [3897, 2],
    [6135, 3],
    [6136, 4],
    [12691, 5],
  ] as const)
    skinIds[id] = joint;
  const mean = new Float32Array(JOINTS * 3 + native.length);
  mean.set(native, JOINTS * 3);
  return {
    anchor,
    native,
    mean,
    mask,
    mirror,
    jointNames,
    triangles: new Uint32Array(),
    bindOrigin: new Float32Array(JOINTS * 3),
    fit: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
    raw: ["eyeBlinkL", "eyeBlinkR", "mouthCornerPullL", "mouthCornerPullR", "jawOpen"],
    rig: {
      bindLocal: new Float32Array(JOINTS * 9),
      bindRot: Float32Array.from({ length: JOINTS * 9 }, (_, i) => Number((i % 9) % 4 === 0)),
      jointControlOffsets: Uint32Array.from({ length: 809 }, (_, i) => Math.min(5, i)),
      jointChannels: Uint16Array.of(10, 19, 28, 37, 46),
      jointValues: Float32Array.of(-0.15, -0.15, 0.18, 0.18, -0.45),
      psdRows: new Uint16Array(),
      psdCols: new Uint16Array(),
      psdValues: new Float32Array(),
    },
    patches: [],
    parents: new Int16Array(JOINTS),
    skinOffsets: Uint32Array.from({ length: LIDS + 2144 + 1 }, (_, i) => i),
    skinIds,
    skinWeights: new Float32Array(LIDS + 2144).fill(1),
  };
}

it("joins 27 reordered MHR joints and keeps the collar on the sculpted body", async () => {
  const body = await loadMomentumBody({
    bytes: new Uint8Array(readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url))),
  });
  const names = body.jointNames
    .slice(0, 27)
    .reverse()
    .concat(Array.from({ length: JOINTS - 27 }, (_, i) => `face-only-${i}`));
  const data = face(
    [
      [0, -22, -125, 20],
      [1, 22, -125, 20],
      [2, 60, 20, 100],
      [3, -60, 20, 100],
      [4, 0, 35, 110],
      [5, 0, -24, 120],
      [6, 0, 3, 100],
    ],
    names,
  );
  const coupling = createHeadCoupling(data, {
    jointNames: body.jointNames,
    landmarks: [
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 5],
    ],
    seam: [
      [0, 0],
      [1, 1],
    ],
  });
  const sculpt = createHeadSculpt(data);
  const head = sculpt.fit({
    headScale: 1.035,
    precision: { version: 1, points: { 0: [2, 0, 0] } },
  });
  for (const neckWidth of [0, 30, 65]) {
    const frame = body.evaluate({ neckWidth });
    // Register the synthetic FACE frame over four non-collinear points on the MHR target.
    const fitted = coupling.evaluate(frame, head);
    expect(fitted.sharedJoints).toBe(27);
    expect(fitted.positions.every(Number.isFinite)).toBe(true);
    expect(fitted.positions.subarray(0, 6)).toEqual(frame.positions.subarray(0, 6));
    expect(fitted.positions.subarray(6, 18)).not.toEqual(frame.positions.subarray(6, 18));
    expect(frame.positions.subarray(0, 6)).toEqual(fitted.positions.subarray(0, 6));
  }
});

it("reduces all six RF residuals on the real sculpt while guarding pins and four motion poses", () => {
  const points: [number, number, number, number][] = [
    [17148, 0, -38.4, 128],
    [12691, 0, -56.7, 119],
    [2977, 0, -87, 100],
    [999, 0, -110, 75],
    [998, 0, -77, 128],
  ];
  const pairs = [
    [3896, 39.5, 0, 100],
    [4009, 17, 0, 120],
    [11424, 14, -32, 121],
    [6135, 19, -57, 112],
    [5339, 46, -67, 48],
    [9921, 60, -17, 64],
  ] as const;
  for (const [id, x, y, z] of pairs) points.push([id, x, y, z], [id + 1, -x, y, z]);
  const db = face(points);
  for (const [id] of pairs) {
    db.mirror?.set([id + 1, id], id);
  }
  const data = { ...db, triangles: Uint32Array.of(3896, 4009, 9921, 6135, 12691, 998) };
  const sculpt = createHeadSculpt(data);
  const base = { precision: { version: 1 as const, points: { 999: [1, 0, 0] } } };
  expect(() => balanceHeadProportions({ ...data, rig: undefined }, sculpt, base)).toThrow(
    /motion rig/,
  );
  const fit = balanceHeadProportions(data, sculpt, base);
  expect(fit.error).toBeLessThan(fit.initialError);
  for (const [key, value] of Object.entries(fit.ratios)) {
    expect(Math.abs(value - fit.target[key as keyof typeof fit.target])).toBeLessThan(0.001);
  }
  const poses: HeadControls[] = [
    {},
    { eyeBlinkL: 1, eyeBlinkR: 1 },
    { mouthCornerPullL: 1, mouthCornerPullR: 1 },
    { jawOpen: 0.65 },
  ];
  const rest = sculpt.fit(base).positions;
  for (const [i, expressions] of poses.entries()) {
    const before = sculpt.fit({ ...base, expressions }).positions;
    const after = sculpt.fit({ ...fit.settings, expressions }).positions;
    if (i) expect(before).not.toEqual(rest);
    expect(folded(data.triangles, before, after)).toBe(false);
    expect(
      Math.hypot(...after.subarray(2997, 3000).map((v, i) => v - headIndex(before, 2997 + i))) *
        1000,
    ).toBeLessThan(0.1);
  }
});

it("backs off a rest-safe RF edit when blink collapses a triangle and restores authored expressions", () => {
  const points: [number, number, number, number][] = [
    [17148, 0, -40, 128],
    [12691, 0, -55, 119],
    [2977, 0, -87, 100],
    [996, 0, -100, 80],
    [997, 10, -100, 80],
    [998, 0, -90, 80],
    [3896, 39.5, 0, 100],
    [3897, -39.5, 0, 100],
    [4009, 17, 0, 120],
    [4010, -17, 0, 120],
    [11424, 14, -32, 121],
    [11425, -14, -32, 121],
    [6135, 19, -57, 112],
    [6136, -19, -57, 112],
    [5339, 46, -67, 48],
    [5340, -46, -67, 48],
    [9921, 60, -17, 64],
    [9922, -60, -17, 64],
  ];
  const db = face(points);
  for (const id of [3896, 4009, 11424, 6135, 5339, 9921]) db.mirror?.set([id + 1, id], id);
  const data = { ...db, triangles: Uint32Array.of(996, 997, 998) };
  const sculpt = createHeadSculpt(data);
  const authored = { expressions: { mouthCornerPullL: 0.23 } };
  const unguarded = balanceHeadProportions(data, sculpt, authored);
  const seen = new Set<string>();
  const guarded = balanceHeadProportions(
    data,
    {
      fit(settings) {
        const frame = sculpt.fit(settings);
        const expressions = settings?.expressions ?? {};
        const pose = Object.keys(expressions).join(",");
        seen.add(pose);
        if (expressions.eyeBlinkL === 1 && (settings?.anatomy?.left?.lipSpan ?? 0) > 8)
          frame.positions[998 * 3 + 1] = headIndex(frame.positions, 996 * 3 + 1);
        return frame;
      },
    },
    authored,
  );
  expect(seen).toEqual(
    new Set(["", "eyeBlinkL,eyeBlinkR", "mouthCornerPullL,mouthCornerPullR", "jawOpen"]),
  );
  expect(unguarded.settings.anatomy?.left?.lipSpan).toBeGreaterThan(8);
  expect(guarded.settings.anatomy?.left?.lipSpan).toBeLessThanOrEqual(8);
  expect(guarded.settings.expressions).toBe(authored.expressions);
});

it("removes a previous head sculpt from the four body landmarks before seating the next head", () => {
  const names = Array.from({ length: JOINTS }, (_, i) => `joint-${i}`);
  const data = face(
    [
      [0, -22, -125, 20],
      [1, 22, -125, 20],
      [2, 60, 20, 100],
      [3, -60, 20, 100],
      [4, 0, 35, 110],
      [5, 0, -24, 120],
    ],
    names,
  );
  const sculpt = createHeadSculpt(data);
  const rest = sculpt.fit();
  const previous = { ...rest, open: rest.open.slice() };
  for (let id = 2; id <= 5; id++) {
    previous.open[id * 3] = 1.18 * headIndex(rest.open, id * 3);
    previous.open[id * 3 + 1] = 1.6 + 1.18 * (headIndex(rest.open, id * 3 + 1) - 1.6);
  }
  const target = previous.open
    .slice(0, 18)
    .map((value, i) => value * 1.2 + (i % 3 === 1 ? -0.22 : 0.035));
  const coupling = createHeadCoupling(data, {
    jointNames: names.slice(0, 27),
    landmarks: [
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 5],
    ],
    seam: [
      [0, 0],
      [1, 1],
    ],
  });
  const joined = coupling.evaluate(
    { positions: target, joints: new Float32Array(27 * 3) },
    rest,
    previous,
  );
  expect(joined.bodyScale).toBeCloseTo(1.2, 5);
  expect(joined.positions.subarray(0, 6)).toEqual(target.subarray(0, 6));
  expect(headIndex(joined.positions, 6)).toBeCloseTo(0.06 * 1.2 + 0.035, 6);
});
