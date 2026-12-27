// PRD-515 phase 1: every glTF in the corpus loads into the hierarchy three's GLTFLoader builds —
// names, types, parents, transforms, geometry layout, materials, skeletons and the clip list —
// compared against gltf_reference.json (written by gltf-reference.ts from the real loader).
#include <algorithm>
#include <array>
#include <atomic>
#include <cstring>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>
#include <thread>
#include <vector>

#include "engine/animation/skinning/skeleton.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/assets/gltf/accessor_copy.h"
#include "engine/assets/gltf/loader.h"
#include "engine/foundation/job_pool.h"
#include "engine/foundation/json.h"
#include "engine/scene/geometry.h"
#include "engine/scene/material.h"
#include "engine/scene/lights.h"

using namespace tn::engine;
using tn::engine::json::Value;
using namespace tn::engine::animation;

namespace {

std::string readFile(const std::string& path) {
    std::ifstream in(path, std::ios::binary);
    return std::string(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

Value num(double v) { return Value::makeNumber(v); }
Value str(std::string s) { return Value::makeString(std::move(s)); }
Value flag(bool b) { return Value::makeBool(b); }
Value numbers(std::initializer_list<double> values) {
    std::vector<Value> items;
    for (double v : values) items.push_back(num(v));
    return Value::makeArray(std::move(items));
}

// Members sorted by key, all the way down: the comparison is of content, not of insertion order.
Value canonical(const Value& v) {
    if (v.isArray()) {
        std::vector<Value> items;
        for (const Value& item : v.items()) items.push_back(canonical(item));
        return Value::makeArray(std::move(items));
    }
    if (v.isObject()) {
        std::vector<std::pair<std::string, Value>> members;
        for (const auto& [key, value] : v.members()) members.emplace_back(key, canonical(value));
        std::sort(members.begin(), members.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
        return Value::makeObject(std::move(members));
    }
    return v;
}

const char* arrayName(Scalar s) {
    switch (s) {
        case Scalar::I8: return "Int8Array";
        case Scalar::U8: return "Uint8Array";
        case Scalar::I16: return "Int16Array";
        case Scalar::U16: return "Uint16Array";
        case Scalar::U32: return "Uint32Array";
        case Scalar::I32: return "Int32Array";
        case Scalar::F64: return "Float64Array";
        default: return "Float32Array";
    }
}

const char* const kMapSlots[] = {
    "map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "clearcoatMap",
    "clearcoatNormalMap", "clearcoatRoughnessMap", "sheenColorMap", "sheenRoughnessMap", "transmissionMap",
    "thicknessMap", "specularIntensityMap", "specularColorMap", "iridescenceMap", "iridescenceThicknessMap",
    "anisotropyMap"};

Value material(const Material& m) {
    std::vector<Value> maps;
    for (const char* slot : kMapSlots)
        if (m.maps.count(slot)) maps.push_back(str(slot));
    return Value::makeObject({{"type", str(std::string(m.typeName()))},
                              {"name", str(m.name)},
                              {"opacity", num(m.opacity)},
                              {"transparent", flag(m.transparent)},
                              {"side", num(static_cast<double>(m.side))},
                              {"alphaTest", num(m.alphaTest)},
                              {"depthWrite", flag(m.depthWrite)},
                              {"vertexColors", flag(m.vertexColors)},
                              {"color", numbers({m.color.r, m.color.g, m.color.b})},
                              {"emissive", numbers({m.emissive.r, m.emissive.g, m.emissive.b})},
                              {"roughness", num(m.roughness)},
                              {"metalness", num(m.metalness)},
                              {"emissiveIntensity", num(m.emissiveIntensity)},
                              {"flatShading", flag(m.flatShading)},
                              {"maps", Value::makeArray(std::move(maps))}});
}

void traverse(Object3D& object, std::vector<Object3D*>& out) {
    out.push_back(&object);
    for (Object3D* child : object.children) traverse(*child, out);
}

Value node(Object3D& o, const std::vector<Object3D*>& order) {
    const auto indexOf = [&](const Object3D* p) {
        const auto it = std::find(order.begin(), order.end(), p);
        return it == order.end() ? -1.0 : double(it - order.begin());
    };
    const auto q = o.quaternion.toArray();
    std::vector<std::pair<std::string, Value>> m = {
        {"name", str(o.name)},
        {"type", str(std::string(o.type()))},
        {"parent", num(o.parent ? indexOf(o.parent) : -1)},
        {"position", numbers({o.position.x, o.position.y, o.position.z})},
        {"quaternion", numbers({q[0], q[1], q[2], q[3]})},
        {"scale", numbers({o.scale.x, o.scale.y, o.scale.z})}};
    if (auto* mesh = dynamic_cast<Mesh*>(&o)) {
        std::vector<Value> attributes;
        for (const auto& [name, attribute] : mesh->geometry->attributes) // std::map: sorted by name
            attributes.push_back(Value::makeObject({{"name", str(name)},
                                                    {"itemSize", num(attribute->itemSize)},
                                                    {"count", num(double(attribute->count()))},
                                                    {"normalized", flag(attribute->normalized)},
                                                    {"array", str(arrayName(attribute->store->scalar()))}}));
        m.emplace_back("geometry",
                       Value::makeObject({{"attributes", Value::makeArray(std::move(attributes))},
                                          {"index", mesh->geometry->index ? num(double(mesh->geometry->index->count()))
                                                                          : Value::makeNull()},
                                          {"morphTargets", num(double(mesh->geometry->morphPositions.size()))},
                                          {"groups", num(0)}}));
        m.emplace_back("materials", Value::makeArray({material(*mesh->material)}));
        if (!mesh->morphTargetInfluences.empty()) {
            std::vector<Value> influences;
            for (double v : mesh->morphTargetInfluences) influences.push_back(num(v));
            m.emplace_back("morphTargetInfluences", Value::makeArray(std::move(influences)));
        }
    }
    if (auto* skinned = dynamic_cast<SkinnedMesh*>(&o)) {
        std::vector<Value> bones;
        for (std::size_t i = 0; i < skinned->skeleton->bones.size(); ++i) {
            const Bone* bone = skinned->skeleton->bone(i);
            bones.push_back(str(bone ? bone->name : ""));
        }
        m.emplace_back("skeleton", Value::makeArray(std::move(bones)));
    }
    return Value::makeObject(std::move(m));
}

const char* typeName(TrackType t) {
    switch (t) {
        case TrackType::Quaternion: return "quaternion";
        case TrackType::Number: return "number";
        case TrackType::Color: return "color";
        case TrackType::Bool: return "bool";
        default: return "vector";
    }
}

double interpolation(Interpolation i) {
    return i == Interpolation::Discrete ? 2300 : i == Interpolation::Smooth ? 2302 : 2301; // QuaternionLinear reads as Linear
}

Value dump(const std::string& file, gltf::LoadResult& loaded) {
    std::vector<Object3D*> order;
    traverse(*loaded.scene, order);
    std::vector<Value> nodes;
    for (Object3D* o : order) nodes.push_back(node(*o, order));
    std::vector<Value> clips;
    for (const auto& clip : loaded.animations) {
        std::vector<Value> tracks;
        for (const KeyframeTrack& t : clip->tracks)
            tracks.push_back(Value::makeObject({{"name", str(t.name)},
                                                {"type", str(typeName(t.type))},
                                                {"times", num(double(t.times.size()))},
                                                {"values", num(double(t.values.size()))},
                                                {"interpolation", num(interpolation(t.interpolation))}}));
        clips.push_back(Value::makeObject(
            {{"name", str(clip->name)}, {"duration", num(clip->duration)}, {"tracks", Value::makeArray(std::move(tracks))}}));
    }
    return Value::makeObject(
        {{"file", str(file)}, {"nodes", Value::makeArray(std::move(nodes))}, {"animations", Value::makeArray(std::move(clips))}});
}

// The first place two dumps differ, as a path.
std::string firstDifference(const Value& a, const Value& b, const std::string& at) {
    if (a.kind() != b.kind()) return at + " (kind)";
    if (a.isArray()) {
        if (a.items().size() != b.items().size())
            return at + " (length " + std::to_string(a.items().size()) + " vs " + std::to_string(b.items().size()) + ")";
        for (std::size_t i = 0; i < a.items().size(); ++i)
            if (std::string d = firstDifference(a.items()[i], b.items()[i], at + "[" + std::to_string(i) + "]"); !d.empty())
                return d;
        return "";
    }
    if (a.isObject()) {
        if (a.members().size() != b.members().size()) return at + " (keys)";
        for (std::size_t i = 0; i < a.members().size(); ++i) {
            if (a.members()[i].first != b.members()[i].first) return at + " (key " + a.members()[i].first + ")";
            if (std::string d = firstDifference(a.members()[i].second, b.members()[i].second, at + "." + a.members()[i].first);
                !d.empty())
                return d;
        }
        return "";
    }
    return json::stringify(a) == json::stringify(b) ? "" : at + ": " + json::stringify(a) + " vs " + json::stringify(b);
}

// The loader copies validated GLB views into packed typed arrays. Test all widths through
// the same dispatch, with quantized and float layouts, packed tails and unaligned offsets.
bool accessorCopiesMatch() {
    for (std::size_t item = 1; item <= 64; ++item)
        for (const std::size_t stride : {item, item + 1, item + 4, item + 19})
            for (const std::size_t count : {std::size_t(1), std::size_t(2), std::size_t(17), std::size_t(257)})
                for (const std::size_t align : {std::size_t(0), std::size_t(1), std::size_t(3)}) {
                    std::vector<uint8_t> src(align + (count - 1) * stride + item);
                    for (std::size_t i = 0; i < src.size(); ++i) src[i] = uint8_t((i * 71 + item * 13) % 256);
                    std::vector<std::byte> expected(count * item + align + 8, std::byte(0x55)), actual = expected;
                    for (std::size_t i = 0; i < count; ++i)
                        std::memcpy(expected.data() + align + i * item, src.data() + align + i * stride, item);
                    gltf::copyAccessorItems(actual.data() + align, src.data() + align, count, stride, item);
                    if (expected != actual) return false;
                }
    return true;
}

} // namespace

int main() {
    if (!accessorCopiesMatch()) {
        std::puts("FAIL: packed accessor copy differs from the reference");
        return 1;
    }
    Value reference;
    json::Error error;
    if (!json::parse(readFile(TN_GLTF_REFERENCE), reference, error)) {
        std::printf("FAIL: cannot read %s\n", TN_GLTF_REFERENCE);
        return 1;
    }
    int files = 0, differ = 0;
    {
        const std::string model = R"({"asset":{"version":"2.0"},
          "buffers":[{"uri":"mesh%20data.bin","byteLength":36}],
          "bufferViews":[{"buffer":0,"byteLength":36}],
          "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}],
          "meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],
          "nodes":[{"mesh":0}],"scenes":[{"nodes":[0]}]})";
        const std::span<const uint8_t> jsonBytes(reinterpret_cast<const uint8_t*>(model.data()), model.size());
        const float vertices[] = {0, 0, 0, 1, 0, 0, 0, 1, 0};
        const std::span<const uint8_t> buffer(reinterpret_cast<const uint8_t*>(vertices), sizeof(vertices));
        gltf::LoadOptions options;
        options.readUri = [&](const std::string& uri) {
            return uri == "mesh data.bin" ? buffer : std::span<const uint8_t>{};
        };
        const auto loaded = gltf::load(jsonBytes, options);
        const auto* mesh = loaded.scene && !loaded.scene->children.empty()
            ? dynamic_cast<Mesh*>(loaded.scene->children[0]) : nullptr;
        if (!mesh || !mesh->geometry->getAttribute("position")) {
            std::printf("external buffer: geometry missing (%s)\n", loaded.error.c_str()); ++differ;
        }
        options.readUri = [&](const std::string&) { return buffer.first(4); };
        if (!gltf::load(jsonBytes, options).error.starts_with("TN_NATIVE_GLTF_BUFFER_MISSING")) {
            std::printf("external buffer: accepted a short payload\n"); ++differ;
        }
    }
    // A simplifier can leave a part with nothing in it. three loads it as an empty mesh, and the rest of the file stays.
    for (const std::string view : {"", "\"bufferView\":0,"}) {
        const std::string model = R"({"asset":{"version":"2.0"},
          "buffers":[{"uri":"data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA","byteLength":36}],
          "bufferViews":[{"buffer":0,"byteLength":36,"byteStride":12}],
          "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"},
            {)" + view + R"("componentType":5126,"count":0,"type":"VEC2"},{"componentType":5123,"count":0,"type":"SCALAR"}],
          "meshes":[{"primitives":[{"attributes":{"POSITION":1},"indices":2},{"attributes":{"POSITION":0}}]}],
          "nodes":[{"mesh":0}],"scenes":[{"nodes":[0]}]})";
        const auto loaded = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(model.data()), model.size()));
        const auto count = [&](size_t part) {
            const auto* mesh = dynamic_cast<Mesh*>(loaded.scene->children[0]->children[part]);
            return uint64_t(mesh->geometry->getAttribute("position")->count());
        };
        if (!loaded.error.empty() || loaded.scene->children[0]->children.size() != 2 || count(0) != 0 || count(1) != 3) {
            std::printf("empty part: %s\n", loaded.error.c_str()); ++differ;
        }
    }
    // The same loader entry point used by a game, without a GPU or recorded reference.
    const std::string featureJson = R"({"asset":{"version":"2.0"},"extensionsUsed":["KHR_lights_punctual"],
      "extensions":{"KHR_lights_punctual":{"lights":[{"type":"directional","color":[0.2,0.4,0.8],"intensity":3},
        {"type":"point","range":7},{"type":"spot","spot":{"innerConeAngle":0.2,"outerConeAngle":0.6}}]}},
      "cameras":[{"type":"perspective","perspective":{"yfov":1,"znear":0.25}},
        {"type":"orthographic","orthographic":{"xmag":2,"ymag":3,"znear":0.1,"zfar":40}}],
      "nodes":[{"camera":0,"translation":[1,2,3]}, {"camera":1},
        {"extensions":{"KHR_lights_punctual":{"light":0}}},
        {"extensions":{"KHR_lights_punctual":{"light":1}}},
        {"extensions":{"KHR_lights_punctual":{"light":2}}}],"scenes":[{"nodes":[0,1,2,3,4]}],"scene":0})";
    auto feature = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(featureJson.data()), featureJson.size()));
    if (!feature.error.empty() || !feature.scene || feature.scene->children.size() != 5) {
        std::printf("lights/cameras: %s\n", feature.error.c_str()); ++differ;
    } else {
        auto* perspective = dynamic_cast<PerspectiveCamera*>(feature.scene->children[0]);
        auto* ortho = dynamic_cast<OrthographicCamera*>(feature.scene->children[1]);
        auto* sun = dynamic_cast<DirectionalLight*>(feature.scene->children[2]);
        auto* point = dynamic_cast<PointLight*>(feature.scene->children[3]);
        auto* spot = dynamic_cast<SpotLight*>(feature.scene->children[4]);
        const bool ok = perspective && perspective->fov == 180 / 3.141592653589793 && perspective->aspect == 1 &&
            perspective->near == 0.25 && perspective->far == 2e6 && perspective->position.x == 1 &&
            ortho && ortho->left == -2 && ortho->top == 3 && ortho->far == 40 && sun && sun->intensity == 3 &&
            sun->color.b == 0.8 && sun->position.y == 0 && sun->target->parent == sun && sun->target->position.z == -1 &&
            point && point->distance == 7 && point->decay == 2 && spot && spot->angle == 0.6 &&
            spot->penumbra == 1 - 0.2 / 0.6 && spot->target->parent == spot && spot->target->position.z == -1;
        if (!ok) { std::printf("lights/cameras: wrong native objects or defaults\n"); ++differ; }
    }
    // Accessor bytes reach the attribute as three's typed-array view reads them: a signalling NaN, a
    // NaN payload and -0 keep their bits through an interleaved view and a sparse override.
    {
        const uint32_t sNaN = 0x7fa00001u, payload = 0x7fc12345u, negZero = 0x80000000u;
        const auto bitsOf = [](float f) { uint32_t u; std::memcpy(&u, &f, 4); return u; };
        std::vector<uint32_t> bin = {sNaN, negZero, bitsOf(1.5f), 0, bitsOf(2), bitsOf(3), bitsOf(4), 0,
                                     1, bitsOf(5), payload, bitsOf(6)};
        const std::string json = R"({"asset":{"version":"2.0"},"buffers":[{"byteLength":48}],
          "bufferViews":[{"buffer":0,"byteLength":32,"byteStride":16},{"buffer":0,"byteOffset":32,"byteLength":4},
            {"buffer":0,"byteOffset":36,"byteLength":12}],
          "accessors":[{"bufferView":0,"componentType":5126,"type":"VEC3","count":2,
            "sparse":{"count":1,"indices":{"bufferView":1,"componentType":5121},"values":{"bufferView":2}}}],
          "meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],"nodes":[{"mesh":0,"name":"bits"}],
          "scenes":[{"nodes":[0]}],"scene":0})";
        const std::string text = json + std::string((4 - json.size() % 4) % 4, ' ');
        const auto u32 = [](std::string& out, uint32_t v) { out.append(reinterpret_cast<const char*>(&v), 4); };
        std::string glb;
        u32(glb, 0x46546c67u); u32(glb, 2); u32(glb, static_cast<uint32_t>(12 + 8 + text.size() + 8 + 48));
        u32(glb, static_cast<uint32_t>(text.size())); u32(glb, 0x4e4f534au); glb += text;
        u32(glb, 48); u32(glb, 0x004e4942u); glb.append(reinterpret_cast<const char*>(bin.data()), 48);
        auto loaded = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(glb.data()), glb.size()));
        auto* mesh = loaded.scene ? dynamic_cast<Mesh*>(loaded.scene->getObjectByName("bits")) : nullptr;
        std::vector<uint32_t> got(6, 0);
        if (mesh && mesh->geometry && mesh->geometry->attributes.count("position") &&
            mesh->geometry->attributes["position"]->store->byteLength() == 24)
            std::memcpy(got.data(), mesh->geometry->attributes["position"]->store->data(), 24);
        const std::vector<uint32_t> want = {sNaN, negZero, bitsOf(1.5f), bitsOf(5), payload, bitsOf(6)};
        if (!loaded.error.empty() || got != want) {
            std::printf("accessor bits: %s", loaded.error.c_str());
            for (uint32_t u : got) std::printf(" %08x", u);
            std::printf("\n");
            ++differ;
        }
    }
    const std::string unlitBytes = readFile(std::string(TN_REPO_ROOT) + "/packages/three-native/tests/compatibility/fixtures/gltf-unlit.glb");
    auto unlit = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(unlitBytes.data()), unlitBytes.size()));
    auto* unlitMesh = unlit.scene ? dynamic_cast<Mesh*>(unlit.scene->getObjectByName("leftPanel")) : nullptr;
    if (!unlit.error.empty() || !unlitMesh || !unlitMesh->material ||
        unlitMesh->material->type != MaterialType::Basic || unlitMesh->material->color.r != 0.8 ||
        unlitMesh->material->opacity != 0.7 || !unlitMesh->material->transparent || unlitMesh->material->depthWrite ||
        unlitMesh->material->emissive.g != 0 || unlitMesh->material->maps.count("metalnessMap")) {
        std::printf("unlit: wrong material/alpha or lit-only inputs were not ignored: %s\n", unlit.error.c_str()); ++differ;
    }
    // KHR_materials_ior / KHR_materials_specular make a MeshPhysicalMaterial (GLTFLoader's
    // getMaterialType); the tangent-less clone keeps its inputs; ior 0 reads as 1000.
    const std::string physicalBytes = readFile(std::string(TN_REPO_ROOT) + "/packages/three-native/tests/compatibility/fixtures/gltf-model-physical.glb");
    auto physical = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(physicalBytes.data()), physicalBytes.size()));
    const auto materialOf = [&](const char* name) -> const Material* {
        auto* mesh = physical.scene ? dynamic_cast<Mesh*>(physical.scene->getObjectByName(name)) : nullptr;
        return mesh ? mesh->material.get() : nullptr;
    };
    const Material* plain = materialOf("standard");
    const Material* ior = materialOf("ior");
    const Material* specular = materialOf("specular");
    const Material* infinite = materialOf("iorInfinite");
    if (!physical.error.empty() || !plain || !ior || !specular || !infinite || plain->type != MaterialType::Standard ||
        ior->type != MaterialType::Physical || ior->ior != 2.2 || ior->specularIntensity != 1 || ior->specularColor.g != 1 ||
        specular->type != MaterialType::Physical || specular->ior != 1.5 || specular->specularIntensity != 0.7 ||
        specular->specularColor.r != 1 || specular->specularColor.g != 0.45 || specular->specularColor.b != 0.15 ||
        infinite->ior != 1000 || infinite->specularColor.b != 0.3) {
        std::printf("physical: wrong material type or ior/specular inputs: %s\n", physical.error.c_str()); ++differ;
    }
    // KHR_materials_emissive_strength (GLTFMaterialsEmissiveStrengthExtension): the model loads and the
    // strength lands on emissiveIntensity. The Unreal reference scene's emissive sphere uses it.
    const std::string glowBytes = readFile(std::string(TN_REPO_ROOT) + "/tools/unreal-reference/scene.glb");
    auto glowScene = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(glowBytes.data()), glowBytes.size()));
    auto* glow = glowScene.scene ? dynamic_cast<Mesh*>(glowScene.scene->getObjectByName("Sphere_Emissive")) : nullptr;
    if (!glowScene.error.empty() || !glow || glow->material->emissiveIntensity != 5) {
        std::printf("emissive strength: refused or not applied: %s\n", glowScene.error.c_str()); ++differ;
    }
    // KHR_materials_clearcoat (GLTFMaterialsClearcoatExtension): a MeshPhysicalMaterial with the coat's
    // factors and its clearcoat and clearcoat-roughness maps.
    const std::string coatBytes = readFile(std::string(TN_REPO_ROOT) + "/packages/three-native/tests/compatibility/fixtures/gltf-model-clearcoat.glb");
    auto coat = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(coatBytes.data()), coatBytes.size()));
    const auto coatOf = [&](const char* name) -> const Material* {
        auto* mesh = coat.scene ? dynamic_cast<Mesh*>(coat.scene->getObjectByName(name)) : nullptr;
        return mesh ? mesh->material.get() : nullptr;
    };
    const Material* coated = coatOf("coated");
    const Material* coatMapped = coatOf("coatMapped");
    if (!coat.error.empty() || !coated || !coatMapped || coated->type != MaterialType::Physical || coated->clearcoat != 1 ||
        coated->clearcoatRoughness != 0.05 || !coated->maps.empty() || coatMapped->clearcoat != 0.9 ||
        coatMapped->clearcoatRoughness != 1 || !coatMapped->maps.count("clearcoatMap") ||
        !coatMapped->maps.count("clearcoatRoughnessMap")) {
        std::printf("clearcoat: wrong material type, factors or maps: %s\n", coat.error.c_str()); ++differ;
    }
    // A one-triangle glTF in memory: mesh i uses materials[i] and sits on node "m<i>"; `nodeExtra` is JSON
    // appended to each node (an extension), `used` the extensionsUsed list. Texture 0 has no image.
    const auto tiny = [](const std::string& used, const std::vector<std::string>& materials, const std::string& nodeExtra = "") {
        std::string mats, meshes, nodes, scene;
        for (std::size_t i = 0; i < materials.size(); ++i) {
            const std::string sep = i ? "," : "";
            mats += sep + materials[i];
            meshes += sep + R"({"primitives":[{"attributes":{"POSITION":0},"material":)" + std::to_string(i) + "}]}";
            nodes += sep + R"({"name":"m)" + std::to_string(i) + R"(","mesh":)" + std::to_string(i) + nodeExtra + "}";
            scene += sep + std::to_string(i);
        }
        const std::string json = R"({"asset":{"version":"2.0"},"extensionsUsed":[)" + used + R"(],
          "buffers":[{"byteLength":60,"uri":"data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAPwAAAEAAAEBAAACAQAAAoEAAAMBA"}],
          "bufferViews":[{"buffer":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":24}],
          "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[0,0,0]},
                       {"bufferView":1,"componentType":5126,"count":2,"type":"VEC3"}],
          "textures":[{}],"materials":[)" + mats + R"(],"meshes":[)" + meshes + R"(],"nodes":[)" + nodes +
                                 R"(],"scenes":[{"nodes":[)" + scene + R"(]}],"scene":0})";
        return gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(json.data()), json.size()));
    };
    const auto materialIn = [](gltf::LoadResult& result, const char* node) -> const Material* {
        auto* mesh = result.scene ? dynamic_cast<Mesh*>(result.scene->getObjectByName(node)) : nullptr;
        return mesh ? mesh->material.get() : nullptr;
    };
    // An extension that needs a decoder this loader lacks is still refused by name, not dropped.
    // (EXT/KHR_meshopt_compression left this list with the meshopt slice, and KHR_texture_basisu with the
    // KTX2 slice when the transcoder is linked; meshopt_decode_test and ktx2_decode_test prove them.)
    for (const char* decoder : {"KHR_draco_mesh_compression", "KHR_texture_basisu", "EXT_texture_avif"}) {
        if (gltf::decodesKtx2() && std::string(decoder) == "KHR_texture_basisu") continue;
        auto refusedDecoder = tiny(std::string("\"") + decoder + "\"", {R"({})"});
        if (refusedDecoder.error != std::string("TN_NATIVE_GLTF_EXTENSION_UNSUPPORTED ") + decoder) {
            std::printf("%s: not refused by name (%s)\n", decoder, refusedDecoder.error.c_str()); ++differ;
        }
    }
    // KHR_texture_transform (GLTFTextureTransformExtension): a transformed slot gets its own Texture with the
    // offset, rotation and repeat; a slot without one shares the plain texture; no extensionsUsed entry, no transform.
    const std::string transformed = R"({"pbrMetallicRoughness":{"baseColorTexture":{"index":0,"extensions":{"KHR_texture_transform":{"offset":[0.25,0.5],"rotation":1.5,"scale":[2,3]}}}},
        "emissiveTexture":{"index":0}})";
    const std::string transformless = R"({"pbrMetallicRoughness":{"baseColorTexture":{"index":0,"extensions":{"KHR_texture_transform":{"texCoord":0}}}}})";
    auto transform = tiny("\"KHR_texture_transform\"", {transformed, transformless});
    const Material* movedMaterial = materialIn(transform, "m0");
    const Material* plainMaterial = materialIn(transform, "m1");
    if (!transform.error.empty() || !movedMaterial || !plainMaterial || !movedMaterial->maps.count("map") ||
        !movedMaterial->maps.count("emissiveMap") || !plainMaterial->maps.count("map")) {
        std::printf("texture transform: model refused or maps missing: %s\n", transform.error.c_str()); ++differ;
    } else {
        const Texture& moved = *movedMaterial->maps.at("map");
        const Texture& glowing = *movedMaterial->maps.at("emissiveMap");
        if (moved.offset.x != 0.25 || moved.offset.y != 0.5 || moved.rotation != 1.5 || moved.repeat.x != 2 ||
            moved.repeat.y != 3 || &moved == &glowing || glowing.repeat.x != 1 || glowing.offset.x != 0 ||
            glowing.rotation != 0 || plainMaterial->maps.at("map") != movedMaterial->maps.at("emissiveMap") ||
            !moved.isSRGB() || glowing.ident.value() == moved.ident.value()) {
            std::printf("texture transform: wrong offset, rotation or repeat, or the texture is not cloned\n"); ++differ;
        }
    }
    auto transformIgnored = tiny("", {transformed});
    const Material* ignored = materialIn(transformIgnored, "m0");
    if (!transformIgnored.error.empty() || !ignored || !ignored->maps.count("map") || ignored->maps.at("map")->repeat.x != 1 ||
        ignored->maps.at("map")->offset.x != 0) {
        std::printf("texture transform: applied without KHR_texture_transform in extensionsUsed\n"); ++differ;
    }
    // The physical extensions the standard program cannot draw yet still load (the renderer refuses the mesh by
    // name): MeshPhysicalMaterial with the factors and maps GLTFLoader's plugins set. Volume adds nothing alone.
    auto physicalExtensions = tiny(
        R"("KHR_materials_transmission","KHR_materials_volume","KHR_materials_sheen","KHR_materials_iridescence","KHR_materials_anisotropy","KHR_materials_dispersion","EXT_materials_bump")",
        {R"({"extensions":{"KHR_materials_transmission":{"transmissionFactor":0.5,"transmissionTexture":{"index":0}}}})",
         R"({"extensions":{"KHR_materials_volume":{"thicknessFactor":2,"attenuationDistance":3}}})",
         R"({"extensions":{"KHR_materials_sheen":{"sheenColorFactor":[1,0,0],"sheenColorTexture":{"index":0},"sheenRoughnessTexture":{"index":0}}}})",
         R"({"extensions":{"KHR_materials_iridescence":{"iridescenceFactor":0.3,"iridescenceTexture":{"index":0},"iridescenceThicknessTexture":{"index":0}}}})",
         R"({"extensions":{"KHR_materials_anisotropy":{"anisotropyStrength":0.7,"anisotropyRotation":0.6,"anisotropyTexture":{"index":0}}}})",
         R"({"extensions":{"KHR_materials_dispersion":{"dispersion":0.4}}})",
         R"({"extensions":{"EXT_materials_bump":{"bumpFactor":2,"bumpTexture":{"index":0}}}})", R"({})"});
    const auto physicalOf = [&](const char* node) { return materialIn(physicalExtensions, node); };
    const Material* transmitting = physicalOf("m0");
    const Material* volumetric = physicalOf("m1");
    const Material* sheeny = physicalOf("m2");
    const Material* iridescent = physicalOf("m3");
    const Material* anisotropic = physicalOf("m4");
    const Material* dispersive = physicalOf("m5");
    const Material* bumpy = physicalOf("m6");
    const Material* ordinary = physicalOf("m7");
    if (!physicalExtensions.error.empty() || !transmitting || !volumetric || !sheeny || !iridescent || !anisotropic ||
        !dispersive || !bumpy || !ordinary) {
        std::printf("physical extensions: model refused: %s\n", physicalExtensions.error.c_str()); ++differ;
    } else {
        const auto checkType = [&](const Material* m, const char* what) {
            if (m->type != MaterialType::Physical) { std::printf("%s: not a MeshPhysicalMaterial\n", what); ++differ; }
        };
        checkType(transmitting, "transmission"); checkType(volumetric, "volume"); checkType(sheeny, "sheen");
        checkType(iridescent, "iridescence"); checkType(anisotropic, "anisotropy"); checkType(dispersive, "dispersion");
        checkType(bumpy, "bump");
        if (transmitting->transmission != 0.5 || !transmitting->maps.count("transmissionMap")) {
            std::printf("transmission: factor or map not read\n"); ++differ;
        }
        if (volumetric->transmission != 0 || !volumetric->maps.empty()) { std::printf("volume: set something without transmission\n"); ++differ; }
        if (sheeny->sheen != 1 || !sheeny->maps.count("sheenColorMap") || !sheeny->maps.count("sheenRoughnessMap") ||
            !sheeny->maps.at("sheenColorMap")->isSRGB()) {
            std::printf("sheen: factor, maps or colour space wrong\n"); ++differ;
        }
        if (iridescent->iridescence != 0.3 || !iridescent->maps.count("iridescenceMap") || !iridescent->maps.count("iridescenceThicknessMap")) {
            std::printf("iridescence: factor or maps not read\n"); ++differ;
        }
        if (anisotropic->anisotropy != 0.7 || anisotropic->anisotropyRotation != 0.6 || !anisotropic->maps.count("anisotropyMap")) {
            std::printf("anisotropy: strength, rotation or map not read\n"); ++differ;
        }
        if (dispersive->dispersion != 0.4) { std::printf("dispersion: not read\n"); ++differ; }
        if (bumpy->bumpScale != 2 || !bumpy->maps.count("bumpMap")) { std::printf("bump: factor or map not read\n"); ++differ; }
        if (ordinary->type != MaterialType::Standard || ordinary->sheen != 0 || ordinary->transmission != 0) {
            std::printf("physical extensions: a plain material changed\n"); ++differ;
        }
    }
    // A mesh using these factors keeps them through assignFinalMaterial's clone (no tangents: a flagged copy).
    auto* transmittingMesh = physicalExtensions.scene ? dynamic_cast<Mesh*>(physicalExtensions.scene->getObjectByName("m0")) : nullptr;
    if (!transmittingMesh || transmittingMesh->material->transmission != 0.5 || transmittingMesh->material->type != MaterialType::Physical) {
        std::printf("physical extensions: the final material lost the factor\n"); ++differ;
    }
    // EXT_mesh_gpu_instancing (GLTFMeshGpuInstancing): the node's mesh is an InstancedMesh with one matrix per
    // TRANSLATION entry; without the extension in extensionsUsed it stays a plain Mesh.
    auto instancing = tiny(R"("EXT_mesh_gpu_instancing")", {R"({})"}, R"(,"extensions":{"EXT_mesh_gpu_instancing":{"attributes":{"TRANSLATION":1}}})");
    auto* instanced = instancing.scene ? dynamic_cast<InstancedMesh*>(instancing.scene->getObjectByName("m0")) : nullptr;
    Matrix4 first, second;
    if (instanced) { instanced->getMatrixAt(0, first); instanced->getMatrixAt(1, second); }
    const auto at = [](const Matrix4& m) { const auto e = m.toArray(); return std::array<double, 3>{e[12], e[13], e[14]}; };
    if (!instancing.error.empty() || !instanced || instanced->count != 2 || !instanced->geometry || !instanced->material ||
        at(first) != std::array<double, 3>{1, 2, 3} || at(second) != std::array<double, 3>{4, 5, 6}) {
        std::printf("instancing: not an InstancedMesh with the TRANSLATION matrices: %s\n", instancing.error.c_str()); ++differ;
    }
    auto uninstanced = tiny("", {R"({})"}, R"(,"extensions":{"EXT_mesh_gpu_instancing":{"attributes":{"TRANSLATION":1}}})");
    auto* plainMesh = uninstanced.scene ? uninstanced.scene->getObjectByName("m0") : nullptr;
    if (!plainMesh || dynamic_cast<InstancedMesh*>(plainMesh)) {
        std::printf("instancing: applied without EXT_mesh_gpu_instancing in extensionsUsed\n"); ++differ;
    }
    // PRD-526: a texture's image decodes at load (PNG and JPEG), with the sampler GLTFLoader applies.
    const std::string imageBytes = readFile(std::string(TN_REPO_ROOT) + "/packages/runtime-native/tests/native-engine/assets/image-textures.gltf");
    auto images = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(imageBytes.data()), imageBytes.size()));
    auto* imageMesh = images.scene ? dynamic_cast<Mesh*>(images.scene->children.empty() ? nullptr : images.scene->children[0]) : nullptr;
    const Texture* base = imageMesh && imageMesh->material && imageMesh->material->maps.count("map") ? imageMesh->material->maps.at("map").get() : nullptr;
    const Texture* emissive = imageMesh && imageMesh->material && imageMesh->material->maps.count("emissiveMap") ? imageMesh->material->maps.at("emissiveMap").get() : nullptr;
    const std::vector<uint8_t> pngPixels = {255,0,0,255, 0,255,0,128, 0,0,255,255, 10,20,30,40};
    if (!images.error.empty() || !base || !emissive || !base->hasImage() || base->width() != 2 || base->height() != 2 ||
        base->data() != pngPixels || base->wrapS != 1001 || base->wrapT != 1002 || base->magFilter != 1003 ||
        base->minFilter != 1008 || !emissive->hasImage() || emissive->width() != 3 || emissive->height() != 1 ||
        emissive->data().size() != 12 || emissive->wrapS != 1000 || emissive->wrapT != 1000 ||
        emissive->magFilter != 1006 || emissive->minFilter != 1008) {
        std::printf("image textures: PNG/JPEG not decoded or sampler not applied: %s\n", images.error.c_str()); ++differ;
    }
    // A host that decodes images itself (the web host's ImageBitmaps) supplies them by glTF image
    // index: the texture keeps the host's image and no bytes, an image it declines still decodes
    // here, and the host's image is released with the last texture that holds it.
    std::vector<uint32_t> released;
    {
        gltf::LoadOptions options;
        options.externalImage = [&](std::size_t image) -> std::shared_ptr<const ExternalImage> {
            if (image != 0) return nullptr;
            return std::make_shared<const ExternalImage>(7, 2, 2, [&](uint32_t id) { released.push_back(id); });
        };
        auto hosted = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(imageBytes.data()), imageBytes.size()),
                                 options);
        auto* mesh = hosted.scene ? dynamic_cast<Mesh*>(hosted.scene->children.empty() ? nullptr : hosted.scene->children[0]) : nullptr;
        const Texture* map = mesh && mesh->material ? mesh->material->maps.at("map").get() : nullptr;
        const Texture* glow = mesh && mesh->material ? mesh->material->maps.at("emissiveMap").get() : nullptr;
        if (!hosted.error.empty() || !map || !glow || !map->external() || map->external()->id != 7 || !map->data().empty() ||
            !map->hasImage() || map->width() != 2 || map->height() != 2 || glow->external() || glow->data().size() != 12 || !released.empty()) {
            std::printf("image textures: a host image was not taken by index (%s)\n", hosted.error.c_str()); ++differ;
        }
    }
    if (released != std::vector<uint32_t>{7}) {
        std::printf("image textures: the host image was released %zu times\n", released.size()); ++differ;
    }
    // An image the glTF names by relative uri (the cook keeps shared images beside the model) reads through
    // the host's `readUri`; without one the texture stays image-less and the player refuses the model.
    {
        const std::string marker = "data:image/png;base64,";
        const std::size_t from = imageBytes.find(marker), to = imageBytes.find('"', from);
        std::string base64 = imageBytes.substr(from + marker.size(), to - from - marker.size());
        std::vector<uint8_t> png;
        uint32_t accumulator = 0;
        int bits = 0;
        for (const char c : base64) {
            const char* at = std::strchr("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", c);
            if (c == '=' || !at) break;
            accumulator = accumulator << 6 | uint32_t(at - "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
            if ((bits += 6) >= 8) png.push_back(uint8_t(accumulator >> (bits -= 8)));
        }
        std::string named = imageBytes;
        named.replace(from, to - from, "pictures/pixel%20one.png");
        const auto bytes = std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(named.data()), named.size());
        std::string asked;
        gltf::LoadOptions options;
        options.readUri = [&](const std::string& uri) -> std::span<const uint8_t> { asked = uri; return png; };
        auto read = gltf::load(bytes, options);
        auto* mesh = read.scene ? dynamic_cast<Mesh*>(read.scene->children.empty() ? nullptr : read.scene->children[0]) : nullptr;
        const Texture* map = mesh && mesh->material && mesh->material->maps.count("map") ? mesh->material->maps.at("map").get() : nullptr;
        if (!read.error.empty() || !map || !map->hasImage() || map->width() != 2 || map->height() != 2 || map->data() != pngPixels ||
            asked != "pictures/pixel one.png") {
            std::printf("image textures: an image named by uri was not read through the host (%s, asked '%s')\n", read.error.c_str(), asked.c_str()); ++differ;
        }
        // A second model naming the same image bytes shares the decoded pixels (one RGBA copy, not one per
        // model) in a texture of its own; the same uri over different bytes decodes its own.
        const auto mapOf = [](const gltf::LoadResult& result) -> const Texture* {
            auto* found = result.scene && !result.scene->children.empty() ? dynamic_cast<Mesh*>(result.scene->children[0]) : nullptr;
            return found && found->material && found->material->maps.count("map") ? found->material->maps.at("map").get() : nullptr;
        };
        auto again = gltf::load(bytes, options);
        const Texture* shared = mapOf(again);
        if (!map || !shared || shared == map || shared->imageSource != map->imageSource || shared->ident.value() == map->ident.value()) {
            std::printf("image textures: a second model over the same uri image did not share its decoded pixels\n"); ++differ;
        }
        std::vector<uint8_t> otherPng = png;
        otherPng.push_back(0);  // trailing bytes after IEND: the same pixels, different file bytes
        gltf::LoadOptions otherOptions;
        otherOptions.readUri = [&](const std::string&) -> std::span<const uint8_t> { return otherPng; };
        auto other = gltf::load(bytes, otherOptions);
        const Texture* own = mapOf(other);
        if (!map || !own || !own->hasImage() || own->imageSource == map->imageSource) {
            std::printf("image textures: different bytes under one uri shared another file's pixels\n"); ++differ;
        }
        const std::string cookedUri = "../shared/images/0123456789abcdef.png.png";
        std::string cooked = imageBytes;
        cooked.replace(from, to - from, cookedUri);
        const auto cookedBytes = std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(cooked.data()), cooked.size());
        gltf::LoadOptions cookedOptions;
        cookedOptions.immutableUri = [&](const std::string& uri) { return uri == cookedUri; };
        cookedOptions.readUri = [&](const std::string&) -> std::span<const uint8_t> { return png; };
        auto whole = gltf::load(cookedBytes, cookedOptions);
        const auto lease = gltf::findCookedImage(cookedUri);
        int reads = 0;
        cookedOptions.readUri = [&](const std::string&) -> std::span<const uint8_t> { ++reads; return {}; };
        auto hit = gltf::load(cookedBytes, cookedOptions);
        const Texture* reused = mapOf(hit);
        if (!lease || !reused || reused->imageSource != lease || reads != 0 || gltf::findCookedImage("pictures/pixel one.png")) {
            std::printf("image textures: cooked URI hit missed the resident pixels or read the file again\n"); ++differ;
        }
        auto replacement = gltf::load(cookedBytes, otherOptions);
        const Texture* mutableImage = mapOf(replacement);
        if (!mutableImage || mutableImage->imageSource == lease || !mutableImage->hasImage()) {
            std::printf("image textures: a host replacement reused immutable pixels\n"); ++differ;
        }
        auto unread = gltf::load(bytes);
        auto* bare = unread.scene ? dynamic_cast<Mesh*>(unread.scene->children.empty() ? nullptr : unread.scene->children[0]) : nullptr;
        const Texture* none = bare && bare->material && bare->material->maps.count("map") ? bare->material->maps.at("map").get() : nullptr;
        if (!none || none->hasImage()) {
            std::printf("image textures: an image in an external file decoded with no host to read it\n"); ++differ;
        }
        // A model's images decode across the job pool before its materials ask for them, not one after
        // another on the loading thread: the Strata forest's 52 atlases cost 8 s of its web load that way.
        // The pixels are the ones the serial decode gives.
        std::string pair = imageBytes;
        const std::size_t jpeg = pair.find("data:image/jpeg;base64,");
        pair.replace(jpeg, pair.find('"', jpeg) - jpeg, "parallel/b.png");
        const std::size_t first = pair.find(marker);
        pair.replace(first, pair.find('"', first) - first, "parallel/a.png");
        gltf::LoadOptions pairOptions;
        pairOptions.readUri = [&](const std::string&) -> std::span<const uint8_t> { return png; };
        JobPool::resetShared(2);
        const uint64_t itemsBefore = JobPool::items();
        auto both = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(pair.data()), pair.size()), pairOptions);
        const uint64_t pooled = JobPool::items() - itemsBefore;
        // A web build without `-pthread` has 0 workers (job_pool.h): its items run inline and count none, with the same pixels.
        const uint64_t expectedPooled = JobPool::shared().workers() > 0 ? 2 : 0;
        auto* pairMesh = both.scene && !both.scene->children.empty() ? dynamic_cast<Mesh*>(both.scene->children[0]) : nullptr;
        const auto pairMap = [&](const char* slot) -> const Texture* {
            return pairMesh && pairMesh->material && pairMesh->material->maps.count(slot) ? pairMesh->material->maps.at(slot).get() : nullptr;
        };
        if (!both.error.empty() || !pairMap("map") || !pairMap("emissiveMap") || pairMap("map")->data() != pngPixels ||
            pairMap("emissiveMap")->data() != pngPixels || pooled != expectedPooled) {
            std::printf("image textures: a model's two images did not decode on the job pool (%llu items, %s)\n",
                        static_cast<unsigned long long>(pooled), both.error.c_str()); ++differ;
        }
    }
    // A damaged PNG is refused, not left as an image-less texture.
    std::string damaged = imageBytes;
    damaged.replace(damaged.find("R4nGP4z8Dw"), 10, "R4nGP4zzzz"); // the PNG signature stays, its pixel stream breaks
    auto refused = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(damaged.data()), damaged.size()));
    if (refused.error.rfind("TN_NATIVE_GLTF_IMAGE_INVALID", 0) != 0) {
        std::printf("image textures: a corrupt image was not refused (%s)\n", refused.error.c_str()); ++differ;
    }
    // GLTFLoader's caches: two nodes that use one mesh share its geometry, two primitives with the same
    // indices, attributes and mode share one geometry, and an accessor loads once, so the GPU holds
    // those bytes once. A third primitive with another attribute set keeps its own geometry but shares the accessor.
    const std::string sharedJson = R"({"asset":{"version":"2.0"},
      "buffers":[{"byteLength":36,"uri":"data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}],
      "bufferViews":[{"buffer":0,"byteLength":36}],
      "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[0,0,0]}],
      "meshes":[{"primitives":[{"attributes":{"POSITION":0}},{"attributes":{"POSITION":0}},{"attributes":{"NORMAL":0,"POSITION":0}}]}],
      "nodes":[{"mesh":0,"name":"a"},{"mesh":0,"name":"b"}],"scenes":[{"nodes":[0,1]}],"scene":0})";
    auto shared = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(sharedJson.data()), sharedJson.size()));
    const auto primitiveOf = [&](const char* node, std::size_t i) -> Mesh* {
        Object3D* group = shared.scene ? shared.scene->getObjectByName(node) : nullptr;
        return group && group->children.size() > i ? dynamic_cast<Mesh*>(group->children[i]) : nullptr;
    };
    Mesh* a0 = primitiveOf("a", 0);
    Mesh* a1 = primitiveOf("a", 1);
    Mesh* a2 = primitiveOf("a", 2);
    Mesh* b0 = primitiveOf("b", 0);
    if (!shared.error.empty() || !a0 || !a1 || !b0 || a0->geometry != b0->geometry || a0->geometry != a1->geometry ||
        !a2 || a2->geometry == a0->geometry || !a0->geometry->getAttribute("position") ||
        a0->geometry->getAttribute("position") != a2->geometry->getAttribute("position")) {
        std::printf("shared mesh: geometry or accessor duplicated per use (%s)\n", shared.error.c_str()); ++differ;
    }
    // A baked detail chain reaches the host with its mesh, its definition and its index lists; an index the
    // file does not have is absent, so core's reader refuses that chain by name.
    const std::string lodJson = R"({"asset":{"version":"2.0"},"extensionsUsed":["TN_discrete_lod"],
      "buffers":[{"byteLength":42,"uri":"data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgABAAAA"}],
      "bufferViews":[{"buffer":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":6}],
      "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[0,0,0]},
        {"bufferView":1,"componentType":5123,"count":3,"type":"SCALAR"}],
      "meshes":[{"primitives":[{"attributes":{"POSITION":0},"extensions":{"TN_discrete_lod":{"schemaVersion":1,"indices":[1,9]}}}]}],
      "nodes":[{"mesh":0,"name":"chained"}],"scenes":[{"nodes":[0]}],"scene":0})";
    auto lod = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(lodJson.data()), lodJson.size()));
    const auto level = lod.lodIndices.find(1);
    if (!lod.error.empty() || lod.lods.size() != 1 || lod.lods[0].mesh.get() != lod.scene->getObjectByName("chained") ||
        lod.lods[0].def != R"({"schemaVersion":1,"indices":[1,9]})" || lod.lodIndices.size() != 1 ||
        level == lod.lodIndices.end() || level->second->count() != 3 || level->second->getX(0) != 2 ||
        level->second->getX(1) != 1 || level->second->getX(2) != 0) {
        std::printf("detail chain: not carried to the host (%s)\n", lod.error.c_str()); ++differ;
    }
    // extras reach the host as three assigns them: the mesh's to its mesh, then the node's own, then the scene's.
    const std::string extrasJson = R"({"asset":{"version":"2.0"},"meshes":[],
      "nodes":[{"name":"plant","extras":{"kind":"oak"}},{"name":"plain"}],
      "scenes":[{"nodes":[0,1],"extras":{"seed":7}}],"scene":0})";
    auto extras = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(extrasJson.data()), extrasJson.size()));
    if (!extras.error.empty() || extras.extras.size() != 2 ||
        extras.extras[0].object.get() != extras.scene->getObjectByName("plant") || extras.extras[0].json != R"({"kind":"oak"})" ||
        extras.extras[1].object.get() != extras.scene.get() || extras.extras[1].json != R"({"seed":7})") {
        std::printf("extras: not carried to the host (%s)\n", extras.error.c_str()); ++differ;
    }
    for (const Value& expected : reference.find("files")->items()) {
        const std::string file = expected.find("file")->string();
        const std::string bytes = readFile(std::string(TN_REPO_ROOT) + "/" + file);
        // As the player and the web host load: on their own thread, while the game thread makes, moves and
        // drops objects. A ThreadSanitizer build of this test reports state that the two share.
        gltf::LoadResult loaded;
        std::atomic<bool> done{false};
        const auto load = [&] {
            loaded = gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()));
            done = true;
        };
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
        load();  // a web build without `-pthread` cannot start a thread
#else
        std::thread loader(load);
#endif
        do {
            const auto root = std::make_shared<Scene>();
            const auto mesh = std::make_shared<Mesh>();
            mesh->geometry = std::make_shared<BufferGeometry>();
            mesh->material = std::make_shared<Material>(MaterialType::Standard);
            root->add(*mesh);
            mesh->position.x = 1;
            root->updateMatrixWorld(true);
            root->remove(*mesh);
        } while (!done);
#if !defined(__EMSCRIPTEN__) || defined(__EMSCRIPTEN_PTHREADS__)
        loader.join();
#endif
        ++files;
        if (!loaded.error.empty() || !loaded.scene) {
            std::printf("  %s: %s\n", file.c_str(), loaded.error.c_str());
            ++differ;
            continue;
        }
        const std::string d = firstDifference(canonical(dump(file, loaded)), canonical(expected), "");
        if (!d.empty()) {
            std::printf("  %s differs at %s\n", file.c_str(), d.c_str());
            ++differ;
        }
    }
    std::printf("gltf hierarchy: %d files, %d differ\n", files, differ);
    if (files == 0 || differ != 0) {
        std::printf("FAIL\n");
        return 1;
    }
    std::printf("PASS\n");
    return 0;
}
