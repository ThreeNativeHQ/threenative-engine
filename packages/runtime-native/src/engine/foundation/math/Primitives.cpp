#include "engine/foundation/math/Primitives.h"

#include "engine/foundation/math/MathUtils.h"
#include "engine/foundation/math/Matrix.h"
#include "engine/foundation/math/Vector.h"
#include "engine/foundation/math/ieee754.h"
#include "engine/foundation/operation_trace.h"

#include <cmath>
#include <stdexcept>

namespace tn::engine {

// Three's module-level scratch values become function-local statics: same reentrancy contract as
// the reference, and the engine is single-threaded by contract (see handles.h).

Box3& Box3::set(const Vector3& min, const Vector3& max) {
    this->min.copy(min);
    this->max.copy(max);
    return *this;
}

Box3& Box3::setFromArray(const double* array, size_t count) {
    makeEmpty();
    static Vector3 vector;
    for (size_t i = 0; i < count; i += 3) this->expandByPoint(vector.fromArray(array, static_cast<int>(i)));
    return *this;
}

Box3& Box3::setFromPoints(const std::vector<Vector3>& points) {
    makeEmpty();
    for (const Vector3& point : points) this->expandByPoint(point);
    return *this;
}

Box3& Box3::setFromCenterAndSize(const Vector3& center, const Vector3& size) {
    static Vector3 halfSize;
    halfSize.copy(size).multiplyScalar(0.5);
    min.copy(center).sub(halfSize);
    max.copy(center).add(halfSize);
    return *this;
}

Box3& Box3::copy(const Box3& box) {
    min.copy(box.min);
    max.copy(box.max);
    return *this;
}

Box3& Box3::makeEmpty() {
    min.x = min.y = min.z = std::numeric_limits<double>::infinity();
    max.x = max.y = max.z = -std::numeric_limits<double>::infinity();
    return *this;
}

bool Box3::isEmpty() const {
    // more robust than a volume test: a volume can come back positive with two negative axes
    return (max.x < min.x) || (max.y < min.y) || (max.z < min.z);
}

Vector3& Box3::getCenter(Vector3& target) const {
    if (isEmpty()) return target.set(0, 0, 0);
    return target.addVectors(min, max).multiplyScalar(0.5);
}

Vector3& Box3::getSize(Vector3& target) const {
    if (isEmpty()) return target.set(0, 0, 0);
    return target.subVectors(max, min);
}

Box3& Box3::expandByPoint(const Vector3& point) {
    min.min(point);
    max.max(point);
    return *this;
}

Box3& Box3::expandByVector(const Vector3& vector) {
    min.sub(vector);
    max.add(vector);
    return *this;
}

Box3& Box3::expandByScalar(double scalar) {
    min.addScalar(-scalar);
    max.addScalar(scalar);
    return *this;
}

bool Box3::containsPoint(const Vector3& point) const {
    return point.x >= min.x && point.x <= max.x && point.y >= min.y && point.y <= max.y &&
           point.z >= min.z && point.z <= max.z;
}

bool Box3::containsBox(const Box3& box) const {
    return min.x <= box.min.x && box.max.x <= max.x && min.y <= box.min.y && box.max.y <= max.y &&
           min.z <= box.min.z && box.max.z <= max.z;
}

Vector3& Box3::getParameter(const Vector3& point, Vector3& target) const {
    // this can divide by zero when the box has a size of zero on an axis
    return target.set((point.x - min.x) / (max.x - min.x), (point.y - min.y) / (max.y - min.y),
                      (point.z - min.z) / (max.z - min.z));
}

bool Box3::intersectsBox(const Box3& box) const {
    // using 6 splitting planes to rule out intersections
    return box.max.x >= min.x && box.min.x <= max.x && box.max.y >= min.y && box.min.y <= max.y &&
           box.max.z >= min.z && box.min.z <= max.z;
}

bool Box3::intersectsSphere(const Sphere& sphere) const {
    if (sphere.isEmpty()) return false;  // three 0.188.0: src/math/Box3.js
    // the closest point on the AABB decides; if it is inside the sphere, they intersect
    static Vector3 vector;
    clampPoint(sphere.center, vector);
    return vector.distanceToSquared(sphere.center) <= (sphere.radius * sphere.radius);
}

bool Box3::intersectsPlane(const Plane& plane) const {
    // the minimum and maximum dot products; on the same side of the plane means no intersection
    double min = 0, max = 0;
    if (plane.normal.x > 0) {
        min = plane.normal.x * this->min.x;
        max = plane.normal.x * this->max.x;
    } else {
        min = plane.normal.x * this->max.x;
        max = plane.normal.x * this->min.x;
    }
    if (plane.normal.y > 0) {
        min += plane.normal.y * this->min.y;
        max += plane.normal.y * this->max.y;
    } else {
        min += plane.normal.y * this->max.y;
        max += plane.normal.y * this->min.y;
    }
    if (plane.normal.z > 0) {
        min += plane.normal.z * this->min.z;
        max += plane.normal.z * this->max.z;
    } else {
        min += plane.normal.z * this->max.z;
        max += plane.normal.z * this->min.z;
    }
    return (min <= -plane.constant && max >= -plane.constant);
}

namespace {

// three's satForAxes: whether none of the axes separates the box (half-sizes `extents`) from the triangle.
bool satForAxes(const double* axes, size_t count, const Vector3& v0, const Vector3& v1, const Vector3& v2,
                const Vector3& extents) {
    for (size_t i = 0; i + 3 <= count; i += 3) {
        const Vector3 axis(axes[i], axes[i + 1], axes[i + 2]);
        const double r = extents.x * std::abs(axis.x) + extents.y * std::abs(axis.y) + extents.z * std::abs(axis.z);
        const double p0 = v0.dot(axis);
        const double p1 = v1.dot(axis);
        const double p2 = v2.dot(axis);
        const double high = jsMax(jsMax(p0, p1), p2);
        const double low = jsMin(jsMin(p0, p1), p2);
        if (jsMax(-high, low) > r) return false;
    }
    return true;
}

}  // namespace

bool Box3::intersectsTriangle(const Triangle& triangle) const {
    if (isEmpty()) return false;
    Vector3 center;
    getCenter(center);
    Vector3 extents;
    extents.subVectors(max, center);
    Vector3 v0, v1, v2, f0, f1, f2;
    v0.subVectors(triangle.a, center);
    v1.subVectors(triangle.b, center);
    v2.subVectors(triangle.c, center);
    f0.subVectors(v1, v0);
    f1.subVectors(v2, v1);
    f2.subVectors(v0, v2);
    const double edgeAxes[] = {0,    -f0.z, f0.y, 0,    -f1.z, f1.y, 0,    -f2.z, f2.y,
                               f0.z, 0,     -f0.x, f1.z, 0,     -f1.x, f2.z, 0,     -f2.x,
                               -f0.y, f0.x, 0,    -f1.y, f1.x,  0,    -f2.y, f2.x,  0};
    if (!satForAxes(edgeAxes, 27, v0, v1, v2, extents)) return false;
    const double faceAxes[] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
    if (!satForAxes(faceAxes, 9, v0, v1, v2, extents)) return false;
    Vector3 normal;
    normal.crossVectors(f0, f1);
    const double normalAxis[] = {normal.x, normal.y, normal.z};
    return satForAxes(normalAxis, 3, v0, v1, v2, extents);
}

Vector3& Box3::clampPoint(const Vector3& point, Vector3& target) const {
    return target.copy(point).clamp(min, max);
}

double Box3::distanceToPoint(const Vector3& point) const {
    static Vector3 vector;
    clampPoint(point, vector);
    return vector.distanceTo(point);
}

Sphere Box3::getBoundingSphere() const {
    Sphere target;
    if (isEmpty()) {
        target.makeEmpty();
        return target;
    }
    getCenter(target.center);
    static Vector3 size;
    target.radius = getSize(size).length() * 0.5;
    return target;
}

Box3& Box3::intersect(const Box3& box) {
    min.max(box.min);
    max.min(box.max);
    // ensure that a no-overlap result is fully empty, not slightly empty with finite bounds
    if (isEmpty()) makeEmpty();
    return *this;
}

Box3& Box3::unionWith(const Box3& box) {
    min.min(box.min);
    max.max(box.max);
    return *this;
}

Box3& Box3::applyMatrix4(const Matrix4& matrix) {
    // the transform of an empty box is an empty box
    if (isEmpty()) return *this;
    // Preserve all eight corners, the perspective divide, and the exact Math.min/max order.
    // The old initializer-list vector allocated for every transformed box.
    const Vector3 lo = min, hi = max;
    const auto& e = matrix.elements;
    makeEmpty();
    for (unsigned i = 0; i < 8; ++i) {
        const double x = (i & 4) ? hi.x : lo.x;
        const double y = (i & 2) ? hi.y : lo.y;
        const double z = (i & 1) ? hi.z : lo.z;
        const double w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
        const double px = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
        const double py = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
        const double pz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
        min.x = jsMin(min.x, px); min.y = jsMin(min.y, py); min.z = jsMin(min.z, pz);
        max.x = jsMax(max.x, px); max.y = jsMax(max.y, py); max.z = jsMax(max.z, pz);
    }
    return *this;
}

Box3& Box3::translate(const Vector3& offset) {
    min.add(offset);
    max.add(offset);
    return *this;
}

bool Box3::equals(const Box3& box) const {
    return box.min.equals(min) && box.max.equals(max);
}

Sphere& Sphere::set(const Vector3& center, double radius) {
    this->center.copy(center);
    this->radius = radius;
    return *this;
}

Sphere& Sphere::setFromPoints(const std::vector<Vector3>& points, const Vector3* optionalCenter) {
    if (optionalCenter != nullptr) {
        center.copy(*optionalCenter);
    } else {
        Box3 box;
        box.setFromPoints(points).getCenter(center);
    }
    double maxRadiusSq = 0;
    for (const Vector3& point : points)
        maxRadiusSq = jsMax(maxRadiusSq, center.distanceToSquared(point));
    radius = std::sqrt(maxRadiusSq);
    return *this;
}

Sphere& Sphere::copy(const Sphere& sphere) {
    center.copy(sphere.center);
    radius = sphere.radius;
    return *this;
}

bool Sphere::isEmpty() const { return radius < 0; }

Sphere& Sphere::makeEmpty() {
    center.set(0, 0, 0);
    radius = -1;
    return *this;
}

bool Sphere::containsPoint(const Vector3& point) const {
    // An empty sphere holds nothing (three 0.188.0: src/math/Sphere.js).
    return radius >= 0 && point.distanceToSquared(center) <= (radius * radius);
}

double Sphere::distanceToPoint(const Vector3& point) const {
    return point.distanceTo(center) - radius;
}

bool Sphere::intersectsSphere(const Sphere& sphere) const {
    if (isEmpty() || sphere.isEmpty()) return false;
    const double radiusSum = radius + sphere.radius;
    return sphere.center.distanceToSquared(center) <= (radiusSum * radiusSum);
}

bool Sphere::intersectsBox(const Box3& box) const { return box.intersectsSphere(*this); }

bool Sphere::intersectsPlane(const Plane& plane) const {
    return std::fabs(plane.distanceToPoint(center)) <= radius;
}

Vector3& Sphere::clampPoint(const Vector3& point, Vector3& target) const {
    const double deltaLengthSq = center.distanceToSquared(point);
    target.copy(point);
    if (deltaLengthSq > (radius * radius)) {
        target.sub(center).normalize();
        target.multiplyScalar(radius).add(center);
    }
    return target;
}

Box3 Sphere::getBoundingBox() const {
    Box3 target;
    if (isEmpty()) {
        // an empty sphere produces an empty bounding box
        target.makeEmpty();
        return target;
    }
    target.set(center, center);
    target.expandByScalar(radius);
    return target;
}

Sphere& Sphere::applyMatrix4(const Matrix4& matrix) {
    center.applyMatrix4(matrix);
    radius = radius * matrix.getMaxScaleOnAxis();
    return *this;
}

Sphere& Sphere::translate(const Vector3& offset) {
    center.add(offset);
    return *this;
}

Sphere& Sphere::expandByPoint(const Vector3& point) {
    if (isEmpty()) {
        center.copy(point);
        radius = 0;
        return *this;
    }
    static Vector3 delta;
    delta.subVectors(point, center);
    const double lengthSq = delta.lengthSq();
    if (lengthSq > (radius * radius)) {
        // the minimal sphere that still contains the point
        const double length = std::sqrt(lengthSq);
        const double grown = (length - radius) * 0.5;
        center.addScaledVector(delta, grown / length);
        radius += grown;
    }
    return *this;
}

Sphere& Sphere::unionWith(const Sphere& sphere) {
    if (sphere.isEmpty()) return *this;
    if (isEmpty()) return copy(sphere);
    if (center.equals(sphere.center)) {
        radius = jsMax(radius, sphere.radius);
    } else {
        static Vector3 offset;
        offset.subVectors(sphere.center, center).setLength(sphere.radius);
        static Vector3 point;
        expandByPoint(point.copy(sphere.center).add(offset));
        expandByPoint(point.copy(sphere.center).sub(offset));
    }
    return *this;
}

bool Sphere::equals(const Sphere& sphere) const {
    return sphere.center.equals(center) && (sphere.radius == radius);
}

Plane& Plane::set(const Vector3& normal, double constant) {
    this->normal.copy(normal);
    this->constant = constant;
    return *this;
}

Plane& Plane::setComponents(double x, double y, double z, double w) {
    normal.set(x, y, z);
    constant = w;
    return *this;
}

Plane& Plane::setFromNormalAndCoplanarPoint(const Vector3& normal, const Vector3& point) {
    this->normal.copy(normal);
    constant = -point.dot(this->normal);
    return *this;
}

Plane& Plane::setFromCoplanarPoints(const Vector3& a, const Vector3& b, const Vector3& c) {
    static Vector3 first, second;
    const Vector3 normal = first.subVectors(c, b).cross(second.subVectors(a, b)).normalize();
    return setFromNormalAndCoplanarPoint(normal, a);
}

Plane& Plane::copy(const Plane& plane) {
    normal.copy(plane.normal);
    constant = plane.constant;
    return *this;
}

Plane& Plane::normalize() {
    // will divide by zero if the plane is invalid
    const double inverseNormalLength = 1.0 / normal.length();
    normal.multiplyScalar(inverseNormalLength);
    constant *= inverseNormalLength;
    return *this;
}

Plane& Plane::negate() {
    constant *= -1;
    normal.negate();
    return *this;
}

double Plane::distanceToPoint(const Vector3& point) const {
    TN_TRACE_OPERATION();
    return normal.x * point.x + normal.y * point.y + normal.z * point.z + constant;
}

double Plane::distanceToSphere(const Sphere& sphere) const {
    return distanceToPoint(sphere.center) - sphere.radius;
}

Vector3& Plane::projectPoint(const Vector3& point, Vector3& target) const {
    return target.copy(point).addScaledVector(normal, -distanceToPoint(point));
}

bool Plane::intersectsBox(const Box3& box) const { return box.intersectsPlane(*this); }

bool Plane::intersectsSphere(const Sphere& sphere) const { return sphere.intersectsPlane(*this); }

bool Plane::intersectLine(const Line3& line, Vector3& target, bool clampToLine) const {
    Vector3 direction;
    line.delta(direction);
    const double denominator = normal.dot(direction);
    if (denominator == 0) {
        // the line is coplanar: its start is the answer, else three answers null
        if (distanceToPoint(line.start) == 0) {
            target.copy(line.start);
            return true;
        }
        return false;
    }
    const double t = -(line.start.dot(normal) + constant) / denominator;
    if (clampToLine && (t < 0 || t > 1)) return false;
    target.copy(line.start).addScaledVector(direction, t);
    return true;
}

bool Plane::intersectsLine(const Line3& line) const {
    TN_TRACE_OPERATION();
    const double startSign = distanceToPoint(line.start);
    const double endSign = distanceToPoint(line.end);
    return (startSign < 0 && endSign > 0) || (endSign < 0 && startSign > 0);
}

Vector3& Plane::coplanarPoint(Vector3& target) const {
    return target.copy(normal).multiplyScalar(-constant);
}

Plane& Plane::applyMatrix4(const Matrix4& matrix) {
    static Matrix3 normalMatrix;
    normalMatrix.getNormalMatrix(matrix);
    static Vector3 referencePoint;
    coplanarPoint(referencePoint).applyMatrix4(matrix);
    const Vector3 normal = this->normal.applyMatrix3(normalMatrix).normalize();
    constant = -referencePoint.dot(normal);
    return *this;
}

Plane& Plane::translate(const Vector3& offset) {
    constant -= offset.dot(normal);
    return *this;
}

bool Plane::equals(const Plane& plane) const {
    TN_TRACE_OPERATION();
    return plane.normal.equals(normal) && (plane.constant == constant);
}

Ray& Ray::set(const Vector3& origin, const Vector3& direction) {
    this->origin.copy(origin);
    this->direction.copy(direction);
    return *this;
}

Ray& Ray::copy(const Ray& ray) {
    origin.copy(ray.origin);
    direction.copy(ray.direction);
    return *this;
}

Vector3& Ray::at(double t, Vector3& target) const {
    return target.copy(origin).addScaledVector(direction, t);
}

Ray& Ray::lookAt(const Vector3& v) {
    direction.copy(v).sub(origin).normalize();
    return *this;
}

Ray& Ray::recast(double t) {
    static Vector3 vector;
    origin.copy(at(t, vector));
    return *this;
}

Vector3& Ray::closestPointToPoint(const Vector3& point, Vector3& target) const {
    target.subVectors(point, origin);
    const double directionDistance = target.dot(direction);
    if (directionDistance < 0) return target.copy(origin);
    return target.copy(origin).addScaledVector(direction, directionDistance);
}

double Ray::distanceToPoint(const Vector3& point) const {
    return std::sqrt(distanceSqToPoint(point));
}

double Ray::distanceSqToPoint(const Vector3& point) const {
    static Vector3 vector;
    const double directionDistance = vector.subVectors(point, origin).dot(direction);
    // the point is behind the ray
    if (directionDistance < 0) return origin.distanceToSquared(point);
    vector.copy(origin).addScaledVector(direction, directionDistance);
    return vector.distanceToSquared(point);
}

double Ray::distanceSqToSegment(const Vector3& v0, const Vector3& v1, Vector3* pointOnRay,
                                Vector3* pointOnSegment) const {
    TN_TRACE_OPERATION();
    // from https://github.com/pmjoniak/GeometricTools GteDistRaySegment.h
    static Vector3 segCenter, segDir, diff;
    segCenter.copy(v0).add(v1).multiplyScalar(0.5);
    segDir.copy(v1).sub(v0).normalize();
    diff.copy(origin).sub(segCenter);
    const double segExtent = v0.distanceTo(v1) * 0.5;
    const double a01 = -direction.dot(segDir);
    const double b0 = diff.dot(direction);
    const double b1 = -diff.dot(segDir);
    const double c = diff.lengthSq();
    const double det = std::fabs(1 - a01 * a01);
    double s0, s1, sqrDist;
    if (det > 0) {
        // the ray and the segment are not parallel
        s0 = a01 * b1 - b0;
        s1 = a01 * b0 - b1;
        const double extDet = segExtent * det;
        if (s0 >= 0) {
            if (s1 >= -extDet) {
                if (s1 <= extDet) {
                    // region 0: the minimum is interior to both the ray and the segment
                    const double invDet = 1 / det;
                    s0 *= invDet;
                    s1 *= invDet;
                    sqrDist = s0 * (s0 + a01 * s1 + 2 * b0) + s1 * (a01 * s0 + s1 + 2 * b1) + c;
                } else {
                    // region 1
                    s1 = segExtent;
                    s0 = jsMax(0, -(a01 * s1 + b0));
                    sqrDist = -s0 * s0 + s1 * (s1 + 2 * b1) + c;
                }
            } else {
                // region 5
                s1 = -segExtent;
                s0 = jsMax(0, -(a01 * s1 + b0));
                sqrDist = -s0 * s0 + s1 * (s1 + 2 * b1) + c;
            }
        } else {
            if (s1 <= -extDet) {
                // region 4
                s0 = jsMax(0, -(-a01 * segExtent + b0));
                s1 = (s0 > 0) ? -segExtent : jsMin(jsMax(-segExtent, -b1), segExtent);
                sqrDist = -s0 * s0 + s1 * (s1 + 2 * b1) + c;
            } else if (s1 <= extDet) {
                // region 3
                s0 = 0;
                s1 = jsMin(jsMax(-segExtent, -b1), segExtent);
                sqrDist = s1 * (s1 + 2 * b1) + c;
            } else {
                // region 2
                s0 = jsMax(0, -(a01 * segExtent + b0));
                s1 = (s0 > 0) ? segExtent : jsMin(jsMax(-segExtent, -b1), segExtent);
                sqrDist = -s0 * s0 + s1 * (s1 + 2 * b1) + c;
            }
        }
    } else {
        // the ray and the segment are parallel
        s1 = (a01 > 0) ? -segExtent : segExtent;
        s0 = jsMax(0, -(a01 * s1 + b0));
        sqrDist = -s0 * s0 + s1 * (s1 + 2 * b1) + c;
    }
    if (pointOnRay != nullptr) pointOnRay->copy(origin).addScaledVector(direction, s0);
    if (pointOnSegment != nullptr) pointOnSegment->copy(segCenter).addScaledVector(segDir, s1);
    return sqrDist;
}

bool Ray::intersectSphere(const Sphere& sphere, Vector3& target) const {
    static Vector3 vector;
    vector.subVectors(sphere.center, origin);
    const double tca = vector.dot(direction);
    const double d2 = vector.dot(vector) - tca * tca;
    const double radius2 = sphere.radius * sphere.radius;
    if (d2 > radius2) return false;
    const double thc = std::sqrt(radius2 - d2);
    // t0 is the entrance on the front of the sphere, t1 the exit on the back
    const double t0 = tca - thc;
    const double t1 = tca + thc;
    // t1 behind the ray is a miss
    if (t1 < 0) return false;
    // t0 behind the ray means the origin is inside, so answer the exit point
    if (t0 < 0) {
        at(t1, target);
        return true;
    }
    at(t0, target);
    return true;
}

bool Ray::intersectsSphere(const Sphere& sphere) const {
    if (sphere.radius < 0) return false;  // an empty sphere never intersects, see three #31187
    return distanceSqToPoint(sphere.center) <= (sphere.radius * sphere.radius);
}

bool Ray::distanceToPlane(const Plane& plane, double& distance) const {
    TN_TRACE_OPERATION();
    const double denominator = plane.normal.dot(direction);
    if (denominator == 0) {
        // the ray is coplanar, so the origin is the answer
        if (plane.distanceToPoint(origin) == 0) {
            distance = 0;
            return true;
        }
        return false;
    }
    const double t = -(origin.dot(plane.normal) + plane.constant) / denominator;
    // no intersection when the ray never reaches the plane
    if (t < 0) return false;
    distance = t;
    return true;
}

bool Ray::intersectPlane(const Plane& plane, Vector3& target) const {
    double distance = 0;
    if (!distanceToPlane(plane, distance)) return false;
    at(distance, target);
    return true;
}

bool Ray::intersectsPlane(const Plane& plane) const {
    TN_TRACE_OPERATION();
    // check whether the ray lies on the plane first
    const double distToPoint = plane.distanceToPoint(origin);
    if (distToPoint == 0) return true;
    const double denominator = plane.normal.dot(direction);
    if (denominator * distToPoint < 0) return true;
    // the origin is behind the plane and pointing away from it
    return false;
}

bool Ray::intersectBox(const Box3& box, Vector3& target) const {
    double tmin, tmax, tymin, tymax, tzmin, tzmax;
    const double invdirx = 1 / direction.x,
                 invdiry = 1 / direction.y,
                 invdirz = 1 / direction.z;
    const Vector3& start = origin;
    if (invdirx >= 0) {
        tmin = (box.min.x - start.x) * invdirx;
        tmax = (box.max.x - start.x) * invdirx;
    } else {
        tmin = (box.max.x - start.x) * invdirx;
        tmax = (box.min.x - start.x) * invdirx;
    }
    if (invdiry >= 0) {
        tymin = (box.min.y - start.y) * invdiry;
        tymax = (box.max.y - start.y) * invdiry;
    } else {
        tymin = (box.max.y - start.y) * invdiry;
        tymax = (box.min.y - start.y) * invdiry;
    }
    if ((tmin > tymax) || (tymin > tmax)) return false;
    if (tymin > tmin || std::isnan(tmin)) tmin = tymin;
    if (tymax < tmax || std::isnan(tmax)) tmax = tymax;
    if (invdirz >= 0) {
        tzmin = (box.min.z - start.z) * invdirz;
        tzmax = (box.max.z - start.z) * invdirz;
    } else {
        tzmin = (box.max.z - start.z) * invdirz;
        tzmax = (box.min.z - start.z) * invdirz;
    }
    if ((tmin > tzmax) || (tzmin > tmax)) return false;
    if (tzmin > tmin || tmin != tmin) tmin = tzmin;
    if (tzmax < tmax || tmax != tmax) tmax = tzmax;
    // the point closest to the ray, on its positive side
    if (tmax < 0) return false;
    at(tmin >= 0 ? tmin : tmax, target);
    return true;
}

bool Ray::intersectsBox(const Box3& box) const {
    static Vector3 vector;
    return intersectBox(box, vector);
}

bool Ray::intersectTriangle(const Vector3& a, const Vector3& b, const Vector3& c, bool backfaceCulling,
                            Vector3& target) const {
    TN_TRACE_OPERATION();
    // Watertight ray/triangle intersection, three r187 src/math/Ray.js:538-662: Woop, Benthin, Wald,
    // "Watertight Ray/Triangle Intersection", JCGT vol. 2 no. 1 (2013), Appendix A. A shared edge
    // evaluates identically for both adjacent triangles, so a ray cannot fall between them.
    const double dx = direction.x;
    const double dy = direction.y;
    const double dz = direction.z;
    // triangle vertices relative to the ray origin
    const double aox = a.x - origin.x, aoy = a.y - origin.y, aoz = a.z - origin.z;
    const double box = b.x - origin.x, boy = b.y - origin.y, boz = b.z - origin.z;
    const double cox = c.x - origin.x, coy = c.y - origin.y, coz = c.z - origin.z;
    // the axis of the maximal direction component is the projection axis (kz); kx and ky swap
    // when that component is negative, to preserve the winding order of triangles
    const double adx = std::fabs(dx), ady = std::fabs(dy), adz = std::fabs(dz);
    double dkx = 0, dky = 0, dkz = 0;
    double akx = 0, aky = 0, akz = 0, bkx = 0, bky = 0, bkz = 0, ckx = 0, cky = 0, ckz = 0;
    if (adx >= ady && adx >= adz) {
        dkz = dx; akz = aox; bkz = box; ckz = cox;
        if (dx >= 0) {
            dkx = dy; dky = dz;
            akx = aoy; aky = aoz; bkx = boy; bky = boz; ckx = coy; cky = coz;
        } else {
            dkx = dz; dky = dy;
            akx = aoz; aky = aoy; bkx = boz; bky = boy; ckx = coz; cky = coy;
        }
    } else if (ady >= adz) {
        dkz = dy; akz = aoy; bkz = boy; ckz = coy;
        if (dy >= 0) {
            dkx = dz; dky = dx;
            akx = aoz; aky = aox; bkx = boz; bky = box; ckx = coz; cky = cox;
        } else {
            dkx = dx; dky = dz;
            akx = aox; aky = aoz; bkx = box; bky = boz; ckx = cox; cky = coz;
        }
    } else {
        dkz = dz; akz = aoz; bkz = boz; ckz = coz;
        if (dz >= 0) {
            dkx = dx; dky = dy;
            akx = aox; aky = aoy; bkx = box; bky = boy; ckx = cox; cky = coy;
        } else {
            dkx = dy; dky = dx;
            akx = aoy; aky = aox; bkx = boy; bky = box; ckx = coy; cky = cox;
        }
    }
    // a zero direction has no maximal axis and cannot intersect
    if (dkz == 0) return false;
    // shear constants that align the ray with the +kz axis
    const double sx = dkx / dkz, sy = dky / dkz, sz = 1 / dkz;
    // sheared and scaled vertices
    const double ax = akx - sx * akz, ay = aky - sy * akz;
    const double bx = bkx - sx * bkz, by = bky - sy * bkz;
    const double cx = ckx - sx * ckz, cy = cky - sy * ckz;
    // scaled barycentric coordinates (signed edge functions)
    const double u = cx * by - cy * bx;
    const double v = ax * cy - ay * cx;
    const double w = bx * ay - by * ax;
    if (backfaceCulling) {
        if (u < 0 || v < 0 || w < 0) return false;
    } else if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) {
        return false;
    }
    const double det = u + v + w;
    // ray is co-planar with the triangle
    if (det == 0) return false;
    // scaled hit distance; t = tScaled / det must lie in front of the origin
    const double tScaled = sz * (u * akz + v * bkz + w * ckz);
    if (det > 0 ? tScaled < 0 : tScaled > 0) return false;
    at(tScaled / det, target);
    return true;
}

Ray& Ray::applyMatrix4(const Matrix4& matrix4) {
    origin.applyMatrix4(matrix4);
    direction.transformDirection(matrix4);
    return *this;
}

bool Ray::equals(const Ray& ray) const {
    TN_TRACE_OPERATION();
    return ray.origin.equals(origin) && ray.direction.equals(direction);
}

Frustum& Frustum::set(const Plane& p0, const Plane& p1, const Plane& p2, const Plane& p3,
                      const Plane& p4, const Plane& p5) {
    planes[0].copy(p0);
    planes[1].copy(p1);
    planes[2].copy(p2);
    planes[3].copy(p3);
    planes[4].copy(p4);
    planes[5].copy(p5);
    return *this;
}

Frustum& Frustum::copy(const Frustum& frustum) {
    for (size_t i = 0; i < 6; i++) planes[i].copy(frustum.planes[i]);
    return *this;
}

Frustum& Frustum::setFromProjectionMatrix(const Matrix4& m, CoordinateSystem coordinateSystem,
                                         bool reversedDepth) {
    const double* me = m.elements.data();
    const double me0 = me[0], me1 = me[1], me2 = me[2], me3 = me[3];
    const double me4 = me[4], me5 = me[5], me6 = me[6], me7 = me[7];
    const double me8 = me[8], me9 = me[9], me10 = me[10], me11 = me[11];
    const double me12 = me[12], me13 = me[13], me14 = me[14], me15 = me[15];
    planes[0].setComponents(me3 - me0, me7 - me4, me11 - me8, me15 - me12).normalize();
    planes[1].setComponents(me3 + me0, me7 + me4, me11 + me8, me15 + me12).normalize();
    planes[2].setComponents(me3 + me1, me7 + me5, me11 + me9, me15 + me13).normalize();
    planes[3].setComponents(me3 - me1, me7 - me5, me11 - me9, me15 - me13).normalize();
    if (reversedDepth) {
        planes[4].setComponents(me2, me6, me10, me14).normalize();  // far
        planes[5].setComponents(me3 - me2, me7 - me6, me11 - me10, me15 - me14).normalize();  // near
    } else {
        planes[4].setComponents(me3 - me2, me7 - me6, me11 - me10, me15 - me14).normalize();  // far
        if (coordinateSystem == CoordinateSystem::WebGL) {
            planes[5].setComponents(me3 + me2, me7 + me6, me11 + me10, me15 + me14).normalize();  // near
        } else {
            planes[5].setComponents(me2, me6, me10, me14).normalize();  // near
        }
    }
    return *this;
}

bool Frustum::intersectsSphere(const Sphere& sphere) const {
    const Vector3& center = sphere.center;
    const double negRadius = -sphere.radius;
    for (const Plane& plane : planes)
        if (plane.distanceToPoint(center) < negRadius) return false;
    return true;
}

// ---------------------------------------------------------------------------------- Line3

Line3& Line3::set(const Vector3& start, const Vector3& end) {
    this->start.copy(start);
    this->end.copy(end);
    return *this;
}

Line3& Line3::copy(const Line3& line) {
    start.copy(line.start);
    end.copy(line.end);
    return *this;
}

Vector3& Line3::getCenter(Vector3& target) const { return target.addVectors(start, end).multiplyScalar(0.5); }

Vector3& Line3::delta(Vector3& target) const { return target.subVectors(end, start); }

double Line3::distanceSq() const {
    TN_TRACE_OPERATION();
    return start.distanceToSquared(end);
}

double Line3::distance() const {
    TN_TRACE_OPERATION();
    return start.distanceTo(end);
}

Vector3& Line3::at(double t, Vector3& target) const { return delta(target).multiplyScalar(t).add(start); }

double Line3::closestPointToPointParameter(const Vector3& point, bool clampToLine) const {
    TN_TRACE_OPERATION();
    Vector3 startP, startEnd;
    startP.subVectors(point, start);
    startEnd.subVectors(end, start);
    const double startEnd2 = startEnd.dot(startEnd);
    if (startEnd2 == 0) return 0;
    double t = startEnd.dot(startP) / startEnd2;
    if (clampToLine) t = clamp(t, 0, 1);
    return t;
}

Vector3& Line3::closestPointToPoint(const Vector3& point, bool clampToLine, Vector3& target) const {
    const double t = closestPointToPointParameter(point, clampToLine);
    return delta(target).multiplyScalar(t).add(start);
}

double Line3::distanceSqToLine3(const Line3& line, Vector3& c1, Vector3& c2) const {
    TN_TRACE_OPERATION();
    // from Real-Time Collision Detection by Christer Ericson, chapter 5.1.9, as three ports it
    const double epsilon = 1e-8 * 1e-8;  // squared, because it is compared with squared lengths
    double s = 0, t = 0;
    const Vector3& p1 = start;
    const Vector3& p2 = line.start;
    const Vector3& q1 = end;
    const Vector3& q2 = line.end;
    Vector3 d1, d2, r;
    d1.subVectors(q1, p1);
    d2.subVectors(q2, p2);
    r.subVectors(p1, p2);
    const double a = d1.dot(d1);
    const double e = d2.dot(d2);
    const double f = d2.dot(r);
    if (a <= epsilon && e <= epsilon) {
        c1.copy(p1);
        c2.copy(p2);
        return c1.distanceToSquared(c2);
    }
    if (a <= epsilon) {
        s = 0;
        t = clamp(f / e, 0, 1);
    } else {
        const double c = d1.dot(r);
        if (e <= epsilon) {
            t = 0;
            s = clamp(-c / a, 0, 1);
        } else {
            const double b = d1.dot(d2);
            const double denom = a * e - b * b;
            s = denom != 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
            t = (b * s + f) / e;
            if (t < 0) {
                t = 0;
                s = clamp(-c / a, 0, 1);
            } else if (t > 1) {
                t = 1;
                s = clamp((b - c) / a, 0, 1);
            }
        }
    }
    c1.copy(p1).addScaledVector(d1, s);
    c2.copy(p2).addScaledVector(d2, t);
    return c1.distanceToSquared(c2);
}

Line3& Line3::applyMatrix4(const Matrix4& matrix) {
    start.applyMatrix4(matrix);
    end.applyMatrix4(matrix);
    return *this;
}

bool Line3::equals(const Line3& line) const {
    TN_TRACE_OPERATION();
    return line.start.equals(start) && line.end.equals(end);
}

// -------------------------------------------------------------------------------- Triangle

Vector3& Triangle::getNormal(const Vector3& a, const Vector3& b, const Vector3& c, Vector3& target) {
    Vector3 v0;
    target.subVectors(c, b);
    v0.subVectors(a, b);
    target.cross(v0);
    const double targetLengthSq = target.lengthSq();
    if (targetLengthSq > 0) return target.multiplyScalar(1 / std::sqrt(targetLengthSq));
    return target.set(0, 0, 0);
}

bool Triangle::getBarycoord(const Vector3& point, const Vector3& a, const Vector3& b, const Vector3& c,
                            Vector3& target) {
    Vector3 v0, v1, v2;
    v0.subVectors(c, a);
    v1.subVectors(b, a);
    v2.subVectors(point, a);
    const double dot00 = v0.dot(v0);
    const double dot01 = v0.dot(v1);
    const double dot02 = v0.dot(v2);
    const double dot11 = v1.dot(v1);
    const double dot12 = v1.dot(v2);
    const double denom = dot00 * dot11 - dot01 * dot01;
    if (denom == 0) {  // collinear or singular triangle
        target.set(0, 0, 0);
        return false;
    }
    const double invDenom = 1 / denom;
    const double u = (dot11 * dot02 - dot01 * dot12) * invDenom;
    const double v = (dot00 * dot12 - dot01 * dot02) * invDenom;
    target.set(1 - u - v, v, u);
    return true;
}

bool Triangle::containsPoint(const Vector3& point, const Vector3& a, const Vector3& b, const Vector3& c) {
    Vector3 barycoord;
    if (!getBarycoord(point, a, b, c, barycoord)) return false;
    return barycoord.x >= 0 && barycoord.y >= 0 && (barycoord.x + barycoord.y) <= 1;
}

bool Triangle::isFrontFacing(const Vector3& a, const Vector3& b, const Vector3& c, const Vector3& direction) {
    Vector3 v0, v1;
    v0.subVectors(c, b);
    v1.subVectors(a, b);
    return v0.cross(v1).dot(direction) < 0;
}

Triangle& Triangle::set(const Vector3& a, const Vector3& b, const Vector3& c) {
    this->a.copy(a);
    this->b.copy(b);
    this->c.copy(c);
    return *this;
}

Triangle& Triangle::copy(const Triangle& triangle) {
    a.copy(triangle.a);
    b.copy(triangle.b);
    c.copy(triangle.c);
    return *this;
}

double Triangle::getArea() const {
    TN_TRACE_OPERATION();
    Vector3 v0, v1;
    v0.subVectors(c, b);
    v1.subVectors(a, b);
    return v0.cross(v1).length() * 0.5;
}

Vector3& Triangle::getMidpoint(Vector3& target) const {
    return target.addVectors(a, b).add(c).multiplyScalar(1.0 / 3.0);
}

Vector3& Triangle::getNormal(Vector3& target) const { return getNormal(a, b, c, target); }

Plane& Triangle::getPlane(Plane& target) const { return target.setFromCoplanarPoints(a, b, c); }

bool Triangle::getBarycoord(const Vector3& point, Vector3& target) const {
    TN_TRACE_OPERATION();
    return getBarycoord(point, a, b, c, target);
}

bool Triangle::containsPoint(const Vector3& point) const {
    TN_TRACE_OPERATION();
    return containsPoint(point, a, b, c);
}

bool Triangle::isFrontFacing(const Vector3& direction) const {
    TN_TRACE_OPERATION();
    return isFrontFacing(a, b, c, direction);
}

bool Triangle::intersectsBox(const Box3& box) const { return box.intersectsTriangle(*this); }

Vector3& Triangle::closestPointToPoint(const Vector3& p, Vector3& target) const {
    Vector3 vab, vac, vbc, vap, vbp, vcp;
    vab.subVectors(b, a);
    vac.subVectors(c, a);
    vap.subVectors(p, a);
    const double d1 = vab.dot(vap);
    const double d2 = vac.dot(vap);
    if (d1 <= 0 && d2 <= 0) return target.copy(a);  // vertex region of A
    vbp.subVectors(p, b);
    const double d3 = vab.dot(vbp);
    const double d4 = vac.dot(vbp);
    if (d3 >= 0 && d4 <= d3) return target.copy(b);  // vertex region of B
    const double vc = d1 * d4 - d3 * d2;
    // d1 - d3 is the squared length of AB, so a region with coincident a and b is skipped, as in three
    if (vc <= 0 && d1 >= 0 && d3 <= 0 && d1 - d3 > 0) {
        const double v = d1 / (d1 - d3);
        return target.copy(a).addScaledVector(vab, v);  // edge region of AB
    }
    vcp.subVectors(p, c);
    const double d5 = vab.dot(vcp);
    const double d6 = vac.dot(vcp);
    if (d6 >= 0 && d5 <= d6) return target.copy(c);  // vertex region of C
    const double vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
        const double w = d2 / (d2 - d6);
        return target.copy(a).addScaledVector(vac, w);  // edge region of AC
    }
    const double va = d3 * d6 - d5 * d4;
    if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
        vbc.subVectors(c, b);
        const double w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return target.copy(b).addScaledVector(vbc, w);  // edge region of BC
    }
    const double denom = 1 / (va + vb + vc);  // face region
    const double v = vb * denom;
    const double w = vc * denom;
    return target.copy(a).addScaledVector(vab, v).addScaledVector(vac, w);
}

bool Triangle::equals(const Triangle& triangle) const {
    TN_TRACE_OPERATION();
    return triangle.a.equals(a) && triangle.b.equals(b) && triangle.c.equals(c);
}

SphericalHarmonics3& SphericalHarmonics3::set(const std::array<const Vector3*, 9>& vectors, unsigned sourceMissing) {
    TN_TRACE_OPERATION();
    for (size_t i = 0; i < coefficients.size(); ++i) {
        if (!vectors[i]) throw std::invalid_argument("SphericalHarmonics3.set requires nine Vector3 coefficients");
        const auto shift = 3 * i;
        unsigned lanes = (sourceMissing >> shift) & 7u;
        // A reordered list can read a coefficient that an earlier copy just changed.
        for (size_t j = 0; j < coefficients.size(); ++j) {
            if (vectors[i] == &coefficients[j]) {
                lanes = (missing >> (3 * j)) & 7u;
                break;
            }
        }
        coefficients[i].copy(*vectors[i]);
        missing = (missing & ~(7u << shift)) | (lanes << shift);
    }
    return *this;
}

SphericalHarmonics3& SphericalHarmonics3::zero() {
    TN_TRACE_OPERATION();
    missing = 0;
    for (auto& c : coefficients) c.set(0, 0, 0);
    return *this;
}

std::array<double, 9> SphericalHarmonics3::getBasisAt(const Vector3& n) {
    const double x = n.x, y = n.y, z = n.z;
    return {0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y,
            1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)};
}

namespace {
Vector3& evaluateSH(const SphericalHarmonics3& sh, const std::array<double, 9>& weights, Vector3& target) {
    target.copy(sh.coefficients[0]).multiplyScalar(weights[0]);
    for (size_t i = 1; i < weights.size(); ++i) target.addScaledVector(sh.coefficients[i], weights[i]);
    return target;
}
}  // namespace

Vector3& SphericalHarmonics3::getAt(const Vector3& n, Vector3& target) const {
    TN_TRACE_OPERATION();
    const double x = n.x, y = n.y, z = n.z;
    // r188 getAt groups the quadratic products differently from the static basis helper.
    return evaluateSH(*this, {0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x,
                              1.092548 * (x * y), 1.092548 * (y * z), 0.315392 * (3 * z * z - 1),
                              1.092548 * (x * z), 0.546274 * (x * x - y * y)}, target);
}

Vector3& SphericalHarmonics3::getIrradianceAt(const Vector3& n, Vector3& target) const {
    TN_TRACE_OPERATION();
    const double x = n.x, y = n.y, z = n.z;
    return evaluateSH(*this, {0.886227, 1.023328 * y, 1.023328 * z, 1.023328 * x,
                              0.858086 * x * y, 0.858086 * y * z, 0.743125 * z * z - 0.247708,
                              0.858086 * x * z, 0.429043 * (x * x - y * y)}, target);
}

SphericalHarmonics3& SphericalHarmonics3::add(const SphericalHarmonics3& other) {
    TN_TRACE_OPERATION();
    missing = 0;
    for (size_t i = 0; i < coefficients.size(); ++i) coefficients[i].add(other.coefficients[i]);
    return *this;
}

SphericalHarmonics3& SphericalHarmonics3::addScaledSH(const SphericalHarmonics3& other, double factor) {
    TN_TRACE_OPERATION();
    missing = 0;
    for (size_t i = 0; i < coefficients.size(); ++i) coefficients[i].addScaledVector(other.coefficients[i], factor);
    return *this;
}

SphericalHarmonics3& SphericalHarmonics3::scale(double factor) {
    TN_TRACE_OPERATION();
    missing = 0;
    for (auto& c : coefficients) c.multiplyScalar(factor);
    return *this;
}

SphericalHarmonics3& SphericalHarmonics3::lerp(const SphericalHarmonics3& other, double alpha) {
    TN_TRACE_OPERATION();
    missing = 0;
    for (size_t i = 0; i < coefficients.size(); ++i) coefficients[i].lerp(other.coefficients[i], alpha);
    return *this;
}

bool SphericalHarmonics3::equals(const SphericalHarmonics3& other) const {
    TN_TRACE_OPERATION();
    const auto a = toArray(), b = other.toArray();
    for (size_t i = 0; i < a.size(); ++i) {
        if (a[i] == b[i]) continue;
        if (!(missing & other.missing & (1u << i)) || !std::isnan(a[i]) || !std::isnan(b[i])) return false;
    }
    return true;
}

SphericalHarmonics3& SphericalHarmonics3::copy(const SphericalHarmonics3& other) {
    TN_TRACE_OPERATION();
    missing = other.missing;
    coefficients = other.coefficients;
    return *this;
}

SphericalHarmonics3 SphericalHarmonics3::clone() const {
    TN_TRACE_OPERATION();
    return *this;
}

SphericalHarmonics3& SphericalHarmonics3::fromArray(const double* values, size_t count, double offset) {
    TN_TRACE_OPERATION();
    missing = 0;
    for (size_t i = 0; i < coefficients.size(); ++i) {
        double lanes[3];
        for (unsigned j = 0; j < 3; ++j) {
            const double index = offset + i * 3 + j;
            if (index >= 0 && index < static_cast<double>(count) && std::floor(index) == index)
                lanes[j] = values[static_cast<size_t>(index)];
            else {
                missing |= 1u << (i * 3 + j);
                lanes[j] = std::numeric_limits<double>::quiet_NaN();
            }
        }
        coefficients[i].fromArray(lanes);
    }
    return *this;
}

std::array<double, 27> SphericalHarmonics3::toArray() const {
    TN_TRACE_OPERATION();
    std::array<double, 27> out{};
    for (size_t i = 0; i < coefficients.size(); ++i) {
        out[3 * i] = coefficients[i].x;
        out[3 * i + 1] = coefficients[i].y;
        out[3 * i + 2] = coefficients[i].z;
    }
    return out;
}

// ------------------------------------------------------------------ Spherical, Cylindrical

Spherical Spherical::clone() const {
    TN_TRACE_OPERATION();
    return *this;
}

Spherical& Spherical::setFromVector3(const Vector3& v) {
    TN_TRACE_OPERATION();
    return setFromCartesianCoords(v.x, v.y, v.z);
}

Spherical& Spherical::set(double radius, double phi, double theta) {
    TN_TRACE_OPERATION();
    this->radius = radius;
    this->phi = phi;
    this->theta = theta;
    return *this;
}

Spherical& Spherical::copy(const Spherical& other) {
    TN_TRACE_OPERATION();
    return set(other.radius, other.phi, other.theta);
}

Spherical& Spherical::makeSafe() {
    TN_TRACE_OPERATION();
    const double eps = 0.000001;
    phi = clamp(phi, eps, PI - eps);
    return *this;
}

Spherical& Spherical::setFromCartesianCoords(double x, double y, double z) {
    TN_TRACE_OPERATION();
    radius = std::sqrt(x * x + y * y + z * z);
    if (radius == 0) {
        theta = 0;
        phi = 0;
    } else {
        theta = ieee754::atan2(x, z);
        phi = ieee754::acos(clamp(y / radius, -1, 1));
    }
    return *this;
}

Cylindrical Cylindrical::clone() const {
    TN_TRACE_OPERATION();
    return *this;
}

Cylindrical& Cylindrical::setFromVector3(const Vector3& v) {
    TN_TRACE_OPERATION();
    return setFromCartesianCoords(v.x, v.y, v.z);
}

Cylindrical& Cylindrical::set(double radius, double theta, double y) {
    TN_TRACE_OPERATION();
    this->radius = radius;
    this->theta = theta;
    this->y = y;
    return *this;
}

Cylindrical& Cylindrical::copy(const Cylindrical& other) {
    TN_TRACE_OPERATION();
    return set(other.radius, other.theta, other.y);
}

Cylindrical& Cylindrical::setFromCartesianCoords(double x, double y, double z) {
    TN_TRACE_OPERATION();
    radius = std::sqrt(x * x + z * z);
    theta = ieee754::atan2(x, z);
    this->y = y;
    return *this;
}

bool Frustum::intersectsBox(const Box3& box) const {
    Vector3 corner;
    for (const Plane& plane : planes) {
        // the corner at the maximum distance from this plane
        corner.x = plane.normal.x > 0 ? box.max.x : box.min.x;
        corner.y = plane.normal.y > 0 ? box.max.y : box.min.y;
        corner.z = plane.normal.z > 0 ? box.max.z : box.min.z;
        if (plane.distanceToPoint(corner) < 0) return false;
    }
    return true;
}

bool Frustum::containsPoint(const Vector3& point) const {
    TN_TRACE_OPERATION();
    for (const Plane& plane : planes)
        if (plane.distanceToPoint(point) < 0) return false;
    return true;
}

}  // namespace tn::engine
