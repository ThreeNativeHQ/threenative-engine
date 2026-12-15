package com.threenative.runtime;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Android half of the host's streamed `fetch` (PRD-979): one HTTP(S) transfer per id, read on
 * a pooled worker thread and handed to the native stream queue in `async_http_client.cpp`.
 *
 * Backpressure lives on the native side: `nativeData` blocks this thread while the stream already
 * holds a full chunk nobody pulled, so the socket stops being read and the server sees TCP flow
 * control. `cancel` disconnects, which also ends a read blocked on a stalled server.
 *
 * `HttpURLConnection` keeps the platform's TLS verification and network-security policy, follows
 * same-protocol redirects, and sends no cookies (no `CookieHandler` is installed) and no
 * credentials (no `Authenticator`).
 */
final class TnHttpStream {
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    /** A transfer that delivers nothing for this long fails, like the desktop low-speed limit. */
    private static final int READ_TIMEOUT_MS = 60_000;
    private static final int READ_BYTES = 16 * 1024;

    private static final ExecutorService POOL = Executors.newCachedThreadPool(runnable -> {
        Thread thread = new Thread(runnable, "tn-http");
        thread.setDaemon(true);
        return thread;
    });
    private static final Map<Integer, HttpURLConnection> OPEN = new ConcurrentHashMap<>();
    private static final Set<Integer> CANCELLED = ConcurrentHashMap.newKeySet();

    private TnHttpStream() {}

    static native void nativeHead(int id, int status, String url, String[] headers);

    /** Returns false once the native side cancelled or dropped the stream. */
    static native boolean nativeData(int id, byte[] data, int length);

    static native void nativeEnd(int id, String error);

    static void open(int id, String method, String url, String[] headers, byte[] body) {
        POOL.execute(() -> run(id, method, url, headers, body));
    }

    static void cancel(int id) {
        CANCELLED.add(id);
        HttpURLConnection connection = OPEN.remove(id);
        if (connection != null) connection.disconnect();
    }

    private static void run(int id, String method, String url, String[] headers, byte[] body) {
        HttpURLConnection connection = null;
        String error = "";
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            OPEN.put(id, connection);
            // A cancel that came before the connection was registered above.
            if (CANCELLED.contains(id)) return;
            connection.setRequestMethod(method);
            connection.setInstanceFollowRedirects(true);
            connection.setUseCaches(false);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            for (int index = 0; index + 1 < headers.length; index += 2) {
                connection.setRequestProperty(headers[index], headers[index + 1]);
            }
            if (body != null && body.length > 0) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body);
                }
            }
            int status = connection.getResponseCode();
            List<String> pairs = new ArrayList<>();
            for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                if (entry.getKey() == null || entry.getValue() == null) continue;
                pairs.add(entry.getKey().toLowerCase(Locale.ROOT));
                pairs.add(String.join(", ", entry.getValue()));
            }
            nativeHead(id, status, connection.getURL().toString(), pairs.toArray(new String[0]));
            InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (input == null) return;
            try (InputStream stream = input) {
                byte[] buffer = new byte[READ_BYTES];
                int read;
                while ((read = stream.read(buffer)) >= 0) {
                    if (read > 0 && !nativeData(id, buffer, read)) return;
                }
            }
        } catch (Exception exception) {
            if (!CANCELLED.contains(id)) {
                error = exception.getClass().getSimpleName() + ": " + redact(exception.getMessage(), url);
            }
        } finally {
            OPEN.remove(id);
            if (connection != null) connection.disconnect();
            if (!CANCELLED.remove(id)) nativeEnd(id, error);
        }
    }

    /** Errors name the host, never the query string. */
    private static String redact(String message, String url) {
        if (message == null) return "transfer failed";
        int query = url.indexOf('?');
        return query < 0 ? message : message.replace(url.substring(query), "?…");
    }
}
