# PRD-988 — core/net WebSocket fallback — 2026-12-15

Recorded 2026-12-15 UTC, worktree `.worktrees/prd-988-net-ws-fallback`, branch
`prd-988-net-websocket-fallback`. Linux x64 host, Playwright Chromium `151.0.7922.34`
(Chrome for Testing), real Go reference server and issuer, private Xvfb per browser client.

All six acceptance criteria pass locally. The Go reference WebSocket listener and the
`core/net` transport fallback are in; the browser proof ran one forced-WebSocket
Chromium client and one default WebTransport Chromium client in the same session pair.

## Pinned dependency

`packages/runtime-native/examples/webtransport/server/go.mod` adds
`github.com/gorilla/websocket v1.5.3` (resolved from the module proxy):

```json
{"Path":"github.com/gorilla/websocket","Version":"v1.5.3",
 "Sum":"h1:saDtZ6Pbx/0u+bgYQ3q96pZgCzfhKXGPqt7kZ72aNNg=",
 "GoModSum":"h1:YR8l580nyteQvAITg2hZ9XVh4b55+EU/adAjf1fMHhE=",
 "Origin":{"VCS":"git","URL":"https://github.com/gorilla/websocket",
  "Hash":"ce903f6d1d961af3a8602f2842c8b1c3fca58c4d","Ref":"refs/tags/v1.5.3"}}
```

License: BSD-2-Clause (`LICENSE` in the module, 22 lines, two-clause text without a
"Neither the name" clause). Toolchain: `go version go1.26.3 linux/amd64`; `go.mod` stays
at `go 1.26.0`.

## AC-5 — Go server, same vectors and HELLO negative cases (Phase 1)

`go test -count=1 ./...` in `packages/runtime-native/examples/webtransport/server`:

```text
ok  	threenative.local/networking-reference	0.067s
ok  	threenative.local/networking-reference	1.097s   # go test -race -count=1 ./...
```

`gofmt -l .` and `go vet ./...` are empty. New WebSocket tests:
`TestWebSocketVectors` (shared `protocol-v1-vectors.json` with one frame per binary
message), `TestWebSocketHelloNegativeCases` (missing/unknown/duplicate keys, invalid
JSON/UTF-8, wrong protocol, channel/limit mismatches, expired token, replay, wrong room,
oversized/truncated frame, text message), `TestWebSocketHandshakeAndGameplay`,
`TestWebSocketMalformedGameFrames`, `TestWebSocketHandshakeOrdering`,
`TestWebSocketOriginCheck`. The socket listener binds the same IP and TCP port as the
UDP socket and the same `/game` path, with `originChecker` reused; `LISTENING` reports
both `udp=` and `tcp=`.

## AC-3, AC-3b, AC-4 — core/net fallback and queues (Phase 2)

```text
npx vitest run packages/core/__tests__/net-fallback.spec.ts   # 20 passed
npx vitest run packages/core/__tests__/net.spec.ts \
  packages/core/__tests__/net-session.spec.ts \
  packages/core/__tests__/net-protocol.spec.ts                # 52 passed
```

- AC-3: `auto` uses WebTransport when ready; falls back to WebSocket on an absent
  constructor, a rejected `ready` and the 3 s readiness budget (tested with fake timers:
  at 2,999 ms no WebSocket exists, at 3,001 ms the fallback connects), uses
  `min(3000, connectTimeoutMs)` as the WebTransport readiness budget, never falls back
  when `globalThis.WebSocket` is absent (keeps `TN_NET_UNAVAILABLE: WebTransport is
  missing`), and `transport: "webtransport"` never falls back.
- AC-3b: `http://localhost:5173/game` and `http://127.0.0.1:8080/game` connect over
  `ws:` only and skip WebTransport; `http://example.com/game` rejects with
  `TN_NET_INVALID_ARGUMENT: url must use https` before any socket opens; local http is
  rejected on `transport: "webtransport"`.
- AC-4: under a 2 s simulated socket stall (`bufferedAmount` above the 65,536-byte
  high-water mark), 50 messages per unreliable channel leave at most one pending message
  per channel (`queuedDatagrams = 2`, `droppedDatagrams = 98`) and no unreliable frame
  reaches the stalled socket; reliable `send()` returns true while under
  `maxQueuedReliableBytes` (2,000) and false at the limit; after the stall drains, the
  newest message per unnotified channel plus the reliable queue is sent in order.
  `maxDatagramPayload` reports 1192 on WebSocket.

## AC-1, AC-2 — live browser proof on both transports (Phase 3)

Setup (outside the repo, `/tmp/prd988-browser`):

- A fixture CA (`CN=ThreeNative networking proof 20261215`) and leaf
  (`CN=threenative-networking-fixture`, SAN `DNS:localhost,IP:127.0.0.1`) were imported
  into one NSS database per client under an artifact-local `HOME`
  (`certutil -A -d sql:$HOME/.pki/nssdb -t "C,,"`); no certificate-error bypass flag.
- Go server: `--listen 127.0.0.1:44433 --cert cert.pem --key key.pem
  --admin-listen 127.0.0.1:0 --room networking-proof --allow-origin
  http://127.0.0.1:5211 --allow-origin http://127.0.0.1:5212`. Endpoint
  `https://127.0.0.1:44433/game`, issuer from `scripts/networking-issuer.mjs`.
- Both clients ran `playtests/networking.playtest.json` on `--target browser` with the
  WebGPU recipe flags passed as `--browser-arg` (mutually exclusive with
  `--browser-recipe`), `--headed`, a private Xvfb, and their own vite dev server
  (`THREENATIVE_NETWORKING_ASSET_DIR` points each dev server at the directory its
  `networking-session.json` grant was staged to).
- Subject (`alpha`, expected `websocket`): no HTTP/3 for the game origin — no
  `--origin-to-force-quic-on` flag and the reference server advertises no Alt-Svc — so
  Chromium's `new WebTransport(...)` rejects (`net::ERR_QUIC_PROTOCOL_ERROR.QUIC_TLS_CERTIFICATE_UNKNOWN`)
  and `auto` falls back to `ws://…` on the same host, port and path.
- Partner (`bravo`, expected `webtransport`): `--browser-arg --origin-to-force-quic-on=127.0.0.1:44433`.

```text
node scripts/run-networking-proof.mjs \
  --config /tmp/prd988-browser/proof.json \
  --output /tmp/prd988-browser/out/proof-ws-wt.json
exit 0; status=passed; assertionCount=18
server: player connected player=alpha session=c66faf84f9e4de734c51108b0d3731ee transport=websocket
server: player connected player=bravo session=686d0c89d7d7a876bfbedc259ba871cc transport=webtransport
subject: transport=websocket connected=true peerObserved=true actionAcks=149
         remoteDistance=6.00 protocolErrors=0 unmatchedActionAcks=0
partner: transport=webtransport connected=true peerObserved=true actionAcks=149
         remoteDistance=6.00 protocolErrors=0 unmatchedActionAcks=0
```

Collected metrics (schema 3, 149 action/clock samples, 4,531 JS CPU samples each):

| client | transport | age p50/p95/p99 ms | age max | ack p95/p99 ms | min RTT | JS CPU p95 | drops |
| --- | --- | --- | --- | --- | --- | --- | --- |
| subject | websocket | 12.1 / 21.3 / 22.6 | 53.0 | 24.3 / 26.3 | 1.2 ms | 0.2 ms | 0 |
| partner | webtransport | 13.9 / 23.8 / 25.6 | 56.1 | 24.4 / 26.4 | 2.4 ms | 0.2 ms | 0 |

The result JSON is retained at `/tmp/prd988-browser/out/proof-ws-wt.json`; the browser
console artifacts (which carry the `TN_NETWORK_METRICS:` lines) are beside it. The
proof runner now records `transport` in each client observation and fails a client whose
`expectedTransport` does not match.

What the proof needed and now carries in the repo:

- The scenario runs one 4,500-frame `metrics-collection` dwell step after the assertion
  steps (10 s warmup + 60 s collection is the proof runner's floor) and asserts
  `performance.maxFrameMsP95: 16.7`.
- `examples/native-smoke` publishes `networkTransport` in its state and sends its input
  heartbeat from connect instead of only after a peer is seen. A staggered join (the
  WebSocket client connected 3 s before the WebTransport one, over the server's 2 s
  inactivity expiry) previously lost both sessions.
- `scripts/networking-issuer.mjs` accepts local `http://localhost` / `http://127.0.0.1`
  browser origins (the browser page origin is plain HTTP on loopback); every other
  plain-HTTP origin is still rejected.

## Docs and capability recall

```text
pnpm sync:agents
agent docs synced: 51 mirrors, 1 written

pnpm caps:recall   # exit 0
zeroResultRate: 0.026667 (4/150)
unresolvedResultRate: 0.000000 (0/150)
recallAtK: 0.960000 (144/150)
rejectHits: 10     # budget 11
rowCount: 150
```

`packages/core/AGENTS.md` (mirrored to `packages/core/CLAUDE.md` by `pnpm sync:agents`)
replaces the "no fallback transport" sentence with the `transport` option, the fallback
rules, the WebSocket queue and `maxDatagramPayload` behavior and the same-port Go server.
`packages/core/capabilities.json` and the generated capability reference were
regenerated by the manifest step; the `connect` summary now names the WebSocket
fallback, `searchCapabilities("websocket fallback when udp is blocked")` returns
`connect`, and the recall corpus keeps its budget.

## Red/green controls

Each proof was made to fail before being accepted, then restored and re-run green:

```text
# AC-3 red: remove the fallback branch from openConnection's catch (net-session.ts)
× auto falls back to WebSocket when WebTransport ready rejects
× auto falls back to WebSocket when WebTransport is not ready within 3 s
Tests  2 failed | 18 passed (20)
# restored: 20 passed

# AC-3b red: treat any plain-HTTP URL as local (net-protocol.ts normalizeOptions)
× rejects http://example.com before opening any socket
Tests  1 failed | 19 passed (20)
# restored: 20 passed

# AC-4 red: ignore the bufferedAmount high-water mark in flush (net-websocket.ts)
× holds at most one pending message per unreliable channel and refuses reliable sends at the limit under a 2 s simulated socket stall
Tests  1 failed | 19 passed (20)
# restored: 20 passed

# AC-5 red: tolerate trailing bytes in decodeWebSocketFrame (websocket.go)
--- FAIL: TestWebSocketVectors
    websocket_test.go:213: trailing-datagram-bytes: invalid vector 0110000100000002616263 decoded as a websocket message
FAIL	threenative.local/networking-reference	2.089s
# restored: ok  threenative.local/networking-reference	0.072s

# AC-1/AC-2 red control: the same browser proof config with HTTP/3 also forced on the
# subject, so it lands on WebTransport while expectedTransport is still websocket
node scripts/run-networking-proof.mjs \
  --config /tmp/prd988-browser/proof-red-transport.json \
  --output /tmp/prd988-browser/out-red/proof-red.json
exit 1; status=failed; error="subject connected over webtransport, expected websocket"
# both clients exited 0 on their playtest assertions; only the transport check failed
```

## Limits

Local-browser qualification only: one Linux Chromium version on a workstation, `local`
profile. No mobile, Safari, Firefox or Edge claim, no Rust gateway claim (owned by
threenative-mmorpg PRD-011), and the native host stays WebTransport-only until PRD-989.
