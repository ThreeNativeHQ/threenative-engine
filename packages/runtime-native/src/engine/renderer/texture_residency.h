#pragma once

#include <algorithm>
#include <cstdint>

namespace tn::engine::residency {
/** Metres of the player's way that a map is ready ahead of its need: over a second of a sprint, and a pass takes at most 0.4 s. */
constexpr double reach = 8;
/** Bytes of pictures that go to the card in one frame for maps that the picture does not read yet. */
constexpr uint64_t growBytes = 8 << 20;
/** They go in parts of this size. A copy waits while the browser's graphics process is busy, and a large one waits longer. */
constexpr uint64_t growPart = 2 << 20;
uint32_t level(double distance, double radius, double density, double repeat, double scale,
               uint32_t size, double tanHalfFov, uint32_t height);

struct Demand {
    uint32_t wanted = UINT32_MAX;
    void add(uint32_t level) { wanted = std::min(wanted, level); }
};

struct Delay {
    uint32_t candidate = 0;
    double since = 0;
    bool ready(uint32_t wanted, double now);
};

struct Info {
    uint64_t resident = 0, saved = 0, shrinks = 0, grows = 0;
};
}
