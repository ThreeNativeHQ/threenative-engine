// PRD-514 phase 1: the render database draws the native scene graph. `lit_scene` builds the
// lit-render fixture as a scene (SphereGeometry, MeshStandardMaterial, DirectionalLight,
// HemisphereLight, PerspectiveCamera) and renders it with renderer.render(scene, camera)'s native
// path, against the browser's golden frame. `invalidation` checks that records follow revisions only.

#include "check.h"
#include "engine/animation/property_binding.h"
#include "engine/foundation/flags.h"
#include "engine/foundation/job_pool.h"
#include "engine/foundation/waste_counters.h"
#include "engine/animation/mixer.h"
#include "engine/animation/skinning/skeleton.h"
#include "engine/renderer/post/traa.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/shadows/shadow_lod_auto.h"
#include "engine/renderer/shadows/virtual/atlas.h"
#include "engine/renderer/shadows/lamp_resolution.h"
#include "engine/renderer/reflector.h"
#include "engine/renderer/projection/instanced_batch.h"
#include "engine/renderer/render_target_pass.h"
#include "engine/shader/graph/graph.h"
#include "engine/renderer/projection/plan.h"
#include "engine/shader/package.h"
#include "engine/shader/graph/post_effects.h"
#include "engine/player/skinned_crowd.h"
#include "engine/scene/geometries.h"
#include "engine/scene/raycaster.h"
#include "mystral/webgpu/context.h"
#include "mystral/webgpu_compat.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <cmath>
#include <chrono>
#include <cstring>
#include <functional>
#include <limits>
#include <map>
#include <cstdlib>
#include <cmath>
#include <cstdio>
#include <numeric>
#include <set>
#include <string>
#include <thread>

#ifdef _WIN32
#include <io.h>
#else
#include <unistd.h>
#endif

extern "C" unsigned char* stbi_load(const char* filename, int* x, int* y, int* comp, int req_comp);
extern "C" void stbi_image_free(void* data);

using namespace tn::engine;

namespace {

// Restores one environment flag when the case or block leaves it, so a per-frame lever test never leaks.
struct RestoreEnv {
    std::string name;
    std::string prior;
    bool had = false;
    RestoreEnv(const char* key, const char* value) : name(key) {
        if (const char* current = std::getenv(key)) { prior = current; had = true; }
        setenv(key, value, 1);
    }
    ~RestoreEnv() {
        if (had) setenv(name.c_str(), prior.c_str(), 1);
        else unsetenv(name.c_str());
    }
    RestoreEnv(const RestoreEnv&) = delete;
    RestoreEnv& operator=(const RestoreEnv&) = delete;
};

// Palette storage follows resource/hierarchy versions, not a frame or a pose.
void paletteLifetime() {
    Scene scene;
    PerspectiveCamera camera;
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<SkinnedMesh>> rigs;
    std::vector<std::shared_ptr<Bone>> bones;
    for (int i = 0; i < 32; ++i) {
        auto bone = std::make_shared<Bone>();
        auto rig = std::make_shared<SkinnedMesh>(geometry, material);
        rig->frustumCulled = false;
        scene.add(*bone);
        scene.add(*rig);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
        rigs.push_back(rig);
        bones.push_back(bone);
    }
    RenderDatabase database;
    LightState lights;
    const auto prepare = [&] { database.prepare(scene, camera, lights); };
    prepare();
    CHECK(database.lastBatches().second == rigs.size());
    const auto first = database.paletteBuilds();
    CHECK(first > 0);
    for (int i = 0; i < 3; ++i) prepare();
    CHECK(database.paletteBuilds() == first);
    const auto changed = [&] {
        const auto before = database.paletteBuilds();
        prepare();
        CHECK(database.paletteBuilds() > before);
    };
    scene.remove(*rigs.back());
    changed();
    scene.add(*rigs.back());
    changed();
    rigs.back()->material = material->clone();
    changed();
    rigs.back()->geometry = geometry->clone();
    changed();
    // Culling/reordering may change dense slots without a hierarchy write.
    rigs[0]->setVisible(false);
    prepare();
    rigs[0]->setVisible(true);
    camera.position.z = -20;
    prepare();
    // The upload compares versions, not bytes. A scene that gains and loses an object every frame makes its palettes
    // new every frame, and a moved pose must still read as a new version (a busy battle froze its crowd).
    Object3D spark;
    std::vector<float> bytes;
    uint64_t version = 0;
    for (int frame = 0; frame < 6; ++frame) {
        if (frame % 2) scene.remove(spark);
        else scene.add(spark);
        for (auto& bone : bones) bone->position.x += 0.25;
        prepare();
        const auto batch = std::find_if(database.drawn().begin(), database.drawn().end(),
                                        [](const DrawItem& item) { return item.boneMatrices && item.boneStride; });
        CHECK(batch != database.drawn().end());
        if (batch == database.drawn().end()) break;
        CHECK(*batch->boneMatrices != bytes);
        CHECK(batch->boneVersion != version);
        bytes = *batch->boneMatrices;
        version = batch->boneVersion;
    }
    scene.remove(spark);
    CHECK(database.diagnostics().empty());
}

// CPU-only proof of the exact palette/instance records used by all render passes.
void rigRelativePreparation() {
    Scene scene;
    scene.enableTrackedTransform();
    DirectionalLight sun;
    sun.position.set(10, 20, 20);
    sun.setCastShadow(true);
    scene.add(sun);
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex",
                           BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i)
        weights[i * 4] = 1;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Object3D>> roots;
    std::vector<std::shared_ptr<SkinnedMesh>> rigs;
    std::vector<std::shared_ptr<Bone>> bones, tips;
    for (int i = 0; i < 8; ++i) {
        auto root = std::make_shared<Object3D>();
        auto rig = std::make_shared<SkinnedMesh>(geometry, material);
        auto bone = std::make_shared<Bone>();
        auto tip = std::make_shared<Bone>();
        tip->enableTrackedTransform();
        bone->add(*tip);
        tip->position.y = 0.4;
        root->enableTrackedTransform();
        rig->enableTrackedTransform();
        bone->enableTrackedTransform();
        rig->frustumCulled = false;
        rig->setCastShadow(true);
        rig->position.set(0.2, -0.1, 0.3);
        root->add(*rig);
        root->add(*bone);
        scene.add(*root);
        root->updateMatrixWorld(true);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone, tip}));
        root->position.set(i * 3 + 2, i * 0.2, -i);
        root->rotation.set(0.2, i * 0.1 + 0.3, -0.15);
        root->scale.setScalar(1.4);
        bone->position.set(0.3, 0.8, -0.2);
        bone->rotation.set(0.1, 0.2, 0.4);
        roots.push_back(root);
        rigs.push_back(rig);
        bones.push_back(bone);
        tips.push_back(tip);
    }
    PerspectiveCamera mainCamera, reflectedCamera;
    mainCamera.position.set(10, 8, 40);
    mainCamera.lookAt(10, 0, 0);
    reflectedCamera.position.set(10, -8, 40);
    reflectedCamera.lookAt(10, 0, 0);
    RenderDatabase mainDatabase, reflectedDatabase;
    mainDatabase.shadowMapEnabled = reflectedDatabase.shadowMapEnabled = true;
    LightState lights;
    for (int frame = 0; frame < 3; ++frame) {
        // A legacy slot can share the same draw with relative slots without applying placement twice.
        if (frame == 2) {  // a root that is no similarity, under a rig whose own scale makes it one: a world slot
            roots[0]->scale.set(1.4, 2.8, 1.4);
            rigs[0]->scale.set(1, 0.5, 1);
        }
        bones[0]->rotation.z = double(bones[0]->rotation.z) + 0.17;
        roots[0]->position.x += 0.7;
        for (int pass = 0; pass < 2; ++pass) {
            auto& database = pass ? reflectedDatabase : mainDatabase;
            auto& camera = pass ? reflectedCamera : mainCamera;
            const auto& draws = database.prepare(scene, camera, lights);
            CHECK(draws.size() == 1);
            if (draws.size() != 1)
                continue;
            const DrawItem& draw = draws.front();
            CHECK(draw.instanceCount == rigs.size() && draw.boneStride == 2);
            CHECK(draw.castShadow && draw.mainPass);
            for (int k = 0; k < 16; ++k) {
                const double identity = k % 5 == 0 ? 1 : 0;
                CHECK(draw.matrixWorld[k] == identity);
                CHECK(draw.bindMatrix[k] == identity && draw.bindMatrixInverse[k] == identity);
            }
            if (!draw.instanceMatrices || !draw.boneMatrices)
                continue;
            const auto* instances = reinterpret_cast<const float*>(draw.instanceMatrices->data());
            std::vector<bool> seen(rigs.size(), false);
            for (std::size_t slot = 0; slot < rigs.size(); ++slot) {
                Matrix4 placement;
                for (int k = 0; k < 16; ++k)
                    placement.elements[k] = instances[slot * 16 + k];
                std::size_t rigIndex = rigs.size();
                for (std::size_t i = 0; i < roots.size(); ++i)
                    if (std::abs(placement.elements[12] - roots[i]->matrixWorld.elements[12]) < 1e-5)
                        rigIndex = i;
                if (frame == 2 && placement.elements[12] == 0)
                    rigIndex = 0;
                CHECK(rigIndex < rigs.size());
                if (rigIndex == rigs.size())
                    continue;
                CHECK(!seen[rigIndex]);
                seen[rigIndex] = true;
                SkinnedPalette eager(2, 1, false);
                eager.write(*eager.claim(rigs[rigIndex].get()), *rigs[rigIndex], false);
                for (std::size_t bone = 0; bone < 2; ++bone) {
                    float world[16];
                    multiplyAffine(placement.elements.data(), 0, draw.boneMatrices->data(), slot * 32 + bone * 16,
                                   world, 0);
                    for (int k = 0; k < 16; ++k)
                        CHECK(std::abs(world[k] - eager.palette()[bone * 16 + k]) < 1e-5);
                    // Skinning applies its linear matrix to normals; instances use inverse transpose.
                    Matrix3 normalMatrix;
                    normalMatrix.getNormalMatrix(placement);
                    Vector3 normal(0.3, 0.7, -0.2), expected;
                    const auto* p = draw.boneMatrices->data() + slot * 32 + bone * 16;
                    expected
                        .set(world[0] * normal.x + world[4] * normal.y + world[8] * normal.z,
                             world[1] * normal.x + world[5] * normal.y + world[9] * normal.z,
                             world[2] * normal.x + world[6] * normal.y + world[10] * normal.z)
                        .normalize();
                    normal
                        .set(p[0] * 0.3 + p[4] * 0.7 - p[8] * 0.2, p[1] * 0.3 + p[5] * 0.7 - p[9] * 0.2,
                             p[2] * 0.3 + p[6] * 0.7 - p[10] * 0.2)
                        .applyMatrix3(normalMatrix)
                        .normalize();
                    CHECK(normal.distanceTo(expected) < 1e-6);
                }
            }
            for (bool found : seen)
                CHECK(found);
        }
    }
    const auto fallback = [&](int index) {
        scene.updateMatrixWorld(true);
        auto& rig = *rigs[index];
        rig.skeleton->update();
        SkinnedPalette expected(2, 1, false), actual(2, 1, false);
        expected.write(*expected.claim(&rig), rig, false);
        CHECK(actual.writeRelative(*actual.claim(&rig), rig) == nullptr);
        CHECK(actual.matrices() == expected.matrices());
    };
    fallback(0); // a non-uniform root
    rigs[1]->attached = false;
    fallback(1);
    rigs[1]->attached = true;
    roots[3]->scale.set(1, 2, 1);
    rigs[3]->scale.set(1, 0.5, 1);
    fallback(3);
    roots[4]->scale.set(-1, 1, 1);
    rigs[4]->scale.set(-1, 1, 1);
    fallback(4);
    roots[5]->scale.setScalar(0);
    fallback(5);
    scene.add(*tips[6]);
    fallback(6); // unrelated bones share only the Scene, never a rig root
    roots[7]->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [](const RenderCallbackArgs&, std::string&) { return true; });
    fallback(7);
    roots[7]->onBeforeRender.reset();
    material->nodeMaterial = true;  // a node material that sets no node draws its plain program (PRD-878)
    {
        scene.updateMatrixWorld(true);
        rigs[7]->skeleton->update();
        SkinnedPalette admitted(2, 1, false);
        CHECK(admitted.writeRelative(*admitted.claim(rigs[7].get()), *rigs[7]) == roots[7].get());
    }
    material->nodeMaterial = false;
    scene.updateMatrixWorld(true);
    rigs[7]->bindMatrixInverse.identity();
    SkinnedPalette staleBind(2, 1, false), original(2, 1, false);
    original.write(*original.claim(rigs[7].get()), *rigs[7], false);
    CHECK(staleBind.writeRelative(*staleBind.claim(rigs[7].get()), *rigs[7]) == nullptr);
    CHECK(staleBind.matrices() == original.matrices());
}

// PRD-617: a material ARRAY draws one group per material, as three does. A Mesh(box, [m0..m5]) is six draws
// of two triangles each, in its group's colour; meshes sharing the geometry and materials batch per group.
void multiMaterialGroups() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    DirectionalLight sun;
    sun.position.set(10, 20, 20);
    sun.setCastShadow(true);
    scene.add(sun);
    camera.position.set(0, 0, 12);
    camera.lookAt(0, 0, 0);
    const auto geometry = makeBoxGeometry();
    CHECK(geometry->groups.size() == 6);
    std::vector<std::shared_ptr<Material>> materials;
    for (int i = 0; i < 6; ++i) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setRGB(double(i + 1) / 8, 0.25, 0.5);
        materials.push_back(material);
    }
    auto mesh = std::make_shared<Mesh>(geometry, nullptr);
    mesh->materials = materials;
    mesh->setCastShadow(true);
    scene.add(*mesh);
    auto items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 6);
    for (std::size_t i = 0; i < items.size() && i < 6; ++i) {
        CHECK(items[i].indices != nullptr && items[i].indices->count() == 6);
        CHECK(items[i].castShadow);
    }
    std::vector<double> reds;
    for (const DrawItem& item : items) reds.push_back(item.material->color[0]);
    std::sort(reds.begin(), reds.end());
    for (int i = 0; i < 6 && i < int(reds.size()); ++i) CHECK(std::abs(reds[i] - double(i + 1) / 8) < 1e-9);

    // A group whose material slot is missing draws nothing, as in three.
    mesh->materials.resize(3);
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 3);

    // A moved mesh moves every group; the views are shared, not rebuilt.
    mesh->materials = materials;
    mesh->position.set(2, 0, 0);
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 6);
    for (const DrawItem& item : items) CHECK(item.matrixWorld[12] == 2);

    // Four meshes sharing the geometry and materials batch per group: six instanced draws.
    std::vector<std::shared_ptr<Mesh>> crowd;
    for (int i = 0; i < 4; ++i) {
        auto member = std::make_shared<Mesh>(geometry, nullptr);
        member->materials = materials;
        member->position.set(-3 + i, 1, 0);
        scene.add(*member);
        crowd.push_back(member);
    }
    scene.remove(*mesh);
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 6);
    for (const DrawItem& item : items) CHECK(item.instanceCount == 4);
    // A batched group draws its own slice only: the crowd's triangles are the boxes' triangles, no more.
    uint64_t triangles = 0;
    for (const DrawItem& item : items) triangles += uint64_t{item.instanceCount} * (item.indices->count() / 3);
    CHECK(triangles == 4 * 12);
}

// Forty copies that each built their own box draw as one instanced item from one copy's buffers;
// copies with different data at the same vertex count do not; a copy whose data moves leaves.
// procedural-animals' DQS skin reads skinIndex/skinWeight with TSL attribute() on a plain Mesh: there they are
// ordinary attributes (float copies), not the skin path, which only a SkinnedMesh has (PRD-784 sweep).
void skinAttributesOnAPlainMesh() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 1), 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(std::vector<double>(vertices * 4, 0.25), 4));
    Mesh mesh(geometry, std::make_shared<Material>(MaterialType::Basic));
    scene.add(mesh);
    const auto items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1);
    if (items.size() != 1) return;
    const DrawItem::CustomAttribute* index = nullptr;
    const DrawItem::CustomAttribute* weight = nullptr;
    for (const auto& custom : *items[0].attributes) {
        if (custom.name == "skinIndex") index = &custom;
        if (custom.name == "skinWeight") weight = &custom;
    }
    CHECK(index && weight && items[0].skinIndices == nullptr);
    if (index) CHECK(index->store && index->store->scalar() == Scalar::F32);
}

void contentIdenticalGeometryBatches() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    camera.position.set(20, 30, 60);
    camera.lookAt(20, 0, 0);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 40; ++i) {
        meshes.push_back(std::make_shared<Mesh>(makeBoxGeometry(), material));
        meshes.back()->position.set(i, 0, 0);
        scene.add(*meshes.back());
    }
    auto items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1 && items[0].instanceCount == 40);
    if (items.size() != 1) return;
    const BufferStore* drawn = items[0].positions;
    const auto owner = std::find_if(meshes.begin(), meshes.end(), [&](const auto& mesh) {
        return mesh->geometry->attributes.at("position")->store.get() == drawn;
    });
    CHECK(owner != meshes.end());
    if (owner == meshes.end()) return;
    auto position = (*owner)->geometry->attributes.at("position");
    position->setY(0, 5);
    position->setNeedsUpdate();
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 2);
    const bool moved = std::any_of(items.begin(), items.end(), [&](const DrawItem& item) {
        return item.instanceCount <= 1 && item.positions == position->store.get();
    });
    const bool rest = std::any_of(items.begin(), items.end(), [&](const DrawItem& item) {
        return item.instanceCount == 39 && item.positions != position->store.get();
    });
    CHECK(moved && rest);

    Scene varied; RenderDatabase other;
    std::vector<std::shared_ptr<Mesh>> keep;
    for (int i = 0; i < 40; ++i) {
        auto geometry = makeBoxGeometry();
        geometry->scale(1, 1 + i / 100.0, 1);
        keep.push_back(std::make_shared<Mesh>(geometry, material));
        keep.back()->position.set(i, 0, 0);
        varied.add(*keep.back());
    }
    CHECK(other.prepare(varied, camera, lights).size() == 40);
}

// PRD-878: a rig whose pose held keeps its root-relative slot, so nothing reads its world palette and the skeleton's
// update is skipped while its root walks. A mesh a bone holds still follows the root (the world walk places it), the
// palette still draws the world pose, and a bone write brings the update back.
void heldPoseSkipsTheWorldPalette() {
    Scene scene;
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex",
                           BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Object3D>> roots;
    std::vector<std::shared_ptr<SkinnedMesh>> rigs;
    std::vector<std::shared_ptr<Bone>> tips;
    auto held = std::make_shared<Mesh>(makeBoxGeometry(), material);  // a prop in the first rig's hand
    for (int i = 0; i < 8; ++i) {  // eight rigs clear the batching floor
        auto root = std::make_shared<Object3D>();
        auto rig = std::make_shared<SkinnedMesh>(geometry, material);
        auto bone = std::make_shared<Bone>(), tip = std::make_shared<Bone>();
        bone->add(*tip);
        tip->position.y = 0.4;
        rig->frustumCulled = false;
        root->add(*rig);
        root->add(*bone);
        scene.add(*root);
        root->updateMatrixWorld(true);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone, tip}));
        root->position.set(i * 3, 0, -i);
        bone->rotation.set(0.1, 0.2, 0.4);
        roots.push_back(root);
        rigs.push_back(rig);
        tips.push_back(tip);
    }
    tips[0]->add(*held);
    held->position.set(0, 0.2, 0);
    PerspectiveCamera camera;
    camera.position.set(5, 8, 30);
    camera.lookAt(5, 0, 0);
    RenderDatabase database;
    LightState lights;
    const auto updates = [&] {
        uint64_t total = 0;
        for (const auto& rig : rigs) total += rig->skeleton->worldPaletteUpdates;
        return total;
    };
    uint64_t prepared = 0;  // updates the database ran; the check below runs its own eager palette after it
    const auto drawn = [&] {
        const uint64_t before = updates();
        const auto& draws = database.prepare(scene, camera, lights);
        prepared = updates() - before;
        CHECK(draws.size() == 2 && draws.front().boneStride == 2 && draws.front().instanceCount == rigs.size());
        for (const DrawItem& draw : draws) {
            if (!draw.boneMatrices || !draw.instanceMatrices) continue;
            const auto* instances = reinterpret_cast<const float*>(draw.instanceMatrices->data());
            for (std::size_t slot = 0; slot < rigs.size(); ++slot) {
                std::size_t rigIndex = rigs.size();
                for (std::size_t i = 0; i < roots.size(); ++i)
                    if (std::abs(instances[slot * 16 + 12] - roots[i]->matrixWorld.elements[12]) < 1e-5) rigIndex = i;
                CHECK(rigIndex < rigs.size());
                if (rigIndex == rigs.size()) continue;
                SkinnedPalette eager(2, 1, false);
                eager.write(*eager.claim(rigs[rigIndex].get()), *rigs[rigIndex], false);
                Matrix4 placement;
                for (int k = 0; k < 16; ++k) placement.elements[k] = instances[slot * 16 + k];
                for (std::size_t bone = 0; bone < 2; ++bone) {
                    float world[16];
                    multiplyAffine(placement.elements.data(), 0, draw.boneMatrices->data(), slot * 32 + bone * 16,
                                   world, 0);
                    for (int k = 0; k < 16; ++k) CHECK(std::abs(world[k] - eager.palette()[bone * 16 + k]) < 1e-4);
                }
            }
        }
    };
    drawn();
    drawn();  // every slot now holds its pose
    Vector3 start;
    start.setFromMatrixPosition(held->matrixWorld);
    for (int frame = 1; frame <= 3; ++frame) {
        for (const auto& root : roots) root->position.x += 0.5;
        drawn();
        Vector3 prop, expected(0, 0.2, 0);
        prop.setFromMatrixPosition(held->matrixWorld);
        expected.applyMatrix4(tips[0]->matrixWorld);  // the prop stays in the hand
        CHECK(prop.distanceTo(expected) < 1e-9);
        CHECK(std::abs(prop.x - start.x - 0.5 * frame) < 1e-9 && std::abs(prop.y - start.y) < 1e-9);
        std::printf("held pose, walking frame %d: %llu skeleton palette updates\n", frame,
                    static_cast<unsigned long long>(prepared));
        CHECK(prepared == 0);
    }
    tips[1]->rotation.z = 0.3;  // a bone write: that skeleton updates again
    drawn();
    CHECK(prepared == 1);
}

void uniformBatchPreparation() {
    rigRelativePreparation();
    Material a(MaterialType::Standard), b(MaterialType::Standard);
    const std::array<double*, 27> left{
        &a.opacity, &a.alphaTest, &a.emissive.r, &a.emissive.g,
        &a.emissive.b, &a.emissiveIntensity, &a.roughness, &a.envMapIntensity,
        &a.metalness, &a.specular.r, &a.specular.g, &a.specular.b,
        &a.shininess, &a.ior, &a.specularIntensity, &a.specularColor.r,
        &a.specularColor.g, &a.specularColor.b, &a.clearcoat, &a.sheen,
        &a.transmission, &a.iridescence, &a.anisotropy, &a.dispersion,
        &a.normalScale.x, &a.normalScale.y, &a.aoMapIntensity,
    };
    const std::array<double*, 27> right{
        &b.opacity, &b.alphaTest, &b.emissive.r, &b.emissive.g,
        &b.emissive.b, &b.emissiveIntensity, &b.roughness, &b.envMapIntensity,
        &b.metalness, &b.specular.r, &b.specular.g, &b.specular.b,
        &b.shininess, &b.ior, &b.specularIntensity, &b.specularColor.r,
        &b.specularColor.g, &b.specularColor.b, &b.clearcoat, &b.sheen,
        &b.transmission, &b.iridescence, &b.anisotropy, &b.dispersion,
        &b.normalScale.x, &b.normalScale.y, &b.aoMapIntensity,
    };
    for (std::size_t i = 0; i < left.size(); ++i) {
        const double beforeA = *left[i], beforeB = *right[i];
        *left[i] = *right[i] + 0.25;
        CHECK(!projection::detail::sameUniforms(a, b));
        *left[i] = -0.0; *right[i] = 0.0;
        CHECK(projection::detail::sameUniforms(a, b));
        *left[i] = *right[i] = std::numeric_limits<double>::infinity();
        CHECK(projection::detail::sameUniforms(a, b));
        *left[i] = *right[i] = std::numeric_limits<double>::quiet_NaN();
        CHECK(!projection::detail::sameUniforms(a, b));
        *left[i] = beforeA; *right[i] = beforeB;
    }
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    camera.position.set(32, 80, 200); // the whole 64 x 64 grid inside the frustum
    camera.lookAt(32, 0, 32);
    const auto geometry = makeBoxGeometry();
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 4096; ++i) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setRGB(double(i) / 4096, 0.2, 0.3);
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(i % 64, 0, i / 64);
        scene.add(*mesh); meshes.push_back(mesh);
    }
    std::reverse(scene.children.begin(), scene.children.end());
    auto items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1);
    if (items.size() != 1) return;
    CHECK(items[0].instanceCount == 4096 && items[0].instanceColors);
    CHECK(items[0].material->color[0] == 1 && items[0].material->color[1] == 1);
    // The dense radix lane must preserve the exact depth/id order of individual opaque draws.
    Matrix4 projectionView;
    projectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    std::vector<std::pair<double, const Mesh*>> expected;
    for (const auto& mesh : meshes) {
        Vector3 origin;
        origin.setFromMatrixPosition(mesh->matrixWorld).applyMatrix4(projectionView);
        expected.emplace_back(origin.z, mesh.get());
    }
    std::sort(expected.begin(), expected.end(), [](const auto& a, const auto& b) {
        return a.first != b.first ? a.first < b.first : a.second->id() < b.second->id();
    });
    const auto* matrices = reinterpret_cast<const float*>(items[0].instanceMatrices->data());
    const auto* colors = reinterpret_cast<const float*>(items[0].instanceColors->data());
    for (std::size_t i = 0; i < expected.size(); ++i) {
        CHECK(matrices[i * 16 + 12] == float(expected[i].second->position.x));
        CHECK(matrices[i * 16 + 14] == float(expected[i].second->position.z));
        CHECK(colors[i * 3] == float(expected[i].second->material->color.r));
    }
    // Exercise signs/zero ties, nonfinite fallback, and groups with different active radix digits.
    Camera depthCamera;
    depthCamera.coordinateSystem = CoordinateSystem::WebGPU;
    // The depth keys under test lie far outside this identity projection's clip volume.
    for (auto& mesh : meshes) mesh->frustumCulled = false;
    for (int pattern = 0; pattern < 5; ++pattern) {
        const bool infinite = pattern == 1, multiple = pattern >= 2;
        depthCamera.projectionMatrix.identity();
        if (infinite) depthCamera.projectionMatrix.elements[15] = 0;
        std::array<std::vector<std::pair<double, const Mesh*>>, 2> expectedGroups;
        for (std::size_t i = 0; i < meshes.size(); ++i) {
            const std::size_t group =
                multiple ? (pattern == 3 ? std::size_t(i % 3 == 0) : i % 2) : 0;
            meshes[i]->material->roughness = group ? 0.25 : 1;
            const bool wide = (group + pattern) % 2 == 0;
            const double z = multiple
                ? (pattern == 4 && group == 0 ? 1
                   : wide ? std::ldexp(double(int(i % 33) - 16), pattern * 20)
                          : 1 + std::ldexp(double(i % 33), -40 - pattern))
                : (infinite ? double(i % 33 + 1) : double(int(i % 33) - 16));
            meshes[i]->position.z = z == 0 && i % 2 ? -0.0 : z;
            expectedGroups[group].emplace_back(infinite ? std::numeric_limits<double>::infinity() : z, meshes[i].get());
        }
        for (auto& group : expectedGroups)
            std::sort(group.begin(), group.end(), [](const auto& a, const auto& b) {
                return a.first != b.first ? a.first < b.first : a.second->id() < b.second->id();
            });
        items = database.prepare(scene, depthCamera, lights);
        CHECK(items.size() == (multiple ? 2 : 1));
        if (items.size() != (multiple ? 2 : 1)) return;
        for (const auto& item : items) {
            const auto& group = expectedGroups[item.material->roughness == 0.25 ? 1 : 0];
            CHECK(item.instanceCount == group.size() && item.instanceColors);
            if (item.instanceCount != group.size() || !item.instanceColors) return;
            matrices = reinterpret_cast<const float*>(item.instanceMatrices->data());
            colors = reinterpret_cast<const float*>(item.instanceColors->data());
            for (std::size_t i = 0; i < group.size(); ++i) {
                CHECK(matrices[i * 16 + 12] == float(group[i].second->position.x));
                CHECK(matrices[i * 16 + 14] == float(group[i].second->position.z));
                CHECK(colors[i * 3] == float(group[i].second->material->color.r));
            }
        }
    }
    // Depths that round together as float32 keep their exact double order, and equal depths keep id
    // order: positive, negative, straddling zero (with both zeros), and beyond float32's range.
    depthCamera.projectionMatrix.identity();
    const auto scrambled = [](std::size_t i, unsigned modulus) { return double((i * 2654435761u) % modulus); };
    const std::vector<std::function<double(std::size_t)>> roundedDepths = {
        [&](std::size_t i) { return 1 + std::ldexp(scrambled(i, 211), -30); },
        [&](std::size_t i) { return -1 - std::ldexp(scrambled(i, 211), -30); },
        [&](std::size_t i) {
            if (i % 97 == 0) return i % 2 ? -0.0 : 0.0;
            return std::ldexp(scrambled(i, 211) - 105, -60);
        },
        [&](std::size_t i) { return i % 50 == 0 ? double(int(i % 7)) : 1e39 * (1 + std::ldexp(scrambled(i, 211), -40)); },
        [&](std::size_t i) { return -1e39 * (1 + std::ldexp(scrambled(i, 211), -40)); },
    };
    for (const auto& depthOf : roundedDepths) {
        std::vector<std::pair<double, const Mesh*>> rounded;
        for (std::size_t i = 0; i < meshes.size(); ++i) {
            meshes[i]->material->roughness = 1;
            meshes[i]->position.z = depthOf(i);
            rounded.emplace_back(meshes[i]->position.z, meshes[i].get());
        }
        std::sort(rounded.begin(), rounded.end(), [](const auto& a, const auto& b) {
            return a.first != b.first ? a.first < b.first : a.second->id() < b.second->id();
        });
        items = database.prepare(scene, depthCamera, lights);
        CHECK(items.size() == 1 && items[0].instanceCount == rounded.size() && items[0].instanceColors);
        if (items.size() == 1 && items[0].instanceColors) {
            colors = reinterpret_cast<const float*>(items[0].instanceColors->data());
            for (std::size_t i = 0; i < rounded.size(); ++i)
                CHECK(colors[i * 3] == float(rounded[i].second->material->color.r));
        }
    }
    for (std::size_t i = 0; i < meshes.size(); ++i) {
        meshes[i]->position.z = double(i / 64);
        meshes[i]->material->roughness = 1;
    }
    const auto rebuilds = database.rebuilds();
    for (auto& mesh : meshes) mesh->position.y = 2;
    meshes[0]->material->color.r = 0.8;
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1 && database.rebuilds() == rebuilds);
    CHECK(meshes[0]->matrixWorld.elements[13] == 2);
    // Ordinary member edits are checked immediately, without a version bump.
    meshes[0]->material->roughness = 0.5;
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 2);
    meshes[0]->material->roughness = 1;
    meshes[0]->material->fog = false;
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 2);
    meshes[0]->material->fog = true;
    meshes[0]->setRenderOrder(2);
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 2);
    scene.remove(*meshes[0]);
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1 && items[0].instanceCount == 4095);
    Object3D parent; parent.position.x = 100; scene.add(parent);
    database.prepare(scene, camera, lights);
    parent.add(*meshes[1]);
    database.prepare(scene, camera, lights);
    CHECK(meshes[1]->matrixWorld.elements[12] == 101);
    parent.position.x = 200;
    parent.updateWorldMatrix(true, false); // a query refreshed the parent before the render
    database.prepare(scene, camera, lights);
    CHECK(meshes[1]->matrixWorld.elements[12] == 201);
    Object3D copy; copy.copy(*meshes[1]); copy.updateMatrixWorld();
    CHECK(copy.matrixWorld.elements[12] == 1);
    parent.matrixWorldAutoUpdate = false;
    parent.matrixWorld.makeTranslation(300, 0, 0);
    database.prepare(scene, camera, lights);
    CHECK(meshes[1]->matrixWorld.elements[12] == 301);
    parent.remove(*meshes[1]);
    meshes[1]->updateMatrixWorld();
    CHECK(meshes[1]->matrixWorld.elements[12] == 1);
    scene.remove(parent);
    // All matrix hooks run before projection: earlier meshes see a later geometry edit too.
    struct GeometryChange final : Mesh {
        using Mesh::Mesh;
        std::shared_ptr<BufferAttribute> next;
        void updateMatrix() override {
            if (next) { geometry->setAttribute("position", next); next.reset(); }
            Object3D::updateMatrix();
        }
    } changer(geometry, meshes[2]->material);
    changer.next = makeBoxGeometry()->attributes.at("position");
    scene.add(changer);
    items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1 && database.lastBatches().second == 4095);
    if (items.size() == 1) CHECK(items[0].positions == geometry->attributes.at("position")->store.get());

    // The public child vector can change without a hierarchy-version bump.
    Scene reordered; Mesh ordinary(geometry, meshes[2]->material); DirectionalLight sun;
    RenderDatabase reorderDatabase; reordered.add(ordinary).add(sun);
    CHECK(reorderDatabase.prepare(reordered, camera, lights).size() == 1);
    for (int i = 0; i < 2; ++i) {
        std::reverse(reordered.children.begin(), reordered.children.end());
        const auto draws = reorderDatabase.prepare(reordered, camera, lights);
        CHECK(draws.size() == 1 && lights.direct.size() == 1);
        if (draws.size() == 1) CHECK(draws[0].key == ordinary.id());
    }
    struct HookMesh : Mesh {
        using Mesh::Mesh; std::string* trace = nullptr;
        void updateMatrixWorld(bool force = false) override {
            *trace += 'M'; Mesh::updateMatrixWorld(force);
        }
    };
    struct HookLight : DirectionalLight {
        std::string* trace = nullptr;
        void updateMatrixWorld(bool force = false) override {
            *trace += 'L'; DirectionalLight::updateMatrixWorld(force);
        }
    };
    struct HookScene : Scene {
        std::string* trace = nullptr;
        void updateMatrixWorld(bool force = false) override {
            *trace += 'S'; Scene::updateMatrixWorld(force);
        }
    };
    struct HookCamera : PerspectiveCamera {
        std::string* trace = nullptr; Mesh* watched = nullptr;
        void updateMatrixWorld(bool force = false) override {
            *trace += 'C'; watched->position.x += 1; PerspectiveCamera::updateMatrixWorld(force);
        }
    };
    for (int mode = 0; mode < 5; ++mode) {
        std::string trace;
        Scene plainScene; HookScene hookScene; hookScene.trace = &trace;
        Mesh plainMesh(geometry, meshes[2]->material);
        HookMesh hookMesh(geometry, meshes[2]->material); hookMesh.trace = &trace;
        DirectionalLight plainLight; HookLight hookLight; hookLight.trace = &trace;
        PerspectiveCamera plainCamera; HookCamera hookCamera; hookCamera.trace = &trace;
        Scene& world = mode == 2 || mode == 4 ? hookScene : plainScene;
        Mesh& mesh = mode == 0 || mode == 4 ? hookMesh : plainMesh;
        DirectionalLight& light = mode == 1 || mode == 4 ? hookLight : plainLight;
        PerspectiveCamera& view = mode == 3 || mode == 4 ? hookCamera : plainCamera;
        // The default camera sits inside this mesh; the test is about update order, not culling.
        hookCamera.watched = &mesh; mesh.position.x = 1; mesh.frustumCulled = false; world.add(mesh).add(light);
        RenderDatabase db;
        CHECK(db.prepare(world, view, lights).size() == 1);
        CHECK(trace == (mode == 0 ? "M" : mode == 1 ? "L" : mode == 2 ? "S" : mode == 3 ? "C" : "SMLC"));
        CHECK(mesh.matrixWorld.elements[12] == 1);
        CHECK(mesh.position.x == (mode >= 3 ? 2 : 1));
    }
    // Build the replacement subtree before warming so no later add() invalidates the old cache.
    Scene nested; Mesh before(geometry, meshes[2]->material), after(geometry, meshes[2]->material);
    Mesh descendant(geometry, meshes[2]->material); after.add(descendant);
    after.position.x = 10; descendant.position.x = 2; nested.add(before);
    RenderDatabase nestedDatabase; CHECK(nestedDatabase.prepare(nested, camera, lights).size() == 1);
    nested.children[0] = &after; before.parent = nullptr; after.parent = &nested;
    const auto nestedDraws = nestedDatabase.prepare(nested, camera, lights);
    CHECK(nestedDraws.size() == 2);
    CHECK(descendant.matrixWorld.elements[12] == 12);
    struct MoveOnUpdate : Object3D {
        Mesh* watched = nullptr;
        void updateMatrix() override { watched->position.x += 1; Object3D::updateMatrix(); }
    };
    // Queries from a light target, camera child or shadow camera must follow scene updates.
    for (int mode = 0; mode < 4; ++mode) {
        Scene world; PerspectiveCamera view; DirectionalLight light;
        Mesh mesh(geometry, meshes[2]->material); mesh.position.x = 1; mesh.frustumCulled = false;
        auto hook = std::make_shared<MoveOnUpdate>(); hook->watched = &mesh;
        if (mode == 0) light.target = hook;
        if (mode == 1) hook->add(*light.target);
        if (mode == 2) view.add(*hook);
        if (mode == 3) { light.setCastShadow(true); light.shadow.camera->add(*hook); }
        world.add(light).add(mesh);
        if (mode < 2) world.add(*hook);  // three refreshes a light target only through the scene
        RenderDatabase db; db.shadowMapEnabled = mode == 3;
        CHECK(db.prepare(world, view, lights).size() == 1);
        CHECK(mesh.position.x == 2 && mesh.matrixWorld.elements[12] == 1);
    }

    // Replacing a flat slot with a layer-excluded child must release the old resource owners.
    Scene replaced; RenderDatabase replacementDatabase;
    auto removed = std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    std::weak_ptr<BufferGeometry> removedGeometry = removed->geometry;
    std::weak_ptr<Material> removedMaterial = removed->material;
    replaced.add(*removed);
    CHECK(replacementDatabase.prepare(replaced, camera, lights).size() == 1);
    replaced.remove(*removed);
    removed.reset();
    Mesh excluded(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    excluded.setLayer(1); replaced.add(excluded);
    CHECK(replacementDatabase.prepare(replaced, camera, lights).empty());
    CHECK(removedGeometry.expired() && removedMaterial.expired());
}

// Consumer preparation, with no GPU: scene fog and sky must reach the same DrawItems used by render().
void sceneEnvironment() {
    CHECK(Texture{}.flipY && Texture{}.minFilter == 1008 && !DataTexture{}.flipY);
    RenderDatabase database;
    Scene scene; PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100); camera.position.set(1, 2, 6);
    LightState lights;
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto mesh = std::make_shared<Mesh>(makeSphereGeometry(), material); scene.add(*mesh);
    auto sky = std::make_shared<DataTexture>(); sky->mapping = 303; sky->width() = 128; sky->height() = 64;
    sky->data().resize(128 * 64 * 4, 255); sky->needsUpdate();
    scene.backgroundTexture = scene.environment = sky;
    scene.backgroundIntensity = scene.environmentIntensity = 2.5;
    scene.fog = std::make_shared<FogExp2>(Color(0.1, 0.4, 0.8), 0.003);
    auto draws = database.prepare(scene, camera, lights);
    CHECK(draws.size() == 2); if (draws.size() != 2) return;
    CHECK(draws[0].background && !draws[0].depthWrite && !draws[0].fog && draws[0].map == sky.get());
    CHECK(draws[0].material->color[0] == 2.5f && draws[0].side == 1);
    CHECK(draws[0].matrixWorld[12] == 1 && draws[0].matrixWorld[14] == 6);
    shader::VertexVariant skyVariant; skyVariant.background = draws[0].background; skyVariant.map = draws[0].map != nullptr;
    const auto skyVertex = shader::buildStage(shader::buildBasic(skyVariant).vertex, 0);
    CHECK(skyVertex.wgsl.ok() && !skyVertex.attributes.empty());
    for (const auto& attribute : skyVertex.attributes)
        CHECK((attribute.name == "position" && draws[0].positions) || (attribute.name == "normal" && draws[0].normals));
    CHECK(draws[1].fog == scene.fog.get() && draws[1].envMap == sky.get() && draws[1].envMapIntensity == 2.5);
    CameraState state; state.matrixWorldInverse = camera.matrixWorldInverse.elements;
    const auto sorted = Renderer::sortDraws(draws, state); CHECK(sorted.front().second->background);
    material->fog = false; scene.backgroundIntensity = 1.25;
    draws = database.prepare(scene, camera, lights);
    CHECK(!draws[1].fog && draws[0].material->color[0] == 1.25f);
    scene.backgroundTexture.reset(); scene.environment = sky;
    draws = database.prepare(scene, camera, lights); CHECK(draws.size() == 1 && !draws[0].background && draws[0].envMap == sky.get());
    scene.backgroundTexture = sky;
    OrthographicCamera ortho(-4, 4, 3, -3, 0.1, 100);
    draws = database.prepare(scene, ortho, lights); CHECK(draws[0].matrixWorld[0] == 9);
    // A material envMap (a sphere reflection capture) replaces the scene environment for that mesh and is not refused.
    Scene mirrorScene; mirrorScene.environment = sky;
    auto mirror = std::make_shared<Material>(MaterialType::Standard);
    auto probe = std::make_shared<DataTexture>(); probe->mapping = 303; probe->width() = 128; probe->height() = 64;
    probe->data().resize(128 * 64 * 4, 128); probe->needsUpdate();
    mirror->maps["envMap"] = probe; mirror->envMapIntensity = 0.5;
    auto mirrorMesh = std::make_shared<Mesh>(makeSphereGeometry(), mirror); mirrorScene.add(*mirrorMesh);
    RenderDatabase mirrorDatabase;
    draws = mirrorDatabase.prepare(mirrorScene, camera, lights);
    CHECK(draws.size() == 1 && draws[0].envMap == probe.get() && draws[0].envMapIntensity == 0.5);
    for (const auto& line : mirrorDatabase.diagnostics()) CHECK(line.find("envMap") == std::string::npos);
}

// PRD-894: the sky's two rules are two messages. A hosted game's blurred background and its
// unwrapped one both read "sharp EquirectangularReflectionMapping required", which names neither the
// property nor the value it got.
void backgroundRefusal() {
    Scene scene; PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100); camera.position.set(1, 2, 6);
    LightState lights;
    auto sky = std::make_shared<DataTexture>(); sky->mapping = 303; sky->width() = 8; sky->height() = 4;
    sky->data().resize(8 * 4 * 4, 255); sky->needsUpdate();
    scene.backgroundTexture = sky;
    // A fresh database per arm: the rule is checked on preparation, and a refused one keeps no state.
    const auto refusal = [&]() {
        RenderDatabase database;
        try {
            database.prepare(scene, camera, lights);
        } catch (const std::runtime_error& error) {
            return std::string(error.what());
        }
        return std::string{};
    };
    CHECK(refusal().empty());  // EquirectangularReflectionMapping and sharp: drawn
    scene.backgroundBlurriness = 0.4;
    const std::string blurred = refusal();
    CHECK(blurred.rfind("TN_NATIVE_BACKGROUND_UNSUPPORTED", 0) == 0);
    CHECK(blurred.find("scene.backgroundBlurriness is 0.4") != std::string::npos);
    CHECK(blurred.find("set it to 0") != std::string::npos);
    scene.backgroundBlurriness = 0;
    // PRD-966: a flat UVMapping image is skipped and named, as a refused mesh is (PRD-895), not thrown: a throw
    // failed the whole start and the game showed nothing. The frame clears to the clear colour.
    sky->mapping = 300;  // UVMapping
    CHECK(refusal().empty());
    RenderDatabase flat;
    const auto& draws = flat.prepare(scene, camera, lights);
    CHECK(std::none_of(draws.begin(), draws.end(), [](const DrawItem& item) { return item.background; }));
    CHECK(flat.diagnostics().size() == 1);
    const std::string unwrapped = flat.diagnostics().empty() ? std::string{} : flat.diagnostics().front();
    CHECK(unwrapped.rfind("TN_NATIVE_BACKGROUND_UNSUPPORTED", 0) == 0);
    CHECK(unwrapped.find("scene.background.mapping is 300") != std::string::npos);
    CHECK(unwrapped.find("303") != std::string::npos);
    CHECK(blurred != unwrapped);
}

std::vector<uint8_t> read(Renderer& r, EventQueue& events) {    std::vector<uint8_t> out;
    bool done = false;
    r.readPixels([&](GpuStatus s, std::vector<uint8_t> px) {
        if (s == GpuStatus::Ok) out = std::move(px);
        done = true;
    });
    for (int i = 0; i < 4000 && !done; ++i) {
        r.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return out;
}

// The lit-render fixture's scene, built through the native classes as its ops build it.
struct LitScene {
    Scene scene;
    PerspectiveCamera camera;
    std::shared_ptr<BufferGeometry> geometry = makeSphereGeometry(1, 32, 16);
    std::shared_ptr<Material> material = std::make_shared<Material>(MaterialType::Standard);
    Mesh mesh{geometry, material};
    DirectionalLight light{Color().setHex(0xffffff), 3};
    HemisphereLight sky{Color().setHex(0xaabb91), Color().setHex(0x222222), 0.6};
    LitScene() {
        camera.fov = 60;
        camera.aspect = 4.0 / 3;
        camera.near = 0.1;
        camera.far = 100;
        camera.position.y = 1.4;
        camera.position.z = 3.2;
        camera.lookAt(0, 0, 0);
        light.position.set(2, 3, 1);
        material->color.setRGB(0.8, 0.35, 0.2);
        material->roughness = 0.35;
        material->metalness = 0.1;
        scene.add(mesh);
        scene.add(light);
        scene.add(sky);
        camera.updateProjectionMatrix();
        scene.updateMatrixWorld(true);
    }
};

// PRD-771: the scene half of render() (joints, scene walk, shadow sync) is metered as its own stage, and the three
// stages the page reads (scene, prepare, encode) never add up to more than the call took.
void sceneStageIsMetered() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    LitScene s;
    RenderDatabase database;
    CHECK(database.sceneMs() == 0 && database.rendererMs() == 0);
    const auto wall = std::chrono::steady_clock::now();
    for (int frame = 0; frame < 3; ++frame) database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    const double callMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - wall).count();
    const double scene = database.sceneMs();
    const double prepare = renderer.cpuStageMs(Renderer::CpuPrepare), encode = renderer.cpuStageMs(Renderer::CpuEncode);
    const double inRenderer = database.rendererMs();
    CHECK(scene > 0 && prepare > 0 && encode > 0);
    CHECK(scene + prepare + encode <= callMs + 0.5);
    // `Renderer::render` holds both halves, and the scene half ends where it starts.
    CHECK(inRenderer >= prepare + encode - 0.5 && scene + inRenderer <= callMs + 0.5);
    Renderer::setCpuMeters(false);
    for (int frame = 0; frame < 3; ++frame) database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    Renderer::setCpuMeters(true);
    CHECK(database.sceneMs() == scene && database.rendererMs() == inRenderer);
    CHECK(renderer.cpuStageMs(Renderer::CpuPrepare) == prepare && renderer.cpuStageMs(Renderer::CpuEncode) == encode);
    // A sibling (a render target's or a reflection's renderer) publishes nothing, so it reads no clock.
    auto child = renderer.sibling();
    RenderDatabase childDatabase;
    CHECK(!child->metered() && renderer.metered());
    childDatabase.render(*child, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    CHECK(child->cpuStageMs(Renderer::CpuPrepare) == 0 && child->cpuStageMs(Renderer::CpuEncode) == 0);
    CHECK(childDatabase.sceneMs() == 0 && childDatabase.rendererMs() == 0);
}

void overlayLeavesStageTotals() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    LitScene s;
    RenderDatabase database, overlayDatabase;
    database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    std::array<double, Renderer::kCpuStageCount> before{};
    for (size_t i = 0; i < before.size(); ++i) before[i] = renderer.cpuStageMs(Renderer::CpuStage(i));
    const double scene = database.sceneMs(), inRenderer = database.rendererMs();
    // The canvas layer's draw is the overlay: its renderer is a sibling and its database is its own, so the world's
    // totals (and the next world frame's difference) hold no overlay time.
    Renderer& overlay = renderer.overlayRenderer();
    CHECK(!overlay.metered());
    for (int frame = 0; frame < 3; ++frame) overlayDatabase.render(overlay, s.scene, s.camera, {0, 0, 0, 0});
    for (size_t i = 0; i < before.size(); ++i) CHECK(renderer.cpuStageMs(Renderer::CpuStage(i)) == before[i]);
    CHECK(database.sceneMs() == scene && database.rendererMs() == inRenderer);
    CHECK(overlayDatabase.sceneMs() == 0 && overlayDatabase.rendererMs() == 0);
}

void litScene() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    LitScene s;
    RenderDatabase database;
    database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    for (const std::string& d : database.diagnostics()) std::fprintf(stderr, "%s\n", d.c_str());
    CHECK(database.diagnostics().empty());
    const std::vector<uint8_t> px = read(renderer, events);
    // The desktop frame, raw RGBA, for the browser build's parity scenario (PRD-532).
    if (FILE* out = std::fopen(TN_NATIVE_LIT_OUT, "wb")) {
        std::fwrite(px.data(), 1, px.size(), out);
        std::fclose(out);
    }
    const std::string png = std::string(TN_GOLDENS_DIR) + "/lit-render.png";
    int w = 0, h = 0, c = 0;
    unsigned char* golden = stbi_load(png.c_str(), &w, &h, &c, 4);
    CHECK(golden && w == 320 && h == 240 && px.size() == 320 * 240 * 4);
    if (!golden || px.size() != 320 * 240 * 4) return;
    int worst = 0;
    size_t over1 = 0;
    for (size_t i = 0; i < px.size(); i += 4)
        for (int k = 0; k < 3; ++k) {
            const int d = std::abs(int(px[i + k]) - int(golden[i + k]));
            worst = std::max(worst, d);
            over1 += d > 1;
        }
    stbi_image_free(golden);
    std::printf("scene lit-render vs browser: worst %d, %.3f%% of channels over 1\n", worst, over1 * 100.0 / (320 * 240 * 3));
    CHECK(worst <= 8 && over1 < 320 * 240 * 3 / 1000);
}

std::vector<uint8_t> readTexture(Renderer& r, EventQueue& events, Handle texture) {
    std::vector<uint8_t> out;
    bool done = false;
    r.gpu().readTexture(texture, [&](GpuStatus s, std::vector<uint8_t> px) {
        if (s == GpuStatus::Ok) out = std::move(px);
        done = true;
    });
    for (int i = 0; i < 4000 && !done; ++i) {
        r.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return out;
}

// presentNext puts the output pass into the target itself: the bytes the blit copies, for the
// formats a window surface takes, frame after frame, without disturbing the readable frame.
void presentDirect() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    LitScene s;
    RenderDatabase database;
    for (const WGPUTextureFormat format : {WGPUTextureFormat_RGBA8Unorm, WGPUTextureFormat_BGRA8Unorm}) {
        const WGPUTextureUsage usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc;
        const Handle copied = renderer.gpu().createTexture(160, 120, format, usage);
        const Handle direct = renderer.gpu().createTexture(160, 120, format, usage);
        WGPUTextureView copiedView = wgpuTextureCreateView(renderer.gpu().texture(copied), nullptr);
        WGPUTextureView directView = wgpuTextureCreateView(renderer.gpu().texture(direct), nullptr);
        for (int frame = 0; frame < 3; ++frame) {
            s.mesh.rotation.y = 0.4 * (frame + 1);
            database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
            CHECK(renderer.blitTo(context.getQueue(), copiedView, format));
            const std::vector<uint8_t> expected = readTexture(renderer, events, copied);
            const std::vector<uint8_t> readable = read(renderer, events);
            renderer.presentNext(directView, format);
            database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
            const std::vector<uint8_t> actual = readTexture(renderer, events, direct);
            CHECK(database.diagnostics().empty());
            CHECK(expected.size() == 160 * 120 * 4 && actual == expected);
            CHECK(std::any_of(expected.begin(), expected.end(), [&](uint8_t b) { return b != expected[0]; }));
            CHECK(read(renderer, events) == readable);  // a presented frame leaves the readable one alone
        }
        wgpuTextureViewRelease(copiedView);
        wgpuTextureViewRelease(directView);
        renderer.gpu().destroy(copied);
        renderer.gpu().destroy(direct);
    }
    // A frame that fails between arming and render() must not leave its borrowed view armed: the
    // next, ordinary frame may not draw into a view the caller has since released.
    const Handle stale = renderer.gpu().createTexture(160, 120, WGPUTextureFormat_RGBA8Unorm,
                                                      WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc);
    WGPUTextureView staleView = wgpuTextureCreateView(renderer.gpu().texture(stale), nullptr);
    // prepare() still refuses a blurred background (a flat one is skipped since PRD-966, so it no longer fails a frame).
    auto sky = std::make_shared<DataTexture>();
    sky->mapping = 303;
    s.scene.backgroundTexture = sky;
    s.scene.backgroundBlurriness = 0.4;
    bool threw = false;
    try {
        Renderer::PresentScope armed(renderer, staleView, WGPUTextureFormat_RGBA8Unorm);
        database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    } catch (const std::runtime_error&) {
        threw = true;
    }
    CHECK(threw);
    s.scene.backgroundTexture.reset();
    s.scene.backgroundBlurriness = 0;
    database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    const std::vector<uint8_t> untouched = readTexture(renderer, events, stale);
    CHECK(untouched.size() == 160 * 120 * 4 &&
          std::all_of(untouched.begin(), untouched.end(), [](uint8_t b) { return b == 0; }));
    wgpuTextureViewRelease(staleView);
    renderer.gpu().destroy(stale);
}

// The world's post graph still reaches the canvas after an overlay draw, in the web host's order: each world frame
// takes the canvas view only when it draws (presentWhenDrawn), and the canvas-layer overlay draws over it.
void postSurvivesOverlay() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    LitScene s;
    RenderDatabase database, overlayDatabase;
    const WGPUTextureFormat format = WGPUTextureFormat_BGRA8Unorm;
    const Handle surface = renderer.gpu().createTexture(160, 120, format, WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc);
    WGPUTextureView view = wgpuTextureCreateView(renderer.gpu().texture(surface), nullptr);
    const auto world = [&] {
        Renderer::PresentScope present(renderer, [&] { return view; }, format);
        database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
        return readTexture(renderer, events, surface);
    };
    Scene layer;
    OrthographicCamera ortho(-1, 1, 1, -1, 0.1, 10);
    ortho.position.z = 5;
    ortho.updateProjectionMatrix();
    layer.updateMatrixWorld(true);
    const auto overlay = [&] {
        Renderer& target = renderer.overlayRenderer();
        Renderer::PresentScope present(target, [&] { return view; }, format);
        overlayDatabase.render(target, layer, ortho, {0, 0, 0, 0});
    };
    const std::vector<uint8_t> plain = world();
    renderer.setPostGraph(g::mul(g::texture("scene", g::uv()), g::float_(0.25)));
    const std::vector<uint8_t> posted = world();
    CHECK(posted != plain);
    for (int frame = 0; frame < 3; ++frame) {
        overlay();
        CHECK(world() == posted);
    }
    // A tier switch changes both the post graph and the scene pipeline. Keep the old picture
    // while the new sample count compiles, then present the complete replacement.
    renderer.deferUncompiledDraws(true);
    renderer.setPresentationRevealed(true);
    renderer.setSampleCount(4);
    renderer.setPostGraph(g::mul(g::texture("scene", g::uv()), g::float_(0.75)));
    CHECK(world() == posted);
    bool replaced = false;
    for (int i = 0; i < 400 && !replaced; ++i) {
        renderer.poll();
        events.drain();
        replaced = world() != posted;
    }
    CHECK(replaced);
    // Returning to a warm tier still needs one complete scene for the new graph's history.
    const auto settled = world();
    renderer.setPostGraph(g::mul(g::texture("scene", g::uv()), g::float_(0.25)));
    CHECK(world() == settled);
    CHECK(world() != settled);

    // A newly enabled virtual sun maps one level per frame, even with synchronous pipelines.
    const auto low = world();
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {8, 16, 32}; atlas.mapSize = 256; atlas.pageTexels = 64;
    s.light.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    s.light.setCastShadow(true);
    s.mesh.setCastShadow(true);
    s.mesh.setReceiveShadow(true);
    database.shadowMapEnabled = true;
    renderer.setPostGraph(g::mul(g::texture("scene", g::uv()), g::float_(0.75)));
    renderer.deferUncompiledDraws(false);
    CHECK(world() == low);
    CHECK(!renderer.virtualShadowsInitialized());
    CHECK(world() == low);
    CHECK(world() == low);
    CHECK(renderer.virtualShadowsInitialized());
    CHECK(world() != low);
    wgpuTextureViewRelease(view);
    renderer.gpu().destroy(surface);
}

// The canvas-layer overlay (core's loading screen) draws over the presented world frame: an empty overlay leaves it
// byte for byte, a plane over the left half replaces only that half. Drawn through the world renderer it cleared the
// frame and ran the world's temporal step. The overlay is UI, so it draws with no tone curve (Unreal's Slate composites
// after the tonemapper): its grey lands on the CSS value within 2 levels under a world output that tone maps. And a frame the renderer skips (its environment still bakes) never asks
// for the surface view: a taken canvas texture presents, so the skipped frame flashed black.
void canvasLayerOverlay() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    LitScene s;
    RenderDatabase database;
    const WGPUTextureFormat format = WGPUTextureFormat_BGRA8Unorm;
    const Handle surface = renderer.gpu().createTexture(160, 120, format, WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc);
    WGPUTextureView view = wgpuTextureCreateView(renderer.gpu().texture(surface), nullptr);
    renderer.presentNext(view, format);
    database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
    const std::vector<uint8_t> world = readTexture(renderer, events, surface);
    CHECK(world.size() == 160 * 120 * 4);

    Scene layer;
    OrthographicCamera ortho(-1, 1, 1, -1, 0.1, 10);
    ortho.position.z = 5;
    ortho.updateProjectionMatrix();
    RenderDatabase overlayDatabase;
    Renderer& overlay = renderer.overlayRenderer();
    layer.updateMatrixWorld(true);
    overlay.presentNext(view, format);
    overlayDatabase.render(overlay, layer, ortho, {0, 0, 0, 0});
    CHECK(overlayDatabase.diagnostics().empty());
    CHECK(readTexture(renderer, events, surface) == world);

    // Mid grey: sRGB 128 is linear 0.2158. The world's ACES curve took it to about 146; UI draws after the curve.
    auto cover = std::make_shared<Material>(MaterialType::Basic);
    cover->color.setRGB(0.2158, 0.2158, 0.2158);
    Mesh plane(makePlaneGeometry(1, 2), cover);
    plane.position.x = -0.5;
    layer.add(plane);
    layer.updateMatrixWorld(true);
    overlay.presentNext(view, format);
    overlayDatabase.render(overlay, layer, ortho, {0, 0, 0, 0});
    const std::vector<uint8_t> covered = readTexture(renderer, events, surface);
    bool rightKept = true, leftCovered = true;
    for (size_t y = 0; y < 120; ++y)
        for (size_t x = 0; x < 160; ++x) {
            const size_t at = (y * 160 + x) * 4;
            if (x >= 84) rightKept = rightKept && std::equal(&covered[at], &covered[at] + 4, &world[at]);
            if (x < 76)
                for (size_t c = 0; c < 3; ++c) leftCovered = leftCovered && std::abs(int(covered[at + c]) - 128) <= 2;
        }
    CHECK(rightKept);
    CHECK(leftCovered);

    auto sky = std::make_shared<DataTexture>();
    sky->mapping = 303;
    sky->width() = 128;
    sky->height() = 64;
    sky->data().assign(size_t(sky->width()) * sky->height() * 4, 255);
    sky->needsUpdate();
    s.scene.environment = sky;
    int asked = 0;
    const auto acquire = [&] { ++asked; return view; };
    {
        Renderer::PresentScope present(renderer, acquire, format);
        CHECK(database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1}) == 0);  // the bake skips this frame
    }
    CHECK(asked == 0);
    for (int frame = 0; frame < 5000 && asked == 0; ++frame) {
        {
            Renderer::PresentScope present(renderer, acquire, format);
            database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
        }
        renderer.poll();
        events.drain();
        if (asked == 0) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(asked == 1);  // the first drawn frame asked once
    // The web host's held frame arms the same lazy acquire with the hold decided inside it (web_host.cpp
    // tnw_web_render): a drawn frame is handed a null view and draws into the renderer's own output, which is what
    // any held frame did through presentNext(nullptr). The encode must accept that answer, not the arm site refuse it.
    int heldAsked = 0;
    {
        Renderer::PresentScope present(
            renderer, [&]() -> WGPUTextureView { ++heldAsked; return nullptr; }, format);
        CHECK(database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1}) != 0);
    }
    CHECK(heldAsked == 1);
    CHECK(database.diagnostics().empty());
    wgpuTextureViewRelease(view);
    renderer.gpu().destroy(surface);
}

// The instance storage keeps its elements between frames: N instances, then fewer, then more, must
// each draw exactly what a renderer that never saw another count draws.
void instanceCounts() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer reused(context.getInstance(), context.getDevice(), context.getQueue(), events);
    const auto configure = [](Renderer& r) {
        r.setSize(96, 72);
        r.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    };
    configure(reused);
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    camera.position.set(0, 0, 22);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto geometry = makeBoxGeometry();
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 100; ++i) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setRGB(double(i) / 100, 0.3, 1 - double(i) / 100);
        material->roughness = i % 2 ? 0.3 : 0.8;  // two uniform groups: two instanced draws, the second at a base
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set((i % 10 - 4.5) * 1.6, (i / 10 - 4.5) * 1.6, 0);
        scene.add(*mesh);
        meshes.push_back(mesh);
    }
    DirectionalLight light{Color().setHex(0xffffff), 3};
    light.position.set(3, 5, 8);
    scene.add(light);
    RenderDatabase reusedDb;
    for (const int count : {60, 20, 90, 100, 12, 12, 55}) {
        for (int i = 0; i < 100; ++i) meshes[i]->setVisible(i < count);
        reusedDb.render(reused, scene, camera, {0.05, 0.06, 0.08, 1});
        Renderer fresh(context.getInstance(), context.getDevice(), context.getQueue(), events);  // never saw another count
        configure(fresh);
        RenderDatabase freshDb;
        freshDb.render(fresh, scene, camera, {0.05, 0.06, 0.08, 1});
        const std::vector<uint8_t> a = read(reused, events), b = read(fresh, events);
        CHECK(a.size() == 96 * 72 * 4 && a == b);
        CHECK(reusedDb.lastBatches().second == static_cast<std::size_t>(count) && reusedDb.lastBatches().first == 2);
    }
}

// Packed frame storage is uploaded once for the bytes it holds: a frame that repeats the same
// instance matrices on the same buffer copies nothing, and a frame that moves one instance copies
// the 256-byte block that holds it once (TR1: it used to copy the whole packed array). Count and
// layout stay fixed, so only the bytes decide.
void unchangedFrameStorage() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    camera.position.set(0, 0, 20);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    auto material = std::make_shared<Material>(MaterialType::Standard);
    material->roughness = 0.6;
    constexpr uint32_t count = 8, capacity = 1024;  // room to grow the destination later
    auto mesh = std::make_shared<InstancedMesh>(makeBoxGeometry(), material, capacity);
    mesh->count = count;
    mesh->frustumCulled = false;
    for (uint32_t i = 0; i < capacity; ++i) {
        Matrix4 placement;
        placement.makeTranslation(double(i % 4) * 2.0 - 3.0, double(i / 4) * 2.0 - 1.0, 0);
        mesh->setMatrixAt(i, placement);
    }
    mesh->instanceMatrix->setNeedsUpdate();
    scene.add(*mesh);
    DirectionalLight light{Color().setHex(0xffffff), 3};  // no shadows: one plain instanced draw
    light.position.set(3, 5, 8);
    scene.add(light);
    // One skinned draw on the CPU palette path: its flat palette is a storage too, and an untracked
    // bone keeps the rig out of GPU joints, so a moved bone changes bytes in `boneMatrices`.
    auto skinGeometry = makeBoxGeometry();
    const uint64_t skinVertices = skinGeometry->attributes.at("position")->count();
    skinGeometry->setAttribute("skinIndex",
        BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(skinVertices * 4, 0), 4));
    std::vector<double> skinWeights(skinVertices * 4, 0);
    for (std::size_t i = 0; i < skinVertices; ++i) skinWeights[i * 4] = 1;
    skinGeometry->setAttribute("skinWeight", BufferAttribute::fromFloats(skinWeights, 4));
    auto rig = std::make_shared<SkinnedMesh>(skinGeometry, std::make_shared<Material>(MaterialType::Standard));
    auto root = std::make_shared<Object3D>();
    auto bone = std::make_shared<Bone>();
    bone->position.set(0.3, 0.5, 0);
    root->add(*rig);
    root->add(*bone);
    scene.add(*root);
    root->updateMatrixWorld(true);
    rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
    // A second rig of eight sibling bones shares the `boneMatrices` storage: one moved bone sends its one 4x4, not the
    // whole palette (PRD-878: a crowd whose poses mostly held re-sent every slot).
    auto crowdGeometry = makeBoxGeometry();
    crowdGeometry->setAttribute("skinIndex", skinGeometry->attributes.at("skinIndex"));
    crowdGeometry->setAttribute("skinWeight", skinGeometry->attributes.at("skinWeight"));
    auto crowdRig = std::make_shared<SkinnedMesh>(crowdGeometry, std::make_shared<Material>(MaterialType::Standard));
    auto crowdRoot = std::make_shared<Object3D>();
    crowdRoot->position.set(-2, 0, 0);
    crowdRoot->add(*crowdRig);
    std::vector<std::shared_ptr<Bone>> crowdBones;
    for (int i = 0; i < 8; ++i) {
        crowdBones.push_back(std::make_shared<Bone>());
        crowdBones.back()->position.set(0, 0.1 * i, 0);
        crowdRoot->add(*crowdBones.back());
    }
    scene.add(*crowdRoot);
    crowdRoot->updateMatrixWorld(true);
    crowdRig->bind(std::make_shared<Skeleton>(crowdBones));
    RenderDatabase database;
    const auto frameUpload = [&] {
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        return renderer.gpu().queueWriteBytes() - before;
    };
    for (int warm = 0; warm < 4; ++warm) {  // capacity, storage buffers and pipelines ready
        frameUpload();
        renderer.poll();
        events.drain();
    }
    const uint64_t unchanged = frameUpload();  // same bytes, same destination
    renderer.poll();
    events.drain();
    Matrix4 moved;
    moved.makeTranslation(6, 0, 0);
    mesh->setMatrixAt(0, moved);
    mesh->instanceMatrix->setNeedsUpdate();
    const uint64_t changed = frameUpload();
    const uint64_t packed = uint64_t{count} * 20 * sizeof(float);  // matrix, colour and pad, per instance
    const uint64_t steadyMoved = frameUpload();
    mesh->count = capacity - 24;  // 1000 instances: the packed range grows past the 64 KiB buffer
    const uint64_t grown = frameUpload();
    const uint64_t grownPacked = uint64_t{capacity - 24} * 20 * sizeof(float);
    const uint64_t steadyGrown = frameUpload();
    bone->rotation.z = 0.4;  // palette bytes change, with the same bones and base
    const uint64_t palette = frameUpload();
    const uint64_t paletteBytes = 16 * sizeof(float);  // one bone's 4x4, packed as floats
    std::printf("frame storage upload: unchanged %llu, changed %llu (block %llu), grown %llu (block %llu), "
                "moved palette %llu (block %llu)\n",
                static_cast<unsigned long long>(unchanged), static_cast<unsigned long long>(changed),
                static_cast<unsigned long long>(packed), static_cast<unsigned long long>(grown),
                static_cast<unsigned long long>(grownPacked), static_cast<unsigned long long>(palette),
                static_cast<unsigned long long>(paletteBytes));
    const char* persistentFlag = flags::read<flags::PersistentGpuScene>();
    const bool persistent = persistentFlag == nullptr || std::strcmp(persistentFlag, "0") != 0;
    CHECK(changed == unchanged + (persistent ? uint64_t{20 * sizeof(float)} : std::min<uint64_t>(256, packed)));  // instance 0 sits in the first block (or exact 80 B under persistent GPU scene)
    CHECK(steadyMoved == unchanged);
    // PRD-754's main-pass rows (off by default) would also rewrite their indirect records, five words per draw.
    CHECK(grown == steadyMoved + grownPacked);
    CHECK(steadyGrown == unchanged);
    CHECK(palette == steadyGrown + paletteBytes);
    const uint64_t steadyPalette = frameUpload();
    crowdBones[5]->rotation.z = 0.4;  // one slot of eight in the second rig
    const uint64_t oneBone = frameUpload();
    std::printf("one moved crowd bone: %llu bytes over steady\n", static_cast<unsigned long long>(oneBone - steadyPalette));
    CHECK(steadyPalette == unchanged);
    CHECK(oneBone == steadyPalette + paletteBytes);
}

// PRD-871: a Points object draws as a WebGPU point-list primitive through the unlit basic program, and a
// `position` attribute the game rewrites every frame re-uploads into the buffer it already has. 60 frames of a
// drifting cloud create no second GPU buffer, and every one of them draws.
void pointsRewriteKeepsOneBuffer() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    camera.position.set(0, 0, 4);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    constexpr uint32_t count = 256;
    std::vector<double> positions;
    for (uint32_t i = 0; i < count; ++i) {
        const double turn = double(i) / count * 6.283185307179586;
        positions.insert(positions.end(), {std::cos(turn) * 1.2, std::sin(turn) * 0.8, 0.0});
    }
    auto geometry = std::make_shared<BufferGeometry>();
    geometry->setAttribute("position", BufferAttribute::fromFloats(positions, 3));
    auto material = std::make_shared<Material>(MaterialType::Basic);
    material->pointsMaterial = true;
    material->size = 4;
    CHECK(material->typeName() == "PointsMaterial");
    auto cloud = std::make_shared<Points>(geometry, material);
    cloud->frustumCulled = false;
    scene.add(*cloud);
    RenderDatabase database;
    const auto frame = [&] {
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        renderer.poll();
        events.drain();
    };
    frame();
    frame();  // warm: the geometry's buffer and the point-list pipeline exist
    CHECK(database.diagnostics().empty());
    CHECK(database.drawn().size() == 1);
    if (!database.drawn().empty()) {
        const DrawItem& draw = database.drawn().front();
        CHECK(draw.topology == WGPUPrimitiveTopology_PointList);
        CHECK(draw.kind == MaterialKind::Basic);
        CHECK(draw.castShadow == false);
        CHECK(draw.instanceCount == 1);
    }
    const auto position = geometry->getAttribute("position");
    CHECK(position != nullptr);
    const uint64_t buffers = waste::counters().bufferAllocs.load();
    const auto& cache = renderer.geometry();
    const uint64_t uploadedBefore = cache.stats().bytesUploaded;
    for (uint32_t step = 0; step < 60; ++step) {
        // Every vertex moves: a cloud a game rewrites each frame (needsUpdate each time).
        for (uint32_t i = 0; i < count; ++i) position->setX(i, double(i) / count * 2.0 - 1.0 + 0.01 * double(step));
        position->setNeedsUpdate();
        frame();
        CHECK(database.drawn().size() == 1);
    }
    const uint64_t created = waste::counters().bufferAllocs.load() - buffers;
    const uint64_t uploaded = cache.stats().bytesUploaded - uploadedBefore;
    std::printf("points rewrite: %u points, 60 frames, %llu buffers created, %llu bytes uploaded\n", count,
                static_cast<unsigned long long>(created), static_cast<unsigned long long>(uploaded));
    CHECK(created == 0);
    CHECK(uploaded > 0);  // the moved attribute does reach the GPU, into the buffer it already had
}

// TR1: the `instances` storage kept each draw's instances in depth order, so a camera turn that swapped two
// draws moved both draws' bytes and the frame re-sent the whole array. A draw now keeps its place, and only the
// bytes that changed cross to the GPU. Two instanced draws, one at each side of the origin: the camera stands on
// one side (A nearer), steps a little (the control: the order holds), then crosses to the other side (B nearer).
// Every pose change rewrites the uniform arena alike, so the cross must send what the control sent.
void instanceUploadIsStableAcrossACameraTurn() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    constexpr uint32_t countA = 300, countB = 200;
    const auto instanced = [&](uint32_t count, double roughness, double x) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->roughness = roughness;
        auto mesh = std::make_shared<InstancedMesh>(makeBoxGeometry(), material, count);
        mesh->count = count;
        mesh->frustumCulled = false;  // both draws stay in the frame whichever way the camera looks
        mesh->position.set(x, 0, 0);
        for (uint32_t i = 0; i < count; ++i) {
            Matrix4 placement;
            placement.makeTranslation(double(i % 20) * 0.2, double(i / 20) * 0.2, 0);
            mesh->setMatrixAt(i, placement);
        }
        mesh->instanceMatrix->setNeedsUpdate();
        scene.add(*mesh);
        return mesh;
    };
    const auto a = instanced(countA, 0.6, -4);
    const auto b = instanced(countB, 0.3, 4);
    DirectionalLight light{Color().setHex(0xffffff), 3};  // no shadows: two plain instanced draws
    light.position.set(3, 5, 8);
    scene.add(light);
    RenderDatabase database;
    const auto pose = [&](double x) {
        camera.position.set(x, 0, 12);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
    };
    const auto frameUpload = [&](double x) {
        pose(x);
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const uint64_t sent = renderer.gpu().queueWriteBytes() - before;
        renderer.poll();
        events.drain();
        return sent;
    };
    for (int warm = 0; warm < 4; ++warm) frameUpload(-12);  // capacity, storage buffers and pipelines ready
    const uint64_t still = frameUpload(-12);
    const uint64_t control = frameUpload(-12.5);  // a step: A stays nearer
    const uint64_t cross = frameUpload(12);       // B is nearer now: the order of the two draws swapped
    const uint64_t back = frameUpload(-12);       // and back
    const uint64_t packed = uint64_t{countA + countB} * 20 * sizeof(float);
    std::printf("instance upload over a camera turn: still %llu, control %llu, cross %llu, back %llu (both draws %llu)\n",
                static_cast<unsigned long long>(still), static_cast<unsigned long long>(control),
                static_cast<unsigned long long>(cross), static_cast<unsigned long long>(back),
                static_cast<unsigned long long>(packed));
    CHECK(still < control);  // a pose step does rewrite the uniform arena, so the control is a fair baseline
    CHECK(cross == control);
    CHECK(back == control);
    // Work bound: ten more swaps send what one step sends, so no slot or byte accumulates with frames.
    uint64_t total = 0;
    for (int turn = 0; turn < 10; ++turn) total += frameUpload(turn % 2 == 0 ? 12 : -12);
    CHECK(total == 10 * control);
    (void)a;
    (void)b;
}

// TR1: a draw that leaves the view keeps its place in the `instances` storage, so the draws that stay do not move and
// the draw costs nothing to come back. Two instanced draws, A nearer: B sits after A in the storage. A hidden, the old
// layout packed B to the front and re-sent it; A shown again, it re-sent both.
void instancePlacesSurviveADrawLeavingTheView() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    constexpr uint32_t countA = 300, countB = 200;
    const auto instanced = [&](uint32_t count, double roughness, double x) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->roughness = roughness;
        auto mesh = std::make_shared<InstancedMesh>(makeBoxGeometry(), material, count);
        mesh->count = count;
        mesh->frustumCulled = false;
        mesh->position.set(x, 0, 0);
        for (uint32_t i = 0; i < count; ++i) {
            Matrix4 placement;
            placement.makeTranslation(double(i % 20) * 0.2, double(i / 20) * 0.2, 0);
            mesh->setMatrixAt(i, placement);
        }
        mesh->instanceMatrix->setNeedsUpdate();
        scene.add(*mesh);
        return mesh;
    };
    const auto a = instanced(countA, 0.6, -4);
    const auto b = instanced(countB, 0.3, 4);
    DirectionalLight light{Color().setHex(0xffffff), 3};
    light.position.set(3, 5, 8);
    scene.add(light);
    RenderDatabase database;
    const auto frameUpload = [&](double x) {  // x < 0: A is nearer, so A is drawn first and B follows it
        camera.position.set(x, 0, 12);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const uint64_t sent = renderer.gpu().queueWriteBytes() - before;
        renderer.poll();
        events.drain();
        return sent;
    };
    for (int warm = 0; warm < 4; ++warm) frameUpload(-12);
    const uint64_t control = frameUpload(-12.5);
    a->setVisible(false);
    const uint64_t hidden = frameUpload(-12);
    const uint64_t hiddenStill = frameUpload(-12.5);
    a->setVisible(true);
    const uint64_t shown = frameUpload(-12);
    const uint64_t packedA = uint64_t{countA} * 20 * sizeof(float), packedB = uint64_t{countB} * 20 * sizeof(float);
    std::printf("instance upload over a draw leaving the view: control %llu, hidden %llu, hidden still %llu, shown %llu (A %llu, B %llu)\n",
                static_cast<unsigned long long>(control), static_cast<unsigned long long>(hidden),
                static_cast<unsigned long long>(hiddenStill), static_cast<unsigned long long>(shown),
                static_cast<unsigned long long>(packedA), static_cast<unsigned long long>(packedB));
    // The uniform arena shrinks and grows with the draw count, so allow it a few blocks; B's instances are 16000 bytes.
    CHECK(hidden < packedB);
    CHECK(hiddenStill < packedB);
    CHECK(shown < packedA);
    (void)b;
}

// A field or a crowd that comes into view outgrows the `instances` storage. The GPU copies what it holds to the larger
// buffer and only the new instances cross to it: sending all of them again stopped a large web game for 80 to 200 ms.
void instanceStorageGrowsWithoutASecondUpload() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    camera.position.set(0, 0, 12);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto instanced = [&](uint32_t count, double x) {
        auto mesh = std::make_shared<InstancedMesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard), count);
        mesh->count = count;
        mesh->frustumCulled = false;
        mesh->position.set(x, -2, 0);
        for (uint32_t i = 0; i < count; ++i) {
            Matrix4 placement;
            placement.makeTranslation(double(i % 20) * 0.2, double(i / 20) * 0.2, 0);
            mesh->setMatrixAt(i, placement);
        }
        mesh->instanceMatrix->setNeedsUpdate();
        scene.add(*mesh);
        return mesh;
    };
    DirectionalLight light{Color().setHex(0xffffff), 3};
    light.position.set(3, 5, 8);
    scene.add(light);
    const auto field = instanced(5000, -4), wood = instanced(4500, -3);
    RenderDatabase database;
    const auto frame = [&] {
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const uint64_t sent = renderer.gpu().queueWriteBytes() - before;
        renderer.poll();
        events.drain();
        return sent;
    };
    const auto picture = [&] {
        std::vector<uint8_t> pixels;
        bool done = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            CHECK(status == GpuStatus::Ok);
            pixels = std::move(px);
            done = true;
        });
        while (!done) { renderer.poll(); events.drain(); }
        return pixels;
    };
    for (int warm = 0; warm < 4; ++warm) frame();
    const auto alone = picture();
    CHECK(std::any_of(alone.begin(), alone.end(), [&](uint8_t c) { return c != alone[0] && c != 255; }));
    // The storage has room for twice the 9500 instances it began with. The first crowd fits, the second outgrows it and
    // is a small part of the whole, as a tile of grass that comes into view is.
    const uint64_t held = 14500 * 20 * sizeof(float), added = 5000 * 20 * sizeof(float);
    const auto fits = instanced(5000, 1);
    frame();
    const auto crowd = instanced(5000, 2);
    uint64_t sent = 0;
    for (int i = 0; i < 4; ++i) sent += frame();
    std::printf("instance storage growth: sent %llu, new instances %llu, held before %llu\n",
                static_cast<unsigned long long>(sent), static_cast<unsigned long long>(added), static_cast<unsigned long long>(held));
    CHECK(sent >= added);
    CHECK(sent < added + held / 2);
    fits->setVisible(false);
    crowd->setVisible(false);  // the field alone reads the bytes that the GPU copied
    for (int i = 0; i < 2; ++i) frame();
    CHECK(picture() == alone);
    (void)field;
    (void)wood;
}

// FM2: every draw's uniform block carries the frame's whole light and camera slab, so the plan used to
// evaluate those fields once per draw and the arena was re-uploaded in full every frame. The slab is now
// one block per program per frame, copied into each draw's slot, and the upload carries only the bytes
// that changed. Fixture: 8 boxes of one material under one sun and two point lights.
// The frame's uniform arena, the hash of its bytes and the channels a one-light channel flip moves, as the
// per-draw plan wrote them: recorded from the red run of this test, before the slab existed (FM2).
constexpr uint64_t kFrameSlabArenaBytes = 6144, kFrameSlabArenaHash = 0xf9d992cb77611044ull;
// The hash moved with three r188: cameraWorldMatrix joined the block, for the reflection its hemisphere light is read along.
// 2037 -> 2034 with three 0.187.0's physical lighting (73be3a6e9): the flip moves the same pixels, shaded r187's way.
constexpr int kFrameSlabLightFlipDiffers = 2034;
void frameSlabIsPerProgram() {
    struct SharedViewGuard {
        std::optional<std::string> prior;
        explicit SharedViewGuard(const char* value) {
            if (const char* current = std::getenv("TN_SHARED_VIEW_UNIFORM")) prior = current;
            setenv("TN_SHARED_VIEW_UNIFORM", value, 1);
        }
        ~SharedViewGuard() {
            if (prior) setenv("TN_SHARED_VIEW_UNIFORM", prior->c_str(), 1);
            else unsetenv("TN_SHARED_VIEW_UNIFORM");
        }
    } guard("0");
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 12);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    auto geometry = makeBoxGeometry();
    std::vector<std::shared_ptr<Mesh>> boxes;
    for (int i = 0; i < 8; ++i) {
        // A material of its own: a batch would collapse the eight draws into one, and its instance store
        // would upload every frame beside the arena this test measures.
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->roughness = 0.3 + 0.05 * i;
        auto box = std::make_shared<Mesh>(geometry, material);
        box->position.set(double(i % 4) * 1.6 - 2.4, double(i / 4) * 1.6 - 0.8, 0);
        scene.add(*box);
        boxes.push_back(box);
    }
    DirectionalLight sun{Color().setHex(0xffffff), 2.5};
    sun.position.set(3, 5, 8);
    scene.add(sun);
    PointLight lamp{Color().setHex(0xffd0a0), 30, 12};
    lamp.position.set(-3, 2, 4);
    scene.add(lamp);
    PointLight fill{Color().setHex(0x90c0ff), 20, 10};
    fill.position.set(3, -2, 4);
    scene.add(fill);
    RenderDatabase database;
    struct Frame {
        uint64_t upload = 0, evaluations = 0, uniforms = 0, hash = 0;
        uint32_t draws = 0;
    };
    const auto hashOf = [](std::span<const uint8_t> bytes) {
        uint64_t h = 0xcbf29ce484222325ull;  // FNV-1a: the arena's bytes, whatever wrote them
        for (const uint8_t byte : bytes) h = (h ^ byte) * 0x100000001b3ull;
        return h;
    };
    const auto frame = [&] {
        const uint64_t bytes = renderer.gpu().queueWriteBytes();
        const uint64_t evaluations = waste::counters().uniformFrameConstantEvaluations.load();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const Frame out{renderer.gpu().queueWriteBytes() - bytes,
                        waste::counters().uniformFrameConstantEvaluations.load() - evaluations,
                        renderer.lastFrame().uniformBytes, hashOf(renderer.frameUniformBytes()),
                        renderer.lastFrame().draws};
        renderer.poll();
        events.drain();
        return out;
    };
    const auto pixels = [&] {
        std::vector<uint8_t> out;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) out = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(out.size() == size_t{96} * 96 * 4);
        return out;
    };
    const auto differing = [](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
        int count = 0;
        for (std::size_t i = 0; i < a.size() && i < b.size(); ++i) count += a[i] != b[i];
        return count;
    };
    const auto pose = [&](double x) {
        camera.position.set(x, 0.2, 12);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
    };
    for (int warm = 0; warm < 4; ++warm) frame();  // programs, pipelines and the arena's slots
    // (a) a still frame with a moving camera: the arena is the one the per-draw plan wrote, byte for byte,
    // and no larger. The red run of this test recorded both.
    pose(0.4);
    const Frame moved = frame();
    std::printf("frame slab: arena %llu bytes %016llx, %u draws, %llu frame-constant evaluations "
                "(%llu upload), still %llu upload\n",
                static_cast<unsigned long long>(moved.uniforms), static_cast<unsigned long long>(moved.hash),
                moved.draws, static_cast<unsigned long long>(moved.evaluations),
                static_cast<unsigned long long>(moved.upload), static_cast<unsigned long long>(frame().upload));
    CHECK(moved.draws > 1);
    CHECK(moved.uniforms <= kFrameSlabArenaBytes);
    CHECK(moved.hash == kFrameSlabArenaHash);
    // (b) the light and camera fields are evaluated once per program, not once per draw: one draw and eight
    // draws of the same program cost the same.
    const Frame eight = frame();
    for (std::size_t i = 1; i < boxes.size(); ++i) boxes[i]->setVisible(false);
    const Frame one = frame();
    std::printf("frame slab: %llu evaluations for %u draws, %llu for %u draw\n",
                static_cast<unsigned long long>(eight.evaluations), eight.draws,
                static_cast<unsigned long long>(one.evaluations), one.draws);
    CHECK(one.draws < eight.draws);
    CHECK(eight.evaluations > 0);
    CHECK(eight.evaluations == one.evaluations);
    // (c) a frame where neither the camera nor an object moved uploads nothing: the arena's bytes are the ones
    // the GPU holds. A frame whose camera moved still rewrites every slot (the view is in each draw's block), so
    // its upload stays the arena's size; the still frame is the arena's worth fewer than it.
    const Frame still = frame();
    // The debug counter names the arena bytes a frame wrote, not the arena's size: a still frame reads
    // 0 there. It read the size (39 KB a frame on the stress lab's still pose, PRD-871) beside a 516-byte
    // real upload, so a profile chased an upload that did not exist.
    waste::setDebugEnabled(true);
    const uint64_t counted = waste::counters().uniformUploadBytes.load();
    const Frame stillAgain = frame();
    const uint64_t stillCounted = waste::counters().uniformUploadBytes.load() - counted;
    pose(0.9);
    const uint64_t movedCounted = waste::counters().uniformUploadBytes.load();
    const Frame movedAgain = frame();
    const uint64_t movedCountedBytes = waste::counters().uniformUploadBytes.load() - movedCounted;
    pose(0.4);
    frame();
    waste::setDebugEnabled(false);
    std::printf("frame slab: debug counter still %llu, moved %llu (queue writes %llu) of arena %llu\n",
                static_cast<unsigned long long>(stillCounted), static_cast<unsigned long long>(movedCountedBytes),
                static_cast<unsigned long long>(movedAgain.upload), static_cast<unsigned long long>(moved.uniforms));
    CHECK(stillCounted == 0);
    CHECK(movedCountedBytes > 0 && movedCountedBytes <= movedAgain.upload);
    std::printf("frame slab: still frames upload %llu and %llu bytes, a moved camera %llu of %llu\n",
                static_cast<unsigned long long>(still.upload), static_cast<unsigned long long>(stillAgain.upload),
                static_cast<unsigned long long>(moved.upload), static_cast<unsigned long long>(moved.uniforms));
    CHECK(still.upload <= moved.upload - moved.uniforms);
    CHECK(stillAgain.upload == still.upload);
    // Nothing else crosses either: the output pass's exposure block (4 bytes) was rewritten every frame (PRD-871).
    CHECK(still.upload == 0);
    CHECK(moved.upload <= moved.uniforms + still.upload);
    // (d) the same pose reaches the same pixels however the frame got there, and a light's channel flip moves
    // as many of them from a still arm as from a moved one: a stale slab would show here.
    for (auto& box : boxes) box->setVisible(true);
    pose(0.4);
    frame();
    frame();
    const std::vector<uint8_t> stillPixels = pixels();
    pose(-2.5);
    frame();
    pose(0.4);
    frame();
    frame();
    const std::vector<uint8_t> arrived = pixels();
    std::printf("frame slab: the same pose from two paths differs on %d channels\n",
                differing(stillPixels, arrived));
    CHECK(differing(stillPixels, arrived) == 0);
    lamp.color.setRGB(0.2, 0.4, 1.0);
    const Frame flipUpload = frame();  // one light's fields moved: the upload is their blocks, not the arena
    const std::vector<uint8_t> stillFlip = pixels();
    lamp.color.setHex(0xffd0a0);
    pose(-2.5);
    frame();
    pose(0.4);
    frame();
    frame();
    lamp.color.setRGB(0.2, 0.4, 1.0);
    frame();
    const std::vector<uint8_t> movedFlip = pixels();
    const int stillDiffers = differing(stillPixels, stillFlip), movedDiffers = differing(arrived, movedFlip);
    std::printf("frame slab: a one-light channel flip moves %d channels still, %d moved, and uploads %llu of "
                "%llu arena bytes\n",
                stillDiffers, movedDiffers, static_cast<unsigned long long>(flipUpload.upload),
                static_cast<unsigned long long>(flipUpload.uniforms));
    CHECK(stillDiffers > 0);
    CHECK(stillDiffers == movedDiffers);
    CHECK(stillDiffers == kFrameSlabLightFlipDiffers);
}

// The flat lane's compact fast path (RenderDatabase::projectCompact) must decide exactly what the
// general project() decides. The same population, flat and then made non-flat by one parented
// object, must give the same draws: hidden, other-layer, transparent, mirrored, callback and
// ordinary batching meshes alike.
bool sameFloats(const void* a, const void* b, std::size_t bytes) {
    const auto* x = static_cast<const float*>(a);
    const auto* y = static_cast<const float*>(b);
    for (std::size_t i = 0; i < bytes / sizeof(float); ++i)
        if (x[i] != y[i]) return false;  // numeric: the two lanes may differ in the sign of a zero
    return true;
}

void flatLaneEquivalence() {
    struct Population {
        Scene scene;
        Object3D parent, child;  // only the non-flat variant attaches them
        std::vector<std::shared_ptr<Mesh>> meshes;
        std::shared_ptr<BufferGeometry> geometry = makeBoxGeometry();
        explicit Population(bool flat) {
            for (int i = 0; i < 96; ++i) {
                auto material = std::make_shared<Material>(MaterialType::Standard);
                material->color.setRGB(double(i) / 96, 0.4, 0.2);
                material->roughness = i % 5 == 0 ? 0.5 : 0.75;  // two uniform groups
                material->transparent = i % 9 == 0;
                auto mesh = std::make_shared<Mesh>(geometry, material);
                mesh->position.set((i % 12 - 5.5) * 1.7, (i / 12 - 3.5) * 1.7, -double(i % 7));
                if (i % 10 == 0) mesh->scale.x = -1;  // mirrored: negative determinant
                if (i % 11 == 0) mesh->setLayerMask(2);  // not on the camera's layer
                if (i % 8 == 1) mesh->setVisible(false);
                if (i % 13 == 2)
                    mesh->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
                        [](const RenderCallbackArgs&, std::string&) { return true; });
                scene.add(*mesh);
                meshes.push_back(mesh);
            }
            if (!flat) {
                parent.add(child);
                scene.add(parent);
            }
        }
    };
    PerspectiveCamera camera(50, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 0, 24);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Population flatScene(true), generalScene(false);
    RenderDatabase flatDb, generalDb;
    for (int frame = 0; frame < 3; ++frame) {
        for (auto* population : {&flatScene, &generalScene})
            for (std::size_t i = 0; i < population->meshes.size(); ++i)
                population->meshes[i]->position.y += 0.05 * double(i % 4);  // they move, records stay
        LightState flatLights, generalLights;
        const auto flatItems = flatDb.prepare(flatScene.scene, camera, flatLights);
        auto generalItems = generalDb.prepare(generalScene.scene, camera, generalLights);
        CHECK(flatDb.diagnostics().empty() && generalDb.diagnostics().empty());
        CHECK(flatItems.size() == generalItems.size() && flatItems.size() > 3);
        CHECK(flatDb.lastBatches() == generalDb.lastBatches());
        CHECK(flatDb.rebuilds() == generalDb.rebuilds());
        for (std::size_t i = 0; i < std::min(flatItems.size(), generalItems.size()); ++i) {
            const DrawItem &a = flatItems[i], &b = generalItems[i];
            CHECK(a.instanceCount == b.instanceCount && a.transparent == b.transparent && a.matrixWorld == b.matrixWorld);
            CHECK(a.material->roughness == b.material->roughness && a.material->color == b.material->color);
            CHECK((a.instanceMatrices == nullptr) == (b.instanceMatrices == nullptr));
            if (a.instanceMatrices && b.instanceMatrices) {
                CHECK(a.instanceMatrices->byteLength() == b.instanceMatrices->byteLength());
                CHECK(sameFloats(a.instanceMatrices->data(), b.instanceMatrices->data(), a.instanceMatrices->byteLength()));
            }
            CHECK((a.instanceColors == nullptr) == (b.instanceColors == nullptr));
            if (a.instanceColors && b.instanceColors) {
                CHECK(a.instanceColors->byteLength() == b.instanceColors->byteLength());
                CHECK(sameFloats(a.instanceColors->data(), b.instanceColors->data(), a.instanceColors->byteLength()));
            }
        }
    }
}

// @invariant clip positions are asked for only by a frame that draws a second pipeline depth-Equal
// against the colour pass. Plain frames compile as three's do; under TRAA the colour programs and the
// velocity program are flagged together, and a program built before the toggle is not rebuilt in place.
void invariantScope() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    s.light.setCastShadow(true);  // a shadow depth program exists beside the colour program
    s.mesh.setCastShadow(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto flagged = [](const std::string& source) { return source.find("@invariant") != std::string::npos; };
    database.render(renderer, s.scene, s.camera);
    const auto plain = renderer.programVertexSources();
    CHECK(!plain.empty());
    for (const auto& [key, source] : plain) CHECK(!flagged(source));
    CHECK(std::any_of(plain.begin(), plain.end(), [](const auto& p) { return p.first.rfind("depth|", 0) == 0; }));
    renderer.setTraa(TraaOptions{});
    database.render(renderer, s.scene, s.camera);
    s.mesh.position.x = 0.25;
    database.render(renderer, s.scene, s.camera);
    std::size_t colour = 0, velocity = 0;
    for (const auto& [key, source] : renderer.programVertexSources()) {
        const bool before = std::any_of(plain.begin(), plain.end(), [&](const auto& p) { return p.first == key; });
        if (key.starts_with("traa-velocity|")) { ++velocity; CHECK(flagged(source)); }
        else if (key.rfind("depth|", 0) == 0) CHECK(!flagged(source));  // the shadow depth program shares its stage with nothing, TRAA or not
        else if (before) CHECK(!flagged(source));                         // built by the plain frame, untouched
        else { ++colour; CHECK(flagged(source)); }
    }
    CHECK(velocity == 1 && colour >= 1);  // the TRAA frame built its own flagged colour program beside the plain one
    // A steady TRAA frame makes no bind group: the velocity fill and the resolve made one each a frame before.
    database.render(renderer, s.scene, s.camera);
    const uint64_t groups = bindGroupsCreated();
    database.render(renderer, s.scene, s.camera);
    database.render(renderer, s.scene, s.camera);
    CHECK(bindGroupsCreated() == groups);
}

void directionalTarget() {
    Scene scene;
    PerspectiveCamera camera;
    DirectionalLight light;
    light.position.set(0, 3, 0);
    light.setCastShadow(true);
    scene.add(light);
    Object3D parent;
    parent.position.x = 1;
    parent.add(*light.target);
    scene.add(parent);
    light.target->position.x = 2;
    RenderDatabase database;
    database.shadowMapEnabled = true;
    LightState lights;
    database.prepare(scene, camera, lights);
    CHECK(lights.direct.size() == 1);
    if (lights.direct.empty()) return;
    CHECK(light.target->matrixWorld.elements[12] == 3);
    const double axis = 1 / std::sqrt(2.0);
    CHECK(std::abs(lights.direct[0].direction[0] + axis) < 1e-12);
    CHECK(std::abs(lights.direct[0].direction[1] - axis) < 1e-12);
    Vector3 direction;
    light.shadow.camera->getWorldDirection(direction);
    CHECK(std::abs(direction.x - axis) < 1e-12 && std::abs(direction.y + axis) < 1e-12);
    light.target->matrixWorldAutoUpdate = false;
    light.target->matrixWorld.makeTranslation(0, 1, 0);
    light.target->position.x = 10;
    database.prepare(scene, camera, lights);
    CHECK(lights.direct[0].direction[0] == 0 && lights.direct[0].direction[1] == 1);
}

// PRD-617: three reads `light.target.matrixWorld` as it stands, and only a scene traversal refreshes it. A
// target the game never added to the scene stays at the origin whatever its position says: the racing
// template's sun moves `key.target.position` with the car and, on stock three, still points at the origin.
void directionalTargetOutsideScene() {
    Scene scene;
    PerspectiveCamera camera;
    DirectionalLight light;
    light.position.set(30, 40, 0);
    light.setCastShadow(true);
    scene.add(light);
    light.target->position.set(30, 0, 0);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    LightState lights;
    database.prepare(scene, camera, lights);
    CHECK(lights.direct.size() == 1);
    if (lights.direct.empty()) return;
    CHECK(light.target->matrixWorld.elements[12] == 0);
    CHECK(std::abs(lights.direct[0].direction[0] - 0.6) < 1e-12);
    CHECK(std::abs(lights.direct[0].direction[1] - 0.8) < 1e-12);
    Vector3 direction;
    light.shadow.camera->getWorldDirection(direction);
    CHECK(std::abs(direction.x + 0.6) < 1e-12 && std::abs(direction.y + 0.8) < 1e-12);
    // In the scene, the same position is honoured: the sun now points straight down from the target.
    scene.add(*light.target);
    database.prepare(scene, camera, lights);
    CHECK(std::abs(lights.direct[0].direction[0]) < 1e-12 && std::abs(lights.direct[0].direction[1] - 1) < 1e-12);
}

// PRD-617: three applies `scene.fogNode` in place of `scene.fog`, to every material that takes fog. The draw
// item carries the node and no fog record, so the program mixes the node's colour and factor, not fogColor.
void sceneFogNode() {
    RenderDatabase database;
    Scene scene; PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100); camera.position.set(1, 2, 6);
    LightState lights;
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto mesh = std::make_shared<Mesh>(makeSphereGeometry(), material); scene.add(*mesh);
    scene.fog = std::make_shared<FogExp2>(Color(0.1, 0.4, 0.8), 0.003);
    scene.fogNode = shader::graph::vec4({shader::graph::uniform("hazeColor", shader::Type::vec(3), {0.1, 0.2, 0.3}), shader::graph::float_(0.5)});
    auto draws = database.prepare(scene, camera, lights);
    CHECK(draws.size() == 1); if (draws.size() != 1) return;
    CHECK(draws[0].nodes->fogNode == scene.fogNode && !draws[0].fog);
    material->fog = false;
    draws = database.prepare(scene, camera, lights);
    CHECK(!draws[0].nodes->fogNode && !draws[0].fog);
    material->fog = true; scene.fogNode = nullptr;
    draws = database.prepare(scene, camera, lights);
    CHECK(!draws[0].nodes->fogNode && draws[0].fog == scene.fog.get());
}

// A standard material with no envMap lights itself from NodeMaterial.envNode alone, and three scales that
// radiance by materialEnvIntensity: material.envMapIntensity when the material carries an envMap, else
// scene.environmentIntensity (MaterialProperties.js:23). The Strata ocean builds its whole sky in envNode and
// owns no envMap, so the program reads the factor on a draw whose envMap is null. Keyed on the envMap alone the
// factor was never written, the program read 0, and the author's radiance reached nothing: the sea drew black.
void envNodeWithoutEnvMapLightsTheMaterial() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene; PerspectiveCamera camera(55, 1.0, 0.1, 100);
    camera.position.set(0, 0, 3);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld(true);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    material->nodes.colorNode = shader::graph::vec3({shader::graph::float_(0)});
    material->nodes.envNode = shader::graph::vec3(
        {shader::graph::float_(1), shader::graph::float_(0), shader::graph::float_(0)});
    material->roughness = 0.2;
    scene.add(*std::make_shared<Mesh>(makeSphereGeometry(), material));
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    for (const std::string& d : database.diagnostics()) std::fprintf(stderr, "%s\n", d.c_str());
    CHECK(database.diagnostics().empty());
    const std::vector<uint8_t> px = read(renderer, events);
    CHECK(px.size() == 64 * 64 * 4);
    if (px.size() != 64 * 64 * 4) return;
    // The sphere fills the frame: the centre sees the radiance at normal incidence (F0 0.04, ~0.04 of red as
    // sRGB) and the rim sees it at grazing incidence. Both are red; black means the factor was never written.
    const size_t centre = size_t{32} * 64 * 4 + size_t{32} * 4;
    const size_t rim = size_t{32} * 64 * 4 + size_t{13} * 4;
    std::printf("envNode centre %d,%d,%d rim %d,%d,%d\n", px[centre], px[centre + 1], px[centre + 2], px[rim],
                px[rim + 1], px[rim + 2]);
    CHECK(px[centre] > 20 && px[centre] > px[centre + 1] + 10 && px[centre] > px[centre + 2] + 10);
    CHECK(px[rim] > px[centre]);

    // On the same draw, change the combine program and the reflectivity uniform independently.
    // White Lambert diffuse with irradiance pi/2 and AO 1/2 yields 1/4. Emissive is added last.
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    namespace g = shader::graph;
    for (const auto type : {MaterialType::Lambert, MaterialType::Phong}) {
        Scene room;
        RenderDatabase draws;
        auto lit = std::make_shared<Material>(type, true);
        lit->nodes.lightMapNode = g::vec3({g::float_(1.57079632679f)});
        lit->nodes.aoNode = g::float_(0.5f);
        lit->nodes.envNode = g::vec3({g::float_(0.5f)});
        lit->nodes.emissiveNode = g::vec3({g::float_(0.0625f)});
        room.add(*std::make_shared<Mesh>(makeSphereGeometry(), lit));
        const auto expect = [&](double combine, double reflectivity, double linear) {
            lit->setNumber(&Material::combine, combine);
            lit->setNumber(&Material::reflectivity, reflectivity);
            draws.render(renderer, room, camera, {0, 0, 0, 1});
            CHECK(draws.diagnostics().empty());
            const auto pixels = read(renderer, events);
            CHECK(pixels.size() == px.size());
            if (pixels.size() == px.size())
                for (size_t i = 0; i < 3; ++i) CHECK(std::abs(pixels[centre + i] - linear * 255) <= 2);
        };
        expect(0, 0.5, 0.25);
        expect(1, 0.5, 0.4375);
        expect(2, 0.5, 0.5625);
        expect(2, 0.0, 0.3125);
        expect(0, 1.0, 0.1875);
    }
}

// three's NodeMaterial.setupEnvironment takes material.envNode first (NodeMaterial.js:968-970), and
// MeshStandardNodeMaterial.js:110-116 falls back to the scene environment only when the material has no envNode.
// So a scene environment must not change a material that carries its own envNode: the Strata ocean builds its sky
// there. The program tested the scene environment first, so the author's sky was never read.
void envNodeBeatsSceneEnvironment() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    const auto draw = [&](bool sceneEnvironment) {
        Scene scene; PerspectiveCamera camera(55, 1.0, 0.1, 100);
        camera.position.set(0, 0, 3);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        scene.updateMatrixWorld(true);
        if (sceneEnvironment) {
            auto sky = std::make_shared<DataTexture>(); sky->mapping = 303; sky->width() = 128; sky->height() = 64;
            sky->data().resize(128 * 64 * 4, 255); sky->needsUpdate();
            scene.environment = sky;
        }
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->nodes.colorNode = shader::graph::vec3({shader::graph::float_(0)});
        material->nodes.envNode = shader::graph::vec3(
            {shader::graph::float_(1), shader::graph::float_(0), shader::graph::float_(0)});
        material->roughness = 0.2;
        scene.add(*std::make_shared<Mesh>(makeSphereGeometry(), material));
        RenderDatabase database;
        // The scene environment bakes lazily and a frame that waits for it draws nothing, so render until one draws.
        uint64_t drawn = 0;
        for (int frame = 0; frame < 5000 && drawn == 0; ++frame) {
            drawn = database.render(renderer, scene, camera, {0, 0, 0, 1});
            renderer.poll();
            events.drain();
            if (drawn == 0) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(drawn > 0);
        CHECK(database.diagnostics().empty());
        return read(renderer, events);
    };
    const std::vector<uint8_t> alone = draw(false);
    const std::vector<uint8_t> withScene = draw(true);
    CHECK(alone.size() == 64 * 64 * 4 && withScene.size() == alone.size());
    if (alone.size() != 64 * 64 * 4 || withScene.size() != alone.size()) return;
    const size_t centre = size_t{32} * 64 * 4 + size_t{32} * 4;
    const size_t rim = size_t{32} * 64 * 4 + size_t{13} * 4;
    std::printf("envNode alone centre %d,%d,%d rim %d,%d,%d; with scene environment centre %d,%d,%d rim %d,%d,%d\n",
                alone[centre], alone[centre + 1], alone[centre + 2], alone[rim], alone[rim + 1], alone[rim + 2],
                withScene[centre], withScene[centre + 1], withScene[centre + 2], withScene[rim], withScene[rim + 1],
                withScene[rim + 2]);
    for (size_t k = 0; k < 3; ++k) {
        CHECK(withScene[centre + k] == alone[centre + k]);
        CHECK(withScene[rim + k] == alone[rim + k]);
    }
}

// three draws a lit mesh whose geometry has no `normal` attribute: Normal.js supplies (0, 1, 0), and
// getGeometryRoughness returns zero. The draw item carries that fallback per vertex, including for the sailing sea.
void litMeshWithoutNormals() {
    RenderDatabase database;
    Scene scene; PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100); camera.position.set(1, 2, 6);
    LightState lights;
    auto geometry = makeSphereGeometry();
    const uint64_t vertices = geometry->attributes.at("position")->count();
    geometry->deleteAttribute("normal");
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto mesh = std::make_shared<Mesh>(geometry, material); scene.add(*mesh);
    auto draws = database.prepare(scene, camera, lights);
    CHECK(draws.size() == 1); if (draws.size() != 1) return;
    CHECK(draws[0].normals != nullptr);
    if (draws[0].normals == nullptr) return;
    CHECK(draws[0].normals->scalar() == Scalar::F32);
    CHECK(draws[0].normals->count() == vertices * 3);
    std::array<float, 3> normal{};
    for (uint64_t vertex = 0; vertex < vertices; ++vertex) {
        draws[0].normals->read(vertex * 3 * sizeof(float), normal.data(), sizeof normal);
        CHECK(normal[0] == 0 && normal[1] == 1 && normal[2] == 0);
    }
}

void invalidation() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    RenderDatabase database;
    database.render(renderer, s.scene, s.camera);
    const uint64_t first = database.rebuilds();
    CHECK(first == 1);
    auto& diagnostic = Material::diagnostics();
    const auto savedDiagnostic = diagnostic;
    diagnostic = {};

    for (int frame = 0; frame < 300; ++frame) database.render(renderer, s.scene, s.camera);
    CHECK(database.rebuilds() == first);  // an unchanged scene rebuilds nothing
    s.mesh.position.x = 0.5;  // a transform: the mesh's revision moves on the next updateMatrixWorld
    database.render(renderer, s.scene, s.camera);
    CHECK(database.rebuilds() == first);
    s.material->color.setRGB(0, 1, 0);
    s.material->needsUpdate();  // three's material.needsUpdate = true
    database.render(renderer, s.scene, s.camera);
    CHECK(database.rebuilds() == first + 1);
    s.scene.remove(s.mesh);  // a mesh that leaves the scene leaves the database
    database.render(renderer, s.scene, s.camera);
    s.scene.add(s.mesh);
    database.render(renderer, s.scene, s.camera);
    CHECK(database.rebuilds() == first + 2);
    for (int frame = 0; frame < 300; ++frame) database.render(renderer, s.scene, s.camera);
    CHECK(database.rebuilds() == first + 2);
    CHECK(diagnostic.recordRebuilds == 0 && diagnostic.graphRebuilds == 0);
    diagnostic.enabled = true;
    Mesh shared(s.mesh.geometry, s.material);
    s.scene.add(shared);
    RenderDatabase observed;
    observed.render(renderer, s.scene, s.camera);
    CHECK(diagnostic.recordRebuilds == observed.rebuilds() && diagnostic.recordRebuilds == 2);
    const auto rebuilt = diagnostic.recordRebuilds;
    s.material->needsUpdate();
    observed.render(renderer, s.scene, s.camera);
    CHECK(diagnostic.recordRebuilds == rebuilt + 2);
    CHECK(!diagnostic.threadCpuSupported || diagnostic.recordCpuNs > 0);
    diagnostic = savedDiagnostic;
}

// The alpha-transparency fixture as a scene: an OrthographicCamera, so WebGL clip z would put every
// plane behind the near plane — the WebGPU switch render() makes is what keeps them on screen —
// and transparent meshes sorted back to front by depth, renderOrder and Object3D.id.
void alphaScene() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(256, 128);
    Scene scene;
    OrthographicCamera camera(-2, 2, 1, -1, 0.1, 10);
    camera.position.z = 5;
    const auto big = makePlaneGeometry(1.6, 1.6), small = makePlaneGeometry(1, 1);
    struct Spec {
        std::shared_ptr<BufferGeometry> geometry;
        double r, g, b;
        bool transparent;
        double opacity, x, z;
        int renderOrder;
    };
    const Spec specs[] = {{big, 0, 0, 1, true, 0.5, 0.2, 0.5, 0},       {big, 0, 1, 0, true, 0.5, -0.3, 0, 0},
                          {big, 1, 0, 0, false, 1, -0.8, -0.5, 0},       {small, 1, 0, 1, true, 0.6, 1.35, -0.4, 2},
                          {small, 1, 1, 0, true, 0.6, 1.0, 0.4, 1}};
    std::vector<std::shared_ptr<Material>> materials;
    std::vector<std::unique_ptr<Mesh>> meshes;
    for (const Spec& s : specs) {
        materials.push_back(std::make_shared<Material>(MaterialType::Basic));
        Material& m = *materials.back();
        m.color.setRGB(s.r, s.g, s.b);
        m.transparent = s.transparent;
        m.opacity = s.opacity;
        meshes.push_back(std::make_unique<Mesh>(s.geometry, materials.back()));
        Mesh& mesh = *meshes.back();
        mesh.position.x = s.x;
        mesh.position.z = s.z;
        mesh.setRenderOrder(s.renderOrder);
        scene.add(mesh);
    }
    RenderDatabase database;
    database.render(renderer, scene, camera, {0.1, 0.1, 0.1, 1});
    const std::vector<uint8_t> px = read(renderer, events);
    const std::string png = std::string(TN_GOLDENS_DIR) + "/alpha-transparency.png";
    int w = 0, h = 0, c = 0;
    unsigned char* golden = stbi_load(png.c_str(), &w, &h, &c, 4);
    CHECK(golden && w == 256 && h == 128 && px.size() == 256 * 128 * 4);
    if (!golden || px.size() != 256 * 128 * 4) return;
    int worst = 0;
    for (size_t i = 0; i < px.size(); i += 4)
        for (int k = 0; k < 3; ++k) worst = std::max(worst, std::abs(int(px[i + k]) - int(golden[i + k])));
    stbi_image_free(golden);
    std::printf("scene alpha-transparency vs browser: worst %d\n", worst);
    CHECK(worst <= 1);
}

// The occlusion and the gather a screen-space effect computes belong to the opaque surface: both read that
// surface's depth and its normal. A translucent draw composites over it after the opaque pass, so under a sheet the
// frame's pixel is the draw's own light. Core restores that part after the occlusion instead of darkening it
// (world-environment.ts, the translucent restore: Unreal applies AO to the opaque lighting, before translucency).
// This is the engine's half of that contract. The target carries what the transparent draws composited, nothing an
// opaque draw wrote, and the sheet's value scales with its opacity. A post graph that reads "translucent" is what
// draws it: before this target existed the graph had no such input and the readback had nothing to show.
void translucentTarget() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(128, 96);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear out: the bytes are the sampled values
    // An opaque wall on the left, a translucent sheet in front of the empty background on the right, and a second
    // sheet behind the wall. Only the two in front of the depth buffer's surface may reach the target.
    Scene scene;
    OrthographicCamera camera(-2, 2, 1.5, -1.5, 0.1, 10);
    camera.position.z = 5;
    auto wallMaterial = std::make_shared<Material>(MaterialType::Basic);
    wallMaterial->color.setRGB(0.5, 0.5, 0.5);
    Mesh wall(makePlaneGeometry(1.2, 1.2), wallMaterial);
    wall.position.set(-0.9, 0, 0);
    scene.add(wall);
    auto sheetMaterial = std::make_shared<Material>(MaterialType::Basic);
    sheetMaterial->color.setRGB(0.4, 0.1, 0.1);
    sheetMaterial->transparent = true;
    Mesh sheet(makePlaneGeometry(1.2, 1.2), sheetMaterial);
    sheet.position.set(-0.2, 0, 1);  // over the wall's right edge and the empty background beside it
    scene.add(sheet);
    Mesh behind(makePlaneGeometry(1.2, 1.2), sheetMaterial);
    behind.position.set(-0.9, 0, -1);
    scene.add(behind);
    RenderDatabase database;
    // A post pass has to exist for the graph to sample an input (the real chain has the occlusion's and the gather's),
    // and the contact occlusion's supplies one. Its own value is nulled so the readback is the target itself.
    const auto depth = g::texture("depth", g::uv()), normal = g::texture("normal", g::uv());
    auto contact = g::gtaoEffect(depth, normal);
    contact->parameters["radius"] = {0.0001f};
    contact->parameters["reachPx"] = {32.0f};
    contact->parameters["thickness"] = {1.0f};
    contact->parameters["distanceFallOff"] = {0.0f};
    const auto frame = [&](double opacity) {
        sheetMaterial->opacity = opacity;
        scene.updateMatrixWorld(true);
        renderer.setPostGraph(g::add(g::texture("translucent", g::uv()),
                                     g::mul(g::swizzle(g::effectNode(contact), "x"), g::float_(0))));
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        const std::vector<uint8_t> px = read(renderer, events);
        CHECK(px.size() == size_t{128} * 96 * 4);
        // 32 px per world unit, mid-frame (y px 48): the wall alone, the wall under the sheet, the sheet alone.
        const auto at = [&](int x) {
            if (px.size() != size_t{128} * 96 * 4) return std::array<int, 3>{-1, -1, -1};
            const size_t i = (size_t{48} * 128 + size_t(x)) * 4;
            return std::array<int, 3>{int(px[i]), int(px[i + 1]), int(px[i + 2])};
        };
        return std::array{at(25), at(45), at(70)};
    };
    const auto half = frame(0.5), full = frame(1.0);
    const auto& wallOnly = half[0];
    const auto& overHalf = half[1];
    const auto& aloneHalf = half[2];
    const auto& overFull = full[1];
    const auto& aloneFull = full[2];
    std::fprintf(stderr, "translucent target: wall %d %d %d, over the wall a0.5 %d %d %d, alone a0.5 %d %d %d, "
                 "over a1.0 %d %d %d, alone a1.0 %d %d %d\n",
                 wallOnly[0], wallOnly[1], wallOnly[2], overHalf[0], overHalf[1], overHalf[2], aloneHalf[0],
                 aloneHalf[1], aloneHalf[2], overFull[0], overFull[1], overFull[2], aloneFull[0], aloneFull[1],
                 aloneFull[2]);
    // An opaque draw writes nothing here, and neither does a sheet behind the wall, which the depth test rejects.
    CHECK(wallOnly[0] <= 1 && wallOnly[1] <= 1 && wallOnly[2] <= 1);
    // The sheet in front is carried at its own colour times its opacity: 0.4 * 0.5 is 51 of 255, 0.4 is 102. Over the
    // wall the frame's own pixel is 114, so a target that fell back to the frame would be caught here.
    CHECK(overHalf[0] > 40 && overHalf[0] < 62);
    CHECK(aloneHalf[0] > 40 && aloneHalf[0] < 62);
    CHECK(overFull[0] > 92 && overFull[0] < 112 && aloneFull[0] > 92 && aloneFull[0] < 112);
    CHECK(std::abs(aloneHalf[0] * 2 - aloneFull[0]) <= 3);
    CHECK(aloneHalf[1] > 8 && aloneHalf[1] < 18 && aloneFull[1] > 19 && aloneFull[1] < 32);
}

// A draw's render-list depth is its geometry's bounding-sphere centre in world space, not its object
// origin. three r187 reads the centre when it culls and sorts (renderers/common/StandardDrawingPipeline.js
// :236-241: `geometry.boundingSphere.center` through `object.matrixWorld`) and draws transparent items
// back to front by it (RenderList.js:45-63, reversePainterSortStable). The platformer's waterfall is the
// case that tells the two keys apart: the inner sheet sits 0.25 m nearer the camera than the outer one,
// and its narrower arc carries its bounding-sphere centre farther, so origin order puts the pale inner
// sheet on top and washes the sheet out.
// Two overlapping half-opaque quads prove the key without the waterfall: the same red quad, twice, once
// placed by its object and once with the same 2 m baked into its vertices. Both are one picture to the
// eye, so both must give one pixel; only the geometry-centre key draws them in the same order.
void batchOrderOmitsOnlyIneligibleOpaqueDraws() {
    CameraState camera;
    for (int i : {0, 5, 10, 15}) camera.matrixWorldInverse[i] = camera.projectionMatrix[i] = 1;
    std::array<DrawItem, 6> d{};
    for (int i = 0; i < 6; ++i) {
        d[i].matrixWorld = camera.matrixWorldInverse;
        d[i].matrixWorld[14] = i;
        d[i].castShadow = false;
    }
    d[1].batchable = d[2].batchable = true;
    d[2].castShadow = true;
    std::vector<float> palette;
    d[3].boneMatrices = &palette;
    d[4].transparent = d[5].transparent = true;
    d[4].castShadow = true;  // even an unbatchable transparent separates two blend runs
    const auto full = Renderer::sortDraws(d, camera);
    const auto normal = Renderer::sortDraws(d, camera, Renderer::BatchFilter::Standard);
    const auto pages = Renderer::sortDraws(d, camera, Renderer::BatchFilter::Virtual);
    CHECK(full.size() == 6 && normal.size() == 5 && pages.size() == 4);
    if (full.size() != 6 || normal.size() != 5 || pages.size() != 4) return;
    CHECK(std::equal(normal.begin(), normal.end(), full.begin() + 1));
    CHECK(pages.front() == full[1]);
    CHECK(std::equal(pages.begin() + 1, pages.end(), full.begin() + 3));
}

void transparentSortUsesTheGeometryCenter() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear out: the bytes are the sampled values
    // z 2 over z 1, neither writing depth, so the pixel is whichever of them the render list draws last.
    const auto pixel = [&](bool translateTheVertices) {
        Scene scene;
        OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
        camera.position.z = 5;
        auto red = std::make_shared<Material>(MaterialType::Basic);
        red->color.setRGB(1, 0, 0);
        red->transparent = true;
        red->opacity = 0.5;
        red->depthWrite = false;
        auto blue = std::make_shared<Material>(MaterialType::Basic);
        blue->color.setRGB(0, 0, 1);
        blue->transparent = true;
        blue->opacity = 0.5;
        blue->depthWrite = false;
        const auto redGeometry = makePlaneGeometry(2, 2);
        Mesh redQuad(redGeometry, red), blueQuad(makePlaneGeometry(2, 2), blue);
        if (translateTheVertices) redGeometry->translate(0, 0, 2);  // the origin stays at z 0
        else redQuad.position.z = 2;
        blueQuad.position.z = 1;
        scene.add(redQuad);
        scene.add(blueQuad);
        RenderDatabase database;
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        const std::vector<uint8_t> px = read(renderer, events);
        CHECK(px.size() == size_t{64} * 48 * 4);
        if (px.size() != size_t{64} * 48 * 4) return std::array<int, 3>{-1, -1, -1};
        const size_t at = (size_t{24} * 64 + 32) * 4;
        return std::array<int, 3>{int(px[at]), int(px[at + 1]), int(px[at + 2])};
    };
    const std::array<int, 3> placed = pixel(false), baked = pixel(true);
    std::fprintf(stderr, "transparent sort key: object at z 2 %d %d %d, vertices at z 2 %d %d %d\n", placed[0], placed[1],
                 placed[2], baked[0], baked[1], baked[2]);
    CHECK(placed == baked);
}

// A material edited every frame (a wind time, a pulsing colour) refreshes its draw in full every frame. The
// refresh re-keyed the draw's sort depth by walking every vertex of a geometry with no bounding sphere: the MCP
// forest spent 7.8 % of its post-reveal CPU in BufferAttribute::getComponent under sortCenterOf, every frame.
// The centre depends on the geometry alone, so it is taken once per geometry revision and position write.
void sortCenterWalksTheVerticesOncePerGeometryEdit() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    auto material = std::make_shared<Material>(MaterialType::Basic);
    const auto geometry = makePlaneGeometry(2, 2);
    Mesh quad(geometry, material);
    quad.frustumCulled = false;  // as grass and water draw: no cull, so nothing computes the sphere
    scene.add(quad);
    RenderDatabase database;
    const auto passes = [] { return projection::detail::sortCenterPassCount().load(); };
    const uint64_t before = passes();
    for (int frame = 0; frame < 4; ++frame) {
        material->color.setRGB(0.2 * frame, 0.5, 0.5);  // moves the material signature: a full refresh
        database.render(renderer, scene, camera, {0, 0, 0, 1});
    }
    const uint64_t steady = passes() - before;
    // A vertex write, then the next refresh: the cached centre must not outlive the vertices it was taken from.
    geometry->getAttribute("position")->setNeedsUpdate();
    material->color.setRGB(0.9, 0.5, 0.5);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const uint64_t written = passes() - before - steady;
    std::fprintf(stderr, "sort centre passes: %llu over 4 refreshed frames, %llu after a position write\n",
                 (unsigned long long)steady, (unsigned long long)written);
    CHECK(geometry->boundingSphere == nullptr);  // the walk ran on a sphere-less geometry, as the forest's did
    CHECK(steady == 1);
    CHECK(written == 1);
}

// three packs a geometry's morph targets into its morph texture once (src/nodes/accessors/Morph.js:93-199) and reuses
// it; the renderer repacked every component of every target each frame, for each morphed draw. The pack follows
// the geometry: a still frame reuses it, and a write to a target repacks it on the next frame.
void morphTargetsPackOncePerTargetWrite() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    const auto geometry = makePlaneGeometry(2, 2);
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->morphPositions.push_back(BufferAttribute::fromFloats(std::vector<double>(vertices * 3, 0.25), 3));
    Mesh quad(geometry, std::make_shared<Material>(MaterialType::Basic));
    quad.morphTargetInfluences = {0.5};
    scene.add(quad);
    RenderDatabase database;
    const uint64_t before = renderer.morphPackCount();
    for (int frame = 0; frame < 4; ++frame) database.render(renderer, scene, camera, {0, 0, 0, 1});
    const uint64_t still = renderer.morphPackCount() - before;
    geometry->morphPositions[0]->setXYZ(0, 1, 1, 1);
    geometry->morphPositions[0]->setNeedsUpdate();
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const uint64_t written = renderer.morphPackCount() - before - still;
    std::fprintf(stderr, "morph packs: %llu over 4 still frames, %llu after a target write\n", (unsigned long long)still,
                 (unsigned long long)written);
    CHECK(still == 1);
    CHECK(written == 1);
    CHECK(geometry->morphPacked_.size() == vertices * 4);
    CHECK(geometry->morphPacked_[0] == 1.0f && geometry->morphPacked_[4] == 0.25f);  // the write reached the pack
    // Two faces of one model read one copy, and a face at rest keeps it: the shader reads before it weighs.
    Mesh twin(geometry, std::make_shared<Material>(MaterialType::Basic));
    twin.morphTargetInfluences = {0.25};
    twin.position.x = 0.5;
    scene.add(twin);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    std::fprintf(stderr, "morph floats of two draws: %zu of %zu\n", renderer.morphDataFloats(), geometry->morphPacked_.size());
    CHECK(renderer.morphDataFloats() == geometry->morphPacked_.size());
    quad.morphTargetInfluences = twin.morphTargetInfluences = {0};
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(renderer.morphDataFloats() == geometry->morphPacked_.size());
}

// An unported physical layer (sheen, transmission, iridescence, dispersion) is drawn as the plain PBR surface under
// it and named once per layer (TN_NATIVE_MATERIAL_APPROXIMATED), never hidden. Skipping the mesh (PRD-514 decision 4)
// left a game with only its page background: about 1 in 10 asset-library models carries one of these layers, and a
// glass crystal was the whole scene's subject (owner, 2026-12-02: "should fix this").
void materialUnsupported() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    auto glass = std::make_shared<Material>(MaterialType::Physical);
    glass->color.setRGB(0.8, 0.35, 0.2);
    glass->transmission = 1;
    glass->sheen = 0.5;
    s.mesh.material = glass;
    RenderDatabase database;
    database.render(renderer, s.scene, s.camera);
    int named = 0;
    for (const std::string& d : database.diagnostics()) {
        std::fprintf(stderr, "%s\n", d.c_str());
        named += d.rfind("TN_NATIVE_MATERIAL_APPROXIMATED MeshPhysicalMaterial: TN_MATERIAL_UNSUPPORTED ", 0) == 0 &&
                 (d.find("sheen") != std::string::npos || d.find("transmission") != std::string::npos);
    }
    CHECK(named == 2);
    CHECK(database.diagnostics().size() == 2);
    std::vector<uint8_t> pixels;
    bool read = false;
    renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
        if (status == GpuStatus::Ok) pixels = std::move(px);
        read = true;
    });
    for (int i = 0; i < 5000 && !read; ++i) {
        renderer.poll();
        events.drain();
        if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    // The glass sphere at the centre draws: its pixel is not the clear colour.
    const size_t centre = (size_t{24} * 64 + 32) * 4;
    CHECK(pixels.size() == size_t{64} * 48 * 4 && (pixels[centre] | pixels[centre + 1] | pixels[centre + 2]) != 0);
    // The start's warm-up compiles the same scene: it threw on the first diagnostic, so one glass model cancelled
    // the warm-up of every pipeline. It compiles them and keeps the note for the caller to name.
    RenderDatabase compiling;
    bool compiled = false;
    try {
        compiled = !compiling.compileAsync(renderer, s.scene, s.camera).empty();
    } catch (const std::exception& error) {
        std::fprintf(stderr, "compileAsync threw: %s\n", error.what());
    }
    CHECK(compiled);
    CHECK(compiling.diagnostics().size() == 2);
}

// A material whose program cannot be built is refused by name and skipped, every frame it is drawn,
// and the rest of the frame still draws, as three logs a shader error and draws the rest of the scene.
// Two ways to fail: a type error leaves construction diagnostics, a varying conflict throws.
void shaderInvalid() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    auto typed = std::make_shared<Material>(MaterialType::Standard);
    typed->nodes.colorNode = g::add(g::vec4({g::float_(1), g::float_(0), g::float_(0), g::float_(1)}),
                                    g::vec2({g::float_(1), g::float_(1)}));
    auto clashing = std::make_shared<Material>(MaterialType::Basic);
    const auto position = g::positionLocal();
    clashing->nodes.colorNode = g::vec4({g::add(g::varying(position, "dup"), g::varying(g::mul(position, g::float_(2)), "dup")),
                                         g::float_(1)});
    Mesh typedMesh{s.geometry, typed}, clashingMesh{s.geometry, clashing};
    typedMesh.position.x = 1.5;
    clashingMesh.position.x = -1.5;
    s.scene.add(typedMesh);
    s.scene.add(clashingMesh);
    RenderDatabase database;
    for (int frame = 0; frame < 2; ++frame) {
        database.render(renderer, s.scene, s.camera);
        int refused = 0;
        bool reasons = false;
        for (const std::string& d : renderer.diagnostics()) {
            if (d.rfind("TN_NATIVE_SHADER_INVALID: material program", 0) != 0) continue;
            ++refused;
            reasons = reasons || d.find("TN_TSL_TYPE") != std::string::npos;
        }
        CHECK(refused == 2 && reasons);
        CHECK(database.diagnostics().empty());
    }
    std::vector<uint8_t> pixels;
    bool read = false;
    renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
        if (status == GpuStatus::Ok) pixels = std::move(px);
        read = true;
    });
    for (int i = 0; i < 5000 && !read; ++i) {
        renderer.poll();
        events.drain();
        if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    // The valid sphere at the centre still draws: its pixel is not the clear colour.
    const size_t centre = (size_t{24} * 64 + 32) * 4;
    CHECK(pixels.size() == size_t{64} * 48 * 4 && (pixels[centre] | pixels[centre + 1] | pixels[centre + 2]) != 0);
}

// three's TSL `time` is the renderer's elapsed seconds, refreshed every frame (PRD-547): a colour that
// reads it changes between two frames drawn 120 ms apart.
void timeUniform() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    auto pulse = std::make_shared<Material>(MaterialType::Basic);
    const auto time = g::uniform("time", shader::Type::f32());  // the shared TSL table's `time`
    pulse->nodes.colorNode = g::vec4({g::fract(g::mul(time, g::float_(10))), g::float_(0), g::float_(0), g::float_(1)});
    s.mesh.material = pulse;
    RenderDatabase database;
    const auto red = [&] {
        database.render(renderer, s.scene, s.camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{64} * 48 * 4);
        return pixels[(size_t{24} * 64 + 32) * 4];
    };
    const uint8_t first = red();
    std::this_thread::sleep_for(std::chrono::milliseconds(120));
    const uint8_t second = red();
    std::fprintf(stderr, "time uniform: red %u then %u\n", unsigned(first), unsigned(second));
    CHECK(first != second);
}

// A FloatType target keeps float32: auto exposure feeds its last value back through one, and a half
// float rounded each frame stalled the adaptation 0.006 to 0.009 stops short of its target. A device
// without float32-blendable stores it as half instead (blending into RGBA32Float would fail validation),
// reports that on the target, and a read still returns float32 rows.
void drawFloatTarget(bool forceHalf) {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.forceHalfFloatTargets(forceHalf);
    renderer.setSize(64, 64);
    const bool expectFloat32 = !forceHalf && wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_Float32Blendable);
    const auto target = RenderTarget::make(4, 4, kTextureFloatType);
    Scene inner;
    OrthographicCamera innerCamera(-1, 1, 1, -1, 0.1, 10);
    innerCamera.position.z = 5;
    innerCamera.updateMatrixWorld();
    // A half-transparent blue square over the whole target: a blended draw into the FloatType target.
    auto blue = std::make_shared<Material>(MaterialType::Basic);
    blue->color.setRGB(0, 0, 1);
    blue->transparent = true;
    blue->opacity = 0.5;
    Mesh square(makePlaneGeometry(4, 4), blue);
    inner.add(square);
    inner.updateMatrixWorld(true);
    // 1 + 2^-12 and 2^-12 + 2^-24 need more than half float's 11 significant bits.
    const double high = 1.0 + std::ldexp(1.0, -12), low = std::ldexp(1.0, -12) + std::ldexp(1.0, -24);
    CHECK(renderToTarget(renderer, *target, inner, innerCamera, {high, low, 0.5, 1}, false).empty());
    CHECK(target->halfPrecision == !expectFloat32);
    std::vector<uint8_t> region;
    bool done = false;
    CHECK(readRenderTarget(*target, 0, 0, 4, 4, [&](GpuStatus status, std::vector<uint8_t> bytes) {
        CHECK(status == GpuStatus::Ok);
        region = std::move(bytes);
        done = true;
    }) == GpuStatus::Ok);
    for (int i = 0; i < 5000 && !done; ++i) {
        renderer.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(region.size() == size_t{4} * 4 * 16);  // float32 rows either way
    if (region.size() == size_t{4} * 4 * 16) {
        float texel[4];
        std::memcpy(texel, region.data() + (size_t{1} * 4 + 1) * 16, sizeof texel);
        std::fprintf(stderr, "float target (%s): %.9g %.9g %.9g\n", expectFloat32 ? "float32" : "half", texel[0], texel[1], texel[2]);
        // Half-opaque blue over (high, low, 0.5): red and green keep half of the clear, blue mixes toward 1.
        const float red = float(high) * 0.5f, green = float(low) * 0.5f, blueMix = 0.75f;
        const float tolerance = expectFloat32 ? 1e-6f : 2e-3f;
        CHECK(std::abs(texel[0] - red) <= tolerance && std::abs(texel[1] - green) <= tolerance &&
              std::abs(texel[2] - blueMix) <= tolerance);
        if (expectFloat32) CHECK(texel[0] == red);  // the half rounding of 1 + 2^-12 halved would differ
    }
}

void floatRenderTargetKeepsFloat32() { drawFloatTarget(false); }
void floatRenderTargetFallsBackToHalf() { drawFloatTarget(true); }

// PRD-551: a game's RenderTarget. A render into it writes the linear scene colour (no tone mapping, no
// output transform, as r185 writes a target); readRenderTarget returns a region of it; a material whose
// map is `target.texture` samples it; and a frame that renders the target and then the scene adds no
// setup work after warm-up.
float halfToFloat(uint16_t h) {
    const uint32_t sign = (h >> 15) & 1, exponent = (h >> 10) & 31, mantissa = h & 1023;
    float value = exponent == 0 ? std::ldexp(float(mantissa), -24)
                : exponent == 31 ? std::numeric_limits<float>::infinity()
                                 : std::ldexp(float(mantissa | 1024), int(exponent) - 25);
    return sign ? -value : value;
}

// three's array target (RenderTarget depth > 1, PRD-858): each draw writes the layer it names, an MRT attachment's too,
// and a draw with generateMipmaps on builds every layer's chain (three's finishRender), as the impostor bake needs.
void arrayRenderTarget() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    const auto target = RenderTarget::make(32, 32, kTextureHalfFloatType, 2);
    target->layers = 2;
    for (const auto& attachment : target->more) attachment->layers = 2;
    const auto mipmaps = [&](bool on) {
        for (const auto& texture : RenderTarget::texturesOf(*target)) {
            texture->minFilter = uint16_t(TextureFilter::LinearMipmapLinear);
            texture->array = true;
            texture->generateMipmaps = on;
        }
    };
    Scene empty;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    mipmaps(false);
    CHECK(renderToTarget(renderer, *target, empty, camera, {1, 0, 0, 1}, false, false, true, true, 0).empty());
    mipmaps(true);
    CHECK(renderToTarget(renderer, *target, empty, camera, {0, 1, 0, 1}, false, false, true, true, 1).empty());
    CHECK(!renderToTarget(renderer, *target, empty, camera, {0, 0, 1, 1}, false, false, true, true, 2).empty());
    const auto texel = [&](RenderTarget& from, uint32_t layer, uint32_t level) {
        std::array<float, 4> rgb{-1, -1, -1, -1};
        bool done = false;
        CHECK(readRenderTarget(from, 0, 0, 1, 1, [&](GpuStatus status, std::vector<uint8_t> bytes) {
            if (status == GpuStatus::Ok && bytes.size() == 8)
                for (int c = 0; c < 4; ++c) {
                    uint16_t bits = 0;
                    std::memcpy(&bits, bytes.data() + c * 2, 2);
                    rgb[c] = halfToFloat(bits);
                }
            done = true;
        }, layer, level) == GpuStatus::Ok);
        for (int i = 0; i < 5000 && !done; ++i) {
            renderer.poll();
            events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        return rgb;
    };
    {
        const auto red = texel(*target, 0, 0), green = texel(*target, 1, 0);
        const auto redTip = texel(*target, 0, 5), greenTip = texel(*target, 1, 5);  // the 1x1 level
        std::fprintf(stderr, "array target: layer 0 %.3f %.3f (tip %.3f %.3f), layer 1 %.3f %.3f (tip %.3f %.3f)\n",
                     red[0], red[1], redTip[0], redTip[1], green[0], green[1], greenTip[0], greenTip[1]);
        CHECK(red[0] == 1.0f && red[1] == 0.0f);
        CHECK(green[0] == 0.0f && green[1] == 1.0f);
        CHECK(std::abs(redTip[0] - 1.0f) < 1e-3f && redTip[1] < 1e-3f);
        CHECK(std::abs(greenTip[1] - 1.0f) < 1e-3f && greenTip[0] < 1e-3f);
    }
    {
        // three r188's SkyMesh bakes its cloud noise into a plain target with generateMipmaps: one image, a full chain.
        const auto chained = RenderTarget::make(32, 32, kTextureHalfFloatType);
        chained->texture->minFilter = uint16_t(TextureFilter::LinearMipmapLinear);
        chained->texture->generateMipmaps = true;
        CHECK(renderToTarget(renderer, *chained, empty, camera, {1, 0, 0, 1}, false).empty());
        const auto image = texel(*chained, 0, 0), tip = texel(*chained, 0, 5);
        CHECK(image[0] == 1.0f && image[1] == 0.0f);
        CHECK(std::abs(tip[0] - 1.0f) < 1e-3f && tip[1] < 1e-3f);
        CHECK(renderTargetView(renderer, *chained) != nullptr);
        clearRenderTarget(renderer, *chained, {0, 1, 0, 1}, true, false);
        const auto cleared = texel(*chained, 0, 5);
        CHECK(cleared[0] < 1e-3f && std::abs(cleared[1] - 1.0f) < 1e-3f);
    }
    // three's WebGPUBackend clears every attachment after the first to (0, 0, 0, 1), whatever the renderer's clear
    // colour. The impostor bake clears to (0, 0, 0, 0) and keeps its depth numerator in the second attachment's
    // alpha, so an empty texel must read alpha one there, or every mip that blends a crown edge with empty space
    // decodes a wrong depth and the far impostor smears across its quad.
    for (uint32_t layer : {0u, 1u})
        for (uint32_t level : {0u, 5u}) {
            const auto second = texel(*target->more[0], layer, level);
            std::fprintf(stderr, "array target second attachment: layer %u level %u %.3f %.3f %.3f %.3f\n", layer, level,
                         second[0], second[1], second[2], second[3]);
            CHECK(second[0] == 0.0f && second[1] == 0.0f && second[2] == 0.0f && std::abs(second[3] - 1.0f) < 1e-3f);
        }
    CHECK(readRenderTarget(*target, 0, 0, 1, 1, [](GpuStatus, std::vector<uint8_t>) {}, 2, 0) == GpuStatus::OutOfRange);
    const auto plain = RenderTarget::make(8, 8, kTextureHalfFloatType);  // one layer: only layer 0 draws
    CHECK(!renderToTarget(renderer, *plain, empty, camera, {0, 0, 1, 1}, false, false, true, true, 1).empty());
    // The bake's capture material: mrtNode `output` is three's diffuseColor, the colour and opacity after the map,
    // written into the target texture named "output".
    const auto baked = RenderTarget::make(8, 8, kTextureHalfFloatType);
    baked->texture->name = "output";
    auto standard = std::make_shared<Material>(MaterialType::Standard);
    standard->color.setRGB(0.5, 0.25, 1);
    standard->nodes.mrt.push_back({"output", shader::graph::materialInput("diffuseColor", shader::Type::vec(4))});
    Mesh card(makePlaneGeometry(2, 2), standard);
    Scene captured;
    captured.add(card);
    captured.updateMatrixWorld(true);
    CHECK(renderToTarget(renderer, *baked, captured, camera, {0, 0, 0, 0}, false).empty());
    const auto diffuse = texel(*baked, 0, 0);
    std::fprintf(stderr, "diffuseColor into output: %.3f %.3f %.3f\n", diffuse[0], diffuse[1], diffuse[2]);
    CHECK(std::abs(diffuse[0] - 0.5f) < 2e-3f && std::abs(diffuse[1] - 0.25f) < 2e-3f && std::abs(diffuse[2] - 1.0f) < 2e-3f);
    // A colorNode replaces the material colour in three's diffuseColor, so the scene MRT's albedo target reads the
    // node's colour. The engine refused the whole program (TN_NATIVE_DIFFUSE_COLOR), and grass with a colorNode drew black.
    const auto noded = RenderTarget::make(8, 8, kTextureHalfFloatType);
    noded->texture->name = "output";
    auto tinted = std::make_shared<Material>(MaterialType::Standard);
    tinted->nodes.colorNode = shader::graph::vec4({shader::graph::float_(0.2), shader::graph::float_(0.6), shader::graph::float_(0.4), shader::graph::float_(1)});
    tinted->nodes.mrt.push_back({"output", shader::graph::materialInput("diffuseColor", shader::Type::vec(4))});
    Mesh tintedCard(makePlaneGeometry(2, 2), tinted);
    Scene tintedScene;
    tintedScene.add(tintedCard);
    tintedScene.updateMatrixWorld(true);
    CHECK(renderToTarget(renderer, *noded, tintedScene, camera, {0, 0, 0, 0}, false).empty());
    const auto fromNode = texel(*noded, 0, 0);
    std::fprintf(stderr, "colorNode diffuseColor into output: %.3f %.3f %.3f\n", fromNode[0], fromNode[1], fromNode[2]);
    CHECK(std::abs(fromNode[0] - 0.2f) < 2e-3f && std::abs(fromNode[1] - 0.6f) < 2e-3f && std::abs(fromNode[2] - 0.4f) < 2e-3f);
}

void renderTarget() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear out: the bytes are the sampled values
    // The target's scene: cleared to (0.25, 0.5, 0.75), with an unlit red square over its middle half.
    const auto target = RenderTarget::make(32, 32, kTextureHalfFloatType);
    Scene inner;
    OrthographicCamera innerCamera(-1, 1, 1, -1, 0.1, 10);
    innerCamera.position.z = 5;
    innerCamera.updateMatrixWorld();
    auto red = std::make_shared<Material>(MaterialType::Basic);
    red->color.setRGB(1, 0, 0);
    Mesh square(makePlaneGeometry(1, 1), red);
    inner.add(square);
    inner.updateMatrixWorld(true);
    // The main scene: one plane filling the view, mapped with the target's texture.
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    auto mapped = std::make_shared<Material>(MaterialType::Basic);
    mapped->maps["map"] = target->texture;
    Mesh plane(makePlaneGeometry(2, 2), mapped);
    scene.add(plane);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    const auto frame = [&] {
        const uint64_t outputs = outputPassesRecorded();
        const auto refused = renderToTarget(renderer, *target, inner, innerCamera, {0.25, 0.5, 0.75, 1}, false);
        CHECK(refused.empty());
        // The target is read as linear scene colour: a tone-mapped output image of it would be drawn and never read.
        CHECK(outputPassesRecorded() == outputs);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        CHECK(outputPassesRecorded() == outputs + 1);
    };
    frame();
    // The target's own pixels: a corner is the clear colour, the middle is the red square.
    std::vector<uint8_t> region;
    bool done = false;
    CHECK(readRenderTarget(*target, 0, 0, 32, 32, [&](GpuStatus status, std::vector<uint8_t> bytes) {
        CHECK(status == GpuStatus::Ok);
        region = std::move(bytes);
        done = true;
    }) == GpuStatus::Ok);
    for (int i = 0; i < 5000 && !done; ++i) {
        renderer.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(region.size() == size_t{32} * 32 * 8);
    const auto texel = [&](uint32_t x, uint32_t y, int channel) {
        uint16_t bits = 0;
        std::memcpy(&bits, region.data() + (size_t(y) * 32 + x) * 8 + channel * 2, 2);
        return halfToFloat(bits);
    };
    if (region.size() == size_t{32} * 32 * 8) {
        std::fprintf(stderr, "render target: corner %.3f %.3f %.3f, middle %.3f %.3f %.3f\n", texel(1, 1, 0),
                     texel(1, 1, 1), texel(1, 1, 2), texel(16, 16, 0), texel(16, 16, 1), texel(16, 16, 2));
        CHECK(std::abs(texel(1, 1, 0) - 0.25f) < 1e-3f && std::abs(texel(1, 1, 1) - 0.5f) < 1e-3f &&
              std::abs(texel(1, 1, 2) - 0.75f) < 1e-3f);
        CHECK(texel(16, 16, 0) == 1.0f && texel(16, 16, 1) == 0.0f && texel(16, 16, 2) == 0.0f);
    }
    // The main frame samples it: the plane's middle is red, its corner the clear colour.
    const std::vector<uint8_t> px = read(renderer, events);
    CHECK(px.size() == size_t{64} * 64 * 4);
    if (px.size() == size_t{64} * 64 * 4) {
        const auto at = [&](int x, int y, int c) { return int(px[(size_t(y) * 64 + x) * 4 + c]); };
        std::fprintf(stderr, "sampled: corner %d %d %d, middle %d %d %d\n", at(2, 2, 0), at(2, 2, 1), at(2, 2, 2),
                     at(32, 32, 0), at(32, 32, 1), at(32, 32, 2));
        CHECK(std::abs(at(2, 2, 0) - 64) <= 1 && std::abs(at(2, 2, 1) - 128) <= 1 && std::abs(at(2, 2, 2) - 191) <= 1);
        CHECK(at(32, 32, 0) == 255 && at(32, 32, 1) == 0 && at(32, 32, 2) == 0);
    }
    // Steady: the target and the frame that samples it add no setup work after warm-up.
    for (int i = 0; i < 3; ++i) frame();
    const auto compiles = renderer.pipelines().compiles(), texts = renderer.pipelines().textLookups();
    const auto groups = bindGroupsCreated(), programs = renderer.programCount();
    for (int i = 0; i < 30; ++i) frame();
    std::fprintf(stderr, "render target steady over 30 frames: compiles +%llu, text keys +%llu, bind groups +%llu, programs +%zu\n",
                 (unsigned long long)(renderer.pipelines().compiles() - compiles),
                 (unsigned long long)(renderer.pipelines().textLookups() - texts),
                 (unsigned long long)(bindGroupsCreated() - groups), renderer.programCount() - programs);
    CHECK(renderer.pipelines().compiles() == compiles && renderer.pipelines().textLookups() == texts);
    CHECK(bindGroupsCreated() == groups && renderer.programCount() == programs);
    // A geometry the target and the frame both draw has one GPU copy, as three's one renderer
    // keeps: the target's pass uploads it into the renderer's cache, and the frame reuses it. A
    // copy per pass doubled Midway's hull and water-reflected geometry (PRD-553: 104 MB).
    auto green = std::make_shared<Material>(MaterialType::Basic);
    green->color.setRGB(0, 1, 0);
    const auto both = makePlaneGeometry(0.25, 0.25);
    Mesh inTarget(both, green), inFrame(both, green);
    inner.add(inTarget);
    scene.add(inFrame);
    inner.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const uint64_t before = renderer.geometry().stats().fullUploads;
    CHECK(renderToTarget(renderer, *target, inner, innerCamera, {0.25, 0.5, 0.75, 1}, false).empty());
    const uint64_t afterTarget = renderer.geometry().stats().fullUploads;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    std::fprintf(stderr, "render target geometry: full uploads %llu -> %llu (target) -> %llu (frame)\n",
                 (unsigned long long)before, (unsigned long long)afterTarget,
                 (unsigned long long)renderer.geometry().stats().fullUploads);
    CHECK(afterTarget > before);
    CHECK(renderer.geometry().stats().fullUploads == afterTarget);
    // PRD-617: scheduled and manual RTT draws must share the target, including a frozen frame.
    namespace g = shader::graph;
    const auto live = g::uniform("rttColour", shader::Type::vec(4), {0.25f, 0.5f, 0.75f, 1});
    auto rtt = std::make_shared<g::NodeData>();
    rtt->kind = g::Kind::RenderTexture;
    rtt->type = shader::Type::vec(4);
    rtt->name = "rtt_lifecycle";
    rtt->args = {live, g::uv()};
    rtt->rtt = std::make_shared<g::RttState>();
    auto& state = *rtt->rtt;
    state.width = state.height = 32;
    state.autoUpdate = false;
    state.target = target;
    state.source = live;
    state.quad = std::make_shared<Mesh>(makePlaneGeometry(2, 2), std::make_shared<Material>(MaterialType::Basic, true));
    state.material = state.quad->material;
    state.material->rawNodeMaterial = true;
    state.material->nodes.fragmentNode = live;
    renderer.setPostGraph(rtt);
    const auto rttFrame = [&] {
        renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
        const auto bytes = read(renderer, events);
        CHECK(bytes.size() == 64 * 64 * 4);
        return bytes.size() == 64 * 64 * 4 ? bytes[(32 * 64 + 32) * 4] : 0;
    };
    CHECK(std::abs(int(rttFrame()) - 64) <= 1);
    g::setUniformValues(live, {0.75f, 0.5f, 0.25f, 1});
    CHECK(std::abs(int(rttFrame()) - 64) <= 1); // frozen despite changed uniforms
    state.textureNeedsUpdate = true;
    ++state.revision;
    CHECK(std::abs(int(rttFrame()) - 191) <= 1);
    g::setUniformValues(live, {0.5f, 0.25f, 0.75f, 1});
    state.quad->updateMatrixWorld(true);
    CHECK(renderToTarget(renderer, *target, *state.quad, innerCamera, {0, 0, 0, 1}, false).empty());
    CHECK(std::abs(int(rttFrame()) - 128) <= 1); // explicit quad render reaches the same sampled texture
    const auto vertexScale = g::uniform("quadScale", shader::Type::f32(), {1});
    state.material->nodes.vertexNode =
        g::vec4({g::mul(g::attribute("position", shader::Type::vec(2)), vertexScale), g::float_(0), g::float_(1)});
    state.material->needsUpdate();
    state.autoUpdate = true;
    CHECK(std::abs(int(rttFrame()) - 128) <= 1);
    g::setUniformValues(vertexScale, {0});
    CHECK(rttFrame() == 0); // the quad's live vertex uniform reaches group 1
    CHECK(renderer.diagnostics().empty());
}

// PRD-617: rain's lightning crashed the web host when the post graph's render target was resized. The post graph's
// textures were read after the draws chose their bind groups, so the moved view dropped the groups the frame was about
// to record (a released handle that the host may reuse). A mapped draw plus a resized post texture must still render.
void postTextureResizeKeepsDrawGroups() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    const auto mappedTarget = RenderTarget::make(32, 32, kTextureHalfFloatType);
    const auto sampled = RenderTarget::make(32, 32, kTextureHalfFloatType);
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    auto mapped = std::make_shared<Material>(MaterialType::Basic);
    mapped->maps["map"] = mappedTarget->texture;
    Mesh plane(makePlaneGeometry(2, 2), mapped);
    scene.add(plane);
    scene.updateMatrixWorld(true);
    renderer.setPostGraph(g::add(g::objectTexture(sampled->texture, "resizedSide", g::uv()),
                                 g::mul(g::texture("scene", g::uv()), g::float_(1))));
    RenderDatabase database;
    const auto frame = [&] {
        try {
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            return std::string();
        } catch (const std::exception& error) {
            return std::string(error.what());
        }
    };
    CHECK(frame().empty());
    sampled->setSize(16, 16);
    const std::string refused = frame();
    CHECK(refused.empty());
    if (!refused.empty()) std::fprintf(stderr, "resized post texture: %s\n", refused.c_str());
    sampled->setSize(48, 48);
    CHECK(frame().empty());
    CHECK(renderer.diagnostics().empty());
}

// PRD-617: an offscreen PassNode's target is planned in the JS frame and recorded by the renderer. A target the post
// graph samples is drawn after the post render-to-texture passes of the same frame, so what its scene samples from an
// RTT is this frame's value; planned immediately it would show the previous frame's. The sampled target keeps working
// when it is resized, because the output pass's bind group follows the new view.
void deferredTargetFollowsPostRtt() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear out: the bytes are the sampled values
    // The post RTT: the live colour, drawn every frame into rttTarget.
    const auto rttTarget = RenderTarget::make(32, 32, kTextureHalfFloatType);
    const auto live = g::uniform("deferredLive", shader::Type::vec(4), {0.25f, 0.5f, 0.25f, 1});
    auto rtt = std::make_shared<g::NodeData>();
    rtt->kind = g::Kind::RenderTexture;
    rtt->type = shader::Type::vec(4);
    rtt->name = "rtt_deferred";
    rtt->args = {live, g::uv()};
    rtt->rtt = std::make_shared<g::RttState>();
    auto& state = *rtt->rtt;
    state.width = state.height = 32;
    state.autoUpdate = true;
    state.target = rttTarget;
    state.source = live;
    state.quad = std::make_shared<Mesh>(makePlaneGeometry(2, 2), std::make_shared<Material>(MaterialType::Basic, true));
    state.material = state.quad->material;
    state.material->rawNodeMaterial = true;
    state.material->nodes.fragmentNode = live;
    // The offscreen pass: a plane whose material samples the post RTT, drawn into `side` and sampled by the post graph.
    const auto side = RenderTarget::make(32, 32, kTextureHalfFloatType);
    Scene inner;
    OrthographicCamera innerCamera(-1, 1, 1, -1, 0.1, 10);
    innerCamera.position.z = 5;
    innerCamera.updateMatrixWorld();
    auto mapped = std::make_shared<Material>(MaterialType::Basic);
    mapped->maps["map"] = rttTarget->texture;
    Mesh plane(makePlaneGeometry(2, 2), mapped);
    inner.add(plane);
    inner.updateMatrixWorld(true);
    renderer.setPostGraph(g::add(g::objectTexture(side->texture, "deferredSide", g::uv()), g::mul(rtt, g::float_(0))));
    // One frame at red channel `value`; the byte the output holds at the middle.
    const auto frame = [&](float value, bool deferred) {
        g::setUniformValues(live, {value, 0.5f, 0.25f, 1});
        CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false, deferred).empty());
        CHECK(renderer.deferredTargets() == (deferred ? 1u : 0u));
        renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
        CHECK(renderer.deferredTargets() == 0);  // recorded in this frame, once
        const auto bytes = read(renderer, events);
        CHECK(bytes.size() == 64 * 64 * 4);
        return bytes.size() == 64 * 64 * 4 ? int(bytes[(32 * 64 + 32) * 4]) : -1;
    };
    frame(0.25f, true);
    frame(0.25f, true);
    // (a) deferred: the target shows the value the RTT was given this frame.
    CHECK(std::abs(frame(0.75f, true) - 191) <= 1);
    CHECK(std::abs(frame(0.25f, true) - 64) <= 1);
    // Planned and drawn at once (the control), it samples the RTT as the previous frame left it.
    CHECK(std::abs(frame(0.75f, false) - 64) <= 1);
    CHECK(std::abs(frame(0.25f, false) - 191) <= 1);
    // A second plan before a frame records the first: nothing is dropped, nothing is drawn twice.
    CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false, true).empty());
    CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false, true).empty());
    CHECK(renderer.deferredTargets() == 1);
    renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
    CHECK(renderer.deferredTargets() == 0);
    // A deferred target cannot carry a depth texture: the copy would read the previous draw.
    side->depthTexture = std::make_shared<Texture>();
    CHECK(!renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false, true).empty());
    side->depthTexture.reset();
    // (b) resized: the post graph's bind group follows the sampled target's new view.
    side->setSize(16, 16);
    CHECK(std::abs(frame(0.5f, true) - 128) <= 1);
    side->setSize(48, 48);
    CHECK(std::abs(frame(0.75f, true) - 191) <= 1);
    CHECK(renderer.diagnostics().empty());
}

// PRD-617: an offscreen PassNode whose material samples a post render-to-texture node directly (rain's bloom pass
// reads the chain colour that convertToTexture made) draws in its own renderer. That renderer has no post effects,
// so the node's texture fell back to a default view and the bloom came out as a screen-wide gradient. It reads the
// main renderer's post texture instead, as t_scene already does.
void deferredTargetSamplesPostRttNode() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    const auto live = g::uniform("nodeLive", shader::Type::vec(4), {0.25f, 0.5f, 0.25f, 1});
    auto rtt = std::make_shared<g::NodeData>();  // convertToTexture(colour): a render texture with no target or quad
    rtt->kind = g::Kind::RenderTexture;
    rtt->type = shader::Type::vec(4);
    rtt->name = "native_rtt_7";  // convertToTexture names its texture node so
    rtt->args = {live, g::uv()};
    const auto side = RenderTarget::make(32, 32, kTextureHalfFloatType);
    Scene inner;
    OrthographicCamera innerCamera(-1, 1, 1, -1, 0.1, 10);
    innerCamera.position.z = 5;
    innerCamera.updateMatrixWorld();
    auto sampling = std::make_shared<Material>(MaterialType::Basic, true);
    sampling->rawNodeMaterial = true;
    sampling->nodes.fragmentNode = rtt;  // the plane shows the post RTT through the node, not through a map
    Mesh plane(makePlaneGeometry(2, 2), sampling);
    inner.add(plane);
    inner.updateMatrixWorld(true);
    // The plane's program is built, and its bind group cached, before the post graph exists (a game builds its
    // render targets first); the post graph then adds the texture the node reads.
    CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false, true).empty());
    renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
    renderer.setPostGraph(g::add(g::objectTexture(side->texture, "nodeSampledSide", g::uv()), g::mul(rtt, g::float_(0))));
    const auto frame = [&](float value) {
        g::setUniformValues(live, {value, 0.5f, 0.25f, 1});
        CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false, true).empty());
        renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
        const auto bytes = read(renderer, events);
        CHECK(bytes.size() == 64 * 64 * 4);
        return bytes.size() == 64 * 64 * 4 ? int(bytes[(32 * 64 + 32) * 4]) : -1;
    };
    frame(0.25f);
    frame(0.25f);
    const int hi = frame(0.75f), lo = frame(0.25f);
    CHECK(std::abs(hi - 191) <= 1);
    CHECK(std::abs(lo - 64) <= 1);
    CHECK(renderer.diagnostics().empty());
}

// The same read of convertToTexture(traa(...)) over a texture the graph drew: the node is the resolve's own output,
// "native_traa_<n>", which the kart's bloom samples in its first downsample. Bound once with the program, it kept the
// fallback view and the bloom flickered between two colours at full resolution.
void targetSamplesLateTraaOutput() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    const auto live = g::uniform("nodeLive", shader::Type::vec(4), {0.25f, 0.5f, 0.25f, 1});
    auto composite = std::make_shared<g::NodeData>();  // the texture the graph drew under the resolve
    composite->kind = g::Kind::RenderTexture;
    composite->type = shader::Type::vec(4);
    composite->name = "native_rtt_8";
    composite->args = {live, g::uv()};
    auto effect = std::make_shared<g::PostEffect>();
    effect->kind = "TRAANode";
    effect->output = "native_traa_9";
    effect->inputs = {composite, g::texture("depth", g::uv()), g::texture("velocity", g::uv())};
    effect->parameters = {{"depthThreshold", {0.0005f}}, {"edgeDepthDiff", {0.001f}}, {"maxVelocityLength", {128}},
                          {"useSubpixelCorrection", {1}}};
    auto resolved = std::make_shared<g::NodeData>(*g::texture(effect->output, g::uv()));  // tsl_call's convertToTexture
    resolved->otherwise = {g::effectNode(effect)};
    const auto side = RenderTarget::make(32, 32, kTextureHalfFloatType);
    Scene inner;
    OrthographicCamera innerCamera(-1, 1, 1, -1, 0.1, 10);
    innerCamera.position.z = 5;
    innerCamera.updateMatrixWorld();
    auto sampling = std::make_shared<Material>(MaterialType::Basic, true);
    sampling->rawNodeMaterial = true;
    sampling->nodes.fragmentNode = resolved;
    Mesh plane(makePlaneGeometry(2, 2), sampling);
    inner.add(plane);
    inner.updateMatrixWorld(true);
    // As a game does: the bloom's targets draw before the post graph that holds the resolve exists.
    CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false).empty());
    renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
    renderer.setPostGraph(g::add(g::objectTexture(side->texture, "nodeSampledSide", g::uv()), g::mul(resolved, g::float_(0))));
    // The resolve settles on a still input over a few frames; the target reads the frame before (it draws first).
    const auto frame = [&](float value, size_t size) {
        g::setUniformValues(live, {value, 0.5f, 0.25f, 1});
        for (int settle = 0; settle < 6; ++settle) {
            CHECK(renderToTarget(renderer, *side, inner, innerCamera, {0, 0, 0, 1}, false).empty());
            renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
        }
        const auto bytes = read(renderer, events);
        CHECK(bytes.size() == size * size * 4);
        return bytes.size() == size * size * 4 ? int(bytes[(size / 2 * size + size / 2) * 4]) : -1;
    };
    const int hi = frame(0.75f, 64);
    renderer.setSize(48, 48);  // the resolve's output is allocated again
    const int lo = frame(0.25f, 48);
    std::fprintf(stderr, "TN_DEBUG late resolve read by the target: %d (0.75), %d (0.25 after a resize)\n", hi, lo);
    CHECK(std::abs(hi - 191) <= 2);
    CHECK(std::abs(lo - 64) <= 2);
    CHECK(renderer.diagnostics().empty());
}

// PRD-617: rain's streaks are projected by hand in the vertex stage from `screenSize`, which the renderer wrote only
// into the fragment uniform block. The vertex stage read zero, every quad collapsed, and no drop was drawn.
void screenSizeReachesTheVertexStage() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    auto material = std::make_shared<Material>(MaterialType::Basic, true);
    material->rawNodeMaterial = true;
    // The plane's corners are +-1: scaled by 64 / screenSize they cover the 64 pixel frame exactly.
    const auto screen = g::uniform("screenSize", shader::Type::vec(2));
    const auto scale = g::div(g::splat(g::float_(64), 2), screen);
    material->nodes.vertexNode =
        g::vec4({g::mul(g::swizzle(g::positionLocal(), "xy"), scale), g::float_(0), g::float_(1)});
    material->nodes.fragmentNode = g::vec4({g::float_(1), g::float_(0), g::float_(0), g::float_(1)});
    Mesh plane(makePlaneGeometry(2, 2), material);
    scene.add(plane);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const auto bytes = read(renderer, events);
    CHECK(bytes.size() == 64 * 64 * 4);
    CHECK(bytes.size() == 64 * 64 * 4 && bytes[(32 * 64 + 32) * 4] == 255);
    CHECK(renderer.diagnostics().empty());
}

// PRD-617: rain's coast quad writes the coast's depth through NodeMaterial.depthNode so the drops drawn after it are
// hidden only where the coast is nearer. The renderer ignored depthNode: the quad wrote the depth of its own vertices
// (the near plane) and every later draw failed the depth test, so no drop was seen.
void depthNodeSetsFragmentDepth() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    const auto quad = [&](float scale, float z, float r, float green) {
        auto material = std::make_shared<Material>(MaterialType::Basic, true);
        material->rawNodeMaterial = true;
        material->nodes.vertexNode = g::vec4({g::mul(g::swizzle(g::positionLocal(), "xy"), g::splat(g::float_(scale), 2)),
                                             g::float_(z), g::float_(1)});
        material->nodes.fragmentNode = g::vec4({g::float_(r), g::float_(green), g::float_(0), g::float_(1)});
        return material;
    };
    // The coast: clip depth 0 (nearest), green, drawn first, and its depthNode says 0.9 (far).
    auto coast = quad(1, 0, 0, 1);
    coast->nodes.depthNode = g::float_(0.9);
    // The drop: clip depth 0.5, red, transparent so it draws after the coast.
    auto drop = quad(0.5, 0.5, 1, 0);
    drop->transparent = true;
    Mesh coastMesh(makePlaneGeometry(2, 2), coast), dropMesh(makePlaneGeometry(2, 2), drop);
    scene.add(coastMesh);
    scene.add(dropMesh);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const auto bytes = read(renderer, events);
    CHECK(bytes.size() == 64 * 64 * 4);
    const auto at = [&](int x, int y, int channel) { return int(bytes[(y * 64 + x) * 4 + channel]); };
    if (bytes.size() == 64 * 64 * 4) {
        CHECK(at(32, 32, 0) == 255 && at(32, 32, 1) == 0);  // the drop is in front of the coast's depth
        CHECK(at(4, 4, 1) == 255 && at(4, 4, 0) == 0);      // the coast shows where the drop is not
    }
    // Without a depthNode the coast keeps its own depth (0) and the later drop is hidden.
    coast->nodes.depthNode = nullptr;
    coast->needsUpdate();
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const auto hidden = read(renderer, events);
    CHECK(hidden.size() == 64 * 64 * 4 && hidden[(32 * 64 + 32) * 4 + 1] == 255 && hidden[(32 * 64 + 32) * 4] == 0);
    CHECK(renderer.diagnostics().empty());
}

// NodeMaterial.depthNode is honoured by every node material program, not only the unlit fragmentNode one. A lit
// coast (emissive green) with a depthNode of 0.9 must let the later drop through, as MeshBasic's does.
void depthNodeReachesEveryMaterialProgram() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    const auto quad = [&](auto material, float scale, float z) {
        material->nodes.vertexNode = g::vec4({g::mul(g::swizzle(g::positionLocal(), "xy"), g::splat(g::float_(scale), 2)),
                                             g::float_(z), g::float_(1)});
        return material;
    };
    for (const MaterialType type : {MaterialType::Basic, MaterialType::Lambert, MaterialType::Phong, MaterialType::Standard,
                                    MaterialType::Physical}) {
        Scene scene;
        auto coast = quad(std::make_shared<Material>(type, true), 1, 0);
        coast->nodes.colorNode = g::vec4({g::float_(0), g::float_(0), g::float_(0), g::float_(1)});
        coast->nodes.emissiveNode = g::vec3({g::float_(0), g::float_(1), g::float_(0)});
        if (type == MaterialType::Basic) coast->nodes.colorNode = g::vec4({g::float_(0), g::float_(1), g::float_(0), g::float_(1)});
        coast->nodes.depthNode = g::float_(0.9);
        auto drop = quad(std::make_shared<Material>(MaterialType::Basic, true), 0.5, 0.5);
        drop->rawNodeMaterial = true;
        drop->nodes.fragmentNode = g::vec4({g::float_(1), g::float_(0), g::float_(0), g::float_(1)});
        drop->transparent = true;
        Mesh coastMesh(makePlaneGeometry(2, 2), coast), dropMesh(makePlaneGeometry(2, 2), drop);
        scene.add(coastMesh);
        scene.add(dropMesh);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        const auto bytes = read(renderer, events);
        CHECK(bytes.size() == 64 * 64 * 4);
        if (bytes.size() != 64 * 64 * 4) continue;
        const auto at = [&](int x, int y, int channel) { return int(bytes[(y * 64 + x) * 4 + channel]); };
        if (!(at(32, 32, 0) == 255 && at(32, 32, 1) == 0))
            std::fprintf(stderr, "material type %d: drop pixel %d,%d,%d\n", int(type), at(32, 32, 0), at(32, 32, 1), at(32, 32, 2));
        CHECK(at(32, 32, 0) == 255 && at(32, 32, 1) == 0);  // the drop is in front of the coast's depthNode
        CHECK(at(4, 4, 1) > 100 && at(4, 4, 0) < 50);       // the coast shows where the drop is not
        CHECK(renderer.diagnostics().empty());
    }
}

// three draws the normal target in the scene pass it counts once, so a post graph that reads `normal`
// adds no draws and no triangles to the frame's counters (the engine's extra normal pass used to land
// in the shadow tally, which put the web platformer at 873 draws against three's 431).
void normalPassIsNotTallied() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    LitScene s;
    const auto depth = g::texture("depth", g::uv()), normal = g::texture("normal", g::uv());
    const auto colour = g::texture("scene", g::uv());
    const auto occlusion = g::effectNode(g::gtaoEffect(depth, normal));
    renderer.setPostGraph(g::mul(colour, g::swizzle(occlusion, "x")));
    RenderDatabase database;
    for (int i = 0; i < 3; ++i) {
        database.render(renderer, s.scene, s.camera);
        renderer.poll();
        events.drain();
    }
    CHECK(renderer.lastFrame().shadowDraws == 0 && renderer.lastFrame().shadowTriangles == 0);
}

// GTAO's `reachPx` puts the occlusion's reach on the screen (Unreal's short-range AO searches 32 px): with no
// world radius, a reach of 0 leaves a sphere on a floor unoccluded, and a reach of 32 darkens the same area around
// the contact at any distance. The sphere sits at two camera distances; the dark ring must stay a similar share
// of the sphere's footprint, which a fixed world radius would not give.
void gtaoScreenReach() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    LitScene s;
    auto floorMaterial = std::make_shared<Material>(MaterialType::Standard);
    floorMaterial->color.setRGB(0.8, 0.8, 0.8);
    Mesh floor(makePlaneGeometry(40, 40), floorMaterial);
    floor.rotation.x = -1.5707963267948966;
    floor.position.y = -1;
    s.scene.add(floor);
    s.camera.updateProjectionMatrix();
    s.scene.updateMatrixWorld(true);
    const auto colour = g::texture("scene", g::uv()), depth = g::texture("depth", g::uv()),
               normal = g::texture("normal", g::uv());
    RenderDatabase database;
    // The occlusion frame for one reach and one camera distance.
    const auto frame = [&](float reachPx, double distance, float radius = 0.0001f, float thickness = 1.0f) {
        s.camera.position.set(0, 1.4, distance);
        s.camera.lookAt(0, 0, 0);
        s.camera.updateProjectionMatrix();
        s.scene.updateMatrixWorld(true);
        auto contact = g::gtaoEffect(depth, normal);
        contact->parameters["radius"] = {radius};
        contact->parameters["reachPx"] = {reachPx};
        contact->parameters["thickness"] = {thickness};
        contact->parameters["distanceFallOff"] = {0};  // Unreal weighs every step alike
        renderer.setPostGraph(g::mul(colour, g::swizzle(g::effectNode(contact), "x")));
        database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
        return read(renderer, events);
    };
    // Pixels a reach darkened against the same view with no reach (a world radius of a tenth of a millimetre).
    const auto darkened = [&](float reachPx, double distance, float radius = 0.0001f, float thickness = 1.0f) {
        const std::vector<uint8_t> open = frame(0, distance), px = frame(reachPx, distance, radius, thickness);
        CHECK(!px.empty() && px.size() == open.size());
        size_t count = 0;
        for (size_t i = 0; i < px.size(); i += 4) count += px[i] + 6 < open[i];
        return count;
    };
    const size_t near32 = darkened(32, 3.2), far32 = darkened(32, 6.4);
    const size_t nearWorld = darkened(0, 3.2, 0.3f), farWorld = darkened(0, 6.4, 0.3f);
    CHECK(near32 > 200);
    // Twice the distance, the same dark area to within a factor of two (the reach is on the screen).
    CHECK(far32 * 2 > near32 && near32 * 2 > far32);
    // A fixed world radius does not hold its dark area across the two distances, a reach of 32 px does: measured
    // far32/near32 0.73 against farWorld/nearWorld 1.36, so the reach is the steadier of the two (r187's
    // quadratic clip-space march measures 3972/2886 against 5941/8084 here; r185's march had both below 1).
    CHECK(farWorld * near32 > far32 * nearWorld);
    // The reach takes Unreal's foreground reject (a sample's occlusion fades out over 0.3 of the pixel's depth)
    // instead of a metre cutoff: a thickness of a tenth of a millimetre leaves it exactly as it was (3972 pixels),
    // while the world radius path still answers to the cutoff (5410 of its 5941) — r187's taps sit on the flat
    // floor, so that cutoff bites less than r185's march did, and the assertion now says so.
    CHECK(darkened(32, 3.2, 0.0001f, 0.0001f) == near32);
    CHECK(darkened(0, 3.2, 0.3f, 0.0001f) < nearWorld);
}

// Unreal fades ambient occlusion out in the distance (UE 5.8.3: Engine/Classes/Engine/Scene.h:2239-2244,
// "at what distance the AO effect disappears in the distance (avoiding artifacts and AO effects on huge
// object)"; defaults in Engine/Private/Scene.cpp:572-573, 8000 uu and 5000 uu, 80 m and 50 m). The reach path
// darkened the sailing sky dome — 7 km out, so its depth arrives in metre steps — along the dome's own
// triangle edges. Past the fade distance the occlusion must leave the frame alone, and inside the fade band
// it must weaken rather than stay at full strength.
void gtaoFadeDistance() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    LitScene s;
    s.camera.far = 400;
    auto floorMaterial = std::make_shared<Material>(MaterialType::Standard);
    floorMaterial->color.setRGB(0.8, 0.8, 0.8);
    // A floor-and-wall corner that scales with the camera distance, so the corner keeps the same screen
    // footprint at every distance and only the fade can change how much of it darkens.
    Object3D corner;
    Mesh floor(makePlaneGeometry(40, 40), floorMaterial);
    floor.rotation.x = -1.5707963267948966;
    floor.position.y = -1;
    Mesh wall(makeBoxGeometry(8, 4, 0.5), floorMaterial);
    wall.position.set(0, 1, -2);
    corner.add(floor);
    corner.add(wall);
    s.scene.add(corner);
    s.camera.updateProjectionMatrix();
    s.scene.updateMatrixWorld(true);
    const auto colour = g::texture("scene", g::uv()), depth = g::texture("depth", g::uv()),
               normal = g::texture("normal", g::uv());
    RenderDatabase database;
    const auto frame = [&](float reachPx, double distance) {
        const double k = distance / 6.4;
        corner.scale.setScalar(k);
        s.camera.position.set(0, 1.4 * k, distance);
        s.camera.lookAt(0, -0.5 * k, -1.5 * k);
        s.camera.updateProjectionMatrix();
        s.scene.updateMatrixWorld(true);
        auto contact = g::gtaoEffect(depth, normal);
        contact->parameters["radius"] = {0.0001f};
        contact->parameters["reachPx"] = {reachPx};
        contact->parameters["thickness"] = {1.0f};
        contact->parameters["distanceFallOff"] = {0};
        renderer.setPostGraph(g::mul(colour, g::swizzle(g::effectNode(contact), "x")));
        database.render(renderer, s.scene, s.camera, {0.05, 0.06, 0.08, 1});
        return read(renderer, events);
    };
    // Pixels a reach darkened against the same view with no reach (a world radius of a tenth of a millimetre).
    const auto darkened = [&](float reachPx, double distance) {
        const std::vector<uint8_t> open = frame(0, distance), px = frame(reachPx, distance);
        CHECK(!px.empty() && px.size() == open.size());
        size_t count = 0;
        for (size_t i = 0; i < px.size(); i += 4) count += px[i] + 6 < open[i];
        return count;
    };
    const size_t near6 = darkened(32, 6.4);
    CHECK(near6 > 200);
    // 200 m is past AmbientOcclusionFadeDistance: the reach changes nothing at all.
    CHECK(darkened(32, 200) == 0);
    // 60 m sits inside the fade band (30 m to 80 m), where Unreal's soft fade keeps part of the occlusion.
    const size_t mid60 = darkened(32, 60);
    CHECK(mid60 > 0);
    CHECK(mid60 * 2 < near6);
}

// three's material.colorWrite = false masks every colour channel of that material's draw (the tower-defense
// tap pads rely on it); the engine did not bind it, so the web native build stopped at the material's constructor.
void colorWriteMasksTheDraw() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    LitScene s;
    RenderDatabase database;
    const auto lit = [&] {
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        size_t count = 0;
        const std::vector<uint8_t> px = read(renderer, events);
        for (size_t i = 0; i < px.size(); i += 4) count += (px[i] | px[i + 1] | px[i + 2]) != 0;
        return count;
    };
    CHECK(lit() > 0);
    s.mesh.material->colorWrite = false;
    CHECK(lit() == 0);
    s.mesh.material->colorWrite = true;
    CHECK(lit() > 0);
}

// three's material.depthTest = false draws over whatever is nearer (the RTS kit's health bars over its buildings);
// the engine ignored it, so a bar behind a model's antenna was cut by it and its coplanar frame fought its fill.
void depthTestOffDrawsOverNearer() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    LitScene s;
    auto overlay = std::make_shared<Material>(MaterialType::Basic);
    overlay->color.setRGB(0, 1, 0);
    overlay->transparent = true;
    Mesh behind{makeSphereGeometry(0.4, 16, 8), overlay};
    behind.position.z = -1.5;
    s.scene.add(behind);
    s.scene.updateMatrixWorld(true);
    RenderDatabase database;
    const auto green = [&] {
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        size_t count = 0;
        const std::vector<uint8_t> px = read(renderer, events);
        for (size_t i = 0; i < px.size(); i += 4) count += px[i + 1] > 200 && px[i] < 60 && px[i + 2] < 60;
        return count;
    };
    CHECK(green() == 0);
    overlay->depthTest = false;
    CHECK(green() > 20);
    overlay->depthTest = true;
    CHECK(green() == 0);
}

// A steady frame does no setup work: after warm-up, sixty more frames of a lit node-material scene with
// shadows and the template's bloom + GTAO/denoise chain compile no pipeline, build no pipeline text
// key, create no bind group, serialize no graph key and build no program. Each of these was a
// per-frame regression once (the wasm32 pipeline-id hash, per-draw graph keys, per-pass post bind
// groups); counters, unlike timings, fail the same way on every machine.
void steadyState() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    LitScene s;
    s.mesh.setCastShadow(true);
    s.mesh.setReceiveShadow(true);
    s.light.setCastShadow(true);
    if (s.light.shadow.camera)
        s.light.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    auto rim = std::make_shared<Material>(MaterialType::Standard, true);
    rim->color.setRGB(0.6, 0.6, 0.65);
    // A diffuse map: its program samples a texture, so the sampler path and a per-draw fragment
    // group run every frame (the Midway case: many textures, one descriptor each).
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 4;
    for (int i = 0; i < 16; ++i) map->data().insert(map->data().end(), {200, 200, 200, 255});
    map->needsUpdate();
    rim->maps["map"] = map;
    const auto gain = g::uniform("steadyGain", shader::Type::f32(), {0.25f});
    rim->nodes.emissiveNode = g::mul(g::swizzle(g::uniform("diffuse", shader::Type::vec(4)), "xyz"), gain);
    s.mesh.material = rim;
    const auto colour = g::texture("scene", g::uv()), depth = g::texture("depth", g::uv()),
               normal = g::texture("normal", g::uv());
    auto contact = g::gtaoEffect(depth, normal);
    const auto occlusion = g::effectNode(g::denoiseEffect(g::effectNode(contact), depth, normal, 1));
    renderer.setPostGraph(g::add(g::mul(colour, g::swizzle(occlusion, "x")), g::bloom(colour, 0.7, 0.5, 0.2)));

    // Batched static meshes (compact)
    auto boxGeom = makeBoxGeometry(1, 1, 1);
    auto batchMat = std::make_shared<Material>(MaterialType::Standard);
    batchMat->color.setHex(0xaaaaaa);
    batchMat->roughness = 0.5;
    std::vector<std::shared_ptr<Mesh>> batchedMeshes;
    for (int i = 0; i < 4; ++i) {
        auto bm = std::make_shared<Mesh>(boxGeom, batchMat);
        bm->setCastShadow(true);
        bm->position.set(-2.0 + i, 0, -2.0);
        s.scene.add(*bm);
        batchedMeshes.push_back(bm);
    }

    // Shadow-only proxy on layer 2
    auto proxyMat = std::make_shared<Material>(MaterialType::Standard);
    auto proxy = std::make_shared<Mesh>(boxGeom, proxyMat);
    proxy->setCastShadow(true);
    proxy->setLayer(2);
    proxy->position.set(0, 3, 0);
    s.scene.add(*proxy);

    // Skinned animated character
    auto skinGeom = makeBoxGeometry(1, 1, 1);
    skinGeom->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(skinGeom->attributes.at("position")->count() * 4, 0.0), 4));
    skinGeom->setAttribute("skinWeight", BufferAttribute::fromFloats(std::vector<double>(skinGeom->attributes.at("position")->count() * 4, 0.25), 4));
    auto skinMat = std::make_shared<Material>(MaterialType::Standard);
    auto rig = std::make_shared<SkinnedMesh>(skinGeom, skinMat);
    auto b0 = std::make_shared<Bone>();
    auto b1 = std::make_shared<Bone>();
    rig->add(*b0);
    b0->add(*b1);
    std::vector<std::shared_ptr<Bone>> bones{b0, b1};
    rig->bind(std::make_shared<Skeleton>(bones));
    rig->setCastShadow(true);
    s.scene.add(*rig);

    // Transparent water
    auto waterMat = std::make_shared<Material>(MaterialType::Standard);
    waterMat->transparent = true;
    waterMat->opacity = 0.6;
    auto water = std::make_shared<Mesh>(makePlaneGeometry(10, 10), waterMat);
    water->position.set(0, -1, 0);
    s.scene.add(*water);

    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] {
        database.render(renderer, s.scene, s.camera);
        renderer.poll();
        events.drain();
    };
    for (int i = 0; i < 5; ++i) frame();
    const auto cleanDiag = [](const std::vector<std::string>& diags) {
        for (const auto& d : diags) if (d.rfind("TN_POST_NORMAL_SKIPPED", 0) != 0) return false;
        return true;
    };
    CHECK(database.diagnostics().empty() && cleanDiag(renderer.diagnostics()));
    const auto compiles = renderer.pipelines().compiles(), texts = renderer.pipelines().textLookups();
    const auto groups = bindGroupsCreated(), keys = g::keyBuilds(), uniformMaps = g::uniformMapBuilds();
    const auto programs = renderer.programCount();
    const auto programKeys = renderer.programKeyBuilds(), lookups = renderer.programLookups();
    const auto samplers = renderer.samplersCreated();
    const auto uHashes = projection::detail::uniformHashCount().load();
    for (int i = 0; i < 60; ++i) {
        if (i % 2) s.mesh.position.x = 0.01 * i;  // a moving object is still a steady frame
        frame();
    }
    std::fprintf(stderr, "steady state over 60 frames: compiles +%llu, text keys +%llu, bind groups +%llu, graph keys +%llu, uniform maps +%llu, programs +%zu, program keys +%llu, lookups +%llu, samplers +%llu\n",
                 (unsigned long long)(renderer.pipelines().compiles() - compiles),
                 (unsigned long long)(renderer.pipelines().textLookups() - texts),
                 (unsigned long long)(bindGroupsCreated() - groups), (unsigned long long)(g::keyBuilds() - keys),
                 (unsigned long long)(g::uniformMapBuilds() - uniformMaps), renderer.programCount() - programs,
                 (unsigned long long)(renderer.programKeyBuilds() - programKeys),
                 (unsigned long long)(renderer.programLookups() - lookups),
                 (unsigned long long)(renderer.samplersCreated() - samplers));
    CHECK(renderer.pipelines().compiles() == compiles);
    CHECK(renderer.pipelines().textLookups() == texts);
    CHECK(bindGroupsCreated() == groups);
    CHECK(g::keyBuilds() == keys);
    CHECK(g::uniformMapBuilds() == uniformMaps);  // per-draw uniform packing reads the nodes in place
    CHECK(renderer.programCount() == programs);
    // A steady frame reuses every resolved draw: no program key is built, no Program* looked up, no
    // sampler created. three caches all of these on the material and version; so does the record.
    CHECK(renderer.programKeyBuilds() == programKeys);
    CHECK(renderer.programLookups() == lookups);
    CHECK(renderer.samplersCreated() == samplers);
    // A material hashes at most once per prepare, not once per member: five materials here.
    CHECK(projection::detail::uniformHashCount().load() - uHashes <= 60 * 5);
    CHECK(database.diagnostics().empty() && cleanDiag(renderer.diagnostics()));
}

// FM1: a steady frame must not rebuild a draw from its material. refresh() recopied ~45 material-derived
// fields, the node graph and the attribute list into the record every frame, and project() then copied the
// whole DrawItem into the frame list, so each draw allocated two containers and bumped three refcounts a
// frame. None of that may happen while a material's uniforms and its geometry hold; a change three makes
// without a version bump (base colour, roughness, a swapped map) must still reach the pixels; and two
// independently built arms must draw identical bytes, the work assertion being a counter and not a clock.
void steadyStateDrawRefreshWork() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    constexpr int kWidth = 96, kHeight = 72;
    struct Arm {
        std::unique_ptr<EventQueue> events;
        std::unique_ptr<Renderer> renderer;
        Scene scene;
        PerspectiveCamera camera;
        RenderDatabase database;
        std::shared_ptr<BufferGeometry> geometry;
        std::shared_ptr<DirectionalLight> light;
        std::vector<std::shared_ptr<Material>> materials;
        std::vector<std::shared_ptr<Mesh>> meshes;
        std::shared_ptr<Material> moverMaterial;
        std::shared_ptr<Mesh> mover;
    };
    std::array<Arm, 2> arms;
    for (Arm& arm : arms) {
        arm.events = std::make_unique<EventQueue>();
        arm.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), *arm.events);
        arm.renderer->setSize(kWidth, kHeight);
        arm.camera.fov = 45;
        arm.camera.aspect = double(kWidth) / kHeight;
        arm.camera.near = 0.1;
        arm.camera.far = 100;
        arm.camera.position.set(0, 0, 12);
        arm.camera.lookAt(0, 0, 0);
        arm.camera.updateProjectionMatrix();
        arm.geometry = makeBoxGeometry(0.7, 0.7, 0.7);
        // Eight materials that differ in base colour alone: one uniform signature, so only a field that
        // signature leaves out tells their draws apart.
        for (int m = 0; m < 8; ++m) {
            auto material = std::make_shared<Material>(MaterialType::Standard);
            material->color.setRGB(0.15 + 0.09 * m, 0.2 + 0.07 * m, 0.72 - 0.07 * m);
            material->roughness = 0.35;
            material->metalness = 0.1;
            arm.materials.push_back(material);
        }
        for (int i = 0; i < 64; ++i) {
            auto mesh = std::make_shared<Mesh>(arm.geometry, arm.materials[std::size_t(i) % 8]);
            mesh->position.set(-3.15 + 0.9 * (i % 8), -3.15 + 0.9 * (i / 8), 0);
            arm.scene.add(*mesh);
            arm.meshes.push_back(mesh);
        }
        // The one draw that moves every frame: its transform refreshes, its material half must hold.
        arm.moverMaterial = std::make_shared<Material>(MaterialType::Standard);
        arm.moverMaterial->color.setRGB(0.05, 0.85, 0.15);
        arm.moverMaterial->roughness = 0.25;
        arm.mover = std::make_shared<Mesh>(arm.geometry, arm.moverMaterial);
        arm.mover->position.set(-3.0, -4.3, 1);
        arm.scene.add(*arm.mover);
        arm.light = std::make_shared<DirectionalLight>(Color().setHex(0xffffff), 3);
        arm.light->position.set(1.5, 2.5, 6);
        arm.scene.add(*arm.light);
        arm.database.batching = false;  // one record per draw: the per-draw refresh is what is measured
        arm.scene.updateMatrixWorld(true);
    }
    int step = 0;
    const auto frame = [&](Arm& arm) {
        arm.database.render(*arm.renderer, arm.scene, arm.camera, {0.02, 0.02, 0.03, 1});
        arm.renderer->poll();
        arm.events->drain();
    };
    const auto frameBoth = [&] {
        for (Arm& arm : arms) {
            arm.mover->position.x = -3.0 + 0.2 * step;  // the same frame on both arms
            frame(arm);
        }
        ++step;
    };
    for (int i = 0; i < 3; ++i) frameBoth();  // warm: the first frame records every draw

    // (a) work: a steady frame recopies no draw's material state, on either arm.
    const uint64_t refreshes = projection::detail::materialRefreshCount().load();
    const uint64_t copies = projection::detail::materialNodeCopyCount().load();
    frameBoth();
    frameBoth();
    const uint64_t refreshed = projection::detail::materialRefreshCount().load() - refreshes;
    const uint64_t copied = projection::detail::materialNodeCopyCount().load() - copies;
    const std::size_t draws = arms[0].database.drawn().size();
    std::printf("steady refresh: %llu material refreshes and %llu node copies over 2 frames of %zu draws\n",
                (unsigned long long)refreshed, (unsigned long long)copied, draws);
    CHECK(draws == 65);
    CHECK(refreshed == 0);
    CHECK(copied == 0);
    CHECK(arms[0].database.diagnostics().empty());
    // The frame-varying half still refreshes: the mover's draw carries this frame's transform.
    const auto& drawn = arms[0].database.drawn();
    const auto moverDraw = std::find_if(drawn.begin(), drawn.end(), [&](const DrawItem& d) {
        return d.materialKey == arms[0].moverMaterial.get();
    });
    CHECK(moverDraw != drawn.end());
    const double movedTo = arms[0].mover->matrixWorld.elements[12];
    CHECK(movedTo > -3.0 && movedTo == -3.0 + 0.2 * (step - 1));
    if (moverDraw != drawn.end()) CHECK(moverDraw->matrixWorld[12] == movedTo);

    // (b) pixels: both arms draw byte-identical buffers.
    const auto differing = [](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
        std::size_t n = 0;
        for (std::size_t i = 0; i < std::min(a.size(), b.size()); ++i) n += a[i] != b[i];
        return n + (a.size() == b.size() ? 0 : std::max(a.size(), b.size()));
    };
    const auto digest = [](const std::vector<uint8_t>& px) {
        uint64_t h = 0xcbf29ce484222325ull;
        for (uint8_t byte : px) { h ^= byte; h *= 0x100000001b3ull; }
        return h;
    };
    std::array<std::vector<uint8_t>, 2> current, previous;
    const auto readBoth = [&] {
        for (std::size_t i = 0; i < arms.size(); ++i) current[i] = read(*arms[i].renderer, *arms[i].events);
    };
    readBoth();
    CHECK(current[0].size() == std::size_t{kWidth} * kHeight * 4);
    CHECK(current[1].size() == current[0].size());
    std::printf("steady refresh: steady frame differs on %zu bytes, digest %016llx\n",
                differing(current[0], current[1]), (unsigned long long)digest(current[0]));
    CHECK(differing(current[0], current[1]) == 0);

    // (c) change detection: a field three writes without a version bump still reaches the pixels, alike on
    // both arms, so a held material half can never go stale.
    const auto edit = [&](const char* what, const std::function<void(Arm&)>& change) {
        previous = current;
        for (Arm& arm : arms) change(arm);
        frameBoth();
        readBoth();
        const std::size_t changed = differing(current[0], previous[0]);
        std::printf("steady refresh: %s changed %zu bytes (other arm %zu), arms differ on %zu\n", what, changed,
                    differing(current[1], previous[1]), differing(current[0], current[1]));
        CHECK(changed > 0);
        CHECK(differing(current[1], previous[1]) == changed);
        CHECK(differing(current[0], current[1]) == 0);
        CHECK(arms[0].database.diagnostics().empty());
    };
    const auto texture = [](uint8_t r, uint8_t g, uint8_t b) {
        auto map = std::make_shared<Texture>();
        map->width() = map->height() = 4;
        for (int i = 0; i < 16; ++i) map->data().insert(map->data().end(), {r, g, b, 255});
        map->needsUpdate();
        return map;
    };
    edit("material.color", [](Arm& arm) { arm.materials[3]->color.setRGB(0.95, 0.15, 0.2); });
    edit("material.roughness", [](Arm& arm) { arm.materials[3]->roughness = 0.02; });
    edit("material.maps[map]", [&](Arm& arm) { arm.materials[3]->maps["map"] = texture(20, 80, 240); });
    edit("material.maps[map] swapped", [&](Arm& arm) { arm.materials[3]->maps["map"] = texture(240, 200, 20); });

    // The counters are wired, on the smallest case: the mover owns its material, so one edit between frames
    // recopies exactly that one draw, and the 64 static draws beside it recopy nothing.
    const uint64_t beforeEdit = projection::detail::materialRefreshCount().load();
    const uint64_t beforeCopies = projection::detail::materialNodeCopyCount().load();
    arms[0].moverMaterial->color.setRGB(0.9, 0.1, 0.6);
    arms[0].mover->position.x = -3.0 + 0.2 * step;
    frame(arms[0]);
    ++step;
    std::printf("steady refresh: one mover colour edit refreshed %llu draws, copied %llu node graphs\n",
                (unsigned long long)(projection::detail::materialRefreshCount().load() - beforeEdit),
                (unsigned long long)(projection::detail::materialNodeCopyCount().load() - beforeCopies));
    CHECK(projection::detail::materialRefreshCount().load() - beforeEdit == 1);
    CHECK(projection::detail::materialNodeCopyCount().load() - beforeCopies == 1);
}

// The steady-state cache must not hide a real change: a texture whose descriptor moves (anisotropy)
// rebuilds its sampler, two textures with one descriptor share it, and a material edit rebuilds the
// record while a draw that only moves reuses everything.
void steadyCacheInvalidation() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    const auto texture = [] {
        auto map = std::make_shared<Texture>();
        map->width() = map->height() = 4;
        for (int i = 0; i < 16; ++i) map->data().insert(map->data().end(), {200, 200, 200, 255});
        map->needsUpdate();
        return map;
    };
    auto mapA = texture(), mapB = texture();
    auto materialA = std::make_shared<Material>(MaterialType::Standard);
    materialA->maps["map"] = mapA;
    auto materialB = std::make_shared<Material>(MaterialType::Standard);
    materialB->maps["map"] = mapB;
    Scene scene;
    PerspectiveCamera camera;
    camera.fov = 45; camera.aspect = 4.0 / 3; camera.near = 0.1; camera.far = 50;
    camera.position.z = 4; camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
    auto geometry = makePlaneGeometry(3, 3);
    Mesh meshA{geometry, materialA};
    meshA.setCastShadow(true); meshA.setReceiveShadow(true);
    Mesh meshB{geometry, materialB};
    meshB.position.x = 10;  // off screen until it is added: its texture must not be uploaded early
    DirectionalLight light{Color().setHex(0xffffff), 3};
    light.position.set(2, 3, 1);
    light.setCastShadow(true);
    scene.add(meshA);
    scene.add(light);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] { database.render(renderer, scene, camera, {0, 0, 0, 1}); events.drain(); };
    for (int i = 0; i < 4; ++i) frame();
    CHECK(database.diagnostics().empty());
    // `uploadTextures` sends a map before the game sets how it is sampled. The first draw takes the later setting,
    // without `needsUpdate` and without a second upload: a house wall lost its anisotropy this way.
    auto early = texture();
    renderer.initTexture(*early);
    early->anisotropy = 16;
    auto materialEarly = std::make_shared<Material>(MaterialType::Standard);
    materialEarly->maps["map"] = early;
    Mesh meshEarly{geometry, materialEarly};
    scene.add(meshEarly);
    scene.updateMatrixWorld(true);
    const auto sentBefore = renderer.samplersCreated();
    frame();
    CHECK(renderer.samplersCreated() == sentBefore + 1);
    frame();
    CHECK(renderer.samplersCreated() == sentBefore + 1);
    scene.remove(meshEarly);
    frame();
    const auto created = renderer.samplersCreated(), distinct = renderer.samplerCount();
    // Anisotropy is part of the descriptor: a changed value yields a new sampler (a changed key).
    mapA->anisotropy = 8;
    mapA->needsUpdate();
    frame();
    CHECK(renderer.samplersCreated() == created + 1 && renderer.samplerCount() == distinct + 1);
    frame();  // and the new sampler is reused
    CHECK(renderer.samplersCreated() == created + 1);
    // A second texture with the same descriptor shares the sampler instead of building another.
    meshB.position.x = 0;
    scene.add(meshB);
    scene.updateMatrixWorld(true);
    frame();
    frame();
    CHECK(renderer.samplersCreated() == created + 1 && renderer.samplerCount() == distinct + 1);
    // Back to the first descriptor: the original sampler is served again, nothing new is built.
    mapA->anisotropy = 1;
    mapA->needsUpdate();
    frame();
    frame();
    CHECK(renderer.samplersCreated() == created + 1);
    // A material edit rebuilds the record, but a still frame after it reuses every program again.
    const auto rebuilds = database.rebuilds();
    materialA->color.setRGB(0.1, 0.2, 0.9);
    materialA->needsUpdate();
    frame();
    CHECK(database.rebuilds() > rebuilds);
    const auto lookups = renderer.programLookups();
    frame();
    frame();
    CHECK(renderer.programLookups() == lookups);
}

// PRD-514: an edit between frames shows on the next frame, and nothing a frame no longer draws stays
// behind: a released geometry's GPU copies are freed and never served to a geometry that reuses its
// address.
void updates() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    RenderDatabase database;
    const auto frame = [&] {
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        CHECK(database.diagnostics().empty());
        return read(renderer, events);
    };
    const auto lit = [](const std::vector<uint8_t>& px) {
        size_t n = 0;
        for (size_t i = 0; i + 3 < px.size(); i += 4) n += (px[i] | px[i + 1] | px[i + 2]) != 0;
        return n;
    };
    const size_t center = (24 * 64 + 32) * 4;
    std::vector<uint8_t> px = frame();
    CHECK(px.size() == 64 * 48 * 4 && px[center] > px[center + 2]);  // the orange sphere

    // A material edit is blue on the next frame.
    s.material->color.setRGB(0.1, 0.2, 0.9);
    s.material->needsUpdate();
    px = frame();
    CHECK(px[center + 2] > px[center]);

    // Positions edited in place and flagged (three's attribute.needsUpdate) shrink the next frame.
    const size_t whole = lit(px);
    BufferStore& positions = *s.geometry->attributes.at("position")->store;
    float* p = reinterpret_cast<float*>(positions.data());
    for (uint64_t i = 0; i < positions.count(); ++i) p[i] *= 0.25f;
    positions.needsUpdate();
    px = frame();
    CHECK(lit(px) > 0 && lit(px) * 4 < whole);

    // 200 geometry swaps, each old geometry released. Same vertex count, alternating radius: a new
    // geometry at a released one's address must draw its own radius, never the old GPU copy, and the
    // GPU keeps copies of the live geometry and at most the one the previous frame drew.
    s.geometry.reset();
    size_t silhouette[2] = {0, 0};
    int stale = 0;
    for (int i = 0; i < 200; ++i) {
        s.mesh.geometry = makeSphereGeometry(i % 2 ? 0.5 : 1, 16, 8);
        const size_t n = lit(frame());
        if (i < 2) silhouette[i] = n;
        else stale += n != silhouette[i % 2];
    }
    CHECK(silhouette[1] > 0 && silhouette[1] < silhouette[0]);
    CHECK(stale == 0);
    if (stale) std::fprintf(stderr, "frames drawn from a released geometry: %d\n", stale);
    CHECK(renderer.geometry().entries() <= 6);
    if (renderer.geometry().entries() > 6) std::fprintf(stderr, "GPU copies: %zu\n", renderer.geometry().entries());
}

// PRD-514: two cameras with different layers, rendered in one tick, each see only their layer's mesh
// and get distinct render IDs; ticking both keeps every record, so no frame rebuilds the other's.
void multiCameraLayers() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    s.mesh.position.x = -1.2;
    s.mesh.setLayer(1);
    auto blue = std::make_shared<Material>(MaterialType::Standard);
    blue->color.setRGB(0.1, 0.2, 0.9);
    Mesh right{s.geometry, blue};
    right.position.x = 1.2;
    right.setLayer(2);
    s.scene.add(right);
    for (Object3D* light : {static_cast<Object3D*>(&s.light), static_cast<Object3D*>(&s.sky)}) {
        light->enableLayer(1);
        light->enableLayer(2);
    }
    PerspectiveCamera second;  // the same view as the first, on another layer
    second.fov = s.camera.fov;
    second.aspect = s.camera.aspect;
    second.near = s.camera.near;
    second.far = s.camera.far;
    second.position.copy(s.camera.position);
    second.lookAt(0, 0, 0);
    second.updateProjectionMatrix();
    s.camera.setLayer(1);
    second.setLayer(2);
    RenderDatabase database;
    const auto lit = [](const std::vector<uint8_t>& px, int x) {
        const size_t i = (24 * 64 + size_t(x)) * 4;
        return px.size() == 64 * 48 * 4 && (px[i] | px[i + 1] | px[i + 2]) != 0;
    };
    const uint64_t first = database.render(renderer, s.scene, s.camera);
    const std::vector<uint8_t> a = read(renderer, events);
    const uint64_t other = database.render(renderer, s.scene, second);
    const std::vector<uint8_t> b = read(renderer, events);
    CHECK(first != other);
    CHECK(lit(a, 14) && !lit(a, 50));  // layer 1: the left mesh only
    CHECK(!lit(b, 14) && lit(b, 50));  // layer 2: the right mesh only
    CHECK(database.diagnostics().empty());
    const uint64_t built = database.rebuilds();
    for (int tick = 0; tick < 100; ++tick) {
        database.render(renderer, s.scene, s.camera);
        database.render(renderer, s.scene, second);
    }
    CHECK(database.rebuilds() == built);
    if (database.rebuilds() != built) std::fprintf(stderr, "rebuilds over 100 ticks: %llu\n", (unsigned long long)(database.rebuilds() - built));
}

// The draw takes its own post-callback snapshot even when two meshes share a geometry.
void indirectRenderCallback() {
    LitScene s;
    Mesh second(s.geometry, s.material);
    s.scene.add(second);
    RenderDatabase database;
    database.batching = false;
    LightState lights;
    const auto records = [] {
        return BufferAttribute::fromDoubles(Scalar::U32, {3, 1, 0, 0, 0, 6, 1, 3, 0, 0}, 1);
    };
    std::weak_ptr<BufferStore> firstStore;
    s.mesh.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [&](const RenderCallbackArgs&, std::string&) {
            s.geometry->setIndirect(records(), IndirectOffset(std::vector<double>{20, 0}));
            firstStore = s.geometry->indirect->store;
            return true;
        });
    second.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [&](const RenderCallbackArgs&, std::string&) {
            s.geometry->setIndirect(records(), IndirectOffset(std::vector<double>{}));
            return true;
        });
    const auto& items = database.prepare(s.scene, s.camera, lights);
    CHECK(items.size() == 2);
    const auto held = firstStore.lock();
    CHECK(held && held != s.geometry->indirect->store);
    for (const auto& item : items) {
        if (item.key == s.mesh.id()) {
            CHECK(item.indirect == held.get());
            CHECK(item.indirectOffset.size() == 2 && item.indirectOffset[0] == 20 && item.indirectOffset[1] == 0);
        } else {
            CHECK(item.key == second.id());
            CHECK(item.indirect == s.geometry->indirect->store.get() && item.indirectOffset.size() == 0);
        }
    }
    for (Mesh* mesh : {&s.mesh, &second})
        mesh->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
            [&](const RenderCallbackArgs&, std::string&) {
                s.geometry->setIndirect(nullptr);
                return true;
            });
    const auto& direct = database.prepare(s.scene, s.camera, lights);
    CHECK(direct.size() == 2);
    for (const auto& item : direct) CHECK(!item.indirect && !item.indirectOffset.list && item.indirectOffset.scalar == 0);
}

// PRD-531/506: onBeforeRender runs once per drawn frame with the scene and camera, before the draw,
// so a colour it sets reaches the same frame; a callee that threw is a diagnostic, not a crash.
void renderCallback() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    RenderDatabase database;
    int calls = 0;
    RenderCallbackArgs seen;
    s.mesh.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [&](const RenderCallbackArgs& a, std::string&) {
            ++calls;
            seen = a;
            s.material->color.setRGB(0.1, 0.2, 0.9);
            return true;
        });
    database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
    const std::vector<uint8_t> px = read(renderer, events);
    const size_t center = (24 * 64 + 32) * 4;
    CHECK(calls == 1);
    CHECK(seen.scene == &s.scene && seen.camera == &s.camera);
    CHECK(seen.geometry == s.geometry && seen.material == s.material);
    CHECK(px.size() == 64 * 48 * 4 && px[center + 2] > px[center]);  // blue in the frame it was set
    CHECK(database.diagnostics().empty());

    s.mesh.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [](const RenderCallbackArgs&, std::string& error) {
            error = "boom";
            return false;
        });
    database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().size() == 1 && database.diagnostics()[0] == "TN_CALLBACK_FAILED onBeforeRender: boom");

    s.mesh.setVisible(false);  // a mesh not drawn is not called
    calls = 0;
    s.mesh.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [&](const RenderCallbackArgs&, std::string&) {
            ++calls;
            return true;
        });
    database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
    CHECK(calls == 0);
}

// PRD-519 groundwork: an InstancedMesh draws exactly what the same objects drawn one by one draw.
// Nine lit spheres, rotated, non-uniformly scaled and coloured per instance, render once as one
// InstancedMesh (one draw, three's instance(): matrix per instance, normals by its inverse
// transpose, instanceColor times the material colour) and once as nine Meshes with those world
// matrices and colours (nine draws). The frames must match to within float rounding.
void instanced() {
    if (std::getenv("TN_DUMP_WGSL")) {
        const auto p = shader::buildBasic({true, true});
        std::printf("%s\n", shader::buildStage(p.vertex, 0).wgsl.code.c_str());
        return;
    }
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    PerspectiveCamera camera(50, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 2, 9);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    // Spheres, not boxes: a box's normals are axis-aligned, and for those the instance matrix and its
    // inverse transpose point the same way, so only a curved surface tests the normal transform.
    auto geometry = makeSphereGeometry(0.6, 24, 16);
    const Color base = Color().setHex(0xdddddd);
    std::vector<Matrix4> matrices;
    std::vector<Color> colors;
    for (int i = 0; i < 9; ++i) {
        const Vector3 position((i % 3 - 1) * 2.6, (i / 3 - 1) * 1.9, -0.4 * i);
        Quaternion q;
        q.setFromEuler(Euler(0.3 * i, 0.5 + 0.2 * i, 0.1 * i));
        const Vector3 scale(0.6 + 0.1 * i, 1.0 - 0.05 * i, 0.8 + (i % 2) * 0.5);  // non-uniform: the normal path
        matrices.push_back(Matrix4().compose(position, q, scale));
        colors.push_back(Color().setHSL(i / 9.0, 0.7, 0.5));
    }
    const auto light = [](Object3D& scene) {
        auto sun = std::make_shared<DirectionalLight>(Color().setHex(0xffffff), 2.5);
        sun->position.set(3, 4, 5);
        auto sky = std::make_shared<HemisphereLight>(Color().setHex(0xb0c4de), Color().setHex(0x302820), 0.8);
        scene.add(*sun);
        scene.add(*sky);
        return std::make_pair(sun, sky);
    };

    Scene batched;
    const auto keepA = light(batched);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    material->color = base;
    material->roughness = 0.6;
    auto mesh = std::make_shared<InstancedMesh>(geometry, material, 9);
    for (int i = 0; i < 9; ++i) mesh->setMatrixAt(i, matrices[i]).setColorAt(i, colors[i]);
    batched.add(*mesh);
    RenderDatabase dbA;
    dbA.render(renderer, batched, camera);
    const auto statsA = renderer.lastFrame();
    const std::vector<uint8_t> a = read(renderer, events);

    Scene separate;
    const auto keepB = light(separate);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 9; ++i) {
        auto m = std::make_shared<Material>(MaterialType::Standard);
        // The instance colour is stored as float32 and multiplies the material colour in the shader.
        m->color.setRGB(float(colors[i].r) * base.r, float(colors[i].g) * base.g, float(colors[i].b) * base.b);
        m->roughness = 0.6;
        auto one = std::make_shared<Mesh>(geometry, m);
        one->matrixAutoUpdate = false;
        one->matrix = matrices[i];
        separate.add(*one);
        meshes.push_back(one);
    }
    RenderDatabase dbB;
    dbB.batching = false; // the reference is nine separate draws, not the engine's own instancing
    dbB.render(renderer, separate, camera);
    const auto statsB = renderer.lastFrame();
    const std::vector<uint8_t> b = read(renderer, events);

    CHECK(a.size() == b.size() && !a.empty());
    std::size_t lit = 0, differ = 0;
    int worst = 0;
    for (std::size_t p = 0; p + 3 < a.size() && a.size() == b.size(); p += 4) {
        int d = 0;
        for (int c = 0; c < 3; ++c) d = std::max(d, std::abs(int(a[p + c]) - int(b[p + c])));
        worst = std::max(worst, d);
        if (d > 2) ++differ;
        if (a[p] + a[p + 1] + a[p + 2] > 0) ++lit;
    }
    std::printf("instanced: draws %u vs %u, triangles %llu vs %llu, %zu covered pixels, %zu differ by more than 2 (worst %d)\n",
                statsA.draws, statsB.draws, (unsigned long long)statsA.triangles, (unsigned long long)statsB.triangles,
                lit, differ, worst);
    // Each frame adds the output pass (one draw, one triangle) to the scene's.
    CHECK(statsA.draws == 1 + 1 && statsB.draws == 9 + 1 && statsA.triangles == statsB.triangles);
    CHECK(lit > 1000 && differ == 0);
    for (const std::string& d : dbA.diagnostics()) std::fprintf(stderr, "%s\n", d.c_str());
    CHECK(dbA.diagnostics().empty());

    // PRD-545: a game assigns its own colour attribute after the mesh has drawn (Midway's tracers set
    // instanceColor = new InstancedBufferAttribute(...)); the next frame shows the colours.
    Scene later;
    const auto keepC = light(later);
    auto plain = std::make_shared<InstancedMesh>(geometry, material, 9);
    for (int i = 0; i < 9; ++i) plain->setMatrixAt(i, matrices[i]);
    later.add(*plain);
    RenderDatabase dbC;
    dbC.render(renderer, later, camera);
    const std::vector<uint8_t> before = read(renderer, events);
    std::vector<double> rgb;
    for (const Color& c : colors) rgb.insert(rgb.end(), {c.r, c.g, c.b});
    plain->instanceColor = BufferAttribute::fromFloats(rgb, 3);
    dbC.render(renderer, later, camera);
    const std::vector<uint8_t> after = read(renderer, events);
    std::size_t stale = 0, changed = 0;
    for (std::size_t p = 0; p + 3 < after.size() && after.size() == b.size() && before.size() == b.size(); p += 4) {
        int d = 0, moved = 0;
        for (int c = 0; c < 3; ++c) {
            d = std::max(d, std::abs(int(after[p + c]) - int(b[p + c])));
            moved = std::max(moved, std::abs(int(after[p + c]) - int(before[p + c])));
        }
        if (d > 2) ++stale;
        if (moved > 2) ++changed;
    }
    std::printf("instanced colour assigned after a frame: %zu pixels changed, %zu differ from the reference\n", changed,
                stale);
    CHECK(after.size() == b.size() && changed > 1000 && stale == 0);
    CHECK(dbC.diagnostics().empty());
}

// PRD-519 phase 1: a mixed scene renders the same batched and fully unbatched. Automatic batching
// merges opaque plain meshes sharing a geometry and material (at least four) into instanced draws, and a
// contiguous transparent run of one state the same way; below the minimum, a different render order and a
// mesh with a render callback stay single. Batching on and off must give the same frame, with fewer draws on.
void packedBatchDraw() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 20);
    camera.position.z = 5;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    auto material = std::make_shared<Material>(MaterialType::Basic);
    auto box = makeBoxGeometry();
    Scene reference, scene;
    Mesh single(box, material);
    single.position.x = 1;
    reference.add(single);
    BatchedMesh batch(1, 48, 72, material);
    const auto spare = batch.addGeometry(*makeBoxGeometry(3, 3, 1));
    const auto id = batch.addInstance(batch.addGeometry(*box));
    Matrix4 offset;
    batch.setMatrixAt(id, offset.makeTranslation(1, 0, 0));
    scene.add(batch);
    RenderDatabase database;
    const auto draw = [&](Scene& target) {
        database.render(renderer, target, camera, {0, 0, 0, 1});
        CHECK(database.diagnostics().empty());
        CHECK(renderer.lastFrame().triangles == 12 + 1);  // The box plus the fullscreen output triangle.
        return read(renderer, events);
    };
    const auto expected = draw(reference);
    CHECK(expected.size() == 64 * 64 * 4 && expected[(32 * 64 + 48) * 4] > 0);
    CHECK(draw(scene) == expected);
    batch.deleteGeometry(spare).optimize();
    CHECK(draw(scene) == expected);

    // Distinct ranges share one fallback normal buffer but have different sort centres.
    Scene triangles;
    BatchedMesh packed(2, 6, 0, std::make_shared<Material>(MaterialType::Standard));
    BufferGeometry face;
    for (float x : {-1.f, 1.f}) {
        face.setAttribute("position", BufferAttribute::fromFloats({x-0.25f,-1,0, x+0.25f,-1,0, x,1,0}, 3));
        packed.addInstance(packed.addGeometry(face));
    }
    triangles.add(packed);
    LightState lights;
    const auto& draws = database.prepare(triangles, camera, lights);
    CHECK(draws.size() == 2);
    if (draws.size() == 2) {
        CHECK(draws[0].normals && draws[0].normals == draws[1].normals);
        CHECK(draws[0].sortCenter && draws[1].sortCenter &&
              std::abs((*draws[0].sortCenter)[0] - (*draws[1].sortCenter)[0]) == 2);
    }
}

void batchedVsUnbatched() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(200, 150);
    PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 3, 13);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    Scene scene;
    auto sun = std::make_shared<DirectionalLight>(Color().setHex(0xffffff), 2.2);
    sun->position.set(2, 5, 4);
    auto sky = std::make_shared<HemisphereLight>(Color().setHex(0xc0d0ff), Color().setHex(0x403020), 0.7);
    scene.add(*sun);
    scene.add(*sky);
    auto sphere = makeSphereGeometry(0.5, 20, 14);
    auto box = makeBoxGeometry(0.8, 0.8, 0.8);
    const auto material = [](MaterialType type, uint32_t hex, bool transparent = false) {
        auto m = std::make_shared<Material>(type);
        m->color.setHex(hex);
        if (transparent) {
            m->transparent = true;
            m->opacity = 0.5;
        }
        return m;
    };
    auto standard = material(MaterialType::Standard, 0x88aaee), lambert = material(MaterialType::Lambert, 0xee9955),
         glass = material(MaterialType::Standard, 0x99ffcc, true), single = material(MaterialType::Phong, 0xdddd66);
    std::vector<std::shared_ptr<Mesh>> meshes;
    const auto place = [&](const std::shared_ptr<BufferGeometry>& g, const std::shared_ptr<Material>& m, double x,
                           double y, double z, int order = 0) {
        auto mesh = std::make_shared<Mesh>(g, m);
        mesh->position.set(x, y, z);
        mesh->rotation.set(0.3 * x, 0.2 * y, 0.1 * z);
        mesh->scale.set(1 + 0.05 * x, 1 - 0.03 * y, 1);
        if (order) mesh->setRenderOrder(order);
        scene.add(*mesh);
        meshes.push_back(mesh);
        return mesh;
    };
    for (int i = 0; i < 6; ++i) place(sphere, standard, -5 + i * 2.0, 2.4, 0);       // one batch of six
    for (int i = 0; i < 3; ++i) place(sphere, single, -2 + i * 2.0, -2.6, 1);        // three: below the minimum
    for (int i = 0; i < 5; ++i) place(box, lambert, -4 + i * 2.0, 0.4, -1);          // a second batch of five
    for (int i = 0; i < 4; ++i) place(sphere, glass, -3 + i * 2.0, -0.9, 2.5);       // one transparent run of four
    for (int i = 0; i < 4; ++i) place(box, standard, -3 + i * 2.0, 4.2, -2, 1);      // another render order
    auto watched = place(sphere, standard, 4, -2.6, 1);                              // a callback keeps it single
    int callbacks = 0;
    watched->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [&](const RenderCallbackArgs&, std::string&) { return ++callbacks, true; });

    RenderDatabase database;
    database.batching = false;
    database.render(renderer, scene, camera);
    const auto unbatchedStats = renderer.lastFrame();
    const std::vector<uint8_t> unbatched = read(renderer, events);
    database.batching = true;
    database.render(renderer, scene, camera);
    const auto batchedStats = renderer.lastFrame();
    const auto [groups, members] = database.lastBatches();
    const std::vector<uint8_t> batched = read(renderer, events);

    std::size_t covered = 0, differ = 0;
    int worst = 0;
    for (std::size_t p = 0; p + 3 < batched.size() && batched.size() == unbatched.size(); p += 4) {
        int d = 0;
        for (int c = 0; c < 3; ++c) d = std::max(d, std::abs(int(batched[p + c]) - int(unbatched[p + c])));
        worst = std::max(worst, d);
        if (d > 2) ++differ;
        if (batched[p] + batched[p + 1] + batched[p + 2] > 0) ++covered;
    }
    std::printf("batched vs unbatched: %zu groups of %zu meshes; draws %u vs %u, triangles %llu vs %llu; "
                "%zu covered pixels, %zu differ by more than 2 (worst %d); callback ran %d times\n",
                groups, members, batchedStats.draws, unbatchedStats.draws, (unsigned long long)batchedStats.triangles,
                (unsigned long long)unbatchedStats.triangles, covered, differ, worst, callbacks);
    CHECK(batched.size() == unbatched.size() && !batched.empty());
    CHECK(groups == 4 && members == 6 + 5 + 4 + 4);             // standard spheres, lambert boxes, ordered boxes, glass spheres
    CHECK(batchedStats.draws == unbatchedStats.draws - members + groups);
    CHECK(batchedStats.triangles == unbatchedStats.triangles);
    CHECK(covered > 2000 && differ == 0);
    CHECK(callbacks == 2);                                       // the callback mesh drew in both renders
    for (const std::string& d : database.diagnostics()) std::fprintf(stderr, "%s\n", d.c_str());
    CHECK(database.diagnostics().empty());
}

// PRD-754: the passes a frame replays from recorded bundles draw the pixels the same commands draw when encoded
// directly (setStablePasses(false)), on a lit, shadowed scene across a camera turn that also moves a caster; and the
// turn replays the shadow pass's bundle, since a moved caster is a uniform write.
void stablePassesMatchDirect() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Scene scene;
    auto sun = std::make_shared<DirectionalLight>(Color().setHex(0xffffff), 2.2);
    sun->position.set(2, 6, 4);
    sun->setCastShadow(true);
    scene.add(*sun);
    auto ground = std::make_shared<Mesh>(makeBoxGeometry(12, 0.2, 12), std::make_shared<Material>(MaterialType::Standard));
    ground->position.set(0, -1, 0);
    ground->setReceiveShadow(true);
    scene.add(*ground);
    auto sphere = makeSphereGeometry(0.5, 20, 14);
    auto box = makeBoxGeometry(0.8, 0.8, 0.8);
    std::vector<std::shared_ptr<Mesh>> casters;
    for (int i = 0; i < 5; ++i) {
        auto material = std::make_shared<Material>(i % 2 ? MaterialType::Lambert : MaterialType::Standard);
        material->color.setHex(0x335577u + 0x221100u * uint32_t(i));
        auto mesh = std::make_shared<Mesh>(i % 2 ? box : sphere, material);
        mesh->position.set(-4 + i * 2.0, 0.2 * i, -1 + 0.5 * i);
        mesh->setCastShadow(true);
        mesh->setReceiveShadow(true);
        scene.add(*mesh);
        casters.push_back(mesh);
    }
    PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100);
    const auto pose = [&](int k) {
        camera.position.set(0, 3, 13);
        camera.lookAt(k ? 1.5 : 0, 0, 0);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        casters[2]->position.set(0, k ? 0.9 : 0.4, 0);
    };
    const auto frames = [&](RenderFeatures features) {
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events, features);
        renderer.setSize(200, 150);
        RenderDatabase database(features);
        database.shadowMapEnabled = true;
        database.batching = false;
        std::vector<std::vector<uint8_t>> pixels;
        std::vector<Renderer::FrameStats> stats;
        for (int k : {0, 1, 1}) {
            pose(k);
            database.render(renderer, scene, camera);
            stats.push_back(renderer.lastFrame());
            pixels.push_back(read(renderer, events));
        }
        return std::pair{pixels, stats};
    };
    const auto [direct, directStats] = frames({.stablePasses = false});
    const auto [stable, stableStats] = frames({.stableRows = true});
    const auto [web, webStats] = frames(RenderFeatures::web());
    std::size_t differ = 0, covered = 0;
    for (std::size_t f = 0; f < direct.size(); ++f) {
        CHECK(direct[f].size() == stable[f].size() && !direct[f].empty());
        for (std::size_t p = 0; p + 3 < direct[f].size() && direct[f].size() == stable[f].size(); p += 4) {
            differ += direct[f][p] != stable[f][p] || direct[f][p + 1] != stable[f][p + 1] || direct[f][p + 2] != stable[f][p + 2];
            covered += f == 0 && direct[f][p] + direct[f][p + 1] + direct[f][p + 2] > 0;
        }
    }
    std::printf("stable passes vs direct: %zu covered pixels, %zu differ; shadow draws %u/%u, recorded %u then %u, %u\n",
                covered, differ, stableStats[1].shadowDraws, directStats[1].shadowDraws, stableStats[0].shadowRecorded,
                stableStats[1].shadowRecorded, stableStats[2].shadowRecorded);
    CHECK(covered > 2000 && differ == 0);
    // The third frame repeats the second's pose, so the sun keeps its map (#574) and neither arm draws a caster.
    CHECK(stableStats[2].keptShadowMaps == 1 && directStats[2].keptShadowMaps == 1 && stableStats[2].shadowDraws == 0);
    for (std::size_t f = 0; f < 3; ++f) {
        CHECK(stableStats[f].shadowDraws == directStats[f].shadowDraws && (f == 2 || stableStats[f].shadowDraws >= 5));
        CHECK(stableStats[f].shadowTriangles == directStats[f].shadowTriangles);
        CHECK(directStats[f].shadowRecorded == 0);
    }
    CHECK(stableStats[0].shadowRecorded == stableStats[0].shadowDraws);
    CHECK(stableStats[1].shadowRecorded == 0 && stableStats[2].shadowRecorded == 0);
    // The web host replays its shadow passes too: a moved caster records nothing, and no pixel changes.
    CHECK(web == direct);
    CHECK(webStats[0].shadowRecorded == directStats[0].shadowDraws && webStats[1].shadowRecorded == 0);
    CHECK(webStats[1].shadowDraws == directStats[1].shadowDraws && webStats[1].shadowDraws >= 5);
}

// PRD-754: a camera that turns in place culls meshes in and out of view, batched and unbatched. Once each draw has
// been seen, a second lap records nothing in the main pass (rows out of view keep their place with no instances), and
// every frame draws the pixels and three's Info of the depth-order path that re-records.
void cameraCull() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Scene scene;
    auto light = std::make_shared<DirectionalLight>(Color().setHex(0xffffff), 2.0);
    light->position.set(2, 6, 4);
    scene.add(*light);
    auto box = makeBoxGeometry(0.6, 0.6, 0.6);
    auto shared = std::make_shared<Material>(MaterialType::Standard);
    shared->color.setHex(0x88aacc);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 48; ++i) {  // one batch per material: a ring of boxes around the camera
        const double a = i * 2 * M_PI / 48 + 0.35 * std::sin(i * 1.7);  // uneven, so each step sees another count
        auto mesh = std::make_shared<Mesh>(box, i % 3 ? shared : std::make_shared<Material>(MaterialType::Lambert));
        mesh->position.set(8 * std::cos(a), 0.3 * (i % 4), 8 * std::sin(a));
        scene.add(*mesh);
        meshes.push_back(mesh);
    }
    for (int i = 0; i < 6; ++i) {  // unbatched: each its own geometry
        const double a = (i + 0.5) * 2 * M_PI / 6;
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setHex(0x553311u + 0x112233u * uint32_t(i));
        auto mesh = std::make_shared<Mesh>(makeSphereGeometry(0.4 + 0.1 * i, 12, 8), material);
        mesh->position.set(5 * std::cos(a), 1, 5 * std::sin(a));
        scene.add(*mesh);
        meshes.push_back(mesh);
    }
    PerspectiveCamera camera(50, 4.0 / 3, 0.1, 100);
    const auto pose = [&](int step) {
        const double yaw = step * 2 * M_PI / 16;
        camera.position.set(0, 1, 0);
        camera.lookAt(std::cos(yaw), 1, std::sin(yaw));
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
    };
    struct Frame { std::vector<uint8_t> pixels; Renderer::FrameStats stats; std::size_t batches; };
    const auto laps = [&](bool stable, bool post = false) {
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(160, 120);
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);
        if (post) {  // the velocity pass, and a post graph that reads the normal target
            namespace g = shader::graph;
            renderer.setTraa(TraaOptions{});
            renderer.setPostGraph(g::bloom(g::vec4({g::swizzle(g::texture("normal", g::uv()), "x"), g::float_(0), g::float_(0),
                                                    g::float_(0)}), 0, 0, 0));
        }
        RenderDatabase database;
        std::vector<Frame> frames;
        for (int step = 0; step < 32; ++step) {
            pose(step % 16);
            database.render(renderer, scene, camera);
            frames.push_back({read(renderer, events), renderer.lastFrame(), database.lastBatches().first});
        }
        return frames;
    };
    const auto direct = laps(false), stable = laps(true);
    std::size_t differ = 0, covered = 0;
    uint32_t firstLap = 0, secondLap = 0, directRecorded = 0, batches = 0, prepassDraws = 0;
    for (std::size_t f = 0; f < direct.size(); ++f) {
        CHECK(direct[f].pixels.size() == stable[f].pixels.size() && !direct[f].pixels.empty());
        for (std::size_t p = 0; p + 3 < direct[f].pixels.size() && direct[f].pixels.size() == stable[f].pixels.size(); p += 4) {
            const auto& d = direct[f].pixels;
            const auto& t = stable[f].pixels;
            differ += d[p] != t[p] || d[p + 1] != t[p + 1] || d[p + 2] != t[p + 2];
            covered += d[p] + d[p + 1] + d[p + 2] > 0;
        }
        CHECK(direct[f].stats.draws == stable[f].stats.draws && direct[f].stats.triangles == stable[f].stats.triangles);
        CHECK(direct[f].stats.prepassDraws == stable[f].stats.prepassDraws);
        prepassDraws += stable[f].stats.prepassDraws;
        (f < 16 ? firstLap : secondLap) += stable[f].stats.mainRecorded;
        if (f >= 16) directRecorded += direct[f].stats.mainRecorded;
        batches += uint32_t(stable[f].batches);
    }
    std::printf("camera cull: %zu covered pixels, %zu differ; second lap records %u stable, %u direct (first lap %u); %u batch draws\n",
                covered, differ, secondLap, directRecorded, firstLap, batches);
    CHECK(covered > 20000 && differ == 0);
    CHECK(directRecorded > 0);
    CHECK(secondLap == 0);
    CHECK(prepassDraws > 0);  // the kept rows keep the depth prepass
    // With the velocity and normal passes on, they replay their bundles too: the second lap records no aux draw.
    const auto postDirect = laps(false, true), postStable = laps(true, true);
    std::size_t postDiffer = 0;
    uint32_t auxSecond = 0, auxDirect = 0, mainSecond = 0;
    for (std::size_t f = 0; f < postDirect.size(); ++f) {
        CHECK(postDirect[f].pixels.size() == postStable[f].pixels.size());
        for (std::size_t p = 0; p + 3 < postDirect[f].pixels.size() && postDirect[f].pixels.size() == postStable[f].pixels.size(); ++p)
            postDiffer += postDirect[f].pixels[p] != postStable[f].pixels[p];
        CHECK(postDirect[f].stats.auxPasses == 0 && postStable[f].stats.auxPasses == 0);
        if (f >= 16) {
            auxSecond += postStable[f].stats.auxRecorded;
            auxDirect += postDirect[f].stats.auxRecorded;
            mainSecond += postStable[f].stats.mainRecorded;
        }
    }
    std::printf("camera cull, velocity and normal passes: %zu bytes differ; second lap records %u aux draws stable "
                "(%u main), %u direct\n", postDiffer, auxSecond, mainSecond, auxDirect);
    CHECK(postDiffer == 0);
    CHECK(auxSecond == 0 && mainSecond == 0);
}

// PRD-518 box 38: the same animated poses and refusals, with batching on and off, including shadows.
void skinnedCrowdPixels() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 180);
    player::SkinnedCrowd crowd;
    auto* bound = static_cast<SkinnedMesh*>(crowd.scene().getObjectByName("walker-0"));
    bound->bindMatrix.makeTranslation(0.15, 0, 0);
    auto* detached = static_cast<SkinnedMesh*>(crowd.scene().getObjectByName("walker-1"));
    detached->attached = false;
    crowd.scene().getObjectByName("walker-2")->scale.setScalar(1.2);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    for (int pose = 0; pose < 3; ++pose) {
        for (int tick = 0; tick < 30; ++tick)
            crowd.update(1.0 / 60);
        database.batching = false;
        database.render(renderer, crowd.scene(), crowd.camera());
        const auto separate = read(renderer, events);
        const auto exactStats = renderer.lastFrame();
        database.batching = true;
        database.render(renderer, crowd.scene(), crowd.camera());
        const auto batched = read(renderer, events);
        const auto stats = renderer.lastFrame();
        CHECK(!batched.empty() && separate.size() == batched.size());
        CHECK(stats.triangles == exactStats.triangles);
        for (const auto& pass : {stats.mainSkinned, stats.shadowSkinned}) {
            CHECK(pass.batches == 1 && pass.draws == 5 && pass.exactDraws == 4 && pass.instances == 64);
        }
        CHECK(exactStats.mainSkinned.draws == 68 && exactStats.shadowSkinned.draws == 68);
        std::size_t covered = 0, differ = 0;
        int worst = 0;
        for (std::size_t p = 0; p + 3 < batched.size() && separate.size() == batched.size(); p += 4) {
            int delta = 0;
            for (int channel = 0; channel < 3; ++channel)
                delta = std::max(delta, std::abs(int(batched[p + channel]) - int(separate[p + channel])));
            worst = std::max(worst, delta);
            differ += delta > 2;
            covered += batched[p] + batched[p + 1] + batched[p + 2] > 0;
        }
        std::printf("skinned crowd pose %d: %zu covered, %zu pixels differ >2, worst %d\n", pose, covered, differ,
                    worst);
        // CPU f32 world-space palettes (world * bindInverse * bone * bind) round differently
        // from the exact shader's model/bind transforms, moving a triangle edge across a pixel
        // centre. The GPU measured 1 pixel >2 levels in each pose; allow at most 4 edge pixels.
        CHECK(covered > 1000 && differ <= 4);
        CHECK(database.diagnostics().empty());
    }
}

// A settled projection decline re-judges every 60 frames, as core's SceneRenderProjection does
// (DECLINE_RESCAN_FRAMES): a crowd blocked by a render hook draws exactly, and once the hook leaves
// it batches on the 60th frame after the declining scan.
void skinnedDeclineCadence() {
    player::SkinnedCrowd crowd(false);
    Mesh hooked(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    hooked.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [](const RenderCallbackArgs&, std::string&) { return true; });
    crowd.scene().add(hooked);
    RenderDatabase database;
    LightState lights;
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.lastBatches().first == 0);
    crowd.scene().remove(hooked);
    int frames = 0;
    do {
        database.prepare(crowd.scene(), crowd.camera(), lights);
        ++frames;
    } while (database.lastBatches().first == 0 && frames < 100);
    std::printf("skinned decline cadence: batched %d frames after the declining scan\n", frames);
    CHECK(frames == 60);
    crowd.scene().add(hooked);
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.lastBatches().first == 0);
}

// The rest of the scene does not hold a crowd back: a game that already instances its props has few plain draws
// left to merge, and the whole-scene draw ratio then declined every rig with them.
void skinnedCrowdBesideExactDraws() {
    player::SkinnedCrowd crowd(false);
    RenderDatabase alone;
    LightState lights;
    alone.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(alone.lastBatches().first > 0);
    std::vector<std::shared_ptr<InstancedMesh>> props;
    for (int i = 0; i < 400; ++i) {
        props.push_back(std::make_shared<InstancedMesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard), 1));
        crowd.scene().add(*props.back());
    }
    RenderDatabase database;
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.lastBatches() == alone.lastBatches());
}

// PRD-613: a projecting decision holds while the rigs it judged do, re-judged on the same 60-frame cadence as a
// decline (hostProjectionReport's rule). Moving bones and rigs re-decide nothing, nor does an object that is no rig,
// and neither walks the scene; a new or changed rig re-decides. Every frame batches as a fresh decision would.
void skinnedProjectingCadence() {
    player::SkinnedCrowd crowd(false);
    RenderDatabase database;
    LightState lights;
    const auto fresh = [&] {
        RenderDatabase once;
        LightState l;
        once.prepare(crowd.scene(), crowd.camera(), l);
        return once.lastBatches();
    };
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.lastBatches().first > 0);
    CHECK(database.batchDecisions() == 1);
    for (int frame = 1; frame < 59; ++frame) {
        crowd.update(1.0 / 60);
        database.prepare(crowd.scene(), crowd.camera(), lights);
        CHECK(database.lastBatches() == fresh());
    }
    CHECK(database.batchDecisions() == 1);
    Mesh box(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    database.prepare(crowd.scene(), crowd.camera(), lights);  // the 60th frame since the last decision
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.batchDecisions() == 2);
    const uint64_t walked = projection::walkedNodes();
    crowd.scene().add(box);
    database.prepare(crowd.scene(), crowd.camera(), lights);
    crowd.scene().remove(box);
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.batchDecisions() == 2 && projection::walkedNodes() == walked);
    CHECK(database.lastBatches() == fresh());
    std::vector<SkinnedMesh*> rigs;
    std::vector<Object3D*> open{&crowd.scene()};
    while (!open.empty()) {
        Object3D* node = open.back();
        open.pop_back();
        if (auto* rig = dynamic_cast<SkinnedMesh*>(node)) rigs.push_back(rig);
        open.insert(open.end(), node->children.begin(), node->children.end());
    }
    CHECK(rigs.size() > 2);
    rigs[0]->setVisible(false);  // the others still batch by the decision that judged them
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.batchDecisions() == 2);
    CHECK(database.lastBatches() == fresh());
    rigs[1]->material = std::make_shared<Material>(MaterialType::Standard);
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.batchDecisions() == 3);
    CHECK(database.lastBatches() == fresh());
    rigs[0]->setVisible(true);  // the last decision did not see it
    database.prepare(crowd.scene(), crowd.camera(), lights);
    CHECK(database.batchDecisions() == 4);
    CHECK(database.lastBatches() == fresh());
}

// PRD-526: glTF stores WEIGHTS_0 as normalized unsigned bytes. The shader reads vec4<f32>, so the
// vertex format must be Unorm8x4: bound as Float32x4 the buffer reads as zeros and the rig vanishes.
void skinnedNormalizedWeights() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 180);
    player::SkinnedCrowd crowd;
    RenderDatabase database;
    database.batching = false;
    database.render(renderer, crowd.scene(), crowd.camera());
    const auto floats = read(renderer, events);
    auto* walker = static_cast<SkinnedMesh*>(crowd.scene().getObjectByName("walker-0"));
    const auto weights = walker->geometry->attributes.at("skinWeight");
    std::vector<double> bytes;
    for (uint64_t i = 0; i < weights->count() * 4; ++i)
        bytes.push_back(std::round(weights->getComponent(i / 4, int(i % 4)) * 255));
    walker->geometry->setAttribute("skinWeight", BufferAttribute::fromDoubles(Scalar::U8, bytes, 4, true));
    database.render(renderer, crowd.scene(), crowd.camera());
    const auto normalized = read(renderer, events);
    CHECK(!floats.empty() && floats.size() == normalized.size());
    std::size_t covered = 0, differ = 0;
    for (std::size_t p = 0; p + 3 < floats.size(); p += 4) {
        int delta = 0;
        for (int channel = 0; channel < 3; ++channel)
            delta = std::max(delta, std::abs(int(floats[p + channel]) - int(normalized[p + channel])));
        differ += delta > 8;
        covered += floats[p] + floats[p + 1] + floats[p + 2] > 0;
    }
    std::printf("normalized skin weights: %zu covered pixels, %zu differ by more than 8 levels\n", covered, differ);
    // One-in-255 weight rounding moves a few edge pixels; a vanished rig would differ by thousands.
    CHECK(covered > 1000 && differ <= 40);
}

// PRD-526: a tangent-space normalMap bends the lit normal along the uv axes (three's perturbNormal2Arb).
// A plane facing the camera: lit from +x, a map tilting every normal toward +x (red high) brightens it,
// one tilting away darkens it, and no map sits between; lit from +y the same holds for green, whose
// direction is where dFdy's sign shows. The same maps as a loaded `Texture` (mipmapped) must agree
// with the DataTexture (one level). Each arm's textures are destroyed before the next arm builds its
// own: the renderer's texture cache must not serve a dead texture's image to one built at its address.
struct ScopeVerdict {
    std::atomic<bool> done{false};
    WGPUErrorType type = WGPUErrorType_NoError;
    std::string message;
    bool popSucceeded = false;

    bool clean() const { return done && popSucceeded && type == WGPUErrorType_NoError; }
};

#if WGPU_USES_CALLBACK_INFO_PATTERN
void onScopePopped(WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message, void* verdict, void*) {
    auto& result = *static_cast<ScopeVerdict*>(verdict);
    result.popSucceeded = status == WGPUPopErrorScopeStatus_Success;
    result.type = type;
    if (message.data) result.message.assign(message.data, message.length);
    result.done = true;
}
#else
void onScopePopped(WGPUErrorType type, const char* message, void* verdict) {
    auto& result = *static_cast<ScopeVerdict*>(verdict);
    // This legacy callback API exposes no pop status; callback delivery is its only completion signal.
    result.popSucceeded = true;
    result.type = type;
    if (message) result.message = message;
    result.done = true;
}
#endif

void popScope(WGPUDevice device, Renderer& r, EventQueue& events, ScopeVerdict& verdict) {
#if WGPU_USES_CALLBACK_INFO_PATTERN
    WGPUPopErrorScopeCallbackInfo callbackInfo = {};
    callbackInfo.mode = WGPUCallbackMode_AllowSpontaneous;
    callbackInfo.callback = onScopePopped;
    callbackInfo.userdata1 = &verdict;
    (void)wgpuDevicePopErrorScope(device, callbackInfo);
#else
    wgpuDevicePopErrorScope(device, onScopePopped, &verdict);
#endif
    for (int i = 0; i < 4000 && !verdict.done; ++i) {
        r.poll();
        events.drain();
        if (!verdict.done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
}

void normalMapTilt() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    renderer.setOutput(OutputState{std::nullopt, 1, true});
    struct Tilt { int red, green; bool loaded; };  // red < 0: no map
    auto brightness = [&](const char* label, Tilt tilt, std::array<double, 3> lightAt) {
        Scene scene;
        PerspectiveCamera camera;
        camera.fov = 40; camera.aspect = 4.0 / 3; camera.near = 0.1; camera.far = 50;
        camera.position.z = 3;
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->roughness = 1;
        if (tilt.red >= 0) {
            std::vector<double> texels;
            for (int i = 0; i < 4; ++i) texels.insert(texels.end(), {double(tilt.red), double(tilt.green), 220, 255});
            if (tilt.loaded) {
                auto map = std::make_shared<Texture>();  // what the glTF loader makes: mipmapped, not a DataTexture
                map->width() = map->height() = 2;
                map->flipY = false;
                for (double v : texels) map->data().push_back(static_cast<uint8_t>(v));
                map->needsUpdate();
                material->maps["normalMap"] = map;
            } else {
                auto map = std::make_shared<DataTexture>();
                map->setImage(texels, "Uint8Array", 2, 2, kTextureRGBAFormat, kTextureUnsignedByteType);
                map->needsUpdate();
                material->maps["normalMap"] = map;
            }
        }
        Mesh plane(makePlaneGeometry(3, 3), material);
        DirectionalLight light{Color().setHex(0xffffff), 3};
        light.position.set(lightAt[0], lightAt[1], lightAt[2]);
        scene.add(plane);
        scene.add(light);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        const WGPUDevice device = context.getDevice();
        wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        CHECK(database.diagnostics().empty());
        const auto px = read(renderer, events);
        ScopeVerdict verdict;
        popScope(device, renderer, events, verdict);
        if (!verdict.clean())
            std::fprintf(stderr, "normal map arm %s WebGPU validation error: %s\n", label, verdict.message.c_str());
        CHECK(verdict.clean());
        CHECK(px.size() == 160 * 120 * 4);
        double sum = 0;
        for (int y = 40; y < 80; ++y)
            for (int x = 60; x < 100; ++x) sum += px[(size_t(y) * 160 + x) * 4 + 1];
        return sum / (40 * 40);
    };
    const std::array<double, 3> fromRight{4, 0, 2}, fromAbove{0, 4, 2};
    const double none = brightness("none-x", {-1, 128, false}, fromRight);
    const double toward = brightness("data-red-toward", {191, 128, false}, fromRight);
    const double away = brightness("data-red-away", {64, 128, false}, fromRight);
    const double noneUp = brightness("none-y", {-1, 128, false}, fromAbove);
    const double up = brightness("data-green-up", {128, 191, false}, fromAbove);
    const double down = brightness("data-green-down", {128, 64, false}, fromAbove);
    const double loadedToward = brightness("loaded-red-toward", {191, 128, true}, fromRight);
    const double loadedUp = brightness("loaded-green-up", {128, 191, true}, fromAbove);
    std::printf("normal map tilt: x %.1f/%.1f/%.1f, y %.1f/%.1f/%.1f, loaded %.1f/%.1f\n", toward, none, away, up, noneUp, down,
                loadedToward, loadedUp);
    CHECK(toward > none + 8 && none > away + 8);
    CHECK(up > noneUp + 8 && noneUp > down + 8);  // green: the dFdy sign
    CHECK(std::abs(loadedToward - toward) < 2 && std::abs(loadedUp - up) < 2);
    brightness("final-sweep", {-1, 128, false}, fromRight);  // sweep the last arm's dead texture too
    CHECK(renderer.materialTextureCount() == 0);  // no dead texture's GPU copy is kept
}

// three's WebGPUTextureUtils builds a map's mip chain on the GPU: only level 0 crosses from the CPU,
// and an sRGB map filters in linear light. A 16x16 sRGB map with one white texel per 4x4 block, drawn
// at 4:1, reads level 2: 1/16 in linear light is sRGB 71. Level 0 alone reads 0; averaging the
// encoded bytes reads 16.
void gpuMipmaps() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(4, 4);
    renderer.setOutput(OutputState{std::nullopt, 1, true});
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 16;
    map->colorSpace = TextureColorSpace::SRGB;
    for (uint32_t y = 0; y < 16; ++y)
        for (uint32_t x = 0; x < 16; ++x) {
            const uint8_t v = x % 4 == 0 && y % 4 == 0 ? 255 : 0;
            map->data().insert(map->data().end(), {v, v, v, 255});
        }
    map->needsUpdate();
    auto material = std::make_shared<Material>(MaterialType::Basic);
    material->maps["map"] = map;
    Scene scene;
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 2;
    camera.updateProjectionMatrix();
    Mesh plane(makePlaneGeometry(2, 2), material);
    scene.add(plane);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    const auto px = read(renderer, events);
    CHECK(px.size() == 4 * 4 * 4);
    std::fprintf(stderr, "gpu mipmaps: centre %d, %llu texture bytes uploaded\n", px[(1 * 4 + 1) * 4],
                 static_cast<unsigned long long>(renderer.textureUploadBytes()));
    for (size_t i = 0; i < px.size(); i += 4) CHECK(std::abs(int(px[i]) - 71) <= 2);
    CHECK(renderer.textureUploadBytes() == 16 * 16 * 4);  // level 0 only
    // A render target draws the same map from the same upload, as three's one renderer does.
    const auto target = RenderTarget::make(4, 4, kTextureUnsignedByteType);
    CHECK(renderToTarget(renderer, *target, scene, camera, {0, 0, 0, 1}, false).empty());
    std::fprintf(stderr, "gpu mipmaps: %llu texture bytes after a render target\n",
                 static_cast<unsigned long long>(renderer.textureUploadBytes()));
    CHECK(renderer.textureUploadBytes() == 16 * 16 * 4);
    // A host image (the web host's ImageBitmap) reaches level 0 through the host's copy, never as
    // bytes from here, and gets the same GPU chain. Without the host's copy it is refused by name.
    auto hosted = std::make_shared<Texture>();
    hosted->width() = hosted->height() = 16;
    hosted->colorSpace = TextureColorSpace::SRGB;
    hosted->flipY = false;  // as GLTFLoader sets it
    hosted->external() = std::make_shared<const ExternalImage>(3, 16, 16, nullptr);
    hosted->needsUpdate();
    std::vector<uint32_t> copied;
    hosted->premultiplyAlpha = true;
    renderer.setExternalImageCopy([&](uint32_t image, WGPUTexture gpu, bool flipY, bool premultiplyAlpha) {
        copied.push_back(image);
        WGPUImageCopyTexture_Compat destination = {};
        destination.texture = gpu;
        destination.aspect = WGPUTextureAspect_All;
        WGPUTextureDataLayout_Compat layout = {};
        layout.bytesPerRow = 16 * 4;
        layout.rowsPerImage = 16;
        const WGPUExtent3D extent = {16, 16, 1};
        wgpuQueueWriteTexture(context.getQueue(), &destination, map->data().data(), map->data().size(), &layout, &extent);
        return !flipY && premultiplyAlpha;
    });
    material->maps["map"] = hosted;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    const auto fromHost = read(renderer, events);
    CHECK(copied == std::vector<uint32_t>{3});
    for (size_t i = 0; i < fromHost.size(); i += 4) CHECK(std::abs(int(fromHost[i]) - 71) <= 2);
    CHECK(renderer.textureUploadBytes() == 16 * 16 * 4);  // nothing more crossed from the CPU
    // Alpha is one more channel of data to a map: a clear texel keeps its colour in the smaller levels, as in three.
    auto clear = std::make_shared<Texture>();
    clear->width() = clear->height() = 16;
    clear->colorSpace = TextureColorSpace::SRGB;
    clear->data() = map->data();
    for (size_t i = 3; i < clear->data().size(); i += 4) clear->data()[i] = 0;
    clear->needsUpdate();
    material->maps["map"] = clear;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const auto fromClear = read(renderer, events);
    std::fprintf(stderr, "gpu mipmaps: clear texels read %d\n", fromClear[(1 * 4 + 1) * 4]);
    for (size_t i = 0; i < fromClear.size(); i += 4) CHECK(std::abs(int(fromClear[i]) - 71) <= 2);
    const auto original = clear->data();
    clear->premultiplyAlpha = true;
    clear->needsUpdate();
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const auto multiplied = read(renderer, events);
    CHECK(multiplied.size() == 4 * 4 * 4 && clear->data() == original);
    for (size_t i = 0; i < multiplied.size(); i += 4) CHECK(multiplied[i] == 0);
    material->maps["map"] = hosted;
    Renderer bare(context.getInstance(), context.getDevice(), context.getQueue(), events);
    bare.setSize(4, 4);
    RenderDatabase bareDatabase;
    bool named = false;
    try {
        bareDatabase.render(bare, scene, camera, {0, 0, 0, 1});
    } catch (const std::runtime_error& error) {
        named = std::string(error.what()).rfind("TN_NATIVE_TEXTURE_UNSUPPORTED", 0) == 0;
    }
    CHECK(named);
}

// PRD-526 review: a decoded map the standard program does not read is refused by name, never drawn without it.
void unsupportedMapSlot() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    auto rough = std::make_shared<Material>(MaterialType::Standard);
    auto map = std::make_shared<DataTexture>();
    map->setImage({255, 255, 255, 255}, "Uint8Array", 1, 1, kTextureRGBAFormat, kTextureUnsignedByteType);
    rough->maps["lightMap"] = map;  // roughnessMap is read now (PRD-530); lightMap still is not
    Mesh refused{s.geometry, rough};
    refused.position.x = 1;
    s.scene.add(refused);
    RenderDatabase database;
    database.render(renderer, s.scene, s.camera);
    bool named = false;
    for (const std::string& d : database.diagnostics())
        named = named || (d.rfind("TN_NATIVE_MATERIAL_UNSUPPORTED", 0) == 0 && d.find("lightMap") != std::string::npos);
    CHECK(named);
    CHECK(database.diagnostics().size() == 1);  // the plain mesh beside it is not refused
}

// PRD-635: a decoded envMap (a sphere reflection capture) is read by the standard program through the PMREM
// path, so a material that carries one is drawn, not refused with the maps the program does not read.
void envMapSlotIsRead() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    LitScene s;
    auto mirror = std::make_shared<Material>(MaterialType::Standard);
    auto env = std::make_shared<DataTexture>();
    env->width() = 128;
    env->height() = 64;
    env->mapping = 303;  // EquirectangularReflectionMapping; the PMREM needs 64 px or more
    env->colorSpace = TextureColorSpace::SRGB;
    env->minFilter = static_cast<uint16_t>(TextureFilter::LinearMipmapLinear);
    env->magFilter = static_cast<uint16_t>(TextureFilter::Linear);
    env->data().resize(128 * 64 * 4, 255);
    env->needsUpdate();
    mirror->maps["envMap"] = env;
    Mesh drawn{s.geometry, mirror};
    drawn.position.x = 1;
    s.scene.add(drawn);
    RenderDatabase database;
    database.render(renderer, s.scene, s.camera);
    for (const std::string& d : database.diagnostics()) std::fprintf(stderr, "%s\n", d.c_str());
    CHECK(database.diagnostics().empty());
}

// PRD-526 review: the float32 copies of quantized attributes follow their sources. A scene that loads and
// unloads quantized geometry must not keep one copy per geometry it ever saw.
void convertedCopiesAreSwept() {
    RenderDatabase database;
    PerspectiveCamera camera;
    camera.updateProjectionMatrix();
    // Each round's attribute stays allocated (a distinct key) while its store is replaced, so the old
    // source is gone but its table entry is not overwritten by an address reuse.
    std::vector<std::shared_ptr<BufferAttribute>> retained;
    for (int round = 0; round < 300; ++round) {
        Scene scene;
        auto geometry = makeBoxGeometry(1, 1, 1);
        const auto normals = geometry->attributes.at("normal");
        std::vector<double> quantized;
        for (uint64_t i = 0; i < normals->count(); ++i)
            for (int c = 0; c < 3; ++c) quantized.push_back(std::round(normals->getComponent(i, c) * 127));
        auto attribute = BufferAttribute::fromDoubles(Scalar::I8, quantized, 3, true);
        geometry->setAttribute("normal", attribute);
        retained.push_back(attribute);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        Mesh mesh(geometry, material);
        scene.add(mesh);
        scene.updateMatrixWorld(true);
        LightState lights;
        const auto items = database.prepare(scene, camera, lights);
        CHECK(items.size() == 1 && items[0].normals != nullptr);
        CHECK(items[0].normals->scalar() == Scalar::F32);  // the renderer is handed floats
        attribute->store = std::make_shared<BufferStore>(Scalar::I8, 3);  // the source dies
    }
    std::printf("converted copies held after 300 geometries: %zu\n", database.convertedCount());
    CHECK(database.convertedCount() <= 130);
}

// A record keeps the raw pointer of a quantized attribute's float copy while its geometry revision holds, and
// `needsUpdate` moves only the version. A second mesh of that geometry then converted it again and freed the
// copy the first mesh still drew from.
void convertedCopySurvivesUpdate() {
    RenderDatabase database;
    PerspectiveCamera camera;
    camera.updateProjectionMatrix();
    Scene scene;
    auto geometry = makeBoxGeometry(1, 1, 1);
    const auto normals = geometry->attributes.at("normal");
    std::vector<double> quantized;
    for (uint64_t i = 0; i < normals->count(); ++i)
        for (int c = 0; c < 3; ++c) quantized.push_back(std::round(normals->getComponent(i, c) * 127));
    auto attribute = BufferAttribute::fromDoubles(Scalar::I8, quantized, 3, true);
    geometry->setAttribute("normal", attribute);
    Mesh first(geometry, std::make_shared<Material>(MaterialType::Standard));
    Mesh second(geometry, std::make_shared<Material>(MaterialType::Basic));
    scene.add(first);
    scene.updateMatrixWorld(true);
    LightState lights;
    const auto before = database.prepare(scene, camera, lights);
    CHECK(before.size() == 1 && before[0].normals != nullptr);
    const BufferStore* held = before[0].normals;
    const uint32_t version = held->version();
    attribute->setComponent(0, 0, -1);
    attribute->setNeedsUpdate();
    scene.add(second);
    scene.updateMatrixWorld(true);
    const auto after = database.prepare(scene, camera, lights);
    CHECK(after.size() == 2);
    for (const auto& item : after) CHECK(item.normals == held);  // one live copy, never a freed one
    CHECK(held->version() != version);                            // and the GPU copy is written again
    float x = 0;
    CHECK(held->read(0, &x, sizeof x) == BufferError::None && x < -0.99f);
}

// The frame's GPU time starts at its first shadow pass, which runs before the scene pass; before the
// fix it started at the scene pass and a shadowed scene's shadow work was never timed.
void gpuTimerCoversShadows() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    if (!wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TimestampQuery)) {
        std::printf("no timestamp-query on this device: nothing to time\n");
        return;
    }
    for (const bool shadows : {true, false}) {
        LitScene s;
        s.light.setCastShadow(shadows);
        s.mesh.setCastShadow(shadows);
        RenderDatabase database;
        database.shadowMapEnabled = shadows;
        renderer.setGpuTimer(true);
        const uint64_t before = renderer.gpuSamples();
        // A sample is read back asynchronously: render a few frames, as a game does, until one lands.
        for (int frame = 0; frame < 8 && renderer.gpuSamples() == before; ++frame) {
            database.render(renderer, s.scene, s.camera);
            while (renderer.gpu().completedSerial() < renderer.gpu().submittedSerial()) {
                renderer.poll();
                events.drain();
            }
            const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(250);
            while (renderer.gpuSamples() == before && std::chrono::steady_clock::now() < until) {
                renderer.poll();
                events.drain();
            }
        }
        CHECK(renderer.gpuSamples() > before);  // a timestamp-query device times the frame
        CHECK(renderer.gpuTimerBeganAtShadow() == shadows);
    }
}

// PRD-650: the lamp maps' GPU time is its own segment, apart from the sun's, and the segments sum to the frame.
void gpuTimerSplitsLampShadows() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    if (!wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TimestampQuery)) {
        std::printf("no timestamp-query on this device: nothing to time\n");
        return;
    }
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    SpotLight spot{Color(1, 1, 1), 40, 6, 0.9};
    spot.position.set(1.5, 3, 0);
    spot.target->position.set(1.5, 0, 0);
    spot.setCastShadow(true);
    scene.add(spot);
    scene.add(*spot.target);
    DirectionalLight sun{Color(1, 1, 1), 2};
    sun.position.set(2, 8, 1);
    sun.setCastShadow(true);
    scene.add(sun);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
    floor.position.y = -0.1;
    floor.setReceiveShadow(true);
    scene.add(floor);
    Mesh box{makeBoxGeometry(0.6, 0.6, 0.6), white};
    box.position.set(1.5, 1, 0);
    box.setCastShadow(true);
    scene.add(box);
    // A caster beyond the spot's range that moves: the sun's map redraws while the lamp's stays cached.
    Mesh far{makeBoxGeometry(0.2, 0.2, 0.2), white};
    far.position.set(-4, 0.3, -2.5);  // 6.6 m from the spot (range 6), inside the sun's shadow camera
    far.setCastShadow(true);
    scene.add(far);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    renderer.setGpuTimer(true);
    // One frame and its own GPU sample: wait for the frame's readback before the next frame.
    const auto timed = [&] {
        const uint64_t before = renderer.gpuSamples();
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(2000);
        while (renderer.gpuSamples() == before && std::chrono::steady_clock::now() < until) {
            renderer.poll();
            events.drain();
        }
        CHECK(renderer.gpuSamples() > before);
        const auto segments = renderer.lastGpuSegments();
        CHECK(std::abs(std::accumulate(segments.begin(), segments.end(), 0.0) - renderer.lastGpuMs()) < 1e-9);
        return segments;
    };
    const auto first = timed();
    std::printf("lamp gpu: first frame sun %.4f ms, lamps %.4f ms (%u maps)\n", first[0], first[kGpuLampShadowSegment], renderer.lastFrame().lampRedraws);
    CHECK(renderer.lastFrame().lampRedraws == 1);
    CHECK(first[0] > 0 && first[kGpuLampShadowSegment] > 0);
    far.position.x = -4.1;
    const auto cached = timed();
    std::printf("lamp gpu: cached frame sun %.4f ms, lamps %.4f ms (%u maps)\n", cached[0], cached[kGpuLampShadowSegment], renderer.lastFrame().lampRedraws);
    CHECK(renderer.lastFrame().lampRedraws == 0);
    CHECK(cached[0] > 0 && cached[kGpuLampShadowSegment] == 0);
}

// Secondary targets and the main scene must resolve as one complete GPU sample.
void gpuTimerCoversOffscreen() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    if (!wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TimestampQuery)) {
        CHECK(!renderer.gpuTimerEnabled() && renderer.lastGpuMs() < 0);
        return;
    }
    LitScene s;
    RenderDatabase database;
    const auto target = RenderTarget::make(32, 24, kTextureHalfFloatType);
    renderer.setGpuTimer(true);
    const auto unrequestedBefore = waste::counters().gpuTimestampUnrequestedSamples.load();
    for (const bool deferred : {false, true}) {
        waste::setDebugEnabled(deferred);
        renderer.setDebugTimestampRequested(false);
        const auto before = renderer.gpuSamples();
        renderer.setGpuTimerSourceFrame(deferred ? 42 : 41);
        CHECK(renderToTarget(renderer, *target, s.scene, s.camera, {}, false, deferred).empty());
        database.render(renderer, s.scene, s.camera);
        const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(2);
        while (renderer.gpuSamples() == before && std::chrono::steady_clock::now() < until) {
            renderer.poll();
            events.drain();
        }
        CHECK(renderer.gpuSamples() == before + 1);
        CHECK(waste::counters().gpuTimestampUnrequestedSamples.load() == unrequestedBefore + (deferred ? 1 : 0));
        CHECK(renderer.gpuSourceFrame() == (deferred ? 42 : 41));
        // Two scene passes and one output pass: the offscreen sibling's image is read through its
        // scene colour, so it records no output pass of its own (a0ecc6f0d).
        CHECK(renderer.gpuTimestampPasses() == 3);
        CHECK(renderer.lastGpuMs() > 0);
        const auto segments = renderer.lastGpuSegments();
        CHECK(segments[1] > 0 && segments[2] > 0 && segments[3] > 0);
        CHECK(segments[4] == 0);  // nothing is labelled as the screen-space gather here
        CHECK(renderer.lastGpuMs() == segments[0] + segments[1] + segments[2] + segments[3] + segments[4]);
    }
    waste::setDebugEnabled(false);
    renderer.setDebugTimestampRequested(true);
    // A separately submitted compute encoder is part of the next rendered frame too.
    namespace g = shader::graph;
    auto values = BufferAttribute::fromFloats({0}, 1);
    auto storage = g::storage("gpuTimerCompute", shader::Type::f32());
    storage.object = values;
    g::Block body;
    body.assign(storage.element(g::instanceIndex()), g::float_(1));
    const auto before = renderer.gpuSamples();
    renderer.dispatchCompute(ComputeDispatch::of(g::computeNode(body.node(), 1)));
    database.render(renderer, s.scene, s.camera);
    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(2);
    while (renderer.gpuSamples() == before && std::chrono::steady_clock::now() < until) {
        renderer.poll();
        events.drain();
    }
    CHECK(renderer.gpuSamples() == before + 1);
    CHECK(renderer.gpuTimestampPasses() == 3);  // compute, main scene, output
}

// A kernel dispatches many times a frame (13.5 in the stress lab) and its bindings do not change, so one graph walk finds
// them. Three walks a dispatch cost 0.35 ms a frame there, in node sets and hash inserts. A kernel whose storage the cached
// list missed throws TN_COMPUTE_STORAGE from the render below.
void computeKernelWalksOnce() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    namespace g = shader::graph;
    LitScene s;
    RenderDatabase database;
    auto values = BufferAttribute::fromFloats({0}, 1);
    auto storage = g::storage("walkOnceCompute", shader::Type::f32());
    storage.object = values;
    g::Block body;
    body.assign(storage.element(g::instanceIndex()), g::float_(1));
    const auto kernel = g::computeNode(body.node(), 1);
    const auto before = g::computeBindingWalks();
    for (int frame = 0; frame < 4; ++frame) {
        renderer.dispatchCompute(ComputeDispatch::of(kernel));
        database.render(renderer, s.scene, s.camera);
    }
    CHECK(g::computeBindingWalks() == before + 1);
}

// PRD-828: a fluid step queues 25 kernels and each opened its own compute pass. A run of dispatches now records one
// pass, a readback between them ends it, and a kernel dispatched again with other uniform values in the same pass
// reads its own values (each value set takes its own uniform block, since every queue write lands before the pass).
void computeRunSharesOnePass() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    namespace g = shader::graph;
    auto values = BufferAttribute::fromFloats({0}, 1);
    auto storage = g::storage("batchedCompute", shader::Type::f32());
    storage.object = values;
    const auto step = g::uniform("batchedStep", shader::Type::f32(), {1});
    g::Block body;
    body.assign(storage.element(g::instanceIndex()), g::add(storage.element(g::instanceIndex()), step));
    const auto kernel = g::computeNode(body.node(), 1);
    ComputeQueue queue;
    std::vector<float> reads;
    const auto read = [&](GpuStatus status, std::vector<uint8_t> bytes) {
        CHECK(status == GpuStatus::Ok && bytes.size() == 4);
        float v = 0;
        if (bytes.size() == 4) std::memcpy(&v, bytes.data(), 4);
        reads.push_back(v);
    };
    queue.dispatch(kernel);                // +1
    g::setUniformValues(step, {10});
    queue.dispatch(kernel);                // +10, same pass, its own block
    queue.dispatch(kernel);                // +10 again, reusing that block
    queue.readback(values, read);          // ends the pass: 21
    g::setUniformValues(step, {100});
    queue.dispatch(kernel);                // a second pass
    queue.readback(values, read);          // 121
    waste::setDebugEnabled(true);
    const auto passes = waste::counters().computePasses.load(), dispatches = waste::counters().computeDispatches.load();
    std::vector<std::string> failures;
    queue.flush(renderer, [&](const std::string& why) { failures.push_back(why); });
    CHECK(failures.empty());
    CHECK(waste::counters().computePasses.load() == passes + 2);
    CHECK(waste::counters().computeDispatches.load() == dispatches + 4);
    waste::setDebugEnabled(false);
    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(2);
    while (reads.size() < 2 && std::chrono::steady_clock::now() < until) {
        renderer.poll();
        events.drain();
    }
    CHECK(reads == (std::vector<float>{21, 121}));
}

// A copy from one emitter need not end the compute pass for another. If a later dispatch writes the
// first emitter's storage again, its earlier copy must take the old value first.
void independentComputeReadbacksSharePass() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    namespace g = shader::graph;
    const auto first = BufferAttribute::fromFloats({0}, 1);
    const auto second = BufferAttribute::fromFloats({10}, 1);
    const auto alias = BufferAttribute::fromFloats({0}, 1);
    alias->store = first->store;
    const auto kernel = [](const std::shared_ptr<BufferAttribute>& values) {
        auto storage = g::storage("emitterReadback", shader::Type::f32());
        storage.object = values;
        auto value = storage.element(g::instanceIndex());
        g::Block body;
        body.assign(value, g::add(value, g::float_(2)));
        return g::computeNode(body.node(), 1);
    };
    ComputeQueue queue;
    std::array<float, 3> observed{-1, -1, -1};
    size_t completed = 0;
    const auto read = [&](size_t index) {
        return [&, index](GpuStatus status, std::vector<uint8_t> bytes) {
            CHECK(status == GpuStatus::Ok && bytes.size() == sizeof(float));
            if (bytes.size() == sizeof(float)) std::memcpy(&observed[index], bytes.data(), sizeof(float));
            ++completed;
        };
    };
    queue.dispatch(kernel(first));
    queue.readback(first, read(0));
    queue.dispatch(kernel(second));
    queue.readback(second, read(1));
    queue.dispatch(kernel(alias));
    queue.readback(first, read(2));
    waste::setDebugEnabled(true);
    const auto before = waste::counters().computePasses.load();
    const auto maps = waste::counters().readbackMaps.load();
    std::vector<std::string> failures;
    queue.flush(renderer, [&](const std::string& why) { failures.push_back(why); });
    CHECK(failures.empty());
    CHECK(waste::counters().computePasses.load() == before + 2);
    CHECK(waste::counters().readbackMaps.load() == maps + 2);
    waste::setDebugEnabled(false);
    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(2);
    while (completed < observed.size() && std::chrono::steady_clock::now() < until) {
        renderer.poll();
        events.drain();
    }
    CHECK((observed == std::array<float, 3>{2, 12, 4}));
}

// A post pass the author labels with a stage reports its GPU time under that stage's segment, not under "other
// passes", and the segments still add up to the frame (web_host.cpp exports each as a `tnw_web_frame` field).
void gpuTimerSplitsTheLabelledGather() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    if (!wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TimestampQuery)) {
        std::printf("no timestamp-query on this device: nothing to time\n");
        return;
    }
    namespace g = shader::graph;
    LitScene s;
    RenderDatabase database;
    renderer.setGpuTimer(true);
    for (const uint8_t stage : {g::kStageNone, g::kStageScreenSpaceGi}) {
        const auto live = g::uniform("gatherColour", shader::Type::vec(4), {0.25f, 0.5f, 0.75f, 1});
        auto rtt = std::make_shared<g::NodeData>();
        rtt->kind = g::Kind::RenderTexture;
        rtt->type = shader::Type::vec(4);
        rtt->name = stage == g::kStageNone ? "rtt_unlabelled" : "rtt_gather";
        rtt->args = {live, g::uv()};
        rtt->rtt = std::make_shared<g::RttState>();
        auto& state = *rtt->rtt;
        state.width = state.height = 32;
        state.stage = stage;
        state.target = RenderTarget::make(32, 24, kTextureHalfFloatType);
        state.source = live;
        state.quad = std::make_shared<Mesh>(makePlaneGeometry(2, 2), std::make_shared<Material>(MaterialType::Basic, true));
        state.material = state.quad->material;
        state.material->rawNodeMaterial = true;
        state.material->nodes.fragmentNode = live;
        renderer.setPostGraph(rtt);
        const uint64_t before = renderer.gpuSamples();
        // A sample is read back asynchronously: render a few frames, as a game does, until one lands.
        for (int frame = 0; frame < 8 && renderer.gpuSamples() == before; ++frame) {
            database.render(renderer, s.scene, s.camera);
            while (renderer.gpu().completedSerial() < renderer.gpu().submittedSerial()) {
                renderer.poll();
                events.drain();
            }
            const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(250);
            while (renderer.gpuSamples() == before && std::chrono::steady_clock::now() < until) {
                renderer.poll();
                events.drain();
            }
        }
        CHECK(renderer.gpuSamples() > before);
        const auto segments = renderer.lastGpuSegments();
        CHECK(segments[1] > 0 && segments[3] > 0);  // the scene pass and the output pass
        if (stage == g::kStageNone) CHECK(segments[2] > 0 && segments[4] == 0);  // the pass counts as an other pass
        else CHECK(segments[4] > 0);                                            // the labelled pass has its own segment
        CHECK(renderer.lastGpuMs() == segments[0] + segments[1] + segments[2] + segments[3] + segments[4]);
    }
}

// PRD-554: blitTo draws a UI overlay's premultiplied frame "over" the world, a steady overlay (the
// same version) uploads nothing, and removing it gives the world back.
void overlayOverFrame() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    LitScene s;
    RenderDatabase database;
    const Handle target = renderer.gpu().createTexture(
        16, 16, WGPUTextureFormat_RGBA8Unorm, WGPUTextureUsage(WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc));
    WGPUTextureViewDescriptor viewDesc = {};
    viewDesc.dimension = WGPUTextureViewDimension_2D;
    viewDesc.mipLevelCount = 1;
    viewDesc.arrayLayerCount = 1;
    WGPUTextureView view = wgpuTextureCreateView(renderer.gpu().texture(target), &viewDesc);
    const auto frame = [&] {
        database.render(renderer, s.scene, s.camera);
        CHECK(renderer.blitTo(context.getQueue(), view, WGPUTextureFormat_RGBA8Unorm));
        const std::vector<uint8_t> pixels = readTexture(renderer, events, target);
        CHECK(pixels.size() == 16 * 16 * 4);
        const size_t at = (8 * 16 + 8) * 4;  // the centre: the lit sphere
        return std::array<int, 4>{pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]};
    };
    const auto world = frame();
    std::vector<uint8_t> page(4 * 4 * 4);
    for (size_t i = 0; i < page.size(); i += 4) page[i] = page[i + 3] = 128;  // half-covering red, premultiplied
    renderer.setOverlay(page.data(), 4, 4, 1);
    const auto over = frame();
    const auto blend = [](int overlay, int below) { return overlay + below * (255 - 128) / 255; };
    std::fprintf(stderr, "overlay: world %d,%d,%d,%d -> %d,%d,%d,%d\n", world[0], world[1], world[2], world[3], over[0],
                 over[1], over[2], over[3]);
    CHECK(std::abs(over[0] - blend(128, world[0])) <= 2);
    CHECK(std::abs(over[1] - blend(0, world[1])) <= 2);
    CHECK(std::abs(over[2] - blend(0, world[2])) <= 2);
    // A desktop web view's B,G,R,A rows with padding are the same page.
    std::vector<uint8_t> padded(4 * (4 * 4 + 8));
    for (size_t y = 0; y < 4; ++y)
        for (size_t x = 0; x < 4; ++x) padded[y * 24 + x * 4 + 2] = padded[y * 24 + x * 4 + 3] = 128;
    renderer.setOverlay(padded.data(), 4, 4, 7, 24, true);
    CHECK(frame() == over);
    renderer.setOverlay(page.data(), 4, 4, 1);
    // A screenshot reads the presented frame, the page over the world.
    std::vector<uint8_t> presented;
    bool read = false;
    CHECK(renderer.readPresented([&](GpuStatus status, std::vector<uint8_t> pixels) {
        if (status == GpuStatus::Ok) presented = std::move(pixels);
        read = true;
    }) == GpuStatus::Ok);
    // A time bound, not a poll count: on a loaded host 4000 polls can end before the readback lands.
    for (const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(10);
         !read && std::chrono::steady_clock::now() < until;) {
        renderer.poll();
        events.drain();
    }
    CHECK(read);
    const size_t centre = (8 * 16 + 8) * 4;
    CHECK(presented.size() == 16 * 16 * 4 && presented[centre] == over[0] && presented[centre + 1] == over[1]);
    const uint64_t uploads = renderer.overlayUploads();
    renderer.setOverlay(page.data(), 4, 4, 1);
    frame();
    CHECK(renderer.overlayUploads() == uploads);  // the same version: no copy
    renderer.setOverlay(page.data(), 4, 4, 2);
    CHECK(renderer.overlayUploads() == uploads + 1);
    // Only the parts that changed go to the graphics card, and only over the version that they changed from.
    std::vector<uint8_t> blue(page.size());
    for (size_t i = 0; i < blue.size(); i += 4) blue[i + 2] = blue[i + 3] = 128;
    const uint64_t whole = renderer.gpu().texturePartBytes();
    renderer.setOverlay(blue.data(), 4, 4, 3, 0, false, {{0, 0, 1, 1}}, 2);
    CHECK(renderer.gpu().texturePartBytes() == whole + 4);
    CHECK(frame() == over);  // the centre lies outside the part: the page there is the old one
    renderer.setOverlay(blue.data(), 4, 4, 4, 0, false, {{1, 1, 3, 2}, {1, 3, 1, 1}}, 3);
    CHECK(renderer.gpu().texturePartBytes() == whole + 4 + 28);
    const auto moved = frame();
    CHECK(std::abs(moved[2] - blend(128, world[2])) <= 2 && std::abs(moved[0] - blend(0, world[0])) <= 2);
    renderer.setOverlay(page.data(), 4, 4, 6, 0, false, {{0, 0, 1, 1}}, 5);  // version 5 was never shown here
    CHECK(renderer.gpu().texturePartBytes() == whole + 4 + 28 + 64);
    CHECK(frame() == over);
    renderer.setOverlay(nullptr, 0, 0, 0);
    const auto back = frame();
    CHECK(back == world);
    wgpuTextureViewRelease(view);
}

// A timed frame resolves its query set and reads it back; only a caller of lastGpuMs wants that, so
// a renderer times nothing until it is asked.
void gpuTimerIsOptIn() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    if (!wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TimestampQuery)) {
        std::printf("no timestamp-query on this device: nothing to time\n");
        return;
    }
    LitScene s;
    RenderDatabase database;
    const auto frames = [&](int count) {
        for (int frame = 0; frame < count; ++frame) {
            database.render(renderer, s.scene, s.camera);
            const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(60);
            while (std::chrono::steady_clock::now() < until) {
                renderer.poll();
                events.drain();
            }
        }
    };
    frames(6);
    CHECK(renderer.gpuSamples() == 0 && renderer.lastGpuMs() < 0);  // the default frame is untimed
    renderer.setGpuTimer(true);
    for (int attempt = 0; attempt < 10 && renderer.gpuSamples() == 0; ++attempt)  // a sample lands asynchronously, later under load
        frames(2);
    CHECK(renderer.gpuSamples() > 0 && renderer.lastGpuMs() >= 0);
}

void msaaEdges() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(32, 32);

    auto geometry = std::make_shared<BufferGeometry>();
    const std::vector<double> positions = {
        -1.0, -1.0, 0.0,
         1.0, -1.0, 0.0,
         1.0,  1.0, 0.0,
    };
    geometry->setAttribute("position", BufferAttribute::fromFloats(positions, 3));

    auto material = std::make_shared<Material>(MaterialType::Basic);
    material->color.setRGB(1.0, 1.0, 1.0);
    Scene scene;
    Mesh mesh(geometry, material);
    scene.add(mesh);

    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 2;
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld(true);

    RenderDatabase database;

    // 1x sample count
    renderer.setSampleCount(1);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    const auto px1x = read(renderer, events);
    CHECK(px1x.size() == 32 * 32 * 4);
    for (size_t i = 0; i < px1x.size(); i += 4) {
        const uint8_t r = px1x[i];
        CHECK(r == 0 || r == 255);
    }

    // 4x sample count
    renderer.setSampleCount(4);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    const auto px4x = read(renderer, events);
    CHECK(px4x.size() == 32 * 32 * 4);
    int edgePixels = 0;
    for (size_t i = 0; i < px4x.size(); i += 4) {
        const uint8_t r = px4x[i];
        if (r > 20 && r < 235) {
            ++edgePixels;
        }
    }
    std::fprintf(stderr, "msaa edges: 4x edge pixel count = %d\n", edgePixels);
    CHECK(edgePixels >= 8);

    // Pipeline cache never mixes counts: render 1x, then 4x, then 1x again
    renderer.setSampleCount(1);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    CHECK(renderer.diagnostics().empty());

    renderer.setSampleCount(4);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    CHECK(renderer.diagnostics().empty());

    renderer.setSampleCount(1);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    CHECK(renderer.diagnostics().empty());

    // 4x with TRAA: its velocity pass and resolve read the resolved depth, with no validation error.
    renderer.setSampleCount(4);
    renderer.setTraa(TraaOptions{});
    WGPUDevice device = context.getDevice();
    wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    ScopeVerdict verdict;
    popScope(device, renderer, events, verdict);
    CHECK(verdict.clean());
    CHECK(database.diagnostics().empty());
    CHECK(renderer.diagnostics().empty());
}

// A flat-shaded lit mesh needs no normal attribute (three's NodeMaterial.setupNormal takes the face
// normal from the position's derivatives). A glTF without NORMAL, the Khronos Fox, loads that way: the
// draw must reach the main pass and light the mesh instead of vanishing from it.
void flatShadingNeedsNoNormals() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);

    Scene scene;
    PerspectiveCamera camera(60, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 0, 4);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 3.0);
    light->position.set(2, 3, 5);
    scene.add(*light);

    auto geometry = makeBoxGeometry(1.5, 1.5, 1.5);
    geometry->deleteAttribute("normal");
    auto material = std::make_shared<Material>(MaterialType::Standard);
    material->flatShading = true;
    Mesh mesh(geometry, material);
    scene.add(mesh);

    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(database.diagnostics().empty());
    CHECK(renderer.diagnostics().empty());
    CHECK(renderer.lastFrame().draws == 2);  // the box and the output pass
    CHECK(renderer.lastFrame().triangles > 3);

    std::vector<uint8_t> pixels;
    bool read = false;
    renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
        if (status == GpuStatus::Ok) pixels = std::move(px);
        read = true;
    });
    for (int i = 0; i < 5000 && !read; ++i) {
        renderer.poll();
        events.drain();
        if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    const size_t centre = (size_t{24} * 64 + 32) * 4;
    CHECK(pixels.size() == size_t{64} * 48 * 4 && (pixels[centre] | pixels[centre + 1] | pixels[centre + 2]) != 0);
}

// Shadow-camera layers: a light shadow camera can draw casters on layers excluded by the main camera.
void shadowCameraLayers() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);

    Scene scene;
    PerspectiveCamera camera(60, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 2, 5);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    light->position.set(5, 10, 5);
    light->setCastShadow(true);
    light->shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    scene.add(*light);

    auto geom = makeBoxGeometry(1, 1, 1);
    auto mat0 = std::make_shared<Material>(MaterialType::Standard);
    auto mesh0 = std::make_shared<Mesh>(geom, mat0);
    mesh0->setCastShadow(true);
    mesh0->setLayer(0);
    scene.add(*mesh0);

    auto mat2 = std::make_shared<Material>(MaterialType::Standard);
    auto mesh2 = std::make_shared<Mesh>(geom, mat2);
    mesh2->setCastShadow(true);
    mesh2->setLayer(2);
    mesh2->position.set(2, 0, 0);
    scene.add(*mesh2);

    RenderDatabase database;
    database.shadowMapEnabled = true;
    database.batching = false;

    // 1. Shadow camera mask = (1<<0)|(1<<2):
    // layer-2 mesh is drawn in light's shadow pass and NOT in main pass;
    // layer-0 mesh is in both.
    database.render(renderer, scene, camera);
    auto stats = renderer.lastFrame();
    CHECK(stats.draws == 2);
    CHECK(stats.shadowDraws == 2);
    // The shadow pass counts its triangles beside its draws (three's Info counts both passes): two
    // draws of one geometry, then one when the layer mask drops a caster.
    const uint64_t twoCasters = stats.shadowTriangles;
    CHECK(twoCasters > 0 && twoCasters % 2 == 0);

    // 2. Default case: shadow camera with mask 1 uses the main camera's mask.
    // A layer-2 mesh casts only if the main camera enables layer 2.
    light->shadow.camera->setLayerMask(1);
    database.render(renderer, scene, camera);
    stats = renderer.lastFrame();
    CHECK(stats.draws == 2);
    CHECK(stats.shadowDraws == 1);
    CHECK(stats.shadowTriangles == twoCasters / 2);

    camera.enableLayer(2);
    database.render(renderer, scene, camera);
    stats = renderer.lastFrame();
    CHECK(stats.draws == 3);
    CHECK(stats.shadowDraws == 2);

    // 3. Batching: items never merge across distinct mainPass or layer bits.
    Scene batchScene;
    PerspectiveCamera batchCam(60, 4.0 / 3, 0.1, 100);
    batchCam.position.set(0, 2, 5);
    batchCam.lookAt(0, 0, 0);
    batchCam.updateProjectionMatrix();
    auto batchLight = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    batchLight->position.set(0, 10, 0); // frame the light above the y=2 layer-2 meshes so they sit inside the shadow frustum
    batchLight->setCastShadow(true);
    batchLight->shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    batchScene.add(*batchLight);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 4; ++i) {
        auto m = std::make_shared<Mesh>(geom, mat0);
        m->setCastShadow(true);
        m->setLayer(0);
        m->position.set(-2.0 + i, 0, 0);
        batchScene.add(*m);
        meshes.push_back(m);
    }
    for (int i = 0; i < 4; ++i) {
        auto m = std::make_shared<Mesh>(geom, mat0);
        m->setCastShadow(true);
        m->setLayer(2);
        m->position.set(-2.0 + i, 2, 0);
        batchScene.add(*m);
        meshes.push_back(m);
    }
    RenderDatabase batchDb;
    batchDb.shadowMapEnabled = true;
    batchDb.batching = true;
    batchDb.render(renderer, batchScene, batchCam);
    auto batchStats = renderer.lastFrame();
    // Main pass draws only layer-0 batch (1 merged draw) + 1 output quad = 2
    CHECK(batchStats.draws == 2);
    // Shadow pass draws 2 batches (layer-0 merged batch + layer-2 merged batch) = 2
    CHECK(batchStats.shadowDraws == 2);
    CHECK(batchDb.lastBatches().first == 2 && batchDb.lastBatches().second == 8);
}

}  // namespace

// A glTF image decodes after the mesh first draws, and a render target can die, with no material
// version bump either way: the draw picks up the map once it samples, and drops it when it stops.
void mapSampleabilityChanges() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto map = std::make_shared<Texture>();  // what the glTF loader makes before decodeImage lands
    material->maps["map"] = map;
    Mesh plane(makePlaneGeometry(1, 1), material);
    scene.add(plane);
    CHECK(database.prepare(scene, camera, lights).at(0).map == nullptr);
    map->width() = map->height() = 1;
    map->data() = {200, 200, 200, 255};
    CHECK(database.prepare(scene, camera, lights).at(0).map == map.get());
    auto target = std::make_shared<int>();
    auto colour = std::make_shared<Texture>();
    colour->renderTarget = target;
    material->maps["map"] = colour;
    material->needsUpdate();
    CHECK(database.prepare(scene, camera, lights).at(0).map == colour.get());
    target.reset();
    CHECK(database.prepare(scene, camera, lights).at(0).map == nullptr);
}

// Batch groups that first appear together grow the per-group cache store within one prepare; each
// draw's cache pointer must stay where the next frame finds it, never in a reallocated-away block.
void batchCachesStayPut() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    camera.position.set(32, 80, 200); // every geometry inside the frustum
    camera.lookAt(32, 0, 32);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int g = 0; g < 64; ++g) {
        const auto geometry = makeBoxGeometry();
        geometry->scale(1, 1 + g / 100.0, 1); // distinct bytes: equal boxes would batch as one group
        auto material = std::make_shared<Material>(MaterialType::Standard);
        for (int i = 0; i < 4; ++i) {
            auto mesh = std::make_shared<Mesh>(geometry, material);
            mesh->position.set(g, 0, i);
            scene.add(*mesh); meshes.push_back(mesh);
        }
    }
    const auto first = database.prepare(scene, camera, lights);
    const auto second = database.prepare(scene, camera, lights);
    CHECK(first.size() == 64 && second.size() == 64);
    if (first.size() != second.size()) return;
    std::size_t moved = 0;
    for (std::size_t i = 0; i < first.size(); ++i) moved += first[i].cache != second[i].cache;
    std::printf("batch caches moved between frames: %zu of %zu\n", moved, first.size());
    CHECK(moved == 0);
}

// A batch's id breaks the opaque depth ties, so it stays a member mesh's id as three's would: a group-derived id
// changed which of two exactly coplanar draws wins (PRD-754 review).
void batchKeepsMemberId() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    camera.position.set(4, 20, 50);
    camera.lookAt(4, 0, 4);
    std::vector<std::shared_ptr<Mesh>> meshes;
    std::vector<uint64_t> ids;
    for (int g = 0; g < 8; ++g) {
        const auto geometry = makeBoxGeometry();
        geometry->scale(1, 1 + g / 100.0, 1); // distinct bytes: equal boxes would batch as one group
        auto material = std::make_shared<Material>(MaterialType::Standard);
        for (int i = 0; i < 4; ++i) {
            auto mesh = std::make_shared<Mesh>(geometry, material);
            mesh->position.set(g, 0, i);
            scene.add(*mesh); meshes.push_back(mesh); ids.push_back(mesh->id());
        }
    }
    const auto& items = database.prepare(scene, camera, lights);
    std::size_t foreign = 0;
    for (const DrawItem& d : items) foreign += std::find(ids.begin(), ids.end(), d.id) == ids.end();
    std::printf("batch draws: %zu, ids that are no member's: %zu\n", items.size(), foreign);
    CHECK(items.size() == 8);
    CHECK(foreign == 0);
}

// three's projectObject frustum-culls each Mesh, Line, Sprite and InstancedMesh (its instance-aware
// sphere) unless `frustumCulled` is false; a culled shadow caster still reaches the shadow pass.
void frustumCulling() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    database.batching = false; // one item per mesh
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    const auto add = [&](std::shared_ptr<Mesh> mesh, double x, double z) {
        mesh->position.set(x, 0, z);
        scene.add(*mesh);
        return mesh;
    };
    const auto inside = add(std::make_shared<Mesh>(geometry, material), 0, 0);
    const auto behind = add(std::make_shared<Mesh>(geometry, material), 0, 20);
    const auto aside = add(std::make_shared<Mesh>(geometry, material), 200, 0);
    const auto unculled = add(std::make_shared<Mesh>(geometry, material), 0, 30);
    unculled->frustumCulled = false;
    const auto caster = add(std::make_shared<Mesh>(geometry, material), -200, 0);
    caster->setCastShadow(true);
    // Frame the shadow caster so the test's caster reaches the shadow pass.
    auto sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    sun->setCastShadow(true);
    auto& sc = static_cast<OrthographicCamera&>(*sun->shadow.camera);
    sc.left = -300; sc.right = 300; sc.top = 300; sc.bottom = -300; sc.near = 0.1; sc.far = 1000;
    scene.add(*sun);
    // Its geometry sits behind the camera; its one instance is moved in front of it.
    const auto instanced = std::make_shared<InstancedMesh>(geometry, material, 1);
    instanced->setMatrixAt(0, Matrix4().makeTranslation(0, 0, -25));
    add(instanced, 0, 25);
    const auto sprite = std::make_shared<Sprite>();
    sprite->position.set(0, 0, 40);
    scene.add(*sprite);
    const auto& items = database.prepare(scene, camera, lights);
    std::size_t main = 0, shadowOnly = 0;
    for (const auto& item : items) (item.mainPass ? main : shadowOnly) += 1;
    std::printf("frustum: %zu main, %zu shadow-only of %zu items\n", main, shadowOnly, items.size());
    CHECK(main == 3);       // inside, unculled, instanced
    CHECK(shadowOnly == 1); // the caster off to the side
    (void)inside; (void)behind; (void)aside;
}

// PRD-651: an alpha-tested caster casts its cut, as three's shadow pass does. A leaf card whose map is
// transparent on one half shades half its footprint on the floor, not the whole card; a FrontSide card
// facing the light casts nothing (three draws its back faces), and DoubleSide casts from both faces.
void maskedShadow() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    Scene scene;
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    DirectionalLight light{Color(1, 1, 1), 3};
    light.position.set(0.001, 10, 0);
    light.setCastShadow(true);
    light.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    scene.add(light);
    auto floorMaterial = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makePlaneGeometry(4, 4), floorMaterial};
    floor.rotation.set(-M_PI / 2, 0, 0);
    floor.setReceiveShadow(true);
    scene.add(floor);
    // The card's left texel is transparent, its right opaque; it draws only on the light's layer 2,
    // so the camera sees the floor under it.
    auto map = std::make_shared<Texture>();
    map->width() = 2; map->height() = 1;
    map->data() = {255, 255, 255, 0, 255, 255, 255, 255};
    map->needsUpdate();
    auto leaf = std::make_shared<Material>(MaterialType::Standard);
    leaf->maps["map"] = map;
    leaf->alphaTest = 0.5;
    Mesh card{makePlaneGeometry(2, 2), leaf};
    card.rotation.set(-M_PI / 2, 0, 0);  // faces the light
    card.position.y = 1;
    card.setCastShadow(true);
    card.setLayer(2);
    scene.add(card);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    // The fraction of the card's footprint (the centre 32 x 32 pixels) darker than half the lit floor.
    const auto shadowed = [&] {
        database.render(renderer, scene, camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{64} * 64 * 4);
        const uint8_t lit = pixels[(size_t{2} * 64 + 2) * 4];  // a corner outside the footprint
        CHECK(lit > 64);
        int dark = 0;
        for (int y = 18; y < 46; ++y)
            for (int x = 18; x < 46; ++x) dark += pixels[(size_t(y) * 64 + x) * 4] < lit / 2;
        return dark / double(28 * 28);
    };
    leaf->side = Side::Double;
    const double cut = shadowed();
    leaf->side = Side::Front;
    const double frontFacingLight = shadowed();
    leaf->alphaTest = 0;
    leaf->shadowSide = Side::Front;  // material.shadowSide draws the front face that faces the light
    const double frontShadowSide = shadowed();
    leaf->shadowSide.reset();
    leaf->side = Side::Double;
    const double solid = shadowed();
    std::printf("masked shadow: cut %.3f, front side facing the light %.3f, shadowSide front %.3f, solid %.3f\n", cut,
                frontFacingLight, frontShadowSide, solid);
    CHECK(frontShadowSide > 0.95);
    CHECK(solid > 0.95);                   // the card without a cut shades its whole footprint
    CHECK(std::abs(cut - 0.5) < 0.05);     // the cut card shades its opaque half
    CHECK(frontFacingLight < 0.05);        // three's shadowSide: a FrontSide caster draws its back faces
}

// three r187 NodeMaterial.setupDiffuseColor: `alphaTestNode ?? alphaTest` is the cutoff, and a set node tests even
// when alphaTest is 0. The shadow pass copies alphaTestNode too. The owned engine had no slot, so a mip-compensated
// cutoff (Strata's spruce crowns) stayed the flat alphaTest in both passes. The card's texel alpha is 0.302.
void alphaTestNode() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    Scene scene;
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    DirectionalLight light{Color(1, 1, 1), 3};
    light.position.set(0.001, 10, 0);
    light.setCastShadow(true);
    light.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    scene.add(light);
    auto floorMaterial = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makePlaneGeometry(4, 4), floorMaterial};
    floor.rotation.set(-M_PI / 2, 0, 0);
    floor.setReceiveShadow(true);
    scene.add(floor);
    auto map = std::make_shared<Texture>();
    map->width() = 1; map->height() = 1;
    map->data() = {255, 255, 255, 77};
    map->needsUpdate();
    auto leaf = std::make_shared<Material>(MaterialType::Standard);
    leaf->maps["map"] = map;
    leaf->side = Side::Double;
    Mesh card{makePlaneGeometry(2, 2), leaf};
    card.rotation.set(-M_PI / 2, 0, 0);
    card.position.y = 1;
    scene.add(card);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    // The fraction of the card's footprint (the centre 32 x 32 pixels) darker than half the lit floor.
    const auto dark = [&] {
        database.render(renderer, scene, camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{64} * 64 * 4);
        const uint8_t lit = pixels[(size_t{2} * 64 + 2) * 4];
        CHECK(lit > 64);
        int count = 0;
        for (int y = 18; y < 46; ++y)
            for (int x = 18; x < 46; ++x) count += pixels[(size_t(y) * 64 + x) * 4] < lit / 2;
        return count / double(28 * 28);
    };
    // Colour pass: a black card on the camera's layer hides the floor where it draws.
    leaf->color = {0, 0, 0};
    card.setCastShadow(false);
    card.setLayer(0);
    leaf->alphaTest = 0.5; leaf->nodes = {};
    const double flatDiscard = dark();  // 0.302 <= 0.5
    leaf->nodes.alphaTestNode = g::float_(0.2); leaf->needsUpdate();
    const double nodeLowers = dark();   // 0.302 > 0.2
    leaf->alphaTest = 0;
    const double nodeAlone = dark();    // a set node tests with alphaTest 0
    leaf->nodes.alphaTestNode = g::float_(0.9); leaf->needsUpdate();
    const double nodeRaises = dark();   // 0.302 <= 0.9
    // Shadow pass: a white card on the light's layer casts the footprint its cutoff keeps.
    leaf->color = {1, 1, 1};
    card.setCastShadow(true);
    card.setLayer(2);
    leaf->alphaTest = 0.5; leaf->nodes = {};
    const double shadowFlat = dark();
    leaf->nodes.alphaTestNode = g::float_(0.2); leaf->needsUpdate();
    const double shadowLowers = dark();
    leaf->alphaTest = 0.1;
    leaf->nodes.alphaTestNode = g::float_(0.9); leaf->needsUpdate();
    const double shadowRaises = dark();
    // A cutoff that samples the node's own texture (texture(object), as the far-tree impostor reads its atlas) binds
    // that texture in the shadow pass too (PRD-858): red 51 cuts at 0.2 and keeps the footprint, red 230 at 0.9 does not.
    const auto cutoff = [&](uint8_t red) {
        auto texture = std::make_shared<Texture>();
        texture->width() = 1; texture->height() = 1;
        texture->data() = {red, 0, 0, 255};
        texture->needsUpdate();
        leaf->nodes.alphaTestNode =
            g::swizzle(g::objectTexture(texture, "nodeMapT" + std::to_string(texture->ident.value()), g::uv()), "x");
        leaf->needsUpdate();
        return dark();
    };
    const double textureLowers = cutoff(51), textureRaises = cutoff(230);
    std::printf("alphaTestNode shadow from a node texture: 0.2 %.3f, 0.9 %.3f\n", textureLowers, textureRaises);
    CHECK(textureLowers > 0.95);
    CHECK(textureRaises < 0.05);
    std::printf("alphaTestNode: colour flat %.3f, node 0.2 %.3f, node alone %.3f, node 0.9 %.3f; shadow flat %.3f, node 0.2 %.3f, node 0.9 %.3f\n",
                flatDiscard, nodeLowers, nodeAlone, nodeRaises, shadowFlat, shadowLowers, shadowRaises);
    CHECK(flatDiscard < 0.05);
    CHECK(nodeLowers > 0.95);
    CHECK(nodeAlone > 0.95);
    CHECK(nodeRaises < 0.05);
    CHECK(shadowFlat < 0.05);
    CHECK(shadowLowers > 0.95);
    CHECK(shadowRaises < 0.05);
}

// PRD-643: a Two Sided Foliage leaf lets the sun through from behind, as Unreal's SSS_TYPE_TWO_SIDED_WRAP does:
// subsurfaceColor x saturate((-N.L + 0.5) / 2.25) x D_GGX(alpha 0.6, saturate(-V.L)) x the sun, with no N.L and no
// 1/pi. Three cards face the camera with the sun straight behind them, so no card takes front light: the marked
// card with a subsurfaceColor matches the closed form, and a marked card without one and an unmarked card with one
// stay black.
void foliageTransmission() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-3, 3, 3, -3, 0.1, 20);  // 16 pixels per metre
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 1};
    sun.position.set(0, -5, 0.001);  // under the cards: straight behind them from the camera
    scene.add(sun);
    const Color subsurface(0.5, 0.4, 0.1);
    std::vector<std::unique_ptr<Mesh>> cards;
    const auto card = [&](double x, bool marked, bool withColour) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->side = Side::Double;
        material->color = Color(0.2, 0.5, 0.3);
        material->twoSidedFoliage = marked;
        material->hasSubsurfaceColor = withColour;
        if (withColour) material->subsurfaceColor = subsurface;
        cards.push_back(std::make_unique<Mesh>(makePlaneGeometry(1.5, 1.5), material));
        cards.back()->rotation.set(-M_PI / 2, 0, 0);
        cards.back()->position.set(x, 0, 0);
        scene.add(*cards.back());
    };
    card(0, true, true);  // in the middle, where the view direction is the camera's axis
    card(-2, true, false);
    card(2, false, true);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera);
    std::vector<uint8_t> pixels;
    bool read = false;
    renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
        if (status == GpuStatus::Ok) pixels = std::move(px);
        read = true;
    });
    for (int i = 0; i < 5000 && !read; ++i) {
        renderer.poll();
        events.drain();
        if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(pixels.size() == size_t{96} * 96 * 4);
    const auto at = [&](int x, int c) { return double(pixels[(size_t{48} * 96 + size_t(x)) * 4 + c]); };
    const auto srgb = [](double v) { return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * std::pow(v, 1 / 2.4) - 0.055); };
    // -N.L = 1 and -V.L = 1: wrap (1 + 0.5) / 2.25, D_GGX at its peak 1 / (pi alpha^2).
    const double lobe = (1.5 / 2.25) / (M_PI * 0.36);
    const double expected[3] = {srgb(lobe * subsurface.r), srgb(lobe * subsurface.g), srgb(lobe * subsurface.b)};
    std::printf("foliage transmission: marked %.0f %.0f %.0f (closed form %.1f %.1f %.1f), marked bare %.0f, unmarked %.0f\n",
                at(48, 0), at(48, 1), at(48, 2), expected[0], expected[1], expected[2], at(16, 0), at(80, 0));
    for (int c = 0; c < 3; ++c) CHECK(std::abs(at(48, c) - expected[c]) <= 3);
    for (int c = 0; c < 3; ++c) CHECK(at(16, c) <= 1 && at(80, c) <= 1);
}

// PRD-651: a receiver marked twoSidedFoliage (Unreal's Two Sided Foliage shading model) looks its shadow
// up where it stands, and a source-angle filter widens to Unreal's 5 degree minimum on it. A plate 1 m
// above the floor with the sun at 45 degrees throws an edge at x = 1; a normal bias b along the floor's
// normal moves a biased lookup's edge to x = 1 - b. The floor is the receiver: a marked floor skips the
// bias, and a floor with two sides and a cut but no marker (Unreal's default lit) keeps it.
void leafReceiver() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-3, 3, 3, -3, 0.1, 20);  // 16 pixels per metre
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto row = [&](RenderDatabase& database, Scene& scene) {
        database.render(renderer, scene, camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{96} * 96 * 4);
        std::vector<double> out;
        for (int x = 0; x < 96; ++x) out.push_back(pixels[(size_t{48} * 96 + size_t(x)) * 4]);
        return out;
    };
    // The shadow edge on the middle row in metres (the first pixel brighter than half the lit floor, from
    // the left, interpolated) and the width between 15 and 85 percent of the lit floor.
    struct Edge { double at, width; };
    const auto edgeOf = [](const std::vector<double>& line) {
        const double lit = line[93], dark = *std::min_element(line.begin(), line.begin() + 80);
        CHECK(lit - dark > 20);
        const auto cross = [&](double fraction) {
            const double level = dark + (lit - dark) * fraction;
            for (int x = 1; x < 96; ++x)
                if (line[x - 1] < level && line[x] >= level) return x - 1 + (level - line[x - 1]) / (line[x] - line[x - 1]);
            return -1.0;
        };
        return Edge{(cross(0.5) - 48) / 16.0, (cross(0.85) - cross(0.15)) / 16.0};
    };
    // One floor, one plate, a sun at 45 degrees; the receiver's marker, side and cut and the light's bias vary.
    const auto edge = [&](bool foliage, Side side, double alphaTest, double normalBias, bool filter) {
        Scene scene;
        DirectionalLight light{Color(1, 1, 1), 3};
        light.position.set(-5, 5, 0);
        light.setCastShadow(true);
        light.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        light.shadow.normalBias = normalBias;
        if (filter) {
            auto options = std::make_shared<shadows::AtlasOptions>();
            options->clipExtents = {8};
            options->mapSize = 512;
            options->pageTexels = 128;
            options->lightDistance = 20;
            options->depthRange = 40;
            options->refreshStep = {0};
            light.shadow.virtualShadow = options;
            light.shadow.sourceAngleFilter = std::array<double, 6>{0.0047, 16, 16, 0};  // 0.27 degrees, Unreal's sun
        }
        scene.add(light);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->side = side;
        material->alphaTest = alphaTest;
        material->twoSidedFoliage = foliage;
        Mesh floor{makePlaneGeometry(6, 6), material};
        floor.rotation.set(-M_PI / 2, 0, 0);
        floor.setReceiveShadow(true);
        scene.add(floor);
        // The plate covers x < 0 at 1 m (2 m with the filter, so the gap is wide enough to measure).
        Mesh plate{makeBoxGeometry(3, 0.05, 6), std::make_shared<Material>(MaterialType::Standard)};
        plate.position.set(-1.5, filter ? 2 : 1, 0);
        plate.setCastShadow(true);
        plate.setLayer(2);
        scene.add(plate);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        // A virtual map is drawn on the first frame and read on the next.
        std::vector<double> line = row(database, scene);
        for (int frame = 0; frame < (filter ? 2 : 0); ++frame) line = row(database, scene);
        return edgeOf(line);
    };
    const double bias = 0.4;
    const Edge unbiased = edge(false, Side::Front, 0, 0, false);
    const Edge biased = edge(false, Side::Front, 0, bias, false);
    const Edge leaf = edge(true, Side::Double, 0.5, bias, false);
    const Edge marked = edge(true, Side::Front, 0, bias, false);
    const Edge plainCut = edge(false, Side::Double, 0.5, bias, false);
    std::printf("leaf receiver bias: unbiased %.3f, biased %.3f, marked leaf %.3f, marked alone %.3f, plain cut %.3f\n",
                unbiased.at, biased.at, leaf.at, marked.at, plainCut.at);
    CHECK(unbiased.at - biased.at > 0.3);          // the bias moves an ordinary receiver's edge by about b
    CHECK(std::abs(leaf.at - unbiased.at) < 0.1);  // a marked leaf keeps the unbiased edge
    CHECK(std::abs(marked.at - unbiased.at) < 0.1);       // the marker alone is the shading model
    CHECK(std::abs(plainCut.at - biased.at) < 0.1);       // two sides and a cut without it stay default lit
    const Edge hard = edge(false, Side::Front, 0, 0, true);
    const Edge hardCut = edge(false, Side::Double, 0.5, 0, true);
    const Edge soft = edge(true, Side::Double, 0.5, 0, true);
    std::printf("leaf receiver source: ordinary edge width %.3f m, plain cut %.3f m, marked leaf %.3f m\n", hard.width,
                hardCut.width, soft.width);
    CHECK(soft.width > hard.width + 0.15);         // the 5 degree minimum widens the marked leaf's penumbra
    CHECK(std::abs(hardCut.width - hard.width) < 0.05);   // a plain cut card keeps the sun's own source
}

// PCF's five taps turn by interleaved gradient noise of the pixel. With a fixed rotation a wide radius leaves a stipple
// the temporal pass cannot average (Lantern Vale, radius 12), so the noise takes Unreal's frame term: every PCF filter
// (directional, point, virtual) reads `shadowNoiseFrame`, which is the temporal pass's frame mod 8 and 0 without it.
void shadowNoiseFrame() {
    for (const char* kinds : {"D", "P", "2"}) {
        const auto fragment = shader::buildStage(shader::buildStandard({}, {}, {kinds}).fragment, 1);
        CHECK(fragment.wgsl.ok());
        CHECK(fragment.wgsl.code.find("shadowNoiseFrame") != std::string::npos);
    }
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(32, 32);
    PerspectiveCamera camera(60, 1, 0.1, 100);
    camera.position.set(0, 0, 4);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    Mesh box{makeBoxGeometry(1, 1, 1), std::make_shared<Material>(MaterialType::Standard)};
    scene.add(box);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    for (int frame = 0; frame < 3; ++frame) {
        database.render(renderer, scene, camera);
        CHECK(renderer.shadowNoiseFrame() == 0);  // no temporal pass: three's static rotation, a deterministic still
    }
    renderer.setTraa(TraaOptions{});
    std::vector<double> seen;
    for (int frame = 0; frame < 9; ++frame) {
        database.render(renderer, scene, camera);
        CHECK(renderer.shadowNoiseFrame() >= 0 && renderer.shadowNoiseFrame() < 8);
        seen.push_back(renderer.shadowNoiseFrame());
    }
    std::sort(seen.begin(), seen.end());
    CHECK(std::unique(seen.begin(), seen.end()) - seen.begin() == 8);  // eight rotations, as StateFrameIndexMod8
}

// PRD-653: a material marked roughDiffuse shades direct light with Unreal's Substrate rough diffuse (the EON
// model) where three shades Lambert. A grey floor seen from above at 26.6 degrees and lit at 45 degrees from the
// camera's side (back-scatter) or from the far side (forward scatter) differs between the two renders by EON's
// factor and by the 1 - F the Lambert path takes from its diffuse: E x N.L x albedo / pi x (g - (1 - F)). PRD-632: the
// Substrate path keeps all the diffuse, as a fresh Unreal project does (ShadingEnergyConservation.ush:7-31). The
// specular weight it drops moves a roughness-1 floor by well under a level. A lamp's Source Radius fades the model's
// roughness to nothing at 20 cm, so a lamp that large shades Lambert less the 1 - F.
void roughDiffuse() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear and unmapped: a pixel is radiance x 255
    PerspectiveCamera camera(20, 1, 0.1, 50);
    camera.position.set(0, 1, 2);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const double irradiance = 5, albedo = 0.5;
    const double nov = 1 / std::sqrt(5.0);  // the floor's centre, seen from (0, 1, 2)
    // EON's factor on Lambert in doubles, from the published model: the shader's twin.
    const auto factor = [&](double r, double nol, double vol) {
        const double s = vol - nov * nol, sOverT = std::max(s / std::max(1e-6, std::max(nov, nol)), s);
        const double single = 1 - r * (1 - 1 / (1.5 - 2 / (3 * M_PI)));
        const double multi = 1 - single * (1 + r * 0.262048 * (1 - nov));
        const double gain = 1 + 0.189468 * (1 - albedo) * r;
        return gain * (single * (1 + r * sOverT) + albedo * gain * multi);
    };
    // The floor's centre pixel, 0 to 255, under one sun or lamp 4 m away towards `towards`.
    const auto centre = [&](bool rough, bool lamp, const std::array<double, 3>& towards, double sourceRadius) {
        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), irradiance};
        PointLight bulb{Color(1, 1, 1), irradiance, 0, 0};  // no falloff: the floor sees the full irradiance
        bulb.sourceRadius = sourceRadius;
        Light& light = lamp ? static_cast<Light&>(bulb) : sun;
        light.position.set(4 * towards[0], 4 * towards[1], 4 * towards[2]);
        scene.add(light);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color = Color(albedo, albedo, albedo);
        material->roughness = 1;
        material->roughDiffuse = rough;
        Mesh floor{makePlaneGeometry(6, 6), material};
        floor.rotation.set(-M_PI / 2, 0, 0);
        scene.add(floor);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.render(renderer, scene, camera);
        const auto pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{96} * 96 * 4);
        return pixels.size() == size_t{96} * 96 * 4 ? double(pixels[(size_t{48} * 96 + 48) * 4]) : 0.0;
    };
    // The Lambert path's Schlick Fresnel at the half vector, in the engine's form (f0 0.04, f90 1).
    const auto fresnel = [&](const std::array<double, 3>& towards) {
        const double vy = 1 / std::sqrt(5.0), vz = 2 / std::sqrt(5.0);
        const double hy = vy + towards[1], hz = vz + towards[2], length = std::hypot(towards[0], hy, hz);
        const double vh = std::clamp((vy * hy + vz * hz) / length, 0.0, 1.0);
        const double e = std::exp2((vh * -5.55473 - 6.98316) * vh);
        return 0.04 * (1 - e) + e;
    };
    // What the two paths differ by: 255 x E x N.L x albedo / pi x (g - (1 - F)), for the light `towards` it.
    const auto shift = [&](const std::array<double, 3>& towards, double r) {
        const double nol = towards[1], vol = nov * towards[1] + 2 / std::sqrt(5.0) * towards[2];
        return 255 * irradiance * nol * albedo / M_PI * (factor(r, nol, vol) - (1 - fresnel(towards)));
    };
    const std::array<double, 3> back{0, M_SQRT1_2, M_SQRT1_2}, forward{0, M_SQRT1_2, -M_SQRT1_2};
    const double backShift = centre(true, false, back, 0) - centre(false, false, back, 0);
    const double forwardShift = centre(true, false, forward, 0) - centre(false, false, forward, 0);
    std::printf("rough diffuse: sun back-scatter %+.1f (expect %+.1f), forward %+.1f (expect %+.1f)\n", backShift,
                shift(back, 0.4), forwardShift, shift(forward, 0.4));
    CHECK(std::abs(backShift - shift(back, 0.4)) < 2.5);
    CHECK(std::abs(forwardShift - shift(forward, 0.4)) < 2.5);
    CHECK(backShift > 30 && forwardShift < -30);  // EON brightens the retro-reflection and darkens the forward lobe
    // A lamp's Source Radius: 0 is a sun's weight 1, 10 cm halves the model's roughness, 20 cm is Lambert.
    const double lambert = centre(false, true, back, 0);
    const double point = centre(true, true, back, 0) - lambert;
    const double half = centre(true, true, back, 0.1) - lambert;
    const double large = centre(true, true, back, 0.2) - lambert;
    std::printf("rough diffuse: lamp r0 %+.1f (expect %+.1f), r0.1 %+.1f (expect %+.1f), r0.2 %+.1f (expect %+.1f)\n",
                point, shift(back, 0.4), half, shift(back, 0.2), large, shift(back, 0));
    CHECK(std::abs(point - shift(back, 0.4)) < 2.5);
    CHECK(std::abs(half - shift(back, 0.2)) < 2.5);
    CHECK(std::abs(large - shift(back, 0)) <= 1.5);
}

// sourceRadiusShadowFilter on a lamp (PRD-650): a plate 2 m under a lamp 4 m above the floor throws an
// edge whose penumbra is 2 x sourceRadius x (4 - 2) / 2 m wide on the floor. The edge's width, in pixels
// whose shadowed-to-unshadowed ratio lies between 0.15 and 0.85, follows the radius for a point light's
// cube and a spot light's map: three's PCF and a radius of 0 stay hard.
void lampSourceRadius() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-3, 3, 3, -3, 0.1, 20);  // 16 pixels per metre
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto edgeWidth = [&](Light& lamp, LightShadow& shadow, std::optional<std::array<double, 4>> filter) {
        Scene scene;
        lamp.position.set(0, 4, 0);
        lamp.setCastShadow(true);
        shadow.mapSize = {1024, 1024};
        shadow.sourceRadiusFilter = filter;
        scene.add(lamp);
        Mesh floor{makePlaneGeometry(6, 6), std::make_shared<Material>(MaterialType::Standard)};
        floor.rotation.set(-M_PI / 2, 0, 0);
        floor.setReceiveShadow(true);
        scene.add(floor);
        // The plate covers x < 0 at 2 m, on layer 2 only, so the camera sees the floor under it.
        shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        Mesh plate{makeBoxGeometry(3, 0.05, 6), std::make_shared<Material>(MaterialType::Standard)};
        plate.position.set(-1.5, 2, 0);
        plate.setCastShadow(true);
        plate.setLayer(2);
        scene.add(plate);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        const auto row = [&] {
            database.render(renderer, scene, camera);
            std::vector<uint8_t> pixels;
            bool read = false;
            renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
                if (status == GpuStatus::Ok) pixels = std::move(px);
                read = true;
            });
            for (int i = 0; i < 5000 && !read; ++i) {
                renderer.poll();
                events.drain();
                if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            CHECK(pixels.size() == size_t{96} * 96 * 4);
            std::vector<double> red(96);
            for (int x = 0; x < 96; ++x) red[x] = pixels[(size_t{48} * 96 + x) * 4];
            return red;
        };
        const std::vector<double> shadowed = row();
        plate.setCastShadow(false);
        const std::vector<double> open = row();
        int width = 0, dark = 0;
        for (int x = 8; x < 88; ++x) {
            const double ratio = shadowed[x] / std::max(open[x], 1.0);
            width += ratio > 0.15 && ratio < 0.85;
            dark += ratio <= 0.15;
        }
        CHECK(dark > 10);  // the plate shades the floor
        scene.remove(lamp);
        return width;
    };
    // {sourceRadius, blockerSamples, filterSamples, penumbraScale}: a scale of 1 is the geometric penumbra.
    const std::array<double, 4> wide{0.5, 16, 16, 1}, none{0, 16, 16, 1}, resolved{0.5, 16, 16, 0.6};
    PointLight point{Color(1, 1, 1), 60};
    SpotLight spot{Color(1, 1, 1), 60};
    const int pointPcf = edgeWidth(point, point.shadow, std::nullopt), pointHard = edgeWidth(point, point.shadow, none),
              pointSoft = edgeWidth(point, point.shadow, wide), pointScaled = edgeWidth(point, point.shadow, resolved);
    const int spotPcf = edgeWidth(spot, *spot.shadow, std::nullopt), spotHard = edgeWidth(spot, *spot.shadow, none),
              spotSoft = edgeWidth(spot, *spot.shadow, wide), spotScaled = edgeWidth(spot, *spot.shadow, resolved);
    std::printf("lamp source radius edge px: point pcf %d, r0 %d, r0.5 %d, r0.5 x0.6 %d; spot pcf %d, r0 %d, r0.5 %d, r0.5 x0.6 %d\n",
                pointPcf, pointHard, pointSoft, pointScaled, spotPcf, spotHard, spotSoft, spotScaled);
    // A 0.5 m radius: a 1 m penumbra, 16 pixels. A disk light's edge is a circular segment's area, whose
    // 0.15-0.85 band is about 60% of it: 9.5 pixels, sampled here by 16 taps.
    for (const int soft : {pointSoft, spotSoft}) CHECK(soft >= 6 && soft <= 13);
    for (const int hard : {pointPcf, pointHard, spotPcf, spotHard}) CHECK(hard <= 3);
    // penumbraScale keeps a share of that width: 0.6 of 9.5 pixels is 5.7.
    for (const auto& [soft, scaled] : {std::pair{pointSoft, pointScaled}, std::pair{spotSoft, spotScaled}})
        CHECK(scaled >= 4 && scaled <= 8 && scaled * 10 <= soft * 8 && scaled * 10 >= soft * 4);
}

// PRD-650: a plate's edge thrown on a wall that the lamp sees 40 degrees off the wall's normal (cornell's
// red wall), the wall in the shadow map too. The wall's own texels nearer the lamp than a receiver are not
// blockers: the receiver's plane decides, so the edge keeps its geometric width. A 0.5 m disk 3 m above a
// plate whose edge is 1.2 m out, on a wall 2 m out, throws a 0.15-0.85 band of 8.3 pixels at 16 pixels per
// metre; a wall that shades itself narrows it to 1 or 2 pixels. The same edge on a flat floor under the lamp
// is lampSourceRadius.
void lampSourceRadiusWall() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-3, 3, 3, -3, 0.1, 20);
    camera.position.set(8, 1.5, 0);
    camera.lookAt(-2, 1.5, 0);
    camera.updateProjectionMatrix();
    const auto edgeWidth = [&](Light& lamp, LightShadow& shadow, Object3D* aim, double penumbraScale) {
        Scene scene;
        lamp.position.set(0, 3, 0);
        lamp.setCastShadow(true);
        shadow.mapSize = {1024, 1024};
        shadow.sourceRadiusFilter = std::array<double, 4>{0.5, 16, 16, penumbraScale};
        scene.add(lamp);
        if (aim) scene.add(*aim);
        Mesh wall{makePlaneGeometry(6, 6), std::make_shared<Material>(MaterialType::Standard)};
        wall.rotation.set(0, M_PI / 2, 0);  // faces +x, towards the camera and the lamp
        wall.position.set(-2, 1.5, 0);
        wall.setReceiveShadow(true);
        wall.setCastShadow(true);  // the wall is in the map too: its texels nearer the lamp than a receiver are not blockers
        wall.material->shadowSide = Side::Double;  // a plane faces the lamp, so a front-face or back-face pass alone would drop it
        scene.add(wall);
        // The plate covers x in [-1.2, 0] at 1 m under the lamp, on layer 2 only, so the camera sees the wall.
        shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        Mesh plate{makeBoxGeometry(1.2, 0.05, 6), std::make_shared<Material>(MaterialType::Standard)};
        plate.position.set(-0.6, 2, 0);
        plate.setCastShadow(true);
        plate.setLayer(2);
        scene.add(plate);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        const auto column = [&] {
            database.render(renderer, scene, camera);
            const std::vector<uint8_t> pixels = read(renderer, events);
            CHECK(pixels.size() == size_t{96} * 96 * 4);
            std::vector<double> red(96);
            for (int y = 0; y < 96; ++y) red[y] = pixels[(size_t(y) * 96 + 48) * 4];
            return red;
        };
        const std::vector<double> shadowed = column();
        plate.setCastShadow(false);
        const std::vector<double> open = column();
        int width = 0, dark = 0;
        for (int y = 8; y < 88; ++y) {
            const double ratio = shadowed[y] / std::max(open[y], 1.0);
            width += ratio > 0.15 && ratio < 0.85;
            dark += ratio <= 0.15;
        }
        CHECK(dark > 10);  // the plate shades the wall
        scene.remove(lamp);
        if (aim) scene.remove(*aim);
        return width;
    };
    PointLight point{Color(1, 1, 1), 60};
    SpotLight spot{Color(1, 1, 1), 60};
    spot.target->position.set(-2, 1.3, 0);  // the edge's height on the wall
    const int pointWall = edgeWidth(point, point.shadow, nullptr, 1), spotWall = edgeWidth(spot, *spot.shadow, spot.target.get(), 1);
    const int pointKept = edgeWidth(point, point.shadow, nullptr, 0.6), spotKept = edgeWidth(spot, *spot.shadow, spot.target.get(), 0.6);
    std::printf("lamp source radius wall edge px: point %d, spot %d; at penumbraScale 0.6: point %d, spot %d\n", pointWall,
                spotWall, pointKept, spotKept);
    // The plate the lamp sees at a slant has a depth that falls across the search cone, so the blocker average
    // widens the edge to 1.7 to 2.2 times the geometric width at scale 1. A wall that shades itself is 1 or 2.
    for (const int wall : {pointWall, spotWall}) CHECK(wall >= 7 && wall <= 20);
    // The default scale keeps a share of that, never narrower than the self-shaded 1 or 2 pixels.
    for (const auto& [full, kept] : {std::pair{pointWall, pointKept}, std::pair{spotWall, spotKept}}) CHECK(kept >= 4 && kept < full);
}

// PRD-650: the soft filter never lights what the hard filter shades. lamp-room's crate stands on the floor
// under a 5 cm point lamp, and three's shadowSide stores the crate's back faces: on the floor a few
// centimetres behind its dark face the stored depth lies within centimetres of the receiver, so a blocker
// there reaches almost nothing. A filter that finds no blocker in reach and calls the receiver lit leaves a
// bright stripe in the crate's umbra (lamp-room point pose, 2026-10-21). Every floor pixel the hard filter
// shades below 0.35 of the open floor stays below 0.75 with the soft filter. The crate's bottom face lies in
// the floor's plane, so the floor beside its far foot ties with the stored depth to the last bit: both filters
// light a dotted line of single pixels along the foot unless the lamp stores its back faces a hair nearer.
void lampSourceRadiusCrate() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    constexpr int kWidth = 1280, kHeight = 720;
    renderer.setSize(kWidth, kHeight);
    PerspectiveCamera camera(36, double(kWidth) / kHeight, 0.05, 50);  // the pose's 60 degree horizontal fov
    camera.position.set(-0.4, 1.6, 2.2);
    camera.lookAt(-0.4, 0.3, -0.9);
    camera.updateProjectionMatrix();
    const auto render = [&](std::optional<std::array<double, 4>> filter, bool casters) {
        Scene scene;
        PointLight lamp{Color(1, 1, 1), 4, 12};
        lamp.position.set(0.6, 1.5, 0.4);
        lamp.setCastShadow(true);
        lamp.shadow.mapSize = {1024, 1024};
        lamp.shadow.sourceRadiusFilter = filter;
        auto& shadowCamera = static_cast<PerspectiveCamera&>(*lamp.shadow.camera);
        shadowCamera.near = 0.02;
        shadowCamera.updateProjectionMatrix();
        scene.add(lamp);
        const auto material = std::make_shared<Material>(MaterialType::Standard);
        std::vector<std::shared_ptr<Mesh>> meshes;
        const auto box = [&](double w, double h, double d, double x, double y, double z, double turn = 0) {
            auto mesh = std::make_shared<Mesh>(makeBoxGeometry(w, h, d), material);
            mesh->position.set(x, y, z);
            mesh->rotation.set(0, turn, 0);
            mesh->setCastShadow(casters);
            mesh->setReceiveShadow(true);
            scene.add(*mesh);
            meshes.push_back(mesh);
        };
        box(6.2, 0.2, 4.2, 0, -0.1, 0);                      // Floor
        box(6.2, 0.2, 4.2, 0, 3.1, 0);                       // Ceiling
        box(6.2, 3.2, 0.2, 0, 1.5, -2.1);                    // Back
        box(0.2, 3.2, 4.2, -3.1, 1.5, 0);                    // Wall_L
        box(0.2, 3.2, 4.2, 3.1, 1.5, 0);                     // Wall_R
        box(1.0, 0.05, 0.8, -2, 0.8, -0.5);                  // Table_L
        box(1.0, 0.05, 0.8, 2, 0.8, -0.5);                   // Table_R
        box(0.5, 0.5, 0.5, -0.4, 0.25, -0.6, M_PI / 9);      // Crate, 20 degrees about +Y
        box(0.01, 2.0, 0.01, 0.6, 1.0, -1.945);              // Rod
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        database.render(renderer, scene, camera);
        const std::vector<uint8_t> pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{kWidth} * kHeight * 4);
        std::vector<double> red(size_t{kWidth} * kHeight);
        for (size_t i = 0; i < red.size(); ++i) red[i] = pixels[i * 4];
        scene.remove(lamp);
        return red;
    };
    const std::vector<double> open = render(std::array<double, 4>{0, 16, 16, 1}, false);
    const std::vector<double> hard = render(std::array<double, 4>{0, 16, 16, 1}, true);
    const std::vector<double> soft = render(std::array<double, 4>{0.05, 16, 16, 0.6}, true);
    int shaded = 0, leaked = 0;
    for (size_t i = 0; i < open.size(); ++i) {
        if (open[i] < 24) continue;
        const bool umbra = hard[i] < 0.35 * open[i];
        shaded += umbra;
        leaked += umbra && soft[i] > 0.75 * open[i];
    }
    // A lit pixel whose eight neighbours are all dark: the tie's dots, never a penumbra's edge.
    const auto isolated = [&](const std::vector<double>& image) {
        int count = 0;
        for (int y = 1; y < kHeight - 1; ++y)
            for (int x = 1; x < kWidth - 1; ++x) {
                const size_t i = size_t(y) * kWidth + x;
                if (open[i] < 24 || image[i] <= 0.5 * open[i]) continue;
                bool alone = true;
                for (int dy = -1; dy <= 1 && alone; ++dy)
                    for (int dx = -1; dx <= 1; ++dx) {
                        const size_t j = i + size_t(dy * kWidth + dx);
                        if ((dx != 0 || dy != 0) && image[j] >= 0.25 * std::max(open[i], open[j])) { alone = false; break; }
                    }
                count += alone;
            }
        return count;
    };
    const int hardDots = isolated(hard), softDots = isolated(soft);
    std::printf("lamp source radius crate: %d umbra pixels, %d lit by the soft filter; isolated lit pixels: hard %d, soft %d\n",
                shaded, leaked, hardDots, softDots);
    CHECK(shaded > 5000);  // the room's shadows are there
    CHECK(leaked <= 40);   // a penumbra's edge may differ by a pixel; a stripe is hundreds
    CHECK(hardDots == 0);  // 8 before the lamp stored its back faces a hair nearer
    CHECK(softDots == 0);  // 3 before
}

// A box standing on a floor slab under a point lamp shades the floor right behind its far foot. three's
// shadowSide draws a front-sided caster's back faces, so there the stored depth is the box's back face
// at the floor and the strip leaks light (cornell's tall box, 0.859 of the open floor); a lamp stores its
// back faces a few depth steps nearer, which closes the strip without acne on the lit floor. The strip's
// darkest-to-brightest shadowed-to-open ratio. material.shadowSide = FrontSide closes it as well.
// PRD-650: a still lamp keeps its map. Over 300 still frames neither lamp draws a caster; a caster
// moving inside a lamp's range redraws it, one moving outside its range does not, and the kept map
// still shadows the floor as a fresh one does.
void lampCache() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    PointLight lamp{Color(1, 1, 1), 40, 6};  // range 6 m: the shadow camera's far
    lamp.position.set(-1.5, 2, 0);
    lamp.setCastShadow(true);
    scene.add(lamp);
    SpotLight spot{Color(1, 1, 1), 40, 6, 0.9};
    spot.position.set(1.5, 3, 0);
    spot.target->position.set(1.5, 0, 0);
    spot.setCastShadow(true);
    scene.add(spot);
    scene.add(*spot.target);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
    floor.position.y = -0.1;
    floor.setReceiveShadow(true);
    scene.add(floor);
    Mesh near{makeBoxGeometry(0.6, 0.6, 0.6), white};
    near.position.set(-1.5, 1, 0);
    near.setCastShadow(true);
    scene.add(near);
    Mesh far{makeBoxGeometry(0.6, 0.6, 0.6), white};
    far.position.set(30, 1, 0);  // 31 m from the lamp, 28.5 m from the spot: beyond both ranges
    far.setCastShadow(true);
    scene.add(far);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        return renderer.lastFrame().shadowDraws;
    };
    const auto pixels = [&] {
        std::vector<uint8_t> out;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) out = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(out.size() == size_t{96} * 96 * 4);
        return out;
    };
    const uint64_t first = frame();
    CHECK(first > 0);
    // Both lamps redraw on the first frame, a cube's six faces as one, and every shadow draw is theirs.
    CHECK(renderer.lastFrame().lampRedraws == 2);
    CHECK(renderer.lastFrame().lampShadowDraws == first);
    const std::vector<uint8_t> fresh = pixels();
    uint64_t still = 0;
    for (int i = 0; i < 300; ++i) still += frame();
    std::printf("lamp cache: first %llu, 300 still frames %llu\n", (unsigned long long)first, (unsigned long long)still);
    CHECK(still == 0);
    const std::vector<uint8_t> kept = pixels();
    int differ = 0;
    for (size_t k = 0; k < kept.size(); ++k) differ += std::abs(int(kept[k]) - int(fresh[k])) > 2;
    std::printf("lamp cache: kept map differs on %d channels\n", differ);
    CHECK(differ == 0);
    far.position.x = 31;
    const uint64_t outside = frame();
    std::printf("lamp cache: caster moved outside range %llu\n", (unsigned long long)outside);
    CHECK(outside == 0);
    near.position.x = -1.2;
    const uint64_t inside = frame();
    std::printf("lamp cache: caster moved inside range %llu\n", (unsigned long long)inside);
    CHECK(inside > 0);
    CHECK(renderer.lastFrame().lampRedraws >= 1);  // the box moved inside the point light's range
    CHECK(frame() == 0);
    // A mixed-light frame: the sun's map redraws, the lamps' stay cached, and the two parts add up.
    DirectionalLight sun{Color(1, 1, 1), 2};
    sun.position.set(2, 8, 1);
    sun.setCastShadow(true);
    scene.add(sun);
    const uint64_t mixed = frame();
    std::printf("lamp cache: mixed frame %llu shadow draws, %u lamp\n", (unsigned long long)mixed, renderer.lastFrame().lampShadowDraws);
    CHECK(mixed > 0);
    CHECK(renderer.lastFrame().lampRedraws == 0 && renderer.lastFrame().lampShadowDraws == 0);
    near.position.x = -1.5;
    const uint64_t both = frame();
    std::printf("lamp cache: mixed frame with a moved caster %llu shadow draws, %u lamp, %u lamp maps\n", (unsigned long long)both,
                renderer.lastFrame().lampShadowDraws, renderer.lastFrame().lampRedraws);
    CHECK(renderer.lastFrame().lampRedraws >= 1);
    CHECK(renderer.lastFrame().lampShadowDraws > 0 && renderer.lastFrame().lampShadowDraws < both);
}

// PRD-650: a lamp whose map is cached must not pack or upload its casters' uniform slices. One
// shadow-only caster under a still spot light is compared with an empty control renderer of the
// same output state: the cached frame uploads the control's bytes and draws no shadow.
void cachedLampHasNoUniformUpload() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    Renderer control(context.getInstance(), context.getDevice(), context.getQueue(), events);
    const auto configure = [](Renderer& r) {
        r.setSize(96, 96);
        r.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    };
    configure(renderer);
    configure(control);
    CameraState camera;
    const double near = 0.1, far = 10, cz = -far / (far - near), d = -far * near / (far - near);
    camera.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -6, 1};
    camera.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 6, 1};
    camera.projectionMatrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, cz, -1, 0, 0, d, 0};
    shader::StandardMaterial material;
    BufferStore positions(Scalar::F32, 9);
    const float triangle[] = {-1, -1, 0.5f, 1, -1, 0.5f, 0, 1, 0.5f};
    positions.write(0, triangle, sizeof triangle);
    DrawItem caster;
    caster.key = caster.id = 1;
    caster.positions = &positions;
    caster.material = &material;
    caster.mainPass = false;
    caster.castShadow = true;
    caster.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const std::span<const DrawItem> items(&caster, 1);
    LightState lights;
    DirectLight spot;
    spot.id = 1;
    spot.kind = DirectLight::Kind::Spot;
    spot.position = {0, 3, 0};
    spot.direction = {0, 1, 0};
    spot.coneCos = 0.5;
    spot.penumbraCos = 0.4;
    DirectLight::Shadow shadow;
    shadow.width = shadow.height = 256;  // the game's fixed size, so the footprint rule leaves it alone
    shadow.view = camera.matrixWorldInverse;
    shadow.projection = camera.projectionMatrix;
    shadow.matrix = camera.matrixWorldInverse;
    shadow.near = near;
    shadow.far = far;
    shadow.layersMask = 1;
    spot.shadow = shadow;
    lights.direct.push_back(spot);
    const std::array<double, 4> clear{0.05, 0.06, 0.08, 1};
    const auto framePair = [&] {
        const auto upload = [&](Renderer& r, std::span<const DrawItem> draws) {
            const uint64_t before = r.gpu().queueWriteBytes();
            r.render(draws, camera, lights, clear);
            return r.gpu().queueWriteBytes() - before;
        };
        const uint64_t bytes = upload(renderer, items), baseline = upload(control, {});
        renderer.poll();
        control.poll();
        events.drain();
        return std::pair{bytes, baseline};
    };
    for (int warm = 0; warm < 4; ++warm) framePair();
    const auto [cached, baseline] = framePair();
    std::printf("cached lamp upload: caster %llu bytes, empty control %llu bytes, %u shadow draws\n",
                static_cast<unsigned long long>(cached), static_cast<unsigned long long>(baseline),
                renderer.lastFrame().shadowDraws);
    CHECK(renderer.lastFrame().shadowDraws == 0);
    CHECK(cached == baseline);
    // The signature still redraws on a changed material cut and on a resized map, and caches again.
    material.alphaTest = 0.5f;
    const auto cut = framePair().first;
    std::printf("cached lamp upload: changed cut %llu bytes, %u shadow draws\n",
                static_cast<unsigned long long>(cut), renderer.lastFrame().shadowDraws);
    CHECK(renderer.lastFrame().shadowDraws > 0);
    const auto [cutCached, cutBaseline] = framePair();
    CHECK(renderer.lastFrame().shadowDraws == 0);
    CHECK(cutCached == cutBaseline);
    lights.direct[0].shadow->width = lights.direct[0].shadow->height = 128;
    const auto resized = framePair().first;
    std::printf("cached lamp upload: resized map %llu bytes, %u shadow draws\n",
                static_cast<unsigned long long>(resized), renderer.lastFrame().shadowDraws);
    CHECK(renderer.lastFrame().shadowDraws > 0);
    const auto [resizedCached, resizedBaseline] = framePair();
    CHECK(renderer.lastFrame().shadowDraws == 0);
    CHECK(resizedCached == resizedBaseline);
}

void sunCache() {
    // An ordinary sun map is kept like a lamp's while nothing it draws changed: no shadow draw is encoded and
    // none of their uniforms is uploaded, and the kept map shades the frame the same. A caster or the light moving redraws it.
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 2};
    sun.position.set(2, 8, 1);
    sun.setCastShadow(true);
    scene.add(sun);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
    floor.position.y = -0.1;
    floor.setReceiveShadow(true);
    scene.add(floor);
    Mesh box{makeBoxGeometry(0.6, 0.6, 0.6), white};
    box.position.set(0, 1, 0);
    box.setCastShadow(true);
    scene.add(box);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        return renderer.lastFrame().shadowDraws;
    };
    const auto pixels = [&] {
        std::vector<uint8_t> out;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) out = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(out.size() == size_t{96} * 96 * 4);
        return out;
    };
    const uint64_t first = frame();
    const uint64_t drawnBytes = renderer.lastFrame().uniformBytes;
    CHECK(first > 0 && renderer.lastFrame().keptShadowMaps == 0);
    const std::vector<uint8_t> fresh = pixels();
    uint64_t still = 0;
    for (int i = 0; i < 60; ++i) still += frame();
    std::printf("sun cache: first %llu draws %llu uniform bytes, 60 still frames %llu draws %llu bytes, %u kept\n",
                (unsigned long long)first, (unsigned long long)drawnBytes, (unsigned long long)still,
                (unsigned long long)renderer.lastFrame().uniformBytes, renderer.lastFrame().keptShadowMaps);
    CHECK(still == 0);
    CHECK(renderer.lastFrame().keptShadowMaps == 1);
    CHECK(renderer.lastFrame().uniformBytes < drawnBytes);
    const std::vector<uint8_t> kept = pixels();
    int differ = 0;
    for (size_t k = 0; k < kept.size(); ++k) differ += std::abs(int(kept[k]) - int(fresh[k])) > 2;
    std::printf("sun cache: kept map differs on %d channels\n", differ);
    CHECK(differ == 0);
    box.position.x = 0.5;
    const uint64_t moved = frame();
    std::printf("sun cache: caster moved %llu\n", (unsigned long long)moved);
    CHECK(moved > 0 && renderer.lastFrame().keptShadowMaps == 0);
    const std::vector<uint8_t> shifted = pixels();
    differ = 0;
    for (size_t k = 0; k < shifted.size(); ++k) differ += std::abs(int(shifted[k]) - int(fresh[k])) > 2;
    CHECK(differ > 0);  // the shadow followed the box
    CHECK(frame() == 0);
    // The mirror position flips the signs of the view's x terms in pairs, which a word-wise FNV signature cancelled.
    sun.position.set(-2, 8, 1);
    const uint64_t lit = frame();
    std::printf("sun cache: light moved to its mirror image %llu\n", (unsigned long long)lit);
    CHECK(lit > 0);
    CHECK(frame() == 0);
}

void shadowManualUpdate() {
    // three's ShadowNode.updateBefore draws a map only for `autoUpdate` or `needsUpdate`, and clears the second. A game
    // that asks for its sun map at 30 Hz got it every frame, moving casters or not. The kept map is sampled through the
    // matrix it was drawn with, so a light that moves in between does not slide its shadow.
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 2};
    sun.position.set(2, 8, 1);
    sun.setCastShadow(true);
    sun.shadow.autoUpdate = false;
    scene.add(sun);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    Mesh box{makeBoxGeometry(0.6, 0.6, 0.6), white};
    box.position.set(0, 1, 0);
    box.setCastShadow(true);
    scene.add(box);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        return renderer.lastFrame().shadowDraws;
    };
    CHECK(frame() > 0);  // a map that was never drawn holds nothing to keep
    const auto matrix = [&] { return sun.shadow.camera->matrixWorldInverse.elements; };
    const auto drawnWith = matrix();
    box.position.x = 0.5;
    sun.position.set(-2, 8, 1);
    for (int i = 0; i < 5; ++i) CHECK(frame() == 0);
    CHECK(renderer.lastFrame().keptShadowMaps == 1);
    CHECK(matrix() == drawnWith);
    sun.shadow.needsUpdate = true;
    CHECK(frame() > 0);
    CHECK(!sun.shadow.needsUpdate);
    CHECK(matrix() != drawnWith);
    CHECK(frame() == 0);
    // A new map size makes a new, empty texture: it is drawn without being asked for.
    sun.shadow.mapSize.set(1024, 1024);
    CHECK(frame() > 0);
    CHECK(frame() == 0);
    sun.shadow.autoUpdate = true;
    box.position.x = -0.5;
    CHECK(frame() > 0);
    // A warm-up compiles against the scene's lights and draws no map, so it leaves the request for the frame. Hidden
    // objects compiled over many frames kept the sun's old map for all of them.
    sun.shadow.autoUpdate = false;
    frame();
    CHECK(frame() == 0);
    box.position.x = 0.25;
    sun.shadow.needsUpdate = true;
    RenderDatabase warmUp;
    warmUp.shadowMapEnabled = true;
    warmUp.compileAsync(renderer, box, camera, &scene);
    CHECK(sun.shadow.needsUpdate);
    CHECK(frame() > 0);
    CHECK(!sun.shadow.needsUpdate);
}

void lampAtlas() {
    // PRD-650 Phase 1: Unreal's local-light rule picks the map from the pixel footprint.
    using shadows::LampDemand;
    CHECK((shadows::lampMapSizes({LampDemand{17}, LampDemand{30}}) == std::vector<uint32_t>{1024, 1024}));
    CHECK((shadows::lampMapSizes({LampDemand{17, 1}}) == std::vector<uint32_t>{512}));  // moving: one mip coarser
    // Over the budget one global bias rises: the lamp nearest its next coarser mip (30 texels) steps first.
    CHECK((shadows::lampMapSizes({LampDemand{17}, LampDemand{30}}, 1024.0 * 1024 + 512 * 512) == std::vector<uint32_t>{1024, 512}));
    CHECK((shadows::lampMapSizes({LampDemand{17, 0, true}, LampDemand{30}}, 1) == std::vector<uint32_t>{128, 128}));

    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(256, 256);
    PerspectiveCamera camera(50, 1, 0.1, 100);
    Scene scene;
    SpotLight spot{Color(1, 1, 1), 40, 0, 0.6};
    spot.position.set(0, 3, 0);
    spot.target->position.set(0, 0, 0);
    spot.setCastShadow(true);
    scene.add(spot);
    scene.add(*spot.target);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makeBoxGeometry(60, 0.2, 60), white};
    floor.position.y = -0.1;
    floor.setReceiveShadow(true);
    scene.add(floor);
    Mesh box{makeBoxGeometry(0.4, 0.4, 0.4), white};
    box.position.set(0, 1, 0);
    box.setCastShadow(true);
    scene.add(box);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto sizeFrom = [&](double away) {
        camera.position.set(0, 1.2, away);
        camera.lookAt(0, 0, 0);
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        return renderer.lampShadowSize(0);
    };
    const uint32_t near = sizeFrom(2), far = sizeFrom(20);
    std::printf("lamp atlas: 2 m %u, 20 m %u\n", near, far);
    CHECK(near > far);
    CHECK(near > 128 && near < 16384);
    for (int i = 0; i < 12; ++i) sizeFrom(2);
    const uint32_t still = renderer.lampShadowSize(0);
    CHECK(still == near);
    for (int i = 0; i < 3; ++i) {
        spot.position.x += 0.001;
        sizeFrom(2);
    }
    const uint32_t moving = renderer.lampShadowSize(0);
    for (int i = 0; i < 12; ++i) sizeFrom(2);
    const uint32_t settled = renderer.lampShadowSize(0);
    std::printf("lamp atlas: still %u, moving %u, settled %u\n", still, moving, settled);
    CHECK(moving * 2 == still);
    CHECK(settled == still);
    spot.shadow->mapSize.set(300, 300);
    sizeFrom(2);
    CHECK(renderer.lampShadowSize(0) == 300);  // the game's mapSize overrides, and says so
    CHECK(std::any_of(renderer.diagnostics().begin(), renderer.diagnostics().end(),
                      [](const std::string& d) { return d.starts_with("TN_LAMP_SHADOW_MAPSIZE_OVERRIDE"); }));
}

// PRD-539: a still camera under TRAA keeps one lamp map size. The footprint is a pixel's size, so the subpixel
// jitter must not move it: a jittered frustum let a receiver on the view's edge enter and leave, flipped the map
// one mip every frame and reallocated it, out of device memory in 120 Wasm frames at a 50% screen percentage.
void lampSizeIgnoresTemporalJitter() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(256, 256);
    renderer.setTraa(TraaOptions{});
    renderer.setRenderScale(0.5f);
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.set(0, 1, 0);
    camera.lookAt(0, 1, -1);
    Scene scene;
    SpotLight spot{Color(1, 1, 1), 40, 0, 1.0};
    spot.position.set(0, 3, -1);
    spot.target->position.set(0, 0, -1);
    spot.setCastShadow(true);
    scene.add(spot);
    scene.add(*spot.target);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    // A 2 mm receiver centred on the right edge of the view, half a metre away: its finest footprint decides the
    // map while it is seen. The far receiver decides it otherwise, at least one mip coarser.
    Mesh edge{makeBoxGeometry(0.002, 0.002, 0.002), white};
    edge.position.set(0.5 * std::tan(25 * M_PI / 180), 1, -0.5);
    edge.setReceiveShadow(true);
    scene.add(edge);
    Mesh far{makeBoxGeometry(0.5, 0.5, 0.5), white};
    far.position.set(0, 1, -3);
    far.setReceiveShadow(true);
    far.setCastShadow(true);
    scene.add(far);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    std::set<uint32_t> sizes;
    for (int frame = 0; frame < 16; ++frame) {
        database.render(renderer, scene, camera);
        sizes.insert(renderer.lampShadowSize(0));
    }
    std::printf("lamp jitter: %zu sizes over 16 TRAA frames (first %u)\n", sizes.size(), *sizes.begin());
    CHECK(sizes.size() == 1);
}

void contactShadowFoot() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    // 0.4 m across the box's far foot at x = 2: about 2 mm per pixel.
    OrthographicCamera camera(-0.2, 0.2, 0.2, -0.2, 0.1, 20);
    camera.position.set(2, 10, 0.001);
    camera.lookAt(2, 0, 0);
    camera.updateProjectionMatrix();
    const auto strip = [&](std::optional<Side> side, double bias, double normalBias) -> std::array<double, 2> {
        Scene scene;
        PointLight lamp{Color(1, 1, 1), 60};
        lamp.position.set(0, 3, 0);
        lamp.setCastShadow(true);
        lamp.shadow.bias = bias;
        lamp.shadow.normalBias = normalBias;
        lamp.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        scene.add(lamp);
        auto white = std::make_shared<Material>(MaterialType::Standard);
        white->shadowSide = side;
        Mesh floor{makeBoxGeometry(6, 0.2, 6), white};
        floor.position.y = -0.1;
        floor.setCastShadow(true);
        floor.setReceiveShadow(true);
        scene.add(floor);
        // The box covers x 1..2 at z -0.5..0.5, 2 m tall, on layer 2: the camera sees the floor at x > 2.
        Mesh box{makeBoxGeometry(1, 2, 1), white};
        box.position.set(1.5, 1, 0);
        box.setCastShadow(true);
        box.setLayer(2);
        scene.add(box);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        const auto row = [&] {
            database.render(renderer, scene, camera);
            std::vector<uint8_t> pixels;
            bool read = false;
            renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
                if (status == GpuStatus::Ok) pixels = std::move(px);
                read = true;
            });
            for (int i = 0; i < 5000 && !read; ++i) {
                renderer.poll();
                events.drain();
                if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            CHECK(pixels.size() == size_t{192} * 192 * 4);
            std::vector<double> red(192);
            for (int x = 0; x < 192; ++x) red[x] = pixels[(size_t{96} * 192 + x) * 4];
            return red;
        };
        const std::vector<double> shadowed = row();
        box.setCastShadow(false);
        const std::vector<double> open = row();
        lamp.setCastShadow(false);
        const std::vector<double> free = row();
        // Acne: the lit floor with no box shadow, against the floor with no shadow pass at all.
        double acne = 1;
        for (int x = 0; x < 192; ++x) acne = std::min(acne, open[x] / std::max(free[x], 1.0));
        // Floor x 2.0 .. 2.2 m beyond the foot: pixels 97 .. 191 on one side of the centre, the side
        // that is darker on average (the camera's x order is not assumed).
        std::array<double, 2> brightest{}, mean{};
        for (int i = 1; i <= 95; ++i)
            for (int side = 0; side < 2; ++side) {
                const int x = side == 0 ? 96 + i : 96 - i;
                const double ratio = shadowed[x] / std::max(open[x], 1.0);
                brightest[side] = std::max(brightest[side], ratio);
                mean[side] += ratio / 95;
            }
        CHECK(*std::max_element(open.begin(), open.end()) > 32);
        return std::array<double, 2>{mean[0] < mean[1] ? brightest[0] : brightest[1], acne};
    };
    const auto [backLeak, backKept] = strip(std::nullopt, 0, 0);
    const auto [frontLeak, frontKept] = strip(Side::Front, 0, 0);
    std::printf("contact foot: back faces leak %.3f, lit floor kept %.3f; shadowSide front leak %.3f, kept %.3f\n",
                backLeak, backKept, frontLeak, frontKept);
    CHECK(backLeak < 0.05);   // three's derived shadowSide: the far foot stays dark (0.859 without the lamp's back-face bias)
    CHECK(backKept > 0.95);   // and the lit floor does not shadow itself
    CHECK(frontLeak < 0.05);  // shadowSide = FrontSide, the faces Unreal draws: the foot stays dark
    CHECK(frontKept > 0.95);  // and the lit floor does not shadow itself
}

// The same far foot under a sun with a virtual shadow map: a front-sided caster with a null shadowSide
// draws its front faces into a virtual page, as Unreal's sun does, so the strip the box shades beside
// its foot stays dark. Back faces store the depth on the box's own far face, at the floor, and leak
// the sun along every seam where a box meets a surface (the sunlit room's inner wall edges).
void virtualSunContactFoot() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    // 0.4 m across the box's far foot at x = 1: about 2 mm per pixel.
    OrthographicCamera camera(-0.2, 0.2, 0.2, -0.2, 0.1, 20);
    camera.position.set(1, 10, 0.001);
    camera.lookAt(1, 0, 0);
    camera.updateProjectionMatrix();
    const auto strip = [&](std::optional<Side> side) -> std::array<double, 2> {
        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(3, 3, 0);  // 45 degrees: the box shades the floor at x < 1
        sun.setCastShadow(true);
        sun.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {8}; atlas.mapSize = 512; atlas.pageTexels = 128;
        atlas.lightDistance = 20; atlas.depthRange = 40;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(sun);
        auto white = std::make_shared<Material>(MaterialType::Standard);
        white->shadowSide = side;
        Mesh floor{makeBoxGeometry(6, 0.2, 6), white};
        floor.position.y = -0.1;
        floor.setCastShadow(true);
        floor.setReceiveShadow(true);
        scene.add(floor);
        // The box covers x 1..2 at z -0.5..0.5, 2 m tall, on layer 2: the camera sees the floor at x < 1.
        Mesh box{makeBoxGeometry(1, 2, 1), white};
        box.position.set(1.5, 1, 0);
        box.setCastShadow(true);
        box.setLayer(2);
        scene.add(box);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        const auto row = [&] {
            for (int frame = 0; frame < 3; ++frame) database.render(renderer, scene, camera);
            std::vector<uint8_t> pixels;
            bool read = false;
            renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
                if (status == GpuStatus::Ok) pixels = std::move(px);
                read = true;
            });
            for (int i = 0; i < 5000 && !read; ++i) {
                renderer.poll();
                events.drain();
                if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            CHECK(pixels.size() == size_t{192} * 192 * 4);
            std::vector<double> red(192);
            for (int x = 0; x < 192; ++x) red[x] = pixels[(size_t{96} * 192 + x) * 4];
            return red;
        };
        const std::vector<double> shadowed = row();
        box.setCastShadow(false);
        const std::vector<double> open = row();
        sun.setCastShadow(false);
        const std::vector<double> free = row();
        double acne = 1;
        for (int x = 0; x < 192; ++x) acne = std::min(acne, open[x] / std::max(free[x], 1.0));
        // The strip beside the foot, floor x 0.8 .. 1.0 m, on whichever side of the centre is darker.
        std::array<double, 2> brightest{}, mean{};
        for (int i = 1; i <= 95; ++i)
            for (int s = 0; s < 2; ++s) {
                const int x = s == 0 ? 96 + i : 96 - i;
                const double ratio = shadowed[x] / std::max(open[x], 1.0);
                brightest[s] = std::max(brightest[s], ratio);
                mean[s] += ratio / 95;
            }
        CHECK(*std::max_element(open.begin(), open.end()) > 32);
        return std::array<double, 2>{mean[0] < mean[1] ? brightest[0] : brightest[1], acne};
    };
    const auto [derivedLeak, derivedKept] = strip(std::nullopt);
    const auto [frontLeak, frontKept] = strip(Side::Front);
    std::printf("virtual sun foot: derived leak %.3f, kept %.3f; shadowSide front leak %.3f, kept %.3f\n",
                derivedLeak, derivedKept, frontLeak, frontKept);
    CHECK(frontLeak < 0.05);    // the faces the sun sees store the depth, so the foot stays dark
    CHECK(derivedLeak < 0.05);  // and a null shadowSide on a virtual page draws them too
    CHECK(derivedKept > 0.95);  // without the lit floor shadowing itself
}

// The sunlit room's inner seams under a sun with a virtual shadow map and a source-angle filter. A roofed room
// (a wall, a floor slab and a roof slab 0.2 m thick, the sun on the open side) is dark wherever the sun cannot
// reach, so every lit pixel along a seam is a leak. The receivers sit far from the light's near plane (40 m), as
// under a tall caster, so the filter's blocker search is wide (0.26 m) and its taps compare with the receiver
// plane's depth at each tap. The roof's gap to the wall, 0.2 m / sin(sun), is far under that search: the sun
// must still stay out, and a lit surface must not shadow itself. Back faces store the depth on the receiving
// surface itself and let the sun in along the seam, which the last arm shows (the proof can fail).
void virtualSunRoomSeam() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    struct View { const char* name; double elevation; bool floorView; };
    const View views[] = {{"wall under the roof, sun 60", 60, false}, {"wall under the roof, sun 15", 15, false},
                          {"floor at the wall, sun 60", 60, true}, {"floor at the wall, sun 15", 15, true}};
    // The lit band of a roofed seam in metres, and the least share of an open surface that stays lit.
    const auto seam = [&](const View& view, std::optional<Side> side) -> std::array<double, 2> {
        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), 6};
        const double elevation = view.elevation * M_PI / 180, azimuth = 25 * M_PI / 180;
        sun.position.set(40 * std::sin(azimuth) * std::cos(elevation), 40 * std::sin(elevation), 40 * std::cos(azimuth) * std::cos(elevation));
        sun.setCastShadow(true);
        sun.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        shadows::AtlasOptions atlas;
        // The coarse level of the sunlit room: 22.4 m across 2048 texels, about 11 mm each.
        atlas.clipExtents = {11.2}; atlas.mapSize = 2048; atlas.pageTexels = 128;
        atlas.lightDistance = 40; atlas.depthRange = 40;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        sun.shadow.sourceAngleFilter = std::array<double, 6>{0.006421, 16, 16, 0};  // Unreal's sun, 0.7357 degrees across
        scene.add(sun);
        auto white = std::make_shared<Material>(MaterialType::Standard);
        white->shadowSide = side;
        // The back wall's inner face is the plane z = 0, from the floor top (y = 0) to the roof underside (y = 3).
        // The room's slabs reach the sun's side far enough that no ray to the room passes round them.
        Mesh wall{makeBoxGeometry(30, 3.2, 0.2), white};
        wall.position.set(0, 1.4, -0.1);
        wall.setCastShadow(true);
        wall.setReceiveShadow(true);
        scene.add(wall);
        Mesh floor{makeBoxGeometry(30, 0.2, 40), white};
        floor.position.set(0, -0.1, 19.8);
        floor.setCastShadow(true);
        floor.setReceiveShadow(true);
        scene.add(floor);
        // The roof slab covers the room. Layer 2: the camera sees the wall and floor, the shadow camera sees all.
        Mesh roof{makeBoxGeometry(30, 0.2, 40), white};
        roof.position.set(0, 3.1, 19.8);
        roof.setCastShadow(true);
        roof.setLayer(2);
        scene.add(roof);
        // A 0.4 m square of the wall just under the roof, or of the floor just in front of the wall.
        OrthographicCamera camera(-0.2, 0.2, 0.2, -0.2, 0.1, 20);
        if (view.floorView) { camera.up.set(0, 0, -1); camera.position.set(0, 6, 0.2); camera.lookAt(0, 0, 0.2); }
        else { camera.position.set(0, 2.8, 6); camera.lookAt(0, 2.8, 0); }
        camera.updateProjectionMatrix();
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        const auto frame = [&] {
            for (int i = 0; i < 3; ++i) database.render(renderer, scene, camera);
            std::vector<uint8_t> pixels;
            bool read = false;
            renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
                if (status == GpuStatus::Ok) pixels = std::move(px);
                read = true;
            });
            for (int i = 0; i < 5000 && !read; ++i) {
                renderer.poll();
                events.drain();
                if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            CHECK(pixels.size() == size_t{192} * 192 * 4);
            std::vector<double> red(size_t{192} * 192);
            for (size_t i = 0; i < red.size(); ++i) red[i] = pixels[i * 4];
            return red;
        };
        const std::vector<double> roofed = frame();
        roof.setCastShadow(false);
        const std::vector<double> open = frame();
        sun.setCastShadow(false);
        const std::vector<double> free = frame();
        CHECK(*std::max_element(free.begin(), free.end()) > 24);
        // Rows with a lit pixel under the roof, and the least lit share of the open surface without it.
        int leakRows = 0;
        double kept = 1;
        for (int y = 0; y < 192; ++y) {
            bool lit = false;
            for (int x = 0; x < 192; ++x) {
                const size_t i = size_t(y) * 192 + x;
                if (free[i] < 8) continue;
                lit = lit || roofed[i] > 0.25 * free[i];
                kept = std::min(kept, open[i] / free[i]);
            }
            leakRows += lit;
        }
        return {double(leakRows) * 0.4 / 192, kept};
    };
    for (const View& view : views) {
        const auto [leak, kept] = seam(view, std::nullopt);
        std::printf("virtual sun room seam, %s: lit band %.1f mm, open surface kept %.3f\n", view.name, leak * 1000, kept);
        CHECK(leak < 0.025);  // under 2 texels: the sun does not come in along the seam
        CHECK(kept > 0.95);   // and the open surface does not shadow itself
    }
    const auto [backLeak, backKept] = seam(views[0], Side::Back);
    std::printf("virtual sun room seam, back faces, %s: lit band %.1f mm, open surface kept %.3f\n", views[0].name, backLeak * 1000, backKept);
    CHECK(backLeak > 0.05);  // the proof can fail: back faces put the depth on the wall and the sun comes in
}

// A shadow edge is never narrower than `minPenumbraPixels` of the receiver's pixels: a tall caster's far edge
// on a floor has a penumbra of a few millimetres and a texel under a pixel, so it is one hard step that crawls
// as the camera moves. The floor widens the filter disc to the pixel, measured here as the 10 to 90 percent
// width of the edge in pixels, for a floor of 0, 1 and 2 pixels.
void virtualSunPixelFloor() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    // 3.2 m across 192 pixels: 17 mm each, over twice the 7.8 mm texel of the finest level.
    OrthographicCamera camera(-1.6, 1.6, 1.6, -1.6, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto edgeWidth = [&](double minPixels) {
        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(3, 3, 0);  // 45 degrees: a 0.3 m plate shades the floor 0.3 m before its edge
        sun.setCastShadow(true);
        sun.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {8}; atlas.mapSize = 2048; atlas.pageTexels = 128;
        atlas.lightDistance = 20; atlas.depthRange = 40;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        sun.shadow.sourceAngleFilter = std::array<double, 6>{0.006421, 16, 16, minPixels};
        scene.add(sun);
        auto white = std::make_shared<Material>(MaterialType::Standard);
        Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
        floor.position.y = -0.1;
        floor.setCastShadow(true);
        floor.setReceiveShadow(true);
        scene.add(floor);
        // The plate covers x 1..2, 0.3 m tall, on layer 2: the camera sees the floor and the shadow at x < 1.
        Mesh plate{makeBoxGeometry(1, 0.3, 1), white};
        plate.position.set(1.5, 0.15, 0);
        plate.setCastShadow(true);
        plate.setLayer(2);
        scene.add(plate);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        for (int frame = 0; frame < 3; ++frame) database.render(renderer, scene, camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{192} * 192 * 4);
        std::vector<double> red(192);
        for (int x = 0; x < 192; ++x) red[x] = pixels[(size_t{96} * 192 + x) * 4];
        // The floor is lit at x = -1.4 m (pixel 12) and dark inside the strip (pixel 150, x = 0.86 m).
        const double lit = red[12], dark = red[150];
        CHECK(lit > 32 && dark < 0.25 * lit);
        // The strip's lit-side edge sits at x = 0.7 m (pixel 138): find where it falls through 90 and 10 percent.
        double high = -1, low = -1;
        for (int x = 120; x < 150; ++x) {
            const double level = (red[x] - dark) / (lit - dark), next = (red[x + 1] - dark) / (lit - dark);
            if (level >= 0.9 && next < 0.9) high = x + (level - 0.9) / (level - next);
            if (level >= 0.1 && next < 0.1) low = x + (level - 0.1) / (level - next);
        }
        CHECK(high >= 0 && low >= high);
        return low - high;
    };
    const double none = edgeWidth(0), one = edgeWidth(1), two = edgeWidth(2);
    std::printf("virtual sun pixel floor: edge width %.2f px at 0, %.2f px at 1, %.2f px at 2\n", none, one, two);
    CHECK(none < 1.0);            // a hard edge without the floor
    CHECK(one > none + 0.5);      // each pixel of floor widens the edge, in quadrature with the texel
    CHECK(two > one + 0.5);
    CHECK(two < 4.5);             // and never the smear of a wide penumbra
}

// A clip level past the finest draws a caster's coarse AutoLOD rung only where one texel of the level hides
// the rung's error. The plate's only rung draws nothing, so the floor behind it is lit when the rung is used
// and dark when the plate keeps its own geometry. The strip is outside the 0.2 m finest window: level 1, 7.8 mm texels.
void virtualSunLodRung() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    OrthographicCamera camera(-1.6, 1.6, 1.6, -1.6, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto stripLight = [&](double rungError, double texels = 1) {
        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(3, 3, 0);
        sun.setCastShadow(true);
        sun.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
        auto white = std::make_shared<Material>(MaterialType::Standard);
        Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
        floor.position.y = -0.1;
        floor.setCastShadow(true);
        floor.setReceiveShadow(true);
        scene.add(floor);
        auto own = makeBoxGeometry(1, 0.3, 1);
        Mesh plate{own, white};
        plate.position.set(1.5, 0.15, 0);
        plate.setCastShadow(true);
        plate.setLayer(2);
        scene.add(plate);
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {0.2, 8}; atlas.mapSize = 2048; atlas.pageTexels = 128;
        atlas.lightDistance = 20; atlas.depthRange = 40;
        atlas.shadowLodBias = true;
        atlas.shadowLodTexels = texels;
        auto rung = own->clone();
        rung->setIndexFromArray({0, 0, 0});
        atlas.control->lods[plate.id()] = shadows::ShadowLodChain{{rung}, {rungError}};
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(sun);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        for (int frame = 0; frame < 3; ++frame) database.render(renderer, scene, camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{192} * 192 * 4);
        // Pixel 12 is lit floor at x = -1.4 m; pixel 150 is x = 0.86 m, inside the plate's shadow (x 0.7 to 2).
        const double lit = pixels[(size_t{96} * 192 + 12) * 4], strip = pixels[(size_t{96} * 192 + 150) * 4];
        CHECK(lit > 32);
        return strip / lit;
    };
    const double coarse = stripLight(0.5), fine = stripLight(0.001), unbounded = stripLight(0.5, std::numeric_limits<double>::infinity());
    std::printf("virtual sun lod rung: strip %.2f of lit with a 0.5 m rung, %.2f with a 1 mm rung, %.2f with a 0.5 m rung and an unbounded budget\n",
                coarse, fine, unbounded);
    CHECK(coarse < 0.25);     // 0.5 m of error is 64 texels: the plate keeps its own geometry and casts
    CHECK(fine > 0.9);        // 1 mm is under a texel: the rung is drawn, and it casts nothing
    CHECK(unbounded > 0.9);   // shadowLodTexels = infinity draws the coarsest rung on every level, as before
}

// Levels of different sizes: the shader finds level 1's pages after level 0's own table. The strip under
// the plate lies outside the 1 m finest window, so level 1 (2048 texels) shades it while level 0 holds 256.
void virtualSunLevelSizes() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    OrthographicCamera camera(-1.6, 1.6, 1.6, -1.6, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const auto stripLight = [&](std::vector<int> sizes) {
        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(3, 3, 0);
        sun.setCastShadow(true);
        auto white = std::make_shared<Material>(MaterialType::Standard);
        Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
        floor.position.y = -0.1;
        floor.setCastShadow(true);
        floor.setReceiveShadow(true);
        scene.add(floor);
        Mesh plate{makeBoxGeometry(1, 0.3, 1), white};
        plate.position.set(1.5, 0.15, 0);
        plate.setCastShadow(true);
        scene.add(plate);
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {1, 8}; atlas.mapSize = 2048; atlas.levelMapSizes = std::move(sizes); atlas.pageTexels = 128;
        atlas.lightDistance = 20; atlas.depthRange = 40;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(sun);
        scene.updateMatrixWorld(true);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        for (int frame = 0; frame < 3; ++frame) database.render(renderer, scene, camera);
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{192} * 192 * 4);
        if (pixels.size() != size_t{192} * 192 * 4) return 1.0;
        // Pixel 12 is lit floor at x = -1.4 m; pixel 150 is x = 0.86 m, inside the plate's shadow (x 0.7 to 1).
        const double lit = pixels[(size_t{96} * 192 + 12) * 4], strip = pixels[(size_t{96} * 192 + 150) * 4];
        CHECK(lit > 32);
        return strip / lit;
    };
    const double same = stripLight({}), mixed = stripLight({256, 2048});
    std::printf("virtual sun level sizes: strip %.2f of lit with one size, %.2f with 256 and 2048\n", same, mixed);
    CHECK(same < 0.25);
    CHECK(mixed < 0.25);
}

// An auto-sized sun measures Unreal's texel rule on the view that renders it: 2944 texels per level at
// hfov 60 and 1280 px (core's clipmapMapSizes numbers), and the atlas is rebuilt when the fov widens.
void virtualSunAutoMapSize() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(1280, 720);
    const auto verticalFov = [](double hfov) { return 2 * std::atan(std::tan(hfov * M_PI / 360) * 720 / 1280) * 180 / M_PI; };
    PerspectiveCamera camera(verticalFov(60), 1280.0 / 720, 0.1, 200);
    camera.position.set(0, 1.7, 5);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 3};
    sun.position.set(3, 3, 0);
    sun.setCastShadow(true);
    Mesh floor{makeBoxGeometry(8, 0.2, 8), std::make_shared<Material>(MaterialType::Standard)};
    floor.position.y = -0.1;
    floor.setCastShadow(true);
    floor.setReceiveShadow(true);
    scene.add(floor);
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {7, 14, 28, 56}; atlas.mapSize = 512; atlas.moverMapSize = 512;
    atlas.lightDistance = 20; atlas.depthRange = 40; atlas.autoMapSize = true;
    sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    scene.add(sun);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    database.render(renderer, scene, camera);
    const auto* plan = renderer.virtualShadowAtlas(0);
    CHECK(plan != nullptr);
    if (!plan) return;
    const int at60 = plan->mapSize(0), coarse60 = plan->mapSize(3);
    camera.fov = verticalFov(75);
    camera.updateProjectionMatrix();
    database.render(renderer, scene, camera);
    plan = renderer.virtualShadowAtlas(0);
    CHECK(plan != nullptr);
    if (!plan) return;
    std::printf("virtual sun auto map size: %d (coarsest %d) at hfov 60, %d at hfov 75, atlas %d\n", at60, coarse60, plan->mapSize(0), plan->edge());
    CHECK(at60 == 2944 && coarse60 == 2944);
    CHECK(plan->mapSize(0) == 2176);  // ceil(1280 / (0.775 tan 37.5) / 128) pages
}

// A point light's cube shadow: five casters around and below the lamp each shade the floor where its
// shadow lands, through four side faces and the bottom one, and the floor between them stays lit.
void pointShadowCubeFaces() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    Scene scene;
    OrthographicCamera camera(-3, 3, 3, -3, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    PointLight lamp{Color(1, 1, 1), 40};
    lamp.position.set(0, 2, 0);
    lamp.setCastShadow(true);
    lamp.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    scene.add(lamp);
    Mesh floor{makePlaneGeometry(6, 6), std::make_shared<Material>(MaterialType::Standard)};
    floor.rotation.set(-M_PI / 2, 0, 0);
    floor.setReceiveShadow(true);
    scene.add(floor);
    // Casters on layer 2 only: the camera sees the floor under them. A box at (x, 0.5, z) throws its
    // shadow centre to (x, z) x 2 / 1.5 on the floor.
    const auto box = makeBoxGeometry(0.4, 0.4, 0.4);
    std::vector<std::unique_ptr<Mesh>> casters;
    const double sites[5][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}, {0, 0}};
    for (const auto& site : sites) {
        auto& caster = casters.emplace_back(std::make_unique<Mesh>(box, std::make_shared<Material>(MaterialType::Standard)));
        caster->position.set(site[0], site[0] == 0 && site[1] == 0 ? 1.0 : 0.5, site[1]);
        caster->setCastShadow(true);
        caster->setLayer(2);
        scene.add(*caster);
    }
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    database.render(renderer, scene, camera);
    std::vector<uint8_t> pixels;
    bool read = false;
    renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
        if (status == GpuStatus::Ok) pixels = std::move(px);
        read = true;
    });
    for (int i = 0; i < 5000 && !read; ++i) {
        renderer.poll();
        events.drain();
        if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(pixels.size() == size_t{96} * 96 * 4);
    // 16 pixels per metre; the floor point (x, z) is the pixel 48 + 16 x, 48 + 16 z up to the camera's
    // axis order, and the five sites are symmetric under it.
    const auto red = [&](double x, double z) { return pixels[(size_t(48 + 16 * z) * 96 + size_t(48 + 16 * x)) * 4]; };
    const double reach = 2.0 / 1.5;
    const unsigned lit = std::min({red(reach, reach), red(-reach, reach), red(reach, -reach), red(-reach, -reach)});
    std::printf("point shadow: lit %u, +x %u, -x %u, +z %u, -z %u, below %u\n", lit, red(reach, 0), red(-reach, 0),
                red(0, reach), red(0, -reach), red(0, 0));
    CHECK(lit > 64);
    for (const auto& site : sites) CHECK(red(site[0] * reach, site[1] * reach) < lit / 2);
}

// A copied SpotLight gets a fresh shadow and camera, even if both lights freeze their maps.
void copiedManualShadow() {
    Scene scene;
    PerspectiveCamera camera;
    RenderDatabase database;
    database.shadowMapEnabled = true;
    SpotLight spot, source;
    spot.setCastShadow(true);
    source.setCastShadow(true);
    spot.position.set(2, 6, 1);
    source.position.set(-3, 7, 2);
    spot.shadow->autoUpdate = source.shadow->autoUpdate = false;
    scene.add(spot);
    const auto prepare = [&] {
        LightState lights;
        database.prepare(scene, camera, lights);
        CHECK(lights.direct.size() == 1 && lights.direct[0].shadow.has_value());
        if (lights.direct.empty() || !lights.direct[0].shadow) return DirectLight::Shadow{};
        return *lights.direct[0].shadow;
    };
    const auto first = prepare();
    CHECK(first.request != 0 && prepare().request == first.request);
    const auto previous = spot.shadow;
    std::string error;
    CHECK(copyObject(spot, source, false, error));
    CHECK(spot.shadow != previous && spot.shadow != source.shadow);
    CHECK(!spot.shadow->autoUpdate && !spot.shadow->needsUpdate);
    const auto copied = prepare();
    CHECK(copied.request != 0 && copied.request != first.request && copied.view != first.view);
    CHECK(spot.shadow->camera->position.x == -3 && previous->camera->position.x == 2);
    spot.position.x = 5;
    const auto frozen = prepare();
    CHECK(frozen.request == copied.request && frozen.view == copied.view);
    source.shadow->needsUpdate = true;
    CHECK(copyObject(spot, source, false, error));
    CHECK(spot.shadow->needsUpdate && !spot.shadow->autoUpdate);
    CHECK(prepare().request != frozen.request);
    CHECK(!spot.shadow->needsUpdate && source.shadow->needsUpdate);
}

// three.js projectObject frustum-culls shadow casters against each shadow camera frustum.
// The walk that collects the lights looks at the end of a type name first. A light below objects that are no
// lights must still be found: its shadow camera is what keeps the near caster and drops the far one.
void nestedLightsKeepTheirShadowCasters() {
    const auto shadowOnly = [](const std::shared_ptr<Object3D>& light) {
        Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
        database.shadowMapEnabled = true;
        database.batching = false;
        camera.position.set(0, 0, 100);
        camera.lookAt(0, 0, 200);
        const auto geometry = makeBoxGeometry();
        const auto material = std::make_shared<Material>(MaterialType::Standard);
        auto group = std::make_shared<Object3D>();
        auto lamp = std::make_shared<Mesh>(geometry, material);
        light->position.set(0, 10, 0);
        lamp->add(*light);
        group->add(*lamp);
        scene.add(*group);
        for (const double x : {0.0, 2000.0}) {
            auto caster = std::make_shared<Mesh>(geometry, material);
            caster->position.set(x, 0, 0);
            caster->setCastShadow(true);
            scene.add(*caster);
        }
        std::size_t count = 0;
        for (const auto& item : database.prepare(scene, camera, lights)) count += item.mainPass ? 0 : 1;
        return count;
    };
    auto sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    auto spot = std::make_shared<SpotLight>();
    CHECK(shadowOnly(sun) == 0);  // no light casts: nothing is drawn for a shadow
    sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    sun->setCastShadow(true);
    spot->setCastShadow(true);
    CHECK(shadowOnly(sun) == 1);
    CHECK(shadowOnly(spot) == 1);
}

void shadowCasterFrustumCulling() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    database.batching = false;
    camera.position.set(0, 0, 100);
    camera.lookAt(0, 0, 200);
    camera.near = 1; camera.far = 50;
    camera.updateProjectionMatrix();

    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    light->setCastShadow(true);
    light->position.set(0, 10, 0);
    light->target->position.set(0, 0, 0);
    light->shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    auto& shadowCam = static_cast<OrthographicCamera&>(*light->shadow.camera);
    shadowCam.left = -2; shadowCam.right = 2;
    shadowCam.top = 2; shadowCam.bottom = -2;
    shadowCam.near = 1; shadowCam.far = 20;
    shadowCam.updateProjectionMatrix();
    scene.add(*light);

    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    const auto addCaster = [&](double x, double y, double z) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(x, y, z);
        mesh->setCastShadow(true);
        mesh->setLayer(2);
        scene.add(*mesh);
        return mesh;
    };

    const auto inside = addCaster(0, 0, 0);
    const auto farOutside = addCaster(200, 0, 0);
    const auto unculledOutside = addCaster(-200, 0, 0);
    unculledOutside->frustumCulled = false;

    const auto& items = database.prepare(scene, camera, lights);
    std::size_t main = 0, shadowOnly = 0;
    for (const auto& item : items) (item.mainPass ? main : shadowOnly) += 1;
    std::printf("shadow caster frustum culling: %zu main, %zu shadow-only of %zu items\n", main, shadowOnly, items.size());
    CHECK(main == 0);
    CHECK(shadowOnly == 2);
    // VSM owns wider camera-centred windows; the source light's narrow camera cannot reject casters.
    const auto& virtualItems = database.prepare(scene, camera, lights, nullptr, true);
    CHECK(virtualItems.size() == 3);
    for (const auto& item : virtualItems) CHECK(item.castShadow && !item.mainPass);
    CHECK(database.prepare(scene, camera, lights).size() == 2);
    (void)inside; (void)farOutside; (void)unculledOutside;
}

// three's Frustum.intersectsObject reads `SkinnedMesh.boundingSphere`, computed from the posed
// vertices, so a rig the shadow camera's box misses is not drawn into that map. Native answered "no
// bounds" for a rig (`boundingSphereOf` refused one) and kept it a caster for every light: the runner
// drew its mannequin into the sun's map 68 m from a 56 m box, 13,744 of a 47,924-triangle frame.
void skinnedShadowCasterFrustumCulling() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    database.batching = false;
    camera.position.set(0, 0, 100);
    camera.lookAt(0, 0, 200);
    camera.near = 1; camera.far = 50;
    camera.updateProjectionMatrix();

    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    light->setCastShadow(true);
    light->position.set(0, 10, 0);
    light->target->position.set(0, 0, 0);
    auto& shadowCam = static_cast<OrthographicCamera&>(*light->shadow.camera);
    shadowCam.left = -2; shadowCam.right = 2;
    shadowCam.top = 2; shadowCam.bottom = -2;
    shadowCam.near = 1; shadowCam.far = 20;
    shadowCam.updateProjectionMatrix();
    scene.add(*light);

    const auto material = std::make_shared<Material>(MaterialType::Standard);
    // One bone per rig, skinned to it at unit weight: the reach each vertex is measured over is the
    // bind-pose distance from the bone, so the rig's own bounds are its own size.
    const auto addRig = [&](const char* name, double x) {
        auto geometry = makeBoxGeometry();
        const uint64_t vertices = geometry->attributes.at("position")->count();
        geometry->setAttribute("skinIndex",
            BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
        std::vector<double> weights(vertices * 4, 0);
        for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
        geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
        auto rig = std::make_shared<SkinnedMesh>(geometry, material);
        rig->name = name;
        rig->position.set(x, 0, 0);
        rig->setCastShadow(true);
        auto bone = std::make_shared<Bone>();
        bone->position.set(x, 0, 0);
        scene.add(*rig);
        scene.add(*bone);
        scene.updateMatrixWorld(true);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
        return rig;
    };

    const auto inside = addRig("inside", 0);
    const auto outside = addRig("outside", 60);
    const auto& items = database.prepare(scene, camera, lights);
    std::size_t casters = 0;
    for (const auto& item : items) casters += item.castShadow ? 1 : 0;
    std::printf("skinned shadow caster culling: %zu casters of %zu items\n", casters, items.size());
    // The rig inside the box still casts; the one 60 m out of a +/-2 m box does not.
    CHECK(casters == 1);
    (void)inside; (void)outside;
}

// The shadow-light list is cached across frames; it must still follow the hierarchy and visibility
// the per-frame walk read: a hidden ancestor, a removed light and a re-added one.
void shadowLightsFollowHierarchy() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    database.batching = false;
    camera.position.set(0, 0, 100);
    camera.lookAt(0, 0, 200);
    camera.near = 1; camera.far = 50;
    camera.updateProjectionMatrix();
    Group rig;
    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    light->setCastShadow(true);
    light->position.set(0, 10, 0);
    auto& shadowCam = static_cast<OrthographicCamera&>(*light->shadow.camera);
    shadowCam.left = -2; shadowCam.right = 2;
    shadowCam.top = 2; shadowCam.bottom = -2;
    shadowCam.near = 1; shadowCam.far = 20;
    shadowCam.updateProjectionMatrix();
    rig.add(*light);
    scene.add(rig);
    const auto geometry = makeBoxGeometry();
    Mesh caster(geometry, std::make_shared<Material>(MaterialType::Standard));
    caster.setCastShadow(true);
    scene.add(caster);
    const auto shadowOnly = [&] {
        std::size_t count = 0;
        for (const auto& item : database.prepare(scene, camera, lights)) count += !item.mainPass;
        return count;
    };
    std::vector<std::size_t> seen;
    seen.push_back(shadowOnly());
    rig.setVisible(false);
    seen.push_back(shadowOnly());
    rig.setVisible(true);
    seen.push_back(shadowOnly());
    rig.remove(*light);
    seen.push_back(shadowOnly());
    rig.add(*light);
    seen.push_back(shadowOnly());
    light->setCastShadow(false);
    seen.push_back(shadowOnly());
    std::printf("shadow lights follow hierarchy: %zu %zu %zu %zu %zu %zu\n", seen[0], seen[1], seen[2], seen[3], seen[4],
                seen[5]);
    CHECK((seen == std::vector<std::size_t>{1, 0, 1, 0, 1, 0}));
}

// A scene's plain meshes find their records by scene order, so a sibling that leaves, joins or moves
// must not make the others rebuild theirs: a spawn or a despawn in a 4,096 mesh scene is not a hitch.
void recordsSurviveSiblings() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.batching = false;  // one record and one item per mesh
    camera.position.set(0, 0, 30);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Group group;  // a child with children keeps the scene off the flat lane
    Object3D leaf;
    group.add(leaf);
    scene.add(group);
    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 12; ++i) {
        meshes.push_back(std::make_shared<Mesh>(geometry, material));
        meshes.back()->position.set(i - 6.0, 0, 0);
        scene.add(*meshes.back());
    }
    const auto drawn = [&] { return database.prepare(scene, camera, lights).size(); };
    CHECK(drawn() == 12);
    const uint64_t built = database.rebuilds();
    CHECK(built == 12);
    CHECK(drawn() == 12 && database.rebuilds() == built);
    scene.remove(*meshes[3]);  // every later mesh moves up one place in scene order
    CHECK(drawn() == 11 && database.rebuilds() == built);
    scene.add(*meshes[3]);  // it left the database, so it is built again, and only it
    CHECK(drawn() == 12 && database.rebuilds() == built + 1);
    scene.remove(*meshes[0]);
    group.add(*meshes[0]);  // deeper in the graph: the same record, found by the mesh
    CHECK(drawn() == 12 && database.rebuilds() == built + 1);
    group.remove(*meshes[0]);
    scene.add(*meshes[0]);
    for (int frame = 0; frame < 3; ++frame) CHECK(drawn() == 12 && database.rebuilds() == built + 1);
    meshes[5]->setVisible(false);  // hidden meshes keep their records and draw nothing
    CHECK(drawn() == 11 && database.rebuilds() == built + 1);
}

// PRD-610: a mesh under a group finds its record by object id, so a steady frame hashes it no more than a scene
// child; a mesh that leaves is swept and found again when it returns.
void nestedRecordCache() {
    for (const bool batching : {false, true}) {
        Scene scene; Group group; PerspectiveCamera camera; LightState lights; RenderDatabase database;
        database.batching = batching;
        camera.position.set(0, 0, 10);
        camera.lookAt(0, 0, 0);
        auto mesh = std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
        scene.add(group); group.add(*mesh);
        const auto drawn = [&] { return database.prepare(scene, camera, lights).size(); };
        CHECK(drawn() == 1); CHECK(drawn() == 1);
        const uint64_t lookups = database.recordLookups(), sweeps = database.recordSweeps();
        for (int frame = 0; frame < 3; ++frame) CHECK(drawn() == 1);
        CHECK(database.recordLookups() == lookups);
        CHECK(database.recordSweeps() == sweeps);
        group.remove(*mesh);
        CHECK(drawn() == 0 && database.recordSweeps() == sweeps + 1);
        group.add(*mesh);
        CHECK(drawn() == 1);
        CHECK(drawn() == 1);
        const uint64_t settled = database.recordLookups();
        CHECK(drawn() == 1 && database.recordLookups() == settled);
    }
}

// PRD-610: a mesh outside every frustum keeps its record and builds nothing until it is back in view.
void frustumRecordRetention() {
    Scene scene; Group group; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.batching = false;
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    Mesh mesh(makeBoxGeometry(), material);
    scene.add(group); group.add(mesh);
    const auto drawn = [&] { return database.prepare(scene, camera, lights).size(); };
    CHECK(drawn() == 1);
    const uint64_t sweeps = database.recordSweeps(), rebuilt = database.rebuilds();
    mesh.position.z = 20;
    // The early-out postpones changed material work until the mesh is in view again.
    material->needsUpdate();
    for (int frame = 0; frame < 3; ++frame) CHECK(drawn() == 0);
    CHECK(database.recordSweeps() == sweeps);
    CHECK(database.rebuilds() == rebuilt);
    mesh.position.z = 0;
    CHECK(drawn() == 1 && database.rebuilds() == rebuilt + 1);
    CHECK(database.recordSweeps() == sweeps);
}

// The R5 render cut (PRD-573 v1.11): off the flat lane a steady frame finds every record by its scene slot and
// sweeps nothing, so a frame of 4,096 cubes hashes no object. A mesh that leaves costs one sweep.
void steadyFrameHashesNoRecord() {
    for (const bool batching : {false, true}) {
        Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
        database.batching = batching;
        camera.position.set(0, 0, 30);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        Group group;  // a child with children keeps the scene off the flat lane
        Object3D leaf;
        group.add(leaf);
        scene.add(group);
        const auto geometry = makeBoxGeometry();
        const auto material = std::make_shared<Material>(MaterialType::Standard);
        std::vector<std::shared_ptr<Mesh>> meshes;
        for (int i = 0; i < 64; ++i) {
            meshes.push_back(std::make_shared<Mesh>(geometry, material));
            meshes.back()->position.set((i % 8) - 4.0, (i / 8) - 4.0, 0);
            scene.add(*meshes.back());
        }
        const auto frame = [&] { database.prepare(scene, camera, lights); };
        frame();
        frame();
        const uint64_t lookups = database.recordLookups(), sweeps = database.recordSweeps();
        for (int i = 0; i < 3; ++i) frame();
        CHECK(database.recordLookups() == lookups);
        CHECK(database.recordSweeps() == sweeps);
        scene.remove(*meshes[3]);
        frame();
        CHECK(database.recordSweeps() == sweeps + 1);
        frame();  // the slots refill once after the sweep
        const uint64_t settled = database.recordLookups();
        frame();
        CHECK(database.recordLookups() == settled && database.recordSweeps() == sweeps + 1);
    }
}

// The R5 render cut (PRD-573 v1.11): a frustum-culled mesh's world sphere is measured once per frame and serves
// both the camera and the shadow frustums.
void worldSphereMeasuredOnce() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    database.batching = false;
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.near = 1; camera.far = 50;
    camera.updateProjectionMatrix();
    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    light->setCastShadow(true);
    light->position.set(0, 10, 0);
    light->target->position.set(0, 0, 0);
    auto& shadowCam = static_cast<OrthographicCamera&>(*light->shadow.camera);
    shadowCam.left = -8; shadowCam.right = 8;
    shadowCam.top = 8; shadowCam.bottom = -8;
    shadowCam.near = 1; shadowCam.far = 20;
    shadowCam.updateProjectionMatrix();
    scene.add(*light);
    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 4; ++i) {
        meshes.push_back(std::make_shared<Mesh>(geometry, material));
        meshes.back()->position.set(i - 1.5, 0, 0);
        meshes.back()->setCastShadow(true);
        scene.add(*meshes.back());
    }
    database.prepare(scene, camera, lights);  // warms the caches and the geometry bounds
    const uint64_t measured = database.sphereMeasures();
    const auto& items = database.prepare(scene, camera, lights);
    std::size_t drawn = 0;
    for (const auto& item : items) drawn += item.mainPass ? 1 : 0;
    CHECK(drawn == meshes.size());  // each mesh reaches the camera test, then the shadow test
    CHECK(database.sphereMeasures() - measured == meshes.size());
}

// PRD-610 AC-10: a water-like mirror over a grouped scene. Most boxes sit in the main view, a tower
// stands above the main frustum that only the mirrored camera sees, and a sun casts shadows. The
// reflector and its virtual camera are made by hand, as the `reflector` TSL call makes them.
struct ReflectionScene {
    Scene scene;
    PerspectiveCamera camera;
    std::shared_ptr<BufferGeometry> box = makeBoxGeometry(), plane = makePlaneGeometry(400, 400);
    std::vector<std::shared_ptr<Material>> materials;
    std::vector<std::shared_ptr<Mesh>> meshes;
    std::shared_ptr<Material> water = std::make_shared<Material>(MaterialType::Standard);
    std::shared_ptr<Mesh> waterMesh, tower;
    std::shared_ptr<Reflector> reflector = std::make_shared<Reflector>();
    std::shared_ptr<DirectionalLight> sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 2.0);
    std::shared_ptr<Object3D> target = std::make_shared<Object3D>();
    explicit ReflectionScene(int groupCount = 12, int perGroup = 20, int uniqueDraws = 12) {
        camera.fov = 50;
        camera.aspect = 4.0 / 3;
        camera.near = 0.5;
        camera.far = 400;
        camera.position.set(0, 6, 14);
        camera.lookAt(0, 0, -10);
        camera.updateProjectionMatrix();
        for (int m = 0; m < 6; ++m) {
            materials.push_back(std::make_shared<Material>(MaterialType::Standard));
            materials.back()->color.setRGB(0.2 + 0.12 * m, 0.5, 0.9 - 0.12 * m);
        }
        for (int g = 0; g < groupCount; ++g) {
            auto group = std::make_shared<Group>();
            group->position.set((g % 12 - 6) * 12.0, 0, -(g / 12) * 14.0 + 4);
            scene.add(*group);
            for (int i = 0; i < perGroup; ++i) {
                auto mesh = std::make_shared<Mesh>(box, materials[(g + i) % materials.size()]);
                mesh->position.set((i % 8) * 1.4 - 5, 0.6 + 0.2 * (i / 8), (i / 8) * 1.4 - 3);
                mesh->setCastShadow(true);
                mesh->setReceiveShadow(true);
                group->add(*mesh);
                meshes.push_back(mesh);
            }
        }
        // Single-member draws: each has its own geometry, so nothing batches (a game's props and hulls).
        for (int i = 0; i < uniqueDraws; ++i) {
            auto mesh = std::make_shared<Mesh>(makeBoxGeometry(1 + 0.01 * i, 1, 1), materials[i % materials.size()]);
            mesh->position.set((i % 20) * 2.0 - 20, 1.5, -(i / 20) * 3.0 - 2);
            mesh->setCastShadow(true);
            mesh->setReceiveShadow(true);
            scene.add(*mesh);
            meshes.push_back(mesh);
        }
        tower = std::make_shared<Mesh>(makeBoxGeometry(1, 1, 1.5), materials[0]);  // its own draw, never batched
        tower->position.set(0, 30, -50);
        tower->scale.set(8, 8, 8);
        scene.add(*tower);
        water->color.setRGB(0.1, 0.3, 0.5);
        waterMesh = std::make_shared<Mesh>(plane, water);
        waterMesh->rotateX(-3.141592653589793 / 2);
        scene.add(*waterMesh);
        target->rotateX(-3.141592653589793 / 2);
        scene.add(*target);
        reflector->target = target;
        reflector->camera = std::make_shared<PerspectiveCamera>();
        namespace g = shader::graph;
        const auto mirror = g::reflectorTexture(reflector, g::vec2({g::sub(g::float_(1), g::swizzle(g::screenUV(), "x")),
                                                                    g::swizzle(g::screenUV(), "y")}));
        water->nodes.colorNode = g::vec4({g::mul(g::swizzle(mirror, "xyz"), g::vec3({g::float_(0.75), g::float_(0.85), g::float_(1)})),
                                          g::float_(1)});
        water->needsUpdate();
        sun->setCastShadow(true);
        sun->position.set(30, 60, 20);
        auto& sc = static_cast<OrthographicCamera&>(*sun->shadow.camera);
        sc.left = -120; sc.right = 120; sc.top = 120; sc.bottom = -120; sc.near = 1; sc.far = 300;
        sc.updateProjectionMatrix();
        scene.add(*sun);
        scene.updateMatrixWorld(true);
    }
};

// What a pass drew, comparable across databases: one row per item, sorted.
std::vector<std::array<double, 8>> drawRows(const std::vector<DrawItem>& items) {
    std::vector<std::array<double, 8>> rows;
    for (const DrawItem& item : items) {
        const auto& at = item.sortOrigin ? *item.sortOrigin : std::array<double, 3>{item.matrixWorld[12], item.matrixWorld[13], item.matrixWorld[14]};
        rows.push_back({double(item.mainPass), double(item.castShadow), double(item.instanceCount), double(item.kind), at[0], at[1], at[2], double(item.layers)});
    }
    std::sort(rows.begin(), rows.end());
    return rows;
}

// PRD-610 AC-10: a reflection pass reuses the frame's work. It walks no matrices of its own (the
// frame's walk is current), keeps the draws it always had, including ones outside the main view
// that only the mirrored camera sees, and renders the same pixels.
void reflectionReuse() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    ReflectionScene s;
    auto& diagnostic = Material::diagnostics();
    const auto savedDiagnostic = diagnostic;
    diagnostic = {}; diagnostic.enabled = true;
    s.tower->setCastShadow(false);
    const auto tower = std::array<double, 3>{0, 30, -50};
    const auto drawsTower = [&](const RenderDatabase& database) {
        for (const DrawItem& item : database.drawn())
            if (item.mainPass && item.matrixWorld[12] == tower[0] && item.matrixWorld[13] == tower[1] && item.matrixWorld[14] == tower[2]) return true;
        return false;
    };
    constexpr int frames = 6;
    for (const bool reuse : {false, true}) {
        diagnostic = {}; diagnostic.enabled = true;
        RenderDatabase database;
        database.shadowMapEnabled = true;
        if (!reuse) database.reuseMainFrame = false;  // on is the default
        for (int i = 0; i < frames; ++i) database.render(renderer, s.scene, s.camera);
        const RenderDatabase* pass = database.reflectionDatabase(s.reflector.get());
        CHECK(pass != nullptr);
        if (!pass) continue;
        CHECK(diagnostic.recordRebuilds == database.rebuilds() + pass->rebuilds());
        CHECK(diagnostic.graphRebuilds > 0);
        CHECK(!diagnostic.threadCpuSupported || diagnostic.graphCpuNs > 0);
        std::printf("reuse=%d: matrix walks main %llu, reflection %llu over %d frames\n", reuse,
                    (unsigned long long)database.matrixWalks(), (unsigned long long)pass->matrixWalks(), frames);
        CHECK(database.matrixWalks() == frames);
        CHECK(pass->matrixWalks() == (reuse ? 0u : frames));
        CHECK(renderer.reflectionRenderer(s.reflector).lastFrame().shadowDraws == 0);
        CHECK(!drawsTower(database) && drawsTower(*pass));  // only the mirrored view sees the tower
        // The pass draws what an independent database prepares for the posed mirror camera.
        RenderDatabase alone;
        alone.shadowMapEnabled = true;
        s.water->visible = false;
        LightState lights;
        alone.prepare(s.scene, *s.reflector->camera, lights);
        s.water->visible = true;
        CHECK(drawRows(alone.drawn()) == drawRows(pass->drawn()));
        CHECK(!pass->drawn().empty());
    }
    // The same frame, pixel for pixel, with and without reuse.
    std::vector<uint8_t> frame[2];
    for (const bool reuse : {false, true}) {
        RenderDatabase database;
        database.shadowMapEnabled = true;
        if (!reuse) database.reuseMainFrame = false;  // on is the default
        for (int i = 0; i < 4; ++i) database.render(renderer, s.scene, s.camera, {0.1, 0.1, 0.15, 1});
        frame[reuse] = read(renderer, events);
    }
    CHECK(frame[0].size() == 160 * 120 * 4 && frame[0] == frame[1]);
    // A mirror on its own layer (WaterSurface3D's layered mirror) sees the hulls and not the sun, so no
    // shadow it could draw has a caster; without the reuse its pass still gathers every one.
    {
        ReflectionScene layered;
        layered.reflector->camera->setLayerMask(2);
        layered.tower->enableLayer(1);
        for (std::size_t i = 0; i < layered.meshes.size(); i += 7) layered.meshes[i]->enableLayer(1);
        std::vector<uint8_t> shot[2];
        for (const bool reuse : {false, true}) {
            RenderDatabase database;
            database.shadowMapEnabled = true;
            if (!reuse) database.reuseMainFrame = false;  // on is the default
            for (int i = 0; i < 4; ++i) database.render(renderer, layered.scene, layered.camera, {0.1, 0.1, 0.15, 1});
            shot[reuse] = read(renderer, events);
            const RenderDatabase* pass = database.reflectionDatabase(layered.reflector.get());
            CHECK(pass != nullptr);
            if (!pass) continue;
            std::size_t casters = 0, drawnInMirror = 0;
            for (const DrawItem& item : pass->drawn()) casters += item.castShadow, drawnInMirror += item.mainPass;
            std::printf("reuse=%d: mirror pass %zu draws, %zu casters\n", reuse, drawnInMirror, casters);
            CHECK(drawnInMirror > 0);
            CHECK(reuse ? casters == 0 : casters > 0);
        }
        CHECK(shot[0].size() == 160 * 120 * 4 && shot[0] == shot[1]);
    }
    // A render hook may move things after the frame's walk: the pass walks again and sees them.
    RenderDatabase hooked;
    hooked.shadowMapEnabled = true;
    s.meshes.back()->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [&](const RenderCallbackArgs&, std::string&) {
            s.tower->position.x += 1;
            return true;
        });
    for (int i = 0; i < 3; ++i) hooked.render(renderer, s.scene, s.camera);
    const RenderDatabase* pass = hooked.reflectionDatabase(s.reflector.get());
    CHECK(pass && pass->matrixWalks() == 3);
    // Per frame the hook runs in the main prepare, then again in the pass's: the pass drew the first move.
    bool moved = false;
    for (const DrawItem& item : pass->drawn()) moved = moved || (item.mainPass && item.matrixWorld[12] == s.tower->position.x - 1 && item.matrixWorld[14] == -50);
    CHECK(moved);
    diagnostic = savedDiagnostic;
}

void gpuJointProduction() {
    const auto* drawUseFlag = std::getenv("TN_GPU_JOINT_DRAW_USE");
    const bool drawUse = drawUseFlag && std::strcmp(drawUseFlag, "1") == 0;
    const Vector3 directions[6] = {{-1,0,0}, {1,0,0}, {0,1,0}, {0,-1,0}, {0,0,1}, {0,0,-1}};
    const Vector3 ups[6] = {{0,-1,0}, {0,-1,0}, {0,0,1}, {0,0,-1}, {0,-1,0}, {0,-1,0}};
    for (int face = 0; face < 6; ++face) {
        PerspectiveCamera camera(-90, 1, 1, 10);
        camera.up = ups[face]; camera.lookAt(directions[face]); camera.updateMatrixWorld();
        Matrix4 rotation; rotation.lookAt(Vector3{}, directions[face], ups[face]);
        for (int k = 0; k < 16; ++k) CHECK(std::abs(rotation.elements[k] - camera.matrixWorld.elements[k]) < 1e-12);
    }
    // Count executed updates, including a query's full parent chain, independently of walk returns.
    auto countRoot = std::make_shared<Object3D>();
    auto countMiddle = std::make_shared<Object3D>();
    auto countLeaf = std::make_shared<Object3D>();
    countRoot->add(*countMiddle); countMiddle->add(*countLeaf);
    const auto countBefore = Object3D::matrixEvaluations();
    CHECK(countRoot->updateMatrixWorldVisible(false, false) == 3);
    Vector3 queried; countLeaf->getWorldPosition(queried);
    CHECK(Object3D::matrixEvaluations() - countBefore == 6);

    struct Fixture {
        Scene scene;
        Scene unrelatedCompileScene;
        unsigned compileCallbacks = 0;
        PerspectiveCamera camera;
        std::vector<std::shared_ptr<Group>> movers;
        std::vector<std::shared_ptr<SkinnedMesh>> meshes;
        std::vector<std::shared_ptr<Bone>> tips;
        double* escapedWorld = nullptr;
        double* escapedAutoWorld = nullptr;
        double* escapedLocal = nullptr;
        std::shared_ptr<Reflector> reflector = std::make_shared<Reflector>();
        Fixture(bool tracked) {
            camera.aspect = 4.0 / 3; camera.position.set(0, 0, 8); camera.updateProjectionMatrix();
            if (tracked) scene.enableTrackedTransform();
            auto geometry = makeBoxGeometry(0.7, 0.7, 0.7);
            const auto vertices = geometry->attributes.at("position")->count();
            std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
            for (size_t i = 0; i < vertices; ++i) { indices[i * 4] = 2; weights[i * 4] = 1; }
            geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
            geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
            auto material = std::make_shared<Material>(MaterialType::Basic);
            material->color.setRGB(0.8, 0.2, 0.1);
            auto unrelated = std::make_shared<Mesh>(makeBoxGeometry(), material);
            unrelated->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
                [this](const RenderCallbackArgs&, std::string&) { ++compileCallbacks; return true; });
            unrelatedCompileScene.add(*unrelated);
            auto sun = std::make_shared<DirectionalLight>();
            sun->position.set(2, 5, 4); sun->setCastShadow(true);
            sun->shadow.mapSize.set(128, 128);
            scene.add(*sun);
            for (int i = 0; i < 6; ++i) {
                const int count = i == 4 ? 1100 : 3;
                auto mover = std::make_shared<Group>(); mover->position.x = double(i - 2) * 1.2;
                auto placement = std::make_shared<Group>();
                auto mesh = std::make_shared<SkinnedMesh>(geometry, material);
                mesh->setCastShadow(true); mesh->setReceiveShadow(true);
                std::vector<std::shared_ptr<Bone>> bones;
                for (int j = 0; j < count; ++j) {
                    auto bone = std::make_shared<Bone>();
                    if (tracked) bone->enableTrackedTransform();
                    if (j) bones.back()->add(*bone);
                    bones.push_back(bone);
                }
                bones[2]->rotation.z = i * 0.12;
                bones[1]->position.y = 0.15; bones[2]->position.y = -0.15;
                placement->add(*bones.front()); placement->add(*mesh);
                mover->add(*placement); scene.add(*mover);
                if (tracked) { mover->enableTrackedTransform(); placement->enableTrackedTransform(); mesh->enableTrackedTransform(); }
                if (i == 0) {
                    mover->updateMatrix(); mover->matrixAutoUpdate = false;
                    escapedLocal = mover->matrix.elements.data();
                    CHECK(Object3D::leaseTransform(&mover->matrixWorld) == 5);
                    escapedAutoWorld = mover->matrixWorld.elements.data();
                    escapedAutoWorld[12] = 100;
                }
                if (i == 5) {
                    CHECK(Object3D::leaseTransform(&mover->matrixWorld) == 5);
                    escapedWorld = mover->matrixWorld.elements.data();
                    escapedWorld[12] = mover->position.x;
                    mover->matrixWorldAutoUpdate = false;
                }
                auto skeleton = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
                Matrix4 bind; mesh->bind(skeleton, &bind);
                if (i == 1 || i == 4) {
                    // A non-skinned attachment makes these rigs eager; no synthetic static hints.
                    auto attachment = std::make_shared<Mesh>(makeBoxGeometry(0.1, 0.1, 0.1), material);
                    bones.back()->add(*attachment);
                }
                if (i == 4) mover->setVisible(false);
                movers.push_back(mover); meshes.push_back(mesh); tips.push_back(bones[2]);
            }
            auto water = std::make_shared<Material>(MaterialType::Standard);
            auto plane = std::make_shared<Mesh>(makePlaneGeometry(12, 12), water);
            plane->position.y = -1; plane->rotateX(-3.141592653589793 / 2); scene.add(*plane);
            reflector->target = std::make_shared<Object3D>();
            reflector->target->position.y = -1;
            reflector->target->rotateX(-3.141592653589793 / 2); scene.add(*reflector->target);
            reflector->camera = std::make_shared<PerspectiveCamera>();
            namespace g = shader::graph;
            water->nodes.colorNode = g::reflectorTexture(reflector, g::screenUV());
            water->needsUpdate();
            auto sky = std::make_shared<DataTexture>();
            sky->mapping = 303; sky->width() = 8; sky->height() = 4;
            sky->data().resize(8 * 4 * 4, 1); sky->needsUpdate(); // keep the sky below the rig coverage threshold
            scene.backgroundTexture = sky;
        }
        ~Fixture() {
            Object3D::unleaseTransform(&movers[0]->matrixWorld);
            Object3D::unleaseTransform(&movers[5]->matrixWorld);
        }
    } accelerated(true), eager(false);
    mystral::webgpu::Context context; CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer gpu(context.getInstance(), context.getDevice(), context.getQueue(), events);
    Renderer cpu(context.getInstance(), context.getDevice(), context.getQueue(), events);
    gpu.setSize(160, 120); cpu.setSize(160, 120);
    RenderDatabase database, reference; reference.batching = false;
    database.shadowMapEnabled = reference.shadowMapEnabled = true;
    std::shared_ptr<GpuJointScene> admittedPlan;
    for (int frame = 0; frame < 4; ++frame) {
        if (frame) {
            for (auto* fixture : {&accelerated, &eager}) {
                animation::PropertyBinding position(fixture->tips[0], ".position");
                const double p[3] = {0.3, -0.15, 0}; position.setValue(p, 0);
                animation::PropertyBinding orientation(fixture->tips[0], ".quaternion");
                const double q[4] = {0, 0, std::sin(0.25), std::cos(0.25)}; orientation.setValue(q, 0);
                fixture->movers[0]->position.y = 0.5;
                fixture->movers[0]->position.z = -frame * 0.2;
                fixture->escapedLocal[13] = 0.5;
                fixture->escapedLocal[14] = -frame * 0.2;
                fixture->escapedAutoWorld[12] = 100; // auto-world ownership repairs the raw alias
                fixture->movers[2]->position.z = frame * 0.2;
                fixture->meshes[3]->setLayer(frame == 3 ? 0 : 1);
                fixture->camera.enableLayer(1);
                fixture->movers[0]->setVisible(frame != 2);
                fixture->meshes[0]->parent->position.x = 0.2;
                fixture->meshes[0]->parent->rotateY(0.15); // placement can move after admission
                fixture->movers[4]->setVisible(true); // grows mixed GPU+CPU palette beyond 64 KiB
                fixture->escapedWorld[13] = frame * 0.1;
                fixture->movers[5]->matrixWorldNeedsUpdate = true;
            }
            CHECK(accelerated.tips[0]->hasDeferredTransform());
            const auto before = Object3D::matrixEvaluations();
            const auto visits = accelerated.scene.updateMatrixWorldVisible(false, false);
            CHECK(Object3D::matrixEvaluations() - before + 3 == visits); // the unpruned walk inspects all three GPU boundaries
            CHECK(accelerated.tips[0]->hasDeferredTransform());
        }
        if (frame == 2) {
            database.shadowMapEnabled = reference.shadowMapEnabled = false;
            for (auto* fixture : {&accelerated, &eager}) fixture->scene.add(*std::make_shared<Group>());
        }
        if (frame == 1) {
            RenderDatabase compilation; compilation.shadowMapEnabled = database.shadowMapEnabled;
            const auto pending = compilation.compileAsync(gpu, accelerated.scene, accelerated.camera);
            CHECK(!pending.empty());
            CHECK(admittedPlan && *admittedPlan->valid); // async warm-up must retain the live GPU palette owner
            compilation.compileAsync(gpu, accelerated.unrelatedCompileScene, accelerated.camera);
            CHECK(accelerated.compileCallbacks == 1);
            CHECK(admittedPlan && *admittedPlan->valid); // unrelated compile callbacks do not own the live GPU plan
        }
        const auto projectionBefore = Object3D::gpuProjectionVisits_;
        const auto maintenanceBefore = Object3D::gpuMaintenanceVisits_;
        const auto hierarchyBefore = Object3D::hierarchyVersion();
        database.render(gpu, accelerated.scene, accelerated.camera, {0, 0, 0, 1});
        CHECK(Object3D::hierarchyVersion() == hierarchyBefore); // cold sky conversion owns no scene nodes
        CHECK(Object3D::gpuProjectionVisits_ - projectionBefore >= (frame == 2 ? 4 : 6)); // visible main/reflection boundaries, plus verdict scans
        // Adding an unrelated empty Group at frame 2 must not bump skinnedHierarchyVersion or re-scan rigs.
        if (!frame) CHECK(Object3D::gpuMaintenanceVisits_ > maintenanceBefore);
        else CHECK(Object3D::gpuMaintenanceVisits_ == maintenanceBefore); // no per-frame or unrelated Bone scan
        eager.scene.updateMatrixWorld(true); // independent eager composition repairs every raw auto-world alias
        reference.render(cpu, eager.scene, eager.camera, {0, 0, 0, 1});
        CHECK(!accelerated.tips[5]->hasDeferredTransform() && !accelerated.tips[5]->skipsGpuJointSubtree());
        CHECK(accelerated.movers[5]->ownTransformTracking()[2] == 1);
        Vector3 escapedActual, escapedExpected;
        accelerated.tips[5]->getWorldPosition(escapedActual);
        eager.tips[5]->getWorldPosition(escapedExpected);
        CHECK(escapedActual.distanceTo(escapedExpected) < 1e-10);
        CHECK(std::abs(escapedActual.y - frame * 0.1) < 1e-10);
        const auto actual = read(gpu, events), expected = read(cpu, events);
        CHECK(actual.size() == 160 * 120 * 4 && expected.size() == actual.size());
        size_t different = 0, covered = 0;
        for (size_t i = 0; i + 3 < actual.size() && actual.size() == expected.size(); i += 4) {
            int delta = 0; for (int k = 0; k < 3; ++k) delta = std::max(delta, std::abs(int(actual[i + k]) - int(expected[i + k])));
            different += delta > 2; covered += actual[i] > 20;
        }
        std::printf("production GPU joints frame %d: %zu covered, %zu pixels differ >2\n", frame, covered, different);
        CHECK(covered > 100 && different <= 4);
        size_t admitted = 0, instances = 0;
        for (const auto& draw : database.drawn()) if (draw.gpuJoints) { ++admitted; instances += draw.instanceCount; admittedPlan = draw.gpuJoints; }
        CHECK(admitted == (frame == 1 || frame == 2 ? 2 : 1));
        CHECK(instances == (frame == 2 ? 2 : 3));
        CHECK(gpu.lastFrame().mainSkinned.batches == admitted);
        if (frame < 2) CHECK(gpu.lastFrame().shadowSkinned.batches == admitted);
        const auto validationBefore = Object3D::gpuValidationVisits_;
        CHECK(admittedPlan != nullptr);
        if (!admittedPlan) return;
        CHECK(admittedPlan->drawUse.size() == (drawUse ? 3 : 0));
        if (drawUse) CHECK(std::count(admittedPlan->drawUse.begin(), admittedPlan->drawUse.end(), uint8_t{1}) == (frame == 2 ? 2 : 3));
        CHECK(admittedPlan->current());
        CHECK(Object3D::gpuValidationVisits_ - validationBefore == 18); // three rigs, placement and four ancestors each
        accelerated.scene.matrixWorldAutoUpdate = false;
        CHECK(admittedPlan->current()); // unescaped manual-world Scene remains eligible
        accelerated.scene.matrixWorldAutoUpdate = true;
        CHECK(accelerated.movers[0]->ownTransformTracking()[2] == 1);
        CHECK(accelerated.movers[0]->matrixWorld.elements[12] == accelerated.movers[0]->position.x);
        accelerated.movers[0]->matrixWorldAutoUpdate = false;
        CHECK(!admittedPlan->current());
        accelerated.movers[0]->matrixWorldAutoUpdate = true;
        accelerated.movers[0]->matrixAutoUpdate = false;
        CHECK(admittedPlan->current());
        accelerated.movers[0]->matrixAutoUpdate = true;
        CHECK(admittedPlan->current());
        accelerated.movers[0]->matrixAutoUpdate = false;
        accelerated.movers[0]->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
            [](const RenderCallbackArgs&, std::string&) { return true; });
        CHECK(!admittedPlan->current());
        accelerated.movers[0]->onBeforeRender.reset();
        CHECK(admittedPlan->current());
        if (frame == 0) {
            CHECK(Object3D::leaseTransform(&accelerated.movers[2]->matrixWorld) == 5);
            CHECK(admittedPlan->current()); // escape of another auto ancestor after admission is safe
            Object3D::unleaseTransform(&accelerated.movers[2]->matrixWorld);
        }
        auto* placement = accelerated.meshes[0]->parent;
        const auto placed = placement->matrixWorld;
        placement->matrixWorld.elements[0] = 2;
        CHECK(!admittedPlan->current()); // non-similarity remains refused
        placement->matrixWorld.copy(placed);
        const auto* reflection = database.reflectionDatabase(accelerated.reflector.get());
        CHECK(reflection != nullptr);
        size_t mirrorGpu = 0, mirrorInstances = 0;
        if (reflection) for (const auto& draw : reflection->drawn()) if (draw.gpuJoints) {
            ++mirrorGpu; mirrorInstances += draw.instanceCount;
        }
        // One GPU-joint draw reaches the reflection: the main-pass batch of the rigs its camera sees. The
        // rig on layer 1 casts for a light whose mask holds that layer, and the reflection's sun mask is
        // the virtual camera's (layer 0, effectiveShadowLayersMask), so its shadow-only item is culled: the
        // second draw this check used to count at frame 1 was that caster, kept by the old "a rig has no
        // bounds, so it always casts" answer. Instances are 3 / 2 / 1 / 3 as the parked rigs come and go.
        CHECK(mirrorGpu == 1);
        CHECK(mirrorInstances == (frame == 1 ? 2 : frame == 2 ? 1 : 3));
        std::printf("GPU batching frame %d: main %zu draws/%zu instances, reflection %zu draws/%zu instances, shadow %u batches\n",
                    frame, admitted, instances, mirrorGpu, mirrorInstances, gpu.lastFrame().shadowSkinned.batches);
        CHECK(accelerated.tips[0]->skipsGpuJointSubtree());
    }
    if (drawUse) {
        std::vector<std::unique_ptr<animation::AnimationMixer>> observers;
        if (animation::AnimationMixer::poseObservation.enabled) {
            auto clip = std::make_shared<animation::AnimationClip>("observe", 1, std::vector<animation::KeyframeTrack>{
                animation::KeyframeTrack(".scale", animation::TrackType::Vector, {0, 1}, {1, 1, 1, 1, 1, 1})});
            for (const auto i : {0, 2, 3}) {
                auto mixer = std::make_unique<animation::AnimationMixer>(accelerated.tips[i]);
                mixer->clipAction(clip)->play(); observers.push_back(std::move(mixer));
            }
        }
        const auto renderObserved = [&](uint64_t drawn) {
            for (const auto& mixer : observers) mixer->update(0);
            const auto before = animation::AnimationMixer::poseObservation;
            database.render(gpu, accelerated.scene, accelerated.camera);
            for (const auto& mixer : observers) mixer->update(0);
            if (!observers.empty()) {
                const auto& after = animation::AnimationMixer::poseObservation;
                CHECK(after.intervals - before.intervals == 3 && after.tracks - before.tracks == 3);
                CHECK(after.drawnTracks - before.drawnTracks == drawn);
                CHECK(after.unusedTracks - before.unusedTracks == 3 - drawn);
            }
        };
        for (const auto& mover : accelerated.movers) mover->setVisible(false);
        renderObserved(0);
        CHECK(admittedPlan->drawUse == std::vector<uint8_t>(3, 0)); // Reset removes last frame's use.
        accelerated.movers[0]->setVisible(true);
        accelerated.meshes[0]->setLayer(1);
        accelerated.camera.disableLayer(1);
        accelerated.reflector->camera->enableLayer(1);
        renderObserved(1);
        CHECK(gpu.lastFrame().mainSkinned.batches == 0);
        CHECK(std::count(admittedPlan->drawUse.begin(), admittedPlan->drawUse.end(), uint8_t{1}) == 1); // Reflection only.
        accelerated.reflector->camera->disableLayer(1);
        database.shadowMapEnabled = true;
        for (auto* child : accelerated.scene.children) if (auto* sun = dynamic_cast<DirectionalLight*>(child)) sun->shadow.camera->enableLayer(1);
        for (int repeat = 0; repeat < 2; ++repeat) {
            renderObserved(1);
            CHECK(gpu.lastFrame().mainSkinned.batches == 0);
            CHECK(gpu.lastFrame().shadowSkinned.batches > 0);
            CHECK(std::count(admittedPlan->drawUse.begin(), admittedPlan->drawUse.end(), uint8_t{1}) == 1); // Shadow only, including steady replay.
        }
        accelerated.meshes[0]->setLayer(0);
        database.shadowMapEnabled = false;
        for (int repeat = 0; repeat < 2; ++repeat) {
            renderObserved(1);
            CHECK(gpu.lastFrame().mainSkinned.batches == 1);
            CHECK(std::count(admittedPlan->drawUse.begin(), admittedPlan->drawUse.end(), uint8_t{1}) == 1); // Main bundle reuse.
        }
        for (const auto& mover : accelerated.movers) mover->setVisible(true);
    }
    const auto joins = Object3D::joinDependencyVisits(), updates = Object3D::matrixEvaluations();
    accelerated.tips[0]->materializeWorldTransformIfPending();
    CHECK(Object3D::joinDependencyVisits() - joins == 6);
    CHECK(Object3D::matrixEvaluations() - updates == 6);
    animation::PropertyBinding finalPosition(accelerated.tips[0], ".position");
    const double finalPose[3] = {0.7, -0.15, 0}; finalPosition.setValue(finalPose, 0);
    animation::PropertyBinding eagerPosition(eager.tips[0], ".position");
    eagerPosition.setValue(finalPose, 0);
    eager.scene.updateMatrixWorld(true); // independent eager expected worlds, never the accelerated scene
    CHECK(accelerated.tips[0]->hasDeferredTransform());
    const auto revokeBefore = Object3D::gpuMaintenanceVisits_;
    admittedPlan->revoke(); // revoke the last admitted rig while its local pose is still pending
    CHECK(Object3D::gpuMaintenanceVisits_ - revokeBefore == 9);
    CHECK(!accelerated.tips[0]->skipsGpuJointSubtree());
    CHECK(!accelerated.tips[0]->hasDeferredTransform());
    accelerated.meshes[0]->skeleton->calculateInverses(); // first reader after full revocation
    eager.meshes[0]->skeleton->calculateInverses();
    for (size_t bone = 0; bone < 3; ++bone) for (int k = 0; k < 16; ++k) {
        CHECK(std::abs(accelerated.meshes[0]->skeleton->bone(bone)->matrixWorld.elements[k] -
                       eager.meshes[0]->skeleton->bone(bone)->matrixWorld.elements[k]) < 1e-10);
        CHECK(std::abs(accelerated.meshes[0]->skeleton->boneInverses[bone].elements[k] -
                       eager.meshes[0]->skeleton->boneInverses[bone].elements[k]) < 1e-10);
    }
    const double postRevokePose[3] = {0.9, -0.15, 0};
    finalPosition.setValue(postRevokePose, 0); eagerPosition.setValue(postRevokePose, 0);
    eager.scene.updateMatrixWorld(true);
    Vector3 actualVertex, expectedVertex;
    accelerated.meshes[0]->getVertexPosition(0, actualVertex); // immediate CPU skinning must join stale worlds
    eager.meshes[0]->getVertexPosition(0, expectedVertex);
    CHECK(std::abs(actualVertex.x - expectedVertex.x) < 1e-10);
    CHECK(std::abs(actualVertex.y - expectedVertex.y) < 1e-10);
    CHECK(std::abs(actualVertex.z - expectedVertex.z) < 1e-10);
    accelerated.meshes[0]->skeleton->update(); eager.meshes[0]->skeleton->update();
    for (size_t i = 0; i < 48; ++i)
        CHECK(std::abs(accelerated.meshes[0]->skeleton->boneMatrices[i] - eager.meshes[0]->skeleton->boneMatrices[i]) < 1e-6);
    accelerated.meshes[0]->exposeGpuBind();
    const auto eagerRenderJoins = Object3D::joinDependencyVisits();
    database.render(gpu, accelerated.scene, accelerated.camera);
    CHECK(Object3D::joinDependencyVisits() == eagerRenderJoins); // a completed eager walk already joined these palettes
    for (const auto& draw : database.drawn()) CHECK(!draw.gpuJoints);
    CHECK(!accelerated.tips[0]->hasDeferredTransform());
    for (size_t rig = 0; rig < accelerated.meshes.size(); ++rig) {
        eager.meshes[rig]->skeleton->update();
        const auto& actual = accelerated.meshes[rig]->skeleton->boneMatrices;
        const auto& expected = eager.meshes[rig]->skeleton->boneMatrices;
        CHECK(actual.size() == expected.size());
        for (size_t i = 0; i < actual.size(); ++i) CHECK(std::abs(actual[i] - expected[i]) < 1e-6);
    }
    auto external = std::make_shared<Bone>(); external->enableTrackedTransform();
    Skeleton externalSkeleton({external}, {Matrix4{}});
    CHECK(external->enableDeferredTransform());
    const double externalPose[3] = {2, 0, 0};
    CHECK(external->deferTransformValue(0, externalPose));
    const auto firstEvaluation = Object3D::matrixEvaluations() + 1;
    accelerated.scene.updateMatrixWorld(true); // the external bone is deliberately outside this walk
    const auto externalJoins = Object3D::joinDependencyVisits();
    externalSkeleton.updateAfterWorldWalk(firstEvaluation);
    CHECK(Object3D::joinDependencyVisits() == externalJoins + 1);
    CHECK(std::abs(externalSkeleton.boneMatrices[12] - 2) < 1e-6);

    struct CustomGroup : Group {};
    for (int variant = 0; variant < 12; ++variant) {
        Fixture fixture(true);
        std::shared_ptr<Object3D> ancestor;
        if (variant == 0) ancestor = std::make_shared<Object3D>();
        else if (variant == 1) ancestor = std::make_shared<Mesh>();
        else if (variant == 3) ancestor = std::make_shared<CustomGroup>();
        else if (variant == 11) ancestor = std::make_shared<Bone>();
        else ancestor = std::make_shared<Group>();
        ancestor->enableTrackedTransform();
        CHECK(Object3D::leaseTransform(&ancestor->matrixWorld) == 5);
        ancestor->add(*fixture.movers[0]); fixture.scene.add(*ancestor);
        if (variant == 4) ancestor->matrixWorldAutoUpdate = false;
        if (variant == 5) ancestor->matrixAutoUpdate = false;
        if (variant == 6) ancestor->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
            [](const RenderCallbackArgs&, std::string&) { return true; });
        if (variant == 7) ancestor->scale.y = 2;
        Object3D* strict = variant == 8 ? fixture.meshes[0]->parent : variant == 9 ? fixture.meshes[0].get() :
            variant == 10 ? static_cast<Object3D*>(&fixture.scene) : nullptr;
        if (strict) CHECK(Object3D::leaseTransform(&strict->matrixWorld) == 5);
        fixture.scene.updateMatrixWorld(true);
        const auto plan = gpu.prepareGpuJoints(fixture.scene);
        CHECK(bool(plan && plan->byMesh.count(fixture.meshes[0].get())) == (variant < 3 || variant == 5));
        CHECK(!plan || !plan->byMesh.count(fixture.meshes[1].get())); // attachment outside Bone set remains eager
        if (plan && (variant < 3 || variant == 5)) {
            CHECK(plan->current());
            fixture.scene.add(*fixture.movers[0]);
            CHECK(!plan->current()); // live reparent invalidates before a skipped Bone walk
        }
        if (strict) Object3D::unleaseTransform(&strict->matrixWorld);
        Object3D::unleaseTransform(&ancestor->matrixWorld);
    }
}

void gpuJointPlanSurvivesUnrelatedHierarchyChanges() {
    Scene scene;
    scene.enableTrackedTransform();
    PerspectiveCamera camera(60, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.updateProjectionMatrix();

    auto geometry = makeBoxGeometry(0.7, 0.7, 0.7);
    const auto vertices = geometry->attributes.at("position")->count();
    std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
    for (size_t i = 0; i < vertices; ++i) { weights[i * 4] = 1; }
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto material = std::make_shared<Material>(MaterialType::Basic);
    material->color.setRGB(0.4, 0.7, 0.3);

    auto mover = std::make_shared<Group>();
    auto placement = std::make_shared<Group>();
    auto skinned = std::make_shared<SkinnedMesh>(geometry, material);
    std::vector<std::shared_ptr<Bone>> bones;
    for (int i = 0; i < 3; ++i) {
        auto bone = std::make_shared<Bone>();
        bone->enableTrackedTransform();
        if (i > 0) bones.back()->add(*bone);
        bones.push_back(bone);
    }
    placement->add(*bones.front());
    placement->add(*skinned);
    mover->add(*placement);
    scene.add(*mover);
    mover->enableTrackedTransform();
    placement->enableTrackedTransform();
    skinned->enableTrackedTransform();
    auto skeleton = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
    Matrix4 bind;
    skinned->bind(skeleton, &bind);

    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    RenderDatabase database;

    database.render(renderer, scene, camera, {0, 0, 0, 1});
    std::shared_ptr<GpuJointScene> plan;
    for (const auto& draw : database.drawn()) if (draw.gpuJoints) plan = draw.gpuJoints;
    CHECK(plan != nullptr);
    if (!plan) return;
    CHECK(plan->current());
    CHECK(bones.back()->skipsGpuJointSubtree());

    // Unrelated Group / Mesh / InstancedMesh adds & removes move hierarchyVersion() but must keep GpuJointScene live.
    const auto hierarchyBefore = Object3D::hierarchyVersion();
    const auto skinnedBefore = Object3D::skinnedHierarchyVersion();
    auto unrelatedGroup = std::make_shared<Group>();
    auto unrelatedMesh = std::make_shared<Mesh>(makeBoxGeometry(0.2, 0.2, 0.2), material);
    auto unrelatedInstanced = std::make_shared<InstancedMesh>(makeBoxGeometry(0.2, 0.2, 0.2), material, 8);
    scene.add(*unrelatedGroup);
    unrelatedGroup->add(*unrelatedMesh);
    scene.add(*unrelatedInstanced);
    CHECK(Object3D::hierarchyVersion() > hierarchyBefore);
    CHECK(Object3D::skinnedHierarchyVersion() == skinnedBefore);
    CHECK(plan->current());
    CHECK(bones.back()->skipsGpuJointSubtree());

    const auto maintenanceUnrelatedAdd = Object3D::gpuMaintenanceVisits_;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(Object3D::gpuMaintenanceVisits_ == maintenanceUnrelatedAdd);
    CHECK(renderer.lastFrame().mainSkinned.batches == 1);

    unrelatedMesh->removeFromParent();
    unrelatedInstanced->removeFromParent();
    CHECK(Object3D::skinnedHierarchyVersion() == skinnedBefore);
    CHECK(plan->current());
    const auto maintenanceUnrelatedRemove = Object3D::gpuMaintenanceVisits_;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(Object3D::gpuMaintenanceVisits_ == maintenanceUnrelatedRemove);

    // A distance level swaps a character's geometry, a hit flash its material: one swap put a whole crowd back on the CPU.
    const auto swappedGeometry = std::make_shared<BufferGeometry>(*makeBoxGeometry(0.5, 0.5, 0.5));
    swappedGeometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
    swappedGeometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    const auto swappedMaterial = std::make_shared<Material>(MaterialType::Basic);
    skinned->geometry = swappedGeometry;
    skinned->material = swappedMaterial;
    CHECK(plan->current());
    const auto maintenanceSwap = Object3D::gpuMaintenanceVisits_;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(Object3D::gpuMaintenanceVisits_ == maintenanceSwap);
    CHECK(bones.back()->skipsGpuJointSubtree());
    std::size_t swappedDraws = 0;
    for (const auto& draw : database.drawn())
        if (draw.gpuJoints == plan && draw.positions == swappedGeometry->attributes.at("position")->store.get()) ++swappedDraws;
    CHECK(swappedDraws == 1);
    // What the GPU route cannot draw is still refused, whoever swapped it in.
    swappedMaterial->transparent = true;
    CHECK(!plan->current());
    swappedMaterial->transparent = false;
    skinned->geometry = nullptr;
    CHECK(!plan->current());
    skinned->geometry = geometry;
    skinned->material = material;
    CHECK(plan->current());

    // 1. Adding a sibling under a rig placement invalidates skinnedHierarchyVersion() & triggers re-scan.
    auto extraInPlacement = std::make_shared<Group>();
    const auto s1 = Object3D::skinnedHierarchyVersion();
    placement->add(*extraInPlacement);
    CHECK(Object3D::skinnedHierarchyVersion() > s1);
    CHECK(!plan->current());
    const auto m1 = Object3D::gpuMaintenanceVisits_;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(Object3D::gpuMaintenanceVisits_ > m1);
    extraInPlacement->removeFromParent();
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    plan.reset();
    for (const auto& draw : database.drawn()) if (draw.gpuJoints) plan = draw.gpuJoints;
    CHECK(plan && plan->current());

    // 2. Attaching a prop under a Bone invalidates skinnedHierarchyVersion().
    auto boneProp = std::make_shared<Mesh>(makeBoxGeometry(0.1, 0.1, 0.1), material);
    const auto s2 = Object3D::skinnedHierarchyVersion();
    bones.back()->add(*boneProp);
    CHECK(Object3D::skinnedHierarchyVersion() > s2);
    CHECK(!plan->current());
    boneProp->removeFromParent();
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    plan.reset();
    for (const auto& draw : database.drawn()) if (draw.gpuJoints) plan = draw.gpuJoints;
    CHECK(plan && plan->current());

    // 3. Adding a new SkinnedMesh invalidates skinnedHierarchyVersion() even at scene root.
    auto secondSkinned = std::make_shared<SkinnedMesh>(geometry, material);
    const auto s3 = Object3D::skinnedHierarchyVersion();
    scene.add(*secondSkinned);
    CHECK(Object3D::skinnedHierarchyVersion() > s3);
    CHECK(!plan->current());
}

// A virtual shadow keeps each caster's own key and bounds for mover detection and per-page culls,
// but that is a shadow-page need: colour-only casters still draw as one main-pass batch (stress lab:
// 600 props went from 61 to 621 main draws when VirtualShadowNode was installed).
void virtualShadowCastersBatchInMainPass() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    camera.position.set(4, 20, 30);
    camera.lookAt(4, 0, 4);
    const auto geometry = makeBoxGeometry();
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 64; ++i) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setRGB(double(i) / 64, 0.4, 0.2);
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(i % 8, 0, i / 8);
        mesh->setCastShadow(true);
        scene.add(*mesh); meshes.push_back(mesh);
    }
    for (int frame = 0; frame < 2; ++frame) {
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        std::size_t mainDraws = 0, mainInstances = 0, shadowOnly = 0;
        for (const DrawItem& item : items) {
            if (item.mainPass) { ++mainDraws; mainInstances += item.instanceCount; CHECK(!item.castShadow); }
            if (item.castShadow) { CHECK(!item.mainPass && item.instanceCount <= 1); ++shadowOnly; }
        }
        CHECK(mainDraws == 1 && mainInstances == 64);
        CHECK(shadowOnly == 64);
    }
}

// Lever 1: a static caster that has held still for a few frames joins one shadow-only batch, so a settled field
// costs one shadow row, not one per caster, and a camera orbit rewrites none of that row's instance matrices.
void staticShadowCastersBatchUnderVirtualShadows() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    camera.position.set(4, 20, 30);
    camera.lookAt(4, 0, 4);
    auto sun = std::make_shared<DirectionalLight>();
    sun->position.set(2, 14, 1.5);
    sun->target->position.set(2, 0, 1.5);
    sun->setCastShadow(true);
    shadows::AtlasOptions options;
    sun->shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(options));
    scene.add(*sun);
    scene.add(*sun->target);
    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 20; ++i) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(i % 5, 0, i / 5);
        mesh->setCastShadow(true);
        scene.add(*mesh);
        meshes.push_back(mesh);
    }
    // The shadow rows a frame drew: how many, and the widest row's instance count.
    const auto shadowRows = [](const std::vector<DrawItem>& items, std::size_t& rows, uint32_t& instances) {
        rows = 0;
        instances = 0;
        for (const DrawItem& item : items) {
            if (item.mainPass || !item.castShadow) continue;
            ++rows;
            instances = std::max(instances, item.instanceCount);
        }
    };
    std::size_t rows = 0;
    uint32_t instances = 0;
    // Frames 1 to 5: a young caster keeps its own shadow row for the per-page cull.
    for (int frame = 0; frame < 5; ++frame) {
        shadowRows(database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true), rows, instances);
        CHECK(rows == 20 && instances == 1);
    }
    // Frames 6 and 7: settled, one row of 20; the camera turn between them rewrites none of it.
    uint64_t matrixWrites = 0;
    for (int frame = 0; frame < 2; ++frame) {
        camera.position.set(4.0 + frame * 8, 20, 30);
        camera.lookAt(4, 0, 4);
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        shadowRows(items, rows, instances);
        CHECK(rows == 1 && instances == 20);
        uint64_t writes = 0;
        for (const DrawItem& item : items)
            if (!item.mainPass && item.castShadow && item.instanceCount > 1) {
                CHECK(item.instanceMatrices != nullptr);
                writes = item.instanceMatrices->writes();
            }
        if (frame == 0) matrixWrites = writes;
        else CHECK(writes == matrixWrites);
    }
    // A moved caster leaves the row for its own item and keeps its shadow matrix current; the other 19 stay one row.
    uint64_t remainingBatchWrites = 0;
    meshes[0]->position.x += 2.0;
    {
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        shadowRows(items, rows, instances);
        CHECK(rows == 2 && instances == 19);
        std::size_t alone = 0;
        for (const DrawItem& item : items) {
            if (!item.mainPass && item.castShadow && item.instanceCount <= 1) {
                ++alone;
                CHECK(item.id == meshes[0]->id());
                CHECK(std::abs(item.matrixWorld[12] - meshes[0]->matrixWorld.elements[12]) < 1e-6);
            } else if (!item.mainPass && item.castShadow && item.instanceCount > 1) {
                CHECK(item.instanceMatrices != nullptr);
                remainingBatchWrites = item.instanceMatrices->writes();
            }
        }
        CHECK(alone == 1);
    }
    // A second consecutive move (while already materialized) also updates the shadow row's world matrix.
    meshes[0]->position.x += 3.0;
    {
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        shadowRows(items, rows, instances);
        CHECK(rows == 2 && instances == 19);
        std::size_t alone = 0;
        for (const DrawItem& item : items)
            if (!item.mainPass && item.castShadow && item.instanceCount <= 1) {
                ++alone;
                CHECK(item.id == meshes[0]->id());
                CHECK(std::abs(item.matrixWorld[12] - meshes[0]->matrixWorld.elements[12]) < 1e-6);
            }
        CHECK(alone == 1);
    }
    // Six quiet frames later a caster that has moved stays its own per-caster row so it never churns the static batch.
    for (int frame = 0; frame < 6; ++frame)
        shadowRows(database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true), rows, instances);
    CHECK(rows == 2 && instances == 19);
    {
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        uint64_t writesAfterQuiet = 0;
        for (const DrawItem& item : items)
            if (!item.mainPass && item.castShadow && item.instanceCount > 1) {
                CHECK(item.instanceMatrices != nullptr);
                writesAfterQuiet = item.instanceMatrices->writes();
            }
        CHECK(writesAfterQuiet == remainingBatchWrites);
    }
}

// A settled caster's AutoLOD chain does not keep it out of the shadow batch: the row carries the chain every member
// shares and the widest member scale, so the 600 stress props cost one row and the pages read the row's chain
// instead of looking every caster up. A pinned or tracked caster still keeps its own row, and carries no chain.
void staticShadowCastersBatchWithTheirLodChain() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    camera.position.set(4, 20, 30);
    camera.lookAt(4, 0, 4);
    auto sun = std::make_shared<DirectionalLight>();
    sun->position.set(2, 14, 1.5);
    sun->target->position.set(2, 0, 1.5);
    sun->setCastShadow(true);
    shadows::AtlasOptions options;
    sun->shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(options);
    scene.add(*sun);
    scene.add(*sun->target);
    const auto control = options.control;
    const auto geometry = makeBoxGeometry();
    const auto coarser = makeBoxGeometry(1, 1, 1, 2, 2, 2);  // a rung's own bytes
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    for (int i = 0; i < 6; ++i) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(i % 3, 0, i / 3);
        mesh->scale.set(i + 1, i + 1, i + 1);
        mesh->setCastShadow(true);
        scene.add(*mesh);
        // Each caster's entry is its own chain object with the same rungs and errors: a clone groups with its twin.
        control->lods[mesh->id()] = shadows::ShadowLodChain{{coarser}, {0.125}};
    }
    const auto pinned = std::make_shared<Mesh>(geometry, material);
    pinned->position.set(0, 0, 4);
    pinned->setCastShadow(true);
    scene.add(*pinned);
    control->pinned.insert(pinned->id());
    const auto tracked = std::make_shared<Mesh>(geometry, material);
    tracked->position.set(1, 0, 4);
    tracked->setCastShadow(true);
    scene.add(*tracked);
    control->tracked.insert(tracked->id());

    const auto shadowRows = [](const std::vector<DrawItem>& items) {
        std::vector<const DrawItem*> rows;
        for (const DrawItem& item : items)
            if (!item.mainPass && item.castShadow) rows.push_back(&item);
        return rows;
    };
    // Frames 1 to 5: every caster of a virtual shadow keeps its own row for the per-page cull.
    for (int frame = 0; frame < 5; ++frame) {
        std::size_t young = 0;
        for (const DrawItem* row : shadowRows(database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true))) {
            ++young;
            CHECK(row->instanceCount == 1);
        }
        CHECK(young == 8);
    }
    // Settled: the eight LOD casters are one row, and only the pinned and tracked ones keep a row each.
    const auto rows = shadowRows(database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true));
    CHECK(rows.size() == 3);
    std::size_t batched = 0;
    for (const DrawItem* row : rows) {
        if (row->instanceCount == 6) {
            ++batched;
            CHECK(row->shadowLodChain != nullptr);
            CHECK(row->shadowLodChain->rungs.size() == 1 && row->shadowLodChain->rungs[0].get() == coarser.get());
            CHECK(row->shadowLodMaxScale == 6.0);
        } else {
            CHECK(row->instanceCount == 1);
            CHECK(row->shadowLodChain == nullptr);
            CHECK(row->id == pinned->id() || row->id == tracked->id());
        }
    }
    CHECK(batched == 1);
}

// The record's cached matrix answers follow the mesh. A scaled member widens the settled row's chain scale on the
// frame the row reads it (a record that kept the scale of another revision would report the old one forever), and a
// mirrored member leaves the batch and never returns: its winding faces away, so the cropped determinant is read
// again at the new revision instead of staying the positive one it was cached as.
void recordCachedScaleAndDetFollowTransformEdits() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    camera.position.set(4, 20, 30);
    camera.lookAt(4, 0, 4);
    auto sun = std::make_shared<DirectionalLight>();
    sun->position.set(2, 14, 1.5);
    sun->target->position.set(2, 0, 1.5);
    sun->setCastShadow(true);
    shadows::AtlasOptions options;
    sun->shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(options);
    scene.add(*sun);
    scene.add(*sun->target);
    const auto control = options.control;
    const auto geometry = makeBoxGeometry();
    const auto coarser = makeBoxGeometry(1, 1, 1, 2, 2, 2);
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 6; ++i) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(i % 3, 0, i / 3);
        mesh->setCastShadow(true);
        scene.add(*mesh);
        meshes.push_back(mesh);
        control->lods[mesh->id()] = shadows::ShadowLodChain{{coarser}, {0.125}};
    }
    // The frame's shadow rows, in no particular order.
    const auto shadowRows = [](const std::vector<DrawItem>& items) {
        std::vector<const DrawItem*> rows;
        for (const DrawItem& item : items)
            if (!item.mainPass && item.castShadow) rows.push_back(&item);
        return rows;
    };
    // The row that draws every member of the batch.
    const auto whole = [&](const std::vector<DrawItem>& items) -> const DrawItem* {
        for (const DrawItem* row : shadowRows(items))
            if (static_cast<std::size_t>(row->instanceCount) == meshes.size()) return row;
        return nullptr;
    };
    const auto prepare = [&]() -> const std::vector<DrawItem>& {
        return database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
    };
    // Frames 1 to 5: a young caster keeps its own shadow row; then the six settle into one, at their one scale.
    for (int frame = 0; frame < 5; ++frame) CHECK(shadowRows(prepare()).size() == meshes.size());
    const DrawItem* settled = whole(prepare());
    CHECK(settled != nullptr);
    if (settled == nullptr) return;
    CHECK(settled->shadowLodChain != nullptr && settled->shadowLodMaxScale == 1.0);
    // One member scaled: it leaves the row while it moves, and once it settles the row reads its new width.
    meshes[0]->scale.set(2.5, 2.5, 2.5);
    CHECK(shadowRows(prepare()).size() == 2);  // the five still, plus the mover on its own
    for (int frame = 0; frame < 6; ++frame) prepare();
    const DrawItem* scaled = whole(prepare());
    CHECK(scaled != nullptr);
    if (scaled != nullptr) CHECK(scaled->shadowLodMaxScale == 2.5);
    // One member mirrored: a caster whose determinant is not positive never batched, on this frame or a later one.
    meshes[1]->scale.x = -1.0;
    const auto mirrored = [&](const std::vector<DrawItem>& items) -> const DrawItem* {
        for (const DrawItem& item : items)
            if (item.id == meshes[1]->id()) return &item;
        return nullptr;
    };
    const auto checkMirroredOut = [&](const std::vector<DrawItem>& items) {
        const auto rows = shadowRows(items);
        CHECK(rows.size() == 1);
        if (rows.size() == 1) {
            CHECK(static_cast<std::size_t>(rows[0]->instanceCount) == meshes.size() - 1);
            CHECK(rows[0]->shadowLodMaxScale == 2.5);  // the other member's scale is still the widest
        }
        const DrawItem* solo = mirrored(items);
        CHECK(solo != nullptr);
        if (solo == nullptr) return;
        CHECK(solo->instanceCount == 1);
        CHECK(solo->instanceMatrices == nullptr);  // its own draw, not a row of one
        CHECK(solo->mainPass && solo->castShadow);
    };
    checkMirroredOut(prepare());
    // Six quiet frames would have settled any other member back into the row: the mirrored one still does not.
    for (int frame = 0; frame < 6; ++frame) prepare();
    checkMirroredOut(prepare());
}

// Two different chains never fold into one shadow row, not even for casters drawing the same geometry and material:
// a row draws one chain. And a caster whose geometry moves to a coarser rung joins that rung's row.
void differentLodChainsNeverShareAShadowBatch() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    camera.position.set(4, 20, 30);
    camera.lookAt(4, 0, 4);
    auto sun = std::make_shared<DirectionalLight>();
    sun->position.set(2, 14, 1.5);
    sun->target->position.set(2, 0, 1.5);
    sun->setCastShadow(true);
    shadows::AtlasOptions options;
    sun->shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(options);
    scene.add(*sun);
    scene.add(*sun->target);
    const auto control = options.control;
    const auto base = makeBoxGeometry();
    // Content-identical geometry draws from one buffer set, so each rung needs bytes of its own.
    const auto rungA = makeBoxGeometry(1, 1, 1, 2, 2, 2);
    const auto rungB = makeBoxGeometry(1, 1, 1, 3, 3, 3);
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    const shadows::ShadowLodChain chainA{{rungA}, {0.125}};
    const shadows::ShadowLodChain chainB{{rungB}, {0.25}};
    const auto add = [&](const std::shared_ptr<BufferGeometry>& geometry, const shadows::ShadowLodChain& chain,
                         double x) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(x, 0, 0);
        mesh->setCastShadow(true);
        scene.add(*mesh);
        control->lods[mesh->id()] = chain;
        return mesh;
    };
    std::vector<std::shared_ptr<Mesh>> swapped;
    for (int i = 0; i < 5; ++i) swapped.push_back(add(base, chainA, i));  // chain A at its own rung 0
    for (int i = 0; i < 5; ++i) add(rungA, chainA, i);                    // chain A already at rung 1
    for (int i = 0; i < 5; ++i) add(base, chainB, i);                     // chain B: same geometry, own chain

    // The frame's shadow rows: each row's instance count, in no particular order.
    const auto rowSizes = [&](const std::vector<DrawItem>& items) {
        std::vector<uint32_t> sizes;
        for (const DrawItem& item : items)
            if (!item.mainPass && item.castShadow) sizes.push_back(item.instanceCount);
        std::sort(sizes.begin(), sizes.end());
        return sizes;
    };
    for (int frame = 0; frame < 6; ++frame)
        database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
    const std::vector<uint32_t> settledRows{5, 5, 5}, rungRows{4, 5, 6};
    {   // Three rows, and the two chains drawing the same geometry are two of them.
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        CHECK(rowSizes(items) == settledRows);
        std::size_t chain0 = 0, chain1 = 0;
        for (const DrawItem& item : items) {
            if (item.mainPass || !item.castShadow) continue;
            CHECK(item.shadowLodChain != nullptr);
            if (item.shadowLodChain == nullptr) continue;
            const auto& errors = item.shadowLodChain->errors;
            CHECK(errors.size() == 1);
            if (errors.size() == 1 && errors[0] == 0.125) {
                ++chain0;
                CHECK(item.shadowLodChain->rungs.size() == 1 && item.shadowLodChain->rungs[0].get() == rungA.get());
            } else {
                ++chain1;
                CHECK(errors.size() == 1 && errors[0] == 0.25);
            }
        }
        CHECK(chain0 == 2 && chain1 == 1);
    }
    // A main-pass LOD swap moves the caster's geometry to the coarser rung: at once it draws that rung's row.
    swapped[0]->geometry = rungA;
    for (int frame = 0; frame < 2; ++frame)
        CHECK(rowSizes(database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true)) == rungRows);
}

// The batch row reads each member's transform and colour straight from the scene: a steady batch copies nothing, a
// dirty member rewrites its own row, and a new draw order rewrites all of it — the same bytes either way.
void batchInstanceRowsReadTheScene() {
    Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database;
    const auto geometry = makeBoxGeometry();
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 8; ++i) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setRGB(0.1 * i, 0.2, 0.3);
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(0, 0, -2.0 - i);
        scene.add(*mesh);
        meshes.push_back(mesh);
    }
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -1);
    // The frame's one instanced row of every box.
    const auto row = [&](const std::vector<DrawItem>& items) -> const DrawItem* {
        const DrawItem* found = nullptr;
        for (const DrawItem& item : items)
            if (item.instanceMatrices != nullptr && static_cast<std::size_t>(item.instanceCount) == meshes.size()) {
                CHECK(found == nullptr);  // one row, not two
                found = &item;
            }
        return found;
    };
    // Every row is its member's own matrix, and its member's own colour where colours travel per instance.
    const auto accurate = [&](const DrawItem& d) {
        std::vector<float> matrices(std::size_t(d.instanceCount) * 16);
        CHECK(d.instanceMatrices->read(0, matrices.data(), matrices.size() * sizeof(float)) == BufferError::None);
        std::vector<float> colors(std::size_t(d.instanceCount) * 3);
        if (d.instanceColors != nullptr)
            CHECK(d.instanceColors->read(0, colors.data(), colors.size() * sizeof(float)) == BufferError::None);
        for (std::size_t i = 0; i < d.instanceCount; ++i) {
            const float* m = matrices.data() + i * 16;
            const auto member = std::find_if(meshes.begin(), meshes.end(), [&](const auto& mesh) {
                const auto& e = mesh->matrixWorld.elements;
                return static_cast<float>(e[12]) == m[12] && static_cast<float>(e[13]) == m[13] &&
                       static_cast<float>(e[14]) == m[14];
            });
            CHECK(member != meshes.end());
            if (member == meshes.end()) continue;
            const auto& e = (*member)->matrixWorld.elements;
            for (int k = 0; k < 16; ++k) CHECK(m[k] == static_cast<float>(e[k]));
            if (d.instanceColors == nullptr) continue;
            const Color& color = (*member)->material->color;
            CHECK(colors[i * 3] == static_cast<float>(color.r));
            CHECK(colors[i * 3 + 1] == static_cast<float>(color.g));
            CHECK(colors[i * 3 + 2] == static_cast<float>(color.b));
        }
    };
    const DrawItem* built = row(database.prepare(scene, camera, lights));
    CHECK(built != nullptr && built->instanceColors != nullptr);
    if (built) accurate(*built);
    BufferStore* matrices = built ? built->instanceMatrices : nullptr;
    BufferStore* colors = built ? built->instanceColors : nullptr;
    if (matrices == nullptr || colors == nullptr) return;
    const uint64_t matrixWrites = matrices->writes();
    const uint64_t colorWrites = colors->writes();
    matrices->clearDirtyByteRanges();
    colors->clearDirtyByteRanges();
    // Unchanged frame: the row keeps its bytes, no copy and no upload.
    const DrawItem* still = row(database.prepare(scene, camera, lights));
    CHECK(still != nullptr && still->instanceMatrices == matrices && still->instanceColors == colors);
    CHECK(matrices->writes() == matrixWrites && colors->writes() == colorWrites);
    CHECK(!matrices->dirtyAll() && matrices->dirtyByteRanges().empty());
    CHECK(colors->dirtyByteRanges().empty());
    // One member moves, the order holds: one 64-byte matrix row and one 12-byte colour are written.
    meshes[2]->position.x = 0.5;
    const DrawItem* dirty = row(database.prepare(scene, camera, lights));
    CHECK(dirty != nullptr);
    if (dirty) accurate(*dirty);
    CHECK(!matrices->dirtyAll());
    CHECK(matrices->dirtyByteRanges().size() == 1 && matrices->dirtyByteRanges()[0].count == 16 * sizeof(float));
    CHECK(colors->dirtyByteRanges().size() == 1 && colors->dirtyByteRanges()[0].count == 3 * sizeof(float));
    // One member moves past the others: the order changes and every row is rewritten from the scene.
    meshes[0]->position.z = -40;
    const DrawItem* rebuilt = row(database.prepare(scene, camera, lights));
    CHECK(rebuilt != nullptr);
    if (rebuilt) accurate(*rebuilt);
    CHECK(matrices->dirtyAll());
}

// The skinned half of the same rule: rigs that share a geometry draw as one palette batch in the main
// pass under a virtual shadow, and each rig keeps its own shadow-only item for the pages.
void virtualShadowRigsBatchInMainPass() {
    Scene scene;
    scene.enableTrackedTransform();
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex",
                           BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Object3D>> keep;
    for (int i = 0; i < 8; ++i) {
        auto root = std::make_shared<Object3D>();
        auto rig = std::make_shared<SkinnedMesh>(geometry, material);
        auto bone = std::make_shared<Bone>();
        root->enableTrackedTransform();
        rig->enableTrackedTransform();
        bone->enableTrackedTransform();
        rig->frustumCulled = false;
        rig->setCastShadow(true);
        root->add(*rig);
        root->add(*bone);
        scene.add(*root);
        root->updateMatrixWorld(true);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
        root->position.set(i * 3, 0, 0);
        keep.insert(keep.end(), {root, rig, bone});
    }
    PerspectiveCamera camera;
    camera.position.set(10, 8, 40);
    camera.lookAt(10, 0, 0);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    LightState lights;
    for (int frame = 0; frame < 3; ++frame) {
        const auto& items = database.prepare(scene, camera, lights, nullptr, /*virtualShadows=*/true);
        std::size_t mainDraws = 0, mainInstances = 0, shadowOnly = 0;
        for (const DrawItem& item : items) {
            if (item.mainPass) { ++mainDraws; mainInstances += item.instanceCount; CHECK(!item.castShadow); }
            if (item.castShadow) { CHECK(!item.mainPass); ++shadowOnly; }
        }
        CHECK(mainDraws == 1 && mainInstances == 8);
        CHECK(shadowOnly == 8);
    }
}

// FM8: a virtual shadow page drew one row per caster per page, so the crowd's 240 casters cost 720 rows
// under a three-level sun. The casters a page selects that share one depth program and one material now
// draw as one instanced row per (page, group). The page's depth must not move: that row draws the same
// casters with the same matrices, so this case plans the same scene with the lever off and on and compares
// the rows, the casters each row draws and the frame's pixels.
struct ShadowInstanceArm {
    explicit ShadowInstanceArm(RenderFeatures features = kBuildRenderFeatures) : database(features) {}

    Scene scene;
    PerspectiveCamera camera{50, 4.0 / 3, 0.1, 200};
    DirectionalLight sun{Color(1, 1, 1), 3};
    EventQueue events;
    std::unique_ptr<Renderer> renderer;
    RenderDatabase database;
    std::vector<std::shared_ptr<Object3D>> keep;
    std::vector<Bone*> bones;
};

// One planned frame: its shadow rows, its stats, its pixels, and each row expanded into the (page, caster)
// pairs it draws — the multiset two arms must agree on, in a form a sorted compare can hold.
struct ShadowPlanCapture {
    std::vector<Renderer::ShadowPlanRow> rows;
    Renderer::FrameStats stats;
    std::size_t uniformBytes = 0;  // the frame's per-draw uniform arena: a grouped page packs fewer rows
    std::vector<uint8_t> pixels;
    std::vector<std::string> casters;  // "<page> <matrixWorld as hex>" per caster drawn
    struct Page {
        std::string name;
        std::size_t rows = 0, casters = 0;
        bool operator==(const Page&) const = default;
        bool operator<(const Page& o) const { return name < o.name; }
    };
    std::vector<Page> pages;
    std::size_t pageCount = 0, groups = 0;
    // The pages' names and the casters each drew: the page set and the per-page work, without the row counts
    // a collapsed page no longer has.
    std::vector<std::string> pageNames() const {
        std::vector<std::string> names;
        for (const Page& page : pages) if (page.casters != 0) names.push_back(page.name);
        return names;
    }
    std::vector<std::pair<std::string, std::size_t>> castersPerPage() const {
        std::vector<std::pair<std::string, std::size_t>> work;
        for (const Page& page : pages) if (page.casters != 0) work.emplace_back(page.name, page.casters);
        return work;
    }
};

ShadowPlanCapture captureShadowPlan(Renderer& renderer, EventQueue& events) {
    ShadowPlanCapture out;
    out.rows = renderer.shadowPlan();
    out.stats = renderer.lastFrame();
    out.uniformBytes = renderer.frameUniformBytes().size();
    out.pixels = read(renderer, events);
    const auto pageName = [](const Renderer::ShadowPlanRow& row) {
        return std::to_string(row.pass) + ' ' + std::to_string(row.x) + ',' + std::to_string(row.y) +
               (row.mover ? "mover" : "static");
    };
    const auto hex = [](double value) {
        char text[17];
        std::snprintf(text, sizeof text, "%016llx", static_cast<unsigned long long>(std::bit_cast<uint64_t>(value)));
        return std::string(text);
    };
    for (const Renderer::ShadowPlanRow& row : out.rows) {
        const std::string name = pageName(row);
        auto page = std::find_if(out.pages.begin(), out.pages.end(), [&](const ShadowPlanCapture::Page& p) { return p.name == name; });
        if (page == out.pages.end()) page = out.pages.emplace(out.pages.end(), ShadowPlanCapture::Page{name});
        ++page->rows;
        page->casters += row.members.size();
        for (const Renderer::ShadowPlanRow::Member& member : row.members) {
            std::string line = name;
            for (double value : member.matrixWorld) line += ' ' + hex(value);
            out.casters.push_back(std::move(line));
        }
    }
    std::sort(out.casters.begin(), out.casters.end());
    std::sort(out.pages.begin(), out.pages.end());
    for (const ShadowPlanCapture::Page& page : out.pages) if (page.casters != 0) ++out.pageCount;
    for (std::size_t i = 0; i < out.rows.size(); ++i) {  // distinct casters' geometries: an upper bound on groups
        bool seen = false;
        for (std::size_t j = 0; j < i && !seen; ++j) seen = out.rows[j].indices == out.rows[i].indices;
        if (!seen) ++out.groups;
    }
    return out;
}

// The two lever settings, so one process plans both arms: the flag is read per frame.
void setShadowInstanceLever(bool on) {
    if (on) unsetenv("TN_SHADOW_INSTANCE_GROUPS");
    else setenv("TN_SHADOW_INSTANCE_GROUPS", "0", 1);
}

void buildSkinnedShadowInstanceArm(ShadowInstanceArm& arm, mystral::webgpu::Context& context, bool clonedSkeletons = false) {
    arm.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(),
                                              arm.events, arm.database.features());
    arm.renderer->setSize(192, 192);
    arm.scene.enableTrackedTransform();
    arm.camera.position.set(0, 20, 0.001);
    arm.camera.lookAt(0, 0, 0);
    arm.camera.updateProjectionMatrix();
    arm.database.shadowMapEnabled = true;
    arm.sun.position.set(6, 12, 4);
    arm.sun.setCastShadow(true);
    // One page per clip level, each covering its whole window: a mover page per level holds every rig, so a
    // frame plans three pages and the rigs' rows are the page work this case counts.
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {16, 48, 160};
    atlas.mapSize = 128;
    atlas.pageTexels = 128;
    atlas.adaptiveRefresh = false;
    atlas.adaptiveCasterGate = false;
    atlas.lightDistance = 80;
    atlas.depthRange = 160;
    arm.sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    arm.scene.add(arm.sun);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    // The receiving ground: the page's depth reaches the frame only as these shadows.
    auto ground = std::make_shared<Mesh>(makeBoxGeometry(40, 0.2, 40), material);
    ground->position.y = -0.1;
    ground->setReceiveShadow(true);
    arm.scene.add(*ground);
    arm.keep.push_back(ground);
    // Two primitives a rig, sharing one geometry per primitive and one material, as a crowd's body and head do.
    const auto skinnable = [](std::shared_ptr<BufferGeometry> geometry) {
        const auto vertices = geometry->attributes.at("position")->count();
        geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
        std::vector<double> weights(vertices * 4, 0);
        for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
        geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
        return geometry;
    };
    auto body = skinnable(makeBoxGeometry(0.5, 1.1, 0.5));
    auto head = skinnable(makeBoxGeometry(0.45, 0.45, 0.45));
    for (int i = 0; i < 8; ++i) {
        auto root = std::make_shared<Object3D>();
        auto bone = std::make_shared<Bone>();
        root->enableTrackedTransform();
        bone->enableTrackedTransform();
        root->position.set(-3.5 + i, 0, 0);
        arm.scene.add(*root);
        auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone});
        root->add(*bone);
        std::vector<std::shared_ptr<SkinnedMesh>> rigs;
        for (const auto& [geometry, height] : {std::pair{body, 0.55}, std::pair{head, 1.4}}) {
            auto rig = std::make_shared<SkinnedMesh>(geometry, material);
            rig->frustumCulled = false;
            rig->setCastShadow(true);
            rig->position.y = clonedSkeletons ? 0.55 : height;  // a clone's primitives share one bind pose
            rig->enableTrackedTransform();
            root->add(*rig);
            arm.keep.push_back(rig);
            rigs.push_back(rig);
        }
        root->updateMatrixWorld(true);
        // SkeletonUtils.clone gives each primitive its own Skeleton over the same bones.
        for (const auto& rig : rigs)
            rig->bind(clonedSkeletons ? std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}) : skeleton);
        arm.keep.insert(arm.keep.end(), {root, bone});
        arm.bones.push_back(bone.get());
    }
}

void buildStaticShadowInstanceArm(ShadowInstanceArm& arm, mystral::webgpu::Context& context) {
    arm.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), arm.events);
    arm.renderer->setSize(192, 192);
    arm.camera.position.set(0, 14, 0.001);
    arm.camera.fov = 60;
    arm.camera.lookAt(0, 0, 0);
    arm.camera.updateProjectionMatrix();
    arm.database.shadowMapEnabled = true;
    arm.sun.position.set(6, 14, 4);
    arm.sun.setCastShadow(true);
    // Four pages over a 32 m window, so one wide caster straddles two of them and one page holds one caster.
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {16};
    atlas.mapSize = 256;
    atlas.pageTexels = 128;
    atlas.adaptiveRefresh = false;
    atlas.adaptiveCasterGate = false;
    atlas.lightDistance = 60;
    atlas.depthRange = 120;
    arm.sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    arm.scene.add(arm.sun);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto ground = std::make_shared<Mesh>(makeBoxGeometry(48, 0.2, 48), material);
    ground->position.y = -0.1;
    ground->setReceiveShadow(true);
    arm.scene.add(*ground);
    arm.keep.push_back(ground);
    auto small = makeBoxGeometry(6, 0.6, 0.6), wide = makeBoxGeometry(40, 0.6, 0.6);
    const auto caster = [&](std::shared_ptr<BufferGeometry> geometry, double x, double z) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(x, 0.9, z);
        mesh->setCastShadow(true);
        arm.scene.add(*mesh);
        arm.keep.push_back(mesh);
    };
    caster(wide, 0, -8);   // straddles the two pages of the window's lower half
    caster(small, -11, -8);
    caster(small, -4, -8);
    caster(small, 4, -8);
    caster(small, 11, -8);
    caster(small, 12, 12);  // alone in its page
}

// FG1: one InstancedMesh row spans the union of its instances, so every page of a level that union reached drew every
// instance: a camera move refills up to 256 pages, and the stress lab's 14,000 instanced trunks, canopies and rocks
// were drawn 256 times. A page now draws the instances whose own box reaches it. This case plans one 8 x 8 grid of boxes
// over a 4 x 4 page level with the lever off (the old row) and on, and holds the plan to the geometry: every page draws
// exactly the instances whose box reaches its rect, together they draw the mesh about once, and the frame's pixels do not
// move. TN_SHADOW_INSTANCE_CULL=0 in the environment runs both arms the old way, which is this case's red run.
void setShadowInstanceCullLever(bool on) {
    if (on) unsetenv("TN_SHADOW_INSTANCE_CULL");
    else setenv("TN_SHADOW_INSTANCE_CULL", "0", 1);
}

void virtualShadowPageDrawsOnlyItsInstances() {
    RestoreEnv gpuPages("TN_VSM_GPU_PAGES", "0");  // this case inspects the legacy per-page CPU rows
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    const char* external = std::getenv("TN_SHADOW_INSTANCE_CULL");
    const bool leverOff = external != nullptr && std::strcmp(external, "0") == 0;
    constexpr uint32_t kSide = 8, kInstances = kSide * kSide;
    std::vector<Box3> boxes;  // the instances' world boxes, from their placements
    std::array<ShadowInstanceArm, 2> arms;
    std::array<ShadowPlanCapture, 2> capture;
    std::array<std::vector<uint8_t>, 2> settled;
    std::array<uint64_t, 2> meshId{};
    // A side x side grid of boxes `spacing` apart over a level of (mapSize / 128)^2 pages and a window 2 x extent wide.
    const auto build = [&](ShadowInstanceArm& built, uint32_t side, double spacing, double extent, int mapSize,
                           std::vector<Box3>& placed) {
        const double scale = extent / 16;
        built.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), built.events);
        built.renderer->setSize(192, 192);
        built.camera.position.set(0, 28 * scale, 0.001);
        built.camera.fov = 60;
        built.camera.lookAt(0, 0, 0);
        built.camera.updateProjectionMatrix();
        built.database.shadowMapEnabled = true;
        built.database.batching = false;
        built.sun.position.set(6, 14, 4);
        built.sun.setCastShadow(true);
        // Pages of 8 m x scale, on a fixed depth range so the frame's plan repeats.
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {extent};
        atlas.mapSize = mapSize;
        atlas.pageTexels = 128;
        atlas.adaptiveRefresh = false;
        atlas.adaptiveCasterGate = false;
        atlas.lightDistance = 60 * scale;
        atlas.depthRange = 120 * scale;
        built.sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        built.scene.add(built.sun);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        auto ground = std::make_shared<Mesh>(makeBoxGeometry(48 * scale, 0.2, 48 * scale), material);
        ground->position.y = -0.1;
        ground->setReceiveShadow(true);
        built.scene.add(*ground);
        built.keep.push_back(ground);
        auto forest = std::make_shared<InstancedMesh>(makeBoxGeometry(1.5, 1.5, 1.5), material, side * side);
        placed.clear();
        const double first = -spacing * double(side - 1) / 2;
        for (uint32_t i = 0; i < side * side; ++i) {
            const Vector3 at(first + spacing * double(i % side), 0.75, first + spacing * double(i / side));
            Matrix4 matrix;
            matrix.makeTranslation(at.x, at.y, at.z);
            forest->setMatrixAt(i, matrix);
            placed.push_back(Box3().setFromCenterAndSize(at, Vector3(1.5, 1.5, 1.5)));
        }
        forest->setCastShadow(true);
        built.scene.add(*forest);
        built.keep.push_back(forest);
        return forest->id();
    };
    for (int arm = 0; arm < 2; ++arm) meshId[arm] = build(arms[arm], kSide, 4.0, 16, 512, boxes);
    for (int arm = 0; arm < 2; ++arm) {
        setShadowInstanceCullLever(arm == 1 && !leverOff);  // 0: one row per page for the whole mesh, 1: per instance
        // The level's static pages are drawn on the frame its window is granted: capture that frame, then settle.
        arms[arm].database.render(*arms[arm].renderer, arms[arm].scene, arms[arm].camera);
        capture[arm] = captureShadowPlan(*arms[arm].renderer, arms[arm].events);
        for (int frame = 0; frame < 2; ++frame)
            arms[arm].database.render(*arms[arm].renderer, arms[arm].scene, arms[arm].camera);
        settled[arm] = read(*arms[arm].renderer, arms[arm].events);
    }
    setShadowInstanceCullLever(true);
    if (external != nullptr) setenv("TN_SHADOW_INSTANCE_CULL", external, 1);
    // The geometry, independent of the engine's own page test: a page is its projection's frustum, a box reaches it
    // when its centre and half extents along the view's x and y axes overlap that frustum's range.
    const auto reaches = [](const Renderer::ShadowPlanRow& row, const Box3& box) {
        const auto& view = row.view;
        const auto& projection = row.projection;
        Vector3 centre, size;
        box.getCenter(centre);
        box.getSize(size);
        for (int axis = 0; axis < 2; ++axis) {
            const double middle = view[axis] * centre.x + view[4 + axis] * centre.y + view[8 + axis] * centre.z + view[12 + axis];
            const double reach = (std::abs(view[axis]) * size.x + std::abs(view[4 + axis]) * size.y + std::abs(view[8 + axis]) * size.z) / 2;
            double low = (-1 - projection[12 + axis]) / projection[axis * 5];
            double high = (1 - projection[12 + axis]) / projection[axis * 5];
            if (low > high) std::swap(low, high);
            if (middle + reach < low || middle - reach > high) return false;
        }
        return true;
    };
    std::array<uint64_t, 2> drawn{};
    std::array<std::size_t, 2> pages{};
    for (int arm = 0; arm < 2; ++arm) {
        for (const Renderer::ShadowPlanRow& row : capture[arm].rows) {
            if (row.mover || row.virtualLevel < 0 || row.key != meshId[arm]) continue;
            ++pages[arm];
            drawn[arm] += row.instanceCount;
            uint32_t expected = 0;
            for (const Box3& box : boxes) expected += reaches(row, box);
            if (arm == 1 && row.instanceCount != expected)
                std::printf("instance cull: page %d,%d draws %u instances, the geometry says %u\n", row.x, row.y, row.instanceCount, expected);
            // the old row draws the whole mesh on every page its union reached; the new one, what the page reaches
            CHECK(row.instanceCount == (arm == 0 ? kInstances : expected));
            CHECK(row.instanceCount > 0);
        }
        std::printf("instance cull, arm %s: %zu page rows, %llu instances drawn, %llu shadow triangles, %u shadow draws\n",
                    arm == 0 ? "off" : "on", pages[arm], static_cast<unsigned long long>(drawn[arm]),
                    static_cast<unsigned long long>(capture[arm].stats.shadowTriangles), capture[arm].stats.shadowDraws);
        CHECK(pages[arm] > 4);
        CHECK(capture[arm].stats.shadowTriangles == 12ull * drawn[arm]);  // a box is twelve triangles
    }
    CHECK(pages[1] <= pages[0]);  // a page only the union reached (the gap between instances) has no row now
    // (a) work: every page drew the whole mesh before; now the pages draw it about once between them, however many
    // pages the level has (a page count of 16 here, 256 in the stress lab).
    CHECK(drawn[0] == uint64_t{kInstances} * pages[0]);
    CHECK(drawn[1] < drawn[0] / 3);
    CHECK(drawn[1] <= 3ull * kInstances);
    CHECK(capture[1].stats.shadowTriangles < capture[0].stats.shadowTriangles / 3);
    // (b) pixels: a page's depth reaches the frame only through these shadows, so the buffers are equal.
    CHECK(!capture[0].pixels.empty() && capture[0].pixels == capture[1].pixels);
    CHECK(!settled[0].empty() && settled[0] == settled[1]);
    std::size_t covered = 0;
    int low = 255, high = 0;
    for (std::size_t p = 0; p + 3 < settled[0].size(); p += 4) {
        covered += settled[0][p] + settled[0][p + 1] + settled[0][p + 2] > 0;
        low = std::min(low, int(settled[0][p]));
        high = std::max(high, int(settled[0][p]));
    }
    std::printf("instance cull: %zu covered pixels, red %d..%d\n", covered, low, high);
    CHECK(covered > 10000);
    CHECK(high > 32 && low < high / 2);  // a lit floor and the boxes' shadows on it, not a blank frame
    // (c) the stress lab's shape: 1024 boxes over a 16 x 16 level (256 pages). Whole-mesh rows draw 1024 x pages
    // instances; the pages draw the mesh about once between them, and the work follows the instances, not the pages.
    ShadowInstanceArm big;
    std::vector<Box3> placed;
    const uint64_t bigId = build(big, 32, 3.5, 64, 2048, placed);
    // PRD-773: the shadow counters TN_FRAME_BUDGET carries under tnDebug name the same instances the plan draws.
    waste::setDebugEnabled(true);
    const uint64_t rowsBefore = waste::counters().shadowPageRows.load(), instancesBefore = waste::counters().shadowPageInstances.load();
    big.database.render(*big.renderer, big.scene, big.camera);
    const uint64_t countedRows = waste::counters().shadowPageRows.load() - rowsBefore;
    const uint64_t countedInstances = waste::counters().shadowPageInstances.load() - instancesBefore;
    waste::setDebugEnabled(false);
    uint64_t bigDrawn = 0;
    std::size_t bigPages = 0;
    for (const Renderer::ShadowPlanRow& row : big.renderer->shadowPlan()) {
        if (row.mover || row.virtualLevel < 0 || row.key != bigId) continue;
        ++bigPages;
        bigDrawn += row.instanceCount;
    }
    std::printf("instance cull, 16 x 16 pages: %zu page rows draw %llu instances of %zu (%llu with whole-mesh rows)\n",
                bigPages, static_cast<unsigned long long>(bigDrawn), placed.size(),
                static_cast<unsigned long long>(bigPages * placed.size()));
    std::printf("instance cull, counters: %llu static page rows, %llu instances\n",
                static_cast<unsigned long long>(countedRows), static_cast<unsigned long long>(countedInstances));
    CHECK(bigPages > 100);
    CHECK(bigDrawn <= 4ull * placed.size());
    CHECK(countedInstances == bigDrawn && countedRows >= bigPages);
}

// A pan keeps a page only when its key names the rect it holds. The light's view axes are -U and -V, so a key counted along the
// view (x, y) names the mirrored rect: a pan kept pages 2 x the shift away and redrew rects it already had, so a whole level's
// shadows jumped. The pages a pan draws are the ones that enter the window, in all four directions.
void virtualShadowPanRedrawsTheRectsThatEnter() {
    const Vector3 direction(0.554, 0.741, 0.379);
    for (const auto& [alongU, alongV] : {std::pair{8.0, 0.0}, std::pair{-8.0, 0.0}, std::pair{0.0, 8.0}, std::pair{0.0, -8.0}}) {
        shadows::AtlasOptions options;
        options.clipExtents = {16};
        options.mapSize = 256;
        options.pageTexels = 64;  // 4 x 4 pages of 8 m
        std::string error;
        auto atlas = shadows::PageAtlas::create(options, error);
        CHECK(atlas.has_value());
        if (!atlas) return;
        const auto rect = [](const shadows::AtlasPage& page) {
            return std::array<long, 2>{std::lround(page.lowU * 100), std::lround(page.lowV * 100)};
        };
        Vector3 eye(0, 10, 4);
        const auto first = atlas->update(eye, direction, true, {}, 1.0 / 60);
        CHECK(first.size() == 16);
        std::set<std::array<long, 2>> held;
        for (const auto& page : first) held.insert(rect(page));
        eye.addScaledVector(atlas->clipmap().basisU(), alongU).addScaledVector(atlas->clipmap().basisV(), alongV);
        const auto panned = atlas->update(eye, direction, false, {}, 1.0 / 60);
        CHECK(!panned.empty() && panned.size() < 16);
        for (const auto& page : panned) CHECK(held.count(rect(page)) == 0);
    }
}

// The levels a virtual shadow still owes: unmapped or dirty. One level is granted per frame, so a two-level map owes
// two, then one, then none; an invalidation owes them again. Core's VirtualShadowNode reads this as `deferred` (PRD-762).
void virtualShadowPendingLevels() {
    shadows::AtlasOptions options;
    options.clipExtents = {16, 32};
    options.mapSize = 256;
    options.pageTexels = 64;
    std::string error;
    auto atlas = shadows::PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    const Vector3 direction(0.554, 0.741, 0.379), eye(0, 4, 0);
    CHECK(atlas->pendingLevels() == 2);
    atlas->update(eye, direction, true, {}, 1.0 / 60);
    CHECK(atlas->pendingLevels() == 1);
    atlas->update(eye, direction, false, {}, 1.0 / 60);
    CHECK(atlas->pendingLevels() == 0);
    atlas->invalidateAll();
    CHECK(atlas->pendingLevels() == 2);
}

// A level's depth mapping holds while its casters fit and use most of it, so a pan draws only what enters the window. A caster
// outside the range and a much smaller span each re-fit it, which redraws the level. Kept pages are valid only under one mapping.
void virtualShadowDepthHoldsWhileCastersFit() {
    const Vector3 direction(0.554, 0.741, 0.379);
    shadows::AtlasOptions options;
    options.clipExtents = {16};
    options.mapSize = 256;
    options.pageTexels = 64;  // 4 x 4 pages of 8 m
    options.autoDepth = true;
    std::string error;
    auto atlas = shadows::PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    Vector3 u(-direction.z, 0, direction.x);  // the clipmap's U: direction x up, and the clipmap does not exist before the first update
    u.normalize();
    const auto box = [](Vector3 center, double size) { return Box3().setFromCenterAndSize(center, Vector3(size, size, size)); };
    const auto at = [&](double alongU, double alongW) {
        Vector3 point(0, 4, 0);
        point.addScaledVector(u, alongU).addScaledVector(direction, alongW);
        return point;
    };
    const Box3 town = box(at(0, 0), 8), edge = box(at(20, 6), 2);
    Vector3 eye(0, 4, 0);
    CHECK(atlas->update(eye, direction, true, {town, edge}, 1.0 / 60).size() == 16);
    const float range = atlas->table()[31];
    // The authored bias is measured against the casters' fitted span, not the pad a pan keeps: a wider range must not
    // turn the same bias into more metres, which lit a band under a roof (PRD-632).
    const float biasSpan = atlas->table()[35];
    CHECK(std::abs(biasSpan - (range - 2 * 16)) < 1e-3);
    // The pan leaves `edge` behind and moves the window's centre along the light: the range still holds, so one row is drawn.
    eye.addScaledVector(u, -8).addScaledVector(direction, 0.75);
    const auto panned = atlas->update(eye, direction, false, {town}, 1.0 / 60);
    CHECK(!panned.empty() && panned.size() < 16);
    CHECK(atlas->table()[31] == range);
    // A caster above the range would be clipped, so the level re-fits and redraws.
    eye.addScaledVector(u, -8);
    CHECK(atlas->update(eye, direction, false, {town, box(at(-16, 40), 2)}, 1.0 / 60).size() == 16);
    CHECK(atlas->table()[31] > range);
    const float wide = atlas->table()[31];
    // A much smaller span gives the precision back, and redraws for it.
    eye.addScaledVector(u, -8);
    CHECK(atlas->update(eye, direction, false, {town}, 1.0 / 60).size() == 16);
    CHECK(atlas->table()[31] < wide);
}

// A clone's primitives share the Skeleton their source shares, so a frame walks a rig's bones once. Two source skeletons stay two.
void cloneKeepsSharedSkeletons() {
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto root = std::make_shared<Object3D>();
    auto bone = std::make_shared<Bone>();
    root->add(*bone);
    auto shared = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone});
    auto own = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone});
    std::array<std::shared_ptr<SkinnedMesh>, 3> meshes;
    for (auto& mesh : meshes) {
        mesh = std::make_shared<SkinnedMesh>(makeBoxGeometry(1, 1, 1), material);
        root->add(*mesh);
    }
    root->updateMatrixWorld(true);
    meshes[0]->bind(shared);
    meshes[1]->bind(shared);
    meshes[2]->bind(own);
    std::string error;
    const auto copy = cloneSkeleton(*root, error);
    CHECK(copy && error.empty());
    std::vector<SkinnedMesh*> copies;
    for (Object3D* child : copy->children)
        if (child->type() == "SkinnedMesh") copies.push_back(static_cast<SkinnedMesh*>(child));
    CHECK(copies.size() == 3);
    CHECK(copies[0]->skeleton == copies[1]->skeleton);
    CHECK(copies[0]->skeleton != copies[2]->skeleton);
    CHECK(copies[0]->skeleton != shared);
    CHECK(copies[0]->skeleton->bones.size() == 1 && copies[0]->skeleton->bone(0) == copy->children[0]);
}

// One rig reaches the palette list once per primitive per pass, each with its own vector. Same bytes get one copy:
// 8 rigs x 2 primitives wrote 18 palettes (16 shadow draws, 2 main batches), and now 9 (8 shadow draws, 1 batch). This
// scene's batch is relative to its placed primitives, so its bytes differ from a shadow draw's. The stress crowd's do
// not, so its 4 copies a rig become 1: 1,996,800 bytes a frame to 499,200.
void skinnedPalettesShareByBytes() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    ShadowInstanceArm arm;
    buildSkinnedShadowInstanceArm(arm, context, true);
    for (int frame = 0; frame < 6; ++frame) {
        for (std::size_t b = 0; b < arm.bones.size(); ++b) arm.bones[b]->rotation.z = 0.15 * std::sin(0.4 * (frame + 3.0 * double(b)));
        arm.scene.updateMatrixWorld(true);
        arm.database.render(*arm.renderer, arm.scene, arm.camera);
    }
    const ShadowPlanCapture capture = captureShadowPlan(*arm.renderer, arm.events);
    std::size_t covered = 0;
    int low = 255, high = 0;
    for (std::size_t p = 0; p + 3 < capture.pixels.size(); p += 4) {
        low = std::min(low, int(capture.pixels[p]));
        high = std::max(high, int(capture.pixels[p]));
        covered += capture.pixels[p] + capture.pixels[p + 1] + capture.pixels[p + 2] > 0;
    }
    uint64_t hash = 14695981039346656037ull;
    for (uint8_t byte : capture.pixels) hash = (hash ^ byte) * 1099511628211ull;
    std::printf("shared palettes: %u writes, %u shadow draws, %zu covered, red %d..%d, pixels %016llx\n", capture.stats.paletteWrites,
                capture.stats.shadowDraws, covered, low, high, static_cast<unsigned long long>(hash));
    CHECK(capture.stats.paletteWrites == 9);
    CHECK(covered > 10000);
    CHECK(high > 32 && low < high / 2);
}


void moverPagesKeepEnteringSkinnedCasters() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    std::array<ShadowInstanceArm, 5> arms{
        ShadowInstanceArm{}, ShadowInstanceArm{}, ShadowInstanceArm{},
        ShadowInstanceArm{RenderFeatures::web()}, ShadowInstanceArm{RenderFeatures::web()}};
    for (auto& arm : arms) buildSkinnedShadowInstanceArm(arm, context);
    auto& computeArm = arms[2];
    auto& mesh = dynamic_cast<SkinnedMesh&>(*computeArm.bones.front()->parent->children.at(1));
    auto weights = mesh.geometry->getAttribute("skinWeight");
    namespace g = shader::graph;
    auto storage = g::storage("sharedSkinWeights", shader::Type::vec(4));
    storage.object = weights;
    g::Block copy;
    const auto weight = storage.element(g::instanceIndex());
    copy.assign(weight, g::vec4({g::float_(1), g::float_(0), g::float_(0), g::float_(0)}));
    computeArm.renderer->dispatchCompute(ComputeDispatch::of(g::computeNode(copy.node(), weights->count())));
    std::array<std::array<ShadowPlanCapture, 2>, 5> observed;
    for (std::size_t armIndex = 0; armIndex < arms.size(); ++armIndex) {
        auto& arm = arms[armIndex];
        flatShadowSelection() = armIndex == 0 || armIndex == 3;
        for (std::size_t phase = 0; phase < observed[armIndex].size(); ++phase) {
            arm.bones.front()->parent->position.x = phase == 0 ? 31 : 7;
            for (int f = 0; f < 6; ++f) {
                for (Bone* bone : arm.bones) bone->rotation.z = (f % 2 == 0 ? 0.20 : 0.23);
                arm.scene.updateMatrixWorld(true);
                arm.database.render(*arm.renderer, arm.scene, arm.camera);
            }
            observed[armIndex][phase] = captureShadowPlan(*arm.renderer, arm.events);
        }
    }
    flatShadowSelection() = false;
    const auto& [outside, inside] = observed[0];
    const auto& [culledOutside, culledInside] = observed[1];
    const auto& [sharedOutside, sharedInside] = observed[2];
    std::printf("mover shadow triangles outside: %llu vs %llu; inside: %llu vs %llu\n",
        static_cast<unsigned long long>(outside.stats.shadowTriangles),
        static_cast<unsigned long long>(culledOutside.stats.shadowTriangles),
        static_cast<unsigned long long>(inside.stats.shadowTriangles),
        static_cast<unsigned long long>(culledInside.stats.shadowTriangles));
    CHECK(!outside.pixels.empty() && outside.pixels == culledOutside.pixels);
    CHECK(!inside.pixels.empty() && inside.pixels == culledInside.pixels);
    CHECK(outside.pixels != inside.pixels);
    CHECK(culledOutside.stats.shadowTriangles < outside.stats.shadowTriangles);
    CHECK(culledInside.stats.shadowTriangles < inside.stats.shadowTriangles);
    CHECK(sharedOutside.pixels == outside.pixels && sharedInside.pixels == inside.pixels);
    CHECK(sharedOutside.stats.shadowTriangles > culledOutside.stats.shadowTriangles);
    CHECK(sharedInside.stats.shadowTriangles > culledInside.stats.shadowTriangles &&
          sharedInside.stats.shadowTriangles < inside.stats.shadowTriangles);
    const auto& [flatWebOutside, flatWebInside] = observed[3];
    const auto& [webOutside, webInside] = observed[4];
    CHECK(!webOutside.pixels.empty() && webOutside.pixels == flatWebOutside.pixels);
    CHECK(!webInside.pixels.empty() && webInside.pixels == flatWebInside.pixels);
    CHECK(webOutside.stats.shadowTriangles == flatWebOutside.stats.shadowTriangles);
    CHECK(webInside.stats.shadowTriangles == flatWebInside.stats.shadowTriangles);
}

void shadowPagesInstanceSkinnedCasters() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    // The skinned arm: 8 rigs x 2 primitives, all inside every level's window and animated a frame apart.
    std::array<ShadowInstanceArm, 2> arms;
    std::array<ShadowPlanCapture, 2> capture;
    for (int arm = 0; arm < 2; ++arm) buildSkinnedShadowInstanceArm(arms[arm], context);
    for (int arm = 0; arm < 2; ++arm) {
        setShadowInstanceLever(arm == 1);  // 0: one row per caster (the lever off), 1: one row per (page, group)
        for (int frame = 0; frame < 6; ++frame) {
            for (std::size_t b = 0; b < arms[arm].bones.size(); ++b)
                arms[arm].bones[b]->rotation.z = 0.15 * std::sin(0.4 * (frame + 3.0 * double(b)));
            arms[arm].scene.updateMatrixWorld(true);
            arms[arm].database.render(*arms[arm].renderer, arms[arm].scene, arms[arm].camera);
        }
        capture[arm] = captureShadowPlan(*arms[arm].renderer, arms[arm].events);
    }
    setShadowInstanceLever(true);
    for (int arm = 0; arm < 2; ++arm) {
        std::size_t instances = 0;
        for (const Renderer::ShadowPlanRow& row : capture[arm].rows) instances += row.instanceCount;
        std::printf("page groups, arm %s: %zu rows over %zu pages, %zu instances, %zu casters, %u shadow draws, "
                    "%u palette writes, %u skinned batches, %u exact, %zu uniform bytes\n", arm == 0 ? "off" : "on",
                    capture[arm].rows.size(), capture[arm].pageCount, instances, capture[arm].casters.size(),
                    capture[arm].stats.shadowDraws, capture[arm].stats.paletteWrites,
                    capture[arm].stats.shadowSkinned.batches, capture[arm].stats.shadowSkinned.exactDraws,
                    capture[arm].uniformBytes);
        CHECK(instances == capture[arm].casters.size());
        CHECK(capture[arm].stats.shadowDraws == capture[arm].rows.size());
        CHECK(!capture[arm].pixels.empty());  // a readback that never landed would compare two empty buffers
    }
    // (a) work: 8 rigs x 2 primitives x 2 active levels before (Level 2 dropped by moverCores inner-core culling),
    // one row per (page, material group) after — and the row count stays bounded by active pages times groups.
    CHECK(capture[0].rows.size() == 32);
    CHECK(capture[0].pageCount == 2);
    CHECK(capture[1].rows.size() <= 6);
    CHECK(capture[1].rows.size() * 1 < capture[0].rows.size());
    CHECK(capture[1].groups >= 2);
    // The rows a page can plan never exceed its casters' groups: this bound is independent of the caster
    // count, so a page cannot grow rows with the square of the scene the way F3's comparison loop did.
    CHECK(capture[1].stats.shadowDraws <= capture[1].pageCount * capture[1].groups);
    CHECK(capture[1].stats.shadowDraws < capture[0].stats.shadowDraws);
    // The per-draw uniform arena the frame uploads packs that many fewer rows: the crowd's ~1 MB of row
    // slabs per frame is the same multiplication.
    CHECK(capture[1].uniformBytes < capture[0].uniformBytes);
    // (b) identity: the pages, and every (page, caster, matrix) triple, are the same in both arms.
    CHECK(capture[0].casters == capture[1].casters);
    CHECK(capture[0].pageNames() == capture[1].pageNames());
    CHECK(capture[0].castersPerPage() == capture[1].castersPerPage());
    // (c) pixels: the page depth reaches the frame only through these shadows, so the buffers are equal.
    CHECK(!capture[0].pixels.empty() && capture[0].pixels == capture[1].pixels);
    if (!capture[0].pixels.empty()) {
        std::size_t covered = 0, differ = 0;
        int low = 255, high = 0;
        for (std::size_t p = 0; p + 3 < capture[0].pixels.size(); ++p) {
            differ += capture[0].pixels[p] != capture[1].pixels[p];
            if (p % 4 != 0) continue;
            low = std::min(low, int(capture[0].pixels[p]));
            high = std::max(high, int(capture[0].pixels[p]));
        }
        for (std::size_t p = 0; p + 3 < capture[0].pixels.size(); p += 4)
            covered += capture[0].pixels[p] + capture[0].pixels[p + 1] + capture[0].pixels[p + 2] > 0;
        std::printf("page groups: %zu covered pixels, %zu bytes differ, red %d..%d\n", covered, differ, low, high);
        CHECK(covered > 10000 && differ == 0);
        CHECK(high > 32 && low < high / 2);  // a lit floor and the rigs' shadows on it, not a blank frame
    }
    // (d) set once: the palette is written once per rig per frame, not once per page, and a grouped row is a batch.
    CHECK(capture[0].stats.paletteWrites == capture[1].stats.paletteWrites);
    // Old code: 18 writes, then 10 (16 shadow draws read 8 skeletons' bytes, plus 2 main batches). Now each shadow
    // copy reads its rig's slot of the main batch's root-relative palette, so a rig has one palette a frame (PRD-878).
    CHECK(capture[0].stats.paletteWrites == 2);
    CHECK(capture[0].stats.shadowSkinned.exactDraws == 32 && capture[0].stats.shadowSkinned.batches == 0);
    CHECK(capture[1].stats.shadowSkinned.exactDraws == 0 && capture[1].stats.shadowSkinned.batches == capture[1].rows.size());
    // Mover pages share their rows: three pages draw them, and one plans them.
    CHECK(capture[1].rows.size() == capture[1].pageCount * capture[1].stats.shadowGroupRows);
    {
        uint64_t hash = 0xcbf29ce484222325ull;
        for (const uint8_t byte : capture[1].pixels) hash = (hash ^ byte) * 0x100000001b3ull;
        std::printf("page groups pixels fnv %016llx, uniform bytes %zu, rows built %u of %zu\n", static_cast<unsigned long long>(hash),
                    capture[1].uniformBytes, capture[1].stats.shadowGroupRows, capture[1].rows.size());
    }
    // (e) the static arm: a caster that straddles two pages groups inside each page, a page that selects one
    // caster keeps its plain row, and the pixels do not move. The legacy per-page rows are the CPU path's.
    RestoreEnv gpuPages("TN_VSM_GPU_PAGES", "0");
    std::array<ShadowInstanceArm, 2> still;
    std::array<ShadowPlanCapture, 2> stillCapture;
    for (int arm = 0; arm < 2; ++arm) buildStaticShadowInstanceArm(still[arm], context);
    for (int arm = 0; arm < 2; ++arm) {
        setShadowInstanceLever(arm == 1);
        // The level's static pages are drawn on the frame its window is granted: capture that frame.
        still[arm].database.render(*still[arm].renderer, still[arm].scene, still[arm].camera);
        stillCapture[arm] = captureShadowPlan(*still[arm].renderer, still[arm].events);
    }
    setShadowInstanceLever(true);
    std::printf("page groups, static arm: %zu rows off, %zu on over %zu pages\n", stillCapture[0].rows.size(),
                stillCapture[1].rows.size(), stillCapture[0].pageCount);
    for (const auto& [name, casters] : stillCapture[0].castersPerPage())
        std::printf("page groups: static page %s drew %zu casters\n", name.c_str(), casters);
    // The wide caster straddles two pages and groups inside each; the page that selects one caster keeps one row.
    CHECK(stillCapture[0].rows.size() > stillCapture[1].rows.size());
    CHECK(stillCapture[0].pageNames() == stillCapture[1].pageNames());
    CHECK(stillCapture[0].castersPerPage() == stillCapture[1].castersPerPage());
    CHECK(stillCapture[0].casters == stillCapture[1].casters);
    CHECK(!stillCapture[0].pixels.empty() && stillCapture[0].pixels == stillCapture[1].pixels);
    // the page that selects one caster: one row before and after, carrying that caster alone — no work added
    for (const auto& page : stillCapture[1].pages)
        if (page.casters == 1) {
            std::size_t rows = 0, instances = 0;
            for (const Renderer::ShadowPlanRow& row : stillCapture[1].rows) {
                if (row.mover) continue;
                if (std::to_string(row.pass) + ' ' + std::to_string(row.x) + ',' + std::to_string(row.y) + "static" != page.name) continue;
                ++rows;
                instances += row.instanceCount;
            }
            std::printf("page groups: the single-caster page %s draws %zu row(s), %zu instance(s)\n", page.name.c_str(),
                        rows, instances);
            CHECK(rows == 1 && instances == 1);
        }
}

// PRD-872: a walker translates and turns with its pose unchanged, which leaves the mesh-space box exactly as it was
// (`inv(mesh world) * bone`) — so the plan reads no bone for it, and hands back the box it built once.
void rigidRigKeepsItsReachBounds() {
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) {
        indices[i * 4] = 0; indices[i * 4 + 1] = 1;
        weights[i * 4] = i % 3 == 0 ? 1 : 0.4; weights[i * 4 + 1] = i % 3 == 0 ? 0 : 0.6;
    }
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto root = std::make_shared<Object3D>();
    auto rig = std::make_shared<SkinnedMesh>(geometry, std::make_shared<Material>(MaterialType::Standard));
    auto hip = std::make_shared<Bone>(), knee = std::make_shared<Bone>();
    hip->add(*knee);
    knee->position.y = -0.6;
    rig->position.set(1, 0.5, -2);
    root->add(*rig);
    root->add(*hip);
    root->updateMatrixWorld(true);
    rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{hip, knee}));
    Box3 first;
    CHECK(rig->boneReachBounds(first, Skeleton::nextPlanStamp()));
    CHECK(rig->boneReachBoxBuilds == 1);
    const uint64_t poseReads = rig->skeleton->planPoseBuilds;
    // A rigid move: the component translates and turns, every bone moves with it, the local pose holds.
    root->position.set(4, -1, 7);
    root->rotation.y = 0.7;
    root->updateMatrixWorld(true);
    Box3 again;
    CHECK(rig->boneReachBounds(again, Skeleton::nextPlanStamp()));
    CHECK(again.min.equals(first.min) && again.max.equals(first.max));
    CHECK(rig->boneReachBoxBuilds == 1 && rig->skeleton->planPoseBuilds == poseReads);
    // The world box then follows the component: mesh space is invariant, world space is not.
    {
        Matrix4 model; model.elements = rig->matrixWorld.elements;
        Box3 world = again; world.applyMatrix4(model);
        Box3 before = first; before.applyMatrix4(model);
        CHECK(world.min.equals(before.min));
    }
    // A bone that moves rebuilds it.
    knee->rotation.z = 0.5;
    root->updateMatrixWorld(true);
    Box3 posed;
    CHECK(rig->boneReachBounds(posed, Skeleton::nextPlanStamp()));
    CHECK(rig->boneReachBoxBuilds == 2);
    CHECK(!posed.max.equals(first.max) || !posed.min.equals(first.min));
    // So does a mesh scale the box is expressed in.
    rig->scale.setScalar(1.5);
    root->updateMatrixWorld(true);
    Box3 scaled;
    CHECK(rig->boneReachBounds(scaled, Skeleton::nextPlanStamp()));
    CHECK(rig->boneReachBoxBuilds == 3);
    // And a mesh that moves without its bones: the rig-relative root is what the box is keyed on.
    rig->position.x += 2;
    root->updateMatrixWorld(true);
    Box3 shifted;
    CHECK(rig->boneReachBounds(shifted, Skeleton::nextPlanStamp()));
    CHECK(rig->boneReachBoxBuilds == 4);
    CHECK(!shifted.min.equals(scaled.min));
}

// Virtual shadow bounds fit a rig from its bones (UE 5.8.3 fits skinned bounds to bones), not by
// skinning every vertex on the CPU each frame: the box must still hold every posed vertex.
/** Each unit of a crowd is a clone with its own skeleton over one geometry: one vertex scan serves them all. */
void clonedRigsShareOneReachScan() {
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) { indices[i * 4] = double(i % 2); weights[i * 4] = 1; }
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    const auto makeRig = [&](double kneeY) {
        auto rig = std::make_shared<SkinnedMesh>(geometry, std::make_shared<Material>(MaterialType::Standard));
        auto hip = std::make_shared<Bone>(), knee = std::make_shared<Bone>();
        hip->add(*knee);
        knee->position.y = kneeY;
        rig->add(*hip);
        rig->updateMatrixWorld(true);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{hip, knee}));
        return std::make_pair(rig, std::vector<std::shared_ptr<Bone>>{hip, knee});
    };
    const auto first = makeRig(-0.6), second = makeRig(-0.6), tall = makeRig(-2);
    const auto* reach = first.first->bindBoneReach();
    CHECK(reach != nullptr && geometry->skinReachScans == 1);
    const auto* shared = second.first->bindBoneReach();
    CHECK(shared != nullptr && *shared == *reach);
    CHECK(geometry->skinReachScans == 1);
    // Another bind pose over the same vertices has its own reach.
    const auto* other = tall.first->bindBoneReach();
    CHECK(other != nullptr && *other != *reach && geometry->skinReachScans == 2);
    // So does another bind matrix.
    auto shifted = makeRig(-0.6);
    shifted.first->bindMatrix.elements[12] = 3;
    const auto* moved = shifted.first->bindBoneReach();
    CHECK(moved != nullptr && *moved != *reach);
    // An edited vertex is measured again, by each mesh that reads it.
    geometry->getAttribute("position")->setXYZ(0, 9, 0, 0);
    const auto* edited = second.first->bindBoneReach();
    CHECK(edited != nullptr && (*edited)[0] > 8);
    CHECK(first.first->bindBoneReach() != nullptr && *first.first->bindBoneReach() == *edited);
    // A morph is a mesh's own: its influences move the vertices, so its scan is not shared.
    geometry->morphPositions.push_back(geometry->getAttribute("position"));
    geometry->morphTargetsRelative = true;
    geometry->bumpRevision();
    first.first->morphTargetInfluences = {1};
    second.first->morphTargetInfluences = {0};
    const auto* morphed = first.first->bindBoneReach();
    const auto* plain = second.first->bindBoneReach();
    CHECK(morphed != nullptr && plain != nullptr && (*morphed)[0] > (*plain)[0]);
}

void boneReachBoundsHoldPosedVertices() {
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) {
        indices[i * 4] = 0; indices[i * 4 + 1] = 1;
        weights[i * 4] = i % 3 == 0 ? 1 : 0.4; weights[i * 4 + 1] = i % 3 == 0 ? 0 : 0.6;
    }
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto root = std::make_shared<Object3D>();
    auto rig = std::make_shared<SkinnedMesh>(geometry, std::make_shared<Material>(MaterialType::Standard));
    auto hip = std::make_shared<Bone>(), knee = std::make_shared<Bone>();
    hip->add(*knee);
    knee->position.y = -0.6;
    rig->position.set(1, 0.5, -2);
    rig->scale.setScalar(1.5);
    root->add(*rig);
    root->add(*hip);
    root->updateMatrixWorld(true);
    rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{hip, knee}));
    for (int pose = 0; pose < 4; ++pose) {
        hip->position.set(pose * 0.7, 0.3 * pose, -0.2);
        hip->rotation.set(0.4 * pose, 0.9 - pose * 0.3, 0.2);
        knee->rotation.set(-0.8 * pose, 0.1, 0.5);
        knee->scale.setScalar(1 + 0.25 * pose);
        root->updateMatrixWorld(true);
        Box3 box;
        CHECK(rig->boneReachBounds(box));
        Box3 exact;
        for (uint64_t i = 0; i < vertices; ++i) {
            Vector3 vertex;
            rig->getVertexPosition(i, vertex);
            exact.expandByPoint(vertex);
            CHECK(vertex.x >= box.min.x - 1e-6 && vertex.y >= box.min.y - 1e-6 && vertex.z >= box.min.z - 1e-6);
            CHECK(vertex.x <= box.max.x + 1e-6 && vertex.y <= box.max.y + 1e-6 && vertex.z <= box.max.z + 1e-6);
        }
        // Conservative, not unbounded: a sphere per bone, so a few times the exact box at most.
        CHECK(box.min.distanceTo(box.max) <= 4 * exact.min.distanceTo(exact.max));
    }
    // PRD-871: two meshes bound to one skeleton read its bone poses once per planning pass, and get the same box.
    auto twin = std::make_shared<SkinnedMesh>(geometry, std::make_shared<Material>(MaterialType::Standard));
    rig->add(*twin);
    root->updateMatrixWorld(true);
    twin->bind(rig->skeleton, &rig->bindMatrix);
    // A pose neither mesh has read yet, so the pass below has bones to read at all: since PRD-872 an unchanged pose
    // reads none.
    hip->position.x += 0.35;
    root->updateMatrixWorld(true);
    Box3 alone, first, second;
    CHECK(twin->boneReachBounds(alone));
    const uint64_t builds = rig->skeleton->planPoseBuilds;
    const uint64_t stamp = Skeleton::nextPlanStamp();
    CHECK(rig->boneReachBounds(first, stamp) && twin->boneReachBounds(second, stamp));
    CHECK(rig->skeleton->planPoseBuilds == builds + 1);
    CHECK(second.min.equals(alone.min) && second.max.equals(alone.max));
    // A later pass reads the bones again: a pose that moved between passes is never stale.
    hip->position.x += 3;
    root->updateMatrixWorld(true);
    Box3 moved;
    CHECK(rig->boneReachBounds(moved, Skeleton::nextPlanStamp()));
    CHECK(rig->skeleton->planPoseBuilds == builds + 2);
    // The box is conservative, so it can sit past the vertices; what it must do is hold them, and follow a bone that
    // moved. (The old `first.max.x + 2` read the sphere box's slack, not the move: it failed on its own.)
    for (uint64_t i = 0; i < vertices; ++i) {
        Vector3 vertex;
        rig->getVertexPosition(i, vertex);
        CHECK(vertex.x >= moved.min.x - 1e-6 && vertex.x <= moved.max.x + 1e-6);
        CHECK(vertex.y >= moved.min.y - 1e-6 && vertex.y <= moved.max.y + 1e-6);
        CHECK(vertex.z >= moved.min.z - 1e-6 && vertex.z <= moved.max.z + 1e-6);
    }
    CHECK(moved.max.x > first.max.x + 1);
    // A signed blend can leave the hull even if its weights sum to one.
    auto skinWeights = geometry->getAttribute("skinWeight");
    skinWeights->setXY(0, 1.25, -0.25);
    Box3 signedBox;
    CHECK(!rig->boneReachBounds(signedBox));
    skinWeights->setXY(0, 1, 0);
    CHECK(rig->boneReachBounds(signedBox));
    // Weights that do not sum to 1 leave the bones' hull: the caller falls back to the vertices.
    weights[0] = 0.5;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    Box3 box;
    CHECK(!rig->boneReachBounds(box));
    // The slot stays weak: a bone nothing else holds reads as absent, not as its old address.
    auto held = std::make_shared<Bone>();
    Skeleton skeleton({held});
    CHECK(skeleton.bone(0) == held.get());
    CHECK(skeleton.bone(1) == nullptr);
    held.reset();
    CHECK(skeleton.bone(0) == nullptr);
}

// A morphed caster's shadow box holds its vertices at every influence, as three's computeBoundingBox does, so it
// needs no per-vertex morph each frame and does not clip the shadow of a target the next frame raises.
void morphedShadowBoundsHoldEveryInfluence() {
    auto geometry = makeBoxGeometry(2, 2, 2);
    const auto vertices = geometry->getAttribute("position")->count();
    std::vector<double> reach(vertices * 3, 0.0);
    for (uint64_t i = 0; i < vertices; ++i) reach[i * 3] = 10;  // the target moves the box 10 m along x
    geometry->morphPositions.push_back(BufferAttribute::fromFloats(reach, 3));
    geometry->morphTargetsRelative = true;
    Mesh mesh(geometry, std::make_shared<Material>(MaterialType::Basic));
    mesh.morphTargetInfluences = {0.0};
    DrawItem item;
    item.positions = geometry->getAttribute("position")->store.get();
    item.morphGeometry = geometry.get();
    item.shadowObject = &mesh;
    Matrix4 model;
    item.matrixWorld = model.elements;
    DrawCache cache;
    const double atRest = cache.virtualShadowBounds(item).first.max.x;
    mesh.morphTargetInfluences = {1.0};
    const double raised = cache.virtualShadowBounds(item).first.max.x;
    std::fprintf(stderr, "morphed shadow box max.x: %.2f at influence 0, %.2f at influence 1\n", atRest, raised);
    // The vertices reach x 11 at full influence. three's box reads 19 here (its second expand starts from the
    // box the first one grew), which over-bounds and never clips; what must hold is 11 and no influence.
    CHECK(atRest >= 11);
    CHECK(raised == atRest);
    CHECK(cache.virtualShadowBounds(item).first.min.x == -1);
}

void virtualShadowBoundsCache() {
    auto geometry = makeBoxGeometry(2, 2, 2);
    DrawItem item;
    item.positions = geometry->getAttribute("position")->store.get();
    Matrix4 model;
    item.matrixWorld = model.elements;
    DrawCache cache;
    const auto sample = [&] { return cache.virtualShadowBounds(item); };
    CHECK(sample().first.min.equals(Vector3(-1, -1, -1)));
    CHECK(std::abs(sample().second - std::sqrt(12.0)) < 1e-12);
    const auto built = cache.shadowBoundsBuilds;
    sample();
    CHECK(cache.shadowBoundsBuilds == built);
    // A rigid caster that moves keeps its vertex box: the new transform rebuilds the world box from it, and no
    // vertex is read again. Re-reading them cost the stress lab 234 moving casters a frame (PRD-871).
    const auto scans = cache.shadowVertexScans;
    model.makeTranslation(3, 0, 0); item.matrixWorld = model.elements;
    CHECK(sample().first.max.x == 4);
    CHECK(cache.shadowBoundsBuilds == built + 1);
    CHECK(cache.shadowVertexScans == scans);
    const float changed[3] = {20, 2, 3};
    CHECK(item.positions->write(0, changed, sizeof(changed)) == BufferError::None);
    CHECK(sample().first.max.x == 23);
    item.positions->needsUpdate();
    const auto beforeVersion = cache.shadowBoundsBuilds;
    sample();
    CHECK(cache.shadowBoundsBuilds == beforeVersion + 1);
    CHECK(item.positions->resize(3));
    CHECK(sample().first.min.equals(Vector3(23, 2, 3)));
    CHECK(sample().first.max.equals(Vector3(23, 2, 3)));
    geometry = makeBoxGeometry(2, 2, 2);
    item.positions = geometry->getAttribute("position")->store.get();
    auto matrices = std::make_shared<BufferStore>(Scalar::F32, 32);
    std::array<float, 32> values{};
    for (int i = 0; i < 2; ++i) for (int j = 0; j < 16; ++j) values[i * 16 + j] = model.elements[j];
    values[28] = 10;
    CHECK(matrices->write(0, values.data(), sizeof(values)) == BufferError::None);
    item.instanceMatrices = matrices.get(); item.instanceCount = 2;
    CHECK(sample().first.max.x == 14);
    item.instanceCount = 1;
    CHECK(sample().first.max.x == 7);
    values[12] = 4;
    CHECK(matrices->write(0, values.data(), 16 * sizeof(float)) == BufferError::None);
    CHECK(sample().first.max.x == 8);
    const auto beforeInstanceVersion = cache.shadowBoundsBuilds;
    matrices->needsUpdate(); sample();
    CHECK(cache.shadowBoundsBuilds == beforeInstanceVersion + 1);
    const auto settled = cache.shadowBoundsBuilds;
    sample();
    CHECK(cache.shadowBoundsBuilds == settled);
    // A GPU positionNode leaves the bind-pose box unchanged: it stays cached.
    item.positionNode = std::make_shared<const shader::PositionNode>();
    sample(); sample();
    CHECK(cache.shadowBoundsBuilds == settled);
    // An impostor quad its positionNode relocates per instance states its own geometry boundingBox (three's authored
    // bounds): that box places it, 4 m wider each side than the 2 m quad here (PRD-858).
    const Box3 rest = sample().first;
    item.geometryBox = Box3().setFromCenterAndSize(Vector3(0, 0, 0), Vector3(10, 2, 2));
    CHECK(sample().first.max.x == rest.max.x + 4 && sample().first.min.x == rest.min.x - 4);
    item.geometryBox.reset();
    CHECK(sample().first.max.x == rest.max.x);
    // Its material's maxPositionOffset grows the union and every instance box by that many metres, so a page can
    // place the swaying instances one by one (Unreal's MaxWorldPositionOffsetDisplacement); a rigid draw ignores it.
    shader::StandardMaterial swaying;
    swaying.maxPositionOffset = 2;
    item.material = &swaying;
    CHECK(sample().first.max.x == 10 && sample().first.min.x == 4);
    CHECK(cache.shadowInstanceBoxes.size() == 1 && cache.shadowInstanceBoxes[0].max.x == 10 &&
          cache.shadowInstanceBoxes[0].min.y == -3);
    Matrix4 doubled; doubled.makeTranslation(3, 0, 0).scale(Vector3(2, 2, 2));
    item.matrixWorld = doubled.elements;  // the offset is in the geometry's units: twice the size, twice the reach
    CHECK(sample().first.max.x == 17 && cache.shadowInstanceBoxes[0].min.x == 5);
    item.matrixWorld = model.elements;
    item.positionNode = nullptr;
    // three's castShadowPositionNode: a node material that sways in its positionNode but casts from a bare
    // positionLocal casts its rest pose, so its shadow box takes no wind margin (and a page refresh redraws the
    // same shadow instead of snapping it to the wind of that frame).
    shader::MaterialNodes windy;
    windy.positionNode = shader::graph::positionLocal();
    shader::MaterialNodes* const plain = item.nodes;
    item.nodes = &windy;
    CHECK(sample().first.max.x == 10);
    windy.castShadowPositionNode = shader::graph::positionLocal();
    CHECK(sample().first.max.x == 8);
    item.nodes = plain;
    CHECK(sample().first.max.x == 8);
    item.material = nullptr;
    std::vector<float> bones;
    item.boneMatrices = &bones;
    const auto deforming = cache.shadowBoundsBuilds;
    sample(); sample();
    CHECK(cache.shadowBoundsBuilds == deforming + 2);
    item.boneMatrices = nullptr;
    sample();
    const auto staticAgain = cache.shadowBoundsBuilds;
    sample();
    CHECK(cache.shadowBoundsBuilds == staticAgain);
    item.morphGeometry = geometry.get();
    sample();
    const auto morphing = cache.shadowBoundsBuilds;
    sample();
    CHECK(cache.shadowBoundsBuilds == morphing + 1);
    item.morphGeometry = nullptr; item.instanceMatrices = nullptr; item.instanceCount = 1;
    item.matrixWorld = Matrix4().elements;
    alignas(BufferStore) std::byte storage[sizeof(BufferStore)];
    const auto fresh = [&] {
        return std::shared_ptr<BufferStore>(new (storage) BufferStore(Scalar::F32, 3),
                                           [](BufferStore* store) { store->~BufferStore(); });
    };
    auto original = fresh();
    const float oldPoint[3] = {1, 2, 3};
    CHECK(original->write(0, oldPoint, sizeof(oldPoint)) == BufferError::None);
    item.positions = original.get();
    CHECK(sample().first.max.z == 3);
    original.reset();
    auto replacement = fresh();
    const float newPoint[3] = {9, 8, 7};
    CHECK(replacement->write(0, newPoint, sizeof(newPoint)) == BufferError::None);
    item.positions = replacement.get();
    CHECK(sample().first.max.z == 7);  // same address, versions, writes and matrix; a new owner
}

void virtualShadowInstancePages() {
    RestoreEnv gpuPages("TN_VSM_GPU_PAGES", "0");  // this case counts the legacy per-page draws
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    const auto draws = [&](bool instanced, uint32_t count, double offset) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(64, 64);
        Scene scene;
        PerspectiveCamera camera(50, 1, 0.1, 200);
        camera.position.set(0, 6, 10); camera.lookAt(0, 0, 0);
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(3, 8, 2); sun.setCastShadow(true);
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {32}; atlas.mapSize = 256; atlas.pageTexels = 64;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(sun);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        std::shared_ptr<Mesh> caster;
        if (instanced) {
            auto mesh = std::make_shared<InstancedMesh>(makeBoxGeometry(2, 2, 2), material, count);
            for (uint32_t i = 0; i < count; ++i) {
                Matrix4 matrix; matrix.makeTranslation(i * 10, 0, 0);
                mesh->setMatrixAt(i, matrix);
            }
            caster = mesh;
        } else {
            caster = std::make_shared<Mesh>(makeBoxGeometry(count == 1 ? 2 : 12, 2, 2), material);
        }
        caster->position.set(offset + (!instanced && count == 2 ? 5 : 0), 1, 0);
        caster->setCastShadow(true); caster->setReceiveShadow(true);
        scene.add(*caster);
        RenderDatabase database; database.shadowMapEnabled = true; database.batching = false;
        database.render(renderer, scene, camera);
        const auto* plan = renderer.virtualShadowAtlas(0);
        CHECK(plan != nullptr);
        return std::pair(renderer.lastFrame().shadowDraws, plan ? plan->pageCount() : 0);
    };
    for (uint32_t count : {1u, 2u}) for (double offset : {0.0, 18.0}) {
        const auto regular = draws(false, count, offset), instanced = draws(true, count, offset);
        std::printf("instance page cull: %u instances, offset %.0f, ordinary %u, instanced %u, pages %d\n",
                    count, offset, regular.first, instanced.first, regular.second);
        CHECK(regular.first > 0 && regular.first < uint32_t(regular.second));
        CHECK(instanced.first == regular.first);
    }
}

// F2: a virtual shadow's pages each select their casters from the same immutable draw list, so the frame
// spreads that selection over the job pool. The pooled plan must keep every page's draw list exactly as the
// caller's loop did: this case plans the same frames both ways, compares every planned shadow draw, and
// requires a dispatch for a large scene and none for a small one.
struct ShadowPageArm {
    Scene scene;
    PerspectiveCamera camera{70, 1, 0.1, 200};
    DirectionalLight sun{Color(1, 1, 1), 3};
    EventQueue events;
    std::unique_ptr<Renderer> renderer;
    RenderDatabase database;
    // The scene's objects and geometries in creation order: a draw item's key and index store belong to one
    // renderer, so the two arms address them by these ordinals.
    std::map<uint64_t, std::size_t> objectOrdinal;
    std::map<const void*, std::size_t> indexOrdinal;
    std::vector<std::shared_ptr<Mesh>> meshes;
    std::vector<Mesh*> movers;
};

void setupShadowPageArm(ShadowPageArm& arm, mystral::webgpu::Context& context, bool malformed) {
    arm.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), arm.events);
    arm.renderer->setSize(64, 64);
    arm.camera.position.set(0, 10, 4);
    arm.camera.lookAt(0, 0, 0);
    arm.camera.updateProjectionMatrix();
    arm.database.shadowMapEnabled = true;
    arm.database.batching = false;
    arm.sun.position.set(3, 8, 2);
    arm.sun.setCastShadow(true);
    arm.scene.add(arm.sun);

    const auto add = [&](std::shared_ptr<Mesh> mesh) {
        arm.objectOrdinal.emplace(mesh->id(), arm.objectOrdinal.size());
        arm.meshes.push_back(mesh);
        mesh->setCastShadow(true);
        arm.scene.add(*mesh);
        return mesh;
    };
    // every caster is a cube, its edge the only variable
    const auto box = [](double size) { return makeBoxGeometry(size, size, size); };
    auto plain = std::make_shared<Material>(MaterialType::Standard);
    auto masked = std::make_shared<Material>(MaterialType::Standard);
    masked->alphaTest = 0.5;
    auto blended = std::make_shared<Material>(MaterialType::Standard);
    blended->transparent = true;
    blended->opacity = 0.5;
    // The finest level's 256 pages each cover a cell of this grid: the page x caster pairs alone pass the
    // dispatch gate, and an 8x8 grid keeps the accepted draws per page small.
    for (int z = 0; z < 8; ++z)
        for (int x = 0; x < 8; ++x) {
            auto mesh = add(std::make_shared<Mesh>(box(1.5), plain));
            mesh->position.set(-8.75 + 2.5 * x, 0.75, -8.75 + 2.5 * z);
        }
    auto maskedMesh = add(std::make_shared<Mesh>(box(1.6), masked));
    maskedMesh->position.set(-10, 0.8, 0);
    auto blendedMesh = add(std::make_shared<Mesh>(box(1.4), blended));
    blendedMesh->position.set(10, 0.7, 0);
    auto instanced = std::make_shared<InstancedMesh>(box(1.2), plain, 4);
    for (uint32_t i = 0; i < 4; ++i) {
        Matrix4 matrix;
        matrix.makeTranslation(-10.0 + 1.4 * i, 0.6, 8.0);
        instanced->setMatrixAt(i, matrix);
    }
    add(instanced);
    // A caster with a morph target: its bounds are its bind pose, so the pages take it without a cull.
    auto morphGeometry = box(1.3);
    const auto vertices = morphGeometry->attributes.at("position")->count();
    morphGeometry->morphPositions.push_back(BufferAttribute::fromFloats(std::vector<double>(vertices * 3, 0.0), 3));
    auto morphed = add(std::make_shared<Mesh>(morphGeometry, plain));
    morphed->position.set(10, 0.65, 8);
    auto mover = add(std::make_shared<Mesh>(box(1.3), plain));
    mover->position.set(-3, 0.65, 3);
    mover->setLayerMask(double(uint32_t{1} | (uint32_t{1} << 29)));  // the tracked caster layer: never still
    arm.movers.push_back(mover.get());
    auto pinnedMesh = add(std::make_shared<Mesh>(box(1.3), plain));
    pinnedMesh->position.set(3, 0.65, -3);
    // One mesh, two materials: its group draws are minted on its first frame and share its attributes.
    auto grouped = box(1.4);
    grouped->addGroup(0, 18, 0);
    grouped->addGroup(18, 18, 1);
    auto multi = std::make_shared<Mesh>();
    multi->geometry = grouped;
    multi->materials = {plain, masked};
    add(multi)->position.set(0, 0.7, -10);
    if (malformed) {
        auto hashMaterial = std::make_shared<Material>(MaterialType::Standard);
        hashMaterial->alphaHash = true;
        hashMaterial->nodes.opacityNode = shader::graph::float_(0.3);
        auto bad = add(std::make_shared<Mesh>(box(1.0), hashMaterial));
        bad->position.set(0, 2, 0);
        bad->setLayer(28);  // shadow only: the main pass never resolves this node graph
    }
    // Fixed atlas: no adaptive refresh or gate, a fixed clip and page size, so every frame's plan repeats.
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {16, 48};
    atlas.mapSize = 512;
    atlas.pageTexels = 32;
    atlas.adaptiveRefresh = false;
    atlas.adaptiveCasterGate = false;
    atlas.control->pinned.insert(pinnedMesh->id());
    arm.sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
}

// A multi-material mesh mints its group draws on its first frame, in group order: register them once, in both
// arms, so the ordinal a group draw reads is its group's. The index store a draw used is named by the ordinal of
// its first user: equal geometry bytes fold to one canonical buffer, so two casters may draw the same store.
void registerShadowPageDraws(ShadowPageArm& arm) {
    for (const auto& mesh : arm.meshes)
        for (const auto& part : mesh->groupMeshes) {
            if (!part) continue;
            arm.objectOrdinal.emplace(part->id(), arm.objectOrdinal.size());
        }
    for (const DrawItem& item : arm.database.drawn()) {
        if (!item.indices) continue;
        const auto object = arm.objectOrdinal.find(item.key);
        arm.indexOrdinal.emplace(item.indices,
                                 object == arm.objectOrdinal.end() ? arm.indexOrdinal.size() : object->second);
    }
}

// Every planned shadow draw, byte for byte: the pass state, the caster and its index store by ordinal, and the
// uniform blocks its offsets point at.
std::string shadowPlanDump(const Renderer& renderer, const ShadowPageArm& arm) {
    std::string out;
    const auto hex = [](double value) {
        char text[17];
        std::snprintf(text, sizeof text, "%016llx", static_cast<unsigned long long>(std::bit_cast<uint64_t>(value)));
        return std::string(text);
    };
    const auto ordinal = [](const auto& map, const auto& value) {
        const auto found = map.find(value);
        return found == map.end() ? std::size_t(-1) : found->second;
    };
    const std::span<const uint8_t> bytes = renderer.frameUniformBytes();
    for (const Renderer::ShadowPlanRow& row : renderer.shadowPlan()) {
        out += std::to_string(row.pass) + ' ' + std::to_string(row.virtualLight) + ' ' + std::to_string(row.virtualLevel) +
               ' ' + (row.lamp ? "lamp" : "map") + ' ' + (row.mover ? "mover" : "static") + ' ' + std::to_string(row.x) +
               ',' + std::to_string(row.y) + ',' + std::to_string(row.size) + ' ' +
               std::to_string(ordinal(arm.objectOrdinal, row.key)) + ' ' +
               std::to_string(ordinal(arm.indexOrdinal, row.indices)) + ' ' + std::to_string(row.instanceCount) + ' ' +
               hex(row.instanceBase) + ' ' + std::to_string(row.vertexOffset) + ' ' + std::to_string(row.fragmentOffset) + ' ';
        for (double value : row.view) out += hex(value);
        for (double value : row.projection) out += hex(value);
        for (double value : row.matrixWorld) out += hex(value);
        for (const auto [offset, length] : {std::pair{row.vertexOffset, row.vertexBytes}, std::pair{row.fragmentOffset, row.fragmentBytes}})
            if (length != 0 && std::size_t(offset) + length <= bytes.size())
                out.append(reinterpret_cast<const char*>(bytes.data()) + offset, length);
        out += '\n';
    }
    return out;
}

// The first byte two dumps disagree at, or npos.
std::size_t shadowPlanDifference(const std::string& a, const std::string& b) {
    const std::size_t common = std::min(a.size(), b.size());
    for (std::size_t i = 0; i < common; ++i) if (a[i] != b[i]) return i;
    return a.size() == b.size() ? std::string::npos : common;
}

// A window of a dump as hex, so a difference reads the same in a report as in a terminal.
std::string shadowPlanWindow(const std::string& dump, std::size_t from) {
    std::string out;
    char hex[3];
    for (std::size_t i = from; i < std::min(dump.size(), from + 96); ++i) {
        std::snprintf(hex, sizeof hex, "%02x", static_cast<unsigned>(static_cast<unsigned char>(dump[i])));
        out += hex;
    }
    return out;
}

// One number per plan, so a run before a change and a run after it compare in one line (`FNV-1a`).
uint64_t shadowPlanDigest(const std::string& dump) {
    uint64_t hash = 0xcbf29ce484222325ull;
    for (const char byte : dump) { hash ^= static_cast<unsigned char>(byte); hash *= 0x100000001b3ull; }
    return hash;
}

// FS9: `pageRange` is the inverse of `overlaps`, and the per-page index reads it. It must never miss a page the
// scan would take — that is a missing shadow — so every page `overlaps` accepts has to lie inside the range: a
// caster on a page edge lands in both cells, and one wholly outside the window reaches none.
void shadowPageRangeCoversEveryOverlappingPage() {
    shadows::AtlasOptions options;
    options.clipExtents = {16};
    options.mapSize = 256;
    options.pageTexels = 64;  // 4 x 4 pages of 8 m
    std::string error;
    auto atlas = shadows::PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    const std::vector<shadows::AtlasPage> pages =
        atlas->update(Vector3(0, 10, 4), Vector3(0.35, 0.9, 0.2), true, {}, 1.0 / 60);
    CHECK(!pages.empty());
    // The cell grid's origin page, and its neighbour across one cell edge.
    const shadows::AtlasPage* corner = nullptr;
    const shadows::AtlasPage* right = nullptr;
    for (const shadows::AtlasPage& page : pages) {
        if (page.x == 0 && page.y == 0) corner = &page;
        if (page.x == 1 && page.y == 0) right = &page;
    }
    CHECK(corner != nullptr && right != nullptr);
    if (!corner || !right) return;
    // The two rects overlap by the border texels, so the midpoint of their facing edges is the cell edge.
    const double edgeU = (corner->highU + right->lowU) / 2;
    const double middleV = (corner->lowV + corner->highV) / 2;
    // A world point of the light-space (u, v) plane: a page's axes are the light view's orthonormal x and y.
    const auto point = [&](double u, double v) {
        Vector3 out = corner->axisU;
        out.multiplyScalar(u);
        out.addScaledVector(corner->axisV, v);
        return out;
    };
    const auto cube = [](const Vector3& centre, double size) {
        Box3 box;
        box.setFromCenterAndSize(centre, Vector3(size, size, size));
        return box;
    };
    int x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    // A 2.5 m caster centred on the edge straddles both cells.
    const Box3 straddler = cube(point(edgeU, middleV), 2.5);
    atlas->pageRange(0, straddler, x0, x1, y0, y1);
    std::printf("page range: straddler x %d..%d y %d..%d of %d\n", x0, x1, y0, y1, atlas->tiles(0));
    CHECK(x0 <= 0 && x1 >= 1 && y0 <= 0 && y1 >= 0);
    CHECK(atlas->overlaps(*corner, straddler) && atlas->overlaps(*right, straddler));
    // Every page the scan keeps is inside the range, for boxes of every size and placement.
    const std::array<Box3, 6> boxes{straddler, cube(point(edgeU, middleV), 0.5),
        cube(point((corner->lowU + corner->highU) / 2, middleV), 20), cube(point(corner->lowU, corner->lowV), 2.5),
        cube(point(edgeU, corner->highV), 1.5),
        cube(point(right->highU, (right->lowV + right->highV) / 2), 2.5)};
    std::size_t overlapping = 0;
    for (const Box3& box : boxes) {
        int a0, a1, b0, b1;
        atlas->pageRange(0, box, a0, a1, b0, b1);
        for (const shadows::AtlasPage& page : pages) {
            if (!atlas->overlaps(page, box)) continue;  // the scan would keep this page
            ++overlapping;
            CHECK(page.x >= a0 && page.x <= a1 && page.y >= b0 && page.y <= b1);
        }
    }
    std::printf("page range: %zu page(s) the scan keeps, all inside the range\n", overlapping);
    CHECK(overlapping > 0);
    // A caster wholly outside the window reaches none of its pages.
    const Box3 outside = cube(point(corner->lowU - 40, middleV), 2.5);
    atlas->pageRange(0, outside, x0, x1, y0, y1);
    std::printf("page range: outside box x %d..%d y %d..%d\n", x0, x1, y0, y1);
    CHECK(x1 < x0 && y1 < y0);
    for (const shadows::AtlasPage& page : pages) CHECK(!atlas->overlaps(page, outside));
    // A level the atlas has not mapped, or does not have, has no page to reach.
    atlas->pageRange(1, boxes[1], x0, x1, y0, y1);
    CHECK(x1 < x0 && y1 < y0);
}

void virtualShadowPageJobs() {
    RestoreEnv gpuPages("TN_VSM_GPU_PAGES", "0");  // this case compares the legacy per-page plans
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    std::array<ShadowPageArm, 2> arms;
    for (ShadowPageArm& arm : arms) setupShadowPageArm(arm, context, false);
    // Twenty identical edits on both arms: the camera and the tracked caster move, so every frame rebuilds its
    // pages and the plan is never a repeat of the last. Arm 0 selects each page's casters from the whole draw list
    // (FS9's flat scan), arm 1 from the per-page index, so one dump comparison covers both arms of both levers.
    for (int frame = 0; frame < 20; ++frame) {
        for (ShadowPageArm& arm : arms) {
            arm.camera.position.set(0.25 * frame, 10, 4);
            arm.camera.lookAt(0, 0, 0);
            arm.camera.updateProjectionMatrix();
            for (Mesh* mover : arm.movers) mover->position.x = -3.0 + 0.3 * frame;
            arm.renderer->cutVirtualShadows();
        }
        waste::setDebugEnabled(true);
        flatShadowSelection() = true;
        const uint64_t flatBefore = waste::counters().shadowPageSelectionProbes.load();
        const uint64_t casterMapsBefore = waste::counters().shadowCasterMapProbes.load();
        JobPool::resetShared(0);
        const uint64_t callerRuns = JobPool::runs();
        arms[0].database.render(*arms[0].renderer, arms[0].scene, arms[0].camera);
        const bool callerStayed = JobPool::runs() == callerRuns;  // a pool with no workers selects on the caller
        const uint64_t flatProbes = waste::counters().shadowPageSelectionProbes.load() - flatBefore;
        flatShadowSelection() = false;
        const uint64_t indexedBefore = waste::counters().shadowPageSelectionProbes.load();
        JobPool::resetShared(3);
        const uint64_t pooledRuns = JobPool::runs();
        arms[1].database.render(*arms[1].renderer, arms[1].scene, arms[1].camera);
        const bool dispatched = JobPool::runs() > pooledRuns;
        const uint64_t indexedProbes = waste::counters().shadowPageSelectionProbes.load() - indexedBefore;
        // FS11: the caster bookkeeping is a flat record indexed by the draw's position, so neither render descends a
        // map of casters keyed by `DrawItem::key`. The two maps it replaced rebuilt from scratch every frame: two
        // descents per draw to rebuild the states, twice per draw again to judge a page's candidates, an insert per
        // caster into each tree. Both renders of the frame are inside this window, so any descent either path makes
        // is counted here.
        const uint64_t casterMapProbes = waste::counters().shadowCasterMapProbes.load() - casterMapsBefore;
        waste::setDebugEnabled(false);
        for (ShadowPageArm& arm : arms) registerShadowPageDraws(arm);
        const std::string serial = shadowPlanDump(*arms[0].renderer, arms[0]);
        const std::string pooled = shadowPlanDump(*arms[1].renderer, arms[1]);
        const std::size_t difference = shadowPlanDifference(serial, pooled);
        // The plan's own account of the work: the rows it kept, and the levels its granted pages belong to. A
        // selection that reads the whole draw list per page pays pages x casters probes; the index pays one entry
        // per caster per granted level plus the cells a caster straddles, which the selected casters already count:
        // a grouped row (FM8) draws its members as instances, so it counts each member a page selected.
        std::size_t rows = 0;
        std::set<int> grantedLevels;
        for (const Renderer::ShadowPlanRow& row : arms[1].renderer->shadowPlan()) {
            rows += std::max<std::size_t>(row.members.size(), 1);
            if (row.virtualLevel >= 0) grantedLevels.insert(row.virtualLevel);
        }
        const uint64_t draws = arms[0].database.drawn().size();
        const uint64_t bound =
            draws * std::max<std::size_t>(grantedLevels.size(), 1) + rows;  // never draws x pages
        std::printf("page jobs: frame %d, %zu items, %d shadow draws, %zu planned bytes, digest %016llx, dispatch %s, "
                    "plan %s, probes flat %llu indexed %llu (bound %llu, %zu row(s), %zu level(s)), caster map probes "
                    "%llu\n", frame,
                    arms[0].database.drawn().size(), arms[0].renderer->lastFrame().shadowDraws, serial.size(),
                    (unsigned long long)shadowPlanDigest(serial),
                    dispatched ? "yes" : "no", difference == std::string::npos ? "identical" : "DIFFER",
                    (unsigned long long)flatProbes, (unsigned long long)indexedProbes,
                    (unsigned long long)bound, rows, grantedLevels.size(), (unsigned long long)casterMapProbes);
        if (difference != std::string::npos) {
            const std::size_t line = std::size_t(std::count(serial.begin(), serial.begin() + std::min(difference, serial.size()), '\n'));
            const std::size_t from = difference > 48 ? difference - 48 : 0;
            std::printf("page jobs: first difference at byte %zu of line %zu\npage jobs: serial %s\npage jobs: pooled %s\n",
                        difference, line, shadowPlanWindow(serial, from).c_str(), shadowPlanWindow(pooled, from).c_str());
        }
        CHECK(!serial.empty());
        CHECK(callerStayed);
        CHECK(dispatched);
        CHECK(difference == std::string::npos);
        CHECK(flatProbes > 0 && indexedProbes > 0);
        CHECK(flatProbes > indexedProbes);  // the index is the flat scan's work minus the pairs no page can take
        CHECK(indexedProbes <= bound);      // and it never grows with the page count, which flatProbes does
        CHECK(casterMapProbes == 0);  // FS11: no map of casters is built, probed or scanned on a frame
    }
    // A small scene stays on the caller: a page or two of a handful of casters is no split.
    {
        Scene scene;
        PerspectiveCamera camera(50, 1, 0.1, 100);
        camera.position.set(0, 6, 8);
        camera.lookAt(0, 0, 0);
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(3, 8, 2);
        sun.setCastShadow(true);
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {16};
        atlas.mapSize = 256;
        atlas.pageTexels = 64;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(sun);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        std::vector<std::shared_ptr<Mesh>> meshes;
        for (int i = 0; i < 3; ++i) {
            auto mesh = std::make_shared<Mesh>(makeBoxGeometry(), material);
            mesh->position.set(double(i) - 1, 0.5, 0);
            mesh->setCastShadow(true);
            scene.add(*mesh);
            meshes.push_back(mesh);
        }
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(64, 64);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        database.batching = false;
        JobPool::resetShared(3);
        const uint64_t before = JobPool::runs();
        database.render(renderer, scene, camera);
        std::printf("page jobs: small scene, %zu draws, %d shadow draws, dispatch %s\n", renderer.shadowPlan().size(),
                    renderer.lastFrame().shadowDraws, JobPool::runs() > before ? "yes" : "no");
        CHECK(renderer.lastFrame().shadowDraws > 0);
        CHECK(JobPool::runs() == before);
    }
    // A malformed caster stops the frame on the caller, with the pooled selection in flight rather than a
    // terminated worker. Its node graph and alpha hash are what the shadow pass refuses.
    {
        ShadowPageArm malformed;
        setupShadowPageArm(malformed, context, true);
        JobPool::resetShared(3);
        const uint64_t before = JobPool::runs();
        std::string thrown;
        try {
            malformed.database.render(*malformed.renderer, malformed.scene, malformed.camera);
        } catch (const std::runtime_error& error) {
            thrown = error.what();
        }
        std::printf("page jobs: malformed caster threw `%s`, dispatched %s\n", thrown.c_str(),
                    JobPool::runs() > before ? "yes" : "no");
        CHECK(thrown.rfind("TN_NATIVE_SHADOW_ALPHA_UNSUPPORTED", 0) == 0);
        CHECK(JobPool::runs() > before);
    }
    shadowPageRangeCoversEveryOverlappingPage();
    JobPool::resetShared(0);
}

// FS11: the caster record is one flat vector per light, one entry per position in the frame's frozen draw list. It
// is reused between frames, so an unchanged draw list neither allocates nor moves it: the two maps it replaced were
// rebuilt every frame, a tree node allocated and freed per caster, and probed twice per draw to rebuild the states.
void casterRecordAllocatesPerFrame() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    ShadowPageArm arm;
    setupShadowPageArm(arm, context, false);
    JobPool::resetShared(0);
    arm.database.render(*arm.renderer, arm.scene, arm.camera);  // mints the group draws, and the record
    registerShadowPageDraws(arm);
    const std::size_t draws = arm.database.drawn().size();
    const auto& records = arm.renderer->casterRecords();
    std::printf("caster record: %zu recorded light(s), %zu draws\n", records.size(), draws);
    CHECK(!records.empty());
    if (records.empty()) return;
    const std::vector<Renderer::CasterRecord>& record = records.begin()->second;
    const Renderer::CasterRecord* const storage = record.data();
    const std::size_t capacity = record.capacity();
    std::size_t casters = 0;
    for (const Renderer::CasterRecord& entry : record) casters += entry.casts;
    CHECK(record.size() == draws);  // one entry per draw list position, and no others
    CHECK(casters > 0 && casters <= draws);  // it tells a caster from a receiver with a bool, not a map probe
    // The record assumes one key per caster: two draws sharing a key would have shared the two maps' last write.
    std::set<uint64_t> casterKeys;
    for (const DrawItem& item : arm.database.drawn()) if (item.castShadow) casterKeys.insert(item.key);
    CHECK(casterKeys.size() == casters);
    for (int frame = 0; frame < 3; ++frame) {
        arm.database.render(*arm.renderer, arm.scene, arm.camera);
        const auto& again = arm.renderer->casterRecords();
        CHECK(again.size() == records.size());
        const std::vector<Renderer::CasterRecord>& after = again.begin()->second;
        // The same storage every frame, sized to the draw list: a vector reused, never rebuilt.
        CHECK(after.size() == draws);
        CHECK(after.capacity() == capacity);
        CHECK(after.data() == storage);
    }
    std::printf("caster record: %zu draw(s), %zu caster(s), capacity %zu (%zu bytes), storage kept over 3 frames\n",
                draws, casters, capacity, capacity * sizeof(Renderer::CasterRecord));
    JobPool::resetShared(0);
}

// Two materials that differ only in their TSL texture(object) maps are one shader structure: as an Unreal material
// instance shares its parent's shader, they share one WGSL text and one pipeline, and each draw still samples its own
// map. tsl_call named each binding by its texture, so every map was a text of its own, and each text cost the browser a
// module parse (100 ms for Strata's 138 KB foliage fragment) and a pipeline compile the first time a turn met it.
void mapsShareOnePipeline() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear out: the bytes are the sampled values
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto plane = [](uint8_t red, uint8_t green, double x) {
        auto texture = std::make_shared<Texture>();
        texture->width() = texture->height() = 2;
        for (int i = 0; i < 4; ++i) texture->data().insert(texture->data().end(), {red, green, 0, 255});
        texture->needsUpdate();
        auto material = std::make_shared<Material>(MaterialType::Basic, true);
        material->rawNodeMaterial = true;
        // As tsl_call names a sampleable texture(object): by the texture's own identity.
        material->nodes.fragmentNode =
            g::objectTexture(texture, "nodeMapT" + std::to_string(texture->ident.value()), g::uv());
        auto mesh = std::make_shared<Mesh>(makePlaneGeometry(2, 2), material);
        mesh->position.set(x, 0, 0);
        return mesh;
    };
    const auto left = plane(255, 0, -1), right = plane(0, 255, 1);
    scene.add(*left);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(!read(renderer, events).empty());
    const uint64_t compiled = renderer.pipelines().compiles();
    const size_t layouts = renderer.layouts().pipelineLayouts();
    scene.add(*right);
    scene.updateMatrixWorld(true);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const std::vector<uint8_t> pixels = read(renderer, events);
    std::printf("maps share one pipeline: %llu compiled for the first map, %llu more for the second\n",
                (unsigned long long)compiled, (unsigned long long)(renderer.pipelines().compiles() - compiled));
    CHECK(renderer.pipelines().compiles() == compiled);  // the second map's draw compiled nothing
    // ...and built no shader: a streamed forest batch whose maps were its own spent 5-8 ms a program generating the WGSL
    // the first batch already had, 15-25 ms in one walk frame. Each draw still binds its own map (the pixels below).
    CHECK(renderer.equalProgramReuses() == 1);
    // ...on a browser too, where every layout creation is a new handle: Dawn native dedupes equal layouts by content,
    // so the pipeline above would match there even if each program interned a layout of its own.
    CHECK(renderer.layouts().pipelineLayouts() == layouts);
    CHECK(pixels.size() == 64 * 64 * 4);
    if (pixels.size() != 64 * 64 * 4) return;
    const auto at = [&](int x, int y) { return &pixels[(size_t(y) * 64 + size_t(x)) * 4]; };
    CHECK(at(16, 32)[0] > 200 && at(16, 32)[1] < 50);  // the left plane samples its red map
    CHECK(at(48, 32)[1] > 200 && at(48, 32)[0] < 50);  // the right plane its green one
    CHECK(renderer.diagnostics().empty());
}

// tsl_call names an unnamed uniform(value) and varying(node) by a process-wide serial, so one TSL function called once
// per streamed batch (core's worldLodMaterial: a part's inverse matrix) gave every batch its own WGSL text. Each text
// cost a module parse and a pipeline compile mid-walk (150-300 ms of Chrome GPU-process stall). As three's NodeBuilder
// numbers a build's uniforms from 0, equal structures now share one text and one pipeline; each draw binds its own value.
void serialUniformsShareOnePipeline() {
    namespace g = shader::graph;
    {
        // The canonical key numbers serial names across a material's slots: one uniform two slots share is not two.
        const auto u = [](int serial) { return g::uniform("nodeUniform" + std::to_string(serial), shader::Type::vec(4), {1, 0, 0, 1}); };
        const auto nodes = [](g::Node colour, g::Node opacity) {
            shader::MaterialNodes n;
            n.colorNode = colour;
            n.opacityNode = g::swizzle(opacity, "w");
            return n;
        };
        const auto shared = u(5), other = u(9);
        std::vector<std::string> a, b, c;
        const std::string sharedKey = nodes(shared, shared).canonicalKey(a);
        CHECK(sharedKey == nodes(other, other).canonicalKey(b));  // one function, two calls: one program
        CHECK(sharedKey != nodes(u(11), u(12)).canonicalKey(c));  // two uniforms where one stood: not the same program
        CHECK(a == std::vector<std::string>{"nodeUniform5"} && b == std::vector<std::string>{"nodeUniform9"});
        CHECK(nodes(shared, shared).key() != nodes(other, other).key());  // the own keys still bind each draw by name
    }
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto plane = [](double red, double green, int serial, double x) {
        auto material = std::make_shared<Material>(MaterialType::Basic, true);
        material->rawNodeMaterial = true;
        // As tsl_call names them: uniform(value) and varying(node), each by the next serial.
        const auto colour = g::uniform("nodeUniform" + std::to_string(serial), shader::Type::vec(4), {red, green, 0, 1});
        const auto uv = g::varying(g::uv(), "nodeVarying" + std::to_string(serial + 1));
        material->nodes.fragmentNode =
            g::select(g::greaterThanEqual(g::swizzle(uv, "x"), g::float_(-1.0)), colour, g::splat(g::float_(0.0), 4));
        auto mesh = std::make_shared<Mesh>(makePlaneGeometry(2, 2), material);
        mesh->position.set(x, 0, 0);
        return mesh;
    };
    const auto left = plane(1, 0, 264, -1), right = plane(0, 1, 270, 1);
    scene.add(*left);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(!read(renderer, events).empty());
    const uint64_t compiled = renderer.pipelines().compiles();
    scene.add(*right);
    scene.updateMatrixWorld(true);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    const std::vector<uint8_t> pixels = read(renderer, events);
    std::printf("serial uniforms share one pipeline: %llu compiled for the first batch, %llu more for the second\n",
                (unsigned long long)compiled, (unsigned long long)(renderer.pipelines().compiles() - compiled));
    CHECK(renderer.pipelines().compiles() == compiled);  // the second batch's draw compiled nothing
    CHECK(renderer.equalProgramReuses() == 1);             // ...and generated no WGSL: it copied the first's stages
    CHECK(pixels.size() == 64 * 64 * 4);
    if (pixels.size() != 64 * 64 * 4) return;
    const auto at = [&](int x, int y) { return &pixels[(size_t(y) * 64 + size_t(x)) * 4]; };
    CHECK(at(16, 32)[0] > 200 && at(16, 32)[1] < 50);  // the left plane binds its own red
    CHECK(at(48, 32)[1] > 200 && at(48, 32)[0] < 50);  // the right plane its own green
    CHECK(renderer.diagnostics().empty());
}

// A mirror's first frame draws with the programs the warm-up compiled: compileAsync covers each reflector's
// pass, seen or not, in the main renderer's own mirror renderer, so a throwaway compile database (core's
// warm-up through tnw_web_compile_async) still leaves them where the frame's mirror draws. Unreal precaches
// a primitive's PSOs for every mesh pass as it enters the scene (UE 5.8.3: Engine/Source/Runtime/Engine/
// Private/PSOPrecache.cpp:230); the Strata forest's lake first drew its mirror mid-turn, a 133 ms frame.
void mirrorProgramsPrecompiled() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    ReflectionScene s;
    {
        RenderDatabase compiling;
        compiling.shadowMapEnabled = true;
        CHECK(!compiling.compileAsync(renderer, s.scene, s.camera).empty());
    }
    Renderer& mirror = renderer.reflectionRenderer(s.reflector);
    const size_t precompiled = mirror.programCount();
    CHECK(precompiled > 0);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    database.render(renderer, s.scene, s.camera);
    CHECK(database.reflectionDatabase(s.reflector.get()) != nullptr);  // the mirror drew this frame
    CHECK(mirror.programCount() == precompiled);
    std::printf("mirror programs: %zu precompiled, %zu after its first frame\n", precompiled, mirror.programCount());
}

// FM3: a draw's four probes (perDrawFragment, perDrawVertex, readsViewport, readsPostTexture) are pure
// functions of its program's stage modules, and a texture resolves to the same GPU record until its
// version (or, for a render target, its view) moves. Before FM3 every draw of every pass of every frame
// rescanned the program's bindings and took a `renderTarget.lock()` per sampled texture; a steady frame
// now does neither, and the pixels do not move.
void programProbesAreResolvedOnce() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});  // linear out: the bytes are the sampled values
    OrthographicCamera camera(-3, 3, 3, -3, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 1};
    sun.position.set(1, 2, 3);
    sun.setCastShadow(true);  // the shadow passes read their own programs' probes too
    scene.add(sun);
    const auto image = [](uint8_t red, uint8_t green, uint8_t blue) {
        auto texture = std::make_shared<Texture>();
        texture->width() = texture->height() = 2;
        for (int i = 0; i < 4; ++i) texture->data().insert(texture->data().end(), {red, green, blue, 255});
        texture->needsUpdate();
        return texture;
    };
    // Twelve draws: four sampling a material `map`, four a TSL texture(object) node, four neither.
    std::vector<std::shared_ptr<Texture>> textures;
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int row = 0; row < 3; ++row)
        for (int col = 0; col < 4; ++col) {
            std::shared_ptr<Material> material;
            if (row == 0) {
                material = std::make_shared<Material>(MaterialType::Standard);
                textures.push_back(image(uint8_t(40 + col * 50), 120, 60));
                material->maps["map"] = textures.back();
            } else if (row == 1) {
                material = std::make_shared<Material>(MaterialType::Basic, true);
                material->rawNodeMaterial = true;
                textures.push_back(image(200, uint8_t(40 + col * 50), 60));
                // t_nodeMap<n>: a graph texture, so the vertex and fragment stages both bind per draw.
                material->nodes.fragmentNode =
                    g::objectTexture(textures.back(), "nodeMap" + std::to_string(row * 4 + col), g::uv());
            } else {
                material = std::make_shared<Material>(MaterialType::Standard);
                material->color.setRGB(0.2, 0.3, 0.7);
            }
            auto plane = std::make_shared<Mesh>(makePlaneGeometry(1, 1), material);
            plane->position.set((col - 1.5) * 1.2, (1 - row) * 1.2, 0);
            scene.add(*plane);
            meshes.push_back(plane);
        }
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] {
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        return read(renderer, events);
    };
    waste::setDebugEnabled(true);
    const std::vector<uint8_t> first = frame();
    CHECK(first.size() == 64 * 64 * 4);
    CHECK(renderer.programCount() >= 3);  // the three kinds of draw built their own programs
    const uint64_t probes = waste::counters().programProbeScans.load();
    CHECK(probes > 0);  // the first frame resolved the programs' probes at least once
    const uint64_t locks = waste::counters().textureTargetLocks.load();
    const std::vector<uint8_t> second = frame();
    const uint64_t scans = waste::counters().programProbeScans.load() - probes;
    const uint64_t taken = waste::counters().textureTargetLocks.load() - locks;
    std::printf("program probes: %llu to build the programs, %llu on a steady frame; render-target locks %llu, then %llu\n",
                (unsigned long long)probes, (unsigned long long)scans, (unsigned long long)locks,
                (unsigned long long)taken);
    CHECK(scans == 0);   // a steady frame scans no bindings
    CHECK(taken == 0);   // and takes no render-target lock
    CHECK(renderer.diagnostics().empty());
    // The per-draw arm resolves the same probes on every draw; its pixels must be byte-identical.
    const std::vector<uint8_t> third = frame();
    CHECK(second == third);  // steady: nothing temporal, so a frame repeats its bytes
    perDrawProbes() = true;
    const std::vector<uint8_t> perDraw = frame();
    perDrawProbes() = false;
    CHECK(perDraw.size() == first.size());
    CHECK(perDraw == first);
    // The branch the fast path skips stays live: a render target's texture is locked, and its view followed.
    const auto target = RenderTarget::make(16, 16, kTextureHalfFloatType);
    auto sampling = std::make_shared<Material>(MaterialType::Basic);
    sampling->maps["map"] = target->texture;
    auto sampled = std::make_shared<Mesh>(makePlaneGeometry(0.8, 0.8), sampling);
    sampled->position.set(0, 0, 1);
    scene.add(*sampled);
    meshes.push_back(sampled);
    scene.updateMatrixWorld(true);
    const uint64_t beforeTarget = waste::counters().textureTargetLocks.load();
    CHECK(frame().size() == first.size());
    const uint64_t targetLocks = waste::counters().textureTargetLocks.load() - beforeTarget;
    std::printf("program probes: %llu render-target locks for a texture that borrows a target's view\n",
                (unsigned long long)targetLocks);
    CHECK(targetLocks > 0);
    CHECK(renderer.diagnostics().empty());
    perDrawProbes() = false;
    waste::setDebugEnabled(false);
}

// A program first built behind the startup cover is precache progress, not a late build: the Wasm host turns
// deferUncompiledDraws(true) on when the presentation hold starts, before the cover reveals, so the deferred flag
// alone named every covered program late. Only a build after the reveal is counted.
void lateProgramBuildsOnlyAfterReveal() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    renderer.setPresentationRevealed(false);
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    auto covered = std::make_shared<Mesh>(makePlaneGeometry(1, 1), std::make_shared<Material>(MaterialType::Basic));
    covered->position.x = -1;
    scene.add(*covered);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(renderer.programCount() > 0);          // the covered draw built its program
    CHECK(renderer.lateProgramBuilds() == 0);    // and was not reported late
    renderer.setPresentationRevealed(true);
    auto after = std::make_shared<Mesh>(makePlaneGeometry(1, 1), std::make_shared<Material>(MaterialType::Lambert));
    after->position.x = 1;
    scene.add(*after);
    scene.updateMatrixWorld(true);
    // Capture the actual C streams, as the Wasm host routes them to different console methods.
#ifdef _WIN32
    const auto duplicate = ::_dup;
    const auto redirect = ::_dup2;
    const auto descriptor = ::_fileno;
    const auto closeDescriptor = ::_close;
#else
    const auto duplicate = ::dup;
    const auto redirect = ::dup2;
    const auto descriptor = ::fileno;
    const auto closeDescriptor = ::close;
#endif
    struct Capture {
        std::FILE* stream;
        std::unique_ptr<std::FILE, decltype(&std::fclose)> file{std::tmpfile(), std::fclose};
        int saved = -1;
        bool redirected = false;
    };
    Capture output{stdout};
    Capture errors{stderr};
    for (auto* capture : {&output, &errors}) {
        std::fflush(capture->stream);
        capture->saved = duplicate(descriptor(capture->stream));
        capture->redirected = capture->file && capture->saved >= 0 &&
            redirect(descriptor(capture->file.get()), descriptor(capture->stream)) >= 0;
    }
    const bool debugWasEnabled = waste::debugEnabled();
    waste::setDebugEnabled(true);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    waste::setDebugEnabled(debugWasEnabled);
    for (auto* capture : {&output, &errors}) {
        std::fflush(capture->stream);
        if (capture->redirected) {
            CHECK(redirect(capture->saved, descriptor(capture->stream)) >= 0);
        }
        if (capture->saved >= 0) closeDescriptor(capture->saved);
    }
    CHECK(output.redirected && errors.redirected);
    if (!output.redirected || !errors.redirected) return;
    const auto hasLateMarker = [](std::FILE* file) {
        std::rewind(file);
        char line[1024];
        while (std::fgets(line, sizeof(line), file)) {
            if (std::strncmp(line, "TN_PROGRAM_LATE ", 16) == 0) return true;
        }
        return false;
    };
    CHECK(hasLateMarker(output.file.get()));
    CHECK(!hasLateMarker(errors.file.get()));
    CHECK(renderer.lateProgramBuilds() == 1);    // the post-reveal build is the one late program
}

// PRD-965: the startup precache builds what the scene holds, not only what the start camera sees. A hidden mesh
// (shown later by the game) and every LOD level the start camera does not select build their programs inside
// compileAsync, so showing the mesh or moving the camera after the reveal builds none in the frame (Midway: 10
// TN_PROGRAM_LATE and 117-167 ms hitches). Unreal precaches a primitive's PSOs with no visibility test
// (UE 5.8.3: Engine/Source/Runtime/Engine/Private/Components/PrimitiveComponent.cpp:5407).
void precacheCoversHiddenObjectsAndEveryLodLevel() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    renderer.setPresentationRevealed(false);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto mesh = [](MaterialType type) {
        return std::make_shared<Mesh>(makePlaneGeometry(1, 1), std::make_shared<Material>(type));
    };
    auto shown = mesh(MaterialType::Basic);
    shown->position.x = -2;
    scene.add(*shown);
    auto hidden = mesh(MaterialType::Lambert);
    hidden->setVisible(false);
    scene.add(*hidden);
    LOD lod;
    lod.position.x = 2;
    auto near = mesh(MaterialType::Phong), middle = mesh(MaterialType::Standard), far = mesh(MaterialType::Physical);
    lod.addLevel(*near, 0).addLevel(*middle, 20).addLevel(*far, 40);
    scene.add(lod);
    // A streamed instance batch has capacity before the first resident enters its draw range.
    auto streamed = std::make_shared<InstancedMesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard), 1);
    streamed->count = 0;
    streamed->frustumCulled = false;
    scene.add(*streamed);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    CHECK(!database.compileAsync(renderer, scene, camera).empty());
    const auto precached = renderer.programCount();
    std::printf("precache: %zu program(s) before the reveal\n", static_cast<std::size_t>(precached));
    CHECK(hidden->visible() == false);  // the precache walked it without showing it
    // World cells also prewarm via a visible zero-count draw while loading.
    auto borrowed = std::make_shared<InstancedMesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic), 1);
    borrowed->frustumCulled = false;
    borrowed->count = 0;
    scene.add(*borrowed);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    borrowed->count = 1;
    renderer.setPresentationRevealed(true);
    // The game shows the hidden mesh, then the camera backs off through both coarser LOD levels.
    const auto precachedPipelines = renderer.pipelines().compiles();
    streamed->count = 1;
    hidden->setVisible(true);
    for (const double z : {5.0, 30.0, 60.0}) {
        camera.position.z = z;
        camera.updateMatrixWorld();
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
    }
    CHECK(far->visible());  // the last frame drew the coarsest level, so every level reached a draw
    std::printf("precache: %llu late program(s) after the reveal\n",
                static_cast<unsigned long long>(renderer.lateProgramBuilds()));
    CHECK(renderer.lateProgramBuilds() == 0);
    CHECK(renderer.pipelines().compiles() == precachedPipelines);
    CHECK(renderer.diagnostics().empty());
}

// PRD-965: after the reveal a first-use shadow caster compiles its depth pipeline off the frame. The main pass already
// defers an uncompiled pipeline (PipelineCache::getOrDefer); the shadow depth path called the blocking get, so the
// frame that showed a new caster paid the compile. Unreal skips a draw whose PSO is still precaching, in every mesh pass
// (UE 5.8.3: Engine/Source/Runtime/Renderer/Private/MeshPassProcessor.cpp:1291).
void shadowDepthPipelineDefersAfterReveal() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    renderer.deferUncompiledDraws(true);
    renderer.setPresentationRevealed(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 2};
    sun.position.set(2, 8, 1);
    sun.setCastShadow(true);
    scene.add(sun);
    auto white = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makeBoxGeometry(8, 0.2, 8), white};
    floor.position.y = -0.1;
    floor.setReceiveShadow(true);
    scene.add(floor);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const bool debugWasEnabled = waste::debugEnabled();
    waste::setDebugEnabled(true);
    const auto frame = [&] {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        renderer.poll();
        events.drain();
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    };
    // The floor's main pipeline lands behind deferral; no shadow pipeline exists yet, as nothing casts.
    for (int i = 0; i < 400; ++i) {
        const uint64_t deferred = waste::counters().pipelineDeferredDraws.load();
        frame();
        if (i > 0 && waste::counters().pipelineDeferredDraws.load() == deferred) break;
    }
    // A caster that shares the floor's material (so its main pipeline is cached) appears after the reveal.
    Mesh box{makeBoxGeometry(0.6, 0.6, 0.6), white};
    box.position.set(0, 1, 0);
    box.setCastShadow(true);
    scene.add(box);
    const uint64_t syncBefore = waste::counters().pipelineSyncCreates.load();
    frame();
    const uint64_t syncCreates = waste::counters().pipelineSyncCreates.load() - syncBefore;
    const uint64_t firstShadowDraws = renderer.lastFrame().shadowDraws;
    std::printf("shadow defer: first caster frame %llu sync pipeline create(s), %llu shadow draw(s)\n",
                (unsigned long long)syncCreates, (unsigned long long)firstShadowDraws);
    CHECK(syncCreates == 0);       // the depth pipeline compiles off the frame
    CHECK(firstShadowDraws == 0);  // and the caster skips its one shadow draw until it lands
    uint64_t landed = 0;
    for (int i = 0; i < 400 && landed == 0; ++i) {
        frame();
        landed = renderer.lastFrame().shadowDraws;
    }
    waste::setDebugEnabled(debugWasEnabled);
    CHECK(landed > 0);  // the shadow draw returns once the pipeline is ready (the cached map redrew)
    CHECK(renderer.diagnostics().empty());
}

// A warm-up shows the whole scene for one frame behind the cover. A draw that waits for its pipeline there still loads
// its textures: without that they all loaded later, in the first played frame that showed the object (70 to 125 ms).
void deferredDrawStillLoadsItsTextures() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    renderer.deferUncompiledDraws(true);
    PerspectiveCamera camera(50, 1, 0.1, 20);
    camera.position.set(0, 0, 4);
    Scene scene;
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 256;
    map->data().assign(256 * 256 * 4, 200);
    map->needsUpdate();
    auto material = std::make_shared<Material>(MaterialType::Basic);
    material->maps["map"] = map;
    Mesh box{makeBoxGeometry(1, 1, 1), material};
    scene.add(box);
    RenderDatabase database;
    const bool debugWasEnabled = waste::debugEnabled();
    waste::setDebugEnabled(true);
    const uint64_t deferredBefore = waste::counters().pipelineDeferredDraws.load(), bytesBefore = renderer.textureUploadBytes();
    scene.updateMatrixWorld(true);
    database.render(renderer, scene, camera);
    const uint64_t deferred = waste::counters().pipelineDeferredDraws.load() - deferredBefore;
    const uint64_t bytes = renderer.textureUploadBytes() - bytesBefore;
    waste::setDebugEnabled(debugWasEnabled);
    std::printf("deferred draw: %llu deferred, %llu texture bytes\n", (unsigned long long)deferred, (unsigned long long)bytes);
    CHECK(deferred > 0);
    CHECK(bytes >= 256 * 256 * 4);
    CHECK(renderer.diagnostics().empty());
}

// PRD-965: a virtual shadow map keeps its static pages, so a caster whose depth pipeline is still compiling would
// stay missing from them after the pipeline lands. The skipped draw invalidates the caster's bounds, so the pages
// redraw with it. The box's double-sided depth pipeline is new, the floor's front-sided one is not.
void virtualShadowCasterReturnsAfterItsPipelineLands() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 96);
    renderer.deferUncompiledDraws(true);
    renderer.setPresentationRevealed(true);
    OrthographicCamera camera(-2, 2, 2, -2, 0.1, 20);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 3};
    sun.position.set(3, 3, 0);
    sun.setCastShadow(true);
    sun.shadow.camera->setLayerMask(double((1 << 0) | (1 << 2)));
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {8}; atlas.mapSize = 512; atlas.pageTexels = 128;
    atlas.lightDistance = 20; atlas.depthRange = 40;
    sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    scene.add(sun);
    Mesh floor{makeBoxGeometry(6, 0.2, 6), std::make_shared<Material>(MaterialType::Standard)};
    floor.position.y = -0.1;
    floor.setCastShadow(true);
    floor.setReceiveShadow(true);
    scene.add(floor);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const bool debugWasEnabled = waste::debugEnabled();
    waste::setDebugEnabled(true);
    const auto frame = [&] {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        renderer.poll();
        events.drain();
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    };
    // Frames until a frame defers nothing: every pipeline the scene needs has landed.
    const auto settle = [&] {
        for (int i = 0; i < 400; ++i) {
            const uint64_t deferred = waste::counters().pipelineDeferredDraws.load();
            frame();
            if (i > 0 && waste::counters().pipelineDeferredDraws.load() == deferred) return;
        }
        CHECK(false);
    };
    const auto litness = [&] {
        for (int i = 0; i < 3; ++i) frame();
        std::vector<uint8_t> pixels;
        bool read = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
            if (status == GpuStatus::Ok) pixels = std::move(px);
            read = true;
        });
        for (int i = 0; i < 5000 && !read; ++i) {
            renderer.poll();
            events.drain();
            if (!read) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pixels.size() == size_t{96} * 96 * 4);
        double sum = 0;
        int count = 0;
        for (int y = 40; y < 56; ++y)  // the floor at x -0.5 .. 0.3, z -0.3 .. 0.3, where the box's shadow falls
            for (int x = 36; x < 55; ++x, ++count) sum += pixels[(size_t(y) * 96 + size_t(x)) * 4];
        return pixels.size() == size_t{96} * 96 * 4 ? sum / count : 0.0;
    };
    settle();
    const double open = litness();
    // The box is on layer 2, out of the camera's view: only its shadow reaches the pixels.
    auto material = std::make_shared<Material>(MaterialType::Standard);
    material->side = Side::Double;
    Mesh box{makeBoxGeometry(1, 2, 1), material};
    box.position.set(1.5, 1, 0);
    box.setCastShadow(true);
    box.setLayer(2);
    scene.add(box);
    const uint64_t deferredBefore = waste::counters().pipelineDeferredDraws.load();
    frame();
    const uint64_t deferredDraws = waste::counters().pipelineDeferredDraws.load() - deferredBefore;
    settle();
    const double shadowed = litness();
    waste::setDebugEnabled(debugWasEnabled);
    std::printf("virtual shadow defer: %llu deferred draw(s) in the caster's first frame; floor %.1f lit, %.1f with the caster\n",
                (unsigned long long)deferredDraws, open, shadowed);
    CHECK(open > 32);
    CHECK(deferredDraws > 0);          // the caster's depth pipeline was deferred
    CHECK(shadowed < open * 0.6);      // and its static pages redrew with it once the pipeline landed
    CHECK(renderer.diagnostics().empty());
}

// PRD-965: after the reveal the engine precaches what the scene holds hidden, so a game that warms only the subtrees it
// names (Midway: the floatplane scouts, in the scene from load and hidden until their launch) builds no program in the
// frame that first shows them. Midway logged 9 TN_PROGRAM_LATE 2.7 to 4.2 s after play began. Unreal precaches a primitive
// when it registers, with no visibility test (UE 5.8.3: Engine/Source/Runtime/Engine/Private/Components/PrimitiveComponent.cpp:5407).
void idlePrecacheCoversHiddenObjects() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto mesh = [](MaterialType type, Side side = Side::Front) {
        auto material = std::make_shared<Material>(type);
        material->side = side;
        return std::make_shared<Mesh>(makePlaneGeometry(1, 1), material);
    };
    auto shown = mesh(MaterialType::Basic);
    shown->position.x = -2;
    scene.add(*shown);
    auto batch = std::make_shared<InstancedMesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic), 8);
    batch->frustumCulled = false;
    scene.add(*batch);
    auto hidden = mesh(MaterialType::Phong);
    hidden->setVisible(false);
    scene.add(*hidden);
    Group squadron;  // a hidden group: its meshes are one unit (or, past the unit size, several)
    squadron.setVisible(false);
    auto lamb = mesh(MaterialType::Lambert, Side::Double), standard = mesh(MaterialType::Standard, Side::Back);
    squadron.add(*lamb);
    squadron.add(*standard);
    scene.add(squadron);
    scene.updateMatrixWorld(true);
    RenderDatabase database;
    const auto frames = [&](int count) {
        for (int i = 0; i < count; ++i) {
            scene.updateMatrixWorld(true);
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            renderer.poll();
            events.drain();
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
    };
    frames(30);
    const auto warmPrograms = renderer.programCount();
    batch->count = 0;
    batch->setVisible(false);
    Group nextCell;
    scene.add(nextCell);  // Streaming a cell triggers a fresh hidden-root scan.
    renderer.setPresentationRevealed(true);
    frames(10);
    CHECK(renderer.programCount() == warmPrograms);
    // An object that joins after the reveal, hidden, is covered as well.
    auto joined = mesh(MaterialType::Physical);
    joined->setVisible(false);
    scene.add(*joined);
    frames(30);
    const auto lateBefore = renderer.lateProgramBuilds();
    CHECK(hidden->visible() == false && squadron.visible() == false && joined->visible() == false);  // precache shows nothing
    hidden->setVisible(true);
    squadron.setVisible(true);
    joined->setVisible(true);
    frames(10);
    std::printf("idle precache: %llu late program(s) when the hidden objects show\n",
                static_cast<unsigned long long>(renderer.lateProgramBuilds() - lateBefore));
    CHECK(renderer.lateProgramBuilds() == lateBefore);
    CHECK(renderer.diagnostics().empty());
}

// The hidden precache scanned the scene again in every frame that had work left, and walked all of it once per hidden object
// to find the lights: two objects filled the 2 ms budget of a battle, for many seconds after each streamed cell.
void hiddenPrecacheVisitsWhatItCompiles() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    AmbientLight ambient;
    scene.add(ambient);
    std::vector<std::shared_ptr<Group>> filler;
    for (int i = 0; i < 500; ++i) {
        filler.push_back(std::make_shared<Group>());
        scene.add(*filler.back());
    }
    constexpr int kHidden = 800;
    const auto geometry = makePlaneGeometry(1, 1);
    std::vector<std::shared_ptr<Mesh>> hidden;
    for (int i = 0; i < kHidden; ++i) {
        hidden.push_back(std::make_shared<Mesh>(geometry, std::make_shared<Material>(MaterialType::Lambert)));
        hidden.back()->setVisible(false);
        scene.add(*hidden.back());
    }
    RenderDatabase database;
    int frames = 0;
    do {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        renderer.poll();
        events.drain();
    } while (++frames < 2000 && database.hiddenPending() > 0);
    std::printf("hidden precache: %d objects in %d frame(s), %llu scan(s), %llu node(s) visited\n", kHidden, frames,
                static_cast<unsigned long long>(database.hiddenScans()), static_cast<unsigned long long>(database.hiddenVisits()));
    CHECK(database.hiddenPending() == 0);
    CHECK(frames > 1);  // the budget split the work, so a scan per frame would show
    CHECK(database.hiddenScans() == 1);
    CHECK(database.hiddenVisits() == kHidden);
    const auto programs = renderer.programCount();
    const auto late = renderer.lateProgramBuilds();
    renderer.setPresentationRevealed(true);
    hidden.front()->setVisible(true);
    for (int i = 0; i < 5; ++i) {
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        renderer.poll();
        events.drain();
    }
    CHECK(renderer.programCount() == programs);  // compiled under the scene's light, so its first draw finds it
    CHECK(renderer.lateProgramBuilds() == late);
    CHECK(renderer.diagnostics().empty());
}

// A LOD set keeps one child per partition and level, and the ones without an instance stay visible with a count of 0. After the
// reveal such a set costs no cull, record or draw item from its second empty render on, and draws in the frame that fills it.
void emptyInstancedSetsAreNotProjected() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Basic);
    std::vector<std::shared_ptr<InstancedMesh>> levels;
    for (int i = 0; i < 40; ++i) {
        levels.push_back(std::make_shared<InstancedMesh>(geometry, material, 4));
        scene.add(*levels.back());
    }
    RenderDatabase database;
    const auto measures = [&](int frames) {
        const uint64_t before = database.sphereMeasures();
        for (int i = 0; i < frames; ++i) {
            scene.updateMatrixWorld(true);
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            renderer.poll();
            events.drain();
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
        return database.sphereMeasures() - before;
    };
    measures(30);
    CHECK(renderer.lastFrame().draws == 40 + 1);  // and the output pass
    renderer.setPresentationRevealed(true);
    for (std::size_t i = 1; i < levels.size(); ++i) levels[i]->count = 0;
    CHECK(measures(1) == 40);  // the render that sees them empty
    CHECK(renderer.lastFrame().draws == 1 + 1);
    CHECK(measures(10) == 10);  // then only the filled one
    levels[7]->count = 4;
    CHECK(measures(1) == 2);
    CHECK(renderer.lastFrame().draws == 2 + 1);  // drawn in the frame that fills it
    levels[7]->count = 0;
    CHECK(measures(1) == 2);
    CHECK(measures(1) == 1);
    CHECK(renderer.lastFrame().draws == 1 + 1);
    CHECK(renderer.diagnostics().empty());
}

// PRD-994: a batch whose count falls to one instance keeps the program and pipeline it drew with at eight. The cull
// variant was chosen by count, so the 2 km Strata stream built late pipelines for single-instance LOD batches
// (boulder:1, poppy:2) whose culled variant the prewarm had compiled.
void singleInstanceBatchKeepsItsCulledPipeline() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    auto batch = std::make_shared<InstancedMesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic), 8);
    scene.add(*batch);
    RenderDatabase database;
    const auto frames = [&](int count) {
        for (int i = 0; i < count; ++i) {
            scene.updateMatrixWorld(true);
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            renderer.poll();
            events.drain();
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
    };
    frames(30);
    renderer.setPresentationRevealed(true);
    const auto late = renderer.lateProgramBuilds();
    const auto compiles = renderer.pipelines().compiles();
    batch->count = 1;
    frames(10);
    std::printf("single instance: %llu late program(s), %llu new pipeline(s)\n",
                static_cast<unsigned long long>(renderer.lateProgramBuilds() - late),
                static_cast<unsigned long long>(renderer.pipelines().compiles() - compiles));
    CHECK(renderer.lateProgramBuilds() == late);
    CHECK(renderer.pipelines().compiles() == compiles);
    CHECK(renderer.diagnostics().empty());
}

// FM1 review: the material half of a draw is held while its signature and geometry revision hold, so two
// writes that move neither must still reach the pixels. (1) A normalized byte colour attribute reaches the
// draw as a converted float copy, and `setNeedsUpdate` replaces that copy without a geometry revision.
// (2) An onBeforeRender callback writes the material after refresh() signed it, so a game that puts the
// material back once the callback is gone matches the stale signature.
void drawRefreshGuardHoles() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 48);
    const size_t center = (24 * 64 + 32) * 4;
    {
        LitScene s;
        s.material->color.setRGB(1, 1, 1);
        s.material->vertexColors = true;
        const uint64_t count = s.geometry->attributes.at("position")->count();
        std::vector<double> red;
        for (uint64_t i = 0; i < count; ++i) red.insert(red.end(), {255, 0, 0});
        s.geometry->setAttribute("color", BufferAttribute::fromDoubles(Scalar::U8, red, 3, true));
        RenderDatabase database;
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        const std::vector<uint8_t> before = read(renderer, events);
        auto color = s.geometry->attributes.at("color");
        for (uint64_t i = 0; i < count; ++i) {
            color->setComponent(i, 0, 0);
            color->setComponent(i, 2, 1);
        }
        color->setNeedsUpdate();
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        const std::vector<uint8_t> after = read(renderer, events);
        std::printf("converted colour: centre red %d -> %d, blue %d -> %d\n", before[center], after[center],
                    before[center + 2], after[center + 2]);
        CHECK(before.size() == 64 * 48 * 4 && after.size() == before.size());
        CHECK(before[center] > 40 && before[center] > before[center + 2]);
        CHECK(after[center] * 3 < before[center]);  // the repainted bytes reached the draw
    }
    {
        LitScene s;
        s.material->color.setRGB(0.9, 0.2, 0.1);
        RenderDatabase database;
        s.mesh.onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
            [&](const RenderCallbackArgs&, std::string&) {
                s.material->color.setRGB(0.1, 0.2, 0.9);
                return true;
            });
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        const std::vector<uint8_t> blue = read(renderer, events);
        s.mesh.onBeforeRender = nullptr;
        s.material->color.setRGB(0.9, 0.2, 0.1);  // the signature refresh() took before the callback
        database.render(renderer, s.scene, s.camera, {0, 0, 0, 1});
        const std::vector<uint8_t> red = read(renderer, events);
        std::printf("callback colour: centre r/b %d/%d -> %d/%d\n", blue[center], blue[center + 2], red[center],
                    red[center + 2]);
        CHECK(blue.size() == 64 * 48 * 4 && blue[center + 2] > blue[center]);
        CHECK(red.size() == blue.size() && red[center] > red[center + 2]);  // the game's colour, not the callback's
    }
}

// TR1b: an instanced draw whose stores did not move since the GPU got its bytes is left alone: the plan neither copies its
// floats into `instances` nor compares them, so a static forest costs nothing per frame. Any write to its matrices or
// colours, a change of count, or a new place for it, copies it again.
void staticInstancesAreNotRecopied() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    constexpr uint32_t countA = 300, countB = 200;
    const auto instanced = [&](uint32_t count, double roughness, double x) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->roughness = roughness;
        auto mesh = std::make_shared<InstancedMesh>(makeBoxGeometry(), material, count);
        mesh->count = count;
        mesh->frustumCulled = false;
        mesh->position.set(x, 0, 0);
        for (uint32_t i = 0; i < count; ++i) {
            Matrix4 placement;
            placement.makeTranslation(double(i % 20) * 0.2, double(i / 20) * 0.2, 0);
            mesh->setMatrixAt(i, placement);
        }
        mesh->instanceMatrix->setNeedsUpdate();
        scene.add(*mesh);
        return mesh;
    };
    const auto a = instanced(countA, 0.6, -4);
    const auto b = instanced(countB, 0.3, 4);
    DirectionalLight light{Color().setHex(0xffffff), 3};
    light.position.set(3, 5, 8);
    scene.add(light);
    RenderDatabase database;
    struct Frame { uint32_t copies; uint64_t sent; };
    const auto frame = [&](double x) {
        camera.position.set(x, 0, 12);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const Frame result{renderer.lastFrame().instanceCopies, renderer.gpu().queueWriteBytes() - before};
        renderer.poll();
        events.drain();
        return result;
    };
    const Frame first = frame(-12);
    for (int warm = 0; warm < 3; ++warm) frame(-12);
    const Frame still = frame(-12);
    const Frame turned = frame(12);  // the draws swap order; each keeps its place and its bytes
    frame(-12);
    std::printf("static instances: first copies %u, still copies %u (%llu B), turned copies %u (%llu B)\n", first.copies,
                still.copies, static_cast<unsigned long long>(still.sent), turned.copies,
                static_cast<unsigned long long>(turned.sent));
    CHECK(first.copies == 2);
    CHECK(still.copies == 0);
    CHECK(turned.copies == 0);
    // A matrix written and flagged copies that draw alone, and its new bytes reach the GPU.
    Matrix4 moved;
    moved.makeTranslation(9, 9, 0);
    a->setMatrixAt(7, moved);
    a->instanceMatrix->setNeedsUpdate();
    const Frame edited = frame(-12);
    CHECK(edited.copies == 1);
    CHECK(edited.sent > still.sent);
    CHECK(frame(-12).copies == 0);
    // A colour write, a count change and a hidden-then-shown draw each copy exactly what they touched.
    b->setColorAt(3, Color().setHex(0xff0000));
    b->instanceColor->setNeedsUpdate();
    CHECK(frame(-12).copies == 1);
    CHECK(frame(-12).copies == 0);
    a->count = 100;
    CHECK(frame(-12).copies == 1);
    CHECK(frame(-12).copies == 0);
    a->count = countA;
    CHECK(frame(-12).copies == 1);  // grown back: its stamp holds another count
    CHECK(frame(-12).copies == 0);
}

// A bone draws nothing, and neither does a chain of bones below it: projection stops at the first bone of a chain
// that holds only bones, as Unreal keeps a skeleton's bones in its mesh component instead of the scene (PRD-878). A
// mesh or a light a bone holds is still found, the frame it is attached, and gone the frame it leaves.
void boneChainsAreNotProjected() {
    Scene scene;
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto armature = std::make_shared<Object3D>();
    auto rig = std::make_shared<SkinnedMesh>(geometry, material);
    rig->frustumCulled = false;
    armature->add(*rig);
    std::vector<std::shared_ptr<Bone>> bones;
    for (int i = 0; i < 32; ++i) {
        auto bone = std::make_shared<Bone>();
        bone->position.y = 0.1;
        (bones.empty() ? *armature : static_cast<Object3D&>(*bones.back())).add(*bone);
        bones.push_back(bone);
    }
    scene.add(*armature);
    scene.updateMatrixWorld(true);
    rig->bind(std::make_shared<Skeleton>(bones));
    PerspectiveCamera camera;
    camera.position.set(0, 1, 10);
    camera.lookAt(0, 1, 0);
    RenderDatabase database;
    LightState lights;
    const auto frame = [&](std::size_t draws) {
        const uint64_t before = database.projectVisits();
        CHECK(database.prepare(scene, camera, lights).size() == draws);
        return database.projectVisits() - before;
    };
    frame(1);
    const uint64_t visits = frame(1);
    std::printf("bone chain: %llu projection visits\n", static_cast<unsigned long long>(visits));
    CHECK(visits == 4);  // the scene, the armature, the rig and the chain's first bone; never the 31 bones below it
    auto held = std::make_shared<Mesh>(makeBoxGeometry(), material);
    held->frustumCulled = false;
    bones.back()->add(*held);
    frame(2);
    frame(2);
    bones.back()->remove(*held);
    frame(1);
    CHECK(frame(1) == 4);
    PointLight lamp;
    bones[5]->add(lamp);
    frame(1);
    CHECK(lights.direct.size() == 1);
    bones[5]->remove(lamp);
    frame(1);
    CHECK(lights.direct.empty());
}

// core's AutoBatch draws a town's meshes in one merge and keeps the sources in the scene, hidden: a settled frame
// asks the merge and never the sources, and a source given back, added or removed is found on the next frame.
void mergedSourcesAreNotProjected() {
    Scene scene;
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto geometry = makeBoxGeometry();
    auto town = std::make_shared<Group>();
    scene.add(*town);
    std::vector<std::shared_ptr<Mesh>> meshes;
    const auto place = [&] {
        meshes.push_back(std::make_shared<Mesh>(geometry, material));
        meshes.back()->frustumCulled = false;
        town->add(*meshes.back());
    };
    for (int i = 0; i < 200; ++i) place();
    for (int i = 0; i < 199; ++i) meshes[i]->setBatchHidden(true);  // the last one is the merge
    PerspectiveCamera camera;
    camera.position.set(0, 1, 10);
    RenderDatabase database;
    LightState lights;
    const auto frame = [&](std::size_t draws) {
        const uint64_t before = database.projectVisits();
        CHECK(database.prepare(scene, camera, lights).size() == draws);
        return database.projectVisits() - before;
    };
    frame(1);
    CHECK(frame(1) == 3);  // the scene, the town and the merge
    meshes[5]->setBatchHidden(false);
    CHECK(frame(2) == 4);
    meshes[5]->setVisible(false);  // the game's own flag is read every frame
    CHECK(frame(1) == 4);
    meshes[5]->setVisible(true);
    CHECK(frame(2) == 4);
    place();
    CHECK(frame(3) == 5);
    town->remove(*meshes[199]);
    CHECK(frame(2) == 4);
    auto other = std::make_shared<Group>();  // a branch moved out with its meshes, and back
    scene.add(*other);
    other->add(*meshes[5]);
    CHECK(frame(2) == 5);
    town->add(*meshes[5]);
    CHECK(frame(2) == 5);
    // The list is public C++, so a slot may change hands with no version to say so.
    auto replacement = std::make_shared<Mesh>(geometry, material);
    replacement->frustumCulled = false;
    meshes[7]->parent = nullptr;
    *std::find(town->children.begin(), town->children.end(), meshes[7].get()) = replacement.get();
    replacement->parent = town.get();
    CHECK(frame(3) == 6);
    replacement->setBatchHidden(true);
    CHECK(frame(2) == 5);
    // A flag that moves while the frame is being prepared counts in that frame.
    struct Hooked : PerspectiveCamera {
        Mesh* give = nullptr;
        void updateMatrixWorld(bool force) override {
            if (give) give->setBatchHidden(false);
            PerspectiveCamera::updateMatrixWorld(force);
        }
    } hooked;
    hooked.position.set(0, 1, 10);
    CHECK(database.prepare(scene, hooked, lights).size() == 2);
    hooked.give = replacement.get();
    CHECK(database.prepare(scene, hooked, lights).size() == 3);
    replacement->setBatchHidden(true);
    for (int i = 0; i < 300; ++i) frame(2);  // past the periodic drop of the kept lists
    CHECK(frame(2) == 5);
}

// A palette batch takes its members out of the frame's draws in place: the draws before the first member keep their
// place and the list keeps its storage, where a second list once took a 1.4 KB copy of every draw (PRD-878).
void batchCompactsInPlace() {
    Scene scene;
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto glass = std::make_shared<Material>(MaterialType::Standard);
    glass->transparent = true;
    auto pane = std::make_shared<Mesh>(makeBoxGeometry(), glass);
    pane->frustumCulled = false;
    scene.add(*pane);
    auto geometry = makeBoxGeometry();
    const auto vertices = geometry->attributes.at("position")->count();
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    std::vector<std::shared_ptr<Object3D>> held;
    for (int i = 0; i < 8; ++i) {
        auto root = std::make_shared<Object3D>();
        auto rig = std::make_shared<SkinnedMesh>(geometry, material);
        auto bone = std::make_shared<Bone>();
        rig->frustumCulled = false;
        root->add(*rig);
        root->add(*bone);
        root->position.x = i * 2;
        scene.add(*root);
        root->updateMatrixWorld(true);
        rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
        held.insert(held.end(), {root, rig, bone});
    }
    PerspectiveCamera camera;
    camera.position.set(8, 4, 30);
    camera.lookAt(8, 0, 0);
    RenderDatabase database;
    LightState lights;
    const DrawItem* storage = nullptr;
    for (int frame = 0; frame < 3; ++frame) {
        const auto& draws = database.prepare(scene, camera, lights);
        CHECK(draws.size() == 2);
        if (draws.size() != 2) return;
        CHECK(draws[0].key == pane->id());
        CHECK(draws[1].instanceCount == 8 && draws[1].boneStride == 1);
        if (frame == 2) CHECK(draws.data() == storage);
        storage = draws.data();
    }
}

// A shadow row keeps its depth program while the draw's variant stamp holds: a material change after it moves the
// stamp, so the row picks the masked program on the next frame.
void shadowRowFollowsMaterialChange() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    Scene scene;
    PerspectiveCamera camera{70, 1, 0.1, 200};
    camera.position.set(0, 10, 4);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    DirectionalLight sun{Color(1, 1, 1), 3};
    sun.position.set(3, 8, 2);
    sun.setCastShadow(true);
    sun.shadow.camera->setLayerMask(double(uint32_t{1} | (uint32_t{1} << 28)));  // the shadow sees layer 28
    scene.add(sun);
    auto ground = std::make_shared<Mesh>(makeBoxGeometry(20, 0.2, 20), std::make_shared<Material>(MaterialType::Standard));
    ground->setReceiveShadow(true);
    scene.add(*ground);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto caster = std::make_shared<Mesh>(makeBoxGeometry(1.5, 1.5, 1.5), material);
    caster->position.set(0, 1, 0);
    caster->setCastShadow(true);
    caster->setLayer(28);  // shadow only: the main pass never resolves its variant
    scene.add(*caster);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto rowCache = [&]() -> const DrawCache* {
        for (const DrawItem& item : database.drawn())
            if (item.key == caster->id() && item.castShadow) return item.cache;
        return nullptr;
    };
    for (int frame = 0; frame < 2; ++frame) database.render(renderer, scene, camera);
    const DrawCache* cache = rowCache();
    CHECK(cache && cache->depth.program && !cache->depth.masked);
    if (!cache) return;
    const void* unmasked = cache->depth.program;
    material->alphaTest = 0.5;  // three's plain write: no version bump
    database.render(renderer, scene, camera);
    cache = rowCache();
    CHECK(cache && cache->depth.masked && cache->depth.program != unmasked);
}

// The same row, moved by an onBeforeRender callback instead of the game thread: the callback writes alphaTest after
// refresh() signed the draw, and prepare() re-reads the material into the draw for it. The draw's stamp is the key
// that row's cached depth program hangs on, so it must move with the rewrite: a frame whose material the callback
// changed is a frame the row re-resolves, never one that serves the program signed for the old value.
void shadowRowFollowsOnBeforeRender() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    Scene scene;
    PerspectiveCamera camera{70, 1, 0.1, 200};
    camera.position.set(0, 10, 4);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    DirectionalLight sun{Color(1, 1, 1), 3};
    sun.position.set(3, 8, 2);
    sun.setCastShadow(true);
    sun.shadow.camera->setLayerMask(double(uint32_t{1} | (uint32_t{1} << 28)));  // the shadow sees layer 28
    scene.add(sun);
    auto ground = std::make_shared<Mesh>(makeBoxGeometry(20, 0.2, 20), std::make_shared<Material>(MaterialType::Standard));
    ground->setReceiveShadow(true);
    scene.add(*ground);
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto caster = std::make_shared<Mesh>(makeBoxGeometry(1.5, 1.5, 1.5), material);
    caster->position.set(0, 1, 0);
    caster->setCastShadow(true);  // on the camera's layer: onBeforeRender runs for a main-pass draw only
    scene.add(*caster);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto rowOf = [&]() -> const DrawItem* {
        for (const DrawItem& item : database.drawn())
            if (item.key == caster->id() && item.castShadow) return &item;
        return nullptr;
    };
    for (int frame = 0; frame < 2; ++frame) database.render(renderer, scene, camera);
    const DrawItem* row = rowOf();
    CHECK(row && row->cache->depth.program && !row->cache->depth.masked);
    if (!row) return;
    const uint64_t signedStamp = row->variantStamp;
    const void* unmasked = row->cache->depth.program;
    caster->onBeforeRender = std::make_shared<const std::function<bool(const RenderCallbackArgs&, std::string&)>>(
        [material](const RenderCallbackArgs&, std::string&) {
            material->alphaTest = 0.5;  // three's plain write: no version bump
            return true;
        });
    database.render(renderer, scene, camera);  // the frame the callback cut the caster
    row = rowOf();
    // refresh() held the material half (the callback had not run yet when it signed) and prepare() then rewrote the
    // draw from the material: the stamp has to move with that write, or the row keeps the program it signed.
    CHECK(row && row->variantStamp != signedStamp);
    CHECK(row && row->cache->depth.masked && row->cache->depth.program != unmasked);
}

// PRD-526 follow-up: a deleted skin attribute is seen. The record holds its rig's skinIndex/skinWeight for the
// geometry revision, so the frame after deleteAttribute reads no weights, and the rig draws undeformed.
void skinAttributeDeleteIsSeen() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 180);
    player::SkinnedCrowd crowd;
    RenderDatabase database;
    database.batching = false;
    crowd.update(0.6);  // a bent pose: the rigs' deformation is what the deleted attribute drove
    database.render(renderer, crowd.scene(), crowd.camera());
    const auto posed = read(renderer, events);
    auto* walker = static_cast<SkinnedMesh*>(crowd.scene().getObjectByName("walker-0"));
    const auto row = [&]() -> const DrawItem* {
        for (const DrawItem& item : database.drawn())
            if (item.key == walker->id() && item.mainPass) return &item;
        return nullptr;
    };
    const DrawItem* drawn = row();
    CHECK(drawn && drawn->skinWeights && drawn->skinIndices);
    if (!drawn) return;
    const BufferStore* weights = drawn->skinWeights;
    walker->geometry->deleteAttribute("skinWeight");
    database.render(renderer, crowd.scene(), crowd.camera());
    const auto bare = read(renderer, events);
    drawn = row();
    CHECK(drawn && drawn->skinWeights == nullptr && drawn->skinWeights != weights);
    CHECK(drawn && drawn->boneMatrices == nullptr);  // a rig with no weights to read draws its rest pose
    std::size_t covered = 0, differ = 0;
    if (posed.size() == bare.size())
        for (std::size_t p = 0; p + 3 < posed.size(); p += 4) {
            int delta = 0;
            for (int channel = 0; channel < 3; ++channel)
                delta = std::max(delta, std::abs(int(posed[p + channel]) - int(bare[p + channel])));
            differ += delta > 8;
            covered += bare[p] + bare[p + 1] + bare[p + 2] > 0;
        }
    std::printf("skin weight deleted: %zu covered pixels, %zu differ from the posed frame\n", covered, differ);
    CHECK(posed.size() == 320 * 180 * 4 && posed.size() == bare.size());
    CHECK(covered > 1000);  // still drawn: the frame the attribute went away is a frame, not a crash
    const BufferStore* indices = nullptr;
    if (drawn) indices = drawn->skinIndices;
    walker->geometry->deleteAttribute("skinIndex");
    database.render(renderer, crowd.scene(), crowd.camera());
    CHECK(read(renderer, events).size() == posed.size());
    drawn = row();
    CHECK(drawn && drawn->skinIndices == nullptr && drawn->skinIndices != indices);
}

void spotLightFrustumCullAndGrouping() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    struct SpotArm {
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        Scene scene;
        PerspectiveCamera camera{50, 1, 0.1, 100};
        RenderDatabase database;
        std::shared_ptr<BufferGeometry> casterGeo;
        std::shared_ptr<Mesh> in1, behindMesh;
        std::shared_ptr<Bone> behindBone;
        std::vector<std::shared_ptr<Object3D>> keep;
    };

    const auto buildArm = [&](SpotArm& arm) {
        arm.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), arm.events);
        arm.renderer->setSize(192, 192);
        arm.scene.enableTrackedTransform();
        arm.camera.position.set(0, 4, 2);
        arm.camera.lookAt(0, 0, -5);
        arm.camera.updateProjectionMatrix();
        arm.database.shadowMapEnabled = true;
        arm.database.batching = false;

        auto spot = std::make_shared<SpotLight>(Color(1, 1, 1), 60, 25, 0.45);
        spot->position.set(0, 5, 0);
        spot->target->position.set(0, 0, -5);
        spot->setCastShadow(true);
        arm.scene.add(*spot);
        arm.scene.add(*spot->target);
        arm.keep.push_back(spot);

        auto material = std::make_shared<Material>(MaterialType::Standard);
        auto floor = std::make_shared<Mesh>(makeBoxGeometry(30, 0.2, 30), material);
        floor->position.set(0, -0.1, -5);
        floor->setReceiveShadow(true);
        arm.scene.add(*floor);
        arm.keep.push_back(floor);

        arm.casterGeo = makeBoxGeometry(0.5, 0.9, 0.5);
        CHECK(!arm.casterGeo->boundingSphere);
        const std::array<double, 3> xs{-1.0, 0.0, 1.0};
        for (std::size_t i = 0; i < xs.size(); ++i) {
            auto box = std::make_shared<Mesh>(arm.casterGeo, material);
            box->position.set(xs[i], 0.45, -5.0);
            box->setCastShadow(true);
            box->frustumCulled = false;
            arm.scene.add(*box);
            arm.keep.push_back(box);
            if (i == 1) arm.in1 = box;
        }

        arm.behindMesh = std::make_shared<Mesh>(arm.casterGeo, material);
        arm.behindMesh->position.set(0, 0.45, 8.0);
        arm.behindMesh->setCastShadow(true);
        arm.behindMesh->frustumCulled = false;
        arm.scene.add(*arm.behindMesh);

        auto outsideCone = std::make_shared<Mesh>(arm.casterGeo, material);
        outsideCone->position.set(16.0, 0.45, -5.0);
        outsideCone->setCastShadow(true);
        outsideCone->frustumCulled = false;
        arm.scene.add(*outsideCone);
        arm.keep.push_back(outsideCone);

        auto skinnedGeo = makeBoxGeometry(0.5, 1.0, 0.5);
        const auto vertices = skinnedGeo->attributes.at("position")->count();
        skinnedGeo->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
        std::vector<double> weights(vertices * 4, 0);
        for (std::size_t v = 0; v < vertices; ++v) weights[v * 4] = 1;
        skinnedGeo->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
        arm.behindBone = std::make_shared<Bone>();
        auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{arm.behindBone});
        auto behindSkinned = std::make_shared<SkinnedMesh>(skinnedGeo, material);
        behindSkinned->position.set(0, 0.5, 8.0);
        behindSkinned->setCastShadow(true);
        behindSkinned->frustumCulled = false;
        behindSkinned->add(*arm.behindBone);
        arm.scene.add(*behindSkinned);
        arm.scene.updateMatrixWorld(true);
        behindSkinned->bind(skeleton);
        arm.keep.push_back(behindSkinned);
    };

    std::array<SpotArm, 2> arms;
    for (int i = 0; i < 2; ++i) buildArm(arms[i]);

    setShadowInstanceLever(false);
    arms[0].database.render(*arms[0].renderer, arms[0].scene, arms[0].camera);
    const uint64_t ungroupedDraws = arms[0].renderer->lastFrame().lampShadowDraws;
    const auto pixelsOff = read(*arms[0].renderer, arms[0].events);

    setShadowInstanceLever(true);
    arms[1].database.render(*arms[1].renderer, arms[1].scene, arms[1].camera);
    const uint64_t groupedDraws = arms[1].renderer->lastFrame().lampShadowDraws;
    const auto pixelsOn = read(*arms[1].renderer, arms[1].events);

    std::size_t covered = 0, differ = 0;
    for (std::size_t p = 0; p + 3 < pixelsOff.size(); p += 4) {
        covered += pixelsOn[p] + pixelsOn[p + 1] + pixelsOn[p + 2] > 0;
        for (int c = 0; c < 3; ++c)
            differ += std::abs(int(pixelsOff[p + c]) - int(pixelsOn[p + c])) > 2;
    }
    std::printf("spotlight cull+group: ungrouped=%llu grouped=%llu covered=%zu differ=%zu\n",
                static_cast<unsigned long long>(ungroupedDraws), static_cast<unsigned long long>(groupedDraws),
                covered, differ);
    CHECK(arms[1].casterGeo->boundingSphere != nullptr);
    CHECK(ungroupedDraws == 3);
    CHECK(groupedDraws == 1);
    CHECK(covered > 5000);
    CHECK(differ == 0);

    // Next still frame caches the grouped SpotLight shadow map.
    arms[1].database.render(*arms[1].renderer, arms[1].scene, arms[1].camera);
    CHECK(arms[1].renderer->lastFrame().keptShadowMaps == 1);
    CHECK(arms[1].renderer->lastFrame().lampShadowDraws == 0);

    // Moving culled behind-light / skinned casters does not redraw or invalidate the cached SpotLight map.
    arms[1].behindMesh->position.x = 2.0;
    arms[1].behindBone->rotation.z = 0.25;
    arms[1].scene.updateMatrixWorld(true);
    arms[1].database.render(*arms[1].renderer, arms[1].scene, arms[1].camera);
    CHECK(arms[1].renderer->lastFrame().keptShadowMaps == 1);
    CHECK(arms[1].renderer->lastFrame().lampShadowDraws == 0);

    // Moving a grouped in-cone caster invalidates the signature hash and shifts the rendered shadow.
    arms[1].in1->position.set(1.6, 0.45, -4.2);
    arms[1].scene.updateMatrixWorld(true);
    arms[1].database.render(*arms[1].renderer, arms[1].scene, arms[1].camera);
    const auto pixelsMoved = read(*arms[1].renderer, arms[1].events);
    std::size_t shiftDiff = 0;
    for (std::size_t p = 0; p + 3 < pixelsMoved.size(); p += 4)
        for (int c = 0; c < 3; ++c)
            shiftDiff += std::abs(int(pixelsMoved[p + c]) - int(pixelsOn[p + c])) > 4;
    CHECK(arms[1].renderer->lastFrame().keptShadowMaps == 0);
    CHECK(arms[1].renderer->lastFrame().lampShadowDraws == 1);
    CHECK(shiftDiff > 0);
    // A single batch straddles the cone. Only the middle instance can cast into the map.
    uint64_t triangles[2]{};
    std::vector<uint8_t> images[2], moved[2];
    for (int i = 0; i < 2; ++i) {
        auto& arm = arms[i];
        arm.in1->position.set(0, 0.45, -5);
        auto batch = std::make_shared<InstancedMesh>(arm.casterGeo, std::make_shared<Material>(MaterialType::Standard), 3);
        Matrix4 placement;
        batch->setMatrixAt(0, placement.makeTranslation(-16, 0.45, -5));
        batch->setMatrixAt(1, placement.makeTranslation(0, 0.45, -6));
        batch->setMatrixAt(2, placement.makeTranslation(16, 0.45, -5));
        batch->setCastShadow(true);
        arm.scene.add(*batch);
        arm.keep.push_back(batch);
        setShadowInstanceCullLever(i == 1);
        arm.database.render(*arm.renderer, arm.scene, arm.camera);
        triangles[i] = arm.renderer->lastFrame().shadowTriangles;
        images[i] = read(*arm.renderer, arm.events);
        // A previous rejection is only a plane-order hint. Both outside instances move into the cone.
        batch->setMatrixAt(0, placement.makeTranslation(-1.5, 0.45, -6));
        batch->setMatrixAt(2, placement.makeTranslation(1.5, 0.45, -6));
        batch->instanceMatrix->setNeedsUpdate();
        arm.database.render(*arm.renderer, arm.scene, arm.camera);
        CHECK(arm.renderer->lastFrame().shadowTriangles == triangles[0]);
        moved[i] = read(*arm.renderer, arm.events);
    }
    CHECK(!images[0].empty());
    std::printf("spotlight triangles: full=%llu culled=%llu\n", static_cast<unsigned long long>(triangles[0]),
                static_cast<unsigned long long>(triangles[1]));
    CHECK(triangles[0] == triangles[1] + 24);
    CHECK(images[0] == images[1]);
    CHECK(moved[0] != images[0]);
    CHECK(moved[0] == moved[1]);
    setShadowInstanceCullLever(true);
    setShadowInstanceLever(true);
}

void virtualShadowBoundsArvoParity() {
    auto geometry = makeBoxGeometry(2, 4, 6);
    shader::StandardMaterial swaying;
    swaying.maxPositionOffset = 0.25;
    auto posNode = std::make_shared<const shader::PositionNode>();
    // Reference local vertex bounds: [-1, -2, -3] to [1, 2, 3].
    Box3 localBox;
    localBox.set(Vector3(-1, -2, -3), Vector3(1, 2, 3));
    const double localDiameter = localBox.min.distanceTo(localBox.max);

    auto makeAffineMatrix = [](const Quaternion& rot, const Vector3& pos, const Vector3& scale, double shearXY) {
        Matrix4 m;
        m.compose(pos, rot, scale);
        m.elements[4] += m.elements[0] * shearXY;
        m.elements[5] += m.elements[1] * shearXY;
        m.elements[6] += m.elements[2] * shearXY;
        return m;
    };

    const std::array<Matrix4, 2> instMats = {
        makeAffineMatrix(Quaternion().setFromEuler(Euler(0.3, -0.7, 0.25)), Vector3(10.0, -3.5, 4.0), Vector3(1.5, 2.0, 0.75), 0.35),
        makeAffineMatrix(Quaternion().setFromEuler(Euler(-0.5, 1.1, -0.4)), Vector3(-6.0, 5.0, -8.0), Vector3(0.5, 3.0, 1.25), -0.2),
    };

    auto storeFromMatrices = [](const auto& mats) {
        auto store = std::make_shared<BufferStore>(Scalar::F32, mats.size() * 16);
        std::vector<float> raw(mats.size() * 16);
        for (std::size_t i = 0; i < mats.size(); ++i)
            for (int e = 0; e < 16; ++e) raw[i * 16 + e] = float(mats[i].elements[e]);
        CHECK(store->write(0, raw.data(), raw.size() * sizeof(float)) == BufferError::None);
        return store;
    };

    auto exactInstanceBox = [&](const Matrix4& modelMat, const Matrix4& instMat, double& outScale) {
        Matrix4 floatInst;
        for (int e = 0; e < 16; ++e) floatInst.elements[e] = double(float(instMat.elements[e]));
        floatInst.premultiply(modelMat);
        outScale = floatInst.getMaxScaleOnAxis();
        Box3 exact = localBox;
        exact.applyMatrix4(floatInst);
        exact.expandByScalar(swaying.maxPositionOffset * outScale);
        return exact;
    };

    // 1. Identity model fast path + displaced margin + non-zero shear/rotation.
    {
        auto instStore = storeFromMatrices(instMats);
        Matrix4 identity;
        DrawItem item;
        item.positions = geometry->getAttribute("position")->store.get();
        item.material = &swaying;
        item.positionNode = posNode;
        item.instanceMatrices = instStore.get();
        item.instanceCount = 2;
        item.matrixWorld = identity.elements;
        DrawCache cache;
        const auto& result = cache.virtualShadowBounds(item);
        CHECK(cache.shadowInstanceBoxes.size() == 2);
        double maxScale = 0;
        for (std::size_t i = 0; i < 2; ++i) {
            double sc = 0;
            const Box3 expected = exactInstanceBox(identity, instMats[i], sc);
            maxScale = std::max(maxScale, sc);
            CHECK(cache.shadowInstanceBoxes[i].min.distanceTo(expected.min) < 1e-5);
            CHECK(cache.shadowInstanceBoxes[i].max.distanceTo(expected.max) < 1e-5);
            CHECK(result.first.min.x <= expected.min.x + 1e-5);
            CHECK(result.first.max.z >= expected.max.z - 1e-5);
        }
        CHECK(std::abs(result.second - localDiameter * maxScale) < 1e-5);
    }

    // 2. Rotated + scaled model matrix composed with affine instances.
    {
        auto instStore = storeFromMatrices(instMats);
        Matrix4 model;
        model.compose(Vector3(-4.0, 2.0, 7.0), Quaternion().setFromEuler(Euler(0.4, 0.8, -0.3)), Vector3(2.0, 0.5, 1.5));
        DrawItem item;
        item.positions = geometry->getAttribute("position")->store.get();
        item.material = &swaying;
        item.positionNode = posNode;
        item.instanceMatrices = instStore.get();
        item.instanceCount = 2;
        item.matrixWorld = model.elements;
        DrawCache cache;
        const auto& result = cache.virtualShadowBounds(item);
        CHECK(cache.shadowInstanceBoxes.size() == 2);
        Box3 expectedUnion;
        double maxScale = 0;
        for (std::size_t i = 0; i < 2; ++i) {
            double sc = 0;
            const Box3 expected = exactInstanceBox(model, instMats[i], sc);
            maxScale = std::max(maxScale, sc);
            CHECK(cache.shadowInstanceBoxes[i].min.distanceTo(expected.min) < 1e-5);
            CHECK(cache.shadowInstanceBoxes[i].max.distanceTo(expected.max) < 1e-5);
            Matrix4 unexpanded = model;
            Matrix4 fi;
            for (int e = 0; e < 16; ++e) fi.elements[e] = double(float(instMats[i].elements[e]));
            unexpanded.multiply(fi);
            Box3 ubox = localBox;
            ubox.applyMatrix4(unexpanded);
            expectedUnion.unionWith(ubox);
        }
        expectedUnion.expandByScalar(swaying.maxPositionOffset * maxScale);
        CHECK(result.first.min.distanceTo(expectedUnion.min) < 1e-5);
        CHECK(result.first.max.distanceTo(expectedUnion.max) < 1e-5);
    }

    // 3. Projective instance matrix falls back to full Matrix4 transformation cleanly.
    {
        Matrix4 proj = instMats[0];
        proj.elements[3] = 0.02;
        proj.elements[15] = 0.85;
        const std::array<Matrix4, 1> mats = {proj};
        auto instStore = storeFromMatrices(mats);
        Matrix4 model;
        DrawItem item;
        item.positions = geometry->getAttribute("position")->store.get();
        item.material = &swaying;
        item.positionNode = posNode;
        item.instanceMatrices = instStore.get();
        item.instanceCount = 1;
        item.matrixWorld = model.elements;
        DrawCache cache;
        const auto& result = cache.virtualShadowBounds(item);
        double sc = 0;
        const Box3 expected = exactInstanceBox(model, proj, sc);
        CHECK(cache.shadowInstanceBoxes.size() == 1);
        CHECK(cache.shadowInstanceBoxes[0].min.distanceTo(expected.min) < 1e-5);
        CHECK(cache.shadowInstanceBoxes[0].max.distanceTo(expected.max) < 1e-5);
        CHECK(result.first.min.distanceTo(expected.min) < 1e-5);
        CHECK(result.first.max.distanceTo(expected.max) < 1e-5);
    }
}

void lampFootprintBoxParity() {
    PerspectiveCamera camera(55, 16.0 / 9.0, 0.5, 200);
    camera.position.set(3.5, 4.2, 11.0);
    camera.lookAt(0.0, 1.0, 0.0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const auto& p = camera.projectionMatrix.elements;
    const double p11 = -p[11], p15 = p[15];
    const double screenRadius = std::min(1.0 / (1280.0 * std::abs(p[0])), 1.0 / (720.0 * std::abs(p[5])));
    Matrix4 vp;
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const Vector3 eye = camera.position;

    PerspectiveCamera spotCam(60, 1, 0.5, 40);
    spotCam.position.set(1.2, 6.5, 2.5);
    spotCam.lookAt(0.0, 0.0, -1.0);
    spotCam.updateMatrixWorld(true);
    spotCam.updateProjectionMatrix();
    const Vector3 spotAt = spotCam.position;
    const Vector3 spotAxis = Vector3(0.0 - spotAt.x, 0.0 - spotAt.y, -1.0 - spotAt.z).normalize();

    const std::vector<Box3> boxes = [&] {
        std::vector<Box3> out;
        uint32_t seed = 0x13579bdfu;
        const auto rnd = [&]() {
            seed = seed * 1664525u + 1013904223u;
            return double(seed >> 8) / double(1u << 24);
        };
        for (int i = 0; i < 32; ++i) {
            Box3 b;
            const double cx = (rnd() - 0.5) * 18.0;
            const double cy = (rnd() - 0.3) * 8.0;
            const double cz = (rnd() - 0.5) * 18.0;
            const double hx = 0.3 + rnd() * 3.5;
            const double hy = 0.3 + rnd() * 3.5;
            const double hz = 0.3 + rnd() * 3.5;
            b.min.set(cx - hx, cy - hy, cz - hz);
            b.max.set(cx + hx, cy + hy, cz + hz);
            Matrix4 rot;
            rot.makeRotationY(rnd() * 3.14);
            Box3 xformed = shadows::affineTransformBox(b, rot);
            Box3 ref = b;
            ref.applyMatrix4(rot);
            CHECK(xformed.min.distanceTo(ref.min) < 1e-10);
            CHECK(xformed.max.distanceTo(ref.max) < 1e-10);
            out.push_back(xformed);
        }
        return out;
    }();

    const auto referenceFor = [&](bool isSpot, bool cube, const Vector3& at, const Vector3& axis,
                                  const Matrix4& sView, const Matrix4& sProj, double dist, double coneCos,
                                  double nearPlane) {
        double fp = INFINITY;
        const auto visit = [&](const Vector3& pt) {
            Vector4 clip(pt.x, pt.y, pt.z, 1);
            clip.applyMatrix4(vp);
            if (!(clip.w > 0) || std::abs(clip.x) > clip.w || std::abs(clip.y) > clip.w || clip.z < 0 || clip.z > clip.w)
                return;
            const Vector3 offset = Vector3(pt).sub(at);
            const double reach = offset.length();
            if ((dist > 0 && reach > dist) || reach == 0) return;
            if (isSpot && offset.dot(axis) < coneCos * reach) return;
            const double sd = cube ? std::max({std::abs(offset.x), std::abs(offset.y), std::abs(offset.z)})
                                   : -Vector3(pt).applyMatrix4(sView).z;
            if (!(sd > nearPlane)) return;
            const double scd = -Vector3(pt).applyMatrix4(camera.matrixWorldInverse).z;
            fp = std::min(fp, shadows::lampFootprint(scd * p11 + p15, screenRadius, std::abs(sProj.elements[0]), sd));
        };
        for (const Box3& b : boxes) {
            for (int x = 0; x < 5; ++x)
                for (int y = 0; y < 5; ++y)
                    for (int z = 0; z < 5; ++z)
                        visit(Vector3(b.min.x + (b.max.x - b.min.x) * x / 4, b.min.y + (b.max.y - b.min.y) * y / 4,
                                      b.min.z + (b.max.z - b.min.z) * z / 4));
            Vector3 nearest;
            b.clampPoint(eye, nearest);
            visit(nearest);
        }
        return fp;
    };

    // 1. Spot light parity across all 32 randomized boxes (including early-outs as footprint tightens).
    const double spotRef = referenceFor(true, false, spotAt, spotAxis, spotCam.matrixWorldInverse, spotCam.projectionMatrix, 25.0, std::cos(0.55), 0.5);
    double spotFast = INFINITY;
    for (const Box3& b : boxes) {
        if (b.distanceToPoint(spotAt) > 25.0) continue;
        shadows::accumulateLampBoxFootprint(
            b, eye, spotAt, spotAxis, true, false, 25.0, std::cos(0.55), 0.5,
            std::abs(spotCam.projectionMatrix.elements[0]), p11, p15, screenRadius,
            camera.matrixWorldInverse, vp, spotCam.matrixWorldInverse, spotFast);
    }
    CHECK(std::isfinite(spotRef) && std::abs(spotFast - spotRef) <= 1e-9 * std::max(1.0, spotRef));

    // 2. Cube point light parity across all 32 randomized boxes.
    const Vector3 pointAt{-2.0, 2.5, 1.0};
    PerspectiveCamera pointProj(90, 1, 0.2, 18);
    pointProj.updateProjectionMatrix();
    const double pointRef = referenceFor(false, true, pointAt, Vector3(0, 1, 0), Matrix4{}, pointProj.projectionMatrix, 18.0, 0.0, 0.2);
    double pointFast = INFINITY;
    for (const Box3& b : boxes) {
        if (b.distanceToPoint(pointAt) > 18.0) continue;
        shadows::accumulateLampBoxFootprint(
            b, eye, pointAt, Vector3(0, 1, 0), false, true, 18.0, 0.0, 0.2,
            std::abs(pointProj.projectionMatrix.elements[0]), p11, p15, screenRadius,
            camera.matrixWorldInverse, vp, Matrix4{}, pointFast);
    }
    CHECK(std::isfinite(pointRef) && std::abs(pointFast - pointRef) <= 1e-9 * std::max(1.0, pointRef));
}

void reflectionFilter() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(160, 120);
    ReflectionScene s(0, 0, 0);
    s.tower->setCastShadow(true);
    s.reflector->excludeInstancedAndSkinned = true;
    s.reflector->minSize = 10.0;
    s.reflector->refreshInterval = 2;
    auto mat = std::make_shared<Material>(MaterialType::Standard);
    auto terrain = std::make_shared<Mesh>(makeBoxGeometry(200, 1, 200), mat);
    terrain->position.set(0, -1, -20);
    auto smallProp = std::make_shared<Mesh>(makeBoxGeometry(1, 1, 1), mat);
    smallProp->position.set(0, 10, -20);
    smallProp->setCastShadow(true);
    auto forest = std::make_shared<InstancedMesh>(makeBoxGeometry(1, 20, 1), mat, 4);
    forest->count = 4;
    forest->setCastShadow(true);
    for (uint32_t i = 0; i < 4; ++i) {
        Matrix4 m;
        m.makeTranslation(double(i) * 4.0 - 6.0, 10.0, -30.0);
        forest->setMatrixAt(i, m);
    }
    forest->instanceMatrix->setNeedsUpdate();
    s.scene.add(*terrain);
    s.scene.add(*smallProp);
    s.scene.add(*forest);
    s.scene.updateMatrixWorld(true);

    RenderDatabase database;
    database.shadowMapEnabled = false;
    database.render(renderer, s.scene, s.camera);
    const RenderDatabase* pass = database.reflectionDatabase(s.reflector.get());
    CHECK(pass != nullptr);
    if (!pass) return;
    CHECK(pass->drawn().size() == 2);  // terrain + tower only; smallProp & instanced forest skipped

    // Frame 2 is skipped by refreshInterval=2, retaining previous pass state without redrawing.
    auto tower2 = std::make_shared<Mesh>(makeBoxGeometry(1, 1, 1.5), mat);
    tower2->position.set(10, 30, -50);
    tower2->scale.set(12, 12, 12);
    tower2->setCastShadow(true);
    s.scene.add(*tower2);
    database.render(renderer, s.scene, s.camera);
    CHECK(pass->drawn().size() == 2);

    // Frame 3 refreshes on interval=2 and sees tower2.
    database.render(renderer, s.scene, s.camera);
    CHECK(pass->drawn().size() == 3);
}

// PRD-913 Phase 3: the GPU scene keeps its slots between frames, so a steady or camera-turn frame scans zero storage
// bytes and copies no instance or bone. Three scattered instance writes upload a fraction of the packed array, one moved
// static mesh reports itself, an untouched mesh stays out of the list, and the pixels match a fresh database.
void gpuSceneDirtyUploads() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    Scene scene;
    PerspectiveCamera camera(50, 96.0 / 72, 0.1, 100);
    camera.position.set(0, 0, 18);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    DirectionalLight light{Color().setHex(0xffffff), 3};  // no shadows: instance, bone and primitive lists stay the only work
    light.position.set(3, 5, 8);
    scene.add(light);
    constexpr uint32_t count = 512;
    auto instancedMaterial = std::make_shared<Material>(MaterialType::Standard);
    auto instancedMesh = std::make_shared<InstancedMesh>(makeBoxGeometry(), instancedMaterial, count);
    instancedMesh->count = count;
    instancedMesh->frustumCulled = false;
    for (uint32_t i = 0; i < count; ++i) {
        Matrix4 placement;
        placement.makeTranslation(double(i % 32) * 0.5 - 7.75, double(i / 32) * 0.5 - 3.75, 0);
        instancedMesh->setMatrixAt(i, placement);
    }
    instancedMesh->instanceMatrix->setNeedsUpdate();
    scene.add(*instancedMesh);
    auto meshA = std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    auto meshB = std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    meshA->position.set(-2, 0, 1);
    meshB->position.set(2, 0, 1);
    scene.add(*meshA);
    scene.add(*meshB);
    // One skinned draw on the CPU palette path: an untracked bone keeps the rig out of GPU joints, so a moved bone
    // changes bytes in `boneMatrices` alone.
    auto skinGeometry = makeBoxGeometry();
    const uint64_t skinVertices = skinGeometry->attributes.at("position")->count();
    skinGeometry->setAttribute("skinIndex",
        BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(skinVertices * 4, 0), 4));
    std::vector<double> skinWeights(skinVertices * 4, 0);
    for (std::size_t i = 0; i < skinVertices; ++i) skinWeights[i * 4] = 1;
    skinGeometry->setAttribute("skinWeight", BufferAttribute::fromFloats(skinWeights, 4));
    auto rig = std::make_shared<SkinnedMesh>(skinGeometry, std::make_shared<Material>(MaterialType::Standard));
    auto root = std::make_shared<Object3D>();
    auto bone = std::make_shared<Bone>();
    bone->position.set(0.3, 0.5, 0);
    root->add(*rig);
    root->add(*bone);
    scene.add(*root);
    root->updateMatrixWorld(true);
    rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
    RenderDatabase database;
    const auto frame = [&] {
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        renderer.poll();
        events.drain();
    };
    for (int warm = 0; warm < 4; ++warm) frame();  // capacity, storage buffers and pipelines ready
    waste::setDebugEnabled(true);
    {  // (a) A camera turn repeats every instance and bone byte: no scan, no copy, no dirty primitive.
        camera.position.set(1.5, 0, 18);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        const uint64_t scanned = waste::counters().storageSameBytesScanned.load();
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const uint64_t written = renderer.gpu().queueWriteBytes() - before;
        const uint64_t scanDelta = waste::counters().storageSameBytesScanned.load() - scanned;
        const uint32_t copies = renderer.lastFrame().instanceCopies;
        const bool noDirty = database.dirtyPrimitives().empty();
        renderer.poll();
        events.drain();
        std::printf("gpu scene camera turn: scanned %llu, wrote %llu, copies %u, dirty %d\n",
                    static_cast<unsigned long long>(scanDelta), static_cast<unsigned long long>(written), copies,
                    noDirty ? 0 : 1);
        CHECK(scanDelta == 0);
        CHECK(copies == 0);
        CHECK(written <= 2048);  // only the shared view uniform block
        CHECK(noDirty);
    }
    {  // (b) Three scattered instance writes and one moved static mesh upload their own slots and no more.
        Matrix4 moved;
        moved.makeTranslation(0, 0, 0.5);
        instancedMesh->setMatrixAt(5, moved);
        instancedMesh->setMatrixAt(250, moved);
        instancedMesh->setMatrixAt(500, moved);
        instancedMesh->instanceMatrix->setNeedsUpdate();
        meshA->position.x += 0.5;
        meshA->updateMatrixWorld();
        const uint64_t scanned = waste::counters().storageSameBytesScanned.load();
        const uint64_t before = renderer.gpu().queueWriteBytes();
        database.render(renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        const uint64_t written = renderer.gpu().queueWriteBytes() - before;
        const uint64_t scanDelta = waste::counters().storageSameBytesScanned.load() - scanned;
        const uint32_t copies = renderer.lastFrame().instanceCopies;
        bool instanceDirty = false, meshADirty = false, meshBDirty = false;
        for (const auto& primitive : database.dirtyPrimitives()) {
            if (primitive.objectId == instancedMesh->id()) instanceDirty = instanceDirty || primitive.instanceChanged;
            if (primitive.objectId == meshA->id()) meshADirty = meshADirty || primitive.transformChanged;
            if (primitive.objectId == meshB->id()) meshBDirty = true;
        }
        renderer.poll();
        events.drain();
        std::printf("gpu scene scattered writes: scanned %llu, wrote %llu, copies %u\n",
                    static_cast<unsigned long long>(scanDelta), static_cast<unsigned long long>(written), copies);
        CHECK(scanDelta == 0);
        CHECK(copies == 1);  // one draw's slots moved, not the whole 40,960-byte array
        CHECK(written < uint64_t{count} * 80 / 4);
        CHECK(instanceDirty);
        CHECK(meshADirty);
        CHECK(!meshBDirty);
        const std::vector<uint8_t> after = read(renderer, events);
        Renderer fresh(context.getInstance(), context.getDevice(), context.getQueue(), events);  // never saw another frame
        fresh.setSize(96, 72);
        fresh.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
        RenderDatabase freshDb;
        freshDb.render(fresh, scene, camera, {0.05, 0.06, 0.08, 1});
        const std::vector<uint8_t> reference = read(fresh, events);
        int maxDiff = -1;
        if (after.size() == 96 * 72 * 4 && after.size() == reference.size()) {
            maxDiff = 0;
            for (std::size_t i = 0; i < after.size(); ++i)
                maxDiff = std::max(maxDiff, std::abs(int(after[i]) - int(reference[i])));
        }
        CHECK(maxDiff >= 0 && maxDiff <= 2);
    }
    waste::setDebugEnabled(false);
}

// Lever 2: a contiguous back-to-front stretch of one transparent state collapses into one instanced draw, drawn in
// the run's own order. A transparent draw of another state between two stretches splits them, and the merged draw
// keeps the run's farthest member's render-list place, so an interleaved particle/fire draw keeps its order.
void transparentContiguousRunsBatchInBackToFrontOrder() {
    const auto glass = [] {
        auto material = std::make_shared<Material>(MaterialType::Basic);
        material->transparent = true;
        material->opacity = 0.5;
        material->depthWrite = false;
        return material;
    };
    // Each panel one step farther than the last: `first` down to `first - count + 1` in z.
    const auto addPanels = [](Scene& scene, const std::shared_ptr<Material>& material,
                              const std::shared_ptr<BufferGeometry>& geometry, double first, int count) {
        for (int i = 0; i < count; ++i) {
            auto mesh = std::make_shared<Mesh>(geometry, material);
            mesh->position.z = first - i;
            scene.add(*mesh);
        }
    };
    const auto instanceZ = [](const DrawItem& d, std::size_t index) {
        return reinterpret_cast<const float*>(d.instanceMatrices->data())[index * 16 + 14];
    };
    const auto frameWith = [](PerspectiveCamera& camera) {
        camera.position.set(0, 0, 5);
        camera.lookAt(0, 0, 0);
    };
    {  // (a) Ten panels of one material: one instanced transparent draw, its farthest member first.
        Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database; frameWith(camera);
        addPanels(scene, glass(), makePlaneGeometry(1, 1), -1, 10);  // z -1 .. -10
        const auto& items = database.prepare(scene, camera, lights);
        std::printf("transparent run: %zu draws\n", items.size());
        CHECK(items.size() == 1);
        if (items.size() != 1) return;
        CHECK(items[0].transparent && items[0].instanceCount == 10 && items[0].instanceMatrices);
        for (int i = 0; i < 10; ++i) CHECK(instanceZ(items[0], std::size_t(i)) == float(-10 + i));
    }
    {  // (b) Another transparent state at z -5.5 splits the ten into five behind it and five in front, and the
       //     sorted list draws them in that order.
        Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database; frameWith(camera);
        const auto geometry = makePlaneGeometry(1, 1);
        const auto panels = glass();
        addPanels(scene, panels, geometry, -6, 5);  // z -6 .. -10, behind the interleaver
        addPanels(scene, panels, geometry, -1, 5);  // z -1 .. -5, in front of it
        const auto interleaver = glass();
        interleaver->opacity = 0.25;  // a different uniform group: it joins neither run
        auto fire = std::make_shared<Mesh>(geometry, interleaver);
        fire->position.z = -5.5;
        scene.add(*fire);
        const auto& items = database.prepare(scene, camera, lights);
        CameraState state;
        state.matrixWorldInverse = camera.matrixWorldInverse.elements;
        state.projectionMatrix = camera.projectionMatrix.elements;
        const auto sorted = Renderer::sortDraws(items, state);
        std::printf("transparent split run: %zu draws\n", sorted.size());
        CHECK(sorted.size() == 3);
        if (sorted.size() != 3) return;
        const DrawItem& back = *sorted[0].second, &middle = *sorted[1].second, &front = *sorted[2].second;
        CHECK(back.transparent && middle.transparent && front.transparent);
        CHECK(back.instanceCount == 5 && middle.instanceCount == 1 && front.instanceCount == 5);
        CHECK(back.materialKey == panels.get() && middle.materialKey == interleaver.get() && front.materialKey == panels.get());
        CHECK(instanceZ(back, 0) == -10 && instanceZ(back, 4) == -6);
        CHECK(middle.matrixWorld[14] == -5.5);
        CHECK(instanceZ(front, 0) == -5 && instanceZ(front, 4) == -1);
    }
    {  // (c) A DoubleSide transparent draw renders its two passes separately, so it never joins a run.
        Scene scene; PerspectiveCamera camera; LightState lights; RenderDatabase database; frameWith(camera);
        const auto leaf = glass();
        leaf->side = Side::Double;
        addPanels(scene, leaf, makePlaneGeometry(1, 1), -1, 8);
        const auto& items = database.prepare(scene, camera, lights);
        CHECK(!items.empty());
        for (const DrawItem& d : items) CHECK(d.instanceCount <= 1 && d.instanceMatrices == nullptr);
    }
}

// A render target's full-screen quad (a childless plain Mesh drawn as the root) has no light, rig, mirror or batch
// partner: its render runs neither the batch walk nor the GPU-joint scan, yet writes the texel a one-mesh scene
// writes, with no diagnostic.
void singleMeshRttSkipsSceneOverheadAndPreservesDraw() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    auto red = std::make_shared<Material>(MaterialType::Basic);
    red->color.setRGB(1, 0, 0);
    const auto texel = [&](RenderTarget& from) {
        std::array<float, 4> rgba{-1, -1, -1, -1};
        bool done = false;
        CHECK(readRenderTarget(from, 4, 4, 1, 1, [&](GpuStatus status, std::vector<uint8_t> bytes) {
            if (status == GpuStatus::Ok && bytes.size() == 8)
                for (int c = 0; c < 4; ++c) {
                    uint16_t bits = 0;
                    std::memcpy(&bits, bytes.data() + c * 2, 2);
                    rgba[c] = halfToFloat(bits);
                }
            done = true;
        }) == GpuStatus::Ok);
        for (int i = 0; i < 5000 && !done; ++i) {
            renderer.poll();
            events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        return rgba;
    };
    auto& walks = projection::walkCounters(projection::WalkCaller::RenderDatabase);
    // Control: the same quad as the one child of a scene still batches.
    const auto sceneTarget = RenderTarget::make(8, 8, kTextureHalfFloatType);
    Scene scene;
    Mesh child(makePlaneGeometry(4, 4), red);
    scene.add(child);
    scene.updateMatrixWorld(true);
    const uint64_t sceneWalks = walks.calls;
    CHECK(renderToTarget(renderer, *sceneTarget, scene, camera, {0, 0, 1, 1}, false).empty());
    CHECK(walks.calls == sceneWalks + 1);
    const auto expected = texel(*sceneTarget);
    CHECK(expected[0] > 0.99f && expected[1] < 0.01f && expected[2] < 0.01f);

    const auto target = RenderTarget::make(8, 8, kTextureHalfFloatType);
    Mesh quad(makePlaneGeometry(4, 4), red);
    quad.updateMatrixWorld(true);
    Object3D elsewhere, leaf;
    for (int frame = 0; frame < 3; ++frame) {
        // A hierarchy edit elsewhere would send the GPU-joint scan over the quad again.
        if (frame == 1) elsewhere.add(leaf);
        const uint64_t before = walks.calls, visits = Object3D::gpuMaintenanceVisits_;
        CHECK(renderToTarget(renderer, *target, quad, camera, {0, 0, 1, 1}, false).empty());
        CHECK(walks.calls == before);
        CHECK(Object3D::gpuMaintenanceVisits_ == visits);
        const auto got = texel(*target);
        for (int c = 0; c < 4; ++c) CHECK(std::abs(got[c] - expected[c]) < 1e-3f);
    }
    CHECK(renderer.diagnostics().empty());
    // An already cached direct quad must obey a later empty offset list, leaving the clear colour.
    const auto records = BufferAttribute::fromDoubles(Scalar::U32, {6, 1, 0, 0, 0}, 1);
    quad.geometry->setIndirect(records, IndirectOffset(std::vector<double>{}));
    CHECK(renderToTarget(renderer, *target, quad, camera, {0, 0, 1, 1}, false).empty());
    const auto blank = texel(*target);
    CHECK(blank[0] < 0.01f && blank[2] > 0.99f);
    quad.geometry->setIndirect(records, 0);
    CHECK(renderToTarget(renderer, *target, quad, camera, {0, 0, 1, 1}, false).empty());
    const auto restored = texel(*target);
    for (int c = 0; c < 4; ++c) CHECK(std::abs(restored[c] - expected[c]) < 1e-3f);
}

void virtualSunIndirectCache() {
    RestoreEnv gpuPages("TN_VSM_GPU_PAGES", "0");
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(96, 72);
    LitScene s;
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {8};
    atlas.mapSize = 256;
    atlas.pageTexels = 64;
    s.light.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    s.light.setCastShadow(true);
    s.mesh.setCastShadow(true);
    s.mesh.setReceiveShadow(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto frame = [&] {
        database.render(renderer, s.scene, s.camera);
        return renderer.lastFrame().shadowDraws;
    };
    CHECK(frame() > 0);
    CHECK(frame() == 0);
    const auto records = BufferAttribute::fromDoubles(Scalar::U32, {3, 1, 0, 0, 0}, 1);
    s.geometry->setIndirect(records, 0);
    const auto single = frame();
    CHECK(single > 0);
    s.geometry->setIndirect(records, IndirectOffset(std::vector<double>{0, 0}));
    CHECK(frame() == 2 * single);
    s.geometry->setIndirect(records, IndirectOffset(std::vector<double>{}));
    CHECK(frame() == 0);
    s.geometry->setIndirect(nullptr);
    CHECK(frame() > 0);
    CHECK(frame() == 0);
}

// PRD-775 Phase 1: a virtual shadow light's static pages draw in one pass from the GPU's (instance, page) records.
// The legacy arm plans one pass and one row per page and caster; the GPU arm plans one row per caster and lets the
// cull kernel decide the pages. Both arms must reach the receiver with the same pixels.
void virtualShadowPagesDrawFromGpuRows() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    struct Arm {
        Scene scene;
        PerspectiveCamera camera{60, 1, 0.1, 200};
        DirectionalLight sun{Color(1, 1, 1), 3};
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
    };
    const auto build = [&](Arm& arm) {
        arm.renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), arm.events);
        arm.renderer->setSize(192, 192);
        arm.camera.position.set(0, 14, 0.001);
        arm.camera.lookAt(0, 0, 0);
        arm.camera.updateProjectionMatrix();
        arm.database.shadowMapEnabled = true;
        arm.database.batching = false;
        arm.sun.position.set(6, 14, 4);
        arm.sun.setCastShadow(true);
        // Four pages over a 32 m window: the instanced grid straddles all of them.
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {16};
        atlas.mapSize = 256;
        atlas.pageTexels = 128;
        atlas.adaptiveRefresh = false;
        atlas.adaptiveCasterGate = false;
        atlas.lightDistance = 60;
        atlas.depthRange = 120;
        arm.sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        arm.scene.add(arm.sun);
        auto plain = std::make_shared<Material>(MaterialType::Standard);
        auto ground = std::make_shared<Mesh>(makeBoxGeometry(48, 0.2, 48), plain);
        ground->position.y = -0.1;
        ground->setReceiveShadow(true);
        arm.scene.add(*ground);
        auto forest = std::make_shared<InstancedMesh>(makeBoxGeometry(1.5, 1.5, 1.5), plain, 16);
        for (uint32_t i = 0; i < 16; ++i) {
            Matrix4 matrix;
            matrix.makeTranslation(-7.5 + double(i % 4) * 5.0, 0.75, -7.5 + double(i / 4) * 5.0);
            forest->setMatrixAt(i, matrix);
        }
        forest->setCastShadow(true);
        arm.scene.add(*forest);
        auto maskedMaterial = std::make_shared<Material>(MaterialType::Standard);
        maskedMaterial->alphaTest = 0.5;
        auto masked = std::make_shared<Mesh>(makeBoxGeometry(2.5, 2.5, 2.5), maskedMaterial);
        masked->position.set(-9, 1.25, 8);
        masked->setCastShadow(true);
        arm.scene.add(*masked);
        auto single = std::make_shared<Mesh>(makeBoxGeometry(1.2, 3.0, 1.2), plain);
        single->position.set(8, 1.5, -8);
        single->setCastShadow(true);
        arm.scene.add(*single);
    };
    Arm legacy, gpu;
    build(legacy);
    build(gpu);
    Renderer::FrameStats legacyFrame{}, gpuFrame{};
    std::vector<uint8_t> legacyPixels, gpuPixels;
    std::size_t legacyPasses = 0;
    {
        RestoreEnv guard("TN_VSM_GPU_PAGES", "0");
        legacy.database.render(*legacy.renderer, legacy.scene, legacy.camera, {0, 0, 0, 1});
        legacyFrame = legacy.renderer->lastFrame();
        legacyPixels = read(*legacy.renderer, legacy.events);
        std::set<std::size_t> passes;
        for (const Renderer::ShadowPlanRow& row : legacy.renderer->shadowPlan())
            if (row.virtualLevel >= 0 && !row.mover) passes.insert(row.pass);
        legacyPasses = passes.size();
    }
    {
        RestoreEnv guard("TN_VSM_GPU_PAGES", "1");
        wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
        gpu.database.render(*gpu.renderer, gpu.scene, gpu.camera, {0, 0, 0, 1});
        gpuFrame = gpu.renderer->lastFrame();
        gpuPixels = read(*gpu.renderer, gpu.events);
        ScopeVerdict verdict;
        popScope(context.getDevice(), *gpu.renderer, gpu.events, verdict);
        if (!verdict.clean())
            std::fprintf(stderr, "gpu VSM pages WebGPU validation error: %s\n", verdict.message.c_str());
        CHECK(verdict.clean());
    }
    std::size_t differing = 0, maxChannel = 0, covered = 0;
    int low = 255, high = 0;
    if (legacyPixels.size() == gpuPixels.size())
        for (std::size_t p = 0; p + 3 < legacyPixels.size(); p += 4) {
            int diff = 0;
            for (int c = 0; c < 4; ++c)
                diff = std::max(diff, std::abs(int(legacyPixels[p + c]) - int(gpuPixels[p + c])));
            if (diff != 0) {
                ++differing;
                maxChannel = std::max(maxChannel, std::size_t(diff));
            }
            covered += legacyPixels[p] + legacyPixels[p + 1] + legacyPixels[p + 2] > 0;
            low = std::min(low, int(legacyPixels[p]));
            high = std::max(high, int(legacyPixels[p]));
        }
    std::printf("gpu VSM pages: legacy %zu static passes, %u shadow draws; GPU %u pass(es), %u pages, %u draws; "
                "%zu covered pixels, %zu differ (max channel %zu), red %d..%d\n",
                legacyPasses, legacyFrame.shadowDraws, gpu.renderer->lastStaticVsmPasses(),
                gpu.renderer->lastStaticVsmPages(), gpuFrame.shadowDraws, covered, differing, maxChannel,
                low, high);
    CHECK(legacyFrame.virtualShadowRenderedLevels == 1);
    CHECK(gpuFrame.virtualShadowRenderedLevels == 1);
    CHECK(legacyPasses > 1);  // the legacy path planned one pass per drawn page
    CHECK(gpu.renderer->lastStaticVsmPasses() == 1);
    CHECK(gpu.renderer->lastStaticVsmPages() > 1);
    CHECK(gpuFrame.shadowDraws < legacyFrame.shadowDraws);  // one row per caster, not one row per (page, caster)
    CHECK(gpuFrame.shadowDraws <= 4);
    CHECK(gpu.renderer->vsmArgsBufferForTest() != nullptr);
    CHECK(!legacyPixels.empty() && legacyPixels.size() == gpuPixels.size());
    CHECK(differing == 0);
    CHECK(covered > 10000);
    CHECK(high > 32 && low < high / 2);  // a lit floor and the casters' shadows on it, not a blank frame
}

// PRD-775 Phase 2: the VSM stage reads the render database's caster change set. A frame where no caster changed
// visits no caster state; a moved or removed caster invalidates its old and new pages so the receiver's pixels
// equal a full scan's. The oracle arm runs the old path (Renderer::render without a change set: hasDirtyTracking
// false) through the same sequence, so both arms share the same motion history and differ only in how the atlas
// was told about it.
void virtualShadowCasterChangesArePushed() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {16};
    atlas.mapSize = 256;
    atlas.pageTexels = 128;
    atlas.adaptiveRefresh = false;
    atlas.adaptiveCasterGate = false;
    atlas.lightDistance = 60;
    atlas.depthRange = 120;
    atlas.staticAfterFrames = 6;
    struct Arm {
        Scene scene;
        PerspectiveCamera camera{60, 1, 0.1, 200};
        DirectionalLight sun{Color(1, 1, 1), 3};
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        std::shared_ptr<Material> material = std::make_shared<Material>(MaterialType::Standard);
        std::shared_ptr<Mesh> floor;
        std::vector<std::shared_ptr<Mesh>> boxes;
        void build(mystral::webgpu::Context& context, const shadows::AtlasOptions& atlasOptions) {
            renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), events);
            renderer->setSize(96, 96);
            camera.position.set(0, 14, 0.001);
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();
            database.shadowMapEnabled = true;
            database.batching = false;
            sun.position.set(6, 14, 4);
            sun.setCastShadow(true);
            sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(atlasOptions);
            scene.add(sun);
            floor = std::make_shared<Mesh>(makeBoxGeometry(48, 0.2, 48), material);
            floor->position.y = -0.1;
            floor->setReceiveShadow(true);
            scene.add(*floor);
            for (int i = 0; i < 64; ++i) {
                auto mesh = std::make_shared<Mesh>(makeBoxGeometry(1.5, 1.5, 1.5), material);
                mesh->position.set(-8.75 + 2.5 * (i % 8), 0.75, -8.75 + 2.5 * (i / 8));
                mesh->setCastShadow(true);
                scene.add(*mesh);
                boxes.push_back(mesh);
            }
        }
        void render() { database.render(*renderer, scene, camera, {0, 0, 0, 1}); }
        // The full-scan oracle: the old caster stage, which hands the atlas every caster each frame.
        void renderFullScan() {
            const bool hadVirtual = renderer->hasVirtualShadows();
            LightState lights;
            database.prepare(scene, camera, lights, nullptr, hadVirtual);
            renderer->syncVirtualShadows(lights, 1.0 / camera.projectionMatrix.elements[0]);
            if (!hadVirtual && renderer->hasVirtualShadows())
                database.prepare(scene, camera, lights, nullptr, true);
            CameraState state;
            state.matrixWorld = camera.matrixWorld.elements;
            state.matrixWorldInverse = camera.matrixWorldInverse.elements;
            state.projectionMatrix = camera.projectionMatrix.elements;
            state.near = camera.near;
            state.far = camera.far;
            renderer->render(database.drawn(), state, lights, {0, 0, 0, 1});
        }
    };
    Arm pushed, oracle;
    pushed.build(context, atlas);
    oracle.build(context, atlas);
    std::size_t differing = 0, maxChannel = 0, covered = 0;
    const auto compare = [&](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
        differing = maxChannel = covered = 0;
        if (a.empty() || a.size() != b.size()) { differing = std::max(a.size(), b.size()); maxChannel = 255; return; }
        for (std::size_t p = 0; p + 3 < a.size(); p += 4) {
            int diff = 0;
            for (int c = 0; c < 4; ++c) diff = std::max(diff, std::abs(int(a[p + c]) - int(b[p + c])));
            if (diff != 0) {
                ++differing;
                maxChannel = std::max(maxChannel, std::size_t(diff));
            }
            covered += a[p] + a[p + 1] + a[p + 2] > 0;
        }
    };
    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    pushed.render();
    const uint64_t seedVisits = pushed.renderer->lastVsmCasterVisits();
    oracle.renderFullScan();
    std::vector<uint8_t> pushedPixels = read(*pushed.renderer, pushed.events);
    std::vector<uint8_t> oraclePixels = read(*oracle.renderer, oracle.events);
    compare(pushedPixels, oraclePixels);
    std::printf("pushed casters: seed %llu visit(s), %zu draws -> %zu covered pixels, %zu differ\n", seedVisits,
                pushed.database.drawn().size(), covered, differing);
    CHECK(seedVisits >= 64);
    CHECK(covered > 1000);
    // Frames 2 and 3: nothing moved, no caster is visited and no page is redrawn.
    for (int frame = 2; frame <= 3; ++frame) {
        pushed.render();
        oracle.renderFullScan();
        std::printf("pushed casters: steady frame %d = %llu visit(s), %u static VSM pass(es)\n", frame,
                    pushed.renderer->lastVsmCasterVisits(), pushed.renderer->lastStaticVsmPasses());
        CHECK(pushed.renderer->lastVsmCasterVisits() == 0);
        CHECK(pushed.renderer->lastStaticVsmPasses() == 0);
        CHECK(pushed.renderer->lastFrame().virtualShadowRenderedLevels == 0);
    }
    // One caster moves: only that caster is visited, and its old and new pages redraw to the full scan's pixels.
    const std::size_t moved = 27;
    for (Arm* arm : {&pushed, &oracle}) {
        arm->boxes[moved]->position.x += 1.0;
        arm->boxes[moved]->updateMatrix();
    }
    pushed.render();
    const uint64_t moveVisits = pushed.renderer->lastVsmCasterVisits();
    oracle.renderFullScan();
    pushedPixels = read(*pushed.renderer, pushed.events);
    oraclePixels = read(*oracle.renderer, oracle.events);
    compare(pushedPixels, oraclePixels);
    std::printf("pushed casters: one moved = %llu visit(s), %zu differ (max channel %zu), %zu covered\n",
                moveVisits, differing, maxChannel, covered);
    CHECK(moveVisits > 0 && moveVisits <= 2);
    CHECK(covered > 1000);
    CHECK(differing == 0);
    // The mover settles back to static: the next quiet frame after staticAfterFrames visits no caster.
    for (int frame = 0; frame < atlas.staticAfterFrames + 2; ++frame) {
        pushed.render();
        oracle.renderFullScan();
    }
    pushed.render();
    oracle.renderFullScan();
    std::printf("pushed casters: settled frame = %llu visit(s)\n", pushed.renderer->lastVsmCasterVisits());
    CHECK(pushed.renderer->lastVsmCasterVisits() == 0);
    // A static caster leaves: its shadow vanishes, the pixels equal a full scan's, and the frame after is steady.
    const std::size_t removed = 10;
    pushed.scene.remove(*pushed.boxes[removed]);
    oracle.scene.remove(*oracle.boxes[removed]);
    pushed.render();
    oracle.renderFullScan();
    pushedPixels = read(*pushed.renderer, pushed.events);
    oraclePixels = read(*oracle.renderer, oracle.events);
    compare(pushedPixels, oraclePixels);
    std::printf("pushed casters: one removed = %zu differ (max channel %zu), %zu covered\n", differing, maxChannel,
                covered);
    CHECK(covered > 1000);
    CHECK(differing == 0);
    pushed.render();
    oracle.renderFullScan();
    std::printf("pushed casters: after removal = %llu visit(s)\n", pushed.renderer->lastVsmCasterVisits());
    CHECK(pushed.renderer->lastVsmCasterVisits() == 0);
    ScopeVerdict verdict;
    popScope(context.getDevice(), *pushed.renderer, pushed.events, verdict);
    if (!verdict.clean())
        std::fprintf(stderr, "pushed casters WebGPU validation error: %s\n", verdict.message.c_str());
    CHECK(verdict.clean());
}

// A spot light or a plain sun: a batch draws only the instances its map can hold, chosen on the GPU, and every pixel stays.
void gpuInstanceCullKeepsShadow(bool plainSun) {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    struct Arm {
        Scene scene;
        PerspectiveCamera camera{55, 1, 0.5, 100};
        SpotLight spot{Color(1, 1, 1), 80, 40, 0.35};
        DirectionalLight sun{Color(1, 1, 1), 2};
        bool plainSun = false;
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        std::shared_ptr<Mesh> floor;
        std::shared_ptr<InstancedMesh> boxes;

        void build(mystral::webgpu::Context& ctx, const char* gpuCullEnv, bool asSun) {
            plainSun = asSun;
            std::unique_ptr<RestoreEnv> guard;
            if (gpuCullEnv) guard = std::make_unique<RestoreEnv>("TN_GPU_INSTANCE_CULL", gpuCullEnv);
            renderer = std::make_unique<Renderer>(ctx.getInstance(), ctx.getDevice(), ctx.getQueue(), events);
            renderer->setSize(128, 128);
            camera.position.set(0, 12, 14);
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();
            database.shadowMapEnabled = true;

            const auto addLight = [&](auto& light, LightShadow& shadow) {
                light.position.set(0, 10, 8);
                light.setCastShadow(true);
                shadow.mapSize = Vector2(128, 128);
                scene.add(light);
                scene.add(*light.target);
            };
            if (plainSun) addLight(sun, sun.shadow);
            else addLight(spot, *spot.shadow);

            auto mat = std::make_shared<Material>(MaterialType::Standard);
            floor = std::make_shared<Mesh>(makeBoxGeometry(40, 0.2, 16), mat);
            floor->position.y = -0.1;
            floor->setReceiveShadow(true);
            scene.add(*floor);

            boxes = std::make_shared<InstancedMesh>(makeBoxGeometry(0.9, 1.5, 0.9), mat, 32);
            for (uint32_t i = 0; i < 32; ++i) {
                Matrix4 m;
                m.makeTranslation(-15.5 + double(i), 0.75, 0.0);
                boxes->setMatrixAt(i, m);
            }
            boxes->setCastShadow(true);
            boxes->setReceiveShadow(true);
            scene.add(*boxes);
        }

        void renderAtTargetX(double x) {
            Object3D& target = plainSun ? *sun.target : *spot.target;
            target.position.set(x, 0, 0);
            target.updateMatrix();
            database.render(*renderer, scene, camera, {0, 0, 0, 1});
        }
    };

    Arm gpu, cpu;
    gpu.build(context, nullptr, plainSun);
    cpu.build(context, "0", plainSun);

    const auto compare = [](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b,
                            std::size_t& differing, std::size_t& maxChannel, std::size_t& covered, int& high) {
        differing = maxChannel = covered = 0;
        high = 0;
        if (a.empty() || a.size() != b.size()) {
            differing = std::max(a.size(), b.size());
            maxChannel = 255;
            return;
        }
        for (std::size_t p = 0; p + 3 < a.size(); p += 4) {
            int diff = 0;
            for (int c = 0; c < 4; ++c) diff = std::max(diff, std::abs(int(a[p + c]) - int(b[p + c])));
            if (diff != 0) {
                ++differing;
                maxChannel = std::max(maxChannel, std::size_t(diff));
            }
            covered += (a[p] + a[p + 1] + a[p + 2]) > 0;
            high = std::max(high, int(a[p]));
        }
    };

    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    const std::array<double, 3> targets{-6.0, 0.0, 6.0};
    for (std::size_t step = 0; step < targets.size(); ++step) {
        gpu.renderAtTargetX(targets[step]);
        cpu.renderAtTargetX(targets[step]);
        const auto gpuPixels = read(*gpu.renderer, gpu.events);
        const auto cpuPixels = read(*cpu.renderer, cpu.events);
        std::size_t differing = 0, maxChannel = 0, covered = 0;
        int high = 0;
        compare(gpuPixels, cpuPixels, differing, maxChannel, covered, high);
        const auto& stats = gpu.renderer->lastFrame();
        std::printf("shadow gpu cull step %zu (x=%.1f): gpuCulledDraws=%u instanceCopies=%u shadowRecorded=%u "
                    "covered=%zu high=%d differing=%zu maxChannel=%zu\n",
                    step, targets[step], stats.gpuCulledDraws, stats.instanceCopies, stats.shadowRecorded,
                    covered, high, differing, maxChannel);
        CHECK(covered > 500);
        CHECK(high > 32);
        CHECK(differing == 0);
        CHECK(stats.gpuCulledDraws >= 2);
        if (step >= 1) {
            CHECK(stats.instanceCopies == 0);
            CHECK(stats.shadowRecorded == 0);
        }
    }

    ScopeVerdict verdict;
    popScope(context.getDevice(), *gpu.renderer, gpu.events, verdict);
    if (!verdict.clean())
        std::fprintf(stderr, "shadow gpu cull WebGPU validation error: %s\n", verdict.message.c_str());
    CHECK(verdict.clean());
}

void spotLightGpuInstanceCullKeepsStorageCompact() { gpuInstanceCullKeepsShadow(false); }
void sunGpuInstanceCull() { gpuInstanceCullKeepsShadow(true); }

void virtualShadowMoverPagesCullRigidAndInstancedMovers() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    shadows::AtlasOptions atlas;
    atlas.clipExtents = {8, 32};
    atlas.mapSize = 512;
    atlas.pageTexels = 128;
    atlas.adaptiveRefresh = false;
    atlas.adaptiveCasterGate = false;
    atlas.followViewFocus = true;
    atlas.lightDistance = 60;
    atlas.depthRange = 120;
    atlas.staticAfterFrames = 4;

    struct Arm {
        Scene scene;
        PerspectiveCamera camera{60, 1, 0.5, 200};
        DirectionalLight sun{Color(1, 1, 1), 3};
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        std::shared_ptr<Mesh> floor, boxInside, boxOutside;
        std::shared_ptr<InstancedMesh> instanced;

        void build(mystral::webgpu::Context& ctx, const shadows::AtlasOptions& atlasOptions, const char* gpuCullEnv) {
            std::unique_ptr<RestoreEnv> guard;
            if (gpuCullEnv) guard = std::make_unique<RestoreEnv>("TN_GPU_INSTANCE_CULL", gpuCullEnv);
            renderer = std::make_unique<Renderer>(ctx.getInstance(), ctx.getDevice(), ctx.getQueue(), events);
            renderer->setSize(128, 128);
            camera.position.set(0, 12, 14);
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();
            database.shadowMapEnabled = true;
            database.batching = false;

            sun.position.set(2, 16, 1);
            sun.setCastShadow(true);
            sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(atlasOptions);
            scene.add(sun);

            auto mat = std::make_shared<Material>(MaterialType::Standard);
            floor = std::make_shared<Mesh>(makeBoxGeometry(80, 0.2, 80), mat);
            floor->position.y = -0.1;
            floor->setReceiveShadow(true);
            scene.add(*floor);

            boxInside = std::make_shared<Mesh>(makeBoxGeometry(1.4, 1.5, 1.4), mat);
            boxInside->position.set(0.0, 0.75, 0.0);
            boxInside->setCastShadow(true);
            scene.add(*boxInside);

            boxOutside = std::make_shared<Mesh>(makeBoxGeometry(1.4, 1.5, 1.4), mat);
            boxOutside->position.set(20.0, 0.75, 0.0);
            boxOutside->setCastShadow(true);
            scene.add(*boxOutside);

            instanced = std::make_shared<InstancedMesh>(makeBoxGeometry(0.9, 1.5, 0.9), mat, 32);
            for (uint32_t i = 0; i < 32; ++i) {
                Matrix4 m;
                m.makeTranslation(-23.25 + double(i) * 1.5, 0.75, -2.5);
                instanced->setMatrixAt(i, m);
            }
            instanced->setCastShadow(true);
            instanced->setReceiveShadow(true);
            scene.add(*instanced);
        }

        void stepAndRender(int step) {
            boxInside->position.z = 0.05 * double(step);
            boxInside->updateMatrix();
            boxOutside->position.z = 0.05 * double(step);
            boxOutside->updateMatrix();
            Matrix4 m0;
            m0.makeTranslation(-23.25, 0.75 + 0.02 * double(step), -2.5);
            instanced->setMatrixAt(0, m0);
            instanced->instanceMatrix->setNeedsUpdate();
            database.render(*renderer, scene, camera, {0, 0, 0, 1});
        }
    };

    Arm gpu, cpu;
    gpu.build(context, atlas, nullptr);
    cpu.build(context, atlas, "0");

    const auto compare = [](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b,
                            std::size_t& differing, std::size_t& maxChannel, std::size_t& covered, int& high) {
        differing = maxChannel = covered = 0;
        high = 0;
        if (a.empty() || a.size() != b.size()) {
            differing = std::max(a.size(), b.size());
            maxChannel = 255;
            return;
        }
        for (std::size_t p = 0; p + 3 < a.size(); p += 4) {
            int diff = 0;
            for (int c = 0; c < 4; ++c) diff = std::max(diff, std::abs(int(a[p + c]) - int(b[p + c])));
            if (diff != 0) {
                ++differing;
                maxChannel = std::max(maxChannel, std::size_t(diff));
            }
            covered += (a[p] + a[p + 1] + a[p + 2]) > 0;
            high = std::max(high, int(a[p]));
        }
    };

    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    for (int step = 0; step < 2; ++step) {
        gpu.stepAndRender(step);
        cpu.stepAndRender(step);
        const auto gpuPixels = read(*gpu.renderer, gpu.events);
        const auto cpuPixels = read(*cpu.renderer, cpu.events);
        std::size_t differing = 0, maxChannel = 0, covered = 0;
        int high = 0;
        compare(gpuPixels, cpuPixels, differing, maxChannel, covered, high);
        const auto& stats = gpu.renderer->lastFrame();
        const auto rows = gpu.renderer->shadowPlan();
        std::printf("vsm mover cull step %d: gpuCulledDraws=%u shadowDraws=%u shadowPlan=%zu covered=%zu high=%d "
                    "differing=%zu maxChannel=%zu\n",
                    step, stats.gpuCulledDraws, stats.shadowDraws, rows.size(), covered, high, differing, maxChannel);
        CHECK(covered > 1000);
        CHECK(high > 32);
        CHECK(differing == 0);
        if (step >= 1) {
            CHECK(stats.gpuCulledDraws >= 3);
            std::vector<std::size_t> moverPasses;
            for (const auto& r : rows) {
                if (r.mover && std::find(moverPasses.begin(), moverPasses.end(), r.pass) == moverPasses.end())
                    moverPasses.push_back(r.pass);
            }
            CHECK(moverPasses.size() == 2);
            if (moverPasses.size() == 2) {
                const auto hasInstances = [&](std::size_t pass, uint32_t count) {
                    return std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
                        return r.mover && r.pass == pass && r.instanceCount == count;
                    });
                };
                CHECK(hasInstances(moverPasses[0], 1));
                CHECK(!hasInstances(moverPasses[0], 2));
                CHECK(hasInstances(moverPasses[0], 32));
                CHECK(hasInstances(moverPasses[1], 1));
                CHECK(!hasInstances(moverPasses[1], 2));
                CHECK(hasInstances(moverPasses[1], 32));
            }
        }
    }

    ScopeVerdict verdict;
    popScope(context.getDevice(), *gpu.renderer, gpu.events, verdict);
    if (!verdict.clean())
        std::fprintf(stderr, "vsm mover cull WebGPU validation error: %s\n", verdict.message.c_str());
    CHECK(verdict.clean());
}

void spotLightShadowSelectsCoarserLodRung() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(128, 128);
    PerspectiveCamera camera(60, 1, 0.5, 120);
    camera.position.set(0, 6, 10);
    camera.lookAt(0, 0, -20);
    camera.updateProjectionMatrix();

    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 1};
    sun.position.set(4, 10, 4);
    sun.setCastShadow(true);
    sun.shadow.camera->setLayerMask(double(1 << 3));  // keep sun shadow map empty so shadowTriangles measures only spot
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {4, 16};
    atlas.mapSize = 512;
    atlas.pageTexels = 128;

    auto nearMat = std::make_shared<Material>(MaterialType::Standard);
    nearMat->roughness = 0.4;
    auto farMat = std::make_shared<Material>(MaterialType::Standard);
    farMat->roughness = 0.6;

    auto fineNear = makeBoxGeometry(0.6, 0.6, 0.6);
    auto fineFar = makeBoxGeometry(0.8, 0.8, 0.8);
    auto coarseNear = fineNear->clone();
    coarseNear->setIndexFromArray({0, 1, 2});
    auto coarseFar = fineFar->clone();
    coarseFar->setIndexFromArray({0, 1, 2});

    Mesh nearMesh{fineNear, nearMat};
    nearMesh.position.set(0, 0, -2.5);
    nearMesh.setCastShadow(true);
    nearMesh.setReceiveShadow(true);
    scene.add(nearMesh);

    Mesh farMesh{fineFar, farMat};
    farMesh.position.set(0, 0, -40);
    farMesh.setCastShadow(true);
    farMesh.setReceiveShadow(true);
    scene.add(farMesh);

    atlas.control->lods[nearMesh.id()] = shadows::ShadowLodChain{{coarseNear}, {0.05}};
    atlas.control->lods[farMesh.id()] = shadows::ShadowLodChain{{coarseFar}, {0.05}};
    sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    scene.add(sun);

    SpotLight spot{Color(1, 1, 1), 80, 80, 0.35};
    spot.position.set(0, 0, 0);
    spot.target->position.set(0, 0, -40);
    spot.setCastShadow(true);
    if (auto* spotCam = dynamic_cast<PerspectiveCamera*>(spot.shadow->camera.get())) {
        spotCam->near = 1;
        spotCam->far = 80;
        spotCam->updateProjectionMatrix();
    }
    spot.shadow->mapSize = Vector2(512, 512);
    scene.add(spot);
    scene.add(*spot.target);

    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    database.render(renderer, scene, camera, {0, 0, 0, 1});

    const auto& stats = renderer.lastFrame();
    const auto rows = renderer.shadowPlan();
    const void* nearStore = fineNear->index ? fineNear->index->store.get() : nullptr;
    const void* coarseStore = coarseFar->index ? coarseFar->index->store.get() : nullptr;
    std::printf("spot shadow lod: shadowDraws=%u shadowTriangles=%llu rows=%zu\n",
                stats.shadowDraws, static_cast<unsigned long long>(stats.shadowTriangles), rows.size());
    CHECK(stats.shadowDraws == 2);
    CHECK(stats.shadowTriangles == 13);  // near keeps 12-tri box; far switches to 1-tri coarse rung
    CHECK(std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
        return r.lamp && r.indices == nearStore;
    }));
    CHECK(std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
        return r.lamp && r.indices == coarseStore;
    }));
}

void gpuJointFragmentNodeMaterialAndBounds() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(128, 128);
    renderer.setPostGraph(g::add(
        g::texture("scene", g::uv()),
        g::vec4({g::swizzle(g::texture("metalness", g::uv()), "r"),
                 g::swizzle(g::texture("roughness", g::uv()), "g"), g::float_(0), g::float_(1)})));

    PerspectiveCamera camera(60, 1, 0.5, 120);
    camera.position.set(0, 2, 12);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    Scene scene;
    scene.enableTrackedTransform();

    auto makeSkinned = [&](const std::shared_ptr<Material>& mat, double x, std::shared_ptr<SkinnedMesh>& outMesh,
                           std::shared_ptr<Group>& outMover) {
        auto geometry = makeBoxGeometry(0.7, 0.7, 0.7);
        const auto vertices = geometry->attributes.at("position")->count();
        std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
        for (size_t i = 0; i < vertices; ++i) {
            indices[i * 4] = 2;
            weights[i * 4] = 1;
        }
        geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
        geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
        std::vector<std::shared_ptr<Bone>> bones;
        for (int j = 0; j < 3; ++j) {
            auto bone = std::make_shared<Bone>();
            bone->enableTrackedTransform();
            if (j) bones.back()->add(*bone);
            bones.push_back(bone);
        }
        bones[1]->position.y = 0.15;
        bones[2]->position.y = -0.15;
        auto placement = std::make_shared<Group>();
        placement->enableTrackedTransform();
        outMesh = std::make_shared<SkinnedMesh>(geometry, mat);
        outMesh->enableTrackedTransform();
        outMesh->setCastShadow(true);
        outMesh->setReceiveShadow(true);
        placement->add(*bones.front());
        placement->add(*outMesh);
        outMover = std::make_shared<Group>();
        outMover->enableTrackedTransform();
        outMover->position.set(x, 0, 0);
        outMover->add(*placement);
        scene.add(*outMover);
        auto skeleton = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
        Matrix4 bind;
        outMesh->bind(skeleton, &bind);
    };

    auto fragMat = std::make_shared<Material>(MaterialType::Standard, true);
    fragMat->roughness = 0.45;
    fragMat->metalness = 0.25;
    fragMat->nodes.emissiveNode = g::vec3({g::float_(0.1), g::float_(0.2), g::float_(0.3)});
    std::shared_ptr<SkinnedMesh> fragMesh, vertMesh;
    std::shared_ptr<Group> fragMover, vertMover;
    makeSkinned(fragMat, 0.0, fragMesh, fragMover);

    auto vertMat = std::make_shared<Material>(MaterialType::Standard, true);
    vertMat->nodes.positionNode = g::positionLocal();
    makeSkinned(vertMat, 4.0, vertMesh, vertMover);
    vertMesh->setCastShadow(false);

    SpotLight spot{Color(1, 1, 1), 80, 60, 0.35};
    spot.position.set(0, 4, -30);
    spot.target->position.set(0, 0, -40);
    spot.setCastShadow(true);
    if (auto* spotCam = dynamic_cast<PerspectiveCamera*>(spot.shadow->camera.get())) {
        spotCam->near = 1;
        spotCam->far = 50;
        spotCam->updateProjectionMatrix();
    }
    spot.shadow->mapSize.set(256, 256);
    scene.add(spot);
    scene.add(*spot.target);

    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    database.render(renderer, scene, camera, {0, 0, 0, 1});

    const DrawItem* fragDraw = nullptr;
    const DrawItem* vertDraw = nullptr;
    for (const auto& draw : database.drawn()) {
        if (draw.shadowObject == fragMesh.get()) fragDraw = &draw;
        if (draw.shadowObject == vertMesh.get()) vertDraw = &draw;
    }
    CHECK(fragDraw != nullptr && fragDraw->gpuJoints != nullptr);
    CHECK(vertDraw != nullptr && vertDraw->gpuJoints == nullptr);
    if (fragDraw && fragDraw->gpuJoints) {
        Box3 worldBox;
        CHECK(fragDraw->gpuJoints->rigWorldBox(fragDraw->gpuJointRig, 1, worldBox));
        CHECK(worldBox.min.x <= -0.3 && worldBox.max.x >= 0.3);
        CHECK(worldBox.min.y <= -0.3 && worldBox.max.y >= 0.3);
        CHECK(worldBox.min.z <= -0.3 && worldBox.max.z >= 0.3);
    }
    CHECK(renderer.lastFrame().shadowDraws == 0);

    spot.position.set(0, 4, 10);
    spot.target->position.set(0, 0, 0);
    scene.updateMatrixWorld(true);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(renderer.lastFrame().shadowDraws >= 1);

    ScopeVerdict verdict;
    popScope(context.getDevice(), renderer, events, verdict);
    if (!verdict.clean())
        std::fprintf(stderr, "gpu_joint_fragment_node_material_and_bounds validation error: %s\n", verdict.message.c_str());
    CHECK(verdict.clean());
}

void gpuJointMultiPrimitiveSharedSkeleton() {
    Scene scene;
    scene.enableTrackedTransform();
    PerspectiveCamera camera(50, 4.0 / 3, 0.1, 100);
    camera.position.set(0, 1.5, 10);
    camera.lookAt(0, 0.5, 0);
    camera.updateProjectionMatrix();

    auto makePartGeom = [](double dy, int boneIdx) {
        auto geometry = makeBoxGeometry(0.6, 0.6, 0.6);
        auto pos = geometry->attributes.at("position");
        for (uint64_t i = 0; i < pos->count(); ++i) pos->setY(i, pos->getY(i) + dy);
        pos->setNeedsUpdate();
        const auto vertices = pos->count();
        std::vector<double> indices(vertices * 4, 0), weights(vertices * 4, 0);
        for (size_t i = 0; i < vertices; ++i) {
            indices[i * 4] = boneIdx;
            weights[i * 4] = 1;
        }
        geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
        geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
        return geometry;
    };

    auto geomA = makePartGeom(0.0, 1);
    auto geomB = makePartGeom(1.4, 2);
    auto matA = std::make_shared<Material>(MaterialType::Standard);
    matA->color.setRGB(0.8, 0.2, 0.2);
    auto matB = std::make_shared<Material>(MaterialType::Standard);
    matB->color.setRGB(0.2, 0.6, 0.9);

    auto sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 2.0);
    sun->position.set(4, 8, 4);
    sun->setCastShadow(true);
    auto atlas = std::make_shared<shadows::AtlasOptions>();
    atlas->clipExtents = {12.0, 32.0};
    atlas->mapSize = 256;
    atlas->pageTexels = 64;
    atlas->border = 2;
    sun->shadow.virtualShadow = atlas;
    scene.add(*sun);

    std::vector<std::shared_ptr<SkinnedMesh>> partsA, partsB;
    std::vector<std::shared_ptr<Object3D>> keep;
    for (int i = 0; i < 4; ++i) {
        auto holder = std::make_shared<Group>();
        holder->enableTrackedTransform();
        holder->position.x = (i - 1.5) * 2.0;
        auto armature = std::make_shared<Group>();
        armature->enableTrackedTransform();
        auto meshGroup = std::make_shared<Group>();
        meshGroup->enableTrackedTransform();
        auto smA = std::make_shared<SkinnedMesh>(geomA, matA);
        auto smB = std::make_shared<SkinnedMesh>(geomB, matB);
        smA->enableTrackedTransform();
        smB->enableTrackedTransform();
        smA->setCastShadow(true);
        smB->setCastShadow(true);
        meshGroup->add(*smA);
        meshGroup->add(*smB);

        std::vector<std::shared_ptr<Bone>> bones;
        for (int b = 0; b < 3; ++b) {
            auto bone = std::make_shared<Bone>();
            bone->enableTrackedTransform();
            if (b > 0) bones.back()->add(*bone);
            bones.push_back(bone);
        }
        bones[1]->position.y = 0.2;
        bones[2]->position.y = 0.4;
        armature->add(*meshGroup);
        armature->add(*bones.front());
        holder->add(*armature);
        scene.add(*holder);
        auto skeleton = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
        Matrix4 bind;
        smA->bind(skeleton, &bind);
        smB->bind(skeleton, &bind);
        partsA.push_back(smA);
        partsB.push_back(smB);
        keep.insert(keep.end(), {holder, armature, meshGroup, smA, smB});
        for (const auto& b : bones) keep.push_back(b);
    }

    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(128, 96);
    RenderDatabase database;
    database.shadowMapEnabled = true;

    scene.updateMatrixWorld(true);
    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    database.render(renderer, scene, camera, {0, 0, 0, 1});

    std::shared_ptr<GpuJointScene> plan;
    std::size_t mainBatches = 0, totalInstances = 0;
    for (const auto& draw : database.drawn()) {
        if (draw.mainPass && draw.gpuJoints) {
            plan = draw.gpuJoints;
            ++mainBatches;
            totalInstances += draw.instanceCount;
            CHECK(draw.gpuJointRigs.size() == 4);
        }
    }
    CHECK(plan != nullptr);
    CHECK(mainBatches == 2);
    CHECK(totalInstances == 8);
    if (plan) {
        CHECK(plan->rigs.size() == 4);
        CHECK(plan->parents.size() == 12);  // 4 skeletons x 3 bones once (not 8x3=24)
        CHECK(plan->current());
        for (int i = 0; i < 4; ++i) {
            CHECK(plan->byMesh.count(partsA[i].get()) == 1);
            CHECK(plan->byMesh.count(partsB[i].get()) == 1);
            CHECK(plan->byMesh.at(partsA[i].get()) == plan->byMesh.at(partsB[i].get()));
            Box3 combined;
            CHECK(plan->rigWorldBox(uint32_t(i), 1, combined));
            CHECK(combined.max.y > 1.8);  // spans partB's higher geometry too
        }
        for (const auto& rig : plan->rigs) {
            CHECK(rig.parts.size() == 2);
        }
    }
    ScopeVerdict verdict;
    popScope(context.getDevice(), renderer, events, verdict);
    CHECK(verdict.clean());

    // glTF `Scene -> [ Armature -> root Bone, Mannequin -> [SM0, SM1] ]` sibling armature wrapper
    // under a Group holder whose own transform escaped (`flags[2] = 1`).
    {
        Scene gltfScene;
        gltfScene.enableTrackedTransform();
        auto gltfSun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 2.0);
        gltfSun->position.set(4, 8, 4);
        gltfSun->setCastShadow(true);
        auto gltfAtlas = std::make_shared<shadows::AtlasOptions>();
        gltfAtlas->clipExtents = {12.0, 32.0};
        gltfAtlas->mapSize = 256;
        gltfAtlas->pageTexels = 64;
        gltfAtlas->border = 2;
        gltfAtlas->autoDepth = true;
        gltfSun->shadow.virtualShadow = gltfAtlas;
        gltfScene.add(*gltfSun);
        std::vector<std::shared_ptr<Object3D>> armatures;
        std::shared_ptr<Bone> movedBone;
        std::vector<std::shared_ptr<SkinnedMesh>> gltfPartsA, gltfPartsB;
        std::vector<std::shared_ptr<Object3D>> gltfKeep;
        for (int i = 0; i < 4; ++i) {
            auto holder = std::make_shared<Group>();
            holder->enableTrackedTransform();
            holder->ownTransformTracking()[2] = 1;
            holder->position.x = (i - 1.5) * 2.0;
            auto placement = std::make_shared<Group>();
            placement->enableTrackedTransform();
            auto armature = std::make_shared<Group>();
            armature->enableTrackedTransform();
            auto meshGroup = std::make_shared<Group>();
            meshGroup->enableTrackedTransform();
            auto smA = std::make_shared<SkinnedMesh>(geomA, matA);
            auto smB = std::make_shared<SkinnedMesh>(geomB, matB);
            smA->enableTrackedTransform();
            smB->enableTrackedTransform();
            smA->setCastShadow(true);
            smB->setCastShadow(true);
            meshGroup->add(*smA);
            meshGroup->add(*smB);

            std::vector<std::shared_ptr<Bone>> bones;
            for (int b = 0; b < 3; ++b) {
                auto bone = std::make_shared<Bone>();
                bone->enableTrackedTransform();
                if (b > 0) bones.back()->add(*bone);
                bones.push_back(bone);
            }
            bones[1]->position.y = 0.2;
            bones[2]->position.y = 0.4;
            if (i == 0) movedBone = bones[1];
            armature->add(*bones.front());
            placement->add(*armature);
            placement->add(*meshGroup);
            holder->add(*placement);
            gltfScene.add(*holder);
            auto skeleton = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
            Matrix4 bind;
            smA->bind(skeleton, &bind);
            smB->bind(skeleton, &bind);
            armatures.push_back(armature);
            gltfPartsA.push_back(smA);
            gltfPartsB.push_back(smB);
            gltfKeep.insert(gltfKeep.end(), {holder, placement, armature, meshGroup, smA, smB});
            for (const auto& b : bones) gltfKeep.push_back(b);
        }
        auto gltfFloor = std::make_shared<Mesh>(makeBoxGeometry(30, 0.2, 30), matA);
        gltfFloor->position.y = -0.1;
        gltfFloor->setReceiveShadow(true);
        gltfScene.add(*gltfFloor);

        Renderer gltfRenderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        gltfRenderer.setSize(128, 96);
        RenderDatabase gltfDb;
        gltfDb.shadowMapEnabled = true;
        gltfScene.updateMatrixWorld(true);
        wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
        gltfDb.render(gltfRenderer, gltfScene, camera, {0, 0, 0, 1});
        CHECK(gltfRenderer.lastFrame().shadowGroupRows > 0);

        std::shared_ptr<GpuJointScene> gltfPlan;
        std::size_t gltfBatches = 0, gltfInstances = 0;
        for (const auto& draw : gltfDb.drawn()) {
            if (draw.mainPass && draw.gpuJoints) {
                gltfPlan = draw.gpuJoints;
                ++gltfBatches;
                gltfInstances += draw.instanceCount;
                CHECK(draw.gpuJointRigs.size() == 4);
            }
        }
        CHECK(gltfPlan != nullptr);
        CHECK(gltfBatches == 2);
        CHECK(gltfInstances == 8);
        if (gltfPlan) {
            CHECK(gltfPlan->rigs.size() == 4);
            CHECK(gltfPlan->parents.size() == 12);
            CHECK(gltfPlan->current());
            for (int i = 0; i < 4; ++i) {
                CHECK(gltfPlan->rigs[i].hasArmature);
                CHECK(gltfPlan->byMesh.at(gltfPartsA[i].get()) == gltfPlan->byMesh.at(gltfPartsB[i].get()));
            }
            CHECK(movedBone != nullptr);
            movedBone->rotation.z = 0.25;
            gltfScene.updateMatrixWorld(true);
            gltfDb.render(gltfRenderer, gltfScene, camera, {0, 0, 0, 1});
            CHECK(gltfRenderer.lastFrame().shadowGroupRows > 0);
            CHECK(gltfPlan->current());
            armatures[0]->position.x = 1.0;
            CHECK(!gltfPlan->current());
        }
        ScopeVerdict gltfVerdict;
        popScope(context.getDevice(), gltfRenderer, events, gltfVerdict);
        CHECK(gltfVerdict.clean());
    }
}

void gpuJointBatchFrustumAndSpotCull() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    auto rigGeom = makeBoxGeometry(0.6, 0.9, 0.6);
    const auto verts = rigGeom->attributes.at("position")->count();
    std::vector<double> skinIdx(verts * 4, 0), skinWgt(verts * 4, 0);
    for (std::size_t i = 0; i < verts; ++i) {
        skinIdx[i * 4] = 1;
        skinWgt[i * 4] = 1;
    }
    rigGeom->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, skinIdx, 4));
    rigGeom->setAttribute("skinWeight", BufferAttribute::fromFloats(skinWgt, 4));

    auto rigMat = std::make_shared<Material>(MaterialType::Standard);
    rigMat->color.setRGB(0.85, 0.35, 0.25);
    rigMat->roughness = 0.5;
    auto floorMat = std::make_shared<Material>(MaterialType::Standard);
    floorMat->color.setRGB(0.65, 0.68, 0.72);
    floorMat->roughness = 0.8;

    struct Arm {
        Scene scene;
        PerspectiveCamera camera{35, 1, 0.5, 60};
        SpotLight spot{Color(1, 1, 1), 120, 40, 0.25};
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        std::vector<std::shared_ptr<Object3D>> keep;
        std::vector<std::shared_ptr<Bone>> movedBones;

        void init(mystral::webgpu::Context& ctx, const std::shared_ptr<BufferGeometry>& geom,
                  const std::shared_ptr<Material>& mat, const std::shared_ptr<Material>& groundMat) {
            renderer = std::make_unique<Renderer>(ctx.getInstance(), ctx.getDevice(), ctx.getQueue(), events);
            renderer->setSize(128, 128);
            camera.position.set(0, 2.5, 7.5);
            camera.lookAt(0, 0.2, 0);
            camera.updateProjectionMatrix();
            database.shadowMapEnabled = true;

            scene.enableTrackedTransform();
            spot.position.set(0, 7, 3);
            spot.target->position.set(0, 0, 0);
            spot.setCastShadow(true);
            spot.shadow->mapSize = Vector2(256, 256);
            scene.add(spot);
            scene.add(*spot.target);

            auto floor = std::make_shared<Mesh>(makeBoxGeometry(80, 0.2, 40), groundMat);
            floor->position.set(0, -0.55, 0);
            floor->setReceiveShadow(true);
            scene.add(*floor);
            keep.push_back(floor);

            const std::array<double, 4> xs{-0.85, 0.85, -24.0, 24.0};
            for (int i = 0; i < 4; ++i) {
                auto placement = std::make_shared<Group>();
                placement->enableTrackedTransform();
                placement->position.set(xs[std::size_t(i)], 0.0, 0.0);
                auto sm = std::make_shared<SkinnedMesh>(geom, mat);
                sm->enableTrackedTransform();
                sm->setCastShadow(true);
                sm->setReceiveShadow(true);
                // Keep all four rigs in one gpuJoints batch so Renderer tests per-rig main + spot culling.
                sm->frustumCulled = false;
                std::vector<std::shared_ptr<Bone>> bones;
                for (int b = 0; b < 3; ++b) {
                    auto bone = std::make_shared<Bone>();
                    bone->enableTrackedTransform();
                    if (b > 0) bones.back()->add(*bone);
                    bones.push_back(bone);
                }
                bones[1]->position.y = 0.25;
                bones[2]->position.y = 0.35;
                movedBones.push_back(bones[1]);
                placement->add(*bones.front());
                placement->add(*sm);
                scene.add(*placement);
                auto skel = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
                Matrix4 bind;
                sm->bind(skel, &bind);
                keep.insert(keep.end(), {placement, sm});
                for (const auto& b : bones) keep.push_back(b);
            }
            scene.updateMatrixWorld(true);
        }

        void renderFrame(double poseZ) {
            for (const auto& b : movedBones) b->rotation.z = poseZ;
            scene.updateMatrixWorld(true);
            database.render(*renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        }
    };

    Arm culled, unculled;
    culled.init(context, rigGeom, rigMat, floorMat);
    unculled.init(context, rigGeom, rigMat, floorMat);

    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    for (int f = 0; f < 2; ++f) {
        culled.renderFrame(0.15 * (f + 1));
        {
            RestoreEnv mainOff("TN_INSTANCE_CULL", "0");
            RestoreEnv shadowOff("TN_SHADOW_INSTANCE_CULL", "0");
            unculled.renderFrame(0.15 * (f + 1));
        }
    }

    const auto culledPx = read(*culled.renderer, culled.events);
    const auto unculledPx = read(*unculled.renderer, unculled.events);
    std::size_t differing = 0, covered = 0;
    for (std::size_t p = 0; p + 3 < culledPx.size() && p + 3 < unculledPx.size(); p += 4) {
        int diff = 0;
        for (int c = 0; c < 4; ++c) diff = std::max(diff, std::abs(int(culledPx[p + c]) - int(unculledPx[p + c])));
        if (diff > 2) ++differing;
        covered += (culledPx[p] + culledPx[p + 1] + culledPx[p + 2]) > 40;
    }

    const auto& cs = culled.renderer->lastFrame();
    const auto& us = unculled.renderer->lastFrame();
    std::printf("gpuJointBatch cull: culled mainInst=%u shadowInst=%u shadowTris=%llu, unculled mainInst=%u shadowInst=%u shadowTris=%llu, covered=%zu differing=%zu\n",
                cs.mainSkinned.instances, cs.shadowSkinned.instances, static_cast<unsigned long long>(cs.shadowTriangles),
                us.mainSkinned.instances, us.shadowSkinned.instances, static_cast<unsigned long long>(us.shadowTriangles),
                covered, differing);
    CHECK(cs.mainSkinned.batches == 1);
    CHECK(us.mainSkinned.batches == 1);
    CHECK(cs.mainSkinned.instances == 2);
    CHECK(us.mainSkinned.instances == 4);
    CHECK(cs.shadowSkinned.instances == 2);
    CHECK(us.shadowSkinned.instances == 4);
    CHECK(cs.shadowTriangles < us.shadowTriangles);
    CHECK(covered > 100);
    CHECK(differing == 0);

    ScopeVerdict verdict;
    popScope(context.getDevice(), *culled.renderer, culled.events, verdict);
    if (!verdict.clean())
        std::fprintf(stderr, "gpuJointBatch cull WebGPU validation error: %s\n", verdict.message.c_str());
    CHECK(verdict.clean());
}

void gpuCullObbFrustum() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    struct Arm {
        Scene scene;
        PerspectiveCamera camera{45, 1, 0.5, 60};
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        std::shared_ptr<InstancedMesh> bars;

        void build(mystral::webgpu::Context& ctx, const char* gpuCullEnv) {
            std::unique_ptr<RestoreEnv> guard;
            if (gpuCullEnv) guard = std::make_unique<RestoreEnv>("TN_GPU_INSTANCE_CULL", gpuCullEnv);
            renderer = std::make_unique<Renderer>(ctx.getInstance(), ctx.getDevice(), ctx.getQueue(), events);
            renderer->setSize(96, 96);
            camera.position.set(0, 0, 10);
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();
            // Thin along Y/Z, long along X (halfExtent X = 4.0 -> bounding sphere radius ~4.03):
            // Instance 0 sits centered in view; Instance 1 is shifted in Y just past the top frustum plane
            // so its OBB is strictly outside while a loose sphere of radius 4.03 would still intersect.
            auto mat = std::make_shared<Material>(MaterialType::Basic);
            mat->color.setRGB(0.2, 0.8, 0.4);
            bars = std::make_shared<InstancedMesh>(makeBoxGeometry(8.0, 0.2, 0.2), mat, 2);
            bars->frustumCulled = false;
            Matrix4 m0, m1;
            m0.makeTranslation(0, 0, 0);
            m1.makeTranslation(0, 6.2, 0);
            bars->setMatrixAt(0, m0);
            bars->setMatrixAt(1, m1);
            scene.add(*bars);
            scene.updateMatrixWorld(true);
        }
    };

    Arm gpu, cpu;
    gpu.build(context, nullptr);
    cpu.build(context, "0");

    for (int f = 0; f < 2; ++f) {
        gpu.database.render(*gpu.renderer, gpu.scene, gpu.camera, {0, 0, 0, 1});
        cpu.database.render(*cpu.renderer, cpu.scene, cpu.camera, {0, 0, 0, 1});
    }

    uint32_t surviving = UINT32_MAX;
    bool readOk = false;
    CHECK(gpu.renderer->readGpuCullArgs(1, [&](GpuReadStatus status, std::vector<uint8_t> bytes) {
        if (status == GpuStatus::Ok && bytes.size() >= 8) {
            std::memcpy(&surviving, bytes.data() + sizeof(uint32_t), sizeof(surviving));
        }
        readOk = true;
    }) == GpuStatus::Ok);
    for (int i = 0; i < 5000 && !readOk; ++i) {
        gpu.renderer->poll();
        gpu.events.drain();
        if (!readOk) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(readOk);

    const auto gpuPx = read(*gpu.renderer, gpu.events);
    const auto cpuPx = read(*cpu.renderer, cpu.events);
    std::size_t differing = 0, covered = 0;
    for (std::size_t p = 0; p + 3 < gpuPx.size() && p + 3 < cpuPx.size(); p += 4) {
        int diff = 0;
        for (int c = 0; c < 4; ++c) diff = std::max(diff, std::abs(int(gpuPx[p + c]) - int(cpuPx[p + c])));
        if (diff > 2) ++differing;
        covered += (gpuPx[p + 1] > 40);
    }
    std::printf("gpuCull OBB: surviving=%u/2 covered=%zu differing=%zu\n", surviving, covered, differing);
    CHECK(surviving == 1);
    CHECK(covered > 100);
    CHECK(differing == 0);
}

void fastQuadRttSharedEncoder() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    OrthographicCamera camera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    camera.updateMatrixWorld();

    const auto readTarget = [&](RenderTarget& rt) {
        std::array<float, 4> rgba{-1, -1, -1, -1};
        bool done = false;
        CHECK(readRenderTarget(rt, 4, 4, 1, 1, [&](GpuStatus status, std::vector<uint8_t> bytes) {
            if (status == GpuStatus::Ok && bytes.size() == 8)
                for (int c = 0; c < 4; ++c) {
                    uint16_t bits = 0;
                    std::memcpy(&bits, bytes.data() + c * 2, 2);
                    rgba[c] = halfToFloat(bits);
                }
            done = true;
        }) == GpuStatus::Ok);
        for (int i = 0; i < 5000 && !done; ++i) {
            renderer.poll();
            events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        return rgba;
    };

    const auto rtA = RenderTarget::make(16, 16, kTextureHalfFloatType);
    const auto rtB = RenderTarget::make(16, 16, kTextureHalfFloatType);

    const auto uVal = g::uniform("quadColorA", shader::Type::vec(4), {0.25f, 0.5f, 0.75f, 1.0f});
    auto matA = std::make_shared<Material>(MaterialType::Basic, true);
    matA->rawNodeMaterial = true;
    matA->nodes.fragmentNode = uVal;
    Mesh quadA(makePlaneGeometry(2, 2), matA);
    quadA.updateMatrixWorld(true);

    auto matB = std::make_shared<Material>(MaterialType::Basic, true);
    matB->rawNodeMaterial = true;
    matB->nodes.fragmentNode = g::mul(g::objectTexture(rtA->texture, "nodeMapSrcA", g::uv()), g::float_(0.5f));
    Mesh quadB(makePlaneGeometry(2, 2), matB);
    quadB.updateMatrixWorld(true);

    // Frame 0 warms fastQuad caches; frame 1+ updates uVal, runs both targets + main frame (with shadowMap=true).
    CHECK(renderToTarget(renderer, *rtA, quadA, camera, {0, 0, 0, 1}, true).empty());
    CHECK(renderToTarget(renderer, *rtB, quadB, camera, {0, 0, 0, 1}, true).empty());
    renderer.render({}, CameraState{}, LightState{}, {0, 0, 0, 1});
    (void)readTarget(*rtB);

    g::setUniformValues(uVal, {0.8f, 0.4f, 0.2f, 1.0f});
    const uint64_t submitsBefore = GpuResources::queueSubmits();
    CHECK(renderToTarget(renderer, *rtA, quadA, camera, {0, 0, 0, 1}, true).empty());
    CHECK(renderToTarget(renderer, *rtB, quadB, camera, {0, 0, 0, 1}, true).empty());
    CHECK(GpuResources::queueSubmits() == submitsBefore);  // both passes stay in shared target encoder until flush/read
    const auto gotB = readTarget(*rtB);
    CHECK(std::abs(gotB[0] - 0.4f) < 0.01f);
    CHECK(std::abs(gotB[1] - 0.2f) < 0.01f);
    CHECK(std::abs(gotB[2] - 0.1f) < 0.01f);

    // Ping-pong back into rtA in the same batch before flush must auto-flush and see the latest color.
    g::setUniformValues(uVal, {0.6f, 0.3f, 0.9f, 1.0f});
    CHECK(renderToTarget(renderer, *rtA, quadA, camera, {0, 0, 0, 1}, true).empty());
    g::setUniformValues(uVal, {0.2f, 0.8f, 0.4f, 1.0f});
    CHECK(renderToTarget(renderer, *rtA, quadA, camera, {0, 0, 0, 1}, true).empty());
    const auto gotA = readTarget(*rtA);
    CHECK(std::abs(gotA[0] - 0.2f) < 0.01f);
    CHECK(std::abs(gotA[1] - 0.8f) < 0.01f);
    CHECK(std::abs(gotA[2] - 0.4f) < 0.01f);
}

void virtualShadowEmptyMoverPassDroppedForWeb() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events, RenderFeatures::web());
    RenderDatabase database(RenderFeatures::web());
    database.shadowMapEnabled = true;
    renderer.setSize(128, 128);

    PerspectiveCamera camera(75, 1, 0.5, 200);
    camera.position.set(0, 18, 0.5);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 3};
    sun.position.set(0, 20, 0.01);
    sun.setCastShadow(true);
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {8, 32, 96};
    atlas.mapSize = 256;
    atlas.pageTexels = 64;
    atlas.moverMapSize = 256;
    atlas.shadowLodBias = 1.0;
    std::string error;
    const auto built = shadows::PageAtlas::create(atlas, error);
    CHECK(built.has_value());
    if (!built) return;
    const int pageCount = built->pageCount();
    sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    scene.add(sun);

    auto material = std::make_shared<Material>(MaterialType::Standard);
    Mesh floor{makeBoxGeometry(120, 0.2, 120), material};
    floor.position.y = -0.1;
    floor.setReceiveShadow(true);
    scene.add(floor);

    Mesh boxInside{makeBoxGeometry(1, 2, 1), material};
    boxInside.setCastShadow(true);
    scene.add(boxInside);

    Mesh boxMid{makeBoxGeometry(1, 3, 1), material};
    boxMid.setCastShadow(true);
    scene.add(boxMid);

    std::vector<Renderer::ShadowPlanRow> rows;
    for (int step = 0; step < 5; ++step) {
        boxInside.position.set(0, 1, 0.2 * step);
        boxMid.position.set(10, 1.5, 0.2 * step);
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera);
        rows = renderer.shadowPlan();
    }

    std::vector<std::size_t> moverPasses;
    for (const auto& r : rows) {
        if (r.mover && std::find(moverPasses.begin(), moverPasses.end(), r.pass) == moverPasses.end())
            moverPasses.push_back(r.pass);
    }
    // Level 0 draws boxInside, level 1 draws boxMid (non-empty even on web + shadowLodBias), level 2 is empty & dropped.
    CHECK(moverPasses.size() == 2);
    if (moverPasses.size() == 2) {
        const auto hasCaster = [&](std::size_t pass, uint64_t key) {
            return std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
                if (!r.mover || r.pass != pass) return false;
                if (r.key == key) return true;
                return std::any_of(r.members.begin(), r.members.end(), [&](const auto& m) { return m.key == key; });
            });
        };
        CHECK(hasCaster(moverPasses[0], boxInside.id()));
        CHECK(!hasCaster(moverPasses[0], boxMid.id()));
        CHECK(hasCaster(moverPasses[1], boxMid.id()));
        CHECK(!hasCaster(moverPasses[1], boxInside.id()));
    }
    const auto table = renderer.vsmTableForTest(0);
    const std::size_t moverBase = (3 * 9 + std::size_t(pageCount)) * 4;
    CHECK(table.size() == moverBase + (3 + 2) * 4);
    if (table.size() == moverBase + (3 + 2) * 4) {
        CHECK(table[moverBase + 0 * 4 + 3] == 1.0f);
        CHECK(table[moverBase + 1 * 4 + 3] == 1.0f);
        CHECK(table[moverBase + 2 * 4 + 3] == 0.0f);
    }

    const auto withMid = read(renderer, events);
    boxMid.setVisible(false);
    boxInside.position.set(0, 1, 1.0);
    scene.updateMatrixWorld(true);
    database.render(renderer, scene, camera);
    const auto withoutMid = read(renderer, events);
    CHECK(withMid.size() == withoutMid.size() && withMid != withoutMid);
}

void skinIdentityBindParity() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    const auto renderArm = [&](bool identityBind) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        RenderDatabase database;
        database.shadowMapEnabled = true;
        renderer.setSize(160, 120);

        PerspectiveCamera camera(50, 160.0 / 120.0, 0.5, 100);
        camera.position.set(0, 3.8, 10.5);
        camera.lookAt(0, 0.9, 0);
        camera.updateProjectionMatrix();

        Scene scene;
        DirectionalLight sun{Color(1, 1, 1), 3};
        sun.position.set(5, 10, 6);
        sun.setCastShadow(true);
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {16};
        atlas.mapSize = 256;
        atlas.pageTexels = 128;
        sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(sun);

        auto mat = std::make_shared<Material>(MaterialType::Standard);
        auto floor = std::make_shared<Mesh>(makeBoxGeometry(30, 0.2, 30), mat);
        floor->position.y = -0.1;
        floor->setReceiveShadow(true);
        scene.add(*floor);

        auto geom = makeBoxGeometry(0.65, 1.2, 0.65);
        const std::size_t verts = geom->attributes.at("position")->count();
        std::vector<double> indices(verts * 4, 0.0), weights(verts * 4, 0.0);
        for (std::size_t v = 0; v < verts; ++v) {
            indices[v * 4 + 0] = 0; indices[v * 4 + 1] = 1; indices[v * 4 + 2] = 2; indices[v * 4 + 3] = 3;
            const std::size_t mode = v % 3;
            if (mode == 0) { weights[v * 4 + 0] = 1.0; }
            else if (mode == 1) { weights[v * 4 + 0] = 0.6; weights[v * 4 + 1] = 0.4; }
            else { weights[v * 4 + 0] = 0.4; weights[v * 4 + 1] = 0.3; weights[v * 4 + 2] = 0.2; weights[v * 4 + 3] = 0.1; }
        }
        geom->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, indices, 4));
        geom->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));

        const double scale = identityBind ? 1.0 : 2.0;
        Matrix4 bindMat;
        bindMat.makeScale(scale, scale, scale);
        std::vector<std::shared_ptr<Object3D>> keep{floor};
        std::vector<Bone*> rootBones;
        for (int r = 0; r < 4; ++r) {
            auto b0 = std::make_shared<Bone>();
            auto b1 = std::make_shared<Bone>();
            auto b2 = std::make_shared<Bone>();
            auto b3 = std::make_shared<Bone>();
            b0->position.set(scale * (-3.0 + 2.0 * r), scale * 0.6, 0);
            b0->rotation.set(0.15, 0.25 * (r + 1), -0.2);
            b1->position.set(0, scale * 0.15, scale * 0.08);
            b1->rotation.set(0.25, -0.1, 0.3);
            b2->position.set(scale * 0.1, 0, scale * -0.05);
            b2->rotation.set(-0.2, 0.2, 0.15);
            b3->position.set(scale * -0.08, scale * -0.1, 0);
            b3->rotation.set(0.1, -0.25, 0.2);
            b0->add(*b1); b1->add(*b2); b2->add(*b3);
            scene.add(*b0);

            auto skeleton = std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{b0, b1, b2, b3});
            auto mesh = std::make_shared<SkinnedMesh>(geom, mat);
            mesh->frustumCulled = false;
            mesh->setCastShadow(true);
            scene.add(*mesh);
            scene.updateMatrixWorld(true);
            mesh->bind(skeleton, &bindMat);
            mesh->attached = false;
            skeleton->boneInverses.assign(4, Matrix4{});
            rootBones.push_back(b0.get());
            keep.insert(keep.end(), {b0, b1, b2, b3, mesh});
        }
        Renderer::FrameStats stats{};
        for (int f = 0; f < 3; ++f) {
            for (Bone* b0 : rootBones) b0->position.z = scale * 0.15 * f;
            scene.updateMatrixWorld(true);
            database.render(renderer, scene, camera);
            stats = renderer.lastFrame();
        }
        return std::pair{read(renderer, events), stats};
    };

    const auto [fastPixels, fastStats] = renderArm(true);
    const auto [slowPixels, slowStats] = renderArm(false);
    CHECK(fastStats.shadowGroupRows > 0 && slowStats.shadowGroupRows > 0);
    CHECK(fastPixels.size() == slowPixels.size() && !fastPixels.empty());
    int maxDiff = 0;
    for (std::size_t i = 0; i < fastPixels.size(); ++i)
        maxDiff = std::max(maxDiff, std::abs(int(fastPixels[i]) - int(slowPixels[i])));
    CHECK(maxDiff <= 2);
}

void instancedLodCarrierCastsUnifiedStaticShadow() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    auto baseGeom = makeBoxGeometry(0.8, 2.0, 0.8);
    auto farGeom = makeBoxGeometry(0.5, 1.2, 0.5);
    auto mat = std::make_shared<Material>(MaterialType::Standard);
    mat->color.setRGB(0.25, 0.65, 0.3);
    mat->roughness = 0.8;
    auto floorMat = std::make_shared<Material>(MaterialType::Standard);
    floorMat->color.setRGB(0.7, 0.72, 0.74);
    floorMat->roughness = 0.9;

    const auto setupSun = [](Scene& scene) {
        auto sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 3);
        sun->position.set(6, 14, 5);
        sun->setCastShadow(true);
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {16, 48};
        atlas.mapSize = 256;
        atlas.pageTexels = 128;
        atlas.moverMapSize = 256;
        sun->shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
        scene.add(*sun);
        return sun;
    };

    // Arm A: projection::InstancedBatch with authored LOD partitions crossing FAR_LOD.
    EventQueue evA;
    Renderer rendA(context.getInstance(), context.getDevice(), context.getQueue(), evA);
    RenderDatabase dbA;
    dbA.shadowMapEnabled = true;
    rendA.setSize(160, 120);

    Scene sceneA;
    auto sunA = setupSun(sceneA);
    auto floorA = std::make_shared<Mesh>(makeBoxGeometry(80, 0.2, 80), floorMat);
    floorA->position.set(0, -0.1, 0);
    floorA->setReceiveShadow(true);
    sceneA.add(*floorA);

    projection::Verdict verdict;
    projection::BatchOptions opts;
    opts.geometry = baseGeom;
    opts.material = mat;
    opts.lods = std::vector<projection::AuthoredLod>{{20.0, farGeom}};
    auto batch = projection::InstancedBatch::create(std::move(opts), verdict);
    CHECK(verdict.ok);
    if (!batch) return;
    for (int ix = -1; ix <= 2; ++ix) {
        for (int iz = -1; iz <= 2; ++iz) {
            const std::array<double, 3> pos{ix * 3.0 - 1.5, 1.0, iz * 3.0 - 1.5};
            uint32_t idx = 0;
            batch->place({.position = pos}, idx);
        }
    }
    projection::BuildOptions buildOpts;
    buildOpts.castShadow = true;
    buildOpts.receiveShadow = true;
    buildOpts.parent = &sceneA;
    auto built = batch->build(buildOpts);
    CHECK(built.verdict.ok && built.mesh != nullptr && !batch->partitions().empty());
    if (!built.mesh) return;
    for (const auto& child : batch->partitions()) CHECK(child->castShadow());

    // Arm B: control plain InstancedMesh with baseGeom and identical placements.
    EventQueue evB;
    Renderer rendB(context.getInstance(), context.getDevice(), context.getQueue(), evB);
    RenderDatabase dbB;
    dbB.shadowMapEnabled = true;
    rendB.setSize(160, 120);

    Scene sceneB;
    auto sunB = setupSun(sceneB);
    auto floorB = std::make_shared<Mesh>(makeBoxGeometry(80, 0.2, 80), floorMat);
    floorB->position.set(0, -0.1, 0);
    floorB->setReceiveShadow(true);
    sceneB.add(*floorB);
    auto plainInst = std::make_shared<InstancedMesh>(baseGeom, mat, 16);
    plainInst->setCastShadow(true);
    plainInst->setReceiveShadow(true);
    plainInst->frustumCulled = false;
    {
        uint32_t k = 0;
        Matrix4 m;
        for (int ix = -1; ix <= 2; ++ix) {
            for (int iz = -1; iz <= 2; ++iz) {
                m.makeTranslation(ix * 3.0 - 1.5, 1.0, iz * 3.0 - 1.5);
                plainInst->setMatrixAt(k++, m);
            }
        }
        plainInst->instanceMatrix->setNeedsUpdate();
        plainInst->computeBoundingSphere();
    }
    sceneB.add(*plainInst);

    PerspectiveCamera camA(45, 160.0 / 120.0, 0.5, 100);
    PerspectiveCamera camB(45, 160.0 / 120.0, 0.5, 100);
    // Sweep camera across FAR_LOD = 20 so LOD children re-bucket instances, then settle inside 20m so main passes agree.
    const std::array<double, 6> zs{24.0, 28.0, 16.0, 10.0, 9.0, 9.0};
    std::vector<uint32_t> initialCounts;
    bool sawRebucket = false;
    for (int f = 0; f < 6; ++f) {
        const double z = zs[std::size_t(f)];
        const double y = 4.5;
        camA.position.set(0, y, z);
        camA.lookAt(0, 0.5, 0);
        camA.updateMatrixWorld(true);
        camA.updateProjectionMatrix();
        sceneA.updateMatrixWorld(true);
        batch->updateLod(camA, 120);
        if (f == 0) {
            for (const auto& child : batch->partitions()) initialCounts.push_back(child->count);
        } else {
            for (std::size_t c = 0; c < batch->partitions().size(); ++c) {
                if (batch->partitions()[c]->count != initialCounts[c]) sawRebucket = true;
            }
        }
        dbA.render(rendA, sceneA, camA);

        camB.position.set(0, y, z);
        camB.lookAt(0, 0.5, 0);
        camB.updateMatrixWorld(true);
        camB.updateProjectionMatrix();
        sceneB.updateMatrixWorld(true);
        dbB.render(rendB, sceneB, camB);

        const auto rowsA = rendA.shadowPlan();
        const std::size_t moverDraws = std::count_if(rowsA.begin(), rowsA.end(),
            [](const Renderer::ShadowPlanRow& r) { return r.mover; });
        CHECK(moverDraws == 0);
        for (const auto& child : batch->partitions()) CHECK(child->castShadow());
    }
    CHECK(sawRebucket);

    const auto pxA = read(rendA, evA);
    const auto pxB = read(rendB, evB);
    CHECK(pxA.size() == pxB.size() && !pxA.empty());
    int maxDiff = 0;
    for (std::size_t i = 0; i < pxA.size(); ++i)
        maxDiff = std::max(maxDiff, std::abs(int(pxA[i]) - int(pxB[i])));
    CHECK(maxDiff <= 2);

    // Mutating the carrier's instanceMatrix must still promote it to mover and move its shadow.
    Matrix4 moved;
    moved.makeTranslation(4.0, 1.0, 2.0);
    built.mesh->setMatrixAt(0, moved);
    built.mesh->instanceMatrix->setNeedsUpdate();
    sceneA.updateMatrixWorld(true);
    dbA.render(rendA, sceneA, camA);
    const auto afterMoveRows = rendA.shadowPlan();
    const std::size_t moverAfter = std::count_if(afterMoveRows.begin(), afterMoveRows.end(),
        [](const Renderer::ShadowPlanRow& r) { return r.mover; });
    CHECK(moverAfter > 0);
    const auto pxMoved = read(rendA, evA);
    CHECK(pxMoved.size() == pxA.size() && pxMoved != pxA);
}

void vsmMoverGpuJointRigsCullFinerCore() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    auto rigGeom = makeBoxGeometry(0.8, 2.0, 0.8);
    const auto verts = rigGeom->attributes.at("position")->count();
    std::vector<double> skinIdx(verts * 4, 0), skinWgt(verts * 4, 0);
    for (std::size_t i = 0; i < verts; ++i) {
        skinIdx[i * 4] = 1;
        skinWgt[i * 4] = 1;
    }
    rigGeom->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, skinIdx, 4));
    rigGeom->setAttribute("skinWeight", BufferAttribute::fromFloats(skinWgt, 4));

    auto rigMat = std::make_shared<Material>(MaterialType::Standard);
    rigMat->color.setRGB(0.8, 0.3, 0.25);
    rigMat->roughness = 0.6;
    auto floorMat = std::make_shared<Material>(MaterialType::Standard);
    floorMat->color.setRGB(0.7, 0.72, 0.75);
    floorMat->roughness = 0.85;

    struct Arm {
        Scene scene;
        PerspectiveCamera camera{60, 160.0 / 120.0, 0.5, 120};
        EventQueue events;
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        std::vector<std::shared_ptr<Object3D>> keep;
        std::vector<std::shared_ptr<Bone>> movedBones;

        void init(mystral::webgpu::Context& ctx, const std::shared_ptr<BufferGeometry>& geom,
                  const std::shared_ptr<Material>& mat, const std::shared_ptr<Material>& groundMat) {
            renderer = std::make_unique<Renderer>(ctx.getInstance(), ctx.getDevice(), ctx.getQueue(), events);
            renderer->setSize(160, 120);
            camera.position.set(0, 20, 0.5);
            camera.lookAt(7, 0, 0);
            camera.updateProjectionMatrix();
            database.shadowMapEnabled = true;

            scene.enableTrackedTransform();
            auto sun = std::make_shared<DirectionalLight>(Color(1, 1, 1), 3);
            sun->position.set(0, 24, 0.01);
            sun->setCastShadow(true);
            shadows::AtlasOptions atlas;
            atlas.clipExtents = {8, 40};
            atlas.mapSize = 256;
            atlas.pageTexels = 128;
            atlas.moverMapSize = 256;
            sun->shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
            scene.add(*sun);
            keep.push_back(sun);

            auto floor = std::make_shared<Mesh>(makeBoxGeometry(100, 0.2, 100), groundMat);
            floor->position.set(0, -0.5, 0);
            floor->setReceiveShadow(true);
            scene.add(*floor);
            keep.push_back(floor);

            // Rig 0 sits at x=0 (inside level 0 core around camera.x=0), Rig 1 at x=14 (outside level 0, inside level 1).
            const std::array<double, 2> xs{0.0, 14.0};
            for (double x : xs) {
                auto placement = std::make_shared<Group>();
                placement->enableTrackedTransform();
                placement->position.set(x, 0.0, 0.0);
                auto sm = std::make_shared<SkinnedMesh>(geom, mat);
                sm->enableTrackedTransform();
                sm->setCastShadow(true);
                sm->setReceiveShadow(true);
                sm->frustumCulled = false;
                std::vector<std::shared_ptr<Bone>> bones;
                for (int b = 0; b < 3; ++b) {
                    auto bone = std::make_shared<Bone>();
                    bone->enableTrackedTransform();
                    if (b > 0) bones.back()->add(*bone);
                    bones.push_back(bone);
                }
                bones[1]->position.y = 0.25;
                bones[2]->position.y = 0.35;
                movedBones.push_back(bones[1]);
                placement->add(*bones.front());
                placement->add(*sm);
                scene.add(*placement);
                auto skel = std::make_shared<Skeleton>(bones, std::vector<Matrix4>(bones.size()));
                Matrix4 bind;
                sm->bind(skel, &bind);
                keep.insert(keep.end(), {placement, sm});
                for (const auto& b : bones) keep.push_back(b);
            }
            scene.updateMatrixWorld(true);
        }

        void renderFrame(double poseZ) {
            for (const auto& b : movedBones) b->rotation.z = poseZ;
            scene.updateMatrixWorld(true);
            database.render(*renderer, scene, camera, {0.05, 0.06, 0.08, 1});
        }
    };

    Arm culled, unculled;
    culled.init(context, rigGeom, rigMat, floorMat);
    unculled.init(context, rigGeom, rigMat, floorMat);

    for (int f = 0; f < 4; ++f) {
        culled.renderFrame(0.15 * (f + 1));
        {
            RestoreEnv shadowOff("TN_SHADOW_INSTANCE_CULL", "0");
            unculled.renderFrame(0.15 * (f + 1));
        }
    }

    const auto rows = culled.renderer->shadowPlan();
    std::vector<std::size_t> moverPasses;
    std::vector<uint32_t> moverCounts;
    for (const auto& r : rows) {
        if (!r.mover) continue;
        auto it = std::find(moverPasses.begin(), moverPasses.end(), r.pass);
        if (it == moverPasses.end()) {
            moverPasses.push_back(r.pass);
            moverCounts.push_back(r.instanceCount);
        } else {
            moverCounts[std::size_t(it - moverPasses.begin())] += r.instanceCount;
        }
    }
    CHECK(moverPasses.size() == 2);
    if (moverPasses.size() == 2) {
        CHECK(moverCounts[0] == 1);
        CHECK(moverCounts[1] == 1);
    }

    const auto culledPx = read(*culled.renderer, culled.events);
    const auto unculledPx = read(*unculled.renderer, unculled.events);
    CHECK(culledPx.size() == unculledPx.size() && !culledPx.empty());
    int maxDiff = 0;
    for (std::size_t i = 0; i < culledPx.size(); ++i)
        maxDiff = std::max(maxDiff, std::abs(int(culledPx[i]) - int(unculledPx[i])));
    CHECK(maxDiff <= 2);
}

/** The hidden precache built every shadow LOD chain a second time, 67 ms in one match frame for a wave's rigs. */
void hiddenPrecacheSharesShadowLodChains() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto caster = [&](std::shared_ptr<BufferGeometry> geometry, bool visible) {
        auto mesh = std::make_shared<Mesh>(std::move(geometry), std::make_shared<Material>(MaterialType::Basic));
        mesh->setCastShadow(true);
        mesh->setVisible(visible);
        scene.add(*mesh);
        return mesh;
    };
    RenderDatabase database;
    const auto frames = [&](int count) {
        for (int i = 0; i < count; ++i) {
            scene.updateMatrixWorld(true);
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            renderer.poll();
            events.drain();
        }
    };
    const auto walker = makeSphereGeometry(1.0, 64, 48);
    auto shown = caster(walker, true);
    frames(3);
    CHECK(database.autoShadowLodBuilds() == 1);
    auto spare = caster(walker, false);  // a pooled copy that joins hidden
    frames(3);
    CHECK(database.autoShadowLodBuilds() == 1);
    auto titan = caster(makeSphereGeometry(1.0, 72, 48), false);
    frames(3);
    CHECK(database.autoShadowLodBuilds() == 2);  // the precache built it for the frame's database too
    titan->setVisible(true);
    frames(3);
    CHECK(database.autoShadowLodBuilds() == 2);
    // The web start compiles each part of a scene in a database of its own: it built every chain once more.
    RenderDatabase start;
    const uint64_t built = start.autoShadowLodBuilds();
    (void)start.compileAsync(renderer, scene, camera, nullptr, WGPUTextureFormat_RGBA8Unorm);
    CHECK(start.autoShadowLodBuilds() == built);
}

// PRD-047 (Omaha Beach): behind a menu that a person uses, a whole scene compiled in one task and held the page for
// 1.3 s. In parts it builds the same programs, and the first frame finds them all.
void compileInParts() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto light = std::make_shared<DirectionalLight>();
    scene.add(*light);
    const auto geometry = makeBoxGeometry();
    std::vector<std::shared_ptr<Object3D>> kept;
    const auto mesh = [&](Object3D& parent, MaterialType type, int side) {
        auto material = std::make_shared<Material>(type);
        material->side = Side(side);
        auto made = std::make_shared<Mesh>(geometry, material);
        parent.add(*made);
        kept.push_back(made);
        return made;
    };
    for (int g = 0; g < 4; ++g) {
        const auto group = std::make_shared<Group>();
        kept.push_back(group);
        scene.add(*group);
        for (int i = 0; i < 40; ++i) mesh(*group, g < 2 ? MaterialType::Standard : MaterialType::Lambert, g % 2);
    }
    // One small group with a program for each mesh: a part stops inside it too.
    const auto mixed = std::make_shared<Group>();
    kept.push_back(mixed);
    scene.add(*mixed);
    for (const auto type : {MaterialType::Phong, MaterialType::Basic, MaterialType::Physical, MaterialType::Lambert})
        for (int side = 0; side < 2; ++side) mesh(*mixed, type, side);
    mesh(scene, MaterialType::Phong, 0);
    mesh(scene, MaterialType::Physical, 0)->setVisible(false);
    scene.updateMatrixWorld(true);

    EventQueue events, otherEvents;
    Renderer atOnce(context.getInstance(), context.getDevice(), context.getQueue(), otherEvents);
    atOnce.setSize(64, 64);
    CHECK(!RenderDatabase().compileAsync(atOnce, scene, camera).empty());

    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    CompileParts parts;
    std::vector<std::shared_ptr<PipelineCompilation>> pipelines;
    int steps = 1;
    std::size_t largest = 0, before = 0;
    std::shared_ptr<Object3D> gone = kept.back();
    for (; !parts.step(renderer, scene, camera, nullptr, WGPUTextureFormat_RGBA8Unorm, 0, pipelines); ++steps) {
        largest = std::max<std::size_t>(largest, renderer.programCount() - before);
        before = renderer.programCount();
        CHECK(steps < 100);
        // The load goes on meanwhile: an object that joins and one that leaves must not break the queue.
        if (steps == 2) mesh(scene, MaterialType::Basic, 0);
        if (steps == 3) { scene.remove(*gone); std::erase(kept, gone); gone.reset(); }
    }
    std::printf("compile in parts: %d steps, %zu programs, %zu in the largest part, %zu at once\n", steps,
                std::size_t(renderer.programCount()), largest, std::size_t(atOnce.programCount()));
    CHECK(steps >= 6);
    CHECK(largest == 1);
    CHECK(!pipelines.empty());
    scene.updateMatrixWorld(true);
    const auto compiled = renderer.pipelines().compiles();
    RenderDatabase database;
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(renderer.pipelines().compiles() == compiled);
}

// Draws that differ only in their pipeline share the vertex buffers, the index buffer and the view group:
// WebGPU keeps all three across a pipeline change, and each one set again is a call from Wasm to JavaScript on web.
void sharedDrawStateIsSetOnce() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    const auto geometry = makeBoxGeometry();
    const auto light = std::make_shared<DirectionalLight>();
    scene.add(*light);
    std::vector<std::shared_ptr<Mesh>> meshes;
    const auto draw = [&](int side) {
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->side = Side(side);
        auto& mesh = meshes.emplace_back(std::make_shared<Mesh>(geometry, material));
        mesh->position.x = double(meshes.size()) * 1.5 - 3;
        mesh->frustumCulled = false;
        scene.add(*mesh);
    };
    const auto errors = mystral::webgpu::Context::uncapturedErrorCount();
    const auto commands = [&] {
        RenderDatabase database;
        database.batching = false;
        const uint64_t before = renderer.stateCommands();
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        renderer.poll();
        events.drain();
        return uint32_t(renderer.stateCommands() - before);
    };
    draw(0);
    const uint32_t one = commands();
    draw(1);
    draw(2);
    const uint32_t three = commands();
    std::printf("state commands: one draw %u, three pipelines %u\n", one, three);
    CHECK(renderer.lastFrame().draws == 3 + 1);  // and the output pass
    CHECK(one > 2 && three == one);
    CHECK(mystral::webgpu::Context::uncapturedErrorCount() == errors);
}

// Ten panes of glass that stand still were sent to the GPU again in every frame.
void stillTransparentRunUploadsOnce() {
    Scene scene;
    PerspectiveCamera camera;
    LightState lights;
    RenderDatabase database;
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    const auto geometry = makePlaneGeometry(1, 1);
    std::vector<std::shared_ptr<Mesh>> panes;
    std::vector<std::shared_ptr<Material>> materials;
    for (int i = 0; i < 10; ++i) {
        auto material = materials.emplace_back(std::make_shared<Material>(MaterialType::Basic));
        material->transparent = true;
        material->opacity = 0.5;
        material->depthWrite = false;
        material->color = Color(i / 10.0, 0.5, 0.25);
        auto& pane = panes.emplace_back(std::make_shared<Mesh>(geometry, material));
        pane->position.z = -1 - i;
        scene.add(*pane);
    }
    struct Versions { uint32_t matrices, colors; };
    const auto frame = [&] {
        const auto& items = database.prepare(scene, camera, lights);
        CHECK(items.size() == 1 && items[0].instanceCount == 10 && items[0].instanceColors);
        return Versions{items[0].instanceMatrices->version(), items[0].instanceColors->version()};
    };
    const auto first = frame(), still = frame();
    CHECK(still.matrices == first.matrices && still.colors == first.colors);
    panes[4]->position.x = 0.25;
    const auto moved = frame();
    CHECK(moved.matrices != still.matrices && moved.colors == still.colors);
    materials[4]->color.r = 0.95;
    materials[4]->needsUpdate();
    const auto painted = frame();
    CHECK(painted.matrices == moved.matrices && painted.colors != moved.colors);
    panes[9]->removeFromParent();
    const auto& items = database.prepare(scene, camera, lights);
    CHECK(items.size() == 1 && items[0].instanceCount == 9 && items[0].instanceMatrices->version() != painted.matrices);
    CHECK(reinterpret_cast<const float*>(std::as_const(*items[0].instanceMatrices).data())[14] == -9.0f);
}

// Cloth, waves and craters move the vertices of a dense caster: each move simplified the whole mesh again.
void deformingCasterStopsRebuildingItsShadowLods() {
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    LightState lights;
    RenderDatabase database;
    database.shadowMapEnabled = true;
    const auto caster = [&](int segments) {
        auto mesh = std::make_shared<Mesh>(makeSphereGeometry(1.0, segments, 48), std::make_shared<Material>(MaterialType::Basic));
        mesh->setCastShadow(true);
        mesh->frustumCulled = false;
        scene.add(*mesh);
        return mesh;
    };
    const auto cloth = caster(64), rock = caster(72);  // equal meshes would share one chain
    const auto frame = [&](bool chained) {
        const uint64_t before = database.autoShadowLodBuilds();
        const auto& items = database.prepare(scene, camera, lights);
        CHECK(items.size() == 2);
        std::size_t chains = 0;
        for (const auto& item : items) {
            CHECK(item.castShadow);
            chains += item.autoShadowLodChain != nullptr;
        }
        CHECK(chains == (chained ? 2 : 1));
        return database.autoShadowLodBuilds() - before;
    };
    const auto deform = [&] { cloth->geometry->getAttribute("position")->setNeedsUpdate(); };
    CHECK(frame(true) == 2);
    CHECK(frame(true) == 0);
    deform();
    CHECK(frame(true) == 1);  // one edit is a mesh being set up
    for (int i = 0; i < 10; ++i) {
        deform();
        CHECK(frame(false) == 0);
    }
}

// One geometry worn by a rig in one scene and drawn rigid in another is not a geometry that deforms.
void rigidAndSkinnedUsesKeepTheirShadowLods() {
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    LightState lights;
    const auto geometry = makeSphereGeometry(1.0, 64, 48);
    const std::size_t vertices = geometry->getAttribute("position")->count();
    std::vector<double> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    geometry->setAttribute("skinIndex", BufferAttribute::fromDoubles(Scalar::U16, std::vector<double>(vertices * 4, 0), 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(weights, 4));
    const auto material = std::make_shared<Material>(MaterialType::Basic);
    const auto rig = std::make_shared<SkinnedMesh>(geometry, material);
    const auto bone = std::make_shared<Bone>();
    rig->add(*bone);
    rig->bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}));
    const auto rock = std::make_shared<Mesh>(geometry, material);
    Scene worn, plain;
    worn.add(*rig);
    plain.add(*rock);
    RenderDatabase wornDatabase, plainDatabase;
    const auto chained = [&](RenderDatabase& database, Scene& scene, Mesh& mesh) {
        database.shadowMapEnabled = true;
        mesh.setCastShadow(true);
        mesh.frustumCulled = false;
        scene.updateMatrixWorld(true);
        const auto& items = database.prepare(scene, camera, lights);
        CHECK(items.size() == 1);
        return items[0].autoShadowLodChain != nullptr;
    };
    CHECK(chained(wornDatabase, worn, *rig));
    const uint64_t built = wornDatabase.autoShadowLodBuilds();
    for (int i = 0; i < 4; ++i) {
        CHECK(chained(plainDatabase, plain, *rock));
        CHECK(chained(wornDatabase, worn, *rig));
    }
    CHECK(wornDatabase.autoShadowLodBuilds() == built + 1);
}

/** A mesh whose material samples a texture of its own through a node, as TSL's `texture(map)` builds it. */
std::shared_ptr<Mesh> nodeTexturedMesh(std::weak_ptr<Texture>& watched) {
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 1;
    map->data() = {255, 0, 0, 255};
    map->needsUpdate();
    watched = map;
    auto material = std::make_shared<Material>(MaterialType::Basic);
    const auto id = std::to_string(map->ident.value());
    material->nodes.colorNode = shader::graph::objectTexture(std::move(map), "nodeMapT" + id, shader::graph::uv());
    auto mesh = std::make_shared<Mesh>(makePlaneGeometry(1, 1), std::move(material));
    mesh->frustumCulled = false;
    return mesh;
}

/** The database kept the node graph, and with it the texture's pixels, of each material it had ever drawn. */
void nodeTexturesLeaveTheDatabase() {
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    LightState lights;
    RenderDatabase database;
    std::weak_ptr<Texture> gone, kept;
    auto dropped = nodeTexturedMesh(gone);
    const auto staying = nodeTexturedMesh(kept);
    scene.add(*dropped);
    scene.add(*staying);
    database.prepare(scene, camera, lights);
    dropped->removeFromParent();
    dropped.reset();
    for (int i = 0; i < 600; ++i) database.prepare(scene, camera, lights);
    CHECK(gone.expired());
    CHECK(!kept.expired());
}

/** So did each compiled program, and the hidden precache once its work had ended. */
void nodeTexturesLeaveTheRenderer() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.deferUncompiledDraws(true);
    OrthographicCamera camera(-4, 4, 4, -4, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    Scene scene;
    RenderDatabase database;
    std::weak_ptr<Texture> drawnMap, hiddenMap, keptMap;
    auto drawn = nodeTexturedMesh(drawnMap), hidden = nodeTexturedMesh(hiddenMap);
    const auto kept = nodeTexturedMesh(keptMap);
    hidden->setVisible(false);
    for (Mesh* mesh : {drawn.get(), hidden.get(), kept.get()}) scene.add(*mesh);
    const auto frames = [&](int count) {
        for (int i = 0; i < count; ++i) {
            scene.updateMatrixWorld(true);
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            renderer.poll();
            events.drain();
        }
    };
    const auto errors = mystral::webgpu::Context::uncapturedErrorCount();
    frames(5);
    for (auto* mesh : {&drawn, &hidden}) {
        (*mesh)->removeFromParent();
        mesh->reset();
    }
    frames(1024);
    CHECK(drawnMap.expired());
    CHECK(hiddenMap.expired());
    CHECK(!keptMap.expired());
    CHECK(mystral::webgpu::Context::uncapturedErrorCount() == errors);
}

void autoShadowLodChainReducesSkinnedMeshWithExactError() {
    auto dense = makeSphereGeometry(1.0, 64, 48);
    CHECK(dense != nullptr && dense->index != nullptr && dense->index->count() == 6016 * 3);
    const auto pos = dense->getAttribute("position");
    CHECK(pos != nullptr);
    const uint64_t vertCount = pos->count();
    std::vector<double> skinIndices(vertCount * 4, 0.0);
    std::vector<double> skinWeights(vertCount * 4, 0.0);
    for (uint64_t v = 0; v < vertCount; ++v) {
        skinIndices[v * 4] = pos->getY(v) >= 0.0 ? 1.0 : 0.0;
        skinWeights[v * 4] = 1.0;
    }
    auto skinIdxAttr = BufferAttribute::fromDoubles(Scalar::U16, skinIndices, 4);
    auto skinWtAttr = BufferAttribute::fromFloats(skinWeights, 4);

    const auto chain = shadows::buildAutoShadowLodChain(*dense, skinIdxAttr.get(), skinWtAttr.get());
    CHECK(chain.rungs.size() >= 2 && chain.rungs.size() == chain.errors.size());
    if (chain.rungs.size() >= 2) {
        std::size_t prevCount = dense->index->count();
        double prevErr = 0.0;
        constexpr double kFracs[3] = {0.018, 0.042, 0.085};
        const double diag = 2.0 * std::sqrt(3.0);
        for (std::size_t i = 0; i < chain.rungs.size(); ++i) {
            const auto& rung = chain.rungs[i];
            CHECK(rung != nullptr && rung->index != nullptr);
            const std::size_t count = rung->index->count();
            CHECK(count >= 192 && count < prevCount);
            CHECK(chain.errors[i] > prevErr && chain.errors[i] <= std::sqrt(3.0) * diag + 1e-6);
            (void)kFracs;
            CHECK(rung->getAttribute("position")->store.get() == pos->store.get());
            prevCount = count;
            prevErr = chain.errors[i];
        }
    }

    // Dominant-bone seam preservation: two overlapping dense planes differing only by bone index
    // (z = 0 bone 0, z = 0.001 bone 1) keep vertices on separate bone partitions when clustered.
    auto layerA = makePlaneGeometry(4.0, 4.0, 32, 32);
    auto layerB = makePlaneGeometry(4.0, 4.0, 32, 32);
    const auto aPos = layerA->getAttribute("position");
    const auto bPos = layerB->getAttribute("position");
    const uint64_t nA = aPos->count();
    const uint64_t nB = bPos->count();
    std::vector<double> mergedPos((nA + nB) * 3);
    std::vector<double> mergedSkinIdx((nA + nB) * 4, 0.0);
    std::vector<double> mergedSkinWt((nA + nB) * 4, 0.0);
    for (uint64_t i = 0; i < nA; ++i) {
        mergedPos[i * 3 + 0] = aPos->getX(i);
        mergedPos[i * 3 + 1] = aPos->getY(i);
        mergedPos[i * 3 + 2] = 0.0;
        mergedSkinIdx[i * 4] = 0.0;
        mergedSkinWt[i * 4] = 1.0;
    }
    for (uint64_t i = 0; i < nB; ++i) {
        const uint64_t dst = nA + i;
        mergedPos[dst * 3 + 0] = bPos->getX(i);
        mergedPos[dst * 3 + 1] = bPos->getY(i);
        mergedPos[dst * 3 + 2] = 0.001;
        mergedSkinIdx[dst * 4] = 1.0;
        mergedSkinWt[dst * 4] = 1.0;
    }
    std::vector<uint32_t> mergedIdx;
    mergedIdx.reserve(layerA->index->count() + layerB->index->count());
    for (uint64_t i = 0; i < layerA->index->count(); ++i)
        mergedIdx.push_back(uint32_t(layerA->index->raw(i)));
    for (uint64_t i = 0; i < layerB->index->count(); ++i)
        mergedIdx.push_back(uint32_t(nA + layerB->index->raw(i)));
    auto seamGeom = std::make_shared<BufferGeometry>();
    seamGeom->setAttribute("position", BufferAttribute::fromFloats(mergedPos, 3));
    seamGeom->setIndexFromArray(mergedIdx);
    auto seamSkinIdx = BufferAttribute::fromDoubles(Scalar::U16, mergedSkinIdx, 4);
    auto seamSkinWt = BufferAttribute::fromFloats(mergedSkinWt, 4);

    const auto seamChain = shadows::buildAutoShadowLodChain(*seamGeom, seamSkinIdx.get(), seamSkinWt.get());
    const auto unskinnedChain = shadows::buildAutoShadowLodChain(*seamGeom, nullptr, nullptr);
    CHECK(!seamChain.rungs.empty() && !unskinnedChain.rungs.empty());
    if (!seamChain.rungs.empty()) {
        const auto& rungIdx = *seamChain.rungs.back()->index;
        bool crossBoneTri = false;
        for (uint64_t i = 0; i < rungIdx.count(); i += 3) {
            const uint32_t v0 = uint32_t(rungIdx.raw(i));
            const uint32_t v1 = uint32_t(rungIdx.raw(i + 1));
            const uint32_t v2 = uint32_t(rungIdx.raw(i + 2));
            const bool b0 = v0 >= nA, b1 = v1 >= nA, b2 = v2 >= nA;
            if (b0 != b1 || b1 != b2) crossBoneTri = true;
        }
        CHECK(!crossBoneTri);
        CHECK(seamChain.rungs.back()->index->count() > unskinnedChain.rungs.back()->index->count());
    }

    auto smallGeom = makeSphereGeometry(1.0, 16, 8);
    CHECK(shadows::buildAutoShadowLodChain(*smallGeom).rungs.empty());
    auto morphed = dense->clone();
    morphed->morphPositions.push_back(pos->clone());
    CHECK(shadows::buildAutoShadowLodChain(*morphed).rungs.empty());
    auto partial = dense->clone();
    partial->setDrawRange(0, 3000);
    CHECK(shadows::buildAutoShadowLodChain(*partial).rungs.empty());
}

// The builder's tables and its threads may change, its meshes may not. The input is a bumpy grid made with
// integers only, and the hashes come from the builder before its cells were hashed (e2c388b2be^).
void autoShadowLodChainIsPinned() {
    constexpr uint32_t side = 72;
    const auto noise = [](uint32_t n) { return (n * 2654435761u) >> 25; };  // 0 to 127
    std::vector<double> positions, skinIndices, skinWeights;
    std::vector<uint32_t> indices;
    for (uint32_t y = 0; y < side; ++y)
        for (uint32_t x = 0; x < side; ++x) {
            const uint32_t n = noise(y * side + x);
            positions.insert(positions.end(), {x + n / 256.0, y + (127 - n) / 256.0, n / 32.0});
            skinIndices.insert(skinIndices.end(), {double(x / 18), double(y / 24), 0, 0});
            skinWeights.insert(skinWeights.end(), {n / 128.0, 1 - n / 128.0, 0, 0});
        }
    for (uint32_t y = 0; y + 1 < side; ++y)
        for (uint32_t x = 0; x + 1 < side; ++x) {
            const uint32_t v = y * side + x;
            indices.insert(indices.end(), {v, v + 1, v + side, v + 1, v + side + 1, v + side});
        }
    auto geometry = std::make_shared<BufferGeometry>();
    geometry->setAttribute("position", BufferAttribute::fromFloats(positions, 3));
    geometry->setIndexFromArray(indices);
    const auto skinIndex = BufferAttribute::fromDoubles(Scalar::U16, skinIndices, 4);
    const auto skinWeight = BufferAttribute::fromFloats(skinWeights, 4);
    const auto hashOf = [](const shadows::ShadowLodChain& chain) {
        uint64_t hash = 14695981039346656037ull;
        for (const auto& rung : chain.rungs) {
            hash = (hash ^ rung->index->count()) * 1099511628211ull;
            for (uint64_t i = 0; i < rung->index->count(); ++i)
                hash = (hash ^ uint64_t(rung->index->raw(i))) * 1099511628211ull;
        }
        return hash;
    };
    const auto still = shadows::buildAutoShadowLodChain(*geometry);
    const auto skinned = shadows::buildAutoShadowLodChain(*geometry, skinIndex.get(), skinWeight.get());
    std::printf("automatic shadow meshes: still %zu rungs %016llx, skinned %zu rungs %016llx\n", still.rungs.size(),
                static_cast<unsigned long long>(hashOf(still)), skinned.rungs.size(),
                static_cast<unsigned long long>(hashOf(skinned)));
    CHECK(!still.rungs.empty() && !skinned.rungs.empty());
    CHECK(hashOf(still) == 0x5735b94712d64688ull);
    CHECK(hashOf(skinned) == 0x7b7a4aba4ff16ecfull);
}

void vsmMoverAndSpotUseAutoShadowLod() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (tn_check_failures != 0) return;

    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(128, 128);
    PerspectiveCamera camera(60, 1, 0.5, 160);
    camera.position.set(0, 6, 10);
    camera.lookAt(0, 0, -45);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    Scene scene;
    DirectionalLight sun{Color(1, 1, 1), 3};
    sun.position.set(6, 14, 5);
    sun.setCastShadow(true);
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {4, 16, 64};
    atlas.mapSize = 512;
    atlas.moverMapSize = 128;
    atlas.pageTexels = 128;
    atlas.shadowLodBias = true;

    auto mat = std::make_shared<Material>(MaterialType::Standard);
    mat->roughness = 0.5;

    auto autoGeom = makeSphereGeometry(1.0, 64, 48);
    auto explicitGeom = autoGeom->clone();
    auto explicitCoarse = explicitGeom->clone();
    explicitCoarse->setIndexFromArray({0, 1, 2});

    Mesh autoMesh{autoGeom, mat};
    autoMesh.position.set(-2.5, 0, -45);
    autoMesh.scale.set(2, 2, 2);
    autoMesh.setCastShadow(true);
    autoMesh.setReceiveShadow(true);
    scene.add(autoMesh);

    Mesh explicitMesh{explicitGeom, mat};
    explicitMesh.position.set(2.5, 0, -45);
    explicitMesh.setCastShadow(true);
    explicitMesh.setReceiveShadow(true);
    scene.add(explicitMesh);

    Mesh floorMesh{makeBoxGeometry(120, 0.2, 120), mat};
    floorMesh.position.set(0, -3, -25);
    floorMesh.setReceiveShadow(true);
    scene.add(floorMesh);

    atlas.control->tracked.insert(autoMesh.id());
    atlas.control->lods[explicitMesh.id()] = shadows::ShadowLodChain{{explicitCoarse}, {0.01}};
    sun.shadow.virtualShadow = std::make_shared<const shadows::AtlasOptions>(std::move(atlas));
    scene.add(sun);

    SpotLight spot{Color(1, 1, 1), 80, 120, 0.45};
    spot.position.set(0, 0, 0);
    spot.target->position.set(0, 0, -45);
    spot.setCastShadow(true);
    if (auto* spotCam = dynamic_cast<PerspectiveCamera*>(spot.shadow->camera.get())) {
        spotCam->near = 1;
        spotCam->far = 120;
        spotCam->updateProjectionMatrix();
    }
    spot.shadow->mapSize = Vector2(256, 256);
    scene.add(spot);
    scene.add(*spot.target);

    scene.updateMatrixWorld(true);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    std::vector<Renderer::ShadowPlanRow> rows;
    for (int f = 0; f < 4; ++f) {
        autoMesh.position.x = -2.5 + 0.05 * f;
        scene.updateMatrixWorld(true);
        database.render(renderer, scene, camera, {0, 0, 0, 1});
        const auto frameRows = renderer.shadowPlan();
        rows.insert(rows.end(), frameRows.begin(), frameRows.end());
    }

    const void* autoFineStore = autoGeom->index->store.get();
    const void* explicitCoarseStore = explicitCoarse->index->store.get();
    const void* explicitFineStore = explicitGeom->index->store.get();
    const shadows::ShadowLodChain autoChain = shadows::buildAutoShadowLodChain(*autoGeom);
    CHECK(!autoChain.rungs.empty());
    if (autoChain.rungs.empty()) return;
    std::vector<uint64_t> autoRungCounts;
    for (const auto& r : autoChain.rungs) autoRungCounts.push_back(r->index->count());
    const auto isAutoRung = [&](const void* p) {
        if (p == nullptr || p == autoFineStore || p == explicitCoarseStore || p == explicitFineStore)
            return false;
        const uint64_t count = static_cast<const BufferStore*>(p)->count();
        return std::find(autoRungCounts.begin(), autoRungCounts.end(), count) != autoRungCounts.end();
    };

    const bool moverUsesAutoLod = std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
        return r.mover && r.key != explicitMesh.id() && r.indices != autoFineStore && isAutoRung(r.indices);
    });
    const bool spotUsesAutoLod = std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
        return r.lamp && r.indices != autoFineStore && r.indices != explicitCoarseStore &&
               isAutoRung(r.indices);
    });
    const bool explicitPriorityWon = std::any_of(rows.begin(), rows.end(), [&](const Renderer::ShadowPlanRow& r) {
        return r.lamp && r.indices == explicitCoarseStore && r.indices != explicitFineStore;
    });
    CHECK(moverUsesAutoLod);
    CHECK(spotUsesAutoLod);
    CHECK(explicitPriorityWon);
}

// BUG-976-windmill: a batch row is current only if its slot saw every frame its members moved. Another prepare on
// the same database (a second camera, a compile or environment pass) consumes a member's move under a different
// group key; the slot then saw no move of its own and kept the old rows. The Scriptw post pass ran such a prepare
// before each frame, and the fox's windmill sails held one pose for seconds while their sticks turned.
void batchRowsFollowMovesSeenByAnotherPrepare() {
    Scene scene; LightState lights; RenderDatabase database;
    database.shadowMapEnabled = true;
    auto light = std::make_shared<DirectionalLight>(Color(1, 1, 1), 1.0);
    light->setCastShadow(true);
    light->position.set(0, 10, -10);
    light->target->position.set(0, 0, -10);
    auto& shadowCamera = static_cast<OrthographicCamera&>(*light->shadow.camera);
    shadowCamera.left = shadowCamera.bottom = -8; shadowCamera.right = shadowCamera.top = 8;
    shadowCamera.near = 1; shadowCamera.far = 30;
    shadowCamera.updateProjectionMatrix();
    scene.add(*light);
    scene.add(*light->target);
    // Four sails on one hub, as the platformer's windmill builds them: only the hub turns.
    auto hub = std::make_shared<Group>();
    hub->position.set(0, 0, -10);
    scene.add(*hub);
    const auto geometry = makeBoxGeometry();
    const auto material = std::make_shared<Material>(MaterialType::Standard);
    std::vector<std::shared_ptr<Mesh>> sails;
    std::vector<std::shared_ptr<Group>> arms;
    for (int i = 0; i < 4; ++i) {
        auto arm = std::make_shared<Group>();
        arm->rotation.set(0, 0, i * M_PI / 2);
        hub->add(*arm);
        auto sail = std::make_shared<Mesh>(geometry, material);
        sail->position.set(0.6, 2.4, 0.1);
        sail->setCastShadow(true);
        arm->add(*sail);
        sails.push_back(sail);
        arms.push_back(arm);
    }
    PerspectiveCamera look, away;
    look.lookAt(0, 0, -1);
    away.lookAt(0, 0, 1);  // the sails leave its view and stay in the sun's: shadow-only members
    const auto rowIsCurrent = [&](const std::vector<DrawItem>& items) {
        const DrawItem* row = nullptr;
        for (const DrawItem& item : items)
            if (item.mainPass && item.instanceMatrices && item.instanceCount == sails.size()) row = &item;
        CHECK(row != nullptr);
        if (row == nullptr) return;
        std::vector<float> rows(sails.size() * 16);
        CHECK(row->instanceMatrices->read(0, rows.data(), rows.size() * sizeof(float)) == BufferError::None);
        for (std::size_t i = 0; i < sails.size(); ++i) {
            const bool found = std::any_of(sails.begin(), sails.end(), [&](const auto& sail) {
                for (int k = 0; k < 16; ++k)
                    if (rows[i * 16 + k] != static_cast<float>(sail->matrixWorld.elements[k])) return false;
                return true;
            });
            CHECK(found);
        }
    };
    rowIsCurrent(database.prepare(scene, look, lights));
    rowIsCurrent(database.prepare(scene, look, lights));
    hub->rotation.set(0, 0, 0.4);
    database.prepare(scene, away, lights);  // consumes the sails' move in a shadow-only group
    rowIsCurrent(database.prepare(scene, look, lights));
}

// A level's first draw sent all its vertices at once, and the page then waited for the graphics process to take them.
// Explicit compiles send them ahead; a hidden mesh, compiled only in case it shows, sends nothing.
void compileSendsGeometry() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    RenderDatabase database;
    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.z = 5;
    auto red = std::make_shared<Material>(MaterialType::Basic);
    Mesh shown(makePlaneGeometry(1, 1), red), hidden(makePlaneGeometry(1, 1), red);
    hidden.setVisible(false);
    scene.add(shown);
    scene.add(hidden);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    CHECK(!RenderDatabase().compileAsync(renderer, scene, camera).empty());
    const uint64_t sent = renderer.geometry().stats().fullUploads;
    CHECK(sent > 0);
    hidden.setVisible(true);
    CHECK(!RenderDatabase().compileAsync(renderer, hidden, camera, &scene, WGPUTextureFormat_RGBA8Unorm, false).empty());
    hidden.setVisible(false);
    CHECK(renderer.geometry().stats().fullUploads == sent);
    database.render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(renderer.geometry().stats().fullUploads == sent);  // the draw finds its buffers there
}

// During play compileAsync only queues the geometry, and it leaves in turns of 8 ms.
void compilePacesGeometry() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.z = 5;
    auto red = std::make_shared<Material>(MaterialType::Basic);
    Mesh first(makePlaneGeometry(1, 1), red), second(makePlaneGeometry(2, 1), red), third(makePlaneGeometry(3, 1), red);
    scene.add(first);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const auto sent = [&] { return renderer.geometry().stats().fullUploads; };
    renderer.paceGeometry(true);
    CHECK(!RenderDatabase().compileAsync(renderer, scene, camera).empty());
    CHECK(sent() == 0 && renderer.geometrySettled() < renderer.geometryQueued());
    renderer.sendQueuedGeometry(100);
    CHECK(sent() > 0 && renderer.geometrySettled() == renderer.geometryQueued());
    uint64_t before = sent();
    RenderDatabase().render(renderer, scene, camera, {0, 0, 0, 1});
    CHECK(sent() == before);  // the draw finds its buffers there

    scene.add(second);
    scene.updateMatrixWorld(true);
    CHECK(!RenderDatabase().compileAsync(renderer, scene, camera).empty());
    renderer.sendQueuedGeometry(107);
    CHECK(sent() == before);  // the turn is not over
    renderer.sendQueuedGeometry(108);
    CHECK(sent() > before && renderer.geometrySettled() == renderer.geometryQueued());

    // Behind the loading cover nothing waits for a turn.
    scene.add(third);
    scene.updateMatrixWorld(true);
    before = sent();
    CHECK(!RenderDatabase().compileAsync(renderer, scene, camera).empty());
    renderer.paceGeometry(false);
    renderer.sendQueuedGeometry(109);
    CHECK(sent() > before && renderer.geometrySettled() == renderer.geometryQueued());
}

TN_TEST_MAIN({"shared_draw_state_is_set_once", sharedDrawStateIsSetOnce}, {"still_transparent_run_uploads_once", stillTransparentRunUploadsOnce}, {"rigid_and_skinned_uses_keep_their_shadow_lods", rigidAndSkinnedUsesKeepTheirShadowLods}, {"deforming_caster_stops_rebuilding_its_shadow_lods", deformingCasterStopsRebuildingItsShadowLods}, {"node_textures_leave_the_database", nodeTexturesLeaveTheDatabase}, {"node_textures_leave_the_renderer", nodeTexturesLeaveTheRenderer}, {"compile_sends_geometry", compileSendsGeometry}, {"compile_paces_geometry", compilePacesGeometry}, {"compile_in_parts", compileInParts}, {"batch_order", batchOrderOmitsOnlyIneligibleOpaqueDraws}, {"virtual_shadow_empty_mover_pass_dropped_for_web", virtualShadowEmptyMoverPassDroppedForWeb}, {"skin_identity_bind_parity", skinIdentityBindParity}, {"instanced_lod_carrier_casts_unified_static_shadow", instancedLodCarrierCastsUnifiedStaticShadow}, {"vsm_mover_gpu_joint_rigs_cull_finer_core", vsmMoverGpuJointRigsCullFinerCore}, {"reflection_filter", reflectionFilter}, {"lamp_footprint_box_parity", lampFootprintBoxParity}, {"virtual_shadow_bounds_arvo_parity", virtualShadowBoundsArvoParity}, {"palette_lifetime", paletteLifetime}, {"spot_light_frustum_cull_and_grouping", spotLightFrustumCullAndGrouping}, {"shadow_row_follows_on_before_render", shadowRowFollowsOnBeforeRender}, {"skin_attribute_delete_is_seen", skinAttributeDeleteIsSeen}, {"shadow_row_follows_material_change", shadowRowFollowsMaterialChange}, {"held_pose_skips_the_world_palette", heldPoseSkipsTheWorldPalette}, {"virtual_shadow_pending_levels", virtualShadowPendingLevels}, {"virtual_shadow_depth_holds", virtualShadowDepthHoldsWhileCastersFit}, {"virtual_shadow_pan_redraws_entering_rects", virtualShadowPanRedrawsTheRectsThatEnter}, {"virtual_shadow_page_jobs", virtualShadowPageJobs}, {"lamp_size_ignores_temporal_jitter", lampSizeIgnoresTemporalJitter}, {"caster_record_allocates_per_frame", casterRecordAllocatesPerFrame}, {"virtual_shadow_instance_pages", virtualShadowInstancePages}, {"virtual_shadow_page_draws_only_its_instances", virtualShadowPageDrawsOnlyItsInstances}, {"virtual_shadow_bounds_cache", virtualShadowBoundsCache}, {"morphed_shadow_bounds_hold_every_influence", morphedShadowBoundsHoldEveryInfluence}, {"gpu_joint_fragment_node_material_and_bounds", gpuJointFragmentNodeMaterialAndBounds}, {"gpu_joint_multi_primitive_shared_skeleton", gpuJointMultiPrimitiveSharedSkeleton}, {"gpu_joint_batch_frustum_and_spot_cull", gpuJointBatchFrustumAndSpotCull}, {"gpu_joint_production", gpuJointProduction}, {"gpu_joint_plan_survives_unrelated_hierarchy_changes", gpuJointPlanSurvivesUnrelatedHierarchyChanges}, {"virtual_shadow_casters_batch_in_main_pass", virtualShadowCastersBatchInMainPass}, {"virtual_shadow_rigs_batch_in_main_pass", virtualShadowRigsBatchInMainPass}, {"virtual_shadow_pages_instance_skinned_casters", shadowPagesInstanceSkinnedCasters}, {"mover_pages_keep_entering_skinned_casters", moverPagesKeepEnteringSkinnedCasters}, {"skinned_palettes_share_by_bytes", skinnedPalettesShareByBytes}, {"clone_keeps_shared_skeletons", cloneKeepsSharedSkeletons}, {"compute_kernel_walks_once", computeKernelWalksOnce}, {"compute_run_shares_one_pass", computeRunSharesOnePass}, {"independent_compute_readbacks_share_pass", independentComputeReadbacksSharePass}, {"cloned_rigs_share_one_reach_scan", clonedRigsShareOneReachScan}, {"hidden_precache_shares_shadow_lod_chains", hiddenPrecacheSharesShadowLodChains}, {"bone_reach_bounds_hold_posed_vertices", boneReachBoundsHoldPosedVertices}, {"rigid_rig_keeps_its_reach_bounds", rigidRigKeepsItsReachBounds}, {"multi_material_groups", multiMaterialGroups}, {"uniform_batch_preparation", uniformBatchPreparation}, {"content_identical_geometry_batches", contentIdenticalGeometryBatches}, {"steady_state", steadyState}, {"steady_state_draw_refresh_work", steadyStateDrawRefreshWork}, {"draw_refresh_guard_holes", drawRefreshGuardHoles}, {"color_write_masks_the_draw", colorWriteMasksTheDraw}, {"depth_test_off_draws_over_nearer", depthTestOffDrawsOverNearer}, {"normal_pass_is_not_tallied", normalPassIsNotTallied}, {"gtao_screen_reach", gtaoScreenReach}, {"gtao_fade_distance", gtaoFadeDistance}, {"steady_cache_invalidation", steadyCacheInvalidation}, {"render_target", renderTarget}, {"single_mesh_rtt_skips_scene_overhead_and_preserves_draw", singleMeshRttSkipsSceneOverheadAndPreservesDraw}, {"array_render_target", arrayRenderTarget}, {"float_render_target_keeps_float32", floatRenderTargetKeepsFloat32}, {"float_render_target_falls_back_to_half", floatRenderTargetFallsBackToHalf}, {"post_texture_resize_keeps_draw_groups", postTextureResizeKeepsDrawGroups}, {"deferred_target_follows_post_rtt", deferredTargetFollowsPostRtt}, {"deferred_target_samples_post_rtt_node", deferredTargetSamplesPostRttNode}, {"screen_size_reaches_the_vertex_stage", screenSizeReachesTheVertexStage}, {"depth_node_sets_fragment_depth", depthNodeSetsFragmentDepth}, {"depth_node_reaches_every_material_program", depthNodeReachesEveryMaterialProgram}, {"scene_environment", sceneEnvironment}, {"background_refusal", backgroundRefusal}, {"lit_scene", litScene}, {"scene_stage_is_metered", sceneStageIsMetered}, {"overlay_leaves_stage_totals", overlayLeavesStageTotals}, {"present_direct", presentDirect}, {"canvas_layer_overlay", canvasLayerOverlay}, {"post_survives_overlay", postSurvivesOverlay}, {"invariant_scope", invariantScope}, {"instance_counts", instanceCounts}, {"target_samples_late_traa_output", targetSamplesLateTraaOutput}, {"unchanged_frame_storage", unchangedFrameStorage}, {"points_rewrite_keeps_one_buffer", pointsRewriteKeepsOneBuffer}, {"static_instances_are_not_recopied", staticInstancesAreNotRecopied}, {"instance_places_survive_a_draw_leaving_the_view", instancePlacesSurviveADrawLeavingTheView},
             {"instance_storage_grows_without_a_second_upload", instanceStorageGrowsWithoutASecondUpload}, {"instance_upload_is_stable_across_a_camera_turn", instanceUploadIsStableAcrossACameraTurn}, {"flat_lane_equivalence", flatLaneEquivalence}, {"directional_target", directionalTarget}, {"directional_target_outside_scene", directionalTargetOutsideScene}, {"scene_fog_node", sceneFogNode}, {"env_node_without_env_map", envNodeWithoutEnvMapLightsTheMaterial}, {"env_node_beats_scene_environment", envNodeBeatsSceneEnvironment}, {"lit_mesh_without_normals", litMeshWithoutNormals}, {"invalidation", invalidation}, {"alpha_scene", alphaScene}, {"translucent_target", translucentTarget}, {"frame_slab_is_per_program", frameSlabIsPerProgram}, {"transparent_sort_uses_geometry_center", transparentSortUsesTheGeometryCenter}, {"sort_center_walks_once_per_geometry_edit", sortCenterWalksTheVerticesOncePerGeometryEdit}, {"morph_targets_pack_once_per_target_write", morphTargetsPackOncePerTargetWrite}, {"skin_attributes_on_a_plain_mesh", skinAttributesOnAPlainMesh}, {"virtual_shadow_pages_draw_from_gpu_rows", virtualShadowPagesDrawFromGpuRows}, {"virtual_shadow_pages_draw_from_gpu_rows_discard", [] {
    setenv("TN_VSM_CLIP_DISTANCES", "0", 1);  // PRD-775 AC-1: the fragment-discard fallback still matches the legacy pages
    virtualShadowPagesDrawFromGpuRows();
}}, {"virtual_shadow_caster_changes_are_pushed", virtualShadowCasterChangesArePushed},
             {"material_unsupported", materialUnsupported}, {"shader_invalid", shaderInvalid}, {"time_uniform", timeUniform}, {"gpu_mipmaps", gpuMipmaps}, {"updates", updates},
             {"indirect_render_callback", indirectRenderCallback},
             {"multi_camera_layers", multiCameraLayers}, {"render_callback", renderCallback}, {"instanced", instanced},
             {"virtual_sun_room_seam", virtualSunRoomSeam},
             {"virtual_sun_pixel_floor", virtualSunPixelFloor},
             {"virtual_sun_lod_rung", virtualSunLodRung},
             {"virtual_sun_level_sizes", virtualSunLevelSizes},
             {"virtual_sun_auto_map_size", virtualSunAutoMapSize},
             {"virtual_sun_indirect_cache", virtualSunIndirectCache},
             {"packed_batch", packedBatchDraw}, {"batched_vs_unbatched", batchedVsUnbatched}, {"stable_passes_match_direct", stablePassesMatchDirect}, {"camera_cull_keeps_bundle", cameraCull}, {"skinned_crowd", skinnedCrowdPixels}, {"skinned_decline_cadence", skinnedDeclineCadence}, {"skinned_crowd_beside_exact_draws", skinnedCrowdBesideExactDraws}, {"skinned_projecting_cadence", skinnedProjectingCadence}, {"skinned_normalized_weights", skinnedNormalizedWeights}, {"normal_map_tilt", normalMapTilt}, {"unsupported_map_slot", unsupportedMapSlot}, {"env_map_slot_is_read", envMapSlotIsRead}, {"converted_copies_swept", convertedCopiesAreSwept}, {"converted_copy_survives_update", convertedCopySurvivesUpdate}, {"gpu_timer_covers_offscreen", gpuTimerCoversOffscreen}, {"gpu_timer_splits_the_gather", gpuTimerSplitsTheLabelledGather}, {"gpu_timer_covers_shadows", gpuTimerCoversShadows}, {"overlay_over_frame", overlayOverFrame}, {"gpu_timer_is_opt_in", gpuTimerIsOptIn}, {"msaa_edges", msaaEdges}, {"shadow_camera_layers", shadowCameraLayers}, {"flat_shading_needs_no_normals", flatShadingNeedsNoNormals}, {"map_sampleability_changes", mapSampleabilityChanges}, {"batch_caches_stay_put", batchCachesStayPut}, {"batch_keeps_member_id", batchKeepsMemberId}, {"frustum_culling", frustumCulling},
             {"copied_manual_shadow", copiedManualShadow},
             {"nested_lights_keep_their_shadow_casters", nestedLightsKeepTheirShadowCasters}, {"auto_shadow_lod_chain_is_pinned", autoShadowLodChainIsPinned}, {"shadow_caster_frustum_culling", shadowCasterFrustumCulling}, {"skinned_shadow_caster_frustum_culling", skinnedShadowCasterFrustumCulling}, {"masked_shadow", maskedShadow}, {"alpha_test_node", alphaTestNode}, {"leaf_receiver", leafReceiver}, {"shadow_noise_frame", shadowNoiseFrame},{"foliage_transmission", foliageTransmission}, {"rough_diffuse", roughDiffuse}, {"point_shadow_cube_faces", pointShadowCubeFaces}, {"lamp_source_radius", lampSourceRadius}, {"lamp_source_radius_wall", lampSourceRadiusWall}, {"lamp_source_radius_crate", lampSourceRadiusCrate}, {"contact_shadow_foot", contactShadowFoot}, {"virtual_sun_contact_foot", virtualSunContactFoot}, {"lamp_cache", lampCache}, {"cached_lamp_has_no_uniform_upload", cachedLampHasNoUniformUpload}, {"sun_cache", sunCache}, {"shadow_manual_update", shadowManualUpdate}, {"sun_gpu_instance_cull", sunGpuInstanceCull}, {"lamp_atlas", lampAtlas}, {"gpu_timer_splits_lamp_shadows", gpuTimerSplitsLampShadows}, {"shadow_lights_follow_hierarchy", shadowLightsFollowHierarchy}, {"records_survive_siblings", recordsSurviveSiblings}, {"steady_frame_hashes_no_record", steadyFrameHashesNoRecord}, {"nested_record_cache", nestedRecordCache}, {"frustum_record_retention", frustumRecordRetention}, {"world_sphere_measured_once", worldSphereMeasuredOnce}, {"reflection_reuse", reflectionReuse}, {"program_probes_are_resolved_once", programProbesAreResolvedOnce}, {"late_program_builds_only_after_reveal", lateProgramBuildsOnlyAfterReveal}, {"precache_covers_hidden_objects_and_every_lod_level", precacheCoversHiddenObjectsAndEveryLodLevel}, {"idle_precache_covers_hidden_objects", idlePrecacheCoversHiddenObjects}, {"empty_instanced_sets_are_not_projected", emptyInstancedSetsAreNotProjected}, {"hidden_precache_visits_what_it_compiles", hiddenPrecacheVisitsWhatItCompiles}, {"single_instance_batch_keeps_its_culled_pipeline", singleInstanceBatchKeepsItsCulledPipeline}, {"shadow_depth_pipeline_defers_after_reveal", shadowDepthPipelineDefersAfterReveal}, {"deferred_draw_still_loads_its_textures", deferredDrawStillLoadsItsTextures}, {"virtual_shadow_caster_returns_after_its_pipeline_lands", virtualShadowCasterReturnsAfterItsPipelineLands}, {"maps_share_one_pipeline", mapsShareOnePipeline}, {"serial_uniforms_share_one_pipeline", serialUniformsShareOnePipeline}, {"mirror_programs_precompiled", mirrorProgramsPrecompiled}, {"bone_chains_are_not_projected", boneChainsAreNotProjected}, {"merged_sources_are_not_projected", mergedSourcesAreNotProjected}, {"batch_compacts_in_place", batchCompactsInPlace}, {"gpu_scene_dirty_uploads", gpuSceneDirtyUploads}, {"static_shadow_casters_batch_under_virtual_shadows", staticShadowCastersBatchUnderVirtualShadows}, {"static_shadow_casters_batch_with_their_lod_chain", staticShadowCastersBatchWithTheirLodChain}, {"different_lod_chains_never_share_a_shadow_batch", differentLodChainsNeverShareAShadowBatch}, {"record_cached_scale_and_det_follow_transform_edits", recordCachedScaleAndDetFollowTransformEdits}, {"batch_instance_rows_read_the_scene", batchInstanceRowsReadTheScene}, {"batch_rows_follow_moves_seen_by_another_prepare", batchRowsFollowMovesSeenByAnotherPrepare}, {"transparent_contiguous_runs_batch", transparentContiguousRunsBatchInBackToFrontOrder}, {"spot_light_shadow_selects_coarser_lod_rung", spotLightShadowSelectsCoarserLodRung}, {"spot_light_gpu_instance_cull_keeps_storage_compact", spotLightGpuInstanceCullKeepsStorageCompact}, {"gpu_cull_obb_frustum", gpuCullObbFrustum}, {"fast_quad_rtt_shared_encoder", fastQuadRttSharedEncoder}, {"virtual_shadow_mover_pages_cull_rigid_and_instanced_movers", virtualShadowMoverPagesCullRigidAndInstancedMovers}, {"auto_shadow_lod_chain_reduces_skinned_mesh_with_exact_error", autoShadowLodChainReducesSkinnedMeshWithExactError}, {"vsm_mover_and_spot_use_auto_shadow_lod", vsmMoverAndSpotUseAutoShadowLod})






