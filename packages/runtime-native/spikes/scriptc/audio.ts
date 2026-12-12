import type { Object3D } from "three";

declare function playerAudioDecode(bytes: Uint8Array): number;
declare function playerAudioBus(): number;
declare function playerAudioPlay(
  bus: number,
  buffer: number,
  loop: boolean,
  volume: number,
  rate: number,
): number;
declare function playerAudioLevel(bus: number, volume: number, fade: number): void;
declare function playerAudioGain(voice: number, volume: number): void;
declare function playerAudioRate(voice: number, rate: number): void;
declare function playerAudioDispose(bus: number): void;
export declare function playerAudioPaused(paused: boolean): void;
export declare function playerAudioClose(): void;

export class AudioBuffer {
  constructor(readonly id: number) {}
}
export function decodeAudio(bytes: Uint8Array, path: string): AudioBuffer {
  const id = playerAudioDecode(bytes);
  if (!id) throw new Error(`TN_PLAYER_AUDIO_DECODE ${path}`);
  return new AudioBuffer(id);
}

function checkGain(value: number) {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError("volume must be finite and non-negative.");
}

export class Audio {
  constructor(
    private readonly id: number,
    private readonly pitch: number,
  ) {}
  setVolume(volume: number): this {
    checkGain(volume);
    playerAudioGain(this.id, volume);
    return this;
  }
  setPlaybackRate(rate: number): this {
    const combined = rate * this.pitch;
    if (!Number.isFinite(combined) || combined <= 0) throw new RangeError("TN_PLAYER_AUDIO_RATE");
    playerAudioRate(this.id, combined);
    return this;
  }
}
interface IAudioOptions {
  cue?: string;
  loop?: boolean;
  volume?: number;
  detune?: number;
}
export class AudioBus {
  private id: number;
  constructor(options: { camera: Object3D }) {
    if (!options.camera) throw new Error("TN_PLAYER_AUDIO_CAMERA");
    this.id = playerAudioBus();
    if (!this.id) throw new Error("TN_PLAYER_AUDIO_DEVICE");
  }
  setVolume(volume: number, fade = 0): void {
    checkGain(volume);
    if (!Number.isFinite(fade) || fade < 0)
      throw new RangeError("fade must be finite and non-negative.");
    playerAudioLevel(this.id, volume, fade);
  }
  play(buffer: AudioBuffer, options: IAudioOptions = {}): Audio {
    const volume = options.volume ?? 1;
    checkGain(volume);
    const pitch = 2 ** ((options.detune ?? 0) / 1200);
    if (!Number.isFinite(pitch) || pitch <= 0) throw new RangeError("TN_PLAYER_AUDIO_PITCH");
    const voice = playerAudioPlay(this.id, buffer.id, options.loop ?? false, volume, pitch);
    if (!voice) throw new Error("TN_PLAYER_AUDIO_SOURCE");
    if (options.cue) console.log(`TN_AUDIO_CUE ${options.cue}`);
    return new Audio(voice, pitch);
  }
  dispose(): void {
    if (this.id) playerAudioDispose(this.id);
    this.id = 0;
  }
}
