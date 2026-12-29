#include "engine/scene/sight_field.h"

#include <algorithm>
#include <cmath>

namespace tn::engine {

namespace {
// Metres that the index is wider than the exact test, so that a rounding error cannot hide a box.
constexpr double kSlack = 0.01;
constexpr double kMostCells = 65536;
}  // namespace

bool SightAxis::build(const float* data, size_t offset, size_t step, size_t cells) {
    values.resize(cells + 1);
    for (size_t i = 0; i <= cells; ++i) {
        values[i] = data[offset + i * step];
        if (!std::isfinite(values[i]) || (i > 0 && values[i] <= values[i - 1])) return false;
    }
    const size_t size = cells * 4;
    bins.resize(size);
    origin = values[0];
    scale = double(size) / (double(values[cells]) - origin);
    size_t first = 0;
    for (size_t bin = 0; bin < size; ++bin) {
        while (first + 1 < cells && (double(values[first + 1]) - origin) * scale < double(bin)) ++first;
        bins[bin] = uint32_t(first);
    }
    return true;
}

size_t SightAxis::locate(double value) const {
    const size_t cells = values.size() - 1;
    const double bin = std::floor((value - origin) * scale);
    if (!(bin >= 0)) return 0;
    if (bin >= double(bins.size())) return cells - 1;
    size_t cell = bins[size_t(bin)];
    while (cell + 1 < cells && double(values[cell + 1]) < value) ++cell;
    return cell;
}

double SightField::Ground::height(double px, double pz) const {
    const float* at = data + z.locate(pz) * stride + x.locate(px) * 3;
    const double x0 = at[0], z0 = at[2];
    const double u = (px - x0) / (double(at[3]) - x0);
    const double v = (pz - z0) / (double(at[stride + 2]) - z0);
    const double b = at[stride + 1], c = at[4];
    return u + v <= 1 ? double(at[1]) * (1 - u - v) + b * v + c * u
                      : double(at[stride + 4]) * (u + v - 1) + b * (1 - u) + c * (1 - v);
}

size_t SightField::cellOf(double value, double origin, size_t cells) const {
    return size_t(std::clamp(std::floor((value - origin) / cell_), 0.0, double(cells - 1)));
}

bool SightField::setBoxes(std::span<const double> rows) {
    if (rows.size() % kBoxNumbers != 0) return false;
    std::vector<Box> boxes;
    boxes.reserve(rows.size() / kBoxNumbers);
    double minX = INFINITY, maxX = -INFINITY, minZ = INFINITY, maxZ = -INFINITY;
    for (size_t i = 0; i < rows.size(); i += kBoxNumbers) {
        const double* n = rows.data() + i;
        for (size_t k = 0; k < 6; ++k)
            if (!std::isfinite(n[k])) return false;
        if (std::isnan(n[6]) || !(n[7] >= 0 && n[7] < 4294967295.0)) return false;
        const Box& box = boxes.emplace_back(Box{n[0], n[1], n[2], n[3], n[4], n[5], n[6], uint32_t(n[7])});
        const double reach = box.w + box.h + kSlack;
        minX = std::min(minX, box.x - reach);
        maxX = std::max(maxX, box.x + reach);
        minZ = std::min(minZ, box.z - reach);
        maxZ = std::max(maxZ, box.z + reach);
    }
    boxes_ = std::move(boxes);
    query_ = 0;
    cols_ = rows_ = 0;
    if (boxes_.empty()) return true;
    originX_ = minX;
    originZ_ = minZ;
    // 8 m, or wider when the boxes lie far apart: the table stays small.
    cell_ = std::max({8.0, std::sqrt((maxX - minX) * (maxZ - minZ) / kMostCells), std::max(maxX - minX, maxZ - minZ) / kMostCells});
    cols_ = size_t((maxX - minX) / cell_) + 1;
    rows_ = size_t((maxZ - minZ) / cell_) + 1;
    const auto each = [&](const Box& box, auto&& visit) {
        const double reach = box.w + box.h + kSlack;
        const size_t x1 = cellOf(box.x + reach, originX_, cols_), z1 = cellOf(box.z + reach, originZ_, rows_);
        for (size_t z = cellOf(box.z - reach, originZ_, rows_); z <= z1; ++z)
            for (size_t x = cellOf(box.x - reach, originX_, cols_); x <= x1; ++x) visit(z * cols_ + x);
    };
    cellStart_.assign(cols_ * rows_ + 1, 0);
    for (const Box& box : boxes_) each(box, [&](size_t cell) { ++cellStart_[cell + 1]; });
    for (size_t i = 1; i < cellStart_.size(); ++i) cellStart_[i] += cellStart_[i - 1];
    cellBoxes_.resize(cellStart_.back());
    std::vector<uint32_t> next(cellStart_.begin(), cellStart_.end() - 1);
    for (uint32_t i = 0; i < boxes_.size(); ++i) each(boxes_[i], [&](size_t cell) { cellBoxes_[next[cell]++] = i; });
    return true;
}

void SightField::setGroups(std::span<const double> shown) {
    hidden_.resize(shown.size());
    for (size_t i = 0; i < shown.size(); ++i) hidden_[i] = shown[i] == 0;
}

bool SightField::setGround(std::vector<std::shared_ptr<BufferAttribute>> positions, std::span<const double> grounds,
                           std::span<const double> special, double floor) {
    if (grounds.size() != positions.size() * kGroundNumbers || special.size() % kAreaNumbers != 0) return false;
    std::vector<Ground> next;
    for (size_t i = 0; i < positions.size(); ++i) {
        const double* n = grounds.data() + i * kGroundNumbers;
        const auto& attribute = positions[i];
        if (!attribute || !attribute->store || attribute->itemSize != 3 || attribute->store->scalar() != Scalar::F32) return false;
        if (!(n[0] >= 1 && n[0] < 65536 && n[1] >= 1 && n[1] < 65536)) return false;
        const size_t cols = size_t(n[0]), rows = size_t(n[1]), stride = 3 * (cols + 1);
        if (attribute->store->count() != stride * (rows + 1)) return false;
        const auto* data = reinterpret_cast<const float*>(std::as_const(*attribute->store).data());
        Ground ground{attribute, nullptr, stride, {}, {}, {n[2], n[3], n[4], n[5]}};
        if (!ground.x.build(data, 0, 3, cols) || !ground.z.build(data, 2, stride, rows)) return false;
        next.push_back(std::move(ground));
    }
    grounds_ = std::move(next);
    special_.clear();
    for (size_t i = 0; i < special.size(); i += kAreaNumbers)
        special_.push_back({special[i], special[i + 1], special[i + 2], special[i + 3]});
    floor_ = floor;
    hasGround_ = true;
    return true;
}

bool SightField::heightAt(double x, double z, double& height) const {
    height = 0;
    if (!hasGround_) return true;
    for (const Area& area : special_)
        if (area.holds(x, z)) return false;
    for (const Ground& ground : grounds_)
        if (ground.area.holds(x, z)) {
            height = ground.height(x, z);
            return true;
        }
    return false;
}

SightField::Answer SightField::clear(double ax, double ay, double az, double bx, double by, double bz, double steps) {
    const double dx = bx - ax, dz = bz - az, dy = by - ay;
    const double minX = std::min(ax, bx), maxX = std::max(ax, bx);
    // Only now: a deferred store fills itself on this read, and a game can edit heights between two queries.
    for (Ground& ground : grounds_) {
        const BufferStore& store = *ground.positions->store;
        ground.data = reinterpret_cast<const float*>(store.data());
        if (store.count() != ground.stride * ground.z.values.size()) return Ask;
    }
    bool ask = false;
    const auto blocks = [&](const Box& box) {
        if (box.group < hidden_.size() && hidden_[box.group]) return false;
        if (box.x + box.w + box.h < minX || box.x - box.w - box.h > maxX) return false;
        const double u = (box.x - ax) * box.c - (box.z - az) * box.s, v = (box.x - ax) * box.s + (box.z - az) * box.c;
        double du = dx * box.c - dz * box.s, dv = dx * box.s + dz * box.c;
        if (du == 0) du = 1e-10;
        if (dv == 0) dv = 1e-10;
        const double near = std::max({0.0, u / du - box.w / std::abs(du), v / dv - box.h / std::abs(dv)});
        const double far = std::min({1.0, u / du + box.w / std::abs(du), v / dv + box.h / std::abs(dv)});
        if (!(near <= far)) return false;
        double base = 0;
        if (!heightAt(box.x, box.z, base)) {
            ask = true;
            return false;
        }
        return ay + dy * (dy < 0 ? far : near) <= base + box.top;
    };
    const double minZ = std::min(az, bz), maxZ = std::max(az, bz);
    if (cols_ != 0 && maxZ >= originZ_ && minZ <= originZ_ + double(rows_) * cell_) {
        if (++query_ == 0) {
            for (Box& box : boxes_) box.seen = 0;
            query_ = 1;
        }
        const size_t last = cellOf(maxZ, originZ_, rows_);
        for (size_t row = cellOf(minZ, originZ_, rows_); row <= last; ++row) {
            // The part of the line in this row of cells.
            double from = minX, to = maxX;
            if (std::abs(dz) > 1e-6) {
                const double edge = originZ_ + double(row) * cell_;
                const double t0 = std::clamp((edge - kSlack - az) / dz, 0.0, 1.0);
                const double t1 = std::clamp((edge + cell_ + kSlack - az) / dz, 0.0, 1.0);
                from = std::min(ax + dx * t0, ax + dx * t1);
                to = std::max(ax + dx * t0, ax + dx * t1);
            }
            const size_t end = cellOf(to + kSlack, originX_, cols_);
            for (size_t col = cellOf(from - kSlack, originX_, cols_); col <= end; ++col) {
                const size_t cell = row * cols_ + col;
                for (uint32_t i = cellStart_[cell]; i < cellStart_[cell + 1]; ++i) {
                    Box& box = boxes_[cellBoxes_[i]];
                    if (box.seen == query_) continue;
                    box.seen = query_;
                    if (blocks(box)) return Blocked;
                }
            }
        }
    }
    if (hasGround_)
        for (double i = 1; i < steps; ++i) {
            const double f = i / steps;
            double height = 0;
            if (!heightAt(ax + dx * f, az + dz * f, height)) ask = true;
            else if (ay + dy * f <= std::max(floor_, height)) return Blocked;
        }
    return ask ? Ask : Clear;
}

}  // namespace tn::engine
