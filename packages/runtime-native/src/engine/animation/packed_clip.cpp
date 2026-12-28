#include "engine/animation/packed_clip.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstring>
#include <new>

#ifdef TN_ENGINE_ACL
#include <acl/decompression/decompress.h>
#endif

namespace tn::engine::animation {

#ifdef TN_ENGINE_ACL
bool decodesPackedClips() { return true; }

namespace {

using namespace acl;

// The one shape the cook writes. Everything else is refused below and stripped from the build here.
constexpr auto kVersion = compressed_tracks_version16::v02_02_00;
struct Settings : default_transform_decompression_settings {
    static constexpr bool is_track_type_supported(track_type8 type) { return type == track_type8::vqvf; }
    static constexpr compressed_tracks_version16 version_supported() { return kVersion; }
    static constexpr bool is_wrapping_supported() { return false; }
    static constexpr bool are_extended_samples_supported() { return false; }
};

struct Writer : track_writer {
    double* const* targets;
    explicit Writer(double* const* t) : targets(t) {}
    static constexpr default_sub_track_mode get_default_scale_mode() { return default_sub_track_mode::constant; }
    bool skip_track_rotation(uint32_t i) const { return !targets[i * 3]; }
    bool skip_track_translation(uint32_t i) const { return !targets[i * 3 + 1]; }
    bool skip_track_scale(uint32_t i) const { return !targets[i * 3 + 2]; }
    void RTM_SIMD_CALL write_rotation(uint32_t i, rtm::quatf_arg0 q) {
        float v[4];
        rtm::quat_store(q, v);
        for (int k = 0; k < 4; ++k) targets[i * 3][k] = v[k];
    }
    void vector(double* to, rtm::vector4f_arg0 q) {
        float v[4];
        rtm::vector_store(q, v);
        for (int k = 0; k < 3; ++k) to[k] = v[k];
    }
    void RTM_SIMD_CALL write_translation(uint32_t i, rtm::vector4f_arg0 q) { vector(targets[i * 3 + 1], q); }
    void RTM_SIMD_CALL write_scale(uint32_t i, rtm::vector4f_arg0 q) { vector(targets[i * 3 + 2], q); }
};

constexpr std::size_t kAlign = 16;
// ACL loads whole SIMD registers, so its last read can start inside the clip and end past it.
constexpr std::size_t kSlack = 64;
constexpr uint32_t kMaxKeys = 1u << 20;
constexpr std::size_t kMaxBytes = 1u << 28;  // ACL addresses bits in 32 bits

constexpr uint64_t align(uint64_t at, uint64_t to) { return (at + to - 1) / to * to; }

/**
 * Walks the clip as ACL's encoder lays it out and requires every stored offset, count and bit size to
 * be the one that layout implies. ACL checks only a tag, a version and a hash, and a hash is no defence
 * against a file built to pass it. Null when the clip is sound.
 */
const char* defect(const compressed_tracks& tracks, std::size_t size, std::size_t nodes) {
    using namespace acl_impl;
    constexpr uint64_t kHeader = sizeof(raw_buffer_header) + sizeof(tracks_header);
    if (size < kHeader + sizeof(transform_tracks_header)) return "truncated header";
    if (size > kMaxBytes) return "size";
    if (tracks.get_size() != size) return "size";
    if (tracks.is_valid(true).any()) return "tag, version or hash";
    const tracks_header& header = get_tracks_header(tracks);
    if (header.version != kVersion) return "version";
    if (header.track_type != track_type8::vqvf) return "track type";
    if (header.get_rotation_format() != rotation_format8::quatf_drop_largest_variable ||
        header.get_translation_format() != vector_format8::vector3f_variable ||
        header.get_scale_format() != vector_format8::vector3f_variable)
        return "format";
    if (header.get_has_database() || header.get_has_stripped_keyframes() || header.get_has_metadata() ||
        !header.get_has_trivial_default_values() || header.get_is_wrap_optimized() || header.get_default_scale() != 1)
        return "feature";
    if (header.num_tracks == 0 || header.num_tracks != nodes) return "node count";
    if (header.num_samples < 2 || header.num_samples > kMaxKeys) return "key count";
    if (!(header.sample_rate >= 1.0f && header.sample_rate <= 1000.0f)) return "sample rate";

    // Offsets below are relative to the transform header, as ACL stores them.
    const transform_tracks_header& at = get_transform_tracks_header(tracks);
    const uint8_t* base = reinterpret_cast<const uint8_t*>(&at);
    const uint64_t end = size - kHeader;
    const uint64_t segments = at.num_segments;
    if (segments == 0 || segments > header.num_samples) return "segment count";
    const uint64_t starts = sizeof(transform_tracks_header);
    const uint64_t headers = starts + (segments > 1 ? (segments + 1) * 4 : 0);
    const uint64_t types = headers + segments * sizeof(segment_header);
    const uint64_t entries = (nodes + 15) / 16;
    const uint64_t constants = types + entries * 4 * (header.get_has_scale() ? 3 : 2);
    if (constants > end) return "truncated tables";
    if (uint32_t(at.segment_headers_offset) != headers || uint32_t(at.sub_track_types_offset) != types ||
        uint32_t(at.constant_track_data_offset) != constants)
        return "table offset";

    uint64_t constant[3] = {}, animated[3] = {};
    const packed_sub_track_types* packed = at.get_sub_track_types();
    for (uint64_t channel = 0; channel < (header.get_has_scale() ? 3u : 2u); ++channel)
        for (uint64_t n = 0; n < entries * 16; ++n) {
            const uint32_t type = packed[channel * entries + n / 16].types >> ((15 - n % 16) * 2) & 3;
            if (type == 3 || (type != 0 && n >= nodes)) return "track kind";
            constant[channel] += type == 1;
            animated[channel] += type == 2;
        }
    if (at.num_constant_rotation_samples != constant[0] || at.num_constant_translation_samples != constant[1] ||
        at.num_constant_scale_samples != constant[2] || at.num_animated_rotation_sub_tracks != animated[0] ||
        at.num_animated_translation_sub_tracks != animated[1] || at.num_animated_scale_sub_tracks != animated[2])
        return "track count";
    const uint64_t rotations = align(animated[0], 4);  // ACL pads its rotation groups
    const uint64_t variable = rotations + animated[1] + animated[2];
    if (at.num_animated_variable_sub_tracks != variable) return "track count";

    const uint64_t ranges = constants + 12 * (constant[0] + constant[1] + constant[2]);
    uint64_t cursor = ranges + 24 * (animated[0] + animated[1] + animated[2]);
    if (uint32_t(at.clip_range_data_offset) != ranges) return "range offset";

    const uint32_t* start = segments > 1 ? at.get_segment_start_indices() : nullptr;
    if (start && (start[0] != 0 || start[segments] != 0xFFFFFFFFu)) return "segment table";
    const segment_header* segment = at.get_segment_headers();
    for (uint64_t s = 0; s < segments; ++s) {
        const uint64_t first = start ? start[s] : 0;
        const uint64_t last = start && s + 1 < segments ? start[s + 1] : header.num_samples;
        if (last <= first || last > header.num_samples) return "segment table";
        if (uint32_t(segment[s].segment_data) != cursor) return "segment offset";
        const uint64_t keys = align(align(cursor + variable, 2) + (segments > 1 ? 6 * variable : 0), 4);
        if (keys > end) return "truncated segment";
        uint64_t bits[3] = {};
        for (uint64_t v = 0; v < variable; ++v) {
            const uint8_t format = base[cursor + v];
            const uint32_t channel = v < rotations ? 0 : v < rotations + animated[1] ? 1 : 2;
            const uint32_t count = format & 31;
            if (format & 0x80 || (channel != 0 && format & 0x60) || (count > 23 && count != 31)) return "bit rate";
            if (v >= animated[0] && v < rotations && format != 0) return "bit rate";
            bits[channel] += 3 * (count == 31 ? 32 : count);
        }
        if (segment[s].animated_rotation_bit_size != bits[0] || segment[s].animated_translation_bit_size != bits[1] ||
            segment[s].animated_pose_bit_size != bits[0] + bits[1] + bits[2])
            return "pose size";
        cursor = keys + ((bits[0] + bits[1] + bits[2]) * (last - first) + 7) / 8;
        if (cursor > end) return "truncated segment";
    }
    if (start) {
        // ACL guesses a key's segment from the mean length and looks at four entries from one before it.
        const uint64_t mean = header.num_samples / segments;
        for (uint64_t key = 0, s = 0; key < header.num_samples; ++key) {
            while (s + 1 < segments && key >= start[s + 1]) ++s;
            const uint64_t guess = key / mean, from = guess > 0 ? guess - 1 : 0;
            if (s + 1 < from || s + 1 >= from + 4) return "segment lengths";
        }
    }
    return cursor + 15 != end ? "trailing bytes" : nullptr;  // the encoder's own SIMD padding
}

} // namespace

void PackedClip::Free::operator()(uint8_t* p) const { ::operator delete[](p, std::align_val_t{kAlign}); }

std::shared_ptr<const PackedClip> PackedClip::create(std::span<const uint8_t> bytes, std::size_t nodes, std::string& why) {
    auto clip = std::make_shared<PackedClip>();
    clip->data_.reset(static_cast<uint8_t*>(::operator new[](bytes.size() + kSlack, std::align_val_t{kAlign})));
    if (!bytes.empty()) std::memcpy(clip->data_.get(), bytes.data(), bytes.size());
    std::memset(clip->data_.get() + bytes.size(), 0, kSlack);
    const auto& tracks = *reinterpret_cast<const compressed_tracks*>(clip->data_.get());
    if (const char* reason = defect(tracks, bytes.size(), nodes)) {
        why = reason;
        return nullptr;
    }
    clip->size_ = bytes.size();
    clip->nodes_ = nodes;
    clip->keys_ = tracks.get_num_samples_per_track();
    clip->rate_ = tracks.get_sample_rate();
    return clip;
}

void PackedClip::sample(double t, std::span<double* const> targets) const {
    // Binding a context copies a few header fields, so one per call beats one kept per action.
    decompression_context<Settings> context;
    if (targets.size() < nodes_ * 3 ||
        !context.initialize(*reinterpret_cast<const compressed_tracks*>(data_.get())))
        return;
    context.seek(static_cast<float>(std::clamp(std::isnan(t) ? 0.0 : t, 0.0, duration())), sample_rounding_policy::none);
    Writer writer(targets.data());
    context.decompress_tracks(writer);
}

#else
bool decodesPackedClips() { return false; }
void PackedClip::Free::operator()(uint8_t*) const {}
std::shared_ptr<const PackedClip> PackedClip::create(std::span<const uint8_t>, std::size_t, std::string& why) {
    why = "no ACL decoder in this build";
    return nullptr;
}
void PackedClip::sample(double, std::span<double* const>) const {}
#endif

std::string PackedClip::key(std::size_t slot) const {
    uint32_t header[2] = {};  // ACL's size and content hash, which `create` checked
    if (size_ >= sizeof header) std::memcpy(header, data_.get(), sizeof header);
    return std::to_string(header[0]) + ":" + std::to_string(header[1]) + ":" + std::to_string(slot);
}

std::vector<double> PackedClip::times() const {
    std::vector<double> out(keys_);
    for (std::size_t k = 0; k < keys_; ++k) out[k] = time(k);
    return out;
}

std::vector<double> PackedClip::values(std::size_t slot) const {
    const std::size_t stride = valueSize(slot);
    std::vector<double> out(keys_ * stride);
    std::vector<double*> targets(nodes_ * 3, nullptr);
    for (std::size_t k = 0; k < keys_; ++k) {
        targets[slot] = out.data() + k * stride;
        sample(time(k), targets);
    }
    return out;
}

} // namespace tn::engine::animation
