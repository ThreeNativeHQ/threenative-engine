#include "check.h"
#include "engine/assets/package.h"
#include "engine/foundation/job_pool.h"
#include "package_writer.h"

#include <algorithm>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <random>
#include <string>

using namespace tn::engine::assets;
using tn::test::EntrySpec;
using tn::test::writePackage;

namespace {

std::string hex(const Sha256Digest& d) {
    static const char* digits = "0123456789abcdef";
    std::string out;
    for (uint8_t b : d) out += {digits[b >> 4], digits[b & 15]};
    return out;
}

std::vector<uint8_t> bytes(const char* s) { return std::vector<uint8_t>(s, s + std::strlen(s)); }

std::vector<EntrySpec> sample() {
    return {{"geometry/box", 1, 0, bytes("vertex data, 24 bytes ok"), 24, {}},
            {"textures/albedo", 2, kDecoderMeshopt, std::vector<uint8_t>(4096, 0x7f), 4096, {}},
            {"scenes/main", 6, 0, bytes("{scene}"), 0, {0, 1}}};
}

void sha() {
    // FIPS 180-4 vectors: empty, "abc", and the two-block 448-bit message.
    CHECK(hex(sha256(nullptr, 0)) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    const auto abc = bytes("abc");
    CHECK(hex(sha256(abc.data(), abc.size())) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const auto two = bytes("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq");
    CHECK(hex(sha256(two.data(), two.size())) == "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    // The CPU's SHA instructions answer what the plain code answers, at every tail length and alignment.
    std::vector<uint8_t> noise(8 << 20);
    uint32_t seed = 1;
    for (uint8_t& b : noise) b = static_cast<uint8_t>((seed = seed * 1664525 + 1013904223) >> 24);
    bool same = true;
    for (size_t n = 0; n < 300; ++n) same = same && sha256(noise.data() + n % 7, n) == sha256Portable(noise.data() + n % 7, n);
    CHECK(same);
    // The player hashes the whole game package at the first asset request: 1.7 s of one game's start.
    if (!sha256Accelerated()) {
        std::printf("sha256: this CPU has no SHA instructions, speed not checked\n");
        return;
    }
    const auto fastest = [&](Sha256Digest (*hash)(const uint8_t*, size_t)) {
        double best = 1e9;
        for (int i = 0; i < 5; ++i) {
            const auto from = std::chrono::steady_clock::now();
            CHECK(hash(noise.data(), noise.size())[0] == hash(noise.data(), noise.size())[0]);
            best = std::min(best, std::chrono::duration<double>(std::chrono::steady_clock::now() - from).count());
        }
        return best;
    };
    const double ratio = fastest(sha256Portable) / fastest(sha256);
    std::printf("sha256: %.1f times the plain code\n", ratio);
    CHECK(ratio > 2);
}

void load() {
    const auto file = writePackage(sample());
    Package package;
    PackageError error;
    CHECK(parsePackage(file, package, error));
    CHECK(package.entries.size() == 3);
    const uint64_t shared = tn::engine::JobPool::items();
    CHECK(verifyPackage(package, kDecoderMeshopt, error));
    // The entries are hashed by the pool: one thread took 2.9 s for a 725 MB game before its first asset loaded.
    // A web build without `-pthread` has no workers, so its pool shares nothing.
    CHECK(tn::engine::JobPool::items() - shared == (tn::engine::JobPool::shared().workers() ? package.entries.size() : 0));
    const auto data = package.data(package.entries[0]);
    CHECK(std::string(data.begin(), data.end()) == "vertex data, 24 bytes ok");
    CHECK(package.entries[2].dependencies.size() == 2 && package.entries[2].dependencies[1] == 1);
    CHECK(package.entries[1].uploadSize == 4096);
}

void reject() {
    auto expect = [](std::vector<uint8_t> file, const char* code, uint32_t decoders = kDecoderMeshopt) {
        Package package;
        PackageError error;
        const bool ok = parsePackage(file, package, error) && verifyPackage(package, decoders, error);
        if (ok || error.code != code) std::fprintf(stderr, "want %s, got %s (%s)\n", code, error.code.c_str(), error.detail.c_str());
        CHECK(!ok && error.code == code);
    };
    const auto good = writePackage(sample());

    expect(writePackage(sample(), 2), "TN_PACKAGE_VERSION");
    auto magic = good;
    magic[0] = 'X';
    expect(magic, "TN_PACKAGE_MAGIC");
    expect(std::vector<uint8_t>(good.begin(), good.begin() + 20), "TN_PACKAGE_TRUNCATED");
    expect(std::vector<uint8_t>(good.begin(), good.begin() + 60), "TN_PACKAGE_TRUNCATED");

    auto tampered = good;
    tampered.back() ^= 1;  // one bit of the last entry's data
    expect(tampered, "TN_PACKAGE_HASH");

    expect(good, "TN_NATIVE_MESH_COMPRESSION_UNSUPPORTED", 0);  // the texture needs meshopt; this target has none

    auto deps = sample();
    deps[2].dependencies = {7};
    expect(writePackage(deps), "TN_PACKAGE_DEPENDENCY");
    deps[2].dependencies = {2};  // itself
    expect(writePackage(deps), "TN_PACKAGE_DEPENDENCY");

    // The first entry's offset field sits at 24 + 2 + name + 2 + 4.
    const size_t offsetField = 24 + 2 + std::strlen("geometry/box") + 2 + 4;
    auto outside = good;
    std::memset(&outside[offsetField], 0xff, 8);  // offset 2^64 - 1
    expect(outside, "TN_PACKAGE_RANGE");
    auto wrap = good;
    std::memset(&wrap[offsetField + 8], 0xff, 8);  // size 2^64 - 1: offset + size wraps
    expect(wrap, "TN_PACKAGE_RANGE");
    auto inTable = good;
    std::memset(&inTable[offsetField], 0, 8);  // data claimed inside the header
    expect(inTable, "TN_PACKAGE_RANGE");

    auto count = good;
    std::memset(&count[8], 0xff, 4);  // 4 billion entries in a few hundred bytes
    expect(count, "TN_PACKAGE_TRUNCATED");
}

// The player opens a package by its table alone. It reads and checks an entry at the entry's first use.
void firstUse() {
    const auto path = (std::filesystem::temp_directory_path() / ("tn-first-use-" + std::to_string(std::random_device{}()) + ".tnpk")).string();
    const auto write = [&](const std::vector<uint8_t>& bytes) {
        std::ofstream(path, std::ios::binary | std::ios::trunc).write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    };
    const auto good = writePackage(sample());
    Package package;
    PackageError error;
    CHECK(parsePackage(good, package, error));
    auto damaged = good;
    damaged[static_cast<size_t>(package.entries[1].offset)] ^= 1;  // one bit of the second entry
    write(damaged);
    PackageFile file;
    CHECK(!file.isOpen());
    CHECK(file.open(path, kDecoderMeshopt, error) && file.isOpen());
    CHECK(!file.find("no such entry"));
    // A damaged entry refuses itself by name, each time, and no other entry.
    std::span<const uint8_t> data;
    for (int use = 0; use < 2; ++use) {
        error = {};
        CHECK(!file.data(*file.find(package.entries[1].name), data, error) && data.empty());
        CHECK(error.code == "TN_PACKAGE_HASH" && error.detail.find(package.entries[1].name) != std::string::npos);
    }
    for (size_t i : {size_t{0}, size_t{2}}) {
        const auto want = package.data(package.entries[i]);
        CHECK(file.data(*file.find(package.entries[i].name), data, error) && std::equal(data.begin(), data.end(), want.begin(), want.end()));
        const auto* first = data.data();
        CHECK(file.data(*file.find(package.entries[i].name), data, error) && data.data() == first);  // read once
    }
    // What `open` still refuses before any entry loads: the table's own defects and a missing decoder.
    const auto refuses = [&](const std::vector<uint8_t>& bytes, const char* code, uint32_t decoders = kDecoderMeshopt) {
        write(bytes);
        error = {};
        const bool opened = file.open(path, decoders, error);
        if (opened || error.code != code) std::fprintf(stderr, "want %s, got %s\n", code, error.code.c_str());
        CHECK(!opened && !file.isOpen() && error.code == code);
    };
    refuses(good, "TN_NATIVE_MESH_COMPRESSION_UNSUPPORTED", 0);
    refuses(writePackage(sample(), 2), "TN_PACKAGE_VERSION");
    refuses({good.begin(), good.begin() + 20}, "TN_PACKAGE_TRUNCATED");
    refuses({good.begin(), good.begin() + 60}, "TN_PACKAGE_TRUNCATED");
    refuses({good.begin(), good.end() - 1}, "TN_PACKAGE_RANGE");
    refuses({}, "TN_NATIVE_ASSET_PACKAGE_MISSING");
    // A file cut after `open` cannot hand out a partial entry.
    write(good);
    CHECK(file.open(path, kDecoderMeshopt, error));
    std::filesystem::resize_file(path, good.size() - 1);
    error = {};
    CHECK(!file.data(*file.find(package.entries.back().name), data, error) && error.code == "TN_NATIVE_ASSET_PACKAGE_READ");
    CHECK(file.data(*file.find(package.entries[0].name), data, error));
    std::filesystem::remove(path);
}

}  // namespace

TN_TEST_MAIN({"sha256", sha}, {"load", load}, {"reject", reject}, {"first_use", firstUse})
