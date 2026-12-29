#include "engine/foundation/waste_counters.h"
#include "engine/foundation/flags.h"
#include "engine/foundation/ThreeConstants.h"
#include "engine/scene/raycaster.h"
#include "engine/scene/light_walk.h"
#include "engine/foundation/prefetch.h"
#include "render_database.h"
#include "engine/renderer/reflection_pass.h"
#include "engine/renderer/reflector.h"

#include "engine/animation/skinning/skeleton.h"
#include "engine/renderer/projection/plan.h"
#include "engine/renderer/shadows/virtual/atlas.h"
#include "engine/renderer/shadows/shadow_lod_auto.h"
#include "engine/renderer/texture_copy.h"

#include <algorithm>
#include <stdexcept>
#include <unordered_set>
#include <type_traits>
#include <functional>
#include <cmath>
#include <chrono>
#include <limits>
#include <bit>
#include <typeinfo>
#include "engine/scene/geometries.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>

namespace tn::engine {

namespace {

// three's geometry.setIndirect (PRD-857), read every frame: a GPU world scene points a geometry at its key's
// record after the mesh is built, and points it at a grown buffer when the scene resizes.
void indirectOf(const Mesh& mesh, DrawItem& d, std::shared_ptr<BufferStore>& keep) {
    const BufferGeometry* geometry = mesh.geometry.get();
    if (geometry && geometry->indirect) keep = geometry->indirect->store;
    else keep.reset();
    d.indirect = keep.get();
    d.indirectOffset = d.indirect ? geometry->indirectOffset : IndirectOffset{};
}

uint64_t matrixWorldHash(const std::array<double, 16>& m) {
    uint64_t h = 14695981039346656037ull;
    for (double e : m) h = (h ^ std::bit_cast<uint64_t>(e)) * 1099511628211ull;
    return h;
}

// What a material's node graphs read from outside the material: the texture pmremTexture
// prefilters and the reflectors a reflector() node samples. One pmrem source per material: a second,
// different one is refused rather than silently sharing the first one's. Reflectors are a list, as
// three gives each ReflectorNode its own render target, so a material may sample two mirrors.
/** The least and greatest size of the numbers in a constant, or zero least for anything else. */
std::pair<double, double> constantSpan(const shader::graph::Node& node) {
    using shader::graph::Kind;
    if (!node) return {};
    if (node->kind == Kind::Constant) {
        const double value = node->type.scalar == shader::Type::Scalar::I32 ? double(int32_t(node->bits))
                                                                             : double(std::bit_cast<float>(uint32_t(node->bits)));
        return {std::abs(value), std::abs(value)};
    }
    if ((node->kind != Kind::Join && node->kind != Kind::Convert) || node->args.empty()) return {};
    std::pair<double, double> span{INFINITY, 0};
    for (const auto& part : node->args) {
        const auto [least, most] = constantSpan(part);
        span = {std::min(span.first, least), std::max(span.second, most)};
    }
    return span;
}
bool isConstant(const shader::graph::Node& node) {
    using shader::graph::Kind;
    return node && (node->kind == Kind::Constant || ((node->kind == Kind::Join || node->kind == Kind::Convert) && !node->args.empty() &&
                                                     std::all_of(node->args.begin(), node->args.end(), isConstant)));
}
/** How fast a coordinate moves against the mesh's own uv: the least factor of its two lanes, and zero when unknown. */
double uvRate(const shader::graph::Node& node) {
    using shader::graph::BinOp;
    using shader::graph::Kind;
    if (!node) return 0;
    if (node->kind == Kind::Attribute) return node->name == "uv" ? 1 : 0;
    if (node->kind != Kind::Binary || node->args.size() != 2) return 0;
    const auto& [a, b] = std::tie(node->args[0], node->args[1]);
    const bool right = isConstant(b);
    if (!right && !isConstant(a)) return 0;
    const auto& moving = right ? a : b;
    switch (node->binary) {
        case BinOp::Add: case BinOp::Sub: return uvRate(moving);
        case BinOp::Mul: return uvRate(moving) * constantSpan(right ? b : a).first;
        case BinOp::Div: { const double most = constantSpan(b).second; return right && most > 0 ? uvRate(a) / most : 0; }
        default: return 0;
    }
}

struct GraphFind {
    const Texture* texture = nullptr;
    std::vector<double> rates;  // uvRate of each texture's slowest sample; 0 keeps it whole
    std::unordered_map<std::string, double> rateOf;
    std::vector<std::pair<std::string, std::shared_ptr<const void>>> reflectors;  // by binding name
    std::vector<shader::graph::Node> textureNodes;
    std::vector<std::pair<std::string, const Texture*>> textures;  // texture(object) samples, by binding
    std::vector<std::pair<std::string, const BufferAttribute*>> storages;  // storage(attribute) reads, by binding
};

GraphFind findGraphSources(const Material& material) {
    GraphFind found;
    std::unordered_set<const shader::graph::NodeData*> seen;
    const std::function<void(const shader::graph::Node&)> visit = [&](const shader::graph::Node& node) {
        if (!node || !seen.insert(node.get()).second) return;
        // A filtered read at the uv may lose the levels it cannot show; a texel read, a size read, a shader of the
        // author's own or an explicit level names the levels themselves.
        const auto rate = [&](const std::string& name, double value) {
            const auto [entry, fresh] = found.rateOf.try_emplace(name, value);
            if (!fresh) entry->second = std::min(entry->second, value);
        };
        using shader::graph::Kind;
        if (node->kind == Kind::Texture) rate(node->name, node->args.size() == 1 ? uvRate(node->args[0]) : 0);
        else if (node->kind == Kind::TextureSize || node->kind == Kind::TextureLoad || node->kind == Kind::StorageTexture) rate(node->name, 0);
        else if (node->kind == Kind::WgslCall)
            for (const auto& arg : node->args)
                if (arg && !arg->name.empty()) rate(arg->name, 0);
        if (node->kind == shader::graph::Kind::Pmrem) {
            const auto* texture = static_cast<const Texture*>(node->object.get());
            if (found.texture && found.texture != texture)
                throw std::runtime_error("TN_NATIVE_PMREM_UNSUPPORTED: one material samples two pmremTexture sources");
            found.texture = texture;
        } else if ((node->kind == shader::graph::Kind::Texture || node->kind == shader::graph::Kind::StorageTexture) && node->textureObject()) {
            const auto* texture = static_cast<const Texture*>(node->textureObject().get());
            const auto same = std::find_if(found.textures.begin(), found.textures.end(),
                                           [&](const auto& entry) { return entry.first == node->name; });
            if (same == found.textures.end())
                { found.textures.emplace_back(node->name, texture); found.textureNodes.push_back(node); }
            // Nodes over one texture share its binding (tsl_call.cpp "texture"); a `.value` that moved only one of
            // them cannot be drawn from that one binding.
            else if (same->second != texture)
                throw std::runtime_error("TN_NATIVE_TEXTURE_VALUE_SHARED: " + node->name +
                                         " is sampled by two nodes that now hold different textures; give each its own texture()");
        } else if (node->kind == shader::graph::Kind::StorageElement && node->object) {
            if (std::none_of(found.storages.begin(), found.storages.end(),
                             [&](const auto& entry) { return entry.first == node->name; }))
                found.storages.emplace_back(node->name, static_cast<const BufferAttribute*>(node->object.get()));
        } else if (node->kind == shader::graph::Kind::Reflector) {
            // Each mirror has its own binding name and its own pass; two nodes over one mirror share both.
            if (std::none_of(found.reflectors.begin(), found.reflectors.end(),
                             [&](const auto& entry) { return entry.first == node->name; }))
                found.reflectors.emplace_back(node->name, node->object);
        }
        for (const auto* list : {&node->args, &node->body, &node->otherwise})
            for (const auto& child : *list) visit(child);
    };
    material.nodes.forEachGraph(visit);
    for (const auto& [name, texture] : found.textures) found.rates.push_back(found.rateOf[name]);
    return found;
}

// ReflectorBaseNode.updateBefore's camera: `virtualCamera` mirrored through the target's plane, with
// the projection's near plane replaced by the mirror (Lengyel's oblique clip). False when the
// mirror faces away from the camera, where three draws nothing.
bool poseReflection(const Reflector& reflector, const Camera& camera, PerspectiveCamera& virtualCamera) {
    const Matrix4& targetWorld = reflector.target->matrixWorld;
    Vector3 reflectorPosition, cameraPosition, normal(0, 0, 1), view, lookAt(0, 0, -1), target;
    reflectorPosition.setFromMatrixPosition(targetWorld);
    cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    Matrix4 rotation;
    rotation.extractRotation(targetWorld);
    normal.applyMatrix4(rotation);
    view.subVectors(reflectorPosition, cameraPosition);
    if (view.dot(normal) > 0) return false;
    view.reflect(normal).negate();
    view.add(reflectorPosition);
    rotation.extractRotation(camera.matrixWorld);
    lookAt.applyMatrix4(rotation);
    lookAt.add(cameraPosition);
    target.subVectors(reflectorPosition, lookAt);
    target.reflect(normal).negate();
    target.add(reflectorPosition);

    virtualCamera.coordinateSystem = camera.coordinateSystem;
    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0);
    virtualCamera.up.applyMatrix4(rotation);
    virtualCamera.up.reflect(normal);
    virtualCamera.lookAt(target);
    if (const auto* perspective = dynamic_cast<const PerspectiveCamera*>(&camera)) {
        virtualCamera.near = perspective->near;
        virtualCamera.far = perspective->far;
    }
    virtualCamera.updateMatrixWorld();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    Plane plane;
    plane.setFromNormalAndCoplanarPoint(normal, reflectorPosition);
    plane.applyMatrix4(virtualCamera.matrixWorldInverse);
    Vector4 clip(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    auto& e = virtualCamera.projectionMatrix.elements;
    const Vector4 q((std::copysign(1.0, clip.x) * (clip.x != 0) + e[8]) / e[0],
                    (std::copysign(1.0, clip.y) * (clip.y != 0) + e[9]) / e[5], -1.0, (1.0 + e[10]) / e[14]);
    clip.multiplyScalar(1.0 / (clip.x * q.x + clip.y * q.y + clip.z * q.z + clip.w * q.w));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = camera.coordinateSystem == CoordinateSystem::WebGPU ? clip.z : clip.z + 1.0;
    e[14] = clip.w;
    virtualCamera.projectionMatrixInverse.copy(virtualCamera.projectionMatrix).invert();
    return true;
}

Matrix toArray(const Matrix4& m) {
    Matrix out{};
    for (int i = 0; i < 16; ++i)
        out[i] = m.elements[i];
    return out;
}

std::array<double, 3> scaled(const Color& c, double s) { return {c.r * s, c.g * s, c.b * s}; }

std::array<double, 3> worldPosition(const Object3D& o) {
    return {o.matrixWorld.elements[12], o.matrixWorld.elements[13], o.matrixWorld.elements[14]};
}

std::array<double, 3> normalized(std::array<double, 3> v) {
    const double l = std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    return l > 0 ? std::array<double, 3>{v[0] / l, v[1] / l, v[2] / l} : v;
}

constexpr double kRadToDeg = 180 / 3.141592653589793; // MathUtils.RAD2DEG
// A transparent DoubleSide draw's BackSide pass keys its GPU record apart from its FrontSide pass.
constexpr uint64_t kBackSidePassKey = uint64_t(1) << 62;

// LightShadow.updateMatrices in three's WebGPU coordinate system: the shadow camera stands at the
// light, looks at the target, and `matrix` is the uv/depth bias matrix times its projection-view.
DirectLight::Shadow shadowOf(LightShadow& shadow, const std::array<double, 3>& from, const std::array<double, 3>& to,
                             uint32_t layersMask, Frustum* frustum = nullptr) {
    Camera& camera = *shadow.camera;
    if (camera.coordinateSystem != CoordinateSystem::WebGPU) camera.coordinateSystem = CoordinateSystem::WebGPU;
    if (auto* o = dynamic_cast<OrthographicCamera*>(&camera)) o->updateProjectionMatrix();
    if (auto* p = dynamic_cast<PerspectiveCamera*>(&camera)) p->updateProjectionMatrix();
    camera.position.set(from[0], from[1], from[2]);
    camera.lookAt(Vector3(to[0], to[1], to[2]));
    camera.updateMatrixWorld();
    Matrix4 projScreen;
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (frustum) frustum->setFromProjectionMatrix(projScreen, CoordinateSystem::WebGPU, false);
    Matrix4 matrix;
    matrix.set(0.5, 0.0, 0.0, 0.5, 0.0, 0.5, 0.0, 0.5, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0);
    matrix.multiply(projScreen);
    DirectLight::Shadow out;
    out.view = toArray(camera.matrixWorldInverse);
    out.projection = toArray(camera.projectionMatrix);
    out.matrix = toArray(matrix);
    out.virtualShadow = shadow.virtualShadow;
    out.sourceAngleFilter = shadow.sourceAngleFilter;
    out.sourceRadiusFilter = shadow.sourceRadiusFilter;
    out.bias = shadow.bias;
    out.normalBias = shadow.normalBias;
    out.radius = shadow.radius;
    out.intensity = shadow.intensity;
    out.width = static_cast<uint32_t>(shadow.mapSize.x);
    out.height = static_cast<uint32_t>(shadow.mapSize.y);
    out.layersMask = layersMask;
    // A spot map is perspective: its depth turns back into a distance for the source-radius filter.
    if (const auto* perspective = dynamic_cast<const PerspectiveCamera*>(&camera)) {
        out.near = perspective->near;
        out.far = perspective->far;
        out.tanHalfFov = 1.0 / camera.projectionMatrix.elements[5];
    }
    return out;
}

// PointShadowNode.renderShadow in WebGPU: the camera at the light, far = distance || far, turned to
// each face in _cubeDirectionsWebGPU with _cubeUpsWebGPU; shadow.matrix is the translation to the light.
DirectLight::Shadow pointShadowOf(LightShadow& shadow, const std::array<double, 3>& at, double distance,
                                  uint32_t layersMask) {
    static const double kDirections[6][3] = {{1, 0, 0}, {-1, 0, 0}, {0, -1, 0}, {0, 1, 0}, {0, 0, 1}, {0, 0, -1}};
    static const double kUps[6][3] = {{0, -1, 0}, {0, -1, 0}, {0, 0, -1}, {0, 0, 1}, {0, -1, 0}, {0, -1, 0}};
    auto& camera = static_cast<PerspectiveCamera&>(*shadow.camera);
    camera.coordinateSystem = CoordinateSystem::WebGPU;
    if (distance != 0) camera.far = distance;
    camera.updateProjectionMatrix();
    DirectLight::Shadow out;
    for (int face = 0; face < 6; ++face) {
        camera.position.set(at[0], at[1], at[2]);
        camera.up.set(kUps[face][0], kUps[face][1], kUps[face][2]);
        camera.lookAt(Vector3(at[0] + kDirections[face][0], at[1] + kDirections[face][1], at[2] + kDirections[face][2]));
        camera.updateMatrixWorld();
        out.faceViews[face] = toArray(camera.matrixWorldInverse);
    }
    Matrix4 matrix;
    matrix.makeTranslation(-at[0], -at[1], -at[2]);
    out.cube = true;
    out.view = out.faceViews[0];
    out.projection = toArray(camera.projectionMatrix);
    out.matrix = toArray(matrix);
    out.virtualShadow = shadow.virtualShadow;
    out.sourceAngleFilter = shadow.sourceAngleFilter;
    out.sourceRadiusFilter = shadow.sourceRadiusFilter;
    out.bias = shadow.bias;
    out.normalBias = shadow.normalBias;
    out.radius = shadow.radius;
    out.intensity = shadow.intensity;
    out.width = out.height = static_cast<uint32_t>(shadow.mapSize.x);
    out.near = camera.near;
    out.far = camera.far;
    out.layersMask = layersMask;
    return out;
}

uint32_t effectiveShadowLayersMask(const Camera& shadowCamera, const Camera& mainCamera) {
    const uint32_t shadowMask = Layers::bits(shadowCamera.layers().mask);
    return (shadowMask & 0xFFFFFFFEu) == 0 ? Layers::bits(mainCamera.layers().mask) : shadowMask;
}

/** How many PbrMaps a material reads: Standard its four, Physical also its specular, clearcoat and anisotropy maps, others none. */
int pbrMapsRead(const Material& material) {
    return material.type == MaterialType::Physical ? shader::kPbrMapCount
           : material.type == MaterialType::Standard ? shader::kStandardPbrMapCount : 0;
}

/** The decoded PbrMaps a standard or physical material reads; none for any other type (refused above). */
std::array<const Texture*, shader::kPbrMapCount> pbrMapsOf(const Material& material) {
    std::array<const Texture*, shader::kPbrMapCount> maps{};
    for (int k = 0; k < pbrMapsRead(material); ++k) {
        const auto found = material.maps.find(shader::kPbrMapNames[k]);
        if (found != material.maps.end() && found->second && found->second->sampleable()) maps[k] = found->second.get();
    }
    return maps;
}

MaterialKind kindOf(MaterialType type) {
    switch (type) {
    case MaterialType::Basic:
        return MaterialKind::Basic;
    case MaterialType::Lambert:
        return MaterialKind::Lambert;
    case MaterialType::Phong:
        return MaterialKind::Phong;
    case MaterialType::Physical:
        return MaterialKind::Physical;
    default:
        return MaterialKind::Standard;
    }
}

// three's MRT (MRTNode.setup): the material's mrtNode output named after the attachment this database draws is written
// there as it is (no setupOutput), so it becomes the draw's fragmentNode. An attachment the mrt() does not name keeps the
// material's own output when it is the target's first texture, and is written zero otherwise.
// ponytail: each attachment is a scene draw of its own (render_target_pass.cpp), N draws for N textures; one pass with
// N colour attachments when an MRT pass costs a frame.
void resolveMrt(shader::MaterialNodes& nodes, const std::string& name, bool primary) {
    if (nodes.mrt.empty()) return;
    for (const auto& slot : nodes.mrt)
        if (slot.name == name) { nodes.fragmentNode = slot.node; return; }
    if (!primary) nodes.fragmentNode = shader::graph::vec4({shader::graph::float_(0.0), shader::graph::float_(0.0),
                                                            shader::graph::float_(0.0), shader::graph::float_(0.0)});
}

// The maps of a physical layer the standard program does not draw (glTF sheen, transmission, iridescence).
bool isApproximatedLayerMap(const std::string& slot) {
    return slot == "sheenColorMap" || slot == "sheenRoughnessMap" || slot == "transmissionMap" ||
           slot == "iridescenceMap" || slot == "iridescenceThicknessMap";
}

shader::StandardMaterial paramsOf(const Material& m) {
    shader::StandardMaterial p;
    p.color = {float(m.color.r), float(m.color.g), float(m.color.b)};
    p.opacity = float(m.opacity);
    p.alphaTest = float(m.alphaTest);
    p.maxPositionOffset = m.maxPositionOffset;
    p.alphaHash = m.alphaHash;
    p.lights = m.lights;
    p.alphaToCoverage = m.alphaToCoverage;
    p.depthPrepass = m.depthPrepass;
    p.roughness = float(m.roughness);
    p.metalness = float(m.metalness);
    p.envMapIntensity = float(m.envMapIntensity);
    p.emissive = {float(m.emissive.r), float(m.emissive.g), float(m.emissive.b)};
    p.emissiveIntensity = float(m.emissiveIntensity);
    p.specular = {float(m.specular.r), float(m.specular.g), float(m.specular.b)};
    p.shininess = float(m.shininess);
    p.combine = shader::litCombine(m.combine);
    p.reflectivity = float(m.reflectivity);
    p.ior = float(m.ior);
    p.specularIntensity = float(m.specularIntensity);
    p.specularColor = {float(m.specularColor.r), float(m.specularColor.g), float(m.specularColor.b)};
    p.subsurfaceColor = {float(m.subsurfaceColor.r), float(m.subsurfaceColor.g), float(m.subsurfaceColor.b)};
    p.clearcoat = float(m.clearcoat);
    p.clearcoatRoughness = float(m.clearcoatRoughness);
    p.bumpScale = float(m.bumpScale);
    p.clearcoatNormalScale = {float(m.clearcoatNormalScale.x), float(m.clearcoatNormalScale.y)};
    p.sheen = float(m.sheen);
    p.transmission = float(m.transmission);
    p.iridescence = float(m.iridescence);
    p.anisotropy = float(m.anisotropy);
    p.anisotropyRotation = float(m.anisotropyRotation);
    p.dispersion = float(m.dispersion);
    return p;
}

// Every field refresh()'s material half copies, as one value. uniformHash is the batch path's signature: all of
// it but the base colour, which travels per instance. These are the fields that signature leaves out and the
// sampleability of each map (which decides whether a map is bound, and moves with no version bump at all).
std::size_t materialSignature(const Material& m) {
    std::size_t h = projection::detail::uniformHash(m);
    const auto mix = [&h](uint64_t v) { h = (h ^ v) * 0x9e3779b1u; };
    for (double v : {m.color.r, m.color.g, m.color.b, m.subsurfaceColor.r, m.subsurfaceColor.g, m.subsurfaceColor.b}) {
        const auto bits = std::bit_cast<uint64_t>(v == 0 ? 0.0 : v);  // +0 and -0 draw the same
        mix(bits ^ (bits >> 32));
    }
    mix(static_cast<uint64_t>(m.blending));
    mix(m.blendFactors());
    mix(m.shadowSide ? 1 + static_cast<uint64_t>(*m.shadowSide) : 0);
    // Sorted by slot name (a std::map): a renamed slot moves uniformHash, so only the bit can change here.
    for (const auto& entry : m.maps) mix(entry.second && entry.second->sampleable() ? 1 : 0);
    return h;
}

// three draws geometry.instanceCount instances. Per-instance attributes cap it (WebGPU refuses a draw past a
// vertex buffer); a geometry with none (core's projection-skinned reads a storage palette by instanceIndex)
// draws instanceCount as set. ponytail: Infinity with none draws once.
uint32_t instanceCountOf(const BufferGeometry& geometry) {
    uint64_t held = std::numeric_limits<uint64_t>::max();
    for (const auto& [name, attribute] : geometry.attributes) {
        if (!attribute || name == "position" || name == "normal" || name == "uv" || name == "color" ||
            name == "skinIndex" || name == "skinWeight")
            continue;
        if (attribute->perInstance) held = std::min(held, attribute->count());
    }
    double count = geometry.instanceCount;
    if (held != std::numeric_limits<uint64_t>::max()) count = std::min(count, double(held));
    else if (!std::isfinite(count)) count = 1;
    return static_cast<uint32_t>(std::min(count, double(std::numeric_limits<uint32_t>::max())));
}

BufferStore* store(const BufferGeometry& g, const char* name) {
    const auto it = g.attributes.find(name);
    return it == g.attributes.end() || !it->second ? nullptr : it->second->store.get();
}

} // namespace


// The renderer binds position, normal, uv and skin weights as float32. glTF stores quantized models
// with normalized 8/16-bit attributes (GLTFExporter writes int8 normals, WEIGHTS_0 is unsigned byte
// in most files): they reach the shader as a dequantized float32 copy, kept while the source is unchanged.
// three's vertexColors: a material that asks for them reads the geometry's `color` attribute (3 or 4
// components); without the attribute three draws the plain colour, and so does this. A TSL
// attribute("color") reads the attribute whatever vertexColors says, so the store is kept either way.
void RenderDatabase::vertexColorsOf(const BufferGeometry& geometry, const Material& material, DrawItem& d) {
    d.colors = nullptr;
    d.colorSize = 0;
    const auto it = geometry.attributes.find("color");
    if (it == geometry.attributes.end() || !it->second) return;
    d.colors = floatStore(geometry, "color");
    if (!material.vertexColors) return;
    if (it->second->itemSize != 3 && it->second->itemSize != 4)
        throw std::runtime_error("TN_NATIVE_VERTEX_COLORS_UNSUPPORTED: a color attribute of " +
                                 std::to_string(it->second->itemSize) + " components");
    d.colorSize = static_cast<uint8_t>(it->second->itemSize);
}

// The geometry's attributes beyond the ones the programs name (a TSL attribute() reads them), and an
// InstancedBufferGeometry's instance count: instanceCount, at most what its per-instance attributes
// hold, as three's WebGL backend clamps it (_maxInstanceCount).
// A skinned mesh feeds skinIndex and skinWeight to three's skinning(); on any other mesh they are ordinary
// attributes a TSL attribute() reads (procedural-animals' DQS skin), so they join the list as float copies.
void RenderDatabase::geometryInputsOf(const BufferGeometry& geometry, DrawItem& d, bool skinned) {
    d.drawRange = geometry.drawRange;
    d.geometryBox = geometry.boundingBox ? std::optional<Box3>(*geometry.boundingBox) : std::nullopt;
    d.attributes->clear();
    for (const auto& [name, attribute] : geometry.attributes) {
        if (!attribute || name == "position" || name == "normal" || name == "uv" || name == "color" ||
            (skinned && (name == "skinIndex" || name == "skinWeight")))
            continue;
        d.attributes->push_back({name, floatStore(geometry, name.c_str()), attribute->perInstance});
    }
    if (geometry.instanced) d.instanceCount = instanceCountOf(geometry);
}

// three's render list keys a draw by the world position of its geometry's bounding-sphere centre
// (renderers/common/StandardDrawingPipeline.js:236-241), computing the sphere on the first frame that needs
// it, exactly as projectObject does. That is not the object's origin: a geometry whose vertices sit
// off-centre, such as a waterfall's arc, ranks the other way round, and the wrong transparent order draws
// the pale inner sheet over the outer one.
void RenderDatabase::sortCenterOf(const BufferGeometry& geometry, DrawItem& d) {
    const auto position = geometry.getAttribute("position");
    if (!position) return;  // no vertices to centre on: the object origin stays the key
    if (const Sphere* sphere = geometry.boundingSphere.get()) {  // already computed: one copy, no pass
        d.sortCenter = std::array<double, 3>{sphere->center.x, sphere->center.y, sphere->center.z};
        return;
    }
    // BufferGeometry.js:1074-1080: the sphere is centred on the box, so the box centre is the key. A material
    // edited every frame refreshes its draw every frame; the centre moves only with the vertices.
    if (geometry.sortCenterRevision_ != geometry.revision() || geometry.sortCenterVersion_ != position->version()) {
        Box3 box;
        Vector3 center;
        box.setFromBufferAttribute(*position);
        box.getCenter(center);
        geometry.sortCenter_ = {center.x, center.y, center.z};
        geometry.sortCenterRevision_ = geometry.revision();
        geometry.sortCenterVersion_ = position->version();
        ++projection::detail::sortCenterPassCount();
    }
    d.sortCenter = geometry.sortCenter_;
}

// three's polygonOffset as WebGPUPipelineUtils sets it: depthBias = units, slope scale = factor.
void RenderDatabase::depthBiasOf(const Material& material, DrawItem& d) {
    d.depthBias = material.polygonOffset ? static_cast<int32_t>(material.polygonOffsetUnits) : 0;
    d.depthBiasSlopeScale = material.polygonOffset ? static_cast<float>(material.polygonOffsetFactor) : 0.0f;
}

BufferStore* RenderDatabase::floatStore(const BufferGeometry& g, const char* name) {
    const auto it = g.attributes.find(name);
    return it == g.attributes.end() || !it->second ? nullptr : floatStore(*it->second);
}

BufferStore* RenderDatabase::floatStore(const BufferAttribute& attribute) {
    if (attribute.store->scalar() == Scalar::F32) return attribute.store.get();
    // Entries whose source is gone are dropped once the table doubles, so a scene that loads and
    // unloads geometry does not keep their copies.
    if (converted_.size() >= convertedSweepAt_) {
        for (auto entry = converted_.begin(); entry != converted_.end();)
            entry = entry->second.source.expired() ? converted_.erase(entry) : std::next(entry);
        convertedSweepAt_ = std::max<std::size_t>(64, converted_.size() * 2);
    }
    Converted& copy = converted_[&attribute];
    const auto source = copy.source.lock();
    if (!copy.store || copy.version != attribute.version() || source != attribute.store) {
        const std::vector<float> values = attribute.toFloats();
        const uint64_t items = values.size();
        // Written in place: records and draws hold this store's raw pointer until their geometry revision moves.
        if (!copy.store) copy.store = std::make_shared<BufferStore>(Scalar::F32, items);
        if (!copy.store->resize(items)) throw std::runtime_error("TN_NATIVE_CONVERTED_ATTRIBUTE_LEASED");
        copy.store->write(0, values.data(), values.size() * sizeof(float));
        copy.store->needsUpdate();
        copy.version = attribute.version();
        copy.source = attribute.store;
    }
    return copy.store.get();
}

const std::shared_ptr<RenderDatabase::AutoShadowLods>& RenderDatabase::sharedShadowLods() {
    static thread_local const auto lods = std::make_shared<AutoShadowLods>();
    return lods;
}

const shadows::ShadowLodChain* RenderDatabase::autoShadowLodFor(
    const std::shared_ptr<const BufferGeometry>& geometry,
    const BufferAttribute* skinIndex,
    const BufferAttribute* skinWeight) {
    if (!geometry || !geometry->index || !geometry->index->store || !geometry->drawRange.full() ||
        !geometry->morphPositions.empty() || geometry->index->count() < 6144) {
        return nullptr;
    }
    auto& [entries, sweepAt, builds] = *autoShadowLods_;
    if (entries.size() >= sweepAt) {
        for (auto it = entries.begin(); it != entries.end();)
            it = it->second[0].owner.expired() && it->second[1].owner.expired() ? entries.erase(it) : std::next(it);
        sweepAt = std::max<std::size_t>(64, entries.size() * 2);
    }
    const auto posAttr = geometry->getAttribute("position");
    const uint64_t rev = geometry->revision();
    const uint32_t idxVer = geometry->index->version();
    const uint32_t posVer = posAttr ? posAttr->version() : 0;
    const bool skinned = skinIndex != nullptr && skinWeight != nullptr;
    const uint32_t skinIdxVer = skinIndex ? skinIndex->version() : 0;
    const uint32_t skinWtVer = skinWeight ? skinWeight->version() : 0;

    AutoShadowLodEntry& entry = entries[geometry.get()][skinned];
    if (entry.owner.lock() != geometry || entry.revision != rev || entry.indexVersion != idxVer ||
        entry.posVersion != posVer ||
        (skinned && (entry.skinIndexVersion != skinIdxVer || entry.skinWeightVersion != skinWtVer))) {
        entry.edits = entry.owner.lock() == geometry ? entry.edits + 1 : 0;
        entry.owner = geometry;
        entry.revision = rev;
        entry.indexVersion = idxVer;
        entry.posVersion = posVer;
        entry.skinIndexVersion = skinIdxVer;
        entry.skinWeightVersion = skinWtVer;
        // A chain simplifies the whole mesh, milliseconds of the frame. One edit after the first build is a mesh being
        // set up; a second is one that deforms, and it casts with its full mesh from then on.
        // ponytail: a mesh edited twice and then at rest keeps the full mesh; count still frames if a game shows it.
        if (entry.edits > 1) {
            entry.chain = {};
        } else {
            if (betweenBuilds) betweenBuilds();
            ++builds;
            entry.chain = shadows::buildAutoShadowLodChain(*geometry, skinIndex, skinWeight);
        }
    }
    return entry.chain.rungs.empty() ? nullptr : &entry.chain;
}

RenderDatabase::Record* RenderDatabase::findRecord(const Object3D& object, bool insert) {
    constexpr uint64_t kIdSlots = uint64_t(1) << 20;  // ponytail: later ids keep the hash; a map if games pass it
    const uint64_t id = object.id();
    Record** slot = nullptr;
    if (id < kIdSlots) {
        if (id >= byId_.size()) byId_.resize(std::min(std::max(id + 1, uint64_t(byId_.size()) * 2), kIdSlots), nullptr);
        slot = &byId_[id];
        if (*slot) return *slot;
    }
    ++recordLookups_;
    Record* found = nullptr;
    if (insert) {
        found = &records_[&object];
    } else if (const auto it = records_.find(&object); it != records_.end()) {
        found = &it->second;
    }
    if (slot) *slot = found;
    if (slot && found) found->cacheId = id;
    return found;
}

namespace {

bool isLodShadowCarrier(const Mesh& mesh) {
    if (typeid(mesh) != typeid(InstancedMesh)) return false;
    const auto& inst = static_cast<const InstancedMesh&>(mesh);
    return inst.lodShadowGeometry && mesh.geometry && !mesh.geometry->drawRange.full() &&
           mesh.geometry->drawRange.count == 0;
}

} // namespace

RenderDatabase::Record& RenderDatabase::record(const Mesh& mesh, bool materialize) {
    return record(mesh, *findRecord(mesh, true), materialize);
}

RenderDatabase::Record& RenderDatabase::record(const Mesh& mesh, Record& r, bool materialize) {
    const Material* material = mesh.material.get();
    const bool lodCarrier = isLodShadowCarrier(mesh);
    const std::shared_ptr<BufferGeometry>& effectiveGeom =
        lodCarrier ? static_cast<const InstancedMesh&>(mesh).lodShadowGeometry : mesh.geometry;
    const uint64_t geometryRevision = effectiveGeom ? effectiveGeom->revision() : 0;
    const uint32_t materialVersion = material ? material->version() : 0;
    // Copies whose geometry bytes are equal draw from one of them (projection::contentClassOf), so their
    // buffers are the same stores and the batch passes below fold them into one instanced draw. A rig
    // keeps its own: the skinned lane groups by geometry identity, as core's does.
    const bool merges = effectiveGeom && typeid(mesh) != typeid(SkinnedMesh);
    const BufferGeometry* drawn = merges ? projection::contentClassOf(effectiveGeom).drawn : effectiveGeom.get();
    const bool cached = r.drawable && r.meshId == mesh.id() && r.geometry == effectiveGeom &&
                        r.geometryRevision == geometryRevision && r.material.get() == material &&
                        r.materialVersion == materialVersion && r.canonical.get() == drawn;
    auto& diagnostic = Material::diagnostics();
    if (!cached) {
        // Resetting the record can release the geometry this group or mesh shares its buffers with.
        auto canonical = merges ? projection::canonicalGeometry(effectiveGeom) : effectiveGeom;
        Material::DiagnosticTimer rebuildTimer(diagnostic.enabled, diagnostic.recordCpuNs);
        if (diagnostic.enabled) ++diagnostic.recordRebuilds;
        ++rebuilds_;
        const uint64_t cacheId = r.cacheId;
        const bool dirtyTracked = r.dirtyTracked;
        const bool dirtyGeomChanged = r.dirtyGeomChanged || (dirtyTracked && r.geometryRevision != geometryRevision);
        const uint32_t lastDR = r.lastDirtyRevision;
        const uint16_t lastDF = r.lastDirtyFrame16;
        const uint64_t lastMovedFrame = r.lastMovedFrame;
        const uint64_t trackedWorldHash = r.trackedWorldHash;
        const bool trackedWorldValid = r.trackedWorldValid;
        const uint8_t worldMoves = r.worldMoves;
        const bool lastDirtyCastShadow = r.lastDirtyCastShadow;
        const uint32_t lastDirtyLayers = r.lastDirtyLayers;
        r = Record{};
        r.cacheId = cacheId;
        r.dirtyTracked = dirtyTracked;
        r.dirtyGeomChanged = dirtyGeomChanged;
        r.lastDirtyRevision = lastDR;
        r.lastDirtyFrame16 = lastDF;
        r.lastMovedFrame = lastMovedFrame;
        r.trackedWorldHash = trackedWorldHash;
        r.trackedWorldValid = trackedWorldValid;
        r.worldMoves = worldMoves;
        r.lastDirtyCastShadow = lastDirtyCastShadow;
        r.lastDirtyLayers = lastDirtyLayers;
        r.meshId = mesh.id();
        r.geometry = effectiveGeom;
        r.canonical = std::move(canonical);
        r.geometryRevision = geometryRevision;
        r.material = mesh.material;
        r.materialVersion = materialVersion;
        if (!effectiveGeom || !material)
            return r;
        if (!material->unsupportedGraphs.empty()) {
            diagnostics_.push_back("TN_NATIVE_MATERIAL_UNSUPPORTED " + std::string(material->typeName()) +
                                   ": " + material->unsupportedGraphs.begin()->first);
            return r;
        }
        // An unported physical layer (sheen, transmission, iridescence, dispersion) is drawn as the plain PBR surface
        // under it, and named: the programs never read those fields. Skipping the mesh hid about 1 in 10
        // asset-library models, and a game whose subject was one showed only its background (2026-12-02).
        // ponytail: glass draws opaque; port transmission (a refraction pass) if games need see-through glass.
        const auto approximated = shader::unsupportedFeatures(paramsOf(*material));
        for (const std::string& u : approximated)
            diagnostics_.push_back("TN_NATIVE_MATERIAL_APPROXIMATED " + std::string(material->typeName()) + ": " + u +
                                   ", drawn as plain PBR");
        // A decoded map the standard program does not read is refused by name, never drawn without it.
        // (A placeholder with no image was already refused where models load.)
        for (const auto& [slot, texture] : material->maps) {
            // envMap is read through the PMREM path below (a sphere reflection capture sets it). The maps of an
            // approximated layer go with it.
            if (!texture || !texture->sampleable() || slot == "map" || slot == "normalMap" || slot == "envMap" ||
                (!approximated.empty() && isApproximatedLayerMap(slot)))
                continue;
            const auto pbr = std::find(std::begin(shader::kPbrMapNames), std::end(shader::kPbrMapNames), slot);
            if (pbr - std::begin(shader::kPbrMapNames) < pbrMapsRead(*material)) continue;
            diagnostics_.push_back("TN_NATIVE_MATERIAL_UNSUPPORTED " + std::string(material->typeName()) + ": " + slot +
                                   " is not read by the native standard program");
            return r;
        }
        if (const auto normal = material->maps.find("normalMap");
            normal != material->maps.end() && normal->second && normal->second->sampleable() &&
            !store(*r.canonical, "uv")) {
            diagnostics_.push_back("TN_NATIVE_MATERIAL_UNSUPPORTED " + std::string(material->typeName()) +
                                   ": normalMap needs a uv attribute (drawn without it)");
        }
        for (int k = 0; k < pbrMapsRead(*material); ++k)
            if (const auto map = material->maps.find(shader::kPbrMapNames[k]); map != material->maps.end() &&
                map->second && map->second->sampleable() && !store(*r.canonical, "uv"))
                diagnostics_.push_back("TN_NATIVE_MATERIAL_UNSUPPORTED " + std::string(material->typeName()) + ": " +
                                       shader::kPbrMapNames[k] + " needs a uv attribute (drawn without it)");
        const BufferGeometry& geometry = *r.canonical;
        r.buffers = {floatStore(geometry, "position"), floatStore(geometry, "normal"), floatStore(geometry, "uv"),
                     geometry.index ? geometry.index->store.get() : nullptr};
        for (const auto& [name, attribute] : {std::pair{"skinIndex", &r.skinIndex}, std::pair{"skinWeight", &r.skinWeight}})
            if (const auto it = geometry.attributes.find(name); it != geometry.attributes.end()) *attribute = it->second.get();
        // Match three's (0, 1, 0) fallback: geometry roughness still reads it when normalNode overrides lighting.
        // Flat shading instead derives its normals from position derivatives.
        if (!r.buffers[1] && r.buffers[0] && !material->flatShading && !material->nodes.fragmentNode &&
            kindOf(material->type) != MaterialKind::Basic) {
            r.zeroNormals = lastFallbackNormals_.lock();
            if (!r.zeroNormals || r.zeroNormals->count() != r.buffers[0]->count()) {
                r.zeroNormals = std::make_shared<BufferStore>(Scalar::F32, r.buffers[0]->count());
                std::vector<float> normals(r.buffers[0]->count(), 0);
                for (uint64_t i = 1; i < normals.size(); i += 3) normals[i] = 1;
                r.zeroNormals->write(0, normals.data(), normals.size() * sizeof(float));
                lastFallbackNormals_ = r.zeroNormals;
            }
            r.buffers[1] = r.zeroNormals.get();
        }
        r.drawable = r.buffers[0] != nullptr;
    }
    if (!materialize || !r.drawable)
        return r;
    if (r.draw) {
        r.draw->item.matrixWorld = toArray(mesh.matrixWorld);
        r.draw->item.renderOrder = mesh.renderOrder();
        // A game moves an InstancedBufferGeometry's instanceCount every frame (Midway's particles).
        if (effectiveGeom && effectiveGeom->instanced) geometryInputsOf(*effectiveGeom, r.draw->item, mesh.type() == "SkinnedMesh");
        indirectOf(mesh, r.draw->item, r.draw->indirectStore);
        return r;
    }
    r.draw = std::make_unique<Record::Draw>();
    r.materialized = true;
    DrawItem& d = r.draw->item;
    d.cache = &r.cache;
    d.nodes = &r.draw->nodes;
    d.attributes = &r.draw->attributes;
    d.key = d.id = mesh.id();
    d.positions = r.buffers[0];
    d.normals = r.buffers[1];
    d.uvs = r.buffers[2];
    d.indices = r.buffers[3];
    indirectOf(mesh, d, r.draw->indirectStore);
    // The diffuse map is sampled only when its image is decoded and the geometry carries uv; an
    // image-less glTF placeholder (source only) keeps drawing its flat colour as before.
    if (d.uvs != nullptr) {
        const auto found = material->maps.find("map");
        if (found != material->maps.end() && found->second && found->second->sampleable())
            d.map = found->second.get();
        const auto normal = material->maps.find("normalMap");
        if (normal != material->maps.end() && normal->second && normal->second->sampleable())
            d.normalMap = normal->second.get();
        d.pbrMaps = pbrMapsOf(*material);
    }
    d.aoMapIntensity = material->aoMapIntensity;
    d.normalScaleX = material->normalScale.x;
    d.normalScaleY = material->normalScale.y;
    vertexColorsOf(*r.canonical, *material, d);
    depthBiasOf(*material, d);
    geometryInputsOf(*r.canonical, d, mesh.type() == "SkinnedMesh");
    sortCenterOf(*r.canonical, d);
    d.matrixWorld = toArray(mesh.matrixWorld);
    r.draw->nodes = material->nodes;
    resolveMrt(r.draw->nodes, mrtName, mrtPrimary);
    d.kind = r.draw->nodes.fragmentNode ? MaterialKind::Basic : kindOf(material->type);
    d.renderOrder = mesh.renderOrder();
    d.transparent = material->transparent;
    d.forceSinglePass = material->forceSinglePass;
    d.depthWrite = material->depthWrite;
    d.depthTest = material->depthTest;
    d.colorWrite = material->colorWrite;
    d.materialKey = material;
    d.positionNode = material->positionNode;
    d.side = static_cast<uint8_t>(material->side);
    d.shadowSide = material->shadowSide ? static_cast<uint8_t>(*material->shadowSide) : 255;
    d.flatShading = material->flatShading;
    d.twoSidedFoliage = material->twoSidedFoliage;
    d.roughDiffuse = material->roughDiffuse;
    d.blending = static_cast<uint8_t>(material->blending);
    d.blendFactors = material->blendFactors();
    r.drawable = d.positions != nullptr;
    return r;
}

Box3 RenderDatabase::removeTrackedState(const Record& r) {
    constexpr uint64_t kTrackSlots = uint64_t(1) << 20;
    const uint64_t id = r.cacheId != UINT64_MAX ? r.cacheId : r.meshId;
    if (id < trackedInstancesById_.size()) {
        trackedInstancesById_[id].valid = false;
    } else if (id >= kTrackSlots) {
        std::erase_if(trackedOverflowInstances_, [id](const auto& e) { return e.first == id; });
    }
    if (!trackDirtyBounds_) return Box3{};
    if (id < trackedBoundsById_.size()) {
        Box3 old = trackedBoundsById_[id];
        trackedBoundsById_[id] = Box3{};
        return old;
    }
    if (id >= kTrackSlots) {
        for (auto it = trackedOverflowBounds_.begin(); it != trackedOverflowBounds_.end(); ++it) {
            if (it->first == id) {
                Box3 old = it->second;
                trackedOverflowBounds_.erase(it);
                return old;
            }
        }
    }
    return Box3{};
}

void RenderDatabase::trackDirty(const Mesh& mesh, Record& r, std::string_view type, bool shadowCaster) {
    constexpr uint64_t kTrackSlots = uint64_t(1) << 20;
    const uint32_t rev = static_cast<uint32_t>(mesh.revision());
    const uint32_t layers = Layers::bits(mesh.layers().mask);
    const bool instanced = (type == "InstancedMesh") || (mesh.geometry && mesh.geometry->instanced);
    if (r.dirtyTracked && r.lastDirtyRevision == rev && !r.dirtyGeomChanged && !instanced &&
        shadowCaster == r.lastDirtyCastShadow && layers == r.lastDirtyLayers)
        return;

    const bool isNew = !r.dirtyTracked;
    bool transformChanged = !isNew && r.lastDirtyRevision != rev;
    const bool geometryChanged = !isNew && r.dirtyGeomChanged;
    // A caster that starts or stops casting, or moves to a layer the atlas does not see, is a state change even
    // when the object's own revision did not move: the VSM stage must hear it on this frame (PRD-775 Phase 2).
    const bool stateChanged = !isNew && (shadowCaster != r.lastDirtyCastShadow || layers != r.lastDirtyLayers);
    transformChanged = transformChanged || stateChanged;
    const uint64_t trackKey = r.cacheId != UINT64_MAX ? r.cacheId : mesh.id();
    bool instanceChanged = false;
    InstanceDirtyState nextInst{};
    if (instanced) {
        if (type == "InstancedMesh") {
            const auto& inst = static_cast<const InstancedMesh&>(mesh);
            if (inst.instanceMatrix && inst.instanceMatrix->store) {
                nextInst.matWrites = inst.instanceMatrix->store->writes();
                nextInst.matEpoch = inst.instanceMatrix->store->epoch();
                nextInst.count = static_cast<uint32_t>(std::min<uint64_t>(inst.count, inst.instanceMatrix->count()));
            }
            if (inst.instanceColor && inst.instanceColor->store) {
                nextInst.colWrites = inst.instanceColor->store->writes();
                nextInst.colEpoch = inst.instanceColor->store->epoch();
            }
        } else {
            nextInst.count = instanceCountOf(*mesh.geometry);
        }
        nextInst.valid = true;
        InstanceDirtyState* prev = nullptr;
        if (trackKey < kTrackSlots) {
            if (trackKey >= trackedInstancesById_.size()) trackedInstancesById_.resize(trackKey + 1);
            prev = &trackedInstancesById_[trackKey];
        } else {
            for (auto& e : trackedOverflowInstances_) {
                if (e.first == trackKey) { prev = &e.second; break; }
            }
            if (!prev) prev = &trackedOverflowInstances_.emplace_back(trackKey, InstanceDirtyState{}).second;
        }
        if (!isNew && prev->valid) {
            instanceChanged = prev->matWrites != nextInst.matWrites || prev->matEpoch != nextInst.matEpoch ||
                              prev->colWrites != nextInst.colWrites || prev->colEpoch != nextInst.colEpoch ||
                              prev->count != nextInst.count;
        }
        if (isNew || !prev->valid || instanceChanged) *prev = nextInst;
    }

    if (!isNew && !transformChanged && !instanceChanged && !geometryChanged) return;

    Box3 oldBounds{}, newBounds{};
    if (trackDirtyBounds_ && shadowCaster) {
        if (type == "InstancedMesh") {
            const auto& inst = static_cast<const InstancedMesh&>(mesh);
            const auto& effectiveGeom = isLodShadowCarrier(mesh) ? inst.lodShadowGeometry : mesh.geometry;
            if (inst.boundingBox) {
                newBounds = *inst.boundingBox;
            } else if (effectiveGeom && effectiveGeom->boundingBox) {
                newBounds = *effectiveGeom->boundingBox;
                newBounds.applyMatrix4(mesh.matrixWorld);
            }
        } else if (mesh.geometry) {
            if (!mesh.geometry->boundingBox) const_cast<BufferGeometry*>(mesh.geometry.get())->computeBoundingBox();
            if (mesh.geometry->boundingBox) {
                newBounds = *mesh.geometry->boundingBox;
                if (!newBounds.isEmpty()) newBounds.applyMatrix4(mesh.matrixWorld);
            }
        }
        Box3* storedBounds = nullptr;
        if (trackKey < kTrackSlots) {
            if (trackKey >= trackedBoundsById_.size()) trackedBoundsById_.resize(trackKey + 1);
            storedBounds = &trackedBoundsById_[trackKey];
        } else {
            for (auto& e : trackedOverflowBounds_) {
                if (e.first == trackKey) { storedBounds = &e.second; break; }
            }
            if (!storedBounds) storedBounds = &trackedOverflowBounds_.emplace_back(trackKey, Box3{}).second;
        }
        oldBounds = isNew ? Box3{} : *storedBounds;
        *storedBounds = newBounds;
    }

    dirtyPrimitives_.push_back(DirtyPrimitive{mesh.id(), transformChanged, instanceChanged, geometryChanged, isNew,
                                              false, oldBounds, newBounds});
    r.dirtyTracked = true;
    r.dirtyGeomChanged = false;
    r.lastDirtyFrame16 = static_cast<uint16_t>(frame_);
    r.lastDirtyRevision = rev;
    r.lastDirtyCastShadow = shadowCaster;
    r.lastDirtyLayers = layers;
}

DrawItem& RenderDatabase::refresh(const Mesh& mesh, Record& r) {
    auto& d = r.draw->item;
    d.cache = &r.cache;  // the record owns the cache; refresh the pointer in case the record moved
    // The material half below is ~45 field writes, the uniform struct, the node graph and the attribute list:
    // all of it the same until the material or the geometry moves. Guarded by the uniform signature, not the
    // material's version: three lets `material.roughness = x` change without bumping one (see uniformHash's
    // epoch), so the signature is the only honest guard. The geometry revision covers the attribute list and
    // the vertex colours; the canonical geometry is the one the attributes are read from.
    const uint64_t revision = r.canonical ? r.canonical->revision() : 0;
    const std::size_t signature = materialSignature(*r.material);
    if (!r.materialResolved || r.materialSignature != signature || r.refreshRevision != revision) {
        r.materialResolved = true;
        d.variantStamp = ++variantStamps_;
        if (!compiling_) residencyTouched_.push_back(mesh.id());
        r.materialSignature = signature;
        r.refreshRevision = revision;
        ++projection::detail::materialRefreshCount();
        r.draw->params = paramsOf(*r.material);
        d.material = &r.draw->params;
        d.transparent = r.material->transparent;
        d.forceSinglePass = r.material->forceSinglePass;
        d.depthWrite = r.material->depthWrite;
        d.depthTest = r.material->depthTest;
        d.colorWrite = r.material->colorWrite;
        d.side = static_cast<uint8_t>(r.material->side);
        d.shadowSide = r.material->shadowSide ? static_cast<uint8_t>(*r.material->shadowSide) : 255;
        d.flatShading = r.material->flatShading;
        d.twoSidedFoliage = r.material->twoSidedFoliage;
        d.roughDiffuse = r.material->roughDiffuse;
        d.blending = static_cast<uint8_t>(r.material->blending);
        d.blendFactors = r.material->blendFactors();
        d.positionNode = r.material->positionNode;
        ++projection::detail::materialNodeCopyCount();
        r.draw->nodes = r.material->nodes;
        resolveMrt(r.draw->nodes, mrtName, mrtPrimary);
        d.kind = r.draw->nodes.fragmentNode ? MaterialKind::Basic : kindOf(r.material->type);
        d.nodes = &r.draw->nodes;
        d.map = nullptr;
        d.normalMap = nullptr;
        d.pbrMaps = {};
        if (d.uvs) {
            const auto map = r.material->maps.find("map");
            if (map != r.material->maps.end() && map->second && map->second->sampleable())
                d.map = map->second.get();
            const auto normal = r.material->maps.find("normalMap");
            if (normal != r.material->maps.end() && normal->second && normal->second->sampleable())
                d.normalMap = normal->second.get();
            d.pbrMaps = pbrMapsOf(*r.material);
        }
        d.aoMapIntensity = r.material->aoMapIntensity;
        d.normalScaleX = r.material->normalScale.x;
        d.normalScaleY = r.material->normalScale.y;
        if (r.canonical) vertexColorsOf(*r.canonical, *r.material, d);
        depthBiasOf(*r.material, d);
        if (r.canonical) geometryInputsOf(*r.canonical, d, mesh.type() == "SkinnedMesh");
        if (r.canonical) sortCenterOf(*r.canonical, d);
        // A non-float colour or custom attribute reaches the draw as a converted copy that `needsUpdate` replaces
        // without moving the geometry revision: such a record re-reads those inputs every frame, as before FM1.
        r.convertedInputs = false;
        if (r.canonical)
            for (const auto& [name, attribute] : r.canonical->attributes)
                if (attribute && name != "position" && name != "normal" && name != "uv" && name != "skinIndex" &&
                    name != "skinWeight" && attribute->store->scalar() != Scalar::F32)
                    r.convertedInputs = true;
    } else if (r.convertedInputs) {
        d.variantStamp = ++variantStamps_;
        vertexColorsOf(*r.canonical, *r.material, d);
        geometryInputsOf(*r.canonical, d, mesh.type() == "SkinnedMesh");
    }
    // An InstancedBufferGeometry's instanceCount moves freely (a game counts its particles per frame), and a
    // mesh's own count is read below, so a held material half still reads this one.
    if (r.canonical && r.canonical->instanced) d.instanceCount = instanceCountOf(*r.canonical);
    d.castShadow = mesh.castShadow();
    d.receiveShadow = mesh.receiveShadow();
    d.shadowObject = &mesh;
    d.layers = Layers::bits(mesh.layers().mask);
    d.mainPass = true;
    // A draw slots into a batch only through batchMeshes(), which stamps the batch's chain: anything reaching
    // here is not a batch row, and must not keep the chain a previous frame's row left on this record's item.
    if (isLodShadowCarrier(mesh)) {
        const auto& inst = static_cast<const InstancedMesh&>(mesh);
        if (!inst.lodShadowRungs.empty() && inst.lodShadowRungs.size() == inst.lodShadowErrors.size()) {
            if (r.draw->lodShadowChain.rungs != inst.lodShadowRungs ||
                r.draw->lodShadowChain.errors != inst.lodShadowErrors) {
                r.draw->lodShadowChain.rungs = inst.lodShadowRungs;
                r.draw->lodShadowChain.errors = inst.lodShadowErrors;
            }
            d.shadowLodChain = &r.draw->lodShadowChain;
            d.shadowLodMaxScale = inst.lodShadowMaxScale;
        } else {
            d.shadowLodChain = nullptr;
            d.shadowLodMaxScale = 0.0;
        }
    } else {
        d.shadowLodChain = nullptr;
        d.shadowLodMaxScale = 0.0;
    }
    const bool isSkinned = mesh.type() == "SkinnedMesh";
    d.autoShadowLodChain = (d.castShadow && d.drawRange.full() && d.topology == WGPUPrimitiveTopology_TriangleList && r.canonical)
        ? autoShadowLodFor(r.canonical, isSkinned ? r.skinIndex : nullptr, isSkinned ? r.skinWeight : nullptr)
        : nullptr;
    return d;
}

const RenderDatabase::GraphSources& RenderDatabase::graphSources(const Material& material) {
    static const GraphSources none;
    std::array<const void*, shader::kMaterialGraphRoots> roots{};
    const auto graphs = material.nodes.pointers();
    static_assert(decltype(graphs){}.size() == decltype(roots){}.size(), "a node slot was added to MaterialNodes");
    std::copy(graphs.begin(), graphs.end(), roots.begin());
    if (std::all_of(roots.begin(), roots.end(), [](const void* root) { return root == nullptr; }) && material.nodes.mrt.empty()) return none;
    GraphSources& cached = graphSources_[&material];
    if (cached.roots != roots || cached.version != material.version()) {
        auto& diagnostic = Material::diagnostics();
        Material::DiagnosticTimer rebuildTimer(diagnostic.enabled, diagnostic.graphCpuNs);
        if (diagnostic.enabled) ++diagnostic.graphRebuilds;
        GraphFind found = findGraphSources(material);
        cached = GraphSources{material.version(), roots, found.texture, std::move(found.reflectors), {},
                              std::move(found.textures), std::move(found.textureNodes), std::move(found.storages), std::move(found.rates)};
        cached.reflectorViews.reserve(cached.reflectors.size());
        for (const auto& [name, mirror] : cached.reflectors)
            cached.reflectorViews.push_back(GraphReflector{name, mirror.get()});
    }
    cached.seen = frame_;
    for (size_t i = 0; i < cached.textureNodes.size(); ++i)
        cached.textures[i].second = static_cast<const Texture*>(cached.textureNodes[i]->textureObject().get());
    return cached;
}

// three's Frustum.intersectsObject / intersectsSprite: the object's world bounding sphere against
// this prepare's camera frustum. InstancedMesh uses its instance-aware sphere, computed once when
// null, as three does.
bool RenderDatabase::boundingSphereOf(Object3D& object, std::string_view type, Sphere& sphere) {
    ++sphereMeasures_;
    if (type == "Sprite") {
        sphere.set(Vector3(0, 0, 0), 0.7071067811865476);
    } else if (type == "InstancedMesh") {
        auto& instanced = static_cast<InstancedMesh&>(object);
        if (instanced.boundingSphere == nullptr) instanced.computeBoundingSphere();
        if (instanced.boundingSphere == nullptr) return false;
        sphere.copy(*instanced.boundingSphere);
    } else if (type == "SkinnedMesh") {
        // three reads `SkinnedMesh.boundingSphere`, computed from the posed vertices. A pose can reach
        // far past the bind pose, so only the posed bound may cull: `rigCastsShadow` asks it, and this
        // answer keeps the main camera's culling where it was, none.
        return false;
    } else {
        auto& mesh = static_cast<Mesh&>(object);
        // ponytail: a morphed mesh relies on morph targets, whose posed bounds native does not measure
        // (three's geometry sphere ignores them too; this is stricter). Add one when it draws off screen.
        if (mesh.geometry == nullptr ||
            (!mesh.geometry->morphPositions.empty() && !mesh.morphTargetInfluences.empty()))
            return false;
        if (mesh.geometry->boundingSphere == nullptr) mesh.geometry->computeBoundingSphere();
        if (mesh.geometry->boundingSphere == nullptr) return false;
        sphere.copy(*mesh.geometry->boundingSphere);
    }
    sphere.applyMatrix4(object.matrixWorld);
    return true;
}

// `sphere` is the object's world bounding sphere, null when it has none (it then always casts).
bool RenderDatabase::inShadowFrustum(const Object3D& object, const Sphere* sphere) {
    // ponytail: point light shadow culling across 6 faces omitted; keep casters unculled when a point shadow is present
    // Virtual windows replace the source shadow camera; the atlas culls casters per page.
    if (shadowPointLightActive_ || virtualShadows_) return true;
    if (shadowFrustums_.empty()) return false;
    if (!sphere) return true;
    const uint32_t mask = Layers::bits(object.layers().mask);
    for (const auto& sf : shadowFrustums_) {
        if ((mask & sf.layersMask) != 0 && sf.frustum.intersectsSphere(*sphere)) return true;
    }
    return false;
}

bool RenderDatabase::bonesOnly(const Object3D& bone) {
    BoneChain& chain = boneChains_[&bone];
    chain.seen = frame_;
    if (chain.id == bone.id() && chain.version == bone.subtreeVersion()) return chain.bonesOnly;
    const auto walk = [](const auto& self, const Object3D& node) -> bool {
        if (typeid(node) != typeid(Bone)) return false;
        for (const Object3D* child : node.children)
            if (!self(self, *child)) return false;
        return true;
    };
    chain = {bone.id(), bone.subtreeVersion(), frame_, walk(walk, bone)};
    return chain.bonesOnly;
}

// A rig's shadow bound, cheapest first. A rig no shadow frustum's layers see never casts, and that
// answer needs no bound. Its bind-pose sphere proves it inside one without reading a bone. Only when
// that misses does the posed reach decide: O(bones) per frame, and it publishes a deferred pose and
// joins its palette, which `gpu_joint_production` counts. A reach nothing can place always casts,
// because the bind pose alone would wrongly cull a rig whose pose reaches into the box.
bool RenderDatabase::rigCastsShadow(Object3D& object) {
    if (shadowPointLightActive_ || virtualShadows_) return true;
    if (shadowFrustums_.empty()) return false;
    const uint32_t mask = Layers::bits(object.layers().mask);
    if (std::none_of(shadowFrustums_.begin(), shadowFrustums_.end(),
                     [&](const ShadowFrustum& sf) { return (mask & sf.layersMask) != 0; }))
        return false;
    auto& rig = static_cast<SkinnedMesh&>(object);
    Sphere sphere;
    const auto inside = [&] {
        sphere.applyMatrix4(object.matrixWorld);
        return inShadowFrustum(object, &sphere);
    };
    if (rig.geometry) {
        if (rig.geometry->boundingSphere == nullptr) rig.geometry->computeBoundingSphere();
        if (rig.geometry->boundingSphere != nullptr) {
            sphere.copy(*rig.geometry->boundingSphere);
            if (inside()) return true;
        }
    }
    // A detached bind keeps `bindMatrixInverse` off the mesh's own world matrix, so the reach is not in
    // this object's space; a bound nothing can place keeps the rig a caster.
    Box3 reach;
    if (!rig.attached || !rig.boneReachBounds(reach) || reach.isEmpty()) return true;
    Vector3 centre, size;
    reach.getCenter(centre);
    reach.getSize(size);
    sphere.set(centre, size.length() * 0.5);
    return inside();
}

template <class Build>
DirectLight::Shadow RenderDatabase::shadowOnPolicy(const Light& light, LightShadow& shadow, uint32_t layersMask, Frustum* frustum,
                                                   Build&& build) {
    // A virtual map plans its own pages from the live light.
    if (shadow.autoUpdate || shadow.virtualShadow) {
        requestedShadows_.erase(light.id());
        return build(frustum);
    }
    static std::atomic<uint64_t> requests{0};
    auto [held, first] = requestedShadows_.try_emplace(light.id());
    RequestedShadow& kept = held->second;
    if (first || kept.cameraId != shadow.camera->id() || shadow.needsUpdate) {
        kept.shadow = build(&kept.frustum);
        kept.cameraId = shadow.camera->id();
        kept.shadow.request = ++requests;
        if (!compiling_) shadow.needsUpdate = false;  // a warm-up draws no map: the request is the frame's
    }
    if (frustum) *frustum = kept.frustum;
    // The map keeps the light it was drawn from; how a receiver reads it stays live.
    DirectLight::Shadow out = kept.shadow;
    out.bias = shadow.bias;
    out.normalBias = shadow.normalBias;
    out.radius = shadow.radius;
    out.intensity = shadow.intensity;
    out.sourceRadiusFilter = shadow.sourceRadiusFilter;
    out.width = static_cast<uint32_t>(shadow.mapSize.x);
    out.height = static_cast<uint32_t>(shadow.mapSize.y);
    out.layersMask = layersMask;
    return out;
}

/** Every light under `root`, shown or not, in scene order; kept until something under `root` changes. */
const std::vector<Object3D*>& RenderDatabase::lightsUnder(Object3D& root) {
    const Object3D::SubtreeKey key = root.subtreeKey();
    if (shadowLightsKey_ == key) return shadowLights_;
    // A start compiles a scene part by part, each part in a database of its own: one walk serves them all.
    static thread_local LightWalk last;
    shadowLights_ = last.collect(root);
    shadowLightsKey_ = key;
    return shadowLights_;
}

void RenderDatabase::collectShadowFrustums(Object3D& root, const Camera& mainCamera) {
    shadowFrustums_.clear();
    virtualControls_.clear();
    anyControlPinOrTrack_ = false;
    anyControlLods_ = false;
    shadowByLight_.clear();
    shadowPointLightActive_ = false;
    if (!shadowMapEnabled) return;

    for (Object3D* light : lightsUnder(root)) {
        // The walk skipped invisible subtrees: a light counts only if it and every ancestor are visible.
        const Object3D* node = light;
        while (node->visible() && node != &root) node = node->parent;
        if (!node->visible()) continue;
        // project() collects a light only if the camera's layers see it: an unseen light's shadow is
        // never drawn, so its casters are not gathered either (a mirror pass on its own layer sees none).
        if (reuseMainFrame && !light->layers().test(mainCamera.layers())) continue;
        Object3D& obj = *light;
        const std::string_view type = obj.type();
        if (type == "DirectionalLight") {
            auto& l = static_cast<DirectionalLight&>(obj);
            if (l.castShadow()) {
                const auto from = worldPosition(l), to = worldPosition(*l.target);
                Frustum f;
                const uint32_t mask = effectiveShadowLayersMask(*l.shadow.camera, mainCamera);
                shadowByLight_[&l] = shadowOnPolicy(l, l.shadow, mask, &f, [&](Frustum* out) { return shadowOf(l.shadow, from, to, mask, out); });
                shadowFrustums_.push_back({f, mask});
                if (l.shadow.virtualShadow && l.shadow.virtualShadow->control) {
                    const shadows::AtlasControl* control = l.shadow.virtualShadow->control.get();
                    virtualControls_.push_back(control);
                    anyControlPinOrTrack_ |= !control->pinned.empty() || !control->tracked.empty();
                    anyControlLods_ |= !control->lods.empty();
                }
            }
        } else if (type == "SpotLight") {
            auto& l = static_cast<SpotLight&>(obj);
            if (l.castShadow()) {
                constexpr double kRadToDeg = 180.0 / 3.14159265358979323846;
                auto& shadowCamera = static_cast<PerspectiveCamera&>(*l.shadow->camera);
                shadowCamera.fov = kRadToDeg * 2 * l.angle * l.shadow->focus;
                shadowCamera.aspect = (l.shadow->mapSize.x / l.shadow->mapSize.y) * l.shadow->aspect;
                shadowCamera.far = l.distance != 0 ? l.distance : shadowCamera.far;
                const auto from = worldPosition(l), to = worldPosition(*l.target);
                Frustum f;
                const uint32_t mask = effectiveShadowLayersMask(shadowCamera, mainCamera);
                shadowByLight_[&l] = shadowOnPolicy(l, *l.shadow, mask, &f, [&](Frustum* out) { return shadowOf(*l.shadow, from, to, mask, out); });
                shadowFrustums_.push_back({f, mask});
            }
        } else if (type == "PointLight") {
            auto& l = static_cast<PointLight&>(obj);
            if (l.castShadow()) {
                // ponytail: point light shadow culling across 6 faces omitted; keep casters unculled when a point light casts shadows
                shadowPointLightActive_ = true;
            }
        }
    }
}

void RenderDatabase::projectGroups(const Mesh& mesh, const Camera& camera, std::vector<DrawItem>& items,
                                   LightState& lights, const Object3D* excluded) {
    if (!mesh.geometry) return;
    const auto& groups = mesh.geometry->groups;
    const auto& views = mesh.geometry->groupViews();
    mesh.groupMeshes.resize(views.size());
    for (std::size_t i = 0; i < views.size(); ++i) {
        // three skips a group whose material is missing, and a mesh with an array and no groups draws nothing.
        const double slot = std::floor(groups[i].materialIndex);
        if (!views[i] || !(slot >= 0 && slot < static_cast<double>(mesh.materials.size())) ||
            !mesh.materials[static_cast<std::size_t>(slot)])
            continue;
        std::shared_ptr<Mesh>& part = mesh.groupMeshes[i];
        if (!part) part = std::make_shared<Mesh>();
        // Indirect records address the original vertex or index buffer, not the group slice.
        part->geometry = mesh.geometry->indirect ? mesh.geometry : views[i];
        part->material = mesh.materials[static_cast<std::size_t>(slot)];
        part->matrixWorld.copy(mesh.matrixWorld);
        part->frustumCulled = mesh.frustumCulled;
        part->setVisible(true);  // the mesh's own visibility was tested before this call
        part->setCastShadow(mesh.castShadow());
        part->setReceiveShadow(mesh.receiveShadow());
        part->setRenderOrder(mesh.renderOrder());
        part->setLayerMask(mesh.layers().mask);
        project(*part, camera, items, lights, false, false, nullptr, true, false, excluded);
    }
}

/** The direct lights that only a lightsNode lists, in the order of their places after a scene's own. One list for every
 *  database: a start compiles each part in a database of its own, and the frame's must ask for the same programs. */
static std::mutex listedLightsMutex;
static std::vector<std::pair<uint64_t, std::weak_ptr<const void>>> listedLights;

/** One light's term this render. `inScene`: every material sums it; otherwise only a material whose lightsNode lists it. */
void RenderDatabase::collectLight(Object3D& object, const Camera& camera, LightState& lights, bool inScene) {
    const std::string_view type = object.type();
    if (type == "AmbientLight") {
        const auto& l = static_cast<const AmbientLight&>(object);
        if (inScene)
            for (int c = 0; c < 3; ++c)
                lights.ambient[c] += scaled(l.color, l.intensity)[c];
        lights.ambients.emplace_back(object.id(), scaled(l.color, l.intensity));
    } else if (type == "DirectionalLight") {
        auto& l = static_cast<DirectionalLight&>(object); // its shadow camera moves, as three's does
        // three reads light.target.matrixWorld as it stands: only a scene traversal refreshes it, so a target
        // outside the scene stays where its matrix last was (the origin) whatever its position says.
        const auto from = worldPosition(l), to = worldPosition(*l.target);
        direct_.emplace_back(object.id(), DirectLight::directional(normalized({from[0] - to[0], from[1] - to[1], from[2] - to[2]}),
                                                                  scaled(l.color, l.intensity)));
        if (shadowMapEnabled && l.castShadow()) {
            const auto it = shadowByLight_.find(&l);
            direct_.back().second.shadow = it != shadowByLight_.end() ? it->second : shadowOnPolicy(l, l.shadow, effectiveShadowLayersMask(*l.shadow.camera, camera), nullptr, [&](Frustum* out) {
                return shadowOf(l.shadow, from, to, effectiveShadowLayersMask(*l.shadow.camera, camera), out);
            });
        }
    } else if (type == "PointLight") {
        auto& l = static_cast<PointLight&>(object); // its shadow camera moves, as three's does
        DirectLight d;
        d.kind = DirectLight::Kind::Point;
        d.color = scaled(l.color, l.intensity);
        d.position = worldPosition(l);
        d.distance = l.distance;
        d.decay = l.decay;
        d.sourceRadius = l.sourceRadius;
        if (shadowMapEnabled && l.castShadow())
            d.shadow = shadowOnPolicy(l, l.shadow, effectiveShadowLayersMask(*l.shadow.camera, camera), nullptr, [&](Frustum*) {
                return pointShadowOf(l.shadow, d.position, l.distance, effectiveShadowLayersMask(*l.shadow.camera, camera));
            });
        direct_.emplace_back(object.id(), d);
    } else if (type == "SpotLight") {
        // SpotLightNode.update: coneCos = cos(angle), penumbraCos = cos(angle * (1 - penumbra)); the
        // axis is lightTargetDirection, from the target to the light.
        auto& l = static_cast<SpotLight&>(object); // its shadow camera moves, as three's does
        DirectLight d;
        d.kind = DirectLight::Kind::Spot;
        d.color = scaled(l.color, l.intensity);
        d.position = worldPosition(l);
        const auto to = worldPosition(*l.target);
        d.direction = normalized({d.position[0] - to[0], d.position[1] - to[1], d.position[2] - to[2]});
        d.distance = l.distance;
        d.decay = l.decay;
        d.sourceRadius = l.sourceRadius;
        d.coneCos = std::cos(l.angle);
        d.penumbraCos = std::cos(l.angle * (1 - l.penumbra));
        if (shadowMapEnabled && l.castShadow()) {
            const auto it = shadowByLight_.find(&l);
            if (it != shadowByLight_.end()) {
                d.shadow = it->second;
            } else {
                // SpotLightShadow.updateMatrices: the camera's fov covers the cone (times focus), its
                // aspect is the map's, and its far is the light's distance when it has one.
                auto& shadowCamera = static_cast<PerspectiveCamera&>(*l.shadow->camera);
                shadowCamera.fov = kRadToDeg * 2 * l.angle * l.shadow->focus;
                shadowCamera.aspect = (l.shadow->mapSize.x / l.shadow->mapSize.y) * l.shadow->aspect;
                shadowCamera.far = l.distance != 0 ? l.distance : shadowCamera.far;
                d.shadow = shadowOnPolicy(l, *l.shadow, effectiveShadowLayersMask(*l.shadow->camera, camera), nullptr, [&](Frustum* out) {
                    return shadowOf(*l.shadow, d.position, to, effectiveShadowLayersMask(*l.shadow->camera, camera), out);
                });
            }
        }
        direct_.emplace_back(object.id(), d);
    } else if (type == "HemisphereLight") {
        const auto& l = static_cast<const HemisphereLight&>(object);
        lights.hemispheres.push_back({object.id(), scaled(l.color, l.intensity), scaled(l.groundColor, l.intensity),
                                      normalized(worldPosition(l))});
        if (inScene && hemisphere_++ == 0) {
            const auto& drawn = lights.hemispheres.back();
            lights.hemisphereSky = drawn.sky;
            lights.hemisphereGround = drawn.ground;
            lights.hemisphereUp = drawn.up;
        }
    }
}

void RenderDatabase::project(Object3D& object, const Camera& camera, std::vector<DrawItem>& items, LightState& lights,
                             bool updateChildren, bool force, Record* cached, bool plainMesh, bool lightsOnly,
                             const Object3D* excluded, bool controlProtectedAncestor) {
    if (&object == excluded) return;
    // A virtual shadow's control pins or tracks an object by id: its subtree draws for that caster alone, so the
    // protection carries down to every mesh that draws under it.
    bool controlProtected = controlProtectedAncestor;
    if (!controlProtected && anyControlPinOrTrack_)
        for (const auto* ctrl : virtualControls_)
            if ((!ctrl->pinned.empty() || !ctrl->tracked.empty()) &&
                (ctrl->pinned.count(object.id()) || ctrl->tracked.count(object.id()))) {
                controlProtected = true;
                break;
            }
    ++projectVisits_;
    if (object.skipsGpuJointSubtree()) { ++Object3D::gpuProjectionVisits_; return; }
    // A skeleton's bones are matrices for its rigs, not scene draws: Unreal keeps them in the mesh component
    // (UE 5.8.3: Engine/Source/Runtime/Engine/Private/SkeletalRender.cpp:524) and the scene walks only primitives.
    if (typeid(object) == typeid(Bone) && bonesOnly(object)) return;
    // The startup precache walks what the scene holds, not what the start camera shows: a hidden object and every
    // LOD level build their programs there instead of in the first frame that shows them (UE 5.8.3:
    // Engine/Source/Runtime/Engine/Private/Components/PrimitiveComponent.cpp:5407 precaches with no visibility
    // test). An AutoBatch source stays skipped, as its merge draws it.
    if (object.batchHidden() || (!compiling_ && !object.visible())) {
        if (updateChildren)
            for (Object3D* child : object.children)
                child->updateMatrixWorld(force);
        return;
    }
    // A plain Group or Object3D draws and lights nothing and holds no record: only its children matter.
    const bool plainNode = typeid(object) == typeid(Group) || typeid(object) == typeid(Object3D);
    bool mainPass = !plainNode && object.layers().test(camera.layers());
    bool shadowCaster = !plainNode && shadowMapEnabled && object.castShadow();
    if (plainNode) {
    } else if (mainPass || shadowCaster) {
        const std::string_view type = plainMesh ? "Mesh" : object.type();
        if (!lightsOnly && type == "LOD") {
            if (mainPass) {
                auto& lod = static_cast<LOD&>(object);
                if (lod.autoUpdate) lod.update(camera);
            }
        }
        if (!lightsOnly && type == "Mesh" && !static_cast<const Mesh&>(object).materials.empty()) {
            projectGroups(static_cast<const Mesh&>(object), camera, items, lights, excluded);
        } else if (!lightsOnly && (type == "Mesh" || type == "InstancedMesh" || type == "SkinnedMesh" || type == "Sprite" || type == "Line" ||
            type == "LineSegments" || type == "LineLoop" || type == "Points")) {
            const auto& mesh = static_cast<const Mesh&>(object);
            if (type == "InstancedMesh") {
                const auto& inst = static_cast<const InstancedMesh&>(mesh);
                if (inst.lodShadowSuppressed && inst.parent && inst.parent->type() == "InstancedMesh" &&
                    isLodShadowCarrier(static_cast<const Mesh&>(*inst.parent))) {
                    shadowCaster = false;
                } else if (isLodShadowCarrier(mesh)) {
                    mainPass = false;
                }
            }
            // A set that the last render drew empty (a LOD level or a world cell with no instance now) has nothing to
            // cull, sort, track or plan until an instance returns. Its first empty render still reports the change.
            bool reflectorSkip = false;
            if (skipEmptySets_ && type == "InstancedMesh" && !mesh.onBeforeRender &&
                static_cast<const InstancedMesh&>(mesh).count == 0) {
                Record* r = cached ? (cached->meshId == mesh.id() ? cached : nullptr) : findRecord(mesh, false);
                if (r && r->drewEmpty) {
                    markSeen(*r);
                    reflectorSkip = true;
                }
            }
            if (reflecting_ && activeReflector_) {
                if (activeReflector_->excludeInstancedAndSkinned &&
                    (type == "InstancedMesh" || type == "SkinnedMesh")) {
                    reflectorSkip = true;
                } else if (activeReflector_->minSize > 0.0) {
                    const double minSize = activeReflector_->minSize;
                    const void* geomPtr = mesh.geometry.get();
                    const uint64_t rev = mesh.revision();
                    const bool castsShadow = mesh.castShadow();
                    auto& cachedFilter = reflectionFilterCache_[mesh.id()];
                    bool keep = false;
                    if (cachedFilter.valid && cachedFilter.geometry == geomPtr && cachedFilter.revision == rev &&
                        cachedFilter.minSize == minSize && cachedFilter.castShadow == castsShadow) {
                        keep = cachedFilter.keep;
                    } else {
                        if (mesh.geometry && type != "InstancedMesh" && type != "SkinnedMesh") {
                            if (!mesh.geometry->boundingBox)
                                const_cast<BufferGeometry*>(mesh.geometry.get())->computeBoundingBox();
                            if (mesh.geometry->boundingBox && !mesh.geometry->boundingBox->isEmpty()) {
                                Box3 worldBox = *mesh.geometry->boundingBox;
                                worldBox.applyMatrix4(mesh.matrixWorld);
                                Vector3 sz;
                                worldBox.getSize(sz);
                                const double horizontal = std::max(sz.x, sz.z);
                                const bool terrain = horizontal >= minSize && sz.y <= std::min(sz.x, sz.z) * 0.5;
                                keep = terrain || (castsShadow && std::max({sz.x, sz.y, sz.z}) >= minSize);
                            }
                        }
                        cachedFilter = {true, geomPtr, rev, minSize, castsShadow, keep};
                    }
                    if (!keep) reflectorSkip = true;
                }
            }
            if (reflectorSkip) {
                // Skip this mesh in the reflection pass without skipping its children.
            } else {
            if (mesh.frustumCulled && !cullExempt_) {
                waste::debugAdd(waste::counters().cullCandidates);
                // One world sphere serves the camera's frustum and the shadow frustums.
                Sphere sphere;
                bool bounded = false, measured = false;
                const auto measure = [&] {
                    if (!measured) bounded = boundingSphereOf(object, type, sphere), measured = true;
                    return bounded;
                };
                // A compile pass keeps what the eye cannot see yet: a turn must not meet its first pipeline mid-frame
                // (UE 5.8.3: Engine/Source/Runtime/Engine/Private/PSOPrecache.cpp:230 precaches a primitive's PSOs when it
                // enters the scene, not when it enters the view).
                if (mainPass && !compiling_ && measure() && !frustum_.intersectsSphere(sphere)) mainPass = false;
                if (shadowCaster && !compiling_)
                    shadowCaster = type == "SkinnedMesh" ? rigCastsShadow(object)
                                                         : inShadowFrustum(object, measure() ? &sphere : nullptr);
            }
            if (!mainPass && !shadowCaster) {
                if (mesh.frustumCulled && !cullExempt_) waste::debugAdd(waste::counters().culledObjects);
                // Outside every frustum: keep its record alive and build nothing (PRD-610 AC-10).
                if (Record* r = cached ? (cached->meshId == mesh.id() ? cached : nullptr) : findRecord(mesh, false))
                    markSeen(*r);
            } else {
                const uint32_t dirtyRev = static_cast<uint32_t>(mesh.revision());
                // A mirrored caster's winding faces away, so it never batches. The determinant is 20+ multiplies of
                // matrix bits that only move with the mesh's revision: a record keeps the answer until then.
                const bool detHeld = cached != nullptr && cached->meshId == mesh.id() && cached->detValid &&
                                     cached->detRevision == dirtyRev;
                const bool positiveDet = detHeld ? cached->positiveDet : mesh.matrixWorld.determinant() > 0;
                const bool compact = batching && type == "Mesh" && mesh.geometry && mesh.material && !mesh.onBeforeRender &&
                                     !mesh.material->transparent && !mesh.material->vertexColors && !mesh.material->positionNode &&
                                     !mesh.material->nodes.positionNode && !mesh.material->nodes.vertexNode &&
                                     !mesh.geometry->indirect && !mesh.geometry->instanced && mesh.geometry->drawRange.full() &&
                                     (mesh.geometry->morphPositions.empty() || mesh.morphTargetInfluences.empty()) &&
                                     positiveDet;
                // A virtual shadow culls and detects movers per caster: an unsettled caster keeps its own
                // shadow-only item (own key, own bounds); one that has held still joins the settled batch.
                // A control that tracks or pins this mesh draws it per page: never in the batch. Its AutoLOD
                // chain does not protect it: the settled batch carries that chain for the pages.
                bool meshControlProtected = controlProtected;
                if (!meshControlProtected && anyControlPinOrTrack_)
                    for (const auto* ctrl : virtualControls_)
                        if ((!ctrl->pinned.empty() || !ctrl->tracked.empty()) &&
                            (ctrl->pinned.count(mesh.id()) || ctrl->tracked.count(mesh.id()))) {
                            meshControlProtected = true;
                            break;
                        }
                Record& r = cached ? record(mesh, *cached, !compact) : record(mesh, !compact);
                r.detRevision = dirtyRev;
                r.positiveDet = positiveDet;
                r.detValid = true;
                markSeen(r);
                if (r.drawable && r.material->visible && (mainPass || shadowCaster)) {
                    const bool instanced = !compact && ((type == "InstancedMesh") || (mesh.geometry && mesh.geometry->instanced));
                    bool needsTrack = !r.dirtyTracked || r.lastDirtyRevision != dirtyRev || r.dirtyGeomChanged;
                    if (!needsTrack && instanced) {
                        const uint64_t trackKey = r.cacheId != UINT64_MAX ? r.cacheId : mesh.id();
                        if (type == "InstancedMesh" && trackKey < trackedInstancesById_.size()) {
                            const auto& inst = static_cast<const InstancedMesh&>(mesh);
                            const auto& prev = trackedInstancesById_[trackKey];
                            const auto* ms = inst.instanceMatrix ? inst.instanceMatrix->store.get() : nullptr;
                            const auto* cs = inst.instanceColor ? inst.instanceColor->store.get() : nullptr;
                            const uint32_t cnt =
                                ms ? static_cast<uint32_t>(std::min<uint64_t>(inst.count, inst.instanceMatrix->count())) : 0;
                            needsTrack = !prev.valid || prev.count != cnt ||
                                         prev.matWrites != (ms ? ms->writes() : 0) || prev.matEpoch != (ms ? ms->epoch() : 0) ||
                                         prev.colWrites != (cs ? cs->writes() : 0) || prev.colEpoch != (cs ? cs->epoch() : 0);
                        } else if (type != "InstancedMesh" && trackKey < trackedInstancesById_.size()) {
                            const auto& prev = trackedInstancesById_[trackKey];
                            const uint32_t cnt = instanceCountOf(*mesh.geometry);
                            needsTrack = !prev.valid || prev.count != cnt;
                        } else {
                            needsTrack = true;
                        }
                    }
                    // The frame this caster last moved (a new one counts as moved); then the settle: a compact caster
                    // that has never moved its world transform, no control protects, and stays still for over four
                    // frames joins one shadow row with its siblings.
                    const bool movedThisFrame = needsTrack;
                    if (needsTrack) {
                        const uint64_t worldHash = matrixWorldHash(mesh.matrixWorld.elements);
                        if (r.trackedWorldValid && r.trackedWorldHash != worldHash && r.worldMoves < 2)
                            ++r.worldMoves;
                        r.trackedWorldHash = worldHash;
                        r.trackedWorldValid = true;
                        trackDirty(mesh, r, type, shadowCaster);
                    }
                    if (movedThisFrame || r.lastMovedFrame == 0) r.lastMovedFrame = frame_;
                    const bool settledStaticShadow = compact && virtualShadows_ && shadowCaster && !meshControlProtected &&
                                                     r.worldMoves < 2 && !movedThisFrame && r.dirtyTracked &&
                                                     frame_ > r.lastMovedFrame + 4;
                    const bool pageCaster = compact && virtualShadows_ && shadowCaster && !settledStaticShadow;
                    // The chain every settled caster of one batch must share (addBatchMesh keeps the groups apart):
                    // looked up once here, so a page reads one chain per row instead of one lookup per caster.
                    const shadows::ShadowLodChain* lodChain = nullptr;
                    if (settledStaticShadow && anyControlLods_)
                        for (const auto* ctrl : virtualControls_) {
                            if (ctrl->lods.empty()) continue;
                            const auto it = ctrl->lods.find(mesh.id());
                            if (it != ctrl->lods.end()) { lodChain = &it->second; break; }
                        }
                    if (pageCaster) record(mesh, r, true);
                    if (settledStaticShadow) {
                        // Two memberships: the main pass draws it batched, the pages draw it in the shadow batch.
                        if (mainPass) addBatchMesh(mesh, r, true, false);
                        addBatchMesh(mesh, r, false, true, lodChain);
                    } else if (compact && !pageCaster) {
                        addBatchMesh(mesh, r, mainPass, shadowCaster);
                    } else if (pageCaster) {
                        if (mainPass) addBatchMesh(mesh, r, true, false);
                        DrawItem& d = refresh(mesh, r);
                        d.batchable = false;
                        d.mainPass = false;
                        d.castShadow = true;
                        d.layers = Layers::bits(mesh.layers().mask);
                        d.morphGeometry = nullptr;
                        d.morphInfluences = nullptr;
                        items.push_back(d);
                    } else {
                        DrawItem& d = refresh(mesh, r);
                        d.batchable = false;
                        d.mainPass = mainPass;
                        d.castShadow = shadowCaster;
                        d.layers = Layers::bits(mesh.layers().mask);
                        const bool morphed = !mesh.geometry->morphPositions.empty() && !mesh.morphTargetInfluences.empty();
                        d.morphGeometry = morphed ? mesh.geometry.get() : nullptr;
                        d.morphInfluences = morphed ? &mesh.morphTargetInfluences : nullptr;
                        if (morphed)
                            d.batchable = false;
                        items.push_back(d);
                        if (type == "SkinnedMesh") {
                            // three's skinning() updates each skeleton once per frame before its first draw.
                            const auto& skinned = static_cast<const SkinnedMesh&>(mesh);
                            DrawItem& d = items.back();
                            d.skinnedRig = static_cast<SkinnedMesh*>(&object);
                            d.skinIndices = r.skinIndex ? r.skinIndex->store.get() : nullptr;
                            d.skinWeights = r.skinWeight ? floatStore(*r.skinWeight) : nullptr;
                            if (skinned.skeleton && d.skinIndices && d.skinWeights) {
                                const bool gpu = gpuJoints_ && *gpuJoints_->valid && gpuJoints_->byMesh.count(&skinned);
                                Skeleton& rig = *skinned.skeleton;
                                if (!gpu && (freshPrepare_ == 0 || rig.renderedBy != freshPrepare_) && rig.renderedBy != prepareId_) {
                                    rig.renderedBy = prepareId_;
                                    rig.deferWorldPalette(worldsFreshSince_);
                                }
                                d.boneMatrices = &skinned.skeleton->boneMatrices;
                                d.boneVersion = skinned.skeleton->boneMatricesVersion();
                                d.bindMatrix = toArray(skinned.bindMatrix);
                                d.bindMatrixInverse = toArray(skinned.bindMatrixInverse);
                                if (gpu) {
                                    const auto index = gpuJoints_->byMesh.at(&skinned);
                                    auto& saved = gpuJoints_->rigs[index];
                                    const auto placement = saved.placement.lock();
                                    auto* matrices = reinterpret_cast<float*>(saved.instances->data());
                                    for (int k = 0; k < 16; ++k) matrices[k] = float(placement->matrixWorld.elements[k]);
                                    saved.instances->needsUpdate();
                                    const double gpuMaxScale = placement->matrixWorld.getMaxScaleOnAxis();
                                    if (gpuMaxScale > d.shadowLodMaxScale) d.shadowLodMaxScale = gpuMaxScale;
                                    d.sortOrigin = {d.matrixWorld[12], d.matrixWorld[13], d.matrixWorld[14]};
                                    d.matrixWorld = Matrix4{}.elements;
                                    d.bindMatrix = d.bindMatrixInverse = Matrix4{}.elements;
                                    d.instanceMatrices = saved.instances.get(); d.instanceCount = 1;
                                    d.boneStride = uint32_t(skinned.skeleton->bones.size());
                                    d.gpuJoints = gpuJoints_; d.gpuJointRig = index;
                                } else { d.gpuJoints.reset(); d.boneStride = 0; }

                            }
                        }
                        if (type == "InstancedMesh") {
                            // Read every frame, as three does: count changes and setColorAt's first call (which
                            // creates the colour attribute) need no record rebuild.
                            const auto& instanced = static_cast<const InstancedMesh&>(mesh);
                            DrawItem& d = items.back();
                            d.instanceMatrices = instanced.instanceMatrix->store.get();
                            d.instanceColors = instanced.instanceColor ? instanced.instanceColor->store.get() : nullptr;
                            d.instanceCount = static_cast<uint32_t>(
                                std::min<uint64_t>(instanced.count, instanced.instanceMatrix->count()));
                            r.drewEmpty = d.instanceCount == 0;
                        }
                        if (type == "Line" || type == "LineSegments" || type == "LineLoop") {
                            DrawItem& d = items.back();
                            d.topology = type == "LineSegments" ? WGPUPrimitiveTopology_LineList : WGPUPrimitiveTopology_LineStrip;
                            d.castShadow = false;  // ponytail: three's shadow pass draws lines; no corpus line casts one
                            d.autoShadowLodChain = nullptr;
                            if (!mainPass) items.pop_back();
                        }
                        if (type == "Points") {
                            DrawItem& d = items.back();
                            // three's WebGPU topology for a Points object (WebGPUUtils.getPrimitiveTopology:
                            // `object.isPoints` is PointList), which rasterizes one pixel per vertex.
                            d.topology = WGPUPrimitiveTopology_PointList;
                            d.autoShadowLodChain = nullptr;
                            d.castShadow = false;  // three's shadow pass draws points; no corpus point casts one
                            // Upstream's node path samples no map at all (no `materialMap` accessor exists: a
                            // PointsMaterial becomes a PointsNodeMaterial, StandardNodeLibrary.js:84), so a
                            // mapped point cloud draws its flat colour there. Dropping it here is the same frame,
                            // and one texel is all a one-pixel point could ever read.
                            d.map = nullptr;
                            if (!mainPass) items.pop_back();
                        }
                        if (type == "Sprite") {
                            const auto& sprite = static_cast<const Sprite&>(mesh);
                            DrawItem& d = items.back();
                            d.sprite = true;
                            d.castShadow = false;
                            d.instanceCount = sprite.count;
                            d.spriteCenter = {sprite.center.x, sprite.center.y};
                            d.spriteRotation = mesh.material->rotation;
                            d.spriteSizeAttenuation = mesh.material->sizeAttenuation;
                            if (!mainPass) items.pop_back();
                        }
                        if (virtualShadows_ && mainPass && shadowCaster && !items.empty() && items.back().skinnedRig) {
                            // Same split as a page caster above: the rig's main-pass copy joins the palette
                            // batch, its shadow copy stays individual for the per-page cull.
                            items.emplace_back(items.back());
                            items.back().mainPass = false;
                            items[items.size() - 2].castShadow = false;
                        }
                        if (mesh.onBeforeRender && mainPass)
                            callbacks_.push_back({mesh.weak_from_this().lock(), &mesh, &r});
                    }
                }
            }
            }
        } else if (!lightsOnly && type == "BatchedMesh") {
            // three's BatchedMesh: each geometry's visible instances, drawn as one instanced mesh.
            // ponytail: never culled; three culls the whole batch and then each instance. Add when a
            // BatchedMesh scene draws mostly off screen.
            const auto& draws = static_cast<BatchedMesh&>(object).drawBatches(true);
            cullExempt_ = true;
            for (const auto& batch : draws)
                project(*batch, camera, items, lights, false, false, nullptr, false);
            cullExempt_ = false;
        } else if (mainPass) {
            collectLight(object, camera, lights, true);
        }
    } else if (!lightsOnly && cached && cached->meshId == object.id()) {
        markSeen(*cached); // flat records also survive another camera's layer mask
    } else if (Record* found = lightsOnly ? nullptr : findRecord(object, false)) {
        markSeen(*found); // in the scene, on another camera's layer: its record stays
    }
    const bool ordered = !updateChildren && &object == slotRoot_;
    BatchHiddenChildren* merged = !updateChildren && !ordered && object.children.size() >= 64 ? &batchHiddenChildren_[&object] : nullptr;
    for (std::size_t i = 0; i < object.children.size(); ++i) {
        Object3D* child = object.children[i];
        if (merged && merged->holds(i, child)) continue;
        Record* slot = updateChildren ? &flatRecords_[i] : nullptr;
        bool plainChild = updateChildren && flatPlainMeshes_[i];
        if (ordered && i < slotRecords_.size() && typeid(*child) == typeid(Mesh)) {
            // The pointer survives while its record does; a moved or new mesh looks itself up once.
            Record*& found = slotRecords_[i];
            if (!found || found->meshId != child->id()) {
                found = findRecord(*child, false);
            }
            slot = found;
            plainChild = true;
        }
#if defined(__GNUC__) && !defined(__EMSCRIPTEN__)
        if (ordered && i + 32 < slotRecords_.size() && slotRecords_[i + 32])
            TN_PREFETCH(slotRecords_[i + 32], 0, 1);
        if (ordered && i + 16 < slotRecords_.size() && i + 16 < object.children.size()) {
            const auto* next = reinterpret_cast<const char*>(object.children[i + 16]);
            for (std::size_t offset = 0; offset <= sizeof(Object3D); offset += 64)
                TN_PREFETCH(next + offset, 0, 1);
            if (const Record* future = slotRecords_[i + 16]) {
                const auto* material = reinterpret_cast<const char*>(future->material.get());
                if (material)
                    for (std::size_t offset = 0; offset < sizeof(Material); offset += 64)
                        TN_PREFETCH(material + offset, 0, 1);
            }
        }
        // Sparse authored metadata remains outside the dense transform columns. Fetch it
        // ahead of the fused traversal instead of serializing every cache miss at 64k.
        if (updateChildren && i + 32 < object.children.size())
            TN_PREFETCH(&flatRecords_[i + 32], 0, 1);
        if (updateChildren && i + 16 < object.children.size()) {
            const auto* future = object.children[i + 16];
            const auto* next = reinterpret_cast<const char*>(future);
            for (std::size_t offset = 0; offset < sizeof(Object3D); offset += 64)
                TN_PREFETCH(next + offset, 0, 1);
            if (flatPlainMeshes_[i + 16])
                TN_PREFETCH(next + sizeof(Object3D), 0, 1);
            const auto* material = reinterpret_cast<const char*>(flatRecords_[i + 16].material.get());
            if (material)
                for (std::size_t offset = 0; offset < sizeof(Material); offset += 64)
                    TN_PREFETCH(material + offset, 0, 1);
        }
        if (updateChildren && i + 8 < object.children.size()) {
            const auto* future = object.children[i + 8];
            TN_PREFETCH(&future->position, 0, 1);
            TN_PREFETCH(&future->quaternion, 0, 1);
            TN_PREFETCH(&future->scale, 0, 1);
            TN_PREFETCH(&future->matrix, 1, 1);
            TN_PREFETCH(reinterpret_cast<const char*>(&future->matrix) + 64, 1, 1);
            TN_PREFETCH(&future->matrixWorld, 1, 1);
            TN_PREFETCH(reinterpret_cast<const char*>(&future->matrixWorld) + 64, 1, 1);
        }
#endif
        if (updateChildren)
            child->Object3D::updateMatrixWorldSelf(force, flatParentIdentity_, flatPlainMeshes_[i]);
        project(*child, camera, items, lights, false, false, slot, plainChild, lightsOnly, excluded, controlProtected);
    }
}

// Groups batchable items by what they draw (geometry buffers, material, kind, render order) and
// replaces each group of kMinBatchMembers or more with one instanced item: identity model matrix,
// the members' world matrices (float32, as a uniform holds them) as instance matrices, drawn in the
// first member's place.
void RenderDatabase::batch(std::vector<DrawItem>& items, Object3D& scene,
                           const std::vector<std::pair<double, const DrawItem*>>& ordered) {
    // A decline writes no verdict, so a settled one holds no verdict until its rescan; an empty scene (still
    // loading) is judged again next frame. A projecting one holds while the rigs it judged do, re-judged on
    // the same cadence (PRD-613: hostProjectionReport's rule; deciding every frame cost Midway ~1.5 ms).
    static const projection::Decision none;
    const projection::Decision* decision = &none;
    if (std::any_of(items.begin(), items.end(), [](const DrawItem& item) { return item.skinnedRig && !item.gpuJoints; })) {
        using Walks = projection::WalkCounters;
        Walks& walks = projection::walkCounters(projection::WalkCaller::RenderDatabase);
        uint64_t& nodes = projection::walkedNodes();
        const bool cadence = ++framesSinceDeclineScan_ >= kDeclineRescanFrames;
        // A drawn hook declines the scene, so a projecting decision has not seen it.
        bool due = cadence || &scene != batchScene_ || (batchDecision_.projecting && ranCallbacks_);
        Walks::Trigger trigger = cadence ? Walks::Cadence : Walks::Scene;
        const auto judge = [](const SkinnedMesh& rig) {
            return JudgedRig{rig.geometry.get(), rig.material.get(), projection::detail::batchFlags(rig), projection::detail::rigLaneKey(rig)};
        };
        // Only rigs read the decision, and the draws name them: one it did not judge, or judged otherwise, sends for a
        // new one. Nothing else in the scene does, so a sound or a flash that comes and goes walks no scene.
        if (!due && batchDecision_.projecting)
            for (const DrawItem& item : items) {
                if (!item.skinnedRig || item.gpuJoints) continue;
                const auto judged = batchRigs_.find(item.skinnedRig);
                if (judged != batchRigs_.end() && judged->second == judge(*item.skinnedRig)) continue;
                due = true;
                trigger = Walks::Rig;
                break;
            }
        if (due) {
            const uint64_t before = nodes;
            batchDecision_ = projection::decide(scene, 200, true, true);
            ++walks.decideWalks;
            walks.decideNodes += nodes - before;
            ++walks.decideBy[trigger];
            ++batchDecisions_;
            batchScene_ = &scene;
            batchRigs_.clear();
            if (batchDecision_.projecting) {
                for (const auto& [object, lane] : batchDecision_.verdict)
                    if (const auto* rig = dynamic_cast<const SkinnedMesh*>(object)) batchRigs_.emplace(rig, judge(*rig));
                for (const DrawItem& item : items)  // a drawn rig that decide passed over is judged too: not again next frame
                    if (item.skinnedRig && !item.gpuJoints) batchRigs_.emplace(item.skinnedRig, judge(*item.skinnedRig));
            }
            // TN_BATCH_DECISION_CACHE=0 (diagnostic): a projecting decision is judged again next frame, as before PRD-613.
            static const bool held = [] { const char* flag = flags::once<flags::BatchDecisionCache>(); return !flag || std::strcmp(flag, "0") != 0; }();
            framesSinceDeclineScan_ = batchDecision_.sourceRenderables == 0 || (!held && batchDecision_.projecting) ? kDeclineRescanFrames : 0;
        }
        decision = &batchDecision_;
    }
    projection::countWalkCall(projection::WalkCaller::RenderDatabase);
    // Rebuild on resource/structure versions, never on matrix or palette values. Dense slots are written in
    // draw order below, so a camera turn or a hidden member needs no claim-map rebuild (and leaves no holes).
    if (paletteHierarchy_ != scene.subtreeKey() || paletteRecords_ != rebuilds_ || paletteDecision_ != batchDecisions_) {
        skinnedPalettes_.clear();
        paletteHierarchy_ = scene.subtreeKey();
        paletteRecords_ = rebuilds_;
        paletteDecision_ = batchDecisions_;
    }
    batchGroupsList_.clear();
    candidatesByKey_.clear();
    shadowCopies_.clear();
    if (virtualShadows_)
        for (std::size_t i = 0; i < items.size(); ++i)
            if (items[i].skinnedRig && !items[i].mainPass && !items[i].gpuJoints) shadowCopies_.emplace(items[i].skinnedRig, i);
    for (const auto& [depth, item] : ordered) {
        const std::size_t i = item - items.data();
        const DrawItem& d = items[i];
        if (virtualShadows_ && d.castShadow) continue;  // a page caster keeps its own row: no verdict to read
        const auto verdict = decision->verdict.find(d.skinnedRig);
        const bool skinned = bool(d.gpuJoints) || (d.boneMatrices && verdict != decision->verdict.end() && verdict->second == "skinned");
        if (!d.drawRange.full() || (!d.batchable && !skinned))
            continue;
        auto same = [&](const std::vector<std::size_t>& g) {
            const DrawItem& o = items[g.front()];
            if (bool(o.skinnedRig) != bool(d.skinnedRig) || o.gpuJoints != d.gpuJoints)
                return false;
            if (skinned &&
                (o.skinnedRig->geometry != d.skinnedRig->geometry ||
                 o.skinnedRig->skeleton->bones.size() != d.skinnedRig->skeleton->bones.size() ||
                 projection::detail::batchFlags(*o.skinnedRig) != projection::detail::batchFlags(*d.skinnedRig)))
                return false;
            return o.positions == d.positions && o.normals == d.normals && o.indices == d.indices &&
                   o.uvs == d.uvs && o.kind == d.kind && o.renderOrder == d.renderOrder &&
                   (o.materialKey == d.materialKey || (!skinned && d.renderOrder == 0 &&
                    projection::detail::sameUniforms(*static_cast<const Material*>(o.materialKey),
                                                    *static_cast<const Material*>(d.materialKey)))) &&
                   o.castShadow == d.castShadow && o.receiveShadow == d.receiveShadow &&
                   o.mainPass == d.mainPass && o.layers == d.layers;
        };
        std::size_t hash = !skinned && d.renderOrder == 0
                               ? projection::detail::uniformHash(*static_cast<const Material*>(d.materialKey))
                               : std::hash<const void*>{}(d.materialKey);
        hash ^= std::hash<const void*>{}(d.positions);
        hash ^= std::hash<int>{}(d.renderOrder);
        hash ^= std::size_t(d.castShadow) * 31 + std::size_t(d.receiveShadow) * 67;
        hash ^= std::size_t(d.mainPass) * 101 + std::size_t(d.layers) * 131;
        if (skinned)
            hash ^= std::hash<const void*>{}(d.skinnedRig->geometry.get()) ^
                    std::hash<double>{}(projection::detail::batchFlags(*d.skinnedRig)) ^
                    d.skinnedRig->skeleton->bones.size();
        auto& candidates = candidatesByKey_[hash];
        auto it = std::find_if(candidates.begin(), candidates.end(), [&](std::size_t group) { return same(batchGroupsList_[group]); });
        if (it == candidates.end()) {
            candidates.push_back(batchGroupsList_.size());
            batchGroupsList_.push_back({i});
        } else {
            batchGroupsList_[*it].push_back(i);
        }
    }
    absorbed_.assign(items.size(), false);
    merged_.clear();
    std::unordered_map<uint32_t, std::size_t> claimedGpuRigBatch;
    for (std::vector<std::size_t>& g : batchGroupsList_) {
        const bool skinned = items[g.front()].skinnedRig != nullptr;
        if (!skinned && g.size() < kMinBatchMembers)
            continue;
        if (items[g.front()].gpuJoints) {
            std::sort(g.begin(), g.end(), [&](std::size_t a, std::size_t b) {
                return items[a].gpuJointRig < items[b].gpuJointRig;
            });
            constexpr std::size_t kNone = ~std::size_t(0);
            std::size_t existingIdx = kNone;
            bool conflict = false;
            for (std::size_t i : g) {
                const auto it = claimedGpuRigBatch.find(items[i].gpuJointRig);
                if (it != claimedGpuRigBatch.end()) {
                    if (existingIdx == kNone) existingIdx = it->second;
                    else if (existingIdx != it->second) { conflict = true; break; }
                }
            }
            if (existingIdx != kNone) {
                const auto& existingSeq = merged_[existingIdx].gpuJointRigs;
                if (conflict || g.size() != existingSeq.size()) continue;
                bool exact = true;
                for (std::size_t k = 0; k < g.size(); ++k) {
                    if (items[g[k]].gpuJointRig != existingSeq[k]) { exact = false; break; }
                }
                if (!exact) continue;
            }
        }
        ++batchGroups_;
        const auto slot = batchSlot(uint64_t{1} << 63 | uint64_t(&g - batchGroupsList_.data()));
        SkinnedPalette* palette = nullptr;
        if (skinned && !items[g.front()].gpuJoints) {
            if (skinnedPalettes_.size() <= slot) skinnedPalettes_.resize(slot + 1);
            auto& held = skinnedPalettes_[slot];
            const auto bones = items[g.front()].skinnedRig->skeleton->bones.size();
            if (!held || held->bones() != bones || held->capacity() < g.size()) {
                held = std::make_unique<SkinnedPalette>(bones, g.size(), false);
                ++paletteBuilds_;
            }
            palette = held.get();
            palette->begin();
        }
        while (batchStores_.size() <= slot) batchStores_.push_back(std::make_shared<BufferStore>(Scalar::F32, 0));
        BufferStore& store = *batchStores_[slot];
        const bool matrixResized = store.count() != g.size() * 16;
        if (matrixResized)
            store.resize(g.size() * 16);
        auto* matrices = reinterpret_cast<float*>(matrixResized ? store.data() : store.writableBytesNoDirty());
        std::size_t matrixOffset = 0;
        const bool uniform = std::any_of(g.begin(), g.end(), [&](std::size_t i) {
            return items[i].materialKey != items[g.front()].materialKey;
        });
        if (batchColors_.size() <= slot) batchColors_.resize(slot + 1);
        if (uniform && !batchColors_[slot]) batchColors_[slot] = std::make_shared<BufferStore>(Scalar::F32, 0);
        const bool colorResized = uniform && batchColors_[slot]->count() != g.size() * 3;
        if (colorResized) batchColors_[slot]->resize(g.size() * 3);
        auto* colors = uniform ? reinterpret_cast<float*>(colorResized ? batchColors_[slot]->data() : batchColors_[slot]->writableBytesNoDirty()) : nullptr;
        std::size_t colorOffset = 0;
        uint32_t paletteSlot = 0;
        bool anyMatrixChanged = false;
        bool anyColorChanged = false;
        for (std::size_t i : g) {
            const Object3D* placement = nullptr;
            if (palette) {
                SkinnedMesh& rig = *items[i].skinnedRig;
                const auto slot = paletteSlot++;
                placement = palette->writeRelative(slot, rig);
                // The rig's shadow copy reads the same root-relative slot instead of the skeleton's world palette, so a
                // rig has one palette a frame: the copy keeps its own model matrix (its shadow bounds read it) and its
                // bind pair folds the placement back in, meshWorld * (meshWorld^-1 * R) * (R^-1 * boneWorld * ...).
                const auto copy = placement ? shadowCopies_.find(&rig) : shadowCopies_.end();
                if (copy != shadowCopies_.end() && items[copy->second].boneMatrices == &rig.skeleton->boneMatrices) {
                    DrawItem& shadow = items[copy->second];
                    Matrix4 prefix;
                    prefix.multiplyMatrices(rig.bindMatrixInverse, placement->matrixWorld);
                    shadow.boneMatrices = &palette->matrices();
                    shadow.boneOffset = slot * palette->bones();
                    shadow.bindMatrix = Matrix4{}.elements;
                    shadow.bindMatrixInverse = toArray(prefix);
                }
            }
            // Relative palettes carry placement here; eager world palettes retain identity.
            const Matrix identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
            Matrix transform = placement ? toArray(placement->matrixWorld)
                                     : palette ? identity
                                               : items[i].matrixWorld;
            if (items[i].gpuJoints) {
                const auto* saved = reinterpret_cast<const float*>(std::as_const(*items[i].instanceMatrices).data());
                for (int k = 0; k < 16; ++k) transform[k] = saved[k];
            }
            for (double e : transform) {
                const float v = static_cast<float>(e);
                if (matrixResized) {
                    matrices[matrixOffset++] = v;
                } else {
                    if (matrices[matrixOffset] != v) {
                        matrices[matrixOffset] = v;
                        anyMatrixChanged = true;
                    }
                    ++matrixOffset;
                }
            }
            if (colors) {
                for (float c : items[i].material->color) {
                    if (colorResized) {
                        colors[colorOffset++] = c;
                    } else {
                        if (colors[colorOffset] != c) {
                            colors[colorOffset] = c;
                            anyColorChanged = true;
                        }
                        ++colorOffset;
                    }
                }
            }
            absorbed_[i] = true;
        }
        if (matrixResized) store.needsUpdate();
        else if (anyMatrixChanged) store.markAllDirty();
        if (colorResized) batchColors_[slot]->needsUpdate();
        else if (anyColorChanged) batchColors_[slot]->markAllDirty();
        // Every member is absorbed; move the first directly into the output, with no temporary push copy.
        static_assert(std::is_nothrow_move_constructible_v<DrawItem>);
        double groupMaxScale = 0.0;
        for (std::size_t k : g) {
            double s = items[k].shadowLodMaxScale;
            if (s <= 0.0) {
                Matrix4 m;
                m.elements = items[k].matrixWorld;
                s = m.getMaxScaleOnAxis();
            }
            if (s > groupMaxScale) groupMaxScale = s;
        }
        DrawItem& d = merged_.emplace_back(std::move(items[g.front()]));
        if (groupMaxScale > 0.0) d.shadowLodMaxScale = groupMaxScale;
        if (d.gpuJoints) {
            d.gpuJointRigs.clear();
            for (std::size_t i : g) d.gpuJointRigs.push_back(items[i].gpuJointRig);
            const std::size_t mergedIdx = merged_.size() - 1;
            for (uint32_t rigIdx : d.gpuJointRigs) claimedGpuRigBatch.try_emplace(rigIdx, mergedIdx);
        }
        if (batchCaches_.size() <= slot) batchCaches_.resize(slot + 1);
        d.cache = &batchCaches_[slot];
        d.sortOrigin = d.sortOrigin.value_or(std::array<double, 3>{d.matrixWorld[12], d.matrixWorld[13], d.matrixWorld[14]});
        d.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        d.instanceMatrices = &store;
        d.instanceCount = static_cast<uint32_t>(g.size());
        if (uniform) {
            d.instanceColors = batchColors_[slot].get();
            while (batchParams_.size() <= slot) batchParams_.push_back(std::make_unique<shader::StandardMaterial>());
            auto& params = *batchParams_[slot];
            params = *d.material;
            params.color = {1, 1, 1};
            d.material = &params;
        }
        if (palette) {
            palette->end();
            d.boneMatrices = &palette->matrices();
            if (paletteVersionCaches_.size() <= slot) paletteVersionCaches_.resize(slot + 1);
            auto& pv = paletteVersionCaches_[slot];
            uint64_t idHash = 14695981039346656037ull;
            for (std::size_t k : g) idHash = (idHash ^ items[k].id) * 1099511628211ull;
            const uint32_t count = static_cast<uint32_t>(g.size());
            if (pv.count != count || pv.idHash != idHash || pv.writes != palette->writes()) {
                pv.writes = palette->writes();
                pv.count = count;
                pv.idHash = idHash;
                ++pv.version;
            }
            d.boneVersion = pv.version;
            d.boneStride = palette->bones();
            d.bindMatrix = d.bindMatrixInverse = d.matrixWorld;
        }
        batchMembers_ += g.size();
    }
    // Transparent draws blend in submission order, so only a contiguous back-to-front stretch of one state may merge:
    // an interleaved draw (fire, particles) breaks the run, and the merged draw keeps the run's farthest member's
    // render-list origin, so the sort puts it back exactly where the run started. Blue glass and panels are ~120 of
    // these draws a frame; four or more in a row draw as one instanced item, blended in the run's own order.
    const auto det3x3Pos = [](const Matrix& m) {
        return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) +
                   m[8] * (m[1] * m[6] - m[2] * m[5]) >
               0.0;
    };
    const auto transparentBatchable = [&](const DrawItem& d) {
        // A sprite's vertex stage billboards from the model matrix alone (shader/sprite.cpp), so it never instances.
        return d.drawRange.full() && d.transparent && d.mainPass && !d.castShadow && !d.sprite && d.side != 2 && !d.background &&
               !d.boneMatrices && !d.gpuJoints && !d.skinnedRig && !d.morphGeometry && !d.instanceMatrices &&
               !d.indirect && !d.colors && !d.positionNode &&
               (!d.nodes || (!d.nodes->positionNode && !d.nodes->vertexNode)) &&
               (!d.attributes || d.attributes->empty()) && d.materialKey != nullptr && d.material != nullptr &&
               d.positions != nullptr && det3x3Pos(d.matrixWorld);
    };
    const auto sameTransparentRun = [](const DrawItem& a, const DrawItem& b) {
        // alphaHash and alphaToCoverage are material uniforms, so sameUniforms settles them with the rest.
        return a.kind == b.kind && a.topology == b.topology && a.renderOrder == b.renderOrder &&
               a.layers == b.layers && a.receiveShadow == b.receiveShadow && a.side == b.side &&
               a.blending == b.blending &&
               a.blendFactors == b.blendFactors && a.depthWrite == b.depthWrite && a.depthTest == b.depthTest &&
               a.colorWrite == b.colorWrite && a.forceSinglePass == b.forceSinglePass && a.positions == b.positions &&
               a.normals == b.normals && a.uvs == b.uvs && a.indices == b.indices &&
               (a.materialKey == b.materialKey ||
                (a.renderOrder == 0 && projection::detail::sameUniforms(*static_cast<const Material*>(a.materialKey),
                                                                      *static_cast<const Material*>(b.materialKey))));
    };
    std::vector<std::vector<std::size_t>> transparentRuns;
    std::vector<std::size_t> currentRun;
    const auto flushRun = [&] {
        if (currentRun.size() >= kMinBatchMembers) transparentRuns.push_back(currentRun);
        currentRun.clear();
    };
    for (const auto& [depth, item] : ordered) {
        const std::size_t i = std::size_t(item - items.data());
        const DrawItem& d = items[i];
        if (!d.transparent || absorbed_[i] || !transparentBatchable(d)) {
            flushRun();  // an opaque draw or an unmergeable one ends whatever run was open
            continue;
        }
        if (!currentRun.empty() && !sameTransparentRun(items[currentRun.front()], d)) flushRun();
        currentRun.push_back(i);
    }
    flushRun();
    std::size_t runOrdinal = 0;
    for (const std::vector<std::size_t>& run : transparentRuns) {
        const DrawItem& first = items[run.front()];
        const bool uniform = std::any_of(run.begin(), run.end(), [&](std::size_t k) {
            return items[k].materialKey != first.materialKey;
        });
        // A split material draws two runs in one frame, so each gets its own identity and slot: the same state's
        // second stretch needs its own instance buffer.
        uint64_t baseHash = first.renderOrder == 0
                                ? projection::detail::uniformHash(*static_cast<const Material*>(first.materialKey))
                                : std::hash<const void*>{}(first.materialKey);
        const auto mix = [&](std::size_t v) { baseHash = (baseHash ^ v) * 0x9e3779b1u; };
        mix(std::hash<const void*>{}(first.positions));
        mix(std::hash<const void*>{}(first.normals));
        mix(std::hash<const void*>{}(first.uvs));
        mix(std::hash<const void*>{}(first.indices));
        mix(std::size_t(first.renderOrder) * 31 + first.layers);
        mix(std::size_t(first.receiveShadow) * 7 + first.side);
        const uint64_t identity = (uint64_t{3} << 62) |
                                  ((baseHash * 0x9e3779b97f4a7c15ull + runOrdinal++) & ((uint64_t{1} << 62) - 1));
        ++batchGroups_;
        const auto slot = batchSlot(identity);
        while (batchStores_.size() <= slot) batchStores_.push_back(std::make_shared<BufferStore>(Scalar::F32, 0));
        BufferStore& store = *batchStores_[slot];
        // A run whose members, order and colours hold sends nothing to the GPU, as the opaque groups do.
        bool matricesChanged = store.count() != run.size() * 16;
        if (matricesChanged) store.resize(run.size() * 16);
        if (batchColors_.size() <= slot) batchColors_.resize(slot + 1);
        auto& colorStore = batchColors_[slot];
        if (uniform && !colorStore) colorStore = std::make_shared<BufferStore>(Scalar::F32, 0);
        bool colorsChanged = uniform && colorStore->count() != run.size() * 3;
        if (colorsChanged) colorStore->resize(run.size() * 3);
        const auto put = [](float& at, float value, bool& changed) {
            if (at == value) return;
            at = value;
            changed = true;
        };
        auto* matrices = reinterpret_cast<float*>(store.data());
        auto* colors = uniform ? reinterpret_cast<float*>(colorStore->data()) : nullptr;
        std::size_t matrixOffset = 0, colorOffset = 0;
        for (std::size_t k : run) {
            // The run's own order is the blend order: the farthest first, so the pixels composite as before.
            for (double e : items[k].matrixWorld)
                put(matrices[matrixOffset++], static_cast<float>(e), matricesChanged);
            if (colors)
                for (float c : items[k].material->color) put(colors[colorOffset++], c, colorsChanged);
            absorbed_[k] = true;
        }
        if (matricesChanged) store.needsUpdate();
        // Every member is absorbed; move the first (the farthest) directly into the output, as the opaque groups do.
        double runMaxScale = 0.0;
        for (std::size_t k : run) {
            double s = items[k].shadowLodMaxScale;
            if (s <= 0.0) {
                Matrix4 m;
                m.elements = items[k].matrixWorld;
                s = m.getMaxScaleOnAxis();
            }
            if (s > runMaxScale) runMaxScale = s;
        }
        DrawItem& d = merged_.emplace_back(std::move(items[run.front()]));
        if (runMaxScale > 0.0) d.shadowLodMaxScale = runMaxScale;
        const Matrix& fm = d.matrixWorld;
        std::array<double, 3> origin{fm[12], fm[13], fm[14]};
        if (!d.sortOrigin && d.sortCenter) {
            const auto& c = *d.sortCenter;
            origin = {fm[0] * c[0] + fm[4] * c[1] + fm[8] * c[2] + fm[12],
                      fm[1] * c[0] + fm[5] * c[1] + fm[9] * c[2] + fm[13],
                      fm[2] * c[0] + fm[6] * c[1] + fm[10] * c[2] + fm[14]};
        }
        d.sortOrigin = d.sortOrigin.value_or(origin);
        d.sortCenter = std::nullopt;
        d.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        d.instanceMatrices = &store;
        d.instanceCount = static_cast<uint32_t>(run.size());
        if (batchCaches_.size() <= slot) batchCaches_.resize(slot + 1);
        d.cache = &batchCaches_[slot];
        d.key = (uint64_t{2} << 62) | (identity & ((uint64_t{1} << 62) - 1));
        if (uniform) {
            if (colorsChanged) colorStore->needsUpdate();
            d.instanceColors = colorStore.get();
            while (batchParams_.size() <= slot) batchParams_.push_back(std::make_unique<shader::StandardMaterial>());
            auto& params = *batchParams_[slot];
            params = *d.material;
            params.color = {1, 1, 1};
            d.material = &params;
        }
        batchMembers_ += run.size();
    }
    if (merged_.empty())
        return;
    // Compacted in place, in the same order: the draws before the first member stay where they are. A draw is 1.4 KB,
    // and copying every draw of the frame into a second list cost the stress lab's crowd 0.1 ms (PRD-878).
    std::size_t kept = std::size_t(std::find(absorbed_.begin(), absorbed_.end(), true) - absorbed_.begin());
    for (std::size_t i = kept; i < items.size(); ++i)
        if (!absorbed_[i]) items[kept++] = std::move(items[i]);
    items.erase(items.begin() + std::ptrdiff_t(kept), items.end());
    items.insert(items.end(), std::make_move_iterator(merged_.begin()), std::make_move_iterator(merged_.end()));
}

namespace {

// Two settled casters share one shadow batch only when their AutoLOD chains draw the same rungs. A clone's chain
// is its own object with equal content and must group with its twin, and two different chains never merge.
bool sameLodChain(const shadows::ShadowLodChain* a, const shadows::ShadowLodChain* b) {
    if (a == b) return true;
    if ((a == nullptr) != (b == nullptr)) return false;
    if (a->rungs.size() != b->rungs.size() || a->errors.size() != b->errors.size()) return false;
    for (std::size_t k = 0; k < a->rungs.size(); ++k)
        if (a->rungs[k].get() != b->rungs[k].get()) return false;
    for (std::size_t k = 0; k < a->errors.size(); ++k)
        if (std::bit_cast<uint64_t>(a->errors[k]) != std::bit_cast<uint64_t>(b->errors[k])) return false;
    return true;
}

// FNV-1a over exactly what sameLodChain compares, so equal chains fold into one group, its one identity and its
// one slot: a shadow batch keeps its buffers while its chain holds, and two chains never share a row.
std::size_t lodChainHash(const shadows::ShadowLodChain* chain) {
    if (chain == nullptr) return 0;
    uint64_t h = 14695981039346656037ull;
    const auto fold = [&h](uint64_t v) { h = (h ^ v) * 1099511628211ull; };
    fold(chain->rungs.size());
    for (const auto& rung : chain->rungs) fold(static_cast<uint64_t>(std::hash<const void*>{}(rung.get())));
    fold(chain->errors.size());
    for (double error : chain->errors) fold(std::bit_cast<uint64_t>(error));
    return static_cast<std::size_t>(h ^ (h >> 32));
}

}  // namespace

// Capture members while their scene/material cache lines are hot. DrawItems are made only for
// submitted draws; sorting and packing touch compact arrays rather than the authored object graph.
void RenderDatabase::addBatchMesh(const Mesh& mesh, Record& record, bool mainPass, bool shadowCaster,
                                  const shadows::ShadowLodChain* lodChain) {
    const auto& geometry = record.buffers;
    const uint32_t layers = Layers::bits(mesh.layers().mask);
    const auto same = [&](std::size_t index) {
        const MeshGroup& group = meshGroups_[index];
        const auto& member = batchMeshes_[group.members.front()];
        const Mesh& first = *member.mesh;
        return ((record.geometry == member.record->geometry && record.geometryRevision == member.record->geometryRevision) ||
                group.geometry == geometry) && first.renderOrder() == mesh.renderOrder() &&
               member.shadowCaster == shadowCaster && first.receiveShadow() == mesh.receiveShadow() &&
               member.mainPass == mainPass && member.layers == layers && sameLodChain(group.lodChain, lodChain) &&
               first.material->type == mesh.material->type &&
               (first.material == mesh.material ||
                (mesh.renderOrder() == 0 && projection::detail::sameUniforms(*first.material, *mesh.material)));
    };
    std::size_t group;
    if (lastMeshGroup_ && same(*lastMeshGroup_)) {
        group = *lastMeshGroup_;
    } else {
        std::size_t hash = mesh.renderOrder() == 0 ? projection::detail::uniformHash(*mesh.material)
                                                   : std::hash<const void*>{}(mesh.material.get());
        const auto mix = [&](std::size_t v) { hash = (hash ^ v) * 0x9e3779b1u; };
        for (const auto* buffer : geometry)
            mix(std::hash<const void*>{}(buffer));
        mix(static_cast<std::size_t>(mesh.renderOrder()));
        mix(static_cast<std::size_t>(shadowCaster));
        mix(mesh.receiveShadow());
        mix(static_cast<std::size_t>(mainPass));
        mix(static_cast<std::size_t>(layers));
        mix(lodChainHash(lodChain));
        auto& bucket = meshCandidates_[hash];
        const auto found = std::find_if(bucket.begin(), bucket.end(), same);
        if (found == bucket.end()) {
            group = meshGroupCount_++;
            const uint64_t identity = uint64_t(hash) * 0x9e3779b97f4a7c15ull + bucket.size();
            bucket.push_back(group);
            if (group == meshGroups_.size()) meshGroups_.push_back({geometry, {}});
            else {
                auto& reused = meshGroups_[group];
                reused.geometry = geometry;
                reused.members.clear();
                reused.firstMaterial = nullptr;
                reused.orderedIds = true;
                reused.uniform = false;
                reused.dirtyCount = 0;
                reused.lodChain = nullptr;
                reused.lodMaxScale = 0.0;
            }
            meshGroups_[group].identity = identity;
            meshGroups_[group].firstMaterial = mesh.material.get();
        } else
            group = *found;
        lastMeshGroup_ = group;
    }
    auto& target = meshGroups_[group];
    if (mesh.material.get() != target.firstMaterial) target.uniform = true;
    if (record.lastDirtyFrame16 == static_cast<uint16_t>(frame_)) ++target.dirtyCount;
    if (!target.members.empty() && batchMeshes_[target.members.back()].id > mesh.id())
        target.orderedIds = false;
    target.members.push_back(batchMeshes_.size());
    // The row reads its chain at the widest member scale: one rung serves every caster of the batch. Three square
    // roots per member per frame, so the record keeps the answer until the member's revision moves.
    target.lodChain = lodChain;
    if (lodChain != nullptr ||
        (shadowCaster && autoShadowLodFor(record.canonical, nullptr, nullptr) != nullptr)) {
        const uint32_t rev = static_cast<uint32_t>(mesh.revision());
        if (!record.maxScaleValid || record.maxScaleRevision != rev) {
            record.cachedMaxScale = mesh.matrixWorld.getMaxScaleOnAxis();
            record.maxScaleRevision = rev;
            record.maxScaleValid = true;
        }
        target.lodMaxScale = std::max(target.lodMaxScale, record.cachedMaxScale);
    }
    const auto& m = mesh.matrixWorld.elements;
    const auto& p = batchProjView_;
    // A shadow-only member's row order is the scene's id order, never the camera's: skipping the projection
    // leaves an orbiting camera rewriting none of a settled shadow batch's instance matrices.
    const double depth = mainPass ? (p[2] * m[12] + p[6] * m[13] + p[10] * m[14] + p[14]) /
                                        (p[3] * m[12] + p[7] * m[13] + p[11] * m[14] + p[15])
                                  : 0.0;
    batchMeshes_.push_back(
        {&mesh, mesh.material.get(), depth, mesh.id(), mesh.renderOrder(), &record, mainPass, layers, shadowCaster});
}

std::size_t RenderDatabase::batchSlot(uint64_t identity) {
    if (!features().batchSlotReuse) return batchGroups_ - 1;  // RenderFeatures::web(): a batch takes the next slot each frame
    auto [slot, fresh] = batchSlotOf_.try_emplace(identity, 0);
    if (fresh) {
        if (batchSlotFree_.empty()) {
            slot->second = batchSlotSeen_.size();
            batchSlotSeen_.push_back(0);
        } else {
            slot->second = batchSlotFree_.back();
            batchSlotFree_.pop_back();
        }
    }
    batchSlotSeen_[slot->second] = frame_;
    return slot->second;
}

void RenderDatabase::batchMeshes(std::vector<DrawItem>& items) {
    const auto before = [&](std::size_t x, std::size_t y) {
        const auto& a = batchMeshes_[x];
        const auto& b = batchMeshes_[y];
        if (a.order != b.order)
            return a.order < b.order;
        if (a.depth != b.depth)
            return a.depth < b.depth;
        return a.id < b.id;
    };
    // Filled only for the groups that take the radix path below: a shadow-only or sub-256 batch sorts without them.
    depthKeys_.resize(batchMeshes_.size());
    floatKeys_.resize(batchMeshes_.size());
    const auto idBefore = [&](std::size_t a, std::size_t b) { return batchMeshes_[a].id < batchMeshes_[b].id; };
    for (std::size_t slot = 0; slot < meshGroupCount_; ++slot) {
        auto& group = meshGroups_[slot];
        auto& members = group.members;
        // A shadow-only batch draws every member as a page caster, whose row order is the scene's: sort by id and
        // stop, so an orbiting camera rewrites no instance matrices (no camera-depth sort, ever).
        if (!members.empty() && !batchMeshes_[members.front()].mainPass) {
            if (!group.orderedIds) std::sort(members.begin(), members.end(), idBefore);
            continue;
        }
        if (members.size() < 256 || std::any_of(members.begin(), members.end(), [&](std::size_t i) {
                return !std::isfinite(batchMeshes_[i].depth);
            })) {
            std::sort(members.begin(), members.end(), before);
            continue;
        }
        // Group flags already fix renderOrder. Stable depth radix preserves the id tie-break,
        // with bounded linear work even when every mesh moves. Signed zero sorts as one depth.
        for (auto i : members) {
            const double depth = batchMeshes_[i].depth == 0 ? 0.0 : batchMeshes_[i].depth;
            const auto bits = std::bit_cast<uint64_t>(depth);
            depthKeys_[i] = bits >> 63 ? ~bits : bits ^ (uint64_t{1} << 63);
            // The depth rounded to float32: never out of order against the double, so four radix passes
            // order everything but the keys that round together, which the pass after them settles.
            const auto narrow = std::bit_cast<uint32_t>(static_cast<float>(depth));
            floatKeys_[i] = narrow >> 31 ? ~narrow : narrow ^ (uint32_t{1} << 31);
        }
        if (!group.orderedIds)
            std::sort(members.begin(), members.end(), idBefore);
        sortScratch_.resize(members.size());
        uint32_t varying = 0;
        const uint32_t first = floatKeys_[members.front()];
        for (auto i : members) varying |= floatKeys_[i] ^ first;
        for (unsigned shift = 0; shift < 32; shift += 8) {
            if (((varying >> shift) & 255) == 0) continue;
            std::array<std::size_t, 256> offsets{};
            for (auto i : members) ++offsets[(floatKeys_[i] >> shift) & 255];
            std::size_t total = 0;
            for (auto& offset : offsets) { const auto count = offset; offset = total; total += count; }
            for (auto i : members) sortScratch_[offsets[(floatKeys_[i] >> shift) & 255]++] = i;
            members.swap(sortScratch_);
        }
        // Depths that round to the same float keep id order from the stable passes; put each such
        // run in exact depth order, with the id as the tie-break the scene order already gave.
        for (std::size_t at = 0; at < members.size();) {
            std::size_t end = at + 1;
            while (end < members.size() && floatKeys_[members[end]] == floatKeys_[members[at]]) ++end;
            if (end - at > 1)
                std::sort(members.begin() + at, members.begin() + end, [&](std::size_t a, std::size_t b) {
                    return depthKeys_[a] != depthKeys_[b] ? depthKeys_[a] < depthKeys_[b]
                                                          : batchMeshes_[a].id < batchMeshes_[b].id;
                });
            at = end;
        }
    }
    for (std::size_t groupIndex = 0; groupIndex < meshGroupCount_; ++groupIndex) {
        const auto& group = meshGroups_[groupIndex];
        const auto& members = group.members;
        if (members.size() < kMinBatchMembers) {
            for (std::size_t index : members) {
                const auto& member = batchMeshes_[index];
                const Mesh& mesh = *member.mesh;
                DrawItem item = refresh(mesh, record(mesh, *member.record));
                item.mainPass = member.mainPass;
                item.castShadow = member.shadowCaster;
                item.layers = member.layers;
                items.push_back(std::move(item));
            }
            continue;
        }
        const auto& firstMember = batchMeshes_[members.front()];
        const Mesh& first = *firstMember.mesh;
        DrawItem d = refresh(first, record(first, *firstMember.record));
        d.mainPass = firstMember.mainPass;
        d.castShadow = firstMember.shadowCaster;
        d.layers = firstMember.layers;
        // PRD-754: the group, not its nearest member, keys the draw, so culling a member moves no uniform slot. The id
        // stays the member's: it breaks three's depth ties, and with it the winner of two coplanar draws.
        d.key = uint64_t{1} << 62 | (group.identity & ((uint64_t{1} << 62) - 1));
        ++batchGroups_;
        const auto slot = batchSlot(group.identity);
        if (batchCaches_.size() <= slot) batchCaches_.resize(slot + 1);
        d.cache = &batchCaches_[slot];
        while (batchStores_.size() <= slot) batchStores_.push_back(std::make_shared<BufferStore>(Scalar::F32, 0));
        auto& matrices = *batchStores_[slot];
        const bool uniform = group.uniform;
        if (batchColors_.size() <= slot)
            batchColors_.resize(slot + 1);
        if (uniform && !batchColors_[slot])
            batchColors_[slot] = std::make_shared<BufferStore>(Scalar::F32, 0);
        if (batchStoreCaches_.size() <= slot) batchStoreCaches_.resize(slot + 1);
        auto& sc = batchStoreCaches_[slot];
        const uint32_t memberCount = static_cast<uint32_t>(members.size());
        const bool resizedMat = matrices.count() < members.size() * 16;
        if (resizedMat) matrices.resize(members.size() * 24);
        const bool resizedCol = uniform && batchColors_[slot]->count() < members.size() * 3;
        if (resizedCol) batchColors_[slot]->resize(members.size() * 9 / 2);

        const auto computeOrderHash = [&]() {
            uint64_t h = 14695981039346656037ull;
            for (std::size_t i : members) h = (h ^ batchMeshes_[i].id) * 1099511628211ull;
            return h;
        };
        const bool lowDirty = group.dirtyCount <= 32;
        // A member's move is counted dirty in the one prepare that tracked it. When this slot skipped that prepare (a
        // second camera, a compile or environment pass grouped the member under another key), its rows missed the
        // move: only a slot written by the previous prepare may keep or patch its rows.
        const bool maybeSame = lowDirty && !resizedMat && !resizedCol && sc.identity == group.identity &&
                               sc.count == memberCount && sc.uniform == uniform &&
                               sc.epoch == matrices.epoch() && sc.frame + 1 == frame_;
        sc.frame = frame_;
        uint64_t orderHash = 0;
        bool sameOrder = false;
        if (maybeSame) {
            orderHash = computeOrderHash();
            sameOrder = (sc.orderHash == orderHash);
        }
        if (sameOrder && group.dirtyCount == 0) {
            // Completely unchanged batch in the same draw order: preserve BufferStore stamp (0 copies, 0 GPU uploads).
        } else if (sameOrder) {
            bool anyMat = false, anyCol = false;
            const uint16_t curFrame16 = static_cast<uint16_t>(frame_);
            for (std::size_t i = 0; i < members.size(); ++i) {
                const auto& member = batchMeshes_[members[i]];
                if (member.record->lastDirtyFrame16 != curFrame16) continue;
                // Read the authored transform and colour here, not a copy taken during projection.
                const auto& m = member.mesh->matrixWorld.elements;
                float tmp[16];
                for (int k = 0; k < 16; ++k) tmp[k] = static_cast<float>(m[k]);
                matrices.write(uint64_t(i) * 16 * sizeof(float), tmp, 16 * sizeof(float));
                anyMat = true;
                if (uniform) {
                    const std::array<float, 3> rgb{static_cast<float>(member.material->color.r),
                                                   static_cast<float>(member.material->color.g),
                                                   static_cast<float>(member.material->color.b)};
                    batchColors_[slot]->write(uint64_t(i) * 3 * sizeof(float), rgb.data(), 3 * sizeof(float));
                    anyCol = true;
                }
            }
            if (anyMat) matrices.needsUpdate();
            if (anyCol) batchColors_[slot]->needsUpdate();
        } else {
            if (lowDirty) {
                if (!maybeSame) orderHash = computeOrderHash();
                sc.identity = group.identity;
                sc.epoch = matrices.epoch();
                sc.orderHash = orderHash;
                sc.count = memberCount;
                sc.uniform = uniform;
            } else {
                sc.count = 0;
            }
            auto* matrix = reinterpret_cast<float*>(matrices.data());
            auto* color = uniform ? reinterpret_cast<float*>(batchColors_[slot]->data()) : nullptr;
            for (std::size_t i = 0; i < members.size(); ++i) {
#if defined(__GNUC__) && !defined(__EMSCRIPTEN__)
                if (i + 16 < members.size()) {
                    const auto& next = batchMeshes_[members[i + 16]];
                    TN_PREFETCH(next.mesh->matrixWorld.elements.data(), 0, 3);
                    if (color) TN_PREFETCH(&next.material->color, 0, 3);
                }
#endif
                const auto& member = batchMeshes_[members[i]];
                const auto& m = member.mesh->matrixWorld.elements;
                for (int k = 0; k < 16; ++k) matrix[k] = static_cast<float>(m[k]);
                matrix += 16;
                if (color) {
                    const Color& c = member.material->color;
                    color[0] = static_cast<float>(c.r);
                    color[1] = static_cast<float>(c.g);
                    color[2] = static_cast<float>(c.b);
                    color += 3;
                }
            }
            matrices.needsUpdate();
            if (uniform) batchColors_[slot]->needsUpdate();
        }
        // A shadow batch carries the AutoLOD chain its members share, so a page draws the row's chain without a
        // per-caster lookup; every other draw leaves both fields clear (refresh resets them).
        if (group.lodChain != nullptr) d.shadowLodChain = group.lodChain;
        if (group.lodMaxScale > 0.0) d.shadowLodMaxScale = std::max(d.shadowLodMaxScale, group.lodMaxScale);
        d.sortOrigin = {d.matrixWorld[12], d.matrixWorld[13], d.matrixWorld[14]};
        d.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        d.instanceMatrices = &matrices;
        d.instanceCount = static_cast<uint32_t>(members.size());
        // The slot's copy of the material, not the nearest member's: its address stays the draw's state key.
        while (batchParams_.size() <= slot) batchParams_.push_back(std::make_unique<shader::StandardMaterial>());
        *batchParams_[slot] = *d.material;
        if (uniform) {
            d.instanceColors = batchColors_[slot].get();
            batchParams_[slot]->color = {1, 1, 1};
        }
        d.material = batchParams_[slot].get();
        items.push_back(std::move(d));
        batchMembers_ += members.size();
    }
}

const std::vector<DrawItem>& RenderDatabase::prepare(Object3D& scene, Camera& camera, LightState& lights, Object3D* targetScene, bool virtualShadows) {
    virtualShadows_ = virtualShadows;
    if (!gpuPreparing_ && gpuJoints_) { gpuJoints_->revoke(); gpuJoints_.reset(); }
    using Clock = std::chrono::steady_clock;
    const auto start = profiling ? Clock::now() : Clock::time_point{};
    if (targetScene && targetScene != &scene && targetScene->matrixWorldAutoUpdate) targetScene->updateMatrixWorld();
    ++frame_;
    if (frame_ % 256 == 0) batchHiddenChildren_.clear();  // a removed parent leaves no entry behind
    mapSeen_ = 0;
    ++projection::detail::uniformEpoch();
    diagnostics_.clear();
    hemisphere_ = 0;
    // Renderer.render: world matrices first, then the camera in the renderer's coordinate system.
    // Fusion is safe only when matrix updates and light queries cannot run authored hooks.
    // Recheck the public child vector before any update: callers can reorder or replace its slots.
    // A reflection pass of this frame finds them current and leaves the fused walk, which updates, off.
    const bool fresh = std::exchange(matricesFresh_, false);
    const auto& cameraType = typeid(camera);
    bool flat = !fresh && typeid(scene) == typeid(Scene) && scene.matrixWorldAutoUpdate && camera.parent == nullptr &&
                camera.children.empty() && !shadowMapEnabled && (cameraType == typeid(PerspectiveCamera) ||
                                      cameraType == typeid(OrthographicCamera) || cameraType == typeid(Camera));
    if (flat) {
        flatPlainMeshes_.resize(scene.children.size());
        for (std::size_t i = 0; i < scene.children.size(); ++i) {
            const auto* child = scene.children[i];
            const auto& type = typeid(*child);
            const bool mesh = type == typeid(Mesh);
            flatPlainMeshes_[i] = mesh;
            if (child->parent != &scene || !child->children.empty()) { flat = false; break; }
            if (mesh) continue;
            const Object3D* target = nullptr;
            if (type == typeid(DirectionalLight)) target = static_cast<const DirectionalLight*>(child)->target.get();
            if (type == typeid(SpotLight)) target = static_cast<const SpotLight*>(child)->target.get();
            const bool light = type == typeid(Light) || type == typeid(AmbientLight) ||
                               type == typeid(PointLight) || type == typeid(HemisphereLight) ||
                               (target && typeid(*target) == typeid(Object3D) && target->parent == nullptr);
            if (!light) {
                flat = false;
                break;
            }
        }
    }
    bool force = false;
    worldsFreshSince_ = 0;
    if (flat) {
        worldsFreshSince_ = Object3D::matrixEvaluations() + 1;
        ++matrixWalks_;
        force = scene.updateMatrixWorldSelf();
    } else if (scene.matrixWorldAutoUpdate && !fresh) {
        worldsFreshSince_ = Object3D::matrixEvaluations() + 1;
        ++matrixWalks_;
        scene.updateMatrixWorld();
    }
    if (gpuJoints_ && !gpuJoints_->current()) {
        gpuJoints_->revoke(); gpuJoints_.reset();
        worldsFreshSince_ = Object3D::matrixEvaluations() + 1;
        scene.updateMatrixWorld(true); // The external matrix pass may already have skipped Bones.
    }
    if (camera.parent == nullptr && camera.matrixWorldAutoUpdate)
        camera.updateMatrixWorld();
    if (camera.coordinateSystem != CoordinateSystem::WebGPU) {
        camera.coordinateSystem = CoordinateSystem::WebGPU;
        if (auto* p = dynamic_cast<PerspectiveCamera*>(&camera))
            p->updateProjectionMatrix();
        if (auto* o = dynamic_cast<OrthographicCamera*>(&camera))
            o->updateProjectionMatrix();
    }
    flatParentIdentity_ = flat && scene.matrixWorld.elements == Matrix4{}.elements;
    items_.clear();
    items_.reserve(previousDrawCount_);
    dirtyPrimitives_.clear();
    auto& items = items_;
    const auto matrices = profiling ? Clock::now() : Clock::time_point{};
    lights = LightState{};
    lights.hemisphereSky = lights.hemisphereGround = {0, 0, 0};
    // r187 src/renderers/common/Renderer.js:1031 rewrites PCFSoftShadowMap to PCFShadowMap on the next render (its
    // filter slot is null in ShadowNode.js:117), so every directional and spot map reads PCFShadowFilter.
    if (shadowMapType == PCFSoftShadowMap) shadowMapType = 1;  // PCFShadowMap; three has no other map filter here
    callbacks_.clear();
    direct_.clear();
    static std::atomic<uint64_t> prepares{0};
    prepareId_ = ++prepares;
    batchMeshes_.clear();
    meshGroupCount_ = 0;
    meshCandidates_.clear();
    lastMeshGroup_.reset();
    Matrix4 projectionView;
    projectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    batchProjView_ = toArray(projectionView);
    frustum_.setFromProjectionMatrix(projectionView, camera.coordinateSystem, camera.reversedDepth());
    // A childless plain mesh drawn alone (a render target's full-screen quad) has no light, shadow or batch partner:
    // the passes that only find those are skipped while the state they would clear is already clear.
    const bool standalone = !targetScene && scene.children.empty() &&
                            dynamic_cast<const Mesh*>(&scene) && !dynamic_cast<const SkinnedMesh*>(&scene);
    if (!standalone || !shadowFrustums_.empty() || !virtualControls_.empty() || !shadowByLight_.empty() ||
        anyControlPinOrTrack_ || anyControlLods_ || shadowPointLightActive_)
        collectShadowFrustums(targetScene ? *targetScene : scene, camera);
    if (flat) flatRecords_.resize(scene.children.size());
    else flatRecords_.clear();
    // Off the flat lane, the scene's plain meshes still find their records by scene order, not by hash.
    slotRecords_.resize(scene.children.size());
    slotRoot_ = flat ? nullptr : &scene;
    project(scene, camera, items, lights, flat, force);
    slotRoot_ = nullptr;
    if (targetScene && targetScene != &scene) {
        // A compiled subtree is lit by its scene: the lights that a walk of the scene would reach, without the walk.
        for (Object3D* light : lightsUnder(*targetScene)) {
            const Object3D* node = light;
            while (node && node != &scene && !node->batchHidden() && !node->skipsGpuJointSubtree() &&
                   (compiling_ || node->visible()))
                node = node == targetScene ? nullptr : node->parent;
            if (!node && light->layers().test(camera.layers())) collectLight(*light, camera, lights, true);
        }
    }
    const auto projected = profiling ? Clock::now() : Clock::time_point{};
    // three's LightsNode sorts its lights by id; the direct terms are summed in that order.
    std::stable_sort(direct_.begin(), direct_.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    for (const auto& [id, light] : direct_) { lights.direct.push_back(light); lights.direct.back().id = id; }
    lights.sceneDirect = lights.direct.size();
    // NodeMaterial.lightsNode sums the lights it lists wherever they live, a first-person rig's outside the scene too.
    // They follow the scene's own, and each keeps its place while nothing that lists it draws, so a rig that comes or
    // goes moves no other program's light layout.
    direct_.clear();
    std::vector<std::pair<uint64_t, std::weak_ptr<const void>>> collected;
    const auto collectListed = [&](const shader::graph::Node& listed) {
        if (!listed) return;
        for (const auto& entry : listed->args) {
            auto& light = *static_cast<Light*>(const_cast<void*>(entry->object.get()));  // its shadow camera moves
            const uint64_t id = light.id();
            const auto has = [id](const auto& list, auto key) { return std::any_of(list.begin(), list.end(), [&](const auto& l) { return key(l) == id; }); };
            if (has(collected, [](const auto& l) { return l.first; }) || has(lights.direct, [](const auto& l) { return l.id; }) ||
                has(lights.ambients, [](const auto& l) { return l.first; }) || has(lights.hemispheres, [](const auto& l) { return l.id; }))
                continue;
            collected.emplace_back(id, entry->object);
            collectLight(light, camera, lights, false);
        }
    };
    for (const DrawItem& item : items) if (item.nodes) collectListed(item.nodes->lightsNode);
    for (const auto& member : batchMeshes_) if (member.mesh->material) collectListed(member.mesh->material->nodes.lightsNode);
    std::stable_sort(direct_.begin(), direct_.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    // An undrawn light's place holds an empty light, which no program reads: it costs neither a term nor a shadow map.
    if (!direct_.empty()) {
        std::lock_guard lock(listedLightsMutex);
        for (const auto& [id, light] : direct_) {
            const auto owner = std::find_if(collected.begin(), collected.end(), [&](const auto& l) { return l.first == id; });
            auto place = std::find_if(listedLights.begin(), listedLights.end(), [&](const auto& l) { return l.first == id; });
            if (place == listedLights.end())  // a new light takes the place of one that is gone
                place = std::find_if(listedLights.begin(), listedLights.end(), [](const auto& l) { return l.second.expired(); });
            if (place == listedLights.end()) place = listedLights.insert(place, *owner);
            else *place = *owner;
            const std::size_t at = lights.sceneDirect + std::size_t(place - listedLights.begin());
            if (lights.direct.size() <= at) lights.direct.resize(at + 1);
            lights.direct[at] = light;
            lights.direct[at].id = id;
        }
    }
    // Callbacks may detach members or edit their transforms. Snapshot their draws before invoking
    // any hook, just as the exact path does; the common hook-free path stays compact.
    if (!callbacks_.empty()) {
        for (const auto& member : batchMeshes_) {
            auto& item = refresh(*member.mesh, record(*member.mesh, *member.record));
            item.batchable = true;
            item.mainPass = member.mainPass;
            item.castShadow = member.shadowCaster;
            item.layers = member.layers;
            items.push_back(item);
        }
        batchMeshes_.clear();
        meshGroupCount_ = 0;
    }
    // three's onBeforeRender, before the object is drawn: after projection, so a callback that edits
    // the scene cannot invalidate the traversal, and before submission, so a uniform it sets (a
    // material colour) reaches this frame. A callee that threw is a diagnostic, never a crash.
    if (gpuJoints_ && !callbacks_.empty()) {
        if (compiling_ && std::none_of(items.begin(), items.end(), [](const DrawItem& item) { return bool(item.gpuJoints); })) {
            gpuJoints_.reset(); // An unrelated compile root does not own the borrowed plan.
        } else {
            gpuJoints_->revoke(); gpuJoints_.reset();
            scene.updateMatrixWorld(true);
            return prepare(scene, camera, lights, targetScene, virtualShadows);
        }
    }
    for (const PendingCallback& p : callbacks_) {
        const RenderCallback callback = p.mesh->onBeforeRender;
        if (!callback)
            continue;
        std::string error;
        if (!(*callback)({&scene, &camera, p.mesh->geometry, p.mesh->material}, error))
            diagnostics_.push_back("TN_CALLBACK_FAILED onBeforeRender: " + error);
        p.record->draw->params = paramsOf(*p.record->material);
        // The callback may have moved the material after refresh() signed it: the draw's new stamp retires every
        // program cached against the old signature (the shadow row's depth program keys on it), and the next frame
        // refreshes in full. The draw list's copies of the record were made before the callbacks ran, so they move
        // with it.
        const uint64_t stamp = p.record->draw->item.variantStamp = ++variantStamps_;
        residencyTouched_.push_back(p.mesh->id());
        auto& draw = *p.record->draw;
        indirectOf(*p.mesh, draw.item, draw.indirectStore);
        for (DrawItem& item : items) {
            if (item.cache != &p.record->cache) continue;
            item.variantStamp = stamp;
            item.indirect = draw.item.indirect;
            item.indirectOffset = draw.item.indirectOffset;
        }
        p.record->materialResolved = false;
    }
    ranCallbacks_ = !callbacks_.empty();
    callbacks_.clear();
    if (hemisphere_ > 1)
        diagnostics_.push_back("TN_NATIVE_LIGHTS_UNSUPPORTED: " + std::to_string(hemisphere_) +
                               " hemisphere lights; one is drawn");
    for (auto& r : flatRecords_) if (r.seen != frame_) {
        if (r.dirtyTracked)
            dirtyPrimitives_.push_back(
                DirtyPrimitive{r.meshId, false, false, false, false, true, removeTrackedState(r), Box3{}});
        r = Record{};
    }
    // A chain unseen for 256 renders leaves the cache: its bone may be gone, and the entry never reads its pointer.
    if (frame_ % 256 == 0) {
        const auto unseen = [&](const auto& entry) { return frame_ - entry.second.seen > 256; };
        std::erase_if(boneChains_, unseen);
        std::erase_if(graphSources_, unseen);  // every draw's material asks again below
    }
    // Objects that left the scene leave the database.
    // When every record in the map was seen this render, there is nothing to sweep.
    bool erased = false;
    if (mapSeen_ != records_.size()) ++recordSweeps_;
    for (auto it = mapSeen_ == records_.size() ? records_.end() : records_.begin(); it != records_.end();) {
        if (it->second.seen != frame_) {
            if (it->second.dirtyTracked)
                dirtyPrimitives_.push_back(DirtyPrimitive{it->second.meshId, false, false, false, false, true,
                                                          removeTrackedState(it->second), Box3{}});
            if (it->second.cacheId < byId_.size()) byId_[it->second.cacheId] = nullptr;
            it = records_.erase(it);
            erased = true;
        } else {
            ++it;
        }
    }
    if (erased) std::fill(slotRecords_.begin(), slotRecords_.end(), nullptr);  // one of these may have been erased
    batchGroups_ = batchMembers_ = 0;
    for (auto slot = batchSlotOf_.begin(); features().batchSlotReuse && slot != batchSlotOf_.end();) {
        if (frame_ - batchSlotSeen_[slot->second] <= 600) { ++slot; continue; }
        batchSlotFree_.push_back(slot->second);
        slot = batchSlotOf_.erase(slot);
    }
    const auto beforeBatch = profiling ? Clock::now() : Clock::time_point{};
    if (batching) {
        // One unskinned draw merges with nothing (a group needs kMinBatchMembers): no sort, no projection verdict.
        // A settled mesh waits in batchMeshes_, which still turns it into its draw.
        if (!standalone || items.size() > 1) {
            CameraState state;
            state.matrixWorldInverse = toArray(camera.matrixWorldInverse);
            state.projectionMatrix = toArray(camera.projectionMatrix);
            const auto filter = virtualShadows_ ? Renderer::BatchFilter::Virtual : Renderer::BatchFilter::Standard;
            batch(items, scene, Renderer::sortDraws(items, state, filter));
        }
        batchMeshes(items);
    }
    // A draw that still reads a skeleton's world palette (a rig drawn alone, a shadow copy whose rig kept no slot)
    // runs that skeleton's held update now; a batch's root-relative slots read none (PRD-878).
    for (DrawItem& item : items)
        if (item.skinnedRig && item.skinnedRig->skeleton && item.boneMatrices == &item.skinnedRig->skeleton->boneMatrices) {
            item.skinnedRig->skeleton->ensureWorldPalette();
            item.boneVersion = item.skinnedRig->skeleton->boneMatricesVersion();
        }
    const auto batched = profiling ? Clock::now() : Clock::time_point{};
    // Resolve the scene fallback every frame: environment can change without a material version bump.
    const Scene* world = dynamic_cast<const Scene*>(&scene);
    if (!world && targetScene) world = dynamic_cast<const Scene*>(targetScene);
    const Matrix sceneEnvRotation = [&]() -> Matrix {
        Matrix4 rotation;
        if (world)
            rotation.makeRotationFromEuler(world->environmentRotation).transpose();
        return toArray(rotation);
    }();
    static constexpr Matrix kIdentityMatrix{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    // `Material::maps` is a std::map keyed by std::string: a literal look-up builds a temporary key per draw.
    static const std::string kEnvMap = "envMap";
    for (DrawItem& item : items) {
        const Material& source = *static_cast<const Material*>(item.materialKey);
        item.fog = world && source.fog ? world->fog.get() : nullptr;
        // three's scene.fogNode replaces scene.fog: the draw's program mixes the node's colour and factor instead.
        // Written into the record's own graph, which the next refresh of that draw rewrites from its material.
        item.nodes->fogNode = nullptr;
        if (world && source.fog && world->fogNode) { item.nodes->fogNode = world->fogNode; item.fog = nullptr; }
        // three's materialEnvRotation: the scene's environmentRotation when the scene has an
        // environment and the material no envMap, else the material's envMapRotation (identity here).
        const GraphSources& sources = graphSources(source);
        item.pmremMap = sources.texture;
        // One `envMap` look-up per draw, skipped outright when the material carries no maps.
        const Texture* env = nullptr;
        if (!source.maps.empty()) {
            const auto found = source.maps.find(kEnvMap);
            if (found != source.maps.end()) env = found->second.get();
        }
        // The render publishes each mirror pass's view on the material's sources (the cached entry, which
        // outlives the frame), so the draw binds the view that pass drew this frame.
        item.reflectors = sources.reflectors.empty() ? nullptr : &const_cast<GraphSources&>(sources).reflectorViews;
        item.nodeTextures = sources.textures.empty() ? nullptr : &sources.textures;
        item.nodeStorages = sources.storages.empty() ? nullptr : &sources.storages;
        if (item.pmremMap) {
            item.pmremRotation = (world && world->environment && env == nullptr) ? sceneEnvRotation : kIdentityMatrix;
        }
        if (item.kind != MaterialKind::Standard && item.kind != MaterialKind::Physical) continue;
        item.envMap = env ? env : world ? world->environment.get() : nullptr;
        item.envMapIntensity = env ? source.envMapIntensity : world ? world->environmentIntensity : 1;
        item.envRotation = (!env && world) ? sceneEnvRotation : kIdentityMatrix;
        // three's NodeMaterial.setupEnvironment takes material.envNode before material.envMap and before
        // scene.environment (NodeMaterial.js:968-970, MeshStandardNodeMaterial.js:110-116). The program then
        // lowers the author's node alone, so the draw binds no environment map.
        if ((item.envMap && !item.envMap->hasImage()) || item.nodes->envNode) item.envMap = nullptr;
    }
    // three's Renderer.renderObject: a transparent DoubleSide material (forceSinglePass false) draws
    // twice, its BackSide pass and then its FrontSide pass, so the far half composites under the near.
    const auto twoPass = [](const DrawItem& d) { return d.transparent && d.side == 2 && !d.forceSinglePass; };
    if (std::any_of(items.begin(), items.end(), twoPass)) {
        twoPasses_.clear();
        twoPasses_.reserve(items.size() + 8);
        for (DrawItem& item : items) {
            if (twoPass(item)) {
                DrawItem& back = twoPasses_.emplace_back(item);
                back.side = 1;
                back.key ^= kBackSidePassKey;  // its own GPU record beside the front pass's
                back.castShadow = false;
                item.side = 0;
            }
            twoPasses_.push_back(std::move(item));
        }
        items_.swap(twoPasses_);
    }
    // The engine draws a sharp equirectangular sky and nothing else. Two rules, two messages: a
    // blurred background and an unwrapped one are different fixes, and each names the property, the
    // value it got and the value it accepts (PRD-894). An unwrapped one (a flat UVMapping image) is
    // skipped and named, as a refused mesh is (PRD-895): the frame clears to the clear colour and the
    // start goes on, where a throw failed the start and the game showed nothing (PRD-966).
    bool flatBackground = false;
    if (world && !world->backgroundNode && world->backgroundTexture) {
        if (world->backgroundTexture->mapping != 303) {
            flatBackground = true;
            diagnostics_.push_back("TN_NATIVE_BACKGROUND_UNSUPPORTED: scene.background.mapping is " +
                std::to_string(world->backgroundTexture->mapping) +
                "; the engine draws an equirectangular background only, set it to "
                "EquirectangularReflectionMapping (303)");
        } else if (world->backgroundBlurriness != 0) {
            char blurriness[32];
            std::snprintf(blurriness, sizeof blurriness, "%g", world->backgroundBlurriness);
            throw std::runtime_error("TN_NATIVE_BACKGROUND_UNSUPPORTED: scene.backgroundBlurriness is " +
                std::string(blurriness) +
                "; the engine draws a sharp background only, set it to 0");
        }
    }
    // A background whose image has not arrived draws next frame, as an environment does (above).
    if (world && !flatBackground && (world->backgroundNode || (world->backgroundTexture && world->backgroundTexture->hasImage()))) {
        if (!backgroundGeometry_) backgroundGeometry_ = makeSphereGeometry(1, 32, 32);
        DrawItem sky;
        sky.background = true;
        sky.key = std::numeric_limits<uint64_t>::max();
        sky.positions = backgroundGeometry_->attributes.at("position")->store.get();
        sky.normals = backgroundGeometry_->attributes.at("normal")->store.get();
        sky.indices = backgroundGeometry_->index->store.get();
        sky.uvs = backgroundGeometry_->attributes.at("uv")->store.get();
        Matrix4 model;
        if (camera.projectionMatrix.elements[15] == 1) {
            const double scale = 3 / camera.projectionMatrix.elements[5]; model.makeScale(scale, scale, scale);
        }
        model.elements[12] = camera.matrixWorld.elements[12];
        model.elements[13] = camera.matrixWorld.elements[13];
        model.elements[14] = camera.matrixWorld.elements[14];
        sky.matrixWorld = toArray(model);
        Matrix4 rotation; rotation.makeRotationFromEuler(world->backgroundRotation).transpose();
        sky.backgroundRotation = toArray(rotation);
        backgroundParams_.color.fill(static_cast<float>(world->backgroundIntensity));
        sky.material = &backgroundParams_;
        sky.map = world->backgroundNode ? nullptr : world->backgroundTexture.get();
        if (backgroundNodeMaterial_.nodes.colorNode != world->backgroundNode) {
            backgroundNodeMaterial_.nodes.colorNode = world->backgroundNode;
            backgroundNodeMaterial_.needsUpdate();
        }
        sky.nodes = &backgroundNodeMaterial_.nodes;
        const auto& sources = graphSources(backgroundNodeMaterial_);
        sky.nodeTextures = sources.textures.empty() ? nullptr : &sources.textures;
        sky.nodeStorages = sources.storages.empty() ? nullptr : &sources.storages;
        sky.pmremMap = sources.texture;
        sky.kind = MaterialKind::Basic; sky.side = 1; sky.depthWrite = false;
        sky.mainPass = true;
        sky.layers = Layers::bits(camera.layers().mask);
        items.insert(items.begin(), sky);
    }
    if (profiling) prepareMs_ = {
        std::chrono::duration<double, std::milli>(matrices - start).count(),
        std::chrono::duration<double, std::milli>(projected - matrices).count(),
        std::chrono::duration<double, std::milli>(batched - beforeBatch).count(),
        std::chrono::duration<double, std::milli>((beforeBatch - projected) + (Clock::now() - batched)).count()};
    // PRD-775 Phase 2: the VSM caster cache is indexed by position in this list, so it is only valid while the
    // list's layout and its caster/receiver presence hold. Skipping non-shadow items and folding only
    // `instanceCount == 0` avoids invalidating the cache when particles or non-shadow instanced draws resize.
    uint64_t layout = 0xcbf29ce484222325ull;
    layout = (layout ^ uint64_t(items.size())) * 0x100000001b3ull;
    for (std::size_t idx = 0; idx < items.size(); ++idx) {
        const DrawItem& item = items[idx];
        if (!item.castShadow && !item.receiveShadow) continue;
        layout = (layout ^ uint64_t(idx)) * 0x100000001b3ull;
        layout = (layout ^ item.key) * 0x100000001b3ull;
        layout = (layout ^ uint64_t(item.shadowObject ? item.shadowObject->id() : 0)) * 0x100000001b3ull;
        layout = (layout ^ (uint64_t(item.layers) | (uint64_t(item.castShadow) << 32) |
                            (uint64_t(item.receiveShadow) << 33) | (uint64_t(item.instanceCount == 0) << 34))) *
                 0x100000001b3ull;
        layout = (layout ^ reinterpret_cast<uint64_t>(item.positions)) * 0x100000001b3ull;
        layout = (layout ^ reinterpret_cast<uint64_t>(item.instanceMatrices)) * 0x100000001b3ull;
        layout = (layout ^ (uint64_t(bool(item.boneMatrices)) | (uint64_t(bool(item.morphGeometry)) << 1) |
                            (uint64_t(bool(item.positionNode)) << 2) | (uint64_t(bool(item.gpuJoints)) << 3) |
                            (uint64_t(bool(item.nodes->shadowPositionNode())) << 4))) * 0x100000001b3ull;
    }
    if (layout != topologyLayoutHash_ || items.size() != topologyLayoutCount_) {
        topologyLayoutHash_ = layout;
        topologyLayoutCount_ = items.size();
        ++topologyVersion_;
    }
    previousDrawCount_ = items.size();
    return items_;
}

std::vector<std::shared_ptr<PipelineCompilation>> RenderDatabase::compileAsync(Renderer& renderer,
    Object3D& root, Camera& camera, Object3D* targetScene, WGPUTextureFormat outputFormat, bool sendGeometry) {
    LightState lights;
    gpuJoints_ = renderer.currentGpuJoints();
    gpuPreparing_ = true;
    compiling_ = true;
    try { prepare(root, camera, lights, targetScene, renderer.hasVirtualShadows()); } catch (...) { gpuPreparing_ = compiling_ = false; throw; }
    gpuPreparing_ = compiling_ = false;
    const auto& items = items_;
    // A diagnostic (an approximated material, a refused mesh) stays for the caller to name, as a frame's does: throwing
    // on the first one cancelled the warm-up of every pipeline in the scene.
    CameraState state;
    state.matrixWorld = toArray(camera.matrixWorld);
    state.matrixWorldInverse = toArray(camera.matrixWorldInverse);
    state.projectionMatrix = toArray(camera.projectionMatrix);
    auto compilations = renderer.compileAsync(items, state, lights, outputFormat, dirtyPrimitives_, true, topologyVersion_, sendGeometry);
    if (!reflecting_) precacheReflections(renderer, root, camera, targetScene, compilations);
    return compilations;
}

bool RenderDatabase::prepareEnvironments(Renderer& renderer, Object3D& scene, Camera& camera) {
    // The caller asks again until the bake ends, and only the GPU moves it on: a walk of the scene for each question
    // cost a 15,000 object game half a second, 51 times.
    if (renderer.bakingEnvironment()) return false;
    LightState lights;
    gpuJoints_ = renderer.currentGpuJoints();
    gpuPreparing_ = true;
    compiling_ = true;
    try { prepare(scene, camera, lights, nullptr, renderer.hasVirtualShadows()); } catch (...) { gpuPreparing_ = compiling_ = false; throw; }
    gpuPreparing_ = compiling_ = false;
    // A mesh refused by name (TN_NATIVE_MATERIAL_UNSUPPORTED) is skipped here as a frame skips it (PRD-895): the
    // diagnostics stay for the caller to name. Throwing on them failed every bake of a scene holding one transmissive
    // model, so a game that loads it never started and showed only its page background.
    return renderer.prepareEnvironments(items_);
}

namespace {
/** Nodes under `node`, counted up to `cap + 1`: a unit of precache work is at most `cap` of them. */
std::size_t nodeCount(const Object3D& node, std::size_t cap) {
    std::size_t count = 1;
    for (const Object3D* child : node.children) {
        if (count > cap) break;
        count += nodeCount(*child, cap - std::min(cap, count));
    }
    return count;
}

/**
 * An emptied batch has no draw. Speculatively compiling it after reveal builds the zero-count variant without
 * instance culling. Explicit and startup prewarm still compile it.
 */
bool emptiedSet(const Object3D& node) {
    return node.children.empty() && typeid(node) == typeid(InstancedMesh) && static_cast<const InstancedMesh&>(node).count == 0;
}

/**
 * The hidden subtrees not compiled yet. A hidden group too big for one frame's budget gives its children instead, so
 * no unit is a whole ship; a mesh stays one unit with its children. An AutoBatch source is skipped, as its merge draws it.
 */
void hiddenRoots(Object3D& node, bool hidden, bool warming, const std::unordered_set<uint64_t>& done, std::vector<Object3D*>& out) {
    if (node.batchHidden()) return;
    hidden = hidden || !node.visible();
    if (hidden) {
        if (!warming && emptiedSet(node)) return;
        if (done.contains(node.id())) return;
        constexpr std::size_t kUnitNodes = 48;
        const bool group = typeid(node) == typeid(Group) || typeid(node) == typeid(Object3D);
        if (!group || nodeCount(node, kUnitNodes) <= kUnitNodes) {
            out.push_back(&node);
            return;
        }
    }
    for (Object3D* child : node.children) hiddenRoots(*child, hidden, warming, done, out);
}

/** The units of `node` not compiled yet, in draw order: small subtrees whole, a big group by its children. */
void compileUnits(Object3D& node, const std::unordered_set<uint64_t>& done, std::vector<Object3D*>& out) {
    if (node.batchHidden() || typeid(node) == typeid(Bone) || done.contains(node.id())) return;
    constexpr std::size_t kUnitNodes = 48;
    const bool group = typeid(node) == typeid(Group) || typeid(node) == typeid(Object3D) || typeid(node) == typeid(Scene);
    if (!group || nodeCount(node, kUnitNodes) <= kUnitNodes) out.push_back(&node);
    else for (Object3D* child : node.children) compileUnits(*child, done, out);
}
}  // namespace

bool CompileParts::step(Renderer& renderer, Object3D& root, Camera& camera, Object3D* targetScene,
                        WGPUTextureFormat outputFormat, double budgetMs,
                        std::vector<std::shared_ptr<PipelineCompilation>>& out) {
    using Clock = std::chrono::steady_clock;
    const auto start = Clock::now();
    Renderer::ProgramLimit limit{start + std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double, std::milli>(std::min(budgetMs, 1e6)))};
    // One node material took 50 ms on a slow PC, so a part ends between two programs, not between two units.
    const auto compile = [&](Object3D& unit, Object3D* target) {
        struct Limited {
            Renderer& renderer;
            ~Limited() { renderer.programLimit = nullptr; }
        } limited{renderer};
        renderer.programLimit = &limit;
        auto pipelines = database.compileAsync(renderer, unit, camera, target, outputFormat);
        out.insert(out.end(), pipelines.begin(), pipelines.end());
        diagnostics.insert(diagnostics.end(), database.diagnostics().begin(), database.diagnostics().end());
    };
    do {
        // An object removed from the root or destroyed in it changes the key, so the units hold live objects while it stands.
        if (const auto key = root.subtreeKey(); key != key_) {
            key_ = key;
            units_.clear();
            compileUnits(root, done_, units_);
            std::reverse(units_.begin(), units_.end());
        }
        // Nothing left, or the root is one unit itself: its own compile is the whole one.
        if (units_.empty() || units_.back() == &root) {
            compile(root, targetScene);
            return !limit.cut;  // the next step goes on: what is built stays in the cache
        }
        Object3D& unit = *units_.back();
        const uint64_t id = unit.id();
        compile(unit, targetScene ? targetScene : &root);
        if (limit.cut) return false;
        units_.pop_back();
        done_.insert(id);
    } while (std::chrono::duration<double, std::milli>(Clock::now() - start).count() < budgetMs);
    return false;
}

void RenderDatabase::precacheHidden(Renderer& renderer, Object3D& scene, Camera& camera) {
    // An object removed from the scene or destroyed in it changes the key, so the queue holds live objects while it stands.
    const Object3D::SubtreeKey key = scene.subtreeKey();
    const bool warming = !renderer.precachesAfterReveal();
    if (key != hiddenScanKey_) {
        hiddenScanKey_ = key;
        hiddenQueue_.clear();
        ++hiddenScans_;
        hiddenRoots(scene, false, warming, hiddenPrecached_, hiddenQueue_);
        std::reverse(hiddenQueue_.begin(), hiddenQueue_.end());
    }
    if (hiddenQueue_.empty()) {
        // It renders no frame that would sweep its materials and textures, so it goes after 256 idle ones; the programs stay.
        if (hiddenPrecache_ && ++hiddenIdle_ > 256) hiddenPrecache_.reset();
        return;
    }
    hiddenIdle_ = 0;
    if (!hiddenPrecache_) {
        hiddenPrecache_ = std::make_unique<RenderDatabase>(features_);
    }
    hiddenPrecache_->batching = batching;
    hiddenPrecache_->shadowMapEnabled = shadowMapEnabled;
    using Clock = std::chrono::steady_clock;
    const auto start = Clock::now();
    // ponytail: 2 ms of unit compiles a frame; a unit already built costs a cache walk, a new one a program or two.
    do {
        Object3D& root = *hiddenQueue_.back();
        hiddenQueue_.pop_back();
        if (!warming && emptiedSet(root)) continue;
        hiddenPrecached_.insert(root.id());
        // Its pipelines only: an object that never shows must not hold graphics memory.
        hiddenPrecache_->compileAsync(renderer, root, camera, &scene, WGPUTextureFormat_RGBA8Unorm, false);
        if (scene.subtreeKey() != key) return;  // a callback edited the scene: scan again
    } while (!hiddenQueue_.empty() && std::chrono::duration<double, std::milli>(Clock::now() - start).count() <= 2.0);
}

const std::array<double, 5>& RenderDatabase::uvDensity(BufferGeometry& g, uint32_t& budget) {
    static const std::array<double, 5> none{};
    const auto p = g.getAttribute("position"), uv = g.getAttribute("uv"), index = g.index;
    if (!p || !uv || p->itemSize < 3 || uv->itemSize < 2) return none;
    const std::array<uint64_t, 7> key{g.revision(), p->id, p->version(), uv->id, uv->version(),
                                      index ? index->id : 0, index ? index->version() : 0};
    if (g.densityKey_ == key) return g.uvDensity_;
    const uint64_t count = (index ? index->count() : p->count()) / 3;
    const auto samples = uint32_t(std::min<uint64_t>(count, 512));
    if (!samples || samples > budget) return none;
    budget -= samples;
    g.densityKey_ = key;
    g.uvDensity_ = {};
    std::vector<std::array<double, 3>> areas;  // least and most stretched direction, area
    areas.reserve(samples);
    double total = 0;
    for (uint32_t i = 0; i < samples; ++i) {
        Vector3 v[3];
        Vector2 t[3];
        for (int j = 0; j < 3; ++j) {
            const auto k = (i * count / samples) * 3 + j;
            const double n = index ? index->getX(k) : double(k);
            if (!(n >= 0 && n < p->count() && n < uv->count())) return none;
            p->getXYZ(uint64_t(n), v[j]);
            t[j].set(uv->getX(uint64_t(n)), uv->getY(uint64_t(n)));
        }
        // The slowest and fastest direction of the map on the triangle.
        const Vector3 a = v[1].sub(v[0]), b = v[2].sub(v[0]);
        const double length = a.length(), along = length > 0 ? a.dot(b) / length : 0;
        const double area = Vector3(a).cross(b).length();
        if (!std::isfinite(area)) return none;
        if (!area) continue;
        const double s1 = t[1].x - t[0].x, t1 = t[1].y - t[0].y, s2 = t[2].x - t[0].x, t2 = t[2].y - t[0].y;
        // A face on one texel of a 4096 picture has one flat color: a smaller level has no detail to lose there.
        if (std::max({std::abs(s1), std::abs(t1), std::abs(s2), std::abs(t2)}) < 1. / 4096) continue;
        const double sx = s1 / length, tx = t1 / length, across = area / length;
        const double sy = (s2 - sx * along) / across, ty = (t2 - tx * along) / across;
        const double sum = sx * sx + tx * tx + sy * sy + ty * ty, det = sx * ty - sy * tx;
        const double root = std::sqrt(std::max(0., sum * sum - 4 * det * det));
        const double least = std::sqrt(std::max(0., (sum - root) / 2)), most = std::sqrt((sum + root) / 2);
        if (!std::isfinite(most)) return none;
        areas.push_back({least, most, area});
        total += area;
    }
    // The sampler takes its level from the fast direction, or from the slow one where its anisotropy reaches that far.
    for (size_t k = 0; k < g.uvDensity_.size(); ++k) {
        const auto rate = [&](const auto& a) { return std::max(a[0], a[1] / double(1u << k)); };
        std::sort(areas.begin(), areas.end(), [&](const auto& a, const auto& b) { return rate(a) < rate(b); });
        double remaining = total * 0.02;
        for (const auto& a : areas)
            if ((remaining -= a[2]) <= 0) { g.uvDensity_[k] = rate(a); break; }
    }
    return g.uvDensity_;
}

void RenderDatabase::updateResidency(Renderer& renderer, Object3D& scene, Camera& camera) {
    auto& store = *renderer.textures_;
    renderer.retireMap();
    if (store.records.empty() || (!store.residencyEnabled && !store.reduced)) { residencyTouched_.clear(); return; }
    using Clock = std::chrono::steady_clock;
    const auto start = Clock::now();
    const double now = std::chrono::duration<double>(start.time_since_epoch()).count();
    Vector3 eye;
    eye.setFromMatrixPosition(camera.matrixWorld);
    const auto height = renderer.inputHeight();
    const double projection = camera.type() == "PerspectiveCamera"
        ? camera.projectionMatrix.elements[5] * height / std::exp2(renderer.viewMipBias()) : 0;
    const bool changed = scene.subtreeKey() != residencyKey_;
    std::vector<uint64_t> fresh;
    if (changed) {
        // As in precacheHidden, detaching or destroying a child invalidates every pointer. The order of the walk stays,
        // so that a scene that changes on every frame still ends its pass; what is new joins the end.
        residencyKey_ = scene.subtreeKey();
        // Only the branches that changed are read again: a node's version moves with every change below it.
        const auto forget = [&](auto& self, uint64_t id, uint64_t parent) -> void {
            const auto node = residencyTree_.find(id);
            if (node == residencyTree_.end() || node->second.parent != parent) return;  // it has a new parent
            const auto children = std::move(node->second.children);
            residencyTree_.erase(node);
            residencyById_.erase(id);
            // Bounds of a large set cost a pass over its instances: keep those of the sets that are still here.
            instanceBounds_.erase(id);
            for (const auto child : children) self(self, child, id);
        };
        const auto read = [&](auto& self, Object3D& object, uint64_t parent) -> void {
            const auto id = object.id();
            const auto [entry, added] = residencyTree_.try_emplace(id);
            entry->second.parent = parent;
            if (added)
                if (auto* mesh = dynamic_cast<Mesh*>(&object)) {
                    residencyById_[id].mesh = mesh;
                    fresh.push_back(id);
                }
            if (!added && entry->second.version == object.subtreeVersion()) return;
            entry->second.version = object.subtreeVersion();
            auto before = std::move(entry->second.children);
            std::vector<uint64_t> children;
            children.reserve(object.children.size());
            for (auto* child : object.children) {
                children.push_back(child->id());
                self(self, *child, id);
            }
            residencyTree_.at(id).children = children;
            std::sort(children.begin(), children.end());
            for (const auto child : before)
                if (!std::binary_search(children.begin(), children.end(), child)) forget(forget, child, id);
        };
        if (residencyScene_ != scene.id()) {
            residencyTree_.clear();
            residencyById_.clear();
            instanceBounds_.clear();
            residencyScene_ = scene.id();
        }
        read(read, scene, 0);
        size_t kept = 0, cursor = residencyCursor_;
        for (size_t i = 0; i < residencyMeshes_.size(); ++i) {
            const auto mesh = residencyById_.find(residencyMeshes_[i]);
            if (mesh != residencyById_.end() && !mesh->second.fresh) residencyMeshes_[kept++] = residencyMeshes_[i];
            else if (i < residencyCursor_) --cursor;
        }
        residencyMeshes_.resize(kept);
        // A branch that got a new parent can be read twice in one scan.
        std::erase_if(fresh, [&](uint64_t id) {
            const auto mesh = residencyById_.find(id);
            return mesh == residencyById_.end() || !std::exchange(mesh->second.fresh, false);
        });
        residencyMeshes_.insert(residencyMeshes_.end(), fresh.begin(), fresh.end());
        residencyCursor_ = cursor;
    }
    // The spare level and the reach cover a walk and a slow zoom between two passes. A cut or a fast zoom does not wait.
    const bool immediate = camera.id() != residencyCamera_ || (projection > 0) != (residencyProjection_ > 0) ||
                           projection > residencyProjection_ * 1.3 ||
                           eye.distanceTo(residencyEye_) > residency::reach / 2 || !store.residencyEnabled;
    if (immediate || !residencyCursor_) {
        demands_.clear();
        grows_.clear();  // this pass asks again
        if (immediate) waiting_.clear();
        ++residencyPass_;
        for (const auto id : residencyLate_)
            if (const auto found = residencyById_.find(id); found != residencyById_.end()) found->second.late = false;
        residencyLate_.clear();
        residencyCursor_ = 0;
        residencyCamera_ = camera.id();
        residencyProjection_ = projection;
        residencyEye_ = eye;
        residencyStart_ = now;
    }
    const size_t end = immediate || now - residencyStart_ >= 0.4 ? residencyMeshes_.size() :
        std::min(residencyMeshes_.size(), residencyCursor_ + std::max<size_t>(32, (residencyMeshes_.size() + 29) / 30));
    uint32_t budget = 3072;
    const auto pin = [&](const Texture* texture) {
        if (!texture) return;
        const auto id = texture->ident.value();
        demands_[id].add(0);
        const auto it = store.records.find(id);
        if (it == store.records.end()) return;
        it->second.delay = {};
        if (it->second.base) renderer.materialTexture(*texture);
    };
    if (auto* world = dynamic_cast<Scene*>(&scene)) {
        pin(world->environment.get());
        pin(world->backgroundTexture.get());
    }
    for (const auto& node : renderer.postTextureNodes_) pin(static_cast<const Texture*>(node->textureObject().get()));
    const auto shown = [](const Mesh& mesh) {
        for (const auto* node = static_cast<const Object3D*>(&mesh); node; node = node->parent)
            if (!node->visible()) return false;
        return true;
    };
    const auto measure = [&](Mesh& mesh) {
        if (!mesh.material && mesh.materials.empty()) return;
        const bool visible = shown(mesh);
        // The normal matrix walk prunes a hidden subtree until the frame it shows.
        if (!visible) mesh.updateWorldMatrix(true, false);
        const auto visit = [&](const std::shared_ptr<Material>& material) {
            if (!material) return;
            const auto& sources = graphSources(*material);
            pin(sources.texture);
            if (material->maps.empty() && sources.textures.empty()) return;
            Sphere sphere;
            const std::array<double, 5>* densities = nullptr;
            double scale = 0, distance = 0;
            if (store.residencyEnabled && projection > 0 && mesh.geometry && mesh.geometry->morphPositions.empty() &&
                (mesh.type() == "Mesh" || mesh.type() == "InstancedMesh") && !material->wireframe &&
                !material->positionNode && !material->nodes.positionNode && !material->nodes.vertexNode &&
                !mesh.geometry->instanced) {
                scale = mesh.matrixWorld.getMaxScaleOnAxis();
                if (auto* instances = dynamic_cast<InstancedMesh*>(&mesh)) {
                    // setMatrixAt can move a hidden instance without refreshing the culling sphere.
                    const auto& matrices = instances->instanceMatrix;
                    auto& g = *mesh.geometry;
                    if (!matrices || !matrices->store || instances->count > matrices->count()) scale = 0;
                    else {
                        auto& bounds = instanceBounds_[mesh.id()];
                        const std::array<uint64_t, 7> key{matrices->id, matrices->store->writes(), matrices->store->epoch(),
                                                          instances->count, g.id, g.revision(), matrices->version()};
                        if (bounds.key != key) {
                            bounds = {key, {}, 0};
                            if (!g.boundingSphere) g.computeBoundingSphere();
                            Matrix4 matrix;
                            for (uint32_t i = 0; g.boundingSphere && i < instances->count; ++i) {
                                instances->getMatrixAt(i, matrix);
                                bounds.scale = std::max(bounds.scale, matrix.getMaxScaleOnAxis());
                                bounds.sphere.unionWith(Sphere(*g.boundingSphere).applyMatrix4(matrix));
                            }
                        }
                        sphere.copy(bounds.sphere).applyMatrix4(mesh.matrixWorld);
                        scale *= bounds.scale;
                    }
                } else if (!boundingSphereOf(mesh, mesh.type(), sphere)) scale = 0;
                distance = eye.distanceTo(sphere.center);
                densities = &uvDensity(*mesh.geometry, budget);
            }
            if (!(scale > 0)) sphere = Sphere(Vector3(), std::numeric_limits<double>::infinity());  // it can be anywhere
            const bool seen = visible && (!mesh.frustumCulled || frustum_.intersectsSphere(sphere));
            const auto use = [&](const std::shared_ptr<const Texture>& map, double repeat) {
                if (!map) return;
                const auto id = map->ident.value();
                const auto it = store.records.find(id);
                if (it == store.records.end()) return;
                auto& record = it->second;
                auto& demand = demands_[id];
                demand.source = map;
                const bool revealed = visible && !demand.visible;
                demand.visible |= visible;
                const double density = !densities ? 0 : (*densities)[map->anisotropy <= 1 ? 0 : std::min(4, int(std::ceil(std::log2(map->anisotropy))))];
                // A rectangular image can put its short axis along the steepest UV gradient.
                const auto size = std::max(map->width(), map->height());
                if (size) repeat *= double(std::min(map->width(), map->height())) / size;
                auto level = residency::level(distance, sphere.radius, density, repeat / store.detail, scale, size,
                                              projection > 0 ? height / projection : 0, height);
                // Rounding an odd dimension down changes the sampler's implicit LOD.
                while (level && ((map->width() | map->height()) & ((1u << level) - 1))) --level;
                if (level < demand.wanted || (level == demand.wanted && distance - sphere.radius < demand.distance))
                    demand.distance = distance - sphere.radius;
                if (level < record.base && record.version == map->version()) {
                    // The level before the last is the spare one: the picture does not read it yet.
                    const bool coarse = record.base > (level ? level + 1 : 0);
                    const bool urgent = !store.residencyEnabled || (coarse && seen);
                    if (coarse && !urgent) waiting_[mesh.id()] = {sphere, residencyPass_};
                    if (demand.wanted >= record.base || revealed || urgent) {
                        auto& grow = grows_[id];
                        grow.source = map;
                        grow.wanted = std::min(grow.wanted, level);
                        grow.distance = demand.distance;
                        grow.visible |= visible;
                        grow.urgent |= urgent;
                        grow.started = record.growing;
                    }
                }
                demand.add(level);
            };
            // A shadow pass sees an alpha-tested caster from the light, not from the camera.
            const bool cut = mesh.castShadow() && (material->alphaTest || material->alphaHash);
            for (const auto& [name, map] : material->maps)
                if (map) use(map, name == "envMap" || name == "alphaMap" || !map->matrixAutoUpdate || map->channel || (cut && name == "map")
                                      ? 0 : std::min(std::abs(map->repeat.x), std::abs(map->repeat.y)));
            for (size_t i = 0; i < sources.textureNodes.size(); ++i)
                use(std::static_pointer_cast<const Texture>(sources.textureNodes[i]->textureObject()), cut ? 0 : sources.rates[i]);
        };
        visit(mesh.material);
        for (const auto& material : mesh.materials) visit(material);
    };
    const auto measureId = [&](uint64_t id) {
        const auto found = residencyById_.find(id);
        if (found == residencyById_.end()) return;
        found->second.late = false;
        measure(*found->second.mesh);
    };
    if (!immediate) {
        // What is new, moved or changed its material does not wait for its turn when one of its maps gave levels back.
        // Whole maps can wait: the end of the pass asks again before it takes a level.
        const auto reduced = [&](const Material& material) {
            const auto partial = [&](const Texture* map) {
                const auto record = map ? store.records.find(map->ident.value()) : store.records.end();
                return record != store.records.end() && record->second.base;
            };
            for (const auto& [name, map] : material.maps) if (partial(map.get())) return true;
            for (const auto& [name, map] : graphSources(material).textures) if (partial(map)) return true;
            return false;
        };
        const auto changedMesh = [&](uint64_t id) {
            const auto found = residencyById_.find(id);
            if (found == residencyById_.end()) return;
            const Mesh& mesh = *found->second.mesh;
            if ((mesh.material && reduced(*mesh.material)) ||
                std::any_of(mesh.materials.begin(), mesh.materials.end(), [&](const auto& m) { return m && reduced(*m); }))
                measureId(id);
            else if (!std::exchange(found->second.late, true)) residencyLate_.push_back(id);
        };
        for (const auto id : fresh) changedMesh(id);
        for (const auto& dirty : dirtyPrimitives_) changedMesh(dirty.objectId);
        for (const auto id : residencyTouched_) changedMesh(id);
    }
    residencyTouched_.clear();
    if (!immediate && !waiting_.empty()) {
        // A turn or a reveal brought it into the picture: its maps do not wait for their turn.
        std::vector<uint64_t> entered;
        std::erase_if(waiting_, [&](const auto& entry) {
            if (!frustum_.intersectsSphere(entry.second.sphere)) return false;
            const auto found = residencyById_.find(entry.first);
            if (found == residencyById_.end()) return true;
            if (!shown(*found->second.mesh)) return false;
            entered.push_back(entry.first);
            return true;
        });
        for (const auto id : entered) measureId(id);
    }
    for (; residencyCursor_ < end; ++residencyCursor_) measureId(residencyMeshes_[residencyCursor_]);

    // What the picture reads now grows now. The rest goes a few maps in each frame: after a film cut it is hundreds
    // of maps, and all of them at once stop the game for a third of a second.
    // Shrinking needs every user in the pass.
    if (!grows_.empty()) {
        std::vector<std::pair<uint64_t, MapGrow*>> order;
        order.reserve(grows_.size());
        for (auto& [id, grow] : grows_) order.emplace_back(id, &grow);
        std::sort(order.begin(), order.end(), [](const auto& x, const auto& y) {
            const auto &a = *x.second, &b = *y.second;
            if (a.urgent != b.urgent) return a.urgent;
            if (a.started != b.started) return a.started;  // one half map at a time holds memory
            if (a.visible != b.visible) return a.visible;
            return a.distance != b.distance ? a.distance < b.distance : x.first < y.first;
        });
        uint64_t sent = 0;
        const auto began = Clock::now();
        const auto full = [&] { return sent >= residency::growBytes || (sent && Clock::now() - began >= store.growTime); };
        for (const auto& [id, grow] : order) {
            if (!grow->urgent && full()) break;
            const auto map = grow->source.lock();
            const auto it = store.records.find(id);
            if (map && it != store.records.end() && it->second.base > grow->wanted && it->second.version == map->version()) {
                auto& record = it->second;
                const auto whole = [&] { return record.growing && record.growVersion == map->version() && record.growRow == map->height(); };
                if (grow->urgent || (kCpuMipChain && !map->external())) sent += uint64_t(map->width()) * map->height() * map->bytesPerTexel();
                else {
                    while (!whole() && !full()) sent += renderer.growMap(record, *map, residency::growPart);
                    grow->started = record.growing;
                    if (!whole()) break;
                }
                renderer.resizeMap(record, *map, grow->wanted);
            }
            grows_.erase(id);
        }
    }
    if (end < residencyMeshes_.size()) return;
    residencyCursor_ = 0;
    for (auto& [id, record] : store.records)
        if (record.growing && !grows_.contains(id)) renderer.dropGrowing(record);  // nobody needs it any more
    std::erase_if(waiting_, [&](const auto& entry) { return entry.second.pass != residencyPass_; });
    using Record = Renderer::MaterialTexture;
    // Each swap costs one record of the draw lists, so many go together.
    const unsigned room = now - store.shrunk >= 0.5 ? 32 : 0;
    std::vector<uint64_t> due;
    for (auto& [id, demand] : demands_) {
        const auto it = store.records.find(id);
        if (it == store.records.end()) continue;
        auto& record = it->second;
        const auto map = demand.source.lock();
        if (!map || !record.view || record.uploadPending || record.gpuWritten || record.version != map->version()) continue;
        const auto& key = record.key;
        if ((key.kind != Record::kImage && key.kind != Record::kExternal) || key.array || key.cube || key.volume ||
            key.depth != 1 || key.levels < 2 || map->compressed() || !map->renderTarget.expired() ||
            (key.format != WGPUTextureFormat_RGBA8Unorm && key.format != WGPUTextureFormat_RGBA8UnormSrgb) ||
            !map->dataReady() || !map->hasImage() || !map->updateRanges().empty()) continue;
        if (key.minFilter == uint16_t(TextureFilter::Nearest) || key.minFilter == uint16_t(TextureFilter::Linear))
            demand.wanted = 0;

        if (record.delay.ready(demand.wanted > record.base ? demand.wanted : 0, now) && due.size() < room) due.push_back(id);
    }
    if (!due.empty())
        for (const auto id : residencyLate_)
            if (const auto found = residencyById_.find(id); found != residencyById_.end() && found->second.late) measureId(id);
    for (const auto id : due) {
        auto& record = store.records.at(id);
        const auto& demand = demands_.at(id);
        const auto map = demand.source.lock();
        if (!map || !record.delay.ready(demand.wanted > record.base ? demand.wanted : 0, now)) continue;
        renderer.resizeMap(record, *map, record.delay.candidate);
        store.shrunk = now;
    }
}

uint64_t RenderDatabase::render(Renderer& renderer, Object3D& scene, Camera& camera, std::array<double, 4> clear, std::array<double, 2>* cpuMs) {
    struct Rendering {
        Rendering() { ++rendering_; }
        ~Rendering() { --rendering_; }
    } rendering;
    // Planning rewrites the draws a pending encode reads, so a second frame in flight is refused first.
    if (renderer.framePending())
        throw std::logic_error("TN_RENDER_THREAD_BATON: a frame was planned before the previous one was encoded");
    if (!reflecting_ && renderer.defersUncompiledDraws()) precacheHidden(renderer, scene, camera);
    using Clock = std::chrono::steady_clock;
    const auto start = (cpuMs || profiling) ? Clock::now() : Clock::time_point{};
    const bool metered = renderer.metered();
    const auto sceneStart = metered ? Clock::now() : Clock::time_point{};
    const auto chargeScene = [&] {
        if (metered) sceneMs_ += std::chrono::duration<double, std::milli>(Clock::now() - sceneStart).count();
    };
    const auto previousJoints = gpuJoints_;
    // A childless plain mesh drawn alone (a render target's full-screen quad) holds no rig, light or mirror.
    const bool standaloneMesh = !reflecting_ && scene.children.empty() &&
                                dynamic_cast<const Mesh*>(&scene) && !dynamic_cast<const SkinnedMesh*>(&scene);
    if (!standaloneMesh || gpuJoints_ || renderer.currentGpuJoints())
        gpuJoints_ = renderer.prepareGpuJoints(scene, reflecting_ ? gpuJoints_ : nullptr);
    const auto jointsDone = profiling ? Clock::now() : Clock::time_point{};
    static const bool drawUse = [] { const auto* flag = flags::once<flags::GpuJointDrawUse>(); return flag && std::strcmp(flag, "1") == 0; }();
    if (drawUse && !reflecting_ && gpuJoints_) gpuJoints_->drawUse.assign(gpuJoints_->rigs.size(), 0);
    if (previousJoints && previousJoints != gpuJoints_) scene.updateMatrixWorld(true);
    // Until the reveal an empty set is planned, so that its program is warm. ponytail: a virtual shadow atlas keys its
    // caster cache on the draw list, so a scene with one keeps its empty draws; drop them there if that list gets long.
    skipEmptySets_ = renderer.precachesAfterReveal() && !renderer.hasVirtualShadows();
    gpuPreparing_ = true;
    try { prepare(scene, camera, lights_, nullptr, renderer.hasVirtualShadows()); } catch (...) { gpuPreparing_ = false; throw; }
    gpuPreparing_ = false;
    const bool hadVirtual = renderer.hasVirtualShadows();
    // The main view's tan(hfov / 2) is 1 / P[0]; a reflection pass is another view and measures nothing.
    const bool mainView = !reflecting_ && dynamic_cast<const PerspectiveCamera*>(&camera) && camera.projectionMatrix.elements[0] > 0;
    // No light and no atlas held: the sync would neither drop nor build one.
    if (!standaloneMesh || !lights_.direct.empty() || hadVirtual)
        renderer.syncVirtualShadows(lights_, mainView ? 1.0 / camera.projectionMatrix.elements[0] : 0.0);
    if (!hadVirtual && renderer.hasVirtualShadows()) {
        gpuPreparing_ = true;
        try { prepare(scene, camera, lights_, nullptr, true); } catch (...) { gpuPreparing_ = false; throw; }
        gpuPreparing_ = false;
    }
    updateResidency(renderer, scene, camera);
    const auto preparedScene = profiling ? Clock::now() : Clock::time_point{};
    // Frame-pumped PMREM (PRD-573): until every environment this frame samples is fully baked,
    // advance one retained packet and skip the frame. No partial target is published and the covered
    // scene is not drawn. The native player and the WASM host both reach this through render().
    // ponytail: a bake begun by an earlier frame of this target pauses while it draws no environment, and resumes
    // (pending, no partial target) on the next frame that samples one; an envPrep_ accessor lets it keep pumping.
    const bool samplesEnvironment = !standaloneMesh || renderer.environmentPending() ||
        std::any_of(items_.begin(), items_.end(), [](const DrawItem& item) { return item.envMap || item.pmremMap; });
    if (samplesEnvironment && !renderer.prepareEnvironments(items_)) {
        chargeScene();
        if (!reflecting_ && Object3D::poseObservationReport) Object3D::poseObservationReport();
        return 0;
    }
    if (!reflecting_ && (!standaloneMesh || !reflections_.empty() ||
                         std::any_of(items_.begin(), items_.end(), [](const DrawItem& item) { return item.reflectors; })))
        renderReflections(renderer, scene, camera, items_, clear);
    if (profiling) renderPhaseMs_ = {std::chrono::duration<double, std::milli>(jointsDone - start).count(),
                                    std::chrono::duration<double, std::milli>(preparedScene - jointsDone).count(),
                                    std::chrono::duration<double, std::milli>(Clock::now() - preparedScene).count()};
    cameraState_.sceneId = scene.id();
    cameraState_.cameraId = camera.id();
    cameraState_.matrixWorld = toArray(camera.matrixWorld);
    cameraState_.matrixWorldInverse = toArray(camera.matrixWorldInverse);
    cameraState_.projectionMatrix = toArray(camera.projectionMatrix);
    if (const auto* perspective = dynamic_cast<const PerspectiveCamera*>(&camera))
        std::tie(cameraState_.near, cameraState_.far) = std::pair{perspective->near, perspective->far};
    else if (const auto* orthographic = dynamic_cast<const OrthographicCamera*>(&camera))
        std::tie(cameraState_.near, cameraState_.far) = std::pair{orthographic->near, orthographic->far};
    const auto* world = dynamic_cast<const Scene*>(&scene);
    if (world && world->background) clear = {world->background->r, world->background->g, world->background->b, 1};
    const bool keep = !autoClear && !(world && world->background);
    renderer.keepContents(keep, keep, !autoClear);
    const auto prepared = cpuMs ? Clock::now() : Clock::time_point{};
    chargeScene();
    uint64_t result;
    const auto rendererStart = metered ? Clock::now() : Clock::time_point{};
    if (encodeJobs) {
        result = renderer.renderDeferred(items_, cameraState_, lights_, clear, dirtyPrimitives_, true, topologyVersion_);
        encodeJobs->push_back([&renderer] { renderer.encodePending(); });
    } else {
        result = renderer.render(items_, cameraState_, lights_, clear, dirtyPrimitives_, true, topologyVersion_);
    }
    if (metered) rendererMs_ += std::chrono::duration<double, std::milli>(Clock::now() - rendererStart).count();
    if (!reflecting_ && Object3D::poseObservationReport) Object3D::poseObservationReport();
    if (drawUse && !reflecting_) {
        const auto eligible = gpuJoints_ ? gpuJoints_->rigs.size() : 0;
        const auto drawn = gpuJoints_ ? std::count(gpuJoints_->drawUse.begin(), gpuJoints_->drawUse.end(), uint8_t{1}) : 0;
        std::printf("TN_GPU_JOINT_DRAW_USE:{\"eligible\":%zu,\"drawn\":%zu,\"unused\":%zu}\n", eligible, size_t(drawn), eligible - size_t(drawn));
    }
    if (cpuMs) *cpuMs = {std::chrono::duration<double, std::milli>(prepared - start).count(),
                        std::chrono::duration<double, std::milli>(Clock::now() - prepared).count()};
    return result;
}

RenderDatabase::ReflectionPass& RenderDatabase::reflectionPass(Renderer& renderer,
                                                               const std::shared_ptr<const Reflector>& reflector) {
    // Keyed by the reflector's address: a pass whose reflector is gone built nothing for whoever lives there now.
    ReflectionPass& pass = reflections_[reflector.get()];
    if (!pass.database || reflectionPassIsStale(pass.owner)) {
        pass.owner = reflector;
        pass.renderer = &renderer.reflectionRenderer(reflector);
        pass.database = std::make_unique<RenderDatabase>(features_);
        pass.database->reflecting_ = true;
    }
    pass.database->batching = batching;
    pass.database->reuseMainFrame = reuseMainFrame;
    pass.database->shadowMapEnabled = shadowMapEnabled && !reflector->excludeInstancedAndSkinned;
    pass.renderer->setOutput(renderer.output());
    const uint32_t targetW = uint32_t(std::lround(renderer.width() * reflector->resolutionScale));
    const uint32_t targetH = uint32_t(std::lround(renderer.height() * reflector->resolutionScale));
    if (pass.lastWidth != targetW || pass.lastHeight != targetH) {
        pass.lastWidth = targetW;
        pass.lastHeight = targetH;
        pass.lastRenderFrame = 0;
    }
    pass.renderer->setSize(targetW, targetH);
    return pass;
}

void RenderDatabase::precacheReflections(Renderer& renderer, Object3D& root, Camera& camera, Object3D* targetScene,
                                         std::vector<std::shared_ptr<PipelineCompilation>>& compilations) {
    // Every reflector in the compiled set, seen or not: the mirror's first frame is the turn that shows the water.
    std::vector<std::shared_ptr<const Reflector>> reflectors;
    std::vector<Material*> hidden;
    for (const DrawItem& item : items_) {
        if (!item.reflectors) continue;
        auto* material = const_cast<Material*>(static_cast<const Material*>(item.materialKey));
        if (std::find(hidden.begin(), hidden.end(), material) == hidden.end()) hidden.push_back(material);
        for (const auto& [name, mirror] : graphSources(*material).reflectors) {
            const auto reflector = std::static_pointer_cast<const Reflector>(mirror);
            if (std::none_of(reflectors.begin(), reflectors.end(), [&](const auto& r) { return r.get() == reflector.get(); }))
                reflectors.push_back(reflector);
        }
    }
    if (reflectors.empty()) return;
    // The mirror hides the reflecting materials while it draws (renderReflections), so it compiles without them.
    std::vector<bool> wasVisible;
    for (Material* material : hidden) {
        wasVisible.push_back(material->visible);
        material->visible = false;
    }
    struct Restore {
        std::vector<Material*>& materials;
        std::vector<bool>& visible;
        ~Restore() {
            for (std::size_t i = 0; i < materials.size(); ++i) materials[i]->visible = visible[i];
        }
    } restore{hidden, wasVisible};
    for (const auto& reflector : reflectors) {
        ReflectionPass& pass = reflectionPass(renderer, reflector);
        // A camera under the plane leaves the mirror's last pose: a program does not depend on where it looks.
        poseReflection(*reflector, camera, *reflector->camera);
        pass.database->activeReflector_ = reflector.get();
        pass.renderer->programLimit = renderer.programLimit;
        auto more = pass.database->compileAsync(*pass.renderer, root, *reflector->camera, targetScene);
        pass.renderer->programLimit = nullptr;
        pass.database->activeReflector_ = nullptr;
        compilations.insert(compilations.end(), more.begin(), more.end());
    }
}

void RenderDatabase::renderReflections(Renderer& renderer, Object3D& scene, Camera& camera, std::vector<DrawItem>& items,
                                       std::array<double, 4> clear) {
    for (auto it = reflections_.begin(); it != reflections_.end();)
        it = reflectionPassIsStale(it->second.owner) ? reflections_.erase(it) : std::next(it);
    reflectionMs_ = {0, 0};
    reflectionItems_ = 0;
    std::vector<std::shared_ptr<const Reflector>> drawn;
    std::vector<Material*> hidden;
    for (const DrawItem& item : items) {
        if (!item.mainPass || !item.reflectors) continue;
        auto* material = const_cast<Material*>(static_cast<const Material*>(item.materialKey));
        if (std::find(hidden.begin(), hidden.end(), material) == hidden.end()) hidden.push_back(material);
        // One pass per distinct mirror, however many draws sample it.
        for (const auto& [name, mirror] : graphSources(*material).reflectors) {
            const auto reflector = std::static_pointer_cast<const Reflector>(mirror);
            if (std::none_of(drawn.begin(), drawn.end(), [&](const auto& r) { return r.get() == reflector.get(); }))
                drawn.push_back(reflector);
        }
    }
    if (drawn.empty()) return;
    // three hides the reflecting material while its pass draws (material.visible = false).
    std::vector<bool> wasVisible;
    for (Material* material : hidden) {
        wasVisible.push_back(material->visible);
        material->visible = false;
    }
    struct Restore {
        std::vector<Material*>& materials;
        std::vector<bool>& visible;
        ~Restore() {
            for (std::size_t i = 0; i < materials.size(); ++i) materials[i]->visible = visible[i];
        }
    } restore{hidden, wasVisible};
    for (const auto& reflector : drawn) {
        ReflectionPass& pass = reflectionPass(renderer, reflector);
        const bool skipForInterval =
            reflector->refreshInterval > 1 && pass.lastRenderFrame != 0 &&
            pass.renderer->sceneColorView() != nullptr && frame_ >= pass.lastRenderFrame &&
            (frame_ - pass.lastRenderFrame) < reflector->refreshInterval;
        if (skipForInterval) {
            if (encodeJobs) encodeJobs->push_back([] {});
            continue;
        }
        PerspectiveCamera& virtualCamera = *reflector->camera;
        if (poseReflection(*reflector, camera, virtualCamera)) {
            pass.lastRenderFrame = frame_;
            pass.database->matricesFresh_ = reuseMainFrame && !ranCallbacks_;
            // Bones the main pass posed this frame are current too: no callback ran to move them.
            pass.database->freshPrepare_ = pass.database->matricesFresh_ ? prepareId_ : 0;
            pass.database->gpuJoints_ = gpuJoints_;
            pass.database->activeReflector_ = reflector.get();
            std::array<double, 2> split{0, 0};
            pass.database->profiling = profiling;
            pass.database->encodeJobs = encodeJobs;
            pass.database->render(*pass.renderer, scene, virtualCamera, clear, profiling ? &split : nullptr);
            pass.database->activeReflector_ = nullptr;
            if (profiling) {
                reflectionMs_[0] += split[0];
                reflectionMs_[1] += split[1];
                reflectionItems_ += pass.database->drawn().size();
            }
            pass.database->freshPrepare_ = 0;
        }
        else {
            pass.lastRenderFrame = 0;
            if (encodeJobs) {
                pass.renderer->renderDeferred({}, CameraState{}, LightState{}, {0, 0, 0, 0});
                encodeJobs->push_back([renderer = pass.renderer] { renderer->encodePending(); });
            } else {
                pass.renderer->render({}, CameraState{}, LightState{}, {0, 0, 0, 0});
            }
        }
        for (const auto& message : pass.database->diagnostics()) diagnostics_.push_back(message);
    }
    // Each sampled mirror reads its own pass's view, published on the material's graph sources.
    for (const DrawItem& item : items) {
        if (!item.reflectors) continue;
        for (GraphReflector& mirror : *item.reflectors) {
            const auto pass = reflections_.find(mirror.reflector);
            if (pass == reflections_.end()) continue;  // no pass yet: this draw is not in the main view
            mirror.view = pass->second.renderer->sceneColorView();
            mirror.sampler = renderer.linearClampSampler();
        }
    }
}

} // namespace tn::engine
