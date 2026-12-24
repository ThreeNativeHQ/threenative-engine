#include "mystral/js/engine.h"

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

namespace {

mystral::js::EngineType parseEngine(const char* name) {
    if (std::string(name) == "quickjs") return mystral::js::EngineType::QuickJS;
    if (std::string(name) == "v8") return mystral::js::EngineType::V8;
    return mystral::js::EngineType::Unknown;
}

}  // namespace

int main(int argc, char** argv) {
    const char* engineName = argc > 1 ? argv[1] : "quickjs";
    const auto engineType = parseEngine(engineName);
    if (engineType == mystral::js::EngineType::Unknown) {
        std::cerr << "usage: handle_lifetime_test [quickjs|v8]" << std::endl;
        return EXIT_FAILURE;
    }

    auto engine = mystral::js::createEngine(engineType);
    if (!engine) {
        std::cout << "SKIP: " << engineName << " is not compiled in" << std::endl;
        return 77;
    }

    const uint64_t callbackChurn = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 0;
    if (callbackChurn > 0) {
        auto* enginePtr = engine.get();
        uint64_t callbackCount = 0;
        double callbackChecksum = 0;
        auto churnCallback = engine->newFunction("callbackChurn", [
            enginePtr,
            &callbackCount,
            &callbackChecksum
        ](void*, const std::vector<mystral::js::JSValueHandle>& args) {
            callbackCount += 1;
            for (const auto argument : args) callbackChecksum += enginePtr->toNumber(argument);
            return enginePtr->newUndefined();
        });
        if (!engine->setGlobalProperty("__tnCallbackChurn", churnCallback)) return EXIT_FAILURE;
        const std::string script = "for (let i = 0; i < " + std::to_string(callbackChurn) +
            "; i++) globalThis.__tnCallbackChurn(i, i + 1, i + 2);";
        const auto start = std::chrono::steady_clock::now();
        if (!engine->evalScript(script.c_str(), "callback-churn.js")) return EXIT_FAILURE;
        const auto elapsed = std::chrono::steady_clock::now() - start;
        const double elapsedSeconds = std::chrono::duration<double>(elapsed).count();
        const double callbacksPerSecond = static_cast<double>(callbackCount) / elapsedSeconds;
        std::cout << "callback-churn=" << callbackCount
                  << " callbacks-per-second=" << callbacksPerSecond
                  << " checksum=" << callbackChecksum << std::endl;
        engine->freeHandle(churnCallback);
        if (callbackCount != callbackChurn) return EXIT_FAILURE;
    }

    constexpr size_t kChurn = 512;
    std::vector<mystral::js::JSValueHandle> handles;
    handles.reserve(kChurn);
    for (size_t i = 0; i < kChurn; ++i) {
        handles.push_back(engine->newObject());
    }

    for (auto handle : handles) {
        engine->freezeHandle(handle);
        engine->freeHandle(handle);
    }
    handles.clear();

    {
        mystral::js::JSValueGuard guard(*engine, engine->newObject());
        if (!guard) return EXIT_FAILURE;
    }

    auto* enginePtr = engine.get();
    mystral::js::JSValueHandle retainedCallbackArgument;
    auto retainingCallback = engine->newFunction("retain", [enginePtr, &retainedCallbackArgument](
        void*, const std::vector<mystral::js::JSValueHandle>& args) {
        if (!args.empty()) {
            retainedCallbackArgument = enginePtr->retainHandle(args[0]);
        }
        return enginePtr->newUndefined();
    });
    auto callbackArgument = engine->newObject();
    auto callbackThis = engine->newUndefined();
    auto callbackResult = engine->call(retainingCallback, callbackThis, {callbackArgument});
    if (callbackResult.ptr) engine->freeHandle(callbackResult);
    engine->freeHandle(callbackThis);
    engine->freeHandle(callbackArgument);
    if (retainedCallbackArgument.ptr) engine->freeHandle(retainedCallbackArgument);
    engine->freeHandle(retainingCallback);

    // One typed read makes no handle that outlives it, and tells a missing number from a wrong one.
    {
        using Read = mystral::js::Engine::NumberRead;
        if (!engine->evalScript("globalThis.__tnRead = { x: 2.5, word: 'a', get bad() { throw new Error('no'); } }", "read.js"))
            return EXIT_FAILURE;
        mystral::js::JSValueGuard object(*engine, engine->getGlobalProperty("__tnRead"));
        const size_t before = engine->outstandingHandleCount();
        double x = 0, untouched = 7;
        if (engine->readNumber(object.get(), "x", x) != Read::Number || x != 2.5 ||
            engine->readNumber(object.get(), "missing", untouched) != Read::Undefined ||
            engine->readNumber(object.get(), "word", untouched) != Read::Other ||
            engine->readNumber(object.get(), "bad", untouched) == Read::Number || untouched != 7) return EXIT_FAILURE;
        if (engine->outstandingHandleCount() != before) return EXIT_FAILURE;
        (void)engine->getException();
    }

    // The frame end frees what a binding left, and keeps what one protected, whatever order they were made in.
    {
        const auto kept = engine->newNumber(41);
        engine->protect(kept);
        for (size_t i = 0; i < kChurn; ++i) (void)engine->newNumber(double(i));
        const auto alsoKept = engine->newNumber(42);
        engine->protect(alsoKept);
        engine->clearFrameHandles();
        if (engine->outstandingHandleCount() != 2 || engine->toNumber(kept) != 41 || engine->toNumber(alsoKept) != 42)
            return EXIT_FAILURE;
        engine->unprotect(kept);
        engine->unprotect(alsoKept);
    }

    if (engineType == mystral::js::EngineType::V8) {
        // The shared `undefined` outlives a protect and unprotect, and a second free of one handle frees nothing else.
        const auto undefined = engine->newUndefined();
        engine->protect(undefined);
        engine->unprotect(undefined);
        const auto first = engine->newNumber(1);
        engine->freeHandle(first);
        engine->freeHandle(first);
        const auto second = engine->newNumber(2), third = engine->newNumber(3);
        if (second.ptr == third.ptr || engine->toNumber(second) != 2 || engine->toNumber(third) != 3 ||
            !engine->isUndefined(engine->newUndefined())) return EXIT_FAILURE;
        engine->freeHandle(second);
        engine->freeHandle(third);
    }

    const size_t outstanding = engine->outstandingHandleCount();
    std::cout << "engine=" << engineName << " handles-created=" << kChurn
              << " handles-freed=" << kChurn << " outstanding=" << outstanding << std::endl;
    return outstanding == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
