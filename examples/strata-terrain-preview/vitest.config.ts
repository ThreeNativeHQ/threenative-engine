import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  test: {
    environment: "node",
    include: ["__tests__/*.spec.ts"],
    maxWorkers: 1,
    setupFiles: ["../../test-support/vitest-config-marker.ts"],
  },
});
