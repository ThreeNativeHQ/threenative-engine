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
        tn::abi::crossingTrace = [](std::string_view name) {
            sites += "@call ";
            sites += name;
            sites += '\n';
        };
        tn::binding::bindingSite = [](std::source_location at, const void* self, bool setter) {
            ++bindings;
            dispatch = self;
            const std::string_view path(at.file_name());
            const auto root = path.rfind("engine/abi/");
            if (root == path.npos || path.ends_with("binding.h")) return;
            sites += setter ? "@setsite " : "@site ";
            sites += path.substr(root);
            sites += ":" + std::to_string(at.line()) + "\n";
        };
        tn::engine::operationTrace = [](std::source_location at, const void* self) {
            const std::string_view path(at.file_name()), signature(at.function_name());
            const auto root = path.rfind("/engine/");
            // A fluent return type can have the same namespace as the method.
            const auto function = signature.substr(0, signature.find('('));
            // Ignore namespaces inside a class template's arguments (CurveT<tn::engine::Vector2>).
            const auto args = function.rfind(">::");
            const auto open = args == function.npos ? function.npos : function.rfind('<', args);
            const auto start = function.rfind("tn::engine::", open);
            if (root == path.npos || start == signature.npos) return;
            const auto name = function.substr(start + sizeof("tn::engine::") - 1);
            sites += receiver && receiver == dispatch && receiver == self ? "@self " : "@body ";
            sites += path.substr(root + 1);
            sites += ":" + std::to_string(at.line()) + " ";
            if (open == function.npos) sites += name;
            else {
                sites += name.substr(0, name.rfind('<'));
                sites += function.substr(args + 1);
            }
            sites += '\n';
        };
    } else {
        tn::engine::operationTrace = nullptr;
        tn::binding::bindingSite = nullptr;
        tn::abi::crossingTrace = nullptr;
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
