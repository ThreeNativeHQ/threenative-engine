#include "mystral/js/engine.h"
#include "tn_anyhair.h"

#include <cstdlib>
#include <cstring>
#include <memory>

namespace mystral::metahuman {
void installAnyHairBinding(js::Engine *engine, js::JSValueHandle host) {
  engine->setProperty(host, "solveAnyHair", engine->newFunction(
    "solveAnyHair", [engine](void *, const std::vector<js::JSValueHandle> &args) {
      constexpr size_t max_request_bytes = 72'000'044;
      size_t size = 0;
      const auto *input = args.size() == 1
          ? static_cast<const uint8_t *>(engine->getArrayBufferData(args[0], &size)) : nullptr;
      if (!input || size > max_request_bytes) {
        engine->throwException("TN_NATIVE_ANYHAIR_ARGUMENT: invalid solve request buffer");
        return engine->newUndefined();
      }
      const std::unique_ptr<uint8_t, decltype(&std::free)> output(
          tn_anyhair_solve(input, static_cast<uint32_t>(size), 1), &std::free);
      if (!output) {
        engine->throwException(tn_anyhair_error());
        return engine->newUndefined();
      }
      uint32_t length;
      std::memcpy(&length, output.get(), sizeof(length));
      return engine->newArrayBuffer(output.get(), length);
    }));
}
}
