import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigFromFile } from "vite";
import { afterAll, expect, it } from "vitest";

const example = fileURLToPath(new URL("..", import.meta.url));
const consumer = mkdtempSync(join(tmpdir(), "tn-vite-config-consumer-"));

afterAll(() => {
  rmSync(consumer, { recursive: true, force: true });
});

it("loads in a clean consumer that lacks the stream origin script", async () => {
  // The native release clean-consumer proofs copy this config into a scaffolded project without
  // `scripts/stream-origin.mjs` (PRD-979). A literal dynamic import makes the config bundle fail
  // with UNRESOLVED_IMPORT even though the plugin applies to `serve` only.
  copyFileSync(join(example, "vite.config.ts"), join(consumer, "vite.config.ts"));
  copyFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/physics/__tests__/fixtures/physics-parity.scenario.json",
        import.meta.url,
      ),
    ),
    join(consumer, "physics-parity.scenario.json"),
  );
  writeFileSync(join(consumer, "package.json"), '{"type":"module"}\n');
  symlinkSync(join(example, "node_modules"), join(consumer, "node_modules"), "junction");
  const loaded = await loadConfigFromFile(
    { command: "build", mode: "production" },
    join(consumer, "vite.config.ts"),
  );
  expect(loaded?.config.plugins?.length).toBeGreaterThan(0);
});
