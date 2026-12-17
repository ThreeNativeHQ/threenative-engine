/**
 * WebSocket API (native client). See mystral/websocket/websocket.h.
 *
 * The `__ws*` bridge, the event queue and JS dispatch are shared. A backend owns
 * the sockets and feeds that queue; processEvents dispatches it on the main thread.
 *
 * Android backend: `TnWebSocket.java` (RFC 6455 over the platform's TLS), reached
 * over JNI; its threads report through a locked queue drained here (PRD-989 phase 2).
 *
 * Desktop backend: RFC 6455 framing over a libcurl connection. Each socket is
 * one easy handle with CURLOPT_CONNECT_ONLY = 1 on a shared multi handle, so
 * DNS, TCP and TLS (certificate and host checks included) run without blocking
 * the game thread; the HTTP upgrade and the frames then go through
 * curl_easy_send and curl_easy_recv. libcurl's own ws API is not used: the
 * libcurl the Linux and macOS builds link (Ubuntu 24.04 8.5.0, Apple 8.7.1) is
 * built without it.
 */

#include "mystral/websocket/websocket.h"

#if !defined(MYSTRAL_HTTP_FOUNDATION)

#include "mystral/js/engine.h"
#include "runtime_scripts.h"

#if defined(MYSTRAL_HTTP_ANDROID)
#include <SDL3/SDL_system.h>
#include <jni.h>

#include <functional>
#include <mutex>
#else
// <curl/curl.h> pulls in <windows.h> on Windows, whose min/max macros break std::min.
#if defined(_WIN32) && !defined(NOMINMAX)
#define NOMINMAX
#endif
#include <curl/curl.h>
#endif

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <iostream>
#include <map>
#include <memory>
#include <random>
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

enum class EventType { Open, Message, Error, Close };

struct Event {
    uint32_t id;
    EventType type;
    std::vector<uint8_t> data;
    bool flag = false;  // Message: is text. Close: was clean.
    int code = 0;
    std::string text;   // Open: protocol. Error: message. Close: reason.
};

std::deque<Event> g_events;  // main thread only
uint32_t g_nextId = 1;

js::Engine* g_engine = nullptr;
js::JSValueHandle g_dispatch{};
bool g_hasDispatch = false;

#if !defined(MYSTRAL_HTTP_ANDROID)
// ---------------------------------------------------------------------------
// Desktop backend: RFC 6455 over a libcurl connection
// ---------------------------------------------------------------------------

// Bounded receive work per socket per frame, so a flood cannot stall a frame.
constexpr int kRecvCallsPerTick = 64;
constexpr size_t kRecvChunkBytes = 64u * 1024u;
constexpr size_t kMaxHandshakeBytes = 16u * 1024u;
// The HTTP upgrade must finish this long after TCP and TLS are up.
constexpr auto kUpgradeTimeout = std::chrono::seconds(30);
constexpr char kAcceptGuid[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

enum class Phase { Connecting, Upgrading, Open };

struct Outbound {
    std::vector<uint8_t> bytes;  // a whole frame, or the raw upgrade request
    size_t payload = 0;          // bytes of it counted in bufferedAmount
    size_t offset = 0;
};

struct Socket {
    CURL* easy = nullptr;
    Phase phase = Phase::Connecting;
    bool closeQueued = false;  // our close frame is queued or sent; sends are refused
    bool done = false;
    Clock::time_point deadline{};  // upgrade deadline, then close-handshake deadline
    std::deque<Outbound> out;
    size_t queuedPayloadBytes = 0;   // bufferedAmount
    size_t drainedPayloadBytes = 0;  // sent since the last poll; bufferedAmount drops only between tasks
    std::vector<uint8_t> in;  // received bytes not yet parsed
    std::vector<uint8_t> message;
    int messageOpcode = 0;    // opcode of the message being reassembled, 0 = none
    std::string key, requested, protocol, hostHeader, target;
};

CURLM* g_multi = nullptr;
std::map<uint32_t, std::unique_ptr<Socket>> g_sockets;

std::array<uint8_t, 20> sha1(const std::string& text) {
    uint32_t h[5] = {0x67452301u, 0xEFCDAB89u, 0x98BADCFEu, 0x10325476u, 0xC3D2E1F0u};
    std::vector<uint8_t> m(text.begin(), text.end());
    const uint64_t bits = static_cast<uint64_t>(m.size()) * 8u;
    m.push_back(0x80);
    while (m.size() % 64 != 56) m.push_back(0);
    for (int i = 7; i >= 0; --i) m.push_back(static_cast<uint8_t>(bits >> (i * 8)));
    const auto rol = [](uint32_t v, int n) { return (v << n) | (v >> (32 - n)); };
    for (size_t c = 0; c < m.size(); c += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; ++i)
            w[i] = (uint32_t{m[c + 4 * i]} << 24) | (uint32_t{m[c + 4 * i + 1]} << 16) |
                   (uint32_t{m[c + 4 * i + 2]} << 8) | m[c + 4 * i + 3];
        for (int i = 16; i < 80; ++i) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        uint32_t a = h[0], b = h[1], cc = h[2], d = h[3], e = h[4];
        for (int i = 0; i < 80; ++i) {
            uint32_t f, k;
            if (i < 20) { f = (b & cc) | (~b & d); k = 0x5A827999u; }
            else if (i < 40) { f = b ^ cc ^ d; k = 0x6ED9EBA1u; }
            else if (i < 60) { f = (b & cc) | (b & d) | (cc & d); k = 0x8F1BBCDCu; }
            else { f = b ^ cc ^ d; k = 0xCA62C1D6u; }
            const uint32_t t = rol(a, 5) + f + e + k + w[i];
            e = d; d = cc; cc = rol(b, 30); b = a; a = t;
        }
        h[0] += a; h[1] += b; h[2] += cc; h[3] += d; h[4] += e;
    }
    std::array<uint8_t, 20> digest{};
    for (int i = 0; i < 20; ++i) digest[i] = static_cast<uint8_t>(h[i / 4] >> (24 - 8 * (i % 4)));
    return digest;
}

std::string base64(const uint8_t* data, size_t length) {
    static constexpr char kTable[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string text;
    for (size_t i = 0; i < length; i += 3) {
        const uint32_t n = (uint32_t{data[i]} << 16) | (i + 1 < length ? uint32_t{data[i + 1]} << 8 : 0u) |
                           (i + 2 < length ? uint32_t{data[i + 2]} : 0u);
        text += kTable[(n >> 18) & 63];
        text += kTable[(n >> 12) & 63];
        text += i + 1 < length ? kTable[(n >> 6) & 63] : '=';
        text += i + 2 < length ? kTable[n & 63] : '=';
    }
    return text;
}

void randomBytes(uint8_t* out, size_t length) {
    static std::random_device device;  // the OS entropy source: masking keys must be unpredictable
    for (size_t i = 0; i < length; i += 4) {
        const uint32_t value = device();
        for (size_t j = 0; j < 4 && i + j < length; ++j) out[i + j] = static_cast<uint8_t>(value >> (8 * j));
    }
}

std::string lower(std::string text) {
    for (char& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return text;
}

std::string trim(const std::string& text) {
    const size_t first = text.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return {};
    return text.substr(first, text.find_last_not_of(" \t\r\n") - first + 1);
}

// A client frame: FIN set, masked (RFC 6455 5.3).
std::vector<uint8_t> encodeFrame(int opcode, const uint8_t* data, size_t length) {
    std::vector<uint8_t> frame;
    frame.reserve(length + 14);
    frame.push_back(static_cast<uint8_t>(0x80 | opcode));
    if (length < 126) {
        frame.push_back(static_cast<uint8_t>(0x80 | length));
    } else if (length < 65536) {
        frame.push_back(0x80 | 126);
        frame.push_back(static_cast<uint8_t>(length >> 8));
        frame.push_back(static_cast<uint8_t>(length));
    } else {
        frame.push_back(0x80 | 127);
        for (int shift = 56; shift >= 0; shift -= 8)
            frame.push_back(static_cast<uint8_t>(static_cast<uint64_t>(length) >> shift));
    }
    uint8_t mask[4];
    randomBytes(mask, 4);
    frame.insert(frame.end(), mask, mask + 4);
    for (size_t i = 0; i < length; ++i) frame.push_back(static_cast<uint8_t>(data[i] ^ mask[i & 3]));
    return frame;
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
    std::vector<uint8_t> payload;
    if (code != 0) {
        payload.push_back(static_cast<uint8_t>((code >> 8) & 0xff));
        payload.push_back(static_cast<uint8_t>(code & 0xff));
        payload.insert(payload.end(), reason.begin(), reason.end());
    }
    s.out.push_back({encodeFrame(0x8, payload.data(), payload.size())});
    s.closeQueued = true;
    s.deadline = Clock::now() + kCloseHandshakeTimeout;
}

// Hands queued bytes to libcurl until it would block; a partial send resumes next call.
void pump(uint32_t id, Socket& s) {
    while (s.phase != Phase::Connecting && !s.done && !s.out.empty()) {
        Outbound& o = s.out.front();
        size_t sent = 0;
        const CURLcode rc = curl_easy_send(s.easy, o.bytes.data() + o.offset, o.bytes.size() - o.offset, &sent);
        if (rc == CURLE_AGAIN) return;
        if (rc != CURLE_OK) {
            fail(id, s, std::string("WebSocket send failed: ") + curl_easy_strerror(rc));
            return;
        }
        o.offset += sent;
        if (o.offset < o.bytes.size()) {
            if (sent == 0) return;
            continue;
        }
        s.drainedPayloadBytes += o.payload;
        s.out.pop_front();
    }
}

// Fails the connection after a framing error (RFC 6455 7.1.7), telling the peer why first.
void protocolError(uint32_t id, Socket& s, const std::string& message) {
    if (!s.closeQueued) queueClose(s, 1002, "protocol error");
    pump(id, s);
    fail(id, s, "WebSocket protocol error: " + message);
}

// Validates the 101 response once its head is complete. Returns false while bytes are missing.
bool parseUpgrade(uint32_t id, Socket& s) {
    static constexpr char kEnd[] = "\r\n\r\n";
    const auto end = std::search(s.in.begin(), s.in.end(), kEnd, kEnd + 4);
    if (end == s.in.end()) {
        if (s.in.size() > kMaxHandshakeBytes) fail(id, s, "WebSocket handshake response is too large");
        return false;
    }
    const std::string head(s.in.begin(), end);
    s.in.erase(s.in.begin(), end + 4);
    size_t lineEnd = head.find("\r\n");
    const std::string status = head.substr(0, lineEnd);
    if (status.rfind("HTTP/1.1 101", 0) != 0) {
        fail(id, s, "WebSocket upgrade refused: " + status);
        return false;
    }
    std::string accept;
    while (lineEnd != std::string::npos) {
        const size_t start = lineEnd + 2;
        lineEnd = head.find("\r\n", start);
        const std::string line = head.substr(start, lineEnd == std::string::npos ? std::string::npos : lineEnd - start);
        const size_t colon = line.find(':');
        if (colon == std::string::npos || colon == 0) continue;
        const std::string name = lower(trim(line.substr(0, colon)));
        if (name == "sec-websocket-accept") accept = trim(line.substr(colon + 1));
        if (name == "sec-websocket-protocol") s.protocol = trim(line.substr(colon + 1));
    }
    const auto digest = sha1(s.key + kAcceptGuid);
    if (accept != base64(digest.data(), digest.size())) {
        fail(id, s, "WebSocket server sent a wrong Sec-WebSocket-Accept");
        return false;
    }
    // A server may pick only a protocol the client offered (RFC 6455 4.1, step 6).
    if (!s.protocol.empty() && (", " + s.requested + ",").find(", " + s.protocol + ",") == std::string::npos) {
        fail(id, s, "WebSocket server selected an unrequested subprotocol: " + s.protocol);
        return false;
    }
    s.phase = Phase::Open;
    g_events.push_back({id, EventType::Open, {}, false, 0, s.protocol});
    return true;
}

// Consumes every complete frame in the receive buffer.
void parseFrames(uint32_t id, Socket& s) {
    size_t at = 0;
    while (!s.done && s.in.size() - at >= 2) {
        const uint8_t* p = s.in.data() + at;
        const size_t available = s.in.size() - at;
        const bool fin = (p[0] & 0x80) != 0;
        const int opcode = p[0] & 0x0f;
        if ((p[0] & 0x70) != 0) return protocolError(id, s, "reserved bits set without an extension");
        if ((p[1] & 0x80) != 0) return protocolError(id, s, "server frames must not be masked");
        uint64_t length = p[1] & 0x7f;
        size_t header = 2;
        if (length == 126) {
            if (available < 4) break;
            length = (uint64_t{p[2]} << 8) | p[3];
            header = 4;
        } else if (length == 127) {
            if (available < 10) break;
            length = 0;
            for (int i = 0; i < 8; ++i) length = (length << 8) | p[2 + i];
            header = 10;
            // The most significant bit must be 0 (RFC 6455 5.2).
            if (length >> 63) return protocolError(id, s, "frame length has the reserved high bit set");
        }
        if (opcode >= 0x8 && (!fin || length > 125)) return protocolError(id, s, "fragmented or oversized control frame");
        if (length > kMaxMessageBytes || s.message.size() + length > kMaxMessageBytes) {
            queueClose(s, kCloseTooBig, "message too big");
            pump(id, s);
            finish(id, s, kCloseTooBig, "message too big", false);
            return;
        }
        if (available - header < length) break;  // wait for the rest of the frame
        const uint8_t* payload = p + header;
        const auto n = static_cast<size_t>(length);
        at += header + n;
        if (opcode == 0x8) {
            if (n == 1) return protocolError(id, s, "close frame with a one-byte payload");
            const int code = n >= 2 ? (payload[0] << 8) | payload[1] : kCloseNoStatus;
            const std::string reason = n > 2 ? std::string(payload + 2, payload + n) : "";
            // Answer the peer's close (RFC 6455 5.5.1) unless ours already went out.
            if (!s.closeQueued) {
                queueClose(s, code == kCloseNoStatus ? 0 : code, "");
                pump(id, s);
            }
            finish(id, s, code, reason, true);
            return;
        }
        if (opcode == 0x9) {
            if (!s.closeQueued) s.out.push_back({encodeFrame(0xA, payload, n)});
            continue;
        }
        if (opcode == 0xA) continue;
        if (opcode == 0x1 || opcode == 0x2) {
            if (s.messageOpcode != 0) return protocolError(id, s, "new message before the previous one finished");
            s.messageOpcode = opcode;
        } else if (opcode != 0x0 || s.messageOpcode == 0) {
            return protocolError(id, s, "unexpected opcode " + std::to_string(opcode));
        }
        s.message.insert(s.message.end(), payload, payload + n);
        if (fin) {
            g_events.push_back({id, EventType::Message, std::move(s.message), s.messageOpcode == 0x1, 0, {}});
            s.message.clear();
            s.messageOpcode = 0;
        }
    }
    s.in.erase(s.in.begin(), s.in.begin() + static_cast<std::ptrdiff_t>((std::min)(at, s.in.size())));
}

void receive(uint32_t id, Socket& s) {
    std::vector<uint8_t> buffer(kRecvChunkBytes);
    for (int call = 0; call < kRecvCallsPerTick && !s.done; ++call) {
        size_t n = 0;
        const CURLcode rc = curl_easy_recv(s.easy, buffer.data(), buffer.size(), &n);
        if (rc == CURLE_AGAIN) return;
        if (rc != CURLE_OK) {
            fail(id, s, std::string("WebSocket receive failed: ") + curl_easy_strerror(rc));
            return;
        }
        if (n == 0) {
            // The peer dropped TCP without a close frame.
            if (s.phase == Phase::Upgrading) fail(id, s, "connection closed during the WebSocket handshake");
            else finish(id, s, kCloseAbnormal, "", false);
            return;
        }
        s.in.insert(s.in.end(), buffer.begin(), buffer.begin() + static_cast<std::ptrdiff_t>(n));
        if (s.phase == Phase::Upgrading && !parseUpgrade(id, s)) continue;
        parseFrames(id, s);
    }
}

// Splits a ws/wss URL with libcurl's parser; the http(s) scheme keeps libcurl builds without ws support working.
bool parseTarget(const std::string& url, Socket& s, std::string& connectUrl) {
    const bool secure = url.rfind("wss://", 0) == 0;
    if (!secure && url.rfind("ws://", 0) != 0) return false;
    const std::string httpUrl = (secure ? "https://" : "http://") + url.substr(secure ? 6 : 5);
    CURLU* parsed = curl_url();
    if (!parsed) return false;
    char* host = nullptr;
    char* port = nullptr;
    char* path = nullptr;
    char* query = nullptr;
    bool ok = curl_url_set(parsed, CURLUPART_URL, httpUrl.c_str(), 0) == CURLUE_OK &&
              curl_url_get(parsed, CURLUPART_HOST, &host, 0) == CURLUE_OK &&
              curl_url_get(parsed, CURLUPART_PORT, &port, CURLU_DEFAULT_PORT) == CURLUE_OK &&
              curl_url_get(parsed, CURLUPART_PATH, &path, 0) == CURLUE_OK;
    if (ok) {
        curl_url_get(parsed, CURLUPART_QUERY, &query, 0);
        const bool defaultPort = std::string(port) == (secure ? "443" : "80");
        s.hostHeader = std::string(host) + (defaultPort ? "" : ":" + std::string(port));
        s.target = std::string(path) + (query ? "?" + std::string(query) : "");
        connectUrl = (secure ? "https://" : "http://") + std::string(host) + ":" + port + "/";
    }
    curl_free(host);
    curl_free(port);
    curl_free(path);
    curl_free(query);
    curl_url_cleanup(parsed);
    return ok;
}

uint32_t connectSocket(const std::string& url, const std::string& protocols) {
    auto s = std::make_unique<Socket>();
    std::string connectUrl;
    if (!parseTarget(url, *s, connectUrl)) return 0;
    if (!g_multi) g_multi = curl_multi_init();
    if (!g_multi) return 0;
    s->easy = curl_easy_init();
    if (!s->easy) return 0;
    // CONNECT_ONLY = 1: libcurl runs DNS, TCP and TLS (with certificate and host checks), then
    // hands over the connection; the upgrade and the framing are ours.
    curl_easy_setopt(s->easy, CURLOPT_URL, connectUrl.c_str());
    curl_easy_setopt(s->easy, CURLOPT_CONNECT_ONLY, 1L);
    // The upgrade is HTTP/1.1 (RFC 6455 4.1): offer only http/1.1 in TLS ALPN, or an h2 server
    // answers in HTTP/2 and never sees the Connection: Upgrade request.
    curl_easy_setopt(s->easy, CURLOPT_HTTP_VERSION, static_cast<long>(CURL_HTTP_VERSION_1_1));
    curl_easy_setopt(s->easy, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(s->easy, CURLOPT_CONNECTTIMEOUT_MS, 30000L);
    curl_easy_setopt(s->easy, CURLOPT_SSL_VERIFYPEER, 1L);
    curl_easy_setopt(s->easy, CURLOPT_SSL_VERIFYHOST, 2L);
    // The same process-local trust anchor the HTTP client and WebTransport honor.
    if (const char* trust = std::getenv("SSL_CERT_FILE"); trust && *trust)
        curl_easy_setopt(s->easy, CURLOPT_CAINFO, trust);
    s->requested = protocols;
    uint8_t nonce[16];
    randomBytes(nonce, sizeof(nonce));
    s->key = base64(nonce, sizeof(nonce));
    const uint32_t id = g_nextId++;
    curl_easy_setopt(s->easy, CURLOPT_PRIVATE, reinterpret_cast<void*>(static_cast<uintptr_t>(id)));
    if (curl_multi_add_handle(g_multi, s->easy) != CURLM_OK) {
        curl_easy_cleanup(s->easy);
        return 0;
    }
    g_sockets.emplace(id, std::move(s));
    return id;
}

void startUpgrade(Socket& s) {
    std::string request = "GET " + s.target + " HTTP/1.1\r\nHost: " + s.hostHeader +
                          "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
                          "Sec-WebSocket-Key: " + s.key + "\r\n";
    if (!s.requested.empty()) request += "Sec-WebSocket-Protocol: " + s.requested + "\r\n";
    request += "\r\n";
    s.out.push_back({std::vector<uint8_t>(request.begin(), request.end())});
    s.phase = Phase::Upgrading;
    s.deadline = Clock::now() + kUpgradeTimeout;
}

int sendMessage(uint32_t id, const uint8_t* data, size_t length, bool text) {
    auto it = g_sockets.find(id);
    if (it == g_sockets.end()) return -1;
    Socket& s = *it->second;
    if (s.phase != Phase::Open || s.done || s.closeQueued) return -1;
    s.out.push_back({encodeFrame(text ? 0x1 : 0x2, data, length), length});
    s.queuedPayloadBytes += length;
    pump(id, s);
    return 0;
}

void closeSocket(uint32_t id, int code, const std::string& reason) {
    auto it = g_sockets.find(id);
    if (it == g_sockets.end()) return;
    Socket& s = *it->second;
    if (s.done || s.closeQueued) return;
    if (s.phase != Phase::Open) {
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

bool backendAvailable() { return true; }

size_t bufferedAmount(uint32_t id) {
    auto it = g_sockets.find(id);
    return it == g_sockets.end() ? 0 : it->second->queuedPayloadBytes;
}

void backendPoll() {
    if (g_multi && !g_sockets.empty()) {
        int running = 0;
        curl_multi_perform(g_multi, &running);
        int left = 0;
        while (CURLMsg* msg = curl_multi_info_read(g_multi, &left)) {
            if (msg->msg != CURLMSG_DONE) continue;
            void* priv = nullptr;
            curl_easy_getinfo(msg->easy_handle, CURLINFO_PRIVATE, &priv);
            auto it = g_sockets.find(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(priv)));
            if (it == g_sockets.end() || it->second->phase != Phase::Connecting || it->second->done) continue;
            if (msg->data.result != CURLE_OK) {
                fail(it->first, *it->second,
                     std::string("WebSocket connection failed: ") + curl_easy_strerror(msg->data.result));
                continue;
            }
            startUpgrade(*it->second);
        }
    }
    const auto now = Clock::now();
    for (auto& [id, sp] : g_sockets) {
        Socket& s = *sp;
        if (s.done || s.phase == Phase::Connecting) continue;
        pump(id, s);
        receive(id, s);
        // As in browsers, bufferedAmount falls from the event loop, never inside send().
        s.queuedPayloadBytes -= s.drainedPayloadBytes;
        s.drainedPayloadBytes = 0;
        if (s.done) continue;
        if (s.phase == Phase::Upgrading && now >= s.deadline) fail(id, s, "WebSocket handshake timed out");
        else if (s.closeQueued && now >= s.deadline) finish(id, s, kCloseAbnormal, "", false);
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
}

bool backendActive() { return !g_sockets.empty(); }

void backendShutdown() {
    for (auto& [id, sp] : g_sockets) releaseSocket(*sp);
    g_sockets.clear();
    if (g_multi) {
        curl_multi_cleanup(g_multi);
        g_multi = nullptr;
    }
}

#else
// ---------------------------------------------------------------------------
// Android backend: TnWebSocket.java over JNI
// ---------------------------------------------------------------------------

struct AndroidSocket {
    bool open = false;
    bool closeRequested = false;
    size_t queuedPayloadBytes = 0;   // bufferedAmount: sent by JS, not yet written by Java
    size_t drainedPayloadBytes = 0;  // written by Java since the last poll
};

/** Process-lifetime: Java threads may still report after the runtime shut down. */
struct AndroidState {
    std::mutex mutex;
    std::deque<Event> pending;  // written by Java threads, drained on the main thread
    std::map<uint32_t, AndroidSocket> sockets;
};

AndroidState& android() {
    static auto* state = new AndroidState();
    return *state;
}

/** Calls `MystralActivity.<name>` on the runtime thread; false when the JVM is unreachable. */
bool callActivity(const char* name, const char* signature,
                  const std::function<void(JNIEnv*, jobject, jmethodID)>& call) {
    auto* env = static_cast<JNIEnv*>(SDL_GetAndroidJNIEnv());
    auto activity = static_cast<jobject>(SDL_GetAndroidActivity());
    if (env == nullptr || activity == nullptr) return false;
    jclass type = env->GetObjectClass(activity);
    jmethodID method = type == nullptr ? nullptr : env->GetMethodID(type, name, signature);
    bool ok = false;
    if (method != nullptr) {
        call(env, activity, method);
        ok = env->ExceptionCheck() == JNI_FALSE;
    }
    if (env->ExceptionCheck() != JNI_FALSE) env->ExceptionClear();
    if (type != nullptr) env->DeleteLocalRef(type);
    env->DeleteLocalRef(activity);
    return ok;
}

void pushEvent(Event event) {
    std::lock_guard lock(android().mutex);
    android().pending.push_back(std::move(event));
}

uint32_t connectSocket(const std::string& url, const std::string& protocols) {
    if (url.rfind("ws://", 0) != 0 && url.rfind("wss://", 0) != 0) return 0;
    const uint32_t id = g_nextId++;
    {
        std::lock_guard lock(android().mutex);
        android().sockets[id] = {};
    }
    const bool started = callActivity("openWebSocket", "(ILjava/lang/String;Ljava/lang/String;)V",
        [&](JNIEnv* env, jobject activity, jmethodID method) {
            jstring urlText = env->NewStringUTF(url.c_str());
            jstring protocolText = env->NewStringUTF(protocols.c_str());
            env->CallVoidMethod(activity, method, static_cast<jint>(id), urlText, protocolText);
            env->DeleteLocalRef(protocolText);
            env->DeleteLocalRef(urlText);
        });
    if (!started) {
        pushEvent({id, EventType::Error, {}, false, 0, "the Android WebSocket bridge is unavailable"});
        pushEvent({id, EventType::Close, {}, false, kCloseAbnormal, ""});
    }
    return id;
}

int sendMessage(uint32_t id, const uint8_t* data, size_t length, bool text) {
    {
        std::lock_guard lock(android().mutex);
        auto it = android().sockets.find(id);
        if (it == android().sockets.end() || !it->second.open || it->second.closeRequested) return -1;
        it->second.queuedPayloadBytes += length;
    }
    callActivity("sendWebSocket", "(I[BZ)V", [&](JNIEnv* env, jobject activity, jmethodID method) {
        jbyteArray payload = env->NewByteArray(static_cast<jsize>(length));
        if (payload == nullptr) return;  // OutOfMemoryError is pending; callActivity clears it
        if (length > 0)
            env->SetByteArrayRegion(payload, 0, static_cast<jsize>(length), reinterpret_cast<const jbyte*>(data));
        env->CallVoidMethod(activity, method, static_cast<jint>(id), payload, text ? JNI_TRUE : JNI_FALSE);
        env->DeleteLocalRef(payload);
    });
    return 0;
}

void closeSocket(uint32_t id, int code, const std::string& reason) {
    {
        std::lock_guard lock(android().mutex);
        auto it = android().sockets.find(id);
        if (it == android().sockets.end() || it->second.closeRequested) return;
        it->second.closeRequested = true;
    }
    callActivity("closeWebSocket", "(IILjava/lang/String;)V", [&](JNIEnv* env, jobject activity, jmethodID method) {
        jstring reasonText = env->NewStringUTF(reason.c_str());
        env->CallVoidMethod(activity, method, static_cast<jint>(id), static_cast<jint>(code), reasonText);
        env->DeleteLocalRef(reasonText);
    });
}

bool backendAvailable() { return true; }

size_t bufferedAmount(uint32_t id) {
    std::lock_guard lock(android().mutex);
    auto it = android().sockets.find(id);
    return it == android().sockets.end() ? 0 : it->second.queuedPayloadBytes;
}

void backendPoll() {
    std::lock_guard lock(android().mutex);
    // As in browsers, bufferedAmount falls from the event loop, never inside send().
    for (auto& [id, socket] : android().sockets) {
        socket.queuedPayloadBytes -= (std::min)(socket.drainedPayloadBytes, socket.queuedPayloadBytes);
        socket.drainedPayloadBytes = 0;
    }
    for (Event& e : android().pending) {
        auto it = android().sockets.find(e.id);
        if (it == android().sockets.end()) continue;
        if (e.type == EventType::Open) it->second.open = true;
        if (e.type == EventType::Close) android().sockets.erase(it);
        g_events.push_back(std::move(e));
    }
    android().pending.clear();
}

bool backendActive() {
    std::lock_guard lock(android().mutex);
    return !android().sockets.empty();
}

void backendShutdown() {
    callActivity("closeAllWebSockets", "()V", [](JNIEnv* env, jobject activity, jmethodID method) {
        env->CallVoidMethod(activity, method);
    });
    std::lock_guard lock(android().mutex);
    android().sockets.clear();
    android().pending.clear();
}

std::string javaString(JNIEnv* env, jstring value) {
    if (value == nullptr) return {};
    const char* chars = env->GetStringUTFChars(value, nullptr);
    std::string text = chars == nullptr ? "" : chars;
    if (chars != nullptr) env->ReleaseStringUTFChars(value, chars);
    return text;
}
#endif  // backend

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
    backendPoll();
    // Dispatch after the backend pass: listeners may send or close re-entrantly.
    std::deque<Event> events;
    events.swap(g_events);
    for (const Event& e : events) dispatch(e);
}

bool hasActiveSessions() { return backendActive(); }

void shutdown() {
    backendShutdown();
    g_events.clear();
    if (g_hasDispatch && g_engine) {
        g_engine->freeHandle(g_dispatch);
        g_hasDispatch = false;
    }
}

bool initBindings(js::Engine* engine) {
    g_engine = engine;
    // No backend: install no global, so core/net keeps its WebTransport-only path.
    if (!backendAvailable()) return true;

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
            return g_engine->newNumber(
                static_cast<double>(bufferedAmount(static_cast<uint32_t>(g_engine->toNumber(args[0])))));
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

#if defined(MYSTRAL_HTTP_ANDROID)
// Called on TnWebSocket's reader and writer threads; they only enqueue.
extern "C" {

JNIEXPORT void JNICALL Java_com_threenative_runtime_TnWebSocket_nativeOpen(
    JNIEnv* env, jclass, jint id, jstring protocol) {
    using namespace mystral::websocket;
    pushEvent({static_cast<uint32_t>(id), EventType::Open, {}, false, 0, javaString(env, protocol)});
}

JNIEXPORT void JNICALL Java_com_threenative_runtime_TnWebSocket_nativeMessage(
    JNIEnv* env, jclass, jint id, jbyteArray data, jboolean text) {
    using namespace mystral::websocket;
    std::vector<uint8_t> bytes(static_cast<size_t>(env->GetArrayLength(data)));
    env->GetByteArrayRegion(data, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
    pushEvent({static_cast<uint32_t>(id), EventType::Message, std::move(bytes), text == JNI_TRUE, 0, {}});
}

JNIEXPORT void JNICALL Java_com_threenative_runtime_TnWebSocket_nativeDrained(
    JNIEnv*, jclass, jint id, jint bytes) {
    using namespace mystral::websocket;
    std::lock_guard lock(android().mutex);
    auto it = android().sockets.find(static_cast<uint32_t>(id));
    if (it == android().sockets.end()) return;
    it->second.drainedPayloadBytes += static_cast<size_t>(bytes);
}

JNIEXPORT void JNICALL Java_com_threenative_runtime_TnWebSocket_nativeClosed(
    JNIEnv* env, jclass, jint id, jint code, jstring reason, jboolean clean, jstring error) {
    using namespace mystral::websocket;
    const auto socket = static_cast<uint32_t>(id);
    const std::string message = javaString(env, error);
    if (!message.empty()) pushEvent({socket, EventType::Error, {}, false, 0, message});
    pushEvent({socket, EventType::Close, {}, clean == JNI_TRUE, static_cast<int>(code), javaString(env, reason)});
}

}  // extern "C"
#endif

#else  // iOS: NSURLSessionWebSocketTask stays deferred by the owner (PRD-359)

namespace mystral {
namespace websocket {

bool initBindings(js::Engine*) { return true; }
void processEvents() {}
bool hasActiveSessions() { return false; }
void shutdown() {}

}  // namespace websocket
}  // namespace mystral

#endif
