// Transport selection (PRD-011): WebTransport first with a 3 s deadline, then
// the WebSocket fallback. `transport` forces one when a game needs it.

import { type INetworkOptions, connect } from "@threenative/core/net";
import { type MmoConnection, connectWebSocket } from "./ws.js";

export type { IMmoNetworkStats, MmoConnection } from "./ws.js";

/** `auto` tries WebTransport for 3 s, then WebSocket (PRD-011). */
export type TransportMode = "auto" | "webtransport" | "websocket";

export interface MmoNetworkOptions extends INetworkOptions {
  transport?: TransportMode;
}

/** The WebTransport attempt never holds the fallback for longer than 3 s. */
const WEBTRANSPORT_TIMEOUT_MS = 3000;

/**
 * Opens a gateway connection over WebTransport, with the WebSocket fallback.
 *
 * @situation open a WebTransport connection to the full host's gateway with a WebSocket fallback
 * @requires npm i @threenative/backend
 * @example const connection = await connectTransport(gatewayUrl, options);
 */
export async function connectTransport(
  gatewayUrl: string,
  options: MmoNetworkOptions,
): Promise<MmoConnection> {
  const { transport = "auto", ...network } = options;
  if (transport === "websocket") return connectWebSocket(gatewayUrl, network);
  if (transport === "webtransport") return connect(gatewayUrl, network);
  try {
    const timeout = Math.min(
      network.connectTimeoutMs ?? WEBTRANSPORT_TIMEOUT_MS,
      WEBTRANSPORT_TIMEOUT_MS,
    );
    return await connect(gatewayUrl, {
      ...network,
      connectTimeoutMs: timeout,
    });
  } catch {
    // WebTransport is missing, blocked or slow: the WS fallback carries the same frames.
    return connectWebSocket(gatewayUrl, network);
  }
}
