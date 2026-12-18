#include "hair_palette.h"

#include <cmath>
#include <stdexcept>

namespace mystral::metahuman::hair {
namespace {

constexpr size_t kStations = 24;
constexpr size_t kWordsPerSample = 8;
constexpr double kMaxFan = 0.4;
constexpr double kMaxSlip = 0.45;

using Position = std::array<double, 3>;
using Rotation = std::array<double, 4>;

struct Sample {
    Position position;
    std::array<int64_t, 4> rotation;
    double fan, slip;
};

Sample readSample(mhr::Buffer<uint16_t> packed, mhr::Buffer<float> bounds, size_t sample) {
    const auto at = sample * kWordsPerSample;
    Sample result{};
    for (size_t axis = 0; axis < 3; ++axis) {
        const float offset = packed[at + axis] * bounds[axis + 3];
        result.position[axis] = static_cast<float>(bounds[axis] + offset);
    }
    int64_t norm = 0;
    for (size_t i = 0; i < 4; ++i) {
        result.rotation[i] = 2 * int64_t(packed[at + 4 + i]) - 65535;
        norm += result.rotation[i] * result.rotation[i];
    }
    const auto shear = packed[at + 3];
    if (shear < 256 || std::abs(double(norm) / (65535.0 * 65535.0) - 1.0) >= 0.0001)
        throw std::invalid_argument("invalid pose sample");
    result.fan = (shear & 255) * kMaxFan / 255.0;
    result.slip = (int(shear >> 8) - 128) * kMaxSlip / 127.0;
    return result;
}

Rotation normalize(Rotation q) {
    double norm = 0;
    for (const auto component : q) norm += component * component;
    const double inverse = 1.0 / std::sqrt(norm);
    for (auto& component : q) component *= inverse;
    return q;
}

Rotation decodeRotation(const Sample& sample) {
    const auto& q = sample.rotation;
    return normalize({double(q[0]), double(q[1]), double(q[2]), double(q[3])});
}

} // namespace

std::vector<float> writePalette(mhr::Buffer<uint16_t> packed, mhr::Buffer<uint32_t> index,
                                mhr::Buffer<float> bounds, size_t stride, size_t key,
                                size_t next, double fraction) {
    const auto stations = index.size();
    const auto samples = packed.size() / kWordsPerSample;
    if (!packed.valid() || !index.valid() || !bounds.valid() || bounds.size() != 6 ||
        stations == 0 || stations % kStations != 0 || stations > 4096 * kStations ||
        packed.size() % kWordsPerSample != 0 || samples > 64 * 1024 * 1024 / 16 ||
        stride > stations || key > 30000 || next > 30000 ||
        !(fraction >= 0 && fraction <= 1))
        throw std::invalid_argument("invalid pose layout or frame");

    const auto fixed = stations - stride;
    if (samples < stations || (stride == 0 && samples != fixed) ||
        (stride != 0 && ((samples - fixed) % stride != 0 ||
                         key >= (samples - fixed) / stride || next >= (samples - fixed) / stride)))
        throw std::invalid_argument("invalid pose sample count or key");
    for (size_t axis = 0; axis < 3; ++axis) {
        const auto origin = bounds[axis], step = bounds[axis + 3];
        const float offset = 65535.0f * step;
        if (!(step > 0) || !std::isfinite(origin) || !std::isfinite(origin + offset))
            throw std::invalid_argument("invalid pose bounds");
    }

    std::vector<float> palette(stations * 12);
    size_t pinned = 0, moving = fixed;
    for (size_t station = 0; station < stations; ++station) {
        const auto entry = index[station];
        const bool animated = entry & 1;
        const auto base = entry >> 1;
        if (animated ? moving >= stations || base != moving++
                     : pinned >= fixed || base != pinned++)
            throw std::invalid_argument("invalid station lookup");

        auto sample = readSample(packed, bounds, base + (animated ? stride * key : 0));
        auto q = decodeRotation(sample);
        if (animated && fraction > 0) {
            const auto second = readSample(packed, bounds, base + stride * next);
            const auto q1 = decodeRotation(second);
            // Exact dot of the signed packed components, including near-orthogonal poses.
            int64_t dot = 0;
            for (size_t i = 0; i < 4; ++i) dot += sample.rotation[i] * second.rotation[i];
            const double weight = dot < 0 ? -fraction : fraction;
            for (size_t i = 0; i < 4; ++i) q[i] = q[i] * (1.0 - fraction) + q1[i] * weight;
            q = normalize(q);
            for (size_t i = 0; i < 3; ++i)
                sample.position[i] += (second.position[i] - sample.position[i]) * fraction;
            sample.fan += (second.fan - sample.fan) * fraction;
            sample.slip += (second.slip - sample.slip) * fraction;
        }

        const auto [x, y, z, w] = q;
        const Position normal{1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)};
        const Position binormal{2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)};
        const Position tangent{normal[1] * binormal[2] - normal[2] * binormal[1],
                               normal[2] * binormal[0] - normal[0] * binormal[2],
                               normal[0] * binormal[1] - normal[1] * binormal[0]};
        auto* texels = palette.data() + station * 12;
        for (size_t axis = 0; axis < 3; ++axis) {
            texels[axis] = static_cast<float>(normal[axis] * (1 + sample.fan) + tangent[axis] * sample.slip);
            texels[4 + axis] = static_cast<float>(binormal[axis]);
            texels[8 + axis] = static_cast<float>(tangent[axis]);
            texels[axis * 4 + 3] = static_cast<float>(sample.position[axis]);
        }
    }
    return palette;
}

} // namespace mystral::metahuman::hair
