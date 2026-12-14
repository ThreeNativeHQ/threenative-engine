/**
 * Async File I/O Implementation
 *
 * Uses libuv's uv_queue_work to perform file reads on a thread pool,
 * keeping the main thread free for rendering.
 *
 * IMPORTANT: Callbacks are queued and processed separately via processCompletedReads()
 * to ensure they run safely on the main thread, not from within libuv callbacks.
 */

#include "mystral/fs/async_file.h"
#include "mystral/async/event_loop.h"
#include <iostream>
#include <fstream>
#include <mutex>

namespace mystral {
namespace fs {

/** `[offset, offset + length)` of the file, clamped to its end; a whole file by default. */
static bool readFileBytes(const std::string& path, uint64_t offset, uint64_t length,
                          std::vector<uint8_t>& data, std::string& error) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file.is_open()) {
        error = "Failed to open file: " + path;
        return false;
    }
    const uint64_t size = static_cast<uint64_t>(file.tellg());
    const uint64_t start = offset < size ? offset : size;
    const uint64_t count = length < size - start ? length : size - start;
    file.seekg(static_cast<std::streamoff>(start), std::ios::beg);
    data.resize(static_cast<size_t>(count));
    if (count > 0 && !file.read(reinterpret_cast<char*>(data.data()), static_cast<std::streamsize>(count))) {
        error = "Failed to read file: " + path;
        return false;
    }
    return true;
}

} // namespace fs
} // namespace mystral

#if defined(MYSTRAL_HAS_LIBUV) && !defined(__ANDROID__) && !defined(IOS)

#include <uv.h>

namespace mystral {
namespace fs {

/**
 * Completed read waiting for callback invocation
 */
struct CompletedRead {
    AsyncFileCallback callback;
    std::vector<uint8_t> data;
    std::string error;
};

/**
 * Global queue for completed reads (accessed from both libuv thread pool and main thread)
 */
static std::queue<CompletedRead> g_completedQueue;
static std::mutex g_queueMutex;

static void queueCompleted(AsyncFileCallback callback, std::vector<uint8_t> data, std::string error) {
    std::lock_guard<std::mutex> lock(g_queueMutex);
    g_completedQueue.push({std::move(callback), std::move(data), std::move(error)});
}

/**
 * Context for a single file read operation
 */
struct ReadContext {
    uv_work_t work;
    std::string path;
    uint64_t offset = 0;
    uint64_t length = UINT64_MAX;
    AsyncFileCallback callback;
    std::vector<uint8_t> data;
    std::string error;
};

/**
 * Internal implementation
 */
struct AsyncFileReader::Impl {
    bool initialized = false;
};

/**
 * Worker function - runs on thread pool
 */
static void readFileWorker(uv_work_t* req) {
    auto* ctx = static_cast<ReadContext*>(req->data);
    if (!readFileBytes(ctx->path, ctx->offset, ctx->length, ctx->data, ctx->error)) ctx->data.clear();
}

/**
 * After work callback - runs on main thread (libuv event loop)
 * DON'T invoke JS callbacks here - queue them for safe processing
 */
static void readFileAfterWork(uv_work_t* req, int status) {
    auto* ctx = static_cast<ReadContext*>(req->data);

    if (status == UV_ECANCELED) {
        ctx->error = "File read cancelled";
        ctx->data.clear();
    }

    // Queue the result for callback invocation on main thread
    queueCompleted(
        std::move(ctx->callback),
        std::move(ctx->data),
        std::move(ctx->error)
    );

    delete ctx;
}

// ============================================================================
// AsyncFileReader Implementation
// ============================================================================

AsyncFileReader& AsyncFileReader::instance() {
    static AsyncFileReader instance;
    return instance;
}

AsyncFileReader::AsyncFileReader() : impl_(std::make_unique<Impl>()) {}

AsyncFileReader::~AsyncFileReader() {
    shutdown();
}

void AsyncFileReader::init() {
    if (impl_->initialized) return;

    if (!async::EventLoop::instance().isAvailable()) {
        std::cerr << "[AsyncFile] Cannot initialize: EventLoop not available" << std::endl;
        return;
    }

    impl_->initialized = true;
    std::cout << "[AsyncFile] Initialized with libuv thread pool" << std::endl;
}

void AsyncFileReader::shutdown() {
    impl_->initialized = false;
}

bool AsyncFileReader::isReady() const {
    return impl_->initialized;
}

void AsyncFileReader::readFile(const std::string& path, AsyncFileCallback callback,
                               uint64_t offset, uint64_t length) {
    if (!impl_->initialized) {
        std::vector<uint8_t> data;
        std::string error;
        readFileBytes(path, offset, length, data, error);
        if (callback) callback(std::move(data), std::move(error));
        return;
    }

    uv_loop_t* loop = async::EventLoop::instance().handle();
    if (!loop) {
        if (callback) callback({}, "EventLoop not available");
        return;
    }

    // Create context for this read operation
    auto* ctx = new ReadContext();
    ctx->work.data = ctx;
    ctx->path = path;
    ctx->offset = offset;
    ctx->length = length;
    ctx->callback = std::move(callback);

    // Queue the work on libuv's thread pool
    int result = uv_queue_work(loop, &ctx->work, readFileWorker, readFileAfterWork);
    if (result != 0) {
        std::cerr << "[AsyncFile] Failed to queue work: " << uv_strerror(result) << std::endl;
        if (ctx->callback) ctx->callback({}, "Failed to queue file read");
        delete ctx;
    }
}

bool AsyncFileReader::processCompletedReads() {
    if (!impl_->initialized) return false;

    // Move completed items out of the queue while holding the lock
    std::queue<CompletedRead> toProcess;
    {
        std::lock_guard<std::mutex> lock(g_queueMutex);
        std::swap(toProcess, g_completedQueue);
    }

    bool hadCallbacks = !toProcess.empty();

    while (!toProcess.empty()) {
        auto completed = std::move(toProcess.front());
        toProcess.pop();

        if (completed.callback) {
            completed.callback(std::move(completed.data), std::move(completed.error));
        }
    }

    return hadCallbacks;
}

} // namespace fs
} // namespace mystral

#else // No libuv or mobile platform

// Stub implementation - falls back to synchronous reading
namespace mystral {
namespace fs {

struct AsyncFileReader::Impl {
    bool initialized = false;
};

AsyncFileReader& AsyncFileReader::instance() {
    static AsyncFileReader instance;
    return instance;
}

AsyncFileReader::AsyncFileReader() : impl_(std::make_unique<Impl>()) {}
AsyncFileReader::~AsyncFileReader() = default;

void AsyncFileReader::init() {
    std::cerr << "[AsyncFile] Not available (libuv not compiled in or mobile platform)" << std::endl;
}

void AsyncFileReader::shutdown() {}

bool AsyncFileReader::isReady() const { return false; }

void AsyncFileReader::readFile(const std::string& path, AsyncFileCallback callback,
                               uint64_t offset, uint64_t length) {
    // Synchronous fallback
    std::vector<uint8_t> data;
    std::string error;
    readFileBytes(path, offset, length, data, error);
    if (callback) callback(std::move(data), std::move(error));
}

bool AsyncFileReader::processCompletedReads() { return false; }

} // namespace fs
} // namespace mystral

#endif // MYSTRAL_HAS_LIBUV
