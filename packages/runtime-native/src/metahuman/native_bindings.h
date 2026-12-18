#pragma once

namespace mystral::js {
class Engine;
}

namespace mystral::metahuman {

/**
 * Install `globalThis.__THREENATIVE_NATIVE__.metahuman`, the native half of the MetaHuman
 * facial rig: the same `packages/metahuman/cpp` C ABI the browser WASM build exports, behind
 * the same `js::Engine` seam native physics uses.
 *
 * The installed object is a flat function set over ABI handles. A handle is the ABI's own
 * never-reused id, so a destroyed rig's id can never resolve to the next rig, and the JS side
 * never holds a pointer. `liveCount` is the one member that is not handle-scoped: it reports how
 * many rigs the process holds, which is the number a create/dispose cycle must return to.
 */
bool initializeNativeMetaHumanBindings(js::Engine *engine);

// Body kernels are stateless and can be installed in a worker's own isolate.
bool initializeNativeBodyWorkerBindings(js::Engine *engine);

} // namespace mystral::metahuman
