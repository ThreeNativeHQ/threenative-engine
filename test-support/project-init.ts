/**
 * A spec that starts a game imports this first. It writes the init record that the `threenative()`
 * Vite plugin writes onto a real page (`packages/core/src/config-marker.ts`), so
 * `defineGame(...).start()` passes its TN_CONFIG_MISSING gate. It is imported per spec, not set
 * globally, so every other spec runs with no record, as a core-only install would.
 * `packages/core/__tests__/config-marker.spec.ts` proves the gate without it.
 */
(globalThis as Record<string, unknown>).__TN_INIT__ ??= { route: "project", game: "vitest" };
