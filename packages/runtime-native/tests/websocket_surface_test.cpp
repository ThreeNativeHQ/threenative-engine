// WebSocket JS-surface contract (PRD-989 AC-2). Drives the real headless runtime and its
// installed polyfill against an in-process loopback RFC 6455 server on a thread:
// binary and text echo, bufferedAmount growth and drain, client and server close codes,
// an abnormal drop (1006), a refused connect, and the constructor/send/close guards.
// POSIX sockets only; CMake registers the target as blocked on Windows.

#include "mystral/runtime.h"
#include "mystral/websocket/websocket.h"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <csignal>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr int kCompletionExitCode = 42;

// ---- SHA-1 + base64, only for Sec-WebSocket-Accept -------------------------------------
std::string sha1(const std::string& input) {
    uint32_t h[5] = {0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0};
    std::string m = input;
    const uint64_t bits = static_cast<uint64_t>(input.size()) * 8;
    m.push_back(static_cast<char>(0x80));
    while (m.size() % 64 != 56) m.push_back(0);
    for (int i = 7; i >= 0; --i) m.push_back(static_cast<char>((bits >> (i * 8)) & 0xff));
    auto rol = [](uint32_t v, int n) { return (v << n) | (v >> (32 - n)); };
    for (size_t chunk = 0; chunk < m.size(); chunk += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; ++i)
            w[i] = (static_cast<uint8_t>(m[chunk + 4 * i]) << 24) |
                   (static_cast<uint8_t>(m[chunk + 4 * i + 1]) << 16) |
                   (static_cast<uint8_t>(m[chunk + 4 * i + 2]) << 8) |
                   static_cast<uint8_t>(m[chunk + 4 * i + 3]);
        for (int i = 16; i < 80; ++i) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
        for (int i = 0; i < 80; ++i) {
            uint32_t f, k;
            if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999; }
            else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; }
            else { f = b ^ c ^ d; k = 0xCA62C1D6; }
            const uint32_t t = rol(a, 5) + f + e + k + w[i];
            e = d; d = c; c = rol(b, 30); b = a; a = t;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
    }
    std::string out;
    for (uint32_t v : h)
        for (int i = 3; i >= 0; --i) out.push_back(static_cast<char>((v >> (i * 8)) & 0xff));
    return out;
}

std::string base64(const std::string& in) {
    static const char* t = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    size_t i = 0;
    for (; i + 2 < in.size(); i += 3) {
        const uint32_t n = (static_cast<uint8_t>(in[i]) << 16) | (static_cast<uint8_t>(in[i + 1]) << 8) |
                           static_cast<uint8_t>(in[i + 2]);
        out += {t[n >> 18], t[(n >> 12) & 63], t[(n >> 6) & 63], t[n & 63]};
    }
    if (i + 1 == in.size()) {
        const uint32_t n = static_cast<uint8_t>(in[i]) << 16;
        out += {t[n >> 18], t[(n >> 12) & 63], '=', '='};
    } else if (i + 2 == in.size()) {
        const uint32_t n = (static_cast<uint8_t>(in[i]) << 16) | (static_cast<uint8_t>(in[i + 1]) << 8);
        out += {t[n >> 18], t[(n >> 12) & 63], t[(n >> 6) & 63], '='};
    }
    return out;
}

// ---- Loopback RFC 6455 server --------------------------------------------------------
bool readExact(int fd, uint8_t* p, size_t n) {
    while (n > 0) {
        const ssize_t r = ::recv(fd, p, n, 0);
        if (r <= 0) return false;
        p += r;
        n -= static_cast<size_t>(r);
    }
    return true;
}

bool writeAll(int fd, const uint8_t* p, size_t n) {
    while (n > 0) {
        const ssize_t r = ::send(fd, p, n, 0);  // SIGPIPE is ignored in main (macOS has no MSG_NOSIGNAL)
        if (r <= 0) return false;
        p += r;
        n -= static_cast<size_t>(r);
    }
    return true;
}

bool sendFrame(int fd, uint8_t opcode, const std::vector<uint8_t>& payload) {
    std::vector<uint8_t> f{static_cast<uint8_t>(0x80 | opcode)};
    const size_t n = payload.size();
    if (n < 126) {
        f.push_back(static_cast<uint8_t>(n));
    } else if (n < 65536) {
        f.push_back(126);
        f.push_back(static_cast<uint8_t>(n >> 8));
        f.push_back(static_cast<uint8_t>(n));
    } else {
        f.push_back(127);
        for (int i = 7; i >= 0; --i) f.push_back(static_cast<uint8_t>((static_cast<uint64_t>(n) >> (i * 8)) & 0xff));
    }
    f.insert(f.end(), payload.begin(), payload.end());
    return writeAll(fd, f.data(), f.size());
}

// Reads one whole client frame (clients always mask). Returns false on EOF.
bool readFrame(int fd, uint8_t& opcode, std::vector<uint8_t>& payload) {
    uint8_t head[2];
    if (!readExact(fd, head, 2)) return false;
    opcode = head[0] & 0x0f;
    uint64_t n = head[1] & 0x7f;
    if (n == 126) {
        uint8_t ext[2];
        if (!readExact(fd, ext, 2)) return false;
        n = (ext[0] << 8) | ext[1];
    } else if (n == 127) {
        uint8_t ext[8];
        if (!readExact(fd, ext, 8)) return false;
        n = 0;
        for (uint8_t b : ext) n = (n << 8) | b;
    }
    uint8_t mask[4] = {0, 0, 0, 0};
    if ((head[1] & 0x80) && !readExact(fd, mask, 4)) return false;
    payload.resize(static_cast<size_t>(n));
    if (n > 0 && !readExact(fd, payload.data(), payload.size())) return false;
    for (size_t i = 0; i < payload.size(); ++i) payload[i] ^= mask[i % 4];
    return true;
}

void serveConnection(int fd) {
    std::string request;
    char c;
    while (request.find("\r\n\r\n") == std::string::npos && ::recv(fd, &c, 1, 0) == 1) request.push_back(c);
    const std::string keyName = "Sec-WebSocket-Key: ";
    const size_t at = request.find(keyName);
    if (at == std::string::npos) { ::close(fd); return; }
    const size_t end = request.find("\r\n", at);
    const std::string key = request.substr(at + keyName.size(), end - at - keyName.size());
    const std::string accept = base64(sha1(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
    std::string response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           "Sec-WebSocket-Accept: " + accept + "\r\n";
    if (request.find("Sec-WebSocket-Protocol: tn.v1") != std::string::npos)
        response += "Sec-WebSocket-Protocol: tn.v1\r\n";
    response += "\r\n";
    writeAll(fd, reinterpret_cast<const uint8_t*>(response.data()), response.size());

    uint8_t opcode = 0;
    std::vector<uint8_t> payload;
    while (readFrame(fd, opcode, payload)) {
        const std::string text(payload.begin(), payload.end());
        if (opcode == 0x8) {  // client close: echo its payload, then end TCP
            sendFrame(fd, 0x8, payload);
            break;
        }
        if (opcode == 0x1 && text.rfind("server-close", 0) == 0) {
            const std::string reason = "server bye";
            std::vector<uint8_t> close{0x0f, 0xa2};  // 4002
            close.insert(close.end(), reason.begin(), reason.end());
            sendFrame(fd, 0x8, close);
            readFrame(fd, opcode, payload);  // the client's answer
            break;
        }
        if (opcode == 0x1 && text == "drop") break;  // no close frame: abnormal closure
        if (opcode == 0x1 && text == "huge-length") {
            // A 64-bit length with the reserved high bit set (RFC 6455 5.2): the client must
            // fail the connection, not allocate it.
            const uint8_t frame[] = {0x82, 0x7f, 0x80, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff};
            writeAll(fd, frame, sizeof(frame));
            readFrame(fd, opcode, payload);  // the client's 1002 close, if any
            break;
        }
        if (opcode == 0x1 || opcode == 0x2) sendFrame(fd, opcode, payload);
    }
    ::close(fd);
}

int g_listener = -1;
std::atomic<bool> g_stop{false};

int startServer() {
    g_listener = ::socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;
    if (::bind(g_listener, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 || ::listen(g_listener, 8) != 0)
        return 0;
    socklen_t len = sizeof(addr);
    ::getsockname(g_listener, reinterpret_cast<sockaddr*>(&addr), &len);
    std::thread([] {
        while (!g_stop.load()) {
            const int fd = ::accept(g_listener, nullptr, nullptr);
            if (fd < 0) return;
            std::thread(serveConnection, fd).detach();
        }
    }).detach();
    return ntohs(addr.sin_port);
}

// A loopback port with nothing listening, for the refused-connect case.
int closedPort() {
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    ::bind(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    socklen_t len = sizeof(addr);
    ::getsockname(fd, reinterpret_cast<sockaddr*>(&addr), &len);
    ::close(fd);
    return ntohs(addr.sin_port);
}

constexpr const char* kScript = R"JS((async () => {
  const base = `ws://127.0.0.1:${globalThis.__wsTestPort}`;
  const results = {};
  const check = (name, value) => { results[name] = Boolean(value); };
  const open = (url, protocols) => new Promise((resolve, reject) => {
    const ws = new WebSocket(url, protocols);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('open failed: ' + url));
  });
  const next = (ws, type) => new Promise((resolve) => ws.addEventListener(type, resolve, { once: true }));
  const throwsName = (fn, name) => { try { fn(); return false; } catch (e) { return e.name === name; } };

  check('constants', WebSocket.CONNECTING === 0 && WebSocket.OPEN === 1 && WebSocket.CLOSING === 2 &&
    WebSocket.CLOSED === 3 && WebSocket.prototype.OPEN === 1);
  check('bad-url', throwsName(() => new WebSocket('ftp://127.0.0.1/'), 'SyntaxError'));
  check('fragment', throwsName(() => new WebSocket(base + '/#x'), 'SyntaxError'));

  // Binary round trip, ArrayBuffer and view offsets, text, subprotocol.
  const ws = await open(base + '/echo', 'tn.v1');
  check('open-state', ws.readyState === WebSocket.OPEN && ws.protocol === 'tn.v1');
  if (!results['open-state']) console.log('open-state: readyState=' + ws.readyState + ' protocol=' + JSON.stringify(ws.protocol));
  const backing = new Uint8Array([9, 1, 2, 3, 255, 9]);
  const echoed = next(ws, 'message');
  ws.send(new Uint8Array(backing.buffer, 1, 4));
  const bin = (await echoed).data;
  check('binary', bin instanceof ArrayBuffer && [...new Uint8Array(bin)].join(',') === '1,2,3,255');
  const empty = next(ws, 'message');
  ws.send(new ArrayBuffer(0));
  check('binary-empty', (await empty).data.byteLength === 0);
  const textEcho = next(ws, 'message');
  ws.send('héllo');
  check('text', (await textEcho).data === 'héllo');

  // bufferedAmount: grows synchronously with an 8 MiB send, drains to zero once echoed.
  // bufferedAmount falls between tasks, never inside send(), even when the bytes left at once.
  const smallEcho = next(ws, 'message');
  ws.send(new Uint8Array(10));
  check('buffered-sync', ws.bufferedAmount === 10);
  await smallEcho;
  const big = new Uint8Array(8 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 4096) big[i] = (i / 4096) & 0xff;
  const bigEcho = next(ws, 'message');
  ws.send(big);
  const queued = ws.bufferedAmount;
  const back = new Uint8Array((await bigEcho).data);
  let same = back.length === big.length;
  for (let i = 0; same && i < big.length; i += 4096) same = back[i] === big[i];
  check('buffered-grows', queued > 0 && queued <= big.length);
  check('buffered-drains', ws.bufferedAmount === 0);
  check('big-echo', same);

  // Client close with a code and reason: the server echoes it, so the close is clean.
  check('close-guard-code', throwsName(() => ws.close(1001), 'InvalidAccessError'));
  check('close-guard-reason', throwsName(() => ws.close(1000, 'x'.repeat(124)), 'SyntaxError'));
  const closed = next(ws, 'close');
  ws.close(4001, 'bye');
  check('closing-state', ws.readyState === WebSocket.CLOSING);
  ws.send(new Uint8Array(10));
  check('buffered-after-close', ws.bufferedAmount === 10);
  const ce = await closed;
  check('client-close', ce.code === 4001 && ce.reason === 'bye' && ce.wasClean === true &&
    ws.readyState === WebSocket.CLOSED);

  // Server-initiated close code reaches the client.
  const ws2 = await open(base + '/echo');
  const closed2 = next(ws2, 'close');
  ws2.send('server-close');
  const ce2 = await closed2;
  check('server-close', ce2.code === 4002 && ce2.reason === 'server bye' && ce2.wasClean === true);

  // TCP dropped without a close frame: 1006, not clean.
  const ws3 = await open(base + '/echo');
  const closed3 = next(ws3, 'close');
  ws3.send('drop');
  const ce3 = await closed3;
  check('abnormal-close', ce3.code === 1006 && ce3.wasClean === false);

  // A frame length with the reserved high bit set fails the connection: error, then 1006.
  const ws5 = await open(base + '/echo');
  const order5 = [];
  ws5.onerror = () => order5.push('error');
  const closed5 = next(ws5, 'close');
  ws5.send('huge-length');
  const ce5 = await closed5;
  check('huge-length', ce5.code === 1006 && ce5.wasClean === false && order5.join(',') === 'error');

  // send() before open throws; a refused connect reports error then close 1006.
  const refused = new WebSocket(`ws://127.0.0.1:${globalThis.__wsClosedPort}/`);
  check('send-connecting', throwsName(() => refused.send('x'), 'InvalidStateError'));
  const order = [];
  refused.onerror = () => order.push('error');
  const ce4 = await new Promise((resolve) => { refused.onclose = (e) => { order.push('close'); resolve(e); }; });
  check('refused', ce4.code === 1006 && ce4.wasClean === false && order.join(',') === 'error,close');

  const failed = Object.entries(results).filter(([, ok]) => !ok).map(([name]) => name);
  console.log('websocket surface: ' + Object.keys(results).length + ' checks, failed=[' + failed.join(',') + ']');
  process.exit(failed.length === 0 ? 42 : 1);
})().catch((e) => { console.log('websocket surface threw: ' + (e && e.stack || e)); process.exit(1); }))JS";

}  // namespace

int main() {
    std::signal(SIGPIPE, SIG_IGN);  // a peer that hangs up must not kill the test
    const int port = startServer();
    if (port == 0) {
        std::cerr << "could not start loopback websocket server\n";
        return 1;
    }

    mystral::RuntimeConfig config;
    config.width = 1;
    config.height = 1;
    config.noSdl = true;
    auto runtime = mystral::Runtime::create(config);
    if (!runtime) {
        std::cerr << "could not create headless native runtime\n";
        return 1;
    }
    const std::string ports = "globalThis.__wsTestPort = " + std::to_string(port) +
                              "; globalThis.__wsClosedPort = " + std::to_string(closedPort()) + ";";
    if (!runtime->evalScript(ports.c_str(), "websocket_ports.js") ||
        !runtime->evalScript(kScript, "websocket_surface_test.js")) {
        std::cerr << "could not schedule websocket surface contract\n";
        return 1;
    }

    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(20);
    bool timedOut = false;
    while (runtime->pollEvents()) {
        if (runtime->getExitCode() != 0) break;
        if (std::chrono::steady_clock::now() >= deadline) {
            timedOut = true;
            break;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    g_stop = true;
    ::shutdown(g_listener, SHUT_RDWR);
    ::close(g_listener);

    const int exitCode = runtime->getExitCode();
    if (exitCode != kCompletionExitCode) {
        std::cerr << (timedOut ? "websocket surface contract timed out\n"
                               : "websocket surface contract failed with exit " + std::to_string(exitCode) + "\n");
        return 1;
    }
    if (mystral::websocket::hasActiveSessions()) {
        std::cerr << "closed sockets must not leave active sessions\n";
        return 1;
    }
    std::cout << "native websocket surface contract passed\n";
    return 0;
}
