#pragma once

#if defined(__linux__) && !defined(__ANDROID__)
#include <pthread.h>
#endif

namespace mystral::platform {

/**
 * PRD-986: a background worker names itself with this prefix, so the Linux priority sweep (ThreadPlacement in
 * engine/player/run.cpp) lowers only work the player knows is background: asset loads, decodes, shader compiles
 * and telemetry. The name is /proc/<pid>/task/<tid>/comm, which the kernel truncates past 15 bytes.
 */
inline constexpr const char* kBackgroundThreadPrefix = "tn-bg";

inline void nameBackgroundThread(const char* name) {
#if defined(__linux__) && !defined(__ANDROID__)
    pthread_setname_np(pthread_self(), name);
#else
    // Windows and macOS classify thread priority by thread id or set QoS on the thread itself, never by name.
    (void)name;
#endif
}

}  // namespace mystral::platform
