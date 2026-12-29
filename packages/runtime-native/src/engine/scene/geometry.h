#pragma once

// BufferAttribute and BufferGeometry, ported from three@0.185.1 src/core/BufferAttribute.js and
// src/core/BufferGeometry.js.
//
// Ownership: the attribute's `array` is a tn::engine::BufferStore held by std::shared_ptr, the same
// storage PRD-504 defined. `needsUpdate`, `version`, `addUpdateRange`, `clearUpdateRanges` and
// `updateRanges` are the store's, so the renderer's GeometryCache uploads from that store by its
// version and never a copy. A fixture or a caller reads the same bytes the renderer would.
//
// Not ported, and why:
//   - Interleaved/Instanced/GL/Float16 buffer attributes: no native backend consumes them yet
//     (PRD-508 phase 3).
//   - `onUpload`/`onUploadCallback`, `toJSON`, `clone` and `dispose`: a callback, a serializer and a
//     GPU lifecycle that belong to the renderer (PRD-514), not the object model.
//   - BufferGeometry's `lookAt`, `applyQuaternion`, `toJSON`: a serializer or a call the caller can write.

#include "engine/foundation/buffers.h"
#include "engine/scene/object3d.h"
#include "engine/foundation/uuid.h"
#include "engine/foundation/math/Matrix.h"
#include "engine/foundation/math/Primitives.h"
#include "engine/foundation/math/Vector.h"

#include <atomic>
#include <array>
#include <cstdint>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <vector>

namespace tn::engine {

/** ECMAScript Number::toString(10): how a JS number prints, as JSON.stringify writes it. */
std::string jsNumber(double value);

/** three's BufferAttribute. The data lives in `store`; `itemSize` groups it per vertex. */
class BufferAttribute : public EventDispatcher {
public:
    BufferAttribute(Scalar scalar, uint64_t count, int itemSize, bool normalized = false);

    /** Values rounded to `scalar` on the way in, as a typed-array constructor does in three. */
    static std::shared_ptr<BufferAttribute> fromDoubles(Scalar scalar, const std::vector<double>& values,
                                                        int itemSize, bool normalized = false);
    /** A `Float32BufferAttribute` from values computed in binary64, rounded to float on the way in. */
    static std::shared_ptr<BufferAttribute> fromFloats(const std::vector<double>& values, int itemSize,
                                                       bool normalized = false);
    /** A `Uint16BufferAttribute` or `Uint32BufferAttribute`, chosen by three's arrayNeedsUint32. */
    static std::shared_ptr<BufferAttribute> fromIndices(const std::vector<uint32_t>& values);
    static std::shared_ptr<BufferAttribute> fromIndexNumbers(const std::vector<double>& values);

    std::shared_ptr<BufferStore> store;
    int itemSize = 1;
    // A missing JS width still needs a positive native stride. Assigning the width later
    // enables component access but leaves the original NaN count until count is written.
    bool omittedItemSize = false;
    bool nanCount = false;
    bool normalized = false;
    uint32_t usage = 35044;  // StaticDrawUsage
    uint32_t gpuType = 1015;  // FloatType
    std::string name;
    uint64_t id = 0;
    /** three's InstancedBufferAttribute: read once per instance (meshPerAttribute 1), not per vertex. */
    bool perInstance = false;
    // InstancedBufferAttribute.copy reads undefined from a plain attribute. Zero is distinct.
    std::optional<double> meshPerAttribute = 1;
    // Constructor identity survives clone and array replacement. A plain BufferAttribute can also store U16/U32.
    uint8_t indexClassBits = 0;
    uint64_t countLimit = std::numeric_limits<uint64_t>::max();
    /** A live compute queue owns ordered release; other attributes invalidate their store directly. */
    std::weak_ptr<void> gpuReleaseOwner;
    std::function<void()> releaseGpuCopy;
    void dispose();

    /** Items in the array, or fewer when a game wrote `count` (three keeps `count` apart from the array too). */
    [[nodiscard]] uint64_t count() const {
        if (omittedItemSize || nanCount) return 0;
        const uint64_t held = store->count() / static_cast<uint64_t>(itemSize);
        return countLimit < held ? countLimit : held;
    }
    /** `attribute.count = n`: draws and reads n items. The caller refuses a count past the array's end. */
    void setCount(uint64_t items);
    /** `attribute.itemSize = n`: regroups the same elements (three leaves `count` alone; here it follows the array). */
    void setItemSize(int size);
    /** three's copy(source): a new array of the source's type and elements, with its itemSize, normalized, usage, gpuType and name. */
    BufferAttribute& copy(const BufferAttribute& source);
    [[nodiscard]] uint32_t version() const { return store->version(); }
    void setNeedsUpdate() { store->needsUpdate(); }
    void addUpdateRange(uint64_t start, uint64_t count) { store->addUpdateRange(start, count); }
    void mergeUpdateRange(uint64_t start, uint64_t count) { store->mergeUpdateRange(start, count); }
    void clearUpdateRanges() { store->clearUpdateRanges(); }
    [[nodiscard]] std::span<const UpdateRange> updateRanges() const { return store->updateRanges(); }

    /** The element `index * itemSize + component`, false when it is outside the array (or wraps). */
    [[nodiscard]] bool element(uint64_t index, int component, uint64_t& out) const;
    [[nodiscard]] double getComponent(uint64_t index, int component) const;
    BufferAttribute& setComponent(uint64_t index, int component, double value);
    [[nodiscard]] double getX(uint64_t index) const;
    [[nodiscard]] double getY(uint64_t index) const;
    [[nodiscard]] double getZ(uint64_t index) const;
    [[nodiscard]] double getW(uint64_t index) const;
    BufferAttribute& setX(uint64_t index, double x);
    BufferAttribute& setY(uint64_t index, double y);
    BufferAttribute& setZ(uint64_t index, double z);
    BufferAttribute& setW(uint64_t index, double w);
    BufferAttribute& setXY(uint64_t index, double x, double y);
    BufferAttribute& setXYZ(uint64_t index, double x, double y, double z);
    BufferAttribute& setXYZW(uint64_t index, double x, double y, double z, double w);
    Vector3& getXYZ(uint64_t index, Vector3& target) const;

    /** Raw typed-array writes. An out-of-bounds span fails before the first element changes. */
    bool set(std::span<const double> values, uint64_t offset = 0);
    bool copyArray(std::span<const double> values);
    BufferAttribute& copyAt(uint64_t index1, const BufferAttribute& attribute, uint64_t index2);
    BufferAttribute& applyMatrix3(const Matrix3& m);
    BufferAttribute& applyMatrix4(const Matrix4& m);
    BufferAttribute& applyNormalMatrix(const Matrix3& m);
    BufferAttribute& transformDirection(const Matrix4& m);

    /** three's clone(): a new array of the same type holding the same elements, and the settings
     *  (name, usage, gpuType). */
    [[nodiscard]] std::shared_ptr<BufferAttribute> clone() const;

    /** The typed array as plain doubles, exactly what `Array.from(attribute.array)` answers. */
    [[nodiscard]] std::vector<double> toNumbers() const;
    /** Every component of every item as `getComponent` answers it, in float32: what a shader reads. */
    [[nodiscard]] std::vector<float> toFloats() const;

    /** `attribute.array[i]`: the stored element (NaN past the end, as JS reads undefined). */
    [[nodiscard]] double raw(uint64_t elementIndex) const;
    /** `attribute.array[i] = value`, converted as the typed array converts; ignored past the end. */
    void setRaw(uint64_t elementIndex, double value);

private:
    [[nodiscard]] const float* floatXYZ(uint64_t index) const;
    [[nodiscard]] float* floatXYZ(uint64_t index);
    [[nodiscard]] double denormalize(double value) const;
    [[nodiscard]] double normalize(double value) const;
};

/** three's BufferGeometry group: one draw call's slice of the index buffer. */
/** Numbers as JS holds them: `addGroup(0, Infinity)` is valid three and keeps its Infinity. */
struct GeometryGroup {
    double start = 0;
    double count = 0;
    double materialIndex = 0;
};

/** three's drawRange: `count` defaults to Infinity, as the reference leaves it. */
struct DrawRange {
    double start = 0;
    double count = std::numeric_limits<double>::infinity();

    struct Span { uint32_t first, count; };
    [[nodiscard]] bool full() const { return start == 0 && count == std::numeric_limits<double>::infinity(); }
    [[nodiscard]] Span clip(uint32_t total) const;
};

struct GeometryContentClass;  // engine/renderer/projection/plan.h
struct TriangleBVH;  // engine/scene/raycaster.cpp
class Shape;  // engine/scene/curves.h
template <class V>
class CurveT;
using Curve = CurveT<Vector3>;

/** three's ExtrudeGeometry options; an empty one takes three's default. extrudePath and UVGenerator are not carried. */
struct ExtrudeOptions {
    std::optional<double> curveSegments, steps, depth, bevelThickness, bevelSize, bevelOffset, bevelSegments;
    std::optional<bool> bevelEnabled;
};

/** Constructor inputs kept by ShapeGeometry, ExtrudeGeometry and TubeGeometry (objects that have no JSON form). */
struct ShapeGeometryParams {
    std::vector<std::shared_ptr<Shape>> shapes;
    bool asArray = false;
    double curveSegments = 12;
};

struct ExtrudeGeometryParams {
    std::vector<std::shared_ptr<Shape>> shapes;
    bool asArray = false;
    ExtrudeOptions options;
};

struct TubeGeometryData {
    std::shared_ptr<Curve> path;
    double tubularSegments = 64;
    double radius = 1;
    double radialSegments = 8;
    bool closed = false;
    std::vector<std::shared_ptr<Vector3>> tangents;
    std::vector<std::shared_ptr<Vector3>> normals;
    std::vector<std::shared_ptr<Vector3>> binormals;
};

struct SkinReach;

// A frame can outlive the next assignment on the JS thread. Keep each offset list immutable.
struct IndirectOffset {
    double scalar = 0;
    std::shared_ptr<const std::vector<double>> list;
    IndirectOffset(double offset = 0) : scalar(offset) {}
    explicit IndirectOffset(std::vector<double> offsets)
        : list(std::make_shared<const std::vector<double>>(std::move(offsets))) {}
    size_t size() const { return list ? list->size() : 1; }
    double operator[](size_t i) const { return list ? (*list)[i] : scalar; }
    bool valid(uint64_t bytes, bool indexed) const;
};

/** three's BufferGeometry: attributes, index, groups, bounds and the mutation methods on them. */
class BufferGeometry : public EventDispatcher {
public:
    static uint64_t nextId();

    std::map<std::string, std::shared_ptr<BufferAttribute>> attributes;
    // Three exposes Object.keys(geometry.attributes) in insertion order for named attributes, independent of map lookup.
    std::vector<std::string> attributeOrder;
    std::shared_ptr<BufferAttribute> index;
    /**
     * three's `setIndirect(attribute, offset)`: the storage attribute holding this geometry's indirect
     * draw records, and either one byte offset or an ordered list including repeats.
     */
    std::shared_ptr<BufferAttribute> indirect;
    IndirectOffset indirectOffset{};
    // three's morphAttributes.position / .normal (one attribute per target) and morphTargetsRelative.
    std::vector<std::shared_ptr<BufferAttribute>> morphPositions;
    std::vector<std::shared_ptr<BufferAttribute>> morphNormals;
    bool morphTargetsRelative = false;
    /** three's InstancedBufferGeometry: drawn instanceCount times (Infinity: as many as its
     *  per-instance attributes hold). */
    bool instanced = false;
    double instanceCount = std::numeric_limits<double>::infinity();
    std::vector<GeometryGroup> groups;
    DrawRange drawRange;
    std::shared_ptr<Box3> boundingBox;
    std::shared_ptr<Sphere> boundingSphere;
    std::shared_ptr<TriangleBVH> raycastBVH;
    /** The last bone reach a skinned mesh measured over these vertices: the clones of a rig share one scan. */
    mutable std::shared_ptr<const SkinReach> skinReach;
    /** Times a skinned mesh measured it. */
    mutable uint64_t skinReachScans = 0;
    std::map<std::string, std::string> parameters;  // already-JSON values, keyed by parameter name
    // Constructor references cannot round-trip through parametersJson().
    std::shared_ptr<BufferGeometry> wireSource;
    std::shared_ptr<const std::vector<std::shared_ptr<Vector2>>> lathePoints;
    std::shared_ptr<const ShapeGeometryParams> shapeParameters;
    std::shared_ptr<const ExtrudeGeometryParams> extrudeParameters;
    std::shared_ptr<const TubeGeometryData> tubeData;
    std::string name;
    std::string uuid = generateUuid();  // three's: unique per geometry
    std::string type = "BufferGeometry";
    uint64_t id = 0;
    bool transformed = false;

    BufferGeometry() : id(nextId()) {}

    [[nodiscard]] uint64_t revision() const { return revision_; }
    void bumpRevision() {
        ++revision_;
        changes.fetch_add(1, std::memory_order_relaxed);
    }
    /** Every geometry's revisions together. A language reads it in place, so a kept attribute lookup needs no call. */
    static inline std::atomic<uint32_t> changes{0};

    [[nodiscard]] std::shared_ptr<BufferAttribute> getIndex() const { return index; }
    void setIndex(const std::shared_ptr<BufferAttribute>& attribute);
    void setIndexFromArray(const std::vector<uint32_t>& values);
    [[nodiscard]] std::shared_ptr<BufferAttribute> getIndirect() const { return indirect; }
    void setIndirect(const std::shared_ptr<BufferAttribute>& attribute, IndirectOffset offset = {});

    void setAttribute(const std::string& name, std::shared_ptr<BufferAttribute> attribute);
    [[nodiscard]] std::shared_ptr<BufferAttribute> getAttribute(const std::string& name) const;
    bool deleteAttribute(const std::string& name);
    [[nodiscard]] bool hasAttribute(const std::string& name) const;

    void addGroup(double start, double count, double materialIndex = 0);
    [[nodiscard]] std::vector<double> groupValues() const;
    bool setGroupValues(std::span<const double> values);
    void clearGroups();
    void setDrawRange(double start, double count);

    void computeBoundingBox();
    /**
     * computeBoundingBox's box (the positions, then each morph target's reach) without setting `boundingBox`:
     * it holds the vertices at every influence, so a morphed draw is bounded without morphing each vertex.
     * Cached for one revision and the position and target attributes and versions it was taken at.
     */
    [[nodiscard]] const Box3& morphReachBox() const;
    void computeBoundingSphere();
    /**
     * Grows the sphere by the points in the position's update ranges, after one write since `version`.
     * False when the write named no range, or a point is not a number: then all points must be read again.
     */
    bool growBoundingSphere(uint32_t version);
    enum class TangentResult { Complete, MissingAttributes, InvalidIndex };
    [[nodiscard]] TangentResult computeTangents();
    void computeVertexNormals();
    void normalizeNormals();
    [[nodiscard]] std::shared_ptr<BufferGeometry> toNonIndexed() const;
    /**
     * three's BufferGeometryUtils.mergeGeometries for the index (when `indexed`) and the attributes
     * `names` of `parts`, set on this geometry; groups and morph targets stay the caller's. Answers ""
     * when merged, mergeAttributes' first mismatched field and '\n' and the attribute name when three
     * refuses, and "?" when a part lacks the index or an attribute, or holds an array that is not
     * whole items: the caller merges those itself.
     */
    std::string mergeFrom(const std::vector<const BufferGeometry*>& parts, bool indexed,
                          const std::vector<std::string>& names);
    /** three's `clone()`: `copy` into a new geometry of the same type and parameters. */
    [[nodiscard]] std::shared_ptr<BufferGeometry> clone() const;
    /** three's `copy(source)`: every attribute, index and morph target copied, groups, bounds and draw range. */
    BufferGeometry& copy(const BufferGeometry& source);
    /** three's `dispose()`: the renderer lets the GPU copies go; the CPU data stays usable. */
    void dispose();

    /**
     * One geometry per group, sharing this geometry's attributes (so their GPU buffers) and holding the
     * group's slice of the index. A multi-material mesh draws one per material (PRD-617). Empty slot: the
     * group draws nothing. Rebuilt when the revision moves, so meshes sharing a geometry share its views.
     */
    [[nodiscard]] const std::vector<std::shared_ptr<BufferGeometry>>& groupViews() const;

    BufferGeometry& applyMatrix4(const Matrix4& matrix);
    BufferGeometry& translate(double x, double y, double z);
    BufferGeometry& rotateX(double angle);
    BufferGeometry& rotateY(double angle);
    BufferGeometry& rotateZ(double angle);
    BufferGeometry& scale(double x, double y, double z);
    BufferGeometry& center();

    /** three's `parameters` object as canonical JSON, or empty when this geometry has none. */
    [[nodiscard]] std::string parametersJson() const;
    /** three's `groups` array as canonical JSON. */
    [[nodiscard]] std::string groupsJson() const;

    // projection::contentClassOf (plan.h): the class of byte-identical geometries this one is in, and
    // the revision, stores and versions it was classed at; resolved once per prepare.
    mutable std::shared_ptr<GeometryContentClass> contentClass_;
    mutable uint64_t contentKey_ = 0;
    mutable uint64_t contentEpoch_ = 0;
    mutable bool contentStreamed_ = false;
    // projection::skinnedLaneReason (plan.h): this geometry's half of a rig's lane verdict, held for its revision.
    mutable uint64_t rigLaneRevision_ = std::numeric_limits<uint64_t>::max();
    mutable const char* rigLaneReason_ = nullptr;
    mutable bool rigLaneSkin_ = false;
    // RenderDatabase::sortCenterOf: the box centre a geometry with no bounding sphere is keyed by, and the
    // revision and position version it was taken at, so a draw whose material moves every frame re-keys
    // without a pass over every vertex.
    std::array<uint64_t, 7> densityKey_{};
    std::array<double, 5> uvDensity_{};  // by the sampler's anisotropy: 1, 2, 4, 8, 16
    mutable std::array<double, 3> sortCenter_{};
    mutable uint64_t sortCenterRevision_ = std::numeric_limits<uint64_t>::max();
    mutable uint32_t sortCenterVersion_ = 0;
    // Renderer: the morph targets packed as its morph storage reads them (a vec4 per vertex and target, the
    // normal after the position), and the revision and each target's attribute and version they were packed at.
    mutable std::vector<float> morphPacked_;
    mutable uint64_t morphPackedRevision_ = std::numeric_limits<uint64_t>::max();
    mutable std::vector<std::pair<const BufferAttribute*, uint32_t>> morphPackedAt_;

private:
    mutable Box3 morphReachBox_;
    mutable uint64_t morphReachRevision_ = std::numeric_limits<uint64_t>::max();
    mutable std::vector<std::pair<const BufferAttribute*, uint32_t>> morphReachAt_;

public:

private:
    uint64_t revision_ = 0;
    mutable uint64_t groupViewsRevision_ = std::numeric_limits<uint64_t>::max();
    mutable std::vector<std::shared_ptr<BufferGeometry>> groupViews_;
};

}  // namespace tn::engine
