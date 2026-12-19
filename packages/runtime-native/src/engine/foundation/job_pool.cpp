#include "job_pool.h"
#include "engine/foundation/flags.h"
#include "mystral/platform/thread_name.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <stdexcept>
#include <string>
#include <system_error>
#include <utility>

#ifdef __EMSCRIPTEN_PTHREADS__
#include <emscripten/em_js.h>
#include <emscripten/heap.h>
// A worker that grows the heap refreshes only its own JS views; the caller's HEAPU8, the one the facade
// reads, would keep the old length. The join refreshes the caller's views when a job grew the heap.
EM_JS(void, tn_job_pool_refresh_views, (), { updateMemoryViews(); });
#endif

namespace tn::engine {

namespace {
// A web build without `-pthread` cannot start a thread; the pool is then a loop on the caller.
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
constexpr bool kThreads = false;
#else
constexpr bool kThreads = true;
#endif

std::unique_ptr<JobPool>& sharedSlot() {
    static std::unique_ptr<JobPool> pool;
    return pool;
}
}  // namespace

JobPool::JobPool(unsigned workers) {
    if constexpr (kThreads) {
        threads_.reserve(workers);
        for (unsigned i = 0; i < workers; ++i) {
            // A spawn the platform refuses (no memory for the stack, a browser that will not start another
            // Worker) is that worker short, never an unnamed std::system_error across the C ABI. The workers
            // that did start run the frame; a pool with none fails closed by name instead of running on one
            // thread. On the web a shortfall is the browser's answer, so it is reported and the pool runs.
            try {
                threads_.emplace_back([this] {
                    // PRD-986: the pool runs jobs inside the frame (the matrix walk, render-pass recording), so the
                    // Linux priority sweep raises it with the frame-critical threads instead of lowering it.
                    mystral::platform::nameThread(mystral::platform::kFrameJobThreadName);
                    work();
                });
            } catch (const std::system_error&) {
            }
        }
        if (threads_.size() < workers) {
            const unsigned missing = workers - unsigned(threads_.size());
            if (threads_.empty())
                throw std::runtime_error("TN_JOB_WORKERS_START_FAILED: " + std::to_string(missing) + " of " +
                                         std::to_string(workers) + " workers did not start");
            std::fprintf(stderr, "TN_JOB_WORKERS_START_FAILED: %u of %u workers did not start\n", missing,
                         workers);
        }
    }
}

JobPool::~JobPool() {
    {
        std::lock_guard lock(mutex_);
        stopping_ = true;
    }
    wake_.notify_all();
    for (auto& thread : threads_) thread.join();
}

unsigned JobPool::defaultWorkers() {
    if constexpr (!kThreads) return 0;
#ifndef __EMSCRIPTEN__
    if (const char* named = flags::read<flags::JobWorkers>(); named != nullptr && *named != '\0') {
        char* end = nullptr;
        const unsigned long value = std::strtoul(named, &end, 10);
        // Worker threads are on everywhere (owner, 2026-10-29: "force on native too"): no count turns them off.
        if (end == nullptr || *end != '\0' || value == 0)
            throw std::runtime_error(std::string("TN_JOB_WORKERS_OFF: TN_JOB_WORKERS=") + named +
                                     " leaves the engine without worker threads; name 1 or more, or unset it");
        return unsigned(value);
    }
#endif
    // One hardware thread still gets one worker: the pool is never off where threads can start.
    const unsigned hardware = std::thread::hardware_concurrency();
    const unsigned spare = hardware > 1 ? hardware - 1 : 1;
    return spare < kMaxWorkers ? spare : kMaxWorkers;
}

JobPool& JobPool::shared() {
    auto& pool = sharedSlot();
    if (!pool) pool = std::make_unique<JobPool>(defaultWorkers());
    return *pool;
}

bool JobPool::started() { return sharedSlot() != nullptr; }

void JobPool::resetShared(unsigned workers) {
    auto& pool = sharedSlot();
    pool.reset();
    pool = std::make_unique<JobPool>(workers);
}

void JobPool::runItems(Job& job) {
    // An exception that left a worker's item ended that thread before it left the job, and the caller spun on the
    // join forever. An item's failure now reaches the caller like any other error.
    for (uint32_t i; (i = job.next.fetch_add(1, std::memory_order_relaxed)) < job.count;) {
        try {
            job.call(job.context, i);
        } catch (...) {
            std::lock_guard lock(mutex_);
            if (!job.failure) job.failure = std::current_exception();
        }
    }
}

void JobPool::run(uint32_t count, Call call, void* context) {
    if (count == 0) return;
    if (threads_.empty() || count == 1 || inJob_) {
        // The same contract as the shared path: every item runs, and the first failure is rethrown after the last.
        std::exception_ptr first;
        for (uint32_t i = 0; i < count; ++i) {
            try {
                call(context, i);
            } catch (...) {
                if (!first) first = std::current_exception();
            }
        }
        if (first) std::rethrow_exception(first);
        return;
    }
    runs_.fetch_add(1, std::memory_order_relaxed);
    items_.fetch_add(count, std::memory_order_relaxed);
    Job job{call, context, count};
#ifdef __EMSCRIPTEN_PTHREADS__
    const std::size_t heap = emscripten_get_heap_size();
#endif
    {
        std::lock_guard lock(mutex_);
        pending_.push_back(&job);
    }
    wake_.notify_all();
    inJob_ = true;
    runItems(job);
    inJob_ = false;
    {
        // A worker joins a job only while it is pending, so after this only joined workers remain.
        std::lock_guard lock(mutex_);
        std::erase(pending_, &job);
    }
    // Not a wait on the GPU or on async work: the items left are CPU work already running on a worker.
    while (job.busy.load(std::memory_order_acquire) != 0) {}
#ifdef __EMSCRIPTEN_PTHREADS__
    if (emscripten_get_heap_size() != heap) tn_job_pool_refresh_views();
#endif
    if (job.failure) std::rethrow_exception(job.failure);
}

JobPool::Job* JobPool::claimable() const {
    const auto next = std::find_if(pending_.begin(), pending_.end(), [](const Job* pending) {
        return pending->next.load(std::memory_order_relaxed) < pending->count;
    });
    return next == pending_.end() ? nullptr : *next;
}

void JobPool::work() {
    for (;;) {
        Job* job = nullptr;
        {
            std::unique_lock lock(mutex_);
            wake_.wait(lock, [this] { return stopping_ || claimable() != nullptr; });  // TN_WORKER_ONLY: a worker entry parks until an item is unclaimed
            if (stopping_) return;
            // Workers claim items outside the lock: another may take the last one after the predicate saw it.
            job = claimable();
            if (job == nullptr) continue;
            job->busy.fetch_add(1, std::memory_order_relaxed);
        }
        inJob_ = true;
        runItems(*job);
        inJob_ = false;
        job->busy.fetch_sub(1, std::memory_order_release);
    }
}

}  // namespace tn::engine
