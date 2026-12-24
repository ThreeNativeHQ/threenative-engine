// `client.session()` (PRD-132): one state machine from login to lobby to match and
// back, without a UI framework. The phase follows from the data, so a queue, quick
// play, a server list join and a room use the same phases. Every login has a number
// and every push belongs to one lobby, so a late reply of an older one is dropped.

import type {
  LobbyParty,
  Matchmaking,
  MatchmakingEvents,
  PickView,
  RoomView,
} from "./api/matchmaking.js";
import type { MatchSeat, PlayerProfile } from "./api/player.js";
import type { ClientRuntime, FederatedProvider } from "./auth.js";
import type { BackendClient } from "./client.js";
import { BackendFullError } from "./errors.js";
import { HTTP_TIMEOUT_MS, withTimeout } from "./http.js";
import type { Lobby } from "./lobby.js";
import { seatKeyOf, userIdOf } from "./login-store.js";
import { reconnectDelay } from "./reconnect.js";

/** Longest wait for the reply to one lobby request. */
const REPLY_MS = 10_000;
/** Longest wait for a lobby connection: WebTransport, then the WebSocket. */
const CONNECT_MS = 20_000;
/** Longest quick play or join: the host itself asks for 30 seconds. */
const SEAT_MS = 60_000;
/** Longest wait without news while a match starts. */
const START_MS = 120_000;
/** A lobby that came back tells the player's room at once, or the room is gone. */
const ROOM_MS = 3_000;

export type SessionPhase = "signedOut" | "lobby" | "room" | "queued" | "starting" | "match";

/** Why a request failed: the server's code, or one of the client's own. */
export type SessionErrorCode =
  // Accounts. A banned account gets `denied` at login and `unauthorized` in a session.
  | "unauthorized"
  | "denied"
  | "conflict"
  | "invalid"
  | "rate_limited"
  // Lobby requests.
  | "not_eligible"
  | "penalized"
  | "not_leader"
  | "not_found"
  | "busy"
  | "full"
  // A match that ended without a result.
  | "servers_full"
  | "start_failed"
  | "server_lost"
  // The client's own: no reply in time, no lobby connection, no network.
  | "timeout"
  | "offline"
  | "network"
  | "unavailable"
  | (string & {});

export interface SessionError {
  /** The refused request: `login`, `lobby`, `match`, or a lobby message such as `RoomJoin`. */
  request: string;
  code: SessionErrorCode;
}

/** Everything about one match. A new match starts with a new object. */
export interface SessionMatch {
  /** Empty until the server names the match. */
  matchId: string;
  readyCheck: { deadlineUnixMs: number; answered: boolean } | null;
  picks: PickView | null;
  /** All players are in and the match server starts. */
  ready: boolean;
  /** The match server. The game opens and owns the match connection. */
  seat: MatchSeat | null;
}

/** One snapshot; each change makes a new object. */
export interface SessionState {
  phase: SessionPhase;
  /** The request that waits for its reply, or null. */
  pending: string | null;
  /** The last failure, until the next request. */
  error: SessionError | null;
  userId: string;
  profile: PlayerProfile | null;
  /** The open lobby for chat, friends and party calls; null while it connects. */
  lobby: Lobby | null;
  party: LobbyParty | null;
  invite: MatchmakingEvents["invited"] | null;
  room: RoomView | null;
  /** The mode and region the player waits for; empty for `joinMatch`. */
  queue: { mode: string; region: string } | null;
  match: SessionMatch | null;
}

const SIGNED_OUT: SessionState = {
  phase: "signedOut",
  pending: null,
  error: null,
  userId: "",
  profile: null,
  lobby: null,
  party: null,
  invite: null,
  room: null,
  queue: null,
  match: null,
};

const NEW_MATCH: SessionMatch = {
  matchId: "",
  readyCheck: null,
  picks: null,
  ready: false,
  seat: null,
};

const keyOf = (seat: MatchSeat): string => seatKeyOf(seat.matchId, seat.token);

type Timer = ReturnType<typeof setTimeout> | undefined;

function phaseOf(state: SessionState): SessionPhase {
  if (state.userId === "") return "signedOut";
  if (state.match !== null) return state.match.seat === null ? "starting" : "match";
  if (state.queue !== null) return "queued";
  return state.room === null ? "lobby" : "room";
}

function codeOf(error: unknown): SessionErrorCode {
  return error instanceof BackendFullError ? error.code : "unavailable";
}

/**
 * A player's way from login to a match and back, as one state that a game reads with its own UI.
 * No call rejects: read `getState().error`.
 *
 * @situation guest login, lobby, private room by code, quick play, matchmaking queue, rejoin after a page reload and rematch for an online session game
 * @requires npm i @threenative/backend
 * @example session.subscribe(() => render(session.getState())); await session.guest("tn_web");
 */
export class PlayerSession {
  private readonly client: BackendClient;
  private state = SIGNED_OUT;
  private readonly listeners = new Set<() => void>();
  private unwatch: (() => void) | undefined;
  /** Number of the login: a reply that started under an older one is dropped. */
  private login = 0;
  /** The match this player left. Its server can still be running. */
  private endedMatch = "";
  /** The seat in it. A new seat in the same match is a new start. */
  private endedSeat = "";
  /** `matches.mine` runs; a pushed seat waits, because its token can be old. */
  private rejoining = false;
  private pushedSeat: MatchSeat | null = null;
  /** The queue entry is a quick play or join, which the server confirms with a match only. */
  private direct = false;
  /** Balances pushed while a profile request runs: the reply can be older. */
  private pushedBalances: Record<string, number> = {};
  private profileReads = 0;
  private finishRequest: (() => void) | undefined;
  private retryTimer: Timer;
  private startTimer: Timer;
  private seatTimer: Timer;
  private roomTimer: Timer;

  constructor(client: BackendClient) {
    this.client = client;
  }

  getState = (): SessionState => this.state;

  /** Calls `listener` after each change; the returned function unsubscribes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // --- Login ---

  /** Continues the stored login, also into a running match. Without one nothing happens. */
  async resume(): Promise<void> {
    if (this.state.userId !== "" || this.state.pending !== null) return;
    if (this.client.auth.loginToken !== null) await this.enter();
  }

  /**
   * Plays without an account form; `auth.upgrade` adds an email later. A stored login
   * continues instead: a new guest would replace it, and an old guest cannot come back.
   */
  guest(clientRuntime?: ClientRuntime): Promise<void> {
    if (this.client.auth.loginToken !== null) return this.resume();
    return this.signIn(() => this.client.auth.guest(clientRuntime));
  }

  loginWithEmail(email: string, password: string, clientRuntime?: ClientRuntime): Promise<void> {
    return this.signIn(() => this.client.auth.login(email, password, clientRuntime));
  }

  /** Creates an email account and logs in. */
  register(email: string, password: string, clientRuntime?: ClientRuntime): Promise<void> {
    const { auth } = this.client;
    return this.signIn(
      () => auth.register(email, password),
      () => auth.login(email, password, clientRuntime),
    );
  }

  /** Logs in with the credential of a provider; the first login creates the account. */
  loginWithProvider(
    provider: FederatedProvider,
    token: string,
    clientRuntime?: ClientRuntime,
  ): Promise<void> {
    return this.signIn(() => this.client.auth.loginFederated(provider, token, clientRuntime));
  }

  /** Each step is one call of `auth`, which has a time limit. A logout stops the next step. */
  private async signIn(...steps: (() => Promise<unknown>)[]): Promise<void> {
    if (this.state.pending !== null) return;
    const login = this.login;
    this.set({ pending: "login", error: null });
    try {
      for (const step of steps) {
        await step();
        if (login !== this.login) return;
      }
    } catch (error) {
      if (login === this.login) this.fail("login", codeOf(error), { pending: null });
      return;
    }
    await this.enter();
  }

  /** Reads name and balances again, for example after `client.profile.rename`. */
  async refreshProfile(): Promise<void> {
    const { login } = this;
    if (this.state.userId === "") return;
    await this.readProfile(login).catch((error: unknown) => {
      if (login === this.login) this.fail("profile", codeOf(error));
    });
  }

  logout(): void {
    this.stop();
    this.client.auth.logout();
    this.set(SIGNED_OUT);
  }

  /** Ends the session of this page and keeps the login, for a later `resume()`. */
  close(): void {
    this.stop();
    this.set(SIGNED_OUT);
  }

  // --- Lobby requests ---

  queue(mode: string, region: string): Promise<void> {
    return this.ask("QueueJoin", (lobby) => lobby.queue(mode, region));
  }

  leaveQueue(): Promise<void> {
    if (!this.direct) return this.ask("QueueLeave", (lobby) => lobby.leaveQueue());
    // The server confirms no cancelled quick play.
    this.stopSeatWait();
    const code = this.deliver((lobby) => lobby.leaveQueue());
    this.set({ queue: null, error: code === null ? null : { request: "QueueLeave", code } });
    return Promise.resolve();
  }

  /** Joins a running open match of the mode, or starts one with bots in the empty seats. */
  quickPlay(mode: string, region: string): void {
    this.wantSeat("QuickPlay", { mode, region }, (lobby) => lobby.quickPlay(mode, region));
  }

  /** Joins a match of `client.matches.list()` or of a join link. */
  joinMatch(matchId: string): void {
    this.wantSeat("JoinMatch", { mode: "", region: "" }, (lobby) => lobby.joinMatch(matchId));
  }

  createRoom(mode: string, region: string): Promise<void> {
    return this.ask("RoomCreate", (lobby) => lobby.createRoom(mode, region));
  }

  joinRoom(code: string): Promise<void> {
    return this.ask("RoomJoin", (lobby) => lobby.joinRoom(code));
  }

  leaveRoom(): Promise<void> {
    return this.ask("RoomLeave", (lobby) => lobby.leaveRoom());
  }

  /** Host only; again after a match for the rematch, once `room.inMatch` is false. */
  startRoom(): Promise<void> {
    return this.ask("RoomStart", (lobby) => lobby.startRoom());
  }

  ready(accept: boolean): void {
    const { match } = this.state;
    if (match === null || match.readyCheck === null) return;
    const { matchId, readyCheck } = match;
    if (!this.send("ReadyReply", (lobby) => lobby.ready(matchId, accept))) return;
    this.set({ match: { ...match, readyCheck: { ...readyCheck, answered: true } } });
  }

  /** Locks this player's values for a phase of the picks flow. */
  pick(phase: string, values: string[]): void {
    const { match } = this.state;
    if (match === null) return;
    this.send("PickLock", (lobby) => lobby.lockPick(match.matchId, phase, values));
  }

  /**
   * The game calls this when the match connection gives the end event, or with a code when
   * the match server is lost. `seat` is the `match.seat` of that connection: the end of an
   * older one changes nothing. The player goes back to the room or lobby.
   */
  matchEnded(seat: MatchSeat, code?: SessionErrorCode): void {
    const current = this.state.match?.seat;
    if (!current || keyOf(current) !== keyOf(seat)) return;
    this.endMatch(code === undefined ? {} : { error: { request: "match", code } });
  }

  // --- Entering and staying in the lobby ---

  private async enter(): Promise<void> {
    this.stop();
    this.unwatch = this.client.auth.onChanged(() => this.loginChanged());
    this.set({ ...SIGNED_OUT, pending: "lobby", userId: this.storedUser() });
    await this.connect(this.login, 1);
  }

  private storedUser(): string {
    return userIdOf(this.client.auth.loginToken ?? "");
  }

  /** Another tab changed the shared login. */
  private loginChanged(): void {
    const userId = this.storedUser();
    if (userId === "") {
      this.stop();
      this.set(SIGNED_OUT);
    } else if (userId !== this.state.userId) {
      void this.enter();
    }
  }

  private async connect(login: number, attempt: number): Promise<void> {
    try {
      await this.open(login);
      // A reconnect leaves the player's own request and its refusal alone.
      if (login !== this.login) return;
      if (this.state.pending === "lobby") this.set({ pending: null });
      const { error, lobby } = this.state;
      if (error?.request === "lobby" && lobby !== null) this.set({ error: null });
    } catch (error) {
      if (login !== this.login) return;
      const code = codeOf(error);
      if (code === "unauthorized") {
        this.logout();
        this.fail("login", code);
        return;
      }
      this.retry(login, attempt);
      const { pending } = this.state;
      this.fail("lobby", code, { pending: pending === "lobby" ? null : pending });
    }
  }

  private retry(login: number, attempt: number): void {
    this.retryTimer = setTimeout(
      () => void this.connect(login, attempt + 1),
      reconnectDelay(attempt),
    );
  }

  private async open(login: number): Promise<void> {
    await this.readProfile(login);
    if (login !== this.login) return;
    const opening = this.client.lobby();
    const lobby = await withTimeout(opening, CONNECT_MS, "the lobby").catch((error: unknown) => {
      opening.then(
        (late) => late.close(),
        () => undefined,
      );
      throw error;
    });
    if (login !== this.login) {
      void lobby.close();
      return;
    }
    this.listen(lobby);
    this.set({ lobby });
    if (this.state.room !== null)
      this.roomTimer = setTimeout(() => this.set({ room: null }), ROOM_MS);
    await this.rejoin(lobby);
  }

  private async readProfile(login: number): Promise<void> {
    const { auth, profile } = this.client;
    if (this.profileReads === 0) this.pushedBalances = {};
    this.profileReads += 1;
    const read = await profile
      .get()
      .catch(async (error: unknown) => {
        if (codeOf(error) !== "unauthorized") throw error;
        // The login JWT was refused before its end: only the refresh token can tell why.
        await auth.refresh();
        return profile.get();
      })
      .finally(() => {
        if (login === this.login) this.profileReads -= 1;
      });
    if (login !== this.login) return;
    this.set({
      userId: this.storedUser() || read.playerId,
      profile: { ...read, balances: { ...read.balances, ...this.pushedBalances } },
    });
  }

  /** Brings the player back to a running match, with a new token. */
  private async rejoin(lobby: Lobby): Promise<void> {
    this.rejoining = true;
    this.pushedSeat = null;
    // Without a reply the pushed seat still counts.
    const mine = await this.client.matches.mine().catch(() => null);
    if (this.state.lobby !== lobby) return;
    this.rejoining = false;
    // The match can end while this question runs, also before the client knew its seat.
    const over =
      mine !== null && [keyOf(mine), seatKeyOf(mine.matchId, "")].includes(this.endedSeat);
    const seat = over ? this.pushedSeat : (mine ?? this.pushedSeat);
    this.pushedSeat = null;
    if (seat !== null) this.seated(seat);
  }

  private listen(lobby: Lobby): void {
    const mm = lobby.matchmaking;
    const on = <E extends keyof MatchmakingEvents>(
      event: E,
      handler: (detail: MatchmakingEvents[E]) => void,
    ): void => {
      mm.on(event, (detail) => {
        if (this.state.lobby === lobby) handler(detail);
      });
    };
    on("party", (party) => this.set({ party: party.members.length === 0 ? null : party }));
    on("invited", (invite) => this.set({ invite }));
    on("queue", ({ queued, mode, region }) => {
      this.settle("QueueJoin", "QueueLeave");
      // A party leader can queue again while this player still looks at the last result.
      if (queued) this.endMatch({ queue: { mode, region } });
      else this.set(this.direct ? {} : { queue: null });
    });
    on("room", (room) => this.roomChanged(room));
    on("readyCheck", ({ matchId, deadlineUnixMs }) =>
      this.starting(matchId, { readyCheck: { deadlineUnixMs, answered: false } }),
    );
    on("picks", (picks) => this.starting(picks.matchId, { picks, readyCheck: null }));
    on("matchReady", ({ matchId }) => this.starting(matchId, { ready: true, readyCheck: null }));
    on("matchServer", ({ matchId, endpoint, token, endpoints }) => {
      const seat = {
        matchId,
        endpoint,
        token,
        endpoints: endpoints ?? [{ lane: "default", endpoint }],
      };
      if (this.rejoining) this.pushedSeat = seat;
      else this.seated(seat);
    });
    on("cancelled", ({ matchId, reason, requeued }) => {
      const { match, queue } = this.state;
      const held = this.pushedSeat?.matchId === matchId ? this.pushedSeat : null;
      if (held !== null) this.pushedSeat = null;
      const seat = held ?? (match?.matchId === matchId ? match.seat : null);
      if (matchId === this.endedMatch && seat === null) return;
      this.markEnded(matchId, seat);
      if (match !== null && match.matchId !== "" && match.matchId !== matchId) return;
      this.leaveMatch({
        queue: requeued ? queue : null,
        ...(reason !== "" && { error: { request: "match", code: reason } }),
      });
    });
    on("balances", ({ balances }) => {
      Object.assign(this.pushedBalances, balances);
      const { profile } = this.state;
      if (profile !== null)
        this.set({ profile: { ...profile, balances: { ...profile.balances, ...balances } } });
    });
    on("error", ({ request, code }) => {
      const direct = this.direct && (request === "QuickPlay" || request === "JoinMatch");
      if (direct) this.stopSeatWait();
      this.settle(request);
      this.fail(request, code, direct ? { queue: null } : {});
    });
    lobby.onDisconnected(() => {
      if (this.state.lobby !== lobby) return;
      this.lobbyLost();
    });
  }

  /**
   * The host drops a queue, a party and an unfinished ready check or picks flow with
   * the connection. A room, and a match whose server starts or runs, wait for the player.
   */
  private lobbyLost(): void {
    const { match } = this.state;
    const kept = match !== null && (match.ready || match.seat !== null) ? match : null;
    this.stopSeatWait();
    clearTimeout(this.roomTimer);
    if (kept === null) clearTimeout(this.startTimer);
    this.settle(this.state.pending ?? "");
    this.retry(this.login, 1);
    this.fail("lobby", "offline", {
      lobby: null,
      party: null,
      invite: null,
      queue: null,
      match: kept,
    });
  }

  // --- Matches ---

  private roomChanged(view: RoomView): void {
    clearTimeout(this.roomTimer);
    this.settle("RoomCreate", "RoomJoin", "RoomLeave", "RoomStart");
    const before = this.state.room;
    const room = view.code === "" ? null : view;
    this.set({ room });
    const { match } = this.state;
    if (room?.inMatch && !before?.inMatch && match === null) this.starting("", {});
    else if (before?.inMatch && !room?.inMatch) this.endMatch();
  }

  /** News about a match that has no server yet. */
  private starting(matchId: string, patch: Partial<SessionMatch>): void {
    if (matchId !== "" && matchId === this.endedMatch) return;
    const { match } = this.state;
    const same = match !== null && (match.matchId === matchId || match.matchId === "");
    if (same && match.seat !== null) return;
    clearTimeout(this.startTimer);
    const login = this.login;
    this.startTimer = setTimeout(() => void this.startTimedOut(login), START_MS);
    this.stopSeatWait();
    this.set({ match: { ...(same ? match : NEW_MATCH), ...patch, matchId }, error: null });
  }

  private async startTimedOut(login: number): Promise<void> {
    const { lobby } = this.state;
    const timer = this.startTimer;
    if (lobby !== null && !this.rejoining) await this.rejoin(lobby);
    const { match } = this.state;
    // News during the question started a new time limit, perhaps for the next match.
    if (login !== this.login || timer !== this.startTimer) return;
    if (match === null || match.seat !== null) return;
    // The match is not marked as ended: a seat that still comes is a real one.
    this.fail("match", "timeout", { match: null, queue: null });
  }

  private seated(seat: MatchSeat): void {
    const { match } = this.state;
    const key = keyOf(seat);
    // The host sends the seat again after each lobby reconnect.
    if (key === this.endedSeat || (match?.seat && keyOf(match.seat) === key)) return;
    clearTimeout(this.startTimer);
    this.stopSeatWait();
    this.set({
      match: { ...NEW_MATCH, matchId: seat.matchId, ready: true, seat },
      queue: null,
      error: null,
    });
  }

  private endMatch(patch: Partial<SessionState> = {}): void {
    const { match } = this.state;
    if (match !== null && match.matchId !== "") this.markEnded(match.matchId, match.seat);
    this.leaveMatch(patch);
  }

  private leaveMatch(patch: Partial<SessionState>): void {
    clearTimeout(this.startTimer);
    this.stopSeatWait();
    this.set({ match: null, queue: null, ...patch });
  }

  private markEnded(matchId: string, seat: MatchSeat | null): void {
    this.endedMatch = matchId;
    this.endedSeat = seat === null ? seatKeyOf(matchId, "") : keyOf(seat);
  }

  // --- Requests ---

  private wantSeat(
    request: string,
    queue: { mode: string; region: string },
    call: (lobby: Matchmaking) => void,
  ): void {
    const { pending, queue: waiting, match } = this.state;
    const code =
      pending !== null || waiting !== null || match !== null ? "busy" : this.deliver(call);
    if (code !== null) {
      this.fail(request, code);
      return;
    }
    this.direct = true;
    this.seatTimer = setTimeout(() => {
      this.stopSeatWait();
      this.deliver((lobby) => lobby.leaveQueue());
      this.fail(request, "timeout", { queue: null });
    }, SEAT_MS);
    this.set({ queue, error: null });
  }

  private stopSeatWait(): void {
    clearTimeout(this.seatTimer);
    this.direct = false;
  }

  /** Sends one lobby message; the code tells why it could not leave. */
  private deliver(call: (lobby: Matchmaking) => void): SessionErrorCode | null {
    const { lobby } = this.state;
    if (lobby === null) return "offline";
    try {
      call(lobby.matchmaking);
    } catch (error) {
      return codeOf(error);
    }
    return null;
  }

  /** `deliver` for a message without a reply; false when it could not leave. */
  private send(request: string, call: (lobby: Matchmaking) => void): boolean {
    const code = this.deliver(call);
    this.set({ error: code === null ? null : { request, code } });
    return code === null;
  }

  /** Sends one request and resolves with its reply, its refusal or its time limit. */
  private ask(request: string, call: (lobby: Matchmaking) => void): Promise<void> {
    const code = this.state.pending === null ? this.deliver(call) : "busy";
    if (code !== null) {
      this.fail(request, code);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.settle(request);
        this.fail(request, "timeout");
      }, REPLY_MS);
      this.finishRequest = () => {
        clearTimeout(timer);
        this.finishRequest = undefined;
        resolve();
      };
      this.set({ pending: request, error: null });
    });
  }

  /**
   * Ends the waiting request when it is one of `requests`. The caller publishes the state
   * after this, so a subscriber can send the next request at once.
   */
  private settle(...requests: string[]): void {
    const { pending } = this.state;
    if (this.finishRequest === undefined || pending === null || !requests.includes(pending)) return;
    this.state = { ...this.state, pending: null };
    this.finishRequest();
  }

  // --- State ---

  /** Ends everything of the current login: its timers, its lobby and its late replies. */
  private stop(): void {
    this.login += 1;
    const { lobby } = this.state;
    for (const timer of [this.retryTimer, this.startTimer, this.seatTimer, this.roomTimer])
      clearTimeout(timer);
    this.unwatch?.();
    this.unwatch = undefined;
    this.endedMatch = "";
    this.endedSeat = "";
    this.rejoining = false;
    this.pushedSeat = null;
    this.profileReads = 0;
    this.direct = false;
    this.state = { ...this.state, lobby: null };
    this.finishRequest?.();
    void lobby?.close().catch(() => undefined);
  }

  private fail(request: string, code: SessionErrorCode, patch: Partial<SessionState> = {}): void {
    this.set({ ...patch, error: { request, code } });
  }

  private set(patch: Partial<SessionState>): void {
    const next = { ...this.state, ...patch };
    this.state = { ...next, phase: phaseOf(next) };
    for (const listener of this.listeners) listener();
  }
}
