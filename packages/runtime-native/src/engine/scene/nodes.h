#pragma once

// Scene, Group and Mesh, ported from three@0.185.1 src/scenes/Scene.js, src/objects/Group.js and
// src/objects/Mesh.js.
//
// Not ported: toJSON and clone. Background Color and Texture have separate typed slots; bindings
// expose them as three's single background property.

#include <memory>
#include <optional>
#include <map>
#include <vector>
#include <string_view>

#include "engine/foundation/math/Color.h"
#include "engine/foundation/math/Matrix.h"
#include "engine/scene/geometry.h"
#include "engine/scene/object3d.h"
#include "engine/shader/graph/graph.h"

namespace tn::engine {

class Plane;
class BufferGeometry;
class Material;
class Texture;

/** three's Fog / FogExp2 parameters. The shader reads -positionView.z, never radial distance. */
class Fog {
public:
    explicit Fog(Color color = Color(1, 1, 1), double near = 1, double far = 1000)
        : color(color), near(near), far(far) {}
    virtual ~Fog() = default;
    virtual bool exponential() const { return false; }
    Color color;
    std::string name;
    double near = 1, far = 1000, density = 0.00025;
};
class FogExp2 : public Fog {
public:
    explicit FogExp2(Color color = Color(1, 1, 1), double density = 0.00025) : Fog(color) { this->density = density; }
    bool exponential() const override { return true; }
};

/** three's Scene: an Object3D root plus what the renderer reads about the whole frame. */
class Scene : public Object3D {
  public:
    [[nodiscard]] std::string_view type() const override { return "Scene"; }

    std::shared_ptr<Color> background; // color alternative; bindings clear the other slot
    std::shared_ptr<Texture> environment;
    std::shared_ptr<Texture> backgroundTexture;
    std::shared_ptr<Fog> fog;
    /** three's `scene.fogNode`: vec4(color, factor), applied to every fogged material in place of `fog`. */
    shader::graph::Node fogNode;
    /** Per-pixel sky colour; takes precedence over the Color/Texture background. */
    shader::graph::Node backgroundNode;
    void* overrideMaterial = nullptr;

    double backgroundBlurriness = 0;
    double backgroundIntensity = 1;
    Euler backgroundRotation;
    double environmentIntensity = 1;
    Euler environmentRotation;

    /** three's copy fields; resources remain shared until their clone paths are ported. */
    Scene& copy(const Scene& source);
};

/** three's Group: an Object3D with no members, so a name reads better than `new Object3D()`. */
class Group : public Object3D {
  public:
    [[nodiscard]] std::string_view type() const override { return "Group"; }
};

/** r188 ClippingGroup inherits Group.copy. Existing settings survive copy and clones start fresh. */
class ClippingGroup : public Group {
  public:
    [[nodiscard]] std::string_view type() const override { return "ClippingGroup"; }
    bool enabled = true;
    bool clipIntersection = false;
    bool clipShadows = false;
    std::vector<std::shared_ptr<Plane>> clippingPlanes;
};

/** three/webgpu's BundleGroup state. The renderer still traverses the group normally. */
class BundleGroup : public Group {
  public:
    BundleGroup() { isStatic = true; }
    [[nodiscard]] std::string_view type() const override { return "BundleGroup"; }
    double version = 0;
    void needsUpdate(bool dirty);
};

/** three's Mesh: an Object3D that also carries a geometry and a material. */
class Mesh : public Object3D {
  public:
    Mesh() = default;
    Mesh(std::shared_ptr<BufferGeometry> geometry, std::shared_ptr<Material> material)
        : geometry(std::move(geometry)), material(std::move(material)) {
        updateMorphTargets();
    }

    /** three's updateMorphTargets: one zero influence per morph target the geometry carries. */
    virtual void updateMorphTargets();
    bool materialArray = false;
    // A plain Object3D source lacks these fields. Preserve undefined separately from explicit null.
    bool missingGeometry = false, missingMaterial = false, missingCount = false, hasInfluences = false;
    std::optional<std::map<std::string, size_t>> morphTargetDictionary;
    uint64_t dictionaryRevision = 0;
    /** three r185's Mesh.count: one draw for a plain mesh, overridden by InstancedMesh/Sprite instance counts. */
    double count = 1;
    std::vector<double> morphTargetInfluences;
    virtual Vector3& getVertexPosition(uint64_t index, Vector3& target) const;
    /** three r188's getVertexAttribute('normal'): the stored normal with morphs (and a SkinnedMesh's bones) applied. */
    virtual Vector3& getVertexNormal(uint64_t index, Vector3& target) const;
    /** Whether getVertexPosition moves stored positions past morphs (a SkinnedMesh's bones); raycast then
     *  tests every triangle, since a triangle tree built from stored positions would cull posed ones. */
    [[nodiscard]] virtual bool posesVertices() const { return false; }
    bool raycast(const Raycaster& raycaster, std::vector<Intersection>& intersects) override;

    [[nodiscard]] std::string_view type() const override { return "Mesh"; }

    // Shared, as a three Mesh references its geometry and material: the mesh keeps them alive while
    // it draws them.
    std::shared_ptr<BufferGeometry> geometry;
    std::shared_ptr<Material> material;
    /**
     * three's material ARRAY: group `materialIndex` of the geometry draws with `materials[materialIndex]`.
     * Set, it replaces `material` (null); the render database draws one `groupMeshes` entry per group.
     */
    std::vector<std::shared_ptr<Material>> materials;
    /** The render database's per-group draws of a multi-material mesh; they live and die with the mesh. */
    mutable std::vector<std::shared_ptr<Mesh>> groupMeshes;

  protected:
    friend class Box3;
    virtual const Box3& cachedBounds();

  private:
    mutable bool raycastSphereValid_ = false;
    mutable bool raycastInvValid_ = false;
    mutable std::array<double, 16> raycastWorld_{};
    mutable const BufferGeometry* raycastGeo_ = nullptr;
    mutable Vector3 raycastLocalCenter_{};
    mutable double raycastLocalRadius_ = -1.0;
    mutable Sphere raycastWorldSphere_{};
    mutable Matrix4 raycastWorldInv_{};
};

/** three's Line: its geometry's vertices drawn as one connected line strip, unlit. */
class Line : public Mesh {
public:
    using Mesh::Mesh;
    [[nodiscard]] std::string_view type() const override { return "Line"; }
    /** three's LineSegments draws each vertex pair as its own segment (a line list). */
    [[nodiscard]] virtual bool segments() const { return false; }
    /** three's LineLoop closes the last vertex back to the first in raycast. */
    [[nodiscard]] virtual bool loop() const { return false; }
    virtual Line& computeLineDistances();
    /** three's Line.raycast: each segment within the raycaster's line threshold of the ray. */
    bool raycast(const Raycaster& caster, std::vector<Intersection>& hits) override;
};

/** three's LineSegments: vertex pairs drawn as separate segments. */
class LineSegments final : public Line {
public:
    using Line::Line;
    [[nodiscard]] std::string_view type() const override { return "LineSegments"; }
    [[nodiscard]] bool segments() const override { return true; }
    LineSegments& computeLineDistances() override;
};

/**
 * three's LineLoop: a Line that closes back to its first vertex. three's WebGPU backend draws it as the same
 * open line strip a Line is (WebGPUUtils.getPrimitiveTopology has no loop case), so the engine does too.
 */
class LineLoop final : public Line {
public:
    using Line::Line;
    [[nodiscard]] std::string_view type() const override { return "LineLoop"; }
    [[nodiscard]] bool loop() const override { return true; }
};

/**
 * three's Points: its geometry's `position` vertices drawn as one-pixel points (point-list)
 * through the unlit basic program (PRD-871). WebGPU rasterizes a point primitive at 1 px, so
 * `PointsMaterial.size` and `sizeAttenuation` move no pixel here, exactly as upstream's WebGPU
 * backend (three's PointsNodeMaterial.js:21-33: "WebGPU only supports point primitives with a
 * pixel size of 1"). A sized point cloud is a Sprite with a PointsNodeMaterial upstream; the
 * engine draws that through the same sprite path it already had.
 */
class Points final : public Mesh {
public:
    using Mesh::Mesh;
    [[nodiscard]] std::string_view type() const override { return "Points"; }
    /** three's Points.raycast: each vertex within the raycaster's points threshold of the ray. */
    bool raycast(const Raycaster& caster, std::vector<Intersection>& hits) override;
};

/** three's Sprite: a view-aligned quad; count supports GPUParticles3D's instanced sprites. */
class Sprite : public Mesh {
public:
    explicit Sprite(std::shared_ptr<Material> material = {});
    [[nodiscard]] std::string_view type() const override { return "Sprite"; }
    bool raycast(const Raycaster& caster, std::vector<Intersection>& hits) override;
    Matrix4 modelViewMatrix;
    Vector2 center{0.5, 0.5};
    uint32_t count = 1;
};

/**
 * three's InstancedMesh: one geometry and material drawn `count` times, each through its own matrix
 * and, once `setColorAt` has made the attribute, its own colour. Like three, the instance arrays are
 * float32, every matrix starts as the identity, and a write through `setMatrixAt`/`setColorAt` reaches
 * the GPU when the attribute's `setNeedsUpdate()` (three's `needsUpdate = true`) is called.
 */
class InstancedMesh : public Mesh {
  public:
    void updateMorphTargets() override;
    void dispose(bool (*listenerFailed)() = nullptr);
    InstancedMesh(std::shared_ptr<BufferGeometry> geometry, std::shared_ptr<Material> material, uint32_t count);

    [[nodiscard]] std::string_view type() const override { return "InstancedMesh"; }

    InstancedMesh& setMatrixAt(uint32_t index, const Matrix4& matrix);
    Matrix4& getMatrixAt(uint32_t index, Matrix4& target) const;
    InstancedMesh& setColorAt(uint32_t index, const Color& color);
    Color& getColorAt(uint32_t index, Color& target) const;

    /** three's `Mesh.boundingSphere`, which InstancedMesh computes over its instances, not the geometry. */
    std::shared_ptr<Sphere> boundingSphere;
    std::shared_ptr<Box3> boundingBox;
    void computeBoundingBox();
    /** three's `InstancedMesh.computeBoundingSphere`: the union of every drawn instance's own sphere. */
    void computeBoundingSphere();
    bool raycast(const Raycaster& raycaster, std::vector<Intersection>& intersects) override;

    std::shared_ptr<BufferAttribute> instanceMatrix; // 16 floats per instance
    std::shared_ptr<BufferAttribute> instanceColor;  // 3 floats per instance; null until setColorAt
    uint32_t count;                                  // how many instances draw (at most the capacity)

    // Owned-engine LOD shadow proxy: when attachInstancedLod splits an InstancedMesh into
    // camera-distance spatial/LOD children, the children suppress shadow casting (`lodShadowSuppressed`)
    // while the parent carrier casts one unified shadow from `lodShadowGeometry` and its true `instanceMatrix`.
    std::shared_ptr<BufferGeometry> lodShadowGeometry;
    std::vector<std::shared_ptr<BufferGeometry>> lodShadowRungs;
    std::vector<double> lodShadowErrors;
    double lodShadowMaxScale = 0.0;
    bool lodShadowSuppressed = false;

  protected:
    const Box3& cachedBounds() override;
};

/**
 * three's BatchedMesh: geometries added once (copied, as three copies them into its own buffers) and
 * instances of them, each with its own matrix, colour and visibility. The engine draws each geometry's
 * visible instances as one instanced draw (`drawBatches`), so nothing is merged into one vertex buffer.
 * ponytail: three's per-instance frustum culling and sorting save draws; the engine draws every visible
 * instance, which gives the same frame.
 */
class BatchedMesh : public Mesh {
  public:
    BatchedMesh(std::optional<uint32_t> maxInstanceCount, uint32_t maxVertexCount, uint32_t maxIndexCount,
                std::shared_ptr<Material> material);

    [[nodiscard]] std::string_view type() const override { return "BatchedMesh"; }
    bool raycast(const Raycaster& caster, std::vector<Intersection>& hits) override;

    std::shared_ptr<Box3> boundingBox;
    std::shared_ptr<Sphere> boundingSphere;
    void computeBoundingBox();
    void computeBoundingSphere();

    /** three's addGeometry: the geometry's id; refuses a geometry past the reserved buffer sizes. */
    uint32_t addGeometry(const BufferGeometry& geometry, int64_t reservedVertexCount = -1,
                         int64_t reservedIndexCount = -1);
    /** three's addInstance: an identity-matrix, white, visible instance of `geometryId`, a freed id first. */
    uint32_t addInstance(uint32_t geometryId);
    [[nodiscard]] uint32_t getGeometryIdAt(uint32_t instanceId) const;
    BatchedMesh& deleteGeometry(uint32_t geometryId);
    BatchedMesh& optimize();
    void deleteInstance(uint32_t instanceId);
    BatchedMesh& setMatrixAt(uint32_t instanceId, const Matrix4& matrix);
    Matrix4& getMatrixAt(uint32_t instanceId, Matrix4& target) const;
    BatchedMesh& setColorAt(uint32_t instanceId, const Color& color);
    Color& getColorAt(uint32_t instanceId, Color& target) const;
    BatchedMesh& setVisibleAt(uint32_t instanceId, bool visible);
    [[nodiscard]] bool getVisibleAt(uint32_t instanceId) const;
    /** three's instanceCount: the active instances. */
    [[nodiscard]] uint32_t instanceCount() const;

    /** three's BatchedMesh.copy: adopt the source capacities, layout, geometries, instances and flags. */
    void copyBatch(const BatchedMesh& source);
    bool dispose(bool (*listenerFailed)() = nullptr);

    /** The per-geometry instanced meshes the renderer draws, rebuilt after an instance changed. */
    const std::vector<std::shared_ptr<InstancedMesh>>& drawBatches(bool prepareBounds = false);

    std::optional<uint32_t> maxInstanceCount;
    uint32_t maxVertexCount, maxIndexCount;
    bool perObjectFrustumCulled = true;
    bool sortObjects = true;

  private:
    struct Instance {
        uint32_t geometry = 0;
        Matrix4 matrix;
        Color color{1, 1, 1};
        bool visible = true;
        bool active = true;
    };
    Instance& instance(uint32_t instanceId);
    [[nodiscard]] const Instance& instance(uint32_t instanceId) const;

    struct GeometrySlot {
        std::shared_ptr<BufferGeometry> data;
        uint32_t reservedVertices, reservedIndices;
        bool active = true;
        uint64_t vertexStart = 0, indexStart = 0;
    };
    [[nodiscard]] BufferGeometry& checkedGeometry(uint32_t id) const;
    std::vector<GeometrySlot> geometries_;
    uint64_t packedId_ = 0, packedRevision_ = 0;
    void refreshViews();
    std::vector<uint32_t> freeGeometries_;
    struct BatchAttribute {
        std::string name;
        int itemSize;
        bool normalized;
    };
    std::vector<BatchAttribute> layout_;
    bool indexed_ = false;
    std::vector<Instance> instances_;
    std::vector<uint32_t> freeInstances_;
    uint64_t nextVertex_ = 0, nextIndex_ = 0;
    bool colored_ = false, dirty_ = true, disposed_ = false;
    std::vector<std::shared_ptr<InstancedMesh>> batches_;
};

} // namespace tn::engine
