#pragma once

#include <chrono>
#include <stdexcept>
#include <functional>
#include <array>
#include <atomic>
#include <mutex>
#include <map>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <memory>
#include <tuple>
#include <vector>

#include <webgpu/webgpu.h>

#include "engine/foundation/buffers.h"
#include "engine/scene/geometry.h"
#include "engine/renderer/geometry_cache.h"
#include "engine/renderer/texture_residency.h"
#include "engine/renderer/gpu_resources.h"
#include "engine/renderer/compute.h"
#include "engine/renderer/frame_gpu_timer.h"
#include "engine/renderer/pipeline_cache.h"
#include "engine/renderer/render_features.h"
#include "engine/renderer/probes/volume.h"
#include "engine/renderer/shadows/virtual/atlas.h"
#include "engine/renderer/shadows/virtual/caster_plan.h"
#include "engine/renderer/shadows/virtual/gpu_pages.h"
#include "engine/shader/output.h"
#include "engine/shader/package.h"
#include "engine/shader/standard.h"

namespace tn::engine {

using Matrix = std::array<double, 16>;  // column-major, as three's Matrix4.elements

class SkinnedMesh;
class Bone;
class PerspectiveCamera;
struct GpuJointScene {
    struct MeshPart {
        std::weak_ptr<SkinnedMesh> mesh;
    };
    struct Rig {
        std::weak_ptr<SkinnedMesh> mesh;
        std::weak_ptr<Object3D> meshGroup;
        std::weak_ptr<Object3D> armature;
        std::weak_ptr<Object3D> placement;
        std::vector<MeshPart> parts;
        const void* skeleton = nullptr;
        Matrix bind{};
        uint32_t outputBase = 0;
        bool hasArmature = false;
        std::shared_ptr<BufferStore> instances;
        mutable uint64_t cachedBoxStamp = 0;
        mutable Box3 cachedWorldBox{};
    };
    uint64_t hierarchy = 0;
    std::shared_ptr<bool> valid = std::make_shared<bool>(true);
    std::shared_ptr<std::vector<float>> locals = std::make_shared<std::vector<float>>();
    std::vector<Rig> rigs;
    std::vector<uint8_t> drawUse; // Diagnostic-only, unioned across main, shadow and reflection passes.
    std::vector<std::weak_ptr<Bone>> bones;
    std::vector<JointComputeRig> topology;
    std::vector<uint32_t> parents;
    std::vector<std::array<float, 16>> fixed;
    std::unordered_map<const SkinnedMesh*, uint32_t> byMesh;
    void revoke();
    bool current() const;
    bool rigWorldBox(uint32_t rigIndex, uint64_t planStamp, Box3& out) const;
};
class TraaPass;
class PostEffects;
struct TraaOptions;
class Fog;
class Texture;  // the material's diffuse `map` (engine/scene/texture.h)
struct TextureMipmap;
class RetiredTextures;  // this renderer's subscription to texture retirements

/** Which program a draw uses; each kind reads the StandardMaterial fields it needs. */
enum class MaterialKind : uint8_t { Standard, Basic, Lambert, Phong, Physical };

/** A material graph's texture(object, uv) reads: the binding name ("nodeMap<id>") and the texture. */
using GraphTextures = std::vector<std::pair<std::string, const Texture*>>;

/**
 * A material graph's reflector() reads: the mirror's binding name ("reflector<serial>"), the mirror
 * (an engine::Reflector) whose pass drew the view, and that view and its sampler. A draw binds each
 * one by name, as it binds its graph textures, so one material may sample two mirrors.
 */
struct GraphReflector {
    std::string name;
    const void* reflector = nullptr;
    WGPUTextureView view = nullptr;
    WGPUSampler sampler = nullptr;
};
using GraphReflectors = std::vector<GraphReflector>;

/**
 * Diagnostic switch (TN_PROGRAM_PROBES=per-draw, or set by a test before a frame): a program's per-draw
 * probes are resolved on every draw again, as before FM3, so the two arms' pixels can be compared. False
 * by default: they are resolved once, when the program's layouts are built.
 */
bool& perDrawProbes();

/**
 * Diagnostic switch (TN_SHADOW_PAGE_SCAN=flat, or set by a test before a frame): each shadow page selects its
 * casters from the whole draw list again, as before FS9, so the two arms' shadow plans can be compared. False
 * by default: the pages select from a per-page index built once per granted level.
 */
bool& flatShadowSelection();

/**
 * Per-draw resolved GPU state, reused by the renderer while the draw's program variant and pipeline
 * target are unchanged. The render database owns one per record (a record rebuild clears it), and
 * DrawItem::cache points at it; a synthesized (batched) draw carries none and resolves afresh. The
 * fields the renderer compares are the same inputs three keys its program cache on. The handle fields
 * are the renderer's opaque types (Program*, WGPURenderPipeline, WGPUBindGroup).
 */
struct DrawItem;
/** What a shadow row's depth variant reads beyond the record's material half: the frame, the scene and the batch
 *  set these per draw, so they are matched exactly; the material half is matched by DrawItem::variantStamp. */
struct DepthRowKey {
    const void* material = nullptr; const void* nodes = nullptr; const void* fogNode = nullptr; const void* morph = nullptr;
    uint32_t morphTargets = 0;
    uint8_t fog = 0, side = 0, colorSize = 0;
    bool map = false;
    bool invariantPosition = false, background = false, sprite = false, receiveShadow = false, envMap = false,
         instanced = false, instanceColor = false, indirect = false, skinned = false, palette = false,
         shadowGroup = false, morphNormals = false, skinIdentityBind = false;
    bool operator==(const DepthRowKey&) const = default;
};
struct DrawCache {
    MaterialKind kind = MaterialKind::Standard;
    shader::VertexVariant variant;
    uint64_t lightsKey = 0;       // the light layout and receiveShadow the program was resolved for
    uint64_t targetKey = 0;       // the pipeline target inputs (side, blend, front face, ...)
    uint64_t mapGroupKey = 0;     // the textures/epoch the fragment bind group was built for
    struct DepthSlot {
        void* program = nullptr;
        void* pipeline = nullptr;
        uint64_t stamp = 0;
        DepthRowKey key;
        uint64_t targetKey = 0;
        bool masked = false;
    };
    DepthSlot depth;
    DepthSlot spotGpuDepth;
    void* program = nullptr;
    void* pipeline = nullptr;
    void* mapGroup = nullptr;
    uint64_t auxTargetKey = 0;
    void* auxPipeline = nullptr;
    uint64_t translucentTargetKey = 0;
    void* translucentPipeline = nullptr;
    bool prepass = false;             // PRD-888: `pipeline` is the depth-Equal one, drawn after a masked depth prepass
    void* prepassPipeline = nullptr;  // ...and that prepass's depth-only pipeline, under `targetKey`
    const void* velocitySourceProgram = nullptr;  // cached TRAA velocity program for source main program
    void* velocityProgram = nullptr;
    bool velocitySharedView = false;
    bool velocitySupported = false;
    std::pair<Box3, double> shadowBounds;
    /** The caster's own geometry box, before any instance or model transform: the local AABB a batched VSM page row
     *  transforms per instance. Built beside `shadowBounds`. */
    Box3 localShadowBox;
    // PRD-775: a batched VSM depth draw's own program and pipeline, kept apart from the mover/lamp depth cache above
    // so the two never collide.
    void* vsmDepthProgram = nullptr;
    void* vsmDepthPipeline = nullptr;
    uint64_t vsmDepthStamp = 0;
    DepthRowKey vsmDepthKey;
    uint64_t vsmDepthTargetKey = 0;
    bool vsmDepthMasked = false;
    // FG1: an instanced draw's world box per instance, built with `shadowBounds` under the same key; empty for any
    // other draw. A virtual shadow page draws only the instances whose box can reach it.
    std::vector<Box3> shadowInstanceBoxes;
    using ShadowBoundsKey = std::tuple<const BufferStore*, uint32_t, uint64_t, uint64_t,
                                      const BufferStore*, uint32_t, uint64_t, uint64_t, uint32_t, Matrix, double,
                                      std::array<double, 6>>;  // the geometry box that bounds a displaced draw, else zeros
    std::optional<ShadowBoundsKey> shadowBoundsKey;
    std::weak_ptr<const BufferStore> shadowPositionsOwner, shadowInstancesOwner;
    uint64_t shadowBoundsBuilds = 0;
    uint64_t shadowVertexScans = 0;  // rebuilds that read every vertex position
    // A rigid draw's vertex box in geometry space, keyed by the position store's revisions alone: a caster that only
    // moved rebuilds its world box from this, without reading a vertex (PRD-871).
    std::optional<std::tuple<const BufferStore*, uint32_t, uint64_t, uint64_t>> vertexBoxKey;
    Box3 vertexBox;
    const std::pair<Box3, double>& virtualShadowBounds(const DrawItem& item, uint64_t planStamp = 0);
};

/** One opaque draw. The render database (PRD-514 phase 1) fills these from the scene graph. */
struct DrawItem {
    /** Moves whenever refresh() re-resolves the material half (material, maps, nodes, vertex colours); 0 for a
     *  draw no record refreshes. A shadow row with an unmoved stamp and key keeps its depth program. */
    uint64_t variantStamp = 0;
    const Object3D* shadowObject = nullptr;
    uint32_t layers = 1;
    bool mainPass = true;
    bool background = false;
    const Fog* fog = nullptr;
    Matrix backgroundRotation{};
    uint64_t key = 0;                    // the renderable's stable identity; its GPU record persists under it
    BufferStore* positions = nullptr;    // vec3 float
    BufferStore* normals = nullptr;      // vec3 float; unused by Basic
    BufferStore* uvs = nullptr;          // vec2 float; only a mapped material's program reads it
    /** material.polygonOffset's depth bias (units) and slope scale (factor), zero without it. */
    int32_t depthBias = 0;
    float depthBiasSlopeScale = 0;
    /** The geometry's other attributes (TSL attribute(name) reads them), float, and whether each is an
     *  InstancedBufferAttribute read once per instance. Its record owns the list and the draw points at it,
     *  as it points at its material: a per-frame copy allocated a vector per draw per frame for nothing. */
    struct CustomAttribute {
        std::string name;
        BufferStore* store = nullptr;
        bool perInstance = false;
    };
    /** A draw pointed at no record (a test's, the background's own) reads this one: empty, and never written. */
    static std::vector<CustomAttribute>& noAttributes() {
        static std::vector<CustomAttribute> none;
        return none;
    }
    /** A hand-built draw that reads no graph gets this one: empty, and never written. */
    static shader::MaterialNodes& noNodes() {
        static shader::MaterialNodes none;
        return none;
    }
    std::vector<CustomAttribute>* attributes = &noAttributes();
    BufferStore* colors = nullptr;       // material.vertexColors: the `color` attribute as float32
    uint8_t colorSize = 0;               // its item size, 3 or 4; 0 without vertex colours
    BufferStore* indices = nullptr;      // u16 or u32; null draws non-indexed
    DrawRange drawRange{};
    Matrix matrixWorld{};
    // A merged draw retains its first member's render-list origin when its model becomes identity.
    std::optional<std::array<double, 3>> sortOrigin;
    /** The geometry's bounding-sphere centre, local: three's render list keys a mesh by that point in
     *  world space, not by the object's origin (renderers/common/StandardDrawingPipeline.js:236-241), and
     *  a shape whose vertices sit off-centre ranks the other way round. `sortOrigin` wins when it is set. */
    std::optional<std::array<double, 3>> sortCenter;
    /** The geometry's own boundingBox, local, when it has one: three's stated bounds for a mesh whose vertices a
     *  positionNode moves (an impostor quad relocated per instance), which a virtual shadow places it by. */
    std::optional<Box3> geometryBox;
    const shader::StandardMaterial* material = nullptr;
    /** The material's diffuse `map`, if any: the fragment samples it at `uvTransform * vec3(uv, 1)`. */
    const Texture* map = nullptr;
    /** A tangent-space normalMap (decoded image, uv present) and the material's normalScale. */
    const Texture* normalMap = nullptr;
    double normalScaleX = 1, normalScaleY = 1;
    /** MeshStandardMaterial's roughnessMap, metalnessMap, aoMap and emissiveMap, and MeshPhysicalMaterial's
     *  specularColorMap, specularIntensityMap, clearcoat maps and anisotropyMap, by shader::PbrMap (decoded image,
     *  uv present). */
    std::array<const Texture*, shader::kPbrMapCount> pbrMaps{};
    double aoMapIntensity = 1;
    /** The environment (scene.environment or material.envMap): its PMREM is sampled for IBL. */
    const Texture* envMap = nullptr;
    double envMapIntensity = 1;
    Matrix envRotation{1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
    /** A node graph's pmremTexture source: prefiltered as an environment is, sampled as "pmrem". */
    const Texture* pmremMap = nullptr;
    /** A node graph's texture(object) samples, by binding name (`t_<name>`, either stage); null when it has none. */
    const GraphTextures* nodeTextures = nullptr;
    /** A node graph's storage(attribute) reads, by storage buffer name; null when it has none. */
    const std::vector<std::pair<std::string, const BufferAttribute*>>* nodeStorages = nullptr;
    Matrix pmremRotation{1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};  // three's materialEnvRotation
    /** A node graph's reflectors (engine::Reflector), each with its mirrored pass's view; null when it has none. */
    GraphReflectors* reflectors = nullptr;
    MaterialKind kind = MaterialKind::Standard;
    /** three's Line (LineStrip) and LineSegments (LineList) draw lines; everything else triangles. */
    WGPUPrimitiveTopology topology = WGPUPrimitiveTopology_TriangleList;
    // Render-list inputs, as three's RenderList reads them.
    uint64_t id = 0;           // Object3D.id: the sort's last tiebreak
    int renderOrder = 0;       // Object3D.renderOrder
    bool transparent = false;  // material.transparent: drawn after opaques, back to front, blended
    bool forceSinglePass = false;  // material.forceSinglePass: a transparent DoubleSide draws once
    bool depthWrite = true;    // material.depthWrite
    bool depthTest = true;     // material.depthTest: false draws over nearer surfaces (compare Always)
    bool colorWrite = true;    // material.colorWrite
    // SkinnedMesh: the skin attributes, the skeleton's palette this frame and the bind matrices.
    BufferStore* skinIndices = nullptr; // u8, u16 or u32 ×4
    BufferStore* skinWeights = nullptr; // f32 ×4
    // Morph targets: the geometry (its morphPositions/morphNormals) and the mesh's influences.
    const BufferGeometry* morphGeometry = nullptr;
    const std::vector<double>* morphInfluences = nullptr;
    const std::vector<float>* boneMatrices = nullptr;
    uint64_t boneVersion = 0;
    Matrix bindMatrix{}, bindMatrixInverse{};
    SkinnedMesh* skinnedRig = nullptr; // authored rig, for projection eligibility and palette writes
    std::shared_ptr<GpuJointScene> gpuJoints;
    uint32_t gpuJointRig = 0;
    std::vector<uint32_t> gpuJointRigs; // Batch instance order; singleton draws use gpuJointRig.
    uint32_t boneStride = 0;           // palette matrices per instance; zero on exact skinned draws
    uint32_t boneOffset = 0;           // matrices into `boneMatrices` where this draw's rig starts: a rig's shadow
                                       // copy reads its own slot of the batch's root-relative palette (PRD-872)
    /** A virtual shadow page's grouped caster (FM8): one instanced row draws every caster the page selected
     *  for this geometry and material, and the vertex stage reads each one's own placement from the frame's
     *  `instances` storage and its own bone base and bind pair from `shadowSkin`, so one palette per rig per
     *  frame serves every page that draws it. */
    bool shadowGroup = false;
    /** Both bindMatrix and bindMatrixInverse are exact identity (or GPU joints are active). */
    bool skinIdentityBind = false;
    /** Settled static shadow batch sharing one AutoLOD chain: page-level LOD reads this instead of per-mesh lookup. */
    const shadows::ShadowLodChain* shadowLodChain = nullptr;
    /** Automatic index-only shadow LOD chain for dense indexed meshes; lower priority than shadowLodChain and control->lods. */
    const shadows::ShadowLodChain* autoShadowLodChain = nullptr;
    double shadowLodMaxScale = 0.0;
    /** three's flipSided: mirrored authored meshes reverse the front-face winding. */
    [[nodiscard]] WGPUFrontFace frontFace() const {
        Matrix4 world;
        world.elements = matrixWorld;
        return world.determinant() < 0 ? WGPUFrontFace_CW : WGPUFrontFace_CCW;
    }
    bool castShadow = false;    // Object3D.castShadow: drawn into every shadow map
    bool receiveShadow = false; // Object3D.receiveShadow: its lit program reads the shadow maps
    uint8_t side = 0;           // material.side: 0 FrontSide, 1 BackSide, 2 DoubleSide
    uint8_t shadowSide = 255;   // material.shadowSide, the same codes; 255 is null
    bool flatShading = false;   // material.flatShading: the face normal replaces the vertex normal
    bool twoSidedFoliage = false;  // material.twoSidedFoliage: Unreal's Two Sided Foliage receiver (PRD-651)
    bool roughDiffuse = false;     // material.roughDiffuse: Unreal's Substrate rough diffuse, EON (PRD-653)
    uint8_t blending = 1;       // material.blending: three's NoBlending 0 ... CustomBlending 5
    uint64_t blendFactors = 0;  // Material::blendFactors(): premultipliedAlpha and the custom factors
    // InstancedMesh: one mat4 (16 floats) per instance, an optional rgb per instance, and how many draw.
    BufferStore* instanceMatrices = nullptr;
    BufferStore* instanceColors = nullptr;
    uint32_t instanceCount = 1;
    // three's geometry.setIndirect (PRD-857): the record a GPU kernel fills, read by the draw in place of
    // instanceCount; the byte offset of this geometry's record in it. Null draws direct.
    BufferStore* indirect = nullptr;
    IndirectOffset indirectOffset{};
    bool sprite = false, spriteSizeAttenuation = true;
    std::array<double, 2> spriteCenter{0.5, 0.5};
    double spriteRotation = 0;
    // Automatic batching (RenderDatabase): which material it draws, and whether it may share a draw.
    const void* materialKey = nullptr;
    bool batchable = false;
    /** The material's node graph (and the scene's fog node, which prepare writes into it): the record owns the
     *  graph, the draw points at it. Copying the graph per draw per frame was 14 refcount bumps each. */
    shader::MaterialNodes* nodes = &noNodes();
    std::shared_ptr<const shader::PositionNode> positionNode;  // the material's; null keeps positionLocal
    /** The record's resolved-state cache, or null for a synthesized draw (the renderer then resolves afresh). */
    DrawCache* cache = nullptr;
};

/** A primitive whose transform, instance buffers, geometry, cast/layers state or scene membership changed in the
 *  last prepare (PRD-913, PRD-775 Phase 2). The render database hands the change set to the VSM stage, so a caster
 *  the frame did not touch costs no state transition. */
struct DirtyPrimitive {
    uint64_t objectId = 0;
    bool transformChanged = false;
    bool instanceChanged = false;
    bool geometryChanged = false;
    bool added = false;
    bool removed = false;
    Box3 oldBounds{};
    Box3 newBounds{};
};

struct CameraState {
    Matrix matrixWorldInverse{};
    // The camera's own world matrix: three transforms a view-space reflection direction by it
    // (cameraWorldMatrix) for environment, ambient and hemisphere radiance. Identity until set: zeros would make
    // every lit pixel normalize(0).
    Matrix matrixWorld{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    // In three's WebGPUCoordinateSystem (clip z 0..1): WebGPURenderer.render switches a camera to it
    // and recomputes projectionMatrix, so the render database does the same before it fills this.
    Matrix projectionMatrix{};
    /** The camera's near and far planes (TSL's cameraNear / cameraFar). */
    double near = 0.1, far = 2000;
    uint64_t sceneId = 0, cameraId = 0;
};

/** One direct light, world space and linear colour with its intensity folded in. */
struct DirectLight {
    uint64_t id = 0;
    enum class Kind : uint8_t { Directional, Point, Spot };
    Kind kind = Kind::Directional;
    std::array<double, 3> color{0, 0, 0};
    std::array<double, 3> direction{0, 1, 0}; // directional: towards the light; spot: target to light
    std::array<double, 3> position{0, 0, 0};  // point and spot
    double distance = 0, decay = 2;           // point and spot: the cutoff (0 none) and the falloff exponent
    double sourceRadius = 0;                  // point and spot: Unreal's Source Radius in metres (PRD-653)
    double coneCos = 0, penumbraCos = 0;      // spot: cos(angle) and cos(angle * (1 - penumbra))
    /**
     * Set when the light casts a shadow and the shadow map is on (three's LightShadow after
     * updateMatrices): the shadow camera's view and projection draw the depth map, and `matrix` takes a
     * world position to the map's uv and depth.
     */
    struct Shadow {
        std::shared_ptr<const shadows::AtlasOptions> virtualShadow;
        std::optional<std::array<double, 6>> sourceAngleFilter;  // as LightShadow's
        std::optional<std::array<double, 4>> sourceRadiusFilter;
        double tanHalfFov = 1;  // a perspective map's: a cube face's is 1
        Matrix view{}, projection{}, matrix{};
        double bias = 0, normalBias = 0, radius = 1, intensity = 1;
        uint32_t width = 512, height = 512;
        // A point light's: a cube map, one view per face (PointShadowNode's WebGPU face order), and
        // the camera's near and far, which turn a distance into the stored depth.
        bool cube = false;
        std::array<Matrix, 6> faceViews{};
        double near = 0, far = 0;
        uint32_t layersMask = 1;
        /** The refresh this map answers when `autoUpdate` is off, unique per request; 0 follows the casters. */
        uint64_t request = 0;
    };
    std::optional<Shadow> shadow;
    static DirectLight directional(std::array<double, 3> towards, std::array<double, 3> color) {
        DirectLight l;
        l.direction = towards;
        l.color = color;
        return l;
    }
};

/** Light values in world space and linear colour, intensity folded in (three's physically correct units). */
struct LightState {
    const Matrix& shadowMatrix(uint64_t id) const {
        for (const auto& light : direct) if (light.id == id) {
            if (!light.shadow) throw std::runtime_error("TN_NATIVE_LIGHT_SHADOW_MISSING: " + std::to_string(id));
            return light.shadow->matrix;
        }
        throw std::runtime_error("TN_NATIVE_LIGHT_NOT_RENDERED: " + std::to_string(id));
    }
    std::vector<DirectLight> direct; // three's LightsNode order: by Object3D id, the scene's first
    std::size_t sceneDirect = SIZE_MAX;  // direct lights past these are outside the scene: only a lightsNode sums them
    std::array<double, 3> hemisphereSky{0, 0, 0};
    std::array<double, 3> hemisphereGround{0, 0, 0};
    std::array<double, 3> hemisphereUp{0, 1, 0};
    std::array<double, 3> ambient{0, 0, 0};
    /** Each ambient and hemisphere light's own term, in the scene or not: a material's lightsNode sums only the ones it
     *  lists. ponytail: the first listed hemisphere light draws, as in the scene. */
    std::vector<std::pair<uint64_t, std::array<double, 3>>> ambients;
    struct Hemisphere { uint64_t id = 0; std::array<double, 3> sky{}, ground{}, up{0, 1, 0}; };
    std::vector<Hemisphere> hemispheres;
};

/** three's renderer output settings: `toneMapping`, `toneMappingExposure`, `outputColorSpace`. */
struct OutputState {
    std::optional<shader::ToneMapping> toneMapping;  // empty: NoToneMapping
    double toneMappingExposure = 1;
    bool srgb = true;  // false: LinearSRGBColorSpace
    shader::graph::Node customToneMapping;
};

/**
 * three's renderer settings by their JS values: the `toneMapping` constant, `toneMappingExposure` and
 * `outputColorSpace`. Returns the OutputState, or empty with `refusal` naming the value the renderer
 * does not implement; a value is never mapped to a neighbour. Shared by the V8 player and the web host.
 */
std::optional<OutputState> outputStateOf(double toneMapping, double exposure, const std::string& colorSpace,
                                         std::string& refusal, shader::graph::Node custom = {});

/** How many output passes (the tone-mapped image a frame presents) have been recorded in this process. */
uint64_t outputPassesRecorded();

/**
 * The native renderer's draw core (PRD-514): standard-material meshes into a linear RGBA16Float
 * scene target with depth, then three's output pass — tone mapping, then the output colour space —
 * into the RGBA8 frame, at the size the caller sets. The clear colour is linear and goes through the
 * output pass too, as three's background does. GPU records — geometry copies, pipelines, uniform buffers
 * and bind groups — persist across frames; a frame only rewrites uniforms and records commands.
 */
class Renderer {
public:
    /** `features` is the host's (PRD-840): web_host passes RenderFeatures::web(), the native hosts native(). */
    Renderer(WGPUInstance instance, WGPUDevice device, WGPUQueue queue, EventQueue& events,
             RenderFeatures features = kBuildRenderFeatures);
    ~Renderer();
    /** The render choices this renderer makes; a pinned build returns a constant (render_features.h). */
    const RenderFeatures& features() const { return effectiveRenderFeatures(features_); }
    Renderer(const Renderer&) = delete;
    Renderer& operator=(const Renderer&) = delete;

    /**
     * A storage buffer a positionNode reads, bound by its name (`storage("positions", ...)` in the
     * graph): e.g. the positions a compute pass wrote. It stays bound until set again.
     */
    void setStorage(const std::string& name, Handle buffer, uint64_t bytes) { externalStorage_[name] = {buffer, bytes}; }

    /**
     * PRD-620: `Fn(...)().compute(n)` over storage(attribute) buffers. prepareCompute compiles the node's
     * pass (throwing TN_COMPUTE_* by name for a program it cannot hold); dispatchCompute submits one
     * dispatch with the uniform values it was queued with, ahead of every later submission; readStorage
     * copies the attribute's GPU buffer to the host (completing on a later drain); releaseStorage drops
     * the attribute's GPU copy, which the next use uploads again from its CPU contents.
     */
    void prepareCompute(const shader::graph::Node& node);
    void dispatchCompute(const ComputeDispatch& dispatch);
    /** Records `dispatches` into one compute pass and one submission; a dispatch that throws goes to `failed`, records nothing, and the rest still run. */
    void dispatchCompute(std::span<const ComputeDispatch> dispatches, const std::function<void(const std::string&)>& failed);
    GpuStatus readStorage(const BufferAttribute& attribute, ReadbackCallback done);
    struct StorageRead {
        const BufferAttribute& attribute;
        ReadbackCallback done;
    };
    void readStorages(std::span<const StorageRead> reads);
    void releaseStorage(const BufferAttribute& attribute);

    // Internal production admission: resources are validated before Bone boundaries become live.
    std::shared_ptr<GpuJointScene> prepareGpuJoints(Object3D& scene, std::shared_ptr<GpuJointScene> shared = {});
    std::shared_ptr<GpuJointScene> currentGpuJoints() const {
        return gpuJoints_ && gpuJoints_->current() ? gpuJoints_ : nullptr;
    }

    // VirtualShadowNode's explicit depth, fixed refresh/gate path. Unsupported policies are
    // named at this boundary rather than silently selected by a light's ordinary shadow.
    /** ProbeVolume's seven padded SH sub-volumes, bound by the sampling node's name. */
    void setProbeVolume(const std::string& name, const probes::ProbeVolume& volume, bool capture = false);
    /** Linear HDR capture before post/tone mapping; tightly packed RGBA16Float bytes. */
    GpuStatus readProbePixels(ReadbackCallback done);
    /** The post normal target (RGBA16Float, packed rows); InvalidHandle until a post pass has read "normal". */
    GpuStatus readNormalPixels(ReadbackCallback done);
    /** The post albedo target (RGBA16Float, packed rows); InvalidHandle until a post pass has read "albedo". */
    GpuStatus readAlbedoPixels(ReadbackCallback done);
    /** The emitted radiance (RGBA16Float); InvalidHandle until a post pass reads "emissive". */
    GpuStatus readEmissivePixels(ReadbackCallback done);
    /** The indirect diffuse light (RGBA16Float); InvalidHandle until a post pass reads "indirectDiffuse". */
    GpuStatus readIndirectPixels(ReadbackCallback done);
    /**
     * The region [x, y, width, height] of one custom MRT slot's attachment (three's PassNode.getTexture(slot)
     * read back), packed RGBA16Float rows, top row first. InvalidHandle until a frame draws that slot.
     */
    GpuStatus readMrtPixels(std::string_view slot, uint32_t x, uint32_t y, uint32_t width, uint32_t height,
                            ReadbackCallback done);
    /** Shared with sibling passes. Disabled maps return to full size before use. */
    void setTextureResidency(bool enabled) { textures_->residencyEnabled = enabled; }
    /**
     * Texels of a far map against what its place on the screen can show: 1 loses nothing, 0.5 gives one more level back.
     * A map within `residency::reach` and a pinned one keep every texel.
     */
    void setTextureDetail(double detail) { textures_->detail = detail; }
    residency::Info textureResidencyInfo() const;
    /** Textures the renderer holds GPU copies of (a destroyed Texture's are released at the next frame). */
    std::size_t materialTextureCount() const { return textures_->records.size(); }
    /** What the last frame refused or skipped by name; cleared at the start of each frame. */
    const std::vector<std::string>& diagnostics() const { return diagnostics_; }
    /** The smallest and largest edge of the lamp maps the footprint sized, {0, 0} without one (PRD-650). */
    std::array<uint32_t, 2> lampShadowExtent() const {
        std::array<uint32_t, 2> extent{0, 0};
        for (const auto& [light, motion] : lampMotion_) {
            const uint32_t size = lampShadowSize(light);
            if (!size) continue;
            extent[0] = extent[0] ? std::min(extent[0], size) : size;
            extent[1] = std::max(extent[1], size);
        }
        return extent;
    }
    /** The edge of light `light`'s lamp map as last allocated, 0 without one (PRD-650). */
    uint32_t lampShadowSize(std::size_t light) const {
        for (const auto* maps : {&shadowMaps_, &cubeShadowMaps_})
            if (light < maps->size() && (*maps)[light].width) return (*maps)[light].width;
        return 0;
    }
    /** Separate capture targets: probe work never resizes the presented frame or its post history. */
    Renderer& probeCaptureRenderer();
    /** The face camera of a probe capture, shared so a render callback that keeps its handle is safe. The
     *  capture creates it on the first face and poses it again for each one. */
    std::shared_ptr<PerspectiveCamera>& probeCaptureCamera() { return probeCamera_; }
    /**
     * The renderer `owner`'s mirror pass draws with, one per reflector for this renderer's life. The frame's
     * database and a compile-only database (core's warm-up) share it, so the program a warm-up builds for the
     * mirror is the one the mirror draws with: Unreal precaches a primitive's PSOs for every mesh pass when it
     * enters the scene, not when a view first reaches it (UE 5.8.3: Engine/Source/Runtime/Engine/Private/
     * PSOPrecache.cpp:230). An expired owner's renderer is released on the next call.
     */
    Renderer& reflectionRenderer(const std::shared_ptr<const void>& owner);
    /** A sibling renderer on the same device for a render target or a reflection: it shares this one's map
     *  textures, geometry copies, layout/pipeline caches, and shared target command encoder. */
    std::unique_ptr<Renderer> sibling(bool sceneOnly = false) {
        auto child = std::make_unique<Renderer>(instance_, device_, queue_, events_, features_);
        // Compute stamps births in the owner. A later post or reflection draw must read the same epoch.
        child->start_ = start_;
        child->sceneOnly_ = sceneOnly;
        child->cpuMetered_ = false;
        child->textures_ = textures_;
        child->passTimer_ = passTimer_;
        child->ownsPassTimer_ = false;
        child->worldTimerSegments_ = false;
        child->gpu_.shareSubmissions(gpu_);
        child->geometry_ = geometry_;
        child->layouts_ = layouts_;
        child->pipelines_ = pipelines_;
        child->hostTargetEncoder_ = ownedTargetEncoder_ ? std::weak_ptr<SharedTargetEncoder>(ownedTargetEncoder_)
                                                        : hostTargetEncoder_;
        child->ownedTargetEncoder_.reset();
        return child;
    }
    /** Finishes and submits any render-target passes batched on the shared target command encoder. */
    void flushTargetEncoder();
    const Renderer* postSource() const { return postSource_; }
    /** The last render's linear HDR scene target (RGBA16Float), before post and the output transform. */
    void copyDepthToTexture(const Texture& texture);
    /** The main renderer's scene colour and depth this target's materials read by name. A bind group built over views the
     *  main renderer has since replaced (a resize, or temporal AA replacing multisampling) holds textures that keep their
     *  last frame, so replaced views rebuild the groups. */
    void setSourceAttachments(Renderer& main) {
        const bool replaced = sourceScene_ != main.sceneView_ || sourceDepth_ != main.depthView_;
        source_ = &main;
        sourceScene_ = main.sceneView_;
        sourceDepth_ = main.depthView_;
        if (replaced) rebuildGroups();
    }
    /** A render target's renderer is read through `sceneColorView()` and `readProbePixels()`, never as a finished frame: its output pass would draw an image nothing reads. */
    void skipOutputPass() { writesOutput_ = false; }
    /** Reflection renderers can skip shadow map planning/rendering (`skipShadows_ = true`). */
    void setSkipShadows(bool skip) { skipShadows_ = skip; }
    /** Coalesce dirty upload ranges by merging smallest gaps first until `ranges.size() <= maxWrites`, falling back
     *  to a single contiguous write only when `dirtyBytes * 2 >= span`. */
    static void coalesceDirtyRanges(std::vector<std::pair<uint64_t, uint64_t>>& ranges, std::size_t maxWrites,
                                    std::vector<uint64_t>& gapScratch);
    /** three's autoClear false / clear(color, depth): the next renders load the scene colour or depth instead of clearing it. */
    void keepContents(bool color, bool depth, bool preserveMsaa = true) {
        keepColor_ = color;
        keepDepth_ = depth;
        preserveMsaa_ = preserveMsaa;
    }
    /** The renderer whose post render-to-texture passes this target's materials sample (a material node may read one). */
    void setPostSource(const Renderer* main) { postSource_ = main; }
    /** The scene depth, single-sampled, for a target that samples it: every later canvas frame resolves it (drawsCanvas). */
    WGPUTextureView sceneDepthView();
    WGPUTextureView sceneColorView() const { return sceneView_; }
    /** An array render target's storage: `layers` 2D images of the scene colour's size and format, `levels` mips each. */
    WGPUTexture createLayerArray(uint32_t width, uint32_t height, uint32_t layers, uint32_t levels);
    /** Copies the scene colour into mip 0 of `layer`, then builds every layer's mip chain when `mipmaps`. */
    void copySceneColorToLayer(WGPUTexture array, uint32_t layer, uint32_t layers, uint32_t levels, bool mipmaps);
    /** Mip `level` of `layer` of an array made by createLayerArray, as readProbePixels rows. */
    GpuStatus readLayerPixels(WGPUTexture array, uint32_t layer, uint32_t level, ReadbackCallback done);
    WGPUTexture sceneColorTexture() const { return sceneColor_; }
    /** The RGBA8 output frame a render() with no present target draws, and blitTo copies to the window. */
    WGPUTextureView outputColorView() const { return colorView_; }
    /** The format the scene colour is drawn and read in: RGBA16Float, RGBA32Float for a FloatType render target, RG16Float/RG32Float for an RGFormat one (a 32-bit target is never multisampled). */
    void setSceneFormat(WGPUTextureFormat format);
    /**
     * This renderer draws the game's canvas and picks its own targets. With no tone mapping, no display encode and no
     * post graph, the output pass is a copy, so the scene draws into 8-bit colour as three draws straight to its canvas
     * (Renderer._getFrameBufferTarget), and a multisampled frame resolves into an RGBA8 canvas with no output pass. A
     * multisampled depth resolves only for a frame that reads it.
     */
    void drawsCanvas();
    /** True when a blended draw into RGBA32Float is valid on this device (float32-blendable); `forceHalfFloatTargets` says no, for tests. */
    bool float32Blendable() const { return !forceHalfFloatTargets_ && wgpuDeviceHasFeature(device_, WGPUFeatureName_Float32Blendable); }
    void forceHalfFloatTargets(bool force) { forceHalfFloatTargets_ = force; }
    WGPUTextureFormat sceneFormat() const { return sceneFormat_; }
    /** Linear filtering, clamped to the edge: three's RenderTarget texture defaults. */
    WGPUSampler linearClampSampler();
    void setVirtualShadow(std::size_t light, const shadows::AtlasOptions& options);
    /** `tanHalfFov` is the main view's (0 for a pass that is not it): auto-sized atlases measure on it. */
    void syncVirtualShadows(const LightState& lights, double tanHalfFov = 0);
    bool hasVirtualShadows() const { return !virtualShadows_.empty(); }
    /** True when every active virtual shadow has mapped its clip levels: the depth inputs a frame samples exist. */
    bool virtualShadowsInitialized() const {
        for (const auto& [light, shadow] : virtualShadows_)
            if (!shadow.atlas.initialized()) return false;
        return true;
    }
    /** Levels every virtual shadow still owes a render (PageAtlas::pendingLevels), or -1 with none. */
    int virtualShadowPendingLevels() const {
        if (virtualShadows_.empty()) return -1;
        int pending = 0;
        for (const auto& [light, shadow] : virtualShadows_) pending += shadow.atlas.pendingLevels();
        return pending;
    }
    /** The page plan of light `light`'s virtual shadow, or null. */
    const shadows::PageAtlas* virtualShadowAtlas(std::size_t light) const {
        const auto it = virtualShadows_.find(light);
        return it == virtualShadows_.end() ? nullptr : &it->second.atlas;
    }
    /**
     * Light `light`'s virtual-shadow depth map, or null. `setVirtualShadow` creates it with the entry, because a
     * cached program's bind groups are rebuilt before the frame's first shadow pass draws the atlas.
     */
    WGPUTextureView virtualShadowMapView(std::size_t light) const {
        const auto it = virtualShadows_.find(light);
        return it == virtualShadows_.end() ? nullptr : it->second.map.view;
    }
    /**
     * FS11: one record per light, one entry per position in the frame's frozen draw list. The frame's caster
     * bookkeeping (bounds, diameter, whether the draw casts into this light) is a flat index, not two maps keyed by
     * `DrawItem::key`, so a frame neither allocates a node per caster nor descends a tree per probe. The vector is
     * reused between frames: an unchanged draw list keeps its storage.
     */
    struct CasterRecord {
        Box3 bounds;
        double diameter = 0;
        bool casts = false;
        const std::vector<Box3>* instances = nullptr;  // FG1: the draw cache's per-instance boxes, one per instance
    };
    [[nodiscard]] const std::map<std::size_t, std::vector<CasterRecord>>& casterRecords() const { return casterRecords_; }
    /** Morph-target packs this renderer ran: one per geometry revision and target write, not one per frame. */
    [[nodiscard]] uint64_t morphPackCount() const { return morphPacks_; }
    /** The morph target floats that the last frame's draws read. */
    [[nodiscard]] size_t morphDataFloats() const { return storages_.at("morphData").data.size(); }
    void cutVirtualShadows() { virtualCut_ = true; }
    void setOutput(const OutputState& output);
    /** A post pass between the scene and the output transform; null draws the scene straight out. */
    void setPostNode(std::shared_ptr<const shader::PostNode> post);
    void setPostGraph(shader::graph::Node root);
    /** A render-graph normal/history input supplied by its native producer; borrowed view. */
    void setPostInput(const std::string& name, WGPUTextureView view);
    void setTraa(const TraaOptions& options);
    TraaPass* traaDebugPass() const { return traa_.get(); }
    /**
     * The temporal pass as the last planned frame left it: whether a traa() effect is in the post graph, the frames it has
     * begun, whether the next resolve has history, and the sub-pixel jitter in pixels. A snapshot taken where frames are
     * planned, so the game thread reads it while the render thread encodes the frame before.
     */
    struct TemporalStatus {
        bool active = false, historyValid = false;
        uint64_t frame = 0;
        double jitterX = 0, jitterY = 0;
        // The newest counted frame (one in `TraaPass::kMeasureEvery` is counted): the pixels whose history the resolve
        // discarded (`rejected`: off screen or disoccluded), the pixels whose history it pulled into the colour
        // neighbourhood (`clamped`), the pixel count of that frame and the frame it was. All 0 until the first count.
        uint32_t rejected = 0, clamped = 0, pixels = 0;
        uint64_t countedFrame = 0;
    };
    const TemporalStatus& temporalStatus() const { return temporalStatus_; }
    /** The PCF rotation's frame term (`shadowNoiseFrame`): the temporal pass's frame mod 8 (Unreal's StateFrameIndexMod8), else 0. */
    double shadowNoiseFrame() const { return temporalStatus_.active ? double(temporalStatus_.frame % 8) : 0; }
    /**
     * Unreal's automatic view mip bias under temporal upscaling (`viewMipBias`): material textures sample
     * log2(scene fraction) - 0.3 mips sharper, at least -2, quantized to 1/128, so the jittered history gathers
     * texture detail the input raster alone cannot hold (UE 5.8.3: Engine/Source/Runtime/Renderer/Private/
     * SceneVisibility.cpp:5337-5351, r.ViewTextureMipBias.Offset -0.3, .Min -2, .Quantization 1024 at :179-194).
     * 0 without a temporal pass, as Unreal's non-upscaled views.
     */
    double viewMipBias() const;
    void cutHistory();
    const OutputState& output() const { return output_; }

    /** Reallocates the targets; the next render draws at the new extent. Zero sizes clamp to 1. */
    void setSize(uint32_t width, uint32_t height);
    /** The host's last use of the finished frame, called on the game thread before setSize releases it. */
    std::function<void()> beforeTargetsChange;
    /** Scene fraction; applies only while the temporal resolve reconstructs the display frame. */
    void setRenderScale(float scale);
    bool temporalUpscale() const { return traa_ != nullptr; }
    uint32_t inputWidth() const { return inputWidth_; }
    uint32_t inputHeight() const { return inputHeight_; }
    /**
     * From now on a main-pass or post-target draw whose pipeline is not built yet waits for its async compile instead of
     * compiling in the draw (PipelineCache::getOrDefer). Off by default, as three compiles on first draw; the Wasm host
     * turns it on while presentation is held so hidden batches can compile behind the cover.
     */
    void deferUncompiledDraws(bool on) { deferUncompiled_ = on; }
    bool defersUncompiledDraws() const { return deferUncompiled_; }
    /** Whether the startup cover is gone; a program built behind the cover is precache progress, not late. */
    void setPresentationRevealed(bool on) { revealed_ = on; }
    /** Whether a program built now lands in a drawn frame: the cover is gone and draws defer. */
    bool precachesAfterReveal() const { return deferUncompiled_ && revealed_; }
    bool postInputsReady() const { return !switchingPost_; }
    /** Pipelines still compiling off the queue: a frame planned while one is pending skipped the draws that need it. */
    size_t pipelinesCompiling() { return pipelines_->pending(); }
    /** The multisampling the game asks for. A traa() effect in the post graph replaces it: see sampleCount(). */
    void setSampleCount(uint32_t samples);
    /** The samples the scene draws with: 1 while a traa() effect is in the post graph, otherwise the requested count. */
    uint32_t sampleCount() const { return sampleCount_; }
    uint32_t width() const { return width_; }
    uint32_t height() const { return height_; }

    /** Batch orders preserve the submission order of eligible draws and every transparent separator. */
    enum class BatchFilter { None, Standard, Virtual };
    /** three's RenderList order: opaque draws front to back, then transparent draws back to front. */
    static std::vector<std::pair<double, const DrawItem*>> sortDraws(std::span<const DrawItem> items,
                                                                  const CameraState& camera,
                                                                  BatchFilter filter = BatchFilter::None);

    /**
     * Draws one frame and returns its render ID (every render call gets its own, from 1). Items are
     * drawn in three's order: opaque by renderOrder, then depth front to back, then id; transparent
     * after them by renderOrder, then depth back to front, then id.
     */
    uint64_t render(std::span<const DrawItem> items, const CameraState& camera, const LightState& lights,
                    std::array<double, 4> clear = {0, 0, 0, 0},
                    std::span<const DirtyPrimitive> dirtyPrimitives = {}, bool hasDirtyTracking = false,
                    uint64_t topologyVersion = 0);
    /**
     * render() in two halves for the render thread (PRD-613). `renderDeferred` does everything that reads
     * scene-owned data (syncs, texture and geometry uploads, uniform packing, program lookup) and returns;
     * `encodePending` then records and submits the frame from what that half froze, on any one thread,
     * and reads nothing the game can write. The game thread touches this renderer only before the first
     * call and after the second; a call that breaks the order throws TN_RENDER_THREAD_BATON.
     */
    uint64_t renderDeferred(std::span<const DrawItem> items, const CameraState& camera, const LightState& lights,
                            std::array<double, 4> clear = {0, 0, 0, 0},
                            std::span<const DirtyPrimitive> dirtyPrimitives = {}, bool hasDirtyTracking = false,
                            uint64_t topologyVersion = 0);
    void encodePending();
    /** Cancels a planned frame whose worker job failed before its encode job ran (game thread, workers idle). */
    void cancelPendingFrame();
    /**
     * A game's RenderTarget whose draw was planned and not yet recorded (`jobs`: one encodePending per renderer it planned).
     * A target the post graph samples is recorded where the frame first reads it, after the render-to-texture passes its own
     * scene samples; any other is recorded at the top of the next frame, ahead of the scene pass. `owner` is the target's
     * GPU state, and a job whose owner is gone is dropped. Never recorded twice: a second plan for `key` records the first.
     */
    void deferTarget(const void* key, std::weak_ptr<void> owner, std::vector<std::function<void()>> jobs);
    /** Records the planned draw of `key` now, if it has one. */
    void flushDeferred(const void* key);
    /** How many planned target draws wait for the frame. */
    std::size_t deferredTargets() const { return deferred_.size(); }
    /** True from `renderDeferred` until `encodePending` returns: the game thread plans nothing meanwhile. */
    bool framePending() const { return pendingEncode_ || encoding_; }
    /**
     * On: compileAsync queues the geometry of what it compiles, and `sendQueuedGeometry` sends it in parts. Off (the
     * default, and behind a loading cover): compileAsync sends all of it at once. A browser copies each write to its GPU
     * process and stops the page when that falls behind: one 14 MB mesh stopped a running game for 75 to 110 ms.
     */
    void paceGeometry(bool on) { pacesGeometry_ = on; }
    /** Sends the next part of the queued geometry, at most once per frame however many compilations ask. */
    void sendQueuedGeometry(double nowMs);
    /** Everything compileAsync queued so far is on the GPU once geometrySettled() reaches this number. */
    uint64_t geometryQueued() const;
    uint64_t geometrySettled() const;
    /** A compile in parts: `program` builds no further one after `until`, one at least, and says so in `cut`. */
    struct ProgramLimit {
        std::chrono::steady_clock::time_point until;
        int built = 0;
        bool cut = false;
    };
    ProgramLimit* programLimit = nullptr;
    /** Pipeline preparation only: shares render's planning, submits no frame. */
    std::vector<std::shared_ptr<PipelineCompilation>> compileAsync(std::span<const DrawItem> items,
        const CameraState& camera, const LightState& lights, WGPUTextureFormat outputFormat = WGPUTextureFormat_RGBA8Unorm,
        std::span<const DirtyPrimitive> dirtyPrimitives = {}, bool hasDirtyTracking = false,
        uint64_t topologyVersion = 0, bool sendGeometry = false);
    /**
     * Frame-pumped PMREM (PRD-573): submits at most one retained full-quality packet of the single
     * in-flight environment preparation and reports whether every environment the frame samples is
     * fully baked. False means the render entry must skip this frame: no partial target is published
     * and the covered scene is not drawn. Both the native player and the WASM host call this through
     * RenderDatabase::render, so one mechanism serves both.
     */
    bool prepareEnvironments(std::span<const DrawItem> items);
    /** Advances a running bake, which needs no items. True while it runs: a caller that waits for it walks no scene. */
    bool bakingEnvironment();
    /** True while the last render() skipped its frame for an environment that is not baked yet. */
    bool environmentPending() const { return environmentPending_; }
    /**
     * Draws the last render() output into `target` and submits it, so a windowed player puts the
     * very same frame on the screen the render database just built. `format` is the target view's
     * format. Returns false when the program for it is refused; the frame stays readable either way.
     */
    bool blitTo(WGPUQueue queue, WGPUTextureView target, WGPUTextureFormat format);
    /**
     * blitTo in two halves (PRD-610 AC-9): the game thread prepares the pipelines and bind groups,
     * and `encodeBlit` records the pass on any thread without touching this renderer.
     */
    struct BlitPlan {
        WGPUDevice device = nullptr;
        WGPURenderPipeline pipeline = nullptr, over = nullptr;
        WGPUBindGroup group = nullptr, overGroup = nullptr;
        WGPUBuffer triangle = nullptr;
        uint32_t location = 0;
    };
    std::optional<BlitPlan> prepareBlit(WGPUTextureFormat format);
    /** Records the plan's pass into `target` and releases its bind groups. */
    static WGPUCommandBuffer encodeBlit(BlitPlan& plan, WGPUTextureView target);
    /**
     * PRD-554: a UI overlay's newest frame, premultiplied 8-bit rows from the top (`bgra` for a desktop
     * web view's B,G,R,A; `stride` bytes per row, 0 for tight), which blitTo draws "over" the frame,
     * stretched to the target. `version` names the pixels: the same version uploads nothing, so a
     * steady UI costs one draw and no copy. A null `pixels` removes the overlay. With a GPU thread the upload
     * runs there from `pixels` itself, which must stay valid until that thread's next wait() (a UI overlay
     * frame is valid until the next uiOverlayFrame call, which the player makes only after that wait).
     * `dirty` is what changed since the version `base`: only that is uploaded when `base` is what is shown now.
     */
    void setOverlay(const uint8_t* pixels, uint32_t width, uint32_t height, uint64_t version, uint32_t stride = 0,
                    bool bgra = false, std::vector<GpuResources::TextureRect> dirty = {}, uint64_t base = 0);
    /** As above, for a UI picture that is on the graphics card already. `done` gives the picture back. */
    void setSharedOverlay(const GpuResources::SharedPicture& picture, GpuResources::SharedDone done);
    /** How many overlay frames setOverlay uploaded: a steady UI adds none. */
    uint64_t overlayUploads() const { return overlayUploads_; }
    /** Bytes of map pixels written from the CPU by this renderer and its siblings: level 0 only, the GPU builds the mips. */
    uint64_t textureUploadBytes() const { return textures_->uploadBytes; }
    uint64_t uploadBytesPerFrame() const { return textures_->frameUploadBytes; }
    std::size_t uploadQueueDepth() const { return textures_->pendingUploads.size(); }
    /** Upload through the draw path now, including submission of generated mipmaps. */
    void initTexture(const Texture& texture);
    /** three's copyTextureToTexture arguments: the source region (width 0 is the source's image size) and the destination origin. */
    struct TextureCopy {
        uint32_t srcX = 0, srcY = 0, srcZ = 0, width = 0, height = 0, depth = 1;
        uint32_t dstX = 0, dstY = 0, dstZ = 0, srcLevel = 0, dstLevel = 0;
    };
    /**
     * Copies a region of one uploaded texture into another on the GPU, as three's renderer does (both are uploaded
     * first); the destination's mip chain is rebuilt when it asks for one and level 0 was written.
     */
    void copyTextureToTexture(const Texture& source, const Texture& destination, const TextureCopy& copy);
    /**
     * How the host copies `rows` rows of its decoded image (Texture::external) into level 0 of `texture`, from its row
     * `firstRow` on, flipped when `flipY`: the web host's copyExternalImageToTexture. Returns false when it cannot.
     */
    using ExternalImageCopy = std::function<bool(uint32_t image, WGPUTexture texture, bool flipY, bool premultiplyAlpha,
                                                 uint32_t firstRow, uint32_t rows)>;
    void setExternalImageCopy(ExternalImageCopy copy) { textures_->copyExternal = std::move(copy); }
    /**
     * Called before each texture upload, new geometry buffer and program build, on the thread that does it: the work
     * of a render that can take most of a second when a world first shows. The last finished frame is still whole there.
     */
    void setBetweenUploads(std::function<void()> call) {
        geometry_->cache.betweenUploads = call;
        textures_->betweenUploads = std::move(call);
    }
    /**
     * The next render() draws its output pass straight into `target`, a view of `format`, in place
     * of the intermediate RGBA8 frame and the blitTo that copies it: a presented frame costs one
     * pass, one encoder and one submission fewer. The pixels are the same bytes. That frame is not
     * kept, so readPixels() still answers the one before; a caller that reads frames back uses
     * blitTo. `target` is borrowed for that one render() call and must outlive it.
     */
    void presentNext(WGPUTextureView target, WGPUTextureFormat format) {
        presentTarget_ = target;
        presentFormat_ = format;
    }
    /**
     * presentNext() for a view the next render() asks `acquire` for only when it draws. A frame it skips (an
     * environment still baking) takes no surface texture: a taken canvas texture presents even when nothing was
     * drawn into it, so a skipped frame flashed black.
     */
    void presentWhenDrawn(std::function<WGPUTextureView()> acquire, WGPUTextureFormat format) {
        presentAcquire_ = std::move(acquire);
        presentFormat_ = format;
    }
    /** Disarms presentNext() and presentWhenDrawn(); a no-op once render() has taken the view. */
    void cancelPresent() {
        presentTarget_ = nullptr;
        presentAcquire_ = nullptr;
    }
    /**
     * The renderer for three's overlay render (core's canvas layer: a loading screen, a HUD drawn in the canvas). It
     * draws over the frame already on the presented surface: its output pass loads that frame and composites the
     * overlay's premultiplied colour over it. It is a sibling with no post graph, so the overlay runs no temporal
     * step (no jitter, no history, no motion vectors) and no exposure meter: drawn through the world renderer, it
     * replaced the world frame, moved the temporal history and the metered exposure, and the world came back
     * ghosted and blurred. Output settings and size follow this renderer on each call.
     */
    Renderer& overlayRenderer();
    /**
     * presentNext() for the lifetime of a scope: whatever happens between arming and render() (a
     * throw while the scene is prepared, an early return), the borrowed view is disarmed on exit,
     * so no later frame draws into a view its owner has released.
     */
    class PresentScope {
    public:
        PresentScope(Renderer& renderer, WGPUTextureView target, WGPUTextureFormat format) : renderer_(renderer) {
            renderer_.presentNext(target, format);
        }
        PresentScope(Renderer& renderer, std::function<WGPUTextureView()> acquire, WGPUTextureFormat format) : renderer_(renderer) {
            renderer_.presentWhenDrawn(std::move(acquire), format);
        }
        ~PresentScope() { renderer_.cancelPresent(); }
        PresentScope(const PresentScope&) = delete;
        PresentScope& operator=(const PresentScope&) = delete;
    private:
        Renderer& renderer_;
    };
    /** The last frame's pixels, RGBA8 rows tightly packed, delivered from poll(). */
    GpuStatus readPixels(ReadbackCallback done);
    /**
     * PRD-914 Phase 3: the last frame's GPU instance-cull indirect records, five u32 words per draw (index or vertex
     * count, surviving instance count, first index, base vertex, first instance), delivered from poll(). A test reads
     * the count the compute pass wrote; the copies land after the frame that recorded them.
     */
    GpuStatus readGpuCullArgs(uint32_t drawCount, ReadbackCallback done);
    /** PRD-775: the last frame's batched VSM indirect records, five u32 per draw (index count, surviving records). */
    GpuStatus readVsmArgs(uint32_t drawCount, ReadbackCallback done);
    /** The last frame as presented, the UI overlay drawn over it (PRD-554), read back: what a player sees. */
    GpuStatus readPresented(ReadbackCallback done);
    void poll() { gpu_.poll(); }
    EventQueue& events() { return events_; }

    /** What the last render() submitted, as three's renderer.info.render counts it. */
    struct FrameStats {
        uint64_t renderId = 0, sceneId = 0, cameraId = 0;
        std::vector<uint64_t> zeroRangeDraws;
        uint32_t draws = 0;
        uint32_t postDraws = 0;  // Fullscreen effect triangles included in draws.
        uint64_t triangles = 0;
        uint32_t shadowDraws = 0;
        /** Distinct static virtual shadow levels rendered, including depth clears. */
        uint32_t virtualShadowRenderedLevels = 0;
        /** The triangles those shadow draws submitted; three's Info counts them with the main pass's. */
        uint64_t shadowTriangles = 0;
        /** Of the shadow draws, the spot and point light maps' (PRD-650): maps redrawn, and their draws. */
        uint32_t lampRedraws = 0, lampShadowDraws = 0;
        struct SkinnedPass {
            uint32_t batches = 0, draws = 0, exactDraws = 0, instances = 0;
        };
        SkinnedPass mainSkinned, shadowSkinned;
        /** The scene passes drawn for post targets besides colour and velocity (PRD-740: one, however many it writes),
         *  and the draws they and the velocity pass recorded this frame: zero while their cached bundles hold. */
        uint32_t auxPasses = 0, auxRecorded = 0;
        /** PRD-754: the draws the main pass recorded into its bundle this frame (zero while it holds), why its key
         *  moved (RecordCause), and the wall ms spent recording bundles and encoding the shadow passes directly. */
        uint32_t mainRecorded = 0, shadowRecorded = 0;
        uint32_t mainBundles = 0;  // the bundles made for the main pass
        uint8_t recordCause = 0;
        double recordMs = 0, shadowEncodeMs = 0;
        /** The shadow maps (sun or lamp, not virtual) kept from the last frame because nothing they draw changed: their
         *  draws are neither encoded nor uploaded. And the bytes of per-draw uniforms the frame uploaded. */
        uint32_t keptShadowMaps = 0;
        uint64_t uniformBytes = 0;
        /** The skinned palettes the frame copied into its `boneMatrices` storage, and the GPU-joint rigs it placed:
         *  one per rig however many shadow pages draw it (FM8). */
        uint32_t paletteWrites = 0;
        /** The instanced draws whose instance floats the plan copied into `instances`: a draw whose stores did not move
         *  since the GPU got its bytes is left alone (TR1b), so a static forest costs nothing here. */
        uint32_t instanceCopies = 0;
        /** The grouped shadow rows the plan built (FM8): one per group per page, and mover pages share theirs. */
        uint32_t shadowGroupRows = 0;
        /** PRD-888: the masked depth-only draws the main pass ran before shading those draws depth-Equal. */
        uint32_t prepassDraws = 0;
        /** PRD-914 Phase 1: the draws emitted into `velocityPlan` after skipping unchanged static meshes. */
        uint32_t velocityDraws = 0;
        /** PRD-914 Phase 3: the draws whose instance count this frame's GPU frustum cull wrote. */
        uint32_t gpuCulledDraws = 0;
    };
    /**
     * PRD-914 Phase 3: one GPU-culled draw as the compute pass reads it. `model` places the geometry, `localSphere`
     * bounds it in local space (xyz centre, w radius), `margin` reserves x for the material's
     * maxPositionOffset, `meta` holds the packed instance base in vec4s, the instance count, the persistent id
     * output base and the persistent indirect record's slot, and `dispatch` holds the draw's dense candidate base
     * the binary search maps a thread to.
     */
    struct GpuCullDrawDesc {
        std::array<float, 16> model{};
        std::array<float, 4> localSphere{};  // xyz local center, w bounding sphere radius (fallback)
        std::array<float, 4> margin{};       // xyz local half-extents (x < 0 => sphere fallback), w dispMargin
        std::array<uint32_t, 4> meta{};      // x instanceBaseVec4, y instanceCount, z idOutBase, w argsSlot
        std::array<uint32_t, 4> dispatch{};  // x dispatchBase, y frustumIndex, zw unused
    };
    /** Why a recorded pass's key moved: the same draws in another order, the same order at other uniform offsets,
     *  another draw count, anything else (a first record included). */
    enum RecordCause : uint8_t { RecordNone, RecordOrder, RecordOffset, RecordCount, RecordOther };
    /** Each key's rows start at the matching offsets: one row per draw, its length set by the program's attributes. */
    static RecordCause recordCause(const std::vector<uint64_t>& was, const std::vector<uint32_t>& wasRows,
                                   const std::vector<uint64_t>& now, const std::vector<uint32_t>& nowRows,
                                   bool hashes = true);  // RenderFeatures::recordCauseHashes
    /** With a render thread the frame's stats arrive from `encodePending` and `collectFrame` publishes them, one frame late. */
    const FrameStats& lastFrame() const { return publishes_ ? published_ : lastFrame_; }
    uint64_t stagedDrawFrame(double scene, double camera, double object) const;
    /** One draw of the last planned frame's shadow passes, as the plan selected it: a test comparing two plans
     *  (the page-wide caster selection runs serially or on the job pool) reads these rather than a count. */
    struct ShadowPlanRow {
        std::size_t pass = 0;          // its pass in frame order, and the state that pass drew with
        std::size_t virtualLight = 0;
        int virtualLevel = -1;
        bool lamp = false, mover = false;
        int x = 0, y = 0, size = 0;
        std::array<double, 16> view{}, projection{};
        uint64_t key = 0;  // the caster's stable identity, the same object in another renderer only by ordinal
        const void* indices = nullptr;
        uint32_t instanceCount = 0;
        double instanceBase = 0;
        std::array<double, 16> matrixWorld{};
        /** The casters this row draws, in instance order. A row that draws one caster names it; a row that draws a
         *  page's group of casters names every member, so a test can prove the grouped plan draws exactly the
         *  casters, with the matrices, the per-caster plan drew. */
        struct Member {
            uint64_t key = 0;
            std::array<double, 16> matrixWorld{};
        };
        std::vector<Member> members;
        uint32_t vertexOffset = 0, fragmentOffset = 0, vertexBytes = 0, fragmentBytes = 0;
    };
    /** The shadow draws the last planned frame kept, in pass order, and one row per draw in draw order. */
    std::vector<ShadowPlanRow> shadowPlan() const;
    /** PRD-775 Phase 1: the batched static VSM passes the last encoded frame recorded (one per light), and the
     *  physical pages those passes cleared and drew from GPU records. Zero on the legacy per-page path. */
    uint32_t lastStaticVsmPasses() const { return lastStaticVsmPasses_; }
    uint32_t lastStaticVsmPages() const { return lastStaticVsmPages_; }
    /** PRD-775 Phase 2: caster states the last frame's VSM stage looked at, summed over the virtual shadows. A frame
     *  where no caster changed visits none. */
    uint64_t lastVsmCasterVisits() const;
    /** The indirect records the batched VSM draws read, for a test that checks the GPU wrote them. */
    WGPUBuffer vsmArgsBufferForTest() const { return gpuVsm_ ? gpuVsm_->argsBuffer() : nullptr; }
    /** The last planned frame's VSM table floats for `light`, empty if none. */
    std::span<const float> vsmTableForTest(std::size_t light = 0) const {
        const auto it = storages_.find("vsmTable" + std::to_string(light));
        return it != storages_.end() ? std::span<const float>(it->second.data) : std::span<const float>{};
    }
    /** The bytes `shadowPlan()`'s offsets point into: one buffer per planned frame, written once. */
    std::span<const uint8_t> frameUniformBytes() const { return frameUniforms_; }
    /** Game thread, with the render thread idle: publishes the stats of the frame `encodePending` last finished. */
    void collectFrame() {
        std::lock_guard lock(frameMailMutex_);
        published_ = frameMail_;
        publishes_ = true;
    }
    /**
     * GPU time of the most recent frame whose timestamps came back, summed over every render
     * and compute pass, including offscreen targets, in milliseconds; negative until one has, and always on a device without timestamp-query.
     */
    /** Running CPU ms (thread CPU where the platform has it, else wall) of renderPrepared's costly stages, every
     *  render summed, so a caller turns them into per-frame time by difference: the virtual shadow pages and caster
     *  bounds, the draw plan, the shadow passes' draw lists, the whole prepare half, and the encode half. CpuPost is
     *  the post effects' and output pass's share of the encode half (PRD-771), so the encode half without post is
     *  CpuEncode - CpuPost. */
    enum CpuStage : std::size_t { CpuVirtualPages, CpuPlan, CpuShadowBuild, CpuPrepare, CpuEncode, CpuPost, kCpuStageCount };
    /** PRD-771: the stage meters read a clock around each stage, so a caller that must not pay even that (the paired
     *  A/B of the meters' own cost) turns them off for every renderer. On by default; the totals stand while off. */
    static void setCpuMeters(bool enabled);
    static bool cpuMeters();
    /** The vertex buffers, index buffers and view groups that draws had to set so far; one already set is not counted. */
    uint64_t stateCommands() const { return stateCommands_; }
    /** Text keys built to find a program's base-pass fragment: one when the frame's targets change, none per draw. */
    uint64_t baseAuxKeys() const { return baseAuxKeys_; }
    /** Whether this renderer's stages are metered: the switch above, and not a sibling (a render target's or a reflection's
     *  totals are never published, so its clock reads would be a cost with no reader). */
    bool metered() const { return cpuMetered_ && cpuMeters(); }
    double cpuStageMs(CpuStage stage) const { return cpuStageMs_[stage].load(std::memory_order_relaxed); }
    double lastGpuMs() const { return timing_->lastMs; }
    /**
     * Whether frames are timed on the GPU: off by default, since a timed frame resolves its query
     * set and reads it back, a cost every frame pays and only a caller of lastGpuMs wants.
     */
    void setGpuTimer(bool on) { passTimer_->enable(on); }
    /**
     * PRD-754, on in RenderFeatures::native(): the shadow passes replay recorded bundles and each opaque draw keeps a uniform slot, so a
     * cull or a moved caster records no shadow pass. Off encodes them as before; a paired A/B runs from one build.
     */
    void setStablePasses(bool on) {
        RenderFeatures next = features_;
        next.stablePasses = on;
        setFeatures(next);
    }
    /**
     * PRD-754, off by default (owner, 2026-10-28): with stable passes on, the main, aux and velocity passes also replay
     * retained rows in state order, so a camera turn records nothing. State order swaps the winner of exactly coplanar
     * draws (the shooter's door trim), and three's depth order cost more than it saved, so it waits for a fix there.
     */
    void setStableRows(bool on) {
        RenderFeatures next = features_;
        next.stableRows = on;
        setFeatures(next);
    }
    /** A paired A/B from one build: other features drop the cached bundles. A pinned build refuses a change. */
    void setFeatures(RenderFeatures features) {
        features = checkedRenderFeatures(features);
        if (features.stablePasses != features_.stablePasses || features.stableRows != features_.stableRows) dropBundles();
        features_ = features;
    }
    /**
     * The caller's frame id for the next timed render, reported with its sample once the readback
     * lands. The caller owns the id: the engine's own render ids are not one per present.
     */
    void setGpuTimerSourceFrame(uint64_t frame) { sourceFrame_ = frame; }
    void setDebugTimestampRequested(bool requested) { debugTimestampRequested_ = requested; }
    /**
     * The last timed frame's GPU time by segment, in ms: shadow passes (0 when the frame drew none),
     * scene pass, other passes (offscreen, compute, post, TRAA), output pass.
     */
    std::array<double, kGpuSegments> lastGpuSegments() const { return timing_->segments; }
    /** How many GPU times have come back, so a caller samples each one once. */
    uint64_t gpuSamples() const { return timing_->samples; }
    /** Timestamp pairs in the most recently resolved complete frame. */
    uint32_t gpuTimestampPasses() const { return timing_->passes; }
    /** The caller's frame id of the most recent resolved GPU time: the frame it was submitted with, not the one that read it back. */
    uint64_t gpuSourceFrame() const { return timing_->source; }
    /** Attributes shadow and scene passes of this sibling under world GPU segments (used by ScriptW ContactPass). */
    void setWorldTimerSegments(bool on) { worldTimerSegments_ = on; }
    /** Whether the device negotiated timestamp-query, independent of this frame's sampling flag. */
    bool gpuTimerAvailable() const { return passTimer_->supported(); }
    /** Whether frames are actually timed: the device negotiated timestamp-query and the timer is on. */
    bool gpuTimerEnabled() const { return passTimer_->available() && passTimer_->enabled; }
    /** Whether the last timed frame's GPU time began at its first shadow pass (else at the scene pass). */
    bool gpuTimerBeganAtShadow() const { return timerBeganAtShadow_; }

    /** Every built program's vertex WGSL by program key: what a test reads to see how the frame's programs were compiled. */
    std::vector<std::pair<std::string, std::string>> programVertexSources() const {
        std::vector<std::pair<std::string, std::string>> out;
        for (const auto& [key, program] : programs_)
            if (program) out.emplace_back(key, program->vertex.wgsl.code);
        return out;
    }
    GpuResources& gpu() { return gpu_; }
    /** The device's limits, read once: each read is a JS call that fills ~30 fields on the web (one per draw before). */
    const WGPULimits& deviceLimits() {
        if (!deviceLimitsRead_) {
            wgpuDeviceGetLimits(device_, &deviceLimits_);
            deviceLimitsRead_ = true;
            ++deviceLimitReads_;
        }
        return deviceLimits_;
    }
    /** The most colours one 4x pass may resolve here: 4 where Dawn starts passes without dynamic rendering. */
    std::size_t maxResolvedColours();
    /** Device limit reads so far; a test bounds it. */
    uint32_t deviceLimitReads() const { return deviceLimitReads_; }
    /** Whether the device has a feature enabled (a feature the device was not asked for answers false). */
    bool deviceHasFeature(WGPUFeatureName feature) const { return wgpuDeviceHasFeature(device_, feature) != 0; }
    const GeometryCache& geometry() const { return geometry_->cache; }
    const PipelineCache& pipelines() const { return *pipelines_; }
    const PipelineLayoutCache& layouts() const { return *layouts_; }
    /** Material programs built or refused so far; a steady frame adds none. */
    size_t programCount() const { return programs_.size(); }
    /** Programs first built after the startup reveal while draws defer their pipelines; a covered build is not late. */
    std::uint64_t lateProgramBuilds() const { return lateProgramBuilds_; }
    /** Program key strings built and Program* lookups done so far; a steady frame adds none. */
    uint64_t programKeyBuilds() const { return programKeyBuilds_; }
    uint64_t programLookups() const { return programLookups_; }
    /** GPU samplers created so far and the distinct sampler descriptors they are deduplicated to. */
    uint64_t samplersCreated() const { return samplersCreated_; }
    size_t samplerCount() const { return textures_->samplers.size(); }

private:
    // The uniforms a material program may read, resolved to block offsets once per program.
    enum Slot : uint8_t {
        kModelMatrix, kViewMatrix, kProjectionMatrix, kNormalMatrix, kDiffuse, kAlphaTest, kOpaque, kRoughness,
        kMetalness, kEmissive, kSpecular, kShininess, kIor, kSpecularIntensity, kSpecularColor,
        kUvTransform, kHemisphereSky, kHemisphereGround, kHemisphereDirection, kAmbient, kBoneBase, kBindMatrix,
        kBindMatrixInverse, kMorphBase, kMorphInfluenceBase, kMorphVertexCount, kMorphBaseInfluence,
        kEnvMapIntensity, kCameraWorldMatrix, kEnvMapMaxMip, kBoneStride, kFogColor, kFogNear, kFogFar, kFogDensity, kBackgroundRotation, kEnvRotation, kInstanceBase, kNormalScale, kNormalUvTransform, kCameraPosition, kCameraProjectionMatrix,
        kRoughnessMapUvTransform, kMetalnessMapUvTransform, kAoMapUvTransform, kEmissiveMapUvTransform,
        kBumpMapUvTransform, kSpecularColorMapUvTransform,
        kSpecularIntensityMapUvTransform, kClearcoatMapUvTransform, kClearcoatRoughnessMapUvTransform,
        kClearcoatNormalMapUvTransform, kAnisotropyMapUvTransform, kAoMapIntensity, kClearcoat, kClearcoatRoughness, kClearcoatNormalScale, kBumpScale,
        kPmremMaxMip, kPmremRotation, kScreenSize, kCameraNear, kCameraFar,
        kModelNormalMatrix, kSubsurfaceColor, kShadowNoiseFrame, kViewMipBias, kAnisotropyVector, kGpuCullIdBase, kVsmRecordBase, kReflectivity, kSlotCount
    };
    // Per direct light i, `light{i}<Field>` (shader::LightLayout).
    enum LightField : uint8_t { kLightColor, kLightDirection, kLightPosition, kLightDistance, kLightDecay, kLightAxis,
                                kLightConeCos, kLightPenumbraCos, kLightShadowMatrix, kLightShadowBias,
                                kLightShadowNormalBias, kLightShadowRadius, kLightShadowMapSize,
                                kLightShadowIntensity, kLightShadowNear, kLightShadowFar, kLightShadowSourceRadius,
                                kLightShadowPenumbraScale, kLightSourceRadius, kLightFieldCount };
    uint64_t renderPrepared(std::span<const DrawItem> items, const CameraState& camera, const LightState& lights,
        std::array<double, 4> clear, std::vector<std::shared_ptr<PipelineCompilation>>* compilation,
        WGPUTextureFormat outputFormat, bool defer = false, std::span<const DirtyPrimitive> dirtyPrimitives = {},
        bool hasDirtyTracking = false, uint64_t topologyVersion = 0);
    // renderPrepared's plan, frozen for encodePending: the draws with their programs, pipelines and uniform slices.
    struct Planned;
    struct ShadowPass;
    struct FrameJob;
    struct PassRows;  // PRD-754: one pass's retained rows for a frame (renderer.cpp)
    void encodeFrame(FrameJob& job);
    std::unique_ptr<FrameJob> job_;
    /** PRD-754: the main pass's draws, kept past the frames they are out of view (see renderer.cpp). */
    struct MainRow;
    struct MainRows;
    std::unique_ptr<MainRows> mainRows_, auxRows_, velocityRows_;
    bool pendingEncode_ = false;
    /** PRD-888 lever 0: whether the bundles held are a split arm's, so a switch of arm re-records them. */
    bool splitRecorded_ = false;
    /** PRD-914: the unified base pass's aux layout the retained main bundles were recorded for. */
    uint64_t mainAuxKey_ = 0;
    std::atomic<bool> encoding_{false};
    mutable std::mutex frameMailMutex_;
    FrameStats frameMail_, published_;
    bool publishes_ = false;
    /** What a program's stage modules alone decide about a draw of it (renderer.cpp, `probesOf`). */
    struct DrawProbes {
        bool fragmentPerDraw = false;  // its fragment group binds the draw's own textures
        bool vertexPerDraw = false;    // its vertex group does
        bool viewport = false;         // it samples the frame's colour or depth as drawn before it
        bool postTexture = false;      // it samples a post render-to-texture pass's output
    };
    struct Program {
        shader::StageModule vertex;
        shader::StageModule fragment;
        // Explicit layouts: each stage's uniform block is a dynamic-offset slice of the frame's one
        // uniform buffer, so a draw costs a bind-group offset, not a buffer and a bind group of its own.
        WGPUBindGroupLayout layouts[2] = {};
        WGPUPipelineLayout pipelineLayout = nullptr;
        WGPUBindGroup groups[2] = {};  // over the current frame buffer; rebuilt when it grows
        const shader::UniformField* vertexSlots[kSlotCount] = {};
        const shader::UniformField* fragmentSlots[kSlotCount] = {};
        std::vector<std::array<const shader::UniformField*, kLightFieldCount>> lightSlots;
        std::vector<const shader::UniformField*> vertexNodeUniforms;
        std::vector<const shader::UniformField*> fragmentNodeUniforms;
        bool hasDiscard = false;
        bool hasNormalView = false, hasPositionView = false;
        // FM2: this layout's share of the frame's light, camera and scene constants — one block, in a slot's
        // own layout, filled once per frame and copied into every draw's slot. `frameSlabSerial` is the plan
        // that filled it.
        std::vector<uint8_t> frameSlab;
        uint64_t frameSlabSerial = 0;
        // What the program was built from, so auxFragment() can build the same fragment again with more outputs.
        MaterialKind kind = MaterialKind::Standard;
        shader::VertexVariant variant;
        /** A program outlives its materials, so every 256 plans it lets go of its variant's node graphs, which own the
         *  textures they sample. The next draw brings its own equal ones, from a material that is alive. */
        bool graphsDropped = false;
        std::string lightKinds;
        /** Built for a material lightsNode (the key's `#id,id,` tail): the ids of the lights it sums, so the frame slab
         *  writes only their ambient and hemisphere terms. */
        bool selective = false;
        std::vector<uint64_t> lightSelection;
        bool sharedView = false;
        bool usesViewGroup = false;
        uint32_t viewLightCount = 0;
        std::array<std::unique_ptr<shader::StageModule>, 32> aux;  // by AuxTarget mask, built on first request
        uint32_t auxBuilt = 0;  // bit `mask`: aux[mask] was asked for (it stays null when refused)
        /** The aux fragment that also writes custom MRT slots, keyed by the frame's slot list (mask included). */
        std::map<std::string, std::unique_ptr<shader::StageModule>> auxMrt;
        /** PRD-914: the base-pass fragment that keeps `color` and adds the post targets, keyed like auxMrt. */
        std::map<std::string, std::unique_ptr<shader::StageModule>> baseAux;
        /** The last fragment baseAux gave, and what it was asked for: every draw of a frame asks for the same. */
        struct {
            const std::unique_ptr<shader::StageModule>* module = nullptr;
            std::vector<std::string> slots;
            uint8_t mask = 0;
            bool zeroNamed = false;
        } lastBaseAux;
        /** What its stage modules alone decide about a draw of it (FM3): resolved once, never re-scanned. */
        DrawProbes probes;
        /** PRD-888: the program's masked depth-only fragment (prepassFragment), built on first request. */
        std::unique_ptr<shader::StageModule> prepass;
        bool prepassBuilt = false;
    };
    /** A program's per-draw probes, resolved once in buildLayouts; read by every draw of every pass. */
    DrawProbes probesOf(const Program& program);
    /** The post targets the scene can write besides its colour, in attachment order (PRD-740). */
    enum AuxTarget : uint8_t { kAuxNormal = 1, kAuxMaterial = 2, kAuxAlbedo = 4, kAuxEmissive = 8, kAuxIndirect = 16 };
    /**
     * The aux pass's fragment for the targets in `mask`: the program's own lit fragment built again, writing each
     * target at its own location in AuxTarget order, so one draw fills every target the post graph reads. Same builder
     * call, so its layout equals the program's and the draw's bind groups serve it; null for an unlit kind, or when
     * the builder refuses the variant or the layout differs.
     */
    const shader::StageModule* auxFragment(Program& program, uint8_t mask, const std::vector<std::string>& slots,
                                           bool zeroNamed = false);
    /**
     * PRD-914: the program's fragment with `color` kept at location 0 and the targets in `mask` and `slots` added
     * after it, so the one base pass writes the scene colour and every post target (sampleCount 1). Never prunes, so
     * the colour output's statements stay; null when the builder refuses or the layout differs.
     */
    const shader::StageModule* basePassAuxFragment(Program& program, uint8_t mask, const std::vector<std::string>& slots,
                                                   bool zeroNamed = false);
    /**
     * PRD-888: a masked program's prepass fragment: its own fragment built again with a zero colour, pruned to the mask
     * and cutoff its discards read. Same builder call, so the layout equals the program's and the draw's bind groups
     * serve it; null when the builder refuses, the layout differs or the fragment has side effects.
     */
    const shader::StageModule* prepassFragment(Program& program);
    shader::StandardPrograms programSource(const Program& program);
    void buildLayouts(Program& program);
    /** The program for a material kind, vertex variant and light layout, built on first use; null
     *  when its WGSL is invalid, which is reported once in diagnostics() and its draws are skipped,
     *  as three logs a shader error and draws the rest of the scene. */
    Program* program(MaterialKind kind, const shader::VertexVariant& variant, const std::string& lights);
    /** The shadow pass's depth-only program for a vertex variant (0 plain, 1 instanced). */
    Program& depthProgram(const shader::VertexVariant& variant, bool masked);
    Program& add(const std::string& key, shader::StageModule vertex, shader::StageModule fragment);
    /**
     * The stages of a built program whose nodes differ from `nodes` only in tsl_call's serial names, each uniform field
     * renamed to this material's own name (a draw binds by name), or nullopt. One TSL function called per material (a
     * streamed batch's LOD surface) otherwise generated the same WGSL again for each: ~17 ms per program on the web, met
     * mid-walk. `canonical` and `serials` come back for rememberEqual() once the program is built (empty: nothing to share).
     */
    std::optional<std::pair<shader::StageModule, shader::StageModule>> equalStages(
        const std::string& key, const shader::MaterialNodes& nodes, std::string& canonical, std::vector<std::string>& serials) const;
    void rememberEqual(const Program& built, std::string canonical, std::vector<std::string> serials);
public:
    /** Programs built from an equal structure's stages (equalStages) instead of generated; a test reads it. */
    uint64_t equalProgramReuses() const { return equalProgramReuses_; }
private:
    struct MaterialTexture;
    /** blitTo's pass-through copy into `format`, blended by PipelineTarget's `blend`. */
    WGPURenderPipeline copyPipeline(WGPUTextureFormat format, uint8_t blend,
        std::vector<std::shared_ptr<PipelineCompilation>>* compilation = nullptr,
        WGPUTextureFormat depthFormat = WGPUTextureFormat_Undefined, uint32_t sampleCount = 1);
    /** Records a texture's mip chain into the pending mip encoder; `submit` flushes it first. */
    void generateMipmaps(WGPUTexture texture, WGPUTextureFormat format, uint32_t levels, uint32_t layers = 1);
    /** Submits the mip passes of every texture uploaded since the last submit, as one command buffer. */
    void flushMipmaps();
    /** Every frame, readback and pass submit goes through here so a sampled texture's mips exist first. */
    uint64_t submit(WGPUCommandBuffer commands);
    WGPUBindGroup bindGroup(WGPUBindGroupLayout layout, const shader::StageModule& stage, Handle uniforms,
                            WGPUTextureView view, WGPUSampler sampler,
                            WGPUTextureView mapView = nullptr, WGPUSampler mapSampler = nullptr,
                            WGPUTextureView envView = nullptr, WGPUSampler envSampler = nullptr,
                            WGPUTextureView normalView = nullptr, WGPUSampler normalSampler = nullptr,
                            const std::array<const MaterialTexture*, shader::kPbrMapCount>* pbrMaps = nullptr,
                            WGPUTextureView pmremView = nullptr, WGPUSampler pmremSampler = nullptr,
                            const GraphReflectors* reflectors = nullptr,
                            const GraphTextures* graphTextures = nullptr, RecentBindGroups* cache = nullptr);
    /** The GPU texture and sampler for a material map: rebuilt when its shape or sampler moves, written in place
     *  when only its pixels do. */
    struct MaterialTexture {
        // What a record's GPU texture is made of; one per create branch in materialTextureKey.
        enum Kind : uint8_t { kNone, kDepth, kStorage, kVolume, kImage, kExternal };
        /** What a `needsUpdate` must leave equal to write into the texture that is already here: the GPU
         *  texture's shape, usage and origin, and the sampler parameters, which pick the sampler. Equal keys
         *  mean the view and its sampler stay valid, so no bind group and no recorded bundle has to change. */
        struct Key {
            uint32_t width = 0, height = 0, depth = 1;
            uint32_t levels = 1, mipBase = 0;
            uint32_t texelBytes = 4;  // of `format`: what the create path allocates
            WGPUTextureFormat format = WGPUTextureFormat_Undefined;
            WGPUTextureUsage usage = WGPUTextureUsage_None;
            uint8_t kind = kNone;
            // A DataArrayTexture: `depth` layers of one 2D texture, sampled as a 2DArray view. Part of the key
            // because the same width/height/depth with and without it needs a different view dimension.
            bool array = false;
            bool cube = false;  // a CubeTexture: six `array` layers with a cube view
            // A 3D texture: a Data3DTexture (kVolume) or a Storage3DTexture (kStorage), with a 3D view.
            bool volume = false;
            uint16_t wrapS = 0, wrapT = 0, wrapR = 0, magFilter = 0, minFilter = 0;
            double anisotropy = 0;
            [[nodiscard]] bool operator==(const Key& other) const {
                return kind == other.kind && width == other.width && height == other.height && depth == other.depth &&
                       levels == other.levels && mipBase == other.mipBase && format == other.format && usage == other.usage && array == other.array &&
                       cube == other.cube && volume == other.volume &&
                       wrapS == other.wrapS && wrapT == other.wrapT && wrapR == other.wrapR &&
                       magFilter == other.magFilter && minFilter == other.minFilter && anisotropy == other.anisotropy;
            }
            /** Only the two paths that reach `wgpuQueueWriteTexture` can take the new pixels where they are. */
            [[nodiscard]] bool updatesInPlace() const { return kind == kImage || kind == kVolume; }
            [[nodiscard]] uint64_t bytes() const { return uint64_t(width) * height * depth * texelBytes; }
        };
        WGPUTexture texture = nullptr;
        WGPUTextureView view = nullptr;
        WGPUSampler sampler = nullptr;
        uint32_t version = 0;
        // A compressed texture: the levels `writeMipLevel` had written at its last upload, and the finest
        // resident level, which is the base of `view`.
        uint32_t uploadedLevels = 0, viewBase = 0;
        uint32_t mipRewriteVersion = 0;
        std::optional<uint32_t> replacementUploadBase;
        uint32_t uploadRow = 0, uploadVersion = 0;
        bool uploadPending = false;
        // The whole map of a reduced one on its way back: its rows go in parts, and the picture reads `texture` until then.
        WGPUTexture growing = nullptr;
        uint32_t growRow = 0, growVersion = 0;
        uint32_t base = 0;
        bool gpuWritten = false;
        residency::Delay delay;
        uint64_t savedBytes = 0;
        Key key;
        void release();
    };
    friend struct ResidencyTest;
    friend class RenderDatabase;
    friend class GraphCompute;
    /** `clear`: a pending map of an alpha-tested or blended material samples transparent, so it draws nothing.
     *  `partial`: a draw that filters the map takes the levels it has; any other reader gets the whole map back. */
    const MaterialTexture* materialTexture(const Texture& texture, bool allowDeferred = false, bool normal = false,
                                           bool clear = false, bool partial = false);
    const MaterialTexture* pendingTexturePlaceholder(bool normal, bool clear);
    /** The key `texture` would be created with, from the descriptor its kind needs. */
    static MaterialTexture::Key materialTextureKey(const Texture& texture);
    /** Writes the resident levels of a compressed texture whose bit is set in `levels`, one write per level. */
    void uploadCompressedLevels(WGPUTexture destination, const Texture& texture, uint32_t levels, uint32_t mipBase);
    bool uploadCompressedRows(WGPUTexture destination, const TextureMipmap& mip, uint32_t blockBytes, uint32_t level,
                              uint32_t firstRow, uint32_t rows, bool deferred = false);
    bool writeTextureRows(const WGPUImageCopyTexture_Compat& image, const WGPUTextureDataLayout_Compat& layout,
                          const WGPUExtent3D& extent, const uint8_t* pixels, bool deferred);
    void remapTextureUploadBuffers();
    /** Creates a material texture, counting the bytes it allocates as GpuResources counts its own. */
    WGPUTexture createMaterialTexture(const MaterialTexture::Key& key);
    /** Writes `texture`'s pixels into `destination` and regenerates the mip chain it was created with. */
    void uploadMaterialTexture(WGPUTexture destination, const Texture& texture, const MaterialTexture::Key& key);
    // Render-target textures by texture id: views borrowed from each target's renderer, never released here.
    std::unordered_map<uint64_t, MaterialTexture> renderTargetTextures_;
    struct BackgroundCube {
        WGPUTexture texture = nullptr;
        WGPUTextureView view = nullptr;
        WGPUSampler sampler = nullptr;
        uint32_t version = 0;
    };
    BackgroundCube& backgroundCube(const Texture& texture);
    std::map<uint64_t, BackgroundCube> backgroundCubes_;  // by Texture::ident
    void releaseMaterialTextures();
    /** Releases what the caches built for textures that no longer exist. */
    void sweepTextures();
    GpuResources::BufferRead storageRead(const BufferAttribute& attribute, ReadbackCallback done);
    void dropMapGroups();
    /**
     * The PMREM cube of an equirectangular environment, built on first use and rebuilt when the
     * source texture's version moves (three@0.187.0 PMREMGenerator.fromEquirectangular). Mip `lod`
     * holds the radiance for roughness `lodToRoughness(lod, maxLod)`, sharpest first; the source
     * cube three filters from is a separate HalfFloat target with its own full mip chain.
     * The full-quality bake is frame-pumped: `ready` turns on only after every retained packet has
     * been submitted and its completion observed, so no caller can read a partial target.
     */
    struct EnvironmentGpu {
        const Texture* source = nullptr;
        uint32_t version = 0;
        bool ready = false;                    // all packets submitted and the last completion observed
        WGPUTexture texture = nullptr;         // the PMREM cube, sampled by the material
        WGPUTextureView view = nullptr;        // its cube view, every mip level
        WGPUTexture sourceCube = nullptr;      // PMREMGenerator's source target, with a full mip chain
        WGPUTextureView sourceView = nullptr;  // its cube view, every mip level
        WGPUSampler sampler = nullptr;         // cube, trilinear: the PMREM and the source it filters
        WGPUSampler blitSampler = nullptr;     // 2D, linear: the source mip chain's downsample
        std::vector<WGPUTextureView> targetViews;  // PMREM [lod * 6 + face], one mip of one layer
        std::vector<WGPUTextureView> sourceViews;  // source [mip * 6 + face]
        uint32_t cubeSize = 0, maxLod = 0;     // face size of mip 0, and of the roughest mip
    };
    /** One retained PMREM packet: one face of one mip of the bake, drawn whole in one pass. */
    struct PmremPacket {
        WGPUTextureView target = nullptr;
        WGPUTextureView source = nullptr;
        WGPUSampler sampler = nullptr;
        WGPURenderPipeline pipeline = nullptr;
        uint32_t width = 0, height = 0;  // the face size at this packet's mip
        uint32_t samples = 1;            // fragment samples per pixel: the packet's cost factor
        uint32_t uniform = 0;            // its slice of envUniforms_
    };
    /** One face in fragment samples: the per-call submission cost. */
    static uint64_t pmremPacketCost(const PmremPacket& packet);
    // The single in-flight preparation: envUniforms_ is one shared buffer, so only one bakes at a time.
    struct EnvironmentPreparation {
        uint64_t ident = 0;
        uint32_t version = 0;
        const Texture* source = nullptr;
        std::vector<PmremPacket> packets;
        std::size_t next = 0;
        uint64_t awaitSerial = 0;        // the last submitted packet's serial, awaited before the next
        uint32_t waits = 0;              // calls that found the last group still on the GPU
        WGPUBindGroup group = nullptr;   // the current packet's bind group, rebuilt per packet
        uint32_t groupUniform = UINT32_MAX;
        uint64_t stride = 0;
        uint64_t heaviest = 0;           // the costliest packet's cost: the smallest per-call cap
        uint64_t budget = 0;             // the per-call submission cap, heaviest..4x heaviest
    };
    std::optional<EnvironmentPreparation> envPrep_;
    bool environmentPending_ = false;
    bool advanceEnvironments(std::span<const DrawItem> items);
    void beginEnvironment(const Texture& equirect);
    bool pumpEnvironment();
    void abandonEnvironment();
    EnvironmentGpu& environment(const Texture& equirect);
    void buildEnvironmentPipelines();
    void releaseEnvironments();
    void rebuildGroups();
    /** Creates light `light`'s virtual-shadow depth map and view once; true when it did. */
    bool ensureVirtualShadowMap(std::size_t light);
    void releaseTargets();
    void chooseSceneFormat();
    void resolveDepth(WGPUCommandEncoder encoder);  // 4x: depth_ takes sample 0 of msaaDepth_
    GpuStatus readRgba16(WGPUTexture texture, ReadbackCallback done, uint32_t texelBytes = 8, uint32_t layer = 0,
                         uint32_t level = 0);
    void releaseOutputGroup();
    // The output pass's groups for its last two binding sets: a post graph texture that ping-pongs between two
    // render targets (an exposure history) finds its group again. outputGroup_ is borrowed from here.
    RecentBindGroups outputGroups_;
    void outputPass(WGPUCommandEncoder encoder, WGPUTextureView present, WGPUTextureFormat presentFormat);

    WGPUInstance instance_;
    std::unique_ptr<Renderer> probeCapture_;
    std::unordered_map<const void*, std::pair<std::weak_ptr<const void>, std::unique_ptr<Renderer>>> mirrors_;  // reflectionRenderer()
    std::shared_ptr<PerspectiveCamera> probeCamera_;
    WGPUDevice device_;
    WGPUQueue queue_;
    // Mip passes recorded since the last submit: one encoder for every texture uploaded in between,
    // with the views and bind groups its passes hold until the buffer is finished.
    WGPUCommandEncoder mipEncoder_ = nullptr;
    std::vector<WGPUTextureView> mipViews_;
    std::vector<WGPUBindGroup> mipGroups_;
    EventQueue& events_;
    GpuResources gpu_;
    // Attribute copies, shared with every sibling() as three's one renderer keeps one copy for every
    // pass that draws it; their handles live in this table, never in gpu_ (PRD-553).
    static constexpr uint16_t kGeometryHandles = 2;
    struct GeometryCopies {
        GeometryCopies(WGPUInstance instance, WGPUDevice device, WGPUQueue queue, EventQueue& events)
            : gpu(instance, device, queue, events, kGeometryHandles), cache(gpu) {}
        GpuResources gpu;
        GeometryCache cache;
    };
    std::shared_ptr<GeometryCopies> geometry_;
    // Shared with every sibling(): a render target's renderer draws the same programs, and a pipeline
    // compiled for one layout serves them all only if the layout handles are the same too.
    std::shared_ptr<PipelineCache> pipelines_;
    bool deferUncompiled_ = false;  // see deferUncompiledDraws(); a sibling() keeps three's draw-time compile
    // see setPresentationRevealed(). Both players announce it when they create the renderer; one nobody announced to
    // (a test, a capture) budgets no uploads, so its first frame never depends on CPU load.
    bool revealed_ = false;
    bool switchingPost_ = false;
    bool pacesGeometry_ = false;
    double geometrySentAt_ = -1e9;
    bool sendsGeometry_ = false;  // inside compileAsync: the vertices travel while the pipelines compile
    bool precaching_ = false;  // inside compileAsync: a program built there is precache work, never a late draw
    std::uint64_t lateProgramBuilds_ = 0;
    std::shared_ptr<PipelineLayoutCache> layouts_;
    // By MaterialKind, vertex variant (0 plain, 1 instanced, 2 instanced with instanceColor) and light
    // layout; held by pointer so a frame's plan keeps its addresses while new programs are added.
    std::map<std::string, std::unique_ptr<Program>> programs_;  // a null entry: refused, never retried
    const Program* sourceOf_ = nullptr;  // the program `lastSource_` built; programs_ keeps every entry
    shader::StandardPrograms lastSource_;
    std::map<std::string, std::string> refusedPrograms_;          // why, reported each frame it skips draws
    struct EqualProgram { const Program* program; std::vector<std::string> serials; };
    std::unordered_map<std::string, EqualProgram> equalPrograms_;  // by canonical key: see equalStages()
    mutable uint64_t equalProgramReuses_ = 0;
    uint64_t programKeyBuilds_ = 0, programLookups_ = 0, samplersCreated_ = 0;
    // Moves whenever the per-draw bind groups (mapGroups_) are released, so a DrawCache's group
    // handles built under an older epoch are never reused.
    uint64_t groupEpoch_ = 0;
    uint64_t viewEpoch_ = 0;  // moves when a map's view does: a draw looks its group up again, and no group is dropped
    bool writesOutput_ = true;
    bool skipShadows_ = false;
    WGPUTexture lut_ = nullptr;
    WGPUTextureView lutView_ = nullptr;
    WGPUSampler lutSampler_ = nullptr;
    // Shadow maps by direct-light index (Depth24Plus, three's DepthTexture of UnsignedIntType), and
    // the less-equal comparison sampler with linear filtering PCFShadowMap samples them with.
    struct ShadowMap {
        WGPUTexture texture = nullptr;
        WGPUTextureView view = nullptr;      // sampled: 2D, or a cube for a point light
        WGPUTextureView faces[6] = {};       // a cube's faces, each drawn as a 2D depth target
        uint32_t width = 0, height = 0;
        bool cube = false;
    };
    // 2D maps and cube maps in separate slots, so a program built while light i was a directional
    // light still binds a 2D map after light i becomes a point light.
    std::vector<ShadowMap> shadowMaps_, cubeShadowMaps_;
    bool shadowMapsChanged_ = false;  // compilation changes survive until a real frame rebuilds groups
    struct VirtualShadowCosts {
        std::mutex mutex;
        std::map<int, std::pair<double, uint64_t>> levels;
    };
    struct VirtualShadow {
        shadows::PageAtlas atlas;
        std::shared_ptr<const shadows::AtlasOptions> source;
        ShadowMap map;
        std::shared_ptr<VirtualShadowCosts> costs = std::make_shared<VirtualShadowCosts>();
        std::map<int, uint64_t> consumedCosts;
        // PRD-775 Phase 2: sorted flat vectors + reusable scratch buffers (zero per-frame hash allocations).
        std::vector<std::pair<uint64_t, uint32_t>> objectToIndex;  // sorted (shadowObject->id(), item index)
        std::vector<std::pair<uint64_t, uint32_t>> keyToIndex;     // sorted (DrawItem::key, item index)
        std::vector<uint64_t> casterKeys, prevCasterKeys;          // sorted casting DrawItem::key sets
        std::vector<std::size_t> candidateIndices;
        std::vector<shadows::CasterState> changedStatesScratch, statesScratch;
        std::vector<uint64_t> emptiedScratch, removedScratch;
        std::vector<Box3> rungChangedScratch, indirectBounds;
        std::vector<std::size_t> dynamicIndices;  // re-evaluated every frame: deformed, tracked or pinned casters
        std::vector<std::size_t> depthSlots, receiverSlots;
        std::vector<uint32_t> incrementalMarks;
        uint32_t incrementalMarkStamp = 0;
        std::vector<Box3> depthCastersCache, receiversCache;
        /** PRD-775 Phase 3: the GPU page manager for this light, and the table/request state it last dispatched for. */
        std::unique_ptr<shadows::GpuPhysicalPagePool> pagePool;
        uint64_t pagePoolGeneration = 0;
        Handle pagePoolLastTable{};
        uint64_t pagePoolLastReqHash = 0;
        std::size_t pagePoolLastReqCount = 0;
        uint64_t lastTopologyVersion = 0, lastControlEpoch = 0;
        std::size_t lastItemsCount = 0;
        bool incrementalCacheValid = false;
    };
    std::map<std::size_t, VirtualShadow> virtualShadows_;
    /** FS11: `virtualShadows_`' caster bookkeeping, indexed by the draw's position in `items`. */
    std::vector<std::size_t> indirectCasters_;
    std::map<std::size_t, std::vector<CasterRecord>> casterRecords_;
    /** Each shadow light's caster records kept across frames: a caster whose inputs did not move is not rebuilt (PRD-872). */
    std::map<std::size_t, shadows::CasterPlan> casterPlan_;
    /** Each lamp's last drawn map signature (PRD-650): an equal one skips its depth passes. */
    std::map<std::size_t, uint64_t> mapSignatures_;
    /** The `DirectLight::Shadow::request` each map holds: an equal one keeps the map, whatever its casters did. */
    std::map<std::size_t, uint64_t> mapRequests_;
    /** Each lamp's last pose and the frame it last moved: a moving lamp takes a coarser map (PRD-650). */
    struct LampMotion { uint64_t pose = 0; int64_t movedAt = 0; };
    std::map<std::size_t, LampMotion> lampMotion_;
    bool virtualCut_ = false;
    WGPUSampler compareSampler_ = nullptr;
    WGPUSampler depthValueSampler_ = nullptr;  // nearest, no compare: a blocker search's depth reads
    // The viewport textures (three's viewportSharedTexture / viewportDepthTexture): the scene colour
    // and depth copied at the first draw that reads either, created with the scene target.
    WGPUTexture viewportColor_ = nullptr, viewportDepth_ = nullptr;
    WGPUTextureView viewportColorView_ = nullptr, viewportDepthView_ = nullptr;
    WGPUSampler linearClampSampler_ = nullptr;
    Handle color_;
    Handle overlay_;  // setOverlay's texture, recreated when the page's size changes
    WGPUTextureView overlayView_ = nullptr;
    uint32_t overlayWidth_ = 0, overlayHeight_ = 0;
    uint64_t overlayVersion_ = 0, overlayUploads_ = 0;
    // Map textures, shared with every sibling(), as three's one renderer serves every render target.
    struct TextureUploadSlot {
        enum class State { Ready, Busy, Unavailable };
        WGPUBuffer buffer = nullptr;
        std::atomic<State> state{State::Ready};
        ~TextureUploadSlot() { if (buffer) wgpuBufferRelease(buffer); }
    };
    static constexpr uint32_t kTextureUploadSliceBytes = 1024 * 1024;
    std::vector<std::shared_ptr<TextureUploadSlot>> textureUploadsToRemap_;
    struct MaterialTextureStore {
        // A sibling can still be holding a draw planned against the previous view.
        std::atomic<uint32_t> planned{0};
        std::vector<WGPUTexture> retiredMaps;
        double shrunk = -1;  // seconds: the last time far maps gave memory back
        std::chrono::steady_clock::duration growTime = std::chrono::milliseconds(2);  // of one frame, for maps that grow
        bool residencyEnabled = true;
        double detail = 1;
        uint64_t shrinks = 0, grows = 0, reduced = 0;
        std::unordered_map<uint64_t, MaterialTexture> records;  // by Texture::ident, never an address
        std::map<std::string, WGPUSampler> samplers;  // deduplicated by full descriptor, shared with siblings
        std::array<MaterialTexture, 3> placeholders;  // white, flat normal, transparent
        std::array<std::shared_ptr<TextureUploadSlot>, 4> uploadSlots;
        std::vector<uint8_t> uploadRowPadding;
        std::unordered_set<uint64_t> pendingUploads;  // resumable uploads, by texture id
        uint64_t generation = 0;  // moves when a record's view is replaced or released
        std::vector<WGPUTextureView> supersededViews;  // coarser views of live textures, held so no address comes back
        uint64_t uploadBytes = 0;
        uint64_t frameUploadBytes = 0;
        std::chrono::steady_clock::duration frameUploadTime{};
        bool limitUpload = false;
        bool allocatedUploadSlot = false;
        ExternalImageCopy copyExternal;
        std::function<void()> betweenUploads;
        ~MaterialTextureStore();
    };
    std::shared_ptr<MaterialTextureStore> textures_ = std::make_shared<MaterialTextureStore>();
    // Every retirement, not the first sweeper's share: siblings and the probe capture renderer cache
    // the same textures, so each renderer needs the whole stream.
    std::shared_ptr<RetiredTextures> retired_;
    uint64_t texturesSeen_ = 0;
    /**
     * The GPU sampler for a full descriptor, created once and shared: three's one sampler per
     * descriptor instead of one per texture. The store owns every sampler it hands out.
     */
    WGPUSampler samplerFor(const WGPUSamplerDescriptor& descriptor);
    /** A shared map texture's view went away: drop the groups bound to views, here and (by generation) in siblings. */
    void texturesChanged();
    void retireMap(WGPUTexture texture = nullptr);
    void resizeMap(MaterialTexture& record, const Texture& source, uint32_t base);
    /** Sends the next rows of `source`, up to `bytes`, to the whole map that waits in `record.growing`. Returns their bytes. */
    uint64_t growMap(MaterialTexture& record, const Texture& source, uint64_t bytes);
    void dropGrowing(MaterialTexture& record);
    bool overlayBgra_ = false;
    Handle presented_;  // readPresented's RGBA8 copy of the presented frame
    WGPUTextureView presentedView_ = nullptr;
    uint32_t presentedWidth_ = 0, presentedHeight_ = 0;
    WGPUTexture depth_ = nullptr;
    WGPUTextureView colorView_ = nullptr;
    bool canvas_ = false;     // drawsCanvas()
    bool depthRead_ = false;  // something outside the frame's own passes has asked for depth_
    bool colorRead_ = false;  // ...or a render target's material samples sceneColor_
    bool sceneOnly_ = false;  // raw render targets expose sceneColorView(), not the RGBA8 output frame
    bool keepColor_ = false, keepDepth_ = false, preserveMsaa_ = true;  // keepContents()
    WGPUTextureView depthView_ = nullptr;
    WGPUTexture sceneColor_ = nullptr;  // linear HDR, what materials draw into
    WGPUTextureFormat sceneFormat_ = WGPUTextureFormat_RGBA16Float;
    bool forceHalfFloatTargets_ = false;
    WGPUTextureView sceneView_ = nullptr;
    uint32_t sampleCount_ = 1;
    uint32_t requestedSamples_ = 1;  // what the game asked for; sampleCount_ is 1 while a traa() effect is in the post graph
    WGPUTexture msaaColor_ = nullptr;
    WGPUTextureView msaaColorView_ = nullptr;
    WGPUTexture msaaAuxColor_ = nullptr;
    WGPUTextureView msaaAuxColorView_ = nullptr;
    WGPUTexture velocityCamera_ = nullptr;
    WGPUTextureView velocityCameraView_ = nullptr;
    WGPUTexture msaaDepth_ = nullptr;
    WGPUTextureView msaaDepthView_ = nullptr;
    WGPURenderPipeline depthResolve_ = nullptr;  // built by the first 4x frame
    // View-space normals for post passes that read "normal" (three's MRT `normal: normalView`),
    // drawn after the main pass; created with the first such frame, released with the targets.
    WGPUTexture normalTexture_ = nullptr;
    WGPUTextureView normalView_ = nullptr;
    WGPUTexture msaaNormalTexture_ = nullptr;
    WGPUTextureView msaaNormalView_ = nullptr;
    /** The diffuse colour of every opaque lit draw for post passes that read "albedo" (three's MRT `diffuseColor`),
     *  drawn after the normal pass over the same draws; created with the first such frame, released with the targets. */
    WGPUTexture albedoTexture_ = nullptr;
    WGPUTextureView albedoView_ = nullptr;
    WGPUTexture msaaAlbedoTexture_ = nullptr;
    WGPUTextureView msaaAlbedoView_ = nullptr;
    WGPUTexture emissiveTexture_ = nullptr;
    WGPUTextureView emissiveView_ = nullptr;
    WGPUTexture msaaEmissiveTexture_ = nullptr;
    WGPUTextureView msaaEmissiveView_ = nullptr;
    WGPUTexture indirectTexture_ = nullptr;
    WGPUTextureView indirectView_ = nullptr;
    WGPUTexture msaaIndirectTexture_ = nullptr;
    WGPUTextureView msaaIndirectView_ = nullptr;
    /** A material's custom MRT targets (three's mrt() slots other than the named ones), one RGBA16F texture per slot
     *  name, drawn by the aux pass and read by the post graph by that name; created with the first frame that writes
     *  one, released with the targets. */
    std::map<std::string, WGPUTexture> mrtTextures_;
    std::map<std::string, WGPUTextureView> mrtViews_;
    std::map<std::string, WGPUTexture> msaaMrtTextures_;
    std::map<std::string, WGPUTextureView> msaaMrtViews_;
    /** What the transparent draws composited over the frame, for a post pass that must keep the occlusion off them
     *  (three's MRT `translucent`): the same lit fragment each draw wrote to the colour target, drawn in its own pass
     *  over the colour pass's depth. Created with the first such frame, released with the targets. */
    WGPUTexture translucentTexture_ = nullptr;
    WGPUTextureView translucentView_ = nullptr;
    /** The normal-target programs, one per face-normal variant: smooth, DoubleSide smooth, flat (see planAux). */
    std::array<shader::StageModule, 3> normalFragments_;
    /** normalFragments_ for Standard and Physical draws: the alpha also packs metalness and roughness. */
    std::array<shader::StageModule, 3> surfaceFragments_;
    shader::StageModule pageClearVertex_;
    WGPURenderPipeline pageClearPipeline_ = nullptr;  // owned by pipelines_, never released by ~Renderer()
    WGPUTexture materialTexture_ = nullptr;
    WGPUTextureView materialView_ = nullptr;
    WGPUTexture msaaMaterialTexture_ = nullptr;
    WGPUTextureView msaaMaterialView_ = nullptr;
    std::vector<std::string> diagnostics_;
    std::unordered_set<uint64_t> unboundedNoted_;  // TN_SHADOW_UNBOUNDED_CASTER, once per draw key
    OutputState output_;
    std::shared_ptr<const shader::PostNode> post_;
    shader::graph::Node postGraph_;
    Renderer* source_ = nullptr;  // setSourceAttachments: whose attachments those are
    WGPUTextureView sourceScene_ = nullptr, sourceDepth_ = nullptr;
    const Renderer* postSource_ = nullptr;
    const PostEffects* postTextureOwner(const std::string& name) const;
    WGPUTextureView postTextureView(const std::string& name) const;
    void applySampleCount();
    uint64_t postViewsStamp() const;
    void collectPostSources();
    /** The post graph samples "translucent": the transparent draws get their own target and pass (planAux). */
    bool translucentRequested_ = false;
    GraphTextures postTextures_;
    std::vector<shader::graph::Node> postTextureNodes_;
    struct RttTarget {
        std::string name;
        std::shared_ptr<shader::graph::RttState> state;
        uint32_t materialVersion = 0;
        const Material* material = nullptr;
    };
    std::vector<RttTarget> rttTargets_;

    struct DeferredTarget {
        const void* key;
        std::weak_ptr<void> owner;
        std::vector<std::function<void()>> jobs;
    };
    std::vector<DeferredTarget> deferred_;
    /** Records (and forgets) the planned target draws that the post graph samples (`sampled`) or does not. */
    void recordDeferred(bool sampled);
    bool postSamples(const void* key) const;
    std::vector<uint32_t> postTextureVersions_;
    std::vector<WGPUTextureView> postTextureViews_;  // a resized render target's texture is a new view
    std::unique_ptr<TraaPass> traa_;
    WGPULimits deviceLimits_ = {};
    bool deviceLimitsRead_ = false;
    std::size_t maxResolvedColours_ = 0;  // 0: not read yet
    uint32_t deviceLimitReads_ = 0;
    std::shared_ptr<const shader::graph::PostEffect> liveTraa_;
    TemporalStatus temporalStatus_;
    /** What the newest counted frame's readback brought back (`TemporalStatus::rejected`): shared with the callback, which can outlive the renderer. */
    struct TraaCounts {
        std::atomic<uint32_t> rejected{0}, clamped{0}, pixels{0};
        std::atomic<uint64_t> frame{0};
    };
    std::shared_ptr<TraaCounts> traaCounts_ = std::make_shared<TraaCounts>();
    Handle traaStats_;  // the resolve's two counters, read back after the frame that counted them
    void readTraaCounts();
    /** True when the resolve reads a frame the post graph drew (`traaResolvesLate`): it then runs as a graph pass. */
    bool lateTraa_ = false;
    /** The colour the post graph and the output pass read as `scene`: the scene pass's own, or its resolve. */
    WGPUTextureView postScene() const;
    std::unique_ptr<PostEffects> postEffects_;
    std::map<std::string, std::vector<double>> postUniforms_;
    /** three's `time` (its NodeFrame clock): seconds since this renderer was made, read once a frame. */
    std::chrono::steady_clock::time_point start_ = std::chrono::steady_clock::now();
    float frameTime_ = 0;
    float frameDelta_ = 0;  // three's deltaTime for the draws: frameTime_ minus the frame before's
    float computeTime_ = 0, computeDelta_ = 1.0f / 60.0f;  // the same clock as the compute dispatches see it
    uint64_t computeFrame_ = ~uint64_t{0};
    shader::StageModule blitVertex_, blitFragment_;  // blitTo's pass-through copy
    shader::StageModule outputVertex_;
    shader::StageModule outputFragment_;
    Handle outputTriangle_;
    Handle outputUniforms_;
    std::vector<uint8_t> outputUploaded_;  // the bytes outputUniforms_ holds: an unchanged block is not sent again
    WGPUSampler outputSampler_ = nullptr;
    WGPUBindGroup outputGroup_ = nullptr;
    WGPUBindGroupLayout outputLayout_ = nullptr;
    WGPUPipelineLayout outputPipelineLayout_ = nullptr;
    WGPUTextureView presentTarget_ = nullptr;  // presentNext: the output pass draws here, not into colorView_
    std::function<WGPUTextureView()> presentAcquire_;  // presentWhenDrawn: asked for presentTarget_ by a frame that draws
    std::unique_ptr<Renderer> canvasLayer_;  // overlayRenderer()
    bool outputOver_ = false;  // the overlay renderer: the output pass composites over the presented frame
    WGPUTextureFormat presentFormat_ = WGPUTextureFormat_Undefined;
    uint32_t width_ = 0;
    uint32_t height_ = 0;
    uint32_t inputWidth_ = 0, inputHeight_ = 0;
    float renderScale_ = 1;
    uint64_t renderId_ = 0;
    std::array<std::atomic<double>, kCpuStageCount> cpuStageMs_{};
    bool cpuMetered_ = true;
    uint64_t stateCommands_ = 0;
    uint64_t baseAuxKeys_ = 0;
    /** Adds the ms since `started` to a stage; the encode half adds its own from the render thread. */
    void addCpuStage(CpuStage stage, double started);
    struct CpuStageMeter {
        std::atomic<double>& total;
        double started;
        CpuStageMeter(std::atomic<double>& total, bool on);
        ~CpuStageMeter();
    };
    FrameStats lastFrame_;
    WGPURenderBundle mainBundle_ = nullptr;
    WGPURenderBundle prepassBundle_ = nullptr;  // PRD-888 lever 0: the prepass rows alone, for their own timed pass
    WGPURenderBundle prepassTailBundle_ = nullptr;  // the same for the rows after a viewport-texture copy
    WGPURenderBundle viewportBundle_ = nullptr;  // the draws after a viewport-texture copy, else null
    WGPURenderBundle tailBundle_ = nullptr;  // PRD-754: the main pass's draws after its rows (transparent), else null
    // PRD-754: each rows pass's rows first seen since its last sort, drawn after the sorted rows, else null
    WGPURenderBundle mainDelta_ = nullptr, auxDelta_ = nullptr, velocityDelta_ = nullptr;
    std::array<uint64_t, 3> mainDeltaKey_{}, auxDeltaKey_{}, velocityDeltaKey_{};
    WGPURenderBundle auxTail_ = nullptr, velocityTail_ = nullptr;  // PRD-754: their transparent draws, else null
    std::vector<uint64_t> auxTailKey_, velocityTailKey_;
    std::vector<uint64_t> tailKey_;
    bool tailMoving_ = false, viewportMoving_ = false;  // their draws changed last frame too: drawn into the pass, not recorded
    std::vector<uint64_t> mainBundleKey_;
    std::vector<uint32_t> mainBundleRows_;
    std::vector<uint64_t> viewportKey_;  // PRD-754: the viewport bundle's draws, recorded beside the main rows
    // The aux and TRAA velocity passes' draws, recorded once and replayed while their plans hold (PRD-740).
    WGPURenderBundle auxBundle_ = nullptr, velocityBundle_ = nullptr;
    std::vector<uint64_t> auxBundleKey_, velocityBundleKey_;
    /** Each shadow pass's draws by pass index, recorded once and replayed while its key holds (PRD-754), with the
     *  shadow counters its recording tallied. */
    struct ShadowBundle {
        WGPURenderBundle bundle = nullptr;
        std::vector<uint64_t> key;
        uint32_t draws = 0;
        uint64_t triangles = 0;
        FrameStats::SkinnedPass skinned;
        bool moving = false;         // a main block: its rows changed in the frame before too
        std::vector<uint32_t> rows;  // a main block without a bundle: the draws this frame's pass encodes itself
    };
    std::vector<ShadowBundle> shadowBundles_;
    /** The main pass without retained rows: its depth-only rows and its draws, then the same two for the draws after its
     *  viewport copy, each in blocks that replay while their own rows hold. `mainBundle_` and `viewportBundle_` are null then. A block that changes frame after frame (depth
     *  order under a moving camera) goes straight into the pass: a bundle has no destroy(), so on the web thousands of
     *  one-frame bundles waited for the garbage collector and were freed at once, a stall of 50 to 240 ms. */
    std::array<std::vector<ShadowBundle>, 4> mainBlocks_;
    bool mainOpen_ = false;  // a block has no bundle, so an unchanged frame still visits the blocks
    std::vector<WGPURenderBundle> mainExecute_;
    void dropMainBlocks();
    RenderFeatures features_ = kBuildRenderFeatures;  // the host's (PRD-840); read through features()
    /** Releases every cached bundle: the bind groups or targets they reference are about to change. */
    void dropBundles();
    FrameStats mainBundleStats_;
    bool timerBeganAtShadow_ = false;
    std::shared_ptr<FrameGpuTimer> passTimer_;
    bool ownsPassTimer_ = true;
    bool worldTimerSegments_ = true;
    bool debugTimestampRequested_ = true;
    uint64_t sourceFrame_ = 0;  // the caller frame id the next timed frame is submitted with
    Handle timestampResolve_;
    // Shared with the readback callback by weak reference: a backend may deliver it after this
    // renderer is gone (wgpu does at teardown), and it must then find nothing to write into.
    struct Timing {
        double lastMs = -1;
        std::array<double, kGpuSegments> segments{};  // shadow passes, scene pass, other passes, output pass, screen-space gather, in ms
        uint32_t passes = 0;
        uint64_t samples = 0;
        uint64_t source = 0;  // the caller frame id the successful sample was submitted with
    };
    std::shared_ptr<Timing> timing_ = std::make_shared<Timing>();
    struct DeformationFrame {
        Program* program = nullptr;
        uint64_t bufferHash = 0;   // the draw's vertex stores' stamps folded into one word: no per-draw vector
        uint32_t bufferCount = 0;  // how many stamps went in, so a fold of fewer stamps never reads as equal
        uint64_t seenFrame = 0;    // the submitted frame that last recorded the draw, for the eviction sweep
        uint64_t instanceEpoch = 0;
        uint64_t instanceWrites = 0;
        uint64_t instanceVersion = 0;
        double instanceBase = 0;
        // The instance draw's own row, compared by value rather than through the fold above.
        uint32_t instanceCount = 0;
        const BufferStore* instanceStore = nullptr;
        uint64_t instanceStoreCount = 0;
        std::vector<uint8_t> uniforms;
    };
    std::array<bool, 2> previousStorageValid_{false, false};
    std::array<uint64_t, 2> previousStorageBytes_{0, 0};
    // Only submitted frames supply previous deformation; preparing or compiling a frame does not. Records are kept
    // across frames rather than rebuilt: a draw whose stamps are unchanged leaves its entry alone.
    std::unordered_map<uint64_t, DeformationFrame> deformationFrames_;
    uint64_t deformationEpoch_ = 0;  // the last submitted frame a record was seen in
    std::vector<uint8_t> frameUniforms_;  // every draw's uniform blocks, written to the GPU once a frame
    /** PRD-754: each main draw's uniform blocks keep one place in frameUniforms_ (keyed by DrawItem::key and its
     *  occurrence in the frame), so a reorder or a culled neighbour moves no offset and the bundle key holds. A slot
     *  unseen for kSlotFrames frames is freed for the next block of its size. */
    struct UniformSlot { uint64_t offset, bytes, seen; };
    std::unordered_map<uint64_t, UniformSlot> uniformSlots_;
    std::unordered_map<uint64_t, std::vector<uint64_t>> freeSlots_;  // freed offsets by block bytes
    std::unordered_map<uint64_t, uint32_t> slotUses_;  // this frame's occurrences per key
    uint64_t slotArena_ = 0, slotFrame_ = 0;
    /** TR1: each instanced draw keeps its place in the `instances` storage, keyed by its matrix and colour stores, so a
     *  reorder or a draw that leaves the view moves no other draw's bytes and the upload sends only what changed.
     *  Offsets and counts are in floats (twenty per instance). A place unasked for in kInstanceSlotPlans plans is
     *  dropped, and the storage starts over when the gaps outweigh the live places. */
    /** `stamp` is what the draw's stores read (epoch, writes, version of the matrices and of the colours, instance count)
     *  when the GPU last received this place; the same stamp next plan means the place's bytes are already in `instances`
     *  and on the GPU, so the copy and the compare both skip it. It is committed only after the upload went through. */
    using InstanceStamp = std::array<uint64_t, 7>;
    /** `gpuCullDraw` is this place's persistent indirect record, so a depth reorder or a draw that leaves the view
     *  moves neither its record nor any other draw's (PRD-914 Phase 3). */
    struct InstanceSlot {
        uint64_t offset, count, seen;
        InstanceStamp stamp{};
        bool stamped = false;
        uint32_t gpuCullDraw = UINT32_MAX;
    };
    std::map<std::pair<uint64_t, uint64_t>, InstanceSlot> instanceSlots_;  // keyed by the matrix and colour store ids
    std::vector<std::pair<InstanceSlot*, InstanceStamp>> instancePlanned_;  // this plan's places, stamped once uploaded
    std::vector<std::pair<uint64_t, uint64_t>> instanceDirty_;  // float runs this plan copied: the only ones the upload scans
    std::vector<std::pair<uint64_t, uint64_t>> instanceDirectWrites_;  // PRD-913: exact byte spans pushed to GPU without sameBytes scan
    std::vector<std::pair<uint64_t, uint64_t>> instanceDiffSpans_;     // full-slot overwrites filtered via SIMD sameBytes on upload
    std::vector<const BufferStore*> instanceClearedStores_;
    std::vector<std::pair<uint64_t, uint64_t>> instanceScan_;  // byte spans the upload compares
    uint64_t instanceTop_ = 0;
    static constexpr uint64_t kInstanceSlotPlans = 4096;
    struct CulledInstanceKey {
        uint64_t itemKey = 0;
        const BufferStore* matrices = nullptr;
        bool operator==(const CulledInstanceKey&) const = default;
    };
    struct CulledInstanceKeyHash {
        std::size_t operator()(const CulledInstanceKey& k) const noexcept {
            const std::size_t h1 = std::hash<uint64_t>{}(k.itemKey);
            const std::size_t h2 = std::hash<const BufferStore*>{}(k.matrices);
            return h1 ^ (h2 + 0x9e3779b97f4a7c15ull + (h1 << 6) + (h1 >> 2));
        }
    };
    struct CulledInstanceCache {
        std::shared_ptr<BufferStore> matrices;
        std::shared_ptr<BufferStore> colors;
        std::vector<std::shared_ptr<BufferStore>> customStores;
        std::array<uint64_t, 3> srcMatrixStamp{};
        std::array<uint64_t, 3> srcColorStamp{};
        std::vector<std::array<uint64_t, 3>> srcCustomStamps;
        std::vector<uint32_t> lastIndices;
        std::vector<uint32_t> lastMembers;  // the survivors of lastIndices, ascending
        uint32_t srcCount = 0;
        uint64_t lastPlanSeen = 0;
    };
    std::unordered_map<CulledInstanceKey, CulledInstanceCache, CulledInstanceKeyHash> culledInstances_;
    const DrawItem* cullMainInstanceItem(const DrawItem& drawn, const Frustum& frustum, const Matrix& view,
                                         FrameJob& job, std::vector<std::pair<uint32_t, float>>& survivors,
                                         std::vector<uint32_t>& ordered);
    /** Counts the plans (FM2): a program's frame slab is rebuilt when this moves past the plan that wrote it. */
    uint64_t planSerial_ = 0;
    uint64_t morphPacks_ = 0;
    std::vector<std::pair<uint64_t, uint64_t>> lateSlots_;  // slot key, bytes: asked for after the appended blocks
    static constexpr uint64_t kSlotFrames = 600;
    bool sharedViewEnabled();
    bool persistentGpuSceneEnabled();
    bool staticVelocityEnabled();
    bool unifiedAuxEnabled();
    bool gpuInstanceCullEnabled();
    bool vsmGpuPagesEnabled();
    /** The device has `clip-distances` and `TN_VSM_CLIP_DISTANCES` is not `0`: batched VSM records clip in hardware. */
    bool vsmClipDistancesEnabled();
    bool clipDistancesFeature_ = false;
    /**
     * PRD-914 Phase 3: the compute frustum-cull pipeline and its five-binding layout (`instances`, `descs`, uniforms,
     * compacted ids, indirect args), built on the first frame that culls.
     */
    void ensureGpuCullPipeline();
    Handle gpuCullArgs_{}, gpuCullDescs_{}, gpuCullUniforms_{};
    uint64_t gpuCullArgsCap_ = 0, gpuCullDescsCap_ = 0;
    /** The next persistent indirect record for a GPU-culled draw, given with its instance place; and the records the
     *  last plan wrote, so the ones a draw left clear their instance count instead of drawing stale survivors. */
    uint32_t gpuCullSlotTop_ = 0;
    uint32_t gpuCullPrevSlotEnd_ = 0;
    std::vector<uint32_t> gpuCullArgsStage_;
    std::vector<uint32_t> auxKeyRows_, velocityKeyRows_;
    struct GpuCullShadowSlot {
        uint64_t passKey = 0;
        uint64_t drawKey = 0;
        uint32_t slot = 0;
    };
    std::vector<GpuCullShadowSlot> shadowGpuCullSlots_;
    WGPUComputePipeline gpuCullPipeline_ = nullptr;
    WGPUBindGroupLayout gpuCullLayout_ = nullptr;
    RecentBindGroups gpuCullGroups_{4};
    /** PRD-775 Phase 1: the batched VSM page clear and cull kernel, its buffers, and the last frame's counts. */
    std::unique_ptr<shadows::GpuVsmResources> gpuVsm_;
    uint32_t lastStaticVsmPasses_ = 0, lastStaticVsmPages_ = 0;
    struct BonePlacement {
        const std::vector<float>* ptr = nullptr;
        uint64_t version = 0;
        uint64_t offsetBytes = 0;
        uint64_t sizeBytes = 0;
        bool operator==(const BonePlacement&) const = default;
    };
    std::vector<BonePlacement> bonePlacements_;
    std::vector<BonePlacement> lastBonePlacements_;
    Handle lastBoneBuffer_;
    uint64_t lastBonePrefix_ = 0;
    Handle uniformBuffer_;
    uint64_t uniformCapacity_ = 0;
    WGPUBindGroupLayout viewLayout_ = nullptr;
    WGPUBindGroup viewGroup_ = nullptr;
    Handle viewBuffer_;
    uint64_t viewCapacity_ = 0;
    uint64_t viewSliceBytes_ = 0;
    std::vector<uint8_t> viewUniforms_;
    std::vector<uint8_t> uploadedViewUniforms_;
    WGPUBindGroup shadowViewGroup_ = nullptr;
    Handle shadowViewBuffer_;
    uint64_t shadowViewCapacity_ = 0;
    uint64_t shadowViewSliceBytes_ = 0;
    std::vector<uint8_t> shadowViewUniforms_;
    std::vector<uint8_t> uploadedShadowViewUniforms_;
    /** FM2: the arena's bytes as the GPU last received them, and this frame's changed ranges in it. */
    std::vector<uint8_t> uploadedUniforms_;
    std::vector<std::pair<uint64_t, uint64_t>> uniformDirtyRanges_;
    std::vector<uint64_t> dirtyGapScratch_;
    // Every skinned draw's bone palette this frame, one storage buffer the skinned programs index
    // from their `boneBase`; grown (and the bind groups rebuilt) like the uniform buffer.
    // Per-frame storage the vertex variants read, by binding name: `boneMatrices` (skinning),
    // `morphData` and `morphInfluences` (morph targets). Each starts at 64 bytes so a program always
    // has a buffer to bind, and grows (bind groups rebuilt) like the uniform buffer.
    struct FrameStorage {
        std::vector<float> data;
        Handle buffer;
        uint64_t capacity = 0;
        // The bytes last queued for this buffer at this offset: a frame that repeats them copies
        // nothing. Bytes are exact (a hash could collide and hide a signed-zero/NaN change), and the
        // buffer identity catches a reallocation whose old contents are gone.
        std::vector<uint8_t> uploaded;
        Handle uploadedBuffer;
        uint64_t uploadedPrefix = 0;
        /** PRD-775 Phase 3: a byte range the GPU owns (the VSM table's page entries), never written by an upload. */
        uint64_t gpuOwnedStartByte = 0, gpuOwnedEndByte = 0;
    };
    struct ProbeTexture {
        WGPUTexture texture = nullptr;
        WGPUTextureView view = nullptr;
        WGPUSampler sampler = nullptr;
        WGPUExtent3D size{};
    };
    std::map<std::string, ProbeTexture> probeTextures_;
    std::map<std::string, FrameStorage> storages_;
    std::shared_ptr<GpuJointScene> gpuJoints_;
    Object3D* gpuJointScene_ = nullptr;
    uint64_t gpuJointScan_ = ~uint64_t(0);
    Handle gpuJointLocals_;
    std::unique_ptr<JointComputePass> gpuJointPass_;
    std::unique_ptr<GraphCompute> graphCompute_;
    GraphCompute& graphCompute();
    bool bindGpuJoints(const std::shared_ptr<GpuJointScene>& plan);
    std::map<std::string, std::pair<Handle, uint64_t>> externalStorage_;  // setStorage, by name
    // A material's diffuse map: its GPU texture/sampler, and, per (program, texture), the bind group
    // that binds it alongside the frame's uniforms. Cleared when the uniform buffer is rebuilt.
    std::map<std::string, WGPUBindGroup> mapGroups_;
    struct DepthMapGroupKey {
        const Program* program = nullptr;
        WGPUTextureView view = nullptr;
        WGPUSampler sampler = nullptr;
        bool alphaHash = false;
        bool operator==(const DepthMapGroupKey&) const = default;
    };
    struct DepthMapGroupKeyHash {
        std::size_t operator()(const DepthMapGroupKey& k) const noexcept {
            std::size_t h = std::hash<const Program*>{}(k.program);
            h ^= std::hash<WGPUTextureView>{}(k.view) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
            h ^= std::hash<WGPUSampler>{}(k.sampler) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
            return h ^ (k.alphaHash ? 0x517cc1b727220a95ull : 0ull);
        }
    };
    std::unordered_map<DepthMapGroupKey, WGPUBindGroup, DepthMapGroupKeyHash> depthMapGroups_;
    struct ShadowGroupPipelineKey {
        const Program* sourceProgram = nullptr;
        WGPURenderPipeline sourcePipeline = nullptr;
        bool masked = false;
        bool skinned = false;
        bool lampBackFace = false;
        uint8_t faces = 0;
        bool skinIdentityBind = false;
        bool operator==(const ShadowGroupPipelineKey&) const = default;
    };
    struct ShadowGroupPipelineKeyHash {
        std::size_t operator()(const ShadowGroupPipelineKey& k) const noexcept {
            std::size_t h = std::hash<const Program*>{}(k.sourceProgram);
            h ^= std::hash<WGPURenderPipeline>{}(k.sourcePipeline) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
            h ^= (std::size_t(k.faces) | (std::size_t(k.masked) << 3) | (std::size_t(k.skinned) << 4) |
                  (std::size_t(k.lampBackFace) << 5) | (std::size_t(k.skinIdentityBind) << 6)) * 0x9e3779b97f4a7c15ull;
            return h;
        }
    };
    struct ShadowGroupPipelineEntry {
        Program* program = nullptr;
        WGPURenderPipeline pipeline = nullptr;
    };
    std::unordered_map<ShadowGroupPipelineKey, ShadowGroupPipelineEntry, ShadowGroupPipelineKeyHash> shadowGroupPipelines_;
    // PMREM (three's PMREMGenerator.fromEquirectangular): the cube it bakes, its source cube and the
    // pipelines that fill them, keyed by the equirect source texture.
    std::map<uint64_t, EnvironmentGpu> environments_;  // by Texture::ident
    WGPUBindGroupLayout envLayout_ = nullptr;      // a 2D source: the equirect conversion and the mip chain
    WGPUBindGroupLayout envCubeLayout_ = nullptr;  // a cube source: the GGX and integration passes
    WGPUPipelineLayout envPipelineLayout_ = nullptr;
    WGPUPipelineLayout envCubePipelineLayout_ = nullptr;
    WGPURenderPipeline envEquirectPipeline_ = nullptr;
    WGPURenderPipeline envCubeUvPipeline_ = nullptr;
    WGPURenderPipeline envMipPipeline_ = nullptr;
    WGPURenderPipeline envGgxPipeline_ = nullptr;
    WGPURenderPipeline envIntegrationPipeline_ = nullptr;
    /** Cached fast-path state for a steady-state standalone fullscreen quad rendered to a RenderTarget. */
  public:
    struct FastQuadCache {
        struct StoreRef {
            const BufferStore* store = nullptr;
            uint64_t version = 0;
            uint32_t slot = 0;
            WGPUBuffer buffer = nullptr;
            uint64_t bytes = 0;
        };
        struct TexRef {
            const Texture* texture = nullptr;
            uint64_t version = 0;
            WGPUTextureView view = nullptr;
            bool isRenderTarget = false;
        };
        bool valid = false;
        uint64_t encodedEpoch = 0;
        const void* mesh = nullptr;
        uint64_t meshId = 0;
        const void* geometry = nullptr;
        uint64_t geometryId = 0;
        uint64_t geometryRevision = 0;
        const void* material = nullptr;
        uint64_t materialId = 0;
        uint32_t materialVersion = 0;
        const void* camera = nullptr;
        uint64_t cameraId = 0;
        Matrix meshMatrix{};
        Matrix cameraWorldInverse{};
        Matrix cameraProjection{};
        WGPUTextureView sourceScene = nullptr, sourceDepth = nullptr;
        WGPUTextureFormat sceneFormat = WGPUTextureFormat_Undefined;
        uint32_t width = 0, height = 0;
        WGPUTextureView sceneView = nullptr, depthView = nullptr;
        std::array<double, 4> clear{};
        bool autoClear = true;
        uint64_t groupEpoch = 0;
        uint64_t texturesGeneration = 0;
        uint64_t postStamp = 0;
        bool probesPostTexture = false;
        std::array<float, 3> diffuse{};
        float opacity = 1.0f;
        Program* program = nullptr;
        WGPURenderPipeline pipeline = nullptr;
        WGPUBindGroup vertexGroup = nullptr;
        WGPUBindGroup mapGroup = nullptr;
        uint32_t vertexOffset = 0, fragmentOffset = 0, viewOffset = 0;
        bool vertexBlock = false, fragmentBlock = false, usesViewGroup = false;
        std::vector<StoreRef> vertexStores;
        const BufferStore* indexStore = nullptr;
        uint64_t indexVersion = 0;
        WGPUBuffer indexBuffer = nullptr;
        WGPUIndexFormat indexFormat = WGPUIndexFormat_Uint16;
        uint64_t indexBytes = 0;
        uint32_t first = 0, count = 0;
        std::vector<TexRef> nodeTextures;
        std::vector<const shader::UniformField*> vertexNodeUniforms;
        std::vector<const shader::UniformField*> fragmentNodeUniforms;
        std::vector<uint8_t> baseUniforms;
    };
    struct SharedTargetEncoder {
        WGPUDevice device = nullptr;
        GpuResources* gpu = nullptr;
        WGPUCommandEncoder encoder = nullptr;
        uint64_t epoch = 1;
        std::vector<WGPUBuffer> reads;
        WGPUCommandEncoder ensure() {
            if (!encoder && device) {
                WGPUCommandEncoderDescriptor desc = {};
                encoder = wgpuDeviceCreateCommandEncoder(device, &desc);
            }
            return encoder;
        }
        void noteRead(WGPUBuffer buffer) {
            if (buffer && std::find(reads.begin(), reads.end(), buffer) == reads.end()) reads.push_back(buffer);
        }
        void flush() {
            if (!encoder) return;
            WGPUCommandBufferDescriptor desc = {};
            WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(encoder, &desc);
            wgpuCommandEncoderRelease(encoder);
            encoder = nullptr;
            ++epoch;
            std::vector<WGPUBuffer> bufReads = std::move(reads);
            reads.clear();
            if (gpu) gpu->submit(cmd, std::move(bufReads));
            else wgpuCommandBufferRelease(cmd);
        }
        ~SharedTargetEncoder() {
            if (encoder) {
                wgpuCommandEncoderRelease(encoder);
                encoder = nullptr;
            }
        }
    };
    FastQuadCache& fastQuad() { return fastQuad_; }
    const FastQuadCache& fastQuad() const { return fastQuad_; }
    bool captureFastQuad(const Mesh& mesh, const Camera& camera, std::array<double, 4> clear, bool autoClear,
                         const std::vector<std::pair<const Texture*, WGPUTextureView>>& nodeTexViews);
    bool encodeFastQuad(const Mesh& mesh, std::array<double, 4> clear);
    uint64_t texturesSeenGeneration() const { return texturesSeen_; }
    uint64_t texturesCurrentGeneration() const { return textures_->generation; }
    uint64_t currentGroupEpoch() const { return groupEpoch_; }
    uint64_t currentPostViewsStamp() const { return postViewsStamp(); }
    WGPUTextureView currentSceneView() const { return sceneView_; }
    WGPUTextureView currentDepthView() const { return depthView_; }
    WGPUTextureView currentSourceScene() const { return sourceScene_; }
    WGPUTextureView currentSourceDepth() const { return sourceDepth_; }
    uint32_t targetWidth() const { return inputWidth_; }
    uint32_t targetHeight() const { return inputHeight_; }
    uint32_t currentSampleCount() const { return sampleCount_; }
    bool hasKeepContents() const { return keepColor_ || keepDepth_; }
    bool canFastQuad() const {
        return sceneOnly_ && !pendingEncode_ && !encoding_ && !deferUncompiled_ && !postEffects_ && !traa_ &&
               virtualShadows_.empty() && !environmentPending_ && sampleCount_ == 1 && !writesOutput_;
    }

  private:
    Handle envUniforms_{};    // one aligned slice per PMREM packet
    uint64_t envUniformCapacity_ = 0;
    FastQuadCache fastQuad_;
    std::shared_ptr<SharedTargetEncoder> ownedTargetEncoder_;
    std::weak_ptr<SharedTargetEncoder> hostTargetEncoder_;
    std::shared_ptr<SharedTargetEncoder> targetEncoderState() const {
        return ownedTargetEncoder_ ? ownedTargetEncoder_ : hostTargetEncoder_.lock();
    }
};

}  // namespace tn::engine

static_assert(sizeof(tn::engine::Renderer::GpuCullDrawDesc) == 128);
