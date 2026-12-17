import { Object3D, Quaternion, Vector3 } from "three";

declare function playerAudioDecode(bytes: Uint8Array): number;
declare function playerAudioCreate(sampleRate: number, channels: number, length: number): number;
declare function playerAudioFill(buffer: number, channel: number, bytes: Uint8Array): void;
declare function playerAudioBus(): number;
declare function playerAudioPlay(
  bus: number,
  buffer: number,
  loop: boolean,
  volume: number,
  rate: number,
  lowpass: number,
  paused: boolean,
  fade: number,
  positional: boolean,
  refDistance: number,
  rolloff: number,
): number;
declare function playerAudioTime(): number;
declare function playerAudioTarget(voice: number, value: number, start: number, tau: number): void;
declare function playerAudioPosition(voice: number, x: number, y: number, z: number): void;
declare function playerAudioListener(
  x: number,
  y: number,
  z: number,
  fx: number,
  fy: number,
  fz: number,
  ux: number,
  uy: number,
  uz: number,
): void;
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
declare function playerLoad(path: Uint8Array): bigint;
declare function playerPoll(asset: bigint): number;
declare function playerCopy(asset: bigint, out: Uint8Array): boolean;
export declare function playerAudioPaused(paused: boolean): void;
export declare function playerAudioClose(): void;

declare function playerAudioDuration(buffer: number): number;
export interface IAudioBufferOptions {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels?: number;
}
export class AudioBuffer {
  readonly id: number;
  readonly duration: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly length: number;
  readonly channels: Float32Array[];
  constructor(source: number | IAudioBufferOptions) {
    if (typeof source === "number") {
      const seconds = playerAudioDuration(source);
      if (!(seconds >= 0)) throw new Error("TN_PLAYER_AUDIO_BUFFER");
      this.id = source;
      this.duration = seconds;
      this.sampleRate = 0;
      this.numberOfChannels = 0;
      this.length = 0;
      this.channels = [];
      return;
    }
    const rate = source.sampleRate;
    const numberOfChannels = source.numberOfChannels ?? 1;
    const length = source.length;
    if (!(length > 0) || !(rate > 0) || !(numberOfChannels > 0))
      throw new RangeError("TN_PLAYER_AUDIO_BUFFER_OPTIONS");
    const id = playerAudioCreate(rate, numberOfChannels, length);
    if (!id) throw new Error("TN_PLAYER_AUDIO_BUFFER_CREATE");
    this.id = id;
    this.duration = length / rate;
    this.sampleRate = rate;
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.channels = [];
    for (let channel = 0; channel < numberOfChannels; channel += 1)
      this.channels.push(new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (data === undefined) throw new RangeError("TN_PLAYER_AUDIO_CHANNEL");
    return data;
  }
  upload(): void {
    for (let channel = 0; channel < this.channels.length; channel += 1) {
      const samples = this.channels[channel] as Float32Array;
      playerAudioFill(this.id, channel, new Uint8Array(samples.buffer as ArrayBuffer));
    }
  }
}
export function decodeAudio(bytes: Uint8Array, path: string): AudioBuffer {
  const id = playerAudioDecode(bytes);
  if (!id) throw new Error(`TN_PLAYER_AUDIO_DECODE ${path}`);
  return new AudioBuffer(id);
}
/** Native has no streaming decoder: the whole file through the asset loader, decoded once. */
async function loadAudio(source: string): Promise<AudioBuffer> {
  const encoder = new TextEncoder();
  const path = source.startsWith("/") ? source.slice(1) : source;
  let asset = playerLoad(encoder.encode(path));
  if (asset === 0n) asset = playerLoad(encoder.encode(`public/${path}`));
  if (asset === 0n) throw new Error(`TN_PLAYER_LOAD ${source}`);
  for (;;) {
    const size = playerPoll(asset);
    if (size < 0) throw new Error(`TN_PLAYER_ASSET ${source}`);
    if (size > 0) {
      const bytes = new Uint8Array(size);
      if (!playerCopy(asset, bytes)) throw new Error(`TN_PLAYER_COPY ${source}`);
      return decodeAudio(bytes, source);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function checkGain(value: number) {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError("volume must be finite and non-negative.");
}

/** A voice's gain or playback rate. `value` reads the last target, as the V8 player's AudioParam does.
 * Gain automation runs in the mixer. Rate automation is sampled once per frame by `updateAudio`,
 * because the native source reads one playback rate per block. */
export class AudioParam {
  private from: number;
  private start = 0;
  private tau = 0;
  constructor(
    private readonly voice: number,
    private readonly param: number,
    private current: number,
  ) {
    this.from = current;
  }
  get value(): number {
    return this.current;
  }
  at(time: number): number {
    if (this.tau === 0 || time <= this.start) return this.tau === 0 ? this.current : this.from;
    return this.current + (this.from - this.current) * Math.exp(-(time - this.start) / this.tau);
  }
  setTargetAtTime(target: number, startTime: number, timeConstant: number): this {
    if (!Number.isFinite(target) || !Number.isFinite(startTime) || !(timeConstant > 0))
      throw new RangeError("TN_PLAYER_AUDIO_PARAM");
    if (this.param === 0) {
      checkGain(target);
      playerAudioTarget(this.voice, target, startTime, timeConstant);
    } else {
      if (!(target > 0)) throw new RangeError("TN_PLAYER_AUDIO_RATE");
      this.from = this.at(startTime);
      this.start = startTime;
      this.tau = timeConstant;
    }
    this.current = target;
    return this;
  }
}
export class Audio {
  readonly gain: { gain: AudioParam };
  readonly source: { playbackRate: AudioParam };
  /** World anchor: an Object3D the voice rides, or the object a fixed point is local to. */
  anchor: Object3D | undefined = undefined;
  readonly offset = new Vector3();
  get position(): Vector3 {
    return this.offset;
  }
  cutoffSeconds = 0;
  startedAt = 0;
  constructor(
    readonly bus: number,
    readonly id: number,
    private readonly pitch: number,
    volume = 1,
    readonly looping = false,
  ) {
    this.gain = { gain: new AudioParam(id, 0, volume) };
    this.source = { playbackRate: new AudioParam(id, 1, 1) };
  }
  tick(time: number): void {
    const rate = this.source.playbackRate;
    if (rate.value !== 1 || rate.at(time) !== 1)
      playerAudioRate(this.id, rate.at(time) * this.pitch);
  }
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
  stop(): void {
    playerAudioStop(this.bus, this.id);
  }
}
interface IAudioOptions {
  cue?: string;
  loop?: boolean;
  volume?: number;
  detune?: number;
  lowpassHz?: number;
  fade?: number;
  refDistance?: number;
  rolloffFactor?: number;
  cutoffSeconds?: number;
}
class AudioClock {
  get currentTime(): number {
    return playerAudioTime();
  }
  /** Web Audio's createBuffer: a game that synthesizes a clip fills it and plays it on the bus. */
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer {
    return new AudioBuffer({ numberOfChannels, length, sampleRate });
  }
}
class Listener extends Object3D {
  readonly context = new AudioClock();
}
const buses = new Set<AudioBus>();
const listenerAt = new Vector3();
const listenerTurn = new Quaternion();
const listenerScale = new Vector3();
const forward = new Vector3();
const up = new Vector3();
const voiceAt = new Vector3();
/** Place the listener on each bus camera and every positional voice on its anchor, as three's
 * AudioListener and PositionalAudio do when the renderer updates their world matrices. */
export function updateAudio(): void {
  for (const bus of buses) bus.update();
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
  /** The native mixer keeps no idle voice pool. */
  readonly pooled = 0;
  readonly listener = new Listener();
  // As on core's bus, native mixer handles and pool state are private.
  debug(): Record<string, unknown> {
    return {};
  }
  private camera: Object3D;
  private readonly maxVoices: number;
  private live: Audio[] = [];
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
    console.log(`TN_AUDIO_BUS ${this.id} paused`);
  }
  resume(): void {
    this.held = false;
    this.pending.clear();
    playerAudioHold(this.id, false);
    console.log(`TN_AUDIO_BUS ${this.id} live`);
  }
  stop(): void {
    this.pending.clear();
    this.live = [];
    if (this.id) playerAudioStop(this.id, 0);
  }
  stopVoice(voice: Audio): boolean {
    if (!this.id || this.id !== voice.bus || !voice.id) return false;
    this.pending.delete(voice.id);
    this.live = this.live.filter((entry) => entry !== voice);
    return playerAudioStop(this.id, voice.id);
  }
  private id: number;
  constructor(options: { camera: Object3D; compressor?: ICompressor; maxVoices?: number }) {
    if (!options.camera) throw new Error("TN_PLAYER_AUDIO_CAMERA");
    const maxVoices = options.maxVoices ?? 32;
    if (!Number.isInteger(maxVoices) || maxVoices < 1)
      throw new RangeError("maxVoices must be a positive integer.");
    this.maxVoices = maxVoices;
    this.camera = options.camera;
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
    // The lockstep runner's \`audio.silent\`: every live bus paused, and at least one bus.
    console.log(`TN_AUDIO_BUS ${this.id} live`);
    if (c) playerAudioCompress(this.id, c.threshold, c.knee, c.ratio, c.attack, c.release);
    this.setCamera(options.camera);
    buses.add(this);
  }
  setCamera(camera: Object3D): void {
    this.camera = camera;
    camera.add(this.listener);
  }
  update(): void {
    this.listener.updateWorldMatrix(true, false);
    this.listener.matrixWorld.decompose(listenerAt, listenerTurn, listenerScale);
    forward.set(0, 0, -1).applyQuaternion(listenerTurn);
    up.set(0, 1, 0).applyQuaternion(listenerTurn);
    playerAudioListener(
      listenerAt.x,
      listenerAt.y,
      listenerAt.z,
      forward.x,
      forward.y,
      forward.z,
      up.x,
      up.y,
      up.z,
    );
    const now = playerAudioTime();
    for (const voice of [...this.live]) {
      if (voice.cutoffSeconds > 0 && now - voice.startedAt >= voice.cutoffSeconds) {
        this.stopVoice(voice);
        continue;
      }
      this.place(voice);
      voice.tick(now);
    }
  }
  private place(voice: Audio): void {
    const anchor = voice.anchor;
    if (anchor === undefined) return;
    anchor.updateWorldMatrix(true, false);
    voiceAt.copy(voice.offset).applyMatrix4(anchor.matrixWorld);
    playerAudioPosition(voice.id, voiceAt.x, voiceAt.y, voiceAt.z);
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
    return this.start(buffer, options, false);
  }
  /** A cue at a world point or riding an object. A point is read in the camera parent's space,
   * or the camera's own when it has no parent, exactly as core's AudioBus parents the voice. */
  playAt(
    buffer: AudioBuffer,
    source: Object3D | Vector3 | { x: number; y: number; z: number },
    options: IAudioOptions = {},
  ): Audio {
    const voice = this.start(buffer, options, true);
    if (source instanceof Object3D) voice.anchor = source;
    else {
      voice.offset.set(source.x, source.y, source.z);
      voice.anchor = this.camera.parent ?? this.camera;
    }
    this.place(voice);
    return voice;
  }
  music(buffer: AudioBuffer, options: IAudioOptions = {}): Audio {
    return this.start(buffer, { ...options, loop: options.loop ?? true }, false);
  }
  /** Whole-file playback in place of core's Vorbis stream: loops by default, finishes on stop. */
  stream(
    source: string,
    options: { volume?: number; loop?: boolean } = {},
  ): { finished: Promise<void>; stop(): void } {
    let stopped = false;
    let finish = (): void => {};
    const finished = loadAudio(source).then((buffer) => {
      if (stopped) return;
      const voice = this.start(
        buffer,
        { loop: options.loop ?? true, volume: options.volume ?? 1 },
        false,
      );
      return new Promise<void>((resolve) => {
        finish = () => {
          this.stopVoice(voice);
          resolve();
        };
      });
    });
    return {
      finished,
      stop: () => {
        stopped = true;
        finish();
      },
    };
  }
  private start(buffer: AudioBuffer, options: IAudioOptions, positional: boolean): Audio {
    const volume = options.volume ?? 1;
    checkGain(volume);
    const pitch = 2 ** ((options.detune ?? 0) / 1200);
    if (!Number.isFinite(pitch) || pitch <= 0) throw new RangeError("TN_PLAYER_AUDIO_PITCH");
    const lowpass = options.lowpassHz ?? 20000;
    if (!Number.isFinite(lowpass) || lowpass <= 0) throw new RangeError("TN_AUDIO_LOWPASS");
    const fade = options.fade ?? 0;
    if (!Number.isFinite(fade) || fade < 0)
      throw new RangeError("fade must be finite and non-negative.");
    const refDistance = options.refDistance ?? 1;
    const rolloff = options.rolloffFactor ?? 1;
    if (!(refDistance >= 0) || !(rolloff >= 0)) throw new RangeError("TN_AUDIO_FALLOFF");
    const cutoffSeconds = options.cutoffSeconds ?? 0;
    if (!Number.isFinite(cutoffSeconds) || cutoffSeconds < 0)
      throw new RangeError("cutoffSeconds must be finite and non-negative.");
    const loop = options.loop ?? false;
    buffer.upload();
    const id = playerAudioPlay(
      this.id,
      buffer.id,
      loop,
      volume,
      pitch,
      lowpass,
      this.held,
      fade,
      positional,
      refDistance,
      rolloff,
    );
    if (!id) throw new Error("TN_PLAYER_AUDIO_SOURCE");
    if (options.cue) console.log(`TN_AUDIO_CUE ${options.cue} ${playerAudioTime() * 1000}`);
    if (this.held) this.pending.add(id);
    const voice = new Audio(this.id, id, pitch, volume, loop);
    voice.cutoffSeconds = cutoffSeconds;
    voice.startedAt = playerAudioTime();
    this.live.push(voice);
    this.enforceCeiling();
    return voice;
  }
  /** Oldest one-shot first, as core's AudioBus; looping voices are exempt. */
  private enforceCeiling(): void {
    if (!this.held)
      this.live = this.live.filter((voice) => playerAudioCount(this.id, voice.id) === 1);
    for (let i = 0; i < this.live.length && this.live.length > this.maxVoices; ) {
      const voice = this.live[i];
      if (voice === undefined) break;
      if (voice.looping) {
        i++;
        continue;
      }
      this.stopVoice(voice);
    }
  }
  dispose(): void {
    this.listener.removeFromParent();
    buses.delete(this);
    this.live = [];
    this.pending.clear();
    if (this.id) {
      playerAudioDispose(this.id);
      console.log(`TN_AUDIO_BUS ${this.id} gone`);
    }
    this.id = 0;
  }
}
