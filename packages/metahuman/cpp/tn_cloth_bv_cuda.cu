#include "tn_cloth_bv_query.h"

#include <cuda_runtime.h>
#include <stdexcept>

namespace tn::cloth {
namespace {
void check(cudaError_t result) {
  if (result != cudaSuccess)
    throw std::runtime_error(cudaGetErrorString(result));
}

template <typename T> class DeviceBuffer {
public:
  explicit DeviceBuffer(std::size_t count) : bytes_(count * sizeof(T)) {
    check(cudaMalloc(reinterpret_cast<void **>(&ptr), bytes_));
  }
  DeviceBuffer(const DeviceBuffer &) = delete;
  DeviceBuffer &operator=(const DeviceBuffer &) = delete;
  ~DeviceBuffer() { cudaFree(ptr); }

  void upload(const T *data) {
    check(cudaMemcpy(ptr, data, bytes_, cudaMemcpyHostToDevice));
  }
  void download(T *data) {
    check(cudaMemcpy(data, ptr, bytes_, cudaMemcpyDeviceToHost));
  }

  T *ptr = nullptr;

private:
  std::size_t bytes_;
};

__device__ Closest evaluate(View view, Point p) { return view.closest(p); }
__device__ unsigned char evaluate(View view, Triangle t) {
  return view.hits(t);
}

template <typename Input, typename Output>
__global__ void query_rows(View view, std::size_t count, const Input *input,
                           Output *output) {
  const std::size_t i = std::size_t(blockIdx.x) * blockDim.x + threadIdx.x;
  if (i < count)
    output[i] = evaluate(view, input[i]);
}

template <typename Input, typename Output>
void run(View view, std::size_t count, const Input *input, Output *output) {
  DeviceBuffer<Node> nodes(view.size);
  DeviceBuffer<Triangle> triangles(view.triangle_count);
  DeviceBuffer<Input> rows(count);
  DeviceBuffer<Output> result(count);
  nodes.upload(view.nodes);
  triangles.upload(view.triangles);
  rows.upload(input);
  query_rows<<<(count + 127) / 128, 128>>>(
      {nodes.ptr, triangles.ptr, view.size, view.triangle_count}, count,
      rows.ptr, result.ptr);
  check(cudaGetLastError());
  result.download(output);
}
} // namespace

bool cuda_available() {
  int devices = 0;
  const auto result = cudaGetDeviceCount(&devices);
  if (result == cudaErrorNoDevice || result == cudaErrorInsufficientDriver)
    return false;
  check(result);
  return devices > 0;
}

void cuda_query(View view, std::size_t count, const Point *input,
                Closest *output) {
  run(view, count, input, output);
}
void cuda_query(View view, std::size_t count, const Triangle *input,
                unsigned char *output) {
  run(view, count, input, output);
}
} // namespace tn::cloth
