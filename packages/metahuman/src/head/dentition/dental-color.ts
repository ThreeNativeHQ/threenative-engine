import { MathUtils } from "three";

/** Linear color multipliers for regional stain and the gingival margin. */
export function enamelTint(
  level: number,
  side: number,
  distance: number,
  x: number,
  amount: number,
) {
  const smooth = MathUtils.smoothstep;
  const edge = smooth(Math.abs(side), 0.46, 0.93);
  const core =
    smooth(level + 0.014 * Math.cos(8.7 * side + x * 0.14), -0.017, 0.213) * (1 - 0.32 * edge);
  const depth = 0.43 + 0.55 * core - 0.11 * edge;
  const neck = 1 - smooth(distance, 0.025, 1.31);
  const bridge = 0.5 * (1 - smooth(distance, 0.05, 0.67));
  const risk =
    0.2 * (1 - smooth(distance, 0.15, 1.35)) +
    0.79 * smooth(level, 0.076, 0.856) +
    0.12 * smooth(Math.abs(side), 0.48, 0.98);
  const stain = amount ** 0.27 * smooth(risk, 0.48 * (1 - amount), 0.85 + 0.11 * amount);
  const tint = (edge: number, body: number, warm: number, bounce: number, plaque: number) =>
    MathUtils.lerp(MathUtils.lerp(edge, body, depth) * (1 + warm * neck), bounce, bridge) *
    MathUtils.lerp(1, plaque, stain);
  return [
    tint(0.834, 1.045, 0.016, 0.87, 0.91),
    tint(0.912, 1.003, -0.079, 0.52, 0.74),
    tint(0.987, 0.969, -0.22, 0.37, 0.4),
  ] as const;
}

export function gingivaTint(side: number, distance: number) {
  const contact = 1 - MathUtils.smoothstep(distance, 0.075, 1.07);
  const root = 1 + 0.067 * (1 - side);
  return [
    root * (1 + 0.095 * contact),
    root * (1 + 0.22 * contact),
    root * (1 + 0.18 * contact),
  ] as const;
}
