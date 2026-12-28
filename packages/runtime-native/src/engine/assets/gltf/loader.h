#pragma once
// glTF 2.0 / GLB to a native scene (PRD-515 phase 1): cgltf parses and validates; the scene, meshes,
// materials, skins and clips are built here in three@0.185.1 GLTFLoader's hierarchy and naming, so a
// game finds the same names, parents and transforms it would under the upstream loader.
//
// Supported: core glTF 2.0 in a GLB or a glTF with embedded (data URI) buffers, EXT_meshopt_compression
// and KHR_meshopt_compression (decoded with the provisioned meshoptimizer), and
// KHR_mesh_quantization, KHR_lights_punctual, KHR_materials_unlit, ior, specular, clearcoat, emissive_strength,
// KHR_texture_transform, EXT_mesh_gpu_instancing, and the sheen, transmission, volume, iridescence, anisotropy,
// dispersion and EXT_materials_bump factors (the standard program does not draw those yet, so the renderer
// refuses such a mesh by name, TN_NATIVE_MATERIAL_UNSUPPORTED, and the rest of the model draws). An extension
// GLTFLoader implements that needs a decoder this loader does not have (draco, avif) is refused
// by name (TN_NATIVE_GLTF_EXTENSION_UNSUPPORTED) instead of being dropped, as is a required
// extension nobody knows; an unknown optional extension is ignored, as GLTFLoader ignores it.
// A malformed meshopt buffer view is TN_NATIVE_GLTF_MESHOPT_INVALID naming its index, never a crash.
// Images: PNG, JPEG, WebP and KTX2 (KHR_texture_basisu, transcoded) decode to RGBA8 where this build
// carries the decoder (a texture also takes its sampler); AVIF and external image files stay undecoded. Not yet:
// a node shared between scenes, external buffer files.
//
// Engine code never throws: a refusal is the result's `error`, a TN_NATIVE_GLTF_* code and detail.

#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <span>
#include <string>
#include <vector>
#include <string_view>

#include "engine/animation/mixer.h"
#include "engine/scene/nodes.h"
#include "engine/scene/camera.h"

namespace tn::engine { struct TextureSource; }

namespace tn::engine::gltf {

/** One primitive's baked `TN_discrete_lod` chain, as the file declares it. core's DiscreteLodPlugin validates it. */
struct DiscreteLod {
    std::shared_ptr<Mesh> mesh;
    std::string def;                              // the extension object's JSON
};

/** One object's `extras` as the file declares them: the host assigns the JSON to its `userData`. */
struct Extras {
    std::shared_ptr<Object3D> object;
    std::string json;
};

struct LoadResult {
    std::shared_ptr<Group> scene;                 // the default scene (json.scene, else the first)
    std::vector<std::shared_ptr<Group>> scenes;   // every scene, in file order
    std::vector<std::shared_ptr<animation::AnimationClip>> animations;
    std::vector<std::shared_ptr<Camera>> cameras;  // definitions, like GLTFLoader result.cameras
    std::vector<DiscreteLod> lods;                // in mesh order; empty for a file without baked chains
    std::map<std::size_t, std::shared_ptr<BufferAttribute>> lodIndices; // the chains' index accessors, by glTF index
    std::vector<Extras> extras;                   // a mesh's before its node's, as GLTFLoader assigns them
    std::string error;                            // empty on success
};

struct LoadOptions {
    /**
     * A host that decodes images itself (the web host, with the browser's decoders off the main
     * thread) answers by glTF image index; null leaves that image to this loader's decoders.
     */
    std::function<std::shared_ptr<const ExternalImage>(std::size_t image)> externalImage;
    /**
     * The bytes of an external buffer or image the glTF names by relative uri; empty when the host
     * has no such file. Missing buffers fail the load. Missing images are left undecoded.
     */
    std::function<std::span<const uint8_t>(const std::string& uri)> readUri;
    /** Whole cook output. A host-supplied partial or replacement image must leave this false. */
    std::function<bool(const std::string& uri)> immutableUri;
};

/** A lease on a resident, whole, content-addressed image, if the cook's URI is known. */
std::shared_ptr<TextureSource> findCookedImage(std::string_view uri);

/** Loads a GLB or glTF JSON from memory, resolving external files through LoadOptions::readUri. */
LoadResult load(std::span<const uint8_t> bytes, const LoadOptions& options = {});

} // namespace tn::engine::gltf
