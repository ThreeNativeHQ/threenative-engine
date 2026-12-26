// PRD-518 phase 1: the native Bone/Skeleton against the pinned three. skeleton-reference.ts replays
// seven rigs (the glTF fixture and six synthetic ones, chains, a branch, scale, negative scale, a
// computed inverse list and a hole) through three's own Bone and Skeleton and records, after every
// pose, the float32 boneMatrices bits and every node's float64 matrixWorld bits. The native test
// rebuilds each rig from the same table, applies the same writes in the same order, calls pose()
// on the recorded pose and compares every float and double bit for bit.
#include "check.h"
#include "engine/animation/mixer.h"
#include "engine/animation/property_binding.h"
#include "engine/animation/skinning/skeleton.h"
#include "engine/scene/lights.h"
#include "engine/scene/material.h"
#include "engine/scene/raycaster.h"

#include <bit>
#include <cinttypes>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <vector>

using namespace tn::engine;
using namespace tn::engine;

namespace {

#include "skeleton_reference.inc"

std::string bits(double x) {
    char out[17];
    std::snprintf(out, sizeof out, "%016" PRIx64, std::bit_cast<uint64_t>(x));
    return out;
}

void skeletonPose() {
    std::size_t rigCount = 0, poseCount = 0, differ = 0;
    for (int r = 0; r < kRigCount; ++r) {
        const SkinnedRig& rig = kRigs[r];
        std::vector<std::shared_ptr<Object3D>> nodes;
        nodes.reserve(static_cast<std::size_t>(rig.nodeCount));
        for (int i = 0; i < rig.nodeCount; ++i) {
            const SkinnedNode& n = rig.nodes[i];
            std::shared_ptr<Object3D> object = n.isBone
                                                   ? std::static_pointer_cast<Object3D>(std::make_shared<Bone>())
                                                   : std::make_shared<Object3D>();
            object->name = n.name;
            object->position.set(n.t[0], n.t[1], n.t[2]);
            object->quaternion.set(n.q[0], n.q[1], n.q[2], n.q[3]);
            object->scale.set(n.s[0], n.s[1], n.s[2]);
            nodes.push_back(std::move(object));
        }
        for (int i = 0; i < rig.nodeCount; ++i)
            if (rig.nodes[i].parent >= 0) nodes[rig.nodes[i].parent]->add(*nodes[i]);
        Object3D& root = *nodes[rig.root];
        root.updateMatrixWorld(true);

        std::vector<std::shared_ptr<Bone>> bones;
        for (int i = 0; i < rig.boneCount; ++i) {
            const int index = rig.bones[i];
            bones.push_back(index >= 0 ? std::static_pointer_cast<Bone>(nodes[index]) : nullptr);
        }
        std::vector<Matrix4> inverses;
        for (int i = 0; i < rig.inverseCount; ++i) {
            Matrix4 m;
            for (int k = 0; k < 16; ++k) m.elements[k] = rig.inverses[i * 16 + k];
            inverses.push_back(m);
        }
        Skeleton skeleton(bones, inverses);
        ++rigCount;

        for (int p = 0; p < rig.poseCount; ++p) {
            const SkinnedPose& pose = rig.poses[p];
            if (pose.callPose) {
                skeleton.pose();
            } else {
                for (int w = 0; w < pose.writeCount; ++w) {
                    const SkinnedWrite& write = pose.writes[w];
                    Bone* b = bones[write.bone].get();
                    if (b == nullptr) continue;
                    b->position.set(write.t[0], write.t[1], write.t[2]);
                    b->quaternion.set(write.q[0], write.q[1], write.q[2], write.q[3]);
                    b->scale.set(write.s[0], write.s[1], write.s[2]);
                }
            }
            root.updateMatrixWorld(true);
            skeleton.update();
            ++poseCount;

            for (std::size_t k = 0; k < skeleton.boneMatrices.size(); ++k) {
                const uint32_t got = std::bit_cast<uint32_t>(skeleton.boneMatrices[k]);
                if (got == pose.matrices[k]) continue;
                ++differ;
                if (differ <= 5)
                    std::fprintf(stderr, "rig %d pose %d: matrix %zu native %08x three %08x\n", r, p, k, got,
                                 pose.matrices[k]);
            }
            for (int i = 0; i < rig.nodeCount; ++i) {
                for (int k = 0; k < 16; ++k) {
                    const uint64_t got = std::bit_cast<uint64_t>(nodes[i]->matrixWorld.elements[k]);
                    const uint64_t want = std::bit_cast<uint64_t>(pose.worlds[i * 16 + k]);
                    if (got == want) continue;
                    ++differ;
                    if (differ <= 5)
                        std::fprintf(stderr, "rig %d pose %d: node %d world[%d] native %s three %s\n", r, p, i, k,
                                     bits(nodes[i]->matrixWorld.elements[k]).c_str(),
                                     bits(pose.worlds[i * 16 + k]).c_str());
                }
            }
        }

        Bone* found = skeleton.getBoneByName(rig.lookupName);
        int slot = -1;
        for (int i = 0; i < rig.boneCount; ++i)
            if (bones[i].get() == found) slot = i;
        if (slot != rig.lookupResult) {
            ++differ;
            std::fprintf(stderr, "rig %d: getBoneByName(%s) slot %d, three %d\n", r, rig.lookupName, slot,
                         rig.lookupResult);
        }
        if (skeleton.getBoneByName(rig.absentName) != nullptr) {
            ++differ;
            std::fprintf(stderr, "rig %d: getBoneByName(%s) found a bone, three undefined\n", r, rig.absentName);
        }
    }
    std::printf("skeleton: %zu rigs, %zu poses, %zu differ\n", rigCount, poseCount, differ);
    CHECK(differ == 0);
}

void cloneBounds() {
    SkinnedMesh mesh;
    mesh.boundingBox = std::make_shared<Box3>();
    mesh.boundingBox->set({100, 101, 102}, {110, 111, 112});
    std::string error;
    const auto clone = std::dynamic_pointer_cast<SkinnedMesh>(cloneSkeleton(mesh, error));
    CHECK(clone && error.empty());
    CHECK(clone && clone->boundingBox && clone->boundingBox != mesh.boundingBox);
    if (!clone || !clone->boundingBox) return;
    CHECK(clone->boundingBox->equals(*mesh.boundingBox));
    clone->boundingBox->min.x = -1;
    CHECK(mesh.boundingBox->min.x == 100);
}

// The projection mirror clones each light once and keeps the copy in step; the copy has to cast the shadow
// the game's light casts, so the shadow camera's frustum and the receiver settings come across.
void cloneLights() {
    std::string error;
    DirectionalLight sun(Color(1, 0.5, 0.25), 2.4);
    sun.position.set(40, 80, 25);
    static_cast<OrthographicCamera&>(*sun.shadow.camera).left = -120;
    static_cast<OrthographicCamera&>(*sun.shadow.camera).far = 900;
    sun.shadow.mapSize = Vector2{4096, 4096};
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    const auto sunCopy = std::dynamic_pointer_cast<DirectionalLight>(cloneObject(sun, true, error));
    CHECK(sunCopy && error.empty());
    if (!sunCopy) return;
    CHECK(sunCopy.get() != &sun && sunCopy->target != sun.target);
    CHECK(sunCopy->intensity == 2.4 && sunCopy->color.g == 0.5 && sunCopy->position.x == 40);
    const auto& shadowCamera = static_cast<const OrthographicCamera&>(*sunCopy->shadow.camera);
    CHECK(shadowCamera.left == -120 && shadowCamera.far == 900);
    CHECK(sunCopy->shadow.mapSize.x == 4096 && sunCopy->shadow.bias == -0.0005 && sunCopy->shadow.normalBias == 0.02);

    PointLight lamp(Color(1, 1, 1), 1.2, 30, 2);
    lamp.shadow.radius = 4;
    const auto lampCopy = std::dynamic_pointer_cast<PointLight>(cloneObject(lamp, true, error));
    CHECK(lampCopy && lampCopy->distance == 30 && lampCopy->decay == 2 && lampCopy->shadow.radius == 4);

    SpotLight spot(Color(1, 1, 1), 3, 10, 0.5, 0.25, 1);
    const auto spotCopy = std::dynamic_pointer_cast<SpotLight>(cloneObject(spot, true, error));
    CHECK(spotCopy && spotCopy->angle == 0.5 && spotCopy->penumbra == 0.25 && spotCopy->target != spot.target);

    HemisphereLight sky(Color(0.1, 0.2, 0.3), Color(0.4, 0.5, 0.6), 0.7);
    const auto skyCopy = std::dynamic_pointer_cast<HemisphereLight>(cloneObject(sky, true, error));
    CHECK(skyCopy && skyCopy->groundColor.g == 0.5 && skyCopy->intensity == 0.7);

    AmbientLight ambient(Color(1, 1, 1), 0.3);
    CHECK(std::dynamic_pointer_cast<AmbientLight>(cloneObject(ambient, true, error)) != nullptr);
}

// A raycast's triangle tree is built from stored positions; a SkinnedMesh poses them through its bones,
// so a tree would cull the posed triangle. A ray at the posed triangle hits it, as the brute-force path does.
void raycastPosedSkin() {
    // 16 triangles in a row along x (k spans [k-8, k-7]), enough that the tree splits them at x = 0. The bone
    // moves every vertex +4 in x, so triangle 4 (bind pose x [-4, -3]) lands under x = 0.5, inside the bind
    // pose bounds but in the other half of the tree.
    std::vector<double> positions, skinIndex, skinWeight;
    for (int k = 0; k < 16; ++k) {
        positions.insert(positions.end(), {k - 8.0, -1, 0, k - 7.0, -1, 0, k - 7.5, 1, 0});
        for (int v = 0; v < 3; ++v) {
            skinIndex.insert(skinIndex.end(), {0, 0, 0, 0});
            skinWeight.insert(skinWeight.end(), {1, 0, 0, 0});
        }
    }
    auto geometry = std::make_shared<BufferGeometry>();
    geometry->setAttribute("position", BufferAttribute::fromFloats(positions, 3));
    geometry->setAttribute("skinIndex", BufferAttribute::fromFloats(skinIndex, 4));
    geometry->setAttribute("skinWeight", BufferAttribute::fromFloats(skinWeight, 4));
    SkinnedMesh mesh(geometry, std::make_shared<Material>(MaterialType::Basic));
    auto bone = std::make_shared<Bone>();
    mesh.add(*bone);
    mesh.updateMatrixWorld(true);
    mesh.bind(std::make_shared<Skeleton>(std::vector<std::shared_ptr<Bone>>{bone}, std::vector<Matrix4>{}));
    bone->position.set(4, 0, 0);
    mesh.updateMatrixWorld(true);
    mesh.skeleton->update();
    for (const bool brute : {true, false}) {
        Raycaster caster({0.5, 0, 5}, {0, 0, -1});
        caster.meshBruteForceForTesting = brute;
        const auto hits = caster.intersectObject(mesh, false);
        std::printf("posed skin raycast (%s): %zu hits\n", brute ? "brute" : "tree", hits.size());
        CHECK(hits.size() == 1);
    }
    // r188 turns the hit's normal with the bones: a quarter turn about y shows the stored +z normal as +x.
    std::vector<double> normals;
    for (int v = 0; v < 48; ++v) normals.insert(normals.end(), {0, 0, 1});
    geometry->setAttribute("normal", BufferAttribute::fromFloats(normals, 3));
    mesh.material->side = Side::Double;
    bone->position.set(0, 0, 0);
    bone->rotation.set(0, 1.5707963267948966, 0);
    mesh.updateMatrixWorld(true);
    mesh.skeleton->update();
    const auto turned = Raycaster({5, 0, 0.5}, {-1, 0, 0}).intersectObject(mesh, false);
    CHECK(turned.size() == 1 && turned[0].normal);
    if (turned.size() == 1 && turned[0].normal) CHECK(turned[0].normal->x == 1 && std::abs(turned[0].normal->z) < 1e-12);
}

// PRD-878: a skeleton's pose version moves when a bone's local transform is written, by any writer, and
// with nothing else: a moved root, a world walk with no write and a reparented mesh leave it where it was
// (UE 5.8.3: Engine/Source/Runtime/Engine/Private/Components/SkeletalMeshComponent.cpp:1249-1250 marks the
// render data dirty from the anim tick, not from a compare).
void boneLiveness() {
    auto live = std::make_shared<Bone>();
    auto dying = std::make_shared<Bone>();
    Skeleton skeleton({live, dying, nullptr, dying});
    Skeleton shared({dying});
    const auto steady = skeleton.boneLivenessChecks;
    for (int frame = 0; frame < 3; ++frame) {
        CHECK(skeleton.bone(0) == live.get());
        CHECK(skeleton.bone(1) == dying.get());
        CHECK(skeleton.bone(2) == nullptr);
        CHECK(skeleton.bone(3) == dying.get());
        CHECK(skeleton.bone(4) == nullptr);
    }
    CHECK(skeleton.boneLivenessChecks == steady);
    dying.reset();
    CHECK(skeleton.bone(0) == live.get());
    CHECK(skeleton.bone(1) == nullptr);
    CHECK(skeleton.bone(3) == nullptr);
    CHECK(shared.bone(0) == nullptr);
    const auto checked = skeleton.boneLivenessChecks;
    CHECK(checked > steady);
    for (int frame = 0; frame < 3; ++frame) CHECK(skeleton.bone(1) == nullptr);
    CHECK(skeleton.boneLivenessChecks == checked);
    // A bone in a skeleton that goes first has no owner callback to a freed skeleton.
    { Skeleton temporary({live}); }
    live.reset();
    CHECK(skeleton.bone(0) == nullptr);
}

void poseVersion() {
    auto root = std::make_shared<Object3D>();
    auto hips = std::make_shared<Bone>(), head = std::make_shared<Bone>();
    hips->name = "hips";
    head->name = "head";
    root->add(*hips);
    hips->add(*head);
    head->position.y = 1;
    root->updateMatrixWorld(true);
    Skeleton skeleton({hips, head});
    const auto walk = [&] { root->updateMatrixWorld(); return skeleton.poseVersion(); };
    uint64_t seen = walk();
    const auto moved = [&] { const uint64_t now = walk(); const bool changed = now != seen; seen = now; return changed; };
    CHECK(!moved());  // a walk with no write
    root->position.x += 2;
    root->rotation.y = 0.5;
    CHECK(!moved());  // the rig's root moves, its pose does not
    head->position.x = 0.25;  // a raw field write, as the web bridge's in-place views make
    CHECK(moved());
    head->rotateX(0.1);  // a native method
    CHECK(moved());
    animation::PropertyBinding binding(root, "head.quaternion");
    const double quaternion[4] = {0, 0.2, 0, 0.9797958971132712};
    binding.setValue(quaternion, 0);
    CHECK(moved());
    animation::AnimationMixer mixer(root);
    auto clip = std::make_shared<animation::AnimationClip>("sway", 1, std::vector<animation::KeyframeTrack>{
        animation::KeyframeTrack("hips.position", animation::TrackType::Vector, {0, 1}, {0, 0, 0, 1, 0, 0})});
    mixer.clipAction(clip)->play();
    mixer.update(0.25);  // the mixer evaluates and writes the bone
    CHECK(moved());
    CHECK(!moved());  // and nothing wrote it since
    head->position.x = 0.25;  // the same value again: a write that changes nothing is no change
    CHECK(!moved());
    head->matrixAutoUpdate = false;  // the game owns the matrix and writes it with no call: every walk is a new pose
    CHECK(moved());
    CHECK(moved());

    skeleton.deferWorldPalette(1);
    skeleton.init();
    const auto updates = skeleton.worldPaletteUpdates;
    skeleton.ensureWorldPalette();
    CHECK(skeleton.worldPaletteUpdates == updates);
    for (float value : skeleton.boneMatrices) CHECK(value == 0);
}

} // namespace

TN_TEST_MAIN({"bone_liveness", boneLiveness}, {"skeleton_pose", skeletonPose}, {"clone_bounds", cloneBounds}, {"clone_lights", cloneLights},
             {"raycast_posed_skin", raycastPosedSkin}, {"pose_version", poseVersion})
