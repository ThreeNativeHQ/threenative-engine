# @threenative/backend

## What it is

Cloud saves, shared documents and online rooms for a published game: one local-first client, one
Cloudflare Worker handler and the D1 schema behind them. A write lands in `localStorage` first and reaches
the host second, so progress is already durable when the network answers — or never does. With no
host, no `fetch` and no `localStorage`, every call still resolves and the game keeps running.

The package owns the whole protocol, so the same code runs on the ThreeNative share host and on
anybody's own Cloudflare account. The light-host client (`.`) and handler (`./cloudflare`) have
zero runtime dependencies.

```
game code ── backend.db.set("save", v) ─▶ localStorage (at once)
                                       └▶ PUT /_backend/v1/db/save { value, ifVersion }
Worker ──▶ handleBackend(request, { db, gameId, playerId }) ──▶ D1
```

## Install

In a project from `npx create-threenative`:

```sh
pnpm add @threenative/backend
```

## Client

```ts
import { createBackend } from "@threenative/backend";

const backend = createBackend();

await backend.db.set("save", { level: 4, gold: 20 });
const save = await backend.db.get("save");
const keys = await backend.db.list();
await backend.db.delete("save");

const levels = backend.db.collection("levels");
await levels.put("canyon", { blocks: 12, title: "Canyon run" }, "public");
const shared = await levels.list();
```

`db.set` and `collection.put` resolve with the version the host holds for that key — the last
confirmed one when the upload never landed — and reject with a `BackendError`
whose `code` is `version_conflict`, `too_large`, `forbidden`, `invalid_key`, `no_host` or
`rate_limited`. A `version_conflict` carries the host's copy in `error.value`/`error.version` and
the client has already settled its cache on it: re-read, merge, write again.

Scope: a `private` document is readable by its owner alone; a `public` document is readable by
every player of the same game and writable only by its owner. Responses identify other players by
`isOwner: false` and never by id.

### Rooms

```ts
const rooms = createBackend().rooms;

const room = await rooms.create({ max: 4 });
room.code; // share it: six characters, no I/L/O/0/1

const other = await rooms.join(room.code);
room.send({ move: "e4" }, other.peerId);
other.on("message", (data, from) => play(data, from));

other.state.set("turn", 2);
room.on("state", (key, value) => apply(key, value));
room.state.get("turn");

await rooms.list();      // public rooms with space, newest first
await rooms.quickJoin(); // the fullest public room, or a new one
```

A room is one WebSocket into a Durable Object that relays messages and orders the shared state, so
every member sees the same sequence. A created room is private unless it asks for `public: true`:
only public rooms are listed and quick-joined, and every room is still joinable by its code.
`peerId` is a random public room id, never the player's identity. `create`, `join` and `quickJoin`
resolve with a joined room and reject with `no_host` (no host), `room_not_found` (no such code) or
`room_full` (at its cap); `on` returns an unsubscribe. A socket that sends a frame over 16 KB, more
than 30 frames per second, or state over 64 KB is closed with a reason (1009/1008), and a frame
that is not JSON with 1003.

Between any two players that can reach each other, `room.send()` moves on its own ordered WebRTC
data channel instead of the relay: `room.transport(peer)` says `"p2p"` once that channel carries
`send()`, `"relay"` while the room's socket does. `join`, `leave`, `room.state` and the WebRTC
signaling itself always take the socket, so the room stays the one authority on order — a pair
that has just switched puts a barrier on the relay first, so nothing sent before the switch can
arrive behind a message that took the channel. A pair that cannot connect (strict NAT, a 5 s
timeout) and a room over 8 players stay on the relay, and so does any runtime without
`RTCPeerConnection`, such as Node or the native host. `createBackend({ rtc })` chooses the ICE
servers (public `stun:stun.cloudflare.com:3478` by default, never a TURN relay) and the
timeout; `rtc: { iceServers: [], iceTransportPolicy: "relay" }` forces the relay. `room.send()`
never echoes to its sender on either transport; `room.deliveries(peer)` counts what arrived, by
transport, for a debug overlay.

`createBackend` takes `endpoint` (default `/_backend`), `fetch`, `storage` and `rtc`. The client
treats a missing `x-threenative-backend: 1` header, a 404, a network error or a missing `fetch` as
"no host" and remembers that for its lifetime; concurrent first-load calls share one probe.

## Full host

`@threenative/backend/full` is the client for the ThreeNative Backend full host (`threenative-mmorpg`,
to be renamed `threenative-backend`): accounts, matches, rooms, friends, leaderboards, store,
notifications, and the characters and world of an MMO. A light-host game never imports it, so it
downloads none of it. It needs `@threenative/core` (optional peer) for the gateway transport.

### From guest login to a match

```ts
import { type MatchSeat, createBackendClient } from "@threenative/backend/full";

const client = createBackendClient({ apiUrl, gatewayUrl });
const session = client.session();
let playing: MatchSeat | null = null;

session.subscribe(() => {
  const { phase, match, error, profile } = session.getState();
  showScreen(phase, profile?.balances); // signedOut, lobby, room, queued, starting or match
  if (error !== null) showError(error.request, error.code);
  const seat = match?.seat ?? null;
  if (seat === null || seat === playing) return;
  playing = seat;
  // The match connection is the game's own.
  connectToMatch(seat.endpoint, seat.token, {
    onEnd: () => session.matchEnded(seat),
    onLost: () => session.matchEnded(seat, "server_lost"),
  });
});

// A new guest, or the stored login with its running match after a page reload.
await session.guest("tn_web");
if (session.getState().phase === "lobby") session.quickPlay("arena", "na");
```

`register`, `loginWithEmail` and `loginWithProvider` log in with an account. `queue`, `quickPlay`,
`joinMatch`, and `createRoom` or `joinRoom` with `startRoom` all lead through
`starting` to `match`. No session call rejects: read `getState().error`, whose `code` is the server's
(`not_eligible`, `servers_full`, `denied` for a banned account) or `timeout`, `offline` or `network`.
Each step has a time limit, a lost lobby reconnects with a growing delay, and a late reply of an older
login or match is dropped. `getState().lobby` is the open `Lobby` for friends (`lobby.social`), party
calls and chat. After a match, `room.inMatch` stays true until the host settled it: then the room can
start again.

### Login storage and refresh

`createBackendClient({ storage })` takes `"shared"` (default: one login for all tabs, `localStorage`),
`"tab"` (one login per tab, for example two test players), `"memory"`, or the game's own `TokenStorage`,
which keeps the login JWT only. The client refreshes the 24-hour login before a call needs it. The
server takes each refresh token once, so one tab at a time refreshes and the others use its result.
Use `await client.auth.freshToken()` for your own calls: `loginToken` can be expired. With `"shared"`,
the tab that opened its lobby last gets the pushes.

A guest has no other credential than the stored login. `session.guest()` continues a stored login before
it makes a new guest, `client.auth.upgrade(email, password)` makes the account permanent, and `logout()`
ends a guest for good. A refresh whose reply is lost on the way also ends the login.

Two tabs that open a game at once get the same guest. A call that waits while another tab logs out or
changes the account rejects with `superseded`, so it is not sent for another player.

### Single calls

```ts
await client.profile.rename("Ann");
await client.matches.list({ mode: "arena" }); // the server list, for session.joinMatch(id)
const { entries, you } = await client.leaderboards.get("weekly_wins");

const world = await client.join((await client.characters.list())[0].id); // an MMO character
```

A failed call throws `BackendFullError` with the server's `code`. A full-host call that reaches the
light host has the code `TN_BACKEND_UNSUPPORTED`, with the method and path in the message.
`createMmoClient`, `MmoClient`, `MmoClientOptions` and `MmoError` are deprecated aliases for one minor
version. `createMmoClient` still keeps the login in memory when it gets no `storage`.

## Server

```ts
import { BackendRoom, deleteGameData, handleBackend } from "@threenative/backend/cloudflare";

export { BackendRoom }; // what `new_sqlite_classes: ["BackendRoom"]` names

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith("/_backend"))
      return handleBackend(request, {
        db: env.BACKEND_DB,
        gameId,
        playerId,
        rooms: env.ROOMS, // a Durable Object namespace bound to BackendRoom
        maxPlayers: 4,    // the owner's plan cap on players per room
      });
    return new Response("not found", { status: 404 });
  },
};
```

Without `rooms` every `/v1/rooms` route is a 404. The handler builds the headers the room trusts
(`x-backend-game`, `x-backend-code`, `x-backend-max`, `x-backend-public`) itself and never copies
a client's, so a forged cap or game id cannot reach a room. `BackendRoom` keeps room metadata and
shared state in its own SQLite storage and the lobby row (`rooms`) in `BACKEND_DB`, refreshing it
on every join, leave and 60 s alarm so a room whose object died goes stale (not listed, not
quick-joined, after 120 s).

The host resolves `gameId` from the published game and `playerId` from its own cookie, and checks
the origin before calling in — the handler trusts both and reads no cookie itself. `db` is
structural: any D1-shaped `prepare`/`bind`/`first`/`all`/`run`/`batch` satisfies it, and every
statement is bound, never string-built. `deleteGameData(db, gameId)` wipes one game's rows in all three
tables and nothing else.

## Schema

`migrations/0001_backend.sql` creates `kv` and `docs` with their indexes on plain SQLite, and
`migrations/0002_rooms.sql` adds the `rooms` lobby:

```sh
wrangler d1 migrations apply backend --migrations-dir node_modules/@threenative/backend/migrations
```

## Limits

Returned as 413 `too_large`, storing nothing: 64 KB per value, 16 KB per document, 50 keys per
player per game, 100 documents per player per collection, 50 MB and 10,000 rows per game. A list
call returns at most 100 items. Keys, collection names and document ids are 1–128 characters of
`[a-zA-Z0-9._:-]`; anything else is 400 `invalid_key` before D1 is touched.

The client writes every value, so players can edit their own saves. Progress and game data are
fine; anything with money value is not.

## Community

Ask questions and share feedback on [Discord](https://discord.gg/mWxTQByxFR).
