#pragma once

// Isolated differential builds only. Emit the compiler's location inside an implementation,
// independently of traffic through its binding or any nested helper.
#ifdef TN_TEST_BINDING_SITES
#include <source_location>

namespace tn::engine {
inline thread_local void (*operationTrace)(std::source_location, const void*) = nullptr;
}  // namespace tn::engine
#define TN_TRACE_OPERATION() \
    do { \
        if (::tn::engine::operationTrace) \
            ::tn::engine::operationTrace(std::source_location::current(), this); \
    } while (false)
#else
#define TN_TRACE_OPERATION() ((void)0)
#endif
