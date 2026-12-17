# PRD-989 — native games fall back to WebSocket like browser games

**Status:** IN PROGRESS (2026-12-16) — desktop `WebSocket` global shipped; AC-2 green; AC-1 joins live but the runner's native CPU gate cannot pass (see Blocked on); Android backend in phase 2.
**Priority:** P2 — A native player on a UDP-blocked network still cannot connect after PRD-988.
**Complexity:** 7 (HIGH); risk override: none
**Owner:** Claude
**Depends on:** PRD-988

## Context

PRD-988 makes `@threenative/core/net` fall back to WebSocket only when `globalThis.WebSocket` exists.
Mystral native has no WebSocket client. `src/debug/debug_server.cpp` is a server for tools, not a game API.
Desktop HTTP uses libcurl (`src/http/`, `CMakeLists.txt` "HTTP client dependencies"). Android uses HttpURLConnection, and iOS uses NSURLSession.

## Solution

- Add a standard `WebSocket` global (binary messages, `bufferedAmount`, `close`) through a runtime-script polyfill. This repeats the WebTransport polyfill pattern.
- Desktop: back it with libcurl's WebSocket API (`CURLOPT_CONNECT_ONLY` + `curl_ws_send`/`curl_ws_recv`). Poll it on the same runtime loop as WebTransport. First confirm that the pinned curl build has `ws`/`wss` enabled.
- Android: pick the backend in phase 2 after a short spike (Java `java.net.http` is not on Android, so OkHttp through JNI or libcurl for Android). Record the choice under Decisions.
- iOS: `NSURLSessionWebSocketTask`. It stays `unverified — deferred by owner`, as in PRD-359.
- core/net needs no change. PRD-988's feature check turns the fallback on.

## Non-Goals

- WebSocket server APIs in the runtime.
- Any change to core/net selection logic.

## Acceptance Criteria

- [ ] AC-1 [local]: A Linux native client with WebTransport disabled joins the Go reference game over WebSocket. — proof: `node scripts/run-networking-proof.mjs` native client forced to `websocket` — Evidence: 2026-12-16, two Linux native clients (subject `alpha` with `transport: "websocket"`, partner `bravo` on `auto`) on `build/tn-linux/mystral`, `--live-clock`, real Go server + issuer, fixture CA via `SSL_CERT_FILE`, endpoint `https://localhost:44433/game`. Every authored assertion passed on both clients (connected throughout, peerObserved, remoteDistance ≥ 1, actionAcks ≥ 1, protocolErrors 0, whole-frame samples and p95); the runner's transport check passed; server: `player=alpha … transport=websocket`, `player=bravo … transport=webtransport`. Native networking segment p50/p95/p99: WebSocket 0.026/0.162/0.245 ms, WebTransport 0.015/0.252/0.390 ms. Runner verdict `failed`: `subject networking CPU p95 2.94ms exceeds 1ms` — unpaired JS/native sample counts add the worst native frame (connect handshake frames 173–174, 2.06 ms; desktop load 20–40) to every JS sample; the WebTransport partner's worst frame (3.49 ms) fails the same gate. Open until that gate can pass (Blocked on). Red control (subject unforced): server logged `player=alpha transport=webtransport`.
- [x] AC-2 [local]: The native `WebSocket` passes the binary send/receive, `bufferedAmount` and close-code surface tests. — proof: native surface test run by `pnpm test` — Evidence: 2026-12-16, `threenative-websocket-surface-test` (headless runtime + installed polyfill + libcurl 8.24.0 against an in-process RFC 6455 loopback server): `websocket surface: 19 checks, failed=[]`, `native websocket surface contract passed` — binary round trip with view offsets, empty binary, text, subprotocol, an 8 MiB send grows `bufferedAmount` synchronously and drains to 0 when echoed, close guards (1001 → InvalidAccessError, 124-byte reason → SyntaxError), client close 4001 "bye" clean, server close 4002 "server bye" clean, TCP drop → 1006 unclean, refused connect → error then close 1006, send while CONNECTING → InvalidStateError. Registered in `verify-native-contracts.mjs`. Red: close code forced to 1000 in `receive()` → `failed=[client-close,server-close]`, exit 1; restored green. `pnpm test` half: `tests/websocket-polyfill.test.mjs` 4 passed (red: drop sends-after-close from `bufferedAmount` → 1 failed).

## Blocked on

- Windows, macOS and physical Android runs — unblocked by the PRD-359 qualification hardware.
- AC-1's runner verdict — `scripts/run-networking-proof.mjs` pairs native `TN_HOST_GAP` samples with JS samples only when their counts match, which a native lane never produces (JS samples cover the 60 s window, host samples every frame), so the fallback adds the run's worst native frame, including the TLS connect frame, to every JS sample. Both native transports exceed 1 ms that way in the same run. Aligning the two needs a JS-visible host frame id, which is PRD-359 row 7metrics, not this PRD. The join itself is proven (AC-1 evidence).

## Decisions

- 2026-12-16 (Claude): desktop polls libcurl on the main thread in the existing networking host-gap segment (`CURLOPT_CONNECT_ONLY = 2` on one multi handle, then `curl_ws_send`/`curl_ws_recv`), like WebTransport. No I/O thread: PRD-359 7stall measured that per-frame socket reads stay inside one frame past a 100 ms stall. The system libcurl 8.24.0 lists `ws` and `wss`; a libcurl without them installs no `WebSocket` global, so core/net keeps its WebTransport-only path there.
- 2026-12-16 (Claude): Android backend after the spike: a small RFC 6455 client in Java (`TnWebSocket.java`) over the platform `SSLSocketFactory` (system trust store, HTTPS hostname verification, the app's cleartext policy), bridged over JNI like `TnHttpStream`. Rejected: OkHttp (adds Kotlin stdlib + okio, megabytes against the player footprint budget, PRD-1001) and libcurl for Android (needs its own TLS build in the NDK pipeline). `java.net.http` is not on Android.
- 2026-12-16 (Claude): the polyfill reports `bufferedAmount` as the native queue (bytes not yet taken by libcurl or the Java writer) plus bytes sent after close, so it grows synchronously on `send()` as in browsers.

## Execution Phases

#### Phase 1: Desktop WebSocket global
**Status:** IN PROGRESS (2026-12-16) — surface green; live join proven, runner CPU gate blocked (see Blocked on)
**Files:** `N/src/websocket/` (new), `N/src/runtime-scripts/websocket-polyfill.js` (new), `N/CMakeLists.txt`, `N/tests/websocket_surface_test.cpp` (new), `N/src/runtime.cpp`, `N/shim-manifest.json`, `G/src/networking-game.ts` + `G/vite.config.ts` (per-client `transport`), `scripts/run-networking-proof.mjs` (client `transport`; native CPU samples read from the decoded host console)
- [x] Desktop surface green. — proof: `threenative-websocket-surface-test` + `tests/websocket-polyfill.test.mjs` — covers AC-2. Evidence: see AC-2.
- [ ] Desktop live proof green. — proof: `node scripts/run-networking-proof.mjs` — covers AC-1. Evidence: join passes, verdict `failed` on the native CPU gate (AC-1, Blocked on). The runner also read native CPU samples from the CLI's JSON-escaped report and threw `malformed TN_HOST_GAP JSON`; it now reads the decoded host console (`run-networking-proof.spec.ts` red → green).

#### Phase 2: Android backend
**Status:** NOT STARTED
**Files:** decided after the spike
- [ ] Android emulator joins over WebSocket. — proof: emulator networking proof (`laptop-offload --android`) — covers the Android row.
