#pragma once

#include "engine/abi/abi_internal.h"

#include <string>
#ifdef TN_TEST_BINDING_SITES
#include "engine/abi/binding.h"
#include "engine/foundation/operation_trace.h"
#include <string_view>
#endif

// Names indicate ABI traffic only. A call can still fail or dispatch to a stub.
inline const char* sweepTrace(bool start) {
    static std::string names;
    names.clear();
#ifdef TN_TEST_BINDING_SITES
    static std::string sites;
    static const void* receiver;
    static const void* dispatch;
    static unsigned bindings;
    if (start) {
        // A second start isolates the operation from the receiver's single identity getter.
        receiver = tn::binding::bindingSite && bindings == 1 ? dispatch : nullptr;
        dispatch = nullptr;
        bindings = 0;
        sites.clear();
        tn::binding::bindingSite = [](std::source_location at, const void* self) {
            ++bindings;
            dispatch = self;
            const std::string_view path(at.file_name());
            const auto root = path.rfind("engine/abi/");
            if (root == path.npos || path.ends_with("binding.h")) return;
            sites += "@site ";
            sites += path.substr(root);
            sites += ":" + std::to_string(at.line()) + "\n";
        };
        tn::engine::operationTrace = [](std::source_location at, const void* self) {
            const std::string_view path(at.file_name()), signature(at.function_name());
            const auto root = path.rfind("/engine/");
            const auto start = signature.find("tn::engine::");
            if (root == path.npos || start == signature.npos) return;
            const auto name = signature.substr(start + sizeof("tn::engine::") - 1);
            sites += receiver && receiver == dispatch && receiver == self ? "@self " : "@body ";
            sites += path.substr(root + 1);
            sites += ":" + std::to_string(at.line()) + " ";
            sites += name.substr(0, name.find('('));
            sites += '\n';
        };
    } else {
        tn::engine::operationTrace = nullptr;
        tn::binding::bindingSite = nullptr;
        names = sites;
    }
#endif
    tn::abi::crossingHistogramEnable(start);
    if (!start) {
        for (const auto& entry : tn::abi::crossingHistogram()) {
            names += entry.first;
            names += '\n';
        }
    }
    return names.c_str();
}
