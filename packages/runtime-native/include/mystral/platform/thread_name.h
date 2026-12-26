#pragma once

#if defined(__linux__) && !defined(__ANDROID__)
#include <pthread.h>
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

inline void nameThread(const char* name) {
#if defined(__linux__) && !defined(__ANDROID__)
    pthread_setname_np(pthread_self(), name);
#else
    // Windows and macOS classify thread priority by thread id or set QoS on the thread itself, never by name.
    (void)name;
#endif
}

}  // namespace mystral::platform
