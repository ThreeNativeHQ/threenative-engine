// The cook's ACL encoder, and the engine's own decoder (packed_clip.cpp) beside it, as one plain Wasm
// module with no JS glue. `build-acl-codec.sh` builds it twice: with TN_ACL_ENCODER for the cook, and
// without for the page that fell back to upstream three, which only decodes.
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <string>
#include <vector>

#include "engine/animation/packed_clip.h"

#ifdef TN_ACL_ENCODER
#include <acl/compression/compress.h>
#include <acl/core/ansi_allocator.h>
#endif

#ifdef __wasm__
#define TN_EXPORT(name) __attribute__((export_name(#name)))
#else
#define TN_EXPORT(name)
#endif

using tn::engine::animation::PackedClip;

extern "C" {

TN_EXPORT(aclAlloc) void* tn_acl_alloc(uint32_t bytes) { return std::malloc(bytes); }
TN_EXPORT(aclFree) void tn_acl_free(void* p) { std::free(p); }

/** A clip the engine would accept, or null. Release with tn_acl_close. */
TN_EXPORT(aclOpen) const void* tn_acl_open(const uint8_t* bytes, uint32_t size, uint32_t nodes) {
    std::string why;
    auto clip = PackedClip::create({bytes, size}, nodes, why);
    return clip ? new std::shared_ptr<const PackedClip>(std::move(clip)) : nullptr;
}
TN_EXPORT(aclClose) void tn_acl_close(const void* clip) { delete static_cast<const std::shared_ptr<const PackedClip>*>(clip); }
TN_EXPORT(aclKeys) uint32_t tn_acl_keys(const void* clip) {
    return static_cast<uint32_t>((*static_cast<const std::shared_ptr<const PackedClip>*>(clip))->keys());
}
TN_EXPORT(aclTime) double tn_acl_time(const void* clip, uint32_t key) {
    return (*static_cast<const std::shared_ptr<const PackedClip>*>(clip))->time(key);
}
/** Every node's rotation, translation and scale at `key`: ten doubles a node. */
TN_EXPORT(aclDecode) void tn_acl_decode(const void* clip, uint32_t key, double* out) {
    const PackedClip& packed = **static_cast<const std::shared_ptr<const PackedClip>*>(clip);
    std::vector<int32_t> at;
    for (int32_t n = 0; n < static_cast<int32_t>(packed.nodes()); ++n) at.insert(at.end(), {n * 10, n * 10 + 4, n * 10 + 7});
    packed.decode(key, out, at);
}

#ifdef TN_ACL_ENCODER
/**
 * Compresses `keys` poses of `nodes` nodes (ten floats each: quaternion, translation, scale). `drop`
 * holds ten floats a node: a channel that never leaves its value there is not stored, and decodes as
 * the identity whatever that value was. Returns the ACL bytes, their count in `size`, or null. Release with tn_acl_free.
 */
TN_EXPORT(aclEncode) uint8_t* tn_acl_encode(const float* poses, const float* drop, const int32_t* parents,
        const float* shells, const float* precisions, uint32_t nodes, uint32_t keys, float rate, uint32_t* size) {
    using namespace acl;
    ansi_allocator allocator;
    const auto transform = [](const float* v) {
        return rtm::vqv_set(rtm::quat_normalize(rtm::quat_load(v)), rtm::vector_load3(v + 4), rtm::vector_load3(v + 7));
    };
    track_array_vqvf tracks(allocator, nodes);
    for (uint32_t n = 0; n < nodes; ++n) {
        track_desc_transformf desc;
        desc.output_index = n;
        desc.parent_index = parents[n] < 0 ? k_invalid_track_index : static_cast<uint32_t>(parents[n]);
        desc.precision = precisions[n];
        desc.shell_distance = shells[n];
        desc.default_value = transform(drop + n * 10);
        tracks[n] = track_vqvf::make_reserve(desc, allocator, keys, rate);
        for (uint32_t k = 0; k < keys; ++k) tracks[n][k] = transform(poses + (std::size_t(k) * nodes + n) * 10);
    }
    compression_settings settings = get_default_compression_settings();
    settings.level = compression_level8::highest;
    settings.optimize_loops = false;  // the clip clamps; the mixer owns looping
    settings.keyframe_stripping = {};  // a second key layout, which packed_clip.cpp refuses
    output_stats stats;
    compressed_tracks* packed = nullptr;
    if (compress_track_list(allocator, tracks, settings, packed, stats).any()) return nullptr;
    *size = packed->get_size();
    auto* bytes = static_cast<uint8_t*>(std::malloc(*size));
    if (bytes) std::memcpy(bytes, packed, *size);
    allocator.deallocate(packed, packed->get_size());
    return bytes;
}
#endif

}  // extern "C"
