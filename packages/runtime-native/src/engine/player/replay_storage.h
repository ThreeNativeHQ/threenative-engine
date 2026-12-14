#pragma once

#include <chrono>
#include <stdexcept>
#include "engine/foundation/flags.h"
#include "engine/renderer/renderer.h"

namespace tn::engine::player {

// A submitted map can still be on the device when the completion queue is empty.
// Only untimed replay compares landing counts at exact ticks. Live and timed draws stay asynchronous.
inline void drainReplayStorage(Renderer& renderer, const unsigned& pending) {
    if (!pending || !flags::read<flags::ReplayDrainStorage>()) return;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
    while (pending) {
        renderer.poll();
        renderer.events().drain();
        if (pending && std::chrono::steady_clock::now() >= deadline)
            throw std::runtime_error("TN_REPLAY_STORAGE_TIMEOUT");
    }
}

}  // namespace tn::engine::player
