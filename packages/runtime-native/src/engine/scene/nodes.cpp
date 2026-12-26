// Scene: three@0.185.1 src/scenes/Scene.js. Group adds nothing to Object3D and Mesh only carries the
// two opaque pointers, so only `copy` has a body.

#include "engine/foundation/operation_trace.h"
#include "engine/scene/nodes.h"
#include "engine/scene/raycaster.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <stdexcept>
#include <string>
#include <utility>
#include "engine/scene/geometries.h"
#include "engine/scene/material.h"

namespace tn::engine {

void BundleGroup::needsUpdate(bool dirty) {
    TN_TRACE_OPERATION();
    if (dirty) ++version;
}

Box3& Box3::setFromObject(Object3D& object, bool precise) {
    TN_TRACE_OPERATION();
    makeEmpty();
    return expandByObject(object, precise);
}

Box3& Box3::expandByObject(Object3D& object, bool precise) {
    TN_TRACE_OPERATION();
    object.updateWorldMatrix(false, false);
    if (auto* batch = dynamic_cast<BatchedMesh*>(&object)) {
        if (!batch->boundingBox) batch->computeBoundingBox();
        unionWith(batch->boundingBox->clone().applyMatrix4(object.matrixWorld));
    } else if (auto* mesh = dynamic_cast<Mesh*>(&object); mesh && mesh->geometry) {
        const auto position = mesh->geometry->getAttribute("position");
        if (precise && position && dynamic_cast<InstancedMesh*>(mesh) == nullptr) {
            const bool raw = dynamic_cast<Line*>(mesh) || dynamic_cast<Points*>(mesh) || dynamic_cast<Sprite*>(mesh);
            Vector3 vertex;
            for (uint64_t i = 0; i < position->count(); ++i) {
                if (raw) position->getXYZ(i, vertex);
                else mesh->getVertexPosition(i, vertex);
                expandByPoint(vertex.applyMatrix4(object.matrixWorld));
            }
        } else {
            Box3 box;
            box.copy(mesh->cachedBounds()).applyMatrix4(object.matrixWorld);
            unionWith(box);
        }
    }
    const auto count = object.children.size();
    for (size_t i = 0; i < count; ++i) expandByObject(*object.children[i], precise);
    return *this;
}

namespace {
// r188 Line and LineSegments accumulate in double before creating the float attribute.
void lineDistances(BufferGeometry& geometry, bool pairs) {
    if (geometry.index) return;
    const auto positions = geometry.getAttribute("position");
    if (!positions) throw std::runtime_error("computeLineDistances needs a position attribute");
    std::vector<double> lengths;
    const auto count = positions->count();
    lengths.reserve(count + 1);
    double total = 0;
    if (!pairs) lengths.push_back(total);
    Vector3 start, end;
    for (uint64_t i = 0; pairs ? i < count : i + 1 < count; i += pairs ? 2 : 1) {
        if (pairs) lengths.push_back(total);
        positions->getXYZ(i, start);
        positions->getXYZ(i + 1, end);
        total += start.distanceTo(end);
        lengths.push_back(total);
    }
    geometry.setAttribute("lineDistance", BufferAttribute::fromFloats(lengths, 1));
}
} // namespace

Line& Line::computeLineDistances() {
    TN_TRACE_OPERATION();
    if (!geometry) throw std::runtime_error("computeLineDistances needs a geometry");
    lineDistances(*geometry, false);
    return *this;
}

LineSegments& LineSegments::computeLineDistances() {
    TN_TRACE_OPERATION();
    if (!geometry) throw std::runtime_error("computeLineDistances needs a geometry");
    lineDistances(*geometry, true);
    return *this;
}

void Mesh::updateMorphTargets() {
    TN_TRACE_OPERATION();
    if (!geometry) return;
    const auto& attributes = geometry->morphPositions.empty() ? geometry->morphNormals : geometry->morphPositions;
    if (attributes.empty()) return;
    morphTargetInfluences.assign(attributes.size(), 0.0);
    hasInfluences = true;
    auto& names = morphTargetDictionary.emplace();
    for (size_t i = 0; i < attributes.size(); ++i) {
        const auto& attr = attributes[i];
        names[attr && !attr->name.empty() ? attr->name : std::to_string(i)] = i;
    }
    ++dictionaryRevision;
}

// InstancedMesh holds morphs per instance. The public update is a no-op in r188.
void InstancedMesh::updateMorphTargets() {}

const Box3& Mesh::cachedBounds() {
    if (!geometry->boundingBox) geometry->computeBoundingBox();
    return *geometry->boundingBox;
}

const Box3& InstancedMesh::cachedBounds() {
    if (!boundingBox) computeBoundingBox();
    return *boundingBox;
}

void InstancedMesh::computeBoundingBox() {
    if (!boundingBox) boundingBox = std::make_shared<Box3>();
    boundingBox->makeEmpty();
    if (!geometry) return;
    if (!geometry->boundingBox) geometry->computeBoundingBox();
    Matrix4 instance;
    Box3 box;
    for (uint32_t i = 0; i < count; ++i) {
        getMatrixAt(i, instance);
        box.copy(*geometry->boundingBox).applyMatrix4(instance);
        boundingBox->unionWith(box);
    }
}

Scene& Scene::copy(const Scene& source) {
    Object3D::copy(source);
    // three's Scene.copy clones background Color and Fog; Texture and shader nodes stay shared.
    background = source.background ? std::make_shared<Color>(*source.background) : nullptr;
    backgroundTexture = source.backgroundTexture;
    backgroundNode = source.backgroundNode;
    environment = source.environment;
    if (source.fog) {
        fog = source.fog->exponential()
                  ? std::static_pointer_cast<Fog>(std::make_shared<FogExp2>(source.fog->color, source.fog->density))
                  : std::make_shared<Fog>(source.fog->color, source.fog->near, source.fog->far);
        fog->name = source.fog->name;
    } else {
        fog = nullptr;
    }
    fogNode = source.fogNode;
    overrideMaterial = source.overrideMaterial;
    backgroundBlurriness = source.backgroundBlurriness;
    backgroundIntensity = source.backgroundIntensity;
    backgroundRotation.copy(source.backgroundRotation);
    environmentIntensity = source.environmentIntensity;
    environmentRotation.copy(source.environmentRotation);
    matrixAutoUpdate = source.matrixAutoUpdate;
    return *this;
}

Sprite::Sprite(std::shared_ptr<Material> m) : Mesh(makePlaneGeometry(), std::move(m)) {
    if (!material) {
        material = std::make_shared<Material>(MaterialType::Basic);
        material->spriteMaterial = true;
        material->fog = false;
        material->transparent = true;
    }
}

InstancedMesh::InstancedMesh(std::shared_ptr<BufferGeometry> g, std::shared_ptr<Material> m, uint32_t instances)
    : instanceMatrix(std::make_shared<BufferAttribute>(Scalar::F32, uint64_t{instances} * 16, 16)), count(instances) {
    instanceMatrix->perInstance = true;
    // Mesh's constructor cannot dispatch to the per-instance override.
    geometry = std::move(g);
    material = std::move(m);
    const Matrix4 identity;
    for (uint32_t i = 0; i < instances; ++i)
        setMatrixAt(i, identity);
}

InstancedMesh& InstancedMesh::setMatrixAt(uint32_t index, const Matrix4& matrix) {
    const std::array<double, 16> e = matrix.toArray();
    if (instanceMatrix && instanceMatrix->store && instanceMatrix->store->scalar() == Scalar::F32 &&
        instanceMatrix->itemSize == 16 &&
        uint64_t(index) * 16 + 16 <= instanceMatrix->store->count()) {
        float packed[16];
        for (int c = 0; c < 16; ++c) packed[c] = static_cast<float>(e[c]);
        instanceMatrix->store->write(uint64_t(index) * 16 * sizeof(float), packed, sizeof(packed));
        return *this;
    }
    for (int c = 0; c < 16; ++c)
        instanceMatrix->setComponent(index, c, e[c]);
    return *this;
}

Matrix4& InstancedMesh::getMatrixAt(uint32_t index, Matrix4& target) const {
    std::array<double, 16> e{};
    // One read for the matrix, as setMatrixAt writes it: a bounding sphere asks for every instance.
    if (instanceMatrix && instanceMatrix->store && instanceMatrix->store->scalar() == Scalar::F32 &&
        instanceMatrix->itemSize == 16 &&
        uint64_t(index) * 16 + 16 <= instanceMatrix->store->count()) {
        float packed[16];
        instanceMatrix->store->read(uint64_t(index) * 16 * sizeof(float), packed, sizeof(packed));
        for (int c = 0; c < 16; ++c) e[c] = packed[c];
        return target.fromArray(e.data());
    }
    for (int c = 0; c < 16; ++c)
        e[c] = instanceMatrix->getComponent(index, c);
    return target.fromArray(e.data());
}

// three creates the colour attribute on first use, every colour white, sized to the matrices.
InstancedMesh& InstancedMesh::setColorAt(uint32_t index, const Color& color) {
    if (!instanceColor) {
        const uint64_t capacity = instanceMatrix->count();
        instanceColor = BufferAttribute::fromFloats(std::vector<double>(capacity * 3, 1.0), 3);
        instanceColor->perInstance = true;
    }
    if (instanceColor->store && instanceColor->store->scalar() == Scalar::F32 && instanceColor->itemSize == 3 &&
        uint64_t(index) * 3 + 3 <= instanceColor->store->count()) {
        const float packed[3] = {static_cast<float>(color.r), static_cast<float>(color.g),
                                 static_cast<float>(color.b)};
        instanceColor->store->write(uint64_t(index) * 3 * sizeof(float), packed, sizeof(packed));
        return *this;
    }
    instanceColor->setXYZ(index, color.r, color.g, color.b);
    return *this;
}

Color& InstancedMesh::getColorAt(uint32_t index, Color& target) const {
    if (!instanceColor)
        return target.setRGB(1, 1, 1); // three's answer before any setColorAt
    target.r = instanceColor->getX(index);
    target.g = instanceColor->getY(index);
    target.b = instanceColor->getZ(index);
    return target;
}

// three's InstancedMesh.computeBoundingSphere, in its order: the geometry's own sphere first, then
// every drawn instance's copy of it under its own matrix, unioned in.
void InstancedMesh::computeBoundingSphere() {
    if (!boundingSphere) boundingSphere = std::make_shared<Sphere>();
    const auto& geom =
        (lodShadowGeometry && geometry && !geometry->drawRange.full() && geometry->drawRange.count == 0)
            ? lodShadowGeometry
            : geometry;
    if (!geom) return;
    if (!geom->boundingSphere) geom->computeBoundingSphere();
    boundingSphere->makeEmpty();
    Matrix4 instance;
    Sphere world;
    for (uint32_t i = 0; i < count; ++i) {
        getMatrixAt(i, instance);
        world.copy(*geom->boundingSphere).applyMatrix4(instance);
        boundingSphere->unionWith(world);
    }
}

// three's BatchedMesh (r185 objects/BatchedMesh.js): its refusals by its own messages.
BatchedMesh::BatchedMesh(std::optional<uint32_t> instances, uint32_t vertices, uint32_t indices, std::shared_ptr<Material> m)
    : Mesh(std::make_shared<BufferGeometry>(), std::move(m)), maxInstanceCount(instances), maxVertexCount(vertices), maxIndexCount(indices) {}

namespace {
// Three r188 creates plain BufferAttributes using the first geometry's typed arrays.
// Keep every byte offset representable on the Wasm target as well as native.
std::shared_ptr<BufferAttribute> batchAttribute(Scalar scalar, uint32_t capacity, int width, bool normalized = false) {
    if (width < 1 || capacity > UINT32_MAX / scalarSize(scalar) / uint32_t(width))
        throw std::length_error("BatchedMesh attribute exceeds the buffer size limit");
    return std::make_shared<BufferAttribute>(scalar, uint64_t(capacity) * width, width, normalized);
}

// Draws share the packed stores. Only the draw span and the lazily cached
// bounds belong to the slot. Clones bind to their own combined geometry.
std::shared_ptr<BufferGeometry> batchView(const BufferGeometry& combined, const BufferGeometry& source,
                                          double start, double count) {
    auto view = std::make_shared<BufferGeometry>();
    for (const auto& name : combined.attributeOrder)
        view->setAttribute(name, combined.attributes.at(name));
    if (combined.index) view->setIndex(combined.index);
    view->setDrawRange(start, count);
    if (source.boundingBox) view->boundingBox = std::make_shared<Box3>(*source.boundingBox);
    if (source.boundingSphere) view->boundingSphere = std::make_shared<Sphere>(*source.boundingSphere);
    return view;
}

// A game can resize or replace a public attribute. Validate both ranges before moving
// any bytes, and keep the store (and so its existing array views) alive.
void moveBatchRange(BufferAttribute& attr, uint64_t from, uint64_t to, uint64_t count) {
    const uint64_t items = attr.count();
    if (from > items || count > items - from || to > items || count > items - to)
        throw std::out_of_range("BatchedMesh: invalid combined buffer range");
    const uint64_t stride = uint64_t(attr.itemSize) * scalarSize(attr.store->scalar());
    if (count) {
        auto* bytes = attr.store->writableBytesNoDirty();
        std::memmove(bytes + to * stride, bytes + from * stride, count * stride);
        attr.store->markWritten(to * stride, count * stride);
    }
    attr.addUpdateRange(to * attr.itemSize, count * attr.itemSize);
    attr.setNeedsUpdate();
}

void writeBatchAttribute(const BufferAttribute& src, BufferAttribute& dst, uint64_t start, uint64_t reserved) {
    if (dst.itemSize != src.itemSize || start > dst.count() || reserved > dst.count() - start ||
        src.count() > dst.count() - start)
        throw std::out_of_range("BatchedMesh: invalid combined attribute range");
    const uint64_t width = dst.itemSize;
    const uint64_t stride = width * scalarSize(dst.store->scalar());
    if (src.store->scalar() == dst.store->scalar() && src.store->clamped() == dst.store->clamped()) {
        const auto bytes = src.store->byteLength();
        if (bytes && dst.store->write(start * stride, std::as_const(*src.store).data(), bytes) != BufferError::None)
            throw std::out_of_range("BatchedMesh: attribute copy exceeds combined buffer");
    } else {
        for (uint64_t i = 0; i < src.count(); ++i)
            for (int c = 0; c < dst.itemSize; ++c)
                dst.setComponent(start + i, c, src.getComponent(i, c));
    }
    // copyAttributeData marks the first write. setGeometryAt also publishes zero padding.
    dst.setNeedsUpdate();
    if (src.count() < reserved) {
        const auto offset = (start + src.count()) * stride;
        const auto bytes = (reserved - src.count()) * stride;
        std::memset(dst.store->writableBytesNoDirty() + offset, 0, bytes);
        dst.store->markWritten(offset, bytes);
    }
    dst.setNeedsUpdate();
    dst.addUpdateRange(start * width, reserved * width);
}
} // namespace

uint32_t BatchedMesh::addGeometry(const BufferGeometry& geometry, int64_t reservedVertexCount, int64_t reservedIndexCount) {
    TN_TRACE_OPERATION();
    const auto requireAttribute = [&](const std::string& name) -> const BufferAttribute& {
        const auto it = geometry.attributes.find(name);
        if (it == geometry.attributes.end() || !it->second)
            throw std::runtime_error("THREE.BatchedMesh: Added geometry missing \"" + name + "\". All geometries must have consistent attributes.");
        return *it->second;
    };
    // r188 initializes the combined buffer layout before checking the reservation. Its
    // attributes survive deletion, optimization and reuse of the first geometry ID.
    if (!layout_.empty() && indexed_ != (geometry.index != nullptr))
        throw std::runtime_error("THREE.BatchedMesh: All geometries must consistently have \"index\".");
    for (const auto& field : layout_) {
        const auto& attr = requireAttribute(field.name);
        if (attr.itemSize != field.itemSize || attr.normalized != field.normalized)
            throw std::runtime_error("THREE.BatchedMesh: Added geometry attribute \"" + field.name +
                                     "\" has an inconsistent itemSize or normalized value.");
    }
    const auto& position = requireAttribute("position");
    if (!this->geometry || this->geometry.get() == &geometry)
        throw std::runtime_error("BatchedMesh: expected a separate combined geometry");
    auto& combined = *this->geometry;
    if (layout_.empty()) {
        // Preflight the entire layout before allocating even its first array. A
        // collection of legal individual arrays may exceed the Wasm address space.
        uint64_t available = UINT32_MAX;
        const auto reserve = [&](uint64_t elements, Scalar scalar) {
            if (elements > available / scalarSize(scalar))
                throw std::length_error("BatchedMesh attributes exceed the buffer size limit");
            available -= elements * scalarSize(scalar);
        };
        if (geometry.index) reserve(maxIndexCount, maxVertexCount > 65535 ? Scalar::U32 : Scalar::U16);
        for (const auto& name : geometry.attributeOrder) {
            const auto& attr = requireAttribute(name);
            reserve(uint64_t(maxVertexCount) * attr.itemSize, attr.store->scalar());
        }
        std::vector<BatchAttribute> layout;
        for (const auto& name : geometry.attributeOrder) {
            const auto& attr = requireAttribute(name);
            auto target = batchAttribute(attr.store->scalar(), maxVertexCount, attr.itemSize, attr.normalized);
            target->store->setClamped(attr.store->clamped());
            combined.setAttribute(name, target);
            layout.push_back({name, attr.itemSize, attr.normalized});
        }
        if (geometry.index)
            combined.setIndex(batchAttribute(maxVertexCount > 65535 ? Scalar::U32 : Scalar::U16, maxIndexCount, 1));
        packedId_ = combined.id;
        packedRevision_ = combined.revision();
        layout_ = std::move(layout);
        indexed_ = geometry.index != nullptr;
    } else if (geometry.attributeOrder.size() > layout_.size()) {
        for (const auto& name : geometry.attributeOrder) requireAttribute(name);
    }
    const uint64_t vertices = reservedVertexCount < 0 ? position.count() : uint64_t(reservedVertexCount);
    const uint64_t indices = !geometry.index ? 0 : reservedIndexCount < 0 ? geometry.index->count() : uint64_t(reservedIndexCount);
    if ((geometry.index && nextIndex_ + indices > maxIndexCount) || nextVertex_ + vertices > maxVertexCount)
        throw std::runtime_error("THREE.BatchedMesh: Reserved space request exceeds the maximum buffer size.");
    // r188 allocates an active ID before checking the fit, advancing offsets only on success.
    GeometrySlot slot{nullptr, uint32_t(vertices), uint32_t(indices), true, nextVertex_, nextIndex_};
    uint32_t id;
    if (freeGeometries_.empty()) {
        if (geometries_.size() >= UINT32_MAX) throw std::runtime_error("BatchedMesh geometry id limit reached");
        id = uint32_t(geometries_.size());
        geometries_.push_back(std::move(slot));
    } else {
        const auto lowest = std::min_element(freeGeometries_.begin(), freeGeometries_.end());
        id = *lowest;
        freeGeometries_.erase(lowest);
        geometries_[id] = std::move(slot);
    }
    if (position.count() > vertices || (geometry.index && geometry.index->count() > indices))
        throw std::runtime_error("THREE.BatchedMesh: Reserved space not large enough for provided geometry.");
    for (const auto& field : layout_) {
        const auto dst = combined.getAttribute(field.name);
        if (!dst) throw std::runtime_error("BatchedMesh: missing combined attribute " + field.name);
        const auto& src = requireAttribute(field.name);
        if (src.store == dst->store) writeBatchAttribute(*src.clone(), *dst, nextVertex_, vertices);
        else writeBatchAttribute(src, *dst, nextVertex_, vertices);
    }
    if (indexed_) {
        const auto& index = combined.index;
        if (!index || nextIndex_ + indices > index->count())
            throw std::out_of_range("BatchedMesh: invalid combined index range");
        const auto src = index->store == geometry.index->store ? geometry.index->clone() : geometry.index;
        for (uint64_t i = 0; i < indices; ++i)
            index->setX(nextIndex_ + i, double(nextVertex_) + (i < src->count() ? src->getX(i) : 0));
        index->setNeedsUpdate();
        index->addUpdateRange(nextIndex_, indices);
    }
    geometries_[id].data = batchView(combined, geometry, double(indexed_ ? nextIndex_ : nextVertex_),
                                     double(indexed_ ? geometry.index->count() : position.count()));
    nextVertex_ += vertices;
    nextIndex_ += indices;
    dirty_ = true;
    return id;
}

BufferGeometry& BatchedMesh::checkedGeometry(uint32_t id) const {
    if (id >= geometries_.size() || !geometries_[id].data)
        throw std::runtime_error("THREE.BatchedMesh: Invalid geometryId " + std::to_string(id) +
                                 ". Geometry is either out of range or has been deleted.");
    return *geometries_[id].data;
}

BatchedMesh& BatchedMesh::deleteGeometry(uint32_t id) {
    TN_TRACE_OPERATION();
    if (id >= geometries_.size() || !geometries_[id].active) return *this;
    for (uint32_t i = 0; i < instances_.size(); ++i)
        if (instances_[i].active && instances_[i].geometry == id) deleteInstance(i);
    freeGeometries_.push_back(id);
    geometries_[id].active = false;
    geometries_[id].data.reset();
    dirty_ = true;
    return *this;
}

BatchedMesh& BatchedMesh::optimize() {
    TN_TRACE_OPERATION();
    // IDs are recycled independently of the insertion order. Move the earliest range
    // first so a later read never sees bytes overwritten by compaction.
    std::vector<GeometrySlot*> live;
    for (auto& slot : geometries_) if (slot.active) live.push_back(&slot);
    std::stable_sort(live.begin(), live.end(), [](const auto* a, const auto* b) {
        return a->vertexStart < b->vertexStart;
    });
    uint64_t vertex = 0, index = 0;
    for (auto* slot : live) {
        if (!geometry) throw std::runtime_error("BatchedMesh: missing combined geometry");
        if (indexed_ && slot->indexStart != index) {
            const auto& attr = geometry->index;
            if (!attr || slot->indexStart + slot->reservedIndices > attr->count() ||
                index + slot->reservedIndices > attr->count())
                throw std::out_of_range("BatchedMesh: invalid combined index range");
            const double delta = double(vertex) - double(slot->vertexStart);
            for (uint64_t i = slot->indexStart; i < slot->indexStart + slot->reservedIndices; ++i)
                attr->setRaw(i, attr->raw(i) + delta);
            moveBatchRange(*attr, slot->indexStart, index, slot->reservedIndices);
            slot->indexStart = index;
        }
        if (slot->vertexStart != vertex) {
            for (const auto& field : layout_) {
                auto attr = geometry->getAttribute(field.name);
                if (!attr) throw std::runtime_error("BatchedMesh: missing combined attribute " + field.name);
                moveBatchRange(*attr, slot->vertexStart, vertex, slot->reservedVertices);
            }
            slot->vertexStart = vertex;
        }
        if (slot->data && slot->data->drawRange.start != double(indexed_ ? index : vertex))
            slot->data->setDrawRange(double(indexed_ ? index : vertex), slot->data->drawRange.count);
        vertex += slot->reservedVertices;
        index += slot->reservedIndices;
    }
    nextVertex_ = vertex;
    nextIndex_ = index;
    dirty_ = true;
    return *this;
}

uint32_t BatchedMesh::getGeometryIdAt(uint32_t id) const {
    TN_TRACE_OPERATION();
    return instance(id).geometry;
}

uint32_t BatchedMesh::addInstance(uint32_t geometryId) {
    TN_TRACE_OPERATION();
    // r188 assigns the ID before resolving geometry. Only an explicit zero limit
    // forbids the first instance; an omitted limit permits lazy reservations.
    if (instances_.size() >= maxInstanceCount.value_or(UINT32_MAX) && freeInstances_.empty())
        throw std::runtime_error("THREE.BatchedMesh: Maximum item count reached.");
    Instance added;
    added.geometry = geometryId;
    dirty_ = true;
    if (!freeInstances_.empty()) {
        const auto lowest = std::min_element(freeInstances_.begin(), freeInstances_.end());
        const uint32_t id = *lowest;
        freeInstances_.erase(lowest);
        instances_[id] = added;
        return id;
    }
    instances_.push_back(added);
    return uint32_t(instances_.size() - 1);
}

BatchedMesh::Instance& BatchedMesh::instance(uint32_t id) {
    return const_cast<Instance&>(std::as_const(*this).instance(id));
}

const BatchedMesh::Instance& BatchedMesh::instance(uint32_t id) const {
    if (id >= instances_.size() || !instances_[id].active)
        throw std::runtime_error("THREE.BatchedMesh: Invalid instanceId " + std::to_string(id) +
                                 ". Instance is either out of range or has been deleted.");
    return instances_[id];
}

void BatchedMesh::deleteInstance(uint32_t id) {
    instance(id).active = false;
    freeInstances_.push_back(id);
    dirty_ = true;
}

BatchedMesh& BatchedMesh::setMatrixAt(uint32_t id, const Matrix4& matrix) {
    // Three stores these values in a Float32Array before getMatrixAt or bounds queries.
    auto& stored = instance(id).matrix;
    for (int i = 0; i < 16; ++i) stored.elements[i] = static_cast<float>(matrix.elements[i]);
    dirty_ = true;
    return *this;
}

Matrix4& BatchedMesh::getMatrixAt(uint32_t id, Matrix4& target) const { return target.copy(instance(id).matrix); }

BatchedMesh& BatchedMesh::setColorAt(uint32_t id, const Color& color) {
    instance(id).color = color;
    colored_ = true;  // three makes the colour texture on the first setColorAt
    dirty_ = true;
    return *this;
}

Color& BatchedMesh::getColorAt(uint32_t id, Color& target) const { return target = instance(id).color; }

BatchedMesh& BatchedMesh::setVisibleAt(uint32_t id, bool visible) {
    instance(id).visible = visible;
    dirty_ = true;
    return *this;
}

bool BatchedMesh::getVisibleAt(uint32_t id) const { return instance(id).visible; }

uint32_t BatchedMesh::instanceCount() const {
    return uint32_t(instances_.size() - freeInstances_.size());
}

namespace {
// BatchedMesh uses only vertices referenced by the batch index, unlike BufferGeometry.
template <typename Visit>
void visitBatchVertices(const BufferGeometry& geometry, Visit visit) {
    const auto& positions = *geometry.attributes.at("position");
    const auto& index = geometry.index;
    const auto span = geometry.drawRange.clip(uint32_t(index ? index->count() : positions.count()));
    Vector3 point;
    for (uint64_t i = span.first; i < uint64_t(span.first) + span.count; ++i) {
        const double vertex = index ? index->getX(i) : double(i);
        if (!(vertex >= 0 && vertex < double(positions.count()) && vertex == std::floor(vertex)))
            throw std::out_of_range("BatchedMesh: invalid vertex index");
        visit(positions.getXYZ(static_cast<uint64_t>(vertex), point));
    }
}

const Box3& batchBox(BufferGeometry& geometry) {
    if (!geometry.boundingBox) {
        auto box = std::make_shared<Box3>();
        visitBatchVertices(geometry, [&](const Vector3& p) { box->expandByPoint(p); });
        geometry.boundingBox = std::move(box);
    }
    return *geometry.boundingBox;
}

const Sphere& batchSphere(BufferGeometry& geom) {
    if (!geom.boundingSphere) {
        auto local = std::make_shared<Sphere>();
        batchBox(geom).getCenter(local->center);
        double radiusSq = 0;
        visitBatchVertices(geom, [&](const Vector3& p) {
            radiusSq = std::max(radiusSq, local->center.distanceToSquared(p));
        });
        local->radius = std::sqrt(radiusSq);
        geom.boundingSphere = std::move(local);
    }
    return *geom.boundingSphere;
}
} // namespace

// BatchedMesh.js r188 uses one scratch Mesh and the original instance IDs. Each packed
// view already clips to the slot's draw range and owns its own triangle acceleration data.
bool BatchedMesh::raycast(const Raycaster& caster, std::vector<Intersection>& hits) {
    TN_TRACE_OPERATION();
    refreshViews();
    if (!geometry || (!material && !materialArray && materials.empty())) return true;
    if (!boundingSphere) computeBoundingSphere();
    Sphere sphere;
    sphere.copy(*boundingSphere).applyMatrix4(matrixWorld);
    if (!caster.ray.intersectsSphere(sphere)) return true;
    Mesh mesh;
    mesh.material = material;
    mesh.materialArray = materialArray;
    mesh.materials = materials;
    for (uint32_t id = 0; id < instances_.size(); ++id) {
        const auto& item = instances_[id];
        if (!item.active || !item.visible) continue;
        auto& view = checkedGeometry(item.geometry);
        batchBox(view);
        batchSphere(view);
        mesh.geometry = geometries_[item.geometry].data;
        // Mesh clips triangle starts. A partial final primitive cannot read into the next slot.
        const auto span = view.drawRange.clip(uint32_t(view.index ? view.index->count() : view.attributes.at("position")->count()));
        if (span.count < 3) continue;
        if (span.count % 3 != 0)
            mesh.geometry = batchView(view, view, span.first, span.count - span.count % 3);
        mesh.matrixWorld.multiplyMatrices(matrixWorld, item.matrix);
        const size_t first = hits.size();
        mesh.raycast(caster, hits);
        for (size_t i = first; i < hits.size(); ++i) {
            hits[i].object = this;
            hits[i].batchId = id;
        }
    }
    return true;
}

void BatchedMesh::computeBoundingBox() {
    TN_TRACE_OPERATION();
    refreshViews();
    if (!boundingBox) boundingBox = std::make_shared<Box3>();
    boundingBox->makeEmpty();
    Box3 box;
    for (const auto& item : instances_) {
        if (!item.active) continue;
        boundingBox->unionWith(box.copy(batchBox(checkedGeometry(item.geometry))).applyMatrix4(item.matrix));
    }
}

void BatchedMesh::computeBoundingSphere() {
    TN_TRACE_OPERATION();
    refreshViews();
    if (!boundingSphere) boundingSphere = std::make_shared<Sphere>();
    boundingSphere->makeEmpty();
    Sphere sphere;
    for (const auto& item : instances_) {
        if (!item.active) continue;
        auto& geom = checkedGeometry(item.geometry);
        boundingSphere->unionWith(sphere.copy(batchSphere(geom)).applyMatrix4(item.matrix));
    }
}

// Whole attribute replacements change the combined geometry revision. Ordinary writes
// to a shared store need no rebind, even when a caller retains the typed array.
void BatchedMesh::refreshViews() {
    if (!geometry || (packedId_ == geometry->id && packedRevision_ == geometry->revision())) return;
    for (auto& slot : geometries_) {
        if (!slot.data) continue;
        const auto range = slot.data->drawRange;
        slot.data = batchView(*geometry, *slot.data, range.start, range.count);
    }
    packedId_ = geometry->id;
    packedRevision_ = geometry->revision();
    dirty_ = true;
}

void BatchedMesh::copyBatch(const BatchedMesh& source) {
    geometry = source.geometry ? source.geometry->clone() : nullptr;
    maxInstanceCount = source.maxInstanceCount;
    maxVertexCount = source.maxVertexCount;
    maxIndexCount = source.maxIndexCount;
    layout_ = source.layout_;
    geometries_ = source.geometries_;
    refreshViews();
    freeGeometries_ = source.freeGeometries_;
    indexed_ = source.indexed_;
    boundingBox = source.boundingBox ? std::make_shared<Box3>(*source.boundingBox) : nullptr;
    boundingSphere = source.boundingSphere ? std::make_shared<Sphere>(*source.boundingSphere) : nullptr;
    instances_ = source.instances_;
    freeInstances_ = source.freeInstances_;
    nextVertex_ = source.nextVertex_;
    nextIndex_ = source.nextIndex_;
    colored_ = source.colored_;
    disposed_ = source.disposed_;
    perObjectFrustumCulled = source.perObjectFrustumCulled;
    sortObjects = source.sortObjects;
    batches_.clear();
    dirty_ = true;
}

void InstancedMesh::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    const auto owner = weak_from_this().lock();
    Object3D::dispose();
    if (listenerFailed && listenerFailed()) return;
    // A callback may replace the next attribute or release the current one.
    if (const auto matrix = instanceMatrix) matrix->dispose();
    if (listenerFailed && listenerFailed()) return;
    if (const auto color = instanceColor) color->dispose();
}

bool BatchedMesh::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    const auto owner = weak_from_this().lock();
    Object3D::dispose();
    if (listenerFailed && listenerFailed()) return true;
    const auto combined = geometry;
    if (!combined) return false;
    combined->dispose();
    if (listenerFailed && listenerFailed()) return true;
    if (disposed_) return false;
    disposed_ = true;
    // The native representation owns instanced buffers in place of Three's batch textures.
    batches_.clear();
    dirty_ = true;
    // The slot views share the combined stores released above.
    return true;
}

const std::vector<std::shared_ptr<InstancedMesh>>& BatchedMesh::drawBatches(bool prepareBounds) {
    refreshViews();
    if (dirty_) {
        // One instanced mesh per geometry, sized to its drawn instances; rebuilt only after a change.
        std::vector<std::vector<const Instance*>> drawn(geometries_.size());
        for (const Instance& each : instances_)
            if (each.active && each.visible) {
                (void)checkedGeometry(each.geometry);
                drawn[each.geometry].push_back(&each);
            }
        batches_.clear();
        for (std::size_t g = 0; g < geometries_.size(); ++g) {
            if (drawn[g].empty()) continue;
            auto batch = std::make_shared<InstancedMesh>(geometries_[g].data, material, uint32_t(drawn[g].size()));
            for (std::size_t i = 0; i < drawn[g].size(); ++i) {
                batch->setMatrixAt(uint32_t(i), drawn[g][i]->matrix);
                if (colored_) batch->setColorAt(uint32_t(i), drawn[g][i]->color);
            }
            batches_.push_back(std::move(batch));
        }
        dirty_ = false;
    }
    for (const auto& batch : batches_) {
        // Sorting must use only this span, not the full position store and unused capacity.
        if (prepareBounds && !batch->geometry->boundingSphere) batchSphere(*batch->geometry);
        batch->material = material;
        batch->matrixWorld = matrixWorld;
        batch->frustumCulled = false;
        batch->setCastShadow(castShadow());
        batch->setReceiveShadow(receiveShadow());
        batch->setRenderOrder(renderOrder());
        batch->setLayerMask(layers().mask);
    }
    return batches_;
}

} // namespace tn::engine
