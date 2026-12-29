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
 *
 * It answers keys only. What lies between two keys is the mixer's own interpolation (`PackedPose`),
 * because ACL turns along the chord where three turns along the arc.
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
    /** Keys a second. */
    [[nodiscard]] double rate() const { return rate_; }
    [[nodiscard]] double time(std::size_t key) const { return static_cast<float>(static_cast<double>(key) / rate_); }
    [[nodiscard]] std::size_t bytes() const { return size_; }
    /** Names a slot's content: equal bytes give equal keys. */
    [[nodiscard]] std::string key(std::size_t slot) const;

    static std::size_t valueSize(std::size_t slot) { return slot % 3 == 0 ? 4 : 3; }
    [[nodiscard]] std::vector<double> times() const;
    [[nodiscard]] std::vector<double> values(std::size_t slot) const;

    /** Writes key `key` of each slot to `out + at[slot]`, and skips a slot whose `at` is negative. */
    void decode(std::size_t key, double* out, std::span<const int32_t> at) const;

  private:
    struct Free {
        void operator()(uint8_t* p) const;
    };
    std::unique_ptr<uint8_t, Free> data_;
    std::size_t size_ = 0, nodes_ = 0, keys_ = 0;
    double rate_ = 0;
};

/** Plays the slots of one clip into their targets, as an Interpolant per track would. It keeps the two
 * keys around the last time asked for, so frames between the same keys decode nothing. */
class PackedPose {
  public:
    explicit PackedPose(std::shared_ptr<const PackedClip> clip);
    [[nodiscard]] const std::shared_ptr<const PackedClip>& clip() const { return clip_; }
    /** Where `slot` goes from now on; null drops it. */
    void setTarget(std::size_t slot, double* to);
    void evaluate(double t);

  private:
    struct Target {
        std::size_t slot, at;
        double* to;
    };
    std::shared_ptr<const PackedClip> clip_;
    std::vector<Target> targets_;
    std::vector<int32_t> at_;        // each slot's place in a pose, or -1
    std::vector<double> from_, to_;  // the poses at `key_` and the key after it
    std::size_t key_ = SIZE_MAX;
};

} // namespace tn::engine::animation
