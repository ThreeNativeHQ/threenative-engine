#include "engine/scene/light_walk.h"
#include "engine/scene/lights.h"
#include "engine/scene/nodes.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <vector>

using namespace tn::engine;

static std::vector<Object3D*> oracle(Object3D& root) {
    std::vector<Object3D*> lights;
    auto visit = [&](auto& self, Object3D& node) -> void {
        if (node.type() == "DirectionalLight" || node.type() == "SpotLight" ||
            node.type() == "PointLight" || node.type() == "AmbientLight" ||
            node.type() == "HemisphereLight") lights.push_back(&node);
        for (auto* child : node.children) if (child) self(self, *child);
    };
    visit(visit, root);
    return lights;
}

static void check(LightWalk& walk, Object3D& root) {
    if (walk.collect(root) != oracle(root)) std::abort();
}

static void regressions() {
    Scene scene, other;
    LightWalk walk;
    std::vector<std::shared_ptr<Group>> groups;
    for (int i = 0; i < 100; ++i) {
        auto group = std::make_shared<Group>();
        groups.push_back(group);
        scene.add(*group);
        for (int j = 0; j < 50; ++j) group->add(*std::make_shared<Object3D>());
    }
    DirectionalLight sun;
    PointLight point;
    SpotLight spot;
    AmbientLight ambient;
    HemisphereLight hemi;
    Light unsupported;
    scene.add(sun);
    groups[5]->add(point);
    groups[6]->add(spot);
    groups[7]->add(ambient);
    groups[8]->add(hemi);
    groups[9]->add(unsupported);
    check(walk, scene);
    check(walk, sun);
    check(walk, scene);
    groups[5]->setVisible(false);
    check(walk, scene);
    groups[1]->add(point);
    check(walk, scene);
    groups[6]->remove(spot);
    check(walk, scene);
    groups[8]->add(*std::make_shared<SpotLight>());
    check(walk, scene);
    scene.remove(*groups[8]);
    groups[8].reset();
    check(walk, scene);
    auto replacement = std::make_shared<Group>();
    replacement->add(*std::make_shared<AmbientLight>());
    scene.add(*replacement);
    check(walk, scene);
    other.add(hemi);
    check(walk, other);
    check(walk, scene);
    scene.remove(*groups[3]);
    scene.add(*groups[3]);
    check(walk, scene);
    for (int i = 0; i < 150; ++i) {
        PointLight temporary;
        auto& group = *groups[(i % 7)];
        group.add(temporary);
        check(walk, scene);
        if (i % 3 == 0) groups[6]->add(temporary);
        check(walk, scene);
        group.add(*std::make_shared<Object3D>());
        temporary.removeFromParent();
        check(walk, scene);
    }
}

int main(int argc, char** argv) {
    if (argc == 1) {
        regressions();
        std::puts("light walk exact ordered oracle passed");
        return 0;
    }
    const unsigned count = std::atoi(argv[1]);
    const unsigned churn = std::atoi(argv[2]);
    const bool flat = std::atoi(argv[3]) != 0;
    const int repeats = std::atoi(argv[4]);
    Scene scene;
    std::vector<std::shared_ptr<Group>> groups;
    for (unsigned g = 0; g < (flat ? 1u : 100u); ++g) {
        auto group = std::make_shared<Group>();
        groups.push_back(group);
        if (!flat) scene.add(*group);
        Object3D& parent = flat ? static_cast<Object3D&>(scene) : *group;
        for (unsigned j = 0; j < count / (flat ? 1u : 100u); ++j)
            parent.add(*std::make_shared<Object3D>());
        if (g % 5 == 0) parent.add(*std::make_shared<PointLight>());
    }
    LightWalk walk;
    check(walk, scene);
    for (int r = -3; r < repeats; ++r) {
        double elapsed = 0;
        uint64_t digest = 1469598103934665603ull;
        for (unsigned f = 0; f < 64; ++f) {
            std::vector<std::shared_ptr<Object3D>> transients;
            for (unsigned j = 0; j < churn; ++j) {
                auto node = std::make_shared<Object3D>();
                (flat ? static_cast<Object3D&>(scene) : *groups[(f+j)%groups.size()]).add(*node);
                transients.push_back(std::move(node));
            }
            auto start = std::chrono::steady_clock::now();
            const auto& found = walk.collect(scene);
            auto end = std::chrono::steady_clock::now();
            elapsed += std::chrono::duration<double, std::milli>(end - start).count();
            for (auto* light : found) digest = (digest ^ light->id()) * 1099511628211ull;
            for (const auto& node : transients) node->removeFromParent();
        }
        if (r >= 0) std::printf("%.8f %016llx\n", elapsed / 64, (unsigned long long)digest);
    }
}
