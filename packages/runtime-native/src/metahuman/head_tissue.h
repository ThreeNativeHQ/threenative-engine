#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::head {

std::vector<double> direction(mhr::Buffer<double> gradient, mhr::Buffer<double> diagonal,
                              mhr::Buffer<double> history, double scale);
std::vector<double> rbfFactor(mhr::Buffer<double> matrix, size_t count);
std::vector<double> rbfSolve(mhr::Buffer<double> factor, mhr::Buffer<double> offsets);

} // namespace mystral::metahuman::head
