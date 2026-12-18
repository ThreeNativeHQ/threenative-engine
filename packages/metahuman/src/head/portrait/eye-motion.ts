import { lerp, random, sat, smooth } from "./surface.js";

// A shared clock for the pair. Targets are offsets in the native signed
// look channels. A separate blink stream keeps decisions about where to
// look independent of blink timing. Time is in seconds of visible preview.
/**
 * Advance seeded physiological saccades, blink, and pupil hippus in seconds.
 * @requires npm i @threenative/metahuman
 * @situation animate a portrait while preserving independent gaze and blink timing
 * @example const frame = eyeMotion(42)(1 / 60, { x: 0.3, y: 0 });
 */
export function eyeMotion(seed = 1) {
  const aim = random(seed);
  const lids = random(seed ^ 0xa45ce7);
  const phase = aim() * 6.28;
  let t = 0;
  let glance = 0.52;
  let nextMicro = 0.26;
  let lookAway = false;
  let blinkAt = 1.7 + lids() * 0.65;
  let x = 0;
  let y = 0;
  let fromX = 0;
  let fromY = 0;
  let toX = 0;
  let toY = 0;
  let start = 0;
  let duration = 0.09;
  let microX = 0;
  let microY = 0;
  let amplitude = 1;
  let speed = 1;
  let repeat = false;
  let blinkEnd = 0;
  let cursor = false;
  const frame = { x: 0, y: 0, blink: 0, squeeze: 0, pupil: 0 };
  function shift(u: number, v: number) {
    fromX = x;
    fromY = y;
    toX = u;
    toY = v;
    start = t;
    duration = 0.061 + 0.123 * Math.sqrt(Math.hypot(u - x, v - y));
  }
  return function step(dt: number, pointer?: { x: number; y: number }) {
    if (
      !Number.isFinite(dt) ||
      dt < 0 ||
      (pointer && (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)))
    )
      throw new RangeError("Invalid eye motion input");
    t += dt;
    if (pointer) {
      if (
        !cursor ||
        (Math.hypot(toX - pointer.x, toY - pointer.y) > 0.07 && t > start + duration + 0.04)
      ) {
        shift(pointer.x, pointer.y);
      } else if (t > start + duration) {
        const k = 1 - Math.exp(-dt * 14);
        toX = lerp(toX, pointer.x, k);
        toY = lerp(toY, pointer.y, k);
      }
      cursor = true;
    } else if (cursor || t >= glance) {
      // A short glance is generally followed by a longer fixation near
      // the authored direction. Occasionally inspect a second point.
      lookAway = !cursor && (!lookAway || aim() < 0.18);
      cursor = false;
      if (lookAway) {
        shift((aim() < 0.5 ? -1 : 1) * (0.135 + aim() * 0.245), aim() * 0.3 - 0.19);
        glance = t + 0.48 + 0.79 * aim();
      } else {
        shift((aim() - 0.5) * 0.058, (aim() - 0.5) * 0.042);
        glance = t + 1.08 + 1.85 * aim();
      }
    }
    const a = smooth(start, start + duration, t);
    x = lerp(fromX, toX, a);
    y = lerp(fromY, toY, a);
    if (t >= nextMicro) {
      microX = (aim() - 0.5) * 0.031;
      microY = (aim() - 0.5) * 0.024;
      nextMicro = t + 0.27 + aim() * 0.76;
    }
    const attenuation = Math.exp(-dt * 2.6);
    microX *= attenuation;
    microY *= attenuation;
    if (t >= blinkAt) {
      const double = !repeat && lids() < 0.11;
      speed = 0.88 + 0.25 * lids();
      amplitude = blinkEnd > 0 && !repeat && lids() < 0.13 ? 0.56 + 0.24 * lids() : 1;
      blinkEnd = blinkAt + 0.39 * speed;
      blinkAt = blinkEnd + (double ? 0.105 + 0.12 * lids() : 1.63 + 2.42 * lids() + 2.13 * lids());
      repeat = double;
    }
    const phaseTime = (t - blinkEnd) / speed + 0.39;
    // On slow frames a single tick can cross the entire contact interval.
    const b = phaseTime > 0.131 && phaseTime - dt / speed < 0.098 ? 0.131 : phaseTime;
    // Fast downstroke, brief contact, then a slower release with a tail.
    frame.blink = amplitude * blinkEnvelope(b);
    // The lower lid and cheek gather slightly later and relax more slowly.
    frame.squeeze = amplitude * smooth(0.022, 0.124, b) * (1 - smooth(0.15, 0.39, b));
    frame.x = x + microX + 0.0037 * Math.sin(t * 3.2 + phase) + 0.0022 * Math.sin(6.7 * t);
    frame.y = y + microY + 0.0031 * Math.sin(t * 4.7) + 0.002 * Math.cos(t * 2.3 + phase);
    frame.pupil =
      0.011 * Math.sin(2.35 * t + phase) +
      0.005 * Math.sin(4.85 * t) +
      0.008 * sat(Math.abs(x) * 3);
    return { ...frame };
  };
}

/**
 * Evaluate normalized eyelid closure at the authored blink phase.
 * @requires npm i @threenative/metahuman
 * @situation synchronize lid, wet line and eyelash articulation
 * @example blinkEnvelope(0.098); // 1
 */
export function blinkEnvelope(seconds: number): number {
  return (
    smooth(0, 0.098, seconds) *
    sat(1 - 0.91 * smooth(0.131, 0.302, seconds) - 0.09 * smooth(0.215, 0.39, seconds))
  );
}

/**
 * Combine seeded gaze and blink with caller-authored controls in the rig's declared channel set.
 * @requires npm i @threenative/metahuman
 * @situation drive HumanMetaHuman.setControls without writing missing rig channels
 * @example human.setControls(portraitEyeControls(human.controls.map(({ alias }) => alias), authored, frame));
 */
export function portraitEyeControls(
  channelNames: readonly string[],
  authored: Readonly<Record<string, number>>,
  frame: { x: number; y: number; blink: number; squeeze?: number },
): Record<string, number> {
  const result: Record<string, number> = { ...authored };
  const names = new Set(channelNames);
  const set = (channel: string, value: number): void => {
    if (names.has(channel)) result[channel] = sat(value);
  };
  for (const side of ["L", "R"]) {
    const close = `eyeBlink${side}`;
    const base = authored[close] ?? 0;
    const fraction = sat(frame.blink);
    for (const [low, high, delta] of [
      ["eyeLookLeft", "eyeLookRight", frame.x],
      ["eyeLookDown", "eyeLookUp", frame.y - 0.055 * fraction],
    ] as const) {
      const signed =
        (authored[high + side] ?? 0) - (authored[low + side] ?? 0) + delta * (1 - base);
      set(low + side, -signed);
      set(high + side, signed);
    }
    set(close, base + (1 - base) * fraction);
    for (const channel of ["eyeWiden", "eyeRelax", "eyeUpperLidUp", "eyeLowerLidDown"])
      set(channel + side, (authored[channel + side] ?? 0) * (1 - fraction));
    const effort = sat(frame.squeeze ?? 0) * (1 - base);
    for (const [channel, scale] of [
      ["eyeCheekRaise", 0.12],
      ["eyeSquintInner", 0.09],
    ] as const) {
      set(channel + side, lerp(authored[channel + side] ?? 0, 1, effort * scale));
    }
    set(
      `eyeLowerLidUp${side}`,
      lerp(authored[`eyeLowerLidUp${side}`] ?? 0, 1, effort * 0.16) * (1 - fraction),
    );
  }
  return result;
}
