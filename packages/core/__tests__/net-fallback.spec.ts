import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HEADER_BYTES,
  type IWebTransportLike,
  KIND_BIND,
  KIND_BOUND,
  KIND_DATA,
  KIND_HELLO,
  KIND_WELCOME,
  WEBSOCKET_BUFFERED_HIGH_WATER_BYTES,
  WEBSOCKET_MAX_DATAGRAM_PAYLOAD,
  encodeFrame,
} from "../src/net-protocol.js";
import { type INetworkOptions, connect } from "../src/net.js";

const textEncoder = new TextEncoder();
const SESSION_ID = "0123456789abcdef0123456789abcdef";

function decodeOne(buffer: Uint8Array): { kind: number; channel: number; payload: Uint8Array } {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const length = view.getUint32(4);
  return {
    kind: buffer[1] ?? 0,
    channel: view.getUint16(2),
    payload: buffer.slice(HEADER_BYTES, HEADER_BYTES + length),
  };
}

// ---------------------------------------------------------------------------
// Fake WebSocket peer: a real loopback-shaped socket driven by the test.
// ---------------------------------------------------------------------------

interface IFakeSocketBehavior {
  holdOpen?: boolean;
  rejectOnConnect?: boolean;
  silent?: boolean;
  welcome?: Record<string, unknown>;
  welcomeKind?: number;
  welcomeChannel?: number;
  boundKind?: number;
  boundChannel?: number;
}

class FakeWebSocket {
  static behavior: IFakeSocketBehavior = {};
  static instances: FakeWebSocket[] = [];

  static reset(behavior: IFakeSocketBehavior = {}): void {
    FakeWebSocket.behavior = behavior;
    FakeWebSocket.instances = [];
  }

  binaryType = "";
  bufferedAmount = 0;
  readyState = 0;
  readonly url: string;
  readonly sent: Uint8Array[] = [];
  readonly frames: { kind: number; channel: number; payload: Uint8Array }[] = [];
  readonly closeCalls: { code?: number; reason?: string }[] = [];
  #listeners = new Map<string, ((event: unknown) => void)[]>();
  #behavior: IFakeSocketBehavior;
  #stalled = false;

  constructor(url: string) {
    this.url = url;
    this.#behavior = FakeWebSocket.behavior;
    FakeWebSocket.instances.push(this);
    if (this.#behavior.holdOpen === true) return;
    queueMicrotask(() => {
      if (this.#behavior.rejectOnConnect === true) {
        this.readyState = 3;
        this.#emit("error", {});
        this.#emit("close", { code: 1006, reason: "" });
        return;
      }
      if (this.readyState !== 1) {
        this.readyState = 1;
        this.#emit("open", {});
      }
    });
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(listener);
    this.#listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.#listeners.get(type);
    if (list === undefined) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  send(data: Uint8Array): void {
    if (this.readyState !== 1) throw new Error("InvalidStateError: socket is not open");
    const copy = Uint8Array.from(data);
    this.sent.push(copy);
    if (this.#stalled) this.bufferedAmount += copy.byteLength;
    else this.bufferedAmount = 0;
    this.#handle(copy);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push(code === undefined ? {} : { code, ...(reason ? { reason } : {}) });
    if (this.readyState === 1) {
      this.readyState = 3;
      this.#emit("close", { code: code ?? 1000, reason: reason ?? "" });
    } else {
      this.readyState = 3;
    }
  }

  /** Server → client binary message: one complete wire v1 frame. */
  deliver(bytes: Uint8Array): void {
    this.#emit("message", { data: Uint8Array.from(bytes).buffer });
  }

  deliverText(text: string): void {
    this.#emit("message", { data: text });
  }

  /** Simulates a network stall: the send buffer is past the high-water mark and never drains. */
  stall(): void {
    this.#stalled = true;
    this.bufferedAmount = WEBSOCKET_BUFFERED_HIGH_WATER_BYTES + 1;
  }

  /** Ends the simulated stall and drains the socket's buffer. */
  resume(): void {
    this.#stalled = false;
    this.bufferedAmount = 0;
  }

  serverClose(reason = ""): void {
    this.readyState = 3;
    this.#emit("close", { code: 1000, reason });
  }

  #emit(type: string, event: unknown): void {
    for (const listener of [...(this.#listeners.get(type) ?? [])]) listener(event);
  }

  #handle(bytes: Uint8Array): void {
    const frame = decodeOne(bytes);
    this.frames.push(frame);
    if (this.#behavior.silent === true) return;
    if (frame.kind === KIND_HELLO) {
      const hello = JSON.parse(new TextDecoder().decode(frame.payload)) as Record<string, unknown>;
      const welcome = {
        applicationProtocol: hello.applicationProtocol,
        sessionId: SESSION_ID,
        channels: hello.channels,
        maxReliableMessageBytes: hello.maxReliableMessageBytes,
        maxQueuedReliableBytes: hello.maxQueuedReliableBytes,
        maxQueuedDatagrams: hello.maxQueuedDatagrams,
        ...this.#behavior.welcome,
      };
      this.deliver(
        encodeFrame(
          this.#behavior.welcomeKind ?? KIND_WELCOME,
          this.#behavior.welcomeChannel ?? 0,
          textEncoder.encode(JSON.stringify(welcome)),
        ),
      );
    } else if (frame.kind === KIND_BIND) {
      this.deliver(
        encodeFrame(
          this.#behavior.boundKind ?? KIND_BOUND,
          this.#behavior.boundChannel ?? frame.channel,
          new Uint8Array(0),
        ),
      );
    }
  }
}

function installFakeWebSocket(behavior: IFakeSocketBehavior = {}): void {
  FakeWebSocket.reset(behavior);
  (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;
}

// ---------------------------------------------------------------------------
// Fake WebTransport peer: enough of the session surface for the fallback rules.
// ---------------------------------------------------------------------------

interface IPipe {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  enqueue(chunk: Uint8Array): void;
}

function makePipe(onWrite?: (chunk: Uint8Array) => void): IPipe {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(startController) {
      controller = startController;
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      onWrite?.(chunk);
    },
  });
  return { readable, writable, enqueue: (chunk) => controller.enqueue(chunk) };
}

interface IFakeWebTransportOptions {
  ready?: Promise<unknown>;
  silent?: boolean;
}

class FakeWebTransport {
  static instances: FakeWebTransport[] = [];
  static options: IFakeWebTransportOptions = {};

  static reset(options: IFakeWebTransportOptions = {}): void {
    FakeWebTransport.options = options;
    FakeWebTransport.instances = [];
  }

  readonly url: string;
  readonly ready: Promise<unknown>;
  readonly closed: Promise<unknown>;
  readonly datagrams: {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    maxDatagramSize: number;
  };
  closeCalls = 0;
  #streams: IPipe[] = [];
  #options: IFakeWebTransportOptions;

  constructor(url: string) {
    this.url = url;
    this.#options = FakeWebTransport.options;
    FakeWebTransport.instances.push(this);
    this.ready = this.#options.ready ?? Promise.resolve();
    this.closed = new Promise(() => {});
    this.datagrams = Object.assign(makePipe(), { maxDatagramSize: 1200 });
  }

  createBidirectionalStream(): IPipe {
    const pipe = makePipe((chunk) => {
      if (this.#options.silent === true) return;
      const frame = decodeOne(chunk);
      if (frame.kind === KIND_HELLO) {
        const hello = JSON.parse(new TextDecoder().decode(frame.payload)) as Record<
          string,
          unknown
        >;
        pipe.enqueue(
          encodeFrame(
            KIND_WELCOME,
            0,
            textEncoder.encode(
              JSON.stringify({
                applicationProtocol: hello.applicationProtocol,
                sessionId: SESSION_ID,
                channels: hello.channels,
                maxReliableMessageBytes: hello.maxReliableMessageBytes,
                maxQueuedReliableBytes: hello.maxQueuedReliableBytes,
                maxQueuedDatagrams: hello.maxQueuedDatagrams,
              }),
            ),
          ),
        );
      } else if (frame.kind === KIND_BIND) {
        pipe.enqueue(encodeFrame(KIND_BOUND, frame.channel, new Uint8Array(0)));
      }
    });
    this.#streams.push(pipe);
    return pipe;
  }

  close(): void {
    this.closeCalls += 1;
  }
}

function installFakeWebTransport(options: IFakeWebTransportOptions = {}): void {
  FakeWebTransport.reset(options);
  (globalThis as Record<string, unknown>).WebTransport = FakeWebTransport;
}

function options(overrides: Partial<INetworkOptions> = {}): INetworkOptions {
  return {
    applicationProtocol: "threenative-smoke/1",
    credential: "opaque-token",
    channels: [
      { id: 1, delivery: "unreliable" },
      { id: 2, delivery: "unreliable" },
      { id: 3, delivery: "reliable-ordered" },
    ],
    ...overrides,
  };
}

const nativeWebSocket = (globalThis as Record<string, unknown>).WebSocket;

afterEach(() => {
  (globalThis as Record<string, unknown>).WebTransport = undefined;
  (globalThis as Record<string, unknown>).WebSocket = nativeWebSocket;
  vi.useRealTimers();
});

describe("transport selection", () => {
  it("auto keeps WebTransport when it becomes ready", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    const connection = await connect("https://game.test/game", options());
    expect(connection.getStats().transport).toBe("webtransport");
    expect(FakeWebTransport.instances).toHaveLength(1);
    expect(FakeWebSocket.instances).toHaveLength(0);
    await connection.close();
  });

  it("auto falls back to WebSocket when the WebTransport constructor is absent", async () => {
    (globalThis as Record<string, unknown>).WebTransport = undefined;
    installFakeWebSocket();
    const connection = await connect("https://game.test:4443/game", options());
    expect(connection.getStats().transport).toBe("websocket");
    expect(FakeWebSocket.instances).toHaveLength(1);
    // https becomes wss on the same host, port and path.
    expect(FakeWebSocket.instances[0]?.url).toBe("wss://game.test:4443/game");
    await connection.close();
  });

  it("auto falls back to WebSocket when WebTransport ready rejects", async () => {
    installFakeWebTransport({ ready: Promise.reject(new Error("udp blocked")) });
    installFakeWebSocket();
    const connection = await connect("https://game.test/game", options());
    expect(connection.getStats().transport).toBe("websocket");
    expect(FakeWebTransport.instances[0]?.closeCalls).toBeGreaterThan(0);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await connection.close();
  });

  it("auto falls back to WebSocket when WebTransport is not ready within 3 s", async () => {
    vi.useFakeTimers();
    installFakeWebTransport({ ready: new Promise(() => {}) });
    installFakeWebSocket();
    let settled: string | undefined;
    const pending = connect("https://game.test/game", options({ connectTimeoutMs: 10_000 })).then(
      (connection) => {
        settled = connection.getStats().transport;
        return connection;
      },
    );
    await vi.advanceTimersByTimeAsync(2_999);
    expect(settled).toBeUndefined();
    expect(FakeWebSocket.instances).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    const connection = await pending;
    expect(connection.getStats().transport).toBe("websocket");
    expect(FakeWebTransport.instances[0]?.closeCalls).toBeGreaterThan(0);
    await connection.close();
  });

  it("auto uses min(3000, connectTimeoutMs) as the WebTransport readiness budget", async () => {
    vi.useFakeTimers();
    installFakeWebTransport({ ready: new Promise(() => {}) });
    installFakeWebSocket();
    // The whole budget is 100 ms: WebTransport spends it and WebSocket inherits an expired
    // deadline, so the connection fails rather than quietly granting a second budget.
    const pending = connect("https://game.test/game", options({ connectTimeoutMs: 100 }));
    const rejection = expect(pending).rejects.toThrow(/TN_NET_/);
    await vi.advanceTimersByTimeAsync(101);
    await rejection;
    await vi.advanceTimersByTimeAsync(0);
  });

  it("does not fall back when globalThis.WebSocket is absent", async () => {
    (globalThis as Record<string, unknown>).WebSocket = undefined;
    (globalThis as Record<string, unknown>).WebTransport = undefined;
    await expect(connect("https://game.test/game", options())).rejects.toThrow(
      /TN_NET_UNAVAILABLE: WebTransport is missing/,
    );
    installFakeWebTransport({ ready: Promise.reject(new Error("ready failed")) });
    (globalThis as Record<string, unknown>).WebSocket = undefined;
    await expect(connect("https://game.test/game", options())).rejects.toThrow("ready failed");
  });

  it("transport webtransport never falls back even with a WebSocket global", async () => {
    installFakeWebTransport({ ready: Promise.reject(new Error("ready failed")) });
    installFakeWebSocket();
    await expect(
      connect("https://game.test/game", options({ transport: "webtransport" })),
    ).rejects.toThrow("ready failed");
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("transport websocket skips WebTransport and uses wss for https", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    const connection = await connect(
      "https://game.test:4443/game",
      options({ transport: "websocket" }),
    );
    expect(connection.getStats().transport).toBe("websocket");
    expect(FakeWebTransport.instances).toHaveLength(0);
    expect(FakeWebSocket.instances[0]?.url).toBe("wss://game.test:4443/game");
    await connection.close();
  });

  it("rejects an unknown transport before opening any socket", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    await expect(
      connect("https://game.test/game", options({ transport: "quic" as never })),
    ).rejects.toThrow(/TN_NET_INVALID_ARGUMENT: transport/u);
    expect(FakeWebTransport.instances).toHaveLength(0);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});

describe("local http development URLs", () => {
  it("connects http://localhost over ws: only, skipping WebTransport", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    const connection = await connect("http://localhost:5173/game", options());
    expect(connection.getStats().transport).toBe("websocket");
    expect(FakeWebTransport.instances).toHaveLength(0);
    expect(FakeWebSocket.instances[0]?.url).toBe("ws://localhost:5173/game");
    await connection.close();
  });

  it("connects http://127.0.0.1 over ws: only", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    const connection = await connect("http://127.0.0.1:8080/game", options());
    expect(FakeWebSocket.instances[0]?.url).toBe("ws://127.0.0.1:8080/game");
    await connection.close();
  });

  it("rejects http://example.com before opening any socket", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    await expect(connect("http://example.com/game", options())).rejects.toThrow(
      /TN_NET_INVALID_ARGUMENT: url must use https/u,
    );
    expect(FakeWebTransport.instances).toHaveLength(0);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("rejects http://localhost on the webtransport transport", async () => {
    installFakeWebTransport();
    installFakeWebSocket();
    await expect(
      connect("http://localhost:5173/game", options({ transport: "webtransport" })),
    ).rejects.toThrow(/TN_NET_INVALID_ARGUMENT/u);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("rejects a URL carrying credentials", async () => {
    installFakeWebSocket();
    await expect(connect("https://user:secret@game.test/game", options())).rejects.toThrow(
      /TN_NET_INVALID_ARGUMENT: url must not carry credentials/u,
    );
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});

describe("WebSocket session queues", () => {
  it("reports the PROTOCOL.md safe datagram payload so game message sizing does not change", async () => {
    installFakeWebSocket();
    const connection = await connect("https://game.test/game", options({ transport: "websocket" }));
    const stats = connection.getStats();
    expect(stats.maxDatagramPayload).toBe(1200 - HEADER_BYTES);
    expect(stats.maxDatagramPayload).toBe(WEBSOCKET_MAX_DATAGRAM_PAYLOAD);
    await connection.close();
  });

  it("holds at most one pending message per unreliable channel and refuses reliable sends at the limit under a 2 s simulated socket stall", async () => {
    vi.useFakeTimers();
    installFakeWebSocket();
    const connection = await connect(
      "https://game.test/game",
      options({
        channels: [
          { id: 1, delivery: "unreliable" },
          { id: 2, delivery: "unreliable" },
          { id: 3, delivery: "reliable-ordered" },
        ],
        maxReliableMessageBytes: 1_000,
        maxQueuedReliableBytes: 2_000,
        transport: "websocket",
      }),
    );
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) throw new Error("websocket was never constructed");
    // A stalled peer: the send buffer is already past the high-water mark and never drains.
    socket.stall();

    const payload = (channel: number, index: number): Uint8Array => {
      const bytes = new Uint8Array(100);
      bytes[0] = channel;
      bytes[1] = index & 0xff;
      return bytes;
    };
    for (let index = 0; index < 50; index += 1) {
      expect(connection.send(1, payload(1, index))).toBe(true);
      expect(connection.send(2, payload(2, index))).toBe(true);
      await vi.advanceTimersByTimeAsync(40); // 50 * 40 ms = the 2 s simulated stall
    }
    const stalled = connection.getStats();
    // Each unreliable channel kept only its newest pending message; the rest were dropped and
    // counted. No unreliable frame reached the stalled socket while it was over the mark.
    expect(stalled.queuedDatagrams).toBe(2);
    expect(stalled.droppedDatagrams).toBe(50 * 2 - 2);
    expect(socket.frames.filter((frame) => frame.kind === KIND_DATA)).toHaveLength(0);

    // Reliable admission stops at the queue limit while the socket is stalled.
    const reliable = new Uint8Array(1_000);
    expect(connection.send(3, reliable)).toBe(true);
    expect(connection.send(3, reliable)).toBe(true);
    expect(connection.send(3, reliable)).toBe(false);
    expect(connection.getStats().queuedReliableBytes).toBe(2_000);

    // The stall ends; the next poll drains the newest message per unreliable channel and the
    // reliable queue in order.
    socket.resume();
    connection.poll();
    const drained = connection.getStats();
    expect(drained.queuedDatagrams).toBe(0);
    expect(drained.queuedReliableBytes).toBe(0);
    const dataFrames = socket.frames.filter((frame) => frame.kind === KIND_DATA);
    expect(dataFrames).toHaveLength(4);
    expect(dataFrames[0]?.channel).toBe(1);
    expect(dataFrames[0]?.payload[1]).toBe(49);
    expect(dataFrames[1]?.channel).toBe(2);
    expect(dataFrames[1]?.payload[1]).toBe(49);
    expect(dataFrames.slice(2).map((frame) => frame.channel)).toEqual([3, 3]);
    await connection.close();
  });

  it("delivers inbound DATA messages on the matching channel and polls a disconnect once", async () => {
    installFakeWebSocket();
    const connection = await connect("https://game.test/game", options({ transport: "websocket" }));
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) throw new Error("websocket was never constructed");
    socket.deliver(encodeFrame(KIND_DATA, 1, textEncoder.encode("hello")));
    const first = connection.poll();
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0]?.channel).toBe(1);
    expect(new TextDecoder().decode(first.messages[0]?.data)).toBe("hello");
    expect(first.disconnected).toBe(false);

    socket.serverClose("server gone");
    const closed = connection.poll();
    expect(closed.disconnected).toBe(true);
    expect(closed.reason).toBe("server gone");
    const after = connection.poll();
    expect(after.disconnected).toBe(false);
    expect(after.messages).toHaveLength(0);
  });

  it("rejects a WebSocket handshake with the wrong WELCOME or BOUND frame", async () => {
    for (const behavior of [
      { welcomeKind: KIND_BIND },
      { welcomeChannel: 3 },
      { boundKind: KIND_DATA },
      { boundChannel: 9 },
    ] as IFakeSocketBehavior[]) {
      installFakeWebSocket(behavior);
      await expect(
        connect("https://game.test/game", options({ transport: "websocket" })),
      ).rejects.toThrow(/TN_NET_PROTOCOL/u);
      expect(FakeWebSocket.instances[0]?.closeCalls.length).toBeGreaterThan(0);
    }
  });

  it("rejects a WebSocket that closes before the handshake completes", async () => {
    installFakeWebSocket({ rejectOnConnect: true });
    await expect(
      connect("https://game.test/game", options({ transport: "websocket" })),
    ).rejects.toThrow(/TN_NET_UNAVAILABLE/u);
  });

  it("rejects a non-binary or malformed inbound message and closes the session", async () => {
    installFakeWebSocket();
    const connection = await connect("https://game.test/game", options({ transport: "websocket" }));
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) throw new Error("websocket was never constructed");
    socket.deliverText("not a wire frame");
    const poll = connection.poll();
    expect(poll.disconnected).toBe(true);
    expect(poll.reason).toBe("protocol error");
    expect(socket.closeCalls.some((call) => call.code === 1002)).toBe(true);
  });
});
