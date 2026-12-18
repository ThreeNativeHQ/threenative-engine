#include "extremities.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <stdexcept>
#include <utility>

namespace mystral::metahuman::extremities {
namespace {

struct Vec {
    double x, y, z;

    Vec operator+(Vec b) const { return {x + b.x, y + b.y, z + b.z}; }
    Vec operator-(Vec b) const { return {x - b.x, y - b.y, z - b.z}; }
    Vec operator*(double s) const { return {x * s, y * s, z * s}; }
    double dot(Vec b) const { return x * b.x + y * b.y + z * b.z; }
    Vec cross(Vec b) const { return {y * b.z - z * b.y, z * b.x - x * b.z, x * b.y - y * b.x}; }
    Vec normalized() const {
        const double length = std::sqrt(dot(*this));
        return *this * (length == 0 ? 1 : 1 / length);
    }
};

template <typename Values> Vec read(const Values& values, size_t offset) {
    return {values[offset], values[offset + 1], values[offset + 2]};
}

template <typename T> void write(std::vector<T>& values, size_t offset, Vec v) {
    values[offset] = static_cast<T>(v.x);
    values[offset + 1] = static_cast<T>(v.y);
    values[offset + 2] = static_cast<T>(v.z);
}

double smooth(double a, double b, double x) {
    const double u = std::clamp((x - a) / (b - a), 0.0, 1.0);
    return u * u * (3 - 2 * u);
}

template <typename T> void requireFinite(mhr::Buffer<T> buffer) {
    if (!buffer.valid())
        throw std::invalid_argument("misaligned extremity buffer");
    for (size_t i = 0; i < buffer.size(); ++i)
        if (!std::isfinite(buffer[i]))
            throw std::invalid_argument("non-finite extremity buffer");
}

Vec rotate(Vec v, Vec axis, double angle) {
    const double sine = std::sin(angle / 2), w = std::cos(angle / 2);
    const Vec q = axis * sine;
    const Vec t = q.cross(v) * 2;
    return {v.x + w * t.x + q.y * t.z - q.z * t.y, v.y + w * t.y + q.z * t.x - q.x * t.z,
            v.z + w * t.z + q.x * t.y - q.y * t.x};
}

using Ids = std::vector<uint32_t>;
constexpr size_t toeCount = 5;

struct Box {
    std::array<double, 3> low, high;

    static Box at(Vec p) { return {{p.x, p.y, p.z}, {p.x, p.y, p.z}}; }
    void expand(Box b) {
        for (size_t axis = 0; axis < 3; ++axis) {
            low[axis] = std::min(low[axis], b.low[axis]);
            high[axis] = std::max(high[axis], b.high[axis]);
        }
    }
    bool intersects(const Box& b) const {
        for (size_t axis = 0; axis < 3; ++axis)
            if (low[axis] > b.high[axis] || high[axis] < b.low[axis])
                return false;
        return true;
    }
};

// Closest-point Voronoi regions from Real-Time Collision Detection, section 5.1.5.
Vec closestPoint(Vec p, Vec a, Vec b, Vec c) {
    const Vec ab = b - a, ac = c - a;
    const double d1 = ab.dot(p - a), d2 = ac.dot(p - a);
    if (d1 <= 0 && d2 <= 0)
        return a;
    const double d3 = ab.dot(p - b), d4 = ac.dot(p - b);
    if (d3 >= 0 && d4 <= d3)
        return b;
    const double vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0 && d1 - d3 > 0) {
        const double v = d1 / (d1 - d3);
        return a + ab * v;
    }
    const double d5 = ab.dot(p - c), d6 = ac.dot(p - c);
    if (d6 >= 0 && d5 <= d6)
        return c;
    const double vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
        const double w = d2 / (d2 - d6);
        return a + ac * w;
    }
    const double va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 >= d3 && d5 >= d6) {
        const double w = (d4 - d3) / (d4 - d3 + d5 - d6);
        return b + (c - b) * w;
    }
    const double inv = 1 / (va + vb + vc), v = vb * inv, w = vc * inv;
    return a + ab * v + ac * w;
}

struct Face {
    std::array<uint32_t, 3> ids;
    Vec a, b, c, normal;
    Box bounds;
};

struct SurfaceTree {
    struct Node {
        Box bounds;
        size_t first, end, right;
    };
    std::vector<Face> faces;
    std::vector<Node> nodes;

    SurfaceTree(const std::vector<float>& p, const Ids& ids) {
        for (size_t f = 0; f < ids.size(); f += 3) {
            const Vec a = read(p, 3ull * ids[f]), b = read(p, 3ull * ids[f + 1]), c = read(p, 3ull * ids[f + 2]);
            const Vec cross = (c - b).cross(a - b);
            if (cross.dot(cross) <= 4e-32)
                continue;
            auto bounds = Box::at(a);
            bounds.expand(Box::at(b));
            bounds.expand(Box::at(c));
            faces.push_back({{ids[f], ids[f + 1], ids[f + 2]}, a, b, c, cross.normalized(), bounds});
        }
        if (!faces.empty())
            build(0, faces.size());
    }

    void build(size_t first, size_t end) {
        Box bounds = faces[first].bounds;
        for (size_t i = first + 1; i < end; ++i)
            bounds.expand(faces[i].bounds);
        const size_t index = nodes.size();
        nodes.push_back({bounds, first, end, 0});
        if (end - first <= 8)
            return;
        size_t axis = 0;
        for (size_t i = 1; i < 3; ++i)
            if (bounds.high[i] - bounds.low[i] > bounds.high[axis] - bounds.low[axis])
                axis = i;
        std::stable_sort(faces.begin() + first, faces.begin() + end, [axis](const Face& a, const Face& b) {
            return a.bounds.low[axis] + a.bounds.high[axis] < b.bounds.low[axis] + b.bounds.high[axis];
        });
        const size_t middle = first + (end - first) / 2;
        build(first, middle);
        nodes[index].right = nodes.size();
        build(middle, end);
    }

    template <typename Visit> void visit(size_t index, const Box& query, const Visit& face) const {
        if (nodes.empty())
            return;
        const auto& node = nodes[index];
        if (!node.bounds.intersects(query))
            return;
        if (node.right) {
            visit(index + 1, query, face);
            visit(node.right, query, face);
            return;
        }
        for (size_t i = node.first; i < node.end; ++i)
            if (faces[i].bounds.intersects(query))
                face(faces[i]);
    }
};

void plantar(ContactFrame& frame, const std::vector<Ids>& groups, double amount, double floor) {
    auto& p = frame.positions;
    for (size_t zone = 0; zone < groups.size(); ++zone) {
        const double band = zone == 5 ? 0.019 : zone >= 6 ? 0.013 : zone == 0 ? 0.01 : 0.0075;
        double x = 0, z = 0, total = 0;
        if (amount)
            for (const auto id : groups[zone]) {
                const auto v = read(p, 3ull * id);
                const double w = smooth(band, 0, v.y - floor);
                x += w * v.x;
                z += w * v.z;
                total += w;
            }
        if (total >= 1e-6) {
            x /= total;
            z /= total;
            for (const auto id : groups[zone]) {
                const auto k = 3ull * id;
                const auto v = read(p, k);
                const double y = v.y - floor, dx = v.x - x, dz = v.z - z;
                const double load = amount * smooth(band, 0, y);
                const double bulge = zone < toeCount
                                         ? 0
                                         : amount * smooth(0, band * 0.42, y) * smooth(band * 1.3, band * 0.45, y) *
                                               std::min(0.069, (band * 0.052) / std::max(0.001, std::hypot(dx, dz)));
                frame.pressure[id] = static_cast<float>(load);
                write(p, k, {v.x + dx * bulge, floor + std::max(0.0, y) * (1 - 0.55 * load), v.z + dz * bulge});
            }
        }
    }
    for (const auto& group : groups)
        for (const auto id : group) {
            const auto y = 3ull * id + 1;
            p[y] = static_cast<float>(std::max(floor, static_cast<double>(p[y])));
        }
}

void interdigital(std::vector<float>& p, const std::vector<Ids>& groups, const std::array<Ids, toeCount>& surfaces,
                  mhr::Buffer<uint8_t> pins, double amount, bool grounded, double floor) {
    constexpr double shell = 0.00054, search = 0.0035;
    const size_t count = p.size() / 3;
    std::vector<float> surfaceNormal(p.size()), delta(p.size()), displacement(count), shares(count);
    std::vector<unsigned> loads(count);
    const auto mobility = [&](uint32_t id) {
        if (pins.size() && pins[id])
            return 0.0;
        return grounded ? smooth(0.0004, 0.003, p[3ull * id + 1] - floor) : 1.0;
    };
    const auto store = [&](size_t offset, Vec position) {
        if (grounded)
            position.y = std::max(floor, position.y);
        write(p, offset, position);
    };
    const auto pass = [&]() {
        std::fill(delta.begin(), delta.end(), 0);
        std::fill(loads.begin(), loads.end(), 0);
        std::fill(surfaceNormal.begin(), surfaceNormal.end(), 0);
        for (const auto& faces : surfaces)
            for (size_t f = 0; f < faces.size(); f += 3) {
                const auto a = 3ull * faces[f], b = 3ull * faces[f + 1], c = 3ull * faces[f + 2];
                const Vec n = (read(p, b) - read(p, a)).cross(read(p, c) - read(p, a));
                for (const auto k : {a, b, c})
                    write(surfaceNormal, k, read(surfaceNormal, k) + n);
            }
        for (size_t k = 0; k < surfaceNormal.size(); k += 3)
            write(surfaceNormal, k, read(surfaceNormal, k).normalized());
        std::vector<SurfaceTree> trees;
        trees.reserve(toeCount);
        for (const auto& faces : surfaces)
            trees.emplace_back(p, faces);
        const auto query = [&](size_t from, size_t target) {
            for (const auto id : groups[from]) {
                const auto k = 3ull * id;
                const Vec v = read(p, k), n = read(surfaceNormal, k), radius{search, search, search};
                auto box = Box::at(v - radius);
                box.expand(Box::at(v + radius));
                const Face* hit = nullptr;
                Vec nearest{};
                double best = search * search;
                trees[target].visit(0, box, [&](const Face& face) {
                    if (face.normal.dot(n) > -0.18)
                        return;
                    const Vec point = closestPoint(v, face.a, face.b, face.c);
                    const Vec d = point - v;
                    const double dist = d.dot(d);
                    if (dist < best) {
                        hit = &face;
                        best = dist;
                        nearest = point;
                    }
                });
                if (!hit)
                    continue;
                const double gap = (v - nearest).dot(hit->normal);
                if (gap >= shell || best - gap * gap > 0.00052 * 0.00052)
                    continue;
                const Vec ac = hit->c - hit->a, ab = hit->b - hit->a, ap = nearest - hit->a;
                const double cc = ac.dot(ac), cb = ac.dot(ab), bb = ab.dot(ab);
                const double cp = ac.dot(ap), bp = ab.dot(ap);
                const double denom = cc * bb - cb * cb;
                if (denom == 0)
                    continue;
                const double inv = 1 / denom;
                const double u = (bb * cp - cb * bp) * inv, vWeight = (cc * bp - cb * cp) * inv;
                const std::array<double, 3> bary{1 - u - vWeight, vWeight, u};
                const double w = mobility(id);
                double targetMass = 0;
                auto weights = bary;
                for (size_t j = 0; j < 3; ++j) {
                    weights[j] *= mobility(hit->ids[j]);
                    targetMass += weights[j] * bary[j];
                }
                const double mass = w + targetMass;
                if (mass < 1e-5)
                    continue;
                const double depth = std::min(0.0015, (shell - gap) / std::max(0.35, mass));
                const auto push = [&](uint32_t vertex, double distance) {
                    if (!distance)
                        return;
                    const auto offset = 3ull * vertex;
                    write(delta, offset, read(delta, offset) + hit->normal * distance);
                    ++loads[vertex];
                };
                push(id, depth * w);
                for (size_t j = 0; j < 3; ++j)
                    push(hit->ids[j], -depth * weights[j]);
            }
        };
        for (size_t i = 1; i < toeCount; ++i) {
            query(i - 1, i);
            query(i, i - 1);
        }
        bool moved = false;
        for (size_t i = 0; i < toeCount; ++i)
            for (const auto id : groups[i]) {
                if (!loads[id])
                    continue;
                const auto k = 3ull * id;
                const Vec move = read(delta, k) * (amount / loads[id]);
                const double depth = -move.dot(read(surfaceNormal, k));
                if (depth < 1e-9)
                    continue;
                displacement[id] = static_cast<float>(displacement[id] + depth);
                store(k, read(p, k) + move);
                moved = true;
            }
        return moved;
    };
    if (!pass())
        return;

    // Preserve face insertion order for the Float32 volume-sharing reduction.
    std::map<uint32_t, Ids> neighbors;
    Ids order;
    for (const auto& faces : surfaces)
        for (size_t f = 0; f < faces.size(); f += 3)
            for (size_t j = 0; j < 3; ++j) {
                const auto id = faces[f + j];
                auto [it, inserted] = neighbors.try_emplace(id);
                if (inserted)
                    order.push_back(id);
                auto& links = it->second;
                for (const auto other : {faces[f + (j + 1) % 3], faces[f + (j + 2) % 3]})
                    if (std::find(links.begin(), links.end(), other) == links.end())
                        links.push_back(other);
            }
    for (const auto id : order) {
        if (!displacement[id])
            continue;
        const auto& links = neighbors.at(id);
        const auto free = [&](uint32_t j) { return !displacement[j] && mobility(j) > 0; };
        const auto n = std::count_if(links.begin(), links.end(), free);
        for (const auto j : links)
            if (free(j))
                shares[j] = static_cast<float>(shares[j] + 0.65 * displacement[id] / n);
    }
    for (const auto id : order)
        if (shares[id]) {
            const auto k = 3ull * id;
            store(k, read(p, k) + read(surfaceNormal, k) * (std::min<double>(shares[id], 0.00032) * mobility(id)));
        }
    for (int i = 0; i < 4; ++i)
        if (!pass())
            break;
}

} // namespace

std::vector<double> articulate(mhr::Buffer<double> points, mhr::Buffer<double> axes, mhr::Buffer<double> rotations) {
    requireFinite(points);
    requireFinite(axes);
    requireFinite(rotations);
    if (points.size() % 4 || axes.size() != 9 || (rotations.size() != 14 && rotations.size() != 21))
        throw std::invalid_argument("invalid extremity articulation records");
    const Vec forward = read(axes, 0), dorsal = read(axes, 3), across = read(axes, 6);
    std::vector<double> result(points.size() / 4 * 3);
    for (size_t i = 0; i < points.size(); i += 4) {
        Vec p = read(points, i);
        const double t = points[i + 3];
        for (size_t j = 0; j < rotations.size(); j += 7) {
            const double station = rotations[j + 3];
            const double weight =
                j + 7 == rotations.size() ? smooth(-0.18, 0.26, t) : smooth(station - 0.12, station + 0.14, t);
            if (!weight)
                continue;
            const Vec pivot = read(rotations, j);
            Vec local = p - pivot;
            local = rotate(local, forward, rotations[j + 4] * weight);
            local = rotate(local, dorsal, rotations[j + 5] * weight);
            local = rotate(local, across, rotations[j + 6] * weight);
            p = local + pivot;
        }
        write(result, i / 4 * 3, p);
    }
    return result;
}

ContactFrame contact(mhr::Buffer<float> positions, mhr::Buffer<float> pressure, mhr::Buffer<uint32_t> groups,
                     mhr::Buffer<uint8_t> pins, double softness, double compression, bool grounded, double floor) {
    requireFinite(positions);
    requireFinite(pressure);
    const size_t count = positions.size() / 3;
    if (positions.size() % 3 || pressure.size() != count || !groups.valid() || (pins.size() && pins.size() != count) ||
        !(softness >= 0 && softness <= 1) || !(compression >= 0 && compression <= 1) || !std::isfinite(floor))
        throw std::invalid_argument("invalid extremity contact frame");
    size_t cursor = 0;
    const auto next = [&]() {
        if (cursor >= groups.size() || groups[cursor] > groups.size() - cursor - 1)
            throw std::invalid_argument("truncated extremity contact group");
        const size_t length = groups[cursor++];
        Ids out;
        out.reserve(length);
        for (size_t i = 0; i < length; ++i) {
            const auto id = groups[cursor++];
            if (id >= count)
                throw std::invalid_argument("invalid extremity vertex ID");
            out.push_back(id);
        }
        return out;
    };
    if (!groups.size() || groups[0] < toeCount || groups[0] > 8)
        throw std::invalid_argument("invalid plantar zone count");
    const auto zoneCount = groups[cursor++];
    std::vector<Ids> zones;
    for (size_t i = 0; i < zoneCount; ++i)
        zones.push_back(next());
    std::array<Ids, toeCount> surfaces;
    for (auto& surface : surfaces) {
        surface = next();
        if (surface.size() % 3)
            throw std::invalid_argument("invalid extremity triangle count");
    }
    if (cursor != groups.size())
        throw std::invalid_argument("trailing extremity contact data");

    ContactFrame frame{std::vector<float>(positions.size()), std::vector<float>(pressure.size())};
    for (size_t i = 0; i < positions.size(); ++i)
        frame.positions[i] = positions[i];
    for (size_t i = 0; i < pressure.size(); ++i)
        frame.pressure[i] = pressure[i];
    if (grounded)
        plantar(frame, zones, compression, floor);
    if (softness)
        interdigital(frame.positions, zones, surfaces, pins, softness, grounded, floor);
    return frame;
}

} // namespace mystral::metahuman::extremities
