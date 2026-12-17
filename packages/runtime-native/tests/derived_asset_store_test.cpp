// Bindings test for the native derived-asset store behind `ctx.assets.memo` (PRD-993).
// Proves the storage contract with real filesystem faults: an atomic publish survives partial
// writes, corrupt headers/lengths/checksums are rejected and regenerate valid payloads, eviction
// stays inside the byte budget, and a read-only directory fails soft without losing an old entry.

#include "storage/derived_asset_store.h"

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

#ifdef _WIN32
#include <process.h>
#define TN_TEST_GETPID _getpid
#else
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#define TN_TEST_GETPID getpid
#endif

using mystral::storage::DerivedAssetReadResult;
using mystral::storage::DerivedAssetStore;
using mystral::storage::DerivedAssetWriteResult;

namespace fs = std::filesystem;

namespace {

int failures = 0;

void expect(bool condition, const std::string& message) {
    if (condition) return;
    std::cerr << "FAIL: " << message << "\n";
    failures += 1;
}

struct TempDir {
    fs::path path;
    explicit TempDir(const std::string& name) {
        path = fs::temp_directory_path() /
               ("tn-derived-store-" + name + "-" + std::to_string(static_cast<long long>(TN_TEST_GETPID())));
        std::error_code ec;
        fs::remove_all(path, ec);
        fs::create_directories(path, ec);
    }
    ~TempDir() {
        std::error_code ec;
#ifndef _WIN32
        ::chmod(path.c_str(), 0700);
#endif
        fs::remove_all(path, ec);
    }
};

std::vector<uint8_t> payload(size_t size, uint8_t salt) {
    std::vector<uint8_t> bytes(size);
    for (size_t i = 0; i < size; ++i) bytes[i] = static_cast<uint8_t>((i * 31 + salt) & 0xff);
    return bytes;
}

std::vector<uint8_t> readFile(const fs::path& path) {
    std::ifstream in(path, std::ios::binary);
    return std::vector<uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

void writeFile(const fs::path& path, const std::vector<uint8_t>& bytes) {
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    out.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
}

void testRoundTripAcrossRelaunch(const std::string& root) {
    const auto bytes = payload(512, 7);
    {
        DerivedAssetStore store(root, 4096);
        expect(store.read("sky").status == DerivedAssetReadResult::Status::Miss,
               "empty store misses");
        const auto written = store.write("sky", bytes.data(), bytes.size());
        expect(written.status == DerivedAssetWriteResult::Status::Stored && written.bytes == bytes.size(),
               "write stores the payload");
    }
    DerivedAssetStore relaunched(root, 4096);
    const auto hit = relaunched.read("sky");
    expect(hit.status == DerivedAssetReadResult::Status::Hit, "a new store instance reads the entry");
    expect(hit.bytes == bytes, "the stored payload comes back byte for byte");
    expect(relaunched.remove("sky"), "remove deletes the entry");
    expect(relaunched.read("sky").status == DerivedAssetReadResult::Status::Miss,
           "a removed entry misses");
}

void testCorruptEntriesRegenerate(const std::string& root) {
    DerivedAssetStore store(root, 4096);
    const auto good = payload(256, 11);
    const auto stored = store.write("map", good.data(), good.size());
    expect(stored.status == DerivedAssetWriteResult::Status::Stored, "seed entry stored");
    const fs::path path = store.entryPath("map");
    const auto original = readFile(path);

    // Checksum mismatch: flip one payload byte.
    auto flipped = original;
    flipped.back() ^= 0xff;
    writeFile(path, flipped);
    auto rejected = store.read("map");
    expect(rejected.status == DerivedAssetReadResult::Status::Rejected &&
               rejected.reason == "checksum-mismatch",
           "checksum mismatch is rejected");
    expect(!fs::exists(path), "a corrupt entry is removed");
    expect(store.read("map").status == DerivedAssetReadResult::Status::Miss,
           "a rejected entry misses after deletion");

    // A payload stored under another key's digest is refused even if its checksum is valid.
    store.write("map", good.data(), good.size());
    auto wrongKey = readFile(path);
    wrongKey[8] ^= 0xff;
    writeFile(path, wrongKey);
    rejected = store.read("map");
    expect(rejected.status == DerivedAssetReadResult::Status::Rejected &&
               rejected.reason == "key-mismatch",
           "key digest mismatch is rejected");
    expect(!fs::exists(path), "key-mismatched entry is removed");

    // Corrupt declared length: claim a much larger payload than the file holds.
    store.write("map", good.data(), good.size());
    auto wrongLength = readFile(path);
    wrongLength[16] = 0xff;
    wrongLength[17] = 0xff;
    writeFile(path, wrongLength);
    rejected = store.read("map");
    expect(rejected.status == DerivedAssetReadResult::Status::Rejected &&
               rejected.reason == "length-mismatch",
           "corrupt length is rejected");
    expect(!fs::exists(path), "length-corrupt entry is removed");

    // Truncated header and truncated payload both fail closed.
    writeFile(path, std::vector<uint8_t>(original.begin(), original.begin() + 12));
    expect(store.read("map").reason == "truncated-header", "short file is rejected");
    writeFile(path, std::vector<uint8_t>(original.begin(), original.end() - 8));
    expect(store.read("map").status == DerivedAssetReadResult::Status::Rejected,
           "truncated payload is rejected");

    // Regenerate a valid entry after the faults and read it back.
    const auto rewritten = store.write("map", good.data(), good.size());
    expect(rewritten.status == DerivedAssetWriteResult::Status::Stored, "regenerated entry stored");
    const auto valid = store.read("map");
    expect(valid.status == DerivedAssetReadResult::Status::Hit && valid.bytes == good,
           "regenerated entry comes back valid");
}

void testPartialWritesAreIgnored(const std::string& root) {
    DerivedAssetStore store(root, 4096);
    const auto first = payload(300, 3);
    expect(store.write("first", first.data(), first.size()).status ==
               DerivedAssetWriteResult::Status::Stored,
           "existing entry stored");
    // A crashed writer leaves a temporary file beside the target, never a published entry.
    const fs::path partial = store.entryPath("second") + ".tmp.999";
    writeFile(partial, std::vector<uint8_t>{0x54, 0x4e, 0x44});  // partial header
    expect(store.read("second").status == DerivedAssetReadResult::Status::Miss,
           "a leftover temporary file is not a published entry");
    const auto second = payload(300, 5);
    const auto written = store.write("second", second.data(), second.size());
    expect(written.status == DerivedAssetWriteResult::Status::Stored, "second entry publishes");
    const auto hit = store.read("second");
    expect(hit.status == DerivedAssetReadResult::Status::Hit && hit.bytes == second,
           "published entry is complete");
    expect(store.read("first").bytes == first, "partial write leaves the old entry intact");
    std::error_code ec;
    fs::remove(partial, ec);
}

void testBudgetEvictsOldest(const std::string& root) {
    // 32-byte header + 100-byte payload = 132 bytes an entry; 300 holds two.
    DerivedAssetStore store(root, 300);
    const auto a = payload(100, 1);
    const auto b = payload(100, 2);
    const auto c = payload(100, 3);
    expect(store.write("a", a.data(), a.size()).status == DerivedAssetWriteResult::Status::Stored,
           "a stored");
    std::error_code ec;
    fs::last_write_time(store.entryPath("a"), fs::file_time_type::clock::now() - std::chrono::seconds(60), ec);
    expect(!ec, "a mtime set");
    expect(store.write("b", b.data(), b.size()).status == DerivedAssetWriteResult::Status::Stored,
           "b stored");
    const auto third = store.write("c", c.data(), c.size());
    expect(third.status == DerivedAssetWriteResult::Status::Stored, "c stored within budget");
    expect(third.evicted == 1, "one old entry was evicted");
    expect(store.read("a").status == DerivedAssetReadResult::Status::Miss, "oldest entry evicted");
    expect(store.read("b").status == DerivedAssetReadResult::Status::Hit, "newer entry kept");
    expect(store.read("c").status == DerivedAssetReadResult::Status::Hit, "new entry kept");
    expect(store.bytesUsed() <= store.budgetBytes(), "store stays within its byte budget");

    DerivedAssetStore tiny(root + "-tiny", 64);
    const auto big = payload(100, 4);
    const auto refused = tiny.write("big", big.data(), big.size());
    expect(refused.status == DerivedAssetWriteResult::Status::OverBudget,
           "an entry over the budget is refused");
    expect(tiny.bytesUsed() == 0, "a refused entry writes nothing");
}

void testReadOnlyDirectoryFailsSoft(const std::string& root) {
    DerivedAssetStore store(root, 4096);
    const auto kept = payload(200, 9);
    expect(store.write("kept", kept.data(), kept.size()).status ==
               DerivedAssetWriteResult::Status::Stored,
           "existing entry stored before the fault");
#ifndef _WIN32
    expect(::chmod(root.c_str(), 0500) == 0, "directory made read-only");
    const auto fresh = payload(120, 10);
    const auto failed = store.write("fresh", fresh.data(), fresh.size());
    expect(failed.status == DerivedAssetWriteResult::Status::Unavailable &&
               failed.reason == "temporary-open-failed",
           "quota/read-only write reports an unavailable reason");
    expect(store.bytesUsed() == 32 + kept.size(), "failed write keeps the stored bytes intact");
    const auto hit = store.read("kept");
    expect(hit.status == DerivedAssetReadResult::Status::Hit && hit.bytes == kept,
           "existing entry is still readable after a failed write");
    expect(::chmod(root.c_str(), 0700) == 0, "directory writable again");
    expect(store.write("fresh", fresh.data(), fresh.size()).status ==
               DerivedAssetWriteResult::Status::Stored,
           "the same write succeeds once space is available");
#endif
}

void testNamespaceSeparation(const std::string& base) {
    const std::string first = DerivedAssetStore::storageRoot(base, "/games/one/game.js");
    const std::string second = DerivedAssetStore::storageRoot(base, "/games/two/game.js");
    expect(!first.empty() && !second.empty() && first != second,
           "two apps resolve separate store namespaces");
    DerivedAssetStore one(first, 1024);
    DerivedAssetStore two(second, 1024);
    const auto bytes = payload(64, 12);
    one.write("shared-key", bytes.data(), bytes.size());
    expect(two.read("shared-key").status == DerivedAssetReadResult::Status::Miss,
           "namespaces do not share entries");
    expect(one.read("shared-key").status == DerivedAssetReadResult::Status::Hit,
           "the owning namespace reads its entry");
}

}  // namespace

#ifndef _WIN32
// Two processes publish the same key at once while a third reads: every read is a whole entry from
// one writer or a miss, never a torn or rejected file, and no temporary file survives.
void testConcurrentWritersPublishWholeEntries(const std::string& root) {
    const auto first = payload(64 * 1024, 11);
    const auto second = payload(64 * 1024, 23);
    pid_t writers[2] = {-1, -1};
    for (int i = 0; i < 2; ++i) {
        writers[i] = ::fork();
        if (writers[i] == 0) {
            DerivedAssetStore store(root);
            const auto& bytes = i == 0 ? first : second;
            bool stored = true;
            for (int n = 0; n < 200; ++n)
                stored = store.write("shared", bytes.data(), bytes.size()).status ==
                             DerivedAssetWriteResult::Status::Stored && stored;
            ::_exit(stored ? 0 : 1);
        }
    }
    DerivedAssetStore reader(root);
    int torn = 0;
    int hits = 0;
    int running = 2;
    int status = 0;
    bool writersOk = true;
    while (running > 0) {
        const auto read = reader.read("shared");
        if (read.status == DerivedAssetReadResult::Status::Hit && (read.bytes == first || read.bytes == second))
            hits += 1;
        else if (read.status != DerivedAssetReadResult::Status::Miss)
            torn += 1;
        for (auto& pid : writers) {
            if (pid > 0 && ::waitpid(pid, &status, WNOHANG) == pid) {
                writersOk = writersOk && WIFEXITED(status) && WEXITSTATUS(status) == 0;
                pid = -1;
                running -= 1;
            }
        }
    }
    expect(writersOk, "both concurrent writers publish every write");
    expect(torn == 0, "a concurrent read never sees a torn or rejected entry (" + std::to_string(torn) + ")");
    expect(hits > 0, "the reader saw a published entry while writers ran");
    const auto final = reader.read("shared");
    expect(final.status == DerivedAssetReadResult::Status::Hit && (final.bytes == first || final.bytes == second),
           "the last publish is one writer's whole entry");
    size_t temporaries = 0;
    std::error_code ec;
    for (fs::directory_iterator it(root, ec), end; !ec && it != end; it.increment(ec))
        if (it->path().filename().string().find(".tmp.") != std::string::npos) temporaries += 1;
    expect(temporaries == 0, "no temporary file survives concurrent writers");
}
#endif

int main() {
    TempDir dir("all");
    const std::string root = (dir.path / "store").string();
    testRoundTripAcrossRelaunch(root);
    fs::remove_all(root);
    testCorruptEntriesRegenerate(root);
    fs::remove_all(root);
    testPartialWritesAreIgnored(root);
    fs::remove_all(root);
    testBudgetEvictsOldest(root);
#ifndef _WIN32
    fs::remove_all(root);
    testConcurrentWritersPublishWholeEntries(root);
#endif
    testReadOnlyDirectoryFailsSoft((dir.path / "readonly").string());
    testNamespaceSeparation((dir.path / "namespaces").string());
    if (failures == 0) std::cout << "native derived-asset store contract passed\n";
    return failures == 0 ? 0 : 1;
}
