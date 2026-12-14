/**
 * CUDA source for the optional lightmap bake backend (PRD-981). `lightmap-bake-cuda.ts` compiles it
 * with the build machine's nvcc. Each device function names the TypeScript function it mirrors in
 * `lightmap-bake.ts`; keep the two in step, because the parity spec compares their bytes.
 */
export const LIGHTMAP_CUDA_SOURCE = String.raw`
#include <cuda_runtime.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>
#include <vector>

namespace {

constexpr uint32_t kInputMagic = 0x4d4c4e54u;
constexpr uint32_t kOutputMagic = 0x4f4c4e54u;
constexpr uint32_t kVersion = 3u;
constexpr uint32_t kMaxBounces = 8u;
constexpr uint32_t kMaxSamples = 4096u;
constexpr uint32_t kMaxEdge = 32768u;
constexpr uint64_t kMaxTexels = 1ull << 28;
constexpr uint32_t kMaxTriangles = 1u << 26;
constexpr uint32_t kMaxLights = 1u << 12;
constexpr int kLeafSize = 4;
constexpr int kStackDepth = 64;
constexpr long long kChunk = 1ll << 20;

struct Tri { double p[9]; double n[9]; double uv[6]; double albedo[3]; };
struct Light {
  uint32_t type; uint32_t pad;
  double color[3]; double direction[3]; double position[3];
  double intensity; double range; double cosOuter; double cosInner;
};
struct Node { float lo[3]; float hi[3]; int32_t first; int32_t count; };  // count == 0: inner
// Bounce light and ambient occlusion settings (lightmap-bake.ts ILightmapIndirect).
struct Indirect {
  uint32_t samples; uint32_t bounces; uint32_t occlusion; uint32_t pad;
  double maxDistance; double directFraction; double indirectFraction; double fullyOccluded;
};
static_assert(sizeof(Tri) == 27 * 8, "Tri must match the request layout");
static_assert(sizeof(Indirect) == 16 + 4 * 8, "Indirect must match the request layout");
static_assert(sizeof(Light) == 8 + 13 * 8, "Light must match the request layout");

[[noreturn]] void fail(int code, const char* name, const char* detail) {
  std::fprintf(stderr, "TN_ASSETS_LIGHTMAP_CUDA_%s: %s\n", name, detail);
  std::exit(code);
}

void check(cudaError_t status, const char* what) {
  if (status == cudaSuccess) return;
  char detail[512];
  std::snprintf(detail, sizeof detail, "%s: %s", what, cudaGetErrorString(status));
  if (status == cudaErrorMemoryAllocation) fail(4, "OUT_OF_MEMORY", detail);
  if (status == cudaErrorNoDevice || status == cudaErrorInsufficientDriver)
    fail(5, "UNAVAILABLE", detail);
  fail(3, "FAILED", detail);
}

void readExact(void* target, size_t bytes) {
  if (bytes != 0 && std::fread(target, 1, bytes, stdin) != bytes)
    fail(2, "FAILED", "the request ended early");
}

// ---- lightmap-bake.ts: rasterize() coverage, barycentric(), interpolate(), normalize() ----

__host__ __device__ inline void imageUv(const Tri& t, int width, int height, double* x, double* y) {
  for (int i = 0; i < 3; ++i) {
    x[i] = t.uv[2 * i] * width;
    y[i] = (1.0 - t.uv[2 * i + 1]) * height;
  }
}

__device__ inline bool barycentric(double px, double py, const double* x, const double* y,
                                   double* w) {
  double denominator = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2]);
  if (fabs(denominator) < 1e-12) return false;
  double first = ((y[1] - y[2]) * (px - x[2]) + (x[2] - x[1]) * (py - y[2])) / denominator;
  double second = ((y[2] - y[0]) * (px - x[2]) + (x[0] - x[2]) * (py - y[2])) / denominator;
  double third = 1.0 - first - second;
  if (!(first >= -1e-7 && second >= -1e-7 && third >= -1e-7)) return false;
  w[0] = first; w[1] = second; w[2] = third;
  return true;
}

struct Box { int minX, maxX, minY, maxY; };

__device__ inline Box texelBox(const double* x, const double* y, int width, int height) {
  // The JavaScript clamps one side only; the second clamp keeps the int cast defined for a
  // triangle far outside the atlas, whose loop is empty either way.
  Box box;
  for (int i = 0; i < 3; ++i)
    if (x[i] != x[i] || y[i] != y[i]) {  // Math.min/max propagate NaN: the CPU loop never runs
      box.minX = 0; box.maxX = -1; box.minY = 0; box.maxY = -1;
      return box;
    }
  box.minX = (int)fmin((double)width, fmax(0.0, floor(fmin(fmin(x[0], x[1]), x[2]))));
  box.maxX = (int)fmax(-1.0, fmin((double)(width - 1), ceil(fmax(fmax(x[0], x[1]), x[2]))));
  box.minY = (int)fmin((double)height, fmax(0.0, floor(fmin(fmin(y[0], y[1]), y[2]))));
  box.maxY = (int)fmax(-1.0, fmin((double)(height - 1), ceil(fmax(fmax(y[0], y[1]), y[2]))));
  return box;
}

__device__ inline void interpolate(const double* v, const double* w, double* out) {
  for (int k = 0; k < 3; ++k) out[k] = (v[k] * w[0] + v[3 + k] * w[1]) + v[6 + k] * w[2];
}

__device__ inline double dot3(const double* a, const double* b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

__device__ inline void normalize3(double* v) {
  double magnitude = sqrt(dot3(v, v));
  if (magnitude == 0.0) { v[0] = 0.0; v[1] = 1.0; v[2] = 0.0; return; }
  double inverse = 1.0 / magnitude;
  for (int k = 0; k < 3; ++k) v[k] = v[k] * inverse;
}

// ---- three 0.187 Ray.intersectTriangle (backfaceCulling false) + three-mesh-bvh near/far ----

__device__ bool intersectTriangle(const double* o, const double* d, const float* tri, double nearT,
                                  double farT, double* hitDistance, double* point) {
  double ax0 = (double)tri[0], ay0 = (double)tri[1], az0 = (double)tri[2];
  double bx0 = (double)tri[3], by0 = (double)tri[4], bz0 = (double)tri[5];
  double cx0 = (double)tri[6], cy0 = (double)tri[7], cz0 = (double)tri[8];
  double aox = ax0 - o[0], aoy = ay0 - o[1], aoz = az0 - o[2];
  double box = bx0 - o[0], boy = by0 - o[1], boz = bz0 - o[2];
  double cox = cx0 - o[0], coy = cy0 - o[1], coz = cz0 - o[2];
  double dx = d[0], dy = d[1], dz = d[2];
  double adx = fabs(dx), ady = fabs(dy), adz = fabs(dz);
  double dkx, dky, dkz, akx, aky, akz, bkx, bky, bkz, ckx, cky, ckz;
  if (adx >= ady && adx >= adz) {
    dkz = dx; akz = aox; bkz = box; ckz = cox;
    if (dx >= 0) { dkx = dy; dky = dz; akx = aoy; aky = aoz; bkx = boy; bky = boz; ckx = coy; cky = coz; }
    else { dkx = dz; dky = dy; akx = aoz; aky = aoy; bkx = boz; bky = boy; ckx = coz; cky = coy; }
  } else if (ady >= adz) {
    dkz = dy; akz = aoy; bkz = boy; ckz = coy;
    if (dy >= 0) { dkx = dz; dky = dx; akx = aoz; aky = aox; bkx = boz; bky = box; ckx = coz; cky = cox; }
    else { dkx = dx; dky = dz; akx = aox; aky = aoz; bkx = box; bky = boz; ckx = cox; cky = coz; }
  } else {
    dkz = dz; akz = aoz; bkz = boz; ckz = coz;
    if (dz >= 0) { dkx = dx; dky = dy; akx = aox; aky = aoy; bkx = box; bky = boy; ckx = cox; cky = coy; }
    else { dkx = dy; dky = dx; akx = aoy; aky = aox; bkx = boy; bky = box; ckx = coy; cky = cox; }
  }
  if (dkz == 0.0) return false;
  // Float32 pre-test of the same edge functions. It rejects only when one edge function is
  // negative and another positive by more than 1e-5 of their term sizes. The float32 error is at
  // most about 15 roundings (6e-8 each) of those sizes, from the conversions, the shear and the
  // products, so the margin of about 170 roundings means the double test below would reject too.
  // Close calls, hits, NaN and margins small enough to be denormal fall through to it.
  {
    float fz = (float)dkz, fsx = (float)dkx / fz, fsy = (float)dky / fz;
    float pax = (float)akx, pay = (float)aky, paz = (float)akz;
    float pbx = (float)bkx, pby = (float)bky, pbz = (float)bkz;
    float pcx = (float)ckx, pcy = (float)cky, pcz = (float)ckz;
    float fax = pax - fsx * paz, fay = pay - fsy * paz;
    float fbx = pbx - fsx * pbz, fby = pby - fsy * pbz;
    float fcx = pcx - fsx * pcz, fcy = pcy - fsy * pcz;
    float max_ = fabsf(pax) + fabsf(fsx * paz), may_ = fabsf(pay) + fabsf(fsy * paz);
    float mbx_ = fabsf(pbx) + fabsf(fsx * pbz), mby_ = fabsf(pby) + fabsf(fsy * pbz);
    float mcx_ = fabsf(pcx) + fabsf(fsx * pcz), mcy_ = fabsf(pcy) + fabsf(fsy * pcz);
    float fu = fcx * fby - fcy * fbx, eu = 1e-5f * (mcx_ * mby_ + mcy_ * mbx_);
    float fv = fax * fcy - fay * fcx, ev = 1e-5f * (max_ * mcy_ + may_ * mcx_);
    float fw = fbx * fay - fby * fax, ew = 1e-5f * (mbx_ * may_ + mby_ * max_);
    bool negative = fu < -eu || fv < -ev || fw < -ew;
    bool positive = fu > eu || fv > ev || fw > ew;
    if (negative && positive && fminf(eu, fminf(ev, ew)) > 1e-30f) return false;
  }
  double sx = dkx / dkz, sy = dky / dkz, sz = 1.0 / dkz;
  double ax = akx - sx * akz, ay = aky - sy * akz;
  double bx = bkx - sx * bkz, by = bky - sy * bkz;
  double cx = ckx - sx * ckz, cy = cky - sy * ckz;
  double u = cx * by - cy * bx;
  double v = ax * cy - ay * cx;
  double w = bx * ay - by * ax;
  if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) return false;
  double det = u + v + w;
  if (det == 0.0) return false;
  double tScaled = sz * (u * akz + v * bkz + w * ckz);
  if (det > 0 ? tScaled < 0 : tScaled > 0) return false;
  double t = tScaled / det;
  double px = o[0] + d[0] * t, py = o[1] + d[1] * t, pz = o[2] + d[2] * t;
  double ex = o[0] - px, ey = o[1] - py, ez = o[2] - pz;
  double distance = sqrt(ex * ex + ey * ey + ez * ez);
  if (distance < nearT || distance > farT) return false;
  *hitDistance = distance;
  point[0] = px; point[1] = py; point[2] = pz;
  return true;
}

__device__ inline bool hitsTriangle(const double* o, const double* d, const float* tri, double nearT,
                                    double farT) {
  double distance, point[3];
  return intersectTriangle(o, d, tri, nearT, farT, &distance, point);
}

// Conservative slab test in float32, which Turing runs 32x faster than double. The box grows by
// 1e-4 x (1 + the largest coordinate in play), far above float rounding of the origin, the
// subtraction and the reciprocal, so it can only visit more nodes, never miss a triangle the exact
// double-precision triangle test would accept. Which nodes it visits never changes a result: any
// hit answers a shadow ray, and the nearest hit breaks ties by triangle index.
// The same test serves a triangle's own bounds: an accepted hit point lies inside the triangle,
// so inside its bounds, and the padding dwarfs the rounding of the double hit point. The entry
// receives the conservative entry distance, used only to visit the nearer child first.
__device__ bool hitsSlab(const float* boxLo, const float* boxHi, const double* o, const double* d,
                         double farT, float* entry) {
  // three-mesh-bvh's slab test ends in a NaN comparison for a NaN ray, so it never hits.
  if (d[0] != d[0] || d[1] != d[1] || d[2] != d[2] || o[0] != o[0] || o[1] != o[1] || o[2] != o[2])
    return false;
  float tmin = 0.0f, tmax = farT < 3.0e38 ? (float)farT * 1.0001f + 1e-4f : INFINITY;
  for (int axis = 0; axis < 3; ++axis) {
    float origin = (float)o[axis], direction = (float)d[axis];
    float lo = boxLo[axis], hi = boxHi[axis];
    float pad = 1e-4f * (1.0f + fmaxf(fabsf(origin), fmaxf(fabsf(lo), fabsf(hi))));
    lo -= pad; hi += pad;
    if (direction == 0.0f) {
      if (origin < lo || origin > hi) return false;
      continue;
    }
    float inverse = 1.0f / direction;
    float t0 = (lo - origin) * inverse, t1 = (hi - origin) * inverse;
    if (t0 > t1) { float s = t0; t0 = t1; t1 = s; }
    tmin = fmaxf(tmin, t0);
    tmax = fminf(tmax, t1);
    if (tmin > tmax) return false;
  }
  *entry = tmin;
  return true;
}
__device__ inline bool hitsBox(const Node& node, const double* o, const double* d, double farT,
                               float* entry) {
  return hitsSlab(node.lo, node.hi, o, d, farT, entry);
}
// Float32 bounds of one triangle; a miss here skips the double-precision test.
__device__ inline bool hitsTriangleBox(const float* tri, const double* o, const double* d,
                                       double farT) {
  float lo[3], hi[3], entry;
  for (int axis = 0; axis < 3; ++axis) {
    lo[axis] = fminf(tri[axis], fminf(tri[3 + axis], tri[6 + axis]));
    hi[axis] = fmaxf(tri[axis], fmaxf(tri[3 + axis], tri[6 + axis]));
  }
  return hitsSlab(lo, hi, o, d, farT, &entry);
}

__device__ bool occluded(const Node* nodes, const float* triangles, const double* o,
                         const double* d, double nearT, double farT) {
  int stack[kStackDepth];
  int top = 0;
  stack[top++] = 0;
  float entry;
  while (top > 0) {
    const Node& node = nodes[stack[--top]];
    if (!hitsBox(node, o, d, farT, &entry)) continue;
    if (node.count > 0) {
      for (int i = node.first; i < node.first + node.count; ++i) {
        const float* tri = triangles + 9 * (long long)i;
        if (hitsTriangleBox(tri, o, d, farT) && hitsTriangle(o, d, tri, nearT, farT)) return true;
      }
      continue;
    }
    stack[top++] = node.first;
    stack[top++] = node.first + 1;
  }
  return false;
}

// ---- lightmap-bake.ts closest(): nearest hit, equal distances to the lower triangle index ----

__device__ bool closestHit(const Node* nodes, const float* triangles, const int* order,
                           const double* o, const double* d, double* bestDistance, int* bestTri,
                           double* bestPoint) {
  int stack[kStackDepth];
  int top = 0;
  stack[top++] = 0;
  double best = INFINITY;
  int bestIndex = 0x7fffffff;
  bool found = false;
  float entry;
  while (top > 0) {
    const Node& node = nodes[stack[--top]];
    // A box past the best hit holds no nearer one; the padded slab keeps equal distances in.
    if (!hitsBox(node, o, d, best, &entry)) continue;
    if (node.count > 0) {
      for (int i = node.first; i < node.first + node.count; ++i) {
        const float* tri = triangles + 9 * (long long)i;
        double distance, point[3];
        if (!hitsTriangleBox(tri, o, d, best)) continue;
        if (!intersectTriangle(o, d, tri, 1e-6, INFINITY, &distance, point)) continue;
        int original = order[i];
        if (distance < best || (distance == best && original < bestIndex)) {
          best = distance; bestIndex = original; found = true;
          bestPoint[0] = point[0]; bestPoint[1] = point[1]; bestPoint[2] = point[2];
        }
      }
      continue;
    }
    // Nearer child on top of the stack: its hits shrink the best distance before the farther box is tested.
    // The visit order never changes the answer, only how many boxes the best distance prunes.
    float entryA, entryB;
    bool hitA = hitsBox(nodes[node.first], o, d, best, &entryA);
    bool hitB = hitsBox(nodes[node.first + 1], o, d, best, &entryB);
    if (hitA && hitB) {
      bool aFirst = entryA <= entryB;
      stack[top++] = aFirst ? node.first + 1 : node.first;
      stack[top++] = aFirst ? node.first : node.first + 1;
    } else if (hitA) {
      stack[top++] = node.first;
    } else if (hitB) {
      stack[top++] = node.first + 1;
    }
  }
  *bestDistance = best;
  *bestTri = bestIndex;
  return found;
}

// ---- lightmap-bake.ts: sampleLight() + shadeTexel() + the byte write in rasterize() ----

__device__ inline unsigned char toByte(double value) {
  if (value != value) return 0;  // NaN stores as 0 in a Uint8Array, as in JavaScript
  double clamped = value < 0.0 ? 0.0 : value;
  clamped = clamped > 1.0 ? 1.0 : clamped;
  double scaled = clamped * 255.0;
  double rounded = floor(scaled);
  if (scaled - rounded >= 0.5) rounded += 1.0;  // Math.round: ties go up
  return (unsigned char)rounded;
}

__device__ bool shade(const double* position, const double* normal, const Light* lights,
                      int lightCount, const Node* nodes, const float* triangles, double* color) {
  bool anyOccluded = false;
  color[0] = 0.0; color[1] = 0.0; color[2] = 0.0;
  double origin[3];
  for (int k = 0; k < 3; ++k) origin[k] = position[k] + normal[k] * 1e-5;
  for (int index = 0; index < lightCount; ++index) {
    const Light& light = lights[index];
    double direction[3];
    double maximum, strength;
    if (light.type == 0u) {
      for (int k = 0; k < 3; ++k) direction[k] = light.direction[k] * -1.0;
      maximum = INFINITY;
      strength = light.intensity;
    } else {
      double offset[3];
      for (int k = 0; k < 3; ++k) offset[k] = light.position[k] - position[k];
      double distance = sqrt(dot3(offset, offset));
      if (distance == 0.0 || (light.range == light.range && distance > light.range)) continue;
      strength = light.intensity / fmax(distance * distance, 1e-6);
      if (light.type == 2u) {
        double fromLight[3] = {offset[0], offset[1], offset[2]};
        normalize3(fromLight);
        for (int k = 0; k < 3; ++k) fromLight[k] = fromLight[k] * -1.0;
        double cosine = dot3(light.direction, fromLight);
        if (cosine <= light.cosOuter) continue;
        strength = strength * (light.cosInner == light.cosOuter
                                   ? 1.0
                                   : fmin(1.0, (cosine - light.cosOuter) /
                                                   (light.cosInner - light.cosOuter)));
      }
      double inverse = 1.0 / distance;
      for (int k = 0; k < 3; ++k) direction[k] = offset[k] * inverse;
      maximum = distance - 1e-5;
    }
    double cosine = dot3(normal, direction);
    // Math.max(0, NaN) is NaN: the CPU still casts the ray and the NaN then poisons the texel.
    double lambert = cosine != cosine ? cosine : fmax(0.0, cosine);
    if (lambert == 0.0) continue;
    if (occluded(nodes, triangles, origin, direction, 1e-6, maximum)) {
      anyOccluded = true;
      continue;
    }
    double amount = lambert * strength;
    for (int k = 0; k < 3; ++k) color[k] = color[k] + light.color[k] * amount;
  }
  return anyOccluded;
}

// ---- kernels: count covered texels, emit writes in CPU order, resolve last writer, shade ----

__global__ void countWrites(const Tri* tris, int count, int width, int height,
                            unsigned long long* writes) {
  int index = blockIdx.x * blockDim.x + threadIdx.x;
  if (index >= count) return;
  double x[3], y[3], w[3];
  imageUv(tris[index], width, height, x, y);
  Box box = texelBox(x, y, width, height);
  unsigned long long total = 0;
  for (int py = box.minY; py <= box.maxY; ++py)
    for (int px = box.minX; px <= box.maxX; ++px)
      if (barycentric(px + 0.5, py + 0.5, x, y, w)) ++total;
  writes[index] = total;
}

__global__ void emitWrites(const Tri* tris, int count, int width, int height,
                           const unsigned long long* offsets, int2* records, int* owner) {
  int index = blockIdx.x * blockDim.x + threadIdx.x;
  if (index >= count) return;
  double x[3], y[3], w[3];
  imageUv(tris[index], width, height, x, y);
  Box box = texelBox(x, y, width, height);
  unsigned long long slot = offsets[index];
  for (int py = box.minY; py <= box.maxY; ++py)
    for (int px = box.minX; px <= box.maxX; ++px)
      if (barycentric(px + 0.5, py + 0.5, x, y, w)) {
        int pixel = py * width + px;
        records[slot] = make_int2(index, pixel);
        // Triangles write in index order and each triangle in row order, so the highest write
        // index on a texel is the CPU's last write: the one that survives.
        atomicMax(owner + pixel, (int)slot);
        ++slot;
      }
}

__global__ void shadeWrites(const Tri* tris, const int2* records, long long first,
                            long long count, int width, int height, const Light* lights,
                            int lightCount, const Node* nodes, const float* triangles,
                            const int* owner, uchar4* pixels, unsigned char* valid,
                            unsigned long long* occludedTexels) {
  long long local = (long long)blockIdx.x * blockDim.x + threadIdx.x;
  if (local >= count) return;
  long long slot = first + local;
  int2 record = records[slot];
  const Tri& tri = tris[record.x];
  int px = record.y % width, py = record.y / width;
  double x[3], y[3], w[3];
  imageUv(tri, width, height, x, y);
  if (!barycentric(px + 0.5, py + 0.5, x, y, w)) return;
  double position[3], normal[3], color[3];
  interpolate(tri.p, w, position);
  interpolate(tri.n, w, normal);
  normalize3(normal);
  bool shadowed = shade(position, normal, lights, lightCount, nodes, triangles, color);
  if (shadowed) atomicAdd(occludedTexels, 1ull);
  if (owner[record.y] != (int)slot) return;
  pixels[record.y] = make_uchar4(toByte(color[0]), toByte(color[1]), toByte(color[2]), 255);
  valid[record.y] = 1;
}

// After shading, swap each texel's winning write slot for that write's triangle index (-1: none),
// so the host can re-shade a sample of texels on the CPU and compare.
__global__ void ownerTriangles(const int2* records, long long texels, int* owner) {
  long long pixel = (long long)blockIdx.x * blockDim.x + threadIdx.x;
  if (pixel >= texels) return;
  int slot = owner[pixel];
  owner[pixel] = slot < 0 ? -1 : records[slot].x;
}

// ---- lightmap-bake.ts: pcg(), uniform(), cosineDirection(), surfaceWeights(), shadeIndirect() ----

__device__ inline uint32_t pcg(uint32_t value) {
  uint32_t state = value * 747796405u + 2891336453u;
  uint32_t word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

__device__ inline double uniform(uint32_t& state) {
  state = pcg(state);
  return (double)(state >> 8) * (1.0 / 16777216.0);
}

__device__ void cosineDirection(const double* n, uint32_t& state, double* out) {
  double x = 0.0, y = 0.0;
  for (int attempt = 0; attempt < 64; ++attempt) {
    double u = 2.0 * uniform(state) - 1.0;
    double v = 2.0 * uniform(state) - 1.0;
    if (u * u + v * v < 1.0) { x = u; y = v; break; }
  }
  double z = sqrt(1.0 - (x * x + y * y));
  double sign = n[2] >= 0.0 ? 1.0 : -1.0;
  double a = -1.0 / (sign + n[2]);
  double b = n[0] * n[1] * a;
  double t0 = 1.0 + sign * n[0] * n[0] * a, t1 = sign * b, t2 = -sign * n[0];
  double b0 = b, b1 = sign + n[1] * n[1] * a, b2 = -n[1];
  out[0] = t0 * x + b0 * y + n[0] * z;
  out[1] = t1 * x + b1 * y + n[1] * z;
  out[2] = t2 * x + b2 * y + n[2] * z;
}

__device__ void surfaceWeights(const double* point, const double* p, double* w) {
  double e0[3], e1[3], q[3];
  for (int k = 0; k < 3; ++k) {
    e0[k] = p[3 + k] - p[k];
    e1[k] = p[6 + k] - p[k];
    q[k] = point[k] - p[k];
  }
  double d00 = dot3(e0, e0), d01 = dot3(e0, e1), d11 = dot3(e1, e1);
  double d20 = dot3(q, e0), d21 = dot3(q, e1);
  double denominator = d00 * d11 - d01 * d01;
  if (denominator == 0.0) { w[0] = 1.0 / 3.0; w[1] = 1.0 / 3.0; w[2] = 1.0 / 3.0; return; }
  double second = (d11 * d20 - d01 * d21) / denominator;
  double third = (d00 * d21 - d01 * d20) / denominator;
  w[0] = 1.0 - second - third; w[1] = second; w[2] = third;
}

__device__ void shadeIndirect(uint32_t pixel, const double* position, const double* normal,
                              const Indirect& settings, const Tri* tris,
                              const Light* lights, int lightCount, const Node* nodes,
                              const float* triangles, const int* order, double* out) {
  int bounces = (int)settings.bounces, samples = (int)settings.samples;
  int rays = bounces > 0 ? bounces : (settings.occlusion != 0u ? 1 : 0);
  uint32_t seed = pcg(pixel);
  double sum[3] = {0.0, 0.0, 0.0};
  long long occludedRays = 0;
  for (int sample = 0; sample < samples; ++sample) {
    uint32_t state = pcg(seed + (uint32_t)sample * 0x9e3779b9u);
    double throughput[3] = {1.0, 1.0, 1.0};
    double at[3] = {position[0], position[1], position[2]};
    double facing[3] = {normal[0], normal[1], normal[2]};
    for (int bounce = 0; bounce < rays; ++bounce) {
      double direction[3], origin[3], point[3], distance;
      int hitTri;
      cosineDirection(facing, state, direction);
      for (int k = 0; k < 3; ++k) origin[k] = at[k] + facing[k] * 1e-5;
      if (!closestHit(nodes, triangles, order, origin, direction, &distance, &hitTri, point)) break;
      if (bounce == 0 && settings.occlusion != 0u && distance < settings.maxDistance) ++occludedRays;
      if (bounce >= bounces) break;
      const Tri& tri = tris[hitTri];
      double w[3], hitNormal[3], light[3];
      surfaceWeights(point, tri.p, w);
      interpolate(tri.n, w, hitNormal);
      normalize3(hitNormal);
      if (dot3(hitNormal, direction) > 0.0)
        for (int k = 0; k < 3; ++k) hitNormal[k] = hitNormal[k] * -1.0;
      for (int k = 0; k < 3; ++k) throughput[k] = throughput[k] * tri.albedo[k];
      if (throughput[0] == 0.0 && throughput[1] == 0.0 && throughput[2] == 0.0) break;
      shade(point, hitNormal, lights, lightCount, nodes, triangles, light);
      for (int k = 0; k < 3; ++k) sum[k] = sum[k] + throughput[k] * light[k];
      for (int k = 0; k < 3; ++k) { at[k] = point[k]; facing[k] = hitNormal[k]; }
    }
  }
  for (int k = 0; k < 3; ++k) out[k] = sum[k] / (double)samples;
  out[3] = settings.occlusion == 0u
               ? 0.0
               : fmin(1.0, (double)occludedRays / ((double)samples * settings.fullyOccluded));
}

// Raw bounce light and occlusion of each surviving texel; owner holds triangle indices. The host
// filters and adds them to the direct bytes, as it does for the CPU bake.
__global__ void gatherTexels(const Tri* tris, long long first, long long count, int width,
                             int height, const Light* lights, int lightCount, const Node* nodes,
                             const float* triangles, const int* order, const int* owner,
                             Indirect settings, float4* indirect) {
  long long local = (long long)blockIdx.x * blockDim.x + threadIdx.x;
  if (local >= count) return;
  long long pixel = first + local;
  int index = owner[pixel];
  if (index < 0) return;
  const Tri& tri = tris[index];
  int px = (int)(pixel % width), py = (int)(pixel / width);
  double x[3], y[3], w[3];
  imageUv(tri, width, height, x, y);
  if (!barycentric(px + 0.5, py + 0.5, x, y, w)) return;
  double position[3], normal[3], raw[4];
  interpolate(tri.p, w, position);
  interpolate(tri.n, w, normal);
  normalize3(normal);
  shadeIndirect((uint32_t)pixel, position, normal, settings, tris, lights, lightCount, nodes,
                triangles, order, raw);
  indirect[pixel] = make_float4((float)raw[0], (float)raw[1], (float)raw[2], (float)raw[3]);
}

// ---- host BVH over the float32 triangle positions the CPU BVH also tests against ----

struct Build { std::vector<Node> nodes; std::vector<int> order; };

void grow(Node& node, const float* tri) {
  for (int v = 0; v < 3; ++v)
    for (int k = 0; k < 3; ++k) {
      node.lo[k] = std::min(node.lo[k], tri[3 * v + k]);
      node.hi[k] = std::max(node.hi[k], tri[3 * v + k]);
    }
}

// Fills nodes[slot]; an inner node's two children sit side by side, so it stores only the first.
void buildNode(Build& build, const std::vector<float>& tris, const std::vector<float>& centers,
               size_t slot, int begin, int end) {
  Node node{{INFINITY, INFINITY, INFINITY}, {-INFINITY, -INFINITY, -INFINITY}, 0, 0};
  float clo[3] = {INFINITY, INFINITY, INFINITY}, chi[3] = {-INFINITY, -INFINITY, -INFINITY};
  for (int i = begin; i < end; ++i) {
    int tri = build.order[i];
    grow(node, &tris[9 * (size_t)tri]);
    for (int k = 0; k < 3; ++k) {
      clo[k] = std::min(clo[k], centers[3 * (size_t)tri + k]);
      chi[k] = std::max(chi[k], centers[3 * (size_t)tri + k]);
    }
  }
  int axis = 0;
  for (int k = 1; k < 3; ++k) if (chi[k] - clo[k] > chi[axis] - clo[axis]) axis = k;
  if (end - begin <= kLeafSize || !(chi[axis] > clo[axis])) {
    node.first = begin;
    node.count = end - begin;
    build.nodes[slot] = node;
    return;
  }
  int middle = (begin + end) / 2;
  std::nth_element(build.order.begin() + begin, build.order.begin() + middle,
                   build.order.begin() + end, [&](int left, int right) {
                     return centers[3 * (size_t)left + axis] < centers[3 * (size_t)right + axis];
                   });
  size_t left = build.nodes.size();
  build.nodes.resize(left + 2);
  node.first = (int32_t)left;
  node.count = 0;
  build.nodes[slot] = node;
  buildNode(build, tris, centers, left, begin, middle);
  buildNode(build, tris, centers, left + 1, middle, end);
}

template <typename T> T* upload(const T* host, size_t count, uint64_t& deviceBytes) {
  T* device = nullptr;
  size_t bytes = std::max<size_t>(1, count) * sizeof(T);
  check(cudaMalloc(&device, bytes), "cudaMalloc");
  deviceBytes += bytes;
  if (count != 0) check(cudaMemcpy(device, host, count * sizeof(T), cudaMemcpyHostToDevice), "upload");
  return device;
}

}  // namespace

int main() {
  uint32_t header[6];
  Indirect settings{};
  readExact(header, sizeof header);
  if (header[0] != kInputMagic || header[1] != kVersion) fail(2, "FAILED", "unknown request header");
  readExact(&settings, sizeof settings);
  uint32_t width = header[2], height = header[3], triCount = header[4], lightCount = header[5];
  if (settings.samples == 0 || settings.samples > kMaxSamples || settings.bounces > kMaxBounces ||
      settings.occlusion > 1u ||
      (settings.occlusion == 1u &&
       !(settings.maxDistance > 0.0 && settings.maxDistance < INFINITY &&
         settings.directFraction >= 0.0 && settings.directFraction <= 1.0 &&
         settings.indirectFraction >= 0.0 && settings.indirectFraction <= 1.0 &&
         settings.fullyOccluded > 0.0 && settings.fullyOccluded <= 1.0)))
    fail(2, "FAILED", "bounce or occlusion settings are out of range");
  if (width == 0 || height == 0 || width > kMaxEdge || height > kMaxEdge ||
      (uint64_t)width * height > kMaxTexels)
    fail(2, "FAILED", "atlas size is outside 1..32768 per edge or 2^28 texels");
  if (triCount == 0 || triCount > kMaxTriangles) fail(2, "FAILED", "triangle count is outside 1..2^26");
  if (lightCount == 0 || lightCount > kMaxLights) fail(2, "FAILED", "light count is outside 1..4096");
  std::vector<Tri> tris;
  std::vector<Light> lights;
  try {
    tris.resize(triCount);
    lights.resize(lightCount);
  } catch (const std::bad_alloc&) {
    fail(4, "OUT_OF_MEMORY", "host memory for the request");
  }
  readExact(tris.data(), tris.size() * sizeof(Tri));
  readExact(lights.data(), lights.size() * sizeof(Light));
  if (std::fgetc(stdin) != EOF) fail(2, "FAILED", "the request has trailing bytes");
  for (const Light& light : lights)
    if (light.type > 2u) fail(2, "FAILED", "unknown light type");

  int deviceCount = 0;
  check(cudaGetDeviceCount(&deviceCount), "cudaGetDeviceCount");
  if (deviceCount < 1) fail(5, "UNAVAILABLE", "no CUDA device is present");
  cudaDeviceProp properties{};
  check(cudaGetDeviceProperties(&properties, 0), "cudaGetDeviceProperties");
  auto started = std::chrono::steady_clock::now();

  // The CPU BVH is built from Float32Array positions; test against the same rounded values.
  std::vector<float> positions(9 * (size_t)triCount), centers(3 * (size_t)triCount);
  for (size_t t = 0; t < triCount; ++t)
    for (int k = 0; k < 9; ++k) positions[9 * t + k] = (float)tris[t].p[k];
  for (size_t t = 0; t < triCount; ++t)
    for (int k = 0; k < 3; ++k)
      centers[3 * t + k] = (positions[9 * t + k] + positions[9 * t + 3 + k] + positions[9 * t + 6 + k]) / 3.0f;
  Build build;
  build.order.resize(triCount);
  for (uint32_t t = 0; t < triCount; ++t) build.order[t] = (int)t;
  build.nodes.reserve(2 * (size_t)triCount);
  build.nodes.resize(1);
  buildNode(build, positions, centers, 0, 0, (int)triCount);
  std::vector<float> ordered(9 * (size_t)triCount);
  for (size_t i = 0; i < triCount; ++i)
    std::memcpy(&ordered[9 * i], &positions[9 * (size_t)build.order[i]], 9 * sizeof(float));
  // Reject a tree deeper than the traversal stack instead of overflowing it on the device.
  {
    std::vector<std::pair<int, int>> pending{{0, 1}};
    while (!pending.empty()) {
      auto [index, depth] = pending.back();
      pending.pop_back();
      if (depth >= kStackDepth / 2) fail(2, "FAILED", "the BVH is deeper than the traversal stack");
      const Node& node = build.nodes[index];
      if (node.count == 0) {
        pending.push_back({node.first, depth + 1});
        pending.push_back({node.first + 1, depth + 1});
      }
    }
  }

  uint64_t texels = (uint64_t)width * height;
  uint64_t deviceBytes = 0;
  Tri* dTris = upload(tris.data(), tris.size(), deviceBytes);
  Light* dLights = upload(lights.data(), lights.size(), deviceBytes);
  Node* dNodes = upload(build.nodes.data(), build.nodes.size(), deviceBytes);
  float* dTriangles = upload(ordered.data(), ordered.size(), deviceBytes);
  int* dOrder = upload(build.order.data(), build.order.size(), deviceBytes);
  unsigned long long* dWrites = nullptr;
  check(cudaMalloc(&dWrites, (size_t)triCount * 8), "cudaMalloc writes");
  deviceBytes += (uint64_t)triCount * 8;

  const int threads = 128;
  int triBlocks = (int)((triCount + threads - 1) / threads);
  countWrites<<<triBlocks, threads>>>(dTris, (int)triCount, (int)width, (int)height, dWrites);
  check(cudaGetLastError(), "countWrites");
  std::vector<unsigned long long> offsets(triCount);
  check(cudaMemcpy(offsets.data(), dWrites, (size_t)triCount * 8, cudaMemcpyDeviceToHost), "counts");
  unsigned long long totalWrites = 0;
  for (auto& value : offsets) { unsigned long long count = value; value = totalWrites; totalWrites += count; }
  if (totalWrites >= (1ull << 31)) fail(2, "FAILED", "the atlas needs more than 2^31 texel writes");
  bool gathers = settings.bounces > 0u || settings.occlusion != 0u;
  uint64_t needed = totalWrites * sizeof(int2) + texels * (4 + 4 + 1 + (gathers ? 16 : 0)) + 8;
  size_t freeBytes = 0, totalBytes = 0;  // read after the scene uploads, so they are not counted twice
  check(cudaMemGetInfo(&freeBytes, &totalBytes), "cudaMemGetInfo");
  if (needed + (64ull << 20) > freeBytes) {
    char detail[256];
    std::snprintf(detail, sizeof detail, "the bake needs %llu MiB and the device has %llu MiB free",
                  (unsigned long long)(needed >> 20), (unsigned long long)(freeBytes >> 20));
    fail(4, "OUT_OF_MEMORY", detail);
  }
  check(cudaMemcpy(dWrites, offsets.data(), (size_t)triCount * 8, cudaMemcpyHostToDevice), "offsets");
  int2* dRecords = nullptr;
  int* dOwner = nullptr;
  uchar4* dPixels = nullptr;
  unsigned char* dValid = nullptr;
  unsigned long long* dOccluded = nullptr;
  float4* dIndirect = nullptr;
  if (gathers) {
    check(cudaMalloc(&dIndirect, texels * 16), "cudaMalloc indirect");
    check(cudaMemset(dIndirect, 0, texels * 16), "memset indirect");
  }
  check(cudaMalloc(&dRecords, std::max<size_t>(1, totalWrites) * sizeof(int2)), "cudaMalloc records");
  check(cudaMalloc(&dOwner, texels * 4), "cudaMalloc owner");
  check(cudaMalloc(&dPixels, texels * 4), "cudaMalloc pixels");
  check(cudaMalloc(&dValid, texels), "cudaMalloc valid");
  check(cudaMalloc(&dOccluded, 8), "cudaMalloc occluded");
  deviceBytes += needed;
  check(cudaMemset(dOwner, 0xff, texels * 4), "memset owner");  // -1: no write yet
  check(cudaMemset(dPixels, 0, texels * 4), "memset pixels");
  check(cudaMemset(dValid, 0, texels), "memset valid");
  check(cudaMemset(dOccluded, 0, 8), "memset occluded");
  emitWrites<<<triBlocks, threads>>>(dTris, (int)triCount, (int)width, (int)height, dWrites,
                                     dRecords, dOwner);
  check(cudaGetLastError(), "emitWrites");
  // Bounded launches keep each kernel well under a display watchdog.
  for (long long first = 0; first < (long long)totalWrites; first += kChunk) {
    long long count = std::min<long long>(kChunk, (long long)totalWrites - first);
    shadeWrites<<<(unsigned)((count + threads - 1) / threads), threads>>>(
        dTris, dRecords, first, count, (int)width, (int)height, dLights, (int)lightCount, dNodes,
        dTriangles, dOwner, dPixels, dValid, dOccluded);
    check(cudaGetLastError(), "shadeWrites");
    check(cudaDeviceSynchronize(), "shadeWrites");
  }
  ownerTriangles<<<(unsigned)((texels + threads - 1) / threads), threads>>>(dRecords, (long long)texels,
                                                                         dOwner);
  check(cudaGetLastError(), "ownerTriangles");
  if (gathers) {
    // Each texel traces samples x rays paths; bound each launch's work, as for the direct pass.
    // Each path vertex casts one nearest-hit ray plus one shadow ray per light.
    long long perTexel = (long long)settings.samples * std::max<uint32_t>(1u, settings.bounces) *
                         (1ll + (long long)lightCount);
    long long chunk = std::max<long long>(256, std::min<long long>(kChunk, (1ll << 26) / perTexel));
    for (long long first = 0; first < (long long)texels; first += chunk) {
      long long count = std::min<long long>(chunk, (long long)texels - first);
      gatherTexels<<<(unsigned)((count + threads - 1) / threads), threads>>>(
          dTris, first, count, (int)width, (int)height, dLights, (int)lightCount, dNodes,
          dTriangles, dOrder, dOwner, settings, dIndirect);
      check(cudaGetLastError(), "gatherTexels");
      check(cudaDeviceSynchronize(), "gatherTexels");
    }
  }
  std::vector<unsigned char> pixels(texels * 4), valid(texels);
  std::vector<int32_t> ownerTri(texels);
  std::vector<float> indirect(gathers ? texels * 4 : 0);
  if (gathers)
    check(cudaMemcpy(indirect.data(), dIndirect, texels * 16, cudaMemcpyDeviceToHost), "indirect");
  unsigned long long occludedTexels = 0;
  check(cudaMemcpy(pixels.data(), dPixels, texels * 4, cudaMemcpyDeviceToHost), "pixels");
  check(cudaMemcpy(valid.data(), dValid, texels, cudaMemcpyDeviceToHost), "valid");
  check(cudaMemcpy(ownerTri.data(), dOwner, texels * 4, cudaMemcpyDeviceToHost), "owners");
  check(cudaMemcpy(&occludedTexels, dOccluded, 8, cudaMemcpyDeviceToHost), "occluded");
  double kernelMs =
      std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
  for (void* pointer : {(void*)dTris, (void*)dLights, (void*)dNodes, (void*)dTriangles, (void*)dOrder, (void*)dIndirect,
                        (void*)dWrites, (void*)dRecords, (void*)dOwner, (void*)dPixels,
                        (void*)dValid, (void*)dOccluded})
    cudaFree(pointer);

  unsigned char out[4 + 4 + 8 + 8 + 8 + 256] = {};
  uint64_t occluded64 = occludedTexels;
  std::memcpy(out, &kOutputMagic, 4);
  std::memcpy(out + 4, &kVersion, 4);
  std::memcpy(out + 8, &occluded64, 8);
  std::memcpy(out + 16, &kernelMs, 8);
  std::memcpy(out + 24, &deviceBytes, 8);
  std::strncpy(reinterpret_cast<char*>(out + 32), properties.name, 255);
  if (std::fwrite(out, 1, sizeof out, stdout) != sizeof out ||
      std::fwrite(pixels.data(), 1, pixels.size(), stdout) != pixels.size() ||
      std::fwrite(valid.data(), 1, valid.size(), stdout) != valid.size() ||
      std::fwrite(ownerTri.data(), 4, ownerTri.size(), stdout) != ownerTri.size() ||
      std::fwrite(indirect.data(), 4, indirect.size(), stdout) != indirect.size() ||
      std::fflush(stdout) != 0)
    fail(3, "FAILED", "could not write the response");
  return 0;
}
`;
