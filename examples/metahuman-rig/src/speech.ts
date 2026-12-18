import {
  type ISpeechToFaceProvider,
  type IUhv1Clip,
  bakeSpeechToFace,
  readUhv1,
} from "@threenative/metahuman/rig";

const RATE = 16_000;
const WINDOW = RATE / 50;

/**
 * Four seconds of synthetic voiced speech at 16 kHz: a 130 Hz glottal pulse train through two
 * vowel formants, gated into syllables with pauses. Generated at runtime, so no audio is committed.
 */
export function syntheticSpeech(seconds = 4): Float32Array {
  const pcm = new Float32Array(Math.round(RATE * seconds));
  const vowels = [
    [730, 1090],
    [300, 2290],
    [570, 840],
    [440, 1020],
  ] as const;
  let phase = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / RATE;
    const syllable = Math.floor(t * 4.2);
    const local = t * 4.2 - syllable;
    const pause = syllable % 6 === 5;
    const gate = pause ? 0 : Math.sin(Math.PI * Math.min(1, local / 0.85)) ** 2;
    const [f1, f2] = vowels[syllable % vowels.length] as readonly [number, number];
    phase += (130 * (1 + 0.05 * Math.sin(t * 3))) / RATE;
    const pulse = phase % 1 < 0.08 ? 1 : 0;
    const voice = 0.6 * Math.sin(2 * Math.PI * f1 * t) + 0.4 * Math.sin(2 * Math.PI * f2 * t);
    pcm[i] = Math.max(-1, Math.min(1, 0.45 * gate * (0.5 * voice + 0.5 * pulse * voice)));
  }
  return pcm;
}

/**
 * A synthetic `ISpeechToFaceProvider`: per 20 ms window, the RMS envelope opens the jaw and the
 * low-zero-crossing (rounded vowel) share funnels the lips. It stands in for a BYO neural model.
 */
export const syntheticVisemes: ISpeechToFaceProvider = {
  solve(pcm) {
    const channels = ["jawOpen", "mouthFunnel"];
    const frames = Math.floor(pcm.length / WINDOW);
    const values = new Float32Array(frames * channels.length);
    for (let frame = 0; frame < frames; frame++) {
      let energy = 0;
      let crossings = 0;
      for (let i = frame * WINDOW; i < (frame + 1) * WINDOW; i++) {
        const sample = pcm[i] as number;
        energy += sample * sample;
        if (i > frame * WINDOW && sample >= 0 !== (pcm[i - 1] as number) >= 0) crossings++;
      }
      const open = Math.min(1, 4.5 * Math.sqrt(energy / WINDOW));
      values[frame * 2] = open;
      values[frame * 2 + 1] = open * Math.max(0, Math.min(1, 1.4 - crossings / 40));
    }
    return { channels, values };
  },
};

/** Bakes the synthetic speech through the provider into a UHV1 track and reads it back. */
export async function speechClip(): Promise<{ clip: IUhv1Clip; bytes: number }> {
  const track = await bakeSpeechToFace(syntheticSpeech(), syntheticVisemes);
  return { clip: readUhv1(track), bytes: track.byteLength };
}
