#pragma once

/**
 * WorkerThread - Web Worker implementation
 *
 * Each WorkerThread runs its own JavaScript engine in a separate thread,
 * communicating with the main thread via message passing.
 *
 * Usage:
 *   auto worker = std::make_unique<WorkerThread>(id, jsCode);
 *   worker->start();
 *   worker->postMessage(data, buffers);
 *   // ... later ...
 *   while (worker->hasMessages()) {
 *       auto msg = worker->popMessage();
 *       // Handle message from worker
 *   }
 *   worker->terminate();
 */

#include <memory>
#include <string>
#include <vector>
#include <queue>
#include <mutex>
#include <condition_variable>
#include <thread>
#include <atomic>
#include <functional>

namespace mystral {
namespace js {
class Engine;
struct JSValueHandle;
}
namespace workers {

/**
 * Message passed between main thread and worker
 */
struct WorkerMessage {
    enum class Type {
        MESSAGE,    // Normal postMessage
        ERROR,      // Error from worker
        TERMINATE   // Termination request
    };

    Type type = Type::MESSAGE;
    std::vector<uint8_t> payload;  // JSON-serialized data
    std::vector<std::vector<uint8_t>> buffers;  // the bytes of each binary value, which the JSON names by index
};

/**
 * Callback for receiving messages from a worker
 */
using WorkerMessageCallback = std::function<void(int workerId, WorkerMessage msg)>;

/** Copies the bytes of each Uint8Array in a JavaScript list, for a message. */
std::vector<std::vector<uint8_t>> takeBuffers(js::Engine& engine, js::JSValueHandle list);
/** Gives the buffers of a received message to JavaScript, as a list of ArrayBuffers. */
js::JSValueHandle giveBuffers(js::Engine& engine, std::vector<std::vector<uint8_t>>&& buffers);

/**
 * WorkerThread - Runs JS code in a separate thread
 */
class WorkerThread {
public:
    /**
     * Create a worker thread
     * @param id Unique worker ID
     * @param code JavaScript code to execute
     */
    WorkerThread(int id, const std::string& code);
    ~WorkerThread();

    /**
     * Start the worker thread
     */
    void start();

    /**
     * Post a message to the worker
     * @param data JSON-serialized message data
     * @param buffers The bytes of the binary values in the message
     */
    void postMessage(std::vector<uint8_t> data,
                     std::vector<std::vector<uint8_t>> buffers = {});

    /**
     * Terminate the worker
     */
    void terminate();

    /**
     * Check if the worker has messages to process
     */
    bool hasMessages() const;

    /**
     * Pop a message from the worker's output queue
     */
    WorkerMessage popMessage();

    /**
     * Check if the worker is still running
     */
    bool isRunning() const { return running_.load(); }

    /**
     * Observable wait-state counters for the idle loop. Test instrumentation
     * only - never exposed to JavaScript.
     */
    struct WaitStats {
        uint64_t loopEvals = 0;  // times the main loop evaluated __processMessages()
        uint64_t idleWaits = 0;  // times the loop entered a blocking wait on inCondition_
        uint64_t idleWakes = 0;  // times a blocking wait returned because the predicate held
        uint64_t outstandingHandles = 0;  // engine handles still held after the last turn
    };

    /**
     * Snapshot of this worker's wait-state counters
     */
    WaitStats waitStats() const;

    /**
     * Get the worker ID
     */
    int getId() const { return id_; }

private:
    int id_;
    std::string code_;
    std::unique_ptr<std::thread> thread_;

    // Thread-safe message queues
    mutable std::mutex inMutex_;
    mutable std::mutex outMutex_;
    std::queue<WorkerMessage> inQueue_;   // Main -> Worker
    std::queue<WorkerMessage> outQueue_;  // Worker -> Main
    std::condition_variable inCondition_;
    mutable std::mutex engineMutex_;
    js::Engine* engine_ = nullptr;

    std::atomic<bool> running_{false};
    std::atomic<bool> terminated_{false};

    // Idle-loop instrumentation (see WaitStats)
    std::atomic<uint64_t> loopEvals_{0};
    std::atomic<uint64_t> idleWaits_{0};
    std::atomic<uint64_t> idleWakes_{0};
    std::atomic<uint64_t> outstandingHandles_{0};

    void threadMain();
    void processMessages(void* engine);  // void* is js::Engine*
    void setupWorkerGlobals(void* engine);
};

}  // namespace workers
}  // namespace mystral
