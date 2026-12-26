/**
 * Async HTTP Client Implementation
 *
 * Uses curl_multi API with libuv for non-blocking HTTP requests.
 * Socket events are monitored via uv_poll_t, timeouts via uv_timer_t.
 *
 * IMPORTANT: Callbacks are queued and processed separately via processCompletedRequests()
 * to ensure they run safely on the main thread, not from within libuv callbacks.
 */

#include "mystral/http/async_http_client.h"
#include "mystral/async/event_loop.h"
#include <algorithm>
#include <cctype>
#include <iostream>
#include <unordered_map>
#include <queue>
#include <mutex>
#include <cstring>
#include <cstdlib>

// Only compile the full implementation when both libuv and curl are available
#if defined(MYSTRAL_HAS_LIBUV) && !defined(MYSTRAL_HTTP_FOUNDATION) && !defined(MYSTRAL_HTTP_ANDROID)

#include <curl/curl.h>

namespace mystral {
namespace http {

// Forward declare Impl for SocketContext
struct AsyncHttpClientImpl;

/**
 * Completed request ready for callback invocation
 */
struct CompletedRequest {
    AsyncHttpCallback callback;
    HttpResponse response;
};

/**
 * Context for each HTTP request
 */
struct RequestContext {
    CURL* easy = nullptr;
    AsyncHttpCallback callback;
    HttpResponse response;
    struct curl_slist* headerList = nullptr;
    std::vector<uint8_t> postData;  // Keep POST data alive

    ~RequestContext() {
        if (headerList) {
            curl_slist_free_all(headerList);
        }
        // Note: easy handle is cleaned up by curl_multi_remove_handle
    }
};

/**
 * A streamed request (PRD-979). Lives in `AsyncHttpClientImpl::streams` until its `End` event is
 * delivered or it is cancelled; `easy` is null once curl is done with the transfer.
 */
struct StreamContext {
    uint32_t id = 0;
    CURL* easy = nullptr;
    struct curl_slist* headerList = nullptr;
    std::vector<uint8_t> postData;
    std::shared_ptr<HttpStreamCallback> callback;
    HttpResponse head;
    bool headReady = false;
    bool headSent = false;
    std::vector<uint8_t> pending;
    bool wanted = false;
    bool unbounded = false;
    bool paused = false;
    bool done = false;
    bool cancelled = false;
    std::string error;

    ~StreamContext() {
        if (headerList) curl_slist_free_all(headerList);
    }
};

/**
 * Context for each socket being monitored
 */
struct SocketContext {
    uv_poll_t poll;
    curl_socket_t sockfd;
    AsyncHttpClientImpl* impl;

    SocketContext() {
        memset(&poll, 0, sizeof(poll));
    }
};

/**
 * Internal implementation hiding curl/libuv details
 * Named AsyncHttpClientImpl to be accessible from callbacks
 */
struct AsyncHttpClientImpl {
    CURLM* multiHandle = nullptr;
    uv_timer_t timeoutTimer;
    bool initialized = false;
    int activeRequests = 0;
    bool shuttingDown = false;

    // Map from socket fd to SocketContext
    std::unordered_map<curl_socket_t, std::unique_ptr<SocketContext>> sockets;

    // Map from CURL easy handle to RequestContext
    std::unordered_map<CURL*, std::unique_ptr<RequestContext>> requests;

    // Queue of completed requests waiting for callback invocation
    // This allows callbacks to be invoked safely from the main thread
    std::queue<CompletedRequest> completedQueue;

    std::unordered_map<uint32_t, std::unique_ptr<StreamContext>> streams;
    std::unordered_map<CURL*, StreamContext*> streamByEasy;
    uint32_t nextStreamId = 1;

    /** Take the transfer off curl now: the server sees the connection close. */
    void releaseEasy(StreamContext& ctx) {
        if (!ctx.easy) return;
        streamByEasy.erase(ctx.easy);
        curl_multi_remove_handle(multiHandle, ctx.easy);
        curl_easy_cleanup(ctx.easy);
        ctx.easy = nullptr;
    }

    void finishStream(CURL* easy, CURLcode result) {
        auto it = streamByEasy.find(easy);
        if (it == streamByEasy.end()) return;
        StreamContext& ctx = *it->second;
        if (result != CURLE_OK) ctx.error = curl_easy_strerror(result);
        if (!ctx.headReady && result == CURLE_OK) {
            long httpCode = 0;
            curl_easy_getinfo(easy, CURLINFO_RESPONSE_CODE, &httpCode);
            ctx.head.status = static_cast<int>(httpCode);
            ctx.head.ok = httpCode >= 200 && httpCode < 300;
            char* finalUrl = nullptr;
            curl_easy_getinfo(easy, CURLINFO_EFFECTIVE_URL, &finalUrl);
            if (finalUrl) ctx.head.url = finalUrl;
            ctx.headReady = true;
        }
        ctx.done = true;
        releaseEasy(ctx);
    }

    AsyncHttpClientImpl() {
        // Zero-initialize the timer
        memset(&timeoutTimer, 0, sizeof(timeoutTimer));
    }

    // Check for completed transfers and queue them
    void checkCompletedTransfers() {
        if (!multiHandle) return;

        CURLMsg* msg;
        int msgsLeft;
        while ((msg = curl_multi_info_read(multiHandle, &msgsLeft))) {
            if (msg->msg == CURLMSG_DONE) {
                CURL* easy = msg->easy_handle;
                CURLcode result = msg->data.result;

                if (streamByEasy.count(easy) != 0) {
                    finishStream(easy, result);
                    continue;
                }
                auto it = requests.find(easy);
                if (it != requests.end()) {
                    auto& ctx = it->second;

                    if (result == CURLE_OK) {
                        long httpCode = 0;
                        curl_easy_getinfo(easy, CURLINFO_RESPONSE_CODE, &httpCode);
                        ctx->response.status = static_cast<int>(httpCode);
                        ctx->response.ok = (httpCode >= 200 && httpCode < 300);

                        char* finalUrl = nullptr;
                        curl_easy_getinfo(easy, CURLINFO_EFFECTIVE_URL, &finalUrl);
                        if (finalUrl) {
                            ctx->response.url = finalUrl;
                        }
                    } else {
                        ctx->response.ok = false;
                        ctx->response.error = curl_easy_strerror(result);
                    }

                    // Queue the completed request for callback invocation
                    completedQueue.push({
                        std::move(ctx->callback),
                        std::move(ctx->response)
                    });

                    // Clean up
                    curl_multi_remove_handle(multiHandle, easy);
                    curl_easy_cleanup(easy);
                    requests.erase(it);
                    activeRequests--;
                }
            }
        }
    }
};

// Alias for the pimpl pattern
struct AsyncHttpClient::Impl : public AsyncHttpClientImpl {};

// ============================================================================
// CURL Callbacks
// ============================================================================

/**
 * CURL write callback - accumulates response data
 */
static size_t writeCallback(void* contents, size_t size, size_t nmemb, void* userp) {
    size_t realSize = size * nmemb;
    auto* ctx = static_cast<RequestContext*>(userp);

    const uint8_t* data = static_cast<const uint8_t*>(contents);
    ctx->response.data.insert(ctx->response.data.end(), data, data + realSize);

    return realSize;
}

/**
 * CURL header callback - captures response headers
 */
static size_t headerCallback(char* buffer, size_t size, size_t nitems, void* userdata) {
    size_t realSize = size * nitems;
    auto* ctx = static_cast<RequestContext*>(userdata);

    std::string line(buffer, realSize);

    // Parse header line
    size_t colonPos = line.find(':');
    if (colonPos != std::string::npos) {
        std::string key = line.substr(0, colonPos);
        std::string value = line.substr(colonPos + 1);

        // Trim whitespace
        while (!key.empty() && (key.back() == ' ' || key.back() == '\t')) key.pop_back();
        while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) value.erase(0, 1);
        while (!value.empty() && (value.back() == '\r' || value.back() == '\n')) value.pop_back();

        // Convert key to lowercase for consistent access
        for (char& c : key) c = std::tolower(c);

        ctx->response.headers[key] = value;
    }

    return realSize;
}

/** The final response's status and url, once its headers are complete. */
static void markStreamHead(StreamContext* ctx) {
    if (ctx->headReady || !ctx->easy) return;
    long httpCode = 0;
    curl_easy_getinfo(ctx->easy, CURLINFO_RESPONSE_CODE, &httpCode);
    ctx->head.status = static_cast<int>(httpCode);
    ctx->head.ok = httpCode >= 200 && httpCode < 300;
    char* finalUrl = nullptr;
    curl_easy_getinfo(ctx->easy, CURLINFO_EFFECTIVE_URL, &finalUrl);
    if (finalUrl) ctx->head.url = finalUrl;
    ctx->headReady = true;
}

/**
 * Body bytes of a streamed request: buffered up to one chunk, then the transfer pauses. curl keeps
 * the refused bytes and offers them again after `curl_easy_pause(CURLPAUSE_CONT)`.
 */
static size_t streamWriteCallback(void* contents, size_t size, size_t nmemb, void* userp) {
    const size_t realSize = size * nmemb;
    auto* ctx = static_cast<StreamContext*>(userp);
    if (ctx->cancelled) return 0;
    markStreamHead(ctx);
    if (!ctx->unbounded && ctx->pending.size() >= AsyncHttpClient::kStreamChunkBytes) {
        ctx->paused = true;
        return CURL_WRITEFUNC_PAUSE;
    }
    const uint8_t* data = static_cast<const uint8_t*>(contents);
    ctx->pending.insert(ctx->pending.end(), data, data + realSize);
    return realSize;
}

/**
 * Headers of a streamed request. A redirect's headers are dropped when the next status line
 * starts; the blank line that ends a final (non-1xx, non-followed) response marks the head ready,
 * so a server that sends headers and then holds the body still answers `fetch`.
 */
static size_t streamHeaderCallback(char* buffer, size_t size, size_t nitems, void* userdata) {
    const size_t realSize = size * nitems;
    auto* ctx = static_cast<StreamContext*>(userdata);
    std::string line(buffer, realSize);
    if (line.rfind("HTTP/", 0) == 0) {
        ctx->head.headers.clear();
        return realSize;
    }
    if (line == "\r\n" || line == "\n") {
        long httpCode = 0;
        curl_easy_getinfo(ctx->easy, CURLINFO_RESPONSE_CODE, &httpCode);
        const bool followed = httpCode >= 300 && httpCode < 400 && ctx->head.headers.count("location") != 0;
        if (httpCode >= 200 && !followed) markStreamHead(ctx);
        return realSize;
    }
    size_t colonPos = line.find(':');
    if (colonPos != std::string::npos) {
        std::string key = line.substr(0, colonPos);
        std::string value = line.substr(colonPos + 1);
        while (!key.empty() && (key.back() == ' ' || key.back() == '\t')) key.pop_back();
        while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) value.erase(0, 1);
        while (!value.empty() && (value.back() == '\r' || value.back() == '\n')) value.pop_back();
        for (char& c : key) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        ctx->head.headers[key] = value;
    }
    return realSize;
}

// ============================================================================
// libuv Callbacks
// ============================================================================

/**
 * Called when libuv detects socket activity
 */
static void onPollCallback(uv_poll_t* handle, int status, int events) {
    auto* sockCtx = static_cast<SocketContext*>(handle->data);
    if (!sockCtx || !sockCtx->impl) return;

    auto* impl = sockCtx->impl;

    int flags = 0;
    if (events & UV_READABLE) flags |= CURL_CSELECT_IN;
    if (events & UV_WRITABLE) flags |= CURL_CSELECT_OUT;
    if (status < 0) flags |= CURL_CSELECT_ERR;

    int runningHandles = 0;
    curl_multi_socket_action(impl->multiHandle, sockCtx->sockfd, flags, &runningHandles);

    // Check for completed transfers and queue them (don't invoke callbacks here)
    impl->checkCompletedTransfers();
}

/**
 * Called when the curl timeout timer fires
 */
static void onTimeoutCallback(uv_timer_t* handle) {
    auto* impl = static_cast<AsyncHttpClientImpl*>(handle->data);
    if (!impl || !impl->multiHandle) return;

    int runningHandles = 0;
    curl_multi_socket_action(impl->multiHandle, CURL_SOCKET_TIMEOUT, 0, &runningHandles);

    // Check for completed transfers and queue them (don't invoke callbacks here)
    impl->checkCompletedTransfers();
}

/**
 * Close callback for socket poll handles - frees the socket context
 * IMPORTANT: uv_close is async, so we must wait for this callback before freeing memory
 */
static void onPollCloseCallback(uv_handle_t* handle) {
    auto* sockCtx = static_cast<SocketContext*>(handle->data);
    delete sockCtx;
}

/**
 * CURL socket callback - called when curl wants to add/remove/modify socket monitoring
 */
static int socketCallback(CURL* easy, curl_socket_t s, int what, void* userp, void* socketp) {
    auto* impl = static_cast<AsyncHttpClientImpl*>(userp);
    if (!impl) return 0;

    uv_loop_t* loop = async::EventLoop::instance().handle();
    if (!loop) return 0;

    if (what == CURL_POLL_REMOVE) {
        // Stop monitoring this socket
        auto it = impl->sockets.find(s);
        if (it != impl->sockets.end()) {
            uv_poll_stop(&it->second->poll);
            // Release ownership from the map but don't delete - the close callback will do that
            SocketContext* sockCtx = it->second.release();
            impl->sockets.erase(it);
            // uv_close is async - the close callback will delete the context
            uv_close(reinterpret_cast<uv_handle_t*>(&sockCtx->poll), onPollCloseCallback);
        }
    } else {
        // Start or modify socket monitoring
        int events = 0;
        if (what & CURL_POLL_IN) events |= UV_READABLE;
        if (what & CURL_POLL_OUT) events |= UV_WRITABLE;

        auto it = impl->sockets.find(s);
        if (it == impl->sockets.end()) {
            // New socket - create poll handle
            auto sockCtx = std::make_unique<SocketContext>();
            sockCtx->sockfd = s;
            sockCtx->impl = impl;
            sockCtx->poll.data = sockCtx.get();

            uv_poll_init_socket(loop, &sockCtx->poll, s);
            uv_poll_start(&sockCtx->poll, events, onPollCallback);

            curl_multi_assign(impl->multiHandle, s, sockCtx.get());
            impl->sockets[s] = std::move(sockCtx);
        } else {
            // Existing socket - update events
            uv_poll_start(&it->second->poll, events, onPollCallback);
        }
    }

    return 0;
}

/**
 * CURL timer callback - called when curl needs a timeout
 */
static int timerCallback(CURLM* multi, long timeout_ms, void* userp) {
    auto* impl = static_cast<AsyncHttpClientImpl*>(userp);
    if (!impl) return 0;

    if (timeout_ms < 0) {
        // Cancel timeout
        uv_timer_stop(&impl->timeoutTimer);
    } else {
        // Set or update timeout
        // A timeout of 0 means call curl immediately
        uv_timer_start(&impl->timeoutTimer, onTimeoutCallback,
                       timeout_ms == 0 ? 1 : timeout_ms, 0);
    }

    return 0;
}

// ============================================================================
// AsyncHttpClient Implementation
// ============================================================================

AsyncHttpClient& AsyncHttpClient::instance() {
    static AsyncHttpClient instance;
    return instance;
}

AsyncHttpClient::AsyncHttpClient() : impl_(std::make_unique<Impl>()) {}

AsyncHttpClient::~AsyncHttpClient() {
    shutdown();
}

void AsyncHttpClient::init() {
    if (impl_->initialized) return;

    uv_loop_t* loop = async::EventLoop::instance().handle();
    if (!loop) {
        std::cerr << "[AsyncHttp] Cannot initialize: EventLoop not available" << std::endl;
        return;
    }

    // Initialize curl globally (thread-safe in modern curl)
    curl_global_init(CURL_GLOBAL_DEFAULT);

    // Create multi handle
    impl_->multiHandle = curl_multi_init();
    if (!impl_->multiHandle) {
        std::cerr << "[AsyncHttp] Failed to create curl multi handle" << std::endl;
        return;
    }

    // Set up socket callback
    curl_multi_setopt(impl_->multiHandle, CURLMOPT_SOCKETFUNCTION, socketCallback);
    curl_multi_setopt(impl_->multiHandle, CURLMOPT_SOCKETDATA, impl_.get());

    // Set up timer callback
    curl_multi_setopt(impl_->multiHandle, CURLMOPT_TIMERFUNCTION, timerCallback);
    curl_multi_setopt(impl_->multiHandle, CURLMOPT_TIMERDATA, impl_.get());

    // Initialize the timeout timer
    uv_timer_init(loop, &impl_->timeoutTimer);
    impl_->timeoutTimer.data = impl_.get();

    impl_->initialized = true;
    std::cout << "[AsyncHttp] Initialized with curl_multi + libuv" << std::endl;
}

void AsyncHttpClient::shutdown() {
    if (!impl_->initialized) return;
    // A cancel callback may retry. Nothing can run that retry, and answering it here would recurse.
    impl_->shuttingDown = true;

    // Cancel all pending requests
    for (auto& [easy, ctx] : impl_->requests) {
        if (ctx->callback) {
            ctx->response.ok = false;
            ctx->response.error = "Request cancelled: shutdown";
            // Queue for callback invocation
            impl_->completedQueue.push({
                std::move(ctx->callback),
                std::move(ctx->response)
            });
        }
        curl_multi_remove_handle(impl_->multiHandle, easy);
        curl_easy_cleanup(easy);
    }
    impl_->requests.clear();
    for (auto& [id, stream] : impl_->streams) impl_->releaseEasy(*stream);
    impl_->streams.clear();

    // Process any remaining callbacks
    while (!impl_->completedQueue.empty()) {
        auto& completed = impl_->completedQueue.front();
        if (completed.callback) {
            completed.callback(std::move(completed.response));
        }
        impl_->completedQueue.pop();
    }

    // Close all socket handles
    for (auto& [fd, sockCtx] : impl_->sockets) {
        uv_poll_stop(&sockCtx->poll);
        // The loop holds the handle until EventLoop drains it: the close callback frees it.
        uv_close(reinterpret_cast<uv_handle_t*>(&sockCtx.release()->poll), onPollCloseCallback);
    }
    impl_->sockets.clear();

    // Stop and close the timer
    uv_timer_stop(&impl_->timeoutTimer);
    uv_close(reinterpret_cast<uv_handle_t*>(&impl_->timeoutTimer), nullptr);

    // Clean up curl multi handle
    if (impl_->multiHandle) {
        curl_multi_cleanup(impl_->multiHandle);
        impl_->multiHandle = nullptr;
    }

    curl_global_cleanup();

    impl_->initialized = false;
    impl_->activeRequests = 0;
    impl_->shuttingDown = false;
    std::cout << "[AsyncHttp] Shutdown complete" << std::endl;
}

bool AsyncHttpClient::isReady() const {
    return impl_->initialized;
}

void AsyncHttpClient::get(const std::string& url,
                          AsyncHttpCallback callback,
                          const HttpOptions& options) {
    request("GET", url, {}, std::move(callback), options);
}

void AsyncHttpClient::post(const std::string& url,
                           const std::vector<uint8_t>& body,
                           AsyncHttpCallback callback,
                           const HttpOptions& options) {
    request("POST", url, body, std::move(callback), options);
}

void AsyncHttpClient::request(const std::string& method,
                              const std::string& url,
                              const std::vector<uint8_t>& body,
                              AsyncHttpCallback callback,
                              const HttpOptions& options) {
    if (impl_->shuttingDown) return;
    // Auto-initialize if needed
    if (!impl_->initialized) {
        init();
    }

    if (!impl_->initialized || !impl_->multiHandle) {
        HttpResponse response;
        response.ok = false;
        response.error = "AsyncHttpClient not initialized";
        if (callback) callback(std::move(response));
        return;
    }

    // Create easy handle for this request
    CURL* easy = curl_easy_init();
    if (!easy) {
        HttpResponse response;
        response.ok = false;
        response.error = "Failed to create CURL handle";
        if (callback) callback(std::move(response));
        return;
    }

    // Create request context
    auto ctx = std::make_unique<RequestContext>();
    ctx->easy = easy;
    ctx->callback = std::move(callback);

    // Set URL
    curl_easy_setopt(easy, CURLOPT_URL, url.c_str());

    // Set method and body
    if (method == "POST") {
        curl_easy_setopt(easy, CURLOPT_POST, 1L);
        if (!body.empty()) {
            ctx->postData = body;  // Keep data alive
            curl_easy_setopt(easy, CURLOPT_POSTFIELDS, ctx->postData.data());
            curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE, (long)ctx->postData.size());
        }
    } else if (method == "PUT") {
        curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, "PUT");
        if (!body.empty()) {
            ctx->postData = body;
            curl_easy_setopt(easy, CURLOPT_POSTFIELDS, ctx->postData.data());
            curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE, (long)ctx->postData.size());
        }
    } else if (method == "DELETE") {
        curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, "DELETE");
    }

    // Set write callback
    curl_easy_setopt(easy, CURLOPT_WRITEFUNCTION, writeCallback);
    curl_easy_setopt(easy, CURLOPT_WRITEDATA, ctx.get());

    // Set header callback
    curl_easy_setopt(easy, CURLOPT_HEADERFUNCTION, headerCallback);
    curl_easy_setopt(easy, CURLOPT_HEADERDATA, ctx.get());

    // Enable automatic decompression
    curl_easy_setopt(easy, CURLOPT_ACCEPT_ENCODING, "");

    // Follow redirects
    curl_easy_setopt(easy, CURLOPT_FOLLOWLOCATION, 1L);
    curl_easy_setopt(easy, CURLOPT_MAXREDIRS, 10L);

    // Timeouts
    curl_easy_setopt(easy, CURLOPT_TIMEOUT, options.timeout > 0 ? options.timeout : 30L);
    curl_easy_setopt(easy, CURLOPT_CONNECTTIMEOUT, 10L);

    // SSL
    curl_easy_setopt(easy, CURLOPT_SSL_VERIFYPEER, options.verifySSL ? 1L : 0L);
    curl_easy_setopt(easy, CURLOPT_SSL_VERIFYHOST, options.verifySSL ? 2L : 0L);
    const char* trustFile = std::getenv("SSL_CERT_FILE");
    if (trustFile != nullptr && trustFile[0] != '\0') {
        curl_easy_setopt(easy, CURLOPT_CAINFO, trustFile);
    }

    // Custom headers
    for (const auto& [key, value] : options.headers) {
        std::string header = key + ": " + value;
        ctx->headerList = curl_slist_append(ctx->headerList, header.c_str());
    }
    if (ctx->headerList) {
        curl_easy_setopt(easy, CURLOPT_HTTPHEADER, ctx->headerList);
    }

    // User agent
    curl_easy_setopt(easy, CURLOPT_USERAGENT, "MystralRuntime/0.1 (async)");

    // Store the context
    impl_->requests[easy] = std::move(ctx);
    impl_->activeRequests++;

    // Add to multi handle - this starts the request
    curl_multi_add_handle(impl_->multiHandle, easy);

    // Kick off the request immediately
    int runningHandles = 0;
    curl_multi_socket_action(impl_->multiHandle, CURL_SOCKET_TIMEOUT, 0, &runningHandles);
}

uint32_t AsyncHttpClient::openStream(const std::string& method,
                                     const std::string& url,
                                     const std::vector<uint8_t>& body,
                                     HttpStreamCallback callback,
                                     const HttpOptions& options) {
    if (impl_->shuttingDown) return 0;
    if (!impl_->initialized) init();
    auto ctx = std::make_unique<StreamContext>();
    ctx->id = impl_->nextStreamId++;
    ctx->callback = std::make_shared<HttpStreamCallback>(std::move(callback));
    const uint32_t id = ctx->id;
    CURL* easy = impl_->initialized && impl_->multiHandle ? curl_easy_init() : nullptr;
    if (!easy) {
        ctx->done = true;
        ctx->error = impl_->initialized ? "Failed to create CURL handle" : "AsyncHttpClient not initialized";
        impl_->streams[id] = std::move(ctx);
        return id;
    }
    ctx->easy = easy;
    curl_easy_setopt(easy, CURLOPT_URL, url.c_str());
    if (method == "POST" || method == "PUT") {
        if (method == "POST") curl_easy_setopt(easy, CURLOPT_POST, 1L);
        else curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, "PUT");
        if (!body.empty()) {
            ctx->postData = body;
            curl_easy_setopt(easy, CURLOPT_POSTFIELDS, ctx->postData.data());
            curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE, static_cast<long>(ctx->postData.size()));
        }
    } else if (method == "DELETE") {
        curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, "DELETE");
    }
    curl_easy_setopt(easy, CURLOPT_WRITEFUNCTION, streamWriteCallback);
    curl_easy_setopt(easy, CURLOPT_WRITEDATA, ctx.get());
    curl_easy_setopt(easy, CURLOPT_HEADERFUNCTION, streamHeaderCallback);
    curl_easy_setopt(easy, CURLOPT_HEADERDATA, ctx.get());
    curl_easy_setopt(easy, CURLOPT_ACCEPT_ENCODING, "");
    curl_easy_setopt(easy, CURLOPT_FOLLOWLOCATION, 1L);
    curl_easy_setopt(easy, CURLOPT_MAXREDIRS, 10L);
    // No CURLOPT_TIMEOUT: a streamed body lasts as long as the song. A dead peer is caught by the
    // connect timeout and by the low-speed limit, which curl does not apply while we pause it.
    curl_easy_setopt(easy, CURLOPT_CONNECTTIMEOUT, 10L);
    curl_easy_setopt(easy, CURLOPT_LOW_SPEED_LIMIT, 1L);
    curl_easy_setopt(easy, CURLOPT_LOW_SPEED_TIME, 60L);
    curl_easy_setopt(easy, CURLOPT_SSL_VERIFYPEER, options.verifySSL ? 1L : 0L);
    curl_easy_setopt(easy, CURLOPT_SSL_VERIFYHOST, options.verifySSL ? 2L : 0L);
    const char* trustFile = std::getenv("SSL_CERT_FILE");
    if (trustFile != nullptr && trustFile[0] != '\0') curl_easy_setopt(easy, CURLOPT_CAINFO, trustFile);
    for (const auto& [key, value] : options.headers) {
        std::string header = key + ": " + value;
        ctx->headerList = curl_slist_append(ctx->headerList, header.c_str());
    }
    if (ctx->headerList) curl_easy_setopt(easy, CURLOPT_HTTPHEADER, ctx->headerList);
    curl_easy_setopt(easy, CURLOPT_USERAGENT, "MystralRuntime/0.1 (async)");
    impl_->streamByEasy[easy] = ctx.get();
    impl_->streams[id] = std::move(ctx);
    curl_multi_add_handle(impl_->multiHandle, easy);
    int runningHandles = 0;
    curl_multi_socket_action(impl_->multiHandle, CURL_SOCKET_TIMEOUT, 0, &runningHandles);
    return id;
}

void AsyncHttpClient::pullStream(uint32_t id, bool unbounded) {
    auto it = impl_->streams.find(id);
    if (it == impl_->streams.end() || it->second->cancelled) return;
    it->second->wanted = true;
    it->second->unbounded = it->second->unbounded || unbounded;
}

void AsyncHttpClient::cancelStream(uint32_t id) {
    auto it = impl_->streams.find(id);
    if (it == impl_->streams.end()) return;
    StreamContext& ctx = *it->second;
    ctx.cancelled = true;
    ctx.callback.reset();
    ctx.pending.clear();
    ctx.pending.shrink_to_fit();
    // Erased by the next `processCompletedRequests`, which may be iterating the map right now.
    impl_->releaseEasy(ctx);
}

int AsyncHttpClient::activeStreamCount() const {
    int count = 0;
    for (const auto& [id, stream] : impl_->streams)
        if (!stream->cancelled) count++;
    return count;
}

int AsyncHttpClient::activeRequestCount() const {
    return impl_->activeRequests;
}

/** Collect each stream's due events, then deliver them: a callback may cancel or open streams. */
static bool processStreams(AsyncHttpClientImpl& impl) {
    std::vector<std::pair<std::shared_ptr<HttpStreamCallback>, HttpStreamEvent>> events;
    for (auto it = impl.streams.begin(); it != impl.streams.end();) {
        StreamContext& ctx = *it->second;
        if (ctx.cancelled) {
            it = impl.streams.erase(it);
            continue;
        }
        if (ctx.done && !ctx.headReady) {
            HttpStreamEvent end;
            end.error = ctx.error.empty() ? "no response" : ctx.error;
            events.emplace_back(ctx.callback, std::move(end));
            it = impl.streams.erase(it);
            continue;
        }
        if (ctx.headReady && !ctx.headSent) {
            ctx.headSent = true;
            HttpStreamEvent head;
            head.kind = HttpStreamEvent::Kind::Head;
            head.head = ctx.head;
            events.emplace_back(ctx.callback, std::move(head));
        }
        if (ctx.headSent && ctx.done) {
            // Finished: hand over the rest unasked, so a response nobody reads (a POST whose body
            // the game ignores) does not keep its stream here for the rest of the process. What is
            // left is bounded by one chunk plus one curl write.
            if (!ctx.pending.empty()) {
                HttpStreamEvent data;
                data.kind = HttpStreamEvent::Kind::Data;
                data.data = std::move(ctx.pending);
                events.emplace_back(ctx.callback, std::move(data));
            }
            HttpStreamEvent end;
            end.error = ctx.error;
            events.emplace_back(ctx.callback, std::move(end));
            it = impl.streams.erase(it);
            continue;
        }
        if (ctx.headSent && ctx.wanted) {
            if (!ctx.pending.empty()) {
                const size_t take = ctx.unbounded
                    ? ctx.pending.size()
                    : (std::min)(ctx.pending.size(), AsyncHttpClient::kStreamChunkBytes);
                HttpStreamEvent data;
                data.kind = HttpStreamEvent::Kind::Data;
                data.data.assign(ctx.pending.begin(), ctx.pending.begin() + static_cast<ptrdiff_t>(take));
                ctx.pending.erase(ctx.pending.begin(), ctx.pending.begin() + static_cast<ptrdiff_t>(take));
                ctx.wanted = false;
                events.emplace_back(ctx.callback, std::move(data));
                // Room again: let curl offer what it held back (it may write synchronously here).
                if (ctx.paused && ctx.easy && (ctx.unbounded || ctx.pending.size() < AsyncHttpClient::kStreamChunkBytes)) {
                    ctx.paused = false;
                    curl_easy_pause(ctx.easy, CURLPAUSE_CONT);
                }
            }
        }
        ++it;
    }
    for (auto& [callback, event] : events) {
        if (callback && *callback) (*callback)(std::move(event));
    }
    return !events.empty();
}

bool AsyncHttpClient::processCompletedRequests() {
    if (!impl_->initialized) return false;

    bool hadCallbacks = !impl_->completedQueue.empty();
    hadCallbacks = processStreams(*impl_) || hadCallbacks;

    while (!impl_->completedQueue.empty()) {
        auto completed = std::move(impl_->completedQueue.front());
        impl_->completedQueue.pop();

        if (completed.callback) {
            completed.callback(std::move(completed.response));
        }
    }

    return hadCallbacks;
}

} // namespace http
} // namespace mystral

#elif defined(MYSTRAL_HTTP_ANDROID) && defined(__ANDROID__)

// PRD-979: Android has no curl or libuv. Each transfer runs on a Java worker thread
// (`TnHttpStream.java`, `HttpURLConnection`) and reaches the runtime thread through
// `HttpStreamQueue`, which delivers the same events the desktop curl path does.
#include "mystral/http/http_stream_queue.h"
#include <SDL3/SDL_system.h>
#include <jni.h>

namespace mystral {
namespace http {

namespace {

/** Process-lifetime: Java threads may still report after the client is torn down. */
HttpStreamQueue& androidStreams() {
    static auto* queue = new HttpStreamQueue();
    return *queue;
}

/** Calls `MystralActivity.<name>` on the runtime thread; false when the JVM is unreachable. */
bool callActivity(const char* name, const char* signature, const std::function<void(JNIEnv*, jobject, jmethodID)>& call) {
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

std::string javaString(JNIEnv* env, jstring value) {
    if (value == nullptr) return {};
    const char* chars = env->GetStringUTFChars(value, nullptr);
    std::string text = chars == nullptr ? "" : chars;
    if (chars != nullptr) env->ReleaseStringUTFChars(value, chars);
    return text;
}

}  // namespace

struct AsyncHttpClient::Impl {
    int activeRequests = 0;
};

AsyncHttpClient& AsyncHttpClient::instance() {
    static AsyncHttpClient instance;
    return instance;
}

AsyncHttpClient::AsyncHttpClient() : impl_(std::make_unique<Impl>()) {}
AsyncHttpClient::~AsyncHttpClient() = default;

void AsyncHttpClient::init() {}
void AsyncHttpClient::shutdown() {}
bool AsyncHttpClient::isReady() const { return true; }

void AsyncHttpClient::get(const std::string& url, AsyncHttpCallback callback, const HttpOptions& options) {
    request("GET", url, {}, std::move(callback), options);
}

void AsyncHttpClient::post(const std::string& url,
                           const std::vector<uint8_t>& body,
                           AsyncHttpCallback callback,
                           const HttpOptions& options) {
    request("POST", url, body, std::move(callback), options);
}

// The whole-body request is the stream read unbounded and collected.
void AsyncHttpClient::request(const std::string& method,
                              const std::string& url,
                              const std::vector<uint8_t>& body,
                              AsyncHttpCallback callback,
                              const HttpOptions& options) {
    auto response = std::make_shared<HttpResponse>();
    auto* impl = impl_.get();
    impl->activeRequests++;
    const uint32_t id = openStream(method, url, body,
        [response, impl, callback = std::move(callback)](HttpStreamEvent event) {
            if (event.kind == HttpStreamEvent::Kind::Head) {
                *response = event.head;  // always before any data
            } else if (event.kind == HttpStreamEvent::Kind::Data) {
                response->data.insert(response->data.end(), event.data.begin(), event.data.end());
            } else {
                impl->activeRequests--;
                if (!event.error.empty()) {
                    response->ok = false;
                    response->error = event.error;
                }
                if (callback) callback(std::move(*response));
            }
        },
        options);
    pullStream(id, true);
}

uint32_t AsyncHttpClient::openStream(const std::string& method,
                                     const std::string& url,
                                     const std::vector<uint8_t>& body,
                                     HttpStreamCallback callback,
                                     const HttpOptions& options) {
    HttpStreamQueue& queue = androidStreams();
    const uint32_t id = queue.open(std::move(callback));
    // `verifySSL: false` is not honoured here: the platform's TLS policy always applies.
    const bool started = callActivity("openHttpStream", "(ILjava/lang/String;Ljava/lang/String;[Ljava/lang/String;[B)V",
        [&](JNIEnv* env, jobject activity, jmethodID openMethod) {
            jclass stringType = env->FindClass("java/lang/String");
            jobjectArray headers = env->NewObjectArray(static_cast<jsize>(options.headers.size() * 2), stringType, nullptr);
            jsize index = 0;
            for (const auto& [key, value] : options.headers) {
                jstring k = env->NewStringUTF(key.c_str());
                jstring v = env->NewStringUTF(value.c_str());
                env->SetObjectArrayElement(headers, index++, k);
                env->SetObjectArrayElement(headers, index++, v);
                env->DeleteLocalRef(k);
                env->DeleteLocalRef(v);
            }
            jbyteArray payload = nullptr;
            if (!body.empty()) {
                payload = env->NewByteArray(static_cast<jsize>(body.size()));
                env->SetByteArrayRegion(payload, 0, static_cast<jsize>(body.size()), reinterpret_cast<const jbyte*>(body.data()));
            }
            jstring methodText = env->NewStringUTF(method.c_str());
            jstring urlText = env->NewStringUTF(url.c_str());
            env->CallVoidMethod(activity, openMethod, static_cast<jint>(id), methodText, urlText, headers, payload);
            env->DeleteLocalRef(urlText);
            env->DeleteLocalRef(methodText);
            if (payload != nullptr) env->DeleteLocalRef(payload);
            env->DeleteLocalRef(headers);
            env->DeleteLocalRef(stringType);
        });
    if (!started) queue.end(id, "the Android HTTP bridge is unavailable");
    return id;
}

void AsyncHttpClient::pullStream(uint32_t id, bool unbounded) { androidStreams().pull(id, unbounded); }

void AsyncHttpClient::cancelStream(uint32_t id) {
    if (!androidStreams().cancel(id)) return;
    // Disconnects the transfer, which also ends a read blocked on a stalled server.
    callActivity("cancelHttpStream", "(I)V", [id](JNIEnv* env, jobject activity, jmethodID method) {
        env->CallVoidMethod(activity, method, static_cast<jint>(id));
    });
}

int AsyncHttpClient::activeStreamCount() const { return androidStreams().active(); }
int AsyncHttpClient::activeRequestCount() const { return impl_->activeRequests; }
bool AsyncHttpClient::processCompletedRequests() { return androidStreams().deliver(); }

}  // namespace http
}  // namespace mystral

extern "C" {

JNIEXPORT void JNICALL Java_com_threenative_runtime_TnHttpStream_nativeHead(
    JNIEnv* env, jclass, jint id, jint status, jstring url, jobjectArray headers) {
    mystral::http::HttpResponse head;
    head.status = status;
    head.ok = status >= 200 && status < 300;
    head.url = mystral::http::javaString(env, url);
    const jsize count = headers == nullptr ? 0 : env->GetArrayLength(headers);
    for (jsize index = 0; index + 1 < count; index += 2) {
        auto key = static_cast<jstring>(env->GetObjectArrayElement(headers, index));
        auto value = static_cast<jstring>(env->GetObjectArrayElement(headers, index + 1));
        head.headers[mystral::http::javaString(env, key)] = mystral::http::javaString(env, value);
        env->DeleteLocalRef(key);
        env->DeleteLocalRef(value);
    }
    mystral::http::androidStreams().head(static_cast<uint32_t>(id), std::move(head));
}

JNIEXPORT jboolean JNICALL Java_com_threenative_runtime_TnHttpStream_nativeData(
    JNIEnv* env, jclass, jint id, jbyteArray data, jint length) {
    std::vector<uint8_t> bytes(static_cast<size_t>(length));
    env->GetByteArrayRegion(data, 0, length, reinterpret_cast<jbyte*>(bytes.data()));
    return mystral::http::androidStreams().data(static_cast<uint32_t>(id), bytes.data(), bytes.size())
        ? JNI_TRUE
        : JNI_FALSE;
}

JNIEXPORT void JNICALL Java_com_threenative_runtime_TnHttpStream_nativeEnd(
    JNIEnv* env, jclass, jint id, jstring error) {
    mystral::http::androidStreams().end(static_cast<uint32_t>(id), mystral::http::javaString(env, error));
}

}  // extern "C"

#else // No libuv or mobile platform

// Stub implementation when libuv is not available
namespace mystral {
namespace http {

struct AsyncHttpClient::Impl {
    bool initialized = false;
};

AsyncHttpClient& AsyncHttpClient::instance() {
    static AsyncHttpClient instance;
    return instance;
}

AsyncHttpClient::AsyncHttpClient() : impl_(std::make_unique<Impl>()) {}
AsyncHttpClient::~AsyncHttpClient() = default;

void AsyncHttpClient::init() {
    std::cerr << "[AsyncHttp] Not available (libuv not compiled in)" << std::endl;
}

void AsyncHttpClient::shutdown() {}

bool AsyncHttpClient::isReady() const { return false; }

void AsyncHttpClient::get(const std::string& url,
                          AsyncHttpCallback callback,
                          const HttpOptions& options) {
    HttpResponse response;
    response.ok = false;
    response.error = "Async HTTP not available";
    if (callback) callback(std::move(response));
}

void AsyncHttpClient::post(const std::string& url,
                           const std::vector<uint8_t>& body,
                           AsyncHttpCallback callback,
                           const HttpOptions& options) {
    HttpResponse response;
    response.ok = false;
    response.error = "Async HTTP not available";
    if (callback) callback(std::move(response));
}

void AsyncHttpClient::request(const std::string& method,
                              const std::string& url,
                              const std::vector<uint8_t>& body,
                              AsyncHttpCallback callback,
                              const HttpOptions& options) {
    HttpResponse response;
    response.ok = false;
    response.error = "Async HTTP not available";
    if (callback) callback(std::move(response));
}

uint32_t AsyncHttpClient::openStream(const std::string& method,
                                     const std::string& url,
                                     const std::vector<uint8_t>& body,
                                     HttpStreamCallback callback,
                                     const HttpOptions& options) {
    HttpStreamEvent end;
    end.error = "Async HTTP not available";
    if (callback) callback(std::move(end));
    return 0;
}

void AsyncHttpClient::pullStream(uint32_t, bool) {}
void AsyncHttpClient::cancelStream(uint32_t) {}
int AsyncHttpClient::activeStreamCount() const { return 0; }

int AsyncHttpClient::activeRequestCount() const { return 0; }

bool AsyncHttpClient::processCompletedRequests() { return false; }

} // namespace http
} // namespace mystral

#endif // MYSTRAL_HAS_LIBUV
