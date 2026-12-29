#pragma once

#include <array>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <mutex>
#include <string>
#include <string_view>

/**
 * What the engine sent to the GPU or built in the last frames, for the freeze report to name.
 *
 * A note is written when such work happens and read only after a freeze (`report`), so a frame that sends nothing
 * new pays one store and one comparison. Rows add up per frame and kind; the longest piece gives a row its name.
 */
namespace tn::engine {

class FrameWork {
public:
    enum class Kind : uint8_t { Geometry, Texture, Shader };
    using Clock = std::chrono::steady_clock;

    /** The start of a drawn frame. Work between two frames belongs to the one before it. */
    void nextFrame() {
        const std::lock_guard lock(mutex_);
        ++frame_;
    }

    /** `subject` is what a later `name` may resolve, for work that does not know its own name. */
    void note(Kind kind, Clock::time_point started, uint64_t bytes, std::string_view name, const void* subject = nullptr) {
        const auto ended = Clock::now();
        const double ms = std::chrono::duration<double, std::milli>(ended - started).count();
        const std::lock_guard lock(mutex_);  // a render thread or a loader may note too
        std::size_t at = latest_[std::size_t(kind)];
        if (at == kRows || rows_[at].frame != frame_ || rows_[at].kind != kind) {
            at = next_++ % kRows;
            latest_[std::size_t(kind)] = at;
            rows_[at] = Row{.kind = kind, .frame = frame_};
        }
        Row& row = rows_[at];
        row.ended = ended;
        row.ms += ms;
        row.bytes += bytes;
        ++row.count;
        if (row.count > 1 && (ms < row.peakMs || (ms == row.peakMs && bytes <= row.peakBytes))) return;
        row.peakMs = ms;
        row.peakBytes = bytes;
        row.name.assign(name.substr(0, 120));
        row.subject = subject;
        if (subject) unnamed_[std::size_t(kind)] = subject;
    }

    /** The subject of a shader or pipeline build: the draw that asked for it names it. */
    static constexpr char kDraw = 0;

    /** The subject of this kind's longest piece that still has no name; null in a frame that sent nothing new. */
    const void* unnamed(Kind kind) const {
        const std::lock_guard lock(mutex_);
        return unnamed_[std::size_t(kind)];
    }
    /** Puts `name` before what the rows that wait for `unnamed(kind)` say already. An empty one closes the question. */
    void name(Kind kind, std::string_view name) {
        const std::lock_guard lock(mutex_);
        const void*& asked = unnamed_[std::size_t(kind)];
        for (Row& row : rows_)
            if (row.subject && row.subject == asked && row.kind == kind) {
                if (!name.empty()) row.name = std::string(name.substr(0, 120)) + (row.name.empty() ? "" : " ") + row.name;
                row.subject = nullptr;
            }
        asked = nullptr;
    }

    /** One line per row that ended in the last `ms`: kind, ms, bytes, count and the name of the longest piece, by tabs. */
    std::string report(double ms) const {
        const std::lock_guard lock(mutex_);
        const auto now = Clock::now();
        std::string out;
        for (const Row& row : rows_) {
            if (row.count == 0 || std::chrono::duration<double, std::milli>(now - row.ended).count() > ms) continue;
            static constexpr const char* kNames[] = {"geometry", "texture", "shader"};
            char numbers[96];
            std::snprintf(numbers, sizeof numbers, "%s\t%.2f\t%llu\t%u\t", kNames[std::size_t(row.kind)], row.ms,
                          static_cast<unsigned long long>(row.bytes), row.count);
            out += numbers;
            for (const char c : row.name) out += static_cast<unsigned char>(c) < 0x20 ? ' ' : c;
            out += '\n';
        }
        return out;
    }

private:
    static constexpr std::size_t kRows = 32;
    struct Row {
        Kind kind = Kind::Geometry;
        uint64_t frame = 0;
        Clock::time_point ended{};
        double ms = 0;
        uint64_t bytes = 0;
        uint32_t count = 0;
        double peakMs = 0;
        uint64_t peakBytes = 0;
        std::string name{};
        const void* subject = nullptr;  // compared, never read
    };
    std::array<Row, kRows> rows_{};
    std::array<std::size_t, 3> latest_{kRows, kRows, kRows};
    std::size_t next_ = 0;
    uint64_t frame_ = 0;
    std::array<const void*, 3> unnamed_{};  // one question for each kind: a shader build must not end a geometry's
    mutable std::mutex mutex_;
};

inline FrameWork& frameWork() {
    static FrameWork work;
    return work;
}

}  // namespace tn::engine
