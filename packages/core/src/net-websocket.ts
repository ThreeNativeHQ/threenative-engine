import {
  type IDecodedFrame,
  type INormalizedOptions,
  type IWebSocketLike,
  KIND_BIND,
  KIND_BOUND,
  KIND_DATA,
  KIND_HELLO,
  KIND_WELCOME,
  MAX_HELLO_BYTES,
  WEBSOCKET_BUFFERED_HIGH_WATER_BYTES,
  WEBSOCKET_MAX_DATAGRAM_PAYLOAD,
  decodeStandaloneFrame,
  encodeFrame,
  helloPayload,
  invalidArgument,
  isWebSocketOpen,
  parseWelcome,
  webSocketConstructor,
  webSocketUrl,
} from "./net-protocol.js";
import type { INetworkConnection, INetworkMessage, INetworkPoll, INetworkStats } from "./net.js";

/**
 * WebSocket fallback for `connect()`: the same wire v1 frames, with one binary message per
 * frame on one socket. The handshake (HELLO, WELCOME, BIND, BOUND) and DATA route by the
 * header channel ID, and every payload validation, queue limit and drop counter matches the
 * WebTransport path.
 */

type Delivery = "unreliable" | "reliable-ordered";

/** One socket's message inbox: queues messages until the handshake consumes them. */
class SocketInbox {
  readonly opened: Promise<void>;
  #settleOpen: ((error?: Error) => void) | undefined;
  #queue: Uint8Array[] = [];
  #next: { resolve: (bytes: Uint8Array) => void; reject: (error: Error) => void } | undefined;
  #onMessage: ((bytes: Uint8Array) => void) | undefined;
  #onClose: ((reason: string) => void) | undefined;
  #closedReason: string | null = null;

  constructor(socket: IWebSocketLike) {
    this.opened = new Promise<void>((resolve, reject) => {
      this.#settleOpen = (error?: Error) => {
        this.#settleOpen = undefined;
        if (error !== undefined) reject(error);
        else resolve();
      };
    });
    if (isWebSocketOpen(socket)) this.#settleOpen?.();
    socket.addEventListener("open", () => this.#settleOpen?.());
    socket.addEventListener("message", (event) => this.#receive(event));
    socket.addEventListener("close", (event) => this.#close(closeReason(event)));
    socket.addEventListener("error", () => this.#close("transport error"));
  }

  /** Routes post-handshake messages straight to the connection's inbound pump. */
  deliver(onMessage: (bytes: Uint8Array) => void, onClose: (reason: string) => void): void {
    this.#onMessage = onMessage;
    this.#onClose = onClose;
    if (this.#closedReason !== null) {
      onClose(this.#closedReason);
      return;
    }
    const queued = this.#queue;
    this.#queue = [];
    for (const bytes of queued) onMessage(bytes);
  }

  /** Resolves the next binary message, bounded by the shared connect deadline and signal. */
  next(deadlineAtMs: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (this.#closedReason !== null) {
      return Promise.reject(new Error(`TN_NET_UNAVAILABLE: ${this.#closedReason}`));
    }
    if (Date.now() >= deadlineAtMs)
      return Promise.reject(new Error("TN_NET_TIMEOUT: connect timed out"));
    const queued = this.#queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise<Uint8Array>((resolve, reject) => {
      let settled = false;
      const finish = (error: Error | undefined, bytes?: Uint8Array): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (this.#next === waiter) this.#next = undefined;
        if (error !== undefined) reject(error);
        else resolve(bytes as Uint8Array);
      };
      const waiter = {
        resolve: (bytes: Uint8Array) => finish(undefined, bytes),
        reject: (error: Error) => finish(error),
      };
      const timedOut = (): void => finish(new Error("TN_NET_TIMEOUT: connect timed out"));
      const aborted = (): void => finish(new Error("TN_NET_CANCELLED: aborted"));
      const timer = setTimeout(timedOut, Math.max(0, deadlineAtMs - Date.now()));
      const onAbort = (): void => aborted();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#next = waiter;
      if (signal?.aborted === true) aborted();
    });
  }

  #receive(event: unknown): void {
    const data = (event as { data?: unknown }).data;
    let bytes: Uint8Array;
    if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
    else if (data instanceof Uint8Array) bytes = data;
    else {
      // A text frame or a Blob is not a wire v1 frame: the wire is binary v1 frames only.
      this.#close("protocol error");
      return;
    }
    if (this.#closedReason !== null) return;
    if (this.#onMessage !== undefined) {
      this.#onMessage(bytes);
      return;
    }
    const waiter = this.#next;
    if (waiter !== undefined) {
      waiter.resolve(bytes);
      return;
    }
    this.#queue.push(bytes);
  }

  #close(reason: string): void {
    if (this.#closedReason !== null) return;
    this.#closedReason = reason;
    const waiter = this.#next;
    this.#next = undefined;
    waiter?.reject(new Error(`TN_NET_UNAVAILABLE: ${reason}`));
    this.#settleOpen?.(new Error(`TN_NET_UNAVAILABLE: ${reason}`));
    this.#onClose?.(reason);
  }
}

function closeReason(event: unknown): string {
  const reason = (event as { reason?: unknown }).reason;
  if (typeof reason === "string" && reason.length > 0) return reason;
  return "transport closed";
}

/**
 * Opens one WebSocket session: HELLO/WELCOME, one BIND/BOUND per reliable channel in
 * ascending ID order, then the connection. Everything is bounded by `deadlineAtMs`, the
 * remaining connect budget ("auto" hands over what WebTransport did not spend).
 */
export async function openWebSocketConnection(
  url: string,
  normalized: INormalizedOptions,
  deadlineAtMs: number,
): Promise<INetworkConnection> {
  const Constructor = webSocketConstructor();
  if (Constructor === undefined) throw new Error("TN_NET_UNAVAILABLE: WebSocket is missing");
  // A fallback after WebTransport spent the whole connect budget has no time left to open a
  // socket: fail as a timeout rather than granting the second attempt a fresh budget.
  if (Date.now() >= deadlineAtMs) throw new Error("TN_NET_TIMEOUT: connect timed out");
  const socket = new Constructor(webSocketUrl(url));
  socket.binaryType = "arraybuffer";
  const inbox = new SocketInbox(socket);
  try {
    await awaitOpened(inbox, deadlineAtMs, normalized.signal);
    const hello = helloPayload(normalized);
    if (hello.length > MAX_HELLO_BYTES)
      throw invalidArgument("handshake payload exceeds 4096 bytes");
    sendHandshake(socket, encodeFrame(KIND_HELLO, 0, hello));
    const welcomeFrame = await nextFrame(inbox, deadlineAtMs, normalized.signal);
    if (welcomeFrame.kind !== KIND_WELCOME || welcomeFrame.channel !== 0)
      throw new Error("TN_NET_PROTOCOL: expected WELCOME");
    const welcome = parseWelcome(welcomeFrame.payload, normalized.applicationProtocol);
    const expected = [...normalized.channels].sort((left, right) => left.id - right.id);
    const offered = [...welcome.channels].sort((left, right) => left.id - right.id);
    if (JSON.stringify(expected) !== JSON.stringify(offered))
      throw new Error("TN_NET_PROTOCOL: WELCOME channels mismatch");
    const messageLimit = Math.min(
      normalized.maxReliableMessageBytes,
      welcome.maxReliableMessageBytes,
    );
    const queueLimit = Math.min(normalized.maxQueuedReliableBytes, welcome.maxQueuedReliableBytes);
    const datagramLimit = Math.min(normalized.maxQueuedDatagrams, welcome.maxQueuedDatagrams);
    if (messageLimit > queueLimit) throw new Error("TN_NET_PROTOCOL: invalid negotiated limits");
    const reliableIds = expected
      .filter((channel) => channel.delivery === "reliable-ordered")
      .map((channel) => channel.id);
    for (const channelId of reliableIds) {
      sendHandshake(socket, encodeFrame(KIND_BIND, channelId, new Uint8Array(0)));
      const bound = await nextFrame(inbox, deadlineAtMs, normalized.signal);
      if (bound.kind !== KIND_BOUND || bound.channel !== channelId)
        throw new Error("TN_NET_PROTOCOL: expected BOUND");
      if (bound.payload.length !== 0) throw new Error("TN_NET_PROTOCOL: BOUND carries payload");
    }
    return createWebSocketConnection({
      channelById: new Map(
        normalized.channels.map((channel) => [channel.id, channel.delivery as Delivery]),
      ),
      inbox,
      maxDatagramPayload: WEBSOCKET_MAX_DATAGRAM_PAYLOAD,
      maxQueuedDatagrams: datagramLimit,
      maxQueuedReliableBytes: queueLimit,
      maxReliableMessageBytes: messageLimit,
      sessionId: welcome.sessionId,
      socket,
    });
  } catch (error) {
    try {
      socket.close();
    } catch {
      /* best effort */
    }
    if (normalized.signal?.aborted) throw new Error("TN_NET_CANCELLED: aborted");
    if (error instanceof Error && error.message.startsWith("TN_NET_")) throw error;
    if (error instanceof Error) throw new Error(`TN_NET_PROTOCOL: ${error.message}`);
    throw new Error("TN_NET_UNAVAILABLE: handshake failed");
  }
}

function sendHandshake(socket: IWebSocketLike, frame: Uint8Array): void {
  try {
    socket.send(frame);
  } catch {
    throw new Error("TN_NET_UNAVAILABLE: websocket is not open");
  }
}

/** Waits for the socket to open, bounded by the shared connect deadline and signal. */
function awaitOpened(
  inbox: SocketInbox,
  deadlineAtMs: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (Date.now() >= deadlineAtMs) {
    return Promise.reject(new Error("TN_NET_TIMEOUT: connect timed out"));
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (error !== undefined) reject(error);
      else resolve();
    };
    const timer = setTimeout(
      () => finish(new Error("TN_NET_TIMEOUT: connect timed out")),
      Math.max(0, deadlineAtMs - Date.now()),
    );
    const onAbort = (): void => finish(new Error("TN_NET_CANCELLED: aborted"));
    signal?.addEventListener("abort", onAbort, { once: true });
    inbox.opened.then(
      () => finish(),
      (error: unknown) => finish(error instanceof Error ? error : new Error(String(error))),
    );
    if (signal?.aborted === true) onAbort();
  });
}

async function nextFrame(
  inbox: SocketInbox,
  deadlineAtMs: number,
  signal: AbortSignal | undefined,
): Promise<IDecodedFrame> {
  return decodeStandaloneFrame(await inbox.next(deadlineAtMs, signal));
}

interface IEstablishedWebSocket {
  channelById: Map<number, Delivery>;
  inbox: SocketInbox;
  maxDatagramPayload: number;
  maxQueuedDatagrams: number;
  maxQueuedReliableBytes: number;
  maxReliableMessageBytes: number;
  sessionId: string;
  socket: IWebSocketLike;
}

function createWebSocketConnection(established: IEstablishedWebSocket): INetworkConnection {
  const { channelById, inbox, socket } = established;
  let state: "connected" | "closing" | "closed" = "connected";
  let disconnectReason: string | null = null;
  let disconnectReported = false;
  let locallyClosed = false;
  let closePromise: Promise<void> | undefined;
  let droppedDatagrams = 0;
  let queuedReliableBytes = 0;
  const pendingReliable: { channel: number; bytes: Uint8Array }[] = [];
  // Newest pending message per unreliable channel while the socket's send buffer is past the
  // high-water mark; a replaced message is a counted local drop, never network packet loss.
  const pendingUnreliable = new Map<number, Uint8Array>();
  const receiveQueue: INetworkMessage[] = [];

  const statsBase = {
    transport: "websocket" as const,
    sessionId: established.sessionId,
    maxDatagramPayload: established.maxDatagramPayload,
    maxReliableMessageBytes: established.maxReliableMessageBytes,
    maxQueuedReliableBytes: established.maxQueuedReliableBytes,
    maxQueuedDatagrams: established.maxQueuedDatagrams,
  };

  const markDisconnected = (reason: string | null): void => {
    if (state === "closed") return;
    state = "closed";
    disconnectReason = reason;
  };

  const flush = (): void => {
    while (state === "connected" && socket.bufferedAmount <= WEBSOCKET_BUFFERED_HIGH_WATER_BYTES) {
      let frame: Uint8Array | undefined;
      if (pendingUnreliable.size > 0) {
        const next = pendingUnreliable.entries().next();
        if (next.done !== true) {
          pendingUnreliable.delete(next.value[0]);
          frame = encodeFrame(KIND_DATA, next.value[0], next.value[1]);
        }
      } else if (pendingReliable.length > 0) {
        const next = pendingReliable.shift();
        if (next !== undefined) {
          queuedReliableBytes -= next.bytes.length;
          frame = encodeFrame(KIND_DATA, next.channel, next.bytes);
        }
      }
      if (frame === undefined) return;
      try {
        socket.send(frame);
      } catch {
        markDisconnected("transport error");
        return;
      }
    }
  };

  const enqueueReceived = (channel: number, data: Uint8Array): void => {
    const delivery = channelById.get(channel);
    if (delivery === "reliable-ordered") {
      receiveQueue.push({ channel, data });
      return;
    }
    const unreliableCount = receiveQueue.filter(
      (message) => channelById.get(message.channel) === "unreliable",
    ).length;
    if (unreliableCount >= established.maxQueuedDatagrams) {
      const index = receiveQueue.findIndex(
        (message) => channelById.get(message.channel) === "unreliable",
      );
      if (index >= 0) receiveQueue.splice(index, 1);
      droppedDatagrams += 1;
    }
    receiveQueue.push({ channel, data });
  };

  const failProtocol = (): void => {
    markDisconnected("protocol error");
    locallyClosed = true;
    try {
      socket.close(1002, "protocol error");
    } catch {
      /* best effort */
    }
  };

  const receiveMessage = (bytes: Uint8Array): void => {
    if (state !== "connected") return;
    let frame: IDecodedFrame;
    try {
      frame = decodeStandaloneFrame(bytes);
    } catch {
      failProtocol();
      return;
    }
    if (frame.kind !== KIND_DATA || !channelById.has(frame.channel)) {
      failProtocol();
      return;
    }
    enqueueReceived(frame.channel, frame.payload);
  };

  inbox.deliver(receiveMessage, (reason) => {
    if (locallyClosed) return;
    if (reason === "protocol error") {
      failProtocol();
      return;
    }
    markDisconnected(reason);
  });

  return {
    send(channel: number, data: Uint8Array): boolean {
      const delivery = channelById.get(channel);
      if (delivery === undefined) throw new Error("TN_NET_INVALID_ARGUMENT: unknown channel");
      if (!(data instanceof Uint8Array))
        throw new Error("TN_NET_INVALID_ARGUMENT: data must be bytes");
      if (state !== "connected") throw new Error("TN_NET_CLOSED: connection is closed");
      const bytes = Uint8Array.from(data);
      if (delivery === "reliable-ordered") {
        if (bytes.length > established.maxReliableMessageBytes)
          throw new Error("TN_NET_MESSAGE_TOO_LARGE: reliable message exceeds limit");
        if (queuedReliableBytes + bytes.length > established.maxQueuedReliableBytes) return false;
        pendingReliable.push({ channel, bytes });
        queuedReliableBytes += bytes.length;
        flush();
        return true;
      }
      if (bytes.length > established.maxDatagramPayload)
        throw new Error("TN_NET_MESSAGE_TOO_LARGE: datagram exceeds limit");
      if (pendingUnreliable.has(channel)) droppedDatagrams += 1;
      pendingUnreliable.set(channel, bytes);
      flush();
      return true;
    },
    poll(): INetworkPoll {
      flush();
      const room = established.maxQueuedDatagrams * 2;
      const messages = receiveQueue.splice(0, Math.max(0, room));
      if (state === "closed" && !disconnectReported) {
        disconnectReported = true;
        return { messages, disconnected: true, reason: disconnectReason };
      }
      return { messages, disconnected: false, reason: null };
    },
    getStats(): INetworkStats {
      return {
        ...statsBase,
        state,
        queuedReliableBytes,
        queuedDatagrams: pendingUnreliable.size,
        droppedDatagrams,
        rttMs: null,
      };
    },
    close(): Promise<void> {
      if (closePromise !== undefined) return closePromise;
      if (state === "connected") state = "closing";
      locallyClosed = true;
      closePromise = (async () => {
        receiveQueue.length = 0;
        pendingReliable.length = 0;
        pendingUnreliable.clear();
        queuedReliableBytes = 0;
        try {
          socket.close(1000);
        } catch {
          /* best effort */
        }
        state = "closed";
      })();
      return closePromise;
    },
  };
}
