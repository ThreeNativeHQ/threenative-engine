// A spec must not read a cook cache from the caller's environment. The laptop offload runner sets
// THREENATIVE_COOK_CACHE_DIR for its builds, and with a foreign cache a test that compiles a
// model restores someone else's cooked output instead of running the pass it asserts on. Specs that
// want a cache stub it themselves with vi.stubEnv; `vitest.config.ts` loads this before every spec.
for (const name of [
  "THREENATIVE_COOK_CACHE_DIR",
  "THREENATIVE_COOK_CACHE_URL",
  "THREENATIVE_COOK_CACHE_TOKEN",
])
  Reflect.deleteProperty(process.env, name);
