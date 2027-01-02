#include "buffers.h"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <limits>
#include <utility>
#ifdef __EMSCRIPTEN__
#include <emscripten/console.h>
#endif

namespace tn::engine {

uint32_t scalarSize(Scalar scalar) {
    switch (scalar) {
        case Scalar::I8:
        case Scalar::U8: return 1;
        case Scalar::I16:
        case Scalar::U16: return 2;
        case Scalar::F32:
        case Scalar::I32:
        case Scalar::U32: return 4;
        case Scalar::F64: return 8;
    }
    return 1;
}

BufferStore::BufferStore(Scalar scalar, uint64_t count) : scalar_(scalar) {
    const uint64_t size = scalarSize(scalar);
    // A count whose byte size overflows is clamped to empty rather than wrapped to a small buffer.
    bytes_.resize(count <= std::numeric_limits<uint64_t>::max() / size ? count * size : 0);
}

// One range over all of them uploads more bytes than needed, and the same data.
void BufferStore::collapseUpdateRanges() {
    uint64_t from = ranges_.front().start, to = 0;
    for (const UpdateRange& range : ranges_) {
        from = std::min(from, range.start);
        to = std::max(to, range.start + range.count);
    }
    ranges_.assign(1, {from, to - from});
    static std::atomic_flag warned{};
    if (warned.test_and_set(std::memory_order_relaxed)) return;
    constexpr const char* message =
        "TN_UPDATE_RANGES_COLLAPSED: an attribute held more than 4096 update ranges, so the engine merged them "
        "into one. No draw consumes this attribute, or the game writes thousands of separate slots between two draws.";
#ifdef __EMSCRIPTEN__
    emscripten_console_warn(message);
#else
    std::fprintf(stderr, "%s\n", message);
#endif
}

void BufferStore::mergeUpdateRange(uint64_t start, uint64_t count) {
    // A range that the list already covers adds nothing. Without this, two slots that do not touch grow the list on
    // each write of a set that is not drawn.
    // ponytail: linear search, sorted intervals if a set ever holds thousands of separate slots
    for (const UpdateRange& range : ranges_)
        if (start >= range.start && start + count <= range.start + range.count) return;
    if (ranges_.empty()) {
        ranges_.push_back({start, count});
        return;
    }
    UpdateRange& last = ranges_.back();
    const uint64_t lastEnd = last.start + last.count;
    const uint64_t end = start + count;
    if (start > lastEnd || end < last.start) {
        ranges_.push_back({start, count});
        if (ranges_.size() > kMaxUpdateRanges) collapseUpdateRanges();
        return;
    }
    const uint64_t mergedStart = std::min(last.start, start);
    const uint64_t mergedEnd = std::max(lastEnd, end);
    last.start = mergedStart;
    last.count = mergedEnd - mergedStart;
}

BufferError BufferStore::validate(uint64_t byteOffset, uint64_t byteLength, uint64_t byteStride) const {
    const uint64_t capacity = bytes_.size();
    // Subtraction, not addition: offset + length can wrap, capacity - offset cannot once offset fits.
    if (byteOffset > capacity || byteLength > capacity - byteOffset) return BufferError::Range;
    const uint32_t size = scalarSize(scalar_);
    if (byteOffset % size != 0 || byteLength % size != 0) return BufferError::Layout;
    if (byteStride != 0 && (byteStride % size != 0 || byteStride > capacity)) return BufferError::Layout;
    return BufferError::None;
}

void BufferStore::needsUpdate() {
    ++version_;
    if (!exposed_) return;
    if (ranges_.empty()) {
        dirtyAll_ = true;
        dirtyByteRanges_.clear();
    }
    const uint64_t size = scalarSize(scalar_);
    for (const UpdateRange& range : ranges_) {
        const uint64_t start = std::min(range.start, count());
        recordDirtyBytes(start * size, std::min(range.count, count() - start) * size);
    }
}

void BufferStore::foldItemWriteRanges() const {
    const uint32_t ranges = std::exchange(itemWrites_[1], 0);
    if (ranges > kItemWriteRanges) {
        dirtyAll_ = true;
        dirtyByteRanges_.clear();
        return;
    }
    const uint64_t size = scalarSize(scalar_);
    for (uint32_t i = 0; i < ranges; ++i) {
        const uint64_t first = itemWrites_[2 + 2 * i], end = itemWrites_[3 + 2 * i];
        if (end > first) recordDirtyBytes(first * size, (end - first) * size);
    }
}

void BufferStore::recordDirtyBytes(uint64_t byteOffset, uint64_t byteLength) const {
    if (dirtyAll_ || byteLength == 0) return;
    const uint64_t byteEnd = byteOffset + byteLength;
    if (!dirtyByteRanges_.empty()) {
        auto& back = dirtyByteRanges_.back();
        const uint64_t backEnd = back.start + back.count;
        if (byteOffset <= backEnd && byteEnd >= back.start) {
            const uint64_t mergedStart = std::min(back.start, byteOffset);
            const uint64_t mergedEnd = std::max(backEnd, byteEnd);
            back.start = mergedStart;
            back.count = mergedEnd - mergedStart;
            return;
        }
    }
    if (dirtyByteRanges_.size() >= 512) {
        dirtyAll_ = true;
        dirtyByteRanges_.clear();
        return;
    }
    dirtyByteRanges_.push_back({byteOffset, byteLength});
}

BufferError BufferStore::write(uint64_t byteOffset, const void* source, uint64_t byteLength) {
    const BufferError error = validate(byteOffset, byteLength);
    if (error != BufferError::None) return error;
    pull();
    ++writes_;
    if (byteLength > 0) std::memcpy(bytes_.data() + byteOffset, source, byteLength);
    recordDirtyBytes(byteOffset, byteLength);
    return BufferError::None;
}

BufferError BufferStore::read(uint64_t byteOffset, void* destination, uint64_t byteLength) const {
    const BufferError error = validate(byteOffset, byteLength);
    if (error != BufferError::None) return error;
    pull();
    if (byteLength > 0) std::memcpy(destination, bytes_.data() + byteOffset, byteLength);
    return BufferError::None;
}

bool BufferStore::resize(uint64_t count) {
    if (leases_ > 0) {
        pendingCount_ = count;
        resizePending_ = true;
        return false;
    }
    const uint64_t size = scalarSize(scalar_);
    const uint64_t bytes = count <= std::numeric_limits<uint64_t>::max() / size ? count * size : 0;
    if (bytes == bytes_.size()) return true;
    pull();
    // A fresh allocation every time, so the storage really moves and stale readers are caught.
    decltype(bytes_) next(bytes);
    // memcpy with a null pointer is undefined even for zero bytes, and empty storage has none.
    const uint64_t kept = std::min<uint64_t>(bytes, bytes_.size());
    if (kept > 0) std::memcpy(next.data(), bytes_.data(), kept);
    if (bytes > kept) std::memset(next.data() + kept, 0, bytes - kept);
    bytes_.swap(next);
    ++epoch_;
    ++writes_;
    dirtyAll_ = true;
    dirtyByteRanges_.clear();
    return true;
}

void BufferStore::fill() const {
    auto* data = const_cast<std::byte*>(bytes_.data());
    uint64_t written = 0;
    if (deferred_) {
        deferred_ = false;
        const uint64_t size = scalarSize(scalar_);
        written = std::min<uint64_t>(pullHook(*this, data), bytes_.size() / size) * size;
    }
    if (unfilled_ && bytes_.size() > written) std::memset(data + written, 0, bytes_.size() - written);
    unfilled_ = false;
    dirtyAll_ = true;
    dirtyByteRanges_.clear();
}

void BufferStore::releaseLease() {
    if (leases_ == 0) return;
    if (--leases_ == 0 && resizePending_) {
        resizePending_ = false;
        resize(pendingCount_);
    }
}

}  // namespace tn::engine
