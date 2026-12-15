/**
 * Bounded music streaming behind `AudioBus.stream` (PRD-979).
 *
 * One request is read forward through a fixed 64 KiB buffer, cut into Ogg pages, decoded by the
 * platform's WebCodecs Vorbis decoder and handed to the bus in quarter-second buffers. Reading
 * stops while the decoded queue is full, so a 60-minute song holds the same memory as a short one
 * and a stopped song transfers nothing more. No Range request is ever sent: a forward read works on
 * any server, ranges or not.
 */

/**
 * Encoded bytes a stream may hold: the read buffer, a partial page carried to the next read and
 * the packets cut from one read. By construction that is at most 64 KiB + 2 x (64 KiB + one
 * 65 307-byte page), about 320 KiB; passing the cap is a defect and fails the stream.
 */
const MAX_ENCODED_BYTES = 512 * 1024;
/** Decoded PCM held per stream, scheduled or not, including the decoder's in-flight output. */
const DEFAULT_MAX_BUFFERED_SECONDS = 4;
const READ_BYTES = 64 * 1024;
const CHUNK_SECONDS = 0.25;
/** Headroom for output the decoder has not delivered yet: eight packets of 4 096 frames is 0.7 s. */
const DECODER_HEADROOM_SECONDS = 1;
const MAX_DECODE_QUEUE = 8;
/** Lead time when output restarts after a start, a resume or a starvation. */
const START_LEAD_SECONDS = 0.05;
const TICK_MS = 100;

export interface IAudioStreamOptions {
  /** Reopen the source at its end. Defaults to true, as `music` does. */
  readonly loop?: boolean;
  /** Linear gain of this track, ahead of the bus volume. Defaults to 1. */
  readonly volume?: number;
  /** Decoded seconds held at most. Defaults to 4; at least 1.5. */
  readonly maxBufferedSeconds?: number;
}

export type AudioStreamState = "starting" | "playing" | "paused" | "ended" | "stopped" | "failed";

export interface IAudioStreamStats {
  /** Bytes read from the source, every request summed. */
  bytesRead: number;
  /** Requests opened: one, plus one per loop. */
  requests: number;
  encodedBytes: number;
  peakEncodedBytes: number;
  bufferedSeconds: number;
  peakBufferedSeconds: number;
  /** Encoded plus decoded bytes this stream held at once, at the peak. */
  peakLiveBytes: number;
  /** Frames handed to the mixer. */
  framesOut: number;
  /** Times the output ran dry after it had started and later restarted. */
  starvations: number;
  /** Completed passes through the source. */
  loops: number;
  /** `performance.now()` of the first buffer scheduled, or undefined before it. */
  firstOutputAt: number | undefined;
}

export interface IAudioStream {
  /** The source with its query, fragment and credentials removed, as errors print it. */
  readonly source: string;
  readonly state: AudioStreamState;
  readonly stats: Readonly<IAudioStreamStats>;
  /** Resolves on the end of a non-looping track or on `stop`; rejects on a failure. */
  readonly finished: Promise<void>;
  /** End playback, cancel the transfer and release every buffer. Safe to call at any time. */
  stop(): void;
}

/** What a stream needs from the bus that owns it. */
export interface IAudioStreamHost {
  readonly context: BaseAudioContext;
  readonly destination: AudioNode;
  /** The bus is unlocked and not paused. */
  canPlay(): boolean;
  /** Called once when the stream reaches a terminal state. */
  release(stream: AudioStreamVoice): void;
}

interface IChunk {
  readonly buffer: AudioBuffer;
  readonly frames: number;
  /** Frames already sounded, carried across a pause. */
  offset: number;
  /** Context time this chunk's `offset` sounds at; undefined while unscheduled. */
  at: number | undefined;
  node: AudioBufferSourceNode | undefined;
  /** Counted in `framesOut` once, on its first scheduling; a resume does not count it again. */
  counted: boolean;
}

interface IVorbisLink {
  readonly headers: Uint8Array[];
  config: AudioDecoderConfig | undefined;
  /** Granule of the link's last page: its exact length in frames. */
  endGranule: number | undefined;
  /** Frames this link has produced. */
  frames: number;
}

class Halt extends Error {}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index << 24;
    for (let bit = 0; bit < 8; bit += 1)
      value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    // Bytes 22-25 are the checksum itself, read as zero.
    const byte = index >= 22 && index < 26 ? 0 : (bytes[index] as number);
    crc = ((crc << 8) ^ (CRC_TABLE[((crc >>> 24) ^ byte) & 0xff] as number)) >>> 0;
  }
  return crc;
}

/** The Xiph-laced codec description WebCodecs takes for Vorbis: identification, comment, setup. */
function vorbisDescription(headers: readonly Uint8Array[]): Uint8Array {
  const [id, comment, setup] = headers as [Uint8Array, Uint8Array, Uint8Array];
  const lace = (length: number): number[] => [
    ...new Array<number>(Math.floor(length / 255)).fill(255),
    length % 255,
  ];
  const prefix = [2, ...lace(id.length), ...lace(comment.length)];
  const out = new Uint8Array(prefix.length + id.length + comment.length + setup.length);
  out.set(prefix, 0);
  out.set(id, prefix.length);
  out.set(comment, prefix.length + id.length);
  out.set(setup, prefix.length + id.length + comment.length);
  return out;
}

/** The source without query, fragment or credentials. */
export function redactSource(source: string): string {
  try {
    const url = new URL(source);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return source.replace(/[?#].*$/su, "");
  }
}

function checkSource(source: string): void {
  if (typeof source !== "string" || source.trim().length === 0)
    throw new TypeError("AudioBus.stream: source must be a nonempty URL or asset path.");
  const scheme = /^([a-z][a-z0-9+.-]*):/iu.exec(source)?.[1]?.toLowerCase();
  if (scheme !== undefined && scheme !== "https" && scheme !== "http")
    throw new TypeError(
      `AudioBus.stream: '${redactSource(source)}' uses ${scheme}:, but only https:, http: and asset paths stream.`,
    );
}

export function checkStreamOptions(options: IAudioStreamOptions): void {
  const { volume, maxBufferedSeconds } = options;
  if (volume !== undefined && (!Number.isFinite(volume) || volume < 0))
    throw new RangeError("AudioBus.stream: volume must be finite and non-negative.");
  if (
    maxBufferedSeconds !== undefined &&
    (!Number.isFinite(maxBufferedSeconds) || maxBufferedSeconds < 1.5)
  )
    throw new RangeError("AudioBus.stream: maxBufferedSeconds must be at least 1.5.");
}

/** One playing stream. `AudioBus` owns it; the game holds it as `IAudioStream`. */
export class AudioStreamVoice implements IAudioStream {
  readonly source: string;
  readonly finished: Promise<void>;
  readonly stats: IAudioStreamStats = {
    bytesRead: 0,
    requests: 0,
    encodedBytes: 0,
    peakEncodedBytes: 0,
    bufferedSeconds: 0,
    peakBufferedSeconds: 0,
    peakLiveBytes: 0,
    framesOut: 0,
    starvations: 0,
    loops: 0,
    firstOutputAt: undefined,
  };
  #state: AudioStreamState = "starting";
  #host: IAudioStreamHost;
  #url: string;
  #loop: boolean;
  #maxSeconds: number;
  #gain: GainNode;
  #abort = new AbortController();
  #reader: ReadableStreamDefaultReader<Uint8Array> | ReadableStreamBYOBReader | undefined;
  #decoder: AudioDecoder | undefined;
  #decoderError: Error | undefined;
  #link: IVorbisLink | undefined;
  #sampleRate = 0;
  #channels = 0;
  #staging: Float32Array<ArrayBuffer>[] = [];
  #staged = 0;
  #chunks: IChunk[] = [];
  /** Context time the next scheduled chunk starts at. */
  #nextAt = 0;
  /** True until the first chunk after a start or resume is scheduled: no starvation to count. */
  #fresh = true;
  #halted = false;
  #held = false;
  #encodedInFlight = 0;
  /** Packets handed to the decoder; their only use is a rising chunk timestamp. */
  #fed = 0;
  #waiters: Array<() => void> = [];
  #timer: ReturnType<typeof setInterval> | undefined;
  #settle!: { resolve: () => void; reject: (error: Error) => void };

  constructor(host: IAudioStreamHost, source: string, options: IAudioStreamOptions) {
    checkSource(source);
    checkStreamOptions(options);
    this.source = redactSource(source);
    this.#host = host;
    this.#url = source;
    this.#loop = options.loop ?? true;
    this.#maxSeconds = options.maxBufferedSeconds ?? DEFAULT_MAX_BUFFERED_SECONDS;
    this.finished = new Promise<void>((resolve, reject) => {
      this.#settle = { resolve, reject };
    });
    // A game that never awaits `finished` still hears about a failure: it is warned below.
    this.finished.catch(() => undefined);
    this.#gain = host.context.createGain();
    this.#gain.gain.value = options.volume ?? 1;
    this.#gain.connect(host.destination);
    this.#timer = setInterval(() => this.#tick(), TICK_MS);
    void this.#run();
  }

  get state(): AudioStreamState {
    return this.#state;
  }

  stop(): void {
    this.#terminate("stopped");
  }

  /** Bus pause: silence the scheduled buffers and keep their position. */
  pause(): void {
    if (this.#halted || this.#held) return;
    this.#held = true;
    const now = this.#host.context.currentTime;
    for (const chunk of this.#chunks) {
      if (chunk.at === undefined) continue;
      chunk.offset = Math.min(
        chunk.frames,
        chunk.offset + Math.max(0, Math.round((now - chunk.at) * this.#sampleRate)),
      );
      this.#silence(chunk);
    }
    this.#chunks = this.#chunks.filter((chunk) => chunk.offset < chunk.frames);
    if (this.#state === "playing") this.#state = "paused";
  }

  /** Bus resume or unlock: sound from where the pause left off. */
  resume(): void {
    if (this.#halted) return;
    if (this.#held) {
      this.#held = false;
      this.#fresh = true;
      if (this.#state === "paused") this.#state = "playing";
    }
    this.#tick();
  }

  async #run(): Promise<void> {
    try {
      const decoderType = "AudioDecoder" in globalThis ? globalThis.AudioDecoder : undefined;
      if (decoderType === undefined)
        throw new Error("this runtime has no WebCodecs AudioDecoder to decode Ogg Vorbis.");
      this.#decoder = new decoderType({
        output: (data) => this.#output(data),
        error: (error) => {
          this.#decoderError = error instanceof Error ? error : new Error(String(error));
          this.#notify();
        },
      });
      do {
        await this.#readLink();
        if (this.#loop) this.stats.loops += 1;
      } while (this.#loop);
      await this.#flushDecoder();
      this.#emitStaged();
      while (this.#chunks.length > 0) await this.#wait();
      this.stats.loops += 1;
      this.#terminate("ended");
    } catch (error) {
      if (this.#halted) return;
      this.#terminate("failed", error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** One request, read from its first byte to its end. */
  async #readLink(): Promise<void> {
    this.stats.requests += 1;
    let response: Response;
    try {
      response = await fetch(this.#url, {
        cache: "no-store",
        credentials: "omit",
        signal: this.#abort.signal,
      });
    } catch (error) {
      this.#check();
      throw new Error(
        `request failed (${error instanceof Error ? error.message : String(error)}).`,
      );
    }
    this.#check();
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`answered HTTP ${response.status}.`);
    }
    if (response.body === null) throw new Error("answered with no body.");
    const body = response.body;
    let byob: ReadableStreamBYOBReader | undefined;
    try {
      byob = body.getReader({ mode: "byob" });
    } catch {
      byob = undefined;
    }
    const plain = byob === undefined ? body.getReader() : undefined;
    this.#reader = byob ?? plain;
    let buffer: ArrayBuffer = new ArrayBuffer(READ_BYTES);
    let carry: Uint8Array<ArrayBuffer> = new Uint8Array(0);
    let ended = false;
    while (true) {
      let chunk: Uint8Array | undefined;
      try {
        if (byob !== undefined) {
          const read = await byob.read(new Uint8Array(buffer));
          this.#check();
          if (read.done) break;
          chunk = read.value;
          buffer = read.value.buffer as ArrayBuffer;
        } else {
          const read = await (plain as ReadableStreamDefaultReader<Uint8Array>).read();
          this.#check();
          if (read.done) break;
          chunk = read.value;
        }
      } catch (error) {
        this.#check();
        throw new Error(
          `transfer interrupted (${error instanceof Error ? error.message : String(error)}).`,
        );
      }
      this.stats.bytesRead += chunk.byteLength;
      const bytes = new Uint8Array(carry.length + chunk.byteLength);
      bytes.set(carry, 0);
      bytes.set(chunk, carry.length);
      const reading = byob !== undefined ? READ_BYTES : chunk.byteLength;
      const { rest, packets, last } = this.#pages(bytes);
      carry = rest;
      ended ||= last;
      let queued = 0;
      for (const packet of packets) queued += packet.byteLength;
      // The joined read and the packets cut from it are both alive until the cut returns.
      this.#holdEncoded(bytes.length + queued + reading);
      for (const packet of packets) {
        this.#holdEncoded(carry.length + queued + reading);
        await this.#packet(packet);
        queued -= packet.byteLength;
      }
      this.#holdEncoded(carry.length + reading);
    }
    this.#reader = undefined;
    if (carry.length > 0 || !ended)
      throw new Error("transfer ended before the last Ogg page (truncated or interrupted).");
    await this.#flushDecoder();
  }

  #holdEncoded(bytes: number): void {
    this.#encodedInFlight = bytes;
    this.#measure();
    if (bytes > MAX_ENCODED_BYTES)
      throw new Error(`held ${bytes} encoded bytes, past the ${MAX_ENCODED_BYTES}-byte cap.`);
  }

  /** Cut complete pages off the front of `bytes`; the incomplete tail comes back as `rest`. */
  #pages(bytes: Uint8Array<ArrayBuffer>): {
    rest: Uint8Array<ArrayBuffer>;
    packets: Uint8Array<ArrayBuffer>[];
    last: boolean;
  } {
    const packets: Uint8Array<ArrayBuffer>[] = [];
    let last = false;
    let at = 0;
    while (bytes.length - at >= 27) {
      if (
        bytes[at] !== 0x4f ||
        bytes[at + 1] !== 0x67 ||
        bytes[at + 2] !== 0x67 ||
        bytes[at + 3] !== 0x53
      )
        throw new Error("is not an Ogg stream (no page capture pattern).");
      const segments = bytes[at + 26] as number;
      if (bytes.length - at < 27 + segments) break;
      let size = 0;
      for (let index = 0; index < segments; index += 1) size += bytes[at + 27 + index] as number;
      const length = 27 + segments + size;
      if (bytes.length - at < length) break;
      const page = bytes.subarray(at, at + length);
      const view = new DataView(page.buffer, page.byteOffset, page.byteLength);
      if (view.getUint32(22, true) !== oggCrc(page))
        throw new Error("is corrupt (an Ogg page failed its checksum).");
      const flags = page[5] as number;
      if (flags & 0x02) {
        if (this.#link !== undefined && this.#link.config === undefined)
          throw new Error("starts a new Ogg stream inside its headers.");
        this.#link = { headers: [], config: undefined, endGranule: undefined, frames: 0 };
        this.#partial = [];
      }
      if (this.#link === undefined) throw new Error("does not begin with an Ogg stream start.");
      if (!(flags & 0x01)) this.#partial = [];
      let body = 27 + segments;
      for (let index = 0; index < segments; index += 1) {
        const lace = page[27 + index] as number;
        this.#partial.push(page.slice(body, body + lace));
        body += lace;
        if (lace < 255) {
          packets.push(join(this.#partial));
          this.#partial = [];
        }
      }
      if (flags & 0x04) {
        const granule = view.getUint32(6, true) + view.getUint32(10, true) * 2 ** 32;
        this.#link.endGranule = granule;
        last = true;
      }
      at += length;
    }
    return { rest: bytes.slice(at), packets, last };
  }

  #partial: Uint8Array<ArrayBuffer>[] = [];

  async #packet(packet: Uint8Array<ArrayBuffer>): Promise<void> {
    const link = this.#link as IVorbisLink;
    if (link.config === undefined) {
      if (packet[0] !== 2 * link.headers.length + 1 || packet.length < 7)
        throw new Error("is not Ogg Vorbis (missing Vorbis headers).");
      link.headers.push(packet);
      if (link.headers.length < 3) return;
      const id = link.headers[0] as Uint8Array;
      const view = new DataView(id.buffer, id.byteOffset, id.byteLength);
      const channels = id[11] as number;
      const sampleRate = view.getUint32(12, true);
      if (channels < 1 || sampleRate < 8000)
        throw new Error("has an invalid Vorbis identification header.");
      if (
        this.#sampleRate !== 0 &&
        (sampleRate !== this.#sampleRate || channels !== this.#channels)
      )
        throw new Error("changes sample rate or channel count between links.");
      this.#sampleRate = sampleRate;
      this.#channels = channels;
      link.config = {
        codec: "vorbis",
        description: vorbisDescription(link.headers),
        numberOfChannels: channels,
        sampleRate,
      };
      await this.#flushDecoder();
      this.#decoder?.configure(link.config);
      return;
    }
    // Feed only while the decoded queue has room for everything the decoder may still return.
    while (
      this.#ahead() > this.#maxSeconds - DECODER_HEADROOM_SECONDS ||
      (this.#decoder?.decodeQueueSize ?? 0) >= MAX_DECODE_QUEUE
    )
      await this.#wait();
    this.#decoder?.decode(
      new EncodedAudioChunk({ data: packet, timestamp: this.#fed++, type: "key" }),
    );
  }

  async #flushDecoder(): Promise<void> {
    const decoder = this.#decoder;
    if (decoder === undefined || decoder.state !== "configured") return;
    try {
      await decoder.flush();
    } catch (error) {
      this.#check();
      throw this.#decoderError ?? (error instanceof Error ? error : new Error(String(error)));
    }
    this.#check();
  }

  #output(data: AudioData): void {
    try {
      if (this.#halted) return;
      const link = this.#link;
      let frames = data.numberOfFrames;
      // The last packet is padded to a whole block; its page's granule says where the song ends.
      if (link !== undefined) {
        if (link.endGranule !== undefined)
          frames = Math.max(0, Math.min(frames, link.endGranule - link.frames));
        link.frames += frames;
      }
      const size = Math.max(1, Math.round(this.#sampleRate * CHUNK_SECONDS));
      let done = 0;
      while (done < frames) {
        if (this.#staging.length === 0)
          this.#staging = Array.from({ length: this.#channels }, () => new Float32Array(size));
        const take = Math.min(frames - done, size - this.#staged);
        for (let channel = 0; channel < this.#channels; channel += 1) {
          data.copyTo((this.#staging[channel] as Float32Array).subarray(this.#staged), {
            format: "f32-planar",
            frameCount: take,
            frameOffset: done,
            planeIndex: Math.min(channel, data.numberOfChannels - 1),
          });
        }
        this.#staged += take;
        done += take;
        if (this.#staged === size) this.#emitStaged();
      }
    } catch (error) {
      this.#decoderError = error instanceof Error ? error : new Error(String(error));
    } finally {
      data.close();
    }
    this.#measure();
    this.#tick();
  }

  /** Turn the staged frames into a buffer the mixer can play. */
  #emitStaged(): void {
    if (this.#staged === 0 || this.#halted) return;
    const context = this.#host.context;
    const buffer = context.createBuffer(this.#channels, this.#staged, this.#sampleRate);
    for (let channel = 0; channel < this.#channels; channel += 1) {
      const samples = this.#staging[channel] as Float32Array<ArrayBuffer>;
      buffer.copyToChannel(
        this.#staged === samples.length ? samples : samples.slice(0, this.#staged),
        channel,
      );
    }
    this.#chunks.push({
      at: undefined,
      buffer,
      counted: false,
      frames: this.#staged,
      node: undefined,
      offset: 0,
    });
    this.#staging = [];
    this.#staged = 0;
  }

  /** Schedule ready buffers, release played ones, wake the reader. Runs every 100 ms and on output. */
  #tick(): void {
    if (this.#halted) return;
    if (this.#decoderError !== undefined) {
      this.#terminate("failed", this.#decoderError);
      return;
    }
    const context = this.#host.context;
    const now = context.currentTime;
    const rate = this.#sampleRate;
    // Played to the end: drop it so its samples can be collected.
    while (this.#chunks.length > 0) {
      const head = this.#chunks[0] as IChunk;
      if (head.at === undefined || head.at + (head.frames - head.offset) / rate > now) break;
      this.#chunks.shift();
      this.#silence(head);
    }
    if (!this.#held && this.#host.canPlay() && rate > 0) {
      for (const chunk of this.#chunks) {
        if (chunk.at !== undefined) continue;
        if (this.#nextAt < now + 0.005) {
          if (!this.#fresh) this.stats.starvations += 1;
          this.#nextAt = now + START_LEAD_SECONDS;
        }
        this.#fresh = false;
        const node = context.createBufferSource();
        node.buffer = chunk.buffer;
        node.connect(this.#gain);
        node.start(this.#nextAt, chunk.offset / rate);
        chunk.node = node;
        chunk.at = this.#nextAt;
        this.#nextAt += (chunk.frames - chunk.offset) / rate;
        if (!chunk.counted) this.stats.framesOut += chunk.frames;
        chunk.counted = true;
        this.stats.firstOutputAt ??= performance.now();
        if (this.#state === "starting") this.#state = "playing";
      }
    }
    this.#measure();
    this.#notify();
  }

  /** Decoded seconds held: staged, waiting, and scheduled but not yet heard. */
  #ahead(): number {
    if (this.#sampleRate === 0) return 0;
    const now = this.#host.context.currentTime;
    let frames = this.#staged;
    for (const chunk of this.#chunks) {
      const left = chunk.frames - chunk.offset;
      frames +=
        chunk.at === undefined
          ? left
          : Math.max(0, Math.min(left, left - (now - chunk.at) * this.#sampleRate));
    }
    return frames / this.#sampleRate;
  }

  #measure(): void {
    const stats = this.stats;
    stats.encodedBytes = this.#encodedInFlight;
    stats.peakEncodedBytes = Math.max(stats.peakEncodedBytes, stats.encodedBytes);
    stats.bufferedSeconds = this.#ahead();
    stats.peakBufferedSeconds = Math.max(stats.peakBufferedSeconds, stats.bufferedSeconds);
    let pcm = this.#staging.length * (this.#staging[0]?.byteLength ?? 0);
    for (const chunk of this.#chunks) pcm += chunk.frames * this.#channels * 4;
    stats.peakLiveBytes = Math.max(stats.peakLiveBytes, pcm + stats.encodedBytes);
  }

  #silence(chunk: IChunk): void {
    const node = chunk.node;
    chunk.node = undefined;
    chunk.at = undefined;
    if (node === undefined) return;
    try {
      node.stop();
    } catch {
      // Already ended.
    }
    node.disconnect();
  }

  #wait(): Promise<void> {
    this.#check();
    return new Promise<void>((resolve) => this.#waiters.push(resolve));
  }

  #notify(): void {
    const waiters = this.#waiters.splice(0);
    for (const wake of waiters) wake();
  }

  #check(): void {
    if (this.#halted) throw new Halt();
  }

  #terminate(state: "ended" | "stopped" | "failed", error?: Error): void {
    if (this.#halted) return;
    this.#halted = true;
    this.#state = state;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    this.#abort.abort();
    void this.#reader?.cancel().catch(() => undefined);
    this.#reader = undefined;
    if (this.#decoder !== undefined && this.#decoder.state !== "closed") this.#decoder.close();
    for (const chunk of this.#chunks) this.#silence(chunk);
    this.#chunks = [];
    this.#staging = [];
    this.#staged = 0;
    this.#encodedInFlight = 0;
    this.#gain.disconnect();
    this.#notify();
    this.#host.release(this);
    if (state === "failed") {
      const failure = new Error(
        `AudioBus.stream: '${this.source}' ${error?.message ?? "failed."}`,
        { cause: error },
      );
      console.warn(`TN_AUDIO_STREAM failed: ${failure.message}`);
      this.#settle.reject(failure);
    } else this.#settle.resolve();
  }
}

function join(parts: readonly Uint8Array<ArrayBuffer>[]): Uint8Array<ArrayBuffer> {
  if (parts.length === 1) return parts[0] as Uint8Array<ArrayBuffer>;
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
