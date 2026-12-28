#include "mystral/js/engine.h"

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <iterator>
#include <string>
#include <thread>

#if defined(MYSTRAL_JS_V8)
#include <v8.h>
#endif

namespace {

bool checkBridgePropertySemantics(mystral::js::Engine& engine) {
    const auto object = engine.newObject();
    const auto initialValue = engine.newNumber(41);
    if (!object.ptr || !initialValue.ptr ||
        !engine.setGlobalProperty("__tnBridgeObject", object) ||
        !engine.evalScript(R"JS((() => {
            globalThis.__tnInheritedSetterCalls = 0;
            Object.setPrototypeOf(__tnBridgeObject, {
                set bridgeValue(value) {
                    globalThis.__tnInheritedSetterCalls += 1;
                },
            });
        })())JS", "js-property-contract-setup.js") ||
        !engine.setProperty(object, "bridgeValue", initialValue)) {
        engine.freeHandle(initialValue);
        engine.freeHandle(object);
        return false;
    }

    const bool passed = engine.evalScript(R"JS((() => {
        const descriptor = Object.getOwnPropertyDescriptor(__tnBridgeObject, "bridgeValue");
        if (!descriptor || descriptor.value !== 41)
            throw new Error("bridge write did not create an own data property");
        if (!descriptor.writable || !descriptor.enumerable || !descriptor.configurable)
            throw new Error("bridge property flags differ from an ordinary assignment");
        if (__tnInheritedSetterCalls !== 0)
            throw new Error("bridge write invoked an inherited setter");
        __tnBridgeObject.bridgeValue = 42;
        if (__tnBridgeObject.bridgeValue !== 42)
            throw new Error("bridge property is not writable");
        if (!Object.keys(__tnBridgeObject).includes("bridgeValue"))
            throw new Error("bridge property is not enumerable");
        if (!delete __tnBridgeObject.bridgeValue ||
            Object.hasOwn(__tnBridgeObject, "bridgeValue"))
            throw new Error("bridge property is not configurable");
    })())JS", "js-property-contract.js");

    const auto global = engine.getGlobal();
    engine.deleteProperty(global, "__tnBridgeObject");
    engine.deleteProperty(global, "__tnInheritedSetterCalls");
    engine.freeHandle(global);
    engine.freeHandle(initialValue);
    engine.freeHandle(object);
    engine.clearFrameHandles();
    return passed;
}

bool checkGlobalPropertyAssignmentSemantics(mystral::js::Engine& engine) {
    if (!engine.evalScript(R"JS((() => {
            globalThis.__tnGlobalSetterCalls = 0;
            Object.defineProperty(globalThis, "__tnGlobalAssignmentProbe", {
                configurable: true,
                set(value) {
                    globalThis.__tnGlobalSetterCalls += value;
                },
            });
        })())JS", "global-property-assignment-contract-setup.js")) {
        return false;
    }

    const auto value = engine.newNumber(1);
    const bool written = value.ptr &&
        engine.setGlobalProperty("__tnGlobalAssignmentProbe", value);
    engine.freeHandle(value);
    const bool passed = written && engine.evalScript(R"JS((() => {
            if (__tnGlobalSetterCalls !== 1)
                throw new Error("global write did not preserve assignment semantics");
            const descriptor = Object.getOwnPropertyDescriptor(
                globalThis, "__tnGlobalAssignmentProbe");
            if (!descriptor || typeof descriptor.set !== "function" || "value" in descriptor)
                throw new Error("global write replaced the accessor with a data property");
            delete globalThis.__tnGlobalAssignmentProbe;
            delete globalThis.__tnGlobalSetterCalls;
        })())JS", "global-property-assignment-contract.js");
    engine.clearFrameHandles();
    return passed;
}

// Every engine gives the same answer for each kind of value, buffer and property. JavaScriptCore ships on
// iOS, where no other test of this repository runs it.
bool checkValuesBuffersAndProperties(mystral::js::Engine& engine) {
    using mystral::js::JSPropertyInfo;
    using mystral::js::JSPropertyKind;
    using mystral::js::JSValueHandle;
    bool passed = true;
    const auto expect = [&passed](bool condition, const char* what) {
        if (condition) return;
        std::cerr << "js-engine-contract: " << what << std::endl;
        passed = false;
    };
    const auto run = [&engine](const char* code) { return engine.evalScriptWithResult(code, "values-contract.js"); };
    const auto truth = [&](const char* code) { return engine.toBoolean(run(code)); };

    const JSValueHandle undefined = engine.newUndefined(), null = engine.newNull(), yes = engine.newBoolean(true),
        number = engine.newNumber(1.5), text = engine.newString("h\xC3\xA9llo"), object = engine.newObject(),
        array = engine.newArray(3), function = run("(function named() {})");
    const JSValueHandle all[] = {undefined, null, yes, number, text, object, array, function};
    using Query = bool (mystral::js::Engine::*)(JSValueHandle);
    const Query queries[] = {&mystral::js::Engine::isUndefined, &mystral::js::Engine::isNull,
        &mystral::js::Engine::isBoolean, &mystral::js::Engine::isNumber, &mystral::js::Engine::isString,
        nullptr, &mystral::js::Engine::isArray, &mystral::js::Engine::isFunction};
    for (size_t query = 0; query < std::size(queries); ++query) {
        if (!queries[query]) continue;
        for (size_t value = 0; value < std::size(all); ++value) {
            expect((engine.*queries[query])(all[value]) == (query == value), "a value reports the wrong type");
        }
    }
    for (size_t value = 0; value < std::size(all); ++value) {
        expect(engine.isObject(all[value]) == (value >= 5), "isObject is wrong");
    }
    expect(engine.toBoolean(yes) && !engine.toBoolean(null) && !engine.toBoolean(engine.newString("")),
        "toBoolean is wrong");
    expect(engine.toNumber(number) == 1.5, "toNumber is wrong");
    expect(engine.toString(text) == "h\xC3\xA9llo", "a string does not survive the round trip");

    expect(engine.isSameValue(object, object) && !engine.isSameValue(object, array), "isSameValue confuses objects");
    expect(engine.isSameValue(run("NaN"), run("0 / 0")), "NaN is not the same value as NaN");
    expect(!engine.isSameValue(engine.newNumber(0.0), engine.newNumber(-0.0)), "0 is the same value as -0");
    expect(engine.isBindingDestination(object), "a host object is no binding destination");
    expect(!engine.isBindingDestination(array) && !engine.isBindingDestination(number),
        "an array or a number is a binding destination");

    // Buffers: the bytes, the length, and the start of a view that does not begin at its buffer.
    const uint8_t bytes[] = {10, 20, 30, 40};
    const float floats[] = {1.5f, 2.5f, 3.5f};
    const uint32_t words[] = {100, 200, 4000000000u};
    // Static: an engine may finalize an external buffer after this function returned.
    alignas(16) static uint8_t external[4] = {1, 2, 3, 4};
    alignas(16) static float view[2] = {4.5f, 5.5f};
    const auto publish = [&](const char* name, JSValueHandle value) {
        expect(value.ptr && engine.setGlobalProperty(name, value), "a buffer was not created");
    };
    publish("__tnBuffer", engine.newArrayBuffer(bytes, sizeof(bytes)));
    publish("__tnEmpty", engine.newArrayBuffer(nullptr, 0));
    publish("__tnExternal", engine.newArrayBufferExternal(external, sizeof(external)));
    publish("__tnFloats", engine.createFloat32Array(floats, 3));
    publish("__tnView", engine.createFloat32ArrayView(view, 2));
    publish("__tnWords", engine.createUint32Array(words, 3));
    publish("__tnBytes", engine.createUint8Array(bytes, 4));
    expect(truth("__tnBuffer instanceof ArrayBuffer && new Uint8Array(__tnBuffer).join() === '10,20,30,40'"),
        "newArrayBuffer has the wrong bytes");
    expect(truth("__tnEmpty instanceof ArrayBuffer && __tnEmpty.byteLength === 0"), "an empty buffer has a length");
    expect(truth("__tnFloats instanceof Float32Array && __tnFloats.join() === '1.5,2.5,3.5'"),
        "createFloat32Array has the wrong values");
    expect(truth("__tnWords instanceof Uint32Array && __tnWords.join() === '100,200,4000000000'"),
        "createUint32Array has the wrong values");
    expect(truth("__tnBytes instanceof Uint8Array && __tnBytes.join() === '10,20,30,40'"),
        "createUint8Array has the wrong values");
    expect(truth("new Uint8Array(__tnExternal)[1] = 99, __tnView[1] = 7.5, true"), "a shared buffer refused a write");
    expect(external[1] == 99 && view[1] == 7.5f, "a write from JavaScript did not reach the shared memory");

    size_t size = 0;
    const auto* data = static_cast<const uint8_t*>(engine.getArrayBufferData(run("__tnBuffer"), &size));
    expect(data && size == 4 && data[3] == 40, "getArrayBufferData is wrong for an ArrayBuffer");
    data = static_cast<const uint8_t*>(engine.getArrayBufferData(run("__tnBytes.subarray(1, 3)"), &size));
    expect(data && size == 2 && data[0] == 20, "getArrayBufferData ignores where a typed array starts");
    size = 7;
    expect(!engine.getArrayBufferData(number, &size) && size == 0, "a number has buffer data");

    // Properties.
    expect(engine.setPropertyIndex(array, 1, number) && engine.toNumber(engine.getPropertyIndex(array, 1)) == 1.5,
        "an array element does not survive the round trip");
    expect(engine.setProperty(object, "own", number) && engine.hasProperty(object, "own") &&
        engine.toNumber(engine.getProperty(object, "own")) == 1.5, "a property does not survive the round trip");
    expect(engine.deleteProperty(object, "own") && !engine.hasProperty(object, "own") &&
        engine.isUndefined(engine.getProperty(object, "own")), "a deleted property is still there");
    expect(engine.isObject(engine.getGlobalProperty("__tnWords")) &&
        engine.isUndefined(engine.getGlobalProperty("__tnAbsent")), "getGlobalProperty is wrong");
    const auto described = run(R"JS((() => {
        const base = { inherited: 1 };
        const child = Object.create(base, { fixed: { value: 2 }, computed: { get() { throw new Error("ran a getter"); } } });
        return child;
    })())JS");
    JSPropertyInfo info;
    expect(engine.getPropertyInfo(described, "fixed", info) && info.kind == JSPropertyKind::Data && info.own &&
        !info.writable && !info.enumerable && !info.configurable && engine.toNumber(info.value) == 2,
        "getPropertyInfo is wrong for a read-only property");
    engine.releasePropertyInfo(info);
    expect(engine.getPropertyInfo(described, "inherited", info) && info.kind == JSPropertyKind::Data && !info.own &&
        info.writable && info.enumerable && info.configurable && engine.toNumber(info.value) == 1,
        "getPropertyInfo is wrong for an inherited property");
    engine.releasePropertyInfo(info);
    expect(engine.getPropertyInfo(described, "computed", info) && info.kind == JSPropertyKind::Accessor && info.own,
        "getPropertyInfo is wrong for a getter");
    engine.releasePropertyInfo(info);
    expect(engine.getPropertyInfo(described, "absent", info) && info.kind == JSPropertyKind::Missing,
        "getPropertyInfo finds an absent property");
    engine.releasePropertyInfo(info);
    expect(engine.setPrototypeOf(object, described) && engine.toNumber(engine.getProperty(object, "inherited")) == 1,
        "setPrototypeOf had no effect");

    // Errors: each one reaches the host once, with its message.
    const auto threw = [&](const char* message) {
        const bool had = engine.hasException();
        const std::string error = had ? engine.getException() : "";
        return had && error.find(message) != std::string::npos && !engine.hasException();
    };
    expect(!engine.evalScript("throw new Error('refused')", "values-contract.js"), "a failed script reports success");
    if (engine.hasException()) engine.getException();
    run("throw new Error('from script')");
    expect(threw("from script"), "an error of a script is lost");
    engine.getProperty(described, "computed");
    expect(threw("ran a getter"), "an error of a getter is lost");
    engine.call(run("(function () { throw new Error('from call'); })"), engine.getGlobal(), {});
    expect(threw("from call"), "an error of a called function is lost");
    engine.throwException("from host");
    expect(threw("from host"), "an error of the host is lost");
    const JSValueHandle sum = engine.call(run("(function (a, b) { return this.base + a + b; })"),
        run("({ base: 1 })"), {engine.newNumber(2), engine.newNumber(3)});
    expect(engine.toNumber(sum) == 6, "a call lost its receiver or an argument");

    truth("delete globalThis.__tnBuffer, delete globalThis.__tnEmpty, delete globalThis.__tnExternal, "
          "delete globalThis.__tnFloats, delete globalThis.__tnView, delete globalThis.__tnWords, "
          "delete globalThis.__tnBytes");
    for (const auto& handle : all) engine.freeHandle(handle);
    engine.clearFrameHandles();
    engine.gc();
    return passed;
}

// X086: private data lives and dies with its object. A new object at the address of a
// collected one must not inherit the old native pointer, and a receiver that is not an
// ordinary host object (an array here) keeps its data and reaches native methods.
bool checkPrivateDataDiesWithObject(mystral::js::Engine& engine) {
    static int stale = 0;
    static int arrayData = 0;
    for (int round = 0; round < 1000; ++round) {
        const auto dropped = engine.newObject();
        engine.setPrivateData(dropped, &stale);
        const bool stored = engine.getPrivateData(dropped) == &stale;
        engine.freeHandle(dropped);
        if (!stored) {
            std::cerr << "js-engine-contract: private data was not stored" << std::endl;
            return false;
        }
    }
    engine.gc();
    // JSC collects lazily, so allocate until its collector runs and reuses the dropped cells.
    for (int index = 0; index < 200000; ++index) {
        const auto fresh = engine.newObject();
        const bool clean = engine.getPrivateData(fresh) == nullptr;
        engine.freeHandle(fresh);
        if (!clean) {
            std::cerr << "js-engine-contract: new object " << index
                      << " inherited the private data of a collected object" << std::endl;
            return false;
        }
    }

    const auto array = engine.newArray(0);
    engine.setPrivateData(array, &arrayData);
    bool passed = engine.getPrivateData(array) == &arrayData;
    if (passed && engine.supportsNativeMethods()) {
        void* seen = nullptr;
        const auto method = engine.newMethod(
            "privateProbe",
            [&seen](mystral::js::Engine& engineRef, void* receiverPrivate,
                    const std::vector<mystral::js::JSValueHandle>&) {
                seen = receiverPrivate;
                return engineRef.newUndefined();
            });
        passed = engine.setProperty(array, "privateProbe", method) &&
            engine.setGlobalProperty("__tnPrivateArray", array) &&
            engine.evalScript("__tnPrivateArray.privateProbe(); delete globalThis.__tnPrivateArray;",
                              "private-data-receiver.js") &&
            seen == &arrayData;
        engine.freeHandle(method);
    }
    engine.freeHandle(array);
    engine.clearFrameHandles();
    return passed;
}

// X085: the time of 100,000 host property sets (10,000 new objects with 10 fields each) and of
// 100,000 index sets. Printed for the record, with no threshold.
bool timeHostPropertySets(mystral::js::Engine& engine) {
    static const char* const fields[] = {"f0", "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9"};
    const auto value = engine.newNumber(7);
    bool passed = value.ptr != nullptr;
    const auto namedStart = std::chrono::steady_clock::now();
    for (int objectIndex = 0; passed && objectIndex < 10000; ++objectIndex) {
        const auto object = engine.newObject();
        for (const char* field : fields) passed = passed && engine.setProperty(object, field, value);
        engine.freeHandle(object);
    }
    const auto namedEnd = std::chrono::steady_clock::now();
    // The fast path keeps the old answer for an object that refuses a new property.
    const auto frozen = engine.newObject();
    passed = passed && engine.setGlobalProperty("__tnFrozenHostObject", frozen) &&
        engine.evalScript("Object.freeze(__tnFrozenHostObject);", "frozen-host-object.js");
    const bool frozenAccepted = engine.setProperty(frozen, "added", value);
    if (engine.hasException()) engine.getException();
    passed = passed && !frozenAccepted &&
        engine.evalScript(R"JS((() => {
            if ("added" in __tnFrozenHostObject) throw new Error("a frozen host object took a property");
            delete globalThis.__tnFrozenHostObject;
        })())JS", "frozen-host-object-check.js");
    if (!passed) std::cerr << "js-engine-contract: a frozen host object accepted a property" << std::endl;
    engine.freeHandle(frozen);
    const auto array = engine.newArray(0);
    for (uint32_t index = 0; passed && index < 100000; ++index) {
        passed = engine.setPropertyIndex(array, index, value);
    }
    const auto indexEnd = std::chrono::steady_clock::now();
    engine.freeHandle(array);
    engine.freeHandle(value);
    engine.clearFrameHandles();
    using Ms = std::chrono::duration<double, std::milli>;
    std::cout << "js-engine-contract: property-sets=100000 ms=" << Ms(namedEnd - namedStart).count()
              << " index-sets=100000 ms=" << Ms(indexEnd - namedEnd).count() << std::endl;
    return passed;
}

bool checkNestedNativeCallbacks(mystral::js::Engine& engine) {
    int outerCalls = 0;
    int innerCalls = 0;
    int throwingOuterCalls = 0;
    int throwingInnerCalls = 0;

    const auto inner = engine.newFunction(
        "nestedInner",
        [&engine, &innerCalls](void*, const std::vector<mystral::js::JSValueHandle>& args) {
            innerCalls += 1;
            const double value = args.empty() ? 0 : engine.toNumber(args[0]);
            return engine.newNumber(value + 1);
        });
    const auto throwingInner = engine.newFunction(
        "nestedThrowingInner",
        [&engine, &throwingInnerCalls](
            void*, const std::vector<mystral::js::JSValueHandle>&) {
            throwingInnerCalls += 1;
            engine.throwException("nested native failure");
            return mystral::js::JSValueHandle{};
        });
    const auto outer = engine.newFunction(
        "nestedOuter",
        [&engine, inner, &outerCalls](
            void*, const std::vector<mystral::js::JSValueHandle>& args) {
            outerCalls += 1;
            const auto receiver = engine.newUndefined();
            const auto result = engine.call(inner, receiver, args);
            engine.freeHandle(receiver);
            return result;
        });
    const auto throwingOuter = engine.newFunction(
        "nestedThrowingOuter",
        [&engine, throwingInner, &throwingOuterCalls](
            void*, const std::vector<mystral::js::JSValueHandle>& args) {
            throwingOuterCalls += 1;
            const auto receiver = engine.newUndefined();
            const auto result = engine.call(throwingInner, receiver, args);
            engine.freeHandle(receiver);
            return result;
        });

    if (!inner.ptr || !throwingInner.ptr || !outer.ptr || !throwingOuter.ptr ||
        !engine.setGlobalProperty("__tnNestedOuter", outer) ||
        !engine.setGlobalProperty("__tnNestedThrowingOuter", throwingOuter)) {
        return false;
    }

    const bool passed = engine.evalScript(R"JS((() => {
        if (__tnNestedOuter(41) !== 42)
            throw new Error("nested native callback lost its return value");
        let caught = false;
        try {
            __tnNestedThrowingOuter();
        } catch (error) {
            caught = String(error).includes("nested native failure");
        }
        if (!caught)
            throw new Error("nested native callback lost its exception");
        if (__tnNestedOuter(1) !== 2)
            throw new Error("caught nested exception poisoned later reentrancy");
    })())JS", "v8-nested-native-callback-contract.js");

    const auto global = engine.getGlobal();
    engine.deleteProperty(global, "__tnNestedOuter");
    engine.deleteProperty(global, "__tnNestedThrowingOuter");
    engine.freeHandle(global);
    engine.freeHandle(throwingOuter);
    engine.freeHandle(outer);
    engine.freeHandle(throwingInner);
    engine.freeHandle(inner);
    engine.clearFrameHandles();

    return passed && !engine.hasException() && outerCalls == 2 && innerCalls == 2 &&
        throwingOuterCalls == 1 && throwingInnerCalls == 1 &&
        engine.outstandingHandleCount() == 0;
}

// Native bindings call back into JS while a script stack is live (`pushErrorScope` flushes
// recorded frame ops through `engine.call`). Draining microtasks inside `call` runs game promise
// continuations reentrantly there and resets three's shared pipeline descriptor under the outer
// call; the runtime pumps microtasks once per frame through `processMicrotasks` instead.
bool checkNativeCallDoesNotPumpMicrotasks(mystral::js::Engine& engine) {
    if (!engine.evalScript(R"JS((() => {
        globalThis.__tnCallMicrotaskRan = false;
        globalThis.__tnCallMicrotaskSchedule = (nativeCallback) => {
            Promise.resolve().then(() => {
                globalThis.__tnCallMicrotaskRan = true;
            });
            nativeCallback();
        };
    })())JS", "js-engine-call-microtask-setup.js")) {
        return false;
    }

    int nativeCallbackCalls = 0;
    const auto nativeCallback = engine.newFunction(
        "callMicrotaskNativeCallback",
        [&engine, &nativeCallbackCalls](
            void*, const std::vector<mystral::js::JSValueHandle>&) {
            nativeCallbackCalls += 1;
            return engine.newUndefined();
        });
    const auto schedule = engine.getGlobalProperty("__tnCallMicrotaskSchedule");
    const auto global = engine.getGlobal();
    if (!nativeCallback.ptr || !schedule.ptr || !engine.isFunction(schedule) || !global.ptr) {
        engine.freeHandle(schedule);
        engine.freeHandle(global);
        engine.freeHandle(nativeCallback);
        return false;
    }

    const auto callResult = engine.call(schedule, global, {nativeCallback});
    engine.freeHandle(callResult);
    const auto ranAfterCall = engine.getGlobalProperty("__tnCallMicrotaskRan");
    const bool pumpedInsideCall =
        engine.isBoolean(ranAfterCall) && engine.toBoolean(ranAfterCall);
    engine.freeHandle(ranAfterCall);
    engine.processMicrotasks();
    const auto ranAfterPump = engine.getGlobalProperty("__tnCallMicrotaskRan");
    const bool pumpedByProcessMicrotasks =
        engine.isBoolean(ranAfterPump) && engine.toBoolean(ranAfterPump);
    engine.freeHandle(ranAfterPump);

    engine.deleteProperty(global, "__tnCallMicrotaskSchedule");
    engine.deleteProperty(global, "__tnCallMicrotaskRan");
    engine.freeHandle(schedule);
    engine.freeHandle(global);
    engine.freeHandle(nativeCallback);
    engine.clearFrameHandles();
    return nativeCallbackCalls == 1 && !pumpedInsideCall && pumpedByProcessMicrotasks &&
        !engine.hasException();
}

}  // namespace

// PR #595, macOS desktop core: a worker's loop pumps microtasks between its queue check and its
// blocking wait. A wake posted in that gap was consumed by the pump, the wait then had no task,
// and terminate() joined that worker forever on the main thread. The rescue thread keeps a
// regression a failure with a message, not a hung test.
bool checkConsumedWakeReleasesWait(mystral::js::Engine& engine) {
    if (!engine.supportsBlockingTaskWait()) return true;
    std::atomic<bool> returned{false};
    std::atomic<bool> rescued{false};
    std::thread rescue([&] {
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
        while (!returned.load() && std::chrono::steady_clock::now() < deadline)
            std::this_thread::sleep_for(std::chrono::milliseconds(10));
        if (returned.load()) return;
        rescued.store(true);
        engine.wakeTaskWait();
    });
    engine.wakeTaskWait();
    engine.processMicrotasks();
    engine.waitForTask();
    returned.store(true);
    rescue.join();
    return !rescued.load();
}

#if defined(MYSTRAL_JS_V8)
// V8 marks the heap in foreground tasks that each post the next one. A pump that ran until the queue was empty did
// all of it in one frame: 10 to 13 ms every few seconds in a game with a 120 MB heap.
bool checkHeapMarkingSpreadsOverPumps(mystral::js::Engine& engine) {
    if (!engine.evalScript(
            "globalThis.__tnHeap = Array.from({ length: 1500000 }, (_, i) => ({ i, next: { i } }));",
            "js-engine-marking-setup.js"))
        return false;
    engine.gc();
    static bool finished = false;  // the callback stays with the isolate
    const auto start = engine.newFunction(
        "startMarking", [](void*, const std::vector<mystral::js::JSValueHandle>&) {
            v8::Isolate* isolate = v8::Isolate::GetCurrent();
            isolate->AddGCPrologueCallback(
                [](v8::Isolate*, v8::GCType, v8::GCCallbackFlags, void* data) { *static_cast<bool*>(data) = true; },
                &finished, v8::kGCTypeMarkSweepCompact);
            isolate->MemoryPressureNotification(v8::MemoryPressureLevel::kModerate);  // starts the marking
            return mystral::js::JSValueHandle{};
        });
    engine.freeHandle(engine.call(start, engine.newUndefined(), {}));
    int pumps = 0;
    for (; !finished && pumps < 10000; ++pumps) engine.processMicrotasks();
    std::cout << "js-engine-contract: heap marked in " << pumps << " pumps" << std::endl;
    engine.evalScript("delete globalThis.__tnHeap;", "js-engine-marking-cleanup.js");
    return finished && pumps > 5;
}
#endif

#if defined(TN_TEST_JSC_ON_LINUX)
namespace mystral::js {
std::unique_ptr<Engine> createJSCEngine();
}
#endif

std::unique_ptr<mystral::js::Engine> createContractEngine(mystral::js::EngineType type) {
#if defined(TN_TEST_JSC_ON_LINUX)
    // The engine factory offers JSC on Apple platforms only; this test compiles it on Linux.
    if (type == mystral::js::EngineType::JavaScriptCore) return mystral::js::createJSCEngine();
#endif
    return mystral::js::createEngine(type);
}

int main() {
    // Without helper threads all marking runs in the foreground tasks, so the number of pumps does not depend on them.
#if defined(MYSTRAL_JS_V8)
    v8::V8::SetFlagsFromString("--no-concurrent-marking");
#endif
    struct EngineCase {
        mystral::js::EngineType type;
        const char* name;
        bool checkNestedCallbacks;
        bool checkIsolatedMicrotasks;
    };
    const EngineCase engineCases[] = {
        {mystral::js::EngineType::V8, "V8", true, false},
        {mystral::js::EngineType::QuickJS, "QuickJS", false, true},
        {mystral::js::EngineType::JavaScriptCore, "JavaScriptCore", false, false},
    };

    size_t availableEngines = 0;
    for (const auto& engineCase : engineCases) {
        auto engine = createContractEngine(engineCase.type);
        if (!engine) {
            std::cout << "SKIP: " << engineCase.name << " is not compiled in";
            if (engineCase.type == mystral::js::EngineType::JavaScriptCore) {
                std::cout << " (on Linux it needs javascriptcoregtk-4.1 at configure time)";
            }
            std::cout << std::endl;
            continue;
        }
        availableEngines += 1;
        if (!checkBridgePropertySemantics(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " bridge property semantics failed" << std::endl;
            return EXIT_FAILURE;
        }
        if (!checkGlobalPropertyAssignmentSemantics(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " global property semantics failed" << std::endl;
            return EXIT_FAILURE;
        }
        if (!checkValuesBuffersAndProperties(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " values, buffers or properties differ from the contract" << std::endl;
            return EXIT_FAILURE;
        }
        if (!checkPrivateDataDiesWithObject(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " private data outlived its object" << std::endl;
            return EXIT_FAILURE;
        }
        if (!timeHostPropertySets(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " a host property set failed" << std::endl;
            return EXIT_FAILURE;
        }
        if (engineCase.checkNestedCallbacks && !checkNestedNativeCallbacks(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " nested callback semantics failed" << std::endl;
            return EXIT_FAILURE;
        }
        if (engineCase.checkIsolatedMicrotasks &&
            !checkNativeCallDoesNotPumpMicrotasks(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " native call pumped microtasks reentrantly" << std::endl;
            return EXIT_FAILURE;
        }
        if (!checkConsumedWakeReleasesWait(*engine)) {
            std::cerr << "js-engine-contract: " << engineCase.name
                      << " a wake consumed before the wait stranded the wait" << std::endl;
            return EXIT_FAILURE;
        }
#if defined(MYSTRAL_JS_V8)
        if (engineCase.type == mystral::js::EngineType::V8 && !checkHeapMarkingSpreadsOverPumps(*engine)) {
            std::cerr << "js-engine-contract: V8 marked the whole heap in one pump" << std::endl;
            return EXIT_FAILURE;
        }
#endif
        std::cout << "js-engine-contract: engine=" << engineCase.name
                  << " property=own-data global=assignment private=dies-with-object";
        if (engineCase.checkIsolatedMicrotasks) {
            std::cout << " microtasks=isolated";
        }
        if (engineCase.checkNestedCallbacks) {
            std::cout << " nested=return+exception+cleanup+reentrant";
        }
        std::cout << std::endl;
    }
    if (availableEngines == 0) {
        std::cerr << "js-engine-contract: no JavaScript engine is available" << std::endl;
        return EXIT_FAILURE;
    }
    return EXIT_SUCCESS;
}
