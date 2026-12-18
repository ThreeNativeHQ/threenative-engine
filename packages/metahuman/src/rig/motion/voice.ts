const sampleRate = 16_000;
const fps = 50;
const samplesPerFrame = sampleRate / fps;
const maxSamples = sampleRate * 600;
const maxChannelBytes = 16_384;
const maxChannels = 263;
const headerBytes = 16;
const magic = 0x55485631; // ASCII UHV1, followed by little-endian fields.

export interface ISpeechToFaceFrames {
  readonly channels: readonly string[];
  /** Frame-major weights in [0, 1], one frame per complete 320-sample PCM window. */
  readonly values: Float32Array;
}

export interface ISpeechToFaceProvider {
  solve(pcm: Float32Array): ISpeechToFaceFrames | Promise<ISpeechToFaceFrames>;
}

export interface IUhv1Clip {
  readonly channels: readonly string[];
  readonly fps: 50;
  readonly sampleCount: number;
  readonly frameCount: number;
  sample(timeSeconds: number): Float32Array;
}

function frameCountOf(sampleCount: number): number {
  return Math.floor(sampleCount / samplesPerFrame);
}

function validSampleCount(sampleCount: number): boolean {
  return sampleCount >= samplesPerFrame && sampleCount <= maxSamples;
}

function validChannels(channels: unknown): channels is string[] {
  if (!Array.isArray(channels) || channels.length > maxChannels) return false;
  for (const name of channels) {
    if (typeof name !== "string" || name.trim().length === 0) return false;
  }
  return new Set(channels).size === channels.length;
}

const envelopeProvider: ISpeechToFaceProvider = {
  solve(pcm) {
    const channels = ["jawOpen", "mouthFunnel"];
    const values = new Float32Array(frameCountOf(pcm.length) * channels.length);
    for (let frame = 0; frame < values.length / channels.length; frame++) {
      let energy = 0;
      let crossings = 0;
      let previous = 0;
      const start = frame * samplesPerFrame;
      for (let i = start; i < start + samplesPerFrame; i++) {
        const current = pcm[i] as number;
        energy += current * current;
        if (current >= 0 !== previous >= 0 && i > start) crossings++;
        previous = current;
      }
      const amplitude = Math.min(1, 3 * Math.sqrt(energy / samplesPerFrame));
      values[frame * 2] = amplitude;
      values[frame * 2 + 1] = amplitude * Math.max(0, 1 - crossings / 32);
    }
    return { channels, values };
  },
};

export async function bakeSpeechToFace(
  pcm: Float32Array,
  provider: ISpeechToFaceProvider = envelopeProvider,
): Promise<Uint8Array> {
  if (
    !(pcm instanceof Float32Array) ||
    !validSampleCount(pcm.length) ||
    !pcm.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1)
  ) {
    throw new Error("Expected 0.02–600 seconds of normalized mono 16 kHz Float32 PCM.");
  }
  const sampleCount = pcm.length;
  const result = await provider.solve(pcm);
  if (
    !result ||
    !validChannels(result.channels) ||
    !(result.values instanceof Float32Array) ||
    result.values.length !== frameCountOf(sampleCount) * result.channels.length ||
    !result.values.every((weight) => weight >= 0 && weight <= 1)
  ) {
    throw new Error("Invalid speech provider channels or weights.");
  }
  const { channels, values } = result;
  const names = new TextEncoder().encode(JSON.stringify(channels));
  if (names.length > maxChannelBytes)
    throw new Error("Speech provider channel table is too large.");
  const bytes = new Uint8Array(headerBytes + names.length + values.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, magic);
  view.setUint32(4, sampleCount, true);
  view.setUint32(8, names.length, true);
  view.setUint32(12, channels.length, true);
  bytes.set(names, headerBytes);
  const start = headerBytes + names.length;
  for (let i = 0; i < values.length; i++) {
    const scaled = Math.fround((values[i] as number) * 65535);
    const lower = Math.floor(scaled);
    const nearest = scaled - lower === 0.5 ? lower + (lower % 2) : Math.round(scaled);
    view.setUint16(start + i * 2, nearest, true);
  }
  return bytes;
}

export function readUhv1(bytes: Uint8Array): IUhv1Clip {
  if (bytes.length < headerBytes) throw new Error("Truncated UHV1 header.");
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleCount = header.getUint32(4, true);
  const size = header.getUint32(8, true);
  const width = header.getUint32(12, true);
  const frameCount = frameCountOf(sampleCount);
  const start = headerBytes + size;
  if (
    header.getUint32(0) !== magic ||
    !validSampleCount(sampleCount) ||
    size > maxChannelBytes ||
    width > maxChannels ||
    bytes.length !== start + frameCount * width * 2
  ) {
    throw new Error("Invalid UHV1 header or payload length.");
  }
  let names: unknown;
  try {
    names = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(headerBytes, start)),
    );
  } catch {
    throw new Error("Invalid UHV1 channel table.");
  }
  if (!validChannels(names) || names.length !== width)
    throw new Error("Invalid UHV1 channel table.");
  const payload = new DataView(Uint8Array.from(bytes.subarray(start)).buffer);
  return {
    channels: Object.freeze(names),
    fps,
    sampleCount,
    frameCount,
    sample(timeSeconds) {
      if (!Number.isFinite(timeSeconds)) throw new Error("Invalid UHV1 sample time.");
      const frame = Math.max(0, Math.min(frameCount - 1, timeSeconds * fps));
      const left = Math.floor(frame);
      const right = Math.min(left + 1, frameCount - 1);
      const values = new Float32Array(width);
      for (let i = 0; i < width; i++) {
        const a = payload.getUint16((left * width + i) * 2, true);
        const b = payload.getUint16((right * width + i) * 2, true);
        values[i] = (a + (b - a) * (frame - left)) / 65535;
      }
      return values;
    },
  };
}
