// The scene classes in the engine's one binding registry (PRD-508). The differential fixture driver
// and the C ABI drive the same registry, so a fixture and a `tn_invoke` call reach the same method.
//
// Members are read two ways, because the protocol asks for both. A dotted path (`position.x`,
// `matrixWorld.elements`) is a getter or setter on the owning object. A whole member (`position`) is
// a *method* that answers a Ref to the member itself — not a copy — because the getter signature
// carries no Store and a Store is what turns a native pointer into a caller-visible object. So
// `object.position` is one vector, the same Ref on every call, and writing through it writes the
// object's own vector.
//
// `rotation.x`/`y`/`z` write the component and then call Euler::notify(), as three's Euler setters
// fire _onChangeCallback, so the quaternion follows; a JS `mesh.rotation.x = v` reaches the same
// notify through the Euler member's own setters.

#include "engine/renderer/projection/plan.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/projected_cull.h"
#include "engine/scene/sight_field.h"
#include "engine/scene/sprite_batch.h"
#include "engine/renderer/lod/instanced_lod.h"
#include "engine/renderer/lod/model_lod.h"
#include "engine/abi/bindings.h"
#include "engine/abi/pooled_shared.h"
#include "engine/animation/mixer.h"
#include "engine/animation/skinning/skeleton.h"

#include <cmath>

#include "engine/foundation/math/Euler.h"
#include "engine/foundation/math/Matrix.h"
#include "engine/foundation/math/Primitives.h"
#include "engine/foundation/math/Quaternion.h"
#include "engine/foundation/math/Vector.h"
#include "engine/scene/camera.h"
#include "engine/scene/raycaster.h"
#include "engine/scene/geometry.h"
#include "engine/scene/material.h"
#include "engine/scene/nodes.h"
#include "engine/scene/texture.h"
#include "engine/foundation/job_pool.h"
#include "engine/scene/lights.h"
#include "engine/scene/object3d.h"
#include "engine/scene/pose_history.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <cstring>
#include <cstdint>
#include <memory>
#include <unordered_map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace tn::binding {

using namespace tn::engine;

namespace {

double optional(const Args& a, size_t i, double fallback) {
    return i < a.size() && a.at(i).kind != Value::Kind::Null ? number(a.at(i)) : fallback;
}

bool flag(const Value& v) { return v.kind == Value::Kind::Bool ? v.flag : number(v) != 0; }

bool boolean(const Args& a, size_t i, bool fallback) {
    return i < a.size() && a.at(i).kind != Value::Kind::Null && a.at(i).kind != Value::Kind::Undefined ? flag(a.at(i))
                                                                                                       : fallback;
}

template <typename T>
T* as(void* self) {
    return static_cast<T*>(self);
}

Value numbers(const double* values, size_t count) {
    return Value::list(std::vector<double>(values, values + count));
}

double component3(const Vector3& v, int i) { return i == 0 ? v.x : (i == 1 ? v.y : v.z); }

void setComponent3(Vector3& v, int i, double value) {
    (i == 0 ? v.x : (i == 1 ? v.y : v.z)) = value;
}

double component4(const Quaternion& q, int i) {
    const std::array<double, 4> a = q.toArray();
    return a[i];
}

void setComponent4(Quaternion& q, int i, double value) {
    const std::array<double, 4> a = q.toArray();
    q.set(i == 0 ? value : a[0], i == 1 ? value : a[1], i == 2 ? value : a[2],
          i == 3 ? value : a[3]);
}

/** Registers `<prefix>.x`/`y`/`z` for a Vector3 field, read and written. */
template <typename T, typename Field>
void nestedVector(ClassBinding& b, const char* prefix, Field field) {
    for (int i = 0; i < 3; ++i) {
        const std::string path = std::string(prefix) + "." + "xyz"[i];
        b.getters[path] = [field, i](void* self) { as<T>(self)->materializeLocalTransform(); return Value::of(component3(std::invoke(field, *as<T>(self)), i)); };
        b.setters[path] = [field, i](void* self, const Value& v) {
            as<T>(self)->prepareLocalTransformWrite();
            setComponent3(std::invoke(field, *as<T>(self)), i, number(v));
            as<T>(self)->markLocalTransformDirty();
        };
    }
}

/** Registers `<prefix>.x`/`y`/`z`/`w` for a Quaternion field, read and written. */
template <typename T, typename Field>
void nestedQuaternion(ClassBinding& b, const char* prefix, Field field) {
    const char* const names[4] = {"x", "y", "z", "w"};
    for (int i = 0; i < 4; ++i) {
        const std::string path = std::string(prefix) + "." + names[i];
        b.getters[path] = [field, i](void* self) { as<T>(self)->materializeLocalTransform(); return Value::of(component4(std::invoke(field, *as<T>(self)), i)); };
        b.setters[path] = [field, i](void* self, const Value& v) {
            as<T>(self)->prepareLocalTransformWrite();
            setComponent4(std::invoke(field, *as<T>(self)), i, number(v));  // Quaternion::set notifies
        };
    }
}

/** Registers `<prefix>.elements` for a Matrix4 field: three's column-major array. */
template <typename T, typename Field>
void nestedMatrix(ClassBinding& b, const char* prefix, Field field) {
    b.getters[std::string(prefix) + ".elements"] = [field](void* self) {
        auto& matrix = std::invoke(field, *as<T>(self));
        Object3D::prepareTransformView(&matrix);
        return numbers(matrix.elements.data(), 16);
    };
    // A whole-array write, as `matrixWorld.multiplyMatrices` lands through a value view. Like a write through
    // the member alias, it replaces the sixteen numbers and tells nothing else.
    b.setters[std::string(prefix) + ".elements"] = [field, prefix](void* self, const Value& v) {
        const std::vector<double> values = numbersOf(v);
        if (values.size() != 16) throw Unsupported{std::string(prefix) + ".elements needs sixteen numbers"};
        auto& matrix = std::invoke(field, *as<T>(self));
        Object3D::prepareTransformView(&matrix);
        std::copy(values.begin(), values.end(), matrix.elements.begin());
    };
}

/**
 * A method that answers the Ref of one of `self`'s own members. `memberAlias` resolves `self`
 * through the caller, so the Ref keeps the owner alive and is the same value on every call.
 */
template <typename Owner, typename M>
Method memberAliasMethod(M Owner::*field, const char* cls) {
    return [field, cls](void* self, const Args&, Store& store) {
        return memberAlias(store, self, as<Owner>(self)->*field, cls);
    };
}

template <typename Owner, typename M>
Method memberAliasMethod(M& (Owner::*field)(), const char* cls) {
    return [field, cls](void* self, const Args&, Store& store) {
        return memberAlias(store, self, (as<Owner>(self)->*field)(), cls);
    };
}

std::shared_ptr<void> makeNode() { return std::static_pointer_cast<void>(std::make_shared<Object3D>()); }

// ---------------------------------------------------------------------------- Object3D

/** A found descendant as its own Ref; a borrowed (C++-owned) object has no shared owner to hand out. */
Value foundObject(Store& store, Object3D* found) {
    if (found == nullptr) return Value{};
    std::shared_ptr<Object3D> shared = found->weak_from_this().lock();
    if (!shared) throw Unsupported{"the object found is not shared-owned"};
    return store.share(std::string(bindingType(*found)), std::static_pointer_cast<void>(shared));
}

// The projected-size cull's state for a root, kept while the root lives (a freed root's slot is
// dropped the next time any root asks).
ProjectedCull& projectedCullOf(Object3D& root) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, ProjectedCull>> culls;
    for (auto it = culls.begin(); it != culls.end();)
        it = it->second.first.expired() ? culls.erase(it) : std::next(it);
    auto& entry = culls[&root];
    if (entry.first.expired()) entry = {root.weak_from_this(), ProjectedCull{}};
    return entry.second;
}

// core's AutoBatch movement guard (auto-batch.ts) on the engine: each merged source's local state as it
// was merged, compared in place. A JS check reads each field across the bridge (a few microseconds a
// source, so 8,000 sources took 40 frames a lap); here a lap of the same fields costs nanoseconds a source.
struct SourceGuard {
    // position, quaternion, scale, visible, castShadow, receiveShadow, renderOrder, layers mask,
    // matrixAutoUpdate off, and the manual matrix when it is off: what core's `writeStamp` reads.
    struct Entry {
        std::weak_ptr<Object3D> owner;  // expired: the source was freed, which counts as a change
        Object3D* object = nullptr;
        const Mesh* mesh = nullptr;     // the cast, done once
        const Object3D* parent = nullptr;
        const void* geometry = nullptr;
        const void* material = nullptr;
        std::size_t index = 0;          // where the caller listed it
        std::array<double, 15> lanes{};
        bool manual = false;
        std::array<double, 16> matrix{};
        bool out = false;
    };
    std::vector<Entry> entries;
    std::size_t cursor = 0;
    // The merged sources' ancestors (PRD-828): few, and one moved parent moves thousands of sources, so all of
    // them are checked every frame, as core's #checkAncestors did in JS.
    std::vector<Entry> ancestors;

    static void lanesOf(Object3D& object, std::array<double, 15>& into) {
        into = {object.position.x, object.position.y, object.position.z, object.quaternion.x,
                object.quaternion.y, object.quaternion.z, object.quaternion.w, object.scale.x,
                object.scale.y, object.scale.z, object.authoredVisible() ? 1.0 : 0.0, object.castShadow() ? 1.0 : 0.0,
                object.receiveShadow() ? 1.0 : 0.0, double(object.renderOrder()), object.layers().mask};
    }
    static void watch(Object3D& object, Entry& entry) {
        object.materializeLocalTransform();
        entry.owner = object.weak_from_this();
        entry.object = &object;
        entry.mesh = dynamic_cast<const Mesh*>(&object);
        entry.parent = object.parent;
        entry.geometry = entry.mesh ? entry.mesh->geometry.get() : nullptr;
        entry.material = entry.mesh ? entry.mesh->material.get() : nullptr;
        lanesOf(object, entry.lanes);
        entry.manual = !object.matrixAutoUpdate;
        if (entry.manual)
            for (std::size_t element = 0; element < 16; ++element) entry.matrix[element] = object.matrix.elements[element];
    }
    // As core's `!==`, except that a NaN held still is still.
    static bool held(double now, double then) { return now == then || (std::isnan(now) && std::isnan(then)); }
    /** Whether the source still holds the state it was watched with. */
    static bool same(const Entry& entry) {
        if (entry.owner.expired()) return false;
        Object3D& object = *entry.object;
        object.materializeLocalTransform();
        if (object.parent != entry.parent || object.matrixAutoUpdate == entry.manual) return false;
        if (entry.mesh && (entry.mesh->geometry.get() != entry.geometry || entry.mesh->material.get() != entry.material))
            return false;
        std::array<double, 15> lanes;
        lanesOf(object, lanes);
        for (std::size_t lane = 0; lane < lanes.size(); ++lane)
            if (!held(lanes[lane], entry.lanes[lane])) return false;
        if (entry.manual)
            for (std::size_t element = 0; element < 16; ++element)
                if (!held(object.matrix.elements[element], entry.matrix[element])) return false;
        return true;
    }
};

// PRD-898 J1: a frozen root's transform as static-transform.ts `writeSnapshot` records it: position,
// quaternion, scale, local matrix, then the parent's world matrix (identity with none).
constexpr std::size_t kStaticSnapshot = 3 + 4 + 3 + 16 + 16;
struct StaticWatch {
    std::array<double, kStaticSnapshot> snapshot{};
    bool watched = false;
};

// The parent's world matrix part of a record (16 numbers); a root with no parent records the identity.
void writeStaticParent(Object3D* parent, double* into) {
    if (parent != nullptr) parent->joinDeferredWorldTransform();
    for (int i = 0; i < 16; ++i) into[i] = parent != nullptr ? double(parent->matrixWorld.elements[i]) : (i % 5 == 0 ? 1.0 : 0.0);
}

// The root's own part of a record (26 numbers): position, quaternion, scale and local matrix.
void writeStaticOwn(Object3D& root, std::array<double, kStaticSnapshot>& into) {
    into[0] = root.position.x;
    into[1] = root.position.y;
    into[2] = root.position.z;
    into[3] = root.quaternion.x;
    into[4] = root.quaternion.y;
    into[5] = root.quaternion.z;
    into[6] = root.quaternion.w;
    into[7] = root.scale.x;
    into[8] = root.scale.y;
    into[9] = root.scale.z;
    for (int i = 0; i < 16; ++i) into[10 + i] = root.matrix.elements[i];
}

void writeStaticSnapshot(Object3D& root, std::array<double, kStaticSnapshot>& into) {
    writeStaticOwn(root, into);
    writeStaticParent(root.parent, into.data() + 26);
}

// A frozen root and its record. The record lives in `staticWatchOf`'s map, whose nodes stay put on a rehash
// and are erased only once their root is gone, so the pointer is read only after `object` locks.
struct StaticRoot {
    std::weak_ptr<Object3D> object;
    StaticWatch* watch;
};

// The frozen set core handed over last (`__tnStaticRoots`), in its order.
std::vector<StaticRoot>& staticRoots() {
    static std::vector<StaticRoot> roots;
    return roots;
}

StaticWatch& staticWatchOf(Object3D& root) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, StaticWatch>> watches;
    auto& entry = watches[&root];
    if (entry.first.expired()) {
        for (auto it = watches.begin(); it != watches.end();)
            it = (it->first != &root && it->second.first.expired()) ? watches.erase(it) : std::next(it);
        entry = {root.weak_from_this(), StaticWatch{}};
    }
    return entry.second;
}

// PRD-898 J4: the spheres a posed-bounds root measures, as core's envelope lists them.
struct SphereSet {
    struct CompiledNode {
        std::weak_ptr<Object3D> weak;
        const Object3D* raw = nullptr;
        int32_t parentIdx = -1;
        bool isBone = false;
        bool hasChild = false;  // no child composes against this node, so only its origin is measured
    };
    std::vector<std::weak_ptr<Object3D>> objects;
    std::vector<double> radii;
    std::vector<CompiledNode> nodes;
    std::vector<std::pair<int32_t, double>> sphereNodeIndices;
    const Object3D* compiledModel = nullptr;
    uint64_t compiledSubtree = 0;
    bool compiledValid = false;
    bool compiledCanFast = false;
    std::vector<std::array<double, 10>> cachedNodeTrs;
    std::vector<std::array<double, 4>> cachedHeightRows;
    std::vector<uint8_t> nodeChangedScratch;
    bool cachedPoseValid = false;
    std::array<double, 4> modelHeightRow{};
    double cachedMinY = 0.0;
    // Whether `model` hangs under the group the last `__tnGroundSnapApply` named; the chain to the root only
    // moves on a hierarchy change, so this is a compare a frame instead of a walk up the spine.
    const Object3D* cachedCarriesGroup = nullptr;
    uint64_t cachedCarriesHierarchy = 0;
    bool cachedCarriesValid = false;
    bool cachedCarriesValue = false;
    // A rig whose every bone holds a deferred pose stands still while no skeleton holding it ticked and no
    // non-bone link moved: the set answers its cached lowest without visiting a bone.
    std::vector<std::pair<std::shared_ptr<std::atomic<uint64_t>>, uint64_t>> cachedSkeletonVersions;
    std::vector<uint32_t> nonBoneIndices;
    std::vector<uint64_t> cachedBoneVersions;  // the deferredVersion each bone's cachedNodeTrs was read at; 0 = none
    bool allBonesDeferred = false;
    bool skeletonVersionsBuilt = false;
};

SphereSet& sphereSetOf(Object3D& root) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, SphereSet>> sets;
    auto& entry = sets[&root];
    if (entry.first.expired()) {
        for (auto it = sets.begin(); it != sets.end();)
            it = (it->first != &root && it->second.first.expired()) ? sets.erase(it) : std::next(it);
        entry = {root.weak_from_this(), SphereSet{}};
    }
    return entry.second;
}

// PRD-1048 phase 2: the objects a worldPositions call reads, held weakly and keyed to its carrier.
struct WorldPositionSet {
    std::vector<std::weak_ptr<Object3D>> objects;
    bool attached = false;
};

WorldPositionSet& worldPositionSetOf(Object3D& carrier) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, WorldPositionSet>> sets;
    auto& entry = sets[&carrier];
    if (entry.first.expired()) {
        for (auto it = sets.begin(); it != sets.end();)
            it = (it->first != &carrier && it->second.first.expired()) ? sets.erase(it) : std::next(it);
        entry = {carrier.weak_from_this(), WorldPositionSet{}};
    }
    return entry.second;
}

// PRD-1048 phase 4: core's SightField, keyed to its carrier.
SightField& sightFieldOf(Object3D& carrier) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, SightField>> fields;
    auto& entry = fields[&carrier];
    if (entry.first.expired()) {
        for (auto it = fields.begin(); it != fields.end();)
            it = (it->first != &carrier && it->second.first.expired()) ? fields.erase(it) : std::next(it);
        entry = {carrier.weak_from_this(), SightField{}};
    }
    return entry.second;
}

// One GroundSnap: `model`'s lowest posed point meets `surfaceY` by moving `group`.
struct GroundSnapJob {
    Object3D& model;
    Object3D& group;
    double surfaceY, dt, maxRate;
    bool enabled;
    double biasY;
    SphereSet& set;
};

// The lowest point from the set's compiled chain, or false when the rig needs the full matrix walk. `model`'s own
// world matrix must be current. Writes nothing but the job's own set, so jobs over distinct models run in parallel.
bool groundSnapFastLowest(GroundSnapJob& snap, double& lowest) {
    SphereSet& set = snap.set;
    const Object3D& model = snap.model;
    const double biasY = snap.biasY;
    // Only descendants enter a compiled chain. Spawning a sibling leaves it intact, while
    // removing or destroying a link stamps the model. The group above still needs the global version.
    const uint64_t subtree = model.subtreeVersion();
    const auto compiled = [&] { return set.compiledValid && set.compiledSubtree == subtree && set.compiledModel == &model; };
    if (!(compiled() && set.compiledCanFast && !set.nodes.empty())) {
        for (const auto& weakObj : set.objects) {
            if (weakObj.expired())
                throw Unsupported{"__tnGroundSnapApply: an attached object is gone; attach again"};
        }
    }
    if (!compiled()) {
        set.nodes.clear();
        set.sphereNodeIndices.clear();
        set.compiledModel = &model;
        set.compiledSubtree = subtree;
        // Only a finished build is valid: a set that throws on a dead object above is rebuilt next call.
        set.compiledValid = false;
        set.compiledCanFast = true;
        set.cachedPoseValid = false;
        set.cachedNodeTrs.clear();
        set.cachedHeightRows.clear();
        set.nonBoneIndices.clear();
        set.cachedSkeletonVersions.resize(0);
        set.cachedBoneVersions.clear();
        set.allBonesDeferred = false;
        set.skeletonVersionsBuilt = false;
        static thread_local std::vector<const Object3D*> buildChain;
        for (size_t i = 0; i < set.objects.size(); ++i) {
            const std::shared_ptr<Object3D> held = set.objects[i].lock();
            if (!held) throw Unsupported{"__tnGroundSnapApply: an attached object is gone; attach again"};
            buildChain.clear();
            const Object3D* cur = held.get();
            bool reached = false;
            while (cur != nullptr) {
                if (cur == &model) {
                    reached = true;
                    break;
                }
                buildChain.push_back(cur);
                cur = cur->parent;
            }
            if (!reached) {
                set.compiledCanFast = false;
                break;
            }
            int32_t parentIdx = -1;
            for (std::size_t idx = buildChain.size(); idx-- > 0;) {
                const Object3D* n = buildChain[idx];
                int32_t foundIdx = -1;
                for (std::size_t ni = 0; ni < set.nodes.size(); ++ni) {
                    if (set.nodes[ni].raw == n) {
                        foundIdx = static_cast<int32_t>(ni);
                        break;
                    }
                }
                if (foundIdx < 0) {
                    foundIdx = static_cast<int32_t>(set.nodes.size());
                    set.nodes.push_back({const_cast<Object3D*>(n)->weak_from_this(), n, parentIdx,
                                         n->type() == "Bone"});
                }
                // A parent is pushed before its children, so linking a child marks its parent.
                if (parentIdx >= 0) set.nodes[static_cast<std::size_t>(parentIdx)].hasChild = true;
                parentIdx = foundIdx;
            }
            set.sphereNodeIndices.emplace_back(parentIdx, set.radii[i]);
        }
        for (std::size_t ni = 0; ni < set.nodes.size(); ++ni)
            if (!set.nodes[ni].isBone) set.nonBoneIndices.push_back(static_cast<uint32_t>(ni));
        set.compiledValid = true;
    }

    if (set.compiledCanFast && !set.nodes.empty()) {
        const std::size_t nCount = set.nodes.size();
        if (set.cachedNodeTrs.size() != nCount || set.cachedHeightRows.size() != nCount) {
            set.cachedPoseValid = false;
            set.cachedNodeTrs.resize(nCount);
            set.cachedHeightRows.resize(nCount);
        }
        // Only world Y reaches the minimum. Factor out the model translation so walking
        // a held pose can reuse the same rows and minimum, even under a tilted parent.
        const auto& mw = model.matrixWorld.elements;
        const std::array<double, 4> heightRow{mw[1], mw[5], mw[9], 0.0};
        if (set.modelHeightRow != heightRow) {
            set.modelHeightRow = heightRow;
            set.cachedPoseValid = false;
        }
        if (set.nodeChangedScratch.size() != nCount) set.nodeChangedScratch.resize(nCount);
        if (set.cachedBoneVersions.size() != nCount) set.cachedBoneVersions.assign(nCount, 0);
        bool fastOk = true;
        bool anyNodeChanged = !set.cachedPoseValid;
        // The set compiled at this hierarchy version, so every node still hangs under `model` and is
        // alive: a linked node's death moves the version. No per-node weak check is needed here.
        bool rigHeld = set.cachedPoseValid && set.allBonesDeferred && !set.cachedSkeletonVersions.empty();
        for (std::size_t k = 0; rigHeld && k < set.cachedSkeletonVersions.size(); ++k) {
            const auto& [version, seen] = set.cachedSkeletonVersions[k];
            rigHeld = version->load(std::memory_order_relaxed) == seen;
        }
        for (std::size_t k = 0; rigHeld && k < set.nonBoneIndices.size(); ++k) {
            const uint32_t ni = set.nonBoneIndices[k];
            const Object3D& n = *set.nodes[ni].raw;
            const auto& t = set.cachedNodeTrs[ni];
            rigHeld = n.matrixAutoUpdate && n.matrixWorldAutoUpdate && !n.pivot.has_value() &&
                t[0] == n.position.x && t[1] == n.position.y && t[2] == n.position.z &&
                t[3] == n.quaternion.x && t[4] == n.quaternion.y && t[5] == n.quaternion.z &&
                t[6] == n.quaternion.w && t[7] == n.scale.x && t[8] == n.scale.y && t[9] == n.scale.z;
        }
        bool allDeferred = true, sawBone = false;
        for (std::size_t ni = 0; !rigHeld && ni < nCount; ++ni) {
            const auto& node = set.nodes[ni];
            const Object3D& n = *node.raw;
            if (!n.matrixAutoUpdate || !n.matrixWorldAutoUpdate || n.pivot.has_value()) {
                fastOk = false;
                break;
            }
            const Bone* const bone = node.isBone ? static_cast<const Bone*>(&n) : nullptr;
            const bool deferredBone = bone != nullptr && bone->hasDeferredTransform();
            if (bone != nullptr) {
                sawBone = true;
                if (!deferredBone || bone->poseVersions().empty()) allDeferred = false;
            }
            const uint64_t bv = deferredBone ? bone->deferredVersion() : 0;
            auto& prevTrs = set.cachedNodeTrs[ni];
            // An unchanged deferred version means the deferred TRS is the one cached: no compare.
            const bool versionHeld = set.cachedPoseValid && bv != 0 && set.cachedBoneVersions[ni] == bv;
            double px, py, pz, x, y, z, w, sx, sy, sz;
            bool trsChanged = false;
            if (!versionHeld) {
                if (deferredBone) {
                    const auto& trs = bone->deferredTRSInternal();
                    px = trs[0]; py = trs[1]; pz = trs[2];
                    x = trs[3]; y = trs[4]; z = trs[5]; w = trs[6];
                    sx = trs[7]; sy = trs[8]; sz = trs[9];
                } else {
                    px = n.position.x; py = n.position.y; pz = n.position.z;
                    x = n.quaternion.x; y = n.quaternion.y; z = n.quaternion.z; w = n.quaternion.w;
                    sx = n.scale.x; sy = n.scale.y; sz = n.scale.z;
                }
                trsChanged = !set.cachedPoseValid ||
                    prevTrs[0] != px || prevTrs[1] != py || prevTrs[2] != pz ||
                    prevTrs[3] != x  || prevTrs[4] != y  || prevTrs[5] != z  || prevTrs[6] != w ||
                    prevTrs[7] != sx || prevTrs[8] != sy || prevTrs[9] != sz;
                set.cachedBoneVersions[ni] = bv;
            }
            const bool parentChanged = node.parentIdx >= 0 &&
                set.nodeChangedScratch[static_cast<std::size_t>(node.parentIdx)] != 0;
            const bool changed = trsChanged || parentChanged;
            set.nodeChangedScratch[ni] = changed ? 1 : 0;
            if (!changed) continue;
            anyNodeChanged = true;
            if (trsChanged) prevTrs = {px, py, pz, x, y, z, w, sx, sy, sz};
            // A held version still composes against a moved parent, from the TRS it cached.
            if (versionHeld) {
                px = prevTrs[0]; py = prevTrs[1]; pz = prevTrs[2];
                x = prevTrs[3]; y = prevTrs[4]; z = prevTrs[5]; w = prevTrs[6];
                sx = prevTrs[7]; sy = prevTrs[8]; sz = prevTrs[9];
            }

            auto& out = set.cachedHeightRows[ni];
            const auto& p = node.parentIdx >= 0
                ? set.cachedHeightRows[static_cast<std::size_t>(node.parentIdx)]
                : set.modelHeightRow;
            out[3] = p[0] * px + p[1] * py + p[2] * pz + p[3];
            if (!node.hasChild) continue;
            if (x == 0.0 && y == 0.0 && z == 0.0 && w == 1.0 && sx == 1.0 && sy == 1.0 && sz == 1.0) {
                out[0] = p[0]; out[1] = p[1]; out[2] = p[2];
                continue;
            }
            const double x2 = x + x, y2 = y + y, z2 = z + z;
            const double xx = x * x2, xy = x * y2, xz = x * z2;
            const double yy = y * y2, yz = y * z2, zz = z * z2;
            const double wx = w * x2, wy = w * y2, wz = w * z2;
            if (sx == 1.0 && sy == 1.0 && sz == 1.0) {
                const double l0 = 1.0 - (yy + zz), l1 = xy + wz, l2 = xz - wy;
                const double l3 = xy - wz, l4 = 1.0 - (xx + zz), l5 = yz + wx;
                const double l6 = xz + wy, l7 = yz - wx, l8 = 1.0 - (xx + yy);
                out[0] = p[0] * l0 + p[1] * l1 + p[2] * l2;
                out[1] = p[0] * l3 + p[1] * l4 + p[2] * l5;
                out[2] = p[0] * l6 + p[1] * l7 + p[2] * l8;
            } else {
                const double l0 = (1.0 - (yy + zz)) * sx, l1 = (xy + wz) * sx, l2 = (xz - wy) * sx;
                const double l3 = (xy - wz) * sy, l4 = (1.0 - (xx + zz)) * sy, l5 = (yz + wx) * sy;
                const double l6 = (xz + wy) * sz, l7 = (yz - wx) * sz, l8 = (1.0 - (xx + yy)) * sz;
                out[0] = p[0] * l0 + p[1] * l1 + p[2] * l2;
                out[1] = p[0] * l3 + p[1] * l4 + p[2] * l5;
                out[2] = p[0] * l6 + p[1] * l7 + p[2] * l8;
            }
        }
        if (!fastOk) {
            set.cachedPoseValid = false;
            set.allBonesDeferred = false;
        } else {
            if (!rigHeld) {
                set.allBonesDeferred = sawBone && allDeferred;
                if (set.allBonesDeferred) {
                    if (!set.skeletonVersionsBuilt) {
                        set.cachedSkeletonVersions.clear();
                        for (const auto& node : set.nodes) {
                            if (!node.isBone) continue;
                            for (const auto& version : static_cast<const Bone*>(node.raw)->poseVersions()) {
                                bool known = false;
                                for (const auto& held : set.cachedSkeletonVersions) known = known || held.first == version;
                                if (!known)
                                    set.cachedSkeletonVersions.emplace_back(version,
                                                                            version->load(std::memory_order_relaxed));
                            }
                        }
                        set.skeletonVersionsBuilt = true;
                    } else {
                        for (auto& [version, seen] : set.cachedSkeletonVersions)
                            seen = version->load(std::memory_order_relaxed);
                    }
                } else {
                    set.cachedSkeletonVersions.clear();
                    set.skeletonVersionsBuilt = false;
                }
            }
            if (anyNodeChanged) {
                double best = std::numeric_limits<double>::infinity();
                for (const auto& [index, radius] : set.sphereNodeIndices) {
                    // A sphere attached to the model itself has no local chain.
                    const double y = index < 0 ? 0.0 : set.cachedHeightRows[static_cast<std::size_t>(index)][3];
                    best = std::min(best, y - radius);
                }
                set.cachedMinY = best;
                set.cachedPoseValid = true;
            }
            lowest = mw[13] + set.cachedMinY + biasY;
                return true;
        }
    }
    return false;
}

double groundSnapLowest(GroundSnapJob& snap) {
    snap.model.updateWorldMatrix(true, false, false);
    double lowest = 0;
    if (groundSnapFastLowest(snap, lowest)) return lowest;
    SphereSet& set = snap.set;
    Object3D& model = snap.model;
    const double biasY = snap.biasY;
    model.updateWorldMatrix(true, true, false);
    double minY = std::numeric_limits<double>::infinity();
    for (size_t i = 0; i < set.objects.size(); ++i) {
        const std::shared_ptr<Object3D> held = set.objects[i].lock();
        if (!held) throw Unsupported{"__tnGroundSnapApply: an attached object is gone; attach again"};
        const double cy = held->matrixWorld.elements[13];
        const double r = set.radii[i];
        if (cy - r < minY) minY = cy - r;
    }
    return minY + biasY;
}

// Moves the group by what `lowest` asks for and answers the clearance left.
double groundSnapCorrect(GroundSnapJob& snap, double lowest) {
    auto& [model, group, surfaceY, dt, maxRate, enabled, biasY, set] = snap;
    const uint64_t hv = Object3D::hierarchyVersion();
    if (!std::isfinite(lowest)) return (std::numeric_limits<double>::quiet_NaN());

    // `model`'s chain to the group it hangs under holds still unless the hierarchy or the group changes.
    if (!set.cachedCarriesValid || set.cachedCarriesHierarchy != hv || set.cachedCarriesGroup != &group) {
        bool carries = false;
        for (const Object3D* node = &model; node != nullptr; node = node->parent) {
            if (node == &group) {
                carries = true;
                break;
            }
        }
        set.cachedCarriesGroup = &group;
        set.cachedCarriesHierarchy = hv;
        set.cachedCarriesValue = carries;
        set.cachedCarriesValid = true;
    }
    const bool carries = set.cachedCarriesValue;

    const double desired = surfaceY - lowest;
    const bool hasRate = std::isfinite(maxRate) && maxRate >= 0.0;
    const double correction = (!hasRate || desired > 0.0) ? desired : std::max(desired, -maxRate * dt);
    const bool moved = enabled && correction != 0.0;
    if (!moved) return (lowest - surfaceY);

    auto applyPositionCorrection = [&]() {
        group.prepareLocalTransformWrite();
        if (group.parent == nullptr) {
            group.position.y += correction;
        } else {
            group.parent->updateWorldMatrix(true, false, false);
            const auto& pm = group.parent->matrixWorld.elements;
            // Upright parent: one divide, as shiftWorldYInPlace takes it. A rotated one needs the inverse.
            if (std::abs(pm[1]) < 1e-12 && std::abs(pm[9]) < 1e-12 && std::abs(pm[5]) > 1e-12) {
                group.position.y += correction / pm[5];
            } else {
                Matrix4 parentInverse;
                parentInverse.copy(group.parent->matrixWorld).invert();
                Vector3 origin(0.0, 0.0, 0.0);
                Vector3 target(0.0, correction, 0.0);
                origin.applyMatrix4(parentInverse);
                target.applyMatrix4(parentInverse);
                group.position.add(target.sub(origin));
            }
        }
        group.markLocalTransformDirty();
    };

    if (carries) {
        if (!group.shiftWorldYInPlace(correction, &model)) applyPositionCorrection();
        return (lowest + correction - surfaceY);
    }

    applyPositionCorrection();
    const double lowestAfter = groundSnapLowest(snap);
    return (std::isfinite(lowestAfter) ? (lowestAfter - surfaceY)
                                                : std::numeric_limits<double>::quiet_NaN());
}

GroundSnapJob groundSnapJob(Object3D& model, Object3D& group, double surfaceY, double dt, double maxRate, bool enabled, double biasY) {
    SphereSet& set = sphereSetOf(model);
    if (set.radii.empty()) throw Unsupported{"__tnGroundSnapApply before __tnSphereBoundsAttach"};
    return {model, group, surfaceY, dt, maxRate, enabled, biasY, set};
}

// Whether one job's correction can reach what another measures: a model used twice, or a group and another job's
// model on one spine (a rider on a mount). Those keep the order the caller gave.
bool groundSnapsDepend(const std::vector<GroundSnapJob>& jobs) {
    std::unordered_map<const Object3D*, const GroundSnapJob*> models, groups;
    for (const GroundSnapJob& job : jobs)
        if (!models.emplace(&job.model, &job).second || !groups.emplace(&job.group, &job).second) return true;
    for (const GroundSnapJob& job : jobs) {
        for (const Object3D* node = &job.model; node != nullptr; node = node->parent)
            if (const auto it = groups.find(node); it != groups.end() && it->second != &job) return true;
        for (const Object3D* node = &job.group; node != nullptr; node = node->parent)
            if (const auto it = models.find(node); it != models.end() && it->second != &job) return true;
    }
    return false;
}

// Every job, with the answers one call per job in the same order gives. The matrix updates and the corrections touch
// shared parents, so they stay on this thread; the pose measurement between them is each rig's own.
std::vector<double> groundSnapApplyAll(std::vector<GroundSnapJob>& jobs) {
    std::vector<double> out(jobs.size());
    constexpr uint32_t kGrain = 8;
    if (jobs.size() < 2 * kGrain || JobPool::inJob() || groundSnapsDepend(jobs)) {
        for (size_t i = 0; i < jobs.size(); ++i) out[i] = groundSnapCorrect(jobs[i], groundSnapLowest(jobs[i]));
        return out;
    }
    for (GroundSnapJob& job : jobs) job.model.updateWorldMatrix(true, false, false);
    std::vector<uint8_t> measured(jobs.size());
    const uint32_t count = uint32_t(jobs.size());
    JobPool::shared().forEach((count + kGrain - 1) / kGrain, [&](uint32_t block) {
        for (uint32_t i = block * kGrain; i < std::min(count, (block + 1) * kGrain); ++i)
            measured[i] = groundSnapFastLowest(jobs[i], out[i]) ? 1 : 0;
    });
    for (size_t i = 0; i < jobs.size(); ++i)
        out[i] = groundSnapCorrect(jobs[i], measured[i] ? out[i] : groundSnapLowest(jobs[i]));
    return out;
}

// PRD-898 J2: one ModelLod's selection inputs and kept level, as model-lod.ts `ModelLod` holds them.
struct ModelLodState {
    std::vector<double> errors;
    Sphere local;
    double maxPixelError = 0;
    double hysteresis = 0;
    int current = 0;
    // The world sphere and scale the kept level was selected against. `mesh.matrixWorld` only moves when the
    // mesh's revision does, so a still mesh answers from these instead of walking its 4x4 every frame.
    uint64_t cachedRevision = 0;
    Sphere worldSphere{};
    double maxScale = 1.0;
    bool worldValid = false;
    // PRD-486: a rig's vertices follow its bones, so its sphere sits on one central bone. `local` is then that
    // bone's place in the mesh's space at attach time, which answers while the GPU owns the bone's pose.
    int rigBone = -1;
    double rigRadius = 0;
};

// The rig's sphere from its central bone. Reads the bone's published world matrix only: `boneReachBounds` here
// would run before the frame's world update and leave the renderer a stale box under the new pose version.
bool rigLodSphere(const SkinnedMesh& rig, const ModelLodState& state, Sphere& out) {
    const Skeleton* skeleton = rig.skeleton.get();
    if (skeleton == nullptr || static_cast<std::size_t>(state.rigBone) >= skeleton->bones.size()) return false;
    const Bone* bone = skeleton->bone(static_cast<std::size_t>(state.rigBone));
    if (bone == nullptr || bone->hasDeferredTransformPublication()) return false;
    out.center.setFromMatrixPosition(bone->matrixWorld);
    out.radius = state.rigRadius * bone->matrixWorld.getMaxScaleOnAxis();
    return true;
}

// The batched set core handed over last (`__tnModelLodMeshes`), in its order. The state it selects against is
// captured here, so a frame's selection takes no map probe per mesh.
struct ModelLodEntry {
    std::weak_ptr<Object3D> object;
    ModelLodState* state = nullptr;
};

std::vector<ModelLodEntry>& modelLodMeshes() {
    static std::vector<ModelLodEntry> meshes;
    return meshes;
}

ModelLodState& modelLodOf(Object3D& mesh) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, ModelLodState>> states;
    auto& entry = states[&mesh];
    if (entry.first.expired()) {
        // Sweep dead meshes only when a new one arrives, so a frame's handover stays a hash probe per mesh.
        // A live mesh's element stays put across a rehash, so ModelLodEntry::state keeps pointing at it.
        for (auto it = states.begin(); it != states.end();)
            it = (it->first != &mesh && it->second.first.expired()) ? states.erase(it) : std::next(it);
        entry = {mesh.weak_from_this(), ModelLodState{}};
    }
    return entry.second;
}

// PRD-898 J3: an instanced batch's LOD sort state, kept while its mesh lives, as projectedCullOf keeps the cull's.
lod::InstancedLodState& instancedLodOf(InstancedMesh& mesh) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, lod::InstancedLodState>> states;
    for (auto it = states.begin(); it != states.end();)
        it = it->second.first.expired() ? states.erase(it) : std::next(it);
    auto& entry = states[&mesh];
    if (entry.first.expired()) entry = {mesh.weak_from_this(), lod::InstancedLodState{}};
    return entry.second;
}

// The guard for an AutoBatch root, kept while the root lives, as projectedCullOf keeps the cull's.
SourceGuard& sourceGuardOf(Object3D& root) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, SourceGuard>> guards;
    for (auto it = guards.begin(); it != guards.end();)
        it = it->second.first.expired() ? guards.erase(it) : std::next(it);
    auto& entry = guards[&root];
    if (entry.first.expired()) entry = {root.weak_from_this(), SourceGuard{}};
    return entry.second;
}

// Core's bundle proof witness (PRD-879): the surface flags a recorded main batch's material had when it
// was proved, kept per host while the host lives, as sourceGuardOf keeps the AutoBatch guard's.
struct MaterialWitness {
    struct Entry {
        std::weak_ptr<Material> owner;  // expired: the material was freed, which counts as a change
        bool transparent = false, visible = true;
        double transmission = 0;
    };
    std::vector<Entry> entries;
};

MaterialWitness& materialWitnessOf(Object3D& host) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, MaterialWitness>> witnesses;
    for (auto it = witnesses.begin(); it != witnesses.end();)
        it = it->second.first.expired() ? witnesses.erase(it) : std::next(it);
    auto& entry = witnesses[&host];
    if (entry.first.expired()) entry = {host.weak_from_this(), MaterialWitness{}};
    return entry.second;
}

std::shared_ptr<Material> materialArg(Store& store, const Value& arg);

// The pose history for a physics root (PRD-877), kept while the root lives, as sourceGuardOf keeps
// the AutoBatch guard's.
PoseHistory& poseHistoryOf(Object3D& root) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, PoseHistory>> histories;
    for (auto it = histories.begin(); it != histories.end();)
        it = it->second.first.expired() ? histories.erase(it) : std::next(it);
    auto& entry = histories[&root];
    if (entry.first.expired()) entry = {root.weak_from_this(), PoseHistory{}};
    return entry.second;
}

// three's graph events (`added`, `removed` on the child; `childadded`, `childremoved` with `child` on
// the parent), which the engine's own dispatcher fires from add, remove and attach. A language
// listens per object and type through tn_set_callback, as it does to AnimationMixer's events.
struct ObjectListeners {
    Store* store = nullptr;
    std::map<std::string, EventCallback, std::less<>> byType;
    static void dispatch(const tn::engine::Event& event, void* context) {
        auto& self = *static_cast<ObjectListeners*>(context);
        const auto found = self.byType.find(event.type);
        if (found == self.byType.end() || !found->second) return;
        std::string failure;
        try {
            std::vector<std::pair<std::string, Value>> fields{{"type", Value{Value::Kind::String, 0, std::string(event.type)}}};
            if (event.child != nullptr) fields.emplace_back("child", foundObject(*self.store, event.child));
            const EventCallback callback = found->second;  // a listener may replace itself
            (*callback)(Value::record(std::move(fields)), failure);
        } catch (const Unsupported& refused) {
            failure = refused.reason;
        }
        // Abort before attaching a clone with invalid game data. A later callback can re-enter the ABI.
        if (event.type == "__tnCopyChild" && !failure.empty()) throw Unsupported{std::move(failure)};
        if (auto& pending = pendingListenerError(); !failure.empty() && pending.empty()) pending = std::move(failure);
    }
};

void registerEvents(ClassBinding& b, EventDispatcher* (*dispatcher)(void*), std::initializer_list<const char*> types) {
    for (const char* type : types) {
        b.events[type] = [type, dispatcher](void* self, EventCallback callback, Store& store) {
            auto* object = dispatcher(self);
            if (!object->languageListeners) {
                auto listeners = std::make_shared<ObjectListeners>();
                listeners->store = &store;
                object->languageListeners = listeners;
            }
            auto* listeners = static_cast<ObjectListeners*>(object->languageListeners.get());
            const bool listening = listeners->byType.contains(type);
            if (!callback) {
                if (listening) object->removeEventListener(type, &ObjectListeners::dispatch, listeners);
                listeners->byType.erase(type);
                return;
            }
            if (!listening) object->addEventListener(type, &ObjectListeners::dispatch, listeners);
            listeners->byType[type] = std::move(callback);
        };
    }
    // EventDispatcher's methods keep language functions, so the language adapter implements them over
    // `events`; called through the ABI they refuse rather than drop a listener.
    for (const char* name : {"addEventListener", "removeEventListener", "hasEventListener", "dispatchEvent"}) {
        b.methods[name] = [](void*, const Args&, Store&) -> Value {
            throw Unsupported{"TN_NATIVE_EVENT_LISTENER: the language adapter keeps EventDispatcher listeners"};
        };
    }
}

// core's host projection seam (renderProjection.ts): the verdict the native renderer's own batching gives a
// root, in one call per frame. It is projection::decide, the port of core's scanProjection, kept while the
// structure stamp it reads holds and re-judged on core's decline cadence (matrices move a verdict too: a
// mirrored or non-uniform rig leaves its batch). The renderer batches the root itself; this only reports it.
struct HostProjection {
    double stamp = -1;
    uint64_t hierarchy = ~uint64_t(0);  // the root's subtreeVersion()
    int minMeshes = -1;
    int sinceDecide = 0;
    projection::Decision decision;
};

HostProjection& hostProjectionOf(Object3D& root) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, HostProjection>> roots;
    for (auto it = roots.begin(); it != roots.end();)
        it = it->second.first.expired() ? roots.erase(it) : std::next(it);
    auto& entry = roots[&root];
    if (entry.first.expired()) entry = {root.weak_from_this(), HostProjection{}};
    return entry.second;
}

Value hostProjectionReport(Object3D& root, int minMeshes) {
    constexpr int kDeclineRescanFrames = 60;  // core's DECLINE_RESCAN_FRAMES
    HostProjection& host = hostProjectionOf(root);
    // Walking 4,096 cubes to hash them costs more than the rest of the call: skip it while nothing
    // under the root was added, removed or attached, and let the cadence catch a geometry or material swap.
    const uint64_t hierarchy = root.subtreeVersion();
    const bool settled = hierarchy == host.hierarchy && minMeshes == host.minMeshes && host.sinceDecide + 1 < kDeclineRescanFrames;
    using Walks = projection::WalkCounters;
    Walks& walks = projection::walkCounters(projection::WalkCaller::HostReport);
    if (settled) {
        ++host.sinceDecide;
    } else {
        uint64_t& nodes = projection::walkedNodes();
        const uint64_t before = nodes;
        const double stamp = projection::structureStamp(root);
        ++walks.stampWalks;
        walks.stampNodes += nodes - before;
        ++walks.stampBy[hierarchy != host.hierarchy ? Walks::Hierarchy : minMeshes != host.minMeshes ? Walks::MinMeshes : Walks::Cadence];
        if (stamp != host.stamp || minMeshes != host.minMeshes || ++host.sinceDecide >= kDeclineRescanFrames) {
            ++walks.decideBy[stamp != host.stamp ? Walks::Structure : minMeshes != host.minMeshes ? Walks::MinMeshes : Walks::Cadence];
            const uint64_t at = nodes;
            host.decision = projection::decide(root, minMeshes);
            ++walks.decideWalks;
            walks.decideNodes += nodes - at;
            host.stamp = stamp;
            host.minMeshes = minMeshes;
            host.sinceDecide = 0;
        }
        host.hierarchy = hierarchy;
    }
    projection::countWalkCall(projection::WalkCaller::HostReport);
    const projection::Decision& d = host.decision;
    std::vector<std::pair<std::string, Value>> exact;
    for (const auto& [reason, count] : d.exact) exact.emplace_back(reason, Value::of(double(count)));
    if (!d.cause.empty())
        return Value::record({{"projecting", Value::of(d.projecting)},
                              {"reasonCode", Value{Value::Kind::String, 0, d.reasonCode}},
                              {"sourceRenderables", Value::of(double(d.sourceRenderables))},
                              {"projectedObjects", Value::of(0.0)},
                              {"instancedBatches", Value::of(0.0)},
                              {"materialBatches", Value::of(0.0)},
                              {"skinnedBatches", Value::of(0.0)},
                              {"exactObjects", Value::of(0.0)},
                              {"exact", Value::record({})},
                              {"cause", Value{Value::Kind::String, 0, d.cause}},
                              {"causeMeshes", Value::of(double(d.causeMeshes))}});
    return Value::record({{"projecting", Value::of(d.projecting)},
                          {"reasonCode", Value{Value::Kind::String, 0, d.reasonCode}},
                          {"sourceRenderables", Value::of(double(d.sourceRenderables))},
                          {"projectedObjects", Value::of(double(d.projectedObjects))},
                          {"instancedBatches", Value::of(double(d.instancedBatches))},
                          {"materialBatches", Value::of(double(d.materialBatches))},
                          {"skinnedBatches", Value::of(double(d.skinnedBatches))},
                          {"exactObjects", Value::of(double(d.exactObjects))},
                          {"exact", Value::record(std::move(exact))}});
}

// ---------------------------------------------------------------- world refilter stale scan (PRD-879)

namespace {

/** A typed-array or numbers argument as doubles. */
std::vector<double> packedNumbers(const Value& value) {
    return value.bytes.empty() ? value.numbers : typedArrayNumbers(value.text, value.bytes);
}

/** sqrt of the sum of squares; `std::hypot`'s overflow care costs more than the scan in Wasm. */
double length(double x, double y) { return std::sqrt(x * x + y * y); }
double length(double x, double y, double z) { return std::sqrt(x * x + y * y + z * z); }

/** `[nearest, farthest]` from (x, z) to a cell rectangle, as core's `#span`. */
std::array<double, 2> cellSpan(double left, double nearZ, double size, double x, double z) {
    const double right = left + size, farZ = nearZ + size;
    return {length(std::max({left - x, x - right, 0.0}), std::max({nearZ - z, z - farZ, 0.0})),
            length(std::max(std::abs(x - left), std::abs(x - right)), std::max(std::abs(z - nearZ), std::abs(z - farZ)))};
}

/** The slab `__tnStaleRows` handed this host, kept while the host lives; the scan reads it in place. */
std::vector<double>& staleSlabOf(Object3D& host) {
    static std::unordered_map<const Object3D*, std::pair<std::weak_ptr<Object3D>, std::vector<double>>> slabs;
    for (auto it = slabs.begin(); it != slabs.end();)
        it = it->second.first.expired() ? slabs.erase(it) : std::next(it);
    auto& entry = slabs[&host];
    if (entry.first.expired()) entry = {host.weak_from_this(), {}};
    return entry.second;
}

/**
 * The next slab from the one held and the blocks that changed (world-cell-stale.ts `patchRows`, its twin):
 * `plan` is `[source, count]` runs in slab order, `source` >= 0 keeping held numbers and -1 taking the next
 * `count` numbers of `blocks`. A run outside its rows, or blocks left unread, is refused.
 */
std::vector<double> patchStaleRows(const std::vector<double>& held, const std::vector<double>& blocks,
                                   const std::vector<double>& plan) {
    std::vector<double> next;
    size_t taken = 0;
    for (size_t at = 0; at + 1 < plan.size(); at += 2) {
        const double source = plan[at], count = plan[at + 1];
        const bool fresh = source == -1;
        const std::vector<double>& from = fresh ? blocks : held;
        const double start = fresh ? double(taken) : source;
        if (!(start >= 0 && count >= 0 && start == std::floor(start) && count == std::floor(count) &&
              start + count <= double(from.size())))
            throw Unsupported{"__tnStaleRows: a plan run is outside its rows"};
        next.insert(next.end(), from.begin() + ptrdiff_t(start), from.begin() + ptrdiff_t(start + count));
        if (fresh) taken += size_t(count);
    }
    if (taken != blocks.size()) throw Unsupported{"__tnStaleRows: the plan leaves changed blocks unread"};
    return next;
}

std::array<double, 2> reachVertical(double y, double minY, double maxY) {
    return {std::max({minY - y, y - maxY, 0.0}), std::max(std::abs(y - minY), std::abs(y - maxY))};
}

/**
 * Core's refilter stale scan (world-cell-stale.ts `staleRows`, its twin): every cell-asset whose follow
 * point or LOD eye crossed a gate or a placementReach boundary since its batch was built. The slab, gate
 * table and query layouts are documented there. Answers `[cell ordinal, asset index, eye distance]` rows.
 */
std::vector<double> staleEntries(const std::vector<double>& slab, const std::vector<double>& gates,
                                 const std::vector<double>& query) {
    constexpr size_t header = 8, entry = 12, fixed = 8;
    if (query.size() < fixed || query.size() < fixed + size_t(query[7])) throw Unsupported{"__tnStaleEntries: a short query"};
    if (gates.empty() || gates.size() < 1 + size_t(gates[0]) * 2) throw Unsupported{"__tnStaleEntries: a short gate table"};
    const double x = query[0], followY = query[1], z = query[2], eyeX = query[3], eyeY = query[4], eyeZ = query[5];
    const bool gpuOn = query[6] == 1;
    const auto worldGateBegin = query.begin() + fixed, worldGateEnd = worldGateBegin + ptrdiff_t(query[7]);
    const size_t assets = size_t(gates[0]);
    std::vector<double> out;
    std::vector<uint32_t> seen;
    double ordinal = 0;
    for (size_t cell = 0; cell < slab.size(); ordinal += 1) {
        if (cell + header > slab.size()) throw Unsupported{"__tnStaleEntries: a cut cell block"};
        const size_t next = cell + header + size_t(slab[cell + 6]) * entry;
        if (next > slab.size()) throw Unsupported{"__tnStaleEntries: a cut cell block"};
        const double left = slab[cell], nearZ = slab[cell + 1], size = slab[cell + 2];
        const bool hasReach = slab[cell + 5] == 1;
        const auto [eyeNear, eyeFar] = cellSpan(left, nearZ, size, eyeX, eyeZ);
        const double cellLow = std::min(eyeNear, slab[cell + 3]), cellHigh = std::max(eyeFar, slab[cell + 4]);
        // crossesGate: the first world gate at or past `low` is at or before `high`.
        const auto first = std::lower_bound(worldGateBegin, worldGateEnd, cellLow);
        if ((gpuOn && !hasReach) || (!hasReach && !(first != worldGateEnd && *first <= cellHigh))) {
            cell = next;
            continue;
        }
        const auto [near, far] = cellSpan(left, nearZ, size, x, z);
        seen.clear();
        for (size_t at = cell + header; at < next; at += entry) {
            const double* e = slab.data() + at;
            const uint32_t asset = uint32_t(e[0]);
            if (std::find(seen.begin(), seen.end(), asset) != seen.end()) continue;
            const double threshold = e[7], reachMin = e[8];
            const bool reach = !std::isnan(reachMin);
            if (!reach && (gpuOn || std::isnan(threshold))) continue;
            const double step = (std::isnan(threshold) ? 6.0 : threshold) / 8;
            if (length(x - e[1], followY - e[2], z - e[3]) <= step && length(eyeX - e[4], eyeY - e[5], eyeZ - e[6]) <= step)
                continue;
            if (asset >= assets) throw Unsupported{"__tnStaleEntries: an entry names no asset"};
            const double gateAt = gates[1 + asset * 2];
            if (gateAt < 0) continue;
            const size_t gateCount = gpuOn ? 0 : size_t(gates[2 + asset * 2]);
            if (size_t(gateAt) + gateCount > gates.size()) throw Unsupported{"__tnStaleEntries: a gate list past the table"};
            const auto [builtNear, builtFar] = cellSpan(left, nearZ, size, e[4], e[6]);
            double low = std::min(eyeNear, builtNear), high = std::max(eyeFar, builtFar);
            bool stale = false;
            if (reach) {
                const double minY = e[10], maxY = e[11];
                const auto eyeNow = reachVertical(eyeY, minY, maxY), eyeBefore = reachVertical(e[5], minY, maxY);
                low = std::min(length(eyeNear, eyeNow[0]), length(builtNear, eyeBefore[0]));
                high = std::max(length(eyeFar, eyeNow[1]), length(builtFar, eyeBefore[1]));
                const auto [reachBuiltNear, reachBuiltFar] = cellSpan(left, nearZ, size, e[1], e[3]);
                const auto current = reachVertical(followY, minY, maxY), previous = reachVertical(e[2], minY, maxY);
                const double reachLow = std::min(length(near, current[0]), length(reachBuiltNear, previous[0]));
                const double reachHigh = std::max(length(far, current[1]), length(reachBuiltFar, previous[1]));
                stale = reachMin <= reachHigh && e[9] >= reachLow;
            }
            for (size_t gate = 0; !stale && gate < gateCount; ++gate) {
                const double value = gates[size_t(gateAt) + gate];
                stale = value >= low && value <= high;
            }
            if (!stale) continue;
            seen.push_back(asset);
            out.insert(out.end(), {ordinal, double(asset), eyeNear});
        }
        cell = next;
    }
    return out;
}

}  // namespace

// The engine discriminator still selects the specialized wrapper. Three exposes Mesh on both.
std::string_view publicObjectType(const Object3D& object) {
    const auto type = object.type();
    if (type == "ClippingGroup") return "Group";
    return type == "BatchedMesh" || type == "InstancedMesh" ? "Mesh" : type;
}

void registerObject3D(ClassBinding& b) {
    b.members["parent"] = [](void* self, const Args&, Store& store) {
        return foundObject(store, as<Object3D>(self)->parent);
    };
    // Direct edits reorder or splice existing children without dispatching add/remove events.
    b.methods["__tnSetChildren"] = [](void* self, const Args& a, Store& store) {
        std::vector<Object3D*> next;
        for (const auto& ref : refsOf(a.at(0))) next.push_back(&objectArg(store, ref));
        if (!as<Object3D>(self)->setChildList(next))
            throw Unsupported{"children requires distinct children of this parent; attach new objects with add()"};
        return Value{};
    };
    b.members["children"] = [](void* self, const Args&, Store& store) {
        Args children;
        for (Object3D* child : as<Object3D>(self)->children) children.push_back(foundObject(store, child));
        return Value::array(std::move(children));
    };
    // Engine-internal (`__`: never three's surface): the subtree in three's traverse order, or only its
    // visible part, as one array. Both back ends' `traverse`/`traverseVisible` call their callback
    // over it, so a walk costs one crossing, not two per object (children and visible).
    // ponytail: a snapshot; an object a callback adds or removes mid-walk is not revisited, as three's
    // live walk would. Walk live if a game depends on it.
    // `__walk(visibleOnly, withParents, meshesOnly)`: with parents, each object is followed by its parent's index
    // in the walk (-1 when the parent is outside it), so a back end learns every `parent` it walked.
    b.methods["__walk"] = [](void* self, const Args& a, Store& store) {
        std::vector<Object3D*> objects;
        const auto collect = [](Object3D& object, void* out) { static_cast<std::vector<Object3D*>*>(out)->push_back(&object); };
        if (boolean(a, 0, false)) as<Object3D>(self)->traverseVisible(collect, &objects);
        else as<Object3D>(self)->traverse(collect, &objects);
        const bool withParents = boolean(a, 1, false);
        // Shadow LOD sync needs no handles for bones or groups when a prop spawns.
        const bool meshesOnly = boolean(a, 2, false);
        std::unordered_map<const Object3D*, double> index;
        if (withParents) index.reserve(objects.size());
        Args walked;
        walked.reserve(objects.size() * (withParents ? 2 : 1));
        for (Object3D* object : objects) {
            if (meshesOnly && !dynamic_cast<Mesh*>(object)) continue;
            walked.push_back(foundObject(store, object));
            if (!withParents) continue;
            const auto parent = index.find(object->parent);
            walked.push_back(Value::of(parent == index.end() ? -1.0 : parent->second));
            index.emplace(object, double(index.size()));
        }
        return Value::array(std::move(walked));
    };
    // Engine-internal: core's projected-size cull in one call (scene/projected_cull.h), its state kept
    // per root. `__cullProjected(camera, cameraResolved, scale, minimumPixels, enabled)` hides this
    // frame's sub-threshold objects and returns core's counters in report order; `__restoreCull()`
    // shows them again, after the host's draw when it holds restores.
    // `__alwaysRender` mirrors core's alwaysRender() marker.
    b.methods["__cullProjected"] = [](void* self, const Args& a, Store& store) {
        auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(0)));
        if (camera == nullptr) throw Unsupported{"__cullProjected needs a camera"};
        const ProjectedCull::Report r = projectedCullOf(*as<Object3D>(self))
            .apply(*as<Object3D>(self), *camera, flag(a.at(1)), number(a.at(2)), number(a.at(3)), flag(a.at(4)));
        Args counts;
        for (const uint32_t count : {r.considered, r.culled, r.cameraAttached, r.marked, r.shadowCasters, r.withoutBounds,
                                     r.dynamicBounds, r.frustumCulled})
            counts.push_back(Value::of(double(count)));
        return Value::array(std::move(counts));
    };
    // Engine-internal (PRD-878): core's animation rate bands, the rig loop included, in one call a frame.
    // `rig.__trackAnimationRate(id)` registers a player's rig root under core's handle (a negative id forgets it);
    // `scene.__bandAnimation(camera, cameraResolved, scale, frame)` answers [id, rate] pairs, or undefined when a
    // tracked rig sits inside another and core must walk them (ProjectedCull::bandAnimation).
    b.methods["__trackAnimationRate"] = [](void* self, const Args& a, Store&) {
        ProjectedCull::trackRate(*as<Object3D>(self), number(a.at(0)));
        return Value::undefined();
    };
    b.methods["__bandAnimation"] = [](void* self, const Args& a, Store& store) {
        auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(0)));
        if (camera == nullptr) throw Unsupported{"__bandAnimation needs a camera"};
        auto& root = *as<Object3D>(self);
        const auto pairs = projectedCullOf(root).bandAnimation(root, *camera, flag(a.at(1)), number(a.at(2)),
                                                               uint64_t(number(a.at(3))));
        return pairs ? Value::list(*pairs) : Value::undefined();
    };
    // Engine-internal (PRD-828): GPUParticles3D's view test in one call. `__boundsInView(camera, localBox, padding)`
    // updates both world matrices as three's would, carries the local box to world space, pads it (a NaN
    // padding is half the largest world scale) and answers whether the camera's frustum touches it.
    b.methods["__boundsInView"] = [](void* self, const Args& a, Store& store) {
        auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(0)));
        if (camera == nullptr) throw Unsupported{"__boundsInView needs a camera"};
        Object3D& object = *as<Object3D>(self);
        if (camera->matrixWorldAutoUpdate) camera->updateMatrixWorld();
        object.updateWorldMatrix(true, false);
        Matrix4 viewProjection;
        viewProjection.multiplyMatrices(camera->projectionMatrix, camera->matrixWorldInverse);
        Frustum frustum;
        frustum.setFromProjectionMatrix(viewProjection, camera->coordinateSystem, camera->reversedDepth());
        const double padding = number(a.at(2));
        Box3 world = store.ref<Box3>(a.at(1), "Box3");
        world.applyMatrix4(object.matrixWorld).expandByScalar(std::isnan(padding) ? 0.5 * object.matrixWorld.getMaxScaleOnAxis() : padding);
        return Value::of(frustum.intersectsBox(world));
    };
    // Engine-internal: core's AutoBatch guard. `__tnGuardWatch(sources)` replaces the watched list with
    // each source's state now; `__tnGuardCheck(limit)` compares up to `limit` sources, in the order they were
    // created, from where the last check stopped and answers the indices that changed, which it stops watching. An optional second list
    // watches the sources' ancestors, checked whole by `__tnGuardCheckAncestors()`.
    b.methods["__tnGuardWatch"] = [](void* self, const Args& a, Store& store) {
        SourceGuard& guard = sourceGuardOf(*as<Object3D>(self));
        guard.entries.clear();
        guard.cursor = 0;
        for (const Value& ref : refsOf(a.at(0))) {
            SourceGuard::Entry entry;
            SourceGuard::watch(objectArg(store, ref), entry);
            entry.index = guard.entries.size();
            guard.entries.push_back(std::move(entry));
        }
        // Creation order, which is near memory order: core lists sources by material, and a lap in that
        // order missed the cache on each of thousands of sources.
        std::stable_sort(guard.entries.begin(), guard.entries.end(), [](const SourceGuard::Entry& a, const SourceGuard::Entry& b) {
            return a.object->id() < b.object->id();
        });
        guard.ancestors.clear();
        if (a.size() > 1)
            for (const Value& ref : refsOf(a.at(1))) {
                SourceGuard::Entry entry;
                SourceGuard::watch(objectArg(store, ref), entry);
                guard.ancestors.push_back(std::move(entry));
            }
        return Value::of(double(guard.entries.size()));
    };
    // `__tnGuardCheckAncestors()` answers the indices of the watched ancestors that moved, and stops watching them.
    b.methods["__tnGuardCheckAncestors"] = [](void* self, const Args&, Store&) {
        SourceGuard& guard = sourceGuardOf(*as<Object3D>(self));
        std::vector<double> changed;
        for (std::size_t index = 0; index < guard.ancestors.size(); ++index) {
            SourceGuard::Entry& entry = guard.ancestors[index];
            if (entry.out || SourceGuard::same(entry)) continue;
            entry.out = true;
            changed.push_back(double(index));
        }
        return Value::list(std::move(changed));
    };
    b.methods["__tnGuardCheck"] = [](void* self, const Args& a, Store&) {
        SourceGuard& guard = sourceGuardOf(*as<Object3D>(self));
        std::vector<double> changed;
        const std::size_t count = guard.entries.size();
        const double limit = number(a.at(0));
        const std::size_t checks = count == 0 ? 0 : limit >= double(count) ? count : limit > 0 ? std::size_t(limit) : 0;
        for (std::size_t checked = 0; checked < checks; ++checked) {
            SourceGuard::Entry& entry = guard.entries[guard.cursor];
            guard.cursor = (guard.cursor + 1) % count;
            if (entry.out || SourceGuard::same(entry)) continue;
            entry.out = true;
            changed.push_back(double(entry.index));
        }
        return Value::list(std::move(changed));
    };
    // Engine-internal (PRD-879): core's bundle proof. `__tnMaterialWatch(materials)` stamps each material's
    // transparent, visible and transmission; `__tnMaterialCheck()` answers the indices that moved since,
    // until the list is watched again, so a settled frame re-reads no material property one by one.
    b.methods["__tnMaterialWatch"] = [](void* self, const Args& a, Store& store) {
        MaterialWitness& witness = materialWitnessOf(*as<Object3D>(self));
        witness.entries.clear();
        for (const Value& ref : refsOf(a.at(0))) {
            const std::shared_ptr<Material> material = materialArg(store, ref);
            witness.entries.push_back({material, material->transparent, material->visible, material->transmission});
        }
        return Value::of(double(witness.entries.size()));
    };
    b.methods["__tnMaterialCheck"] = [](void* self, const Args&, Store&) {
        const MaterialWitness& witness = materialWitnessOf(*as<Object3D>(self));
        std::vector<double> changed;
        for (std::size_t index = 0; index < witness.entries.size(); ++index) {
            const MaterialWitness::Entry& entry = witness.entries[index];
            const std::shared_ptr<Material> material = entry.owner.lock();
            if (material == nullptr || material->transparent != entry.transparent ||
                material->visible != entry.visible || material->transmission != entry.transmission)
                changed.push_back(double(index));
        }
        return Value::list(std::move(changed));
    };
    // Engine-internal (PRD-879): core's refilter stale scan over its packed rows, one call a pass.
    // `__tnStaleRows(blocks, plan)` patches the rows this host keeps with the cell blocks that changed,
    // sent only when a cell's batches change; `__tnStaleEntries(gates, query)` scans them. Layouts in
    // packages/core/src/world-cell-stale.ts (`patchRows` is this patch's twin).
    b.methods["__tnStaleRows"] = [](void* self, const Args& a, Store&) {
        std::vector<double>& slab = staleSlabOf(*as<Object3D>(self));
        slab = patchStaleRows(slab, packedNumbers(a.at(0)), packedNumbers(a.at(1)));
        return Value::of(double(slab.size()));
    };
    b.methods["__tnStaleEntries"] = [](void* self, const Args& a, Store&) {
        return Value::list(staleEntries(staleSlabOf(*as<Object3D>(self)), packedNumbers(a.at(0)), packedNumbers(a.at(1))));
    };
    // Engine-internal (PRD-877): core's physics interpolation without leaving the engine.
    // `__tnPoseWatch(objects)` replaces the watched list and answers how many it holds; a body that
    // was already watched keeps its pair, so spawning one does not reset the bodies beside it.
    b.methods["__tnPoseWatch"] = [](void* self, const Args& a, Store& store) {
        std::vector<Object3D*> objects;
        for (const Value& ref : refsOf(a.at(0))) objects.push_back(&objectArg(store, ref));
        return Value::of(double(poseHistoryOf(*as<Object3D>(self)).watch(objects)));
    };
    // `__tnPoseTick(phase)` records this frame's solved pose for every watched body.
    b.methods["__tnPoseTick"] = [](void* self, const Args& a, Store&) {
        poseHistoryOf(*as<Object3D>(self)).tick(number(a.at(0)));
        return Value{};
    };
    // `__tnPoseBlend(alpha)` writes the blended pose; it throws for an alpha the blend cannot use,
    // which reaches the language as the throw its own bounds check would have raised.
    b.methods["__tnPoseBlend"] = [](void* self, const Args& a, Store&) {
        poseHistoryOf(*as<Object3D>(self)).blend(number(a.at(0)));
        return Value{};
    };
    // `__tnPoseRestore()` puts every watched body back on its solved pose, bit for bit.
    b.methods["__tnPoseRestore"] = [](void* self, const Args&, Store&) {
        poseHistoryOf(*as<Object3D>(self)).restore();
        return Value{};
    };
    // `__tnPoseReset(objects)` sets those bodies' previous and current pose to where they are now,
    // which is what a teleport announces so the next blend does not cross the gap.
    b.methods["__tnPoseReset"] = [](void* self, const Args& a, Store& store) {
        std::vector<Object3D*> objects;
        for (const Value& ref : refsOf(a.at(0))) objects.push_back(&objectArg(store, ref));
        poseHistoryOf(*as<Object3D>(self)).reset(objects);
        return Value{};
    };
    b.methods["__restoreCull"] = [](void* self, const Args&, Store&) {
        projectedCullOf(*as<Object3D>(self)).restoreAfterDraw();
        return Value{};
    };
    b.getters["__alwaysRender"] = [](void* self) { return Value::of(as<Object3D>(self)->alwaysRender); };
    b.setters["__alwaysRender"] = [](void* self, const Value& v) { as<Object3D>(self)->alwaysRender = flag(v); };
    b.callbacks["onBeforeRender"] = [](void* self, RenderCallback callback) {
        as<Object3D>(self)->onBeforeRender = std::move(callback);
    };
    b.methods["getObjectById"] = [](void* self, const Args& a, Store& store) {
        // An id is a safe non-negative integer; anything else names no object (`undefined` in three).
        const double id = number(a.at(0));
        if (!(id >= 0 && id <= 9007199254740991.0) || id != std::floor(id)) return Value::undefined();
        Object3D* found = as<Object3D>(self)->getObjectById(static_cast<uint64_t>(id));
        return found ? foundObject(store, found) : Value::undefined();
    };
    b.methods["getObjectByName"] = [](void* self, const Args& a, Store& store) {
        if (a.at(0).kind != Value::Kind::String) throw Unsupported{"getObjectByName needs a name"};
        Object3D* found = as<Object3D>(self)->getObjectByName(a.at(0).text);
        return found ? foundObject(store, found) : Value::undefined();
    };
    b.methods["getObjectsByProperty"] = [](void* self, const Args& a, Store& store) {
        if (a.size() < 2 || a.at(0).kind != Value::Kind::String)
            throw Unsupported{"getObjectsByProperty needs a property name and value"};
        const std::string& prop = a.at(0).text;
        const Value& target = a.at(1);
        struct CollectCtx {
            std::string_view prop;
            const Value* target;
            std::vector<Object3D*> out;
        } ctx{prop, &target, {}};
        as<Object3D>(self)->traverse(
            [](Object3D& obj, void* raw) {
                auto& c = *static_cast<CollectCtx*>(raw);
                const Value& v = *c.target;
                bool matched = false;
                if (c.prop == "name" && v.kind == Value::Kind::String) matched = (obj.name == v.text);
                else if (c.prop == "type" && v.kind == Value::Kind::String) matched = (publicObjectType(obj) == v.text);
                else if (c.prop == "visible" && v.kind == Value::Kind::Bool) matched = (obj.authoredVisible() == v.flag);
                else if (c.prop == "castShadow" && v.kind == Value::Kind::Bool) matched = (obj.castShadow() == v.flag);
                else if (c.prop == "receiveShadow" && v.kind == Value::Kind::Bool) matched = (obj.receiveShadow() == v.flag);
                else if (c.prop == "renderOrder" && v.kind == Value::Kind::Number) matched = (double(obj.renderOrder()) == v.number);
                else if (c.prop == "id" && v.kind == Value::Kind::Number) matched = (double(obj.id()) == v.number);
                else if (c.prop == "isMesh" && v.kind == Value::Kind::Bool) matched = ((dynamic_cast<Mesh*>(&obj) != nullptr) == v.flag);
                else if (c.prop == "isBone" && v.kind == Value::Kind::Bool) matched = ((dynamic_cast<const Bone*>(&obj) != nullptr) == v.flag);
                else if (c.prop == "isLight" && v.kind == Value::Kind::Bool) matched = (obj.isLight() == v.flag);
                else if (c.prop == "isCamera" && v.kind == Value::Kind::Bool) matched = (obj.isCamera() == v.flag);
                if (matched) c.out.push_back(&obj);
            },
            &ctx);
        std::vector<Value> results;
        results.reserve(ctx.out.size());
        for (Object3D* obj : ctx.out) results.push_back(foundObject(store, obj));
        return Value::array(std::move(results));
    };
    b.ctor = [](const Args&, Store&) { return makeNode(); };

    // The renderer's flat inputs. Every setter that bumps `revision` is one of these.
    b.getters["visible"] = [](void* self) { return Value::of(as<Object3D>(self)->authoredVisible()); };
    // Engine-internal: core's AutoBatch hides a merged source from drawing without touching its `visible`.
    b.getters["__tnBatchHidden"] = [](void* self) { return Value::of(as<Object3D>(self)->batchHidden()); };
    b.setters["__tnBatchHidden"] = [](void* self, const Value& v) { as<Object3D>(self)->setBatchHidden(flag(v)); };
    b.setters["visible"] = [](void* self, const Value& v) { as<Object3D>(self)->setVisible(flag(v)); };
    // Games set `visible` every frame, and the shadow flags on every mesh while they load; the Wasm
    // back end reads each byte and skips an unchanged set.
    const Object3D::FlagOffsets flags = Object3D::flagOffsets();
    b.fields["visible"] = {flags.visible, 0};
    b.fields["castShadow"] = {flags.castShadow, 0};
    b.fields["receiveShadow"] = {flags.receiveShadow, 0};
    // The world-matrix dirty flag: core's physics interpolation restores a body's solved pose after the draw
    // and needs the next walk to compose it again (one crossing a body a frame on the stress lab: 300). A
    // store is the whole of it — no revision, no deferred transform — so the Wasm back end also writes it here.
    b.fields["matrixWorldNeedsUpdate"] = {flags.matrixWorldNeedsUpdate, 0};
    // The flags sit after pointers, so they count from the first flag: the registry is dumped by a
    // 64-bit build and read by the 32-bit Wasm one.
    b.getters["__address"] = [](void* self) { return Value::of(double(reinterpret_cast<uintptr_t>(as<Object3D>(self)->flags()))); };
    // Every kept member's `__address` in one call: the Wasm back end asks once per object, not per member.
    b.getters["__addresses"] = [](void* self) {
        auto* o = as<Object3D>(self);
        Object3D::transformTrackingAddress(&o->position)[2] = 1;
        const auto at = [](const void* member) { return Value::of(double(reinterpret_cast<uintptr_t>(member))); };
        Object3D::prepareTransformView(&o->matrixWorld);
        return Value::record({{"__address", at(o->flags())}, {"position", at(&o->positionValue())}, {"rotation", at(&o->rotationValue())},
            {"quaternion", at(&o->quaternionValue())}, {"scale", at(&o->scaleValue())},
            {"up", at(&o->up)}, {"matrix", at(&o->matrixValue())}, {"matrixWorld", at(&o->matrixWorldValue())},
            {"layers", at(&o->layers())}});
    };
    // Engine-internal: the count of adds, removes, attaches and destroys at or under this object. Core keeps a
    // walk that only finds who is under whom (the camera pass's rig and camera-part sets) while it holds still.
    b.getters["__hierarchyRevision"] = [](void* self) { return Value::of(double(as<Object3D>(self)->subtreeVersion())); };
    // Engine-internal: the process-wide count of world-matrix composes. A playtest reads it per frame, so a
    // walk that composes nodes nothing draws (a hidden batch source) fails its bound.
    b.getters["__matrixEvaluations"] = [](void*) { return Value::of(double(Object3D::matrixEvaluations())); };
    // Engine-internal, PRD-752: the job pool's shared runs and their items, process-wide, so a playtest bounds
    // jobs per frame; both stay 0 on a build or a page with no pool threads.
    b.getters["__jobPoolRuns"] = [](void*) { return Value::of(double(JobPool::runs())); };
    b.getters["__jobPoolItems"] = [](void*) { return Value::of(double(JobPool::items())); };
    b.getters["castShadow"] = [](void* self) { return Value::of(as<Object3D>(self)->castShadow()); };
    b.setters["castShadow"] = [](void* self, const Value& v) { as<Object3D>(self)->setCastShadow(flag(v)); };
    b.getters["receiveShadow"] = [](void* self) { return Value::of(as<Object3D>(self)->receiveShadow()); };
    b.setters["receiveShadow"] = [](void* self, const Value& v) { as<Object3D>(self)->setReceiveShadow(flag(v)); };
    b.getters["frustumCulled"] = [](void* self) { return Value::of(as<Object3D>(self)->frustumCulled); };
    b.setters["frustumCulled"] = [](void* self, const Value& v) { as<Object3D>(self)->frustumCulled = flag(v); };
    b.getters["renderOrder"] = [](void* self) { return Value::of(double(as<Object3D>(self)->renderOrder())); };
    b.setters["renderOrder"] = [](void* self, const Value& v) {
        as<Object3D>(self)->setRenderOrder(static_cast<int>(number(v)));
    };
    b.getters["layers.mask"] = [](void* self) { return Value::of(double(as<Object3D>(self)->layers().mask)); };
    b.setters["layers.mask"] = [](void* self, const Value& v) {
        as<Object3D>(self)->setLayerMask(number(v));
    };
    b.getters["matrixAutoUpdate"] = [](void* self) { return Value::of(as<Object3D>(self)->matrixAutoUpdate); };
    b.setters["matrixAutoUpdate"] = [](void* self, const Value& v) {
        as<Object3D>(self)->prepareLocalTransformWrite();
        as<Object3D>(self)->matrixAutoUpdate = flag(v);
        as<Object3D>(self)->markLocalTransformDirty();
    };
    b.getters["matrixWorldAutoUpdate"] = [](void* self) { return Value::of(as<Object3D>(self)->matrixWorldAutoUpdate); };
    b.setters["matrixWorldAutoUpdate"] = [](void* self, const Value& v) {
        as<Object3D>(self)->prepareLocalTransformWrite();
        as<Object3D>(self)->matrixWorldAutoUpdate = flag(v);
        as<Object3D>(self)->markLocalTransformDirty();
    };
    b.getters["static"] = [](void* self) { return Value::of(as<Object3D>(self)->isStatic); };
    b.setters["static"] = [](void* self, const Value& v) { as<Object3D>(self)->isStatic = flag(v); };
    b.getters["matrixWorldNeedsUpdate"] = [](void* self) { return Value::of(as<Object3D>(self)->matrixWorldNeedsUpdate); };
    b.setters["matrixWorldNeedsUpdate"] = [](void* self, const Value& v) {
        as<Object3D>(self)->prepareLocalTransformWrite();
        as<Object3D>(self)->matrixWorldNeedsUpdate = flag(v);
        as<Object3D>(self)->markLocalTransformDirty();
    };
    b.getters["id"] = [](void* self) { return Value::of(double(as<Object3D>(self)->id())); };
    b.getters["uuid"] = [](void* self) { return Value{Value::Kind::String, 0, as<Object3D>(self)->uuid}; };
    b.setters["uuid"] = [](void* self, const Value& v) {
        if (v.kind != Value::Kind::String) throw Unsupported{"uuid must be a string"};
        as<Object3D>(self)->uuid = v.text;
    };
    b.getters["revision"] = [](void* self) { return Value::of(double(as<Object3D>(self)->revision())); };
    // The process-wide hierarchy counter's address: the Wasm back end keeps `children` and `parent` until it moves.
    b.getters["__hierarchy"] = [](void*) {
        return Value::of(double(reinterpret_cast<uintptr_t>(Object3D::hierarchyVersionAddress())));
    };
    // Where this object's parent pointer lives: the Wasm back end keeps `parent` while the pointer stands, so an add
    // elsewhere in the scene, which moves the counter above, does not send every bone back to ask.
    b.getters["__parentAt"] = [](void* self) { return Value::of(double(reinterpret_cast<uintptr_t>(&as<Object3D>(self)->parent))); };
    // The engine's running work counts as "name@address,...": the Wasm back end reads each total's low
    // word in place every frame, so core's TN_FRAME_BUDGET.counters.engine costs no crossing (PRD-748).
    b.setters["__debugTelemetry"] = [](void*, const Value& value) {
        tn::engine::waste::setDebugEnabled(flag(value));
    };
    b.getters["__engineCounters"] = [](void*) {
        auto& w = tn::engine::waste::counters();
        const std::pair<const char*, const void*> totals[] = {
            {"contentClassOf", &w.contentClassCalls}, {"contentVersionKeys", &w.contentVersionKeys},
            {"classify", &w.classifies},              {"share", &w.shareCalls},
            {"shareHits", &w.shareHits},              {"shareMints", &w.shareMints},
            {"buffers", &w.bufferAllocs},             {"textures", &w.textureAllocs},
            {"matrixEvaluations", &Object3D::matrixEvaluations_}};
        std::string text;
        for (const auto& [name, address] : totals) {
            if (!text.empty()) text += ',';
            text += name;
            text += '@';
            text += std::to_string(reinterpret_cast<uintptr_t>(address));
        }
        if (tn::engine::waste::debugEnabled().load(std::memory_order_relaxed)) {
#define TN_COUNTER_ADDRESS(name) text += "," #name "@" + std::to_string(reinterpret_cast<uintptr_t>(&w.name));
            TN_DEBUG_COUNTERS(TN_COUNTER_ADDRESS)
#undef TN_COUNTER_ADDRESS
        }
        return Value{Value::Kind::String, 0, text};
    };
    b.getters["type"] = [](void* self) {
        return Value{Value::Kind::String, 0, std::string(publicObjectType(*as<Object3D>(self)))};
    };
    b.getters["name"] = [](void* self) { return Value{Value::Kind::String, 0, as<Object3D>(self)->name}; };
    b.setters["name"] = [](void* self, const Value& v) { as<Object3D>(self)->name = v.text; };

    nestedVector<Object3D>(b, "position", &Object3D::positionValue);
    nestedVector<Object3D>(b, "scale", &Object3D::scaleValue);
    nestedVector<Object3D>(b, "up", &Object3D::up);
    nestedQuaternion<Object3D>(b, "quaternion", &Object3D::quaternionValue);
    nestedMatrix<Object3D>(b, "matrix", &Object3D::matrixValue);
    nestedMatrix<Object3D>(b, "matrixWorld", &Object3D::matrixWorldValue);
    for (int i = 0; i < 3; ++i) {
        const std::string path = std::string("rotation.") + "xyz"[i];
        b.getters[path] = [i](void* self) { as<Object3D>(self)->materializeLocalTransform(); return Value::of(as<Object3D>(self)->rotation.toArray()[i]); };
        // As three's Euler setters: write the component, then sync the quaternion through notify().
        b.setters[path] = [i](void* self, const Value& v) {
            as<Object3D>(self)->prepareLocalTransformWrite();
            Euler& rotation = as<Object3D>(self)->rotation;
            (i == 0 ? rotation.x : i == 1 ? rotation.y : rotation.z) = number(v);
            rotation.notify();
        };
    }
    using ShadowMaterials = Object3D::ShadowMaterials;
    const auto bindShadowMaterial = [&](const char* name, ShadowMaterials::Slot ShadowMaterials::*slot) {
        b.members[name] = [slot](void* self, const Args&, Store& store) {
            const auto& materials = as<Object3D>(self)->shadowMaterials;
            if (!materials) return Value::undefined();
            const auto& field = materials.get()->*slot;
            if (!field) return Value::undefined();
            return *field ? store.share(std::string((*field)->typeName()), *field) : Value{};
        };
        b.setters[name] = [slot](void* self, const Value& value, Store& store) {
            auto& materials = as<Object3D>(self)->shadowMaterials;
            if (value.kind == Value::Kind::Undefined) {
                if (materials) (materials.get()->*slot).reset();
                return;
            }
            auto material = value.kind == Value::Kind::Null ? nullptr : materialArg(store, value);
            if (!materials) materials = std::make_unique<ShadowMaterials>();
            materials.get()->*slot = std::move(material);
        };
    };
    bindShadowMaterial("customDepthMaterial", &ShadowMaterials::depth);
    bindShadowMaterial("customDistanceMaterial", &ShadowMaterials::distance);
    // `pivot` is `null` in three until something sets it: the member answers null, or the pivot's own
    // Vector3, and the setter takes a Vector3 (copied in) or null. A read marks the transform dirty,
    // because a caller that holds the answer may write its lanes, which no setter sees. The dotted
    // lanes below refuse while it is null, rather than inventing a zero pivot.
    b.members["pivot"] = [](void* self, const Args&, Store& store) -> Value {
        Object3D* node = as<Object3D>(self);
        if (!node->pivot.has_value()) return Value{};
        node->prepareLocalTransformWrite();
        node->markLocalTransformDirty();
        return memberAlias(store, self, *node->pivot, "Vector3");
    };
    b.setters["pivot"] = [](void* self, const Value& v, Store& store) {
        Object3D* node = as<Object3D>(self);
        node->prepareLocalTransformWrite();
        if (v.kind == Value::Kind::Null) node->pivot.reset();
        else node->pivot = store.ref<Vector3>(v, "Vector3");
        node->markLocalTransformDirty();
    };
    for (int i = 0; i < 3; ++i) {
        const std::string path = std::string("pivot.") + "xyz"[i];
        b.getters[path] = [i](void* self) {
            const std::optional<Vector3>& pivot = as<Object3D>(self)->pivot;
            if (!pivot.has_value()) throw Unsupported{"this Object3D has no pivot"};
            return Value::of(component3(*pivot, i));
        };
        b.setters[path] = [i](void* self, const Value& v) {
            std::optional<Vector3>& pivot = as<Object3D>(self)->pivot;
            if (!pivot.has_value()) throw Unsupported{"this Object3D has no pivot"};
            as<Object3D>(self)->prepareLocalTransformWrite();
            setComponent3(*pivot, i, number(v));
            as<Object3D>(self)->markLocalTransformDirty();
        };
    }
    b.getters["rotation.order"] = [](void* self) {
        static const char* const kNames[] = {"XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"};
        as<Object3D>(self)->materializeLocalTransform();
        const Euler& rotation = as<Object3D>(self)->rotation;
        return Value{Value::Kind::String, 0,
                     std::string(kNames[static_cast<int>(rotation.order)])};
    };
    b.setters["rotation.order"] = [](void* self, const Value& v) {
        static const char* const kNames[] = {"XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"};
        as<Object3D>(self)->prepareLocalTransformWrite();
        Euler& rotation = as<Object3D>(self)->rotation;
        for (int i = 0; i < 6; ++i) {
            if (v.kind == Value::Kind::String && v.text == kNames[i]) {
                rotation.order = static_cast<EulerOrder>(i);
                rotation.notify();  // three's order setter re-syncs the quaternion
                return;
            }
        }
        throw Unsupported{"unknown Euler order"};
    };

    // The members themselves, as Refs to the members.
    fixedMember(b, "layers", [](void* self, const Args&, Store& store) {
        return memberAlias(store, self, const_cast<Layers&>(as<Object3D>(self)->layers()), "Layers");
    });
    fixedMember(b, "position", memberAliasMethod(&Object3D::positionValue, "Vector3"));
    fixedMember(b, "scale", memberAliasMethod(&Object3D::scaleValue, "Vector3"));
    fixedMember(b, "up", memberAliasMethod(&Object3D::up, "Vector3"));
    fixedMember(b, "quaternion", memberAliasMethod(&Object3D::quaternionValue, "Quaternion"));
    fixedMember(b, "rotation", memberAliasMethod(&Object3D::rotationValue, "Euler"));
    fixedMember(b, "matrix", memberAliasMethod(&Object3D::matrixValue, "Matrix4"));
    fixedMember(b, "matrixWorld", memberAliasMethod(&Object3D::matrixWorldValue, "Matrix4"));

    // Transforms.
    // three's add(...objects) and remove(...objects) take every argument (PRD-540).
    b.methods["add"] = [](void* self, const Args& a, Store& store) {
        (void)a.at(0);  // no object is an invalid argument, as before
        for (const Value& object : a) as<Object3D>(self)->add(objectArg(store, object));
        return chain();
    };
    b.methods["remove"] = [](void* self, const Args& a, Store& store) {
        (void)a.at(0);
        for (const Value& object : a) as<Object3D>(self)->remove(objectArg(store, object));
        return chain();
    };
    b.methods["attach"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->attach(objectArg(store, a.at(0)));
        return chain();
    };
    // three's clone(recursive = true): the copy as its own class, meshes sharing their resources.
    b.methods["clone"] = [](void* self, const Args& a, Store& store) {
        std::string error;
        std::shared_ptr<Object3D> copy = cloneObject(*as<Object3D>(self), boolean(a, 0, true), error);
        if (!copy) throw Unsupported{error};
        const std::string type(bindingType(*copy));
        return store.adopt(type, std::static_pointer_cast<void>(copy));
    };
    b.methods["removeFromParent"] = [](void* self, const Args&, Store&) {
        as<Object3D>(self)->removeFromParent();
        return chain();
    };
    b.methods["clear"] = [](void* self, const Args&, Store&) {
        as<Object3D>(self)->clear();
        return chain();
    };
    // core's projection-stability proof asks for this where it exists; three has no such method.
    b.methods["__tnStructureStamp"] = [](void* self, const Args&, Store&) {
        return Value::of(projection::structureStamp(*as<Object3D>(self)));
    };
    // core's SceneRenderProjection asks for this where it exists, instead of building a mirror: the native
    // renderer batches this scene itself, so one call answers what that batching will make of it.
    // `__tnProjectionReport(minMeshes)`: { projecting, reasonCode, sourceRenderables, projectedObjects, ... }.
    b.methods["__tnProjectionReport"] = [](void* self, const Args& a, Store&) {
        return hostProjectionReport(*as<Object3D>(self), a.empty() ? 200 : int(number(a.at(0))));
    };
    // The same, for projection-apply's "does the game want this drawn": every ancestor's flag in one
    // call, where the script walk costs a call and a wrapper per level.
    b.methods["__tnVisibleInWorld"] = [](void* self, const Args&, Store&) {
        for (const Object3D* node = as<Object3D>(self); node != nullptr; node = node->parent)
            if (!node->visible()) return Value::of(false);
        return Value::of(true);
    };
    // core's MatrixWorldPass asks for this where it exists: its walk in one call instead of a call per node.
    // `__tnUpdateMatrixWorld(force, prune)` answers the nodes it visited; with `prune` (core's "visible" mode) a
    // hidden subtree waits for the frame it shows (Object3D::updateMatrixWorldVisible).
    b.methods["__tnUpdateMatrixWorld"] = [](void* self, const Args& a, Store&) {
        return Value::of(double(as<Object3D>(self)->updateMatrixWorldVisibleJobs(boolean(a, 0, false), boolean(a, 1, false))));
    };
    // Read current world values without leasing the source's live transform view.
    b.methods["__tnCopyMatrixWorld"] = [](void* self, const Args& a, Store& store) {
        auto& target = store.ref<Matrix4>(a.at(0), "Matrix4");
        auto& source = *as<Object3D>(self);
        source.joinDeferredWorldTransform();
        Object3D::prepareTransformView(&target);
        target.copy(source.matrixWorld);
        return Value{};
    };
    // Read current local TRS without leasing live transform aliases (rig-preparation.ts / animation.ts).
    b.methods["__tnLocalTrs"] = [](void* self, const Args&, Store&) {
        auto& o = *as<Object3D>(self);
        o.materializeLocalTransform();
        return Value::list({o.position.x, o.position.y, o.position.z,
                            o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w,
                            o.scale.x, o.scale.y, o.scale.z});
    };
    // PRD-898 J4: core's posedBounds in one call. `__tnSphereBounds(objects, radii)` updates this root's
    // world matrices (three's updateWorldMatrix(true, true)), then answers [minX, minY, minZ, maxX, maxY,
    // maxZ] over a sphere of `radii[i]` at each object's world origin: the walk and the per-bone matrix
    // reads the JavaScript path pays, without a crossing per bone. An empty set answers infinities.
    // The spheres are handed over once (`__tnSphereBoundsAttach(objects, radii)`): sending 70 bone handles a
    // call cost more than the walk it replaced, at 120 rigs a frame.
    b.methods["__tnSphereBoundsAttach"] = [](void* self, const Args& a, Store& store) {
        const std::vector<Value> objects = refsOf(a.at(0));
        const std::vector<double> radii = numbersOf(a.at(1));
        if (radii.size() != objects.size()) throw Unsupported{"__tnSphereBoundsAttach needs one radius per object"};
        SphereSet set;
        for (const Value& object : objects) set.objects.push_back(objectArg(store, object).weak_from_this());
        set.radii = radii;
        sphereSetOf(*as<Object3D>(self)) = std::move(set);
        return Value::undefined();
    };
    b.methods["__tnSphereBounds"] = [](void* self, const Args&, Store&) {
        const SphereSet& set = sphereSetOf(*as<Object3D>(self));
        if (set.radii.empty()) throw Unsupported{"__tnSphereBounds before __tnSphereBoundsAttach"};
        as<Object3D>(self)->updateWorldMatrix(true, true, false);
        constexpr double inf = std::numeric_limits<double>::infinity();
        std::vector<double> box{inf, inf, inf, -inf, -inf, -inf};
        for (std::size_t i = 0; i < set.objects.size(); ++i) {
            const std::shared_ptr<Object3D> held = set.objects[i].lock();
            if (!held) throw Unsupported{"__tnSphereBounds: an attached object is gone; attach again"};
            Object3D& object = *held;
            object.joinDeferredWorldTransform();
            const auto& e = object.matrixWorld.elements;
            const double r = set.radii[i];
            for (int axis = 0; axis < 3; ++axis) {
                box[axis] = std::min(box[axis], double(e[12 + axis]) - r);
                box[3 + axis] = std::max(box[3 + axis], double(e[12 + axis]) + r);
            }
        }
        return Value::list(std::move(box));
    };
    // PRD-1048 phase 4: core's SightField. The boxes, the visible groups and the ground arrive when they change;
    // `__tnSightClear(ax, ay, az, bx, by, bz, steps)` is one query and answers SightField::Answer.
    b.methods["__tnSightBoxes"] = [](void* self, const Args& a, Store&) {
        if (!sightFieldOf(*as<Object3D>(self)).setBoxes(numbersOf(a.at(0))))
            throw Unsupported{"__tnSightBoxes needs eight usable numbers per box"};
        return Value::undefined();
    };
    b.methods["__tnSightGroups"] = [](void* self, const Args& a, Store&) {
        sightFieldOf(*as<Object3D>(self)).setGroups(numbersOf(a.at(0)));
        return Value::undefined();
    };
    b.methods["__tnSightGround"] = [](void* self, const Args& a, Store& store) {
        std::vector<std::shared_ptr<BufferAttribute>> positions;
        for (const Value& attribute : refsOf(a.at(0))) positions.push_back(sharedAttributeArg(store, attribute));
        if (!sightFieldOf(*as<Object3D>(self))
                 .setGround(std::move(positions), numbersOf(a.at(1)), numbersOf(a.at(2)), number(a.at(3))))
            throw Unsupported{"__tnSightGround needs packed Float32 plane positions with increasing X and Z"};
        return Value::undefined();
    };
    b.methods["__tnSightClear"] = [](void* self, const Args& a, Store&) {
        return Value::of(double(sightFieldOf(*as<Object3D>(self))
                                    .clear(number(a.at(0)), number(a.at(1)), number(a.at(2)), number(a.at(3)),
                                           number(a.at(4)), number(a.at(5)), number(a.at(6)))));
    };
    // PRD-1048 phase 2: core's worldPositions in one call. `__tnWorldPositionsAttach(objects)` hands over
    // the fixed object set once; `__tnWorldPositions()` updates each attached object with its ancestors,
    // each distinct ancestor once per call and parents before children, joins deferred bone transforms,
    // and answers packed x,y,z per object in attach order.
    b.methods["__tnWorldPositionsAttach"] = [](void* self, const Args& a, Store& store) {
        const std::vector<Value> objects = refsOf(a.at(0));
        WorldPositionSet set;
        set.objects.reserve(objects.size());
        for (const Value& object : objects) set.objects.push_back(objectArg(store, object).weak_from_this());
        set.attached = true;
        worldPositionSetOf(*as<Object3D>(self)) = std::move(set);
        return Value::undefined();
    };
    b.methods["__tnWorldPositions"] = [](void* self, const Args&, Store&) {
        const WorldPositionSet& set = worldPositionSetOf(*as<Object3D>(self));
        if (!set.attached) throw Unsupported{"__tnWorldPositions before __tnWorldPositionsAttach"};
        // Each distinct node updates once per call; the stored bool is the force each update returns, so
        // a child below an already-updated node still recomposes like three's parents-first chain.
        std::unordered_map<const Object3D*, bool> visited;
        visited.reserve(set.objects.size() * 4);
        std::vector<double> positions;
        positions.reserve(set.objects.size() * 3);
        std::vector<Object3D*> chain;
        for (const std::weak_ptr<Object3D>& weak : set.objects) {
            const std::shared_ptr<Object3D> held = weak.lock();
            if (!held) throw Unsupported{"__tnWorldPositions: an attached object is gone; attach again"};
            Object3D& object = *held;
            chain.clear();
            bool force = false;
            for (Object3D* node = &object; node != nullptr; node = node->parent) {
                const auto found = visited.find(node);
                if (found != visited.end()) {
                    force = found->second;
                    break;
                }
                chain.push_back(node);
            }
            for (auto it = chain.rbegin(); it != chain.rend(); ++it) {
                force = (*it)->updateWorldMatrix(false, false, force);
                visited.emplace(*it, force);
            }
            object.joinDeferredWorldTransform();
            const auto& e = object.matrixWorld.elements;
            positions.push_back(e[12]);
            positions.push_back(e[13]);
            positions.push_back(e[14]);
        }
        return Value::list(std::move(positions));
    };
    b.methods["__tnSphereBoundsBuild"] = [](void* self, const Args& a, Store& store) {
        Object3D& model = *as<Object3D>(self);
        constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();
        std::vector<Mesh*> meshes;
        if (!a.empty() && a.at(0).kind != Value::Kind::Null && a.at(0).kind != Value::Kind::Undefined) {
            for (const Value& ref : refsOf(a.at(0))) {
                Object3D& obj = objectArg(store, ref);
                if (auto* mesh = dynamic_cast<Mesh*>(&obj)) meshes.push_back(mesh);
            }
            if (meshes.empty()) return Value::of(kNaN);
        } else {
            model.traverse([](Object3D& obj, void* out) {
                if (auto* mesh = dynamic_cast<Mesh*>(&obj))
                    static_cast<std::vector<Mesh*>*>(out)->push_back(mesh);
            }, &meshes);
            if (meshes.empty()) return Value::of(kNaN);
        }
        model.updateWorldMatrix(true, true, false);
        for (Mesh* mesh : meshes) mesh->updateWorldMatrix(true, false, false);

        struct WorldEntry { Matrix4 world; bool fromDeferred; };
        struct WorldResolver {
            std::unordered_map<const Object3D*, WorldEntry> cache;
            const WorldEntry& get(const Object3D& node) {
                if (const auto it = cache.find(&node); it != cache.end()) return it->second;
                if (const auto* bone = dynamic_cast<const Bone*>(&node); bone != nullptr && bone->hasDeferredTransform()) {
                    const auto& trs = bone->deferredTRSInternal();
                    Matrix4 local;
                    local.compose(Vector3(trs[0], trs[1], trs[2]),
                                  Quaternion(trs[3], trs[4], trs[5], trs[6]),
                                  Vector3(trs[7], trs[8], trs[9]));
                    Matrix4 world;
                    if (node.parent != nullptr) world.multiplyMatrices(get(*node.parent).world, local);
                    else world = local;
                    return cache.emplace(&node, WorldEntry{world, true}).first->second;
                }
                if (node.parent != nullptr) {
                    const WorldEntry& parentEntry = get(*node.parent);
                    if (parentEntry.fromDeferred) {
                        Matrix4 local;
                        if (node.matrixAutoUpdate) local.compose(node.position, node.quaternion, node.scale);
                        else local = node.matrix;
                        Matrix4 world;
                        world.multiplyMatrices(parentEntry.world, local);
                        return cache.emplace(&node, WorldEntry{world, true}).first->second;
                    }
                }
                return cache.emplace(&node, WorldEntry{node.matrixWorld, false}).first->second;
            }
        } resolver;
        const auto syncAttached = [&](Object3D& subroot) {
            subroot.traverse([](Object3D& obj, void* ctx) {
                auto* r = static_cast<WorldResolver*>(ctx);
                if (auto* skinned = dynamic_cast<SkinnedMesh*>(&obj); skinned && skinned->attached)
                    skinned->bindMatrixInverse.copy(r->get(*skinned).world).invert();
            }, &resolver);
        };
        syncAttached(model);
        for (Mesh* mesh : meshes) syncAttached(*mesh);

        std::vector<std::shared_ptr<Object3D>> boneObjects;
        std::vector<double> boneRadii;
        std::vector<double> boneWorldY;
        std::unordered_map<const Object3D*, std::size_t> boneIndexMap;
        struct StaticEntry { std::shared_ptr<Object3D> obj; double radius; double worldY; };
        std::vector<StaticEntry> staticEntries;
        double preciseMinY = std::numeric_limits<double>::infinity();

        for (Mesh* mesh : meshes) {
            if (dynamic_cast<const InstancedMesh*>(mesh) != nullptr || !mesh->geometry) return Value::of(kNaN);
            const auto& attrs = mesh->geometry->attributes;
            const auto posIt = attrs.find("position");
            if (posIt == attrs.end() || !posIt->second || !mesh->geometry->morphPositions.empty())
                return Value::of(kNaN);
            const BufferAttribute& position = *posIt->second;
            const Matrix4& meshWorld = resolver.get(*mesh).world;

            auto* skinned = dynamic_cast<SkinnedMesh*>(mesh);
            const auto siIt = attrs.find("skinIndex"), swIt = attrs.find("skinWeight");
            if (skinned && skinned->skeleton && siIt != attrs.end() && siIt->second && swIt != attrs.end() && swIt->second) {
                const BufferAttribute& skinIndex = *siIt->second;
                const BufferAttribute& skinWeight = *swIt->second;
                const Skeleton& skel = *skinned->skeleton;
                const std::size_t boneCount = skel.bones.size();
                if (skel.boneInverses.size() != boneCount) return Value::of(kNaN);
                std::vector<std::shared_ptr<Bone>> lockedBones(boneCount);
                std::vector<Matrix4> skinMatrices(boneCount);
                std::vector<Vector3> boneHeads(boneCount);
                for (std::size_t b = 0; b < boneCount; ++b) {
                    lockedBones[b] = skel.bones[b].lock();
                    if (!lockedBones[b]) continue;
                    const Matrix4& bw = resolver.get(*lockedBones[b]).world;
                    skinMatrices[b].multiplyMatrices(bw, skel.boneInverses[b]);
                    boneHeads[b].set(bw.elements[12], bw.elements[13], bw.elements[14]);
                }
                const Matrix4& bindMat = skinned->bindMatrix;
                const Matrix4& bindInv = skinned->bindMatrixInverse;
                const uint64_t count = position.count();
                for (uint64_t v = 0; v < count; ++v) {
                    Vector4 base(position.getX(v), position.getY(v), position.getZ(v), 1.0);
                    base.applyMatrix4(bindMat);
                    Vector3 pos(0.0, 0.0, 0.0);
                    const double weights[4] = {skinWeight.getX(v), skinWeight.getY(v), skinWeight.getZ(v), skinWeight.getW(v)};
                    const double indices[4] = {skinIndex.getX(v), skinIndex.getY(v), skinIndex.getZ(v), skinIndex.getW(v)};
                    for (int k = 0; k < 4; ++k) {
                        const double w = weights[k];
                        if (w == 0.0) continue;
                        if (!std::isfinite(indices[k]) || indices[k] < 0.0 || indices[k] != std::floor(indices[k]))
                            return Value::of(kNaN);
                        const auto bi = static_cast<std::size_t>(indices[k]);
                        if (bi >= boneCount || !lockedBones[bi]) return Value::of(kNaN);
                        Vector4 transformed = base;
                        transformed.applyMatrix4(skinMatrices[bi]);
                        pos.x += transformed.x * w;
                        pos.y += transformed.y * w;
                        pos.z += transformed.z * w;
                    }
                    pos.applyMatrix4(bindInv);
                    pos.applyMatrix4(meshWorld);
                    preciseMinY = std::min(preciseMinY, pos.y);

                    int dominant = static_cast<int>(indices[0]);
                    double bestW = weights[0];
                    if (weights[1] > bestW) { bestW = weights[1]; dominant = static_cast<int>(indices[1]); }
                    if (weights[2] > bestW) { bestW = weights[2]; dominant = static_cast<int>(indices[2]); }
                    if (weights[3] > bestW) dominant = static_cast<int>(indices[3]);
                    if (dominant < 0 || static_cast<std::size_t>(dominant) >= boneCount) continue;
                    const auto di = static_cast<std::size_t>(dominant);
                    const auto& bonePtr = lockedBones[di];
                    if (!bonePtr) continue;
                    const Vector3& head = boneHeads[di];
                    const double dx = pos.x - head.x, dy = pos.y - head.y, dz = pos.z - head.z;
                    const double r = std::sqrt(dx * dx + dy * dy + dz * dz);
                    const auto [it, inserted] = boneIndexMap.emplace(bonePtr.get(), boneObjects.size());
                    if (inserted) {
                        boneObjects.push_back(bonePtr);
                        boneRadii.push_back(r);
                        boneWorldY.push_back(head.y);
                    } else if (r > boneRadii[it->second]) {
                        boneRadii[it->second] = r;
                    }
                }
            } else {
                if (!mesh->children.empty()) return Value::of(kNaN);
                if (!mesh->geometry->boundingSphere) mesh->geometry->computeBoundingSphere();
                const auto& e = meshWorld.elements;
                if (mesh->geometry->boundingSphere && std::isfinite(mesh->geometry->boundingSphere->radius)) {
                    const Vector3& c = mesh->geometry->boundingSphere->center;
                    const double wcx = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
                    const double wcy = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
                    const double wcz = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
                    const double maxAxis = std::max({
                        std::sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]),
                        std::sqrt(e[4] * e[4] + e[5] * e[5] + e[6] * e[6]),
                        std::sqrt(e[8] * e[8] + e[9] * e[9] + e[10] * e[10])});
                    const double worldR = mesh->geometry->boundingSphere->radius * maxAxis;
                    const double dx = wcx - e[12], dy = wcy - e[13], dz = wcz - e[14];
                    staticEntries.push_back({mesh->shared_from_this(), worldR + std::sqrt(dx * dx + dy * dy + dz * dz), e[13]});
                }
                if (e[1] == 0.0 && e[9] == 0.0) {
                    if (!mesh->geometry->boundingBox) mesh->geometry->computeBoundingBox();
                    if (mesh->geometry->boundingBox)
                        preciseMinY = std::min(preciseMinY,
                            (e[5] < 0.0 ? mesh->geometry->boundingBox->max.y : mesh->geometry->boundingBox->min.y) * e[5] + e[13]);
                } else {
                    for (uint64_t i = 0; i < position.count(); ++i)
                        preciseMinY = std::min(preciseMinY,
                            position.getX(i) * e[1] + position.getY(i) * e[5] + position.getZ(i) * e[9] + e[13]);
                }
            }
        }
        if ((boneObjects.empty() && staticEntries.empty()) || !std::isfinite(preciseMinY))
            return Value::of(kNaN);

        SphereSet set;
        double rawMinY = std::numeric_limits<double>::infinity();
        for (std::size_t i = 0; i < boneObjects.size(); ++i) {
            set.objects.push_back(boneObjects[i]);
            set.radii.push_back(boneRadii[i]);
            rawMinY = std::min(rawMinY, boneWorldY[i] - boneRadii[i]);
        }
        for (const auto& st : staticEntries) {
            set.objects.push_back(st.obj);
            set.radii.push_back(st.radius);
            rawMinY = std::min(rawMinY, st.worldY - st.radius);
        }
        const double biasY = preciseMinY - rawMinY;
        if (!std::isfinite(biasY)) return Value::of(kNaN);
        sphereSetOf(model) = std::move(set);
        return Value::of(biasY);
    };
    // Single-call GroundSnap (`__tnGroundSnapApply(group, surfaceY, dt, maxRate, enabled, biasY)`).
    // Measures the attached sphere set once, computes clamped vertical correction, and shifts `group` + descendants
    // in place when `group` carries the model so the renderer's MatrixWorldPass skips recomposing the rig.
    b.methods["__tnGroundSnapApply"] = [](void* self, const Args& a, Store& store) {
        GroundSnapJob snap = groundSnapJob(*as<Object3D>(self), objectArg(store, a.at(0)), number(a.at(1)), number(a.at(2)),
                                           number(a.at(3)), flag(a.at(4)), number(a.at(5)));
        return Value::of(groundSnapCorrect(snap, groundSnapLowest(snap)));
    };
    // The same for every grounded character of a frame in one call, whichever object it is called on:
    // `__tnGroundSnapApplyAll(models, groups, values)` with [surfaceY, dt, maxRate, enabled, biasY] per model.
    // Answers one clearance per model.
    b.methods["__tnGroundSnapApplyAll"] = [](void*, const Args& a, Store& store) {
        const std::vector<Value> models = refsOf(a.at(0)), groups = refsOf(a.at(1));
        const std::vector<double> values = numbersOf(a.at(2));
        if (groups.size() != models.size() || values.size() != models.size() * 5)
            throw Unsupported{"__tnGroundSnapApplyAll needs one group and five numbers per model"};
        std::vector<GroundSnapJob> jobs;
        jobs.reserve(models.size());
        for (size_t i = 0; i < models.size(); ++i) {
            const double* v = values.data() + i * 5;
            jobs.push_back(groundSnapJob(objectArg(store, models[i]), objectArg(store, groups[i]), v[0], v[1], v[2], v[3] != 0, v[4]));
        }
        return Value::list(groundSnapApplyAll(jobs));
    };

    // PRD-898 J2: core's ModelLod selection in one call a frame. `mesh.__tnModelLodAttach(errors, local,
    // maxPixelError, hysteresis, current)` keeps a mesh's chain once; `any.__tnModelLodMeshes(meshes)` hands
    // over the batched set when it changes; `camera.__tnModelLodSelect(viewportHeight, bias)` runs
    // model-lod.ts `ModelLod.update` for each and answers [index, level] pairs for the meshes whose level
    // changed only, so the game's side swaps geometry for those alone and sends no handle a frame.
    b.methods["__tnModelLodAttach"] = [](void* self, const Args& a, Store&) {
        ModelLodState state;
        state.errors = numbersOf(a.at(0));
        const std::vector<double> local = numbersOf(a.at(1));
        if (state.errors.empty() || local.size() != 4)
            throw Unsupported{"__tnModelLodAttach needs the chain errors and the local sphere [x, y, z, radius]"};
        state.local.center.set(local[0], local[1], local[2]);
        state.local.radius = local[3];
        state.maxPixelError = number(a.at(2));
        state.hysteresis = number(a.at(3));
        state.current = static_cast<int>(number(a.at(4)));
        if (a.size() > 6) {
            auto* rig = dynamic_cast<SkinnedMesh*>(as<Object3D>(self));
            state.rigBone = static_cast<int>(number(a.at(5)));
            state.rigRadius = number(a.at(6));
            if (rig == nullptr || state.rigBone < 0)
                throw Unsupported{"__tnModelLodAttach takes a bone and its reach for a SkinnedMesh only"};
            Sphere posed;
            if (rigLodSphere(*rig, state, posed)) state.local = posed.applyMatrix4(Matrix4().copy(rig->matrixWorld).invert());
        }
        modelLodOf(*as<Object3D>(self)) = std::move(state);
        return Value::undefined();
    };
    b.methods["__tnModelLodMeshes"] = [](void*, const Args& a, Store& store) {
        std::vector<ModelLodEntry>& meshes = modelLodMeshes();
        meshes.clear();
        for (const Value& mesh : refsOf(a.at(0))) {
            Object3D& object = objectArg(store, mesh);
            meshes.push_back({object.weak_from_this(), &modelLodOf(object)});
        }
        return Value::undefined();
    };
    b.methods["__tnModelLodSelect"] = [](void* self, const Args& a, Store&) {
        auto* camera = dynamic_cast<Camera*>(as<Object3D>(self));
        if (camera == nullptr) throw Unsupported{"__tnModelLodSelect runs on a camera"};
        const double viewportHeight = number(a.at(0));
        const double bias = number(a.at(1)); // core's adaptive bias, which the engine's lodBias() does not see
        const std::vector<ModelLodEntry>& meshes = modelLodMeshes();
        std::vector<double> changed;
        if (meshes.empty()) return Value::list(std::move(changed));

        // Hoist per-frame camera & projection state out of the per-mesh loop; keep bit-exact
        // lod::conservativeViewDepth + lod::selectLodLevel parity (including error conditions).
        const bool isOrtho = dynamic_cast<const OrthographicCamera*>(camera) != nullptr;
        const double nearPlane = lod::cameraNear(*camera);
        double baseScale = 0;
        std::string scaleError;
        const bool scaleValid = lod::lodPixelScale(*camera, viewportHeight, 1.0, baseScale, scaleError);
        const bool validViewport = viewportHeight > 0;
        const std::array<double, 16>& m = camera->matrixWorldInverse.elements;
        const double m2 = m[2], m6 = m[6], m10 = m[10], m14 = m[14];
        const double m3 = m[3], m7 = m[7], m11 = m[11], m15 = m[15];

        for (std::size_t i = 0; i < meshes.size(); ++i) {
            const std::shared_ptr<Object3D> held = meshes[i].object.lock();
            if (!held) throw Unsupported{"__tnModelLodSelect: a mesh in the set is gone; hand the set over again"};
            Object3D& mesh = *held;
            ModelLodState& state = *meshes[i].state;
            if (state.errors.empty()) throw Unsupported{"__tnModelLodSelect before __tnModelLodAttach"};
            mesh.joinDeferredWorldTransform();
            // A still mesh rereads nothing: its world matrix only moves with its revision, and a local edit
            // that composed the matrix without publishing it is the second signal.
            if (!state.worldValid || state.cachedRevision != mesh.revision() || mesh.matrixWorldNeedsUpdate) {
                state.worldSphere = lod::worldSphere(state.local, mesh.matrixWorld);
                state.maxScale =
                    std::max(mesh.matrixWorld.getMaxScaleOnAxis(), std::numeric_limits<double>::epsilon());
                state.cachedRevision = mesh.revision();
                state.worldValid = true;
            }
            Sphere posed;
            const bool onBone =
                state.rigBone >= 0 && rigLodSphere(static_cast<const SkinnedMesh&>(mesh), state, posed);
            const int last = static_cast<int>(state.errors.size()) - 1;
            const double budgetPixels = state.maxPixelError / state.maxScale;
            int level = 0;
            if (budgetPixels > 0 && last >= 1) {
                const Sphere& world = onBone ? posed : state.worldSphere;
                const double w = 1.0 / (m3 * world.center.x + m7 * world.center.y + m11 * world.center.z + m15);
                const double nearestZ =
                    (m2 * world.center.x + m6 * world.center.y + m10 * world.center.z + m14) * w;
                // Match jsMax(0.0, world.radius) in lod::conservativeViewDepth (propagates NaN).
                const double r = (0.0 >= world.radius) ? 0.0 : world.radius;
                const double depth = -nearestZ - r;
                if (!(depth <= nearPlane)) {
                    const double d = depth * bias;
                    double scale = 0;
                    bool haveScale = false;
                    int target = 0;
                    const int clampedCurrent =
                        static_cast<int>(std::min(std::max(static_cast<double>(state.current), 0.0),
                                                  static_cast<double>(last)));
                    for (int index = last; index >= 1; index -= 1) {
                        const double levelError = state.errors[static_cast<std::size_t>(index)];
                        double projected = 0;
                        if (levelError > 0) {
                            if (!haveScale) {
                                if (!isOrtho && !(d > 0)) {
                                    if (!validViewport) throw Unsupported{scaleError};
                                    scale = std::numeric_limits<double>::infinity();
                                } else {
                                    if (!scaleValid) throw Unsupported{scaleError};
                                    scale = isOrtho ? baseScale : (baseScale / d);
                                }
                                haveScale = true;
                            }
                            projected = levelError * scale;
                        }
                        if (projected > budgetPixels) continue;
                        target = index;
                        break;
                    }
                    if (target <= clampedCurrent) {
                        level = target;
                    } else {
                        // As lod::selectLodLevel: the coarsest level under the hysteresis-adjusted budget. The
                        // walk above resolved `scale` for `target`, and errors only shrink below it.
                        const double threshold = (1.0 - state.hysteresis) * budgetPixels;
                        level = clampedCurrent;
                        for (int index = target; index > clampedCurrent; index -= 1) {
                            const double levelError = state.errors[static_cast<std::size_t>(index)];
                            if ((levelError > 0 ? levelError * scale : 0) >= threshold) continue;
                            level = index;
                            break;
                        }
                    }
                }
            }
            if (level == state.current) continue;
            state.current = level;
            changed.push_back(double(i));
            changed.push_back(double(level));
        }
        return Value::list(std::move(changed));
    };
    // PRD-898 J1: core's frozen-root check in one call a frame. `root.__tnStaticWatch()` records a root's
    // own transform and its parent's world matrix as static-transform.ts freezes it;
    // `any.__tnStaticRoots(roots)` hands over the frozen set when it changes, and `any.__tnStaticChanged()`
    // compares every root with its record and answers the indices whose transform or parent pose changed,
    // so JavaScript visits no root that stayed put and sends no handle on a still frame.
    b.methods["__tnStaticWatch"] = [](void* self, const Args&, Store&) {
        Object3D& root = *as<Object3D>(self);
        StaticWatch& watch = staticWatchOf(root);
        watch.watched = true;
        writeStaticSnapshot(root, watch.snapshot);
        return Value::undefined();
    };
    b.methods["__tnStaticRoots"] = [](void*, const Args& a, Store& store) {
        std::vector<StaticRoot>& roots = staticRoots();
        roots.clear();
        for (const Value& value : refsOf(a.at(0))) {
            Object3D& root = objectArg(store, value);
            roots.push_back({root.weak_from_this(), &staticWatchOf(root)});
        }
        return Value::undefined();
    };
    b.methods["__tnStaticChanged"] = [](void*, const Args&, Store&) {
        const std::vector<StaticRoot>& roots = staticRoots();
        std::vector<double> changed;
        std::array<double, kStaticSnapshot> now{};
        // Consecutive roots that share a parent read its world matrix once (a forest freezes thousands under one).
        const Object3D* readParent = nullptr;
        bool parentRead = false;
        for (std::size_t i = 0; i < roots.size(); ++i) {
            const std::shared_ptr<Object3D> held = roots[i].object.lock();
            if (!held) {
                changed.push_back(double(i)); // gone: JavaScript re-arms or drops it
                continue;
            }
            Object3D& root = *held;
            StaticWatch& watch = *roots[i].watch;
            writeStaticOwn(root, now);
            if (!parentRead || root.parent != readParent) {
                writeStaticParent(root.parent, now.data() + 26);
                readParent = root.parent;
                parentRead = true;
            }
            // A draw re-parented at the pose its new parent still has stays frozen, as the JavaScript check keeps it.
            if (now != watch.snapshot || !watch.watched) changed.push_back(double(i));
        }
        return Value::list(std::move(changed));
    };
    b.methods["updateMatrix"] = [](void* self, const Args&, Store&) {
        as<Object3D>(self)->updateMatrix();
        return Value::undefined();
    };
    b.methods["updateMatrixWorld"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->updateMatrixWorld(boolean(a, 0, false));
        return Value::undefined();
    };
    // three's Object3D.intersectsFrustum is true; a mesh (a Line and Points are meshes here) and a sprite
    // test their world bounding sphere, as three's overrides do through Frustum.intersectsObject/Sprite.
    b.methods["intersectsFrustum"] = [](void* self, const Args& a, Store& store) {
        Object3D& object = *as<Object3D>(self);
        if (auto* sprite = dynamic_cast<Sprite*>(&object))
            return Value::of(frustumIntersectsSprite(store.ref<Frustum>(a.at(0), "Frustum"), *sprite));
        if (dynamic_cast<Mesh*>(&object))
            return Value::of(frustumIntersectsObject(store.ref<Frustum>(a.at(0), "Frustum"), object));
        return Value::of(true);
    };
    b.methods["updateWorldMatrix"] = [](void* self, const Args& a, Store&) {
        return Value::of(as<Object3D>(self)->updateWorldMatrix(boolean(a, 0, false), boolean(a, 1, false),
                                                               boolean(a, 2, false)));
    };
    b.methods["applyMatrix4"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->applyMatrix4(store.ref<Matrix4>(a.at(0), "Matrix4"));
        return Value::undefined();
    };
    b.methods["applyQuaternion"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->applyQuaternion(store.ref<Quaternion>(a.at(0), "Quaternion"));
        return chain();
    };
    b.methods["setRotationFromAxisAngle"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->setRotationFromAxisAngle(store.ref<Vector3>(a.at(0), "Vector3"),
                                                    number(a.at(1)));
        return Value::undefined();
    };
    b.methods["setRotationFromEuler"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->setRotationFromEuler(store.ref<Euler>(a.at(0), "Euler"));
        return Value::undefined();
    };
    b.methods["setRotationFromMatrix"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->setRotationFromMatrix(store.ref<Matrix4>(a.at(0), "Matrix4"));
        return Value::undefined();
    };
    b.methods["setRotationFromQuaternion"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->setRotationFromQuaternion(store.ref<Quaternion>(a.at(0), "Quaternion"));
        return Value::undefined();
    };
    b.methods["rotateOnAxis"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->rotateOnAxis(store.ref<Vector3>(a.at(0), "Vector3"), number(a.at(1)));
        return chain();
    };
    b.methods["rotateOnWorldAxis"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->rotateOnWorldAxis(store.ref<Vector3>(a.at(0), "Vector3"), number(a.at(1)));
        return chain();
    };
    b.methods["rotateX"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->rotateX(number(a.at(0)));
        return chain();
    };
    b.methods["rotateY"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->rotateY(number(a.at(0)));
        return chain();
    };
    b.methods["rotateZ"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->rotateZ(number(a.at(0)));
        return chain();
    };
    b.methods["translateOnAxis"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->translateOnAxis(store.ref<Vector3>(a.at(0), "Vector3"), number(a.at(1)));
        return chain();
    };
    b.methods["translateX"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->translateX(number(a.at(0)));
        return chain();
    };
    b.methods["translateY"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->translateY(number(a.at(0)));
        return chain();
    };
    b.methods["translateZ"] = [](void* self, const Args& a, Store&) {
        as<Object3D>(self)->translateZ(number(a.at(0)));
        return chain();
    };
    b.methods["localToWorld"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->localToWorld(store.ref<Vector3>(a.at(0), "Vector3"));
        return a.at(0);  // three answers the vector it converted, not the object
    };
    b.methods["worldToLocal"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->worldToLocal(store.ref<Vector3>(a.at(0), "Vector3"));
        return a.at(0);  // three answers the vector it converted, not the object
    };
    b.methods["lookAt"] = [](void* self, const Args& a, Store& store) {
        if (a.at(0).kind == Value::Kind::Ref) {
            as<Object3D>(self)->lookAt(store.ref<Vector3>(a.at(0), "Vector3"));
        } else {
            as<Object3D>(self)->lookAt(number(a.at(0)), number(a.at(1)), number(a.at(2)));
        }
        return Value::undefined();
    };
    b.methods["__tnBillboardFace"] = [](void* self, const Args& a, Store& store) {
        Object3D& camera = objectArg(store, a.at(0));
        const int lockAxis =
            a.size() > 1 && a.at(1).kind == Value::Kind::Number ? static_cast<int>(number(a.at(1))) : 0;
        as<Object3D>(self)->billboardFace(camera, lockAxis);
        return chain();
    };
    b.methods["getWorldPosition"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->getWorldPosition(store.ref<Vector3>(a.at(0), "Vector3"));
        return a.at(0);
    };
    b.methods["getWorldQuaternion"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->getWorldQuaternion(store.ref<Quaternion>(a.at(0), "Quaternion"));
        return a.at(0);
    };
    b.methods["getWorldScale"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->getWorldScale(store.ref<Vector3>(a.at(0), "Vector3"));
        return a.at(0);
    };
    b.methods["getWorldDirection"] = [](void* self, const Args& a, Store& store) {
        as<Object3D>(self)->getWorldDirection(store.ref<Vector3>(a.at(0), "Vector3"));
        return a.at(0);
    };
    b.methods["copy"] = [](void* self, const Args& a, Store& store) {
        std::string error;
        if (!copyObject(*as<Object3D>(self), objectArg(store, a.at(0)), boolean(a, 1, true), error))
            throw Unsupported{error};
        return chain();
    };
    b.methods["dispose"] = [](void* self, const Args&, Store&) {
        auto& object = *as<Object3D>(self);
        const auto owner = object.weak_from_this().lock();  // a listener may release its handle
        object.dispose();
        return Value::undefined();
    };
    registerEvents(b, [](void* self) -> EventDispatcher* { return as<Object3D>(self); },
                   {"added", "removed", "childadded", "childremoved", "dispose", "__tnCopyChild"});
}

// ----------------------------------------------------------------------------- Camera

/** The members and inputs both cameras share. */
void registerCameraCommon(ClassBinding& b) {
    b.getters["coordinateSystem"] = [](void* self) {
        return Value::of(static_cast<double>(as<Camera>(self)->coordinateSystem));
    };
    b.setters["coordinateSystem"] = [](void* self, const Value& value) {
        const double system = number(value);
        if (system != static_cast<int>(CoordinateSystem::WebGL) && system != static_cast<int>(CoordinateSystem::WebGPU))
            throw Unsupported{"unknown coordinate system"};
        as<Camera>(self)->coordinateSystem = static_cast<CoordinateSystem>(static_cast<int>(system));
    };
    b.getters["reversedDepth"] = [](void* self) { return Value::of(as<Camera>(self)->reversedDepth()); };
    nestedMatrix<Camera>(b, "projectionMatrix", &Camera::projectionMatrix);
    nestedMatrix<Camera>(b, "projectionMatrixInverse", &Camera::projectionMatrixInverse);
    nestedMatrix<Camera>(b, "matrixWorldInverse", &Camera::matrixWorldInverse);
    fixedMember(b, "projectionMatrix", memberAliasMethod(&Camera::projectionMatrix, "Matrix4"));
    fixedMember(b, "projectionMatrixInverse", memberAliasMethod(&Camera::projectionMatrixInverse, "Matrix4"));
    fixedMember(b, "matrixWorldInverse", memberAliasMethod(&Camera::matrixWorldInverse, "Matrix4"));
    // `setViewOffset` and `clearViewOffset` are registered per concrete class, because only
    // PerspectiveCamera's `setViewOffset` also writes `aspect`.
}

/** The six view-offset numbers both cameras take. */
Args viewOffsetArgs(const Args& a) {
    if (a.size() < 6) throw Unsupported{"setViewOffset needs fullWidth, fullHeight, x, y, width, height"};
    return a;
}

void registerCamera(ClassBinding& b) {
    registerObject3D(b);
    registerCameraCommon(b);
    b.ctor = [](const Args&, Store&) {
        return std::static_pointer_cast<void>(std::make_shared<Camera>());
    };
}

// Both adapters retain the JS view object while the camera owns its projection parameters.
template <class T>
void registerCameraView(ClassBinding& b) {
    b.getters["__hasView"] = [](void* self) { return Value::of(as<T>(self)->view.has_value()); };
    b.setters["__hasView"] = [](void* self, const Value& value) {
        auto& view = as<T>(self)->view;
        if (!flag(value)) view.reset();
        else if (!view) view.emplace();
    };
    b.getters["__view_enabled"] = [](void* self) { return Value::of(as<T>(self)->view.value().enabled); };
    b.setters["__view_enabled"] = [](void* self, const Value& v) { as<T>(self)->view.value().enabled = flag(v); };
    const std::pair<const char*, double ViewOffset::*> fields[] = {
        {"fullWidth", &ViewOffset::fullWidth}, {"fullHeight", &ViewOffset::fullHeight},
        {"offsetX", &ViewOffset::offsetX}, {"offsetY", &ViewOffset::offsetY},
        {"width", &ViewOffset::width}, {"height", &ViewOffset::height},
    };
    for (const auto& [name, field] : fields) {
        const std::string key = std::string("__view_") + name;
        b.getters[key] = [field](void* self) { return Value::of(as<T>(self)->view.value().*field); };
        b.setters[key] = [field](void* self, const Value& v) { as<T>(self)->view.value().*field = number(v); };
    }
}

void registerPerspectiveCamera(ClassBinding& b) {
    registerCamera(b);
    registerCameraView<PerspectiveCamera>(b);
    b.ctor = [](const Args& a, Store&) {
        return std::static_pointer_cast<void>(std::make_shared<PerspectiveCamera>(
            optional(a, 0, 50), optional(a, 1, 1), optional(a, 2, 0.1), optional(a, 3, 2000)));
    };
    const std::pair<const char*, double PerspectiveCamera::*> kScalars[] = {
        {"fov", &PerspectiveCamera::fov},         {"zoom", &PerspectiveCamera::zoom},
        {"near", &PerspectiveCamera::near},       {"far", &PerspectiveCamera::far},
        {"focus", &PerspectiveCamera::focus},     {"aspect", &PerspectiveCamera::aspect},
        {"filmGauge", &PerspectiveCamera::filmGauge},
        {"filmOffset", &PerspectiveCamera::filmOffset},
    };
    for (const auto& [name, field] : kScalars) {
        b.getters[name] = [field](void* self) { return Value::of(as<PerspectiveCamera>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) {
            as<PerspectiveCamera>(self)->*field = number(v);
        };
    }
    b.methods["updateProjectionMatrix"] = [](void* self, const Args&, Store&) {
        as<PerspectiveCamera>(self)->updateProjectionMatrix();
        return Value::undefined();
    };
    b.methods["setViewOffset"] = [](void* self, const Args& a, Store&) {
        const Args six = viewOffsetArgs(a);
        as<PerspectiveCamera>(self)->setViewOffset(number(six.at(0)), number(six.at(1)), number(six.at(2)),
                                                    number(six.at(3)), number(six.at(4)), number(six.at(5)));
        return Value::undefined();
    };
    b.methods["clearViewOffset"] = [](void* self, const Args&, Store&) {
        as<PerspectiveCamera>(self)->clearViewOffset();
        return Value::undefined();
    };
    b.methods["setFocalLength"] = [](void* self, const Args& a, Store&) {
        as<PerspectiveCamera>(self)->setFocalLength(number(a.at(0)));
        return Value::undefined();
    };
    b.methods["getFocalLength"] = [](void* self, const Args&, Store&) {
        return Value::of(as<PerspectiveCamera>(self)->getFocalLength());
    };
    b.methods["getEffectiveFOV"] = [](void* self, const Args&, Store&) {
        return Value::of(as<PerspectiveCamera>(self)->getEffectiveFOV());
    };
    b.methods["getFilmWidth"] = [](void* self, const Args&, Store&) {
        return Value::of(as<PerspectiveCamera>(self)->getFilmWidth());
    };
    b.methods["getFilmHeight"] = [](void* self, const Args&, Store&) {
        return Value::of(as<PerspectiveCamera>(self)->getFilmHeight());
    };
    b.methods["getViewSize"] = [](void* self, const Args& a, Store& store) {
        as<PerspectiveCamera>(self)->getViewSize(number(a.at(0)),
                                                  store.ref<Vector2>(a.at(1), "Vector2"));
        return chain();
    };
}

void registerOrthographicCamera(ClassBinding& b) {
    registerCamera(b);
    registerCameraView<OrthographicCamera>(b);
    b.ctor = [](const Args& a, Store&) {
        return std::static_pointer_cast<void>(std::make_shared<OrthographicCamera>(
            optional(a, 0, -1), optional(a, 1, 1), optional(a, 2, 1), optional(a, 3, -1),
            optional(a, 4, 0.1), optional(a, 5, 2000)));
    };
    const std::pair<const char*, double OrthographicCamera::*> kScalars[] = {
        {"zoom", &OrthographicCamera::zoom},       {"left", &OrthographicCamera::left},
        {"right", &OrthographicCamera::right},     {"top", &OrthographicCamera::top},
        {"bottom", &OrthographicCamera::bottom},   {"near", &OrthographicCamera::near},
        {"far", &OrthographicCamera::far},
    };
    for (const auto& [name, field] : kScalars) {
        b.getters[name] = [field](void* self) { return Value::of(as<OrthographicCamera>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) {
            as<OrthographicCamera>(self)->*field = number(v);
        };
    }
    b.methods["updateProjectionMatrix"] = [](void* self, const Args&, Store&) {
        as<OrthographicCamera>(self)->updateProjectionMatrix();
        return Value::undefined();
    };
    b.methods["setViewOffset"] = [](void* self, const Args& a, Store&) {
        const Args six = viewOffsetArgs(a);
        as<OrthographicCamera>(self)->setViewOffset(number(six.at(0)), number(six.at(1)), number(six.at(2)),
                                                    number(six.at(3)), number(six.at(4)), number(six.at(5)));
        return Value::undefined();
    };
    b.methods["clearViewOffset"] = [](void* self, const Args&, Store&) {
        as<OrthographicCamera>(self)->clearViewOffset();
        return Value::undefined();
    };
}

// --------------------------------------------------------------------- Scene, Group, Mesh

void registerScene(ClassBinding& b) {
    // registerObject3D first: it installs the base ctor, and the node class replaces it after.
    registerObject3D(b);
    b.ctor = [](const Args&, Store&) {
        return std::static_pointer_cast<void>(std::make_shared<Scene>());
    };
    const std::pair<const char*, double Scene::*> kScalars[] = {
        {"backgroundBlurriness", &Scene::backgroundBlurriness},
        {"backgroundIntensity", &Scene::backgroundIntensity},
        {"environmentIntensity", &Scene::environmentIntensity},
    };
    for (const auto& [name, field] : kScalars) {
        b.getters[name] = [field](void* self) { return Value::of(as<Scene>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) { as<Scene>(self)->*field = number(v); };
    }
    b.members["environment"] = [](void* self, const Args&, Store& store) -> Value {
        return store.share("Texture", as<Scene>(self)->environment);
    };
    b.setters["environment"] = [](void* self, const Value& v, Store& store) {
        if (v.kind == Value::Kind::Null) { as<Scene>(self)->environment.reset(); return; }
        Object* texture = store.find(v);
        if (!texture || !isTextureClass(texture->cls))
            throw Unsupported{"environment must be a Texture or null"};
        as<Scene>(self)->environment = std::static_pointer_cast<Texture>(texture->ptr);
    };
    // `background` is the caller's Color itself, as in three: `scene.background = c` keeps `c`, so a
    // later write to `c` is a background change, and reading it back answers `c`.
    b.members["background"] = [](void* self, const Args&, Store& store) -> Value {
        // The Color itself, not an alias of the scene: a later `background =` replaces it, and a JS
        // reference to the old one must stay valid.
        auto* scene = as<Scene>(self);
        if (scene->backgroundTexture) return store.share("Texture", scene->backgroundTexture);
        return store.share("Color", scene->background);
    };
    b.setters["background"] = [](void* self, const Value& v, Store& store) {
        Scene* scene = as<Scene>(self);
        if (v.kind == Value::Kind::Null) {
            scene->background = nullptr;
            scene->backgroundTexture.reset();
            return;
        }
        Object* color = store.find(v);
        if (!color) throw Unsupported{"background must be a Color, Texture or null"};
        if (color->cls == "Color") {
            scene->background = std::static_pointer_cast<Color>(color->ptr); scene->backgroundTexture.reset();
        } else if (isTextureClass(color->cls)) {
            scene->backgroundTexture = std::static_pointer_cast<Texture>(color->ptr); scene->background.reset();
        } else throw Unsupported{"background must be a Color, Texture or null"};
    };
    b.getters["backgroundNode"] = [](void* self) { return Value::shaderNode(as<Scene>(self)->backgroundNode); };
    b.setters["backgroundNode"] = [](void* self, const Value& v) {
        if (v.kind != Value::Kind::Null && (v.kind != Value::Kind::ShaderNode || !v.node))
            throw Unsupported{"TN_NATIVE_BACKGROUND_NODE_INVALID: expected a TSL node or null"};
        as<Scene>(self)->backgroundNode = v.node;
    };
    // three's `scene.fogNode`: vec4(color, factor), a TSL node set through the TSL runtime (no ABI value carries it).
    b.getters["fogNode"] = [](void* self) { return Value::shaderNode(as<Scene>(self)->fogNode); };
    b.setters["fogNode"] = [](void* self, const Value& v) {
        if (v.kind != Value::Kind::Null && (v.kind != Value::Kind::ShaderNode || !v.node))
            throw Unsupported{"fogNode must be a shader node or null"};
        as<Scene>(self)->fogNode = v.node;
    };
    b.members["fog"] = [](void* self, const Args&, Store& store) -> Value {
        auto fog = as<Scene>(self)->fog;
        return fog ? store.share(fog->exponential() ? "FogExp2" : "Fog", fog) : Value{};
    };
    b.setters["fog"] = [](void* self, const Value& v, Store& store) {
        if (v.kind == Value::Kind::Null) { as<Scene>(self)->fog.reset(); return; }
        Object* fog = store.find(v);
        if (!fog || (fog->cls != "Fog" && fog->cls != "FogExp2")) throw Unsupported{"fog must be Fog, FogExp2 or null"};
        as<Scene>(self)->fog = std::static_pointer_cast<Fog>(fog->ptr);
    };
    for (const auto& [prefix, field] : {std::pair{"backgroundRotation", &Scene::backgroundRotation},
                                      std::pair{"environmentRotation", &Scene::environmentRotation}}) {
        b.members[prefix] = memberAliasMethod(field, "Euler");
        // three's `scene.backgroundRotation = new Euler(...)`: a plain property upstream, so the game may assign it.
        b.setters[prefix] = [field, name = std::string(prefix)](void* self, const Value& v, Store& store) {
            Object* euler = store.find(v);
            if (!euler || euler->cls != "Euler") throw Unsupported{name + " must be an Euler"};
            as<Scene>(self)->*field = *static_cast<Euler*>(euler->ptr.get());
        };
        for (int i = 0; i < 3; ++i) {
            const std::string path = std::string(prefix) + "." + "xyz"[i];
            b.getters[path] = [field, i](void* self) { auto& e = as<Scene>(self)->*field; return Value::of(i == 0 ? e.x : i == 1 ? e.y : e.z); };
            b.setters[path] = [field, i](void* self, const Value& v) { auto& e = as<Scene>(self)->*field;
                e.set(i == 0 ? number(v) : e.x, i == 1 ? number(v) : e.y, i == 2 ? number(v) : e.z, e.order); };
        }
        // Euler.copy writes the order too (three r187 math/Euler.js copy), as rotation.order does on an Object3D.
        const std::string order = std::string(prefix) + ".order";
        b.getters[order] = [field](void* self) {
            return Value{Value::Kind::String, 0, std::string(kEulerOrderNames[static_cast<int>((as<Scene>(self)->*field).order)])};
        };
        b.setters[order] = [field](void* self, const Value& v) {
            auto& e = as<Scene>(self)->*field;
            for (int i = 0; i < 6; ++i) {
                if (v.kind == Value::Kind::String && v.text == kEulerOrderNames[i]) {
                    e.set(e.x, e.y, e.z, static_cast<EulerOrder>(i));
                    return;
                }
            }
            throw Unsupported{"unknown Euler order"};
        };
    }

}

void registerFog(ClassBinding& b, bool exp2) {
    b.ctor = [exp2](const Args& a, Store& store) -> std::shared_ptr<void> {
        Color color;
        if (!a.empty() && a.at(0).kind != Value::Kind::Undefined && a.at(0).kind != Value::Kind::Null)
            setColorRepresentation(color, a.at(0), store);
        if (exp2) return std::make_shared<FogExp2>(color, optional(a, 1, 0.00025));
        return std::make_shared<Fog>(color, optional(a, 1, 1), optional(a, 2, 1000));
    };
    // three's clone(): a new fog of the same class with this one's color and range (the name is not copied).
    b.methods["clone"] = [exp2](void* self, const Args&, Store& store) {
        const auto& fog = *as<Fog>(self);
        std::shared_ptr<Fog> copy = exp2 ? std::make_shared<FogExp2>(fog.color, fog.density)
                                         : std::make_shared<Fog>(fog.color, fog.near, fog.far);
        return store.adopt(exp2 ? "FogExp2" : "Fog", std::static_pointer_cast<void>(copy));
    };
    b.getters["name"] = [](void* self) { return Value{Value::Kind::String, 0, as<Fog>(self)->name}; };
    b.setters["name"] = [](void* self, const Value& v) { as<Fog>(self)->name = v.text; };
    fixedMember(b, "color", memberAliasMethod(&Fog::color, "Color"));
    for (int i = 0; i < 3; ++i) {
        const std::string path = std::string("color.") + "rgb"[i];
        b.getters[path] = [i](void* self) { const auto& c = as<Fog>(self)->color; return Value::of(i == 0 ? c.r : i == 1 ? c.g : c.b); };
        b.setters[path] = [i](void* self, const Value& v) { auto& c = as<Fog>(self)->color; (i == 0 ? c.r : i == 1 ? c.g : c.b) = number(v); };
    }
    for (const auto& [name, field] : {std::pair{"near", &Fog::near}, std::pair{"far", &Fog::far}, std::pair{"density", &Fog::density}}) {
        if (exp2 != (field == &Fog::density)) continue;
        b.getters[name] = [field](void* self) { return Value::of(as<Fog>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) { as<Fog>(self)->*field = number(v); };
    }
}

void registerGroup(ClassBinding& b) {
    registerObject3D(b);
    b.ctor = [](const Args&, Store&) {
        return std::static_pointer_cast<void>(std::make_shared<Group>());
    };
}

/** A geometry argument of any generator class, matched to one base pointer. */
std::shared_ptr<BufferGeometry> geometryArg(Store& store, const Value& arg) {
    static const char* const kClasses[] = {
        "BufferGeometry", "PlaneGeometry",  "BoxGeometry",   "SphereGeometry", "CylinderGeometry",
        "ConeGeometry",   "CircleGeometry", "TorusGeometry", "RingGeometry", "RoundedBoxGeometry", "LatheGeometry",
        "TubeGeometry", "ShapeGeometry", "ExtrudeGeometry", "IcosahedronGeometry", "CapsuleGeometry",
        "DodecahedronGeometry", "OctahedronGeometry", "TorusKnotGeometry", "InstancedBufferGeometry",
        "TetrahedronGeometry", "PolyhedronGeometry", "WireframeGeometry"};
    Object* found = store.find(arg);
    if (found == nullptr) throw Unsupported{"argument is not a BufferGeometry"};
    for (const char* cls : kClasses) {
        if (found->cls == cls) return std::static_pointer_cast<BufferGeometry>(found->ptr);
    }
    throw Unsupported{"argument is not a BufferGeometry, it is a " + found->cls};
}

/** A material argument of any mesh-material class, matched to one base pointer. */
std::shared_ptr<Material> materialArg(Store& store, const Value& arg) {
    return store.shared<Material>(arg, "Material");
}

bool isMaterialArray(const Value& arg) {
    return arg.kind == Value::Kind::Refs || arg.kind == Value::Kind::Array ||
           (arg.kind == Value::Kind::Numbers && arg.numbers.empty() && arg.bytes.empty() && arg.text.empty());
}

std::vector<std::shared_ptr<Material>> materialsArg(Store& store, const Value& arg) {
    std::vector<std::shared_ptr<Material>> materials;
    for (const Value& ref : refsOf(arg)) materials.push_back(ref.kind == Value::Kind::Ref ? materialArg(store, ref) : nullptr);
    return materials;
}

// Structured intersection results preserve the actual scene object and publish real vector wrappers.
Value intersections(Store& store, const std::vector<Intersection>& hits) {
    std::vector<Value> values;
    values.reserve(hits.size());
    for (const auto& h : hits) {
        const auto vector = [&](const auto& v, const char* cls) {
            using V = std::decay_t<decltype(v)>;
            return store.adopt(cls, std::make_shared<V>(v));
        };
        if (h.index) {  // three's Line or Points hit: index, no face; Points also sets distanceToRay
            std::vector<std::pair<std::string, Value>> fields;
            fields.reserve(8);
            fields.emplace_back("distance", Value::of(h.distance));
            if (h.distanceToRay) fields.emplace_back("distanceToRay", Value::of(*h.distanceToRay));
            fields.emplace_back("point", vector(h.point, "Vector3"));
            fields.emplace_back("index", Value::of(double(*h.index)));
            fields.emplace_back("face", Value{});
            fields.emplace_back("faceIndex", Value{});
            fields.emplace_back("barycoord", Value{});
            fields.emplace_back("object", foundObject(store, h.object));
            values.push_back(Value::record(std::move(fields)));
            continue;
        }
        std::vector<std::pair<std::string, Value>> fields;
        fields.reserve(10);
        fields.emplace_back("distance", Value::of(h.distance));
        fields.emplace_back("point", vector(h.point, "Vector3"));
        fields.emplace_back("object", foundObject(store, h.object));
        if (h.object && h.object->type() == "Sprite") {
            fields.emplace_back("uv", h.uv ? vector(*h.uv, "Vector2") : Value{});
            fields.emplace_back("face", Value{});
            values.push_back(Value::record(std::move(fields)));
            continue;
        }
        fields.emplace_back("faceIndex", Value::of(double(h.faceIndex)));
        fields.emplace_back("face", Value::record({{"a", Value::of(double(h.face.a))}, {"b", Value::of(double(h.face.b))},
            {"c", Value::of(double(h.face.c))}, {"normal", vector(h.face.normal, "Vector3")},
            {"materialIndex", Value::of(h.face.materialIndex)}}));
        fields.emplace_back("barycoord", vector(h.barycoord, "Vector3"));
        if (h.uv) fields.emplace_back("uv", vector(*h.uv, "Vector2"));
        if (h.uv1) fields.emplace_back("uv1", vector(*h.uv1, "Vector2"));
        if (h.normal) fields.emplace_back("normal", vector(*h.normal, "Vector3"));
        if (h.instanceId) fields.emplace_back("instanceId", Value::of(double(*h.instanceId)));
        if (h.batchId) fields.emplace_back("batchId", Value::of(double(*h.batchId)));
        values.push_back(Value::record(std::move(fields)));
    }
    return Value::array(std::move(values));
}
// The same records with every vector as a plain number list: no wrapper handle per hit (core's `__tnIntersect*`).
Value flatIntersections(Store& store, const std::vector<Intersection>& hits) {
    std::vector<Value> values;
    values.reserve(hits.size());
    const auto v3 = [](const Vector3& v) { return Value::list({v.x, v.y, v.z}); };
    const auto v2 = [](const Vector2& v) { return Value::list({v.x, v.y}); };
    for (const auto& h : hits) {
        if (h.index) {  // three's Line or Points hit: index, no face; Points also sets distanceToRay
            std::vector<std::pair<std::string, Value>> fields;
            fields.reserve(8);
            fields.emplace_back("distance", Value::of(h.distance));
            if (h.distanceToRay) fields.emplace_back("distanceToRay", Value::of(*h.distanceToRay));
            fields.emplace_back("point", v3(h.point));
            fields.emplace_back("index", Value::of(double(*h.index)));
            fields.emplace_back("face", Value{});
            fields.emplace_back("faceIndex", Value{});
            fields.emplace_back("barycoord", Value{});
            fields.emplace_back("object", foundObject(store, h.object));
            values.push_back(Value::record(std::move(fields)));
            continue;
        }
        std::vector<std::pair<std::string, Value>> fields;
        fields.reserve(10);
        fields.emplace_back("distance", Value::of(h.distance));
        fields.emplace_back("point", v3(h.point));
        fields.emplace_back("object", foundObject(store, h.object));
        if (h.object && h.object->type() == "Sprite") {
            fields.emplace_back("uv", h.uv ? v2(*h.uv) : Value{});
            fields.emplace_back("face", Value{});
            values.push_back(Value::record(std::move(fields)));
            continue;
        }
        fields.emplace_back("faceIndex", Value::of(double(h.faceIndex)));
        fields.emplace_back("face", Value::record({{"a", Value::of(double(h.face.a))}, {"b", Value::of(double(h.face.b))},
            {"c", Value::of(double(h.face.c))}, {"normal", v3(h.face.normal)},
            {"materialIndex", Value::of(h.face.materialIndex)}}));
        fields.emplace_back("barycoord", v3(h.barycoord));
        if (h.uv) fields.emplace_back("uv", v2(*h.uv));
        if (h.uv1) fields.emplace_back("uv1", v2(*h.uv1));
        if (h.normal) fields.emplace_back("normal", v3(*h.normal));
        if (h.instanceId) fields.emplace_back("instanceId", Value::of(double(*h.instanceId)));
        if (h.batchId) fields.emplace_back("batchId", Value::of(double(*h.batchId)));
        values.push_back(Value::record(std::move(fields)));
    }
    return Value::array(std::move(values));
}
int layerIndex(double value) {
    if (!std::isfinite(value) || value == 0) return 0;
    double index = std::fmod(std::trunc(value), 32);
    return int(index < 0 ? index + 32 : index);
}
void registerLayers(ClassBinding& b) {
    b.ctor = [](const Args&, Store&) { return std::make_shared<Layers>(); };
    b.getters["mask"] = [](void* self) { return Value::of(double(as<Layers>(self)->mask)); };
    b.setters["mask"] = [](void* self, const Value& v) { as<Layers>(self)->mask = number(v); };
    // Games enable and disable layers on every mesh while they load; the Wasm back end runs three's
    // bit operations on the mask in place.
    b.fields = {{"mask", {uint32_t(offsetof(Layers, mask)), 1}}};
    b.getters["__address"] = [](void* self) { return Value::of(double(reinterpret_cast<uintptr_t>(self))); };
    for (const auto name : {"set", "enable", "toggle", "disable"}) {
        b.methods[name] = [name](void* self, const Args& a, Store&) {
            const int layer = layerIndex(number(a.at(0)));
            auto& layers = *as<Layers>(self);
            if (std::string_view(name) == "set") layers.set(layer);
            else if (std::string_view(name) == "enable") layers.enable(layer);
            else if (std::string_view(name) == "toggle") layers.toggle(layer);
            else layers.disable(layer);
            return Value::undefined();
        };
    }
    b.methods["enableAll"] = [](void* self, const Args&, Store&) { as<Layers>(self)->enableAll(); return Value::undefined(); };
    b.methods["disableAll"] = [](void* self, const Args&, Store&) { as<Layers>(self)->disableAll(); return Value::undefined(); };
    b.methods["test"] = [](void* self, const Args& a, Store& store) { return Value::of(as<Layers>(self)->test(store.ref<Layers>(a.at(0), "Layers"))); };
    b.methods["isEnabled"] = [](void* self, const Args& a, Store&) { return Value::of(as<Layers>(self)->isEnabled(layerIndex(number(a.at(0))))); };
}
void registerRaycaster(ClassBinding& b) {
    b.ctor = [](const Args& a, Store& store) {
        const Vector3 origin = !a.empty() && a[0].kind != Value::Kind::Null ? store.ref<Vector3>(a[0], "Vector3") : Vector3{};
        const Vector3 direction = a.size() > 1 && a[1].kind != Value::Kind::Null ? store.ref<Vector3>(a[1], "Vector3") : Vector3{0,0,-1};
        return std::make_shared<Raycaster>(origin, direction, optional(a, 2, 0), optional(a, 3, std::numeric_limits<double>::infinity()));
    };
    fixedMember(b, "ray", memberAliasMethod(&Raycaster::ray, "Ray"));
    fixedMember(b, "layers", memberAliasMethod(&Raycaster::layers, "Layers"));
    for (const auto name : {"near", "far"}) {
        const auto field = std::string_view(name) == "near" ? &Raycaster::near : &Raycaster::far;
        b.getters[name] = [field](void* self) { return Value::of(as<Raycaster>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) { as<Raycaster>(self)->*field = number(v); };
    }
    // Engine-internal thresholds backing the shared JS `raycaster.params.{Line,Points}.threshold`.
    b.getters["__lineThreshold"] = [](void* self) { return Value::of(as<Raycaster>(self)->lineThreshold); };
    b.setters["__lineThreshold"] = [](void* self, const Value& v) { as<Raycaster>(self)->lineThreshold = number(v); };
    b.getters["__pointsThreshold"] = [](void* self) { return Value::of(as<Raycaster>(self)->pointsThreshold); };
    b.setters["__pointsThreshold"] = [](void* self, const Value& v) { as<Raycaster>(self)->pointsThreshold = number(v); };
    b.members["camera"] = [](void* self, const Args&, Store& store) { return foundObject(store, as<Raycaster>(self)->camera); };
    b.setters["camera"] = [](void* self, const Value& v, Store& store) {
        auto& caster = *as<Raycaster>(self);
        auto* camera = v.kind == Value::Kind::Null ? nullptr : dynamic_cast<Camera*>(&objectArg(store, v));
        if (v.kind != Value::Kind::Null && !camera) throw Unsupported{"camera is not a Camera"};
        caster.camera = camera; caster.cameraOwner = camera ? camera->weak_from_this().lock() : nullptr;
    };
    b.methods["set"] = [](void* self, const Args& a, Store& store) {
        as<Raycaster>(self)->set(store.ref<Vector3>(a.at(0), "Vector3"), store.ref<Vector3>(a.at(1), "Vector3")); return Value::undefined();
    };
    b.methods["setFromCamera"] = [](void* self, const Args& a, Store& store) {
        auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(1)));
        if (!camera || !as<Raycaster>(self)->setFromCamera(store.ref<Vector2>(a.at(0), "Vector2"), *camera))
            throw Unsupported{"Raycaster camera is not perspective or orthographic"};
        return Value::undefined();
    };
    b.methods["intersectObject"] = [](void* self, const Args& a, Store& store) {
        return intersections(store, as<Raycaster>(self)->intersectObject(objectArg(store, a.at(0)), boolean(a, 1, true)));
    };
    b.methods["intersectObjects"] = [](void* self, const Args& a, Store& store) {
        std::vector<Object3D*> objects;
        if (a.at(0).kind != Value::Kind::Numbers || !a.at(0).numbers.empty())
            for (const auto& v : refsOf(a.at(0))) objects.push_back(&objectArg(store, v));
        return intersections(store, as<Raycaster>(self)->intersectObjects(objects, boolean(a, 1, true)));
    };
    // The static player binds a numeric span and only exposes distance and point.
    b.methods["__tnIntersectionPoints"] = [](void* self, const Args& a, Store& store) {
        const auto hits = as<Raycaster>(self)->intersectObject(objectArg(store, a.at(0)), boolean(a, 1, true));
        std::vector<double> points;
        points.reserve(4 * hits.size());
        for (const auto& hit : hits)
            points.insert(points.end(), {hit.distance, hit.point.x, hit.point.y, hit.point.z});
        return Value::list(std::move(points));
    };
    b.methods["__tnIntersectObject"] = [](void* self, const Args& a, Store& store) {
        return flatIntersections(store, as<Raycaster>(self)->intersectObject(objectArg(store, a.at(0)), boolean(a, 1, true)));
    };
    b.methods["__tnIntersectObjects"] = [](void* self, const Args& a, Store& store) {
        std::vector<Object3D*> objects;
        if (a.at(0).kind != Value::Kind::Numbers || !a.at(0).numbers.empty())
            for (const auto& v : refsOf(a.at(0))) objects.push_back(&objectArg(store, v));
        return flatIntersections(store, as<Raycaster>(self)->intersectObjects(objects, boolean(a, 1, true)));
    };
}
void registerLOD(ClassBinding& b) {
    registerObject3D(b);
    b.ctor = [](const Args&, Store&) { return std::make_shared<LOD>(); };
    b.getters["transition"] = [](void* self) { return Value::of(as<LOD>(self)->transition); };
    b.setters["transition"] = [](void* self, const Value& v) { as<LOD>(self)->transition = flag(v); };
    b.methods["getTransitionProgress"] = [](void* self, const Args&, Store&) {
        return Value::of(as<LOD>(self)->getTransitionProgress());
    };
    b.getters["autoUpdate"] = [](void* self) { return Value::of(as<LOD>(self)->autoUpdate); };
    b.setters["autoUpdate"] = [](void* self, const Value& v) { as<LOD>(self)->autoUpdate = flag(v); };
    b.members["levels"] = [](void* self, const Args&, Store& store) {
        std::vector<Value> levels;
        for (const auto& l : as<LOD>(self)->levels) levels.push_back(Value::record({
            {"object", foundObject(store, l.object)}, {"distance", Value::of(l.distance)}, {"hysteresis", Value::of(l.hysteresis)}}));
        return Value::array(std::move(levels));
    };
    b.methods["__tnSetLevel"] = [](void* self, const Args& a, Store& store) {
        auto& levels = as<LOD>(self)->levels;
        const double index = number(a.at(0));
        if (!(index >= 0 && index < levels.size()) || index != std::floor(index))
            throw Unsupported{"invalid LOD level index"};
        auto& object = objectArg(store, a.at(1));
        levels[static_cast<size_t>(index)] = {&object, number(a.at(2)), number(a.at(3)), object.weak_from_this().lock()};
        return Value::undefined();
    };
    b.methods["addLevel"] = [](void* self, const Args& a, Store& store) {
        const auto value = [&a](size_t i) {
            return i < a.size() && a.at(i).kind != Value::Kind::Undefined ? optional(a, i, 0) : 0;
        };
        as<LOD>(self)->addLevel(objectArg(store, a.at(0)), value(1), value(2));
        return chain();
    };
    b.methods["removeLevel"] = [](void* self, const Args& a, Store&) { return Value::of(as<LOD>(self)->removeLevel(number(a.at(0)))); };
    b.methods["getCurrentLevel"] = [](void* self, const Args&, Store&) { return Value::of(double(as<LOD>(self)->getCurrentLevel())); };
    b.methods["getObjectForDistance"] = [](void* self, const Args& a, Store& store) { return foundObject(store, as<LOD>(self)->getObjectForDistance(number(a.at(0)))); };
    b.methods["update"] = [](void* self, const Args& a, Store& store) {
        auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(0)));
        if (!camera) throw Unsupported{"LOD.update needs a Camera"};
        as<LOD>(self)->update(*camera); return Value::undefined();
    };
}

void setMaterialSlots(Mesh& mesh, const Args& args, Store& store) {
    if (args.size() < 2 || !isMaterialArray(args[1])) return;
    mesh.materials = materialsArg(store, args[1]);
    mesh.materialArray = true;
}

void registerMesh(ClassBinding& b) {
    registerObject3D(b);
    // Omitted and explicit undefined arguments get fresh resources. An explicit null material stays null.
    b.ctor = [](const Args& a, Store& store) -> std::shared_ptr<void> {
        std::shared_ptr<BufferGeometry> geometry;
        std::shared_ptr<Material> material;
        if (!a.empty() && a.at(0).kind == Value::Kind::Ref) geometry = geometryArg(store, a.at(0));
        if (a.size() >= 2 && a.at(1).kind == Value::Kind::Ref) material = materialArg(store, a.at(1));
        if (a.empty() || a.at(0).kind == Value::Kind::Undefined) geometry = std::make_shared<BufferGeometry>();
        else if (!geometry) throw Unsupported{"Mesh needs a geometry"};
        if (a.size() < 2 || a.at(1).kind == Value::Kind::Undefined) material = std::make_shared<Material>(MaterialType::Basic);
        auto mesh = detail::makeShared<Mesh>(geometry, material);
        setMaterialSlots(*mesh, a, store);
        return std::static_pointer_cast<void>(mesh);
    };
    // three's getVertexPosition(index, target): the vertex with morphs (and, on a SkinnedMesh, bones) applied.
    b.methods["getVertexPosition"] = [](void* self, const Args& a, Store& store) {
        const double index = number(a.at(0));
        if (!(index >= 0 && index <= 9007199254740991.0) || index != std::floor(index))
            throw Unsupported{"getVertexPosition needs a vertex index"};
        as<Mesh>(self)->getVertexPosition(static_cast<uint64_t>(index), store.ref<Vector3>(a.at(1), "Vector3"));
        return a.at(1);
    };
    b.members["geometry"] = [](void* self, const Args&, Store& store) -> Value {
        if (as<Mesh>(self)->missingGeometry) return Value::undefined();
        return store.share("BufferGeometry", as<Mesh>(self)->geometry);
    };
    // three's Mesh.geometry is a plain property: a game swaps it (Midway's LOD and merged hulls).
    b.setters["geometry"] = [](void* self, const Value& value, Store& store) {
        as<Mesh>(self)->geometry = geometryArg(store, value);
        as<Mesh>(self)->missingGeometry = false;
    };
    // morphTargetInfluences: a plain array three sizes from the geometry's morph targets.
    b.getters["count"] = [](void* self) { return as<Mesh>(self)->missingCount ? Value::undefined() : Value::of(as<Mesh>(self)->count); };
    b.setters["count"] = [](void* self, const Value& v) { as<Mesh>(self)->count = number(v); as<Mesh>(self)->missingCount = false; };
    b.methods["updateMorphTargets"] = [](void* self, const Args&, Store&) {
        as<Mesh>(self)->updateMorphTargets();
        return Value::undefined();
    };
    b.getters["__dictionaryRevision"] = [](void* self) { return Value::of(double(as<Mesh>(self)->dictionaryRevision)); };
    b.getters["morphTargetDictionary"] = [](void* self) {
        const auto& names = as<Mesh>(self)->morphTargetDictionary;
        if (!names) return Value::undefined();
        std::vector<std::pair<std::string, Value>> fields;
        for (const auto& [name, index] : *names) fields.emplace_back(name, Value::of(double(index)));
        return Value::record(std::move(fields));
    };
    b.setters["morphTargetDictionary"] = [](void* self, const Value& v) {
        auto& names = as<Mesh>(self)->morphTargetDictionary;
        if (v.kind == Value::Kind::Undefined) names.reset();
        else {
            if (v.kind != Value::Kind::Record) throw Unsupported{"expected morph target dictionary"};
            std::map<std::string, size_t> next;
            for (const auto& [key, value] : v.fields) {
                const double index = number(value);
                if (!(index >= 0 && index <= UINT32_MAX && index == std::floor(index)))
                    throw Unsupported{"invalid morph target index"};
                next[key] = static_cast<size_t>(index);
            }
            names = std::move(next);
        }
        ++as<Mesh>(self)->dictionaryRevision;
    };
    b.getters["morphTargetInfluences"] = [](void* self) {
        const auto& mesh = *as<Mesh>(self);
        return mesh.hasInfluences || !mesh.morphTargetInfluences.empty()
            ? Value::list(mesh.morphTargetInfluences) : Value::undefined();
    };
    b.setters["morphTargetInfluences"] = [](void* self, const Value& v) {
        auto& influences = as<Mesh>(self)->morphTargetInfluences;
        if (v.kind == Value::Kind::Null || v.kind == Value::Kind::Undefined) {
            influences.clear();
            as<Mesh>(self)->hasInfluences = false;
            return;
        }
        if (v.kind == Value::Kind::Numbers) {
            as<Mesh>(self)->hasInfluences = true;
            influences = v.numbers;
            return;
        }
        if (v.kind == Value::Kind::Array) {
            influences.clear();
            as<Mesh>(self)->hasInfluences = true;
            influences.reserve(v.items.size());
            for (const auto& item : v.items) influences.push_back(number(item));
            return;
        }
        throw Unsupported{"morphTargetInfluences must be an array of numbers"};
    };
    for (int i = 0; i < 64; ++i) {
        const std::string path = "morphTargetInfluences." + std::to_string(i);
        b.getters[path] = [i](void* self) {
            const auto& influences = as<Mesh>(self)->morphTargetInfluences;
            return std::size_t(i) < influences.size() ? Value::of(influences[i]) : Value{};
        };
        b.setters[path] = [i](void* self, const Value& v) {
            auto& influences = as<Mesh>(self)->morphTargetInfluences;
            if (std::size_t(i) >= influences.size()) influences.resize(i + 1, 0.0); // a JS array grows
            influences[i] = number(v);
            as<Mesh>(self)->hasInfluences = true;
        };
    }
    b.members["material"] = [](void* self, const Args&, Store& store) -> Value {
        const Mesh& mesh = *as<Mesh>(self);
        if (mesh.missingMaterial) return Value::undefined();
        if (mesh.materialArray || !mesh.materials.empty()) {
            std::vector<Value> slots;
            for (const auto& material : mesh.materials)
                slots.push_back(material ? store.share(std::string(material->typeName()), material) : Value{});
            return Value::array(std::move(slots));
        }
        return mesh.material ? store.share(std::string(mesh.material->typeName()), mesh.material) : Value{};
    };
    // three's `mesh.material` is one material or an array of them (one per geometry group).
    b.setters["material"] = [](void* self, const Value& value, Store& store) {
        Mesh& mesh = *as<Mesh>(self);
        if (isMaterialArray(value)) {
            mesh.materials = materialsArg(store, value);
            mesh.material = nullptr;
        } else {
            mesh.materials.clear();
            mesh.material = materialArg(store, value);
        }
        mesh.materialArray = isMaterialArray(value);
        mesh.missingMaterial = false;
    };
}

// three's Bone: an Object3D a Skeleton names.
void registerBone(ClassBinding& b) {
    registerObject3D(b);
    b.ctor = [](const Args&, Store&) { return std::static_pointer_cast<void>(std::make_shared<Bone>()); };
}

// three's Skeleton(bones, boneInverses = []): the bones as an array of objects; without inverses
// they are computed from the bones' current world matrices.
void registerSkeleton(ClassBinding& b) {
    b.ctor = [](const Args& a, Store& store) -> std::shared_ptr<void> {
        std::vector<std::shared_ptr<Bone>> bones;
        if (!a.empty()) {
            if (a.at(0).kind != Value::Kind::Refs && a.at(0).kind != Value::Kind::Array &&
            !(a.at(0).kind == Value::Kind::Numbers && a.at(0).numbers.empty())) throw Unsupported{"Skeleton needs an array of bones"};
            for (const Value& ref : refsOf(a.at(0))) bones.push_back(store.shared<Bone>(ref, "Bone"));
        }
        std::vector<Matrix4> inverses;
        if (a.size() > 1 && (a.at(1).kind == Value::Kind::Refs || a.at(1).kind == Value::Kind::Array))
            for (const Value& ref : refsOf(a.at(1))) inverses.push_back(store.ref<Matrix4>(ref, "Matrix4"));
        return std::static_pointer_cast<void>(std::make_shared<Skeleton>(std::move(bones), std::move(inverses)));
    };
    b.methods["init"] = [](void* self, const Args&, Store&) { as<Skeleton>(self)->init(); return Value::undefined(); };
    b.methods["update"] = [](void* self, const Args&, Store&) { as<Skeleton>(self)->update(); return Value::undefined(); };
    b.methods["pose"] = [](void* self, const Args&, Store&) { as<Skeleton>(self)->pose(); return Value::undefined(); };
    b.methods["calculateInverses"] = [](void* self, const Args&, Store&) {
        as<Skeleton>(self)->calculateInverses();
        return Value::undefined();
    };
    b.methods["dispose"] = [](void* self, const Args&, Store&) {
        // guarded() reports the language exception after return. Stop at the failing slot.
        as<Skeleton>(self)->dispose([] { return !pendingListenerError().empty(); });
        return Value::undefined();
    };
    const auto bindTexture = [&](const char* name, std::shared_ptr<DataTexture> Skeleton::*slot) {
        b.members[name] = [slot](void* self, const Args&, Store& store) {
            const auto& texture = as<Skeleton>(self)->*slot;
            return texture ? store.share("DataTexture", texture) : Value{};
        };
        b.setters[name] = [slot](void* self, const Value& v, Store& store) {
            as<Skeleton>(self)->*slot = v.kind == Value::Kind::Null ? nullptr : store.shared<DataTexture>(v, "DataTexture");
        };
    };
    bindTexture("boneTexture", &Skeleton::boneTexture);
    bindTexture("previousBoneTexture", &Skeleton::previousBoneTexture);
    b.getters["__paletteVersion"] = [](void* self) {
        auto& skeleton = *as<Skeleton>(self);
        skeleton.revokeGpuSkinning();
        skeleton.ensureWorldPalette();
        return Value::of(double(skeleton.boneMatricesVersion()));
    };
    b.getters["boneMatrices"] = [](void* self) {
        // A read exposes a deferred renderer palette but does not perform an authored update.
        auto& skeleton = *as<Skeleton>(self);
        skeleton.revokeGpuSkinning();
        skeleton.ensureWorldPalette();
        const auto& m = skeleton.boneMatrices;
        return Value::list(std::vector<double>(m.begin(), m.end()));
    };
    b.members["bones"] = [](void* self, const Args&, Store& store) {
        const auto& skeleton = *as<Skeleton>(self);
        std::vector<Value> bones;
        for (size_t i = 0; i < skeleton.bones.size(); ++i) bones.push_back(foundObject(store, skeleton.bone(i)));
        return Value::array(std::move(bones));
    };
    b.getters["bones.length"] = [](void* self) { return Value::of(double(as<Skeleton>(self)->bones.size())); };
    // Flat column-major matrices for the scriptw facade's `boneInverses` field.
    b.getters["__boneInverses"] = [](void* self) {
        const auto& skeleton = *as<Skeleton>(self);
        std::vector<double> values;
        values.reserve(skeleton.boneInverses.size() * 16);
        for (const Matrix4& matrix : skeleton.boneInverses)
            values.insert(values.end(), matrix.elements.begin(), matrix.elements.end());
        return Value::list(std::move(values));
    };
    b.methods["getBoneByName"] = [](void* self, const Args& a, Store& store) {
        if (a.empty() || a.at(0).kind != Value::Kind::String) throw Unsupported{"getBoneByName needs a name"};
        Bone* bone = as<Skeleton>(self)->getBoneByName(a.at(0).text);
        return bone ? foundObject(store, bone) : Value::undefined();
    };
    b.members["boneInverses"] = [](void* self, const Args&, Store& store) {
        const auto& inverses = as<Skeleton>(self)->boneInverses;
        std::vector<Value> out;
        out.reserve(inverses.size());
        for (const Matrix4& inv : inverses) out.push_back(store.adopt("Matrix4", std::make_shared<Matrix4>(inv)));
        return Value::array(std::move(out));
    };
    b.setters["boneInverses"] = [](void* self, const Value& v, Store& store) {
        if (v.kind != Value::Kind::Refs && v.kind != Value::Kind::Array &&
            !(v.kind == Value::Kind::Numbers && v.numbers.empty()))
            throw Unsupported{"Skeleton.boneInverses must be an array of Matrix4"};
        std::vector<Matrix4> inverses;
        for (const Value& ref : refsOf(v)) inverses.push_back(store.ref<Matrix4>(ref, "Matrix4"));
        as<Skeleton>(self)->boneInverses = std::move(inverses);
    };
}

template <typename T>
void registerObjectBounds(ClassBinding& b) {
    b.methods["computeBoundingBox"] = [](void* self, const Args&, Store&) {
        as<T>(self)->computeBoundingBox(); return Value::undefined();
    };
    b.members["boundingBox"] = [](void* self, const Args&, Store& store) {
        return store.share("Box3", as<T>(self)->boundingBox);
    };
    b.setters["boundingBox"] = [](void* self, const Value& value, Store& store) {
        as<T>(self)->boundingBox = value.kind == Value::Kind::Null ? nullptr : store.shared<Box3>(value, "Box3");
    };
}

// three's SkinnedMesh(geometry, material): bind(skeleton, bindMatrix?), pose(). bindMode stays
// "attached": three types it as BindMode, which the catalog does not publish yet.
void registerSkinnedMesh(ClassBinding& b) {
    registerMesh(b);
    registerObjectBounds<SkinnedMesh>(b);
    b.ctor = [](const Args& a, Store& store) -> std::shared_ptr<void> {
        std::shared_ptr<BufferGeometry> geometry;
        std::shared_ptr<Material> material;
        if (!a.empty() && a.at(0).kind == Value::Kind::Ref) geometry = geometryArg(store, a.at(0));
        if (a.size() >= 2 && a.at(1).kind == Value::Kind::Ref) material = materialArg(store, a.at(1));
        auto mesh = std::make_shared<SkinnedMesh>(geometry, material);
        setMaterialSlots(*mesh, a, store);
        return std::static_pointer_cast<void>(mesh);
    };
    b.methods["bind"] = [](void* self, const Args& a, Store& store) {
        if (a.empty() || a.at(0).kind != Value::Kind::Ref) throw Unsupported{"bind needs a Skeleton"};
        std::shared_ptr<Skeleton> skeleton = store.shared<Skeleton>(a.at(0), "Skeleton");
        if (a.size() > 1 && a.at(1).kind == Value::Kind::Ref) {
            const Matrix4& matrix = store.ref<Matrix4>(a.at(1), "Matrix4");
            as<SkinnedMesh>(self)->bind(std::move(skeleton), &matrix);
        } else {
            as<SkinnedMesh>(self)->bind(std::move(skeleton));
        }
        return Value{};
    };
    b.methods["pose"] = [](void* self, const Args&, Store&) { as<SkinnedMesh>(self)->pose(); return Value{}; };
    b.members["skeleton"] = [](void* self, const Args&, Store& store) -> Value {
        const std::shared_ptr<Skeleton>& skeleton = as<SkinnedMesh>(self)->skeleton;
        return skeleton ? store.share("Skeleton", skeleton) : Value{};
    };
    // three's `skeleton` and bind matrices are plain properties: core's projection stand-in is a fresh SkinnedMesh
    // handed the game's skeleton by assignment, and a dropped write draws the rig unskinned.
    b.setters["skeleton"] = [](void* self, const Value& value, Store& store) {
        as<SkinnedMesh>(self)->revokeGpuSkinning();
        if (value.kind != Value::Kind::Ref && value.kind != Value::Kind::Null && value.kind != Value::Kind::Undefined)
            throw Unsupported{"SkinnedMesh.skeleton must be a Skeleton or null"};
        as<SkinnedMesh>(self)->skeleton = value.kind == Value::Kind::Ref ? store.shared<Skeleton>(value, "Skeleton") : nullptr;
    };
    b.setters["bindMatrix"] = [](void* self, const Value& value, Store& store) {
        as<SkinnedMesh>(self)->revokeGpuSkinning();
        as<SkinnedMesh>(self)->bindMatrix.copy(store.ref<Matrix4>(value, "Matrix4"));
    };
    b.setters["bindMatrixInverse"] = [](void* self, const Value& value, Store& store) {
        as<SkinnedMesh>(self)->revokeGpuSkinning();
        as<SkinnedMesh>(self)->bindMatrixInverse.copy(store.ref<Matrix4>(value, "Matrix4"));
    };
    b.getters["bindMode"] = [](void* self) { return Value{Value::Kind::String, 0, as<SkinnedMesh>(self)->attached ? "attached" : "detached"}; };
    b.setters["bindMode"] = [](void* self, const Value& value) {
        as<SkinnedMesh>(self)->revokeGpuSkinning();
        if (value.kind != Value::Kind::String || (value.text != "attached" && value.text != "detached"))
            throw Unsupported{"SkinnedMesh.bindMode must be attached or detached"};
        as<SkinnedMesh>(self)->attached = value.text == "attached";
    };
    fixedMember(b, "bindMatrix", [](void* self, const Args&, Store& store) {
        auto& rig = *as<SkinnedMesh>(self);
        rig.exposeGpuBind();
        return memberAlias(store, self, rig.bindMatrix, "Matrix4");
    });
    fixedMember(b, "bindMatrixInverse", [](void* self, const Args&, Store& store) {
        auto& rig = *as<SkinnedMesh>(self);
        rig.exposeGpuBind();
        return memberAlias(store, self, rig.bindMatrixInverse, "Matrix4");
    });
    nestedMatrix<SkinnedMesh>(b, "bindMatrix", &SkinnedMesh::bindMatrix);
    nestedMatrix<SkinnedMesh>(b, "bindMatrixInverse", &SkinnedMesh::bindMatrixInverse);
}

// The listeners a language set on one mixer, by event type, and the first error one of them threw
// during a dispatch, which the update that dispatched it reports.
struct MixerListeners {
    tn::engine::animation::AnimationMixer* mixer = nullptr;
    Store* store = nullptr;
    std::map<std::string, EventCallback, std::less<>> byType;
    std::string error;

    static void dispatch(const tn::engine::animation::MixerEvent& event, void* context) {
        auto& self = *static_cast<MixerListeners*>(context);
        const auto found = self.byType.find(event.type);
        if (found == self.byType.end() || !found->second) return;
        // three's events: {type, action, direction} for "finished", {type, action, loopDelta} for "loop".
        std::vector<std::pair<std::string, Value>> fields{
            {"type", Value{Value::Kind::String, 0, std::string(event.type)}},
            {"action", self.store->adoptAlias("AnimationAction", event.action, self.mixer)}};
        if (event.type == "loop") fields.emplace_back("loopDelta", Value::of(event.loopDelta));
        else fields.emplace_back("direction", Value::of(double(event.direction)));
        const EventCallback callback = found->second;  // a listener may replace itself
        std::string error;
        if (!(*callback)(Value::record(std::move(fields)), error) && self.error.empty()) self.error = error;
    }
};

/** Runs a mixer call, then reports a listener that threw during it, as three's call would throw. */
template <typename Call>
Value withListeners(void* self, Call call) {
    auto* mixer = as<tn::engine::animation::AnimationMixer>(self);
    call(*mixer);
    if (auto* listeners = static_cast<MixerListeners*>(mixer->languageListeners.get()); listeners && !listeners->error.empty())
        throw Unsupported{std::exchange(listeners->error, {})};
    return chain();
}

// three's AnimationMixer(root), the actions it owns and the clips a loader hands back. An action
// is the mixer's: its Ref is an alias that keeps the mixer alive.
void registerAnimationMixer(ClassBinding& b) {
    for (const char* type : {"finished", "loop"}) {
        b.events[type] = [type](void* self, EventCallback callback, Store& store) {
            auto* mixer = as<tn::engine::animation::AnimationMixer>(self);
            if (!mixer->languageListeners) {
                auto listeners = std::make_shared<MixerListeners>();
                listeners->mixer = mixer;
                listeners->store = &store;
                mixer->languageListeners = listeners;
            }
            auto* listeners = static_cast<MixerListeners*>(mixer->languageListeners.get());
            const bool listening = listeners->byType.contains(type);
            if (!callback) {
                if (listening) mixer->removeEventListener(type, &MixerListeners::dispatch, listeners);
                listeners->byType.erase(type);
                return;
            }
            if (!listening) mixer->addEventListener(type, &MixerListeners::dispatch, listeners);
            listeners->byType[type] = std::move(callback);
        };
    }
    // EventDispatcher's methods keep language functions, so the language adapter implements them over
    // `events`; called through the ABI they refuse rather than drop a listener.
    for (const char* name : {"addEventListener", "removeEventListener", "hasEventListener", "dispatchEvent"}) {
        b.methods[name] = [](void*, const Args&, Store&) -> Value {
            throw Unsupported{"TN_NATIVE_EVENT_LISTENER: the language adapter keeps EventDispatcher listeners"};
        };
    }
    using namespace tn::engine::animation;
    b.ctor = [](const Args& a, Store& store) -> std::shared_ptr<void> {
        if (a.empty() || a.at(0).kind != Value::Kind::Ref) throw Unsupported{"AnimationMixer needs a root object"};
        std::shared_ptr<Object3D> root = objectArg(store, a.at(0)).weak_from_this().lock();
        if (!root) throw Unsupported{"AnimationMixer root is not shared-owned"};
        return std::static_pointer_cast<void>(std::make_shared<AnimationMixer>(root));
    };
    b.methods["clipAction"] = [](void* self, const Args& a, Store& store) -> Value {
        if (a.empty() || a.at(0).kind != Value::Kind::Ref) throw Unsupported{"clipAction needs an AnimationClip"};
        AnimationAction* action = as<AnimationMixer>(self)->clipAction(store.shared<AnimationClip>(a.at(0), "AnimationClip"));
        if (!action) throw Unsupported{"clipAction: the engine refuses a track of this clip"};
        return store.adoptAlias("AnimationAction", action, self);
    };
    b.methods["setTime"] = [](void* self, const Args& a, Store&) {
        const double time = number(a.at(0));
        return withListeners(self, [time](AnimationMixer& mixer) { mixer.setTime(time); });
    };
    b.methods["update"] = [](void* self, const Args& a, Store&) {
        const double delta = number(a.at(0));
        return withListeners(self, [delta](AnimationMixer& mixer) { mixer.update(delta); });
    };
    b.methods["stopAllAction"] = [](void* self, const Args&, Store&) {
        as<AnimationMixer>(self)->stopAllAction();
        return chain();
    };
    b.methods["getRoot"] = [](void* self, const Args&, Store& store) {
        return foundObject(store, &as<AnimationMixer>(self)->getRoot());
    };
    b.methods["uncacheClip"] = [](void* self, const Args& a, Store& store) {
        as<AnimationMixer>(self)->uncacheClip(store.ref<AnimationClip>(a.at(0), "AnimationClip"));
        return Value::undefined();
    };
    b.methods["uncacheRoot"] = [](void* self, const Args& a, Store& store) {
        as<AnimationMixer>(self)->uncacheRoot(objectArg(store, a.at(0)));
        return Value::undefined();
    };
    b.methods["uncacheAction"] = [](void* self, const Args& a, Store& store) {
        const Object3D* root = a.size() > 1 && a.at(1).kind == Value::Kind::Ref ? &objectArg(store, a.at(1)) : nullptr;
        as<AnimationMixer>(self)->uncacheAction(store.ref<AnimationClip>(a.at(0), "AnimationClip"), root);
        return Value::undefined();
    };
    b.methods["existingAction"] = [](void* self, const Args& a, Store& store) -> Value {
        const Object3D* root = a.size() > 1 && a.at(1).kind == Value::Kind::Ref ? &objectArg(store, a.at(1)) : nullptr;
        AnimationAction* action = as<AnimationMixer>(self)->existingAction(store.ref<AnimationClip>(a.at(0), "AnimationClip"), root);
        return action ? store.adoptAlias("AnimationAction", action, self) : Value{};
    };
    b.getters["time"] = [](void* self) { return Value::of(as<AnimationMixer>(self)->time); };
    b.getters["timeScale"] = [](void* self) { return Value::of(as<AnimationMixer>(self)->timeScale); };
    // The ABI returns a fresh numeric snapshot; each runtime keeps one live facade over this getter.
    b.getters["stats"] = [](void* self) {
        const auto* mixer = as<AnimationMixer>(self);
        const auto count = [](std::size_t total, std::size_t inUse) {
            return Value::record({{"total", Value::of(double(total))}, {"inUse", Value::of(double(inUse))}});
        };
        return Value::record({{"actions", count(mixer->actionsTotal(), mixer->actionsInUse())},
                              {"bindings", count(mixer->bindingsTotal(), mixer->bindingsInUse())},
                              {"controlInterpolants",
                               count(mixer->controlInterpolantsTotal(), mixer->controlInterpolantsInUse())}});
    };
    b.setters["time"] = [](void* self, const Value& v) { as<AnimationMixer>(self)->time = number(v); };
    b.setters["timeScale"] = [](void* self, const Value& v) { as<AnimationMixer>(self)->timeScale = number(v); };
    // A game reads `time` every frame (Midway: 71 a frame); the Wasm back end reads it in place.
    static const AnimationMixer probe(std::make_shared<Object3D>());
    const auto timeAt = uint32_t(reinterpret_cast<const char*>(&probe.time) - reinterpret_cast<const char*>(&probe));
    // timeScale follows time (an AnimationPlayer reads it every frame, stress lab: 360 crossings a frame).
    static_assert(offsetof(AnimationMixer, timeScale) == offsetof(AnimationMixer, time) + 8);
    b.fields = {{"time", {timeAt, 1}}, {"timeScale", {timeAt + 8, 1}}};
    b.getters["__address"] = [](void* self) { return Value::of(double(reinterpret_cast<uintptr_t>(self))); };
}

/**
 * three's PropertyBinding over the engine's (engine/animation/property_binding.h), for every back end.
 * `bind()` answers the reason a path did not bind (empty when it did); the shared facade
 * (three-native/src/property-binding.ts) routes it to three's console function and returns nothing.
 * A PropertyBinding built with no arguments is the facade's helper for the static parseTrackName
 * and findNode.
 */
Value textValue(std::string text) { return Value{Value::Kind::String, 0, std::move(text)}; }

struct BoundProperty {
    std::optional<animation::PropertyBinding> binding;
};

void registerPropertyBinding(ClassBinding& b) {
    using animation::ParsedPath;
    const auto shared = [](Store& store, const Value& arg) {
        std::shared_ptr<Object3D> root = objectArg(store, arg).weak_from_this().lock();
        if (!root) throw Unsupported{"TN_NATIVE_PROPERTY_BINDING: the root is not shared-owned"};
        return root;
    };
    const auto path = [](const Value& v) {
        if (v.kind != Value::Kind::String) throw Unsupported{"TN_NATIVE_PROPERTY_BINDING: expected a track path string"};
        return v.text;
    };
    const auto node = [](Store& store, Object3D* object) -> Value {
        if (!object) return Value{};
        auto owner = object->weak_from_this().lock();
        if (!owner) throw Unsupported{"TN_NATIVE_PROPERTY_BINDING: node has no shared owner"};
        return store.share(std::string(bindingType(*object)), std::move(owner));
    };
    b.ctor = [shared, path](const Args& a, Store& store) -> std::shared_ptr<void> {
        auto bound = std::make_shared<BoundProperty>();
        if (a.empty()) return bound;
        if (a.size() != 2) throw Unsupported{"TN_NATIVE_PROPERTY_BINDING: construct with root and path"};
        const std::string track = path(a.at(1));
        ParsedPath parsed;
        std::string error;
        if (!animation::parseTrackName(track, parsed, error)) throw Unsupported{error};
        bound->binding.emplace(shared(store, a.at(0)), track);
        return bound;
    };
    const auto binding = [](void* self) -> animation::PropertyBinding& {
        auto& bound = *as<BoundProperty>(self);
        if (!bound.binding) throw Unsupported{"TN_NATIVE_PROPERTY_BINDING: this helper has no root and path"};
        return *bound.binding;
    };
    b.methods["bind"] = [binding](void* self, const Args&, Store&) {
        auto& property = binding(self);
        property.bind();
        return textValue(property.diagnostic);
    };
    b.methods["unbind"] = [binding](void* self, const Args&, Store&) {
        binding(self).unbind();
        return Value{};
    };
    b.getters["path"] = [binding](void* self) { return textValue(binding(self).path); };
    const auto target = [binding, node](void* self, const Args&, Store& store) -> Value {
        auto& property = binding(self);
        if (auto material = property.targetMaterial()) {
            std::string cls(material->typeName());  // read before the move: argument order is unspecified
            return store.share(std::move(cls), std::move(material));
        }
        return node(store, property.targetNode().get());
    };
    b.methods["targetObject"] = target;
    // Engine-internal: bind and its target in one call, `[reason, targetObject]`; games bind every
    // track of every clip while they load.
    b.methods["__bind"] = [binding, target](void* self, const Args& a, Store& store) {
        auto& property = binding(self);
        property.bind();
        return Value::array({textValue(property.diagnostic), target(self, a, store)});
    };
    b.methods["parseTrackName"] = [path](void*, const Args& a, Store&) {
        ParsedPath parsed;
        std::string error;
        if (a.size() != 1 || !animation::parseTrackName(path(a.at(0)), parsed, error))
            throw Unsupported{error.empty() ? "TN_NATIVE_PROPERTY_BINDING: expected one track path" : error};
        std::vector<std::pair<std::string, Value>> fields;
        for (const auto& [name, part] : std::vector<std::pair<const char*, std::optional<std::string>>>{
                 {"nodeName", parsed.nodeName}, {"objectName", parsed.objectName}, {"objectIndex", parsed.objectIndex},
                 {"propertyName", parsed.propertyName}, {"propertyIndex", parsed.propertyIndex}})
            fields.emplace_back(name, part ? textValue(*part) : Value::undefined());
        return Value::record(std::move(fields));
    };
    b.methods["findNode"] = [shared, path, node](void*, const Args& a, Store& store) {
        if (a.empty() || a.size() > 2) throw Unsupported{"TN_NATIVE_PROPERTY_BINDING: expected root and node name"};
        const auto root = shared(store, a.at(0));
        // An absent name (`undefined`, which a back end may pass as null or leave off) finds the root.
        const bool named = a.size() == 2 && a.at(1).kind != Value::Kind::Undefined && a.at(1).kind != Value::Kind::Null;
        const auto name = named ? std::optional<std::string>{path(a.at(1))} : std::optional<std::string>{};
        return node(store, animation::findNode(*root, name));
    };
}

void registerAnimationAction(ClassBinding& b) {
    using namespace tn::engine::animation;
    for (const char* name : {"play", "stop", "reset"}) {
        const std::string method = name;
        b.methods[method] = [method](void* self, const Args&, Store&) {
            AnimationAction* action = as<AnimationAction>(self);
            if (method == "play") action->play();
            else if (method == "stop") action->stop();
            else action->reset();
            return chain();
        };
    }
    b.methods["setEffectiveWeight"] = [](void* self, const Args& a, Store&) {
        as<AnimationAction>(self)->setEffectiveWeight(number(a.at(0)));
        return chain();
    };
    // Every other AnimationAction member three publishes, over the native action's own fields.
    using Chain1 = AnimationAction& (AnimationAction::*)(double);
    for (const auto& [name, method] : std::initializer_list<std::pair<const char*, Chain1>>{
             {"startAt", &AnimationAction::startAt}, {"fadeIn", &AnimationAction::fadeIn},
             {"fadeOut", &AnimationAction::fadeOut}, {"setEffectiveTimeScale", &AnimationAction::setEffectiveTimeScale},
             {"setDuration", &AnimationAction::setDuration}, {"halt", &AnimationAction::halt}}) {
        b.methods[name] = [method](void* self, const Args& a, Store&) {
            (as<AnimationAction>(self)->*method)(number(a.at(0)));
            return chain();
        };
    }
    b.methods["stopFading"] = [](void* self, const Args&, Store&) { as<AnimationAction>(self)->stopFading(); return chain(); };
    b.methods["stopWarping"] = [](void* self, const Args&, Store&) { as<AnimationAction>(self)->stopWarping(); return chain(); };
    b.methods["warp"] = [](void* self, const Args& a, Store&) {
        as<AnimationAction>(self)->warp(number(a.at(0)), number(a.at(1)), number(a.at(2)));
        return chain();
    };
    b.methods["isRunning"] = [](void* self, const Args&, Store&) { return Value::of(as<AnimationAction>(self)->isRunning()); };
    b.methods["isScheduled"] = [](void* self, const Args&, Store&) { return Value::of(as<AnimationAction>(self)->isScheduled()); };
    b.methods["getEffectiveWeight"] = [](void* self, const Args&, Store&) {
        return Value::of(as<AnimationAction>(self)->getEffectiveWeight());
    };
    b.methods["getEffectiveTimeScale"] = [](void* self, const Args&, Store&) {
        return Value::of(as<AnimationAction>(self)->getEffectiveTimeScale());
    };
    // three's loop constants: LoopOnce 2200, LoopRepeat 2201, LoopPingPong 2202.
    const auto loopOf = [](const Value& v) {
        const double mode = number(v);
        if (mode == 2200) return Loop::Once;
        if (mode == 2201) return Loop::Repeat;
        if (mode == 2202) return Loop::PingPong;
        throw Unsupported{"loop must be LoopOnce, LoopRepeat or LoopPingPong"};
    };
    b.methods["setLoop"] = [loopOf](void* self, const Args& a, Store&) {
        as<AnimationAction>(self)->setLoop(loopOf(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.getters["loop"] = [](void* self) {
        const Loop loop = as<AnimationAction>(self)->loop;
        return Value::of(loop == Loop::Once ? 2200.0 : loop == Loop::Repeat ? 2201.0 : 2202.0);
    };
    b.setters["loop"] = [loopOf](void* self, const Value& v) { as<AnimationAction>(self)->loop = loopOf(v); };
    for (const auto& [name, field] : std::initializer_list<std::pair<const char*, double AnimationAction::*>>{
             {"time", &AnimationAction::time}, {"timeScale", &AnimationAction::timeScale},
             {"weight", &AnimationAction::weight}, {"repetitions", &AnimationAction::repetitions}}) {
        b.getters[name] = [field](void* self) { return Value::of(as<AnimationAction>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) { as<AnimationAction>(self)->*field = number(v); };
    }
    // An AnimationPlayer reads timeScale and paused on every action every frame (stress lab: 775 crossings a
    // frame); the Wasm back end reads them in place. The block starts at `time`, so the offsets hold in the
    // 64-bit build that dumps the registry and the 32-bit Wasm one that reads it.
    {
        static_assert(offsetof(AnimationAction, timeScale) == offsetof(AnimationAction, time) + 8 &&
                          offsetof(AnimationAction, weight) == offsetof(AnimationAction, time) + 16 &&
                          offsetof(AnimationAction, paused) == offsetof(AnimationAction, time) + 32 &&
                          offsetof(AnimationAction, enabled) == offsetof(AnimationAction, time) + 33,
                      "AnimationAction's field block moved: update the Wasm back end's offsets");
        b.fields = {{"time", {0, 1}}, {"timeScale", {8, 1}}, {"weight", {16, 1}}, {"paused", {32, 0}},
                    {"enabled", {33, 0}}};
        b.getters["__address"] = [](void* self) {
            return Value::of(double(reinterpret_cast<uintptr_t>(&as<AnimationAction>(self)->time)));
        };
    }
    for (const auto& [name, field] : std::initializer_list<std::pair<const char*, bool AnimationAction::*>>{
             {"paused", &AnimationAction::paused}, {"enabled", &AnimationAction::enabled},
             {"clampWhenFinished", &AnimationAction::clampWhenFinished},
             {"zeroSlopeAtStart", &AnimationAction::zeroSlopeAtStart}, {"zeroSlopeAtEnd", &AnimationAction::zeroSlopeAtEnd}}) {
        b.getters[name] = [field](void* self) { return Value::of(as<AnimationAction>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) {
            if (v.kind != Value::Kind::Bool) throw Unsupported{"expected a boolean"};
            as<AnimationAction>(self)->*field = v.flag;
        };
    }
    for (const char* name : {"crossFadeFrom", "crossFadeTo"}) {
        const bool from = name[9] == 'F';
        b.methods[name] = [from](void* self, const Args& a, Store& store) {
            AnimationAction& other = store.ref<AnimationAction>(a.at(0), "AnimationAction");
            const bool warp = a.size() > 2 && a.at(2).kind == Value::Kind::Bool && a.at(2).flag;
            if (from) as<AnimationAction>(self)->crossFadeFrom(other, number(a.at(1)), warp);
            else as<AnimationAction>(self)->crossFadeTo(other, number(a.at(1)), warp);
            return chain();
        };
    }
    b.methods["syncWith"] = [](void* self, const Args& a, Store& store) {
        as<AnimationAction>(self)->syncWith(store.ref<AnimationAction>(a.at(0), "AnimationAction"));
        return chain();
    };
    b.methods["getClip"] = [](void* self, const Args&, Store& store) {
        return store.share("AnimationClip", std::const_pointer_cast<AnimationClip>(as<AnimationAction>(self)->clip()));
    };
    b.methods["getRoot"] = [](void* self, const Args&, Store& store) {
        return foundObject(store, &as<AnimationAction>(self)->getRoot());
    };
}

/** The registry class of a track of each value type; colour and boolean tracks are not bound. */
const char* trackClass(tn::engine::animation::TrackType type) {
    using tn::engine::animation::TrackType;
    if (type == TrackType::Quaternion) return "QuaternionKeyframeTrack";
    if (type == TrackType::Vector) return "VectorKeyframeTrack";
    if (type == TrackType::Number) return "NumberKeyframeTrack";
    throw Unsupported{"colour and boolean keyframe tracks are not bound"};
}

std::vector<double> keyNumbers(const Value& v, const char* what) {
    if (v.kind != Value::Kind::Numbers) throw Unsupported{std::string("a keyframe track's ") + what + " must be numbers"};
    return v.numbers;
}

/** three's InterpolateDiscrete 2300, InterpolateLinear 2301 and InterpolateSmooth 2302. */
tn::engine::animation::Interpolation interpolationMode(const Value& v) {
    using tn::engine::animation::Interpolation;
    const double m = number(v);
    if (m != 2300 && m != 2301 && m != 2302) throw Unsupported{"interpolation must be InterpolateDiscrete, InterpolateLinear or InterpolateSmooth"};
    return m == 2300 ? Interpolation::Discrete : m == 2302 ? Interpolation::Smooth : Interpolation::Linear;
}

/** The three constant of a mode; a quaternion track's QuaternionLinear is three's InterpolateLinear. */
double interpolationConstant(tn::engine::animation::Interpolation mode) {
    using tn::engine::animation::Interpolation;
    return mode == Interpolation::Discrete ? 2300 : mode == Interpolation::Smooth ? 2302 : 2301;
}

// three's KeyframeTrack.trim, validate and optimize, which AnimationClip runs over every track.
void trimTrack(tn::engine::animation::KeyframeTrack& track, double start, double end) {
    if (track.packed && start <= 0 && end >= track.lastTime()) return;  // nothing to cut
    track.unpack();
    const std::size_t keys = track.times.size();
    std::size_t from = 0;
    std::ptrdiff_t to = static_cast<std::ptrdiff_t>(keys) - 1;
    while (from != keys && track.times[from] < start) ++from;
    while (to != -1 && track.times[to] > end) --to;
    ++to;  // inclusive -> exclusive bound
    if (from == 0 && static_cast<std::size_t>(to) == keys) return;
    if (static_cast<std::ptrdiff_t>(from) >= to) {  // empty tracks are forbidden: keep one keyframe
        to = std::max<std::ptrdiff_t>(to, 1);
        from = static_cast<std::size_t>(to) - 1;
    }
    const std::size_t stride = track.valueSize();
    track.values = std::vector<double>(track.values.begin() + from * stride, track.values.begin() + to * stride);
    track.times = std::vector<double>(track.times.begin() + from, track.times.begin() + to);
}

bool validTrack(const tn::engine::animation::KeyframeTrack& track) {
    if (track.packed) {
        const std::vector<double> values = track.keyValues();
        return std::none_of(values.begin(), values.end(), [](double v) { return std::isnan(v); });
    }
    if (track.times.empty() || track.values.size() % track.times.size() != 0) return false;
    for (std::size_t i = 0; i < track.times.size(); ++i)
        if (std::isnan(track.times[i]) || (i > 0 && track.times[i - 1] > track.times[i])) return false;
    return std::none_of(track.values.begin(), track.values.end(), [](double v) { return std::isnan(v); });
}

void optimizeTrack(tn::engine::animation::KeyframeTrack& track) {
    // (0,0,0,0,1,1,1,0,0,0,0,0,0,0) --> (0,0,1,1,0,0)
    if (track.packed) return;  // the compressed form already stores a still track once
    std::vector<double> times = track.times, values = track.values;
    const std::size_t stride = track.valueSize(), last = times.size() - 1;
    const bool smooth = track.interpolation == tn::engine::animation::Interpolation::Smooth;
    std::size_t write = 1;
    for (std::size_t i = 1; i < last; ++i) {
        bool keep = false;
        // adjacent keyframes at the same time go, and so do keyframes equal to both neighbours
        if (times[i] != times[i + 1] && (i != 1 || times[i] != times[0])) {
            if (smooth) keep = true;
            else
                for (std::size_t j = 0; j != stride && !keep; ++j)
                    keep = values[i * stride + j] != values[(i - 1) * stride + j] ||
                           values[i * stride + j] != values[(i + 1) * stride + j];
        }
        if (!keep) continue;
        if (i != write) {
            times[write] = times[i];
            for (std::size_t j = 0; j != stride; ++j) values[write * stride + j] = values[i * stride + j];
        }
        ++write;
    }
    if (last > 0) {  // flush the last keyframe: compaction looks ahead
        times[write] = times[last];
        for (std::size_t j = 0; j != stride; ++j) values[write * stride + j] = values[last * stride + j];
        ++write;
    }
    times.resize(write);
    values.resize(write * stride);
    track.times = std::move(times);
    track.values = std::move(values);
}

// three's Quaternion-, Vector- and NumberKeyframeTrack(name, times, values, interpolation). Values
// that are not a whole number of keys of the type's size are refused; three would read past them.
void registerKeyframeTrack(ClassBinding& b, tn::engine::animation::TrackType type) {
    using namespace tn::engine::animation;
    b.ctor = [type](const Args& a, Store&) {
        if (a.size() < 3 || a.at(0).kind != Value::Kind::String) throw Unsupported{"a keyframe track needs a name, times and values"};
        const std::vector<double> times = keyNumbers(a.at(1), "times");
        const std::vector<double> values = keyNumbers(a.at(2), "values");
        const size_t size = type == TrackType::Quaternion ? 4 : type == TrackType::Number ? 1 : 0;
        if (times.empty() || values.size() % times.size() != 0 || (size != 0 && values.size() != times.size() * size))
            throw Unsupported{"a keyframe track's values must be one value per time"};
        const Interpolation mode = a.size() > 3 && a.at(3).kind != Value::Kind::Undefined ? interpolationMode(a.at(3)) : Interpolation::Linear;
        return std::static_pointer_cast<void>(std::make_shared<KeyframeTrack>(a.at(0).text, type, times, values, mode));
    };
    // three's getValueSize, getInterpolation and setInterpolation; the constructor's rule picks each type's mode.
    b.methods["getValueSize"] = [](void* self, const Args&, Store&) { return Value::of(double(as<KeyframeTrack>(self)->valueSize())); };
    b.methods["getInterpolation"] = [](void* self, const Args&, Store&) { return Value::of(interpolationConstant(as<KeyframeTrack>(self)->interpolation)); };
    b.methods["setInterpolation"] = [](void* self, const Args& a, Store&) {
        if (a.empty()) throw Unsupported{"setInterpolation needs an interpolation"};
        auto* track = as<KeyframeTrack>(self);
        const Interpolation mode = KeyframeTrack(track->name, track->type, {0}, {}, interpolationMode(a.at(0))).interpolation;
        if (mode != track->interpolation) track->unpack().interpolation = mode;
        return chain();
    };
    b.getters["name"] = [](void* self) { return Value{Value::Kind::String, 0, as<KeyframeTrack>(self)->name}; };
    b.getters["ValueTypeName"] = [type](void*) {
        return Value{Value::Kind::String, 0, type == TrackType::Quaternion ? "quaternion" : type == TrackType::Vector ? "vector" : "number"};
    };
    // three's track.name and track.values are plain fields (core renames a cloned track to its node's uuid path and
    // writes the consumed root pose into its values). `values` reads as a copy, so an edit is written back whole.
    b.setters["name"] = [](void* self, const Value& v) {
        if (v.kind != Value::Kind::String) throw Unsupported{"a keyframe track's name must be a string"};
        as<KeyframeTrack>(self)->name = v.text;
    };
    b.getters["times"] = [](void* self) { return Value::list(as<KeyframeTrack>(self)->keyTimes()); };
    b.getters["values"] = [](void* self) { return Value::list(as<KeyframeTrack>(self)->keyValues()); };
    // Engine only: what `values` would hash to, for a caller that only compares clips (core's rig cache). A
    // compressed track names its bytes here, so nobody decodes it to look. Undefined for ordinary keys.
    b.getters["__packedKey"] = [](void* self) {
        const auto* track = as<KeyframeTrack>(self);
        return track->packed ? Value{Value::Kind::String, 0, track->packed->key(track->slot)} : Value::undefined();
    };
    b.setters["values"] = [](void* self, const Value& v) {
        auto* track = as<KeyframeTrack>(self);
        std::vector<double> values = keyNumbers(v, "values");
        track->unpack();
        if (values.size() != track->values.size()) throw Unsupported{"a keyframe track's new values must keep one value per time"};
        for (double& value : values) value = double(float(value));  // stored as three stores them: float32
        track->values = std::move(values);
    };
    b.methods["clone"] = [](void* self, const Args&, Store& store) {
        const auto* track = as<KeyframeTrack>(self);
        return store.adopt(trackClass(track->type), std::make_shared<KeyframeTrack>(*track));
    };
    b.methods["trim"] = [](void* self, const Args& a, Store&) {
        if (a.size() < 2) throw Unsupported{"trim needs a start and an end time"};
        trimTrack(*as<KeyframeTrack>(self), number(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["validate"] = [](void* self, const Args&, Store&) { return Value{Value::Kind::Bool, 0, {}, validTrack(*as<KeyframeTrack>(self))}; };
    b.methods["optimize"] = [](void* self, const Args&, Store&) {
        optimizeTrack(*as<KeyframeTrack>(self));
        return chain();
    };
}

// three's AnimationClip(name, duration = -1, tracks, blendMode). The clip holds copies of the
// tracks it is handed, and `tracks` answers each held track as itself.
// ponytail: editing a track after it is in a clip does not reach the clip; three's clip shares it.
void registerAnimationClip(ClassBinding& b) {
    using namespace tn::engine::animation;
    b.ctor = [](const Args& a, Store& store) {
        const std::string name = !a.empty() && a.at(0).kind == Value::Kind::String ? a.at(0).text : "";
        const double duration = a.size() > 1 && a.at(1).kind != Value::Kind::Undefined ? number(a.at(1)) : -1;
        std::vector<KeyframeTrack> tracks;
        if (a.size() > 2 && a.at(2).kind != Value::Kind::Undefined) {
            for (const Value& ref : refsOf(a.at(2))) {
                Object* found = store.find(ref);
                if (found == nullptr || (found->cls != "QuaternionKeyframeTrack" && found->cls != "VectorKeyframeTrack" &&
                                         found->cls != "NumberKeyframeTrack"))
                    throw Unsupported{"an AnimationClip's tracks must be keyframe tracks"};
                tracks.push_back(*static_cast<KeyframeTrack*>(found->ptr.get()));
            }
        }
        const BlendMode mode = a.size() > 3 && a.at(3).kind != Value::Kind::Undefined
                                   ? BlendMode(number(a.at(3))) : BlendMode::Normal;
        return std::static_pointer_cast<void>(std::make_shared<AnimationClip>(name, duration, std::move(tracks), mode));
    };
    b.getters["name"] = [](void* self) { return Value{Value::Kind::String, 0, as<AnimationClip>(self)->name}; };
    b.getters["duration"] = [](void* self) { return Value::of(as<AnimationClip>(self)->duration); };
    b.setters["duration"] = [](void* self, const Value& v) { as<AnimationClip>(self)->duration = number(v); };
    // three's clone copies the tracks, name, duration and blend mode (the wrapper carries userData).
    b.methods["clone"] = [](void* self, const Args&, Store& store) {
        return store.adopt("AnimationClip", std::make_shared<AnimationClip>(*as<AnimationClip>(self)));
    };
    b.methods["resetDuration"] = [](void* self, const Args&, Store&) {
        as<AnimationClip>(self)->resetDuration();
        return chain();
    };
    b.methods["trim"] = [](void* self, const Args&, Store&) {
        auto* clip = as<AnimationClip>(self);
        for (auto& track : clip->tracks) trimTrack(track, 0, clip->duration);
        return chain();
    };
    b.methods["optimize"] = [](void* self, const Args&, Store&) {
        for (auto& track : as<AnimationClip>(self)->tracks) optimizeTrack(track);
        return chain();
    };
    b.methods["validate"] = [](void* self, const Args&, Store&) {
        const auto& tracks = as<AnimationClip>(self)->tracks;
        return Value{Value::Kind::Bool, 0, {}, std::all_of(tracks.begin(), tracks.end(), validTrack)};
    };
    b.getters["blendMode"] = [](void* self) { return Value::of(as<AnimationClip>(self)->blendMode.value); };
    b.setters["blendMode"] = [](void* self, const Value& v) {
        as<AnimationClip>(self)->blendMode = BlendMode(number(v));
    };
    b.members["tracks"] = [](void* self, const Args&, Store& store) {
        std::vector<Value> tracks;
        for (auto& track : as<AnimationClip>(self)->tracks) tracks.push_back(store.adoptAlias(trackClass(track.type), &track, self));
        return Value::array(std::move(tracks));
    };
    b.setters["tracks"] = [](void* self, const Value& v, Store& store) {
        std::vector<KeyframeTrack> tracks;
        if (v.kind != Value::Kind::Undefined && v.kind != Value::Kind::Null) {
            for (const Value& ref : refsOf(v)) {
                Object* found = store.find(ref);
                if (found == nullptr || (found->cls != "QuaternionKeyframeTrack" && found->cls != "VectorKeyframeTrack" &&
                                         found->cls != "NumberKeyframeTrack"))
                    throw Unsupported{"an AnimationClip's tracks must be keyframe tracks"};
                tracks.push_back(*static_cast<KeyframeTrack*>(found->ptr.get()));
            }
        }
        as<AnimationClip>(self)->tracks = std::move(tracks);
    };
    // three's clip.toJSON: KeyframeTrack.toJSON per track, the interpolation only where it is not the default.
    // ponytail: no uuid or userData; the engine clip carries neither.
    b.methods["toJSON"] = [](void* self, const Args&, Store&) {
        const auto* clip = as<AnimationClip>(self);
        std::vector<Value> tracks;
        for (const auto& track : clip->tracks) {
            std::vector<std::pair<std::string, Value>> fields{
                {"name", Value{Value::Kind::String, 0, track.name}},
                {"times", Value::array({})}, {"values", Value::array({})}};
            for (double t : track.keyTimes()) fields[1].second.items.push_back(Value::of(t));
            for (double v : track.keyValues()) fields[2].second.items.push_back(Value::of(v));
            if (const double mode = interpolationConstant(track.interpolation); mode != 2301) fields.emplace_back("interpolation", Value::of(mode));
            fields.emplace_back("type", Value{Value::Kind::String, 0,
                track.type == TrackType::Quaternion ? "quaternion" : track.type == TrackType::Vector ? "vector" : "number"});
            tracks.push_back(Value::record(std::move(fields)));
        }
        return Value::record({{"name", Value{Value::Kind::String, 0, clip->name}}, {"duration", Value::of(clip->duration)},
                              {"tracks", Value::array(std::move(tracks))},
                              {"blendMode", Value::of(clip->blendMode.value)}});
    };
}

template <typename T>
void registerInstanceSphere(ClassBinding& b) {
    b.methods["computeBoundingSphere"] = [](void* self, const Args&, Store&) {
        as<T>(self)->computeBoundingSphere();
        return Value::undefined();
    };
    b.members["boundingSphere"] = [](void* self, const Args&, Store& store) {
        return store.share("Sphere", as<T>(self)->boundingSphere);
    };
    b.setters["boundingSphere"] = [](void* self, const Value& value, Store& store) {
        as<T>(self)->boundingSphere = value.kind == Value::Kind::Null ? nullptr : store.shared<Sphere>(value, "Sphere");
    };
}

// three's InstancedMesh(geometry, material, count): every matrix the identity, no colour attribute
// until setColorAt; the arrays are float32 and reach the GPU on `needsUpdate`.
void registerInstancedMesh(ClassBinding& b) {
    registerMesh(b);
    b.methods["dispose"] = [](void* self, const Args&, Store&) {
        as<InstancedMesh>(self)->dispose([] { return !pendingListenerError().empty(); });
        return Value::undefined();
    };
    registerObjectBounds<InstancedMesh>(b);
    registerInstanceSphere<InstancedMesh>(b);
    // PRD-898 J3: core's attachInstancedLod in one call a frame. `__tnInstancedLodAttach(children,
    // partitionOf, distances, local, chainErrors, budget, hysteresis)` hands the engine the partitions core
    // minted (partition * levels + level), the authored switch distances (first 0) or, with `distances`
    // empty, the baked chain's errors; `__tnInstancedLodUpdate(camera, viewportHeight, bias)` then sorts every
    // instance into its partition (lod::selectInstancedLods) and answers the triangles the partitions draw.
    b.methods["__tnInstancedLodAttach"] = [](void* self, const Args& a, Store& store) {
        InstancedMesh& mesh = *as<InstancedMesh>(self);
        lod::InstancedLodState state;
        for (const Value& child : refsOf(a.at(0))) state.children.push_back(store.shared<InstancedMesh>(child, "InstancedMesh"));
        for (const double partition : numbersOf(a.at(1))) state.partitionOf.push_back(static_cast<uint32_t>(partition));
        state.distances = numbersOf(a.at(2));
        const std::vector<double> local = numbersOf(a.at(3));
        if (local.size() != 4) throw Unsupported{"__tnInstancedLodAttach needs the local sphere as [x, y, z, radius]"};
        state.local.center.set(local[0], local[1], local[2]);
        state.local.radius = local[3];
        if (a.at(4).kind != Value::Kind::Null) state.chainErrors = numbersOf(a.at(4));
        state.budget = number(a.at(5));
        state.hysteresis = number(a.at(6));
        state.levelCount = state.chainErrors ? state.chainErrors->size() : state.distances.size();
        if (state.levelCount == 0 || state.children.size() % state.levelCount != 0)
            throw Unsupported{"__tnInstancedLodAttach needs one child per partition and level"};
        if (state.partitionOf.size() < mesh.count) throw Unsupported{"__tnInstancedLodAttach needs a partition per instance"};
        for (const uint32_t partition : state.partitionOf)
            if ((partition + 1) * state.levelCount > state.children.size())
                throw Unsupported{"__tnInstancedLodAttach partition outside the children"};
        state.states.assign(state.partitionOf.size(), 0);
        lod::InstancedLodState& existing = instancedLodOf(mesh);
        for (const auto& oldChild : existing.children) {
            if (oldChild) oldChild->lodShadowSuppressed = false;
        }
        mesh.lodShadowRungs.clear();
        mesh.lodShadowErrors.clear();
        mesh.lodShadowMaxScale = 0.0;
        if (!state.children.empty() && state.children[0] && state.children[0]->geometry) {
            mesh.lodShadowGeometry = state.children[0]->geometry;
            if (state.chainErrors.has_value() && state.levelCount > 1 &&
                state.children.size() >= state.levelCount) {
                mesh.lodShadowRungs.reserve(state.levelCount - 1);
                mesh.lodShadowErrors.reserve(state.levelCount - 1);
                for (std::size_t l = 1; l < state.levelCount; ++l) {
                    mesh.lodShadowRungs.push_back(state.children[l]->geometry);
                    mesh.lodShadowErrors.push_back((*state.chainErrors)[l]);
                }
            }
            for (const auto& child : state.children) {
                if (child) child->lodShadowSuppressed = true;
            }
        } else {
            mesh.lodShadowGeometry.reset();
        }
        existing = std::move(state);
        return Value::undefined();
    };
    b.methods["__tnInstancedLodUpdate"] = [](void* self, const Args& a, Store& store) {
        InstancedMesh& mesh = *as<InstancedMesh>(self);
        auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(0)));
        if (camera == nullptr) throw Unsupported{"__tnInstancedLodUpdate needs a camera"};
        lod::InstancedLodState& state = instancedLodOf(mesh);
        if (state.children.empty()) throw Unsupported{"__tnInstancedLodUpdate before __tnInstancedLodAttach"};
        if (state.partitionOf.size() < mesh.count) throw Unsupported{"__tnInstancedLodUpdate: more instances than partitions"};
        double triangles = 0;
        if (!lod::selectInstancedLods(mesh, state, *camera, number(a.at(1)), number(a.at(2)), triangles))
            throw Unsupported{"TN_LOD selection refused for an instanced batch"};
        return Value::of(triangles);
    };
    // PRD-1048 phase 3: SpriteBatch3D's fill in one call. `__tnFillSprites(records, count, columns, rows,
    // sorted, camera, light, cell, lightAttribute)` builds camera-facing matrices, atlas cells and
    // lighting in the engine's buffers, sorts far to near when asked, and queues the prefix upload of
    // each attribute. Records and camera/light keep their typed-array bytes rather than widening to
    // doubles; the kernel walks them in place and reuses its thread-local scratch after the first call.
    b.methods["__tnFillSprites"] = [](void* self, const Args& a, Store& store) {
        InstancedMesh& mesh = *as<InstancedMesh>(self);
        if (a.size() != 9) throw Unsupported{"__tnFillSprites needs nine arguments"};
        const Value& packed = a.at(0);
        const double countNumber = number(a.at(1));
        const double columns = number(a.at(2));
        const double rows = number(a.at(3));
        if (!(countNumber >= 0 && countNumber <= 4294967295.0) || countNumber != std::floor(countNumber))
            throw Unsupported{"__tnFillSprites count must be a non-negative whole number"};
        if (!(columns >= 1 && columns == std::floor(columns)) || !(rows >= 1 && rows == std::floor(rows)))
            throw Unsupported{"__tnFillSprites columns and rows must be positive whole numbers"};
        const std::size_t count = static_cast<std::size_t>(countNumber);
        const bool sorted = flag(a.at(4));
        const auto readDoubles = [](const Value& value, double* out, std::size_t expected) {
            if (!value.bytes.empty()) {
                if (value.text == "Float64Array") {
                    if (value.bytes.size() != expected * sizeof(double)) return false;
                    std::memcpy(out, value.bytes.data(), expected * sizeof(double));
                    return true;
                }
                if (value.text == "Float32Array") {
                    if (value.bytes.size() != expected * sizeof(float)) return false;
                    for (std::size_t i = 0; i < expected; ++i) {
                        float lane;
                        std::memcpy(&lane, static_cast<const char*>(value.bytes.data()) + i * sizeof(float),
                                    sizeof(float));
                        out[i] = lane;
                    }
                    return true;
                }
                return false;
            }
            if (value.kind == Value::Kind::Numbers && value.numbers.size() == expected) {
                std::copy(value.numbers.begin(), value.numbers.end(), out);
                return true;
            }
            if (value.kind == Value::Kind::Array && value.items.size() == expected) {
                for (std::size_t i = 0; i < expected; ++i) {
                    if (value.items[i].kind != Value::Kind::Number) return false;
                    out[i] = value.items[i].number;
                }
                return true;
            }
            return false;
        };
        std::array<double, 12> camera{};
        if (!readDoubles(a.at(5), camera.data(), camera.size()))
            throw Unsupported{"__tnFillSprites camera needs right, up, back and eye as twelve numbers"};
        std::array<double, 2> light{};
        std::size_t lightSize = 0;
        if (a.at(6).kind != Value::Kind::Null && a.at(6).kind != Value::Kind::Undefined) {
            if (!readDoubles(a.at(6), light.data(), light.size()))
                throw Unsupported{"__tnFillSprites light needs two numbers or null"};
            lightSize = light.size();
        }
        std::shared_ptr<BufferAttribute> cell = sharedAttributeArg(store, a.at(7));
        if (!cell || !cell->store || cell->store->scalar() != Scalar::F32 || cell->itemSize != 4)
            throw Unsupported{"__tnFillSprites cell attribute must be Float32 with itemSize 4"};
        std::shared_ptr<BufferAttribute> lightsAttribute;
        if (a.at(8).kind != Value::Kind::Null && a.at(8).kind != Value::Kind::Undefined) {
            lightsAttribute = sharedAttributeArg(store, a.at(8));
            if (!lightsAttribute || !lightsAttribute->store || lightsAttribute->store->scalar() != Scalar::F32 ||
                lightsAttribute->itemSize != 3)
                throw Unsupported{"__tnFillSprites light attribute must be Float32 with itemSize 3"};
            if (lightSize != 2) throw Unsupported{"__tnFillSprites light vector is required with a light attribute"};
        }
        const std::shared_ptr<BufferAttribute>& matrices = mesh.instanceMatrix;
        if (!matrices || !matrices->store || matrices->store->scalar() != Scalar::F32 || matrices->itemSize != 16)
            throw Unsupported{"__tnFillSprites needs an InstancedMesh with Float32 instanceMatrix"};
        if (count > matrices->count() || count > cell->count() ||
            (lightsAttribute && count > lightsAttribute->count()))
            throw Unsupported{"__tnFillSprites count is outside the instance buffers"};
        static thread_local std::vector<float> recordScratch;
        std::span<const float> records;
        if (!packed.bytes.empty()) {
            if (packed.text != "Float32Array" || packed.bytes.size() % sizeof(float) != 0)
                throw Unsupported{"__tnFillSprites records must be a Float32Array"};
            const std::size_t elements = packed.bytes.size() / sizeof(float);
            if (elements < count * 9) throw Unsupported{"__tnFillSprites records are shorter than count sprites"};
            const void* data = packed.bytes.data();
            if (reinterpret_cast<std::uintptr_t>(data) % alignof(float) == 0) {
                records = std::span<const float>(static_cast<const float*>(data), elements);
            } else {
                recordScratch.resize(elements);
                std::memcpy(recordScratch.data(), data, packed.bytes.size());
                records = recordScratch;
            }
        } else {
            if (packed.kind != Value::Kind::Numbers || packed.number != 0 || packed.numbers.size() % 9 != 0 ||
                packed.numbers.size() < count * 9)
                throw Unsupported{"__tnFillSprites records must be a Float32Array"};
            recordScratch.resize(packed.numbers.size());
            for (std::size_t i = 0; i < packed.numbers.size(); ++i)
                recordScratch[i] = static_cast<float>(packed.numbers[i]);
            records = recordScratch;
        }
        std::span<float> matrixSpan;
        std::span<float> cellSpan;
        std::span<float> lightSpan;
        if (count > 0) {
            matrixSpan = {reinterpret_cast<float*>(matrices->store->writableBytesNoDirty()), count * 16};
            cellSpan = {reinterpret_cast<float*>(cell->store->writableBytesNoDirty()), count * 4};
            if (lightsAttribute)
                lightSpan = {reinterpret_cast<float*>(lightsAttribute->store->writableBytesNoDirty()), count * 3};
        }
        static thread_local SpriteBatchScratch scratch;
        const std::size_t drawn =
            fillSprites(records, count, columns, rows, sorted, std::span<const double>(camera.data(), camera.size()),
                        std::span<const double>(light.data(), lightSize), matrixSpan, cellSpan, lightSpan, scratch);
        const auto publish = [&](const std::shared_ptr<BufferAttribute>& attribute, std::uint64_t width) {
            attribute->store->clearUpdateRanges();
            if (drawn > 0) {
                attribute->store->markWritten(0, drawn * width * sizeof(float));
                attribute->store->mergeUpdateRange(0, drawn * width);
                attribute->setNeedsUpdate();
            }
        };
        publish(matrices, 16);
        publish(cell, 4);
        if (lightsAttribute) publish(lightsAttribute, 3);
        mesh.count = static_cast<uint32_t>(drawn);
        mesh.setVisible(drawn > 0);
        return Value::undefined();
    };
    b.methodsTakeBytes.insert("__tnFillSprites");
    b.ctor = [](const Args& a, Store& store) -> std::shared_ptr<void> {
        std::shared_ptr<BufferGeometry> geometry;
        std::shared_ptr<Material> material;
        if (!a.empty() && a.at(0).kind == Value::Kind::Ref) geometry = geometryArg(store, a.at(0));
        if (a.size() >= 2 && a.at(1).kind == Value::Kind::Ref) material = materialArg(store, a.at(1));
        const double count = a.size() >= 3 ? number(a.at(2)) : 0;
        if (!(count >= 0 && count <= 16777216.0) || count != std::floor(count))
            throw Unsupported{"InstancedMesh count must be a whole number of instances"};
        auto mesh = std::make_shared<InstancedMesh>(geometry, material, static_cast<uint32_t>(count));
        setMaterialSlots(*mesh, a, store);
        return std::static_pointer_cast<void>(mesh);
    };
    b.getters["count"] = [](void* self) { return Value::of(double(as<InstancedMesh>(self)->count)); };
    b.setters["count"] = [](void* self, const Value& v) {
        const double count = number(v);
        if (!(count >= 0 && count <= 4294967295.0) || count != std::floor(count))
            throw Unsupported{"InstancedMesh count must be a whole number of instances"};
        as<InstancedMesh>(self)->count = static_cast<uint32_t>(count);
    };
    b.members["instanceMatrix"] = [](void* self, const Args&, Store& store) -> Value {
        return store.share("InstancedBufferAttribute", as<InstancedMesh>(self)->instanceMatrix);
    };
    // three's instanceMatrix is a plain property too: core's projection hands a stand-in the source's buffer, so the
    // game's later setMatrixAt writes reach what draws.
    b.setters["instanceMatrix"] = [](void* self, const Value& v, Store& store) {
        std::shared_ptr<BufferAttribute> matrices = sharedAttributeArg(store, v);
        if (matrices->itemSize != 16) throw Unsupported{"instanceMatrix needs 16 components per instance"};
        as<InstancedMesh>(self)->instanceMatrix = std::move(matrices);
    };
    b.members["instanceColor"] = [](void* self, const Args&, Store& store) -> Value {
        const auto& colors = as<InstancedMesh>(self)->instanceColor;
        return colors ? store.share("InstancedBufferAttribute", colors) : Value{};
    };
    // three's instanceColor is a plain property: a game assigns its own InstancedBufferAttribute
    // (three components per instance), or null to drop the colours.
    b.setters["instanceColor"] = [](void* self, const Value& v, Store& store) {
        auto& mesh = *as<InstancedMesh>(self);
        if (v.kind == Value::Kind::Undefined || v.kind == Value::Kind::Null) {
            mesh.instanceColor = nullptr;
            return;
        }
        std::shared_ptr<BufferAttribute> colors = sharedAttributeArg(store, v);
        if (colors->itemSize != 3) throw Unsupported{"instanceColor needs 3 components per instance"};
        mesh.instanceColor = std::move(colors);
    };
    const auto index = [](const Value& v, const InstancedMesh& mesh) {
        const double i = number(v);
        if (!(i >= 0 && i < double(mesh.instanceMatrix->count())) || i != std::floor(i))
            throw Unsupported{"instance index outside the instance arrays"};
        return static_cast<uint32_t>(i);
    };
    b.methods["setMatrixAt"] = [index](void* self, const Args& a, Store& store) {
        InstancedMesh& mesh = *as<InstancedMesh>(self);
        mesh.setMatrixAt(index(a.at(0), mesh), store.ref<Matrix4>(a.at(1), "Matrix4"));
        return chain();
    };
    b.methods["getMatrixAt"] = [index](void* self, const Args& a, Store& store) {
        const InstancedMesh& mesh = *as<InstancedMesh>(self);
        mesh.getMatrixAt(index(a.at(0), mesh), store.ref<Matrix4>(a.at(1), "Matrix4"));
        return a.at(1);
    };
    b.methods["setColorAt"] = [index](void* self, const Args& a, Store& store) {
        InstancedMesh& mesh = *as<InstancedMesh>(self);
        mesh.setColorAt(index(a.at(0), mesh), store.ref<Color>(a.at(1), "Color"));
        return chain();
    };
    b.methods["getColorAt"] = [index](void* self, const Args& a, Store& store) {
        const InstancedMesh& mesh = *as<InstancedMesh>(self);
        mesh.getColorAt(index(a.at(0), mesh), store.ref<Color>(a.at(1), "Color"));
        return a.at(1);
    };
}

// three's BatchedMesh(maxInstanceCount, maxVertexCount, maxIndexCount = maxVertexCount * 2, material):
// the members core's projection uses, with three's refusals by three's messages.
void registerBatchedMesh(ClassBinding& b) {
    registerMesh(b);
    b.methods["dispose"] = [](void* self, const Args&, Store&) {
        if (!as<BatchedMesh>(self)->dispose([] { return !pendingListenerError().empty(); }))
            throw Unsupported{"TN_TYPE_ERROR: cannot dispose null BatchedMesh buffers"};
        return Value::undefined();
    };
    registerObjectBounds<BatchedMesh>(b);
    registerInstanceSphere<BatchedMesh>(b);
    b.ctor = [](const Args& a, Store& store) -> std::shared_ptr<void> {
        const auto count = [&](std::size_t i, double fallback) {
            const double value = i < a.size() && a.at(i).kind == Value::Kind::Number ? a.at(i).number : fallback;
            if (!(value >= 0 && value <= 4294967295.0) || value != std::floor(value))
                throw Unsupported{"BatchedMesh sizes must be whole numbers"};
            return static_cast<uint32_t>(value);
        };
        const std::optional<uint32_t> instances = a.empty() || a.at(0).kind == Value::Kind::Undefined
            ? std::nullopt : std::optional<uint32_t>{count(0, 0)};
        const uint32_t vertices = count(1, 0), indices = count(2, double(vertices) * 2);
        std::shared_ptr<Material> material;
        if (a.size() >= 4 && a.at(3).kind == Value::Kind::Ref) material = materialArg(store, a.at(3));
        if (a.size() < 4 || a.at(3).kind == Value::Kind::Undefined) material = std::make_shared<Material>(MaterialType::Basic);
        return std::static_pointer_cast<void>(detail::makeShared<BatchedMesh>(instances, vertices, indices, material));
    };
    const auto id = [](const Value& v) {
        const double i = number(v);
        if (!(i >= 0 && i <= 4294967295.0) || i != std::floor(i)) throw Unsupported{"BatchedMesh ids are whole numbers"};
        return static_cast<uint32_t>(i);
    };
    b.methods["addGeometry"] = [](void* self, const Args& a, Store& store) {
        const auto reserved = [&](std::size_t i) {
            if (i >= a.size() || a.at(i).kind != Value::Kind::Number) return int64_t{-1};
            const double size = a.at(i).number;
            if (!(size >= -1 && size <= 4294967295.0) || size != std::floor(size))
                throw Unsupported{"BatchedMesh reservations must be whole numbers"};
            return static_cast<int64_t>(size);
        };
        const auto geometry = geometryArg(store, a.at(0));
        return Value::of(double(as<BatchedMesh>(self)->addGeometry(*geometry, reserved(1), reserved(2))));
    };
    b.methods["deleteGeometry"] = [id](void* self, const Args& a, Store&) {
        as<BatchedMesh>(self)->deleteGeometry(id(a.at(0)));
        return chain();
    };
    b.methods["optimize"] = [](void* self, const Args&, Store&) {
        as<BatchedMesh>(self)->optimize();
        return chain();
    };
    b.methods["getGeometryIdAt"] = [id](void* self, const Args& a, Store&) {
        return Value::of(double(as<BatchedMesh>(self)->getGeometryIdAt(id(a.at(0)))));
    };
    b.methods["addInstance"] = [id](void* self, const Args& a, Store&) {
        return Value::of(double(as<BatchedMesh>(self)->addInstance(id(a.at(0)))));
    };
    b.methods["deleteInstance"] = [id](void* self, const Args& a, Store&) {
        as<BatchedMesh>(self)->deleteInstance(id(a.at(0)));
        return chain();
    };
    b.methods["setMatrixAt"] = [id](void* self, const Args& a, Store& store) {
        as<BatchedMesh>(self)->setMatrixAt(id(a.at(0)), store.ref<Matrix4>(a.at(1), "Matrix4"));
        return chain();
    };
    b.methods["getMatrixAt"] = [id](void* self, const Args& a, Store& store) {
        as<BatchedMesh>(self)->getMatrixAt(id(a.at(0)), store.ref<Matrix4>(a.at(1), "Matrix4"));
        return a.at(1);
    };
    b.methods["setColorAt"] = [id](void* self, const Args& a, Store& store) {
        as<BatchedMesh>(self)->setColorAt(id(a.at(0)), store.ref<Color>(a.at(1), "Color"));
        return chain();
    };
    b.methods["getColorAt"] = [id](void* self, const Args& a, Store& store) {
        as<BatchedMesh>(self)->getColorAt(id(a.at(0)), store.ref<Color>(a.at(1), "Color"));
        return a.at(1);
    };
    b.methods["setVisibleAt"] = [id](void* self, const Args& a, Store&) {
        as<BatchedMesh>(self)->setVisibleAt(id(a.at(0)), flag(a.at(1)));
        return chain();
    };
    b.methods["getVisibleAt"] = [id](void* self, const Args& a, Store&) {
        return Value::of(as<BatchedMesh>(self)->getVisibleAt(id(a.at(0))));
    };
    b.getters["instanceCount"] = [](void* self) { return Value::of(double(as<BatchedMesh>(self)->instanceCount())); };
    b.getters["maxInstanceCount"] = [](void* self) {
        const auto count = as<BatchedMesh>(self)->maxInstanceCount;
        return count ? Value::of(double(*count)) : Value::undefined();
    };
    for (const auto& [name, field] : {std::pair{"perObjectFrustumCulled", &BatchedMesh::perObjectFrustumCulled},
                                      std::pair{"sortObjects", &BatchedMesh::sortObjects}}) {
        b.getters[name] = [field](void* self) { return Value::of(as<BatchedMesh>(self)->*field); };
        b.setters[name] = [field](void* self, const Value& v) { as<BatchedMesh>(self)->*field = flag(v); };
    }
}

}  // namespace

void registerEventBindings(ClassBinding& binding, EventDispatcher* (*dispatcher)(void*),
                           std::initializer_list<const char*> types) {
    registerEvents(binding, dispatcher, types);
}

std::string& pendingListenerError() {
    thread_local std::string error;
    return error;
}

/**
 * An Object3D argument of any scene class. `Store::ref` matches one class name, and a Mesh is a
 * valid child of a Group, so the argument is matched against the classes the scene graph owns.
 */
Object3D& objectArg(Store& store, const Value& arg) {
    Object* found = store.find(arg);
    if (found == nullptr) throw Unsupported{"argument is not an Object3D"};
    if (!isObject3DClass(found->cls)) throw Unsupported{"argument is not an Object3D, it is a " + found->cls};
    return *static_cast<Object3D*>(found->ptr.get());
}

void registerObject3DBindings(ClassBinding& b) {
    registerObject3D(b);
}

Value clippingPlaneRefs(Store& store, const std::vector<std::shared_ptr<Plane>>& input) {
    Args planes;
    for (const auto& plane : input) {
        auto ref = store.share("Plane", plane);
        // A Frustum and planes[0] have one address. share may return the live
        // Frustum handle. Only alias a verified owner with the same control block.
        const auto* held = store.find(ref);
        if (!held || held->ptr.get() != plane.get() || held->ptr.owner_before(plane) || plane.owner_before(held->ptr))
            throw Unsupported{"clippingPlanes: lost plane owner"};
        if (held->cls != "Plane") {
            const auto owner = held->ptr;
            ref = store.adoptAlias("Plane", plane.get(), owner.get());
        }
        planes.push_back(std::move(ref));
    }
    return Value::array(std::move(planes));
}

std::vector<std::shared_ptr<Plane>> clippingPlaneList(const Value& value, Store& store) {
    std::vector<std::shared_ptr<Plane>> planes;
    for (const auto& ref : refsOf(value)) planes.push_back(store.shared<Plane>(ref, "Plane"));
    return planes;
}

void registerSceneBindings(Registry& classes) {
    // Standalone dispatchers have no engine-originated events. The adapters retain JS callbacks.
    classes["EventDispatcher"].ctor = [](const Args&, Store&) { return std::make_shared<EventDispatcher>(); };
    for (const auto* name : {"project", "unproject"}) {
        classes["Vector3"].methods[name] = [name](void* self, const Args& a, Store& store) {
            const auto* camera = dynamic_cast<Camera*>(&objectArg(store, a.at(0)));
            if (!camera) throw Unsupported{"Vector3 projection needs a Camera"};
            if (std::string_view(name) == "project") as<Vector3>(self)->project(*camera);
            else as<Vector3>(self)->unproject(*camera);
            return chain();
        };
    }
    for (const auto* name : {"setFromObject", "expandByObject"}) {
        classes["Box3"].methods[name] = [name](void* self, const Args& a, Store& store) {
            auto& object = objectArg(store, a.at(0));
            const bool precise = boolean(a, 1, false);
            if (std::string_view(name) == "setFromObject") as<Box3>(self)->setFromObject(object, precise);
            else as<Box3>(self)->expandByObject(object, precise);
            return chain();
        };
    }
    registerObject3D(classes["Object3D"]);
    registerCamera(classes["Camera"]);
    registerPerspectiveCamera(classes["PerspectiveCamera"]);
    registerOrthographicCamera(classes["OrthographicCamera"]);
    registerScene(classes["Scene"]);
    registerFog(classes["Fog"], false);
    registerFog(classes["FogExp2"], true);
    registerGroup(classes["Group"]);
    {
        auto& bundle = classes["BundleGroup"];
        registerObject3D(bundle);
        bundle.ctor = [](const Args&, Store&) {
            return std::static_pointer_cast<void>(std::make_shared<BundleGroup>());
        };
        bundle.getters["version"] = [](void* self) { return Value::of(as<BundleGroup>(self)->version); };
        bundle.setters["version"] = [](void* self, const Value& v) { as<BundleGroup>(self)->version = number(v); };
        bundle.setters["needsUpdate"] = [](void* self, const Value& v) {
            as<BundleGroup>(self)->needsUpdate(v.kind == Value::Kind::Bool && v.flag);
        };
    }
    {
        auto& group = classes["ClippingGroup"];
        registerObject3D(group);
        group.ctor = [](const Args&, Store&) { return std::make_shared<ClippingGroup>(); };
        group.getters["isClippingGroup"] = [](void* self) {
            return Value::of(dynamic_cast<ClippingGroup*>(as<Object3D>(self)) != nullptr);
        };
        for (const auto& [name, field] : std::initializer_list<std::pair<const char*, bool ClippingGroup::*>>{
                 {"enabled", &ClippingGroup::enabled}, {"clipIntersection", &ClippingGroup::clipIntersection},
                 {"clipShadows", &ClippingGroup::clipShadows}}) {
            group.getters[name] = [field](void* self) { return Value::of(as<ClippingGroup>(self)->*field); };
            group.setters[name] = [field](void* self, const Value& v) { as<ClippingGroup>(self)->*field = flag(v); };
        }
        group.members["clippingPlanes"] = [](void* self, const Args&, Store& store) {
            return clippingPlaneRefs(store, as<ClippingGroup>(self)->clippingPlanes);
        };
        group.setters["clippingPlanes"] = [](void* self, const Value& value, Store& store) {
            as<ClippingGroup>(self)->clippingPlanes = clippingPlaneList(value, store);
        };
    }
    registerLayers(classes["Layers"]);
    registerRaycaster(classes["Raycaster"]);
    registerLOD(classes["LOD"]);
    registerMesh(classes["Mesh"]);
    registerInstancedMesh(classes["InstancedMesh"]);
    registerBatchedMesh(classes["BatchedMesh"]);
    for (const char* name : {"Line", "LineSegments", "LineLoop"}) {
        auto& line = classes[name];
        registerMesh(line);
        line.methods.erase("getVertexPosition");  // three's Line is no Mesh: it has no vertex reader
        line.methods["computeLineDistances"] = [](void* self, const Args&, Store&) {
            as<Line>(self)->computeLineDistances();
            return chain();
        };
        line.getters.erase("count");
        line.setters.erase("count");
        const bool segments = std::string_view(name) == "LineSegments";
        const bool loop = std::string_view(name) == "LineLoop";
        line.ctor = [segments, loop](const Args& a, Store& store) {
            auto geometry = !a.empty() && a.at(0).kind == Value::Kind::Ref ? geometryArg(store, a.at(0))
                                                                           : std::make_shared<BufferGeometry>();
            auto material = a.size() >= 2 && a.at(1).kind == Value::Kind::Ref ? materialArg(store, a.at(1)) : nullptr;
            if (!material) {  // three's default: a new LineBasicMaterial
                material = std::make_shared<Material>(MaterialType::Basic);
                material->lineMaterial = true;
            }
            if (segments) return std::static_pointer_cast<void>(std::make_shared<LineSegments>(geometry, material));
            if (loop) return std::static_pointer_cast<void>(std::make_shared<LineLoop>(geometry, material));
            return std::static_pointer_cast<void>(std::make_shared<Line>(geometry, material));
        };
    }
    {
        // three's Points draws its geometry's vertices as one-pixel points; its default material is a
        // new PointsMaterial, which stays opaque and fogged as three's does (Points.js:60-75).
        auto& points = classes["Points"];
        registerMesh(points);
        points.methods.erase("getVertexPosition");  // three's Points is no Mesh: it has no vertex reader
        points.getters.erase("count");
        points.setters.erase("count");
        points.ctor = [](const Args& a, Store& store) {
            auto geometry = !a.empty() && a.at(0).kind == Value::Kind::Ref ? geometryArg(store, a.at(0))
                                                                         : std::make_shared<BufferGeometry>();
            auto material = a.size() >= 2 && a.at(1).kind == Value::Kind::Ref ? materialArg(store, a.at(1)) : nullptr;
            if (!material) {
                material = std::make_shared<Material>(MaterialType::Basic);
                material->pointsMaterial = true;
            }
            return std::static_pointer_cast<void>(std::make_shared<Points>(geometry, material));
        };
    }
    auto& sprite = classes["Sprite"];
    registerMesh(sprite);
    sprite.getters.erase("morphTargetDictionary");
    sprite.setters.erase("morphTargetDictionary");
    sprite.getters.erase("__dictionaryRevision");
    sprite.methods.erase("getVertexPosition");  // three's Sprite is no Mesh: it has no vertex reader
    sprite.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<Sprite>(a.empty() ? nullptr : materialArg(store, a.at(0))));
    };
    sprite.getters["count"] = [](void* self) { return as<Sprite>(self)->missingCount ? Value::undefined() : Value::of(double(as<Sprite>(self)->count)); };
    sprite.setters["count"] = [](void* self, const Value& v) {
        const double n = number(v);
        if (!std::isfinite(n) || n < 0 || n != std::floor(n) || n > UINT32_MAX) throw Unsupported{"Sprite count must be a whole number of instances"};
        as<Sprite>(self)->count = static_cast<uint32_t>(n);
        as<Sprite>(self)->missingCount = false;
    };
    nestedMatrix<Sprite>(sprite, "modelViewMatrix", &Sprite::modelViewMatrix);
    fixedMember(sprite, "modelViewMatrix", memberAliasMethod(&Sprite::modelViewMatrix, "Matrix4"));
    fixedMember(sprite, "center", memberAliasMethod(&Sprite::center, "Vector2"));
    for (int i = 0; i < 2; ++i) {
        const std::string path = i == 0 ? "center.x" : "center.y";
        sprite.getters[path] = [i](void* self) { const auto& c = as<Sprite>(self)->center; return Value::of(i == 0 ? c.x : c.y); };
        sprite.setters[path] = [i](void* self, const Value& v) { auto& c = as<Sprite>(self)->center; (i == 0 ? c.x : c.y) = number(v); };
    }
    registerBone(classes["Bone"]);
    registerSkeleton(classes["Skeleton"]);
    // three's SkeletonUtils namespace: clone(root) copies the hierarchy, shares mesh resources and
    // remaps each skin to the cloned bones. A namespace class, exported as its one instance.
    ClassBinding& skeletonUtils = classes["SkeletonUtils"];
    skeletonUtils.ctor = [](const Args&, Store&) { return std::make_shared<int>(0); };
    skeletonUtils.methods["clone"] = [](void*, const Args& a, Store& store) {
        std::string error;
        std::shared_ptr<Object3D> copy = cloneSkeleton(objectArg(store, a.at(0)), error);
        if (!copy) throw Unsupported{error};
        const std::string type(bindingType(*copy));
        return store.adopt(type, std::static_pointer_cast<void>(copy));
    };
    registerSkinnedMesh(classes["SkinnedMesh"]);
    registerAnimationMixer(classes["AnimationMixer"]);
    registerAnimationAction(classes["AnimationAction"]);
    registerPropertyBinding(classes["PropertyBinding"]);
    registerAnimationClip(classes["AnimationClip"]);
    registerKeyframeTrack(classes["QuaternionKeyframeTrack"], tn::engine::animation::TrackType::Quaternion);
    registerKeyframeTrack(classes["VectorKeyframeTrack"], tn::engine::animation::TrackType::Vector);
    registerKeyframeTrack(classes["NumberKeyframeTrack"], tn::engine::animation::TrackType::Number);
}

}  // namespace tn::binding
