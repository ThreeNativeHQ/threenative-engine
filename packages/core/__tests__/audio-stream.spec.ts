import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioStreamVoice, type IAudioStreamHost, redactSource } from "../src/audio-stream.js";

const RATE = 48_000;
const FRAMES_PER_PACKET = 1024;

// ---- Ogg Vorbis bytes, built the way an encoder lays them out ----

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let v = i << 24;
    for (let b = 0; b < 8; b += 1) v = v & 0x80000000 ? (v << 1) ^ 0x04c11db7 : v << 1;
    table[i] = v >>> 0;
  }
  return table;
})();

function page(packets: Uint8Array[], flags: number, granule: number, sequence: number): Uint8Array {
  const lacing: number[] = [];
  for (const packet of packets) {
    let left = packet.length;
    while (left >= 255) {
      lacing.push(255);
      left -= 255;
    }
    lacing.push(left);
  }
  const bodyLength = packets.reduce((sum, packet) => sum + packet.length, 0);
  const out = new Uint8Array(27 + lacing.length + bodyLength);
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
  view.setUint32(6, granule, true);
  view.setUint32(14, 7, true);
  view.setUint32(18, sequence, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const packet of packets) {
    out.set(packet, at);
    at += packet.length;
  }
  let crc = 0;
  for (const byte of out) crc = ((crc << 8) ^ (CRC[((crc >>> 24) ^ byte) & 0xff] as number)) >>> 0;
  view.setUint32(22, crc, true);
  return out;
}

function header(type: number, length: number): Uint8Array {
  const packet = new Uint8Array(length);
  packet.set([type, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]);
  if (type === 1) {
    packet[11] = 2;
    new DataView(packet.buffer).setUint32(12, RATE, true);
  }
  return packet;
}

/** A song of `packets` audio packets, 300 bytes each, eight per page. */
function song(packets: number, options: { eos?: boolean; granule?: number } = {}): Uint8Array {
  const pages = [page([header(1, 30)], 0x02, 0, 0), page([header(3, 40), header(5, 600)], 0, 0, 1)];
  for (let first = 0; first < packets; first += 8) {
    const count = Math.min(8, packets - first);
    const last = first + count >= packets;
    const body = Array.from({ length: count }, (_, i) =>
      new Uint8Array(300).fill((first + i) % 256),
    );
    const granule =
      last && options.granule !== undefined ? options.granule : (first + count) * FRAMES_PER_PACKET;
    pages.push(page(body, last && options.eos !== false ? 0x04 : 0, granule, pages.length));
  }
  const out = new Uint8Array(pages.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of pages) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---- Platform fakes ----

class FakeAudioDecoder {
  static configured: AudioDecoderConfig[] = [];
  state: "unconfigured" | "configured" | "closed" = "unconfigured";
  decodeQueueSize = 0;
  #pending: Promise<void> = Promise.resolve();
  constructor(
    private readonly init: { output: (data: AudioData) => void; error: (e: Error) => void },
  ) {}
  configure(config: AudioDecoderConfig): void {
    FakeAudioDecoder.configured.push(config);
    this.state = "configured";
  }
  decode(chunk: { byteLength: number }): void {
    if (chunk.byteLength === 0) return;
    this.#pending = this.#pending.then(() => {
      if (this.state === "closed") return;
      this.init.output({
        close: () => undefined,
        copyTo: (dest: Float32Array, opts: { frameCount: number }) =>
          dest.fill(0.5, 0, opts.frameCount),
        numberOfChannels: 2,
        numberOfFrames: FRAMES_PER_PACKET,
      } as unknown as AudioData);
    });
  }
  flush(): Promise<void> {
    return this.#pending;
  }
  close(): void {
    this.state = "closed";
  }
}

interface IFakeNode {
  startArgs: number[];
  stopped: boolean;
  buffer: { length: number } | null;
}

function fakeHost() {
  const sources: IFakeNode[] = [];
  let allowed = false;
  const context = {
    currentTime: 0,
    createGain: () => ({
      connect: () => undefined,
      disconnect: () => undefined,
      gain: { value: 1 },
    }),
    createBuffer: (_channels: number, length: number) => ({
      length,
      copyToChannel: () => undefined,
    }),
    createBufferSource: () => {
      const node: IFakeNode & Record<string, unknown> = {
        buffer: null,
        connect: () => undefined,
        disconnect: () => undefined,
        start(at: number, offset: number) {
          node.startArgs = [at, offset];
        },
        startArgs: [],
        stop() {
          node.stopped = true;
        },
        stopped: false,
      };
      sources.push(node);
      return node;
    },
  };
  const released: AudioStreamVoice[] = [];
  const host: IAudioStreamHost = {
    canPlay: () => allowed,
    context: context as unknown as BaseAudioContext,
    destination: {} as AudioNode,
    release: (voice) => released.push(voice),
  };
  return {
    context,
    host,
    released,
    sources,
    unlock: () => {
      allowed = true;
    },
  };
}

/** A response whose body serves `bytes` in 16 KiB pulls; `hangAfter` stops serving past that offset. */
function respond(bytes: Uint8Array, options: { hangAfter?: number; status?: number } = {}) {
  const served = { bytes: 0, cancelled: false };
  let at = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (at >= bytes.length) {
          controller.close();
          return;
        }
        if (options.hangAfter !== undefined && at >= options.hangAfter)
          return new Promise(() => undefined);
        const chunk = bytes.slice(at, Math.min(bytes.length, at + 16_384));
        at += chunk.length;
        served.bytes = at;
        controller.enqueue(chunk);
        return undefined;
      },
      cancel() {
        served.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { response: new Response(body, { status: options.status ?? 200 }), served };
}

const settle = async (rounds = 40) => {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("AudioBus.stream source", () => {
  beforeEach(() => {
    FakeAudioDecoder.configured = [];
    vi.stubGlobal("AudioDecoder", FakeAudioDecoder);
    vi.stubGlobal(
      "EncodedAudioChunk",
      class {
        byteLength: number;
        constructor(init: { data: Uint8Array }) {
          this.byteLength = init.data.byteLength;
        }
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("plays the opening while the rest of the song is withheld", async () => {
    const bytes = song(4000);
    const { response, served } = respond(bytes, { hangAfter: 65_536 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response),
    );
    const { host, sources, unlock } = fakeHost();
    const stream = new AudioStreamVoice(host, "https://cdn.example/theme.ogg?token=secret", {
      loop: false,
    });
    await settle();
    unlock();
    stream.resume();
    expect(sources.length).toBeGreaterThan(0);
    expect(served.bytes).toBeLessThanOrEqual(65_536);
    expect(stream.state).toBe("playing");
    expect(FakeAudioDecoder.configured[0]).toMatchObject({
      codec: "vorbis",
      numberOfChannels: 2,
      sampleRate: RATE,
    });
    stream.stop();
    await expect(stream.finished).resolves.toBeUndefined();
    expect(served.cancelled).toBe(true);
  });

  it("stops reading once four seconds are decoded, however long the song", async () => {
    const bytes = song(60 * 60 * 47); // about an hour of packets
    const { response, served } = respond(bytes);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response),
    );
    const { host } = fakeHost();
    const stream = new AudioStreamVoice(host, "https://cdn.example/long.ogg", {});
    await settle(200);
    expect(stream.stats.peakBufferedSeconds).toBeLessThanOrEqual(4);
    expect(stream.stats.peakBufferedSeconds).toBeGreaterThan(2.5);
    expect(stream.stats.peakEncodedBytes).toBeLessThanOrEqual(512 * 1024);
    // Four seconds is ~190 packets of 300 bytes: well under a quarter megabyte read of ~50 MB.
    expect(served.bytes).toBeLessThan(256 * 1024);
    stream.stop();
  });

  it("holds its position across a pause and counts a starvation without skipping frames", async () => {
    const { response } = respond(song(400));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response),
    );
    const { context, host, sources, unlock } = fakeHost();
    unlock();
    const stream = new AudioStreamVoice(host, "https://cdn.example/a.ogg", { loop: false });
    await settle(100);
    const first = sources[0] as IFakeNode;
    expect(first.startArgs).toEqual([0.05, 0]);
    context.currentTime = 0.15;
    stream.pause();
    expect(first.stopped).toBe(true);
    expect(stream.state).toBe("paused");
    context.currentTime = 10;
    stream.resume();
    const resumed = sources.find((node) => node.startArgs[0] === 10.05) as IFakeNode;
    expect(resumed.startArgs[1]).toBeCloseTo(0.1, 5);
    expect(stream.stats.starvations).toBe(0);
    // Everything scheduled has now played and the rest arrives late: a starvation, then every
    // frame of the song still reaches the mixer exactly once.
    context.currentTime = 100;
    await vi.waitFor(() => expect(stream.stats.starvations).toBe(1), { timeout: 2000 });
    await vi.waitFor(
      () => {
        context.currentTime += 10;
        expect(stream.state).toBe("ended");
      },
      { timeout: 2000 },
    );
    expect(stream.stats.framesOut).toBe(400 * FRAMES_PER_PACKET);
  });

  it("ends a non-looping song after its last frame and trims to the final granule", async () => {
    const { response } = respond(song(16, { granule: 16 * FRAMES_PER_PACKET - 100 }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response),
    );
    const { context, host, unlock } = fakeHost();
    unlock();
    const stream = new AudioStreamVoice(host, "https://cdn.example/a.ogg", { loop: false });
    await settle(100);
    context.currentTime = 60;
    await vi.waitFor(() => expect(stream.state).toBe("ended"), { timeout: 2000 });
    await expect(stream.finished).resolves.toBeUndefined();
    expect(stream.stats.framesOut).toBe(16 * FRAMES_PER_PACKET - 100);
  });

  it("reopens the source at the end when looping", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) => respond(song(16)).response,
    );
    vi.stubGlobal("fetch", fetchMock);
    const { context, host, unlock } = fakeHost();
    unlock();
    const stream = new AudioStreamVoice(host, "https://cdn.example/a.ogg", {});
    await settle(100);
    context.currentTime = 5;
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2), {
      timeout: 2000,
    });
    expect(stream.stats.loops).toBeGreaterThanOrEqual(1);
    stream.stop();
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
  });

  it.each([
    ["an HTTP refusal", () => respond(song(16), { status: 403 }).response, /answered HTTP 403/u],
    [
      "a corrupt page",
      () => {
        const bytes = song(64);
        bytes[bytes.length - 50] = (bytes[bytes.length - 50] as number) ^ 0xff;
        return respond(bytes).response;
      },
      /checksum/u,
    ],
    ["a truncated transfer", () => respond(song(64, { eos: false })).response, /truncated/u],
    [
      "not an Ogg file",
      () => respond(new TextEncoder().encode("<html>not found</html>".repeat(4))).response,
      /not an Ogg/u,
    ],
  ])("fails once, with the query redacted, on %s", async (_name, make, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => make()),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { context, host, released, unlock } = fakeHost();
    unlock();
    const stream = new AudioStreamVoice(host, "https://cdn.example/a.ogg?sig=secret", {
      loop: false,
    });
    context.currentTime = 30;
    const error = await stream.finished.then(
      () => undefined,
      (failure: Error) => failure,
    );
    expect(error?.message).toMatch(message);
    expect(error?.message).not.toContain("secret");
    expect(stream.state).toBe("failed");
    expect(released).toEqual([stream]);
    expect(warn).toHaveBeenCalledTimes(1);
    stream.stop();
    expect(released).toHaveLength(1);
    warn.mockRestore();
  });

  it("cancels a start that is still waiting on the network", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        signal = init.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) =>
          signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        );
      }),
    );
    const { host, sources } = fakeHost();
    const stream = new AudioStreamVoice(host, "https://cdn.example/a.ogg", {});
    stream.stop();
    await expect(stream.finished).resolves.toBeUndefined();
    expect(signal?.aborted).toBe(true);
    expect(stream.state).toBe("stopped");
    await settle();
    expect(sources).toHaveLength(0);
  });

  it("refuses a source it cannot stream before any request", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { host } = fakeHost();
    expect(() => new AudioStreamVoice(host, "file:///etc/passwd", {})).toThrow(/only https:/u);
    expect(() => new AudioStreamVoice(host, "", {})).toThrow(TypeError);
    expect(() => new AudioStreamVoice(host, "song.ogg", { volume: -1 })).toThrow(RangeError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(redactSource("https://user:pw@cdn.example/a.ogg?x=1#y")).toBe(
      "https://cdn.example/a.ogg",
    );
    expect(redactSource("music/theme.ogg?v=2")).toBe("music/theme.ogg");
  });
});
