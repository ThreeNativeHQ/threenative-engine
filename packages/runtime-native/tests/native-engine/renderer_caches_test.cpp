#include "check.h"
#include "engine/foundation/frame_work.h"
#include "engine/foundation/waste_counters.h"
#include "engine/renderer/geometry_cache.h"
#include "engine/renderer/compute.h"
#include "engine/renderer/pipeline_cache.h"
#include "engine/renderer/render_database.h"
#include "engine/scene/geometries.h"
#include "engine/shader/standard.h"
#include "mystral/webgpu/context.h"
#include "mystral/webgpu_compat.h"

#include <chrono>
#include <cstring>
#include <thread>
#include <atomic>
#include <stdexcept>

#ifdef TN_TEST_PIPELINE_WORKERS
namespace {
std::thread::id frameThread;
std::atomic<int> workerCreates{0}, refusal{0};
std::atomic<bool> holdWorkers{false};
}
// std::thread::hardware_concurrency(): the cache takes its worker count from it, and these tests are written for two.
extern "C" unsigned __wrap__ZNSt6thread20hardware_concurrencyEv() noexcept { return 4; }
extern "C" WGPURenderPipeline __real_wgpuDeviceCreateRenderPipeline(WGPUDevice, const WGPURenderPipelineDescriptor*);
extern "C" WGPURenderPipeline __wrap_wgpuDeviceCreateRenderPipeline(WGPUDevice device, const WGPURenderPipelineDescriptor* desc) {
    if (std::this_thread::get_id() != frameThread) {
        ++workerCreates;
        while (holdWorkers) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        if (refusal == 1) throw std::runtime_error("test pipeline refusal");
        if (refusal == 2) throw 42;
    }
    return __real_wgpuDeviceCreateRenderPipeline(device, desc);
}
#endif

using namespace tn::engine;

namespace {

struct Device {
    mystral::webgpu::Context context;
    EventQueue events;
    bool ok = context.initializeHeadless();
};

std::vector<uint8_t> readBack(GpuResources& gpu, EventQueue& events, Handle buffer, uint64_t size) {
    std::vector<uint8_t> out;
    bool done = false;
    gpu.readBuffer(buffer, 0, size, [&](GpuStatus, std::vector<uint8_t> b) {
        out = std::move(b);
        done = true;
    });
    for (int i = 0; i < 2000 && !done; ++i) {
        gpu.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return out;
}

std::vector<uint8_t> bytesOf(const BufferStore& s, uint64_t size) {
    return std::vector<uint8_t>(reinterpret_cast<const uint8_t*>(s.data()), reinterpret_cast<const uint8_t*>(s.data()) + size);
}

void attributeDisposalLifetime() {
    auto attribute = BufferAttribute::fromFloats({7, 8}, 1);
    const auto read = [](GpuStatus, std::vector<uint8_t>) {};
    auto first = std::make_unique<ComputeQueue>();
    first->readback(attribute, read);
    const auto releases = attribute->store->gpuReleases();
    attribute->dispose();
    attribute->dispose();
    CHECK(attribute->store->gpuReleases() == releases);
    ComputeQueue second;
    bool refused = false;
    try { second.readback(attribute, read); } catch (const std::runtime_error&) { refused = true; }
    CHECK(refused);  // a second live owner cannot silently replace the release hook
    first.reset();
    attribute->dispose();
    CHECK(attribute->store->gpuReleases() == releases + 1);
    second.readback(attribute, read);  // an expired owner can be replaced
    attribute->dispose();
    CHECK(attribute->store->gpuReleases() == releases + 1);
    CHECK(attribute->toNumbers() == (std::vector<double>{7, 8}));
    auto plain = BufferAttribute::fromFloats({3}, 1);
    plain->dispose();
    CHECK(plain->store->gpuReleases() == 1 && plain->getX(0) == 3);
}

// PRD-857: core's GPU world scene binds one store as compute storage and as vertex or indirect data. The cache kept the
// first caller's usage, so the second binding was refused by validation. A later usage re-creates the buffer with the
// union and keeps its bytes; a usage it already has moves nothing.
void geometryUsageUnion() {
    Device d;
    CHECK(d.ok);
    if (!d.ok) return;
    GpuResources gpu(d.context.getInstance(), d.context.getDevice(), d.context.getQueue(), d.events, 1);
    GeometryCache cache(gpu);
    BufferStore records(Scalar::U32, 10);
    for (uint32_t i = 0; i < 10; ++i) records.write(i * 4, &i, 4);
    const Handle vertex = cache.sync(records, WGPUBufferUsage_Vertex | WGPUBufferUsage_CopySrc);
    const Handle both = cache.sync(records, WGPUBufferUsage_Storage | WGPUBufferUsage_Indirect | WGPUBufferUsage_CopySrc);
    CHECK(both.generation != vertex.generation || both.index != vertex.index);  // re-created once, with the union
    const WGPUBufferUsage usage = wgpuBufferGetUsage(gpu.buffer(both));
    CHECK((usage & WGPUBufferUsage_Vertex) && (usage & WGPUBufferUsage_Storage) && (usage & WGPUBufferUsage_Indirect));
    CHECK(readBack(gpu, d.events, both, 40) == bytesOf(records, 40));
    const Handle again = cache.sync(records, WGPUBufferUsage_Vertex);
    CHECK(again.index == both.index && again.generation == both.generation);  // the steady state moves nothing
}

// compileAsync during play: the stores it needs travel in parts, and the draw that follows sends nothing.
void geometryTrickle() {
    Device d;
    CHECK(d.ok);
    if (!d.ok) return;
    GpuResources gpu(d.context.getInstance(), d.context.getDevice(), d.context.getQueue(), d.events, 1);
    GeometryCache cache(gpu);
    const uint32_t usage = WGPUBufferUsage_Vertex | WGPUBufferUsage_CopySrc;
    const auto filled = [](uint32_t count, uint32_t seed) {
        auto store = std::make_shared<BufferStore>(Scalar::U16, count);
        for (uint32_t i = 0; i < count; ++i) { const uint16_t v = uint16_t(i * 7 + seed); store->write(i * 2, &v, 2); }
        return store;
    };
    const auto large = filled(500001, 1), small = filled(9, 2), late = filled(300000, 3), overtaken = filled(300000, 4);
    auto dead = filled(300000, 5);
    cache.queue(*large, usage);
    cache.queue(*small, usage);
    cache.queue(*large, usage);  // two meshes share it
    const uint64_t first = cache.queued();
    CHECK(first == 3 && cache.settled() == 0 && cache.stats().bytesUploaded == 0);
    uint64_t before = 0;
    int turns = 0;
    while (cache.settled() < first && turns < 100) {
        cache.trickle(256 << 10);
        CHECK(cache.stats().bytesUploaded - before <= (256 << 10));  // no turn sends more than its part
        before = cache.stats().bytesUploaded;
        ++turns;
    }
    CHECK(turns == 4);  // 1,000,002 bytes, and the small one in what is left of the last turn
    CHECK(cache.stats().bytesUploaded == 1000002 + 18);
    CHECK(readBack(gpu, d.events, cache.sync(*large, usage), 1000000) == bytesOf(*large, 1000000));
    CHECK(readBack(gpu, d.events, cache.sync(*small, usage), 16) == bytesOf(*small, 16));
    CHECK(cache.stats().bytesUploaded == 1000002 + 18);  // the draw sends nothing

    // A store that changes on the way arrives as it is now, and the draw has nothing left to send.
    for (const bool resized : {false, true}) {
        const auto store = resized ? filled(300000, 6) : late;
        const uint32_t live = gpu.liveCount();
        cache.queue(*store, usage);
        cache.trickle(256 << 10);
        if (resized) store->resize(store->count() + 2);
        else store->setVersion(store->version() + 1);
        const uint16_t changed = 4711;
        store->write(0, &changed, 2);
        for (int i = 0; i < 9; ++i) cache.trickle(256 << 10);
        CHECK(cache.settled() == cache.queued() && gpu.liveCount() == live + 1);  // the half is gone
        CHECK(readBack(gpu, d.events, cache.resolved(*store).buffer, 600000) == bytesOf(*store, 600000));
        const uint64_t sent = cache.stats().bytesUploaded;
        cache.sync(*store, usage);
        CHECK(cache.stats().bytesUploaded == sent);
    }

    // A draw that comes first gets the whole store, and the half is dropped.
    cache.queue(*overtaken, usage);
    cache.trickle(256 << 10);
    const uint32_t withHalf = gpu.liveCount();
    const Handle drawn = cache.sync(*overtaken, usage);
    CHECK(readBack(gpu, d.events, drawn, 600000) == bytesOf(*overtaken, 600000));
    before = cache.stats().bytesUploaded;
    cache.trickle(256 << 10);
    CHECK(cache.settled() == cache.queued() && cache.stats().bytesUploaded == before);
    CHECK(cache.sync(*overtaken, usage).index == drawn.index && gpu.liveCount() == withHalf);

    // A store that dies on the way is no work, and nobody waits for it.
    cache.queue(*dead, usage);
    cache.trickle(256 << 10);
    dead.reset();
    before = cache.stats().bytesUploaded;
    cache.trickle(256 << 10);
    CHECK(cache.settled() == cache.queued() && cache.stats().bytesUploaded == before);

    // One that dies after its last part is swept, and its update ranges went with the parts.
    auto brief = filled(300000, 7);
    brief->addUpdateRange(0, 4);
    cache.sweep();
    const std::size_t held = cache.entries();
    cache.queue(*brief, usage);
    for (int i = 0; i < 9; ++i) cache.trickle(256 << 10);
    CHECK(cache.entries() == held + 1 && brief->updateRanges().empty());
    brief.reset();
    cache.sweep();
    CHECK(cache.entries() == held);

    // A store on the GPU already gets a wider use at once.
    cache.queue(*large, usage | WGPUBufferUsage_Storage);
    CHECK(cache.settled() == cache.queued());
    CHECK(wgpuBufferGetUsage(gpu.buffer(cache.resolved(*large).buffer)) & WGPUBufferUsage_Storage);
}

// A store that changes in each frame, or that the game disposed, does not hold up the others.
void geometryTrickleNeverWaits() {
    Device d;
    CHECK(d.ok);
    if (!d.ok) return;
    GpuResources gpu(d.context.getInstance(), d.context.getDevice(), d.context.getQueue(), d.events, 1);
    GeometryCache cache(gpu);
    constexpr uint64_t turn = 2u << 20;
    const auto restless = std::make_shared<BufferStore>(Scalar::F32, 1600000), behind = std::make_shared<BufferStore>(Scalar::F32, 64);
    cache.queue(*restless, WGPUBufferUsage_Vertex);
    cache.queue(*behind, WGPUBufferUsage_Vertex);
    int turns = 0;
    for (; cache.settled() < cache.queued() && turns < 20; ++turns) {
        restless->setVersion(restless->version() + 1);
        cache.trickle(turn);
    }
    CHECK(turns <= 4);
    CHECK(cache.stats().bytesUploaded <= 2 * restless->byteLength() + behind->byteLength());

    for (const int parts : {0, 1}) {
        const auto disposed = std::make_shared<BufferStore>(Scalar::F32, 1600000);
        const std::size_t entries = cache.entries();
        const uint32_t live = gpu.liveCount();
        cache.queue(*disposed, WGPUBufferUsage_Vertex);
        for (int i = 0; i < parts; ++i) cache.trickle(turn);
        disposed->releaseGpuCopy();
        const uint64_t sent = cache.stats().bytesUploaded;
        for (int i = 0; i < 9; ++i) cache.trickle(turn);
        cache.sweep();
        CHECK(cache.stats().bytesUploaded == sent);
        CHECK(cache.settled() == cache.queued() && cache.entries() == entries && gpu.liveCount() == live);
    }

    // The last bytes of a turn are too few for a write: no buffer is made for them.
    const auto next = std::make_shared<BufferStore>(Scalar::F32, 1600000);
    const uint32_t live = gpu.liveCount();
    cache.queue(*next, WGPUBufferUsage_Vertex);
    cache.trickle(3);
    CHECK(gpu.liveCount() == live);
    for (int i = 0; i < 9; ++i) cache.trickle(turn);
    CHECK(cache.settled() == cache.queued() && gpu.liveCount() == live + 1);
}

// Actual store creation reasons and compile/sync origin, with no steady-state accounting.
void geometryAllocationTelemetry(GpuResources& gpu) {
    namespace waste = tn::engine::waste;
    auto& counters = waste::counters();
    GeometryCache cache(gpu);
    auto store = std::make_shared<BufferStore>(Scalar::U32, 4);
    const auto old = waste::debugEnabled().load();
    waste::setDebugEnabled(true);
    const uint64_t fresh = counters.geometryNewCopies.load(), freshBytes = counters.geometryNewBytes.load();
    const uint64_t widened = counters.geometryWidenCopies.load(), widenedBytes = counters.geometryWidenBytes.load();
    const uint64_t resized = counters.geometryResizeCopies.load(), resizedBytes = counters.geometryResizeBytes.load();
    const uint64_t released = counters.geometryReleaseCopies.load(), releasedBytes = counters.geometryReleaseBytes.load();
    const uint64_t compiled = counters.geometryCompileCopies.load(), compiledBytes = counters.geometryCompileBytes.load();
    const uint64_t drawn = counters.geometrySyncCopies.load(), drawnBytes = counters.geometrySyncBytes.load();
    cache.sync(*store, WGPUBufferUsage_Vertex, true);
    cache.sync(*store, WGPUBufferUsage_Vertex);
    cache.sync(*store, WGPUBufferUsage_Storage);
    store->resize(8);
    cache.sync(*store, WGPUBufferUsage_Storage);
    store->releaseGpuCopy();
    cache.sync(*store, WGPUBufferUsage_Storage);
    CHECK(counters.geometryNewCopies.load() == fresh+1 && counters.geometryNewBytes.load() == freshBytes+16);
    CHECK(counters.geometryWidenCopies.load() == widened+1 && counters.geometryWidenBytes.load() == widenedBytes+16);
    CHECK(counters.geometryResizeCopies.load() == resized+1 && counters.geometryResizeBytes.load() == resizedBytes+32);
    CHECK(counters.geometryReleaseCopies.load() == released+1 && counters.geometryReleaseBytes.load() == releasedBytes+32);
    CHECK(counters.geometryCompileCopies.load() == compiled+1 && counters.geometryCompileBytes.load() == compiledBytes+16);
    CHECK(counters.geometrySyncCopies.load() == drawn+3 && counters.geometrySyncBytes.load() == drawnBytes+80);
    cache.forget(*store);
    waste::setDebugEnabled(false);
    cache.sync(*store, WGPUBufferUsage_Vertex);
    CHECK(counters.geometryNewCopies.load() == fresh+1);
    cache.forget(*store);
    waste::setDebugEnabled(old);
}

// A new store can reuse a dead store's address. sync must not mistake it for the dead one, and resolved()
// runs on the render thread, where the game may already have destroyed the store: it reads the address only.
void geometryQuickIdentity(GpuResources& gpu) {
    GeometryCache cache(gpu);
    const auto refused = [&](const BufferStore& store) {
        try { (void)cache.resolved(store); }
        catch (const std::runtime_error& error) {
            return std::string_view(error.what()).starts_with("TN_RENDER_THREAD_UNSYNCED");
        }
        return false;
    };
    alignas(BufferStore) std::byte storage[sizeof(BufferStore)];
    auto* first = std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::U32, 4);
    const Handle old = cache.sync(*first, WGPUBufferUsage_Vertex);
    std::destroy_at(first);
    std::memset(storage, 0xff, sizeof(storage));  // a resolved() that reads the dead store reads this
    CHECK(!refused(*first) && cache.resolved(*first).buffer.generation == old.generation &&
          cache.resolved(*first).bytes == 16);
    auto* second = std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::F32, 5);
    const Handle fresh = cache.syncIfMissing(*second, WGPUBufferUsage_Vertex);
    const auto resolvedFresh = cache.resolved(*second);
    CHECK(resolvedFresh.buffer.index == fresh.index && resolvedFresh.buffer.generation == fresh.generation);
    CHECK(resolvedFresh.bytes == 20 && resolvedFresh.scalar == Scalar::F32);
    CHECK(old.index != fresh.index || old.generation != fresh.generation);
    CHECK(cache.sync(*second, WGPUBufferUsage_Vertex).generation == fresh.generation);
    // Encode must read the synced frame, not live CPU storage that JavaScript has resized.
    second->resize(9);
    CHECK(cache.resolved(*second).bytes == 20);
    const auto resized = cache.sync(*second, WGPUBufferUsage_Vertex);
    CHECK(cache.resolved(*second).bytes == 36);
    CHECK(cache.resolved(*second).buffer.generation == resized.generation);
    cache.forget(*second);
    std::destroy_at(second);
    auto* third = std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::U32, 4);
    const Handle dead = cache.sync(*third, WGPUBufferUsage_Vertex);
    std::destroy_at(third);
    auto* fourth = std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::U32, 4);
    const Handle renewed = cache.sync(*fourth, WGPUBufferUsage_Vertex);  // same address and size, only the id differs
    CHECK(renewed.index != dead.index || renewed.generation != dead.generation);
    cache.forget(*fourth);
    CHECK(cache.entries() == 0);
    const auto last = cache.sync(*fourth, WGPUBufferUsage_Vertex);
    CHECK(gpu.buffer(last) != nullptr);
    cache.forget(*fourth);
    std::destroy_at(fourth);

    // forget() takes the store's quick slot with its entry: neither lookup may answer from the destroyed copy.
    BufferStore forgotten(Scalar::U32, 4);
    cache.sync(forgotten, WGPUBufferUsage_Vertex);
    cache.forget(forgotten);
    CHECK(refused(forgotten));
    const Handle again = cache.sync(forgotten, WGPUBufferUsage_Vertex);
    CHECK(cache.entries() == 1 && gpu.buffer(again) != nullptr);
    cache.forget(forgotten);

    // A shared-owned store at a dead one's address is refused after the sweep that every frame runs first.
    const auto owned = [&] {
        return std::shared_ptr<BufferStore>(std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::U32, 4),
                                            [](BufferStore* store) { std::destroy_at(store); });
    };
    auto one = owned();
    cache.sync(*one, WGPUBufferUsage_Vertex);
    one.reset();
    cache.sweep();
    auto two = owned();
    CHECK(refused(*two));

    auto a = std::make_shared<BufferStore>(Scalar::U32, 4);
    const auto aHandle = cache.sync(*a, WGPUBufferUsage_Vertex);
    // Direct-map collision with both 256 and 4,096 slots. No intervening store is synced.
    for (int i = 0; i < 4095; ++i) { BufferStore unused(Scalar::U32, 0); }
    auto b = std::make_shared<BufferStore>(Scalar::U32, 4);
    const auto bHandle = cache.sync(*b, WGPUBufferUsage_Vertex);
    CHECK(aHandle.index != bHandle.index || aHandle.generation != bHandle.generation);
    cache.forget(*a);
    CHECK(cache.sync(*b, WGPUBufferUsage_Vertex).generation == bHandle.generation);
    b->releaseGpuCopy();
    cache.sweep();
    const auto recreated = cache.sync(*b, WGPUBufferUsage_Vertex);
    CHECK(recreated.index != bHandle.index || recreated.generation != bHandle.generation);
    cache.forget(*b);

    std::vector<std::shared_ptr<BufferStore>> stores;
    std::vector<Handle> handles;
    for (int i = 0; i < 1025; ++i) {
        stores.push_back(std::make_shared<BufferStore>(Scalar::U32, 4));
        handles.push_back(cache.sync(*stores.back(), WGPUBufferUsage_Vertex));
    }
    for (int pass = 0; pass < 2; ++pass) {
        for (std::size_t i = 0; i < stores.size(); ++i) {
            const auto actual = cache.sync(*stores[i], WGPUBufferUsage_Vertex);
            CHECK(actual.index == handles[i].index && actual.generation == handles[i].generation);
            const auto resolved = cache.resolved(*stores[i]);
            CHECK(resolved.buffer.index == actual.index && resolved.buffer.generation == actual.generation);
            CHECK(resolved.bytes == 16 && resolved.scalar == Scalar::U32);
        }
    }
    stores[512].reset();
    cache.sweep();
    CHECK(cache.entries() == 1024);
    for (auto& store : stores) if (store) cache.forget(*store);
    CHECK(cache.entries() == 0);
}

void geometry() {
    Device d;
    CHECK(d.ok);
    if (!d.ok) return;
    GpuResources gpu(d.context.getInstance(), d.context.getDevice(), d.context.getQueue(), d.events, 1);
    GeometryCache cache(gpu);
    BufferStore positions(Scalar::F32, 300);
    for (int i = 0; i < 300; ++i) {
        const float v = i * 0.5f;
        positions.write(i * 4, &v, 4);
    }
    const uint32_t usage = WGPUBufferUsage_Vertex | WGPUBufferUsage_CopySrc;
    const Handle first = cache.sync(positions, usage);
    CHECK(cache.stats().fullUploads == 1);
    // A new store's first copy is written into the buffer as it is created, as three's backend does:
    // a browser queue write of that size waits on the GPU process's command stream.
    CHECK(gpu.queueWriteBytes() == 0);
    CHECK(readBack(gpu, d.events, first, 1200) == bytesOf(positions, 1200));

    for (int frame = 0; frame < 300; ++frame) CHECK(cache.sync(positions, usage).index == first.index);
    CHECK(cache.stats().fullUploads == 1 && cache.stats().rangeUploads == 0);  // unchanged: nothing moves

    const float changed = 42;
    positions.write(10 * 4, &changed, 4);
    positions.write(11 * 4, &changed, 4);
    positions.addUpdateRange(10, 2);
    positions.needsUpdate();
    cache.sync(positions, usage);
    CHECK(cache.stats().rangeUploads == 1 && cache.stats().fullUploads == 1);
    CHECK(positions.updateRanges().empty());                                  // consumed, as three's renderer does
    CHECK(gpu.queueWriteBytes() == 8);                                        // an update writes only its range
    CHECK(readBack(gpu, d.events, first, 1200) == bytesOf(positions, 1200));

    // Frames that never reached the renderer leave their ranges pending together. Overlapping and
    // touching ranges go up once as their union, a disjoint one on its own, and an empty one not at all.
    const uint64_t uploadsBefore = cache.stats().rangeUploads;
    const uint64_t queuedBefore = gpu.queueWriteBytes();
    for (const auto& [start, count] : {std::pair<uint64_t, uint64_t>{20, 10}, {25, 10}, {35, 5}, {22, 4}, {100, 0}, {200, 4}})
        positions.addUpdateRange(start, count);
    positions.write(20 * 4, &changed, 4);
    positions.needsUpdate();
    cache.sync(positions, usage);
    CHECK(cache.stats().rangeUploads == uploadsBefore + 2);                    // [20,40) and [200,204)
    CHECK(gpu.queueWriteBytes() - queuedBefore == (20 + 4) * 4);               // each changed byte once
    CHECK(positions.updateRanges().empty());
    CHECK(readBack(gpu, d.events, first, 1200) == bytesOf(positions, 1200));

    positions.write(0, &changed, 4);
    positions.needsUpdate();                                                  // no ranges: the whole store
    cache.sync(positions, usage);
    CHECK(cache.stats().fullUploads == 2);
    CHECK(readBack(gpu, d.events, first, 1200) == bytesOf(positions, 1200));

    positions.resize(600);                                                    // storage moved: a new GPU copy
    const Handle grown = cache.sync(positions, usage);
    CHECK(grown.index != first.index || grown.generation != first.generation);
    CHECK(readBack(gpu, d.events, grown, 2400) == bytesOf(positions, 2400));

    BufferStore index(Scalar::U16, 3);                                        // 6 bytes: a partial final word
    const uint16_t tri[3] = {7, 8, 9};
    index.write(0, tri, 6);
    const Handle indexBuffer = cache.sync(index, WGPUBufferUsage_Index | WGPUBufferUsage_CopySrc);
    const auto got = readBack(gpu, d.events, indexBuffer, 8);
    CHECK(got.size() == 8 && std::memcmp(got.data(), tri, 6) == 0);

    // three's geometry.dispose(): the next sweep lets the GPU copy go while the store lives on, and
    // drawing the store again uploads it whole.
    auto shared = std::make_shared<BufferStore>(Scalar::F32, 30);
    cache.sync(*shared, usage);
    const size_t held = cache.entries();
    const uint64_t uploads = cache.stats().fullUploads;
    cache.sweep();
    const uint64_t walks = cache.stats().sweeps;
    for (int frame = 0; frame < 10; ++frame) cache.sweep();
    CHECK(cache.stats().sweeps == walks);  // nothing released since: no walk
    shared->releaseGpuCopy();
    cache.sweep();
    CHECK(cache.entries() == held - 1 && cache.stats().sweeps == walks + 1);
    cache.sync(*shared, usage);
    CHECK(cache.entries() == held && cache.stats().fullUploads == uploads + 1);
    // A released store's copy goes at the next sweep, which reads no field of the freed store.
    shared.reset();
    cache.sweep();
    CHECK(cache.entries() == held - 1);
    geometryAllocationTelemetry(gpu);
    geometryQuickIdentity(gpu);
}

// Dawn's Null backend validates the real renderer/cache path without a GPU or browser.
struct CompileDevice {
    WGPUInstance instance = wgpuCreateInstance(nullptr);
    WGPUDevice device = nullptr;
    WGPUQueue queue = nullptr;
    EventQueue events;
    CompileDevice() {
        WGPUAdapter adapter = nullptr;
        bool done = false;
        WGPURequestAdapterOptions options = {};
        options.backendType = WGPUBackendType_Null;
        WGPURequestAdapterCallbackInfo callback = {};
        callback.mode = WGPUCallbackMode_AllowProcessEvents;
        callback.userdata1 = &adapter; callback.userdata2 = &done;
        callback.callback = [](WGPURequestAdapterStatus, WGPUAdapter result, WGPUStringView, void* out, void* done) {
            *static_cast<WGPUAdapter*>(out) = result; *static_cast<bool*>(done) = true;
        };
        wgpuInstanceRequestAdapter(instance, &options, callback);
        while (!done) wgpuInstanceProcessEvents(instance);
        if (!adapter) return;
        done = false;
        WGPURequestDeviceCallbackInfo deviceCallback = {};
        deviceCallback.mode = WGPUCallbackMode_AllowProcessEvents;
        deviceCallback.userdata1 = &device; deviceCallback.userdata2 = &done;
        deviceCallback.callback = [](WGPURequestDeviceStatus, WGPUDevice result, WGPUStringView, void* out, void* done) {
            *static_cast<WGPUDevice*>(out) = result; *static_cast<bool*>(done) = true;
        };
        wgpuAdapterRequestDevice(adapter, nullptr, deviceCallback);
        while (!done) wgpuInstanceProcessEvents(instance);
        wgpuAdapterRelease(adapter);
        if (device) queue = wgpuDeviceGetQueue(device);
    }
    ~CompileDevice() {
        if (queue) wgpuQueueRelease(queue);
        if (device) wgpuDeviceRelease(device);
        if (instance) wgpuInstanceRelease(instance);
    }
};

void pipelines() {
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    const shader::StandardPrograms standard = shader::buildStandard(shader::StandardMaterial{});
    const shader::StageModule vs = shader::buildStage(standard.vertex, 0);
    const shader::StageModule fs = shader::buildStage(standard.fragment, 1);
    PipelineCache cache(d.device);
    const PipelineTarget color{};
    WGPURenderPipeline first = cache.get(vs, &fs, color);
    CHECK(first != nullptr);
    for (int frame = 0; frame < 300; ++frame) CHECK(cache.get(vs, &fs, color) == first);
    CHECK(cache.compiles() == 1);
    const PipelineTarget shadow{WGPUTextureFormat_Undefined, WGPUTextureFormat_Depth32Float, WGPUCullMode_Back};
    WGPURenderPipeline depthOnly = cache.get(vs, nullptr, shadow);
    CHECK(depthOnly != nullptr && depthOnly != first);
    CHECK(cache.get(vs, nullptr, shadow) == depthOnly);
    CHECK(cache.compiles() == 2);
    CHECK(cache.shaderModules() == 2);  // both pipelines read one vertex module

    // Emitted stages answer from their ids: after the first lookup of each, no text is built.
    const uint64_t texts = cache.textLookups();
    for (int frame = 0; frame < 300; ++frame)
        CHECK(cache.get(vs, &fs, color) == first && cache.get(vs, nullptr, shadow) == depthOnly);
    CHECK(cache.textLookups() == texts);

    // The same programs emitted again have new ids and the same text: one pipeline, still.
    const shader::StageModule vs2 = shader::buildStage(standard.vertex, 0);
    const shader::StageModule fs2 = shader::buildStage(standard.fragment, 1);
    CHECK(vs2.wgsl.id != 0 && vs2.wgsl.id != vs.wgsl.id && vs2.wgsl.code == vs.wgsl.code);
    CHECK(cache.get(vs2, &fs2, color) == first);
    CHECK(cache.get(vs2, &fs2, color) == first && cache.compiles() == 2);

    // An unnamed stage (id 0) is keyed by its text; edited text is a different pipeline.
    shader::StageModule unnamed = vs;
    unnamed.wgsl.id = 0;
    CHECK(cache.get(unnamed, &fs, color) == first && cache.compiles() == 2);
    shader::StageModule edited = vs;
    edited.wgsl.id = 0;
    edited.wgsl.code += "\n// edited\n";
    WGPURenderPipeline other = cache.get(edited, &fs, color);
    CHECK(other != nullptr && other != first && cache.compiles() == 3);
    CHECK(cache.shaderModules() == 3);  // only the edited text is new

    // Every field of the target is part of the key, by id as by text.
    PipelineTarget blended = color;
    blended.blend = true;
    WGPURenderPipeline blend = cache.get(vs, &fs, blended);
    CHECK(blend != nullptr && blend != first && cache.get(vs, &fs, blended) == blend);
    PipelineTarget noDepthWrite = color;
    noDepthWrite.depthWrite = false;
    PipelineTarget back = color;
    back.cull = WGPUCullMode_None;
    PipelineTarget cw = color;
    cw.frontFace = WGPUFrontFace_CW;
    PipelineTarget always = color;
    always.depthCompare = WGPUCompareFunction_Always;
    PipelineTarget wide = color;
    wide.skinIndex = WGPUVertexFormat_Uint32x4;
    for (const PipelineTarget& t : {noDepthWrite, back, cw, always, wide}) {
        WGPURenderPipeline p = cache.get(vs, &fs, t);
        CHECK(p != nullptr && p != first && p != blend && cache.get(vs, &fs, t) == p);
    }
    CHECK(cache.size() == 9);

    // A forgotten id reset: text edited after emit but still carrying the old id is a new key.
    shader::StageModule stale = vs;
    stale.wgsl.code += "\n// stale id\n";
    CHECK(stale.wgsl.id == vs.wgsl.id);
    WGPURenderPipeline staleP = cache.get(stale, &fs, color);
    CHECK(staleP != nullptr && staleP != first && staleP != other && cache.get(stale, &fs, color) == staleP);

    // The depth format and the pipeline layout are part of the key too.
    PipelineTarget depth24 = color;
    depth24.depth = WGPUTextureFormat_Depth24Plus;
    WGPURenderPipeline d24 = cache.get(vs, &fs, depth24);
    CHECK(d24 != nullptr && d24 != first && d24 != blend && cache.get(vs, &fs, depth24) == d24);
    WGPUBindGroupLayout groups[2] = {wgpuRenderPipelineGetBindGroupLayout(first, 0), wgpuRenderPipelineGetBindGroupLayout(first, 1)};
    WGPUPipelineLayoutDescriptor layoutDesc = {};
    layoutDesc.bindGroupLayoutCount = 2;
    layoutDesc.bindGroupLayouts = groups;
    WGPUPipelineLayout layoutA = wgpuDeviceCreatePipelineLayout(d.device, &layoutDesc);
    WGPUPipelineLayout layoutB = wgpuDeviceCreatePipelineLayout(d.device, &layoutDesc);
    PipelineTarget withA = color, withB = color;
    withA.layout = layoutA;
    withB.layout = layoutB;
    WGPURenderPipeline pa = cache.get(vs, &fs, withA), pb = cache.get(vs, &fs, withB);
    CHECK(pa != nullptr && pb != nullptr && pa != pb && pa != first && cache.get(vs, &fs, withA) == pa && cache.get(vs, &fs, withB) == pb);
    wgpuPipelineLayoutRelease(layoutA);
    wgpuPipelineLayoutRelease(layoutB);
    wgpuBindGroupLayoutRelease(groups[0]);
    wgpuBindGroupLayoutRelease(groups[1]);
}

// Baseline has no native compile entry: the first render exposes the missed pipeline work.
template <class Database>
void compileScene(Database& database, Renderer& renderer, Object3D& root, Camera& camera, Object3D* scene = nullptr) {
    if constexpr (requires { database.compileAsync(renderer, root, camera, scene); }) {
        const auto pipelines = database.compileAsync(renderer, root, camera, scene);
        for (const auto& pipeline : pipelines) {
            for (int i = 0; i < 2000 && !pipeline->ready(); ++i)
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            CHECK(pipeline->ready());
            if (pipeline->ready()) CHECK(pipeline->get() != nullptr);
        }
    }
}

// A compile pass reaches what the camera cannot see yet: turning round to a material behind the eye after the
// warm-up compiles nothing mid-frame (the forest's 360-degree turn met five pipelines it never compiled).
void compileReachesOffScreenDraws() {
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    Renderer renderer(d.instance, d.device, d.queue, d.events);
    renderer.setSize(32, 32);
    RenderDatabase database;
    Scene scene;
    PerspectiveCamera camera;
    camera.lookAt(0, 0, -1);
    camera.updateMatrixWorld(true);
    Mesh ahead(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    ahead.position.z = -6;
    Mesh behind(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Phong));
    behind.position.z = 6;
    scene.add(ahead);
    scene.add(behind);
    scene.updateMatrixWorld(true);
    compileScene(database, renderer, scene, camera, &scene);
    database.render(renderer, scene, camera);
    const uint64_t warmed = renderer.pipelines().compiles();
    camera.lookAt(0, 0, 1);  // turn round
    camera.updateMatrixWorld(true);
    database.render(renderer, scene, camera);
    std::printf("compile off screen: %llu pipelines compiled by the turn\n",
                static_cast<unsigned long long>(renderer.pipelines().compiles() - warmed));
    CHECK(renderer.pipelines().compiles() == warmed);
}

// A freeze asks which object went up and whose shader was built: the first frame of a named mesh says both, a
// frame that draws the same scene again says nothing.
void frameWorkNamesTheObject() {
    // A shader build after an upload asks its own question: the upload still waits for its name.
    FrameWork work;
    const int store = 0;
    work.nextFrame();
    const auto now = FrameWork::Clock::now();
    work.note(FrameWork::Kind::Geometry, now, 20'900'000, {}, &store);
    work.note(FrameWork::Kind::Shader, now, 0, {}, &FrameWork::kDraw);
    work.name(FrameWork::Kind::Shader, "leaves");
    CHECK(work.unnamed(FrameWork::Kind::Geometry) == &store);
    work.name(FrameWork::Kind::Geometry, "hills");
    CHECK(work.report(60000).find("\thills\n") != std::string::npos && work.report(60000).find("\tleaves\n") != std::string::npos);

    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    Renderer renderer(d.instance, d.device, d.queue, d.events);
    renderer.setSize(32, 32);
    RenderDatabase database;
    Scene scene;
    PerspectiveCamera camera;
    camera.position.z = 8;
    Mesh wall(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
    wall.name = "hedge\trow";  // a tab in a name must not add a field
    scene.add(wall);
    database.render(renderer, scene, camera);
    const std::string first = frameWork().report(60000);
    std::printf("frame work:\n%s", first.c_str());
    const auto row = [](const std::string& report, const std::string& kind) {
        const auto at = report.find(kind + "\t");
        return at == std::string::npos ? std::string{} : report.substr(at, report.find('\n', at) - at);
    };
    CHECK(row(first, "geometry").ends_with("\thedge row"));
    CHECK(row(first, "shader").ends_with("\thedge row"));
    // A shader built after the longest upload of a frame took that upload's name: both draws keep their own.
    std::this_thread::sleep_for(std::chrono::milliseconds(30));
    Mesh cliff(makePlaneGeometry(1, 1, 200, 200), wall.material), pebble(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic));
    cliff.name = "cliff";
    pebble.name = "pebble";
    cliff.position.z = 2;
    pebble.position.z = -2;
    auto picture = std::make_shared<Texture>();
    picture->width() = picture->height() = 64;
    picture->data().assign(64 * 64 * 4, 255);
    pebble.material->maps["map"] = picture;
    scene.add(cliff);
    scene.add(pebble);
    const auto began = std::chrono::steady_clock::now();
    database.render(renderer, scene, camera);
    const std::string second = frameWork().report(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - began).count() + 5);
    std::printf("second frame:\n%s", second.c_str());
    CHECK(row(second, "geometry").ends_with("\tcliff"));
    CHECK(row(second, "shader").ends_with("\tpebble"));
    CHECK(row(second, "texture").ends_with("\tpebble 64x64"));  // a picture without a name: who draws it, and its size
    std::this_thread::sleep_for(std::chrono::milliseconds(30));
    database.render(renderer, scene, camera);
    CHECK(frameWork().report(20).empty());
}

// A render target draws on a sibling renderer. It shares the device's pipeline and layout caches, so
// the same program there is a lookup, never a second compile (a second WGPUPipelineLayout would key
// every material pipeline differently and recompile it once per target).
void siblingSharesPipelines() {
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    Renderer renderer(d.instance, d.device, d.queue, d.events);
    renderer.setSize(32, 32);
    RenderDatabase database;
    Scene scene;
    PerspectiveCamera camera;
    camera.position.z = 8;
    auto material = std::make_shared<Material>(MaterialType::Standard);
    Mesh mesh(makeBoxGeometry(), material);
    scene.add(mesh);

    database.render(renderer, scene, camera);
    const uint64_t compiled = renderer.pipelines().compiles();
    CHECK(compiled > 0);

    auto sibling = renderer.sibling();
    sibling->setSize(32, 32);
    RenderDatabase siblingDatabase;
    const uint64_t inherited = sibling->pipelines().compiles();
    siblingDatabase.render(*sibling, scene, camera);
    CHECK(sibling->pipelines().compiles() == inherited);  // the shared cache answered every pipeline
    CHECK(renderer.pipelines().compiles() == compiled);
}

// A texture one renderer replaces is a change each sibling must see once. Seeing it is not a second change:
// counted as one, the siblings hand it back and forth, and every frame of every renderer drops its map groups
// and render bundles for the life of the process (the shooter: 54 bind groups and 26 bundles a frame).
void siblingTextureChangeSettles() {
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    Renderer renderer(d.instance, d.device, d.queue, d.events);
    renderer.setSize(32, 32);
    auto sibling = renderer.sibling();
    sibling->setSize(32, 32);
    RenderDatabase database, siblingDatabase;
    Scene scene;
    PerspectiveCamera camera;
    camera.position.z = 8;
    auto material = std::make_shared<Material>(MaterialType::Basic);
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 2;
    map->data().assign(16, 255);
    material->maps["map"] = map;
    Mesh mesh(makeBoxGeometry(), material);
    scene.add(mesh);
    const auto frames = [&](int count) {
        for (int i = 0; i < count; ++i) {
            database.render(renderer, scene, camera);
            siblingDatabase.render(*sibling, scene, camera);
        }
    };
    frames(3);
    map->needsUpdate();
    frames(3);  // each renderer sees the change and rebuilds its groups once
    const auto groups = bindGroupsCreated();
    frames(10);
    CHECK(bindGroupsCreated() == groups);
}

// A box whose Basic material's map is the whole frame's centre pixel: the map's bytes are the pixel, so a
// readback says whether the frame sampled them. Built on a real adapter (a readback of a texture's content
// is what the assert needs); `initializeHeadless` names the adapter it picked.
struct MappedMesh {
    mystral::webgpu::Context context;
    EventQueue events;
    std::unique_ptr<Renderer> renderer;
    RenderDatabase database;
    Scene scene;
    PerspectiveCamera camera{50, 1, 0.1, 100};
    std::shared_ptr<Material> material;
    std::shared_ptr<DataTexture> map;
    // The scene holds the mesh by reference, so it outlives the frames.
    std::unique_ptr<Mesh> mesh;
    bool ok = false;
    MappedMesh() {
        ok = context.initializeHeadless();
        if (!ok) return;
        renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer->setSize(64, 64);
        camera.position.set(0, 0, 5);
        material = std::make_shared<Material>(MaterialType::Basic);
        map = std::make_shared<DataTexture>();
        map->setImage({255, 0, 0, 255}, "Uint8Array", 1, 1, kTextureRGBAFormat, kTextureUnsignedByteType);
        material->maps["map"] = map;
        mesh = std::make_unique<Mesh>(makeBoxGeometry(2, 2, 2), material);
        scene.add(*mesh);
    }
    void frames(int count) {
        for (int i = 0; i < count; ++i) database.render(*renderer, scene, camera);
    }
    /** The pixel at the frame's centre, or (-1,-1,-1) when the readback never came back. */
    std::array<int, 3> centre() {
        std::vector<uint8_t> pixels;
        bool done = false;
        renderer->readPixels([&](GpuStatus status, std::vector<uint8_t> bytes) {
            if (status == GpuStatus::Ok) pixels = std::move(bytes);
            done = true;
        });
        for (int i = 0; i < 4000 && !done; ++i) {
            renderer->poll();
            events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        if (pixels.size() < 64 * 64 * 4) return {-1, -1, -1};
        const std::size_t at = (32 * 64 + 32) * 4;
        return {pixels[at], pixels[at + 1], pixels[at + 2]};
    }
};

// The RTS kit's 56x56 fog-of-war texture changes its bytes up to 20 times a second. Releasing the record for a
// new texture whose view may reuse the old address dropped every material bind group and re-recorded every
// draw bundle: this update must write into the texture that is already there and keep both.
void textureUpdateInPlace() {
    waste::setDebugEnabled(true);
    MappedMesh box;
    CHECK(box.ok);
    if (!box.ok) return;
    box.frames(3);
    const auto red = box.centre();
    const auto frame = box.renderer->lastFrame();
    std::fprintf(stderr, "texture update in place: centre (%d,%d,%d) draws %u recorded %u\n", red[0], red[1], red[2],
                 frame.draws, frame.mainRecorded);
    CHECK(red[0] > 200 && red[2] < 30);  // the map's red texel reached the screen
    const uint64_t groups = bindGroupsCreated();
    const uint64_t uploads = box.renderer->textureUploadBytes();
    const uint64_t created = waste::counters().textureCreatedBytes.load();
    box.map->data().assign({0, 0, 255, 255});
    box.map->needsUpdate();
    box.frames(1);
    const auto blue = box.centre();
    CHECK(bindGroupsCreated() == groups);  // no map group was rebuilt
    CHECK(box.renderer->lastFrame().mainRecorded == 0);  // and no bundle was re-recorded
    CHECK(waste::counters().textureCreatedBytes.load() == created);  // the texture stayed where it was
    CHECK(box.renderer->textureUploadBytes() == uploads + 4);  // its pixels did not
    CHECK(blue[0] < 30 && blue[2] > 200);  // the frame sampled the new texel
}

// An update that changes the extent cannot be written into the existing texture: the record is rebuilt, the
// groups that bound its view are dropped, and the frame still draws the new pixels.
void textureUpdateReallocates() {
    waste::setDebugEnabled(true);
    MappedMesh box;
    CHECK(box.ok);
    if (!box.ok) return;
    box.frames(3);
    CHECK(box.centre()[0] > 200);
    const uint64_t groups = bindGroupsCreated();
    const uint64_t uploads = box.renderer->textureUploadBytes();
    const uint64_t created = waste::counters().textureCreatedBytes.load();
    box.map->setImage({0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255}, "Uint8Array", 2, 2,
                       kTextureRGBAFormat, kTextureUnsignedByteType);
    box.frames(1);
    const auto green = box.centre();
    CHECK(bindGroupsCreated() > groups);  // the groups of the old view went
    CHECK(box.renderer->lastFrame().mainRecorded > 0);  // and the bundle with them
    CHECK(waste::counters().textureCreatedBytes.load() == created + 16);  // a 2x2 RGBA8 texture
    CHECK(box.renderer->textureUploadBytes() == uploads + 16);
    CHECK(green[0] < 30 && green[1] > 200 && green[2] < 30);  // the new pixels are what is drawn
}

void compileBeforeRender() {
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    Renderer renderer(d.instance, d.device, d.queue, d.events);
    renderer.setSize(32, 32);
    RenderDatabase database;
    Scene scene;
    PerspectiveCamera camera;
    camera.position.z = 8;
    auto geometry = makeBoxGeometry();
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 2;
    map->data().assign(16, 255);
    material->maps["map"] = map;
    std::vector<std::shared_ptr<Mesh>> meshes;
    for (int i = 0; i < 5; ++i) {
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.x = (i - 2) * 0.25;
        mesh->setCastShadow(true);
        mesh->setReceiveShadow(true);
        scene.add(*mesh);
        meshes.push_back(mesh);
    }
    auto glass = std::make_shared<Material>(MaterialType::Basic);
    glass->transparent = true;
    glass->side = Side::Double;
    glass->opacity = 0.3;
    Mesh transparent(geometry, glass);
    scene.add(transparent);
    DirectionalLight sun;
    sun.setCastShadow(true);
    scene.add(sun);
    database.shadowMapEnabled = true;
    compileScene(database, renderer, scene, camera);
    const uint64_t compiled = renderer.pipelines().compiles();
    CHECK(compiled > 0);
    CHECK(renderer.lastFrame().draws == 0);  // compiling must not draw a warm-up frame
    database.render(renderer, scene, camera);
    CHECK(renderer.pipelines().compiles() == compiled);  // after compileAsync, render compiles 0 pipelines
    CHECK(renderer.lastFrame().draws > 0);
    compileScene(database, renderer, scene, camera);
    CHECK(renderer.pipelines().compiles() == compiled);  // repeated compile is a lookup

    DirectionalLight added;
    added.setCastShadow(true);
    scene.add(added);
    compileScene(database, renderer, scene, camera);
    const auto groupsBeforeAddedLight = bindGroupsCreated();
    const auto compiledWithAddedLight = renderer.pipelines().compiles();
    database.render(renderer, scene, camera);
    CHECK(bindGroupsCreated() > groupsBeforeAddedLight);
    CHECK(renderer.pipelines().compiles() == compiledWithAddedLight);

    // Preparing a resized shadow after a real frame must invalidate its cached bind groups.
    sun.shadow.mapSize.set(256, 256);
    compileScene(database, renderer, scene, camera);
    const auto groupsBeforeResize = bindGroupsCreated();
    database.render(renderer, scene, camera);
    CHECK(bindGroupsCreated() > groupsBeforeResize);

    // The frame's synchronous fallback still builds a newly introduced material variant.
    auto changed = std::make_shared<Material>(MaterialType::Phong);
    transparent.material = changed;
    database.render(renderer, scene, camera);
    CHECK(renderer.pipelines().compiles() > compiled);

    // Three's three-argument form borrows lights and fog from the target scene, not its meshes.
    Scene context;
    Group root;
    Mesh object(geometry, material);
    root.add(object);
    context.add(root);
    DirectionalLight light;
    context.add(light);
    context.fog = std::make_shared<Fog>(Color(0.2, 0.3, 0.4), 1, 20);
    compileScene(database, renderer, root, camera, &context);
    const auto withContext = renderer.pipelines().compiles();
    database.render(renderer, context, camera);
    CHECK(renderer.pipelines().compiles() == withContext);

    // The same invalidation is required when compilation first allocates a virtual atlas.
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {8}; atlas.mapSize = 256; atlas.pageTexels = 64;
    atlas.lightDistance = 20; atlas.depthRange = 40;
    renderer.setVirtualShadow(0, atlas);
    // The depth map exists with the entry. A group rebuild before the frame's first shadow pass draws the atlas
    // names t_vsm0 with no view otherwise, which is an invalid descriptor: the browser port aborts the module on
    // one, and the scene switch that rebuilds every cached program's groups is where that reached a player.
    CHECK(renderer.virtualShadowMapView(0) != nullptr);
    compileScene(database, renderer, scene, camera);
    const auto groupsBeforeAtlas = bindGroupsCreated();
    database.render(renderer, scene, camera);
    CHECK(bindGroupsCreated() > groupsBeforeAtlas);
    CHECK(renderer.deviceLimitReads() == 1);  // seven renders and an atlas, one read of the device limits
}

// The shooter's tracers at 4x MSAA: the aux pass biases depth by -4, and WebGPU refuses a depth bias on a
// line pipeline ("depthBias must be 0 when using PrimitiveTopology::LineStrip"), which lost the renderer.
void lineDepthBias() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    PipelineCache cache(d.device);
    for (const WGPUPrimitiveTopology topology :
         {WGPUPrimitiveTopology_LineStrip, WGPUPrimitiveTopology_LineList, WGPUPrimitiveTopology_PointList}) {
        PipelineTarget target;
        target.topology = topology;
        target.cull = WGPUCullMode_None;
        target.depthBias = -4;
        target.depthBiasSlopeScale = -1.5f;
        wgpuDevicePushErrorScope(d.device, WGPUErrorFilter_Validation);
        CHECK(cache.get(vs, &fs, target) != nullptr);
        bool done = false;
        WGPUErrorType error = WGPUErrorType_Unknown;
        WGPUPopErrorScopeCallbackInfo callback = {};
        callback.mode = WGPUCallbackMode_AllowProcessEvents;
        callback.userdata1 = &error; callback.userdata2 = &done;
        callback.callback = [](WGPUPopErrorScopeStatus, WGPUErrorType type, WGPUStringView, void* out, void* done) {
            *static_cast<WGPUErrorType*>(out) = type; *static_cast<bool*>(done) = true;
        };
        wgpuDevicePopErrorScope(d.device, callback);
        for (int i = 0; i < 1000 && !done; ++i) wgpuInstanceProcessEvents(d.instance);
        CHECK(done && error == WGPUErrorType_NoError);
    }
}

#ifdef TN_TEST_PIPELINE_WORKERS
void waitFor(const auto& ready) {
    for (int i = 0; i < 2000 && !ready(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    CHECK(ready());
}

void failedTicket() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    frameThread = std::this_thread::get_id();
    refusal = 1;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    PipelineCache cache(d.device);
    const auto failed = cache.getAsync(vs, &fs, PipelineTarget{});
    waitFor([&] { return failed->ready(); });
    bool rejected = false;
    try { failed->get(); } catch (const std::exception&) { rejected = true; }
    CHECK(rejected);
    bool unrelatedSucceeded = false;
    try { unrelatedSucceeded = cache.get(vs, nullptr, PipelineTarget{WGPUTextureFormat_Undefined}) != nullptr; }
    catch (const std::exception&) {}
    CHECK(unrelatedSucceeded);
}

void synchronousAdoption() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    frameThread = std::this_thread::get_id();
    workerCreates = 0; holdWorkers = true;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    auto cache = std::make_unique<PipelineCache>(d.device);
    const auto pending = cache->getAsync(vs, &fs, PipelineTarget{});
    waitFor([] { return workerCreates == 1; });
    PipelineTarget queuedTarget; queuedTarget.depthBias = 1;
    const auto other = cache->getAsync(vs, &fs, queuedTarget);
    waitFor([] { return workerCreates == 2; });
    queuedTarget.depthBias = 2;
    const auto queued = cache->getAsync(vs, &fs, queuedTarget);
    const auto queuedFallback = cache->get(vs, &fs, queuedTarget);
    const auto fallback = cache->get(vs, &fs, PipelineTarget{});
    CHECK(fallback);
    CHECK(pending->ready());
    CHECK(queued->ready());
    refusal = 1;  // the speculative worker may refuse after a draw has already succeeded
    holdWorkers = false;
    waitFor([&] { return pending->ready(); });
    waitFor([&] { return other->ready(); });
    cache->poll();
    CHECK(cache->get(vs, &fs, PipelineTarget{}) == fallback);
    bool adopted = false;
    try { adopted = pending->get() == fallback && queued->get() == queuedFallback; }
    catch (const std::exception&) {}
    CHECK(adopted);
    CHECK(cache->compiles() == 3);
    CHECK(cache->size() == 2);
    queuedTarget.depthBias = 3;
    const auto barrier = cache->getAsync(vs, &fs, queuedTarget);
    waitFor([&] { return barrier->ready(); });  // FIFO dequeue has passed the fulfilled queued key
    cache.reset();
    CHECK(workerCreates == 3);  // two active jobs plus the barrier; the fulfilled queued job was skipped
}

void interleavedTickets() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    frameThread = std::this_thread::get_id();
    workerCreates = 0; refusal = 0; holdWorkers = true;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    auto cache = std::make_unique<PipelineCache>(d.device);
    PipelineTarget a; a.depthBias = 11;
    PipelineTarget b; b.depthBias = 12;
    PipelineTarget c; c.depthBias = 13;
    const auto ticketA = cache->getAsync(vs, &fs, a);
    const auto ticketB = cache->getAsync(vs, &fs, b);
    const auto ticketC = cache->getAsync(vs, &fs, c);
    waitFor([] { return workerCreates == 2; });
    // A duplicate in-flight request keeps the initiating request id.
    const auto againA = cache->getAsync(vs, &fs, a);
    CHECK(againA == ticketA);
    CHECK(ticketA->requestId() != 0);
    CHECK(ticketA->requestId() != ticketB->requestId());
    CHECK(ticketB->requestId() != ticketC->requestId());
    CHECK(ticketC->requestId() != ticketA->requestId());
    const uint64_t idA = ticketA->requestId(), idB = ticketB->requestId(), idC = ticketC->requestId();
    // A draw retry fulfils B's speculative ticket synchronously and keeps B's request id.
    const WGPURenderPipeline drawn = cache->get(vs, &fs, b);
    CHECK(drawn != nullptr);
    CHECK(ticketB->ready());
    CHECK(ticketB->outcome() == PipelineCompilation::Outcome::Created);
    CHECK(ticketB->retried());
    CHECK(ticketB->requestId() == idB);
    // C is queued behind the two held workers; shutdown cancels it under its own request id.
    std::thread shutdown([&] { cache.reset(); });
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    holdWorkers = false;
    shutdown.join();
    CHECK(ticketC->ready());
    CHECK(ticketC->outcome() == PipelineCompilation::Outcome::Cancelled);
    CHECK(ticketC->requestId() == idC);
    bool rejected = false;
    try { ticketC->get(); } catch (const std::exception&) { rejected = true; }
    CHECK(rejected);
    // A's worker completed under A's own id; B's worker left the retried record untouched.
    waitFor([&] { return ticketA->ready(); });
    CHECK(ticketA->outcome() == PipelineCompilation::Outcome::Created);
    CHECK(!ticketA->retried());
    CHECK(ticketA->requestId() == idA);
    CHECK(ticketB->outcome() == PipelineCompilation::Outcome::Created);
    CHECK(ticketB->retried());
    CHECK(ticketB->requestId() == idB);
    CHECK(workerCreates == 2);
}

void shutdownQueue() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    frameThread = std::this_thread::get_id();
    workerCreates = 0; holdWorkers = true;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    auto cache = std::make_unique<PipelineCache>(d.device);
    std::vector<std::shared_ptr<PipelineCompilation>> tickets;
    for (int i = 0; i < 20; ++i) {
        PipelineTarget target; target.depthBias = i;
        tickets.push_back(cache->getAsync(vs, &fs, target));
    }
    waitFor([] { return workerCreates == 2; });
    std::thread shutdown([&] { cache.reset(); });
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    holdWorkers = false;
    shutdown.join();
    CHECK(workerCreates == 2);
    CHECK(tickets.back()->ready());
    bool cancelled = false;
    try { tickets.back()->get(); } catch (const std::exception&) { cancelled = true; }
    CHECK(cancelled);
}

// Unreal's DelayUntilPSOPrecached: a draw-path miss starts one async compile and draws nothing until it lands, and a
// refused compile still reaches the draw's synchronous path, so the caller names the refusal instead of waiting forever.
void deferredDraw() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    frameThread = std::this_thread::get_id();
    workerCreates = 0; refusal = 0; holdWorkers = true;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    PipelineCache cache(d.device);
    bool deferred = false;
    CHECK(cache.pending() == 0);
    CHECK(cache.getOrDefer(vs, &fs, PipelineTarget{}, deferred) == nullptr && deferred);
    waitFor([] { return workerCreates == 1; });
    CHECK(cache.getOrDefer(vs, &fs, PipelineTarget{}, deferred) == nullptr && deferred);  // still compiling: no second one
    CHECK(cache.pending() == 1);  // the startup cover holds while this is nonzero (web_host.cpp field 72)
    holdWorkers = false;
    WGPURenderPipeline drawn = nullptr;
    for (int i = 0; i < 2000 && !drawn; ++i) {
        drawn = cache.getOrDefer(vs, &fs, PipelineTarget{}, deferred);
        if (!drawn) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(drawn && !deferred);
    CHECK(cache.pending() == 0);
    CHECK(workerCreates == 1);
    CHECK(cache.compiles() == 1);
    CHECK(cache.get(vs, &fs, PipelineTarget{}) == drawn);
    refusal = 1;
    PipelineTarget refusedTarget; refusedTarget.depthBias = 3;
    CHECK(cache.getOrDefer(vs, &fs, refusedTarget, deferred) == nullptr && deferred);
    waitFor([] { return workerCreates == 2; });
    bool answered = false;
    for (int i = 0; i < 2000 && !answered; ++i) {
        cache.getOrDefer(vs, &fs, refusedTarget, deferred);
        answered = !deferred;
        if (!answered) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(answered);  // the refusal now compiles on the frame thread, which the hook lets through
    refusal = 0;
}

void nonStandardException() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    frameThread = std::this_thread::get_id();
    refusal = 2;
    const auto standard = shader::buildStandard(shader::StandardMaterial{});
    const auto vs = shader::buildStage(standard.vertex, 0), fs = shader::buildStage(standard.fragment, 1);
    PipelineCache cache(d.device);
    const auto pending = cache.getAsync(vs, &fs, PipelineTarget{});
    waitFor([&] { return pending->ready(); });
    bool rejected = false;
    try { pending->get(); } catch (const std::exception&) { rejected = true; }
    CHECK(rejected);
}
#endif

template <class R>
void uploadTexture(R& renderer, const Texture& texture) {
    if constexpr (requires { renderer.initTexture(texture); }) renderer.initTexture(texture);
}

void initializeTexture() {
    CompileDevice d;
    CHECK(d.device);
    if (!d.device) return;
    Renderer renderer(d.instance, d.device, d.queue, d.events);
    Texture texture;
    texture.width() = texture.height() = 2;
    texture.data().assign(16, 255);
    uploadTexture(renderer, texture);
    CHECK(renderer.textureUploadBytes() == 16);
    CHECK(renderer.materialTextureCount() == 1);
    uploadTexture(renderer, texture);
    CHECK(renderer.textureUploadBytes() == 16);
    CHECK(renderer.lastFrame().draws == 0);
}

// PRD-876 Phase 1: the frame that first draws a mesh is the frame that pays for it. The draw counts
// one blocking pipeline create and one program build, and later frames count neither; a compile pass
// first moves the create off the draw frame, which is what PRD-876 Phase 2 makes ordinary.
void syncCreatesCounted() {
    waste::setDebugEnabled(true);
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) {
        waste::setDebugEnabled(false);
        return;
    }
    struct Counts {
        uint64_t creates = 0, programs = 0;
    };
    const auto now = [] { return Counts{waste::counters().pipelineSyncCreates.load(), waste::counters().programBuilds.load()}; };
    const auto between = [](Counts before, Counts after) { return Counts{after.creates - before.creates, after.programs - before.programs}; };
    // One arm of the case: a fresh renderer and a fresh scene, one mesh with its own material.
    const auto arm = [&](bool compileFirst) {
        Renderer renderer(d.instance, d.device, d.queue, d.events);
        renderer.setSize(32, 32);
        RenderDatabase database;
        Scene scene;
        PerspectiveCamera camera;
        camera.position.z = 8;
        auto mesh = std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard));
        scene.add(*mesh);
        if (compileFirst) compileScene(database, renderer, scene, camera);
        const Counts before = now();
        database.render(renderer, scene, camera);
        CHECK(renderer.lastFrame().draws > 0);
        const Counts draw = between(before, now());
        database.render(renderer, scene, camera);
        const Counts settled = between(before, now());
        return std::pair<Counts, Counts>{draw, settled};
    };
    // The material program and its depth prepass are two stages of one material graph, so one build serves both.
    {
        Renderer renderer(d.instance, d.device, d.queue, d.events);
        renderer.setSize(32, 32);
        RenderDatabase database;
        Scene scene;
        PerspectiveCamera camera;
        camera.position.z = 8;
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->alphaTest = 0.5;
        auto mesh = std::make_shared<Mesh>(makeBoxGeometry(), material);
        scene.add(*mesh);
        const uint64_t sources = waste::counters().programSources.load(), prepass = waste::counters().prepassDraws.load();
        compileScene(database, renderer, scene, camera);
        database.render(renderer, scene, camera);
        CHECK(waste::counters().prepassDraws.load() > prepass);
        CHECK(waste::counters().programSources.load() - sources == 1);
    }
    const auto lazy = arm(false);
    // A renderer's first draw pays 2: the material program's pipeline, plus one renderer-level pipeline
    // (post/output) that the first draw of the renderer's life creates. Both are measured here, exactly,
    // so a regression that creates an extra pipeline per frame fails rather than passing a `>= 1`.
    CHECK(lazy.first.creates == 2);
    CHECK(lazy.first.programs == 1);
    CHECK(lazy.second.creates == lazy.first.creates);  // the next frame created nothing
    CHECK(lazy.second.programs == lazy.first.programs);
    const auto prepared = arm(true);
    CHECK(prepared.first.creates == 0);   // the compile pass took the create, so the draw found it ready
    CHECK(prepared.second.creates == 0);
    // The exact price of one more draw on an already-settled renderer: this is the number a turn pays
    // per newly visible material, and it must not drift with the frame's pass list.
    const auto increment = [&] {
        Renderer renderer(d.instance, d.device, d.queue, d.events);
        renderer.setSize(32, 32);
        RenderDatabase database;
        Scene scene;
        PerspectiveCamera camera;
        camera.position.z = 8;
        scene.add(*std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Standard)));
        database.render(renderer, scene, camera);
        database.render(renderer, scene, camera);  // settled: both frames see one material
        const Counts before = now();
        // A different material KIND, not just a different material: programs are keyed by kind, vertex
        // variant and light layout, so a second Standard material reuses the first one's program and
        // costs nothing. Only a new key pays.
        scene.add(*std::make_shared<Mesh>(makeBoxGeometry(), std::make_shared<Material>(MaterialType::Basic)));
        database.render(renderer, scene, camera);
        return between(before, now());
    };
    const Counts added = increment();
    std::printf("sync_creates_counted: one new program key on a settled frame costs %llu creates, %llu programs\n",
                static_cast<unsigned long long>(added.creates), static_cast<unsigned long long>(added.programs));
    // The per-draw price on a warm renderer, which is what a turn actually pays: exactly one create and
    // one program for a new key, and nothing at all for a material that reuses one.
    CHECK(added.creates == 1);
    CHECK(added.programs == 1);
    waste::setDebugEnabled(false);
}
}  // namespace

// A pass whose input alternates frame by frame (a ping-pong history) makes its two bind groups once.
void recentBindGroups() {
    CompileDevice d;
    CHECK(d.device != nullptr);
    if (!d.device) return;
    WGPUBindGroupLayoutEntry layoutEntry = {};
    layoutEntry.binding = 0;
    layoutEntry.visibility = WGPUShaderStage_Fragment;
    layoutEntry.buffer.type = WGPUBufferBindingType_Uniform;
    WGPUBindGroupLayoutDescriptor layoutDesc = {};
    layoutDesc.entryCount = 1;
    layoutDesc.entries = &layoutEntry;
    WGPUBindGroupLayout layout = wgpuDeviceCreateBindGroupLayout(d.device, &layoutDesc);
    const auto buffer = [&] {
        WGPUBufferDescriptor desc = {};
        desc.size = 16;
        desc.usage = WGPUBufferUsage_Uniform;
        return wgpuDeviceCreateBuffer(d.device, &desc);
    };
    WGPUBuffer ping = buffer(), pong = buffer(), third = buffer();
    const auto entries = [](WGPUBuffer b) {
        std::vector<WGPUBindGroupEntry> e(1);
        e[0].binding = 0;
        e[0].buffer = b;
        e[0].size = 16;
        return e;
    };
    RecentBindGroups groups;
    const uint64_t before = bindGroupsCreated();
    WGPUBindGroup first = groups.get(d.device, layout, entries(ping));
    CHECK(first != nullptr);
    for (int frame = 0; frame < 6; ++frame) groups.get(d.device, layout, entries(frame % 2 ? ping : pong));
    CHECK(bindGroupsCreated() == before + 2);
    CHECK(groups.get(d.device, layout, entries(ping)) == first);
    groups.get(d.device, layout, entries(third));  // a third set drops the oldest
    groups.get(d.device, layout, entries(ping));
    CHECK(bindGroupsCreated() == before + 4);
    // The cache holds its own references: the buffers can go first.
    for (WGPUBuffer b : {ping, pong, third}) wgpuBufferRelease(b);
    wgpuBindGroupLayoutRelease(layout);
    groups.clear();
}

TN_TEST_MAIN({"attribute_disposal_lifetime", attributeDisposalLifetime}, {"sync_creates_counted", syncCreatesCounted}, {"frame_work_names_the_object", frameWorkNamesTheObject}, {"compile_reaches_off_screen", compileReachesOffScreenDraws}, {"geometry", geometry}, {"geometry_trickle", geometryTrickle}, {"geometry_trickle_never_waits", geometryTrickleNeverWaits}, {"geometry_usage_union", geometryUsageUnion}, {"pipelines", pipelines}, {"sibling_pipelines", siblingSharesPipelines}, {"sibling_texture_change", siblingTextureChangeSettles}, {"texture_update_in_place", textureUpdateInPlace}, {"texture_update_reallocates", textureUpdateReallocates}, {"compile_before_render", compileBeforeRender}, {"init_texture", initializeTexture}, {"recent_bind_groups", recentBindGroups}, {"line_depth_bias", lineDepthBias}
#ifdef TN_TEST_PIPELINE_WORKERS
    , {"failed_ticket", failedTicket}, {"synchronous_adoption", synchronousAdoption},
    {"shutdown_queue", shutdownQueue}, {"nonstandard_exception", nonStandardException},
    {"deferred_draw", deferredDraw}, {"interleaved_tickets", interleavedTickets}
#endif
)
