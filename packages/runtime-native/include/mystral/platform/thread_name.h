#pragma once

#if defined(__linux__) && !defined(__ANDROID__)
#include <atomic>
#include <pthread.h>
#include <sched.h>
#endif

namespace mystral::platform {

/**
 * PRD-986: threads name themselves so the Linux priority sweep (ThreadPlacement in engine/player/run.cpp) knows
 * what they are. `tn-bg...` is background work the sweep lowers at nice +10 (asset loads, decodes, shader
 * compiles, telemetry); `tn-jobs` is the engine fork-join pool, which runs inside the frame and is raised with
 * the frame-critical threads. The name is /proc/<pid>/task/<tid>/comm, which the kernel truncates past 15 bytes.
 */
inline constexpr const char* kBackgroundThreadPrefix = "tn-bg";
inline constexpr const char* kFrameJobThreadName = "tn-jobs";

#if defined(__linux__) && !defined(__ANDROID__)
/** The CPUs for every thread but the game one, when that one holds a single core. Null: a new thread stays where it starts. */
inline std::atomic<const cpu_set_t*> helperCpus{nullptr};
#endif

/**
 * Names the calling worker, and takes it off the game thread's core. A new thread inherits that core, and the
 * sweep that moves threads runs between two frames: shader workers that started inside a long frame shared the
 * core with the game thread until the frame ended.
 */
inline void nameThread(const char* name) {
#if defined(__linux__) && !defined(__ANDROID__)
    pthread_setname_np(pthread_self(), name);
    if (const cpu_set_t* cpus = helperCpus.load(std::memory_order_acquire)) sched_setaffinity(0, sizeof *cpus, cpus);
#else
    // Windows and macOS classify thread priority by thread id or set QoS on the thread itself, never by name.
    (void)name;
#endif
}

}  // namespace mystral::platform
