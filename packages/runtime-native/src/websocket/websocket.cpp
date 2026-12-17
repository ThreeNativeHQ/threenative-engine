/**
 * WebSocket API (native client). See mystral/websocket/websocket.h.
 *
 * Desktop backend: libcurl WebSocket. Each socket is one easy handle with
 * CURLOPT_CONNECT_ONLY = 2 on a shared multi handle, so DNS, TCP, TLS and the
 * HTTP upgrade run without blocking the game thread. libcurl requires a
 * connect-only handle to stay on the multi handle while curl_ws_send and
 * curl_ws_recv use it, so a handle leaves only when its socket finishes.
 */

#include "mystral/websocket/websocket.h"

#if !defined(MYSTRAL_HTTP_FOUNDATION) && !defined(MYSTRAL_HTTP_ANDROID)

#include "mystral/js/engine.h"
#include "runtime_scripts.h"

#include <curl/curl.h>

#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace mystral {
namespace websocket {
namespace {

using Clock = std::chrono::steady_clock;

// RFC 6455 close codes the client reports itself.
constexpr int kCloseNoStatus = 1005;
constexpr int kCloseAbnormal = 1006;
constexpr int kCloseTooBig = 1009;
// A peer that never answers our close frame is dropped after this long, as browsers do.
constexpr auto kCloseHandshakeTimeout = std::chrono::seconds(3);
// One received message may not grow past this; the socket closes with 1009 instead.
constexpr size_t kMaxMessageBytes = 16u * 1024u * 1024u;
// Bounded receive work per socket per frame, so a flood cannot stall a frame.
constexpr int kRecvCallsPerTick = 512;

enum class EventType { Open, Message, Error, Close };

struct Event {
    uint32_t id;
    EventType type;
    std::vector<uint8_t> data;
    bool flag = false;  // Message: is text. Close: was clean.
    int code = 0;
    std::string text;   // Open: protocol. Error: message. Close: reason.
};

struct Outbound {
    std::vector<uint8_t> bytes;
    unsigned flags;
    size_t offset = 0;
};

struct Socket {
    CURL* easy = nullptr;
    curl_slist* headers = nullptr;
    bool open = false;
    bool closeQueued = false;     // our close frame is queued or sent; sends are refused
    bool done = false;
    Clock::time_point closeDeadline{};
    std::deque<Outbound> out;
    size_t queuedPayloadBytes = 0;  // bufferedAmount: data bytes not yet taken by libcurl
    std::vector<uint8_t> message;
    bool messageText = false;
    std::vector<uint8_t> closePayload;
    std::string requested;  // the client's protocol list, ", "-joined
    std::string protocol;  // the server's Sec-WebSocket-Protocol, captured during the upgrade

    ~Socket() {
        if (headers) curl_slist_free_all(headers);
    }
};

CURLM* g_multi = nullptr;
std::map<uint32_t, std::unique_ptr<Socket>> g_sockets;
std::deque<Event> g_events;
uint32_t g_nextId = 1;
bool g_curlHasWs = false;

js::Engine* g_engine = nullptr;
js::JSValueHandle g_dispatch{};
bool g_hasDispatch = false;

bool curlSupportsWebSocket() {
    const curl_version_info_data* info = curl_version_info(CURLVERSION_NOW);
    if (!info || !info->protocols) return false;
    bool ws = false, wss = false;
    for (const char* const* p = info->protocols; *p; ++p) {
        if (std::strcmp(*p, "ws") == 0) ws = true;
        if (std::strcmp(*p, "wss") == 0) wss = true;
    }
    return ws && wss;
}

void finish(uint32_t id, Socket& s, int code, const std::string& reason, bool clean) {
    if (s.done) return;
    s.done = true;
    g_events.push_back({id, EventType::Close, {}, clean, code, reason});
}

void fail(uint32_t id, Socket& s, const std::string& message) {
    if (s.done) return;
    g_events.push_back({id, EventType::Error, {}, false, 0, message});
    finish(id, s, kCloseAbnormal, "", false);
}

void queueClose(Socket& s, int code, const std::string& reason) {
    Outbound frame{{}, CURLWS_CLOSE};
    if (code != 0) {
        frame.bytes.push_back(static_cast<uint8_t>((code >> 8) & 0xff));
        frame.bytes.push_back(static_cast<uint8_t>(code & 0xff));
        frame.bytes.insert(frame.bytes.end(), reason.begin(), reason.end());
    }
    s.out.push_back(std::move(frame));
    s.closeQueued = true;
    s.closeDeadline = Clock::now() + kCloseHandshakeTimeout;
}

// Hands queued frames to libcurl until it would block. A partial send continues
// the same frame on the next call, as curl_ws_send documents.
void pump(uint32_t id, Socket& s) {
    while (s.open && !s.done && !s.out.empty()) {
        Outbound& o = s.out.front();
        size_t sent = 0;
        const CURLcode rc = curl_ws_send(s.easy, o.bytes.data() + o.offset,
                                         o.bytes.size() - o.offset, &sent, 0, o.flags);
        if (rc == CURLE_AGAIN) return;
        if (rc != CURLE_OK) {
            fail(id, s, std::string("WebSocket send failed: ") + curl_easy_strerror(rc));
            return;
        }
        o.offset += sent;
        if (!(o.flags & CURLWS_CLOSE)) s.queuedPayloadBytes -= sent;
        if (o.offset < o.bytes.size()) {
            if (sent == 0) return;
            continue;
        }
        s.out.pop_front();
    }
}

void receive(uint32_t id, Socket& s) {
    uint8_t buffer[64 * 1024];
    for (int call = 0; call < kRecvCallsPerTick && s.open && !s.done; ++call) {
        size_t n = 0;
        const curl_ws_frame* meta = nullptr;
        const CURLcode rc = curl_ws_recv(s.easy, buffer, sizeof(buffer), &n, &meta);
        if (rc == CURLE_AGAIN) return;
        if (rc != CURLE_OK || !meta) {
            // The peer dropped TCP without a close frame (or TLS failed mid-stream).
            if (rc == CURLE_GOT_NOTHING) finish(id, s, kCloseAbnormal, "", false);
            else fail(id, s, std::string("WebSocket receive failed: ") + curl_easy_strerror(rc));
            return;
        }
        const bool last = meta->bytesleft == 0 && !(meta->flags & CURLWS_CONT);
        if (meta->flags & CURLWS_CLOSE) {
            s.closePayload.insert(s.closePayload.end(), buffer, buffer + n);
            if (meta->bytesleft != 0) continue;
            int code = kCloseNoStatus;
            std::string reason;
            if (s.closePayload.size() >= 2) {
                code = (s.closePayload[0] << 8) | s.closePayload[1];
                reason.assign(s.closePayload.begin() + 2, s.closePayload.end());
            }
            // Answer the peer's close (RFC 6455 5.5.1) unless ours already went out.
            if (!s.closeQueued) {
                queueClose(s, code == kCloseNoStatus ? 0 : code, "");
                pump(id, s);
            }
            finish(id, s, code, reason, true);
            return;
        }
        if (meta->flags & (CURLWS_PING | CURLWS_PONG)) continue;  // libcurl answers pings
        if (meta->flags & (CURLWS_TEXT | CURLWS_BINARY)) {
            if (meta->offset == 0 && s.message.empty()) s.messageText = (meta->flags & CURLWS_TEXT) != 0;
        }
        if (s.message.size() + n > kMaxMessageBytes) {
            queueClose(s, kCloseTooBig, "message too big");
            pump(id, s);
            finish(id, s, kCloseTooBig, "message too big", false);
            return;
        }
        s.message.insert(s.message.end(), buffer, buffer + n);
        if (last) {
            g_events.push_back({id, EventType::Message, std::move(s.message), s.messageText, 0, {}});
            s.message.clear();
        }
    }
}

// Captures the upgrade response's Sec-WebSocket-Protocol (header names are case-insensitive).
size_t onHeader(char* data, size_t size, size_t count, void* user) {
    const size_t n = size * count;
    static constexpr char kName[] = "sec-websocket-protocol:";
    constexpr size_t kLen = sizeof(kName) - 1;
    if (n > kLen) {
        bool match = true;
        for (size_t i = 0; i < kLen && match; ++i)
            match = static_cast<char>(std::tolower(static_cast<unsigned char>(data[i]))) == kName[i];
        if (match) {
            std::string value(data + kLen, n - kLen);
            const size_t first = value.find_first_not_of(" \t");
            const size_t last = value.find_last_not_of(" \t\r\n");
            static_cast<Socket*>(user)->protocol =
                first == std::string::npos ? "" : value.substr(first, last - first + 1);
        }
    }
    return n;
}

uint32_t connectSocket(const std::string& url, const std::string& protocols) {
    if (!g_curlHasWs) return 0;
    if (url.rfind("ws://", 0) != 0 && url.rfind("wss://", 0) != 0) return 0;
    if (!g_multi) g_multi = curl_multi_init();
    if (!g_multi) return 0;
    auto s = std::make_unique<Socket>();
    s->easy = curl_easy_init();
    if (!s->easy) return 0;
    curl_easy_setopt(s->easy, CURLOPT_URL, url.c_str());
    curl_easy_setopt(s->easy, CURLOPT_CONNECT_ONLY, 2L);
    curl_easy_setopt(s->easy, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(s->easy, CURLOPT_CONNECTTIMEOUT_MS, 30000L);
    curl_easy_setopt(s->easy, CURLOPT_SSL_VERIFYPEER, 1L);
    curl_easy_setopt(s->easy, CURLOPT_SSL_VERIFYHOST, 2L);
    // The same process-local trust anchor the HTTP client and WebTransport honor.
    if (const char* trust = std::getenv("SSL_CERT_FILE"); trust && *trust)
        curl_easy_setopt(s->easy, CURLOPT_CAINFO, trust);
    curl_easy_setopt(s->easy, CURLOPT_HEADERFUNCTION, onHeader);
    curl_easy_setopt(s->easy, CURLOPT_HEADERDATA, s.get());
    s->requested = protocols;
    if (!protocols.empty()) {
        s->headers = curl_slist_append(nullptr, ("Sec-WebSocket-Protocol: " + protocols).c_str());
        curl_easy_setopt(s->easy, CURLOPT_HTTPHEADER, s->headers);
    }
    const uint32_t id = g_nextId++;
    if (curl_multi_add_handle(g_multi, s->easy) != CURLM_OK) {
        curl_easy_cleanup(s->easy);
        return 0;
    }
    curl_easy_setopt(s->easy, CURLOPT_PRIVATE, reinterpret_cast<void*>(static_cast<uintptr_t>(id)));
    g_sockets.emplace(id, std::move(s));
    return id;
}

int sendMessage(uint32_t id, const uint8_t* data, size_t length, bool text) {
    auto it = g_sockets.find(id);
    if (it == g_sockets.end()) return -1;
    Socket& s = *it->second;
    if (!s.open || s.done || s.closeQueued) return -1;
    s.out.push_back({std::vector<uint8_t>(data, data + length), static_cast<unsigned>(text ? CURLWS_TEXT : CURLWS_BINARY)});
    s.queuedPayloadBytes += length;
    pump(id, s);
    return 0;
}

void closeSocket(uint32_t id, int code, const std::string& reason) {
    auto it = g_sockets.find(id);
    if (it == g_sockets.end()) return;
    Socket& s = *it->second;
    if (s.done || s.closeQueued) return;
    if (!s.open) {
        // close() while CONNECTING fails the connection (WHATWG WebSocket close step 2).
        fail(id, s, "WebSocket is closed before the connection is established.");
        return;
    }
    queueClose(s, code, reason);
    pump(id, s);
}

void releaseSocket(Socket& s) {
    if (!s.easy) return;
    if (g_multi) curl_multi_remove_handle(g_multi, s.easy);
    curl_easy_cleanup(s.easy);
    s.easy = nullptr;
}

void dispatch(const Event& e) {
    if (!g_engine || !g_hasDispatch) return;
    std::vector<js::JSValueHandle> args;
    args.push_back(g_engine->newNumber(e.id));
    switch (e.type) {
        case EventType::Open:
            args.push_back(g_engine->newString("open"));
            args.push_back(g_engine->newString(e.text.c_str()));
            break;
        case EventType::Message:
            args.push_back(g_engine->newString("message"));
            args.push_back(g_engine->createUint8Array(e.data.data(), e.data.size()));
            args.push_back(g_engine->newBoolean(e.flag));
            break;
        case EventType::Error:
            args.push_back(g_engine->newString("error"));
            args.push_back(g_engine->newString(e.text.c_str()));
            break;
        case EventType::Close:
            args.push_back(g_engine->newString("close"));
            args.push_back(g_engine->newNumber(e.code));
            args.push_back(g_engine->newString(e.text.c_str()));
            args.push_back(g_engine->newBoolean(e.flag));
            break;
    }
    js::JSValueGuard receiver(*g_engine, g_engine->newUndefined());
    js::JSValueGuard result(*g_engine, g_engine->call(g_dispatch, receiver.get(), args));
    for (auto argument : args) g_engine->freeHandle(argument);
    if (g_engine->hasException())
        std::cerr << "[WebSocket] dispatch threw: " << g_engine->getException() << std::endl;
}

}  // namespace

void processEvents() {
    if (g_multi && !g_sockets.empty()) {
        int running = 0;
        curl_multi_perform(g_multi, &running);
        int left = 0;
        while (CURLMsg* msg = curl_multi_info_read(g_multi, &left)) {
            if (msg->msg != CURLMSG_DONE) continue;
            void* priv = nullptr;
            curl_easy_getinfo(msg->easy_handle, CURLINFO_PRIVATE, &priv);
            const auto id = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(priv));
            auto it = g_sockets.find(id);
            if (it == g_sockets.end() || it->second->open || it->second->done) continue;
            Socket& s = *it->second;
            if (msg->data.result != CURLE_OK) {
                fail(id, s, std::string("WebSocket connection failed: ") +
                                curl_easy_strerror(msg->data.result));
                continue;
            }
            // A server may pick only a protocol the client offered (RFC 6455 4.1, step 6).
            if (!s.protocol.empty() &&
                (", " + s.requested + ",").find(", " + s.protocol + ",") == std::string::npos) {
                fail(id, s, "WebSocket server selected an unrequested subprotocol: " + s.protocol);
                continue;
            }
            s.open = true;
            g_events.push_back({id, EventType::Open, {}, false, 0, s.protocol});
        }
    }
    const auto now = Clock::now();
    for (auto& [id, sp] : g_sockets) {
        Socket& s = *sp;
        if (s.done) continue;
        pump(id, s);
        receive(id, s);
        if (!s.done && s.closeQueued && now >= s.closeDeadline)
            finish(id, s, kCloseAbnormal, "", false);
    }
    // Release finished handles before JS runs, so a close listener sees no active session.
    for (auto it = g_sockets.begin(); it != g_sockets.end();) {
        if (it->second->done) {
            releaseSocket(*it->second);
            it = g_sockets.erase(it);
        } else {
            ++it;
        }
    }
    // Dispatch after the backend pass: listeners may send or close re-entrantly.
    std::deque<Event> events;
    events.swap(g_events);
    for (const Event& e : events) dispatch(e);
}

bool hasActiveSessions() { return !g_sockets.empty(); }

void shutdown() {
    for (auto& [id, sp] : g_sockets) releaseSocket(*sp);
    g_sockets.clear();
    g_events.clear();
    if (g_multi) {
        curl_multi_cleanup(g_multi);
        g_multi = nullptr;
    }
    if (g_hasDispatch && g_engine) {
        g_engine->freeHandle(g_dispatch);
        g_hasDispatch = false;
    }
}

bool initBindings(js::Engine* engine) {
    g_engine = engine;
    g_curlHasWs = curlSupportsWebSocket();
    if (!g_curlHasWs) {
        // No backend: install no global, so core/net keeps its WebTransport-only path.
        std::cout << "[WebSocket] libcurl has no ws/wss support; WebSocket not installed" << std::endl;
        return true;
    }

    engine->setGlobalProperty("__wsConnect",
        engine->newFunction("__wsConnect", [](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.empty()) return g_engine->newNumber(0);
            const std::string protocols = args.size() >= 2 ? g_engine->toString(args[1]) : "";
            return g_engine->newNumber(connectSocket(g_engine->toString(args[0]), protocols));
        }));

    engine->setGlobalProperty("__wsSend",
        engine->newFunction("__wsSend", [](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() < 3) return g_engine->newNumber(-1);
            size_t length = 0;
            auto* bytes = static_cast<const uint8_t*>(g_engine->getArrayBufferData(args[1], &length));
            if (length > 0 && !bytes) return g_engine->newNumber(-1);
            return g_engine->newNumber(sendMessage(static_cast<uint32_t>(g_engine->toNumber(args[0])),
                                                   bytes, length, g_engine->toBoolean(args[2])));
        }));

    engine->setGlobalProperty("__wsBufferedAmount",
        engine->newFunction("__wsBufferedAmount", [](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.empty()) return g_engine->newNumber(0);
            auto it = g_sockets.find(static_cast<uint32_t>(g_engine->toNumber(args[0])));
            return g_engine->newNumber(
                it == g_sockets.end() ? 0.0 : static_cast<double>(it->second->queuedPayloadBytes));
        }));

    engine->setGlobalProperty("__wsClose",
        engine->newFunction("__wsClose", [](void*, const std::vector<js::JSValueHandle>& args) {
            if (!args.empty()) {
                const int code = args.size() >= 2 ? static_cast<int>(g_engine->toNumber(args[1])) : 0;
                const std::string reason = args.size() >= 3 ? g_engine->toString(args[2]) : "";
                closeSocket(static_cast<uint32_t>(g_engine->toNumber(args[0])), code, reason);
            }
            return g_engine->newUndefined();
        }));

    const auto script = runtime_scripts::require(runtime_scripts::Script::websocket_polyfill);
    if (!engine->eval(std::string(script.data, script.size).c_str(), "websocket-polyfill.js")) {
        std::cerr << "[WebSocket] polyfill eval failed: " << engine->getException() << std::endl;
        return false;
    }
    g_dispatch = engine->getGlobalProperty("__wsDispatch");
    if (!engine->isFunction(g_dispatch)) {
        std::cerr << "[WebSocket] __wsDispatch not defined by polyfill" << std::endl;
        return false;
    }
    engine->freezeHandle(g_dispatch);
    g_hasDispatch = true;
    return true;
}

}  // namespace websocket
}  // namespace mystral

#else  // mobile: no backend yet

namespace mystral {
namespace websocket {

bool initBindings(js::Engine*) { return true; }
void processEvents() {}
bool hasActiveSessions() { return false; }
void shutdown() {}

}  // namespace websocket
}  // namespace mystral

#endif
