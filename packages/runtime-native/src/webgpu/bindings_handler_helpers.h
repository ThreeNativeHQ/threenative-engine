#pragma once

#include "bindings_state.h"
#include "mystral/webgpu/registration_table.h"

namespace mystral::webgpu {

#if defined(MYSTRAL_WEBGPU_WGPU) || defined(MYSTRAL_WEBGPU_DAWN)

template <typename T>
static BindingHandler makeCapturedHandler(
    T captured,
    js::JSValueHandle (*handler)(BindingsState*, T, const std::vector<js::JSValueHandle>&)) {
    return [captured, handler](BindingsState* state, BindingDestination,
                               const std::vector<js::JSValueHandle>& args) {
        return handler(state, captured, args);
    };
}

template <typename T, typename U>
static BindingHandler makeCapturedPairHandler(
    T first,
    U second,
    js::JSValueHandle (*handler)(
        BindingsState*, T, U, const std::vector<js::JSValueHandle>&)) {
    return [first, second, handler](BindingsState* state, BindingDestination,
                                    const std::vector<js::JSValueHandle>& args) {
        return handler(state, first, second, args);
    };
}

// A copy stride (`bytesPerRow`, `rowsPerImage`) may be omitted for one row of one image. WebGPU
// tells an omitted stride from an explicit 0, so pass "undefined" and let the backend validate.
// Reading an omitted stride as 0 failed every single-row copy; rewriting an explicit 0 hid a
// caller's mistake from validation.
static inline uint32_t copyStride(BindingsState* state, js::JSValueHandle layout, const char* name) {
    auto value = state->engine->getProperty(layout, name);
    return state->engine->isUndefined(value) ? WGPU_COPY_STRIDE_UNDEFINED
                                             : static_cast<uint32_t>(state->engine->toNumber(value));
}

static inline uint64_t copyOffset(BindingsState* state, js::JSValueHandle layout) {
    auto value = state->engine->getProperty(layout, "offset");
    return state->engine->isUndefined(value) ? 0 : static_cast<uint64_t>(state->engine->toNumber(value));
}

#endif

}  // namespace mystral::webgpu
