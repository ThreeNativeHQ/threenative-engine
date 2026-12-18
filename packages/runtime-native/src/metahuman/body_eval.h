#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::body {

std::vector<float> evaluate(mhr::Buffer<float> positions, mhr::Buffer<float> joints,
                            mhr::Buffer<uint32_t> triangles, bool ground);
std::vector<double> measure(mhr::Buffer<float> positions, mhr::Buffer<double> channels,
                            mhr::Buffer<double> records);

} // namespace mystral::metahuman::body
