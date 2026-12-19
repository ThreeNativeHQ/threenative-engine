// The standard materials, ported from three@0.187.0's TSL node chain line by line where order of
// operations is observable: src/nodes/functions/BSDF/{F_Schlick,V_GGX_SmithCorrelated,D_GGX,
// BRDF_GGX,BRDF_Lambert,DFGLUT}.js, functions/material/getRoughness.js,
// functions/PhysicalLightingModel.js (start, direct, indirect diffuse, indirect specular),
// lighting/HemisphereLightNode.js. Lambert and Phong come from functions/PhongLightingModel.js (its
// Blinn-Phong D_BlinnPhong and BRDF_BlinnPhong) as materials/nodes/Mesh{Lambert,Phong}NodeMaterial.js
// wire them. r186/r187 re-derived the energy conservation (PhysicalLightingModel.js:591-638, 675-703,
// 786-798, 854-895): the DFG texel is sampled once in start() and shared, BRDF_GGX_Multiscatter is
// gone, and both the direct and the indirect diffuse layers lose the energy the specular lobe keeps.

#include "standard.h"
#include "pmrem.h"
#include <stdexcept>
#include <algorithm>
#include "engine/shader/tsl/tsl.h"

#include <functional>
#include <numbers>
#include <unordered_set>

namespace tn::engine::shader {

namespace {

constexpr float kPi = std::numbers::pi_v<float>;
constexpr float kEpsilon = 1e-6f;  // MathNode EPSILON

// Unreal's Substrate rough diffuse, the EON model (PRD-653). The fit constants are the model's; the 0.4 and the
// 20 cm are Diffuse_GGX_Rough's (Engine/Shaders/Private/BRDF.ush): EON's roughness is 0.4 x the material's, and
// a lamp of 20 cm or more is shaded as Lambert, with the weight falling linearly between.
constexpr float kEonRoughnessScale = 0.4f;
constexpr float kEonSizeLimit = 0.2f;  // metres
constexpr float kEonSingleLoss = 1.0f - 1.0f / (1.0f + (0.5f - 2.0f / (3.0f * kPi)));
constexpr float kEonMultiTilt = 0.262048f;
constexpr float kEonAlbedoGain = 0.189468f;

struct Tsl {
    Program& p;
    ExprId f(float v) { return p.constant(v); }
    ExprId pow2(ExprId x) { return p.mul(x, x); }
    ExprId oneMinus(ExprId x) { return p.sub(f(1), x); }
    ExprId saturate(ExprId x) { return p.call("clamp", {x, f(0), f(1)}); }
    ExprId dot(ExprId a, ExprId b) { return p.call("dot", {a, b}); }
};

// F_Schlick( f0, f90, dotVH )
ExprId fSchlick(Tsl& t, ExprId f0, ExprId f90, ExprId dotVH) {
    Program& p = t.p;
    const ExprId fresnel = p.call("exp2", {p.mul(p.sub(p.mul(dotVH, t.f(-5.55473f)), t.f(6.98316f)), dotVH)});
    return p.add(p.mul(f0, t.oneMinus(fresnel)), p.mul(f90, fresnel));
}

// V_GGX_SmithCorrelated( alpha, dotNL, dotNV )
ExprId vGgxSmithCorrelated(Tsl& t, ExprId alpha, ExprId dotNL, ExprId dotNV) {
    Program& p = t.p;
    const ExprId a2 = t.pow2(alpha);
    const ExprId gv = p.mul(dotNL, p.call("sqrt", {p.add(a2, p.mul(t.oneMinus(a2), t.pow2(dotNV)))}));
    const ExprId gl = p.mul(dotNV, p.call("sqrt", {p.add(a2, p.mul(t.oneMinus(a2), t.pow2(dotNL)))}));
    return p.div(t.f(0.5f), p.call("max", {p.add(gv, gl), t.f(kEpsilon)}));
}

// D_GGX( alpha, dotNH )
ExprId dGgx(Tsl& t, ExprId alpha, ExprId dotNH) {
    Program& p = t.p;
    const ExprId a2 = t.pow2(alpha);
    const ExprId denom = t.oneMinus(p.mul(t.pow2(dotNH), t.oneMinus(a2)));  // avoid alpha = 0 with dotNH = 1
    return p.mul(p.div(a2, t.pow2(denom)), t.f(1 / kPi));
}

// D_Charlie( roughness, dotNH ), Estevez and Kulla 2017's sheen distribution (three r187 BSDF/BRDF_Sheen.js). UE 5.8.3:
// Engine/Shaders/Private/BRDF.ush:697-703 is the same curve on Roughness; three squares the roughness first and floors
// sin^2(h) at 2^-7 so the power stays finite in half precision, and the engine keeps three's form (the parity target).
ExprId dCharlie(Tsl& t, ExprId roughness, ExprId dotNH) {
    Program& p = t.p;
    const ExprId invAlpha = p.div(t.f(1), t.pow2(roughness));
    const ExprId sin2h = p.call("max", {t.oneMinus(t.pow2(dotNH)), t.f(0.0078125f)});
    return p.div(p.mul(p.add(t.f(2), invAlpha), p.call("pow", {sin2h, p.mul(invAlpha, t.f(0.5f))})), t.f(2 * kPi));
}

// V_Neubelt( dotNV, dotNL ): Neubelt and Pettineo 2013's sheen visibility, saturated (three r187 BRDF_Sheen.js). UE 5.8.3:
// Engine/Shaders/Private/BRDF.ush:727-730 (Vis_Ashikhmin) is the same 1 / (4 (NoL + NoV - NoL NoV)), unclamped.
ExprId vNeubelt(Tsl& t, ExprId dotNV, ExprId dotNL) {
    Program& p = t.p;
    return t.saturate(p.div(t.f(1), p.mul(t.f(4), p.sub(p.add(dotNL, dotNV), p.mul(dotNL, dotNV)))));
}

// IBLSheenBRDF( normal, viewDir, roughness ): the directional albedo of the Charlie sheen, a curve fit over the
// hemisphere (three r187 PhysicalLightingModel.js:295-308). It is both the sheen's environment term and its energy
// compensation, the role UE 5.8.3's ComputeClothEnergyTermsA plays in ClothBxDF (ShadingModels.ush:674-714).
ExprId iblSheenBrdf(Tsl& t, ExprId normal, ExprId viewDir, ExprId roughness) {
    Program& p = t.p;
    const ExprId dotNV = t.saturate(t.dot(normal, viewDir));
    const ExprId r2 = t.pow2(roughness);
    const ExprId rInv = p.div(t.f(1), p.add(roughness, t.f(0.1f)));
    const ExprId a = p.sub(p.add(p.add(t.f(-1.9362f), p.mul(roughness, t.f(1.0678f))), p.mul(r2, t.f(0.4573f))),
                           p.mul(rInv, t.f(0.8469f)));
    const ExprId b = p.sub(p.sub(p.add(t.f(-0.6014f), p.mul(roughness, t.f(0.5538f))), p.mul(r2, t.f(0.4670f))),
                           p.mul(rInv, t.f(0.1255f)));
    return t.saturate(p.call("exp", {p.add(p.mul(a, dotNV), b)}));
}

// max(sheen.r, sheen.g, sheen.b): the sheen's strongest channel, which its energy compensation scales by.
ExprId maxChannel(Tsl& t, ExprId rgb) {
    Program& p = t.p;
    return p.call("max", {p.call("max", {p.swizzle(rgb, "x"), p.swizzle(rgb, "y")}), p.swizzle(rgb, "z")});
}

// V_GGX_SmithCorrelated_Anisotropic( alphaT, alphaB, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL ), Filament's
// anisotropic Smith visibility. three r187: src/nodes/functions/BSDF/V_GGX_SmithCorrelated_Anisotropic.js.
ExprId vGgxSmithCorrelatedAnisotropic(Tsl& t, ExprId alphaT, ExprId alphaB, ExprId dotTV, ExprId dotBV,
                                      ExprId dotTL, ExprId dotBL, ExprId dotNV, ExprId dotNL) {
    Program& p = t.p;
    const auto length3 = [&](ExprId a, ExprId b, ExprId c) {
        return p.call("length", {p.construct(Type::vec(3), {a, b, c})});
    };
    const ExprId gv = p.mul(dotNL, length3(p.mul(alphaT, dotTV), p.mul(alphaB, dotBV), dotNV));
    const ExprId gl = p.mul(dotNV, length3(p.mul(alphaT, dotTL), p.mul(alphaB, dotBL), dotNL));
    return p.div(t.f(0.5f), p.call("max", {p.add(gv, gl), t.f(kEpsilon)}));
}

// D_GGX_Anisotropic( alphaT, alphaB, dotNH, dotTH, dotBH ), Filament's anisotropic GGX distribution.
// three r187: src/nodes/functions/BSDF/D_GGX_Anisotropic.js.
ExprId dGgxAnisotropic(Tsl& t, ExprId alphaT, ExprId alphaB, ExprId dotNH, ExprId dotTH, ExprId dotBH) {
    Program& p = t.p;
    const ExprId a2 = p.mul(alphaT, alphaB);
    const ExprId v = p.construct(Type::vec(3), {p.mul(alphaB, dotTH), p.mul(alphaT, dotBH), p.mul(a2, dotNH)});
    const ExprId w2 = p.div(a2, p.call("dot", {v, v}));
    return p.mul(t.f(1 / kPi), p.mul(a2, t.pow2(w2)));
}

struct Surface {
    ExprId normal;   // normalView
    ExprId view;     // positionViewDirection
    ExprId roughness;
    ExprId f0;       // specularColorBlended
    ExprId f90;
    uint32_t dfg;
    // three's USE_ANISOTROPY (BRDF_GGX.js:29-46): the tangent alpha and the anisotropy frame, in view space.
    // kInvalid alphaT keeps the isotropic GGX.
    ExprId alphaT = kInvalid;
    ExprId tangent = kInvalid;    // anisotropyT
    ExprId bitangent = kInvalid;  // anisotropyB
};

// BRDF_GGX( lightDirection, f0, f90, roughness ). r187 BRDF_GGX.js:14 raises the roughness to 0.045
// first: a punctual light needs a minimum roughness to show a highlight. With USE_ANISOTROPY the
// visibility and the distribution read the anisotropy frame and alphaT clamped to the base alpha.
ExprId brdfGgx(Tsl& t, const Surface& s, ExprId light) {
    Program& p = t.p;
    const ExprId alpha = t.pow2(p.call("max", {s.roughness, t.f(0.045f)}));  // UE4's roughness
    const ExprId half = p.call("normalize", {p.add(light, s.view)});
    const ExprId dotNL = t.saturate(t.dot(s.normal, light));
    const ExprId dotNV = t.saturate(t.dot(s.normal, s.view));
    const ExprId dotNH = t.saturate(t.dot(s.normal, half));
    const ExprId dotVH = t.saturate(t.dot(s.view, half));
    const ExprId F = fSchlick(t, s.f0, s.f90, dotVH);
    if (s.alphaT != kInvalid) {
        const ExprId dotTL = t.dot(s.tangent, light);
        const ExprId dotTV = t.dot(s.tangent, s.view);
        const ExprId dotTH = t.dot(s.tangent, half);
        const ExprId dotBL = t.dot(s.bitangent, light);
        const ExprId dotBV = t.dot(s.bitangent, s.view);
        const ExprId dotBH = t.dot(s.bitangent, half);
        const ExprId alphaT = p.call("max", {s.alphaT, alpha});
        const ExprId V = vGgxSmithCorrelatedAnisotropic(t, alphaT, alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL);
        const ExprId D = dGgxAnisotropic(t, alphaT, alpha, dotNH, dotTH, dotBH);
        return p.mul(p.mul(F, V), D);
    }
    return p.mul(p.mul(F, vGgxSmithCorrelated(t, alpha, dotNL, dotNV)), dGgx(t, alpha, dotNH));
}

// DFGLUT( roughness, dotNV ).rg
ExprId dfgLut(Tsl& t, const Surface& s, ExprId dotNV) {
    Program& p = t.p;
    return p.swizzle(p.sample(s.dfg, p.construct(Type::vec(2), {s.roughness, dotNV})), "xy");
}

// D_BlinnPhong( dotNH ) = ( shininess * 0.5 + 1.0 ) * (1/pi) * pow( dotNH, shininess )
ExprId dBlinnPhong(Tsl& t, ExprId shininess, ExprId dotNH) {
    Program& p = t.p;
    const ExprId base = p.add(p.mul(shininess, t.f(0.5f)), t.f(1));
    return p.mul(p.mul(base, t.f(1 / kPi)), p.call("pow", {dotNH, shininess}));
}

// BRDF_BlinnPhong( lightDirection ): F_Schlick(specularColor, 1.0, dotVH) * 0.25 * D_BlinnPhong,
// with G_BlinnPhong_Implicit = float(0.25). lightDirection is view space, like normalView.
ExprId brdfBlinnPhong(Tsl& t, ExprId normalView, ExprId positionViewDirection, ExprId lightDirection,
                      ExprId specularColor, ExprId shininess) {
    Program& p = t.p;
    const ExprId halfDir = p.call("normalize", {p.add(lightDirection, positionViewDirection)});
    const ExprId dotNH = t.saturate(t.dot(normalView, halfDir));
    const ExprId dotVH = t.saturate(t.dot(positionViewDirection, halfDir));
    const ExprId F = fSchlick(t, specularColor, t.f(1), dotVH);
    return p.mul(p.mul(F, t.f(0.25f)), dBlinnPhong(t, shininess, dotNH));
}

// ---------------------------------------------------------------------------------------------
// Environment (IBL): three@0.187.0's PMREM sampling, nodes/pmrem/PMREMNode.js:336 and
// nodes/pmrem/PMREMUtils.js:19. The PMREM is a six-mip cube render target whose mip `lod` holds
// the radiance for roughness `lodToRoughness(lod, maxLod) = 1 - sqrt(1 - lod/maxLod)`, inverted
// here by roughnessToMip. The cubeUV atlas, its piecewise roughness ramp and its 16px filter tiles
// are gone in r187, as is the render-target Y flip (that flip only ever cancelled the atlas layout).

// roughnessToMip(roughness, maxLod): PMREMUtils.js:19, `maxLod * r * (2 - r)` with r clamped.
ExprId roughnessToMip(Program& p, ExprId roughness, std::string_view prefix) {
    auto f = [&](float v) { return p.constant(v); };
    const ExprId r = p.call("clamp", {roughness, f(0), f(1)});
    return p.mul(p.uniform(std::string(prefix) + "MaxMip", Type::f32()), p.mul(r, p.sub(f(2), r)));
}

// three's PhysicalLightingModel.computeMultiscattering (r187 :623), returning (singleScatter,
// multiScatter) for one f0 from the DFG texel start() sampled once at dotNV.
struct Multiscatter {
    ExprId single;
    ExprId multi;
};
Multiscatter computeMultiscattering(Tsl& t, ExprId fab, ExprId f0, ExprId specularF90) {
    Program& p = t.p;
    auto f = [&](float v) { return p.constant(v); };
    const ExprId FssEss = p.add(p.mul(f0, p.swizzle(fab, "x")), p.mul(specularF90, p.swizzle(fab, "y")));
    const ExprId Ess = p.add(p.swizzle(fab, "x"), p.swizzle(fab, "y"));
    const ExprId Ems = p.sub(f(1), Ess);
    const ExprId Favg = p.add(f0, p.mul(t.oneMinus(f0), f(0.047619f)));
    const ExprId Fms = p.div(p.mul(FssEss, Favg), p.sub(f(1), p.mul(Ems, Favg)));
    return {FssEss, p.mul(Fms, Ems)};
}

// three's `direction.transformDirection(cameraWorldMatrix)`: normalize((mat4 * vec4(v, 0)).xyz).
ExprId transformDirection(Program& p, ExprId m, ExprId v) {
    return p.call("normalize", {p.swizzle(p.mul(m, p.construct(Type::vec(4), {v, p.constant(0.0f)})), "xyz")});
}

}  // namespace

ExprId pmremSample(Program& p, uint32_t texture, ExprId direction, ExprId roughness, std::string_view prefix) {
    // PMREMNode.setup (:336) samples the cube node with `materialEnvRotation.mul(uvNode)`;
    // CubeTextureNode.setupUV (:115) then negates x for the WebGPU coordinate system, which is where
    // the WebGPU cube face order puts three's: every cube the engine bakes is drawn the way
    // CubeCamera draws it, so every read of one negates x too (backgroundCube does the same).
    auto f = [&](float v) { return p.constant(v); };
    const ExprId flipped = p.construct(Type::vec(3), {p.neg(p.swizzle(direction, "x")),
                                                      p.swizzle(direction, "yz")});
    return p.swizzle(p.sampleLevel(texture, flipped, roughnessToMip(p, roughness, prefix)), "rgb");
}

std::vector<std::string> unsupportedFeatures(const StandardMaterial& m) {
    std::vector<std::string> out;
    auto check = [&](float value, const char* feature) {
        if (value != 0) out.push_back(std::string("TN_MATERIAL_UNSUPPORTED ") + feature);
    };
    check(m.transmission, "transmission");
    check(m.iridescence, "iridescence");
    check(m.dispersion, "dispersion");
    return out;
}

// three's instance() on the local vertex: positionLocal = (instanceMatrix * positionLocal).xyz and
// normalLocal = transformNormal(normalLocal, instanceMatrix), i.e. normalize(transpose(inverse(
// mat3(instanceMatrix))) * normal). WGSL has no inverse(): for columns a, b, c the inverse transpose is
// mat3(cross(b, c), cross(c, a), cross(a, b)) / dot(a, cross(b, c)), the sign kept for mirrored instances.
struct LocalVertex {
    ExprId position;      // vec4, w = 1
    ExprId normal;        // vec3; kInvalid without one
    ExprId instanceColor; // vec3; kInvalid without one (outputInstanceColor)
    ExprId uv;            // vec2; kInvalid without a map (outputMapUv)
};

// The slot's requested type is three's subBuild/vecN/float conversion, including vector padding.
static ExprId nodeType(Program& p, ExprId id, Type type) {
    if (id == kInvalid) return p.call("invalid NodeMaterial expression", {});
    const Type source = p.expr(id).type;
    if (source.rows > type.rows && !source.isMatrix())
        return p.construct(type, {p.swizzle(id, std::string_view("xyzw").substr(0, type.rows))});
    if (source.isVector() && type.isVector() && source.rows < type.rows) {
        std::vector<ExprId> parts{id};
        for (unsigned lane = source.rows; lane < type.rows; ++lane) parts.push_back(p.constant(lane == 3 ? 1.0f : 0.0f));
        return p.construct(type, parts);
    }
    return p.construct(type, {id});
}

// The persistent original instance index a draw's compacted slot reads. A GPU-culled draw's vertex stage sees the
// survivor ordinal in `instanceIndex`; `gpuCullIds` maps it back to the instance the plan packed, so current and
// previous transforms of survivor k stay at the same original index and the ids and base never carry the previous
// frame's prefix.
static ExprId instanceSlotIndex(Program& v, const VertexVariant& variant) {
    if (variant.vsmBatched) {
        const uint32_t records = v.storageBuffer("vsmPageRecords", Type::u32());
        const ExprId recordIdx = v.add(v.construct(Type::u32(), {v.uniform("vsmRecordBase", Type::f32())}),
                                       v.builtin("instanceIndex"));
        return v.loadStorage(records, v.mul(recordIdx, v.construct(Type::u32(), {v.constant(2)})));
    }
    if (!variant.gpuCulled) return v.builtin("instanceIndex");
    const uint32_t cullIds = v.storageBuffer("gpuCullIds", Type::u32());
    const ExprId idBase = v.construct(Type::u32(), {v.uniform("gpuCullIdBase", Type::f32())});
    return v.loadStorage(cullIds, v.add(idBase, v.builtin("instanceIndex")));
}

// The engine TSL instanceMatrix(): the drawn instance's matrix, as graph inputs tnInstanceMatrix0..3 (a mat4 cannot
// cross stages; each vec4 column can). Each is the column applyInstance reads, or identity for a draw that is not
// instanced, so one node material serves instanced and plain meshes: what three's Fn reads through builder.object.
static ExprId instanceColumn(Program& v, const VertexVariant& variant, int index, const std::string& previous = "") {
    if (!variant.instanced) {
        std::vector<ExprId> lanes;
        for (int row = 0; row < 4; ++row) lanes.push_back(v.constant(row == index ? 1.0f : 0.0f));
        return v.construct(Type::vec(4), lanes);
    }
    if (!variant.instanceStorage) return v.attribute("instanceMatrix" + std::to_string(index), Type::vec(4));
    const uint32_t instances = v.storageBuffer(previous + "instances", Type::vec(4));
    const ExprId base = v.add(v.construct(Type::u32(), {v.uniform(previous + "instanceBase", Type::f32())}),
                              v.mul(instanceSlotIndex(v, variant), v.construct(Type::u32(), {v.constant(5)})));
    return v.loadStorage(instances, v.add(base, v.construct(Type::u32(), {v.constant(index)})));
}
static constexpr std::string_view kInstanceColumn = "tnInstanceMatrix";
// True when `root` reads an attribute or named varying whose name starts with `prefix`.
static bool readsInput(const graph::Node& root, std::string_view prefix) {
    std::unordered_set<const graph::NodeData*> seen;
    const std::function<bool(const graph::Node&)> visit = [&](const graph::Node& n) {
        if (!n || !seen.insert(n.get()).second) return false;
        if ((n->kind == graph::Kind::Attribute || n->kind == graph::Kind::Varying) && n->name.starts_with(prefix)) return true;
        for (const auto* list : {&n->args, &n->body, &n->otherwise})
            for (const auto& child : *list)
                if (visit(child)) return true;
        return false;
    };
    return visit(root);
}
// The inputs a vertex-stage lowering of `graph` reads beside positionLocal: r187's positionWorld and positionView
// there are modelWorldMatrix (then the view) times positionLocal, computed in the stage rather than read as the
// fragment's varyings (a wind-swayed caster's positionNode, Strata's forest). instanceMatrix()'s columns bind only
// when the graph reads them.
static void vertexInputs(Program& v, const VertexVariant& variant, const graph::Node& graph,
                           std::unordered_map<std::string, ExprId>& inputs, const std::string& previous = "") {
    const bool world = readsInput(graph, "positionWorld"), view = readsInput(graph, "positionView");
    if (const auto local = inputs.find("positionLocal"); local != inputs.end() && (world || view)) {
        const ExprId placed = v.mul(v.uniform("modelMatrix", Type::mat(4, 4)),
                                    v.construct(Type::vec(4), {local->second, v.constant(1.0f)}));
        if (world) inputs.try_emplace("positionWorld", v.swizzle(placed, "xyz"));
        if (view) inputs.try_emplace("positionView", v.swizzle(v.mul(v.uniform("viewMatrix", Type::mat(4, 4)), placed), "xyz"));
    }
    if (!readsInput(graph, kInstanceColumn)) return;
    for (int i = 0; i < 4; ++i) inputs[std::string(kInstanceColumn) + std::to_string(i)] = instanceColumn(v, variant, i, previous);
}

static LocalVertex localVertex(Program& v, const VertexVariant& variant, bool withNormal,
                               const std::unordered_map<std::string, ExprId>& uniformInputs = {},
                               bool previousFrame = false) {
    ExprId position = v.attribute("position", Type::vec(3));
    ExprId normal = withNormal ? v.attribute("normal", Type::vec(3)) : kInvalid;
    if (variant.morphTargets > 0) {
        // morphReference: scale by the base influence, then add each target times its influence,
        // in target order; texel = vertexIndex * stride + offset inside target i's block.
        const uint32_t data = v.storageBuffer("morphData", Type::vec(4));
        const uint32_t influences = v.storageBuffer("morphInfluences", Type::f32());
        const ExprId dataBase = v.construct(Type::u32(), {v.uniform("morphBase", Type::f32())});
        const ExprId influenceBase = v.construct(Type::u32(), {v.uniform("morphInfluenceBase", Type::f32())});
        const ExprId vertexCount = v.construct(Type::u32(), {v.uniform("morphVertexCount", Type::f32())});
        const ExprId base = v.uniform("morphBaseInfluence", Type::f32());
        const bool normals = variant.morphNormals && withNormal;
        const ExprId stride = v.constant(int32_t(variant.morphNormals ? 2 : 1));
        const ExprId strideU = v.construct(Type::u32(), {stride});
        const ExprId texel = v.mul(v.builtin("vertexIndex"), strideU);
        position = v.mul(position, base);
        if (normals) normal = v.mul(normal, base);
        for (int i = 0; i < variant.morphTargets; ++i) {
            const ExprId target = v.add(dataBase, v.mul(v.mul(v.construct(Type::u32(), {v.constant(i)}), vertexCount), strideU));
            const ExprId influence = v.loadStorage(influences, v.add(influenceBase, v.construct(Type::u32(), {v.constant(i)})));
            const ExprId at = v.add(target, texel);
            position = v.add(position, v.mul(v.swizzle(v.loadStorage(data, at), "xyz"), influence));
            if (normals)
                normal = v.add(normal, v.mul(v.swizzle(v.loadStorage(data, v.add(at, v.construct(Type::u32(), {v.constant(1)}))), "xyz"), influence));
        }
    }
    uint32_t instances = 0;
    ExprId instanceBase = kInvalid;
    // The velocity stage's previous position reads the previous frame's instances and palette at their previous bases.
    const std::string previous = previousFrame ? previousDeformationUniformPrefix : "";
    if (variant.instanceStorage) {
        instances = v.storageBuffer(previous + "instances", Type::vec(4));
        instanceBase = v.add(v.construct(Type::u32(), {v.uniform(previous + "instanceBase", Type::f32())}),
                            v.mul(instanceSlotIndex(v, variant), v.construct(Type::u32(), {v.constant(5)})));
    }
    const auto applyInstance = [&] {
        if (!variant.instanced)
            return;
        const auto column = [&](int index) {
            return variant.instanceStorage
                ? v.loadStorage(instances, v.add(instanceBase, v.construct(Type::u32(), {v.constant(index)})))
                : v.attribute("instanceMatrix" + std::to_string(index), Type::vec(4));
        };
        const ExprId c0 = column(0), c1 = column(1), c2 = column(2), c3 = column(3);
        const ExprId matrix = v.construct(Type::mat(4, 4), {c0, c1, c2, c3});
        position = v.swizzle(v.mul(matrix, v.construct(Type::vec(4), {position, v.constant(1.0f)})), "xyz");
        if (withNormal) {
            const ExprId a = v.swizzle(c0, "xyz"), b = v.swizzle(c1, "xyz"), c = v.swizzle(c2, "xyz");
            const ExprId bc = v.call("cross", {b, c});
            const ExprId inverseTranspose =
                v.construct(Type::mat(3, 3), {bc, v.call("cross", {c, a}), v.call("cross", {a, b})});
            normal = v.call("normalize", {v.div(v.mul(inverseTranspose, normal), v.call("dot", {a, bc}))});
        }
    };
    if (!variant.skinnedPalette && !variant.skinInstanceValues)
        applyInstance();
    if (variant.skinned) {
        // getSkinnedPosition and getSkinnedNormalAndTangent, operand for operand.
        const uint32_t bones = v.storageBuffer(previous + "boneMatrices", Type::mat(4, 4));
        ExprId baseExpr = v.construct(Type::u32(), {v.uniform(previous + "boneBase", Type::f32())});
        ExprId bindMatrix = kInvalid;
        ExprId bindMatrixInverse = kInvalid;
        if (variant.skinInstanceValues) {
            // A grouped shadow caster's palette base (plus optional bind pair when non-identity):
            // 1 vec4 per instance when skinIdentityBind, else 9 vec4s per instance.
            const uint32_t skin = v.storageBuffer("shadowSkin", Type::vec(4));
            const uint32_t stride = variant.skinIdentityBind ? 1 : 9;
            const ExprId at = v.add(baseExpr, v.mul(instanceSlotIndex(v, variant), v.construct(Type::u32(), {v.constant(int32_t(stride))})));
            const auto record = [&](int index) {
                return v.loadStorage(skin, v.add(at, v.construct(Type::u32(), {v.constant(index)})));
            };
            baseExpr = v.construct(Type::u32(), {v.swizzle(record(0), "x")});
            if (!variant.skinIdentityBind) {
                const auto columns = [&](int first) {
                    return v.construct(Type::mat(4, 4),
                                       {record(first), record(first + 1), record(first + 2), record(first + 3)});
                };
                bindMatrix = columns(1);
                bindMatrixInverse = columns(5);
            }
        } else {
            if (!variant.skinIdentityBind) {
                bindMatrix = v.uniform("bindMatrix", Type::mat(4, 4));
                bindMatrixInverse = v.uniform("bindMatrixInverse", Type::mat(4, 4));
            }
            if (variant.skinnedPalette) {
                const ExprId stride = v.construct(Type::u32(), {v.uniform("boneStride", Type::f32())});
                baseExpr = v.add(baseExpr, v.mul(instanceSlotIndex(v, variant), stride));
            }
        }
        // Materialize base, index, weight, and bind-transformed inputs before branching on non-zero weights.
        const ExprId base = v.load(v.var(Type::u32(), baseExpr));
        const ExprId index = v.load(v.var(Type::vec(4, Type::Scalar::U32), v.attribute("skinIndex", Type::vec(4, Type::Scalar::U32))));
        const ExprId weight = v.load(v.var(Type::vec(4), v.attribute("skinWeight", Type::vec(4))));
        const ExprId pos4 = v.construct(Type::vec(4), {position, v.constant(1.0f)});
        const ExprId skinVertex = v.load(v.var(Type::vec(4),
            variant.skinIdentityBind ? pos4 : v.mul(bindMatrix, pos4)));
        ExprId skinNormal = kInvalid;
        if (withNormal) {
            const ExprId norm4 = v.construct(Type::vec(4), {normal, v.constant(0.0f)});
            skinNormal = v.load(v.var(Type::vec(4),
                variant.skinIdentityBind ? norm4 : v.mul(bindMatrix, norm4)));
        }
        const ExprId w0 = v.swizzle(weight, "x");
        const ExprId bone0 = v.loadStorage(bones, v.add(base, v.swizzle(index, "x")));
        const VarId skinnedVar = v.var(Type::vec(4), v.mul(v.mul(bone0, skinVertex), w0));
        VarId normVar{};
        if (withNormal) normVar = v.var(Type::vec(4), v.mul(v.mul(bone0, skinNormal), w0));
        for (int k = 1; k < 4; ++k) {
            const char lane[2] = {"xyzw"[k], 0};
            const ExprId wk = v.swizzle(weight, lane);
            v.If(v.less(v.constant(0.0f), wk), [&] {
                const ExprId bk = v.loadStorage(bones, v.add(base, v.swizzle(index, lane)));
                v.assign(skinnedVar, v.add(v.load(skinnedVar), v.mul(v.mul(bk, skinVertex), wk)));
                if (withNormal)
                    v.assign(normVar, v.add(v.load(normVar), v.mul(v.mul(bk, skinNormal), wk)));
            });
        }
        // JOINTS_k / WEIGHTS_k past the first four (PRD-1017): the same weighted sum over every extra set.
        for (int set = 1; set < variant.skinSets; ++set) {
            const ExprId joints = v.load(v.var(Type::vec(4), v.attribute("joints_" + std::to_string(set), Type::vec(4))));
            const ExprId weights = v.load(v.var(Type::vec(4), v.attribute("weights_" + std::to_string(set), Type::vec(4))));
            for (int k = 0; k < 4; ++k) {
                const char lane[2] = {"xyzw"[k], 0};
                const ExprId wk = v.swizzle(weights, lane);
                v.If(v.less(v.constant(0.0f), wk), [&] {
                    const ExprId joint = v.construct(Type::u32(), {v.swizzle(joints, lane)});
                    const ExprId bk = v.loadStorage(bones, v.add(base, joint));
                    v.assign(skinnedVar, v.add(v.load(skinnedVar), v.mul(v.mul(bk, skinVertex), wk)));
                    if (withNormal)
                        v.assign(normVar, v.add(v.load(normVar), v.mul(v.mul(bk, skinNormal), wk)));
                });
            }
        }
        const ExprId skinnedSum = v.load(skinnedVar);
        position = v.swizzle(variant.skinIdentityBind ? skinnedSum : v.mul(bindMatrixInverse, skinnedSum), "xyz");
        if (withNormal) {
            const ExprId normSum = v.load(normVar);
            normal = v.call("normalize", {v.swizzle(variant.skinIdentityBind ? normSum : v.mul(bindMatrixInverse, normSum), "xyz")});
        }
    }
    // Palette matrices are world-space (identity placement) or rig-relative: placement must be
    // outside the skin fold for both positions and inverse-transpose normals, including mixed slots.
    if (variant.skinnedPalette || variant.skinInstanceValues)
        applyInstance();
    // NodeMaterial.setupPosition: `positionLocal.assign(positionNode)` after morph, skinning and instancing.
    if (variant.positionNode) position = variant.positionNode->build(v, position);
    if (variant.nodes.positionNode) {
        tsl::Build build(v);
        auto inputs = uniformInputs;
        inputs["positionLocal"] = position;
        vertexInputs(v, variant, variant.nodes.positionNode, inputs, previous);
        position = nodeType(v, graph::lower(variant.nodes.positionNode, v, inputs), Type::vec(3));
    }
    ExprId instanceColor = !variant.instanceColor ? kInvalid : variant.instanceStorage
        ? v.swizzle(v.loadStorage(instances, v.add(instanceBase, v.construct(Type::u32(), {v.constant(4)}))), "xyz")
        : v.attribute("instanceColor", Type::vec(3));
    // setupDiffuseColor: colorNode.mul(vertexColor()), a vec4 whose alpha is 1 for an rgb attribute. The
    // instance colour is constant over a triangle, so their product interpolates as three's two factors.
    if (variant.vertexColors) {
        ExprId vertexColor = v.attribute("color", Type::vec(variant.vertexColors));
        if (variant.vertexColors == 3) vertexColor = v.construct(Type::vec(4), {vertexColor, v.constant(1.0f)});
        instanceColor = instanceColor == kInvalid ? vertexColor
            : v.mul(v.construct(Type::vec(4), {instanceColor, v.constant(1.0f)}), vertexColor);
    }
    const ExprId uv = (variant.map || variant.normalMap || variant.pbrMaps || variant.anisotropy) && !variant.background
                          ? v.attribute("uv", Type::vec(2)) : kInvalid;
    return {v.construct(Type::vec(4), {position, v.constant(1.0f)}), normal, instanceColor, uv};
}

// NodeMaterial.setupVertex: a vertexNode is the clip-space position itself; positionLocal (after
// morph, skinning, instancing and positionNode) is what it reads.
static ExprId clipPosition(Program& v, const VertexVariant& variant, const LocalVertex& local, ExprId clip) {
    if (!variant.nodes.vertexNode) return clip;
    tsl::Build build(v);
    std::unordered_map<std::string, ExprId> inputs{{"positionLocal", v.swizzle(local.position, "xyz")}};
    vertexInputs(v, variant, variant.nodes.vertexNode, inputs);
    return nodeType(v, graph::lower(variant.nodes.vertexNode, v, inputs), Type::vec(4));
}

// A VSMBatched draw projects through the physical page its (instance, page) record names. The page holds the
// view-projection and its slot's scale and bias, so the vertex stage writes the page's clip position and the
// normalized page coordinate the fragment clips against; the slot rect puts the page in the atlas.
static void applyVsmBatchedClip(Program& v, Program& f, const VertexVariant& variant, const LocalVertex& local,
                               ExprId worldPosition) {
    const uint32_t records = v.storageBuffer("vsmPageRecords", Type::u32());
    const uint32_t pages = v.storageBuffer("vsmGpuPages", Type::vec(4));
    const auto u32 = [&](int32_t value) { return v.construct(Type::u32(), {v.constant(value)}); };
    const ExprId recordIdx = v.add(v.construct(Type::u32(), {v.uniform("vsmRecordBase", Type::f32())}),
                                   v.builtin("instanceIndex"));
    const ExprId pageIdx = v.loadStorage(records, v.add(v.mul(recordIdx, u32(2)), u32(1)));
    const ExprId base = v.mul(pageIdx, u32(8));
    const auto page = [&](int32_t index) { return v.loadStorage(pages, v.add(base, u32(index))); };
    const ExprId viewProj = v.construct(Type::mat(4, 4), {page(0), page(1), page(2), page(3)});
    const ExprId pageScaleBias = page(5);
    ExprId clipPage = v.mul(viewProj, worldPosition);
    if (variant.nodes.vertexNode) clipPage = clipPosition(v, variant, local, clipPage);
    if (variant.vsmClipDistances) {
        // Inside the page is |x| <= w and |y| <= w: four planes, each distance >= 0 inside (UE 5.8.3 draws a
        // non-Nanite VSM page through one viewport per page; WebGPU has no per-instance viewport, so it clips).
        const ExprId x = v.swizzle(clipPage, "x"), y = v.swizzle(clipPage, "y"), w = v.swizzle(clipPage, "w");
        v.output("clipDistances", v.construct(Type::vec(4), {v.sub(w, x), v.add(w, x), v.sub(w, y), v.add(w, y)}));
    } else {
        v.output("vsmPageClip", v.div(v.swizzle(clipPage, "xy"), v.swizzle(clipPage, "w")));
    }
    const ExprId slot = v.add(v.mul(v.swizzle(clipPage, "xy"), v.swizzle(pageScaleBias, "x")),
                              v.mul(v.swizzle(pageScaleBias, "yz"), v.swizzle(clipPage, "w")));
    v.output("position", v.construct(Type::vec(4), {slot, v.swizzle(clipPage, "zw")}));
    if (!variant.vsmClipDistances) f.varying("vsmPageClip", Type::vec(2));
}

// The page rect is normalized inside the page: a fragment outside [-1, 1] landed in another page's slot.
static void vsmPageDiscard(Program& f) {
    const ExprId pageClip = f.varying("vsmPageClip", Type::vec(2));
    const ExprId beyondX = f.less(f.constant(1.0f), f.call("abs", {f.swizzle(pageClip, "x")}));
    const ExprId beyondY = f.less(f.constant(1.0f), f.call("abs", {f.swizzle(pageClip, "y")}));
    f.If(beyondX, [&] { f.discard(); });
    f.If(beyondY, [&] { f.discard(); });
}

OutputPrograms velocityPrograms(const VertexVariant& variant) {
    OutputPrograms out;
    auto& v = out.vertex;
    const auto model = v.uniform("modelMatrix", Type::mat(4, 4));
    const auto view = v.uniform("viewMatrix", Type::mat(4, 4));
    const auto current = localVertex(v, variant, false);
    v.output("position", clipPosition(v, variant, current,
        v.mul(v.uniform("projectionMatrix", Type::mat(4, 4)), v.mul(view, v.mul(model, current.position)))));
    v.output("currentClip", v.mul(v.uniform("unjitteredProjection", Type::mat(4, 4)),
        v.mul(view, v.mul(model, current.position))));
    std::unordered_map<std::string, ExprId> previousUniforms;
    if (variant.nodes.positionNode) {
        for (const auto& uniform : graph::uniformList(variant.nodes.positionNode))
            previousUniforms["uniform:" + uniform->name] =
                v.uniform(std::string(previousDeformationUniformPrefix) + uniform->name, uniform->type);
    }
    const auto previous = localVertex(v, variant, false, previousUniforms, true);
    v.output("previousClip", v.mul(v.uniform("previousProjection", Type::mat(4, 4)),
        v.mul(v.uniform("previousView", Type::mat(4, 4)),
            v.mul(v.uniform("previousModel", Type::mat(4, 4)), previous.position))));
    v.output("velocityDynamic", v.uniform("velocityDynamic", Type::f32()));
    auto& f = out.fragment;
    const auto now = f.varying("currentClip", Type::vec(4));
    const auto before = f.varying("previousClip", Type::vec(4));
    f.output("color", f.construct(Type::vec(4), {
        f.sub(f.div(f.swizzle(now, "xy"), f.swizzle(now, "w")),
              f.div(f.swizzle(before, "xy"), f.swizzle(before, "w"))),
        f.add(f.constant(1.f), f.mul(f.constant(2.f), f.varying("velocityDynamic", Type::f32()))), f.constant(1.f)}));
    return out;
}

static void outputInstanceColor(Program& v, const LocalVertex& local) {
    if (local.instanceColor != kInvalid) v.output("instanceColor", local.instanceColor);
}

// A map's uv varying; linkNodes moves it to the location the fragment reads it at.
static void outputMapUv(Program& v, const LocalVertex& local) {
    if (local.uv != kInvalid) v.output("uv", local.uv);
}

// three's sRGBTransferEOTF (ColorManagement): one sRGB channel to linear-sRGB, its exact constants
// and order: `c <= 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4)`.
// NodeMaterial.setupFog: after lighting/emissive, before tone mapping; alpha is unchanged.
ExprId fogColor(Program& f, const VertexVariant& variant, ExprId outgoing);
static ExprId nodeValue(Program& f, const graph::Node& node, Type type, ExprId fallback,
                        ExprId normalView = kInvalid, ExprId geometryNormal = kInvalid);

// NodeMaterial.setup: `vec4(outgoingLight, diffuseColor.a).max(0)`, which forces unsigned output,
// then setupOutput mixes the fog into the clamped colour and, with premultipliedAlpha, multiplies it by alpha.
ExprId materialOutput(Program& f, const VertexVariant& variant, ExprId outgoing, ExprId alpha) {
    const ExprId clamped = f.call("max", {f.construct(Type::vec(4), {outgoing, alpha}),
                                          f.construct(Type::vec(4), {f.constant(0.0f)})});
    if (!variant.fog && !variant.nodes.fogNode && !variant.premultipliedAlpha)
        return clamped;  // nothing to mix: one clamp expression, not one per lane
    const ExprId a = f.swizzle(clamped, "w");
    ExprId rgb = fogColor(f, variant, f.swizzle(clamped, "xyz"));
    if (variant.premultipliedAlpha) rgb = f.mul(rgb, a);
    return f.construct(Type::vec(4), {rgb, a});
}

ExprId fogColor(Program& f, const VertexVariant& variant, ExprId outgoing) {
    if (variant.nodes.fogNode) {
        // scene.fogNode is vec4(color, factor): FogNode.setup mixes the fragment's colour toward the node's colour.
        const ExprId fog = nodeValue(f, variant.nodes.fogNode, Type::vec(4), kInvalid);
        return f.call("mix", {outgoing, f.swizzle(fog, "xyz"), f.swizzle(fog, "w")});
    }
    if (!variant.fog) return outgoing;
    const ExprId viewZ = f.neg(f.swizzle(f.varying("positionView", Type::vec(3)), "z"));
    const ExprId factor = fogFactor(f, variant.fog, viewZ,
        f.uniform(variant.fog == 2 ? "fogDensity" : "fogNear", Type::f32()),
        variant.fog == 2 ? kInvalid : f.uniform("fogFar", Type::f32()));
    return f.call("mix", {outgoing, f.uniform("fogColor", Type::vec(3)), factor});
}

static ExprId srgbDecode(Program& f, ExprId channel) {
    const ExprId a = f.call("pow", {f.add(f.mul(channel, f.constant(0.9478672986f)), f.constant(0.0521327014f)),
                                    f.constant(2.4f)});
    const ExprId b = f.mul(channel, f.constant(0.0773993808f));
    return f.select(f.less(channel, f.constant(0.04045f)), b, a);
}

// NormalMapNode for a tangent-space map on a geometry without tangents: three's perturbNormal2Arb,
// the tangent frame from the screen-space derivatives of the view position and the uv. The map
// is linear data; normalScale scales the xy of the decoded vector. faceDirection flips the frame for a
// back face. Called after the fragment's other varyings exist, so `uv` takes the vertex stage's slot.
static ExprId perturbNormal2Arb(Program& f, ExprId eye, ExprId uv, ExprId surfaceNormal, ExprId mapN);

// The tint varying: the instance colour (vec3), or a vec4 once a vertex colour multiplies it.
static Type tintType(const VertexVariant& variant) { return Type::vec(variant.vertexColors ? 4 : 3); }

// A material texture read at the renderer's `viewMipBias` (0 unless a temporal pass upscales; see
// Renderer::viewMipBias), as Unreal biases every material sampler of an upscaled view.
static ExprId materialSample(Program& f, uint32_t texture, ExprId at) {
    return f.sampleBias(texture, at, f.uniform("viewMipBias", Type::f32()));
}

static ExprId perturbedNormal(Program& f, const VertexVariant& variant, ExprId surfaceNormal) {
    const ExprId eye = f.varying("positionView", Type::vec(3));
    if (variant.tinted()) f.varying("instanceColor", tintType(variant));
    const ExprId uv = f.varying("uv", Type::vec(2));
    const ExprId transform = f.uniform("normalUvTransform", Type::mat(3, 3));
    const ExprId at = f.swizzle(f.mul(transform, f.construct(Type::vec(3), {uv, f.constant(1.0f)})), "xy");
    const ExprId texel = f.swizzle(materialSample(f, f.texture2d("normalMap"), at), "xyz");
    const ExprId decoded = f.sub(f.mul(texel, f.constant(2.0f)), f.constant(1.0f));
    const ExprId scaled = f.mul(f.swizzle(decoded, "xy"), f.uniform("normalScale", Type::vec(2)));
    const ExprId mapN = f.construct(Type::vec(3), {scaled, f.swizzle(decoded, "z")});
    return perturbNormal2Arb(f, eye, uv, surfaceNormal, mapN);
}

// perturbNormal2Arb's frame: the tangent and bitangent from the screen-space derivatives of the view
// position `eye` and the geometry `uv`, around `surfaceNormal`, applied to the decoded `mapN`.
static ExprId perturbNormal2Arb(Program& f, ExprId eye, ExprId uv, ExprId surfaceNormal, ExprId mapN) {
    const ExprId q0 = f.call("dFdx", {eye}), q1 = f.call("dFdy", {eye});
    // TangentUtils takes the derivatives of the geometry's uv itself, not of the map's transformed uv.
    const ExprId st0 = f.call("dFdx", {uv}), st1 = f.call("dFdy", {uv});
    const ExprId q1perp = f.call("cross", {q1, surfaceNormal}), q0perp = f.call("cross", {surfaceNormal, q0});
    const ExprId T = f.add(f.mul(q1perp, f.swizzle(st0, "x")), f.mul(q0perp, f.swizzle(st1, "x")));
    const ExprId B = f.add(f.mul(q1perp, f.swizzle(st0, "y")), f.mul(q0perp, f.swizzle(st1, "y")));
    const ExprId det = f.call("max", {f.call("dot", {T, T}), f.call("dot", {B, B})});
    const ExprId faceDirection = f.select(f.builtin("frontFacing"), f.constant(1.0f), f.constant(-1.0f));
    // TangentUtils: a zero det (no uv change across the pixel) scales the frame to 0, never 0 * inf = NaN.
    const ExprId inverseLength = f.select(f.equal(det, f.constant(0.0f)), f.constant(0.0f), f.div(f.constant(1.0f), f.call("sqrt", {det})));
    const ExprId scale = f.mul(faceDirection, inverseLength);
    const ExprId result = f.add(f.add(f.mul(T, f.mul(f.swizzle(mapN, "x"), scale)), f.mul(B, f.mul(f.swizzle(mapN, "y"), scale))),
                                f.mul(surfaceNormal, f.swizzle(mapN, "z")));
    // Held in a variable: the derivatives above must run in uniform control flow, and a pure
    // expression is emitted where it is used, which can be inside a later light or environment branch.
    return f.load(f.var(Type::vec(3), f.call("normalize", {result})));
}

// MaterialNode's texture for a PbrMap: its own uv transform over the geometry's uv. Declares
// instanceColor before uv so the fragment's varyings keep the vertex stage's order.
static ExprId pbrTexel(Program& f, const VertexVariant& variant, PbrMap map) {
    const std::string name = kPbrMapNames[map];
    if (variant.tinted()) f.varying("instanceColor", tintType(variant));
    const ExprId uv = f.varying("uv", Type::vec(2));
    const ExprId transform = f.uniform(name + "UvTransform", Type::mat(3, 3));
    return materialSample(f, f.texture2d(name), f.swizzle(f.mul(transform, f.construct(Type::vec(3), {uv, f.constant(1.0f)})), "xy"));
}

// MaterialNode.NORMAL with a bumpMap and no normalMap: three's BumpMapNode (Mikkelsen's surface
// gradient), its height the map's red channel times bumpScale, sampled at the uv and at the uv
// stepped by its screen derivatives (dHdxy_fwd), then perturbNormalArb around the material normal.
static ExprId bumpedNormal(Program& f, const VertexVariant& variant, ExprId surfaceNormal) {
    const ExprId eye = f.varying("positionView", Type::vec(3));
    if (variant.tinted()) f.varying("instanceColor", tintType(variant));
    const ExprId uv = f.varying("uv", Type::vec(2));
    const ExprId transform = f.uniform(std::string(kPbrMapNames[kBumpMap]) + "UvTransform", Type::mat(3, 3));
    const uint32_t map = f.texture2d(kPbrMapNames[kBumpMap]);
    const auto height = [&](ExprId coordinate) {
        const ExprId at = f.swizzle(f.mul(transform, f.construct(Type::vec(3), {coordinate, f.constant(1.0f)})), "xy");
        return f.swizzle(materialSample(f, map, at), "x");
    };
    const ExprId scale = f.uniform("bumpScale", Type::f32());
    const ExprId Hll = height(uv);
    const ExprId dHdx = f.mul(f.sub(height(f.add(uv, f.call("dFdx", {uv}))), Hll), scale);
    const ExprId dHdy = f.mul(f.sub(height(f.add(uv, f.call("dFdy", {uv}))), Hll), scale);
    const ExprId vSigmaX = f.call("normalize", {f.call("dFdx", {eye})});
    const ExprId vSigmaY = f.call("normalize", {f.call("dFdy", {eye})});
    const ExprId R1 = f.call("cross", {vSigmaY, surfaceNormal});
    const ExprId R2 = f.call("cross", {surfaceNormal, vSigmaX});
    const ExprId faceDirection = f.select(f.builtin("frontFacing"), f.constant(1.0f), f.constant(-1.0f));
    const ExprId fDet = f.mul(f.call("dot", {vSigmaX, R1}), faceDirection);
    const ExprId vGrad = f.mul(f.call("sign", {fDet}), f.add(f.mul(dHdx, R1), f.mul(dHdy, R2)));
    // Held in a variable: its derivatives must run in uniform control flow, as perturbedNormal's do.
    return f.load(f.var(Type::vec(3), f.call("normalize", {f.sub(f.mul(f.call("abs", {fDet}), surfaceNormal), vGrad)})));
}

// MaterialNode.CLEARCOAT_NORMAL with a clearcoatNormalMap: normalMap(clearcoatNormalMap,
// clearcoatNormalScale), a tangent-space map whose frame surrounds the material's own normal (three's
// normalView outside the NORMAL sub-build). Without the map the clearcoat normal is that normal.
static ExprId clearcoatNormal(Program& f, const VertexVariant& variant, ExprId materialNormal) {
    if (!variant.reads(kClearcoatNormalMap)) return materialNormal;
    const ExprId eye = f.varying("positionView", Type::vec(3));
    const ExprId texel = f.swizzle(pbrTexel(f, variant, kClearcoatNormalMap), "xyz");
    const ExprId uv = f.varying("uv", Type::vec(2));
    const ExprId decoded = f.sub(f.mul(texel, f.constant(2.0f)), f.constant(1.0f));
    const ExprId scaled = f.mul(f.swizzle(decoded, "xy"), f.uniform("clearcoatNormalScale", Type::vec(2)));
    const ExprId mapN = f.construct(Type::vec(3), {scaled, f.swizzle(decoded, "z")});
    return perturbNormal2Arb(f, eye, uv, materialNormal, mapN);
}

// three's setupDiffuseColor: the map texel multiplies the diffuse colour and alpha. It is sampled at
// the texture's uv transform (repeat/offset/rotation/center); an sRGB map is decoded here, as
// upstream's ColorSpaceNode does, so the sample is linear.
static bool coverageFaded(const VertexVariant& variant);

static ExprId mapTexel(Program& f, const VertexVariant& variant) {
    if (!variant.map) return kInvalid;
    const ExprId uv = f.varying("uv", Type::vec(2));
    const ExprId transform = f.uniform("uvTransform", Type::mat(3, 3));
    const ExprId at = f.swizzle(f.mul(transform, f.construct(Type::vec(3), {uv, f.constant(1.0f)})), "xy");
    const ExprId texel = materialSample(f, f.texture2d("map"), at);
    if (!variant.mapSRGB) return texel;
    const ExprId rgb = f.construct(Type::vec(3), {srgbDecode(f, f.swizzle(texel, "x")),
                                                   srgbDecode(f, f.swizzle(texel, "y")),
                                                   srgbDecode(f, f.swizzle(texel, "z"))});
    return f.construct(Type::vec(4), {rgb, f.swizzle(texel, "w")});
}

// setupDiffuseColor: an instanced mesh with instanceColor multiplies the material colour by it.
static ExprId materialColor(Program& f, const VertexVariant& variant, ExprId diffuse) {
    const ExprId color = f.swizzle(diffuse, "xyz");
    if (!variant.tinted()) return color;
    const ExprId tint = f.varying("instanceColor", tintType(variant));
    return f.mul(variant.vertexColors ? f.swizzle(tint, "xyz") : tint, color);
}

// negateOnBackSide for DoubleSide: three's normalView is the geometry normal times faceDirection
// (float(frontFacing) * 2 - 1), so a back face is lit from the side the viewer sees. BackSide is
// negated in the vertex stage; flat derivatives already face the viewer (r185 Normal.js).
static ExprId facedNormal(Program& f, const VertexVariant& variant, ExprId normal) {
    if (!variant.doubleSide || variant.flatShading) return normal;
    const ExprId front = f.select(f.builtin("frontFacing"), f.constant(1.0f), f.constant(0.0f));
    return f.mul(normal, f.sub(f.mul(front, f.constant(2.0f)), f.constant(1.0f)));
}

// The node slots replace upstream's material accessors, not their already-mapped results. `normalView`
// is what a slot's normalView and normalWorld read: three's NodeMaterial.setupNormal, the geometry normal
// flipped on a DoubleSide back face, then the normalNode or the normal map; inside normalNode itself it
// is the flipped geometry normal. Without one the graph reads the interpolated varying.
static ExprId nodeValue(Program& f, const graph::Node& node, Type type, ExprId fallback,
                        ExprId normalView, ExprId geometryNormal) {
    if (!node) return fallback;
    tsl::Build build(f);
    std::unordered_map<std::string, ExprId> inputs{{"viewMipBias", kInvalid}};  // a material: its 2D texture() nodes take the view mip bias
    if (normalView != kInvalid) inputs.emplace("normalView", normalView);
    if (geometryNormal != kInvalid) inputs.emplace("normalViewGeometry", geometryNormal);
    return nodeType(f, graph::lower(node, f, inputs), type);
}

// MaterialNode's accessors (materialColor, materialEmissive, materialMetalness, materialRoughness), which a slot's graph
// may read: the material's uniform times its map, as three builds each (COLOR: map; EMISSIVE: emissiveMap; METALNESS: the
// metalnessMap's blue; ROUGHNESS: the roughnessMap's green). Resolved only for the accessors the graphs read, at the
// top of the fragment where a texture sample is in uniform control flow, and held in a variable. An accessor the
// material has no map for stays the bare uniform, as does one in a program that supplies none.
static void materialInputs(Program& f, const VertexVariant& variant,
                           std::unordered_map<std::string, ExprId>& inputs) {
    const auto pinned = [&](Type type, ExprId value) { return f.load(f.var(type, value)); };
    const auto& nodes = variant.nodes;  // the slots this fragment lowers; position, vertex and scale nodes run in the vertex stage
    std::vector<graph::Node> slots{nodes.colorNode, nodes.emissiveNode, nodes.roughnessNode, nodes.metalnessNode, nodes.opacityNode,
                                   nodes.aoNode, nodes.irradianceNode, nodes.envNode, nodes.fragmentNode, nodes.depthNode, nodes.maskNode, nodes.alphaTestNode,
                                   nodes.clearcoatNode, nodes.clearcoatRoughnessNode, nodes.clearcoatNormalNode, nodes.sheenNode,
                                   nodes.sheenRoughnessNode, nodes.specularIntensityNode, nodes.directLightColorNode,
                                   nodes.directDiffuseNode, nodes.directSpecularNode};
    for (const auto& slot : nodes.mrt) slots.push_back(slot.node);
    for (const auto& node : slots)
        for (const std::string& name : graph::materialInputs(node)) {
            const std::string key = "material:" + name;
            if (inputs.count(key)) continue;
            if (name == "diffuse" && variant.map && !variant.background)
                inputs.emplace(key, pinned(Type::vec(4), f.mul(f.uniform("diffuse", Type::vec(4)), mapTexel(f, variant))));
            else if (name == "emissive" && variant.reads(kEmissiveMap))
                inputs.emplace(key, pinned(Type::vec(3), f.mul(f.uniform("emissive", Type::vec(3)),
                                                              f.swizzle(pbrTexel(f, variant, kEmissiveMap), "xyz"))));
            else if (name == "metalness" && variant.reads(kMetalnessMap))
                inputs.emplace(key, pinned(Type::f32(), f.mul(f.uniform("metalness", Type::f32()),
                                                             f.swizzle(pbrTexel(f, variant, kMetalnessMap), "z"))));
            else if (name == "roughness" && variant.reads(kRoughnessMap))
                inputs.emplace(key, pinned(Type::f32(), f.mul(f.uniform("roughness", Type::f32()),
                                                             f.swizzle(pbrTexel(f, variant, kRoughnessMap), "y"))));
            else if (name == "diffuseColor") {
                // three's diffuseColor (NodeMaterial.setupDiffuseColor): the colour times its map and vertex colour,
                // the opacity times the map's alpha. A colorNode or opacityNode replaces those terms first, and
                // those slots lower only once the program's Lowering exists: nodeDiffuseColor supplies it then.
                if (nodes.colorNode || nodes.opacityNode || coverageFaded(variant)) continue;
                const ExprId diffuse = f.uniform("diffuse", Type::vec(4));
                const ExprId texel = variant.map && !variant.background ? mapTexel(f, variant) : kInvalid;
                ExprId rgb = materialColor(f, variant, diffuse), alpha = f.swizzle(diffuse, "w");
                if (texel != kInvalid) {
                    rgb = f.mul(rgb, f.swizzle(texel, "xyz"));
                    alpha = f.mul(alpha, f.swizzle(texel, "w"));
                }
                if (variant.vertexColors) alpha = f.mul(alpha, f.swizzle(f.varying("instanceColor", tintType(variant)), "w"));
                inputs.emplace(key, pinned(Type::vec(4), f.construct(Type::vec(4), {rgb, alpha})));
            }
        }
}

// A slot read through the program's one lowering: a node two slots share (a march feeding colour and
// depth) lowers once, as three builds a material once. `normalView` is the slot input every slot sees.
static graph::Lowering slotLowering(Program& f, const VertexVariant& variant, ExprId normalView) {
    std::unordered_map<std::string, ExprId> inputs{{"viewMipBias", kInvalid}};  // a material: its 2D texture() nodes take the view mip bias
    if (normalView != kInvalid) inputs.emplace("normalView", normalView);
    materialInputs(f, variant, inputs);
    return graph::Lowering(f, std::move(inputs));
}
static ExprId slotValue(Program& f, graph::Lowering& slots, const graph::Node& node, Type type, ExprId fallback) {
    if (!node) return fallback;
    tsl::Build build(f);
    return nodeType(f, slots.lower(node), type);
}

// three's mrtNode: the material's custom colour attachments. The colour program lowers them without an output, so its
// uniforms, textures and varyings are declared in the order the aux pass's MRT fragment declares them (one draw's bind
// groups serve both); Renderer::auxFragment writes the values at their own locations.
static void lowerMrtOutputs(StandardPrograms& out, graph::Lowering& slots, const VertexVariant& variant) {
    for (const auto& slot : variant.nodes.mrt) out.mrt.push_back(slot.node ? slots.lower(slot.node) : kInvalid);
}

// three r187 NodeMaterial.setupDiffuseColor: `bool(maskNode).not().discard()`, before the colour is read.
static void discardMasked(Program& f, graph::Lowering& slots, const VertexVariant& variant) {
    if (!variant.nodes.maskNode) return;
    const ExprId keep = slotValue(f, slots, variant.nodes.maskNode, Type::boolean(), kInvalid);
    f.If(f.select(keep, f.constant(false), f.constant(true)), [&] { f.discard(); });
}

// three r187 NodeMaterial.setupDiffuseColor: the cutoff is `alphaTestNode ?? alphaTest`; kInvalid keeps the flat uniform.
static ExprId alphaCutoff(Program& f, graph::Lowering& slots, const VertexVariant& variant) {
    return slotValue(f, slots, variant.nodes.alphaTestNode, Type::f32(), kInvalid);
}

// three r187 NodeMaterial.setupDiffuseColor with alphaToCoverage: a tested cutoff fades the alpha over one pixel,
// `smoothstep(cutoff, cutoff + fwidth(a), a)`, and diffuseColor keeps that faded alpha. A slot reading diffuseColor sees
// it too: the impostor bake's coverage capture took the raw, mip-thinned leaf alpha instead and baked a speckled atlas.
static bool coverageFaded(const VertexVariant& variant) {
    return variant.alphaToCoverage && (variant.nodes.alphaTestNode || variant.alphaTest);
}

// The cutoff the colour output discards at: with the fade it is `a <= 0`, as three's, since the alpha is already faded.
static ExprId discardCutoff(Program& f, graph::Lowering& slots, const VertexVariant& variant) {
    return coverageFaded(variant) ? f.constant(0.0f) : alphaCutoff(f, slots, variant);
}

static ExprId fadedAlpha(Program& f, graph::Lowering& slots, const VertexVariant& variant, ExprId alpha) {
    if (!coverageFaded(variant)) return alpha;
    ExprId cutoff = alphaCutoff(f, slots, variant);
    if (cutoff == kInvalid) cutoff = f.uniform("alphaTest", Type::f32());
    const ExprId held = f.load(f.var(Type::f32(), alpha));
    return f.call("smoothstep", {cutoff, f.add(cutoff, f.call("fwidth", {held})), held});
}

static ExprId diffuseAlpha(Program& f, graph::Lowering& slots, const VertexVariant& variant, ExprId diffuse, ExprId texel) {
    ExprId alpha = f.swizzle(diffuse, "w");
    if (variant.vertexColors) alpha = f.mul(alpha, f.swizzle(f.varying("instanceColor", tintType(variant)), "w"));
    if (variant.nodes.colorNode) {
        alpha = f.mul(alpha, slotValue(f, slots, variant.nodes.opacityNode, Type::f32(),
                                       f.swizzle(f.uniform("diffuse", Type::vec(4)), "w")));
    } else {
        if (texel != kInvalid) alpha = f.mul(alpha, f.swizzle(texel, "w"));
        if (variant.nodes.opacityNode) {
            // material colour's alpha is the map alpha; opacityNode replaces material.opacity.
            alpha = f.mul(texel == kInvalid ? f.constant(1.0f) : f.swizzle(texel, "w"),
                          slotValue(f, slots, variant.nodes.opacityNode, Type::f32(), kInvalid));
        }
    }
    return fadedAlpha(f, slots, variant, alpha);
}

// three's diffuseColor beside a colorNode or opacityNode, for a slot that reads it (the impostor bake's capture `output`
// becomes the draw's fragmentNode): the colour and alpha the colour output takes, as setupDiffuseColor assigns them. It
// needs those two slots lowered, so it is supplied once the Lowering exists and before any other slot lowers.
static void nodeDiffuseColor(Program& f, graph::Lowering& slots, const VertexVariant& variant) {
    const auto& nodes = variant.nodes;
    // A map-only cutout under alphaToCoverage takes this path too: its faded alpha needs the cutoff slot, which
    // lowers only here. Supplied raw, the bake captured the mip-thinned leaf alpha and a sparse crown baked empty.
    if (!nodes.colorNode && !nodes.opacityNode && !coverageFaded(variant)) return;
    bool read = false;
    for (const graph::Node* node : {&nodes.emissiveNode, &nodes.roughnessNode, &nodes.metalnessNode, &nodes.aoNode, &nodes.irradianceNode,
                                    &nodes.envNode, &nodes.fragmentNode, &nodes.depthNode, &nodes.maskNode, &nodes.alphaTestNode,
                                    &nodes.clearcoatNode, &nodes.clearcoatRoughnessNode, &nodes.clearcoatNormalNode, &nodes.sheenNode,
                                    &nodes.sheenRoughnessNode, &nodes.specularIntensityNode, &nodes.directLightColorNode,
                                    &nodes.directDiffuseNode, &nodes.directSpecularNode})
        for (const std::string& name : graph::materialInputs(*node)) read |= name == "diffuseColor";
    for (const auto& slot : nodes.mrt)
        for (const std::string& name : graph::materialInputs(slot.node)) read |= name == "diffuseColor";
    if (!read) return;
    const ExprId diffuse = slotValue(f, slots, nodes.colorNode, Type::vec(4), f.uniform("diffuse", Type::vec(4)));
    const ExprId texel = nodes.colorNode ? kInvalid : mapTexel(f, variant);
    ExprId rgb = materialColor(f, variant, diffuse);
    if (texel != kInvalid) rgb = f.mul(rgb, f.swizzle(texel, "xyz"));
    const ExprId value = f.construct(Type::vec(4), {rgb, diffuseAlpha(f, slots, variant, diffuse, texel)});
    slots.input("material:diffuseColor", f.load(f.var(Type::vec(4), value)));
}

// Graph attributes can be first used in any slot. Link the two stages by name, in fragment order.
void linkNodeVaryings(StandardPrograms& out, const VertexVariant& variant, ExprId position, ExprId normal) {
    bool hasNodes = false;
    variant.nodes.forEachGraph([&](const graph::Node& node) { hasNodes |= bool(node); });
    // Every builder ends here: the fragment's read order, not declaration order, fixes the locations.
    if (!hasNodes && !variant.alphaHash) return out.vertex.linkVaryings(out.fragment);
    Program& v = out.vertex;
    // varying(node): the vertex stage computes each node the fragment reads by its varying name.
    std::unordered_map<std::string, graph::Node> carried;
    std::unordered_set<const graph::NodeData*> seen;
    const std::function<void(const graph::Node&)> collect = [&](const graph::Node& n) {
        if (!n || !seen.insert(n.get()).second) return;
        if (n->kind == graph::Kind::Varying && !n->args.empty()) {
            const auto [it, fresh] = carried.emplace(n->name, n);
            if (!fresh && graph::key(it->second) != graph::key(n))
                throw std::runtime_error("TN_TSL_VARYING_CONFLICT: " + n->name);
        }
        for (const auto* list : {&n->args, &n->body, &n->otherwise})
            for (const auto& child : *list) collect(child);
    };
    variant.nodes.forEachGraph(collect);
    for (const auto& [name, type] : out.fragment.varyings()) {
        if ((name == "backgroundDirection" && variant.background) || name == "normalView" || (name == "positionView" && v.hasOutput(name)) ||
            (name == "instanceColor" && variant.tinted()) || (name == "vsmPageClip" && variant.vsmDiscards()) ||
            (name == "uv" && (variant.map || variant.normalMap || variant.pbrMaps || variant.anisotropy))) continue;
        ExprId value;
        if (const auto found = carried.find(name); found != carried.end()) {
            tsl::Build build(v);
            std::unordered_map<std::string, ExprId> inputs{{"positionLocal", v.swizzle(position, "xyz")}};
            vertexInputs(v, variant, found->second->args[0], inputs);
            value = graph::lower(found->second->args[0], v, inputs);
        } else if (name == "positionWorldDirection")
            value = v.call("normalize", {v.swizzle(v.mul(v.uniform("modelMatrix", Type::mat(4, 4)),
                v.construct(Type::vec(4), {v.swizzle(position, "xyz"), v.constant(0.0f)})), "xyz")});
        else if (name == "positionWorld")
            value = v.swizzle(v.mul(v.uniform("modelMatrix", Type::mat(4, 4)), position), "xyz");
        else if (name == "positionLocal") value = v.swizzle(position, "xyz");
        // positionView for a program that does not light (linearDepth() of the fragment): view * model * position.
        else if (name == "positionView")
            value = v.swizzle(v.mul(v.uniform("viewMatrix", Type::mat(4, 4)),
                                    v.mul(v.uniform("modelMatrix", Type::mat(4, 4)), position)), "xyz");
        // r185's positionViewDirection: positionView.negate() carried to the fragment, normalized there.
        else if (name == "positionViewDirection")
            value = v.neg(v.swizzle(v.mul(v.uniform("viewMatrix", Type::mat(4, 4)),
                                          v.mul(v.uniform("modelMatrix", Type::mat(4, 4)), position)), "xyz"));
        // r185's normalWorldGeometry: normalViewGeometry (transformNormalToView(normalLocal)) back through
        // the view matrix, which is modelNormalMatrix * normalLocal, the inverse transpose, so a
        // non-uniform scale keeps it perpendicular. Neither a normalNode nor a normal map reaches it.
        else if (name == "normalWorldGeometry" && normal != kInvalid)
            value = v.mul(v.uniform("modelNormalMatrix", Type::mat(3, 3)), normal);
        else if (name == "instanceIndex" || name == "vertexIndex") value = v.builtin(name);
        else if (name.starts_with(kInstanceColumn) && name.size() == kInstanceColumn.size() + 1)
            value = instanceColumn(v, variant, name.back() - '0');
        else if (name == "positionGeometry") value = v.attribute("position", type);
        else if (name == "vertexColor") value = v.attribute("color", type);
        else value = v.attribute(name, type);
        v.output(name, value);
    }
    v.linkVaryings(out.fragment);
}

// One direct light's direction and colour, three's setupDirect for DirectionalLightNode,
// PointLightNode (directPointLight with getDistanceAttenuation) and SpotLightNode (that, times
// smoothstep(coneCos, penumbraCos, angleCos)), at the fragment's view-space position.
struct Incoming {
    ExprId direction;
    ExprId color;
    ExprId sourceRadius = kInvalid;  // a lamp's Source Radius, metres: read only when lampSize asks (a sun has none)
    ExprId mask = kInvalid;          // a lamp's distance attenuation: exactly 0 past its cutoff (a sun has none)
};

// interleavedGradientNoise(screenCoordinate.xy) * 2pi, PCF's per-pixel rotation, with Unreal's frame term: the
// coordinate moves by FrameId * (47, 17) * 0.695 (UE 5.8.3: Engine/Shaders/Private/RandomInterleavedGradientNoise.ush:11-18,
// seeded with View.StateFrameIndexMod8 as in Engine/Shaders/Private/DeferredLightPixelShaders.usf:440). The renderer sets
// `shadowNoiseFrame` to the temporal pass's frame mod 8, so TRAA averages eight rotations instead of one fixed stipple;
// with no temporal pass it is 0, three's static rotation, and a still stays deterministic. A named difference from three:
// `engine: "threejs"` keeps three's ShadowFilterNode (static rotation, the stipple at a wide radius) unpatched.
static ExprId noisePhi(Program& f, Tsl& t) {
    const ExprId frame = f.uniform("shadowNoiseFrame", Type::f32());
    const ExprId coordinate = f.add(f.swizzle(f.builtin("position"), "xy"),
                                    f.mul(f.construct(Type::vec(2), {t.f(47 * 0.695f), t.f(17 * 0.695f)}), frame));
    const ExprId noise = f.call("fract", {f.mul(t.f(52.9829189f), f.call("fract", {t.dot(coordinate, f.construct(Type::vec(2), {t.f(0.06711056f), t.f(0.00583715f)}))}))});
    return f.mul(noise, t.f(6.28318530718f));
}

// vogelDiskSample(i, 5, phi): rotate precomputed unit disk offsets (ox_i, oy_i) by (cosPhi, sinPhi).
static ExprId vogelDiskRotated(Program& f, Tsl& t, int i, ExprId cosPhi, ExprId sinPhi) {
    const double r = std::sqrt((double(i) + 0.5) / 5.0);
    const double angle = double(i) * 2.399963229728653;
    const float ox = static_cast<float>(r * std::cos(angle));
    const float oy = static_cast<float>(r * std::sin(angle));
    const ExprId x = f.sub(f.mul(t.f(ox), cosPhi), f.mul(t.f(oy), sinPhi));
    const ExprId y = f.add(f.mul(t.f(ox), sinPhi), f.mul(t.f(oy), cosPhi));
    return f.construct(Type::vec(2), {x, y});
}

// A receiver marked twoSidedFoliage (PRD-651) looks its shadow up where it stands: Unreal's subsurface and
// two-sided-foliage receivers skip the normal bias, and a thin leaf biased along its normal either
// self-shadows or lets light through. The sun's source also widens to a 5 degree minimum there.
static ExprId shadowWorld(Program& f, ExprId positionWorld, ExprId normalWorld, const std::string& at, bool leaf) {
    if (leaf) return positionWorld;
    return f.add(positionWorld, f.mul(normalWorld, f.uniform(at + "ShadowNormalBias", Type::f32())));
}
// tan(5 degrees): Unreal's r.Shadow.Virtual.SubsurfaceShadowMinSourceAngle.
static constexpr float kLeafMinSourceTangent = 0.08748866f;

// three's ShadowNode for a light's shadow under PCFShadowMap (the default type, with texture compare):
// shadowPosition = shadowMatrix * (positionWorld + normalWorld * normalBias), divided by w, y flipped,
// z biased; PCFShadowFilter's five Vogel-disk taps rotated by interleaved gradient noise of the
// fragment coordinate; 1 outside the shadow frustum; then mix(1, shadow, intensity). r187 deleted
// PCFSoftShadowFilter (src/nodes/lighting/ShadowFilterNode.js), so this is every shadow filter three has.
static ExprId shadowFactor(Program& f, Tsl& t, std::size_t index, ExprId positionWorld, ExprId normalWorld, bool leaf) {
    const std::string at = "light" + std::to_string(index);
    const uint32_t map = f.textureDepth("shadow" + std::to_string(index));
    const ExprId world = shadowWorld(f, positionWorld, normalWorld, at, leaf);
    const ExprId shadowPosition =
        f.mul(f.uniform(at + "ShadowMatrix", Type::mat(4, 4)), f.construct(Type::vec(4), {world, t.f(1)}));
    const ExprId projected = f.div(f.swizzle(shadowPosition, "xyz"), f.swizzle(shadowPosition, "w"));
    const ExprId x = f.swizzle(projected, "x"), y = t.oneMinus(f.swizzle(projected, "y"));
    const ExprId z = f.add(f.swizzle(projected, "z"), f.uniform(at + "ShadowBias", Type::f32()));
    const ExprId uv = f.construct(Type::vec(2), {x, y});
    // r187 ShadowFilterNode.js:96 `radiusScaled = radius.mul(texelSize)`: the radius scales each axis by its own texel.
    const ExprId texelSize = f.div(f.construct(Type::vec(2), {t.f(1)}), f.uniform(at + "ShadowMapSize", Type::vec(2)));
    const ExprId radiusScaled = f.mul(f.uniform(at + "ShadowRadius", Type::f32()), texelSize);
    const ExprId phi = noisePhi(f, t);
    const ExprId cosPhi = f.load(f.var(Type::f32(), f.call("cos", {phi})));
    const ExprId sinPhi = f.load(f.var(Type::f32(), f.call("sin", {phi})));
    ExprId sum = kInvalid;
    for (int i = 0; i < 5; ++i) {
        const ExprId disk = vogelDiskRotated(f, t, i, cosPhi, sinPhi);
        const ExprId tap = f.sampleCompare(map, f.add(uv, f.mul(disk, radiusScaled)), z);
        sum = sum == kInvalid ? tap : f.add(sum, tap);
    }
    ExprId shadow = f.mul(sum, t.f(1.0f / 5.0f));
    // frustumTest: x and y in [0, 1] and z <= 1, else 1.
    shadow = f.select(f.less(x, t.f(0)), t.f(1), shadow);
    shadow = f.select(f.less(t.f(1), x), t.f(1), shadow);
    shadow = f.select(f.less(y, t.f(0)), t.f(1), shadow);
    shadow = f.select(f.less(t.f(1), y), t.f(1), shadow);
    shadow = f.select(f.less(t.f(1), z), t.f(1), shadow);
    return f.call("mix", {t.f(1), shadow, f.uniform(at + "ShadowIntensity", Type::f32())});
}

// three's PointShadowNode under PCFShadowMap: the shadow position is the world offset from the light
// (shadow.matrix is a translation); viewZ is its largest axis, outside [near, far] the factor is 1;
// the reference depth is viewZToPerspectiveDepth(-viewZ) + bias; PointShadowFilter's five taps lie in
// the plane across the direction, sampled from the cube with y negated (WebGPU), then
// mix(1, shadow, intensity).
static ExprId pointShadowFactor(Program& f, Tsl& t, std::size_t index, ExprId positionWorld, ExprId normalWorld, bool leaf) {
    const std::string at = "light" + std::to_string(index);
    const uint32_t map = f.textureDepth("shadowCube" + std::to_string(index), true);
    const ExprId world = shadowWorld(f, positionWorld, normalWorld, at, leaf);
    const ExprId shadowPosition = f.swizzle(
        f.mul(f.uniform(at + "ShadowMatrix", Type::mat(4, 4)), f.construct(Type::vec(4), {world, t.f(1)})), "xyz");
    const ExprId absolute = f.call("abs", {shadowPosition});
    const ExprId viewZ = f.call("max", {f.call("max", {f.swizzle(absolute, "x"), f.swizzle(absolute, "y")}), f.swizzle(absolute, "z")});
    const ExprId near = f.uniform(at + "ShadowNear", Type::f32()), far = f.uniform(at + "ShadowFar", Type::f32());
    const ExprId negated = f.neg(viewZ);
    const ExprId dp = f.add(f.div(f.mul(f.add(near, negated), far), f.mul(f.sub(far, near), negated)),
                            f.uniform(at + "ShadowBias", Type::f32()));
    const ExprId direction = f.call("normalize", {shadowPosition});
    const ExprId texelSize = f.div(f.uniform(at + "ShadowRadius", Type::f32()),
                                   f.swizzle(f.uniform(at + "ShadowMapSize", Type::vec(2)), "x"));
    const ExprId absDir = f.call("abs", {direction});
    const ExprId axis = f.select(f.less(f.swizzle(absDir, "z"), f.swizzle(absDir, "x")),
                                 f.construct(Type::vec(3), {t.f(0), t.f(1), t.f(0)}),
                                 f.construct(Type::vec(3), {t.f(1), t.f(0), t.f(0)}));
    const ExprId tangent = f.call("normalize", {f.call("cross", {direction, axis})});
    const ExprId bitangent = f.call("cross", {direction, tangent});
    const ExprId phi = noisePhi(f, t);
    const ExprId cosPhi = f.load(f.var(Type::f32(), f.call("cos", {phi})));
    const ExprId sinPhi = f.load(f.var(Type::f32(), f.call("sin", {phi})));
    ExprId sum = kInvalid;
    for (int i = 0; i < 5; ++i) {
        const ExprId disk = vogelDiskRotated(f, t, i, cosPhi, sinPhi);
        const ExprId offset = f.mul(f.add(f.mul(tangent, f.swizzle(disk, "x")), f.mul(bitangent, f.swizzle(disk, "y"))), texelSize);
        const ExprId sample = f.add(direction, offset);
        const ExprId flipped = f.construct(Type::vec(3), {f.swizzle(sample, "x"), f.neg(f.swizzle(sample, "y")), f.swizzle(sample, "z")});
        const ExprId tap = f.sampleCompare(map, flipped, dp);
        sum = sum == kInvalid ? tap : f.add(sum, tap);
    }
    ExprId shadow = f.mul(sum, t.f(1.0f / 5.0f));
    shadow = f.select(f.less(t.f(0), f.sub(viewZ, far)), t.f(1), shadow);
    shadow = f.select(f.less(f.sub(viewZ, near), t.f(0)), t.f(1), shadow);
    return f.call("mix", {t.f(1), shadow, f.uniform(at + "ShadowIntensity", Type::f32())});
}

constexpr int kLampBlockerPasses = 2;

// sourceRadiusShadowFilter on a lamp (PRD-650): a spot light's 2D map or a point light's cube. A blocker
// search over the cone from the receiver to the lamp's disk, then a compare filter whose radius, in
// tangent units (offset over distance), is penumbraScale * sourceRadius * (1 / blocker - 1 / receiver), at
// least half a texel; sourceRadius 0 is one hard tap. Distances are the map's view depths. The fixed Vogel
// disk matches core's TSL filter. `ShadowSourceRadius` = {sourceRadius, tanHalfFov, blockers, samples};
// `ShadowPenumbraScale` is the share of the geometric width the lamp keeps (Unreal's ray test keeps about 0.6).
static ExprId lampSoftShadowFactor(Program& f, Tsl& t, std::size_t index, ExprId positionWorld, ExprId normalWorld,
                                   bool cube, bool leaf) {
    const std::string at = "light" + std::to_string(index);
    const ExprId soft = f.uniform(at + "ShadowSourceRadius", Type::vec(4));
    const ExprId radius = f.swizzle(soft, "x"), tanHalf = f.swizzle(soft, "y");
    const ExprId blockers = f.swizzle(soft, "z"), samples = f.swizzle(soft, "w");
    const ExprId near = f.uniform(at + "ShadowNear", Type::f32()), far = f.uniform(at + "ShadowFar", Type::f32());
    const ExprId mapSize = f.swizzle(f.uniform(at + "ShadowMapSize", Type::vec(2)), "x");
    const ExprId bias = f.uniform(at + "ShadowBias", Type::f32());
    const auto distance = [&](ExprId depth) {  // a [0, 1] perspective depth back to its view depth
        return f.div(f.mul(near, far), f.sub(far, f.mul(depth, f.sub(far, near))));
    };
    const ExprId world = shadowWorld(f, positionWorld, normalWorld, at, leaf);
    const ExprId shadowPosition =
        f.mul(f.uniform(at + "ShadowMatrix", Type::mat(4, 4)), f.construct(Type::vec(4), {world, t.f(1)}));
    const std::string name = (cube ? "shadowCube" : "shadow") + std::to_string(index);
    const uint32_t map = f.textureDepth(name, cube);
    ExprId receiver, reference, texel;
    std::vector<ExprId> outside;  // conditions under which the receiver is outside the map: unshadowed
    ExprId direction = kInvalid, tangent = kInvalid, bitangent = kInvalid, uv = kInvalid, uvPerTangent = kInvalid;
    ExprId cubePosition = kInvalid;
    uint32_t values = map;
    if (cube) {
        // PointShadowNode's reference depth and tap plane (pointShadowFactor); a cube face spans 90 degrees.
        values = f.textureDepthCubeValues(name + "values");
        const ExprId position = f.swizzle(shadowPosition, "xyz");
        cubePosition = position;
        const ExprId absolute = f.call("abs", {position});
        receiver = f.call("max", {f.call("max", {f.swizzle(absolute, "x"), f.swizzle(absolute, "y")}), f.swizzle(absolute, "z")});
        const ExprId negated = f.neg(receiver);
        reference = f.add(f.div(f.mul(f.add(near, negated), far), f.mul(f.sub(far, near), negated)), bias);
        direction = f.call("normalize", {position});
        const ExprId absDir = f.call("abs", {direction});
        const ExprId axis = f.select(f.less(f.swizzle(absDir, "z"), f.swizzle(absDir, "x")),
                                     f.construct(Type::vec(3), {t.f(0), t.f(1), t.f(0)}),
                                     f.construct(Type::vec(3), {t.f(1), t.f(0), t.f(0)}));
        tangent = f.call("normalize", {f.call("cross", {direction, axis})});
        bitangent = f.call("cross", {direction, tangent});
        texel = f.div(t.f(2), mapSize);
        outside = {f.less(far, receiver), f.less(receiver, near)};
    } else {
        const ExprId projected = f.div(f.swizzle(shadowPosition, "xyz"), f.swizzle(shadowPosition, "w"));
        uv = f.construct(Type::vec(2), {f.swizzle(projected, "x"), t.oneMinus(f.swizzle(projected, "y"))});
        receiver = distance(f.swizzle(projected, "z"));
        reference = f.add(f.swizzle(projected, "z"), bias);
        uvPerTangent = f.div(t.f(0.5f), tanHalf);
        texel = f.div(f.mul(tanHalf, t.f(2)), mapSize);
        const ExprId low = f.call("min", {f.swizzle(uv, "x"), f.swizzle(uv, "y")});
        const ExprId high = f.call("max", {f.call("max", {f.swizzle(uv, "x"), f.swizzle(uv, "y")}), f.swizzle(projected, "z")});
        outside = {f.less(low, t.f(0)), f.less(t.f(1), high)};
    }
    // A tap `offset` tangent units from the receiver: a cube direction (y negated, WebGPU) or a map uv.
    const auto tapAt = [&](ExprId offset) {
        if (!cube) return f.add(uv, f.mul(offset, uvPerTangent));
        const ExprId sample = f.add(direction, f.add(f.mul(tangent, f.swizzle(offset, "x")), f.mul(bitangent, f.swizzle(offset, "y"))));
        return f.construct(Type::vec(3), {f.swizzle(sample, "x"), f.neg(f.swizzle(sample, "y")), f.swizzle(sample, "z")});
    };
    const auto storedDepth = [&](ExprId offset) {
        const ExprId tap = tapAt(offset);
        if (cube) return f.sampleLevel(values, tap, f.constant(int32_t(0)));
        const ExprId pixel = f.call("clamp", {f.call("floor", {f.mul(tap, mapSize)}), f.construct(Type::vec(2), {t.f(0)}),
                                              f.construct(Type::vec(2), {f.sub(mapSize, t.f(1))})});
        return f.textureLoad(map, f.construct(Type::vec(2, Type::Scalar::I32), {pixel}), f.constant(int32_t(0)));
    };
    const auto disk = [&](ExprId i, ExprId count) {
        const ExprId n = f.construct(Type::f32(), {i});
        const ExprId r = f.call("sqrt", {f.div(f.add(n, t.f(0.5f)), count)});
        const ExprId angle = f.mul(n, t.f(2.399963229728653f));
        return f.mul(f.construct(Type::vec(2), {f.call("cos", {angle}), f.call("sin", {angle})}), r);
    };
    // The distances the penumbra reads are Euclidean along the receiver's ray, so a cube's six faces agree:
    // a face stores the depth along its own axis, which is the distance times the ray's largest component.
    const ExprId distanceR = cube ? f.call("length", {cubePosition}) : receiver;
    const auto axialPerEuclid = [&](ExprId offset) {  // largest component of the tap ray over its length
        const ExprId sample = f.add(direction, f.add(f.mul(tangent, f.swizzle(offset, "x")), f.mul(bitangent, f.swizzle(offset, "y"))));
        const ExprId absolute = f.call("abs", {sample});
        const ExprId largest = f.call("max", {f.call("max", {f.swizzle(absolute, "x"), f.swizzle(absolute, "y")}), f.swizzle(absolute, "z")});
        return f.div(largest, f.call("length", {sample}));
    };
    // The receiver's own plane, as its distance against the tap offset (tangent units): the 2x2 solve of the
    // screen derivatives of the distance against those of the tap coordinates. A texel is a blocker only when it
    // is nearer than that plane, so a tilted wall, which the lamp sees nearer on one side of the receiver, never
    // shades itself. Derivatives stay in uniform control flow, before any branch.
    ExprId slopeX, slopeY;
    {
        ExprId jx, jy;
        if (cube) {
            const ExprId dx = f.call("dFdx", {direction}), dy = f.call("dFdy", {direction});
            jx = f.construct(Type::vec(2), {t.dot(dx, tangent), t.dot(dx, bitangent)});
            jy = f.construct(Type::vec(2), {t.dot(dy, tangent), t.dot(dy, bitangent)});
        } else {
            jx = f.call("dFdx", {uv});
            jy = f.call("dFdy", {uv});
        }
        const ExprId rx = f.call("dFdx", {distanceR}), ry = f.call("dFdy", {distanceR});
        const ExprId jxx = f.swizzle(jx, "x"), jxy = f.swizzle(jx, "y"), jyx = f.swizzle(jy, "x"), jyy = f.swizzle(jy, "y");
        const ExprId det = f.sub(f.mul(jxx, jyy), f.mul(jxy, jyx));
        const ExprId flat = f.less(f.call("abs", {det}), t.f(1e-12f));
        const ExprId scale = cube ? t.f(1) : uvPerTangent;
        const ExprId safe = f.select(flat, t.f(1), det);
        slopeX = f.select(flat, t.f(0), f.mul(f.div(f.sub(f.mul(rx, jyy), f.mul(jxy, ry)), safe), scale));
        slopeY = f.select(flat, t.f(0), f.mul(f.div(f.sub(f.mul(jxx, ry), f.mul(jyx, rx)), safe), scale));
    }
    // The receiver's plane as a distance at `offset`, and as the map's own depth plus the light's bias.
    const auto planeDistance = [&](ExprId offset) {
        return f.add(distanceR, f.add(f.mul(slopeX, f.swizzle(offset, "x")), f.mul(slopeY, f.swizzle(offset, "y"))));
    };
    const auto planeReference = [&](ExprId offset) {
        ExprId plane = planeDistance(offset);
        if (cube) plane = f.mul(plane, axialPerEuclid(offset));
        plane = f.call("max", {plane, near});
        return f.add(f.div(f.mul(far, f.sub(plane, near)), f.mul(plane, f.sub(far, near))), bias);
    };
    // The stored depth as a distance along the receiver's ray.
    const auto blockerDistance = [&](ExprId depth, ExprId offset) {
        const ExprId axial = distance(depth);
        return cube ? f.div(axial, axialPerEuclid(offset)) : axial;
    };
    // ponytail: the first cone is cut at the near plane and at 0.5 tangent (27 degrees); a lamp with a
    // tiny near plane and a wide disk would need a hierarchical search.
    const ExprId widest = f.call("min", {t.f(0.5f), f.mul(radius, f.sub(f.div(t.f(1), near), f.div(t.f(1), distanceR)))});
    const ExprId resolve = f.uniform(at + "ShadowPenumbraScale", Type::f32());
    const auto reach = [&](ExprId blocker, ExprId plane) {  // the tangent radius a blocker's own penumbra covers
        return f.mul(radius, f.call("max", {t.f(0), f.sub(f.div(t.f(1), blocker), f.div(t.f(1), plane))}));
    };
    const VarId visibility = f.var(Type::f32(), t.f(1));
    // The nearest blocker in a cone has the widest penumbra, and every blocker that shades this receiver lies
    // inside it, so the cone shrinks to that penumbra until the nearest blocker in it shades the receiver
    // itself. The last cone averages only the blockers that shade the receiver: a texel counts when its offset
    // is inside its own penumbra, so a volume's far faces, a wall's own texels and a nearer object off to the
    // side never pull the width, and a receiver no blocker reaches is lit. The receiver's own ray is a tap of
    // every cone and always inside the lamp's disk: a back-face map stores the crate's far face within
    // centimetres of the floor behind it and a thin rod between the cone's taps, and no tap of a Vogel disk
    // reaches either, yet the ray itself is blocked.
    const ExprId centre = f.construct(Type::vec(2), {t.f(0)});
    std::function<void(int, ExprId)> pass = [&](int index, ExprId first) {
        const bool last = index + 1 == kLampBlockerPasses;
        const VarId cone = f.var(Type::f32(), first);
        const VarId blockerSum = f.var(Type::f32(), t.f(0)), blockerCount = f.var(Type::f32(), t.f(0));
        const VarId nearest = f.var(Type::f32(), t.f(1e30f));
        const auto visit = [&](ExprId offset, ExprId length) {  // a tap `length` tangent units out
            const ExprId depth = storedDepth(offset);
            f.If(f.less(depth, planeReference(offset)), [&] {
                const ExprId blocker = blockerDistance(depth, offset);
                if (!last) {
                    f.assign(nearest, f.call("min", {f.load(nearest), blocker}));
                    f.assign(blockerCount, f.add(f.load(blockerCount), t.f(1)));
                    return;
                }
                f.If(f.less(length, f.add(reach(blocker, planeDistance(offset)), t.f(1e-7f))), [&] {  // a hard lamp keeps its one tap
                    f.assign(blockerSum, f.add(f.load(blockerSum), blocker));
                    f.assign(blockerCount, f.add(f.load(blockerCount), t.f(1)));
                });
            });
        };
        visit(centre, t.f(0));
        f.Loop(f.construct(Type::i32(), {blockers}), [&](ExprId i) {
            const ExprId n = f.construct(Type::f32(), {i});
            visit(f.mul(disk(i, blockers), f.load(cone)), f.mul(f.call("sqrt", {f.div(f.add(n, t.f(0.5f)), blockers)}), f.load(cone)));
        });
        f.If(f.less(t.f(0), f.load(blockerCount)), [&] {
            if (!last) return pass(index + 1, f.call("min", {f.load(cone), reach(f.load(nearest), distanceR)}));
            const ExprId spread = reach(f.div(f.load(blockerSum), f.load(blockerCount)), distanceR);
            const ExprId penumbra = f.select(f.less(t.f(0), radius), f.call("max", {f.mul(texel, t.f(0.5f)), f.mul(spread, resolve)}), t.f(0));
            const VarId sum = f.var(Type::f32(), t.f(0));
            f.Loop(f.construct(Type::i32(), {samples}), [&](ExprId i) {
                const ExprId offset = f.mul(disk(i, samples), penumbra);
                f.assign(sum, f.add(f.load(sum), f.sampleCompare(map, tapAt(offset), planeReference(offset))));
            });
            f.assign(visibility, f.div(f.load(sum), samples));
        });
    };
    pass(0, widest);
    ExprId shadow = f.load(visibility);
    for (const ExprId out : outside) shadow = f.select(out, t.f(1), shadow);
    return f.call("mix", {t.f(1), shadow, f.uniform(at + "ShadowIntensity", Type::f32())});
}

// VirtualShadowNode's stock PCF filter and coarse-to-fine guarded blending. Physical pages
// replace only the texture addressing; all coordinates and filter operations remain level-local.
static ExprId virtualShadowFactor(Program& f, Tsl& t, std::size_t index, int levels,
                                  ExprId positionWorld, ExprId normalWorld, bool leaf, bool sourceAngle,
                                  ExprId prePixelX = kInvalid, ExprId prePixelY = kInvalid, ExprId prePlane = kInvalid) {
    const std::string at = "light" + std::to_string(index);
    const uint32_t map = f.textureDepth("vsm" + std::to_string(index));
    const uint32_t table = f.storageBuffer("vsmTable" + std::to_string(index), Type::vec(4));
    auto row = [&](int i) { return f.loadStorage(table, f.construct(Type::u32(), {f.constant(int32_t(i))})); };
    const ExprId world = shadowWorld(f, positionWorld, normalWorld, at, leaf);
    // The receiver's pixel: the world steps one pixel right and one pixel down take (outside every branch,
    // where a derivative is defined). Materialize via vars so WgslEmitter does not emit dpdx/dpdy lazily
    // inside divergent per-pixel shadow branches (e.g. `if (0 < blockerCount)` or a sun facing branch).
    const ExprId pixelX = prePixelX != kInvalid ? prePixelX : f.load(f.var(Type::vec(3), f.call("dFdx", {positionWorld})));
    const ExprId pixelY = prePixelY != kInvalid ? prePixelY : f.load(f.var(Type::vec(3), f.call("dFdy", {positionWorld})));
    const ExprId plane = prePlane != kInvalid ? prePlane : f.load(f.var(Type::vec(3), f.call("cross", {pixelX, pixelY})));
    const ExprId phi = noisePhi(f, t);
    const ExprId cosPhi = f.load(f.var(Type::f32(), f.call("cos", {phi})));
    const ExprId sinPhi = f.load(f.var(Type::f32(), f.call("sin", {phi})));
    // Finest level first: a level that holds the whole weight left skips every coarser one, so a pixel
    // inside the finest window reads one level, and one in a blend band reads two. The weights are the
    // coarse-to-fine mix chain unrolled: finest * w0 + (1 - w0) * (next * w1 + ...).
    const VarId accumulated = f.var(Type::f32(), t.f(0)), remaining = f.var(Type::f32(), t.f(1));
    auto pageBase = [&](int level) {
        ExprId sum = t.f(0);
        for (int k = 0; k < level; ++k) { const ExprId n = f.swizzle(row(k*9+6), "w"); sum = f.add(sum, f.mul(n, n)); }
        return sum;
    };
    for (int l = 0; l < levels; ++l) {
        const ExprId window = row(l*9+4), u = row(l*9+5), v = row(l*9+6), w = row(l*9+7), params = row(l*9+8);
        const ExprId axisU = f.swizzle(u, "xyz"), axisV = f.swizzle(v, "xyz"), axisW = f.swizzle(w, "xyz");
        const ExprId extent = f.swizzle(window, "z"), guard = f.swizzle(window, "w");
        ExprId weight = t.f(1);
        if (l != levels - 1) {
            const ExprId distance = f.call("max", {f.call("abs", {f.sub(t.dot(positionWorld, axisU), f.swizzle(window, "x"))}),
                f.call("abs", {f.sub(t.dot(positionWorld, axisV), f.swizzle(window, "y"))})});
            const ExprId edge = f.mul(extent, guard);
            const ExprId band = f.call("max", {f.sub(extent, edge), f.div(f.mul(extent, t.f(4)), f.swizzle(u, "w"))});
            weight = f.select(f.less(edge, distance), t.f(0), f.select(f.less(t.f(0), f.swizzle(params, "w")),
                t.oneMinus(f.call("smoothstep", {f.sub(edge, band), edge, distance})), t.f(0)));
        }
        f.If(f.less(t.f(0), f.mul(f.load(remaining), weight)), [&] {
        const ExprId matrix = f.construct(Type::mat(4, 4), {row(l*9), row(l*9+1), row(l*9+2), row(l*9+3)});
        const ExprId mapSize = f.swizzle(u, "w"), tiles = f.swizzle(v, "w"), span = f.swizzle(w, "w");
        // Each level's page table follows the last one's, `tiles²` entries long, so levels may differ in size.
        const ExprId base = pageBase(l), total = pageBase(levels);
        const ExprId projected4 = f.mul(matrix, f.construct(Type::vec(4), {world, t.f(1)}));
        const ExprId projected = f.div(f.swizzle(projected4, "xyz"), f.swizzle(projected4, "w"));
        const ExprId uv = f.construct(Type::vec(2), {f.swizzle(projected, "x"), t.oneMinus(f.swizzle(projected, "y"))});
        // The pixel's size in this level's uv, per axis (the length of its two steps together): the level's
        // matrix is orthographic, so it maps a world step to a uv step without the position.
        const ExprId stepX = f.swizzle(f.mul(matrix, f.construct(Type::vec(4), {pixelX, t.f(0)})), "xy");
        const ExprId stepY = f.swizzle(f.mul(matrix, f.construct(Type::vec(4), {pixelY, t.f(0)})), "xy");
        const ExprId pixelUv = f.call("sqrt", {f.add(f.mul(stepX, stepX), f.mul(stepY, stepY))});
        const ExprId along = f.call("max", {f.call("abs", {t.dot(plane, axisW)}),
            f.call("max", {f.mul(f.call("length", {plane}), t.f(0.0001f)), t.f(1e-12f)})});
        // The V row is the unit V over the window's height ratio (length 1 / ratio), and a texel along V is
        // that ratio shorter than one along U, so the depth change across a V texel is |n.V| * ratio, which
        // is |n.row| / |row|^2.
        const ExprId vSlope = f.div(f.call("abs", {t.dot(plane, axisV)}), t.dot(axisV, axisV));
        const ExprId slope = f.div(f.add(f.call("abs", {t.dot(plane, axisU)}), vSlope), along);
        const ExprId radius = f.uniform(at + "ShadowRadius", Type::f32());
        const ExprId footprint = f.add(f.call("max", {radius, t.f(0)}), t.f(1));
        // table entry.w carries receiverPlaneBias so changing the policy never changes a program.
        const ExprId slopeBias = f.mul(f.div(f.div(f.mul(slope, f.mul(extent, t.f(2))), mapSize), span), footprint);
        // The bias is depth over the casters' fitted span (params.w); the level's range adds a pad for pans, which must not
        // turn the same bias into more metres.
        const ExprId baseZ = f.add(f.swizzle(projected, "z"),
            f.mul(f.uniform(at + "ShadowBias", Type::f32()), f.div(f.swizzle(params, "w"), span)));
        const ExprId mover = f.loadStorage(table, f.construct(Type::u32(), {
            f.add(t.f(float(levels * 9 + l)), total)}));
        auto sampleLayer = [&](bool moving) {
        const ExprId resolution = moving ? f.swizzle(mover, "z") : mapSize;
        auto pcf = [&] {
        const ExprId invAtlasEdge = f.load(f.var(Type::f32(), f.div(t.f(1), f.swizzle(params, "z"))));
        const ExprId radiusOverRes = f.load(f.var(Type::f32(), f.div(radius, resolution)));
        const ExprId scaledSlopeBias = f.load(f.var(Type::f32(), f.mul(slopeBias, f.div(mapSize, resolution))));
        ExprId sum = kInvalid;
        for (int tap = 0; tap < 5; ++tap) {
            const ExprId sampleUv = f.call("clamp", {f.add(uv, f.mul(vogelDiskRotated(f, t, tap, cosPhi, sinPhi), radiusOverRes)),
                f.construct(Type::vec(2), {t.f(0)}), f.construct(Type::vec(2), {t.f(1)})});
            const ExprId grid = f.mul(sampleUv, tiles);
            const ExprId tile = f.call("min", {f.call("floor", {grid}), f.construct(Type::vec(2), {f.sub(tiles, t.f(1))})});
            const ExprId pageIndex = f.add(t.f(float(levels*9)), f.add(base,
                f.add(f.mul(f.swizzle(tile, "y"), tiles), f.swizzle(tile, "x"))));
            const ExprId entry = f.loadStorage(table, f.construct(Type::u32(), {pageIndex}));
            const ExprId local = f.mul(f.sub(grid, tile), f.swizzle(params, "x"));
            const ExprId atlasUv = moving
                ? f.mul(f.add(f.swizzle(mover, "xy"), f.mul(sampleUv, resolution)), invAtlasEdge)
                : f.mul(f.add(f.add(f.swizzle(entry, "xy"), f.construct(Type::vec(2), {f.swizzle(params, "y")})), local), invAtlasEdge);
            const ExprId z = f.sub(baseZ, f.mul(scaledSlopeBias, f.swizzle(entry, "w")));
            const ExprId value = f.select(f.less(t.f(0), f.swizzle(entry, "z")), f.sampleCompare(map, atlasUv, z), t.f(1));
            sum = sum == kInvalid ? value : f.add(sum, value);
        }
        return f.mul(sum, t.f(1.0f / 5.0f));
        };
        // The filter replaces the 5-tap PCF where it is on, so a pixel pays for one of the two. A light without
        // the filter compiles the PCF alone: the unused filter, once per level and layer, held registers that
        // cost the forest about 12% of its GPU frame (lane-perf A/B, 2026-11-04).
        if (!sourceAngle) return pcf();
        const VarId filtered = f.var(Type::f32(), t.f(1));
        const ExprId filterIndex = f.add(t.f(float(levels * 10)), total);
        const ExprId filter = f.loadStorage(table, f.construct(Type::u32(), {filterIndex}));
        f.If(f.less(t.f(0), f.swizzle(filter, "w")), [&] {
            const ExprId sourceTangent = f.swizzle(filter, "x"), blockers = f.swizzle(filter, "y"), samples = f.swizzle(filter, "z");
            const ExprId tangent = leaf ? f.call("max", {sourceTangent, t.f(kLeafMinSourceTangent)}) : sourceTangent;
            const ExprId texel = f.div(t.f(1), resolution), width = f.mul(extent, t.f(2));
            // Match core's integer raw-depth loads, clamped in the virtual level before resolving
            // the physical page. A wide penumbra crosses pages, never a neighbour's atlas tile.
            auto load = [&](ExprId atUv) {
                const ExprId pixel = f.call("clamp", {f.call("floor", {f.mul(atUv, resolution)}),
                    f.construct(Type::vec(2), {t.f(0)}), f.construct(Type::vec(2), {f.sub(resolution, t.f(1))})});
                if (moving) {
                    const ExprId coordinate = f.construct(Type::vec(2, Type::Scalar::I32), {f.add(f.swizzle(mover, "xy"), pixel)});
                    return f.textureLoad(map, coordinate, f.constant(int32_t(0)));
                }
                const ExprId tile = f.call("floor", {f.div(pixel, f.swizzle(params, "x"))});
                const ExprId pageIndex = f.add(t.f(float(levels*9)), f.add(base,
                    f.add(f.mul(f.swizzle(tile, "y"), tiles), f.swizzle(tile, "x"))));
                const ExprId entry = f.loadStorage(table, f.construct(Type::u32(), {pageIndex}));
                const ExprId local = f.sub(pixel, f.mul(tile, f.swizzle(params, "x")));
                const ExprId coordinate = f.construct(Type::vec(2, Type::Scalar::I32), {
                    f.add(f.add(f.swizzle(entry, "xy"), f.construct(Type::vec(2), {f.swizzle(params, "y")})), local)});
                return f.select(f.less(t.f(0), f.swizzle(entry, "z")),
                    f.textureLoad(map, coordinate, f.constant(int32_t(0))), t.f(1));
            };
            auto disk = [&](ExprId i, ExprId count) {
                const ExprId n = f.construct(Type::f32(), {i});
                const ExprId r = f.call("sqrt", {f.div(f.add(n, t.f(0.5f)), count)});
                const ExprId angle = f.mul(n, t.f(2.399963229728653f));
                return f.mul(f.construct(Type::vec(2), {f.call("cos", {angle}), f.call("sin", {angle})}), r);
            };
            // The filter reads a disk, so a receiver plane tilts away from the light across it: a floor
            // at a grazing sun would shadow itself. Each tap is compared with the receiver plane's depth
            // at that tap (bounded by the plane's depth slope along both axes), plus the texel bias.
            const ExprId centre = f.call("clamp", {uv, f.construct(Type::vec(2), {t.f(0)}), f.construct(Type::vec(2), {t.f(1)})});
            const ExprId centreGrid = f.mul(centre, tiles);
            const ExprId centreTile = f.call("min", {f.call("floor", {centreGrid}), f.construct(Type::vec(2), {f.sub(tiles, t.f(1))})});
            const ExprId centreEntry = f.loadStorage(table, f.construct(Type::u32(), {f.add(t.f(float(levels*9)),
                f.add(base,
                f.add(f.mul(f.swizzle(centreTile, "y"), tiles), f.swizzle(centreTile, "x"))))}));
            const ExprId planeOn = f.swizzle(centreEntry, "w");
            const ExprId planeWidth = f.div(width, span);
            const ExprId texelBias = f.mul(f.mul(f.div(f.mul(slope, planeWidth), mapSize), f.div(mapSize, resolution)), planeOn);
            auto tapZ = [&](ExprId offset) {
                const ExprId tilt = f.add(f.mul(f.div(f.call("abs", {t.dot(plane, axisU)}), along), f.call("abs", {f.swizzle(offset, "x")})),
                                          f.mul(f.div(vSlope, along), f.call("abs", {f.swizzle(offset, "y")})));
                return f.sub(baseZ, f.add(texelBias, f.mul(f.mul(tilt, planeWidth), planeOn)));
            };
            // The disc is physical: `radius` metres across the light in both axes. A UV step along V is the
            // window's height ratio shorter than one along U, so the V half of every offset is longer in UV.
            const ExprId aspect = f.div(t.f(1), f.call("length", {axisV}));
            auto uvRadius = [&](ExprId metres) {
                return f.construct(Type::vec(2), {f.call("max", {texel, f.div(metres, width)}),
                                                  f.call("max", {texel, f.div(f.div(metres, width), aspect)})});
            };
            // No blocker is nearer the light than the top of the fitted casters, which sits half the pan pad,
            // (span - fitted span) / 2, below the near plane: the search reaches from there, not from the plane.
            const ExprId topCaster = f.mul(f.sub(span, f.swizzle(params, "w")), t.f(0.5f));
            const ExprId search = uvRadius(f.mul(f.call("max", {t.f(0), f.sub(f.mul(baseZ, span), topCaster)}), tangent));
            const VarId blockerSum = f.var(Type::f32(), t.f(0)), blockerCount = f.var(Type::f32(), t.f(0));
            f.Loop(f.construct(Type::i32(), {blockers}), [&](ExprId i) {
                const ExprId offset = f.mul(disk(i, blockers), search);
                const ExprId depth = load(f.add(uv, offset));
                f.If(f.less(depth, tapZ(offset)), [&] {
                    f.assign(blockerSum, f.add(f.load(blockerSum), depth));
                    f.assign(blockerCount, f.add(f.load(blockerCount), t.f(1)));
                });
            });
            f.If(f.less(t.f(0), f.load(blockerCount)), [&] {
                const ExprId ray = f.loadStorage(table, f.construct(Type::u32(), {f.add(filterIndex, t.f(1))}));
                const ExprId perRay = f.swizzle(ray, "x");
                const ExprId blockerGap = f.mul(f.call("max", {t.f(0), f.sub(baseZ,
                    f.div(f.load(blockerSum), f.call("max", {f.load(blockerCount), t.f(1)})))}), span);
                // The gap Unreal's shadow-ray test sees (core shadowRayOccluderGap): a ray of `rayLengthScale`
                // view distances, `samplesPerRay` squared steps from a random start; the edge spreads by the
                // distance of the first sample under the caster, here its mean over the start. 0 samples is off.
                const ExprId viewDistance = f.call("length", {f.swizzle(f.mul(f.uniform("viewMatrix", Type::mat(4, 4)),
                    f.construct(Type::vec(4), {positionWorld, t.f(1)})), "xyz")});
                const ExprId rayReach = f.mul(f.swizzle(ray, "y"), viewDistance);
                const ExprId steps = f.call("max", {perRay, t.f(1)});
                const ExprId x = f.call("min", {t.f(1), f.call("sqrt", {f.div(blockerGap, f.call("max", {rayReach, t.f(1e-6f)}))})});
                const ExprId seen = f.mul(rayReach, f.select(f.less(f.mul(x, steps), t.f(1)),
                    f.div(f.mul(f.mul(f.mul(x, x), x), steps), t.f(3)),
                    f.add(f.sub(f.mul(x, x), f.div(x, steps)), f.div(t.f(1), f.mul(t.f(3), f.mul(steps, steps))))));
                const ExprId gap = f.select(f.less(t.f(0), perRay), seen, blockerGap);
                // Where the blockers touch the receiver the penumbra is under a texel: each tap is then the
                // hardware's bilinear compare, so the edge is about one texel wide and not stair-stepped,
                // and the floor of the disk is half a texel. `minPenumbraPixels` (filter.w - 1) adds the
                // receiver's own pixel, as it lies in this level, in quadrature (the blur of two independent
                // sources): a contact edge is then never sharper than the screen can show, and does not crawl
                // as the camera moves. The pixel's reach is capped at 16 texels, since the derivatives of a
                // quad that straddles a silhouette are the distance between two surfaces.
                const ExprId penumbraMetres = f.mul(gap, tangent);
                const ExprId geometric = f.construct(Type::vec(2), {f.div(penumbraMetres, width), f.div(f.div(penumbraMetres, width), aspect)});
                const ExprId pixels = f.call("min", {f.mul(pixelUv, f.sub(f.swizzle(filter, "w"), t.f(1))),
                    f.construct(Type::vec(2), {f.mul(texel, t.f(16))})});
                const ExprId penumbra = f.call("max", {f.construct(Type::vec(2), {f.mul(texel, t.f(0.5f))}),
                    f.call("sqrt", {f.add(f.mul(geometric, geometric), f.mul(pixels, pixels))})});
                auto compareAt = [&](ExprId atUv, ExprId z) {
                    const ExprId clamped = f.call("clamp", {atUv, f.construct(Type::vec(2), {t.f(0)}), f.construct(Type::vec(2), {t.f(1)})});
                    const ExprId grid = f.mul(clamped, tiles);
                    const ExprId tile = f.call("min", {f.call("floor", {grid}), f.construct(Type::vec(2), {f.sub(tiles, t.f(1))})});
                    const ExprId pageIndex = f.add(t.f(float(levels*9)), f.add(base,
                        f.add(f.mul(f.swizzle(tile, "y"), tiles), f.swizzle(tile, "x"))));
                    const ExprId entry = f.loadStorage(table, f.construct(Type::u32(), {pageIndex}));
                    const ExprId local = f.mul(f.sub(grid, tile), f.swizzle(params, "x"));
                    const ExprId atlasUv = moving
                        ? f.div(f.add(f.swizzle(mover, "xy"), f.mul(clamped, resolution)), f.swizzle(params, "z"))
                        : f.div(f.add(f.add(f.swizzle(entry, "xy"), f.construct(Type::vec(2), {f.swizzle(params, "y")})), local), f.swizzle(params, "z"));
                    return f.select(f.less(t.f(0), f.swizzle(entry, "z")), f.sampleCompare(map, atlasUv, z), t.f(1));
                };
                const VarId visibility = f.var(Type::f32(), t.f(0));
                f.Loop(f.construct(Type::i32(), {samples}), [&](ExprId i) {
                    const ExprId offset = f.mul(disk(i, samples), penumbra);
                    f.assign(visibility, f.add(f.load(visibility), compareAt(f.add(uv, offset), tapZ(offset))));
                });
                f.assign(filtered, f.div(f.load(visibility), samples));
            });
        }, [&] { f.assign(filtered, pcf()); });
        return f.load(filtered);
        };
        // A separate map shares the held level camera; animated casters never dirty static pages.
        // Its pass runs only while a caster moves.
        const VarId combined = f.var(Type::f32(), sampleLayer(false));
        f.If(f.less(t.f(0), f.swizzle(mover, "w")), [&] {
            f.If(f.less(t.f(0), f.load(combined)), [&] {
                f.assign(combined, f.call("min", {f.load(combined), sampleLayer(true)}));
            });
        });
        ExprId value = f.load(combined);
        value = f.select(f.less(f.swizzle(uv, "x"), t.f(0)), t.f(1), value);
        value = f.select(f.less(t.f(1), f.swizzle(uv, "x")), t.f(1), value);
        value = f.select(f.less(f.swizzle(uv, "y"), t.f(0)), t.f(1), value);
        value = f.select(f.less(t.f(1), f.swizzle(uv, "y")), t.f(1), value);
        value = f.select(f.less(t.f(1), baseZ), t.f(1), value);
        value = f.call("mix", {t.f(1), value, f.uniform(at + "ShadowIntensity", Type::f32())});
        value = f.select(f.less(t.f(0), f.swizzle(params, "w")), value, t.f(1));
        f.assign(accumulated, f.add(f.load(accumulated), f.mul(f.mul(f.load(remaining), weight), value)));
        f.assign(remaining, f.mul(f.load(remaining), t.oneMinus(weight)));
        });
    }
    return f.load(accumulated);
}

static bool lightBranches(char kind, bool canSkipBackface) {
    if (kind == LightLayout::kExcluded) return false;
    if (kind == 'p' || kind == 's' || kind == 'P' || kind == 'S' || kind == 'Q' || kind == 'R') return true;
    return canSkipBackface;
}

// Emits direct lighting per light with range, spot-cone, and N.L early-outs before PCF shadow taps and BRDF math.
// `shadowFactor` / `pointShadowFactor` emit `textureSampleCompareLevel` (valid in non-uniform control flow) with no
// screen derivatives; `lampSoftShadowFactor` and VSM screen derivatives are hoisted into uniform flow beforehand.
template <typename Shade>
static void emitDirectLight(Program& f, Tsl& t, char kind, std::size_t index, ExprId fragmentView,
                            ExprId positionWorld, ExprId lightNormal, ExprId lightNormWorld,
                            ExprId vsmPixelX, ExprId vsmPixelY, ExprId vsmPlane,
                            bool leaf, bool lampSize, bool canSkipBackface, bool branchless, Shade&& shade) {
    const std::string at = "light" + std::to_string(index);
    const ExprId baseColor = f.uniform(at + "Color", Type::vec(3));
    if (kind == 'p' || kind == 's' || kind == 'P' || kind == 'S' || kind == 'Q' || kind == 'R') {
        const bool isSoft = kind == 'Q' || kind == 'R';
        const bool isSpot = kind == 's' || kind == 'S' || kind == 'R';
        const bool isCube = kind == 'Q' || kind == 'P';
        const ExprId softShadow = isSoft
            ? f.load(f.var(Type::f32(), lampSoftShadowFactor(f, t, index, positionWorld, lightNormWorld, isCube, leaf)))
            : kInvalid;
        const ExprId lightVector = f.sub(f.uniform(at + "Position", Type::vec(3)), fragmentView);
        const ExprId distSq = t.dot(lightVector, lightVector);
        const ExprId cutoff = f.uniform(at + "Distance", Type::f32());
        const ExprId rangeOk = f.select(f.less(t.f(0), cutoff), f.sub(f.mul(cutoff, cutoff), distSq), t.f(1));
        // Branchless (a lighting hook's graphs may sample a texture): past the cutoff `cut` is already 0.
        const auto inRange = [&] {
            const ExprId invDist = f.load(f.var(Type::f32(), f.call("inverseSqrt", {f.call("max", {distSq, t.f(1e-12f)})})));
            const ExprId direction = f.load(f.var(Type::vec(3), f.mul(lightVector, invDist)));
            const ExprId distance = f.mul(distSq, invDist);
            ExprId spot = kInvalid;
            if (isSpot) {
                const ExprId angleCos = t.dot(direction, f.call("normalize", {f.uniform(at + "Axis", Type::vec(3))}));
                spot = f.load(f.var(Type::f32(),
                    f.call("smoothstep", {f.uniform(at + "ConeCos", Type::f32()),
                                          f.uniform(at + "PenumbraCos", Type::f32()), angleCos})));
            }
            ExprId active = kInvalid;
            if (spot != kInvalid && canSkipBackface) active = f.mul(spot, t.saturate(t.dot(lightNormal, direction)));
            else if (spot != kInvalid) active = spot;
            else if (canSkipBackface) active = t.dot(lightNormal, direction);
            const auto emitInner = [&] {
                const ExprId falloff = f.div(t.f(1), f.call("max", {f.call("pow", {distance, f.uniform(at + "Decay", Type::f32())}), t.f(0.01f)}));
                const ExprId cut = f.mul(falloff, t.pow2(t.saturate(t.oneMinus(t.pow2(f.div(distSq, f.mul(cutoff, cutoff)))))));
                const ExprId attenuation = f.select(f.less(t.f(0), cutoff), cut, falloff);
                const ExprId sourceRadius = lampSize ? f.uniform(at + "SourceRadius", Type::f32()) : kInvalid;
                ExprId color = baseColor;
                if (isSoft) color = f.mul(color, softShadow);
                else if (kind == 'P') color = f.mul(color, pointShadowFactor(f, t, index, positionWorld, lightNormWorld, leaf));
                else if (kind == 'S') color = f.mul(color, shadowFactor(f, t, index, positionWorld, lightNormWorld, leaf));
                color = f.mul(color, attenuation);
                if (spot != kInvalid) color = f.mul(color, spot);
                shade(Incoming{direction, color, sourceRadius, attenuation});
            };
            if (active != kInvalid && !branchless) f.If(f.less(t.f(0), active), emitInner);
            else emitInner();
        };
        if (branchless) inRange();
        else f.If(f.less(t.f(0), rangeOk), inRange);
        return;
    }
    const ExprId rawDir = f.call("normalize", {f.uniform(at + "Direction", Type::vec(3))});
    const ExprId direction = canSkipBackface ? f.load(f.var(Type::vec(3), rawDir)) : rawDir;
    const auto emitDir = [&] {
        ExprId color = baseColor;
        if (kind >= '1' && kind <= '@') {
            const bool sourceAngle = kind > '8';
            color = f.mul(color, virtualShadowFactor(f, t, index, kind - (sourceAngle ? '8' : '0'),
                positionWorld, lightNormWorld, leaf, sourceAngle, vsmPixelX, vsmPixelY, vsmPlane));
        } else if (kind >= 'A' && kind <= 'Z') {
            const ExprId shadow = kind == 'P' ? pointShadowFactor(f, t, index, positionWorld, lightNormWorld, leaf)
                                              : shadowFactor(f, t, index, positionWorld, lightNormWorld, leaf);
            color = f.mul(color, shadow);
        }
        shade(Incoming{direction, color});
    };
    if (canSkipBackface) f.If(f.less(t.f(0), t.dot(lightNormal, direction)), emitDir);
    else emitDir();
}

// NodeMaterial.depthNode: the fragment's own depth (frag_depth), on every material program that takes node slots.
static void outputDepthNode(Program& f, graph::Lowering& slots, const VertexVariant& variant) {
    if (variant.nodes.depthNode) f.output("fragDepth", slotValue(f, slots, variant.nodes.depthNode, Type::f32(), kInvalid));
}

// Unreal's rough diffuse for one light (PRD-653), as the factor on Lambert: `albedo / pi * factor` is the EON BRDF
// (Portsmouth, Kutz and Hill). `r` is the model's roughness; `n`, `v` and `l` are the view-space normal, view
// and light directions. It is 1 at r = 0. A factor keeps the Lambert term whole where r is 0 and never divides by albedo.
static ExprId roughDiffuseFactor(Program& f, Tsl& t, ExprId albedo, ExprId r, ExprId n, ExprId v, ExprId l) {
    const ExprId nov = t.saturate(t.dot(n, v)), nol = t.saturate(t.dot(n, l));
    const ExprId s = f.sub(t.dot(v, l), f.mul(nov, nol));
    const ExprId sOverT = f.call("max", {f.div(s, f.call("max", {t.f(kEpsilon), f.call("max", {nov, nol})})), s});
    const ExprId single = t.oneMinus(f.mul(r, t.f(kEonSingleLoss)));
    const ExprId front = f.mul(single, f.add(t.f(1), f.mul(r, sOverT)));
    const ExprId multi = t.oneMinus(f.mul(single, f.add(t.f(1), f.mul(f.mul(r, t.f(kEonMultiTilt)), t.oneMinus(nov)))));
    const ExprId gain = f.add(t.f(1), f.mul(f.mul(t.f(kEonAlbedoGain), t.oneMinus(albedo)), r));
    return f.mul(gain, f.add(front, f.mul(f.mul(albedo, gain), multi)));
}

// The MeshStandardNodeMaterial / MeshPhysicalNodeMaterial body. `physical` swaps setupSpecular's
// fixed 0.04 F0 / 1 F90 for the physical ior, specularIntensity and specularColor formula; every
// other node is identical, so the standard output stays bit-identical.
static StandardPrograms buildStandardProgram(const StandardMaterial& material, bool physical,
                                             const VertexVariant& variant, const LightLayout& lights) {
    StandardPrograms out;
    out.diagnostics = unsupportedFeatures(material);
    if (!out.diagnostics.empty()) return out;

    Program& v = out.vertex;
    const ExprId model = v.uniform("modelMatrix", Type::mat(4, 4));
    const ExprId view = v.uniform("viewMatrix", Type::mat(4, 4));
    const ExprId normalMatrix = v.uniform("normalMatrix", Type::mat(3, 3));
    const LocalVertex local = localVertex(v, variant, !variant.flatShading);
    const ExprId position = local.position, normal = local.normal;
    const ExprId positionView = v.mul(view, v.mul(model, position));
    v.output("position", clipPosition(v, variant, local, v.mul(v.uniform("projectionMatrix", Type::mat(4, 4)), positionView)));
    // transformNormalToView: normalize(view * vec4(modelNormalMatrix * normal, 0)), normalized per
    // vertex before it is interpolated (v_normalViewGeometry); normalMatrix is that product. A flat-shaded
    // draw has no normal attribute: the varying stays zero, as three's missing attribute reads.
    v.output("normalView", variant.flatShading
        ? v.construct(Type::vec(3), {v.constant(0.0f), v.constant(0.0f), v.constant(0.0f)})
        : v.call("normalize", {v.mul(normalMatrix, variant.backSide ? v.neg(normal) : normal)}));
    v.output("positionView", v.swizzle(positionView, "xyz"));
    // positionWorld, before instanceColor: varyings take locations in creation order in both stages.
    if (lights.shadowed()) v.output("positionWorld", v.swizzle(v.mul(model, position), "xyz"));
    outputInstanceColor(v, local);
    outputMapUv(v, local);

    Program& f = out.fragment;
    Tsl t{f};
    // The post surface pass (Renderer::planNormals) reads metalness and roughness as the first two fields of
    // this block, at offsets 0 and 4. Uniforms take offsets in creation order: make these two first. A material
    // whose nodes replace either one has no such fields (and the pass writes no surface for it).
    if (!variant.nodes.metalnessNode && !variant.nodes.roughnessNode) {
        f.uniform("metalness", Type::f32());
        f.uniform("roughness", Type::f32());
    }
    // normalViewGeometry is the varying renormalized (three's .normalize().toVar()); getGeometryRoughness
    // differentiates that, not the raw varying.
    const ExprId normalViewGeometry = variant.flatShading ? f.varying("normalView", Type::vec(3))
                                                          : f.call("normalize", {f.varying("normalView", Type::vec(3))});
    // NodeMaterial.setupNormal with flatShading: normalize(cross(dFdx(positionView), dFdy(positionView))).
    const ExprId normalViewFaced = facedNormal(f, variant, variant.flatShading
        ? f.call("normalize", {f.call("cross", {f.call("dFdx", {f.varying("positionView", Type::vec(3))}),
                                                 f.call("dFdy", {f.varying("positionView", Type::vec(3))})})})
        : normalViewGeometry);
    // The normalNode lowers through the slots' one lowering, so a node it shares with them (the world impostor's
    // ray march feeds normal, colour and coverage) lowers once, as three builds a material once (PRD-858). Inside
    // the normalNode, normalView is the flipped geometry normal; the slots after it read the normal it made.
    graph::Lowering slots(f, {{"viewMipBias", kInvalid}, {"normalView", normalViewFaced}, {"normalViewGeometry", normalViewGeometry}});
    ExprId n = slotValue(f, slots, variant.nodes.normalNode, Type::vec(3), normalViewFaced);
    const ExprId positionViewDirection = f.call("normalize", {f.neg(f.varying("positionView", Type::vec(3)))});
    const ExprId positionWorld = lights.shadowed() ? f.varying("positionWorld", Type::vec(3)) : kInvalid;
    if (variant.normalMap && !variant.nodes.normalNode) n = perturbedNormal(f, variant, normalViewFaced);
    else if (variant.reads(kBumpMap) && !variant.nodes.normalNode) n = bumpedNormal(f, variant, normalViewFaced);
    // normalWorld = normalView.transformNormalByInverseViewMatrix(cameraViewMatrix), in the fragment:
    // normalize((vec4(normalView, 0) * viewMatrix).xyz).
    const ExprId normalWorld = f.call("normalize", {f.swizzle(f.mul(f.construct(Type::vec(4), {n, f.constant(0.0f)}),
                                                                     f.uniform("viewMatrix", Type::mat(4, 4))), "xyz")});
    {
        std::unordered_map<std::string, ExprId> inputs;
        materialInputs(f, variant, inputs);
        for (const auto& [name, value] : inputs) slots.input(name, value);
        // normalViewGeometry stays the geometry normal: three's accessor, never what the normalNode made.
        slots.input("normalView", n);
    }
    nodeDiffuseColor(f, slots, variant);
    discardMasked(f, slots, variant);
    const ExprId diffuse = slotValue(f, slots, variant.nodes.colorNode, Type::vec(4), f.uniform("diffuse", Type::vec(4)));
    const ExprId texel = variant.nodes.colorNode ? kInvalid : mapTexel(f, variant);
    ExprId diffuseColor = materialColor(f, variant, diffuse);
    if (texel != kInvalid) diffuseColor = f.mul(diffuseColor, f.swizzle(texel, "xyz"));
    // MaterialNode.METALNESS / ROUGHNESS: the factor times the map's blue / green channel.
    ExprId metalnessFactor = variant.nodes.metalnessNode ? kInvalid : f.uniform("metalness", Type::f32());
    if (metalnessFactor != kInvalid && variant.reads(kMetalnessMap))
        metalnessFactor = f.mul(metalnessFactor, f.swizzle(pbrTexel(f, variant, kMetalnessMap), "z"));
    const ExprId metalness = slotValue(f, slots, variant.nodes.metalnessNode, Type::f32(), metalnessFactor);
    ExprId roughnessFactor = variant.nodes.roughnessNode ? kInvalid : f.uniform("roughness", Type::f32());
    if (roughnessFactor != kInvalid && variant.reads(kRoughnessMap))
        roughnessFactor = f.mul(roughnessFactor, f.swizzle(pbrTexel(f, variant, kRoughnessMap), "y"));
    const ExprId materialRoughness = slotValue(f, slots, variant.nodes.roughnessNode, Type::f32(), roughnessFactor);
    out.materialProperties = f.construct(Type::vec(4), {metalness, materialRoughness, t.f(0), t.f(1)});

    // getRoughness: max(roughness, 0.045) + getGeometryRoughness, capped at 1. r187 raises the floor from
    // r185's 0.0525 to Filament's MIN_PERCEPTUAL_ROUGHNESS (getRoughness.js:10).
    const ExprId dxy = f.call("max", {f.call("abs", {f.call("dFdx", {normalViewGeometry})}),
                                      f.call("abs", {f.call("dFdy", {normalViewGeometry})})});
    const ExprId geometryRoughness =
        f.call("max", {f.call("max", {f.swizzle(dxy, "x"), f.swizzle(dxy, "y")}), f.swizzle(dxy, "z")});
    ExprId roughness = f.call("min", {f.add(f.call("max", {materialRoughness, t.f(0.045f)}),
                                                  geometryRoughness), t.f(1)});

    // MeshStandardNodeMaterial.setupSpecular, or MeshPhysicalNodeMaterial's setupSpecular.
    // Derivatives must execute before the environment's per-fragment branches (three's roughness variable).
    if (variant.environment) roughness = f.load(f.var(Type::f32(), roughness));
    // specularF90 (mix(specularIntensity, 1, metalness)) is BRDF_GGX's f90 and F_Schlick's f90 in the direct
    // term since r187 (PhysicalLightingModel.js:678-680), as well as the indirect term's.
    ExprId specularColorBlended;
    ExprId specularF90;
    ExprId f0Dielectric;
    if (physical) {
        const ExprId ior = f.uniform("ior", Type::f32());
        // specularIntensityNode replaces materialSpecularIntensity (the uniform times its map's alpha).
        ExprId specularIntensity = variant.nodes.specularIntensityNode ? kInvalid : f.uniform("specularIntensity", Type::f32());
        if (specularIntensity != kInvalid && variant.reads(kSpecularIntensityMap))
            specularIntensity = f.mul(specularIntensity, f.swizzle(pbrTexel(f, variant, kSpecularIntensityMap), "w"));
        specularIntensity = slotValue(f, slots, variant.nodes.specularIntensityNode, Type::f32(), specularIntensity);
        ExprId specularColor = f.uniform("specularColor", Type::vec(3));
        if (variant.reads(kSpecularColorMap))
            specularColor = f.mul(specularColor, f.swizzle(pbrTexel(f, variant, kSpecularColorMap), "xyz"));
        const ExprId f0Base =
            f.call("min", {f.mul(t.pow2(f.div(f.sub(ior, t.f(1)), f.add(ior, t.f(1)))), specularColor),
                           f.construct(Type::vec(3), {t.f(1)})});
        f0Dielectric = f.mul(f0Base, specularIntensity);
        specularColorBlended = f.call("mix", {f0Dielectric, diffuseColor, metalness});
        specularF90 = f.call("mix", {specularIntensity, t.f(1), metalness});
    } else {
        f0Dielectric = f.construct(Type::vec(3), {t.f(0.04f)});
        specularColorBlended = f.call("mix", {f0Dielectric, diffuseColor, metalness});
        specularF90 = t.f(1);
    }
    const ExprId diffuseContribution = f.mul(diffuseColor, t.oneMinus(metalness));
    // MeshPhysicalNodeMaterial.setupVariants with useAnisotropy (r187 :491-512): anisotropyV is
    // materialAnisotropyVector — anisotropy * (cos rotation, sin rotation), a per-material uniform — or the
    // anisotropyMap's two-channel direction rotated by it and scaled by the map's blue
    // (MaterialNode.js:345-358). A zero vector keeps the (1, 0) axis; otherwise it is normalized and its
    // length saturates. The tangent frame is Tangent.js/TangentUtils.js: the screen-space derivative frame
    // around normalView, the one a normal map already uses on a geometry without tangents.
    ExprId anisotropyAlphaT = kInvalid, anisotropyT = kInvalid, anisotropyB = kInvalid;
    ExprId radianceNormal = n;
    if (physical && variant.anisotropy) {
        ExprId vector = f.uniform("anisotropyVector", Type::vec(2));
        if (variant.reads(kAnisotropyMap)) {
            const ExprId texel = pbrTexel(f, variant, kAnisotropyMap);
            const ExprId direction = f.call("normalize", {f.sub(f.mul(f.swizzle(texel, "xy"), t.f(2)), t.f(1))});
            const ExprId strength = f.mul(direction, f.swizzle(texel, "z"));
            const ExprId x = f.swizzle(vector, "x"), y = f.swizzle(vector, "y");
            vector = f.construct(Type::vec(2),
                                 {f.sub(f.mul(x, f.swizzle(strength, "x")), f.mul(y, f.swizzle(strength, "y"))),
                                  f.add(f.mul(y, f.swizzle(strength, "x")), f.mul(x, f.swizzle(strength, "y")))});
        }
        const ExprId magnitude = f.call("length", {vector});
        const ExprId zero = f.equal(magnitude, t.f(0));
        const ExprId divisor = f.select(zero, t.f(1), magnitude);
        const ExprId axis = f.load(f.var(
            Type::vec(2), f.select(zero, f.construct(Type::vec(2), {t.f(1), t.f(0)}),
                                   f.div(vector, f.construct(Type::vec(2), {divisor, divisor})))));
        const ExprId anisotropy =
            f.load(f.var(Type::f32(), f.select(zero, t.f(0), f.call("min", {magnitude, t.f(1)}))));
        const ExprId eye = f.varying("positionView", Type::vec(3));
        const ExprId uv = f.varying("uv", Type::vec(2));
        const ExprId q0 = f.call("dFdx", {eye}), q1 = f.call("dFdy", {eye});
        const ExprId st0 = f.call("dFdx", {uv}), st1 = f.call("dFdy", {uv});
        const ExprId q1perp = f.call("cross", {q1, n}), q0perp = f.call("cross", {n, q0});
        const ExprId T = f.add(f.mul(q1perp, f.swizzle(st0, "x")), f.mul(q0perp, f.swizzle(st1, "x")));
        const ExprId B = f.add(f.mul(q1perp, f.swizzle(st0, "y")), f.mul(q0perp, f.swizzle(st1, "y")));
        const ExprId det = f.call("max", {f.call("dot", {T, T}), f.call("dot", {B, B})});
        ExprId scale = f.select(f.equal(det, t.f(0)), t.f(0), f.call("inverseSqrt", {det}));
        // negateOnBackSide (FrontFacingNode.js:98-108): BackSide negates, DoubleSide follows the face;
        // flat shading skips the flip (Tangent.js:34-40).
        if (!variant.flatShading) {
            if (variant.backSide) scale = f.neg(scale);
            else if (variant.doubleSide)
                scale = f.mul(scale, f.select(f.builtin("frontFacing"), t.f(1), t.f(-1)));
        }
        const ExprId tangentFrame = f.load(f.var(Type::vec(3), f.mul(T, scale)));
        const ExprId bitangentFrame = f.load(f.var(Type::vec(3), f.mul(B, scale)));
        anisotropyT = f.load(f.var(Type::vec(3), f.add(f.mul(tangentFrame, f.swizzle(axis, "x")),
                                                       f.mul(bitangentFrame, f.swizzle(axis, "y")))));
        anisotropyB = f.load(f.var(Type::vec(3), f.sub(f.mul(bitangentFrame, f.swizzle(axis, "x")),
                                                       f.mul(tangentFrame, f.swizzle(axis, "y")))));
        // alphaT: roughness along the bitangent stays the material's, the tangent runs toward 1 with anisotropy.
        anisotropyAlphaT = f.load(f.var(Type::f32(), f.call("mix", {t.pow2(roughness), t.f(1), t.pow2(anisotropy)})));
        if (variant.environment) {
            // The bent normal the indirect specular radiance samples through (AccessorsUtils.js:43-51).
            const ExprId bent = f.call("normalize", {f.call(
                "cross", {f.call("cross", {anisotropyB, positionViewDirection}), anisotropyB})});
            const ExprId bend = t.pow2(t.pow2(t.oneMinus(f.mul(anisotropy, t.oneMinus(roughness)))));
            radianceNormal = f.load(f.var(Type::vec(3), f.call("normalize", {f.call("mix", {bent, n, bend})})));
        }
    }
    // PhysicalLightingModel.start (r187 :591-607): the DFG texel at (roughness, dotNV) is sampled once and
    // shared by the direct compensation and by both indirect paths, and the dielectric multiscattering is
    // computed up front so the indirect diffuse layer can subtract it. specularColor is the PropertyNode
    // (0.04 for a standard material, the physical program's f0).
    const uint32_t dfg = f.texture2d("dfg");
    const Surface surface{n, positionViewDirection, roughness, specularColorBlended, specularF90, dfg,
                          anisotropyAlphaT, anisotropyT, anisotropyB};
    const ExprId dfgTexel =
        f.load(f.var(Type::vec(2), dfgLut(t, surface, t.saturate(t.dot(n, positionViewDirection)))));
    // Energy of the single-scattering lobe in a white furnace (F0 = F90 = 1); the energy lost to multiple
    // scattering is added back, tinted by F0 (Practical Multiple Scattering Compensation, equation 16).
    const ExprId ess = f.add(f.swizzle(dfgTexel, "x"), f.swizzle(dfgTexel, "y"));
    const ExprId multiScatteringCompensation =
        f.add(f.mul(specularColorBlended, f.sub(f.div(t.f(1), ess), t.f(1))), t.f(1));
    const Multiscatter dielectric = computeMultiscattering(t, dfgTexel, f0Dielectric, specularF90);
    const Multiscatter metallic = computeMultiscattering(t, dfgTexel, diffuseColor, specularF90);
    const ExprId energyLoss = t.oneMinus(f.add(dielectric.single, dielectric.multi));

    // MeshPhysicalNodeMaterial.setupVariants with useClearcoat: clearcoat = materialClearcoat (times the
    // clearcoatMap's red), clearcoatRoughness = getRoughness(materialClearcoatRoughness, times the
    // clearcoatRoughnessMap's green). PhysicalLightingModel's clearcoatF0 = vec3(0.04), clearcoatF90 = 1. A clearcoatNode,
    // clearcoatRoughnessNode or clearcoatNormalNode replaces its term, and a clearcoatNode alone turns the layer on. UE 5.8.3:
    // Engine/Shaders/Private/ShadingModels.ush:358-440 (ClearCoatBxDF) is the same layer: a fixed F0 of 0.04 (:404) and the
    // base attenuated by the coat's Fresnel; three's 0.045 roughness floor stands where Unreal floors at 0.02 (:361).
    const auto& nodes = variant.nodes;
    const bool coated = physical && (variant.clearcoat || nodes.clearcoatNode);
    ExprId clearcoat = kInvalid, clearcoatNormalView = kInvalid;
    Surface coat{};
    ExprId clearcoatSpecularDirect = kInvalid, clearcoatSpecularIndirect = kInvalid;
    if (coated) {
        clearcoat = nodes.clearcoatNode ? kInvalid : f.uniform("clearcoat", Type::f32());
        if (clearcoat != kInvalid && variant.reads(kClearcoatMap))
            clearcoat = f.mul(clearcoat, f.swizzle(pbrTexel(f, variant, kClearcoatMap), "x"));
        clearcoat = f.load(f.var(Type::f32(), slotValue(f, slots, nodes.clearcoatNode, Type::f32(), clearcoat)));
        ExprId clearcoatRoughnessFactor = nodes.clearcoatRoughnessNode ? kInvalid : f.uniform("clearcoatRoughness", Type::f32());
        if (clearcoatRoughnessFactor != kInvalid && variant.reads(kClearcoatRoughnessMap))
            // MaterialNode.js:295 (r187) reads the clearcoat roughness map's GREEN channel; r185 read red.
            clearcoatRoughnessFactor =
                f.mul(clearcoatRoughnessFactor, f.swizzle(pbrTexel(f, variant, kClearcoatRoughnessMap), "y"));
        clearcoatRoughnessFactor = slotValue(f, slots, nodes.clearcoatRoughnessNode, Type::f32(), clearcoatRoughnessFactor);
        ExprId clearcoatRoughness = f.call("min", {f.add(f.call("max", {clearcoatRoughnessFactor, t.f(0.045f)}), geometryRoughness), t.f(1)});
        // Its derivatives run before the environment's branches, as roughness's do.
        if (variant.environment) clearcoatRoughness = f.load(f.var(Type::f32(), clearcoatRoughness));
        // setupClearcoatNormal: vec3(clearcoatNormalNode), not renormalized, else the clearcoatNormalMap's perturbation.
        clearcoatNormalView = nodes.clearcoatNormalNode
            ? f.load(f.var(Type::vec(3), slotValue(f, slots, nodes.clearcoatNormalNode, Type::vec(3), kInvalid)))
            : clearcoatNormal(f, variant, n);
        coat = Surface{clearcoatNormalView, positionViewDirection, clearcoatRoughness,
                       f.construct(Type::vec(3), {t.f(0.04f)}), t.f(1), f.texture2d("dfg")};
        clearcoatSpecularDirect = f.construct(Type::vec(3), {t.f(0)});
    }
    // MeshPhysicalNodeMaterial.setupVariants with useSheen (sheen > 0 or a sheenNode, PRD-1011): sheen = vec3(sheenNode)
    // or materialSheen (sheenColor * sheen, folded on the CPU), sheenRoughness = sheenRoughnessNode, unfloored as three
    // leaves it, or the material's, clamped to [0.0001, 1] (r187 MaterialNode.js:343). PhysicalLightingModel (r187 :653-662, :800-808, :825-835, :882-889, :921-925,
    // :957-963) adds the Charlie sheen lobe over the base and scales the base light by 1 - max(sheen) x the sheen's
    // directional albedo. UE 5.8.3: Engine/Shaders/Private/ShadingModels.ush:674-714 (ClothBxDF) is the same split, a
    // fuzz lobe over the base with the base kept by the fuzz layer's energy preservation.
    const bool sheened = physical && (variant.sheen || nodes.sheenNode);
    ExprId sheen = kInvalid, sheenRoughness = kInvalid, sheenStrength = kInvalid, sheenAlbedo = kInvalid;
    ExprId sheenSpecularDirect = kInvalid, sheenSpecularIndirect = kInvalid;
    if (sheened) {
        // Held: the light loop below reads them inside its branches.
        sheen = f.load(f.var(Type::vec(3), nodes.sheenNode ? slotValue(f, slots, nodes.sheenNode, Type::vec(3), kInvalid)
                                                            : f.uniform("sheenColor", Type::vec(3))));
        sheenRoughness = f.load(f.var(Type::f32(), nodes.sheenRoughnessNode
                                                       ? slotValue(f, slots, nodes.sheenRoughnessNode, Type::f32(), kInvalid)
                                                       : f.call("clamp", {f.uniform("sheenRoughness", Type::f32()), t.f(0.0001f), t.f(1)})));
        sheenStrength = f.load(f.var(Type::f32(), maxChannel(t, sheen)));
        sheenAlbedo = f.load(f.var(Type::f32(), iblSheenBrdf(t, n, positionViewDirection, sheenRoughness)));
        sheenSpecularDirect = f.construct(Type::vec(3), {t.f(0)});
    }
    // 1 - max(sheen) x albedo: the base light the sheen layer leaves (three's sheenEnergyComp).
    const auto sheenKept = [&](ExprId albedo) { return t.oneMinus(f.mul(sheenStrength, albedo)); };

    // PhysicalLightingModel.direct (r187 :648-703) for each light, accumulated in three's order. Light
    // reflected by the specular interface is not available to the diffuse layer (glTF fresnel_mix), and the
    // specular lobe is scaled by the multi-scattering compensation rather than adding a multi-scatter BRDF.
    const ExprId brdfLambert = f.mul(diffuseContribution, t.f(1 / kPi));
    const ExprId fragmentView = f.varying("positionView", Type::vec(3));
    ExprId directDiffuse = f.construct(Type::vec(3), {t.f(0)}), directSpecular = directDiffuse;
    // Two Sided Foliage (PRD-643) lets the light through from behind: subsurfaceColor times a wrapped -N.L (wrap 0.5,
    // over (1 + wrap)^2) times a GGX lobe of alpha 0.6 around the light seen through the leaf, times the light's
    // colour with its shadow, with no N.L and no 1/pi. UE 5.8.3: Engine/Shaders/Private/Substrate/
    // SubstrateEvaluation.ush:881-899 (the SSS_TYPE_TWO_SIDED_WRAP branch); Opacity 1 keeps the light's own shadow.
    const ExprId subsurface = variant.twoSidedFoliage ? f.uniform("subsurfaceColor", Type::vec(3)) : kInvalid;
    // A lamp or directional light skips shadow sampling and direct BRDF on fragments outside its range/cone
    // (or facing away when neither twoSidedFoliage nor clearcoat applies). UE 5.8.3:
    // Engine/Shaders/Private/DeferredLightingCommon.ush:334-344 (`BRANCH if( LightMask > 0 )`).
    const auto& hook = variant.nodes;
    const bool lightHook = hook.directLightColorNode || hook.directDiffuseNode || hook.directSpecularNode;
    const bool canSkipBackface = subsurface == kInvalid && !coated && !lightHook;
    bool branches = false;
    bool hasVsm = false;
    for (std::size_t i = 0; i < lights.kinds.size(); ++i) {
        const char k = lights.kinds[i];
        branches = branches || (!lightHook && lightBranches(k, canSkipBackface));
        hasVsm = hasVsm || (k != LightLayout::kExcluded && k >= '1' && k <= '@');
    }
    // What every light reads is evaluated once, before the first branch: a value first used inside a branch would be
    // computed there, and a texture sample or a derivative must not run in a branch.
    const auto held = [&](ExprId value) {
        return branches && value != kInvalid ? f.load(f.var(f.expr(value).type, value)) : value;
    };
    const ExprId lightNormal = held(n), lightView = held(positionViewDirection), lightLambert = held(brdfLambert);
    const ExprId lightNormWorld = held(normalWorld);
    const ExprId vsmPixelX = hasVsm ? f.load(f.var(Type::vec(3), f.call("dFdx", {positionWorld}))) : kInvalid;
    const ExprId vsmPixelY = hasVsm ? f.load(f.var(Type::vec(3), f.call("dFdy", {positionWorld}))) : kInvalid;
    const ExprId vsmPlane = hasVsm ? f.load(f.var(Type::vec(3), f.call("cross", {vsmPixelX, vsmPixelY}))) : kInvalid;
    const ExprId lightAlbedo = held(diffuseContribution), lightRoughness = held(roughness);
    const ExprId lightF0 = held(f0Dielectric), lightF90 = held(specularF90), lightWeight = held(multiScatteringCompensation);
    const Surface lightSurface{lightNormal, lightView, lightRoughness, held(surface.f0), lightF90, dfg,
                               anisotropyAlphaT, anisotropyT, anisotropyB};
    const ExprId lightCoatNormal = held(clearcoatNormalView);
    const Surface lightCoat = coated ? Surface{lightCoatNormal, lightView, held(coat.roughness), coat.f0, coat.f90, coat.dfg} : coat;
    const VarId diffuseSum = branches ? f.var(Type::vec(3), directDiffuse) : VarId{};
    const VarId specularSum = branches ? f.var(Type::vec(3), directSpecular) : VarId{};
    const VarId coatSum = branches && coated ? f.var(Type::vec(3), clearcoatSpecularDirect) : VarId{};
    const VarId sheenSum = branches && sheened ? f.var(Type::vec(3), sheenSpecularDirect) : VarId{};
    const auto accumulate = [&](ExprId& sum, VarId var, ExprId term) {
        if (branches) f.assign(var, f.add(f.load(var), term));
        else sum = f.add(sum, term);
    };
    for (std::size_t i = 0; i < lights.kinds.size(); ++i) {
        if (lights.kinds[i] == LightLayout::kExcluded) continue;  // not in the material's lightsNode
        const auto shade = [&](const Incoming& light) {
        ExprId irradiance = f.mul(t.saturate(t.dot(lightNormal, light.direction)), light.color);
        if (sheened) {
            // PhysicalLightingModel.direct :653-662: BRDF_Sheen on the shaded normal, then the base keeps what the sheen's
            // albedo toward the viewer or the light leaves.
            const ExprId dotNL = t.saturate(t.dot(lightNormal, light.direction));
            const ExprId dotNV = t.saturate(t.dot(lightNormal, lightView));
            const ExprId dotNH = t.saturate(t.dot(lightNormal, f.call("normalize", {f.add(light.direction, lightView)})));
            const ExprId brdf = f.mul(sheen, f.mul(dCharlie(t, sheenRoughness, dotNH), vNeubelt(t, dotNV, dotNL)));
            accumulate(sheenSpecularDirect, sheenSum, f.mul(irradiance, brdf));
            const ExprId albedoL = iblSheenBrdf(t, lightNormal, light.direction, sheenRoughness);
            irradiance = f.mul(irradiance, sheenKept(f.call("max", {sheenAlbedo, albedoL})));
        }
        // PhysicalLightingModel.direct :675-678: F_Schlick on the specular interface at dotVH, which the
        // diffuse layer loses.
        const ExprId halfDir = f.call("normalize", {f.add(light.direction, lightView)});
        const ExprId dotVH = t.saturate(t.dot(lightView, halfDir));
        // A fresh Unreal project's Substrate slab (GBuffer format 0) compiles with its energy conservation off: the
        // diffuse keeps all the light and the specular lobe takes no multi-scattering weight. UE 5.8.3:
        // Engine/Shaders/Private/ShadingEnergyConservation.ush:7-31, ShadingEnergyConservationTemplate.ush:73-78 and
        // :134-135, used at Substrate/SubstrateEvaluation.ush:585-589 and :836.
        const ExprId oneMinusF =
            variant.roughDiffuse ? t.f(1) : t.oneMinus(fSchlick(t, lightF0, lightF90, dotVH));
        const ExprId specularWeight = variant.roughDiffuse ? t.f(1) : lightWeight;
        ExprId diffuseBrdf = lightLambert;
        if (variant.roughDiffuse) {
            // EON's roughness is 0.4 x the material's, fading to Lambert as the lamp's Source Radius reaches 20 cm.
            ExprId r = f.mul(t.f(kEonRoughnessScale), lightRoughness);
            if (light.sourceRadius != kInvalid)
                r = f.mul(r, t.saturate(t.oneMinus(f.mul(light.sourceRadius, t.f(1 / kEonSizeLimit)))));
            diffuseBrdf = f.mul(lightLambert, roughDiffuseFactor(f, t, lightAlbedo, r, lightNormal, lightView, light.direction));
        }
        accumulate(directDiffuse, diffuseSum, f.mul(f.mul(irradiance, diffuseBrdf), oneMinusF));
        accumulate(directSpecular, specularSum, f.mul(f.mul(irradiance, brdfGgx(t, lightSurface, light.direction)), specularWeight));
        if (subsurface != kInvalid) {
            const ExprId wrap = t.saturate(f.div(f.add(f.neg(t.dot(lightNormal, light.direction)), t.f(0.5f)), t.f(2.25f)));
            const ExprId scatter = dGgx(t, t.f(0.6f), t.saturate(f.neg(t.dot(lightView, light.direction))));
            accumulate(directDiffuse, diffuseSum, f.mul(f.mul(light.color, f.mul(wrap, scatter)), subsurface));
        }
        if (coated) {
            // PhysicalLightingModel.direct: BRDF_GGX on the clearcoat normal, with its own irradiance.
            const ExprId ccIrradiance = f.mul(t.saturate(t.dot(lightCoatNormal, light.direction)), light.color);
            accumulate(clearcoatSpecularDirect, coatSum, f.mul(ccIrradiance, brdfGgx(t, lightCoat, light.direction)));
        }
        };
        // A setupLightingModel override's direct term (PRD-1008): three calls model.direct per light with that light's
        // direction and colour; the hook's graphs lower once per light with them as inputs.
        const auto hooked = [&](const Incoming& light) {
            if (!lightHook) return shade(light);
            slots.input("tnLightDirection", light.direction);
            slots.input("tnLightColor", light.color);
            Incoming incoming = light;
            incoming.color = slotValue(f, slots, hook.directLightColorNode, Type::vec(3), light.color);
            shade(incoming);
            if (hook.directDiffuseNode)
                accumulate(directDiffuse, diffuseSum, slotValue(f, slots, hook.directDiffuseNode, Type::vec(3), kInvalid));
            if (hook.directSpecularNode)
                accumulate(directSpecular, specularSum, slotValue(f, slots, hook.directSpecularNode, Type::vec(3), kInvalid));
        };
        emitDirectLight(f, t, lights.kinds[i], i, fragmentView, positionWorld, lightNormal, lightNormWorld,
                        vsmPixelX, vsmPixelY, vsmPlane, variant.leafReceiver, variant.roughDiffuse, canSkipBackface,
                        lightHook, hooked);
    }
    if (lightHook) {
        slots.input("tnLightDirection", std::nullopt);
        slots.input("tnLightColor", std::nullopt);
    }
    if (branches) {
        directDiffuse = f.load(diffuseSum);
        directSpecular = f.load(specularSum);
        if (coated) clearcoatSpecularDirect = f.load(coatSum);
        if (sheened) sheenSpecularDirect = f.load(sheenSum);
    }

    // Hemisphere and ambient irradiance, then PhysicalLightingModel.indirectDiffuse (r187 :786-798): energy
    // reflected by the specular lobe is not available to the diffuse layer.
    const ExprId hemiWeight = f.add(f.mul(t.dot(normalWorld, f.call("normalize", {f.uniform("hemisphereDirection", Type::vec(3))})), t.f(0.5f)), t.f(0.5f));
    const ExprId hemisphere = f.call("mix", {f.uniform("hemisphereGround", Type::vec(3)), f.uniform("hemisphereSky", Type::vec(3)), hemiWeight});
    const ExprId indirectIrradiance = f.add(hemisphere, f.uniform("ambient", Type::vec(3)));
    ExprId indirectDiffuse = f.mul(f.mul(indirectIrradiance, brdfLambert), energyLoss);
    if (sheened) {
        // PhysicalLightingModel.indirectDiffuse :800-808: the sheen's share of the irradiance, and the diffuse it leaves.
        sheenSpecularIndirect = f.mul(f.mul(indirectIrradiance, sheen), f.mul(sheenAlbedo, t.f(1 / kPi)));
        indirectDiffuse = f.mul(indirectDiffuse, sheenKept(sheenAlbedo));
    }

    // EnvironmentNode: IBL irradiance (normalWorld at level 1, which roughnessToMip turns into the
    // last mip) and radiance (the roughness-mixed reflection at level = roughness), then
    // PhysicalLightingModel.indirect. r187's PMREM is a cube texture (EnvironmentNode.js:104-118),
    // so it is sampled as one; the render-target Y flip is gone with the cubeUV atlas.
    ExprId environmentDiffuse = kInvalid, environmentSpecular = kInvalid;
    // PhysicalLightingModel.indirectSpecular :825-835 and :882-889: the environment's irradiance (radiometric, E) feeds
    // the sheen, and the environment's specular and diffuse keep what the sheen leaves.
    const auto sheenEnvironment = [&](ExprId iblIrradiance) {
        if (!sheened) return;
        sheenSpecularIndirect = f.add(sheenSpecularIndirect, f.mul(f.mul(iblIrradiance, sheen), f.mul(sheenAlbedo, t.f(1 / kPi))));
        environmentSpecular = f.mul(environmentSpecular, sheenKept(sheenAlbedo));
        environmentDiffuse = f.mul(environmentDiffuse, sheenKept(sheenAlbedo));
    };
    if (variant.environment) {
        const uint32_t env = f.textureCube("env");
        const ExprId envIntensity = f.uniform("envMapIntensity", Type::f32());
        auto rotated = [&](ExprId v) {
            // PMREMNode.setup: materialEnvRotation turns the sample direction (:336); the x negation
            // for WebGPU's cube face order is pmremSample's.
            return f.swizzle(f.mul(f.uniform("envRotation", Type::mat(4, 4)), f.construct(Type::vec(4), {v, t.f(0)})), "xyz");
        };
        // material.irradianceNode replaces the environment's diffuse irradiance (the PMREM level-1 sample, whose
        // blur leaks a bright horizon into a surface that faces down) with the author's own, already cosine-weighted.
        const ExprId iblIrradiance = variant.nodes.irradianceNode
            ? f.mul(slotValue(f, slots, variant.nodes.irradianceNode, Type::vec(3), kInvalid), t.f(kPi))
            : f.mul(f.mul(pmremSample(f, env, rotated(normalWorld), t.f(1), "envMap"), t.f(kPi)), envIntensity);
        ExprId reflectVec = f.call("reflect", {f.neg(positionViewDirection), radianceNormal});
        reflectVec = f.call("normalize", {f.call("mix", {reflectVec, radianceNormal, f.mul(f.mul(t.pow2(roughness), roughness), roughness)})});
        reflectVec = transformDirection(f, f.uniform("cameraWorldMatrix", Type::mat(4, 4)), reflectVec);
        const ExprId radiance = f.mul(pmremSample(f, env, rotated(reflectVec), roughness, "envMap"), envIntensity);
        const ExprId single = f.call("mix", {dielectric.single, metallic.single, metalness});
        const ExprId multi = f.call("mix", {dielectric.multi, metallic.multi, metalness});
        const ExprId cosineWeightedIrradiance = f.mul(iblIrradiance, t.f(1 / kPi));
        environmentSpecular = f.add(f.mul(radiance, single), f.mul(multi, cosineWeightedIrradiance));
        environmentDiffuse = f.mul(f.mul(diffuseContribution, energyLoss), cosineWeightedIrradiance);
        sheenEnvironment(iblIrradiance);
        if (coated) {
            // EnvironmentNode's clearcoatRadiance (the radiance context of clearcoatRoughness and the
            // clearcoat normal), then PhysicalLightingModel.indirectSpecular's EnvironmentBRDF.
            ExprId ccReflect = f.call("reflect", {f.neg(positionViewDirection), clearcoatNormalView});
            ccReflect = f.call("normalize", {f.call("mix", {ccReflect, clearcoatNormalView,
                                                            f.mul(f.mul(t.pow2(coat.roughness), coat.roughness), coat.roughness)})});
            ccReflect = transformDirection(f, f.uniform("cameraWorldMatrix", Type::mat(4, 4)), ccReflect);
            const ExprId clearcoatRadiance = f.mul(pmremSample(f, env, rotated(ccReflect), coat.roughness, "envMap"), envIntensity);
            const ExprId fab = dfgLut(t, coat, t.saturate(t.dot(clearcoatNormalView, positionViewDirection)));
            const ExprId clearcoatEnv = f.add(f.mul(coat.f0, f.swizzle(fab, "x")), f.mul(coat.f90, f.swizzle(fab, "y")));
            clearcoatSpecularIndirect = f.mul(clearcoatRadiance, clearcoatEnv);
        }
    }
    // MaterialNode.envNode with no environment map: the author's node is the radiance itself, and its irradiance is
    // that radiance times pi (EnvironmentNode.js:90-107 with a plain env node, whose roughness context it ignores),
    // so the cosine-weighted irradiance is the radiance. The Strata ocean's sky reflection comes from here; without
    // it the water has no indirect light at all and renders black.
    else if (variant.nodes.envNode) {
        const ExprId radiance = f.mul(slotValue(f, slots, variant.nodes.envNode, Type::vec(3), kInvalid),
                                      f.uniform("envMapIntensity", Type::f32()));
        const ExprId single = f.call("mix", {dielectric.single, metallic.single, metalness});
        const ExprId multi = f.call("mix", {dielectric.multi, metallic.multi, metalness});
        environmentSpecular = f.add(f.mul(radiance, single), f.mul(multi, radiance));
        environmentDiffuse = f.mul(f.mul(diffuseContribution, energyLoss), radiance);
        sheenEnvironment(f.mul(radiance, t.f(kPi)));
    }

    // No environment: irradianceNode is still the material's indirect diffuse, as an IrradianceNode adds to the
    // irradiance with no environment present (PhysicalLightingModel.indirectDiffuse, Lambert). A baked GI cache in a
    // room with no sky otherwise vanishes.
    if (!variant.environment && variant.nodes.irradianceNode) {
        const ExprId nodeIrradiance = slotValue(f, slots, variant.nodes.irradianceNode, Type::vec(3), kInvalid);
        environmentDiffuse = f.mul(diffuseContribution, nodeIrradiance);
        if (sheened) {
            // indirectDiffuse :800-808 with the node's irradiance (E / pi, so the sheen's 1 / pi cancels).
            sheenSpecularIndirect = f.add(sheenSpecularIndirect, f.mul(f.mul(nodeIrradiance, sheen), sheenAlbedo));
            environmentDiffuse = f.mul(environmentDiffuse, sheenKept(sheenAlbedo));
        }
    }

    // MaterialNode.EMISSIVE: emissive * emissiveIntensity (the uniform), times the emissiveMap texel.
    ExprId emissiveFactor = variant.nodes.emissiveNode ? kInvalid : f.uniform("emissive", Type::vec(3));
    if (emissiveFactor != kInvalid && variant.reads(kEmissiveMap))
        emissiveFactor = f.mul(emissiveFactor, f.swizzle(pbrTexel(f, variant, kEmissiveMap), "xyz"));
    const ExprId emissive = slotValue(f, slots, variant.nodes.emissiveNode, Type::vec(3), emissiveFactor);
    // LightsNode: (directDiffuse + indirectDiffuse) + (directSpecular + indirectSpecular),
    // then NodeMaterial adds emissive. Do not regroup the f32 sum by light source.
    ExprId totalIndirectDiffuse = environmentDiffuse == kInvalid ? indirectDiffuse : f.add(indirectDiffuse, environmentDiffuse);
    if (variant.reads(kAoMap) || variant.nodes.aoNode) {
        // MaterialNode.AO (the aoMap, times material.aoNode as NodeMaterial.setupAmbientOcclusion has it), then
        // PhysicalLightingModel.ambientOcclusion: indirect diffuse times the occlusion, indirect specular times
        // its roughness-shaped specular occlusion. Direct light never sees it.
        ExprId ao = t.f(1);
        if (variant.reads(kAoMap))
            ao = f.add(f.mul(f.sub(f.swizzle(pbrTexel(f, variant, kAoMap), "x"), t.f(1)), f.uniform("aoMapIntensity", Type::f32())), t.f(1));
        if (variant.nodes.aoNode) ao = f.mul(ao, slotValue(f, slots, variant.nodes.aoNode, Type::f32(), kInvalid));
        totalIndirectDiffuse = f.mul(totalIndirectDiffuse, ao);
        if (clearcoatSpecularIndirect != kInvalid) clearcoatSpecularIndirect = f.mul(clearcoatSpecularIndirect, ao);
        if (sheened) sheenSpecularIndirect = f.mul(sheenSpecularIndirect, ao);
        if (environmentSpecular != kInvalid) {
            const ExprId dotNV = t.saturate(t.dot(n, positionViewDirection));
            const ExprId aoExp = f.call("exp2", {f.neg(t.oneMinus(f.mul(roughness, t.f(-16))))});
            const ExprId specularOcclusion = t.saturate(f.sub(ao, t.oneMinus(f.call("pow", {f.add(dotNV, ao), aoExp}))));
            environmentSpecular = f.mul(environmentSpecular, specularOcclusion);
        }
    }
    const ExprId totalSpecular = environmentSpecular == kInvalid ? directSpecular : f.add(directSpecular, environmentSpecular);
    ExprId outgoingLight = f.add(f.add(directDiffuse, totalIndirectDiffuse), totalSpecular);
    if (coated) {
        // PhysicalLightingModel.finish: the base layer through (1 - clearcoat * Fcc), plus the clearcoat's
        // direct and indirect specular scaled by clearcoat; emissive is added after, as NodeMaterial does.
        const ExprId dotNVcc = t.saturate(t.dot(clearcoatNormalView, positionViewDirection));
        const ExprId Fcc = fSchlick(t, coat.f0, coat.f90, dotNVcc);
        const ExprId ccSpecular = clearcoatSpecularIndirect == kInvalid ? clearcoatSpecularDirect
                                                                         : f.add(clearcoatSpecularDirect, clearcoatSpecularIndirect);
        outgoingLight = f.add(f.mul(outgoingLight, t.oneMinus(f.mul(clearcoat, Fcc))), f.mul(ccSpecular, clearcoat));
    }
    // PhysicalLightingModel.finish :957-963: the sheen's direct and indirect light over the (coated) base.
    if (sheened) outgoingLight = f.add(outgoingLight, f.add(sheenSpecularDirect, sheenSpecularIndirect));
    const ExprId outgoing = f.add(outgoingLight, emissive);
    const ExprId alpha = diffuseAlpha(f, slots, variant, diffuse, texel);
    // Linear HDR out: tone mapping and the output colour space belong to the output pass (output.h).
    out.albedo = diffuseColor;
    out.emissive = emissive;
    out.indirectDiffuse = totalIndirectDiffuse;
    out.normal = n;
    const ExprId finalAlpha = materialAlpha(f, alpha, variant.alphaHash, discardCutoff(f, slots, variant), variant.alphaTest);
    out.alpha = f.call("max", {finalAlpha, f.constant(0.0f)});
    f.output("color", materialOutput(f, variant, outgoing, finalAlpha));
    outputDepthNode(f, slots, variant);
    lowerMrtOutputs(out, slots, variant);
    linkNodeVaryings(out, variant, local.position, local.normal);
    for (const Program* stage : {&out.vertex, &out.fragment}) {
        for (const Diagnostic& d : stage->diagnostics()) {
            out.diagnostics.push_back(d.code + " " + d.node + ": " + d.reason + " (" + d.file + ":" + std::to_string(d.line) + ")");
        }
    }
    return out;
}

std::string probeStorageName(std::string_view name) {
    auto letter = [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; };
    if (name.empty() || !letter(name.front()) || !std::all_of(name.begin(), name.end(), [&](char c) {
            return letter(c) || (c >= '0' && c <= '9'); }))
        throw std::invalid_argument("TN_PROBES_BINDING: expected shader identifier");
    return "probe_" + std::string(name);
}

graph::Node probeSample(const probes::ProbePlacement& placement, const std::string& name,
                        graph::Node position, graph::Node normal) {
    namespace g = graph;
    if (!position) position = g::varying("positionWorld", Type::vec(3));
    if (!normal) normal = g::normalize(g::swizzle(g::mul(
        g::vec4({g::normalize(g::varying("normalView", Type::vec(3))), g::float_(0)}),
        g::uniform("viewMatrix", Type::mat(4, 4))), "xyz"));
    auto vector = [](const double* v) { return g::vec3({g::float_(v[0]), g::float_(v[1]), g::float_(v[2])}); };
    const auto local = g::clamp(g::div(g::sub(position, vector(placement.boundsMin)), vector(placement.boundsSize)),
                               g::vec3({g::float_(0)}), g::vec3({g::float_(1)}));
    const auto& r = placement.resolution;
    const auto atlasX = g::div(g::add(g::mul(g::swizzle(local, "x"), g::float_(r[0] - 1)), g::float_(0.5)), g::float_(r[0]));
    const auto atlasY = g::div(g::add(g::mul(g::swizzle(local, "y"), g::float_(r[1] - 1)), g::float_(0.5)), g::float_(r[1]));
    std::array<g::Node, 7> packed;
    for (uint32_t sub = 0; sub < 7; ++sub) {
        const auto atlasZ = g::div(g::add(g::mul(g::swizzle(local, "z"), g::float_(r[2] - 1)),
                                         g::float_(1.5 + sub * placement.paddedSlices)), g::float_(placement.atlasDepth));
        packed[sub] = g::texture(probeStorageName(name), g::vec3({atlasX, atlasY, atlasZ}));
    }
    std::array<g::Node,9> coefficients;
    constexpr const char* lanes[] = {"x","y","z","w"};
    for (uint32_t i=0; i<9; ++i) {
        auto channel = [&](uint32_t c) { const auto flat=i*3+c; return g::swizzle(packed[flat/4], lanes[flat%4]); };
        coefficients[i] = g::vec3({channel(0),channel(1),channel(2)});
    }
    const auto n = g::normalize(normal), x=g::swizzle(n,"x"), y=g::swizzle(n,"y"), z=g::swizzle(n,"z");
    auto irradiance = g::mul(coefficients[0],g::float_(0.886227));
    auto weighted = [&](uint32_t i, g::Node direction, double factor) {
        return g::mul(g::mul(coefficients[i],direction),g::float_(factor));
    };
    const std::array<g::Node,8> terms = {
        weighted(1,y,1.023328), weighted(2,z,1.023328), weighted(3,x,1.023328),
        weighted(4,g::mul(x,y),0.858086), weighted(5,g::mul(y,z),0.858086),
        g::mul(coefficients[6],g::sub(g::mul(g::mul(z,z),g::float_(0.743125)),g::float_(0.247708))),
        weighted(7,g::mul(x,z),0.858086), weighted(8,g::sub(g::mul(x,x),g::mul(y,y)),0.429043)};
    for (const auto& term : terms) irradiance=g::add(irradiance,term);
    return g::max(irradiance,g::vec3({g::float_(0)}));
}

StandardPrograms buildStandard(const StandardMaterial& material, const VertexVariant& variant, const LightLayout& lights) {
    return buildStandardProgram(material, false, variant, lights);
}
StandardPrograms buildPhysical(const StandardMaterial& material, const VertexVariant& variant, const LightLayout& lights) {
    return buildStandardProgram(material, true, variant, lights);
}

namespace {

// The PhongLightingModel chain shared by MeshLambertNodeMaterial (specular off) and
// MeshPhongNodeMaterial (Blinn-Phong specular): direct and indirect Lambert diffuse from the same
// one directional, one hemisphere and one ambient light the standard program reads.
StandardPrograms buildLit(bool phong, const VertexVariant& variant, const LightLayout& lights) {
    StandardPrograms out;
    Program& v = out.vertex;
    const ExprId model = v.uniform("modelMatrix", Type::mat(4, 4));
    const ExprId view = v.uniform("viewMatrix", Type::mat(4, 4));
    const ExprId normalMatrix = v.uniform("normalMatrix", Type::mat(3, 3));
    const LocalVertex local = localVertex(v, variant, true);
    const ExprId position = local.position, normal = local.normal;
    const ExprId positionView = v.mul(view, v.mul(model, position));
    v.output("position", clipPosition(v, variant, local, v.mul(v.uniform("projectionMatrix", Type::mat(4, 4)), positionView)));
    // transformNormalToView: normalize(view * vec4(modelNormalMatrix * normal, 0)), normalized per
    // vertex before it is interpolated (v_normalViewGeometry); normalMatrix is that product.
    v.output("normalView", v.call("normalize", {v.mul(normalMatrix, variant.backSide ? v.neg(normal) : normal)}));
    v.output("positionView", v.swizzle(positionView, "xyz"));
    // positionWorld, before instanceColor: varyings take locations in creation order in both stages.
    if (lights.shadowed()) v.output("positionWorld", v.swizzle(v.mul(model, position), "xyz"));
    outputInstanceColor(v, local);
    outputMapUv(v, local);

    Program& f = out.fragment;
    Tsl t{f};
    ExprId n = facedNormal(f, variant, f.call("normalize", {f.varying("normalView", Type::vec(3))}));
    const ExprId positionViewDirection = f.call("normalize", {f.neg(f.varying("positionView", Type::vec(3)))});
    const ExprId positionWorld = lights.shadowed() ? f.varying("positionWorld", Type::vec(3)) : kInvalid;
    if (variant.normalMap) n = perturbedNormal(f, variant, n);
    // normalWorld = normalView.transformNormalByInverseViewMatrix(cameraViewMatrix), in the fragment:
    // normalize((vec4(normalView, 0) * viewMatrix).xyz).
    const ExprId normalWorld = f.call("normalize", {f.swizzle(f.mul(f.construct(Type::vec(4), {n, f.constant(0.0f)}),
                                                                     f.uniform("viewMatrix", Type::mat(4, 4))), "xyz")});
    graph::Lowering slots = slotLowering(f, variant, n);
    nodeDiffuseColor(f, slots, variant);
    discardMasked(f, slots, variant);
    const ExprId diffuse = slotValue(f, slots, variant.nodes.colorNode, Type::vec(4), f.uniform("diffuse", Type::vec(4)));
    const ExprId texel = variant.nodes.colorNode ? kInvalid : mapTexel(f, variant);
    ExprId diffuseColor = materialColor(f, variant, diffuse);
    if (texel != kInvalid) diffuseColor = f.mul(diffuseColor, f.swizzle(texel, "xyz"));

    // PhongLightingModel.direct for each light, in three's order: BRDF_Lambert, and with phong the
    // Blinn-Phong specular (shininess clamped to 1e-4, the material's specular colour).
    const ExprId brdfLambert = f.mul(diffuseColor, t.f(1 / kPi));
    const ExprId fragmentView = f.varying("positionView", Type::vec(3));
    const ExprId shininess = phong ? f.call("max", {f.uniform("shininess", Type::f32()), t.f(1e-4f)}) : kInvalid;
    ExprId directDiffuse = f.construct(Type::vec(3), {t.f(0)}), directSpecular = directDiffuse;
    // As in buildStandardProgram: lamps and directional lights skip shadows and direct BRDF outside reach or N.L <= 0,
    // and shared reads plus VSM screen derivatives are evaluated once before the first branch.
    bool branches = false;
    bool hasVsm = false;
    for (std::size_t i = 0; i < lights.kinds.size(); ++i) {
        const char k = lights.kinds[i];
        branches = branches || lightBranches(k, true);
        hasVsm = hasVsm || (k != LightLayout::kExcluded && k >= '1' && k <= '@');
    }
    const auto held = [&](ExprId value) {
        return branches && value != kInvalid ? f.load(f.var(f.expr(value).type, value)) : value;
    };
    const ExprId lightNormal = held(n), lightView = held(positionViewDirection), lightLambert = held(brdfLambert);
    const ExprId lightNormWorld = held(normalWorld);
    const ExprId vsmPixelX = hasVsm ? f.load(f.var(Type::vec(3), f.call("dFdx", {positionWorld}))) : kInvalid;
    const ExprId vsmPixelY = hasVsm ? f.load(f.var(Type::vec(3), f.call("dFdy", {positionWorld}))) : kInvalid;
    const ExprId vsmPlane = hasVsm ? f.load(f.var(Type::vec(3), f.call("cross", {vsmPixelX, vsmPixelY}))) : kInvalid;
    const VarId diffuseSum = branches ? f.var(Type::vec(3), directDiffuse) : VarId{};
    const VarId specularSum = branches && phong ? f.var(Type::vec(3), directSpecular) : VarId{};
    const auto accumulate = [&](ExprId& sum, VarId var, ExprId term) {
        if (branches) f.assign(var, f.add(f.load(var), term));
        else sum = f.add(sum, term);
    };
    for (std::size_t i = 0; i < lights.kinds.size(); ++i) {
        if (lights.kinds[i] == LightLayout::kExcluded) continue;  // not in the material's lightsNode
        const auto shade = [&](const Incoming& light) {
            const ExprId irradiance = f.mul(t.saturate(t.dot(lightNormal, light.direction)), light.color);
            accumulate(directDiffuse, diffuseSum, f.mul(irradiance, lightLambert));
            if (phong)
                accumulate(directSpecular, specularSum, f.mul(irradiance, brdfBlinnPhong(t, lightNormal, lightView, light.direction,
                                                                                       f.uniform("specular", Type::vec(3)), shininess)));
        };
        emitDirectLight(f, t, lights.kinds[i], i, fragmentView, positionWorld, lightNormal, lightNormWorld,
                        vsmPixelX, vsmPixelY, vsmPlane, variant.leafReceiver, false, true, false, shade);
    }
    if (branches) {
        directDiffuse = f.load(diffuseSum);
        if (phong) directSpecular = f.load(specularSum);
    }

    // Hemisphere and ambient irradiance, then PhongLightingModel.indirect diffuse.
    const ExprId hemiWeight = f.add(f.mul(t.dot(normalWorld, f.call("normalize", {f.uniform("hemisphereDirection", Type::vec(3))})), t.f(0.5f)), t.f(0.5f));
    const ExprId hemisphere = f.call("mix", {f.uniform("hemisphereGround", Type::vec(3)), f.uniform("hemisphereSky", Type::vec(3)), hemiWeight});
    const ExprId indirectIrradiance = f.add(hemisphere, f.uniform("ambient", Type::vec(3)));
    const ExprId indirectDiffuse = f.mul(indirectIrradiance, brdfLambert);

    ExprId lighting = f.add(directDiffuse, indirectDiffuse);
    if (phong) lighting = f.add(lighting, directSpecular);
    const ExprId emissive = slotValue(f, slots, variant.nodes.emissiveNode, Type::vec(3), variant.nodes.emissiveNode ? kInvalid : f.uniform("emissive", Type::vec(3)));
    const ExprId outgoing = f.add(lighting, emissive);
    const ExprId alpha = diffuseAlpha(f, slots, variant, diffuse, texel);
    // Linear HDR out: tone mapping and the output colour space belong to the output pass (output.h).
    out.albedo = diffuseColor;
    out.emissive = emissive;
    out.indirectDiffuse = indirectDiffuse;
    const ExprId finalAlpha = materialAlpha(f, alpha, variant.alphaHash, discardCutoff(f, slots, variant), variant.alphaTest);
    out.alpha = f.call("max", {finalAlpha, f.constant(0.0f)});
    f.output("color", materialOutput(f, variant, outgoing, finalAlpha));
    outputDepthNode(f, slots, variant);
    lowerMrtOutputs(out, slots, variant);
    linkNodeVaryings(out, variant, local.position, local.normal);
    for (const Program* stage : {&out.vertex, &out.fragment}) {
        for (const Diagnostic& d : stage->diagnostics()) {
            out.diagnostics.push_back(d.code + " " + d.node + ": " + d.reason + " (" + d.file + ":" + std::to_string(d.line) + ")");
        }
    }
    return out;
}

}  // namespace

StandardPrograms buildLambert(const VertexVariant& variant, const LightLayout& lights) { return buildLit(false, variant, lights); }
StandardPrograms buildPhong(const VertexVariant& variant, const LightLayout& lights) { return buildLit(true, variant, lights); }

StandardPrograms buildBasic(const VertexVariant& variant) {
    StandardPrograms out;
    Program& v = out.vertex;
    // A graph that reads normalView (normalWorld) gets the lit materials' normal: instanced, skinned
    // and morphed by localVertex, then written as the normalView varying. normalWorldGeometry needs
    // the same local normal, without normalView.
    const auto reads = [&variant](std::string_view varying) {
        std::unordered_set<const graph::NodeData*> seen;
        const std::function<bool(const graph::Node&)> visit = [&](const graph::Node& n) {
            if (!n || !seen.insert(n.get()).second) return false;
            if (n->kind == graph::Kind::Varying && n->args.empty() && n->name == varying) return true;
            for (const auto* list : {&n->args, &n->body, &n->otherwise})
                for (const auto& child : *list) if (visit(child)) return true;
            return false;
        };
        bool found = false;
        variant.nodes.forEachGraph([&](const graph::Node& n) { found = found || visit(n); });
        return found;
    };
    const bool needsNormal = reads("normalView");
    const LocalVertex local = localVertex(v, variant, needsNormal || reads("normalWorldGeometry"));
    const ExprId worldPosition = v.mul(v.uniform("modelMatrix", Type::mat(4, 4)), local.position);
    const ExprId viewPosition = v.mul(v.uniform("viewMatrix", Type::mat(4, 4)), worldPosition);
    ExprId clip = v.mul(v.uniform("projectionMatrix", Type::mat(4, 4)), viewPosition);
    if (variant.background) {
        // Background.js sphere(1,32,32): orthographic scaling is supplied by RenderDatabase.
        // Model translation cancels camera translation; force z=w, and no depth test/write.
        clip = v.construct(Type::vec(4), {v.swizzle(clip, "xy"), v.swizzle(clip, "w"), v.swizzle(clip, "w")});
    }
    if (!variant.vsmBatched) v.output("position", clipPosition(v, variant, local, clip));
    if (needsNormal)
        v.output("normalView", v.call("normalize", {v.mul(v.uniform("normalMatrix", Type::mat(3, 3)),
                                                         variant.backSide ? v.neg(local.normal) : local.normal)}));
    if (variant.fog) v.output("positionView", v.swizzle(viewPosition, "xyz"));
    if (variant.background) {
        const ExprId normalView = v.call("normalize", {v.mul(v.uniform("normalMatrix", Type::mat(3, 3)), v.attribute("normal", Type::vec(3)))});
        const ExprId normalWorld = v.call("normalize", {v.swizzle(v.mul(v.construct(Type::vec(4), {normalView, v.constant(0.0f)}),
            v.uniform("viewMatrix", Type::mat(4, 4))), "xyz")});
        v.output("backgroundDirection", normalWorld);
    }
    outputInstanceColor(v, local);
    if (!variant.background) outputMapUv(v, local);
    Program& f = out.fragment;
    if (variant.vsmBatched) applyVsmBatchedClip(v, f, variant, local, worldPosition);
    if (variant.nodes.fragmentNode) {
        tsl::Build scope(f);
        // Three.js converts the fragment expression to the attachment type before writing its color.
        graph::Lowering slots = slotLowering(f, variant, kInvalid);
        nodeDiffuseColor(f, slots, variant);
        ExprId color = slots.lower(variant.nodes.fragmentNode);
        if (color != kInvalid && f.expr(color).type != Type::vec(4))
            color = nodeType(f, color, Type::vec(4));
        f.output("color", color);
        outputDepthNode(f, slots, variant);  // rain's coast quad writes the coast's depth, so drops hide behind it
        lowerMrtOutputs(out, slots, variant);
        linkNodeVaryings(out, variant, local.position, local.normal);
        return out;
    }

    // MeshBasicNodeMaterial.setupNormal: negateOnBackSide(normalViewGeometry); a normalNode is not read.
    const ExprId normalView = needsNormal ? facedNormal(f, variant, f.call("normalize", {f.varying("normalView", Type::vec(3))})) : kInvalid;
    graph::Lowering slots = slotLowering(f, variant, normalView);
    nodeDiffuseColor(f, slots, variant);
    discardMasked(f, slots, variant);
    const ExprId diffuse = slotValue(f, slots, variant.nodes.colorNode, Type::vec(4), f.uniform("diffuse", Type::vec(4)));
    ExprId texel = kInvalid;
    if (variant.background && !variant.nodes.colorNode) {
        const ExprId normal = f.call("normalize", {f.varying("backgroundDirection", Type::vec(3))});
        const ExprId direction = f.swizzle(f.mul(f.uniform("backgroundRotation", Type::mat(4, 4)),
            f.construct(Type::vec(4), {normal, f.constant(0.0f)})), "xyz");
        // CubeTextureNode.setupUV flips x for the WebGPU coordinate system.
        const ExprId cubeDirection = f.construct(Type::vec(3), {f.neg(f.swizzle(direction, "x")), f.swizzle(direction, "yz")});
        texel = f.sampleLevel(f.textureCube("map"), cubeDirection, f.constant(0.0f));
    } else if (!variant.nodes.colorNode) texel = mapTexel(f, variant);
    ExprId diffuseColor = materialColor(f, variant, diffuse);
    if (variant.background && variant.nodes.colorNode)
        diffuseColor = f.mul(diffuseColor, f.swizzle(f.uniform("diffuse", Type::vec(4)), "xyz"));

    if (texel != kInvalid) diffuseColor = f.mul(diffuseColor, f.swizzle(texel, "xyz"));
    const ExprId alpha = diffuseAlpha(f, slots, variant, diffuse, texel);
    const ExprId outgoing = variant.nodes.emissiveNode ? f.add(diffuseColor, slotValue(f, slots, variant.nodes.emissiveNode, Type::vec(3), kInvalid)) : diffuseColor;
    // Background.js writes opaque output regardless of the source texture's alpha.
    const ExprId finalAlpha = variant.background ? f.constant(1.0f) : materialAlpha(f, alpha, variant.alphaHash, discardCutoff(f, slots, variant), variant.alphaTest);
    out.alpha = variant.background ? f.constant(1.0f) : f.call("max", {finalAlpha, f.constant(0.0f)});
    f.output("color", materialOutput(f, variant, outgoing, finalAlpha));
    outputDepthNode(f, slots, variant);
    lowerMrtOutputs(out, slots, variant);
    linkNodeVaryings(out, variant, local.position, local.normal);
    return out;
}

StandardPrograms buildDepth(const VertexVariant& variant) {
    StandardPrograms out;
    Program& v = out.vertex;
    const LocalVertex local = localVertex(v, variant, false);
    const ExprId world = v.mul(v.uniform("modelMatrix", Type::mat(4, 4)), local.position);
    const ExprId view = v.mul(v.uniform("viewMatrix", Type::mat(4, 4)), world);
    Program& f = out.fragment;
    if (variant.vsmBatched) applyVsmBatchedClip(v, f, variant, local, world);
    else v.output("position", clipPosition(v, variant, local, v.mul(v.uniform("projectionMatrix", Type::mat(4, 4)), view)));
    outputMapUv(v, local);
    if (variant.vsmDiscards()) vsmPageDiscard(f);
    const ExprId texel = mapTexel(f, variant);
    const ExprId opacity = f.swizzle(f.uniform("diffuse", Type::vec(4)), "w");
    materialAlpha(f, texel == kInvalid ? opacity : f.mul(opacity, f.swizzle(texel, "w")), variant.alphaHash, kInvalid, variant.alphaTest);
    f.output("fragDepth", f.swizzle(f.builtin("position"), "z"));
    linkNodeVaryings(out, variant, local.position, local.normal);
    return out;
}

StandardPrograms buildVsmBatchedDepth(const VertexVariant& variant) {
    StandardPrograms out;
    Program& v = out.vertex;
    const LocalVertex local = localVertex(v, variant, false);
    const ExprId world = v.mul(v.uniform("modelMatrix", Type::mat(4, 4)), local.position);
    Program& f = out.fragment;
    applyVsmBatchedClip(v, f, variant, local, world);
    if (variant.vsmDiscards()) vsmPageDiscard(f);
    out.vertex.linkVaryings(out.fragment);
    return out;
}

ExprId localPosition(Program& v, const VertexVariant& variant) { return localVertex(v, variant, false).position; }

StandardPrograms buildMaskedDepth(const VertexVariant& variant) {
    StandardPrograms out = buildBasic(variant);
    out.fragment = Program{Stage::Fragment};
    Program& f = out.fragment;
    if (variant.vsmDiscards()) vsmPageDiscard(f);
    graph::Lowering slots = slotLowering(f, variant, kInvalid);
    nodeDiffuseColor(f, slots, variant);
    discardMasked(f, slots, variant);  // the caller put the shadow mask (maskShadowNode || maskNode) in maskNode
    const ExprId texel = mapTexel(f, variant);
    ExprId alpha = f.swizzle(f.uniform("diffuse", Type::vec(4)), "w");
    if (texel != kInvalid) alpha = f.mul(alpha, f.swizzle(texel, "w"));
    // three r187 Renderer._getShadowNodes: the shadow alpha is map.a times colorNode.a.
    if (variant.nodes.colorNode)
        alpha = f.mul(alpha, f.swizzle(slotValue(f, slots, variant.nodes.colorNode, Type::vec(4), kInvalid), "w"));
    // The stage needs an output; a depth-only pipeline has no colour target, so it is never written.
    f.output("color", f.construct(Type::vec(4), {f.constant(0.0f), f.constant(0.0f), f.constant(0.0f), materialAlpha(f, alpha, variant.alphaHash, alphaCutoff(f, slots, variant), variant.alphaTest)}));
    out.vertex.linkVaryings(out.fragment);
    return out;
}

StandardPrograms buildEquirectangularCube() {
    StandardPrograms out;
    Program& vertex = out.vertex;
    Program& fragment = out.fragment;
    const auto i = vertex.builtin("vertexIndex");
    const auto zero = vertex.construct(Type::u32(), {vertex.constant(int32_t(0))});
    const auto one = vertex.construct(Type::u32(), {vertex.constant(int32_t(1))});
    const auto x = vertex.select(vertex.equal(i, one), vertex.constant(3.0f), vertex.constant(-1.0f));
    const auto y = vertex.select(vertex.equal(i, zero), vertex.constant(3.0f), vertex.constant(-1.0f));
    const auto xy = vertex.construct(Type::vec(2), {x, y});
    vertex.output("position", vertex.construct(Type::vec(4), {xy, vertex.constant(0.0f), vertex.constant(1.0f)}));
    vertex.output("ndc", xy);
    const auto ndc = fragment.varying("ndc", Type::vec(2));
    const auto ray = fragment.construct(Type::vec(4), {fragment.neg(ndc), fragment.constant(-1.0f), fragment.constant(0.0f)});
    const auto direction = fragment.call("normalize", {fragment.swizzle(fragment.mul(
        fragment.uniform("cubeRotation", Type::mat(4, 4)), ray), "xyz")});
    const auto u = fragment.add(fragment.mul(fragment.call("atan2", {fragment.swizzle(direction, "z"), fragment.swizzle(direction, "x")}),
        fragment.constant(1.0f / (2 * 3.141592653589793f))), fragment.constant(0.5f));
    const auto v = fragment.add(fragment.mul(fragment.call("asin", {fragment.call("clamp", {fragment.swizzle(direction, "y"),
        fragment.constant(-1.0f), fragment.constant(1.0f)})}), fragment.constant(1.0f / 3.141592653589793f)), fragment.constant(0.5f));
    const auto sampled = fragment.sampleLevel(fragment.texture2d("map"), fragment.construct(Type::vec(2), {u, v}), fragment.constant(0.0f));
    fragment.output("color", fragment.construct(Type::vec(4), {fragment.swizzle(sampled, "xyz"), fragment.constant(1.0f)}));
    return out;

}

ExprId fogFactor(Program& f, uint8_t kind, ExprId viewZ, ExprId nearOrDensity, ExprId far) {
    if (kind == 1) return f.call("smoothstep", {nearOrDensity, far, viewZ});
    if (kind == 2) {
        const ExprId squared = f.mul(f.mul(f.mul(nearOrDensity, nearOrDensity), viewZ), viewZ);
        return f.sub(f.constant(1.0f), f.call("exp", {f.neg(squared)}));
    }
    return f.constant(0.0f);
}

// three@0.185.1 getAlphaHashThreshold: geometry-anchored noise at adjacent pixel scales.
static ExprId alphaHashThreshold(Program& f) {
    Tsl t{f};
    const ExprId position = f.varying("positionLocal", Type::vec(3));
    const auto hash2 = [&](ExprId x, ExprId y) {
        return f.call("fract", {f.mul(f.mul(t.f(1e4f), f.call("sin", {f.add(f.mul(t.f(17), x), f.mul(t.f(0.1f), y))})),
            f.add(t.f(0.1f), f.call("abs", {f.call("sin", {f.add(f.mul(t.f(13), y), x)})})))});
    };
    const auto hash3 = [&](ExprId scale) {
        const ExprId p = f.call("floor", {f.mul(scale, position)});
        return hash2(hash2(f.swizzle(p, "x"), f.swizzle(p, "y")), f.swizzle(p, "z"));
    };
    const ExprId derivative = f.call("max", {f.call("length", {f.call("dFdx", {position})}),
        f.call("length", {f.call("dFdy", {position})})});
    const ExprId logScale = f.call("log2", {f.div(t.f(1), f.mul(t.f(0.05f), f.call("max", {derivative, t.f(kEpsilon)})))});
    const ExprId low = hash3(f.call("exp2", {f.call("floor", {logScale})}));
    const ExprId high = hash3(f.call("exp2", {f.neg(f.call("floor", {f.neg(logScale)}))}));
    const ExprId factor = f.call("fract", {logScale});
    const ExprId x = f.add(f.mul(t.oneMinus(factor), low), f.mul(factor, high));
    const ExprId a = f.call("min", {factor, t.oneMinus(factor)});
    // Both select arms evaluate in WGSL; guard the unused CDF tail at an integer noise scale.
    const ExprId divisor = f.call("max", {f.mul(f.mul(t.f(2), a), t.oneMinus(a)), t.f(kEpsilon)});
    const ExprId c0 = f.div(t.pow2(x), divisor);
    const ExprId c1 = f.div(f.sub(x, f.mul(t.f(0.5f), a)), t.oneMinus(a));
    const ExprId c2 = t.oneMinus(f.div(t.pow2(t.oneMinus(x)), divisor));
    return f.call("clamp", {f.select(f.less(x, t.oneMinus(a)), f.select(f.less(x, a), c0, c1), c2), t.f(kEpsilon), t.f(1)});
}

ExprId materialAlpha(Program& f, ExprId alpha, bool alphaHash, ExprId cutoff, bool tested) {
    const ExprId alphaTest = f.uniform("alphaTest", Type::f32());  // always declared: the uniform layout follows creation order
    const ExprId no = f.constant(false);
    // alpha <= cutoff is !(cutoff < alpha). three's alphaTestNode tests always; the flat alphaTest only when > 0, which
    // the variant states (`tested`), so an opaque program has no discard to keep early depth testing off.
    const ExprId atOrBelow = f.select(f.less(cutoff == kInvalid ? alphaTest : cutoff, alpha), no, f.constant(true));
    if (cutoff != kInvalid || tested)
        f.If(cutoff == kInvalid ? f.select(f.less(f.constant(0.0f), alphaTest), atOrBelow, no) : atOrBelow, [&] { f.discard(); });
    if (alphaHash) {
        const ExprId threshold = alphaHashThreshold(f);
        f.If(f.less(alpha, threshold), [&] { f.discard(); });
    }
    return f.call("mix", {alpha, f.constant(1.0f), f.uniform("opaque", Type::f32())});
}

}  // namespace tn::engine::shader
