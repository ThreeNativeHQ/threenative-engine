#pragma once

#include <array>
#include <memory>
#include <string>
#include <vector>

#include "engine/shader/ir.h"
#include "engine/shader/output.h"
#include "engine/renderer/probes/schedule.h"
#include "engine/shader/position_node.h"

namespace tn::engine::shader {

std::string probeStorageName(std::string_view name);

/** ProbeVolume.sampleNode: padded atlas trilinear sampling followed by RGB L2 irradiance. */
graph::Node probeSample(const probes::ProbePlacement& placement, const std::string& name,
                        graph::Node position = {}, graph::Node normal = {});

/**
 * MeshStandardMaterial / MeshPhysicalMaterial as the native engine reads them (PRD-512). Every field
 * defaults to the three@0.185.1 constructor value. A physical feature the native engine has not
 * ported is refused by name, never drawn as a simpler shader (§9.3).
 */
struct StandardMaterial {
    std::array<float, 3> color{1, 1, 1};
    float opacity = 1;
    float alphaTest = 0;  // > 0: fragments with opacity <= alphaTest are discarded
    double maxPositionOffset = 0;  // Material::maxPositionOffset: how far a positionNode moves a vertex, 0 unknown
    bool alphaHash = false;
    bool alphaToCoverage = false;
    float roughness = 1;
    float metalness = 0;
    std::array<float, 3> emissive{0, 0, 0};
    float emissiveIntensity = 1;
    // MeshPhongMaterial.specular and .shininess; read by buildPhong. three's default is
    // Color(0x111111), which setHex converts from sRGB: SRGBToLinear(17/255) = 0.0056053916.
    std::array<float, 3> specular{0.0056053916f, 0.0056053916f, 0.0056053916f};
    float shininess = 30;
    // MeshPhysicalMaterial specular inputs, read by buildPhysical. Defaults match three's
    // MeshPhysicalMaterial: ior 1.5, specularIntensity 1, specularColor linear white.
    float ior = 1.5f;
    float specularIntensity = 1;
    std::array<float, 3> specularColor{1, 1, 1};
    /** material.subsurfaceColor on a Two Sided Foliage leaf (PRD-643); black when unset. */
    std::array<float, 3> subsurfaceColor{0, 0, 0};
    /** MeshStandardMaterial.envMapIntensity: scales the environment's radiance and irradiance. */
    float envMapIntensity = 1;
    // MeshPhysicalMaterial's clearcoat layer (PhysicalLightingModel's clearcoat), read by buildPhysical
    // when VertexVariant::clearcoat is set: three's useClearcoat, clearcoat > 0.
    float clearcoat = 0;
    float clearcoatRoughness = 0;
    /** MeshStandardMaterial.bumpScale: the bumpMap's height scale (three's BumpMapNode). */
    float bumpScale = 1;
    std::array<float, 2> clearcoatNormalScale{1, 1};
    // MeshPhysicalMaterial's sheen layer (PhysicalLightingModel's Charlie sheen, PRD-1011), read by buildPhysical when
    // VertexVariant::sheen is set (three's useSheen: sheen > 0): materialSheen = sheenColor * sheen, sheenRoughness.
    float sheen = 0;
    std::array<float, 3> sheenColor{0, 0, 0};
    float sheenRoughness = 1;
    // MeshPhysicalMaterial: any non-default value is a feature in use.
    float transmission = 0;
    float iridescence = 0;
    // MeshPhysicalMaterial's anisotropic GGX (three's useAnisotropy: anisotropy > 0): the vector is
    // anisotropy * (cos rotation, sin rotation), uniform anisotropyVector, and the anisotropyMap
    // (kAnisotropyMap) replaces its direction and strength when bound.
    float anisotropy = 0;
    float anisotropyRotation = 0;
    float dispersion = 0;
};

/**
 * Per-draw vertex variants (package VariantBits). `instanced`: three's instance() — the vertex reads
 * its instance matrix as four per-instance vec4 attributes (instanceMatrix0..3), transforms
 * positionLocal by it and normalLocal by its inverse transpose. `instanceColor`: the per-instance
 * colour (attribute instanceColor) multiplies the material colour, as setupDiffuseColor does.
 */
/** The scalar and emissive maps MeshStandardMaterial reads besides map and normalMap, as bits of
 *  VertexVariant::pbrMaps. Each is sampled at `<name>UvTransform * vec3(uv, 1)` from texture `<name>`. */
enum PbrMap : uint8_t { kRoughnessMap, kMetalnessMap, kAoMap, kEmissiveMap, kBumpMap, kSpecularColorMap,
                        kSpecularIntensityMap, kClearcoatMap, kClearcoatRoughnessMap, kClearcoatNormalMap,
                        kAnisotropyMap, kPbrMapCount };
inline constexpr const char* kPbrMapNames[kPbrMapCount] = {"roughnessMap", "metalnessMap", "aoMap", "emissiveMap",
                                                           "bumpMap", "specularColorMap", "specularIntensityMap",
                                                           "clearcoatMap", "clearcoatRoughnessMap", "clearcoatNormalMap",
                                                           "anisotropyMap"};
/** MeshStandardMaterial's PbrMaps; the ones after it are MeshPhysicalMaterial's own. */
inline constexpr int kStandardPbrMapCount = kSpecularColorMap;

struct VertexVariant {
    bool alphaHash = false;
    /** material.alphaToCoverage (three r187 setupDiffuseColor): a tested cutoff becomes
     * `a = smoothstep(cutoff, cutoff + fwidth(a), a)`, discarding `a <= 0`, so diffuseColor carries the faded alpha. */
    bool alphaToCoverage = false;
    /** material.alphaTest > 0: the flat cutoff is compiled in, as three builds it only then. Off, an opaque program
     * carries no discard and keeps early depth testing. An alphaTestNode tests either way. */
    bool alphaTest = false;
    bool background = false;
    uint8_t fog = 0; // 0 none, 1 Fog (range), 2 FogExp2 (density)
    bool sprite = false;
    bool backSide = false;
    /** material.side is DoubleSide: lit fragments turn the normal toward the viewer on a back face. */
    bool doubleSide = false;
    /**
     * A receiver whose material is marked twoSidedFoliage (Unreal's shading model, PRD-651): its shadow lookup
     * skips the normal bias and a source-angle filter widens to the 5 degree minimum, as Unreal's two-sided
     * foliage receivers do. Two sides and a cut do not set it. Set on a lit draw only; it keys a lit program,
     * so a marked material gets its own.
     */
    bool leafReceiver = false;
    /** The material is marked twoSidedFoliage (PRD-643): the standard and physical programs add the sun that its
     *  subsurfaceColor lets through from behind, shadowed or not. Set on a lit draw only. */
    bool twoSidedFoliage = false;
    /**
     * material.roughDiffuse (Unreal's Substrate rough diffuse, PRD-653): every direct light shades the diffuse lobe
     * with the EON model at 0.4 x roughness, weighted by the light's source size, where three shades Lambert.
     * Indirect light stays Lambert. It keys a lit program, so a marked material gets its own.
     */
    bool roughDiffuse = false;
    /** material.flatShading: the lit fragment's normal is the face normal from the position's screen-space
     *  derivatives (three's setupNormal), and the vertex stage reads no `normal` attribute. */
    bool flatShading = false;
    /** material.premultipliedAlpha: NodeMaterial.setupOutput multiplies the colour by its alpha after the fog. */
    bool premultipliedAlpha = false;
    bool instanced = false;
    bool instanceColor = false;
    /** three's material.vertexColors on a geometry with a `color` attribute: its item size (3 or 4), else 0.
     *  The colour multiplies the diffuse colour as a vec4 (a 3-component colour reads alpha 1). */
    uint8_t vertexColors = 0;
    /** The vertex stage passes one tint varying, `instanceColor`: the instance colour times the vertex colour. */
    [[nodiscard]] bool tinted() const { return instanceColor || vertexColors != 0; }
    bool instanceStorage = false; // packed matrix columns and colour in one frame storage buffer
    /** The draw's instances are the compacted survivors of this frame's GPU frustum cull: the vertex stage maps its
     *  `instanceIndex` through the persistent original index in `gpuCullIds` at `gpuCullIdBase`. */
    bool gpuCulled = false;
    /**
     * The draw's `instanceIndex` is a slot in this frame's VSM page records: `vsmPageRecords` holds two u32 per
     * slot, the original instance index and the physical page, and the vertex stage projects the caster through
     * that page's `viewProj` and clips the fragment to the page rect (`vsmPageClip`). The instance matrix, skin
     * palette and skin record all read the original index. Depth passes only.
     */
    bool vsmBatched = false;
    /**
     * PRD-775 AC-1: the device has `clip-distances`, so a VSMBatched vertex stage clips each record to its page in
     * hardware (`@builtin(clip_distances)`) instead of rasterizing into other slots and discarding there. An unmasked
     * batched depth pass then has no fragment stage and keeps early depth.
     */
    bool vsmClipDistances = false;
    /** The fragment stage clips a VSMBatched record to its page: only without hardware clip distances. */
    [[nodiscard]] bool vsmDiscards() const { return vsmBatched && !vsmClipDistances; }
    /**
     * three's skinning(): `skinIndex` (vec4<u32>) and `skinWeight` attributes, the frame's bone
     * matrices in the storage buffer `boneMatrices` from `boneBase` on, `bindMatrix` and
     * `bindMatrixInverse` uniforms.
     */
    bool skinned = false;
    bool skinnedPalette = false; // boneBase + instanceIndex * boneStride
    /**
     * A virtual shadow page's grouped caster (FM8): the draw's per-instance skin values — its bone base and
     * its bind matrix pair — come from the storage buffer `shadowSkin`, one record of nine vec4s per instance
     * (the base in the first record's x, the bind matrix's four columns, then its inverse's), at `boneBase` +
     * instanceIndex * 9. The palette itself stays the frame's, written once per rig, so four passes read it.
     */
    bool skinInstanceValues = false;
    /** When true, bindMatrix and bindMatrixInverse are identity, so bind multiplies are skipped and `shadowSkin` packs 1 vec4 per instance. */
    bool skinIdentityBind = false;
    /**
     * glTF `JOINTS_0..N` / `WEIGHTS_0..N` (PRD-1017): the skin sets a skinned draw sums. Set 0 is `skinIndex`/`skinWeight`;
     * set k is the float attributes `joints_k` (indices) and `weights_k`, as core's `enableFullSkin` names them.
     */
    uint8_t skinSets = 1;
    /**
     * three's morphReference(): `morphTargets` targets read from the storage buffer `morphData`
     * (vec4 per vertex and target; a normal entry after each position one when `morphNormals`) from
     * `morphBase`, with `morphVertexCount` vertices per target; influences from `morphInfluences` at
     * `morphInfluenceBase`; the base scale `morphBaseInfluence`.
     */
    uint8_t morphTargets = 0;
    bool morphNormals = false;
    /** The material's positionNode, applied after every variant above; null keeps positionLocal. */
    std::shared_ptr<const PositionNode> positionNode;
    /**
     * The material has a diffuse `map`: the vertex stage passes `uv` through and the fragment samples
     * `t_map` at `uvTransform * vec3(uv, 1)`, multiplying the diffuse colour and alpha.
     */
    bool map = false;
    /**
     * The material has a tangent-space `normalMap`: the vertex stage passes `uv` through and lit
     * fragments perturb the view normal with three's perturbNormal2Arb (`t_normalMap`, `normalScale`,
     * `normalUvTransform`). A material normalNode takes precedence, as upstream.
     */
    bool normalMap = false;
    /**
     * MeshStandardMaterial's roughnessMap (.g), metalnessMap (.b), aoMap (.r, aoMapIntensity) and
     * emissiveMap (.rgb), and MeshPhysicalMaterial's specularColorMap (.rgb), specularIntensityMap
     * (.a), clearcoatMap (.r), clearcoatRoughnessMap (.r), tangent-space clearcoatNormalMap and
     * anisotropyMap (.rg direction, .b strength), one bit per PbrMap; read only by the standard and
     * physical programs.
     */
    uint16_t pbrMaps = 0;
    [[nodiscard]] bool reads(PbrMap map) const { return (pbrMaps >> map) & 1u; }
    /**
     * The map's colorSpace is SRGBColorSpace: the sampled texel is decoded with three's
     * `sRGBTransferEOTF` in the fragment, as upstream's ColorSpaceNode does, rather than by a
     * hardware -srgb texture format (whose rounding differs from the shader formula).
     */
    bool mapSRGB = false;
    /**
     * The scene sets an environment (or the material an envMap): the fragment samples the PMREM
     * cube `env` for IBL irradiance and radiance (three's EnvironmentNode).
     */
    bool environment = false;
    /**
     * MeshPhysicalMaterial's clearcoat layer (three's useClearcoat: clearcoat > 0): the fragment reads
     * `clearcoat`, `clearcoatRoughness` and, with a clearcoatNormalMap, `clearcoatNormalScale`.
     */
    bool clearcoat = false;
    /**
     * MeshPhysicalMaterial's sheen layer (three's useSheen: sheen > 0): the fragment reads `sheenColor` (sheenColor
     * times sheen) and `sheenRoughness`. A sheenNode turns the layer on by itself, as useSheen reads it.
     */
    bool sheen = false;
    /**
     * MeshPhysicalMaterial's anisotropic GGX (three's useAnisotropy: anisotropy > 0): the direct
     * specular and the environment radiance read `anisotropyVector` and, with an anisotropyMap, its
     * texel; the vertex stage passes `uv` through for the tangent frame.
     */
    bool anisotropy = false;
    /** The position output is @invariant: this frame draws a normal pass that shares the vertex stage, or TRAA's velocity pass depth-Equal against it. */
    bool invariantPosition = false;
    MaterialNodes nodes;
    /** Equal variants build the same program: a draw whose variant is unchanged reuses its Program*. */
    bool operator==(const VertexVariant&) const = default;
    /** A stable key: two variants with the same key build the same program. */
    [[nodiscard]] std::string key() const {
        return std::to_string(fog) + (alphaHash ? "alphaHash|" : "") + (alphaToCoverage ? "a2c|" : "") + (alphaTest ? "alphaTest|" : "") + (background ? "background|" : "") + std::string(sprite ? "sprite|" : "") + (backSide ? "back|" : "") + (doubleSide ? "double|" : "") + (leafReceiver ? "leaf|" : "") + (twoSidedFoliage ? "foliage|" : "") + (roughDiffuse ? "eon|" : "") + (flatShading ? "flat|" : "") + (premultipliedAlpha ? "premultiplied|" : "") + std::to_string(instanced) + std::to_string(instanceColor) + "vc" + std::to_string(vertexColors) + std::to_string(skinned) +
               std::to_string(skinnedPalette) + (skinInstanceValues ? "S" : "") + (skinIdentityBind ? "I" : "") + (skinSets > 1 ? "k" + std::to_string(skinSets) : "") + (instanceStorage ? "storage" : "") + (gpuCulled ? "C" : "") + (vsmBatched ? "vB" : "") + (vsmClipDistances ? "vD" : "") + "m" + std::to_string(morphTargets) + (morphNormals ? "n" : "") +
               (map ? "t" : "") + (normalMap ? "N" : "") + (pbrMaps ? "P" + std::to_string(pbrMaps) : "") + (mapSRGB ? "s" : "") + (environment ? "e" : "") + (clearcoat ? "c" : "") + (sheen ? "sheen|" : "") + (anisotropy ? "aniso|" : "") + (invariantPosition ? "i" : "") +
               (positionNode ? "p:" + positionNode->key : "") + "|nodes:" + nodes.key();
    }
};

/**
 * The direct lights a lit program reads, in three's LightsNode order (sorted by Object3D id): one
 * character each, 'd' directional, 'p' point, 's' spot. Light i reads `light{i}Color` (intensity
 * folded in) and, by kind, `light{i}Direction` (view space, towards the light), `light{i}Position`
 * (view space), `light{i}Distance`, `light{i}Decay`, `light{i}Axis` (view space, target to light),
 * `light{i}ConeCos` and `light{i}PenumbraCos`. An upper-case kind also casts a shadow the mesh
 * receives: `light{i}ShadowMatrix`, `ShadowBias`, `ShadowNormalBias`, `ShadowRadius`,
 * `ShadowMapSize` and `ShadowIntensity`, and the depth texture `shadow{i}`; its PCF rotation also reads `shadowNoiseFrame`
 * (the temporal pass's frame mod 8, else 0). A program is specialized per layout, as three's is per
 * lights hash; the default is the one directional light the first renderer drew.
 */
// '1'..'8': a directional virtual shadow with that many clip levels, '9'..'@' the same with its
// source-angle filter compiled in. It reads the depth atlas `vsm{i}` and storage page table
// `vsmTable{i}` in both standard and basic lit programs.
struct LightLayout {
    /** A light the material's lightsNode leaves out: its slot keeps its index, the program reads nothing of it. */
    static constexpr char kExcluded = '-';
    std::string kinds = "d";
    /** Any upper-case kind: that light's shadow map is read (`light{i}Shadow*`, texture `shadow{i}`). */
    [[nodiscard]] bool shadowed() const {
        for (const char c : kinds)
            if ((c >= 'A' && c <= 'Z') || (c >= '1' && c <= '@')) return true;
        return false;
    }
};

/** TN_MATERIAL_UNSUPPORTED <feature> for each physical feature in use and not yet ported. */
std::vector<std::string> unsupportedFeatures(const StandardMaterial& material);

struct StandardPrograms {
    Program vertex{Stage::Vertex};
    Program fragment{Stage::Fragment};
    ExprId materialProperties = kInvalid;
    /** A lit fragment's diffuse colour (map, tint and colorNode included, unfogged) and emitted radiance, both vec3:
     *  what the albedo and emissive post targets hold (Renderer::auxFragment). kInvalid for an unlit program. */
    ExprId albedo = kInvalid, emissive = kInvalid;
    /** A lit fragment's indirect diffuse light (vec3, unfogged, after the material's own aoMap): the hemisphere, ambient,
     *  environment and irradianceNode share of its outgoing light, never a direct light's. What the indirectDiffuse post
     *  target holds, so a screen-space occlusion darkens only that share (PRD-635). kInvalid for an unlit program. */
    ExprId indirectDiffuse = kInvalid;
    /** The lit fragment's own normal: three's `normalView` accessor (`NodeMaterial.setupNormal`), namely the material
     *  normalNode's result when it authors one, else the normal-map or bump-map perturbation, else the view-space
     *  geometry normal. The normal post target holds it for a draw whose material authors a normalNode
     *  (Renderer::auxFragment). kInvalid for an unlit program. */
    ExprId normal = kInvalid;
    /** Clamped post-discard final alpha (`max(materialAlpha, 0)`) for alphaToCoverage depth prepasses. */
    ExprId alpha = kInvalid;
    /** The material's custom MRT slots, lowered in this program's order: one expression per MaterialNodes::mrt entry.
     *  The colour program declares what they read and writes none of them; Renderer::auxFragment writes them. */
    std::vector<ExprId> mrt;
    std::vector<std::string> diagnostics;  // TN_MATERIAL_UNSUPPORTED ...; empty when drawable
};

/**
 * Builds the standard material's two stages from the pinned node chain: BRDF_GGX with the DFG lookup
 * shared by its multi-scattering compensation and the indirect terms, Lambert diffuse, getRoughness
 * with geometry roughness, the indirect diffuse layer's dielectric energy loss, one directional, one
 * hemisphere and one ambient light (the N09 renderer generalizes lights). It writes linear HDR
 * colour; the output pass (output.h) tone maps and encodes it.
 * Uniforms: modelMatrix, viewMatrix, projectionMatrix, normalMatrix (vertex); diffuse (rgb,
 * opacity), roughness, metalness, emissive, directionalDirection (view space), directionalColor,
 * hemisphereSky, hemisphereGround, hemisphereDirection (world), ambient (fragment); texture "dfg".
 */
StandardPrograms buildStandard(const StandardMaterial& material, const VertexVariant& variant = {},
                               const LightLayout& lights = {});

/**
 * MeshPhysicalNodeMaterial's non-feature path: the standard program with setupSpecular's physical
 * F0/F90 — specularColorBlended = mix(min(pow2((ior-1)/(ior+1)) * specularColor, vec3(1)) *
 * specularIntensity, diffuseColor.rgb, metalness), specularF90 = mix(specularIntensity, 1, metalness)
 * — instead of the standard's fixed 0.04 / 1. VertexVariant::clearcoat adds PhysicalLightingModel's
 * clearcoat layer (uniforms clearcoat, clearcoatRoughness, clearcoatNormalScale), VertexVariant::sheen
 * its Charlie sheen (uniforms sheenColor, sheenRoughness), and VertexVariant::anisotropy its anisotropic
 * GGX (uniform anisotropyVector, the anisotropyMap when read); the clearcoat, sheen and specular
 * intensity node slots replace those uniforms. Another physical feature in use (transmission, …) is
 * still refused by name. Same uniforms as
 * buildStandard plus ior, specularIntensity, specularColor.
 */
StandardPrograms buildPhysical(const StandardMaterial& material, const VertexVariant& variant = {},
                               const LightLayout& lights = {});

/**
 * MeshLambertNodeMaterial: PhongLightingModel with specular off — BRDF_Lambert direct and indirect
 * diffuse, no specular. Same vertex and light uniforms as the standard program; it reads no dfg,
 * metalness or roughness. Linear HDR out, materialAlpha tail.
 */
StandardPrograms buildLambert(const VertexVariant& variant = {}, const LightLayout& lights = {});

/**
 * MeshPhongNodeMaterial: PhongLightingModel with the Blinn-Phong specular term
 * (BRDF_BlinnPhong: F_Schlick with `specular` f0 and f90 1, G 0.25, D_BlinnPhong with `shininess`).
 * Same uniforms as buildLambert plus specular (vec3) and shininess (f32). Linear HDR out.
 */
StandardPrograms buildPhong(const VertexVariant& variant = {}, const LightLayout& lights = {});

/**
 * MeshBasicMaterial with no maps and no environment: BasicLightingModel's indirect diffuse is
 * 1 x AO x diffuseColor, so the outgoing light is the colour itself. Same vertex uniforms as the
 * standard program (normalMatrix unused); fragment uniform diffuse (rgb, opacity). Linear out.
 */
StandardPrograms buildBasic(const VertexVariant& variant = {});

/** Shadow depth with material alpha coverage; no colour attachment. */
StandardPrograms buildDepth(const VertexVariant& variant);
/** The opaque depth program of a VSMBatched draw: its page projection and the page-rect clip, no colour. */
StandardPrograms buildVsmBatchedDepth(const VertexVariant& variant);
/**
 * The shadow depth program of an alpha-tested caster (PRD-651): buildBasic's vertex, uv included, and a
 * fragment that writes nothing and discards where materialAlpha would (map alpha x diffuse opacity at or
 * below alphaTest or the variant's alphaTestNode, the alpha times the colorNode's alpha when set) or where the variant's
 * maskNode (the caller's `maskShadowNode || maskNode`) is false, as three r187's shadow pass does. Fragment uniforms "diffuse",
 * "alphaTest", "opaque", "uvTransform"; binding "map" when variant.map.
 */
StandardPrograms buildMaskedDepth(const VertexVariant& variant);

/** The colour pass's local vertex position (morph, skin, instancing, positionNode), vec4 with w = 1, built into `v`. */
ExprId localPosition(Program& v, const VertexVariant& variant);
/** Velocity for the same local vertex deformation as the colour pass. Previous uniforms are submitted-frame snapshots. */
inline constexpr const char* previousDeformationUniformPrefix = "traaPrevious_";
OutputPrograms velocityPrograms(const VertexVariant& variant);

/** Link authored and engine varyings from the local vertex, shared by mesh and sprite builders. */
void linkNodeVaryings(StandardPrograms& out, const VertexVariant& variant, ExprId position, ExprId normal = kInvalid);

/**
 * NodeMaterial.setupDiffuseColor's alpha tail, shared by every material program: discard when
 * alpha <= cutoff (the `alphaTestNode` value when the caller passes one, tested always) or, with no cutoff,
 * alphaTest > 0 and alpha <= alphaTest, then alpha 1 for an opaque material (builder.isOpaque()).
 * Uniform-driven (uniforms "alphaTest", "opaque" 0/1) rather than per-variant programs; the output is
 * the same. Returns the alpha to write.
 */
ExprId materialAlpha(Program& f, ExprId alpha, bool alphaHash = false, ExprId cutoff = kInvalid, bool alphaTest = true);
/** Pinned nodes/fog/Fog.js rangeFogFactor / densityFogFactor, shared by all material tails. */
/** CubeRenderTarget.fromEquirectangularTexture: camera rotation, level-0 equirectUV sample. */
StandardPrograms buildEquirectangularCube();
ExprId fogFactor(Program& f, uint8_t kind, ExprId viewZ, ExprId nearOrDensity, ExprId far);

}  // namespace tn::engine::shader
