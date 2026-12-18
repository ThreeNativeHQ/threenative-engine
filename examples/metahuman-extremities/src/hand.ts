import type { Digit } from "@threenative/metahuman/extremities";
import {
  type Vec,
  add,
  bounds,
  cross,
  ellipsoid,
  outside,
  rotate,
  roundCone,
  scale,
  smin,
  surfaceNets,
  unit,
} from "./sdf.js";

// A right hand held up in a fan, back to the camera. Millimetres in the dorsal hand chart that
// the vein routes use: x across (index knuckle -30, little +30), y from the wrist (0) to the
// knuckle row (75), z out of the back of the hand.

export interface IDigitChain {
  readonly id: Digit;
  /** Joint centres from the knuckle to the tip, millimetres. */
  readonly joints: readonly Vec[];
  readonly radii: readonly number[];
  /** Distal phalanx distal and dorsal unit directions. */
  readonly forward: Vec;
  readonly dorsal: Vec;
}

const Z: Vec = [0, 0, 1];
const rad = (degrees: number) => (degrees * Math.PI) / 180;

interface IFinger {
  readonly id: Digit;
  readonly knuckle: Vec;
  readonly lengths: readonly number[];
  readonly radii: readonly number[];
  /** Abduction toward the little finger and per-joint flexion toward the palm, degrees. */
  readonly splay: number;
  readonly flex: readonly number[];
}

const FINGERS: readonly IFinger[] = [
  {
    id: "index",
    knuckle: [-28, 74, 1],
    lengths: [42, 25, 19],
    radii: [9, 8.2, 7.4, 6.6],
    splay: -13,
    flex: [8, 10, 6],
  },
  {
    id: "middle",
    knuckle: [-9, 78, 1],
    lengths: [46, 29, 20],
    radii: [9.3, 8.5, 7.6, 6.8],
    splay: -2,
    flex: [8, 11, 6],
  },
  {
    id: "ring",
    knuckle: [9, 75, 1],
    lengths: [43, 28, 20],
    radii: [8.8, 8, 7.2, 6.5],
    splay: 9,
    flex: [9, 12, 7],
  },
  {
    id: "pinky",
    knuckle: [26, 68, 0],
    lengths: [34, 20, 18],
    radii: [7.8, 7, 6.4, 5.9],
    splay: 22,
    flex: [10, 12, 7],
  },
];

function finger({ id, knuckle, lengths, radii, splay, flex }: IFinger): IDigitChain {
  let forward: Vec = [Math.sin(rad(splay)), Math.cos(rad(splay)), 0];
  let dorsal = Z;
  const joints: Vec[] = [knuckle];
  lengths.forEach((length, j) => {
    const axis = unit(cross(forward, dorsal));
    forward = rotate(forward, axis, -rad(flex[j] as number));
    dorsal = rotate(dorsal, axis, -rad(flex[j] as number));
    joints.push(add(joints[j] as Vec, scale(forward, length)));
  });
  return { id, joints, radii, forward, dorsal };
}

function thumb(): IDigitChain {
  const joints: Vec[] = [[-25, 14, -5]];
  const radii = [11, 10.2, 9.2, 8.2];
  let forward = unit([-0.74, 0.62, -0.18]);
  const lengths = [40, 31, 25];
  const bends = [0, 9, 12];
  // The thumb is pronated about its own axis: its nail faces outward and toward the camera.
  let dorsal = unit(cross(cross(forward, unit([-0.62, -0.1, 0.78])), forward));
  lengths.forEach((length, j) => {
    const axis = unit(cross(forward, dorsal));
    forward = rotate(forward, axis, -rad(bends[j] as number));
    dorsal = rotate(dorsal, axis, -rad(bends[j] as number));
    joints.push(add(joints[j] as Vec, scale(forward, length)));
  });
  return { id: "thumb", joints, radii, forward, dorsal };
}

export const HAND_CHAINS: readonly IDigitChain[] = [thumb(), ...FINGERS.map(finger)];
const HAND_BOUNDS = HAND_CHAINS.map((chain) => bounds(chain.joints, chain.radii));

// A palmar pad under the distal phalanx keeps the nail side flatter than the pulp.
const PADS = HAND_CHAINS.map((chain) => {
  const last = chain.joints.length - 1;
  const tip = chain.joints[last] as Vec;
  const dip = chain.joints[last - 1] as Vec;
  const r = (chain.radii[last] as number) * 0.95;
  const centre = add(
    add(dip, scale(add(tip, scale(dip, -1)), 0.62)),
    scale(chain.dorsal, -0.3 * r),
  );
  return { centre, radii: [r, r, r] as Vec };
});

function digit(p: Vec, chain: IDigitChain, i: number) {
  let d = Number.POSITIVE_INFINITY;
  // Neighbouring phalanges taper at different angles, so a hard min meets in a shallow crease
  // that reads as a tonal step. The two distances stay close along the whole joint, so the blend
  // is wide: 0.8 mm rounds the crease and inflates the joint by at most 0.2 mm.
  for (let j = 0; j < chain.joints.length - 1; j++)
    d = smin(
      d,
      roundCone(
        p,
        chain.joints[j] as Vec,
        chain.joints[j + 1] as Vec,
        chain.radii[j] as number,
        chain.radii[j + 1] as number,
      ),
      0.8,
    );
  const pad = PADS[i] as (typeof PADS)[number];
  return smin(d, ellipsoid(p, pad.centre, pad.radii), 2.5);
}

const BASES: readonly Vec[] = [
  [-17, 6, 0],
  [-6, 6, 1],
  [6, 6, 1],
  [15, 6, 0],
];
const HEADS = FINGERS.map(({ knuckle }) => add(knuckle, [0, -1, 1.5]));
const WRIST_A: Vec = [0, 4, -1];
const WRIST_B: Vec = [0, -70, -2];
const wristPoint: [number, number, number] = [0, 0, 0];

export function handField(x: number, y: number, z: number) {
  const p: Vec = [x, y, z];
  // Forearm and wrist: an elliptical section, wider than deep.
  wristPoint[0] = x / 1.42;
  wristPoint[1] = y;
  wristPoint[2] = z;
  let d = roundCone(wristPoint, WRIST_A, WRIST_B, 19, 21);
  // Palm: metacarpal shafts, knuckle heads and the thenar and hypothenar eminences.
  for (let i = 0; i < FINGERS.length; i++) {
    d = smin(d, roundCone(p, BASES[i] as Vec, (FINGERS[i] as IFinger).knuckle, 10.5, 9), 9);
    d = smin(d, ellipsoid(p, HEADS[i] as Vec, [7.5, 6.5, 6]), 5);
  }
  d = smin(d, ellipsoid(p, [-1, 38, -4], [36, 36, 12]), 10);
  d = smin(d, ellipsoid(p, [-27, 24, -10], [15, 23, 12]), 8);
  d = smin(d, ellipsoid(p, [28, 32, -8], [11, 30, 10]), 8);
  for (let i = 0; i < HAND_CHAINS.length; i++) {
    const chain = HAND_CHAINS[i] as IDigitChain;
    const blend = chain.id === "thumb" ? 9 : 4.5;
    if (outside(p, HAND_BOUNDS[i] as ReturnType<typeof bounds>) < d + blend)
      d = smin(d, digit(p, chain, i), blend);
  }
  return d;
}

export function buildHand() {
  return surfaceNets(handField, [-118, -72, -48], [62, 192, 24], 0.7);
}
