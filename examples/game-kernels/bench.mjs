#!/usr/bin/env node
/**
 * PRD-1029 AC-3: does the C++ arm lower the whole frame's CPU time, and what does it cost when the flock is small?
 *
 * One headed browser and one page at a time, in ABBA order: js, cpp, cpp, js per workload. Each run reads
 * `TN_FRAME_BUDGET` windows after the first, which holds the start. fps is not reported: the display caps it.
 *
 * Usage: node bench.mjs [--rounds 1] [--windows 2]
 */
import os from "node:os";
import { parseStandalonePlaytestArgs, withBrowserCapture } from "@threenative/playtest/runner";

const option = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index < 0 ? fallback : Number(process.argv[index + 1]);
};
const rounds = option("rounds", 1);
const windows = option("windows", 2);
const PORT = 5312;
const url = (arm, agents) => `http://127.0.0.1:${PORT}/?arm=${arm}&agents=${agents}&bench`;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const parsed = parseStandalonePlaytestArgs([
  "--scenario",
  "playtests/flock.playtest.json",
  "--url",
  `http://127.0.0.1:${PORT}/?arm=cpp&agents=50`,
  "--server-command",
  `pnpm exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
  "--browser-recipe",
  "webgpu",
  "--headed",
]);

// The whole series runs inside one capture callback.
const config = { ...parsed, timeoutMs: 300_000 };

const runs = [];
await withBrowserCapture(config, async ({ page }) => {
  const adapter = await page.evaluate(async () => {
    const info = (await navigator.gpu.requestAdapter())?.info;
    return `${info?.vendor} ${info?.architecture}`;
  });
  console.log(`adapter ${adapter}, load ${os.loadavg()[0].toFixed(1)} at the start`);
  const read = async (arm, agents) => {
    const seen = [];
    const listen = (message) => {
      const line = message.text();
      const at = line.indexOf("TN_FRAME_BUDGET");
      if (at < 0) return;
      const json = line.indexOf("{", at);
      if (json >= 0) seen.push(JSON.parse(line.slice(json, line.lastIndexOf("}") + 1)));
    };
    page.on("console", listen);
    await page.goto(url(arm, agents));
    const deadline = Date.now() + 60_000;
    while (seen.length < windows + 1) {
      if (Date.now() > deadline)
        throw new Error(`${arm} ${agents}: ${seen.length} budget windows in 60 s`);
      await page.waitForTimeout(100);
    }
    page.off("console", listen);
    for (const report of seen.slice(1, windows + 1))
      runs.push({ arm, agents, report, load: os.loadavg()[0] });
  };
  for (let round = 0; round < rounds; round += 1)
    for (const agents of [8000, 50])
      for (const arm of ["js", "cpp", "cpp", "js"]) await read(arm, agents);
});

if (process.argv.includes("--raw")) console.log(JSON.stringify(runs[0].report, null, 1));
// The mean, not p50: a display faster than the 60 Hz tick has many frames with no tick in them.
const METERS = {
  "whole frame, ms per frame": (report) => report.frame.mean,
  "update, ms per tick": (report) => report.phases.update.mean / report.substeps.mean,
};
for (const agents of [8000, 50])
  for (const [name, meter] of Object.entries(METERS)) {
    const [js, cpp] = ["js", "cpp"].map((arm) =>
      runs
        .filter((run) => run.arm === arm && run.agents === agents)
        .map((run) => meter(run.report)),
    );
    if (![...js, ...cpp].every(Number.isFinite))
      throw new Error(`${name}: a window has no reading`);
    const span = (values) =>
      `${median(values).toFixed(3)} (${Math.min(...values).toFixed(3)} to ${Math.max(...values).toFixed(3)}, n=${values.length})`;
    console.log(
      `${agents} agents, ${name}: js ${span(js)}, cpp ${span(cpp)}, delta ${(median(cpp) - median(js)).toFixed(3)}`,
    );
  }
console.log(`load ${os.loadavg()[0].toFixed(1)} at the end`);
