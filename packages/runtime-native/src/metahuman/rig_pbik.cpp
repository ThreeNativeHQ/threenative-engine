// PRD-1017: native counterpart of the TypeScript rig/posing evaluators.
// The Humanoit MIT attribution is in THIRD_PARTY_NOTICES.md.
#include "rig_pbik.h"

#include "engine/foundation/math/Euler.h"
#include "engine/foundation/math/MathUtils.h"
#include "engine/foundation/math/Quaternion.h"
#include "engine/foundation/math/Vector.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <optional>
#include <stdexcept>

namespace mystral::metahuman::rig {
namespace {

using tn::engine::Euler;
using tn::engine::EulerOrder;
using tn::engine::Quaternion;
using tn::engine::Vector3;

constexpr size_t controlCount = 215;
using tn::engine::PI;

bool flag(double value) { return value == 0 || value == 1; }

bool index(double value, size_t limit) {
    return value >= 0 && value < static_cast<double>(limit) && std::floor(value) == value;
}

Quaternion readRotation(Buffer<double> data, size_t offset) {
    const Quaternion rotation(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);
    if (!(std::abs(rotation.lengthSq() - 1) < 1e-4))
        throw std::invalid_argument("expected a unit quaternion");
    return rotation;
}

Vector3 readVector(Buffer<double> data, size_t offset) {
    const Vector3 vector(data[offset], data[offset + 1], data[offset + 2]);
    if (!std::isfinite(vector.lengthSq()))
        throw std::invalid_argument("expected a finite vector");
    return vector;
}

double wrapAngle(double angle) {
    constexpr double turn = 2 * PI;
    return angle - turn * tn::engine::jsRound(angle / turn);
}

using Projected = std::array<float, 3>;

Projected project(const Quaternion& rotation, bool twist) {
    const auto [x, y, z, w] = rotation.toArray();
    if (twist)
        return {static_cast<float>(wrapAngle(2 * std::atan2(z, w))), 0, 0};
    const double length = std::hypot(x, w);
    if (length < 1e-12)
        return {static_cast<float>(y), static_cast<float>(z), 0};
    return {static_cast<float>((w * y - x * z) / length), static_cast<float>((w * z + x * y) / length),
            static_cast<float>(length)};
}

float kernel(const Projected& a, const Projected& b, double radius, bool twist) {
    if (twist)
        return std::max(0.0f, static_cast<float>(1 - std::abs(double(a[0]) - b[0]) / radius));
    const float dot = static_cast<float>(double(a[0]) * b[0] + double(a[1]) * b[1] + double(a[2]) * b[2]);
    const double angle = std::acos(std::clamp(2 * double(dot) * dot - 1, -1.0, 1.0));
    return static_cast<float>(std::exp(-(angle * angle) / (radius * radius)));
}

// Scaled partial-pivot LU and forward substitution. Keep the matrix and RHS
// in Float32, with each JS arithmetic expression evaluated in binary64.
void regress(std::vector<std::vector<float>>& matrix, std::vector<float>& weights) {
    const size_t size = matrix.size();
    std::vector<double> scale(size);
    for (size_t i = 0; i < size; ++i)
        scale[i] = 1.0 / *std::max_element(matrix[i].begin(), matrix[i].end());
    for (size_t i = 0; i < size; ++i) {
        size_t pivot = i;
        for (size_t j = i + 1; j < size; ++j)
            if (std::abs(matrix[j][i]) * scale[j] >= std::abs(matrix[pivot][i]) * scale[pivot])
                pivot = j;
        std::swap(matrix[i], matrix[pivot]);
        std::swap(scale[i], scale[pivot]);
        std::swap(weights[i], weights[pivot]);
        const auto& row = matrix[i];
        if (!std::isfinite(row[i]) || std::abs(row[i]) < 1e-12)
            throw std::invalid_argument("degenerate pose regression");
        for (size_t j = i + 1; j < size; ++j) {
            auto& target = matrix[j];
            target[i] = static_cast<float>(double(target[i]) / row[i]);
            for (size_t k = i + 1; k < size; ++k)
                target[k] = static_cast<float>(target[k] - double(target[i]) * row[k]);
            weights[j] = static_cast<float>(weights[j] - double(target[i]) * weights[i]);
        }
    }
    for (size_t i = size; i-- > 0;) {
        for (size_t k = i + 1; k < size; ++k)
            weights[i] = static_cast<float>(weights[i] - double(matrix[i][k]) * weights[k]);
        weights[i] = static_cast<float>(double(weights[i]) / matrix[i][i]);
    }
}

struct Transform {
    Vector3 position;
    Quaternion rotation;
};

struct Joint {
    Transform local;
    bool clavicle;
};

struct Hinge {
    Vector3 axis;
    double min, max;
    Quaternion bind;
};

struct Effector {
    size_t end;
    Vector3 goal;
    std::optional<Quaternion> rotation;
    std::vector<size_t> path;
};

// Cache FK along the requested ancestor chain until a local rotation changes.
// Parent ordering permits iterative traversal even for deeply nested inputs.
class Pose {
  public:
    Pose(Buffer<int16_t> parents, std::vector<Joint>& joints)
        : parents_(parents), joints_(joints), world_(joints.size()), stamps_(joints.size()) {}

    Transform world(int id) {
        path_.clear();
        for (; id >= 0 && stamps_[id] != epoch_; id = parents_[id])
            path_.push_back(id);
        Transform transform = id < 0 ? Transform{} : world_[id];
        for (auto it = path_.rbegin(); it != path_.rend(); ++it) {
            const int joint = *it;
            const auto& local = joints_[joint].local;
            transform.position.add(local.position.clone().applyQuaternion(transform.rotation));
            transform.rotation.multiply(local.rotation);
            world_[joint] = transform;
            stamps_[joint] = epoch_;
        }
        return transform;
    }

    void setLocal(size_t id, const Quaternion& rotation) {
        joints_[id].local.rotation = rotation;
        ++epoch_;
    }

    void setWorld(size_t id, const Quaternion& rotation) {
        setLocal(id, world(parents_[id]).rotation.invert().multiply(rotation));
    }

    void aim(size_t id, Vector3 from, Vector3 to) {
        if (from.lengthSq() < 1e-16 || to.lengthSq() < 1e-16)
            return;
        setWorld(id, Quaternion().setFromUnitVectors(from.normalize(), to.normalize()).multiply(world(id).rotation));
    }

  private:
    Buffer<int16_t> parents_;
    std::vector<Joint>& joints_;
    std::vector<Transform> world_;
    std::vector<size_t> stamps_;
    std::vector<int> path_;
    size_t epoch_ = 1;
};

void hingeLimb(Pose& pose, const std::vector<Joint>& joints, size_t hingeId, const Hinge& hinge, size_t upper,
               const Effector& effector) {
    const auto& a = joints[hingeId].local.position;
    const auto& b = joints[effector.end].local.position;
    const auto u = a.clone().applyQuaternion(hinge.bind.clone().invert());
    const double axial = u.dot(hinge.axis) * b.dot(hinge.axis);
    const double cosine = u.dot(b) - axial;
    const double sine = u.dot(hinge.axis.clone().cross(b));
    const double amplitude = std::hypot(cosine, sine);
    const Vector3 start = pose.world(upper).position;
    const double distanceSq = effector.goal.distanceToSquared(start);
    if (amplitude < 1e-12 || distanceSq < 1e-16)
        return;
    const double desired = (distanceSq - a.lengthSq() - b.lengthSq()) * 0.5;
    const double phase = std::atan2(sine, cosine);
    const double turn = std::acos(std::clamp((desired - axial) / amplitude, -1.0, 1.0));
    const double plus = std::clamp(wrapAngle(phase + turn), hinge.min, hinge.max);
    const double minus = std::clamp(wrapAngle(phase - turn), hinge.min, hinge.max);
    const auto error = [&](double theta) {
        return std::abs(axial + cosine * std::cos(theta) + sine * std::sin(theta) - desired);
    };
    const double angle = error(plus) <= error(minus) ? plus : minus;
    pose.setLocal(hingeId, hinge.bind.clone().multiply(Quaternion().setFromAxisAngle(hinge.axis, angle)));
    pose.aim(upper, pose.world(effector.end).position.sub(start), effector.goal.clone().sub(start));
}

void constrain(Pose& pose, size_t id, const Hinge& hinge, const Quaternion& local, Vector3 from, Vector3 to) {
    const auto axis = hinge.axis.clone().applyQuaternion(pose.world(id).rotation);
    from.addScaledVector(axis, -from.dot(axis));
    to.addScaledVector(axis, -to.dot(axis));
    if (from.lengthSq() < 1e-16 || to.lengthSq() < 1e-16)
        return;
    const double change = std::atan2(axis.dot(from.clone().cross(to)), from.dot(to));
    const auto relative = hinge.bind.clone().invert().multiply(local);
    const double previous = 2 * std::atan2(Vector3(relative.x, relative.y, relative.z).dot(hinge.axis), relative.w);
    const double angle = std::clamp(previous + change, hinge.min, hinge.max);
    pose.setLocal(id, hinge.bind.clone().multiply(Quaternion().setFromAxisAngle(hinge.axis, angle)));
}

} // namespace

std::vector<double> correctives(Buffer<double> rotations, Buffer<double> drivers, Buffer<uint16_t> controls,
                                Buffer<double> targets, Buffer<uint16_t> rows, Buffer<uint16_t> columns,
                                Buffer<double> coefficients, size_t jointCount) {
    constexpr size_t driverWidth = 6;
    if (!rotations.valid() || rotations.size() % 4 || !drivers.valid() || drivers.size() % driverWidth ||
        !controls.valid() || !targets.valid() || targets.size() % 4 || targets.size() / 4 != controls.size() ||
        !rows.valid() || !columns.valid() || !coefficients.valid() || rows.size() != columns.size() ||
        rows.size() != coefficients.size())
        throw std::invalid_argument("invalid corrective tables");

    const size_t joints = rotations.size() / 4;
    if (jointCount > std::numeric_limits<uint16_t>::max())
        throw std::invalid_argument("too many corrective joints");
    std::array<float, controlCount> output{};
    size_t offset = 0;
    for (size_t driver = 0; driver < drivers.size(); driver += driverWidth) {
        const double joint = drivers[driver], radius = drivers[driver + 1], twist = drivers[driver + 2];
        const double countValue = drivers[driver + 3], cutoff = drivers[driver + 4], normalize = drivers[driver + 5];
        if (!index(joint, joints) || !(radius > 0 && std::isfinite(radius)) || !flag(twist) ||
            !index(countValue, controlCount + 1) || countValue == 0 || countValue > controls.size() - offset ||
            !(cutoff >= 0 && cutoff <= 1) || !flag(normalize) || controls[offset] != 0)
            throw std::invalid_argument("invalid corrective driver");
        const size_t count = static_cast<size_t>(countValue);
        const auto current = project(readRotation(rotations, static_cast<size_t>(joint) * 4), twist);
        std::vector<Projected> projected;
        projected.reserve(count);
        for (size_t i = 0; i < count; ++i) {
            if (controls[offset + i] >= controlCount)
                throw std::invalid_argument("invalid corrective control");
            projected.push_back(project(readRotation(targets, (offset + i) * 4), twist));
        }
        std::vector<std::vector<float>> matrix(count, std::vector<float>(count));
        std::vector<float> weights(count);
        for (size_t i = 0; i < count; ++i) {
            weights[i] = kernel(current, projected[i], radius, twist);
            for (size_t j = 0; j < count; ++j)
                matrix[i][j] = kernel(projected[i], projected[j], radius, twist);
        }
        regress(matrix, weights);
        double total = 0;
        for (auto& weight : weights) {
            if (!std::isfinite(weight))
                throw std::invalid_argument("nonfinite corrective weight");
            weight = std::clamp(weight, 0.0f, 1.0f);
            total += weight;
        }
        const double scale = total > 0 && (normalize || total > 1) ? 1 / total : 1;
        for (size_t i = 1; i < count; ++i) {
            const double weight = weights[i] * scale;
            auto& control = output[controls[offset + i]];
            if (weight > cutoff)
                control = std::max(control, static_cast<float>(weight));
        }
        offset += count;
    }
    if (offset != controls.size())
        throw std::invalid_argument("unused corrective targets");

    constexpr size_t channels = 9;
    std::vector<double> result(channels * jointCount);
    struct RotationControl {
        uint16_t id;
        std::array<double, 3> angles{};
    };
    std::vector<std::vector<RotationControl>> rotationControls(jointCount);
    for (size_t i = 0; i < rows.size(); ++i) {
        const size_t row = rows[i], axis = row % channels;
        const uint16_t control = columns[i];
        const double value = coefficients[i];
        if (row >= result.size() || control >= controlCount || !std::isfinite(value))
            throw std::invalid_argument("invalid corrective coefficient");
        if (axis < 3 || axis >= 6) {
            result[row] += output[control] * value;
            continue;
        }
        auto& ordered = rotationControls[row / channels];
        auto entry = std::find_if(ordered.begin(), ordered.end(), [&](const auto& item) { return item.id == control; });
        if (entry == ordered.end()) {
            ordered.push_back({control});
            entry = ordered.end() - 1;
        }
        entry->angles[axis - 3] = value;
    }
    for (size_t joint = 0; joint < jointCount; ++joint) {
        if (rotationControls[joint].empty())
            continue;
        Quaternion rotation;
        for (const auto& control : rotationControls[joint]) {
            const auto [x, y, z] = control.angles;
            Quaternion value;
            value.setFromEuler(Euler(x, y, z, EulerOrder::ZYX)).slerp(Quaternion(), 1.0 - output[control.id]);
            rotation.multiply(value);
        }
        const auto angles = Euler().setFromQuaternion(rotation, EulerOrder::ZYX).toArray();
        std::copy(angles.begin(), angles.end(), result.begin() + joint * channels + 3);
    }
    if (!std::all_of(result.begin(), result.end(), [](double value) { return std::isfinite(value); }))
        throw std::invalid_argument("nonfinite corrective transform");
    return result;
}

std::vector<double> pbik(Buffer<int16_t> parents, Buffer<double> input, Buffer<uint16_t> hingeIds,
                         Buffer<double> hingeData, Buffer<uint16_t> effectorIds, Buffer<double> goals, size_t root,
                         double tolerance) {
    constexpr size_t jointWidth = 8, hingeWidth = 9, goalWidth = 8;
    const size_t count = parents.size();
    if (!parents.valid() || !input.valid() || !hingeIds.valid() || !hingeData.valid() || !effectorIds.valid() ||
        !goals.valid() || count > std::numeric_limits<int16_t>::max() + 1u || input.size() % jointWidth ||
        input.size() / jointWidth != count || hingeData.size() % hingeWidth ||
        hingeData.size() / hingeWidth != hingeIds.size() || goals.size() % goalWidth ||
        goals.size() / goalWidth != effectorIds.size() || root >= count || effectorIds.size() == 0 ||
        !(tolerance > 0 && std::isfinite(tolerance)))
        throw std::invalid_argument("invalid PBIK tables");

    std::vector<Joint> joints;
    joints.reserve(count);
    for (size_t i = 0; i < count; ++i) {
        const int parent = parents[i];
        const size_t at = i * jointWidth;
        if (parent < -1 || parent >= static_cast<int>(i) || !flag(input[at + 7]))
            throw std::invalid_argument("invalid PBIK hierarchy");
        joints.push_back({{readVector(input, at), readRotation(input, at + 3).normalize()}, input[at + 7] == 1});
    }
    std::vector<std::optional<Hinge>> hinges(count);
    for (size_t i = 0; i < hingeIds.size(); ++i) {
        const size_t id = hingeIds[i], at = i * hingeWidth;
        const double min = hingeData[at + 3], max = hingeData[at + 4];
        const auto axis = readVector(hingeData, at);
        if (id >= count || hinges[id] || axis.lengthSq() < 1e-12 || !(min >= -PI && min <= 0 && max >= 0 && max <= PI))
            throw std::invalid_argument("invalid PBIK hinge");
        hinges[id] = Hinge{axis.clone().normalize(), min, max, readRotation(hingeData, at + 5).normalize()};
    }
    std::vector<Effector> effectors;
    std::vector<std::vector<size_t>> membership(count);
    std::vector<size_t> order;
    effectors.reserve(effectorIds.size());
    for (size_t i = 0; i < effectorIds.size(); ++i) {
        const size_t end = effectorIds[i], at = i * goalWidth;
        if (end >= count || !flag(goals[at + 3]))
            throw std::invalid_argument("invalid PBIK effector");
        Effector effector{end, readVector(goals, at), std::nullopt, {}};
        if (goals[at + 3])
            effector.rotation = readRotation(goals, at + 4).normalize();
        for (int parent = parents[end]; parent >= 0; parent = parents[parent]) {
            effector.path.push_back(parent);
            if (membership[parent].empty())
                order.push_back(parent);
            membership[parent].push_back(i);
            if (static_cast<size_t>(parent) == root)
                break;
        }
        if (effector.path.empty() || effector.path.back() != root)
            throw std::invalid_argument("PBIK effector is outside the solve root");
        effectors.push_back(std::move(effector));
    }
    order.erase(std::remove_if(order.begin(), order.end(),
                               [&](size_t id) { return membership[id].size() < 2 || hinges[id].has_value(); }),
                order.end());

    Pose pose(parents, joints);
    const auto measure = [&]() {
        double maxError = 0;
        for (const auto& effector : effectors) {
            const double error = pose.world(effector.end).position.distanceTo(effector.goal);
            if (!std::isfinite(error))
                throw std::invalid_argument("nonfinite PBIK residual");
            maxError = std::max(maxError, error);
        }
        return maxError;
    };
    double maxError = measure();
    int iterations = 0;
    while (maxError > tolerance && iterations < 20) {
        for (const auto& effector : effectors) {
            const auto& path = effector.path;
            const size_t first = path.front();
            size_t skip = 0;
            if (hinges[first] && path.size() >= 2) {
                hingeLimb(pose, joints, first, *hinges[first], path[1], effector);
                skip = 2;
            }
            for (size_t i = skip; i < path.size(); ++i) {
                const size_t id = path[i];
                if (membership[id].size() > 1 && !hinges[id])
                    break;
                const auto point = pose.world(id).position;
                const auto tip = pose.world(effector.end).position;
                if (tip.distanceToSquared(effector.goal) <= tolerance * tolerance)
                    break;
                const auto from = tip.clone().sub(point);
                const auto to = effector.goal.clone().sub(point);
                if (hinges[id])
                    constrain(pose, id, *hinges[id], joints[id].local.rotation, from, to);
                else
                    pose.aim(id, from, to);
            }
        }
        for (const size_t id : order) {
            const auto pivot = pose.world(id).position;
            double moment = 1e-6;
            Vector3 angular;
            for (const size_t pin : membership[id]) {
                const auto& effector = effectors[pin];
                const auto origin = pose.world(effector.end).position;
                const auto lever = origin.clone().sub(pivot);
                angular.add(Vector3().crossVectors(lever, effector.goal.clone().sub(origin)));
                moment += lever.lengthSq();
            }
            const double magnitude = angular.length();
            if (magnitude < 1e-10)
                continue;
            const double stiffness = id == root ? 0.8 : joints[id].clavicle ? 0.45 : 0;
            const double step = std::min(tn::engine::degToRad(20), 1.3 * (1 - stiffness) * magnitude / moment);
            pose.setWorld(
                id,
                Quaternion().setFromAxisAngle(angular.divideScalar(magnitude), step).multiply(pose.world(id).rotation));
        }
        ++iterations;
        maxError = measure();
    }
    for (const auto& effector : effectors)
        if (effector.rotation)
            pose.setWorld(effector.end, *effector.rotation);

    std::vector<double> result{static_cast<double>(iterations), maxError};
    result.reserve(2 + 4 * joints.size());
    for (const auto& joint : joints) {
        const auto rotation = joint.local.rotation.toArray();
        result.insert(result.end(), rotation.begin(), rotation.end());
    }
    if (!std::all_of(result.begin(), result.end(), [](double value) { return std::isfinite(value); }))
        throw std::invalid_argument("nonfinite PBIK rotation");
    return result;
}

} // namespace mystral::metahuman::rig
