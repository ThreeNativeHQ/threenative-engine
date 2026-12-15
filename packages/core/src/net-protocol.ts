import type { INetworkOptions } from "./net.js";

const WIRE_VERSION = 1;
export const KIND_HELLO = 1;
export const KIND_WELCOME = 2;
export const KIND_BIND = 3;
export const KIND_BOUND = 4;
export const KIND_DATA = 16;
export const HEADER_BYTES = 8;
export const MAX_HELLO_BYTES = 4096;
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RELIABLE_MESSAGE_BYTES = 65_536;
const DEFAULT_MAX_QUEUED_RELIABLE_BYTES = 1_048_576;
const DEFAULT_MAX_QUEUED_DATAGRAMS = 256;
/**
 * The outbound datagram payload the WebSocket path reports. WebSocket has no datagram size of
 * its own, so it uses the 1200-byte QUIC datagram floor PROTOCOL.md guarantees the
 * WebTransport path, minus the 8-byte wire v1 header. Game message sizing does not change
 * with the transport.
 */
export const WEBSOCKET_MAX_DATAGRAM_PAYLOAD = 1200 - HEADER_BYTES;
/**
 * Fixed WebSocket send-buffer high-water mark. Past it the socket is treated as stalled: an
 * unreliable channel keeps only its newest pending message and reliable admission stops at
 * the configured queue limit.
 */
export const WEBSOCKET_BUFFERED_HIGH_WATER_BYTES = 65_536;
const LOCAL_HTTP_HOSTNAMES = new Set(["localhost", "127.0.0.1"]);
export type NetworkTransport = "auto" | "webtransport" | "websocket";

export interface INormalizedOptions {
  applicationProtocol: string;
  credential: string;
  channels: { id: number; delivery: "unreliable" | "reliable-ordered" }[];
  signal: AbortSignal | undefined;
  transport: NetworkTransport;
  connectTimeoutMs: number;
  maxReliableMessageBytes: number;
  maxQueuedReliableBytes: number;
  maxQueuedDatagrams: number;
}

export interface IDecodedFrame {
  kind: number;
  channel: number;
  payload: Uint8Array;
}

export interface IWebTransportLike {
  ready: Promise<unknown>;
  closed: Promise<unknown>;
  datagrams: {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    maxDatagramSize?: number;
  };
  createBidirectionalStream():
    | Promise<{
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<Uint8Array>;
      }>
    | {
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<Uint8Array>;
      };
  close(): void;
}

export type IWebTransportConstructor = new (url: string, options?: object) => IWebTransportLike;

/**
 * The subset of the browser WebSocket a session needs: binary messages, bufferedAmount for
 * the stall high-water mark, and the standard events. Mystral native has no WebSocket global
 * until PRD-989; feature detection keeps this path absent there.
 */
export interface IWebSocketLike {
  binaryType: string;
  readonly bufferedAmount: number;
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void, options?: object): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export type IWebSocketConstructor = new (url: string) => IWebSocketLike;

const WEBSOCKET_OPEN_STATE = 1;

export function invalidArgument(message: string): Error {
  return new Error(`TN_NET_INVALID_ARGUMENT: ${message}`);
}

/** The HELLO payload both transports send as their first frame. */
export function helloPayload(normalized: INormalizedOptions): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      applicationProtocol: normalized.applicationProtocol,
      credential: normalized.credential,
      channels: normalized.channels.map((channel) => ({
        id: channel.id,
        delivery: channel.delivery,
      })),
      maxReliableMessageBytes: normalized.maxReliableMessageBytes,
      maxQueuedReliableBytes: normalized.maxQueuedReliableBytes,
      maxQueuedDatagrams: normalized.maxQueuedDatagrams,
    }),
  );
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isLocalHttpHostname(hostname: string): boolean {
  return LOCAL_HTTP_HOSTNAMES.has(hostname);
}

/** True for the localhost plain-HTTP URLs that skip WebTransport and use ws: directly. */
export function isLocalHttpUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "http:" && isLocalHttpHostname(parsed.hostname);
}

/** The same endpoint with the WebSocket scheme: wss: for https:, ws: for the local http:. */
export function webSocketUrl(url: string): string {
  const parsed = new URL(url);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  return parsed.toString();
}

export function normalizeOptions(url: string, options: INetworkOptions): INormalizedOptions {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw invalidArgument("url must be a valid URL");
  }
  if (parsed.username !== "" || parsed.password !== "")
    throw invalidArgument("url must not carry credentials");
  const localHttp = parsed.protocol === "http:" && isLocalHttpHostname(parsed.hostname);
  if (parsed.protocol !== "https:" && !localHttp) throw invalidArgument("url must use https");
  if (options === null || typeof options !== "object")
    throw invalidArgument("options are required");
  const transport = options.transport ?? "auto";
  if (transport !== "auto" && transport !== "webtransport" && transport !== "websocket")
    throw invalidArgument("transport must be auto, webtransport or websocket");
  if (localHttp && transport === "webtransport")
    throw invalidArgument("http is allowed only on the WebSocket transport");
  if (typeof options.applicationProtocol !== "string")
    throw invalidArgument("applicationProtocol is required");
  if (
    options.applicationProtocol.length < 1 ||
    options.applicationProtocol.length > 64 ||
    !/^[\x20-\x7e]+$/u.test(options.applicationProtocol)
  )
    throw invalidArgument("applicationProtocol must be 1-64 printable ASCII characters");
  if (typeof options.credential !== "string" || options.credential.length === 0)
    throw invalidArgument("credential must be nonempty");
  if (
    !Array.isArray(options.channels) ||
    options.channels.length < 1 ||
    options.channels.length > 32
  )
    throw invalidArgument("channels must list 1-32 entries");
  const seen = new Set<number>();
  const channels = options.channels.map((channel) => {
    if (channel === null || typeof channel !== "object")
      throw invalidArgument("channel entries are required");
    if (!Number.isInteger(channel.id) || channel.id < 1 || channel.id > 65535)
      throw invalidArgument("channel ids must be integers 1-65535");
    if (channel.delivery !== "unreliable" && channel.delivery !== "reliable-ordered")
      throw invalidArgument("channel delivery is unknown");
    if (seen.has(channel.id)) throw invalidArgument("channel ids must be unique");
    seen.add(channel.id);
    return { id: channel.id, delivery: channel.delivery };
  });
  if (options.signal !== undefined && !(options.signal instanceof AbortSignal))
    throw invalidArgument("signal must be an AbortSignal");
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const maxReliableMessageBytes =
    options.maxReliableMessageBytes ?? DEFAULT_MAX_RELIABLE_MESSAGE_BYTES;
  const maxQueuedReliableBytes =
    options.maxQueuedReliableBytes ?? DEFAULT_MAX_QUEUED_RELIABLE_BYTES;
  const maxQueuedDatagrams = options.maxQueuedDatagrams ?? DEFAULT_MAX_QUEUED_DATAGRAMS;
  if (!isPositiveSafeInteger(connectTimeoutMs))
    throw invalidArgument("connectTimeoutMs must be positive");
  if (!isPositiveSafeInteger(maxReliableMessageBytes))
    throw invalidArgument("maxReliableMessageBytes must be positive");
  if (!isPositiveSafeInteger(maxQueuedReliableBytes))
    throw invalidArgument("maxQueuedReliableBytes must be positive");
  if (!isPositiveSafeInteger(maxQueuedDatagrams))
    throw invalidArgument("maxQueuedDatagrams must be positive");
  if (maxReliableMessageBytes > maxQueuedReliableBytes)
    throw invalidArgument("message limit cannot exceed queue limit");
  return {
    applicationProtocol: options.applicationProtocol,
    credential: options.credential,
    channels,
    signal: options.signal,
    transport,
    connectTimeoutMs,
    maxReliableMessageBytes,
    maxQueuedReliableBytes,
    maxQueuedDatagrams,
  };
}

export function encodeFrame(kind: number, channel: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES + payload.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out[0] = WIRE_VERSION;
  out[1] = kind;
  view.setUint16(2, channel);
  view.setUint32(4, payload.length);
  out.set(payload, HEADER_BYTES);
  return out;
}

function checkFrameHead(version: number, kind: number, channel: number): void {
  if (version !== WIRE_VERSION) throw new Error("TN_NET_PROTOCOL: unknown wire version");
  if (
    kind !== KIND_HELLO &&
    kind !== KIND_WELCOME &&
    kind !== KIND_BIND &&
    kind !== KIND_BOUND &&
    kind !== KIND_DATA
  )
    throw new Error("TN_NET_PROTOCOL: unknown frame kind");
  if (kind === KIND_DATA && channel === 0) throw new Error("TN_NET_PROTOCOL: DATA on channel 0");
}

export function decodeStandaloneFrame(bytes: Uint8Array): IDecodedFrame {
  if (bytes.length < HEADER_BYTES) throw new Error("TN_NET_PROTOCOL: truncated header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[0] ?? 0;
  const kind = bytes[1] ?? 0;
  const channel = view.getUint16(2);
  const length = view.getUint32(4);
  checkFrameHead(version, kind, channel);
  if (bytes.length !== HEADER_BYTES + length)
    throw new Error("TN_NET_PROTOCOL: bad datagram length");
  return { kind, channel, payload: bytes.slice(HEADER_BYTES) };
}

/** Decode at most one complete frame; trailing bytes stay as a raw view for later calls. */
function readStreamFrame(
  buffer: Uint8Array,
  limit: number,
): { frame: IDecodedFrame; rest: Uint8Array } | undefined {
  if (buffer.length < HEADER_BYTES) return undefined;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const version = buffer[0] ?? 0;
  const kind = buffer[1] ?? 0;
  const channel = view.getUint16(2);
  const length = view.getUint32(4);
  checkFrameHead(version, kind, channel);
  if (length > limit) throw new Error("TN_NET_PROTOCOL: frame exceeds limit");
  const frameBytes = HEADER_BYTES + length;
  if (frameBytes > buffer.length) return undefined;
  return {
    frame: { kind, channel, payload: buffer.slice(HEADER_BYTES, frameBytes) },
    rest: buffer.subarray(frameBytes),
  };
}

export function webTransportConstructor(): IWebTransportConstructor | undefined {
  const value = (globalThis as Record<string, unknown>).WebTransport;
  if (typeof value !== "function") return undefined;
  return value as IWebTransportConstructor;
}

export function webSocketConstructor(): IWebSocketConstructor | undefined {
  const value = (globalThis as Record<string, unknown>).WebSocket;
  if (typeof value !== "function") return undefined;
  return value as IWebSocketConstructor;
}

/** True when a constructed socket already reports itself open (a test double may start open). */
export function isWebSocketOpen(socket: IWebSocketLike): boolean {
  return socket.readyState === WEBSOCKET_OPEN_STATE;
}

export function parseWelcome(
  payload: Uint8Array,
  expectedProtocol: string,
): {
  sessionId: string;
  channels: { id: number; delivery: "unreliable" | "reliable-ordered" }[];
  maxReliableMessageBytes: number;
  maxQueuedReliableBytes: number;
  maxQueuedDatagrams: number;
} {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  if (
    Object.keys(parsed).sort().join(",") !==
    "applicationProtocol,channels,maxQueuedDatagrams,maxQueuedReliableBytes,maxReliableMessageBytes,sessionId"
  )
    throw new Error("TN_NET_PROTOCOL: WELCOME has unexpected keys");
  if (parsed.applicationProtocol !== expectedProtocol)
    throw new Error("TN_NET_PROTOCOL: WELCOME protocol mismatch");
  if (typeof parsed.sessionId !== "string" || !/^[0-9a-f]{32}$/u.test(parsed.sessionId))
    throw new Error("TN_NET_PROTOCOL: WELCOME session id is invalid");
  if (!Array.isArray(parsed.channels))
    throw new Error("TN_NET_PROTOCOL: WELCOME channels are invalid");
  const channels = (parsed.channels as unknown[]).map((entry) => {
    if (entry === null || typeof entry !== "object")
      throw new Error("TN_NET_PROTOCOL: bad channel");
    const record = entry as Record<string, unknown>;
    if (Object.keys(record).sort().join(",") !== "delivery,id")
      throw new Error("TN_NET_PROTOCOL: bad channel shape");
    if (!Number.isInteger(record.id) || (record.id as number) < 1 || (record.id as number) > 65535)
      throw new Error("TN_NET_PROTOCOL: bad channel id");
    if (record.delivery !== "unreliable" && record.delivery !== "reliable-ordered")
      throw new Error("TN_NET_PROTOCOL: bad delivery");
    return {
      id: record.id as number,
      delivery: record.delivery as "unreliable" | "reliable-ordered",
    };
  });
  for (const key of [
    "maxReliableMessageBytes",
    "maxQueuedReliableBytes",
    "maxQueuedDatagrams",
  ] as const) {
    const value = parsed[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
      throw new Error("TN_NET_PROTOCOL: bad WELCOME limit");
  }
  const messageLimit = parsed.maxReliableMessageBytes as number;
  const queueLimit = parsed.maxQueuedReliableBytes as number;
  if (messageLimit > queueLimit) throw new Error("TN_NET_PROTOCOL: invalid negotiated limits");
  return {
    sessionId: parsed.sessionId as string,
    channels,
    maxReliableMessageBytes: messageLimit,
    maxQueuedReliableBytes: queueLimit,
    maxQueuedDatagrams: parsed.maxQueuedDatagrams as number,
  };
}

export async function writeAll(
  writable: WritableStream<Uint8Array>,
  bytes: Uint8Array,
): Promise<void> {
  const writer = writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const out = new Uint8Array(left.length + right.length);
  out.set(left, 0);
  out.set(right, left.length);
  return out;
}

export function asBytes(chunk: unknown): Uint8Array<ArrayBuffer> {
  if (chunk instanceof Uint8Array) return Uint8Array.from(chunk);
  if (chunk instanceof ArrayBuffer) return Uint8Array.from(new Uint8Array(chunk));
  return Uint8Array.from(new Uint8Array(chunk as ArrayBuffer));
}

/** Incremental stream-frame reader used for handshake and reliable channels. */
export class FrameReader {
  #reader: ReadableStreamDefaultReader<Uint8Array>;
  #buffer: Uint8Array = new Uint8Array(0);
  #limit: number;
  #released = false;

  constructor(readable: ReadableStream<Uint8Array>, limit: number) {
    this.#reader = readable.getReader();
    this.#limit = limit;
  }

  async nextFrame(signal?: AbortSignal): Promise<IDecodedFrame> {
    for (;;) {
      if (signal?.aborted) throw new Error("TN_NET_CANCELLED: aborted");
      const decoded = readStreamFrame(this.#buffer, this.#limit);
      if (decoded !== undefined) {
        this.#buffer = decoded.rest.length === 0 ? new Uint8Array(0) : decoded.rest;
        return decoded.frame;
      }
      if (this.#buffer.length > this.#limit + HEADER_BYTES)
        throw new Error("TN_NET_PROTOCOL: frame exceeds limit");
      const abort = new Promise<never>((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("TN_NET_CANCELLED: aborted")), {
          once: true,
        });
      });
      const read =
        signal === undefined
          ? await this.#reader.read()
          : await Promise.race([this.#reader.read(), abort]);
      if (read.done) throw new Error("TN_NET_PROTOCOL: stream ended");
      const chunk = asBytes(read.value);
      this.#buffer = this.#buffer.length === 0 ? chunk : concatBytes(this.#buffer, chunk);
    }
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    try {
      this.#reader.releaseLock();
    } catch {
      /* already released */
    }
  }

  cancel(reason: unknown): Promise<void> {
    try {
      return this.#reader.cancel(reason);
    } catch {
      return Promise.resolve();
    }
  }
}
