#pragma once

#include <array>
#include <cstddef>
#include <vector>

namespace tn::cloth {
struct Point {
  float x, y, z;
};
using Face = std::array<std::size_t, 3>;

struct Closest {
  float gap;
  Point point, normal;
};

enum class Backend { automatic, cpu, cuda };

struct Triangle {
  Point a, b, c;
};
struct Node {
  Point lo, hi;
  std::size_t begin, end, escape;
};

// Immutable, metre-space BVH over a closed, outward-wound body surface.
class Tree {
public:
  Tree(const std::vector<Point> &points, const std::vector<Face> &faces);

  // An unbounded closest-surface query. Throws on invalid input.
  std::vector<Closest> bv_closest(const std::vector<Point> &points,
                                  Backend backend = Backend::automatic) const;

  // One byte per garment face: 1 if the face crosses any body triangle.
  std::vector<unsigned char>
  bv_hits(const std::vector<Point> &points, const std::vector<Face> &faces,
          Backend backend = Backend::automatic) const;

private:
  std::vector<Triangle> triangles_;
  std::vector<Node> nodes_;
  void split(std::size_t begin, std::size_t end);
};
} // namespace tn::cloth
