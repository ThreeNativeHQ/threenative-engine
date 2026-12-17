/**
 * WebSocket API (native client)
 *
 * Backs the WHATWG `WebSocket` global (runtime script `websocket-polyfill.js`) so
 * `@threenative/core/net` can fall back from WebTransport on UDP-blocked networks.
 * Desktop uses libcurl's WebSocket API (CURLOPT_CONNECT_ONLY = 2 on a multi handle,
 * then curl_ws_send / curl_ws_recv), polled once per frame on the main thread
 * beside WebTransport. A platform without a backend installs no `WebSocket`
 * global, so core/net keeps its WebTransport-only behavior there.
 */

#pragma once

namespace mystral {
namespace js {
class Engine;
}

namespace websocket {

/** Register the `__ws*` bridge and evaluate the polyfill. True on success or when no backend exists. */
bool initBindings(js::Engine* engine);

/** Drive connects, sends and receives for every socket and dispatch JS events (main thread). */
void processEvents();

/** True while any socket is connecting, open or closing. Keeps the headless loop alive. */
bool hasActiveSessions();

/** Close every socket without dispatching events and release the backend. Idempotent. */
void shutdown();

}  // namespace websocket
}  // namespace mystral
