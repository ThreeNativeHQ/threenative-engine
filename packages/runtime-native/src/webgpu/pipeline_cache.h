#pragma once

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <string_view>
#include <vector>

namespace mystral::webgpu {

// Disposable compiler data, never game assets. One cache file per app, not per identity generation.
inline constexpr size_t kPipelineCacheMaxBytes = 32u * 1024u * 1024u;
std::string pipelineCacheDigest(std::string_view bytes);

// The native process clock may start well before performance.now(). Observe readiness after a
// real present, then wait for a later present so a pre-ready loading frame cannot count as play.
class PipelineCachePlayableBoundary {
public:
    bool observe(bool ready, uint64_t present) {
        if (reported_ || present == 0) return false;
        if (!ready) { observedPresent_ = 0; return false; }
        if (observedPresent_ == 0) { observedPresent_ = present; return false; }
        if (present <= observedPresent_) return false;
        reported_ = true;
        return true;
    }
    bool reported() const { return reported_; }
private:
    uint64_t observedPresent_ = 0;
    bool reported_ = false;
};

struct PipelineCacheIdentity {
    std::string app, build, shaders, adapter, driver, backend, abi;
    bool complete() const;
    std::string key() const;
};

struct PipelineCacheRead {
    // validated is ONLY an envelope result. Only the device owner can report backend acceptance.
    std::string outcome, reason;
    std::vector<uint8_t> bytes;
};
struct PipelineCacheWrite {
    std::string outcome, reason;
    size_t bytes = 0;
    double elapsedMs = 0;
    double snapshotMs = 0;
};

class PipelineCacheStore {
public:
    PipelineCacheStore(std::string directory, PipelineCacheIdentity identity);
    PipelineCacheRead read() const noexcept;
    PipelineCacheWrite write(const uint8_t* bytes, size_t size) const noexcept;
    const std::string& path() const { return path_; }
    const PipelineCacheIdentity& identity() const { return identity_; }
private:
    std::string directory_, path_;
    PipelineCacheIdentity identity_;
};

// Dawn's device blob cache (`WGPUDawnCacheDeviceDescriptor`) asks for many small key/value
// entries while it compiles. They live here and persist as one PipelineCacheStore payload, so the
// envelope's identity, digest, bound and atomic replacement apply unchanged. A served entry is a
// real application-cache hit; a driver's own shader cache never passes through this object.
class PipelineBlobCache {
public:
    void arm(bool armed) { armed_ = armed; }
    bool armed() const { return armed_; }
    // Set when a device descriptor carries the callbacks; a cache no device calls is not attached.
    void markInstalled() { installed_ = true; }
    bool installed() const { return installed_; }
    // Dawn's contract: a null value asks for the size; a matching buffer receives the bytes.
    size_t load(const void* key, size_t keySize, void* value, size_t valueSize);
    void store(const void* key, size_t keySize, const void* value, size_t valueSize);
    // Replaces every entry. A malformed payload is refused whole and leaves the cache empty.
    bool decode(const std::vector<uint8_t>& payload);
    std::vector<uint8_t> encode() const;
    // Drops every entry and zeroes the counters; the armed state is unchanged. The cache is per
    // process, so each runtime starts from this rather than from the previous runtime's compiles.
    void reset();
    size_t bytes() const; // the encoded payload size; 0 while no entry is held
    uint64_t hits() const { return hits_; }
    uint64_t misses() const { return misses_; }
    uint64_t stores() const { return stores_; }
private:
    mutable std::mutex mutex_;
    std::unordered_map<std::string, std::string> entries_;
    size_t bytes_ = 8; // the encoded size: an entry count, then a length pair per entry
    std::atomic<bool> armed_{false}, installed_{false};
    std::atomic<uint64_t> hits_{0}, misses_{0}, stores_{0};
};
// The device descriptor needs it before the bindings state exists, so there is one per process.
PipelineBlobCache& processPipelineBlobCache();

} // namespace mystral::webgpu
