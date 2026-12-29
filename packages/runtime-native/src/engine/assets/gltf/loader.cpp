// glTF to a native scene in GLTFLoader's shape (PRD-515 phase 1). Read loader.h first.
//
// Numbers a game sees (node transforms, material factors) are read from the JSON chunk as doubles,
// as JSON.parse gives them to three; cgltf stores them as float. cgltf owns the structure, the
// bounds checks and the binary data.
#include "engine/assets/gltf/loader.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>

#include "cgltf.h"
#if TN_ENGINE_MESHOPT
#include "meshoptimizer.h"
#endif
#include "engine/animation/skinning/skeleton.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/assets/gltf/accessor_copy.h"
#include "engine/foundation/job_pool.h"
#include "engine/foundation/json.h"
#include "engine/scene/geometry.h"
#include "engine/scene/material.h"
#include "engine/scene/camera.h"
#include "engine/scene/lights.h"

namespace tn::engine::gltf {
namespace {

using json::Value;
using animation::AnimationClip;
using animation::Interpolation;
using animation::KeyframeTrack;
using animation::TrackType;

/**
 * Images a model names by uri (the cook's shared images), decoded once for every model that names the
 * same bytes: ten spruce files over six 2048 px atlases held ten RGBA copies each and ran the web
 * engine's 4 GB heap out mid-load. Weak, so the pixels go when the last texture over them does.
 * Cooked whole files use their content address. Mutable and streamed files use a byte hash.
 */
std::shared_ptr<TextureSource> decodedUriImage(const std::string& key, std::shared_ptr<TextureSource> store = {}) {
    static std::mutex mutex;
    static std::map<std::string, std::weak_ptr<TextureSource>> images;
    std::lock_guard<std::mutex> lock(mutex);
    if (store) return images[key] = store, store;
    for (auto it = images.begin(); it != images.end();) it = it->second.expired() ? images.erase(it) : std::next(it);
    const auto found = images.find(key);
    return found == images.end() ? nullptr : found->second.lock();
}

std::string cookedImageKey(std::string_view uri) {
    constexpr std::string_view folder = "shared/images/";
    const auto at = uri.rfind(folder);
    if (at == uri.npos || (at != 0 && uri[at - 1] != '/')) return {};
    const auto file = uri.substr(at + folder.size());
    const auto codecEnd = file.find('.', 17);
    if (codecEnd == file.npos || codecEnd == 17 || file[16] != '.') return {};
    if (file.substr(0, 16).find_first_not_of("0123456789abcdef") != file.npos ||
        file.substr(17, codecEnd - 17).find_first_not_of("0123456789abcdefghijklmnopqrstuvwxyz") != file.npos)
        return {};
    const auto extension = file.substr(codecEnd + 1);
    if (extension != "ktx2" && extension != "png" && extension != "jpg" && extension != "webp") return {};
    return "cook:" + std::string(file);
}

// FNV-1a over 8-byte words with a fold of the high half, then the tail bytes: every byte still counts,
// at an eighth of the byte loop's dependent multiplies. The byte loop cost the forest about 1 s of load,
// since each model that names a shared 2048 px atlas hashes its 10 MB again.
std::string uriImageKey(const std::string& uri, std::span<const uint8_t> bytes) {
    uint64_t hash = 14695981039346656037ull;
    std::size_t at = 0;
    for (; at + 8 <= bytes.size(); at += 8) {
        uint64_t word;
        std::memcpy(&word, bytes.data() + at, 8);
        hash = (hash ^ word) * 1099511628211ull;
        hash ^= hash >> 32;
    }
    for (; at < bytes.size(); ++at) hash = (hash ^ bytes[at]) * 1099511628211ull;
    return uri + '\n' + std::to_string(bytes.size()) + '\n' + std::to_string(hash);
}

const Value* member(const Value* v, std::string_view key) { return v && v->isObject() ? v->find(key) : nullptr; }
const Value* item(const Value* v, std::size_t i) {
    return v && v->isArray() && i < v->items().size() ? &v->items()[i] : nullptr;
}
double number(const Value* v, double fallback) { return v && v->isNumber() ? v->number() : fallback; }
std::string text(const Value* v) { return v && v->isString() ? v->string() : std::string(); }
bool truthyName(const Value* v) { return v && v->isString() && !v->string().empty(); }

// PropertyBinding.sanitizeNodeName: whitespace to '_', then the reserved characters "[].:/" removed.
// ponytail: JS \s also matches Unicode spaces beyond NBSP; ASCII and U+00A0 cover the corpus.
std::string sanitizeNodeName(const std::string& name) {
    std::string out;
    for (std::size_t i = 0; i < name.size(); ++i) {
        const unsigned char c = static_cast<unsigned char>(name[i]);
        if (c == ' ' || c == '\t' || c == '\n' || c == '\v' || c == '\f' || c == '\r') {
            out += '_';
        } else if (c == 0xC2 && i + 1 < name.size() && static_cast<unsigned char>(name[i + 1]) == 0xA0) {
            out += '_';
            ++i;
        } else if (c != '[' && c != ']' && c != '.' && c != ':' && c != '/') {
            out += static_cast<char>(c);
        }
    }
    return out;
}

// The extensions GLTFLoader implements; one of these in a file changes what three builds, so this
// loader refuses it rather than build something else.
const std::set<std::string> kThreeExtensions = {
    "KHR_binary_glTF", "KHR_draco_mesh_compression", "KHR_lights_punctual", "KHR_materials_clearcoat",
    "KHR_materials_dispersion", "KHR_materials_ior", "KHR_materials_sheen", "KHR_materials_specular",
    "KHR_materials_transmission", "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_unlit",
    "KHR_materials_volume", "KHR_texture_basisu", "KHR_texture_transform", "KHR_mesh_quantization",
    "KHR_materials_emissive_strength", "EXT_materials_bump", "EXT_texture_webp", "EXT_texture_avif",
    "EXT_meshopt_compression", "KHR_meshopt_compression", "EXT_mesh_gpu_instancing"};
// What stays refused is what needs a decoder this loader does not have (draco, avif). Meshopt and
// KHR_texture_basisu are decoded whenever the provisioned meshoptimizer and Basis Universal are compiled in. A material extension the
// standard program cannot draw yet still loads: its factors land on the Material and the renderer
// refuses that mesh by name (TN_NATIVE_MATERIAL_UNSUPPORTED), not the model.
const std::set<std::string> kSupported = {"KHR_mesh_quantization", "KHR_lights_punctual", "KHR_materials_unlit",
                                          "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_clearcoat",
                                          "KHR_materials_emissive_strength", "KHR_texture_transform",
                                          "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_sheen",
                                          "KHR_materials_iridescence", "KHR_materials_anisotropy",
                                          "KHR_materials_dispersion", "EXT_materials_bump", "EXT_mesh_gpu_instancing"};

// EXT_meshopt_compression and KHR_meshopt_compression name the same bitstream and the same JSON
// fields; only EXT is in cgltf's parser, so both are read from the document here.
bool isMeshoptExtension(const std::string& name) {
    return name == "EXT_meshopt_compression" || name == "KHR_meshopt_compression";
}
// True when this build carries the meshoptimizer decoders (tn_engine_meshopt, provisioned by download-deps).
#ifdef TN_ENGINE_MESHOPT
constexpr bool kDecodesMeshopt = true;
#else
constexpr bool kDecodesMeshopt = false;
#endif
bool decodesMeshopt() { return kDecodesMeshopt; }

/** Clips compressed by the cook (packages/assets, passes/pack-animation.ts); PackedClip decodes them. */
constexpr const char* kPackedAnimation = "TN_animation_acl";

class Builder {
  public:
    Builder(const cgltf_data& data, const Value& json, const LoadOptions& options)
        : data_(data), json_(json), options_(options) {}

    LoadResult run() {
        LoadResult result;
        if (!checkExtensions()) return fail(result);
        markDefs();
        predecodeViews();
        predecodeImages();
        const Value* scenes = member(&json_, "scenes");
        for (std::size_t i = 0; i < data_.scenes_count; ++i) {
            result.scenes.push_back(loadScene(i, item(scenes, i)));
            if (!error_.empty()) return fail(result);
        }
        for (std::size_t i = 0; i < data_.cameras_count; ++i) result.cameras.push_back(loadCamera(i));
        if (!error_.empty()) return fail(result);
        resolveMeshes();
        if (!error_.empty()) return fail(result);
        collectExtras(result);
        if (used_.count("TN_discrete_lod")) collectDiscreteLods(result);
        if (!error_.empty()) return fail(result);
        bindSkins();
        if (!error_.empty()) return fail(result);
        const Value* animations = member(&json_, "animations");
        for (std::size_t i = 0; i < data_.animations_count; ++i) {
            result.animations.push_back(loadAnimation(i, item(animations, i)));
            if (!error_.empty()) return fail(result);
        }
        const std::size_t sceneIndex = data_.scene ? static_cast<std::size_t>(data_.scene - data_.scenes) : 0;
        if (sceneIndex < result.scenes.size()) result.scene = result.scenes[sceneIndex];
        return result;
    }

  private:
    LoadResult& fail(LoadResult& result) {
        result = LoadResult{};
        result.error = error_;
        return result;
    }
    void refuse(std::string error) {
        if (error_.empty()) error_ = std::move(error);
    }

    bool checkExtensions() {
        for (std::size_t i = 0; i < data_.extensions_used_count; ++i) {
            const std::string name = data_.extensions_used[i];
            used_.insert(name);
            if (name == "EXT_texture_webp" && decodesWebP()) continue;
            if (isMeshoptExtension(name) && decodesMeshopt()) continue;
            if (name == "KHR_texture_basisu" && decodesKtx2()) continue;
            if (kThreeExtensions.count(name) && !kSupported.count(name)) {
                refuse("TN_NATIVE_GLTF_EXTENSION_UNSUPPORTED " + name);
                return false;
            }
        }
        for (std::size_t i = 0; i < data_.extensions_required_count; ++i) {
            const std::string name = data_.extensions_required[i];
            if (name == "EXT_texture_webp" && decodesWebP()) continue;
            if (isMeshoptExtension(name) && decodesMeshopt()) continue;
            if (name == "KHR_texture_basisu" && decodesKtx2()) continue;
            if (name == kPackedAnimation && animation::decodesPackedClips()) continue;
            if (!kSupported.count(name)) {
                refuse("TN_NATIVE_GLTF_EXTENSION_UNSUPPORTED " + name);
                return false;
            }
        }
        return true;
    }

    // _markDefs: joints become Bones, meshes under a skinned node become SkinnedMeshes.
    void markDefs() {
        bones_.assign(data_.nodes_count, false);
        skinnedMesh_.assign(data_.meshes_count, false);
        for (std::size_t s = 0; s < data_.skins_count; ++s)
            for (std::size_t j = 0; j < data_.skins[s].joints_count; ++j)
                bones_[data_.skins[s].joints[j] - data_.nodes] = true;
        for (std::size_t n = 0; n < data_.nodes_count; ++n)
            if (data_.nodes[n].mesh && data_.nodes[n].skin) skinnedMesh_[data_.nodes[n].mesh - data_.meshes] = true;
    }

    // createUniqueName: the sanitized name, then name_1, name_2 for its repeats.
    std::string uniqueName(const std::string& original) {
        const std::string sanitized = sanitizeNodeName(original);
        const auto found = namesUsed_.find(sanitized);
        if (found != namesUsed_.end()) return sanitized + "_" + std::to_string(++found->second);
        namesUsed_[sanitized] = 0;
        return sanitized;
    }

    std::shared_ptr<Group> loadScene(std::size_t index, const Value* def) {
        auto scene = std::make_shared<Group>();
        if (truthyName(member(def, "name"))) scene->name = uniqueName(text(member(def, "name")));
        const cgltf_scene& s = data_.scenes[index];
        for (std::size_t i = 0; i < s.nodes_count && error_.empty(); ++i) {
            const std::size_t n = s.nodes[i] - data_.nodes;
            std::shared_ptr<Object3D> node = loadNode(n);
            if (!node) return scene;
            if (node->parent != nullptr) {
                refuse("TN_NATIVE_GLTF_SHARED_NODE_UNSUPPORTED node " + std::to_string(n));
                return scene;
            }
            scene->add(*node);
        }
        return scene;
    }

    // loadNode: the node itself (_loadNodeShallow, which takes its name now), then its children in
    // order; skins bind once every node exists (bindSkins).
    std::shared_ptr<Object3D> loadNode(std::size_t index) {
        if (nodes_.size() < data_.nodes_count) nodes_.resize(data_.nodes_count);
        if (nodes_[index]) return nodes_[index];
        std::shared_ptr<Object3D> node = loadNodeShallow(index);
        if (!node) return nullptr;
        const cgltf_node& def = data_.nodes[index];
        for (std::size_t i = 0; i < def.children_count; ++i) {
            std::shared_ptr<Object3D> child = loadNode(def.children[i] - data_.nodes);
            if (!child) return nullptr;
            node->add(*child);
        }
        return node;
    }

    std::shared_ptr<Object3D> loadNodeShallow(std::size_t index) {
        const cgltf_node& def = data_.nodes[index];
        const Value* json = item(member(&json_, "nodes"), index);
        const bool named = truthyName(member(json, "name"));
        const std::string nodeName = named ? uniqueName(text(member(json, "name"))) : std::string();
        // _loadNodeShallow: mesh, camera and extension attachments, in that order.
        std::vector<std::shared_ptr<Object3D>> objects;
        if (def.mesh) objects.push_back(meshObjectFor(def.mesh - data_.meshes, index));
        if (def.camera) objects.push_back(cameraRef(def.camera - data_.cameras));
        if (def.light) objects.push_back(loadLight(def.light - data_.lights));
        if (!error_.empty()) return nullptr;
        std::shared_ptr<Object3D> node;
        if (bones_[index]) node = std::make_shared<Bone>();
        else if (objects.size() > 1) node = std::make_shared<Group>();
        else if (objects.size() == 1) node = objects.front();
        else node = std::make_shared<Object3D>();
        if (!objects.empty() && node != objects.front())
            for (const auto& object : objects) node->add(*object);
        if (named) {
            node->name = nodeName;
            nodeNames_[node.get()] = nodeName; // the node's name outlives the mesh name taken later
        }
        // Transforms, from the JSON doubles.
        if (const Value* matrix = member(json, "matrix"); matrix && matrix->isArray() && matrix->items().size() == 16) {
            std::array<double, 16> e{};
            for (int i = 0; i < 16; ++i) e[i] = number(item(matrix, i), 0);
            Matrix4 m;
            m.fromArray(e.data());
            node->applyMatrix4(m);
        } else {
            if (const Value* t = member(json, "translation"))
                node->position.set(number(item(t, 0), 0), number(item(t, 1), 0), number(item(t, 2), 0));
            if (const Value* r = member(json, "rotation"))
                node->quaternion.set(number(item(r, 0), 0), number(item(r, 1), 0), number(item(r, 2), 0),
                                     number(item(r, 3), 1));
            if (const Value* s = member(json, "scale"))
                node->scale.set(number(item(s, 0), 1), number(item(s, 1), 1), number(item(s, 2), 1));
        }
        nodes_[index] = node;
        return node;
    }

    std::shared_ptr<Camera> loadCamera(std::size_t index) {
        auto& camera = cameras_[index];
        if (camera) return camera;
        const Value* def = item(member(&json_, "cameras"), index);
        const std::string type = text(member(def, "type"));
        const Value* params = member(def, type);
        if (!params) { refuse("TN_NATIVE_GLTF_CAMERA_INVALID missing parameters"); return nullptr; }
        if (type == "perspective") {
            // GLTFLoader uses JS `||`, including its 2e6 default when zfar is absent.
            const auto nonzero = [&](const char* name, double fallback) {
                const double value = number(member(params, name), 0); return value == 0 ? fallback : value;
            };
            camera = std::make_shared<PerspectiveCamera>(number(member(params, "yfov"), 0) * (180 / 3.141592653589793),
                nonzero("aspectRatio", 1), nonzero("znear", 1), nonzero("zfar", 2e6));
        } else if (type == "orthographic") {
            const double x = number(member(params, "xmag"), 0), y = number(member(params, "ymag"), 0);
            camera = std::make_shared<OrthographicCamera>(-x, x, y, -y,
                number(member(params, "znear"), 0.1), number(member(params, "zfar"), 2000));
        } else { refuse("TN_NATIVE_GLTF_CAMERA_INVALID " + type); return nullptr; }
        if (truthyName(member(def, "name"))) camera->name = uniqueName(text(member(def, "name")));
        return camera;
    }

    std::shared_ptr<Camera> cameraRef(std::size_t index) {
        auto camera = loadCamera(index);
        if (!camera) return nullptr;
        std::size_t refs = 0;
        for (std::size_t i = 0; i < data_.nodes_count; ++i) refs += data_.nodes[i].camera == &data_.cameras[index];
        if (refs <= 1) return camera;
        std::shared_ptr<Camera> clone;
        if (auto p = std::dynamic_pointer_cast<PerspectiveCamera>(camera)) {
            auto copy = std::make_shared<PerspectiveCamera>(); copy->copy(*p); clone = copy;
        } else {
            auto copy = std::make_shared<OrthographicCamera>(); copy->copy(*std::static_pointer_cast<OrthographicCamera>(camera)); clone = copy;
        }
        clone->name += "_instance_" + std::to_string(cameraUses_[index]++);
        return clone;
    }

    std::shared_ptr<Light> loadLight(std::size_t index) {
        const Value* def = item(member(member(member(&json_, "extensions"), "KHR_lights_punctual"), "lights"), index);
        if (!def) { refuse("TN_NATIVE_GLTF_LIGHT_INVALID missing definition"); return nullptr; }
        const Value* rgb = member(def, "color");
        const Color color(number(item(rgb, 0), 1), number(item(rgb, 1), 1), number(item(rgb, 2), 1));
        const double range = number(member(def, "range"), 0);
        const std::string type = text(member(def, "type"));
        std::shared_ptr<Light> light;
        if (type == "directional") {
            auto sun = std::make_shared<DirectionalLight>(color);
            sun->target->position.set(0, 0, -1); sun->add(*sun->target); light = sun;
        } else if (type == "point") {
            light = std::make_shared<PointLight>(color, 1, range);
        } else if (type == "spot") {
            const Value* spot = member(def, "spot");
            const double outer = number(member(spot, "outerConeAngle"), 3.141592653589793 / 4);
            auto cone = std::make_shared<SpotLight>(color, 1, range, outer,
                1 - number(member(spot, "innerConeAngle"), 0) / outer);
            auto target = std::make_shared<Object3D>(); target->position.set(0, 0, -1);
            cone->target = target; cone->add(*target); light = cone;
        } else { refuse("TN_NATIVE_GLTF_LIGHT_INVALID " + type); return nullptr; }
        light->position.set(0, 0, 0);
        light->intensity = number(member(def, "intensity"), 1);
        auto& name = lightNames_[index];
        if (name.empty()) name = uniqueName(truthyName(member(def, "name")) ? text(member(def, "name")) : "light_" + std::to_string(index));
        light->name = name;
        std::size_t refs = 0;
        for (std::size_t i = 0; i < data_.nodes_count; ++i) refs += data_.nodes[i].light == &data_.lights[index];
        if (refs > 1) light->name += "_instance_" + std::to_string(lightUses_[index]++);
        return light;
    }

    // A mesh's object for one node: the first use builds it (its name is taken in resolveMeshes);
    // a later node shares the geometry and materials through objects of its own, as three's clone does.
    struct Primitive {
        std::shared_ptr<BufferGeometry> geometry;
        std::shared_ptr<Material> material;
        std::shared_ptr<Mesh> mesh;
    };
    struct MeshUse {
        std::size_t mesh;
        std::shared_ptr<Object3D> object;     // the Mesh, or the Group of primitive meshes
        std::vector<std::shared_ptr<Mesh>> meshes;
    };
    std::shared_ptr<Object3D> meshObjectFor(std::size_t meshIndex, std::size_t nodeIndex) {
        const cgltf_mesh& def = data_.meshes[meshIndex];
        MeshUse use{meshIndex, nullptr, {}};
        const Value* instancing = used_.count("EXT_mesh_gpu_instancing")
            ? member(member(item(member(&json_, "nodes"), nodeIndex), "extensions"), "EXT_mesh_gpu_instancing")
            : nullptr;
        for (std::size_t p = 0; p < def.primitives_count; ++p) {
            std::shared_ptr<Mesh> mesh;
            if (auto instanced = instancedMeshFor(instancing)) mesh = instanced;
            else if (skinnedMesh_[meshIndex]) mesh = std::make_shared<SkinnedMesh>();
            else mesh = std::make_shared<Mesh>();
            use.meshes.push_back(mesh);
        }
        if (use.meshes.size() == 1) {
            use.object = use.meshes[0];
        } else {
            auto group = std::make_shared<Group>();
            for (const auto& mesh : use.meshes) group->add(*mesh);
            use.object = group;
        }
        uses_.push_back(use);
        return use.object;
    }

    // GLTFMeshGpuInstancing.createNodeMesh: an InstancedMesh whose matrices compose the TRANSLATION, ROTATION
    // and SCALE accessors and whose instanceColor is _COLOR_0. Null for a node without the extension.
    // ponytail: other instance attributes (_ID, ...) feed a custom material, which a glTF cannot carry here.
    std::shared_ptr<InstancedMesh> instancedMeshFor(const Value* instancing) {
        const Value* attributes = member(instancing, "attributes");
        if (!attributes || !attributes->isObject() || attributes->members().empty() || !error_.empty()) return nullptr;
        std::map<std::string, std::shared_ptr<BufferAttribute>> loaded;
        for (const auto& [name, index] : attributes->members()) {
            const auto at = static_cast<std::size_t>(number(&index, -1));
            if (at >= data_.accessors_count) { refuse("TN_NATIVE_GLTF_ACCESSOR_INVALID instance attribute " + name); return nullptr; }
            if (!(loaded[name] = accessor(data_.accessors[at]))) return nullptr;
        }
        const auto count = static_cast<uint32_t>(loaded[attributes->members().front().first]->count()); // all counts agree
        auto instanced = std::make_shared<InstancedMesh>(nullptr, nullptr, count);
        const auto& translation = loaded["TRANSLATION"];
        const auto& rotation = loaded["ROTATION"];
        const auto& scale = loaded["SCALE"];
        const auto& color = loaded["_COLOR_0"];
        for (uint32_t i = 0; i < count; ++i) {
            Vector3 p(0, 0, 0), s(1, 1, 1);
            Quaternion q;
            if (translation) p.set(translation->getX(i), translation->getY(i), translation->getZ(i));
            if (rotation) q.set(rotation->getX(i), rotation->getY(i), rotation->getZ(i), rotation->getW(i));
            if (scale) s.set(scale->getX(i), scale->getY(i), scale->getZ(i));
            Matrix4 m;
            instanced->setMatrixAt(i, m.compose(p, q, s));
            if (color) instanced->setColorAt(i, Color(color->getX(i), color->getY(i), color->getZ(i)));
        }
        return instanced;
    }

    // loadMesh's continuation, in the order the meshes were first asked for: geometry, final
    // material, then the unique name (from the mesh's name, or mesh_<index>), which a node object
    // that *is* the mesh then overrides with its own.
    void resolveMeshes() {
        std::map<std::size_t, std::vector<std::string>> named; // first use takes the names
        for (MeshUse& use : uses_) {
            const cgltf_mesh& def = data_.meshes[use.mesh];
            const Value* json = item(member(&json_, "meshes"), use.mesh);
            const bool first = !named.count(use.mesh);
            std::vector<std::string>& names = named[use.mesh];
            for (std::size_t p = 0; p < def.primitives_count; ++p) {
                const cgltf_primitive& primitive = def.primitives[p];
                if (primitive.type != cgltf_primitive_type_triangles) {
                    refuse("TN_NATIVE_GLTF_PRIMITIVE_UNSUPPORTED mode " + std::to_string(int(primitive.type)) +
                           " in mesh " + std::to_string(use.mesh));
                    return;
                }
                Mesh& mesh = *use.meshes[p];
                // GLTFLoader's primitive cache: a mesh a second node uses, or a primitive naming the same
                // accessors, shares the geometry.
                std::shared_ptr<BufferGeometry>& geometry = geometries_[primitiveKey(primitive)];
                const bool fresh = !geometry;
                if (fresh) geometry = geometryFor(primitive);
                mesh.geometry = geometry;
                if (!error_.empty()) return;
                mesh.material = finalMaterial(primitive, *mesh.geometry);
                if (!error_.empty()) return;
                if (auto* skinned = dynamic_cast<SkinnedMesh*>(&mesh); skinned && fresh) normalizeSkinWeights(*skinned);
                if (!mesh.geometry->morphPositions.empty() || !mesh.geometry->morphNormals.empty()) {
                    mesh.updateMorphTargets();
                    if (const Value* weights = member(json, "weights"))
                        for (std::size_t w = 0; w < mesh.morphTargetInfluences.size(); ++w)
                            mesh.morphTargetInfluences[w] = number(item(weights, w), 0);
                }
                if (first) {
                    const std::string base =
                        truthyName(member(json, "name")) ? text(member(json, "name")) : "mesh_" + std::to_string(use.mesh);
                    names.push_back(uniqueName(base));
                }
                mesh.name = names[p];
            }
            // The node object that is this mesh keeps the node's name.
            if (const auto found = nodeNames_.find(use.object.get()); found != nodeNames_.end())
                use.object->name = found->second;
        }
    }

    // assignExtrasToUserData: a mesh's extras go to each primitive's mesh, then the node's own and the scene's.
    void collectExtras(LoadResult& result) {
        const auto collect = [&](const std::shared_ptr<Object3D>& object, const char* list, std::size_t at) {
            const Value* extras = member(item(member(&json_, list), at), "extras");
            if (object && extras && extras->isObject()) result.extras.push_back({object, json::stringify(*extras)});
        };
        for (const MeshUse& use : uses_)
            for (const auto& mesh : use.meshes) collect(mesh, "meshes", use.mesh);
        for (std::size_t n = 0; n < nodes_.size(); ++n) collect(nodes_[n], "nodes", n);
        for (std::size_t s = 0; s < result.scenes.size(); ++s) collect(result.scenes[s], "scenes", s);
    }

    // The cook's baked detail chains: each names index accessors over the primitive's own vertices. An
    // index the file does not have is left out, and core's reader refuses that chain by name.
    void collectDiscreteLods(LoadResult& result) {
        for (const MeshUse& use : uses_) {
            const Value* primitives = member(item(member(&json_, "meshes"), use.mesh), "primitives");
            for (std::size_t p = 0; p < use.meshes.size(); ++p) {
                const Value* def = member(member(item(primitives, p), "extensions"), "TN_discrete_lod");
                if (!def) continue;
                result.lods.push_back({use.meshes[p], json::stringify(*def)});
                const Value* indices = member(def, "indices");
                if (!indices || !indices->isArray()) continue;
                for (const Value& index : indices->items()) {
                    const double at = number(&index, -1);
                    if (!(at >= 0) || at >= double(data_.accessors_count)) continue;
                    const auto key = static_cast<std::size_t>(at);
                    const cgltf_accessor& levels = data_.accessors[key];
                    if (levels.type != cgltf_type_scalar || result.lodIndices.count(key)) continue;
                    auto loaded = accessor(levels);
                    if (!loaded) return;
                    result.lodIndices.emplace(key, std::move(loaded));
                }
            }
        }
    }

    // GLTFLoader's ATTRIBUTES, else the lower-cased glTF name; the first accessor for a name wins.
    static std::string attributeName(const std::string& gltf) {
        static const std::map<std::string, std::string> kNames = {
            {"POSITION", "position"},   {"NORMAL", "normal"},   {"TANGENT", "tangent"},  {"TEXCOORD_0", "uv"},
            {"TEXCOORD_1", "uv1"},      {"TEXCOORD_2", "uv2"},  {"TEXCOORD_3", "uv3"},   {"COLOR_0", "color"},
            {"WEIGHTS_0", "skinWeight"}, {"JOINTS_0", "skinIndex"}};
        if (const auto found = kNames.find(gltf); found != kNames.end()) return found->second;
        std::string lower = gltf;
        for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        return lower;
    }

    // createPrimitiveKey: indices, attributes (sorted by name), mode and morph-target attributes.
    static std::string primitiveKey(const cgltf_primitive& primitive) {
        std::string key = std::to_string(reinterpret_cast<std::uintptr_t>(primitive.indices)) + ':' +
                          std::to_string(primitive.type);
        const auto attributes = [&](const cgltf_attribute* list, std::size_t count) {
            std::map<std::string, std::uintptr_t> sorted;
            for (std::size_t a = 0; a < count; ++a) sorted[list[a].name] = reinterpret_cast<std::uintptr_t>(list[a].data);
            for (const auto& [name, data] : sorted) key += ':' + name + '=' + std::to_string(data);
        };
        attributes(primitive.attributes, primitive.attributes_count);
        for (std::size_t t = 0; t < primitive.targets_count; ++t) {
            key += '|';
            attributes(primitive.targets[t].attributes, primitive.targets[t].attributes_count);
        }
        return key;
    }
    std::shared_ptr<BufferGeometry> geometryFor(const cgltf_primitive& primitive) {
        auto geometry = std::make_shared<BufferGeometry>();
        for (std::size_t a = 0; a < primitive.attributes_count; ++a) {
            const cgltf_attribute& attribute = primitive.attributes[a];
            const std::string name = attributeName(attribute.name ? attribute.name : "");
            if (geometry->attributes.count(name)) continue;
            std::shared_ptr<BufferAttribute> loaded = accessor(*attribute.data);
            if (!loaded) return geometry;
            geometry->setAttribute(name, loaded);
        }
        if (primitive.indices) {
            std::shared_ptr<BufferAttribute> index = accessor(*primitive.indices);
            if (!index) return geometry;
            geometry->index = index;
        }
        // addMorphTargets: relative targets; a missing position or normal target is the base data.
        bool hasPosition = false, hasNormal = false;
        for (std::size_t t = 0; t < primitive.targets_count; ++t)
            for (std::size_t a = 0; a < primitive.targets[t].attributes_count; ++a) {
                const std::string name = primitive.targets[t].attributes[a].name;
                hasPosition = hasPosition || name == "POSITION";
                hasNormal = hasNormal || name == "NORMAL";
            }
        for (std::size_t t = 0; t < primitive.targets_count; ++t) {
            std::shared_ptr<BufferAttribute> position, normal;
            for (std::size_t a = 0; a < primitive.targets[t].attributes_count; ++a) {
                const cgltf_attribute& target = primitive.targets[t].attributes[a];
                const std::string name = target.name;
                if (name == "POSITION") position = accessor(*target.data);
                if (name == "NORMAL") normal = accessor(*target.data);
                if (!error_.empty()) return geometry;
            }
            if (hasPosition) geometry->morphPositions.push_back(position ? position : zeroLike(geometry->getAttribute("position")));
            if (hasNormal) geometry->morphNormals.push_back(normal ? normal : zeroLike(geometry->getAttribute("normal")));
        }
        if (primitive.targets_count) geometry->morphTargetsRelative = true;
        return geometry;
    }

    static std::shared_ptr<BufferAttribute> zeroLike(const std::shared_ptr<BufferAttribute>& base) {
        if (!base) return std::make_shared<BufferAttribute>(Scalar::F32, 0, 3);
        return std::make_shared<BufferAttribute>(Scalar::F32, base->count(), base->itemSize);
    }

    // loadAccessor: the accessor's own typed array (interleaved views de-interleaved, sparse values
    // applied), its item size and normalized flag. The bytes copy as stored, as three's typed-array
    // view reads them: no widening to double, which also quiets a signalling NaN.
    // GLTFLoader's dependency cache: primitives that name one accessor share one attribute, so the
    // GPU holds its bytes once.
    std::shared_ptr<BufferAttribute> accessor(const cgltf_accessor& a) {
        std::shared_ptr<BufferAttribute>& cached = accessors_[&a];
        if (!cached) cached = loadAccessor(a);
        return cached;
    }
    std::shared_ptr<BufferAttribute> loadAccessor(const cgltf_accessor& a) {
        Scalar scalar = Scalar::F32;
        if (!scalarOf(a, scalar)) return nullptr;
        const int itemSize = static_cast<int>(cgltf_num_components(a.type));
        auto attribute = std::make_shared<BufferAttribute>(scalar, a.count * itemSize, itemSize, a.normalized != 0);
        if (!rawBytes(a, attribute->store->data())) return nullptr;
        return attribute;
    }

    // The accessor's stored values, in order, as the typed array holds them (not normalized).
    bool rawValues(const cgltf_accessor& a, std::vector<double>& values, Scalar& scalar) {
        if (!scalarOf(a, scalar)) return false;
        const std::size_t elementBytes = cgltf_component_size(a.component_type);
        std::vector<std::byte> bytes(a.count * cgltf_num_components(a.type) * elementBytes);
        if (!rawBytes(a, bytes.data())) return false;
        values.resize(bytes.size() / elementBytes);
        for (std::size_t i = 0; i < values.size(); ++i)
            values[i] = read(reinterpret_cast<const uint8_t*>(bytes.data()) + i * elementBytes, a.component_type);
        return true;
    }

    bool scalarOf(const cgltf_accessor& a, Scalar& scalar) {
        switch (a.component_type) {
            case cgltf_component_type_r_8: scalar = Scalar::I8; break;
            case cgltf_component_type_r_8u: scalar = Scalar::U8; break;
            case cgltf_component_type_r_16: scalar = Scalar::I16; break;
            case cgltf_component_type_r_16u: scalar = Scalar::U16; break;
            case cgltf_component_type_r_32u: scalar = Scalar::U32; break;
            case cgltf_component_type_r_32f: scalar = Scalar::F32; break;
            default:
                refuse("TN_NATIVE_GLTF_ACCESSOR_INVALID component type " + std::to_string(int(a.component_type)));
                return false;
        }
        return true;
    }

    /** A meshopt-compressed buffer view: what it declares, read from its EXT or KHR extension object. */
    struct Compressed {
        const cgltf_buffer* buffer = nullptr;
        std::size_t offset = 0, size = 0, stride = 0, count = 0;
        int mode = -1;    // 0 attributes, 1 triangles, 2 indices
        int filter = 0;   // 0 none, 1 octahedral, 2 quaternion, 3 exponential, 4 colour
    };

    static int modeOf(const std::string& name) {
        return name == "ATTRIBUTES" ? 0 : name == "TRIANGLES" ? 1 : name == "INDICES" ? 2 : -1;
    }
    static int filterOf(const std::string& name) {
        if (name.empty() || name == "NONE") return 0;
        if (name == "OCTAHEDRAL") return 1;
        if (name == "QUATERNION") return 2;
        if (name == "EXPONENTIAL") return 3;
        if (name == "COLOR") return 4;  // KHR_meshopt_compression's addition to EXT's three
        return -1;
    }
    // A whole, non-negative JSON number: every field below came from a file nobody vouched for.
    static bool whole(const Value* v, std::size_t& out) {
        if (!v || !v->isNumber()) return false;
        const double d = v->number();
        if (!(d >= 0) || d > 9007199254740992.0 || d != std::floor(d)) return false;
        out = static_cast<std::size_t>(d);
        return true;
    }

    /** The meshopt extension object this buffer view declares, EXT's or KHR's (one schema). */
    const Value* meshoptExtension(const cgltf_buffer_view& view) {
        const Value* extensions = member(item(member(&json_, "bufferViews"), cgltf_buffer_view_index(&data_, &view)),
                                         "extensions");
        const Value* ext = member(extensions, "EXT_meshopt_compression");
        return ext ? ext : member(extensions, "KHR_meshopt_compression");
    }

    /**
     * The compression a buffer view declares, validated against the extension's own rules: the parent
     * view holds exactly `count * stride` decoded bytes, and mode and filter fix the legal strides.
     * False for a view that neither extension names; `why` when it names one it cannot honour.
     */
    bool compressedView(const cgltf_buffer_view& view, Compressed& out, bool& found, std::string& why) {
        const Value* ext = meshoptExtension(view);
        found = ext != nullptr;
        if (!found) return false;
        std::size_t buffer = 0;
        if (!whole(member(ext, "buffer"), buffer) || buffer >= data_.buffers_count) {
            why = "no such compressed buffer";
            return false;
        }
        out.buffer = &data_.buffers[buffer];
        if (!whole(member(ext, "byteLength"), out.size) || !whole(member(ext, "byteStride"), out.stride) ||
            !whole(member(ext, "count"), out.count) ||
            (member(ext, "byteOffset") && !whole(member(ext, "byteOffset"), out.offset))) {
            why = "byteLength, byteStride and count must be whole non-negative numbers";
            return false;
        }
        out.mode = modeOf(text(member(ext, "mode")));
        out.filter = filterOf(text(member(ext, "filter")));
        if (out.mode < 0 || out.filter < 0) why = "unknown mode or filter";
        else if (out.stride == 0 || out.count == 0) why = "zero stride or count";
        // count * stride is the decoded size, overflow-checked and then required to be the view's length.
        else if (out.count > SIZE_MAX / out.stride || out.count * out.stride != view.size)
            why = "count * byteStride is not the bufferView byteLength";
        else if (out.mode == 0 && (out.stride % 4 || out.stride < 4 || out.stride > 256)) why = "attributes byteStride";
        else if (out.mode == 1 && out.count % 3) why = "triangle count is not a multiple of 3";
        else if (out.mode != 0 && out.stride != 2 && out.stride != 4) why = "index byteStride";
        else if (out.mode != 0 && out.filter != 0) why = "filter on an index view";
        else if (out.filter == 1 && out.stride != 4 && out.stride != 8) why = "octahedral byteStride";
        else if (out.filter == 2 && out.stride != 8) why = "quaternion byteStride";
        else if (out.filter == 3 && out.stride % 4) why = "exponential byteStride";
        else if (out.filter == 4 && out.stride != 4 && out.stride != 8) why = "colour byteStride";
        return why.empty();
    }

    struct DecodedView {
        std::vector<uint8_t> bytes;
        std::string refusal;
    };

    DecodedView loadView(const cgltf_buffer_view& view) {
        DecodedView decoded;
        bool found = false;
        Compressed compressed;
        if (compressedView(view, compressed, found, decoded.refusal))
            decoded.refusal = decodeView(compressed, decoded.bytes);
        return decoded;
    }

    void predecodeViews() {
        std::vector<const cgltf_buffer_view*> views;
        const auto add = [&](const cgltf_buffer_view* view) {
            if (view && meshoptExtension(*view) && decodedViews_.try_emplace(view).second)
                views.push_back(view);
        };
        for (std::size_t i = 0; i < data_.accessors_count; ++i) {
            const auto& accessor = data_.accessors[i];
            add(accessor.buffer_view);
            if (accessor.is_sparse) {
                add(accessor.sparse.indices_buffer_view);
                add(accessor.sparse.values_buffer_view);
            }
        }
        for (std::size_t i = 0; i < data_.images_count; ++i) add(data_.images[i].buffer_view);
        std::vector<DecodedView> decoded(views.size());
        if (views.size() == 1) decoded[0] = loadView(*views[0]);
        else if (!views.empty())
            JobPool::shared().forEach(static_cast<uint32_t>(views.size()), [&](uint32_t i) {
                decoded[i] = loadView(*views[i]);
            });
        for (std::size_t i = 0; i < views.size(); ++i) decodedViews_.at(views[i]) = std::move(decoded[i]);
    }

    /** Null with error_ set if the requested meshopt view was refused. */
    const uint8_t* viewBytes(const cgltf_buffer_view* view) {
        if (!view) return nullptr;
        auto known = decodedViews_.find(view);
        if (known == decodedViews_.end()) {
            if (!meshoptExtension(*view)) return static_cast<const uint8_t*>(cgltf_buffer_view_data(view));
            known = decodedViews_.emplace(view, loadView(*view)).first;
        }
        if (!known->second.refusal.empty()) {
            refuse(viewError(*view, known->second.refusal));
            return nullptr;
        }
        return known->second.bytes.data();
    }

    // Every meshopt refusal: the stable code, the buffer view it names, then why.
    std::string viewError(const cgltf_buffer_view& view, const std::string& why) {
        return "TN_NATIVE_GLTF_MESHOPT_INVALID bufferView " + std::to_string(cgltf_buffer_view_index(&data_, &view)) +
               ": " + why;
    }

    std::string decodeView(const Compressed& c, std::vector<uint8_t>& out) {
#ifndef TN_ENGINE_MESHOPT
        // Unreachable: checkExtensions refuses both extensions without the decoder.
        return "no meshopt decoder in this build";
#else
        const uint8_t* buffer = c.buffer->data ? static_cast<const uint8_t*>(c.buffer->data) : nullptr;
        if (!buffer || c.offset > c.buffer->size || c.size > c.buffer->size - c.offset)
            return "the compressed bytes are outside the buffer";
        out.resize(c.count * c.stride);  // == view.size, checked in compressedView
        const uint8_t* source = buffer + c.offset;
        const int result = c.mode == 0 ? meshopt_decodeVertexBuffer(out.data(), c.count, c.stride, source, c.size)
                            : c.mode == 1 ? meshopt_decodeIndexBuffer(out.data(), c.count, c.stride, source, c.size)
                                          : meshopt_decodeIndexSequence(out.data(), c.count, c.stride, source, c.size);
        if (result != 0) {
            out = {};
            return "meshopt decode failed (" + std::to_string(result) + ")";
        }
        switch (c.filter) {
            case 1: meshopt_decodeFilterOct(out.data(), c.count, c.stride); break;
            case 2: meshopt_decodeFilterQuat(out.data(), c.count, c.stride); break;
            case 3: meshopt_decodeFilterExp(out.data(), c.count, c.stride); break;
            case 4: meshopt_decodeFilterColor(out.data(), c.count, c.stride); break;
            default: break;
        }
        return {};
#endif
    }

    // The accessor's bytes into `out` (zeroed, count * item bytes long): interleaved views
    // de-interleaved, sparse values applied.
    bool rawBytes(const cgltf_accessor& a, std::byte* out) {
        const std::size_t itemBytes = cgltf_component_size(a.component_type) * cgltf_num_components(a.type);
        if (a.buffer_view && a.count) {
            const uint8_t* base = viewBytes(a.buffer_view);
            if (!base) {
                refuse("TN_NATIVE_GLTF_BUFFER_MISSING accessor data");
                return false;
            }
            const std::size_t stride = a.buffer_view->stride ? a.buffer_view->stride : itemBytes;
            copyAccessorItems(out, base + a.offset, a.count, stride, itemBytes);
        }
        if (a.is_sparse) {
            const cgltf_accessor_sparse& s = a.sparse;
            const uint8_t* indices = viewBytes(s.indices_buffer_view);
            const uint8_t* sparseValues = viewBytes(s.values_buffer_view);
            if (!indices || !sparseValues) {
                refuse("TN_NATIVE_GLTF_BUFFER_MISSING sparse data");
                return false;
            }
            const std::size_t indexBytes = cgltf_component_size(s.indices_component_type);
            for (std::size_t i = 0; i < s.count; ++i) {
                const auto at = static_cast<std::size_t>(read(indices + s.indices_byte_offset + i * indexBytes, s.indices_component_type));
                if (at >= a.count) {
                    refuse("TN_NATIVE_GLTF_ACCESSOR_INVALID sparse index out of range");
                    return false;
                }
                std::memcpy(out + at * itemBytes, sparseValues + s.values_byte_offset + i * itemBytes, itemBytes);
            }
        }
        return true;
    }

    static double read(const uint8_t* p, cgltf_component_type type) {
        switch (type) {
            case cgltf_component_type_r_8: { int8_t v; std::memcpy(&v, p, 1); return v; }
            case cgltf_component_type_r_8u: return *p;
            case cgltf_component_type_r_16: { int16_t v; std::memcpy(&v, p, 2); return v; }
            case cgltf_component_type_r_16u: { uint16_t v; std::memcpy(&v, p, 2); return v; }
            case cgltf_component_type_r_32u: { uint32_t v; std::memcpy(&v, p, 4); return v; }
            case cgltf_component_type_r_32f: { float v; std::memcpy(&v, p, 4); return v; }
            default: return 0;
        }
    }

    // loadMaterial (core glTF; refused extensions never reach here), then assignFinalMaterial: a
    // geometry without tangents, with colours or without normals takes a cached clone flagged so.
    std::shared_ptr<Material> finalMaterial(const cgltf_primitive& primitive, const BufferGeometry& geometry) {
        const long index = primitive.material ? long(primitive.material - data_.materials) : -1;
        std::shared_ptr<Material> base = baseMaterial(index);
        const bool derivativeTangents = !geometry.attributes.count("tangent");
        const bool vertexColors = geometry.attributes.count("color") > 0;
        const bool flatShading = !geometry.attributes.count("normal");
        if (!derivativeTangents && !vertexColors && !flatShading) return base;
        const std::string key = std::to_string(index) + (derivativeTangents ? ":d" : "") + (vertexColors ? ":c" : "") +
                                (flatShading ? ":f" : "");
        std::shared_ptr<Material>& cached = finalMaterials_[key];
        if (!cached) {
            cached = std::make_shared<Material>(base->type);
            copyMaterial(*base, *cached);
            if (vertexColors) cached->vertexColors = true;
            if (flatShading) cached->flatShading = true;
            if (derivativeTangents && base->maps.count("normalMap")) cached->normalScale.y *= -1;
        }
        return cached;
    }

    static void copyMaterial(const Material& from, Material& to) {
        to.name = from.name;
        to.transparent = from.transparent;
        to.opacity = from.opacity;
        to.alphaTest = from.alphaTest;
        to.depthTest = from.depthTest;
        to.depthWrite = from.depthWrite;
        to.colorWrite = from.colorWrite;
        to.side = from.side;
        to.visible = from.visible;
        to.color = from.color;
        to.emissive = from.emissive;
        to.emissiveIntensity = from.emissiveIntensity;
        to.roughness = from.roughness;
        to.metalness = from.metalness;
        to.vertexColors = from.vertexColors;
        to.flatShading = from.flatShading;
        to.normalScale = from.normalScale;
        to.aoMapIntensity = from.aoMapIntensity;
        to.ior = from.ior;
        to.specularIntensity = from.specularIntensity;
        to.specularColor = from.specularColor;
        to.clearcoat = from.clearcoat;
        to.clearcoatRoughness = from.clearcoatRoughness;
        to.clearcoatNormalScale = from.clearcoatNormalScale;
        to.sheen = from.sheen;
        to.transmission = from.transmission;
        to.iridescence = from.iridescence;
        to.anisotropy = from.anisotropy;
        to.anisotropyRotation = from.anisotropyRotation;
        to.dispersion = from.dispersion;
        to.bumpScale = from.bumpScale;
        to.maps = from.maps;
    }

    std::shared_ptr<Material> baseMaterial(long index) {
        if (const auto found = materials_.find(index); found != materials_.end()) return found->second;
        const Value* def = index < 0 ? nullptr : item(member(&json_, "materials"), static_cast<std::size_t>(index));
        const Value* extensions = member(def, "extensions");
        const bool unlit = member(extensions, "KHR_materials_unlit") != nullptr;
        const Value* ior = member(extensions, "KHR_materials_ior");
        const Value* specular = member(extensions, "KHR_materials_specular");
        const Value* clearcoat = member(extensions, "KHR_materials_clearcoat");
        // loadMaterial: unlit wins; otherwise any plugin that reports MeshPhysicalMaterial chooses it.
        bool physical = ior || specular || clearcoat;
        for (const char* name : {"KHR_materials_sheen", "KHR_materials_transmission", "KHR_materials_volume",
                                 "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_dispersion",
                                 "EXT_materials_bump"})
            physical = physical || member(extensions, name);
        auto material = std::make_shared<Material>(unlit ? MaterialType::Basic
                                                   : physical ? MaterialType::Physical : MaterialType::Standard);
        if (index < 0) {
            // createDefaultMaterial
            material->metalness = 1;
            material->roughness = 1;
            return materials_[index] = material;
        }
        const Value* pbr = member(def, "pbrMetallicRoughness");
        if (const Value* factor = member(pbr, "baseColorFactor"); factor && factor->isArray()) {
            material->color = Color(number(item(factor, 0), 1), number(item(factor, 1), 1), number(item(factor, 2), 1));
            material->opacity = number(item(factor, 3), 1);
        }
        assignTexture(*material, "map", member(pbr, "baseColorTexture"));
        if (!unlit) {
            material->metalness = number(member(pbr, "metallicFactor"), 1.0);
            material->roughness = number(member(pbr, "roughnessFactor"), 1.0);
            assignTexture(*material, "metalnessMap", member(pbr, "metallicRoughnessTexture"));
            assignTexture(*material, "roughnessMap", member(pbr, "metallicRoughnessTexture"));
        }
        if (const Value* sided = member(def, "doubleSided"); sided && sided->kind() == Value::Kind::Bool && sided->boolean())
            material->side = Side::Double;
        const std::string alphaMode = member(def, "alphaMode") ? text(member(def, "alphaMode")) : "OPAQUE";
        if (alphaMode == "BLEND") {
            material->transparent = true;
            material->depthWrite = false;
        } else {
            material->transparent = false;
            if (alphaMode == "MASK") material->alphaTest = number(member(def, "alphaCutoff"), 0.5);
        }
        if (!unlit) {
            if (const Value* normal = member(def, "normalTexture")) {
                assignTexture(*material, "normalMap", normal);
                material->normalScale.x = material->normalScale.y = number(member(normal, "scale"), 1);
            }
            if (const Value* occlusion = member(def, "occlusionTexture")) {
                assignTexture(*material, "aoMap", occlusion);
                if (member(occlusion, "strength")) material->aoMapIntensity = number(member(occlusion, "strength"), 1);
            }
            if (const Value* emissive = member(def, "emissiveFactor"))
                material->emissive = Color(number(item(emissive, 0), 0), number(item(emissive, 1), 0), number(item(emissive, 2), 0));
            assignTexture(*material, "emissiveMap", member(def, "emissiveTexture"));
            // GLTFMaterialsEmissiveStrengthExtension: the strength scales the emissive term.
            if (const Value* strength = member(extensions, "KHR_materials_emissive_strength"))
                material->emissiveIntensity = number(member(strength, "emissiveStrength"), 1);
            // GLTFMaterialsIorExtension: ior, 1.5 when absent, and 0 read as 1000 (three #26167).
            if (ior) {
                material->ior = number(member(ior, "ior"), 1.5);
                if (material->ior == 0) material->ior = 1000;
            }
            // GLTFMaterialsSpecularExtension: intensity (map alpha) and a linear colour (map sRGB).
            if (specular) {
                material->specularIntensity = number(member(specular, "specularFactor"), 1.0);
                assignTexture(*material, "specularIntensityMap", member(specular, "specularTexture"));
                if (const Value* color = member(specular, "specularColorFactor"); color && color->isArray())
                    material->specularColor = Color(number(item(color, 0), 1), number(item(color, 1), 1), number(item(color, 2), 1));
                assignTexture(*material, "specularColorMap", member(specular, "specularColorTexture"));
            }
            // GLTFMaterialsClearcoatExtension: each factor only when present (the physical defaults stand
            // otherwise), and the coat's maps and normal scale.
            if (clearcoat) {
                if (member(clearcoat, "clearcoatFactor")) material->clearcoat = number(member(clearcoat, "clearcoatFactor"), 0);
                assignTexture(*material, "clearcoatMap", member(clearcoat, "clearcoatTexture"));
                if (member(clearcoat, "clearcoatRoughnessFactor"))
                    material->clearcoatRoughness = number(member(clearcoat, "clearcoatRoughnessFactor"), 0);
                assignTexture(*material, "clearcoatRoughnessMap", member(clearcoat, "clearcoatRoughnessTexture"));
                if (const Value* normal = member(clearcoat, "clearcoatNormalTexture")) {
                    assignTexture(*material, "clearcoatNormalMap", normal);
                    if (member(normal, "scale"))
                        material->clearcoatNormalScale.x = material->clearcoatNormalScale.y = number(member(normal, "scale"), 1);
                }
            }
            // The extensions below set Material fields the standard program does not draw yet, so the renderer
            // draws the plain PBR surface under them and names each layer (TN_NATIVE_MATERIAL_APPROXIMATED). Parameters with no Material field
            // (sheenColor, sheenRoughness, iridescenceIOR and thickness range, volume
            // thickness and attenuation) are not stored. KHR_materials_volume only shapes transmission, so
            // it adds nothing here: a volume without transmission draws as plain PBR, as in three.
            // GLTFMaterialsSheenExtension: sheen is on (1) as soon as the extension is present.
            if (const Value* sheen = member(extensions, "KHR_materials_sheen")) {
                material->sheen = 1;
                assignTexture(*material, "sheenColorMap", member(sheen, "sheenColorTexture"));
                assignTexture(*material, "sheenRoughnessMap", member(sheen, "sheenRoughnessTexture"));
            }
            // GLTFMaterialsTransmissionExtension
            if (const Value* transmission = member(extensions, "KHR_materials_transmission")) {
                if (member(transmission, "transmissionFactor"))
                    material->transmission = number(member(transmission, "transmissionFactor"), 0);
                assignTexture(*material, "transmissionMap", member(transmission, "transmissionTexture"));
            }
            // GLTFMaterialsIridescenceExtension
            if (const Value* iridescence = member(extensions, "KHR_materials_iridescence")) {
                if (member(iridescence, "iridescenceFactor"))
                    material->iridescence = number(member(iridescence, "iridescenceFactor"), 0);
                assignTexture(*material, "iridescenceMap", member(iridescence, "iridescenceTexture"));
                assignTexture(*material, "iridescenceThicknessMap", member(iridescence, "iridescenceThicknessTexture"));
            }
            // GLTFMaterialsAnisotropyExtension
            if (const Value* anisotropy = member(extensions, "KHR_materials_anisotropy")) {
                if (member(anisotropy, "anisotropyStrength"))
                    material->anisotropy = number(member(anisotropy, "anisotropyStrength"), 0);
                if (member(anisotropy, "anisotropyRotation"))
                    material->anisotropyRotation = number(member(anisotropy, "anisotropyRotation"), 0);
                assignTexture(*material, "anisotropyMap", member(anisotropy, "anisotropyTexture"));
            }
            // GLTFMaterialsDispersionExtension
            if (const Value* dispersion = member(extensions, "KHR_materials_dispersion"))
                material->dispersion = number(member(dispersion, "dispersion"), 0);
            // GLTFMaterialsBumpExtension
            if (const Value* bump = member(extensions, "EXT_materials_bump")) {
                material->bumpScale = number(member(bump, "bumpFactor"), 1);
                assignTexture(*material, "bumpMap", member(bump, "bumpTexture"));
            }
        }
        if (truthyName(member(def, "name"))) material->name = text(member(def, "name"));
        return materials_[index] = material;
    }

    void assignTexture(Material& material, const char* slot, const Value* info) {
        if (!info) return;
        const auto index = static_cast<std::size_t>(number(member(info, "index"), -1));
        const Value* def = item(member(&json_, "textures"), index);
        if (!def) {
            refuse(std::string("TN_NATIVE_GLTF_TEXTURE_INVALID ") + slot);
            return;
        }
        std::shared_ptr<Texture>& texture = textures_[index];
        if (!texture) {
            const int source = textureSource(def);
            const std::string key = sharedImageKey(source);
            std::shared_ptr<TextureSource> decoded = key.empty() ? nullptr : decodedUriImage(key);
            auto made = decoded ? std::make_shared<Texture>(decoded) : std::make_shared<Texture>();
            made->name = text(member(def, "name"));
            made->source = source;
            made->flipY = false;
            applySampler(*made, index);
            if (!decoded) {
                decodeImage(*made);
                if (!key.empty() && (!made->data().empty() || made->compressed())) decodedUriImage(key, made->imageSource);
            }
            texture = made;
        }
        // GLTFTextureTransformExtension.extendTexture: a transform clones the texture (a new GPU identity,
        // the image shared) with its offset, rotation and repeat. texCoord needs a Texture channel, which
        // does not exist yet, so it is ignored here as it is for every other slot.
        std::shared_ptr<Texture> bound = texture;
        if (used_.count("KHR_texture_transform")) {
            const Value* transform = member(member(info, "extensions"), "KHR_texture_transform");
            const Value* offset = member(transform, "offset");
            const Value* rotation = member(transform, "rotation");
            const Value* scale = member(transform, "scale");
            if (offset || rotation || scale) {
                bound = std::make_shared<Texture>(*texture);
                if (offset) bound->offset.set(number(item(offset, 0), 0), number(item(offset, 1), 0));
                if (rotation) bound->rotation = number(rotation, 0);
                if (scale) bound->repeat.set(number(item(scale, 0), 1), number(item(scale, 1), 1));
                bound->needsUpdate();
            }
        }
        // parser.assignTexture sets the colour space on the texture it hands over: the shared one without a
        // transform, so the last sRGB slot that names it wins for every material that uses it, as upstream.
        if (std::string_view(slot) == "map" || std::string_view(slot) == "emissiveMap" || std::string_view(slot) == "specularColorMap" ||
            std::string_view(slot) == "sheenColorMap")
            bound->colorSpace = TextureColorSpace::SRGB;
        material.maps[slot] = bound;
    }

    // GLTFLoader.assignTexture: the sampler's wraps and filters, else Repeat, Linear and
    // LinearMipmapLinear (three's WEBGL_WRAPPINGS and WEBGL_FILTERS tables).
    void applySampler(Texture& texture, std::size_t index) {
        texture.wrapS = texture.wrapT = static_cast<uint16_t>(TextureWrap::Repeat);
        texture.magFilter = static_cast<uint16_t>(TextureFilter::Linear);
        texture.minFilter = static_cast<uint16_t>(TextureFilter::LinearMipmapLinear);
        const cgltf_sampler* sampler = index < data_.textures_count ? data_.textures[index].sampler : nullptr;
        if (!sampler) return;
        auto wrap = [](int mode, uint16_t fallback) -> uint16_t {
            return mode == 33071 ? 1001 : mode == 33648 ? 1002 : mode == 10497 ? 1000 : fallback;
        };
        auto filter = [](int mode, uint16_t fallback) -> uint16_t {
            switch (mode) {
                case 9728: return 1003; case 9729: return 1006; case 9984: return 1004;
                case 9985: return 1007; case 9986: return 1005; case 9987: return 1008;
                default: return fallback;
            }
        };
        texture.wrapS = wrap(sampler->wrap_s, texture.wrapS);
        texture.wrapT = wrap(sampler->wrap_t, texture.wrapT);
        texture.magFilter = filter(sampler->mag_filter, texture.magFilter);
        texture.minFilter = filter(sampler->min_filter, texture.minFilter);
    }

    // The texture's image bytes (a GLB view or a base64 data URI) become RGBA8. A format this loader
    // does not decode, or an image in an external file the host cannot read, stays undecoded and the player refuses the
    // model by name; a PNG or JPEG that will not decode is a damaged file and fails the load.
    /**
     * The image a texture draws, in GLTFLoader's order: GLTFTextureBasisUExtension's KTX2, then
     * GLTFTextureWebPExtension's WebP, each when this build decodes it (checkExtensions refused the
     * file otherwise), then `source`, the fallback.
     */
    static int textureSource(const Value* def) {
        const Value* extensions = member(def, "extensions");
        const Value* basisu = member(extensions, "KHR_texture_basisu");
        const Value* webp = member(extensions, "EXT_texture_webp");
        return static_cast<int>(number(member(basisu ? basisu : webp ? webp : def, "source"), -1));
    }

    /** The host's own picture for this image, asked for once: every texture over it shares the answer. */
    std::shared_ptr<const ExternalImage> hostImage(int source) {
        if (!options_.externalImage) return nullptr;
        const auto [entry, asked] = hostImages_.try_emplace(source);
        if (asked) entry->second = options_.externalImage(static_cast<std::size_t>(source));
        return entry->second;
    }

    /** The decode-once key of an image read through readUri; empty for embedded or host-decoded images. */
    std::string sharedImageKey(int source) {
        if (source < 0 || static_cast<std::size_t>(source) >= data_.images_count || !options_.readUri ||
            hostImage(source))
            return {};
        // Once per image per load: predecodeImages and every texture over the image ask for it.
        if (const auto known = imageKeys_.find(source); known != imageKeys_.end()) return known->second;
        return imageKeys_[source] = hashImageKey(source);
    }
    std::string hashImageKey(int source) {
        const cgltf_image& image = data_.images[source];
        if (image.buffer_view || !image.uri || std::strncmp(image.uri, "data:", 5) == 0) return {};
        std::string uri = image.uri;
        cgltf_decode_uri(uri.data());
        uri.resize(std::strlen(uri.c_str()));
        if (options_.immutableUri && options_.immutableUri(uri)) {
            if (auto key = cookedImageKey(uri); !key.empty()) return key;
        }
        const auto bytes = options_.readUri(uri);
        return bytes.empty() ? std::string{} : uriImageKey(uri, bytes);
    }

    void decodeImage(Texture& texture) {
        if (texture.source < 0 || static_cast<std::size_t>(texture.source) >= data_.images_count) return;
        if (auto image = hostImage(texture.source)) {
            texture.width() = image->width;
            texture.height() = image->height;
            texture.external() = std::move(image);
            return;
        }
        if (const auto found = predecoded_.find(texture.source); found != predecoded_.end()) {
            texture.width() = found->second.width;
            texture.height() = found->second.height;
            texture.data() = std::move(found->second.data);
            texture.mipmaps() = std::move(found->second.mipmaps);
            texture.imageSource->mipmapFormat = found->second.mipmapFormat;
            predecoded_.erase(found);  // a second texture over this image decodes it again, as before
            return;
        }
        const cgltf_image& image = data_.images[texture.source];
        void* freeAfter = nullptr;  // a base64 image's decoded copy, read in place
        const uint8_t* bytes = nullptr;
        std::size_t size = 0;
        if (image.buffer_view) {
            bytes = viewBytes(image.buffer_view);
            size = image.buffer_view->size;
        } else if (image.uri && std::strncmp(image.uri, "data:", 5) == 0) {
            const char* comma = std::strchr(image.uri, ',');
            if (!comma || comma - image.uri < 7 || std::strncmp(comma - 7, ";base64", 7) != 0) return;
            const std::size_t length = std::strlen(comma + 1);
            const std::size_t padding = length >= 2 ? (comma[length] == '=') + (comma[length - 1] == '=') : 0;
            cgltf_options options{};
            void* decoded = nullptr;
            const std::size_t decodedSize = length / 4 * 3 - padding;
            if (cgltf_load_buffer_base64(&options, decodedSize, comma + 1, &decoded) != cgltf_result_success) {
                refuse("TN_NATIVE_GLTF_IMAGE_INVALID image " + std::to_string(texture.source) + " base64");
                return;
            }
            bytes = static_cast<const uint8_t*>(decoded);
            size = decodedSize;
            freeAfter = decoded;
        } else if (image.uri && options_.readUri) {
            std::string uri = image.uri;
            cgltf_decode_uri(uri.data());  // percent escapes, in place; the string only shrinks
            uri.resize(std::strlen(uri.c_str()));
            const auto file = options_.readUri(uri);
            bytes = file.data();
            size = file.size();
        }
        if (bytes && imageFormat(bytes, size) != ImageFormat::Unknown &&
            !gltf::decodeImage(bytes, size, *texture.imageSource)) {
            texture.width() = texture.height() = 0;
            refuse("TN_NATIVE_GLTF_IMAGE_INVALID image " + std::to_string(texture.source));
        } else if (bytes && imageFormat(bytes, size) == ImageFormat::Ktx2) {
            gltf::reportKtx2(*texture.imageSource);
        }
        std::free(freeAfter);
    }

    /**
     * The images this model's textures name, decoded across the job pool before the scene walk asks for
     * them: the Strata forest's 52 licensed 2048 px atlases, decoded one after another, held the web
     * engine's loading thread for 8 s. Bytes are read here on the loading thread (a host's `readUri` may
     * call into the host) and only the decode runs on the workers. A data-URI image, an image already
     * decoded for another model and a format these decoders do not read stay with `decodeImage`, and an
     * image that fails here decodes again there, which refuses the model by name as before.
     */
    void predecodeImages() {
        struct Job {
            int source;
            std::span<const uint8_t> bytes;
            TextureSource image;
            bool decoded = false;
        };
        std::vector<Job> jobs;
        std::vector<bool> queued(data_.images_count, false);
        const Value* textures = member(&json_, "textures");
        for (std::size_t index = 0; index < data_.textures_count; ++index) {
            const int source = textureSource(item(textures, index));
            if (source < 0 || static_cast<std::size_t>(source) >= data_.images_count || queued[source]) continue;
            queued[source] = true;
            if (hostImage(source)) continue;
            const cgltf_image& image = data_.images[source];
            std::span<const uint8_t> bytes;
            if (image.buffer_view) {
                // A refused (malformed meshopt) view is null: leave it to the scene walk's refusal.
                if (const uint8_t* view = viewBytes(image.buffer_view)) bytes = {view, image.buffer_view->size};
            } else if (image.uri && std::strncmp(image.uri, "data:", 5) != 0 && options_.readUri) {
                if (const std::string key = sharedImageKey(source); key.empty() || decodedUriImage(key)) continue;
                std::string uri = image.uri;
                cgltf_decode_uri(uri.data());
                uri.resize(std::strlen(uri.c_str()));
                bytes = options_.readUri(uri);
            }
            if (!bytes.empty() && imageFormat(bytes.data(), bytes.size()) != ImageFormat::Unknown)
                jobs.push_back({source, bytes, {}});
        }
        if (jobs.size() < 2) return;  // one image gains nothing from the pool
        JobPool::shared().forEach(static_cast<uint32_t>(jobs.size()), [&](uint32_t i) {
            Job& job = jobs[i];
            job.decoded = gltf::decodeImage(job.bytes.data(), job.bytes.size(), job.image);
        });
        for (Job& job : jobs) {
            if (!job.decoded) continue;
            // Here, not on the worker: see reportKtx2.
            if (imageFormat(job.bytes.data(), job.bytes.size()) == ImageFormat::Ktx2) gltf::reportKtx2(job.image);
            predecoded_.emplace(job.source, std::move(job.image));
        }
    }

    // SkinnedMesh.normalizeSkinWeights: each vertex's weights over their sum; all zero becomes (1,0,0,0).
    static void normalizeSkinWeights(SkinnedMesh& mesh) {
        auto found = mesh.geometry->attributes.find("skinWeight");
        if (found == mesh.geometry->attributes.end()) return;
        BufferAttribute& weights = *found->second;
        for (uint64_t i = 0; i < weights.count(); ++i) {
            const double x = weights.getX(i), y = weights.getY(i), z = weights.getZ(i), w = weights.getW(i);
            const double length = std::abs(x) + std::abs(y) + std::abs(z) + std::abs(w); // manhattanLength
            const double scale = 1.0 / length;
            if (scale != INFINITY) {
                weights.setX(i, x * scale).setY(i, y * scale).setZ(i, z * scale).setW(i, w * scale);
            } else {
                weights.setX(i, 1).setY(i, 0).setZ(i, 0).setW(i, 0);
            }
        }
    }

    // loadNode's skin step: every SkinnedMesh under a skinned node binds the skin's Skeleton with
    // an identity bind matrix.
    void bindSkins() {
        const Value* skins = member(&json_, "skins");
        std::vector<std::shared_ptr<Skeleton>> skeletons(data_.skins_count);
        for (std::size_t n = 0; n < data_.nodes_count; ++n) {
            const cgltf_node& def = data_.nodes[n];
            if (!def.skin || n >= nodes_.size() || !nodes_[n]) continue;
            const std::size_t s = def.skin - data_.skins;
            if (!skeletons[s]) skeletons[s] = loadSkin(s, item(skins, s));
            if (!error_.empty()) return;
            bindUnder(*nodes_[n], skeletons[s]);
        }
    }
    void bindUnder(Object3D& object, const std::shared_ptr<Skeleton>& skeleton) {
        if (auto* skinned = dynamic_cast<SkinnedMesh*>(&object)) {
            const Matrix4 identity;
            skinned->bind(skeleton, &identity);
        }
        for (Object3D* child : object.children) bindUnder(*child, skeleton);
    }
    std::shared_ptr<Skeleton> loadSkin(std::size_t index, const Value* /*def*/) {
        const cgltf_skin& skin = data_.skins[index];
        std::vector<std::shared_ptr<Bone>> bones;
        std::vector<Matrix4> inverses;
        std::shared_ptr<BufferAttribute> matrices = skin.inverse_bind_matrices ? accessor(*skin.inverse_bind_matrices) : nullptr;
        for (std::size_t j = 0; j < skin.joints_count; ++j) {
            const std::size_t n = skin.joints[j] - data_.nodes;
            auto bone = n < nodes_.size() ? std::dynamic_pointer_cast<Bone>(nodes_[n]) : nullptr;
            if (!bone) {
                refuse("TN_NATIVE_GLTF_SKIN_INVALID joint " + std::to_string(n) + " is not in a scene");
                return nullptr;
            }
            bones.push_back(bone);
            Matrix4 inverse;
            if (matrices) {
                std::array<double, 16> e{};
                for (int k = 0; k < 16; ++k) e[k] = matrices->getComponent(j, k);
                inverse.fromArray(e.data());
            }
            inverses.push_back(inverse);
        }
        return std::make_shared<Skeleton>(std::move(bones), std::move(inverses));
    }

    /**
     * The clip's TN_animation_acl tracks: `rig` names a list of nodes in the root extension, and the
     * buffer view holds the compressed keys followed by one byte a node, bit 0, 1 and 2 for its rotation,
     * translation and scale. False, with the refusal set, for anything that does not add up.
     */
    bool packedTracks(std::size_t index, const Value& packed, std::vector<KeyframeTrack>& tracks) {
        const auto refused = [&](const std::string& why) {
            refuse("TN_NATIVE_GLTF_ANIMATION_ACL_INVALID animation " + std::to_string(index) + ": " + why);
            return false;
        };
        std::size_t rig = 0, view = 0;
        const Value* nodes = nullptr;
        if (whole(member(&packed, "rig"), rig))
            nodes = member(item(member(member(member(&json_, "extensions"), kPackedAnimation), "rigs"), rig), "nodes");
        if (!nodes || !nodes->isArray() || nodes->items().empty()) return refused("rig");
        if (!whole(member(&packed, "bufferView"), view) || view >= data_.buffer_views_count) return refused("bufferView");
        const cgltf_buffer_view& bytes = data_.buffer_views[view];
        const std::size_t count = nodes->items().size();
        const uint8_t* data = viewBytes(&bytes);
        if (!data) return error_.empty() ? refused("no bytes") : false;
        if (bytes.size <= count) return refused("bufferView length");
        std::string why;
        const auto clip = animation::PackedClip::create({data, bytes.size - count}, count, why);
        if (!clip) return refused(why);
        static constexpr const char* kProperty[] = {".quaternion", ".position", ".scale"};
        for (std::size_t i = 0; i < count; ++i) {
            const uint8_t channels = data[bytes.size - count + i];
            if (channels > 7) return refused("channels");
            if (channels == 0) continue;
            std::size_t n = 0;
            if (!whole(&nodes->items()[i], n) || n >= data_.nodes_count) return refused("node");
            if (n >= nodes_.size() || !nodes_[n]) continue;  // as a channel whose node is in no scene
            if (nodes_[n]->name.empty()) {
                refuse("TN_NATIVE_GLTF_ANIMATION_TARGET_UNNAMED node " + std::to_string(n));
                return false;
            }
            for (std::size_t c = 0; c < 3; ++c)
                if (channels >> c & 1) tracks.emplace_back(nodes_[n]->name + kProperty[c], clip, i * 3 + c);
        }
        return true;
    }

    // loadAnimation: one track per channel (per morph-target mesh for weights), named
    // `<node name>.<property>`; a channel without a target node is skipped.
    std::shared_ptr<AnimationClip> loadAnimation(std::size_t index, const Value* def) {
        const cgltf_animation& animation = data_.animations[index];
        std::vector<KeyframeTrack> tracks;
        if (const Value* packed = member(member(def, "extensions"), kPackedAnimation))
            if (!packedTracks(index, *packed, tracks)) return nullptr;
        for (std::size_t c = 0; c < animation.channels_count; ++c) {
            const cgltf_animation_channel& channel = animation.channels[c];
            if (!channel.target_node) continue;
            const std::size_t n = channel.target_node - data_.nodes;
            if (n >= nodes_.size() || !nodes_[n]) continue;
            Object3D& node = *nodes_[n];
            const cgltf_animation_sampler& sampler = *channel.sampler;
            if (sampler.interpolation == cgltf_interpolation_type_cubic_spline) {
                refuse("TN_NATIVE_GLTF_CUBICSPLINE_UNSUPPORTED animation " + std::to_string(index));
                return nullptr;
            }
            const Interpolation interpolation =
                sampler.interpolation == cgltf_interpolation_type_step ? Interpolation::Discrete : Interpolation::Linear;
            std::vector<double> times, values;
            Scalar inputScalar = Scalar::F32, outputScalar = Scalar::F32;
            if (!rawValues(*sampler.input, times, inputScalar) || !rawValues(*sampler.output, values, outputScalar))
                return nullptr;
            // _getArrayFromAccessor: normalized output is the raw value times getNormalizedComponentScale
            // (1/127, 1/255, 1/32767, 1/65535), not BufferAttribute's clamped division.
            const cgltf_accessor& raw = *sampler.output;
            const double scale = !raw.normalized                                      ? 1.0
                                 : raw.component_type == cgltf_component_type_r_8    ? 1.0 / 127
                                 : raw.component_type == cgltf_component_type_r_8u   ? 1.0 / 255
                                 : raw.component_type == cgltf_component_type_r_16   ? 1.0 / 32767
                                                                                     : 1.0 / 65535;
            if (raw.normalized)
                for (double& value : values) value *= scale;
            std::string property;
            TrackType type;
            std::vector<std::string> targets;
            switch (channel.target_path) {
                case cgltf_animation_path_type_translation: property = "position"; type = TrackType::Vector; break;
                case cgltf_animation_path_type_rotation: property = "quaternion"; type = TrackType::Quaternion; break;
                case cgltf_animation_path_type_scale: property = "scale"; type = TrackType::Vector; break;
                case cgltf_animation_path_type_weights: property = "morphTargetInfluences"; type = TrackType::Number; break;
                default:
                    refuse("TN_NATIVE_GLTF_ANIMATION_PATH_UNSUPPORTED animation " + std::to_string(index));
                    return nullptr;
            }
            if (channel.target_path == cgltf_animation_path_type_weights) {
                auto collect = [&](Object3D& object) {
                    auto* mesh = dynamic_cast<Mesh*>(&object);
                    if (mesh && !mesh->morphTargetInfluences.empty()) targets.push_back(object.name);
                };
                collect(node);
                if (dynamic_cast<Group*>(&node))
                    for (Object3D* child : node.children) collect(*child);
            } else {
                targets.push_back(node.name);
            }
            for (const std::string& target : targets) {
                if (target.empty()) {
                    refuse("TN_NATIVE_GLTF_ANIMATION_TARGET_UNNAMED node " + std::to_string(n)); // three uses the uuid
                    return nullptr;
                }
                tracks.emplace_back(target + "." + property, type, times, values, interpolation);
            }
        }
        const std::string name = truthyName(member(def, "name")) ? text(member(def, "name")) : "animation_" + std::to_string(index);
        return std::make_shared<AnimationClip>(name, -1, std::move(tracks));
    }

    const cgltf_data& data_;
    const Value& json_;
    const LoadOptions& options_;
    std::string error_;
    std::set<std::string> used_;  // extensionsUsed: the plugins GLTFLoader registers by that list
    std::vector<bool> bones_, skinnedMesh_;
    std::map<std::string, int> namesUsed_;
    std::vector<std::shared_ptr<Object3D>> nodes_;
    std::map<const Object3D*, std::string> nodeNames_;
    std::vector<MeshUse> uses_;
    std::map<const cgltf_accessor*, std::shared_ptr<BufferAttribute>> accessors_;
    std::map<std::string, std::shared_ptr<BufferGeometry>> geometries_;
    std::map<std::size_t, std::shared_ptr<Camera>> cameras_;
    std::map<std::size_t, std::size_t> cameraUses_, lightUses_;
    std::map<std::size_t, std::string> lightNames_;
    std::map<long, std::shared_ptr<Material>> materials_;
    std::map<std::string, std::shared_ptr<Material>> finalMaterials_;
    std::map<std::size_t, std::shared_ptr<Texture>> textures_;
    std::map<int, std::string> imageKeys_;      // sharedImageKey by glTF image index
    std::map<int, std::shared_ptr<const ExternalImage>> hostImages_;
    std::map<const cgltf_buffer_view*, DecodedView> decodedViews_;  // meshopt views, decoded once
    std::map<int, TextureSource> predecoded_;  // predecodeImages' pixels by glTF image index, until a texture takes them
};

} // namespace

std::shared_ptr<TextureSource> findCookedImage(std::string_view uri) {
    const auto key = cookedImageKey(uri);
    return key.empty() ? nullptr : decodedUriImage(key);
}

namespace {
bool alignedView(const cgltf_buffer_view* view, cgltf_size offset, cgltf_size componentSize) {
    if (!view || componentSize == 0) return true;
    // A view with no data of its own is a meshopt fallback placeholder: its offset addresses nothing,
    // and the bytes it stands in for are decoded into a fresh, aligned buffer (TN_NATIVE_GLTF_MESHOPT).
    if (!view->buffer || !view->buffer->data) return view->stride % componentSize == 0;
    return (view->offset + offset) % componentSize == 0 && view->stride % componentSize == 0;
}
bool aligned(const cgltf_data& data) {
    for (cgltf_size i = 0; i < data.accessors_count; ++i) {
        const cgltf_accessor& a = data.accessors[i];
        if (!alignedView(a.buffer_view, a.offset, cgltf_component_size(a.component_type))) return false;
        if (a.is_sparse &&
            (!alignedView(a.sparse.indices_buffer_view, a.sparse.indices_byte_offset,
                          cgltf_component_size(a.sparse.indices_component_type)) ||
             !alignedView(a.sparse.values_buffer_view, a.sparse.values_byte_offset, cgltf_component_size(a.component_type))))
            return false;
    }
    return true;
}

// A part with no vertex and no index, as a simplifier can leave it. There is nothing in it to read out of bounds.
bool emptyPart(const cgltf_primitive& part) {
    const auto none = [](const cgltf_attribute* attributes, cgltf_size count) {
        return std::all_of(attributes, attributes + count, [](const auto& a) { return a.data && !a.data->count; });
    };
    return part.attributes_count && !part.mappings_count && none(part.attributes, part.attributes_count) &&
           (!part.indices || !part.indices->count) &&
           std::all_of(part.targets, part.targets + part.targets_count,
                       [&](const auto& target) { return none(target.attributes, target.attributes_count); });
}

// cgltf refuses a whole file for one empty part, and three loads that part as an empty mesh. So cgltf checks the other
// parts, and each mesh then gets its list back in the file's order.
bool valid(cgltf_data& data) {
    // cgltf reads the last item of an accessor for its size, and item -1 of an empty one is out of any view.
    for (cgltf_size i = 0; i < data.accessors_count; ++i)
        if (auto& a = data.accessors[i]; !a.count && !a.is_sparse) a.buffer_view = nullptr;
    std::vector<std::pair<cgltf_mesh*, std::vector<cgltf_primitive>>> whole;
    for (cgltf_size i = 0; i < data.meshes_count; ++i) {
        cgltf_mesh& mesh = data.meshes[i];
        const auto parts = mesh.primitives, end = parts + mesh.primitives_count;
        if (std::none_of(parts, end, emptyPart)) continue;
        whole.emplace_back(&mesh, std::vector<cgltf_primitive>(parts, end));
        mesh.primitives_count = std::remove_if(parts, end, emptyPart) - parts;
    }
    const bool ok = cgltf_validate(&data) == cgltf_result_success;
    for (auto& [mesh, parts] : whole) {
        std::copy(parts.begin(), parts.end(), mesh->primitives);
        mesh->primitives_count = parts.size();
    }
    return ok;
}
} // namespace

LoadResult load(std::span<const uint8_t> bytes, const LoadOptions& hostOptions) {
    LoadResult result;
    cgltf_options options{};
    cgltf_data* data = nullptr;
    if (cgltf_parse(&options, bytes.data(), bytes.size(), &data) != cgltf_result_success) {
        result.error = "TN_NATIVE_GLTF_PARSE_FAILED";
        return result;
    }
    const std::unique_ptr<cgltf_data, decltype(&cgltf_free)> parsed(data, cgltf_free);
    if (hostOptions.readUri) {
        for (cgltf_size i = 0; i < data->buffers_count; ++i) {
            auto& buffer = data->buffers[i];
            if (!buffer.uri || std::strncmp(buffer.uri, "data:", 5) == 0) continue;
            std::string uri(buffer.uri);
            uri.resize(cgltf_decode_uri(uri.data()));
            const auto bytes = hostOptions.readUri(uri);
            if (bytes.empty() || bytes.size() < buffer.size) {
                result.error = "TN_NATIVE_GLTF_BUFFER_MISSING an external or unreadable buffer";
                return result;
            }
            // Packaged entries can be unaligned. cgltf validates indices through typed pointers.
            buffer.data = data->memory.alloc_func(data->memory.user_data, buffer.size);
            if (!buffer.data) {
                result.error = "TN_NATIVE_GLTF_BUFFER_MISSING unable to allocate external buffer";
                return result;
            }
            buffer.data_free_method = cgltf_data_free_method_memory_free;
            std::memcpy(buffer.data, bytes.data(), buffer.size);
        }
    }
    if (cgltf_load_buffers(&options, data, nullptr) != cgltf_result_success) {
        result.error = "TN_NATIVE_GLTF_BUFFER_MISSING an external or unreadable buffer";
        return result;
    }
    // glTF 2.0 requires an accessor's offset and stride to be multiples of its component size; three
    // fails on such a file too (a typed array cannot start there). Checked before cgltf_validate,
    // whose index-bound pass reads index data through an aligned cast.
    if (!aligned(*data)) {
        result.error = "TN_NATIVE_GLTF_ACCESSOR_INVALID misaligned accessor";
        return result;
    }
    if (!valid(*data)) {
        result.error = "TN_NATIVE_GLTF_INVALID";
        return result;
    }
    json::Value json;
    json::Error error;
    if (!json::parse(std::string_view(data->json, data->json_size), json, error)) {
        result.error = "TN_NATIVE_GLTF_PARSE_FAILED json";
        return result;
    }
    return Builder(*data, json, hostOptions).run();
}

} // namespace tn::engine::gltf
