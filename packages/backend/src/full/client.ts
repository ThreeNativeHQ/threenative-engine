// `createBackendClient`: the one object a game needs for the account, the
// character list, the joined world session (PRD-080), the lobby session
// without a character (PRD-015) and the login-to-match session (PRD-132).

import { Auction } from "./api/auction.js";
import { Notifications } from "./api/notifications.js";
import { Leaderboards, Matches, Profile } from "./api/player.js";
import { Store } from "./api/store.js";
import { Auth, type LoginStorage } from "./auth.js";
import { Characters, type JoinWait } from "./characters.js";
import { BackendFullError, transportError } from "./errors.js";
import { Lobby } from "./lobby.js";
import { userIdOf } from "./login-store.js";
import { PlayerSession } from "./session-flow.js";
import { APPLICATION_PROTOCOL, MMO_CHANNELS, Session } from "./session.js";
import { type TransportMode, connectTransport } from "./transport/select.js";

export interface BackendClientOptions {
  /** Base URL of the HTTP API, for example `http://localhost:8080`. */
  apiUrl: string;
  /** WebTransport URL of the gateway, for example `https://localhost:4433/`. */
  gatewayUrl: string;
  /**
   * `shared` (default) keeps one login for all tabs, `tab` one login per tab, for
   * example two test players, and `memory` none after a reload. A game's own
   * `TokenStorage` keeps the login JWT only, so that login ends after 24 hours.
   */
  storage?: LoginStorage;
  /** `auto` (default), `webtransport` or `websocket` (PRD-011). */
  transport?: TransportMode;
}

export interface BackendClient {
  readonly auth: Auth;
  readonly characters: Characters;
  /** Display name and balances of the player. */
  readonly profile: Profile;
  /** The server list and the player's running match. */
  readonly matches: Matches;
  readonly leaderboards: Leaderboards;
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
   * plus `lobby.matchmaking` (party, queue, rooms, quick play, picks) and
   * `lobby.social` (friends) (PRD-015). `session()` opens and reopens it for you.
   */
  lobby(): Promise<Lobby>;
  /** The one state machine of this client, from login to lobby to match and back (PRD-132). */
  session(): PlayerSession;
}

/** @deprecated Use `BackendClientOptions`. */
export type MmoClientOptions = BackendClientOptions;
/** @deprecated Use `BackendClient`. */
export type MmoClient = BackendClient;

/**
 * Creates the full-host client: guest and email accounts, the session from login to match, rooms,
 * quick play, the server list, leaderboards, and the characters and world of an MMO.
 *
 * @situation connect a game to the ThreeNative Backend full host for accounts, matches or world sessions
 * @requires npm i @threenative/backend
 * @example const session = createBackendClient({ apiUrl, gatewayUrl }).session();
 */
export function createBackendClient(options: BackendClientOptions): BackendClient {
  const apiUrl = options.apiUrl.replace(/\/+$/, "");
  const auth = new Auth(apiUrl, options.storage ?? "shared");
  const characters = new Characters(apiUrl, auth);
  const notifications = new Notifications(apiUrl, auth);
  const auction = new Auction(apiUrl, auth);
  const store = new Store(apiUrl, auth);
  let session: PlayerSession | undefined;
  const client: BackendClient = {
    auth,
    characters,
    profile: new Profile(apiUrl, auth),
    matches: new Matches(apiUrl, auth),
    leaderboards: new Leaderboards(apiUrl, auth),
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
      const credential = await auth.freshToken();
      if (credential === null) {
        throw new BackendFullError("unauthorized", "log in before opening the lobby");
      }
      const connection = await connectTransport(options.gatewayUrl, {
        applicationProtocol: APPLICATION_PROTOCOL,
        credential,
        channels: MMO_CHANNELS,
        transport: options.transport,
      }).catch((error: unknown) => {
        throw transportError(error);
      });
      return new Lobby(connection, userIdOf(credential));
    },
    session(): PlayerSession {
      session ??= new PlayerSession(client);
      return session;
    },
  };
  return client;
}

/**
 * The old name of `createBackendClient`; without `storage` it keeps the login in memory only.
 *
 * @deprecated Use `createBackendClient`, which keeps the login after a reload by default.
 * @situation keep a game compiling that still imports the old name createMmoClient
 * @requires npm i @threenative/backend
 * @example const client = createMmoClient({ apiUrl, gatewayUrl });
 */
export function createMmoClient(options: BackendClientOptions): BackendClient {
  return createBackendClient({ ...options, storage: options.storage ?? "memory" });
}
