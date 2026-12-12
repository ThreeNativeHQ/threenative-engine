import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { captureFrames, captureV8Steps, checkImages } from "../spikes/scriptc/replay-captures.mjs";
// @ts-expect-error The spike has no declarations.
import { captureQueue } from "../spikes/scriptc/replay-player.mjs";
const plan = {
  frames: 8,
  scenario: { viewport: { width: 32, height: 24 }, warmupFrames: 2 },
  checkpoints: [
    { frame: 2, kind: "warmup" },
    { frame: 4, step: 0 },
    { frame: 8, step: 1 },
  ],
};

it("captures the same held frames and preserves authored V8 screenshot labels", () => {
  const scenario = {
    artifacts: { screenshots: "after" },
    steps: [
      { kind: "input", press: "ArrowRight", release: true },
      { kind: "wait", screenshot: "at end" },
    ],
  };
  expect(captureV8Steps(plan, scenario)).toEqual(["before.png", "tn-frame-4.png", "at-end.png"]);
  expect(scenario.steps[0]).toMatchObject({
    press: "ArrowRight",
    release: true,
    screenshot: "tn-frame-4",
  });
  expect(scenario.artifacts.screenshots).toBe("before-after");
  expect(() => captureV8Steps(plan, { steps: [{ screenshot: "x" }, { screenshot: "x" }] })).toThrow(
    /TN_REPLAY_CAPTURE/,
  );
  expect(captureFrames(plan, "dir", "scriptw").map((e: { frame: number }) => e.frame)).toEqual([
    2, 4, 8,
  ]);
});

it("accepts only in-order one-shot window requests from the actual capture queue", () => {
  const frames = captureFrames(plan, "dir", "scriptw");
  const queue = captureQueue(plan, frames);
  expect(() => queue.finish()).toThrow(/MISSING_CAPTURE/);
  expect(() => queue.take(4)).toThrow(/CAPTURE_FRAME/);
  for (const frame of [2, 4, 8]) expect(queue.take(frame).frame).toBe(frame);
  queue.finish();
  expect(() => queue.take(8)).toThrow(/CAPTURE_FRAME/);
  expect(() => captureQueue(plan, [frames[1], frames[0]])).toThrow(/CAPTURE_FRAME/);
  expect(() => captureQueue(plan, [{ frame: 9, path: "bad.png" }])).toThrow(/CAPTURE_FRAME/);
});

function image(w: number, h: number, colour: number) {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++)
    png.data.writeUInt32BE((colour ? ((i + colour) % 256) * 0x1010100 : 0) + 255, 4 * i);
  return PNG.sync.write(png);
}

it("rejects blank, missing, corrupt, mismatched viewport and entirely unchanged captures", () => {
  const root = mkdtempSync(join(tmpdir(), "tn-paired-"));
  try {
    const frames = captureFrames(plan, root, "v8");
    expect(() => checkImages(plan, frames)).toThrow();
    for (const item of frames) writeFileSync(item.path, image(32, 24, item.frame));
    const good = readFileSync(frames[0].path);
    expect(checkImages(plan, frames)).toHaveLength(3);
    expect(() => checkImages(plan, frames.slice(1))).toThrow(/CAPTURE/);
    for (const invalid of [image(32, 24, 0), image(31, 24, 4), good.subarray(0, 48)]) {
      writeFileSync(frames[0].path, invalid);
      expect(() => checkImages(plan, frames)).toThrow();
    }
    for (const item of frames) writeFileSync(item.path, good);
    expect(() => checkImages(plan, frames)).toThrow(/UNCHANGED/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
