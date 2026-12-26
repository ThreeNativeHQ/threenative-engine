// Portable CPU-only benchmark of the real engine's buffer extraction and indexed merge.
// Compile with the recipe in the corresponding PRD. No renderer or JS bridge is substituted.
#include "engine/scene/geometry.h"
#include <bit>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

using namespace tn::engine;
using Clock = std::chrono::steady_clock;

int main(int argc, char** argv) {
    const std::string mode = argc > 1 ? argv[1] : "read";
    const int repeats = argc > 2 ? std::atoi(argv[2]) : 8;
    if ((mode != "read" && mode != "merge") || repeats < 1) return 2;
    std::vector<double> xyz(32768 * 3);
    for (size_t i = 0; i < xyz.size(); ++i) xyz[i] = double(i % 733) * 0.37;
    std::vector<uint32_t> indices(32768 * 6);
    for (size_t i = 0; i < indices.size(); ++i) indices[i] = i % 32768;
    std::vector<std::shared_ptr<BufferGeometry>> owned;
    std::vector<const BufferGeometry*> parts;
    for (int i = 0; i < 12; ++i) {
        auto geometry = std::make_shared<BufferGeometry>();
        geometry->setAttribute("position", BufferAttribute::fromFloats(xyz, 3));
        geometry->setIndex(BufferAttribute::fromIndices(indices));
        parts.push_back(geometry.get());
        owned.push_back(std::move(geometry));
    }
    for (int r = -2; r < repeats; ++r) {
        std::vector<std::vector<double>> copies;
        copies.reserve(owned.size());
        BufferGeometry merged;
        const auto start = Clock::now();
        if (mode == "read") {
            for (const auto& geometry : owned) copies.push_back(geometry->index->toNumbers());
        } else if (!merged.mergeFrom(parts, true, {"position"}).empty()) return 2;
        const auto end = Clock::now();

        // Include every returned value in the checksum, outside the timed region.
        uint64_t digest = 1469598103934665603ULL;
        const auto add = [&](double value) { digest = (digest ^ std::bit_cast<uint64_t>(value)) * 1099511628211ULL; };
        if (mode == "read") {
            for (const auto& copy : copies) for (double value : copy) add(value);
        } else {
            for (uint64_t i = 0; i < merged.index->count(); ++i) add(merged.index->raw(i));
            const auto position = merged.getAttribute("position");
            for (double value : position->toNumbers()) add(value);
        }
        if (r >= 0)
            std::printf("%s %.6f %016llx\n", mode.c_str(),
                        std::chrono::duration<double, std::milli>(end - start).count(),
                        static_cast<unsigned long long>(digest));
    }
}
