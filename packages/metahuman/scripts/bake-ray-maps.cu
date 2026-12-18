// Float32 BVH traversal and reduction corresponding to bake-ray-maps.mjs.
// Build with --fmad=false so the CPU and device round each operation.
#include <cuda_runtime.h>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <vector>

using Vec = float3;

__device__ Vec load(const float *p) { return make_float3(p[0], p[1], p[2]); }
__device__ Vec add(Vec a, Vec b) { return make_float3(a.x+b.x, a.y+b.y, a.z+b.z); }
__device__ Vec sub(Vec a, Vec b) { return make_float3(a.x-b.x, a.y-b.y, a.z-b.z); }
__device__ Vec mul(Vec a, float t) { return make_float3(a.x*t, a.y*t, a.z*t); }
__device__ float dot(Vec a, Vec b) { return (a.x*b.x+a.y*b.y)+a.z*b.z; }
__device__ Vec cross(Vec a, Vec b) {
  return make_float3(a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x);
}
__device__ Vec unit(Vec a) { return mul(a, 1.0f/fmaxf(1e-12f,sqrtf(dot(a,a)))); }

__device__ float cast(Vec start, Vec direction, float range, const float *boxes,
                      const float *faces, unsigned leaves) {
  unsigned stack[32] = {1};
  int count = 1;
  const float origins[] = {start.x,start.y,start.z};
  const float directions[] = {direction.x,direction.y,direction.z};
  while (count) {
    const unsigned node = stack[--count];
    const float *box = boxes+8*node;
    float near = 0, far = range;
    for (int axis = 0; axis < 3; ++axis) {
      const float origin = origins[axis], velocity = directions[axis];
      if (velocity == 0) {
        if (origin < box[axis] || origin > box[axis+3]) far = -1;
        continue;
      }
      const float inverse = 1.0f/velocity;
      const float a = (box[axis]-origin)*inverse, b = (box[axis+3]-origin)*inverse;
      near = fmaxf(near,fminf(a,b));
      far = fminf(far,fmaxf(a,b));
    }
    if (near > far) continue;
    if (node < leaves) {
      stack[count++] = 2*node+1;
      stack[count++] = 2*node;
      continue;
    }
    for (unsigned i = box[6]; i < box[7]; i += 9) {
      const Vec u = load(faces+i+3), v = load(faces+i+6), p = cross(direction,v);
      const float determinant = dot(u,p);
      if (fabsf(determinant) < 1e-13f) continue;
      const Vec offset = sub(start,load(faces+i));
      const float s = dot(offset,p)/determinant;
      if (s < 0 || s > 1) continue;
      const Vec q = cross(offset,u);
      const float r = dot(direction,q)/determinant;
      if (r < 0 || s+r > 1) continue;
      const float d = dot(v,q)/determinant;
      if (d > .00002f && d < range) range = d;
    }
  }
  return range;
}

__device__ unsigned char quantize(float value) {
  // JS Math.round adds 0.5 in double precision to the already rounded float.
  return static_cast<unsigned char>(static_cast<double>(value)+0.5);
}

__global__ void shade(unsigned char *out, unsigned count, const float *positions,
                      const float *normals, const float *samples, const float *boxes,
                      const float *faces, unsigned leaves) {
  const unsigned index = blockDim.x*blockIdx.x+threadIdx.x;
  if (index >= 2*count) return;
  const bool skin = index >= count;
  const unsigned vertex = index%count;
  const Vec n = unit(load(normals+3*vertex));
  const Vec t = unit(cross(n, fabsf(n.y)<.89f ? make_float3(0,1,0) : make_float3(1,0,0)));
  const Vec b = cross(n,t);
  const Vec origin = add(load(positions+3*vertex),mul(n,skin ? -.00012f : .00026f));
  const float range = skin ? .055f : .38f;
  const int rays = skin ? 48 : 192;
  float depth[48], far = 0, near = 0;
  for (int i = 0; i < rays; ++i) {
    const Vec sample = load(samples+3*(i+(skin ? 192 : 0)));
    const Vec direction = add(add(mul(t,sample.x),mul(b,sample.y)),mul(n,sample.z));
    const float distance = cast(origin,direction,range,boxes,faces,leaves);
    if (skin) {
      const float value = distance*(-sample.z)+.00012f;
      int j = i;
      while (j > 0 && depth[j-1] > value) {
        depth[j] = depth[j-1];
        --j;
      }
      depth[j] = value;
    } else {
      far += fmaxf(0,1-distance/range);
      near += fmaxf(0,1-distance/.028f);
    }
  }
  out[2*index] = skin ? 0 : quantize(255*(1-far/192));
  out[2*index+1] = skin ? quantize(255*fminf(1,depth[12]/.032f))
                       : quantize(255*(1-near/192));
}

void check(cudaError_t result) {
  if (result != cudaSuccess) throw std::runtime_error(cudaGetErrorString(result));
}

int main(int argc, char **argv) try {
  if (argc != 3) return 2;
  int devices = 0;
  const auto status = cudaGetDeviceCount(&devices);
  if (status == cudaErrorNoDevice || status == cudaErrorInsufficientDriver ||
      (status == cudaSuccess && devices == 0)) return 77;
  check(status);
  int selected = 0;
  cudaDeviceProp properties{};
  check(cudaGetDevice(&selected));
  check(cudaGetDeviceProperties(&properties, selected));
  if (10 * properties.major + properties.minor < 75) return 77;

  std::ifstream input(argv[1],std::ios::binary);
  uint32_t header[3]{};
  input.read(reinterpret_cast<char *>(header),sizeof(header));
  const auto count = header[0], leaves = header[1], faceFloats = header[2];
  if (!input || !count || count > 1'000'000 || !leaves || leaves > 131'072 ||
      !faceFloats || faceFloats > 5'400'000) return 2;
  std::vector<float> data(6*count+3*240+16*leaves+faceFloats);
  if (!input.read(reinterpret_cast<char *>(data.data()),data.size()*sizeof(float))) return 2;
  const float *hostBoxes = data.data() + 6*count + 3*240;
  for (unsigned node = leaves; node < 2*leaves; ++node) {
    const float begin = hostBoxes[8*node+6], end = hostBoxes[8*node+7];
    if (!(0 <= begin && begin <= end && end <= faceFloats) ||
        std::fmod(begin, 9) != 0 || std::fmod(end, 9) != 0) return 2;
  }
  std::vector<unsigned char> maps(4*count);
  float *deviceData = nullptr;
  unsigned char *deviceMaps = nullptr;
  check(cudaMalloc(&deviceData,data.size()*sizeof(float)));
  check(cudaMalloc(&deviceMaps,maps.size()));
  check(cudaMemcpy(deviceData,data.data(),data.size()*sizeof(float),cudaMemcpyHostToDevice));
  const float *samples = deviceData+6*count, *boxes = samples+3*240;
  shade<<<(2*count+127)/128,128>>>(deviceMaps,count,deviceData,deviceData+3*count,
                                  samples,boxes,boxes+16*leaves,leaves);
  check(cudaGetLastError());
  check(cudaMemcpy(maps.data(),deviceMaps,maps.size(),cudaMemcpyDeviceToHost));
  check(cudaFree(deviceMaps));
  check(cudaFree(deviceData));
  std::ofstream output(argv[2],std::ios::binary);
  return output.write(reinterpret_cast<const char *>(maps.data()),maps.size()) ? 0 : 2;
} catch (const std::exception &error) {
  std::cerr << error.what() << '\n';
  return 1;
}
