/**
 * Unit specs build no game through `threenative.config.ts`, so they carry the marker a real build
 * writes (`packages/core/src/config-marker.ts`) and `defineGame(...).start()` passes its guard.
 * `packages/core/__tests__/config-marker.spec.ts` stubs it away to prove the refusal.
 */
(globalThis as Record<string, unknown>).__TN_GAME__ ??= "vitest";
