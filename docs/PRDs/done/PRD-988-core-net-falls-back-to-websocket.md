# PRD-988 — players on networks that block UDP still connect, over WebSocket with the same wire v1 frames

**Status:** DONE (2026-12-15) — AC-1 to AC-5 (with AC-3b) ticked with local evidence.
**Priority:** P1 — No AC is done yet. Today a UDP-blocked network or a browser without WebTransport gets only `TN_NET_*` and cannot play.
**Complexity:** 6 (MEDIUM); risk override: none
**Owner:** Claude
**Depends on:** PRD-359 (WebTransport path, open rows do not block this PRD)

## Context

`@threenative/core/net` `connect()` is WebTransport only (`packages/core/src/net.ts`, `INetworkStats.transport: "webtransport"`).
PRD-359 deferred a WebSocket fallback until the primary path was proven. The browser and Linux native paths now execute (PRD-359 rows 1a, 2a, 7a).
Corporate, school and some mobile networks block UDP. On those networks a WebTransport-only game cannot connect at all.

Server adapters that speak wire v1 today (checked 2026-12-14):

| Adapter | Location | Wire v1 vectors |
|---|---|---|
| Go reference | `packages/runtime-native/examples/webtransport/server/` (webtransport-go) | ✅ `protocol_test.go` |
| Rust | `threenative-mmorpg` `crates/mmo-wire` + `apps/gateway` (wtransport 0.7, mmorpg PRD-010) | ✅ `crates/mmo-wire/tests/vectors.rs` |
| Node | none | — |

Mystral native has no `WebSocket` global (only the debug WebSocket server in `src/debug/`). PRD-989 adds it.

## Solution

- `connect()` keeps its signature. A new option `transport?: "auto" | "webtransport" | "websocket"` defaults to `"auto"`.
- `"auto"` tries WebTransport first. It falls back to WebSocket when the WebTransport constructor is absent, `ready` rejects, or WebTransport is not ready in `min(3000, connectTimeoutMs)` ms. WebSocket uses the remaining connect budget.
- Fallback runs only when `globalThis.WebSocket` exists. Mystral native keeps today's WebTransport-only behavior and error until PRD-989 ships. core/net needs no further change then.
- WebSocket URL: the same URL, with `https:` changed to `wss:`. The same host, port (TCP) and path. The credential travels only in `HELLO`, never in the URL.
- Local dev without TLS: an `http://localhost` or `http://127.0.0.1` URL skips WebTransport and connects to `ws:` directly. Every other `http:` URL is still rejected. This follows the browser rule that localhost is a secure context. threenative-mmorpg PRD-004 needs it for zero-setup dev.
- Each WebSocket binary message is exactly one wire v1 frame. The handshake (`HELLO`, `WELCOME`, `BIND`, `BOUND`) and `DATA` use one socket and route by the header channel ID. PROTOCOL.md gets one section for this mapping.
- Unreliable channels on WebSocket: when `bufferedAmount` passes a fixed high-water mark, keep only the newest pending message per unreliable channel and count the drops in `droppedDatagrams`. Reliable channels keep today's rule: `send()` returns false at `maxQueuedReliableBytes`.
- `maxDatagramPayload` on WebSocket reports the same PROTOCOL.md safe datagram size the WebTransport path uses as its floor. Game message sizing then does not change with the transport.
- `INetworkStats.transport` becomes `"webtransport" | "websocket"`.
- Go reference server: add a TLS TCP listener on the same port and path that upgrades to WebSocket. It reuses `originChecker` and the existing session state machine.

```mermaid
sequenceDiagram
  participant G as Game code
  participant N as core/net connect()
  participant S as Server (Go / Rust)
  G->>N: connect(url, { transport: "auto" })
  N->>S: WebTransport (UDP, HTTP/3)
  alt ready within min(3000, connectTimeoutMs)
    S-->>N: WELCOME
  else rejected, absent or timed out (and WebSocket exists)
    N->>S: WebSocket wss:// same host:port/path (TCP)
    S-->>N: WELCOME
  end
  N-->>G: INetworkConnection (stats.transport tells which)
```

## Non-Goals

- Native WebSocket host (PRD-989).
- A Node server adapter. No caller needs one.
- The Rust gateway WebSocket listener. threenative-mmorpg PRD-011 owns it and passes the same tests.
- `@threenative/backend` rooms (WebSocket relay + WebRTC peer channels). That is a separate hosted-room product with its own transport.
- Long polling, WebRTC or other transports.

## Acceptance Criteria

- [x] AC-1 [local]: Chromium with WebTransport disabled joins the Go reference game over WebSocket. Movement and a reliable action reach the second client. — proof: `node scripts/run-networking-proof.mjs` with a forced-`websocket` browser client — Evidence: 2026-12-15, Chromium 151.0.7922.34 without HTTP/3 for the game origin: status passed, 18 assertions, subject `transport=websocket` (expected), connected/peerObserved true, remoteDistance 6.00, actionAcks 149, protocolErrors 0; Go server logged `player=alpha transport=websocket`; age p95 21.3 ms, drops 0. [../verification/prd-988-websocket-fallback-2026-12-15.md](../../verification/prd-988-websocket-fallback-2026-12-15.md).
- [x] AC-2 [local]: With WebTransport available, `"auto"` still selects WebTransport (`stats.transport === "webtransport"`). — proof: same run, default client — Evidence: 2026-12-15, same run's partner Chromium (HTTP/3 forced on the game origin, expected `webtransport`): `transport=webtransport`, connected/peerObserved true, remoteDistance 6.00, actionAcks 149, protocolErrors 0; Go server logged `player=bravo transport=webtransport`; age p95 23.8 ms, drops 0. [../verification/prd-988-websocket-fallback-2026-12-15.md](../../verification/prd-988-websocket-fallback-2026-12-15.md).
- [x] AC-3 [local]: `"auto"` falls back on an absent constructor, a rejected `ready` and a 3 s timeout. It does not fall back when `globalThis.WebSocket` is absent. — proof: `npx vitest run packages/core/__tests__/net-fallback.spec.ts` — Evidence: 2026-12-15, 20 tests passed: fallback on absent constructor, rejected ready, 2,999/3,001 ms budget boundary, min(3000, connectTimeoutMs), no WebTransport fallback without a WebSocket global, `transport: "webtransport"` never falls back. Red/green mutations for AC-3, AC-3b, AC-4, AC-5 and the live transport-mismatch red control: [verification](../../verification/prd-988-websocket-fallback-2026-12-15.md).
- [x] AC-3b [local]: `http://localhost` connects over `ws:` only, and `http://example.com` is rejected before any socket opens. — proof: same spec — Evidence: 2026-12-15, same spec: `http://localhost:5173/game` and `http://127.0.0.1:8080/game` open `ws:` with zero WebTransport instances; `http://example.com/game` rejects `TN_NET_INVALID_ARGUMENT: url must use https` before any socket is constructed.
- [x] AC-4 [local]: Under a 2 s simulated socket stall, each unreliable channel holds at most one pending message, and reliable `send()` returns false at the limit. — proof: same spec — Evidence: 2026-12-15, same spec: 50 messages per unreliable channel over a 2 s stall leave `queuedDatagrams=2`, `droppedDatagrams=98`, zero unreliable frames sent while stalled; reliable `send()` true twice then false at `maxQueuedReliableBytes=2000`; newest-per-channel and reliable queue drain in order afterwards; `maxDatagramPayload=1192`.
- [x] AC-5 [local]: The Go server applies the same HELLO negative cases and wire v1 vectors on WebSocket as on WebTransport. — proof: `go test ./...` in `packages/runtime-native/examples/webtransport/server` — Evidence: 2026-12-15, `go test -count=1 ./...` ok 0.067s and `go test -race -count=1 ./...` ok 1.097s, including `TestWebSocketVectors`, `TestWebSocketHelloNegativeCases`, `TestWebSocketHandshakeAndGameplay`, `TestWebSocketMalformedGameFrames`, `TestWebSocketHandshakeOrdering`, `TestWebSocketOriginCheck`; gorilla/websocket v1.5.3 (BSD-2-Clause) pinned in go.mod/go.sum. [../verification/prd-988-websocket-fallback-2026-12-15.md](../../verification/prd-988-websocket-fallback-2026-12-15.md).

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Transport fallback | Game → `connect()` in `packages/core/src/net.ts` → WebSocket session | WebTransport stays the first path | AC-1, AC-2 |
| Go WebSocket listener | Browser `wss://` → `S/main.go` → existing session loop | Adds a listener. WebTransport handler unchanged | AC-1, AC-5 |

## Decisions

- 2026-12-14 (João): put the fallback in `core/net` so every multiplayer game gets it, not only the MMO. This reverses PRD-359's "no automatic fallback in v1".
- 2026-12-14 (Claude): reuse the same URL with the scheme changed, not a separate `/ws` path. Game code then passes one URL.
- 2026-12-14 (Claude): allow `http://localhost` / `127.0.0.1` for WebSocket only, so local dev works without a certificate. Any other plain-HTTP URL stays rejected.
- 2026-12-14 (Claude): keep the WebTransport attempt budget fixed at 3 s inside `connectTimeoutMs`, with no new option. Add an option only when a game measures a need.

## Execution Phases

#### Phase 1: Protocol mapping and Go WebSocket listener
**Status:** DONE (2026-12-15)
**Files:** `docs/PRDs/networking/PROTOCOL.md` (WebSocket mapping section), `S/main.go`, `S/protocol.go`, `S/protocol_test.go`, `S/go.mod`
**Implementation:** Add a TLS TCP listener on the same address. Upgrade the game path to WebSocket (pin one maintained Go WebSocket library and record its license). Feed WebSocket frames into the existing session state machine through the smallest seam that the stream and datagram paths can share.
- [x] Go WebSocket tests green, with the same vectors and HELLO negative cases. — proof: `go test ./...` in `S/` — covers AC-5. Evidence: 2026-12-15, `go test ./...` 0.067s and `go test -race ./...` 1.097s; `PROTOCOL.md` has the WebSocket mapping section; `go vet` and `gofmt -l` clean.

#### Phase 2: core/net client fallback
**Status:** DONE (2026-12-15)
**Files:** `packages/core/src/net.ts`, `packages/core/src/net-protocol.ts`, `packages/core/src/net-session.ts`, `packages/core/src/net-websocket.ts` (new), `packages/core/__tests__/net-fallback.spec.ts` (new)
**Implementation:** Normalize `transport`. Select the transport in `openConnection`. Implement the WebSocket session behind the existing `INetworkConnection` shape.
- [x] Selection and stall tests green. — proof: `npx vitest run packages/core/__tests__/net-fallback.spec.ts` — covers AC-3, AC-3b, AC-4. Evidence: 2026-12-15, 20 tests passed in `net-fallback.spec.ts`; the existing `net.spec`, `net-session.spec` and `net-protocol.spec` stay green (52 passed).

#### Phase 3: Live proof and docs
**Status:** DONE (2026-12-15)
**Files:** `scripts/run-networking-proof.mjs`, `packages/core/AGENTS.md` (replace "there is no fallback transport"), `packages/core/capabilities.json` (regenerated)
- [x] Browser proof green on both transports. — proof: `node scripts/run-networking-proof.mjs` — covers AC-1, AC-2. Evidence: 2026-12-15, exit 0, status passed, 18 assertions: subject `transport=websocket`, partner `transport=webtransport` in one session pair. [../verification/prd-988-websocket-fallback-2026-12-15.md](../../verification/prd-988-websocket-fallback-2026-12-15.md).
- [x] Agent docs and capability recall name the fallback. — proof: `pnpm sync:agents && pnpm caps:recall` — covers docs. Evidence: 2026-12-15, `pnpm sync:agents` wrote the `packages/core/CLAUDE.md` mirror; `pnpm caps:recall` exit 0 with recallAtK 144/150 and rejectHits 10 (budget 11); `searchCapabilities("websocket fallback when udp is blocked")` returns `connect`.
