#include "derived_asset_store.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <process.h>
#define TN_STORE_GETPID _getpid
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#define TN_STORE_GETPID getpid
#endif

namespace mystral {
namespace storage {

namespace fs = std::filesystem;

namespace {

constexpr std::array<uint8_t, 4> kMagic{'T', 'N', 'D', 'A'};
constexpr uint32_t kVersion = 1;
constexpr size_t kMagicsize = 4;
constexpr size_t kVersionOffset = 4;
constexpr size_t kKeyOffset = 8;
constexpr size_t kLengthOffset = 16;
constexpr size_t kChecksumOffset = 24;

std::atomic<uint64_t> gTempCounter{0};

void putU32(uint8_t* out, uint32_t value) {
    for (size_t i = 0; i < 4; ++i) out[i] = static_cast<uint8_t>((value >> (8 * i)) & 0xff);
}

void putU64(uint8_t* out, uint64_t value) {
    for (size_t i = 0; i < 8; ++i) out[i] = static_cast<uint8_t>((value >> (8 * i)) & 0xff);
}

uint32_t getU32(const uint8_t* in) {
    uint32_t value = 0;
    for (size_t i = 0; i < 4; ++i) value |= static_cast<uint32_t>(in[i]) << (8 * i);
    return value;
}

uint64_t getU64(const uint8_t* in) {
    uint64_t value = 0;
    for (size_t i = 0; i < 8; ++i) value |= static_cast<uint64_t>(in[i]) << (8 * i);
    return value;
}

uint64_t fnvUpdate(uint64_t hash, const uint8_t* data, size_t size) {
    for (size_t i = 0; i < size; ++i) {
        hash ^= data[i];
        hash *= 1099511628211ULL;
    }
    return hash;
}

bool readWholeFile(const std::string& path, std::vector<uint8_t>& out) {
    std::error_code ec;
    const auto size = fs::file_size(path, ec);
    if (ec || size > (512u * 1024u * 1024u)) return false;
    out.resize(static_cast<size_t>(size));
    if (size == 0) return true;
    std::ifstream in(path, std::ios::binary);
    if (!in) return false;
    in.read(reinterpret_cast<char*>(out.data()), static_cast<std::streamsize>(out.size()));
    return static_cast<size_t>(in.gcount()) == out.size();
}

}  // namespace

DerivedAssetStore::DerivedAssetStore(std::string root, size_t budgetBytes)
    : root_(std::move(root)), budget_(budgetBytes) {}

std::string DerivedAssetStore::digestHex(uint64_t value) {
    static const char* digits = "0123456789abcdef";
    std::string hex(16, '0');
    for (size_t i = 0; i < 16; ++i) hex[15 - i] = digits[(value >> (4 * i)) & 0xf];
    return hex;
}

uint64_t DerivedAssetStore::digest64(const uint8_t* data, size_t size, uint64_t seed) {
    return fnvUpdate(seed, data, size);
}

std::string DerivedAssetStore::keyDigestHex(const std::string& key) {
    return digestHex(digest64(reinterpret_cast<const uint8_t*>(key.data()), key.size()));
}

std::string DerivedAssetStore::storageRoot(const std::string& storageDirectory,
                                           const std::string& identity) {
    if (storageDirectory.empty()) return {};
    return storageDirectory + "/derived-assets/" + keyDigestHex(identity);
}

std::string DerivedAssetStore::fileContentDigest(const std::string& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) return {};
    uint64_t hash = 1469598103934665603ULL;
    std::vector<char> chunk(64 * 1024);
    while (in) {
        in.read(chunk.data(), static_cast<std::streamsize>(chunk.size()));
        const auto count = static_cast<size_t>(in.gcount());
        if (count == 0) break;
        hash = fnvUpdate(hash, reinterpret_cast<const uint8_t*>(chunk.data()), count);
    }
    if (!in.eof()) return {};
    return digestHex(hash);
}

std::string DerivedAssetStore::entryPath(const std::string& key) const {
    return root_ + "/" + keyDigestHex(key) + ".tna";
}

bool DerivedAssetStore::removeFile(const std::string& path) const {
    std::error_code ec;
    fs::remove(path, ec);
    return !ec;
}

bool DerivedAssetStore::ensureDirectory() const {
    if (root_.empty()) return false;
    std::error_code ec;
    const bool existed = fs::exists(root_, ec);
    if (ec) return false;
    if (!existed) {
        fs::create_directories(root_, ec);
        if (ec) return false;
#ifndef _WIN32
        if (::chmod(root_.c_str(), 0700) != 0) return false;
#endif
    }
    return fs::is_directory(root_, ec) && !ec;
}

DerivedAssetReadResult DerivedAssetStore::read(const std::string& key) {
    DerivedAssetReadResult result;
    if (root_.empty()) {
        result.status = DerivedAssetReadResult::Status::Unavailable;
        result.reason = "no-storage";
        return result;
    }
    const std::string path = entryPath(key);
    std::error_code ec;
    if (!fs::exists(path, ec)) {
        result.status = DerivedAssetReadResult::Status::Miss;
        result.reason = ec ? "stat-failed" : "missing";
        if (ec) result.status = DerivedAssetReadResult::Status::Unavailable;
        return result;
    }
    if (!fs::is_regular_file(path, ec)) {
        result.status = DerivedAssetReadResult::Status::Unavailable;
        result.reason = "not-a-file";
        return result;
    }
    std::vector<uint8_t> file;
    if (!readWholeFile(path, file)) {
        result.status = DerivedAssetReadResult::Status::Unavailable;
        result.reason = "read-failed";
        return result;
    }
    const auto reject = [&](const char* reason) {
        removeFile(path);
        result.status = DerivedAssetReadResult::Status::Rejected;
        result.reason = reason;
        return result;
    };
    if (file.size() < kHeaderBytes) return reject("truncated-header");
    if (!std::equal(kMagic.begin(), kMagic.end(), file.begin())) return reject("bad-magic");
    if (getU32(file.data() + kVersionOffset) != kVersion) return reject("unsupported-version");
    if (file.size() > budget_) return reject("entry-exceeds-budget");
    const uint64_t expectedKey = digest64(reinterpret_cast<const uint8_t*>(key.data()), key.size());
    if (getU64(file.data() + kKeyOffset) != expectedKey) return reject("key-mismatch");
    const uint64_t declaredLength = getU64(file.data() + kLengthOffset);
    if (declaredLength != static_cast<uint64_t>(file.size() - kHeaderBytes))
        return reject("length-mismatch");
    const uint64_t declaredChecksum = getU64(file.data() + kChecksumOffset);
    const uint64_t actualChecksum =
        digest64(file.data() + kHeaderBytes, static_cast<size_t>(declaredLength));
    if (declaredChecksum != actualChecksum) return reject("checksum-mismatch");
    result.bytes.assign(file.begin() + kHeaderBytes, file.end());
    result.status = DerivedAssetReadResult::Status::Hit;
    // Touch the entry so eviction treats it as recently used.
    fs::last_write_time(path, fs::file_time_type::clock::now(), ec);
    return result;
}

DerivedAssetWriteResult DerivedAssetStore::write(const std::string& key, const void* data, size_t size) {
    DerivedAssetWriteResult result;
    if (data == nullptr && size > 0) {
        result.reason = "invalid-payload";
        return result;
    }
    const size_t total = kHeaderBytes + size;
    if (total > budget_) {
        result.status = DerivedAssetWriteResult::Status::OverBudget;
        result.reason = "entry-exceeds-budget";
        result.bytes = size;
        return result;
    }
    if (!ensureDirectory()) {
        result.reason = "directory-failed";
        return result;
    }
    const std::string target = entryPath(key);

    struct Existing {
        std::string path;
        size_t size = 0;
        fs::file_time_type modified{};
        bool isTarget = false;
    };
    std::vector<Existing> entries;
    size_t existingTotal = 0;
    size_t targetSize = 0;
    std::error_code ec;
    for (fs::directory_iterator it(root_, ec), end; !ec && it != end; it.increment(ec)) {
        std::error_code entryError;
        if (!it->is_regular_file(entryError) || entryError) continue;
        if (it->path().extension() != ".tna") continue;
        Existing entry;
        entry.path = it->path().string();
        entry.size = static_cast<size_t>(it->file_size(entryError));
        if (entryError) continue;
        entry.modified = it->last_write_time(entryError);
        if (entryError) entry.modified = fs::file_time_type{};
        entry.isTarget = it->path().filename() == fs::path(target).filename();
        if (entry.isTarget) targetSize = entry.size;
        existingTotal += entry.size;
        entries.push_back(std::move(entry));
    }
    if (ec) {
        result.reason = "directory-scan-failed";
        return result;
    }
    size_t projected = existingTotal - targetSize + total;
    if (projected > budget_) {
        std::sort(entries.begin(), entries.end(), [](const Existing& left, const Existing& right) {
            if (left.modified != right.modified) return left.modified < right.modified;
            return left.path < right.path;
        });
        for (const auto& entry : entries) {
            if (projected <= budget_) break;
            if (entry.isTarget) continue;
            if (!removeFile(entry.path)) {
                result.reason = "evict-failed";
                return result;
            }
            projected = projected > entry.size ? projected - entry.size : 0;
            result.evicted += 1;
        }
    }
    if (projected > budget_) {
        result.status = DerivedAssetWriteResult::Status::OverBudget;
        result.reason = "budget-exhausted";
        result.bytes = size;
        return result;
    }

    std::vector<uint8_t> header(kHeaderBytes, 0);
    std::copy(kMagic.begin(), kMagic.end(), header.begin());
    putU32(header.data() + kVersionOffset, kVersion);
    putU64(header.data() + kKeyOffset,
           digest64(reinterpret_cast<const uint8_t*>(key.data()), key.size()));
    putU64(header.data() + kLengthOffset, static_cast<uint64_t>(size));
    putU64(header.data() + kChecksumOffset,
           digest64(static_cast<const uint8_t*>(data), size));
    const std::string temporary =
        target + ".tmp." + std::to_string(static_cast<long long>(TN_STORE_GETPID())) + "." +
        std::to_string(gTempCounter.fetch_add(1, std::memory_order_relaxed));

    const auto fail = [&](const char* reason) {
        removeFile(temporary);
        result.status = DerivedAssetWriteResult::Status::Unavailable;
        result.reason = reason;
        result.bytes = size;
        return result;
    };

#ifndef _WIN32
    const int fd = ::open(temporary.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    if (fd < 0) return fail("temporary-open-failed");
    const auto writeAll = [&](const uint8_t* bytes, size_t count) {
        size_t written = 0;
        while (written < count) {
            const ssize_t step = ::write(fd, bytes + written, count - written);
            if (step <= 0) {
                if (step < 0 && errno == EINTR) continue;
                return false;
            }
            written += static_cast<size_t>(step);
        }
        return true;
    };
    if (!writeAll(header.data(), header.size()) ||
        (size > 0 && !writeAll(static_cast<const uint8_t*>(data), size))) {
        ::close(fd);
        return fail("write-failed");
    }
    if (::fsync(fd) != 0) {
        ::close(fd);
        return fail("sync-failed");
    }
    if (::close(fd) != 0) return fail("close-failed");
    if (::rename(temporary.c_str(), target.c_str()) != 0) return fail("replace-failed");
#else
    {
        std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
        if (!out) return fail("temporary-open-failed");
        out.write(reinterpret_cast<const char*>(header.data()),
                  static_cast<std::streamsize>(header.size()));
        if (size > 0)
            out.write(static_cast<const char*>(data), static_cast<std::streamsize>(size));
        out.flush();
        if (!out) return fail("write-failed");
    }
    if (!MoveFileExA(temporary.c_str(), target.c_str(),
                     MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
        return fail("replace-failed");
#endif
    result.status = DerivedAssetWriteResult::Status::Stored;
    result.bytes = size;
    return result;
}

bool DerivedAssetStore::remove(const std::string& key) {
    if (root_.empty()) return false;
    std::error_code ec;
    const std::string path = entryPath(key);
    return fs::remove(path, ec) && !ec;
}

size_t DerivedAssetStore::bytesUsed() const {
    if (root_.empty()) return 0;
    std::error_code ec;
    size_t total = 0;
    for (fs::directory_iterator it(root_, ec), end; !ec && it != end; it.increment(ec)) {
        std::error_code entryError;
        if (!it->is_regular_file(entryError) || entryError) continue;
        if (it->path().extension() != ".tna") continue;
        const auto size = it->file_size(entryError);
        if (!entryError) total += static_cast<size_t>(size);
    }
    return total;
}

}  // namespace storage
}  // namespace mystral
