#include "tn_cloth_bv.h"

#include <algorithm>
#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string_view>

using namespace tn::cloth;

namespace {
template <typename T> T read() {
  T value{};
  if (!(std::cin >> value))
    throw std::invalid_argument("Incomplete cloth audit input");
  return value;
}

std::size_t count() {
  const auto value = read<std::size_t>();
  if (value == 0 || value > 1'000'000)
    throw std::invalid_argument("Invalid cloth audit row count");
  return value;
}

std::vector<Point> points(std::size_t size) {
  std::vector<Point> result(size);
  for (Point &p : result)
    p = {read<float>(), read<float>(), read<float>()};
  return result;
}

std::vector<Face> faces(std::size_t size) {
  std::vector<Face> result(size);
  for (Face &f : result)
    f = {read<std::size_t>(), read<std::size_t>(), read<std::size_t>()};
  return result;
}

void print(Point p) { std::cout << ' ' << p.x << ' ' << p.y << ' ' << p.z; }
} // namespace

int main(int argc, char **argv) {
  try {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    const std::string_view mode = argc > 1 ? argv[1] : "auto";
    const bool detail = argc == 3 && std::string_view(argv[2]) == "--detail";
    if ((argc > 2 && !detail) ||
        (mode != "auto" && mode != "cpu" && mode != "cuda")) {
      throw std::invalid_argument(
          "Usage: tn_cloth_bake [auto|cpu|cuda] [--detail]");
    }
    const auto backend = mode == "cuda"  ? Backend::cuda
                         : mode == "cpu" ? Backend::cpu
                                         : Backend::automatic;
    const auto body_points = count(), body_faces = count(),
               cloth_points = count(), cloth_faces = count();
    const auto body = points(body_points);
    const Tree tree(body, faces(body_faces));
    const auto cloth = points(cloth_points);
    const auto cloth_triangles = faces(cloth_faces);
    if (std::cin >> std::ws &&
        std::cin.peek() != std::char_traits<char>::eof()) {
      throw std::invalid_argument("Unexpected cloth audit input");
    }
    const auto closest = tree.bv_closest(cloth, backend);
    const auto hits = tree.bv_hits(cloth, cloth_triangles, backend);
    float gap = std::numeric_limits<float>::infinity();
    for (const auto &hit : closest)
      gap = std::min(gap, hit.gap);
    std::cout << std::setprecision(std::numeric_limits<float>::max_digits10);
    std::cout << gap << ' ' << std::count(hits.begin(), hits.end(), 1) << '\n';
    if (detail) {
      for (const auto &hit : closest) {
        std::cout << hit.gap;
        print(hit.point);
        print(hit.normal);
        std::cout << '\n';
      }
      for (unsigned char hit : hits)
        std::cout << int(hit) << '\n';
    }
  } catch (const std::exception &error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
