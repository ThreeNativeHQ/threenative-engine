#pragma once

// Which shader and pipeline work ran, where, and whether it burned CPU or waited: a synchronous driver compile holds
// the frame that asked for it, and Dawn's device lock makes a thread wait with no CPU at all (wall above CPU).
// Off unless the player prints frame metrics; the web build compiles it to nothing.

#include <webgpu/webgpu.h>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <mutex>
#include <source_location>
#include <utility>
#include <vector>

#if defined(__linux__) && !defined(__EMSCRIPTEN__)
#include <ctime>
#endif

namespace tn::engine {

struct CompileSample {
    const char* kind;  // "pipeline", "module" (WGSL parse) or "program" (our own WGSL build)
    const char* file;
    uint32_t line;
    bool worker;       // on a compile worker, so it holds no frame by itself
    double wallMs, cpuMs;
};

class CompileMeter {
public:
    static std::atomic<bool>& enabled() { static std::atomic<bool> on{false}; return on; }
    /** Set by a compile worker for its own thread. */
    static bool& onWorker() { static thread_local bool worker = false; return worker; }
    /** The samples since the last call. */
    static std::vector<CompileSample> drain() {
        std::lock_guard lock(mutex());
        return std::exchange(samples(), {});
    }

    explicit CompileMeter(const char* kind, std::source_location at = std::source_location::current())
#ifdef __EMSCRIPTEN__
    { (void)kind; (void)at; }
#else
        : kind_(enabled().load(std::memory_order_relaxed) ? kind : nullptr), at_(at) {
        if (kind_) { wall_ = std::chrono::steady_clock::now(); cpu_ = cpuMs(); }
    }
    ~CompileMeter() {
        if (!kind_) return;
        const double wall = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - wall_).count();
        const double cpu = cpuMs() - cpu_;
        std::lock_guard lock(mutex());
        samples().push_back({kind_, at_.file_name(), at_.line(), onWorker(), wall, cpu});
    }
#endif
    CompileMeter(const CompileMeter&) = delete;
    CompileMeter& operator=(const CompileMeter&) = delete;

private:
    static std::mutex& mutex() { static std::mutex m; return m; }
    static std::vector<CompileSample>& samples() { static std::vector<CompileSample> all; return all; }
#ifndef __EMSCRIPTEN__
    static double cpuMs() {
#if defined(__linux__)
        timespec now{};
        if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &now) == 0) return double(now.tv_sec) * 1e3 + double(now.tv_nsec) / 1e6;
#endif
        return 0;
    }
    const char* kind_;
    std::source_location at_;
    std::chrono::steady_clock::time_point wall_;
    double cpu_ = 0;
#endif
};

/** wgpuDeviceCreateRenderPipeline on this thread, metered. */
inline WGPURenderPipeline createRenderPipelineNow(WGPUDevice device, const WGPURenderPipelineDescriptor* descriptor,
                                                  std::source_location at = std::source_location::current()) {
    const CompileMeter meter("pipeline", at);
    return wgpuDeviceCreateRenderPipeline(device, descriptor);
}
/** wgpuDeviceCreateComputePipeline on this thread, metered. */
inline WGPUComputePipeline createComputePipelineNow(WGPUDevice device, const WGPUComputePipelineDescriptor* descriptor,
                                                    std::source_location at = std::source_location::current()) {
    const CompileMeter meter("pipeline", at);
    return wgpuDeviceCreateComputePipeline(device, descriptor);
}

}  // namespace tn::engine
