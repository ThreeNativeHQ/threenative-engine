/**
 * Optional portable message transport over the platform WebTransport seam.
 *
 * Browser and native share this implementation: WebTransport owns QUIC/HTTP3
 * security and reliability, while this module owns validation, bounded queues,
 * application framing and delivery semantics. Gameplay serialization and
 * simulation stay in game/server code.
 */

export interface INetworkChannel {
  id: number;
  delivery: "unreliable" | "reliable-ordered";
}

export interface INetworkOptions {
  applicationProtocol: string;
  credential: string;
  channels: readonly INetworkChannel[];
  signal?: AbortSignal;
  /**
   * "auto" (default) tries WebTransport first and falls back to WebSocket; "webtransport" and
   * "websocket" pin the transport. WebSocket is used only when the host has a WebSocket global.
   */
  transport?: "auto" | "webtransport" | "websocket";
  connectTimeoutMs?: number;
  maxReliableMessageBytes?: number;
  maxQueuedReliableBytes?: number;
  maxQueuedDatagrams?: number;
}

export interface INetworkMessage {
  channel: number;
  data: Uint8Array;
}

export interface INetworkPoll {
  messages: INetworkMessage[];
  disconnected: boolean;
  reason: string | null;
}

export interface INetworkStats {
  transport: "webtransport" | "websocket";
  state: "connected" | "closing" | "closed";
  sessionId: string;
  maxDatagramPayload: number;
  maxReliableMessageBytes: number;
  maxQueuedReliableBytes: number;
  maxQueuedDatagrams: number;
  queuedReliableBytes: number;
  queuedDatagrams: number;
  droppedDatagrams: number;
  rttMs: number | null;
}

export interface INetworkConnection {
  send(channel: number, data: Uint8Array): boolean;
  poll(): INetworkPoll;
  getStats(): INetworkStats;
  close(): Promise<void>;
}

import { normalizeOptions } from "./net-protocol.js";
import { openConnection } from "./net-session.js";

/**
 * Open a bounded, authenticated message channel shared by browser and native games, with a
 * WebSocket fallback. WebTransport is tried first; where UDP or WebTransport is unavailable and
 * the host has a WebSocket global, the same URL and wire v1 frames are carried over WebSocket
 * instead.
 *
 * @situation connect two game clients over the portable transport seam
 * @situation keep players connected over WebSocket when a network blocks UDP
 * @situation send ordered actions and bounded unreliable state messages between game clients
 * @situation exchange multiplayer messages without putting replication or gameplay in the engine
 * @constraint the URL must use HTTPS (or http on localhost/127.0.0.1 for WebSocket local dev) and the credential is supplied by the game's identity flow; this API never issues credentials
 * @constraint channels, message sizes, and queues are validated before a transport opens, and reliable overflow returns false
 * @constraint native qualification depends on the installed host WebTransport bridge until the native host exposes WebSocket; iOS remains unverified
 * @override transport, connectTimeoutMs, maxReliableMessageBytes, maxQueuedReliableBytes, and maxQueuedDatagrams are named per-connection limits
 * @example const connection = await connect("https://game.example/game", { applicationProtocol: "my-game/1", credential, channels: [{ id: 1, delivery: "unreliable" }] });
 */
export function connect(url: string, options: INetworkOptions): Promise<INetworkConnection> {
  try {
    const normalized = normalizeOptions(url, options);
    return openConnection(url, normalized);
  } catch (error) {
    return Promise.reject(error);
  }
}
