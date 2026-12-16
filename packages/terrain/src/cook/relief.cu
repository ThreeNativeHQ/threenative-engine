// relief_bake.cu: offline relief bake. Mirrors writeRelief() (TS) per grid; each grid is its own atlas (width = w, x0 = 0).
// Build: nvcc -O3 --fmad=false relief_bake.cu -o relief_bake
// stdin  (LE): u32 count, then per grid: u32 w, u32 h, f64 cell, w*h f64 heights (row-major).
// stdout (LE): per grid, w*h RGBA texels of IEEE half (u16), consecutive, unpadded.
// Halves mimic three's DataUtils.toHalfFloat: clamp to +-65504, round to f32, truncate the mantissa.
// Differences from JS are limited to libm ulps (atan, hypot) before the f32/half rounding.
#include <cuda_fp16.h>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <vector>

[[noreturn]] static void die(const char* fmt, ...) {
  va_list args;
  va_start(args, fmt);
  fputs("relief_bake: ", stderr);
  vfprintf(stderr, fmt, args);
  fputc('\n', stderr);
  va_end(args);
  exit(1);
}

#define CK(call)                                                                          \
  do {                                                                                    \
    cudaError_t e_ = (call);                                                              \
    if (e_ != cudaSuccess) die("%s failed: %s", #call, cudaGetErrorString(e_));           \
  } while (0)

static const size_t kMaxCells = size_t(1) << 26;  // 512 MiB of f64 heights per grid

// Math.min/Math.max semantics: NaN propagates (fmin/fmax would drop it).
__device__ __forceinline__ double clampJs(double v, double lo, double hi) {
  return v != v ? v : fmax(lo, fmin(hi, v));
}

__device__ __forceinline__ size_t at(long long r, long long c, int rows, int cols) {
  r = r < 0 ? 0 : (r > rows - 1 ? rows - 1 : r);
  c = c < 0 ? 0 : (c > cols - 1 ? cols - 1 : c);
  return size_t(r) * cols + size_t(c);
}

__device__ __forceinline__ double band(double e0, double e1, double v) {
  double t = clampJs((v - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3 - 2 * t);
}

__device__ __forceinline__ unsigned short toHalf(double v) {
  return __half_as_ushort(__float2half_rz((float)clampJs(v, -65504.0, 65504.0)));
}

__global__ void slopeKernel(const double* __restrict__ h, float* __restrict__ slopes, int rows,
                            int cols, double cell) {
  size_t i = size_t(blockIdx.x) * blockDim.x + threadIdx.x;
  if (i >= size_t(rows) * cols) return;
  long long r = i / cols, c = i % cols;
  double dx = (h[at(r, c + 1, rows, cols)] - h[at(r, c - 1, rows, cols)]) / (2 * cell);
  double dz = (h[at(r + 1, c, rows, cols)] - h[at(r - 1, c, rows, cols)]) / (2 * cell);
  slopes[i] = (float)atan(hypot(dx, dz));
}

__global__ void reliefKernel(const double* __restrict__ h, const float* __restrict__ slopes,
                             ushort4* __restrict__ out, int rows, int cols, double cell,
                             double spanD, int span, int step) {
  size_t i = size_t(blockIdx.x) * blockDim.x + threadIdx.x;
  if (i >= size_t(rows) * cols) return;
  long long r = i / cols, c = i % cols;
  const double deg = M_PI / 180;
  double height = h[i];
  double dx = (h[at(r, c + 1, rows, cols)] - h[at(r, c - 1, rows, cols)]) / (2 * cell);
  double dz = (h[at(r + 1, c, rows, cols)] - h[at(r - 1, c, rows, cols)]) / (2 * cell);
  double length = norm3d(dx, 1.0, dz);
  double sc = spanD * cell;
  double laplacian = (h[at(r, c - span, rows, cols)] + h[at(r, c + span, rows, cols)] +
                      h[at(r - span, c, rows, cols)] + h[at(r + span, c, rows, cols)] -
                      4 * height) /
                     (sc * sc);
  double slope = slopes[i];
  double talus = band(22 * deg, 28 * deg, slope) * (1 - band(38 * deg, 44 * deg, slope));
  double cliffAbove = 0;
  if (talus > 0)
    for (int dr = -3; dr <= 3; dr++)
      for (int dc = -3; dc <= 3; dc++) {
        size_t j = at(r + (long long)dr * step, c + (long long)dc * step, rows, cols);
        if (h[j] > height + 8) cliffAbove = fmax(cliffAbove, band(42 * deg, 50 * deg, slopes[j]));
      }
  out[i] = make_ushort4(toHalf(-dx / length), toHalf(-dz / length),
                        toHalf(clampJs(laplacian * 20, -1.0, 1.0)), toHalf(talus * cliffAbove));
}

struct Grid {
  uint32_t w, h;
  double cell;
  std::vector<double> heights;
};

static void readExact(void* p, size_t n, const char* what, uint32_t g) {
  if (fread(p, 1, n, stdin) != n) die("truncated input reading %s of grid %u", what, g);
}

int main() {
  const uint16_t probe = 1;
  if (*reinterpret_cast<const uint8_t*>(&probe) != 1) die("host is not little endian");

  uint32_t count;
  if (fread(&count, 1, 4, stdin) != 4) die("truncated input reading grid count");

  // Read and validate every grid before any output, so a bad input writes nothing to stdout.
  if (count < 1 || count > 2) die("expected one or two grids");
  std::vector<Grid> grids(count);
  size_t maxCells = 0;
  for (uint32_t g = 0; g < count; g++) {
    Grid& grid = grids[g];
    readExact(&grid.w, 4, "width", g);
    readExact(&grid.h, 4, "height", g);
    readExact(&grid.cell, 8, "cell", g);
    if (grid.w == 0 || grid.h == 0) die("grid %u has an empty size %ux%u", g, grid.w, grid.h);
    if (uint64_t(grid.w) * grid.h > kMaxCells)
      die("grid %u has %llu cells, over the %zu limit", g,
          (unsigned long long)(uint64_t(grid.w) * grid.h), kMaxCells);
    if (!std::isfinite(grid.cell) || grid.cell <= 0) die("grid %u cell %g is not finite > 0", g, grid.cell);
    size_t n = size_t(grid.w) * grid.h;
    grid.heights.resize(n);
    readExact(grid.heights.data(), n * sizeof(double), "heights", g);
    for (size_t i = 0; i < n; i++)
      if (!std::isfinite(grid.heights[i])) die("grid %u height %zu is not finite", g, i);
    if (n > maxCells) maxCells = n;
  }
  if (fgetc(stdin) != EOF) die("trailing bytes after %u grids", count);

  double* dHeights;
  float* dSlopes;
  ushort4* dOut;
  CK(cudaMalloc(&dHeights, maxCells * sizeof(double)));
  CK(cudaMalloc(&dSlopes, maxCells * sizeof(float)));
  CK(cudaMalloc(&dOut, maxCells * sizeof(ushort4)));
  std::vector<ushort4> pixels(maxCells);

  for (uint32_t g = 0; g < count; g++) {
    const Grid& grid = grids[g];
    int rows = int(grid.h), cols = int(grid.w);
    size_t n = grid.heights.size();
    // Math.round == round() for positive values. An offset past the grid clamps like one at the
    // grid size, so cap the index offsets there; the laplacian divides by the uncapped span.
    double spanD = fmax(2.0, round(19.6 / grid.cell));
    double stepD = fmax(1.0, round(9.8 / grid.cell));
    double maxDim = double(rows > cols ? rows : cols);
    int span = int(fmin(spanD, maxDim)), step = int(fmin(stepD, maxDim));

    CK(cudaMemcpy(dHeights, grid.heights.data(), n * sizeof(double), cudaMemcpyHostToDevice));
    const unsigned threads = 256, blocks = unsigned((n + threads - 1) / threads);
    slopeKernel<<<blocks, threads>>>(dHeights, dSlopes, rows, cols, grid.cell);
    CK(cudaGetLastError());
    reliefKernel<<<blocks, threads>>>(dHeights, dSlopes, dOut, rows, cols, grid.cell, spanD, span, step);
    CK(cudaGetLastError());
    CK(cudaDeviceSynchronize());
    CK(cudaMemcpy(pixels.data(), dOut, n * sizeof(ushort4), cudaMemcpyDeviceToHost));
    if (fwrite(pixels.data(), sizeof(ushort4), n, stdout) != n) die("short write on grid %u", g);
  }
  if (fflush(stdout) != 0) die("flush of stdout failed");

  CK(cudaFree(dHeights));
  CK(cudaFree(dSlopes));
  CK(cudaFree(dOut));
  return 0;
}
