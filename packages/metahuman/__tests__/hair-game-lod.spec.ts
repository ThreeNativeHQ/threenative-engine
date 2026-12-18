import { strFromU8, unzipSync } from "fflate";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it, vi } from "vitest";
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
