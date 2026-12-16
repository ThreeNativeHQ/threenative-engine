/**
 * The marker a build writes when it ran through `threenative.config.ts` (owner,
 * 2026-12-15: "game shouldnt even start if it doesnt have this threenative.config.ts").
 *
 * It is `__TN_GAME__`, the game's name from the loaded config. The `threenative()` Vite plugin
 * writes it onto every page (dev and build), the native bundlers write it into the bundle, and a
 * worker receives it with its first message. A game built any other way has no config, so every
 * tool took defaults in silence: its web build served raw models while a native bundle cooked
 * them, and the cook removed the named groups the game looked up.
 */
export const CONFIG_MARKER_GLOBAL = "__TN_GAME__";

/** Throws `TN_CONFIG_MISSING` unless the build wrote a non-empty game name. */
export function assertThreeNativeConfig(): void {
  const marker = (globalThis as Record<string, unknown>)[CONFIG_MARKER_GLOBAL];
  if (typeof marker === "string" && marker.length > 0) return;
  throw new Error(
    "TN_CONFIG_MISSING: this game was not built through threenative.config.ts, so it does not start. Add threenative.config.ts at the project root (`npx create-threenative` scaffolds one) and put threenative() from the create-threenative package in the plugins of vite.config.ts. A native bundle gets the marker from `threenative build`.",
  );
}
