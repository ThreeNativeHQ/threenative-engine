// WebSocket fallback for `@threenative/core/net` (PRD-011): one wire v1 frame
// per binary message, HELLO/WELCOME plus BIND/BOUND over one socket, and a
// bounded send queue that keeps only the newest unreliable frame per channel.

import type {
  INetworkChannel,
  INetworkConnection,
  INetworkMessage,
  INetworkOptions,
  INetworkPoll,
  INetworkStats,
} from "@threenative/core/net";

/** Connection stats with the transport the SDK actually used (PRD-011). */
export interface IMmoNetworkStats extends Omit<INetworkStats, "transport"> {
  transport: "webtransport" | "websocket";
}

/** `INetworkConnection` with PRD-011 transport stats. */
export interface MmoConnection extends Omit<INetworkConnection, "getStats"> {
  getStats(): IMmoNetworkStats;
}

const KIND_HELLO = 1;
const KIND_WELCOME = 2;
const KIND_BIND = 3;
const KIND_BOUND = 4;
const KIND_DATA = 16;
const HEADER_BYTES = 8;
const WIRE_VERSION = 1;
/** PROTOCOL.md connect defaults. */
const DEFAULT_LIMITS = {
  maxReliableMessageBytes: 65536,
  maxQueuedReliableBytes: 1048576,
  maxQueuedDatagrams: 256,
};
const DEFAULT_CONNECT_TIMEOUT_MS = 10000;
/** Retry a stalled flush; the 20 Hz loops replace the pending frame meanwhile. */
const FLUSH_RETRY_MS = 10;

interface Frame {
  kind: number;
  channel: number;
  payload: Uint8Array;
}

/** The slice of `WebSocket` the adapter needs; tests use a stalled fake. */
export interface WsSocket {
  binaryType: string;
  readonly bufferedAmount: number;
  send(data: ArrayBuffer | ArrayBufferView<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

interface NormalizedOptions {
  applicationProtocol: string;
  credential: string;
  channels: readonly INetworkChannel[];
  signal: AbortSignal | undefined;
  connectTimeoutMs: number;
  maxReliableMessageBytes: number;
  maxQueuedReliableBytes: number;
  maxQueuedDatagrams: number;
}

function invalidArgument(message: string): Error {
  return new Error(`TN_NET_INVALID_ARGUMENT: ${message}`);
}

function protocolError(message: string): Error {
  return new Error(`TN_NET_PROTOCOL: ${message}`);
}

function timeoutError(): Error {
  return new Error("TN_NET_TIMEOUT: connect timed out");
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function normalize(options: INetworkOptions): NormalizedOptions {
  if (typeof options.applicationProtocol !== "string") {
    throw invalidArgument("applicationProtocol must be a string");
  }
  if (typeof options.credential !== "string" || options.credential.length === 0) {
    throw invalidArgument("credential must not be empty");
  }
  if (options.channels.length === 0 || options.channels.length > 32) {
    throw invalidArgument("channels must hold 1-32 entries");
  }
  const ids = new Set<number>();
  for (const channel of options.channels) {
    if (!Number.isInteger(channel.id) || channel.id < 1 || channel.id > 65535) {
      throw invalidArgument("channel ids must be 1-65535");
    }
    if (ids.has(channel.id)) throw invalidArgument(`duplicate channel ${channel.id}`);
    if (channel.delivery !== "unreliable" && channel.delivery !== "reliable-ordered") {
      throw invalidArgument(`unknown delivery for channel ${channel.id}`);
    }
    ids.add(channel.id);
  }
  const limits = {
    maxReliableMessageBytes:
      options.maxReliableMessageBytes ?? DEFAULT_LIMITS.maxReliableMessageBytes,
    maxQueuedReliableBytes: options.maxQueuedReliableBytes ?? DEFAULT_LIMITS.maxQueuedReliableBytes,
    maxQueuedDatagrams: options.maxQueuedDatagrams ?? DEFAULT_LIMITS.maxQueuedDatagrams,
  };
  if (
    !isPositiveSafeInteger(limits.maxReliableMessageBytes) ||
    !isPositiveSafeInteger(limits.maxQueuedReliableBytes) ||
    !isPositiveSafeInteger(limits.maxQueuedDatagrams) ||
    limits.maxReliableMessageBytes > limits.maxQueuedReliableBytes
  ) {
    throw invalidArgument("limits must be positive and fit their queues");
  }
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  if (!isPositiveSafeInteger(connectTimeoutMs)) {
    throw invalidArgument("connectTimeoutMs must be a positive integer");
  }
  return {
    applicationProtocol: options.applicationProtocol,
    credential: options.credential,
    channels: options.channels,
    signal: options.signal,
    connectTimeoutMs,
    ...limits,
  };
}

/** `https://host:4433/` and `http://host:4433/` become `wss://`/`ws://` on `/ws`. */
export function websocketUrl(gatewayUrl: string): string {
  const url = new URL(gatewayUrl);
  if (url.protocol === "https:") url.protocol = "wss:";
  else if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw invalidArgument(`unsupported gateway URL ${gatewayUrl}`);
  }
  url.pathname = "/ws";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function encodeFrame(kind: number, channel: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(HEADER_BYTES + payload.length);
  frame[0] = WIRE_VERSION;
  frame[1] = kind;
  frame[2] = channel >> 8;
  frame[3] = channel & 0xff;
  new DataView(frame.buffer).setUint32(4, payload.length, false);
  frame.set(payload, HEADER_BYTES);
  return frame;
}

function decodeFrame(bytes: Uint8Array): Frame {
  if (bytes.length < HEADER_BYTES) {
    throw protocolError("truncated frame header");
  }
  if (bytes[0] !== WIRE_VERSION) {
    throw protocolError(`wire version ${bytes[0] ?? 0}, want 1`);
  }
  const kind = bytes[1] ?? 0;
  if (![KIND_HELLO, KIND_WELCOME, KIND_BIND, KIND_BOUND, KIND_DATA].includes(kind)) {
    throw protocolError(`unknown kind ${kind}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channel = view.getUint16(2, false);
  const length = view.getUint32(4, false);
  if (length !== bytes.length - HEADER_BYTES) {
    throw protocolError("one WS message carries exactly one frame");
  }
  if (kind === KIND_HELLO || kind === KIND_WELCOME) {
    if (channel !== 0)
      throw protocolError(`${kind === KIND_HELLO ? "HELLO" : "WELCOME"} on channel 0`);
  } else if (channel === 0) {
    throw protocolError("frame on channel 0");
  }
  return {
    kind,
    channel,
    payload: bytes.slice(HEADER_BYTES),
  };
}

function frameBytes(event: unknown): Uint8Array {
  const data = (event as { data?: unknown }).data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  throw protocolError("WS message is not binary");
}

class WebSocketConnection implements MmoConnection {
  private readonly socket: WsSocket;
  private readonly options: NormalizedOptions;
  private readonly channelById = new Map<number, "unreliable" | "reliable-ordered">();
  private readonly reliableChannels: number[];
  private readonly unreliableChannels = new Set<number>();

  private state: "connected" | "closing" | "closed" = "closing";
  private ready = false;
  private opened = false;
  private closedByUs = false;
  private handshakeError: Error | undefined;
  private readonly frames: Frame[] = [];
  private wake: (() => void) | undefined;
  private openWaiter: { resolve: () => void; reject: (error: Error) => void } | undefined;

  private sessionId = "";
  private maxReliableMessageBytes = DEFAULT_LIMITS.maxReliableMessageBytes;
  private maxQueuedReliableBytes = DEFAULT_LIMITS.maxQueuedReliableBytes;
  private maxQueuedDatagrams = DEFAULT_LIMITS.maxQueuedDatagrams;

  private readonly received: INetworkMessage[] = [];
  private readonly pendingUnreliable = new Map<number, Uint8Array>();
  private readonly pendingReliable: { channel: number; data: Uint8Array }[] = [];
  private queuedReliableBytes = 0;
  private droppedDatagrams = 0;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;

  private disconnectReported = false;
  private disconnectReason: string | null = null;

  constructor(socket: WsSocket, options: NormalizedOptions) {
    this.socket = socket;
    this.options = options;
    for (const channel of options.channels) {
      this.channelById.set(channel.id, channel.delivery);
    }
    this.reliableChannels = options.channels
      .filter((channel) => channel.delivery === "reliable-ordered")
      .map((channel) => channel.id)
      .sort((a, b) => a - b);
    for (const channel of options.channels) {
      if (channel.delivery === "unreliable") this.unreliableChannels.add(channel.id);
    }
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", () => this.onOpen());
    socket.addEventListener("message", (event) => this.onMessage(event));
    socket.addEventListener("close", (event) => this.onClose(event));
    socket.addEventListener("error", () => this.onError());
  }

  async open(): Promise<void> {
    const deadline = Date.now() + this.options.connectTimeoutMs;
    if (this.options.signal?.aborted) {
      throw new Error("TN_NET_CANCELLED: aborted before connect");
    }
    this.options.signal?.addEventListener(
      "abort",
      () => this.failConnect(new Error("TN_NET_CANCELLED: aborted")),
      { once: true },
    );
    await this.waitForOpen(deadline);
    this.sendFrame(
      encodeFrame(
        KIND_HELLO,
        0,
        new TextEncoder().encode(
          JSON.stringify({
            applicationProtocol: this.options.applicationProtocol,
            credential: this.options.credential,
            channels: this.options.channels.map((channel) => ({
              id: channel.id,
              delivery: channel.delivery,
            })),
            maxReliableMessageBytes: this.options.maxReliableMessageBytes,
            maxQueuedReliableBytes: this.options.maxQueuedReliableBytes,
            maxQueuedDatagrams: this.options.maxQueuedDatagrams,
          }),
        ),
      ),
    );
    const welcome = await this.readFrame(deadline);
    if (welcome.kind !== KIND_WELCOME) {
      throw protocolError("expected WELCOME");
    }
    this.applyWelcome(welcome.payload);
    for (const channel of this.reliableChannels) {
      this.sendFrame(encodeFrame(KIND_BIND, channel, new Uint8Array()));
      const bound = await this.readFrame(deadline);
      if (bound.kind !== KIND_BOUND || bound.channel !== channel) {
        throw protocolError("expected BOUND");
      }
      if (bound.payload.length !== 0) {
        throw protocolError("BOUND carries payload");
      }
    }
    this.ready = true;
    this.state = "connected";
    while (this.frames.length > 0) {
      const frame = this.frames.shift();
      if (frame !== undefined) this.onDataFrame(frame);
    }
    this.scheduleFlush(0);
  }

  private applyWelcome(payload: Uint8Array): void {
    let welcome: Record<string, unknown>;
    try {
      welcome = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
    } catch {
      throw protocolError("WELCOME is not JSON");
    }
    if (welcome.applicationProtocol !== this.options.applicationProtocol) {
      throw protocolError("WELCOME application protocol mismatch");
    }
    const sessionId = welcome.sessionId;
    if (typeof sessionId !== "string" || !/^[0-9a-f]{32}$/.test(sessionId)) {
      throw protocolError("WELCOME session id is not 32 hex characters");
    }
    const channels = welcome.channels;
    if (
      JSON.stringify(channels) !==
      JSON.stringify(this.options.channels.map(({ id, delivery }) => ({ id, delivery })))
    ) {
      throw protocolError("WELCOME channels mismatch");
    }
    const message = welcome.maxReliableMessageBytes;
    const queue = welcome.maxQueuedReliableBytes;
    const datagrams = welcome.maxQueuedDatagrams;
    if (
      !isPositiveSafeInteger(message) ||
      !isPositiveSafeInteger(queue) ||
      !isPositiveSafeInteger(datagrams) ||
      message > queue
    ) {
      throw protocolError("WELCOME limits are invalid");
    }
    this.sessionId = sessionId;
    this.maxReliableMessageBytes = message;
    this.maxQueuedReliableBytes = queue;
    this.maxQueuedDatagrams = datagrams;
  }

  private waitForOpen(deadline: number): Promise<void> {
    if (this.opened) return Promise.resolve();
    if (this.handshakeError !== undefined) return Promise.reject(this.handshakeError);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.openWaiter = undefined;
          reject(timeoutError());
        },
        Math.max(0, deadline - Date.now()),
      );
      this.openWaiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  }

  private async readFrame(deadline: number): Promise<Frame> {
    for (;;) {
      const next = this.frames.shift();
      if (next !== undefined) return next;
      if (this.handshakeError !== undefined) throw this.handshakeError;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw timeoutError();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.wake = undefined;
          reject(timeoutError());
        }, remaining);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  private onOpen(): void {
    this.opened = true;
    const waiter = this.openWaiter;
    this.openWaiter = undefined;
    waiter?.resolve();
  }

  private onMessage(event: unknown): void {
    let frame: Frame;
    try {
      frame = decodeFrame(frameBytes(event));
    } catch (error) {
      this.fail(error instanceof Error ? error : protocolError(String(error)));
      return;
    }
    if (!this.ready && this.state !== "closed") {
      this.frames.push(frame);
      const wake = this.wake;
      this.wake = undefined;
      wake?.();
      return;
    }
    this.onDataFrame(frame);
  }

  private onDataFrame(frame: Frame): void {
    if (frame.kind !== KIND_DATA) {
      this.fail(protocolError("expected DATA"));
      return;
    }
    if (!this.channelById.has(frame.channel)) {
      this.fail(protocolError(`unknown channel ${frame.channel}`));
      return;
    }
    if (this.unreliableChannels.has(frame.channel)) {
      const queued = this.received.filter((message) =>
        this.unreliableChannels.has(message.channel),
      ).length;
      if (queued >= this.maxQueuedDatagrams) {
        const oldest = this.received.findIndex((message) =>
          this.unreliableChannels.has(message.channel),
        );
        if (oldest >= 0) {
          this.received.splice(oldest, 1);
          this.droppedDatagrams += 1;
        }
      }
    }
    this.received.push({ channel: frame.channel, data: frame.payload });
  }

  private onClose(event: unknown): void {
    const close = event as { code?: number; reason?: string };
    const reason = close.reason
      ? `WebSocket closed (${close.code ?? 1000}): ${close.reason}`
      : `WebSocket closed (${close.code ?? 1000})`;
    if (!this.ready) {
      this.failConnect(protocolError(reason));
      return;
    }
    if (!this.closedByUs) this.markClosed(reason);
  }

  private onError(): void {
    if (!this.ready) {
      this.failConnect(protocolError("WebSocket error"));
    } else if (!this.closedByUs) {
      this.markClosed("WebSocket error");
    }
  }

  private failConnect(error: Error): void {
    if (this.handshakeError === undefined) this.handshakeError = error;
    const openWaiter = this.openWaiter;
    this.openWaiter = undefined;
    openWaiter?.reject(error);
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
  }

  private fail(error: Error): void {
    if (this.state === "closed") return;
    try {
      this.socket.close(1002, "protocol error");
    } catch {
      /* best effort */
    }
    this.markClosed(error.message);
  }

  private markClosed(reason: string | null): void {
    if (this.state === "closed") return;
    this.state = "closed";
    this.disconnectReason = reason;
    this.clearSendQueues();
    this.failConnect(new Error("TN_NET_CLOSED: connection is closed"));
  }

  private clearSendQueues(): void {
    this.pendingUnreliable.clear();
    this.pendingReliable.length = 0;
    this.queuedReliableBytes = 0;
    if (this.flushTimer !== undefined) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
  }

  private sendFrame(frame: Uint8Array<ArrayBuffer>): void {
    try {
      this.socket.send(frame);
    } catch (error) {
      this.fail(error instanceof Error ? error : protocolError(String(error)));
    }
  }

  send(channel: number, data: Uint8Array): boolean {
    const delivery = this.channelById.get(channel);
    if (delivery === undefined) throw invalidArgument("unknown channel");
    if (!(data instanceof Uint8Array)) throw invalidArgument("data must be bytes");
    if (this.state !== "connected") throw new Error("TN_NET_CLOSED: connection is closed");
    const bytes = Uint8Array.from(data);
    if (bytes.length > this.maxReliableMessageBytes) {
      throw new Error("TN_NET_MESSAGE_TOO_LARGE: message exceeds limit");
    }
    if (delivery === "reliable-ordered") {
      if (this.queuedReliableBytes + bytes.length > this.maxQueuedReliableBytes) {
        return false;
      }
      this.pendingReliable.push({ channel, data: bytes });
      this.queuedReliableBytes += bytes.length;
      this.scheduleFlush(0);
      return true;
    }
    // WS is ordered: keep only the newest frame per unreliable channel.
    if (this.pendingUnreliable.has(channel)) this.droppedDatagrams += 1;
    this.pendingUnreliable.set(channel, bytes);
    this.scheduleFlush(0);
    return true;
  }

  private scheduleFlush(delayMs: number): void {
    if (this.flushTimer !== undefined || !this.ready || this.state === "closed") return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, delayMs);
  }

  private flush(): void {
    if (!this.ready || this.state === "closed") return;
    if (this.socket.bufferedAmount > 0) {
      if (this.hasPending()) this.scheduleFlush(FLUSH_RETRY_MS);
      return;
    }
    while (this.pendingReliable.length > 0 && this.socket.bufferedAmount === 0) {
      const next = this.pendingReliable.shift();
      if (next === undefined) break;
      this.queuedReliableBytes -= next.data.length;
      this.sendFrame(encodeFrame(KIND_DATA, next.channel, next.data));
    }
    for (const [channel, data] of this.pendingUnreliable) {
      if (this.socket.bufferedAmount > 0) break;
      this.pendingUnreliable.delete(channel);
      this.sendFrame(encodeFrame(KIND_DATA, channel, data));
    }
    if (this.hasPending()) this.scheduleFlush(FLUSH_RETRY_MS);
  }

  private hasPending(): boolean {
    return this.pendingReliable.length > 0 || this.pendingUnreliable.size > 0;
  }

  poll(): INetworkPoll {
    const room = this.maxQueuedDatagrams * 2;
    const messages = this.received.splice(0, Math.max(0, room));
    if (this.state === "closed" && !this.disconnectReported) {
      this.disconnectReported = true;
      return { messages, disconnected: true, reason: this.disconnectReason };
    }
    return { messages, disconnected: false, reason: null };
  }

  getStats(): IMmoNetworkStats {
    return {
      transport: "websocket",
      state: this.state,
      sessionId: this.sessionId,
      maxDatagramPayload: this.maxReliableMessageBytes,
      maxReliableMessageBytes: this.maxReliableMessageBytes,
      maxQueuedReliableBytes: this.maxQueuedReliableBytes,
      maxQueuedDatagrams: this.maxQueuedDatagrams,
      queuedReliableBytes: this.queuedReliableBytes,
      queuedDatagrams: this.pendingUnreliable.size,
      droppedDatagrams: this.droppedDatagrams,
      rttMs: null,
    };
  }

  close(): Promise<void> {
    if (this.state === "closed") return Promise.resolve();
    this.closedByUs = true;
    this.state = "closing";
    this.received.length = 0;
    this.clearSendQueues();
    try {
      this.socket.close(1000, "client closed");
    } catch {
      /* best effort */
    }
    this.state = "closed";
    this.disconnectReason = null;
    this.ready = false;
    return Promise.resolve();
  }
}

/**
 * Connects over WebSocket with wire v1 framing (PRD-011). The credential stays
 * in HELLO; `ws://`/`wss://` follows `http://`/`https://` on `/ws`.
 */
export async function connectWebSocket(
  gatewayUrl: string,
  options: INetworkOptions,
  createSocket: (url: string) => WsSocket = (url) => new WebSocket(url),
): Promise<MmoConnection> {
  const normalized = normalize(options);
  const socket = createSocket(websocketUrl(gatewayUrl));
  const connection = new WebSocketConnection(socket, normalized);
  try {
    await connection.open();
  } catch (error) {
    await connection.close();
    throw error;
  }
  return connection;
}
