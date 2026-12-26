#pragma once

#include <algorithm>
#include <iterator>
#include <memory>
#include "engine/foundation/flags.h"
#include <optional>
#include <map>

// three@0.185.1's Material and the five mesh materials, as the properties the native renderer
// reads (PRD-514). One class carries every type's fields; `type` says which three class it is, and
// each constructor sets that class's defaults. Skipped: maps other than `map` (only the diffuse map
// is sampled so far), stencil, clipping planes, dithering, userData, clone/toJSON. Physical features
// beyond ior/specular are kept as numbers so the renderer can refuse them by name (TN_MATERIAL_UNSUPPORTED)
// rather than drop them.

#include <cstdint>
#include <cstdlib>
#include <ctime>
#include <string>
#include <vector>
#include <string_view>

#include "engine/foundation/math/Color.h"
#include "engine/foundation/uuid.h"
#include "engine/foundation/math/Vector.h"
#include "engine/scene/object3d.h"
#include "engine/scene/texture.h"
#include "engine/shader/position_node.h"

namespace tn::engine {

class Plane;

enum class MaterialType : uint8_t { Basic, Lambert, Phong, Standard, Physical };
enum class Side : uint8_t { Front = 0, Back = 1, Double = 2 };  // three's FrontSide/BackSide/DoubleSide
/** three's blending modes: NoBlending 0 ... CustomBlending 5 (Subtractive and Multiply need premultipliedAlpha). */
enum class Blending : uint8_t { None = 0, Normal = 1, Additive = 2, Subtractive = 3, Multiply = 4, Custom = 5 };

/** three's EventDispatcher on a material: a copy or a clone starts with no listeners, as three's does. */
struct MaterialEvents : EventDispatcher {
    MaterialEvents() = default;
};

// A material may assign another material's color to blendColor in either direction.
// Alias only the channel storage, so two such references never retain the materials.
struct MaterialColors {
    Color color{1, 1, 1}, emissive{0, 0, 0}, specular, specularColor{1, 1, 1}, initialBlend{0, 0, 0}, subsurfaceColor{0, 0, 0};
};

struct MaterialColorSlots {
    const std::shared_ptr<MaterialColors> colorStorage = std::make_shared<MaterialColors>();
    Color& subsurfaceColor = colorStorage->subsurfaceColor;
    Color& color = colorStorage->color;
    Color& emissive = colorStorage->emissive;
    Color& specular = colorStorage->specular;
    Color& specularColor = colorStorage->specularColor;
    // The renderer does not consume constant blend colors.
    std::shared_ptr<Color> blendColor{colorStorage, &colorStorage->initialBlend};

    MaterialColorSlots() = default;
    MaterialColorSlots(const MaterialColorSlots& src) : MaterialColorSlots() { *this = src; }
    MaterialColorSlots& operator=(const MaterialColorSlots& src) {
        if (this == &src) return *this;
        // r188's Material.copy writes blendColor first, then the subclass copies
        // its own channels. A previously detached initialBlend stays untouched.
        blendColor->copy(*src.blendColor);
        subsurfaceColor.copy(src.subsurfaceColor);
        color.copy(src.color);
        emissive.copy(src.emissive);
        specular.copy(src.specular);
        specularColor.copy(src.specularColor);
        return *this;
    }
};

class Material : public MaterialColorSlots {
private:
    uint32_t version_ = 0, publicVersion_ = 0;
public:
    // Temporary internal measurement only; no setter/cache semantics change.
    struct Diagnostic {
        bool enabled = false, threadCpuSupported = false;
        uint64_t writes = 0, unchanged = 0, changed = 0, signedZero = 0, nan = 0;
        uint64_t recordRebuilds = 0, graphRebuilds = 0, recordCpuNs = 0, graphCpuNs = 0;
    };
    static Diagnostic& diagnostics() {
        static Diagnostic state = [] { Diagnostic d; const char* flag = flags::once<flags::MaterialDiagnostics>();
            d.enabled = flag && flag[0] == '1' && flag[1] == '\0'; return d; }();
        return state;
    }
    struct DiagnosticTimer {
        bool enabled; uint64_t& total; int64_t begin = -1;
        static int64_t now() {
#if defined(__linux__)
            timespec time{};
            if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time) == 0) return int64_t(time.tv_sec) * 1000000000 + time.tv_nsec;
#endif
            return -1; // Unsupported is explicit, never process CPU or wall time.
        }
        DiagnosticTimer(bool active, uint64_t& destination) : enabled(active), total(destination) {
            if (enabled) { begin = now(); diagnostics().threadCpuSupported = begin >= 0; }
        }
        ~DiagnosticTimer() { if (enabled) { const auto end = now();
            if (begin >= 0 && end >= begin) total += end - begin; else diagnostics().threadCpuSupported = false; } }
    };
    explicit Material(MaterialType type, bool nodeMaterial = false);
    [[nodiscard]] std::string_view typeName() const;  // "MeshStandardMaterial", ...

    MaterialType type;  // fixed at construction; copy() keeps the target's
    bool nodeMaterial;
    bool rawNodeMaterial = false;
    bool lights = true;  // Lambert and Phong node materials use scene lighting by default.
    shader::MaterialNodes nodes;
    // Retain authoring graphs across copies. The renderer explicitly refuses unlowered passes.
    std::map<std::string, shader::graph::Node> unsupportedGraphs;
    [[nodiscard]] const char* unsupportedGraph() const;
    uint32_t id;  // three's material id counter; a clone takes the next one
    std::string name;
    std::string uuid = generateUuid();  // three's: unique per material, new for a clone

    // Material
    bool spriteMaterial = false;
    bool lineMaterial = false;  // three's LineBasicMaterial: unlit, drawn by a Line or LineSegments
    // LineBasicMaterial and mesh wireframes retain these style settings even though
    // WebGPU, including three's WebGPUBackend, does not draw with them.
    struct Stroke {
        std::string cap = "round", join = "round";
        double width = 1;
    } stroke;
    /** three's PointsMaterial/PointsNodeMaterial: unlit, drawn by a Points object as point-list. */
    bool pointsMaterial = false;
    double rotation = 0;
    bool sizeAttenuation = true;
    /** three's PointsMaterial.size (default 1). Read and kept; WebGPU's point primitive is 1 px, so it
     *  moves no pixel on the Points path — as upstream, whose sized path is a Sprite (PRD-871). */
    double size = 1;
    bool transparent = false;
    bool forceSinglePass = false;  // three's: a transparent DoubleSide material draws in one pass
    double opacity = 1;
    double alphaTest = 0;
    /** The farthest the positionNode moves a vertex, in the geometry's own units (Unreal's
     *  MaxWorldPositionOffsetDisplacement). A displaced shadow caster's boxes grow by it at each instance's
     *  scale, so a virtual shadow page draws only the instances that can reach it; 0 means unknown, and the
     *  caster draws on every page. */
    double maxPositionOffset = 0;
    bool alphaHash = false;
    /** three r187: the cutoff fades over one pixel of alpha (`smoothstep`) instead of a hard test; see VertexVariant. */
    bool alphaToCoverage = false;
    /** Asks for the depth prepass (prepass.h) on an opaque draw it skips by default, an unlit or custom-fragment one:
     *  worth it where a dense draw covers itself many times over, such as near grass. */
    bool depthPrepass = false;
    // Per-material settings retained by three. The owned renderer does not consume them.
    double depthFunc = 3;  // LessEqualDepth
    bool allowOverride = true;
    bool clipIntersection = false, clipShadows = false, dithering = false;
    // Null and [] are distinct. Assignment keeps the planes; copy clones each occurrence.
    std::optional<std::vector<std::shared_ptr<Plane>>> clippingPlanes;
    std::optional<std::string> precision;
    bool depthTest = true;
    bool depthWrite = true;
    bool colorWrite = true;  // three's: false draws depth only, with every colour channel masked
    // r188 CPU state only. The renderer still ignores stencil operations.
    double stencilWriteMask = 0xff, stencilFunc = 519, stencilRef = 0, stencilFuncMask = 0xff;
    double stencilFail = 7680, stencilZFail = 7680, stencilZPass = 7680;
    bool stencilWrite = false;
    /** three's polygonOffset, polygonOffsetFactor and polygonOffsetUnits: a depth bias. */
    bool polygonOffset = false;
    double polygonOffsetFactor = 0, polygonOffsetUnits = 0;
    Side side = Side::Front;
    std::optional<Side> shadowSide;  // three's material.shadowSide: the faces a shadow pass draws; null derives it
    Blending blending = Blending::Normal;
    /** three's premultipliedAlpha: the output colour already carries its alpha (picks the blend factors). */
    bool premultipliedAlpha = false;
    /** three's CustomBlending state, as three's constants (ZeroFactor 200..., AddEquation 100...); -1 is null, which
     *  takes the colour value, as three's blendSrcAlpha/blendDstAlpha/blendEquationAlpha do. */
    int16_t blendSrc = 204, blendDst = 205, blendEquation = 100;  // SrcAlphaFactor, OneMinusSrcAlphaFactor, AddEquation
    int16_t blendSrcAlpha = -1, blendDstAlpha = -1, blendEquationAlpha = -1;
    double blendAlpha = 0;  // r188 constant blend alpha. Stored only, not consumed by the renderer.
    /** Everything besides `blending` that picks the blend state, packed for keys: premultipliedAlpha in bit 54, then
     *  blendSrc, blendDst, blendEquation, blendSrcAlpha, blendDstAlpha, blendEquationAlpha, 9 bits each, value + 1. */
    [[nodiscard]] uint64_t blendFactors() const {
        uint64_t key = premultipliedAlpha;
        for (const int16_t v : {blendSrc, blendDst, blendEquation, blendSrcAlpha, blendDstAlpha, blendEquationAlpha})
            key = key << 9 | (uint64_t(v + 1) & 0x1ff);
        return key;
    }
    bool visible = true;
    bool toneMapped = true;
    bool fog = true;
    /** NodeMaterial.positionNode: a builder graph replacing the local position; null keeps it. */
    std::shared_ptr<const shader::PositionNode> positionNode;

    // Mesh*Material
    double emissiveIntensity = 1;
    double roughness = 1;            // Standard, Physical
    double envMapIntensity = 1;
    Euler envMapRotation;
    double lightMapIntensity = 1, normalMapType = 0, displacementScale = 1, displacementBias = 0;
    double combine = 0, reflectivity = 1, refractionRatio = 0.98;
    bool wireframe = false;
    double metalness = 0;            // Standard, Physical
    double shininess = 30;           // Phong
    double ior = 1.5;                // Physical
    double specularIntensity = 1;    // Physical
    double clearcoat = 0, sheen = 0, transmission = 0, iridescence = 0, anisotropy = 0, dispersion = 0;
    // CPU property state. No shader contribution yet for these two lobes.
    double diffuseRoughness = 0, retroreflectivity = 0;
    double anisotropyRotation = 0;          // Physical
    double clearcoatRoughness = 0;          // Physical
    Vector2 clearcoatNormalScale{1, 1};     // Physical
    bool vertexColors = false;
    bool flatShading = false;
    /** Unreal's Two Sided Foliage shading model (PRD-651): a receiver that looks its shadow up where it stands. */
    bool twoSidedFoliage = false;
    /** Unreal's Subsurface Color on a Two Sided Foliage leaf (PRD-643): the sun it lets through. Absent (undefined in
     *  script) until the game sets one, as in three, so a marked material without it takes no transmitted light. */

    bool hasSubsurfaceColor = false;
    /** Unreal's Substrate rough diffuse, the EON model (PRD-653): direct light shades the diffuse lobe with EON, not Lambert. */
    bool roughDiffuse = false;
    Vector2 normalScale{1, 1};
    double aoMapIntensity = 1;
    double bumpScale = 1;  // Standard, Physical (Lambert and Phong declare it too; their programs do not read it yet)
    // Texture slots by three's property name (`map`, `normalMap`, ...); empty slots are absent.
    std::map<std::string, std::shared_ptr<const Texture>> maps;

private:
    static constexpr double Material::* switches_[] = {
        &Material::alphaTest, &Material::clearcoat, &Material::sheen, &Material::transmission,
        &Material::iridescence, &Material::anisotropy, &Material::dispersion,
        &Material::diffuseRoughness, &Material::retroreflectivity};
    uint32_t changedSwitches(const Material* previous) const;
public:
    /** three's Material.clone: every value copied, textures and nodes shared, with its own id and version. */
    [[nodiscard]] std::shared_ptr<Material> clone() const;
    /** three's Material.copy(source): every value taken from source; this keeps its class, id and version. */
    Material& copy(const Material& source);
    // Renderer invalidation includes ordinary property edits. Three exposes only explicit updates
    // and changes that toggle shader features.
    void needsUpdate() { ++version_; }
    void requestUpdate() { ++publicVersion_; needsUpdate(); }
    [[nodiscard]] uint32_t publicVersion() const { return publicVersion_; }
    void setNumber(double Material::*field, double next, bool animated = false) {
        if (((this->*field > 0) != (next > 0)) && std::find(std::begin(switches_), std::end(switches_), field) != std::end(switches_))
            ++publicVersion_;
        this->*field = next;
        if (animated) requestUpdate(); else needsUpdate();
    }
    MaterialEvents events;
    /** three's Material.dispose(): listeners hear "dispose". The engine frees GPU state when the material is released. */
    void dispose();
    [[nodiscard]] uint32_t version() const { return version_; }
    /** three's `material.version = n`: a plain counter a game may set; the renderer compares it. */
    void setVersion(uint32_t version) { if (publicVersion_ != version) needsUpdate(); publicVersion_ = version; }

    mutable std::size_t cachedUniformHash_ = 0;  // projection::detail::uniformHash, valid for one prepare
    mutable uint64_t uniformHashEpoch_ = 0;
};

}  // namespace tn::engine
