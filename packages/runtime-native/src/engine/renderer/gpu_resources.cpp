#include "gpu_resources.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstring>
#include <utility>

#include "engine/foundation/waste_counters.h"

#include "mystral/webgpu_compat.h"

#if defined(MYSTRAL_WEBGPU_WGPU)
#if __has_include(<webgpu/wgpu.h>)
#include <webgpu/wgpu.h>
#else
#include <wgpu/wgpu.h>
#endif
#endif

#if defined(MYSTRAL_WEBGPU_DAWN) && defined(__linux__) && !defined(__ANDROID__)
#include <unistd.h>
#endif

#if !WGPU_BUFFER_MAP_USES_CALLBACK_INFO
#error "the native engine needs the callback-info WebGPU API (Dawn or wgpu-native 25+)"
#endif

namespace tn::engine {

namespace {

constexpr uint32_t kBytesPerPixel = 4;

constexpr size_t kMappedUploads = 3;  // one filled, one in flight, one spare
// Idle readback leases kept per owner; a readback of another size is a different lease.
constexpr size_t kMaxIdleStaging = 4;
constexpr uint64_t kMaxIdleStagingBytes = 8u << 20;
// Dawn serves a small write from a ring of staging memory that it keeps. A larger one, and each buffer that is mapped at
// its creation, gets memory of its own: 1545 buffers with 203 MB took a browser 740 to 870 ms mapped, 59 to 116 ms in
// writes of 1 MB, 54 to 82 ms in writes of 256 KB, and 54 to 74 ms in writes of this size.
constexpr uint64_t kInitialWriteBytes = 128u << 10;

// The formats this table uploads: RGBA8 (4 bytes), RGBA16Float (8) and RGBA32Float (16). Anything
// else keeps 4 so a new format fails its size check rather than writing a wrong row pitch.
uint32_t bytesPerPixel(WGPUTextureFormat format) {
    if (format == WGPUTextureFormat_RGBA32Float) return 16u;
    if (format == WGPUTextureFormat_RGBA16Float) return 8u;
    return kBytesPerPixel;
}

uint32_t alignedRow(uint32_t width, uint32_t bpp) { return (width * bpp + 255u) & ~255u; }

GpuStatus fromHandleError(HandleError error) {
    switch (error) {
        case HandleError::None: return GpuStatus::Ok;
        case HandleError::Context: return GpuStatus::StaleGeneration;
        case HandleError::Type: return GpuStatus::WrongType;
        case HandleError::Stale:
        case HandleError::Invalid: return GpuStatus::InvalidHandle;
    }
    return GpuStatus::InvalidHandle;
}

}  // namespace

size_t EventQueue::drain() {
    std::vector<std::function<void()>> ready;
    {
        std::lock_guard lock(mutex_);
        ready.swap(events_);
    }
    for (auto& event : ready) event();
    return ready.size();
}

GpuThread::GpuThread() {
    thread_ = std::thread([this] {
        std::unique_lock lock(mutex_);
        for (;;) {
            work_.wait(lock, [this] { return stopping_ || !pending_.empty(); });  // TN_WORKER_ONLY: only inside the GPU thread
            if (pending_.empty()) return;
            auto job = std::move(pending_.front());
            pending_.pop_front();
            busy_ = true;
            lock.unlock();
            job();
            lock.lock();
            busy_ = false;
            ++ran_;
            if (pending_.empty()) idle_.notify_all();
        }
    });
}

GpuThread::~GpuThread() {
    {
        std::lock_guard lock(mutex_);
        stopping_ = true;
    }
    work_.notify_one();
    thread_.join();  // runs what was posted first: a posted submit still reaches the queue
}

void GpuThread::post(std::function<void()> job) {
    {
        std::lock_guard lock(mutex_);
        pending_.push_back(std::move(job));
    }
    work_.notify_one();
}

void GpuThread::wait() {
    std::unique_lock lock(mutex_);
    // The game thread waits here for the previous frame's present job, once per frame: the swap it
    // used to block in itself. Never on GPU completion, and only the native player starts a GpuThread.
    idle_.wait(lock, [this] { return pending_.empty() && !busy_; });  // TN_WORKER_ONLY: GpuThread::wait frame join
}

uint64_t GpuThread::ran() const {
    std::lock_guard lock(mutex_);
    return ran_;
}

void GpuResources::Shared::collect() {
    auto done = std::partition(pending.begin(), pending.end(),
                               [this](const PendingDestroy& entry) { return entry.afterSerial > completed; });
    for (auto it = done; it != pending.end(); ++it) GpuResources::release(it->record);
    pending.erase(done, pending.end());
}

GpuResources::GpuResources(WGPUInstance instance, WGPUDevice device, WGPUQueue queue, EventQueue& events,
                           uint16_t deviceGeneration)
    : instance_(instance), device_(device), queue_(queue), events_(events), handles_(deviceGeneration) {}

GpuResources::~GpuResources() {
    sync();  // a posted job or a waiting batched submit may still read these
    for (Record& record : records_) release(record);
    if (shared_.use_count() > 1) return;  // a table sharing the serial still submits: it frees them
    for (PendingDestroy& entry : shared_->pending) release(entry.record);
    shared_->pending.clear();
}

void GpuResources::release(Record& record) {
    if (record.buffer) {
        waste::debugAdd(waste::counters().bufferFreedBytes, record.size);
        wgpuBufferDestroy(record.buffer);
        wgpuBufferRelease(record.buffer);
    }
    if (record.texture) {
        waste::debugAdd(waste::counters().textureFreedBytes, record.size);
        wgpuTextureDestroy(record.texture);
        wgpuTextureRelease(record.texture);
    }
    record = Record{};
}

GpuStatus GpuResources::status(Handle handle, uint16_t type) const {
    return fromHandleError(handles_.check(handle, type));
}

GpuResources::Record* GpuResources::record(Handle handle, uint16_t type, GpuStatus& status) {
    status = fromHandleError(handles_.check(handle, type));
    return status == GpuStatus::Ok ? &records_[handle.index] : nullptr;
}

Handle GpuResources::createBuffer(uint64_t size, WGPUBufferUsage usage) {
    return createBuffer(size, usage, nullptr, 0);
}

Handle GpuResources::createBuffer(uint64_t size, WGPUBufferUsage usage, const void* data, uint64_t bytes) {
    waste::count(waste::counters().bufferAllocs);
    WGPUBufferDescriptor desc = {};
    desc.size = size;
    desc.usage = usage;
    // Both ways need a whole number of words, and leave the bytes behind the data zero.
    const bool filled = bytes > 0 && bytes <= size && size % 4 == 0;
    desc.mappedAtCreation = filled && !(usage & WGPUBufferUsage_CopyDst);
    WGPUBuffer buffer = wgpuDeviceCreateBuffer(device_, &desc);
    if (!buffer) return Handle{};
    if (desc.mappedAtCreation) {
        void* mapped = wgpuBufferGetMappedRange(buffer, 0, size);
        if (mapped) std::memcpy(mapped, data, bytes);
        wgpuBufferUnmap(buffer);
        if (!mapped) {
            wgpuBufferRelease(buffer);
            return Handle{};
        }
    } else if (filled) {
        // Nothing submitted so far can read a new buffer, so these writes wait for no posted job.
        const auto* from = static_cast<const uint8_t*>(data);
        const uint64_t words = bytes & ~uint64_t{3};
        for (uint64_t at = 0; at < words; at += kInitialWriteBytes)
            wgpuQueueWriteBuffer(queue_, buffer, at, from + at, std::min(kInitialWriteBytes, words - at));
        if (words < bytes) {
            uint8_t last[4] = {};
            std::memcpy(last, from + words, bytes - words);
            wgpuQueueWriteBuffer(queue_, buffer, words, last, sizeof last);
        }
    }
    const Handle handle = handles_.allocate(kBuffer);
    if (records_.size() <= handle.index) records_.resize(handle.index + 1);
    records_[handle.index] = Record{buffer, nullptr, size, 0, 0};
    waste::debugAdd(waste::counters().bufferCreatedBytes, size);
    if (filled) waste::debugAdd(waste::counters().bufferUploadBytes, bytes);
    return handle;
}

Handle GpuResources::createTexture(uint32_t width, uint32_t height, WGPUTextureFormat format,
                                   WGPUTextureUsage usage) {
    waste::count(waste::counters().textureAllocs);
    WGPUTextureDescriptor desc = {};
    desc.dimension = WGPUTextureDimension_2D;
    desc.size = {width, height, 1};
    desc.format = format;
    desc.usage = usage;
    desc.mipLevelCount = 1;
    desc.sampleCount = 1;
    WGPUTexture texture = wgpuDeviceCreateTexture(device_, &desc);
    if (!texture) return Handle{};
    const Handle handle = handles_.allocate(kTexture);
    if (records_.size() <= handle.index) records_.resize(handle.index + 1);
    const uint32_t bpp = bytesPerPixel(format);
    records_[handle.index] = Record{nullptr, texture, uint64_t{width} * height * bpp, width, height, bpp};
    waste::debugAdd(waste::counters().textureCreatedBytes, uint64_t{width} * height * bpp);
    return handle;
}

void GpuResources::setThread(std::shared_ptr<GpuThread> thread) {
    sync();
    shared_->thread = std::move(thread);
}

void GpuResources::post(std::function<void()> job) const {
    if (shared_->thread) shared_->thread->post(std::move(job));
    else job();
}

GpuStatus GpuResources::writeBuffer(Handle buffer, uint64_t offset, const void* data, uint64_t size) {
    GpuStatus status;
    Record* target = record(buffer, kBuffer, status);
    if (!target) return status;
    if (offset > target->size || size > target->size - offset || size % 4 != 0 || offset % 4 != 0) {
        return GpuStatus::OutOfRange;
    }
    // A waiting submit that may read this buffer goes first. A batching table's own write is safe until its own
    // work waits, since no other table's submit reads its buffers.
    if (waitingMayRead(target->buffer)) flushSubmits();
    if (shared_->thread) {
        // Queued behind the submits already posted, with its own copy of the bytes, as a browser's
        // GPU process takes a write: the game thread never waits for the GPU thread here.
        WGPUBuffer gpuBuffer = target->buffer;
        wgpuBufferAddRef(gpuBuffer);
        std::vector<uint8_t> bytes(static_cast<const uint8_t*>(data), static_cast<const uint8_t*>(data) + size);
        shared_->thread->post([queue = queue_, gpuBuffer, offset, bytes = std::move(bytes)] {
            wgpuQueueWriteBuffer(queue, gpuBuffer, offset, bytes.data(), bytes.size());
            wgpuBufferRelease(gpuBuffer);
        });
    } else {
        wgpuQueueWriteBuffer(queue_, target->buffer, offset, data, size);
    }
    waste::debugAdd(waste::counters().bufferUploadBytes, size);
    queueWriteBytes_ += size;
    return GpuStatus::Ok;
}

bool GpuResources::copyBuffer(Handle from, Handle to, uint64_t offset, uint64_t size) {
    GpuStatus status;
    Record* source = record(from, kBuffer, status);
    Record* target = record(to, kBuffer, status);
    if (!source || !target || size == 0 || size % 4 != 0 || offset % 4 != 0) return false;
    if (offset > source->size || size > source->size - offset || offset > target->size || size > target->size - offset) return false;
    if (!(wgpuBufferGetUsage(source->buffer) & WGPUBufferUsage_CopySrc) ||
        !(wgpuBufferGetUsage(target->buffer) & WGPUBufferUsage_CopyDst)) return false;
    WGPUCommandEncoderDescriptor encoderDesc = {};
    WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device_, &encoderDesc);
    wgpuCommandEncoderCopyBufferToBuffer(encoder, source->buffer, offset, target->buffer, offset, size);
    WGPUCommandBufferDescriptor commandDesc = {};
    WGPUCommandBuffer commands = wgpuCommandEncoderFinish(encoder, &commandDesc);
    wgpuCommandEncoderRelease(encoder);
    submit(commands);
    flushSubmits();  // the copy reaches the queue before the writes that follow it
    return true;
}

GpuStatus GpuResources::writeTexture(Handle texture, const void* pixels, uint64_t size) {
    GpuStatus status;
    Record* target = record(texture, kTexture, status);
    if (!target) return status;
    if (size != target->size) return GpuStatus::OutOfRange;
    flushSubmits();
    WGPUImageCopyTexture_Compat destination = {};
    destination.texture = target->texture;
    destination.aspect = WGPUTextureAspect_All;
    WGPUTextureDataLayout_Compat layout = {};
    layout.bytesPerRow = target->width * target->bytesPerPixel;
    layout.rowsPerImage = target->height;
    const WGPUExtent3D extent = {target->width, target->height, 1};
    if (shared_->thread) {
        // Posted with its own copy, like writeBuffer.
        wgpuTextureAddRef(destination.texture);
        std::vector<uint8_t> bytes(static_cast<const uint8_t*>(pixels), static_cast<const uint8_t*>(pixels) + size);
        shared_->thread->post([queue = queue_, destination, layout, extent, bytes = std::move(bytes)] {
            wgpuQueueWriteTexture(queue, &destination, bytes.data(), bytes.size(), &layout, &extent);
            wgpuTextureRelease(destination.texture);
        });
    } else {
        wgpuQueueWriteTexture(queue_, &destination, pixels, size, &layout, &extent);
    }
    waste::debugAdd(waste::counters().textureUploadBytes, size);
    return GpuStatus::Ok;
}

GpuStatus GpuResources::writeTextureParts(Handle texture, const uint8_t* pixels, uint32_t stride, std::vector<TextureRect> parts) {
    GpuStatus status;
    Record* target = record(texture, kTexture, status);
    if (!target) return status;
    const uint32_t pixel = target->bytesPerPixel;
    if (uint64_t(stride) < uint64_t(target->width) * pixel) return GpuStatus::OutOfRange;
    const auto padded = [pixel](const TextureRect& part) { return ((uint64_t(part.width) * pixel + 255) & ~uint64_t{255}) * part.height; };
    const TextureRect whole{0, 0, target->width, target->height};
    const uint64_t room = padded(whole);
    uint64_t packed = 0, bytes = 0;
    for (const TextureRect& part : parts) {
        if (part.width == 0 || part.height == 0 || uint64_t(part.x) + part.width > whole.width || uint64_t(part.y) + part.height > whole.height)
            return GpuStatus::OutOfRange;
        packed += padded(part);
        bytes += uint64_t(part.width) * pixel * part.height;
    }
    if (parts.empty() || packed > room) {
        parts.assign(1, whole);
        bytes = uint64_t(whole.width) * pixel * whole.height;
    }
    flushSubmits();
    const auto destination = [texture = target->texture](const TextureRect& part) {
        WGPUImageCopyTexture_Compat to = {};
        to.texture = texture;
        to.aspect = WGPUTextureAspect_All;
        to.origin = {part.x, part.y, 0};
        return to;
    };
    const auto write = [destination, pixels, stride, pixel](WGPUQueue queue, const std::vector<TextureRect>& rects) {
        for (const TextureRect& part : rects) {
            const WGPUImageCopyTexture_Compat to = destination(part);
            WGPUTextureDataLayout_Compat layout = {};
            layout.bytesPerRow = stride;
            layout.rowsPerImage = part.height;
            const WGPUExtent3D extent = {part.width, part.height, 1};
            wgpuQueueWriteTexture(queue, &to, pixels + size_t(part.y) * stride + size_t(part.x) * pixel,
                                  size_t(part.height - 1) * stride + size_t(part.width) * pixel, &layout, &extent);
        }
    };
    if (shared_->thread) {
        wgpuTextureAddRef(target->texture);
        shared_->thread->post([shared = std::weak_ptr<Shared>(shared_), instance = instance_, device = device_, queue = queue_,
                               held = target->texture, destination, write, pixels, stride, pixel, room, parts = std::move(parts)] {
            // A queue write holds the device lock while it copies: 3 ms for a full-screen page, which the
            // game thread waited out in its next WebGPU call. Copied into a mapped buffer, only the short
            // copy command takes the lock.
            const auto owner = shared.lock();
            WGPUBuffer staging = owner ? leaseMappedUpload(owner, instance, device, room) : nullptr;
            auto* mapped = staging ? static_cast<uint8_t*>(wgpuBufferGetMappedRange(staging, 0, room)) : nullptr;
            if (!mapped) {
                if (staging) wgpuBufferRelease(staging);
                write(queue, parts);
                wgpuTextureRelease(held);
                return;
            }
            WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
            std::vector<WGPUImageCopyBuffer_Compat> sources;
            uint64_t at = 0;
            for (const TextureRect& part : parts) {
                WGPUImageCopyBuffer_Compat source = {};
                source.buffer = staging;
                source.layout.offset = at;
                source.layout.bytesPerRow = (part.width * pixel + 255) & ~uint32_t{255};
                source.layout.rowsPerImage = part.height;
                for (uint32_t y = 0; y < part.height; ++y, at += source.layout.bytesPerRow)
                    std::memcpy(mapped + at, pixels + size_t(part.y + y) * stride + size_t(part.x) * pixel, size_t(part.width) * pixel);
                sources.push_back(source);
            }
            wgpuBufferUnmap(staging);
            for (size_t i = 0; i < parts.size(); ++i) {
                const WGPUImageCopyTexture_Compat to = destination(parts[i]);
                const WGPUExtent3D extent = {parts[i].width, parts[i].height, 1};
                wgpuCommandEncoderCopyBufferToTexture(encoder, &sources[i], &to, &extent);
            }
            WGPUCommandBuffer commands = wgpuCommandEncoderFinish(encoder, nullptr);
            wgpuCommandEncoderRelease(encoder);
            wgpuQueueSubmit(queue, 1, &commands);
            wgpuCommandBufferRelease(commands);
            wgpuTextureRelease(held);
            remapUpload(owner, staging, room);
        });
    } else {
        write(queue_, parts);
    }
    texturePartBytes_ += bytes;
    waste::debugAdd(waste::counters().textureUploadBytes, bytes);
    return GpuStatus::Ok;
}

#if defined(MYSTRAL_WEBGPU_DAWN) && defined(__linux__) && !defined(__ANDROID__)
struct GpuResources::SharedImports {
    struct Import {
        uint64_t name = 0;
        WGPUSharedTextureMemory memory = nullptr;
        WGPUTexture texture = nullptr;
    };
    static constexpr int kNotCopied = -2;  // the page hands this picture and the next ones over in memory
    static constexpr size_t kKept = 8;  // the writer goes round fewer, and an import holds its memory
    std::vector<Import> imports;        // oldest first
    uint32_t width = 0, height = 0;
    ~SharedImports() { clear(); }
    void clear() {
        for (const Import& import : imports) release(import);
        imports.clear();
    }
    static void release(const Import& import) {
        if (import.texture) wgpuTextureRelease(import.texture);
        if (import.memory) wgpuSharedTextureMemoryRelease(import.memory);
    }

    /** The memory's texture, imported once. Another size means another set of buffers. */
    Import& find(WGPUDevice device, const SharedPicture& picture) {
        if (picture.width != width || picture.height != height) clear();
        width = picture.width;
        height = picture.height;
        for (Import& known : imports)
            if (known.name == picture.memory) return known;
        if (imports.size() == kKept) {
            release(imports.front());
            imports.erase(imports.begin());
        }
        Import& import = imports.emplace_back();
        import.name = picture.memory;
        WGPUSharedTextureMemoryDmaBufPlane plane = {};
        plane.fd = picture.fd;
        plane.offset = picture.offset;
        plane.stride = picture.stride;
        WGPUSharedTextureMemoryDmaBufDescriptor dmaBuf = WGPU_SHARED_TEXTURE_MEMORY_DMA_BUF_DESCRIPTOR_INIT;
        dmaBuf.size = {width, height, 1};
        dmaBuf.drmFormat = 0x34325241;  // DRM_FORMAT_ARGB8888
        dmaBuf.drmModifier = picture.modifier;
        dmaBuf.planeCount = 1;
        dmaBuf.planes = &plane;
        WGPUSharedTextureMemoryDescriptor descriptor = WGPU_SHARED_TEXTURE_MEMORY_DESCRIPTOR_INIT;
        descriptor.nextInChain = &dmaBuf.chain;
        import.memory = wgpuDeviceImportSharedTextureMemory(device, &descriptor);
        WGPUTextureDescriptor texture = WGPU_TEXTURE_DESCRIPTOR_INIT;
        texture.usage = WGPUTextureUsage_CopySrc;
        texture.size = dmaBuf.size;
        texture.format = WGPUTextureFormat_BGRA8Unorm;
        import.texture = wgpuSharedTextureMemoryCreateTexture(import.memory, &texture);
        return import;
    }

    /** Copies one picture. Returns the sync file of the copy's end, -1 without one, or kNotCopied. */
    int copy(WGPUDevice device, WGPUQueue queue, const SharedPicture& picture, WGPUTexture target) {
        Import& import = find(device, picture);
        WGPUSharedFence drawn = nullptr;
        if (picture.fence >= 0) {
            WGPUSharedFenceSyncFDDescriptor file = WGPU_SHARED_FENCE_SYNC_FD_DESCRIPTOR_INIT;
            file.handle = picture.fence;
            WGPUSharedFenceDescriptor descriptor = WGPU_SHARED_FENCE_DESCRIPTOR_INIT;
            descriptor.nextInChain = &file.chain;
            drawn = wgpuDeviceImportSharedFence(device, &descriptor);
            close(picture.fence);  // Dawn keeps a duplicate
        }
        const uint64_t signaled = 1;
        WGPUSharedTextureMemoryVkImageLayoutBeginState before = WGPU_SHARED_TEXTURE_MEMORY_VK_IMAGE_LAYOUT_BEGIN_STATE_INIT;
        before.oldLayout = before.newLayout = 1;  // VK_IMAGE_LAYOUT_GENERAL
        WGPUSharedTextureMemoryBeginAccessDescriptor begin = WGPU_SHARED_TEXTURE_MEMORY_BEGIN_ACCESS_DESCRIPTOR_INIT;
        begin.nextInChain = &before.chain;
        begin.initialized = true;
        begin.fenceCount = drawn ? 1 : 0;
        begin.fences = &drawn;
        begin.signaledValues = &signaled;
        const bool open = wgpuSharedTextureMemoryBeginAccess(import.memory, import.texture, &begin) == WGPUStatus_Success;
        if (drawn) wgpuSharedFenceRelease(drawn);
        if (!open) return kNotCopied;
        WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
        WGPUImageCopyTexture_Compat from = {}, to = {};
        from.texture = import.texture;
        to.texture = target;
        from.aspect = to.aspect = WGPUTextureAspect_All;
        const WGPUExtent3D extent = {width, height, 1};
        wgpuCommandEncoderCopyTextureToTexture(encoder, &from, &to, &extent);
        WGPUCommandBuffer commands = wgpuCommandEncoderFinish(encoder, nullptr);
        wgpuCommandEncoderRelease(encoder);
        wgpuQueueSubmit(queue, 1, &commands);
        wgpuCommandBufferRelease(commands);
        WGPUSharedTextureMemoryVkImageLayoutEndState after = WGPU_SHARED_TEXTURE_MEMORY_VK_IMAGE_LAYOUT_END_STATE_INIT;
        WGPUSharedTextureMemoryEndAccessState end = WGPU_SHARED_TEXTURE_MEMORY_END_ACCESS_STATE_INIT;
        end.nextInChain = &after.chain;
        int copied = -1;
        if (wgpuSharedTextureMemoryEndAccess(import.memory, import.texture, &end) == WGPUStatus_Success && end.fenceCount == 1) {
            WGPUSharedFenceSyncFDExportInfo file = WGPU_SHARED_FENCE_SYNC_FD_EXPORT_INFO_INIT;
            WGPUSharedFenceExportInfo info = WGPU_SHARED_FENCE_EXPORT_INFO_INIT;
            info.nextInChain = &file.chain;
            wgpuSharedFenceExportInfo(end.fences[0], &info);
            if (info.type == WGPUSharedFenceType_SyncFD && file.handle >= 0) copied = dup(file.handle);
        }
        wgpuSharedTextureMemoryEndAccessStateFreeMembers(end);
        return copied;
    }
};

GpuStatus GpuResources::copySharedPicture(Handle texture, const SharedPicture& picture, SharedDone done) {
    GpuStatus status;
    Record* target = record(texture, kTexture, status);
    if (target && (target->width != picture.width || target->height != picture.height)) status = GpuStatus::OutOfRange;
    if (status != GpuStatus::Ok) {
        done(picture.buffer, picture.fence);
        return status;
    }
    if (!wgpuDeviceHasFeature(device_, WGPUFeatureName_SharedTextureMemoryDmaBuf) ||
        !wgpuDeviceHasFeature(device_, WGPUFeatureName_SharedFenceSyncFD)) {
        if (picture.fence >= 0) close(picture.fence);
        done(picture.buffer, SharedImports::kNotCopied);
        return GpuStatus::DeviceError;
    }
    if (!sharedImports_) sharedImports_ = std::make_shared<SharedImports>();
    flushSubmits();
    wgpuTextureAddRef(target->texture);
    const auto copy = [imports = sharedImports_, device = device_, queue = queue_, held = target->texture, picture, done = std::move(done)] {
        done(picture.buffer, imports->copy(device, queue, picture, held));
        wgpuTextureRelease(held);
    };
    if (shared_->thread) shared_->thread->post(copy);
    else copy();
    return GpuStatus::Ok;
}
#else
struct GpuResources::SharedImports {};
GpuStatus GpuResources::copySharedPicture(Handle, const SharedPicture& picture, SharedDone done) {
    done(picture.buffer, picture.fence);
    return GpuStatus::DeviceError;
}
#endif

GpuResources::Shared::~Shared() {
    for (const IdleStaging& entry : idleStaging) wgpuBufferRelease(entry.buffer);
    for (WGPUBuffer buffer : mappedUploads) wgpuBufferRelease(buffer);
}

static void deliverEvents([[maybe_unused]] WGPUInstance instance, [[maybe_unused]] WGPUDevice device) {
#if defined(MYSTRAL_WEBGPU_DAWN)
    wgpuInstanceProcessEvents(instance);
#else
    wgpuDevicePoll(device, false, nullptr);
#endif
}

/** A mapped buffer of exactly `size`, or null when all are in flight. Runs on the GPU thread. */
WGPUBuffer GpuResources::leaseMappedUpload(const std::shared_ptr<Shared>& shared, WGPUInstance instance, WGPUDevice device, uint64_t size) {
    const auto take = [&]() -> WGPUBuffer {
        std::lock_guard lock(shared->stagingMutex);
        if (shared->mappedUploadSize != size) {  // the page was resized: a buffer still in flight is dropped as it lands
            for (WGPUBuffer buffer : shared->mappedUploads) wgpuBufferRelease(buffer);
            shared->mappedUploads.clear();
            shared->mappedUploadSize = size;
            shared->mappedUploadsMade = 0;
        }
        if (shared->mappedUploads.empty()) return nullptr;
        WGPUBuffer buffer = shared->mappedUploads.back();
        shared->mappedUploads.pop_back();
        return buffer;
    };
    if (WGPUBuffer buffer = take()) return buffer;
    deliverEvents(instance, device);  // a map that is ready lands here
    if (WGPUBuffer buffer = take()) return buffer;
    if (shared->mappedUploadsMade == kMappedUploads) return nullptr;
    WGPUBufferDescriptor desc = {};
    desc.size = size;
    desc.usage = WGPUBufferUsage_MapWrite | WGPUBufferUsage_CopySrc;
    desc.mappedAtCreation = true;
    WGPUBuffer buffer = wgpuDeviceCreateBuffer(device, &desc);
    if (buffer) ++shared->mappedUploadsMade;
    return buffer;
}

/** Maps a submitted upload buffer again; it is leased once the graphics card has read it. */
void GpuResources::remapUpload(const std::shared_ptr<Shared>& shared, WGPUBuffer buffer, uint64_t size) {
    struct Request { std::weak_ptr<Shared> owner; WGPUBuffer buffer; uint64_t size; };
    WGPUBufferMapCallbackInfo info = {};
    info.mode = WGPUCallbackMode_AllowProcessEvents;
    info.userdata1 = new Request{shared, buffer, size};
    info.callback = [](WGPUMapAsyncStatus status, WGPUStringView, void* data, void*) {
        const std::unique_ptr<Request> request(static_cast<Request*>(data));
        if (const auto owner = request->owner.lock()) {
            std::lock_guard lock(owner->stagingMutex);
            if (status == WGPUMapAsyncStatus_Success && owner->mappedUploadSize == request->size) {
                owner->mappedUploads.push_back(request->buffer);
                return;
            }
        }
        wgpuBufferRelease(request->buffer);
    };
    wgpuBufferMapAsync(buffer, WGPUMapMode_Write, 0, size, info);
}

WGPUBuffer GpuResources::leaseStaging(uint64_t size) {
    {
        std::lock_guard lock(shared_->stagingMutex);
        auto& idle = shared_->idleStaging;
        for (auto it = idle.begin(); it != idle.end(); ++it) {
            if (it->size != size) continue;
            WGPUBuffer buffer = it->buffer;
            idle.erase(it);
            return buffer;
        }
    }
    WGPUBufferDescriptor desc = {};
    desc.size = size;
    desc.usage = WGPUBufferUsage_MapRead | WGPUBufferUsage_CopyDst;
    return wgpuDeviceCreateBuffer(device_, &desc);
}

void GpuResources::recycleStaging(const std::shared_ptr<Shared>& shared, WGPUBuffer staging, uint64_t size) {
    std::lock_guard lock(shared->stagingMutex);
    auto& idle = shared->idleStaging;
    uint64_t bytes = 0;
    for (const Shared::IdleStaging& entry : idle) bytes += entry.size;
    if (idle.size() >= kMaxIdleStaging || bytes + size > kMaxIdleStagingBytes) {
        wgpuBufferRelease(staging);
        return;
    }
    idle.push_back(Shared::IdleStaging{staging, size});
}

void GpuResources::readInto(WGPUCommandEncoder encoder, WGPUBuffer staging, uint64_t size,
                            std::function<void(const uint8_t*)> unpack, ReadbackCallback done) {
    WGPUCommandBufferDescriptor commandDesc = {};
    WGPUCommandBuffer commands = wgpuCommandEncoderFinish(encoder, &commandDesc);
    wgpuCommandEncoderRelease(encoder);
    submit(commands);
    flushSubmits();  // the copy reaches the queue before the map below

    struct MapRequest {
        std::weak_ptr<Shared> owner;
        EventQueue* events;
        WGPUBuffer staging;
        uint64_t size;
        std::function<void(const uint8_t*)> unpack;
        ReadbackCallback done;
    };
    auto* request = new MapRequest{shared_, &events_, staging, size, std::move(unpack), std::move(done)};

    WGPUBufferMapCallbackInfo info = {};
    info.mode = WGPUCallbackMode_AllowProcessEvents;
    info.userdata1 = request;
    info.callback = [](WGPUMapAsyncStatus mapStatus, WGPUStringView message, void* userdata, void*) {
        std::unique_ptr<MapRequest> owned(static_cast<MapRequest*>(userdata));
        if (owned->owner.expired()) {
            // The resource table is gone; nothing is left to hand the bytes to.
            wgpuBufferRelease(owned->staging);
            return;
        }
        EventQueue* events = owned->events;
        // The driver's message is valid only while this callback runs.
        std::string detail;
        if (mapStatus != WGPUMapAsyncStatus_Success && message.data)
            detail = message.length == WGPU_STRLEN ? std::string(message.data) : std::string(message.data, message.length);
        events->post([request = std::shared_ptr<MapRequest>(std::move(owned)), mapStatus, detail = std::move(detail)]() mutable {
            if (mapStatus != WGPUMapAsyncStatus_Success) {
                wgpuBufferRelease(request->staging);
                request->done({GpuStatus::DeviceError, mapStatus, std::move(detail)}, {});
                return;
            }
            const auto* bytes = static_cast<const uint8_t*>(
                wgpuBufferGetConstMappedRange(request->staging, 0, request->size));
            request->unpack(bytes);
            wgpuBufferUnmap(request->staging);
            // Idle only after the unmap: a concurrent read must never lease a mapped buffer.
            if (auto shared = request->owner.lock()) recycleStaging(shared, request->staging, request->size);
            else wgpuBufferRelease(request->staging);
        });
    };
    // After the submit that fills it: mapping a buffer an unsubmitted copy still writes is an error.
    post([staging, size, info] {
        waste::debugAdd(waste::counters().readbackMaps);
        waste::debugAdd(waste::counters().readbackBytes, size);
        wgpuBufferMapAsync(staging, WGPUMapMode_Read, 0, size, info);
    });
}

GpuStatus GpuResources::readBuffer(Handle buffer, uint64_t offset, uint64_t size, ReadbackCallback done) {
    GpuStatus status;
    Record* source = record(buffer, kBuffer, status);
    if (!source) return status;
    if (offset > source->size || size > source->size - offset || size % 4 != 0 || offset % 4 != 0) {
        return GpuStatus::OutOfRange;
    }
    WGPUBuffer staging = leaseStaging(size);
    if (!staging) return GpuStatus::DeviceError;

    WGPUCommandEncoderDescriptor encoderDesc = {};
    WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device_, &encoderDesc);
    wgpuCommandEncoderCopyBufferToBuffer(encoder, source->buffer, offset, staging, 0, size);
    auto finish = std::make_shared<ReadbackCallback>(std::move(done));
    readInto(
        encoder, staging, size,
        [size, finish](const uint8_t* bytes) { (*finish)(GpuStatus::Ok, std::vector<uint8_t>(bytes, bytes + size)); },
        [finish](GpuReadStatus failed, std::vector<uint8_t> none) { (*finish)(std::move(failed), std::move(none)); });
    return GpuStatus::Ok;
}

bool GpuResources::readBuffers(std::vector<BufferRead>& reads) {
    if (reads.size() < 2) return false;
    uint64_t total = 0;
    std::vector<WGPUBuffer> sources;
    sources.reserve(reads.size());
    for (const BufferRead& read : reads) {
        GpuStatus status;
        const Record* source = record(read.buffer, kBuffer, status);
        if (!source || read.size == 0 || read.size % 4 || read.size > source->size ||
            read.size > kMaxIdleStagingBytes - total) return false;
        sources.push_back(source->buffer);
        total += read.size;
    }
    WGPUBuffer staging = leaseStaging(total);
    if (!staging) return false;
    WGPUCommandEncoderDescriptor descriptor = {};
    WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device_, &descriptor);
    if (!encoder) {
        wgpuBufferRelease(staging);
        return false;
    }
    uint64_t offset = 0;
    for (size_t i = 0; i < reads.size(); ++i) {
        wgpuCommandEncoderCopyBufferToBuffer(encoder, sources[i], 0, staging, offset, reads[i].size);
        offset += reads[i].size;
    }
    auto callbacks = std::make_shared<std::vector<BufferRead>>(std::move(reads));
    readInto(encoder, staging, total,
        [callbacks](const uint8_t* bytes) {
            for (const BufferRead& read : *callbacks) {
                read.done(GpuStatus::Ok, std::vector<uint8_t>(bytes, bytes + read.size));
                bytes += read.size;
            }
        },
        [callbacks](const GpuReadStatus& status, std::vector<uint8_t>) {
            for (const BufferRead& read : *callbacks) read.done(status, {});
        });
    return true;
}

GpuStatus GpuResources::readTexture(Handle texture, ReadbackCallback done) {
    GpuStatus status;
    Record* source = record(texture, kTexture, status);
    if (!source) return status;
    const uint32_t width = source->width;
    const uint32_t height = source->height;
    const uint32_t bpp = source->bytesPerPixel;
    const uint32_t paddedRow = alignedRow(width, bpp);
    const uint64_t stagingSize = uint64_t{paddedRow} * height;

    WGPUBuffer staging = leaseStaging(stagingSize);
    if (!staging) return GpuStatus::DeviceError;

    WGPUCommandEncoderDescriptor encoderDesc = {};
    WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device_, &encoderDesc);
    WGPUImageCopyTexture_Compat from = {};
    from.texture = source->texture;
    from.aspect = WGPUTextureAspect_All;
    WGPUImageCopyBuffer_Compat to = {};
    to.buffer = staging;
    to.layout.bytesPerRow = paddedRow;
    to.layout.rowsPerImage = height;
    const WGPUExtent3D extent = {width, height, 1};
    wgpuCommandEncoderCopyTextureToBuffer(encoder, &from, &to, &extent);

    auto finish = std::make_shared<ReadbackCallback>(std::move(done));
    readInto(
        encoder, staging, stagingSize,
        [width, height, paddedRow, bpp, finish](const uint8_t* bytes) {
            // Rows arrive 256-byte aligned; the caller gets them tightly packed.
            const uint32_t row = width * bpp;
            std::vector<uint8_t> pixels(uint64_t{row} * height);
            for (uint32_t y = 0; y < height; ++y) std::memcpy(&pixels[uint64_t{y} * row], bytes + uint64_t{y} * paddedRow, row);
            (*finish)(GpuStatus::Ok, std::move(pixels));
        },
        [finish](GpuReadStatus failed, std::vector<uint8_t> none) { (*finish)(std::move(failed), std::move(none)); });
    return GpuStatus::Ok;
}

GpuStatus GpuResources::destroy(Handle resource) {
    GpuStatus status;
    Record* target = record(resource, resource.type, status);
    if (!target) return status;
    // Only a resource a draw can bind can leave a kept draw row pointing at it: staging and readback copies do not count.
    constexpr WGPUBufferUsage bindable = WGPUBufferUsage_Vertex | WGPUBufferUsage_Index | WGPUBufferUsage_Uniform |
                                         WGPUBufferUsage_Storage | WGPUBufferUsage_Indirect;
    if (target->buffer ? (wgpuBufferGetUsage(target->buffer) & bindable) != 0
                       : target->texture && (wgpuTextureGetUsage(target->texture) & WGPUTextureUsage_TextureBinding) != 0)
        destroyRequests.fetch_add(1, std::memory_order_relaxed);
    handles_.release(resource);
    // Any submission so far may read it; it is freed once the last of them has completed.
    {
        std::lock_guard lock(shared_->mutex);
        shared_->pending.push_back(PendingDestroy{shared_->submitted, *target});
        *target = Record{};
        shared_->collect();
    }
    return GpuStatus::Ok;
}

WGPUBuffer GpuResources::buffer(Handle handle) const {
    return handles_.check(handle, kBuffer) == HandleError::None ? records_[handle.index].buffer : nullptr;
}

WGPUTexture GpuResources::texture(Handle handle) const {
    return handles_.check(handle, kTexture) == HandleError::None ? records_[handle.index].texture : nullptr;
}

namespace {

// One completion callback per queue submit: it raises `completed` to the last serial the submit carried.
void onWorkDone(WGPUQueue queue, std::weak_ptr<void> owner, EventQueue* events, uint64_t serial,
                void (*complete)(const std::shared_ptr<void>&, uint64_t)) {
    struct WorkDone {
        std::weak_ptr<void> owner;
        EventQueue* events;
        uint64_t serial;
        void (*complete)(const std::shared_ptr<void>&, uint64_t);
        bool timed;
        std::chrono::steady_clock::time_point submitted;
    };
    const bool timed = waste::debugEnabled().load(std::memory_order_relaxed);
    const auto submitted = timed ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
    WGPUQueueWorkDoneCallbackInfo info = {};
    info.mode = WGPUCallbackMode_AllowProcessEvents;
    info.userdata1 = new WorkDone{std::move(owner), events, serial, complete, timed, submitted};
    info.callback = [](WGPUQueueWorkDoneStatus,
#if defined(MYSTRAL_WEBGPU_DAWN)
                       WGPUStringView,
#endif
                       void* userdata, void*) {
        std::unique_ptr<WorkDone> done(static_cast<WorkDone*>(userdata));
        // A backend may fire this at device release, after the resource table and the event queue
        // it posts to are gone (wgpu does); the queue outlives the table, so a live owner is the test.
        if (done->owner.expired()) return;
        const auto callback = done->timed ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        if (done->timed) {
            waste::counters().queueCallbackMicros.fetch_add(
                std::chrono::duration_cast<std::chrono::microseconds>(callback - done->submitted).count(), std::memory_order_relaxed);
            waste::count(waste::counters().queueCallbacks);
        }
        done->events->post([owner = done->owner, serial = done->serial, complete = done->complete, timed = done->timed, callback]() {
            if (auto shared = owner.lock()) {
                if (timed) waste::counters().queueDeliveryMicros.fetch_add(
                    std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - callback).count(), std::memory_order_relaxed);
                complete(shared, serial);
            }
        });
    };
    wgpuQueueOnSubmittedWorkDone(queue, info);
}

// Batched submits wait here (web host: one thread, one queue), with the table serial each one took.
// ponytail: one process-wide batch, since the web host has one device; key it by queue if a second appears.
struct Batched {
    WGPUCommandBuffer commands;
    const void* table;
    std::weak_ptr<void> owner;
    EventQueue* events;
    uint64_t serial;
    std::optional<std::vector<WGPUBuffer>> reads;  // none: any buffer of `table`, or of a table that does not batch
};
struct Batch {
    std::mutex mutex;
    WGPUQueue queue = nullptr;
    std::shared_ptr<GpuThread> thread;
    std::vector<Batched> waiting;
    std::atomic<uint64_t> queueSubmits = 0;  // a GPU thread's submits count too

    void flush(void (*complete)(const std::shared_ptr<void>&, uint64_t)) {
        if (waiting.empty()) return;
        auto send = [this, queue = std::exchange(queue, nullptr), entries = std::move(waiting), complete] {
            std::vector<WGPUCommandBuffer> commands;
            commands.reserve(entries.size());
            for (const Batched& entry : entries) commands.push_back(entry.commands);
            wgpuQueueSubmit(queue, commands.size(), commands.data());
            waste::debugAdd(waste::counters().queueSubmits);
            ++queueSubmits;
            for (WGPUCommandBuffer command : commands) wgpuCommandBufferRelease(command);
            // Completion is in order: one callback per submission table, for its last serial.
            for (size_t i = 0; i < entries.size(); ++i) {
                const Batched& entry = entries[i];
                bool last = true;
                for (size_t j = i + 1; j < entries.size() && last; ++j)
                    last = entries[j].owner.owner_before(entry.owner) || entry.owner.owner_before(entries[j].owner);
                if (last) onWorkDone(queue, entry.owner, entry.events, entry.serial, complete);
            }
        };
        waiting.clear();
        if (auto worker = std::move(thread)) worker->post(std::move(send));
        else send();
    }
};
Batch& batch() {
    static Batch instance;
    return instance;
}

}  // namespace

void GpuResources::flushSubmits() {
    Batch& b = batch();
    const std::lock_guard lock(b.mutex);
    b.flush(complete);
}

uint64_t GpuResources::queueSubmits() { return batch().queueSubmits; }

void GpuResources::complete(const std::shared_ptr<void>& owner, uint64_t serial) {
    auto* shared = static_cast<Shared*>(owner.get());
    std::lock_guard lock(shared->mutex);
    shared->completed = std::max(shared->completed, serial);
    shared->collect();
}

bool GpuResources::waitingMayRead(WGPUBuffer buffer) const {
    Batch& b = batch();
    const std::lock_guard lock(b.mutex);
    if (b.queue != queue_) return false;
    for (const Batched& entry : b.waiting) {
        if (entry.reads ? std::find(entry.reads->begin(), entry.reads->end(), buffer) != entry.reads->end()
                        : !batching_ || entry.table == this)
            return true;
    }
    return false;
}

uint64_t GpuResources::submit(WGPUCommandBuffer commands) { return submit(commands, batching_, nullptr); }

uint64_t GpuResources::submit(WGPUCommandBuffer commands, std::vector<WGPUBuffer> reads) {
    return submit(commands, true, &reads);
}

uint64_t GpuResources::submit(WGPUCommandBuffer commands, bool batch_, std::vector<WGPUBuffer>* reads) {
    uint64_t serial;
    {
        std::lock_guard lock(shared_->mutex);
        serial = ++shared_->submitted;
    }
    Batch& b = batch();
    const std::lock_guard lock(b.mutex);
    if (!b.waiting.empty() && (b.queue != queue_ || b.thread != shared_->thread)) b.flush(complete);
    if (batch_ || !b.waiting.empty()) {
        b.queue = queue_;
        b.thread = shared_->thread;
        b.waiting.push_back(Batched{commands, this, std::weak_ptr<void>(shared_), &events_, serial,
                                    reads ? std::optional(std::move(*reads)) : std::nullopt});
        if (!batch_) b.flush(complete);
        return serial;
    }
    post([queue = queue_, commands, owner = std::weak_ptr<void>(shared_), events = &events_, serial] {
        wgpuQueueSubmit(queue, 1, &commands);
        waste::debugAdd(waste::counters().queueSubmits);
        ++batch().queueSubmits;
        wgpuCommandBufferRelease(commands);
        onWorkDone(queue, owner, events, serial, complete);
    });
    return serial;
}

void GpuResources::poll() {
    post([instance = instance_, device = device_] { deliverEvents(instance, device); });
}

}  // namespace tn::engine
