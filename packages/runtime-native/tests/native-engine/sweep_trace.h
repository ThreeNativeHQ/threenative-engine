#pragma once

#include "engine/abi/abi_internal.h"

#include <string>

// Names indicate ABI traffic only. A call can still fail or dispatch to a stub.
inline const char* sweepTrace(bool start) {
    static std::string names;
    names.clear();
    tn::abi::crossingHistogramEnable(start);
    if (!start) {
        for (const auto& entry : tn::abi::crossingHistogram()) {
            names += entry.first;
            names += '\n';
        }
    }
    return names.c_str();
}
