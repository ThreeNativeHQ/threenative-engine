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
#if defined(_WIN32)
#include <filesystem>
#include <fstream>
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#include <mutex>

#if !(defined(MYSTRAL_HAS_LIBUV) && !defined(__ANDROID__) && !defined(IOS))
#include <condition_variable>
#include <thread>
#endif
#if defined(__ANDROID__)
#include <SDL3/SDL.h>
#endif

#if defined(TN_ASYNC_FILE_TEST_HOLD)
void tnAsyncFileTestHold(const std::string& path);  // the reader contract holds a read here
#endif

namespace mystral {
namespace fs {

#if !defined(_WIN32)
/**
 * A FIFO or a device can block for ever, and shutdown joins the reading thread. The open does not wait,
 * and the descriptor that passes the check is the one read, so a swap of the path cannot get past it.
 */
static bool readRegularFile(const std::string& path, uint64_t offset, uint64_t length,
                            std::vector<uint8_t>& data, std::string& error) {
    const int file = ::open(path.c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (file < 0) {
        error = "Failed to open file: " + path;
        return false;
    }
    struct stat info {};
    if (::fstat(file, &info) != 0 || !S_ISREG(info.st_mode)) {
        ::close(file);
        error = "TN_FILE_NOT_REGULAR: " + path;
        return false;
    }
    const uint64_t size = static_cast<uint64_t>(info.st_size);
    const uint64_t start = offset < size ? offset : size;
    const uint64_t count = length < size - start ? length : size - start;
    data.resize(static_cast<size_t>(count));
    size_t done = 0;
    while (done < data.size()) {
        const ssize_t got = ::pread(file, data.data() + done, data.size() - done, static_cast<off_t>(start + done));
        if (got < 0 && errno == EINTR) continue;
        if (got <= 0) break;
        done += static_cast<size_t>(got);
    }
    ::close(file);
    if (done != data.size()) error = "Failed to read file: " + path;
    return done == data.size();
}
#endif

/** `[offset, offset + length)` of the file, clamped to its end; a whole file by default. */
static bool readFileBytes(const std::string& path, uint64_t offset, uint64_t length,
                          std::vector<uint8_t>& data, std::string& error) {
#if defined(TN_ASYNC_FILE_TEST_HOLD)
    ::tnAsyncFileTestHold(path);
#endif
#if defined(__ANDROID__)
    if (!path.empty() && path[0] == '/') return readRegularFile(path, offset, length, data, error);
    // SDL reads APK assets through AAssetManager and attaches this thread to the JVM itself.
    SDL_IOStream* io = SDL_IOFromFile(path.c_str(), "rb");
    if (!io) {
        error = "Failed to open Android asset: " + path + " - " + SDL_GetError();
        return false;
    }
    const Sint64 size = SDL_GetIOSize(io);
    const uint64_t total = size < 0 ? 0 : static_cast<uint64_t>(size);
    const uint64_t start = offset < total ? offset : total;
    const uint64_t count = length < total - start ? length : total - start;
    data.resize(static_cast<size_t>(count));
    const bool ok = size >= 0 && SDL_SeekIO(io, static_cast<Sint64>(start), SDL_IO_SEEK_SET) >= 0 &&
                    SDL_ReadIO(io, data.data(), data.size()) == data.size();
    SDL_CloseIO(io);
    if (!ok) error = "Failed to read Android asset: " + path;
    return ok;
#elif !defined(_WIN32)
    return readRegularFile(path, offset, length, data, error);
#else
    // Windows has no FIFO in the file system, so the path check is enough.
    std::error_code code;
    const auto status = std::filesystem::status(path, code);
    if (!code && std::filesystem::exists(status) && !std::filesystem::is_regular_file(status)) {
        error = "TN_FILE_NOT_REGULAR: " + path;
        return false;
    }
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
#endif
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

// Call it after EventLoop::shutdown(): that runs the loop until every read in flight has queued.
void AsyncFileReader::shutdown() {
    processCompletedReads();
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

namespace mystral {
namespace fs {

// Phones have no libuv: one worker thread reads in request order, and the main thread takes the
// results in processCompletedReads(). Reading in place held the game thread for every asset.
struct AsyncFileReader::Impl {
    struct Read {
        std::string path;
        uint64_t offset;
        uint64_t length;
        AsyncFileCallback callback;
        std::vector<uint8_t> data;
        std::string error;
    };

    std::mutex mutex;
    std::condition_variable wake;
    std::queue<Read> requested;
    std::queue<Read> completed;
    bool stopping = false;
    std::thread worker;

    void stop() {
        {
            std::lock_guard<std::mutex> lock(mutex);
            stopping = true;
        }
        wake.notify_one();
        if (worker.joinable()) worker.join();
        stopping = false;
    }

    void run() {
        std::unique_lock<std::mutex> lock(mutex);
        for (;;) {
            wake.wait(lock, [this] { return stopping || !requested.empty(); });
            if (stopping) return;
            Read read = std::move(requested.front());
            requested.pop();
            lock.unlock();
            if (!readFileBytes(read.path, read.offset, read.length, read.data, read.error)) read.data.clear();
            lock.lock();
            completed.push(std::move(read));
        }
    }
};

AsyncFileReader& AsyncFileReader::instance() {
    static AsyncFileReader instance;
    return instance;
}

AsyncFileReader::AsyncFileReader() : impl_(std::make_unique<Impl>()) {}
// At static destruction no owner is left to take a callback, so the reads are dropped.
AsyncFileReader::~AsyncFileReader() { impl_->stop(); }

void AsyncFileReader::init() {}

void AsyncFileReader::shutdown() {
    impl_->stop();
    // The worker is gone: every read not yet started is cancelled, and every callback runs now.
    for (; !impl_->requested.empty(); impl_->requested.pop()) {
        impl_->requested.front().error = "File read cancelled";
        impl_->completed.push(std::move(impl_->requested.front()));
    }
    processCompletedReads();
}

bool AsyncFileReader::isReady() const { return true; }

void AsyncFileReader::readFile(const std::string& path, AsyncFileCallback callback,
                               uint64_t offset, uint64_t length) {
    {
        std::lock_guard<std::mutex> lock(impl_->mutex);
        impl_->requested.push({path, offset, length, std::move(callback), {}, {}});
        if (!impl_->worker.joinable()) impl_->worker = std::thread([impl = impl_.get()] { impl->run(); });
    }
    impl_->wake.notify_one();
}

bool AsyncFileReader::processCompletedReads() {
    std::queue<Impl::Read> completed;
    {
        std::lock_guard<std::mutex> lock(impl_->mutex);
        completed.swap(impl_->completed);
    }
    const bool any = !completed.empty();
    for (; !completed.empty(); completed.pop()) {
        auto& read = completed.front();
        if (read.callback) read.callback(std::move(read.data), std::move(read.error));
    }
    return any;
}

} // namespace fs
} // namespace mystral

#endif // MYSTRAL_HAS_LIBUV
