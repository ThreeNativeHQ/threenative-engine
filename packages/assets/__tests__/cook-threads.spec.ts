import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { IAssetPassOutput } from "../src/compile.js";
import { encodeToKTX2 } from "../src/ktx2-encoder.js";
import { createLightmapPass } from "../src/passes/lightmap.js";
import { cookThreadBudget } from "../src/worker-pool.js";
import { lightmapRoomGlb } from "./fixtures/lightmap-scene.js";

const hash = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A seeded gradient with block noise: big enough to take the threaded path, cheap to encode. */
function image(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let state = (width * 31 + height) >>> 0;
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const noise = (state >>> 24) & 31;
      const offset = (y * width + x) * 4;
      data[offset] = (x * 255) / width + noise;
      data[offset + 1] = (y * 255) / height + ((x >> 4) & 1) * 40;
      data[offset + 2] = 128 + 100 * Math.sin((x + y) / 9) + noise;
      data[offset + 3] = 255;
    }
  return data;
}

async function sha(width: number, height: number, options: object): Promise<string> {
  const out = await encodeToKTX2(new Uint8Array([0]), {
    ...options,
    imageDecoder: async () => ({ data: image(width, height), width, height }),
  });
  return hash(out);
}

// PRD-983: the hashes the single-threaded Basis build wrote before the threaded build replaced
// it. The threaded build must write the same bytes on every thread count.
describe("threaded KTX2 encoder keeps the single-threaded bytes", () => {
  it.each([
    [
      "ETC1S linear, the lightmap settings",
      320,
      256,
      { isUASTC: false, qualityLevel: 150, isPerceptual: false, isSetKTX2SRGBTransferFunc: false },
      "e61593c85f11b00e80af1cf62d2e237148b94f4cc425997ce07bfdf48aeac8b4",
    ],
    [
      "ETC1S sRGB",
      320,
      256,
      { isUASTC: false, qualityLevel: 150 },
      "6ac03e8611e82a194ed9476ed1a42ee81582a5c2a0c3810ed25446038010d1ae",
    ],
    [
      "UASTC normal map",
      288,
      256,
      { isUASTC: true, isNormalMap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false },
      "e5ae600933581a4bd14bfabc11fc18958f5254db497081f004f3cb703c3d1a40",
    ],
    // RDO output depends on the thread count: this pin goes red if RDO ever takes threads.
    [
      "UASTC RDO",
      288,
      256,
      { isUASTC: true, rdoLambda: 1 },
      "b6c7727653da8b7094cc5a201ddc0e4c668b68eaf045014579fb3c92fd9c304a",
    ],
    [
      "ETC1S below the thread threshold",
      96,
      64,
      { isUASTC: false },
      "0a60951b7ccccdc54167062e649d19272a5ef5a361eab51faae169f15ee44b3c",
    ],
    [
      "UASTC in strips",
      288,
      256,
      { isUASTC: true, maxSourceTexels: 160 * 256 },
      "c59bdaa69784714193adb8d59f1d23a2af7d40d255bea924c456ec7548c81c4d",
    ],
  ])("should write the pinned bytes for %s", async (_name, width, height, options, pinned) => {
    expect(await sha(width, height, options)).toBe(pinned);
  });

  it("should give the main thread the cores, capped at 8, and a pool worker its share", () => {
    expect(cookThreadBudget(true, null, 24)).toBe(8);
    expect(cookThreadBudget(true, null, 3)).toBe(3);
    expect(cookThreadBudget(false, { cookThreads: 2 }, 24)).toBe(2);
    // A worker the pool did not start, or a malformed share, encodes on one thread.
    expect(cookThreadBudget(false, undefined, 24)).toBe(1);
    expect(cookThreadBudget(false, { cookThreads: 1.5 }, 24)).toBe(1);
    expect(cookThreadBudget(false, { cookThreads: -3 }, 24)).toBe(1);
  });
});

// PRD-983: the bytes HEAD's single-threaded encoder and npm xatlasjs wrote for this cook. The GLB
// carries the UV2 atlas, so a different unwrap moves its hash; the KTX2 is the encoded lightmap.
describe("threaded UV unwrap and encode keep the lightmap cook bytes", () => {
  const pass = (atlasSize: number) =>
    createLightmapPass({ atlasSize, backend: "cpu", padding: 2, bounces: 0 });

  it("should cook the room to the pinned GLB and KTX2", async () => {
    const cooked = (await pass(512).apply(
      await lightmapRoomGlb(1),
      "room.glb",
    )) as IAssetPassOutput;
    expect(hash(cooked.buffer)).toBe(
      "4b247fca2234804b93a79260aadf7a496852b9e64068207fe70828c3ffc1b04a",
    );
    expect(cooked.auxiliaryOutputs?.map((output) => hash(output.buffer))).toEqual([
      "f23c9f9aa0f3efc3bd97c27566632513a02a857ac362c5a43a1039099e2954e2",
    ]);
  }, 120_000);

  it("should give two concurrent passes on one thread their own atlas", async () => {
    // One xatlas module serves every pass on a thread; an await inside its atlas would mix them.
    const [small, large] = await Promise.all([
      lightmapRoomGlb(0.5).then((glb) => pass(128).apply(glb, "small.glb")),
      lightmapRoomGlb(1).then((glb) => pass(256).apply(glb, "large.glb")),
    ]);
    const alone = await pass(128).apply(await lightmapRoomGlb(0.5), "small.glb");
    expect(hash((small as IAssetPassOutput).buffer)).toBe(hash((alone as IAssetPassOutput).buffer));
    expect(hash((large as IAssetPassOutput).buffer)).not.toBe(
      hash((small as IAssetPassOutput).buffer),
    );
  }, 120_000);
});
