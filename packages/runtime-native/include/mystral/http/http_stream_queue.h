#pragma once

/**
 * Streamed responses fed by producer threads and delivered on the main thread (PRD-979).
 *
 * The Android host reads each transfer on a Java worker thread (`TnHttpStream`). This queue is the
 * hand-over: the worker calls `head`, `data` and `end`; the runtime thread calls `pull`, `cancel`
 * and `deliver`, and only `deliver` runs callbacks. The events and their order are the ones the
 * desktop curl path delivers (`HttpStreamEvent`), so `fetch-polyfill.js` stays one file.
 *
 * Backpressure: `data` blocks its producer while the stream holds `chunkBytes` that nobody pulled,
 * so at most one chunk plus one producer read is ever buffered and the socket stops being read.
 * `cancel` wakes a blocked producer, which then sees `false` and closes its transfer.
 */

#include "mystral/http/async_http_client.h"

#include <algorithm>
#include <condition_variable>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

namespace mystral {
namespace http {

class HttpStreamQueue {
public:
    explicit HttpStreamQueue(size_t chunkBytes = AsyncHttpClient::kStreamChunkBytes)
        : chunkBytes_(chunkBytes) {}

    /** Main thread. Registers a stream before its producer starts. */
    uint32_t open(HttpStreamCallback callback) {
        std::lock_guard<std::mutex> lock(mutex_);
        const uint32_t id = nextId_++;
        auto stream = std::make_shared<Stream>();
        stream->callback = std::make_shared<HttpStreamCallback>(std::move(callback));
        streams_[id] = std::move(stream);
        return id;
    }

    /** Producer. The final response's status, url and headers. */
    void head(uint32_t id, HttpResponse response) {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = streams_.find(id);
        if (it == streams_.end() || it->second->headReady) return;
        it->second->head = std::move(response);
        it->second->headReady = true;
    }

    /** Producer. Blocks while a full chunk waits unpulled; false once the stream is gone. */
    bool data(uint32_t id, const uint8_t* bytes, size_t length) {
        std::unique_lock<std::mutex> lock(mutex_);
        auto it = streams_.find(id);
        if (it == streams_.end()) return false;
        const std::shared_ptr<Stream> stream = it->second;
        room_.wait(lock, [&] {
            return stream->cancelled || stream->unbounded || stream->pending.size() < chunkBytes_;
        });
        if (stream->cancelled) return false;
        stream->pending.insert(stream->pending.end(), bytes, bytes + length);
        return true;
    }

    /** Producer. A clean end (empty error) or the error that ended the transfer. */
    void end(uint32_t id, std::string error) {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = streams_.find(id);
        if (it == streams_.end()) return;
        it->second->done = true;
        it->second->error = std::move(error);
    }

    /** Main thread. Ask for the next chunk, or with `unbounded` for everything, unpaused. */
    void pull(uint32_t id, bool unbounded) {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = streams_.find(id);
        if (it == streams_.end()) return;
        it->second->wanted = true;
        if (unbounded) {
            it->second->unbounded = true;
            room_.notify_all();
        }
    }

    /** Main thread. Drops the stream and its callback now; a blocked producer wakes to `false`. */
    bool cancel(uint32_t id) {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = streams_.find(id);
        if (it == streams_.end()) return false;
        it->second->cancelled = true;
        streams_.erase(it);
        room_.notify_all();
        return true;
    }

    /** Streams not yet ended or cancelled. */
    int active() const {
        std::lock_guard<std::mutex> lock(mutex_);
        return static_cast<int>(streams_.size());
    }

    /** Bytes buffered for one stream, for a test. */
    size_t buffered(uint32_t id) const {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = streams_.find(id);
        return it == streams_.end() ? 0 : it->second->pending.size();
    }

    /** Main thread. Collect each stream's due events, then run callbacks outside the lock. */
    bool deliver() {
        std::vector<std::pair<std::shared_ptr<HttpStreamCallback>, HttpStreamEvent>> events;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            bool freed = false;
            for (auto it = streams_.begin(); it != streams_.end();) {
                Stream& stream = *it->second;
                if (stream.done && !stream.headReady) {
                    HttpStreamEvent end;
                    end.error = stream.error.empty() ? "no response" : stream.error;
                    events.emplace_back(stream.callback, std::move(end));
                    it = streams_.erase(it);
                    continue;
                }
                if (stream.headReady && !stream.headSent) {
                    stream.headSent = true;
                    HttpStreamEvent head;
                    head.kind = HttpStreamEvent::Kind::Head;
                    head.head = stream.head;
                    events.emplace_back(stream.callback, std::move(head));
                }
                if (stream.headSent && stream.done) {
                    // Finished: the rest goes unasked, as on desktop, so an unread response does
                    // not hold its stream for the rest of the process.
                    if (!stream.pending.empty()) {
                        HttpStreamEvent data;
                        data.kind = HttpStreamEvent::Kind::Data;
                        data.data = std::move(stream.pending);
                        events.emplace_back(stream.callback, std::move(data));
                    }
                    HttpStreamEvent end;
                    end.error = stream.error;
                    events.emplace_back(stream.callback, std::move(end));
                    it = streams_.erase(it);
                    continue;
                }
                if (stream.headSent && stream.wanted && !stream.pending.empty()) {
                    const size_t take = stream.unbounded
                        ? stream.pending.size()
                        : (std::min)(stream.pending.size(), chunkBytes_);
                    HttpStreamEvent data;
                    data.kind = HttpStreamEvent::Kind::Data;
                    data.data.assign(stream.pending.begin(), stream.pending.begin() + static_cast<ptrdiff_t>(take));
                    stream.pending.erase(stream.pending.begin(), stream.pending.begin() + static_cast<ptrdiff_t>(take));
                    stream.wanted = false;
                    events.emplace_back(stream.callback, std::move(data));
                    freed = true;
                }
                ++it;
            }
            if (freed) room_.notify_all();
        }
        for (auto& [callback, event] : events) {
            if (callback && *callback) (*callback)(std::move(event));
        }
        return !events.empty();
    }

private:
    struct Stream {
        std::shared_ptr<HttpStreamCallback> callback;
        HttpResponse head;
        std::vector<uint8_t> pending;
        std::string error;
        bool headReady = false;
        bool headSent = false;
        bool done = false;
        bool wanted = false;
        bool unbounded = false;
        bool cancelled = false;
    };

    const size_t chunkBytes_;
    mutable std::mutex mutex_;
    std::condition_variable room_;
    std::map<uint32_t, std::shared_ptr<Stream>> streams_;
    uint32_t nextId_ = 1;
};

} // namespace http
} // namespace mystral
