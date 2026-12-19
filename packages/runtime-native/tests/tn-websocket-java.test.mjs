// The Android WebSocket client (PRD-989) on the desktop JVM: the production `TnWebSocket.java`
// with its four JNI natives replaced by recording bodies, against an in-process RFC 6455 peer.
// Its real-APK proof is the emulator networking run in the PRD; this pins the socket logic.
import { makeTempDirSync } from '../../../test-support/temp-dir.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, test } from 'vitest';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

const NATIVES = {
  'static native void nativeOpen(int id, String protocol);':
    'static void nativeOpen(int id, String protocol) { Probe.event(id, "open"); }',
  'static native void nativeMessage(int id, byte[] data, boolean text);':
    'static void nativeMessage(int id, byte[] data, boolean text) { Probe.event(id, "message " + data.length); }',
  'static native void nativeDrained(int id, int bytes);': 'static void nativeDrained(int id, int bytes) {}',
  'static native void nativeClosed(int id, int code, String reason, boolean clean, String error);':
    'static void nativeClosed(int id, int code, String reason, boolean clean, String error) { Probe.event(id, "closed " + code + " " + clean + " " + error); }',
};

const PROBE = `package com.threenative.runtime;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;

public final class Probe {
  static final Map<Integer, BlockingQueue<String>> EVENTS = new ConcurrentHashMap<>();

  static void event(int id, String text) {
    EVENTS.computeIfAbsent(id, k -> new LinkedBlockingQueue<>()).add(text);
  }

  static String next(int id, String prefix) throws Exception {
    BlockingQueue<String> queue = EVENTS.computeIfAbsent(id, k -> new LinkedBlockingQueue<>());
    long end = System.currentTimeMillis() + 5000;
    for (String e; (e = queue.poll(end - System.currentTimeMillis(), TimeUnit.MILLISECONDS)) != null; ) {
      if (e.startsWith(prefix)) return e;
    }
    return "timeout waiting for " + prefix;
  }

  /** Reads the upgrade request and answers 101 (or not). Returns the request head. */
  static String upgrade(Socket s, boolean answer) throws Exception {
    InputStream in = s.getInputStream();
    ByteArrayOutputStream head = new ByteArrayOutputStream();
    while (!head.toString("ISO-8859-1").endsWith("\\r\\n\\r\\n")) {
      int b = in.read();
      if (b < 0) throw new EOFException();
      head.write(b);
    }
    String request = head.toString("ISO-8859-1");
    if (!answer) return request;
    String key = request.replaceAll("(?s).*Sec-WebSocket-Key: ([^\\r]+).*", "$1");
    byte[] digest = MessageDigest.getInstance("SHA-1")
        .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
    String response = "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n"
        + "Sec-WebSocket-Accept: " + Base64.getEncoder().encodeToString(digest) + "\\r\\n\\r\\n";
    s.getOutputStream().write(response.getBytes(StandardCharsets.US_ASCII));
    return request;
  }

  static Socket accept(ServerSocket server) throws Exception {
    server.setSoTimeout(5000);
    return server.accept();
  }

  static boolean failed = false;

  static void check(String name, boolean ok, String detail) {
    System.out.println((ok ? "ok " : "FAIL ") + name + (ok ? "" : ": " + detail));
    failed |= !ok;
  }

  public static void main(String[] args) throws Exception {
    // A 64-bit length with the reserved high bit set fails the connection; it is not allocated.
    try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
      TnWebSocket.open(1, "ws://127.0.0.1:" + server.getLocalPort() + "/", "");
      try (Socket s = accept(server)) {
        upgrade(s, true);
        next(1, "open");
        s.getOutputStream().write(new byte[] {(byte) 0x82, 0x7f, (byte) 0x80, 0, 0, 0, 0x7f, -1, -1, -1});
        String closed = next(1, "closed");
        check("huge-length", closed.startsWith("closed 1006 false WebSocket protocol error"), closed);
      }
    }

    // close() after the peer's close frame keeps the clean close, not a 1006 failure. The
    // client's answer waits behind an 8 MiB send the peer never reads, holding the window open.
    try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
      TnWebSocket.open(2, "ws://127.0.0.1:" + server.getLocalPort() + "/", "");
      try (Socket s = accept(server)) {
        s.setReceiveBufferSize(4096);
        upgrade(s, true);
        next(2, "open");
        TnWebSocket.send(2, new byte[8 * 1024 * 1024], false);
        Thread.sleep(200);
        s.getOutputStream().write(new byte[] {(byte) 0x88, 0x02, 0x0f, (byte) 0xa2});
        java.lang.reflect.Field closeSent = TnWebSocket.class.getDeclaredField("closeSent");
        closeSent.setAccessible(true);
        Object ws = ((Map<?, ?>) field("OPEN")).get(2);
        long end = System.currentTimeMillis() + 3000;
        while (ws != null && !(boolean) closeSent.get(ws) && System.currentTimeMillis() < end) Thread.onSpinWait();
        TnWebSocket.close(2, 1000, "");
        String closed = next(2, "closed");
        check("close-after-peer-close", closed.startsWith("closed 4002 true"), closed);
      }
    }

    // close() during the upgrade closes the connection at once instead of leaking it.
    try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
      TnWebSocket.open(3, "ws://127.0.0.1:" + server.getLocalPort() + "/", "");
      try (Socket s = accept(server)) {
        upgrade(s, false);
        TnWebSocket.close(3, 1000, "");
        String closed = next(3, "closed");
        s.setSoTimeout(3000);
        int read;
        try {
          read = s.getInputStream().read();
        } catch (SocketTimeoutException e) {
          read = -2;
        }
        check("close-during-upgrade", closed.startsWith("closed 1006 false") && read == -1,
            closed + ", peer read " + (read == -2 ? "timed out: the client kept the socket" : read));
      }
    }

    // An IPv6 literal keeps one pair of brackets in the Host header.
    InetAddress v6 = InetAddress.getByName("::1");
    try (ServerSocket server = new ServerSocket(0, 1, v6)) {
      TnWebSocket.open(4, "ws://[::1]:" + server.getLocalPort() + "/", "");
      try (Socket s = accept(server)) {
        String request = upgrade(s, true);
        String host = request.replaceAll("(?s).*\\r\\nHost: ([^\\r]+).*", "$1");
        check("ipv6-host", host.equals("[::1]:" + server.getLocalPort()), host);
        TnWebSocket.closeAll();
      }
    } catch (SocketException e) {
      System.out.println("ok ipv6-host (no IPv6 loopback here: " + e.getMessage() + ")");
    }

    System.out.println(failed ? "tn websocket java probe failed" : "tn websocket java probe passed");
    System.exit(failed ? 1 : 0);
  }

  static Object field(String name) throws Exception {
    java.lang.reflect.Field f = TnWebSocket.class.getDeclaredField(name);
    f.setAccessible(true);
    return f.get(null);
  }
}
`;

function runProbe() {
  const root = makeTempDirSync('threenative-tn-websocket-');
  roots.push(root);
  let client = readFileSync(
    new URL('../android/app/src/main/java/com/mystral/engine/TnWebSocket.java', import.meta.url),
    'utf8',
  );
  for (const [declaration, body] of Object.entries(NATIVES)) {
    // Fails closed: a renamed native must break here, not leave a stale copy under test.
    assert.equal(client.split(declaration).length - 1, 1, `expected one native: ${declaration}`);
    client = client.replace(declaration, body);
  }
  assert.doesNotMatch(client, /\bnative\b\s+\w+\s+\w+\(/u);
  const sources = {
    'com/threenative/runtime/TnWebSocket.java': client,
    'com/threenative/runtime/Probe.java': PROBE,
    'android/util/Base64.java': `package android.util;
public final class Base64 {
  public static final int NO_WRAP = 2;
  public static String encodeToString(byte[] input, int flags) {
    return java.util.Base64.getEncoder().encodeToString(input);
  }
}
`,
    'android/security/NetworkSecurityPolicy.java': `package android.security;
public final class NetworkSecurityPolicy {
  public static NetworkSecurityPolicy getInstance() { return new NetworkSecurityPolicy(); }
  public boolean isCleartextTrafficPermitted(String host) { return true; }
}
`,
  };
  const files = [];
  for (const [relative, source] of Object.entries(sources)) {
    const file = join(root, 'src', relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
    files.push(file);
  }
  const classes = join(root, 'classes');
  execFileSync('javac', ['-d', classes, ...files], { stdio: 'pipe' });
  // A small heap makes an attempted 2 GiB frame allocation fail loudly.
  return execFileSync('java', ['-Xmx128m', '-cp', classes, 'com.threenative.runtime.Probe'], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 60_000,
  });
}

test('Android WebSocket client: frame guards, close races and the IPv6 Host header', () => {
  let output;
  try {
    output = runProbe();
  } catch (error) {
    output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
  }
  assert.match(output, /tn websocket java probe passed/u, output);
});
