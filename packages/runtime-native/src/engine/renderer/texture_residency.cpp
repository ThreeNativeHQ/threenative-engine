#include "texture_residency.h"

#include <bit>
#include <cmath>

namespace tn::engine::residency {
uint32_t level(double distance, double radius, double density, double repeat, double scale,
               uint32_t size, double tanHalfFov, uint32_t height) {
    if (!(radius >= 0 && density > 0 && repeat > 0 && scale > 0 && tanHalfFov > 0) || !height || size < 128)
        return 0;
    const double d = std::max(0., distance - radius - reach);
    const double texels = density * repeat / scale * size * d * 2 * tanHalfFov / height;
    if (!std::isfinite(texels) || texels < 4) return 0;
    return std::min(uint32_t(std::ilogb(texels) - 1), uint32_t(std::bit_width(size) - 7));
}

bool Delay::ready(uint32_t wanted, double now) {
    if (!wanted || !candidate || wanted < candidate) {
        candidate = wanted;
        since = now;
    }
    return candidate && now - since >= 2;
}
}
