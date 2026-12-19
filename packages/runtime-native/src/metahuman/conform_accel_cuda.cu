// PRD-1018: CUDA factor for the conform normal-equation solve. The factor is right-looking:
// step k finishes column k, then subtracts its products from every trailing entry. Each
// entry still starts from the matrix value and subtracts L[i][k] * L[j][k] for k = 0, 1, ...
// in order, exactly as the left-looking CPU and TypeScript loops do, and --fmad=false keeps
// each product rounded on its own, so the factor matches them bit for bit. The device copy
// is column-major so the rows of one column read and write coalesced.
#include <cuda_runtime.h>

#include <cstddef>
#include <stdexcept>
#include <vector>

namespace mystral::metahuman::conform {
namespace {

void check(cudaError_t result) {
    if (result != cudaSuccess)
        throw std::runtime_error(cudaGetErrorString(result));
}

// Every thread reads the unfinished diagonal, so only the next launch may overwrite it.
__global__ void finish_column(double* t, size_t n, size_t k) {
    const double s = t[k * n + k];
    const double diag = sqrt(s < 1e-12 ? 1e-12 : s);
    const size_t i = k + 1 + size_t(blockIdx.x) * blockDim.x + threadIdx.x;
    if (i < n)
        t[k * n + i] = t[k * n + i] / diag;
}

__global__ void set_diagonal(double* t, size_t n, size_t k) {
    const double s = t[k * n + k];
    t[k * n + k] = sqrt(s < 1e-12 ? 1e-12 : s);
}

__global__ void update_trailing(double* t, size_t n, size_t k) {
    const size_t i = k + 1 + size_t(blockIdx.x) * blockDim.x + threadIdx.x;
    const size_t j = k + 1 + size_t(blockIdx.y) * blockDim.y + threadIdx.y;
    if (i < n && j <= i)
        t[j * n + i] = t[j * n + i] - t[k * n + i] * t[k * n + j];
}

} // namespace

bool cuda_device_available() {
    static const bool available = [] {
        int count = 0;
        return cudaGetDeviceCount(&count) == cudaSuccess && count > 0;
    }();
    return available;
}

// Factor the row-major lower triangle of `matrix` in place.
void cuda_factor(double* matrix, size_t n) {
    if (n == 0)
        return;
    std::vector<double> columns(n * n);
    for (size_t r = 0; r < n; ++r)
        for (size_t c = 0; c <= r; ++c)
            columns[c * n + r] = matrix[r * n + c];
    double* device = nullptr;
    check(cudaMalloc(reinterpret_cast<void**>(&device), n * n * sizeof(double)));
    try {
        check(cudaMemcpy(device, columns.data(), n * n * sizeof(double), cudaMemcpyHostToDevice));
        for (size_t k = 0; k < n; ++k) {
            const auto rows = unsigned(n - k);
            if (rows > 1)
                finish_column<<<(rows - 1 + 255) / 256, 256>>>(device, n, k);
            set_diagonal<<<1, 1>>>(device, n, k);
            if (rows > 1) {
                const dim3 block(32, 8);
                const dim3 grid((rows - 1 + 31) / 32, (rows - 1 + 7) / 8);
                update_trailing<<<grid, block>>>(device, n, k);
            }
        }
        check(cudaGetLastError());
        check(cudaMemcpy(columns.data(), device, n * n * sizeof(double), cudaMemcpyDeviceToHost));
    } catch (...) {
        cudaFree(device);
        throw;
    }
    check(cudaFree(device));
    for (size_t r = 0; r < n; ++r)
        for (size_t c = 0; c <= r; ++c)
            matrix[r * n + c] = columns[c * n + r];
}

} // namespace mystral::metahuman::conform
