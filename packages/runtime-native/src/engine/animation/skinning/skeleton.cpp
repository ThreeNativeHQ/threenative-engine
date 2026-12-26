// Bone and Skeleton (PRD-518 phase 1): three@0.185.1 src/objects/Bone.js and Skeleton.js, method
// for method, over the ported Object3D and Matrix4. Skeleton never throws; a null bone slot is
// three's `undefined`, skipped by pose and replaced by the identity in update.

#include "engine/foundation/operation_trace.h"
#include "engine/animation/skinning/skeleton.h"
#include "engine/scene/camera.h"
#include "engine/scene/lights.h"
#include "engine/scene/raycaster.h"
#include "engine/scene/texture.h"

#include <algorithm>
#include <atomic>
#include <bit>
#include <cstddef>
#include <cmath>
#include <functional>
#include <unordered_map>
#include <utility>
#include <stdexcept>

namespace tn::engine {

bool Bone::enableDeferredTransform() {
    if (deferred_) return true;
    const auto* flags = ownTransformTracking();
    if (!flags || !flags[0] || flags[2] || !matrixAutoUpdate || !matrixWorldAutoUpdate || pivot) return false;
    deferredTRS_ = {position.x, position.y, position.z, quaternion.x, quaternion.y, quaternion.z,
                    quaternion.w, scale.x, scale.y, scale.z};
    deferred_ = true;
    ++deferredVersion_;
    localTransformWritten();
    if (!publication_) { publication_ = true; ++publicationCount_; }
    return true;
}

bool Bone::enableDeferredTransform(std::shared_ptr<std::vector<float>> stream, std::size_t offset,
                                   std::shared_ptr<bool> valid) {
    if (!stream || !valid || !*valid || offset > stream->size() || stream->size() - offset < 12) return false;
    if (stream_ && (stream_ != stream || streamOffset_ != offset || streamValid_ != valid)) return false;
    if (!enableDeferredTransform()) return false;
    stream_ = std::move(stream);
    streamValid_ = std::move(valid);
    streamOffset_ = offset;
    streamData_ = stream_->data();
    auto* packed = streamData_ + offset;
    std::fill_n(packed, 12, 0.0f);
    for (int i = 0; i < 3; ++i) packed[i] = float(deferredTRS_[i]);
    for (int i = 0; i < 4; ++i) packed[4 + i] = float(deferredTRS_[3 + i]);
    for (int i = 0; i < 3; ++i) packed[8 + i] = float(deferredTRS_[7 + i]);
    return true;
}

bool Bone::deferTransformValue(int component, const double* values) {
    if (!deferred_) return false;
    const auto* flags = ownTransformTracking();
    if (flags[2] || !matrixAutoUpdate || !matrixWorldAutoUpdate || pivot) return false;
    if (component != 0 && component != 3 && component != 7) return false;
    if (stream_ && (!*streamValid_ || stream_->data() != streamData_ ||
                    streamOffset_ > stream_->size() || stream_->size() - streamOffset_ < 12)) {
        prepareLocalTransformWrite();
        return false;
    }
    const int count = component == 3 ? 4 : 3;
    std::copy_n(values, count, deferredTRS_.begin() + component);
    if (stream_) {
        const int packedOffset = component == 0 ? 0 : component == 3 ? 4 : 8;
        for (int i = 0; i < count; ++i) streamData_[streamOffset_ + packedOffset + i] = float(values[i]);
    }
    pending_ = true;
    ++deferredVersion_;
    markLocalTransformDirty();
    matrixWorldNeedsUpdate = true;
    return true;
}

void Bone::materializeLocalTransform() {
    if (poseObserver) poseObserver(*this, 1);
    if (!pending_) return;
    pending_ = false;
    ++deferredVersion_;
    localTransformWritten();
    position.fromArray(deferredTRS_.data());
    quaternion.fromArray(deferredTRS_.data(), 3);
    scale.fromArray(deferredTRS_.data(), 7);
}

void Bone::prepareLocalTransformWrite() {
    materializeLocalTransform();
    deferred_ = false;
    if (streamValid_) *streamValid_ = false;
    stream_.reset();
    streamValid_.reset();
    streamData_ = nullptr;
}

void Bone::exposeLocalTransform() {
    prepareLocalTransformWrite();
    ownTransformTracking()[2] = 1;
}

void Bone::materializeWorldTransformIfPending() {
    if (publicationCount_ == 0) return;
    joinDeferredWorldTransform();
}

Skeleton::Skeleton(std::vector<std::shared_ptr<Bone>> bones, std::vector<Matrix4> boneInverses)
    : bones(bones.begin(), bones.end()), boneInverses(std::move(boneInverses)) {
    boneAddresses_.reserve(bones.size());
    for (const auto& bone : bones) {
        boneAddresses_.push_back(bone.get());
        if (!bone) continue;
        // A counter only its bone still holds belongs to a skeleton that is gone.
        std::erase_if(bone->poseVersions_, [](const auto& version) { return version.use_count() == 1; });
        bone->poseVersions_.push_back(poseVersion_);
    }
    init();
}

void Skeleton::refreshBoneLiveness() const {
    // Bones die on the scene thread, as hierarchy edits do. Poll weak owners once after a death, not per bone read.
    for (std::size_t i = 0; i < bones.size(); ++i) {
        ++boneLivenessChecks;
        if (bones[i].expired()) boneAddresses_[i] = nullptr;
    }
    boneDeathVersion_ = Bone::deathVersion_;
}

void Skeleton::init() {
    TN_TRACE_OPERATION();
    revokeGpuSkinning();
    paletteDue_ = false;
    markPoseChanged();
    ++boneMatricesVersion_;
    lastBoneEvaluations_.clear();
    boneMatrices.assign(bones.size() * 16, 0.0f);

    if (boneInverses.empty()) {
        calculateInverses();
    } else if (bones.size() != boneInverses.size()) {
        ++inverseRevision_;
        // three warns and rebuilds one identity per bone.
        boneInverses.assign(bones.size(), Matrix4{});
    }
}

void Skeleton::calculateInverses() {
    TN_TRACE_OPERATION();
    revokeGpuSkinning();
    markPoseChanged();
    ++inverseRevision_;
    boneInverses.clear();
    for (std::size_t i = 0; i < bones.size(); ++i) {
        Matrix4 inverse;
        if (Bone* b = bone(i)) { b->materializeWorldTransformIfPending(); inverse.copy(b->matrixWorld).invert(); }
        boneInverses.push_back(inverse);
    }
}

void Skeleton::pose() {
    TN_TRACE_OPERATION();
    revokeGpuSkinning();
    // Recover the bind-time world matrices.
    for (std::size_t i = 0; i < bones.size(); ++i) {
        if (Bone* b = bone(i)) { b->prepareLocalTransformWrite(); b->matrixWorld.copy(boneInverses[i]).invert(); }
    }

    // Compute the local matrices, positions, rotations and scales.
    for (std::size_t i = 0; i < bones.size(); ++i) {
        Bone* bone = this->bone(i);
        if (bone == nullptr) continue;
        if (bone->parent != nullptr && dynamic_cast<Bone*>(bone->parent) != nullptr) {
            bone->matrix.copy(bone->parent->matrixWorld).invert();
            bone->matrix.multiply(bone->matrixWorld);
        } else {
            bone->matrix.copy(bone->matrixWorld);
        }
        bone->matrix.decompose(bone->position, bone->quaternion, bone->scale);
        bone->markLocalTransformDirty();
    }
}

void Skeleton::update() {
    TN_TRACE_OPERATION();
    updateAfterWorldWalk(0);
    if (boneTexture) boneTexture->needsUpdate();
}

void Skeleton::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    // r188 disposes each texture before clearing its slot. Pin the object across callbacks,
    // which may replace either slot. The palette and bones remain usable.
    if (auto current = boneTexture) {
        current->dispose();
        if (listenerFailed && listenerFailed()) return;
        boneTexture.reset();
    }
    if (auto previous = previousBoneTexture) {
        previous->dispose();
        if (listenerFailed && listenerFailed()) return;
        previousBoneTexture.reset();
    }
}

void Skeleton::deferWorldPalette(uint64_t firstEvaluation) {
    if (Bone::publicationCount_ != 0) return updateAfterWorldWalk(firstEvaluation);
    revokeGpuSkinning();
    paletteDue_ = true;
    paletteFirstEvaluation_ = firstEvaluation;
}

void Skeleton::updateAfterWorldWalk(uint64_t firstEvaluation) {
    revokeGpuSkinning();
    paletteDue_ = false;
    const uint64_t currentPose = poseVersion();
    if (firstEvaluation != 0 && lastPalettePoseVersion_ == currentPose &&
        lastBoneEvaluations_.size() == bones.size() && boneMatrices.size() == bones.size() * 16) {
        bool unchanged = true;
        for (std::size_t i = 0; i < bones.size(); ++i) {
            Bone* b = bone(i);
            const uint64_t eval = b ? b->lastWorldEvaluation() : 0;
            if (lastBoneEvaluations_[i] != eval) {
                unchanged = false;
                break;
            }
        }
        if (unchanged) return;
    }
    ++worldPaletteUpdates;
    ++boneMatricesVersion_;
    lastPalettePoseVersion_ = currentPose;
    lastBoneEvaluations_.resize(bones.size());
    static const Matrix4 identity{};
    for (std::size_t i = 0; i < bones.size(); ++i) {
        Bone* b = bone(i);
        if (b && (!firstEvaluation || b->lastWorldEvaluation() < firstEvaluation)) b->materializeWorldTransformIfPending();
        lastBoneEvaluations_[i] = b ? b->lastWorldEvaluation() : 0;
        const Matrix4& matrix = b ? b->matrixWorld : identity;
        // Round once at the palette store. Keep all four rows for manually supplied matrices.
        const auto& a = matrix.elements;
        const auto& inverse = boneInverses[i].elements;
        float* palette = boneMatrices.data() + i * 16;
        for (std::size_t col = 0; col < 16; col += 4) {
            const double* column = inverse.data() + col;
            for (std::size_t row = 0; row < 4; ++row)
                palette[col + row] = static_cast<float>(a[row] * column[0] + a[row + 4] * column[1] +
                                                        a[row + 8] * column[2] + a[row + 12] * column[3]);
        }
    }
}

Bone* Skeleton::getBoneByName(std::string_view name) const {
    for (std::size_t i = 0; i < bones.size(); ++i) {
        if (Bone* b = bone(i); b && b->name == name) return b;
    }
    return nullptr;
}

void SkinnedMesh::bind(std::shared_ptr<Skeleton> next, const Matrix4* matrix) {
    revokeGpuSkinning();
    skeleton = std::move(next);
    if (matrix == nullptr) {
        updateMatrixWorld(true);
        if (skeleton) skeleton->calculateInverses();
        matrix = &matrixWorld;
    }
    bindMatrix.copy(*matrix);
    bindMatrixInverse.copy(*matrix).invert();
    if (skeleton) skeleton->markPoseChanged();  // the bind is part of every palette slot
}

void SkinnedMesh::updateMatrixWorld(bool force) {
    Mesh::updateMatrixWorld(force);
    afterMatrixWorld();
}

void SkinnedMesh::afterMatrixWorld() {
    if (attached) bindMatrixInverse.copy(matrixWorld).invert();
    else bindMatrixInverse.copy(bindMatrix).invert();
}

Vector3& SkinnedMesh::getVertexPosition(uint64_t index, Vector3& target) const {
    Mesh::getVertexPosition(index, target);
    return applyBoneTransform(index, target);
}

Vector3& SkinnedMesh::getVertexNormal(uint64_t index, Vector3& target) const {
    Mesh::getVertexNormal(index, target);
    return applyBoneTransform(index, target, 0);  // three 0.188.0: src/objects/SkinnedMesh.js:222-231
}

// The largest stretch of a matrix's linear part: the longest axis when the axes are orthogonal,
// else the Frobenius norm (a sheared bone chain can stretch past its longest axis).
static double linearStretch(const Matrix4& m) {
    const auto& e = m.elements;
    const double axes[3][3] = {{e[0], e[1], e[2]}, {e[4], e[5], e[6]}, {e[8], e[9], e[10]}};
    double lengths[3], frobenius = 0;
    for (int a = 0; a < 3; ++a) {
        lengths[a] = std::sqrt(axes[a][0] * axes[a][0] + axes[a][1] * axes[a][1] + axes[a][2] * axes[a][2]);
        frobenius += lengths[a] * lengths[a];
    }
    for (int a = 0; a < 3; ++a)
        for (int b = a + 1; b < 3; ++b) {
            const double dot = axes[a][0] * axes[b][0] + axes[a][1] * axes[b][1] + axes[a][2] * axes[b][2];
            if (std::abs(dot) > 1e-6 * lengths[a] * lengths[b]) return std::sqrt(frobenius);
        }
    return std::max({lengths[0], lengths[1], lengths[2]});
}

// A rigid move re-derives `inv(mesh world) * root world` through its own floating point, so the same pose lands a few
// ulps away: compare in the noise floor, which is far below the float32 geometry the box holds.
static bool nearRoot(const std::array<double, 16>& a, const std::array<double, 16>& b) {
    for (std::size_t i = 0; i < 16; ++i)
        if (std::abs(a[i] - b[i]) > 1e-12 * (1 + std::abs(a[i]) + std::abs(b[i]))) return false;
    return true;
}
static bool nearScale(double a, double b) { return std::abs(a - b) <= 1e-12 * (1 + std::abs(a) + std::abs(b)); }

const std::vector<Vector3>& Skeleton::planCenters(uint64_t stamp, const Matrix4& inverse) {
    if (stamp != 0 && stamp == centerStamp_ && centerInverse_ == inverse.elements && centers_.size() == bones.size())
        return centers_;
    const auto& poses = planPoses(stamp);
    centers_.resize(poses.size());
    for (std::size_t j = 0; j < poses.size(); ++j) centers_[j].copy(poses[j].position).applyMatrix4(inverse);
    centerStamp_ = stamp;
    centerInverse_ = inverse.elements;
    return centers_;
}

uint64_t Skeleton::nextPlanStamp() {
    static std::atomic<uint64_t> stamp{0};
    return ++stamp;
}

const std::vector<Skeleton::PlanPose>& Skeleton::planPoses(uint64_t stamp) {
    if (stamp != 0 && stamp == planStamp_ && planPoses_.size() == bones.size()) return planPoses_;
    planStamp_ = stamp;
    ++planPoseBuilds;
    planPoses_.resize(bones.size());
    // A bone chain whose local scales are all unit stretches its world linear part exactly as its root does: one
    // `linearStretch` for the skeleton, not one per bone (PRD-872: the stress lab's 120 rigs read 7,800 bones a frame).
    bool unitScales = true;
    for (std::size_t j = 0; j < bones.size() && unitScales; ++j) {
        const Bone* bone = this->bone(j);
        if (bone == nullptr) continue;
        unitScales = bone->scale.x == 1 && bone->scale.y == 1 && bone->scale.z == 1;
    }
    double shared = 0;
    for (std::size_t j = 0; j < bones.size(); ++j) {
        PlanPose& pose = planPoses_[j];
        Bone* bone = this->bone(j);
        if (!bone) { pose.stretch = -1; continue; }
        bone->materializeWorldTransformIfPending();
        pose.position.setFromMatrixPosition(bone->matrixWorld);
        if (!unitScales) { pose.stretch = linearStretch(bone->matrixWorld); continue; }
        if (shared == 0) shared = linearStretch(bone->matrixWorld);
        pose.stretch = shared;
    }
    if (!unitScales) shared = 0;
    return planPoses_;
}

/** One vertex scan of `bindBoneReach`, with all it was measured from. */
struct SkinReach {
    uint64_t revision;
    std::array<uint64_t, 9> attributes;
    std::array<double, 16> bind;
    std::vector<Matrix4> inverses;
    std::vector<double> reach;
    bool holds;
};

const std::vector<double>* SkinnedMesh::bindBoneReach() const {
    if (!skeleton || !geometry || !geometry->attributes.count("position") || !geometry->attributes.count("skinIndex") ||
        !geometry->attributes.count("skinWeight") || skeleton->boneInverses.size() < skeleton->bones.size())
        return nullptr;
    constexpr double weightSumSlop = 1e-3;
    const auto& positions = geometry->attributes.at("position");
    const auto& indices = geometry->attributes.at("skinIndex");
    const auto& weights = geometry->attributes.at("skinWeight");
    if (indices->itemSize != 4 || weights->itemSize != 4 ||
        indices->count() < positions->count() || weights->count() < positions->count()) return nullptr;
    const std::array<uint64_t, 9> attributes{
        positions->store->id(), positions->version(), positions->store->writes(),
        indices->store->id(), indices->version(), indices->store->writes(),
        weights->store->id(), weights->version(), weights->store->writes()};
    const std::size_t bones = skeleton->bones.size();
    if (boneReachGeometry_ != geometry.get() || boneReachRevision_ != geometry->revision() ||
        boneReachSkeleton_ != skeleton.get() || boneReach_.size() != bones ||
        boneReachInverseRevision_ != skeleton->inverseRevision() ||
        boneReachAttributes_ != attributes || boneReachBind_ != bindMatrix.elements) {
        boneReachBoxStamp_ = 0;
        boneReachInverseRevision_ = skeleton->inverseRevision();
        boneReachAttributes_ = attributes;
        boneReachBind_ = bindMatrix.elements;
        boneReachGeometry_ = geometry.get();
        boneReachRevision_ = geometry->revision();
        boneReachSkeleton_ = skeleton.get();
        // Morph influences are the mesh's own, so a morphed geometry has no one answer to share.
        const bool shareable = geometry->morphPositions.empty();
        const auto inversesMatch = [&](const std::vector<Matrix4>& inverses) {
            for (std::size_t j = 0; j < bones; ++j)
                if (inverses[j].elements != skeleton->boneInverses[j].elements) return false;
            return true;
        };
        if (const auto& shared = geometry->skinReach;
            shareable && shared && shared->revision == boneReachRevision_ && shared->attributes == attributes &&
            shared->bind == boneReachBind_ && shared->reach.size() == bones && inversesMatch(shared->inverses)) {
            boneReach_ = shared->reach;
            boneReachHolds_ = shared->holds;
            return boneReachHolds_ ? &boneReach_ : nullptr;
        }
        ++geometry->skinReachScans;
        boneReach_.assign(bones, -1);
        boneReachHolds_ = true;
        // Each bone's bind-pose position: the translation of its inverse bind matrix's inverse.
        std::vector<Vector3> centers(bones);
        for (std::size_t j = 0; j < bones; ++j) {
            Matrix4 bind = skeleton->boneInverses[j];
            centers[j].setFromMatrixPosition(bind.invert());
        }
        const uint64_t count = positions->count();
        Vector3 vertex;
        for (uint64_t index = 0; boneReachHolds_ && index < count; ++index) {
            Mesh::getVertexPosition(index, vertex).applyMatrix4(bindMatrix);
            double sum = 0;
            for (int i = 0; i < 4; ++i) {
                const double weight = weights->getComponent(index, i);
                if (!std::isfinite(weight) || weight < 0) {
                    boneReachHolds_ = false;
                    break;
                }
                if (weight == 0) continue;
                const double boneIndex = indices->getComponent(index, i);
                if (!std::isfinite(boneIndex) || boneIndex < 0 || boneIndex != std::floor(boneIndex) || boneIndex >= double(bones)) {
                    boneReachHolds_ = false;
                    break;
                }
                sum += weight;
                auto& reach = boneReach_[std::size_t(boneIndex)];
                reach = std::max(reach, vertex.distanceTo(centers[std::size_t(boneIndex)]));
            }
            if (std::abs(sum - 1) > weightSumSlop) boneReachHolds_ = false;
        }
        // Each reach carries its inverse bind matrix's stretch, so a frame reads only the bone's own: the
        // product bounds the stretch of bone x inverse, exactly for a rotation with uniform scale, and spares
        // a 4x4 multiply per bone per frame (PRD-871: 0.87 ms a frame for the stress lab's 120-rig crowd).
        for (std::size_t j = 0; j < bones; ++j)
            if (boneReach_[j] >= 0) boneReach_[j] *= linearStretch(skeleton->boneInverses[j]);
        if (shareable)
            geometry->skinReach = std::make_shared<const SkinReach>(SkinReach{
                boneReachRevision_, attributes, boneReachBind_,
                {skeleton->boneInverses.begin(), skeleton->boneInverses.begin() + std::ptrdiff_t(bones)},
                boneReach_, boneReachHolds_});
    }
    return boneReachHolds_ ? &boneReach_ : nullptr;
}

bool SkinnedMesh::boneReachBounds(Box3& target, uint64_t planStamp) const {
    if (!bindBoneReach()) return false;
    constexpr double weightSumSlop = 1e-3;
    const std::size_t bones = skeleton->bones.size();
    // A skinned vertex is a weighted mean of its bones' rigid images, and each image lies within the
    // bone's reach (times the bone's scale) of the bone's posed position: the spheres' box holds it.
    // The box is `inv(mesh world) * bone position` over the bones, so it is fixed by three things: the local pose,
    // the rig-relative root (`inv(mesh world) * root world`), and the mesh scale. A rig that translates and turns
    // with the same pose reads the same three, and keeps the box it built (PRD-872: 0.64 ms a frame for 242 meshes).
    const double meshScale = linearStretch(bindMatrixInverse);
    const uint64_t pose = skeleton->poseVersion();  // a stamp, not a fold of 65 bones (PRD-878)
    const Bone* root = nullptr;
    for (std::size_t j = 0; j < bones && root == nullptr; ++j) root = skeleton->bone(j);
    Matrix4 relative;
    if (root != nullptr) { relative.copy(bindMatrixInverse); relative.multiply(root->matrixWorld); }
    if (boneReachBoxStamp_ != 0 && boneReachBoxPose_ == pose && nearScale(boneReachBoxScale_, meshScale) &&
        nearRoot(boneReachBoxRoot_, relative.elements)) {
        target = boneReachBox_;
        return !target.isEmpty();
    }
    ++boneReachBoxBuilds;
    target.makeEmpty();
    const auto& poses = skeleton->planPoses(planStamp);
    const auto& centers = skeleton->planCenters(planStamp, bindMatrixInverse);
    for (std::size_t j = 0; j < bones; ++j) {
        if (boneReach_[j] < 0) continue;
        if (poses[j].stretch < 0) return false;
        const Vector3& center = centers[j];
        const double radius = boneReach_[j] * poses[j].stretch * meshScale;
        target.min.x = std::min(target.min.x, center.x - radius);
        target.min.y = std::min(target.min.y, center.y - radius);
        target.min.z = std::min(target.min.z, center.z - radius);
        target.max.x = std::max(target.max.x, center.x + radius);
        target.max.y = std::max(target.max.y, center.y + radius);
        target.max.z = std::max(target.max.z, center.z + radius);
    }
    // The shader keeps the weight sum in homogeneous w. Allow its accepted deviation in mesh space.
    if (!target.isEmpty()) {
        const double magnitude = std::max({std::abs(target.min.x), std::abs(target.min.y), std::abs(target.min.z),
                                          std::abs(target.max.x), std::abs(target.max.y), std::abs(target.max.z)});
        target.expandByScalar(magnitude * weightSumSlop);
    }
    boneReachBox_ = target;
    boneReachBoxPose_ = pose;
    boneReachBoxScale_ = meshScale;
    boneReachBoxRoot_ = relative.elements;
    boneReachBoxStamp_ = 1;
    return !target.isEmpty();
}

Vector3& SkinnedMesh::applyBoneTransform(uint64_t index, Vector3& target, double w) const {
    const auto indices = geometry->attributes.at("skinIndex");
    const auto weights = geometry->attributes.at("skinWeight");
    Vector4 base(target.x, target.y, target.z, w), vertex;
    base.applyMatrix4(bindMatrix);
    target.set(0, 0, 0);
    Vector3 xyz;
    for (int i = 0; i < 4; ++i) {
        const double weight = weights->getComponent(index, i);
        if (weight == 0) continue;
        const double boneIndex = indices->getComponent(index, i);
        if (!skeleton || !std::isfinite(boneIndex) || boneIndex < 0 ||
            boneIndex != std::floor(boneIndex) || boneIndex >= skeleton->bones.size() ||
            boneIndex >= skeleton->boneInverses.size() || !skeleton->bone(size_t(boneIndex)))
            throw std::out_of_range("SkinnedMesh.applyBoneTransform needs a valid bone index");
        const auto j = size_t(boneIndex);
        skeleton->bone(j)->materializeWorldTransformIfPending();
        // The inverse first, then the bone, with no combined matrix (three 0.188.0: src/objects/SkinnedMesh.js:363).
        vertex.copy(base).applyMatrix4(skeleton->boneInverses[j]).applyMatrix4(skeleton->bone(j)->matrixWorld);
        target.addScaledVector(xyz.set(vertex.x, vertex.y, vertex.z), weight);
    }
    if (w == 1) return target.applyMatrix4(bindMatrixInverse);
    vertex = Vector4(target.x, target.y, target.z, base.w);
    vertex.applyMatrix4(bindMatrixInverse);
    return target.set(vertex.x, vertex.y, vertex.z);
}

void SkinnedMesh::computeBoundingBox() {
    if (!boundingBox) boundingBox = std::make_shared<Box3>();
    boundingBox->makeEmpty();
    const auto position = geometry->attributes.at("position");
    Vector3 vertex;
    for (uint64_t i = 0; i < position->count(); ++i)
        boundingBox->expandByPoint(getVertexPosition(i, vertex));
}

const Box3& SkinnedMesh::cachedBounds() {
    if (!boundingBox) computeBoundingBox();
    return *boundingBox;
}

namespace {

// three's LightShadow.copy: the receiver-side settings and the shadow camera's own frustum, which is
// what a mirrored light needs to cast the shadow the game's light casts.
void copyShadowSettings(LightShadow& to, const LightShadow& from) {
    to.intensity = from.intensity;
    to.bias = from.bias;
    to.normalBias = from.normalBias;
    to.radius = from.radius;
    to.mapSize = from.mapSize;
    to.focus = from.focus;
    to.aspect = from.aspect;
}

void copyShadow(LightShadow& to, const LightShadow& from) {
    copyShadowSettings(to, from);
    if (from.camera->type() == "OrthographicCamera")
        static_cast<OrthographicCamera&>(*to.camera).copy(static_cast<const OrthographicCamera&>(*from.camera));
    else if (from.camera->type() == "PerspectiveCamera")
        static_cast<PerspectiveCamera&>(*to.camera).copy(static_cast<const PerspectiveCamera&>(*from.camera));
}

// Construct an empty instance of `source`'s concrete Object3D subclass; null for unsupported kinds.
std::shared_ptr<Object3D> makeEmptyClone(const Object3D& source, std::string& error) {
    const auto kind = bindingType(source);
    if (kind == "Object3D") return std::make_shared<Object3D>();
    if (kind == "Group") return std::make_shared<Group>();
    if (kind == "ClippingGroup") return std::make_shared<ClippingGroup>();
    if (kind == "BundleGroup") return std::make_shared<BundleGroup>();
    if (kind == "Bone") return std::make_shared<Bone>();
    if (kind == "Scene") return std::make_shared<Scene>();
    if (kind == "Mesh") return std::make_shared<Mesh>();
    if (kind == "InstancedMesh") return std::make_shared<InstancedMesh>(nullptr, nullptr, 0);
    if (kind == "BatchedMesh") {
        const auto& batched = static_cast<const BatchedMesh&>(source);
        return std::make_shared<BatchedMesh>(batched.maxInstanceCount, batched.maxVertexCount, batched.maxIndexCount,
                                             batched.material);
    }
    if (kind == "Line") return std::make_shared<Line>();
    if (kind == "LineSegments") return std::make_shared<LineSegments>();
    if (kind == "LineLoop") return std::make_shared<LineLoop>();
    if (kind == "SkinnedMesh") return std::make_shared<SkinnedMesh>();
    if (kind == "Points") return std::make_shared<Points>();
    if (kind == "Sprite") return std::make_shared<Sprite>(static_cast<const Sprite&>(source).material);
    if (kind == "LOD") return std::make_shared<LOD>();
    if (kind == "PerspectiveCamera") return std::make_shared<PerspectiveCamera>();
    if (kind == "OrthographicCamera") return std::make_shared<OrthographicCamera>();
    if (kind == "Camera") return std::make_shared<Camera>();
    if (kind == "AmbientLight") return std::make_shared<AmbientLight>();
    if (kind == "LightProbe") return std::make_shared<LightProbe>();
    if (kind == "HemisphereLight") return std::make_shared<HemisphereLight>();
    if (kind == "DirectionalLight") return std::make_shared<DirectionalLight>();
    if (kind == "PointLight") return std::make_shared<PointLight>();
    if (kind == "RectAreaLight") return std::make_shared<RectAreaLight>();
    if (kind == "IESSpotLight") return std::make_shared<IESSpotLight>();
    if (kind == "ProjectorLight") return std::make_shared<ProjectorLight>();
    if (kind == "SpotLight") return std::make_shared<SpotLight>();
    error = "TN_NATIVE_CLONE_UNSUPPORTED: " + std::string(kind);
    return nullptr;
}

}  // namespace

bool copyObject(Object3D& target, const Object3D& source, bool recursive, std::string& error) {
    error.clear();
    if (auto* dstScene = dynamic_cast<Scene*>(&target)) {
        if (const auto* srcScene = dynamic_cast<const Scene*>(&source)) dstScene->copy(*srcScene);
        else target.copy(source);
    } else if (auto* dstPersp = dynamic_cast<PerspectiveCamera*>(&target)) {
        if (const auto* srcPersp = dynamic_cast<const PerspectiveCamera*>(&source)) dstPersp->copy(*srcPersp);
        else if (const auto* srcCam = dynamic_cast<const Camera*>(&source)) dstPersp->Camera::copy(*srcCam);
        else target.copy(source);
    } else if (auto* dstOrtho = dynamic_cast<OrthographicCamera*>(&target)) {
        if (const auto* srcOrtho = dynamic_cast<const OrthographicCamera*>(&source)) dstOrtho->copy(*srcOrtho);
        else if (const auto* srcCam = dynamic_cast<const Camera*>(&source)) dstOrtho->Camera::copy(*srcCam);
        else target.copy(source);
    } else if (auto* dstCam = dynamic_cast<Camera*>(&target)) {
        if (const auto* srcCam = dynamic_cast<const Camera*>(&source)) dstCam->copy(*srcCam);
        else target.copy(source);
    } else {
        target.copy(source);
    }

    if (auto* dstInst = dynamic_cast<InstancedMesh*>(&target)) {
        if (const auto* srcInst = dynamic_cast<const InstancedMesh*>(&source)) {
            dstInst->count = srcInst->count;
            dstInst->instanceMatrix = srcInst->instanceMatrix ? srcInst->instanceMatrix->clone() : nullptr;
            dstInst->instanceColor = srcInst->instanceColor ? srcInst->instanceColor->clone() : nullptr;
            dstInst->boundingBox = srcInst->boundingBox ? std::make_shared<Box3>(*srcInst->boundingBox) : nullptr;
            dstInst->boundingSphere =
                srcInst->boundingSphere ? std::make_shared<Sphere>(*srcInst->boundingSphere) : nullptr;
        }
    }
    if (auto* dstBatched = dynamic_cast<BatchedMesh*>(&target)) {
        if (const auto* srcBatched = dynamic_cast<const BatchedMesh*>(&source)) {
            try {
                dstBatched->copyBatch(*srcBatched);
            } catch (const std::exception& refusal) {
                error = refusal.what();
                return false;
            }
        }
    }
    if (auto* dstSkinned = dynamic_cast<SkinnedMesh*>(&target)) {
        if (const auto* srcSkinned = dynamic_cast<const SkinnedMesh*>(&source)) {
            dstSkinned->attached = srcSkinned->attached;
            dstSkinned->bindMatrix.copy(srcSkinned->bindMatrix);
            dstSkinned->bindMatrixInverse.copy(srcSkinned->bindMatrixInverse);
            dstSkinned->skeleton = srcSkinned->skeleton;
            dstSkinned->boundingBox =
                srcSkinned->boundingBox ? std::make_shared<Box3>(*srcSkinned->boundingBox) : nullptr;
        }
    }
    if (auto* dstSprite = dynamic_cast<Sprite*>(&target)) {
        if (const auto* srcSprite = dynamic_cast<const Sprite*>(&source)) dstSprite->center = srcSprite->center;
    }
    // three's LOD.copy ignores `recursive` and re-clones every level object into `levels` (which adds them as children).
    if (auto* dstLod = dynamic_cast<LOD*>(&target)) {
        if (const auto* srcLod = dynamic_cast<const LOD*>(&source)) {
            // Child listeners may edit the source, including when a node copies itself.
            const size_t count = srcLod->levels.size();
            for (size_t i = 0; i < count; ++i) {
                if (i >= srcLod->levels.size()) {
                    error = "LOD level removed during copy";
                    return false;
                }
                const auto level = srcLod->levels[i];
                auto child = cloneObject(*level.object, true, error);
                if (!child) return false;
                Event copied{"__tnCopyChild", nullptr, child.get()};
                target.dispatchEvent(copied);
                dstLod->addLevel(*child, level.distance, level.hysteresis);
            }
            dstLod->autoUpdate = srcLod->autoUpdate;
            dstLod->transition = srcLod->transition;
            return true;
        }
    }

    if (recursive) {
        const auto children = source.children;
        for (const auto* child : children) {
            auto next = cloneObject(*child, true, error);
            if (!next) return false;
            // Publish wrapper metadata before add() invokes game listeners.
            Event copied{"__tnCopyChild", nullptr, next.get()};
            target.dispatchEvent(copied);
            target.add(*next);
        }
    }
    if (auto* dstLight = dynamic_cast<Light*>(&target)) {
        if (const auto* srcLight = dynamic_cast<const Light*>(&source)) {
            dstLight->color.copy(srcLight->color);
            dstLight->intensity = srcLight->intensity;
        }
        if (auto* dstProbe = dynamic_cast<LightProbe*>(dstLight)) {
            const auto* srcProbe = dynamic_cast<const LightProbe*>(&source);
            if (!srcProbe || !srcProbe->sh || !dstProbe->sh) {
                error = "LightProbe.copy requires spherical harmonics";
                return false;
            }
            // The destination's retained sh and coefficient vectors survive copy.
            dstProbe->sh->copy(*srcProbe->sh);
        } else if (auto* dstArea = dynamic_cast<RectAreaLight*>(dstLight)) {
            if (const auto* srcArea = dynamic_cast<const RectAreaLight*>(&source)) {
                dstArea->width = srcArea->width;
                dstArea->height = srcArea->height;
            }
        } else if (auto* dstHemi = dynamic_cast<HemisphereLight*>(dstLight)) {
            if (const auto* srcHemi = dynamic_cast<const HemisphereLight*>(&source))
                dstHemi->groundColor.copy(srcHemi->groundColor);
        } else if (auto* dstDir = dynamic_cast<DirectionalLight*>(dstLight)) {
            if (const auto* srcDir = dynamic_cast<const DirectionalLight*>(&source)) {
                dstDir->target = std::make_shared<Object3D>();
                if (srcDir->target) dstDir->target->copy(*srcDir->target);
                copyShadow(dstDir->shadow, srcDir->shadow);
            }
        } else if (auto* dstPt = dynamic_cast<PointLight*>(dstLight)) {
            if (const auto* srcPt = dynamic_cast<const PointLight*>(&source)) {
                dstPt->distance = srcPt->distance;
                dstPt->decay = srcPt->decay;
                dstPt->sourceRadius = srcPt->sourceRadius;
                copyShadow(dstPt->shadow, srcPt->shadow);
            }
        } else if (auto* dstSpot = dynamic_cast<SpotLight*>(dstLight)) {
            if (const auto* srcSpot = dynamic_cast<const SpotLight*>(&source)) {
                // SpotLight.copy clones both subgraphs even for copy(source, false).
                // A target or shadow camera can lead back to a light outside the scene tree.
                static thread_local std::vector<const SpotLight*> copying;
                if (std::find(copying.begin(), copying.end(), srcSpot) != copying.end()) {
                    error = "TN_NATIVE_CLONE_UNSUPPORTED: cyclic SpotLight target or shadow camera";
                    return false;
                }
                copying.push_back(srcSpot);
                struct Pop {
                    std::vector<const SpotLight*>& path;
                    ~Pop() { path.pop_back(); }
                } pop{copying};
                dstSpot->distance = srcSpot->distance;
                dstSpot->angle = srcSpot->angle;
                dstSpot->penumbra = srcSpot->penumbra;
                dstSpot->decay = srcSpot->decay;
                const auto aim = srcSpot->target;
                const auto shadow = srcSpot->shadow;
                if (!aim || !shadow || !shadow->camera) {
                    error = "SpotLight.copy requires a target and shadow camera";
                    return false;
                }
                auto targetClone = cloneObject(*aim, true, error);
                if (!targetClone) return false;
                // Publish each clone's game metadata before assignment, as for ordinary children.
                Event copiedTarget{"__tnCopyChild", nullptr, targetClone.get()};
                target.dispatchEvent(copiedTarget);
                dstSpot->target = std::move(targetClone);
                dstSpot->map = srcSpot->map;
                auto camera = std::dynamic_pointer_cast<PerspectiveCamera>(cloneObject(*shadow->camera, true, error));
                if (!camera) {
                    if (error.empty()) error = "SpotLight.copy needs a perspective shadow camera";
                    return false;
                }
                Event copiedCamera{"__tnCopyChild", nullptr, camera.get()};
                target.dispatchEvent(copiedCamera);
                auto next = std::make_shared<LightShadow>(std::move(camera));
                copyShadowSettings(*next, *shadow);
                next->autoUpdate = shadow->autoUpdate;
                next->needsUpdate = shadow->needsUpdate;
                next->sourceRadiusFilter = shadow->sourceRadiusFilter;
                dstSpot->shadow = std::move(next);
                if (auto* ies = dynamic_cast<IESSpotLight*>(dstSpot)) {
                    if (const auto* from = dynamic_cast<const IESSpotLight*>(srcSpot)) ies->iesMap = from->iesMap;
                    else ies->iesMap = SpotLight::MapSlot{nullptr, {}, true};
                }
                if (auto* projector = dynamic_cast<ProjectorLight*>(dstSpot)) {
                    if (const auto* from = dynamic_cast<const ProjectorLight*>(srcSpot)) projector->aspect = from->aspect;
                    else projector->aspect = ProjectorLight::Aspect{std::nullopt, true};
                }
                dstSpot->sourceRadius = srcSpot->sourceRadius;
            }
        }
    }

    if (auto* mesh = dynamic_cast<Mesh*>(&target)) {
        const auto* from = dynamic_cast<const Mesh*>(&source);
        const auto* sprite = dynamic_cast<const Sprite*>(from);
        const auto* instances = dynamic_cast<const InstancedMesh*>(from);
        mesh->missingMaterial = !from || from->missingMaterial;
        mesh->material = from ? from->material : nullptr;
        mesh->materialArray = from && from->materialArray;
        if (from) mesh->materials = from->materials;
        else mesh->materials.clear();
        mesh->missingCount = !from || from->missingCount || dynamic_cast<const Line*>(from) ||
                             dynamic_cast<const Points*>(from);
        if (!mesh->missingCount) {
            const double count = sprite ? sprite->count : instances ? instances->count : from->count;
            if (auto* dst = dynamic_cast<Sprite*>(mesh)) {
                if (!(count >= 0 && count <= UINT32_MAX && std::floor(count) == count)) {
                    error = "Sprite count must be a whole number of instances";
                    return false;
                }
                dst->count = static_cast<uint32_t>(count);
            } else mesh->count = count;
        }
        if (!dynamic_cast<Sprite*>(mesh)) {
            mesh->missingGeometry = !from || from->missingGeometry;
            // BatchedMesh::copyBatch already cloned the combined geometry along with its slot offsets.
            if (!dynamic_cast<BatchedMesh*>(mesh) || !dynamic_cast<const BatchedMesh*>(from))
                mesh->geometry = from ? from->geometry : nullptr;
            mesh->hasInfluences = from && from->hasInfluences;
            if (from) mesh->morphTargetInfluences = from->morphTargetInfluences;
            else mesh->morphTargetInfluences.clear();
            mesh->morphTargetDictionary = from ? from->morphTargetDictionary : std::nullopt;
            ++mesh->dictionaryRevision;
        }
    }
    return true;
}

std::shared_ptr<Object3D> cloneObject(const Object3D& source, bool recursive, std::string& error) {
    error.clear();
    auto to = makeEmptyClone(source, error);
    if (!to) return nullptr;
    if (!copyObject(*to, source, recursive, error)) return nullptr;
    return to;
}

std::shared_ptr<Object3D> cloneSkeleton(const Object3D& source, std::string& error) {
    error.clear();
    std::unordered_map<const Object3D*, std::shared_ptr<Object3D>> copies;
    const std::function<std::shared_ptr<Object3D>(const Object3D&)> clone = [&](const Object3D& from) -> std::shared_ptr<Object3D> {
        std::shared_ptr<Object3D> to;
        const auto kind = from.type();
        if (kind == "Object3D") to = std::make_shared<Object3D>();
        else if (kind == "Group") to = std::make_shared<Group>();
        else if (kind == "ClippingGroup") to = std::make_shared<ClippingGroup>();
        else if (kind == "BundleGroup") to = std::make_shared<BundleGroup>();
        else if (kind == "Bone") to = std::make_shared<Bone>();
        else if (kind == "Mesh" || kind == "SkinnedMesh") {
            const auto& mesh = static_cast<const Mesh&>(from);
            std::shared_ptr<Mesh> next = kind == "Mesh"
                ? std::make_shared<Mesh>(mesh.geometry, mesh.material)
                : std::static_pointer_cast<Mesh>(std::make_shared<SkinnedMesh>(mesh.geometry, mesh.material));
            next->morphTargetInfluences = mesh.morphTargetInfluences;
            next->materials = mesh.materials;
            to = std::move(next);
        } else {
            error = "TN_NATIVE_SKELETON_CLONE_UNSUPPORTED: " + std::string(kind);
            return nullptr;
        }
        to->copy(from);
        copies.emplace(&from, to);
        for (const auto* child : from.children) {
            auto next = clone(*child);
            if (!next) return nullptr;
            to->add(*next);
        }
        return to;
    };
    auto root = clone(source);
    if (!root) return nullptr;
    // A source's primitives that share a Skeleton keep sharing one. A Skeleton per primitive walks the same bones again for
    // each primitive, every frame; three's clone makes one per mesh, and three's loader shares them, as this does.
    std::unordered_map<const Skeleton*, std::shared_ptr<Skeleton>> skeletons;
    for (const auto& [from, to] : copies) {
        if (from->type() != "SkinnedMesh") continue;
        const auto& mesh = static_cast<const SkinnedMesh&>(*from);
        auto& next = static_cast<SkinnedMesh&>(*to);
        next.attached = mesh.attached;
        next.bindMatrix.copy(mesh.bindMatrix);
        next.bindMatrixInverse.copy(mesh.bindMatrixInverse);
        if (mesh.boundingBox) next.boundingBox = std::make_shared<Box3>(*mesh.boundingBox);
        if (!mesh.skeleton) continue;
        if (const auto shared = skeletons.find(mesh.skeleton.get()); shared != skeletons.end()) {
            next.bind(shared->second, &mesh.bindMatrix);
            continue;
        }
        std::vector<std::shared_ptr<Bone>> bones;
        for (size_t i = 0; i < mesh.skeleton->bones.size(); ++i) {
            const auto* bone = mesh.skeleton->bone(i);
            if (bone == nullptr) { bones.push_back(nullptr); continue; }
            const auto found = copies.find(bone);
            if (found == copies.end() || found->second->type() != "Bone") {
                error = "TN_NATIVE_SKELETON_CLONE_EXTERNAL_BONE: " + bone->name;
                return nullptr;
            }
            bones.push_back(std::static_pointer_cast<Bone>(found->second));
        }
        auto copy = std::make_shared<Skeleton>(std::move(bones), mesh.skeleton->boneInverses);
        skeletons.emplace(mesh.skeleton.get(), copy);
        next.bind(std::move(copy), &mesh.bindMatrix);
    }
    return root;
}

} // namespace tn::engine
