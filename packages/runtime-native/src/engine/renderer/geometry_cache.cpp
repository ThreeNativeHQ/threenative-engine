#include "geometry_cache.h"
#include "engine/foundation/frame_work.h"
#include "engine/foundation/waste_counters.h"

#include <algorithm>
#include <cstring>
#include <stdexcept>
#include <vector>

namespace tn::engine {

// One write of `trickle`. A browser stages a larger one in memory of its own (gpu_resources.cpp, kInitialWriteBytes).
constexpr uint64_t kPartBytes = 128u << 10;
// A write from this size on is noted for the freeze report. A smaller one is a normal frame's, which reads no clock.
constexpr uint64_t kNotedBytes = 64u << 10;

// GPU buffer writes are whole 4-byte words. A range is widened to words; a final partial word
// (an odd-count uint16 index buffer) goes up through a zero-padded copy, never dropped.
void GeometryCache::upload(Handle buffer, const BufferStore& store, uint64_t offset, uint64_t size) {
    const uint64_t begin = offset & ~uint64_t{3};
    const uint64_t end = std::min<uint64_t>(offset + size, store.byteLength());
    if (end <= begin) return;
    const uint64_t whole = (end - begin) & ~uint64_t{3};
    const bool noted = end - begin >= kNotedBytes;
    const auto started = noted ? FrameWork::Clock::now() : FrameWork::Clock::time_point{};
    if (whole) gpu_.writeBuffer(buffer, begin, store.data() + begin, whole);
    if (const uint64_t tail = (end - begin) - whole) {
        uint8_t word[4] = {};
        std::memcpy(word, store.data() + begin + whole, tail);
        gpu_.writeBuffer(buffer, begin + whole, word, 4);
    }
    if (noted) frameWork().note(FrameWork::Kind::Geometry, started, end - begin, {}, &store);
    stats_.bytesUploaded += end - begin;
    waste::debugAdd(waste::counters().attributeUploadBytes, whole + ((end - begin) != whole ? 4 : 0));
}

Handle GeometryCache::sync(BufferStore& store, uint32_t usage, bool compiling) {
    const uint64_t byteLength = (store.byteLength() + 3) & ~uint64_t{3};
    // Steady-state fast path: the slot this store resolved in answers without the map descent. When no BufferStore
    // was destroyed or disposed since the last sweep, a tracked entry cannot be expired, so skip the atomic weak_ptr
    // load too. Anything else falls through to the full path below, which is the same comparison.
    QuickSlot& quick = quick_[quickIndex(&store)];
    if (quick.storeId == store.id()) {
        Entry& e = *quick.entry;
        if ((!e.tracked || sweptAt_ == BufferStore::released()) &&
            (e.usage & usage) == usage &&
            e.byteLength == byteLength &&
            e.epoch == store.epoch() &&
            e.releases == store.gpuReleases() &&
            e.version == store.version()) {
            e.bytes = store.byteLength();
            e.scalar = store.scalar();
            return e.buffer;
        }
    }
    auto [it, isNew] = entries_.try_emplace(&store);
    Entry& e = it->second;
    // A released store's copy at this address belongs to the dead store, never to this one.
    if (!isNew && (e.storeId != store.id() || (e.tracked && e.owner.expired()))) {
        clearQuick(e);
        gpu_.destroy(e.buffer);
        e = Entry{};
        isNew = true;
    }
    e.bytes = store.byteLength();
    e.scalar = store.scalar();
    if (entries_.size() > quick_.size() && quick_.size() < kMaxQuickSlots) {
        quick_.assign(quick_.size() * 2, {});
    }
    quick_[quickIndex(&store)] = {store.id(), &e};
    e.storeId = store.id();
    // A store bound as storage and as vertex or indirect data is one buffer carrying every usage it is
    // bound with: wgpu validates a binding against the buffer's usage, and the first caller's usage used
    // to be the only one kept, so the second binding was refused (PRD-857). One bit test when nothing new.
    const bool widened = !isNew && (e.usage & usage) != usage;
    const bool resized = !isNew && (e.byteLength != byteLength || e.epoch != store.epoch());
    const bool released = !isNew && e.releases != store.gpuReleases();
    // A resize reallocates, and a disposed geometry let its copy go: the whole store goes up again.
    if (!isNew && (widened || e.byteLength != byteLength || e.epoch != store.epoch() || e.releases != store.gpuReleases())) {
        gpu_.destroy(e.buffer);
        isNew = true;
    }
    if (isNew) {
        if (betweenUploads) betweenUploads();
        // The union, so a copy re-created for another reason keeps every usage an earlier caller asked for.
        const auto started = FrameWork::Clock::now();
        const WGPUBufferUsage created = e.usage | usage | WGPUBufferUsage_CopyDst;
        e.buffer = gpu_.createBuffer(byteLength == 0 ? 4 : byteLength, created,
                                     static_cast<const BufferStore&>(store).data(), store.byteLength());
        // A null buffer would only fail later, in a render bundle, as a device error that names no geometry.
        if (!gpu_.buffer(e.buffer)) {
            clearQuick(e);
            entries_.erase(&store);
            throw std::runtime_error("TN_NATIVE_GEOMETRY_BUFFER_REFUSED: the device refused a buffer of " +
                                     std::to_string(byteLength) + " bytes for a geometry attribute of " +
                                     std::to_string(store.count()) + " items");
        }
        frameWork().note(FrameWork::Kind::Geometry, started, store.byteLength(), {}, &store);
        e.usage = created;
        e.byteLength = byteLength;
        e.epoch = store.epoch();
        e.owner = store.weak_from_this();
        e.tracked = !e.owner.expired();
        e.releases = store.gpuReleases();
        stats_.bytesUploaded += store.byteLength();
        waste::debugAdd(waste::counters().attributeUploadBytes, store.byteLength());
        ++stats_.fullUploads;
        // Attribute actual successful allocation bytes, with mutually exclusive reasons and a
        // separate explicit compile-versus-other-sync split. Explicitly released entries already swept are new
        // cache misses; no attempt is made to infer content duplicates or visibility from these.
        if (waste::debugEnabled().load(std::memory_order_relaxed)) {
            auto& w = waste::counters();
            const uint64_t bytes = store.byteLength();
            const auto count = [bytes](auto& copies, auto& total) {
                copies.fetch_add(1, std::memory_order_relaxed);
                total.fetch_add(bytes, std::memory_order_relaxed);
            };
            if (released) count(w.geometryReleaseCopies, w.geometryReleaseBytes);
            else if (resized) count(w.geometryResizeCopies, w.geometryResizeBytes);
            else if (widened) count(w.geometryWidenCopies, w.geometryWidenBytes);
            else count(w.geometryNewCopies, w.geometryNewBytes);
            if (compiling) count(w.geometryCompileCopies, w.geometryCompileBytes);
            else count(w.geometrySyncCopies, w.geometrySyncBytes);
        }
    } else if (store.version() != e.version) {
        const auto ranges = store.updateRanges();
        if (ranges.empty()) {
            upload(e.buffer, store, 0, store.byteLength());
            ++stats_.fullUploads;
        } else {
            // Ranges pile up for every frame the renderer did not reach, and a game that redraws a
            // window each frame adds an overlapping one each time: upload their union once, in byte
            // order, so a changed byte crosses to the GPU once however many ranges named it.
            const uint64_t elementSize = scalarSize(store.scalar());
            const uint64_t total = store.byteLength();
            spans_.clear();
            for (const UpdateRange& r : ranges) {
                if (r.count == 0 || r.start > total / elementSize) continue;
                const uint64_t begin = (r.start * elementSize) & ~uint64_t{3};
                const uint64_t end = std::min<uint64_t>(r.start * elementSize + std::min(r.count, total / elementSize) * elementSize, total);
                if (end > begin) spans_.push_back({begin, end});
            }
            std::sort(spans_.begin(), spans_.end());
            for (size_t i = 0; i < spans_.size();) {
                auto [begin, end] = spans_[i];
                for (++i; i < spans_.size() && spans_[i].first <= end; ++i) end = std::max(end, spans_[i].second);
                upload(e.buffer, store, begin, end - begin);
                ++stats_.rangeUploads;
            }
        }
    } else {
        return e.buffer;  // the steady state: nothing moves
    }
    store.clearUpdateRanges();
    e.version = store.version();
    return e.buffer;
}

void GeometryCache::queue(BufferStore& store, uint32_t usage) {
    auto shared = store.weak_from_this();
    if (shared.expired() || entries_.contains(&store)) return static_cast<void>(sync(store, usage, true));
    queue_.push_back({std::move(shared), usage, store.gpuReleases(), {}, 0});
}

void GeometryCache::trickle(uint64_t bytes) {
    while (bytes >= 4 && !queue_.empty()) {
        Queued& next = queue_.front();
        Entry& copy = next.copy;
        const auto store = next.store.lock();
        const auto settle = [&] { queue_.pop_front(); ++settled_; };
        // Nobody waits for a store that died, that the game disposed, or that a draw sent first.
        const bool needless = !store || store->gpuReleases() != next.releases || entries_.contains(store.get());
        const uint64_t byteLength = needless ? 0 : (store->byteLength() + 3) & ~uint64_t{3};
        const bool changed = next.sent > 0 && !needless && (copy.version != store->version() ||
                             copy.epoch != store->epoch() || copy.byteLength != byteLength);
        if (next.sent > 0 && (needless || changed)) gpu_.destroy(copy.buffer);
        if (needless) { settle(); continue; }
        // One that changed on the way goes at once: a store that changes in each frame would start again for ever.
        if (changed || (next.sent == 0 && byteLength <= bytes)) {
            const uint32_t usage = next.usage;
            settle();
            try { sync(*store, usage, true); } catch (const std::runtime_error&) {}  // the draw asks again, and names the refusal
            bytes -= std::min(bytes, std::max<uint64_t>(byteLength, 4));
            continue;
        }
        if (next.sent == 0) {
            copy.usage = next.usage | WGPUBufferUsage_CopyDst;
            copy.buffer = gpu_.createBuffer(byteLength, copy.usage);
            if (!gpu_.buffer(copy.buffer)) { settle(); continue; }  // as above
            copy.byteLength = byteLength;
            copy.version = store->version();
            copy.epoch = store->epoch();
            copy.releases = next.releases;
            copy.storeId = store->id();
            copy.owner = store;
            copy.tracked = true;
        }
        const uint64_t part = std::min({kPartBytes, bytes & ~uint64_t{3}, store->byteLength() - next.sent});
        upload(copy.buffer, *store, next.sent, part);
        next.sent += part;
        bytes -= std::min(bytes, part);
        if (next.sent < store->byteLength()) continue;
        copy.bytes = store->byteLength();
        copy.scalar = store->scalar();
        entries_.emplace(store.get(), std::move(copy));
        store->clearUpdateRanges();
        ++stats_.fullUploads;
        if (waste::debugEnabled().load(std::memory_order_relaxed)) {
            auto& w = waste::counters();
            for (auto* copies : {&w.geometryNewCopies, &w.geometryCompileCopies}) copies->fetch_add(1, std::memory_order_relaxed);
            for (auto* total : {&w.geometryNewBytes, &w.geometryCompileBytes}) total->fetch_add(store->byteLength(), std::memory_order_relaxed);
        }
        settle();
    }
}

GeometryCache::Resolved GeometryCache::resolved(const BufferStore& store) const {
    // The store is an address here and nothing more: it may be dead by now. The quick slots are
    // indexed by its id, so this takes the map.
    const auto it = entries_.find(&store);
    if (it == entries_.end()) throw std::runtime_error("TN_RENDER_THREAD_UNSYNCED: a drawn store reached encode without a sync");
    return {it->second.buffer, it->second.bytes, it->second.scalar};
}

void GeometryCache::clearQuick(const Entry& entry) {
    QuickSlot& quick = quick_[entry.storeId & (quick_.size() - 1)];
    if (quick.storeId == entry.storeId) quick = {};
}

void GeometryCache::forget(const BufferStore& store) {
    const auto it = entries_.find(&store);
    if (it == entries_.end()) return;
    clearQuick(it->second);
    gpu_.destroy(it->second.buffer);
    entries_.erase(it);
}

void GeometryCache::sweep() {
    // Only a store that died or let its copy go has anything to sweep; every pass of a frame asks.
    if (sweptAt_ == BufferStore::released()) return;
    sweptAt_ = BufferStore::released();
    ++stats_.sweeps;
    // A walk checks every entry, so no lock() per entry: a live owner is the store at the key.
    // ponytail: single-thread safe only; PRD-574 needs a strong reference if a second thread
    // can release stores.
    bool erased = false;
    for (auto it = entries_.begin(); it != entries_.end();) {
        const Entry& e = it->second;
        if (e.tracked && (e.owner.expired() || it->first->gpuReleases() != e.releases)) {
            gpu_.destroy(it->second.buffer);
            it = entries_.erase(it);
            erased = true;
        } else {
            ++it;
        }
    }
    // A swept entry's node is gone: every slot it filled points at a freed address.
    if (erased) std::fill(quick_.begin(), quick_.end(), QuickSlot{});
}

}  // namespace tn::engine
