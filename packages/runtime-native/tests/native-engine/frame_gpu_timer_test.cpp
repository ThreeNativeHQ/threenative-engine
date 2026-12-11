#include "check.h"
#include "engine/renderer/frame_gpu_timer.h"
#include <string_view>

// A pass outside a frame (texture mips, a compute dispatch) takes a slot in the shared stream, and only
// the next owner frame clears it. Midway's load ran 1199 render passes in one gap, so two such gaps without
// a frame between them filled the stream, and the pass that found it full threw out of render() on every
// later frame (TN_GPU_TIMER_CAPACITY, an unplayable page). A full stream refuses the sample instead.

namespace {

struct Writes {
    WGPUQuerySet querySet = nullptr;
    uint32_t beginningOfPassWriteIndex = 0, endOfPassWriteIndex = 0;
};

void traceRetainsPassExtentOnlyWhenRequested() {
    tn::engine::FrameGpuTimer timer;
    Writes writes;
    CHECK(timer.attach(writes, 1));
    CHECK(timer.passes.empty());
    timer.segments.clear();
    timer.trace = true;
    CHECK(timer.attach(writes, 1, {"scene", 1382, 778}));
    CHECK(timer.passes.size() == 1);
    CHECK(timer.passes[0].width == 1382 && timer.passes[0].height == 778);
    CHECK(timer.passes[0].name == std::string_view("scene"));
    timer.segments.clear();
    timer.passes.clear();
    CHECK(timer.attach(writes, 3, {"output", 1920, 1080}));
    CHECK(writes.beginningOfPassWriteIndex == 0 && timer.passes.size() == 1);
    CHECK(timer.passes[0].width == 1920 && timer.passes[0].height == 1080);
}

void fullStreamRefusesTheSampleAndDoesNotThrow() {
    tn::engine::FrameGpuTimer timer;
    timer.enabled = true;
    timer.trace = true;
    bool threw = false;
    uint32_t attached = 0;
    try {
        for (uint32_t i = 0; i < tn::engine::FrameGpuTimer::maxPasses + 5; ++i) {
            Writes writes;
            if (timer.attach(writes, 2)) {
                CHECK(writes.beginningOfPassWriteIndex == attached * 2);
                CHECK(writes.endOfPassWriteIndex == attached * 2 + 1);
                ++attached;
            }
        }
    } catch (...) {
        threw = true;
    }
    CHECK(!threw);
    CHECK(attached == tn::engine::FrameGpuTimer::maxPasses);
    CHECK(timer.segments.size() == tn::engine::FrameGpuTimer::maxPasses);
    CHECK(timer.passes.size() == tn::engine::FrameGpuTimer::maxPasses);
    CHECK(timer.failed);
}

void ownerFrameEndRestoresTiming() {
    tn::engine::FrameGpuTimer timer;
    for (uint32_t i = 0; i < tn::engine::FrameGpuTimer::maxPasses; ++i) {
        Writes writes;
        CHECK(timer.attach(writes, 2));
    }
    Writes refused;
    CHECK(!timer.attach(refused, 2));
    // What Renderer::render does after the frame it owns.
    timer.segments.clear();
    timer.failed = false;
    Writes again;
    CHECK(timer.attach(again, 1));
    CHECK(again.beginningOfPassWriteIndex == 0);
    CHECK(timer.segments.size() == 1);
}

// PRD-968: a device with timestamp-query that is never timed allocates no query set; one Chrome on macOS
// refused it ("Cannot allocate sample buffer") and the uncaptured error ended a game that never read a GPU time.
int created = 0;
WGPUQuerySet countCreation(WGPUDevice, const WGPUQuerySetDescriptor* desc) {
    CHECK(desc->type == WGPUQueryType_Timestamp && desc->count == tn::engine::FrameGpuTimer::maxPasses * 2);
    ++created;
    return reinterpret_cast<WGPUQuerySet>(uintptr_t(0x1000));
}

void querySetWaitsForTheFirstEnable() {
    tn::engine::FrameGpuTimer timer;
    timer.device = reinterpret_cast<WGPUDevice>(uintptr_t(0x2000));  // a device with timestamp-query
    timer.createQuerySet = countCreation;
    CHECK(timer.supported());
    CHECK(created == 0 && !timer.queries && !timer.active());
    timer.enable(false);
    CHECK(created == 0 && !timer.queries);
    timer.enable(true);
    CHECK(created == 1 && timer.queries && timer.active());
    timer.enable(false);
    timer.enable(true);
    CHECK(created == 1);
    timer.queries = nullptr;  // the stub set is not a real handle to release
}

}  // namespace

TN_TEST_MAIN({"lazy_query_set", querySetWaitsForTheFirstEnable},
             {"trace_extents", traceRetainsPassExtentOnlyWhenRequested},
             {"full_stream", fullStreamRefusesTheSampleAndDoesNotThrow},
             {"owner_frame_restores", ownerFrameEndRestoresTiming})
