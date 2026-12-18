import { smooth } from "../../dna/mesh.js";
import type { IBodyBindFrame } from "../pipeline.js";

export const profileOffsets = {
  waistDepth: ["Waist forward", -22, 22],
  lumbarCurve: ["Lumbar arch", -14, 14],
  thighDepth: ["Upper thigh forward", -20, 20],
  seatBlend: ["Seat to thigh", -12, 12],
  shoulderDepth: ["Shoulder forward", -16, 16],
  shoulderRoot: ["Shoulder attachment", -10, 12],
  neckBlend: ["Nape transition", -10, 10],
} as const;

export type BodyProfileControls = Partial<Record<keyof typeof profileOffsets, number>>;

const bell = (x: number, r: number) => Math.exp(-((x / r) ** 2));
// Work in the unposed body. Use the same centerline field for skin and
// joints, but keep the local rear surface corrections off the skeleton.
export function profileField(rest: IBodyBindFrame, config: BodyProfileControls) {
  if (
    !(Object.keys(profileOffsets) as (keyof typeof profileOffsets)[]).some(
      (id) => config[id] as number,
    )
  )
    return;
  function value(id: keyof typeof profileOffsets) {
    const [, min, max] = profileOffsets[id];
    const v = (config[id] as number) ?? 0;
    if (!Number.isFinite(v) || v < min || v > max)
      throw new RangeError(`Invalid profile control ${id}`);
    return v;
  }
  const waist = value("waistDepth");
  const arch = value("lumbarCurve");
  const thigh = value("thighDepth");
  const seat = value("seatBlend");
  const shoulder = value("shoulderDepth");
  const root = value("shoulderRoot");
  const nape = value("neckBlend");
  const height = (id: string) =>
    (rest.joints[3 * (rest.jointNames?.indexOf(id) ?? -1) + 1] as number) * 1000;
  const hip = height("thigh_l");
  const leg = hip - height("calf_l");
  const trunk = height("neck_01") - hip;
  if (!(leg > 100 && trunk > 150)) return;
  return (y: number, z: number, arm: number, ax: number, ay: number, joint: boolean) => {
    const core = 1 - arm;
    const up = (y - hip) / trunk;
    const down = (hip - y) / leg;
    let dz = shoulder * arm;
    if (waist) dz += waist * core * bell(up - 0.18, 0.15);
    if (thigh) dz += thigh * core * bell(down - 0.44, 0.22);
    if (!joint) {
      const rear = smooth(4, -67, z);
      if (arch) dz += arch * rear * core * bell(up - 0.29, 0.21);
      if (seat) dz -= seat * rear * core * bell(down - 0.3, 0.115) * smooth(0.008, 0.07, ax);
      if (nape) dz -= nape * rear * bell(ay - 1.416, 0.052) * smooth(0.16, 0.055, ax);
      if (root)
        dz += root * bell(ax - 0.16, 0.066) * bell(ay - 1.355, 0.075) * Math.tanh((z + 15) / 40);
    }
    return dz;
  };
}
