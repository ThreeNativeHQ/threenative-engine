# C++ kernels — when the game needs a hot loop that the engine does not have

A kernel is one C++ file in the game. Import it, and the build compiles it for the target platform.
It computes numbers in whole arrays. It does not draw, and it does not see scene objects.

## Pick the layer first

| Need | Use |
| --- | --- |
| A built-in covers it | The built-in. Search first: `engine_search_capabilities` |
| Game rules: score, health, states, a few dozen enemies | TypeScript |
| Per-particle or per-vertex work whose result stays on the GPU | TSL compute with `ComputeDrivenRegistry`, or `GPUParticles3D` |
| A CPU loop over hundreds of items or more that `TN_FRAME_BUDGET` shows in `update`, and whose result the game reads back: a flock, a crowd, ballistics, a grid solver | A C++ kernel |

Write the TypeScript version first when you do not know that the loop is hot. Move it only after you measure it.

## Do it

1. Install the compiler once: `pnpm add -D @yowasp/clang@22.0.0-git20695-13`. It runs in Node, so the
   machine needs no C++ tools. It adds about 100 MB to `node_modules` and nothing to the game.
2. Write `src/kernels/push.cpp`:

```cpp
#include <tn_kernel.h>
#include <cmath>

constexpr int MAX = 4096;
TN_BUFFER(float, bodies, 4 * MAX)   // x, z, vx, vz

TN_EXPORT(void, tick)(int count, float dt) {
  for (int i = 0; i < count; i++) {
    bodies[i * 4] += bodies[i * 4 + 2] * dt;
    bodies[i * 4 + 1] += bodies[i * 4 + 3] * dt;
  }
}
```

3. Import it. A buffer is a typed array over the kernel's memory, and a function is a direct call:

```ts
import push from "./kernels/push.cpp";

push.bodies.set(startPositions); // once
push.tick(count, dt); // one call per tick, not one per body
```

4. Run `pnpm dev` or `pnpm build` once before `tsc`. The compile writes `push.cpp.d.ts` beside the
   source. Commit both files.

## Draw many results

Let the kernel write column-major matrices into a buffer, then copy them in one call:

```ts
mesh.instanceMatrix.array.set(flock.matrices.subarray(0, count * 16));
mesh.instanceMatrix.needsUpdate = true;
mesh.boundingSphere = arenaSphere; // moving instances: give the batch its real bounds
```

## Platforms

One source runs on every target. The build picks the form, and the results are the same.

| Target | Form | Speed |
| --- | --- | --- |
| Web, desktop, Android | WebAssembly | Flock of 8,000 in Chrome: update 1.87 to 1.12 ms, frame 4.3 to 3.0 ms. At 50 agents: no gain |
| iOS, Android with QuickJS | Plain JavaScript, because these engines have no WebAssembly | About the same as TypeScript. Keep the counts low there |

An iOS or QuickJS build also needs the converter: `pnpm add -D binaryen@134.0.0`.

## Rules

- **Copy arrays, not objects.** One call per tick with whole arrays. A call per body gives the time back.
- **Read `kernel.bodies` again after each call.** A kernel that allocates can move its memory, and a
  view that you kept is then empty. The property always returns the current one.
- **Fix the sizes.** `TN_BUFFER` takes a constant count. Check the count in the game before you call.
- **The standard library works** (`<vector>`, `<algorithm>`, `<cmath>`, SIMD). Exceptions, files, clocks,
  threads and `printf` do not.
- **State is shared.** Each import of one file gives the same kernel and the same memory.
- **Test it as a function.** Compare one tick with a small TypeScript version in a unit test.
- Buffer types: `float`, `double`, `int`, and `int8_t` to `uint32_t`. Exported functions take and return the
  same types. 64-bit integers stay inside the kernel.

## Errors

| Code | Fix |
| --- | --- |
| `TN_KERNEL_TOOLCHAIN_MISSING` | Run the install command that the message prints |
| `TN_KERNEL_COMPILE` | Read the `file:line:column` below it. It is the compiler's own message |
| `TN_KERNEL_BUFFER_TYPE` | Use one of the types that the message lists |
| `TN_KERNEL_INT64` | An exported function uses a 64-bit integer. Use `int32_t` or `double` |
| `TN_KERNEL_NO_SYSTEM` | The kernel aborted, ran out of memory or used the system. Remove that call or check the sizes |
| `RuntimeError: memory access out of bounds` | A wrong index in the kernel. The stack names the C++ function. The engine is not affected |
