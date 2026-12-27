#pragma once

// A procedural reflection environment (PRD-1047): an equirectangular picture of a sky over wet ground in linear
// half floats, for metal that must mirror more range than an 8-bit sky picture holds. Every value comes from the
// caller; the names and the order are `reflectionSkyValues` in packages/core/src/reflection-sky.ts, which also
// holds the JavaScript copy of this loop for plain three.js. Change both together.

#include "engine/foundation/math/ieee754.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>

namespace tn::engine {

inline constexpr std::size_t kReflectionSkyValues = 53;

/** three's `DataUtils.toHalfFloat` for a value that is not negative: it truncates, it does not round. */
inline uint16_t reflectionSkyHalf(double value) {
    const float f = static_cast<float>(std::min(value, 65504.0));
    if (!(f > 0)) return 0;
    int exponent = 0;
    std::frexp(f, &exponent);
    --exponent;  // f = m * 2^exponent with m in [1, 2)
    if (exponent < -24) return 0;
    if (exponent < -14) return static_cast<uint16_t>(std::ldexp(f, 24));
    return static_cast<uint16_t>(((exponent + 15) << 10) + static_cast<int>((std::ldexp(f, -exponent) - 1.0f) * 1024.0f));
}

/** Writes `width * height` RGBA texels to `out`. Row 0 looks straight down. `v` holds kReflectionSkyValues numbers. */
inline void fillReflectionSky(const double* v, uint32_t width, uint32_t height, uint16_t* out) {
    constexpr double pi = 3.141592653589793;
    const double length = std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    const double sx = v[0] / length, sy = v[1] / length, sz = v[2] / length, flat = std::hypot(sx, sz);
    const double *warm = v + 3, *low = v + 7, *high = v + 10, *ground = v + 13;
    const double sunGlow = v[6], seed = v[16];
    const double *cloudGrid = v + 17, *detailGrid = v + 19;
    const double detailShare = v[21], cloudCurve = v[22], cloudDark = v[23], cloudLight = v[24];
    const double gradientTop = v[25], zenithShade = v[26], zenithFrom = v[27], zenithTo = v[28];
    const double *haze = v + 29, *line = v + 31, *groundGrid = v + 33;
    const double groundDark = v[35], groundLight = v[36];
    const double *groundSky = v + 37, *groundNear = v + 39;
    const double shineStrength = v[41], shinePower = v[42], shineFalloff = v[43];
    const double *shineGrid = v + 44, glowDip = v[46];
    const double *lobes = v + 47;  // three (gain, power) pairs

    const auto mix = [](double a, double b, double t) { return (1 - t) * a + t * b; };
    const auto step = [](double x, double from, double to) {
        const double t = std::clamp((x - from) / (to - from), 0.0, 1.0);
        return t * t * (3 - 2 * t);
    };
    for (uint32_t j = 0; j < height; ++j) {
        const double row = (j + .5) / height, up = (row - .5) * pi;
        const double cosUp = ieee754::cos(up), sinUp = ieee754::sin(up);
        for (uint32_t i = 0; i < width; ++i) {
            const double u = (i + .5) / width, turn = (u - .5) * 2 * pi;
            // Smooth noise that closes around the horizon.
            const auto patches = [&](const double* grid, double salt) {
                const double across = grid[0], x = u * across, y = row * grid[1], cx = std::floor(x), cy = std::floor(y);
                const auto at = [&](double k, double l) {
                    const double s = ieee754::sin(std::fmod(std::fmod(k, across) + across, across) * 127.1 + l * 311.7 + salt + seed) * 43758.5453;
                    return s - std::floor(s);
                };
                const double a = step(x - cx, 0, 1), b = step(y - cy, 0, 1);
                return mix(mix(at(cx, cy), at(cx + 1, cy), a), mix(at(cx, cy + 1), at(cx + 1, cy + 1), a), b);
            };
            const double rx = ieee754::cos(turn) * cosUp, ry = sinUp, rz = ieee754::sin(turn) * cosUp;
            const double near = std::max(0.0, rx * sx + ry * sy + rz * sz);
            double c[3];
            if (up > 0) {
                const double cloud = (1 - detailShare) * patches(cloudGrid, 3) + detailShare * patches(detailGrid, 9);
                const double gradient = step(up, 0, gradientTop);
                const double light = mix(cloudDark, cloudLight, ieee754::pow(cloud, cloudCurve)) * mix(1, zenithShade, step(up, zenithFrom, zenithTo));
                const double hazed = std::exp(-up * haze[1]) * haze[0];
                const double lift = 1 + line[0] * std::exp(-up * line[1]);  // the clear line under the cloud
                for (int k = 0; k < 3; ++k) {
                    c[k] = (low[k] + (high[k] - low[k]) * gradient) * light;
                    c[k] = (c[k] + (low[k] - c[k]) * hazed) * lift;
                }
            } else {
                // Wet ground: dark at the feet, and it takes more of the sky toward the horizon.
                const double side = flat > 0 ? std::max(0.0, (rx * sx + rz * sz) / flat / std::max(1e-3, cosUp)) : 0.0;
                const double patch = mix(groundDark, groundLight, patches(groundGrid, 5));
                const double sky = groundSky[0] * std::exp(up * groundSky[1]);
                const double far = mix(groundNear[0], 1, std::exp(up * groundNear[1]));
                const double shine = ieee754::pow(side, shinePower) * std::exp(up * shineFalloff) * patches(shineGrid, 7);
                for (int k = 0; k < 3; ++k) {
                    c[k] = ground[k] * patch;
                    c[k] = (c[k] + (low[k] - c[k]) * sky) * far + warm[k] * shine * shineStrength;  // the path of the sun
                }
            }
            double glow = 0;
            if (up > -glowDip)
                for (int k = 0; k < 6; k += 2) glow += ieee754::pow(near, lobes[k + 1]) * lobes[k];
            glow *= sunGlow;
            uint16_t* texel = out + (std::size_t(j) * width + i) * 4;
            for (int k = 0; k < 3; ++k) texel[k] = reflectionSkyHalf(c[k] + warm[k] * glow);
            texel[3] = 0x3c00;  // 1
        }
    }
}

}  // namespace tn::engine
