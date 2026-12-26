// The N03 C ABI (PRD-500 phase 2): version handshake, contexts and generational object handles.
// Nothing here throws across the boundary and nothing here holds an STL type in a signature; every
// failure is a status code plus an owned diagnostic the caller releases.

#include "threenative/abi/tn_tsl.h"
#include "threenative/abi/tn_anim.h"

#include <cstdio>
#include <chrono>
#include <cmath>
#include <fstream>
#include "engine/shader/graph/compute_program.h"
#include "engine/shader/standard.h"
#include "engine/shader/wgsl.h"
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <array>
#include <atomic>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <new>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "engine/abi/abi_internal.h"
#include "engine/animation/mixer.h"
#include "engine/animation/tick_batch.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/geometry.h"
#include "engine/scene/lights.h"
#include "engine/scene/object3d.h"
#include "engine/scene/nodes.h"
#include "engine/scene/raycaster.h"
#include "engine/abi/tsl_call.h"
#include "engine/scene/material.h"
#include "engine/scene/render_target.h"
#include "engine/abi/bindings.h"
#include "engine/foundation/handles.h"

#include <exception>
#include <string>

extern "C" uint16_t tn_type_id(const char* name);

// Lane "waste" counters (foundation/waste_counters.h), by their short name in this file.
namespace waste = tn::engine::waste;

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#endif

namespace {
struct ConversionSample {
    using Clock = std::chrono::steady_clock;
    bool timing = false, counting = false;
    Clock::duration elapsed{};
    uint64_t calls = 0, callbacks = 0, bytes = 0, buffers = 0, lists = 0;
};
thread_local ConversionSample sample;
}  // namespace

// Benchmark-only controls. -1 disables, -2 counts, -3 times without counting.
extern "C"
#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
double tn_boundary_sample(int field) {
    switch (field) {
        case -1: case -2: case -3:
            sample = {};
            sample.counting = field == -2;
            sample.timing = field == -3;
            return 0;
        case 0: return std::chrono::duration<double, std::milli>(sample.elapsed).count();
        case 1: return double(sample.calls);
        case 2: return double(sample.callbacks);
        case 3: return double(sample.bytes);
        case 4: return double(sample.buffers);
        case 5: return double(sample.lists);
        default: return -1;
    }
}

namespace {

std::atomic<uint64_t> gOwnership{0};  // see tn::abi::ownershipEpoch

// A constructor given a handle or a container of them may keep it.
bool givenObjects(const tn_value_t* values, uint32_t count) {
    for (uint32_t i = 0; i < count; ++i)
        if (values[i].kind == TN_VALUE_HANDLE || values[i].kind == TN_VALUE_ARRAY || values[i].kind == TN_VALUE_RECORD) return true;
    return false;
}

// `scene.fog = null` written every frame drops nothing the second time: only the first clear of a slot, or the
// first after an object was put there, can release one. Slots by handle and property name; cleared when it grows.
bool clearsHeldSlot(tn_handle_t self, const char* path, bool clears) {
    static std::set<std::pair<uint64_t, std::string>> cleared;
    std::pair<uint64_t, std::string> slot{(uint64_t{self.index} << 32) | self.generation, path};
    if (!clears) {
        cleared.erase(slot);
        return false;
    }
    if (cleared.size() > 4096) cleared.clear();
    return cleared.insert(std::move(slot)).second;
}

// The pure math classes hold numbers and never another object, so a call on one cannot change who owns what.
// Every other class is looked at by OwnershipProbe.
bool holdsObjects(const tn::binding::Object& object) {
    if (object.holdsObjects < 0) {
        static constexpr std::string_view kMath[] = {"Vector2", "Vector3", "Vector4", "Matrix3", "Matrix4", "Quaternion",
                                                     "Euler", "Color", "Box2", "Box3", "Sphere", "Plane", "Ray", "Line3",
                                                     "Triangle", "Spherical", "Cylindrical", "Frustum"};
        object.holdsObjects = std::find(std::begin(kMath), std::end(kMath), object.cls) == std::end(kMath);
    }
    return object.holdsObjects != 0;
}

enum HolderKind : int8_t { kOther, kNode, kMesh, kMixer, kTexture, kTarget };
HolderKind holderKind(const tn::binding::Object& object) {
    if (object.holderKind < 0) {
        object.holderKind = kOther;
        if (object.cls == "AnimationMixer") object.holderKind = kMixer;
        else if (object.cls == "RenderTarget") object.holderKind = kTarget;
        else if (object.cls == "Texture" || object.cls == "DepthTexture" || object.cls == "Data3DTexture" || object.cls == "CubeTexture")
            object.holderKind = kTexture;
        else if (tn::binding::isObject3DClass(object.cls))
            object.holderKind = dynamic_cast<tn::engine::Mesh*>(static_cast<tn::engine::Object3D*>(object.ptr.get())) != nullptr ? kMesh : kNode;
    }
    return static_cast<HolderKind>(object.holderKind);
}

}  // namespace

// A context is also the binding Store of the generic calls: Ref values name handles, objects live
// in the slot their handle indexes.
struct tn_context : tn::binding::Store {
    tn_context(uint16_t id, uint32_t seed) : objects(id, seed) {}
    struct ReleaseView {
        void operator()(tn::abi::ViewClaim* claim) const { tn::abi::releaseViewClaim(claim); }
    };
    using Lease = std::unique_ptr<tn::abi::ViewClaim, ReleaseView>;
    // Same index as values. A notification needs one indexed load after handle validation.
    std::vector<std::array<Lease, 3>> views;
    tn::engine::HandleError release(tn::engine::Handle handle) {
        const auto status = objects.release(handle);
        if (status == tn::engine::HandleError::None && handle.index < views.size()) views[handle.index] = {};
        return status;
    }
    struct Member {
        std::string name;
        tn::abi::GetterSlot get;
        tn::abi::SetterSlot set;
        tn::abi::MethodSlot invoke;
    };
    Member members[64];
    Member& member(uint32_t number, const char* name) {
        auto& cached = members[number % std::size(members)];
        if (cached.name != name) {
            cached = {};
            cached.name = name;
        }
        return cached;
    }
    tn::engine::HandleTable objects;
    std::unordered_map<uint64_t, tn::engine::shader::graph::Node> tslNodes;
    // PRD-828: the per-action ramps and last measured positions one `tn_anim_tick` batch keeps.
    tn::engine::animation::TickBatch animBatch;
    uint64_t nextTslNode = 0;
    uint64_t tslSerial = 0;  // names the uniforms and render textures tn_tsl_call makes
    tn::abi::TslScopes tslScopes;  // the bodies open while the game's TSL callbacks run
    std::vector<tn::binding::Object> values;  // by handle index
    // What the context knows of one object address, from its first handle to its last.
    struct Record {
        std::shared_ptr<void> owner;
        tn_handle_t primary{};  // the object's own handle
        // (class, handle) of member aliases and shared objects: almost always one. The class tells a first member
        // from its owner, which has the same address (Box3::min).
        std::vector<std::pair<std::string, tn_handle_t>> identities;
    };
    std::unordered_map<const void*, Record> records_;
    // The shared_ptr copies the context itself holds (handle slots and record owners), by control block: an
    // object's use count minus these is what other engine objects hold (engineReferences).
    std::map<std::weak_ptr<void>, uint32_t, std::owner_less<>> ownCopies_;
    void ownCopy(const std::shared_ptr<void>& ptr, int delta) {
        if (!ptr) return;
        const auto it = ownCopies_.try_emplace(ptr, 0).first;
        it->second += delta;
        if (it->second == 0) ownCopies_.erase(it);
    }
    static bool sameOwner(const std::shared_ptr<void>& a, const std::shared_ptr<void>& b) {
        return !a.owner_before(b) && !b.owner_before(a);
    }
    // A handle slot and the owner record almost always start and stop holding one object together, so both
    // copies move in one ownCopies_ search.
    void addCopies(std::shared_ptr<void>& owner, const std::shared_ptr<void>& ptr) {
        if (owner && sameOwner(owner, ptr)) return ownCopy(ptr, +1);
        ownCopy(owner, -1);
        owner = ptr;
        ownCopy(ptr, +2);
    }
    // Empties the slot of a released handle. The record outlives it while another handle names the same address: a
    // Ray and its first member, `origin`. That record is what adoptAlias reads for both.
    void forget(tn_handle_t handle) {
        if (handle.index >= values.size()) return;
        tn::binding::Object& slot = values[handle.index];
        if (slot.ptr) {
            const auto it = records_.find(slot.ptr.get());
            const auto lives = [&](const tn_handle_t& other) { return object(other) != nullptr; };
            if (it == records_.end() || lives(it->second.primary) ||
                std::any_of(it->second.identities.begin(), it->second.identities.end(), [&](const auto& known) { return lives(known.second); })) {
                ownCopy(slot.ptr, -1);
            } else {
                const bool same = sameOwner(it->second.owner, slot.ptr);
                if (!same) ownCopy(it->second.owner, -1);
                ownCopy(slot.ptr, same ? -2 : -1);
                records_.erase(it);
            }
        }
        slot = tn::binding::Object{};
    }
    // Registry entries live for the process. Keep the registry's key, never the caller's method buffer.
    const tn::binding::ClassBinding* lastClass = nullptr;
    const std::pair<const std::string, tn::binding::Method>* lastMethod = nullptr;
    // A nested callback can grow this deque without moving its caller's arguments.
    struct Scratch {
        tn::binding::Args generic;
#ifndef __EMSCRIPTEN__
        tn::binding::Args numbers[4], handle, floats;
#endif
    };
    std::deque<Scratch> scratchArgs;
    size_t argumentDepth = 0;
    struct Arguments {
        tn_context& context;
        explicit Arguments(tn_context& c) : context(c) {
            if (c.argumentDepth == c.scratchArgs.size()) c.scratchArgs.emplace_back();
            ++c.argumentDepth;
        }
        Scratch& get() { return context.scratchArgs[context.argumentDepth - 1]; }
        ~Arguments() { context.scratchArgs[--context.argumentDepth].generic.clear(); }
    };
    std::string scratchText;                  // a returned string, valid until the next call
    std::deque<std::vector<tn_value_t>> scratchValues;
    std::deque<std::string> scratchStrings;
    std::deque<std::vector<double>> scratchArrays;
    std::vector<double> scratchNumbers;       // a returned array, valid until the next call

    // A Ref's text is the handle itself: a marker byte and its type, index and generation, 11 bytes
    // that fit a std::string's inline buffer, so a crossing formats and parses nothing.
    static std::string refText(tn_handle_t h) {
        char bytes[11];
        bytes[0] = '\x06';
        std::memcpy(bytes + 1, &h.type, 2);
        std::memcpy(bytes + 3, &h.index, 4);
        std::memcpy(bytes + 7, &h.generation, 4);
        return std::string(bytes, sizeof bytes);
    }
    bool decode(const std::string& text, tn_handle_t& out) const {
        if (text.size() != 11 || text[0] != '\x06') return false;
        out = tn_handle_t{0, objects.context(), 0, 0};
        std::memcpy(&out.type, text.data() + 1, 2);
        std::memcpy(&out.index, text.data() + 3, 4);
        std::memcpy(&out.generation, text.data() + 7, 4);
        return true;
    }
    tn::binding::Object* object(tn_handle_t h) {
        if (objects.check(h.type, h.context, h.index, h.generation) != tn::engine::HandleError::None || h.index >= values.size()) return nullptr;
        tn::binding::Object& o = values[h.index];
        return o.ptr ? &o : nullptr;
    }
    tn::binding::Object* find(const tn::binding::Value& arg) override {
        tn_handle_t h{};
        return arg.kind == tn::binding::Value::Kind::Ref && decode(arg.text, h) ? object(h) : nullptr;
    }
    tn::binding::Value adopt(std::string cls, std::shared_ptr<void> ptr) override {
        tn_handle_t h{};
        if (!hold(std::move(cls), std::move(ptr), h)) throw tn::binding::Unsupported{"the catalog publishes no such class"};
        return tn::binding::Value{tn::binding::Value::Kind::Ref, 0, refText(h)};
    }
    tn::binding::Value adoptAlias(std::string cls, void* member, void* owner) override {
        const auto held = records_.find(owner);
        if (held == records_.end()) throw tn::binding::Unsupported{"this object is not one the caller owns"};
        // One handle per member address, so `object.position` is the same handle on every call. The
        // aliasing shared_ptr keeps the owner alive, so releasing the owner's handle first is safe.
        return identity(std::move(cls), std::shared_ptr<void>(held->second.owner, member), false);
    }
    tn::binding::Value share(std::string cls, std::shared_ptr<void> shared) override {
        if (!shared) return tn::binding::Value{};
        waste::count(waste::counters().shareCalls);
        // An object the caller already holds answers its own handle (`mesh.geometry` is the
        // BoxGeometry it was built from), whatever class name the asking binding knows it by.
        if (const auto known = records_.find(shared.get()); known != records_.end() && object(known->second.primary) != nullptr) {
            waste::count(waste::counters().shareHits);
            return tn::binding::Value{tn::binding::Value::Kind::Ref, 0, refText(known->second.primary)};
        }
        // Counted here, not in identity(): adoptAlias asks identity() too, and is not a share.
        bool minted = false;
        auto value = identity(std::move(cls), std::move(shared), true, &minted);
        waste::count(minted ? waste::counters().shareMints : waste::counters().shareHits);
        return value;
    }
    // The cached handle while its object lives; a released handle is replaced, never reused.
    tn::binding::Value identity(std::string cls, std::shared_ptr<void> ptr, bool primary, bool* minted = nullptr) {
        const void* const address = ptr.get();
        if (const auto it = records_.find(address); it != records_.end())
            for (const auto& [knownCls, handle] : it->second.identities)
                if (knownCls == cls && object(handle) != nullptr)
                    return tn::binding::Value{tn::binding::Value::Kind::Ref, 0, refText(handle)};
        tn_handle_t h{};
        if (minted != nullptr) *minted = true;
        Record* record = nullptr;
        if (!hold(cls, std::move(ptr), h, primary, &record)) throw tn::binding::Unsupported{"the catalog publishes no such class"};
        auto& known = record->identities;
        const auto stale = std::find_if(known.begin(), known.end(), [&](const auto& entry) { return entry.first == cls; });
        if (stale != known.end()) stale->second = h;
        else known.emplace_back(std::move(cls), h);
        return tn::binding::Value{tn::binding::Value::Kind::Ref, 0, refText(h)};
    }
    // A callback argument as share() answers it: the object's live handle, minted again if the
    // caller released it; null for nothing or for an object the catalog cannot name.
    tn_value_t valueOf(std::string cls, std::shared_ptr<const void> ptr) {
        tn_value_t v{};
        if (!ptr) return v;
        try {
            tn_handle_t h{};
            if (decode(share(std::move(cls), std::const_pointer_cast<void>(ptr)).text, h)) {
                v.kind = TN_VALUE_HANDLE;
                v.handle = h;
            }
        } catch (const tn::binding::Unsupported&) {
        }
        return v;
    }
    tn_value_t valueOf(const tn::engine::Object3D* object) {
        if (object == nullptr) return {};
        // A borrowed object (no shared owner) has no handle to give.
        std::shared_ptr<const tn::engine::Object3D> shared = object->weak_from_this().lock();
        return shared ? valueOf(std::string(tn::engine::bindingType(*object)), shared) : tn_value_t{};
    }
    std::vector<double> numbers(const tn::binding::Value& arg) override {
        return tn::binding::numbersOf(arg);
    }
    // `primary`: the handle names the object itself, not a member alias at the same address.
    bool hold(std::string cls, std::shared_ptr<void> ptr, tn_handle_t& out, bool primary = true, Record** held = nullptr) {
        const uint16_t type = tn_type_id(cls.c_str());
        if (type == 0) return false;
        const tn::engine::Handle h = objects.allocate(type);
        if (values.size() <= h.index) values.resize(h.index + 1);
        Record& record = records_[ptr.get()];
        addCopies(record.owner, ptr);
        values[h.index] = tn::binding::Object{std::move(cls), std::move(ptr)};
        out = tn_handle_t{h.type, h.context, h.index, h.generation};
        if (primary) record.primary = out;
        if (held != nullptr) *held = &record;
        return true;
    }
};

namespace {

struct TypeEntry {
    std::string_view name;
    uint16_t id;
};

constexpr TypeEntry kTypes[] = {
#define TN_CATALOG_TYPE(name, id) {name, id},
#include "catalog_types.inc"
#undef TN_CATALOG_TYPE
};
constexpr uint16_t kTypeCount = sizeof(kTypes) / sizeof(kTypes[0]);

// Context ids are the handle's `context` field: slot i holds context id i + 1; 0 is never valid.
// ponytail: single-threaded registry, as the engine thread owns the ABI; lock it when a second
// thread is allowed to call in.
std::vector<std::unique_ptr<tn_context>>& registry() {
    static std::vector<std::unique_ptr<tn_context>> contexts;
    return contexts;
}

tn_status_t report(tn_diagnostic_t* diagnostic, tn_status_t status, uint32_t code, const char* message) {
    if (diagnostic) {
        tn_diagnostic_release(diagnostic);  // a reused diagnostic never leaks its previous message
        diagnostic->code = code;
        const size_t length = std::strlen(message);
        diagnostic->message = static_cast<char*>(std::malloc(length + 1));
        if (diagnostic->message) std::memcpy(diagnostic->message, message, length + 1);
    }
    return status;
}

tn_status_t ok(tn_diagnostic_t* diagnostic) {
    tn_diagnostic_release(diagnostic);
    return TN_OK;
}

tn_context* contextFor(uint16_t id) {
    auto& contexts = registry();
    return id == 0 || id > contexts.size() ? nullptr : contexts[id - 1].get();
}

}  // namespace

extern "C" {

tn_version_info_t tn_engine_version(void) {
    return tn_version_info_t{TN_CAPABILITY_DIGEST,       TN_ENGINE_ABI_VERSION, TN_COMPATIBILITY_CONTRACT_VERSION,
                             TN_SCENE_VERSION,          TN_SHADER_PACKAGE_VERSION, TN_CAPABILITY_COUNT, 0};
}

tn_status_t tn_version_handshake(const tn_version_info_t* module, tn_version_info_t* engine,
                                 tn_diagnostic_t* diagnostic) {
    const tn_version_info_t own = tn_engine_version();
    if (engine) *engine = own;
    if (!module) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: no module version info");
    if (module->engine_abi != own.engine_abi) {
        return report(diagnostic, TN_ERROR_VERSION_MISMATCH, TN_DIAG_ENGINE_ABI_MISMATCH,
                      "TN_DIAG_ENGINE_ABI_MISMATCH: the module was built against another engine ABI");
    }
    if (module->compatibility_contract != own.compatibility_contract) {
        return report(diagnostic, TN_ERROR_VERSION_MISMATCH, TN_DIAG_CONTRACT_MISMATCH,
                      "TN_DIAG_CONTRACT_MISMATCH: the module expects another compatibility contract");
    }
    if (module->scene != own.scene) {
        return report(diagnostic, TN_ERROR_VERSION_MISMATCH, TN_DIAG_SCENE_MISMATCH,
                      "TN_DIAG_SCENE_MISMATCH: the module's serialized scene version differs");
    }
    if (module->shader_package != own.shader_package) {
        return report(diagnostic, TN_ERROR_VERSION_MISMATCH, TN_DIAG_SHADER_PACKAGE_MISMATCH,
                      "TN_DIAG_SHADER_PACKAGE_MISMATCH: the module's shader packages are another version");
    }
    if (module->capability_count != own.capability_count || module->capability_digest != own.capability_digest) {
        return report(diagnostic, TN_ERROR_VERSION_MISMATCH, TN_DIAG_CAPABILITY_MISMATCH,
                      "TN_DIAG_CAPABILITY_MISMATCH: the module was built against another capability set");
    }
    return ok(diagnostic);
}

static uint32_t nextGeneration[65535];

tn_status_t tn_context_create(tn_context_t** out_context, const tn_version_info_t* module,
                              tn_diagnostic_t* diagnostic) {
    if (!out_context) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: no out_context");
    *out_context = nullptr;
    const tn_status_t handshake = tn_version_handshake(module, nullptr, diagnostic);
    if (handshake != TN_OK) return handshake;
    auto& contexts = registry();
    size_t slot = 0;
    while (slot < contexts.size() && (contexts[slot] || !nextGeneration[slot])) ++slot;
    if (slot >= 0xffff) return report(diagnostic, TN_ERROR_OUT_OF_MEMORY, 0, "TN_ABI_CONTEXTS: no free context id");
    // Plain new under a catch, not nothrow new: clang 23's libFuzzer runtime pairs nothrow new with
    // free and reports a false alloc-dealloc mismatch (reproduced with no engine code, 2026-10-04).
    std::unique_ptr<tn_context> context;
    try {
        context = std::make_unique<tn_context>(static_cast<uint16_t>(slot + 1), slot == contexts.size() ? 1 : nextGeneration[slot]);
        if (slot == contexts.size()) contexts.emplace_back();
    } catch (const std::bad_alloc&) {
        return report(diagnostic, TN_ERROR_OUT_OF_MEMORY, 0, "TN_ABI_OOM: context");
    }
    *out_context = context.get();
    contexts[slot] = std::move(context);
    return ok(diagnostic);
}

tn_status_t tn_context_destroy(tn_context_t* context, tn_diagnostic_t* diagnostic) {
    auto& contexts = registry();
    if (!context) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: no context");
    // Found by address, never dereferenced first: a destroyed or foreign pointer is refused.
    for (auto& slot : contexts) {
        if (slot.get() != context) continue;
        nextGeneration[context->objects.context() - 1] = context->objects.nextSeed();
        slot.reset();
        return ok(diagnostic);
    }
    return report(diagnostic, TN_ERROR_INVALID_STATE, 0, "TN_ABI_CONTEXT: not a live context");
}

uint16_t tn_type_id(const char* name) {
    if (!name) return 0;
    // Asked for every handle the context mints, so it is a lookup and not a walk of the catalog.
    static const auto* const ids = [] {
        auto* map = new std::unordered_map<std::string_view, uint16_t>;
        map->reserve(kTypeCount);
        for (const TypeEntry& entry : kTypes) map->emplace(entry.name, entry.id);
        return map;
    }();
    const auto found = ids->find(name);
    return found == ids->end() ? 0 : found->second;
}

tn_status_t tn_object_create(tn_context_t* context, uint16_t type, tn_handle_t* out_object,
                             tn_diagnostic_t* diagnostic) {
    if (!context || !out_object) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: context or out_object");
    *out_object = tn_handle_t{0, 0, 0, 0};
    bool live = false;
    for (const auto& slot : registry()) live = live || slot.get() == context;
    if (!live) return report(diagnostic, TN_ERROR_INVALID_STATE, 0, "TN_ABI_CONTEXT: not a live context");
    if (type == 0 || type > kTypeCount) {
        return report(diagnostic, TN_ERROR_WRONG_TYPE, 0, "TN_ABI_TYPE: the catalog publishes no such type");
    }
    const tn::engine::Handle handle = context->objects.allocate(type);
    *out_object = tn_handle_t{handle.type, handle.context, handle.index, handle.generation};
    return ok(diagnostic);
}

// A math value released through its own primary handle: it holds no object and keeps no owner alive.
static bool releasesNoOwnership(tn_context& context, tn_handle_t handle) {
    const tn::binding::Object* held = context.object(handle);
    if (held == nullptr || holdsObjects(*held)) return false;
    const auto record = context.records_.find(held->ptr.get());
    if (record == context.records_.end()) return false;
    const tn_handle_t& primary = record->second.primary;
    return primary.index == handle.index && primary.generation == handle.generation && primary.type == handle.type;
}

uint32_t tn_ownership_epoch(void) { return static_cast<uint32_t>(tn::abi::ownershipEpoch()); }

void tn_object_engine_references(const tn_handle_t* objects, uint32_t count, uint32_t* out_counts) {
    if (!objects || !out_counts) return;
    for (uint32_t i = 0; i < count; ++i) out_counts[i] = tn::abi::engineReferences(objects[i]);
}

void tn_object_sole_holders(const tn_handle_t* objects, const tn_handle_t* candidates, uint32_t count, tn_handle_t* out_holders) {
    if (!objects || !candidates || !out_holders) return;
    for (uint32_t i = 0; i < count; ++i) out_holders[i] = tn::abi::soleHolder(objects[i], candidates[i]);
}

uint32_t tn_object_drawn_under(tn_handle_t root, tn_handle_t* out_drawn, uint32_t capacity) {
    const std::vector<tn_handle_t> drawn = tn::abi::drawnUnder(root);
    if (out_drawn) std::copy_n(drawn.begin(), std::min<size_t>(drawn.size(), capacity), out_drawn);
    return static_cast<uint32_t>(drawn.size());
}

tn_status_t tn_object_release(tn_handle_t object, tn_diagnostic_t* diagnostic) {
    tn_context* context = contextFor(object.context);
    if (!context) return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_HANDLE_CONTEXT: no live context owns this handle");
    const tn::engine::Handle handle{object.type, object.context, object.index, object.generation};
    // The object may die and take its holdings with it. A math value (Vector3, Matrix4, ...) of its own holds no
    // object, so its release changes nobody's ownership: a frame's temporaries dying must not send the next safe
    // point through every wrapper (Midway: about 25,000 wrappers decided on every frame). A member alias
    // (`mesh.position`) is not its own primary handle: it keeps its owner alive, so its release still counts.
    if (!releasesNoOwnership(*context, object)) gOwnership.fetch_add(1, std::memory_order_relaxed);
    switch (context->release(handle)) {
        case tn::engine::HandleError::None:
            context->forget(object);
            return ok(diagnostic);
        case tn::engine::HandleError::Stale:
            return report(diagnostic, TN_ERROR_STALE_HANDLE, 0, "TN_HANDLE_STALE: the slot was reclaimed");
        case tn::engine::HandleError::Type:
            return report(diagnostic, TN_ERROR_WRONG_TYPE, 0, "TN_HANDLE_TYPE: the handle names another type");
        case tn::engine::HandleError::Context:
        case tn::engine::HandleError::Invalid: break;
    }
    return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_HANDLE_INVALID: no such object");
}

}  // extern "C"

namespace {

const tn::binding::Registry& classRegistry() {
    static const tn::binding::Registry classes = [] {
        tn::binding::Registry r;
        tn::binding::registerAll(r);
        return r;
    }();
    return classes;
}

// The registry entry of an object's class: looked up by name once, then read from the object.
const tn::binding::ClassBinding& bindingOf(const tn::binding::Object& object) {
    if (!object.binding) object.binding = &classRegistry().at(object.cls);
    return *object.binding;
}

// keepBytes: a typed array stays its bytes (Value::bytes) for a constructor that keeps them, top level only.
bool toBinding(tn_context* context, const tn_value_t* in, uint32_t count, tn::binding::Args& out, unsigned depth = 0,
               bool keepBytes = false) {
    if (depth > 64 || (count && !in)) return false;
    if (sample.counting && out.size() + count > out.capacity()) ++sample.buffers;
    out.reserve(out.size() + count);  // one allocation, not a growth step per argument
    using Kind = tn::binding::Value::Kind;
    for (uint32_t i = 0; i < count; ++i) {
        const tn_value_t& v = in[i];
        switch (v.kind) {
            case TN_VALUE_NULL: out.push_back({}); break;
            case TN_VALUE_UNDEFINED: out.push_back(tn::binding::Value::undefined()); break;
            case TN_VALUE_NUMBER: out.push_back(tn::binding::Value::of(v.number)); break;
            case TN_VALUE_BOOL: out.push_back(tn::binding::Value::of(v.boolean != 0)); break;
            case TN_VALUE_STRING:
                out.push_back(tn::binding::Value{Kind::String, 0, std::string(v.text ? v.text : "", v.text ? v.count : 0)});
                break;
            case TN_VALUE_HANDLE:
                // A handle from another context is not resolvable here; it arrives as an unknown ref.
                out.push_back(tn::binding::Value{Kind::Ref, 0,
                                                 v.handle.context == context->objects.context() ? tn_context::refText(v.handle) : "x"});
                break;
            case TN_VALUE_NUMBERS:
                if (!v.numbers && v.count) return false;
                if (sample.counting && v.count) {
                    ++sample.lists;
                    ++sample.buffers;
                    sample.bytes += v.count * sizeof(double);
                }
                out.push_back(tn::binding::Value::list(v.count ? std::vector<double>(v.numbers, v.numbers + v.count) : std::vector<double>{}));
                // A typed array names its type in `text` (null-terminated), as `a:Uint16Array:` does.
                if (v.text) out.back().text = v.text;
                break;
            case TN_VALUE_BYTES: {
                const std::string_view type = v.text ? v.text : "";
                const size_t size = tn::binding::typedArrayElementBytes(type);
                if (!size || v.count > SIZE_MAX / size || (!v.bytes && v.count && !keepBytes)) return false;
                // No bytes with a count, to a constructor that keeps them: the caller defers the
                // contents, and the count rides in `number`.
                if (!v.bytes) {
                    out.push_back(tn::binding::Value{Kind::Numbers, double(v.count), std::string(type)});
                    break;
                }
                const std::string_view bytes(static_cast<const char*>(v.bytes), size_t(v.count) * size);
                out.push_back(tn::binding::Value{Kind::Numbers, 0, std::string(type)});
                if (keepBytes) out.back().bytes = bytes;
                else {
                    if (sample.counting && v.count) {
                        ++sample.buffers;
                        ++sample.lists;
                        sample.bytes += bytes.size();
                    }
                    out.back().numbers = tn::binding::typedArrayNumbers(type, bytes);
                }
                break;
            }
            case TN_VALUE_ARRAY: {
                if (v.count > UINT32_MAX) return false;
                tn::binding::Args items;
                if (!toBinding(context, v.values, uint32_t(v.count), items, depth + 1)) return false;
                out.push_back(tn::binding::Value::array(std::move(items)));
                break;
            }
            case TN_VALUE_RECORD: {
                // count alternating string-key/value pairs, as a record is returned (an options object).
                if (v.count > UINT32_MAX / 2 || (v.count && !v.values)) return false;
                std::vector<std::pair<std::string, tn::binding::Value>> fields;
                for (uint64_t k = 0; k < v.count; ++k) {
                    const tn_value_t& key = v.values[k * 2];
                    if (key.kind != TN_VALUE_STRING || (!key.text && key.count)) return false;
                    tn::binding::Args value;
                    if (!toBinding(context, &v.values[k * 2 + 1], 1, value, depth + 1)) return false;
                    fields.emplace_back(std::string(key.text ? key.text : "", key.count), std::move(value[0]));
                }
                out.push_back(tn::binding::Value::record(std::move(fields)));
                break;
            }
            default: return false;
        }
    }
    return true;
}

// A call's arguments carry their 1-based place, so a binding's refusal names the argument that was
// wrong rather than only its type (PRD-894). `tn_set` needs none: the wrapper names its path.
void numberArguments(tn::binding::Args& in) {
    for (size_t i = 0; i < in.size(); ++i) in[i].position = uint32_t(i + 1);
}

template<class V>
void fromBinding(tn_context* context, tn_handle_t self, V&& in, tn_value_t* out, bool root = true) {
    if (root) { context->scratchValues.clear(); context->scratchStrings.clear(); context->scratchArrays.clear(); }
    using Kind = tn::binding::Value::Kind;
    *out = tn_value_t{};
    switch (in.kind) {
        case Kind::Undefined: out->kind = TN_VALUE_UNDEFINED; break;
        case Kind::Null: break;
        case Kind::Number: out->kind = TN_VALUE_NUMBER; out->number = in.number; break;
        case Kind::Bool: out->kind = TN_VALUE_BOOL; out->boolean = in.flag ? 1 : 0; break;
        case Kind::String:
            context->scratchStrings.push_back(in.text);
            out->kind = TN_VALUE_STRING;
            out->text = context->scratchStrings.back().c_str();
            out->count = in.text.size();
            break;
        case Kind::Numbers:
            context->scratchArrays.push_back(std::forward<V>(in).numbers);
            out->kind = TN_VALUE_NUMBERS;
            out->numbers = context->scratchArrays.back().data();
            out->count = context->scratchArrays.back().size();
            break;
        case Kind::Ref:
            out->kind = TN_VALUE_HANDLE;
            if (in.text == "\x01self") out->handle = self;
            else context->decode(in.text, out->handle);
            break;
        case Kind::Array:
        case Kind::Record: {
            const bool record = in.kind == Kind::Record;
            const size_t count = record ? in.fields.size() : in.items.size();
            context->scratchValues.emplace_back(count * (record ? 2 : 1));
            auto& values = context->scratchValues.back();
            out->kind = record ? TN_VALUE_RECORD : TN_VALUE_ARRAY;
            out->count = count;
            out->values = values.data();
            for (size_t i = 0; i < count; ++i) {
                if (record) {
                    fromBinding(context, self, tn::binding::Value{Kind::String, 0, in.fields[i].first}, &values[i * 2], false);
                    fromBinding(context, self, in.fields[i].second, &values[i * 2 + 1], false);
                } else fromBinding(context, self, in.items[i], &values[i], false);
            }
            break;
        }
        case Kind::ShaderNode: break; // graph values use the in-process node bridge
        case Kind::Refs: break; // an argument shape only; no binding returns one
    }
}

// Keep the common shapes constructed. Each depth owns its slots, including a nested call of the same shape.
const tn::binding::Args* methodArguments(tn_context* context, tn_context::Scratch& scratch,
                                         const tn_value_t* args, uint32_t count) {
    // The additional typed slots passed the desktop gate only. Wasm reuses the generic vector.
#ifndef __EMSCRIPTEN__
    using Kind = tn::binding::Value::Kind;
    if (!count) return &scratch.generic;
    if (count <= 4 && args[0].kind == TN_VALUE_NUMBER) {
        auto& values = scratch.numbers[count - 1];
        if (values.empty()) {
            if (sample.counting) ++sample.buffers;
            values.resize(count, tn::binding::Value{Kind::Number});
            numberArguments(values);
        }
        for (uint32_t i = 0; i < count; ++i) {
            if (args[i].kind != TN_VALUE_NUMBER) goto generic;
            values[i].number = args[i].number;
        }
        return &values;
    }
    if (count == 1 && args[0].kind == TN_VALUE_HANDLE) {
        auto& values = scratch.handle;
        if (values.empty()) {
            if (sample.counting) ++sample.buffers;
            values.emplace_back(Kind::Ref).position = 1;
        }
        const auto h = args[0].handle;
        values[0].text = h.context == context->objects.context() ? tn_context::refText(h) : "x";
        return &values;
    }
    if (count == 1 && args->kind == TN_VALUE_BYTES && args->bytes && args->count && args->count <= 16 &&
        args->text && std::strcmp(args->text, "Float32Array") == 0) {
        auto& values = scratch.floats;
        if (values.empty()) {
            if (sample.counting) sample.buffers += 2;
            values.emplace_back(Kind::Numbers, 0, "Float32Array").position = 1;
            values[0].numbers.reserve(16);
        }
        auto& lanes = values[0].numbers;
        if (sample.counting) sample.bytes += args->count * sizeof(float);
        lanes.resize(args->count);
        for (size_t i = 0; i < lanes.size(); ++i) {
            float lane;
            std::memcpy(&lane, static_cast<const char*>(args->bytes) + i * sizeof(float), sizeof(float));
            lanes[i] = lane;
        }
        return &values;
    }
generic:
#endif
    if (!toBinding(context, args, count, scratch.generic)) return nullptr;
    numberArguments(scratch.generic);
    return &scratch.generic;
}

// Only the two conversions are timed. A callback can re-enter during method(), outside both intervals.
tn_status_t invokeConverted(tn_context* context, tn_handle_t self, void* target, const tn::binding::Method& method,
                            const tn_value_t* args, uint32_t count, tn_value_t* result, tn_diagnostic_t* diagnostic) {
    using Clock = ConversionSample::Clock;
    if (sample.counting) ++sample.calls;
    const bool timed = sample.timing;
    const auto start = timed ? Clock::now() : Clock::time_point{};
    tn_context::Arguments frame(*context);
    const auto* in = methodArguments(context, frame.get(), args, count);
    if (!in) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_VALUE: bad value kind");
    if (timed) sample.elapsed += Clock::now() - start;
    auto answer = method(target, *in, *context);
    const auto returned = timed ? Clock::now() : Clock::time_point{};
    fromBinding(context, self, std::move(answer), result);
    if (timed) sample.elapsed += Clock::now() - returned;
    return TN_OK;
}

// Every binding throw stops here: Unsupported becomes TN_ERROR_UNSUPPORTED with its reason,
// anything else (a missing argument) TN_ERROR_INVALID_ARGUMENT. Nothing unwinds into C.
template <typename Call>
tn_status_t guarded(tn_diagnostic_t* diagnostic, Call call) {
    // A graph listener that threw during this call fails this call, as three's would, and no later one.
    std::string& listener = tn::binding::pendingListenerError();
    listener.clear();
    try {
        const tn_status_t status = call();
        if (listener.empty()) return status;
        return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + std::exchange(listener, {})).c_str());
    } catch (const tn::binding::Unsupported& u) {
        listener.clear();
        return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + u.reason).c_str());
    } catch (const std::exception& e) {
        listener.clear();
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, (std::string("TN_ABI_ARGUMENT ") + e.what()).c_str());
    }
}

std::atomic<uint64_t> gCrossings{0};  // relaxed: a meter, not a synchronisation point

// The per-name histogram (PRD-573 v1.11 step 0): off, a crossing costs one relaxed load beyond the counter.
struct NameHash {
    using is_transparent = void;
    size_t operator()(std::string_view name) const { return std::hash<std::string_view>{}(name); }
};
std::atomic<bool> gHistogramOn{false};
std::mutex gHistogramLock;
std::unordered_map<std::string, uint64_t, NameHash, std::equal_to<>> gHistogram;

void crossed(std::string_view name) {
#ifdef TN_TEST_BINDING_SITES
    if (tn::abi::crossingTrace) tn::abi::crossingTrace(name);
#endif
    gCrossings.fetch_add(1, std::memory_order_relaxed);
    if (!gHistogramOn.load(std::memory_order_relaxed)) return;
    const std::lock_guard<std::mutex> hold(gHistogramLock);
#if defined(TN_PS4)
    // The one libc++ 11 gap this repo cannot shim: heterogeneous unordered_map::find landed in
    // libc++ 12, so the transparent NameHash/equal_to<> pair buys nothing and the key is built.
    // It is a coin flip whether a crossing may allocate here anyway (emplace does, just below).
    const auto found = gHistogram.find(std::string(name));
#else
    const auto found = gHistogram.find(name);
#endif
    if (found != gHistogram.end()) ++found->second;
    else gHistogram.emplace(std::string(name), 1);
}
std::string_view nameOf(const char* name) { return name ? std::string_view(name) : std::string_view("(null)"); }

tn_status_t selfObject(tn_handle_t self, tn_context*& context, tn::binding::Object*& object, tn_diagnostic_t* diagnostic) {
    context = contextFor(self.context);
    object = context ? context->object(self) : nullptr;
    if (!object) return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_HANDLE_INVALID: no live object");
    return TN_OK;
}

// Watches the objects a method call is given. When the call leaves one of them with a different number of
// owners, or it was given an array or record of objects (not looked into), the engine started or stopped
// holding something, and the ownership epoch moves. `setMatrixAt(i, matrix)` reads its matrix and keeps
// nothing, so it moves nothing; `parent.add(child)` and `parent.remove(child)` do.
class OwnershipProbe {
public:
    OwnershipProbe(tn_context* context, const tn_value_t* args, uint32_t count, bool classHoldsObjects, bool arraysOpaque = false)
        : context_(context), args_(args), count_(count) {
        if (!classHoldsObjects) return;
        // An array of handles is counted like handles (a list a call reads every
        // frame and keeps none). A record, or an array inside an array, is not looked into, nor an array a
        // property takes (`mesh.material = [a, b]` can let go of a material the list no longer names).
        for (uint32_t i = 0; i < count; ++i) {
            if (args[i].kind == TN_VALUE_HANDLE) active_ = true;
            else if (args[i].kind == TN_VALUE_RECORD || (args[i].kind == TN_VALUE_ARRAY && arraysOpaque)) active_ = opaque_ = true;
            else if (args[i].kind == TN_VALUE_ARRAY && args[i].values != nullptr) {
                for (uint64_t j = 0; j < args[i].count; ++j) {
                    const uint32_t kind = args[i].values[j].kind;
                    if (kind == TN_VALUE_HANDLE) active_ = true;
                    else if (kind == TN_VALUE_ARRAY || kind == TN_VALUE_RECORD) active_ = opaque_ = true;
                }
            }
        }
        if (active_ && !opaque_) before_ = owners();
    }
    ~OwnershipProbe() {
        if (active_ && (opaque_ || owners() != before_)) gOwnership.fetch_add(1, std::memory_order_relaxed);
    }
    OwnershipProbe(const OwnershipProbe&) = delete;
    OwnershipProbe& operator=(const OwnershipProbe&) = delete;

private:
    uint64_t owners() const {
        uint64_t total = 0;
        const auto add = [&](const tn_value_t& v) {
            if (v.kind != TN_VALUE_HANDLE || v.handle.context != context_->objects.context()) return;
            if (const auto* held = context_->object(v.handle)) total += uint64_t(held->ptr.use_count());
        };
        for (uint32_t i = 0; i < count_; ++i) {
            if (args_[i].kind == TN_VALUE_ARRAY && args_[i].values != nullptr)
                for (uint64_t j = 0; j < args_[i].count; ++j) add(args_[i].values[j]);
            else add(args_[i]);
        }
        return total;
    }
    tn_context* context_;
    const tn_value_t* args_;
    uint32_t count_;
    bool active_ = false;
    bool opaque_ = false;
    uint64_t before_ = 0;
};

}  // namespace

namespace tn::abi {

tn::binding::Object* objectOf(tn_handle_t handle) {
    tn_context* context = contextFor(handle.context);
    return context ? context->object(handle) : nullptr;
}

size_t handleRecords(const tn_context_t* context) { return context->records_.size(); }

uint32_t engineReferences(tn_handle_t handle) {
    tn_context* context = contextFor(handle.context);
    tn::binding::Object* object = context ? context->object(handle) : nullptr;
    if (!object) return 0;
    using Entry = std::pair<const std::weak_ptr<void>, uint32_t>;
    if (object->ownEntry == nullptr) {
        const auto own = context->ownCopies_.find(object->ptr);
        if (own == context->ownCopies_.end()) return object->ptr.use_count() > 0 ? static_cast<uint32_t>(object->ptr.use_count()) : 0;
        object->ownEntry = &*own;
    }
    const auto* entry = static_cast<const Entry*>(object->ownEntry);
    const long others = entry->first.use_count() - static_cast<long>(entry->second);
    return others > 0 ? static_cast<uint32_t>(others) : 0;
}

bool holdsAlone(tn_handle_t holder, tn_handle_t handle) {
    if (engineReferences(handle) != 1) return false;
    const tn::binding::Object* kept = objectOf(handle);
    const tn::binding::Object* by = objectOf(holder);
    if (!by) return false;
    // A child's one reference is its parent's: the parent takes one when it takes the child.
    if (holderKind(*kept) == kNode || holderKind(*kept) == kMesh)
        if (const auto* parent = static_cast<const engine::Object3D*>(kept->ptr.get())->parent) return parent == by->ptr.get();
    if (holderKind(*by) == kMixer) return &static_cast<const engine::animation::AnimationMixer*>(by->ptr.get())->getRoot() == kept->ptr.get();
    if (holderKind(*by) == kTarget && holderKind(*kept) == kTexture) {
        const auto& pass = *static_cast<const engine::RenderTarget*>(by->ptr.get());
        // Check membership as well as the weak hint. A texture cloned separately may carry a stale hint.
        if (pass.depthTexture.get() == kept->ptr.get() || pass.texture.get() == kept->ptr.get() ||
            pass.layerTexture.get() == kept->ptr.get()) return true;
        for (const auto& extra : pass.more)
            if ((extra->layerTexture ? extra->layerTexture : extra->texture).get() == kept->ptr.get()) return true;
        return false;
    }
    if (holderKind(*by) != kMesh) return false;
    const auto* mesh = static_cast<const engine::Mesh*>(static_cast<const engine::Object3D*>(by->ptr.get()));
    return mesh->geometry.get() == kept->ptr.get() || mesh->material.get() == kept->ptr.get();
}

bool partOf(tn_handle_t handle, tn_handle_t owner) {
    const tn::binding::Object* part = objectOf(handle);
    const tn::binding::Object* whole = objectOf(owner);
    return part && whole && part != whole && tn_context::sameOwner(part->ptr, whole->ptr);
}

tn_handle_t soleHolder(tn_handle_t handle, tn_handle_t candidate) {
    if (partOf(handle, candidate)) return candidate;
    const tn::binding::Object* object = objectOf(handle);
    if (object && (holderKind(*object) == kNode || holderKind(*object) == kMesh))
        if (const auto* parent = static_cast<const engine::Object3D*>(object->ptr.get())->parent) {
            const tn_context* context = contextFor(handle.context);
            const auto known = context->records_.find(parent);
            if (known == context->records_.end()) return {};
            candidate = known->second.primary;
        }
    // The layer destination comes through a nested option, outside the adapter's direct argument list.
    if (object && holderKind(*object) == kTexture) {
        const auto& texture = *static_cast<const engine::Texture*>(object->ptr.get());
        auto pass = texture.layerOwner.lock();
        if (!pass) pass = texture.publicTarget.lock();
        if (pass) {
            const tn_context* context = contextFor(handle.context);
            const auto known = context->records_.find(pass.get());
            if (known != context->records_.end()) candidate = known->second.primary;
        }
    }
    return holdsAlone(candidate, handle) ? candidate : tn_handle_t{};
}

std::vector<tn_handle_t> drawnUnder(tn_handle_t root) {
    const auto* object = objectOf(root);
    if (!object || (holderKind(*object) != kNode && holderKind(*object) != kMesh)) return {};
    const auto* context = contextFor(root.context);
    std::vector<tn_handle_t> found;
    // Clone also reaches detached LOD levels and both SpotLight subgraphs. They can
    // intersect the normal child tree or lead back to the same light.
    using Node = const engine::Object3D*;
    std::vector<Node> pending{static_cast<Node>(object->ptr.get())};
    std::unordered_set<Node> visited;
    while (!pending.empty()) {
        const auto* node = pending.back();
        pending.pop_back();
        if (!node || !visited.insert(node).second) continue;
        if (const auto* lod = dynamic_cast<const engine::LOD*>(node))
            for (const auto& level : lod->levels)
                if (level.object && level.object->parent != node) pending.push_back(level.object);
        if (const auto* spot = dynamic_cast<const engine::SpotLight*>(node)) {
            if (spot->shadow) pending.push_back(spot->shadow->camera.get());
            pending.push_back(spot->target.get());
        }
        pending.insert(pending.end(), node->children.rbegin(), node->children.rend());
        const auto* mesh = dynamic_cast<const engine::Mesh*>(node);
        if (!mesh) continue;
        for (const void* drawn : {static_cast<const void*>(mesh->geometry.get()), static_cast<const void*>(mesh->material.get())})
            if (const auto known = context->records_.find(drawn); known != context->records_.end()) found.push_back(known->second.primary);
    }
    return found;
}

struct ViewClaim {
    std::shared_ptr<void> object;  // empty for a leased transform column
    tn_context* context = nullptr;
    const void* address = nullptr;
    bool leased = false;
};

ViewClaim* claimView(tn_handle_t handle, const void*& address, int& column) {
    tn_context* context = contextFor(handle.context);
    tn::binding::Object* object = context ? context->object(handle) : nullptr;
    if (!object) return nullptr;
    address = object->ptr.get();
    column = engine::Object3D::leaseTransform(address);
    auto* claim = new ViewClaim;
    claim->context = context;
    claim->address = address;
    if (column >= 0) {
        claim->leased = true;
        return claim;
    }
    claim->object = object->ptr;
    context->ownCopy(claim->object, +1);
    return claim;
}

ViewClaim* claimColumn(const void* address) {
    auto claim = std::make_unique<ViewClaim>();
    if (engine::Object3D::leaseTransform(address) < 0) return nullptr;
    claim->address = address;
    claim->leased = true;
    return claim.release();
}

void releaseViewClaim(ViewClaim* claim) {
    if (claim == nullptr) return;
    if (claim->leased) {
        engine::Object3D::unleaseTransform(claim->address);
    } else {
        // The context may be gone (its own copies went with it), or its slot taken by a newer one.
        for (const auto& live : registry())
            if (live.get() == claim->context) claim->context->ownCopy(claim->object, -1);
    }
    delete claim;
}

void dropHandle(tn_handle_t handle) {
    tn_context* context = contextFor(handle.context);
    if (!context) return;
    const tn::engine::Handle h{handle.type, handle.context, handle.index, handle.generation};
    if (context->release(h) == tn::engine::HandleError::None) context->forget(handle);
}

tn_handle_t shareObject(tn_context_t* context, std::string cls, std::shared_ptr<void> object) {
    const auto value = context->share(std::move(cls), std::move(object));
    tn_handle_t handle{};
    if (!context->decode(value.text, handle)) throw binding::Unsupported{"TN_NATIVE_OBJECT_SHARE_FAILED"};
    return handle;
}

tn_status_t setNumber(tn_handle_t handle, SetterSlot& slot, const std::string& name, double value, tn_diagnostic_t* diagnostic) {
    crossed(name);
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (const tn_status_t s = selfObject(handle, context, object, diagnostic); s != TN_OK) return s;
    const auto& binding = bindingOf(*object);
    if (slot.binding != &binding) {
        const auto found = binding.setters.find(name);
        if (found == binding.setters.end())
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + name + " is not settable").c_str());
        slot = {&binding, &found->second};
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        (*slot.setter)(object->ptr.get(), tn::binding::Value::of(value), *context);
        return ok(diagnostic);
    });
}

engine::shader::graph::Node shaderNode(tn_handle_t handle, const std::string& path) {
    auto* object = objectOf(handle);
    if (!object) throw std::runtime_error("TN_HANDLE_INVALID: shader node owner");
    const auto& getters = classRegistry().at(object->cls).getters;
    const auto found = getters.find(path);
    if (found == getters.end()) throw std::runtime_error("TN_NATIVE_UNSUPPORTED: " + path);
    const auto value = found->second(object->ptr.get());
    if (value.kind != binding::Value::Kind::Null && value.kind != binding::Value::Kind::ShaderNode)
        throw std::runtime_error("TN_TSL_PROPERTY: " + path);
    return value.node;
}

void setMrtOutput(tn_handle_t handle, const std::string& name, engine::shader::graph::Node node) {
    auto* context = contextFor(handle.context);
    auto* object = context ? context->object(handle) : nullptr;
    if (!object || !binding::isMaterialClass(object->cls)) throw std::runtime_error("TN_HANDLE_INVALID: shader node owner");
    auto& material = *static_cast<engine::Material*>(object->ptr.get());
    auto& slots = material.nodes.mrt;
    const auto found = std::find_if(slots.begin(), slots.end(), [&](const engine::shader::MrtOutput& slot) { return slot.name == name; });
    if (!node) {
        if (found == slots.end()) return;
        slots.erase(found);
    } else if (found != slots.end()) {
        if (found->node == node) return;
        found->node = std::move(node);
    } else {
        slots.push_back({name, std::move(node)});
    }
    material.needsUpdate();
}

std::vector<std::pair<std::string, engine::shader::graph::Node>> mrtOutputs(tn_handle_t handle) {
    auto* context = contextFor(handle.context);
    auto* object = context ? context->object(handle) : nullptr;
    if (!object || !binding::isMaterialClass(object->cls)) return {};
    std::vector<std::pair<std::string, engine::shader::graph::Node>> slots;
    for (const auto& slot : static_cast<engine::Material*>(object->ptr.get())->nodes.mrt) slots.emplace_back(slot.name, slot.node);
    return slots;
}

void setMrtOutputs(tn_handle_t handle, std::vector<std::pair<std::string, engine::shader::graph::Node>> slots) {
    auto* context = contextFor(handle.context);
    auto* object = context ? context->object(handle) : nullptr;
    if (!object || !binding::isMaterialClass(object->cls)) throw std::runtime_error("TN_HANDLE_INVALID: shader node owner");
    auto& material = *static_cast<engine::Material*>(object->ptr.get());
    std::vector<engine::shader::MrtOutput> next;
    next.reserve(slots.size());
    for (auto& [name, node] : slots) next.push_back({name, std::move(node)});
    if (material.nodes.mrt == next) return;
    material.nodes.mrt = std::move(next);
    material.needsUpdate();
}

void setShaderNode(tn_handle_t handle, const std::string& path, engine::shader::graph::Node node) {
    auto* context = contextFor(handle.context);
    auto* object = context ? context->object(handle) : nullptr;
    if (!object) throw std::runtime_error("TN_HANDLE_INVALID: shader node owner");
    // A custom MRT slot is set by its own path: one call per slot, so a name is dynamic (the V8 and browser facades).
    static constexpr std::string_view kMrtPrefix = "mrtNode.";
    if (path.starts_with(kMrtPrefix)) {
        setMrtOutput(handle, path.substr(kMrtPrefix.size()), std::move(node));
        return;
    }
    const auto& setters = classRegistry().at(object->cls).setters;
    const auto found = setters.find(path);
    if (found == setters.end()) throw std::runtime_error("TN_NATIVE_UNSUPPORTED: " + path);
    found->second(object->ptr.get(), binding::Value::shaderNode(std::move(node)), *context);
}

engine::shader::graph::Node tslNode(tn_context_t* context, uint64_t id) {
    if (!context) return nullptr;
    const auto found = context->tslNodes.find(id);
    return found == context->tslNodes.end() ? nullptr : found->second;
}

tn_status_t getValue(tn_handle_t self, GetterSlot& slot, const std::string& name, tn_value_t* result, tn_diagnostic_t* diagnostic) {
    crossed(name);
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (!result) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: path or result");
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    const tn::binding::ClassBinding& binding = bindingOf(*object);
    if (slot.binding != &binding) {
        const auto g = binding.getters.find(name);
        const auto m = binding.members.find(name);
        if (g == binding.getters.end() && m == binding.members.end())
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + name).c_str());
        slot = {&binding, g != binding.getters.end() ? &g->second : nullptr, m != binding.members.end() ? &m->second : nullptr};
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        void* ptr = object->ptr.get();
        const auto value = slot.getter ? (*slot.getter)(ptr) : (*slot.member)(ptr, {}, *context);
        if (value.kind == tn::binding::Value::Kind::ShaderNode)
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, "TN_TSL_NATIVE_BRIDGE: shader graph requires the node adapter");
        fromBinding(context, self, value, result);
        return ok(diagnostic);
    });
}

tn_status_t invokeMethod(tn_handle_t self, MethodSlot& slot, const std::string& name, const tn_value_t* args, uint32_t count,
                         tn_value_t* result, tn_diagnostic_t* diagnostic) {
    crossed(name);
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (!result || (count && !args)) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: method, args or result");
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    const auto& binding = bindingOf(*object);
    const OwnershipProbe probe(context, args, count, holdsObjects(*object));
    if (slot.binding != &binding) {
        const auto m = binding.methods.find(name);
        if (m == binding.methods.end())
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + name + "()").c_str());
        slot = {&binding, &m->second};
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        const auto status = invokeConverted(context, self, object->ptr.get(), *slot.method, args, count, result, diagnostic);
        if (status != TN_OK) return status;
        return ok(diagnostic);
    });
}

uint64_t crossings() { return gCrossings.load(std::memory_order_relaxed); }

void noteCrossing(std::string_view name) { crossed(name); }

uint64_t ownershipEpoch() { return gOwnership.load(std::memory_order_relaxed) + engine::Object3D::hierarchyVersion(); }

void crossingHistogramEnable(bool on) {
    const std::lock_guard<std::mutex> hold(gHistogramLock);
    if (on) gHistogram.clear();
    gHistogramOn.store(on, std::memory_order_relaxed);
}

std::vector<std::pair<std::string, uint64_t>> crossingHistogram() {
    const std::lock_guard<std::mutex> hold(gHistogramLock);
    std::vector<std::pair<std::string, uint64_t>> counts(gHistogram.begin(), gHistogram.end());
    std::sort(counts.begin(), counts.end(), [](const auto& a, const auto& b) {
        return a.second != b.second ? a.second > b.second : a.first < b.first;
    });
    return counts;
}

}  // namespace tn::abi

extern "C" {

tn_status_t tn_get_numbered(uint32_t n, tn_handle_t self, const char* path, tn_value_t* out, tn_diagnostic_t* d) try {
    auto* ctx = contextFor(self.context);
    if (!ctx || !path || !ctx->object(self)) return tn_get(self, path, out, d);
    auto& member = ctx->member(n, path);
    return tn::abi::getValue(self, member.get, member.name, out, d);
} catch (const std::bad_alloc&) {
    return report(d, TN_ERROR_OUT_OF_MEMORY, 0, "TN_ABI_OOM: numbered member");
}

tn_status_t tn_set_numbered(uint32_t n, tn_handle_t self, const char* path, const tn_value_t* value, tn_diagnostic_t* d) try {
    auto* ctx = contextFor(self.context);
    if (!ctx || !path || !value || value->kind != TN_VALUE_NUMBER || !ctx->object(self))
        return tn_set(self, path, value, d);
    auto& member = ctx->member(n, path);
    return tn::abi::setNumber(self, member.set, member.name, value->number, d);
} catch (const std::bad_alloc&) {
    return report(d, TN_ERROR_OUT_OF_MEMORY, 0, "TN_ABI_OOM: numbered member");
}

tn_status_t tn_invoke_numbered(uint32_t n, tn_handle_t self, const char* method, const tn_value_t* args,
                               uint32_t count, tn_value_t* out, tn_diagnostic_t* d) try {
    auto* ctx = contextFor(self.context);
    if (!ctx || !method || !ctx->object(self)) return tn_invoke(self, method, args, count, out, d);
    auto& member = ctx->member(n, method);
    return tn::abi::invokeMethod(self, member.invoke, member.name, args, count, out, d);
} catch (const std::bad_alloc&) {
    return report(d, TN_ERROR_OUT_OF_MEMORY, 0, "TN_ABI_OOM: numbered member");
}

const void* tn_column(uint32_t, uint64_t* bytes) {
    if (bytes) *bytes = 0;
    return nullptr;
}

uint32_t tn_memory_claims(tn_context_t* context) {
    uint32_t count = 0;
    for (const auto& live : registry()) {
        if (!context || live.get() != context) continue;
        for (const auto& row : context->views)
            for (const auto& lease : row) count += lease != nullptr;
    }
    return count;
}

const void* tn_memory(tn_handle_t self, uint32_t field, uint64_t* bytes) try {
    using namespace tn::engine;
    static_assert(sizeof(EulerOrder) == 4 && offsetof(Euler, order) == 24);
    static_assert(offsetof(Vector3, z) == 16 && offsetof(Quaternion, w) == 24);
    if (!bytes) return nullptr;
    *bytes = 0;
    auto* ctx = contextFor(self.context);
    auto* object = ctx ? ctx->object(self) : nullptr;
    if (!object || !tn::binding::isObject3DClass(object->cls) || field > TN_MEMORY_QUATERNION) return nullptr;
    auto& node = *static_cast<Object3D*>(object->ptr.get());
    const void* addresses[] = {&node.position, &node.rotation, &node.quaternion};
    const void* address = addresses[field];
    if (ctx->views.size() <= self.index) ctx->views.resize(size_t{self.index} + 1);
    auto& lease = ctx->views[self.index][field];
    if (!lease) {
        Object3D::prepareTransformView(address);
        lease.reset(tn::abi::claimColumn(address));
        if (!lease) return nullptr;
    }
    *bytes = 24 + 4 * field;
    return address;
} catch (const std::bad_alloc&) {
    return nullptr;
}

void tn_memory_changed(tn_handle_t self, uint32_t field) {
    auto* ctx = contextFor(self.context);
    auto* object = ctx ? ctx->object(self) : nullptr;
    if (!object || field > TN_MEMORY_QUATERNION || self.index >= ctx->views.size() ||
        !ctx->views[self.index][field]) return;
    auto& node = *static_cast<tn::engine::Object3D*>(object->ptr.get());
    if (field == TN_MEMORY_ROTATION) node.rotation.notify();
    if (field == TN_MEMORY_QUATERNION) node.quaternion.notify();
}

tn_status_t tn_construct(tn_context_t* context, const char* class_name, const tn_value_t* args, uint32_t arg_count,
                         tn_handle_t* out_object, tn_diagnostic_t* diagnostic) {
    crossed(nameOf(class_name));
    if (!context || !class_name || !out_object || (arg_count && !args)) {
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: context, class, args or out_object");
    }
    *out_object = tn_handle_t{};
    if (givenObjects(args, arg_count)) gOwnership.fetch_add(1, std::memory_order_relaxed);
    const auto cls = classRegistry().find(class_name);
    if (cls == classRegistry().end() || !cls->second.ctor) {
        return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, (std::string("TN_NATIVE_UNSUPPORTED class ") + class_name).c_str());
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        tn::binding::Args in;
        if (!toBinding(context, args, arg_count, in, 0, cls->second.ctorTakesBytes)) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_VALUE: bad value kind");
        numberArguments(in);
        if (!context->hold(class_name, cls->second.ctor(in, *context), *out_object)) {
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, (std::string("TN_NATIVE_UNSUPPORTED catalog class ") + class_name).c_str());
        }
#ifdef __EMSCRIPTEN__
        if (tn::binding::isObject3DClass(class_name)) {
            if (auto* created = tn::abi::objectOf(*out_object))
                static_cast<tn::engine::Object3D*>(created->ptr.get())->enableTrackedTransform();
        }
#endif
        return ok(diagnostic);
    });
}

tn_status_t tn_invoke(tn_handle_t self, const char* method, const tn_value_t* args, uint32_t arg_count, tn_value_t* result,
                      tn_diagnostic_t* diagnostic) {
    crossed(nameOf(method));
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (!method || !result || (arg_count && !args)) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: method, args or result");
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    const OwnershipProbe probe(context, args, arg_count, holdsObjects(*object));
    const auto& binding = bindingOf(*object);
    auto* entry = context->lastMethod;
    if (context->lastClass != &binding || entry->first != method) {
        const auto found = binding.methods.find(method);
        if (found == binding.methods.end()) {
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + method + "()").c_str());
        }
        context->lastClass = &binding;
        context->lastMethod = entry = &*found;
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        const auto status = invokeConverted(context, self, object->ptr.get(), entry->second, args, arg_count, result, diagnostic);
        if (status != TN_OK) return status;
#ifdef __EMSCRIPTEN__
        if (std::strcmp(method, "clone") == 0 && result->kind == TN_VALUE_HANDLE) {
            if (auto* cloned = tn::abi::objectOf(result->handle); cloned && tn::binding::isObject3DClass(cloned->cls)) {
                static_cast<tn::engine::Object3D*>(cloned->ptr.get())->traverse(
                    [](tn::engine::Object3D& node, void*) { node.enableTrackedTransform(); }, nullptr);
            }
        }
#endif
        return ok(diagnostic);
    });
}

tn_status_t tn_update_matrix(tn_handle_t self, tn_diagnostic_t* diagnostic) {
    static constexpr const char* kMethod = "updateMatrix";
    crossed(kMethod);
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    // The method map is keyed by std::string: building "updateMatrix" (past wasm32's short-string
    // buffer) and walking the map each call is most of a generic invoke. One entry per thread remembers
    // the last class's method; a class binding lives as long as the registry.
    thread_local const tn::binding::ClassBinding* lastBinding = nullptr;
    thread_local const tn::binding::Method* lastMethod = nullptr;
    const tn::binding::ClassBinding& binding = bindingOf(*object);
    if (&binding != lastBinding) {
        static const std::string key(kMethod);
        const auto m = binding.methods.find(key);
        if (m == binding.methods.end())
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + ".updateMatrix()").c_str());
        lastBinding = &binding;
        lastMethod = &m->second;
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        tn::binding::Args in;
        (*lastMethod)(object->ptr.get(), in, *context);
        return ok(diagnostic);
    });
}

tn_status_t tn_get(tn_handle_t self, const char* path, tn_value_t* result, tn_diagnostic_t* diagnostic) {
    crossed(nameOf(path));
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (!path || !result) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: path or result");
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    const tn::binding::ClassBinding& binding = bindingOf(*object);
    const auto g = binding.getters.find(path);
    const auto m = binding.members.find(path);
    if (g == binding.getters.end() && m == binding.members.end())
        return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + path).c_str());
    return guarded(diagnostic, [&]() -> tn_status_t {
        void* ptr = object->ptr.get();
        const auto value = g != binding.getters.end() ? g->second(ptr) : m->second(ptr, {}, *context);
        if (value.kind == tn::binding::Value::Kind::ShaderNode)
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, "TN_TSL_NATIVE_BRIDGE: shader graph requires the node adapter");
        fromBinding(context, self, value, result);
        return ok(diagnostic);
    });
}

tn_status_t tn_set(tn_handle_t self, const char* path, const tn_value_t* value, tn_diagnostic_t* diagnostic) {
    crossed(nameOf(path));
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (!path || !value) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: path or value");
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    const auto& binding = bindingOf(*object);
    // An object written to a property is a change only when it gains an owner (the same geometry assigned every
    // frame does not); a container is not looked into; a clear counts the first time (see clearsHeldSlot).
    const OwnershipProbe probe(context, value, 1, true, true);
    if (value->kind == TN_VALUE_NULL || value->kind == TN_VALUE_UNDEFINED) {
        if (clearsHeldSlot(self, path, true)) gOwnership.fetch_add(1, std::memory_order_relaxed);
    } else if (value->kind == TN_VALUE_HANDLE || value->kind == TN_VALUE_ARRAY || value->kind == TN_VALUE_RECORD) {
        clearsHeldSlot(self, path, false);
    }
    const auto& setters = binding.setters;
    const auto st = setters.find(path);
    if (st == setters.end()) return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + path + " is not settable").c_str());
    return guarded(diagnostic, [&]() -> tn_status_t {
        if (value->kind == TN_VALUE_NUMBER) {  // the hot write: one Value on the stack, not an argument vector
            const auto number = tn::binding::Value::of(value->number);
            st->second(object->ptr.get(), number, *context);
            return ok(diagnostic);
        }
        tn::binding::Args in;
        if (!toBinding(context, value, 1, in, 0, binding.settersTakeBytes.count(path) != 0))
            return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_VALUE: bad value kind");
        st->second(object->ptr.get(), in[0], *context);
        return ok(diagnostic);
    });
}

tn_status_t tn_set_callback(tn_handle_t self, const char* name, tn_object_callback_t invoke, void* callback_context,
                            tn_release_t release, tn_diagnostic_t* diagnostic) {
    crossed(nameOf(name));
    tn_context* context = nullptr;
    tn::binding::Object* object = nullptr;
    if (!name) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ABI_NULL: name");
    if (const tn_status_t s = selfObject(self, context, object, diagnostic); s != TN_OK) return s;
    const auto& binding = classRegistry().at(object->cls);
    if (const auto event = binding.events.find(name); event != binding.events.end()) {
        if (!invoke) {
            event->second(object->ptr.get(), nullptr, *context);
            return ok(diagnostic);
        }
        std::shared_ptr<void> owner(callback_context, [release](void* c) {
            if (release) release(c);
        });
        auto callback = std::make_shared<const std::function<bool(const tn::binding::Value&, std::string&)>>(
            [invoke, owner, context, self](const tn::binding::Value& value, std::string& error) {
                if (sample.counting) ++sample.callbacks;
                tn_value_t arg{};
                fromBinding(context, self, value, &arg);
                char message[512] = {};
                if (invoke(owner.get(), &arg, 1, message, sizeof message) == TN_OK) return true;
                message[sizeof message - 1] = '\0';
                error = message[0] ? message : "the listener failed";
                return false;
            });
        event->second(object->ptr.get(), std::move(callback), *context);
        return ok(diagnostic);
    }
    const auto& callbacks = binding.callbacks;
    const auto set = callbacks.find(name);
    if (set == callbacks.end())
        return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_NATIVE_UNSUPPORTED " + object->cls + "." + name + " callback").c_str());
    if (!invoke) {
        set->second(object->ptr.get(), nullptr);  // the replaced pair is released by its owner below
        return ok(diagnostic);
    }
    // Owns the language's context: its deleter is `release`, so the pair is released exactly once,
    // whenever the last reference to the callback goes (replaced, cleared or its object destroyed).
    std::shared_ptr<void> owner(callback_context, [release](void* c) {
        if (release) release(c);
    });
    auto callback = std::make_shared<const std::function<bool(const tn::engine::RenderCallbackArgs&, std::string&)>>(
        [invoke, owner, context](const tn::engine::RenderCallbackArgs& a, std::string& error) {
            const tn_value_t args[6] = {{},
                                        context->valueOf(a.scene),
                                        context->valueOf(a.camera),
                                        context->valueOf("BufferGeometry", a.geometry),
                                        a.material ? context->valueOf(std::string(a.material->typeName()), a.material) : tn_value_t{},
                                        {}};
            char message[512] = {};
            if (invoke(owner.get(), args, 6, message, sizeof message) == TN_OK) return true;
            message[sizeof message - 1] = '\0';
            error = message[0] ? message : "the callback failed";
            return false;
        });
    set->second(object->ptr.get(), std::move(callback));
    return ok(diagnostic);
}

void tn_diagnostic_release(tn_diagnostic_t* diagnostic) {
    if (!diagnostic) return;
    std::free(diagnostic->message);
    diagnostic->message = nullptr;
    diagnostic->code = 0;
}

}  // extern "C"

extern "C" tn_status_t tn_tsl_build(tn_context_t* context, const char* operation,
                                     uint64_t a, uint64_t b, uint64_t c, double value,
                                     uint64_t* out_node, tn_diagnostic_t* diagnostic) {
    if (!context || !operation || !out_node || !std::isfinite(value))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    *out_node = 0;
    return guarded(diagnostic, [&]() -> tn_status_t {
        namespace g = tn::engine::shader::graph;
        const auto node = [&](uint64_t id) -> g::Node {
            const auto it = context->tslNodes.find(id);
            if (it == context->tslNodes.end()) throw std::runtime_error("TN_TSL_NODE_INVALID");
            return it->second;
        };
        const std::string_view op(operation);
        g::Node result;
        if (op == "float") result = g::float_(value);
        else if (op == "uv") result = g::uv();
        else if (op == "x") result = g::swizzle(node(a), "x");
        else if (op == "add") result = g::add(node(a), node(b));
        else if (op == "mul") result = g::mul(node(a), node(b));
        else if (op == "sin") result = g::sin(node(a));
        else if (op == "vec3") result = g::vec3({node(a), node(b), node(c)});
        else return report(diagnostic, TN_ERROR_UNSUPPORTED, 0,
                           ("TN_TSL_DYNAMIC_UNSUPPORTED " + std::string(op)).c_str());
        const uint64_t id = ++context->nextTslNode;
        context->tslNodes.emplace(id, std::move(result));
        *out_node = id;
        return ok(diagnostic);
    });
}

namespace {
/** tn_tsl_arg_t values as the shared table takes them; a node id must belong to this context. */
tn_status_t tslArgs(tn_context_t* context, const tn_tsl_arg_t* args, uint32_t arg_count,
                    std::vector<tn::abi::TslArg>& converted, tn_diagnostic_t* diagnostic) {
    const auto node = [&](uint64_t id) {
        const auto it = context->tslNodes.find(id);
        if (it == context->tslNodes.end()) throw std::runtime_error("TN_TSL_NODE_INVALID");
        return it->second;
    };
    converted.reserve(arg_count);
    for (uint32_t i = 0; i < arg_count; ++i) {
        const tn_tsl_arg_t& a = args[i];
        switch (a.kind) {
            case TN_TSL_ARG_NODE: converted.push_back(tn::abi::TslArg::of(node(a.node))); break;
            case TN_TSL_ARG_NUMBER: converted.push_back(tn::abi::TslArg::of(a.number)); break;
            case TN_TSL_ARG_STRING: converted.push_back(tn::abi::TslArg::of(std::string(a.text ? a.text : ""))); break;
            case TN_TSL_ARG_NAMED: converted.push_back(tn::abi::TslArg::named(a.text ? a.text : "")); break;
            case TN_TSL_ARG_RGB: converted.push_back(tn::abi::TslArg::rgbOf(a.numbers[0], a.numbers[1], a.numbers[2])); break;
            case TN_TSL_ARG_VECTOR:
                if (a.reserved < 2 || a.reserved > 4) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT lanes");
                converted.push_back(tn::abi::TslArg::vectorOf(static_cast<uint8_t>(a.reserved), a.numbers));
                break;
            case TN_TSL_ARG_OTHER: converted.push_back(tn::abi::TslArg::other()); break;
            case TN_TSL_ARG_HANDLE: {
                tn_handle_t h{};
                std::memcpy(&h, &a.reserved, 4);
                std::memcpy(reinterpret_cast<char*>(&h) + 4, &a.node, 8);
                const tn::binding::Object* o = context->object(h);
                if (!o) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT handle");
                converted.push_back(tn::abi::TslArg::objectOf(o->cls, o->ptr));
                break;
            }
            default: return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT kind");
        }
    }
    return TN_OK;
}
}  // namespace

extern "C" tn_status_t tn_tsl_call(tn_context_t* context, const char* name, const uint64_t* receiver,
                                    const tn_tsl_arg_t* args, uint32_t arg_count, uint64_t* out_node,
                                    tn_diagnostic_t* diagnostic) {
    if (!context || !name || !out_node || (arg_count && !args))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    *out_node = 0;
    return guarded(diagnostic, [&]() -> tn_status_t {
        const auto node = [&](uint64_t id) {
            const auto it = context->tslNodes.find(id);
            if (it == context->tslNodes.end()) throw std::runtime_error("TN_TSL_NODE_INVALID");
            return it->second;
        };
        std::vector<tn::abi::TslArg> converted;
        if (const tn_status_t s = tslArgs(context, args, arg_count, converted, diagnostic); s != TN_OK) return s;
        const tn::abi::TslArg self = receiver ? tn::abi::TslArg::of(node(*receiver)) : tn::abi::TslArg{};
        tn::engine::shader::graph::Node result;
        if (context->tslScopes.call(name, receiver ? &self : nullptr, converted, result)) {
            if (!result) return ok(diagnostic);  // scope:open makes no node
        } else if (!(result = tn::abi::tslCall(name, receiver ? &self : nullptr, converted, context->tslSerial)))
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, ("TN_TSL_DYNAMIC_UNSUPPORTED " + std::string(name)).c_str());
        const uint64_t id = ++context->nextTslNode;
        context->tslNodes.emplace(id, std::move(result));
        *out_node = id;
        return ok(diagnostic);
    });
}

extern "C" tn_status_t tn_tsl_effect_parameter(tn_context_t* context, const uint64_t* node, const char* name,
                                               const double* value, double* out, tn_diagnostic_t* diagnostic) {
    if (!context || !node || !name || !out || !context->tslNodes.contains(*node))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    return guarded(diagnostic, [&]() -> tn_status_t {
        *out = tn::abi::tslEffectParameter(context->tslNodes.at(*node), name, value);
        return ok(diagnostic);
    });
}


extern "C" tn_status_t tn_tsl_set_uniform(tn_context_t* context, const uint64_t* node, const double* values,
                                           uint32_t count, tn_diagnostic_t* diagnostic) {
    if (!context || !node || (count && !values) || !context->tslNodes.contains(*node))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    return guarded(diagnostic, [&]() -> tn_status_t {
        tn::abi::tslSetUniform(context->tslNodes.at(*node), values, count);
        return ok(diagnostic);
    });
}

// PRD-828: one sync's changed uniforms in one call. Every id is checked before any write, so a stale id writes
// nothing; a refused value stops the batch there, with the writes before it applied.
extern "C" tn_status_t tn_tsl_set_uniforms(tn_context_t* context, const uint64_t* nodes, const uint32_t* lane_counts,
                                            const double* lanes, uint32_t count, tn_diagnostic_t* diagnostic) {
    if (!context || (count && (!nodes || !lane_counts || !lanes)))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    for (uint32_t i = 0; i < count; ++i)
        if (!context->tslNodes.contains(nodes[i])) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    return guarded(diagnostic, [&]() -> tn_status_t {
        for (uint32_t i = 0, at = 0; i < count; at += lane_counts[i++])
            tn::abi::tslSetUniform(context->tslNodes.at(nodes[i]), lanes + at, lane_counts[i]);
        return ok(diagnostic);
    });
}

extern "C" tn_status_t tn_tsl_reads(tn_context_t* context, const tn_handle_t* root, const uint64_t* kernels,
                                     uint32_t kernel_count, const uint64_t* candidates, uint32_t candidate_count,
                                     uint32_t* out, uint32_t* count, tn_diagnostic_t* diagnostic) {
    if (!context || !count || (kernel_count && !kernels) || (candidate_count && (!candidates || !out)))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    for (uint32_t i = 0; i < kernel_count; ++i)
        if (!context->tslNodes.contains(kernels[i])) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    for (uint32_t i = 0; i < candidate_count; ++i)
        if (!context->tslNodes.contains(candidates[i])) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    const tn::engine::Object3D* drawn = nullptr;
    if (root) {
        const tn::binding::Object* object = root->context == context->objects.context() ? context->object(*root) : nullptr;
        if (!object || !tn::binding::isObject3DClass(object->cls))
            return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_TSL_READS_ROOT");
        drawn = static_cast<const tn::engine::Object3D*>(object->ptr.get());
    }
    return guarded(diagnostic, [&]() -> tn_status_t {
        namespace g = tn::engine::shader::graph;
        std::unordered_set<const g::NodeData*> read;
        const auto take = [&](const g::Node& graph) {
            if (graph) for (const g::Node& uniform : g::uniformList(graph)) read.insert(uniform.get());
        };
        for (uint32_t i = 0; i < kernel_count; ++i) take(context->tslNodes.at(kernels[i]));
        const auto materials = [&](const tn::engine::Material* material) {
            if (material) material->nodes.forEachGraph(take);
        };
        const std::function<void(const tn::engine::Object3D&)> walk = [&](const tn::engine::Object3D& object) {
            if (const auto* mesh = dynamic_cast<const tn::engine::Mesh*>(&object)) {
                materials(mesh->material.get());
                for (const auto& each : mesh->materials) materials(each.get());
            }
            for (const tn::engine::Object3D* child : object.children) walk(*child);
        };
        if (drawn) walk(*drawn);
        *count = 0;
        for (uint32_t i = 0; i < candidate_count; ++i)
            if (read.contains(context->tslNodes.at(candidates[i]).get())) out[(*count)++] = i;
        return ok(diagnostic);
    });
}

extern "C" tn_status_t tn_tsl_release(tn_context_t* context, uint64_t node, tn_diagnostic_t* diagnostic) {
    if (!context || context->tslNodes.erase(node) != 1)
        return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_TSL_NODE_INVALID");
    return ok(diagnostic);
}

extern "C" tn_status_t tn_tsl_set(tn_context_t* context, tn_handle_t material, const char* path,
                                   uint64_t node, tn_diagnostic_t* diagnostic) {
    // Node 0 clears a slot (a removed mrt() output); every real node id is above 0.
    if (!context || material.context != context->objects.context() || !path || (node && !context->tslNodes.contains(node)))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_TSL_ARGUMENT");
    return guarded(diagnostic, [&]() -> tn_status_t {
        tn::abi::setShaderNode(material, path, node ? context->tslNodes.at(node) : tn::engine::shader::graph::Node{});
        return ok(diagnostic);
    });
}

static tn_status_t writeWgsl(const char* path, const std::string& code, tn_diagnostic_t* diagnostic) {
    std::ofstream file(path);
    file << code;
    file.close();
    if (!file) return report(diagnostic, TN_ERROR_INVALID_STATE, 0, "TN_TSL_WGSL_WRITE_FAILED");
    return ok(diagnostic);
}

extern "C" tn_status_t tn_tsl_compile_compute(tn_context_t* context, uint64_t id, const char* wgsl_path,
                                              tn_diagnostic_t* diagnostic) {
    return guarded(diagnostic, [&]() -> tn_status_t {
        namespace s = tn::engine::shader;
        const auto node = tn::abi::tslNode(context, id);
        if (!node || node->kind != s::graph::Kind::Compute)
            return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_COMPUTE_NODE");
        const auto program = s::graph::computeProgram(node);
        const auto module = s::WgslEmitter::emit(*program);
        if (!module.ok()) return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, "TN_COMPUTE_PROGRAM");
        return wgsl_path && *wgsl_path ? writeWgsl(wgsl_path, module.code, diagnostic) : ok(diagnostic);
    });
}

extern "C" tn_status_t tn_tsl_compile(tn_handle_t material, const char* wgsl_path, tn_diagnostic_t* diagnostic) {
    return guarded(diagnostic, [&]() -> tn_status_t {
        namespace s = tn::engine::shader;
        s::VertexVariant variant;
        const auto* object = tn::abi::objectOf(material);
        const bool lambert = object && object->cls == "MeshLambertNodeMaterial";
        const bool phong = object && object->cls == "MeshPhongNodeMaterial";
        if (object && object->cls == "LineBasicNodeMaterial") {
            const auto& surface = *static_cast<const tn::engine::Material*>(object->ptr.get());
            if (const auto* slot = surface.unsupportedGraph())
                return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, slot);
            const auto& nodes = surface.nodes;
            auto& pass = variant.nodes;
            pass.positionNode = nodes.positionNode;
            pass.vertexNode = nodes.vertexNode;
            pass.fragmentNode = nodes.fragmentNode;
            pass.depthNode = nodes.depthNode;
            pass.mrt = nodes.mrt;
            // buildBasic calls nodeDiffuseColor even when the final fragment is overridden.
            pass.colorNode = nodes.colorNode;
            pass.opacityNode = nodes.opacityNode;
            if (!pass.fragmentNode) {
                pass.maskNode = nodes.maskNode;
                pass.alphaTestNode = nodes.alphaTestNode;
            }
        } else if (lambert || phong) {
            // Compile only graph inputs consumed by this pass. Shadow overrides,
            // light selection and slots inherited from a PBR copy are not color graphs.
            const auto& surface = *static_cast<const tn::engine::Material*>(object->ptr.get());
            const auto& nodes = surface.nodes;
            variant.unlit = s::unlitDiffuse(surface.lights, nodes.lightsNode);
            auto& pass = variant.nodes;
            pass.positionNode = nodes.positionNode;
            pass.vertexNode = nodes.vertexNode;
            pass.fragmentNode = nodes.fragmentNode;
            pass.depthNode = nodes.depthNode;
            pass.mrt = nodes.mrt;
            pass.colorNode = nodes.colorNode;
            pass.opacityNode = nodes.opacityNode;
            if (!pass.fragmentNode) {
                pass.emissiveNode = nodes.emissiveNode;
                if (!variant.unlit) {
                    pass.normalNode = nodes.normalNode;
                    pass.aoNode = nodes.aoNode;
                    if (surface.lights) {
                        pass.lightMapNode = nodes.lightMapNode;
                        variant.combine = s::litCombine(surface.combine);
                        if (variant.combine != s::LitCombine::Unsupported) pass.envNode = nodes.envNode;
                    }
                }
                if (phong && !variant.unlit) {
                    pass.shininessNode = nodes.shininessNode;
                    pass.specularNode = nodes.specularNode;
                }
                pass.backdropNode = nodes.backdropNode;
                if (pass.backdropNode) pass.backdropAlphaNode = nodes.backdropAlphaNode;
                pass.outputNode = nodes.outputNode;
                pass.maskNode = nodes.maskNode;
                pass.alphaTestNode = nodes.alphaTestNode;
            }
        } else {
            variant.nodes.colorNode = tn::abi::shaderNode(material, "colorNode");
        }
        if (variant.nodes == s::MaterialNodes{})
            return report(diagnostic, TN_ERROR_INVALID_STATE, 0, "TN_TSL_GRAPH_MISSING");
        // As in RenderDatabase, a fragment override supplies the entire output.
        const auto programs = variant.nodes.fragmentNode ? s::buildBasic(variant)
                            : lambert ? s::buildLambert(variant)
                            : phong ? s::buildPhong(variant) : s::buildBasic(variant);
        const auto vertex = s::WgslEmitter::emit(programs.vertex);
        const auto fragment = s::WgslEmitter::emit(programs.fragment, 1);
        if (!programs.diagnostics.empty() || !vertex.ok() || !fragment.ok())
            return report(diagnostic, TN_ERROR_UNSUPPORTED, 0, "TN_TSL_DYNAMIC_UNSUPPORTED graph lowering");
        if (wgsl_path && *wgsl_path) return writeWgsl(wgsl_path, vertex.code + "\n" + fragment.code, diagnostic);
        return ok(diagnostic);
    });
}

// A JS back end that shares the engine's memory (the Wasm one) answers three's `attribute.array`
// with a typed array over the attribute's own storage, so an element write is a write to the
// attribute. The view leases the store, so it cannot reallocate under the view, until
// tnw_attribute_view_release. out[0] is the data address, out[1] the element count, out[2] the
// view tag (Scalar or 8 for Uint8ClampedArray) and out[3] the store's write count. The view itself
// leaves that count unchanged. The result is the lease (0: not an attribute).
extern "C" uintptr_t tnw_attribute_view(const tn_handle_t* attribute, uint64_t* out) {
    tn::binding::Object* object = attribute ? tn::abi::objectOf(*attribute) : nullptr;
    if (object == nullptr || out == nullptr) return 0;
    const std::string& cls = object->cls;
    if (cls != "BufferAttribute" && cls != "Float32BufferAttribute" && cls != "Uint16BufferAttribute" &&
        cls != "Uint32BufferAttribute" && cls != "InstancedBufferAttribute")
        return 0;
    auto store = static_cast<tn::engine::BufferAttribute*>(object->ptr.get())->store;
    store->acquireLease();
    out[0] = reinterpret_cast<uintptr_t>(std::as_const(*store).data());
    out[1] = store->count();
    out[2] = store->clamped() ? 8 : static_cast<uint64_t>(store->scalar());
    out[3] = store->writes();
    return reinterpret_cast<uintptr_t>(new std::shared_ptr<tn::engine::BufferStore>(std::move(store)));
}

extern "C" void tnw_attribute_view_release(uintptr_t lease) {
    auto* store = reinterpret_cast<std::shared_ptr<tn::engine::BufferStore>*>(lease);
    if (store == nullptr) return;
    (*store)->releaseLease();
    delete store;
}

namespace {
uint32_t (*pullTrampoline)(uintptr_t key, uintptr_t data, uint32_t count, uint32_t scalar) = nullptr;
void (*forgetTrampoline)(uintptr_t key) = nullptr;
}  // namespace

// The JS side keeps its own copy of `attribute.array` and defers writing it back: the store calls
// `pull` (key, data address, element count, Scalar; answers the elements it wrote) before the
// engine next reads or writes its bytes, so a copy the engine does not read never crosses, and
// `forget` (key) when the store dies still deferred. The result is the store's key (0: not an
// attribute).
extern "C" uintptr_t tnw_attribute_defer(const tn_handle_t* attribute, uintptr_t pull, uintptr_t forget) {
    tn::binding::Object* object = attribute ? tn::abi::objectOf(*attribute) : nullptr;
    if (object == nullptr || pull == 0 || forget == 0) return 0;
    const std::string& cls = object->cls;
    if (cls != "BufferAttribute" && cls != "Float32BufferAttribute" && cls != "Uint16BufferAttribute" &&
        cls != "Uint32BufferAttribute" && cls != "InstancedBufferAttribute")
        return 0;
    pullTrampoline = reinterpret_cast<decltype(pullTrampoline)>(pull);
    forgetTrampoline = reinterpret_cast<decltype(forgetTrampoline)>(forget);
    tn::engine::BufferStore::pullHook = [](const tn::engine::BufferStore& store, std::byte* data) -> uint64_t {
        return pullTrampoline(reinterpret_cast<uintptr_t>(&store), reinterpret_cast<uintptr_t>(data),
                       static_cast<uint32_t>(store.count()), static_cast<uint32_t>(store.scalar()));
    };
    tn::engine::BufferStore::forgetHook = [](const tn::engine::BufferStore& store) {
        forgetTrampoline(reinterpret_cast<uintptr_t>(&store));
    };
    auto& store = static_cast<tn::engine::BufferAttribute*>(object->ptr.get())->store;
    store->defer();
    return reinterpret_cast<uintptr_t>(store.get());
}

// PRD-828: one call a frame advances a batch of animation rigs (include/threenative/abi/tn_anim.h).
// The loop this replaces read and wrote engine state per rig and per action, which the stress lab
// measured at 1,323 crossings a frame; the same work runs here over one span.
extern "C" tn_status_t tn_anim_tick(tn_context_t* context, const tn_handle_t* handles, const double* rigs,
                                    uint32_t count, double* status, tn_diagnostic_t* diagnostic) {
    if (!context || (count && (!handles || !rigs || !status)))
        return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ANIM_ARGUMENT");
    return guarded(diagnostic, [&]() -> tn_status_t {
        namespace animation = tn::engine::animation;
        std::vector<animation::TickRig> batch;
        batch.reserve(count);
        for (uint32_t i = 0; i < count; i++) {
            const tn_handle_t* trio = handles + i * 3;
            tn::binding::Object* mix = tn::abi::objectOf(trio[TN_ANIM_MIXER]);
            if (mix == nullptr || mix->cls != "AnimationMixer")
                return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_ANIM_MIXER_INVALID");
            animation::TickRig rig;
            rig.mixer = static_cast<animation::AnimationMixer*>(mix->ptr.get());
            const double* values = rigs + i * TN_ANIM_RIG_VALUES;
            // The flags word says which of the two optional handles are real: a rig without an action
            // or a stride body leaves its mixer's handle in that slot (a null handle would alias).
            const uint32_t flags = static_cast<uint32_t>(values[4]);
            if ((flags & TN_ANIM_RIG_ACTION) != 0) {
                tn::binding::Object* act = tn::abi::objectOf(trio[TN_ANIM_ACTION]);
                if (act == nullptr || act->cls != "AnimationAction")
                    return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_ANIM_ACTION_INVALID");
                rig.action = static_cast<animation::AnimationAction*>(act->ptr.get());
            }
            if ((flags & TN_ANIM_RIG_BODY) != 0) {
                tn::binding::Object* root = tn::abi::objectOf(trio[TN_ANIM_STRIDE_ROOT]);
                if (root == nullptr)
                    return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_ANIM_STRIDE_ROOT_INVALID");
                rig.strideRoot = static_cast<tn::engine::Object3D*>(root->ptr.get());
            }
            rig.dt = values[0];
            rig.elapsed = values[1];
            rig.clipGroundSpeed = values[2];
            rig.lastRate = values[3];
            rig.strideSync = (flags & TN_ANIM_RIG_STRIDE_SYNC) != 0;
            rig.stepMixer = (flags & TN_ANIM_RIG_STEP) != 0;
            rig.reset = (flags & TN_ANIM_RIG_RESET) != 0;
            batch.push_back(rig);
        }
        std::vector<animation::TickStatus> result;
        // PRD-875 Phase 1: the tick's own cost, so the sizing gate reads a number instead of a profile.
        const bool tickTimed = waste::debugEnabled().load(std::memory_order_relaxed);
        const auto tickBegan = tickTimed ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        context->animBatch.run(batch, result);
        if (tickTimed)
            waste::debugAdd(waste::counters().animationTickMicros,
                            static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
                                std::chrono::steady_clock::now() - tickBegan).count()));
        for (uint32_t i = 0; i < count; i++) {
            double* out = status + i * 3;
            out[0] = result[i].strideRate;
            out[1] = result[i].groundSpeed;
            out[2] = (result[i].finished ? double(TN_ANIM_STATUS_FINISHED) : 0.0) +
                     (result[i].changed ? double(TN_ANIM_STATUS_CHANGED) : 0.0);
        }
        return ok(diagnostic);
    });
}

// One call poses a crowd whose clip times the game owns (include/threenative/abi/tn_anim.h).
extern "C" tn_status_t tn_anim_pose(tn_context_t* context, const tn_handle_t* mixers, uint32_t count, double delta,
                                    tn_diagnostic_t* diagnostic) {
    if (!context || (count && !mixers)) return report(diagnostic, TN_ERROR_INVALID_ARGUMENT, 0, "TN_ANIM_ARGUMENT");
    return guarded(diagnostic, [&]() -> tn_status_t {
        namespace animation = tn::engine::animation;
        std::vector<animation::AnimationMixer*> rigs;
        rigs.reserve(count);
        for (uint32_t i = 0; i < count; i++) {
            tn::binding::Object* object = tn::abi::objectOf(mixers[i]);
            if (object == nullptr || object->cls != "AnimationMixer")
                return report(diagnostic, TN_ERROR_INVALID_HANDLE, 0, "TN_ANIM_MIXER_INVALID");
            rigs.push_back(static_cast<animation::AnimationMixer*>(object->ptr.get()));
        }
        animation::poseMixers(rigs, delta);
        return ok(diagnostic);
    });
}
