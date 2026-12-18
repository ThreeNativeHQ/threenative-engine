#include "tn_anyhair.h"
#include "mesh_to_groom_c_api.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <vector>

namespace {
static_assert(std::endian::native == std::endian::little);
thread_local const char *error = "";

struct Request {
  uint32_t vertices, triangles, head_vertices, head_triangles;
  uint32_t strand_count, seed, front_axis, parting, flow_precision, has_uv;
  float clearance_mm;
};
static_assert(sizeof(Request) == 44);

struct Mesh {
  MtgInputMesh view{};
  std::vector<float> positions;
  std::vector<int32_t> indices;
  std::vector<float> uv;

  bool read(const uint8_t *&data, uint32_t vertices, uint32_t triangles, bool has_uv) {
    positions.resize(vertices * 3);
    indices.resize(triangles * 3);
    uv.resize(has_uv ? triangles * 6 : 0);
    const auto copy = [&data](auto &out) {
      if (out.empty()) return;
      const auto n = out.size() * sizeof(out[0]);
      std::memcpy(out.data(), data, n);
      data += n;
    };
    copy(positions);
    copy(indices);
    copy(uv);
    if (!std::all_of(positions.begin(), positions.end(), [](float v) {
          return std::isfinite(v) && std::abs(v) <= 100.f;
        }) ||
        !std::all_of(uv.begin(), uv.end(), [](float v) { return std::isfinite(v); }) ||
        !std::all_of(indices.begin(), indices.end(), [vertices](int32_t i) {
          return i >= 0 && static_cast<uint32_t>(i) < vertices;
        }))
      return false;

    view.struct_size = sizeof(view);
    view.abi_version = MTG_ABI_VERSION;
    view.vertex_count = vertices;
    view.triangle_count = triangles;
    view.positions_xyz = positions.data();
    view.triangle_indices = indices.data();
    view.triangle_uv = has_uv ? uv.data() : nullptr;
    return true;
  }
};
}

extern "C" const char *tn_anyhair_error() { return error; }

extern "C" uint8_t *tn_anyhair_solve(const uint8_t *bytes, uint32_t size, uint32_t threads) {
  error = "Invalid AnyHair mesh or solve parameters";
  if (!bytes || size < sizeof(Request)) return nullptr;
  Request req;
  std::memcpy(&req, bytes, sizeof(req));
  constexpr uint32_t max_elements = 1'000'000;
  if (req.vertices < 3 || !req.triangles || req.vertices > max_elements ||
      req.triangles > max_elements || req.head_vertices > max_elements ||
      req.head_triangles > max_elements ||
      (req.head_triangles ? req.head_vertices < 3 : req.head_vertices != 0) ||
      !req.strand_count || req.strand_count > 20'000 || req.front_axis > 4 ||
      req.parting > 4 || req.flow_precision > 3 || req.has_uv > 1 ||
      !std::isfinite(req.clearance_mm) || req.clearance_mm < 0 || req.clearance_mm > 100 ||
      threads < 1 || threads > 8)
    return nullptr;
  const auto expected = sizeof(Request) + 12u * (req.vertices + req.triangles +
      req.head_vertices + req.head_triangles) + 24u * req.triangles * req.has_uv;
  if (size != expected) return nullptr;
  try {
    Mesh source, head;
    const uint8_t *data = bytes + sizeof(Request);
    if (!source.read(data, req.vertices, req.triangles, req.has_uv) ||
        (req.head_triangles && !head.read(data, req.head_vertices, req.head_triangles, false)))
      return nullptr;

    MtgSolveConfig config{};
    config.struct_size = sizeof(config);
    config.abi_version = MTG_ABI_VERSION;
    config.front_axis = req.front_axis;
    config.parting_mode = req.parting;
    config.seed = req.seed ? req.seed : 519201;
    config.strand_count = req.strand_count;
    config.points_per_curve = 24;
    config.thread_count = threads;
    config.flow_precision = req.flow_precision;
    config.meters_per_world_unit = 1;
    config.root_radius_mm = 0.108f;
    config.tip_radius_mm = 0.028f;
    config.volume_loft = 1;
    config.scalp_inset_ratio = 0.022f;
    config.head_clearance_mm = req.clearance_mm;
    config.depth_step_mm = 2.5f;
    config.fallback_color_linear_rgb[0] = 0.0033f;
    config.fallback_color_linear_rgb[1] = 0.0024f;
    config.fallback_color_linear_rgb[2] = 0.0027f;
    config.head_mesh = req.head_triangles ? &head.view : nullptr;

    MtgOutputGroom groom{};
    groom.struct_size = sizeof(groom);
    groom.abi_version = MTG_ABI_VERSION;
    const auto status = mtg_solve_groom(&source.view, &config, &groom);
    const std::unique_ptr<MtgOutputGroom, decltype(&mtg_free_groom)> owned(&groom, mtg_free_groom);
    if (status != MTG_OK) {
      error = mtg_last_error();
      return nullptr;
    }

    const auto points = groom.point_count;
    const auto curves = groom.curve_count;
    const auto guides = groom.stats.guide_curve_count;
    const auto render = groom.stats.render_curve_count;
    if (curves != guides + render || !guides || !render || render > req.strand_count ||
        curves > 40'000 || points > 4'000'000) {
      error = "AnyHair returned unexpected groom counts";
      return nullptr;
    }
    const uint32_t size_out = 4 * (4 + curves + 1 + 8 * points + 3 * curves);
    const uint32_t header[] = {size_out, guides, render, points};
    auto *result = static_cast<uint8_t *>(std::malloc(size_out));
    if (!result) {
      error = "AnyHair output allocation failed";
      return nullptr;
    }
    auto *out = result;
    const auto append = [&out](const auto *values, uint32_t count) {
      const auto n = sizeof(*values) * count;
      std::memcpy(out, values, n);
      out += n;
    };
    append(header, 4);
    append(groom.curves.offsets, curves + 1);
    append(groom.points.positions_xyz, 3 * points);
    append(groom.points.radius, points);
    append(groom.points.source_color_rgba, 4 * points);
    append(groom.curves.root_uv, 2 * curves);
    append(groom.curves.lock_id, curves);
    error = "";
    return result;
  } catch (...) {
    error = "AnyHair could not allocate or solve the groom";
    return nullptr;
  }
}
