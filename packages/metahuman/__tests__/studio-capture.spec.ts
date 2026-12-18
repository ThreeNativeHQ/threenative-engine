import { rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { build } from "tsup";
import { expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";

interface IFixture {
  rgba: number[];
  colorType: number;
  pngMatches: boolean;
  backgroundRestored: boolean;
  clearAlpha: number;
  clearColor: number;
  targetRestored: boolean;
  duringReadback: { target: boolean; background: boolean; clearAlpha: number };
  error: string | null;
}

/** Largest channel distance from `rgb` over the pixels `pick` selects. */
function drift(
  rgba: readonly number[],
  rgb: readonly number[],
  pick: (alpha: number, x: number) => boolean,
) {
  let worst = 0;
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!pick(rgba[i + 3] as number, (i / 4) % 64)) continue;
    count++;
    for (let c = 0; c < 3; c++)
      worst = Math.max(worst, Math.abs((rgba[i + c] as number) - (rgb[c] as number)));
  }
  return { worst, count };
}

/** Straight colour multiplied back by alpha: what a capture without the divide would write. */
const premultiplied = (rgba: readonly number[]) =>
  rgba.map((v, i) => (i % 4 === 3 ? v : Math.round((v * (rgba[i - (i % 4) + 3] as number)) / 255)));

// Fringe tolerance: an edge or blended pixel is within 3 of 255 levels of its surface colour.
const TOLERANCE = 3;
const ORANGE = [255, 128, 64];
const GREEN = [64, 255, 128];
const onDisc = (_alpha: number, x: number) => x < 32;
const discEdge = (alpha: number, x: number) => onDisc(alpha, x) && alpha > 0 && alpha < 255;

it("captures a transparent frame with straight alpha and no premultiplied fringe on a WebGPU device", async () => {
  const outDir = await makeTempDir("threenative-studio-capture-");
  try {
    await build({
      config: false,
      entry: { capture: path.join(import.meta.dirname, "studio-capture-fixture.ts") },
      outDir,
      format: ["iife"],
      platform: "browser",
      noExternal: ["three", "fflate"],
      silent: true,
    });
    const browser = await chromium.launch({
      args: ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage();
      await page.route("http://localhost/", (route) => route.fulfill({ body: "<html></html>" }));
      await page.goto("http://localhost/");
      await page.addScriptTag({ path: path.join(outDir, "capture.global.js") });
      const result = await page.evaluate(() =>
        (
          globalThis as unknown as { runAlphaCaptureFixture(): Promise<IFixture> }
        ).runAlphaCaptureFixture(),
      );
      expect(result.error).toBeNull();
      const { rgba } = result;
      // The background is cleared, not drawn: every corner is transparent black.
      for (const i of [0, 63, 63 * 64, 64 * 64 - 1])
        expect(rgba.slice(i * 4, i * 4 + 4)).toEqual([0, 0, 0, 0]);
      // The disc is opaque in its middle and keeps its colour.
      const middle = (32 * 64 + 19) * 4;
      expect(rgba[middle + 3]).toBe(255);
      expect(
        drift(rgba, ORANGE, (alpha, x) => onDisc(alpha, x) && alpha === 255).worst,
      ).toBeLessThanOrEqual(1);
      // MSAA gives the disc a soft edge, and every edge pixel keeps the disc colour.
      const edge = drift(rgba, ORANGE, discEdge);
      expect(edge.count).toBeGreaterThan(16);
      expect(edge.worst).toBeLessThanOrEqual(TOLERANCE);
      // The 50% glass square stores alpha 128 and its own colour, not a colour darkened by the clear.
      const glass = drift(rgba, GREEN, (alpha, x) => x > 40 && alpha > 0);
      expect(glass.count).toBeGreaterThan(100);
      expect(glass.worst).toBeLessThanOrEqual(TOLERANCE);
      // Inside the square alpha is the 50% opacity; its MSAA edge holds less, never more.
      const glassAlpha = rgba.filter((v, i) => i % 4 === 3 && ((i - 3) / 4) % 64 > 40 && v > 0);
      expect(glassAlpha.filter((alpha) => Math.abs(alpha - 128) <= 1).length).toBeGreaterThan(100);
      expect(Math.max(...glassAlpha)).toBeLessThanOrEqual(129);
      // Negative control: the same pixels still premultiplied fail the fringe check by far.
      expect(drift(premultiplied(rgba), ORANGE, discEdge).worst).toBeGreaterThan(40);
      // An RGBA PNG (colour type 6) holding exactly these bytes, and the renderer left as it was.
      expect(result.colorType).toBe(6);
      expect(result.pngMatches).toBe(true);
      expect(result.backgroundRestored).toBe(true);
      expect(result.targetRestored).toBe(true);
      expect(result.clearAlpha).toBe(1);
      expect(result.clearColor).toBe(0x00ff00);
      // Restored before the readback await, so frames drawn meanwhile keep their background.
      expect(result.duringReadback).toEqual({ target: true, background: true, clearAlpha: 1 });
    } finally {
      await browser.close();
    }
  } finally {
    await rm(outDir, { force: true, recursive: true });
  }
}, 30_000);
