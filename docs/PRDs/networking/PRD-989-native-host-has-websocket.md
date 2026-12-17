# PRD-989 — native games fall back to WebSocket like browser games

**Status:** IN PROGRESS (2026-12-16) — desktop and Android `WebSocket` shipped; AC-2 green; the Android emulator joins over WebSocket; AC-1 joins live but the runner's native CPU gate cannot pass (see Blocked on). iOS stays deferred.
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

- [ ] AC-1 [local]: A Linux native client with WebTransport disabled joins the Go reference game over WebSocket. — proof: `node scripts/run-networking-proof.mjs` native client forced to `websocket` — Evidence: 2026-12-16 (after review round 1, own framing over libcurl), two Linux native clients (subject `alpha` with `transport: "websocket"`, partner `bravo` on `auto`) on `build/tn-linux/mystral`, `--live-clock`, real Go server + issuer, fixture CA via `SSL_CERT_FILE`, endpoint `https://localhost:44433/game`. Both playtest reports pass every authored assertion (connected throughout, peerObserved, remoteDistance ≥ 1, actionAcks ≥ 1, protocolErrors 0, whole-frame samples and p95); the runner's transport check passed; server: `player=alpha … transport=websocket`, `player=bravo … transport=webtransport`. Native networking segment p50/p95/p99/max: WebSocket 0.03/0.18/0.395/15.8 ms, WebTransport 0.017/0.29/0.649/24.1 ms (host load 33–53; both maxima mid-run). Runner verdict `failed`: `subject networking CPU p95 16.04ms exceeds 1ms` — unpaired JS/native sample counts add the worst native frame to every JS sample, and the WebTransport partner fails the same way. Open until that gate can pass (Blocked on). Before the fix, libcurl over `https` offered h2 in ALPN and the Go server refused the upgrade (`'upgrade' token not found in 'Connection' header`); with `CURL_HTTP_VERSION_1_1` a probe opens and closes clean (1000), and without the fixture CA it fails (error, then 1006). Red control (subject unforced): server logged `player=alpha transport=webtransport`. The proof harness starts the WebSocket subject 2 s after the partner, because it joins about 2 s sooner and otherwise leaves first, which fails the partner's final networkPeerObserved.
- [x] AC-2 [local]: The native `WebSocket` passes the binary send/receive, `bufferedAmount` and close-code surface tests. — proof: native surface test run by `pnpm test` — Evidence: 2026-12-16, `threenative-websocket-surface-test` (headless runtime + installed polyfill + libcurl 8.24.0 against an in-process RFC 6455 loopback server): `websocket surface: 21 checks, failed=[]`, `native websocket surface contract passed` — binary round trip with view offsets, empty binary, text, subprotocol, an 8 MiB send grows `bufferedAmount` synchronously and drains to 0 when echoed, close guards (1001 → InvalidAccessError, 124-byte reason → SyntaxError), client close 4001 "bye" clean, server close 4002 "server bye" clean, TCP drop → 1006 unclean, refused connect → error then close 1006, send while CONNECTING → InvalidStateError; a 64-bit frame length with the reserved high bit set → error then 1006 (red without the guard: `failed=[huge-length]`, close 1009); `bufferedAmount` still counts a 10-byte send in the same task (red with the old in-`send()` drain: `failed=[buffered-sync]`). Registered in `verify-native-contracts.mjs`. Red: close code forced to 1000 in `receive()` → `failed=[client-close,server-close]`, exit 1; restored green. `pnpm test` half: `tests/websocket-polyfill.test.mjs` 4 passed (red: drop sends-after-close from `bufferedAmount` → 1 failed).

## Blocked on

- Windows, macOS and physical Android runs — unblocked by the PRD-359 qualification hardware.
- AC-1's runner verdict — `scripts/run-networking-proof.mjs` pairs native `TN_HOST_GAP` samples with JS samples only when their counts match, which a native lane never produces (JS samples cover the 60 s window, host samples every frame), so the fallback adds the run's worst native frame, including the TLS connect frame, to every JS sample. Both native transports exceed 1 ms that way in the same run. Aligning the two needs a JS-visible host frame id, which is PRD-359 row 7metrics, not this PRD. The join itself is proven (AC-1 evidence).

## Decisions

- 2026-12-16 (Claude): desktop polls libcurl on the main thread in the existing networking host-gap segment, like WebTransport. No I/O thread: PRD-359 7stall measured that per-frame socket reads stay inside one frame past a 100 ms stall.
- 2026-12-16 (Claude, review round 1): desktop does its own RFC 6455 upgrade and framing over a libcurl connection (`CURLOPT_CONNECT_ONLY = 1`, `curl_easy_send`/`curl_easy_recv`, `CURL_HTTP_VERSION_1_1` so TLS ALPN offers only http/1.1) instead of libcurl's `curl_ws_*` API. Reason: the libcurl the Linux CI and release builds link has no WebSocket support. Checked in an `ubuntu:24.04` container: `curl 8.5.0 … Protocols: dict file ftp ftps gopher gophers http https imap imaps ldap ldaps mqtt pop3 pop3s rtmp rtsp scp sftp smb smbs smtp smtps telnet tftp` (no `ws`/`wss`). Apple's system libcurl was not checked here. libcurl still owns DNS, TCP, TLS and certificate checks; the framing mirrors the Android client.
- 2026-12-16 (Claude): Android backend after the spike: a small RFC 6455 client in Java (`TnWebSocket.java`) over the platform `SSLSocketFactory` (system trust store, HTTPS hostname verification, the app's cleartext policy), bridged over JNI like `TnHttpStream`. Rejected: OkHttp (adds Kotlin stdlib + okio, megabytes against the player footprint budget, PRD-1001) and libcurl for Android (needs its own TLS build in the NDK pipeline). `java.net.http` is not on Android.
- 2026-12-16 (Claude): the polyfill reports `bufferedAmount` as the native queue (bytes not yet taken by libcurl or the Java writer) plus bytes sent after close, so it grows synchronously on `send()` as in browsers.

## Execution Phases

#### Phase 1: Desktop WebSocket global
**Status:** IN PROGRESS (2026-12-16) — surface green; live join proven, runner CPU gate blocked (see Blocked on)
**Files:** `N/src/websocket/` (new), `N/src/runtime-scripts/websocket-polyfill.js` (new), `N/CMakeLists.txt`, `N/tests/websocket_surface_test.cpp` (new), `N/src/runtime.cpp`, `N/shim-manifest.json`, `G/src/networking-game.ts` + `G/vite.config.ts` (per-client `transport`), `scripts/run-networking-proof.mjs` (client `transport`; native CPU samples read from the decoded host console)
- [x] Desktop surface green. — proof: `threenative-websocket-surface-test` + `tests/websocket-polyfill.test.mjs` — covers AC-2. Evidence: see AC-2.
- [ ] Desktop live proof green. — proof: `node scripts/run-networking-proof.mjs` — covers AC-1. Evidence: join passes, verdict `failed` on the native CPU gate (AC-1, Blocked on). The runner also read native CPU samples from the CLI's JSON-escaped report and threw `malformed TN_HOST_GAP JSON`; it now reads the decoded host console (`run-networking-proof.spec.ts` red → green).

#### Phase 2: Android backend
**Status:** DONE (2026-12-16)
**Files:** `N/android/app/src/main/java/com/mystral/engine/TnWebSocket.java` (new), `MystralActivity.java` (`openWebSocket`/`sendWebSocket`/`closeWebSocket`/`closeAllWebSockets`), `N/src/websocket/websocket.cpp` (Android backend + JNI natives), `N/tests/android-packaging.integration.test.mjs` (compiles the new class), `G/playtests/networking-android.playtest.json` (new: the networking scenario without the frame-time assertion Android cannot observe)
- [x] Android emulator joins over WebSocket. — proof: emulator networking proof — covers the Android row. Evidence: 2026-12-16, local emulator (private AVD `prd989_api35`, android-35 google_apis x86_64, `-gpu swiftshader_indirect`), debug APK built from this checkout (V8, x86_64), `run-networking-proof.mjs` with an Android subject (`alpha`, `transport: "websocket"`) and a Linux native partner (`bravo`, `auto`) against the real Go server + issuer over `adb reverse tcp:44433`/`tcp:48443`, endpoint `wss://localhost:44433/game`. TLS runs with real verification: the fixture CA was added to the emulator's system store (conscrypt APEX bind mount), no trust override in the app. Server: `player=alpha … transport=websocket` held 106 s until the forced app stop (`close 1006 … unexpected EOF`), `player=bravo … transport=webtransport`. Partner report pass, every assertion green: networkConnected throughout, networkPeerObserved, networkRemoteDistance ≥ 1 (alpha's gameplay relayed), networkActionAcks ≥ 1, networkProtocolErrors 0, frame samples and p95. Android `TN_NETWORK_METRICS`: 144 applied server states in the first 3.6 s (inbound), 0 dropped, clock-probe RTT p50 595 ms (6 probes), no error lines in logcat. Rerun after review round 1 (fixed `TnWebSocket.java`, its dex checked for the new frame guard): partner report pass, every assertion green, server `player=alpha … transport=websocket` alive past the partner's end. A bridged run (Android playtest driver) also showed alpha connect, observe the peer and accumulate remote distance 1.9 on the device. ⚠️ Limits: the Android playtest lane advances one counted tick per adb round trip, so the game sent a heartbeat about every 10 s of wall time and the server's 2 s idle rule ended the session; the passing run therefore ran the APK on its own wall clock (`THREENATIVE_PLAYTEST_BRIDGE=disabled`) and judged it from the server log and the partner. The runner verdict is `failed` because the bridge-less subject emits no playtest report. The V8 payload was copied from the main checkout without its build receipt (`-x verifyV8Dependency`, not the recipe-6 16 KB build), as in PRD-979. No red control ran on Android. Java client off-device: open, 5 binary echoes with `drained` callbacks, clean 1000 close against a `ws` echo server.
