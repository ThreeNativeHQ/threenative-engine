// PRD-132 AC-2 and AC-3: the session state machine and the token refresh against a
// fake server with the rules of the real one: a login JWT lives 24 hours, a refresh
// token works once, and the lobby answers with pushes. The time is fake.
// NET-501, 504, 512 and 513 are the Trash Titans bugs that each case repeats.

import { type DescMessage, type MessageInitShape, create, toBinary } from "@bufbuild/protobuf";
import type { INetworkMessage, INetworkPoll } from "@threenative/core/net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAMEPLAY_CHANNEL, decodeFrame, encodeFrame } from "../../src/full/api/frame.js";
import { createBackendClient } from "../../src/full/client.js";
import {
  BalancesChangedSchema,
  MatchCancelledSchema,
  MatchReadySchema,
  MatchServerSchema,
  MatchmakingErrorSchema,
  PickStateSchema,
  QueueStatusSchema,
  ReadyCheckSchema,
  RoomStateSchema,
} from "../../src/full/gen/matchmaking_pb.js";
import type { PlayerSession } from "../../src/full/session-flow.js";
import type { IMmoNetworkStats, MmoConnection } from "../../src/full/transport/select.js";

const { connectTransport } = vi.hoisted(() => ({ connectTransport: vi.fn() }));
vi.mock("../../src/full/transport/select.js", () => ({ connectTransport }));

const HOUR = 3_600_000;
const DAY_S = 24 * 3600;

class FakeConnection implements MmoConnection {
  readonly requests: string[] = [];
  readonly user: string;
  closed = false;
  dropped = false;
  private incoming: INetworkMessage[] = [];

  constructor(user: string) {
    this.user = user;
  }

  push<Desc extends DescMessage>(schema: Desc, init: MessageInitShape<Desc>): void {
    const data = encodeFrame(schema.typeName, toBinary(schema, create(schema, init)));
    this.incoming.push({ channel: GAMEPLAY_CHANNEL, data });
  }

  send(_channel: number, data: Uint8Array): boolean {
    this.requests.push((decodeFrame(data)?.type ?? "").replace("mmo.matchmaking.", ""));
    return true;
  }

  poll(): INetworkPoll {
    const messages = this.incoming;
    this.incoming = [];
    return { messages, disconnected: this.dropped, reason: this.dropped ? "gone" : null };
  }

  getStats(): IMmoNetworkStats {
    throw new Error("unused");
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

const base64 = (value: unknown): string => btoa(JSON.stringify(value)).replace(/=+$/u, "");

class FakeServer {
  readonly calls: string[] = [];
  readonly lobbies: FakeConnection[] = [];
  /** Live refresh tokens and their users. */
  readonly refreshTokens = new Map<string, string>();
  /** The answer of `GET /matches/mine`. */
  running: { match_id: string; endpoint: string; token: string } | null = null;
  balances: Record<string, number> = { coins: 5 };
  /** Paths whose reply waits for `release`. */
  readonly held = new Set<string>();
  lobbyDown = false;
  apiDown = false;
  private waiting: (() => void)[] = [];
  private serial = 0;

  count(path: string): number {
    return this.calls.filter((call) => call === path).length;
  }

  release(): void {
    this.held.clear();
    for (const go of this.waiting.splice(0)) go();
  }

  get lobby(): FakeConnection {
    const last = this.lobbies.at(-1);
    if (last === undefined) throw new Error("no lobby");
    return last;
  }

  fetch = async (input: string, init: RequestInit): Promise<Response> => {
    const path = new URL(input).pathname;
    this.calls.push(path);
    if (this.apiDown) throw new TypeError("fetch failed");
    // The server does its work at once; only the reply is late.
    const reply = this.answer(path, init);
    if (this.held.has(path)) await new Promise<void>((resolve) => this.waiting.push(resolve));
    return reply;
  };

  connect = async (_url: string, options: { credential: string }): Promise<MmoConnection> => {
    this.calls.push("lobby");
    const user = this.userOf(options.credential);
    if (this.held.has("lobby")) await new Promise<void>((resolve) => this.waiting.push(resolve));
    if (this.lobbyDown || user === null) throw new Error("TN_NET_PROTOCOL: WebSocket closed");
    const lobby = new FakeConnection(user);
    this.lobbies.push(lobby);
    return lobby;
  };

  private logIn(user: string): { token: string; refresh_token: string } {
    this.serial += 1;
    const iat = Math.floor(Date.now() / 1000);
    const token = `h.${base64({ sub: user, iat, exp: iat + DAY_S, n: this.serial })}.s`;
    const refresh = `refresh-${this.serial}`;
    this.refreshTokens.set(refresh, user);
    return { token, refresh_token: refresh };
  }

  private userOf(token: string): string | null {
    const { sub, exp } = JSON.parse(atob(token.split(".")[1] ?? "")) as {
      sub: string;
      exp: number;
    };
    return exp * 1000 > Date.now() ? sub : null;
  }

  private answer(path: string, init: RequestInit): Response {
    const body = init.body === undefined ? {} : JSON.parse(String(init.body));
    if (path === "/guest") return json(200, this.logIn(`guest-${this.serial + 1}`));
    if (path === "/login") {
      if (body.password !== "pw") return json(403, { code: "denied", message: "banned" });
      return json(200, this.logIn(body.email));
    }
    if (path === "/register") return json(200, { user_id: body.email });
    if (path === "/login/federated") return json(200, this.logIn(`${body.provider}-${body.token}`));
    if (path === "/refresh") {
      const user = this.refreshTokens.get(body.refresh_token);
      if (user === undefined) return json(401, { code: "unauthorized", message: "invalid" });
      this.refreshTokens.delete(body.refresh_token);
      return json(200, this.logIn(user));
    }
    if (path === "/logout") {
      this.refreshTokens.delete(body.refresh_token);
      return json(200, { status: "ok" });
    }
    const bearer = (init.headers as Record<string, string>).Authorization?.slice(7) ?? "";
    const user = this.userOf(bearer);
    if (user === null) return json(401, { code: "unauthorized", message: "expired" });
    if (path === "/account/upgrade") {
      this.refreshTokens.clear();
      return json(200, { refresh_token: this.logIn(user).refresh_token });
    }
    if (path === "/profile")
      return json(200, { player_id: user, name: "Ann", balances: this.balances });
    if (path === "/matches/mine")
      return this.running === null
        ? new Response("no running match", { status: 404 })
        : json(200, { ...this.running, endpoints: [{ lane: "web", endpoint: "web:1" }] });
    throw new Error(`no route ${path}`);
  }
}

class FakeStorage {
  readonly items = new Map<string, string>();
  getItem = (key: string): string | null => this.items.get(key) ?? null;
  setItem = (key: string, value: string): void => void this.items.set(key, value);
  removeItem = (key: string): void => void this.items.delete(key);
}

/** `navigator.locks`: one task at a time for each name. */
function fakeLocks(): {
  request: (name: string, task: () => Promise<unknown>) => Promise<unknown>;
} {
  const last = new Map<string, Promise<unknown>>();
  return {
    request(name, task) {
      const run = (last.get(name) ?? Promise.resolve()).then(task);
      last.set(
        name,
        run.catch(() => undefined),
      );
      return run;
    },
  };
}

let server: FakeServer;
let shared: FakeStorage;
let storageListeners: Set<(event: unknown) => void>;
let sessions: PlayerSession[];

const settle = (ms = 30): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const newClient = () => createBackendClient({ apiUrl: "http://api", gatewayUrl: "https://gw/" });

/** One browser tab: its own client on the storage that all tabs share. */
function tab(): PlayerSession {
  const session = newClient().session();
  sessions.push(session);
  return session;
}

/** Tells the other tabs about the storage, as a browser does. */
function storageEvent(): void {
  for (const listener of storageListeners) listener({ key: null, storageArea: shared });
}

async function guest(): Promise<PlayerSession> {
  const session = tab();
  void session.guest("tn_web");
  // The storage lock needs 50 ms.
  await settle(100);
  expect(session.getState()).toMatchObject({ phase: "lobby", pending: null, error: null });
  return session;
}

/** The game reports the end of the match it plays. */
function endMatch(session: PlayerSession, code?: string): void {
  const current = session.getState().match?.seat;
  if (!current) throw new Error("no seat");
  session.matchEnded(current, code);
}

const room = (inMatch: boolean, code = "ABC234") => ({ code, host: "a", mode: "duel", inMatch });
const seat = (matchId: string, token = `${matchId}-token`) => ({
  matchId,
  token,
  endpoint: `${matchId}:1`,
});

beforeEach(() => {
  vi.useFakeTimers();
  // The longest reconnect delay, and still another number for each tab.
  let draws = 0;
  vi.spyOn(Math, "random").mockImplementation(() => {
    draws += 1;
    return 1 - draws * 1e-9;
  });
  server = new FakeServer();
  shared = new FakeStorage();
  storageListeners = new Set();
  sessions = [];
  connectTransport.mockImplementation(server.connect);
  vi.stubGlobal("fetch", server.fetch);
  vi.stubGlobal("localStorage", shared);
  vi.stubGlobal("navigator", { locks: fakeLocks() });
  vi.stubGlobal("addEventListener", (_type: string, listener: (event: unknown) => void) =>
    storageListeners.add(listener),
  );
  vi.stubGlobal("removeEventListener", (_type: string, listener: (event: unknown) => void) =>
    storageListeners.delete(listener),
  );
});

afterEach(() => {
  for (const session of sessions) session.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("session login (PRD-132 AC-2)", () => {
  it("drops a login that ends after a logout (NET-504)", async () => {
    const session = tab();
    server.held.add("/login");
    const login = session.loginWithEmail("ann", "pw");
    await settle();
    expect(session.getState().pending).toBe("login");
    session.logout();
    server.release();
    await login;
    await settle();
    expect(session.getState()).toMatchObject({ phase: "signedOut", pending: null, error: null });
    expect(newClient().auth.loginToken).toBeNull();
    expect(server.lobbies).toHaveLength(0);
  });

  it("keeps the newer login when the older one ends last", async () => {
    const session = tab();
    server.held.add("/login");
    void session.loginWithEmail("ann", "pw");
    await settle();
    session.logout();
    server.held.clear();
    void session.loginWithEmail("bob", "pw");
    await settle();
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", userId: "bob" });
    expect(newClient().auth.loginToken).toContain(base64({ sub: "bob" }).slice(0, 12));
  });

  it("ends a login without a reply at its time limit, and a retry works (NET-513)", async () => {
    const session = tab();
    server.held.add("/guest");
    void session.guest();
    await settle(10_000);
    expect(session.getState()).toMatchObject({
      phase: "signedOut",
      pending: null,
      error: { request: "login", code: "timeout" },
    });
    server.release();
    await settle();
    expect(session.getState().phase).toBe("signedOut");
    expect(newClient().auth.loginToken).toBeNull();
    void session.guest();
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", error: null });
  });

  it("registers and logs in, or logs in with a provider", async () => {
    const session = tab();
    void session.register("ann@example.test", "pw");
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", userId: "ann@example.test" });
    session.logout();
    void session.loginWithProvider("steam", "ticket");
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", userId: "steam-ticket" });
  });

  it("does not log in after a registration that a logout or the time limit ended", async () => {
    for (const late of [false, true]) {
      const session = tab();
      server.held.add("/register");
      void session.register("ann@example.test", "pw");
      await settle(late ? 10_000 : 30);
      if (!late) session.logout();
      server.release();
      await settle();
      expect(session.getState()).toMatchObject({
        phase: "signedOut",
        pending: null,
        error: late ? { request: "login", code: "timeout" } : null,
      });
      expect(server.count("/login")).toBe(0);
      expect(newClient().auth.loginToken).toBeNull();
    }
  });

  it("keeps a new login pending while the old lobby cannot reconnect", async () => {
    const session = await guest();
    server.held.add("/login");
    void session.loginWithEmail("ann@example.test", "pw");
    server.lobbyDown = true;
    server.lobby.dropped = true;
    await settle(2_000);
    expect(session.getState()).toMatchObject({ pending: "login", error: { request: "lobby" } });
    server.lobbyDown = false;
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", userId: "ann@example.test" });
  });

  it("keeps the stored guest when the game asks for a guest again", async () => {
    const before = await guest();
    const { userId } = before.getState();
    await before.guest();
    before.close();
    const session = tab();
    void session.guest();
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", userId });
    expect(server.count("/guest")).toBe(1);
  });

  it("gives the server's code of a refused login", async () => {
    const session = tab();
    await session.loginWithEmail("ann", "wrong");
    expect(session.getState()).toMatchObject({
      phase: "signedOut",
      error: { request: "login", code: "denied" },
    });
  });

  it("closes a lobby that opens after the logout", async () => {
    const session = tab();
    server.held.add("lobby");
    void session.guest();
    await settle();
    session.logout();
    server.release();
    await settle();
    expect(server.lobby.closed).toBe(true);
    expect(session.getState()).toMatchObject({ phase: "signedOut", lobby: null });
  });

  it("drops a profile that belongs to the login before", async () => {
    const session = tab();
    server.held.add("/profile");
    void session.loginWithEmail("ann", "pw");
    await settle();
    session.logout();
    server.held.clear();
    void session.loginWithEmail("bob", "pw");
    await settle();
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({ userId: "bob", profile: { playerId: "bob" } });
    expect(server.lobbies.map((lobby) => lobby.user)).toEqual(["bob"]);
  });

  it("stays logged in and tries again while the lobby is down", async () => {
    server.lobbyDown = true;
    const session = tab();
    void session.guest();
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      lobby: null,
      error: { request: "lobby", code: "unavailable" },
    });
    server.lobbyDown = false;
    await settle(1_000);
    expect(session.getState()).toMatchObject({ phase: "lobby", error: null });
    expect(session.getState().lobby).not.toBeNull();
  });
});

describe("session lobby (PRD-132 AC-2)", () => {
  it("reopens a lost lobby with a growing delay and drops the queue (NET-512)", async () => {
    const session = await guest();
    void session.queue("arena", "na");
    server.lobby.push(QueueStatusSchema, { queued: true, mode: "arena", region: "na" });
    await settle();
    expect(session.getState()).toMatchObject({ phase: "queued", pending: null });

    server.lobbyDown = true;
    server.lobby.dropped = true;
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      lobby: null,
      queue: null,
      error: { request: "lobby", code: "offline" },
    });
    void session.queue("arena", "na");
    expect(session.getState().error).toEqual({ request: "QueueJoin", code: "offline" });

    const before = server.count("lobby");
    await settle(1_000);
    expect(server.count("lobby")).toBe(before + 1);
    await settle(1_000);
    expect(server.count("lobby")).toBe(before + 1);
    await settle(1_000);
    expect(server.count("lobby")).toBe(before + 2);
    server.lobbyDown = false;
    await settle(4_000);
    expect(server.lobbies).toHaveLength(2);
    expect(session.getState()).toMatchObject({ phase: "lobby", error: null });
    expect(session.getState().lobby).not.toBeNull();
  });

  it("shows a lobby that is lost again before the rejoin question has its reply", async () => {
    const session = await guest();
    server.held.add("/matches/mine");
    server.lobby.dropped = true;
    await settle(1_100);
    expect(server.lobbies).toHaveLength(2);
    server.lobbyDown = true;
    server.lobby.dropped = true;
    await settle();
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({
      lobby: null,
      error: { request: "lobby", code: "offline" },
    });
  });

  it("keeps the room through a reconnect, and drops one that the host forgot", async () => {
    const session = await guest();
    void session.createRoom("duel", "na");
    server.lobby.push(RoomStateSchema, room(false));
    await settle();
    expect(session.getState()).toMatchObject({ phase: "room", pending: null });
    server.lobby.dropped = true;
    await settle();
    expect(session.getState()).toMatchObject({ phase: "room", lobby: null });
    await settle(1_000);
    server.lobby.push(RoomStateSchema, room(false));
    await settle(5_000);
    expect(session.getState()).toMatchObject({ phase: "room", error: null });

    server.lobby.dropped = true;
    await settle(5_000);
    expect(session.getState()).toMatchObject({ phase: "lobby", room: null });
  });

  it("ends each request without a reply at its time limit", async () => {
    const session = await guest();
    const asked = session.joinRoom("ABC234");
    await settle(10_000);
    await asked;
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      pending: null,
      error: { request: "RoomJoin", code: "timeout" },
    });

    session.quickPlay("arena", "na");
    expect(session.getState()).toMatchObject({ phase: "queued", error: null });
    await settle(60_000);
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      error: { request: "QuickPlay", code: "timeout" },
    });
    expect(server.lobby.requests).toEqual(["RoomJoin", "QuickPlay", "QueueLeave"]);

    server.lobby.push(MatchReadySchema, { matchId: "m1" });
    await settle();
    expect(session.getState().phase).toBe("starting");
    const asks = server.count("/matches/mine");
    await settle(120_000);
    expect(server.count("/matches/mine")).toBe(asks + 1);
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      match: null,
      error: { request: "match", code: "timeout" },
    });
  });

  it("gives the server's code of a refused request", async () => {
    const session = await guest();
    const asked = session.queue("ranked", "na");
    server.lobby.push(MatchmakingErrorSchema, { request: "QueueJoin", code: "not_eligible" });
    await settle();
    await asked;
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      pending: null,
      error: { request: "QueueJoin", code: "not_eligible" },
    });
    session.joinMatch("m1");
    server.lobby.push(MatchmakingErrorSchema, { request: "JoinMatch", code: "full" });
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      error: { request: "JoinMatch", code: "full" },
    });
  });

  it("does not end a new quick play when the status of the queue before is late", async () => {
    const session = await guest();
    void session.queue("arena", "na");
    server.lobby.push(QueueStatusSchema, { queued: true, mode: "arena", region: "na" });
    await settle();
    session.quickPlay("arena", "na");
    expect(session.getState().error).toEqual({ request: "QuickPlay", code: "busy" });
    void session.leaveQueue();
    server.lobby.push(QueueStatusSchema, { queued: false });
    await settle();
    expect(session.getState().phase).toBe("lobby");
    session.quickPlay("arena", "na");
    server.lobby.push(QueueStatusSchema, { queued: false });
    await settle();
    expect(session.getState().phase).toBe("queued");
    void session.leaveQueue();
    expect(session.getState()).toMatchObject({ phase: "lobby", queue: null });
  });

  it("settles each request on its own reply when a subscriber sends the next one", async () => {
    const session = await guest();
    const done: string[] = [];
    let next = true;
    session.subscribe(() => {
      const { phase, pending } = session.getState();
      if (!next || phase !== "room" || pending !== null) return;
      next = false;
      void session.startRoom().then(() => done.push("start"));
    });
    void session.createRoom("duel", "na").then(() => done.push("create"));
    server.lobby.push(RoomStateSchema, room(false));
    await settle();
    expect(done).toEqual(["create"]);
    expect(session.getState().pending).toBe("RoomStart");
    server.lobby.push(RoomStateSchema, room(true));
    await settle();
    expect(done).toEqual(["create", "start"]);

    // The same after a refusal and after the time limit.
    for (const refused of [true, false]) {
      const other = await guest();
      const replies: string[] = [];
      let again = true;
      other.subscribe(() => {
        if (!again || other.getState().pending !== null) return;
        again = false;
        void other.createRoom("duel", "na").then(() => replies.push("create"));
      });
      void other.joinRoom("NOROOM").then(() => replies.push("join"));
      if (refused)
        server.lobby.push(MatchmakingErrorSchema, { request: "RoomJoin", code: "not_found" });
      await settle(refused ? 30 : 10_000);
      expect(replies).toEqual(["join"]);
      expect(other.getState().pending).toBe("RoomCreate");
      other.logout();
    }
  });
});

describe("session matches (PRD-132 AC-2)", () => {
  it("runs a queue, quick play, a list join and a room through the same phases", async () => {
    const session = await guest();
    const phases: string[] = [];
    let last = "lobby";
    session.subscribe(() => {
      const { phase } = session.getState();
      if (phase !== last) phases.push(phase);
      last = phase;
    });
    const play = async (matchId: string): Promise<string[]> => {
      server.lobby.push(MatchReadySchema, { matchId });
      await settle();
      server.lobby.push(MatchServerSchema, seat(matchId));
      await settle();
      endMatch(session);
      return phases.splice(0);
    };
    void session.queue("arena", "na");
    server.lobby.push(QueueStatusSchema, { queued: true, mode: "arena", region: "na" });
    await settle();
    const wanted = ["queued", "starting", "match", "lobby"];
    expect(await play("m1")).toEqual(wanted);
    session.quickPlay("arena", "na");
    expect(await play("m2")).toEqual(wanted);
    session.joinMatch("m3");
    expect(await play("m3")).toEqual(wanted);

    void session.createRoom("duel", "na");
    server.lobby.push(RoomStateSchema, room(false));
    await settle();
    void session.startRoom();
    server.lobby.push(RoomStateSchema, room(true));
    expect(await play("m4")).toEqual(["room", "starting", "match", "room"]);
    expect(session.getState().room?.inMatch).toBe(true);
    server.lobby.push(RoomStateSchema, room(false));
    await settle();
    expect(session.getState()).toMatchObject({ phase: "room", room: { inMatch: false } });
  });

  it("starts a second match without anything of the first (NET-501)", async () => {
    const session = await guest();
    server.lobby.push(ReadyCheckSchema, { matchId: "m1", deadlineUnixMs: 9n });
    await settle();
    session.ready(true);
    expect(session.getState().match?.readyCheck?.answered).toBe(true);
    server.lobby.push(PickStateSchema, { matchId: "m1", phase: "map" });
    server.lobby.push(MatchReadySchema, { matchId: "m1" });
    server.lobby.push(MatchServerSchema, seat("m1"));
    await settle();
    expect(session.getState().match).toMatchObject({ matchId: "m1", seat: { endpoint: "m1:1" } });
    endMatch(session);

    // The first match is still known to the host for a moment.
    server.lobby.push(MatchServerSchema, seat("m1"));
    server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "server_lost" });
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", match: null, error: null });

    server.lobby.push(ReadyCheckSchema, { matchId: "m2", deadlineUnixMs: 10n });
    await settle();
    expect(session.getState().match).toEqual({
      matchId: "m2",
      readyCheck: { deadlineUnixMs: 10, answered: false },
      picks: null,
      ready: false,
      seat: null,
    });

    // A game that never reported the end of a match gets the next one clean too.
    server.lobby.push(MatchServerSchema, seat("m2"));
    server.lobby.push(MatchReadySchema, { matchId: "m3" });
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "starting",
      match: { matchId: "m3", seat: null, picks: null },
    });
  });

  it("takes a new seat in the match it left, but not the old one", async () => {
    const reserved = (id: string, serial: number) =>
      seat("m1", `h.${base64({ match_id: "m1", reservation_id: id, serial })}.s`);
    const session = await guest();
    server.lobby.push(MatchServerSchema, reserved("r1", 1));
    await settle();
    const first = session.getState().match?.seat;
    if (!first) throw new Error("no seat");
    session.matchEnded(first, "server_lost");
    server.lobby.push(MatchServerSchema, reserved("r1", 2));
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", match: null });

    session.joinMatch("m1");
    server.lobby.push(MatchServerSchema, reserved("r2", 3));
    await settle();
    expect(session.getState()).toMatchObject({ phase: "match", match: { matchId: "m1" } });
    // The connection of the first seat closes late.
    session.matchEnded(first, "server_lost");
    expect(session.getState()).toMatchObject({ phase: "match", error: null });
    server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "server_lost" });
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      error: { request: "match", code: "server_lost" },
    });
  });

  it("ignores the end of an older match (NET-501)", async () => {
    const session = await guest();
    server.lobby.push(MatchServerSchema, seat("m1"));
    await settle();
    const old = session.getState().match?.seat;
    if (!old) throw new Error("no seat");
    server.lobby.push(MatchServerSchema, seat("m2"));
    await settle();
    session.matchEnded(old);
    session.matchEnded(old, "server_lost");
    expect(session.getState()).toMatchObject({ match: { matchId: "m2" }, error: null });
  });

  it("goes back to the queue or lobby when a match does not start", async () => {
    const session = await guest();
    void session.queue("arena", "na");
    server.lobby.push(QueueStatusSchema, { queued: true, mode: "arena", region: "na" });
    server.lobby.push(ReadyCheckSchema, { matchId: "m1", deadlineUnixMs: 9n });
    await settle();
    server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "declined", requeued: true });
    await settle();
    expect(session.getState()).toMatchObject({ phase: "queued", queue: { mode: "arena" } });
    server.lobby.push(MatchReadySchema, { matchId: "m2" });
    server.lobby.push(MatchCancelledSchema, { matchId: "m2", reason: "servers_full" });
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "lobby",
      queue: null,
      error: { request: "match", code: "servers_full" },
    });
  });

  it("leaves a lost match server for the room, by the game or by the host", async () => {
    const session = await guest();
    for (const matchId of ["m1", "m2"]) {
      server.lobby.push(RoomStateSchema, room(true));
      server.lobby.push(MatchServerSchema, seat(matchId));
      await settle();
      expect(session.getState().phase).toBe("match");
      if (matchId === "m1") endMatch(session, "server_lost");
      else server.lobby.push(MatchCancelledSchema, { matchId, reason: "server_lost" });
      server.lobby.push(RoomStateSchema, room(false));
      await settle();
      expect(session.getState()).toMatchObject({
        phase: "room",
        match: null,
        error: { request: "match", code: "server_lost" },
      });
    }
  });

  it("stays in the match while the lobby reconnects", async () => {
    const session = await guest();
    server.lobby.push(MatchServerSchema, seat("m1"));
    await settle();
    const { match } = session.getState();
    server.lobby.dropped = true;
    await settle();
    expect(session.getState()).toMatchObject({ phase: "match", lobby: null });
    server.running = { match_id: "m1", endpoint: "m1:1", token: "newer" };
    await settle(1_000);
    expect(session.getState()).toMatchObject({ phase: "match", error: null });
    expect(session.getState().match).toBe(match);
  });

  it("brings the player back to the match after a page reload, with a new token", async () => {
    const before = await guest();
    before.close();
    server.running = { match_id: "m1", endpoint: "m1:1", token: "fresh" };
    server.held.add("/matches/mine");
    const session = tab();
    void session.resume();
    await settle();
    server.lobby.push(MatchServerSchema, seat("m1", "old"));
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", pending: "lobby" });
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({
      phase: "match",
      pending: null,
      match: { seat: { token: "fresh", endpoints: [{ lane: "web", endpoint: "web:1" }] } },
    });
    expect(server.count("/guest")).toBe(1);

    // The host still names the match after its end: the player does not go back.
    endMatch(session);
    server.lobby.dropped = true;
    await settle(2_000);
    expect(session.getState()).toMatchObject({ phase: "lobby", match: null });
  });

  it("uses the pushed seat when the host does not answer the rejoin question", async () => {
    const session = await guest();
    server.held.add("/matches/mine");
    server.lobby.dropped = true;
    await settle(1_100);
    server.lobby.push(MatchServerSchema, seat("m1"));
    // Late news about another match.
    server.lobby.push(MatchCancelledSchema, { matchId: "m0", reason: "" });
    await settle(10_000);
    expect(session.getState()).toMatchObject({ phase: "match", match: { matchId: "m1" } });
  });

  it("drops a seat that is cancelled while the rejoin question runs", async () => {
    const token = (id: string) => `h.${base64({ reservation_id: id })}.s`;
    // The host pushed the seat before its end or not, and the late reply still names it or not.
    for (const pushed of [true, false]) {
      for (const named of [true, false]) {
        const session = await guest();
        server.running = named ? { match_id: "m1", endpoint: "m1:1", token: token("r1") } : null;
        server.held.add("/matches/mine");
        server.lobby.dropped = true;
        await settle(1_100);
        if (pushed) server.lobby.push(MatchServerSchema, seat("m1", token("r1")));
        server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "server_lost" });
        if (!named) server.lobby.push(MatchCancelledSchema, { matchId: "m0", reason: "" });
        await settle();
        server.release();
        await settle();
        expect(session.getState()).toMatchObject({
          phase: "lobby",
          match: null,
          error: { request: "match", code: "server_lost" },
        });
        // A fresh seat in the same match is a new start.
        server.lobby.push(MatchServerSchema, seat("m1", token("r2")));
        await settle();
        expect(session.getState().phase).toBe("match");
        server.running = null;
        session.logout();
      }
    }
  });

  it("does not open a room match that ends while the rejoin question runs", async () => {
    for (const pushed of [true, false]) {
      const before = await guest();
      before.close();
      server.running = { match_id: "m1", endpoint: "m1:1", token: "t" };
      server.held.add("/matches/mine");
      const session = tab();
      void session.resume();
      await settle();
      server.lobby.push(RoomStateSchema, room(true));
      if (pushed) server.lobby.push(MatchServerSchema, seat("m1"));
      await settle();
      server.lobby.push(RoomStateSchema, room(false));
      await settle();
      server.release();
      await settle();
      expect(session.getState()).toMatchObject({ phase: "room", pending: null, match: null });
      session.logout();
      server.running = null;
    }
  });

  it("uses a fresh seat that comes after the cancelled one during the rejoin", async () => {
    const token = (id: string) => `h.${base64({ reservation_id: id })}.s`;
    const session = await guest();
    server.running = { match_id: "m1", endpoint: "m1:1", token: token("r1") };
    server.held.add("/matches/mine");
    server.lobby.dropped = true;
    await settle(1_100);
    server.lobby.push(MatchServerSchema, seat("m1", token("r1")));
    server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "" });
    server.lobby.push(MatchServerSchema, seat("m1", token("r2")));
    await settle();
    server.release();
    await settle();
    expect(session.getState().match?.seat?.token).toBe(token("r2"));
  });

  it("drops the newer seat of the match it plays when that one is cancelled", async () => {
    const token = (id: string) => `h.${base64({ reservation_id: id })}.s`;
    const session = await guest();
    server.lobby.push(MatchServerSchema, seat("m1", token("r1")));
    await settle();
    server.running = { match_id: "m1", endpoint: "m1:1", token: token("r2") };
    server.held.add("/matches/mine");
    server.lobby.dropped = true;
    await settle(1_100);
    server.lobby.push(MatchServerSchema, seat("m1", token("r2")));
    server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "server_lost" });
    await settle();
    server.release();
    await settle();
    server.lobby.push(MatchServerSchema, seat("m1", token("r2")));
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", match: null });
  });

  it("does not end a new start or quick play with the time limit of the one before", async () => {
    const session = await guest();
    server.lobby.push(MatchReadySchema, { matchId: "m1" });
    await settle();
    server.held.add("/matches/mine");
    await settle(120_000);
    server.lobby.push(MatchCancelledSchema, { matchId: "m1", reason: "servers_full" });
    server.lobby.push(MatchReadySchema, { matchId: "m2" });
    await settle();
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({ phase: "starting", match: { matchId: "m2" } });
    server.lobby.push(MatchCancelledSchema, { matchId: "m2", reason: "servers_full" });
    await settle();

    session.quickPlay("arena", "na");
    server.lobby.push(MatchCancelledSchema, { matchId: "m3", reason: "servers_full" });
    await settle();
    void session.queue("arena", "na");
    server.lobby.push(QueueStatusSchema, { queued: true, mode: "arena", region: "na" });
    await settle(61_000);
    expect(session.getState()).toMatchObject({ phase: "queued", error: null });
  });

  it("shows pushed balances, also when an older profile comes later", async () => {
    const session = await guest();
    server.lobby.push(BalancesChangedSchema, { matchId: "m1", balances: { coins: 15n } });
    await settle();
    expect(session.getState().profile?.balances).toEqual({ coins: 15 });

    server.held.add("/profile");
    void session.refreshProfile();
    await settle();
    server.lobby.push(BalancesChangedSchema, { matchId: "m2", balances: { coins: 25n } });
    await settle();
    server.release();
    await settle();
    expect(session.getState().profile).toMatchObject({ name: "Ann", balances: { coins: 25 } });

    // Two reads at once: the reply of the first one is older than the push.
    server.held.add("/profile");
    void session.refreshProfile();
    await settle();
    server.lobby.push(BalancesChangedSchema, { matchId: "m3", balances: { coins: 35n } });
    await settle();
    void session.refreshProfile();
    server.release();
    await settle();
    expect(session.getState().profile?.balances).toEqual({ coins: 35 });

    server.balances = { coins: 30 };
    server.lobby.dropped = true;
    await settle(1_100);
    expect(session.getState().profile?.balances).toEqual({ coins: 30 });
  });
});

describe("session refresh (PRD-132 AC-3)", () => {
  it.each([
    ["Web Locks", true],
    ["the storage lock", false],
  ])("two tabs play on after 24 hours with one refresh, with %s", async (_name, webLocks) => {
    if (!webLocks) vi.stubGlobal("navigator", {});
    const first = await guest();
    const second = tab();
    void second.resume();
    await settle();
    const { userId } = first.getState();
    for (let day = 1; day <= 3; day += 1) {
      vi.setSystemTime(Date.now() + 25 * HOUR);
      // Both tabs need the new login while the reply to the first one is on its way.
      server.held.add("/refresh");
      for (const lobby of server.lobbies) lobby.dropped = true;
      await settle(2_000);
      server.release();
      await settle(2_000);
      for (const session of [first, second]) {
        expect(session.getState()).toMatchObject({ phase: "lobby", userId, error: null });
        expect(session.getState().lobby).not.toBeNull();
      }
      expect(server.count("/refresh")).toBe(day);
    }
    expect(server.count("/guest")).toBe(1);
    expect(server.refreshTokens.size).toBe(1);
    expect([...shared.items.keys()]).toEqual(["threenative.login:http://api"]);
  });

  it("refreshes for a plain call before the login ends", async () => {
    await guest();
    const client = newClient();
    vi.setSystemTime(Date.now() + 24 * HOUR - 60_000);
    server.apiDown = true;
    const old = client.auth.loginToken;
    // The API is away for a moment: the login still has a minute.
    expect(await client.auth.freshToken()).toBe(old);
    server.apiDown = false;
    await client.profile.get();
    expect(server.count("/refresh")).toBe(2);
    expect(client.auth.loginToken).not.toBe(old);
  });

  it("goes to login when the server refuses the refresh token", async () => {
    const session = await guest();
    server.refreshTokens.clear();
    vi.setSystemTime(Date.now() + 25 * HOUR);
    server.lobby.dropped = true;
    await settle(2_000);
    expect(session.getState()).toMatchObject({
      phase: "signedOut",
      error: { request: "login", code: "unauthorized" },
    });
    expect(newClient().auth.loginToken).toBeNull();
  });

  it("drops a refresh that ends after the logout, and the logout reaches all tabs", async () => {
    const first = await guest();
    const second = tab();
    void second.resume();
    await settle();
    vi.setSystemTime(Date.now() + 25 * HOUR);
    server.held.add("/refresh");
    const token = newClient().auth.freshToken();
    await settle();
    first.logout();
    storageEvent();
    server.release();
    await expect(token).resolves.toBeNull();
    expect(newClient().auth.loginToken).toBeNull();
    for (const session of [first, second]) expect(session.getState().phase).toBe("signedOut");
  });

  it("keeps the login of an upgraded guest", async () => {
    await guest();
    const client = newClient();
    await client.auth.upgrade("ann@example.test", "long password");
    vi.setSystemTime(Date.now() + 25 * HOUR);
    await client.profile.get();
    expect(server.count("/refresh")).toBe(1);
  });

  it.each([
    ["Web Locks", true],
    ["the storage lock", false],
  ])("gives two tabs that open at once one guest, with %s", async (_name, webLocks) => {
    if (!webLocks) vi.stubGlobal("navigator", {});
    const [first, second] = [tab(), tab()];
    server.held.add("/guest");
    void first.guest();
    void second.guest();
    await settle(500);
    server.release();
    await settle(500);
    expect(server.count("/guest")).toBe(1);
    for (const session of [first, second])
      expect(session.getState()).toMatchObject({ phase: "lobby", userId: "guest-1", error: null });
  });

  it("keeps a login that another tab stored while the guest was on its way", async () => {
    const session = tab();
    server.held.add("/guest");
    void session.guest();
    await settle();
    await newClient().auth.login("ann", "pw");
    server.release();
    await settle();
    expect(session.getState()).toMatchObject({ phase: "lobby", userId: "ann" });
  });

  it.each([
    ["with a stored login", true],
    ["without one", false],
  ])("drops a login when another tab logs out meanwhile, %s", async (_name, stored) => {
    if (stored) await newClient().auth.login("bob", "pw");
    const session = tab();
    server.held.add("/login");
    void session.loginWithEmail("ann", "pw");
    await settle();
    newClient().auth.logout();
    server.release();
    await settle();
    expect(newClient().auth.loginToken).toBeNull();
    expect(session.getState()).toMatchObject({
      phase: "signedOut",
      pending: null,
      error: { request: "login", code: "superseded" },
    });
  });

  it("makes no guest when the logout comes while the guest waits for another tab", async () => {
    server.held.add("/guest");
    const first = newClient().auth.guest();
    const session = tab();
    void session.guest();
    await settle();
    session.logout();
    server.release();
    await expect(first).rejects.toMatchObject({ code: "superseded" });
    await settle();
    expect(server.count("/guest")).toBe(1);
    expect(newClient().auth.loginToken).toBeNull();
  });

  it("sends no call under the account that another tab changed to", async () => {
    const { auth, profile } = newClient();
    await auth.login("ann", "pw");
    vi.setSystemTime(Date.now() + 25 * HOUR);
    server.held.add("/refresh");
    const rename = profile.rename("Ann");
    const renamed = expect(rename).rejects.toMatchObject({ code: "superseded" });
    await settle();
    const other = newClient().auth;
    other.logout();
    await other.login("bob", "pw");
    server.release();
    await renamed;
    expect(server.count("/profile")).toBe(0);
  });

  it("upgrades no other account than the one that asked", async () => {
    const { auth } = newClient();
    await auth.guest();
    server.held.add("/refresh");
    // The other tab holds the lock while the upgrade waits for it.
    const refreshing = newClient().auth.refresh();
    const upgrade = auth.upgrade("ann@example.test", "long password");
    const refused = expect(upgrade).rejects.toMatchObject({ code: "superseded" });
    await settle();
    const other = newClient().auth;
    other.logout();
    await other.login("bob", "pw");
    server.release();
    await refreshing;
    await refused;
    expect(server.count("/account/upgrade")).toBe(0);
  });

  it("keeps two players apart with one login per tab, and the login JWT alone in a game's store", async () => {
    vi.stubGlobal("sessionStorage", new FakeStorage());
    await guest();
    const own = createBackendClient({ apiUrl: "http://api", gatewayUrl: "g", storage: "tab" });
    expect(own.auth.loginToken).toBeNull();
    const set = vi.fn();
    let kept: string | null = null;
    const game = createBackendClient({
      apiUrl: "http://api",
      gatewayUrl: "g",
      storage: {
        get: () => kept,
        set: (token) => {
          kept = token;
          set(token);
        },
      },
    });
    await game.auth.login("ann", "pw");
    expect(set).toHaveBeenCalledWith(game.auth.loginToken);
    vi.setSystemTime(Date.now() + 25 * HOUR);
    expect((await game.profile.get()).playerId).toBe("ann");
  });
});
