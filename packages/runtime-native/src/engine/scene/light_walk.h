#pragma once

#include "engine/scene/object3d.h"

namespace tn::engine {

/** The supported lights under a root, including hidden ones, in traversal order.
 * A large streaming scene can change one branch without changing any of its other branches.
 * Remember only the root's immediate child results, with no ownership of the scene objects.
 * An unchanged identity/version is required before any cached light pointer is reused.
 */
class LightWalk {
    struct Branch {
        Object3D::SubtreeKey key = Object3D::kNoSubtree;
        std::size_t nodes = 0;
        std::vector<Object3D*> lights;
    };
    static bool supportedLight(const Object3D& object) {
        const std::string_view type = object.type();
        return type.ends_with("Light") &&
               (type == "DirectionalLight" || type == "SpotLight" || type == "PointLight" ||
                type == "AmbientLight" || type == "HemisphereLight");
    }
    static void visit(Object3D& object, std::vector<Object3D*>& lights, std::size_t& nodes) {
        ++nodes;
        if (supportedLight(object)) lights.push_back(&object);
        for (Object3D* child : object.children)
            if (child) visit(*child, lights, nodes);
    }

    Object3D::SubtreeKey key_ = Object3D::kNoSubtree;
    std::vector<Object3D*> lights_;
    std::vector<Branch> branches_;
    std::size_t nodes_ = 0;

public:
    const std::vector<Object3D*>& collect(Object3D& root) {
        const auto key = root.subtreeKey();
        if (key_ == key) return lights_;
        if (key_.first != key.first) {
            branches_.clear();
            nodes_ = 0;
        }
        key_ = key;
        lights_.clear();
        // Flat or small trees are cheaper to visit directly; never allocate per leaf in a flat scene.
        if (root.children.size() > 256 || (nodes_ != 0 && nodes_ < 4096)) {
            branches_.clear();
            nodes_ = 0;
            visit(root, lights_, nodes_);
            return lights_;
        }
        branches_.resize(root.children.size());
        nodes_ = 1;
        if (supportedLight(root)) lights_.push_back(&root);
        for (std::size_t i = 0; i < root.children.size(); ++i) {
            Object3D* child = root.children[i];
            Branch& branch = branches_[i];
            if (!child) {
                branch = {};
                continue;
            }
            const auto childKey = child->subtreeKey();
            if (branch.key != childKey) {
                branch.key = childKey;
                branch.nodes = 0;
                branch.lights.clear();
                visit(*child, branch.lights, branch.nodes);
            }
            nodes_ += branch.nodes;
            lights_.insert(lights_.end(), branch.lights.begin(), branch.lights.end());
        }
        return lights_;
    }
};

}  // namespace tn::engine
