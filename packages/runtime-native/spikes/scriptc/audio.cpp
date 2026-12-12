#include "mystral/audio/audio_context.h"
#include <memory>
#include <unordered_map>

namespace {
using namespace mystral::audio;
struct Voice {
    uint32_t bus;
    std::unique_ptr<GainNode> gain;
    std::unique_ptr<AudioBufferSourceNode> source;
};
struct Mixer {
    AudioContext context;
    uint32_t next = 0;
    std::unordered_map<uint32_t, std::shared_ptr<AudioBuffer>> buffers;
    std::unordered_map<uint32_t, std::unique_ptr<GainNode>> buses;
    std::unordered_map<uint32_t, Voice> voices;
    ~Mixer() { context.close(); }

    void collect(uint32_t bus = 0) {
        for (auto it = voices.begin(); it != voices.end();) {
            auto& v = it->second;
            if (v.bus == bus || !v.source->isPlaying()) {
                // Synchronize with renderBlock even if the source ended in this block.
                context.unregisterSource(v.source.get());
                it = voices.erase(it);
            } else ++it;
        }
    }
};

Mixer& mixer() {
    static Mixer audio;
    return audio;
}
}

extern "C" uint32_t playerAudioBus() {
    auto& m = mixer();
    if (!m.context.hasOutput()) return 0;
    if (m.context.state() != AudioContext::State::Running) m.context.resume();
    auto gain = m.context.createGain();
    gain->connect(m.context.destination());
    m.buses.emplace(++m.next, std::move(gain));
    return m.next;
}
extern "C" uint32_t playerAudioDecode(const uint8_t* bytes, size_t size) {
    auto& m = mixer();
    auto buffer = decodeAudioFile(bytes, size, m.context.sampleRate());
    if (!buffer) return 0;
    m.buffers.emplace(++m.next, std::move(buffer));
    return m.next;
}
extern "C" uint32_t playerAudioPlay(uint32_t bus, uint32_t buffer, bool loop, double volume, double rate) {
    auto& m = mixer();
    if (!m.buses.contains(bus) || !m.buffers.contains(buffer)) return 0;
    m.collect();
    Voice v{bus, m.context.createGain(), m.context.createBufferSource()};
    v.gain->gain().setValue(volume);
    v.gain->connect(m.buses.at(bus).get());
    v.source->connect(v.gain.get());
    v.source->setLoop(loop);
    v.source->setBuffer(m.buffers.at(buffer));
    v.source->setPlaybackRate(rate);
    v.source->start();
    m.voices.emplace(++m.next, std::move(v));
    return m.next;
}
extern "C" void playerAudioGain(uint32_t voice, double volume) {
    auto& m = mixer();
    if (auto v = m.voices.find(voice); v != m.voices.end())
        v->second.gain->gain().setTargetAtTime(volume, m.context.currentTime(), 0.01);
}
extern "C" void playerAudioRate(uint32_t voice, double rate) {
    auto& m = mixer();
    if (auto v = m.voices.find(voice); v != m.voices.end()) v->second.source->setPlaybackRate(rate);
}
extern "C" void playerAudioLevel(uint32_t bus, double volume, double fade) {
    auto& m = mixer();
    auto& gain = m.buses.at(bus)->gain();
    const auto now = m.context.currentTime();
    if (fade > 0) {
        gain.setValueAtTime(gain.valueAtTime(now), now);
        gain.linearRampToValueAtTime(volume, now + fade);
    } else gain.setTargetAtTime(volume, now, 0.015);
}
extern "C" void playerAudioDispose(uint32_t bus) {
    auto& m = mixer();
    m.collect(bus);
    m.buses.erase(bus);
}
extern "C" void playerAudioPaused(bool paused) {
    if (paused) mixer().context.suspend();
    else mixer().context.resume();
}
extern "C" void playerAudioClose() {
    auto& m = mixer();
    m.context.close();
    m.voices.clear();
    m.buffers.clear();
    m.buses.clear();
}
