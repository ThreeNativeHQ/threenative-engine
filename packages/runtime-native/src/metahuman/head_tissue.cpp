#include "head_tissue.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace mystral::metahuman::head {
namespace {
using mhr::Buffer;

void require(bool valid, const char* message) {
    if (!valid) throw std::invalid_argument(message);
}

void checkFinite(Buffer<double> values) {
    require(values.valid(), "invalid head buffer alignment");
    for (size_t i = 0; i < values.size(); ++i) {
        require(std::isfinite(values[i]), "nonfinite head solver input");
    }
}
} // namespace

std::vector<double> direction(Buffer<double> gradient, Buffer<double> diagonal,
                              Buffer<double> history, double scale) {
    const size_t width = gradient.size();
    require(width > 0 && width <= 65'536 && diagonal.size() == width &&
            history.size() % (2 * width) == 0 && history.size() / (2 * width) <= 5 &&
            std::isfinite(scale) && scale > 0, "invalid L-BFGS dimensions or scale");
    checkFinite(gradient);
    checkFinite(diagonal);
    checkFinite(history);
    const size_t size = history.size() / (2 * width);
    std::array<double, 5> alpha{}, sy{};
    std::vector<double> q(width);
    for (size_t i = 0; i < width; ++i) {
        require(diagonal[i] > 0, "invalid L-BFGS diagonal");
        q[i] = gradient[i];
    }
    for (size_t j = size; j-- > 0;) {
        const size_t s = 2 * width * j;
        const size_t y = s + width;
        double projection = 0;
        for (size_t i = 0; i < width; ++i) {
            sy[j] += history[s + i] * history[y + i];
            projection += history[s + i] * q[i];
        }
        require(sy[j] > 1e-15 && std::isfinite(sy[j]), "invalid L-BFGS curvature");
        alpha[j] = projection / sy[j];
        for (size_t i = 0; i < width; ++i) q[i] += history[y + i] * -alpha[j];
    }
    for (size_t i = 0; i < width; ++i) q[i] *= scale * diagonal[i];
    for (size_t j = 0; j < size; ++j) {
        const size_t s = 2 * width * j;
        const size_t y = s + width;
        double projection = 0;
        for (size_t i = 0; i < width; ++i) projection += history[y + i] * q[i];
        const double coefficient = alpha[j] - projection / sy[j];
        for (size_t i = 0; i < width; ++i) q[i] += history[s + i] * coefficient;
    }
    return q;
}

std::vector<double> rbfFactor(Buffer<double> matrix, size_t n) {
    require(n > 0 && n <= 256 && matrix.size() == n * n, "invalid RBF matrix size");
    checkFinite(matrix);
    std::vector<double> lu(n * n + n);
    for (size_t i = 0; i < n * n; ++i) lu[i] = matrix[i];
    auto* order = lu.data() + n * n;
    for (size_t i = 0; i < n; ++i) order[i] = static_cast<double>(i);
    for (size_t i = 0; i < n; ++i) {
        auto* row = lu.data() + i * n;
        size_t pivot = i;
        for (size_t j = i + 1; j < n; ++j) {
            if (std::abs(lu[j * n + i]) > std::abs(lu[pivot * n + i])) pivot = j;
        }
        require(std::abs(lu[pivot * n + i]) >= 1e-7, "Singular FACE precision layout");
        if (pivot != i) std::swap_ranges(row, row + n, lu.data() + pivot * n);
        std::swap(order[pivot], order[i]);
        for (size_t j = i + 1; j < n; ++j) {
            auto* next = lu.data() + j * n;
            if (next[i] == 0) continue;
            next[i] /= row[i];
            for (size_t k = i + 1; k < n; ++k) next[k] -= row[k] * next[i];
        }
    }
    return lu;
}

std::vector<double> rbfSolve(Buffer<double> lu, Buffer<double> offsets) {
    const size_t n = offsets.size() / 3;
    require(n > 0 && n <= 256 && offsets.size() == n * 3 && lu.size() == n * n + n,
            "invalid RBF solve dimensions");
    checkFinite(lu);
    checkFinite(offsets);
    std::vector<double> out(n * 3);
    for (size_t i = 0; i < n; ++i) {
        const auto index = lu[n * n + i];
        require(index >= 0 && index < static_cast<double>(n) && std::floor(index) == index &&
                std::abs(lu[i * n + i]) >= 1e-7, "invalid cached RBF factor");
        const size_t source = static_cast<size_t>(index) * 3;
        for (size_t k = 0; k < 3; ++k) out[i * 3 + k] = std::clamp(offsets[source + k], -20.0, 20.0);
    }
    auto subtract = [&](size_t i, size_t j) {
        const auto coefficient = lu[i * n + j];
        if (coefficient == 0) return;
        for (size_t k = 0; k < 3; ++k) out[i * 3 + k] -= coefficient * out[j * 3 + k];
    };
    for (size_t i = 0; i < n; ++i)
        for (size_t j = 0; j < i; ++j) subtract(i, j);
    for (size_t i = n; i-- > 0;) {
        for (size_t j = i + 1; j < n; ++j) subtract(i, j);
        for (size_t k = 0; k < 3; ++k) out[i * 3 + k] /= lu[i * n + i];
    }
    return out;
}

} // namespace mystral::metahuman::head
