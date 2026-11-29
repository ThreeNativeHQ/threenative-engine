// Generated sound: the three clips are maths written into an `AudioBuffer`, so the kit ships no
// sound file and the game plays muted without a single asset. Every frequency is a whole number of
// cycles in the one-second loop, so the join is exact. The engine bed is pitched live by
// `engine.ts`; a recording is not tonal enough to pitch, a sum of harmonics is.
const RATE = 44100;

/** A seeded draw, so two runs make the same clip. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Scales a clip to a peak, so the mix law in `engine.ts` is the only level control. */
function normalise(samples: Float32Array, peak: number): Float32Array {
  let loudest = 0;
  for (const value of samples) loudest = Math.max(loudest, Math.abs(value));
  const scale = loudest === 0 ? 0 : peak / loudest;
  for (let index = 0; index < samples.length; index += 1)
    samples[index] = (samples[index] ?? 0) * scale;
  return samples;
}

/**
 * The engine bed: a 42 Hz firing rate and its harmonics with a four-cylinder lope. 42 Hz is the
 * firing rate at playback rate 1, and `engineRate` takes it to about 90 Hz at the rev limit.
 */
function engine(): Float32Array {
  const out = new Float32Array(RATE);
  for (let index = 0; index < RATE; index += 1) {
    const time = index / RATE;
    let body = 0;
    // A golden-angle phase spread keeps the partials from summing into a click each period.
    for (let k = 1; k <= 24; k += 1)
      body += Math.sin(2 * Math.PI * k * 42 * time + k * 2.399963229728653) / k ** 0.8;
    const lope = 0.74 + 0.26 * Math.sin(2 * Math.PI * 11 * time);
    out[index] = Math.tanh(1.5 * (0.42 * body * lope + 0.3 * Math.sin(2 * Math.PI * 22 * time)));
  }
  return normalise(out, 0.7);
}

/** The tyre squeal: a narrow 1 250 Hz tone with vibrato over a bed of 800 to 3 400 Hz partials. */
function squeal(): Float32Array {
  const draw = lcg(0x5eed);
  const partials = Array.from({ length: 24 }, () => ({
    hz: 800 + Math.floor(draw() * 2600),
    phase: draw() * Math.PI * 2,
  }));
  const out = new Float32Array(RATE);
  for (let index = 0; index < RATE; index += 1) {
    const time = index / RATE;
    let grit = 0;
    for (const { hz, phase } of partials) grit += Math.sin(2 * Math.PI * hz * time + phase);
    const tone = Math.sin(2 * Math.PI * 1250 * time + (40 / 3) * Math.cos(2 * Math.PI * 3 * time));
    const swell = 0.78 + 0.22 * Math.sin(2 * Math.PI * 2 * time - Math.PI / 2);
    out[index] = swell * (0.18 * grit + 0.22 * tone);
  }
  return normalise(out, 0.62);
}

/** The nitro burst: a falling pressure sweep under a hiss, a valve opening and a tank emptying. */
function nitro(): Float32Array {
  const draw = lcg(0x9e37);
  const out = new Float32Array(Math.floor(RATE * 0.7));
  let phase = 0;
  let last = 0;
  for (let index = 0; index < out.length; index += 1) {
    const time = index / RATE;
    const white = draw() * 2 - 1;
    const hiss = white - last;
    last = white;
    phase += (2 * Math.PI * (900 * Math.exp(-time * 3.4) + 120)) / RATE;
    out[index] =
      Math.min(1, time / 0.01) * Math.exp(-time * 5.2) * (0.55 * Math.sin(phase) + 0.45 * hiss);
  }
  return normalise(out, 0.66);
}

export const CLIPS = { engine, nitro, squeal } as const;

/** The clip as an `AudioBuffer` of the bus's own context, on every runtime that has `createBuffer`. */
export function synthClip(
  context: { createBuffer(channels: number, length: number, rate: number): AudioBuffer },
  name: keyof typeof CLIPS,
): AudioBuffer {
  const samples = CLIPS[name]();
  const buffer = context.createBuffer(1, samples.length, RATE);
  buffer.getChannelData(0).set(samples);
  return buffer;
}
