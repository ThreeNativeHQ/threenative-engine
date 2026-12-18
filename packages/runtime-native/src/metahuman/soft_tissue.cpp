// Adapted from the MIT Humanoit tissue solver. See THIRD_PARTY_NOTICES.md.
// Stable Neo-Hookean XPBD: Macklin & Müller, MIG 2021, equations 8, 12–15.
#include "soft_tissue.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <stdexcept>

namespace mystral::metahuman::soft_tissue {
namespace {

constexpr size_t sectors = 8, layerSize = sectors + 1, nodeCount = 3 * layerSize;
constexpr size_t tetCount = 2 * sectors * 3;
constexpr size_t cageWidth = 12 + nodeCount * 3, stateWidth = nodeCount * 9, poseWidth = 8;

struct Vec {
    double x = 0, y = 0, z = 0;

    Vec operator+(Vec b) const { return {x + b.x, y + b.y, z + b.z}; }
    Vec operator-(Vec b) const { return {x - b.x, y - b.y, z - b.z}; }
    Vec operator*(double k) const { return {x * k, y * k, z * k}; }
    Vec& operator+=(Vec b) { return *this = *this + b; }
    double dot(Vec b) const { return x * b.x + y * b.y + z * b.z; }
    Vec cross(Vec b) const { return {y * b.z - z * b.y, z * b.x - x * b.z, x * b.y - y * b.x}; }
    double length() const { return std::sqrt(dot(*this)); }
};

Vec read(mhr::Buffer<double> values, size_t offset) {
    return {values[offset], values[offset + 1], values[offset + 2]};
}

void write(std::vector<double>& values, Vec point) {
    values.insert(values.end(), {point.x, point.y, point.z});
}

struct Pose {
    double dt;
    Vec axis, translation;
    double w;

    Vec rotate(Vec v) const {
        const Vec t = axis.cross(v) * 2;
        return v + t * w + axis.cross(t);
    }
    Vec transform(Vec v) const { return rotate(v) + translation; }
};

struct Particle {
    Vec rest, pos, old, velocity, goal, volumeGrad;
    double mass = 0, inv = 0, tether = 0;
};

struct Tet {
    std::array<size_t, 4> ids;
    std::array<Vec, 4> grad;
    double volume, ld = 0, lh = 0;
};

struct Deformation {
    Vec x, y, z, u, v, w;
    double jacobian;
};

struct Cage {
    Vec root, normal;
    double height, mu, damping, gravity, support, lowerSupport, sign;
    std::array<Particle, nodeCount> nodes;
    std::array<Tet, tetCount> elements;

    Cage(mhr::Buffer<double> table, size_t offset, double side)
        : root(read(table, offset)), normal(read(table, offset + 3)),
          height(table[offset + 6]), mu(table[offset + 7]), damping(table[offset + 8]),
          gravity(table[offset + 9]), support(table[offset + 10]), lowerSupport(table[offset + 11]),
          sign(side) {
        if (height <= 0 || mu <= 0 || damping < 0 || gravity < 0 || support < 0 ||
            support > 1 || lowerSupport < 0 || std::abs(normal.dot(normal) - 1) > 1e-6)
            throw std::invalid_argument("invalid tissue material or normal");
        for (size_t i = 0; i < nodeCount; ++i)
            nodes[i].rest = read(table, offset + 12 + i * 3);
        size_t tet = 0;
        // Sort the shared prism edge before splitting so adjacent tets agree on the diagonal.
        for (size_t layer = 0; layer < 2; ++layer) {
            for (size_t j = 0; j < sectors; ++j) {
                const size_t a = layer * layerSize;
                const size_t next = (j + 1) % sectors;
                const size_t b = a + 1 + std::min(j, next), c = a + 1 + std::max(j, next);
                elements[tet++] = element({a, b, c, c + layerSize});
                elements[tet++] = element({a, b, b + layerSize, c + layerSize});
                elements[tet++] = element({a, a + layerSize, b + layerSize, c + layerSize});
            }
        }
        for (size_t i = layerSize; i < nodeCount; ++i) {
            nodes[i].inv = 1 / nodes[i].mass;
            nodes[i].tether = (nodes[i].rest - nodes[1 + sectors / 4].rest).length() * 1.045;
        }
    }

    Tet element(std::array<size_t, 4> ids) {
        const Vec o = nodes[ids[0]].rest;
        const Vec x = nodes[ids[1]].rest - o, y = nodes[ids[2]].rest - o, z = nodes[ids[3]].rest - o;
        const Vec u = y.cross(z), v = z.cross(x), w = x.cross(y);
        const double det = x.dot(u);
        if (!std::isfinite(det) || std::abs(det) < 1e-11)
            throw std::invalid_argument("degenerate tissue element");
        const double inverse = 1 / det, volume = std::abs(det) / 6;
        const Vec a = u * inverse, b = v * inverse, c = w * inverse;
        for (const size_t id : ids)
            nodes[id].mass += volume * 980 / 4;
        return {ids, {Vec{} - a - b - c, a, b, c}, volume};
    }

    Deformation gradient(const Tet& e) const {
        Vec x, y, z;
        for (size_t i = 0; i < e.ids.size(); ++i) {
            const Vec p = nodes[e.ids[i]].pos, g = e.grad[i];
            x += p * g.x;
            y += p * g.y;
            z += p * g.z;
        }
        const Vec u = y.cross(z), v = z.cross(x), w = x.cross(y);
        return {x, y, z, u, v, w, x.dot(u)};
    }

    void project(Tet& e, double dt) {
        const auto [x, y, z, u, v, w, jacobian] = gradient(e);
        const double norm = std::sqrt(x.dot(x) + y.dot(y) + z.dot(z));
        const double inverseNorm = 1 / (norm == 0 ? 1e-12 : norm);
        const double bulk = mu * 32;
        const double ad = 1 / (mu * e.volume * dt * dt), ah = 1 / (bulk * e.volume * dt * dt);
        double a = ad, b = 0, c = ah;
        std::array<Vec, 4> d, h;
        for (size_t i = 0; i < e.ids.size(); ++i) {
            const Vec g = e.grad[i];
            const double k = nodes[e.ids[i]].inv;
            d[i] = (x * g.x + y * g.y + z * g.z) * inverseNorm;
            h[i] = u * g.x + v * g.y + w * g.z;
            a += k * d[i].dot(d[i]);
            b += k * d[i].dot(h[i]);
            c += k * h[i].dot(h[i]);
        }
        const double rd = -norm - ad * e.ld, rh = 1 + mu / bulk - jacobian - ah * e.lh;
        const double det = a * c - b * b;
        const double dl = (c * rd - b * rh) / det, hl = (a * rh - b * rd) / det;
        e.ld += dl;
        e.lh += hl;
        for (size_t i = 0; i < e.ids.size(); ++i) {
            auto& p = nodes[e.ids[i]];
            if (p.inv) {
                p.pos += d[i] * (p.inv * dl);
                p.pos += h[i] * (p.inv * hl);
            }
        }
    }

    void integrate(const Pose& pose, bool settle) {
        const double dt = pose.dt, drag = 1 - std::exp(-(settle ? 48 : damping) * dt);
        for (size_t i = 0; i < layerSize; ++i)
            nodes[i].pos = nodes[i].goal = pose.transform(nodes[i].rest);
        const Vec anchor = nodes[1 + sectors / 4].goal;
        for (size_t i = layerSize; i < nodeCount; ++i) {
            auto& p = nodes[i];
            const Vec before = p.goal;
            p.goal = pose.transform(p.rest);
            p.old = p.pos;
            p.velocity = p.velocity * (1 - drag) + (p.goal - before) * (drag / dt);
            p.velocity.y -= dt * gravity;
            p.pos += p.velocity * dt;
            const double k = support * support * 2700 +
                             lowerSupport * std::max(0.0, (root.y - p.rest.y) / height);
            p.pos += (p.goal - p.pos) * (k * dt * dt / (1 + k * dt * dt));
            const Vec direction = p.pos - anchor;
            const double length = direction.length(), stretch = length - p.tether;
            if (stretch > 0)
                p.pos += direction * (-stretch / length * std::min(0.5, dt * dt * 620));
        }
        for (auto& e : elements)
            e.ld = e.lh = 0;
        for (size_t pass = 0; pass < 3; ++pass)
            for (size_t i = 0; i < tetCount; ++i)
                project(elements[pass % 2 ? tetCount - 1 - i : i], dt);
    }

    void preserveVolume() {
        double error = 0, denominator = 0;
        for (auto& p : nodes)
            p.volumeGrad = {};
        for (const auto& e : elements) {
            const auto f = gradient(e);
            error += (f.jacobian - 1) * e.volume;
            for (size_t i = 0; i < e.ids.size(); ++i) {
                const Vec g = e.grad[i];
                auto& v = nodes[e.ids[i]].volumeGrad;
                v += f.u * (g.x * e.volume);
                v += f.v * (g.y * e.volume);
                v += f.w * (g.z * e.volume);
            }
        }
        for (const auto& p : nodes)
            denominator += p.inv * p.volumeGrad.dot(p.volumeGrad);
        if (denominator > 1e-16)
            for (auto& p : nodes)
                p.pos += p.volumeGrad * (-error * p.inv / denominator);
    }

    void contact(const Pose& pose) {
        const Vec origin = pose.transform(root), wall = pose.rotate(normal);
        const Vec lateral = pose.rotate({sign, 0, 0}), up = pose.rotate({0, 1, 0});
        const double floor = -height * 1.14;
        for (size_t i = layerSize; i < nodeCount; ++i) {
            auto& p = nodes[i].pos;
            const double wallGap = (p - origin).dot(wall);
            if (wallGap < 0.002)
                p += wall * (0.002 - wallGap);
            const double midline = (p - pose.translation).dot(lateral);
            if (midline < 0.002)
                p += lateral * (0.002 - midline);
            const double vertical = (p - origin).dot(up);
            if (vertical < floor)
                p += up * (floor - vertical);
        }
    }
};

struct Contact {
    size_t left, right;
    double radius;
};

void substep(std::array<Cage, 2>& cages, const std::vector<Contact>& contacts, const Pose& pose, bool settle) {
    for (auto& cage : cages)
        cage.integrate(pose, settle);
    for (size_t pass = 0; pass < 6; ++pass) {
        for (auto& cage : cages) {
            cage.preserveVolume();
            cage.contact(pose);
        }
        for (const auto& [i, j, radius] : contacts) {
            auto& a = cages[0].nodes[i];
            auto& b = cages[1].nodes[j];
            const Vec axis = a.pos - b.pos;
            const double length = axis.length();
            if (length >= radius || length < 1e-8)
                continue;
            const double scale = (radius - length) / (length * (a.inv + b.inv));
            a.pos += axis * (scale * a.inv);
            b.pos += axis * (-scale * b.inv);
        }
    }
    for (auto& cage : cages)
        cage.contact(pose);
    for (auto& cage : cages)
        for (size_t i = layerSize; i < nodeCount; ++i) {
            auto& p = cage.nodes[i];
            p.velocity = (p.pos - p.old) * (1 / pose.dt);
        }
}

void requireFinite(mhr::Buffer<double> buffer) {
    if (!buffer.valid())
        throw std::invalid_argument("misaligned tissue buffer");
    for (size_t i = 0; i < buffer.size(); ++i)
        if (!std::isfinite(buffer[i]))
            throw std::invalid_argument("non-finite tissue input");
}

} // namespace

std::vector<double> step(mhr::Buffer<double> tables, mhr::Buffer<double> state,
                         mhr::Buffer<double> poses, bool reset) {
    if (tables.size() != cageWidth * 2 || state.size() != stateWidth * 2 ||
        poses.size() % poseWidth || poses.size() < poseWidth ||
        poses.size() > poseWidth * (reset ? 1 : 27))
        throw std::invalid_argument("invalid tissue table, state or pose size");
    requireFinite(tables);
    if (!reset)
        requireFinite(state);
    requireFinite(poses);

    std::array<Cage, 2> cages{Cage(tables, 0, -1), Cage(tables, cageWidth, 1)};
    std::vector<Contact> contacts;
    for (size_t i = layerSize; i < nodeCount; ++i)
        for (size_t j = layerSize; j < nodeCount; ++j) {
            const double distance = (cages[0].nodes[i].rest - cages[1].nodes[j].rest).length();
            if (distance < 0.095)
                contacts.push_back({i, j, std::min(0.035, distance * 0.98)});
        }

    for (size_t offset = 0; offset < poses.size(); offset += poseWidth) {
        const Pose pose{poses[offset], read(poses, offset + 1), read(poses, offset + 5), poses[offset + 4]};
        if (pose.dt <= 0 || pose.dt > 1.0 / 180 + 1e-8 ||
            std::abs(pose.axis.dot(pose.axis) + pose.w * pose.w - 1) > 1e-6)
            throw std::invalid_argument("invalid tissue substep");
        if (offset == 0) {
            for (size_t side = 0; side < cages.size(); ++side)
                for (size_t i = 0; i < nodeCount; ++i) {
                    auto& p = cages[side].nodes[i];
                    if (reset) {
                        p.pos = p.goal = pose.transform(p.rest);
                    } else {
                        const size_t base = side * stateWidth;
                        p.goal = read(state, base + i * 3);
                        p.pos = read(state, base + nodeCount * 3 + i * 6);
                        p.velocity = read(state, base + nodeCount * 3 + i * 6 + 3);
                    }
                }
        }
        for (size_t i = 0; i < (reset ? 50u : 1u); ++i)
            substep(cages, contacts, pose, reset);
    }

    std::vector<double> result;
    result.reserve(state.size());
    for (const auto& cage : cages) {
        for (const auto& p : cage.nodes)
            write(result, p.goal);
        for (const auto& p : cage.nodes) {
            write(result, p.pos);
            write(result, p.velocity);
        }
    }
    if (!std::all_of(result.begin(), result.end(), [](double x) { return std::isfinite(x); }))
        throw std::invalid_argument("non-finite tissue result");
    return result;
}

} // namespace mystral::metahuman::soft_tissue
