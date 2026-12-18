import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { build } from "tsup";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { N, stride } from "../src/hair/curves.js";
import {
  bakeGameHairLods,
  expandPortraitPalette,
  packageGameHair,
  prepareHairGroom,
  readPortraitArchive,
  writePortraitArchive,
} from "../src/hair/index.js";

function groomFixture() {
  const fibers = new Float32Array(72 * stride);
  for (let fiber = 0; fiber < 72; fiber++) {
    const angle = ((fiber % 24) * Math.PI) / 12;
    const ring = Math.floor(fiber / 24);
    for (let station = 0; station < N; station++) {
      const t = station / (N - 1);
      const r = 0.055 + ring * 0.004 + 0.021 * Math.sin(t * 2.6);
      fibers.set(
        [r * Math.cos(angle) + t * t * 0.04, 1.69 - t * (0.12 + ring * 0.01), r * Math.sin(angle)],
        fiber * stride + station * 3,
      );
    }
  }
  return prepareHairGroom(fibers, { seams: Uint16Array.from({ length: 72 }, (_, i) => i % 12) });
}

describe("game hair bake", () => {
  it("keeps silhouette geometry while meeting all four vertex and joint budgets", async () => {
    const groom = groomFixture();
    const levels = await bakeGameHairLods(groom);
    expect(levels.map(({ id }) => id)).toEqual(["portrait", "near", "mid", "crowd"]);
    for (const [i, level] of levels.entries()) {
      expect(level.positions.length / 3).toBeGreaterThan(100);
      expect(level.positions.length / 3).toBeLessThanOrEqual([64000, 3000, 1500, 500][i] as number);
      expect(level.indices.every((index) => index < level.positions.length / 3)).toBe(true);
      expect(level.rig?.bones.length ?? 0).toBeLessThanOrEqual([33, 16, 5, 0][i] as number);
      expect(level.silhouette).not.toHaveLength(0);
      for (const position of level.silhouette) {
        expect(
          Array.from(level.positions).some(
            (x, j) =>
              j % 3 === 0 &&
              x === position[0] &&
              level.positions[j + 1] === position[1] &&
              level.positions[j + 2] === position[2],
          ),
        ).toBe(true);
      }
    }
  });

  it("keeps incident faces on the silhouette of separated curls", async () => {
    const fibers = new Float32Array(96 * stride);
    for (let fiber = 0; fiber < 96; fiber++) {
      for (let station = 0; station < N; station++) {
        const t = station / (N - 1);
        const azimuth = fiber * 2.399963 + t * 3;
        const radius = 0.04 + 0.05 * Math.sin(fiber * 529) + 0.05 * t;
        fibers.set(
          [
            radius * Math.cos(azimuth) + 0.14 * t * Math.sin(fiber),
            1.74 - (0.1 + 0.08 * Math.sin(fiber * 31)) * t,
            radius * Math.sin(azimuth),
          ],
          fiber * stride + station * 3,
        );
      }
    }
    const levels = await bakeGameHairLods(prepareHairGroom(fibers));
    for (const { budget, positions, indices, silhouette, coreIndexCount } of levels) {
      const referenced = new Set(indices.subarray(0, coreIndexCount));
      const points = new Set(
        Array.from(referenced, (i) => positions.subarray(i * 3, i * 3 + 3).join()),
      );
      expect(positions.length / 3).toBeLessThanOrEqual(budget);
      expect(silhouette.every((point) => points.has(point.join()))).toBe(true);
    }
  });

  it("packs fixed and moving UHP1 stations and expands the three palette texels", () => {
    const groom = groomFixture();
    const first = new Float32Array(groom.locks.length * N * 4);
    const second = first.slice();
    second[(N - 1) * 4] = 0.01;
    const bytes = writePortraitArchive(groom, { motion: [first, second], fps: 10, loop: true });
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("UHP1");
    const unaligned = new Uint8Array(bytes.length + 1);
    unaligned.set(bytes, 1);
    const pose = readPortraitArchive(unaligned.subarray(1));
    expect(pose.geometry.indices.length).toBeGreaterThan(0);
    expect(pose.optics.atlas[0]?.coverage.every((value, i) => i % 4 !== 0 || value <= 254)).toBe(
      true,
    );
    expect(pose.fixed).toBeGreaterThan(0);
    expect(pose.stride).toBeGreaterThan(0);
    const rest = expandPortraitPalette(pose, 0);
    const halfway = expandPortraitPalette(pose, 0.05);
    const close = expandPortraitPalette(pose, 0.15);
    const at = (N - 1) * 12;
    expect((halfway[at + 3] as number) - (rest[at + 3] as number)).toBeCloseTo(0.005, 5);
    expect(halfway[at + 3]).toBeCloseTo(close[at + 3] as number, 6);
    expect(rest).toHaveLength(groom.locks.length * 72 * 4);
    expect(expandPortraitPalette(pose, 0.2)).toEqual(rest);
    expect(() => readPortraitArchive(bytes.subarray(0, -1))).toThrow(/UHP1/);
    const altered = bytes.slice();
    const view = new DataView(altered.buffer);
    const headerLength = view.getUint32(4, true);
    const dataStart = Math.ceil((8 + headerLength) / 4) * 4;
    view.setUint16(dataStart + 6, 0, true);
    expect(() => readPortraitArchive(altered)).toThrow(/pose sample/);
    view.setUint32(4, 0xffffffff, true);
    expect(() => readPortraitArchive(altered)).toThrow(/UHP1/);
  });

  it("stores a static portrait with two playable key indices and no moving stations", () => {
    const groom = groomFixture();
    const pose = readPortraitArchive(writePortraitArchive(groom));
    expect(pose.keys).toBe(2);
    expect(pose.fixed).toBe(groom.locks.length * N);
    expect(pose.stride).toBe(0);
    expect(expandPortraitPalette(pose, 1)).toEqual(expandPortraitPalette(pose, 0));
  });

  it("dispatches UHP_WRITE_PALETTE and matches every CPU palette channel", async () => {
    const hair = await import("../src/hair/index.js");
    expect(hair.createPortraitPaletteCompute).toBeTypeOf("function");
    const source = join(import.meta.dirname, "../src/hair/groom/portrait-compute.ts");
    const outDir = await makeTempDir("threenative-uhp1-");
    await build({
      config: false,
      entry: [source],
      outDir,
      format: ["iife"],
      globalName: "uhp",
      noExternal: ["three"],
      silent: true,
    });
    const groom = groomFixture();
    const first = new Float32Array(groom.locks.length * N * 4);
    const second = first.slice();
    second.set([0.01, -0.015, 0.002, 1.9], (N - 1) * 4);
    const third = first.slice();
    third.set([-0.004, 0.006, -0.003, -0.35], (N - 1) * 4);
    const stillFan = new Uint8Array(first.length / 4);
    const movingFan = stillFan.slice();
    movingFan[N - 1] = 194;
    const times = [-1e20, -0.05, 0, 0.035, 0.1, 0.175, 0.28, 0.3, 1e20];
    const poses = [true, false].map((loop) => {
      const {
        geometry: _geometry,
        metadata: _metadata,
        optics: _optics,
        fibers: _fibers,
        ...pose
      } = readPortraitArchive(
        writePortraitArchive(groom, {
          motion: [first, second, third],
          fan: [stillFan, movingFan, stillFan],
          fps: 10,
          loop,
        }),
      );
      // Exercise the hemisphere decision with a quantized dot of -2.
      const moving = (pose.index[N - 1] as number) >>> 1;
      pose.data.set([32764, 32768, 32768, 65535], moving * 8 + 4);
      pose.data.set([65535, 32767, 32767, 32771], (moving + pose.stride) * 8 + 4);
      return pose;
    });
    const nativeExecutable = process.env.TN_UHP1_NATIVE_CONTRACT;
    const nativePalettes: number[][][] = [];
    if (nativeExecutable) {
      const nativeEntry = join(outDir, "native-palette.ts");
      const nativeSource = join(import.meta.dirname, "../src/hair/native.ts");
      await writeFile(
        nativeEntry,
        `export { createPortraitPaletteCompute } from ${JSON.stringify(nativeSource)};`,
      );
      await build({
        config: false,
        entry: [nativeEntry],
        outDir,
        format: ["iife"],
        globalName: "nativeHair",
        noExternal: [/./],
        silent: true,
      });
      const bundle = await readFile(join(outDir, "native-palette.global.js"), "utf8");
      const script = join(outDir, "native-test.js");
      const fixtures = poses.map((pose) => ({
        ...pose,
        data: Array.from(pose.data),
        index: Array.from(pose.index),
      }));
      await writeFile(
        script,
        `${bundle}
(async () => {
  const palettes = [];
  for (const fixture of ${JSON.stringify(fixtures)}) {
    const pose = { ...fixture, data: Uint16Array.from(fixture.data), index: Uint32Array.from(fixture.index) };
    const frames = [];
    let destroyed = 0;
    const texture = { destroy() { destroyed++; } };
    const device = {
      limits: { maxTextureDimension2D: 4096 },
      createTexture(desc) {
        if (desc.format !== "rgba32float" || desc.size[0] !== 72 || desc.size[1] !== pose.locks ||
            (desc.usage & 7) !== 7) throw new Error("Unexpected native palette texture");
        return texture;
      },
      queue: { writeTexture(dst, texels, layout, size) {
        if (dst.texture !== texture || !(texels instanceof Float32Array) ||
            layout.bytesPerRow !== 72 * 16 || size[0] !== 72 || size[1] !== pose.locks)
          throw new Error("Unexpected native palette upload");
        frames.push(Array.from(texels));
      } },
    };
    const binding = __THREENATIVE_NATIVE__.metahuman.hair;
    const bounds = Float32Array.of(...pose.origin, ...pose.step);
    const data = pose.data.slice(0, pose.samples * 8);
    const invalidIndex = pose.index.slice();
    invalidIndex[0] = 0xffffffff;
    const invalidData = data.slice();
    invalidData[3] = 0;
    for (const [table, index, key, pattern] of [
      [data, invalidIndex, 0, /station lookup/],
      [invalidData, pose.index, 0, /pose sample/],
      [data.subarray(0, pose.index.length * 8 - 8), pose.index, 0, /sample count/],
      [data, pose.index, pose.keys, /sample count/],
    ]) {
      let rejected = false;
      try {
        binding.writePalette(table, index, bounds, pose.stride, key, 0, 0);
      } catch (error) {
        rejected = /TN_NATIVE_UHP1_PALETTE_ARGUMENT/.test(String(error)) && pattern.test(String(error));
      }
      if (!rejected) throw new Error("Native binding accepted invalid input: " + pattern);
    }
    const compute = await nativeHair.createPortraitPaletteCompute(device, pose);
    if (compute.texture !== texture) throw new Error("Native palette returned the wrong texture");
    pose.index.fill(0);
    pose.data.fill(0);
    for (const seconds of ${JSON.stringify(times)}) compute.dispatch(seconds);
    for (const [seconds, pattern] of [[Infinity, /playback time/], [NaN, /playback time/]]) {
      let rejected = false;
      try { compute.dispatch(seconds); } catch (error) { rejected = pattern.test(error.message); }
      if (!rejected) throw new Error("Native palette accepted a non-finite time");
    }
    compute.dispose();
    compute.dispose();
    let rejected = false;
    try { compute.dispatch(0); } catch (error) { rejected = /disposed/.test(error.message); }
    if (!rejected || destroyed !== 1) throw new Error("Native palette lifetime failed");
    palettes.push(frames);
  }
  __tnReport("UHP1=" + JSON.stringify(palettes));
})().catch(error => __tnReport(String(error)));
`,
      );
      const output = execFileSync(nativeExecutable, ["--uhp1", script], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        timeout: 60_000,
      });
      const line = output.split("\n").find((line) => line.startsWith("UHP1="));
      if (!line) throw new Error("The desktop UHP1 binding returned no palette");
      nativePalettes.push(...(JSON.parse(line.slice(5)) as number[][][]));
      expect(nativePalettes).toHaveLength(poses.length);
    }
    const browser = await chromium.launch({
      args: ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage();
      await page.route("http://localhost/", (route) => route.fulfill({ body: "<html></html>" }));
      await page.goto("http://localhost/");
      await page.addScriptTag({
        content: await readFile(join(outDir, "portrait-compute.global.js"), "utf8"),
      });
      for (const [poseIndex, pose] of poses.entries()) {
        const actual = await page.evaluate(
          async ({ pose, times }) => {
            const api = (
              globalThis as unknown as {
                uhp: Pick<typeof hair, "createPortraitPaletteCompute">;
              }
            ).uhp;
            const adapter = await navigator.gpu.requestAdapter();
            if (!adapter) throw new Error("UHP1 parity requires a WebGPU adapter");
            const device = await adapter.requestDevice();
            device.pushErrorScope("validation");
            const palettes: number[][] = [];
            let validation: GPUError | null;
            try {
              const compute = await api.createPortraitPaletteCompute(device, pose);
              try {
                const { texture } = compute;
                if (texture.width !== 3 * pose.stations || texture.height !== pose.locks)
                  throw new Error("Unexpected UHP1 palette dimensions");
                const rowFloats = Math.ceil((texture.width * 16) / 256) * 64;
                const output = [];
                for (const seconds of times) {
                  compute.dispatch(seconds);
                  const readback = device.createBuffer({
                    size: rowFloats * texture.height * 4,
                    usage: 0x0001 | 0x0008, // MAP_READ | COPY_DST
                  });
                  const encoder = device.createCommandEncoder();
                  encoder.copyTextureToBuffer(
                    { texture },
                    { buffer: readback, bytesPerRow: rowFloats * 4 },
                    [texture.width, texture.height],
                  );
                  device.queue.submit([encoder.finish()]);
                  output.push(readback);
                }
                for (const readback of output) {
                  await readback.mapAsync(1);
                  const texels = new Float32Array(readback.getMappedRange());
                  const palette: number[] = [];
                  for (let lock = 0; lock < texture.height; lock++) {
                    const row = lock * rowFloats;
                    palette.push(...texels.subarray(row, row + texture.width * 4));
                  }
                  palettes.push(palette);
                  readback.destroy();
                }
              } finally {
                compute.dispose();
              }
            } finally {
              validation = await device.popErrorScope();
              device.destroy();
            }
            if (validation) throw new Error(validation.message);
            return palettes;
          },
          { pose, times },
        );
        for (const [i, seconds] of times.entries()) {
          const expected = expandPortraitPalette(pose, seconds);
          const palette = actual[i] as number[];
          expect(palette).toHaveLength(expected.length);
          const maxError = expected.reduce(
            (error, value, channel) =>
              Math.max(error, Math.abs(value - (palette[channel] as number))),
            0,
          );
          expect(maxError, `loop=${pose.loop} at ${seconds}s`).toBeLessThanOrEqual(2e-6);
          if (nativeExecutable) {
            const native = nativePalettes[poseIndex]?.[i] as number[];
            expect(native).toHaveLength(expected.length);
            let cpuError = 0;
            let webError = 0;
            for (let channel = 0; channel < expected.length; channel++) {
              const value = native[channel] as number;
              cpuError = Math.max(cpuError, Math.abs(value - (expected[channel] as number)));
              webError = Math.max(webError, Math.abs(value - (palette[channel] as number)));
            }
            expect(cpuError, `native vs CPU, loop=${pose.loop} at ${seconds}s`).toBeLessThanOrEqual(
              2e-6,
            );
            expect(
              webError,
              `native vs WebGPU, loop=${pose.loop} at ${seconds}s`,
            ).toBeLessThanOrEqual(2e-6);
          }
        }
      }
    } finally {
      await browser.close();
    }
    if (nativeExecutable)
      console.info(`native metahuman UHP1 parity passed (${poses.length * times.length} palettes)`);
  });

  it("loads skinned and rigid GLBs and includes the raw lock and console payloads", async () => {
    const groom = groomFixture();
    const key = new Float32Array(groom.locks.length * N * 4);
    const moved = key.slice();
    moved[(N - 1) * 4] = 0.02;
    const zip = await packageGameHair(groom, { motion: [key, moved], loop: true });
    const files = unzipSync(zip);
    const manifest = JSON.parse(strFromU8(files["manifest.json"] as Uint8Array<ArrayBuffer>));
    expect(manifest.levels.map(({ id }: { id: string }) => id)).toEqual([
      "portrait",
      "near",
      "mid",
      "crowd",
    ]);
    expect(manifest.motion.frames).toBe(3);
    const decodePng = vi.fn(async (blob: Blob) => {
      const header = new DataView(await blob.arrayBuffer());
      expect(header.getUint32(0)).toBe(0x89504e47);
      return { width: header.getUint32(16), height: header.getUint32(20) };
    });
    vi.stubGlobal("self", globalThis);
    vi.stubGlobal("createImageBitmap", decodePng);
    try {
      const loader = new GLTFLoader();
      const near = await loader.parseAsync((files["near.glb"] as Uint8Array).slice().buffer, "");
      expect(near.animations[0]?.duration).toBeCloseTo(2 / 30);
      expect(decodePng).toHaveBeenCalledOnce();
      const crowd = await loader.parseAsync((files["crowd.glb"] as Uint8Array).slice().buffer, "");
      expect(crowd.animations).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(readPortraitArchive(files["portrait.bin"] as Uint8Array<ArrayBuffer>).keys).toBe(2);
    expect(
      JSON.parse(strFromU8(files["locks/manifest.json"] as Uint8Array<ArrayBuffer>)).format,
    ).toBe("forma.hair.locks");
    const raw = JSON.parse(strFromU8(files["locks/manifest.json"] as Uint8Array));
    for (const { file, byteLength } of Object.values(raw.arrays) as {
      file: string;
      byteLength: number;
    }[])
      expect(files[file]?.byteLength).toBe(byteLength);
    expect((files["fibers.f32"] as Uint8Array).length).toBe(groom.paths.byteLength);
  });
});
