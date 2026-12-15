import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    testTimeout: 30_000,
    // afterEach deletes fixture trees; the 10s hook default timed out on the Android clean-room tree.
    hookTimeout: 60_000,
    include: ["tests/**/*.test.{ts,mjs}"],
  },
});
