#pragma once

#include <atomic>
#include <condition_variable>  // TN_WORKER_ONLY: GpuThread parks its worker and joins one frame
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <webgpu/webgpu.h>

#include "engine/foundation/handles.h"

namespace tn::engine {

/**
 * Frees a texture that its owner replaces. A release alone is not enough in a browser: the memory then waits for the
 * page's garbage collector, which does not see graphics memory. Work that is already submitted still finishes.
 */
inline void destroyTexture(WGPUTexture texture) {
    wgpuTextureDestroy(texture);
    wgpuTextureRelease(texture);
}

/**
 * WebGPU callbacks fire during a non-blocking poll; their results land here and run only when the
 * engine drains the queue at a frame boundary (PRD-509, §12). Nothing in the engine waits on the
 * device, so the same code runs on browser WebGPU.
 */
class EventQueue {
public:
    /** Thread-safe: with a GPU thread, Dawn fires callbacks there and they post here. */
    void post(std::function<void()> event) {
        std::lock_guard lock(mutex_);
        events_.push_back(std::move(event));
    }
    /** Runs the events posted so far; events they post wait for the next drain. */
    size_t drain();
    size_t pending() const {
        std::lock_guard lock(mutex_);
        return events_.size();
    }

private:
    mutable std::mutex mutex_;
    std::vector<std::function<void()>> events_;
};

/**
 * One thread that runs queue work in the order it was posted (PRD-610 AC-9): submits, the present
 * and the device poll leave the game thread, as a browser's GPU process takes them from the page.
 * The game thread calls `wait()` before it touches the queue or the targets a posted job reads.
 */
class GpuThread {
public:
    GpuThread();
    ~GpuThread();
    GpuThread(const GpuThread&) = delete;
    GpuThread& operator=(const GpuThread&) = delete;

    void post(std::function<void()> job);
    /** Returns once every job posted so far has run. */
    void wait();
    /** Jobs run so far; a test reads it. */
    uint64_t ran() const;

private:
    mutable std::mutex mutex_;
    std::condition_variable work_;  // TN_WORKER_ONLY: parks the GPU thread between jobs
    std::condition_variable idle_;  // TN_WORKER_ONLY: GpuThread::wait, the one frame-pacing join
    std::deque<std::function<void()>> pending_;
    bool busy_ = false, stopping_ = false;
    uint64_t ran_ = 0;
    std::thread thread_;
};

enum class GpuStatus : uint8_t {
    Ok,
    InvalidHandle,
    StaleGeneration,  // TN_GPU_STALE_GENERATION: the handle belongs to a lost device
    WrongType,
    OutOfRange,
    DeviceError,
    Pending,  // the work cannot start yet (an environment still baking); retry on a later frame
};

struct GpuReadStatus {
    GpuStatus status;
    WGPUMapAsyncStatus map = WGPUMapAsyncStatus_Success;
    std::string message;

    // Most GPU readers only need the coarse status. Target readback also forwards the map failure.
    GpuReadStatus(GpuStatus status, WGPUMapAsyncStatus map = WGPUMapAsyncStatus_Success, std::string message = {})
        : status(status), map(map), message(std::move(message)) {}
    operator GpuStatus() const { return status; }
};

using ReadbackCallback = std::function<void(GpuReadStatus, std::vector<uint8_t>)>;

/**
 * Native-owned GPU buffers and textures keyed by generational handles (PRD-509). The handle's
 * context is the device generation, so a handle from a lost device is refused, never reused.
 */
class GpuResources {
public:
    static constexpr uint16_t kBuffer = 1;
    static constexpr uint16_t kTexture = 2;

    GpuResources(WGPUInstance instance, WGPUDevice device, WGPUQueue queue, EventQueue& events,
                 uint16_t deviceGeneration);
    ~GpuResources();
    GpuResources(const GpuResources&) = delete;
    GpuResources& operator=(const GpuResources&) = delete;

    Handle createBuffer(uint64_t size, WGPUBufferUsage usage);
    /** A buffer holding `bytes` of `data` from creation (mapped at creation, as three's backend does). */
    Handle createBuffer(uint64_t size, WGPUBufferUsage usage, const void* data, uint64_t bytes);
    /** RGBA8-sized formats only for now; mip 0, one layer. */
    Handle createTexture(uint32_t width, uint32_t height, WGPUTextureFormat format, WGPUTextureUsage usage);

    /** The queue copies the bytes before returning, so the caller's memory is free at once. */
    GpuStatus writeBuffer(Handle buffer, uint64_t offset, const void* data, uint64_t size);
    /** Copies the same byte range from one buffer to another on the GPU, before any later write. False copies nothing. */
    bool copyBuffer(Handle from, Handle to, uint64_t offset, uint64_t size);
    /** Bytes sent through queue writes so far; the geometry cache test bounds it. */
    uint64_t queueWriteBytes() const { return queueWriteBytes_; }
    /** Bytes that writeTextureParts sent so far. */
    uint64_t texturePartBytes() const { return texturePartBytes_; }
    GpuStatus writeTexture(Handle texture, const void* pixels, uint64_t size);
    struct TextureRect {
        uint32_t x, y, width, height;
    };
    /** Writes only `parts` of a picture whose rows are `stride` bytes apart; none means all of it. The caller keeps
     *  `pixels` alive until the GPU thread's next wait(), so a posted write needs no copy. */
    GpuStatus writeTextureParts(Handle texture, const uint8_t* pixels, uint32_t stride, std::vector<TextureRect> parts = {});
    /** A picture of another process on the same graphics card: a Linux DMA-BUF with one B,G,R,A plane. */
    struct SharedPicture {
        uint64_t buffer = 0;                // for `done`
        uint64_t memory = 0, modifier = 0;  // the same number for each picture in the same memory; its DRM layout
        uint32_t width = 0, height = 0, stride = 0, offset = 0;
        int fd = -1, fence = -1;  // borrowed until `done`; a sync file that signals when it is drawn, taken over here
    };
    /** Given the buffer and a sync file (or -1) that signals when the copy has ended, on the thread that submitted it. */
    using SharedDone = std::function<void(uint64_t buffer, int fence)>;
    /** Copies `picture` into a texture of its size on the graphics card. No CPU reads a pixel of it. */
    GpuStatus copySharedPicture(Handle texture, const SharedPicture& picture, SharedDone done);

    /** Completes on a later drain of the event queue, never inside this call. */
    GpuStatus readBuffer(Handle buffer, uint64_t offset, uint64_t size, ReadbackCallback done);
    struct BufferRead {
        Handle buffer;
        uint64_t size;
        ReadbackCallback done;
    };
    /** Copies multiple buffers into one staging buffer and maps once. False starts no copy. */
    bool readBuffers(std::vector<BufferRead>& reads);
    GpuStatus readTexture(Handle texture, ReadbackCallback done);

    /** The handle dies now; the GPU object lives until every submission so far has completed. */
    GpuStatus destroy(Handle resource);
    /** Every destroy any table was asked for of a resource a draw can bind (a vertex, index, uniform, storage or indirect
     *  buffer, or a sampled texture). A cache that holds handles past their frame (PRD-754's retained rows) drops what it
     *  holds when this moves, since a recorded bundle must not bind a destroyed resource. */
    static inline std::atomic<uint64_t> destroyRequests{0};
    /** One serial with `other`, a table on the same queue: a destroy here waits for its submissions too. */
    void shareSubmissions(const GpuResources& other) { shared_ = other.shared_; }

    /** Queue work (submits, maps, polls) runs on `thread` from now on; null runs it inline again. */
    void setThread(std::shared_ptr<GpuThread> thread);
    GpuThread* thread() const { return shared_->thread.get(); }
    /** Waits for the posted queue work; a no-op without a GPU thread. */
    void sync() const {
        flushSubmits();
        if (shared_->thread) shared_->thread->wait();
    }
    /** Runs `job` on the GPU thread after the work posted before it, or now without one. */
    void post(std::function<void()> job) const;

    WGPUBuffer buffer(Handle handle) const;
    WGPUTexture texture(Handle handle) const;

    /** The only path to the queue, so every submission has a serial a destroy can wait for. */
    uint64_t submit(WGPUCommandBuffer commands);
    /**
     * This table's submits wait and reach the queue in one wgpuQueueSubmit with the next non-batched
     * submit on the same queue and GPU thread: a render target draw then costs no queue submit or work-done
     * callback of its own (29 per Lantern Vale frame). Order holds: any other queue write or read sends the
     * waiting work first, and so does this table's own write once its work waits.
     */
    void batchSubmits() { batching_ = true; }
    /** A submit that reads no queue-written buffer but `reads` (a compute dispatch): it waits too, from any table. */
    uint64_t submit(WGPUCommandBuffer commands, std::vector<WGPUBuffer> reads);
    /** Sends the waiting batched submits to the queue now; a no-op when none wait. */
    static void flushSubmits();
    /** wgpuQueueSubmit calls so far, by every table; a test reads it. */
    static uint64_t queueSubmits();
    /** Non-blocking: lets the backend deliver finished callbacks into the event queue. */
    void poll();

    uint64_t submittedSerial() const { std::lock_guard lock(shared_->mutex); return shared_->submitted; }
    uint64_t completedSerial() const { std::lock_guard lock(shared_->mutex); return shared_->completed; }
    size_t pendingDestroyCount() const { std::lock_guard lock(shared_->mutex); return shared_->pending.size(); }
    uint32_t liveCount() const { return handles_.liveCount(); }

    GpuStatus status(Handle handle, uint16_t type) const;

private:
    struct Record {
        WGPUBuffer buffer = nullptr;
        WGPUTexture texture = nullptr;
        uint64_t size = 0;
        uint32_t width = 0;
        uint32_t height = 0;
        uint32_t bytesPerPixel = 4;  // RGBA8 by default; RGBA32Float is 16
    };
    struct PendingDestroy {
        uint64_t afterSerial;
        Record record;
    };
    // Outlived by nothing that captures it: callbacks hold a weak reference, so a callback that
    // arrives after this object is gone finds it expired and does nothing.
    // The render thread submits and destroys while the game thread drains completions (PRD-613):
    // `mutex` guards the serials and the pending list; collect() runs with it held.
    struct Shared {
        struct IdleStaging {
            WGPUBuffer buffer;
            uint64_t size;
        };
        std::shared_ptr<GpuThread> thread;
        mutable std::mutex mutex;
        uint64_t submitted = 0;
        uint64_t completed = 0;
        std::vector<PendingDestroy> pending;
        // Completed readback leases wait here, by exact size, until the next read of that size.
        std::mutex stagingMutex;
        std::vector<IdleStaging> idleStaging;
        // Mapped buffers a borrowed texture write fills on the GPU thread (writeTexture), all of one size.
        std::vector<WGPUBuffer> mappedUploads;
        uint64_t mappedUploadSize = 0;
        size_t mappedUploadsMade = 0;
        ~Shared();
        void collect();
    };

    static void release(Record& record);
    static WGPUBuffer leaseMappedUpload(const std::shared_ptr<Shared>& shared, WGPUInstance instance, WGPUDevice device, uint64_t size);
    static void remapUpload(const std::shared_ptr<Shared>& shared, WGPUBuffer buffer, uint64_t size);
    static void recycleStaging(const std::shared_ptr<Shared>& shared, WGPUBuffer staging, uint64_t size);
    WGPUBuffer leaseStaging(uint64_t size);
    static void complete(const std::shared_ptr<void>& owner, uint64_t serial);
    bool waitingMayRead(WGPUBuffer buffer) const;
    uint64_t submit(WGPUCommandBuffer commands, bool batch, std::vector<WGPUBuffer>* reads);
    Record* record(Handle handle, uint16_t type, GpuStatus& status);
    void readInto(WGPUCommandEncoder encoder, WGPUBuffer staging, uint64_t size,
                  std::function<void(const uint8_t*)> unpack, ReadbackCallback done);

    WGPUInstance instance_;
    WGPUDevice device_;
    WGPUQueue queue_;
    EventQueue& events_;
    HandleTable handles_;
    std::vector<Record> records_;
    std::shared_ptr<Shared> shared_ = std::make_shared<Shared>();
    uint64_t queueWriteBytes_ = 0;
    struct SharedImports;
    std::shared_ptr<SharedImports> sharedImports_;  // used on the thread that submits
    uint64_t texturePartBytes_ = 0;
    bool batching_ = false;
};

}  // namespace tn::engine
