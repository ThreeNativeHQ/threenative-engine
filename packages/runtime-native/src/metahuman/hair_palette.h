#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::hair {

// Expand the validated UHP1 station table into lock-major RGBA32F texels.
std::vector<float> writePalette(mhr::Buffer<uint16_t> packed, mhr::Buffer<uint32_t> index,
                                mhr::Buffer<float> bounds, size_t stride, size_t key,
                                size_t next, double fraction);

} // namespace mystral::metahuman::hair
