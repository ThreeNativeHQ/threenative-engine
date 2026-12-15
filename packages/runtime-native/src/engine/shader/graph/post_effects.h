#pragma once
#include "engine/shader/graph/graph.h"
#include "engine/shader/package.h"
#include "engine/foundation/json.h"
#include <map>

namespace tn::engine::shader::graph {
/**
 * The labelled GPU stage a post pass reports its time under (`Renderer::lastGpuSegments`, then `info.engine.gpuStages` on the web
 * renderer). The author labels a stage's passes when it creates them; a pass with no label counts under "other passes".
 * three-native's `GPU_STAGES` lists the names in this order, starting at 1.
 */
inline constexpr uint8_t kStageNone = 0, kStageScreenSpaceGi = 1;
struct PostImage {
    std::string name;
    uint32_t width = 0, height = 0;
    std::vector<uint8_t> bytes;
    bool nearest = false, repeat = false;
};
enum class DenoiseInput : uint8_t { Colour, IrradianceOcclusion, IrradianceHitShare };
struct PostEffect {
    std::string kind, output;
    std::vector<Node> inputs;
    std::map<std::string, std::vector<double>> parameters;
    std::vector<PostImage> images;
    float resolutionScale = 1;
    bool normal = false, temporal = false, roughness = false;
    bool viewOffset = false;
    std::array<double, 16> originalProjection{};
    uint8_t stage = kStageNone;
    DenoiseInput denoiseInput = DenoiseInput::Colour;
};
enum class PostTargetFormat : uint8_t { Auto, RG8Unorm, RGBA8Unorm };
struct PostPass {
    std::shared_ptr<RttState> rtt;
    std::string output;
    ShaderPackage package;
    // Shader binding name -> render graph resource name. All inputs require a producer.
    std::map<std::string, std::string> reads;
    std::map<std::string, std::vector<double>> uniforms;
    /** The graph's uniform nodes, read each frame over `uniforms`: three's `uniform.value = x` after install. */
    std::vector<Node> live;
    std::vector<PostImage> images;
    float resolutionScale = 1;
    uint32_t width = 0, height = 0; // RTT fixed dimensions; zero uses viewport
    uint32_t mipLevel = 0; // SSR's separately rendered blur levels, sized from the rounded base extent
    bool floorSize = false, autoUpdate = true, visible = true;
    // GTAONode uses RedFormat + UnsignedByteType (R8Unorm), not an HDR colour target; so does a denoise of that
    // red-only field, whose value is one channel (see `denoiseOfOneField`).
    bool redFormat = false;
    // The effect computes its value in the consuming fragment shader in three (DenoiseNode inlines, r187
    // examples/jsm/tsl/display/DenoiseNode.js: a plain Node, as r185's TempNode also was), so its result never sees
    // a half-float round trip. A pass target keeps that value whole only at fp32.
    bool float32 = false;
    PostTargetFormat targetFormat = PostTargetFormat::Auto;
    float clear = 0;
    bool temporal = false;
    /** The effect whose parameters this pass draws with, read each frame (null: `uniforms` only). */
    std::shared_ptr<const PostEffect> effect;
    /** Non-empty: the renderer draws this pass itself, as `traa` does, and the pass has no shader package. */
    std::string host;
    uint8_t stage = kStageNone;
};
Node importPostEffect(const json::Value& record, const std::vector<Node>& args, std::vector<std::string>& errors);

// three r185's effect nodes built live (PRD-531: a game's `ao()`, `denoise()`, `smaa()`, `bloom()` on V8),
// with each node's own default uniforms and its generated lookup images: the effect an export of the
// same call records. The effect stays mutable until its node is installed, as three's uniforms are
// set after construction (`ao(...).radius.value = 0.35`).
/**
 * Whether a post pass's resolution scale (stored as float) differs from its render texture's (a double). A pass is
 * resized only when they differ, so the double is narrowed first: `0.4f != 0.4` is always true, which re-allocated every
 * post target on every frame for any scale a float cannot hold exactly (0.4, 0.7; not 0.5 or 1).
 */
inline bool scaleDiffers(float pass, double texture) { return pass != static_cast<float>(texture); }
/** GTAONode(depth, normal, camera); `normal` may be null (normals from depth). */
std::shared_ptr<PostEffect> gtaoEffect(Node depth, Node normal);
/** SSRNode's mirror/blur path. Missing material inputs mean metalness=0, roughness=0. */
std::shared_ptr<PostEffect> ssrEffect(Node color, Node depth, Node normal, Node metalness, Node roughness);
/** DenoiseNode(input, depth, normal, camera). `seed` draws the SimplexNoise permutation three draws
 *  from Math.random; a fixed seed keeps a native frame reproducible. */
std::shared_ptr<PostEffect> denoiseEffect(Node input, Node depth, Node normal, uint32_t seed,
                                         DenoiseInput layout = DenoiseInput::Colour);
/** SMAANode(input) with three's embedded area and search tables. */
std::shared_ptr<PostEffect> smaaEffect(Node input);
/** A `bloom()` node's uniform for BloomNode's `strength`, `radius`, `threshold` or `smoothWidth`; null
 *  when the node is no bloom or the name is no such uniform. */
Node bloomParameter(const Node& bloomNode, std::string_view name);
/** The node a live effect is used as: its output texture, a vec4 as three's effect nodes sample. */
Node effectNode(const std::shared_ptr<PostEffect>& effect);
/** three's luminosity high pass, five separable mip blurs and composite (BloomNode r185), as render textures. */
Node bloom(Node input, double strength, double radius, double threshold);
/** mulberry32, the deterministic stand-in for Math.random a reference page can install too. */
double mulberry32(uint32_t& state);
/** Ordered native passes, including materialization of the authored SMAA colour input. */
std::vector<PostPass> postPasses(Node root, std::optional<ToneMapping> toneMapping = std::nullopt, bool srgb = false, Node custom = {});
/** The scene TRAA pass requested by this graph; two distinct resolves fail. */
std::shared_ptr<const PostEffect> traaEffect(Node root);
/**
 * True when the resolve reads a texture the graph drew (the frame after its screen-space stages) and not the scene
 * pass's own colour. It then runs as a pass of the graph, where its input is ready, and not right after the scene pass.
 */
bool traaResolvesLate(const PostEffect& effect);
} // namespace tn::engine::shader::graph
