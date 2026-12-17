package com.threenative.runtime;

import android.security.NetworkSecurityPolicy;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * The Android half of the host's `WebSocket` (PRD-989): an RFC 6455 client over the platform's
 * own TLS (`SSLSocketFactory`, system trust store, HTTPS hostname verification), so the engine
 * adds no networking dependency. One reader and one writer thread per socket; every event goes
 * to the runtime thread through the native queue in `websocket.cpp`.
 *
 * `ws:` honours the app's cleartext policy (`NetworkSecurityPolicy`), as `HttpURLConnection` does.
 */
final class TnWebSocket {
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int CLOSE_TIMEOUT_MS = 3_000;
    private static final int MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
    private static final int MAX_HANDSHAKE_BYTES = 16 * 1024;
    private static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Map<Integer, TnWebSocket> OPEN = new ConcurrentHashMap<>();

    static native void nativeOpen(int id, String protocol);

    static native void nativeMessage(int id, byte[] data, boolean text);

    /** Bytes of queued message payload the writer handed to the socket. */
    static native void nativeDrained(int id, int bytes);

    static native void nativeClosed(int id, int code, String reason, boolean clean, String error);

    private static final class Frame {
        final int opcode;
        final byte[] payload;

        Frame(int opcode, byte[] payload) {
            this.opcode = opcode;
            this.payload = payload;
        }
    }

    private final int id;
    private final LinkedBlockingQueue<Frame> outbox = new LinkedBlockingQueue<>();
    /** The connection from TCP connect on, so finish() can abort a handshake in flight. */
    private volatile Socket socket;
    /** The upgrade succeeded and open was reported; guarded by `this` with `finished`. */
    private volatile boolean opened;
    private volatile boolean closeSent;
    private volatile boolean finished;

    private TnWebSocket(int id) {
        this.id = id;
    }

    static void open(int id, String url, String protocols) {
        TnWebSocket ws = new TnWebSocket(id);
        OPEN.put(id, ws);
        Thread reader = new Thread(() -> ws.run(url, protocols), "tn-ws-" + id);
        reader.setDaemon(true);
        reader.start();
    }

    static void send(int id, byte[] data, boolean text) {
        TnWebSocket ws = OPEN.get(id);
        if (ws != null && !ws.closeSent) ws.outbox.add(new Frame(text ? 0x1 : 0x2, data));
    }

    static void close(int id, int code, String reason) {
        TnWebSocket ws = OPEN.get(id);
        if (ws == null) return;
        if (!ws.opened) {
            // close() while CONNECTING fails the connection (WHATWG WebSocket close step 2).
            ws.finish(1006, "", false, "WebSocket is closed before the connection is established.");
            return;
        }
        // A close already under way (ours or the peer's) keeps its own outcome.
        ws.queueClose(code, reason);
    }

    /** Ends every socket without reporting, for runtime teardown. */
    static void closeAll() {
        for (TnWebSocket ws : OPEN.values()) {
            ws.finished = true;
            ws.closeQuietly();
        }
        OPEN.clear();
    }

    private void queueClose(int code, String reason) {
        if (closeSent) return;
        closeSent = true;
        byte[] payload = new byte[0];
        if (code != 0) {
            byte[] text = reason.getBytes(StandardCharsets.UTF_8);
            payload = new byte[2 + text.length];
            payload[0] = (byte) (code >> 8);
            payload[1] = (byte) code;
            System.arraycopy(text, 0, payload, 2, text.length);
        }
        outbox.add(new Frame(0x8, payload));
        // A peer that never answers our close is dropped, as browsers do.
        Thread timer = new Thread(() -> {
            try {
                Thread.sleep(CLOSE_TIMEOUT_MS);
            } catch (InterruptedException ignored) {
                return;
            }
            finish(1006, "", false, "");
        }, "tn-ws-close-" + id);
        timer.setDaemon(true);
        timer.start();
    }

    private void run(String url, String protocols) {
        try {
            URI uri = new URI(url);
            boolean secure = "wss".equalsIgnoreCase(uri.getScheme());
            // URI keeps an IPv6 literal in brackets: the Host header wants them, a socket address not.
            String hostHeader = uri.getHost();
            if (hostHeader == null) throw new IOException("WebSocket URL has no host");
            String host = hostHeader.startsWith("[") ? hostHeader.substring(1, hostHeader.length() - 1) : hostHeader;
            int port = uri.getPort() != -1 ? uri.getPort() : secure ? 443 : 80;
            if (!secure && !NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted(host)) {
                throw new IOException("cleartext WebSocket to " + host + " is not permitted by the app's network security policy");
            }
            Socket raw = new Socket();
            socket = raw;
            if (finished) return;
            raw.connect(new InetSocketAddress(host, port), CONNECT_TIMEOUT_MS);
            raw.setTcpNoDelay(true);
            // A peer that stalls in TLS or the upgrade must not hold this thread forever.
            raw.setSoTimeout(CONNECT_TIMEOUT_MS);
            Socket s = raw;
            if (secure) {
                SSLSocket tls = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault())
                        .createSocket(raw, host, port, true);
                socket = tls;
                SSLParameters parameters = tls.getSSLParameters();
                parameters.setEndpointIdentificationAlgorithm("HTTPS");
                tls.setSSLParameters(parameters);
                tls.startHandshake();
                s = tls;
            }
            String protocol = handshake(s, uri, hostHeader, port, secure, protocols);
            s.setSoTimeout(0);
            synchronized (this) {
                // close() during the handshake already reported the failure; drop the connection.
                if (finished) {
                    closeQuietly();
                    return;
                }
                opened = true;
            }
            Thread writer = new Thread(this::writeLoop, "tn-ws-write-" + id);
            writer.setDaemon(true);
            writer.start();
            nativeOpen(id, protocol);
            readLoop(s.getInputStream());
        } catch (Exception exception) {
            String message = exception.getMessage() == null ? exception.getClass().getSimpleName() : exception.getMessage();
            if (!opened) finish(1006, "", false, "WebSocket connection failed: " + message);
            else if (exception instanceof EOFException) finish(1006, "", false, "");
            else finish(1006, "", false, "WebSocket receive failed: " + message);
        }
    }

    private String handshake(Socket s, URI uri, String host, int port, boolean secure, String protocols) throws Exception {
        byte[] nonce = new byte[16];
        RANDOM.nextBytes(nonce);
        String key = Base64.encodeToString(nonce, Base64.NO_WRAP);
        String path = uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/" : uri.getRawPath();
        if (uri.getRawQuery() != null) path += "?" + uri.getRawQuery();
        boolean defaultPort = port == (secure ? 443 : 80);
        StringBuilder request = new StringBuilder()
                .append("GET ").append(path).append(" HTTP/1.1\r\n")
                .append("Host: ").append(host)
                .append(defaultPort ? "" : ":" + port).append("\r\n")
                .append("Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n")
                .append("Sec-WebSocket-Key: ").append(key).append("\r\n");
        if (!protocols.isEmpty()) request.append("Sec-WebSocket-Protocol: ").append(protocols).append("\r\n");
        request.append("\r\n");
        OutputStream out = s.getOutputStream();
        out.write(request.toString().getBytes(StandardCharsets.US_ASCII));
        out.flush();

        InputStream in = s.getInputStream();
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int b = in.read();
            if (b < 0) throw new EOFException("connection closed during the WebSocket handshake");
            head.write(b);
            if (head.size() > MAX_HANDSHAKE_BYTES) throw new IOException("WebSocket handshake response is too large");
            matched = (b == (matched % 2 == 0 ? '\r' : '\n')) ? matched + 1 : (b == '\r' ? 1 : 0);
        }
        String[] lines = head.toString("ISO-8859-1").split("\r\n");
        if (lines.length == 0 || !lines[0].matches("HTTP/1\\.1 101( .*)?")) {
            throw new IOException("WebSocket upgrade refused: " + (lines.length == 0 ? "" : lines[0]));
        }
        String accept = null;
        String protocol = "";
        for (int i = 1; i < lines.length; ++i) {
            int colon = lines[i].indexOf(':');
            if (colon <= 0) continue;
            String name = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
            String value = lines[i].substring(colon + 1).trim();
            if (name.equals("sec-websocket-accept")) accept = value;
            if (name.equals("sec-websocket-protocol")) protocol = value;
        }
        byte[] digest = MessageDigest.getInstance("SHA-1").digest((key + GUID).getBytes(StandardCharsets.US_ASCII));
        if (accept == null || !accept.equals(Base64.encodeToString(digest, Base64.NO_WRAP))) {
            throw new IOException("WebSocket server sent a wrong Sec-WebSocket-Accept");
        }
        // A server may pick only a protocol the client offered (RFC 6455 4.1, step 6).
        if (!protocol.isEmpty() && !(", " + protocols + ",").contains(", " + protocol + ",")) {
            throw new IOException("WebSocket server selected an unrequested subprotocol: " + protocol);
        }
        return protocol;
    }

    private void writeLoop() {
        try {
            OutputStream out = socket.getOutputStream();
            while (!finished) {
                Frame frame = outbox.poll(250, TimeUnit.MILLISECONDS);
                if (frame == null) continue;
                writeFrame(out, frame.opcode, frame.payload);
                if (frame.opcode == 0x1 || frame.opcode == 0x2) nativeDrained(id, frame.payload.length);
            }
        } catch (Exception exception) {
            if (!finished) finish(1006, "", false, "WebSocket send failed: " + exception.getMessage());
        }
    }

    private static void writeFrame(OutputStream out, int opcode, byte[] payload) throws IOException {
        int n = payload.length;
        int headerLength = 2 + (n < 126 ? 0 : n < 65536 ? 2 : 8) + 4;
        byte[] frame = new byte[headerLength + n];
        frame[0] = (byte) (0x80 | opcode);
        int at = 2;
        if (n < 126) {
            frame[1] = (byte) (0x80 | n);
        } else if (n < 65536) {
            frame[1] = (byte) (0x80 | 126);
            frame[at++] = (byte) (n >> 8);
            frame[at++] = (byte) n;
        } else {
            frame[1] = (byte) (0x80 | 127);
            for (int shift = 56; shift >= 0; shift -= 8) frame[at++] = (byte) ((long) n >> shift);
        }
        byte[] mask = new byte[4];
        RANDOM.nextBytes(mask);
        System.arraycopy(mask, 0, frame, at, 4);
        at += 4;
        for (int i = 0; i < n; ++i) frame[at + i] = (byte) (payload[i] ^ mask[i & 3]);
        out.write(frame);
        out.flush();
    }

    private void readLoop(InputStream in) throws IOException {
        ByteArrayOutputStream message = new ByteArrayOutputStream();
        int messageOpcode = 0;
        byte[] header = new byte[8];
        while (!finished) {
            readFully(in, header, 2);
            boolean fin = (header[0] & 0x80) != 0;
            int opcode = header[0] & 0x0f;
            long length = header[1] & 0x7f;
            if ((header[0] & 0x70) != 0) {
                protocolError("reserved bits set without an extension");
                return;
            }
            if ((header[1] & 0x80) != 0) {
                protocolError("server frames must not be masked");
                return;
            }
            if (length == 126) {
                readFully(in, header, 2);
                length = ((header[0] & 0xff) << 8) | (header[1] & 0xff);
            } else if (length == 127) {
                readFully(in, header, 8);
                length = 0;
                for (int i = 0; i < 8; ++i) length = (length << 8) | (header[i] & 0xff);
                // The most significant bit must be 0 (RFC 6455 5.2); as a signed long it reads negative.
                if (length < 0) {
                    protocolError("frame length has the reserved high bit set");
                    return;
                }
            }
            if (opcode >= 0x8 && (!fin || length > 125)) {
                protocolError("fragmented or oversized control frame");
                return;
            }
            if (length > MAX_MESSAGE_BYTES || message.size() + length > MAX_MESSAGE_BYTES) {
                queueClose(1009, "message too big");
                finish(1009, "message too big", false, "");
                return;
            }
            byte[] payload = new byte[(int) length];
            readFully(in, payload, payload.length);
            if (opcode == 0x8) {
                if (payload.length == 1) {
                    protocolError("close frame with a one-byte payload");
                    return;
                }
                int code = payload.length >= 2 ? ((payload[0] & 0xff) << 8) | (payload[1] & 0xff) : 1005;
                String reason = payload.length > 2 ? new String(payload, 2, payload.length - 2, StandardCharsets.UTF_8) : "";
                // Answer the peer's close (RFC 6455 5.5.1) unless ours already went out.
                if (!closeSent) queueClose(code == 1005 ? 0 : code, "");
                drainCloseReply();
                finish(code, reason, true, "");
                return;
            }
            if (opcode == 0x9) {
                outbox.add(new Frame(0xA, payload));
                continue;
            }
            if (opcode == 0xA) continue;
            if (opcode == 0x1 || opcode == 0x2) {
                if (messageOpcode != 0) {
                    protocolError("new message before the previous one finished");
                    return;
                }
                messageOpcode = opcode;
            } else if (opcode != 0x0 || messageOpcode == 0) {
                protocolError("unexpected opcode " + opcode);
                return;
            }
            message.write(payload, 0, payload.length);
            if (fin) {
                nativeMessage(id, message.toByteArray(), messageOpcode == 0x1);
                message.reset();
                messageOpcode = 0;
            }
        }
    }

    /** Gives the writer a moment to send our close answer before the socket is closed. */
    private void drainCloseReply() {
        for (int i = 0; i < 50 && !outbox.isEmpty(); ++i) {
            try {
                Thread.sleep(2);
            } catch (InterruptedException ignored) {
                return;
            }
        }
    }

    private void protocolError(String message) {
        queueClose(1002, "protocol error");
        drainCloseReply();
        finish(1006, "", false, "WebSocket protocol error: " + message);
    }

    private static void readFully(InputStream in, byte[] buffer, int length) throws IOException {
        int at = 0;
        while (at < length) {
            int read = in.read(buffer, at, length - at);
            if (read < 0) throw new EOFException();
            at += read;
        }
    }

    private void finish(int code, String reason, boolean clean, String error) {
        synchronized (this) {
            if (finished && !OPEN.containsKey(id)) return;
            if (OPEN.remove(id) == null) return;
            finished = true;
        }
        closeQuietly();
        nativeClosed(id, code, reason, clean, error);
    }

    private void closeQuietly() {
        Socket s = socket;  // the raw socket while connecting, else the TLS or plain connection
        if (s == null) return;
        try {
            s.close();
        } catch (IOException ignored) {
            // Closing an already-broken socket has nothing left to report.
        }
    }
}
