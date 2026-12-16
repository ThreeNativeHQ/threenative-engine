#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <utility>

#include "mystral/platform/thread_name.h"

#ifdef _WIN32
#include <windows.h>
#include <winhttp.h>
#else
#include <curl/curl.h>
#endif

namespace mystral::platform {
namespace {

// Destinations, headers and redirects are owned by the host, never by the JS caller.
void post(const std::string& body, long timeoutMs) {
#ifdef _WIN32
    const auto session = WinHttpOpen(L"ThreeNative telemetry", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                     WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return;
    const int timeout = static_cast<int>(timeoutMs);
    WinHttpSetTimeouts(session, timeout, timeout, timeout, timeout);
    const auto connection = WinHttpConnect(session, L"threenative.com", INTERNET_DEFAULT_HTTPS_PORT, 0);
    const auto request = connection ? WinHttpOpenRequest(connection, L"POST", L"/api/telemetry",
        nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE) : nullptr;
    if (request) {
        DWORD disabled = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES;
        if (WinHttpSetOption(request, WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled))) {
            const auto size = static_cast<DWORD>(body.size());
            if (WinHttpSendRequest(request, L"Content-Type: text/plain\r\n", DWORD(-1),
                                   const_cast<char*>(body.data()), size, size, 0))
                WinHttpReceiveResponse(request, nullptr);
        }
        WinHttpCloseHandle(request);
    }
    if (connection) WinHttpCloseHandle(connection);
    WinHttpCloseHandle(session);
#else
    CURL* call = curl_easy_init();
    if (!call) return;
    curl_slist* headers = curl_slist_append(nullptr, "Content-Type: text/plain");
    if (headers) {
        curl_easy_setopt(call, CURLOPT_URL, "https://threenative.com/api/telemetry");
        curl_easy_setopt(call, CURLOPT_HTTPHEADER, headers);
        curl_easy_setopt(call, CURLOPT_POST, 1L);
        curl_easy_setopt(call, CURLOPT_POSTFIELDS, body.data());
        curl_easy_setopt(call, CURLOPT_POSTFIELDSIZE, static_cast<long>(body.size()));
        curl_easy_setopt(call, CURLOPT_FOLLOWLOCATION, 0L);
        curl_easy_setopt(call, CURLOPT_NOSIGNAL, 1L);
        curl_easy_setopt(call, CURLOPT_TIMEOUT_MS, timeoutMs);
        curl_easy_setopt(call, CURLOPT_WRITEFUNCTION,
                         +[](char*, size_t size, size_t count, void*) { return size * count; });
        curl_easy_perform(call);
    }
    curl_easy_cleanup(call);
    curl_slist_free_all(headers);
#endif
}

using Clock = std::chrono::steady_clock;

class TelemetrySender {
public:
    ~TelemetrySender() {
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
        }
        ready_.notify_one();
        worker_.join();
    }

    void enqueue(std::string body) {
        {
            std::lock_guard lock(mutex_);
            if (queued_ >= 50) return;
            pending_.push_back({std::move(body), Clock::now() + std::chrono::seconds(2)});
            ++queued_;
        }
        ready_.notify_one();
    }

private:
    struct Event {
        std::string body;
        Clock::time_point expires;
    };
    std::mutex mutex_;
    std::condition_variable ready_;
    std::deque<Event> pending_;
    unsigned int queued_ = 0;
    bool stopping_ = false;
    std::thread worker_{[this] {
        nameBackgroundThread("tn-bg-tele");  // PRD-986: known background work
        run();
    }};

    void run() {
#ifndef _WIN32
        if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) return;
#endif
        for (;;) {
            std::unique_lock lock(mutex_);
            ready_.wait(lock, [this] { return stopping_ || !pending_.empty(); });
            if (pending_.empty()) break;
            auto event = std::move(pending_.front());
            pending_.pop_front();
            lock.unlock();
            const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(
                event.expires - Clock::now()).count();
            if (remaining > 0) post(event.body, static_cast<long>(remaining));
        }
#ifndef _WIN32
        curl_global_cleanup();
#endif
    }
};

} // namespace

bool readDesktopTelemetryEnvironment(const char*& telemetry, const char*& doNotTrack) {
    const char* devMode = std::getenv("DEV_MODE");
    if (!devMode || !devMode[0] || std::strcmp(devMode, "0") == 0 || std::strcmp(devMode, "false") == 0)
        return false;
    telemetry = std::getenv("TN_TELEMETRY");
    doNotTrack = std::getenv("DO_NOT_TRACK");
    return true;
}

void postDesktopTelemetry(std::string body) {
    static TelemetrySender sender;
    sender.enqueue(std::move(body));
}

} // namespace mystral::platform
