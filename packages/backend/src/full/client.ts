// `createMmoClient`: the one object a game needs for the account, the
// character list, the joined world session (PRD-080) and the lobby session
// without a character (PRD-015).

import { Auction } from "./api/auction.js";
import { Notifications } from "./api/notifications.js";
import { Store } from "./api/store.js";
import { Auth, type TokenStorage } from "./auth.js";
import { Characters, type JoinWait } from "./characters.js";
import { MmoError, transportError } from "./errors.js";
import { Lobby } from "./lobby.js";
import { APPLICATION_PROTOCOL, MMO_CHANNELS, Session } from "./session.js";
import { type TransportMode, connectTransport } from "./transport/select.js";

export interface MmoClientOptions {
  /** Base URL of the HTTP API, for example `http://localhost:8080`. */
  apiUrl: string;
  /** WebTransport URL of the gateway, for example `https://localhost:4433/`. */
  gatewayUrl: string;
  /** Optional persistence for the login JWT; memory only without it. */
  storage?: TokenStorage;
  /** `auto` (default), `webtransport` or `websocket` (PRD-011). */
  transport?: TransportMode;
}

export interface MmoClient {
  readonly auth: Auth;
  readonly characters: Characters;
  /** Notification devices and preferences (PRD-062). */
  readonly notifications: Notifications;
  /** Auction house HTTP API (PRD-052, PRD-088). */
  readonly auction: Auction;
  /** Stripe store HTTP API (PRD-053). */
  readonly store: Store;
  /**
   * Mints a join JWT for the character and connects to the gateway. A full
   * realm queues the join first: `wait` reports the position and cancels.
   */
  join(characterId: string, wait?: JoinWait): Promise<Session>;
  /**
   * Opens a lobby session with the stored login JWT and no character: chat
   * plus `lobby.matchmaking` (party, queue, ready check, draft) (PRD-015).
   */
  lobby(): Promise<Lobby>;
}

/**
 * Creates the full-host client: account, characters, store, the joined world session and the lobby.
 *
 * @situation connect a game to the ThreeNative Backend full host for accounts, characters and world sessions
 * @requires npm i @threenative/backend
 * @example const client = createMmoClient({ apiUrl, gatewayUrl });
 */
export function createMmoClient(options: MmoClientOptions): MmoClient {
  const apiUrl = options.apiUrl.replace(/\/+$/, "");
  const auth = new Auth(apiUrl, options.storage);
  const characters = new Characters(apiUrl, auth);
  const notifications = new Notifications(apiUrl, auth);
  const auction = new Auction(apiUrl, auth);
  const store = new Store(apiUrl, auth);
  return {
    auth,
    characters,
    notifications,
    auction,
    store,
    async join(characterId: string, wait?: JoinWait): Promise<Session> {
      const credential = await characters.joinToken(characterId, wait);
      const connection = await connectTransport(options.gatewayUrl, {
        applicationProtocol: APPLICATION_PROTOCOL,
        credential,
        channels: MMO_CHANNELS,
        transport: options.transport,
      }).catch((error: unknown) => {
        throw transportError(error);
      });
      return new Session({
        gatewayUrl: options.gatewayUrl,
        characterId,
        connection,
        mintJoinToken: (next) => characters.joinToken(characterId, next),
        transport: options.transport,
        apiUrl,
        auth,
      });
    },
    async lobby(): Promise<Lobby> {
      const credential = auth.loginToken;
      if (credential === null) {
        throw new MmoError("unauthorized", "log in before opening the lobby");
      }
      const connection = await connectTransport(options.gatewayUrl, {
        applicationProtocol: APPLICATION_PROTOCOL,
        credential,
        channels: MMO_CHANNELS,
        transport: options.transport,
      }).catch((error: unknown) => {
        throw transportError(error);
      });
      return new Lobby(connection);
    },
  };
}
