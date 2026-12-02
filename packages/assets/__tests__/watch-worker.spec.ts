import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { basisTranscoderPaths } from "../../../test-support/three-basis.js";
import { type IAssetWatchSummary, watchAssets } from "../src/watch.js";

it("keeps the event loop responsive during a single-slot watch cook", async () => {
  const root = await makeTempDir("threenative-watch-worker-");
  const source = join(root, "assets");
  await mkdir(source);
  let onChange: (summary: IAssetWatchSummary) => void = () => {};
  const burst = new Promise<IAssetWatchSummary>((resolve) => {
    onChange = resolve;
  });
  const watcher = watchAssets({
    concurrency: 1,
    config: {
      textures: {
        floor: { meanDeltaE00: 100, ssim: 0 },
        overrides: [{ glob: "brick.png", codec: "etc1s" }],
      },
    },
    cwd: root,
    debounceMs: 25,
    onChange,
    runtimeDecoders: { ktx2: true, meshopt: true },
    transcoder: basisTranscoderPaths(),
  });
  try {
    await watcher.ready;
    const intervalMs = 10;
    let previousTick = performance.now();
    let maxLagMs = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxLagMs = Math.max(maxLagMs, now - previousTick - intervalMs);
      previousTick = now;
    }, intervalMs);
    try {
      await copyFile(
        new URL("../../../tools/unreal-reference/gi/neon-corridor/brick.png", import.meta.url),
        join(source, "brick.png"),
      );
      expect((await burst).compiled).toEqual(["brick.png"]);
    } finally {
      clearInterval(timer);
    }
    const manifest = JSON.parse(
      await readFile(join(root, "public", "assets.manifest.json"), "utf8"),
    );
    expect(manifest.entries["brick.png"]).toMatchObject({
      format: "etc1s",
      output: expect.stringMatching(/\.ktx2$/u),
    });
    console.info(`single-slot watch cook max event-loop lag: ${maxLagMs.toFixed(1)} ms`);
    expect(maxLagMs).toBeLessThan(200);
  } finally {
    watcher.close();
  }
});
