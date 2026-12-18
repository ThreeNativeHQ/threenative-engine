import { MathUtils } from "three";
import { smooth } from "../dna/mesh.js";
import { type IExtremityControls, controlsFor, fingers, toes } from "./controls.js";

const { clamp } = MathUtils;
export type DigitAngles = Readonly<Record<string, readonly [number, number, number]>>;
const openingByPose: Readonly<Record<string, number>> = {
  t: 0.88,
  study: 0.38,
  relaxed: 0.38,
  reach: 0.75,
  squat: 0.56,
  contrapposto: 0.21,
};

// When an inward splay reaches its neighbour, let the adjacent free rays
// follow. Keep explicitly keyed rays authoritative. The ratio compensates
// for the different phalanx lengths, so the tip gap remains nearly constant.
function support(angles: number[], lengths: number[], slack: number) {
  const projected = angles.slice();
  for (const [index, value] of angles.entries()) {
    if (!value) continue;
    const direction = Math.sign(value);
    let displacement = Math.abs(value) * (lengths[index] as number);
    for (let i = index + direction; i >= 0 && i < angles.length; i += direction) {
      if (angles[i] as number) break;
      displacement -= slack * Math.min(lengths[i] as number, lengths[index] as number);
      if (displacement <= 0) break;
      if (Math.abs(projected[i] as number) * (lengths[i] as number) < displacement)
        projected[i] = (direction * displacement) / (lengths[i] as number);
    }
  }
  return projected;
}

// A spread pushes a chain of neighbours until the end of the foot.
// Resist it continuously with the strongest opposing request in its path.
// A tiny angle crossing zero must never switch a whole chain on or off.
function toeSupport(angles: number[]) {
  const result = angles.map((angle, i) => {
    if (!angle) return 0;
    const direction = Math.sign(angle);
    let opposing = 0;
    for (let j = i + direction; j >= 0 && j < angles.length; j += direction) {
      opposing = Math.max(opposing, -direction * (angles[j] as number));
    }
    return angle * smooth(Math.abs(angle), 0, opposing);
  });
  // Opposing requests cancel at equal strength. The remaining pushes
  // cannot cross, so a sweep each way preserves the original tip clearance.
  for (let i = 1; i < result.length; i++) {
    if ((result[i - 1] as number) > 0)
      result[i] = Math.max(result[i] as number, 1.23 * (result[i - 1] as number));
  }
  for (let i = result.length - 2; i >= 0; i--) {
    if ((result[i + 1] as number) < 0)
      result[i] = Math.min(result[i] as number, 1.3 * (result[i + 1] as number));
  }
  return result;
}

// Positive Z curls fingers toward the palm and lifts toes off the sole.
// The two phalanges of a toe use opposite signs for extension and flexion.
/**
 * Map controls to mirrored local joint rotations in degrees.
 * @requires npm i @threenative/metahuman
 * @situation Compose hand gestures and toe curl over an existing skeletal pose.
 * @example const hand = digitAngles({ left: { grip: 90 } });
 */
export function digitAngles(
  settings: IExtremityControls = {},
  base: DigitAngles = {},
  poseId = "",
  amount = 1,
): DigitAngles {
  const result = { ...base };
  let dirty = false;
  for (const [side, tag] of [
    ["left", "_l"],
    ["right", "_r"],
  ] as const) {
    const c = controlsFor(settings, side, "pose");
    if (!c) continue;
    if (c.pinch as number) {
      const target = {
        thumbSpread: 7,
        thumbRoll: -15,
        thumbBase: 9,
        thumbIp: 7,
        thumbMcp: 9,
        indexMcp: 30,
        indexPip: 53,
        indexDip: 17,
        middleMcp: 10,
        ringMcp: 14,
        pinkyMcp: 18,
        palmCup: 24,
      };
      for (const [key, value] of Object.entries(target))
        c[key] = (c[key] as number) + value * (c.pinch as number) * 0.01;
    }
    function add(name: string, x: number, y: number, z: number) {
      if (!x && !y && !z) return;
      const key = name + tag;
      const prior = result[key];
      result[key] = [x + (prior?.[0] ?? 0), y + (prior?.[1] ?? 0), z + (prior?.[2] ?? 0)];
      dirty = true;
    }
    add("hand", c.wristTurn as number, c.wristDeviation as number, c.wristFlex as number);
    const grip = (c.grip as number) / 100;
    const spread = (c.fingerSpread as number) / 100;
    const cup = (c.palmCup as number) / 100;
    const opp = Math.max((c.opposition as number) / 100, 0.9 * grip);
    // Lead the curling index slightly, then settle over the index once
    // its distal pad has passed the thumb on the way into a fist.
    const arc = 4.25 * smooth(0.59, 0.76, grip) * smooth(0.99, 0.87, grip);
    add(
      "thumb_01",
      (c.thumbRoll as number) - 24 * opp,
      (c.thumbSpread as number) + 19 * opp + 4.2 * grip * grip + arc,
      (c.thumbBase as number) + 14 * opp,
    );
    add("thumb_02", 0, 0, (c.thumbMcp as number) + 9 * grip + 13 * opp);
    add("thumb_03", 0, 0, (c.thumbIp as number) + 14 * grip + 5 * opp);
    const close = smooth(0.74, 1, grip);
    const ease = (openingByPose[poseId] ?? 0) * amount;
    const tilts = support(
      fingers.slice(1).map((id) => -(c[`${id}Spread`] as number)),
      [88, 96, 92, 70],
      1.85,
    );
    for (let k = 1; k < fingers.length; k++) {
      const id = fingers[k] as "thumb" | "index" | "middle" | "ring" | "pinky";
      const i = k - 1;
      // Keep the grip consistent across base poses with pre-opened hands.
      const opening =
        ease *
        Math.min(
          1,
          Math.max(
            grip * 3,
            Math.abs(c[`${id}Mcp`] as number) / 18,
            Math.abs(c[`${id}Pip`] as number) / 22,
          ),
        );
      add(
        `${id}_metacarpal`,
        0,
        0,
        (c[`${id}Base`] as number) + ([0, 1, 6, 11][i] as number) * cup,
      );
      add(
        `${id}_01`,
        (c[`${id}Roll`] as number) + ([-1, 0, 1, 6][i] as number) * close,
        -(tilts[i] as number) +
          ([11, 3, -5, -15][i] as number) * (spread + grip * 0.46 + 0.08 * close),
        (c[`${id}Mcp`] as number) +
          ([45, 45, 43, 42][i] as number) * grip +
          ([4, 5, 4, 4][i] as number) * close +
          opening * ([10, 15, 18, 12][i] as number),
      );
      add(
        `${id}_02`,
        0,
        0,
        (c[`${id}Pip`] as number) +
          ([62, 57, 53, 57][i] as number) * grip +
          16 * close +
          opening * ([15, 20, 25, 20][i] as number),
      );
      add(
        `${id}_03`,
        0,
        0,
        (c[`${id}Dip`] as number) +
          ([40, 44, 42, 41][i] as number) * grip +
          16 * close +
          opening * ([3, 4, 5, 4][i] as number),
      );
    }
    add("foot", c.ankleTurn as number, c.ankleRoll as number, c.ankleFlex as number);
    add("ball", c.ballRoll as number, c.ballTurn as number, c.ballFlex as number);
    const curl = (c.toeCurl as number) / 100;
    const fan = (c.toeFan as number) / 100;
    const lift = (c.toeLift as number) / 100;
    const splays = toeSupport(toes.map((id) => c[`${id}Spread`] as number));
    let flex = 0;
    for (const id of toes) {
      const base = Math.abs(c[`${id}Mtp`] as number);
      const tip = Math.abs(c[`${id}Ip`] as number);
      // A light individual tap leaves all other rays still. In deep flexion
      // the toes fan just enough to clear adjacent pads.
      const action = smooth(11, 18, Math.max(base, tip)) * Math.max(base / 42, tip / 30);
      flex = Math.max(flex, action, Math.abs(c[`${id}Roll`] as number) / 12);
    }
    const room = 0.62 * Math.min(1, flex);
    for (const [i, id] of toes.entries()) {
      // The gesture and individual joint sliders share a flexion budget.
      // Unbounded stacking can drive a folded ray back through the sole.
      const mtp =
        (c[`${id}Mtp`] as number) +
        ([37, 35, 32, 28, 24][i] as number) * lift -
        ([16, 20, 21, 22, 23][i] as number) * curl;
      const ip = (c[`${id}Ip`] as number) + ([20, 30, 33, 35, 35][i] as number) * curl - 4 * lift;
      add(
        `${id}_01`,
        c[`${id}Roll`] as number,
        (splays[i] as number) +
          ([-9, -4, 0, 5, 11][i] as number) *
            Math.max(0, fan + 0.33 * Math.abs(curl) + 0.45 * lift + room),
        clamp(mtp, i ? -23 : -32, 63),
      );
      add(`${id}_02`, 0, 0, -clamp(ip, -20, [60, 43, 43, 42, 37][i] as number));
    }
  }
  return dirty ? result : base;
}
