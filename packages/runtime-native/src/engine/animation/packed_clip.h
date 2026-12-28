#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <vector>

namespace tn::engine::animation {

/** True when this build carries the ACL decoder (third_party/acl and rtm, from download-deps). */
bool decodesPackedClips();

/**
 * One clip's transform keys, compressed by the Animation Compression Library (only
 * packed_clip.cpp includes it). The keys sit on a uniform grid from time 0 to `duration()`. Immutable once built,
 * so every track, clone, action and thread shares the one buffer.
 *
 * A slot is one node's rotation, translation or scale: `node * 3 + channel`, channel 0, 1 or 2.
 */
class PackedClip {
  public:
    /** Bytes from a file nobody vouched for. Null, with `why`, unless every offset, count and bit size
     * in them is the one ACL's encoder writes for this many nodes: ACL itself reads them unchecked. */
    static std::shared_ptr<const PackedClip> create(std::span<const uint8_t> bytes, std::size_t nodes, std::string& why);

    [[nodiscard]] std::size_t nodes() const { return nodes_; }
    [[nodiscard]] std::size_t keys() const { return keys_; }
    /** The last key's time, a float32 as three stores it. */
    [[nodiscard]] double duration() const { return time(keys_ - 1); }
    [[nodiscard]] double time(std::size_t key) const { return static_cast<float>(static_cast<double>(key) / rate_); }
    [[nodiscard]] std::size_t bytes() const { return size_; }
    /** Names a slot's content: equal bytes give equal keys. */
    [[nodiscard]] std::string key(std::size_t slot) const;

    static std::size_t valueSize(std::size_t slot) { return slot % 3 == 0 ? 4 : 3; }
    [[nodiscard]] std::vector<double> times() const;
    [[nodiscard]] std::vector<double> values(std::size_t slot) const;

    /** Samples every slot with a target at `t`, clamped to the clip, straight into that target. */
    void sample(double t, std::span<double* const> targets) const;

  private:
    struct Free {
        void operator()(uint8_t* p) const;
    };
    std::unique_ptr<uint8_t, Free> data_;
    std::size_t size_ = 0, nodes_ = 0, keys_ = 0;
    double rate_ = 0;
};

} // namespace tn::engine::animation
