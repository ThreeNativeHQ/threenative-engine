/**
 * DerivedAssetStore — the native app-private store behind `ctx.assets.memo` (PRD-993).
 *
 * One directory per app identity under the platform's app-private data directory. Each entry is an
 * opaque payload written through a temporary file and published by an atomic rename; reads validate
 * the header, key digest, declared length and checksum before returning bytes. A byte budget evicts
 * the oldest entries, and every failure is reported by reason so the JS side can rebuild safely.
 */
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace mystral {
namespace storage {

struct DerivedAssetReadResult {
    enum class Status { Hit, Miss, Rejected, Unavailable };
    Status status = Status::Miss;
    std::vector<uint8_t> bytes;
    std::string reason;
};

struct DerivedAssetWriteResult {
    enum class Status { Stored, OverBudget, Unavailable };
    Status status = Status::Unavailable;
    size_t bytes = 0;
    size_t evicted = 0;
    std::string reason;
};

class DerivedAssetStore {
public:
    static constexpr size_t kDefaultBudgetBytes = 64u * 1024u * 1024u;
    static constexpr size_t kHeaderBytes = 32;

    DerivedAssetStore(std::string root, size_t budgetBytes = kDefaultBudgetBytes);

    const std::string& root() const { return root_; }
    size_t budgetBytes() const { return budget_; }

    /** The per-app store directory: apps keep separate namespaces under one storage root. */
    static std::string storageRoot(const std::string& storageDirectory, const std::string& identity);
    /** Stable FNV-1a 64 digest, hex-encoded, used for file names and the header key guard. */
    static uint64_t digest64(const uint8_t* data, size_t size, uint64_t seed = 1469598103934665603ULL);
    static std::string digestHex(uint64_t value);
    static std::string keyDigestHex(const std::string& key);
    /** Content digest of a file, or empty when it cannot be read. */
    static std::string fileContentDigest(const std::string& path);

    std::string entryPath(const std::string& key) const;

    DerivedAssetReadResult read(const std::string& key);
    DerivedAssetWriteResult write(const std::string& key, const void* data, size_t size);
    bool remove(const std::string& key);
    size_t bytesUsed() const;

private:
    bool ensureDirectory() const;
    bool removeFile(const std::string& path) const;

    std::string root_;
    size_t budget_;
};

}  // namespace storage
}  // namespace mystral
