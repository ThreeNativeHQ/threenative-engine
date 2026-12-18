// PRD-1005: Momentum Human Rig v1.2.2. The FMR1 codec and body authoring stay
// in TypeScript. The native resident runs the numeric kernels in centimetres.
#include "mhr_solver.h"

#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>

namespace mystral::metahuman::mhr {
namespace {

using Vec3 = std::array<double, 3>;
using Quat = std::array<double, 4>;
constexpr size_t featureCount = (jointCount - 2) * 6;

void require(bool condition, const char* message) {
    if (!condition)
        throw std::invalid_argument(message);
}

template <size_t N, typename T> std::array<double, N> read(const T& values, size_t start) {
    std::array<double, N> result{};
    for (size_t i = 0; i < N; ++i)
        result[i] = values[start + i];
    return result;
}

Quat multiply(const Quat& a, const Quat& b) {
    const auto [x, y, z, w] = a;
    const auto [i, j, k, r] = b;
    Quat q{w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i, w * k + x * j - y * i + z * r,
           w * r - x * i - y * j - z * k};
    const double norm = 1 / std::sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    require(std::isfinite(norm) && norm > 0, "invalid quaternion");
    for (auto& v : q)
        v *= norm;
    return q;
}

Vec3 rotate(const Quat& q, const Vec3& v) {
    const auto [a, b, c, d] = q;
    const auto [x, y, z] = v;
    const double e = b * z - c * y, f = c * x - a * z, g = a * y - b * x;
    return {x + 2 * (d * e + b * g - c * f), y + 2 * (d * f + c * e - a * g), z + 2 * (d * g + a * f - b * e)};
}

template <typename T> void accumulate(const Sparse& table, const T& input, double* output, size_t length) {
    require(table.rows.valid() && table.columns.valid() && table.values.valid() &&
                table.rows.size() == table.values.size() && table.columns.size() == table.values.size(),
            "invalid sparse table widths");
    for (size_t i = 0; i < table.values.size(); ++i) {
        const auto row = table.rows[i], column = table.columns[i];
        require(row < length && column < input.size(), "sparse index outside matrix");
        output[row] += static_cast<double>(table.values[i]) * input[column];
    }
}

void requireMesh(const Buffer<float>& vertices) {
    require(vertices.valid() && vertices.size() > 0 && vertices.size() % 3 == 0 && vertices.size() <= maxVertices * 3,
            "invalid welded vertex buffer");
}

template <typename T, typename U>
void addShapes(std::vector<float>& out, const Shapes& shapes, Buffer<T> first, Buffer<U> second, size_t width) {
    require(shapes.scales.valid() && shapes.offsets.valid() && shapes.ranges.valid() && shapes.values.valid() &&
                first.valid() && second.valid() && shapes.scales.size() == width &&
                first.size() + second.size() <= width && shapes.offsets.size() == width + 1 && shapes.offsets[0] == 0 &&
                shapes.offsets[width] == shapes.ranges.size(),
            "invalid blendshape table widths");
    size_t value = 0;
    for (size_t row = 0; row < width; ++row) {
        const size_t from = shapes.offsets[row], to = shapes.offsets[row + 1];
        require(from <= to && to <= shapes.ranges.size() && (to - from) % 2 == 0, "invalid blendshape offsets");
        double weight = 0;
        if (row < first.size())
            weight = first[row];
        else if (row - first.size() < second.size())
            weight = second[row - first.size()];
        weight *= shapes.scales[row];
        require(std::isfinite(weight), "invalid blendshape weight");
        for (size_t i = from; i < to; i += 2) {
            const size_t start = shapes.ranges[i], end = shapes.ranges[i + 1];
            require(start <= end && end <= out.size() && end - start <= shapes.values.size() - value,
                    "blendshape span outside mesh or data");
            if (weight != 0) {
                for (size_t k = start; k < end; ++k)
                    out[k] = static_cast<float>(out[k] + shapes.values[value + k - start] * weight);
            }
            value += end - start;
        }
    }
    require(value == shapes.values.size(), "blendshape spans do not cover data");
}

std::vector<float> copyMesh(Buffer<float> input) {
    requireMesh(input);
    std::vector<float> out(input.size());
    for (size_t i = 0; i < out.size(); ++i)
        out[i] = input[i];
    return out;
}

} // namespace

std::vector<double> state(Buffer<float> params, Buffer<int16_t> parents, Buffer<float> offsets, Buffer<float> preRot,
                          const Sparse& transform, const Sparse& network, double headScale, bool correctives) {
    require(params.valid() && parents.valid() && offsets.valid() && preRot.valid() && params.size() == parameterCount &&
                parents.size() == jointCount && offsets.size() == jointCount * 3 && preRot.size() == jointCount * 4 &&
                std::isfinite(headScale) && headScale > 0,
            "invalid joint state arguments");
    std::array<double, jointCount * 7> local{};
    accumulate(transform, params, local.data(), local.size());
    local[113 * 7 + 6] += std::log2(headScale);
    std::vector<double> output(stateWidth + (correctives ? hiddenCount : 0));
    auto* joints = output.data();
    auto* rotations = joints + jointCount * 3;
    auto* scales = rotations + jointCount * 4;
    auto* euler = scales + jointCount;
    std::array<double, featureCount> features{};
    for (size_t j = 0; j < jointCount; ++j) {
        const size_t p = j * 3, q = j * 4, l = j * 7;
        const int parent = parents[j];
        require(parent >= -1 && parent < static_cast<int>(j), "invalid joint parent");
        auto position = read<3>(offsets, p);
        for (size_t i = 0; i < 3; ++i)
            position[i] += local[l + i];
        const auto [x, y, z] = read<3>(local, l + 3);
        const double a = std::cos(x / 2), b = std::sin(x / 2);
        const double c = std::cos(y / 2), d = std::sin(y / 2);
        const double e = std::cos(z / 2), f = std::sin(z / 2);
        auto rotation = multiply(read<4>(preRot, q), {b * c * e - a * d * f, a * d * e + b * c * f,
                                                      a * c * f - b * d * e, a * c * e + b * d * f});
        double scale = std::exp2(local[l + 6]);
        if (parent >= 0) {
            const auto prior = read<4>(rotations, parent * 4);
            position = rotate(prior, position);
            for (size_t i = 0; i < 3; ++i)
                position[i] = joints[parent * 3 + i] + scales[parent] * position[i];
            scale *= scales[parent];
            rotation = multiply(prior, rotation);
        }
        require(std::isfinite(scale) && scale > 0 && std::isfinite(position[0]) && std::isfinite(position[1]) &&
                    std::isfinite(position[2]),
                "non-finite joint transform");
        std::copy(position.begin(), position.end(), joints + p);
        std::copy(rotation.begin(), rotation.end(), rotations + q);
        scales[j] = scale;
        euler[p] = x;
        euler[p + 1] = y;
        euler[p + 2] = z;
        if (correctives && j >= 2) {
            const double cx = std::cos(x), cy = std::cos(y), cz = std::cos(z);
            const double sx = std::sin(x), sy = std::sin(y), sz = std::sin(z);
            const std::array feature{cy * cz - 1, cy * sz, -sy, sx * sy * cz - cx * sz, cx * cz + sx * sy * sz - 1,
                                     sx * cy};
            std::copy(feature.begin(), feature.end(), features.begin() + (j - 2) * 6);
        }
    }
    if (correctives) {
        auto* hidden = output.data() + stateWidth;
        accumulate(network, features, hidden, hiddenCount);
        for (size_t i = 0; i < hiddenCount; ++i)
            hidden[i] = std::max(hidden[i], 0.0);
    }
    return output;
}

std::vector<float> blend(Buffer<float> base, const Shapes& shapes, Buffer<float> identity, Buffer<double> expression) {
    require(identity.size() == 45 && (expression.size() == 0 || expression.size() == 72),
            "invalid identity or expression width");
    auto out = copyMesh(base);
    addShapes(out, shapes, identity, expression, 117);
    return out;
}

std::vector<float> skin(Buffer<float> input, Buffer<double> joints, Buffer<double> rotations, Buffer<double> scales,
                        Buffer<float> inverse, Buffer<float> weights, Buffer<uint8_t> ids, Buffer<double> hidden,
                        const Shapes& pose) {
    requireMesh(input);
    const size_t influences = input.size() / 3 * 8;
    require(joints.valid() && rotations.valid() && scales.valid() && inverse.valid() && weights.valid() &&
                hidden.valid() && joints.size() == jointCount * 3 && rotations.size() == jointCount * 4 &&
                scales.size() == jointCount && inverse.size() == jointCount * 8 && weights.size() == influences &&
                ids.size() == influences && (hidden.size() == 0 || hidden.size() == hiddenCount),
            "invalid skin table widths");

    std::vector<float> corrected;
    if (hidden.size() != 0) {
        corrected = copyMesh(input);
        addShapes(corrected, pose, hidden, Buffer<double>(nullptr, 0), hiddenCount);
    }
    // Column-major affine palette. The three output coordinates are independent
    // within each influence, leaving the compiler free to vectorize that work.
    std::array<std::array<Vec3, 4>, jointCount> palette{};
    for (size_t j = 0; j < jointCount; ++j) {
        const auto q = read<4>(rotations, j * 4);
        const auto rotation = multiply(q, read<4>(inverse, j * 8 + 3));
        const double s = scales[j], t = s * inverse[j * 8 + 7];
        const auto position = rotate(q, read<3>(inverse, j * 8));
        auto& m = palette[j];
        for (size_t i = 0; i < 3; ++i) {
            Vec3 basis{};
            basis[i] = 1;
            m[i] = rotate(rotation, basis);
            for (auto& axis : m[i])
                axis *= t;
            m[3][i] = joints[j * 3 + i] + s * position[i];
        }
    }
    std::vector<float> output(input.size());
    for (size_t v = 0, h = 0; v < output.size(); v += 3, h += 8) {
        const auto [x, y, z] = corrected.empty() ? read<3>(input, v) : read<3>(corrected, v);
        Vec3 result{};
        for (size_t i = h; i < h + 8; ++i) {
            const double w = weights[i];
            if (w <= 1e-5)
                break;
            const auto id = ids[i];
            require(id < jointCount && std::isfinite(w), "invalid skin influence");
            const auto& m = palette[id];
            for (size_t k = 0; k < 3; ++k)
                result[k] += w * (m[0][k] * x + m[1][k] * y + m[2][k] * z + m[3][k]);
        }
        for (size_t k = 0; k < 3; ++k) {
            require(std::isfinite(result[k]) && std::abs(result[k]) <= std::numeric_limits<float>::max(),
                    "non-finite skinned vertex");
            output[v + k] = static_cast<float>(result[k]);
        }
    }
    return output;
}

} // namespace mystral::metahuman::mhr
