import { describe, expect, it, vi } from "vitest";
import { packLockMotion } from "../src/hair/groom/codec.js";
import {
  type IMotionKey,
  bakeSpeechToFace,
  createPagedMotionStream,
  packMotionPositions,
  readUhv1,
} from "../src/rig/index.js";

function motionKey(frame: number): IMotionKey {
  const lock = new Float32Array(24 * 4);
  lock[0] = frame * 0.001;
  return {
    body: packMotionPositions(Float32Array.of(frame * 0.01, 0.8, 0), "body"),
    face: packMotionPositions(Float32Array.of(frame * 0.0001, 0, 0), "face"),
    hair: packLockMotion(lock),
  };
}

const keys = [0, 3, 6, 9, 10].map(motionKey);
const layout = {
  frameCount: 11,
  fps: 30,
  keyStride: 3,
  pageKeys: 2,
  bodyWidth: 3,
  faceWidth: 3,
  hairLocks: 1,
};
const pages = [keys.slice(0, 2), keys.slice(2, 4), keys.slice(4)] as const;

describe("paged rig motion", () => {
  it("reads the next page's first key on a cold seam and reaches the short final interval", async () => {
    const load = vi.fn(async (page: number) => pages[page] ?? []);
    const stream = createPagedMotionStream(layout, load);
    for (const frame of [5.99, 6, 6.01, 9.5, 10, 100, 9.5, 6.01, 6, 5.99, -1]) {
      const expected = Math.min(10, Math.max(0, frame));
      const pose = await stream.sample(frame / 30);
      expect(pose.body[0]).toBeCloseTo(expected * 0.01, 6);
      expect(pose.body[1]).toBeCloseTo(0.8, 6);
      expect(pose.face[0]).toBeCloseTo(expected * 0.0001, 7);
      expect(pose.hair?.[0]).toBeCloseTo(expected * 0.001, 4);
    }
    expect(load.mock.calls.map(([id]) => id)).toEqual([0, 1, 2, 0]);
    stream.dispose();
    await expect(stream.sample(0)).rejects.toThrow(/disposed/i);
  });

  it("retains two pages across a 4,655-frame take and gives callers independent poses", async () => {
    const frameCount = 4655;
    const pageKeys = 24;
    const keyCount = Math.ceil((frameCount - 1) / 3) + 1;
    const load = vi.fn(async (page: number) =>
      Array.from({ length: Math.min(pageKeys, keyCount - page * pageKeys) }, (_, offset) => ({
        body: Float32Array.of(Math.min(frameCount - 1, (page * pageKeys + offset) * 3), 0, 0),
        face: new Int16Array(3),
      })),
    );
    const stream = createPagedMotionStream({ ...layout, frameCount, pageKeys, hairLocks: 0 }, load);
    for (const frame of [0, 71.5, 72, 215.5, 2050, 4653.5, 215.5, 71.5, 0]) {
      const pose = await stream.sample(frame / 30);
      expect(pose.body[0]).toBeCloseTo(frame, 5);
      pose.body[0] = -999;
    }
    expect(load.mock.calls.map(([id]) => id)).toEqual([0, 1, 2, 3, 28, 64, 2, 3, 0, 1]);
    stream.dispose();
  });

  it("drops superseded seeks, shares a physical read and aborts on disposal", async () => {
    let finish = () => {};
    const first = new Promise<readonly IMotionKey[]>((resolve) => {
      finish = () => resolve(pages[0]);
    });
    const signals: AbortSignal[] = [];
    const load = vi.fn(async (page: number, signal: AbortSignal) => {
      signals.push(signal);
      return page === 0 ? first : new Promise<readonly IMotionKey[]>(() => {});
    });
    const stream = createPagedMotionStream(layout, load);
    const stale = expect(stream.sample(0)).rejects.toMatchObject({ name: "AbortError" });
    const current = stream.sample(3 / 30);
    finish();
    await stale;
    expect((await current).body[0]).toBeCloseTo(0.03, 6);
    expect(load).toHaveBeenCalledTimes(1);
    const pending = expect(stream.sample(10 / 30)).rejects.toThrow(/disposed/i);
    stream.dispose();
    await pending;
    expect(signals[1]?.aborted).toBe(true);
  });

  it("evicts a corrupt L1 packet so the loader can repair the page", async () => {
    const corrupt = { ...motionKey(0), hair: Int16Array.of(0x4c31, 1, 1) };
    const load = vi.fn<(page: number) => Promise<readonly IMotionKey[]>>();
    load.mockResolvedValueOnce([corrupt, motionKey(3)]).mockResolvedValueOnce(pages[0]);
    const stream = createPagedMotionStream(layout, load);
    await expect(stream.sample(0)).rejects.toThrow(/lock motion/i);
    await expect(stream.sample(0)).resolves.toMatchObject({ hair: new Float32Array(24 * 4) });
    expect(load).toHaveBeenCalledTimes(2);
    stream.dispose();
  });

  it("rejects malformed pages without caching them and preserves positions outside Int16 range", async () => {
    const load = vi.fn<(page: number) => Promise<readonly IMotionKey[]>>();
    load.mockResolvedValueOnce(keys.slice(0, 1)).mockResolvedValueOnce(pages[0]);
    const stream = createPagedMotionStream(layout, load);
    await expect(stream.sample(0)).rejects.toThrow(/page/i);
    await expect(stream.sample(0)).resolves.toMatchObject({ body: Float32Array.of(0, 0.8, 0) });
    expect(load).toHaveBeenCalledTimes(2);
    const far = Float32Array.of(2, 0.8, 0);
    expect(packMotionPositions(far, "body")).toEqual(far);
    expect(packMotionPositions(Float32Array.of(0.00006, 0.80006, 0), "body")).toEqual(
      Int16Array.of(1, 1, 0),
    );
    expect(packMotionPositions(Float32Array.of(0.00006, 0, 0), "face")).toEqual(
      Int16Array.of(6, 0, 0),
    );
    expect(() => packMotionPositions(Float32Array.of(Number.NaN, 0, 0), "face")).toThrow(
      /positions/i,
    );
    stream.dispose();
  });
});

describe("UHV1 speech-to-face", () => {
  it("bakes deterministic 50 fps from a synthetic 16 kHz signal with silence and voice", async () => {
    const pcm = Float32Array.from({ length: 977 }, (_, i) =>
      i < 320 ? 0 : (i < 640 ? 0.1 : 0.2) * Math.sin((i * Math.PI) / 20),
    );
    const bytes = await bakeSpeechToFace(pcm);
    expect(await bakeSpeechToFace(pcm)).toEqual(bytes);
    const clip = readUhv1(bytes);
    expect(clip).toMatchObject({ fps: 50, frameCount: 3, sampleCount: 977 });
    expect(clip.channels).toContain("jawOpen");
    const jaw = clip.channels.indexOf("jawOpen");
    expect(clip.sample(0)[jaw]).toBe(0);
    expect(clip.sample(0.01)[jaw]).toBeCloseTo((clip.sample(0.02)[jaw] as number) / 2, 6);
    expect(clip.sample(0.04)[jaw]).toBeGreaterThan(clip.sample(0.02)[jaw] as number);
    expect(clip.sample(10)).toEqual(clip.sample(0.04));
  });

  it("encodes provider channels in the upstream little-endian header and frame-major order", async () => {
    const pcm = new Float32Array(640);
    const solve = vi.fn(async () => ({
      channels: ["jawOpen", "mouthFunnel"],
      values: Float32Array.of(0, 1, 0.5, 2.5 / 65535),
    }));
    const bytes = await bakeSpeechToFace(pcm, { solve });
    expect(solve).toHaveBeenCalledWith(pcm);
    expect([...bytes.slice(0, 16)]).toEqual([
      85, 72, 86, 49, 128, 2, 0, 0, 25, 0, 0, 0, 2, 0, 0, 0,
    ]);
    expect([...bytes.slice(-8)]).toEqual([0, 0, 255, 255, 0, 128, 2, 0]);
    const wrapped = new Uint8Array(bytes.length + 5);
    wrapped.set(bytes, 3);
    const clip = readUhv1(wrapped.subarray(3, -2));
    expect(clip.sample(0)).toEqual(Float32Array.of(0, 1));
    expect(clip.sample(0.02)).toEqual(Float32Array.of(32768 / 65535, 2 / 65535));
  });

  it("rejects invalid PCM, provider batches and truncated packets", async () => {
    await expect(bakeSpeechToFace(new Float32Array(319))).rejects.toThrow(/PCM/);
    const pcm = new Float32Array(320);
    await expect(
      bakeSpeechToFace(pcm, {
        solve: () => ({ channels: ["jawOpen"], values: Float32Array.of(Number.NaN) }),
      }),
    ).rejects.toThrow(/provider/i);
    await expect(
      bakeSpeechToFace(pcm, {
        solve: () => ({ channels: ["jawOpen", "jawOpen"], values: Float32Array.of(0, 0) }),
      }),
    ).rejects.toThrow(/provider/i);
    const valid = await bakeSpeechToFace(pcm);
    expect(() => readUhv1(valid.subarray(0, -1))).toThrow(/UHV1/);
    expect(() => readUhv1(Uint8Array.of(85, 72, 86, 49))).toThrow(/UHV1/);
  });
});
