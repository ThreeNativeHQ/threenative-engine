// Native Scriptw has no WebTransport host bridge; the portable network channel refuses by name.
export interface INetworkChannel {
  id: number;
  delivery: "unreliable" | "reliable-ordered";
}
export interface INetworkOptions {
  applicationProtocol: string;
  credential: string;
  channels: readonly INetworkChannel[];
  signal?: unknown;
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
  transport: "webtransport";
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
export function connect(_url: string, _options: INetworkOptions): Promise<INetworkConnection> {
  return Promise.reject(new Error("TN_NATIVE_NETWORK_UNSUPPORTED"));
}
