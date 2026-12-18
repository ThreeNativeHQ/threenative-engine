import type { IDigitChain } from "./hand.js";
import {
  type Vec,
  add,
  bounds,
  cross,
  dot,
  ellipsoid,
  outside,
  rotate,
  roundCone,
  scale,
  smin,
  sub,
  surfaceNets,
  unit,
} from "./sdf.js";

// One foot in the canonical millimetre chart the dorsal relief and vein routes use: x is the
// distance from the body midline, y height above the floor, z forward from the ankle.

const toe = (
  id: IDigitChain["id"],
  joints: readonly Vec[],
  radii: readonly number[],
): IDigitChain => {
  const forward = unit(sub(joints[joints.length - 1] as Vec, joints[joints.length - 2] as Vec));
  const dorsal = unit(cross(cross(forward, [0, 1, 0]), forward));
  return { id, joints, radii, forward, dorsal };
};

export const TOE_CHAINS: readonly IDigitChain[] = [
  toe(
    "bigtoe",
    [
      [138, 22, 150],
      [137, 16.5, 181],
      [136, 14.5, 204],
    ],
    [13, 11.8, 10.8],
  ),
  toe(
    "indextoe",
    [
      [161, 18, 156],
      [164, 12.5, 178],
      [166, 10.5, 191],
      [167, 10, 200],
    ],
    [8.6, 7.8, 7.4, 7.2],
  ),
  toe(
    "middletoe",
    [
      [176, 16, 148],
      [179, 10.5, 168],
      [181, 9.5, 180],
      [182, 9, 188],
    ],
    [8.1, 7.3, 6.9, 6.7],
  ),
  toe(
    "ringtoe",
    [
      [189, 15, 136],
      [192, 9.5, 154],
      [194, 9, 165],
      [195, 8.6, 172],
    ],
    [7.7, 6.9, 6.5, 6.3],
  ),
  toe(
    "littletoe",
    [
      [200, 14, 122],
      [203, 9, 138],
      [205, 8.5, 148],
      [206, 8.1, 155],
    ],
    [7.3, 6.5, 6.1, 5.9],
  ),
];

const TOE_BOUNDS = TOE_CHAINS.map((chain) => bounds(chain.joints, chain.radii));

export function footField(x: number, y: number, z: number) {
  const p: Vec = [x, y, z];
  let d = ellipsoid(p, [152, 34, -24], [30, 34, 37]);
  d = smin(d, roundCone(p, [141, 36, -12], [139, 25, 140], 21, 14), 16);
  d = smin(d, roundCone(p, [170, 27, -12], [197, 16, 118], 20, 10.5), 16);
  d = smin(d, roundCone(p, [152, 66, 4], [164, 30, 138], 29, 14), 18);
  // Leg above the ankle with both malleoli.
  d = smin(d, roundCone(p, [152, 58, -8], [151, 175, -12], 30, 34), 18);
  d = smin(d, ellipsoid(p, [178, 72, -9], [7, 9, 8]), 10);
  d = smin(d, ellipsoid(p, [126, 82, -2], [7, 10, 8]), 10);
  TOE_CHAINS.forEach((chain, i) => {
    if (outside(p, TOE_BOUNDS[i] as ReturnType<typeof bounds>) > d + 10) return;
    const head = chain.joints[0] as Vec;
    d = smin(
      d,
      ellipsoid(p, head, [chain.radii[0] as number, (chain.radii[0] as number) + 1, 10]),
      8,
    );
    let t = Number.POSITIVE_INFINITY;
    for (let j = 0; j < chain.joints.length - 1; j++)
      t = Math.min(
        t,
        roundCone(
          p,
          chain.joints[j] as Vec,
          chain.joints[j + 1] as Vec,
          chain.radii[j] as number,
          chain.radii[j + 1] as number,
        ),
      );
    d = smin(d, t, chain.id === "bigtoe" ? 5 : 3);
  });
  return d;
}

export function buildFoot() {
  return surfaceNets(footField, [105, -2, -66], [222, 212, 222], 0.78);
}

// Tiptoe: the rear foot turns about the oblique metatarsal-head axis while the leg turns back by
// the same angle about a parallel axis at the ankle, so the shin stays upright and the toes stay
// flat on the floor.
const BALL: Vec = [138, 20, 150];
const AXIS = unit(sub([200, 14, 122], BALL));
const AHEAD = unit(cross([0, 1, 0], AXIS));
const ANKLE: Vec = [152, 58, -8];
export const TIPTOE_DEGREES = 38;
const ANGLE = (TIPTOE_DEGREES * Math.PI) / 180;
const lift = (() => {
  // The heel must rise: pick the rotation sense that lifts it.
  const heel: Vec = [152, 0, -55];
  const up = add(rotate(sub(heel, BALL), AXIS, ANGLE), BALL);
  return up[1] > heel[1] ? 1 : -1;
})();
const ahead = (() => (dot(sub([167, 10, 200], BALL), AHEAD) > 0 ? AHEAD : scale(AHEAD, -1)))();

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The rear-foot and leg rotation angles for one rest point. */
function weights(p: Vec) {
  // A wide band spreads the bend over the ball instead of folding the dorsal skin.
  const rear = 1 - smooth(-40, 10, dot(sub(p, BALL), ahead));
  const leg = smooth(50, 78, p[1]);
  return { rear: lift * ANGLE * rear, leg: -lift * ANGLE * leg };
}

/** Pose a rest point; returns the posed point. */
export function tiptoe(p: Vec): Vec {
  const { rear, leg } = weights(p);
  const q = add(rotate(sub(p, ANKLE), AXIS, leg), ANKLE);
  return add(rotate(sub(q, BALL), AXIS, rear), BALL);
}

/** Rotate a rest-space direction with the pose at a rest point; `back` applies the inverse. */
export function tiptoeDirection(p: Vec, v: Vec, back = false): Vec {
  const { rear, leg } = weights(p);
  return rotate(v, AXIS, (back ? -1 : 1) * (rear + leg));
}
