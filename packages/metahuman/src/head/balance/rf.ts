import { HEAD, type HeadControls, type IFaceArchive } from "../archive.js";
import type { IHeadSculptFrame, IHeadSculptSettings } from "../index.js";
import { headIndex } from "../indexed.js";
import { folded } from "../tissue/folds.js";
import { type HeadRatios, proportions, rfTargets, studioTargets } from "./geometry.js";
import { type Bounds, balanceStep, clamp, dot } from "./solver.js";

const controls = [
  "globeOut",
  "canthalSpan",
  "alarSpan",
  "wingFlare",
  "lipSpan",
  "cornerSpan",
  "angleSpan",
  "jawFlare",
  "boneSpan",
  "nasalDrop",
  "septum",
  "tipBase",
  "tipLift",
  "lipLevel",
  "cornerRise",
  "sealArc",
] as const;
const poses: readonly HeadControls[] = [
  {},
  { eyeBlinkL: 1, eyeBlinkR: 1 },
  { mouthCornerPullL: 1, mouthCornerPullR: 1 },
  { jawOpen: 0.65 },
];
const keys = Object.keys(rfTargets) as (keyof HeadRatios)[];

export interface IHeadBalanceOptions {
  /** A saved snapshot can be supplied as six measured ratios. */
  readonly target?: "rf" | "studio" | HeadRatios;
  readonly strength?: number;
}
export interface IHeadBalanceResult {
  readonly settings: IHeadSculptSettings;
  readonly target: HeadRatios;
  readonly ratios: HeadRatios;
  readonly initialError: number;
  readonly error: number;
  readonly pinErrorMm: number;
}

/**
 * Solve six RF head proportions with bounded anatomy edits and a four-pose motion guard.
 * @requires npm i @threenative/metahuman
 * @situation balance facial landmarks while keeping precision pins and expression triangles safe
 * @example const result = balanceHeadProportions(archive, sculpt, settings, { target: "rf" });
 */
export function balanceHeadProportions(
  data: IFaceArchive,
  sculpt: { fit(settings?: IHeadSculptSettings): IHeadSculptFrame },
  settings: IHeadSculptSettings = {},
  options: IHeadBalanceOptions = {},
): IHeadBalanceResult {
  const mirror = data.mirror;
  if (!mirror || mirror.length !== HEAD)
    throw new Error("RF balance requires FACE mirror landmarks");
  if (!data.rig || poses.some((pose) => Object.keys(pose).some((key) => !data.raw.includes(key))))
    throw new Error("RF balance requires a FACE motion rig with blink, smile and jaw controls");
  const strength = options.strength ?? 1;
  const requested =
    options.target === "studio"
      ? studioTargets
      : options.target === "rf" || options.target === undefined
        ? rfTargets
        : options.target;
  if (
    !Number.isFinite(strength) ||
    strength < 0 ||
    strength > 1 ||
    keys.some((key) => !Number.isFinite(requested[key]) || requested[key] <= 0)
  )
    throw new Error("Invalid RF balance target or strength");
  function evaluate(head: IHeadSculptSettings, expressions: HeadControls) {
    return sculpt.fit({ ...head, expressions }).positions;
  }
  const references = poses.map((pose) => evaluate(settings, pose));
  const start = proportions(headIndex(references, 0), mirror);
  const target = { ...requested };
  for (const key of keys) target[key] = start[key] + strength * (requested[key] - start[key]);
  const pins = new Set(settings.pins);
  if (settings.precision?.strength !== 0)
    for (const id of Object.keys(settings.precision?.points ?? {})) pins.add(Number(id));
  if (Array.from(pins).some((id) => !Number.isSafeInteger(id) || id < 0 || id >= HEAD))
    throw new Error("Invalid RF pin index");

  const left = controls.map((key) => settings.anatomy?.left?.[key] ?? 0);
  const right = controls.map((key) => settings.anatomy?.right?.[key] ?? 0);
  const bounds = controls.map((_, i): Bounds => {
    const l = headIndex(left, i);
    const r = headIndex(right, i);
    if (!Number.isFinite(l) || !Number.isFinite(r) || Math.abs(l) > 100 || Math.abs(r) > 100)
      throw new Error("Invalid RF anatomy control");
    return [-100 - Math.min(l, r), 100 - Math.max(l, r)];
  });
  function adjusted(x: Float64Array): IHeadSculptSettings {
    const anatomy = { left: { ...settings.anatomy?.left }, right: { ...settings.anatomy?.right } };
    controls.forEach((key, i) => {
      const value = headIndex(x, i);
      if (!value) return;
      anatomy.left[key] = headIndex(left, i) + value;
      anatomy.right[key] = headIndex(right, i) + value;
    });
    return { ...settings, anatomy };
  }
  const residual = (ratios: HeadRatios) =>
    Float64Array.from(keys, (key) => 1000 * (target[key] - ratios[key]));
  function guard(candidate: IHeadSculptSettings, neutral: Float32Array) {
    let error = 0;
    for (const [i, pose] of poses.entries()) {
      const before = headIndex(references, i);
      const after = i === 0 ? neutral : evaluate(candidate, pose);
      if (
        after.length !== before.length ||
        !after.every(Number.isFinite) ||
        folded(data.triangles, before, after)
      )
        return Number.POSITIVE_INFINITY;
      for (const id of pins) {
        const j = 3 * id;
        error = Math.max(
          error,
          1000 *
            Math.hypot(
              headIndex(after, j) - headIndex(before, j),
              headIndex(after, j + 1) - headIndex(before, j + 1),
              headIndex(after, j + 2) - headIndex(before, j + 2),
            ),
        );
      }
      if (error >= 0.1) return Number.POSITIVE_INFINITY;
    }
    return error;
  }

  let x = new Float64Array(controls.length);
  let ratios = start;
  let loss = residual(ratios);
  let cost = dot(loss, loss);
  const initialError = Math.sqrt(cost / keys.length) / 1000;
  let pinErrorMm = 0;
  // Solve the coarse gesture first, then refresh the local response to refine it.
  for (const [iterations, probeSize] of [
    [8, 2],
    [6, 0.5],
  ] as const) {
    if (cost < 1e-4) break;
    const columns = controls.map((_, i) => {
      const value = headIndex(x, i);
      const [low, high] = headIndex(bounds, i);
      const probe = x.slice();
      const delta = high - value >= probeSize ? probeSize : clamp(low - value, -probeSize, 0);
      if (!delta) return new Float64Array(keys.length);
      probe[i] = value + delta;
      const response = residual(proportions(evaluate(adjusted(probe), {}), mirror));
      return response.map((v, k) => (headIndex(loss, k) - v) / delta);
    });
    for (let iteration = 0; iteration < iterations && cost >= 1e-4; iteration++) {
      const direction = balanceStep(columns, loss, x, bounds);
      let accepted = false;
      for (const step of [1, 0.5, 0.25, 0.125, 0.0625]) {
        const trial = x.map((v, i) => {
          const [low, high] = headIndex(bounds, i);
          return clamp(v + step * headIndex(direction, i), low, high);
        });
        const candidate = adjusted(trial);
        const neutral = evaluate(candidate, {});
        const next = proportions(neutral, mirror);
        const error = residual(next);
        const nextCost = dot(error, error);
        if (nextCost >= cost - 1e-7) continue;
        const drift = guard(candidate, neutral);
        if (!Number.isFinite(drift)) continue;
        x = trial;
        ratios = next;
        loss = error;
        cost = nextCost;
        pinErrorMm = drift;
        accepted = true;
        break;
      }
      if (!accepted) break;
    }
  }
  return {
    settings: x.some((v) => v !== 0) ? adjusted(x) : settings,
    ratios,
    target,
    initialError,
    error: Math.sqrt(cost / keys.length) / 1000,
    pinErrorMm,
  };
}
