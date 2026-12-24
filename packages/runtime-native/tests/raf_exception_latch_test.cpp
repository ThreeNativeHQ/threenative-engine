// A throwing requestAnimationFrame callback is reported by the JS engine and leaves its
// host-side exception latch set. The runtime must consume that latch at the frame callback
// boundary: otherwise the next frame's WebGPU transaction (a surface texture wrapper install
// included) sees a stale exception and returns undefined.
//
// Headless, no GPU: the latch is the observable contract of this test.

#include "mystral/runtime.h"
#include "../src/webgpu/bindings_state.h"

#include <iostream>
#include <string>

int main() {
    mystral::RuntimeConfig config;
    config.width = 1;
    config.height = 1;
    config.noSdl = true;

    auto runtime = mystral::Runtime::create(config);
    if (!runtime) {
        std::cerr << "could not create headless native runtime\n";
        return 1;
    }
    auto* state =
        static_cast<mystral::webgpu::BindingsState*>(runtime->getWebGPUBindingsState());
    if (!state || !state->engine) {
        std::cerr << "headless runtime has no JS engine or WebGPU bindings state\n";
        return 1;
    }
    auto* engine = state->engine;

    if (!engine->evalScript(R"JS((() => {
        globalThis.__tnRafLatchThrew = false;
        globalThis.__tnRafLatchNextFrame = false;
        requestAnimationFrame(() => {
            globalThis.__tnRafLatchThrew = true;
            throw new Error("injected rAF callback failure");
        });
    })())JS", "raf-exception-latch-first-frame.js")) {
        std::cerr << "could not schedule the throwing frame\n";
        return 1;
    }

    runtime->pollEvents();
    const auto threw = engine->getGlobalProperty("__tnRafLatchThrew");
    if (!engine->isBoolean(threw) || !engine->toBoolean(threw)) {
        std::cerr << "the throwing rAF callback did not run\n";
        return 1;
    }
    engine->freeHandle(threw);

    if (engine->hasException()) {
        std::cerr << "failed rAF callback left the engine exception latch set: "
                  << engine->getException() << '\n';
        return 1;
    }

    if (!engine->evalScript(R"JS((() => {
        requestAnimationFrame(() => {
            globalThis.__tnRafLatchNextFrame = true;
        });
    })())JS", "raf-exception-latch-next-frame.js")) {
        std::cerr << "could not schedule the next frame\n";
        return 1;
    }

    runtime->pollEvents();
    const auto ran = engine->getGlobalProperty("__tnRafLatchNextFrame");
    if (!engine->isBoolean(ran) || !engine->toBoolean(ran)) {
        std::cerr << "the frame after a failed rAF callback did not run\n";
        return 1;
    }
    engine->freeHandle(ran);
    if (engine->hasException()) {
        std::cerr << "the frame after a failed rAF callback raised an exception: "
                  << engine->getException() << '\n';
        return 1;
    }

    std::cout << "rAF exception latch contract passed\n";
    return 0;
}
