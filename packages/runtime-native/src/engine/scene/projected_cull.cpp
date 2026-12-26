#include "engine/scene/projected_cull.h"

#include <algorithm>
#include <cmath>
#include <string_view>

#include "engine/foundation/math/Primitives.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/camera.h"
#include "engine/scene/geometry.h"
#include "engine/scene/nodes.h"
#include "engine/scene/object3d.h"

namespace tn::engine {
namespace {

constexpr double kMinDistance = 1e-4;  // render-camera-cull.ts MIN_DISTANCE

bool gHold = false;
std::vector<std::weak_ptr<Object3D>> gHeld;  // hides a held restoreAfterDraw() still owes

// core's rate roots (render-camera-cull.ts trackAnimationRate), in registration order, with core's handle for each.
struct RateRig {
    std::weak_ptr<Object3D> rig;
    const Object3D* address;
    double id;
};
std::vector<RateRig> gRateRigs;
constexpr std::size_t kRateHoldRigs = 32;     // render-camera-cull.ts RATE_HOLD_RIGS
constexpr uint64_t kRateMeasureFrames = 4;   // render-camera-cull.ts RATE_MEASURE_FRAMES

// projection-plan.ts isRenderable: three's isMesh, isSprite, isPoints and isLine classes.
bool renderable(std::string_view type) {
    return type == "Mesh" || type == "InstancedMesh" || type == "SkinnedMesh" || type == "BatchedMesh" ||
           type == "Sprite" || type == "Line" || type == "LineSegments" || type == "LineLoop" || type == "Points";
}

}  // namespace

ProjectedCull::CpuTiming ProjectedCull::cpuTiming;

// boundsOf: an InstancedMesh's own bound, else its geometry's, recomputed when the position
// buffer moved and given up on when it moves on consecutive consults (rewritten every frame).
ProjectedCull::Bound ProjectedCull::boundsOf(Node& node, const Sphere*& sphere,
                                             std::unordered_map<const BufferGeometry*, Version>& versions) {
    sphere = nullptr;
    const Mesh* mesh = node.mesh;
    if (node.batched) {
        // Packed positions are untransformed and include deleted or unused ranges.
        // Until the application supplies a batch sphere, keep the draw and full animation rate.
        sphere = static_cast<const BatchedMesh*>(mesh)->boundingSphere.get();
        return sphere ? Bound::Sphere : Bound::None;
    }
    if (node.instanced) {
        const auto& own = static_cast<const InstancedMesh*>(mesh)->boundingSphere;
        if (own) return sphere = own.get(), Bound::Sphere;
    }
    const BufferGeometry* geometry = mesh->geometry.get();
    if (geometry == nullptr) return Bound::None;
    auto& mutableGeometry = const_cast<BufferGeometry&>(*geometry);
    if (node.geometry != geometry || node.geometryRevision != geometry->revision()) {
        const auto found = geometry->attributes.find("position");
        node.position = found != geometry->attributes.end() ? found->second.get() : nullptr;
        node.geometry = geometry;
        node.geometryRevision = geometry->revision();
    }
    const bool versioned = node.position != nullptr;
    const uint32_t version = versioned ? node.position->version() : 0;
    const auto answer = [&]() -> Bound {
        sphere = geometry->boundingSphere.get();
        return sphere ? Bound::Sphere : Bound::None;
    };
    auto known = versions.find(geometry);
    if (known != versions.end() && known->second.geometry.expired()) {  // a freed geometry's address reused
        versions.erase(known);
        known = versions.end();
    }
    const auto remember = [&] {
        versions[geometry] = {std::static_pointer_cast<const BufferGeometry>(mesh->geometry), version, false, false};
    };
    if (!geometry->boundingSphere) {
        mutableGeometry.computeBoundingSphere();
        if (versioned) remember();
        return answer();
    }
    if (!versioned) return answer();
    if (known == versions.end()) {
        remember();
        return answer();
    }
    Version& v = known->second;
    if (v.version == version) {
        if (v.stale) mutableGeometry.computeBoundingSphere();
        v.changedLastConsult = false;
        v.stale = false;
        return answer();
    }
    if (!v.stale && mutableGeometry.growBoundingSphere(v.version)) {
        v.version = version;
        return answer();
    }
    v.version = version;
    if (v.changedLastConsult) {
        v.stale = true;
        return Bound::Dynamic;
    }
    mutableGeometry.computeBoundingSphere();
    v.changedLastConsult = true;
    return answer();
}

ProjectedCull::Report ProjectedCull::apply(Object3D& root, const Camera& camera, bool cameraResolved, double scale,
                                           double minimumPixels, bool enabled) {
    const double cpuBegin = cpuTiming.clock ? cpuTiming.clock() : -1;
    restore();
    Report report;
    Frustum frustum;
    const auto& e = camera.matrixWorld.elements;
    const double cameraX = e[12], cameraY = e[13], cameraZ = e[14];
    if (cameraResolved) {
        Matrix4 projectionScreen;
        projectionScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projectionScreen);
    }
    const auto visit = [&](Node& node) {
        Object3D& object = *node.object;
        ++report.considered;
        if (cameraResolved && node.cameraAttached) {
            ++report.cameraAttached;
            return;
        }
        if (object.alwaysRender) {
            ++report.marked;
            return;
        }
        if (!object.frustumCulled) {
            ++report.frustumCulled;
            return;
        }
        const Sphere* sphere = nullptr;
        const Bound bound = boundsOf(node, sphere, versions_);
        if (bound == Bound::Dynamic) {
            ++report.dynamicBounds;
            return;
        }
        if (bound == Bound::None || !(std::isfinite(sphere->radius) && sphere->radius > 0)) {
            ++report.withoutBounds;
            return;
        }
        Vector3 center = sphere->center;
        center.applyMatrix4(object.matrixWorld);
        if (object.castShadow() && (!cameraResolved || !frustum.containsPoint(center))) {
            ++report.shadowCasters;
            return;
        }
        if (!enabled || !cameraResolved) return;
        const double dx = center.x - cameraX, dy = center.y - cameraY, dz = center.z - cameraZ;
        const double distance = std::sqrt(dx * dx + dy * dy + dz * dz);
        const double worldRadius = sphere->radius * object.matrixWorld.getMaxScaleOnAxis();
        const double projected = (2 * worldRadius * scale) / std::max(distance - worldRadius, kMinDistance);
        if (projected >= minimumPixels) return;
        object.setVisible(false);
        hidden_.push_back(object.weak_from_this());
        ++report.culled;
    };
    walk(nodes_, nodesKey_, childSpans_, root, camera);
    // three's traverseVisible: a node is checked, then visited, then its children walked, so a node
    // the visit hides still has its children visited. A hidden node skips its whole subtree.
    for (uint32_t i = 0; i < nodes_.size();) {
        Node& node = nodes_[i];
        if (!node.object->visible()) {
            i = node.end;
            continue;
        }
        if (node.mesh != nullptr) visit(node);
        ++i;
    }
    if (cpuTiming.clock) {
        const double cpuEnd = cpuTiming.clock();
        ++cpuTiming.calls;
        if (cpuBegin < 0 || cpuEnd < cpuBegin || !std::isfinite(cpuBegin) || !std::isfinite(cpuEnd)) cpuTiming.available = false;
        else cpuTiming.ms += cpuEnd - cpuBegin;
    }
    return report;
}

ProjectedCull::WalkKey ProjectedCull::walkKey(const Object3D& root, const Camera& camera) {
    WalkKey key{root.subtreeKey(), camera.id(), false};
    for (const Object3D* node = root.parent; node != nullptr; node = node->parent)
        if (node == &camera) key.underCamera = true;
    return key;
}

void ProjectedCull::walk(std::vector<Node>& nodes, WalkKey& key, std::vector<ChildSpan>& spans,
                         Object3D& root, const Camera& camera) {
    const WalkKey wanted = walkKey(root, camera);
    if (key == wanted) return;
    ++rebuilds_;
    uint64_t reusedNodes = 0;
    // Only immediate-child spans are retained: a versioned child can move intact in the flat
    // list, while a changed child is walked from scratch. Rebase the end index when a child moves.
    // Never inspect a previous raw node pointer; a removed node may already have been freed.
    const bool sameView = key.root.first == wanted.root.first && key.camera == wanted.camera &&
                          key.underCamera == wanted.underCamera;
    static thread_local std::vector<Node> scratch;
    static thread_local std::unordered_map<uint64_t, ChildSpan> kept;
    kept.clear();
    // Large clustered scenes amortize the index and the copy. A small or flat tree
    // keeps the simple full walk, which also bounds the extra memory in normal kits.
    if (sameView && nodes.size() >= 4096)
        for (const ChildSpan& span : spans) kept.emplace(span.key.first, span);
    const bool reuse = !kept.empty();
    // The first build, a new camera and a flat list use the existing vector directly.
    // This avoids double storage/copies or indexing every leaf on a miss.
    std::vector<Node>& next = reuse ? scratch : nodes;
    if (!reuse) scratch.clear();
    next.clear();
    if (reuse) next.reserve(nodes.size());
    spans.clear();
    const auto append = [&](Object3D& object, bool underCamera) {
        const std::string_view type = object.type();
        const Mesh* mesh = renderable(type) ? static_cast<const Mesh*>(&object) : nullptr;
        next.push_back({&object, mesh, 0, underCamera, type == "InstancedMesh", type == "BatchedMesh"});
    };
    const auto add = [&](auto& self, Object3D& object, bool underCamera) -> void {
        const auto index = uint32_t(next.size());
        append(object, underCamera);
        const bool childrenUnderCamera = underCamera || &object == &camera;
        for (Object3D* child : object.children) self(self, *child, childrenUnderCamera);
        next[index].end = uint32_t(next.size());
    };
    append(root, wanted.underCamera);
    const bool childrenUnderCamera = wanted.underCamera || &root == &camera;
    for (Object3D* child : root.children) {
        const uint32_t start = uint32_t(next.size());
        const auto childKey = child->subtreeKey();
        const auto found = reuse ? kept.find(childKey.first) : kept.end();
        if (found != kept.end() && found->second.key == childKey) {
            const auto& span = found->second;
            reusedNodes += span.count;
            next.insert(next.end(), nodes.begin() + span.start, nodes.begin() + span.start + span.count);
            // A rebuild formerly discarded the attribute lookup cache too. Preserve that invalidation
            // boundary (a replaced geometry could have reused an address and revision).
            for (uint32_t i = start; i < next.size(); ++i) {
                next[i].end = next[i].end - span.start + start;
                next[i].geometry = nullptr;
                next[i].geometryRevision = 0;
                next[i].position = nullptr;
            }
        } else {
            add(add, *child, childrenUnderCamera);
        }
        const uint32_t count = uint32_t(next.size()) - start;
        if (count >= 16) spans.push_back({childKey, start, count});
    }
    next[0].end = uint32_t(next.size());
    if (reuse) {
        nodes.swap(scratch);
        scratch.clear();
    }
    key = wanted;
    waste::debugAdd(waste::counters().cullWalkRebuilds);
    waste::debugAdd(waste::counters().cullWalkReusedNodes, reusedNodes);
    waste::debugAdd(waste::counters().cullWalkBuiltNodes, nodes.size() - reusedNodes);
}

ProjectedCull::RateView& ProjectedCull::rateView(const Camera& camera) {
    for (auto it = rateViews_.begin(); it != rateViews_.end();)
        it = it->second.shared && it->second.camera.expired() ? rateViews_.erase(it) : std::next(it);
    auto& view = rateViews_[camera.id()];
    view.camera = camera.weak_from_this();
    view.shared = !view.camera.expired();
    return view;
}

std::vector<double> ProjectedCull::bandRates(const std::vector<Object3D*>& rigs, const Camera& camera,
                                             bool cameraResolved, double scale) {
    auto& rigWalks_ = rateView(camera).rigs;
    std::vector<double> rates(rigs.size(), 0.0);
    const auto& e = camera.matrixWorld.elements;
    const double cameraX = e[12], cameraY = e[13], cameraZ = e[14];
    double fx = -e[8], fy = -e[9], fz = -e[10];
    double length = std::hypot(fx, fy, fz);
    if (!(length > 0)) length = 1;  // core's `|| 1`
    fx /= length, fy /= length, fz /= length;
    Frustum frustum;
    if (cameraResolved) {
        Matrix4 projectionScreen;
        projectionScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projectionScreen);
    }
    // three's Ray.intersectsSphere off the camera's forward centre ray.
    const auto rayMeets = [&](const Vector3& c, double radius) {
        if (radius < 0) return false;
        const double dx = c.x - cameraX, dy = c.y - cameraY, dz = c.z - cameraZ;
        const double along = dx * fx + dy * fy + dz * fz;
        if (along < 0) return dx * dx + dy * dy + dz * dz <= radius * radius;
        const double ox = dx - fx * along, oy = dy - fy * along, oz = dz - fz * along;
        return ox * ox + oy * oy + oz * oz <= radius * radius;
    };
    for (auto it = rigWalks_.begin(); it != rigWalks_.end();)
        it = it->second.rig.expired() ? rigWalks_.erase(it) : std::next(it);
    for (std::size_t r = 0; r < rigs.size(); ++r) {
        Object3D& rig = *rigs[r];
        RigWalk& rigWalk = rigWalks_[&rig];
        if (rigWalk.rig.lock().get() != &rig) {
            rigWalk.frame = 0, rigWalk.rate = 0;
            rigWalk.rig = rig.weak_from_this();
        }
        walk(rigWalk.nodes, rigWalk.key, rigWalk.childSpans, rig, camera);
        // The rig's sphere so far this walk: x, y, z, radius (render-camera-cull.ts #rigSphere).
        bool grown = false;
        double ux = 0, uy = 0, uz = 0, ur = 0;
        double rate = 0;
        for (uint32_t i = 0; i < rigWalk.nodes.size();) {
            Node& node = rigWalk.nodes[i];
            if (!node.object->visible()) {
                i = node.end;
                continue;
            }
            ++i;
            if (node.mesh == nullptr) continue;
            const Object3D& object = *node.object;
            double partRate = 1;
            const Sphere* sphere = nullptr;
            if (cameraResolved && !node.cameraAttached && !object.alwaysRender && object.frustumCulled &&
                boundsOf(node, sphere, bandVersions_) == Bound::Sphere && std::isfinite(sphere->radius) &&
                sphere->radius > 0) {
                Vector3 center = sphere->center;
                center.applyMatrix4(object.matrixWorld);
                const double radius = sphere->radius * object.matrixWorld.getMaxScaleOnAxis();
                if (!rayMeets(center, radius)) {
                    if (!(radius > 0)) {
                        partRate = 8;  // a part scaled to nothing leaves the rig to its other parts
                    } else {
                        if (!grown) {
                            grown = true;
                            ux = center.x, uy = center.y, uz = center.z, ur = radius;
                        } else {
                            const double distance = std::hypot(center.x - ux, center.y - uy, center.z - uz);
                            if (distance + radius > ur) {
                                if (distance + ur <= radius) {
                                    ux = center.x, uy = center.y, uz = center.z, ur = radius;
                                } else {
                                    const double next = (distance + ur + radius) / 2;
                                    const double shift = (next - ur) / distance;
                                    ux += (center.x - ux) * shift, uy += (center.y - uy) * shift;
                                    uz += (center.z - uz) * shift, ur = next;
                                }
                            }
                        }
                        if (!frustum.intersectsSphere(Sphere(Vector3(ux, uy, uz), ur))) {
                            partRate = 8;
                        } else {
                            const double distance = std::hypot(ux - cameraX, uy - cameraY, uz - cameraZ);
                            const double pixels = (2 * ur * scale) / std::max(distance - ur, kMinDistance);
                            // PRD-570's provisional pixel bands.
                            partRate = pixels >= 128 ? 1 : pixels >= 32 ? 2 : pixels >= 8 ? 4 : 8;
                        }
                    }
                }
            }
            rate = rate == 0 ? partRate : std::min(rate, partRate);
        }
        rates[r] = rate;
    }
    return rates;
}

void ProjectedCull::trackRate(Object3D& rig, double id) {
    const auto found = std::find_if(gRateRigs.begin(), gRateRigs.end(), [&](const RateRig& entry) {
        return entry.address == &rig && !entry.rig.expired();
    });
    if (found != gRateRigs.end()) {
        if (id < 0) gRateRigs.erase(found);
        else found->id = id;
    } else if (id >= 0) {
        gRateRigs.push_back({rig.weak_from_this(), &rig, id});
    }
}

std::optional<std::vector<double>> ProjectedCull::bandAnimation(Object3D& root, const Camera& camera,
                                                                bool cameraResolved, double scale, uint64_t frame) {
    auto& rigWalks_ = rateView(camera).rigs;
    std::vector<double> pairs;
    // A freed rig is reported once, so core drops the state it kept under that id.
    std::erase_if(gRateRigs, [&](const RateRig& entry) {
        if (!entry.rig.expired()) return false;
        pairs.push_back(entry.id);
        pairs.push_back(-1);
        return true;
    });
    const auto tracked = [](const Object3D* node) {
        return std::any_of(gRateRigs.begin(), gRateRigs.end(), [&](const RateRig& entry) { return entry.address == node; });
    };
    // render-camera-cull.ts #nestedRigs: a rig under a rig is banded by the outer rig's walk, in core.
    for (const RateRig& entry : gRateRigs)
        for (const Object3D* node = entry.address->parent; node != nullptr; node = node->parent)
            if (tracked(node)) return std::nullopt;
    bool rootShown = true;
    for (const Object3D* node = &root; node != nullptr; node = node->parent) rootShown = rootShown && node->visible();
    const bool holds = rootShown && gRateRigs.size() >= kRateHoldRigs;
    // render-camera-cull.ts #reaches: it and every parent up to the root are shown.
    const auto reaches = [&](const Object3D& rig) {
        if (!rig.visible()) return false;
        for (const Object3D* node = rig.parent; node != nullptr; node = node->parent) {
            if (!node->visible()) return false;
            if (node == &root) return true;
        }
        return &rig == &root;
    };
    std::vector<Object3D*> measured;
    std::vector<double> measuredIds;
    uint64_t turn = frame;
    for (const RateRig& entry : gRateRigs) {
        Object3D& rig = *const_cast<Object3D*>(entry.address);
        if (!reaches(rig)) continue;
        turn += 1;
        const auto known = rigWalks_.find(&rig);
        if (known != rigWalks_.end() && known->second.root == root.id() &&
            !known->second.rig.expired() && known->second.rig.lock().get() == &rig && known->second.rate > 0) {
            // A repeated view in the same frame neither advances nor measures the hold turn twice.
            if (known->second.frame == frame ||
                (holds && turn % kRateMeasureFrames != 0 && known->second.frame + 1 == frame)) {
                known->second.frame = frame;
                pairs.push_back(entry.id);
                pairs.push_back(known->second.rate);
                continue;
            }
        }
        measured.push_back(&rig);
        measuredIds.push_back(entry.id);
    }
    const std::vector<double> rates = bandRates(measured, camera, cameraResolved, scale);
    for (std::size_t i = 0; i < rates.size(); ++i) {
        if (rates[i] == 0) continue;  // no part visited: core leaves that state alone
        RigWalk& rigWalk = rigWalks_[measured[i]];
        rigWalk.root = root.id();
        rigWalk.frame = frame;
        rigWalk.rate = rates[i];
        pairs.push_back(measuredIds[i]);
        pairs.push_back(rates[i]);
    }
    return pairs;
}

void ProjectedCull::restore() {
    for (const auto& weak : hidden_)
        if (const auto object = weak.lock()) object->setVisible(true);
    hidden_.clear();
}

void ProjectedCull::restoreAfterDraw() {
    if (!gHold) return restore();
    gHeld.insert(gHeld.end(), hidden_.begin(), hidden_.end());
    hidden_.clear();
}

void ProjectedCull::holdRestores(bool hold) { gHold = hold; }

void ProjectedCull::releaseHeld() {
    for (const auto& weak : gHeld)
        if (const auto object = weak.lock()) object->setVisible(true);
    gHeld.clear();
}

}  // namespace tn::engine
