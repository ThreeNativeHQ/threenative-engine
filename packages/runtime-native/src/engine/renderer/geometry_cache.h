#pragma once

#include <array>
#include <cstdint>
#include <deque>
#include <memory>
#include <unordered_map>
#include <utility>
#include <vector>

#include "engine/foundation/buffers.h"
#include "engine/renderer/gpu_resources.h"

namespace tn::engine {

/**
 * GPU copies of attribute stores (PRD-514). A store is uploaded once, then again only when its
 * BufferAttribute version moves — and then only its update ranges when it has any, which is three's
 * contract. An unchanged frame uploads nothing.
 */
class GeometryCache {
public:
    explicit GeometryCache(GpuResources& gpu) : gpu_(gpu) {}

    /**
     * The GPU buffer for a store, uploaded or refreshed as its version requires; the update ranges
     * it consumed are cleared, as three's renderer does. Usage is a WGPUBufferUsage, and every usage a
     * store is synced with is kept: a store bound as storage and as vertex or indirect data is one
     * buffer carrying both, re-created with the union when a later caller needs one it lacks.
     */
    Handle sync(BufferStore& store, uint32_t usage);
    /** Fast lookup for passes drawing a subset of `plan` already synced this frame; falls back to `sync` if unseen. */
    Handle syncIfMissing(BufferStore& store, uint32_t usage) {
        if (sweptAt_ == BufferStore::released()) {
            const QuickSlot& quick = quick_[quickIndex(&store)];
            if (quick.store == &store && (quick.entry->usage & usage) == usage) return quick.entry->buffer;
        }
        const auto it = entries_.find(&store);
        if (it != entries_.end() && (it->second.usage & usage) == usage && (!it->second.tracked || !it->second.owner.expired()))
            return it->second.buffer;
        return sync(store, usage);
    }
    /**
     * What encode needs of a synced store, read from the cache and never from the store: the
     * render thread (PRD-613) encodes while JavaScript may still write the store. Throws for a
     * store this frame's sync pass did not reach.
     */
    struct Resolved {
        Handle buffer;
        uint64_t bytes = 0;  // the store's byteLength at its last sync
        Scalar scalar = Scalar::F32;
    };
    Resolved resolved(const BufferStore& store) const;
    bool usedAsStorage(const BufferStore& store) const {
        const auto entry = entries_.find(&store);
        return entry != entries_.end() && (entry->second.usage & WGPUBufferUsage_Storage) != 0;
    }
    /**
     * Remembers a store that a later draw needs: `trickle` sends it in parts. A store that is on the GPU already, or that
     * nobody shares, is synced now. A draw that comes first syncs the whole store, as if it was never queued.
     */
    void queue(BufferStore& store, uint32_t usage);
    /** Sends up to `bytes` of the queued stores, first come first served. A large store takes several calls, and one that changes on the way goes whole. */
    void trickle(uint64_t bytes);
    /** Stores queued so far, and how many of them are settled: sent, drawn or dead. Everything queued now is on the GPU once `settled()` reaches this `queued()`. */
    uint64_t queued() const { return settled_ + queue_.size(); }
    uint64_t settled() const { return settled_; }
    /** Drops a store's GPU copy (deferred until the GPU is done with it). */
    void forget(const BufferStore& store);
    /**
     * Drops the GPU copies of shared-owned stores that no longer exist or that a geometry's
     * `dispose()` released; the renderer calls it per frame.
     */
    void sweep();

    struct Stats {
        uint64_t fullUploads = 0;
        uint64_t rangeUploads = 0;
        uint64_t bytesUploaded = 0;
        /** Sweeps that walked the entries; one with no store released since the last is skipped. */
        uint64_t sweeps = 0;
    };
    const Stats& stats() const { return stats_; }
    /** GPU copies held; the renderer-updates test bounds it. */
    size_t entries() const { return entries_.size(); }

private:
    void upload(Handle buffer, const BufferStore& store, uint64_t offset, uint64_t size);
    struct Entry {
        Handle buffer;
        uint64_t byteLength = 0;
        uint32_t version = 0;
        uint64_t epoch = 0;
        // The store's owner when it is shared-owned: an expired one is a released store, whose
        // address a new store may now hold. Stores outside a shared_ptr are never swept.
        std::weak_ptr<const BufferStore> owner;
        bool tracked = false;
        uint32_t releases = 0;  // the store's gpuReleases() when this copy was made
        uint64_t bytes = 0;     // the store's byteLength() at its last sync (unpadded)
        Scalar scalar = Scalar::F32;
        WGPUBufferUsage usage = 0;  // the usages this copy was created with, CopyDst included
    };
    /**
     * The store a slot last resolved, probed by address before the map descent: a frame re-syncs a store once per
     * pass it draws in, and a 256-entry direct-mapped table answers the steady ones without hashing a pointer.
     * `entry` stays valid until that store is forgotten or swept, which resets the slot.
     */
    struct QuickSlot {
        const BufferStore* store = nullptr;
        Entry* entry = nullptr;
    };
    static std::size_t quickIndex(const BufferStore* store) {
        const auto bits = reinterpret_cast<uintptr_t>(store);
        return ((bits >> 6) ^ (bits >> 14)) & 255;
    }
    /** A store `trickle` still has to send. Only the first one can have a buffer: `copy` is what its entry will be. */
    struct Queued {
        std::weak_ptr<BufferStore> store;
        uint32_t usage = 0;
        uint32_t releases = 0;  // the store's gpuReleases() when it was queued: a later one means dispose()
        Entry copy;
        uint64_t sent = 0;
    };
    GpuResources& gpu_;
    std::deque<Queued> queue_;
    uint64_t settled_ = 0;
    uint64_t sweptAt_ = ~uint64_t{0};  // BufferStore::released() at the last sweep
    std::unordered_map<const BufferStore*, Entry> entries_;
    std::array<QuickSlot, 256> quick_{};
    std::vector<std::pair<uint64_t, uint64_t>> spans_;  // sync's byte ranges, kept to reuse its storage
    Stats stats_;
};

}  // namespace tn::engine
