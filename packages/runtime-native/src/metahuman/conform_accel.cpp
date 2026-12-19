// PRD-1018: native conform linear-system hook. The algorithm and constants follow
// packages/metahuman/src/conform/normal.ts and dna/identity.ts (solvePositiveDefinite),
// adapted from the MIT Humanoit scan conformer. See THIRD_PARTY_NOTICES.md.
// Built with -ffp-contract=off so every sum rounds as the TypeScript one does.
#include "conform_accel.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace mystral::metahuman::conform {

#ifdef TN_METAHUMAN_CUDA
bool cuda_device_available();
void cuda_factor(double* matrix, size_t n);
#endif

namespace {

constexpr size_t kRegions = 22;
constexpr size_t kMaxSize = 16'384;
// ponytail: one measured crossover (RTX 2080, 2026-12-18: CPU 5.9 ms vs CUDA 3.9 ms at 384,
// 1.6 vs 2.7 ms at 256); time it per device if other GPUs disagree.
constexpr size_t kCudaFrom = 320;

// Left-looking row Cholesky into the lower triangle, as solvePositiveDefinite.
void factor(std::vector<double>& a, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        const size_t row = i * n;
        for (size_t j = 0; j <= i; ++j) {
            double s = a[row + j];
            for (size_t k = 0; k < j; ++k)
                s -= a[row + k] * a[j * n + k];
            a[row + j] = i == j ? std::sqrt(std::max(s, 1e-12)) : s / a[j * n + j];
        }
    }
}

// Forward then back substitution on the factor, the solve half of solvePositiveDefinite.
void substitute(const std::vector<double>& a, std::vector<double>& x, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        for (size_t j = 0; j < i; ++j)
            x[i] = x[i] - a[i * n + j] * x[j];
        x[i] = x[i] / a[i * n + i];
    }
    for (size_t i = n; i-- > 0;) {
        for (size_t j = i + 1; j < n; ++j)
            x[i] = x[i] - a[j * n + i] * x[j];
        x[i] = x[i] / a[i * n + i];
    }
}

double dot(const std::vector<double>& a, const std::vector<double>& b) {
    double sum = 0;
    for (size_t i = 0; i < a.size(); ++i)
        sum = sum + a[i] * b[i];
    return sum;
}

struct Block {
    std::vector<size_t> ids;
    std::vector<double> factor;
};

// Face blocks partition controls; cross-region terms stay in the CG multiply (solveRegional).
std::vector<double> regional(const std::vector<double>& matrix, const std::vector<double>& rhs,
                             const std::vector<double>& regions) {
    const size_t size = rhs.size();
    std::vector<Block> blocks;
    for (size_t region = 0; region < kRegions; ++region) {
        Block block;
        for (size_t i = 0; i < size; ++i)
            if (regions[i] == static_cast<double>(region))
                block.ids.push_back(i);
        const size_t n = block.ids.size();
        if (n == 0)
            continue;
        block.factor.resize(n * n);
        for (size_t i = 0; i < n * n; ++i)
            block.factor[i] = matrix[block.ids[i / n] * size + block.ids[i % n]];
        factor(block.factor, n);
        blocks.push_back(std::move(block));
    }
    std::vector<double> residual = rhs;
    std::vector<double> preconditioned(size, 0.0);
    const auto precondition = [&] {
        for (const auto& [ids, f] : blocks) {
            const size_t n = ids.size();
            for (size_t i = 0; i < n; ++i) {
                double value = residual[ids[i]];
                for (size_t j = 0; j < i; ++j)
                    value -= f[i * n + j] * preconditioned[ids[j]];
                preconditioned[ids[i]] = value / f[i * n + i];
            }
            for (size_t i = n; i-- > 0;) {
                double value = preconditioned[ids[i]];
                for (size_t j = i + 1; j < n; ++j)
                    value -= f[j * n + i] * preconditioned[ids[j]];
                preconditioned[ids[i]] = value / f[i * n + i];
            }
        }
    };
    precondition();
    std::vector<double> step(size, 0.0);
    std::vector<double> direction = preconditioned;
    std::vector<double> product(size, 0.0);
    const double tolerance = std::max(1e-28, dot(rhs, rhs) * 1e-16);
    double previous = dot(residual, preconditioned);
    for (size_t pass = 0; pass < size && dot(residual, residual) > tolerance; ++pass) {
        for (size_t i = 0; i < size; ++i) {
            double value = 0;
            for (size_t j = 0; j < size; ++j)
                value += matrix[i * size + j] * direction[j];
            product[i] = value;
        }
        const double alpha = previous / dot(direction, product);
        if (!std::isfinite(alpha))
            throw std::invalid_argument("Unstable regional scan fit");
        for (size_t i = 0; i < size; ++i) {
            step[i] = step[i] + alpha * direction[i];
            residual[i] = residual[i] - alpha * product[i];
        }
        precondition();
        const double current = dot(residual, preconditioned);
        const double beta = current / previous;
        for (size_t i = 0; i < size; ++i)
            direction[i] = preconditioned[i] + beta * direction[i];
        previous = current;
    }
    return step;
}

std::vector<double> copy(mhr::Buffer<double> values) {
    std::vector<double> out(values.size());
    for (size_t i = 0; i < out.size(); ++i)
        out[i] = values[i];
    return out;
}

} // namespace

bool cudaAvailable() {
#ifdef TN_METAHUMAN_CUDA
    return cuda_device_available();
#else
    return false;
#endif
}

std::vector<double> solve(mhr::Buffer<double> matrix, mhr::Buffer<double> rhs,
                          mhr::Buffer<double> regions, Device device) {
    const size_t n = rhs.size();
    if (!matrix.valid() || !rhs.valid() || !regions.valid() || n > kMaxSize ||
        matrix.size() != n * n || (regions.size() != 0 && regions.size() != n))
        throw std::invalid_argument("expected an n x n matrix, n rows and 0 or n regions");
    auto a = copy(matrix);
    auto x = copy(rhs);
    const bool cuda = device == Device::cuda ||
                      (device == Device::automatic && regions.size() == 0 && n >= kCudaFrom &&
                       cudaAvailable());
    if (regions.size() != 0) {
        if (cuda)
            throw std::invalid_argument("CUDA factors the dense system only");
        return regional(a, x, copy(regions));
    }
    if (cuda) {
#ifdef TN_METAHUMAN_CUDA
        if (!cuda_device_available())
            throw std::runtime_error("no CUDA device");
        try {
            cuda_factor(a.data(), n);
        } catch (const std::runtime_error&) {
            // `a` is written back only after a successful download, so the CPU sees the input.
            if (device != Device::automatic)
                throw;
            factor(a, n);
        }
#else
        throw std::runtime_error("this build has no CUDA path");
#endif
    } else {
        factor(a, n);
    }
    substitute(a, x, n);
    return x;
}

} // namespace mystral::metahuman::conform
