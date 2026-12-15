#include "mystral/audio/audio_context.h"
#include <algorithm>
#include <cstring>
#include <memory>
#include <unordered_map>

namespace {
using namespace mystral::audio;
struct Voice {
    uint32_t bus;
    std::unique_ptr<GainNode> gain;
    std::unique_ptr<AudioBufferSourceNode> source;
    std::unique_ptr<BiquadFilterNode> filter;
    std::unique_ptr<PannerNode> panner;
    double rate;
    bool paused;
};
struct Mixer {
    AudioContext context;
    uint32_t next = 0;
    std::unordered_map<uint32_t, std::shared_ptr<AudioBuffer>> buffers;
    std::unordered_map<uint32_t, std::unique_ptr<GainNode>> buses;
    std::unordered_map<uint32_t, std::unique_ptr<DynamicsCompressorNode>> compressors;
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
extern "C" void playerAudioCompress(uint32_t bus, double threshold, double knee, double ratio, double attack, double release) {
    auto& m = mixer();
    auto compressor = m.context.createDynamicsCompressor();
    compressor->threshold().setValue(threshold);
    compressor->knee().setValue(knee);
    compressor->ratio().setValue(ratio);
    compressor->attack().setValue(attack);
    compressor->release().setValue(release);
    compressor->connect(m.buses.at(bus).get());
    m.compressors.emplace(bus, std::move(compressor));
}
extern "C" uint32_t playerAudioDecode(const uint8_t* bytes, size_t size) {
    auto& m = mixer();
    auto buffer = decodeAudioFile(bytes, size, m.context.sampleRate());
    if (!buffer) return 0;
    m.buffers.emplace(++m.next, std::move(buffer));
    return m.next;
}
extern "C" uint32_t playerAudioCreate(double sampleRate, uint32_t channels, uint32_t length) {
    auto& m = mixer();
    auto buffer = std::make_shared<AudioBuffer>(static_cast<float>(sampleRate), static_cast<int>(channels), static_cast<size_t>(length));
    m.buffers.emplace(++m.next, std::move(buffer));
    return m.next;
}
extern "C" void playerAudioFill(uint32_t buffer, uint32_t channel, const uint8_t* bytes, size_t size) {
    auto& m = mixer();
    auto found = m.buffers.find(buffer);
    if (found == m.buffers.end() || static_cast<int>(channel) >= found->second->numberOfChannels()) return;
    float* data = found->second->getChannelData(static_cast<int>(channel));
    if (data == nullptr) return;
    const size_t count = std::min(size / sizeof(float), found->second->length());
    std::memcpy(data, bytes, count * sizeof(float));
}
extern "C" uint32_t playerAudioPlay(uint32_t bus, uint32_t buffer, bool loop, double volume, double rate, double lowpass, bool paused,
                                    double fade, bool positional, double refDistance, double rolloff) {
    auto& m = mixer();
    if (!m.buses.contains(bus) || !m.buffers.contains(buffer)) return 0;
    m.collect();
    Voice v{bus, m.context.createGain(), m.context.createBufferSource(), nullptr, nullptr, rate, paused};
    // As core's AudioBus: a fade ramps the voice in from silence, otherwise it starts at volume.
    if (fade > 0) {
        const auto now = m.context.currentTime();
        v.gain->gain().setValueAtTime(0, now);
        v.gain->gain().linearRampToValueAtTime(volume, now + fade);
    } else v.gain->gain().setValue(volume);
    AudioNode* out = m.compressors.contains(bus) ? static_cast<AudioNode*>(m.compressors.at(bus).get()) : m.buses.at(bus).get();
    if (positional) {
        // three's PositionalAudio: gain into a panner, inverse distance model.
        v.panner = m.context.createPanner();
        v.panner->setRefDistance(static_cast<float>(refDistance));
        v.panner->setRolloffFactor(static_cast<float>(rolloff));
        v.panner->connect(out);
        v.gain->connect(v.panner.get());
    } else v.gain->connect(out);
    if (lowpass > 0 && lowpass < 20000) {
        v.filter = m.context.createBiquadFilter();
        v.filter->frequency().setValue(lowpass);
        v.filter->connect(v.gain.get());
        v.source->connect(v.filter.get());
    } else v.source->connect(v.gain.get());
    v.source->setLoop(loop);
    v.source->setBuffer(m.buffers.at(buffer));
    v.source->setPlaybackRate(paused ? 0 : rate);
    v.source->start();
    m.voices.emplace(++m.next, std::move(v));
    return m.next;
}
extern "C" void playerAudioGain(uint32_t voice, double volume, double tau) {
    auto& m = mixer();
    if (auto v = m.voices.find(voice); v != m.voices.end())
        v->second.gain->gain().setTargetAtTime(volume, m.context.currentTime(), tau);
}
extern "C" double playerAudioDuration(uint32_t buffer) {
    auto& m = mixer();
    auto found = m.buffers.find(buffer);
    return found == m.buffers.end() ? -1 : found->second->duration();
}
extern "C" double playerAudioTime() { return mixer().context.currentTime(); }
extern "C" void playerAudioTarget(uint32_t voice, double value, double start, double tau) {
    auto& m = mixer();
    if (auto v = m.voices.find(voice); v != m.voices.end())
        v->second.gain->gain().setTargetAtTime(value, start, tau);
}
extern "C" void playerAudioPosition(uint32_t voice, double x, double y, double z) {
    auto& m = mixer();
    if (auto v = m.voices.find(voice); v != m.voices.end() && v->second.panner)
        v->second.panner->setPosition(static_cast<float>(x), static_cast<float>(y), static_cast<float>(z));
}
extern "C" void playerAudioListener(double x, double y, double z, double fx, double fy, double fz, double ux, double uy, double uz) {
    auto& c = mixer().context;
    c.setListenerPosition(static_cast<float>(x), static_cast<float>(y), static_cast<float>(z));
    c.setListenerOrientation(static_cast<float>(fx), static_cast<float>(fy), static_cast<float>(fz),
                             static_cast<float>(ux), static_cast<float>(uy), static_cast<float>(uz));
}
extern "C" void playerAudioRate(uint32_t voice, double rate) {
    auto& m = mixer();
    if (auto v = m.voices.find(voice); v != m.voices.end()) {
        v->second.rate = rate;
        if (!v->second.paused) v->second.source->setPlaybackRate(rate);
    }
}
extern "C" void playerAudioHold(uint32_t bus, bool paused) {
    for (auto& [id,v] : mixer().voices) if (v.bus == bus) {
        v.paused = paused;
        v.source->setPlaybackRate(paused ? 0 : v.rate);
    }
}
extern "C" uint32_t playerAudioCount(uint32_t bus, uint32_t voice) {
    auto& m = mixer();
    m.collect();
    uint32_t count = 0;
    for (auto& [id,v] : m.voices)
        if (v.bus == bus && (!voice || (voice == id && !v.paused))) ++count;
    return count;
}
extern "C" bool playerAudioStop(uint32_t bus, uint32_t voice) {
    auto& m = mixer();
    if (!voice) { m.collect(bus); return true; }
    auto v = m.voices.find(voice);
    if (v == m.voices.end() || v->second.bus != bus) return false;
    m.context.unregisterSource(v->second.source.get());
    m.voices.erase(v);
    return true;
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
    m.compressors.erase(bus);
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
    m.compressors.clear();
    m.buses.clear();
}
