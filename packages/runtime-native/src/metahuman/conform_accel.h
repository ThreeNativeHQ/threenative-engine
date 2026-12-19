#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::conform {

// PRD-1018: the conform Gauss-Newton normal-equation solve from
// packages/metahuman/src/conform/normal.ts, in the same operation order.
// `matrix` is n x n row-major (the dense solve reads its lower triangle),
// `rhs` has n rows and `regions` is empty (dense Cholesky) or n region ids
// (22-block Cholesky-preconditioned CG). Every device returns the same bits.
// `cuda` factors the dense system on the GPU and throws when no CUDA device or
// build is present; `automatic` takes it only where it is faster.
enum class Device { automatic, cpu, cuda };
std::vector<double> solve(mhr::Buffer<double> matrix, mhr::Buffer<double> rhs,
                          mhr::Buffer<double> regions, Device device);

// True when this build has the CUDA path and a CUDA device answers.
bool cudaAvailable();

} // namespace mystral::metahuman::conform
