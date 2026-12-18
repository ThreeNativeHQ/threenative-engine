#include "tn_cloth_bv_query.h"

#include <algorithm>
#include <stdexcept>
#include <thread>

namespace tn::cloth {
#ifdef TN_ENABLE_CLOTH_BAKE_CUDA
bool cuda_available();
void cuda_query(View, std::size_t, const Point *, Closest *);
void cuda_query(View, std::size_t, const Triangle *, unsigned char *);
#endif

namespace {
void validate(const std::vector<Point> &points) {
  for (const Point p : points) {
    // Metre-space bound keeps all products in the shared FP32 query finite.
    if (!(std::abs(p.x) <= 10000 && std::abs(p.y) <= 10000 &&
          std::abs(p.z) <= 10000)) {
      throw std::invalid_argument("Invalid cloth BVH position");
    }
  }
}

Triangle triangle(const std::vector<Point> &points, const Face &face) {
  return {points.at(face[0]), points.at(face[1]), points.at(face[2])};
}

template <typename Input, typename Output, typename Query>
std::vector<Output> batch(View view, const std::vector<Input> &input,
                          Backend backend, Query query) {
  std::vector<Output> output(input.size());
  if (input.empty())
    return output;
#ifdef TN_ENABLE_CLOTH_BAKE_CUDA
  if (backend != Backend::cpu && cuda_available()) {
    cuda_query(view, input.size(), input.data(), output.data());
    return output;
  }
#endif
  if (backend == Backend::cuda)
    throw std::runtime_error("CUDA cloth BVH device unavailable");

  const std::size_t count = input.size();
  const std::size_t workers =
      std::min({(count + 255) / 256, std::size_t(6),
                std::max<std::size_t>(1, std::thread::hardware_concurrency())});
  const auto range = [&](std::size_t worker) {
    for (std::size_t i = worker * count / workers;
         i < (worker + 1) * count / workers; ++i) {
      output[i] = (view.*query)(input[i]);
    }
  };
  std::vector<std::thread> threads;
  threads.reserve(workers - 1);
  try {
    for (std::size_t worker = 1; worker < workers; ++worker)
      threads.emplace_back(range, worker);
  } catch (...) {
    for (auto &thread : threads)
      thread.join();
    throw;
  }
  range(0);
  for (auto &thread : threads)
    thread.join();
  return output;
}
} // namespace

Tree::Tree(const std::vector<Point> &points, const std::vector<Face> &faces) {
  validate(points);
  triangles_.reserve(faces.size());
  for (const Face &face : faces) {
    const Triangle t = triangle(points, face);
    const Point normal = perpendicular(t);
    if (dot(normal, normal) >= 1e-25f)
      triangles_.push_back(t);
  }
  if (triangles_.empty())
    throw std::invalid_argument("Empty body surface in cloth BVH");
  split(0, triangles_.size());
}

void Tree::split(std::size_t begin, std::size_t end) {
  Point lo = lower(triangles_[begin]), hi = upper(triangles_[begin]);
  for (std::size_t i = begin + 1; i < end; ++i) {
    lo = low(lo, lower(triangles_[i]));
    hi = high(hi, upper(triangles_[i]));
  }
  const auto node = nodes_.size();
  nodes_.push_back({lo, hi, begin, end, node + 1});
  if (end - begin <= 6)
    return;

  const Point size = hi - lo;
  const auto coordinate = [size](Point p) {
    if (size.x >= size.y && size.x >= size.z)
      return p.x;
    return size.y >= size.z ? p.y : p.z;
  };
  const auto mid = begin + (end - begin) / 2;
  std::nth_element(triangles_.begin() + begin, triangles_.begin() + mid,
                   triangles_.begin() + end, [&](Triangle a, Triangle b) {
                     return coordinate(a.a + a.b + a.c) <
                            coordinate(b.a + b.b + b.c);
                   });
  split(begin, mid);
  split(mid, end);
  nodes_[node] = {lo, hi, 0, 0, nodes_.size()};
}

std::vector<Closest> Tree::bv_closest(const std::vector<Point> &points,
                                      Backend backend) const {
  validate(points);
  return batch<Point, Closest>(
      {nodes_.data(), triangles_.data(), nodes_.size(), triangles_.size()},
      points, backend, &View::closest);
}

std::vector<unsigned char> Tree::bv_hits(const std::vector<Point> &points,
                                         const std::vector<Face> &faces,
                                         Backend backend) const {
  validate(points);
  std::vector<Triangle> query;
  query.reserve(faces.size());
  for (const Face &face : faces)
    query.push_back(triangle(points, face));
  return batch<Triangle, unsigned char>(
      {nodes_.data(), triangles_.data(), nodes_.size(), triangles_.size()},
      query, backend, &View::hits);
}
} // namespace tn::cloth
