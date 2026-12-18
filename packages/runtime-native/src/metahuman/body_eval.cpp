#include "body_eval.h"

#include <array>
#include <cmath>
#include <stdexcept>

namespace mystral::metahuman::body {
namespace {

using Point = std::array<double, 3>;

template <typename T>
void validate(mhr::Buffer<T> values, size_t stride) {
    if (!values.valid() || values.size() % stride)
        throw std::invalid_argument("invalid body array dimensions");
    for (size_t i = 0; i < values.size(); ++i)
        if (!std::isfinite(values[i]))
            throw std::invalid_argument("non-finite body array");
}

size_t checkedIndex(double index, size_t count) {
    if (!(index >= 0 && index < count && std::floor(index) == index))
        throw std::invalid_argument("invalid body vertex index");
    return static_cast<size_t>(index);
}

double length(const Point& vector) {
    return std::sqrt(vector[0] * vector[0] + vector[1] * vector[1] + vector[2] * vector[2]);
}

} // namespace

std::vector<float> evaluate(mhr::Buffer<float> positions, mhr::Buffer<float> joints,
                            mhr::Buffer<uint32_t> triangles, bool ground) {
    validate(positions, 3);
    validate(joints, 3);
    if (!positions.size() || !triangles.valid() || triangles.size() % 3)
        throw std::invalid_argument("invalid body topology");

    const size_t pointEnd = positions.size();
    const size_t jointEnd = pointEnd + joints.size();
    std::vector<float> result(jointEnd + pointEnd);
    for (size_t i = 0; i < pointEnd; ++i)
        result[i] = positions[i];
    for (size_t i = 0; i < joints.size(); ++i)
        result[pointEnd + i] = joints[i];
    if (ground) {
        float floor = result[1];
        for (size_t i = 4; i < pointEnd; i += 3)
            if (result[i] < floor || (result[i] == 0 && floor == 0 && std::signbit(result[i])))
                floor = result[i];
        for (size_t i = 1; i < jointEnd; i += 3)
            result[i] = static_cast<double>(result[i]) - floor;
    }

    auto* normals = result.data() + jointEnd;
    for (size_t k = 0; k < triangles.size(); k += 3) {
        const size_t i = 3 * checkedIndex(triangles[k], pointEnd / 3);
        const size_t j = 3 * checkedIndex(triangles[k + 1], pointEnd / 3);
        const size_t l = 3 * checkedIndex(triangles[k + 2], pointEnd / 3);
        Point a{}, b{};
        for (size_t axis = 0; axis < 3; ++axis) {
            a[axis] = static_cast<double>(result[j + axis]) - result[i + axis];
            b[axis] = static_cast<double>(result[l + axis]) - result[i + axis];
        }
        const Point face{a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2],
                         a[0] * b[1] - a[1] * b[0]};
        for (auto vertex : {i, j, l})
            for (size_t axis = 0; axis < 3; ++axis)
                normals[vertex + axis] = normals[vertex + axis] + face[axis];
    }
    for (size_t i = 0; i < pointEnd; i += 3) {
        const auto magnitude = length({normals[i], normals[i + 1], normals[i + 2]});
        const auto scale = 1 / (magnitude == 0 ? 1 : magnitude);
        for (size_t axis = 0; axis < 3; ++axis)
            normals[i + axis] *= scale;
    }
    return result;
}

std::vector<double> measure(mhr::Buffer<float> positions, mhr::Buffer<double> channels,
                            mhr::Buffer<double> records) {
    validate(positions, 3);
    if (!channels.valid() || !records.valid())
        throw std::invalid_argument("invalid body measurement buffers");

    std::vector<double> result;
    size_t cursor = 0;
    while (cursor < records.size()) {
        if (records.size() - cursor < 2)
            throw std::invalid_argument("incomplete body tape record");
        const double kind = records[cursor++];
        const double count = records[cursor++];
        const size_t stride = kind == 2 ? 1 : 6;
        if ((kind != 0 && kind != 1 && kind != 2) ||
            !(count >= 1 && count <= (records.size() - cursor) / stride && std::floor(count) == count) ||
            (kind == 0 && count < 2) || (kind == 1 && count != 2) ||
            (kind == 2 && count != channels.size()))
            throw std::invalid_argument("invalid body tape record");

        double value = 0;
        Point previous{};
        for (size_t i = 0; i < static_cast<size_t>(count); ++i, cursor += stride) {
            if (kind == 2) {
                value += records[cursor] * channels[i];
                continue;
            }
            const auto a = 3 * checkedIndex(records[cursor], positions.size() / 3);
            const auto b = 3 * checkedIndex(records[cursor + 1], positions.size() / 3);
            const auto c = 3 * checkedIndex(records[cursor + 2], positions.size() / 3);
            const double u = records[cursor + 3], v = records[cursor + 4], w = records[cursor + 5];
            Point point{};
            for (size_t axis = 0; axis < 3; ++axis) {
                point[axis] = static_cast<float>(positions[a + axis] * u +
                                                 positions[b + axis] * v + positions[c + axis] * w);
                if (!std::isfinite(point[axis]))
                    throw std::invalid_argument("non-finite body tape sample");
            }
            if (i != 0) {
                if (kind == 1)
                    value = point[1] - previous[1];
                else
                    value += length({point[0] - previous[0], point[1] - previous[1], point[2] - previous[2]});
            }
            previous = point;
        }
        if (!std::isfinite(value))
            throw std::invalid_argument("non-finite body tape measurement");
        result.push_back(value);
    }
    return result;
}

} // namespace mystral::metahuman::body
