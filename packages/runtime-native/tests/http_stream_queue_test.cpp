// PRD-979: the hand-over between an Android transfer thread and the runtime thread. A producer
// stops at one unpulled chunk, resumes on a pull, and a cancel wakes it to `false` with no late
// event. Runs on every desktop host because the queue is plain C++.
#include "mystral/http/http_stream_queue.h"

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

using mystral::http::HttpResponse;
using mystral::http::HttpStreamEvent;
using mystral::http::HttpStreamQueue;

namespace {

int failures = 0;

void check(bool condition, const std::string& what) {
    if (!condition) {
        std::cerr << "FAIL: " << what << std::endl;
        failures++;
    }
}

void waitUntil(const std::function<bool()>& done, int ms = 2000) {
    const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
    while (!done() && std::chrono::steady_clock::now() < until)
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
}

constexpr size_t kChunk = 64 * 1024;
constexpr size_t kRead = 16 * 1024;

struct Recorder {
    std::vector<HttpStreamEvent> events;
    size_t bytes() const {
        size_t total = 0;
        for (const auto& event : events)
            if (event.kind == HttpStreamEvent::Kind::Data) total += event.data.size();
        return total;
    }
};

}  // namespace

int main() {
    const std::vector<uint8_t> read(kRead, 7);

    // Backpressure: the producer stops once a full chunk waits unpulled, and a pull lets it on.
    {
        HttpStreamQueue queue(kChunk);
        Recorder recorder;
        const uint32_t id = queue.open([&](HttpStreamEvent event) { recorder.events.push_back(std::move(event)); });
        std::atomic<int> accepted{0};
        std::thread producer([&] {
            HttpResponse head;
            head.ok = true;
            head.status = 200;
            queue.head(id, head);
            for (int i = 0; i < 12; i++) {
                if (!queue.data(id, read.data(), read.size())) return;
                accepted++;
            }
            queue.end(id, "");
        });
        waitUntil([&] { return accepted.load() >= 4; });
        std::this_thread::sleep_for(std::chrono::milliseconds(150));
        check(accepted.load() == 4, "producer stops at one unpulled chunk (accepted " + std::to_string(accepted.load()) + ")");
        check(queue.buffered(id) == kChunk, "buffered is one chunk (" + std::to_string(queue.buffered(id)) + ")");
        queue.deliver();
        check(recorder.events.size() == 1 && recorder.events[0].kind == HttpStreamEvent::Kind::Head,
              "head arrives before any data is pulled");
        queue.pull(id, false);
        queue.deliver();
        check(recorder.bytes() == kChunk, "one pull hands over one chunk");
        waitUntil([&] { return accepted.load() >= 8; });
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        check(accepted.load() == 8, "the pull let exactly one more chunk in (accepted " + std::to_string(accepted.load()) + ")");
        for (int i = 0; i < 3 && accepted.load() < 12; i++) {
            queue.pull(id, false);
            queue.deliver();
            waitUntil([&] { return accepted.load() >= 12 || queue.buffered(id) == kChunk; });
        }
        producer.join();
        queue.deliver();
        check(recorder.bytes() == 12 * kRead, "a finished stream hands over its rest unasked");
        check(recorder.events.back().kind == HttpStreamEvent::Kind::End && recorder.events.back().error.empty(),
              "clean end last");
        check(queue.active() == 0, "an ended stream leaves the queue");
    }

    // Cancel: a producer blocked on a full chunk wakes to false, and nothing is delivered after.
    {
        HttpStreamQueue queue(kChunk);
        Recorder recorder;
        const uint32_t id = queue.open([&](HttpStreamEvent event) { recorder.events.push_back(std::move(event)); });
        std::atomic<bool> stopped{false};
        std::atomic<int> accepted{0};
        std::thread producer([&] {
            HttpResponse head;
            head.status = 200;
            queue.head(id, head);
            while (queue.data(id, read.data(), read.size())) accepted++;
            stopped = true;
            queue.end(id, "late");
        });
        waitUntil([&] { return accepted.load() >= 4; });
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
        check(!stopped.load(), "producer is blocked, not finished, before the cancel");
        check(queue.cancel(id), "cancel finds the stream");
        waitUntil([&] { return stopped.load(); });
        check(stopped.load(), "cancel wakes the blocked producer");
        producer.join();
        check(!queue.deliver() && recorder.events.empty(), "no event after a cancel, not even the late end");
        check(queue.active() == 0, "cancel removes the stream");
        check(!queue.data(id, read.data(), read.size()), "a write after cancel is refused");
    }

    // A transfer that fails before any response ends with its error.
    {
        HttpStreamQueue queue(kChunk);
        Recorder recorder;
        const uint32_t id = queue.open([&](HttpStreamEvent event) { recorder.events.push_back(std::move(event)); });
        queue.end(id, "UnknownHostException");
        queue.deliver();
        check(recorder.events.size() == 1 && recorder.events[0].kind == HttpStreamEvent::Kind::End &&
                  recorder.events[0].error == "UnknownHostException",
              "failure before head is one end with the error");
    }

    if (failures != 0) {
        std::cerr << failures << " http stream queue check(s) failed" << std::endl;
        return EXIT_FAILURE;
    }
    std::cout << "http stream queue ok: backpressure=1 chunk, cancel wakes producer, no late event" << std::endl;
    return EXIT_SUCCESS;
}
