import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  type IMomentumArchive,
  packMomentumArchiveBytes,
  readMomentumArchive,
  unpackMomentumArchive,
  writeMomentumArchive,
} from "../src/body/momentum/archive.js";
import { createMomentumBody } from "../src/body/momentum/index.js";
import { MetaHumanAssetError } from "../src/errors.js";

interface IReferenceCase {
  readonly name: string;
  readonly identity: readonly number[];
  readonly parameters: readonly number[];
  readonly expression: readonly number[] | null;
  readonly correctives: boolean;
  readonly positions: readonly number[];
  readonly joints: readonly number[];
  readonly rotations: readonly number[];
  readonly scales: readonly number[];
}

interface IReference {
  readonly tolerances: {
    readonly vertexMaxMM: number;
    readonly vertexRMSMM: number;
    readonly jointMaxMM: number;
    readonly maxQuatError: number;
    readonly maxScaleError: number;
  };
  readonly cases: readonly IReferenceCase[];
}

const fixtureBytes = new Uint8Array(
  readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url)),
);
const reference = JSON.parse(
  readFileSync(new URL("../fixtures/synthetic-mhr.reference.json", import.meta.url), "utf8"),
) as IReference;

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const body = new Response(new Uint8Array(bytes)).body;
  if (body === null) throw new Error("test runtime cannot stream gzip");
  const stream = body.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function expectFmrError(
  run: () => Promise<unknown> | unknown,
  code: string,
): Promise<MetaHumanAssetError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught, `expected ${code}`).toBeInstanceOf(MetaHumanAssetError);
  const failure = caught as MetaHumanAssetError;
  expect(failure.code).toBe(code);
  return failure;
}

describe("FMR1 archive codec", () => {
  it("restores the same solver arrays from spatially predicted deformation directions", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const bytes = packMomentumArchiveBytes(archive, true);
    const headerLength = new DataView(bytes.buffer).getUint32(4, true);
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
    expect(header.format).toBe(2);
    const compressed = await gzip(bytes);
    expect(await readMomentumArchive({ bytes: compressed })).toEqual(archive);
    vi.stubGlobal("DecompressionStream", undefined);
    try {
      expect(await readMomentumArchive({ bytes: compressed })).toEqual(archive);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects compact directions whose ranges split an XYZ triplet", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const bytes = packMomentumArchiveBytes(archive, true);
    const headerLength = new DataView(bytes.buffer).getUint32(4, true);
    const { arrays } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
    const ranges = new Uint32Array(bytes.buffer, 8 + headerLength + arrays.shapesRanges[1], 2);
    ranges[0] = (ranges[0] as number) + 1;
    ranges[1] = (ranges[1] as number) + 1;
    await expectFmrError(() => unpackMomentumArchive(bytes), "TN_MH_FMR_RANGE");
  });

  it("decodes the committed synthetic fixture under the 64 KB CI cap and reports progress", async () => {
    expect(fixtureBytes.byteLength).toBeLessThan(64 * 1024);
    const progress: number[] = [];
    const archive = await readMomentumArchive({
      bytes: fixtureBytes,
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(0.93);
    expect(archive.source).toContain("MHR v1.2.2");
    expect(archive.jointNames.length).toBe(127);
    expect(archive.parameterNames.length).toBe(204);
    expect(archive.parents.length).toBe(127);
    expect(archive.parents[0]).toBe(-1);
    expect(archive.poseScales.length).toBe(3000);
    expect(archive.shapesScales.length).toBe(117);
    expect(archive.baseIndex.length).toBe(73);
    expect(archive.base.length).toBe(72 * 3);
    expect(archive.indices.length).toBe(420);
    expect(archive.uv.length).toBe(73 * 2);
  });

  it("round-trips through the writer without losing a single array value", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const written = await writeMomentumArchive(archive);
    expect(written.byteLength).toBeLessThan(64 * 1024);
    const again = await readMomentumArchive({ bytes: written });
    expect(again.source).toBe(archive.source);
    expect(again.jointNames).toEqual(archive.jointNames);
    expect(again.parameterNames).toEqual(archive.parameterNames);
    for (const name of [
      "parents",
      "offset",
      "preRot",
      "inverse",
      "nnRow",
      "nnCol",
      "nnData",
      "paramRow",
      "paramCol",
      "paramData",
      "uv",
      "baseIndex",
      "indices",
      "base",
      "weights",
      "jointIds",
      "shapesScales",
      "shapesOffsets",
      "shapesRanges",
      "shapesData",
      "poseScales",
      "poseOffsets",
      "poseRanges",
      "poseData",
    ] as const) {
      expect(Array.from(again[name], Number), name).toEqual(Array.from(archive[name], Number));
    }
  });

  it("rejects an archive declaring an incorrect element type", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const payload = packMomentumArchiveBytes(archive);
    const headerSize = new DataView(payload.buffer, payload.byteOffset).getUint32(4, true);
    const header = new TextDecoder().decode(payload.subarray(8, 8 + headerSize));
    const wrongKind = header.replace('"base":["f32",', '"base":["u16",');
    expect(wrongKind).not.toBe(header);
    payload.set(new TextEncoder().encode(wrongKind), 8);
    await expectFmrError(() => unpackMomentumArchive(payload), "TN_MH_FMR_TABLE");
  });

  it("rejects unsorted influences that would leave the top four export weights empty", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const weights = Float32Array.from(archive.weights);
    weights[0] = 0;
    weights[4] = 1;
    await expectFmrError(
      () => unpackMomentumArchive(packMomentumArchiveBytes({ ...archive, weights })),
      "TN_MH_FMR_RANGE",
    );
  });

  it.each([{}, { "Content-Length": "500" }])(
    "wraps response body failures with headers %j",
    async (headers) => {
      const response = new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new TypeError("connection closed"));
          },
        }),
        { headers: new Headers(Object.entries(headers)) },
      );
      const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(response);
      try {
        await expectFmrError(
          () => readMomentumArchive({ url: "https://example.test/momentum.fmr" }),
          "TN_MH_FMR_UNAVAILABLE",
        );
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it("rejects bad magic, truncated streams, malformed tables and out-of-range bone or RLE spans", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const payload = packMomentumArchiveBytes(archive);
    const badMagic = payload.slice();
    badMagic[0] = 0x58;
    const badMagicGzip = await gzip(badMagic);
    await expectFmrError(() => readMomentumArchive({ bytes: badMagicGzip }), "TN_MH_FMR_MAGIC");
    const tinyGzip = await gzip(new Uint8Array(10));
    await expectFmrError(() => readMomentumArchive({ bytes: tinyGzip }), "TN_MH_FMR_TRUNCATED");
    await expectFmrError(
      () => readMomentumArchive({ bytes: fixtureBytes.slice(0, 64) }),
      "TN_MH_FMR_TRUNCATED",
    );
    await expectFmrError(
      () => unpackMomentumArchive(payload.subarray(0, 200)),
      "TN_MH_FMR_TRUNCATED",
    );
    const shortPayloadGzip = await gzip(payload.subarray(0, 200));
    await expectFmrError(
      () => readMomentumArchive({ bytes: shortPayloadGzip }),
      "TN_MH_FMR_TRUNCATED",
    );
    const shortNames: IMomentumArchive = { ...archive, jointNames: archive.jointNames.slice(0, 5) };
    await expectFmrError(
      () => unpackMomentumArchive(packMomentumArchiveBytes(shortNames)),
      "TN_MH_FMR_TABLE",
    );

    const badBone = Uint8Array.from(archive.jointIds);
    badBone[3] = 200;
    await expectFmrError(
      () => unpackMomentumArchive(packMomentumArchiveBytes({ ...archive, jointIds: badBone })),
      "TN_MH_FMR_RANGE",
    );
    const badParent = Int16Array.from(archive.parents);
    badParent[2] = 5;
    await expectFmrError(
      () => unpackMomentumArchive(packMomentumArchiveBytes({ ...archive, parents: badParent })),
      "TN_MH_FMR_RANGE",
    );
    const badRanges = Uint32Array.from(archive.poseRanges);
    badRanges[1] = archive.base.length + 3;
    await expectFmrError(
      () => unpackMomentumArchive(packMomentumArchiveBytes({ ...archive, poseRanges: badRanges })),
      "TN_MH_FMR_RANGE",
    );
    const badOffsets = Uint32Array.from(archive.shapesOffsets);
    badOffsets[1] = archive.shapesRanges.length + 2;
    await expectFmrError(
      () =>
        unpackMomentumArchive(packMomentumArchiveBytes({ ...archive, shapesOffsets: badOffsets })),
      "TN_MH_FMR_RANGE",
    );
  });
});

describe("MHR v1.2.2 solver", () => {
  it("matches the dense reference vectors across identity, pose, expression and correctives", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const body = createMomentumBody(archive);
    const { tolerances } = reference;
    expect(reference.cases.map((item) => item.name)).toEqual([
      "neutral",
      "sculpted_identity",
      "pose_no_correctives",
      "expression",
    ]);
    for (const testCase of reference.cases) {
      const frame = body.evaluateRaw(
        testCase.identity,
        testCase.parameters,
        testCase.expression ?? undefined,
        testCase.correctives,
      );
      expect(frame.positions.length, testCase.name).toBe(testCase.positions.length);
      expect(frame.joints.length, testCase.name).toBe(testCase.joints.length);
      expect(frame.rotations.length, testCase.name).toBe(testCase.rotations.length);
      expect(frame.scales.length, testCase.name).toBe(testCase.scales.length);
      let maxVertexMM = 0;
      let sumSquared = 0;
      for (let index = 0; index < testCase.positions.length; index += 3) {
        const dx = (frame.positions[index] as number) - (testCase.positions[index] as number);
        const dy =
          (frame.positions[index + 1] as number) - (testCase.positions[index + 1] as number);
        const dz =
          (frame.positions[index + 2] as number) - (testCase.positions[index + 2] as number);
        const errorMM = Math.hypot(dx, dy, dz) * 1000;
        maxVertexMM = Math.max(maxVertexMM, errorMM);
        sumSquared += errorMM * errorMM;
      }
      const vertexRMSMM = Math.sqrt(sumSquared / (testCase.positions.length / 3));
      let jointMaxMM = 0;
      for (let index = 0; index < testCase.joints.length; index += 3) {
        const dx = (frame.joints[index] as number) - (testCase.joints[index] as number);
        const dy = (frame.joints[index + 1] as number) - (testCase.joints[index + 1] as number);
        const dz = (frame.joints[index + 2] as number) - (testCase.joints[index + 2] as number);
        jointMaxMM = Math.max(jointMaxMM, Math.hypot(dx, dy, dz) * 1000);
      }
      let maxQuatError = 0;
      for (let index = 0; index < testCase.rotations.length; index += 1)
        maxQuatError = Math.max(
          maxQuatError,
          Math.abs((frame.rotations[index] as number) - (testCase.rotations[index] as number)),
        );
      let maxScaleError = 0;
      for (let index = 0; index < testCase.scales.length; index += 1)
        maxScaleError = Math.max(
          maxScaleError,
          Math.abs((frame.scales[index] as number) - (testCase.scales[index] as number)),
        );
      const label = `${testCase.name}: vertex ${maxVertexMM} mm max / ${vertexRMSMM} mm RMS, joint ${jointMaxMM} mm, quat ${maxQuatError}, scale ${maxScaleError}`;
      expect(maxVertexMM, label).toBeLessThanOrEqual(tolerances.vertexMaxMM);
      expect(vertexRMSMM, label).toBeLessThanOrEqual(tolerances.vertexRMSMM);
      expect(jointMaxMM, label).toBeLessThanOrEqual(tolerances.jointMaxMM);
      expect(maxQuatError, label).toBeLessThanOrEqual(tolerances.maxQuatError);
      expect(maxScaleError, label).toBeLessThanOrEqual(tolerances.maxScaleError);
    }
  });

  it("reproduces the bind mesh at neutral and refuses wrong-length or non-finite coefficients", async () => {
    const archive = await readMomentumArchive({ bytes: fixtureBytes });
    const body = createMomentumBody(archive);
    const neutral = body.evaluateRaw();
    for (let index = 0; index < body.vertexCount * 3; index += 1)
      expect(
        Math.abs((neutral.positions[index] as number) - (body.anchor[index] as number)),
      ).toBeLessThan(2e-6);
    expect(() => body.evaluateRaw([0])).toThrow(RangeError);
    expect(() => body.evaluateRaw(undefined, [0])).toThrow(RangeError);
    expect(() => body.evaluateRaw(undefined, undefined, [0])).toThrow(RangeError);
    const nonFinite = new Float32Array(204);
    nonFinite[7] = Number.NaN;
    expect(() => body.evaluateRaw(undefined, nonFinite)).toThrow(RangeError);
  });
});
