#include "package.h"

#include "engine/foundation/job_pool.h"

#include <algorithm>
#include <cstring>

namespace tn::engine::assets {

namespace {

// A bounds-checked little-endian cursor: every read is refused rather than run past the end.
struct Reader {
    std::span<const uint8_t> bytes;
    size_t at = 0;
    bool ok = true;

    bool need(size_t n) {
        if (!ok || n > bytes.size() || at > bytes.size() - n) ok = false;
        return ok;
    }
    template <typename T>
    T read() {
        T value{};
        if (!need(sizeof(T))) return value;
        for (size_t i = 0; i < sizeof(T); ++i) value |= static_cast<T>(T{bytes[at + i]} << (8 * i));
        at += sizeof(T);
        return value;
    }
    void raw(void* out, size_t n) {
        if (!need(n)) return;
        std::memcpy(out, bytes.data() + at, n);
        at += n;
    }
};

bool fail(PackageError& error, const char* code, std::string detail) {
    error = PackageError{code, std::move(detail)};
    return false;
}

std::string hex(const Sha256Digest& d) {
    static const char* digits = "0123456789abcdef";
    std::string out;
    for (uint8_t b : d) {
        out += digits[b >> 4];
        out += digits[b & 15];
    }
    return out;
}

/** Parses the header and table at the start of `bytes`, for a package of `size` bytes in all. */
bool parseTable(std::span<const uint8_t> bytes, uint64_t size, Package& out, PackageError& error) {
    out = Package{};
    if (bytes.size() < kPackageHeaderSize) return fail(error, "TN_PACKAGE_TRUNCATED", "shorter than the 24-byte header");
    if (std::memcmp(bytes.data(), "TNPK", 4) != 0) return fail(error, "TN_PACKAGE_MAGIC", "not a TNPK package");
    Reader r{bytes, 4};
    out.version = r.read<uint32_t>();
    // Refused before anything else is trusted: another revision may lay out its table differently.
    if (out.version != kPackageFormatVersion) {
        return fail(error, "TN_PACKAGE_VERSION",
                    "format " + std::to_string(out.version) + ", the engine reads " + std::to_string(kPackageFormatVersion));
    }
    const uint32_t count = r.read<uint32_t>();
    r.read<uint32_t>();  // reserved
    const uint64_t tableSize = r.read<uint64_t>();
    if (tableSize > bytes.size() - kPackageHeaderSize) {
        return fail(error, "TN_PACKAGE_TRUNCATED", "entry table runs past the end");
    }
    const uint64_t tableEnd = kPackageHeaderSize + tableSize;
    Reader table{bytes.first(static_cast<size_t>(tableEnd)), kPackageHeaderSize};
    // An entry needs at least 68 bytes, so a count the table cannot hold is refused before any allocation.
    if (count > tableSize / 68) return fail(error, "TN_PACKAGE_TRUNCATED", "entry count exceeds the table");
    out.entries.reserve(count);
    for (uint32_t i = 0; i < count; ++i) {
        PackageEntry e;
        const uint16_t nameLength = table.read<uint16_t>();
        if (!table.need(nameLength)) break;
        e.name.assign(reinterpret_cast<const char*>(bytes.data() + table.at), nameLength);
        table.at += nameLength;
        e.kind = table.read<uint16_t>();
        e.decoders = table.read<uint32_t>();
        e.offset = table.read<uint64_t>();
        e.size = table.read<uint64_t>();
        e.uploadSize = table.read<uint64_t>();
        table.raw(e.hash.data(), e.hash.size());
        const uint32_t deps = table.read<uint32_t>();
        if (!table.ok || deps > (tableEnd - table.at) / 4) {
            return fail(error, "TN_PACKAGE_TRUNCATED", "entry " + std::to_string(i) + " runs past the table");
        }
        for (uint32_t d = 0; d < deps; ++d) e.dependencies.push_back(table.read<uint32_t>());
        // Data lives after the table and inside the file; subtraction, never offset + size, so it cannot wrap.
        if (e.offset < tableEnd || e.offset > size || e.size > size - e.offset) {
            return fail(error, "TN_PACKAGE_RANGE", "entry '" + e.name + "' data is outside the package");
        }
        out.entries.push_back(std::move(e));
    }
    if (!table.ok) return fail(error, "TN_PACKAGE_TRUNCATED", "the entry table ends mid-entry");
    for (const PackageEntry& e : out.entries) {
        for (uint32_t d : e.dependencies) {
            if (d >= out.entries.size() || &out.entries[d] == &e) {
                return fail(error, "TN_PACKAGE_DEPENDENCY", "entry '" + e.name + "' depends on " + std::to_string(d));
            }
        }
    }
    return true;
}

bool checkDecoders(const PackageEntry& e, uint32_t availableDecoders, PackageError& error) {
    const uint32_t missing = e.decoders & ~availableDecoders;
    if (!missing) return true;
    const char* code = (missing & kDecoderKtx2)                       ? "TN_NATIVE_KTX2_UNSUPPORTED"
                       : (missing & (kDecoderMeshopt | kDecoderDraco)) ? "TN_NATIVE_MESH_COMPRESSION_UNSUPPORTED"
                                                                       : "TN_PACKAGE_DECODER";
    return fail(error, code, "entry '" + e.name + "' needs decoder bits " + std::to_string(missing) + " this target lacks");
}

bool checkHash(const PackageEntry& e, const Sha256Digest& actual, PackageError& error) {
    if (actual == e.hash) return true;
    return fail(error, "TN_PACKAGE_HASH", "entry '" + e.name + "' is " + hex(actual) + ", the manifest says " + hex(e.hash));
}

}  // namespace

bool parsePackage(std::span<const uint8_t> bytes, Package& out, PackageError& error) {
    if (!parseTable(bytes, bytes.size(), out, error)) return false;
    out.bytes = bytes;
    return true;
}

bool PackageFile::open(const std::string& path, uint32_t availableDecoders, PackageError& error) {
    file_.close();
    entries_.clear();
    loaded_.clear();
    byName_.clear();
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    const std::streamoff size = file ? static_cast<std::streamoff>(file.tellg()) : 0;
    if (size <= 0) return fail(error, "TN_NATIVE_ASSET_PACKAGE_MISSING", path);
    std::vector<uint8_t> head(static_cast<size_t>(std::min<std::streamoff>(size, kPackageHeaderSize)));
    const auto read = [&](size_t from) {
        file.seekg(static_cast<std::streamoff>(from));
        return bool(file.read(reinterpret_cast<char*>(head.data() + from), static_cast<std::streamsize>(head.size() - from)));
    };
    if (!read(0)) return fail(error, "TN_NATIVE_ASSET_PACKAGE_READ", path);
    if (head.size() == kPackageHeaderSize) {
        // A table size that the file cannot hold is left to parseTable, which refuses it by name.
        const uint64_t table = Reader{head, 16}.read<uint64_t>();
        if (table <= static_cast<uint64_t>(size) - kPackageHeaderSize) head.resize(kPackageHeaderSize + static_cast<size_t>(table));
        if (!read(kPackageHeaderSize)) return fail(error, "TN_NATIVE_ASSET_PACKAGE_READ", path);
    }
    Package package;
    if (!parseTable(head, static_cast<uint64_t>(size), package, error)) return false;
    for (const PackageEntry& e : package.entries)
        if (!checkDecoders(e, availableDecoders, error)) return false;
    entries_ = std::move(package.entries);
    loaded_.resize(entries_.size());
    // The first of two entries with one name answers, as a scan in table order does.
    for (size_t i = 0; i < entries_.size(); ++i) byName_.emplace(entries_[i].name, i);
    file_ = std::move(file);
    path_ = path;
    return true;
}

const PackageEntry* PackageFile::find(const std::string& name) const {
    const auto found = byName_.find(name);
    return found == byName_.end() ? nullptr : &entries_[found->second];
}

bool PackageFile::data(const PackageEntry& entry, std::span<const uint8_t>& out, PackageError& error) {
    const std::lock_guard lock(mutex_);
    Loaded& loaded = loaded_[static_cast<size_t>(&entry - entries_.data())];
    if (!loaded.checked) {
        std::vector<uint8_t> bytes(static_cast<size_t>(entry.size));
        file_.clear();  // a failed read of another entry does not refuse this one
        file_.seekg(static_cast<std::streamoff>(entry.offset));
        if (!file_.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size())))
            return fail(error, "TN_NATIVE_ASSET_PACKAGE_READ", "entry '" + entry.name + "' in " + path_);
        if (!checkHash(entry, sha256(bytes.data(), bytes.size()), error)) return false;
        loaded = {std::move(bytes), true};
    }
    out = loaded.bytes;
    return true;
}

// Meshopt is qualified wherever tn_engine_meshopt is compiled in (TN_ENGINE_MESHOPT): the same decoder
// the glTF loader uses, on every engine target. Draco and KTX2 are not, so their bits stay unset.
uint32_t targetDecoders() {
#ifdef TN_ENGINE_MESHOPT
    return kDecoderMeshopt;
#else
    return 0;
#endif
}

bool verifyPackage(const Package& package, uint32_t availableDecoders, PackageError& error) {
    std::vector<Sha256Digest> hashes(package.entries.size());
    JobPool::shared().forEach(static_cast<uint32_t>(hashes.size()), [&](uint32_t i) {
        const std::span<const uint8_t> data = package.data(package.entries[i]);
        hashes[i] = sha256(data.data(), data.size());
    });
    for (size_t i = 0; i < hashes.size(); ++i) {
        const PackageEntry& e = package.entries[i];
        if (!checkDecoders(e, availableDecoders, error) || !checkHash(e, hashes[i], error)) return false;
    }
    return true;
}

}  // namespace tn::engine::assets
