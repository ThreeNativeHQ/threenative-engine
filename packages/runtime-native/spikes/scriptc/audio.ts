import type { Object3D } from "three";

declare function playerAudioDecode(bytes: Uint8Array): number;
declare function playerAudioBus(): number;
declare function playerAudioPlay(
  bus: number,
  buffer: number,
  loop: boolean,
  volume: number,
  rate: number,
  lowpass: number,
  paused: boolean,
): number;
declare function playerAudioLevel(bus: number, volume: number, fade: number): void;
declare function playerAudioGain(voice: number, volume: number, tau: number): void;
declare function playerAudioCompress(
  id: number,
  threshold: number,
  knee: number,
  ratio: number,
  attack: number,
  release: number,
): void;
declare function playerAudioCount(bus: number, voice: number): number;
declare function playerAudioHold(bus: number, paused: boolean): void;
declare function playerAudioStop(bus: number, voice: number): boolean;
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
    readonly bus: number,
    readonly id: number,
    private readonly pitch: number,
  ) {}
  get isPlaying(): boolean {
    return playerAudioCount(this.bus, this.id) === 1;
  }
  setVolume(volume: number, tau = 0.01): this {
    checkGain(volume);
    if (!Number.isFinite(tau) || tau <= 0) throw new RangeError("TN_AUDIO_TAU");
    playerAudioGain(this.id, volume, tau);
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
  lowpassHz?: number;
}
interface ICompressor {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
}
export class AudioBus {
  readonly compressor: ICompressor | undefined;
  private held = false;
  private readonly pending = new Set<number>();
  private level = 1;
  get volume(): number {
    return this.level;
  }
  get voices(): number {
    return playerAudioCount(this.id, 0);
  }
  get paused(): boolean {
    return this.held;
  }
  get queued(): number {
    return this.pending.size;
  }
  get pausedVoices(): number {
    return this.held ? this.voices - this.pending.size : 0;
  }
  readonly unsupported: string[] = [];
  async unlock(): Promise<void> {
    if (!this.id) throw new Error("TN_PLAYER_AUDIO_DEVICE");
  }
  pause(): void {
    this.held = true;
    playerAudioHold(this.id, true);
  }
  resume(): void {
    this.held = false;
    this.pending.clear();
    playerAudioHold(this.id, false);
  }
  stop(): void {
    this.pending.clear();
    if (this.id) playerAudioStop(this.id, 0);
  }
  stopVoice(voice: Audio): boolean {
    if (!this.id || this.id !== voice.bus || !voice.id) return false;
    this.pending.delete(voice.id);
    return playerAudioStop(this.id, voice.id);
  }
  private id: number;
  constructor(options: { camera: Object3D; compressor?: ICompressor }) {
    if (!options.camera) throw new Error("TN_PLAYER_AUDIO_CAMERA");
    const c = options.compressor;
    if (
      c &&
      !(
        c.threshold >= -100 &&
        c.threshold <= 0 &&
        c.knee >= 0 &&
        c.knee <= 40 &&
        c.ratio >= 1 &&
        c.ratio <= 20 &&
        c.attack >= 0 &&
        c.attack <= 1 &&
        c.release >= 0 &&
        c.release <= 1
      )
    )
      throw new RangeError("TN_AUDIO_COMPRESSOR");
    this.compressor = c;
    this.id = playerAudioBus();
    if (!this.id) throw new Error("TN_PLAYER_AUDIO_DEVICE");
    if (c) playerAudioCompress(this.id, c.threshold, c.knee, c.ratio, c.attack, c.release);
  }
  setVolume(volume: number, fade = 0): void {
    checkGain(volume);
    if (!Number.isFinite(fade) || fade < 0)
      throw new RangeError("fade must be finite and non-negative.");
    if (!this.id) throw new Error("TN_PLAYER_AUDIO_DEVICE");
    this.level = volume;
    playerAudioLevel(this.id, volume, fade);
  }
  play(buffer: AudioBuffer, options: IAudioOptions = {}): Audio {
    const volume = options.volume ?? 1;
    checkGain(volume);
    const pitch = 2 ** ((options.detune ?? 0) / 1200);
    if (!Number.isFinite(pitch) || pitch <= 0) throw new RangeError("TN_PLAYER_AUDIO_PITCH");
    const lowpass = options.lowpassHz ?? 20000;
    if (!Number.isFinite(lowpass) || lowpass <= 0) throw new RangeError("TN_AUDIO_LOWPASS");
    const voice = playerAudioPlay(
      this.id,
      buffer.id,
      options.loop ?? false,
      volume,
      pitch,
      lowpass,
      this.held,
    );
    if (!voice) throw new Error("TN_PLAYER_AUDIO_SOURCE");
    if (options.cue) console.log(`TN_AUDIO_CUE ${options.cue}`);
    if (this.held) this.pending.add(voice);
    return new Audio(this.id, voice, pitch);
  }
  dispose(): void {
    this.pending.clear();
    if (this.id) playerAudioDispose(this.id);
    this.id = 0;
  }
}
