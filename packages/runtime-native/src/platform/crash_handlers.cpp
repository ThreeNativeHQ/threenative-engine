/**
 * Crash-signal handlers, and the one platform that must never get them.
 *
 * See `include/mystral/platform/crash_policy.h` for why Android leaves the disposition alone.
 */

#include "mystral/platform/crash_policy.h"

#include <atomic>
#include <csignal>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>

#if defined(__ANDROID__)
#include <android/log.h>
#include <sys/system_properties.h>
#endif

#ifdef _WIN32
#include <io.h>
#include <process.h>
#include <windows.h>
#define MYSTRAL_WRITE(fd, buf, len) _write(fd, buf, len)
#define MYSTRAL_STDERR_FD 2
#else
#include <fcntl.h>
#include <time.h>
#include <unistd.h>
#define MYSTRAL_WRITE(fd, buf, len)                                                                \
    do {                                                                                           \
        ssize_t _wr = write(fd, buf, len);                                                         \
        (void)_wr;                                                                                 \
    } while (0)
#define MYSTRAL_STDERR_FD STDERR_FILENO
#endif

#ifdef __APPLE__
#include <TargetConditionals.h>
#endif

#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__)) || \
    (defined(__APPLE__) && TARGET_OS_OSX)
#define MYSTRAL_DESKTOP_BREADCRUMB 1
#endif

namespace mystral {
namespace platform {

namespace {

#ifdef MYSTRAL_DESKTOP_BREADCRUMB
constexpr size_t kBreadcrumbCapacity = 128;
using PathChar = std::filesystem::path::value_type;
PathChar crashPath[4096]{};
PathChar writingPath[4096]{};
std::atomic<bool> breadcrumbArmed{false};
static_assert(std::atomic<bool>::is_always_lock_free);

char* appendText(char* out, const char* text) {
    while (*text) *out++ = *text++;
    return out;
}

char* appendNumber(char* out, uint64_t number) {
    char digits[20];
    char* begin = digits + sizeof(digits);
    do {
        *--begin = static_cast<char>('0' + number % 10);
        number /= 10;
    } while (number != 0);
    while (begin != digits + sizeof(digits)) *out++ = *begin++;
    return out;
}

// Only fixed data, stack arithmetic and signal-safe OS operations below. Publish the record
// after the write so even a simultaneous launch sees either a complete record or no file.
void writeCrashBreadcrumb(int sig) {
    if (!breadcrumbArmed.load(std::memory_order_acquire)) return;
#ifdef _WIN32
    FILETIME now;
    GetSystemTimeAsFileTime(&now);
    const uint64_t ticks = (static_cast<uint64_t>(now.dwHighDateTime) << 32) | now.dwLowDateTime;
    const uint64_t utc = (ticks - 116444736000000000ULL) / 10000000ULL;
    constexpr const char* platform = "windows";
#else
    timespec now;
    if (clock_gettime(CLOCK_REALTIME, &now) != 0 || now.tv_sec <= 0) return;
    const uint64_t utc = static_cast<uint64_t>(now.tv_sec);
#ifdef __APPLE__
    constexpr const char* platform = "macos";
#else
    constexpr const char* platform = "linux";
#endif
#endif
    static_assert(sizeof(MYSTRAL_VERSION) < 32);
    char body[kBreadcrumbCapacity];
    auto* end = appendNumber(appendText(body, "signal="), static_cast<uint64_t>(sig));
    end = appendText(end, " version=" MYSTRAL_VERSION " platform=");
    end = appendText(end, platform);
    end = appendNumber(appendText(end, " utc="), utc);
#ifdef _WIN32
    const HANDLE file = CreateFileW(writingPath, GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                                    FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    const auto length = static_cast<DWORD>(end - body);
    const bool complete = WriteFile(file, body, length, &written, nullptr) && written == length;
    CloseHandle(file);
    if (complete && MoveFileExW(writingPath, crashPath, MOVEFILE_REPLACE_EXISTING)) return;
    DeleteFileW(writingPath);
#else
    const int fd = open(writingPath, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (fd < 0) return;
    const bool complete = write(fd, body, end - body) == end - body;
    close(fd);
    if (complete && rename(writingPath, crashPath) == 0) return;
    unlink(writingPath);
#endif
}
#endif

void crashSignalHandler(int sig) {
#ifdef MYSTRAL_DESKTOP_BREADCRUMB
    writeCrashBreadcrumb(sig);
#endif
    const char* sigName = "UNKNOWN";
    switch (sig) {
        case SIGABRT: sigName = "SIGABRT"; break;
        case SIGSEGV: sigName = "SIGSEGV"; break;
#ifndef _WIN32
        case SIGBUS: sigName = "SIGBUS"; break;
        case SIGTRAP: sigName = "SIGTRAP"; break;
#endif
        case SIGILL: sigName = "SIGILL"; break;
        default: break;
    }
    // write() is the async-signal-safe one; std::cerr is not.
    MYSTRAL_WRITE(MYSTRAL_STDERR_FD, "[Mystral] Caught signal ", 24);
    MYSTRAL_WRITE(MYSTRAL_STDERR_FD, sigName, strlen(sigName));
    MYSTRAL_WRITE(MYSTRAL_STDERR_FD, ", exiting gracefully\n", 21);
    _exit(1);
}

// The pre-fix handler, kept verbatim so the negative control is the real thing and not a
// paraphrase of it: restore the default disposition, then re-raise. Reached only when
// `debug.threenative.prefix_handlers` asks for it.
void preFixCrashSignalHandler(int sig) {
    signal(sig, SIG_DFL);
    raise(sig);
}

bool preFixHandlersRequested() {
#if defined(__ANDROID__)
    char property[PROP_VALUE_MAX] = {};
    if (__system_property_get("debug.threenative.prefix_handlers", property) > 0)
        return property[0] == '1';
#endif
    const char* configured = std::getenv("THREENATIVE_PREFIX_CRASH_HANDLERS");
    return configured != nullptr && configured[0] == '1';
}

void installPreFixHandlers() {
    std::cout << "[Mystral] TN_CONTROL_PREFIX_HANDLERS: installing the pre-fix crash handlers; "
                 "debuggerd will be displaced and no tombstone should be written"
              << std::endl;
#if defined(__ANDROID__)
    __android_log_print(ANDROID_LOG_ERROR, "MystralRuntime",
                        "TN_CONTROL_PREFIX_HANDLERS: installing the pre-fix crash handlers");
#endif
    signal(SIGABRT, preFixCrashSignalHandler);
    signal(SIGSEGV, preFixCrashSignalHandler);
#ifndef _WIN32
    signal(SIGBUS, preFixCrashSignalHandler);
    signal(SIGTRAP, preFixCrashSignalHandler);
#endif
    signal(SIGILL, preFixCrashSignalHandler);
}

}  // namespace

CrashHandlerPolicy resolveCrashHandlerPolicy() {
    return crashHandlerPolicy(kAndroidPlatform, std::getenv("MYSTRAL_SHOW_CRASH_DIALOG"),
                              kSanitizerBuild);
}

bool applyCrashHandlerPolicy(CrashHandlerPolicy policy) {
    if (preFixHandlersRequested()) {
        // The negative control for "tombstones return", and the only reason this branch exists.
        // It reinstates, byte for byte, what every platform did before this change: `signal()` for
        // all five, with a handler that restores the default disposition and re-raises. On Android
        // that displaces debuggerd, so the process exits SIGNALED status=11 with nothing in
        // dropbox — the signature of the six unnamed 2026-08-23 crashes.
        //
        // Keeping it in the same binary as the fix makes the control a one-variable comparison
        // instead of a build-to-build one. It is reachable only through a `debug.` system property,
        // which is settable over adb on a developer device and by nothing else.
        installPreFixHandlers();
        return true;
    }
    if (policy == CrashHandlerPolicy::LeaveToPlatform) {
        // Android: debuggerd is already chained into these dispositions. Touching them is what
        // produced six unnamed SIGSEGV exits with no tombstone on 2026-08-23.
        std::cout << "[Mystral] Crash handlers left to the platform; debuggerd owns the tombstone"
                  << std::endl;
        return false;
    }
    if (policy == CrashHandlerPolicy::LeaveToSanitizer) {
        // AddressSanitizer already owns SIGSEGV and prints the faulting stack. Installing over it
        // means the sanitizer lane reports "exiting gracefully" and loses the only thing it exists
        // to produce.
        std::cout << "[Mystral] Crash handlers left to the sanitizer; ASan owns the report"
                  << std::endl;
        return false;
    }
    if (policy == CrashHandlerPolicy::ShowDialog) return false;

    signal(SIGABRT, crashSignalHandler);
    signal(SIGSEGV, crashSignalHandler);
#ifndef _WIN32
    signal(SIGBUS, crashSignalHandler);
    signal(SIGTRAP, crashSignalHandler);
#endif
    signal(SIGILL, crashSignalHandler);
    return true;
}

void installCrashHandlers() { applyCrashHandlerPolicy(resolveCrashHandlerPolicy()); }

std::string prepareCrashBreadcrumb(const char* directory, const std::string& bundle) noexcept {
#ifdef MYSTRAL_DESKTOP_BREADCRUMB
    try {
        if (!directory || !*directory || bundle.empty() || breadcrumbArmed.load(std::memory_order_relaxed))
            return {};
        // Stable per installation, with no file or game names in the on-disk record.
        uint64_t key = 14695981039346656037ULL;
        for (auto byte : std::filesystem::weakly_canonical(bundle).generic_u8string())
            key = (key ^ static_cast<unsigned char>(byte)) * 1099511628211ULL;
#ifdef __cpp_char8_t
        const auto parent = std::filesystem::path(reinterpret_cast<const char8_t*>(directory));
#else
        const auto parent = std::filesystem::u8path(directory);
#endif
        const auto path = parent / (std::to_string(key) + ".crash");
#ifdef _WIN32
        const auto pid = _getpid();
#else
        const auto pid = getpid();
#endif
        auto writing = path;
        writing += ".writing-" + std::to_string(pid);
        if (writing.native().size() >= sizeof(writingPath) / sizeof(PathChar)) return {};
        writing.native().copy(writingPath, writing.native().size());
        path.native().copy(crashPath, path.native().size());
        breadcrumbArmed.store(true, std::memory_order_release);

        auto claim = path;
        claim += ".reading-" + std::to_string(pid);
        std::error_code error;
        std::filesystem::rename(path, claim, error);
        if (error) return {};
        char body[kBreadcrumbCapacity];
        size_t length = 0;
        if (std::filesystem::is_regular_file(std::filesystem::symlink_status(claim, error))) {
            std::ifstream input(claim, std::ios::binary);
            input.read(body, sizeof(body));
            length = static_cast<size_t>(input.gcount());
        }
        std::filesystem::remove(claim, error);
        if (length < sizeof(body)) return std::string(body, length);
    } catch (...) {
        // Disk and path failures cannot prevent a launch.
    }
#else
    (void)directory;
    (void)bundle;
#endif
    return {};
}

int deliberateCrashAfterFrames(const char* configured) {
    if (configured == nullptr || configured[0] == '\0') return 0;
    int frames = 0;
    for (const char* cursor = configured; *cursor != '\0'; cursor += 1) {
        if (*cursor < '0' || *cursor > '9') return 0;  // Fail closed: garbage never crashes.
        frames = frames * 10 + (*cursor - '0');
        if (frames > 1000000) return 0;
    }
    return frames;
}

int deliberateCrashFrameCount() {
#if defined(__ANDROID__)
    char property[PROP_VALUE_MAX] = {};
    if (__system_property_get("debug.threenative.deliberate_crash", property) > 0) {
        const int frames = deliberateCrashAfterFrames(property);
        if (frames > 0) return frames;
    }
#endif
    return deliberateCrashAfterFrames(std::getenv("THREENATIVE_DELIBERATE_CRASH"));
}

void crashDeliberately() {
    std::cerr << "[Mystral] TN_DELIBERATE_CRASH: faulting on request to prove crash reporting"
              << std::endl;
#if defined(__ANDROID__)
    __android_log_print(ANDROID_LOG_ERROR, "MystralRuntime",
                        "TN_DELIBERATE_CRASH: faulting on request to prove crash reporting");
#endif
    // A read through a null pointer, the same shape as the fault class this proves reporting for.
    // `volatile` so no compiler decides an unobserved dereference need not happen.
    volatile const int* nowhere = nullptr;
    const int observed = *nowhere;
    (void)observed;
    std::abort();  // Unreachable; keeps the [[noreturn]] contract honest if a target tolerates it.
}

}  // namespace platform
}  // namespace mystral
