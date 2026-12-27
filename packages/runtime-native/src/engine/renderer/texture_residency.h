#pragma once

#include <algorithm>
#include <cstdint>

namespace tn::engine::residency {
constexpr double reach = 25;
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
