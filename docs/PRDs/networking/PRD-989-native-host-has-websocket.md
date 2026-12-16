# PRD-989 — native games fall back to WebSocket like browser games

**Status:** NOT STARTED
**Priority:** P2 — No AC is done yet. A native player on a UDP-blocked network still cannot connect after PRD-988.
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

- [ ] AC-1 [local]: A Linux native client with WebTransport disabled joins the Go reference game over WebSocket. — proof: `node scripts/run-networking-proof.mjs` native client forced to `websocket` — Evidence: pending.
- [ ] AC-2 [local]: The native `WebSocket` passes the binary send/receive, `bufferedAmount` and close-code surface tests. — proof: native surface test run by `pnpm test` — Evidence: pending.

## Blocked on

- Windows, macOS and physical Android runs — unblocked by the PRD-359 qualification hardware.

## Execution Phases

#### Phase 1: Desktop WebSocket global
**Status:** NOT STARTED
**Files:** `N/src/websocket/` (new), `N/src/runtime-scripts/websocket-polyfill.js` (new), `N/CMakeLists.txt`, `N/tests/websocket_surface_test.cpp` (new)
- [ ] Desktop surface and live proof green. — proof: native surface test + `node scripts/run-networking-proof.mjs` — covers AC-1, AC-2.

#### Phase 2: Android backend
**Status:** NOT STARTED
**Files:** decided after the spike
- [ ] Android emulator joins over WebSocket. — proof: emulator networking proof (`laptop-offload --android`) — covers the Android row.
