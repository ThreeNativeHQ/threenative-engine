// DOM dispatch must survive the frame boundary that clears frame handles.
//
// setupDOMEvents() captures the document and window handles by value inside the
// dispatchEvent lambdas. clearFrameHandles() deletes every unprotected persistent at
// the end of each frame, so an unprotected capture dangles and the next dispatch
// re-enters V8 through freed memory — the PRD-167 SIGSEGV inside
// UpdateDescriptorForValue. This test crosses one frame boundary and then dispatches
// on both targets, asserting each listener ran with its target identity intact.

#include "mystral/runtime.h"
#include "mystral/fs/async_file.h"
#include "mystral/js/engine.h"
#include "mystral/platform/window.h"
#include "../src/webgpu/bindings_state.h"

#include <SDL3/SDL.h>

#include <filesystem>
#include <fstream>

#include <iostream>

using mystral::Runtime;
using mystral::RuntimeConfig;

// X043: the file reader outlives a runtime. A read that is pending when its runtime is destroyed
// must complete during that shutdown, or the next runtime runs a callback of the destroyed one.
static bool fileReadsEndWithTheirRuntime(const RuntimeConfig& config) {
    const auto path = std::filesystem::temp_directory_path() / "tn-file-read-lifetime.bin";
    std::ofstream(path) << "data";
    const std::string read =
        "__readFileRangeAsync('" + path.generic_string() + "', 0, 4, (data) => { globalThis.__read = !!data; })";

    auto first = Runtime::create(config);
    if (!first || !first->evalScript(read.c_str(), "read-in-first-runtime")) return false;
    // Queued after the first runtime's read, so it tells whether that shutdown delivered both.
    bool delivered = false;
    mystral::fs::getAsyncFileReader().readFile(
        path.string(), [&delivered](std::vector<uint8_t>, std::string) { delivered = true; });
    first.reset();
    if (!delivered) {
        std::cerr << "FAILED: a read was still pending after its runtime was destroyed\n";
        return false;
    }

    auto second = Runtime::create(config);
    if (!second || !second->evalScript(read.c_str(), "read-in-second-runtime")) return false;
    for (int frame = 0; frame < 2000; ++frame) {
        second->pollEvents();
        SDL_Delay(1);
        if (second->evalScript("if (!globalThis.__read) throw new Error('pending')", "read-check")) {
            std::filesystem::remove(path);
            return true;
        }
    }
    std::cerr << "FAILED: the second runtime never got its own read\n";
    return false;
}

int main() {
    RuntimeConfig config;
    config.noSdl = true;
    config.width = 64;
    config.height = 64;
    if (!fileReadsEndWithTheirRuntime(config)) return 1;
    auto runtime = Runtime::create(config);
    if (!runtime) {
        std::cerr << "FAILED: runtime creation\n";
        return 1;
    }

    const char* setup = R"JS(
        globalThis.__windowBlur = [];
        globalThis.__documentPing = [];
        window.addEventListener('blur', (event) => {
            __windowBlur.push({
                targetIsWindow: event.target === window,
                currentTargetIsWindow: event.currentTarget === window,
            });
        });
        document.addEventListener('ping', (event) => {
            __documentPing.push({
                targetIsDocument: event.target === document,
                currentTargetIsDocument: event.currentTarget === document,
            });
        });
    )JS";
    if (!runtime->evalScript(setup, "dom-dispatch-lifetime-setup")) {
        std::cerr << "FAILED: setup eval\n";
        return 1;
    }

    // One frame: ends with clearFrameHandles(), which before the fix deleted the
    // backing persistents of the window and document handles captured above.
    runtime->pollEvents();

    // The checks run inside the script; any failed identity lands in process.exit(1)
    // with a console line naming it, because a wrong `target` here is exactly how the
    // host corrupts game state without crashing.
    const char* checkedDispatch = R"JS(
        (() => {
            const prevented = window.dispatchEvent(new Event('blur'));
            document.dispatchEvent(new Event('ping'));
            const w = __windowBlur[0] ?? {};
            const d = __documentPing[0] ?? {};
            const failures = [];
            if (__windowBlur.length !== 1) failures.push('window listener calls: ' + __windowBlur.length);
            if (w.targetIsWindow !== true) failures.push('event.target is not window');
            if (w.currentTargetIsWindow !== true) failures.push('event.currentTarget is not window');
            if (__documentPing.length !== 1) failures.push('document listener calls: ' + __documentPing.length);
            if (d.targetIsDocument !== true) failures.push('event.target is not document');
            if (d.currentTargetIsDocument !== true) failures.push('event.currentTarget is not document');
            if (prevented !== true) failures.push('dispatchEvent did not report default not prevented');
            if (failures.length > 0) {
                console.error('[dom-dispatch-lifetime] ' + failures.join('; '));
                process.exit(1);
            }
            return true;
        })()
    )JS";
    if (!runtime->evalScript(checkedDispatch, "dom-dispatch-lifetime-dispatch")) {
        std::cerr << "FAILED: dispatch eval threw\n";
        return 1;
    }
    if (runtime->getExitCode() != 0) {
        std::cerr << "FAILED: identity checks after the frame boundary, exit "
                  << runtime->getExitCode() << "\n";
        return 1;
    }

    std::cout << "[dom-dispatch-lifetime] window and document dispatch survived clearFrameHandles"
              << std::endl;
    // Input: a fast mouse sends many moves a frame. They arrive as one, and cost nothing when no
    // listener wants them.
    if (!SDL_InitSubSystem(SDL_INIT_EVENTS)) {
        std::cerr << "FAILED: SDL events " << SDL_GetError() << "\n";
        return 1;
    }
    auto* engine = static_cast<mystral::webgpu::BindingsState*>(runtime->getWebGPUBindingsState())->engine;
    const auto push = [](Uint32 type, float x, float xrel) {
        SDL_Event event{};
        event.type = type;
        if (type == SDL_EVENT_MOUSE_MOTION) {
            event.motion.x = x;
            event.motion.xrel = xrel;
        } else {
            event.button.x = x;
            event.button.button = SDL_BUTTON_LEFT;
        }
        SDL_PushEvent(&event);
    };
    const auto burst = [&]() {
        for (int i = 1; i <= 16; ++i) push(SDL_EVENT_MOUSE_MOTION, i, 1);
        push(SDL_EVENT_MOUSE_BUTTON_DOWN, 16, 0);
        for (int i = 17; i <= 32; ++i) push(SDL_EVENT_MOUSE_MOTION, i, 1);
        mystral::platform::pollEvents();
    };
    engine->clearFrameHandles();
    const size_t idleBefore = engine->outstandingHandleCount();
    burst();
    const size_t idleHandles = engine->outstandingHandleCount() - idleBefore;
    engine->clearFrameHandles();

    if (!runtime->evalScript(R"JS(
        globalThis.__seen = [];
        for (const type of ['mousemove', 'mousedown']) {
            window.addEventListener(type, (e) => {
                e.preventDefault();
                e.stopPropagation();
                __seen.push(type + ':' + e.clientX + ':' + e.movementX);
            });
        }
    )JS", "dom-input-listeners")) return 1;
    burst();
    std::cout << "[input] handles with no listener=" << idleHandles << std::endl;
    if (!runtime->evalScript(R"JS(
        console.log('[input] deliveries=' + __seen.join(' '));
        if (__seen.join(' ') !== 'mousemove:16:16 mousedown:16:0 mousemove:32:16') {
            throw new Error('moves were not merged in order');
        }
    )JS", "dom-input-check")) {
        std::cerr << "FAILED: mouse moves\n";
        return 1;
    }
    if (idleHandles != 0) {
        std::cerr << "FAILED: events nobody listens for still cost " << idleHandles << " handles\n";
        return 1;
    }
    std::cout << "[input] merged and idle-free" << std::endl;
    // Gamepads: a pad that did not move is the same snapshot, not a new tree of objects each tick.
    if (!SDL_InitSubSystem(SDL_INIT_GAMEPAD)) {
        std::cerr << "FAILED: SDL gamepad " << SDL_GetError() << "\n";
        return 1;
    }
    SDL_VirtualJoystickDesc pad;
    SDL_INIT_INTERFACE(&pad);
    pad.type = SDL_JOYSTICK_TYPE_GAMEPAD;
    pad.naxes = SDL_GAMEPAD_AXIS_COUNT;
    pad.nbuttons = SDL_GAMEPAD_BUTTON_COUNT;
    pad.name = "tn-virtual-pad";
    const SDL_JoystickID padId = SDL_AttachVirtualJoystick(&pad);
    if (!padId) {
        std::cerr << "FAILED: virtual pad " << SDL_GetError() << "\n";
        return 1;
    }
    mystral::platform::pollEvents();
    if (!runtime->evalScript(R"JS(
        const first = navigator.getGamepads()[0];
        if (!first || !first.connected) throw new Error('no virtual pad');
        const second = navigator.getGamepads()[0];
        console.log('[gamepad] unchanged pad reused=' + (first === second));
        if (first !== second) throw new Error('an unchanged pad was rebuilt');
        globalThis.__pad = first;
    )JS", "gamepad-idle")) {
        std::cerr << "FAILED: idle gamepad\n";
        return 1;
    }
    SDL_Joystick* virtualJoystick = SDL_OpenJoystick(padId);
    SDL_SetJoystickVirtualButton(virtualJoystick, SDL_GAMEPAD_BUTTON_SOUTH, true);
    mystral::platform::pollEvents();
    if (!runtime->evalScript(R"JS(
        const pressed = navigator.getGamepads()[0];
        if (pressed === __pad || pressed.buttons[0].pressed !== true || __pad.buttons[0].pressed !== false)
            throw new Error('a changed pad must be a new snapshot and leave the old one as it was');
        if (pressed.vibrationActuator !== __pad.vibrationActuator) throw new Error('actuator rebuilt');
    )JS", "gamepad-pressed")) {
        std::cerr << "FAILED: pressed gamepad\n";
        return 1;
    }
    SDL_CloseJoystick(virtualJoystick);
    SDL_DetachVirtualJoystick(padId);
    // Canvas gradients: a game that makes one per redraw must not keep every one of them.
    if (!runtime->evalScript(R"JS(
        globalThis.__ctx = document.createElement('canvas').getContext('2d');
        (() => {
            for (let i = 0; i < 100; i++) {
                __ctx.createLinearGradient(0, 0, 10, 0).addColorStop(0, '#ff0000');
            }
            globalThis.__kept = __ctx.createLinearGradient(0, 0, 10, 0);
            __kept.addColorStop(0, '#0000ff');
            __kept.addColorStop(1, '#0000ff');
        })();
    )JS", "gradient-make")) return 1;
    for (int pass = 0; pass < 4; ++pass) {
        engine->clearFrameHandles();
        engine->gc();
        runtime->pollEvents();
    }
    if (!runtime->evalScript(R"JS(
        const paint = (style) => {
            __ctx.fillStyle = '#00ff00';
            __ctx.fillStyle = style;
            __ctx.fillRect(0, 0, 4, 4);
            return Array.from(__ctx.getImageData(1, 1, 1, 1).data).join(',');
        };
        // Index 0 is a dropped gradient: a forged handle to it no longer resolves.
        const dropped = paint({ __tnGradientContext: __kept.__tnGradientContext, __tnGradientIndex: 0 });
        const held = paint(__kept);
        console.log('[gradient] dropped=' + dropped + ' held=' + held);
        if (dropped !== '0,255,0,255') throw new Error('a collected gradient is still kept: ' + dropped);
        if (held !== '0,0,255,255') throw new Error('a gradient in use was released: ' + held);
    )JS", "gradient-check")) {
        std::cerr << "FAILED: gradient release\n";
        return 1;
    }
    // An options object is not `capture: true`: the listener must come off, and go on only once.
    if (!runtime->evalScript(R"JS(
        for (const [name, target] of [['window', window], ['document', document]]) {
            let calls = 0;
            const listener = () => calls++;
            target.addEventListener('tn-options', listener, { passive: true });
            target.addEventListener('tn-options', listener);
            target.dispatchEvent(new Event('tn-options'));
            target.removeEventListener('tn-options', listener);
            target.dispatchEvent(new Event('tn-options'));
            console.log('[listener-options] ' + name + ' calls=' + calls);
            if (calls !== 1) throw new Error(name + ' kept or doubled a listener: ' + calls);
        }
    )JS", "listener-options")) {
        std::cerr << "FAILED: listener options\n";
        return 1;
    }
    // drawImage scales to the destination size, in both forms that name one.
    if (!runtime->evalScript(R"JS(
        const source = document.createElement('canvas');
        const from = source.getContext('2d');
        from.fillStyle = '#ff0000';
        from.fillRect(0, 0, source.width, source.height);
        const to = document.createElement('canvas').getContext('2d');
        const at = (x, y) => Array.from(to.getImageData(x, y, 1, 1).data).join(',');
        to.drawImage(source, 0, 0, 8, 8);
        const five = at(4, 4) + ';' + at(12, 12);
        to.clearRect(0, 0, 64, 64);
        to.drawImage(source, 0, 0, 2, 2, 0, 0, 16, 16);
        const nine = at(12, 12) + ';' + at(20, 20);
        const started = performance.now();
        for (let i = 0; i < 100; i++) to.drawImage(source, 0, 0, 8, 8);
        console.log('[draw-image] five=' + five + ' nine=' + nine + ' us=' +
                    ((performance.now() - started) * 10).toFixed(1));
        if (five !== '255,0,0,255;0,0,0,0') throw new Error('5-argument form ignored the size: ' + five);
        if (nine !== '255,0,0,255;0,0,0,0') throw new Error('9-argument form ignored the size: ' + nine);
    )JS", "draw-image-scale")) {
        std::cerr << "FAILED: drawImage scale\n";
        return 1;
    }
    return 0;
}
