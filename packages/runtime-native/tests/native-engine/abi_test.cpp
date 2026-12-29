#include "check.h"
#include "threenative/abi/tn_abi.h"
#include "threenative/abi/tn_tsl.h"
#include "engine/abi/abi_internal.h"
#include "engine/shader/graph/graph.h"
#include "engine/shader/standard.h"
#include "engine/shader/wgsl.h"
#include "engine/shader/tsl/tsl.h"
#include "engine/abi/pooled_shared.h"
#include "engine/abi/bindings.h"
#include "engine/abi/tsl_call.h"
#include "engine/shader/graph/post_effects.h"
#include "engine/shader/graph/serialized.h"
#include "engine/shader/output.h"
#include "engine/shader/sprite.h"
#include "engine/shader/package.h"
#include "engine/animation/mixer.h"
#include "engine/animation/skinning/skeleton.h"
#include "engine/scene/object3d.h"
#include "engine/scene/texture.h"
#include "engine/renderer/projection/plan.h"
#include "engine/scene/render_target.h"
#include "engine/scene/nodes.h"
#include "engine/scene/lights.h"
#include "engine/scene/camera.h"
#include "engine/scene/geometry.h"
#include "engine/scene/geometries.h"
#include "engine/scene/projected_cull.h"
#include "engine/scene/sprite_batch.h"
#include "engine/foundation/job_pool.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/raycaster.h"
#include "engine/renderer/lod/instanced_lod.h"
#include "engine/renderer/lod/model_lod.h"

#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <cstdlib>
#include <chrono>
#include <cmath>
#include <limits>
#include <cstring>
#include <map>
#include <new>

#include <cstdio>
#include <cstring>
#include <string>
#include <stdexcept>

static std::atomic<std::size_t> allocations = 0;  // job-pool workers allocate too
void* operator new(std::size_t bytes) {
    ++allocations;
    if (void* memory = std::malloc(bytes ? bytes : 1)) return memory;
    throw std::bad_alloc();
}
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t) noexcept { std::free(memory); }
// The library's temporary buffers (std::stable_sort) come from nothrow new and go to the delete above.
// ASan replaces nothrow new on its own, so it has to be replaced here too, or the pair mismatches.
void* operator new(std::size_t bytes, const std::nothrow_t&) noexcept {
    try { return ::operator new(bytes); } catch (...) { return nullptr; }
}

namespace tn::binding {
// How many times the matrix walk's node count was recounted (bindings_scene.cpp).
}  // namespace tn::binding

extern "C" uintptr_t tnw_attribute_view(const tn_handle_t* attribute, uint64_t* out);
extern "C" void tnw_attribute_view_release(uintptr_t lease);
extern "C" uintptr_t tnw_attribute_defer(const tn_handle_t* attribute, uintptr_t pull, uintptr_t forget);

namespace {

struct Diag {
    tn_diagnostic_t value{nullptr, 0};
    ~Diag() { tn_diagnostic_release(&value); }
    std::string message() const { return value.message ? value.message : ""; }
};

// A name longer than a small string (15 characters) allocated once for each table it was looked up in.
void named_read_allocates_nothing() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* context = nullptr;
    Diag d;
    CHECK(tn_context_create(&context, &own, &d.value) == TN_OK);
    tn_handle_t mesh{};
    CHECK(tn_construct(context, "Mesh", nullptr, 0, &mesh, &d.value) == TN_OK);
    tn_value_t value{};
    CHECK(tn_get(mesh, "matrixWorldAutoUpdate", &value, &d.value) == TN_OK);
    const std::size_t before = allocations;
    CHECK(tn_get(mesh, "matrixWorldAutoUpdate", &value, &d.value) == TN_OK);
    CHECK(allocations == before);
    // A reentrant invocation also needs its own warm argument capacity.
    struct Probe { tn_handle_t a{}, b{}; size_t calls = 0, allocated = 0; } probe;
    CHECK(tn_construct(context, "Vector3", nullptr, 0, &probe.a, &d.value) == TN_OK);
    CHECK(tn_construct(context, "Vector3", nullptr, 0, &probe.b, &d.value) == TN_OK);
    tn_handle_t parent{};
    CHECK(tn_construct(context, "Group", nullptr, 0, &parent, &d.value) == TN_OK);
    auto nested = [](void* data, const tn_value_t*, uint32_t, char*, uint32_t) -> tn_status_t {
        auto& p = *static_cast<Probe*>(data);
        tn_value_t xyz[3]{}, other{}, result{};
        for (auto& lane : xyz) lane.kind = TN_VALUE_NUMBER;
        other.kind = TN_VALUE_HANDLE;
        other.handle = p.b;
        float lanes[] = {-1, 2, 3, 4, -1};
        tn_value_t slice{};
        slice.kind = TN_VALUE_BYTES;
        slice.text = "Float32Array";
        slice.bytes = lanes + 1;
        slice.count = 3;
        const size_t start = allocations;
        if (tn_invoke(p.a, "fromArray", &slice, 1, &result, nullptr) != TN_OK ||
            tn_invoke(p.a, "set", xyz, 3, &result, nullptr) != TN_OK ||
            tn_invoke(p.a, "add", &other, 1, &result, nullptr) != TN_OK) return TN_ERROR_INVALID_STATE;
        p.allocated = allocations - start;
        ++p.calls;
        return TN_OK;
    };
    CHECK(tn_set_callback(mesh, "added", nested, &probe, nullptr, &d.value) == TN_OK);
    tn_value_t child{};
    child.kind = TN_VALUE_HANDLE;
    child.handle = mesh;
    for (int repeat = 0; repeat < 2; ++repeat) {
        CHECK(tn_invoke(parent, "add", &child, 1, &value, &d.value) == TN_OK);
        CHECK(tn_invoke(parent, "remove", &child, 1, &value, &d.value) == TN_OK);
    }
    CHECK(probe.calls == 2);
#ifdef __EMSCRIPTEN__
    CHECK(probe.allocated <= 3);  // the typed slots are native only: the slice's list and the reference's text
#else
    CHECK(probe.allocated == 0);
#endif
    CHECK(tn_context_destroy(context, &d.value) == TN_OK);
}

void version() {
    const tn_version_info_t own = tn_engine_version();
    {
        Diag d;
        tn_version_info_t engine{};
        CHECK(tn_version_handshake(&own, &engine, &d.value) == TN_OK);
        CHECK(std::memcmp(&engine, &own, sizeof own) == 0);
        CHECK(d.value.message == nullptr);
    }
    struct Case {
        void (*mutate)(tn_version_info_t&);
        uint32_t code;
        const char* name;
    };
    const Case cases[] = {
        {[](tn_version_info_t& v) { v.engine_abi += 1; }, TN_DIAG_ENGINE_ABI_MISMATCH, "TN_DIAG_ENGINE_ABI_MISMATCH"},
        {[](tn_version_info_t& v) { v.compatibility_contract += 1; }, TN_DIAG_CONTRACT_MISMATCH, "TN_DIAG_CONTRACT_MISMATCH"},
        {[](tn_version_info_t& v) { v.scene += 1; }, TN_DIAG_SCENE_MISMATCH, "TN_DIAG_SCENE_MISMATCH"},
        {[](tn_version_info_t& v) { v.shader_package += 1; }, TN_DIAG_SHADER_PACKAGE_MISMATCH, "TN_DIAG_SHADER_PACKAGE_MISMATCH"},
        {[](tn_version_info_t& v) { v.capability_digest ^= 1; }, TN_DIAG_CAPABILITY_MISMATCH, "TN_DIAG_CAPABILITY_MISMATCH"},
        {[](tn_version_info_t& v) { v.capability_count += 1; }, TN_DIAG_CAPABILITY_MISMATCH, "TN_DIAG_CAPABILITY_MISMATCH"},
        // Two fields differ: the first in the documented order is the one named.
        {[](tn_version_info_t& v) { v.scene += 1; v.engine_abi += 1; }, TN_DIAG_ENGINE_ABI_MISMATCH, "TN_DIAG_ENGINE_ABI_MISMATCH"},
    };
    for (const Case& c : cases) {
        tn_version_info_t module = own;
        c.mutate(module);
        Diag d;
        CHECK(tn_version_handshake(&module, nullptr, &d.value) == TN_ERROR_VERSION_MISMATCH);
        CHECK(d.value.code == c.code);
        CHECK(d.message().rfind(c.name, 0) == 0);
        // Rejected before start: no context exists for a mismatched module.
        tn_context_t* context = reinterpret_cast<tn_context_t*>(1);
        Diag d2;
        CHECK(tn_context_create(&context, &module, &d2.value) == TN_ERROR_VERSION_MISMATCH);
        CHECK(context == nullptr);
        CHECK(d2.value.code == c.code);
    }
}

void handles() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* a = nullptr;
    tn_context_t* b = nullptr;
    Diag d;
    CHECK(tn_context_create(&a, &own, &d.value) == TN_OK);
    CHECK(tn_context_create(&b, &own, &d.value) == TN_OK);
    CHECK(tn_type_id("Mesh") != 0);
    CHECK(tn_type_id("Mesh") != tn_type_id("Scene"));
    CHECK(tn_type_id("NotAThreeClass") == 0);
    CHECK(tn_type_id(nullptr) == 0);

    tn_handle_t mesh{};
    CHECK(tn_object_create(a, tn_type_id("Mesh"), &mesh, &d.value) == TN_OK);
    tn_handle_t forged = mesh;
    forged.type = tn_type_id("Scene");
    CHECK(tn_object_release(forged, &d.value) == TN_ERROR_WRONG_TYPE);
    tn_handle_t foreign = mesh;
    foreign.context = 999;
    CHECK(tn_object_release(foreign, &d.value) == TN_ERROR_INVALID_HANDLE);
    tn_handle_t outOfRange = mesh;
    outOfRange.index = 1u << 30;
    CHECK(tn_object_release(outOfRange, &d.value) == TN_ERROR_INVALID_HANDLE);
    CHECK(tn_object_release(mesh, &d.value) == TN_OK);
    CHECK(tn_object_release(mesh, &d.value) == TN_ERROR_STALE_HANDLE);   // stale generation
    tn_handle_t again{};
    CHECK(tn_object_create(a, tn_type_id("Mesh"), &again, &d.value) == TN_OK);
    CHECK(again.index == mesh.index && again.generation != mesh.generation);
    CHECK(tn_object_release(mesh, &d.value) == TN_ERROR_STALE_HANDLE);   // the old handle never reaches the new object
    CHECK(tn_object_create(a, 0, &again, &d.value) == TN_ERROR_WRONG_TYPE);
    CHECK(tn_object_create(a, 0xffff, &again, &d.value) == TN_ERROR_WRONG_TYPE);

    tn_handle_t inB{};
    CHECK(tn_object_create(b, tn_type_id("Scene"), &inB, &d.value) == TN_OK);
    CHECK(tn_context_destroy(b, &d.value) == TN_OK);
    CHECK(tn_object_release(inB, &d.value) == TN_ERROR_INVALID_HANDLE);   // its context is gone
    CHECK(tn_context_destroy(b, &d.value) == TN_ERROR_INVALID_STATE);     // destroyed twice: refused, not touched
    CHECK(tn_object_create(b, tn_type_id("Mesh"), &inB, &d.value) == TN_ERROR_INVALID_STATE);
    CHECK(tn_context_destroy(a, &d.value) == TN_OK);
    tn_diagnostic_t zero{nullptr, 0};
    tn_diagnostic_release(&zero);
    tn_diagnostic_release(nullptr);
}

tn_value_t num(double n) {
    tn_value_t v{};
    v.kind = TN_VALUE_NUMBER;
    v.number = n;
    return v;
}
tn_value_t ref(tn_handle_t h) {
    tn_value_t v{};
    v.kind = TN_VALUE_HANDLE;
    v.handle = h;
    return v;
}
tn_value_t boolean(bool b) {
    tn_value_t v{};
    v.kind = TN_VALUE_BOOL;
    v.boolean = b ? 1 : 0;
    return v;
}
std::string text(const tn_value_t& v) { return std::string(v.text, v.count); }
bool same(tn_handle_t a, tn_handle_t b) { return a.type == b.type && a.index == b.index && a.generation == b.generation; }

void custom_shadow_materials() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t out{}, missing{}, empty{};
    missing.kind = TN_VALUE_UNDEFINED;
    empty.kind = TN_VALUE_NULL;
    const char* depth = "customDepthMaterial";
    const char* distance = "customDistanceMaterial";
    for (const char* cls : {"Object3D", "Mesh"}) {
        tn_handle_t src{}, dst{}, standard{}, sprite{};
        CHECK(tn_construct(ctx, cls, nullptr, 0, &src, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, cls, nullptr, 0, &dst, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "MeshStandardMaterial", nullptr, 0, &standard, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "SpriteNodeMaterial", nullptr, 0, &sprite, &d.value) == TN_OK);
        const auto first = ref(standard), second = ref(sprite), source = ref(src);
        for (const char* key : {depth, distance})
            CHECK(tn_get(src, key, &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_set(src, depth, &first, &d.value) == TN_OK);
        CHECK(tn_set(src, distance, &second, &d.value) == TN_OK);
        CHECK(tn_set(src, depth, &source, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_get(src, depth, &out, &d.value) == TN_OK && same(out.handle, standard));
        CHECK(tn_get(src, distance, &out, &d.value) == TN_OK && same(out.handle, sprite));
        CHECK(tn_set(dst, depth, &second, &d.value) == TN_OK);
        CHECK(tn_set(dst, distance, &empty, &d.value) == TN_OK);
        CHECK(tn_invoke(dst, "copy", &source, 1, &out, &d.value) == TN_OK && same(out.handle, dst));
        CHECK(tn_get(dst, depth, &out, &d.value) == TN_OK && same(out.handle, sprite));
        CHECK(tn_get(dst, distance, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
        CHECK(tn_invoke(src, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        const auto clone = out.handle;
        for (const char* key : {depth, distance})
            CHECK(tn_get(clone, key, &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);

        // After the original handles go away each member must restore the concrete material class.
        CHECK(tn_object_release(standard, &d.value) == TN_OK);
        CHECK(tn_object_release(sprite, &d.value) == TN_OK);
        for (const auto& [key, type] : {std::pair{depth, standard.type}, std::pair{distance, sprite.type}}) {
            CHECK(tn_get(src, key, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE && out.handle.type == type);
            const auto retained = out.handle;
            CHECK(tn_set(src, key, &empty, &d.value) == TN_OK);
            CHECK(tn_get(src, key, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
            CHECK(tn_set(src, key, &missing, &d.value) == TN_OK);
            CHECK(tn_get(src, key, &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
            CHECK(tn_get(retained, "opacity", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER && out.number == 1);
        }
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// The generic calls drive the same registry the differential fixtures prove.
void generic() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    const tn_value_t xyz[3] = {num(1), num(2), num(3)};
    tn_handle_t v{};
    CHECK(tn_construct(ctx, "Vector3", xyz, 3, &v, &d.value) == TN_OK);
    CHECK(v.type == tn_type_id("Vector3"));

    tn_handle_t m{};
    CHECK(tn_construct(ctx, "Matrix4", nullptr, 0, &m, &d.value) == TN_OK);
    tn_value_t result{};
    const tn_value_t offset[3] = {num(10), num(0), num(-5)};
    CHECK(tn_invoke(m, "makeTranslation", offset, 3, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_HANDLE && same(result.handle, m));         // chaining returns self

    // The caller can reuse the name buffer. A cached dispatch must match both name and class.
    char method[] = "makeTranslation";
    CHECK(tn_invoke(m, method, offset, 3, &result, &d.value) == TN_OK);
    std::strcpy(method, "makeScale");
    CHECK(tn_invoke(m, method, xyz, 3, &result, &d.value) == TN_OK);
    CHECK(tn_get(m, "elements", &result, &d.value) == TN_OK && result.numbers[5] == 2);
    {
        Diag wrongClass;
        CHECK(tn_invoke(v, method, xyz, 3, &result, &wrongClass.value) == TN_ERROR_UNSUPPORTED);
    }
    CHECK(tn_invoke(m, "makeTranslation", offset, 3, &result, &d.value) == TN_OK);

    const tn_value_t byMatrix[1] = {ref(m)};
    CHECK(tn_invoke(v, "applyMatrix4", byMatrix, 1, &result, &d.value) == TN_OK);
    CHECK(tn_get(v, "x", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBER && result.number == 11);
    CHECK(tn_get(v, "z", &result, &d.value) == TN_OK && result.number == -2);

    const tn_value_t seven = num(7);
    CHECK(tn_set(v, "y", &seven, &d.value) == TN_OK);
    CHECK(tn_get(v, "y", &result, &d.value) == TN_OK && result.number == 7);

    CHECK(tn_get(m, "elements", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBERS && result.count == 16 && result.numbers[12] == 10);

    CHECK(tn_invoke(v, "clone", nullptr, 0, &result, &d.value) == TN_OK);  // a new object, a new handle
    CHECK(result.kind == TN_VALUE_HANDLE && !same(result.handle, v));
    tn_value_t copyX{};
    CHECK(tn_get(result.handle, "x", &copyX, &d.value) == TN_OK && copyX.number == 11);

    // Restating a texture field is no change. The shooter's sky restates its mapping and colour space
    // on every enter; each one moved the version, which retired the retained environment bake, and a
    // restart on SwiftShader waited 15 s to bake an unchanged sky again.
    {
        tn_handle_t texture{};
        CHECK(tn_construct(ctx, "Texture", nullptr, 0, &texture, &d.value) == TN_OK);
        auto version = [&] {
            tn_value_t out{};
            CHECK(tn_get(texture, "version", &out, &d.value) == TN_OK);
            return out.number;
        };
        tn_value_t value{};
        const double before = version();
        for (const char* field : {"mapping", "wrapS", "minFilter", "rotation", "repeat.x", "flipY"}) {
            CHECK(tn_get(texture, field, &value, &d.value) == TN_OK);
            CHECK(tn_set(texture, field, &value, &d.value) == TN_OK);
        }
        tn_value_t space{};
        CHECK(tn_get(texture, "colorSpace", &space, &d.value) == TN_OK);
        const std::string restated = text(space);
        tn_value_t same_space{};
        same_space.kind = TN_VALUE_STRING;
        same_space.text = restated.c_str();
        same_space.count = restated.size();
        CHECK(tn_set(texture, "colorSpace", &same_space, &d.value) == TN_OK);
        CHECK(version() == before);
        auto& sky = *static_cast<tn::engine::Texture*>(tn::abi::objectOf(texture)->ptr.get());
        const auto original = sky.environmentVersion();
        for (bool dirty : {true, false, true}) {
            const auto update = boolean(dirty);
            CHECK(tn_set(texture, "needsPMREMUpdate", &update, &d.value) == TN_OK);
        }
        CHECK(sky.pmremVersion() == 2 && sky.environmentVersion() == original + 2);
        CHECK(sky.version() == original && version() == before && sky.imageSource->version == 0);
        CHECK(sky.clone()->pmremVersion() == 0);
        CHECK(sky.pmremVersion() == 2);
        sky.setPmremVersion(2);
        CHECK(sky.environmentVersion() == original + 2);
        sky.setPmremVersion(1);
        CHECK(sky.environmentVersion() == original + 3);
        const tn_value_t reflection = num(303);  // EquirectangularReflectionMapping: a real change
        CHECK(tn_set(texture, "mapping", &reflection, &d.value) == TN_OK);
        CHECK(version() == before + 1);
    }

    {
        tn_handle_t bundle{}, parent{};
        CHECK(tn_construct(ctx, "BundleGroup", nullptr, 0, &bundle, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Group", nullptr, 0, &parent, &d.value) == TN_OK);
        const auto child = ref(bundle);
        CHECK(tn_invoke(parent, "add", &child, 1, &result, &d.value) == TN_OK);
        CHECK(tn_get(bundle, "parent", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE && same(result.handle, parent));
        CHECK(tn_get(bundle, "static", &result, &d.value) == TN_OK && result.boolean);
        CHECK(tn_get(bundle, "version", &result, &d.value) == TN_OK && result.number == 0);
        const auto off = boolean(false);
        CHECK(tn_set(bundle, "static", &off, &d.value) == TN_OK);
        for (const auto& flag : {boolean(true), boolean(false), num(1), boolean(true)})
            CHECK(tn_set(bundle, "needsUpdate", &flag, &d.value) == TN_OK);
        CHECK(tn_get(bundle, "version", &result, &d.value) == TN_OK && result.number == 2);
        CHECK(tn_invoke(bundle, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        CHECK(clone.type == bundle.type && !same(clone, bundle));
        CHECK(tn_get(clone, "static", &result, &d.value) == TN_OK && !result.boolean);
        CHECK(tn_get(clone, "version", &result, &d.value) == TN_OK && result.number == 0);
        CHECK(tn_get(parent, "version", &result, &d.value) == TN_ERROR_UNSUPPORTED);
    }

    {
        tn_handle_t clipping{}, plane{}, child{}, target{};
        CHECK(tn_construct(ctx, "ClippingGroup", nullptr, 0, &clipping, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "ClippingGroup", nullptr, 0, &target, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Group", nullptr, 0, &child, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Plane", nullptr, 0, &plane, &d.value) == TN_OK);
        CHECK(tn_get(clipping, "type", &result, &d.value) == TN_OK && text(result) == "Group");
        CHECK(tn_get(clipping, "isClippingGroup", &result, &d.value) == TN_OK && result.boolean);
        const auto source = ref(clipping), node = ref(child);
        CHECK(tn_invoke(clipping, "add", &node, 1, &result, &d.value) == TN_OK);
        CHECK(tn_get(child, "parent", &result, &d.value) == TN_OK && same(result.handle, clipping));
        const tn_value_t planes[] = {ref(plane), ref(child)};
        tn_value_t list{};
        list.kind = TN_VALUE_ARRAY;
        list.count = 1;
        list.values = planes;
        CHECK(tn_set(clipping, "clippingPlanes", &list, &d.value) == TN_OK);
        list.count = 2;
        CHECK(tn_set(clipping, "clippingPlanes", &list, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_get(clipping, "clippingPlanes", &result, &d.value) == TN_OK && result.count == 1);
        CHECK(result.kind == TN_VALUE_ARRAY && result.count == 1 && result.values && same(result.values[0].handle, plane));
        const auto value = num(-13);
        CHECK(tn_set(plane, "constant", &value, &d.value) == TN_OK);
        CHECK(tn_object_release(plane, &d.value) == TN_OK);
        CHECK(tn_get(clipping, "clippingPlanes", &result, &d.value) == TN_OK && result.count == 1);
        CHECK(result.kind == TN_VALUE_ARRAY && result.values && result.count == 1);
        const auto retained = result.kind == TN_VALUE_ARRAY && result.values && result.count == 1 ? result.values[0].handle : tn_handle_t{};
        CHECK(tn_get(retained, "constant", &result, &d.value) == TN_OK && result.number == -13);
        for (const char* field : {"enabled", "clipIntersection", "clipShadows"}) {
            const bool initial = std::string_view(field) == "enabled";
            const auto changed = boolean(!initial);
            CHECK(tn_get(clipping, field, &result, &d.value) == TN_OK && bool(result.boolean) == initial);
            CHECK(tn_set(clipping, field, &changed, &d.value) == TN_OK);
            CHECK(tn_get(clipping, field, &result, &d.value) == TN_OK && bool(result.boolean) != initial);
        }
        CHECK(tn_invoke(clipping, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto copy = result.handle;
        CHECK(copy.type == clipping.type && !same(copy, clipping));
        CHECK(tn_get(copy, "clippingPlanes", &result, &d.value) == TN_OK && result.count == 0);
        CHECK(tn_get(copy, "enabled", &result, &d.value) == TN_OK && result.boolean);
        CHECK(tn_get(copy, "children", &result, &d.value) == TN_OK && result.count == 1 && !same(child, result.values[0].handle));
        CHECK(tn_invoke(target, "copy", &source, 1, &result, &d.value) == TN_OK && same(target, result.handle));
        CHECK(tn_get(target, "clipShadows", &result, &d.value) == TN_OK && !result.boolean);
        CHECK(tn_get(target, "clippingPlanes", &result, &d.value) == TN_OK && result.count == 0);

        // planes[0] overlaps the Frustum itself. Exercise both finalization orders,
        // dropping every sibling too so only the group's alias can pin the allocation.
        for (const bool releaseParentFirst : {false, true}) {
            tn_handle_t frustum{};
            CHECK(tn_construct(ctx, "Frustum", nullptr, 0, &frustum, &d.value) == TN_OK);
            CHECK(tn_get(frustum, "planes", &result, &d.value) == TN_OK && result.count == 6);
            tn_handle_t siblings[6]{};
            CHECK(result.kind == TN_VALUE_ARRAY && result.values && result.count == 6);
            if (result.kind != TN_VALUE_ARRAY || !result.values || result.count != 6) continue;
            for (int i = 0; i < 6; ++i) siblings[i] = result.values[i].handle;
            const auto first = siblings[0];
            const auto item = ref(first);
            list.values = &item;
            list.count = 1;
            CHECK(tn_set(clipping, "clippingPlanes", &list, &d.value) == TN_OK);
            const auto readPlane = [&]() {
                tn_value_t out{};
                CHECK(tn_get(clipping, "clippingPlanes", &out, &d.value) == TN_OK && out.count == 1);
                if (out.count != 1 || out.values == nullptr) return tn_handle_t{};
                CHECK(out.values[0].kind == TN_VALUE_HANDLE && out.values[0].handle.type == first.type);
                return out.values[0].handle;
            };
            CHECK(same(readPlane(), first));
            CHECK(tn_set(first, "constant", &value, &d.value) == TN_OK);
            CHECK(tn_get(frustum, "planes.0.constant", &result, &d.value) == TN_OK && result.number == -13);
            for (int i = 1; i < 6; ++i) CHECK(tn_object_release(siblings[i], &d.value) == TN_OK);
            if (releaseParentFirst) {
                CHECK(tn_object_release(frustum, &d.value) == TN_OK);
                CHECK(same(readPlane(), first));
                CHECK(tn_object_release(first, &d.value) == TN_OK);
            } else {
                CHECK(tn_object_release(first, &d.value) == TN_OK);
                const auto replacement = readPlane();
                CHECK(!same(replacement, first) && same(readPlane(), replacement));
                CHECK(tn_object_release(replacement, &d.value) == TN_OK);
                CHECK(tn_object_release(frustum, &d.value) == TN_OK);
            }
            const auto restored = readPlane();
            CHECK(!same(restored, first) && same(restored, readPlane()));
            CHECK(tn_get(restored, "constant", &result, &d.value) == TN_OK && result.number == -13);
            CHECK(tn_get(restored, "normal", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
            const auto normal = result.handle;
            CHECK(tn_set(normal, "x", &value, &d.value) == TN_OK);
            CHECK(tn_get(readPlane(), "normal", &result, &d.value) == TN_OK && same(result.handle, normal));
            list.count = 0;
            CHECK(tn_set(clipping, "clippingPlanes", &list, &d.value) == TN_OK);
            CHECK(tn_object_release(restored, &d.value) == TN_OK);
            CHECK(tn_get(normal, "x", &result, &d.value) == TN_OK && result.number == -13);
            CHECK(tn_object_release(normal, &d.value) == TN_OK);
        }
    }

    {
        tn_handle_t light{}, target{};
        const tn_value_t args[] = {num(0xff0000), num(2), num(3), num(5)};
        CHECK(tn_construct(ctx, "RectAreaLight", args, 4, &light, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "RectAreaLight", nullptr, 0, &target, &d.value) == TN_OK);
        const auto read = [&](tn_handle_t handle, const char* field) {
            tn_value_t value{};
            CHECK(tn_get(handle, field, &value, &d.value) == TN_OK && value.kind == TN_VALUE_NUMBER);
            return value.number;
        };
        const double pi = std::acos(-1.0);
        CHECK(read(target, "width") == 10 && read(target, "height") == 10 && read(target, "intensity") == 1);
        tn_value_t missing{};
        missing.kind = TN_VALUE_UNDEFINED;
        const tn_value_t partial[] = {missing, missing, missing, num(5)};
        tn_handle_t defaults{};
        CHECK(tn_construct(ctx, "RectAreaLight", partial, 4, &defaults, &d.value) == TN_OK);
        CHECK(read(defaults, "color.r") == 1 && read(defaults, "color.g") == 1 && read(defaults, "color.b") == 1);
        CHECK(read(defaults, "width") == 10 && read(defaults, "height") == 5 && read(defaults, "intensity") == 1);
        CHECK(read(defaults, "power") == 50 * pi);
        CHECK(read(light, "power") == 30 * pi);
        const auto power = num(60 * pi);
        CHECK(tn_set(light, "power", &power, &d.value) == TN_OK && read(light, "intensity") == 4);
        const auto source = ref(light);
        CHECK(tn_invoke(target, "copy", &source, 1, &result, &d.value) == TN_OK);
        CHECK(read(target, "width") == 3 && read(target, "height") == 5 && read(target, "power") == 60 * pi);
        CHECK(tn_invoke(target, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        CHECK(clone.type == light.type && !same(clone, target) && read(clone, "power") == 60 * pi);
        const auto zero = num(0);
        CHECK(tn_set(clone, "width", &zero, &d.value) == TN_OK);
        CHECK(tn_set(clone, "power", &power, &d.value) == TN_OK);
        CHECK(std::isinf(read(clone, "intensity")) && std::isnan(read(clone, "power")));
        CHECK(read(target, "width") == 3 && read(light, "width") == 3);
    }

    // Particle culling passes the camera's live projection conventions into Frustum.
    for (const char* cls : {"Camera", "PerspectiveCamera", "OrthographicCamera"}) {
        tn_handle_t camera{};
        CHECK(tn_construct(ctx, cls, nullptr, 0, &camera, &d.value) == TN_OK);
        CHECK(tn_get(camera, "coordinateSystem", &result, &d.value) == TN_OK && result.number == 2000);
        CHECK(tn_get(camera, "reversedDepth", &result, &d.value) == TN_OK && result.kind == TN_VALUE_BOOL && !result.boolean);
        const tn_value_t gpu = num(2001);
        CHECK(tn_set(camera, "coordinateSystem", &gpu, &d.value) == TN_OK);
        CHECK(tn_get(camera, "coordinateSystem", &result, &d.value) == TN_OK && result.number == 2001);
        CHECK(tn_set(camera, "reversedDepth", &gpu, &d.value) == TN_ERROR_UNSUPPORTED);
        const tn_value_t invalid = num(2000.5);
        CHECK(tn_set(camera, "coordinateSystem", &invalid, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_get(camera, "coordinateSystem", &result, &d.value) == TN_OK && result.number == 2001);
        if (std::string(cls) != "PerspectiveCamera") continue;
        tn_handle_t frustum{};
        CHECK(tn_construct(ctx, "Frustum", nullptr, 0, &frustum, &d.value) == TN_OK);
        for (const auto system : {2000, 2001}) {
            const tn_value_t convention = num(system);
            CHECK(tn_set(camera, "coordinateSystem", &convention, &d.value) == TN_OK);
            for (const bool reversed : {false, true}) {
                // The renderer owns reversedDepth; the public Camera property is read-only.
                static_cast<tn::engine::Camera*>(tn::abi::objectOf(camera)->ptr.get())->setReversedDepth(reversed);
                CHECK(tn_invoke(camera, "updateProjectionMatrix", nullptr, 0, &result, &d.value) == TN_OK);
                tn_value_t args[3]{};
                CHECK(tn_get(camera, "projectionMatrix", &args[0], &d.value) == TN_OK);
                CHECK(tn_get(camera, "coordinateSystem", &args[1], &d.value) == TN_OK);
                CHECK(tn_get(camera, "reversedDepth", &args[2], &d.value) == TN_OK);
                CHECK(tn_invoke(frustum, "setFromProjectionMatrix", args, 3, &result, &d.value) == TN_OK);
                for (const double z : {-0.05, -0.2, -3000.0}) {
                    const tn_value_t depth = num(z);
                    CHECK(tn_set(v, "x", &offset[1], &d.value) == TN_OK);
                    CHECK(tn_set(v, "y", &offset[1], &d.value) == TN_OK);
                    CHECK(tn_set(v, "z", &depth, &d.value) == TN_OK);
                    const tn_value_t point = ref(v);
                    CHECK(tn_invoke(frustum, "containsPoint", &point, 1, &result, &d.value) == TN_OK);
                    CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == (z == -0.2));
                }
            }
        }
    }

    // Refusals are statuses with named reasons, never a crash or an exception across the ABI.
    CHECK(tn_invoke(v, "teleport", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("Vector3.teleport()") != std::string::npos);
    CHECK(tn_invoke(v, "applyMatrix4", nullptr, 0, &result, &d.value) == TN_ERROR_INVALID_ARGUMENT);
    const tn_value_t wrong[1] = {ref(v)};
    CHECK(tn_invoke(v, "applyMatrix4", wrong, 1, &result, &d.value) == TN_ERROR_UNSUPPORTED);  // a Vector3, not a Matrix4
    CHECK(tn_construct(ctx, "Spaceship", nullptr, 0, &v, &d.value) == TN_ERROR_UNSUPPORTED);

    tn_handle_t gone{};
    CHECK(tn_construct(ctx, "Vector3", nullptr, 0, &gone, &d.value) == TN_OK);
    CHECK(tn_object_release(gone, &d.value) == TN_OK);
    CHECK(tn_get(gone, "x", &result, &d.value) == TN_ERROR_INVALID_HANDLE);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-894: a refused argument names itself. `new DataTexture(data, 1, "64")` answered only
// "expected a number", so the author of a hosted game had no way to tell which argument was wrong.
void argument_position() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t height{};
    height.kind = TN_VALUE_STRING;
    height.text = "64";
    height.count = 2;
    const uint8_t texel[4] = {0, 0, 0, 255};
    tn_value_t texels{};
    texels.kind = TN_VALUE_BYTES;
    texels.text = "Uint8Array";
    texels.count = 4;
    texels.bytes = texel;
    const auto refused = [&](const tn_value_t* args, uint32_t count) {
        tn_handle_t texture{};
        CHECK(tn_construct(ctx, "DataTexture", args, count, &texture, &d.value) == TN_ERROR_UNSUPPORTED);
        return d.message();
    };
    // A string where the height goes: the message names the place and three's own parameter name.
    const tn_value_t badHeight[3] = {texels, num(1), height};
    const std::string heightMessage = refused(badHeight, 3);
    CHECK(heightMessage.find("argument 3 (height) expected a number, got a string") != std::string::npos);
    // A string format: the same shape, a different argument, so the position is what tells them apart.
    const tn_value_t badFormat[4] = {texels, num(1), num(1), height};
    const std::string formatMessage = refused(badFormat, 4);
    CHECK(formatMessage.find("argument 4 (format) expected a number, got a string") != std::string::npos);
    CHECK(heightMessage != formatMessage);
    // An empty format or type takes three's default, as `new DataTexture(data, w, h, undefined)` does
    // in three: 'race' failed to load on the owned engine for this (TN_SCENE_LOAD_FAILED, 0.3.37).
    const tn_value_t defaults[5] = {texels, num(1), num(1), tn_value_t{}, tn_value_t{}};
    tn_handle_t defaulted{};
    CHECK(tn_construct(ctx, "DataTexture", defaults, 5, &defaulted, &d.value) == TN_OK);
    // A method's arguments are numbered the same way (the binding writes no name for them).
    tn_handle_t geometry{};
    CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    const tn_value_t shift[3] = {height, num(0), num(0)};
    tn_value_t result{};
    CHECK(tn_invoke(geometry, "translate", shift, 3, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("argument 1 expected a number, got a string") != std::string::npos);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-508: the scene graph over the same generic calls, and the member alias a caller reads back as
// one object rather than a copy per read.
void scene() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    tn_handle_t parent{};
    tn_handle_t child{};
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &parent, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &child, &d.value) == TN_OK);

    const tn_value_t offset[3] = {num(1), num(2), num(3)};
    CHECK(tn_set(parent, "position.x", &offset[0], &d.value) == TN_OK);
    CHECK(tn_set(parent, "position.y", &offset[1], &d.value) == TN_OK);
    CHECK(tn_set(parent, "position.z", &offset[2], &d.value) == TN_OK);
    const tn_value_t two = num(2);
    CHECK(tn_set(child, "position.y", &two, &d.value) == TN_OK);

    tn_value_t result{};
    CHECK(tn_invoke(parent, "add", nullptr, 0, &result, &d.value) == TN_ERROR_INVALID_ARGUMENT);
    const tn_value_t childRef = ref(child);
    CHECK(tn_invoke(parent, "add", &childRef, 1, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_HANDLE && same(result.handle, parent));

    const tn_value_t force = num(1);
    CHECK(tn_invoke(parent, "updateMatrixWorld", &force, 1, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_get(child, "matrixWorld.elements", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBERS && result.count == 16);
    CHECK(result.numbers[12] == 1 && result.numbers[13] == 4 && result.numbers[14] == 3);

    const tn_value_t target[3] = {num(2), num(2), num(3)};
    CHECK(tn_invoke(parent, "lookAt", target, 3, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_get(parent, "quaternion.y", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBER && std::abs(result.number - std::sqrt(0.5)) < 1e-6);

    tn_handle_t deferredRoot{}, deferredChild{};
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &deferredRoot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &deferredChild, &d.value) == TN_OK);
    auto deferredBone = std::static_pointer_cast<tn::engine::Bone>(tn::abi::objectOf(deferredRoot)->ptr);
    auto* band = static_cast<tn::engine::Object3D*>(tn::abi::objectOf(deferredChild)->ptr.get());
    band->position.set(1, 0, 0); deferredBone->add(*band); deferredBone->updateMatrixWorld(true);
    deferredBone->enableTrackedTransform(); CHECK(deferredBone->enableDeferredTransform());
    tn::engine::animation::PropertyBinding deferredBinding(deferredBone, ".position");
    const double pose[] = {7, 8, 9}; deferredBinding.setValue(pose, 0);
    tn::engine::Vector3 joined; deferredBone->getWorldPosition(joined);
    CHECK(tn_get(deferredChild, "matrixWorld.elements", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBERS && result.numbers[12] == 8);
    const double nextPose[] = {11, 12, 13}; deferredBinding.setValue(nextPose, 0);
    CHECK(tn_get(deferredRoot, "matrixWorld.elements", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBERS && result.numbers[12] == 11);

    // `mesh.position` is the member, not a copy: the same handle every time, and a write through it
    // is the object's own write.
    tn_value_t first{};
    tn_value_t second{};
    CHECK(tn_get(child, "position", &first, &d.value) == TN_OK);
    CHECK(tn_get(child, "position", &second, &d.value) == TN_OK);
    CHECK(first.kind == TN_VALUE_HANDLE && same(first.handle, second.handle));
    const tn_value_t forty = num(40);
    CHECK(tn_set(first.handle, "y", &forty, &d.value) == TN_OK);
    CHECK(tn_get(child, "position.y", &result, &d.value) == TN_OK);
    CHECK(result.number == 40);

    // The alias keeps the object alive, so releasing the object first does not dangle the alias.
    CHECK(tn_object_release(child, &d.value) == TN_OK);
    CHECK(tn_get(first.handle, "y", &result, &d.value) == TN_OK && result.number == 40);

    // PRD-514: Scene.background is a typed Color member; null clears it.
    tn_handle_t stage{};
    tn_handle_t background{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &stage, &d.value) == TN_OK);
    const tn_value_t bg[3] = {num(0.05), num(0.06), num(0.08)};
    CHECK(tn_construct(ctx, "Color", bg, 3, &background, &d.value) == TN_OK);
    const tn_value_t bgRef = ref(background);
    CHECK(tn_set(stage, "background", &bgRef, &d.value) == TN_OK);
    tn_value_t alias{};
    CHECK(tn_get(stage, "background", &alias, &d.value) == TN_OK && alias.kind == TN_VALUE_HANDLE);
    CHECK(tn_get(alias.handle, "g", &result, &d.value) == TN_OK && result.number == 0.06);
    const tn_value_t empty{};
    CHECK(tn_set(stage, "background", &empty, &d.value) == TN_OK);
    CHECK(tn_get(stage, "background", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
    CHECK(tn_object_release(background, &d.value) == TN_OK);
    CHECK(tn_object_release(stage, &d.value) == TN_OK);

    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-508 phase 3: a catalogued class whose registry lacks a member refuses it by name, so an
// uncatalogued method is a status a caller can read, never a crash.
// PRD-762: core's world cull asks Frustum.intersectsObject (three r185), and the kit threw on it.
void frustum_intersects_object() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t camera{}, frustum{}, geometry{}, material{}, mesh{};
    CHECK(tn_construct(ctx, "PerspectiveCamera", nullptr, 0, &camera, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Frustum", nullptr, 0, &frustum, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    const tn_value_t parts[2] = {ref(geometry), ref(material)};
    CHECK(tn_construct(ctx, "Mesh", parts, 2, &mesh, &d.value) == TN_OK);
    tn_value_t result{}, projection{};
    CHECK(tn_get(camera, "projectionMatrix", &projection, &d.value) == TN_OK);
    CHECK(tn_invoke(frustum, "setFromProjectionMatrix", &projection, 1, &result, &d.value) == TN_OK);
    const tn_value_t force = num(1), object = ref(mesh);
    for (const double z : {-5.0, 5.0, -1.0e6}) {
        const tn_value_t depth = num(z);
        CHECK(tn_set(mesh, "position.z", &depth, &d.value) == TN_OK);
        CHECK(tn_invoke(mesh, "updateMatrixWorld", &force, 1, &result, &d.value) == TN_OK);
        CHECK(tn_invoke(frustum, "intersectsObject", &object, 1, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == (z == -5.0));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void unsupported_member() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    tn_handle_t geometry{};
    CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    tn_value_t result{};
    CHECK(tn_invoke(geometry, "computeBoundingVolume", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("TN_NATIVE_UNSUPPORTED") != std::string::npos);
    CHECK(d.message().find("BufferGeometry.computeBoundingVolume()") != std::string::npos);
    CHECK(tn_get(geometry, "attributes.tangent.array", &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("TN_NATIVE_UNSUPPORTED") != std::string::npos);
    CHECK(tn_object_release(geometry, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-514: the material classes over the generic calls. A whole-color write reaches the Store, and
// the Color member is one alias Ref, as the fixture driver proves too.
void material() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    tn_handle_t basic{};
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &basic, &d.value) == TN_OK);
    tn_value_t result{};
    CHECK(tn_get(basic, "type", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_STRING && text(result) == "MeshBasicMaterial");
    CHECK(tn_get(basic, "transparent", &result, &d.value) == TN_OK && result.boolean == 0);
    CHECK(tn_get(basic, "opacity", &result, &d.value) == TN_OK && result.number == 1);

    // Material keeps assigned planes alive, but each copied slot owns a fresh plane.
    for (const char* cls : {"MeshBasicMaterial", "MeshStandardNodeMaterial"}) {
        tn_handle_t src{}, dst{}, plane{};
        CHECK(tn_construct(ctx, cls, nullptr, 0, &src, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, cls, nullptr, 0, &dst, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Plane", nullptr, 0, &plane, &d.value) == TN_OK);
        tn_value_t out{}, list{}, clear{};
        clear.kind = TN_VALUE_NULL;
        list.kind = TN_VALUE_ARRAY;
        const auto from = ref(src), constant = num(-8);
        const tn_value_t items[] = {ref(plane), ref(plane), ref(dst)};
        list.values = items;
        CHECK(tn_get(src, "clippingPlanes", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
        CHECK(tn_set(src, "clippingPlanes", &list, &d.value) == TN_OK);
        CHECK(tn_invoke(dst, "copy", &from, 1, &out, &d.value) == TN_OK);
        CHECK(tn_get(dst, "clippingPlanes", &out, &d.value) == TN_OK && out.kind == TN_VALUE_ARRAY && !out.count);
        list.count = 2;
        CHECK(tn_set(src, "clippingPlanes", &list, &d.value) == TN_OK);
        list.count = 3;
        CHECK(tn_set(src, "clippingPlanes", &list, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_set(plane, "constant", &constant, &d.value) == TN_OK);
        CHECK(tn_get(src, "clippingPlanes", &out, &d.value) == TN_OK && out.kind == TN_VALUE_ARRAY &&
              out.count == 2 && out.values && same(out.values[0].handle, plane) && same(out.values[1].handle, plane));
        CHECK(tn_object_release(plane, &d.value) == TN_OK);
        CHECK(tn_invoke(src, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        const auto clone = out.handle;
        CHECK(tn_invoke(dst, "copy", &from, 1, &out, &d.value) == TN_OK);
        CHECK(tn_invoke(src, "copy", &from, 1, &out, &d.value) == TN_OK);
        tn_handle_t prior{};
        for (const auto target : {src, dst, clone}) {
            CHECK(tn_get(target, "clippingPlanes", &out, &d.value) == TN_OK &&
                  out.kind == TN_VALUE_ARRAY && out.count == 2 && out.values);
            if (out.kind != TN_VALUE_ARRAY || out.count != 2 || !out.values) continue;
            const auto first = out.values[0].handle, last = out.values[1].handle;
            CHECK(!same(first, last) && !same(first, prior));
            CHECK(tn_get(first, "constant", &out, &d.value) == TN_OK && out.number == -8);
            const auto next = num(13);
            CHECK(tn_set(first, "constant", &next, &d.value) == TN_OK);
            CHECK(tn_get(last, "constant", &out, &d.value) == TN_OK && out.number == -8);
            prior = first;
        }
        CHECK(tn_set(src, "clippingPlanes", &clear, &d.value) == TN_OK);
        CHECK(tn_invoke(dst, "copy", &from, 1, &out, &d.value) == TN_OK);
        CHECK(tn_get(dst, "clippingPlanes", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
    }

    // The shared material registration also builds sprites, points and raw node materials.
    for (const char* name : {"MeshBasicMaterial", "MeshBasicNodeMaterial", "MeshLambertMaterial",
                             "MeshLambertNodeMaterial", "MeshPhongNodeMaterial",
                             "MeshPhongMaterial", "MeshStandardMaterial", "MeshStandardNodeMaterial",
                             "MeshPhysicalMaterial", "MeshPhysicalNodeMaterial", "LineBasicMaterial",
                             "NodeMaterial", "PointsMaterial", "SpriteMaterial", "SpriteNodeMaterial"}) {
        tn_handle_t surface{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &surface, &d.value) == TN_OK);
        const bool mesh = std::string_view(name).starts_with("Mesh");
        const bool line = std::string_view(name) == "LineBasicMaterial";
        for (const char* key : {"wireframeLinewidth", "wireframeLinecap", "wireframeLinejoin", "linecap", "linejoin"}) {
            const bool present = key[0] == 'w' ? mesh : line;
            const auto status = tn_get(surface, key, &result, &d.value);
            CHECK(status == (present ? TN_OK : TN_ERROR_UNSUPPORTED));
            if (present) CHECK((std::string_view(key) == "wireframeLinewidth")
                                   ? result.kind == TN_VALUE_NUMBER && result.number == 1
                                   : result.kind == TN_VALUE_STRING && text(result) == "round");
        }
        CHECK(tn_object_release(surface, &d.value) == TN_OK);
    }

    for (const char* name : {"MeshLambertMaterial", "MeshPhongMaterial", "MeshLambertNodeMaterial", "MeshPhongNodeMaterial"}) {
        tn_handle_t src{}, texture{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &src, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Texture", nullptr, 0, &texture, &d.value) == TN_OK);
        const auto map = ref(texture), on = boolean(true), value = num(0.75);
        const char* slots[] = {"lightMap", "aoMap", "emissiveMap", "bumpMap", "displacementMap", "specularMap", "alphaMap", "envMap"};
        for (const auto* slot : slots) {
            CHECK(tn_get(src, slot, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
            CHECK(tn_set(src, slot, &map, &d.value) == TN_OK);
        }
        CHECK(tn_set(src, "wireframe", &on, &d.value) == TN_OK);
        CHECK(tn_set(src, "displacementBias", &value, &d.value) == TN_OK);
        CHECK(tn_get(src, "envMapRotation", &result, &d.value) == TN_OK && result.handle.type == tn_type_id("Euler"));
        const auto rotation = result.handle;
        CHECK(tn_invoke(src, "clone", nullptr, 0, &result, &d.value) == TN_OK);
        const auto clone = result.handle;
        for (const auto* slot : slots)
            CHECK(tn_get(clone, slot, &result, &d.value) == TN_OK && same(result.handle, texture));
        CHECK(tn_get(clone, "wireframe", &result, &d.value) == TN_OK && result.boolean);
        CHECK(tn_get(clone, "displacementBias", &result, &d.value) == TN_OK && result.number == 0.75);
        CHECK(tn_get(clone, "envMapRotation", &result, &d.value) == TN_OK && !same(result.handle, rotation));
    }

    // CPU material settings must survive actual engine copies, independent of JS wrappers.
    for (const char* name : {"MeshBasicMaterial", "MeshPhysicalNodeMaterial", "NodeMaterial"}) {
        tn_handle_t source{}, target{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &source, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, name, nullptr, 0, &target, &d.value) == TN_OK);
        const auto on = boolean(true), off = boolean(false);
        const tn_value_t high{TN_VALUE_STRING, 0, 0, {}, 0, "highp", 5, {}}, clear{};
        const auto checkFields = [&](tn_handle_t handle, bool changed) {
            for (const char* field : {"clipIntersection", "clipShadows", "dithering"}) {
                CHECK(tn_get(handle, field, &result, &d.value) == TN_OK);
                CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == changed);
            }
            CHECK(tn_get(handle, "depthFunc", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_NUMBER && result.number == (changed ? 7 : 3));
            CHECK(tn_get(handle, "allowOverride", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == !changed);
            CHECK(tn_get(handle, "precision", &result, &d.value) == TN_OK);
            CHECK(changed ? result.kind == TN_VALUE_STRING && text(result) == "highp" : result.kind == TN_VALUE_NULL);
            CHECK(tn_get(handle, "version", &result, &d.value) == TN_OK && result.number == 0);
        };
        checkFields(source, false);
        for (const char* field : {"clipIntersection", "clipShadows", "dithering"})
            CHECK(tn_set(source, field, &on, &d.value) == TN_OK);
        for (int mode = 0; mode <= 7; ++mode) {
            const auto depth = num(mode);
            CHECK(tn_set(source, "depthFunc", &depth, &d.value) == TN_OK);
            CHECK(tn_get(source, "depthFunc", &result, &d.value) == TN_OK && result.number == mode);
        }
        CHECK(tn_set(source, "allowOverride", &off, &d.value) == TN_OK);
        CHECK(tn_set(source, "precision", &high, &d.value) == TN_OK);
        checkFields(source, true);
        CHECK(tn_invoke(source, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        const auto from = ref(source);
        CHECK(tn_invoke(target, "copy", &from, 1, &result, &d.value) == TN_OK && same(result.handle, target));
        for (const char* field : {"clipIntersection", "clipShadows", "dithering"})
            CHECK(tn_set(source, field, &off, &d.value) == TN_OK);
        const auto lessEqual = num(3);
        CHECK(tn_set(source, "depthFunc", &lessEqual, &d.value) == TN_OK);
        CHECK(tn_set(source, "allowOverride", &on, &d.value) == TN_OK);
        CHECK(tn_set(source, "precision", &clear, &d.value) == TN_OK);
        checkFields(source, false);
        checkFields(target, true);
        checkFields(clone, true);
    }

    // Each stencil slot has its own value, including masks and the three operations.
    for (const char* name : {"MeshBasicMaterial", "MeshStandardNodeMaterial", "NodeMaterial"}) {
        struct Slot { const char* field; double initial, edited; };
        const Slot slots[] = {
            {"stencilWriteMask", 255, 0x1234}, {"stencilFunc", 519, 514}, {"stencilRef", 0, -7},
            {"stencilFuncMask", 255, 0x5a}, {"stencilFail", 7680, 7681},
            {"stencilZFail", 7680, 34055}, {"stencilZPass", 7680, 5386},
        };
        tn_handle_t source{}, target{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &source, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, name, nullptr, 0, &target, &d.value) == TN_OK);
        const auto checkStencil = [&](tn_handle_t object, bool changed) {
            for (const auto& slot : slots) {
                CHECK(tn_get(object, slot.field, &result, &d.value) == TN_OK);
                CHECK(result.kind == TN_VALUE_NUMBER && result.number == (changed ? slot.edited : slot.initial));
            }
            CHECK(tn_get(object, "stencilWrite", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == changed);
            CHECK(tn_get(object, "version", &result, &d.value) == TN_OK && result.number == 0);
        };
        const auto writeStencil = [&](bool changed) {
            for (const auto& slot : slots) {
                const auto value = num(changed ? slot.edited : slot.initial);
                CHECK(tn_set(source, slot.field, &value, &d.value) == TN_OK);
            }
            const auto enabled = boolean(changed);
            CHECK(tn_set(source, "stencilWrite", &enabled, &d.value) == TN_OK);
        };
        checkStencil(source, false);
        writeStencil(true);
        checkStencil(source, true);
        checkStencil(target, false);
        CHECK(tn_invoke(source, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        const auto from = ref(source);
        CHECK(tn_invoke(target, "copy", &from, 1, &result, &d.value) == TN_OK && same(result.handle, target));
        writeStencil(false);
        checkStencil(source, false);
        checkStencil(target, true);
        checkStencil(clone, true);
        for (const auto object : {source, target, clone}) CHECK(tn_object_release(object, &d.value) == TN_OK);
    }

    // A parameters object is out of scope; the no-argument constructor is the only one.
    const tn_value_t one = num(1);
    tn_handle_t refused{};
    CHECK(tn_construct(ctx, "MeshBasicMaterial", &one, 1, &refused, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("TN_NATIVE_UNSUPPORTED") != std::string::npos);

    // Constant blend alpha is an unclamped value. It does not tick the public material version.
    for (const char* name : {"MeshBasicMaterial", "MeshPhysicalNodeMaterial", "NodeMaterial"}) {
        tn_handle_t source{}, target{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &source, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, name, nullptr, 0, &target, &d.value) == TN_OK);
        const auto alpha = [&](tn_handle_t handle, double expected) {
            CHECK(tn_get(handle, "blendAlpha", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBER && result.number == expected);
            CHECK(tn_get(handle, "version", &result, &d.value) == TN_OK && result.number == 0);
        };
        alpha(source, 0);
        const auto negative = num(-0.25), large = num(1.75), reset = num(0), from = ref(source);
        CHECK(tn_set(source, "blendAlpha", &negative, &d.value) == TN_OK);
        alpha(source, -0.25);
        CHECK(tn_invoke(source, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        CHECK(tn_invoke(target, "copy", &from, 1, &result, &d.value) == TN_OK && same(result.handle, target));
        CHECK(tn_set(source, "blendAlpha", &large, &d.value) == TN_OK);
        alpha(source, 1.75);
        alpha(target, -0.25);
        CHECK(tn_set(target, "blendAlpha", &reset, &d.value) == TN_OK);
        alpha(target, 0);
        alpha(clone, -0.25);
        for (const auto handle : {source, target, clone}) CHECK(tn_object_release(handle, &d.value) == TN_OK);
    }

    // `material.color = ref` copies through the Store; the member reads back as one alias Ref.
    tn_handle_t paint{};
    const tn_value_t rgb[3] = {num(0.2), num(0.4), num(0.6)};
    CHECK(tn_construct(ctx, "Color", rgb, 3, &paint, &d.value) == TN_OK);
    const tn_value_t paintRef = ref(paint);
    CHECK(tn_set(basic, "color", &paintRef, &d.value) == TN_OK);
    CHECK(tn_get(basic, "color.g", &result, &d.value) == TN_OK && result.number == 0.4);

    tn_value_t first{};
    tn_value_t second{};
    CHECK(tn_get(basic, "color", &first, &d.value) == TN_OK);
    CHECK(tn_get(basic, "color", &second, &d.value) == TN_OK);
    CHECK(first.kind == TN_VALUE_HANDLE && same(first.handle, second.handle));
    {
        tn_handle_t lit{};
        CHECK(tn_construct(ctx, "MeshPhongMaterial", nullptr, 0, &lit, &d.value) == TN_OK);
        std::weak_ptr<void> owner = tn::abi::objectOf(lit)->ptr;
        tn_value_t held{};
        CHECK(tn_set(lit, "subsurfaceColor", &first, &d.value) == TN_OK);
        CHECK(tn_get(lit, "subsurfaceColor", &held, &d.value) == TN_OK);
        CHECK(tn_set(lit, "blendColor", &held, &d.value) == TN_OK);
        CHECK(tn_object_release(lit, &d.value) == TN_OK && owner.expired());
        CHECK(tn_get(held.handle, "r", &result, &d.value) == TN_OK);
        CHECK(tn_object_release(held.handle, &d.value) == TN_OK);
    }
    // Cross-assigned member colors outlive their handles without keeping either material alive.
    {
        tn_handle_t a{}, b{};
        CHECK(tn_construct(ctx, "MeshStandardMaterial", nullptr, 0, &a, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "MeshStandardMaterial", nullptr, 0, &b, &d.value) == TN_OK);
        std::weak_ptr<void> weakA = tn::abi::objectOf(a)->ptr, weakB = tn::abi::objectOf(b)->ptr;
        tn_value_t ca{}, cb{}, got{};
        CHECK(tn_get(a, "color", &ca, &d.value) == TN_OK);
        CHECK(tn_get(b, "emissive", &cb, &d.value) == TN_OK);
        CHECK(tn_set(a, "blendColor", &cb, &d.value) == TN_OK);
        CHECK(tn_set(b, "blendColor", &ca, &d.value) == TN_OK);
        CHECK(tn_get(a, "blendColor", &got, &d.value) == TN_OK && same(got.handle, cb.handle));
        CHECK(tn_get(b, "blendColor", &got, &d.value) == TN_OK && same(got.handle, ca.handle));
        CHECK(tn_set(ca.handle, "r", &rgb[0], &d.value) == TN_OK);
        CHECK(tn_object_release(a, &d.value) == TN_OK && weakA.expired());
        CHECK(tn_get(ca.handle, "r", &got, &d.value) == TN_OK && got.number == 0.2);
        CHECK(tn_object_release(b, &d.value) == TN_OK && weakB.expired());
        CHECK(tn_object_release(ca.handle, &d.value) == TN_OK);
        CHECK(tn_object_release(cb.handle, &d.value) == TN_OK);
    }
    // Assignment retains a Color. setValues and copy write channels into the current one.
    for (const char* name : {"MeshBasicMaterial", "MeshLambertMaterial", "MeshPhongMaterial",
                             "MeshStandardMaterial", "MeshPhysicalMaterial", "MeshPhysicalNodeMaterial", "NodeMaterial"}) {
        tn_handle_t source{}, target{}, assigned{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &source, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, name, nullptr, 0, &target, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Color", rgb, 3, &assigned, &d.value) == TN_OK);
        const auto blend = [&](tn_handle_t owner) {
            tn_value_t out{};
            CHECK(tn_get(owner, "blendColor", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE &&
                  out.handle.type == paint.type);
            return out.handle;
        };
        const auto previous = blend(target), original = blend(source);
        CHECK(!same(previous, original) && same(previous, blend(target)));
        for (const char* key : {"r", "g", "b"})
            CHECK(tn_get(previous, key, &result, &d.value) == TN_OK && result.number == 0);
        const auto value = ref(assigned);
        CHECK(tn_set(target, "blendColor", &value, &d.value) == TN_OK && same(blend(target), assigned));
        const tn_value_t entries[] = {{TN_VALUE_STRING, 0, 0, {}, 0, "blendColor", 10, {}}, paintRef};
        tn_value_t values{};
        values.kind = TN_VALUE_RECORD;
        values.count = 1;
        values.values = entries;
        CHECK(tn_invoke(source, "setValues", &values, 1, &result, &d.value) == TN_OK);
        CHECK(same(blend(source), original));
        const auto change = num(2.5);
        CHECK(tn_set(original, "g", &change, &d.value) == TN_OK);
        CHECK(tn_get(paint, "g", &result, &d.value) == TN_OK && result.number == 0.4);
        const auto from = ref(source);
        CHECK(tn_invoke(target, "copy", &from, 1, &result, &d.value) == TN_OK && same(result.handle, target));
        CHECK(same(blend(target), assigned));
        CHECK(tn_invoke(target, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle, other = blend(clone);
        CHECK(!same(other, assigned) && !same(other, original));
        CHECK(tn_set(assigned, "g", &rgb[1], &d.value) == TN_OK);
        for (const auto owner : {source, target, clone}) {
            CHECK(tn_get(owner, "version", &result, &d.value) == TN_OK && result.number == 0);
            CHECK(tn_object_release(owner, &d.value) == TN_OK);
        }
        CHECK(tn_get(previous, "g", &result, &d.value) == TN_OK && result.number == 0);
        for (const auto held : {original, other})
            CHECK(tn_get(held, "g", &result, &d.value) == TN_OK && result.number == 2.5);
        for (const auto held : {original, other, assigned, previous})
            CHECK(tn_object_release(held, &d.value) == TN_OK);
    }

    const tn_value_t nine = num(0.9);
    CHECK(tn_set(first.handle, "r", &nine, &d.value) == TN_OK);
    CHECK(tn_get(basic, "color.r", &result, &d.value) == TN_OK && result.number == 0.9);

    const tn_value_t yes = boolean(true);
    CHECK(tn_set(basic, "needsUpdate", &yes, &d.value) == TN_OK);
    CHECK(tn_object_release(basic, &d.value) == TN_OK);
    CHECK(tn_object_release(paint, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-514: a light takes a hex number through ColorManagement, inherits Object3D's bindings, and a
// DirectionalLight's target is an Object3D member alias.
void light() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    tn_handle_t directional{};
    const tn_value_t args[2] = {num(16777215), num(3)};
    CHECK(tn_construct(ctx, "DirectionalLight", args, 2, &directional, &d.value) == TN_OK);
    tn_value_t result{};
    CHECK(tn_get(directional, "type", &result, &d.value) == TN_OK && text(result) == "DirectionalLight");
    CHECK(tn_get(directional, "intensity", &result, &d.value) == TN_OK && result.number == 3);
    CHECK(tn_get(directional, "position.y", &result, &d.value) == TN_OK && result.number == 1);  // DEFAULT_UP
    CHECK(tn_get(directional, "target", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
    const tn_handle_t originalTarget = result.handle;
    tn_handle_t target{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &target, &d.value) == TN_OK);
    const tn_value_t targetRef = ref(target);
    CHECK(tn_set(directional, "target", &targetRef, &d.value) == TN_OK);
    CHECK(tn_object_release(target, &d.value) == TN_OK);
    CHECK(tn_get(directional, "target", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
    const tn_value_t offset = num(2);
    CHECK(tn_set(result.handle, "position.x", &offset, &d.value) == TN_OK);
    CHECK(tn_get(originalTarget, "position.x", &result, &d.value) == TN_OK && result.number == 0);
    const tn_value_t invalidTarget = num(1);
    CHECK(tn_set(directional, "target", &invalidTarget, &d.value) != TN_OK);

    tn_handle_t hemisphere{};
    const tn_value_t hemiArgs[3] = {num(11189137), num(2236962), num(0.6)};
    CHECK(tn_construct(ctx, "HemisphereLight", hemiArgs, 3, &hemisphere, &d.value) == TN_OK);
    CHECK(tn_get(hemisphere, "type", &result, &d.value) == TN_OK && text(result) == "HemisphereLight");
    CHECK(tn_get(hemisphere, "intensity", &result, &d.value) == TN_OK && result.number == 0.6);
    CHECK(tn_get(hemisphere, "groundColor.g", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBER);

    tn_handle_t ambient{};
    CHECK(tn_construct(ctx, "AmbientLight", nullptr, 0, &ambient, &d.value) == TN_OK);
    CHECK(tn_get(ambient, "color.r", &result, &d.value) == TN_OK && result.number == 1);

    // A light is an Object3D: `add` and the inherited setters reach it through the same binding.
    const tn_value_t x = num(4);
    CHECK(tn_set(directional, "position.x", &x, &d.value) == TN_OK);
    CHECK(tn_get(directional, "position.x", &result, &d.value) == TN_OK && result.number == 4);

    // r188 disposes the light before reading shadow.map and reads mapPass after map's listener.
    for (const auto* name : {"DirectionalLight", "PointLight", "SpotLight", "IESSpotLight"}) {
        tn_handle_t lamp{}, map{}, pass{}, stale{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &lamp, &d.value) == TN_OK);
        CHECK(tn_get(lamp, "shadow", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto shadow = result.handle;
        CHECK(tn_construct(ctx, "RenderTarget", nullptr, 0, &map, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "RenderTarget", nullptr, 0, &pass, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "RenderTarget", nullptr, 0, &stale, &d.value) == TN_OK);
        const auto old = ref(stale);
        for (const auto* slot : {"map", "mapPass"}) {
            CHECK(tn_get(shadow, slot, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
            CHECK(tn_set(shadow, slot, &old, &d.value) == TN_OK);
            CHECK(tn_set(shadow, slot, &invalidTarget, &d.value) == TN_ERROR_UNSUPPORTED);
            CHECK(tn_get(shadow, slot, &result, &d.value) == TN_OK && same(result.handle, stale));
        }
        std::string order;
        struct Step {
            std::string& order;
            char key;
            tn_handle_t shadow;
            const char* slot;
            tn_value_t next;
            bool fail = false;
        };
        Step base{order, 'L', shadow, "map", ref(map)}, first{order, 'M', shadow, "mapPass", ref(pass)};
        Step second{order, 'P', shadow, nullptr, {}}, wrong{order, 'X', shadow, nullptr, {}};
        auto onDispose = [](void* data, const tn_value_t*, uint32_t, char* error, uint32_t capacity) -> tn_status_t {
            auto& step = *static_cast<Step*>(data);
            step.order += step.key;
            if (step.fail) {
                std::snprintf(error, capacity, "stop-%c", step.key);
                return TN_ERROR_INVALID_STATE;
            }
            return step.slot ? tn_set(step.shadow, step.slot, &step.next, nullptr) : TN_OK;
        };
        CHECK(tn_set_callback(lamp, "dispose", onDispose, &base, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(map, "dispose", onDispose, &first, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(pass, "dispose", onDispose, &second, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(stale, "dispose", onDispose, &wrong, nullptr, &d.value) == TN_OK);
        base.fail = true;
        CHECK(tn_invoke(lamp, "dispose", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(order == "L" && d.message().find("stop-L") != std::string::npos);
        base.fail = false;
        first.fail = true;
        order.clear();
        CHECK(tn_invoke(lamp, "dispose", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(order == "LM" && d.message().find("stop-M") != std::string::npos);
        first.fail = false;
        CHECK(tn_set(shadow, "map", &old, &d.value) == TN_OK);
        order.clear();
        CHECK(tn_invoke(lamp, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(order == "LMP" && result.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_get(shadow, "map", &result, &d.value) == TN_OK && same(result.handle, map));
        CHECK(tn_get(shadow, "mapPass", &result, &d.value) == TN_OK && same(result.handle, pass));
        second.fail = true;
        order.clear();
        CHECK(tn_invoke(shadow, "dispose", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(order == "MP" && d.message().find("stop-P") != std::string::npos);
        second.fail = false;
        tn_value_t clear{};
        clear.kind = TN_VALUE_NULL;
        CHECK(tn_set(shadow, "map", &clear, &d.value) == TN_OK);
        order.clear();
        CHECK(tn_invoke(shadow, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(order == "P" && result.kind == TN_VALUE_UNDEFINED);
        for (const auto handle : {lamp, map, pass, stale})
            CHECK(tn_set_callback(handle, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
        for (const auto handle : {lamp, shadow, map, pass, stale})
            CHECK(tn_object_release(handle, &d.value) == TN_OK);
    }

    CHECK(tn_object_release(ambient, &d.value) == TN_OK);
    CHECK(tn_object_release(hemisphere, &d.value) == TN_OK);
    CHECK(tn_object_release(directional, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// Objects the engine still uses outlive the caller's handles, as three objects outlive a JS scope:
// a deleted attribute stays readable through a reference to it, a scene keeps the mesh it draws
// (and the mesh its geometry and material), and a replaced background stays readable. Run under
// ASan, a use-after-free in any of these fails the case.
void pooledLifetime() {
    // Exercise the actual binding factory, including enable_shared_from_this and late weak teardown.
    for (int cycle = 0; cycle < 3; ++cycle) {
        auto mesh = tn::binding::detail::makeShared<tn::engine::Mesh>();
        CHECK(mesh->shared_from_this().get() == mesh.get());
        std::weak_ptr<tn::engine::Mesh> weak = mesh;
        mesh.reset();
        CHECK(weak.expired());
        auto replacement = tn::binding::detail::makeShared<tn::engine::Mesh>();
        CHECK(replacement->shared_from_this().get() == replacement.get());
        weak.reset();
        CHECK(replacement->parent == nullptr);
    }
#if defined(__EMSCRIPTEN__) || !defined(__APPLE__)
    struct Upstream final : std::pmr::memory_resource {
        std::size_t bytes = 0;
        bool fail = false;
        void* do_allocate(std::size_t size, std::size_t alignment) override {
            if (fail)
                throw std::bad_alloc();
            void* pointer = std::pmr::new_delete_resource()->allocate(size, alignment);
            bytes += size;
            return pointer;
        }
        void do_deallocate(void* pointer, std::size_t size, std::size_t alignment) override {
            bytes -= size;
            std::pmr::new_delete_resource()->deallocate(pointer, size, alignment);
        }
        bool do_is_equal(const std::pmr::memory_resource& other) const noexcept override { return this == &other; }
    } upstream;
    struct alignas(64) Item {
        int value;
        explicit Item(int n) : value(n) {
            if (n < 0)
                throw std::runtime_error("constructor");
        }
    };
    tn::binding::detail::SharedObjectPool pool(&upstream);
    const auto initial = upstream.bytes;
    const std::pmr::polymorphic_allocator<Item> allocator(&pool);
    for (int cycle = 0; cycle < 3; ++cycle) {
        auto live = std::allocate_shared<Item>(allocator, 17);
        CHECK(reinterpret_cast<std::uintptr_t>(live.get()) % alignof(Item) == 0);
        std::weak_ptr<Item> weak = live;
        live.reset();
        CHECK(weak.expired() && upstream.bytes > initial);
        auto other = std::allocate_shared<Item>(allocator, 23);
        CHECK(other->value == 23);
        other.reset();
        CHECK(upstream.bytes > initial);
        weak.reset();
        CHECK(upstream.bytes <= initial);
        try {
            auto failed = std::allocate_shared<Item>(allocator, -1);
            CHECK(false);
        } catch (const std::runtime_error&) {
        }
        CHECK(upstream.bytes <= initial);
        upstream.fail = true;
        try {
            auto failed = std::allocate_shared<Item>(allocator, 1);
            CHECK(false);
        } catch (const std::bad_alloc&) {
        }
        upstream.fail = false;
        CHECK(upstream.bytes <= initial);
    }
#endif
}

void lifetime() {
    pooledLifetime();
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    auto str = [](const char* s) {
        tn_value_t v{};
        v.kind = TN_VALUE_STRING;
        v.text = s;
        v.count = std::strlen(s);
        return v;
    };
    auto ref = [](tn_handle_t h) {
        tn_value_t v{};
        v.kind = TN_VALUE_HANDLE;
        v.handle = h;
        return v;
    };
    tn_value_t out{};

    // 1. An attribute reference survives deleteAttribute.
    tn_handle_t box{};
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &box, &d.value) == TN_OK);
    CHECK(tn_get(box, "attributes.position", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const tn_handle_t position = out.handle;
    const tn_value_t name = str("position");
    CHECK(tn_invoke(box, "deleteAttribute", &name, 1, &out, &d.value) == TN_OK);
    const tn_value_t zero = num(0);
    CHECK(tn_invoke(position, "getX", &zero, 1, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER && out.number == 0.5);

    // 2. A scene keeps its mesh, and the mesh its geometry and material, after every other handle goes.
    tn_handle_t scene{}, geometry{}, material{}, mesh{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "SphereGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    const tn_value_t parts[2] = {ref(geometry), ref(material)};
    CHECK(tn_construct(ctx, "Mesh", parts, 2, &mesh, &d.value) == TN_OK);
    CHECK(tn_get(mesh, "geometry", &out, &d.value) == TN_OK && out.handle.index == geometry.index &&
          out.handle.generation == geometry.generation);  // the geometry it was built from, not a new handle
    const tn_value_t meshName = str("kept");
    CHECK(tn_set(mesh, "name", &meshName, &d.value) == TN_OK);
    const tn_value_t meshRef = ref(mesh);
    CHECK(tn_invoke(scene, "add", &meshRef, 1, &out, &d.value) == TN_OK);
    // Who alone holds each: the parent is read, any other holder must be named and hold it, and a second one ends it.
    const auto holder = [](tn_handle_t object, tn_handle_t candidate) {
        tn_handle_t answer{9, 9, 9, 9};
        tn_object_sole_holders(&object, &candidate, 1, &answer);
        return answer.generation == 0 ? 0u : answer.index;
    };
    CHECK(holder(mesh, {}) == scene.index && holder(scene, {}) == 0);
    CHECK(holder(geometry, mesh) == mesh.index && holder(material, mesh) == mesh.index);
    CHECK(holder(geometry, {}) == 0 && holder(geometry, scene) == 0 && holder(geometry, material) == 0);
    tn_handle_t second{};
    CHECK(tn_construct(ctx, "Mesh", parts, 1, &second, &d.value) == TN_OK);
    CHECK(holder(geometry, mesh) == 0 && holder(material, mesh) == mesh.index);
    CHECK(tn_object_release(second, &d.value) == TN_OK);
    CHECK(holder(geometry, mesh) == mesh.index);
    CHECK(tn_object_release(mesh, &d.value) == TN_OK);
    CHECK(tn_object_release(geometry, &d.value) == TN_OK);
    CHECK(tn_object_release(material, &d.value) == TN_OK);
    CHECK(tn_invoke(scene, "getObjectByName", &meshName, 1, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const tn_handle_t found = out.handle;
    CHECK(tn_get(found, "geometry", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const tn_handle_t keptGeometry = out.handle;
    CHECK(tn_get(keptGeometry, "attributes.position", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    CHECK(tn_get(out.handle, "count", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER && out.number > 0);
    CHECK(tn_get(found, "material", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    CHECK(tn_get(out.handle, "type", &out, &d.value) == TN_OK && std::string(out.text, out.count) == "MeshBasicMaterial");

    // 3. A replaced background stays readable through the old reference, and is the caller's Color.
    const tn_value_t red[3] = {num(1), num(0), num(0)};
    tn_handle_t c1{}, c2{};
    CHECK(tn_construct(ctx, "Color", red, 3, &c1, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Color", nullptr, 0, &c2, &d.value) == TN_OK);
    const tn_value_t c1Ref = ref(c1), c2Ref = ref(c2);
    CHECK(tn_set(scene, "background", &c1Ref, &d.value) == TN_OK);
    CHECK(tn_get(scene, "background", &out, &d.value) == TN_OK && out.handle.index == c1.index);  // the same Color
    CHECK(tn_object_release(c1, &d.value) == TN_OK);
    CHECK(tn_get(scene, "background", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const tn_handle_t oldBackground = out.handle;
    CHECK(tn_set(scene, "background", &c2Ref, &d.value) == TN_OK);
    CHECK(tn_get(oldBackground, "r", &out, &d.value) == TN_OK && out.number == 1);

    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A context remembers an address while a handle names it, and no longer. It used to keep an entry for each address it
// had ever seen, so a game that makes and drops objects grew it for as long as it ran.
void handleRecords() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const size_t before = tn::abi::handleRecords(ctx);
    constexpr int kObjects = 5000;
    std::vector<tn_handle_t> meshes(kObjects), positions(kObjects);
    tn_value_t out{};
    const auto start = std::chrono::steady_clock::now();
    for (int round = 0; round < 20; ++round) {
        for (int i = 0; i < kObjects; ++i) CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &meshes[i], &d.value) == TN_OK);
        for (int i = 0; i < kObjects; ++i) CHECK(tn_object_release(meshes[i], &d.value) == TN_OK);
    }
    const double spent = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - start).count();
    std::printf("handles: %.0f ns to make and drop an Object3D\n", spent / (20.0 * kObjects));
    CHECK(tn::abi::handleRecords(ctx) == before);

    // A member alias keeps its owner readable after the owner's own handle goes, and is then the last of it.
    for (int i = 0; i < kObjects; ++i) {
        CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &meshes[i], &d.value) == TN_OK);
        const tn_value_t x = num(i);
        CHECK(tn_set(meshes[i], "position.x", &x, &d.value) == TN_OK);
        CHECK(tn_get(meshes[i], "position", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        positions[i] = out.handle;
        CHECK(tn_get(meshes[i], "position", &out, &d.value) == TN_OK && out.handle.index == positions[i].index);
        CHECK(tn_object_release(meshes[i], &d.value) == TN_OK);
    }
    for (int i = 0; i < kObjects; ++i) {
        CHECK(tn_get(positions[i], "x", &out, &d.value) == TN_OK && out.number == i);
        CHECK(tn_object_release(positions[i], &d.value) == TN_OK);
    }
    CHECK(tn::abi::handleRecords(ctx) == before);

    // A Ray and its first member share one address: the record stays for the second when the first goes.
    tn_handle_t ray{};
    CHECK(tn_construct(ctx, "Ray", nullptr, 0, &ray, &d.value) == TN_OK);
    CHECK(tn_get(ray, "origin", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const tn_handle_t origin = out.handle;
    CHECK(tn_object_release(origin, &d.value) == TN_OK);
    CHECK(tn_get(ray, "origin", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    CHECK(tn_object_release(ray, &d.value) == TN_OK);
    CHECK(tn_get(out.handle, "x", &out, &d.value) == TN_OK && out.number == 0);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

struct Calls {
    int invoked = 0;
    int released = 0;
    bool fail = false;
    uint32_t count = 0;
    tn_value_t args[6] = {};
};

tn_status_t recordCall(void* context, const tn_value_t* args, uint32_t count, char* error, uint32_t capacity) {
    auto* calls = static_cast<Calls*>(context);
    ++calls->invoked;
    calls->count = count;
    for (uint32_t i = 0; i < count && i < 6; ++i) calls->args[i] = args[i];
    if (!calls->fail) return TN_OK;
    std::snprintf(error, capacity, "boom");
    return TN_ERROR_INVALID_STATE;
}

void releaseCall(void* context) { ++static_cast<Calls*>(context)->released; }

template <typename T>
T* engineObject(tn_handle_t h) {
    return static_cast<T*>(tn::abi::objectOf(h)->ptr.get());
}

// PRD-531/506: a callback set through the ABI runs with three's arguments as handles, reports a
// throw as a status, and its context is released exactly once: replaced, cleared or destroyed.
void callbacks() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, camera{}, geometry{}, material{}, mesh{}, other{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "PerspectiveCamera", nullptr, 0, &camera, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    const tn_value_t parts[2] = {ref(geometry), ref(material)};
    CHECK(tn_construct(ctx, "Mesh", parts, 2, &mesh, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", parts, 2, &other, &d.value) == TN_OK);

    Calls first, second, third;
    CHECK(tn_set_callback(mesh, "onBeforeRender", recordCall, &first, releaseCall, &d.value) == TN_OK);
    auto* object = engineObject<tn::engine::Object3D>(mesh);
    const tn::engine::RenderCallbackArgs args{
        engineObject<tn::engine::Object3D>(scene), engineObject<tn::engine::Object3D>(camera),
        std::static_pointer_cast<const tn::engine::BufferGeometry>(tn::abi::objectOf(geometry)->ptr),
        std::static_pointer_cast<const tn::engine::Material>(tn::abi::objectOf(material)->ptr)};
    std::string error;
    CHECK(object->onBeforeRender && (*object->onBeforeRender)(args, error));
    CHECK(first.invoked == 1 && first.count == 6);
    CHECK(first.args[0].kind == TN_VALUE_NULL && first.args[5].kind == TN_VALUE_NULL);  // renderer, group
    CHECK(first.args[1].kind == TN_VALUE_HANDLE && same(first.args[1].handle, scene));
    CHECK(first.args[2].kind == TN_VALUE_HANDLE && same(first.args[2].handle, camera));
    CHECK(first.args[3].kind == TN_VALUE_HANDLE && same(first.args[3].handle, geometry));
    CHECK(first.args[4].kind == TN_VALUE_HANDLE && same(first.args[4].handle, material));
    // A camera the engine keeps on its stack (a probe capture's face) has no shared owner: the callback
    // is handed null, never a handle that would dangle once the capture returns.
    const tn::engine::PerspectiveCamera stackCamera(90, 1, 0.1, 10);
    tn::engine::RenderCallbackArgs borrowed = args;
    borrowed.camera = &stackCamera;
    CHECK((*object->onBeforeRender)(borrowed, error));
    CHECK(first.invoked == 2 && first.args[2].kind == TN_VALUE_NULL && first.args[1].kind == TN_VALUE_HANDLE);
    first.fail = true;
    CHECK(!(*object->onBeforeRender)(args, error) && error == "boom");

    CHECK(tn_set_callback(mesh, "onBeforeRender", recordCall, &second, releaseCall, &d.value) == TN_OK);
    CHECK(first.released == 1 && second.released == 0);  // replaced: released once
    CHECK(tn_set_callback(mesh, "onBeforeRender", nullptr, nullptr, nullptr, &d.value) == TN_OK);
    CHECK(second.released == 1 && !object->onBeforeRender);  // cleared

    CHECK(tn_set_callback(other, "onBeforeRender", recordCall, &third, releaseCall, &d.value) == TN_OK);
    CHECK(tn_object_release(other, &d.value) == TN_OK);
    CHECK(third.released == 1);  // its object destroyed

    Calls unused;
    CHECK(tn_set_callback(mesh, "onAfterShadow", recordCall, &unused, releaseCall, &d.value) == TN_ERROR_UNSUPPORTED);
    tn_handle_t vector{};
    CHECK(tn_construct(ctx, "Vector3", nullptr, 0, &vector, &d.value) == TN_OK);
    CHECK(tn_set_callback(vector, "onBeforeRender", recordCall, &unused, releaseCall, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(unused.released == 0);  // a refused pair was never taken
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-540: three's one-argument Color is Color.set(): a hex in sRGB, a CSS string, or a Color to
// copy. Three numbers stay linear components.
void color_set() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t result{};
    const auto channel = [&](tn_handle_t color, const char* name) {
        CHECK(tn_get(color, name, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBER);
        return result.number;
    };

    tn_handle_t red{};
    const tn_value_t hex = num(0xff0000);
    CHECK(tn_construct(ctx, "Color", &hex, 1, &red, &d.value) == TN_OK);
    CHECK(channel(red, "r") == 1 && channel(red, "g") == 0 && channel(red, "b") == 0);

    tn_handle_t green{};
    tn_value_t css{};
    css.kind = TN_VALUE_STRING;
    css.text = "#00ff00";
    css.count = 7;
    CHECK(tn_construct(ctx, "Color", &css, 1, &green, &d.value) == TN_OK);
    CHECK(channel(green, "r") == 0 && channel(green, "g") == 1 && channel(green, "b") == 0);

    tn_handle_t copy{};
    const tn_value_t source = ref(red);
    CHECK(tn_construct(ctx, "Color", &source, 1, &copy, &d.value) == TN_OK);
    CHECK(!same(copy, red) && channel(copy, "r") == 1 && channel(copy, "g") == 0);

    tn_handle_t linear{};
    const tn_value_t rgb[3] = {num(0.25), num(0.5), num(0.75)};
    CHECK(tn_construct(ctx, "Color", rgb, 3, &linear, &d.value) == TN_OK);
    CHECK(channel(linear, "r") == 0.25 && channel(linear, "g") == 0.5 && channel(linear, "b") == 0.75);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-540: `children` answers the attached objects in order, as three's array does.
void children() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, first{}, second{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &first, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &second, &d.value) == TN_OK);
    tn_value_t result{};
    CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.kind == TN_VALUE_ARRAY && result.count == 0);
    // three's add(...objects) and remove(...objects): every argument, in order, in one call.
    const tn_value_t both[2] = {ref(first), ref(second)};
    CHECK(tn_invoke(scene, "add", both, 2, &result, &d.value) == TN_OK);
    CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.kind == TN_VALUE_ARRAY && result.count == 2);
    CHECK(result.values[0].kind == TN_VALUE_HANDLE && same(result.values[0].handle, first));
    CHECK(result.values[1].kind == TN_VALUE_HANDLE && same(result.values[1].handle, second));
    CHECK(tn_invoke(scene, "remove", both, 2, &result, &d.value) == TN_OK);
    CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.count == 0);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// The walk with parents: each object, then its parent's index in the walk (-1 for the root), so a
// back end learns every `parent` in the subtree from the one crossing.
void walk_parents() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, group{}, mesh{}, other{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &mesh, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &other, &d.value) == TN_OK);
    tn_value_t result{};
    const tn_value_t children[2] = {ref(group), ref(other)};
    CHECK(tn_invoke(scene, "add", children, 2, &result, &d.value) == TN_OK);
    const tn_value_t child = ref(mesh);
    CHECK(tn_invoke(group, "add", &child, 1, &result, &d.value) == TN_OK);
    {
        tn_value_t list{};
        list.kind = TN_VALUE_ARRAY;
        const auto publish = [&](const tn_value_t* values, size_t count) {
            list.values = values;
            list.count = count;
            return tn_invoke(scene, "__tnSetChildren", &list, 1, &result, &d.value);
        };
        const tn_value_t swapped[]{ref(other), ref(group)}, duplicate[]{ref(group), ref(group)};
        CHECK(publish(swapped, 2) == TN_OK);
        CHECK(publish(duplicate, 2) != TN_OK);
        CHECK(publish(&child, 1) != TN_OK);
        CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.count == 2 &&
              same(result.values[0].handle, other) && same(result.values[1].handle, group));
        CHECK(publish(nullptr, 0) == TN_OK);
        CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.count == 0);
        CHECK(tn_get(group, "parent", &result, &d.value) == TN_OK && same(result.handle, scene));
        CHECK(publish(children, 2) == TN_OK);
    }
    const tn_value_t args[2] = {boolean(false), boolean(true)};
    CHECK(tn_invoke(scene, "__walk", args, 2, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_ARRAY && result.count == 8);
    if (result.count != 8) return;
    const tn_handle_t order[4] = {scene, group, mesh, other};
    const double parents[4] = {-1, 0, 1, 0};
    for (int i = 0; i < 4; ++i) {
        CHECK(result.values[2 * i].kind == TN_VALUE_HANDLE && same(result.values[2 * i].handle, order[i]));
        CHECK(result.values[2 * i + 1].kind == TN_VALUE_NUMBER && result.values[2 * i + 1].number == parents[i]);
    }
    const tn_value_t meshes[3] = {boolean(false), boolean(false), boolean(true)};
    CHECK(tn_invoke(scene, "__walk", meshes, 3, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_ARRAY && result.count == 2);
    if (result.count == 2) {
        CHECK(same(result.values[0].handle, mesh));
        CHECK(same(result.values[1].handle, other));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// `__hierarchyRevision` is the engine's count of adds, removes, attaches and destroys: core keeps a walk
// that only finds who is under whom while it holds still, so it moves on each of those and nothing else.
// core's AutoBatch guard on the engine: a watched source that moves, hides or changes material is
// answered once by index; one held still never is, and a limit checks that many from where it stopped.
void source_guard() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, meshes[3]{}, other{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    tn_value_t result{};
    for (auto& mesh : meshes) {
        CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &mesh, &d.value) == TN_OK);
        const tn_value_t child = ref(mesh);
        CHECK(tn_invoke(scene, "add", &child, 1, &result, &d.value) == TN_OK);
    }
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &other, &d.value) == TN_OK);
    const tn_value_t items[3] = {ref(meshes[0]), ref(meshes[1]), ref(meshes[2])};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 3;
    list.values = items;
    CHECK(tn_invoke(scene, "__tnGuardWatch", &list, 1, &result, &d.value) == TN_OK && result.number == 3);
    const auto changed = [&](double limit) {
        const tn_value_t arg = num(limit);
        tn_value_t out{};
        CHECK(tn_invoke(scene, "__tnGuardCheck", &arg, 1, &out, &d.value) == TN_OK);
        CHECK(out.kind == TN_VALUE_NUMBERS);
        return std::vector<double>(out.numbers, out.numbers + out.count);
    };
    CHECK(changed(10).empty());
    const tn_value_t moved = num(0.5), hidden = boolean(false), material = ref(other);
    CHECK(tn_set(meshes[1], "position.x", &moved, &d.value) == TN_OK);
    CHECK((changed(10) == std::vector<double>{1}));
    CHECK(changed(10).empty());  // answered once, then no longer watched
    CHECK(tn_set(meshes[2], "visible", &hidden, &d.value) == TN_OK);
    CHECK(tn_set(meshes[0], "material", &material, &d.value) == TN_OK);
    // A limit checks that many sources from where the last check stopped.
    CHECK((changed(1) == std::vector<double>{0}));
    CHECK(changed(1).empty());  // source 1 is no longer watched
    CHECK((changed(1) == std::vector<double>{2}));
    CHECK(tn_invoke(scene, "__tnGuardWatch", &list, 1, &result, &d.value) == TN_OK);
    CHECK(changed(3).empty());  // rewatched as they are now
    const tn_value_t zero = num(0), far = num(4);
    CHECK(tn_set(meshes[0], "position.x", &zero, &d.value) == TN_OK);  // the value it holds: still
    CHECK(tn_set(meshes[2], "position.x", &far, &d.value) == TN_OK);
    CHECK(changed(2).empty());  // sources 0 and 1
    CHECK((changed(2) == std::vector<double>{2}));
    // Listed in any order, sources are checked in the order they were created, and answered by their own index.
    const tn_value_t shuffled[3] = {ref(meshes[2]), ref(meshes[0]), ref(meshes[1])};
    tn_value_t shuffledList = list;
    shuffledList.values = shuffled;
    CHECK(tn_invoke(scene, "__tnGuardWatch", &shuffledList, 1, &result, &d.value) == TN_OK && result.number == 3);
    CHECK(tn_set(meshes[0], "position.x", &far, &d.value) == TN_OK);
    CHECK(tn_set(meshes[2], "position.x", &zero, &d.value) == TN_OK);
    CHECK((changed(1) == std::vector<double>{1}));
    CHECK(changed(1).empty());
    CHECK((changed(1) == std::vector<double>{0}));
    // PRD-828: a second list watches the sources' ancestors, all checked by __tnGuardCheckAncestors.
    tn_handle_t holder{}, still{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &holder, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &still, &d.value) == TN_OK);
    const tn_value_t ancestorItems[2] = {ref(holder), ref(still)};
    tn_value_t lists[2]{list, {}};
    lists[1].kind = TN_VALUE_ARRAY;
    lists[1].count = 2;
    lists[1].values = ancestorItems;
    CHECK(tn_invoke(scene, "__tnGuardWatch", lists, 2, &result, &d.value) == TN_OK && result.number == 3);
    const auto ancestorsMoved = [&]() {
        tn_value_t out{};
        CHECK(tn_invoke(scene, "__tnGuardCheckAncestors", nullptr, 0, &out, &d.value) == TN_OK);
        CHECK(out.kind == TN_VALUE_NUMBERS);
        return std::vector<double>(out.numbers, out.numbers + out.count);
    };
    CHECK(ancestorsMoved().empty());
    const tn_value_t lifted = num(2);
    CHECK(tn_set(holder, "position.y", &lifted, &d.value) == TN_OK);
    CHECK((ancestorsMoved() == std::vector<double>{0}));
    CHECK(ancestorsMoved().empty());  // answered once, then no longer watched
    CHECK(tn_invoke(scene, "__tnGuardWatch", &list, 1, &result, &d.value) == TN_OK);
    CHECK(ancestorsMoved().empty());  // a watch without the second list watches no ancestor
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void matrix_evaluations() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, group{}, mesh{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &mesh, &d.value) == TN_OK);
    const auto composes = [&]() {
        tn_value_t out{};
        CHECK(tn_get(scene, "__matrixEvaluations", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER);
        return out.number;
    };
    tn_value_t result{};
    const tn_value_t groupRef = ref(group), meshRef = ref(mesh), hidden = boolean(false);
    CHECK(tn_invoke(scene, "add", &groupRef, 1, &result, &d.value) == TN_OK);
    CHECK(tn_invoke(group, "add", &meshRef, 1, &result, &d.value) == TN_OK);
    CHECK(tn_set(mesh, "visible", &hidden, &d.value) == TN_OK);
    const tn_value_t pruned[2] = {boolean(true), boolean(true)}, full[2] = {boolean(true), boolean(false)};
    double before = composes();
    CHECK(tn_invoke(scene, "__tnUpdateMatrixWorld", pruned, 2, &result, &d.value) == TN_OK);
    CHECK(composes() - before == 2);  // scene and group: the hidden mesh composes when it shows
    before = composes();
    CHECK(tn_invoke(scene, "__tnUpdateMatrixWorld", full, 2, &result, &d.value) == TN_OK);
    CHECK(composes() - before == 3);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void hierarchy_revision() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, group{}, mesh{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &mesh, &d.value) == TN_OK);
    const auto revision = [&](tn_handle_t object) {
        tn_value_t out{};
        CHECK(tn_get(object, "__hierarchyRevision", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER);
        return out.number;
    };
    tn_value_t result{};
    const double start = revision(scene);
    CHECK(revision(mesh) == start);
    const tn_value_t groupRef = ref(group), meshRef = ref(mesh);
    CHECK(tn_invoke(scene, "add", &groupRef, 1, &result, &d.value) == TN_OK);
    const double added = revision(scene);
    CHECK(added > start);
    const tn_value_t hidden = boolean(false);
    CHECK(tn_set(mesh, "visible", &hidden, &d.value) == TN_OK);
    CHECK(revision(scene) == added);
    CHECK(tn_invoke(group, "add", &meshRef, 1, &result, &d.value) == TN_OK);
    const double nested = revision(scene);
    CHECK(nested > added);
    CHECK(tn_invoke(scene, "attach", &meshRef, 1, &result, &d.value) == TN_OK);
    const double attached = revision(scene);
    CHECK(attached > nested);
    // Per subtree: a walk kept under one root (a rig) holds while another subtree changes. A shot crate's
    // shards added under the scene re-walked every rig in the shooter (573 nodes in one frame).
    const double rig = revision(group);
    tn_handle_t shard{};
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &shard, &d.value) == TN_OK);
    const tn_value_t shardRef = ref(shard);
    CHECK(tn_invoke(scene, "add", &shardRef, 1, &result, &d.value) == TN_OK);
    CHECK(revision(scene) > attached);
    CHECK(revision(group) == rig);
    CHECK(tn_invoke(group, "add", &shardRef, 1, &result, &d.value) == TN_OK);
    CHECK(revision(group) > rig);
    const double moved = revision(scene);
    CHECK(moved > attached);
    CHECK(tn_invoke(shard, "removeFromParent", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(revision(scene) > moved);
    std::printf("TN_HIERARCHY_REVISION rig %g after an unrelated add under the scene, %g after one under the rig\n", rig, revision(group));
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void projector_light() {
    const auto own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t projector{}, spot{}, map{}, scene{};
    tn_value_t out{}, missing{}, clear{};
    missing.kind = TN_VALUE_UNDEFINED;
    const tn_value_t args[] = {missing, num(2), num(17), num(0.5), num(0.25), missing};
    CHECK(tn_construct(ctx, "ProjectorLight", args, 6, &projector, &d.value) == TN_OK);
    if (!projector.type) {
        CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
        return;
    }
    CHECK(tn_construct(ctx, "SpotLight", nullptr, 0, &spot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "DataTexture", nullptr, 0, &map, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    const auto member = [&](tn_handle_t h, const char* name) {
        CHECK(tn_get(h, name, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        return out.handle;
    };
    const auto read = [&](tn_handle_t h, const char* name) {
        CHECK(tn_get(h, name, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER);
        return out.number;
    };
    CHECK(projector.type == tn_type_id("ProjectorLight") && projector.type != spot.type);
    CHECK(tn_get(projector, "type", &out, &d.value) == TN_OK && text(out) == "SpotLight");
    CHECK(read(projector, "distance") == 17 && read(projector, "angle") == 0.5);
    CHECK(read(projector, "penumbra") == 0.25 && read(projector, "decay") == 2);
    CHECK(read(projector, "power") == 2 * std::acos(-1.0));
    CHECK(tn_get(spot, "aspect", &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_get(projector, "aspect", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
    const auto aspect = num(1.75), image = ref(map), plain = ref(spot), source = ref(projector);
    CHECK(tn_set(projector, "aspect", &aspect, &d.value) == TN_OK);
    CHECK(tn_set(projector, "map", &image, &d.value) == TN_OK);
    CHECK(tn_invoke(projector, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const auto clone = out.handle;
    CHECK(clone.type == projector.type && !same(projector, clone) && read(clone, "aspect") == 1.75);
    CHECK(!same(member(projector, "target"), member(clone, "target")));
    CHECK(!same(member(projector, "shadow"), member(clone, "shadow")));
    CHECK(same(member(clone, "map"), map));
    CHECK(tn_invoke(projector, "copy", &plain, 1, &out, &d.value) == TN_OK && same(out.handle, projector));
    CHECK(tn_get(projector, "aspect", &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_invoke(projector, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const auto omitted = out.handle;
    CHECK(tn_get(omitted, "aspect", &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
    const tn_value_t shallow[] = {ref(clone), boolean(false)};
    CHECK(tn_invoke(projector, "copy", shallow, 2, &out, &d.value) == TN_OK && same(out.handle, projector));
    CHECK(read(projector, "aspect") == 1.75 && same(member(projector, "map"), map));
    CHECK(tn_set(clone, "aspect", &clear, &d.value) == TN_OK);
    CHECK(tn_get(clone, "aspect", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
    CHECK(tn_invoke(scene, "add", &source, 1, &out, &d.value) == TN_OK);
    CHECK(tn_object_release(projector, &d.value) == TN_OK);
    CHECK(tn_get(scene, "children", &out, &d.value) == TN_OK && out.kind == TN_VALUE_ARRAY && out.count == 1);
    if (out.kind == TN_VALUE_ARRAY && out.count == 1) {
        const auto child = out.values[0].handle;
        CHECK(child.type == tn_type_id("ProjectorLight") && read(child, "aspect") == 1.75);
        CHECK(same(member(child, "map"), map));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// Public SpotLight type and renderer dispatch, concrete IES handles and shared maps.
void ies_spot_light() {
    const auto own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t ies{}, spot{}, map{}, profile{}, scene{};
    tn_value_t out{}, missing{}, clear{};
    missing.kind = TN_VALUE_UNDEFINED;
    const tn_value_t args[] = {missing, num(2), missing, num(0.5), num(0.25), missing};
    CHECK(tn_construct(ctx, "IESSpotLight", args, 6, &ies, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "SpotLight", nullptr, 0, &spot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Texture", nullptr, 0, &map, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "DataTexture", nullptr, 0, &profile, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    const auto read = [&](tn_handle_t h, const char* name) {
        CHECK(tn_get(h, name, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBER);
        return out.number;
    };
    const auto member = [&](tn_handle_t h, const char* name) {
        CHECK(tn_get(h, name, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        return out.handle;
    };
    CHECK(ies.type != spot.type && ies.type == tn_type_id("IESSpotLight"));
    CHECK(tn_get(ies, "type", &out, &d.value) == TN_OK && text(out) == "SpotLight");
    CHECK(read(ies, "distance") == 0 && read(ies, "angle") == 0.5 && read(ies, "penumbra") == 0.25);
    CHECK(read(ies, "decay") == 2 && read(ies, "power") == 2 * std::acos(-1.0));
    CHECK(tn_get(spot, "iesMap", &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_get(spot, "map", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
    for (const auto key : {"map", "iesMap"})
        CHECK(tn_get(ies, key, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
    const auto image = ref(map), data = ref(profile), source = ref(ies);
    CHECK(tn_set(ies, "map", &image, &d.value) == TN_OK);
    CHECK(tn_set(ies, "iesMap", &data, &d.value) == TN_OK);
    CHECK(tn_set(ies, "iesMap", &source, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(same(member(ies, "map"), map) && same(member(ies, "iesMap"), profile));
    CHECK(tn_invoke(ies, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const auto clone = out.handle;
    CHECK(clone.type == ies.type && !same(clone, ies));
    CHECK(!same(member(ies, "target"), member(clone, "target")));
    CHECK(!same(member(ies, "shadow"), member(clone, "shadow")));
    CHECK(same(member(clone, "map"), map) && same(member(clone, "iesMap"), profile));
    CHECK(tn_set(ies, "map", &clear, &d.value) == TN_OK);
    CHECK(tn_set(ies, "iesMap", &missing, &d.value) == TN_OK);
    CHECK(tn_get(ies, "iesMap", &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
    CHECK(same(member(clone, "map"), map) && same(member(clone, "iesMap"), profile));
    const auto from = ref(clone), plain = ref(spot);
    CHECK(tn_invoke(spot, "copy", &from, 1, &out, &d.value) == TN_OK && same(out.handle, spot));
    CHECK(same(member(spot, "map"), map));
    CHECK(tn_invoke(ies, "copy", &plain, 1, &out, &d.value) == TN_OK && same(out.handle, ies));
    CHECK(tn_get(ies, "iesMap", &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_invoke(ies, "copy", &from, 1, &out, &d.value) == TN_OK && same(out.handle, ies));
    CHECK(same(member(ies, "iesMap"), profile));
    const auto oldShadow = member(ies, "shadow"), oldCamera = member(oldShadow, "camera");
    const auto oldSize = member(oldShadow, "mapSize"), oldTarget = member(ies, "target");
    const auto retained = ref(oldTarget);
    CHECK(tn_invoke(scene, "add", &retained, 1, &out, &d.value) == TN_OK);
    tn_handle_t aim{}, childA{}, childB{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &aim, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &childA, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &childB, &d.value) == TN_OK);
    const auto aimRef = ref(aim), a = ref(childA), b = ref(childB);
    CHECK(tn_set(clone, "target", &aimRef, &d.value) == TN_OK);
    CHECK(tn_invoke(aim, "add", &a, 1, &out, &d.value) == TN_OK);
    const auto sourceShadow = member(clone, "shadow"), camera = member(sourceShadow, "camera");
    CHECK(tn_invoke(camera, "add", &b, 1, &out, &d.value) == TN_OK);
    const auto bias = num(0.125), width = num(256);
    CHECK(tn_set(sourceShadow, "bias", &bias, &d.value) == TN_OK);
    CHECK(tn_set(member(sourceShadow, "mapSize"), "x", &width, &d.value) == TN_OK);
    const tn_value_t shallow[] = {from, boolean(false)};
    CHECK(tn_invoke(ies, "copy", shallow, 2, &out, &d.value) == TN_OK && same(out.handle, ies));
    const auto shadow = member(ies, "shadow"), newCamera = member(shadow, "camera"), target = member(ies, "target");
    CHECK(!same(oldShadow, shadow) && !same(sourceShadow, shadow) && same(member(ies, "shadow"), shadow));
    CHECK(!same(oldCamera, newCamera) && !same(camera, newCamera) && same(member(oldShadow, "camera"), oldCamera));
    CHECK(read(oldShadow, "bias") == 0 && read(shadow, "bias") == 0.125 && read(ies, "shadow.bias") == 0.125);
    CHECK(read(oldSize, "x") == 512 && read(member(shadow, "mapSize"), "x") == 256);
    CHECK(target.type == aim.type && !same(oldTarget, target) && !same(target, aim));
    CHECK(same(member(oldTarget, "parent"), scene));
    CHECK(tn_invoke(scene, "remove", &retained, 1, &out, &d.value) == TN_OK);
    const auto copiedChild = [&](tn_handle_t owner, tn_handle_t original) {
        CHECK(tn_get(owner, "children", &out, &d.value) == TN_OK && out.kind == TN_VALUE_ARRAY && out.count == 1);
        if (out.kind == TN_VALUE_ARRAY && out.count == 1) {
            const auto copy = out.values[0].handle;
            CHECK(copy.type == original.type && !same(copy, original) && same(member(copy, "parent"), owner));
        }
    };
    copiedChild(target, childA);
    copiedChild(newCamera, childB);
    // Copy shares the drawn resources in off-tree target and shadow-camera subgraphs.
    // Both wrapper collectors query these handles before the original graph can die.
    {
        const auto mesh = [&] {
            tn_handle_t geometry{}, material{}, result{};
            CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
            CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
            const tn_value_t parts[] = {ref(geometry), ref(material)};
            CHECK(tn_construct(ctx, "Mesh", parts, 2, &result, &d.value) == TN_OK);
            return result;
        };
        const auto targetMesh = mesh(), cameraMesh = mesh();
        const auto targetRef = ref(targetMesh), cameraRef = ref(cameraMesh);
        CHECK(tn_invoke(target, "add", &targetRef, 1, &out, &d.value) == TN_OK);
        CHECK(tn_invoke(newCamera, "add", &cameraRef, 1, &out, &d.value) == TN_OK);
        const auto verifyDrawn = [&](tn_handle_t owner) {
            tn_handle_t drawn[4]{};
            CHECK(tn_object_drawn_under(owner, nullptr, 0) == 4);
            CHECK(tn_object_drawn_under(owner, drawn, 4) == 4);
            for (const auto node : {targetMesh, cameraMesh}) {
                for (const auto key : {"geometry", "material"}) {
                    const auto expected = member(node, key);
                    int matches = 0;
                    for (const auto h : drawn) if (same(h, expected)) ++matches;
                    CHECK(matches == 1);
                }
            }
        };
        verifyDrawn(ies);
        CHECK(tn_invoke(ies, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        verifyDrawn(out.handle);
        // The target can be part of the normal graph too. Visit each mesh once.
        const auto attached = ref(target);
        CHECK(tn_invoke(ies, "add", &attached, 1, &out, &d.value) == TN_OK);
        verifyDrawn(ies);
        CHECK(tn_invoke(ies, "remove", &attached, 1, &out, &d.value) == TN_OK);
    }
    CHECK(tn_set(spot, "target", &plain, &d.value) == TN_OK);
    CHECK(tn_object_drawn_under(spot, nullptr, 0) == 0);
    CHECK(tn_invoke(spot, "clone", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_set(spot, "target", &aimRef, &d.value) == TN_OK);
    CHECK(tn_invoke(spot, "clone", nullptr, 0, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(scene, "add", &source, 1, &out, &d.value) == TN_OK);
    CHECK(tn_object_release(ies, &d.value) == TN_OK);
    CHECK(tn_object_release(profile, &d.value) == TN_OK);
    CHECK(tn_get(scene, "children", &out, &d.value) == TN_OK && out.kind == TN_VALUE_ARRAY && out.count == 1);
    if (out.count == 1 && out.kind == TN_VALUE_ARRAY) {
        const auto child = out.values[0].handle;
        CHECK(child.type == tn_type_id("IESSpotLight"));
        const auto held = member(child, "iesMap");
        CHECK(held.type == tn_type_id("DataTexture") && same(held, member(clone, "iesMap")));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A SpotLight's target is a shared-owned Object3D like a DirectionalLight's, so a scene that holds it as a
// child hands it to a walk and a clear. A C++-owned target made both throw "not shared-owned" (lamp-room).
void spot_target_in_scene() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, spot{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "SpotLight", nullptr, 0, &spot, &d.value) == TN_OK);
    tn_value_t result{};
    CHECK(tn_get(spot, "target", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
    const tn_handle_t target = result.handle;
    const tn_value_t children[2] = {ref(spot), ref(target)};
    CHECK(tn_invoke(scene, "add", children, 2, &result, &d.value) == TN_OK);
    const tn_value_t args[2] = {boolean(false), boolean(true)};
    CHECK(tn_invoke(scene, "__walk", args, 2, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_ARRAY && result.count == 6);
    CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.kind == TN_VALUE_ARRAY && result.count == 2);
    const tn_value_t targetRef = ref(target);
    CHECK(tn_invoke(scene, "remove", &targetRef, 1, &result, &d.value) == TN_OK);
    CHECK(tn_invoke(scene, "add", &targetRef, 1, &result, &d.value) == TN_OK);
    CHECK(tn_invoke(scene, "clear", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A light's shadow camera is shared-owned like any Object3D. It was a unique_ptr member read through an
// alias, so a scene that held it as a child made __walk, children and clear throw "not shared-owned", and a
// LOD level or a Raycaster camera kept a raw pointer that dangled once the light was freed.
void shadow_camera_in_scene() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    // The standalone LightShadow accepts an omitted camera.
    {
        tn_handle_t blank{}, camera{}, shadow{}, node{}, invalid{};
        tn_value_t result{};
        CHECK(tn_construct(ctx, "LightShadow", nullptr, 0, &blank, &d.value) == TN_OK);
        CHECK(tn_get(blank, "camera", &result, &d.value) == TN_OK && result.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_invoke(blank, "getCamera", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &node, &d.value) == TN_OK);
        const auto wrong = ref(node);
        CHECK(tn_construct(ctx, "LightShadow", &wrong, 1, &invalid, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_construct(ctx, "PerspectiveCamera", nullptr, 0, &camera, &d.value) == TN_OK);
        const auto arg = ref(camera);
        CHECK(tn_construct(ctx, "LightShadow", &arg, 1, &shadow, &d.value) == TN_OK);
        CHECK(tn_get(shadow, "camera", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE && same(result.handle, camera));
        CHECK(tn_set(shadow, "camera", &wrong, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_invoke(shadow, "getCamera", nullptr, 0, &result, &d.value) == TN_OK && same(result.handle, camera));
        const tn_value_t clear{};
        CHECK(tn_set(shadow, "camera", &clear, &d.value) == TN_OK);
        CHECK(tn_invoke(shadow, "getCamera", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
        const auto zero = num(0), one = num(1), size = num(23);
        CHECK(tn_invoke(shadow, "getViewportCount", nullptr, 0, &result, &d.value) == TN_OK && result.number == 1);
        CHECK(tn_invoke(shadow, "getViewport", &one, 1, &result, &d.value) == TN_OK && result.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_invoke(shadow, "getViewport", &zero, 1, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto viewport = result.handle;
        CHECK(tn_set(viewport, "z", &size, &d.value) == TN_OK);
        CHECK(tn_invoke(shadow, "getViewport", &zero, 1, &result, &d.value) == TN_OK && same(result.handle, viewport));
        CHECK(tn_get(shadow, "blurSamples", &result, &d.value) == TN_OK && result.number == 8);
        CHECK(tn_get(shadow, "mapType", &result, &d.value) == TN_OK && result.number == 1009);
        tn_handle_t map{}, pass{}, copy{};
        CHECK(tn_construct(ctx, "RenderTarget", nullptr, 0, &map, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "RenderTarget", nullptr, 0, &pass, &d.value) == TN_OK);
        const auto mapRef = ref(map), passRef = ref(pass);
        CHECK(tn_set(shadow, "map", &mapRef, &d.value) == TN_OK);
        CHECK(tn_set(shadow, "mapPass", &passRef, &d.value) == TN_OK);
        CHECK(tn_set(shadow, "map", &wrong, &d.value) == TN_ERROR_UNSUPPORTED);
        Calls first{}, second{};
        Calls mapTexture{}, passTexture{};
        CHECK(tn_get(map, "texture", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto color = result.handle;
        CHECK(tn_get(pass, "texture", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto extra = result.handle;
        CHECK(tn_set_callback(color, "dispose", recordCall, &mapTexture, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(extra, "dispose", recordCall, &passTexture, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(map, "dispose", recordCall, &first, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(pass, "dispose", recordCall, &second, nullptr, &d.value) == TN_OK);
        first.fail = true;
        CHECK(tn_invoke(shadow, "dispose", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(d.message().find("boom") != std::string::npos && first.invoked == 1 && second.invoked == 0);
        CHECK(mapTexture.invoked == 0 && passTexture.invoked == 0);
        first.fail = false;
        CHECK(tn_invoke(shadow, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_UNDEFINED && first.invoked == 2 && second.invoked == 1);
        CHECK(mapTexture.invoked == 0 && passTexture.invoked == 0);
        CHECK(tn_invoke(map, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_UNDEFINED && first.invoked == 3 && mapTexture.invoked == 0);
        CHECK(tn_invoke(color, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(tn_invoke(extra, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(first.invoked == 3 && second.invoked == 1 && mapTexture.invoked == 1 && passTexture.invoked == 1);
        CHECK(tn_set_callback(color, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(extra, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
        CHECK(tn_get(shadow, "map", &result, &d.value) == TN_OK && same(result.handle, map));
        CHECK(tn_invoke(shadow, "clone", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_set(shadow, "camera", &arg, &d.value) == TN_OK);
        for (auto key : {"biasNode", "filterNode", "shadowNode"}) {
            CHECK(tn_get(shadow, key, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
            CHECK(tn_set(shadow, key, &size, &d.value) == TN_OK);
        }
        CHECK(tn_set(shadow, "blurSamples", &size, &d.value) == TN_OK);
        CHECK(tn_invoke(shadow, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        copy = result.handle;
        CHECK(tn_get(copy, "map", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
        CHECK(tn_get(copy, "mapPass", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
        CHECK(tn_get(copy, "camera", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE && !same(result.handle, camera));
        for (auto key : {"biasNode", "filterNode"}) {
            CHECK(tn_get(copy, key, &result, &d.value) == TN_OK && result.number == 23);
            CHECK(tn_set(copy, key, &clear, &d.value) == TN_OK);
        }
        CHECK(tn_get(copy, "shadowNode", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
        CHECK(tn_get(copy, "blurSamples", &result, &d.value) == TN_OK && result.number == 23);
        const auto source = ref(copy);
        CHECK(tn_invoke(shadow, "copy", &source, 1, &result, &d.value) == TN_OK && same(result.handle, shadow));
        CHECK(tn_get(shadow, "biasNode", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
        CHECK(tn_get(shadow, "shadowNode", &result, &d.value) == TN_OK && result.number == 23);
        CHECK(tn_get(shadow, "mapPass", &result, &d.value) == TN_OK && same(result.handle, pass));
        CHECK(tn_set_callback(map, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
        CHECK(tn_set_callback(pass, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
        CHECK(tn_object_release(shadow, &d.value) == TN_OK);
        CHECK(tn_get(viewport, "z", &result, &d.value) == TN_OK && result.number == 23);
        CHECK(tn_invoke(blank, "getViewport", &zero, 1, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        CHECK(tn_get(result.handle, "z", &result, &d.value) == TN_OK && result.number == 1);
    }
    for (const char* type : {"DirectionalLight", "PointLight", "SpotLight"}) {
        tn_handle_t scene{}, light{}, lod{}, caster{};
        CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, type, nullptr, 0, &light, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "LOD", nullptr, 0, &lod, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "Raycaster", nullptr, 0, &caster, &d.value) == TN_OK);
        tn_value_t result{};
        CHECK(tn_get(light, "shadow", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const tn_handle_t shadow = result.handle;
        CHECK(tn_get(shadow, "camera", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const tn_handle_t camera = result.handle;
        const tn_value_t cameraRef = ref(camera);
        CHECK(tn_invoke(scene, "add", &cameraRef, 1, &result, &d.value) == TN_OK);
        const tn_value_t args[2] = {boolean(false), boolean(true)};
        CHECK(tn_invoke(scene, "__walk", args, 2, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_ARRAY && result.count == 4);
        CHECK(tn_get(scene, "children", &result, &d.value) == TN_OK && result.kind == TN_VALUE_ARRAY && result.count == 1);
        // The same camera is also a LOD level and a Raycaster's camera, then the light goes first.
        const tn_value_t level[2] = {cameraRef, num(10)};
        CHECK(tn_invoke(lod, "addLevel", level, 2, &result, &d.value) == TN_OK);
        CHECK(tn_set(caster, "camera", &cameraRef, &d.value) == TN_OK);
        CHECK(tn_object_release(shadow, &d.value) == TN_OK);
        CHECK(tn_object_release(light, &d.value) == TN_OK);
        CHECK(tn_object_release(camera, &d.value) == TN_OK);
        CHECK(tn_invoke(scene, "__walk", args, 2, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_ARRAY && result.count == 2);  // the LOD took the camera from the scene
        CHECK(tn_get(caster, "camera", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        CHECK(tn_get(lod, "levels", &result, &d.value) == TN_OK && result.kind == TN_VALUE_ARRAY && result.count == 1);
        CHECK(tn_invoke(lod, "clear", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(tn_invoke(scene, "clear", nullptr, 0, &result, &d.value) == TN_OK);
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// `__bind`: a PropertyBinding binds and answers its reason and target in one call.
void property_bind() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t root{}, hip{}, bound{}, missing{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &root, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &hip, &d.value) == TN_OK);
    tn_value_t name{};
    name.kind = TN_VALUE_STRING;
    name.text = "hip";
    name.count = 3;
    CHECK(tn_set(hip, "name", &name, &d.value) == TN_OK);
    tn_value_t result{};
    const tn_value_t child = ref(hip);
    CHECK(tn_invoke(root, "add", &child, 1, &result, &d.value) == TN_OK);
    for (const auto& [path, out] : {std::pair{"hip.position", &bound}, std::pair{"leg.position", &missing}}) {
        tn_value_t args[2] = {ref(root), {}};
        args[1].kind = TN_VALUE_STRING;
        args[1].text = path;
        args[1].count = std::strlen(path);
        CHECK(tn_construct(ctx, "PropertyBinding", args, 2, out, &d.value) == TN_OK);
    }
    CHECK(tn_invoke(bound, "__bind", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_ARRAY && result.count == 2);
    if (result.count == 2) {
        CHECK(result.values[0].kind == TN_VALUE_STRING && text(result.values[0]).empty());
        CHECK(result.values[1].kind == TN_VALUE_HANDLE && same(result.values[1].handle, hip));
    }
    CHECK(tn_invoke(missing, "__bind", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_ARRAY && result.count == 2);
    if (result.count == 2) {
        CHECK(text(result.values[0]).find("No target node found") != std::string::npos);
        CHECK(result.values[1].kind == TN_VALUE_NULL);
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-540: TSL by name through the C ABI, the table the V8 back end shares. Midway's first call is
// a class field `uniform(0)`; its graph then reaches a node material and compiles.
tn_value_t stringValue(const char* literal);
tn_value_t bytes(const char* type, const void* data, uint64_t count);

void tsl_call() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto number = [](double n) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NUMBER; a.number = n; return a; };
    const auto nodeArg = [](uint64_t id) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NODE; a.node = id; return a; };

    uint64_t clock = 0, scaled = 0, uv = 0, color = 0, unknown = 0;
    const tn_tsl_arg_t zero = number(0);
    CHECK(tn_tsl_call(ctx, "uniform", nullptr, &zero, 1, &clock, &d.value) == TN_OK && clock != 0);
    const tn_tsl_arg_t two = number(2);
    CHECK(tn_tsl_call(ctx, "mul", &clock, &two, 1, &scaled, &d.value) == TN_OK && scaled != 0);
    CHECK(tn_tsl_call(ctx, "uv", nullptr, nullptr, 0, &uv, &d.value) == TN_OK);
    const tn_tsl_arg_t parts[3] = {nodeArg(uv), nodeArg(scaled), number(1)};
    CHECK(tn_tsl_call(ctx, "vec4", nullptr, parts, 3, &color, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "noSuchNode", nullptr, nullptr, 0, &unknown, &d.value) == TN_ERROR_UNSUPPORTED && unknown == 0);
    tn_diagnostic_release(&d.value);
    // three's denoise converts its input to a texture itself (DenoiseNode.js: convertToTexture(node)), so a
    // computed node is a valid input: the template denoises SSGI's AO, which the engine's ssgi answers as vec4(1).
    {
        uint64_t depth = 0, denoised = 0;
        const tn_tsl_arg_t source = nodeArg(color);
        CHECK(tn_tsl_call(ctx, "convertToTexture", nullptr, &source, 1, &depth, &d.value) == TN_OK);
        const tn_tsl_arg_t inputs[3] = {nodeArg(color), nodeArg(depth), nodeArg(depth)};
        CHECK(tn_tsl_call(ctx, "denoise", nullptr, inputs, 3, &denoised, &d.value) == TN_OK && denoised != 0);
        tn_diagnostic_release(&d.value);
    }
    const tn_tsl_arg_t stale = nodeArg(999999);
    CHECK(tn_tsl_call(ctx, "sin", nullptr, &stale, 1, &unknown, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);

    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", color, &d.value) == TN_OK);
    CHECK(tn_tsl_compile(material, nullptr, &d.value) == TN_OK);
    tn::engine::shader::Program direct(tn::engine::shader::Stage::Fragment);
    {
        tn::engine::shader::tsl::Build build(direct);
        direct.output("color", tn::engine::shader::graph::lower(tn::abi::shaderNode(material, "colorNode"), direct));
    }

    const auto handleArg = [](tn_handle_t h) {
        tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_HANDLE;
        std::memcpy(&a.reserved, &h, 4); std::memcpy(&a.node, reinterpret_cast<const char*>(&h) + 4, 8);
        return a;
    };
    const auto stringArg = [](const char* s) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_STRING; a.text = s; return a; };

    // Both node materials use the existing lit programs. A lone emissive node
    // cannot be compiled by the basic colorNode-only validation path.
    for (const char* name : {"MeshLambertNodeMaterial", "MeshPhongNodeMaterial"}) {
        const bool phong = std::string_view(name) == "MeshPhongNodeMaterial";
        const auto classic = phong ? "MeshPhongMaterial" : "MeshLambertMaterial";
        tn_handle_t lit{}, plain{}, target{}, geometry{}, mesh{};
        const auto status = tn_construct(ctx, name, nullptr, 0, &lit, &d.value);
        CHECK(status == TN_OK);
        if (status != TN_OK) continue;
        CHECK(lit.type == tn_type_id(name) && lit.type != tn_type_id(classic));
        CHECK(tn_construct(ctx, classic, nullptr, 0, &plain, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, name, nullptr, 0, &target, &d.value) == TN_OK);
        const auto* material = static_cast<const tn::engine::Material*>(tn::abi::objectOf(lit)->ptr.get());
        CHECK(material->nodeMaterial && !material->rawNodeMaterial);
        CHECK(material->type == (phong ? tn::engine::MaterialType::Phong : tn::engine::MaterialType::Lambert));
        tn_value_t out{};
        CHECK(tn_get(lit, "type", &out, &d.value) == TN_OK && text(out) == name);
        CHECK(tn_get(lit, "lights", &out, &d.value) == TN_OK && out.kind == TN_VALUE_BOOL && out.boolean);
        CHECK(tn_get(lit, "shininess", &out, &d.value) == (phong ? TN_OK : TN_ERROR_UNSUPPORTED));
        if (phong) CHECK(out.kind == TN_VALUE_NUMBER && out.number == 30);
        CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
        const tn_value_t args[] = {ref(geometry), ref(lit)};
        CHECK(tn_construct(ctx, "Mesh", args, 2, &mesh, &d.value) == TN_OK);
        CHECK(tn_get(mesh, "material", &out, &d.value) == TN_OK && same(out.handle, lit));
        const tn_tsl_arg_t rgb[] = {number(0.125), number(0.25), number(0.5)};
        uint64_t emission = 0;
        CHECK(tn_tsl_call(ctx, "vec3", nullptr, rgb, 3, &emission, &d.value) == TN_OK && emission);
        // A shadow-only override or light selection cannot establish a color-pass graph.
        tn_handle_t lamp{};
        CHECK(tn_construct(ctx, "DirectionalLight", nullptr, 0, &lamp, &d.value) == TN_OK);
        const auto light = handleArg(lamp);
        uint64_t lights = 0, mask = 0;
        CHECK(tn_tsl_call(ctx, "lights", nullptr, &light, 1, &lights, &d.value) == TN_OK && lights);
        CHECK(tn_tsl_call(ctx, "lessThan", &clock, &two, 1, &mask, &d.value) == TN_OK && mask);
        const auto isolated = [&](const char* slot, uint64_t id) {
            CHECK(tn_tsl_set(ctx, lit, slot, id, &d.value) == TN_OK);
            CHECK(tn::abi::shaderNode(lit, slot) != nullptr);
            CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_ERROR_INVALID_STATE);
            CHECK(d.message() == "TN_TSL_GRAPH_MISSING");
            CHECK(tn_tsl_set(ctx, lit, slot, 0, &d.value) == TN_OK);
        };
        isolated("castShadowPositionNode", emission);
        isolated("maskShadowNode", mask);
        isolated("lightsNode", lights);
        CHECK(tn_tsl_release(ctx, mask, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", emission, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, plain, "emissiveNode", emission, &d.value) != TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "roughnessNode", emission, &d.value) != TN_OK);
        CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_OK);
        // Inspect the ABI output itself: Basic has no ambient term and only Phong
        // lowers a Blinn-Phong exponent and specular color.
        const auto path = (std::filesystem::temp_directory_path() / ("tn-graph-" + material->uuid + ".wgsl")).string();
        const auto compile = [&]() {
            CHECK(tn_tsl_compile(lit, path.c_str(), &d.value) == TN_OK);
            std::ifstream file(path);
            const std::string source{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
            file.close();
            CHECK(std::remove(path.c_str()) == 0);
            return source;
        };
        const auto wgsl = compile();
        CHECK(wgsl.find("f_ambient:") != std::string::npos);
        CHECK((wgsl.find("f_shininess:") != std::string::npos) == phong);
        CHECK((wgsl.find("f_specular:") != std::string::npos) == phong);
        CHECK(wgsl.find("f_emissive:") == std::string::npos);
        const tn_tsl_arg_t rgba[] = {number(0.625), number(0.75), number(0.875), number(0.375)};
        uint64_t output = 0;
        CHECK(tn_tsl_call(ctx, "vec4", nullptr, rgba, 4, &output, &d.value) == TN_OK && output);
        CHECK(tn_tsl_set(ctx, lit, "backdropNode", output, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "backdropAlphaNode", clock, &d.value) == TN_OK);
        const auto mixed = compile();
        CHECK(mixed.find("0.625f") != std::string::npos && mixed.find("mix(") != std::string::npos);
        CHECK(tn_tsl_set(ctx, lit, "backdropNode", 0, &d.value) == TN_OK);
        CHECK(compile() == wgsl);
        CHECK(tn_tsl_set(ctx, lit, "backdropAlphaNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "outputNode", output, &d.value) == TN_OK);
        CHECK(compile().find("0.375f") != std::string::npos);
        CHECK(tn_tsl_set(ctx, lit, "outputNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_release(ctx, output, &d.value) == TN_OK);
        CHECK(compile() == wgsl);
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "receivedShadowPositionNode", emission, &d.value) == TN_OK);
        {
            namespace s = tn::engine::shader;
            s::VertexVariant variant;
            variant.nodes = material->nodes;
            const auto program = phong ? s::buildPhong(variant, {"D"}) : s::buildLambert(variant, {"D"});
            CHECK(program.diagnostics.empty());
            const auto stage = s::buildStage(program.fragment, 1);
            CHECK(stage.wgsl.ok() && stage.wgsl.code.find("0.125f") != std::string::npos);
        }
        CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_ERROR_INVALID_STATE);
        CHECK(tn_tsl_set(ctx, lit, "receivedShadowPositionNode", 0, &d.value) == TN_OK);
        {
            tn::engine::shader::MaterialNodes empty;
            std::vector<std::string> names;
            CHECK(empty.key().size() == 20 * std::string_view("5:null;").size());
            CHECK(empty.canonicalKey(names) == empty.key());
            const auto fromNode = ref(lit);
            const auto noLights = boolean(false);
            CHECK(tn_set(lit, "lights", &noLights, &d.value) == TN_OK);
            CHECK(tn_tsl_set(ctx, lit, "contextNode", emission, &d.value) == TN_OK);
            CHECK(tn_invoke(plain, "copy", &fromNode, 1, &out, &d.value) == TN_OK);
            const auto& classicMaterial = *static_cast<const tn::engine::Material*>(tn::abi::objectOf(plain)->ptr.get());
            CHECK(classicMaterial.lights && classicMaterial.unsupportedGraphs.empty());
            CHECK(tn_tsl_set(ctx, lit, "contextNode", 0, &d.value) == TN_OK);
            const auto yesLights = boolean(true);
            CHECK(tn_set(lit, "lights", &yesLights, &d.value) == TN_OK);
        }
        // The graph is real material state even for passes the renderer cannot yet execute.
        for (const auto* slot : {"geometryNode", "contextNode", "castShadowNode", "receivedShadowNode"}) {
            CHECK(tn_tsl_set(ctx, lit, slot, emission, &d.value) == TN_OK);
            CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_ERROR_INVALID_STATE);
            CHECK(tn_invoke(lit, "clone", nullptr, 0, &out, &d.value) == TN_OK);
            const auto copied = out.handle;
            CHECK(tn_tsl_set(ctx, lit, slot, 0, &d.value) == TN_OK);
            CHECK(tn::abi::shaderNode(copied, slot) == tn::abi::tslNode(ctx, emission));
            CHECK(tn_object_release(copied, &d.value) == TN_OK);
        }
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", emission, &d.value) == TN_OK);
        // Validate each lit slot in isolation. No emissive contribution can stand in for a missing slot.
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", 0, &d.value) == TN_OK);
        const auto bareKey = material->nodes.key();
        CHECK(tn_tsl_set(ctx, plain, "envNode", emission, &d.value) != TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "envNode", emission, &d.value) == TN_OK);
        CHECK(tn::abi::shaderNode(lit, "envNode") == tn::abi::tslNode(ctx, emission));
        const auto multiplyEnv = compile();
        CHECK(multiplyEnv.find("u.f_tnLitReflectivity") != std::string::npos);
        CHECK(multiplyEnv.find("0.125f") != std::string::npos);
        const auto factor = num(0.375), mixOp = num(1), addOp = num(2), mulOp = num(0);
        const auto versionBeforeEnv = material->version();
        CHECK(tn_set(lit, "reflectivity", &factor, &d.value) == TN_OK);
        CHECK(material->version() != versionBeforeEnv && material->reflectivity == 0.375);
        CHECK(compile() == multiplyEnv);  // uniform changes reuse the same shader
        CHECK(tn_set(lit, "combine", &mixOp, &d.value) == TN_OK);
        const auto mixEnv = compile();
        CHECK(mixEnv != multiplyEnv && mixEnv.find("u.f_tnLitReflectivity") != std::string::npos);
        CHECK(tn_set(lit, "combine", &addOp, &d.value) == TN_OK);
        const auto addEnv = compile();
        CHECK(addEnv != mixEnv && addEnv != multiplyEnv && addEnv.find("u.f_tnLitReflectivity") != std::string::npos);
        CHECK(tn_set(lit, "combine", &mulOp, &d.value) == TN_OK);
        CHECK(compile() == multiplyEnv);
        const auto lightOff = boolean(false), lightOn = boolean(true);
        CHECK(tn_set(lit, "lights", &lightOff, &d.value) == TN_OK);
        CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_ERROR_INVALID_STATE);
        CHECK(tn_set(lit, "lights", &lightOn, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "envNode", 0, &d.value) == TN_OK);
        CHECK(material->nodes.key() == bareKey);
        for (const auto* slot : {"normalNode", "aoNode", "lightMapNode"}) {
            const bool scalar = std::string_view(slot) == "aoNode";
            const auto id = scalar ? clock : emission;
            CHECK(tn_tsl_set(ctx, plain, slot, id, &d.value) != TN_OK);
            CHECK(tn_tsl_set(ctx, lit, slot, id, &d.value) == TN_OK);
            CHECK(tn::abi::shaderNode(lit, slot) == tn::abi::tslNode(ctx, id));
            CHECK(material->nodes.key() != bareKey);
            const auto source = compile();
            CHECK(source.find(scalar ? "u.f_" + tn::abi::tslNode(ctx, clock)->name : "0.125f") != std::string::npos);
            CHECK(source.find("u.f_emissive") != std::string::npos);
            CHECK(tn_tsl_set(ctx, lit, slot, 0, &d.value) == TN_OK);
            CHECK(material->nodes.key() == bareKey);
        }
        CHECK(tn_tsl_set(ctx, lit, "normalNode", emission, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "aoNode", clock, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "lightMapNode", emission, &d.value) == TN_OK);
        {
            namespace s = tn::engine::shader;
            s::VertexVariant variant;
            variant.normalMap = true;
            variant.nodes = material->nodes;
            const auto program = phong ? s::buildPhong(variant) : s::buildLambert(variant);
            CHECK(program.diagnostics.empty());
            const auto stage = s::buildStage(program.fragment, 1);
            CHECK(stage.wgsl.ok() && stage.wgsl.code.find("normalMap") == std::string::npos);
            // PhongLightingModel.indirect: ((hemisphere + ambient + lightMap) * AO) * BRDF.
            const auto& f = program.fragment;
            const auto& indirect = f.expr(program.indirectDiffuse);
            CHECK(indirect.op == s::Op::Mul);
            const auto& attenuated = f.expr(indirect.args[0]);
            CHECK(attenuated.op == s::Op::Mul && f.expr(attenuated.args[1]).type == s::Type::f32());
            const auto& irradiance = f.expr(attenuated.args[0]);
            CHECK(irradiance.op == s::Op::Add && f.expr(irradiance.args[0]).op == s::Op::Add);
        }
        CHECK(tn_tsl_set(ctx, lit, "normalNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "aoNode", 0, &d.value) == TN_OK);
        const auto disable = boolean(false), enable = boolean(true);
        CHECK(tn_set(lit, "lights", &disable, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "lightsNode", lights, &d.value) == TN_OK);
        CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_ERROR_INVALID_STATE);
        CHECK(tn_set(lit, "lights", &enable, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "lightsNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "lightMapNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", emission, &d.value) == TN_OK);
        CHECK(compile() == wgsl);
        // Each Phong slot must drive the BRDF by itself and displace only its own uniform.
        for (const auto* slot : {"shininessNode", "specularNode"}) {
            CHECK(tn_tsl_set(ctx, plain, slot, emission, &d.value) != TN_OK);
            if (!phong) CHECK(tn_tsl_set(ctx, lit, slot, emission, &d.value) != TN_OK);
        }
        if (phong) {
            CHECK(tn_tsl_set(ctx, lit, "emissiveNode", 0, &d.value) == TN_OK);
            const auto initial = material->nodes.key();
            CHECK(tn_tsl_set(ctx, lit, "shininessNode", clock, &d.value) == TN_OK);
            const auto gloss = compile();
            CHECK(gloss.find("f_shininess:") == std::string::npos);
            CHECK(gloss.find("u.f_" + tn::abi::tslNode(ctx, clock)->name) != std::string::npos);
            CHECK(gloss.find("u.f_specular") != std::string::npos);
            CHECK(gloss.find("max(") != std::string::npos && (gloss.find("1e-04f") != std::string::npos || gloss.find("0.0001f") != std::string::npos));
            CHECK(material->nodes.key() != initial);
            CHECK(tn_tsl_set(ctx, lit, "shininessNode", 0, &d.value) == TN_OK);
            CHECK(tn_tsl_set(ctx, lit, "specularNode", emission, &d.value) == TN_OK);
            const auto tint = compile();
            CHECK(tint.find("f_specular:") == std::string::npos);
            CHECK(tint.find("0.125f") != std::string::npos && tint.find("u.f_shininess") != std::string::npos);
            CHECK(material->nodes.key() != initial);
            const auto bad = num(2);
            CHECK(tn_set(lit, "specularNode", &bad, &d.value) != TN_OK);
            CHECK(tn::abi::shaderNode(lit, "specularNode") == tn::abi::tslNode(ctx, emission));
            CHECK(tn_tsl_set(ctx, lit, "shininessNode", clock, &d.value) == TN_OK);
            const auto both = compile();
            CHECK(both.find("f_shininess:") == std::string::npos && both.find("f_specular:") == std::string::npos);
            const auto src = ref(lit);
            CHECK(tn_invoke(target, "copy", &src, 1, &out, &d.value) == TN_OK);
            CHECK(tn_invoke(lit, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
            const auto duplicate = out.handle;
            tn_handle_t lambert{};
            CHECK(tn_construct(ctx, "MeshLambertNodeMaterial", nullptr, 0, &lambert, &d.value) == TN_OK);
            const auto other = ref(lambert);
            CHECK(tn_invoke(target, "copy", &other, 1, &out, &d.value) == TN_OK);
            CHECK(tn_tsl_set(ctx, lit, "shininessNode", 0, &d.value) == TN_OK);
            CHECK(tn_tsl_set(ctx, lit, "specularNode", 0, &d.value) == TN_OK);
            CHECK(material->nodes.key() == initial);
            CHECK(tn_tsl_compile(lit, nullptr, &d.value) == TN_ERROR_INVALID_STATE);
            for (const auto kept : {target, duplicate}) {
                CHECK(tn::abi::shaderNode(kept, "shininessNode") == tn::abi::tslNode(ctx, clock));
                CHECK(tn::abi::shaderNode(kept, "specularNode") == tn::abi::tslNode(ctx, emission));
            }
            CHECK(tn_object_release(lambert, &d.value) == TN_OK);
            CHECK(tn_object_release(duplicate, &d.value) == TN_OK);
            CHECK(tn_tsl_set(ctx, lit, "emissiveNode", emission, &d.value) == TN_OK);
            CHECK(compile() == wgsl);
        }
        const auto graph = tn::abi::shaderNode(lit, "emissiveNode");
        CHECK(graph != nullptr);
        const auto off = boolean(false), from = ref(lit), base = ref(plain);
        CHECK(tn_set(lit, "lights", &off, &d.value) == TN_OK);
        // r188 NodeMaterial.setupLighting keeps diffuse + emissive when scene lighting is off.
        const auto unlit = compile();
        CHECK(unlit.find("f_ambient:") == std::string::npos);
        CHECK(unlit.find("light0Color") == std::string::npos);
        CHECK(unlit.find("f_shininess:") == std::string::npos);
        CHECK(unlit.find("f_specular:") == std::string::npos);
        CHECK(unlit.find("f_emissive:") == std::string::npos);
        CHECK(unlit.find("0.125") != std::string::npos);
        CHECK(unlit.find("f_diffuse).xyz") != std::string::npos);
        // A nonempty explicit list still lights this material. An empty one leaves it unlit.
        uint64_t empty = 0;
        CHECK(tn_tsl_call(ctx, "lights", nullptr, nullptr, 0, &empty, &d.value) == TN_OK && empty);
        CHECK(tn_tsl_set(ctx, lit, "lightsNode", empty, &d.value) == TN_OK);
        CHECK(compile() == unlit);
        CHECK(tn_tsl_set(ctx, lit, "lightsNode", lights, &d.value) == TN_OK);
        CHECK(compile() == wgsl);
        CHECK(tn_tsl_set(ctx, lit, "lightsNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_release(ctx, empty, &d.value) == TN_OK);
        CHECK(tn_tsl_release(ctx, lights, &d.value) == TN_OK);
        CHECK(tn_object_release(lamp, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "colorNode", color, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", 0, &d.value) == TN_OK);
        const auto uniformEmission = compile();
        CHECK(uniformEmission.find("u.f_emissive") != std::string::npos);
        CHECK(uniformEmission.find("f_ambient:") == std::string::npos);
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", emission, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, lit, "colorNode", 0, &d.value) == TN_OK);
        CHECK(tn_invoke(lit, "copy", &base, 1, &out, &d.value) == TN_OK && same(out.handle, lit));
        CHECK(tn::abi::shaderNode(lit, "emissiveNode") == graph);
        CHECK(tn_tsl_set(ctx, lit, "colorNode", color, &d.value) == TN_OK);
        CHECK(tn_invoke(target, "copy", &from, 1, &out, &d.value) == TN_OK && same(out.handle, target));
        CHECK(tn_invoke(lit, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        const auto clone = out.handle;
        CHECK(!same(clone, lit) && clone.type == lit.type);
        CHECK(tn_tsl_set(ctx, lit, "emissiveNode", 0, &d.value) == TN_OK);
        CHECK(tn_tsl_release(ctx, emission, &d.value) == TN_OK);
        for (const auto copy : {target, clone}) {
            CHECK(tn_get(copy, "type", &out, &d.value) == TN_OK && text(out) == name);
            CHECK(tn_get(copy, "lights", &out, &d.value) == TN_OK && !out.boolean);
            CHECK(tn::abi::shaderNode(copy, "emissiveNode") == graph);
            CHECK(tn::abi::shaderNode(copy, "colorNode") == tn::abi::shaderNode(lit, "colorNode"));
            CHECK(tn_tsl_compile(copy, nullptr, &d.value) == TN_OK);
        }
    }

    // SpotLight subclasses have their own ABI class even with the shared scene type.
    for (const auto* name : {"IESSpotLight", "ProjectorLight"}) {
        tn_handle_t lamp{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &lamp, &d.value) == TN_OK);
        const auto light = handleArg(lamp), wrong = handleArg(material);
        for (const char* op : {"lightShadowMatrix", "lights"}) {
            uint64_t id = 0;
            CHECK(tn_tsl_call(ctx, op, nullptr, &light, 1, &id, &d.value) == TN_OK && id != 0);
            if (id) CHECK(tn_tsl_release(ctx, id, &d.value) == TN_OK);
            CHECK(tn_tsl_call(ctx, op, nullptr, &wrong, 1, &id, &d.value) != TN_OK && id == 0);
            tn_diagnostic_release(&d.value);
        }
    }

    // Snow reads instanceIndex in a fragment's opacity; the index must arrive from the vertex stage.
    for (const char* name : {"instanceIndex", "vertexIndex"}) {
        uint64_t index = 0, scalar = 0, indexedColor = 0;
        const std::string constant = std::string("constant:") + name;
        CHECK(tn_tsl_call(ctx, constant.c_str(), nullptr, nullptr, 0, &index, &d.value) == TN_OK);
        const auto value = nodeArg(index);
        CHECK(tn_tsl_call(ctx, "float", nullptr, &value, 1, &scalar, &d.value) == TN_OK);
        const tn_tsl_arg_t rgba[] = {nodeArg(scalar), number(0), number(0), number(1)};
        CHECK(tn_tsl_call(ctx, "vec4", nullptr, rgba, 4, &indexedColor, &d.value) == TN_OK);
        const float position[4] = {1, 2, 3, 1};
        const tn_value_t attributeArgs[] = {bytes("Float32Array", position, 4), num(4)};
        tn_handle_t attribute{};
        CHECK(tn_construct(ctx, "BufferAttribute", attributeArgs, 2, &attribute, &d.value) == TN_OK);
        const tn_tsl_arg_t storageArgs[] = {handleArg(attribute), stringArg("vec4"), stringArg("points"), nodeArg(index)};
        uint64_t element = 0, carried = 0, combined = 0;
        CHECK(tn_tsl_call(ctx, "storage:object", nullptr, storageArgs, 4, &element, &d.value) == TN_OK);
        const auto elementArg = nodeArg(element);
        CHECK(tn_tsl_call(ctx, "varying", nullptr, &elementArg, 1, &carried, &d.value) == TN_OK);
        const auto carriedArg = nodeArg(carried);
        CHECK(tn_tsl_call(ctx, "add", &indexedColor, &carriedArg, 1, &combined, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, material, "colorNode", combined, &d.value) == TN_OK);
        CHECK(tn_tsl_compile(material, nullptr, &d.value) == TN_OK);
        tn_diagnostic_release(&d.value);
        tn::engine::shader::VertexVariant variant;
        variant.nodes.colorNode = tn::abi::shaderNode(material, "colorNode");
        uint64_t positionNode = 0;
        CHECK(tn_tsl_call(ctx, "swizzle:xyz", &element, nullptr, 0, &positionNode, &d.value) == TN_OK);
        CHECK(tn_tsl_set(ctx, material, "positionNode", positionNode, &d.value) == TN_OK);
        variant.nodes.positionNode = tn::abi::shaderNode(material, "positionNode");
        const auto programs = tn::engine::shader::buildSprite(variant);
        const auto vertex = tn::engine::shader::buildStage(programs.vertex);
        const auto fragment = tn::engine::shader::buildStage(programs.fragment);
        CHECK(vertex.wgsl.ok() && fragment.wgsl.ok());
        size_t storageBindings = 0;
        for (const auto& binding : vertex.bindings)
            storageBindings += binding.kind == tn::engine::shader::BindingKind::Storage;
        CHECK(storageBindings == 1);  // The sprite's position and fragment varying share this storage.

        CHECK(vertex.wgsl.code.find("var<storage") != std::string::npos);
        CHECK(fragment.wgsl.code.find("var<storage") == std::string::npos);
        CHECK(vertex.wgsl.code.find(std::string("@builtin(") + (std::string(name) == "instanceIndex" ? "instance_index" : "vertex_index")) != std::string::npos);
        CHECK(fragment.wgsl.code.find("@interpolate(flat)") != std::string::npos);
    }
    CHECK(tn_tsl_set(ctx, material, "colorNode", color, &d.value) == TN_OK);

    // A native struct selects typed members into the material graph; no JS shader builder.
    const tn_tsl_arg_t layout[] = {stringArg("Sample"), stringArg("colour"), stringArg("vec4"), stringArg("weight"), stringArg("float")};
    uint64_t schema = 0, sample = 0, member = 0;
    CHECK(tn_tsl_call(ctx, "struct", nullptr, layout, 5, &schema, &d.value) == TN_OK);
    const tn_tsl_arg_t values[] = {nodeArg(color), number(0.5)};
    CHECK(tn_tsl_call(ctx, "struct:new", &schema, values, 2, &sample, &d.value) == TN_OK);
    const auto colourName = stringArg("colour");
    CHECK(tn_tsl_call(ctx, "struct:get", &sample, &colourName, 1, &member, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", member, &d.value) == TN_OK);
    CHECK(tn_tsl_compile(material, nullptr, &d.value) == TN_OK);
    tn::engine::shader::Program selected(tn::engine::shader::Stage::Fragment);
    {
        tn::engine::shader::tsl::Build build(selected);
        selected.output("color", tn::engine::shader::graph::lower(tn::abi::shaderNode(material, "colorNode"), selected));
    }
    CHECK(selected.dump(true) == direct.dump(true));
    const auto missingName = stringArg("missing");
    CHECK(tn_tsl_call(ctx, "struct:get", &sample, &missingName, 1, &unknown, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    const tn_tsl_arg_t invalidLayout[] = {stringArg("Bad"), stringArg("value"), stringArg("not-a-type")};
    CHECK(tn_tsl_call(ctx, "struct", nullptr, invalidLayout, 3, &unknown, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    for (const auto id : {schema, sample, member}) CHECK(tn_tsl_release(ctx, id, &d.value) == TN_OK);

    // pmremTexture takes the texture object itself as a handle argument.
    tn_handle_t sky{};
    CHECK(tn_construct(ctx, "DataTexture", nullptr, 0, &sky, &d.value) == TN_OK);
    uint64_t direction = 0, pmrem = 0, lit = 0;
    const tn_tsl_arg_t axes[3] = {number(0), number(1), number(0)};
    CHECK(tn_tsl_call(ctx, "vec3", nullptr, axes, 3, &direction, &d.value) == TN_OK);
    const tn_tsl_arg_t sampled[3] = {handleArg(sky), nodeArg(direction), number(0.5)};
    CHECK(tn_tsl_call(ctx, "pmremTexture", nullptr, sampled, 3, &pmrem, &d.value) == TN_OK && pmrem != 0);
    const tn_tsl_arg_t opaque[2] = {nodeArg(pmrem), number(1)};
    CHECK(tn_tsl_call(ctx, "vec4", nullptr, opaque, 2, &lit, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", lit, &d.value) == TN_OK);
    CHECK(tn_tsl_compile(material, nullptr, &d.value) == TN_OK);
    {
        namespace g = tn::engine::shader::graph;
        uint64_t serial = 0;
        auto first = std::make_shared<tn::engine::Texture>();
        auto second = std::make_shared<tn::engine::Texture>();
        // Render-target textures are sampleable without CPU pixels.
        auto target = tn::engine::RenderTarget::make(1, 1, 1009);
        first = target->texture;
        auto target2 = tn::engine::RenderTarget::make(1, 1, 1009);
        second = target2->texture;
        const auto texture = tn::abi::tslCall("texture", nullptr, {tn::abi::TslArg::objectOf("Texture", first)}, serial);
        const auto other = tn::abi::tslCall("texture", nullptr, {tn::abi::TslArg::objectOf("Texture", first)}, serial);
        auto copy = std::make_shared<g::NodeData>(*texture);
        const auto key = g::key(texture);
        const auto receiver = tn::abi::TslArg::of(texture);
        CHECK(tn::abi::tslCall("textureValue", &receiver, {tn::abi::TslArg::objectOf("Texture", second)}, serial) == texture);
        CHECK(texture->textureObject() == second && copy->textureObject() == second);
        // Both read `first` under one binding, as r187 merges TextureNodes by value.uuid; `.value` moves only its own.
        CHECK(other->textureObject() == first && other->name == texture->name);
        CHECK(g::key(texture) == key);
        // three's placeholder, `texture(new Texture())` then `.value = target.texture` (the exposure meter).
        const auto placeholder = std::make_shared<tn::engine::Texture>();
        const auto holder = tn::abi::tslCall("texture", nullptr, {tn::abi::TslArg::objectOf("Texture", placeholder)}, serial);
        CHECK(holder && holder->textureObject() == placeholder);
        const auto holderReceiver = tn::abi::TslArg::of(holder);
        CHECK(tn::abi::tslCall("textureValue", &holderReceiver, {tn::abi::TslArg::objectOf("Texture", target->texture)}, serial) == holder);
        CHECK(holder->textureObject() == target->texture);
        // Dimensions must query the bound texture, retaining its owner and deferred producer.
        using tn::abi::TslArg;
        using namespace tn::engine::shader;
        const auto biased = tn::abi::tslCall("bias", &holderReceiver, {TslArg::of(-0.5)}, serial);
        CHECK(biased);
        if (!biased) { tn_context_destroy(ctx, &d.value); return; }
        CHECK(biased->textureObject() == holder->textureObject());
        CHECK(biased->textureBinding == holder->textureBinding);
        const auto biasedWgsl = [&](g::Node root) {
            Program fragment(Stage::Fragment);
            tn::engine::shader::tsl::Build scope(fragment);
            fragment.output("color", g::lower(root, fragment));
            const auto stage = buildStage(fragment);
            CHECK(stage.wgsl.ok());
            return stage.wgsl.code;
        };
        const auto biasedCode = biasedWgsl(biased);
        CHECK(biasedCode.find("textureSampleBias(") != std::string::npos &&
              biasedCode.find("-0.5") != std::string::npos);
        CHECK(biasedWgsl(holder).find("textureSampleBias(") == std::string::npos);
        const auto sameLevel = tn::abi::tslCall("level", &holderReceiver, {TslArg::of(-0.5)}, serial);
        CHECK(g::key(biased) != g::key(sameLevel));
        CHECK(biasedWgsl(sameLevel).find("textureSampleLevel(") != std::string::npos);
        auto depth = std::make_shared<g::NodeData>(*holder);
        depth->bits = 1;
        for (const auto& wrongSource : {g::float_(1), g::Node(depth)}) {
            const auto self = TslArg::of(wrongSource);
            bool refused = false;
            try { tn::abi::tslCall("bias", &self, {TslArg::of(-0.5)}, serial); }
            catch (const std::runtime_error&) { refused = true; }
            CHECK(refused);
        }
        for (const auto& invalid : std::vector<std::vector<TslArg>>{{}, {TslArg::of(-0.5), TslArg::of(0.0)},
                {TslArg::of(g::int_(0))}, {TslArg::of(g::vec2({g::float_(0)}))}}) {
            bool refused = false;
            try { tn::abi::tslCall("bias", &holderReceiver, invalid, serial); }
            catch (const std::runtime_error&) { refused = true; }
            CHECK(refused);
        }
        const auto dimensions = tn::abi::tslCall("textureSize", nullptr, {TslArg::of(holder)}, serial);
        CHECK(dimensions);
        if (!dimensions) { tn_context_destroy(ctx, &d.value); return; }
        CHECK(dimensions->kind == g::Kind::TextureSize && dimensions->textureObject() == target->texture);
        CHECK(dimensions->otherwise.size() == 1 && dimensions->otherwise[0] == holder);
        const auto producer = tn::abi::tslCall("convertToTexture", nullptr, {TslArg::of(g::vec4({g::float_(1)}))}, serial);
        const auto producedSize = tn::abi::tslCall("textureSize", nullptr, {TslArg::of(producer), TslArg::of(0.0)}, serial);
        CHECK(producedSize->otherwise.size() == 1 && producedSize->otherwise[0] == producer);
        const auto producerSelf = TslArg::of(producer);
        const auto biasedProducer = tn::abi::tslCall("bias", &producerSelf, {TslArg::of(-0.5)}, serial);
        CHECK(biasedProducer && biasedProducer->args[0] == producer->args[0] &&
              biasedProducer->rtt == producer->rtt && biasedProducer->name == producer->name);
        CHECK(biasedWgsl(biasedProducer).find("textureSampleBias(") != std::string::npos);
        const auto passes = g::postPasses(biasedProducer);
        CHECK(passes.size() == 1 && passes[0].output == producer->name);

        Program query(Stage::Fragment);
        tn::engine::shader::tsl::Build queryScope(query);
        query.output("color", g::lower(g::vec4({g::vec2({dimensions}), g::float_(0), g::float_(1)}), query));
        const auto built = buildStage(query);
        CHECK(built.wgsl.ok() && built.wgsl.code.find("textureDimensions(") != std::string::npos);
        for (const auto& invalid : std::vector<std::vector<TslArg>>{{}, {TslArg::of(2.0)}, {TslArg::of(g::float_(1))},
                {TslArg::of(holder), TslArg::of(g::int_(0)), TslArg::of(g::int_(0))}}) {
            bool refused = false;
            try { tn::abi::tslCall("textureSize", nullptr, invalid, serial); }
            catch (const std::runtime_error&) { refused = true; }
            CHECK(refused);
        }
    }
    // A material is no texture, and a released handle is no object.
    const tn_tsl_arg_t wrong[3] = {handleArg(material), nodeArg(direction), number(0.5)};
    CHECK(tn_tsl_call(ctx, "pmremTexture", nullptr, wrong, 3, &unknown, &d.value) != TN_OK && unknown == 0);
    tn_diagnostic_release(&d.value);
    CHECK(tn_object_release(sky, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "pmremTexture", nullptr, sampled, 3, &unknown, &d.value) != TN_OK && unknown == 0);
    tn_diagnostic_release(&d.value);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-540: a uniform's value is live. Midway writes `clock.value` every frame; the write reaches the
// material's graph data without changing the program key, so nothing recompiles.
// A mat4 built from four vec4 uniforms, as a game reads a camera matrix column by column, compiles and takes each
// column's new value without a new program: the uniforms sit inside the matrix and the renderer reads them afresh.
void tsl_matrix_columns() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto vector = [](double a, double b, double c, double e) {
        tn_tsl_arg_t arg{};
        arg.kind = TN_TSL_ARG_VECTOR;
        arg.reserved = 4;
        arg.numbers[0] = a, arg.numbers[1] = b, arg.numbers[2] = c, arg.numbers[3] = e;
        return arg;
    };
    uint64_t columns[4]{};
    tn_tsl_arg_t parts[4]{};
    for (int i = 0; i < 4; ++i) {
        const tn_tsl_arg_t zero = vector(0, 0, 0, 0);
        CHECK(tn_tsl_call(ctx, "uniform", nullptr, &zero, 1, &columns[i], &d.value) == TN_OK);
        parts[i].kind = TN_TSL_ARG_NODE;
        parts[i].node = columns[i];
    }
    uint64_t matrix = 0, product = 0;
    CHECK(tn_tsl_call(ctx, "mat4", nullptr, parts, 4, &matrix, &d.value) == TN_OK);
    const tn_tsl_arg_t point = vector(1, 1, 1, 1);
    CHECK(tn_tsl_call(ctx, "mul", &matrix, &point, 1, &product, &d.value) == TN_OK);
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", product, &d.value) == TN_OK);
    CHECK(tn_tsl_compile(material, nullptr, &d.value) == TN_OK);
    namespace g = tn::engine::shader::graph;
    const auto graph = tn::abi::shaderNode(material, "colorNode");
    const std::string key = g::key(graph);
    // The four columns of a camera at (1, 2, 3), then at (4, 5, 6).
    for (const double position : {1.0, 4.0}) {
        const double axes[4][4] = {{1, 0, 0, 0}, {0, 1, 0, 0}, {0, 0, 1, 0}, {position, position + 1, position + 2, 1}};
        for (int i = 0; i < 4; ++i) CHECK(tn_tsl_set_uniform(ctx, &columns[i], axes[i], 4, &d.value) == TN_OK);
        std::vector<std::vector<double>> seen;
        for (const auto& [name, values] : g::uniforms(graph)) seen.push_back(values);
        std::sort(seen.begin(), seen.end());
        std::vector<std::vector<double>> expected;
        for (const auto& axis : axes) expected.emplace_back(axis, axis + 4);
        std::sort(expected.begin(), expected.end());
        CHECK(seen == expected);
        CHECK(g::key(graph) == key);
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-878: a draw of a mesh, or a compute dispatch, names which hooked uniforms it reads, so the facade runs
// only those uniforms' render callbacks before it (the material graphs under the root, and the kernels).
void tsl_reads() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_tsl_arg_t scalar{};
    scalar.kind = TN_TSL_ARG_NUMBER;
    uint64_t a = 0, b = 0, c = 0, unused = 0;
    for (uint64_t* id : {&a, &b, &c, &unused}) CHECK(tn_tsl_call(ctx, "uniform", nullptr, &scalar, 1, id, &d.value) == TN_OK);
    const auto colour = [&](uint64_t lane) {
        tn_tsl_arg_t parts[4]{};
        parts[0].kind = TN_TSL_ARG_NODE;
        parts[0].node = lane;
        for (int i = 1; i < 4; ++i) parts[i].kind = TN_TSL_ARG_NUMBER, parts[i].number = 1;
        uint64_t out = 0;
        CHECK(tn_tsl_call(ctx, "vec4", nullptr, parts, 4, &out, &d.value) == TN_OK);
        return out;
    };
    tn_handle_t geometry{}, first{}, second{}, meshA{}, meshB{}, group{};
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &first, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &second, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, first, "colorNode", colour(a), &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, second, "colorNode", colour(b), &d.value) == TN_OK);
    const tn_value_t partsA[2] = {ref(geometry), ref(first)}, partsB[2] = {ref(geometry), ref(second)};
    CHECK(tn_construct(ctx, "Mesh", partsA, 2, &meshA, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", partsB, 2, &meshB, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    tn_value_t added{};
    for (const tn_handle_t child : {meshA, meshB}) {
        const tn_value_t arg = ref(child);
        CHECK(tn_invoke(group, "add", &arg, 1, &added, &d.value) == TN_OK);
    }
    uint64_t kernel = 0;
    tn_tsl_arg_t two{};
    two.kind = TN_TSL_ARG_NUMBER;
    two.number = 2;
    CHECK(tn_tsl_call(ctx, "mul", &c, &two, 1, &kernel, &d.value) == TN_OK);

    const uint64_t candidates[4] = {unused, c, b, a};
    uint32_t out[4]{}, count = 9;
    const auto reads = [&](const tn_handle_t* root, const uint64_t* kernels, uint32_t kernelCount) {
        count = 9;
        CHECK(tn_tsl_reads(ctx, root, kernels, kernelCount, candidates, 4, out, &count, &d.value) == TN_OK);
        return std::vector<uint32_t>(out, out + count);
    };
    CHECK((reads(&meshA, nullptr, 0) == std::vector<uint32_t>{3}));      // one mesh: its material's uniform
    CHECK((reads(&group, nullptr, 0) == std::vector<uint32_t>{2, 3}));   // a group: every mesh under it, candidate order
    CHECK((reads(nullptr, &kernel, 1) == std::vector<uint32_t>{1}));     // a dispatch: the kernel's
    CHECK((reads(&meshB, &kernel, 1) == std::vector<uint32_t>{1, 2}));
    CHECK(reads(nullptr, nullptr, 0).empty());

    const uint64_t stale = 999999;  // a released or unknown node id refuses, as tn_tsl_set_uniforms does
    CHECK(tn_tsl_reads(ctx, nullptr, &stale, 1, candidates, 4, out, &count, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    CHECK(tn_tsl_reads(ctx, &geometry, nullptr, 0, candidates, 4, out, &count, &d.value) != TN_OK);  // not an Object3D
    tn_diagnostic_release(&d.value);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-828: one sync's changed uniforms cross as one span; a stale id writes nothing, a refused value stops there.
void tsl_set_uniforms() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_tsl_arg_t scalar{};
    scalar.kind = TN_TSL_ARG_NUMBER;
    tn_tsl_arg_t four{};
    four.kind = TN_TSL_ARG_VECTOR;
    four.reserved = 4;
    uint64_t ids[3]{};
    CHECK(tn_tsl_call(ctx, "uniform", nullptr, &scalar, 1, &ids[0], &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "uniform", nullptr, &four, 1, &ids[1], &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "uniform", nullptr, &scalar, 1, &ids[2], &d.value) == TN_OK);
    const auto values = [&](int i) { return tn::abi::tslNode(ctx, ids[i])->values; };

    const uint32_t counts[3] = {1, 4, 1};
    const double lanes[6] = {0.5, 1, 2, 3, 4, 0.25};
    CHECK(tn_tsl_set_uniforms(ctx, ids, counts, lanes, 3, &d.value) == TN_OK);
    CHECK(values(0) == std::vector<double>{0.5});
    CHECK((values(1) == std::vector<double>{1, 2, 3, 4}));
    CHECK(values(2) == std::vector<double>{0.25});
    CHECK(tn_tsl_set_uniforms(ctx, nullptr, nullptr, nullptr, 0, &d.value) == TN_OK);  // nothing changed

    // A stale id anywhere in the span writes nothing.
    const uint64_t stale[2] = {ids[0], 999999};
    const double next[2] = {0.75, 0.75};
    const uint32_t ones[2] = {1, 1};
    CHECK(tn_tsl_set_uniforms(ctx, stale, ones, next, 2, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    CHECK(values(0) == std::vector<double>{0.5});

    // A refused value (a float given two lanes) stops the batch there; the writes before it stay.
    const uint64_t order[3] = {ids[2], ids[0], ids[1]};
    const uint32_t wrong[3] = {1, 2, 4};
    const double packed[7] = {0.125, 1, 2, 9, 9, 9, 9};
    CHECK(tn_tsl_set_uniforms(ctx, order, wrong, packed, 3, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    CHECK(values(2) == std::vector<double>{0.125});
    CHECK(values(0) == std::vector<double>{0.5});
    CHECK((values(1) == std::vector<double>{1, 2, 3, 4}));
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void tsl_uniform_value() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_tsl_arg_t zero{};
    zero.kind = TN_TSL_ARG_NUMBER;
    uint64_t clock = 0, color = 0;
    CHECK(tn_tsl_call(ctx, "uniform", nullptr, &zero, 1, &clock, &d.value) == TN_OK);
    tn_tsl_arg_t parts[4]{};
    for (auto& part : parts) part.kind = TN_TSL_ARG_NODE, part.node = clock;
    CHECK(tn_tsl_call(ctx, "vec4", nullptr, parts, 4, &color, &d.value) == TN_OK);
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", color, &d.value) == TN_OK);
    namespace g = tn::engine::shader::graph;
    const auto graph = tn::abi::shaderNode(material, "colorNode");
    const std::string key = g::key(graph);
    CHECK(g::uniforms(graph).begin()->second == std::vector<double>{0});

    const double quarter = 0.25;
    CHECK(tn_tsl_set_uniform(ctx, &clock, &quarter, 1, &d.value) == TN_OK);
    CHECK(g::uniforms(graph).begin()->second == std::vector<double>{0.25f});
    CHECK(g::key(graph) == key);  // same program: the value is data
    const double pair[2] = {1, 2};
    CHECK(tn_tsl_set_uniform(ctx, &clock, pair, 2, &d.value) != TN_OK);  // a float takes one value
    tn_diagnostic_release(&d.value);
    CHECK(tn_tsl_set_uniform(ctx, &color, &quarter, 1, &d.value) != TN_OK);  // not a uniform
    tn_diagnostic_release(&d.value);
    // f32 values retain the previous rounding and uploaded bits.
    for (const double value : {0.1, -0.0}) {
        CHECK(tn_tsl_set_uniform(ctx, &clock, &value, 1, &d.value) == TN_OK);
        const auto node = tn::abi::tslNode(ctx, clock);
        const float rounded = static_cast<float>(value);
        CHECK(node->values.at(0) == rounded);
        std::vector<uint8_t> upload(4);
        tn::engine::shader::writeUniform(upload, {"float", node->type, 0, 4}, node->values);
        CHECK(std::memcmp(upload.data(), &rounded, 4) == 0);
    }
    // Integer uniforms keep every 32-bit integer, through creation and public value reassignment.
    for (const bool unsignedType : {false, true}) {
        tn_tsl_arg_t args[2]{};
        args[0].kind = TN_TSL_ARG_NUMBER;
        args[0].number = unsignedType ? 16777217 : -16777217;
        args[1].kind = TN_TSL_ARG_STRING;
        args[1].text = unsignedType ? "uint" : "int";
        uint64_t integer = 0;
        CHECK(tn_tsl_call(ctx, "uniform", nullptr, args, 2, &integer, &d.value) == TN_OK);
        const auto node = tn::abi::tslNode(ctx, integer);
        CHECK(node && node->values.at(0) == args[0].number);
        const std::string integerKey = g::key(node);
        const double updated = unsignedType ? 4294967295.0 : -2147483648.0;
        CHECK(tn_tsl_set_uniform(ctx, &integer, &updated, 1, &d.value) == TN_OK);
        tn_diagnostic_release(&d.value);
        CHECK(node->values.at(0) == updated && g::key(node) == integerKey);
        tn::engine::shader::UniformField field{"typed", node->type, 0, 4};
        std::vector<uint8_t> upload(4);
        tn::engine::shader::writeUniform(upload, field, node->values);
        uint32_t word = 0;
        std::memcpy(&word, upload.data(), 4);
        CHECK(word == (unsignedType ? 0xffffffffu : 0x80000000u));
        for (const double invalid : {0.5, unsignedType ? -1.0 : -2147483649.0,
                                     unsignedType ? 4294967296.0 : 2147483648.0, double(INFINITY), double(NAN)}) {
            CHECK(tn_tsl_set_uniform(ctx, &integer, &invalid, 1, &d.value) != TN_OK);
            tn_diagnostic_release(&d.value);
            CHECK(node->values.at(0) == updated);
            args[0].number = invalid;
            uint64_t refused = 0;
            CHECK(tn_tsl_call(ctx, "uniform", nullptr, args, 2, &refused, &d.value) != TN_OK);
            tn_diagnostic_release(&d.value);
        }
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-540: Fn/If/Else/Loop/toVar/assign through the C ABI for a back end that runs the callbacks
// itself (the Wasm browser back end), building the very graph g::Block builds. The statement forms
// are tn_tsl_call names, over the engine's TslScopes (tsl_call.h) that V8 shares.
void tsl_statements() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto number = [](double n) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NUMBER; a.number = n; return a; };
    const auto nodeArg = [](uint64_t id) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NODE; a.node = id; return a; };
    const auto open = [&] { uint64_t none = 0; return tn_tsl_call(ctx, "scope:open", nullptr, nullptr, 0, &none, &d.value); };
    const auto close = [&](const tn_tsl_arg_t* result, uint64_t* out) {
        return tn_tsl_call(ctx, "scope:close", nullptr, result, result ? 1 : 0, out, &d.value);
    };
    uint64_t zero = 0, acc = 0, index = 0, cond = 0, then = 0, branch = 0, otherwise = 0, body = 0, fn = 0, done = 0;
    const tn_tsl_arg_t z = number(0), one = number(1), two = number(2);
    CHECK(tn_tsl_call(ctx, "float", nullptr, &z, 1, &zero, &d.value) == TN_OK);
    // Outside any Fn: a variable declared at the top of the program (a Fn's `out` argument, PRD-777).
    CHECK(tn_tsl_call(ctx, "toVar", &zero, nullptr, 0, &acc, &d.value) == TN_OK);

    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "toVar", &zero, nullptr, 0, &acc, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "Loop:index", nullptr, nullptr, 0, &index, &d.value) == TN_OK);
    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "lessThan", &index, &one, 1, &cond, &d.value) == TN_OK);
    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "assign", &acc, &one, 1, &done, &d.value) == TN_OK);
    CHECK(close(nullptr, &then) == TN_OK);
    const tn_tsl_arg_t ifArgs[2] = {nodeArg(cond), nodeArg(then)};
    CHECK(tn_tsl_call(ctx, "If", nullptr, ifArgs, 2, &branch, &d.value) == TN_OK);
    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "assign", &acc, &two, 1, &done, &d.value) == TN_OK);
    CHECK(close(nullptr, &otherwise) == TN_OK);
    const tn_tsl_arg_t elseArg = nodeArg(otherwise);
    uint64_t withElse = 0;
    CHECK(tn_tsl_call(ctx, "Else", &branch, &elseArg, 1, &withElse, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "Else", &withElse, &elseArg, 1, &done, &d.value) != TN_OK);  // one Else
    tn_diagnostic_release(&d.value);
    CHECK(close(nullptr, &body) == TN_OK);
    const tn_tsl_arg_t loopArgs[3] = {two, nodeArg(index), nodeArg(body)};
    CHECK(tn_tsl_call(ctx, "Loop", nullptr, loopArgs, 3, &done, &d.value) == TN_OK);
    CHECK(close(nullptr, &fn) == TN_OK);

    namespace g = tn::engine::shader::graph;
    g::Block block;
    const auto variable = block.var(g::float_(0));
    block.Loop(2, [&](g::Node i) {
        block.IfElse(g::lessThan(i, g::float_(1)), [&] { block.assign(variable.declaration, g::float_(1)); },
                     [&] { block.assign(variable.declaration, g::float_(2)); });
    });
    // The graph itself is checked through a material, where the ABI keeps it.
    uint64_t color = 0;
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", fn, &d.value) == TN_OK);
    CHECK(g::key(tn::abi::shaderNode(material, "colorNode")) == g::key(block.node()));
    // A callback that adds nothing answers its result: Fn(() => vec3(1)).
    CHECK(open() == TN_OK);
    CHECK(close(&one, &color) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", color, &d.value) == TN_OK);
    CHECK(g::key(tn::abi::shaderNode(material, "colorNode")) == g::key(g::float_(1)));
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// `assign` whose target is an expression rather than a toVar() variable, as three's SkyMesh writes it in its
// vertex Fn (SkyMesh.js): `varyingProperty('vec3', 'vSunDirection').assign(normalize(sunPosition))` carried to
// the fragment stage, and `position.z.assign(position.w)` on modelViewProjection, the one constant the engine
// makes a variable so the stage can assign a lane of it.
void tsl_assign_expression_target() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto number = [](double n) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NUMBER; a.number = n; return a; };
    const auto stringArg = [](const char* s) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_STRING; a.text = s; return a; };
    const auto nodeArg = [](uint64_t id) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NODE; a.node = id; return a; };
    const auto open = [&] { uint64_t none = 0; return tn_tsl_call(ctx, "scope:open", nullptr, nullptr, 0, &none, &d.value); };
    const auto close = [&](const tn_tsl_arg_t* result, uint64_t* out) {
        return tn_tsl_call(ctx, "scope:close", nullptr, result, result ? 1 : 0, out, &d.value);
    };
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    uint64_t varying = 0, uniform = 0, renamed = 0, sun = 0, clip = 0, lane = 0, value = 0, fn = 0, done = 0;

    // const vSunDirection = varyingProperty('vec3', 'vSunDirection'): the vertex stage's write and the
    // fragment stage's read are this one node; the value it is assigned is its own argument.
    const tn_tsl_arg_t declaration[2] = {stringArg("vec3"), stringArg("vSunDirection")};
    CHECK(tn_tsl_call(ctx, "varyingProperty", nullptr, declaration, 2, &varying, &d.value) == TN_OK && varying != 0);
    CHECK(tn::abi::tslNode(ctx, varying)->name == "vSunDirection");
    const tn_tsl_arg_t axis[3] = {number(0), number(1), number(0)};
    CHECK(tn_tsl_call(ctx, "vec3", nullptr, axis, 3, &value, &d.value) == TN_OK);
    const tn_tsl_arg_t axisArg = nodeArg(value), sunPosition = stringArg("sunPosition");
    CHECK(tn_tsl_call(ctx, "uniform", nullptr, &axisArg, 1, &uniform, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "setName", &uniform, &sunPosition, 1, &renamed, &d.value) == TN_OK);
    const tn_tsl_arg_t sunArg = nodeArg(renamed);
    CHECK(tn_tsl_call(ctx, "normalize", nullptr, &sunArg, 1, &sun, &d.value) == TN_OK);

    CHECK(open() == TN_OK);
    const tn_tsl_arg_t sunArg2 = nodeArg(sun);
    CHECK(tn_tsl_call(ctx, "assign", &varying, &sunArg2, 1, &done, &d.value) == TN_OK);
    CHECK(tn::abi::tslNode(ctx, done) == tn::abi::tslNode(ctx, varying));  // assign answers its target
    // const position = modelViewProjection; position.z.assign(position.w); return position
    CHECK(tn_tsl_call(ctx, "constant:modelViewProjection", nullptr, nullptr, 0, &clip, &d.value) == TN_OK);
    const tn_tsl_arg_t clipArg = nodeArg(clip);
    CHECK(tn_tsl_call(ctx, "swizzle:z", &clip, nullptr, 0, &lane, &d.value) == TN_OK);
    const auto base = tn::abi::tslNode(ctx, clip), swizzle = tn::abi::tslNode(ctx, lane);
    // The swizzle of the variable's read, kept as the variable so lowering reassigns every lane of it.
    CHECK(base && base->kind == g::Kind::Var && swizzle && swizzle->kind == g::Kind::Swizzle && swizzle->lanes == "z" &&
          swizzle->args.at(0)->kind == g::Kind::VarRead && swizzle->args.at(0)->args.at(0) == base);
    CHECK(tn_tsl_call(ctx, "swizzle:w", &clip, nullptr, 0, &value, &d.value) == TN_OK);
    const tn_tsl_arg_t source = nodeArg(value);
    CHECK(tn_tsl_call(ctx, "assign", &lane, &source, 1, &done, &d.value) == TN_OK);
    CHECK(close(&clipArg, &fn) == TN_OK);

    // A value that reads a Fn variable is written where the Fn assigns it, not recomputed by the link.
    CHECK(open() == TN_OK);
    uint64_t variable = 0;
    const tn_tsl_arg_t zero = number(0);
    CHECK(tn_tsl_call(ctx, "float", nullptr, &zero, 1, &value, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "toVar", &value, nullptr, 0, &variable, &d.value) == TN_OK);
    const tn_tsl_arg_t variableArg = nodeArg(variable);
    CHECK(tn_tsl_call(ctx, "assign", &varying, &variableArg, 1, &done, &d.value) == TN_OK);
    CHECK(close(nullptr, &done) == TN_OK);

    // The graph a material keeps: the Fn body is the varying statement, then the lane assignment, and both end
    // in the vertex stage's program.
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "vertexNode", fn, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", varying, &d.value) == TN_OK);
    s::VertexVariant variant;
    variant.nodes.vertexNode = tn::abi::shaderNode(material, "vertexNode");
    variant.nodes.colorNode = tn::abi::shaderNode(material, "colorNode");
    CHECK(variant.nodes.vertexNode && variant.nodes.vertexNode->kind == g::Kind::Body);
    if (!variant.nodes.vertexNode || variant.nodes.vertexNode->kind != g::Kind::Body) return;
    const auto& statements = variant.nodes.vertexNode->body;
    CHECK(statements.size() == 2);
    if (statements.size() == 2) {
        CHECK(statements[0]->kind == g::Kind::Varying && statements[0]->name == "vSunDirection" &&
              statements[0]->args.size() == 1 && statements[0]->args[0] == tn::abi::tslNode(ctx, sun));
        const g::Node assignment = statements[1];
        CHECK(assignment->kind == g::Kind::Assign);
        // The variable itself is the target's base, so lowering reassigns every lane of it: the swizzle the author
        // assigned (`swizzle`, a read of the variable) keeps that read as its argument.
        const g::Node target = assignment->args.at(0), assigned = assignment->args.at(1);
        CHECK(target->kind == g::Kind::Swizzle && target->lanes == "z" && target->args.at(0)->kind == g::Kind::Var &&
              target->args.at(0) == base);
        CHECK(assigned->kind == g::Kind::Swizzle && assigned->lanes == "w" &&
              assigned->args.at(0)->kind == g::Kind::VarRead && assigned->args.at(0)->args.at(0) == base);
    }
    const auto programs = s::buildBasic(variant);
    for (const auto& error : programs.diagnostics) std::fprintf(stderr, "assign: %s\n", error.c_str());
    CHECK(programs.diagnostics.empty());
    const auto vertex = s::WgslEmitter::emit(programs.vertex, 0), fragment = s::WgslEmitter::emit(programs.fragment, 1);
    CHECK(vertex.ok() && fragment.ok());
    // The vertex stage computes the varying and the fragment stage reads it, at the location the link gave it.
    CHECK(vertex.code.find("@location(0) o_vSunDirection: vec3<f32>") != std::string::npos);
    CHECK(vertex.code.find("out.o_vSunDirection = normalize(u.f_sunPosition);") != std::string::npos);
    CHECK(fragment.code.find("@location(0) i_vSunDirection: vec3<f32>") != std::string::npos);
    CHECK(fragment.code.find("vec4<f32>(i_vSunDirection") != std::string::npos);
    // z takes w and the other lanes keep their value: one whole-vector reassignment from the variable itself.
    // The let names (`l15`) carry expression ids, so they are folded out before the lanes are compared.
    std::string lowered = vertex.code;
    for (size_t at = lowered.find("(l"); at != std::string::npos; at = lowered.find("(l", at + 3))
        lowered.erase(at + 2, lowered.find(')', at) - at - 2);
    CHECK(lowered.find(" = vec4<f32>((l).x, (l).y, (l).w, (l).w);") != std::string::npos);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// One toVar() of a costly vertex value feeds the position and two varyings: the stage evaluates it once, and a varying
// keeps the value the variable had where the Fn assigned it.
void tsl_varying_from_variable() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto stringArg = [](const char* s) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_STRING; a.text = s; return a; };
    const auto nodeArg = [](uint64_t id) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NODE; a.node = id; return a; };
    const auto call = [&](const char* name, const uint64_t* receiver, std::vector<tn_tsl_arg_t> args) {
        uint64_t out = 0;
        CHECK(tn_tsl_call(ctx, name, receiver, args.data(), args.size(), &out, &d.value) == TN_OK);
        return out;
    };
    namespace s = tn::engine::shader;
    const uint64_t first = call("varyingProperty", nullptr, {stringArg("vec3"), stringArg("vFirst")});
    const uint64_t second = call("varyingProperty", nullptr, {stringArg("vec3"), stringArg("vSecond")});
    call("scope:open", nullptr, {});
    const uint64_t local = call("constant:positionLocal", nullptr, {});
    const uint64_t costly = call("normalize", nullptr, {nodeArg(local)});
    const uint64_t held = call("toVar", &costly, {});
    call("assign", &first, {nodeArg(held)});
    const uint64_t doubled = call("add", &held, {nodeArg(held)});
    call("assign", &held, {nodeArg(doubled)});
    call("assign", &second, {nodeArg(held)});
    const uint64_t position = call("scope:close", nullptr, {nodeArg(held)});
    const uint64_t color = call("add", &first, {nodeArg(second)});
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "positionNode", position, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", color, &d.value) == TN_OK);
    s::VertexVariant variant;
    variant.nodes.positionNode = tn::abi::shaderNode(material, "positionNode");
    variant.nodes.colorNode = tn::abi::shaderNode(material, "colorNode");
    const auto programs = s::buildBasic(variant);
    CHECK(programs.diagnostics.empty());
    const auto vertex = s::WgslEmitter::emit(programs.vertex, 0), fragment = s::WgslEmitter::emit(programs.fragment, 1);
    CHECK(vertex.ok() && fragment.ok());
    const auto count = [&](const std::string& text) {
        size_t n = 0;
        for (size_t at = vertex.code.find(text); at != std::string::npos; at = vertex.code.find(text, at + 1)) ++n;
        return n;
    };
    CHECK(count("normalize(") == 1);
    CHECK(count("out.o_vFirst = ") == 1 && count("out.o_vSecond = ") == 1);
    // The first varying is written before the variable doubles, the second after.
    const size_t before = vertex.code.find("out.o_vFirst = "), after = vertex.code.find("out.o_vSecond = ");
    const size_t change = vertex.code.find(" + ", before);
    CHECK(before < change && change < after);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-617 AC-5: three's Loop(...params, callback) takes one parameter per dimension and nests them, and
// `condition: "<="` runs up to and including the end. three's own GLSL transpiler emits that shape for a
// 2D kernel (rain's bloom and ripple shaders, `Loop({ start: int(-1), end: int(1), condition: "<=" },
// { ... }, ({ i, j }) => ...)`), and the V8 facade used to refuse it with "expected 2 arguments".
void tsl_loop_nested() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto number = [](double n) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NUMBER; a.number = n; return a; };
    const auto nodeArg = [](uint64_t id) { tn_tsl_arg_t a{}; a.kind = TN_TSL_ARG_NODE; a.node = id; return a; };
    const auto open = [&] { uint64_t none = 0; return tn_tsl_call(ctx, "scope:open", nullptr, nullptr, 0, &none, &d.value); };
    const auto close = [&](const tn_tsl_arg_t* result, uint64_t* out) {
        return tn_tsl_call(ctx, "scope:close", nullptr, result, result ? 1 : 0, out, &d.value);
    };
    const tn_tsl_arg_t zero = number(0), minusOne = number(-1), one = number(1), two = number(2), inclusive = number(1);
    uint64_t acc = 0, outerIndex = 0, innerIndex = 0, inner = 0, level = 0, outer = 0, fn = 0, done = 0;
    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "float", nullptr, &zero, 1, &done, &d.value) == TN_OK);
    CHECK(tn_tsl_call(ctx, "toVar", &done, nullptr, 0, &acc, &d.value) == TN_OK);
    // Two open bodies: the outer loop's and the inner loop's, so a statement lands in the innermost.
    CHECK(tn_tsl_call(ctx, "Loop:index", nullptr, nullptr, 0, &outerIndex, &d.value) == TN_OK);
    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "Loop:index", nullptr, nullptr, 0, &innerIndex, &d.value) == TN_OK);
    CHECK(open() == TN_OK);
    CHECK(tn_tsl_call(ctx, "assign", &acc, &one, 1, &done, &d.value) == TN_OK);
    CHECK(close(nullptr, &inner) == TN_OK);
    // The inner loop, -1 to 1 inclusive: three iterations, counted from the inclusive end.
    const tn_tsl_arg_t innerArgs[6] = {one, nodeArg(innerIndex), nodeArg(inner), minusOne, one, inclusive};
    CHECK(tn_tsl_call(ctx, "Loop", nullptr, innerArgs, 6, &inner, &d.value) == TN_OK);
    CHECK(close(nullptr, &level) == TN_OK);
    // The outer loop, 0 to 2 exclusive: the body is that one statement.
    const tn_tsl_arg_t outerArgs[6] = {two, nodeArg(outerIndex), nodeArg(level), zero, one, zero};
    CHECK(tn_tsl_call(ctx, "Loop", nullptr, outerArgs, 6, &outer, &d.value) == TN_OK);
    CHECK(close(nullptr, &fn) == TN_OK);

    namespace g = tn::engine::shader::graph;
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    CHECK(tn_tsl_set(ctx, material, "colorNode", fn, &d.value) == TN_OK);
    const g::Node function = tn::abi::shaderNode(material, "colorNode");
    CHECK(function && function->kind == g::Kind::Body);
    // The body also holds the toVar declaration; the loop is the statement it was written for.
    const auto firstLoop = [](const g::Node& body) {
        for (const auto& statement : body->body) if (statement->kind == g::Kind::Loop) return statement;
        return g::Node{};
    };
    const g::Node outerLoop = firstLoop(function);
    CHECK(outerLoop && outerLoop->kind == g::Kind::Loop);
    // 0 to 2 exclusive with step one: the count is the end itself and no start or step argument is recorded.
    CHECK(outerLoop->args.size() == 2 && g::key(outerLoop->args[0]) == g::key(g::int_(2)));
    const g::Node innerLoop = firstLoop(outerLoop);
    CHECK(innerLoop->kind == g::Kind::Loop && innerLoop->args.size() == 4);
    // -1 to 1 inclusive is three iterations: (end - start) + 1, recorded with its start and step.
    CHECK(g::key(innerLoop->args[0]) == g::key(g::add(g::sub(g::int_(1), g::int_(-1)), g::int_(1))));
    CHECK(g::key(innerLoop->args[2]) == g::key(g::int_(-1)) && g::key(innerLoop->args[3]) == g::key(g::int_(1)));
    CHECK(innerLoop->body.size() == 1 && innerLoop->body.at(0)->kind == g::Kind::Assign);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-540: a live post effect's scalar uniform through the C ABI (lane-531's tslEffectParameter), as
// three's `ao(...).radius.value`; an omitted optional input is an OTHER argument.
void tsl_effect_parameter() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    uint64_t uv = 0, depth = 0, ao = 0, plain = 0;
    CHECK(tn_tsl_call(ctx, "uv", nullptr, nullptr, 0, &uv, &d.value) == TN_OK);
    tn_tsl_arg_t map[2]{};
    map[0].kind = TN_TSL_ARG_NAMED;
    map[0].text = "depth";
    map[1].kind = TN_TSL_ARG_NODE;
    map[1].node = uv;
    CHECK(tn_tsl_call(ctx, "texture", nullptr, map, 2, &depth, &d.value) == TN_OK);
    tn_tsl_arg_t args[2]{};
    args[0].kind = TN_TSL_ARG_NODE;
    args[0].node = depth;
    args[1].kind = TN_TSL_ARG_OTHER;  // no normal node
    CHECK(tn_tsl_call(ctx, "ao", nullptr, args, 2, &ao, &d.value) == TN_OK);
    double out = 0;
    const double radius = 0.5;
    CHECK(tn_tsl_effect_parameter(ctx, &ao, "radius", &radius, &out, &d.value) == TN_OK && out == 0.5);
    out = 0;
    CHECK(tn_tsl_effect_parameter(ctx, &ao, "radius", nullptr, &out, &d.value) == TN_OK && out == 0.5);
    CHECK(tn_tsl_effect_parameter(ctx, &ao, "noSuchUniform", nullptr, &out, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    // A live effect carries a GPU stage too (post_effects.h kStage*): 1 labels it, 7 is no stage.
    const double gatherStage = 1, noStage = 7;
    CHECK(tn_tsl_effect_parameter(ctx, &ao, "stage", &gatherStage, &out, &d.value) == TN_OK && out == 1);
    CHECK(tn_tsl_effect_parameter(ctx, &ao, "stage", nullptr, &out, &d.value) == TN_OK && out == 1);
    CHECK(tn_tsl_effect_parameter(ctx, &ao, "stage", &noStage, &out, &d.value) != TN_OK);
    tn_diagnostic_release(&d.value);
    CHECK(tn_tsl_call(ctx, "uv", nullptr, nullptr, 0, &plain, &d.value) == TN_OK);
    CHECK(tn_tsl_effect_parameter(ctx, &plain, "radius", nullptr, &out, &d.value) != TN_OK);  // not an effect
    tn_diagnostic_release(&d.value);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A game reads `mixer.time` every frame; the Wasm back end reads it in place through its field.
void mixer_time_field() {
    tn::binding::Registry classes;
    tn::binding::registerAll(classes);
    const tn::binding::ClassBinding& binding = classes.at("AnimationMixer");
    CHECK(binding.fields.count("time") == 1);
    if (binding.fields.count("time") == 0) return;
    tn::engine::animation::AnimationMixer mixer(std::make_shared<tn::engine::Object3D>());
    mixer.update(0.5);
    const auto [offset, count] = binding.fields.at("time");
    CHECK(count == 1);
    CHECK(binding.getters.at("__address")(&mixer).number == double(reinterpret_cast<uintptr_t>(&mixer)));
    CHECK(*reinterpret_cast<const double*>(reinterpret_cast<const char*>(&mixer) + offset) == 0.5);
}

// A game sets `visible` every frame; the Wasm back end reads it in place, one byte (count 0), and
// skips the engine call when it is unchanged. The Wasm build reads the offsets this 64-bit build
// dumps, so a flag counts from the first flag, not from the object (344 here, 192 in Wasm).
void visible_field() {
    tn::binding::Registry classes;
    tn::binding::registerAll(classes);
    using tn::engine::Object3D;
    const std::pair<const char*, void (Object3D::*)(bool)> flags[] = {
        {"visible", &Object3D::setVisible}, {"castShadow", &Object3D::setCastShadow}, {"receiveShadow", &Object3D::setReceiveShadow}};
    for (const char* name : {"Object3D", "Group", "Mesh", "SkinnedMesh"}) {
        const tn::binding::ClassBinding& binding = classes.at(name);
        for (const auto& [flag, set] : flags) {
            CHECK(binding.fields.count(flag) == 1);
            if (binding.fields.count(flag) == 0) return;
            const auto [offset, count] = binding.fields.at(flag);
            CHECK(count == 0);
            CHECK(offset < 3);
            Object3D object;
            const auto address = static_cast<uintptr_t>(binding.getters.at("__address")(&object).number);
            const auto* byte = reinterpret_cast<const unsigned char*>(address) + offset;
            const bool before = *byte != 0;
            (object.*set)(!before);
            CHECK((*byte != 0) == !before);
            // An unchanged set leaves the revision, so the children keep their world matrices.
            const uint64_t revision = object.revision();
            (object.*set)(!before);
            CHECK(object.revision() == revision);
        }
    }
}

void layers_field() {
    tn::binding::Registry classes;
    tn::binding::registerAll(classes);
    const tn::binding::ClassBinding& binding = classes.at("Layers");
    CHECK(binding.fields.count("mask") == 1);
    if (binding.fields.count("mask") == 0) return;
    const auto [offset, count] = binding.fields.at("mask");
    CHECK(count == 1);
    tn::engine::Layers layers;
    void* self = &layers;
    CHECK(binding.getters.at("__address")(self).number == double(reinterpret_cast<uintptr_t>(self)));
    layers.enable(1);
    double mask = 0;
    std::memcpy(&mask, reinterpret_cast<const char*>(self) + offset, sizeof mask);
    CHECK(mask == 3);
}

void euler_order_field() {
    tn::binding::Registry classes;
    tn::binding::registerAll(classes);
    const tn::binding::ClassBinding& binding = classes.at("Euler");
    CHECK(binding.fields.count("__order") == 1);
    if (binding.fields.count("__order") == 0) return;
    const auto [offset, count] = binding.fields.at("__order");
    CHECK(count == 0);  // one byte, as a bool field is
    tn::engine::Object3D object;
    object.rotation.order = tn::engine::EulerOrder::XZY;
    CHECK(reinterpret_cast<const unsigned char*>(&object.rotation)[offset] == 5);
}

// One `__addresses` call answers each kept member's `__address`, as the member alias answers it.
void object_addresses() {
    tn::binding::Registry classes;
    tn::binding::registerAll(classes);
    for (const char* name : {"Object3D", "Group", "Mesh"}) {
        const tn::binding::ClassBinding& binding = classes.at(name);
        CHECK(binding.getters.count("__addresses") == 1);
        if (binding.getters.count("__addresses") == 0) return;
        tn::engine::Object3D object;
        const auto at = [](const void* member) { return double(reinterpret_cast<uintptr_t>(member)); };
        const std::map<std::string, double> expected = {
            {"__address", binding.getters.at("__address")(&object).number}, {"position", at(&object.position)},
            {"rotation", at(&object.rotation)}, {"quaternion", at(&object.quaternion)}, {"scale", at(&object.scale)},
            {"up", at(&object.up)}, {"matrix", at(&object.matrix)}, {"matrixWorld", at(&object.matrixWorld)},
            {"layers", at(&object.layers())}};
        std::map<std::string, double> got;
        for (const auto& [member, address] : binding.getters.at("__addresses")(&object).fields) got[member] = address.number;
        CHECK(got == expected);
    }
}

// One `__attributes` read answers each attribute, the handle `getAttribute` returns, and its `__shape`.
void geometry_shapes() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t box{};
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &box, &d.value) == TN_OK);
    tn_value_t result{};
    auto keys = [&](tn_handle_t geometry, const char* expected) {
        CHECK(tn_get(geometry, "__attributeNames", &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_STRING && text(result) == expected);
    };
    keys(box, "position\nnormal\nuv");
    for (auto kind : {"LatheGeometry", "ExtrudeGeometry"}) {
        tn_handle_t geometry{};
        CHECK(tn_construct(ctx, kind, nullptr, 0, &geometry, &d.value) == TN_OK);
        keys(geometry, "position\nuv\nnormal");
        const auto name = stringValue("position");
        CHECK(tn_invoke(geometry, "getAttribute", &name, 1, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const tn_value_t pair[] = {name, ref(result.handle)};
        CHECK(tn_invoke(geometry, "setAttribute", pair, 2, &result, &d.value) == TN_OK);
        keys(geometry, "position\nuv\nnormal");
        CHECK(tn_invoke(geometry, "deleteAttribute", &name, 1, &result, &d.value) == TN_OK);
        CHECK(tn_invoke(geometry, "setAttribute", pair, 2, &result, &d.value) == TN_OK);
        keys(geometry, "uv\nnormal\nposition");
        CHECK(tn_invoke(geometry, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        keys(result.handle, "uv\nnormal\nposition");
    }
    const tn_value_t group[] = {num(1), num(2), num(3)};
    CHECK(tn_invoke(box, "clearGroups", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_invoke(box, "addGroup", group, 3, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_get(box, "groups", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_STRING && text(result) == R"([{"count":2,"materialIndex":3,"start":1}])");
    CHECK(tn_invoke(box, "setDrawRange", group, 2, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_UNDEFINED);
    CHECK(tn_get(box, "drawRange.start", &result, &d.value) == TN_OK && result.number == 1);
    CHECK(tn_get(box, "drawRange.count", &result, &d.value) == TN_OK && result.number == 2);
    CHECK(tn_get(box, "__attributes", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_RECORD && result.count == 3);  // position, normal, uv
    if (result.kind != TN_VALUE_RECORD) return;
    struct Entry {
        std::string name;
        tn_handle_t handle;
        std::vector<double> shape;
    };
    std::vector<Entry> entries;
    for (uint64_t i = 0; i + 1 < 2 * result.count; i += 2) {
        const tn_value_t& pair = result.values[i + 1];
        CHECK(pair.kind == TN_VALUE_ARRAY && pair.count == 2);
        if (pair.kind != TN_VALUE_ARRAY || pair.count != 2) return;
        CHECK(pair.values[0].kind == TN_VALUE_HANDLE && pair.values[1].kind == TN_VALUE_NUMBERS);
        entries.push_back({text(result.values[i]), pair.values[0].handle,
                           std::vector<double>(pair.values[1].numbers, pair.values[1].numbers + pair.values[1].count)});
    }
    CHECK(entries.size() == 3);
    for (const Entry& entry : entries) {
        tn_value_t name{};
        name.kind = TN_VALUE_STRING;
        name.text = entry.name.c_str();
        name.count = entry.name.size();
        CHECK(tn_invoke(box, "getAttribute", &name, 1, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_HANDLE && same(result.handle, entry.handle));
        CHECK(tn_get(entry.handle, "__shape", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBERS);
        CHECK(std::vector<double>(result.numbers, result.numbers + result.count) == entry.shape);
        CHECK(entry.shape.size() == 4 && entry.shape[1] == (entry.name == "uv" ? 2 : 3));
        // Float data answers as its real class, so `instanceof Float32BufferAttribute` needs no array copy.
        CHECK(entry.handle.type == tn_type_id("Float32BufferAttribute"));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

tn_value_t bytes(const char* type, const void* data, uint64_t count) {
    tn_value_t v{};
    v.kind = TN_VALUE_BYTES;
    v.text = type;
    v.count = count;
    v.bytes = data;
    return v;
}
std::vector<double> numbersOf(tn_handle_t object, const char* name, Diag& d) {
    tn_value_t result{};
    CHECK(tn_get(object, name, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBERS);
    return result.kind == TN_VALUE_NUMBERS ? std::vector<double>(result.numbers, result.numbers + result.count) : std::vector<double>{};
}

// A typed array crosses as its own bytes: an attribute keeps them as its storage, every other
// consumer reads the numbers they hold, and a name that is no typed array is refused.
// PRD-879: core's main-pass cull tests every visibility cell's box against one frustum. One call takes
// the packed boxes (min xyz, max xyz each) and answers the indices that intersect, as intersectsBox
// would one by one, so a frame pays one crossing instead of one per cell.
void frustum_intersects_boxes() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t camera{}, frustum{};
    CHECK(tn_construct(ctx, "PerspectiveCamera", nullptr, 0, &camera, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Frustum", nullptr, 0, &frustum, &d.value) == TN_OK);
    tn_value_t result{}, projection{};
    CHECK(tn_get(camera, "projectionMatrix", &projection, &d.value) == TN_OK);
    CHECK(tn_invoke(frustum, "setFromProjectionMatrix", &projection, 1, &result, &d.value) == TN_OK);
    // Ahead of the camera, behind it, far to the side, and one straddling the near plane.
    const double boxes[24] = {-1, -1, -6, 1, 1, -4,   -1, -1, 4, 1, 1, 6,
                              1000, -1, -6, 1002, 1, -4,   -1, -1, -2, 1, 1, 2};
    const tn_value_t packed = bytes("Float64Array", boxes, 24);
    CHECK(tn_invoke(frustum, "__tnIntersectsBoxes", &packed, 1, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBERS);
    CHECK(std::vector<double>(result.numbers, result.numbers + result.count) == (std::vector<double>{0, 3}));
    const tn_value_t ragged = bytes("Float64Array", boxes, 5);
    CHECK(tn_invoke(frustum, "__tnIntersectsBoxes", &ragged, 1, &result, &d.value) != TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-879: core's bundle proof re-reads three surface flags of every main batch's material each frame.
// `__tnMaterialWatch(materials)` stamps them once; `__tnMaterialCheck()` answers, in one call, the indices
// whose transparent, visible or transmission moved since, until the list is watched again.
// The batch reads a rig's lane from its geometry once per revision: a morph list set through the ABI moves it.
void rig_lane_follows_morph_set() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t geometry{}, target{};
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    auto shared = std::static_pointer_cast<tn::engine::BufferGeometry>(tn::abi::objectOf(geometry)->ptr);
    const auto vertices = shared->attributes.at("position")->count();
    shared->setAttribute("skinIndex", tn::engine::BufferAttribute::fromFloats(std::vector<double>(vertices * 4, 0), 4));
    shared->setAttribute("skinWeight", tn::engine::BufferAttribute::fromFloats(std::vector<double>(vertices * 4, 0.25), 4));
    auto held = std::make_shared<tn::engine::SkinnedMesh>(shared, std::make_shared<tn::engine::Material>(tn::engine::MaterialType::Standard));
    tn::engine::SkinnedMesh& rig = *held;
    rig.bind(std::make_shared<tn::engine::Skeleton>(std::vector<std::shared_ptr<tn::engine::Bone>>{std::make_shared<tn::engine::Bone>()}));
    CHECK(tn::engine::projection::detail::skinnedLaneReason(rig) == nullptr);
    const std::vector<float> zeros(vertices * 3, 0);
    const tn_value_t targetArgs[] = {bytes("Float32Array", zeros.data(), zeros.size()), num(3)};
    CHECK(tn_construct(ctx, "BufferAttribute", targetArgs, 2, &target, &d.value) == TN_OK);
    const tn_value_t targets[1] = {ref(target)};
    const tn_value_t list{TN_VALUE_ARRAY, 0, 0, {}, 0, nullptr, 1, {.values = targets}};
    CHECK(tn_set(geometry, "morphAttributes.position", &list, &d.value) == TN_OK);
    const char* reason = tn::engine::projection::detail::skinnedLaneReason(rig);
    CHECK(reason && std::string(reason) == "morph");
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void material_witness() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t host{}, first{}, second{};
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &host, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshPhysicalNodeMaterial", nullptr, 0, &first, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshPhysicalNodeMaterial", nullptr, 0, &second, &d.value) == TN_OK);
    const tn_value_t pair[2] = {ref(first), ref(second)};
    const tn_value_t list{TN_VALUE_ARRAY, 0, 0, {}, 0, nullptr, 2, {.values = pair}};
    tn_value_t result{};
    const auto changed = [&] {
        CHECK(tn_invoke(host, "__tnMaterialCheck", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_NUMBERS);
        return std::vector<double>(result.numbers, result.numbers + result.count);
    };
    CHECK(tn_invoke(host, "__tnMaterialWatch", &list, 1, &result, &d.value) == TN_OK);
    CHECK(changed().empty());
    const tn_value_t on = boolean(true), off = boolean(false), half = num(0.5);
    CHECK(tn_set(second, "transparent", &on, &d.value) == TN_OK);
    CHECK(changed() == (std::vector<double>{1}));
    CHECK(tn_set(first, "visible", &off, &d.value) == TN_OK);
    CHECK(changed() == (std::vector<double>{0, 1}));
    CHECK(tn_invoke(host, "__tnMaterialWatch", &list, 1, &result, &d.value) == TN_OK);
    CHECK(changed().empty());
    CHECK(tn_set(first, "transmission", &half, &d.value) == TN_OK);
    CHECK(changed() == (std::vector<double>{0}));
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-879: core's shared world batches no longer hold their instance bytes. A frame's writes, zeros,
// moves, grows, regroups, upload ranges and record boxes reach the engine as one op list in one call,
// `InstancedBufferAttribute.__tnRecords(attributes, ops, payload)`, the twin of world-cell-records.ts.
void world_records() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    std::vector<float> zeros(64, 0.0f);
    tn_handle_t matrix{}, grown{}, ranges{};
    const tn_value_t four[2] = {bytes("Float32Array", zeros.data(), 64), num(16)};
    CHECK(tn_construct(ctx, "InstancedBufferAttribute", four, 2, &matrix, &d.value) == TN_OK);
    std::vector<float> wide(128, 0.0f);
    const tn_value_t eight[2] = {bytes("Float32Array", wide.data(), 128), num(16)};
    CHECK(tn_construct(ctx, "InstancedBufferAttribute", eight, 2, &grown, &d.value) == TN_OK);
    std::vector<float> column(16, 9.0f);
    const tn_value_t lod[2] = {bytes("Float32Array", column.data(), 16), num(4)};
    CHECK(tn_construct(ctx, "InstancedBufferAttribute", lod, 2, &ranges, &d.value) == TN_OK);
    const tn_value_t three[3] = {ref(matrix), ref(grown), ref(ranges)};
    const tn_value_t attributes{TN_VALUE_ARRAY, 0, 0, {}, 0, nullptr, 3, {.values = three}};
    // Record 0: a scale-2 instance at (1, 2, 3); then the part's local box, centre 0 and half size 1.
    const float payload[22] = {2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1, 0, 0, 0, 1, 1, 1};
    tn_value_t before{};
    CHECK(tn_get(matrix, "version", &before, &d.value) == TN_OK);
    const double ops[] = {
        1, 0, 16, 16, 0,     // WRITE record 1 of the matrix buffer
        7, 0, 1, 1, 16,      // BOX record 1 with the local box at payload 16
        3, 0, 16, 0, 16,     // MOVE it down to record 0
        2, 0, 16, 16,        // FILL record 1
        4, 1, 0, 64,         // COPY the four records into the grown buffer
        5, 2, 4, 2, 2, 1, 0, 1,  // GATHER the column: record 2, then record 0
        8, 2, 4, 2, 7, 8,    // LANES: the first two floats of every column record
        6, 0, 0, 16,         // UPLOAD record 0
    };
    const tn_value_t args[3] = {attributes, bytes("Float64Array", ops, sizeof(ops) / sizeof(double)),
                                bytes("Float32Array", payload, 22)};
    tn_value_t result{};
    CHECK(tn_invoke(matrix, "__tnRecords", args, 3, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_NUMBERS);
    CHECK(std::vector<double>(result.numbers, result.numbers + result.count) ==
          (std::vector<double>{-1, 0, 1, 3, 4, 5, 2}));
    std::vector<double> record(payload, payload + 16);
    std::vector<double> expected(64, 0.0);
    std::copy(record.begin(), record.end(), expected.begin());
    CHECK(numbersOf(matrix, "array", d) == expected);
    expected.resize(128, 0.0);
    CHECK(numbersOf(grown, "array", d) == expected);
    CHECK(numbersOf(ranges, "array", d) == (std::vector<double>{7, 8, 9, 9, 7, 8, 9, 9, 7, 8, 9, 9, 7, 8, 9, 9}));
    tn_value_t uploads{}, after{};
    CHECK(tn_get(matrix, "updateRanges", &uploads, &d.value) == TN_OK);
    CHECK(text(uploads) == "[{\"count\":16,\"start\":0}]");
    CHECK(tn_get(matrix, "version", &after, &d.value) == TN_OK);
    CHECK(after.number == before.number + 1);
    // A range past the end refuses the whole call: a move of two records into a four-record buffer at 3.
    const double outside[] = {3, 0, 0, 48, 32};
    const tn_value_t refused[3] = {attributes, bytes("Float64Array", outside, 5), bytes("Float32Array", payload, 22)};
    CHECK(tn_invoke(matrix, "__tnRecords", refused, 3, &result, &d.value) != TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-879: core's refilter stale scan runs over packed rows in one call a pass,
// `Object3D.__tnStaleRows(slab)` then `__tnStaleEntries(gates, query)`, the twin of world-cell-stale.ts `staleRows`. The same
// vectors and answers are in packages/core/__tests__/world-cell-stale.spec.ts.
void world_stale_entries() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t host{};
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &host, &d.value) == TN_OK);
    const double nan = std::nan("");
    // A gated cell whose follow point walked 100 m (two entries of asset 0, one ungated asset 1), a far
    // cell no gate can reach, and a placementReach cell.
    const double slab[] = {
        0, 0, 64, 0, 90, 0, 3, 0,
        0, 32, 0, 32, 32, 0, 32, 40, nan, nan, nan, nan,
        1, 32, 0, 32, 32, 0, 32, nan, nan, nan, nan, nan,
        0, 32, 0, 32, 32, 0, 32, 40, nan, nan, nan, nan,
        1000, 0, 64, 900, 950, 0, 1, 0,
        0, 1032, 0, 32, 1032, 0, 32, 40, nan, nan, nan, nan,
        0, 128, 64, 0, 100, 1, 1, 0,
        2, 32, 0, 160, 32, 0, 160, nan, 0, 20, -5, 5,
    };
    const double gates[] = {3, 7, 1, 8, 0, 8, 0, 40};
    const auto scan = [&](double gpu) {
        const double query[] = {132, 0, 32, 132, 0, 32, gpu, 1, 40};
        const tn_value_t args[2] = {bytes("Float64Array", gates, 8), bytes("Float64Array", query, 9)};
        tn_value_t result{};
        CHECK(tn_invoke(host, "__tnStaleEntries", args, 2, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_NUMBERS);
        return std::vector<double>(result.numbers, result.numbers + result.count);
    };
    const double whole = double(sizeof(slab) / sizeof(double));
    const double all[] = {-1, whole};
    const tn_value_t rows[2] = {bytes("Float64Array", slab, sizeof(slab) / sizeof(double)), bytes("Float64Array", all, 2)};
    tn_value_t kept{};
    CHECK(tn_invoke(host, "__tnStaleRows", rows, 2, &kept, &d.value) == TN_OK);
    CHECK(kept.kind == TN_VALUE_NUMBER && kept.number == whole);
    const double reachNear = std::sqrt(68.0 * 68.0 + 96.0 * 96.0);
    CHECK(scan(0) == (std::vector<double>{0, 0, 68, 2, 2, reachNear}));
    // The GPU scene owns the gates: only the placementReach cell can be stale.
    CHECK(scan(1) == (std::vector<double>{2, 2, reachNear}));
    // One changed cell sends one block: the far cell's bracket widened to 0 (its 20 numbers), so the 40 m
    // gate now falls inside it; the first cell's 44 and the reach cell's 20 are kept where the host holds
    // them. The answer is world-cell-stale.ts `staleRows` on `patchRows` of the same vectors.
    const double farMoved[] = {1000, 0, 64, 0, 950, 0, 1, 0, 0, 1032, 0, 32, 1032, 0, 32, 40, nan, nan, nan, nan};
    const double plan[] = {0, 44, -1, 20, 64, 20};
    const tn_value_t patch[2] = {bytes("Float64Array", farMoved, 20), bytes("Float64Array", plan, 6)};
    CHECK(tn_invoke(host, "__tnStaleRows", patch, 2, &kept, &d.value) == TN_OK);
    CHECK(kept.kind == TN_VALUE_NUMBER && kept.number == whole);
    CHECK(scan(0) == (std::vector<double>{0, 0, 68, 1, 0, 868, 2, 2, reachNear}));
    // A run past the held rows, or changed blocks the plan never reads, is refused and the rows stay.
    const double past[] = {0, 44, -1, 20, 64, 21};
    const tn_value_t pastPatch[2] = {bytes("Float64Array", farMoved, 20), bytes("Float64Array", past, 6)};
    CHECK(tn_invoke(host, "__tnStaleRows", pastPatch, 2, &kept, &d.value) != TN_OK);
    const double unread[] = {0, 84};
    const tn_value_t unreadPatch[2] = {bytes("Float64Array", farMoved, 20), bytes("Float64Array", unread, 2)};
    CHECK(tn_invoke(host, "__tnStaleRows", unreadPatch, 2, &kept, &d.value) != TN_OK);
    CHECK(scan(1) == (std::vector<double>{2, 2, reachNear}));
    // A cell block that claims more entries than the slab holds is refused, not read past.
    const double cut[] = {0, 0, 64, 0, 90, 0, 9, 0};
    const double query[] = {132, 0, 32, 132, 0, 32, 0, 1, 40};
    const double cutAll[] = {-1, 8};
    const tn_value_t cutRows[2] = {bytes("Float64Array", cut, 8), bytes("Float64Array", cutAll, 2)};
    CHECK(tn_invoke(host, "__tnStaleRows", cutRows, 2, &kept, &d.value) == TN_OK);
    const tn_value_t refused[2] = {bytes("Float64Array", gates, 8), bytes("Float64Array", query, 9)};
    tn_value_t result{};
    CHECK(tn_invoke(host, "__tnStaleEntries", refused, 2, &result, &d.value) != TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

extern "C" double tn_boundary_sample(int field);

void resident_batch(tn_context_t* ctx, Diag& d) {
    float xyz[386]{};
    for (int i = 0; i < 128; ++i) xyz[1 + 3 * i] = float(i);
    tn_handle_t attribute{}, translation{};
    const tn_value_t attr[] = {bytes("Float32Array", xyz + 1, 384), num(3)};
    CHECK(tn_construct(ctx, "BufferAttribute", attr, 2, &attribute, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Matrix4", nullptr, 0, &translation, &d.value) == TN_OK);
    const tn_value_t shift[] = {num(1), num(0), num(0)};
    tn_value_t out{};
    CHECK(tn_invoke(translation, "makeTranslation", shift, 3, &out, &d.value) == TN_OK);
    tn_boundary_sample(-2);
    for (int i = 0; i < 128; ++i) {
        const auto index = num(i);
        CHECK(tn_invoke(attribute, "getX", &index, 1, &out, &d.value) == TN_OK && out.number == i);
        const tn_value_t write[] = {index, num(out.number + 1)};
        CHECK(tn_invoke(attribute, "setX", write, 2, &out, &d.value) == TN_OK);
    }
    CHECK(tn_boundary_sample(1) == 256);
    const auto matrix = ref(translation);
    for (int pass = 1; pass <= 2; ++pass) {
        tn_boundary_sample(-2);
        CHECK(tn_invoke(attribute, "applyMatrix4", &matrix, 1, &out, &d.value) == TN_OK);
        CHECK(tn_boundary_sample(1) == 1 && tn_boundary_sample(3) == 0 && tn_boundary_sample(5) == 0);
        tn_boundary_sample(-1);
        for (int i = 0; i < 128; ++i) {
            const auto index = num(i);
            CHECK(tn_invoke(attribute, "getX", &index, 1, &out, &d.value) == TN_OK && out.number == i + 1 + pass);
        }
    }
    CHECK(tn_object_release(translation, &d.value) == TN_OK);
    CHECK(tn_invoke(attribute, "applyMatrix4", &matrix, 1, &out, &d.value) != TN_OK);
    CHECK(tn_object_release(attribute, &d.value) == TN_OK);
}

void typed_bytes() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t attribute{};
    resident_batch(ctx, d);
    const float positions[6] = {0.1f, -2.5f, 3, 4, 5, 6};
    const tn_value_t f32[2] = {bytes("Float32Array", positions, 6), num(3)};
    CHECK(tn_construct(ctx, "BufferAttribute", f32, 2, &attribute, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == std::vector<double>(positions, positions + 6));
    CHECK(numbersOf(attribute, "__shape", d) == (std::vector<double>{2, 3, 0, 1015}));

    Calls disposed;
    auto* nativeAttribute = engineObject<tn::engine::BufferAttribute>(attribute);
    nativeAttribute->addEventListener("dispose", [](const tn::engine::Event& event, void* target) {
        CHECK(event.target == static_cast<tn::engine::BufferAttribute*>(target));
    }, nativeAttribute);
    CHECK(tn_set_callback(attribute, "dispose", recordCall, &disposed, releaseCall, &d.value) == TN_OK);
    tn_value_t disposal{};
    for (int i = 0; i < 2; ++i) {
        CHECK(tn_invoke(attribute, "dispose", nullptr, 0, &disposal, &d.value) == TN_OK);
        CHECK(disposal.kind == TN_VALUE_UNDEFINED);
        CHECK(numbersOf(attribute, "array", d) == std::vector<double>(positions, positions + 6));
    }
    CHECK(disposed.invoked == 2 && disposed.count == 1);
    CHECK(tn_set_callback(attribute, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
    CHECK(disposed.released == 1);
    CHECK(tn_invoke(attribute, "dispose", nullptr, 0, &disposal, &d.value) == TN_OK);
    CHECK(disposed.invoked == 2);

    const uint16_t index[3] = {0, 65535, 7};
    const tn_value_t u16[2] = {bytes("Uint16Array", index, 3), num(1)};
    CHECK(tn_construct(ctx, "BufferAttribute", u16, 2, &attribute, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{0, 65535, 7}));
    tn_value_t result{};
    const tn_value_t wraps[2] = {num(0), num(70000)};  // u16 storage, as the typed array chose: 70000 wraps
    CHECK(tn_invoke(attribute, "setX", wraps, 2, &result, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{70000 - 65536, 65535, 7}));

    const int16_t packed[2] = {-3, 300};  // signed storage of its own, as the typed array chose: 40000 wraps to -25536
    const tn_value_t i16[2] = {bytes("Int16Array", packed, 2), num(2)};
    CHECK(tn_construct(ctx, "BufferAttribute", i16, 2, &attribute, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{-3, 300}));
    const tn_value_t i16wraps[2] = {num(0), num(40000)};
    CHECK(tn_invoke(attribute, "setX", i16wraps, 2, &result, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{40000 - 65536, 300}));
    const double wide[2] = {0.5, 70000.25};  // no exact storage: read as numbers into float storage
    const tn_value_t f64a[2] = {bytes("Float64Array", wide, 2), num(2)};
    CHECK(tn_construct(ctx, "BufferAttribute", f64a, 2, &attribute, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{0.5, 70000.25}));

    tn_handle_t m{};
    CHECK(tn_construct(ctx, "Matrix4", nullptr, 0, &m, &d.value) == TN_OK);
    double elements[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1};
    const tn_value_t f64 = bytes("Float64Array", elements, 16);
    CHECK(tn_invoke(m, "fromArray", &f64, 1, &result, &d.value) == TN_OK);
    CHECK(numbersOf(m, "elements", d) == std::vector<double>(elements, elements + 16));

    const tn_value_t unknown = bytes("BigInt64Array", elements, 2);
    CHECK(tn_invoke(m, "fromArray", &unknown, 1, &result, &d.value) == TN_ERROR_INVALID_ARGUMENT);
    // No bytes with a count: an attribute that keeps that storage type takes the count, zeroed, and the
    // caller defers its contents (tnw_attribute_defer); anything else is refused.
    const tn_value_t missing = bytes("Float32Array", nullptr, 2);
    CHECK(tn_construct(ctx, "BufferAttribute", &missing, 1, &attribute, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{0, 0}));
    CHECK(tn_invoke(m, "fromArray", &missing, 1, &result, &d.value) == TN_ERROR_INVALID_ARGUMENT);
    const tn_value_t converted = bytes("Float64Array", nullptr, 2);
    CHECK(tn_construct(ctx, "BufferAttribute", &converted, 1, &attribute, &d.value) != TN_OK);
    const tn_value_t signedCount = bytes("Int16Array", nullptr, 2);  // Int16 keeps its own storage: a deferred count
    CHECK(tn_construct(ctx, "BufferAttribute", &signedCount, 1, &attribute, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

tn_value_t stringValue(const char* literal) {
    tn_value_t v{};
    v.kind = TN_VALUE_STRING;
    v.text = literal;
    v.count = std::strlen(literal);
    return v;
}
tn_value_t numberList(const double* values, uint64_t count) {
    tn_value_t v{};
    v.kind = TN_VALUE_NUMBERS;
    v.numbers = values;
    v.count = count;
    return v;
}

// PRD-960: a BufferAttribute's plain fields take writes (version, normalized, itemSize, a count within the
// array), copy() replaces the array with the source's, and LineLoop, TetrahedronGeometry, PolyhedronGeometry
// and WireframeGeometry construct and draw as three's do.
void attribute_fields_copy() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const float positions[12] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
    const tn_value_t args[2] = {bytes("Float32Array", positions, 12), num(3)};
    tn_handle_t attribute{};
    CHECK(tn_construct(ctx, "BufferAttribute", args, 2, &attribute, &d.value) == TN_OK);
    tn_value_t result{};
    const auto read = [&](tn_handle_t object, const char* name) {
        CHECK(tn_get(object, name, &result, &d.value) == TN_OK);
        return result.number;
    };
    {
        tn_handle_t geometry{}, source{};
        CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &source, &d.value) == TN_OK);
        const double groups[]{1, 3, 2, 4, std::numeric_limits<double>::infinity(), 0};
        const auto complete = numberList(groups, 6), truncated = numberList(groups, 5);
        CHECK(tn_set(geometry, "__tnGroups", &complete, &d.value) == TN_OK);
        const double revision = read(geometry, "revision");
        CHECK(tn_set(geometry, "__tnGroups", &truncated, &d.value) != TN_OK);
        CHECK(read(geometry, "revision") == revision);
        CHECK(numbersOf(geometry, "__tnGroups", d) == std::vector<double>(groups, groups + 6));
        const double offsets[]{20, 0, 20};
        const tn_value_t indirect[]{ref(attribute), numberList(offsets, 3)};
        CHECK(tn_invoke(geometry, "setIndirect", indirect, 2, &result, &d.value) == TN_OK && same(geometry, result.handle));
        CHECK(tn_invoke(geometry, "getIndirect", nullptr, 0, &result, &d.value) == TN_OK && same(attribute, result.handle));
        CHECK(numbersOf(geometry, "indirectOffset", d) == (std::vector<double>{20, 0, 20}));
        const auto from = ref(source);
        CHECK(tn_invoke(geometry, "copy", &from, 1, &result, &d.value) == TN_OK);
        CHECK(tn_get(geometry, "indirect", &result, &d.value) == TN_OK && same(attribute, result.handle));
        CHECK(numbersOf(geometry, "indirectOffset", d) == (std::vector<double>{20, 0, 20}));
        CHECK(tn_invoke(geometry, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        CHECK(tn_get(clone, "indirect", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
        CHECK(read(clone, "indirectOffset") == 0 && result.kind == TN_VALUE_NUMBER);
        const auto empty = numberList(nullptr, 0);
        CHECK(tn_set(geometry, "indirectOffset", &empty, &d.value) == TN_OK);
        CHECK(tn_get(geometry, "indirectOffset", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBERS && !result.count);
        CHECK(tn_invoke(geometry, "setIndirect", indirect, 1, &result, &d.value) == TN_OK);
        CHECK(read(geometry, "indirectOffset") == 0 && result.kind == TN_VALUE_NUMBER);
        const auto scalar = num(20);
        CHECK(tn_set(geometry, "indirectOffset", &scalar, &d.value) == TN_OK);
        CHECK(read(geometry, "indirectOffset") == 20);
    }
    {
        tn_value_t missing{};
        missing.kind = TN_VALUE_UNDEFINED;
        const tn_value_t custom[] = {args[0], num(2), missing, num(3)};
        tn_handle_t instanced{}, other{}, plain{};
        CHECK(tn_construct(ctx, "InstancedBufferAttribute", args, 2, &instanced, &d.value) == TN_OK);
        CHECK(read(instanced, "meshPerAttribute") == 1);
        CHECK(tn_construct(ctx, "BufferAttribute", custom, 3, &plain, &d.value) == TN_OK);
        CHECK(tn_get(plain, "normalized", &result, &d.value) == TN_OK && result.kind == TN_VALUE_BOOL && !result.boolean);
        CHECK(tn_construct(ctx, "InstancedBufferAttribute", custom, 4, &other, &d.value) == TN_OK);
        CHECK(tn_get(other, "normalized", &result, &d.value) == TN_OK && result.kind == TN_VALUE_BOOL && !result.boolean);
        CHECK(read(other, "meshPerAttribute") == 3);
        const auto copy = [&](tn_handle_t to, tn_handle_t from) {
            const auto source = ref(from);
            CHECK(tn_invoke(to, "copy", &source, 1, &result, &d.value) == TN_OK && same(result.handle, to));
        };
        const auto clone = [&](tn_handle_t source) {
            CHECK(tn_invoke(source, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
            return result.handle;
        };
        const auto absent = [&](tn_handle_t h) {
            CHECK(tn_get(h, "meshPerAttribute", &result, &d.value) == TN_OK && result.kind == TN_VALUE_UNDEFINED);
        };
        copy(instanced, other);
        CHECK(read(instanced, "meshPerAttribute") == 3 && read(clone(instanced), "meshPerAttribute") == 3);
        copy(instanced, plain);
        absent(instanced);
        absent(clone(instanced));
        copy(other, instanced);
        absent(other);
        const auto zero = num(0);
        CHECK(tn_set(other, "meshPerAttribute", &zero, &d.value) == TN_OK);
        CHECK(tn_get(other, "meshPerAttribute", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBER && result.number == 0);
        CHECK(tn_set(other, "meshPerAttribute", &missing, &d.value) == TN_OK);
        absent(other);
    }
    const tn_value_t five = num(5), two = num(2), yes = boolean(true), nine = num(9);
    for (const auto* name : {"BufferAttribute", "InstancedBufferAttribute"}) {
        tn_handle_t omitted{}, valid{}, rejected{};
        const tn_value_t nullWidth[] = {args[0], {}};
        CHECK(tn_construct(ctx, name, nullWidth, 2, &rejected, &d.value) == TN_ERROR_UNSUPPORTED);
        CHECK(tn_construct(ctx, name, args, 1, &omitted, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, name, args, 2, &valid, &d.value) == TN_OK);
        const auto checkOmitted = [&](tn_handle_t h) {
            CHECK(tn_get(h, "itemSize", &result, &d.value) == TN_OK && result.kind == TN_VALUE_UNDEFINED);
            CHECK(tn_get(h, "count", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBER && std::isnan(result.number));
            const auto shape = numbersOf(h, "__shape", d);
            CHECK(shape.size() == 4 && std::isnan(shape[0]) && std::isnan(shape[1]));
            const auto* attr = engineObject<tn::engine::BufferAttribute>(h);
            CHECK(attr && attr->count() == 0 && attr->itemSize > 0);
        };
        checkOmitted(omitted);
        const auto original = numbersOf(omitted, "array", d);
        const tn_value_t write[] = {num(0), num(1), num(17), num(18), num(19)};
        for (const auto* getter : {"getX", "getY", "getZ", "getW", "getComponent"}) {
            const auto argc = std::strcmp(getter, "getComponent") == 0 ? 2u : 1u;
            CHECK(tn_invoke(omitted, getter, write, argc, &result, &d.value) == TN_OK && result.kind == TN_VALUE_UNDEFINED);
        }
        for (const auto& [method, argc] : std::initializer_list<std::pair<const char*, uint32_t>>{
                 {"setX", 2}, {"setComponent", 3}, {"setXY", 3}, {"setXYZ", 4}, {"setXYZW", 5}}) {
            CHECK(tn_invoke(omitted, method, write, argc, &result, &d.value) == TN_OK && same(result.handle, omitted));
        }
        const tn_value_t into[] = {num(0), ref(valid), num(1)}, fromMissing[] = {num(0), ref(omitted), num(1)};
        CHECK(tn_invoke(omitted, "copyAt", into, 3, &result, &d.value) == TN_OK);
        CHECK(numbersOf(omitted, "array", d) == original);
        CHECK(tn_invoke(valid, "copyAt", fromMissing, 3, &result, &d.value) == TN_OK);
        const auto copied = numbersOf(valid, "array", d);
        CHECK(copied.size() == 12 && std::isnan(copied[0]) && std::isnan(copied[2]) && copied[3] == 3);
        const auto sourceRef = ref(omitted);
        CHECK(tn_invoke(valid, "copy", &sourceRef, 1, &result, &d.value) == TN_OK);
        checkOmitted(valid);
        CHECK(tn_invoke(omitted, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto clone = result.handle;
        CHECK(clone.type == omitted.type && !same(clone, omitted));
        checkOmitted(clone);
        CHECK(tn_set(omitted, "itemSize", &two, &d.value) == TN_OK);
        CHECK(read(omitted, "itemSize") == 2 && std::isnan(read(omitted, "count")));
        CHECK(tn_invoke(omitted, "setXYZ", write, 4, &result, &d.value) == TN_OK);
        CHECK(tn_invoke(omitted, "getX", write, 1, &result, &d.value) == TN_OK && result.number == 1);
        CHECK(numbersOf(valid, "array", d) == original && numbersOf(clone, "array", d) == original);
        CHECK(tn_set(omitted, "count", &nine, &d.value) != TN_OK && std::isnan(read(omitted, "count")));
        CHECK(tn_set(omitted, "count", &five, &d.value) == TN_OK && read(omitted, "count") == 5);
        CHECK(tn_invoke(valid, "copy", &sourceRef, 1, &result, &d.value) == TN_OK);
        CHECK(read(valid, "itemSize") == 2 && read(valid, "count") == 5);
    }
    CHECK(tn_set(attribute, "version", &five, &d.value) == TN_OK && read(attribute, "version") == 5);
    CHECK(tn_set(attribute, "needsUpdate", &yes, &d.value) == TN_OK && read(attribute, "version") == 6);
    CHECK(tn_set(attribute, "normalized", &yes, &d.value) == TN_OK);
    CHECK(tn_get(attribute, "normalized", &result, &d.value) == TN_OK && result.boolean);
    CHECK(read(attribute, "count") == 4);
    CHECK(tn_set(attribute, "count", &two, &d.value) == TN_OK && read(attribute, "count") == 2);
    CHECK(tn_set(attribute, "count", &nine, &d.value) != TN_OK && read(attribute, "count") == 2);  // past the array
    CHECK(tn_set(attribute, "itemSize", &two, &d.value) == TN_OK && read(attribute, "itemSize") == 2);
    CHECK(read(attribute, "count") == 6);  // the count follows the regrouped array

    // copy(): the source's storage type, items and settings; the copy owns its bytes.
    const uint16_t indices[6] = {1, 2, 3, 4, 5, 6};
    const tn_value_t sourceArgs[3] = {bytes("Uint16Array", indices, 6), num(2), boolean(true)};
    tn_handle_t source{};
    CHECK(tn_construct(ctx, "BufferAttribute", sourceArgs, 3, &source, &d.value) == TN_OK);
    const tn_value_t from = ref(source);
    CHECK(tn_invoke(attribute, "copy", &from, 1, &result, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{1, 2, 3, 4, 5, 6}));
    CHECK(read(attribute, "itemSize") == 2 && read(attribute, "count") == 3);
    CHECK(tn_get(attribute, "normalized", &result, &d.value) == TN_OK && result.boolean);  // the source's setting came too
    const tn_value_t no = boolean(false);
    CHECK(tn_set(attribute, "normalized", &no, &d.value) == TN_OK);
    const tn_value_t wrap[2] = {num(0), num(70000)};  // u16 storage came with the copy: 70000 wraps
    CHECK(tn_invoke(attribute, "setX", wrap, 2, &result, &d.value) == TN_OK);
    CHECK(numbersOf(attribute, "array", d)[0] == 70000 - 65536);
    CHECK(numbersOf(source, "array", d)[0] == 1);

    // The new classes build; each has the vertices three computes for it.
    tn_handle_t loop{}, tetrahedron{}, polyhedron{}, wireframe{};
    CHECK(tn_construct(ctx, "LineLoop", nullptr, 0, &loop, &d.value) == TN_OK);
    CHECK(tn_get(loop, "type", &result, &d.value) == TN_OK && text(result) == "LineLoop");
    const tn_value_t tetrahedronArgs[2] = {num(2), num(0)};
    CHECK(tn_construct(ctx, "TetrahedronGeometry", tetrahedronArgs, 2, &tetrahedron, &d.value) == TN_OK);
    const tn_value_t positionName = stringValue("position");
    CHECK(tn_invoke(tetrahedron, "getAttribute", &positionName, 1, &result, &d.value) == TN_OK);
    CHECK(read(result.handle, "count") == 12);
    const double vertices[12] = {1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, 1};
    const double faces[6] = {0, 2, 3, 1, 2, 3};
    const tn_value_t polyhedronArgs[4] = {numberList(vertices, 12), numberList(faces, 6), num(1), num(0)};
    CHECK(tn_construct(ctx, "PolyhedronGeometry", polyhedronArgs, 4, &polyhedron, &d.value) == TN_OK);
    const double outOfRange[3] = {0, 1, 9};
    const tn_value_t badArgs[2] = {numberList(vertices, 12), numberList(outOfRange, 3)};
    tn_handle_t refused{};
    CHECK(tn_construct(ctx, "PolyhedronGeometry", badArgs, 2, &refused, &d.value) != TN_OK);  // an index naming no vertex
    tn_value_t emptyProfile{};
    emptyProfile.kind = TN_VALUE_ARRAY;
    tn_handle_t lathe{};
    CHECK(tn_construct(ctx, "LatheGeometry", &emptyProfile, 1, &lathe, &d.value) == TN_OK);
    CHECK(tn_invoke(lathe, "getAttribute", &positionName, 1, &result, &d.value) == TN_OK);
    CHECK(read(result.handle, "count") == 0);
    CHECK(tn_invoke(lathe, "getIndex", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
    CHECK(read(result.handle, "count") == 0);
    const tn_value_t wireSource = ref(tetrahedron);
    CHECK(tn_construct(ctx, "WireframeGeometry", &wireSource, 1, &wireframe, &d.value) == TN_OK);
    CHECK(tn_get(wireframe, "parameters", &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_RECORD && result.count == 1 && text(result.values[0]) == "geometry" &&
          result.values[1].kind == TN_VALUE_HANDLE && same(result.values[1].handle, tetrahedron));
    CHECK(tn_invoke(wireframe, "getAttribute", &positionName, 1, &result, &d.value) == TN_OK);
    CHECK(read(result.handle, "count") == 12);  // a tetrahedron's six edges, two vertices each
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// fromArray(array, offset) reads the lanes that start at offset, as three's does: a mat4 built from four vec4 columns
// fills column k from offset 4k of the camera matrix, and every column read the first four lanes before this check.
// A window that leaves the array is refused, where a read past the end used to take whatever followed it.
void spherical_harmonics() {
    const auto own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t sh{}, normal{}, target{};
    tn_value_t out{};
    CHECK(tn_construct(ctx, "SphericalHarmonics3", nullptr, 0, &sh, &d.value) == TN_OK);
    CHECK(tn_get(sh, "isSphericalHarmonics3", &out, &d.value) == TN_OK && out.kind == TN_VALUE_BOOL && out.boolean);
    CHECK(tn_get(sh, "coefficients", &out, &d.value) == TN_OK && out.kind == TN_VALUE_ARRAY && out.count == 9);
    if (out.kind != TN_VALUE_ARRAY || out.count != 9 || !out.values) {
        CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
        return;
    }
    tn_value_t vectors[9]{};
    for (int i = 0; i < 9; ++i) {
        vectors[i] = out.values[i];
        CHECK(vectors[i].kind == TN_VALUE_HANDLE && vectors[i].handle.type == tn_type_id("Vector3"));
        if (i) CHECK(!same(vectors[0].handle, vectors[i].handle));
    }
    const auto first = vectors[0].handle;
    CHECK(tn_get(first, "x", &out, &d.value) == TN_OK && out.number == 0);
    double values[28];
    for (int i = 0; i < 28; ++i) values[i] = i;
    const tn_value_t input[]{numberList(values, 28), num(1)};
    CHECK(tn_invoke(sh, "fromArray", input, 2, &out, &d.value) == TN_OK && same(out.handle, sh));
    CHECK(tn_get(first, "x", &out, &d.value) == TN_OK && out.number == 1);
    CHECK(tn_invoke(sh, "toArray", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBERS && out.count == 27);
    if (out.numbers && out.count == 27)
        for (int i = 0; i < 27; ++i) CHECK(out.numbers[i] == i + 1);
    const tn_value_t axis[]{num(0), num(0), num(1)};
    CHECK(tn_construct(ctx, "Vector3", axis, 3, &normal, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Vector3", nullptr, 0, &target, &d.value) == TN_OK);
    const tn_value_t sample[]{ref(normal), ref(target)};
    CHECK(tn_invoke(sh, "__getBasisAt", sample, 1, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NUMBERS && out.count == 9);
    if (out.numbers && out.count == 9)
        CHECK(out.numbers[0] == 0.282095 && out.numbers[2] == 0.488603 && out.numbers[6] == 0.630784);
    CHECK(tn_invoke(sh, "getAt", sample, 2, &out, &d.value) == TN_OK && same(out.handle, target));
    CHECK(tn_get(target, "x", &out, &d.value) == TN_OK &&
          std::abs(out.number - (0.282095 + 7 * 0.488603 + 19 * 0.630784)) < 1e-10);
    CHECK(tn_invoke(sh, "getIrradianceAt", sample, 2, &out, &d.value) == TN_OK && same(out.handle, target));
    CHECK(tn_get(target, "z", &out, &d.value) == TN_OK &&
          std::abs(out.number - (3 * 0.886227 + 9 * 1.023328 + 21 * (0.743125 - 0.247708))) < 1e-10);
    CHECK(tn_invoke(sh, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const auto clone = out.handle;
    const tn_value_t other[]{ref(clone), num(0.5)};
    CHECK(!same(sh, clone) && clone.type == sh.type);
    CHECK(tn_invoke(sh, "equals", other, 1, &out, &d.value) == TN_OK && out.boolean);
    CHECK(tn_invoke(sh, "zero", nullptr, 0, &out, &d.value) == TN_OK && same(out.handle, sh));
    CHECK(tn_invoke(sh, "equals", other, 1, &out, &d.value) == TN_OK && !out.boolean);
    CHECK(tn_invoke(sh, "add", other, 1, &out, &d.value) == TN_OK && same(out.handle, sh));
    CHECK(tn_invoke(sh, "addScaledSH", other, 2, &out, &d.value) == TN_OK && same(out.handle, sh));
    CHECK(tn_invoke(sh, "scale", other + 1, 1, &out, &d.value) == TN_OK && same(out.handle, sh));
    CHECK(tn_invoke(sh, "lerp", other, 2, &out, &d.value) == TN_OK && same(out.handle, sh));
    CHECK(tn_get(first, "x", &out, &d.value) == TN_OK && out.number == 0.875);
    CHECK(tn_invoke(sh, "copy", other, 1, &out, &d.value) == TN_OK && same(out.handle, sh));
    const auto seven = num(7);
    CHECK(tn_set(first, "x", &seven, &d.value) == TN_OK);
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.values = vectors;
    // Empty arrays cross both adapters as numeric lists. A short set writes
    // the available prefix before reporting a missing coefficient.
    const auto empty = numberList(nullptr, 0);
    CHECK(tn_invoke(clone, "set", &empty, 1, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("TN_TYPE_ERROR:") != std::string::npos);
    CHECK(tn_invoke(clone, "toArray", nullptr, 0, &out, &d.value) == TN_OK && out.count == 27 && out.numbers && out.numbers[0] == 1);
    const auto shortInput = numberList(values, 4);
    CHECK(tn_invoke(clone, "fromArray", &shortInput, 1, &out, &d.value) == TN_OK);
    list.count = 8;
    CHECK(tn_invoke(clone, "set", &list, 1, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("TN_TYPE_ERROR:") != std::string::npos);
    CHECK(tn_invoke(clone, "toArray", nullptr, 0, &out, &d.value) == TN_OK && out.count == 27 && out.numbers &&
          out.numbers[0] == 7 && out.numbers[23] == 24 && std::isnan(out.numbers[24]));
    CHECK(tn_get(clone, "__missingLanes", &out, &d.value) == TN_OK && out.number == (7u << 24));
    list.count = 9;
    CHECK(tn_invoke(clone, "set", &list, 1, &out, &d.value) == TN_OK && same(out.handle, clone));
    CHECK(tn_invoke(sh, "equals", other, 1, &out, &d.value) == TN_OK && out.boolean);
    CHECK(tn_get(sh, "coefficients", &out, &d.value) == TN_OK && out.count == 9 && out.values && same(first, out.values[0].handle));
    CHECK(tn_get(clone, "__missingLanes", &out, &d.value) == TN_OK && out.number == 0);
    CHECK(tn_invoke(sh, "fromArray", &shortInput, 1, &out, &d.value) == TN_OK);
    const unsigned missing = (1u << 27) - 16;
    const tn_value_t borrowed[]{list, num(missing)};
    CHECK(tn_invoke(clone, "set", borrowed, 2, &out, &d.value) == TN_OK);
    CHECK(tn_get(clone, "__missingLanes", &out, &d.value) == TN_OK && out.number == missing);
    CHECK(tn_invoke(sh, "equals", other, 1, &out, &d.value) == TN_OK && out.boolean);
    // Copy in order. The second source now names the updated first coefficient.
    std::swap(vectors[0], vectors[1]);
    CHECK(tn_invoke(sh, "set", &list, 1, &out, &d.value) == TN_OK);
    CHECK(tn_get(sh, "__missingLanes", &out, &d.value) == TN_OK && out.number == (missing | 6u));
    CHECK(tn_get(first, "x", &out, &d.value) == TN_OK && out.number == 3);
    CHECK(tn_invoke(sh, "fromArray", input, 2, &out, &d.value) == TN_OK);
    CHECK(tn_set(first, "x", &seven, &d.value) == TN_OK);
    CHECK(tn_object_release(sh, &d.value) == TN_OK);
    CHECK(tn_get(first, "x", &out, &d.value) == TN_OK && out.number == 7);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void array_offset() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    double lanes[20];
    for (int i = 0; i < 20; ++i) lanes[i] = i + 1;
    const tn_value_t array = bytes("Float64Array", lanes, 20);
    tn_value_t result_{};
    const auto toArray = [&](tn_handle_t object) {
        tn_value_t result{};
        CHECK(tn_invoke(object, "toArray", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBERS);
        return std::vector<double>(result.numbers, result.numbers + result.count);
    };
    const auto window = [&](double first, size_t count) {
        std::vector<double> out;
        for (size_t i = 0; i < count; ++i) out.push_back(first + static_cast<double>(i));
        return out;
    };
    // class name, lane count: the offset 2 window starts at the third lane of 1, 2, 3, ...
    const std::pair<const char*, size_t> classes[] = {{"Vector2", 2}, {"Vector3", 3}, {"Vector4", 4}, {"Quaternion", 4},
                                                      {"Color", 3}, {"Matrix3", 9}, {"Matrix4", 16}};
    for (const auto& [name, count] : classes) {
        tn_handle_t object{};
        CHECK(tn_construct(ctx, name, nullptr, 0, &object, &d.value) == TN_OK);
        const tn_value_t args[2] = {array, num(2)};
        CHECK(tn_invoke(object, "fromArray", args, 2, &result_, &d.value) == TN_OK);
        CHECK(toArray(object) == window(3, count));
        const tn_value_t start[2] = {array, num(static_cast<double>(20 - count))};
        CHECK(tn_invoke(object, "fromArray", start, 2, &result_, &d.value) == TN_OK);
        CHECK(toArray(object) == window(static_cast<double>(21 - count), count));
        const tn_value_t past[2] = {array, num(static_cast<double>(21 - count))};
        CHECK(tn_invoke(object, "fromArray", past, 2, &result_, &d.value) == TN_ERROR_INVALID_ARGUMENT);
        const tn_value_t negative[2] = {array, num(-1)};
        CHECK(tn_invoke(object, "fromArray", negative, 2, &result_, &d.value) == TN_ERROR_INVALID_ARGUMENT);
        const tn_value_t fractional[2] = {array, num(0.5)};
        CHECK(tn_invoke(object, "fromArray", fractional, 2, &result_, &d.value) == TN_ERROR_INVALID_ARGUMENT);
        // The refusals changed nothing, and no offset still means offset 0.
        CHECK(toArray(object) == window(static_cast<double>(21 - count), count));
        CHECK(tn_invoke(object, "fromArray", &array, 1, &result_, &d.value) == TN_OK);
        CHECK(toArray(object) == window(1, count));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-867: three's CompressedTexture over the C ABI, as the browser facade builds it: (levelCount, width,
// height, format), then one `mipmaps.N.data` per level, coarse first. Out-of-order, short and ASTC are refused.
void compressed_texture_levels() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const tn_value_t astc[4] = {num(1), num(4), num(4), num(37808)};  // RGBA_ASTC_4x4_Format
    tn_handle_t refused{};
    CHECK(tn_construct(ctx, "CompressedTexture", astc, 4, &refused, &d.value) != TN_OK);
    const tn_value_t args[4] = {num(2), num(8), num(8), num(36492)};
    tn_handle_t texture{};
    CHECK(tn_construct(ctx, "CompressedTexture", args, 4, &texture, &d.value) == TN_OK);
    auto* engine = engineObject<tn::engine::Texture>(texture);
    CHECK(engine && engine->mipmaps().size() == 2 && !engine->compressed() && !engine->flipY);
    tn_value_t format{};
    CHECK(tn_get(texture, "format", &format, &d.value) == TN_OK && format.number == 36492);  // three's block format
    uint8_t fine[64] = {1}, coarse[16] = {2};
    const tn_value_t fineValue = bytes("Uint8Array", fine, 64), coarseValue = bytes("Uint8Array", coarse, 16);
    CHECK(tn_set(texture, "mipmaps.0.data", &fineValue, &d.value) != TN_OK);  // level 1 is not resident yet
    const tn_value_t shortValue = bytes("Uint8Array", coarse, 8);
    CHECK(tn_set(texture, "mipmaps.1.data", &shortValue, &d.value) != TN_OK);
    CHECK(tn_set(texture, "mipmaps.1.data", &coarseValue, &d.value) == TN_OK);
    CHECK(engine->compressed() && engine->residentLevel() == 1);
    const uint32_t version = engine->version();
    CHECK(tn_set(texture, "mipmaps.0.data", &fineValue, &d.value) == TN_OK);
    CHECK(engine->residentLevel() == 0 && engine->version() != version && engine->mipmaps()[0].data[0] == 1);
    CHECK(engine->imageSource->writtenLevels == 3u);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void texture_metadata(tn_context_t* ctx, Diag& d) {
    for (const char* cls : {"Texture", "DataTexture", "Data3DTexture", "DataArrayTexture",
                            "DepthTexture", "StorageTexture", "Storage3DTexture",
                            "CanvasTexture", "CubeTexture", "CompressedTexture"}) {
        tn_handle_t texture{};
        const bool canvas = std::string_view(cls) == "CanvasTexture";
        const bool compressed = std::string_view(cls) == "CompressedTexture";
        const tn_value_t args[] = {canvas ? tn_value_t{} : num(2), num(8), num(8), num(36492)};
        CHECK(tn_construct(ctx, cls, canvas || compressed ? args : nullptr, canvas ? 3 : compressed ? 4 : 0,
                           &texture, &d.value) == TN_OK);
        const bool mipmaps = std::string_view(cls) != "Storage3DTexture";
        const auto check = [&](tn_handle_t handle, bool edited) {
            tn_value_t result{};
            for (const char* key : {"isArrayTexture", "isPMREMTexture", "premultiplyAlpha"}) {
                CHECK(tn_get(handle, key, &result, &d.value) == TN_OK);
                CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == edited);
            }
            CHECK(tn_get(handle, "channel", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_NUMBER && result.number == (edited ? 2 : 0));
            CHECK(tn_get(handle, "internalFormat", &result, &d.value) == TN_OK);
            CHECK(edited ? result.kind == TN_VALUE_STRING && text(result) == "RGBA8" : result.kind == TN_VALUE_NULL);
            CHECK(tn_get(handle, "matrixAutoUpdate", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == !edited);
            CHECK(tn_get(handle, "normalized", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == edited);
            CHECK(tn_get(handle, "mipmapsAutoUpdate", &result, &d.value) == TN_OK);
            CHECK(result.kind == TN_VALUE_BOOL && bool(result.boolean) == (mipmaps != edited));
        };
        const auto set = [&](bool edited) {
            const auto channel = num(edited ? 2 : 0), format = edited ? stringValue("RGBA8") : tn_value_t{};
            const auto matrix = boolean(!edited), normalized = boolean(edited), mip = boolean(mipmaps != edited);
            CHECK(tn_set(texture, "isArrayTexture", &normalized, &d.value) == TN_OK);
            CHECK(tn_set(texture, "premultiplyAlpha", &normalized, &d.value) == TN_OK);
            CHECK(tn_set(texture, "isPMREMTexture", &normalized, &d.value) == TN_OK);
            CHECK(tn_set(texture, "channel", &channel, &d.value) == TN_OK);
            CHECK(tn_set(texture, "internalFormat", &format, &d.value) == TN_OK);
            CHECK(tn_set(texture, "matrixAutoUpdate", &matrix, &d.value) == TN_OK);
            CHECK(tn_set(texture, "normalized", &normalized, &d.value) == TN_OK);
            CHECK(tn_set(texture, "mipmapsAutoUpdate", &mip, &d.value) == TN_OK);
        };
        check(texture, false);
        set(true);
        check(texture, true);
        tn_value_t result{}, clone{}, source{};
        CHECK(tn_get(texture, "source", &source, &d.value) == TN_OK);
        CHECK(tn_get(source.handle, "version", &result, &d.value) == TN_OK && result.number == (canvas || compressed ? 1 : 0));
        CHECK(tn_invoke(texture, "clone", nullptr, 0, &clone, &d.value) == TN_OK && clone.kind == TN_VALUE_HANDLE);
        set(false);
        check(texture, false);
        check(clone.handle, true);
        CHECK(tn_get(texture, "version", &result, &d.value) == TN_OK && result.number == (canvas || compressed ? 1 : 0));
    }
}

// r188 shares only the new image source. Held source, transform and pending-update identities matter.
void texture_copy_sources(tn_context_t* ctx, Diag& d) {
    const auto member = [&](tn_handle_t owner, const char* key) {
        tn_value_t value{};
        CHECK(tn_get(owner, key, &value, &d.value) == TN_OK && value.kind == TN_VALUE_HANDLE);
        return value.handle;
    };
    const auto read = [&](tn_handle_t owner, const char* key) {
        tn_value_t value{};
        CHECK(tn_get(owner, key, &value, &d.value) == TN_OK && value.kind == TN_VALUE_NUMBER);
        return value.number;
    };
    for (const char* cls : {"Texture", "DataTexture", "DataArrayTexture"}) {
        const bool plain = std::string_view(cls) == "Texture", layered = std::string_view(cls) == "DataArrayTexture";
        const auto make = [&](int width) {
            const tn_value_t dimensions[]{stringValue("width"), num(width), stringValue("height"), num(3)};
            tn_value_t image{};
            image.kind = TN_VALUE_RECORD;
            image.count = 2;
            image.values = dimensions;
            const uint8_t pixels[48]{9, 7};
            const int depth = layered ? width : 1;
            const tn_value_t args[]{bytes("Uint8Array", pixels, 12 * width * depth), num(width), num(3), num(depth)};
            tn_handle_t handle{};
            CHECK(tn_construct(ctx, cls, plain ? &image : args, plain ? 1 : layered ? 4 : 3, &handle, &d.value) == TN_OK);
            return handle;
        };
        const auto dst = make(1), src = make(2);
        if (!dst.type || !src.type) continue;
        const auto id = engineObject<tn::engine::Texture>(dst)->ident.value();
        const auto premultiply = boolean(true);
        CHECK(tn_set(src, "premultiplyAlpha", &premultiply, &d.value) == TN_OK);
        const auto prior = member(dst, "source"), next = member(src, "source");
        const auto offset = member(dst, "offset"), matrix = member(dst, "matrix");
        const auto x = num(0.25), pmrem = num(4), version = num(7);
        CHECK(tn_set(member(src, "offset"), "x", &x, &d.value) == TN_OK);
        tn_value_t result{};
        CHECK(tn_invoke(src, "updateMatrix", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(tn_set(dst, "pmremVersion", &pmrem, &d.value) == TN_OK);
        CHECK(tn_set(dst, "version", &version, &d.value) == TN_OK);
        if (layered) {
            const auto first = num(0), second = num(1), wrap = num(1002);
            CHECK(tn_invoke(dst, "addLayerUpdate", &first, 1, &result, &d.value) == TN_OK);
            CHECK(tn_invoke(src, "addLayerUpdate", &second, 1, &result, &d.value) == TN_OK);
            CHECK(tn_set(src, "wrapR", &wrap, &d.value) == TN_OK);
        }
        const tn_value_t range[]{num(1), num(2)};
        CHECK(tn_invoke(dst, "addUpdateRange", range, 2, &result, &d.value) == TN_OK);
        CHECK(tn_invoke(dst, "clone", nullptr, 0, &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
        const auto held = result.handle;
        const double priorVersion = read(prior, "version"), nextVersion = read(next, "version");
        const double inputVersion = read(src, "version");
        Calls disposed;
        CHECK(tn_set_callback(dst, "dispose", recordCall, &disposed, releaseCall, &d.value) == TN_OK);
        for (int step = 1; step <= 2; ++step) {
            const auto from = ref(step == 1 ? src : dst); // self-copy still publishes one update
            CHECK(tn_invoke(dst, "copy", &from, 1, &result, &d.value) == TN_OK && same(result.handle, dst));
            CHECK(tn_get(dst, "premultiplyAlpha", &result, &d.value) == TN_OK && result.kind == TN_VALUE_BOOL && result.boolean);
            CHECK(tn_get(held, "premultiplyAlpha", &result, &d.value) == TN_OK && result.kind == TN_VALUE_BOOL && !result.boolean);
            CHECK(!same(prior, next) && same(member(dst, "source"), next) && same(member(held, "source"), prior));
            CHECK(read(prior, "version") == priorVersion && read(next, "version") == nextVersion + step);
            CHECK(read(src, "version") == inputVersion && read(dst, "version") == 7 + step && read(dst, "pmremVersion") == 4);
            CHECK(read(held, "image.width") == 1 && read(dst, "image.width") == 2 && read(dst, "image.height") == 3);
            CHECK(same(member(dst, "offset"), offset) && same(member(dst, "matrix"), matrix));
            CHECK(read(offset, "x") == 0.25 && read(member(held, "offset"), "x") == 0);
            const auto elements = numbersOf(matrix, "elements", d);
            CHECK(elements.size() == 9 && elements[6] == 0.25);
            CHECK(engineObject<tn::engine::Texture>(dst)->ident.value() == id);
            CHECK(tn_get(dst, "updateRanges", &result, &d.value) == TN_OK && text(result) == R"([{"count":2,"start":1}])");
            if (layered) {
                CHECK(read(dst, "image.depth") == 2 && read(held, "image.depth") == 1 && read(dst, "wrapR") == 1002);
                CHECK(numbersOf(dst, "layerUpdates", d) == std::vector<double>{0});
                CHECK(numbersOf(src, "layerUpdates", d) == std::vector<double>{1});
            }
        }
        CHECK(disposed.invoked == 0 && disposed.released == 0);
        CHECK(tn_invoke(dst, "dispose", nullptr, 0, &result, &d.value) == TN_OK && disposed.invoked == 1);
        CHECK(tn_set_callback(dst, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK && disposed.released == 1);
    }
}

void texture_unpack_alignment(tn_context_t* ctx, Diag& d) {
    const auto read = [&](tn_handle_t handle, const char* key) {
        tn_value_t result{};
        CHECK(tn_get(handle, key, &result, &d.value) == TN_OK && result.kind == TN_VALUE_NUMBER);
        return result.number;
    };
    for (const char* cls : {"Texture", "DataTexture", "Data3DTexture", "DataArrayTexture",
                            "DepthTexture", "StorageTexture", "Storage3DTexture", "CanvasTexture"}) {
        tn_handle_t texture{};
        const tn_value_t pixels[] = {{}, num(1), num(1)};
        const bool canvas = std::string_view(cls) == "CanvasTexture";
        CHECK(tn_construct(ctx, cls, canvas ? pixels : nullptr, canvas ? 3 : 0, &texture, &d.value) == TN_OK);
        CHECK(read(texture, "unpackAlignment") == (std::string_view(cls).starts_with("Data") ? 1 : 4));
        const double version = read(texture, "version");
        tn_value_t source{}, clone{};
        CHECK(tn_get(texture, "source", &source, &d.value) == TN_OK);
        const double before = read(source.handle, "version");
        for (double alignment : {1., 2., 4., 8.}) {
            const auto value = num(alignment);
            CHECK(tn_set(texture, "unpackAlignment", &value, &d.value) == TN_OK);
            CHECK(read(texture, "unpackAlignment") == alignment);
            CHECK(read(texture, "version") == version && read(source.handle, "version") == before);
        }
        CHECK(tn_invoke(texture, "clone", nullptr, 0, &clone, &d.value) == TN_OK && clone.kind == TN_VALUE_HANDLE);
        CHECK(!same(texture, clone.handle) && read(clone.handle, "unpackAlignment") == 8);
        const double copyVersion = read(clone.handle, "version");
        const auto two = num(2), one = num(1);
        CHECK(tn_set(texture, "unpackAlignment", &two, &d.value) == TN_OK);
        CHECK(read(clone.handle, "unpackAlignment") == 8);
        CHECK(tn_set(clone.handle, "unpackAlignment", &one, &d.value) == TN_OK);
        CHECK(read(texture, "unpackAlignment") == 2 && read(clone.handle, "unpackAlignment") == 1);
        CHECK(read(texture, "version") == version && read(clone.handle, "version") == copyVersion);
    }
}

void texture_update_ranges() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    for (const char* cls : {"Texture", "DataTexture"}) {
        tn_handle_t texture{};
        CHECK(tn_construct(ctx, cls, nullptr, 0, &texture, &d.value) == TN_OK);
        tn_value_t result{}, clone{}, source{}, shared{};
        CHECK(tn_get(texture, "updateRanges", &result, &d.value) == TN_OK && text(result) == "[]");
        const tn_value_t first[] = {num(5), num(2)}, second[] = {num(3), num(7)};
        CHECK(tn_invoke(texture, "addUpdateRange", first, 2, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_invoke(texture, "addUpdateRange", second, 2, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_UNDEFINED);
        for (double invalid : {-1.0, 1.5, std::numeric_limits<double>::infinity(),
                               std::numeric_limits<double>::quiet_NaN(), 9007199254740992.0}) {
            const tn_value_t badStart[] = {num(invalid), num(2)}, badCount[] = {num(1), num(invalid)};
            CHECK(tn_invoke(texture, "addUpdateRange", badStart, 2, &result, &d.value) == TN_ERROR_UNSUPPORTED);
            CHECK(tn_invoke(texture, "addUpdateRange", badCount, 2, &result, &d.value) == TN_ERROR_UNSUPPORTED);
        }
        CHECK(tn_get(texture, "__tnRangeGeneration", &result, &d.value) == TN_OK && result.number == 0);
        CHECK(tn_get(texture, "version", &result, &d.value) == TN_OK && result.number == 0);
        CHECK(tn_get(texture, "source", &source, &d.value) == TN_OK);
        CHECK(tn_get(source.handle, "version", &result, &d.value) == TN_OK && result.number == 0);
        CHECK(tn_invoke(texture, "clone", nullptr, 0, &clone, &d.value) == TN_OK);
        CHECK(tn_get(clone.handle, "source", &shared, &d.value) == TN_OK && same(source.handle, shared.handle));
        CHECK(tn_get(clone.handle, "updateRanges", &result, &d.value) == TN_OK && text(result) == "[]");
        CHECK(tn_get(texture, "updateRanges", &result, &d.value) == TN_OK);
        CHECK(text(result) == R"([{"count":2,"start":5},{"count":7,"start":3}])");
        CHECK(tn_invoke(texture, "clearUpdateRanges", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_UNDEFINED);
        CHECK(tn_get(texture, "updateRanges", &result, &d.value) == TN_OK && text(result) == "[]");
        CHECK(tn_get(texture, "version", &result, &d.value) == TN_OK && result.number == 0);
        CHECK(tn_get(source.handle, "version", &result, &d.value) == TN_OK && result.number == 1);
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-1048 Phase 1: BufferAttribute.__tnMergeUpdateRange widens the last range when the new one
// touches or overlaps it, and appends otherwise, with addUpdateRange's validation.
void attribute_update_range_merge() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const float positions[12] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
    const tn_value_t args[2] = {bytes("Float32Array", positions, 12), num(3)};
    tn_handle_t attribute{};
    CHECK(tn_construct(ctx, "BufferAttribute", args, 2, &attribute, &d.value) == TN_OK);
    tn_value_t result{};
    const auto ranges = [&](const char* want) {
        CHECK(tn_get(attribute, "updateRanges", &result, &d.value) == TN_OK);
        CHECK(text(result) == want);
    };
    const auto merge = [&](double start, double count) {
        const tn_value_t range[]{num(start), num(count)};
        CHECK(tn_invoke(attribute, "__tnMergeUpdateRange", range, 2, &result, &d.value) == TN_OK);
        CHECK(result.kind == TN_VALUE_UNDEFINED);
    };
    ranges("[]");
    merge(5, 2);
    ranges(R"([{"count":2,"start":5}])");
    merge(7, 3);  // touches the end
    ranges(R"([{"count":5,"start":5}])");
    merge(20, 2);  // gap appends
    ranges(R"([{"count":5,"start":5},{"count":2,"start":20}])");
    merge(18, 4);  // overlaps the last range on its left
    ranges(R"([{"count":5,"start":5},{"count":4,"start":18}])");
    merge(19, 1);  // contained in the last range
    ranges(R"([{"count":5,"start":5},{"count":4,"start":18}])");
    merge(22, 1);  // touches the end
    ranges(R"([{"count":5,"start":5},{"count":5,"start":18}])");
    merge(17, 1);  // touches the start
    ranges(R"([{"count":5,"start":5},{"count":6,"start":17}])");
    merge(0, 0);  // zero-count range far from the last one appends
    ranges(R"([{"count":5,"start":5},{"count":6,"start":17},{"count":0,"start":0}])");

    for (double invalid : {-1.0, 1.5, std::numeric_limits<double>::infinity(),
                           std::numeric_limits<double>::quiet_NaN(), 9007199254740992.0}) {
        const tn_value_t badStart[]{num(invalid), num(2)}, badCount[]{num(1), num(invalid)};
        CHECK(tn_invoke(attribute, "__tnMergeUpdateRange", badStart, 2, &result, &d.value) ==
              TN_ERROR_UNSUPPORTED);
        CHECK(tn_invoke(attribute, "__tnMergeUpdateRange", badCount, 2, &result, &d.value) ==
              TN_ERROR_UNSUPPORTED);
    }
    ranges(R"([{"count":5,"start":5},{"count":6,"start":17},{"count":0,"start":0}])");

    // addUpdateRange stays an append, as three defines it.
    CHECK(tn_invoke(attribute, "clearUpdateRanges", nullptr, 0, &result, &d.value) == TN_OK);
    const tn_value_t first[]{num(0), num(2)}, second[]{num(2), num(2)};
    CHECK(tn_invoke(attribute, "addUpdateRange", first, 2, &result, &d.value) == TN_OK);
    CHECK(tn_invoke(attribute, "addUpdateRange", second, 2, &result, &d.value) == TN_OK);
    ranges(R"([{"count":2,"start":0},{"count":2,"start":2}])");
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A DataTexture keeps a typed array's bytes when they are already its stored layout, as three
// uploads them: a Float32Array's bits (a signalling NaN included), a Uint16Array's binary16 bits, a
// Uint8Array's bytes. Any other array still converts value by value, and half floats still check.
void data_texture_bytes() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    {
        tn::engine::Texture image;
        image.width() = 1;
        image.height() = 2;
        const std::vector<uint8_t> original{255, 127, 1, 128, 21, 23, 99, 0};
        image.data() = original;
        const auto shared = image.clone();
        image.premultiplyAlpha = true;
        std::vector<uint8_t> staging;
        const auto* pixels = image.uploadRows(0, 2, staging);
        CHECK(pixels == staging.data());
        CHECK((staging == std::vector<uint8_t>{0, 0, 0, 0, 128, 64, 1, 128}));
        image.uploadRows(1, 1, staging);
        CHECK((staging == std::vector<uint8_t>{128, 64, 1, 128}));
        image.flipY = false;
        image.uploadRows(0, 1, staging);
        CHECK((staging == std::vector<uint8_t>{128, 64, 1, 128}));
        CHECK(shared->data() == original && !shared->premultiplyAlpha);
        tn::engine::DataTexture raw;
        raw.imageSource = image.imageSource;
        raw.premultiplyAlpha = true;
        CHECK(raw.uploadRows(0, 2, staging) == raw.data().data() && raw.data() == original);
    }
    texture_metadata(ctx, d);
    texture_copy_sources(ctx, d);
    // A copy of a sized, empty image can receive its pixels later through either alias.
    for (const char* cls : {"DataTexture", "DataArrayTexture"}) {
        const bool layered = std::string_view(cls) == "DataArrayTexture";
        const unsigned depth = layered ? 3 : 1;
        tn_value_t args[]{tn_value_t{}, num(2), num(2), num(depth)};
        args[0].kind = layered ? TN_VALUE_UNDEFINED : TN_VALUE_NULL;
        tn_handle_t src{}, dst{};
        CHECK(tn_construct(ctx, cls, args, layered ? 4 : 3, &src, &d.value) == TN_OK);
        CHECK(tn_construct(ctx, cls, nullptr, 0, &dst, &d.value) == TN_OK);
        if (!src.type || !dst.type) continue;
        const auto from = ref(src);
        tn_value_t result{};
        CHECK(tn_invoke(dst, "copy", &from, 1, &result, &d.value) == TN_OK && same(result.handle, dst));
        const auto* shared = engineObject<tn::engine::Texture>(src);
        CHECK(shared->width() == 2 && shared->height() == 2 && shared->depth() == depth);
        CHECK(shared->data().empty() && shared->dataReady());
        uint8_t data[48]{7};
        const auto pixels = bytes("Uint8Array", data, 16 * depth);
        CHECK(tn_set(dst, "image.data", &pixels, &d.value) == TN_OK);
        CHECK(shared->data().size() == 16 * depth && shared->data().front() == 7);
        CHECK(shared->depth() == depth && shared->imageSource->version == 1);
        for (double bad : {-1.0, 1.5, 4294967296.0}) {
            args[layered ? 3 : 1] = num(bad);
            tn_handle_t refused{};
            CHECK(tn_construct(ctx, cls, args, layered ? 4 : 3, &refused, &d.value) != TN_OK);
        }
        args[1] = args[2] = args[3] = num(4294967295.0);
        tn_handle_t refused{};
        CHECK(tn_construct(ctx, cls, args, layered ? 4 : 3, &refused, &d.value) != TN_OK);
    }
    for (int depth : {1, 3}) {
        const tn_value_t dimensions[]{stringValue("width"), num(2), stringValue("height"), num(1),
                                      stringValue("depth"), num(depth)};
        tn_value_t image{};
        image.kind = TN_VALUE_RECORD;
        image.count = 3;
        image.values = dimensions;
        tn_handle_t texture{};
        CHECK(tn_construct(ctx, "Texture", &image, 1, &texture, &d.value) == TN_OK);
        tn_value_t field{};
        CHECK(tn_get(texture, "isArrayTexture", &field, &d.value) == TN_OK);
        CHECK(field.kind == TN_VALUE_BOOL && bool(field.boolean) == (depth > 1));
        const auto* data = engineObject<tn::engine::Texture>(texture);
        CHECK(data && data->width() == 2 && data->height() == 1 && data->depth() == unsigned(depth) && !data->array);
    }
    texture_unpack_alignment(ctx, d);
    const auto texels = [&](const tn_value_t& data, double type) {
        const tn_value_t args[5] = {data, num(1), num(1), num(1023), num(type)};
        tn_handle_t texture{};
        if (tn_construct(ctx, "DataTexture", args, 5, &texture, &d.value) != TN_OK) return std::vector<uint8_t>{};
        return engineObject<tn::engine::DataTexture>(texture)->data();
    };
    const auto same = [](const std::vector<uint8_t>& data, const void* expected, size_t size) {
        return data.size() == size && std::memcmp(data.data(), expected, size) == 0;
    };
    const uint32_t floats[4] = {0x7f800001u, 0x80000000u, 0x3f000000u, 0x3f800000u};  // sNaN, -0, 0.5, 1
    CHECK(same(texels(bytes("Float32Array", floats, 4), 1015), floats, sizeof(floats)));
    const uint16_t halves[4] = {0x3c00, 0x8000, 0x7e01, 0xffff};
    CHECK(same(texels(bytes("Uint16Array", halves, 4), 1016), halves, sizeof(halves)));
    const uint8_t rgba[4] = {0, 1, 128, 255};
    CHECK(same(texels(bytes("Uint8Array", rgba, 4), 1009), rgba, sizeof(rgba)));
    const int16_t wide[4] = {-5, 300, 7, 255};  // no byte layout: clamped value by value
    const uint8_t clamped[4] = {0, 255, 7, 255};
    CHECK(same(texels(bytes("Int16Array", wide, 4), 1009), clamped, sizeof(clamped)));
    const float notHalf[4] = {0.5f, 0, 0, 1};
    CHECK(texels(bytes("Float32Array", notHalf, 4), 1016).empty());
    // RedFormat (1028) samples as (r, 0, 0, 1): the engine stores it widened to RGBA (Strata's prop ground heights).
    {
        const uint16_t red[2] = {0x3800, 0x3c00};  // 0.5, 1.0 as binary16
        const tn_value_t redArgs[5] = {bytes("Uint16Array", red, 2), num(2), num(1), num(1028), num(1016)};
        tn_handle_t redTexture{};
        CHECK(tn_construct(ctx, "DataTexture", redArgs, 5, &redTexture, &d.value) == TN_OK);
        if (redTexture.index != 0 || redTexture.generation != 0) {
            const auto* widened = engineObject<tn::engine::DataTexture>(redTexture);
            const uint16_t expected[8] = {0x3800, 0, 0, 0x3c00, 0x3c00, 0, 0, 0x3c00};
            CHECK(widened->format == 1023 && same(widened->data(), expected, sizeof(expected)));
            const uint16_t next[2] = {0x3c00, 0x3800};
            const tn_value_t redImage = bytes("Uint16Array", next, 2);
            CHECK(tn_set(redTexture, "image.data", &redImage, &d.value) == TN_OK);
            const uint16_t updated[8] = {0x3c00, 0, 0, 0x3c00, 0x3800, 0, 0, 0x3c00};
            CHECK(same(widened->data(), updated, sizeof(updated)));
        }
        // One and two channels keep their bits as well: no 64-bit number for each of the millions of values of a field.
        const tn_value_t pairArgs[5] = {bytes("Float32Array", floats, 4), num(2), num(1), num(1030), num(1015)};
        tn_handle_t pair{};
        CHECK(tn_construct(ctx, "DataTexture", pairArgs, 5, &pair, &d.value) == TN_OK);
        const auto* two = engineObject<tn::engine::DataTexture>(pair);
        const uint32_t filled[8] = {floats[0], floats[1], 0, 0x3f800000u, floats[2], floats[3], 0, 0x3f800000u};
        CHECK(two->format == 1023 && same(two->data(), filled, sizeof(filled)));
        const uint32_t turned[4] = {floats[2], floats[0], floats[3], floats[1]};
        const tn_value_t pairImage = bytes("Float32Array", turned, 4);
        CHECK(tn_set(pair, "image.data", &pairImage, &d.value) == TN_OK);
        const uint32_t refilled[8] = {turned[0], turned[1], 0, 0x3f800000u, turned[2], turned[3], 0, 0x3f800000u};
        CHECK(same(two->data(), refilled, sizeof(refilled)));
        const uint8_t foam[4] = {9, 200, 255, 0};
        const tn_value_t foamArgs[5] = {bytes("Uint8Array", foam, 4), num(2), num(1), num(1030), num(1009)};
        CHECK(tn_construct(ctx, "DataTexture", foamArgs, 5, &pair, &d.value) == TN_OK);
        const uint8_t wideFoam[8] = {9, 200, 0, 255, 255, 0, 0, 255};
        CHECK(same(engineObject<tn::engine::DataTexture>(pair)->data(), wideFoam, sizeof(wideFoam)));
    }

    // `image.data = array` keeps the bytes the same way, and the new texels wait for needsUpdate.
    const float zeros[4] = {};
    const tn_value_t args[5] = {bytes("Float32Array", zeros, 4), num(1), num(1), num(1023), num(1015)};
    tn_handle_t texture{};
    CHECK(tn_construct(ctx, "DataTexture", args, 5, &texture, &d.value) == TN_OK);
    auto* data = engineObject<tn::engine::DataTexture>(texture);
    const uint32_t version = data->version();
    const tn_value_t image = bytes("Float32Array", floats, 4);
    CHECK(tn_set(texture, "image.data", &image, &d.value) == TN_OK);
    CHECK(same(data->data(), floats, sizeof(floats)));
    CHECK(data->version() == version);
    const tn_value_t short_ = bytes("Float32Array", floats, 3);
    CHECK(tn_set(texture, "image.data", &short_, &d.value) != TN_OK);
    const tn_value_t deferred = bytes("Float32Array", nullptr, 4);
    CHECK(tn_set(texture, "image.data", &deferred, &d.value) != TN_OK);
    const tn_value_t cubeArgs[4] = {bytes("Float32Array", zeros, 4), num(1), num(1), num(1)};
    tn_handle_t cube{};
    CHECK(tn_construct(ctx, "Data3DTexture", cubeArgs, 4, &cube, &d.value) == TN_OK);
    const auto halfType = num(1016);
    CHECK(tn_set(cube, "type", &halfType, &d.value) == TN_OK);
    const auto halfData = bytes("Uint16Array", halves, 4);
    CHECK(tn_set(cube, "image.data", &halfData, &d.value) == TN_OK);
    const auto* cubeData = engineObject<tn::engine::DataTexture>(cube);
    CHECK(cubeData && cubeData->type == 1016 && same(cubeData->data(), halves, sizeof(halves)));

    // Disposal releases every MRT pass but reports only the public target event.
    {
        const auto mrt = tn::engine::RenderTarget::make(2, 3, 1009, 2);
        int targetEvents = 0, extraEvents = 0, textureEvents = 0;
        const auto count = [](const tn::engine::Event&, void* data) { ++*static_cast<int*>(data); };
        mrt->addEventListener("dispose", count, &targetEvents);
        CHECK(mrt->more.size() == 1);
        if (mrt->more.size() == 1) {
            const auto second = mrt->more.front();
            second->addEventListener("dispose", count, &extraEvents);
            for (const auto& image : tn::engine::RenderTarget::texturesOf(*mrt))
                image->addEventListener("dispose", count, &textureEvents);
            for (int n = 1; n <= 2; ++n) {
                mrt->gpu = std::make_shared<int>(1);
                second->gpu = std::make_shared<int>(2);
                mrt->dispose();
                CHECK(!mrt->gpu && !second->gpu);
                CHECK(targetEvents == n && extraEvents == 0 && textureEvents == 0);
            }
            second->texture->dispose();
            CHECK(textureEvents == 1);
        }
    }

    // A 2D pass writes the volume by slice. A resize retires its GPU image, preserving public versions.
    {
        tn_handle_t destination{}, pass{};
        const tn_value_t volumeArgs[] = {{}, num(2), num(3), num(4)};
        CHECK(tn_construct(ctx, "Data3DTexture", volumeArgs, 4, &destination, &d.value) == TN_OK);
        const tn_value_t key{TN_VALUE_STRING, 0, 0, {}, 0, "__tnLayerTexture", 16, {}};
        const tn_value_t countKey{TN_VALUE_STRING, 0, 0, {}, 0, "count", 5, {}};
        const tn_value_t passArgs[] = {num(2), num(3), key, ref(destination), countKey, num(2)};
        CHECK(tn_construct(ctx, "RenderTarget", passArgs, 6, &pass, &d.value) == TN_OK);
        auto* layer = pass.type ? engineObject<tn::engine::RenderTarget>(pass) : nullptr;
        const auto* output = destination.type ? engineObject<tn::engine::DataTexture>(destination) : nullptr;
        CHECK(layer && output && layer->layerTexture.get() == output);
        if (layer && output) {
            tn_handle_t other{}, clone{};
            CHECK(tn_construct(ctx, "Data3DTexture", volumeArgs, 4, &other, &d.value) == TN_OK);
            const tn_value_t otherArgs[] = {num(2), num(3), key, ref(other)};
            CHECK(tn_construct(ctx, "RenderTarget", otherArgs, 4, &clone, &d.value) == TN_OK);
            tn_value_t observed{};
            CHECK(tn_get(pass, "__tnLayerTextures", &observed, &d.value) == TN_OK &&
                  observed.kind == TN_VALUE_ARRAY && observed.count == 2 && ::same(observed.values[0].handle, destination));
            CHECK(::same(tn::abi::soleHolder(destination, {}), pass));
            if (observed.kind == TN_VALUE_ARRAY && observed.count == 2) {
                const auto extra = observed.values[1].handle;
                CHECK(extra.type == destination.type && !::same(extra, destination));
                CHECK(::same(tn::abi::soleHolder(extra, {}), pass));
                CHECK(!tn::abi::holdsAlone(clone, extra));
            }
            const auto disabled = boolean(false), four = num(4), src = ref(pass);
            CHECK(tn_get(pass, "__tnLayer_depthBuffer", &observed, &d.value) == TN_OK && observed.boolean);
            CHECK(tn_set(pass, "__tnLayer_depthBuffer", &disabled, &d.value) == TN_OK);
            CHECK(tn_set(pass, "__tnLayer_samples", &four, &d.value) == TN_OK);
            CHECK(tn_invoke(clone, "__tnCopyLayer", &src, 1, &observed, &d.value) == TN_OK);
            CHECK(tn_get(clone, "__tnLayer_depthBuffer", &observed, &d.value) == TN_OK && !observed.boolean);
            CHECK(tn_get(clone, "__tnLayer_samples", &observed, &d.value) == TN_OK && observed.number == 4);
            CHECK(tn_get(clone, "__tnLayerTextures", &observed, &d.value) == TN_OK &&
                  observed.kind == TN_VALUE_ARRAY && observed.count == 2 && ::same(observed.values[0].handle, other));
            CHECK(::same(tn::abi::soleHolder(other, {}), clone));
            if (observed.kind == TN_VALUE_ARRAY && observed.count == 2) {
                const auto extra = observed.values[1].handle;
                CHECK(extra.type == other.type && !::same(extra, other));
                CHECK(::same(tn::abi::soleHolder(extra, {}), clone));
                CHECK(!tn::abi::holdsAlone(pass, extra));
            }
            const auto* copied = engineObject<tn::engine::DataTexture>(other);
            CHECK(copied && copied->imageSource != output->imageSource && copied->ident.value() != output->ident.value());
            CHECK(copied && copied->imageSource->version == 0 && copied->uploadVersion() == 1);
            CHECK(output->imageSource->version == 1 && output->uploadVersion() == 0);
            CHECK(tn_invoke(pass, "__tnCopyLayer", &src, 1, &observed, &d.value) == TN_ERROR_UNSUPPORTED);
            const auto initial = output->ident.value();
            const auto version = output->uploadVersion(), shared = output->imageSource->version;
            layer->gpu = std::make_shared<int>(42);
            tn_value_t result{};
            const tn_value_t invalid[] = {num(5), num(3), num(-1)};
            CHECK(tn_invoke(pass, "setSize", invalid, 3, &result, &d.value) == TN_ERROR_UNSUPPORTED);
            CHECK(layer->gpu && output->width() == 2 && output->ident.value() == initial);
            const tn_value_t resize[] = {num(5), num(3), num(2)};
            CHECK(tn_invoke(pass, "setSize", resize, 3, &result, &d.value) == TN_OK && result.boolean);
            const auto next = output->ident.value();
            CHECK(!layer->gpu && next != initial && layer->width == 5 && output->width() == 5 && output->depth() == 2);
            CHECK(layer->more.size() == 1 && layer->more[0]->layerTexture &&
                  layer->more[0]->layerTexture->volume && layer->more[0]->layerTexture->width() == 5 &&
                  layer->more[0]->layerTexture->depth() == 2);
            CHECK(tn_invoke(pass, "setSize", resize, 3, &result, &d.value) == TN_OK && !result.boolean);
            CHECK(output->ident.value() == next && output->uploadVersion() == version && output->imageSource->version == shared);
        }
    }

    // DataArrayTexture(data, width, height, depth): the typed array's bytes, `depth` layers, an array flag.
    const uint8_t layerBytes[2 * 2 * 3 * 4] = {1, 2, 3, 4};
    const tn_value_t layerArgs[4] = {bytes("Uint8Array", layerBytes, sizeof(layerBytes)), num(2), num(2), num(3)};
    tn_handle_t layers{};
    CHECK(tn_construct(ctx, "DataArrayTexture", layerArgs, 4, &layers, &d.value) == TN_OK);
    const auto* layerData = engineObject<tn::engine::DataTexture>(layers);
    CHECK(layerData && layerData->array && !layerData->volume && layerData->depth() == 3 && layerData->hasImage());
    CHECK(layerData && same(layerData->data(), layerBytes, sizeof(layerBytes)));
    {
        tn_value_t field{};
        CHECK(tn_get(layers, "isArrayTexture", &field, &d.value) == TN_OK && field.kind == TN_VALUE_BOOL && !field.boolean);
        CHECK(tn_get(layers, "isDataArrayTexture", &field, &d.value) == TN_OK && field.kind == TN_VALUE_BOOL && field.boolean);
        CHECK(tn_get(layers, "layerUpdates", &field, &d.value) == TN_OK && field.kind == TN_VALUE_NUMBERS && !field.count);
        CHECK(tn_get(layers, "version", &field, &d.value) == TN_OK);
        const double initial = field.number;
        const double nan = std::numeric_limits<double>::quiet_NaN();
        for (const double index : {2., 2., -1., 1.5, -0., 0., nan, nan}) {
            const auto arg = num(index);
            CHECK(tn_invoke(layers, "addLayerUpdate", &arg, 1, &field, &d.value) == TN_OK && field.kind == TN_VALUE_UNDEFINED);
        }
        const auto pending = numbersOf(layers, "layerUpdates", d);
        CHECK(pending.size() == 5 && pending[0] == 2 && pending[1] == -1 && pending[2] == 1.5 &&
              pending[3] == 0 && !std::signbit(pending[3]) && std::isnan(pending[4]));
        CHECK(tn_get(layers, "version", &field, &d.value) == TN_OK && field.number == initial);
        CHECK(tn_invoke(layers, "clone", nullptr, 0, &field, &d.value) == TN_OK && field.kind == TN_VALUE_HANDLE);
        const auto cloned = field.handle;
        CHECK(tn_get(cloned, "layerUpdates", &field, &d.value) == TN_OK && field.kind == TN_VALUE_NUMBERS && !field.count);
        CHECK(numbersOf(layers, "layerUpdates", d).size() == 5);
        const double replacement[]{4, 1, 4};
        const auto values = numberList(replacement, 3);
        CHECK(tn_set(layers, "layerUpdates", &values, &d.value) == TN_OK);
        CHECK(numbersOf(layers, "layerUpdates", d) == (std::vector<double>{4, 1}));
        for (int i = 0; i < 2; ++i) {
            CHECK(tn_invoke(layers, "clearLayerUpdates", nullptr, 0, &field, &d.value) == TN_OK && field.kind == TN_VALUE_UNDEFINED);
            CHECK(tn_get(layers, "layerUpdates", &field, &d.value) == TN_OK && field.kind == TN_VALUE_NUMBERS && !field.count);
        }
        CHECK(tn_get(layers, "version", &field, &d.value) == TN_OK && field.number == initial);
    }
    const auto mirrored = num(1002);
    CHECK(tn_set(layers, "wrapR", &mirrored, &d.value) == TN_OK);
    if (layerData) {
        const auto copy = layerData->clone();
        CHECK(copy->array && copy->wrapR == 1002 && copy->imageSource == layerData->imageSource);
        CHECK(copy->ident.value() != layerData->ident.value());
    }

    tn::engine::Texture depth;
    depth.depthTexture = true;
    depth.width() = 13;
    depth.height() = 7;
    depth.type = 1015;
    depth.format = 1026;
    depth.dataReady() = false;
    depth.offset.x = 0.25;
    depth.matrix.elements[6] = 0.125;
    depth.needsUpdate();
    depth.needsUpdate();
    const auto depthCopy = depth.clone();
    CHECK(depthCopy->depthTexture && depthCopy->width() == 13 && depthCopy->height() == 7);
    CHECK(depthCopy->format == 1026 && depthCopy->type == 1015);
    CHECK(depthCopy->depthType() == 1015);
    CHECK(depthCopy->offset.x == 0.25 && depthCopy->matrix.elements[6] == 0.125);
    CHECK(depthCopy->imageSource != depth.imageSource && depthCopy->dataReady());
    CHECK(depthCopy->version() == 1 && depthCopy->imageSource->version == 0);
    CHECK(depth.version() == 2 && depth.imageSource->version == 3 && !depth.dataReady());
    depthCopy->width() = 29;
    CHECK(depthCopy->imageSource->width == 29 && depth.width() == 13);
    CHECK(&depthCopy->data() == &depthCopy->imageSource->data);
    CHECK(&depthCopy->mipmaps() == &depthCopy->imageSource->mipmaps);
    CHECK(&depthCopy->external() == &depthCopy->imageSource->external);
    const tn_value_t shortLayers[4] = {bytes("Uint8Array", layerBytes, 2 * 2 * 2 * 4), num(2), num(2), num(3)};
    tn_handle_t refusedLayers{};
    CHECK(tn_construct(ctx, "DataArrayTexture", shortLayers, 4, &refusedLayers, &d.value) != TN_OK);

    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// three's EventDispatcher on a material: material.dispose() tells its listeners, a clone starts with none, and
// MeshPhysicalNodeMaterial is a class the engine constructs.
void material_events() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    for (const char* cls : {"MeshStandardMaterial", "MeshPhysicalNodeMaterial"}) {
        tn_handle_t material{};
        CHECK(tn_construct(ctx, cls, nullptr, 0, &material, &d.value) == TN_OK);
        Calls disposed;
        CHECK(tn_set_callback(material, "dispose", recordCall, &disposed, releaseCall, &d.value) == TN_OK);
        tn_value_t result{};
        CHECK(tn_invoke(material, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(disposed.invoked == 1);
        tn_value_t copy{};
        CHECK(tn_invoke(material, "clone", nullptr, 0, &copy, &d.value) == TN_OK && copy.kind == TN_VALUE_HANDLE);
        CHECK(tn_invoke(copy.handle, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(disposed.invoked == 1);
        CHECK(tn_set_callback(material, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
        CHECK(tn_invoke(material, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
        CHECK(disposed.invoked == 1);
    }
    // three's RenderTarget.dispose (r188): one event, on the target. Its textures and further attachments send none, and
    // what samples one looks at it again.
    const auto target = tn::engine::RenderTarget::make(2, 3, 1009, 2);
    const auto count = [](const tn::engine::Event&, void* data) { ++*static_cast<int*>(data); };
    int targetEvents = 0, otherEvents = 0;
    target->addEventListener("dispose", count, &targetEvents);
    CHECK(target->more.size() == 1);
    for (const auto& attachment : target->more) attachment->addEventListener("dispose", count, &otherEvents);
    const auto textures = tn::engine::RenderTarget::texturesOf(*target);
    CHECK(textures.size() == 2);
    std::vector<uint32_t> versions, uploads;
    for (const auto& texture : textures) {
        uploads.push_back(texture->uploadVersion());
        texture->addEventListener("dispose", count, &otherEvents);
        versions.push_back(texture->version());
    }
    target->gpu = std::make_shared<int>(1);
    for (const auto& attachment : target->more) attachment->gpu = std::make_shared<int>(2);
    target->dispose();
    CHECK(targetEvents == 1 && otherEvents == 0);
    CHECK(!target->gpu);
    for (const auto& attachment : target->more) CHECK(!attachment->gpu);
    for (size_t i = 0; i < textures.size(); ++i) CHECK(textures[i]->version() != versions[i]);
    for (size_t i = 0; i < textures.size(); ++i) CHECK(textures[i]->uploadVersion() == uploads[i]);
    textures[0]->dispose();
    CHECK(targetEvents == 1 && otherEvents == 1);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// The Wasm view reports the store's write count (out[3]): a write through the view, which the JS
// mirror made itself, leaves it; an engine write moves it.
void attribute_view_writes() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t attribute{};
    const float positions[3] = {1, 2, 3};
    const tn_value_t f32[2] = {bytes("Float32Array", positions, 3), num(3)};
    CHECK(tn_construct(ctx, "BufferAttribute", f32, 2, &attribute, &d.value) == TN_OK);
    uint64_t out[4] = {};
    uintptr_t lease = tnw_attribute_view(&attribute, out);
    CHECK(lease != 0 && out[1] == 3);
    const uint64_t seen = out[3];
    reinterpret_cast<float*>(static_cast<uintptr_t>(out[0]))[1] = 9;
    tnw_attribute_view_release(lease);
    lease = tnw_attribute_view(&attribute, out);
    CHECK(out[3] == seen);
    tnw_attribute_view_release(lease);
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{1, 9, 3}));
    tn_value_t result{};
    const tn_value_t set[2] = {num(0), num(5)};
    CHECK(tn_invoke(attribute, "setX", set, 2, &result, &d.value) == TN_OK);
    lease = tnw_attribute_view(&attribute, out);
    CHECK(out[3] != seen);
    tnw_attribute_view_release(lease);

    const uint8_t pixels[] = {1, 2, 3};
    for (const bool clamped : {false, true}) {
        const tn_value_t args[2] = {bytes(clamped ? "Uint8ClampedArray" : "Uint8Array", pixels, 3), num(3)};
        CHECK(tn_construct(ctx, "BufferAttribute", args, 2, &attribute, &d.value) == TN_OK);
        lease = tnw_attribute_view(&attribute, out);
        CHECK(lease != 0 && out[1] == 3 && out[2] == (clamped ? 8u : 3u));
        tnw_attribute_view_release(lease);
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

std::vector<uintptr_t> pulled;
std::vector<uintptr_t> forgotten;

// The Wasm back end defers writing its copy of an attribute's array: the store calls the pull
// trampoline with the key, data, count and Scalar before the engine next reads it, and the forget
// trampoline when it dies still deferred.
void attribute_defer() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t attribute{};
    const float positions[3] = {1, 2, 3};
    const tn_value_t f32[2] = {bytes("Float32Array", positions, 3), num(3)};
    CHECK(tn_construct(ctx, "BufferAttribute", f32, 2, &attribute, &d.value) == TN_OK);
    uint32_t (*pull)(uintptr_t, uintptr_t, uint32_t, uint32_t) = [](uintptr_t key, uintptr_t data, uint32_t count,
                                                                      uint32_t scalar) -> uint32_t {
        CHECK(count == 3 && scalar == 0);
        reinterpret_cast<float*>(data)[2] = 9;
        pulled.push_back(key);
        return count;
    };
    void (*forget)(uintptr_t) = [](uintptr_t key) { forgotten.push_back(key); };
    const uintptr_t key =
        tnw_attribute_defer(&attribute, reinterpret_cast<uintptr_t>(pull), reinterpret_cast<uintptr_t>(forget));
    CHECK(key != 0 && pulled.empty());
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{1, 2, 9}));
    CHECK(pulled == std::vector<uintptr_t>{key});
    CHECK(numbersOf(attribute, "array", d) == (std::vector<double>{1, 2, 9}));
    CHECK(pulled.size() == 1);
    CHECK(tnw_attribute_defer(&attribute, reinterpret_cast<uintptr_t>(pull), reinterpret_cast<uintptr_t>(forget)) ==
          key);
    CHECK(tn_object_release(attribute, &d.value) == TN_OK);
    CHECK(forgotten == std::vector<uintptr_t>{key} && pulled.size() == 1);
    tn_handle_t scene{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tnw_attribute_defer(&scene, reinterpret_cast<uintptr_t>(pull), reinterpret_cast<uintptr_t>(forget)) == 0);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// Midway cockpit: a game keys a batch, a cache or a dedupe map by `material.uuid`. An unbound uuid read
// as undefined, so every material shared one key and a cockpit merged into its first material.
void material_uuid() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    const auto uuidOf = [&](tn_handle_t handle) {
        tn_value_t out{};
        CHECK(tn_get(handle, "uuid", &out, &d.value) == TN_OK && out.kind == TN_VALUE_STRING);
        return text(out);
    };
    const auto v4 = [](const std::string& u) {
        return u.size() == 36 && u[8] == '-' && u[13] == '-' && u[14] == '4' && u[18] == '-' &&
               std::strchr("89ab", u[19]) != nullptr && u[23] == '-';
    };
    tn_handle_t a{}, b{}, standard{}, geometry{}, other{};
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &a, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &b, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshStandardMaterial", nullptr, 0, &standard, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &other, &d.value) == TN_OK);
    const std::string ua = uuidOf(a);
    CHECK(v4(ua) && uuidOf(a) == ua);  // three's format, stable across reads
    CHECK(uuidOf(b) != ua && uuidOf(standard) != ua && uuidOf(standard) != uuidOf(b));
    CHECK(v4(uuidOf(geometry)) && uuidOf(geometry) != uuidOf(other));
    tn_value_t out{};
    CHECK(tn_invoke(a, "clone", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    CHECK(uuidOf(out.handle) != ua);  // a clone is another material
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void material_alpha_hash() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshStandardMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    tn_value_t value{};
    CHECK(tn_get(material, "alphaHash", &value, &d.value) == TN_OK);
    CHECK(value.kind == TN_VALUE_BOOL && !value.boolean);
    const tn_value_t enabled = boolean(true);
    CHECK(tn_set(material, "alphaHash", &enabled, &d.value) == TN_OK);
    CHECK(tn_get(material, "alphaHash", &value, &d.value) == TN_OK);
    CHECK(value.kind == TN_VALUE_BOOL && value.boolean);
    CHECK(tn_invoke(material, "clone", nullptr, 0, &value, &d.value) == TN_OK);
    CHECK(value.kind == TN_VALUE_HANDLE);
    CHECK(tn_get(value.handle, "alphaHash", &value, &d.value) == TN_OK);
    CHECK(value.kind == TN_VALUE_BOOL && value.boolean);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// three's `geometry.setIndex(null)` removes the index (core's mergeParts deindexes this way); the web
// platformer failed to start on it with TN_NATIVE_UNSUPPORTED.
void geometry_index_null() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t geometry{};
    CHECK(tn_construct(ctx, "BufferGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    const double indices[] = {0, 1, 2};
    tn_value_t list{};
    list.kind = TN_VALUE_NUMBERS;
    list.numbers = indices;
    list.count = 3;
    tn_value_t out{};
    CHECK(tn_invoke(geometry, "setIndex", &list, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(geometry, "getIndex", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    // Dropping the wrapper must not lose the constructor chosen by setIndex.
    auto checkRewrapped = [&](int bits) {
        CHECK(tn_object_release(out.handle, &d.value) == TN_OK);
        CHECK(tn_get(geometry, "index", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        CHECK(tn_get(out.handle, "__indexClassBits", &out, &d.value) == TN_OK &&
              out.kind == TN_VALUE_NUMBER && out.number == bits);
    };
    checkRewrapped(16);
    const double wide[] = {0, 1, 65535};
    list.numbers = wide;
    CHECK(tn_invoke(geometry, "setIndex", &list, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(geometry, "getIndex", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    checkRewrapped(32);
    const uint16_t raw[] = {0, 1, 2};
    const tn_value_t args[] = {bytes("Uint16Array", raw, 3), num(1)};
    tn_handle_t base{};
    CHECK(tn_construct(ctx, "BufferAttribute", args, 2, &base, &d.value) == TN_OK);
    const auto supplied = ref(base);
    CHECK(tn_invoke(geometry, "setIndex", &supplied, 1, &out, &d.value) == TN_OK);
    out = supplied;
    checkRewrapped(0);
    const tn_value_t none{};  // TN_VALUE_NULL
    CHECK(none.kind == TN_VALUE_NULL);
    CHECK(tn_invoke(geometry, "setIndex", &none, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(geometry, "getIndex", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// three's localToWorld(v) and worldToLocal(v) answer the vector they converted, so a call chains
// (`mesh.worldToLocal(point).multiplyScalar(2)`); the binding answered the object, which broke the
// racing template on the web native engine.
void world_space_conversions() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t group{}, point{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Vector3", nullptr, 0, &point, &d.value) == TN_OK);
    const tn_value_t pointArg = ref(point);
    for (const char* method : {"localToWorld", "worldToLocal"}) {
        tn_value_t out{};
        CHECK(tn_invoke(group, method, &pointArg, 1, &out, &d.value) == TN_OK);
        CHECK(out.kind == TN_VALUE_HANDLE && same(out.handle, point));
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-898 J4: core's posedBounds in one call. `__tnSphereBounds(objects, radii)` brings the root's world
// matrices current (updateWorldMatrix(true, true)) and answers the box over a sphere at each object's world
// origin; a radius count that does not match the objects is refused.
void sphere_bounds() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t root{}, foot{}, head{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &root, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &foot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &head, &d.value) == TN_OK);
    tn_value_t out{};
    const tn_value_t footArg = ref(foot), headArg = ref(head);
    CHECK(tn_invoke(root, "add", &footArg, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(foot, "add", &headArg, 1, &out, &d.value) == TN_OK);
    // Moved after the last walk: the call must compose these itself, as the JavaScript path's walk does.
    const tn_value_t rootY = num(2), footX = num(1), headY = num(1.5);
    CHECK(tn_set(root, "position.y", &rootY, &d.value) == TN_OK);
    CHECK(tn_set(foot, "position.x", &footX, &d.value) == TN_OK);
    CHECK(tn_set(head, "position.y", &headY, &d.value) == TN_OK);
    const tn_value_t objects[] = {ref(foot), ref(head)};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 2;
    list.values = objects;
    const double radiiValues[] = {0.25, 0.5};
    tn_value_t radii{};
    radii.kind = TN_VALUE_NUMBERS;
    radii.count = 2;
    radii.numbers = radiiValues;
    const tn_value_t args[] = {list, radii};
    tn_value_t box{};
    CHECK(tn_invoke(root, "__tnSphereBounds", nullptr, 0, &box, &d.value) != TN_OK); // nothing attached yet
    CHECK(tn_invoke(root, "__tnSphereBoundsAttach", args, 2, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(root, "__tnSphereBounds", nullptr, 0, &box, &d.value) == TN_OK);
    CHECK(box.kind == TN_VALUE_NUMBERS && box.count == 6);
    // foot at (1, 2, 0) r 0.25; head at (1, 3.5, 0) r 0.5.
    const double expected[] = {0.5, 1.75, -0.5, 1.5, 4.0, 0.5};
    for (int i = 0; i < 6; ++i) CHECK(std::abs(box.numbers[i] - expected[i]) < 1e-12);
    const tn_value_t short_args[] = {list, num(1)};
    CHECK(tn_invoke(root, "__tnSphereBoundsAttach", short_args, 2, &out, &d.value) != TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-1048 phase 4: core's SightField. A 4 x 4 plane of 10 m cells holds one hill; the answers are 0 blocked, 1 clear,
// 2 when the line needs a height from the caller.
void sight_field() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t carrier{}, attribute{};
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &carrier, &d.value) == TN_OK);
    std::vector<float> plane;
    for (int row = 0; row <= 4; ++row)
        for (int col = 0; col <= 4; ++col) {
            plane.push_back(float(col * 10 - 20));
            plane.push_back(row == 2 && col == 2 ? 5.f : 0.f);
            plane.push_back(float(row * 10 - 20));
        }
    const tn_value_t attr[] = {bytes("Float32Array", plane.data(), plane.size()), num(3)};
    CHECK(tn_construct(ctx, "BufferAttribute", attr, 2, &attribute, &d.value) == TN_OK);
    tn_value_t out{};
    const auto list = [](const std::vector<double>& numbers) {
        tn_value_t v{};
        v.kind = TN_VALUE_NUMBERS;
        v.numbers = numbers.data();
        v.count = numbers.size();
        return v;
    };
    const auto clear = [&](double ax, double ay, double az, double bx, double by, double bz) {
        const tn_value_t args[] = {num(ax), num(ay), num(az), num(bx), num(by), num(bz),
                                   num(std::ceil(std::hypot(bx - ax, bz - az) * 4))};
        CHECK(tn_invoke(carrier, "__tnSightClear", args, 7, &out, &d.value) == TN_OK);
        return out.kind == TN_VALUE_NUMBER ? out.number : -1;
    };
    // An empty field sees everything.
    CHECK(clear(-15, 1, 0, 15, 1, 0) == 1);

    const std::vector<double> grounds{4, 4, -20, 20, -20, 20}, special{12, 20, 12, 20};
    const tn_value_t positions = ref(attribute);
    tn_value_t attributes{};
    attributes.kind = TN_VALUE_ARRAY;
    attributes.count = 1;
    attributes.values = &positions;
    const tn_value_t ground[] = {attributes, list(grounds), list(special), num(-100)};
    CHECK(tn_invoke(carrier, "__tnSightGround", ground, 4, &out, &d.value) == TN_OK);
    CHECK(clear(-15, 1, 0, 15, 1, 0) == 0);   // the hill
    CHECK(clear(-15, 6, 0, 15, 6, 0) == 1);   // over it
    CHECK(clear(-15, 1, 15, 5, 1, 15) == 1);  // beside it
    CHECK(clear(-15, 1, 15, 15, 1, 15) == 2);  // through the special area
    CHECK(clear(-15, 1, 15, 30, 1, 15) == 2);  // outside every ground

    // A wall at x 5, z -15 in group 1, and a turned one far away in another row of cells.
    const std::vector<double> boxes{5, -15, 0.5, 2, 0, 1, 2, 1, -15, 12, 3, 0.2, std::sin(0.7), std::cos(0.7), INFINITY, 0};
    const tn_value_t rows = list(boxes);
    CHECK(tn_invoke(carrier, "__tnSightBoxes", &rows, 1, &out, &d.value) == TN_OK);
    CHECK(clear(-5, 1, -15, 15, 1, -15) == 0);
    CHECK(clear(-5, 3, -15, 15, 3, -15) == 1);
    CHECK(clear(-15, 50, 5, -15, 50, 18) == 0);
    const std::vector<double> hidden{1, 0};
    const tn_value_t groups = list(hidden);
    CHECK(tn_invoke(carrier, "__tnSightGroups", &groups, 1, &out, &d.value) == TN_OK);
    CHECK(clear(-5, 1, -15, 15, 1, -15) == 1);

    // The hill goes: the next query reads the new heights.
    auto* edited = engineObject<tn::engine::BufferAttribute>(attribute);
    const float flat = 0;
    CHECK(edited->store->write((2 * 5 + 2) * 3 * 4 + 4, &flat, 4) == tn::engine::BufferError::None);
    CHECK(clear(-15, 1, 0, 15, 1, 0) == 1);

    const std::vector<double> broken{1, 2, 3};
    const tn_value_t cut = list(broken);
    CHECK(tn_invoke(carrier, "__tnSightBoxes", &cut, 1, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-1048 phase 2: core's worldPositions in one call. `__tnWorldPositions` updates each attached
// object with its ancestors, each distinct ancestor once per call and parents before children,
// joins deferred bone transforms, and answers packed x,y,z in attach order.
void world_positions() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t carrier{}, grandparent{}, left{}, right{}, loose{}, bone{}, expired{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &carrier, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &grandparent, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &left, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &right, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &loose, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &bone, &d.value) == TN_OK);
    tn_value_t out{};
    const auto addChild = [&](tn_handle_t parent, tn_handle_t child) {
        const tn_value_t arg = ref(child);
        CHECK(tn_invoke(parent, "add", &arg, 1, &out, &d.value) == TN_OK);
    };
    addChild(grandparent, left);
    addChild(grandparent, right);
    addChild(left, bone);
    auto* grandparentPtr = engineObject<Object3D>(grandparent);
    auto* leftPtr = engineObject<Object3D>(left);
    auto* rightPtr = engineObject<Object3D>(right);
    auto* loosePtr = engineObject<Object3D>(loose);
    auto* bonePtr = engineObject<Bone>(bone);
    grandparentPtr->position.set(2.0, 1.0, -3.0);
    grandparentPtr->rotation.set(0.0, 0.5, 0.0);
    grandparentPtr->scale.set(1.5, 2.0, 1.0);
    leftPtr->position.set(1.0, 0.0, 0.0);
    rightPtr->position.set(0.0, 1.0, 0.0);
    loosePtr->position.set(-4.0, 2.5, 3.0);
    bonePtr->position.set(0.0, 0.5, 0.0);
    grandparentPtr->updateWorldMatrix(true, true);
    bonePtr->enableTrackedTransform();
    CHECK(bonePtr->enableDeferredTransform());
    const double bonePose[] = {0.0, 0.75, 0.25};
    CHECK(bonePtr->deferTransformValue(0, bonePose));
    // Moved after the last walk: the call must compose these itself, as the JavaScript path's walk does.
    grandparentPtr->position.set(2.0, 4.0, -3.0);
    leftPtr->position.set(1.5, 0.0, 0.0);

    const tn_value_t objects[] = {ref(left), ref(right), ref(loose), ref(bone)};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 4;
    list.values = objects;
    CHECK(tn_invoke(carrier, "__tnWorldPositions", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_invoke(carrier, "__tnWorldPositionsAttach", &list, 1, &out, &d.value) == TN_OK);
    Object3D* const expectedObjects[] = {leftPtr, rightPtr, loosePtr, bonePtr};
    const auto checkPositions = [&]() {
        tn_value_t positions{};
        const uint64_t before = Object3D::matrixEvaluations();
        CHECK(tn_invoke(carrier, "__tnWorldPositions", nullptr, 0, &positions, &d.value) == TN_OK);
        // grandparent, left, right, loose, bone: shared ancestors once, no node visited twice.
        CHECK(Object3D::matrixEvaluations() - before == 5);
        CHECK(positions.kind == TN_VALUE_NUMBERS && positions.count == 12);
        if (positions.kind != TN_VALUE_NUMBERS || positions.count != 12) return;
        for (size_t i = 0; i < 4; ++i) {
            Vector3 expected;
            expectedObjects[i]->getWorldPosition(expected);
            CHECK(std::abs(positions.numbers[i * 3] - expected.x) < 1e-12);
            CHECK(std::abs(positions.numbers[i * 3 + 1] - expected.y) < 1e-12);
            CHECK(std::abs(positions.numbers[i * 3 + 2] - expected.z) < 1e-12);
        }
    };
    checkPositions();
    grandparentPtr->position.x -= 4.0;
    checkPositions();

    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &expired, &d.value) == TN_OK);
    const tn_value_t expiredObjects[] = {ref(loose), ref(expired)};
    tn_value_t expiredList{};
    expiredList.kind = TN_VALUE_ARRAY;
    expiredList.count = 2;
    expiredList.values = expiredObjects;
    CHECK(tn_invoke(carrier, "__tnWorldPositionsAttach", &expiredList, 1, &out, &d.value) == TN_OK);
    CHECK(tn_object_release(expired, &d.value) == TN_OK);
    CHECK(tn_invoke(carrier, "__tnWorldPositions", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("__tnWorldPositions: an attached object is gone; attach again") != std::string::npos);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-898 J1: core's frozen-root check is one call. A root keeps the record `__tnStaticWatch` took;
// `__tnStaticChanged` answers only the roots whose own transform or parent pose moved since.
void static_watch() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t world{}, a{}, b{}, loose{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &world, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &a, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &b, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &loose, &d.value) == TN_OK);
    tn_value_t out{};
    const tn_value_t aArg = ref(a), bArg = ref(b);
    CHECK(tn_invoke(world, "add", &aArg, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(world, "add", &bArg, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(world, "updateMatrixWorld", nullptr, 0, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(a, "__tnStaticWatch", nullptr, 0, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(b, "__tnStaticWatch", nullptr, 0, &out, &d.value) == TN_OK);
    const tn_value_t roots[] = {ref(a), ref(b), ref(loose)};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 3;
    list.values = roots;
    tn_value_t changed{};
    CHECK(tn_invoke(a, "__tnStaticRoots", &list, 1, &out, &d.value) == TN_OK); // the set crosses once
    // Nothing moved: only the root nobody watched is answered.
    CHECK(tn_invoke(a, "__tnStaticChanged", nullptr, 0, &changed, &d.value) == TN_OK);
    CHECK(changed.kind == TN_VALUE_NUMBERS && changed.count == 1 && changed.numbers[0] == 2);
    // A root's own write, unannounced: that root alone.
    const tn_value_t x = num(4);
    CHECK(tn_set(b, "position.x", &x, &d.value) == TN_OK);
    CHECK(tn_invoke(a, "__tnStaticChanged", nullptr, 0, &changed, &d.value) == TN_OK);
    CHECK(changed.count == 2 && changed.numbers[0] == 1 && changed.numbers[1] == 2);
    // The shared parent moved: both its roots, though neither wrote its own transform.
    CHECK(tn_invoke(b, "__tnStaticWatch", nullptr, 0, &out, &d.value) == TN_OK);
    const tn_value_t y = num(3);
    CHECK(tn_set(world, "position.y", &y, &d.value) == TN_OK);
    CHECK(tn_invoke(world, "updateMatrixWorld", nullptr, 0, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(a, "__tnStaticChanged", nullptr, 0, &changed, &d.value) == TN_OK);
    CHECK(changed.count == 3 && changed.numbers[0] == 0 && changed.numbers[1] == 1);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-610: core's per-frame `__tnUpdateMatrixWorld(force, prune)` answers the nodes its own walk visited, so no
// second walk counts the tree. With `prune` a hidden subtree composes only its root, as core's JS pass does
// (9,903 nodes a Midway frame against 779): its world matrices catch up, forced, on the first frame it shows.
// A hidden node with a Bone under it is walked whole, because a visible SkinnedMesh draws with those matrices,
// and a subtree core froze with markStatic is a leaf (its JS pass stops there too).
void matrix_walk_count() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, group{}, mesh{}, rig{}, bone{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Mesh", nullptr, 0, &mesh, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &rig, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &bone, &d.value) == TN_OK);
    tn_value_t out{};
    const tn_value_t groupArg = ref(group), meshArg = ref(mesh), rigArg = ref(rig), boneArg = ref(bone);
    CHECK(tn_invoke(scene, "add", &groupArg, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(group, "add", &meshArg, 1, &out, &d.value) == TN_OK);
    const auto walk = [&](bool prune) {
        const tn_value_t args[] = {boolean(false), boolean(prune)};
        tn_value_t walked{};
        CHECK(tn_invoke(scene, "__tnUpdateMatrixWorld", args, 2, &walked, &d.value) == TN_OK);
        CHECK(walked.kind == TN_VALUE_NUMBER);
        return walked.number;
    };
    CHECK(walk(true) == 3 && walk(true) == 3);
    auto* groupObject = engineObject<tn::engine::Object3D>(group);
    tn_handle_t snapshotHandle{};
    CHECK(tn_construct(ctx, "Matrix4", nullptr, 0, &snapshotHandle, &d.value) == TN_OK);
    const tn_value_t snapshotArg = ref(snapshotHandle);
    auto* snapshot = engineObject<tn::engine::Matrix4>(snapshotHandle);
    const auto initialWorld = groupObject->matrixWorld;
    const std::array<double, 16> exactWorld{-2, .25, .5, 0, .75, 3, 1.25, 0, -.5, .125, 4, 0, 7, -8, 9, 1};
    groupObject->matrixWorld.elements = exactWorld;
    const auto* nativeFlags = groupObject->ownTransformTracking();
    // The Wasm host shares transform columns with core's JS through memory views, so it admits a
    // constructed node to tracked mode at construction (PRD-978); the native host stays eager until tracked.
#if defined(__EMSCRIPTEN__)
    constexpr uint8_t kPrimingTracked = 1, kPrimingEscaped = 0;
#else
    constexpr uint8_t kPrimingTracked = 0, kPrimingEscaped = 1;
#endif
    CHECK(nativeFlags[0] == kPrimingTracked && nativeFlags[2] == kPrimingEscaped);
    CHECK(tn_invoke(group, "__tnCopyMatrixWorld", &snapshotArg, 1, &out, &d.value) == TN_OK);
    CHECK(snapshot->elements == exactWorld && nativeFlags[0] == kPrimingTracked && nativeFlags[2] == kPrimingEscaped);
    groupObject->enableTrackedTransform();
    CHECK(tn_invoke(group, "__tnCopyMatrixWorld", &snapshotArg, 1, &out, &d.value) == TN_OK);
    CHECK(snapshot->elements == exactWorld && nativeFlags[0] == 1 && nativeFlags[2] == 0);
    groupObject->matrixWorld.elements[12] = 99;
    CHECK(snapshot->elements == exactWorld);
    CHECK(tn_invoke(group, "__tnCopyMatrixWorld", nullptr, 0, &out, &d.value) == TN_ERROR_INVALID_ARGUMENT);
    CHECK(tn_invoke(group, "__tnCopyMatrixWorld", &meshArg, 1, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(nativeFlags[2] == 0 && snapshot->elements == exactWorld);
    groupObject->matrixWorld.copy(initialWorld);
    groupObject->enableTrackedTransform();
    auto* tracking = tn::engine::Object3D::transformTrackingAddress(&groupObject->position);
    for (const char* path : {"position.x", "scale.y", "matrixAutoUpdate", "matrixWorldAutoUpdate", "matrixWorldNeedsUpdate"}) {
        const tn_value_t value = std::strcmp(path, "position.x") == 0 ? num(0) :
            std::strcmp(path, "scale.y") == 0 ? num(1) : boolean(true);
        tracking[1] = 0;
        CHECK(tn_set(group, path, &value, &d.value) == TN_OK);
        CHECK(tracking[1] == 1);
        CHECK(tracking[2] == 0);
    }
    tn_value_t addresses{};
    CHECK(tn_get(group, "__addresses", &addresses, &d.value) == TN_OK);
    CHECK(tracking[2] == 1);
    groupObject->enableTrackedTransform();
    CHECK(tracking[2] == 1);
    auto* meshNative = engineObject<tn::engine::Object3D>(mesh);
    meshNative->enableTrackedTransform();
    auto* meshTracking = tn::engine::Object3D::transformTrackingAddress(&meshNative->position);
    tn_value_t position{}, address{};
    CHECK(tn_get(mesh, "position", &position, &d.value) == TN_OK && position.kind == TN_VALUE_HANDLE);
    CHECK(meshTracking[2] == 0);
    CHECK(tn_get(position.handle, "__address", &address, &d.value) == TN_OK);
    CHECK(address.kind == TN_VALUE_NUMBER && address.number == double(reinterpret_cast<uintptr_t>(&meshNative->position)));
    CHECK(meshTracking[2] == 1);
    // A hidden group composes itself and stops: its mesh is not visited, pruned or not asked to prune.
    const tn_value_t hidden = boolean(false), shown = boolean(true);
    CHECK(tn_set(group, "visible", &hidden, &d.value) == TN_OK);
    CHECK(walk(true) == 2);
    CHECK(walk(false) == 3);
    // The group moves while hidden: the mesh's world matrix waits, then catches up the frame the group shows.
    auto* meshObject = engineObject<tn::engine::Object3D>(mesh);
    CHECK(walk(true) == 2);
    engineObject<tn::engine::Object3D>(group)->position.x = 5;
    CHECK(walk(true) == 2);
    CHECK(meshObject->matrixWorld.elements[12] == 0);
    CHECK(tn_set(group, "visible", &shown, &d.value) == TN_OK);
    CHECK(walk(true) == 3);
    CHECK(meshObject->matrixWorld.elements[12] == 5);
    // A hidden rig is walked whole: a skinned mesh elsewhere draws with its bones.
    CHECK(tn_invoke(scene, "add", &rigArg, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(rig, "add", &boneArg, 1, &out, &d.value) == TN_OK);
    CHECK(tn_set(rig, "visible", &hidden, &d.value) == TN_OK);
    CHECK(walk(true) == 5);
    // A subtree frozen by core's markStatic (`static` on, the root's matrixWorldAutoUpdate off) is a leaf, in
    // either mode: its matrices were composed when it froze. Re-armed (the world compose back on), it is walked.
    const tn_value_t on = boolean(true), off = boolean(false);
    CHECK(tn_set(rig, "visible", &shown, &d.value) == TN_OK);
    CHECK(tn_set(group, "static", &on, &d.value) == TN_OK && tn_set(mesh, "static", &on, &d.value) == TN_OK);
    CHECK(walk(true) == 5);  // static alone is three's renderer hint, not a freeze
    CHECK(tn_set(group, "matrixWorldAutoUpdate", &off, &d.value) == TN_OK);
    CHECK(walk(true) == 4 && walk(false) == 4);
    tn_value_t flagValue{};
    CHECK(tn_get(group, "static", &flagValue, &d.value) == TN_OK && flagValue.kind == TN_VALUE_BOOL && flagValue.boolean);
    CHECK(tn_set(group, "matrixWorldAutoUpdate", &on, &d.value) == TN_OK);
    CHECK(walk(true) == 5);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A hidden rig composes nothing while only its own meshes wear its skeleton: a crowd's culled members kept the walk
// busy with bones that no mesh could draw. A mesh outside it that wears the skeleton brings the whole walk back.
void hidden_rig_waits() {
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    auto rig = std::make_shared<Group>();
    auto hip = std::make_shared<Bone>(), foot = std::make_shared<Bone>();
    const auto geometry = std::make_shared<BufferGeometry>();
    auto body = std::make_shared<SkinnedMesh>(geometry, nullptr), light = std::make_shared<SkinnedMesh>(geometry, nullptr);
    auto stand = std::make_shared<SkinnedMesh>(geometry, nullptr);
    scene->add(*rig); rig->add(*hip); hip->add(*foot); rig->add(*body); rig->add(*light); scene->add(*stand);
    foot->position.y = -1;
    const auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{hip, foot});
    body->bind(skeleton);
    light->bind(skeleton);
    const auto walk = [&] { return scene->updateMatrixWorldVisible(false, true); };
    CHECK(walk() == 7);
    rig->setVisible(false);
    CHECK(walk() == 3);  // the scene, the hidden root and the stand
    rig->position.x = 5;
    foot->position.y = -2;
    CHECK(walk() == 3);
    CHECK(foot->matrixWorld.elements[12] == 0 && foot->matrixWorld.elements[13] == -1);
    // Shown: every bone catches up in that walk.
    rig->setVisible(true);
    CHECK(walk() == 7);
    CHECK(foot->matrixWorld.elements[12] == 5 && foot->matrixWorld.elements[13] == -2);
    CHECK(body->bindMatrixInverse.elements[12] == -5);
    // Worn outside, by assignment as core's stand-in does: the bones stay fresh behind the hidden root.
    rig->setVisible(false);
    stand->skeleton = skeleton;
    rig->position.x = 7;
    CHECK(walk() == 7);
    CHECK(foot->matrixWorld.elements[12] == 7);
    stand->skeleton = nullptr;
    CHECK(walk() == 3);
    // A mesh of the rig that moves out of it still draws with the bones it left behind.
    scene->add(*light);
    rig->position.x = 9;
    CHECK(walk() == 7);
    CHECK(foot->matrixWorld.elements[12] == 9);
    scene->remove(*light);
    light.reset();
    CHECK(walk() == 3);
    // A second skeleton over one of the bones, worn outside.
    stand->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{foot}));
    CHECK(walk() == 6);
}

// PRD-610: the player draws in C++ after core's beforeRender restored its cull, so it holds the restore until it
// has drawn; held or not, the cull's hides are undone exactly once.
void projected_cull_held_restore() {
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    auto mesh = std::make_shared<Mesh>(std::make_shared<BufferGeometry>(), nullptr);
    auto position = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    position->setXYZ(0, -0.01, 0, 0).setXYZ(1, 0.01, 0, 0);
    mesh->geometry->setAttribute("position", position);
    mesh->position.z = -1000;
    scene->add(*mesh);
    PerspectiveCamera camera(50, 1, 0.1, 5000);
    camera.updateMatrixWorld();
    scene->updateMatrixWorld();
    ProjectedCull cull;
    CHECK(cull.apply(*scene, camera, true, 720, 2, true).culled == 1);
    CHECK(!mesh->visible());
    ProjectedCull::holdRestores(true);
    cull.restoreAfterDraw();
    CHECK(!mesh->visible());
    ProjectedCull::releaseHeld();
    CHECK(mesh->visible());
    ProjectedCull::holdRestores(false);
    CHECK(cull.apply(*scene, camera, true, 720, 2, true).culled == 1);
    cull.restoreAfterDraw();
    CHECK(mesh->visible());
    ProjectedCull::holdRestores(false);
    {
        // A tiny shape with a far origin can have an instance next to the camera.
        // Its packed positions describe the shape before the instance transform.
        Scene projected;
        auto batch = std::make_shared<BatchedMesh>(1, 2, 0, nullptr);
        const auto instance = batch->addInstance(batch->addGeometry(*mesh->geometry));
        batch->position.z = -1000;
        Matrix4 offset;
        batch->setMatrixAt(instance, offset.makeTranslation(0, 0, 999));
        projected.add(*batch);
        projected.updateMatrixWorld();
        ProjectedCull batches;
        const auto pending = batches.apply(projected, camera, true, 720, 2, true);
        CHECK(pending.withoutBounds == 1 && pending.culled == 0 && batch->visible());
        batches.restore();
        batch->computeBoundingSphere();
        const auto nearBatch = batches.apply(projected, camera, true, 720, 2, true);
        CHECK(nearBatch.withoutBounds == 0 && nearBatch.culled == 0 && batch->visible());
        batches.restore();
        batch->setMatrixAt(instance, offset.identity());
        batch->computeBoundingSphere();
        CHECK(batches.apply(projected, camera, true, 720, 2, true).culled == 1 && !batch->visible());
        batches.restore();
        CHECK(batch->visible());
    }
    // The ABI's core-facing restore must honor the same host hold.
    tn_context_t* ctx = nullptr;
    Diag d;
    const tn_version_info_t version = tn_engine_version();
    CHECK(tn_context_create(&ctx, &version, &d.value) == TN_OK);
    const auto root = tn::abi::shareObject(ctx, "Scene", scene);
    const auto view = tn::abi::shareObject(ctx, "PerspectiveCamera", std::make_shared<PerspectiveCamera>(50, 1, 0.1, 5000));
    const tn_value_t args[] = {ref(view), boolean(true), num(720), num(2), boolean(true)};
    tn_value_t out{};
    CHECK(tn_invoke(root, "__cullProjected", args, 5, &out, &d.value) == TN_OK);
    CHECK(!mesh->visible());
    ProjectedCull::holdRestores(true);
    CHECK(tn_invoke(root, "__restoreCull", nullptr, 0, &out, &d.value) == TN_OK);
    CHECK(!mesh->visible());
    ProjectedCull::releaseHeld();
    CHECK(mesh->visible());
    ProjectedCull::holdRestores(false);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-828: GPUParticles3D's view test in one call. The emitter's local box, carried by its world matrix and padded,
// is tested against the camera's frustum as core's JS fallback does (particles.ts process).
void bounds_in_view() {
    using namespace tn::engine;
    tn_context_t* ctx = nullptr;
    Diag d;
    const tn_version_info_t version = tn_engine_version();
    CHECK(tn_context_create(&ctx, &version, &d.value) == TN_OK);
    auto emitter = std::make_shared<Object3D>();
    const auto object = tn::abi::shareObject(ctx, "Object3D", emitter);
    const auto view = tn::abi::shareObject(ctx, "PerspectiveCamera", std::make_shared<PerspectiveCamera>(50, 1, 0.1, 5000));
    tn_handle_t box{}, lo{}, hi{};
    const tn_value_t low[3] = {num(-0.001), num(-0.001), num(-0.001)}, high[3] = {num(0.001), num(0.001), num(0.001)};
    CHECK(tn_construct(ctx, "Vector3", low, 3, &lo, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Vector3", high, 3, &hi, &d.value) == TN_OK);
    const tn_value_t ends[2] = {ref(lo), ref(hi)};
    CHECK(tn_construct(ctx, "Box3", ends, 2, &box, &d.value) == TN_OK);
    const auto inView = [&](double x, double padding) {
        emitter->position.x = x;
        emitter->position.z = -5;
        const tn_value_t args[3] = {ref(view), ref(box), num(padding)};
        tn_value_t out{};
        CHECK(tn_invoke(object, "__boundsInView", args, 3, &out, &d.value) == TN_OK);
        return out.kind == TN_VALUE_BOOL && out.boolean;
    };
    CHECK(inView(0, std::nan("")));     // ahead of the camera
    CHECK(!inView(100, std::nan("")));  // far to the side; the default padding is half a unit
    CHECK(inView(100, 200));  // a padding wide enough reaches the view
    emitter->scale.set(400, 400, 400);
    CHECK(inView(100, std::nan("")));   // the default padding follows the world scale, as three's getMaxScaleOnAxis
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-610 AC-4: the projected-size cull reads a flat list of the tree, built once per hierarchy version, instead
// of comparing type strings and casting every node every frame (7.7% of a Midway tick). The answer is the same:
// a hidden subtree is skipped whole, a sub-threshold mesh is hidden for the frame, and an added mesh is seen.
// PRD-828: the rate bands core's #observeAnimation picks, from the engine in one call per frame.
void projected_cull_bands() {
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    auto geometry = std::make_shared<BufferGeometry>();
    auto unit = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    unit->setXYZ(0, -1, 0, 0).setXYZ(1, 1, 0, 0);  // a sphere of radius 1 at the origin
    geometry->setAttribute("position", unit);
    const auto rigAt = [&](double x, double z) {
        auto rig = std::make_shared<Object3D>();
        auto part = std::make_shared<Mesh>(geometry, nullptr);
        rig->position.x = x;
        rig->position.z = z;
        rig->add(*part);
        scene->add(*rig);
        return std::make_pair(rig, part);
    };
    auto [onRay, onRayPart] = rigAt(0, -500);    // the forward ray meets it: never banded
    auto [mid, midPart] = rigAt(5, -40);         // 2 / 39.3 * 772 = 39 px: band 2
    auto [far, farPart] = rigAt(20, -400);       // 3.9 px: band 8
    auto [behind, behindPart] = rigAt(-200, -10);  // outside the frustum: 8
    auto [hidden, hiddenPart] = rigAt(5, -40);
    hiddenPart->setVisible(false);               // no part visited: 0, core leaves it alone
    auto [marked, markedPart] = rigAt(20, -400);
    markedPart->alwaysRender = true;             // alwaysRender keeps the gameplay rate
    // A rig is banded by the union of its parts' spheres, as core's #rigSphere grows it: two small parts 360 m
    // apart read as one large rig, band 1, though each alone reads 2 and 8.
    auto [pair, pairNear] = rigAt(5, -40);
    auto pairFar = std::make_shared<Mesh>(geometry, nullptr);
    pairFar->position.z = -360;
    pair->add(*pairFar);
    PerspectiveCamera camera(50, 1, 0.1, 5000);
    camera.updateMatrixWorld();
    scene->updateMatrixWorld();
    const double scale = 720 / (2 * std::tan(25 * 3.141592653589793 / 180));
    ProjectedCull cull;
    const std::vector<Object3D*> rigs = {onRay.get(), mid.get(), far.get(), behind.get(),
                                         hidden.get(), marked.get(), pair.get()};
    for (int frame = 0; frame < 3; ++frame) {
        const auto rates = cull.bandRates(rigs, camera, true, scale);
        CHECK(rates == (std::vector<double>{1, 2, 8, 8, 0, 1, 1}));
    }
    // An unresolved camera bands nothing: every visited rig keeps the gameplay rate.
    CHECK(cull.bandRates(rigs, camera, false, scale) == (std::vector<double>{1, 1, 1, 1, 0, 1, 1}));
    // The band walk keeps its own bound versions: the cull that follows it still culls the far rig.
    CHECK(cull.apply(*scene, camera, true, scale, 8, true).culled == 4);  // on-ray, far, behind, the pair's far part
    cull.restore();
}

// PRD-878: core's whole prepareAnimation in one call: the engine keeps the tracked rigs, checks which reach the
// root, holds a crowd's rates between turns and answers [id, rate] pairs, so a frame runs no JS rig loop.
void projected_cull_band_animation() {
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    auto geometry = std::make_shared<BufferGeometry>();
    auto unit = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    unit->setXYZ(0, -1, 0, 0).setXYZ(1, 1, 0, 0);
    geometry->setAttribute("position", unit);
    std::vector<std::shared_ptr<Object3D>> rigs;
    const auto rigAt = [&](double x, double z, Object3D& under) {
        auto rig = std::make_shared<Object3D>();
        auto part = std::make_shared<Mesh>(geometry, nullptr);
        rig->position.set(x, 0, z);
        rig->add(*part);
        under.add(*rig);
        rigs.push_back(rig);
        rigs.push_back(part);
        return rig;
    };
    PerspectiveCamera camera(50, 1, 0.1, 5000);
    camera.updateMatrixWorld();
    const double scale = 720 / (2 * std::tan(25 * 3.141592653589793 / 180));
    ProjectedCull cull;
    using Pairs = std::optional<std::vector<double>>;

    // Three rigs: band 2, band 8, and one whose only part is hidden (left alone, so not answered).
    auto mid = rigAt(5, -40, *scene);
    auto far = rigAt(20, -400, *scene);
    auto hidden = rigAt(5, -40, *scene);
    hidden->children.front()->setVisible(false);
    auto untracked = rigAt(5, -40, *scene);
    ProjectedCull::trackRate(*mid, 10);
    ProjectedCull::trackRate(*far, 11);
    ProjectedCull::trackRate(*hidden, 12);
    scene->updateMatrixWorld();
    CHECK(cull.bandAnimation(*scene, camera, true, scale, 1) == Pairs(std::vector<double>{10, 2, 11, 8}));
    // A rig that does not reach the root is skipped: hidden itself, or in another scene.
    far->setVisible(false);
    auto elsewhere = std::make_shared<Scene>();
    auto away = rigAt(5, -40, *elsewhere);
    ProjectedCull::trackRate(*away, 13);
    CHECK(cull.bandAnimation(*scene, camera, true, scale, 2) == Pairs(std::vector<double>{10, 2}));
    far->setVisible(true);
    // Untracked (a disposed player), it is no longer answered; a freed rig is reported once as -1.
    ProjectedCull::trackRate(*far, -1);
    elsewhere->remove(*away);
    std::erase(rigs, away);
    away.reset();
    CHECK(cull.bandAnimation(*scene, camera, true, scale, 3) == Pairs(std::vector<double>{13, -1, 10, 2}));
    CHECK(cull.bandAnimation(*scene, camera, true, scale, 4) == Pairs(std::vector<double>{10, 2}));
    // A rig inside a rig: the inner rate comes from the outer walk, which this call does not make.
    auto inner = rigAt(5, -40, *mid);
    ProjectedCull::trackRate(*inner, 14);
    CHECK(cull.bandAnimation(*scene, camera, true, scale, 5) == std::nullopt);
    ProjectedCull::trackRate(*inner, -1);
    ProjectedCull::trackRate(*mid, -1);
    ProjectedCull::trackRate(*hidden, -1);
    (void)untracked;

    // From 32 rigs a rig is measured one frame in four, on its turn, and holds its rate between turns.
    auto crowd = std::make_shared<Scene>();
    std::vector<std::shared_ptr<Object3D>> walkers;
    for (int i = 0; i < 32; ++i) {
        walkers.push_back(rigAt(5, -40, *crowd));
        ProjectedCull::trackRate(*walkers.back(), 100 + i);
    }
    crowd->updateMatrixWorld();
    const auto first = cull.bandAnimation(*crowd, camera, true, scale, 1);
    CHECK(first.has_value() && first->size() == 64 && (*first)[1] == 2 && (*first)[63] == 2);
    // Both walkers move far: walker 0 (turn 1 + 2 = 3) holds band 2, walker 1 (turn 4) is measured: band 8.
    walkers[0]->position.z = -400;
    walkers[1]->position.z = -400;
    crowd->updateMatrixWorld();
    // Pairs come held first, then measured; core reads them by id.
    const auto rateOf = [](const Pairs& pairs, double id) {
        for (std::size_t i = 0; pairs && i + 1 < pairs->size(); i += 2)
            if ((*pairs)[i] == id) return (*pairs)[i + 1];
        return 0.0;
    };
    const auto second = cull.bandAnimation(*crowd, camera, true, scale, 2);
    CHECK(second.has_value() && second->size() == 64);
    CHECK(rateOf(second, 100) == 2);
    CHECK(rateOf(second, 101) == 8);
    // A frame skipped by the caller breaks the hold: every walker is measured again.
    const auto skipped = cull.bandAnimation(*crowd, camera, true, scale, 4);
    CHECK(rateOf(skipped, 100) == 8);
    for (auto& walker : walkers) ProjectedCull::trackRate(*walker, -1);
}

// Independent culls and the root-owned bridge must keep each camera's held bands.
void projected_cull_multiple_views() {
    using namespace tn::engine;
    auto firstScene = std::make_shared<Scene>(), secondScene = std::make_shared<Scene>();
    auto geometry = std::make_shared<BufferGeometry>();
    auto unit = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    unit->setXYZ(0, -1, 0, 0).setXYZ(1, 1, 0, 0);
    geometry->setAttribute("position", unit);
    std::vector<std::shared_ptr<Mesh>> first, second;
    const auto crowd = [&](Scene& scene, auto& rigs, int start) {
        for (int i = 0; i < 32; ++i) {
            auto rig = std::make_shared<Mesh>(geometry, nullptr);
            rig->position.set(5, 0, -40);
            scene.add(*rig);
            ProjectedCull::trackRate(*rig, start + i);
            rigs.push_back(rig);
        }
        scene.updateMatrixWorld();
    };
    crowd(*firstScene, first, 100);
    crowd(*secondScene, second, 200);
    PerspectiveCamera near(50, 1, 0.1, 5000), far(50, 1, 0.1, 5000);
    far.position.z = 400;
    near.updateMatrixWorld();
    far.updateMatrixWorld();
    const double scale = 720 / (2 * std::tan(25 * 3.141592653589793 / 180));
    using Pairs = std::optional<std::vector<double>>;
    const auto rate = [](const Pairs& pairs, double id) {
        for (std::size_t i = 0; pairs && i + 1 < pairs->size(); i += 2)
            if ((*pairs)[i] == id) return (*pairs)[i + 1];
        return 0.0;
    };
    ProjectedCull a, b, rootBridge;
    CHECK(rate(a.bandAnimation(*firstScene, near, true, scale, 1), 100) == 2);
    CHECK(rate(b.bandAnimation(*firstScene, far, true, scale, 1), 100) == 8);
    CHECK(rate(rootBridge.bandAnimation(*firstScene, near, true, scale, 1), 100) == 2);
    CHECK(rate(rootBridge.bandAnimation(*firstScene, far, true, scale, 1), 100) == 8);
    first[0]->position.z = first[1]->position.z = -400;
    firstScene->updateMatrixWorld();
    const auto checkHeld = [&](ProjectedCull& cull, const Camera& camera, double held) {
        const auto pairs = cull.bandAnimation(*firstScene, camera, true, scale, 2);
        CHECK(pairs && pairs->size() == 64);
        CHECK(rate(pairs, 100) == held);  // turn 3: held
        CHECK(rate(pairs, 101) == 8);     // turn 4: measured
    };
    checkHeld(a, near, 2);
    checkHeld(b, far, 8);
    // The ABI keeps its cull on the scene, so the same instance also sees both cameras.
    checkHeld(rootBridge, near, 2);
    checkHeld(rootBridge, far, 8);
    first[1]->position.z = -40;
    firstScene->updateMatrixWorld();
    checkHeld(a, near, 2);  // a repeated call in frame 2 neither advances nor remeasures the hold turn
    const auto other = b.bandAnimation(*secondScene, far, true, scale, 2);
    CHECK(other && other->size() == 64 && rate(other, 200) == 8 && rate(other, 100) == 0);
    second[0]->position.z = second[1]->position.z = 360;
    secondScene->updateMatrixWorld();
    const auto thirdA = a.bandAnimation(*firstScene, near, true, scale, 3);
    const auto thirdB = b.bandAnimation(*secondScene, far, true, scale, 3);
    CHECK(rate(thirdA, 100) == 8 && rate(thirdA, 101) == 8 && rate(thirdA, 200) == 0);
    CHECK(rate(thirdB, 200) == 2 && rate(thirdB, 201) == 8 && rate(thirdB, 100) == 0);
    for (const auto& rigs : {first, second})
        for (const auto& rig : rigs) ProjectedCull::trackRate(*rig, -1);
}

// PRD-1035: reused child spans must agree with a fresh full walk under churn.
void projectedCullStreamingOracle() {
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    // Two bounds: the small one is culled at z = -1000 and the large one is not, so a stale one shows.
    auto geometry = std::make_shared<BufferGeometry>(), large = std::make_shared<BufferGeometry>();
    geometry->boundingSphere = std::make_shared<Sphere>(Vector3{}, 0.01);
    large->boundingSphere = std::make_shared<Sphere>(Vector3{}, 5);
    auto a = std::make_shared<Group>(), b = std::make_shared<Group>(), nested = std::make_shared<Group>();
    scene->add(*a); scene->add(*b); a->add(*nested);
    auto camera = std::make_shared<PerspectiveCamera>(50, 1, 0.1, 5000);
    auto second = std::make_shared<PerspectiveCamera>(50, 1, 0.1, 5000);
    scene->add(*camera); scene->add(*second);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 5000; ++i) {
        auto mesh = std::make_shared<Mesh>(i % 5 == 0 ? large : geometry, nullptr);
        mesh->position.z = i % 3 == 0 ? -1000 : -2;
        (i % 2 == 0 ? a : b)->add(*mesh);
        meshes.push_back(mesh);
    }
    std::vector<std::shared_ptr<Object3D>> active;
    ProjectedCull kept;
    auto& work = tn::engine::waste::counters();
    const bool oldDebug = tn::engine::waste::debugEnabled().load();
    tn::engine::waste::setDebugEnabled(true);
    const uint64_t reused = work.cullWalkReusedNodes.load();
    for (int frame = 0; frame < 80; ++frame) {
        if (frame % 5 == 0) {
            auto m = std::make_shared<Mesh>(geometry, nullptr);
            m->position.z = -1000;
            nested->add(*m);
            active.push_back(m);
        }
        if (frame % 7 == 0 && !active.empty()) {
            active.front()->removeFromParent();
            active.erase(active.begin());
        }
        if (frame % 8 == 0) (frame % 16 == 0 ? b : a)->add(*nested);
        if (frame % 11 == 0)
            (frame % 22 == 0 ? static_cast<Object3D&>(*camera) : static_cast<Object3D&>(*scene)).add(*a);
        if (frame % 13 == 0) b->setVisible(!b->visible());
        if (frame % 19 == 0) { Object3D local; b->add(local); } // destruction invalidates the parent
        // Swap geometries in place, and move a far mesh with its geometry to the other group.
        auto& swapped = *meshes[size_t(frame) * 3];
        swapped.geometry = swapped.geometry == large ? geometry : large;
        if (frame % 3 == 0) (frame % 2 == 0 ? a : b)->add(*meshes[size_t(frame) * 15 + 30]);
        scene->updateMatrixWorld();
        auto& view = frame % 9 == 0 ? *second : *camera;
        const auto first = kept.apply(*scene, view, true, 720, 2, true);
        std::vector<bool> visible;
        for (const auto& m : meshes) visible.push_back(m->visible());
        for (const auto& m : active) visible.push_back(m->visible());
        kept.restore();
        ProjectedCull fresh;
        const auto secondReport = fresh.apply(*scene, view, true, 720, 2, true);
        CHECK(first.considered == secondReport.considered && first.culled == secondReport.culled &&
              first.cameraAttached == secondReport.cameraAttached && first.marked == secondReport.marked &&
              first.shadowCasters == secondReport.shadowCasters && first.withoutBounds == secondReport.withoutBounds &&
              first.dynamicBounds == secondReport.dynamicBounds && first.frustumCulled == secondReport.frustumCulled);
        size_t index = 0;
        for (const auto& m : meshes) CHECK(m->visible() == visible[index++]);
        for (const auto& m : active) CHECK(m->visible() == visible[index++]);
        fresh.restore();
    }
    CHECK(work.cullWalkReusedNodes.load() > reused);

    // A new geometry at a freed one's address, with the same revision: a reused span must not keep the
    // attribute it cached. The old attribute stays alive here, so a stale read is defined and visible.
    alignas(BufferGeometry) static std::byte storage[sizeof(BufferGeometry)];
    const auto placed = [&] {
        std::shared_ptr<BufferGeometry> made(std::construct_at(reinterpret_cast<BufferGeometry*>(storage)),
                                             [](BufferGeometry* old) { std::destroy_at(old); });
        auto position = std::make_shared<BufferAttribute>(Scalar::F32, 2, 3);
        position->setXYZ(0, -0.01, 0, 0).setXYZ(1, 0.01, 0, 0);
        made->setAttribute("position", position);
        made->boundingSphere = std::make_shared<Sphere>(Vector3{}, 0.01);
        return made;
    };
    auto& replaced = *meshes[0];  // z = -1000, in a child of the scene that the next walk reuses
    scene->add(*a);
    a->add(replaced);
    replaced.geometry = placed();
    const auto apply = [&] {
        scene->updateMatrixWorld();
        kept.apply(*scene, *camera, true, 720, 2, true);
        const bool shown = replaced.visible();
        kept.restore();
        return shown;
    };
    CHECK(!apply());
    const auto oldPosition = replaced.geometry->getAttribute("position");
    replaced.geometry.reset();
    replaced.geometry = placed();
    auto elsewhere = std::make_shared<Group>();
    b->add(*elsewhere);  // rebuilds the walk; the span of `a` is reused
    const uint64_t reusedBefore = work.cullWalkReusedNodes.load();
    CHECK(!apply());
    CHECK(work.cullWalkReusedNodes.load() > reusedBefore);
    const auto position = replaced.geometry->getAttribute("position");
    position->setXYZ(0, -50, 0, 0).setXYZ(1, 50, 0, 0);
    position->setNeedsUpdate();
    CHECK(apply());  // the new attribute's version moved, so the bound grew
    tn::engine::waste::setDebugEnabled(oldDebug);
}

void projected_cull_list() {
    projectedCullStreamingOracle();
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    auto group = std::make_shared<Object3D>();
    auto geometry = std::make_shared<BufferGeometry>();
    auto narrow = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    narrow->setXYZ(0, -0.01, 0, 0).setXYZ(1, 0.01, 0, 0);
    geometry->setAttribute("position", narrow);
    auto nearMesh = std::make_shared<Mesh>(geometry, nullptr);
    auto farMesh = std::make_shared<Mesh>(geometry, nullptr);
    nearMesh->position.z = -2;
    farMesh->position.z = -1000;
    scene->add(*group);
    group->add(*nearMesh);
    group->add(*farMesh);
    PerspectiveCamera camera(50, 1, 0.1, 5000);
    camera.updateMatrixWorld();
    scene->updateMatrixWorld();
    const double scale = 720 / (2 * std::tan(25 * 3.141592653589793 / 180));
    ProjectedCull cull;
    for (int frame = 0; frame < 6; ++frame) {
        const auto report = cull.apply(*scene, camera, true, scale, 2, true);
        CHECK(report.considered == 2 && report.culled == 1);
        CHECK(nearMesh->visible() && !farMesh->visible());
    }
    CHECK(cull.rebuilds() == 1);  // six frames, one walk of the tree
    group->setVisible(false);
    CHECK(cull.apply(*scene, camera, true, scale, 2, true).considered == 0);
    group->setVisible(true);
    CHECK(cull.apply(*scene, camera, true, scale, 2, true).considered == 2);
    CHECK(cull.rebuilds() == 1);  // visibility is not a hierarchy change
    auto added = std::make_shared<Mesh>(geometry, nullptr);
    added->position.z = -3;
    scene->add(*added);
    scene->updateMatrixWorld();
    const auto report = cull.apply(*scene, camera, true, scale, 2, true);
    CHECK(report.considered == 3 && report.culled == 1 && cull.rebuilds() == 2);
    cull.restore();
    CHECK(farMesh->visible());
    // What is added or freed outside a walk's own root leaves it: a pool filled off the scene keeps the tree's walk, and
    // an object spawned beside a rig keeps the rig's.
    const std::vector<Object3D*> rigs{group.get()};
    CHECK(cull.bandRates(rigs, camera, true, scale).size() == 1 && cull.rebuilds() == 3);
    { Object3D pool; auto spare = std::make_shared<Object3D>(); pool.add(*spare); }
    CHECK(cull.apply(*scene, camera, true, scale, 2, true).considered == 3 && cull.rebuilds() == 3);
    cull.restore();
    auto bullet = std::make_shared<Object3D>();
    scene->add(*bullet);
    cull.bandRates(rigs, camera, true, scale);
    CHECK(cull.rebuilds() == 3);
    group->add(*bullet);
    cull.bandRates(rigs, camera, true, scale);
    CHECK(cull.rebuilds() == 4);
    // Its place under the camera is read each time: nothing under the rig changes when its parent does.
    camera.add(*group);
    cull.bandRates(rigs, camera, true, scale);
    CHECK(cull.rebuilds() == 5);
    scene->add(*group);
    // A position attribute swapped on the geometry is read, not the one cached before it: the larger
    // bound it gives keeps the far mesh above the pixel threshold.
    auto wide = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    wide->setXYZ(0, -50, -50, -50).setXYZ(1, 50, 50, 50);
    wide->setNeedsUpdate();
    geometry->setAttribute("position", wide);
    CHECK(cull.apply(*scene, camera, true, scale, 2, true).culled == 0);
    cull.restore();
    CHECK(ProjectedCull::cpuTiming.calls == 0 && ProjectedCull::cpuTiming.clock == nullptr);
    ProjectedCull::cpuTiming = {[]() { static double ms = 0; return ms += 0.25; }};
    for (int call = 0; call < 6; ++call) cull.apply(*scene, camera, true, scale, 2, true);
    CHECK(ProjectedCull::cpuTiming.calls == 6 && ProjectedCull::cpuTiming.ms == 1.5);
    cull.restore();
    CHECK(ProjectedCull::cpuTiming.calls == 6 && ProjectedCull::cpuTiming.ms == 1.5);
    ProjectedCull::cpuTiming = {ProjectedCull::cpuTiming.clock};
    cull.apply(*scene, camera, true, scale, 2, true);
    CHECK(ProjectedCull::cpuTiming.calls == 1 && ProjectedCull::cpuTiming.ms == 0.25);
    ProjectedCull::cpuTiming = {[]() { return -1.0; }};
    cull.apply(*scene, camera, true, scale, 2, true);
    CHECK(!ProjectedCull::cpuTiming.available && ProjectedCull::cpuTiming.calls == 1);
    ProjectedCull::cpuTiming = {};
}

/** A write with update ranges grows the bound by those points alone: a crater must not scan the whole beach again. */
void projected_cull_ranged_bound() {
    using namespace tn::engine;
    auto scene = std::make_shared<Scene>();
    auto geometry = std::make_shared<BufferGeometry>();
    auto position = std::make_shared<BufferAttribute>(Scalar::F32, 300, 3);
    for (uint64_t i = 0; i < 100; ++i) position->setXYZ(i, i % 2 ? 1 : -1, 0, 0);
    geometry->setAttribute("position", position);
    auto mesh = std::make_shared<Mesh>(geometry, nullptr);
    mesh->position.z = -5;
    scene->add(*mesh);
    PerspectiveCamera camera(50, 1, 0.1, 5000);
    camera.updateMatrixWorld();
    scene->updateMatrixWorld();
    ProjectedCull cull;
    const auto consult = [&] { cull.apply(*scene, camera, true, 700, 0.5, true); cull.restore(); };
    consult();
    CHECK(std::abs(geometry->boundingSphere->radius - 1) < 1e-6);
    // Point 90 also moves, but no range names it. Only a scan of all points would find it.
    position->setXYZ(90, 0, 50, 0);
    // Two frames in a row, as two craters are: the bound stays exact enough to cull with.
    for (const double y : {3.0, 4.0}) {
        position->setXYZ(7, 0, y, 0);
        position->store->addUpdateRange(7 * 3, 3);
        position->setNeedsUpdate();
        consult();
        const Sphere& bound = *geometry->boundingSphere;
        CHECK(bound.center.distanceTo(Vector3(0, y, 0)) <= bound.radius + 1e-6);
        CHECK(bound.radius < 5);
        position->store->clearUpdateRanges();  // the upload
    }
    consult();
    CHECK(geometry->boundingSphere->radius < 5);
    // Without ranges the write can be anywhere: all points count again.
    position->setNeedsUpdate();
    consult();
    CHECK(geometry->boundingSphere->radius > 20);
}

}  // namespace

void gpu_bind_escape() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr; Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t mesh{}, skeleton{};
    CHECK(tn_construct(ctx, "SkinnedMesh", nullptr, 0, &mesh, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Skeleton", nullptr, 0, &skeleton, &d.value) == TN_OK);
    auto* rig = static_cast<tn::engine::SkinnedMesh*>(tn::abi::objectOf(mesh)->ptr.get());
    auto valid = std::make_shared<bool>(true); rig->gpuSkinValidity = valid;
    tn_value_t result{};
    CHECK(!rig->gpuBindExposed);
    CHECK(tn_get(mesh, "bindMatrix", &result, &d.value) == TN_OK);
    CHECK(rig->gpuBindExposed && !*valid && result.kind == TN_VALUE_HANDLE);
    *valid = true;
    CHECK(tn_get(mesh, "bindMatrixInverse", &result, &d.value) == TN_OK && !*valid);
    auto* nativeSkeleton = static_cast<tn::engine::Skeleton*>(tn::abi::objectOf(skeleton)->ptr.get());
    nativeSkeleton->gpuSkinValidity = valid; *valid = true;
    CHECK(tn_get(skeleton, "boneMatrices", &result, &d.value) == TN_OK && !*valid);
    tn_handle_t current{}, previous{};
    CHECK(tn_construct(ctx, "DataTexture", nullptr, 0, &current, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "DataTexture", nullptr, 0, &previous, &d.value) == TN_OK);
    const auto first = ref(current), second = ref(previous);
    CHECK(tn_set(skeleton, "boneTexture", &first, &d.value) == TN_OK);
    CHECK(tn_set(skeleton, "previousBoneTexture", &second, &d.value) == TN_OK);
    const auto* a = static_cast<const tn::engine::DataTexture*>(tn::abi::objectOf(current)->ptr.get());
    const auto* b = static_cast<const tn::engine::DataTexture*>(tn::abi::objectOf(previous)->ptr.get());
    const auto av = a->uploadVersion(), bv = b->uploadVersion();
    CHECK(tn_invoke(skeleton, "update", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(a->uploadVersion() == av + 1 && b->uploadVersion() == bv);
    const auto aid = a->ident.value(), bid = b->ident.value();
    CHECK(tn_invoke(skeleton, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_UNDEFINED && a->ident.value() != aid && b->ident.value() != bid);
    CHECK(tn_get(skeleton, "boneTexture", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
    CHECK(tn_get(skeleton, "previousBoneTexture", &result, &d.value) == TN_OK && result.kind == TN_VALUE_NULL);
    const auto retired = a->ident.value();
    CHECK(tn_invoke(skeleton, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(a->ident.value() == retired && a->uploadVersion() == av + 1 && b->uploadVersion() == bv);

    // A throwing listener interrupts the sequence before its own slot is cleared. Retry
    // from each failure and verify the next ABI call does not inherit the old error.
    CHECK(tn_set(skeleton, "boneTexture", &first, &d.value) == TN_OK);
    CHECK(tn_set(skeleton, "previousBoneTexture", &second, &d.value) == TN_OK);
    Calls currentEvents{}, previousEvents{};
    CHECK(tn_set_callback(current, "dispose", recordCall, &currentEvents, nullptr, &d.value) == TN_OK);
    CHECK(tn_set_callback(previous, "dispose", recordCall, &previousEvents, nullptr, &d.value) == TN_OK);
    currentEvents.fail = true;
    const auto untouched = b->ident.value();
    CHECK(tn_invoke(skeleton, "dispose", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("boom") != std::string::npos);
    CHECK(currentEvents.invoked == 1 && previousEvents.invoked == 0 && b->ident.value() == untouched);
    CHECK(nativeSkeleton->boneTexture.get() == a && nativeSkeleton->previousBoneTexture.get() == b);
    currentEvents.fail = false;
    previousEvents.fail = true;
    CHECK(tn_invoke(skeleton, "dispose", nullptr, 0, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("boom") != std::string::npos);
    CHECK(currentEvents.invoked == 2 && previousEvents.invoked == 1);
    CHECK(!nativeSkeleton->boneTexture && nativeSkeleton->previousBoneTexture.get() == b);
    previousEvents.fail = false;
    CHECK(tn_invoke(skeleton, "dispose", nullptr, 0, &result, &d.value) == TN_OK);
    CHECK(currentEvents.invoked == 2 && previousEvents.invoked == 2);
    CHECK(!nativeSkeleton->boneTexture && !nativeSkeleton->previousBoneTexture);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}


// PRD-617: a Fn result that ran statements (rain's baseColor: toVar, an If chain, `return res`) is one
// Body node. Lowering it at every use re-ran its assignments after the first read, so a later consumer
// (surfaceLight's lamp loop) saw a different value than the first and the conifers came out red. Its
// statements lower once per scope; every use reads the variable.
void body_result_lowers_once() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    g::Block fnBlock;
    const auto result = fnBlock.var(g::float_(0.1f));
    fnBlock.assign(result.declaration, g::float_(0.7391f));
    auto called = std::make_shared<g::NodeData>(*fnBlock.node());
    called->args = {result.read()};
    g::Block consumer;
    const auto first = consumer.var(g::mul(called, g::float_(2)));
    const auto second = consumer.var(g::mul(called, g::float_(3)));
    consumer.Loop(2, [&](g::Node) { consumer.assign(second.declaration, g::add(second.read(), called)); });
    auto root = std::make_shared<g::NodeData>(*consumer.node());
    root->args = {g::vec4({first.read(), second.read(), first.read(), g::float_(1)})};
    Program program(Stage::Fragment);
    tn::engine::shader::tsl::Build scope(program);
    program.output("color", g::lower(root, program));
    const auto shader = buildStage(program);
    CHECK(shader.wgsl.ok());
    size_t assignments = 0;
    for (size_t at = shader.wgsl.code.find("0.7391"); at != std::string::npos; at = shader.wgsl.code.find("0.7391", at + 1))
        ++assignments;
    CHECK(assignments == 1);
}

// The first use sits inside an If and a second after it. The If may not run, so the later use lowers the
// statements again in the scope that dominates it: two emissions, one per scope, each use after its own.
void body_result_in_a_branch() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    g::Block fnBlock;
    const auto result = fnBlock.var(g::float_(0.1f));
    fnBlock.assign(result.declaration, g::float_(0.7391f));
    auto called = std::make_shared<g::NodeData>(*fnBlock.node());
    called->args = {result.read()};
    g::Block consumer;
    const auto inside = consumer.var(g::float_(0));
    consumer.If(g::greaterThan(g::uniform("gate", Type::f32(), {1}), g::float_(0)),
                [&] { consumer.assign(inside.declaration, g::mul(called, g::float_(2))); });
    const auto after = consumer.var(g::mul(called, g::float_(3)));
    const auto again = consumer.var(g::add(called, g::float_(1)));
    auto root = std::make_shared<g::NodeData>(*consumer.node());
    root->args = {g::vec4({inside.read(), after.read(), again.read(), g::float_(1)})};
    Program program(Stage::Fragment);
    tn::engine::shader::tsl::Build scope(program);
    program.output("color", g::lower(root, program));
    const auto shader = buildStage(program);
    CHECK(shader.wgsl.ok());
    size_t assignments = 0;
    for (size_t at = shader.wgsl.code.find("0.7391"); at != std::string::npos; at = shader.wgsl.code.find("0.7391", at + 1))
        ++assignments;
    CHECK(assignments == 2);
}

// ivec2(a, b) and vec2(a, b) of whole-number parts: three's JoinNode casts each part to the vector's element
// type, so the starter's auto exposure can load a texel at ivec2(i.mod(width), i.div(width)). The graph used to
// refuse it as "construct vec2<f32>: part 0 is i32", which made the exposure pass throw inside the frame.
void join_converts_integer_parts() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    using namespace tn::engine::shader;
    uint64_t serial = 0;
    const auto whole = [&](double value) { return tn::abi::tslCall("int", nullptr, {TslArg::of(value)}, serial); };
    const auto texel = tn::abi::tslCall("ivec2", nullptr, {TslArg::of(whole(3)), TslArg::of(whole(4))}, serial);
    const auto mixed = tn::abi::tslCall("vec2", nullptr, {TslArg::of(whole(5)), TslArg::of(0.5)}, serial);
    const auto root = g::vec4({g::float_(g::swizzle(texel, "y")), g::swizzle(mixed, "x"), g::swizzle(mixed, "y"), g::float_(1)});
    Program program(Stage::Fragment);
    tn::engine::shader::tsl::Build scope(program);
    program.output("color", g::lower(root, program));
    CHECK(buildStage(program).wgsl.ok());
}

// PRD-762, the forest kit's sky: three r185's JoinNode cuts an input that runs past the vector's length
// to the components left (it logs, and builds), and drops any input after it; the engine refused.
void join_truncates_overflow() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    using namespace tn::engine::shader;
    uint64_t serial = 0;
    const auto pair = tn::abi::tslCall("vec2", nullptr, {TslArg::of(0.25), TslArg::of(0.5)}, serial);
    const auto quad = tn::abi::tslCall("vec4", nullptr, {TslArg::of(0.1), TslArg::of(0.2), TslArg::of(0.3), TslArg::of(0.4)}, serial);
    const auto cut = tn::abi::tslCall("vec3", nullptr, {TslArg::of(pair), TslArg::of(pair)}, serial);
    const auto past = tn::abi::tslCall("vec3", nullptr, {TslArg::of(quad), TslArg::of(0.9)}, serial);
    const auto root = g::vec4({g::swizzle(cut, "z"), g::swizzle(past, "z"), g::float_(0), g::float_(1)});
    Program program(Stage::Fragment);
    tn::engine::shader::tsl::Build scope(program);
    program.output("color", g::lower(root, program));
    const auto built = buildStage(program);
    if (!built.wgsl.ok() && !program.diagnostics().empty())
        std::printf("join_truncates_overflow: %s\n", program.diagnostics().front().reason.c_str());
    CHECK(built.wgsl.ok());
}

void struct_function_return() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    using namespace tn::engine::shader;
    uint64_t serial = 0;
    const auto schema = tn::abi::tslCall("struct", nullptr,
        {TslArg::of(std::string("Pair")), TslArg::of(std::string("first")), TslArg::of(std::string("float")),
         TslArg::of(std::string("second")), TslArg::of(std::string("float"))}, serial);
    g::Block block;
    const auto variable = block.var(g::float_(0));
    block.assign(variable.declaration, g::add(variable.read(), g::float_(1)));
    const auto receiver = TslArg::of(schema);
    const auto value = tn::abi::tslCall("newStruct", &receiver,
        {TslArg::of(variable.read()), TslArg::of(variable.read())}, serial);
    auto body = std::make_shared<g::NodeData>(*block.node());
    body->args = {value};
    const auto function = TslArg::of(body);
    const auto first = tn::abi::tslCall("get", &function, {TslArg::of(std::string("first"))}, serial);
    const auto second = tn::abi::tslCall("get", &function, {TslArg::of(std::string("second"))}, serial);
    g::Block consumer;
    const auto savedFirst = consumer.var(first);
    const auto savedSecond = consumer.var(second);
    auto root = std::make_shared<g::NodeData>(*consumer.node());
    root->args = {g::vec4({savedFirst.read(), savedSecond.read(), first, second})};
    Program program(Stage::Fragment);
    tn::engine::shader::tsl::Build scope(program);
    program.output("color", g::lower(root, program));
    const auto shader = buildStage(program);
    CHECK(shader.wgsl.ok());
    const auto addition = shader.wgsl.code.find(" + ");
    CHECK(addition != std::string::npos);
    CHECK(shader.wgsl.code.find(" + ", addition + 3) == std::string::npos);
    auto callable = std::make_shared<g::NodeData>();
    callable->kind = g::Kind::Call;
    callable->args = {body};
    const auto call = TslArg::of(callable);
    const auto calledFirst = tn::abi::tslCall("get", &call, {TslArg::of(std::string("first"))}, serial);
    auto early = std::make_shared<g::NodeData>(); early->kind = g::Kind::Return; early->args = {value};
    auto branch = std::make_shared<g::NodeData>(); branch->kind = g::Kind::If;
    branch->args = {g::greaterThan(g::uniform("early", Type::f32(), {1}), g::float_(0))}; branch->body = {early};
    auto earlyBody = std::make_shared<g::NodeData>(*body); earlyBody->body.push_back(branch);
    auto earlyCall = std::make_shared<g::NodeData>(*callable); earlyCall->args = {earlyBody};
    const auto earlyReceiver = TslArg::of(earlyCall);
    const auto earlyFirst = tn::abi::tslCall("get", &earlyReceiver, {TslArg::of(std::string("first"))}, serial);
    const auto earlySecond = tn::abi::tslCall("get", &earlyReceiver, {TslArg::of(std::string("second"))}, serial);
    Program aggregateProgram(Stage::Fragment);
    {
        tn::engine::shader::tsl::Build aggregateBuild(aggregateProgram);
        aggregateProgram.output("color", g::lower(g::vec4({calledFirst, earlyFirst, earlySecond, g::float_(1)}), aggregateProgram));
    }
    const auto aggregateShader = buildStage(aggregateProgram);
    CHECK(aggregateProgram.ok() && aggregateShader.wgsl.ok());
    if (const char* output = std::getenv("TN_STRUCT_WGSL_OUTPUT")) std::ofstream(output) << aggregateShader.wgsl.code;


}

void authored_output() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto scene = g::texture("scene", g::uv());
    const auto authored = tn::abi::tslCall("renderOutput", nullptr,
        {TslArg::of(scene), TslArg::of(4.0), TslArg::of(std::string("srgb"))}, serial);
    CHECK(authored != nullptr);
    if (!authored) return;
    const auto post = g::serializedPost(authored);
    const auto programs = tn::engine::shader::buildOutput(std::nullopt, false, &post, false);
    const auto fragment = tn::engine::shader::buildStage(programs.fragment);
    CHECK(fragment.wgsl.ok());
    bool exposure = false;
    for (const auto& uniform : fragment.uniforms) exposure |= uniform.name == "toneMappingExposure";
    CHECK(exposure);
    CHECK(fragment.wgsl.code.find("pow(") != std::string::npos);
    const auto inherited = tn::abi::tslCall("renderOutput", nullptr, {TslArg::of(scene)}, serial);
    CHECK(inherited != nullptr);
    const auto disabled = tn::abi::tslCall("pipelineOutput", nullptr, {TslArg::of(inherited), TslArg::of(0.0)}, serial);
    const auto inheritedPost = g::serializedPost(disabled, tn::engine::shader::ToneMapping::ACESFilmic, true);
    CHECK(!inheritedPost.outputTransform);
    const auto inheritedPrograms = tn::engine::shader::buildOutput(tn::engine::shader::ToneMapping::ACESFilmic, true, &inheritedPost);
    CHECK(tn::engine::shader::buildStage(inheritedPrograms.fragment).wgsl.code == fragment.wgsl.code);
    const auto bloom = g::bloom(inherited, 1, 0, 1);
    const auto bloomPost = g::serializedPost(bloom, tn::engine::shader::ToneMapping::ACESFilmic, true);
    CHECK(!bloomPost.passes.empty());
    CHECK(bloomPost.passes.front().package.variants.at(0).stages[1].wgsl.code.find("pow(") != std::string::npos);
    bool refused = false;
    try {
        const auto custom = tn::abi::tslCall("renderOutput", nullptr,
            {TslArg::of(scene), TslArg::of(5.0), TslArg::of(std::string("srgb"))}, serial);
        const auto missing = g::serializedPost(custom);
        tn::engine::shader::buildOutput(std::nullopt, false, &missing, false);
    }
    catch (const std::exception& error) { refused = std::string(error.what()).find("TN_NATIVE_CUSTOM_TONEMAPPING_MISSING") != std::string::npos; }
    CHECK(refused);
}

// three wraps a fragmentNode in vec4(): rain's world quad hands the pass a vec3 (PRD-617).
void fragment_node_vec3_is_opaque() {
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    s::VertexVariant variant;
    variant.nodes.fragmentNode = g::vec3({g::float_(0.25f), g::float_(0.5f), g::float_(1.0f)});
    const auto programs = s::buildBasic(variant);
    CHECK(programs.diagnostics.empty() && programs.fragment.ok());
    CHECK(s::WgslEmitter::emit(programs.fragment, 1).ok());
}

// A quad pass whose fragment reads `depth` (rain's post shader) needs a vertex positionView to interpolate.
void rtt_quad_depth_has_a_vertex_output() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto depth = tn::abi::tslCall("depth", nullptr, {}, serial);
    const auto shown = g::vec4({depth, depth, depth, g::float_(1.0f)});
    const auto rtt = tn::abi::tslCall("rtt", nullptr,
        {TslArg::of(shown), TslArg::of(64.0), TslArg::of(32.0), TslArg::of(1003.0), TslArg::of(1003.0)}, serial);
    CHECK(rtt != nullptr);
    if (!rtt) return;
    const auto target = tn::engine::RenderTarget::make(64, 32, 1016);
    const auto quad = std::make_shared<tn::engine::Mesh>();
    quad->material = std::make_shared<tn::engine::Material>(tn::engine::MaterialType::Basic, true);
    quad->material->nodes.fragmentNode = shown;
    quad->material->nodes.vertexNode = g::vec4(
        {g::attribute("position", tn::engine::shader::Type::vec(2)), g::float_(0), g::float_(1)});
    const auto self = TslArg::of(rtt);
    tn::abi::tslCall("__rtt", &self, {TslArg::objectOf("RenderTarget", target), TslArg::objectOf("Mesh", quad)}, serial);
    const auto passes = g::postPasses(rtt);
    CHECK(passes.size() == 1);
    for (const auto& error : passes[0].package.errors) std::fprintf(stderr, "pass error: %s\n", error.c_str());
    CHECK(passes[0].package.errors.empty());
    const auto& vertex = passes[0].package.variants.at(0).stages[0];
    CHECK(vertex.wgsl.ok() && vertex.wgsl.code.find("positionView") != std::string::npos);
}

// r187's bumpMap(texture(height), scale) as a material's normalNode (Strata's prop relief): the height is read
// at its uv and at the uv's two screen derivatives, and perturbNormalArb faces the normal by frontFacing.
// r187's normalMap(texture, scale): NormalMapNode in tangent space on a geometry without tangents, the
// perturbNormal2Arb frame from screen derivatives (the same steps standard.cpp runs for material.normalMap).
void tsl_normal_map() {
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto map = g::texture("detailNormal", g::uv());
    const auto scale = g::vec2({g::float_(0.4), g::float_(0.4)});
    const auto mapped = tn::abi::tslCall("normalMap", nullptr, {TslArg::of(map), TslArg::of(scale)}, serial);
    CHECK(mapped != nullptr);
    if (!mapped) return;
    s::VertexVariant variant;
    variant.nodes.normalNode = mapped;
    const auto standard = s::buildStandard(s::StandardMaterial{}, variant);
    for (const auto& error : standard.diagnostics) std::fprintf(stderr, "normalMap: %s\n", error.c_str());
    CHECK(standard.diagnostics.empty());
    const auto fragment = s::WgslEmitter::emit(standard.fragment, 1);
    CHECK(fragment.ok() && fragment.code.find("front_facing") != std::string::npos &&
          fragment.code.find("dpdx") != std::string::npos && fragment.code.find("t_detailNormal") != std::string::npos);
    CHECK(tn::abi::tslCall("normalMap", nullptr, {TslArg::of(map)}, serial) != nullptr);
    bool refused = false;
    try { tn::abi::tslCall("normalMap", nullptr, {}, serial); } catch (const std::exception&) { refused = true; }
    CHECK(refused);
}

void tsl_bump_map() {
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto height = g::texture("relief", g::uv());
    const auto bumped = tn::abi::tslCall("bumpMap", nullptr, {TslArg::of(height), TslArg::of(g::float_(0.55))}, serial);
    CHECK(bumped != nullptr);
    if (!bumped) return;
    s::VertexVariant variant;
    variant.nodes.normalNode = bumped;
    const auto standard = s::buildStandard(s::StandardMaterial{}, variant);
    for (const auto& error : standard.diagnostics) std::fprintf(stderr, "bumpMap: %s\n", error.c_str());
    CHECK(standard.diagnostics.empty());
    const auto fragment = s::WgslEmitter::emit(standard.fragment, 1);
    CHECK(fragment.ok() && fragment.code.find("front_facing") != std::string::npos &&
          fragment.code.find("dpdx") != std::string::npos && fragment.code.find("t_relief") != std::string::npos);
    // A height computed from a texture samples that texture at the same two shifted uvs, as r187's getUV context does.
    // Screen derivatives of the finished height come in 2x2 blocks and draw steps along each edge.
    variant.nodes.normalNode = tn::abi::tslCall("bumpMap", nullptr,
        {TslArg::of(g::mul(g::sub(g::swizzle(height, "x"), g::float_(0.4)), g::float_(3)))}, serial);
    const auto computed = s::buildStandard(s::StandardMaterial{}, variant);
    CHECK(computed.diagnostics.empty());
    const std::string code = s::WgslEmitter::emit(computed.fragment, 1).code;
    size_t samples = 0;
    for (size_t at = 0; (at = code.find("(t_relief,", at)) != std::string::npos; ++at) ++samples;
    std::fprintf(stderr, "bumpMap: %zu samples of a computed height\n", samples);
    CHECK(samples == 3);
    // A height without a texture takes its screen-space derivatives directly.
    const auto nodeHeight = tn::abi::tslCall("bumpMap", nullptr, {TslArg::of(g::swizzle(g::uv(), "x"))}, serial);
    CHECK(nodeHeight != nullptr);
    bool refused = false;
    try { tn::abi::tslCall("bumpMap", nullptr, {}, serial); } catch (const std::exception&) { refused = true; }
    CHECK(refused);
    // texture(map, a) and texture(map, b) share one binding, as r187 merges TextureNodes by value.uuid; another
    // texture keeps its own.
    const auto texel = [] {
        auto t = std::make_shared<tn::engine::DataTexture>();
        t->setImage({255, 255, 255, 255}, "Uint8Array", 1, 1, 1023, 1009);
        return t;
    };
    const auto map = texel(), other = texel();
    const auto read = [&](const std::shared_ptr<tn::engine::DataTexture>& t, double u) {
        return tn::abi::tslCall("texture", nullptr,
            {TslArg::objectOf("DataTexture", t), TslArg::of(g::vec2({g::float_(u), g::float_(0)}))}, serial);
    };
    CHECK(read(map, 0)->name == read(map, 0.5)->name);
    CHECK(read(map, 0)->name != read(other, 0)->name);
}

// varying(attribute).setInterpolation("flat"): a categorical per-instance value (core's tnPublishedLodRange)
// reaches the fragment unblended, flat in both stages; another mode refuses by name.
void tsl_flat_varying() {
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto carried = tn::abi::tslCall("varying", nullptr, {TslArg::of(g::attribute("range", s::Type::vec(2)))}, serial);
    const auto self = TslArg::of(carried);
    const auto flat = tn::abi::tslCall("setInterpolation", &self, {TslArg::of(std::string("flat"))}, serial);
    CHECK(flat && flat->name.starts_with("tnFlat"));
    if (!flat) return;
    s::VertexVariant variant;
    variant.nodes.colorNode = g::vec4({g::swizzle(flat, "x"), g::float_(0), g::float_(0), g::float_(1)});
    const auto standard = s::buildStandard(s::StandardMaterial{}, variant);
    CHECK(standard.diagnostics.empty());
    const auto vertex = s::WgslEmitter::emit(standard.vertex, 0), fragment = s::WgslEmitter::emit(standard.fragment, 1);
    CHECK(vertex.ok() && vertex.code.find("@interpolate(flat) @location") != std::string::npos);
    CHECK(fragment.ok() && fragment.code.find("@interpolate(flat) @location") != std::string::npos);
    bool refused = false;
    try { tn::abi::tslCall("setInterpolation", &self, {TslArg::of(std::string("linear"))}, serial); } catch (const std::exception&) { refused = true; }
    CHECK(refused);
}

// A positionNode that reads positionWorld (wind sway keyed by world position) lowers in the vertex stage, as
// modelMatrix * positionLocal, in the lit program and in the shadow depth program (buildBasic).
void vertex_position_world() {
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    const auto world = g::varying("positionWorld", s::Type::vec(3));  // tslConstants' positionWorld
    const auto sway = g::add(g::positionLocal(), g::vec3({g::sin(g::swizzle(world, "x")), g::float_(0), g::float_(0)}));
    s::VertexVariant variant;
    variant.nodes.positionNode = sway;
    const auto lit = s::buildStandard(s::StandardMaterial{}, variant);
    for (const auto& error : lit.diagnostics) std::fprintf(stderr, "lit: %s\n", error.c_str());
    CHECK(lit.diagnostics.empty() && lit.vertex.ok());
    const auto depth = s::buildBasic(variant);
    CHECK(depth.vertex.ok());
    CHECK(s::WgslEmitter::emit(depth.vertex, 0).ok());
}

void post_output_depth_has_a_vertex_output() {
    namespace g = tn::engine::shader::graph;
    namespace s = tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto depth = tn::abi::tslCall("depth", nullptr, {}, serial);
    const auto post = g::serializedPost(g::vec4({depth, depth, depth, g::float_(1.0f)}));
    const auto programs = s::buildOutput(std::nullopt, false, &post);
    CHECK(programs.vertex.hasOutput("positionView"));
    CHECK(s::WgslEmitter::emit(programs.vertex, 1).ok() && s::WgslEmitter::emit(programs.fragment, 1).ok());
}

// PRD-617: a glTF skin binds with an identity bind matrix, so before the first frame `bindMatrixInverse` is still the
// identity. The shooter measures its rifle then with updateWorldMatrix; the bounds must still cancel the mesh's own
// world matrix, else the rifle turns a quarter-turn and the muzzle and the aiming optic move.
void skinned_bounds_before_the_first_frame() {
    using namespace tn::engine;
    Group root;
    root.rotation.x = -1.5707963267948966;
    auto geometry = std::make_shared<BufferGeometry>();
    geometry->setAttribute("position", BufferAttribute::fromDoubles(Scalar::F32, {1, 2, 3}, 3));
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::F32, {0, 0, 0, 0}, 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromDoubles(Scalar::F32, {1, 0, 0, 0}, 4));
    auto bone = std::make_shared<Bone>();
    SkinnedMesh mesh(geometry, std::make_shared<Material>(MaterialType::Basic));
    root.add(*bone);
    root.add(mesh);
    root.updateWorldMatrix(false, true);
    Matrix4 inverse;
    inverse.copy(bone->matrixWorld).invert();
    const Matrix4 identity;
    mesh.bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}, std::vector<Matrix4>{inverse}), &identity);
    Box3 box;
    box.setFromObject(mesh);
    const auto near = [](double a, double b) { return std::abs(a - b) < 1e-9; };
    CHECK(near(box.min.x, 1) && near(box.min.y, 2) && near(box.min.z, 3));
    CHECK(near(box.max.x, 1) && near(box.max.y, 2) && near(box.max.z, 3));
}

// PRD-617: three's mat2(a, b, c, d) with four plain numbers builds a Matrix2, whose constructor is row-major, while the
// same call with any node argument emits the WGSL constructor, which is column-major. The rain template's fbm octave
// rotation reads it, so a transposed matrix moved its terrain and every tree on it.
void tsl_mat2_scalar_order() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto dumped = [&](std::vector<TslArg> args) {
        const auto matrix = tn::abi::tslCall("mat2", nullptr, args, serial);
        CHECK(matrix != nullptr);
        tn::engine::shader::Program p(tn::engine::shader::Stage::Fragment);
        tn::engine::shader::tsl::Build build(p);
        p.output("color", g::lower(g::vec4({g::mul(matrix, g::vec2({g::float_(1), g::float_(0)})), g::float_(0), g::float_(1)}), p));
        return p.dump(true);
    };
    const auto node = [](double n) { return TslArg::of(g::float_(n)); };
    // Constants: the arguments read row by row, so the columns are (a, c) and (b, d).
    CHECK(dumped({TslArg::of(1.0), TslArg::of(2.0), TslArg::of(3.0), TslArg::of(4.0)}) ==
          dumped({node(1), node(3), node(2), node(4)}));
    // Any node argument: column by column, untouched.
    CHECK(dumped({node(1), node(2), node(3), node(4)}) != dumped({node(1), node(3), node(2), node(4)}));
    CHECK(dumped({TslArg::of(1.0), node(2), TslArg::of(3.0), TslArg::of(4.0)}) == dumped({node(1), node(2), node(3), node(4)}));
}

// PRD-775: core denoises GTAO's red-only field (packages/core/src/look/world-environment.ts:1323-1378,
// `denoise(contact.getTextureNode(), ...)` over a RedFormat contact target), so that pass's value is one channel and
// its fp32 target keeps one lane (R32Float): the four-lane RGBA32Float it held costs 16 bytes per texel, 0.6 ms of the
// stress lab's frame. The chain is authored through the same calls core makes, convertToTexture included.
void denoise_over_a_red_field_keeps_one_lane() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto depth = g::texture("depth", g::uv());
    const auto normal = g::texture("normal", g::uv());
    const auto ao = tn::abi::tslCall("ao", nullptr, {TslArg::of(depth), TslArg::of(normal), TslArg::other()}, serial);
    CHECK(ao && ao->post && ao->post->kind == "GTAONode");
    // DenoiseNode converts its own input (DenoiseNode.js: convertToTexture(node)): the filter reads a copy target.
    const auto filtered = tn::abi::tslCall(
        "denoise", nullptr, {TslArg::of(ao), TslArg::of(depth), TslArg::of(normal), TslArg::other()}, serial);
    CHECK(filtered && filtered->post && filtered->post->kind == "DenoiseNode");
    const auto colour = tn::abi::tslCall(
        "denoise", nullptr,
        {TslArg::of(g::texture("ssgi", g::uv())), TslArg::of(depth), TslArg::of(normal), TslArg::other()}, serial);
    CHECK(colour && colour->post && colour->post->kind == "DenoiseNode");
    const auto passes = g::postPasses(g::add(g::swizzle(filtered, "r"), g::swizzle(colour, "r")));
    const g::PostPass* contact = nullptr;
    const g::PostPass* narrow = nullptr;
    const g::PostPass* wide = nullptr;
    for (const auto& pass : passes) {
        if (pass.output == ao->name) contact = &pass;
        if (pass.output == filtered->name) narrow = &pass;
        if (pass.output == colour->name) wide = &pass;
    }
    // GTAO writes three's RedFormat + UnsignedByteType: R8Unorm.
    CHECK(contact && contact->redFormat && !contact->float32);
    // The denoise of that field is (occlusion, 0, 0, 1) over it: fp32, one lane, reading ao directly with no copy pass.
    CHECK(passes.size() == 3);
    CHECK(narrow && narrow->float32);
    CHECK(narrow && narrow->redFormat);
    CHECK(narrow && narrow->reads.at("input") == ao->name);
    // A denoise of a colour field (SSGI's gather) keeps its lanes in RGBA16Float (not RGBA32Float).
    CHECK(wide && !wide->float32);
    CHECK(wide && !wide->redFormat);

    const auto hitShare = tn::abi::tslCall(
        "denoise", nullptr, {TslArg::of(g::texture("ssgi", g::uv())), TslArg::of(depth),
                            TslArg::of(normal), TslArg::other(), TslArg::of(2.0)}, serial);
    const auto packed = tn::abi::tslCall(
        "denoise", nullptr, {TslArg::of(hitShare), TslArg::of(depth), TslArg::of(normal),
                            TslArg::other(), TslArg::of(1.0)}, serial);
    const auto bothFields = g::add(g::swizzle(packed, "r"), g::swizzle(packed, "a"));
    const auto packedPasses = g::postPasses(bothFields);
    CHECK(packedPasses.size() == g::postPasses(g::swizzle(packed, "a")).size());
    const auto checkPackedPass = [&](const g::Node& node, bool convertsHitShare) {
        const auto pass = std::find_if(packedPasses.begin(), packedPasses.end(), [&](const g::PostPass& candidate) {
            return candidate.output == node->name;
        });
        CHECK(pass != packedPasses.end());
        if (pass == packedPasses.end()) return;
        CHECK(!pass->float32 && !pass->redFormat);
        const auto& wgsl = pass->package.variants.at(0).stages.at(1).wgsl.code;
        CHECK(wgsl.find("const packedSsgi = true") != std::string::npos);
        CHECK(wgsl.find(convertsHitShare ? "const aoFromHitShare = true" : "const aoFromHitShare = false") != std::string::npos);
    };
    checkPackedPass(hitShare, true);
    checkPackedPass(packed, false);
}

void starter_post_bindings() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto call = [&](const char* name, std::vector<TslArg> args) {
        const auto result = tn::abi::tslCall(name, nullptr, args, serial);
        CHECK(result != nullptr);
        return result;
    };
    const auto scene = g::texture("scene", g::uv());
    const auto rtt = call("rtt", {TslArg::of(scene), TslArg::of(64.0), TslArg::of(32.0),
                                  TslArg::of(1003.0), TslArg::of(1003.0)});
    if (!rtt) return;
    auto passes = g::postPasses(rtt);
    CHECK(passes.size() == 1 && passes[0].width == 64 && passes[0].height == 32);
    const double scale = 0.5, width = 80, no = 0, yes = 1;
    CHECK(tn::abi::tslEffectParameter(rtt, "resolutionScale", &scale) == scale);
    CHECK(tn::abi::tslEffectParameter(rtt, "width", &width) == width);
    CHECK(tn::abi::tslEffectParameter(rtt, "autoUpdate", &no) == no);
    CHECK(tn::abi::tslEffectParameter(rtt, "textureNeedsUpdate", &yes) == yes);
    passes = g::postPasses(rtt);
    CHECK(passes[0].width == 80 && passes[0].resolutionScale == 0.5 && !passes[0].autoUpdate);
    // The author labels a pass with a GPU stage; the pass carries it, and an unknown stage is refused.
    const double gather = g::kStageScreenSpaceGi, unknown = 7;
    CHECK(passes[0].stage == g::kStageNone);
    CHECK(tn::abi::tslEffectParameter(rtt, "stage", &gather) == gather);
    CHECK(tn::abi::tslEffectParameter(rtt, "stage", nullptr) == gather);
    CHECK(g::postPasses(rtt)[0].stage == g::kStageScreenSpaceGi);
    bool stageRefused = false;
    try { tn::abi::tslEffectParameter(rtt, "stage", &unknown); } catch (const std::exception&) { stageRefused = true; }
    CHECK(stageRefused);
    CHECK(tn::abi::tslEffectParameter(rtt, "stage", nullptr) == gather);
    const auto actualTarget = tn::engine::RenderTarget::make(64, 32, 1016);
    CHECK(actualTarget->texture->minFilter == 1006);
    const auto quad = std::make_shared<tn::engine::Mesh>();
    quad->material = std::make_shared<tn::engine::Material>(tn::engine::MaterialType::Basic, true);
    quad->material->nodes.fragmentNode = scene;
    const auto self = TslArg::of(rtt);
    CHECK(tn::abi::tslCall("__rtt", &self,
                           {TslArg::objectOf("RenderTarget", actualTarget), TslArg::objectOf("Mesh", quad)},
                           serial) == rtt);
    CHECK(rtt->rtt->target == actualTarget && rtt->rtt->quad == quad);
    actualTarget->setSize(123, 45);
    CHECK(tn::abi::tslEffectParameter(rtt, "actualWidth", nullptr) == 123);
    CHECK(tn::abi::tslEffectParameter(rtt, "actualHeight", nullptr) == 45);
    const auto vertexScale = g::uniform("rttVertexScale", tn::engine::shader::Type::f32(), {0.5f});
    quad->material->nodes.vertexNode = g::vec4(
        {g::mul(g::attribute("position", tn::engine::shader::Type::vec(2)), vertexScale), g::float_(0), g::float_(1)});
    const auto materialGraph = g::postPasses(rtt);
    CHECK(materialGraph.size() == 1 && materialGraph[0].rtt->material == quad->material);
    CHECK(materialGraph[0].package.errors.empty());
    const auto& rttVertex = materialGraph[0].package.variants.at(0).stages[0];
    CHECK(rttVertex.wgsl.ok() && rttVertex.wgsl.code.find("@group(1)") != std::string::npos);
    CHECK(materialGraph[0].uniforms.at("rttVertexScale")[0] == 0.5f);

    bool badQuad = false;
    try {
        tn::abi::tslCall("__rtt", &self, {TslArg::of(1.0), TslArg::of(2.0)}, serial);
    } catch (const std::exception& e) {
        badQuad = std::string(e.what()).find("QuadMesh") != std::string::npos;
    }
    CHECK(badQuad);
    const auto lifecycle = call("traa", {TslArg::of(scene), TslArg::of(g::texture("depth", g::uv())),
                                         TslArg::of(g::texture("velocity", g::uv())), TslArg::other()});
    for (size_t i = 0; i < 16; ++i) {
        const double projection = 0.125 * i;
        const auto name = "projection" + std::to_string(i);
        CHECK(tn::abi::tslEffectParameter(lifecycle, name, &projection) == projection);
        CHECK(lifecycle->post->originalProjection[i] == projection);
    }
    CHECK(tn::abi::tslEffectParameter(lifecycle, "viewOffset", &yes) == 1);
    CHECK(lifecycle->post->viewOffset);
    CHECK(tn::abi::tslEffectParameter(lifecycle, "viewOffset", &no) == 0);
    CHECK(!lifecycle->post->viewOffset);
    tn_context_t* context = nullptr;
    tn_diagnostic_t diagnostic{};
    const auto version = tn_engine_version();
    CHECK(tn_context_create(&context, &version, &diagnostic) == TN_OK);
    tn_handle_t depth{};
    const tn_value_t depthArgs[]{num(64.0), num(32.0)};
    CHECK(tn_construct(context, "DepthTexture", depthArgs, 2, &depth, &diagnostic) == TN_OK);
    if (depth.type) {
        const auto compare = num(518);
        CHECK(tn_set(depth, "compareFunction", &compare, &diagnostic) == TN_OK);
        const auto* object = tn::abi::objectOf(depth);
        const auto sampled = call("texture", {TslArg::objectOf("DepthTexture", object->ptr), TslArg::of(g::uv())});
        tn::engine::shader::Program p(tn::engine::shader::Stage::Fragment);
        tn::engine::shader::tsl::Build build(p);
        const auto value = g::lower(sampled, p);
        p.output("color", p.construct(tn::engine::shader::Type::vec(4), {value}));
        const auto stage = tn::engine::shader::buildStage(p);
        CHECK(stage.wgsl.ok());
        CHECK(stage.wgsl.code.find("texture_depth_2d") != std::string::npos);
        CHECK(stage.wgsl.code.find("textureLoad") != std::string::npos);
        CHECK(stage.wgsl.code.find("sampler_comparison") == std::string::npos);
        CHECK(stage.wgsl.code.find("textureSampleCompare") == std::string::npos);
        tn_handle_t target{};
        CHECK(tn_construct(context, "RenderTarget", depthArgs, 2, &target, &diagnostic) == TN_OK);
        const auto attachment = ref(depth);
        CHECK(tn_set(target, "depthTexture", &attachment, &diagnostic) == TN_OK);
        tn_value_t attached{};
        CHECK(tn_get(target, "depthTexture", &attached, &diagnostic) == TN_OK && same(attached.handle, depth));
        CHECK(tn_object_release(depth, &diagnostic) == TN_OK);
        CHECK(tn_get(target, "depthTexture", &attached, &diagnostic) == TN_OK);
    }
    {
        // three's RenderTarget options: the exposure meter reads its 1x1 target with nearest filters.
        const tn_value_t nearest[]{
            {TN_VALUE_STRING, 0, 0, {}, 0, "type", 4, {}}, num(1015.0),
            {TN_VALUE_STRING, 0, 0, {}, 0, "minFilter", 9, {}}, num(1003.0),
            {TN_VALUE_STRING, 0, 0, {}, 0, "magFilter", 9, {}}, num(1003.0),
            {TN_VALUE_STRING, 0, 0, {}, 0, "depthBuffer", 11, {}}, boolean(false)};
        tn_value_t options{};
        options.kind = TN_VALUE_RECORD;
        options.count = 4;
        options.values = nearest;
        const tn_value_t metered[]{num(1.0), num(1.0), options};
        tn_handle_t meter{};
        CHECK(tn_construct(context, "RenderTarget", metered, 3, &meter, &diagnostic) == TN_OK);
        if (meter.type) {
            const auto made = std::static_pointer_cast<tn::engine::RenderTarget>(tn::abi::objectOf(meter)->ptr);
            CHECK(made->texture->minFilter == 1003 && made->texture->magFilter == 1003);
        }
        const tn_value_t mipmapped[]{{TN_VALUE_STRING, 0, 0, {}, 0, "minFilter", 9, {}}, num(1008.0)};
        tn_value_t bad{};
        bad.kind = TN_VALUE_RECORD;
        bad.count = 1;
        bad.values = mipmapped;
        const tn_value_t rejected[]{num(1.0), num(1.0), bad};
        tn_handle_t none{};
        CHECK(tn_construct(context, "RenderTarget", rejected, 3, &none, &diagnostic) == TN_ERROR_UNSUPPORTED);
        tn_diagnostic_release(&diagnostic);
        // three r188's SkyMesh noise: a plain target with generateMipmaps keeps a chain for that filter.
        const tn_value_t chained[]{{TN_VALUE_STRING, 0, 0, {}, 0, "minFilter", 9, {}}, num(1008.0),
                                   {TN_VALUE_STRING, 0, 0, {}, 0, "generateMipmaps", 15, {}}, boolean(true)};
        tn_value_t chainOptions{};
        chainOptions.kind = TN_VALUE_RECORD;
        chainOptions.count = 2;
        chainOptions.values = chained;
        const tn_value_t chainArgs[]{num(256.0), num(256.0), chainOptions};
        tn_handle_t chain{};
        CHECK(tn_construct(context, "RenderTarget", chainArgs, 3, &chain, &diagnostic) == TN_OK);
        if (chain.type) {
            const auto made = std::static_pointer_cast<tn::engine::RenderTarget>(tn::abi::objectOf(chain)->ptr);
            CHECK(made->layers == 1 && !made->texture->array && made->texture->generateMipmaps &&
                  made->texture->minFilter == 1008);
        }
        // The same filter on an array target (three's `depth`, the impostor bake's atlas, PRD-858) keeps a mip chain.
        const tn_value_t layered[]{
            {TN_VALUE_STRING, 0, 0, {}, 0, "minFilter", 9, {}}, num(1008.0),
            {TN_VALUE_STRING, 0, 0, {}, 0, "depth", 5, {}}, num(16.0),
            {TN_VALUE_STRING, 0, 0, {}, 0, "count", 5, {}}, num(2.0),
            {TN_VALUE_STRING, 0, 0, {}, 0, "generateMipmaps", 15, {}}, boolean(true)};
        tn_value_t arrayOptions{};
        arrayOptions.kind = TN_VALUE_RECORD;
        arrayOptions.count = 4;
        arrayOptions.values = layered;
        const tn_value_t arrayArgs[]{num(8.0), num(8.0), arrayOptions};
        tn_handle_t array{};
        CHECK(tn_construct(context, "RenderTarget", arrayArgs, 3, &array, &diagnostic) == TN_OK);
        if (array.type) {
            const auto made = std::static_pointer_cast<tn::engine::RenderTarget>(tn::abi::objectOf(array)->ptr);
            CHECK(made->layers == 16 && made->more.size() == 1 && made->more[0]->layers == 16);
            for (const auto& texture : tn::engine::RenderTarget::texturesOf(*made))
                CHECK(texture->array && texture->isArrayTexture && texture->depth() == 16 && texture->generateMipmaps && texture->minFilter == 1008);
        }
    }
    CHECK(tn_context_destroy(context, &diagnostic) == TN_OK);
    std::string authoredSource = "fn authoredArea(sample: u32, lo: vec2<f32>, hi: vec2<f32>) -> f32 { return f32(sample) + dot(hi-lo, hi-lo); }";
    std::string authoredName = "authoredArea";
    if (const char* source = std::getenv("TN_AUTHORED_WGSL_SOURCE")) {
        std::ifstream input(source); CHECK(input.good());
        authoredSource.assign(std::istreambuf_iterator<char>(input), {}); authoredName = "currentSampleArea";
    }
    const auto authored = call("wgslFunction", {TslArg::of(authoredSource),
        TslArg::of(authoredName), TslArg::of(std::string("float")),
        TslArg::of(std::string("uint")), TslArg::of(std::string("vec2")), TslArg::of(std::string("vec2"))});
    if (!authored) return;
    const auto authoredReceiver = TslArg::of(authored);
    const auto invoked = tn::abi::tslCall("invoke", &authoredReceiver,
        {TslArg::of(g::uint_(1)), TslArg::of(g::vec2({g::float_(0)})), TslArg::of(g::vec2({g::float_(1)}))}, serial);
    CHECK(invoked != nullptr);
    {
        tn::engine::shader::Program p(tn::engine::shader::Stage::Fragment);
        tn::engine::shader::tsl::Build build(p);
        const auto value = g::lower(invoked, p);
        p.output("color", p.construct(tn::engine::shader::Type::vec(4), {value}));
        const auto stage = tn::engine::shader::buildStage(p);
        CHECK(stage.wgsl.ok() && p.ok());
        CHECK(stage.wgsl.code.find("fn " + authoredName) != std::string::npos);
        if (const char* output = std::getenv("TN_AUTHORED_WGSL_OUTPUT")) std::ofstream(output) << stage.wgsl.code;
    }
    const auto sun = std::make_shared<tn::engine::DirectionalLight>();
    const auto shadowMatrix = call("lightShadowMatrix", {TslArg::objectOf("DirectionalLight", sun)});
    if (!shadowMatrix) return;
    CHECK(shadowMatrix->name == "authoredLightShadowMatrix" + std::to_string(sun->id()));
    // three's lights([...]) for NodeMaterial.lightsNode: one engine object per light, kept in order; a non-light is refused.
    const auto cabin = std::make_shared<tn::engine::PointLight>();
    const auto chosen = call("lights", {TslArg::objectOf("PointLight", cabin), TslArg::objectOf("DirectionalLight", sun)});
    if (!chosen) return;
    CHECK(chosen->kind == g::Kind::Struct && chosen->name == "lights" && chosen->args.size() == 2);
    CHECK(chosen->args[0]->object == cabin && chosen->args[1]->object == sun);
    const auto ies = std::make_shared<tn::engine::IESSpotLight>();
    const auto profile = TslArg::objectOf("IESSpotLight", ies);
    const auto projected = call("lightShadowMatrix", {profile});
    CHECK(projected && projected->object == ies &&
          projected->name == "authoredLightShadowMatrix" + std::to_string(ies->id()));
    const auto mixed = call("lights", {TslArg::objectOf("PointLight", cabin), profile});
    CHECK(mixed && mixed->kind == g::Kind::Struct && mixed->name == "lights" && mixed->args.size() == 2 &&
          mixed->args[0]->object == cabin && mixed->args[1]->object == ies);
    bool refusedLights = false;
    try { tn::abi::tslCall("lights", nullptr, {TslArg::of(g::float_(1))}, serial); } catch (const std::exception&) { refusedLights = true; }
    CHECK(refusedLights);
    {
        const auto buffer = g::storage("rejection", tn::engine::shader::Type::u32());
        auto element = std::make_shared<g::NodeData>(*buffer.element(g::uint_(0)));
        *element->atomic = true;
        tn::abi::TslScopes scopes;
        g::Node ignored, body;
        CHECK(scopes.call("scope:open", nullptr, {}, ignored));
        CHECK(scopes.call("atomicStore", nullptr, {TslArg::of(element), TslArg::of(g::uint_(0))}, ignored));
        CHECK(scopes.call("atomicAdd", nullptr, {TslArg::of(element), TslArg::of(g::uint_(1))}, ignored));
        CHECK(scopes.call("scope:close", nullptr, {}, body));
        tn::engine::shader::Program p(tn::engine::shader::Stage::Compute);
        tn::engine::shader::tsl::Build build(p);
        g::lower(body, p);
        const auto stage = tn::engine::shader::buildStage(p);
        CHECK(stage.wgsl.ok() && p.ok());
        CHECK(stage.wgsl.code.find("array<atomic<u32>>") != std::string::npos);
        CHECK(stage.wgsl.code.find("atomicStore") < stage.wgsl.code.find("atomicAdd"));
        if (const char* output = std::getenv("TN_ATOMIC_WGSL_OUTPUT")) std::ofstream(output) << stage.wgsl.code;
    }
    // three's atomicSub/Max/Min/And/Or/Xor (prd476 bounds its particles with atomicMax and atomicMin): each lowers to
    // its own WGSL builtin on the same atomic element, in statement order.
    {
        const auto buffer = g::storage("bounds", tn::engine::shader::Type::i32());
        auto element = std::make_shared<g::NodeData>(*buffer.element(g::uint_(0)));
        *element->atomic = true;
        tn::abi::TslScopes scopes;
        g::Node ignored, body;
        CHECK(scopes.call("scope:open", nullptr, {}, ignored));
        const std::vector<std::string> functions{"atomicSub", "atomicMax", "atomicMin", "atomicAnd", "atomicOr", "atomicXor"};
        for (const auto& function : functions)
            CHECK(scopes.call(function.c_str(), nullptr, {TslArg::of(element), TslArg::of(g::int_(3))}, ignored));
        CHECK(scopes.call("scope:close", nullptr, {}, body));
        tn::engine::shader::Program p(tn::engine::shader::Stage::Compute);
        tn::engine::shader::tsl::Build build(p);
        g::lower(body, p);
        const auto stage = tn::engine::shader::buildStage(p);
        CHECK(stage.wgsl.ok() && p.ok());
        size_t at = 0;
        for (const auto& function : functions) {
            const size_t found = stage.wgsl.code.find(function + "(&s_", at);
            CHECK(found != std::string::npos);
            at = found == std::string::npos ? at : found;
        }
    }
    const auto temporal = call("traa", {TslArg::of(scene), TslArg::of(g::texture("depth", g::uv())),
                                      TslArg::of(g::texture("velocity", g::uv())), TslArg::other()});
    if (!temporal) return;
    CHECK(g::postPasses(temporal).empty());
    CHECK(g::traaEffect(temporal) == temporal->post);
    const double threshold = 0.002;
    CHECK(tn::abi::tslEffectParameter(temporal, "depthThreshold", &threshold) == float(threshold));
    CHECK(tn::abi::tslEffectParameter(temporal, "depthThreshold", nullptr) == float(threshold));
    bool refused = false;
    try { call("traa", {TslArg::of(g::mul(scene, g::float_(0.5))), TslArg::of(scene), TslArg::of(scene), TslArg::other()}); }
    catch (const std::exception& error) { refused = std::string(error.what()).find("TN_NATIVE_TRAA_INPUT") != std::string::npos; }
    CHECK(refused);
    // Over a texture the graph drew (convertToTexture of a frame its effects changed) the resolve is a pass of the graph:
    // the composite's own pass, then the resolve, which the renderer draws.
    const auto composite = call("convertToTexture", {TslArg::of(g::mul(scene, g::float_(0.5)))});
    if (!composite) return;
    const auto late = call("traa", {TslArg::of(composite), TslArg::of(g::texture("depth", g::uv())),
                                    TslArg::of(g::texture("velocity", g::uv())), TslArg::other()});
    if (!late) return;
    CHECK(g::traaEffect(late) == late->post);
    CHECK(g::traaResolvesLate(*late->post));
    CHECK(late->name != "scene" && late->name.starts_with("native_traa_"));
    CHECK(!g::traaResolvesLate(*temporal->post));
    const auto latePasses = g::postPasses(late);
    CHECK(latePasses.size() == 2);
    if (latePasses.size() == 2) {
        CHECK(latePasses.back().host == "traa" && latePasses.back().output == late->name);
        CHECK(latePasses.back().reads.at("beauty") == composite->name && latePasses.back().reads.at("depth") == "depth");
        CHECK(latePasses.front().host.empty() && latePasses.front().output == composite->name);
    }
    const auto compile = [&](g::Node root) {
        const auto post = g::serializedPost(root);
        auto programs = tn::engine::shader::buildOutput(std::nullopt, false, &post, false);
        const auto fragment = tn::engine::shader::buildStage(programs.fragment);
        CHECK(fragment.wgsl.ok());
        CHECK(programs.fragment.diagnostics().empty());
        return fragment;
    };
    // An early resolve's "scene" is the unresolved colour inside a render target, so it is drawn to a texture of its own.
    CHECK(call("convertToTexture", {TslArg::of(temporal)})->kind == g::Kind::RenderTexture);
    for (const auto& effect : {late}) {
        const auto texture = call("convertToTexture", {TslArg::of(effect)});
        CHECK(texture->kind == g::Kind::Texture && texture->name == effect->name);
        CHECK(call("convertToTexture", {TslArg::of(texture)}) == texture);
        const auto self = TslArg::of(texture);
        const auto sampled = tn::abi::tslCall("sample", &self, {TslArg::of(g::uv())}, serial);
        const auto texel = call("ivec2", {TslArg::of(0.0), TslArg::of(0.0)});
        const auto loaded = call("textureLoad", {self, TslArg::of(texel)});
        const auto size = call("textureSize", {self});
        for (const auto& consumer : {texture, sampled, loaded, size}) {
            CHECK(g::traaEffect(consumer) == effect->post);
            const auto retained = g::postPasses(consumer);
            CHECK(retained.size() == 2u);
            if (retained.size() == 2)
                CHECK(retained.back().host == "traa" && retained.back().output == effect->name);
        }
        compile(sampled);
        compile(loaded);
    }
    // `.level(n)` on a render texture reads it at an explicit level, as the motion blur's loop does.
    const auto compositeSelf = TslArg::of(composite);
    const auto leveled = tn::abi::tslCall("level", &compositeSelf, {TslArg::of(g::float_(0))}, serial);
    CHECK(leveled && leveled->kind == g::Kind::RenderTexture && leveled->args.size() == 3 &&
          leveled->name == composite->name);
    if (leveled)
        CHECK(compile(leveled).wgsl.code.find("textureSampleLevel(t_" + composite->name) !=
              std::string::npos);
    const auto intensity = g::uniform("grainIntensity", tn::engine::shader::Type::f32(), {0.2f});
    const auto film = call("film", {TslArg::of(scene), TslArg::of(intensity), TslArg::other()});
    if (!film) return;
    const auto grain = compile(film);
    bool hasClock = false, hasIntensity = false;
    for (const auto& field : grain.uniforms) {
        hasClock |= field.name == "time";
        hasIntensity |= field.name == "grainIntensity";
    }
    CHECK(hasClock && hasIntensity);
    const auto key = g::key(film);
    g::setUniformValues(intensity, {0.7f});
    CHECK(g::key(film) == key);
    CHECK(g::uniforms(film).at("grainIntensity").at(0) == 0.7f);
    // uniform(matrix4).value = next: a mat4 uniform takes its 16 column-major lanes (sky.ts's camera matrix).
    {
        const auto mat = g::uniform("skyMatrix", tn::engine::shader::Type::mat(4, 4), std::vector<double>(16, 0.0));
        std::vector<double> lanes(16, 0.0);
        lanes[5] = 2.0;
        bool accepted = true;
        try { g::setUniformValues(mat, lanes); } catch (const std::exception&) { accepted = false; }
        CHECK(accepted && mat->values.at(5) == 2.0);
        bool refusedShort = false;
        try { g::setUniformValues(mat, std::vector<double>(4, 0.0)); } catch (const std::exception&) { refusedShort = true; }
        CHECK(refusedShort);
    }
    const auto volume = std::make_shared<tn::engine::DataTexture>();
    volume->volume = true;
    volume->setImage(std::vector<double>(32, 0.5), "Float32Array", 2, 2, 1023, 1015);
    volume->depth() = 2;
    const auto lut = call("texture3D", {TslArg::objectOf("Data3DTexture", volume)});
    if (!lut) return;
    const auto graded = call("lut3D", {TslArg::of(scene), TslArg::of(lut), TslArg::of(2.0), TslArg::of(intensity)});
    if (!graded) return;
    const auto grade = compile(graded);
    bool hasVolume = false;
    for (const auto& binding : grade.bindings) hasVolume |= binding.volume;
    CHECK(hasVolume);
    // Two reads of one volume are one binding, as two texture() reads of one map are: a baked noise read 44
    // times a pixel otherwise took 212 sampled textures, past the stage limit of 48.
    {
        const auto at = [&](double s) {
            return call("texture3D", {TslArg::objectOf("Data3DTexture", volume),
                                      TslArg::of(g::vec3({g::float_(s), g::float_(s), g::float_(s)}))});
        };
        const auto first = at(0.25), second = at(0.75);
        CHECK(first && second);
        if (first && second) {
            const auto stage = compile(g::add(first, second));
            int volumes = 0;
            for (const auto& binding : stage.bindings) volumes += binding.volume && binding.name.rfind("t_", 0) == 0 ? 1 : 0;
            CHECK(volumes == 1);
        }
    }
    // A DataArrayTexture samples as texture_2d_array: texture(array, uv).depth(layer) reads (uv, layer), and a
    // texture(array, uv) alone reads layer 0. A texture that is not an array refuses depth(layer).
    {
        const auto layers = std::make_shared<tn::engine::DataTexture>();
        layers->array = true;
        layers->setImage(std::vector<double>(48, 128), "Uint8Array", 2, 2, 1023, 1009);
        layers->depth() = 3;
        const auto sampled = call("texture", {TslArg::objectOf("DataArrayTexture", layers)});
        const auto sampledReceiver = sampled ? TslArg::of(sampled) : TslArg::other();
        const auto layered = sampled ? tn::abi::tslCall("depth", &sampledReceiver, {TslArg::of(g::int_(2))}, serial) : nullptr;
        CHECK(layered != nullptr);
        if (layered) {
            const auto stage = compile(g::vec4({g::swizzle(layered, "xyz"), g::float_(1)}));
            bool hasArray = false;
            for (const auto& binding : stage.bindings) hasArray |= binding.array && !binding.volume;
            CHECK(hasArray);
            CHECK(stage.wgsl.code.find("texture_2d_array<f32>") != std::string::npos);
            CHECK(stage.wgsl.code.find("textureSample(t_" + layered->name + ", smp_" + layered->name) != std::string::npos);
            CHECK(stage.wgsl.code.find("i32(floor(") != std::string::npos);
            // three's depth(layer).sample(uv) keeps the layer (PRD-858: the impostor surface reads its views so).
            const auto layeredReceiver = TslArg::of(layered);
            const auto planarUv = g::attribute("planarUv", tn::engine::shader::Type::vec(2));
            const auto projectedUv = g::add(g::mul(planarUv, g::float_(0.5)), g::float_(0.25));
            const auto resampled = tn::abi::tslCall("sample", &layeredReceiver, {TslArg::of(projectedUv)}, serial);
            CHECK(resampled != nullptr && resampled->args[0]->type == tn::engine::shader::Type::vec(3));
            if (resampled) {
                const auto code = compile(g::vec4({g::swizzle(resampled, "xyz"), g::float_(1)})).wgsl.code;
                CHECK(code.find("i32(floor(") != std::string::npos);
                CHECK(code.find("planarUv") != std::string::npos);
                CHECK(resampled->args[0]->args.size() == 2 && layered->args[0]->args.size() == 2 &&
                      resampled->args[0]->args[1] == layered->args[0]->args[1]);
            }
            const auto flat = compile(g::vec4({g::swizzle(sampled, "xyz"), g::float_(1)}));
            CHECK(sampled->args[0]->type == tn::engine::shader::Type::vec(2));
            CHECK(flat.wgsl.code.find("texture_2d_array<f32>") != std::string::npos);
            const auto leveledLayer = tn::abi::tslCall("level", &sampledReceiver, {TslArg::of(g::float_(1))}, serial);
            CHECK(leveledLayer != nullptr);
            if (leveledLayer)
                CHECK(compile(g::vec4({g::swizzle(leveledLayer, "xyz"), g::float_(1)})).wgsl.code.find("textureSampleLevel(t_") != std::string::npos);
        }
        const auto plain = std::make_shared<tn::engine::DataTexture>();
        plain->setImage(std::vector<double>(4, 128), "Uint8Array", 1, 1, 1023, 1009);
        const auto flatTexture = call("texture", {TslArg::objectOf("DataTexture", plain)});
        const auto flatReceiver = flatTexture ? TslArg::of(flatTexture) : TslArg::other();
        bool refused = false;
        try { tn::abi::tslCall("depth", &flatReceiver, {TslArg::of(g::int_(0))}, serial); }
        catch (const std::exception& error) { refused = std::string(error.what()).find("TN_NATIVE_TEXTURE_DEPTH_TYPE") != std::string::npos; }
        CHECK(refused);
    }
    const double size = 4;
    CHECK(tn::abi::tslEffectParameter(graded, "size", &size) == 4);
    CHECK(tn::abi::tslEffectParameter(graded, "size", nullptr) == 4);
    for (const char* name : {"viewZToOrthographicDepth", "viewZToPerspectiveDepth", "logarithmicDepthToViewZ"}) {
        const auto value = call(name, {TslArg::of(-1.0), TslArg::of(0.1), TslArg::of(100.0)});
        if (value) compile(g::vec4({value, value, value, g::float_(1)}));
    }
    const auto luma = call("luminance", {TslArg::of(g::vec3({g::float_(0.5)}))});
    if (luma) compile(g::vec4({luma, luma, luma, g::float_(1)}));
    const auto vertex = call("constant:vertexIndex", {});
    CHECK(vertex && vertex->kind == g::Kind::Builtin && vertex->name == "vertexIndex");
    const auto schema = call("struct", {TslArg::of(std::string("Sample")), TslArg::of(std::string("color")), TslArg::of(std::string("vec4"))});
    if (schema) {
        const auto receiver = TslArg::of(schema);
        const auto value = tn::abi::tslCall("newStruct", &receiver, {TslArg::of(scene)}, serial);
        const auto instance = TslArg::of(value);
        const auto member = tn::abi::tslCall("get", &instance, {TslArg::of(std::string("color"))}, serial);
        CHECK(member != nullptr);
        if (member) compile(member);
        const auto aggregate = TslArg::of(g::float_(1));
        bool aggregateRefused = false;
        try { tn::abi::tslCall("get", &aggregate, {TslArg::of(std::string("color"))}, serial); }
        catch (const std::exception& error) {
            aggregateRefused = std::string(error.what()).find("TN_NATIVE_STRUCT_AGGREGATE_UNBOUND") != std::string::npos;
        }
        CHECK(aggregateRefused);
    }

}


void tsl_ssr_parameters() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto tex = TslArg::of(g::texture("scene", g::uv()));
    const auto node = tn::abi::tslCall("ssr", nullptr, {tex, tex, tex, TslArg::other(), TslArg::other()}, serial);
    CHECK(node && node->post->kind == "SSRNode" && !node->post->roughness);
    const auto rough = tn::abi::tslCall("ssr", nullptr, {tex, tex, tex, TslArg::of(0.4), TslArg::of(0.2)}, serial);
    CHECK(rough && rough->post->roughness);
    // Unbounded by default, like the three patch's SSRNode.maxSteps; a quality tier caps the march.
    CHECK(tn::abi::tslEffectParameter(node, "maxSteps", nullptr) == 1e6);
    const std::pair<const char*, double> valid[]{{"maxDistance", 2}, {"thickness", 0}, {"opacity", 0.5},
        {"quality", 1}, {"maxSteps", 8}, {"blurQuality", 3}, {"reflectNonMetals", 1}, {"binaryRefine", 1},
        {"intensity", 2}, {"maxLuminance", 20}, {"resolutionScale", 0.5}};
    for (const auto& [name, value] : valid) {
        CHECK(tn::abi::tslEffectParameter(node, name, &value) == value);
        CHECK(tn::abi::tslEffectParameter(node, name, nullptr) == value);
    }
    const std::pair<const char*, double> invalid[]{{"maxDistance", 0}, {"thickness", -1}, {"opacity", -1},
        {"quality", -0.1}, {"quality", 1.1}, {"maxSteps", 0}, {"maxSteps", 0.5}, {"blurQuality", 0}, {"blurQuality", 4}, {"blurQuality", 1.5},
        {"reflectNonMetals", 0.5}, {"binaryRefine", 2}, {"intensity", -1}, {"maxLuminance", -1},
        {"maxDistance", std::numeric_limits<double>::max()}, {"resolutionScale", 0}, {"resolutionScale", 1.1}};
    for (const auto& [name, value] : invalid) {
        const double before = tn::abi::tslEffectParameter(node, name, nullptr);
        bool refused = false;
        try { tn::abi::tslEffectParameter(node, name, &value); }
        catch (const std::runtime_error& e) {
            refused = std::string(e.what()).find(std::string(name) == "resolutionScale" ? "resolutionScale" : "TN_NATIVE_SSR_PARAMETER") != std::string::npos;
        }
        CHECK(refused);
        CHECK(tn::abi::tslEffectParameter(node, name, nullptr) == before);
    }
}

void tsl_texture_store() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto texture = std::make_shared<tn::engine::Texture>();
    texture->storageTexture = true;
    texture->width() = 16; texture->height() = 8;
    const auto object = TslArg::objectOf("StorageTexture", texture);
    const auto target = tn::abi::tslCall("storageTexture", nullptr, {object}, serial);
    CHECK(target && target->object == texture && target->lanes == "rgba8unorm");
    const auto coord = tn::abi::tslCall("uvec2", nullptr, {TslArg::of(3.0), TslArg::of(5.0)}, serial);
    CHECK(coord->type == Type::vec(2, Type::Scalar::U32));
    const auto value = g::vec4({g::float_(0.25), g::float_(0.5), g::float_(0.75), g::float_(1)});
    for (bool direct : {true, false}) {
        tn::abi::TslScopes scopes;
        g::Node out, body;
        CHECK(scopes.call("scope:open", nullptr, {}, out));
        CHECK(scopes.call("textureStore", nullptr, {direct ? object : TslArg::of(target), TslArg::of(coord), TslArg::of(value)}, out));
        CHECK(out->object == texture && out->kind == g::Kind::StorageTexture);
        CHECK(scopes.call("scope:close", nullptr, {}, body));
        CHECK(body->body.size() == 1 && body->body[0]->kind == g::Kind::TextureStore);
        CHECK(body->body[0]->args == std::vector<g::Node>({coord, value}));
        Program p(Stage::Compute);
        g::lower(body, p);
        CHECK(p.ok());
        CHECK(p.dump().find("textureStore " + target->name + "[") != std::string::npos);
        const auto module = buildStage(p);
        CHECK(module.wgsl.ok());
        CHECK(module.wgsl.code.find("texture_storage_2d<rgba8unorm, write>") != std::string::npos);
        CHECK(module.wgsl.code.find("textureStore(st_" + target->name + ",") != std::string::npos);
        CHECK(module.bindings.size() == 1 && module.bindings[0].kind == BindingKind::StorageTexture);
    }
    for (const auto& bad : {TslArg::of(g::float_(1)), TslArg::of(g::texture("scene", g::uv()))}) {
        tn::abi::TslScopes scopes;
        g::Node out, body;
        CHECK(scopes.call("scope:open", nullptr, {}, out));
        bool refused = false;
        try { scopes.call("textureStore", nullptr, {bad, TslArg::of(coord), TslArg::of(value)}, out); }
        catch (const std::runtime_error& e) { refused = std::string(e.what()) == "textureStore needs a StorageTexture or storageTexture node"; }
        CHECK(refused);
        CHECK(scopes.call("scope:close", nullptr, {}, body));
        CHECK(body->body.empty());
    }
    bool refused = false;
    try { tn::abi::tslCall("storageTexture", nullptr, {TslArg::of(1.0)}, serial); }
    catch (const std::runtime_error& e) { refused = std::string(e.what()).find("storageTexture needs an engine StorageTexture") != std::string::npos; }
    CHECK(refused);
}

// three's read form of a storage texture (prd249): storageTexture(t).toReadOnly().setSampler(false), then
// .sample(uvec2) loads one texel. The engine reads a storage texture with textureLoad already.
void tsl_storage_texture_read() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto texture = std::make_shared<tn::engine::Texture>();
    texture->storageTexture = true;
    texture->width() = 16; texture->height() = 8;
    const auto target = tn::abi::tslCall("storageTexture", nullptr, {TslArg::objectOf("StorageTexture", texture)}, serial);
    const TslArg self = TslArg::of(target);
    const auto readOnly = tn::abi::tslCall("toReadOnly", &self, {}, serial);
    CHECK(readOnly == target);
    CHECK(tn::abi::tslCall("toWriteOnly", &self, {}, serial) == target);
    const TslArg readOnlyArg = TslArg::of(readOnly);
    const auto unsampled = tn::abi::tslCall("setSampler", &readOnlyArg, {TslArg::of(0.0)}, serial);
    CHECK(unsampled && unsampled->kind == g::Kind::StorageTexture);
    const auto coord = tn::abi::tslCall("uvec2", nullptr, {TslArg::of(3.0), TslArg::of(5.0)}, serial);
    const TslArg unsampledArg = TslArg::of(unsampled);
    const auto texel = tn::abi::tslCall("sample", &unsampledArg, {TslArg::of(coord)}, serial);
    CHECK(texel->kind == g::Kind::StorageTexture && texel->args.size() == 1 && texel->args[0] == coord);
    CHECK(target->args.empty());  // sample copies; the receiver still names the whole texture
    // The texel feeds a store into a second storage texture, so the lowered kernel reads the first.
    const auto out = std::make_shared<tn::engine::Texture>();
    out->storageTexture = true;
    out->width() = 16; out->height() = 8;
    tn::abi::TslScopes scopes;
    g::Node made, body;
    CHECK(scopes.call("scope:open", nullptr, {}, made));
    CHECK(scopes.call("textureStore", nullptr, {TslArg::objectOf("StorageTexture", out), TslArg::of(coord), TslArg::of(texel)}, made));
    // prd249's kernels return the store (`return textureStore(...).toWriteOnly()`): a statement, not a value to read.
    const TslArg stored = TslArg::of(made);
    CHECK(tn::abi::tslCall("toWriteOnly", &stored, {}, serial) == made);
    CHECK(scopes.call("scope:close", nullptr, {stored}, body));
    CHECK(body->kind == g::Kind::Body && body->args.empty());
    Program p(Stage::Compute);
    g::lower(body, p);
    CHECK(p.ok());
    const auto module = buildStage(p);
    CHECK(module.wgsl.ok());
    CHECK(module.wgsl.code.find("textureLoad(t_" + target->name) != std::string::npos);
    bool refused = false;
    try { tn::abi::tslCall("setSampler", &readOnlyArg, {TslArg::of(1.0)}, serial); }
    catch (const std::runtime_error& e) { refused = std::string(e.what()).find("setSampler(true)") != std::string::npos; }
    CHECK(refused);
    refused = false;
    const TslArg number = TslArg::of(g::float_(1));
    try { tn::abi::tslCall("toReadOnly", &number, {}, serial); }
    catch (const std::runtime_error& e) { refused = std::string(e.what()).find("requires a storage buffer or a storage texture") != std::string::npos; }
    CHECK(refused);
}

// three's Storage3DTexture (prd476): a compute kernel stores into it at a uvec3 texel, and a material samples it
// with texture3D. The store declares a 3D storage texture and the sample a 3D float texture of the same map.
void tsl_storage_texture_3d() {
    tn::engine::Texture resized;
    resized.initStorage(8, 4, 0, true);
    CHECK(!resized.sampleable());
    resized.needsUpdate();
    const auto original = resized.ident.value();
    const auto shaderBinding = resized.ident.binding();
    const auto revision = resized.version();
    resized.setSize(8, 4, 2);
    CHECK(resized.sampleable() && resized.ident.value() != original);
    CHECK(resized.ident.binding() == shaderBinding && resized.version() == revision + 1);
    CHECK(resized.uploadVersion() == 1 && resized.imageSource->version == 1);
    const auto allocation = resized.ident.value();
    resized.setSize(8, 4, 2);
    CHECK(resized.ident.value() == allocation && resized.version() == revision + 1);
    const auto alias = resized.clone();
    const auto aliasRevision = alias->version();
    const auto sourceVersion = resized.imageSource->version;
    resized.setSize(4, 4, 0);
    CHECK(!alias->sampleable() && alias->depth() == 0);
    CHECK(alias->version() != aliasRevision);
    CHECK(alias->uploadVersion() == 1 && alias->imageSource->version == sourceVersion);

    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto texture = std::make_shared<tn::engine::Texture>();
    texture->storageTexture = true; texture->volume = true;
    texture->width() = 8; texture->height() = 4; texture->depth() = 2;
    const auto object = TslArg::objectOf("Storage3DTexture", texture);
    const auto coord = tn::abi::tslCall("uvec3", nullptr, {TslArg::of(1.0), TslArg::of(2.0), TslArg::of(1.0)}, serial);
    CHECK(coord->type == Type::vec(3, Type::Scalar::U32));
    const auto target = tn::abi::tslCall("storageTexture", nullptr, {object}, serial);
    tn::abi::TslScopes scopes;
    g::Node made, body;
    CHECK(scopes.call("scope:open", nullptr, {}, made));
    CHECK(scopes.call("textureStore", nullptr, {TslArg::of(target), TslArg::of(coord), TslArg::of(g::vec4({g::float_(1), g::float_(0), g::float_(0), g::float_(1)}))}, made));
    CHECK(scopes.call("scope:close", nullptr, {}, body));
    Program p(Stage::Compute);
    g::lower(body, p);
    CHECK(p.ok());
    const auto module = buildStage(p);
    CHECK(module.wgsl.ok());
    CHECK(module.wgsl.code.find("texture_storage_3d<rgba8unorm, write>") != std::string::npos);
    CHECK(module.bindings.size() == 1 && module.bindings[0].kind == BindingKind::StorageTexture && module.bindings[0].volume);
    const auto sampled = tn::abi::tslCall("texture3D", nullptr, {object, TslArg::of(g::vec3({g::float_(0.5), g::float_(0.5), g::float_(0.5)}))}, serial);
    CHECK(sampled && sampled->textureObject() == texture);
    bool refused = false;
    const auto flat = std::make_shared<tn::engine::Texture>();
    flat->storageTexture = true; flat->width() = 8; flat->height() = 4;
    try { tn::abi::tslCall("texture3D", nullptr, {TslArg::objectOf("StorageTexture", flat)}, serial); }
    catch (const std::runtime_error& e) { refused = std::string(e.what()).find("texture3D needs") != std::string::npos; }
    CHECK(refused);
}

// r187's cubeTexture(cube).sample(direction) on a CubeRenderTarget's faces: a texture_cube binding read along the
// direction with x negated (CubeTextureNode.setupUV, WebGPU coordinates); a 2D texture is refused.
void tsl_cube_texture() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto cube = std::make_shared<tn::engine::Texture>();
    cube->array = cube->cube = true;
    cube->width() = cube->height() = 8; cube->depth() = 6; cube->dataReady() = false;
    const auto node = TslArg::of(tn::abi::tslCall("cubeTexture", nullptr, {TslArg::objectOf("CubeTexture", cube)}, serial));
    const auto sampled = tn::abi::tslCall("sample", &node, {TslArg::of(g::vec3({g::float_(1), g::float_(0), g::float_(0)}))}, serial);
    CHECK(sampled && sampled->textureObject() == cube);
    Program p(Stage::Fragment);
    {
        tsl::Build build(p);
        p.output("color", g::lower(sampled, p));
    }
    CHECK(p.ok());
    const auto module = buildStage(p);
    CHECK(module.wgsl.ok());
    CHECK(module.wgsl.code.find("texture_cube<f32>") != std::string::npos);
    CHECK(module.wgsl.code.find("-(") != std::string::npos || module.wgsl.code.find("-1.0") != std::string::npos);
    bool cubeBinding = false;
    for (const auto& b : module.bindings) cubeBinding = cubeBinding || (b.kind == BindingKind::Texture && b.cube && !b.depth);
    CHECK(cubeBinding);
    if (!module.wgsl.ok() || module.wgsl.code.find("texture_cube<f32>") == std::string::npos)
        std::fprintf(stderr, "cube wgsl:\n%s\n", module.wgsl.code.c_str());
    // The reflect-vector default direction is not bound: the node lowers only once `.sample(direction)` gives one.
    bool refused = false;
    try {
        Program q(Stage::Fragment);
        tsl::Build build(q);
        q.output("color", g::lower(node.node, q));
    } catch (const std::runtime_error& e) { refused = std::string(e.what()).find("TN_TSL cubeTexture") != std::string::npos; }
    CHECK(refused);
    const auto flat = std::make_shared<tn::engine::Texture>();
    flat->width() = flat->height() = 8; flat->dataReady() = false;
    refused = false;
    try { tn::abi::tslCall("cubeTexture", nullptr, {TslArg::objectOf("Texture", flat)}, serial); }
    catch (const std::runtime_error& e) { refused = std::string(e.what()).find("cubeTexture needs") != std::string::npos; }
    CHECK(refused);
}

// r187's texture(map, uv, level) and viewportSharedTexture(uv, level) read at an explicit level, as `.level(n)` does:
// a read in a loop or a branch has no derivatives. The frame's depth copy has one level, so any level reads it.
void tsl_texture_level_argument() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto map = std::make_shared<tn::engine::Texture>();
    map->width() = map->height() = 8; map->dataReady() = false;
    const auto at = TslArg::of(g::vec2({g::float_(0.25f), g::float_(0.5f)}));
    const auto wgsl = [&](const char* name, const std::vector<TslArg>& args) -> std::string {
        try {
            Program p(Stage::Fragment);
            tsl::Build build(p);
            p.output("color", g::lower(g::vec4({g::swizzle(g::vec4({tn::abi::tslCall(name, nullptr, args, serial)}), "x")}), p));
            const auto module = buildStage(p);
            return p.ok() && module.wgsl.ok() ? module.wgsl.code : "invalid";
        } catch (const std::exception& e) { return std::string("refused: ") + e.what(); }
    };
    const auto mapped = wgsl("texture", {TslArg::objectOf("Texture", map), at, TslArg::of(2.0)});
    CHECK(mapped.find("textureSampleLevel(") != std::string::npos);
    const auto shared = wgsl("viewportSharedTexture", {at, TslArg::of(0.0)});
    CHECK(shared.find("textureSampleLevel(") != std::string::npos);
    const auto depth = [&](const std::vector<TslArg>& args) { return tn::abi::tslCall("viewportDepthTexture", nullptr, args, serial); };
    std::string refusal;
    g::Node leveled;
    try { leveled = depth({at, TslArg::of(0.0)}); } catch (const std::exception& e) { refusal = e.what(); }
    CHECK(leveled && leveled->kind == g::Kind::ViewportDepth && leveled->args.size() == 1);
    try { depth({at, TslArg::of(0.0), at}); } catch (const std::exception& e) { refusal = e.what(); }
    CHECK(refusal.find("takes at most a uv and a level") != std::string::npos);
}

// r187 promotes mixed operands to the higher component type (bool < uint < int < float): prd268's probe sampling
// adds an int index to a float coordinate.
void tsl_mixed_operands() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto index = g::uniform("probeIndex", Type::i32(), {0});
    const auto coordinate = g::uniform("probeCoordinate", Type::f32(), {0});
    const auto sum = tn::abi::tslCall("add", nullptr, {TslArg::of(coordinate), TslArg::of(index)}, serial);
    const auto reversed = tn::abi::tslCall("add", nullptr, {TslArg::of(index), TslArg::of(coordinate)}, serial);
    Program p(Stage::Fragment);
    {
        tsl::Build build(p);
        const auto a = g::lower(sum, p), b = g::lower(reversed, p);
        CHECK(p.ok());
        CHECK(a != kInvalid && p.expr(a).type == Type::f32());
        CHECK(b != kInvalid && p.expr(b).type == Type::f32());
        p.output("color", p.construct(Type::vec(4), {p.add(a, b)}));
    }
    for (const auto& d : p.diagnostics()) std::fprintf(stderr, "mixed operands: %s %s %s\n", d.code.c_str(), d.node.c_str(), d.reason.c_str());
    CHECK(p.ok());
}

void tsl_mat4_element() {
    namespace g = tn::engine::shader::graph;
    using namespace tn::engine::shader;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto matrix = g::uniform("authoredMatrix", Type::mat(4, 4));
    const auto self = TslArg::of(matrix);
    for (uint32_t index = 0; index < 4; ++index) {
        const auto column = tn::abi::tslCall("element", &self, {TslArg::of(double(index))}, serial);
        CHECK(column && column->binary == g::BinOp::Mul && column->args[0] == matrix);
        const auto basis = column->args[1];
        CHECK(basis->args.size() == 4);
        for (uint32_t lane = 0; lane < 4; ++lane) {
            const auto select = basis->args[lane];
            CHECK(select->kind == g::Kind::Select);
            CHECK(select->args[0]->binary == g::BinOp::Equal);
            CHECK(g::key(select->args[0]->args[0]) == g::key(g::uint_(g::float_(index))));
            CHECK(g::key(select->args[0]->args[1]) == g::key(g::uint_(lane)));
            CHECK(g::key(select->args[1]) == g::key(g::float_(1)));
            CHECK(g::key(select->args[2]) == g::key(g::float_(0)));
        }
        Program p(Stage::Fragment);
        p.output("color", g::lower(column, p));
        CHECK(p.ok());
        const auto module = buildStage(p);
        CHECK(module.wgsl.ok());
        CHECK(module.wgsl.code.find("authoredMatrix") != std::string::npos);
        CHECK(module.wgsl.code.find("select(") != std::string::npos);
    }
    for (double index : {-1.0, 4.0, 1.5}) {
        bool refused = false;
        try { tn::abi::tslCall("element", &self, {TslArg::of(index)}, serial); }
        catch (const std::runtime_error& e) { refused = std::string(e.what()) == "mat4 element index must be an integer in [0, 3]"; }
        CHECK(refused);
    }
    const auto scalar = TslArg::of(g::float_(1));
    bool refused = false;
    try { tn::abi::tslCall("element", &scalar, {TslArg::of(0.0)}, serial); }
    catch (const std::runtime_error& e) { refused = std::string(e.what()) == "element needs a mat4 node"; }
    CHECK(refused);
}

// The registry's callable holder (binding.h Fn): a small trivially copyable callable lives inline, any other is heap-held,
// and both copy and move apart, run through a copy, and an empty holder reads false.
void binding_fn() {
    using Getter = tn::binding::Getter;
    Getter empty;
    CHECK(!empty && !Getter(nullptr));
    const double offset = 2.5;
    Getter inlined = [offset](void* self) { return tn::binding::Value::of(*static_cast<double*>(self) + offset); };
    double base = 1.0;
    CHECK(inlined && inlined(&base).number == 3.5);
    std::string tag(64, 'x'); // too large to sit inline
    auto alive = std::make_shared<int>(0);
    const std::weak_ptr<int> watch = alive;
    Getter heap = [tag, alive](void*) { return tn::binding::Value::of(double(tag.size())); };
    alive.reset();
    CHECK(watch.use_count() == 1);
    Getter copy = heap;
    CHECK(copy(nullptr).number == 64 && heap(nullptr).number == 64 && watch.use_count() == 2);
    Getter moved = std::move(heap);
    CHECK(!heap && moved(nullptr).number == 64 && watch.use_count() == 2);
    moved = inlined;
    CHECK(watch.use_count() == 1 && moved(&base).number == 3.5);
    copy = Getter();
    CHECK(watch.expired() && !copy);
}

// The block read answers what the component reads answer, and an index past the end still reads as NaN.
void instanced_matrix_read() {
    using namespace tn::engine;
    InstancedMesh mesh(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic), 3);
    for (uint32_t i = 0; i < 3; ++i)
        for (int c = 0; c < 16; ++c) mesh.instanceMatrix->setComponent(i, c, 0.1 * (i * 16 + c) - 1.3);
    Matrix4 read;
    for (uint32_t i = 0; i < 3; ++i) {
        mesh.getMatrixAt(i, read);
        for (int c = 0; c < 16; ++c) CHECK(read.elements[c] == mesh.instanceMatrix->getComponent(i, c));
    }
    CHECK(std::isnan(mesh.getMatrixAt(3, read).elements[0]));

    constexpr uint32_t many = 20000;
    InstancedMesh field(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic), many);
    for (uint32_t i = 0; i < many; ++i) field.setMatrixAt(i, Matrix4().makeTranslation(i, 0, 0));
    const auto from = std::chrono::steady_clock::now();
    for (int n = 0; n < 20; ++n) field.computeBoundingSphere();
    std::printf("bounding sphere of %u instances: %.3f ms\n", many,
                std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - from).count() / 20);
    CHECK(std::abs(field.boundingSphere->center.x - (many - 1) / 2.0) < 1);
}

void object_dispose() {
    const auto own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t scene{}, geometry{}, material{}, mesh{}, instanced{}, color{}, batch{};
    CHECK(tn_construct(ctx, "Scene", nullptr, 0, &scene, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    const tn_value_t parts[] = {ref(geometry), ref(material), num(1)};
    CHECK(tn_construct(ctx, "Mesh", parts, 2, &mesh, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "InstancedMesh", parts, 3, &instanced, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Color", nullptr, 0, &color, &d.value) == TN_OK);
    const tn_value_t sizes[] = {num(1), num(3), num(3), ref(material)};
    CHECK(tn_construct(ctx, "BatchedMesh", sizes, 4, &batch, &d.value) == TN_OK);
    tn_value_t out{};
    {
        tn_handle_t unsized{};
        CHECK(tn_construct(ctx, "BatchedMesh", nullptr, 0, &unsized, &d.value) == TN_OK);
        CHECK(tn_get(unsized, "maxInstanceCount", &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
        for (int i = 0; i < 3; ++i) {
            const auto shape = num(2 - i), id = num(i);
            CHECK(tn_invoke(unsized, "addInstance", &shape, 1, &out, &d.value) == TN_OK && out.number == i);
            CHECK(tn_invoke(unsized, "getGeometryIdAt", &id, 1, &out, &d.value) == TN_OK && out.number == 2 - i);
        }
        CHECK(tn_invoke(unsized, "optimize", nullptr, 0, &out, &d.value) == TN_OK && same(out.handle, unsized));
        CHECK(tn_get(unsized, "instanceCount", &out, &d.value) == TN_OK && out.number == 3);
        CHECK(tn_object_release(unsized, &d.value) == TN_OK);
    }
    const auto member = [&](tn_handle_t h, const char* name) {
        CHECK(tn_get(h, name, &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
        return out.handle;
    };
    const auto dispose = [&](tn_handle_t h) {
        CHECK(tn_invoke(h, "dispose", nullptr, 0, &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
    };
    std::string order;
    struct Probe {
        std::string& order;
        char tag;
        bool fail = false;
        bool clearColor = false;
        tn_handle_t owner{};
    };
    const auto listen = [&](tn_handle_t h, Probe& probe) {
        const auto record = [](void* data, const tn_value_t* args, uint32_t count, char* error, uint32_t size) -> tn_status_t {
            auto& p = *static_cast<Probe*>(data);
            CHECK(count == 1 && args[0].kind == TN_VALUE_RECORD && args[0].count == 1 &&
                  args[0].values[0].kind == TN_VALUE_STRING && text(args[0].values[0]) == "type" &&
                  args[0].values[1].kind == TN_VALUE_STRING && text(args[0].values[1]) == "dispose");
            p.order += p.tag;
            if (p.fail) {
                std::snprintf(error, size, "dispose interrupted");
                return TN_ERROR_INVALID_STATE;
            }
            if (p.clearColor) {
                tn_value_t empty{};
                return tn_set(p.owner, "instanceColor", &empty, nullptr);
            }
            return TN_OK;
        };
        CHECK(tn_set_callback(h, "dispose", record, &probe, nullptr, &d.value) == TN_OK);
    };
    Probe object{order, 'o'}, shared{order, 's'}, matrix{order, 'm'}, colors{order, 'c'}, combined{order, 'g'};
    listen(mesh, object);
    listen(geometry, shared);
    listen(material, shared);
    const auto child = ref(mesh);
    CHECK(tn_invoke(scene, "add", &child, 1, &out, &d.value) == TN_OK);
    dispose(mesh);
    dispose(mesh);
    CHECK(order == "oo" && same(member(mesh, "parent"), scene) && same(member(mesh, "geometry"), geometry));
    CHECK(tn_set_callback(mesh, "dispose", nullptr, nullptr, nullptr, &d.value) == TN_OK);
    dispose(mesh);
    CHECK(order == "oo");

    listen(instanced, object);
    const auto matrices = member(instanced, "instanceMatrix");
    listen(matrices, matrix);
    engineObject<tn::engine::BufferAttribute>(matrices)->releaseGpuCopy = [&] { order += 'r'; };
    order.clear();
    dispose(instanced);
    CHECK(order == "orm");
    const tn_value_t paint[] = {num(0), ref(color)};
    CHECK(tn_invoke(instanced, "setColorAt", paint, 2, &out, &d.value) == TN_OK);
    const auto tint = member(instanced, "instanceColor");
    listen(tint, colors);
    order.clear();
    object.fail = true;
    CHECK(tn_invoke(instanced, "dispose", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(order == "o" && d.message().find("dispose interrupted") != std::string::npos);
    object.fail = false;
    order.clear();
    matrix.fail = true;
    CHECK(tn_invoke(instanced, "dispose", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(order == "orm");
    matrix.fail = false;
    order.clear();
    dispose(instanced);
    CHECK(order == "ormc" && same(member(instanced, "instanceColor"), tint));
    order.clear();
    matrix.owner = instanced;
    matrix.clearColor = true;
    dispose(instanced);
    CHECK(order == "orm" && tn_get(instanced, "instanceColor", &out, &d.value) == TN_OK && out.kind == TN_VALUE_NULL);

    listen(batch, object);
    listen(member(batch, "geometry"), combined);
    order.clear();
    object.fail = true;
    CHECK(tn_invoke(batch, "dispose", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(order == "o");
    object.fail = false;
    order.clear();
    dispose(batch);
    CHECK(order == "og");
    order.clear();
    CHECK(tn_invoke(batch, "dispose", nullptr, 0, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(order == "og");
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void instanced_mesh_clone() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    auto geometry = makeBoxGeometry();
    auto material = std::make_shared<Material>(MaterialType::Basic);
    auto source = std::make_shared<InstancedMesh>(geometry, material, 2);
    auto root = std::make_shared<Object3D>();
    auto uncolored = std::make_shared<InstancedMesh>(geometry, material, 0);
    root->add(*source).add(*uncolored);
    const Matrix4 first = Matrix4().makeTranslation(1, 2, 3);
    const Matrix4 second = Matrix4().makeTranslation(4, 5, 6);
    source->setMatrixAt(0, first).setMatrixAt(1, second);
    source->setColorAt(0, Color(0.25, 0.5, 0.75)).setColorAt(1, Color(0, 1, 0));
    source->count = 1;
    source->computeBoundingBox();
    source->computeBoundingSphere();

    const auto checkMesh = [&](InstancedMesh& mesh) {
        Matrix4 matrix;
        Color color;
        CHECK(&mesh != source.get());
        CHECK(mesh.geometry == geometry && mesh.material == material);
        CHECK(mesh.count == 1 && mesh.instanceMatrix->count() == 2);
        CHECK(mesh.getMatrixAt(0, matrix).equals(first));
        CHECK(mesh.getMatrixAt(1, matrix).equals(second));
        CHECK(mesh.instanceColor && mesh.instanceColor->count() == 2);
        if (mesh.instanceColor) {
            CHECK(mesh.getColorAt(0, color).equals(Color(0.25, 0.5, 0.75)));
            CHECK(mesh.getColorAt(1, color).equals(Color(0, 1, 0)));
        }
        CHECK(mesh.boundingBox && mesh.boundingBox != source->boundingBox &&
              mesh.boundingBox->equals(*source->boundingBox));
        CHECK(mesh.boundingSphere && mesh.boundingSphere != source->boundingSphere &&
              mesh.boundingSphere->equals(*source->boundingSphere));

        mesh.count = 2;
        mesh.setMatrixAt(0, second).setColorAt(0, Color(1, 0, 0));
        CHECK(source->count == 1);
        CHECK(source->getMatrixAt(0, matrix).equals(first));
        CHECK(source->getColorAt(0, color).equals(Color(0.25, 0.5, 0.75)));
    };

    tn_value_t direct{};
    const auto directStatus = tn_invoke(tn::abi::shareObject(ctx, "InstancedMesh", source),
                                        "clone", nullptr, 0, &direct, &d.value);
    if (directStatus != TN_OK) std::fprintf(stderr, "InstancedMesh.clone(): %s\n", d.message().c_str());
    CHECK(directStatus == TN_OK && direct.kind == TN_VALUE_HANDLE && direct.handle.type == tn_type_id("InstancedMesh"));
    if (direct.kind == TN_VALUE_HANDLE && direct.handle.type == tn_type_id("InstancedMesh"))
        checkMesh(*engineObject<InstancedMesh>(direct.handle));

    tn_value_t tree{};
    const tn_value_t recursive = boolean(true);
    const auto treeStatus = tn_invoke(tn::abi::shareObject(ctx, "Object3D", root),
                                      "clone", &recursive, 1, &tree, &d.value);
    if (treeStatus != TN_OK) std::fprintf(stderr, "Object3D.clone(true): %s\n", d.message().c_str());
    CHECK(treeStatus == TN_OK && tree.kind == TN_VALUE_HANDLE && tree.handle.type == tn_type_id("Object3D"));
    if (tree.kind == TN_VALUE_HANDLE && tree.handle.type == tn_type_id("Object3D")) {
        const auto& children = engineObject<Object3D>(tree.handle)->children;
        CHECK(children.size() == 2);
        if (children.size() == 2) {
            auto* colored = dynamic_cast<InstancedMesh*>(children[0]);
            CHECK(colored != nullptr);
            if (colored) checkMesh(*colored);
            const auto* empty = dynamic_cast<const InstancedMesh*>(children[1]);
            CHECK(empty && empty != uncolored.get() && empty->count == 0 && empty->instanceColor == nullptr);
        }
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// three's Camera/PerspectiveCamera/OrthographicCamera/Points/Sprite/LOD `copy`: a racing scene cloned a Group holding
// a PerspectiveCamera and the owned engine threw TN_NATIVE_CLONE_UNSUPPORTED (PRD-960).
void object3d_clone_cameras_points_sprite_lod() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    auto geometry = makeBoxGeometry();
    auto material = std::make_shared<Material>(MaterialType::Basic);
    auto root = std::make_shared<Group>();
    auto persp = std::make_shared<PerspectiveCamera>(70, 1.5, 0.5, 300);
    persp->zoom = 2;
    persp->position.set(1, 2, 3);
    persp->updateProjectionMatrix();
    auto ortho = std::make_shared<OrthographicCamera>(-4, 6, 3, -2, 0.25, 90);
    ortho->zoom = 1.5;
    ortho->updateProjectionMatrix();
    auto bare = std::make_shared<Camera>();
    auto points = std::make_shared<Points>(geometry, material);
    auto sprite = std::make_shared<Sprite>(material);
    sprite->center.set(0.2, 0.8);
    auto lod = std::make_shared<LOD>();
    auto near = std::make_shared<Mesh>(geometry, material);
    auto far = std::make_shared<Mesh>(geometry, material);
    lod->addLevel(*near, 0, 0).addLevel(*far, 50, 0.1);
    lod->autoUpdate = false;
    root->add(*persp).add(*ortho).add(*bare).add(*points).add(*sprite).add(*lod);

    tn_value_t tree{};
    const tn_value_t recursive = boolean(true);
    const auto status = tn_invoke(tn::abi::shareObject(ctx, "Group", root), "clone", &recursive, 1, &tree, &d.value);
    if (status != TN_OK) std::fprintf(stderr, "Group.clone(true): %s\n", d.message().c_str());
    CHECK(status == TN_OK && tree.kind == TN_VALUE_HANDLE);
    if (status == TN_OK && tree.kind == TN_VALUE_HANDLE) {
        const auto& kids = engineObject<Object3D>(tree.handle)->children;
        CHECK(kids.size() == 6);
        if (kids.size() == 6) {
            auto* p = dynamic_cast<PerspectiveCamera*>(kids[0]);
            CHECK(p && p != persp.get() && p->fov == 70 && p->aspect == 1.5 && p->near == 0.5 && p->far == 300 &&
                  p->zoom == 2 && p->position.x == 1 && p->position.z == 3 &&
                  p->projectionMatrix.equals(persp->projectionMatrix));
            auto* o = dynamic_cast<OrthographicCamera*>(kids[1]);
            CHECK(o && o != ortho.get() && o->left == -4 && o->right == 6 && o->top == 3 && o->bottom == -2 &&
                  o->near == 0.25 && o->far == 90 && o->zoom == 1.5 &&
                  o->projectionMatrix.equals(ortho->projectionMatrix));
            const auto* c = dynamic_cast<const Camera*>(kids[2]);
            CHECK(c && c != bare.get() && c->type() == "Camera");
            const auto* pt = dynamic_cast<const Points*>(kids[3]);
            CHECK(pt && pt != points.get() && pt->geometry == geometry && pt->material == material);
            const auto* sp = dynamic_cast<const Sprite*>(kids[4]);
            CHECK(sp && sp != sprite.get() && sp->geometry == sprite->geometry && sp->material == material &&
                  sp->center.x == 0.2 && sp->center.y == 0.8);
            const auto* l = dynamic_cast<const LOD*>(kids[5]);
            CHECK(l && l != lod.get() && !l->autoUpdate && l->levels.size() == 2 && l->children.size() == 2);
            if (l && l->levels.size() == 2 && l->children.size() == 2) {
                CHECK(l->levels[0].object == l->children[0] && l->levels[1].object == l->children[1]);
                CHECK(l->levels[0].object != near.get() && l->levels[1].object != far.get());
                CHECK(l->levels[0].distance == 0 && l->levels[1].distance == 50 && l->levels[1].hysteresis == 0.1);
            }
        }
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void instanced_lod_partial_partition() {
    using namespace tn::engine;
    auto lod0 = makeBoxGeometry(); // 12 tris
    auto lod1 = std::make_shared<BufferGeometry>();
    for (const auto& entry : lod0->attributes) lod1->setAttribute(entry.first, entry.second);
    lod1->setIndexFromArray({0, 1, 2, 0, 2, 3}); // 2 tris
    auto lod2 = std::make_shared<BufferGeometry>();
    for (const auto& entry : lod0->attributes) lod2->setAttribute(entry.first, entry.second);
    lod2->setIndexFromArray({0, 1, 2}); // 1 tri
    lod0->computeBoundingSphere();

    auto mat = std::make_shared<Material>(MaterialType::Basic);
    auto root = std::make_shared<Group>();
    auto carrier = std::make_shared<InstancedMesh>(lod0, mat, 16);
    root->add(*carrier);
    for (uint32_t i = 0; i < 8; ++i) {
        Matrix4 m;
        m.makeTranslation(-100.0 + double(i) * 0.25, 0.0, 0.0);
        carrier->setMatrixAt(i, m);
    }
    for (uint32_t i = 8; i < 16; ++i) {
        Matrix4 m;
        m.makeTranslation(100.0 + double(i - 8) * 0.25, 0.0, 0.0);
        carrier->setMatrixAt(i, m);
    }
    for (uint32_t i = 0; i < 16; ++i)
        carrier->setColorAt(i, Color(double(i) / 16.0, 0.5, 0.25));

    tn::engine::lod::InstancedLodState state;
    state.levelCount = 3;
    state.distances = {0.0, 40.0, 140.0};
    state.local = *lod0->boundingSphere;
    state.states.assign(16, 0);
    state.partitionOf.resize(16);
    const std::array<std::shared_ptr<BufferGeometry>, 3> geoms = {lod0, lod1, lod2};
    for (uint32_t i = 0; i < 16; ++i) state.partitionOf[i] = i / 4; // 4 partitions of 4 instances each
    for (uint32_t p = 0; p < 4; ++p) {
        for (std::size_t l = 0; l < 3; ++l) {
            auto child = std::make_shared<InstancedMesh>(geoms[l], mat, 4);
            child->count = 0;
            child->setCastShadow(true);
            carrier->add(*child);
            state.children.push_back(child);
        }
    }
    root->updateMatrixWorld(true);

    struct ChildSnap {
        uint32_t matrixVer, colorVer, count;
        uint64_t rev;
    };
    auto snapshot = [&]() {
        std::vector<ChildSnap> out;
        for (const auto& c : state.children) {
            out.push_back({c->instanceMatrix->version(),
                           c->instanceColor ? c->instanceColor->version() : 0u,
                           c->count,
                           c->revision()});
        }
        return out;
    };

    PerspectiveCamera cam(60, 1, 0.1, 1000);
    cam.position.set(-100, 0, 10);
    cam.updateMatrixWorld();
    double tri = 0;
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080, 1.0, tri));
    CHECK(tri == 104.0); // 8*12 + 8*1
    const auto s1 = snapshot();

    // Camera moves so ONLY partitions 0..1 transition LOD0->LOD1; partitions 2..3 stay at LOD2.
    cam.position.set(-100, 0, 60);
    cam.updateMatrixWorld();
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080, 1.0, tri));
    CHECK(tri == 24.0); // 8*2 + 8*1
    const auto s2 = snapshot();
    for (std::size_t c = 6; c < 12; ++c) {
        CHECK(s2[c].matrixVer == s1[c].matrixVer);
        CHECK(s2[c].colorVer == s1[c].colorVer);
        CHECK(s2[c].rev == s1[c].rev);
    }
    CHECK(s2[1].matrixVer > s1[1].matrixVer);
    CHECK(s2[4].matrixVer > s1[4].matrixVer);

    // In-place matrix mutation in partition 0 ONLY (no setNeedsUpdate) -> only partition 0 bumps.
    Matrix4 moved0;
    moved0.makeTranslation(-100.0, 2.0, 0.0);
    carrier->setMatrixAt(0, moved0);
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080, 1.0, tri));
    CHECK(tri == 24.0);
    const auto s3 = snapshot();
    CHECK(s3[1].matrixVer > s2[1].matrixVer);
    for (std::size_t c = 3; c < 12; ++c) {
        CHECK(s3[c].matrixVer == s2[c].matrixVer);
        CHECK(s3[c].colorVer == s2[c].colorVer);
        CHECK(s3[c].rev == s2[c].rev);
    }

    // Moving meshWorld shifts all world spheres: partitions 0..1 move to x=+100 -> dist ~209 -> LOD2.
    root->position.set(200, 0, 0);
    root->updateMatrixWorld(true);
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080, 1.0, tri));
    CHECK(tri == 16.0);
    for (const auto& c : state.children) CHECK(c->matrixWorld.elements[12] == 200.0);

    // Baked chainErrors mode: partial partition transition leaves distant partitions untouched.
    tn::engine::lod::InstancedLodState cstate;
    cstate.levelCount = 2;
    cstate.chainErrors = std::vector<double>{0.0, 0.25};
    cstate.budget = 4.0;
    cstate.hysteresis = 0.15;
    cstate.local = *lod0->boundingSphere;
    cstate.states.assign(16, 0);
    cstate.partitionOf = state.partitionOf;
    auto cmesh = std::make_shared<InstancedMesh>(lod0, mat, 16);
    for (uint32_t i = 0; i < 8; ++i) {
        Matrix4 m;
        m.makeTranslation(-100.0 + double(i) * 0.25, 0.0, 0.0);
        cmesh->setMatrixAt(i, m);
    }
    for (uint32_t i = 8; i < 16; ++i) {
        Matrix4 m;
        m.makeTranslation(200.0 + double(i - 8) * 0.25, 0.0, -300.0);
        cmesh->setMatrixAt(i, m);
    }
    for (uint32_t p = 0; p < 4; ++p) {
        for (std::size_t l = 0; l < 2; ++l) {
            auto child = std::make_shared<InstancedMesh>(geoms[l], mat, 4);
            child->count = 0;
            cmesh->add(*child);
            cstate.children.push_back(child);
        }
    }
    cam.position.set(-100, 0, 2);
    cam.updateMatrixWorld();
    double ct1 = 0;
    CHECK(tn::engine::lod::selectInstancedLods(*cmesh, cstate, cam, 1080, 1.0, ct1));
    CHECK(ct1 > 16.0);
    std::vector<uint32_t> cver1;
    for (const auto& c : cstate.children) cver1.push_back(c->instanceMatrix->version());
    cam.position.set(-100, 0, 80);
    cam.updateMatrixWorld();
    double ct2 = 0;
    CHECK(tn::engine::lod::selectInstancedLods(*cmesh, cstate, cam, 1080, 1.0, ct2));
    CHECK(ct2 < ct1);
    for (std::size_t c = 4; c < 8; ++c) CHECK(cstate.children[c]->instanceMatrix->version() == cver1[c]);
    // Invalid viewport refuses without modifying state or children.
    double ctBad = 0;
    CHECK(!tn::engine::lod::selectInstancedLods(*cmesh, cstate, cam, -1.0, 1.0, ctBad));

    // Bit-exact parity against selectLodLevel for !authored discrete chains across uniform fast-path skips,
    // hysteresis coarsen/refine steps, scale variations, near-plane degeneracy, and OrthographicCamera.
    auto checkParity = [&](const std::shared_ptr<BufferGeometry>& g0, const std::shared_ptr<BufferGeometry>& g1,
                           const std::shared_ptr<BufferGeometry>& g2) {
        const std::array<std::shared_ptr<BufferGeometry>, 3> lvGeoms = {g0, g1, g2};
        auto meshP = std::make_shared<InstancedMesh>(g0, mat, 8);
        tn::engine::lod::InstancedLodState pstate;
        pstate.levelCount = 3;
        pstate.chainErrors = std::vector<double>{0.0, 0.25, 0.85};
        pstate.budget = 2.0;
        pstate.hysteresis = 0.25;
        pstate.local = *g0->boundingSphere;
        pstate.states.assign(8, 0);
        pstate.partitionOf = {0, 0, 0, 0, 1, 1, 1, 1};
        std::vector<int> refStates(8, 0);

        for (uint32_t i = 0; i < 4; ++i) {
            Matrix4 m;
            const double s = (i % 2 == 0) ? 1.0 : 1.75;
            m.makeScale(s, s, s);
            m.setPosition(Vector3{double(i) * 0.4, 0.0, 0.0});
            meshP->setMatrixAt(i, m);
        }
        for (uint32_t i = 4; i < 8; ++i) {
            Matrix4 m;
            m.makeScale(1.2, 1.2, 1.2);
            m.setPosition(Vector3{double(i - 4) * 0.3, 0.0, -400.0});
            meshP->setMatrixAt(i, m);
        }
        for (uint32_t p = 0; p < 2; ++p) {
            for (std::size_t l = 0; l < 3; ++l) {
                auto child = std::make_shared<InstancedMesh>(lvGeoms[l], mat, 4);
                child->count = 0;
                meshP->add(*child);
                pstate.children.push_back(child);
            }
        }
        meshP->updateMatrixWorld(true);

        auto verifyStep = [&](Camera& activeCam, double vh, double bias) {
            double triOut = 0.0;
            CHECK(tn::engine::lod::selectInstancedLods(*meshP, pstate, activeCam, vh, bias, triOut));
            const double nearP = tn::engine::lod::cameraNear(activeCam);
            for (uint32_t i = 0; i < 8; ++i) {
                Matrix4 lm;
                meshP->getMatrixAt(i, lm);
                Matrix4 wm;
                wm.multiplyMatrices(meshP->matrixWorld, lm);
                const Sphere ws = tn::engine::lod::worldSphere(pstate.local, wm);
                double depth = 0.0;
                bool degen = false;
                tn::engine::lod::conservativeViewDepth(activeCam, ws.center, ws.radius, nearP, depth, degen);
                const tn::engine::lod::LodView view{&activeCam, degen, depth * bias, vh, false};
                int refLevel = 0;
                std::string err;
                CHECK(tn::engine::lod::selectLodLevel(
                    *pstate.chainErrors, refStates[i],
                    pstate.budget / std::max(wm.getMaxScaleOnAxis(), std::numeric_limits<double>::epsilon()),
                    pstate.hysteresis, {view}, refLevel, err));
                CHECK(pstate.states[i] == refLevel);
                refStates[i] = refLevel;
            }
        };

        PerspectiveCamera persp(60, 1, 0.5, 1000);
        // Step 1: initial close pose (partition 0 near-plane degenerate, partition 1 uniform coarsest)
        persp.position.set(0.5, 0, 1.0);
        persp.updateMatrixWorld(true);
        verifyStep(persp, 720.0, 1.0);
        // Step 2: steady / small move (exercises O(1) uniform skip on partition 1 + scale/hysteresis on partition 0)
        persp.position.set(0.5, 0, 18.0);
        persp.updateMatrixWorld(true);
        verifyStep(persp, 720.0, 1.0);
        verifyStep(persp, 720.0, 1.0);
        // Step 3: hysteresis coarsening & refinement steps across distance sweep
        for (double z : {35.0, 42.0, 58.0, 85.0, 140.0, 65.0, 25.0, 0.8}) {
            persp.position.set(0.5, 0, z);
            persp.updateMatrixWorld(true);
            verifyStep(persp, 720.0, 1.15);
        }

        OrthographicCamera ortho(-10.0, 10.0, 10.0, -10.0, 0.5, 1000.0);
        ortho.zoom = 1.5;
        ortho.position.set(0.5, 0, 2.0);
        ortho.updateMatrixWorld(true);
        verifyStep(ortho, 720.0, 1.0);
        ortho.position.set(0.5, 0, 50.0);
        ortho.updateMatrixWorld(true);
        verifyStep(ortho, 720.0, 1.0);
    };
    checkParity(lod0, lod1, lod2);
}

void ground_snap_apply() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t out{};

    // Build parent (rotated + scaled) -> group -> model -> foot(Bone) + head(Bone) + mesh(SkinnedMesh).
    tn_handle_t world{}, group{}, model{}, foot{}, head{}, sibling{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &world, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &group, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &model, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &foot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &head, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &sibling, &d.value) == TN_OK);

    auto addChild = [&](tn_handle_t p, tn_handle_t c) {
        const tn_value_t arg = ref(c);
        CHECK(tn_invoke(p, "add", &arg, 1, &out, &d.value) == TN_OK);
    };
    addChild(world, group);
    addChild(group, model);
    addChild(group, sibling);
    addChild(model, foot);
    addChild(foot, head);

    const tn_value_t wy = num(2.0), wrot = num(0.4), wsx = num(1.5), wsy = num(1.2);
    CHECK(tn_set(world, "position.y", &wy, &d.value) == TN_OK);
    CHECK(tn_set(world, "rotation.y", &wrot, &d.value) == TN_OK);
    CHECK(tn_set(world, "scale.x", &wsx, &d.value) == TN_OK);
    CHECK(tn_set(world, "scale.y", &wsy, &d.value) == TN_OK);

    const tn_value_t fy = num(0.5), hy = num(1.5), sibY = num(0.8);
    CHECK(tn_set(foot, "position.y", &fy, &d.value) == TN_OK);
    CHECK(tn_set(head, "position.y", &hy, &d.value) == TN_OK);
    CHECK(tn_set(sibling, "position.y", &sibY, &d.value) == TN_OK);

    // Also attach a SkinnedMesh with AttachedBindMode under model to verify bindMatrixInverse updates.
    auto modelPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(model)->ptr);
    auto footPtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(foot)->ptr);
    auto headPtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(head)->ptr);
    auto groupPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(group)->ptr);
    auto siblingPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(sibling)->ptr);
    auto worldPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(world)->ptr);
    auto* modelObj = modelPtr.get();
    auto* footObj = footPtr.get();
    auto* headObj = headPtr.get();
    auto* groupObj = groupPtr.get();
    auto* siblingObj = siblingPtr.get();
    auto* worldObj = worldPtr.get();
    auto geom = makeBoxGeometry();
    auto mat = std::make_shared<Material>(MaterialType::Standard);
    auto skinned = std::make_shared<SkinnedMesh>(geom, mat);
    skinned->attached = true;
    modelObj->add(*skinned);
    auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{footPtr, headPtr});
    skinned->bind(skeleton);

    const tn_value_t objects[] = {ref(foot), ref(head)};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 2;
    list.values = objects;
    const double radiiValues[] = {0.25, 0.5};
    tn_value_t radii{};
    radii.kind = TN_VALUE_NUMBERS;
    radii.count = 2;
    radii.numbers = radiiValues;
    const tn_value_t attachArgs[] = {list, radii};
    CHECK(tn_invoke(model, "__tnSphereBoundsAttach", attachArgs, 2, &out, &d.value) == TN_OK);

    // 1. enabled = false measures clearance without moving group.
    const double biasY = -0.1;
    // Initial lowest = worldY (2.0) + footLocalY (0.5) * wsy (1.2) - radius (0.25) + biasY (-0.1) = 2.25
    const tn_value_t callDisabled[] = {ref(group), num(0.0), num(1.0 / 30.0), num(0.5), num(0), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", callDisabled, 6, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER && std::abs(out.number - 2.25) < 1e-9);
    CHECK(std::abs(groupObj->position.y) < 1e-12);

    // 2. maxRate clamps downward correction: desired = -2.25, maxRate = 0.5, dt = 0.1 -> correction = -0.05.
    const tn_value_t callClamped[] = {ref(group), num(0.0), num(0.1), num(0.5), num(1), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", callClamped, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number - 2.20) < 1e-9);
    // world scale Y is 1.2 -> local group.position.y changed by -0.05 / 1.2
    CHECK(std::abs(groupObj->position.y - (-0.05 / 1.2)) < 1e-9);

    // Verify all descendant world matrices + SkinnedMesh bindMatrixInverse match a forced fresh walk to 1e-9.
    const std::array<double, 16> footWorldAfter = footObj->matrixWorld.elements;
    const std::array<double, 16> headWorldAfter = headObj->matrixWorld.elements;
    const std::array<double, 16> siblingWorldAfter = siblingObj->matrixWorld.elements;
    const std::array<double, 16> skinWorldAfter = skinned->matrixWorld.elements;
    const std::array<double, 16> skinBindInvAfter = skinned->bindMatrixInverse.elements;
    const uint64_t footRevAfter = footObj->revision();
    const uint64_t headRevAfter = headObj->revision();

    // Subsequent MatrixWorldPass (updateMatrixWorldVisible(false, true)) must perform ZERO redundant recomposes
    // and keep Skeleton::poseVersion unchanged from pure world grounding moves.
    const uint64_t poseVerAfterSnap = skeleton->poseVersion();
    worldObj->updateMatrixWorldVisible(false, true);
    CHECK(footObj->revision() == footRevAfter);
    CHECK(headObj->revision() == headRevAfter);
    CHECK(skeleton->poseVersion() == poseVerAfterSnap);

    // Compare against forced full recomposition.
    worldObj->updateWorldMatrix(true, true, true);
    for (int i = 0; i < 16; ++i) {
        CHECK(std::abs(footWorldAfter[i] - footObj->matrixWorld.elements[i]) < 1e-9);
        CHECK(std::abs(headWorldAfter[i] - headObj->matrixWorld.elements[i]) < 1e-9);
        CHECK(std::abs(siblingWorldAfter[i] - siblingObj->matrixWorld.elements[i]) < 1e-9);
        CHECK(std::abs(skinWorldAfter[i] - skinned->matrixWorld.elements[i]) < 1e-9);
        CHECK(std::abs(skinBindInvAfter[i] - skinned->bindMatrixInverse.elements[i]) < 1e-9);
    }

    // 3. Upward snap when pose sits below surfaceY ignores downward maxRate clamp (immediate raise).
    const tn_value_t callUp[] = {ref(group), num(5.0), num(0.1), num(0.5), num(1), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", callUp, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);

    // 4. Non-carrying group falls back to re-measuring model clearance without moving model.
    tn_handle_t detached{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &detached, &d.value) == TN_OK);
    auto detachedPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(detached)->ptr);
    auto* detachedObj = detachedPtr.get();
    const tn_value_t callNonCarrier[] = {ref(detached), num(2.0), num(0.1), num(-1.0), num(1), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", callNonCarrier, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number - 3.0) < 1e-9); // model remained at surface 5.0
    CHECK(std::abs(detachedObj->position.y - (-3.0)) < 1e-9);

    // 5. GPU-jointed skeleton fast path computes exact deferred-bone clearance and preserves validity.
    footObj->enableTrackedTransform();
    headObj->enableTrackedTransform();
    auto gpuStream = std::make_shared<std::vector<float>>(24, 0.0f);
    auto gpuValid = std::make_shared<bool>(true);
    CHECK(footObj->enableDeferredTransform(gpuStream, 0, gpuValid));
    CHECK(headObj->enableDeferredTransform(gpuStream, 12, gpuValid));
    footObj->gpuJointBoundary = gpuValid;
    footObj->gpuJointHierarchy = Object3D::hierarchyVersion();
    headObj->gpuJointBoundary = gpuValid;
    headObj->gpuJointHierarchy = Object3D::hierarchyVersion();
    CHECK(footObj->skipsGpuJointSubtree() && headObj->skipsGpuJointSubtree());
    const double movedFootPos[3] = {0.0, 0.9, 0.0};
    const double movedHeadPos[3] = {0.0, 1.1, 0.0};
    CHECK(footObj->deferTransformValue(0, movedFootPos));
    CHECK(headObj->deferTransformValue(0, movedHeadPos));
    CHECK(footObj->hasDeferredTransform());
    const tn_value_t callGpuDisabled[] = {ref(group), num(5.0), num(0.1), num(-1.0), num(0), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", callGpuDisabled, 6, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER);
    const double fastClearance = out.number;
    // Foot moved locally +0.4 in Y relative to step 3 (`surfaceY = 5.0`, worldY scale = 1.2): +0.4 * 1.2 = +0.48.
    CHECK(std::abs(fastClearance - 0.48) < 1e-6);
    CHECK(footObj->hasDeferredTransform());
    CHECK(*gpuValid && footObj->skipsGpuJointSubtree() && headObj->skipsGpuJointSubtree());
    // Applying vertical correction via GPU-joint fast shift preserves gpuJointBoundary and Skeleton::poseVersion.
    const uint64_t poseBeforeGpuSnap = skeleton->poseVersion();
    const tn_value_t callGpuApply[] = {ref(group), num(5.0), num(0.1), num(-1.0), num(1), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", callGpuApply, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-6);
    CHECK(*gpuValid && footObj->skipsGpuJointSubtree());
    CHECK(skeleton->poseVersion() == poseBeforeGpuSnap);

    // 6. Non-GPU hierarchy: pure-Y settle + horizontal move+snap keeps Bone & sibling world matrices exact
    // with zero redundant MatrixWorldPass recomposes.
    tn_handle_t plainWorld{}, plainGroup{}, plainModel{}, plainBone{}, plainSibling{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &plainWorld, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &plainGroup, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &plainModel, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &plainBone, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &plainSibling, &d.value) == TN_OK);
    addChild(plainWorld, plainGroup);
    addChild(plainGroup, plainModel);
    addChild(plainGroup, plainSibling);
    addChild(plainModel, plainBone);
    auto plainWorldObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(plainWorld)->ptr);
    auto plainGroupObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(plainGroup)->ptr);
    auto plainBoneObj = std::static_pointer_cast<Bone>(tn::abi::objectOf(plainBone)->ptr);
    auto plainSiblingObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(plainSibling)->ptr);
    plainWorldObj->position.set(0.0, 2.0, 0.0);
    plainBoneObj->position.set(0.0, 0.5, 0.0);
    plainSiblingObj->position.set(1.0, 0.8, 0.0);
    const tn_value_t plainObjs[] = {ref(plainBone)};
    tn_value_t plainList{};
    plainList.kind = TN_VALUE_ARRAY;
    plainList.count = 1;
    plainList.values = plainObjs;
    const double plainRadiiValues[] = {0.25};
    tn_value_t plainRadii{};
    plainRadii.kind = TN_VALUE_NUMBERS;
    plainRadii.count = 1;
    plainRadii.numbers = plainRadiiValues;
    const tn_value_t plainAttach[] = {plainList, plainRadii};
    CHECK(tn_invoke(plainModel, "__tnSphereBoundsAttach", plainAttach, 2, &out, &d.value) == TN_OK);
    // Initial snap without prior updateMatrixWorldVisible: must compose sibling and bone accurately.
    const tn_value_t plainSnap1[] = {ref(plainGroup), num(0.0), num(1.0 / 30.0), num(-1.0), num(1), num(-0.1)};
    CHECK(tn_invoke(plainModel, "__tnGroundSnapApply", plainSnap1, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    // Horizontal move + animated bone local change followed by another snap.
    plainGroupObj->position.x = 3.0;
    plainBoneObj->position.x = 0.25;
    const tn_value_t plainSnap2[] = {ref(plainGroup), num(1.0), num(1.0 / 30.0), num(-1.0), num(1), num(-0.1)};
    CHECK(tn_invoke(plainModel, "__tnGroundSnapApply", plainSnap2, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    const std::array<double, 16> plainBoneAfter = plainBoneObj->matrixWorld.elements;
    const std::array<double, 16> plainSiblingAfter = plainSiblingObj->matrixWorld.elements;
    const uint64_t plainBoneRev = plainBoneObj->revision();
    const uint64_t plainSiblingRev = plainSiblingObj->revision();
    plainWorldObj->updateMatrixWorldVisible(false, true);
    CHECK(plainBoneObj->revision() == plainBoneRev);
    CHECK(plainSiblingObj->revision() == plainSiblingRev);
    plainWorldObj->updateWorldMatrix(true, true, true);
    for (int i = 0; i < 16; ++i) {
        CHECK(std::abs(plainBoneAfter[i] - plainBoneObj->matrixWorld.elements[i]) < 1e-9);
        CHECK(std::abs(plainSiblingAfter[i] - plainSiblingObj->matrixWorld.elements[i]) < 1e-9);
    }

    // 7. Pose-cache hit on repeated call + tilted model hierarchy + GPU-joint subtree skip in shiftWorldYInPlace.
    const tn_value_t callCacheHit[] = {ref(plainGroup), num(1.0), num(1.0 / 30.0), num(-1.0), num(1), num(-0.1)};
    CHECK(tn_invoke(plainModel, "__tnGroundSnapApply", callCacheHit, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    auto plainModelObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(plainModel)->ptr);
    plainModelObj->rotation.z = 0.25;
    plainModelObj->updateMatrix();
    const tn_value_t callTilted[] = {ref(plainGroup), num(2.0), num(1.0 / 30.0), num(-1.0), num(1), num(-0.1)};
    CHECK(tn_invoke(plainModel, "__tnGroundSnapApply", callTilted, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    const std::array<double, 16> tiltedBoneAfter = plainBoneObj->matrixWorld.elements;
    plainWorldObj->updateWorldMatrix(true, true, true);
    for (int i = 0; i < 16; ++i) CHECK(std::abs(tiltedBoneAfter[i] - plainBoneObj->matrixWorld.elements[i]) < 1e-9);

    // 8. Four-bone chain ending in a leaf: the leaf only has its origin measured, and a clean character
    // shifts in place rather than recomposing every bone.
    tn_handle_t deepWorldT{}, deepGroupT{}, deepModelT{}, deepA{}, deepB{}, deepC{}, deepD{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &deepWorldT, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &deepGroupT, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &deepModelT, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &deepA, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &deepB, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &deepC, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &deepD, &d.value) == TN_OK);
    addChild(deepWorldT, deepGroupT);
    addChild(deepGroupT, deepModelT);
    addChild(deepModelT, deepA);
    addChild(deepA, deepB);
    addChild(deepB, deepC);
    addChild(deepC, deepD);
    auto deepWorldPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepWorldT)->ptr);
    auto deepGroupPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepGroupT)->ptr);
    auto deepModelPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepModelT)->ptr);
    auto deepAPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepA)->ptr);
    auto deepBPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepB)->ptr);
    auto deepCPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepC)->ptr);
    auto deepDPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(deepD)->ptr);
    Object3D* const deepBones[4] = {deepAPtr.get(), deepBPtr.get(), deepCPtr.get(), deepDPtr.get()};
    const double deepRadii[4] = {0.1, 0.12, 0.08, 0.2};
    deepWorldPtr->position.set(0.0, 3.0, 0.0);
    deepWorldPtr->rotation.y = 0.55;
    deepWorldPtr->scale.set(1.4, 1.3, 1.4);
    deepGroupPtr->position.set(0.0, 1.0, 0.0);
    deepModelPtr->rotation.z = 0.2;
    deepAPtr->position.set(0.0, 0.5, 0.0);
    deepBPtr->position.set(0.2, 0.6, 0.1);
    deepCPtr->position.set(0.1, 0.4, -0.2);
    deepDPtr->position.set(0.3, 0.25, 0.15);
    const tn_value_t deepObjects[] = {ref(deepA), ref(deepB), ref(deepC), ref(deepD)};
    tn_value_t deepList{};
    deepList.kind = TN_VALUE_ARRAY;
    deepList.count = 4;
    deepList.values = deepObjects;
    tn_value_t deepRadiiValue{};
    deepRadiiValue.kind = TN_VALUE_NUMBERS;
    deepRadiiValue.count = 4;
    deepRadiiValue.numbers = deepRadii;
    const tn_value_t deepAttach[] = {deepList, deepRadiiValue};
    CHECK(tn_invoke(deepModelT, "__tnSphereBoundsAttach", deepAttach, 2, &out, &d.value) == TN_OK);
    auto deepBruteLowest = [&]() {
        deepWorldPtr->updateWorldMatrix(true, true, true);
        double low = std::numeric_limits<double>::infinity();
        for (int b = 0; b < 4; ++b)
            low = std::min(low, deepBones[b]->matrixWorld.elements[13] - deepRadii[b]);
        return low - 0.1;
    };
    auto deepMeasureOnly = [&]() {
        const tn_value_t call[] = {ref(deepGroupT), num(0.0), num(1.0 / 30.0), num(-1.0), num(0), num(-0.1)};
        CHECK(tn_invoke(deepModelT, "__tnGroundSnapApply", call, 6, &out, &d.value) == TN_OK);
        return out.number;
    };
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    // Compiling the chain classifies each link. A prop spawning beside the rig must not reclassify it.
    struct Link : Object3D {
        mutable int classifications = 0;
        std::string_view type() const override { ++classifications; return "Object3D"; }
    } link;
    deepModelPtr->add(link);
    link.add(*deepAPtr);
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    CHECK(link.classifications > 0);
    const int classified = link.classifications;
    Object3D prop;
    deepWorldPtr->add(prop);
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    CHECK(link.classifications == classified);
    link.position.y = -1.5;
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    deepModelPtr->add(*deepAPtr);
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    deepModelPtr->remove(link);
    deepWorldPtr->remove(prop);
    // A mid-chain rotation and a moved leaf still measure to the brute-force minimum of the four origins.
    deepCPtr->rotation.y = 0.35;
    deepDPtr->position.x = 0.55;
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    // Changing only the model tilt invalidates cached heights even when all local transforms hold.
    deepModelPtr->rotation.z = 0.0;
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);
    deepModelPtr->rotation.z = -0.18;
    CHECK(std::abs(deepMeasureOnly() - deepBruteLowest()) < 1e-9);

    // Clean shift: every bone moves by exactly the applied correction and keeps the other 15 elements bit
    // for bit, so the snap shifted the rig instead of recomposing it.
    const double deepLowest = deepBruteLowest();
    deepWorldPtr->updateWorldMatrix(true, true, true);
    std::array<double, 16> deepBefore[4];
    for (int b = 0; b < 4; ++b) deepBefore[b] = deepBones[b]->matrixWorld.elements;
    const tn_value_t deepSnap[] = {ref(deepGroupT), num(2.0), num(1.0 / 30.0), num(-1.0), num(1), num(-0.1)};
    CHECK(tn_invoke(deepModelT, "__tnGroundSnapApply", deepSnap, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    const double deepDy = 2.0 - deepLowest;
    for (int b = 0; b < 4; ++b) {
        const std::array<double, 16>& now = deepBones[b]->matrixWorld.elements;
        for (int k = 0; k < 16; ++k) {
            if (k == 13) CHECK(std::abs(now[k] - (deepBefore[b][k] + deepDy)) < 1e-9);
            else CHECK(now[k] == deepBefore[b][k]);
        }
    }

    // A bone edited without updateMatrix() is composed by the snap, not blind-shifted with the rest.
    deepWorldPtr->updateWorldMatrix(true, true, true);
    deepCPtr->position.x += 0.4;
    const tn_value_t deepDirtySnap[] = {ref(deepGroupT), num(2.0), num(1.0 / 30.0), num(-1.0), num(1), num(-0.1)};
    CHECK(tn_invoke(deepModelT, "__tnGroundSnapApply", deepDirtySnap, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    std::array<double, 16> deepDirtyAfter[4];
    for (int b = 0; b < 4; ++b) deepDirtyAfter[b] = deepBones[b]->matrixWorld.elements;
    deepWorldPtr->updateWorldMatrix(true, true, true);
    for (int b = 0; b < 4; ++b)
        for (int k = 0; k < 16; ++k)
            CHECK(std::abs(deepDirtyAfter[b][k] - deepBones[b]->matrixWorld.elements[k]) < 1e-9);

    // A model-origin sphere has no parent in the compiled chain. Mix it with a moving leaf.
    const tn_value_t mixedObjects[] = {ref(deepModelT), ref(deepD)};
    deepList.values = mixedObjects;
    deepList.count = deepRadiiValue.count = 2;
    const tn_value_t mixedAttach[] = {deepList, deepRadiiValue};
    CHECK(tn_invoke(deepModelT, "__tnSphereBoundsAttach", mixedAttach, 2, &out, &d.value) == TN_OK);
    for (double tilt : {0.0, 0.6, -0.4}) {
        deepModelPtr->rotation.x = tilt;
        deepBPtr->scale.set(0.7, 1.5, 0.8);
        deepBPtr->rotation.z = 0.42;
        for (double y : {-4.0, 3.0}) {
            deepDPtr->position.y = y;
            const double measured = deepMeasureOnly();
            deepWorldPtr->updateWorldMatrix(true, true, true);
            const double low = std::min(deepModelPtr->matrixWorld.elements[13] - deepRadii[0],
                                        deepDPtr->matrixWorld.elements[13] - deepRadii[1]);
            CHECK(std::abs(measured - (low - 0.1)) < 1e-9);
        }
    }

    // 9. Repeated snaps under a still and then a moving parent whose upright scale is not 1: each call answers the
    // exact local offset, the shifted rig still matches a forced walk, and a set whose object died fails closed.
    tn_handle_t snapParent{}, snapGroup{}, snapModel{}, snapBone{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &snapParent, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &snapGroup, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &snapModel, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &snapBone, &d.value) == TN_OK);
    addChild(snapParent, snapGroup);
    addChild(snapGroup, snapModel);
    addChild(snapModel, snapBone);
    auto snapParentPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(snapParent)->ptr);
    auto snapGroupPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(snapGroup)->ptr);
    auto snapBonePtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(snapBone)->ptr);
    snapParentPtr->position.set(0.0, 1.0, 0.0);
    snapParentPtr->scale.set(1.0, 2.0, 1.0);
    snapGroupPtr->position.set(0.0, 0.5, 0.0);
    snapBonePtr->position.set(0.0, 1.0, 0.0);
    const tn_value_t snapObjects[] = {ref(snapBone)};
    tn_value_t snapList{};
    snapList.kind = TN_VALUE_ARRAY;
    snapList.count = 1;
    snapList.values = snapObjects;
    const double snapRadiiValues[] = {0.0};
    tn_value_t snapRadii{};
    snapRadii.kind = TN_VALUE_NUMBERS;
    snapRadii.count = 1;
    snapRadii.numbers = snapRadiiValues;
    const tn_value_t snapAttach[] = {snapList, snapRadii};
    CHECK(tn_invoke(snapModel, "__tnSphereBoundsAttach", snapAttach, 2, &out, &d.value) == TN_OK);
    // Bone world Y = 1.0 + 2.0 * (0.5 + 1.0) = 4.0; world scale Y 2.0 -> group local offset -2.0 / 2.0.
    const tn_value_t snapTo2[] = {ref(snapGroup), num(2.0), num(1.0 / 30.0), num(-1.0), num(1), num(0.0)};
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapTo2, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    CHECK(std::abs(snapGroupPtr->position.y - (-0.5)) < 1e-12);
    CHECK(std::abs(snapBonePtr->matrixWorld.elements[13] - 2.0) < 1e-9);
    // A still rig answers zero and moves nothing on the next call.
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapTo2, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    CHECK(std::abs(snapGroupPtr->position.y - (-0.5)) < 1e-12);
    // Moving the parent raises the bone to 4.5 -> -2.5 correction -> 2.5 / 2.0 back out of the local Y.
    snapParentPtr->position.y = 3.5;
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapTo2, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(out.number) < 1e-9);
    CHECK(std::abs(snapGroupPtr->position.y - (-1.75)) < 1e-12);
    CHECK(std::abs(snapBonePtr->matrixWorld.elements[13] - 2.0) < 1e-9);
    const std::array<double, 16> snapBoneAfter = snapBonePtr->matrixWorld.elements;
    snapParentPtr->updateWorldMatrix(true, true, true);
    for (int i = 0; i < 16; ++i) CHECK(std::abs(snapBoneAfter[i] - snapBonePtr->matrixWorld.elements[i]) < 1e-9);

    // A group that does not carry the model corrects through its own parent: an upright parent divides the local Y,
    // a rotated one resolves a world +correction through the inverse, and both move the world Y by the correction.
    tn_handle_t outParent{}, outGroup{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &outParent, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &outGroup, &d.value) == TN_OK);
    addChild(outParent, outGroup);
    auto outParentPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(outParent)->ptr);
    auto outGroupPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(outGroup)->ptr);
    outParentPtr->scale.set(1.0, 1.5, 1.0);
    const tn_value_t snapOut[] = {ref(outGroup), num(0.0), num(1.0 / 30.0), num(-1.0), num(1), num(0.0)};
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapOut, 6, &out, &d.value) == TN_OK);
    CHECK(std::abs(outGroupPtr->position.y - (-2.0 / 1.5)) < 1e-12);
    CHECK(std::abs(out.number - 2.0) < 1e-9); // the model did not move, so the re-measure answers the clearance
    outParentPtr->rotation.z = 0.3;
    outParentPtr->updateWorldMatrix(true, true, true);
    const Vector3 rotatedBefore(outGroupPtr->matrixWorld.elements[12], outGroupPtr->matrixWorld.elements[13],
                                outGroupPtr->matrixWorld.elements[14]);
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapOut, 6, &out, &d.value) == TN_OK);
    outParentPtr->updateWorldMatrix(true, true, true);
    CHECK(std::abs(outGroupPtr->matrixWorld.elements[12] - rotatedBefore.x) < 1e-9);
    CHECK(std::abs(outGroupPtr->matrixWorld.elements[13] - (rotatedBefore.y - 2.0)) < 1e-9);
    CHECK(std::abs(outGroupPtr->matrixWorld.elements[14] - rotatedBefore.z) < 1e-9);

    // An attached bone that dies between calls fails closed, and the failed set is not kept as a compiled one.
    const tn_value_t snapRemove = ref(snapBone);
    CHECK(tn_invoke(snapModel, "remove", &snapRemove, 1, &out, &d.value) == TN_OK);
    CHECK(tn_object_release(snapBone, &d.value) == TN_OK);
    snapBonePtr.reset();
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapTo2, 6, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("an attached object is gone; attach again") != std::string::npos);
    CHECK(tn_invoke(snapModel, "__tnGroundSnapApply", snapTo2, 6, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("an attached object is gone; attach again") != std::string::npos);

    // 10. ModelLod from one call a frame: a still mesh answers the level it kept, a moved or rescaled one reselects
    // the level a fresh pose picks, and a mesh that died fails closed.
    tn_handle_t lodCamera{}, lodGeom{}, lodMat{}, lodMesh{};
    CHECK(tn_construct(ctx, "PerspectiveCamera", nullptr, 0, &lodCamera, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &lodGeom, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &lodMat, &d.value) == TN_OK);
    const tn_value_t lodParts[2] = {ref(lodGeom), ref(lodMat)};
    CHECK(tn_construct(ctx, "Mesh", lodParts, 2, &lodMesh, &d.value) == TN_OK);
    auto lodMeshPtr = std::static_pointer_cast<Mesh>(tn::abi::objectOf(lodMesh)->ptr);
    lodMeshPtr->position.set(0.0, 0.0, -10.0);
    lodMeshPtr->updateWorldMatrix(true, false);
    // Errors 0/2/8 at 100 px: at depth 9 the two coarser levels project past the budget, far away both fit.
    const double lodErrorValues[] = {0.0, 2.0, 8.0};
    tn_value_t lodErrors{};
    lodErrors.kind = TN_VALUE_NUMBERS;
    lodErrors.count = 3;
    lodErrors.numbers = lodErrorValues;
    const double lodLocalValues[] = {0.0, 0.0, 0.0, 1.0};
    tn_value_t lodLocal{};
    lodLocal.kind = TN_VALUE_NUMBERS;
    lodLocal.count = 4;
    lodLocal.numbers = lodLocalValues;
    const tn_value_t lodAttach[] = {lodErrors, lodLocal, num(100.0), num(0.1), num(2)};
    CHECK(tn_invoke(lodMesh, "__tnModelLodAttach", lodAttach, 5, &out, &d.value) == TN_OK);
    const tn_value_t lodObjects[] = {ref(lodMesh)};
    tn_value_t lodList{};
    lodList.kind = TN_VALUE_ARRAY;
    lodList.count = 1;
    lodList.values = lodObjects;
    CHECK(tn_invoke(lodCamera, "__tnModelLodMeshes", &lodList, 1, &out, &d.value) == TN_OK);
    const tn_value_t lodSelect[] = {num(1000.0), num(1.0)};
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 2 && out.numbers[0] == 0.0 && out.numbers[1] == 0.0);
    // The same pose again, and the same pose with the cached sphere forced stale, both keep level 0.
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 0);
    lodMeshPtr->updateMatrix();
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 0);
    // Far away both coarser levels fit the budget: the cached world sphere must follow the move.
    lodMeshPtr->position.z = -10000.0;
    lodMeshPtr->updateWorldMatrix(true, false);
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 2 && out.numbers[0] == 0.0 && out.numbers[1] == 2.0);
    // Scaled 200x the pixel budget shrinks to 0.5, so only level 1 fits: the cached world scale must follow too.
    lodMeshPtr->scale.set(200.0, 200.0, 200.0);
    lodMeshPtr->updateWorldMatrix(true, false);
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 2 && out.numbers[0] == 0.0 && out.numbers[1] == 1.0);
    // PRD-486: a rig is measured at its central bone, so root motion and a ragdoll carry the bounds along.
    auto lodBone = std::make_shared<Bone>();
    auto lodRig = std::make_shared<SkinnedMesh>(lodMeshPtr->geometry, lodMeshPtr->material);
    lodRig->add(*lodBone);
    lodRig->position.set(0.0, 0.0, -10000.0);
    lodRig->updateWorldMatrix(true, true);
    lodRig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{lodBone}));
    tn_handle_t lodRigHandle = tn::abi::shareObject(ctx, "SkinnedMesh", lodRig);
    const tn_value_t lodRigAttach[] = {lodErrors, lodLocal, num(100.0), num(0.1), num(0), num(0), num(1.0)};
    CHECK(tn_invoke(lodRigHandle, "__tnModelLodAttach", lodRigAttach, 7, &out, &d.value) == TN_OK);
    const tn_value_t lodRigObjects[] = {ref(lodRigHandle)};
    tn_value_t lodRigList{};
    lodRigList.kind = TN_VALUE_ARRAY;
    lodRigList.count = 1;
    lodRigList.values = lodRigObjects;
    CHECK(tn_invoke(lodCamera, "__tnModelLodMeshes", &lodRigList, 1, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 2 && out.numbers[1] == 2.0);
    lodBone->position.z = 9990.0;
    lodBone->updateWorldMatrix(true, false);
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 2 && out.numbers[1] == 0.0);
    // A bone index on a mesh with no skin is a caller's mistake, not a silent bind sphere.
    CHECK(tn_invoke(lodMesh, "__tnModelLodAttach", lodRigAttach, 7, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_invoke(lodMesh, "__tnModelLodAttach", lodAttach, 5, &out, &d.value) == TN_OK);
    CHECK(tn_invoke(lodCamera, "__tnModelLodMeshes", &lodList, 1, &out, &d.value) == TN_OK);
    // A mesh that died since the set was handed over fails closed, so the game hands the set over again.
    CHECK(tn_object_release(lodMesh, &d.value) == TN_OK);
    lodMeshPtr.reset();
    CHECK(tn_invoke(lodCamera, "__tnModelLodSelect", lodSelect, 2, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(d.message().find("a mesh in the set is gone; hand the set over again") != std::string::npos);

    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void billboard_face() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t out{};

    tn_handle_t parent{}, label{}, persp{}, ortho{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &parent, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &label, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "PerspectiveCamera", nullptr, 0, &persp, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "OrthographicCamera", nullptr, 0, &ortho, &d.value) == TN_OK);

    auto parentObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(parent)->ptr);
    auto labelObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(label)->ptr);
    auto perspObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(persp)->ptr);
    auto orthoObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(ortho)->ptr);

    parentObj->rotation.y = 0.22;
    parentObj->rotation.x = -0.15;
    parentObj->add(*labelObj);
    labelObj->position.set(1.0, 2.0, -3.0);

    perspObj->position.set(5.0, 7.0, 9.0);
    perspObj->lookAt(0.0, 0.0, 0.0);

    // 1. Perspective full face with rotated parent hierarchy.
    const tn_value_t callFull[] = {ref(persp), num(0)};
    CHECK(tn_invoke(label, "__tnBillboardFace", callFull, 2, &out, &d.value) == TN_OK);
    labelObj->updateWorldMatrix(true, false);
    Vector3 labelPos, perspPos, worldFront;
    Quaternion labelWorldQuat;
    labelObj->getWorldPosition(labelPos);
    perspObj->getWorldPosition(perspPos);
    labelObj->getWorldQuaternion(labelWorldQuat);
    worldFront.set(0.0, 0.0, 1.0).applyQuaternion(labelWorldQuat).normalize();
    Vector3 expectedDir;
    expectedDir.subVectors(perspPos, labelPos).normalize();
    CHECK(worldFront.distanceTo(expectedDir) < 1e-6);

    // 2. Orthographic camera uses parallel camera facing vector.
    orthoObj->position.set(0.0, 10.0, 10.0);
    orthoObj->lookAt(0.0, 0.0, 0.0);
    const tn_value_t callOrtho[] = {ref(ortho), num(0)};
    CHECK(tn_invoke(label, "__tnBillboardFace", callOrtho, 2, &out, &d.value) == TN_OK);
    labelObj->updateWorldMatrix(true, false);
    labelObj->getWorldQuaternion(labelWorldQuat);
    worldFront.set(0.0, 0.0, 1.0).applyQuaternion(labelWorldQuat).normalize();
    Quaternion orthoQuat;
    orthoObj->getWorldQuaternion(orthoQuat);
    Vector3 orthoFront(0.0, 0.0, -1.0);
    orthoFront.applyQuaternion(orthoQuat).negate().normalize();
    CHECK(worldFront.distanceTo(orthoFront) < 1e-6);

    // 3. Y-axis lock keeps world front horizontal toward perspective camera.
    const tn_value_t callLockY[] = {ref(persp), num(2)};
    CHECK(tn_invoke(label, "__tnBillboardFace", callLockY, 2, &out, &d.value) == TN_OK);
    labelObj->updateWorldMatrix(true, false);
    labelObj->getWorldQuaternion(labelWorldQuat);
    worldFront.set(0.0, 0.0, 1.0).applyQuaternion(labelWorldQuat).normalize();
    Vector3 horizExpected = expectedDir;
    horizExpected.y = 0.0;
    horizExpected.normalize();
    CHECK(std::abs(worldFront.y) < 1e-6);
    CHECK(worldFront.distanceTo(horizExpected) < 1e-6);

    // 4. Identity-rotated parent: the local angle is the facing angle, and an unchanged face keeps its
    // revision (no decompose, no invert, no bump).
    tn_handle_t flat{}, tag{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &flat, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &tag, &d.value) == TN_OK);
    auto flatObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(flat)->ptr);
    auto tagObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(tag)->ptr);
    flatObj->position.set(-2.0, 0.5, 4.0);
    flatObj->scale.set(2.0, 2.0, 2.0);
    flatObj->add(*tagObj);
    tagObj->position.set(0.5, -1.0, 2.0);
    perspObj->getWorldPosition(perspPos);
    const tn_value_t callFlatLockY[] = {ref(persp), num(2)};
    CHECK(tn_invoke(tag, "__tnBillboardFace", callFlatLockY, 2, &out, &d.value) == TN_OK);
    tagObj->updateWorldMatrix(true, false);
    tagObj->getWorldPosition(labelPos);
    tagObj->getWorldQuaternion(labelWorldQuat);
    worldFront.set(0.0, 0.0, 1.0).applyQuaternion(labelWorldQuat).normalize();
    expectedDir.subVectors(perspPos, labelPos);
    expectedDir.y = 0.0;
    expectedDir.normalize();
    CHECK(std::abs(worldFront.y) < 1e-6);
    CHECK(worldFront.distanceTo(expectedDir) < 1e-6);
    const uint64_t tagRev = tagObj->revision();
    CHECK(tn_invoke(tag, "__tnBillboardFace", callFlatLockY, 2, &out, &d.value) == TN_OK);
    CHECK(tagObj->revision() == tagRev);
    // Unrestricted face under the same parent matches the exact world front direction.
    const tn_value_t callFlatFull[] = {ref(persp), num(0)};
    CHECK(tn_invoke(tag, "__tnBillboardFace", callFlatFull, 2, &out, &d.value) == TN_OK);
    tagObj->updateWorldMatrix(true, false);
    tagObj->getWorldQuaternion(labelWorldQuat);
    worldFront.set(0.0, 0.0, 1.0).applyQuaternion(labelWorldQuat).normalize();
    expectedDir.subVectors(perspPos, labelPos).normalize();
    CHECK(worldFront.distanceTo(expectedDir) < 1e-6);

    // 5. An orthographic camera with a Y-axis lock reads the camera rotation only when it needs it.
    const tn_value_t callOrthoLockY[] = {ref(ortho), num(2)};
    CHECK(tn_invoke(tag, "__tnBillboardFace", callOrthoLockY, 2, &out, &d.value) == TN_OK);
    tagObj->updateWorldMatrix(true, false);
    tagObj->getWorldPosition(labelPos);
    tagObj->getWorldQuaternion(labelWorldQuat);
    worldFront.set(0.0, 0.0, 1.0).applyQuaternion(labelWorldQuat).normalize();
    Quaternion orthoLockQuat;
    orthoObj->getWorldQuaternion(orthoLockQuat);
    Vector3 orthoLockDir(0.0, 0.0, -1.0);
    orthoLockDir.applyQuaternion(orthoLockQuat).negate();
    orthoLockDir.y = 0.0;
    orthoLockDir.normalize();
    CHECK(std::abs(worldFront.y) < 1e-6);
    CHECK(worldFront.distanceTo(orthoLockDir) < 1e-6);

    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A rig whose every bone holds a deferred pose answers its cached lowest while no skeleton ticked; each tick, a
// non-bone link move, a held child under a moved parent and a materialized bone still measure exactly.
void ground_snap_skips_unchanged_deferred_skeleton_and_tracks_pose_changes() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t out{};
    tn_handle_t root{}, model{}, armature{}, foot{}, toe{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &root, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &model, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &armature, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &foot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &toe, &d.value) == TN_OK);
    auto addChild = [&](tn_handle_t p, tn_handle_t c) {
        const tn_value_t arg = ref(c);
        CHECK(tn_invoke(p, "add", &arg, 1, &out, &d.value) == TN_OK);
    };
    addChild(root, model);
    addChild(model, armature);
    addChild(armature, foot);
    addChild(foot, toe);
    const tn_value_t armY = num(1.0);
    CHECK(tn_set(armature, "position.y", &armY, &d.value) == TN_OK);
    auto footPtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(foot)->ptr);
    auto toePtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(toe)->ptr);
    auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{footPtr, toePtr});
    CHECK(footPtr->poseVersions().size() == 1 && toePtr->poseVersions().size() == 1);

    // Admission and materialization both move the skeleton's pose version and the bone's deferred version.
    footPtr->enableTrackedTransform();
    toePtr->enableTrackedTransform();
    uint64_t pose = skeleton->poseVersion();
    CHECK(footPtr->deferredVersion() == 0);
    CHECK(footPtr->enableDeferredTransform() && toePtr->enableDeferredTransform());
    CHECK(skeleton->poseVersion() > pose);
    CHECK(footPtr->deferredVersion() == 1 && toePtr->deferredVersion() == 1);
    CHECK(footPtr->enableDeferredTransform() && footPtr->deferredVersion() == 1);  // already admitted: no move
    const double s = std::sqrt(0.5);
    const double footPos[3] = {0.0, 0.5, 0.0}, footRotUp[4] = {0.0, 0.0, s, s}, toePos[3] = {1.0, 0.0, 0.0};
    CHECK(footPtr->deferTransformValue(0, footPos) && footPtr->deferTransformValue(3, footRotUp));
    CHECK(toePtr->deferTransformValue(0, toePos));
    CHECK(footPtr->deferredVersion() == 3 && toePtr->deferredVersion() == 2);
    CHECK(footPtr->hasDeferredTransform() && toePtr->hasDeferredTransform());

    const tn_value_t objects[] = {ref(foot), ref(toe)};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 2;
    list.values = objects;
    const double radiiValues[] = {0.25, 0.1};
    tn_value_t radii{};
    radii.kind = TN_VALUE_NUMBERS;
    radii.count = 2;
    radii.numbers = radiiValues;
    const tn_value_t attachArgs[] = {list, radii};
    CHECK(tn_invoke(model, "__tnSphereBoundsAttach", attachArgs, 2, &out, &d.value) == TN_OK);
    const tn_value_t measure[] = {ref(root), num(0.0), num(1.0 / 30.0), num(-1.0), num(0), num(0.0)};
    auto clearance = [&]() {
        CHECK(tn_invoke(model, "__tnGroundSnapApply", measure, 6, &out, &d.value) == TN_OK);
        CHECK(out.kind == TN_VALUE_NUMBER);
        return out.number;
    };
    // Foot at y 1.5 turned +90 deg about Z: the toe's +x offset points up, to y 2.5. Lowest: 1.5 - 0.25.
    CHECK(std::abs(clearance() - 1.25) < 1e-9);
    // Nothing ticked: the held rig answers the same, twice.
    CHECK(std::abs(clearance() - 1.25) < 1e-9);
    CHECK(std::abs(clearance() - 1.25) < 1e-9);
    CHECK(footPtr->hasDeferredTransform() && toePtr->hasDeferredTransform());  // measuring materializes nothing

    // A held skeleton can change height without ticking when its parent scales.
    const tn_value_t twice = num(2.0), unit = num(1.0);
    CHECK(tn_set(root, "scale.y", &twice, &d.value) == TN_OK);
    CHECK(std::abs(clearance() - 2.75) < 1e-9);
    CHECK(tn_set(root, "scale.y", &unit, &d.value) == TN_OK);
    CHECK(std::abs(clearance() - 1.25) < 1e-9);

    // The foot turns -90 deg; the toe holds its version and composes its cached TRS against the moved parent.
    const uint64_t toeVersion = toePtr->deferredVersion();
    const double footRotDown[4] = {0.0, 0.0, -s, s};
    CHECK(footPtr->deferTransformValue(3, footRotDown));
    CHECK(toePtr->deferredVersion() == toeVersion);
    CHECK(std::abs(clearance() - 0.4) < 1e-9);  // toe at 1 + 0.5 - 1 = 0.5, less its 0.1 radius
    CHECK(std::abs(clearance() - 0.4) < 1e-9);

    // A non-bone link moves while no skeleton ticks: the held-rig skip sees it.
    const tn_value_t armY2 = num(2.0);
    CHECK(tn_set(armature, "position.y", &armY2, &d.value) == TN_OK);
    CHECK(std::abs(clearance() - 1.4) < 1e-9);

    // The toe ticks alone.
    const double toePos2[3] = {2.0, 0.0, 0.0};
    CHECK(toePtr->deferTransformValue(0, toePos2));
    CHECK(std::abs(clearance() - 0.4) < 1e-9);  // toe at 2 + 0.5 - 2

    // Materializing a bone moves the pose version; the set reads the now-eager bone and measures the same.
    pose = skeleton->poseVersion();
    const uint64_t footVersion = footPtr->deferredVersion();
    footPtr->prepareLocalTransformWrite();
    CHECK(!footPtr->hasDeferredTransform());
    CHECK(skeleton->poseVersion() > pose);
    CHECK(footPtr->deferredVersion() == footVersion + 1);
    CHECK(std::abs(footPtr->quaternion.z + s) < 1e-12);
    CHECK(std::abs(clearance() - 0.4) < 1e-9);
    // An eager write on the materialized foot is seen next call: foot y 3 lifts the toe to 1.0, less 0.1.
    footPtr->position.y = 1.0;
    footPtr->markLocalTransformDirty();
    CHECK(std::abs(clearance() - 0.9) < 1e-9);

    // The reference: a full eager walk agrees with the last measurement.
    toePtr->prepareLocalTransformWrite();
    auto rootPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(root)->ptr);
    rootPtr->updateWorldMatrix(true, true, true);
    const double eagerLowest = std::min(footPtr->matrixWorld.elements[13] - 0.25, toePtr->matrixWorld.elements[13] - 0.1);
    CHECK(std::abs(eagerLowest - 0.9) < 1e-9);
    CHECK(std::abs(clearance() - 0.9) < 1e-9);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// Animated non-deferred bones measure lowest height and shift world Y cleanly in one pass without redundant recomposes
// or spurious revision bumps when clearance is zero.
void ground_snap_animated_bones_single_pass() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t out{};
    tn_handle_t root{}, model{}, armature{}, link{}, foot{}, toe{}, hiddenSibling{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &root, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &model, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &armature, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &link, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &foot, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &toe, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &hiddenSibling, &d.value) == TN_OK);
    auto addChild = [&](tn_handle_t p, tn_handle_t c) {
        const tn_value_t arg = ref(c);
        CHECK(tn_invoke(p, "add", &arg, 1, &out, &d.value) == TN_OK);
    };
    addChild(root, model);
    addChild(model, armature);
    addChild(armature, link);
    addChild(link, foot);
    addChild(foot, toe);
    addChild(model, hiddenSibling);

    auto rootPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(root)->ptr);
    auto modelPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(model)->ptr);
    auto linkPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(link)->ptr);
    auto footPtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(foot)->ptr);
    auto toePtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(toe)->ptr);
    auto hiddenPtr = std::static_pointer_cast<Object3D>(tn::abi::objectOf(hiddenSibling)->ptr);
    hiddenPtr->setVisible(false);
    hiddenPtr->position.y = -50.0;
    hiddenPtr->markLocalTransformDirty();

    auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{footPtr, toePtr});
    linkPtr->position.y = 1.0;
    linkPtr->markLocalTransformDirty();
    footPtr->position.y = 0.5;
    footPtr->quaternion.set(0.0, 0.0, std::sqrt(0.5), std::sqrt(0.5));
    footPtr->markLocalTransformDirty();
    toePtr->position.set(1.0, 0.0, 0.0);
    toePtr->markLocalTransformDirty();

    const tn_value_t objects[] = {ref(foot), ref(toe)};
    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 2;
    list.values = objects;
    const double radiiValues[] = {0.25, 0.1};
    tn_value_t radii{};
    radii.kind = TN_VALUE_NUMBERS;
    radii.count = 2;
    radii.numbers = radiiValues;
    const tn_value_t attachArgs[] = {list, radii};
    CHECK(tn_invoke(model, "__tnSphereBoundsAttach", attachArgs, 2, &out, &d.value) == TN_OK);

    // Frame 1: correction != 0 moves model down so lowest foot point sits at y=0, and all world matrices match oracle.
    const tn_value_t snapArgs[] = {ref(root), num(0.0), num(1.0 / 30.0), num(-1.0), num(1), num(0.0)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", snapArgs, 6, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER && std::abs(out.number) < 1e-9);
    const double snapY1 = modelPtr->position.y;
    const double toeY1 = toePtr->matrixWorld.elements[13];
    const double footY1 = footPtr->matrixWorld.elements[13];
    rootPtr->updateWorldMatrix(true, true, true);
    CHECK(std::abs(footPtr->matrixWorld.elements[13] - footY1) < 1e-9);
    CHECK(std::abs(toePtr->matrixWorld.elements[13] - toeY1) < 1e-9);
    CHECK(std::abs(footY1 - 0.25) < 1e-9);

    // Frame 2: zero-correction frame must leave revisions untouched.
    const uint64_t rootRevBefore = rootPtr->revision();
    const uint64_t modelRevBefore = modelPtr->revision();
    const uint64_t footRevBefore = footPtr->revision();
    CHECK(tn_invoke(model, "__tnGroundSnapApply", snapArgs, 6, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER && std::abs(out.number) < 1e-9);
    CHECK(modelPtr->position.y == snapY1);
    CHECK(rootPtr->revision() == rootRevBefore);
    CHECK(modelPtr->revision() == modelRevBefore);
    CHECK(footPtr->revision() == footRevBefore);

    // Frame 3: rotating foot downward drops toe below foot, requiring negative model correction -> upward lift.
    footPtr->quaternion.set(0.0, 0.0, -std::sqrt(0.5), std::sqrt(0.5));
    footPtr->markLocalTransformDirty();
    CHECK(tn_invoke(model, "__tnGroundSnapApply", snapArgs, 6, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER && std::abs(out.number) < 1e-9);
    const double toeY3 = toePtr->matrixWorld.elements[13];
    const double hiddenBefore = hiddenPtr->matrixWorld.elements[13];
    rootPtr->updateWorldMatrix(true, true, true);
    CHECK(std::abs(toePtr->matrixWorld.elements[13] - toeY3) < 1e-9);
    CHECK(std::abs(toeY3 - 0.1) < 1e-9);
    CHECK(hiddenPtr->matrixWorld.elements[13] == hiddenBefore || std::abs(hiddenPtr->matrixWorld.elements[13] + 50.0 + modelPtr->position.y) < 1e-6);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void instanced_lod_store_version_and_lease() {
    using namespace tn::engine;
    auto lod0 = makeBoxGeometry();
    auto lod1 = std::make_shared<BufferGeometry>();
    for (const auto& entry : lod0->attributes) lod1->setAttribute(entry.first, entry.second);
    lod1->setIndexFromArray({0, 1, 2});
    lod0->computeBoundingSphere();

    auto mat = std::make_shared<Material>(MaterialType::Basic);
    auto root = std::make_shared<Group>();
    auto carrier = std::make_shared<InstancedMesh>(lod0, mat, 8);
    root->add(*carrier);
    for (uint32_t i = 0; i < 8; ++i) {
        Matrix4 m;
        m.makeTranslation(double(i) * 0.5, 0.0, 0.0);
        carrier->setMatrixAt(i, m);
        carrier->setColorAt(i, Color(0.5, 0.5, 0.5));
    }
    tn::engine::lod::InstancedLodState state;
    state.levelCount = 2;
    state.distances = {0.0, 40.0};
    state.local = *lod0->boundingSphere;
    state.states.assign(8, 0);
    state.partitionOf.resize(8);
    const std::array<std::shared_ptr<BufferGeometry>, 2> geoms = {lod0, lod1};
    for (uint32_t i = 0; i < 8; ++i) state.partitionOf[i] = i / 4;
    for (uint32_t p = 0; p < 2; ++p) {
        for (std::size_t l = 0; l < 2; ++l) {
            auto child = std::make_shared<InstancedMesh>(geoms[l], mat, 4);
            child->count = 0;
            carrier->add(*child);
            state.children.push_back(child);
        }
    }
    root->updateMatrixWorld(true);
    PerspectiveCamera cam(50.0, 1.0, 0.1, 500.0);
    cam.position.set(0.0, 0.0, 10.0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);

    double tri = 0.0;
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080.0, 1.0, tri));
    CHECK(tri > 0.0);
    std::array<uint32_t, 4> ver0{};
    for (std::size_t c = 0; c < 4; ++c) ver0[c] = state.children[c]->instanceMatrix->version();

    // Steady frame with no store writes -> children keep their matrix version (0 dirty partitions).
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080.0, 1.0, tri));
    for (std::size_t c = 0; c < 4; ++c) CHECK(state.children[c]->instanceMatrix->version() == ver0[c]);

    // setMatrixAt bumps writes -> partition 1 (children[2]) updates, partition 0 (children[0]) stays clean.
    Matrix4 moved;
    moved.makeTranslation(2.25, 0.0, 0.0);
    carrier->setMatrixAt(5, moved);
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080.0, 1.0, tri));
    CHECK(state.children[0]->instanceMatrix->version() == ver0[0]);
    CHECK(state.children[2]->instanceMatrix->version() > ver0[2]);
    const uint32_t ver1Child0 = state.children[0]->instanceMatrix->version();
    const uint32_t ver1Child2 = state.children[2]->instanceMatrix->version();

    // External lease mutating raw bytes without bumping writes/version must still be caught!
    auto store = carrier->instanceMatrix->store;
    store->acquireLease();
    std::byte* raw = store->data();
    // Run one select after acquiring the initial raw pointer (simulates steady leased typed array view).
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080.0, 1.0, tri));
    const float updatedX = 1.75f;
    std::memcpy(raw + (1 * 16 + 12) * sizeof(float), &updatedX, sizeof(float));
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080.0, 1.0, tri));
    CHECK(state.children[0]->instanceMatrix->version() > ver1Child0);
    CHECK(state.children[2]->instanceMatrix->version() == ver1Child2);
    float childX = 0.0f;
    std::memcpy(&childX, std::as_const(*state.children[0]->instanceMatrix->store).data() + (1 * 16 + 12) * sizeof(float),
                sizeof(float));
    CHECK(std::abs(childX - 1.75f) < 1e-6f);

    store->releaseLease();
    const uint32_t ver2Child0 = state.children[0]->instanceMatrix->version();
    CHECK(tn::engine::lod::selectInstancedLods(*carrier, state, cam, 1080.0, 1.0, tri));
    CHECK(state.children[0]->instanceMatrix->version() == ver2Child0);
    CHECK(state.children[2]->instanceMatrix->version() == ver1Child2);
}

// `__tnIntersectObject(s)` answer the same records as intersectObject(s), with number lists for vectors.
void raycaster_flat_intersections_match_standard_without_handles() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t geometry{}, material{}, mesh{}, origin{}, direction{}, caster{};
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    const tn_value_t parts[2] = {ref(geometry), ref(material)};
    CHECK(tn_construct(ctx, "Mesh", parts, 2, &mesh, &d.value) == TN_OK);
    const tn_value_t o[3] = {num(0.2), num(0.1), num(5.0)}, dir[3] = {num(0.0), num(0.0), num(-1.0)};
    CHECK(tn_construct(ctx, "Vector3", o, 3, &origin, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Vector3", dir, 3, &direction, &d.value) == TN_OK);
    const tn_value_t ray[2] = {ref(origin), ref(direction)};
    CHECK(tn_construct(ctx, "Raycaster", ray, 2, &caster, &d.value) == TN_OK);
    const auto field = [](const tn_value_t& record, const char* key) -> const tn_value_t* {
        if (record.kind != TN_VALUE_RECORD) return nullptr;
        for (uint64_t i = 0; i + 1 < 2 * record.count; i += 2)
            if (text(record.values[i]) == key) return &record.values[i + 1];
        return nullptr;
    };
    // One hit, flattened: [distance, faceIndex, face.a, face.b, face.c, point, face.normal, barycoord, uv, normal].
    struct Hit {
        std::vector<double> numbers;
        tn_handle_t object{};
        std::vector<tn_handle_t> vectors;  // the standard result's wrappers, read after the call's buffers
        std::vector<const char*> vectorKinds;
    };
    const char* const kVectorKeys[] = {"point", "normal", "barycoord", "uv", "normal"};  // [1] is face.normal
    const auto collect = [&](const tn_value_t& hits, bool flat) {
        std::vector<Hit> result;
        CHECK(hits.kind == TN_VALUE_ARRAY);
        if (hits.kind != TN_VALUE_ARRAY) return result;
        for (uint64_t i = 0; i < hits.count; ++i) {
            const tn_value_t& h = hits.values[i];
            Hit hit;
            const tn_value_t* face = field(h, "face");
            CHECK(face != nullptr && face->kind == TN_VALUE_RECORD);
            if (face == nullptr || face->kind != TN_VALUE_RECORD) return result;
            for (const char* key : {"distance", "faceIndex"}) hit.numbers.push_back(field(h, key)->number);
            for (const char* key : {"a", "b", "c", "materialIndex"}) hit.numbers.push_back(field(*face, key)->number);
            const tn_value_t* object = field(h, "object");
            CHECK(object != nullptr && object->kind == TN_VALUE_HANDLE);
            if (object != nullptr) hit.object = object->handle;
            for (int k = 0; k < 5; ++k) {
                const tn_value_t* v = field(k == 1 ? *face : h, kVectorKeys[k]);
                CHECK(v != nullptr);
                if (v == nullptr) return result;
                if (flat) {
                    CHECK(v->kind == TN_VALUE_NUMBERS && v->count == (k == 3 ? 2u : 3u));
                    for (uint64_t c = 0; c < v->count; ++c) hit.numbers.push_back(v->numbers[c]);
                } else {
                    CHECK(v->kind == TN_VALUE_HANDLE);
                    hit.vectors.push_back(v->handle);
                    hit.vectorKinds.push_back(k == 3 ? "xy" : "xyz");
                }
            }
            result.push_back(std::move(hit));
        }
        return result;
    };
    const auto resolve = [&](std::vector<Hit>& hits) {  // the standard result's vector wrappers, read one by one
        for (auto& hit : hits)
            for (std::size_t k = 0; k < hit.vectors.size(); ++k)
                for (const char* axis = hit.vectorKinds[k]; *axis != '\0'; ++axis) {
                    tn_value_t v{};
                    CHECK(tn_get(hit.vectors[k], std::string(1, *axis).c_str(), &v, &d.value) == TN_OK);
                    hit.numbers.push_back(v.number);
                }
    };
    const auto same = [&](const std::vector<Hit>& a, const std::vector<Hit>& b) {
        CHECK(a.size() == b.size());
        for (std::size_t i = 0; i < std::min(a.size(), b.size()); ++i) {
            CHECK(a[i].numbers == b[i].numbers);
            CHECK(::same(a[i].object, b[i].object) && ::same(a[i].object, mesh));
        }
    };
    const tn_value_t one[1] = {ref(mesh)};
    tn_value_t result{};
    CHECK(tn_invoke(caster, "intersectObject", one, 1, &result, &d.value) == TN_OK);
    std::vector<Hit> standard = collect(result, false);
    CHECK(standard.size() == 1);
    resolve(standard);
    CHECK(!standard.empty() && std::abs(standard[0].numbers[0] - 4.5) < 1e-12);  // the +z face at z 0.5

    // The flat call adopts no handle: the next construct takes the very next slot after a probe before it.
    tn_handle_t before{}, after{};
    CHECK(tn_construct(ctx, "Vector3", nullptr, 0, &before, &d.value) == TN_OK);
    CHECK(tn_invoke(caster, "__tnIntersectObject", one, 1, &result, &d.value) == TN_OK);
    const std::vector<Hit> flat = collect(result, true);
    CHECK(tn_construct(ctx, "Vector3", nullptr, 0, &after, &d.value) == TN_OK);
    CHECK(after.index == before.index + 1);
    same(flat, standard);

    tn_value_t list{};
    list.kind = TN_VALUE_ARRAY;
    list.count = 1;
    list.values = one;
    CHECK(tn_invoke(caster, "intersectObjects", &list, 1, &result, &d.value) == TN_OK);
    std::vector<Hit> standardMany = collect(result, false);
    resolve(standardMany);
    CHECK(tn_invoke(caster, "__tnIntersectObjects", &list, 1, &result, &d.value) == TN_OK);
    same(collect(result, true), standardMany);
    same(standardMany, standard);
    tn_value_t empty{};
    empty.kind = TN_VALUE_NUMBERS;
    CHECK(tn_invoke(caster, "__tnIntersectObjects", &empty, 1, &result, &d.value) == TN_OK);
    CHECK(result.kind == TN_VALUE_ARRAY && result.count == 0);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void sphere_bounds_build_keeps_gpu_skin_eligible() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_value_t out{};

    tn_handle_t holder{}, model{}, armature{}, meshGroup{}, rootBone{}, childBone{};
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &holder, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &model, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &armature, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &meshGroup, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &rootBone, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Bone", nullptr, 0, &childBone, &d.value) == TN_OK);

    auto addChild = [&](tn_handle_t p, tn_handle_t c) {
        const tn_value_t arg = ref(c);
        CHECK(tn_invoke(p, "add", &arg, 1, &out, &d.value) == TN_OK);
    };
    addChild(holder, model);
    addChild(model, armature);
    addChild(armature, meshGroup);
    addChild(armature, rootBone);
    addChild(rootBone, childBone);

    auto holderObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(holder)->ptr);
    auto modelObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(model)->ptr);
    auto armatureObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(armature)->ptr);
    auto meshGroupObj = std::static_pointer_cast<Object3D>(tn::abi::objectOf(meshGroup)->ptr);
    auto rootBonePtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(rootBone)->ptr);
    auto childBonePtr = std::static_pointer_cast<Bone>(tn::abi::objectOf(childBone)->ptr);
    for (Object3D* obj : {holderObj.get(), modelObj.get(), armatureObj.get(), meshGroupObj.get(),
                          static_cast<Object3D*>(rootBonePtr.get()), static_cast<Object3D*>(childBonePtr.get())}) {
        obj->enableTrackedTransform();
    }
    holderObj->position.y = 0.7;
    childBonePtr->position.y = 0.5;

    auto makeSkinnedGeom = [](double yMin, double yMax, int boneIdx) {
        auto geom = std::make_shared<BufferGeometry>();
        const std::vector<double> pos{0.0, yMin, 0.0, 0.0, yMax, 0.0, 0.2, yMin, 0.0};
        const std::vector<double> idx{double(boneIdx), 0, 0, 0, double(boneIdx), 0, 0, 0, double(boneIdx), 0, 0, 0};
        const std::vector<double> wts{1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0};
        geom->setAttribute("position", BufferAttribute::fromFloats(pos, 3));
        geom->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, idx, 4));
        geom->setAttribute("skinWeight", BufferAttribute::fromFloats(wts, 4));
        return geom;
    };
    auto mat = std::make_shared<Material>(MaterialType::Standard);
    auto sm0 = std::make_shared<SkinnedMesh>(makeSkinnedGeom(0.1, 0.8, 0), mat);
    auto sm1 = std::make_shared<SkinnedMesh>(makeSkinnedGeom(0.9, 1.7, 1), mat);
    sm0->attached = true;
    sm1->attached = true;
    sm0->enableTrackedTransform();
    sm1->enableTrackedTransform();
    meshGroupObj->add(*sm0);
    meshGroupObj->add(*sm1);

    holderObj->updateMatrixWorld(true);
    auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{rootBonePtr, childBonePtr});
    sm0->bind(skeleton);
    sm1->bind(skeleton);

    tn_value_t nullArg{};
    nullArg.kind = TN_VALUE_NULL;
    CHECK(tn_invoke(model, "__tnSphereBoundsBuild", &nullArg, 1, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER && std::isfinite(out.number));
    CHECK(!sm0->gpuBindExposed && !sm1->gpuBindExposed);
    CHECK(rootBonePtr->ownTransformTracking()[2] == 0 && childBonePtr->ownTransformTracking()[2] == 0);
    const double biasY = out.number;

    const tn_value_t snapArgs[] = {ref(holder), num(0.0), num(1.0 / 30.0), num(-1.0), num(1), num(biasY)};
    CHECK(tn_invoke(model, "__tnGroundSnapApply", snapArgs, 6, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBER && std::abs(out.number) < 1e-9);
    CHECK(!sm0->gpuBindExposed && !sm1->gpuBindExposed);
    CHECK(rootBonePtr->ownTransformTracking()[2] == 0 && childBonePtr->ownTransformTracking()[2] == 0);

    childBonePtr->position.set(1.25, 0.5, -0.75);
    childBonePtr->quaternion.set(0.0, 0.0, 0.0, 1.0);
    childBonePtr->scale.set(1.5, 2.0, 0.5);
    CHECK(tn_invoke(childBone, "__tnLocalTrs", nullptr, 0, &out, &d.value) == TN_OK);
    CHECK(out.kind == TN_VALUE_NUMBERS && out.count == 10);
    CHECK(out.numbers[0] == 1.25 && out.numbers[1] == 0.5 && out.numbers[2] == -0.75);
    CHECK(out.numbers[3] == 0.0 && out.numbers[4] == 0.0 && out.numbers[5] == 0.0 && out.numbers[6] == 1.0);
    CHECK(out.numbers[7] == 1.5 && out.numbers[8] == 2.0 && out.numbers[9] == 0.5);
    CHECK(childBonePtr->ownTransformTracking()[2] == 0);

    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// A crowd grounded in one call answers and leaves exactly what one call per character does, bit for bit, and its poses
// are measured on the job pool. A rider and its mount depend on each other, so they keep the caller's order.
void ground_snap_apply_all() {
    using tn::engine::Object3D;
    constexpr int kRigs = 40;
    Diag d;
    tn_context_t* ctx = nullptr;
    const tn_version_info_t own = tn_engine_version();
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    struct Rig { tn_handle_t group{}, model{}, bones[2]{}; };
    const auto make = [&](const char* type, tn_handle_t parent) {
        tn_handle_t h{};
        CHECK(tn_construct(ctx, type, nullptr, 0, &h, &d.value) == TN_OK);
        if (tn::abi::objectOf(parent)) {
            const tn_value_t child = ref(h);
            tn_value_t out{};
            CHECK(tn_invoke(parent, "add", &child, 1, &out, &d.value) == TN_OK);
        }
        return h;
    };
    const auto object = [](tn_handle_t h) { return static_cast<Object3D*>(tn::abi::objectOf(h)->ptr.get()); };
    // Rig 1 rides rig 0 when `rider` is set.
    const auto crowd = [&](bool rider) {
        const tn_handle_t world = make("Group", {});
        object(world)->position.set(0.5, 1.25, -2.0);
        object(world)->rotation.set(0.1, 0.0, 0.2);
        object(world)->scale.set(1.0, 1.2, 0.9);
        std::vector<Rig> rigs(kRigs);
        for (int i = 0; i < kRigs; ++i) {
            Rig& rig = rigs[i];
            rig.group = make("Group", rider && i == 1 ? rigs[0].bones[1] : world);
            rig.model = make("Group", rig.group);
            rig.bones[0] = make("Bone", rig.model);
            rig.bones[1] = make("Bone", rig.bones[0]);
            const tn_value_t bones[] = {ref(rig.bones[0]), ref(rig.bones[1])};
            const double radii[] = {0.1 + i * 0.003, 0.2};
            tn_value_t args[2]{}, out{};
            args[0].kind = TN_VALUE_ARRAY; args[0].count = 2; args[0].values = bones;
            args[1].kind = TN_VALUE_NUMBERS; args[1].count = 2; args[1].numbers = radii;
            CHECK(tn_invoke(rig.model, "__tnSphereBoundsAttach", args, 2, &out, &d.value) == TN_OK);
        }
        return rigs;
    };
    for (const bool rider : {false, true}) {
        const std::vector<Rig> one = crowd(rider), all = crowd(rider);
        for (int frame = 0; frame < 4; ++frame) {
            for (const auto* rigs : {&one, &all})
                for (int i = 0; i < kRigs; ++i) {
                    if (frame == 2 && i % 3 == 0) continue;  // a held pose answers from its cache
                    object((*rigs)[i].group)->position.x = i * 0.7 + frame * 0.31;
                    object((*rigs)[i].bones[0])->position.set(0.1 * i, 0.4 + 0.05 * frame, 0.03 * i);
                    object((*rigs)[i].bones[0])->rotation.set(0.07 * i, 0.11 * frame, 0.05);
                    object((*rigs)[i].bones[1])->position.set(0.0, -0.3 - 0.01 * i, 0.2);
                }
            const auto input = [&](int i) {
                return std::array<double, 5>{0.25 * (i % 5), 1.0 / 60.0, i % 4 == 0 ? 0.5 : -1.0, i % 7 == 0 ? 0.0 : 1.0, -0.01 * i};
            };
            std::vector<double> expected, values;
            std::vector<tn_value_t> models, groups;
            for (int i = 0; i < kRigs; ++i) {
                const auto v = input(i);
                const tn_value_t args[] = {ref(one[i].group), num(v[0]), num(v[1]), num(v[2]), num(v[3]), num(v[4])};
                tn_value_t out{};
                CHECK(tn_invoke(one[i].model, "__tnGroundSnapApply", args, 6, &out, &d.value) == TN_OK);
                expected.push_back(out.number);
                values.insert(values.end(), v.begin(), v.end());
                models.push_back(ref(all[i].model));
                groups.push_back(ref(all[i].group));
            }
            tn_value_t args[3]{}, out{};
            args[0].kind = args[1].kind = TN_VALUE_ARRAY;
            args[0].count = args[1].count = kRigs;
            args[0].values = models.data(); args[1].values = groups.data();
            args[2].kind = TN_VALUE_NUMBERS; args[2].count = values.size(); args[2].numbers = values.data();
            const uint64_t crossings = tn::abi::crossings(), items = tn::engine::JobPool::items();
            CHECK(tn_invoke(all[0].model, "__tnGroundSnapApplyAll", args, 3, &out, &d.value) == TN_OK);
            CHECK(tn::abi::crossings() - crossings == 1);
            // A web build without `-pthread` has no workers, so its pool shares nothing.
            CHECK(tn::engine::JobPool::items() - items == (rider || !tn::engine::JobPool::shared().workers() ? 0u : 5u));
            CHECK(out.kind == TN_VALUE_NUMBERS && out.count == kRigs);
            CHECK(std::memcmp(out.numbers, expected.data(), kRigs * sizeof(double)) == 0);
            for (int i = 0; i < kRigs; ++i) {
                CHECK(std::memcmp(&object(one[i].group)->position, &object(all[i].group)->position, 3 * sizeof(double)) == 0);
                for (const auto [a, b] : {std::pair{one[i].group, all[i].group}, std::pair{one[i].bones[1], all[i].bones[1]}}) {
                    object(a)->updateWorldMatrix(true, false, false);
                    object(b)->updateWorldMatrix(true, false, false);
                    CHECK(object(a)->matrixWorld.elements == object(b)->matrixWorld.elements);
                }
            }
            args[1].count = kRigs - 1;
            CHECK(tn_invoke(all[0].model, "__tnGroundSnapApplyAll", args, 3, &out, &d.value) != TN_OK);
        }
    }
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

void post_copy_unwrap_and_smaa_direct_input() {
    namespace g = tn::engine::shader::graph;
    using tn::abi::TslArg;
    uint64_t serial = 0;
    const auto depth = g::texture("depth", g::uv());
    const auto normal = g::texture("normal", g::uv());
    const auto ao = tn::abi::tslCall("ao", nullptr, {TslArg::of(depth), TslArg::of(normal), TslArg::other()}, serial);
    CHECK(ao && ao->kind == g::Kind::PostEffect);
    const auto converted = tn::abi::tslCall("convertToTexture", nullptr, {TslArg::of(ao)}, serial);
    CHECK(converted && converted->kind == g::Kind::Texture && converted->name == ao->name);
    const auto aoPasses = g::postPasses(converted);
    CHECK(aoPasses.size() == 1 && aoPasses[0].output == ao->name);

    const auto scene = g::texture("scene", g::uv());
    const auto graded = tn::abi::tslCall("rtt", nullptr,
        {TslArg::of(scene), TslArg::of(0.0), TslArg::of(0.0), TslArg::of(1006.0), TslArg::of(1006.0)}, serial);
    CHECK(graded && graded->kind == g::Kind::RenderTexture);
    const auto smaaDirect = tn::abi::tslCall("smaa", nullptr, {TslArg::of(graded)}, serial);
    const auto directPasses = g::postPasses(smaaDirect);
    // upstream rtt + edges + weights + blend (omits redundant _input pass)
    CHECK(directPasses.size() == 4);
    CHECK(std::none_of(directPasses.begin(), directPasses.end(), [&](const g::PostPass& p) {
        return p.output == smaaDirect->name + "_input";
    }));
    const auto edges = std::find_if(directPasses.begin(), directPasses.end(), [&](const g::PostPass& p) {
        return p.output == smaaDirect->name + "_edges";
    });
    const auto weights = std::find_if(directPasses.begin(), directPasses.end(), [&](const g::PostPass& p) {
        return p.output == smaaDirect->name + "_weights";
    });
    const auto blend = std::find_if(directPasses.begin(), directPasses.end(), [&](const g::PostPass& p) {
        return p.output == smaaDirect->name;
    });
    CHECK(edges != directPasses.end() && edges->reads.at("input") == graded->name);
    CHECK(edges->targetFormat == g::PostTargetFormat::RG8Unorm);
    CHECK(weights != directPasses.end() && weights->targetFormat == g::PostTargetFormat::RGBA8Unorm);
    CHECK(blend != directPasses.end() && blend->reads.at("input") == graded->name);
    CHECK(blend->targetFormat == g::PostTargetFormat::Auto);

    const auto customToneMapping = g::varying("color", tn::engine::shader::Type::vec(4));
    const auto customPasses = g::postPasses(smaaDirect, std::nullopt, false, customToneMapping);
    CHECK(customPasses.size() == 4);
    CHECK(std::none_of(customPasses.begin(), customPasses.end(), [&](const g::PostPass& p) {
        return p.output == smaaDirect->name + "_input";
    }));

    const auto tinted = g::mul(scene, g::vec3({g::float_(0.5), g::float_(0.5), g::float_(0.5)}));
    const auto smaaExpr = tn::abi::tslCall("smaa", nullptr, {TslArg::of(tinted)}, serial);
    const auto exprPasses = g::postPasses(smaaExpr);
    // expression input still emits _input pass + edges + weights + blend
    CHECK(exprPasses.size() == 4);
    CHECK(std::any_of(exprPasses.begin(), exprPasses.end(), [&](const g::PostPass& p) {
        return p.output == smaaExpr->name + "_input";
    }));
}

void scriptw() {
    Diag d;
    const auto version = tn_engine_version();
    tn_context_t* ctx = nullptr;
    CHECK(tn_context_create(&ctx, &version, &d.value) == TN_OK);
    tn_handle_t node{};
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &node, &d.value) == TN_OK);
    tn_value_t value{}, two = num(2);
    CHECK(tn_set_numbered(0, node, "position.x", &two, &d.value) == TN_OK);
    CHECK(tn_set_numbered(0, node, "position.y", &two, &d.value) == TN_OK);
    CHECK(tn_get_numbered(0, node, "position.x", &value, &d.value) == TN_OK && value.number == 2);
    CHECK(tn_get_numbered(0, node, "position.z", &value, &d.value) == TN_OK && value.number == 0);
    CHECK(tn_get_numbered(0, node, "missing", &value, &d.value) == TN_ERROR_UNSUPPORTED);
    auto message = d.message();
    CHECK(tn_get(node, "missing", &value, &d.value) == TN_ERROR_UNSUPPORTED && message == d.message());
    uint64_t bytes = 99;
    CHECK(!tn_column(0, &bytes) && bytes == 0);
    CHECK(!tn_memory(node, 99, &bytes) && bytes == 0);
    auto view = [&](uint32_t field, uint64_t size) {
        auto* data = tn_memory(node, field, &bytes);
        CHECK(data && bytes == size && tn_memory(node, field, &bytes) == data);
        return static_cast<double*>(const_cast<void*>(data));
    };
    auto* position = view(TN_MEMORY_POSITION, 24);
    auto* rotation = view(TN_MEMORY_ROTATION, 28);
    auto* quaternion = view(TN_MEMORY_QUATERNION, 32);
    CHECK(tn_memory_claims(ctx) == 3);
    position[2] = 7;
    rotation[1] = 1;
    int32_t order = 1;
    std::memcpy(rotation + 3, &order, 4);
    tn_memory_changed(node, TN_MEMORY_ROTATION);
    CHECK(std::abs(quaternion[1] - std::sin(0.5)) < 1e-12);
    CHECK(tn_invoke_numbered(0, node, "updateMatrixWorld", nullptr, 0, &value, &d.value) == TN_OK);
    CHECK(tn_get(node, "matrixWorld.elements", &value, &d.value) == TN_OK);
    CHECK(value.numbers[14] == 7 && std::abs(value.numbers[0] - std::cos(1.0)) < 1e-12);
    quaternion[1] = 0;
    quaternion[3] = 1;
    tn_memory_changed(node, TN_MEMORY_QUATERNION);
    std::memcpy(&order, rotation + 3, 4);
    CHECK(rotation[1] == 0 && order == 1);
    CHECK(tn_invoke_numbered(0, node, "missing", nullptr, 0, &value, &d.value) == TN_ERROR_UNSUPPORTED);
    auto stale = node;
    CHECK(tn_object_release(node, &d.value) == TN_OK && tn_memory_claims(ctx) == 0);
    CHECK(tn_construct(ctx, "Group", nullptr, 0, &node, &d.value) == TN_OK && node.index == stale.index);
    CHECK(!tn_memory(stale, 0, &bytes) && bytes == 0);
    CHECK(tn_get_numbered(0, stale, "position.z", &value, &d.value) == TN_ERROR_INVALID_HANDLE);
    CHECK(tn_get_numbered(0, node, "position.z", &value, &d.value) == TN_OK && value.number == 0);
    view(TN_MEMORY_POSITION, 24);
    tn::abi::dropHandle(node);
    CHECK(tn_memory_claims(ctx) == 0);
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &node, &d.value) == TN_OK);
    view(TN_MEMORY_POSITION, 24);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
    CHECK(tn_context_create(&ctx, &version, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "Object3D", nullptr, 0, &node, &d.value) == TN_OK);
    CHECK(!tn_memory(stale, 0, &bytes));
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// Dotted paths: a material's clearcoat normal scale, a light shadow's matrix elements, and a 3D curve's control points.
void dotted_bindings_roundtrip() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);

    tn_handle_t material{};
    CHECK(tn_construct(ctx, "MeshPhysicalMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    tn_value_t result{};
    CHECK(tn_get(material, "clearcoatNormalScale.x", &result, &d.value) == TN_OK && result.number == 1);
    CHECK(tn_get(material, "clearcoatNormalScale.y", &result, &d.value) == TN_OK && result.number == 1);
    const tn_value_t x = num(0.25);
    const tn_value_t y = num(0.75);
    CHECK(tn_set(material, "clearcoatNormalScale.x", &x, &d.value) == TN_OK);
    CHECK(tn_set(material, "clearcoatNormalScale.y", &y, &d.value) == TN_OK);
    CHECK(tn_get(material, "clearcoatNormalScale.x", &result, &d.value) == TN_OK && result.number == 0.25);
    CHECK(tn_get(material, "clearcoatNormalScale.y", &result, &d.value) == TN_OK && result.number == 0.75);

    tn_handle_t directional{};
    CHECK(tn_construct(ctx, "DirectionalLight", nullptr, 0, &directional, &d.value) == TN_OK);
    CHECK(tn_get(directional, "shadow", &result, &d.value) == TN_OK && result.kind == TN_VALUE_HANDLE);
    const tn_handle_t shadow = result.handle;
    CHECK(numbersOf(shadow, "matrix.elements", d).size() == 16);
    double written[16];
    for (int i = 0; i < 16; ++i) written[i] = i + 1;
    const tn_value_t sixteen = numberList(written, 16);
    CHECK(tn_set(shadow, "matrix.elements", &sixteen, &d.value) == TN_OK);
    CHECK(numbersOf(shadow, "matrix.elements", d) == std::vector<double>(written, written + 16));
    const double fifteen[15] = {};
    const tn_value_t shortList = numberList(fifteen, 15);
    CHECK(tn_set(shadow, "matrix.elements", &shortList, &d.value) == TN_ERROR_UNSUPPORTED);

    tn_handle_t quadratic{};
    CHECK(tn_construct(ctx, "QuadraticBezierCurve3", nullptr, 0, &quadratic, &d.value) == TN_OK);
    CHECK(tn_get(quadratic, "v0.x", &result, &d.value) == TN_OK && result.number == 0);
    CHECK(tn_get(quadratic, "v2.z", &result, &d.value) == TN_OK && result.number == 0);
    const tn_value_t first = num(1.5);
    const tn_value_t second = num(-2.5);
    CHECK(tn_set(quadratic, "v0.x", &first, &d.value) == TN_OK);
    CHECK(tn_set(quadratic, "v2.z", &second, &d.value) == TN_OK);
    CHECK(tn_get(quadratic, "v0.x", &result, &d.value) == TN_OK && result.number == 1.5);
    CHECK(tn_get(quadratic, "v2.z", &result, &d.value) == TN_OK && result.number == -2.5);

    tn_handle_t cubic{};
    CHECK(tn_construct(ctx, "CubicBezierCurve3", nullptr, 0, &cubic, &d.value) == TN_OK);
    CHECK(tn_get(cubic, "v0.x", &result, &d.value) == TN_OK && result.number == 0);
    CHECK(tn_get(cubic, "v3.z", &result, &d.value) == TN_OK && result.number == 0);
    const tn_value_t third = num(3.5);
    const tn_value_t fourth = num(-4.5);
    CHECK(tn_set(cubic, "v0.x", &third, &d.value) == TN_OK);
    CHECK(tn_set(cubic, "v3.z", &fourth, &d.value) == TN_OK);
    CHECK(tn_get(cubic, "v0.x", &result, &d.value) == TN_OK && result.number == 3.5);
    CHECK(tn_get(cubic, "v3.z", &result, &d.value) == TN_OK && result.number == -4.5);

    tn_handle_t line{};
    CHECK(tn_construct(ctx, "LineCurve3", nullptr, 0, &line, &d.value) == TN_OK);
    CHECK(tn_get(line, "v1.y", &result, &d.value) == TN_OK && result.number == 0);
    CHECK(tn_get(line, "v2.z", &result, &d.value) == TN_OK && result.number == 0);
    const tn_value_t fifth = num(5.5);
    const tn_value_t sixth = num(-6.5);
    CHECK(tn_set(line, "v1.y", &fifth, &d.value) == TN_OK);
    CHECK(tn_set(line, "v2.z", &sixth, &d.value) == TN_OK);
    CHECK(tn_get(line, "v1.y", &result, &d.value) == TN_OK && result.number == 5.5);
    CHECK(tn_get(line, "v2.z", &result, &d.value) == TN_OK && result.number == -6.5);

    CHECK(tn_object_release(material, &d.value) == TN_OK);
    CHECK(tn_object_release(directional, &d.value) == TN_OK);
    CHECK(tn_object_release(quadratic, &d.value) == TN_OK);
    CHECK(tn_object_release(cubic, &d.value) == TN_OK);
    CHECK(tn_object_release(line, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-1047: the reflection sky kernel. The values are `reflectionSkyValues` of packages/core/src/reflection-sky.ts
// for sun (0.6, 0.3, -0.74), sun 0xffc6a0, low 0xbdaea9, high 0xadaeb8, ground 0x4a4038; the texels are what the
// JavaScript copy of the loop paints from them.
void reflection_sky() {
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    std::vector<double> values{0.6, 0.3, -0.74, 1, 0.5647115056965487, 0.3515325994898463, 1, 0.508881320845802,
        0.4232676699760063, 0.3967552307153359, 0.4178850708380236, 0.4232676699760063, 0.4793201830913402,
        0.06847816983662762, 0.051269458367115384, 0.03954623527052923, 0, 9, 11, 23, 27, 0.4, 1.6, 0.28, 1.75, 0.5, 0.62,
        0.2, 1.4, 0.8, 11, 1.1, 9, 31, 40, 0.35, 0.95, 0.75, 8, 0.4, 1.6, 5, 60, 2.2, 60, 90, 0.02, 0.9, 14, 3, 90, 6, 420};
    const tn_value_t args[] = {{}, num(256), num(128), num(1023), num(1016)};  // no data, RGBAFormat, HalfFloatType
    tn_value_t noData[5];
    std::copy(std::begin(args), std::end(args), noData);
    noData[0].kind = TN_VALUE_NULL;
    tn_handle_t texture{};
    CHECK(tn_construct(ctx, "DataTexture", noData, 5, &texture, &d.value) == TN_OK);
    const auto list = [](const std::vector<double>& v) {
        tn_value_t out{};
        out.kind = TN_VALUE_NUMBERS;
        out.count = v.size();
        out.numbers = v.data();
        return out;
    };
    tn_value_t arg = list(values), result{};
    CHECK(tn_invoke(texture, "__tnFillReflectionSky", &arg, 1, &result, &d.value) == TN_OK);
    CHECK(tn_get(texture, "image.data", &result, &d.value) == TN_OK && result.count == 256u * 128u * 8u);
    std::vector<uint8_t> bytesOut(result.count);
    for (std::size_t i = 0; i < bytesOut.size(); ++i) bytesOut[i] = static_cast<uint8_t>(result.numbers[i]);
    const auto texel = [&](int i, int j, int k) {
        uint16_t half = 0;
        std::memcpy(&half, bytesOut.data() + (std::size_t(j) * 256 + i) * 8 + k * 2, 2);
        return int(half);
    };
    const auto linear = [&](int i, int j) {  // green; every texel here is a normal half
        const int half = texel(i, j, 1);
        return std::ldexp(1.0 + (half & 1023) / 1024.0, (half >> 10) - 15);
    };
    const int gold[][5] = {{0, 0, 9950, 9508, 9198}, {255, 40, 10530, 10173, 9742}, {37, 63, 13741, 13492, 13410},
        {37, 64, 15238, 14914, 14814}, {200, 70, 14861, 14652, 14623}, {91, 75, 18619, 17779, 17158},
        {91, 60, 16377, 15544, 14919}, {128, 127, 12807, 12826, 13033}};
    for (const auto& g : gold)
        for (int k = 0; k < 3; ++k) CHECK(std::abs(texel(g[0], g[1], k) - g[2 + k]) <= 1);
    double ground = 0, horizon = 0, best = 0, seam = 0, inside = 0;
    int bestI = 0, bestJ = 0;
    for (int i = 0; i < 256; ++i) {
        ground += linear(i, 30);
        horizon += linear(i, 65);
        for (int j = 0; j < 128; ++j)
            if (linear(i, j) > best) best = linear(i, j), bestI = i, bestJ = j;
    }
    CHECK(ground < horizon * .5);
    constexpr double pi = 3.141592653589793;
    const double turn = ((bestI + .5) / 256 - .5) * 2 * pi, up = ((bestJ + .5) / 128 - .5) * pi;
    const double toSun = (std::cos(turn) * std::cos(up) * .6 + std::sin(up) * .3 - std::sin(turn) * std::cos(up) * .74) /
                         std::sqrt(.6 * .6 + .3 * .3 + .74 * .74);
    CHECK(toSun > std::cos(2 * pi / 180));
    // The picture closes: the step across u = 0/1 is no larger than the steps beside it.
    for (int j = 0; j < 128; ++j) {
        seam += std::abs(linear(255, j) - linear(0, j));
        inside += std::abs(linear(1, j) - linear(0, j)) + std::abs(linear(255, j) - linear(254, j));
    }
    CHECK(seam < inside);
    // Refused: a short list, a value that is not finite, no sun direction, and a texture that is not half float.
    const std::vector<double> shortList(values.begin(), values.end() - 1);
    arg = list(shortList);
    CHECK(tn_invoke(texture, "__tnFillReflectionSky", &arg, 1, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    std::vector<double> bad = values;
    bad[6] = std::numeric_limits<double>::quiet_NaN();
    arg = list(bad);
    CHECK(tn_invoke(texture, "__tnFillReflectionSky", &arg, 1, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    bad = values;
    bad[0] = bad[1] = bad[2] = 0;
    arg = list(bad);
    CHECK(tn_invoke(texture, "__tnFillReflectionSky", &arg, 1, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    noData[4] = num(1009);  // UnsignedByteType
    tn_handle_t bytesTexture{};
    CHECK(tn_construct(ctx, "DataTexture", noData, 5, &bytesTexture, &d.value) == TN_OK);
    arg = list(values);
    CHECK(tn_invoke(bytesTexture, "__tnFillReflectionSky", &arg, 1, &result, &d.value) == TN_ERROR_UNSUPPORTED);
    CHECK(tn_object_release(texture, &d.value) == TN_OK);
    CHECK(tn_object_release(bytesTexture, &d.value) == TN_OK);
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

// PRD-1048 Phase 3: SpriteBatch3D's fill in one call. Three sprites sort far to near, turn the
// camera axes by their rotation, map their atlas cells from the bottom row and turn the light.
void fill_sprites() {
    using namespace tn::engine;
    const tn_version_info_t own = tn_engine_version();
    tn_context_t* ctx = nullptr;
    Diag d;
    CHECK(tn_context_create(&ctx, &own, &d.value) == TN_OK);
    tn_handle_t geometry{}, material{}, mesh{};
    CHECK(tn_construct(ctx, "BoxGeometry", nullptr, 0, &geometry, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "MeshBasicMaterial", nullptr, 0, &material, &d.value) == TN_OK);
    const tn_value_t meshArgs[] = {ref(geometry), ref(material), num(8)};
    CHECK(tn_construct(ctx, "InstancedMesh", meshArgs, 3, &mesh, &d.value) == TN_OK);
    tn_value_t out{};
    CHECK(tn_get(mesh, "instanceMatrix", &out, &d.value) == TN_OK && out.kind == TN_VALUE_HANDLE);
    const tn_handle_t matrices = out.handle;
    std::vector<float> zeroCells(8 * 4, 0.0f), zeroLights(8 * 3, 0.0f);
    tn_handle_t cell{}, light{};
    const tn_value_t cellArgs[] = {bytes("Float32Array", zeroCells.data(), zeroCells.size()), num(4)};
    const tn_value_t lightArgs[] = {bytes("Float32Array", zeroLights.data(), zeroLights.size()), num(3)};
    CHECK(tn_construct(ctx, "InstancedBufferAttribute", cellArgs, 2, &cell, &d.value) == TN_OK);
    CHECK(tn_construct(ctx, "InstancedBufferAttribute", lightArgs, 2, &light, &d.value) == TN_OK);
    const auto attrNumber = [&](tn_handle_t handle, const char* name) {
        tn_value_t value{};
        CHECK(tn_get(handle, name, &value, &d.value) == TN_OK && value.kind == TN_VALUE_NUMBER);
        return value.number;
    };
    const double matrixVersion = attrNumber(matrices, "version");
    const double cellVersion = attrNumber(cell, "version");
    const double lightVersion = attrNumber(light, "version");
    const float records[27] = {
        1, 2, 0, 2, 3, 5.2f, 0.25f, 0.75f, 1.5707963267948966f,   // far: turned right
        0, -2, 2, 1, 6, 11.9f, 0.9f, 1, -1.5707963267948966f,   // middle: turned left
        -3, 1, 4, 4, 5, 2, 0.5f, 0.5f, 0,                       // near: axis aligned
    };
    const double camera[12] = {1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 10};
    const double way[2] = {0.3, 0.7};
    const tn_value_t fill[] = {bytes("Float32Array", records, 27), num(3), num(4), num(3), boolean(true),
                               bytes("Float64Array", camera, 12), bytes("Float64Array", way, 2), ref(cell), ref(light)};
    CHECK(tn_invoke(mesh, "__tnFillSprites", fill, 9, &out, &d.value) == TN_OK && out.kind == TN_VALUE_UNDEFINED);
    CHECK(attrNumber(mesh, "count") == 3);
    tn_value_t visible{};
    CHECK(tn_get(mesh, "visible", &visible, &d.value) == TN_OK && visible.kind == TN_VALUE_BOOL && visible.boolean);
    CHECK(attrNumber(matrices, "version") == matrixVersion + 1);
    CHECK(attrNumber(cell, "version") == cellVersion + 1);
    CHECK(attrNumber(light, "version") == lightVersion + 1);
    const auto ranges = [&](tn_handle_t handle, const char* want) {
        tn_value_t value{};
        CHECK(tn_get(handle, "updateRanges", &value, &d.value) == TN_OK);
        CHECK(text(value) == want);
    };
    ranges(matrices, R"([{"count":48,"start":0}])");
    ranges(cell, R"([{"count":12,"start":0}])");
    ranges(light, R"([{"count":9,"start":0}])");
    const auto matricesOut = numbersOf(matrices, "array", d);
    const auto cellsOut = numbersOf(cell, "array", d);
    const auto lightsOut = numbersOf(light, "array", d);
    CHECK(matricesOut.size() == 8 * 16 && cellsOut.size() == 8 * 4 && lightsOut.size() == 8 * 3);
    const double expectedMatrices[48] = {
        0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 1, 0, 1, 2, 0, 1,
        0, -1, 0, 0, 6, 0, 0, 0, 0, 0, 1, 0, 0, -2, 2, 1,
        4, 0, 0, 0, 0, 5, 0, 0, 0, 0, 1, 0, -3, 1, 4, 1,
    };
    const double expectedCells[12] = {1, 1, 0.25, 0.75, 3, 0, 0.9, 1, 2, 2, 0.5, 0.5};
    const double expectedLights[9] = {0.7, -0.3, 2, -0.7, 0.3, 1, 0.3, 0.7, 4};
    for (std::size_t i = 0; i < 48; ++i) CHECK(std::abs(matricesOut[i] - expectedMatrices[i]) < 1e-5);
    for (std::size_t i = 0; i < 12; ++i) CHECK(std::abs(cellsOut[i] - expectedCells[i]) < 1e-5);
    for (std::size_t i = 0; i < 9; ++i) CHECK(std::abs(lightsOut[i] - expectedLights[i]) < 1e-5);
    const tn_value_t tooMany[] = {bytes("Float32Array", records, 27), num(9), num(4), num(3), boolean(true),
                                  bytes("Float64Array", camera, 12), bytes("Float64Array", way, 2), ref(cell), ref(light)};
    CHECK(tn_invoke(mesh, "__tnFillSprites", tooMany, 9, &out, &d.value) == TN_ERROR_UNSUPPORTED);
    // One depth step can hold more sprites than 16 bits count.
    constexpr std::size_t many = 70'000;
    std::vector<float> manyRecords(many * 9, 1.0f), manyMatrices(many * 16), manyCells(many * 4);
    for (std::size_t i = 0; i < many; ++i) {
        manyRecords[i * 9] = float(i);
        manyRecords[i * 9 + 2] = 0;
    }
    SpriteBatchScratch scratch;
    CHECK(fillSprites(manyRecords, many, 4, 3, true, camera, {}, manyMatrices, manyCells, {}, scratch) == many);
    CHECK(manyMatrices[12] == 0 && manyMatrices[(many - 1) * 16 + 12] == float(many - 1));
    CHECK(tn_context_destroy(ctx, &d.value) == TN_OK);
}

TN_TEST_MAIN({"handle_records", handleRecords}, {"named_read_allocates_nothing", named_read_allocates_nothing}, {"scriptw", scriptw}, {"tsl_texture_level_argument", tsl_texture_level_argument}, {"denoise_over_a_red_field_keeps_one_lane", denoise_over_a_red_field_keeps_one_lane}, {"post_copy_unwrap_and_smaa_direct_input", post_copy_unwrap_and_smaa_direct_input}, {"sphere_bounds_build_keeps_gpu_skin_eligible", sphere_bounds_build_keeps_gpu_skin_eligible}, {"binding_fn", binding_fn}, {"tsl_ssr_parameters", tsl_ssr_parameters}, {"tsl_texture_store", tsl_texture_store}, {"tsl_mat4_element", tsl_mat4_element}, {"body_result_lowers_once", body_result_lowers_once}, {"body_result_in_a_branch", body_result_in_a_branch}, {"join_converts_integer_parts", join_converts_integer_parts}, {"join_truncates_overflow", join_truncates_overflow}, {"struct_function_return", struct_function_return}, {"authored_output", authored_output}, {"fragment_node_vec3_is_opaque", fragment_node_vec3_is_opaque}, {"rtt_quad_depth_has_a_vertex_output", rtt_quad_depth_has_a_vertex_output}, {"post_output_depth_has_a_vertex_output", post_output_depth_has_a_vertex_output}, {"skinned_bounds_before_the_first_frame", skinned_bounds_before_the_first_frame}, {"tsl_mat2_scalar_order", tsl_mat2_scalar_order}, {"tsl_bump_map", tsl_bump_map}, {"tsl_normal_map", tsl_normal_map}, {"tsl_flat_varying", tsl_flat_varying}, {"vertex_position_world", vertex_position_world}, {"starter_post_bindings", starter_post_bindings}, {"gpu_bind_escape", gpu_bind_escape}, {"version", version}, {"handles", handles}, {"generic", generic}, {"argument_position", argument_position}, {"scene", scene}, {"frustum_intersects_object", frustum_intersects_object}, {"frustum_intersects_boxes", frustum_intersects_boxes}, {"material_witness", material_witness}, {"rig_lane_follows_morph_set", rig_lane_follows_morph_set}, {"world_records", world_records}, {"world_stale_entries", world_stale_entries}, {"tsl_storage_texture_read", tsl_storage_texture_read}, {"tsl_storage_texture_3d", tsl_storage_texture_3d}, {"tsl_cube_texture", tsl_cube_texture}, {"tsl_mixed_operands", tsl_mixed_operands}, {"compressed_texture_levels", compressed_texture_levels},
             {"unsupported_member", unsupported_member}, {"material", material}, {"light", light}, {"ies_spot_light", ies_spot_light}, {"projector_light", projector_light}, {"spot_target_in_scene", spot_target_in_scene}, {"hierarchy_revision", hierarchy_revision}, {"matrix_evaluations", matrix_evaluations}, {"source_guard", source_guard}, {"shadow_camera_in_scene", shadow_camera_in_scene}, {"lifetime", lifetime},
             {"callbacks", callbacks}, {"color_set", color_set}, {"children", children}, {"tsl_call", tsl_call}, {"tsl_uniform_value", tsl_uniform_value}, {"tsl_set_uniforms", tsl_set_uniforms}, {"tsl_reads", tsl_reads}, {"tsl_matrix_columns", tsl_matrix_columns}, {"tsl_statements", tsl_statements}, {"tsl_assign_expression_target", tsl_assign_expression_target}, {"tsl_loop_nested", tsl_loop_nested}, {"tsl_effect_parameter", tsl_effect_parameter}, {"mixer_time_field", mixer_time_field}, {"visible_field", visible_field}, {"layers_field", layers_field}, {"walk_parents", walk_parents}, {"property_bind", property_bind}, {"euler_order_field", euler_order_field}, {"object_addresses", object_addresses}, {"geometry_shapes", geometry_shapes}, {"typed_bytes", typed_bytes}, {"attribute_fields_copy", attribute_fields_copy}, {"array_offset", array_offset}, {"spherical_harmonics", spherical_harmonics}, {"texture_update_ranges", texture_update_ranges}, {"attribute_update_range_merge", attribute_update_range_merge}, {"data_texture_bytes", data_texture_bytes}, {"material_events", material_events}, {"attribute_view_writes", attribute_view_writes},
             {"attribute_defer", attribute_defer}, {"material_uuid", material_uuid}, {"material_alpha_hash", material_alpha_hash}, {"matrix_walk_count", matrix_walk_count}, {"hidden_rig_waits", hidden_rig_waits}, {"sphere_bounds", sphere_bounds}, {"world_positions", world_positions}, {"sight_field", sight_field}, {"instanced_matrix_read", instanced_matrix_read}, {"static_watch", static_watch}, {"geometry_index_null", geometry_index_null}, {"world_space_conversions", world_space_conversions},
             {"projected_cull_list", projected_cull_list}, {"projected_cull_ranged_bound", projected_cull_ranged_bound}, {"projected_cull_bands", projected_cull_bands}, {"tsl_varying_from_variable", tsl_varying_from_variable},
             {"projected_cull_band_animation", projected_cull_band_animation},
             {"projected_cull_multiple_views", projected_cull_multiple_views},
             {"bounds_in_view", bounds_in_view}, {"projected_cull_held_restore", projected_cull_held_restore},
             {"custom_shadow_materials", custom_shadow_materials},
             {"object_dispose", object_dispose}, {"instanced_mesh_clone", instanced_mesh_clone}, {"object3d_clone_cameras_points_sprite_lod", object3d_clone_cameras_points_sprite_lod}, {"instanced_lod_partial_partition", instanced_lod_partial_partition},
             {"ground_snap_apply", ground_snap_apply}, {"ground_snap_apply_all", ground_snap_apply_all},
             {"billboard_face", billboard_face}, {"reflection_sky", reflection_sky}, {"ground_snap_skips_unchanged_deferred_skeleton_and_tracks_pose_changes", ground_snap_skips_unchanged_deferred_skeleton_and_tracks_pose_changes}, {"ground_snap_animated_bones_single_pass", ground_snap_animated_bones_single_pass}, {"instanced_lod_store_version_and_lease", instanced_lod_store_version_and_lease}, {"raycaster_flat_intersections_match_standard_without_handles", raycaster_flat_intersections_match_standard_without_handles}, {"dotted_bindings_roundtrip", dotted_bindings_roundtrip}, {"fill_sprites", fill_sprites})
