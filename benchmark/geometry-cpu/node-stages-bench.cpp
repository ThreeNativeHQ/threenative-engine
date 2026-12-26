#include "engine/renderer/renderer_internal.h"
#include <bit>
#include <chrono>
#include <cstdio>
using namespace tn::engine;
using namespace tn::engine::shader;

void bindStages(std::vector<uint8_t>& bytes, std::span<const UniformField* const> vertex,
                std::span<const UniformField* const> frag, const MaterialNodes& nodes,
                float time, const LightState& lights) {
#ifdef TN_PAIRED_NODE_STAGES
    putNodesPair(bytes, 0, vertex, 256, frag, nodes, time, .016f, lights);
#else
    putNodes(bytes, 0, vertex, nodes, time, .016f, lights);
    putNodes(bytes, 256, frag, nodes, time, .016f, lights);
#endif
}
int main(int argc, char** argv) {
    unsigned count = std::atoi(argv[1]), mode = std::atoi(argv[2]);
    std::vector<MaterialNodes> draws(count);
    for (unsigned i=0; i<count; ++i) {
        auto& m = draws[i];
        m.colorNode = shader::graph::uniform("tint", Type::vec(3), {.1, .2, .3});
        m.positionNode = shader::graph::uniform("wind", Type::f32(), {double(i) / count});
        if (mode == 2) {
            m.emissiveNode = shader::graph::uniform("glow", Type::f32(), {.04});
            m.roughnessNode = shader::graph::uniform("grain", Type::f32(), {.8});
        }
    }
    const std::vector<UniformField> vFields{
        {"time", Type::f32(), 0, 4}, {"wind", Type::f32(), 4, 4}, {"notBound", Type::f32(), 8, 4}};
    const std::vector<UniformField> fFields{
        {"deltaTime", Type::f32(), 0, 4}, {"tint", Type::vec(3), 16, 12},
        {"glow", Type::f32(), 28, 4}, {"grain", Type::f32(), 32, 4}};
    std::vector<const UniformField*> vertex, frag;
    if (mode) for (const auto& field : vFields) vertex.push_back(&field);
    for (const auto& field : fFields) frag.push_back(&field);
    const LightState lights;
    std::vector<uint8_t> bytes(512, 0xcd);
    if (argc > 3) {
        // Shared name appears twice in the material: resolving both stages needs only one
        // conflict-check comparison. The two stage field matches are still required.
        MaterialNodes nodes;
        nodes.colorNode = shader::graph::uniform("wind", Type::f32(), {0.25});
        nodes.positionNode = shader::graph::uniform("wind", Type::f32(), {0.25});
        std::vector<const UniformField*> v{&vFields[1]}, f{&vFields[1]};
        waste::setDebugEnabled(true);
        const auto before = waste::counters().uniformNameCompares.load();
        bindStages(bytes, v, f, nodes, 0.f, lights);
        const auto delta = waste::counters().uniformNameCompares.load() - before;
        float a = 0, b = 0;
        std::memcpy(&a, bytes.data() + 4, 4);
        std::memcpy(&b, bytes.data() + 260, 4);
        if (delta != 3 || a != .25f || b != .25f) {
            std::fprintf(stderr, "expected 3 comparisons and .25/.25, got %llu %.4f %.4f\n",
                (unsigned long long)delta, a, b);
            return 1;
        }
        // Observably live graph changes, and exact untouched bytes for absent names.
        shader::graph::setUniformValues(nodes.colorNode, {.75});
        shader::graph::setUniformValues(nodes.positionNode, {.75});
        auto expected = bytes;
        const float changed = .75f;
        std::memcpy(expected.data() + 4, &changed, 4);
        std::memcpy(expected.data() + 260, &changed, 4);
        bindStages(bytes, v, f, nodes, 0.f, lights);
        if (bytes != expected) return 2;
        shader::graph::setUniformValues(nodes.colorNode, {.5});
        try {
            bindStages(bytes, v, f, nodes, 0.f, lights);
            return 3;
        } catch (const std::runtime_error& e) {
            if (std::string_view(e.what()) != "TN_TSL_UNIFORM_CONFLICT: wind") return 4;
        }
        // No fields: should not even resolve the conflicting graph.
        bindStages(bytes, {}, {}, nodes, 0.f, lights);
        if (bytes != expected) return 5;
        shader::graph::setUniformValues(nodes.colorNode, {.75});
        // Verify both one-stage orders preserve the other stage and padding.
        std::fill(bytes.begin(), bytes.end(), 0xcd);
        expected = bytes;
        std::memcpy(expected.data() + 4, &changed, 4);
        bindStages(bytes, v, {}, nodes, 0.f, lights);
        if (bytes != expected) return 6;
        std::memcpy(expected.data() + 260, &changed, 4);
        bindStages(bytes, {}, f, nodes, 0.f, lights);
        if (bytes != expected) return 7;
        UniformField invalid("wind", Type::vec(3), 0, 12);
        std::vector<const UniformField*> bad{&invalid};
        try {
            bindStages(bytes, v, bad, nodes, 0.f, lights);
            return 8;
        } catch (const std::runtime_error& e) {
            if (std::string_view(e.what()) != "TN_TSL_UNIFORM_TYPE: wind") return 9;
        }
        std::puts("PASS shared stage conflict-check and exact writes");
        return 0;
    }
    for (int r=-3; r<32; ++r) {
        const auto start = std::chrono::steady_clock::now();
        for (unsigned f=0; f<64; ++f)
            for (const auto& m : draws) bindStages(bytes, vertex, frag, m, float(f), lights);
        const auto end = std::chrono::steady_clock::now();
        uint64_t hash = 1469598103934665603ull;
        // Independent full output oracle over every draw and both stage regions.
        for (const auto& m : draws) {
            bindStages(bytes, vertex, frag, m, 77.f, lights);
            for (uint8_t b : bytes) hash = (hash ^ b) * 1099511628211ull;
        }
        if (r>=0) std::printf("%u %.9f %016llx\n", count,
            std::chrono::duration<double,std::milli>(end-start).count()/64, (unsigned long long)hash);
    }
}
