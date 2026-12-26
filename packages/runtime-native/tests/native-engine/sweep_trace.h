#pragma once

#include "engine/abi/abi_internal.h"

#include <string>
#ifdef TN_TEST_BINDING_SITES
#include "engine/abi/binding.h"
#include <string_view>
#endif

// Names indicate ABI traffic only. A call can still fail or dispatch to a stub.
inline const char* sweepTrace(bool start) {
    static std::string names;
    names.clear();
#ifdef TN_TEST_BINDING_SITES
    static std::string sites;
    if (start) {
        sites.clear();
        tn::binding::bindingSite = [](std::source_location at) {
            const std::string_view path(at.file_name());
            const auto root = path.rfind("engine/abi/");
            if (root == path.npos || path.ends_with("binding.h")) return;
            sites += "@site ";
            sites += path.substr(root);
            sites += ":" + std::to_string(at.line()) + "\n";
        };
    } else {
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
