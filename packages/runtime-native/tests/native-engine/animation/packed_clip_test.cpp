// PRD-1048: clips compressed by the cook's ACL encoder (packages/assets/scripts/acl-codec.cpp, linked in
// here) play as the ordinary tracks they came from do, and bytes nobody vouched for are refused.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <random>
#include <string>
#include <vector>

#include <acl/core/hash.h>

#include "check.h"
#include "engine/animation/mixer.h"
#include "engine/assets/gltf/loader.h"

extern "C" uint8_t* tn_acl_encode(const float*, const float*, const int32_t*, const float*, const float*, uint32_t,
                                  uint32_t, float, uint32_t*);
extern "C" void tn_acl_free(void*);

using namespace tn::engine;
using namespace tn::engine::animation;

namespace {

constexpr uint32_t kNodes = 21, kKeys = 97;  // more than one 16-entry type word, and several segments
constexpr float kRate = 30;
// The shell is 10 cm and the precision 0.1 mm, so a rotation is off by at most about 1e-3 radians.
constexpr double kTranslation = 2e-4, kRotation = 2e-3, kScale = 2e-3;

/** What a node does: 0 still, 1 rotates, 2 also moves, 3 also scales. */
int kind(uint32_t node) { return static_cast<int>(node % 4); }

void pose(uint32_t node, double t, float* out) {
    const double a = kind(node) > 0 ? 0.6 * std::sin(1.7 * t + node) : 0, axis = node * 0.9;
    const double q[4] = {std::sin(a) * std::cos(axis), std::sin(a) * std::sin(axis), 0, std::cos(a)};
    for (int k = 0; k < 4; ++k) out[k] = static_cast<float>(q[k]);
    for (int k = 0; k < 3; ++k) {
        out[4 + k] = static_cast<float>(0.1 * k + (kind(node) > 1 ? 0.2 * std::sin(2.3 * t + k + node) : 0));
        out[7 + k] = static_cast<float>(kind(node) > 2 ? 1 + 0.1 * std::sin(t + k) : 1);
    }
}

struct Source {
    std::vector<uint8_t> bytes;
    std::vector<KeyframeTrack> ordinary, packed;
};

std::string nodeName(uint32_t n) { return "n" + std::to_string(n); }

std::vector<uint8_t> encode(uint32_t keys = kKeys) {
    std::vector<float> poses(std::size_t(keys) * kNodes * 10), drop(kNodes * 10), shell(kNodes, 0.1f), precision(kNodes, 1e-4f);
    std::vector<int32_t> parents(kNodes);
    for (uint32_t n = 0; n < kNodes; ++n) {
        parents[n] = n == 0 ? -1 : static_cast<int32_t>((n - 1) / 2);
        drop[n * 10 + 3] = drop[n * 10 + 7] = drop[n * 10 + 8] = drop[n * 10 + 9] = 1;
        for (uint32_t k = 0; k < keys; ++k) pose(n, k / kRate, &poses[(std::size_t(k) * kNodes + n) * 10]);
    }
    uint32_t size = 0;
    uint8_t* packed = tn_acl_encode(poses.data(), drop.data(), parents.data(), shell.data(), precision.data(), kNodes, keys, kRate, &size);
    CHECK(packed != nullptr);
    std::vector<uint8_t> out(packed, packed + size);
    tn_acl_free(packed);
    return out;
}

const Source& source() {
    static const Source result = [] {
        Source s;
        s.bytes = encode();
        std::string why;
        const auto clip = PackedClip::create(s.bytes, kNodes, why);
        CHECK(clip != nullptr);
        if (!clip) return std::printf("refused: %s\n", why.c_str()), s;
        static constexpr const char* kProperty[] = {".quaternion", ".position", ".scale"};
        for (uint32_t n = 0; n < kNodes; ++n)
            for (std::size_t c = 0; c < 3; ++c) {
                std::vector<double> times, values;
                for (uint32_t k = 0; k < kKeys; ++k) {
                    float v[10];
                    pose(n, k / kRate, v);
                    times.push_back(static_cast<float>(double(k) / kRate));
                    for (std::size_t i = 0; i < PackedClip::valueSize(c); ++i) values.push_back(v[(c == 0 ? 0 : c == 1 ? 4 : 7) + i]);
                }
                s.ordinary.emplace_back(nodeName(n) + kProperty[c], c == 0 ? TrackType::Quaternion : TrackType::Vector, times, values);
                s.packed.emplace_back(nodeName(n) + kProperty[c], clip, n * 3 + c);
            }
        return s;
    }();
    return result;
}

double limit(std::size_t channel) { return channel == 0 ? kRotation : channel == 1 ? kTranslation : kScale; }

/** The largest component difference; a quaternion and its negation are one rotation. */
double apart(const double* a, const double* b, std::size_t size) {
    double same = 0, flipped = 0;
    for (std::size_t i = 0; i < size; ++i) {
        same = std::max(same, std::abs(a[i] - b[i]));
        flipped = std::max(flipped, std::abs(a[i] + b[i]));
    }
    return size == 4 ? std::min(same, flipped) : same;
}

// Every channel at keys, between keys, at segment joins and outside the clip.
void poseCase() {
    const Source& s = source();
    if (s.packed.empty()) return;
    const PackedClip& clip = *s.packed[0].packed;
    CHECK(clip.keys() == kKeys);
    CHECK(clip.duration() == s.ordinary[0].times.back());
    CHECK(clip.times() == s.ordinary[0].times);
    double worst[3] = {};
    std::vector<double> out(kNodes * 12);
    PackedPose played(s.packed[0].packed);
    for (std::size_t slot = 0; slot < kNodes * 3; ++slot) played.setTarget(slot, &out[slot * 4]);
    // Its own keys, read as ordinary tracks: they play the same between keys too, along the arc.
    std::vector<KeyframeTrack> plain = s.packed;
    std::vector<std::unique_ptr<Interpolant>> authored, unpacked;
    for (const KeyframeTrack& track : s.ordinary) authored.push_back(track.createInterpolant());
    for (KeyframeTrack& track : plain) unpacked.push_back(track.unpack().createInterpolant());
    double join = 0;
    for (int step = -20; step < int(kKeys) * 4 + 20; ++step) {
        const double t = step / (4.0 * kRate);
        played.evaluate(t);
        for (std::size_t slot = 0; slot < s.ordinary.size(); ++slot) {
            const std::size_t size = PackedClip::valueSize(slot);
            worst[slot % 3] = std::max(worst[slot % 3], apart(authored[slot]->evaluate(t).data(), &out[slot * 4], size));
            join = std::max(join, apart(unpacked[slot]->evaluate(t).data(), &out[slot * 4], size));
        }
    }
    std::printf("packed %zu bytes; worst rotation %.2e translation %.2e scale %.2e\n", clip.bytes(), worst[0], worst[1], worst[2]);
    for (std::size_t c = 0; c < 3; ++c) CHECK(worst[c] < limit(c));
    CHECK(join < 1e-6);  // a float32 rounding step: decoding one slot alone may take another code path
    // Whatever order the times come in, the pose is the one a fresh player gives.
    std::mt19937 rng(3);
    for (int i = 0; i < 300; ++i) {
        const double t = i % 3 == 0 ? rng() % 1000 / 300.0 : i / (1.7 * kRate) * (i % 2 ? 1 : 0.98);
        std::vector<double> fresh(out.size());
        PackedPose alone(s.packed[0].packed);
        for (std::size_t slot = 0; slot < kNodes * 3; ++slot) alone.setTarget(slot, &fresh[slot * 4]);
        alone.evaluate(t);
        played.evaluate(t);
        CHECK(fresh == out);
    }
    // A dropped target is left alone, NaN is the clip's start.
    played.setTarget(0, nullptr);
    out[0] = 42;
    played.evaluate(std::nan(""));
    CHECK(out[0] == 42);
    for (double v : out) CHECK(std::isfinite(v));
}

struct Rig {
    std::shared_ptr<Object3D> root = std::make_shared<Object3D>();
    std::vector<std::shared_ptr<Object3D>> nodes;
    std::unique_ptr<AnimationMixer> mixer;
    std::shared_ptr<AnimationClip> base, second, additive;
    explicit Rig(const std::vector<KeyframeTrack>& tracks) {
        for (uint32_t n = 0; n < kNodes; ++n) {
            nodes.push_back(std::make_shared<Object3D>());
            nodes.back()->name = nodeName(n);
            (n == 0 ? *root : *nodes[(n - 1) / 2]).add(*nodes.back());
        }
        mixer = std::make_unique<AnimationMixer>(root);
        base = std::make_shared<AnimationClip>("base", -1, tracks);
        // Half of the same clip's tracks, as a layer that owns the upper body holds them.
        second = std::make_shared<AnimationClip>("second", -1, std::vector<KeyframeTrack>(tracks.begin(), tracks.begin() + long(tracks.size() / 2)));
        additive = std::make_shared<AnimationClip>("additive", -1, tracks, BlendMode::Additive);
    }
};

// Loops, ping-pong, reverse play, seeks, fades, two layers and additive blending on both forms.
void mixerCase() {
    const Source& s = source();
    if (s.packed.empty()) return;
    Rig a(s.ordinary), b(s.packed);
    CHECK(a.base->duration == b.base->duration);
    double worst[3] = {};
    for (int frame = 0; frame < 900; ++frame) {
        for (Rig* rig : {&a, &b}) {
            AnimationMixer& mixer = *rig->mixer;
            AnimationAction& base = *mixer.clipAction(rig->base);
            AnimationAction& second = *mixer.clipAction(rig->second);
            AnimationAction& additive = *mixer.clipAction(rig->additive);
            if (frame == 0) base.play();
            if (frame == 120) second.reset().setLoop(Loop::PingPong, 1e9).play().crossFadeFrom(base, 0.4, false);
            if (frame == 260) base.reset().play().crossFadeFrom(second, 0.3, true);
            if (frame == 340) base.timeScale = -1.3;
            if (frame == 450) base.time = b.base->duration;
            if (frame == 451) base.time = 31.5 / kRate;
            if (frame == 500) additive.setEffectiveWeight(0.4).play();
            if (frame == 640) additive.stop();
            if (frame == 700) base.stop();
            if (frame == 720) base.reset().play();
            mixer.update(frame % 7 == 0 ? 0.031 : 0.0167);
        }
        CHECK(std::abs(a.mixer->clipAction(a.base)->time - b.mixer->clipAction(b.base)->time) < 1e-12);
        for (uint32_t n = 0; n < kNodes; ++n) {
            const auto qa = a.nodes[n]->quaternion.toArray(), qb = b.nodes[n]->quaternion.toArray();
            const auto pa = a.nodes[n]->position.toArray(), pb = b.nodes[n]->position.toArray();
            const auto sa = a.nodes[n]->scale.toArray(), sb = b.nodes[n]->scale.toArray();
            worst[0] = std::max(worst[0], apart(qa.data(), qb.data(), 4));
            worst[1] = std::max(worst[1], apart(pa.data(), pb.data(), 3));
            worst[2] = std::max(worst[2], apart(sa.data(), sb.data(), 3));
        }
    }
    std::printf("mixed: worst rotation %.2e translation %.2e scale %.2e\n", worst[0], worst[1], worst[2]);
    for (std::size_t c = 0; c < 3; ++c) CHECK(worst[c] < 2 * limit(c));
}

// What JavaScript reads is the keys; an edit turns that one track into an ordinary one.
// A bone at rest reads the same bits at every time. A last digit that wanders marks it moved, and its
// matrices and shadows are redone each frame.
void restCase() {
    const Source& s = source();
    if (s.packed.empty()) return;
    std::size_t resting = 0;
    for (const KeyframeTrack& track : s.packed) {
        const std::vector<double> keys = track.keyValues();
        const std::size_t size = track.valueSize();
        bool still = true;
        for (std::size_t i = size; i < keys.size(); ++i) still = still && keys[i] == keys[i - size];
        if (!still) continue;
        ++resting;
        PackedPose pose(track.packed);
        std::vector<double> out(size);
        pose.setTarget(track.slot, out.data());
        for (int step = 0; step < 997; ++step) {
            pose.evaluate(track.lastTime() * step / 996);
            CHECK(std::equal(out.begin(), out.end(), keys.begin()));
        }
    }
    CHECK(resting > 0);
}

void editCase() {
    const Source& s = source();
    if (s.packed.empty()) return;
    KeyframeTrack track = s.packed[3], other = track;  // node 1's rotation
    CHECK(track.valueSize() == 4 && track.times.empty() && track.lastTime() == s.ordinary[3].times.back());
    const std::vector<double> values = track.keyValues();
    CHECK(values.size() == kKeys * 4);
    for (std::size_t k = 0; k < kKeys; ++k) CHECK(apart(&values[k * 4], &s.ordinary[3].values[k * 4], 4) < kRotation);
    CHECK(track.packed && track.values.empty());  // reading decodes a copy and keeps nothing
    track.unpack();
    CHECK(!track.packed && track.values == values && track.times == s.ordinary[3].times);
    CHECK(other.packed);
    CHECK(track.unpack().values == values);
}

// Two tracks of one clip on one property take turns, as three's do, whatever form they are in.
void sharedPropertyCase() {
    const Source& s = source();
    if (s.packed.empty()) return;
    const auto twice = [](std::vector<KeyframeTrack> tracks) {
        tracks[7].name = tracks[4].name;  // node 2's position also drives node 1
        return tracks;
    };
    Rig a(twice(s.ordinary)), b(twice(s.packed));
    double worst = 0;
    for (int frame = 0; frame < 200; ++frame) {
        for (Rig* rig : {&a, &b}) {
            rig->mixer->clipAction(rig->base)->play();
            rig->mixer->update(0.02);
        }
        for (uint32_t n = 0; n < kNodes; ++n)
            worst = std::max(worst, apart(a.nodes[n]->position.toArray().data(), b.nodes[n]->position.toArray().data(), 3));
    }
    CHECK(worst < kTranslation);
}

// One set of packed keys on two bones, as a game that clones a track and renames it makes: both move.
void clonedTrackCase() {
    const Source& s = source();
    if (s.packed.empty()) return;
    const auto cloned = [](const std::vector<KeyframeTrack>& all) {
        std::vector<KeyframeTrack> tracks{all[4], all[4], all[3], all[3]};  // node 1's position and rotation
        tracks[1].name = all[7].name;  // and node 2's
        tracks[3].name = all[6].name;
        return tracks;
    };
    Rig a(cloned(s.ordinary)), b(cloned(s.packed));
    double worst = 0, moved = 0;
    for (int frame = 0; frame < 200; ++frame) {
        for (Rig* rig : {&a, &b}) {
            rig->mixer->clipAction(rig->base)->play();
            if (frame == 90) rig->mixer->clipAction(rig->base)->stop();  // lends the bindings back, then binds again
            rig->mixer->update(0.02);
        }
        for (uint32_t n = 1; n < 3; ++n) {
            worst = std::max(worst, apart(a.nodes[n]->position.toArray().data(), b.nodes[n]->position.toArray().data(), 3));
            worst = std::max(worst, apart(a.nodes[n]->quaternion.toArray().data(), b.nodes[n]->quaternion.toArray().data(), 4));
            for (double v : a.nodes[n]->position.toArray()) moved = std::max(moved, std::abs(v));
        }
    }
    CHECK(moved > 0);
    CHECK(worst < std::max(kTranslation, kRotation));
}

/** Stamps the size and hash a hostile file would carry, so only the structural checks are left. */
void reseal(std::vector<uint8_t>& bytes) {
    if (bytes.size() < 8) return;
    const uint32_t size = static_cast<uint32_t>(bytes.size()), hash = acl::hash32(bytes.data() + 8, bytes.size() - 8);
    std::memcpy(bytes.data(), &size, 4);
    std::memcpy(bytes.data() + 4, &hash, 4);
}

void corruptCase() {
    const std::vector<uint8_t> sound = encode();
    std::string why;
    std::vector<double> out(kNodes * 12);
    std::vector<int32_t> at;
    for (std::size_t slot = 0; slot < kNodes * 3; ++slot) at.push_back(static_cast<int32_t>(slot * 4));
    CHECK(PackedClip::create(sound, kNodes, why) != nullptr);
    CHECK(PackedClip::create({}, kNodes, why) == nullptr);
    CHECK(PackedClip::create(sound, kNodes - 1, why) == nullptr);
    CHECK(PackedClip::create(sound, kNodes + 1, why) == nullptr);
    for (std::size_t length = 0; length < sound.size(); length += 1 + length / 9) {
        std::vector<uint8_t> cut(sound.begin(), sound.begin() + long(length));
        CHECK(PackedClip::create(cut, kNodes, why) == nullptr);
        reseal(cut);
        CHECK(PackedClip::create(cut, kNodes, why) == nullptr);
    }
    {
        std::vector<uint8_t> flipped = sound;
        flipped[sound.size() / 2] ^= 1;
        CHECK(PackedClip::create(flipped, kNodes, why) == nullptr);
        CHECK(why == "tag, version or hash");
    }
    // Each word of the headers and tables set to a hostile value, with a valid hash: refused, or harmless.
    const auto survive = [&](std::vector<uint8_t> bytes) {
        reseal(bytes);
        const auto clip = PackedClip::create(bytes, kNodes, why);
        if (!clip) return false;
        for (std::size_t key : {std::size_t(0), std::size_t(1), clip->keys() / 2, clip->keys() - 1}) clip->decode(key, out.data(), at);
        return true;
    };
    std::size_t refused = 0, tried = 0;
    for (std::size_t at = 8; at + 4 <= std::min<std::size_t>(sound.size(), 400); at += 4)
        for (uint32_t value : {0u, 1u, 0x7fffffffu, 0x80000000u, 0xffffffffu, uint32_t(sound.size())}) {
            std::vector<uint8_t> bytes = sound;
            uint32_t was;
            std::memcpy(&was, &bytes[at], 4);
            if (was == value) continue;
            std::memcpy(&bytes[at], &value, 4);
            ++tried;
            refused += !survive(std::move(bytes));
        }
    std::mt19937 rng(7);
    for (int i = 0; i < 20000; ++i) {
        std::vector<uint8_t> bytes = sound;
        for (unsigned n = 1 + rng() % 3; n > 0; --n) {
            // Half of the edits land in the tables, where the offsets and counts are.
            const std::size_t at = 8 + rng() % ((rng() & 1 ? std::min<std::size_t>(bytes.size(), 400) : bytes.size()) - 8);
            bytes[at] = static_cast<uint8_t>(rng());
        }
        if (rng() % 8 == 0) bytes.resize(8 + rng() % bytes.size());
        ++tried;
        refused += !survive(std::move(bytes));
    }
    std::printf("corrupt: %zu of %zu refused, the rest sampled inside their buffer\n", refused, tried);
    CHECK(refused > 0);
}

std::vector<uint8_t> glb(const std::string& rigNodes, const std::string& extension, std::vector<uint8_t> bin) {
    std::string nodes;
    for (uint32_t n = 0; n < kNodes; ++n) {
        std::string children;
        for (uint32_t c = 2 * n + 1; c <= 2 * n + 2 && c < kNodes; ++c) children += (children.empty() ? "" : ",") + std::to_string(c);
        nodes += (n ? ",{\"name\":\"" : "{\"name\":\"") + nodeName(n) + "\"" + (children.empty() ? "" : ",\"children\":[" + children + "]") + "}";
    }
    while (bin.size() % 4) bin.push_back(0);
    const std::string length = std::to_string(bin.size());
    std::string json = R"({"asset":{"version":"2.0"},"extensionsUsed":["TN_animation_acl"],"extensionsRequired":["TN_animation_acl"],)"
        R"("extensions":{"TN_animation_acl":{"rigs":[{"nodes":)" + rigNodes + R"(}]}},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[)" + nodes +
        R"(],"animations":[{"name":"walk","channels":[],"samplers":[],"extensions":{"TN_animation_acl":)" + extension +
        R"(}}],"buffers":[{"byteLength":)" + length + R"(}],"bufferViews":[{"buffer":0,"byteLength":)" + length + "}]}";
    while (json.size() % 4) json += ' ';
    std::vector<uint8_t> out;
    const auto word = [&](uint32_t v) { for (int i = 0; i < 4; ++i) out.push_back(uint8_t(v >> (8 * i))); };
    word(0x46546c67), word(2), word(uint32_t(12 + 8 + json.size() + 8 + bin.size()));
    word(uint32_t(json.size())), word(0x4e4f534a), out.insert(out.end(), json.begin(), json.end());
    word(uint32_t(bin.size())), word(0x004e4942), out.insert(out.end(), bin.begin(), bin.end());
    return out;
}

void gltfCase() {
    std::string all = "[";
    for (uint32_t n = 0; n < kNodes; ++n) all += (n ? "," : "") + std::to_string(n);
    all += "]";
    std::vector<uint8_t> bytes = encode();
    // The view's length is exact in a cooked file; pad ahead of the masks so this one's is too.
    std::vector<uint8_t> bin = bytes;
    bin.insert(bin.end(), kNodes, 1);
    bin[bytes.size() + 2] = 6;
    bin[bytes.size() + 5] = 0;
    const std::string good = R"({"rig":0,"bufferView":0})";
    const auto load = [&](const std::string& nodes, const std::string& extension, const std::vector<uint8_t>& data) {
        const auto file = glb(nodes, extension, data);
        return gltf::load(file);
    };
    if (bin.size() % 4 == 0) {
        const auto result = load(all, good, bin);
        if (!result.error.empty()) std::printf("%s\n", result.error.c_str());
        CHECK(result.error.empty() && result.animations.size() == 1);
        if (result.animations.size() == 1) {
            const AnimationClip& clip = *result.animations[0];
            CHECK(clip.name == "walk" && clip.tracks.size() == kNodes);
            CHECK(clip.duration == source().ordinary[0].times.back());
            CHECK(clip.tracks[0].name == "n0.quaternion" && clip.tracks[2].name == "n2.position" && clip.tracks[3].name == "n2.scale");
            CHECK(clip.tracks[0].packed && clip.tracks[0].packed == clip.tracks[1].packed);
        }
    } else CHECK(!"fixture is not a multiple of four bytes");
    const std::string refused[][2] = {
        {all, R"({"rig":1,"bufferView":0})"}, {all, R"({"rig":0,"bufferView":4})"}, {all, R"({"bufferView":0})"}, {all, R"({"rig":0})"},
        {all, "{}"}, {"[]", good}, {"[0,1,2]", good}, {"7", good}, {"[99" + all.substr(2), good}, {"[-1" + all.substr(2), good}};
    for (const auto& [nodes, extension] : refused) {
        const auto result = load(nodes, extension, bin);
        if (result.error.rfind("TN_NATIVE_GLTF_ANIMATION_ACL_INVALID", 0) != 0)
            std::printf("rig %.20s extension %s: %s\n", nodes.c_str(), extension.c_str(), result.error.c_str());
        CHECK(result.error.rfind("TN_NATIVE_GLTF_ANIMATION_ACL_INVALID", 0) == 0);
    }
    std::vector<uint8_t> channels = bin;
    channels.back() = 9;
    CHECK(load(all, good, channels).error.find("channels") != std::string::npos);
    CHECK(load(all, good, {1, 2, 3, 4}).error.find("length") != std::string::npos);
}

} // namespace

TN_TEST_MAIN({"pose", poseCase}, {"mixer", mixerCase}, {"rest", restCase}, {"edit", editCase}, {"shared_property", sharedPropertyCase}, {"cloned_track", clonedTrackCase},
             {"corrupt", corruptCase}, {"gltf", gltfCase})
