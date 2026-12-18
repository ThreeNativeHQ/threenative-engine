#pragma once

#include "tn_cloth_bv.h"
#include <cmath>

#ifdef __CUDACC__
#define TN_CLOTH_HD __host__ __device__
#else
#define TN_CLOTH_HD
#endif

namespace tn::cloth {
TN_CLOTH_HD inline Point operator+(Point a, Point b) {
  return {a.x + b.x, a.y + b.y, a.z + b.z};
}
TN_CLOTH_HD inline Point operator-(Point a, Point b) {
  return {a.x - b.x, a.y - b.y, a.z - b.z};
}
TN_CLOTH_HD inline Point operator*(Point a, float k) {
  return {a.x * k, a.y * k, a.z * k};
}
TN_CLOTH_HD inline float dot(Point a, Point b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
TN_CLOTH_HD inline Point cross(Point a, Point b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
TN_CLOTH_HD inline Point low(Point a, Point b) {
  return {fminf(a.x, b.x), fminf(a.y, b.y), fminf(a.z, b.z)};
}
TN_CLOTH_HD inline Point high(Point a, Point b) {
  return {fmaxf(a.x, b.x), fmaxf(a.y, b.y), fmaxf(a.z, b.z)};
}
TN_CLOTH_HD inline Point lower(Triangle t) { return low(t.a, low(t.b, t.c)); }
TN_CLOTH_HD inline Point upper(Triangle t) { return high(t.a, high(t.b, t.c)); }
TN_CLOTH_HD inline Point perpendicular(Triangle t) {
  return cross(t.b - t.a, t.c - t.a);
}

TN_CLOTH_HD inline Point on_segment(Point p, Point a, Point b) {
  const Point edge = b - a;
  const float t = fminf(1, fmaxf(0, dot(p - a, edge) / dot(edge, edge)));
  return a + edge * t;
}

TN_CLOTH_HD inline Point nearest(Point p, Triangle t) {
  const Point ab = t.b - t.a, ac = t.c - t.a;
  const Point normal = cross(ab, ac);
  const Point w = p - t.a;
  // Cross-product barycentrics avoid subtracting nearly equal squared edge
  // products for long, narrow triangles at a garment seam.
  const float area = dot(normal, normal);
  const float u = dot(cross(w, ac), normal) / area;
  const float v = dot(cross(ab, w), normal) / area;
  if (u >= 0 && v >= 0 && u + v <= 1)
    return t.a + ab * u + ac * v;
  const Point a = on_segment(p, t.a, t.b);
  const Point b = on_segment(p, t.b, t.c);
  const Point c = on_segment(p, t.c, t.a);
  const float da = dot(p - a, p - a), db = dot(p - b, p - b),
              dc = dot(p - c, p - c);
  if (da <= db && da <= dc)
    return a;
  return db <= dc ? b : c;
}

TN_CLOTH_HD inline bool pierces(Point start, Point end, Triangle t) {
  const Point d = end - start, e1 = t.b - t.a, e2 = t.c - t.a;
  const Point h = cross(d, e2);
  const float det = dot(e1, h);
  const Point normal = cross(e1, e2);
  const float scale = sqrtf(dot(d, d) * dot(normal, normal));
  if (fabsf(det) <= 1e-7f * scale)
    return false;
  const Point s = start - t.a, q = cross(s, e1);
  const float u = dot(s, h) / det, v = dot(d, q) / det, f = dot(e2, q) / det;
  return u >= 0 && v >= 0 && u + v <= 1 && f >= 0 && f <= 1;
}

TN_CLOTH_HD inline bool overlaps(Point a, Point b, Point c, Point d) {
  return a.x <= d.x && b.x >= c.x && a.y <= d.y && b.y >= c.y && a.z <= d.z &&
         b.z >= c.z;
}

struct View {
  const Node *nodes;
  const Triangle *triangles;
  std::size_t size, triangle_count;

  TN_CLOTH_HD bool odd_crossings(Point origin, Point ray) const {
    const Point inverse{1.0f / ray.x, 1.0f / ray.y, 1.0f / ray.z};
    const Point endpoint = origin + ray;
    bool odd = false;
    for (std::size_t i = 0; i < size;) {
      const Node &n = nodes[i];
      const Point a = n.lo - origin, b = n.hi - origin;
      const Point t0{a.x * inverse.x, a.y * inverse.y, a.z * inverse.z};
      const Point t1{b.x * inverse.x, b.y * inverse.y, b.z * inverse.z};
      const Point lo = low(t0, t1), hi = high(t0, t1);
      if (fmaxf(fmaxf(lo.x, lo.y), fmaxf(lo.z, 0)) >
          fminf(fminf(hi.x, hi.y), fminf(hi.z, 1))) {
        i = n.escape;
        continue;
      }
      for (std::size_t j = n.begin; j < n.end; ++j) {
        odd ^= pierces(origin, endpoint, triangles[j]);
      }
      ++i;
    }
    return odd;
  }

  TN_CLOTH_HD bool inside(Point p) const {
    const Node &root = nodes[0];
    if (!overlaps(p, p, root.lo, root.hi))
      return false;
    const Point extent = root.hi - root.lo;
    const float reach = fmaxf(extent.x, fmaxf(extent.y, extent.z));
    // Two independent votes avoid relying on the winding of the nearest face
    // at an edge. Break a tie with a third ray to avoid shared edge hits.
    const bool x = odd_crossings(p, Point{4.11f, 0.731f, 0.392f} * reach);
    const bool y = odd_crossings(p, Point{0.495f, 4.27f, -0.355f} * reach);
    return x == y ? x : odd_crossings(p, Point{-0.349f, 0.152f, 4.51f} * reach);
  }

  TN_CLOTH_HD Closest closest(Point p) const {
    float best = 1e30f;
    Point surface{}, normal{};
    for (std::size_t i = 0; i < size;) {
      const Node &n = nodes[i];
      const Point d = high(high(n.lo - p, p - n.hi), {});
      if (dot(d, d) >= best) {
        i = n.escape;
        continue;
      }
      for (std::size_t j = n.begin; j < n.end; ++j) {
        const Point q = nearest(p, triangles[j]);
        const Point delta = p - q;
        const float distance = dot(delta, delta);
        if (distance < best) {
          best = distance;
          surface = q;
          normal = perpendicular(triangles[j]);
        }
      }
      ++i;
    }
    const Point delta = p - surface;
    const float gap = sqrtf(best) * (inside(p) ? -1.0f : 1.0f);
    return {gap, surface,
            fabsf(gap) < 1e-6f ? normal * (1.0f / sqrtf(dot(normal, normal)))
                               : delta * (1.0f / gap)};
  }

  TN_CLOTH_HD unsigned char hits(Triangle t) const {
    const Point lo = lower(t), hi = upper(t);
    for (std::size_t i = 0; i < size;) {
      const Node &n = nodes[i];
      if (!overlaps(lo, hi, n.lo, n.hi)) {
        i = n.escape;
        continue;
      }
      for (std::size_t j = n.begin; j < n.end; ++j) {
        const Triangle b = triangles[j];
        if (overlaps(lo, hi, lower(b), upper(b)) &&
            (pierces(t.a, t.b, b) || pierces(t.b, t.c, b) ||
             pierces(t.c, t.a, b) || pierces(b.a, b.b, t) ||
             pierces(b.b, b.c, t) || pierces(b.c, b.a, t))) {
          return 1;
        }
      }
      ++i;
    }
    return 0;
  }
};
} // namespace tn::cloth

#undef TN_CLOTH_HD
