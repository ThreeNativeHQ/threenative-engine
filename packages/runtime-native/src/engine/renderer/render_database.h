#pragma once

#include <unordered_set>

#include <array>
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

#include "engine/renderer/renderer.h"
#include "engine/renderer/shadows/virtual/atlas.h"
#include "engine/renderer/projection/plan.h"
#include "engine/animation/skinning/palette.h"
#include "engine/scene/camera.h"
#include "engine/scene/geometry.h"
#include "engine/scene/lights.h"
#include "engine/scene/material.h"
#include "engine/scene/nodes.h"

namespace tn::engine {

struct Reflector;
namespace shadows {
struct AtlasControl;  // a virtual shadow's tracked, pinned and LOD casters (atlas.h)
struct ShadowLodChain;  // one caster's AutoLOD rungs as a shadow level draws them
}  // namespace shadows

/**
 * The render database (PRD-514 phase 1): `renderer.render(scene, camera)` on the native path. It
 * reads the native scene graph — never a JS scene — and keeps one draw record per mesh, rebuilt
 * only when its geometry's identity/revision or material's identity/version moves. Transforms and
 * mutable uniforms refresh independently; moving a mesh does not rebuild its resource record.
 *
 * Per call it does what three's Renderer.render does before drawing: updateMatrixWorld on the scene
 * (matrixWorldAutoUpdate) and on a parentless camera, switches the camera to WebGPU clip space,
 * then projects the scene as projectObject does — invisible subtrees skipped, layers tested
 * against the camera's — into meshes and lights.
 *
 * Lights: every directional, point and spot light, summed in three's id order; one hemisphere light
 * (more are refused by name). Frustum culling follows projectObject: a frustumCulled mesh, line,
 * sprite or instanced mesh outside the camera frustum skips the main pass. Not yet: groups and
 * multi-material meshes.
 */
class RenderDatabase {
  public:
    /** `features` is the host's (PRD-840); a nested database takes its parent's. */
    explicit RenderDatabase(RenderFeatures features = kBuildRenderFeatures) : features_(checkedRenderFeatures(features)) {}
    /** The render choices this database makes; a pinned build returns a constant (render_features.h). */
    const RenderFeatures& features() const { return effectiveRenderFeatures(features_); }
    /** A database is planning or encoding on this thread, a script callback inside it included: the renderer is mid-frame. */
    static bool rendering() { return rendering_ != 0; }
    uint64_t render(Renderer& renderer, Object3D& scene, Camera& camera, std::array<double, 4> clear = {0, 0, 0, 0},
                    std::array<double, 2>* cpuMs = nullptr);

    std::vector<std::shared_ptr<PipelineCompilation>> compileAsync(Renderer& renderer, Object3D& root,
        Camera& camera, Object3D* targetScene = nullptr, WGPUTextureFormat outputFormat = WGPUTextureFormat_RGBA8Unorm,
        bool sendGeometry = true);

    /** Startup warm-up's PMREM step: advances the bake render() would gate on, draws nothing; true once every environment the scene samples is baked. */
    bool prepareEnvironments(Renderer& renderer, Object3D& scene, Camera& camera);

    /** CPU preparation used by render; returned pointers remain valid until the next prepare. */
    const std::vector<DrawItem>& prepare(Object3D& scene, Camera& camera, LightState& lights, Object3D* targetScene = nullptr, bool virtualShadows = false);

    /** Float32 copies of quantized attributes held for live sources (dead ones are swept). */
    [[nodiscard]] std::size_t convertedCount() const { return converted_.size(); }
    /** Records rebuilt since construction; the invalidation test reads it. */
    [[nodiscard]] uint64_t rebuilds() const { return rebuilds_; }
    /** Records found by hashing the object, and record sweeps run; a steady frame does neither (PRD-573 v1.11). */
    [[nodiscard]] uint64_t recordLookups() const { return recordLookups_; }
    [[nodiscard]] uint64_t recordSweeps() const { return recordSweeps_; }
    [[nodiscard]] uint64_t sphereMeasures() const { return sphereMeasures_; }
    /** Scene matrix walks prepare() ran since construction; a reflection pass that reuses the frame runs none. */
    [[nodiscard]] uint64_t matrixWalks() const { return matrixWalks_; }
    /** Nodes projection visited since construction; a chain of bones costs one visit (PRD-878). */
    [[nodiscard]] uint64_t projectVisits() const { return projectVisits_; }
    /** Scans for hidden subtrees, the ones still to compile, and the nodes that their compiles visited. */
    [[nodiscard]] uint64_t hiddenScans() const { return hiddenScans_; }
    [[nodiscard]] std::size_t hiddenPending() const { return hiddenQueue_.size(); }
    [[nodiscard]] uint64_t hiddenVisits() const { return hiddenPrecache_ ? hiddenPrecache_->projectVisits_ : 0; }
    /** What the last prepare drew, before sorting. */
    [[nodiscard]] const std::vector<DrawItem>& drawn() const { return items_; }
    /** The database behind a reflector's pass, null before its first frame. */
    [[nodiscard]] const RenderDatabase* reflectionDatabase(const void* reflector) const {
        const auto found = reflections_.find(reflector);
        return found == reflections_.end() ? nullptr : found->second.database.get();
    }
    /** Why the last render left something out (TN_NATIVE_MATERIAL_UNSUPPORTED, TN_NATIVE_LIGHTS_UNSUPPORTED...). */
    [[nodiscard]] const std::vector<std::string>& diagnostics() const { return diagnostics_; }
    /** Primitives whose transform, instance buffers, geometry, cast/layers state or scene membership changed in the
     *  last prepare (PRD-913, PRD-775 Phase 2). */
    using DirtyPrimitive = tn::engine::DirtyPrimitive;
    [[nodiscard]] const std::vector<DirtyPrimitive>& dirtyPrimitives() const { return dirtyPrimitives_; }
    void setTrackDirtyBounds(bool enabled) { trackDirtyBounds_ = enabled; }
    [[nodiscard]] bool trackDirtyBounds() const { return trackDirtyBounds_; }
    /** Bumps whenever prepare() adds, removes or reorders draws or changes their caster flags: the VSM caster cache's
     *  index mapping is only valid for one layout (PRD-775 Phase 2). */
    [[nodiscard]] uint64_t topologyVersion() const { return topologyVersion_; }

    /**
     * Automatic batching (PRD-519): opaque plain meshes that share a geometry and material uniforms
     * (base colours travel per instance),
     * at least kMinBatchMembers of them and none with a render callback, draw as one instanced
     * draw. Compatible skinned rigs share one palette draw per pass even across other draws.
     * On by default; off draws every mesh on its own, subject to the measured pixel-edge budget.
     */
    bool batching = true;
    /**
     * With a sink (PRD-613), render() plans every pass here and leaves each pass's encode half in it, in the
     * order the passes must run, instead of encoding: the caller runs the jobs on its render thread, one frame
     * in flight, and touches no renderer until they finish. Null encodes inline, as before.
     */
    std::vector<std::function<void()>>* encodeJobs = nullptr;
    /**
     * A reflection pass reuses the frame's work instead of redoing it (PRD-610 AC-10): it does not walk
     * the scene's matrices again after this render's own walk, unless a render callback may have moved
     * something, and it gathers shadow casters only for lights its camera sees. Off, every pass repeats
     * the work, as a separate render would; the pixels are the same.
     */
    bool reuseMainFrame = true;
    bool profiling = false;
    /**
     * PRD-771: running wall ms of render()'s scene half, every call summed: the GPU-joint prep, the scene walk that
     * packs the draw items (visibility, matrices, batching), the virtual-shadow sync and the reflection passes, up to
     * the call that plans the frame. A caller turns two reads into per-frame time; it stops counting while
     * `Renderer::cpuMeters()` is off.
     */
    [[nodiscard]] double sceneMs() const { return sceneMs_; }
    /** Total wall ms inside `Renderer::render` (the plan plus the encode and what wraps them), when the stage meters are on. */
    [[nodiscard]] double rendererMs() const { return rendererMs_; }
    // Matrix setup, projection/record refresh (including fused flat-scene matrices), batch packing, remaining.
    [[nodiscard]] const std::array<double, 4>& lastPrepareMs() const { return prepareMs_; }
    // With profiling: wall ms of the GPU-joint prep, the scene prepare and the reflection passes in render().
    [[nodiscard]] const std::array<double, 3>& lastRenderPhaseMs() const { return renderPhaseMs_; }
    // With profiling: the reflection passes' {prepare, encode} wall ms and draw items this frame.
    [[nodiscard]] const std::array<double, 2>& lastReflectionMs() const { return reflectionMs_; }
    [[nodiscard]] std::size_t lastReflectionItems() const { return reflectionItems_; }
    /** three's `renderer.shadowMap.enabled`: off, no light draws or reads a shadow map. */
    bool shadowMapEnabled = false;
    /** three's MRT: the name of the render-target texture this database draws (a material's mrtNode output of that
     *  name is written there), and whether it is the target's first texture (which keeps the material's own output
     *  when the mrt() does not name it). Set once, before the first render: the records resolve it as they are built. */
    std::string mrtName;
    bool mrtPrimary = true;
    /** three's `renderer.autoClear`: false loads the target's colour and depth, except a Color background clears (Background.js forceClear). */
    bool autoClear = true;
    /** three's `renderer.shadowMap.type`: PCFShadowMap (1) or PCFSoftShadowMap (2). */
    int shadowMapType = 1;
    static constexpr std::size_t kMinBatchMembers = 4;
    /** Draws the last render merged by batching: groups made and meshes they absorbed. */
    [[nodiscard]] std::pair<std::size_t, std::size_t> lastBatches() const { return {batchGroups_, batchMembers_}; }
    /** How many projection decisions batching has made (PRD-613): a settled scene makes none per frame. */
    [[nodiscard]] uint64_t batchDecisions() const { return batchDecisions_; }
    [[nodiscard]] uint64_t paletteBuilds() const { return paletteBuilds_; }
    /** Shadow LOD chains built so far on this thread, by every database. */
    [[nodiscard]] uint64_t autoShadowLodBuilds() const { return autoShadowLods_->builds; }
    /** As Renderer::setBetweenUploads, before each automatic shadow mesh is built. */
    std::function<void()> betweenBuilds;

    /** Refreshed texture(object) bindings when `material` has no reflectors, storages, or PMREM source. */
    const std::vector<std::pair<std::string, const Texture*>>* simpleMaterialTextures(const Material& material) {
        const GraphSources& sources = graphSources(material);
        if (!sources.reflectors.empty() || !sources.storages.empty() || sources.texture != nullptr) return nullptr;
        return &sources.textures;
    }

  private:
    friend struct ResidencyTest;
    const std::array<double, 5>& uvDensity(BufferGeometry& geometry, uint32_t& budget);
    void updateResidency(Renderer& renderer, Object3D& scene, Camera& camera);
    struct MapDemand : residency::Demand {
        std::weak_ptr<const Texture> source;
        double distance = 0;
        bool visible = false;
    };
    struct InstanceBounds {
        std::array<uint64_t, 7> key{};
        Sphere sphere;
        double scale = 0;
    };
    std::unordered_map<uint64_t, InstanceBounds> instanceBounds_;
    std::unordered_map<uint64_t, MapDemand> demands_;
    struct MapGrow {
        std::weak_ptr<const Texture> source;
        uint32_t wanted = UINT32_MAX;
        double distance = 0;
        bool visible = false, urgent = false, started = false;
    };
    std::unordered_map<uint64_t, MapGrow> grows_;  // maps that need more levels: the urgent now, the others a few in each frame
    struct WaitingMesh {
        Sphere sphere;
        uint64_t pass = 0;
    };
    std::unordered_map<uint64_t, WaitingMesh> waiting_;  // out of the picture or hidden, with a map too coarse to be seen
    uint64_t residencyPass_ = 0;
    Object3D::SubtreeKey residencyKey_ = Object3D::kNoSubtree;
    std::vector<uint64_t> residencyMeshes_, residencyTouched_, residencyLate_;  // object ids: the walk's order, and draws whose material moved
    struct ResidencyMesh {
        Mesh* mesh = nullptr;
        bool fresh = true;  // read in this scan: it joins the end of the order
        bool late = false;  // moved after this pass measured it, and its maps were whole then
    };
    std::unordered_map<uint64_t, ResidencyMesh> residencyById_;
    struct ResidencyNode {
        uint64_t version = 0, parent = 0;
        std::vector<uint64_t> children;
    };
    std::unordered_map<uint64_t, ResidencyNode> residencyTree_;
    uint64_t residencyScene_ = 0;
    size_t residencyCursor_ = 0;
    Vector3 residencyEye_;
    double residencyProjection_ = 0, residencyStart_ = 0;
    uint64_t residencyCamera_ = 0;
    static inline thread_local int rendering_ = 0;
    // A material's pmremTexture source and reflectors, walked once per material version: the graph
    // roots are kept so a new material at a freed one's address never reads the old answer.
    // Each entry shares the graph's textures and mirror passes, so one no draw asked for leaves by age.
    struct GraphSources {
        uint32_t version = 0;
        std::array<const void*, shader::kMaterialGraphRoots> roots{};  // one per MaterialNodes::pointers()
        const Texture* texture = nullptr;
        // The reflector() reads, by binding name; each owns its mirror pass, as three's ReflectorNode owns
        // its render target. `reflectorViews` carries this frame's view of each pass, refreshed per render.
        std::vector<std::pair<std::string, std::shared_ptr<const void>>> reflectors;
        GraphReflectors reflectorViews;
        std::vector<std::pair<std::string, const Texture*>> textures;  // texture(object) samples
        std::vector<shader::graph::Node> textureNodes;
        std::vector<std::pair<std::string, const BufferAttribute*>> storages;  // storage(attribute) reads
        std::vector<double> rates;  // per texture: how fast its slowest sample moves against the mesh's uv, 0 unknown
        uint64_t seen = 0;  // the prepare that last asked
    };
    std::unordered_map<const Material*, GraphSources> graphSources_;
    const GraphSources& graphSources(const Material& material);
    void vertexColorsOf(const BufferGeometry& geometry, const Material& material, DrawItem& d);
    static void depthBiasOf(const Material& material, DrawItem& d);
    void geometryInputsOf(const BufferGeometry& geometry, DrawItem& d, bool skinned);
    static void sortCenterOf(const BufferGeometry& geometry, DrawItem& d);
    // One mirrored pass per live reflector: its own targets and its own records, so the pass never
    // resizes the frame or churns the frame's draw records. A pass draws no further reflections.
    struct ReflectionPass {
        std::weak_ptr<const void> owner;
        Renderer* renderer = nullptr;  // the main renderer's reflectionRenderer(owner)
        std::unique_ptr<RenderDatabase> database;
        uint64_t lastRenderFrame = 0;
        uint32_t lastWidth = 0;
        uint32_t lastHeight = 0;
    };
    ReflectionPass& reflectionPass(Renderer& renderer, const std::shared_ptr<const Reflector>& reflector);
    /** compileAsync's mirror half: each reflector's pass compiles the scene as its mirror would draw it. */
    void precacheReflections(Renderer& renderer, Object3D& root, Camera& camera, Object3D* targetScene,
                             std::vector<std::shared_ptr<PipelineCompilation>>& compilations);
    std::unordered_map<const void*, ReflectionPass> reflections_;
    /**
     * Starting behind the loading cover, a budgeted precache of what the scene holds hidden. A game that warms only the subtrees it names
     * leaves the rest (a floatplane hidden until its launch) to build in the frame that first shows it; Unreal precaches
     * a primitive when it registers, with no visibility test (UE 5.8.3: Engine/Source/Runtime/Engine/Private/Components/
     * PrimitiveComponent.cpp:5407). A hidden root compiles once, in a database of its own so the frame's records and
     * topology stay untouched, and a scan stops at a time budget and resumes the next frame.
     */
    void precacheHidden(Renderer& renderer, Object3D& scene, Camera& camera);
    std::unique_ptr<RenderDatabase> hiddenPrecache_;
    uint32_t hiddenIdle_ = 0;  // renders since it last had work
    std::unordered_set<uint64_t> hiddenPrecached_;  // object ids already compiled
    Object3D::SubtreeKey hiddenScanKey_ = Object3D::kNoSubtree;
    std::vector<Object3D*> hiddenQueue_;            // what that scan found, last first; valid while the version holds
    uint64_t hiddenScans_ = 0;
    bool skipEmptySets_ = false;                    // render(): past the reveal, a set that stays empty is not projected
    struct ReflectionFilterEntry {
        bool valid = false;
        const void* geometry = nullptr;
        uint64_t revision = 0;
        double minSize = 0.0;
        bool castShadow = false;
        bool keep = false;
    };
    std::unordered_map<uint64_t, ReflectionFilterEntry> reflectionFilterCache_;
    bool reflecting_ = false;
    const Reflector* activeReflector_ = nullptr;
    // Set by the frame's database on a reflection pass: the scene's world matrices are already current.
    std::shared_ptr<GpuJointScene> gpuJoints_;
    bool gpuPreparing_ = false;
    bool compiling_ = false;
    bool matricesFresh_ = false;
    uint64_t worldsFreshSince_ = 0;
    bool ranCallbacks_ = false;  // this prepare ran onBeforeRender hooks, which may have moved objects
    uint64_t matrixWalks_ = 0;
    uint64_t projectVisits_ = 0;
    // Which slots of a large parent hold a child core's AutoBatch draws in a merge: a town keeps thousands of
    // merged sources, and asking each one every frame costs a cache miss. The walk still reads the live children
    // list, and a slot counts only while it holds the same pointer and no batch flag has moved since; the kept
    // pointer is compared, never read.
    struct BatchHiddenChildren {
        uint64_t asOf = ~uint64_t(0);
        std::vector<const Object3D*> slots;
        bool holds(std::size_t i, const Object3D* child) {
            if (const uint64_t now = Object3D::batchHiddenVersion(); asOf != now) {
                asOf = now;
                slots.clear();
            }
            if (i < slots.size() && slots[i] == child) return true;
            if (!child->batchHidden()) return false;
            if (i >= slots.size()) slots.resize(i + 1);
            slots[i] = child;
            return true;
        }
    };
    std::unordered_map<const Object3D*, BatchHiddenChildren> batchHiddenChildren_;
    void renderReflections(Renderer& renderer, Object3D& scene, Camera& camera, std::vector<DrawItem>& items,
                           std::array<double, 4> clear);
    std::shared_ptr<BufferGeometry> backgroundGeometry_;
    shader::StandardMaterial backgroundParams_;
    Material backgroundNodeMaterial_{MaterialType::Basic, true};
    using GeometryKey = std::array<BufferStore*, 4>;
    struct alignas(64) Record {
        uint64_t geometryRevision = 0;
        uint64_t meshId = 0;
        uint64_t cacheId = UINT64_MAX;  // its slot in byId_, cleared when the sweep erases it
        uint64_t seen = 0; // the render it was last projected in
        uint32_t materialVersion = 0;
        uint32_t lastDirtyRevision = 0;
        bool lastDirtyCastShadow = false;
        uint32_t lastDirtyLayers = 0;
        // What refresh()'s material half last wrote: its material's uniform signature and the geometry revision
        // the attribute list was read at. Equal means the draw still reads the same material state (FM1).
        std::size_t materialSignature = 0;
        uint64_t refreshRevision = 0;
        // The frame this caster last moved: one still for a few frames joins the static shadow batch.
        uint64_t lastMovedFrame = 0;
        // 64-bit hash of `matrixWorld` when last tracked; once `worldMoves >= 2` (world transform changed more than
        // once after first tracking), the caster stays a per-caster virtual shadow row so moving bodies never churn
        // the shared static shadow batch, while a one-shot transform edit (`worldMoves == 1`) may still settle back.
        uint64_t trackedWorldHash = 0;
        bool trackedWorldValid = false;
        uint8_t worldMoves = 0;
        // What its world matrix said at `detRevision`/`maxScaleRevision` (`Mesh::revision()`): whether its winding
        // still faces the camera (a mirrored mesh cannot batch) and how wide its scale is (a settled shadow batch
        // reads the widest member). Both are bit math over a matrix that only moves with its revision, so a steady
        // mesh reads neither again. `Record{}` resets them with the rest of the record.
        uint32_t detRevision = 0;
        uint32_t maxScaleRevision = 0;
        double cachedMaxScale = 1.0;
        bool positiveDet = true;
        bool detValid = false;
        bool maxScaleValid = false;
        bool drawable = false, materialized = false;
        bool materialResolved = false;
        bool drewEmpty = false;  // an InstancedMesh whose last projected draw held no instance (skipEmptySets_)
        bool convertedInputs = false;  // a colour or custom attribute is a converted (non-float) copy
        bool dirtyTracked = false;
        bool dirtyGeomChanged = false;
        uint16_t lastDirtyFrame16 = 0;
        // Held, so neither is released while the record's item points into it, and a new one can
        // never take its address and pass for it. The mesh is known by its id, never reused.
        std::shared_ptr<const BufferGeometry> geometry;
        // What it draws from: `geometry`, or the member of its content class a batch draws for all.
        std::shared_ptr<const BufferGeometry> canonical;
        std::shared_ptr<const Material> material;
        // The renderer's resolved program/pipeline/bind groups, reused while the variant is unchanged.
        // On the record, not its draw: a batched mesh's draw is rebuilt every frame but the record is not.
        DrawCache cache;
        GeometryKey buffers{};
        std::shared_ptr<BufferStore> zeroNormals;  // buffers[1] when the geometry has none (see record())
        // A rig's skin attributes, held for the geometry revision as `buffers` are: a setAttribute bumps it.
        const BufferAttribute* skinIndex = nullptr;
        const BufferAttribute* skinWeight = nullptr;
        struct Draw {
            shader::StandardMaterial params;
            // Owned here, pointed at by the draw: a steady frame copies neither, and the record's own storage
            // keeps its address while the record lives (its item points into it).
            shader::MaterialNodes nodes;
            std::vector<DrawItem::CustomAttribute> attributes;
            shadows::ShadowLodChain lodShadowChain;
            // Another callback can replace the geometry's record before this draw is submitted.
            std::shared_ptr<BufferStore> indirectStore;
            DrawItem item;
        };
        std::unique_ptr<Draw> draw; // materialize only actual draws, not every batched member
    };
    void project(Object3D& object, const Camera& camera, std::vector<DrawItem>& items, LightState& lights,
                 bool updateChildren = false, bool force = false, Record* cached = nullptr, bool plainMesh = false,
                 bool lightsOnly = false, const Object3D* excluded = nullptr, bool controlProtectedAncestor = false);
    void collectLight(Object3D& object, const Camera& camera, LightState& lights, bool inScene);
    /** A multi-material mesh (three's material array): each geometry group draws as a mesh of its own, with
     *  the group's slice of the index and `materials[group.materialIndex]`, placed where the mesh is. */
    void projectGroups(const Mesh& mesh, const Camera& camera, std::vector<DrawItem>& items, LightState& lights,
                       const Object3D* excluded);
    void batch(std::vector<DrawItem>& items, Object3D& scene,
               const std::vector<std::pair<double, const DrawItem*>>& ordered);
    std::vector<std::shared_ptr<BufferStore>> batchStores_; // reused frame to frame, one per group
    std::vector<std::shared_ptr<BufferStore>> batchColors_;
    struct BatchStoreCache {
        uint64_t identity = 0;
        uint64_t epoch = ~uint64_t(0);
        uint64_t orderHash = 0;
        uint32_t count = 0;
        bool uniform = false;
        uint64_t frame = 0;  // the prepare that last wrote this slot's rows
    };
    std::vector<BatchStoreCache> batchStoreCaches_;
    struct PaletteVersionCache {
        uint64_t idHash = 0;
        uint64_t version = 1;
        uint32_t writes = ~uint32_t(0);
        uint32_t count = 0;
    };
    std::vector<PaletteVersionCache> paletteVersionCaches_;
    std::vector<std::unique_ptr<shader::StandardMaterial>> batchParams_;  // boxed: a draw's material keeps its address as slots grow
    /** PRD-754: each batch keeps one slot (store, colours, cache, material) while its group lives, whichever groups
     *  are in view, so its buffers and draw key hold across culling. A slot unseen for 600 frames is reused. */
    std::size_t batchSlot(uint64_t identity);
    RenderFeatures features_;
    std::unordered_map<uint64_t, std::size_t> batchSlotOf_;  // RenderFeatures::batchSlotReuse
    std::vector<uint64_t> batchSlotSeen_;
    std::vector<std::size_t> batchSlotFree_;
    std::deque<DrawCache> batchCaches_;  // a deque: a draw keeps its slot's address while later slots grow
    Frustum frustum_;          // this prepare's camera frustum, as three's _frustum
    bool cullExempt_ = false;  // inside a BatchedMesh, which three culls per instance
    struct ShadowFrustum {
        Frustum frustum;
        uint32_t layersMask = 1;
    };
    std::vector<ShadowFrustum> shadowFrustums_;
    // The virtual shadow controls this frame's shadow-casting suns carry: a caster one of them tracks or pins keeps
    // its own shadow row and never joins the settled batch (a caster's AutoLOD chain instead rides with its batch).
    std::vector<const shadows::AtlasControl*> virtualControls_;
    // The same controls, answered once per frame instead of once per projected node: does any of them pin or track
    // a caster (so a node's protection is worth testing at all), and does any carry an AutoLOD chain (so a settled
    // caster looks one up). A scene whose controls are all empty skips both scans on every node.
    bool anyControlPinOrTrack_ = false;
    bool anyControlLods_ = false;
    std::unordered_map<const Light*, DirectLight::Shadow> shadowByLight_;
    /** A light whose shadow has `autoUpdate` off keeps the matrices of its last refresh, by light id. */
    struct RequestedShadow {
        // SpotLight.copy replaces the shadow and clones its camera without changing the light id.
        uint64_t cameraId = 0;
        DirectLight::Shadow shadow;
        Frustum frustum;
    };
    std::unordered_map<uint64_t, RequestedShadow> requestedShadows_;
    /** three's ShadowNode.updateBefore: `build` runs for `autoUpdate`, `needsUpdate` or a first map only. */
    template <class Build>
    DirectLight::Shadow shadowOnPolicy(const Light& light, LightShadow& shadow, uint32_t layersMask, Frustum* frustum, Build&& build);
    bool shadowPointLightActive_ = false;
    bool virtualShadows_ = false;
    // Directional, spot and point lights under `shadowLightsKey_` in walk order, visible or not;
    // rebuilt when an add, remove, attach or destructor under that root moves its subtreeVersion().
    std::vector<Object3D*> shadowLights_;
    Object3D::SubtreeKey shadowLightsKey_ = Object3D::kNoSubtree;
    const std::vector<Object3D*>& lightsUnder(Object3D& root);
    void collectShadowFrustums(Object3D& root, const Camera& mainCamera);
    bool boundingSphereOf(Object3D& object, std::string_view type, Sphere& sphere);
    bool inShadowFrustum(const Object3D& object, const Sphere* sphere);
    bool rigCastsShadow(Object3D& object);
    // A bone whose subtree holds only bones draws nothing and lights nothing: projection stops there (PRD-878). Keyed by
    // the bone's id and subtreeVersion(), which every add, remove, attach and destructor under it moves.
    struct BoneChain { uint64_t id = 0, version = 0, seen = 0; bool bonesOnly = false; };
    std::unordered_map<const Object3D*, BoneChain> boneChains_;
    bool bonesOnly(const Object3D& bone);
    std::vector<std::unique_ptr<SkinnedPalette>> skinnedPalettes_; // dense slots, borrowed by this frame's draws
    Object3D::SubtreeKey paletteHierarchy_ = Object3D::kNoSubtree;
    uint64_t paletteRecords_ = ~uint64_t(0), paletteDecision_ = ~uint64_t(0);
    // core's DECLINE_RESCAN_FRAMES: a settled projection decline re-judges on this cadence, not per
    // frame. Starts at the interval so the first batch always scans.
    static constexpr std::size_t kDeclineRescanFrames = 60;
    std::size_t framesSinceDeclineScan_ = kDeclineRescanFrames;
    uint64_t batchDecisions_ = 0;
    uint64_t paletteBuilds_ = 0;
    projection::Decision batchDecision_;  // the last one, held while the rigs it judged hold
    const Object3D* batchScene_ = nullptr;
    // What the decision read off each rig: geometry, material, flags and lane. The keys are compared, not followed:
    // a rig may be gone.
    using JudgedRig = std::tuple<const void*, const void*, double, uintptr_t>;
    std::unordered_map<const SkinnedMesh*, JudgedRig> batchRigs_;
    std::size_t batchGroups_ = 0, batchMembers_ = 0;

    std::vector<DrawItem> items_;
    std::vector<DrawItem> twoPasses_;
    std::vector<std::vector<std::size_t>> batchGroupsList_;
    std::unordered_map<const SkinnedMesh*, std::size_t> shadowCopies_;  // a batched rig's shadow copy, by rig
    std::unordered_map<std::size_t, std::vector<std::size_t>> candidatesByKey_;
    std::vector<bool> absorbed_;
    std::vector<DrawItem> merged_;
    LightState lights_;
    CameraState cameraState_;

    // Marks a record as projected in this render; `mapSeen_` counts the ones that live in `records_`.
    void markSeen(Record& r) {
        if (r.seen == frame_) return;
        r.seen = frame_;
        const auto at = reinterpret_cast<std::uintptr_t>(&r), first = reinterpret_cast<std::uintptr_t>(flatRecords_.data());
        if (at < first || at >= first + flatRecords_.size() * sizeof(Record)) ++mapSeen_;
    }
    std::size_t mapSeen_ = 0;
    Record& record(const Mesh& mesh, bool materialize = true);
    Record& record(const Mesh& mesh, Record& cached, bool materialize = true);
    DrawItem& refresh(const Mesh& mesh, Record& record);
    void batchMeshes(std::vector<DrawItem>& items);
    void addBatchMesh(const Mesh& mesh, Record& record, bool mainPass, bool shadowCaster,
                      const shadows::ShadowLodChain* lodChain = nullptr);
    struct BatchMember {
        const Mesh* mesh;
        const Material* material;
        double depth;
        uint64_t id;
        int order;
        Record* record;
        bool mainPass = true;
        uint32_t layers = 1;
        bool shadowCaster = false;
    };
    struct MeshGroup {
        GeometryKey geometry;
        std::vector<std::size_t> members;
        const Material* firstMaterial = nullptr;
        bool orderedIds = true;
        bool uniform = false;
        uint32_t dirtyCount = 0;
        uint64_t identity = 0;  // the group's hash and bucket place: the same group every frame it exists
        // The AutoLOD chain every member shares (null when none does), and the widest member scale it is read at:
        // a settled shadow batch draws its whole chain as one row, so the pages need no per-caster lookup.
        const shadows::ShadowLodChain* lodChain = nullptr;
        double lodMaxScale = 0.0;
    };
    std::vector<BatchMember> batchMeshes_;
    std::vector<MeshGroup> meshGroups_;
    std::size_t meshGroupCount_ = 0;
    std::unordered_map<std::size_t, std::vector<std::size_t>> meshCandidates_;
    std::optional<std::size_t> lastMeshGroup_;
    Matrix batchProjView_{};

    // Drawn meshes that carry onBeforeRender, run after projection and before submission.
    struct PendingCallback {
        std::shared_ptr<const Object3D> keep; // a callback may detach it; the call still finds it
        const Mesh* mesh;
        Record* record;
    };
    std::vector<PendingCallback> callbacks_;
    std::unordered_map<const Object3D*, Record> records_;
    std::vector<Record> flatRecords_; // scene-order slots; no per-mesh hash lookup on the flat lane
    std::vector<Record*> slotRecords_; // the scene's plain meshes' records in records_, by scene order
    // records_ entries by object id, so a hierarchy's meshes skip the hash each frame (PRD-610 AC-10).
    // The sweep clears an erased record's slot; ids are never reused, so a slot needs no further check.
    std::vector<Record*> byId_;
    Record* findRecord(const Object3D& object, bool insert);
    const Object3D* slotRoot_ = nullptr; // the object whose children use slotRecords_ while a prepare projects
    std::vector<uint8_t> flatPlainMeshes_;
    bool flatParentIdentity_ = false;
    std::vector<std::size_t> sortScratch_;
    std::vector<uint64_t> depthKeys_;
    std::vector<uint32_t> floatKeys_;
    std::vector<std::string> diagnostics_;
    std::vector<DirtyPrimitive> dirtyPrimitives_;
    bool trackDirtyBounds_ = false;
    uint64_t topologyVersion_ = 0;
    uint64_t topologyLayoutHash_ = 0;
    std::size_t topologyLayoutCount_ = 0;
    struct InstanceDirtyState {
        uint64_t matWrites = 0, matEpoch = 0, colWrites = 0, colEpoch = 0;
        uint32_t count = 0;
        bool valid = false;
    };
    std::vector<Box3> trackedBoundsById_;
    std::vector<InstanceDirtyState> trackedInstancesById_;
    std::vector<std::pair<uint64_t, Box3>> trackedOverflowBounds_;
    std::vector<std::pair<uint64_t, InstanceDirtyState>> trackedOverflowInstances_;
    void trackDirty(const Mesh& mesh, Record& r, std::string_view type, bool shadowCaster);
    Box3 removeTrackedState(const Record& r);
    uint64_t rebuilds_ = 0;
    uint64_t recordLookups_ = 0, recordSweeps_ = 0, sphereMeasures_ = 0;
    // A float32 copy per attribute. The source is held weakly: a freed store (or one whose address a
    // new store took) reads as expired, so a stale copy is never served and a dead entry can be swept.
    struct Converted {
        std::shared_ptr<BufferStore> store;
        uint32_t version = 0;
        std::weak_ptr<BufferStore> source;
    };
    std::unordered_map<const BufferAttribute*, Converted> converted_;
    std::size_t convertedSweepAt_ = 64;
    // Consecutive packed spans can share the same immutable (0,1,0) fallback.
    std::weak_ptr<BufferStore> lastFallbackNormals_;

    struct AutoShadowLodEntry {
        std::weak_ptr<const BufferGeometry> owner;
        uint64_t revision = 0;
        uint32_t indexVersion = 0;
        uint32_t posVersion = 0;
        uint32_t skinIndexVersion = 0;
        uint32_t skinWeightVersion = 0;
        uint32_t edits = 0;  // changes seen after the first build
        shadows::ShadowLodChain chain;
    };
    struct AutoShadowLods {
        // A rigid draw and a skinned one of the same geometry need different chains: [0] and [1].
        std::unordered_map<const BufferGeometry*, std::array<AutoShadowLodEntry, 2>> entries;
        std::size_t sweepAt = 64;
        uint64_t builds = 0;
    };
    /** One cache for every database of the thread: a chain simplifies a whole mesh and depends on nothing but the mesh. */
    static const std::shared_ptr<AutoShadowLods>& sharedShadowLods();
    std::shared_ptr<AutoShadowLods> autoShadowLods_ = sharedShadowLods();
    const shadows::ShadowLodChain* autoShadowLodFor(const std::shared_ptr<const BufferGeometry>& geometry,
                                                    const BufferAttribute* skinIndex,
                                                    const BufferAttribute* skinWeight);
    BufferStore* floatStore(const BufferGeometry& g, const char* name);
    BufferStore* floatStore(const BufferAttribute& attribute);
    uint64_t frame_ = 0;
    std::size_t previousDrawCount_ = 0;
    std::array<double, 3> renderPhaseMs_{};
    double sceneMs_ = 0;
    double rendererMs_ = 0;
    std::array<double, 2> reflectionMs_{};
    std::size_t reflectionItems_ = 0;
    std::array<double, 4> prepareMs_{};
    std::vector<std::pair<uint64_t, DirectLight>> direct_; // this render's direct lights with their ids
    uint64_t variantStamps_ = 0;  // DrawItem::variantStamp
    uint64_t prepareId_ = 0;     // unique across databases: stamps Skeleton::renderedBy
    uint64_t freshPrepare_ = 0;  // a reflection: the main pass's prepare, whose skeletons are still current
    int hemisphere_ = 0;
};

/**
 * compileAsync in parts, for a page that a person uses meanwhile: one call for a whole scene builds every shader in one
 * task, and the page answers no click for over a second. Each step compiles units of at most 48 nodes until its time is
 * spent, and the last one compiles the root as a whole for what no unit holds (its background, a batch across units).
 */
class CompileParts {
  public:
    /** Compiles for `budgetMs`, one unit at least, and adds the pipelines to `out`. True once all of `root` is compiled. */
    bool step(Renderer& renderer, Object3D& root, Camera& camera, Object3D* targetScene, WGPUTextureFormat outputFormat,
              double budgetMs, std::vector<std::shared_ptr<PipelineCompilation>>& out);
    /** The database the units compile in: the caller sets its shadow map, and reads `diagnostics` after a step. */
    RenderDatabase database;
    std::vector<std::string> diagnostics;

  private:
    std::unordered_set<uint64_t> done_;                  // object ids
    std::vector<Object3D*> units_;                       // what the last scan found, last first; valid while the key holds
    Object3D::SubtreeKey key_ = Object3D::kNoSubtree;
};

} // namespace tn::engine
