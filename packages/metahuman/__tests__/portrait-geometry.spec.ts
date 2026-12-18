import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { Vector3 } from "three";
import { build } from "tsup";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { headIndex } from "../src/head/indexed.js";
import {
  bakePortraitEye,
  bindBrowRibbons,
  blinkEnvelope,
  buildCornealSphere,
  eyeMotion,
  lashGeometry,
  lashTint,
  makeLipRelief,
  paintMakeup,
} from "../src/head/portrait/index.js";
describe("portrait geometry and maps", () => {
  it("adds a 0.765 mm cornea with the analytic normal", () => {
    const geometry = buildCornealSphere([0, 0]);
    const { position, normal } = geometry.attributes;
    if (!position || !normal) throw new Error("Missing corneal attributes");
    let apex = 0;
    for (let i = 0; i < position.count; i++) {
      apex = Math.max(apex, position.getZ(i));
      const x = position.getX(i);
      const y = position.getY(i);
      const r2 = x * x + y * y;
      if (r2 > 0.00002 || position.getZ(i) <= 0) continue;
      const base = Math.sqrt(0.01309 ** 2 - r2);
      const gradient = (4 * 0.000765 * (1 - r2 / 0.000042)) / 0.000042;
      const expected = new Vector3(x / base + x * gradient, y / base + y * gradient, 1).normalize();
      expect(expected.distanceTo(new Vector3().fromBufferAttribute(normal, i))).toBeLessThan(1e-6);
    }
    expect(apex).toBeCloseTo(0.013855, 8);
  });
  it("produces deterministic gaze, independent of the blink stream, and the 98/33/259 ms waveform", () => {
    const first = eyeMotion(73);
    const second = eyeMotion(73);
    const guided = eyeMotion(73);
    let closed = false;
    for (let i = 0; i < 420; i++) {
      const frame = first(1 / 120);
      expect(second(1 / 120)).toEqual(frame);
      expect(guided(1 / 120, { x: 0.8, y: 0.1 }).blink).toBe(frame.blink);
      closed ||= frame.blink === 1;
    }
    expect(closed).toBe(true);
    expect([0, 0.098, 0.131, 0.39].map(blinkEnvelope)).toEqual([0, 1, 1, 0]);
  });
  it("bakes dense procedural pigment and both Creator attachments in bounded batches", async () => {
    const procedural = await bakePortraitEye({ side: 1 });
    expect(procedural.pigment).toHaveLength(768 * 768 * 4);
    expect(procedural.pigment[0]).not.toBe(procedural.pigment[(384 * 768 + 384) * 4]);
    const outDir = await makeTempDir("threenative-eye-");
    await build({
      config: false,
      entry: [join(import.meta.dirname, "../src/head/portrait/eye-atlas.ts")],
      outDir,
      format: ["iife"],
      globalName: "portrait",
      silent: true,
    });
    const browser = await chromium.launch({
      args: ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage();
      await page.route("http://localhost/", (route) => route.fulfill({ body: "<html></html>" }));
      await page.goto("http://localhost/");
      await page.addScriptTag({
        content: await readFile(join(outDir, "eye-atlas.global.js"), "utf8"),
      });
      const result = await page.evaluate(async () => {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error("Creator atlas requires WebGPU");
        const device = await adapter.requestDevice();
        device.pushErrorScope("validation");
        try {
          const { bakeCreatorEye } = (
            globalThis as unknown as {
              portrait: typeof import("../src/head/portrait/eye-atlas.js");
            }
          ).portrait;
          let yields = 0;
          const atlas = await bakeCreatorEye(
            device,
            { side: 1, pattern: 2, irisTint: [0, 0, 0], vascularity: 0 },
            async () => {
              yields++;
              await new Promise<void>((resolve) => setTimeout(resolve, 0));
            },
          );
          const error = await device.popErrorScope();
          if (error) throw new Error(error.message);
          const detail = atlas.detail;
          if (!detail) throw new Error("Missing Creator detail attachment");
          const centreX = Math.floor((0.5 - 0.37 / 26.18) * atlas.size);
          const darkRows = Array.from({ length: atlas.size }, (_, y) => y).filter(
            (y) => (atlas.pigment[(y * atlas.size + centreX) * 4] ?? 255) < 70,
          );
          const pupilTop = darkRows[0];
          const pupilBottom = darkRows.at(-1);
          if (pupilTop === undefined || pupilBottom === undefined)
            throw new Error("No iris in the Creator atlas");
          return {
            pupilRow: (pupilTop + pupilBottom) / 2,
            size: atlas.size,
            yields,
            pigmentBytes: atlas.pigment.length,
            detailBytes: detail.length,
            hasDetail: detail.some((channel, index) => index % 4 < 2 && channel !== 128),
            hasWhite: atlas.pigment.some((channel, index) => index % 4 === 0 && channel > 128),
          };
        } finally {
          device.destroy();
        }
      });
      const { pupilRow, ...attachments } = result;
      expect(Math.abs(pupilRow - ((0.5 - 1.18 / 26.18) * 768 - 0.5))).toBeLessThan(1);
      expect(attachments).toEqual({
        size: 768,
        yields: 47,
        pigmentBytes: 768 * 768 * 4,
        detailBytes: 768 * 768 * 4,
        hasDetail: true,
        hasWhite: true,
      });
    } finally {
      await browser.close();
    }
  }, 15000);
  it("keeps all 1,248 ribbons rooted on the posed forehead and growing across six segments", () => {
    const rest = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);
    const brows = bindBrowRibbons(
      rest,
      [0, 1, 2],
      [
        [-0.15, 0, 0],
        [0.15, 0, 0],
      ],
      0.24,
    );
    const posed = new Float32Array(rest.length + 6);
    posed.set(rest);
    // Raise one corner and twist the lower corner as independent expression deltas.
    posed[7] = headIndex(posed, 7) + 0.1;
    posed[2] = headIndex(posed, 2) + 0.09;
    const positions = brows.update(posed).getAttribute("position");
    expect(positions.count).toBe(1248 * 7 * 2);
    const a = new Vector3().fromArray(posed, 0);
    const faceNormal = new Vector3()
      .fromArray(posed, 3)
      .sub(a)
      .cross(new Vector3().fromArray(posed, 6).sub(a))
      .normalize();
    for (let i = 0; i < positions.count; i += 14) {
      const midpoint = new Vector3()
        .fromBufferAttribute(positions, i)
        .lerp(new Vector3().fromBufferAttribute(positions, i + 1), 0.5);
      expect(midpoint.sub(a).dot(faceNormal)).toBeCloseTo(0, 6);
    }
  });
  it("articulates ten-segment lashes, keeps roots fixed, and darkens melanin monotonically", () => {
    const roots = [new Vector3(-0.01, 0, 0), new Vector3(0.01, 0, 0)];
    const open = lashGeometry(roots, 0).getAttribute("position");
    const shut = lashGeometry(roots, 1).getAttribute("position");
    expect(open.count).toBe(44);
    expect((shut.getY(0) + shut.getY(1)) * 0.5).toBeCloseTo((open.getY(0) + open.getY(1)) * 0.5, 8);
    expect(shut.getY(20)).not.toBe(open.getY(20));
    expect(lashTint(0.9, 0.3)[0]).toBeLessThan(lashTint(0.1, 0.3)[0]);
  });
  it("paints four symmetric, non-empty UV masks and generates signed lip relief", async () => {
    for (const id of ["Foundation", "Angled", "CatEye", "Cupid"] as const) {
      const { size, channels, data } = await paintMakeup(id);
      expect(data).toHaveLength(size * size * channels);
      const first = data.findIndex((value) => value > 0);
      expect(first).toBeGreaterThan(0);
      const pixel = Math.floor(first / channels);
      const mirror = pixel - (pixel % size) + size - 1 - (pixel % size);
      expect(data[mirror * channels + (first % channels)]).toBe(data[first]);
    }
    const relief = makeLipRelief();
    expect(relief).toHaveLength(512 * 256);
    expect(relief[0]).toBe(128);
    expect(relief.some((value) => value < 128)).toBe(true);
    expect(relief.some((value) => value > 128)).toBe(true);
  });
});
