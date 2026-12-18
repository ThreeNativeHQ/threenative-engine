import { gzipSync } from "node:zlib";
import { Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  type IFaceArchive,
  createHeadDmt,
  createHeadPicker,
  createHeadSculpt,
  headRegionPresets,
  readFaceArchive,
} from "../src/head/index.js";
import { headIndex } from "../src/head/indexed.js";

function fixture(): IFaceArchive {
  const anchor = new Float32Array(24_049 * 3);
  const mask = new Float32Array(24_049);
  const triangles = [];
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 18; x++) {
      const id = y * 18 + x;
      anchor.set([0.015 + x * 0.002, 1.604 + y * 0.003, 0.107 + (id === 279 ? 0.001 : 0)], id * 3);
      mask[id] = 1;
      if (x && y) triangles.push(id - 19, id - 18, id, id - 19, id, id - 1);
    }
  }
  const mean = new Float32Array((870 + 24_049 + 4246 + 1540 + 2144) * 3);
  for (let i = 0; i < anchor.length; i++) mean[870 * 3 + i] = headIndex(anchor, i) * 100;
  return {
    anchor,
    mask,
    mean,
    native: mean.slice(870 * 3),
    triangles: Uint32Array.from(triangles),
    fit: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
    patches: [
      {
        id: "forehead",
        ids: new Uint32Array([870 + 279]),
        weights: new Float32Array([1]),
        modes: 1,
        pca: new Int16Array([0, 0, 200]),
        quant: new Float32Array([0.001]),
      },
    ],
    raw: ["eyeBlinkL", "eyeBlinkR", "browInnerUp"],
    parents: new Int16Array(870).fill(-1),
    bindOrigin: mean.slice(0, 870 * 3),
    skinOffsets: new Uint32Array(24_049 + 4246 + 1540 + 2144 + 1),
    skinIds: new Uint16Array(),
    skinWeights: new Float32Array(),
  };
}

describe("head sculpt", () => {
  it("evaluates 11 ordered stages deterministically and honours 256 overlapping pins", () => {
    const data = fixture();
    const head = createHeadSculpt(data);
    const pins = Object.fromEntries(
      Array.from({ length: 256 }, (_, id) => [id, [Math.sin(id), 0, 0, 8]]),
    );
    const fit = head.fit({ precision: { version: 1, points: pins } });
    expect(fit.stages).toHaveLength(11);
    expect(head.fit({ precision: { version: 1, points: pins } }).positions).toEqual(fit.positions);
    for (let id = 0; id < 256; id++) {
      expect(
        Math.abs(
          (headIndex(fit.positions, 3 * id) - headIndex(data.anchor, 3 * id)) * 1000 - Math.sin(id),
        ),
      ).toBeLessThan(0.001);
    }
  });

  it.each(["left", "right"] as const)(
    "fades %s mobile eyelid sculpt on blink while retaining rest sculpt",
    (side) => {
      const data = fixture();
      if (side === "right")
        for (let i = 0; i < data.anchor.length; i += 3) {
          data.anchor[i] = -headIndex(data.anchor, i);
          data.native[i] = -headIndex(data.native, i);
        }
      const head = createHeadSculpt(data);
      const controls = { [side]: { lidUpper: 95, lidFold: 80 } };
      const open = head.fit({ anatomy: controls });
      const blink = head.fit({
        anatomy: controls,
        expressions: { [side === "left" ? "eyeBlinkL" : "eyeBlinkR"]: 1 },
      });
      expect(open.positions).not.toEqual(open.rest);
      expect(blink.positions).toEqual(blink.rest);
      expect(blink.rest).not.toEqual(head.fit().rest);
    },
  );

  it("leaves pins fixed during quadratic smoothing and changes neighbouring vertices", () => {
    const head = createHeadSculpt(fixture());
    const settings = { patches: { forehead: [1] }, pins: [279] };
    const base = head.fit(settings).positions;
    const smooth = head.fit({ ...settings, smoothing: { forehead: 100 } }).positions;
    expect(smooth.slice(837, 840)).toEqual(base.slice(837, 840));
    expect(smooth).not.toEqual(base);
  });

  it("places hair controls in Brows and nasal controls in Nose", () => {
    expect(headRegionPresets.Brows.map((p) => p.name)).toEqual(["Fine", "Full", "Tapered"]);
    expect(
      headRegionPresets.Nose.every((p) =>
        Object.keys(p.controls).every((key) => !key.startsWith("hair")),
      ),
    ).toBe(true);
    expect(
      headRegionPresets.Brows.every((p) =>
        Object.keys(p.controls).every((key) => key.startsWith("hair")),
      ),
    ).toBe(true);
  });

  it("rejects truncated FACE input", () => {
    expect(() => readFaceArchive(new Uint8Array([70, 65, 67, 69, 0, 0, 0]))).toThrow(/FACE/);
  });
});

it("solves compensated marker gestures and preserves blend order", () => {
  const data = fixture();
  const dmt = createHeadDmt(data);
  const markers = [{ vertex: 279, mirror: 0 }];
  const config = { forehead: [0] };
  const edit = dmt.sculpt(config, markers, [{ marker: 0, delta: [0, 0, 1] }]);
  expect(edit.forehead?.weights?.[0]).toBeGreaterThan(0);
  const blend = {
    kind: "blend",
    patch: "forehead",
    target: { weights: [2] },
    amount: 0.5,
  } as const;
  const move = {
    kind: "sculpt",
    markers,
    gestures: [{ marker: 0, delta: [0, 0, 4] as const }],
  } as const;
  expect(dmt.replay(config, [move, blend])).not.toEqual(dmt.replay(config, [blend, move]));
});

it("picks a refitted unsplit triangle without changing its topology ID", () => {
  const picker = createHeadPicker(
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    new Uint32Array([0, 1, 2]),
  );
  const ray = new Ray(new Vector3(0.2, 0.2, 2), new Vector3(0, 0, -1));
  expect(picker.pick(ray)?.point.z).toBe(0);
  picker.refit(new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]));
  expect(picker.pick(ray)).toMatchObject({ triangle: 0, point: { z: 1 } });
});

it("decodes FACE v1 tables through a nonzero byte offset and evaluates the decoded PCA and relief", () => {
  const template = fixture();
  const tables: Record<string, readonly [string, number, number]> = {};
  const chunks: Uint8Array[] = [];
  let offset = 0;
  function add(
    name: string,
    type: string,
    array: Float32Array | Uint32Array | Uint16Array | Int16Array | Uint8Array,
  ) {
    tables[name] = [type, offset, array.length];
    chunks.push(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    offset += array.byteLength;
  }
  add("native", "f4", template.native);
  add("mean", "f4", template.mean);
  add("mask", "f4", template.mask);
  add("fit", "f4", template.fit);
  add("bindOrigin", "f4", template.bindOrigin);
  add("parents", "u2", new Uint16Array(870));
  add("skinOffsets", "u4", template.skinOffsets);
  add("skinIds", "u2", template.skinIds);
  add("skinWeights", "f4", template.skinWeights);
  add(
    "mirror",
    "u2",
    Uint16Array.from({ length: 24_049 }, (_, i) => i),
  );
  add("jointControlOffsets", "u4", new Uint32Array(827));
  add("jointChannels", "u2", new Uint16Array());
  add("jointValues", "f4", new Float32Array());
  add("bindLocal", "f4", new Float32Array(870 * 9));
  add(
    "bindRot",
    "f4",
    Float32Array.from({ length: 870 * 9 }, (_, i) => Number((i % 9) % 4 === 0)),
  );
  add("psdRows", "u2", new Uint16Array());
  add("psdCols", "u2", new Uint16Array());
  add("psdValues", "f4", new Float32Array());
  add("reliefIds", "u2", new Uint16Array([279]));
  add("reliefBase", "f4", new Float32Array([0, 0, 0.1]));
  add("reliefUnit", "f4", new Float32Array([1, 1, 1]));
  add("reliefMask", "f4", new Float32Array([1]));
  add("reliefVariants", "u1", new Uint8Array([128, 128, 128]));
  add("reliefIndex", "u2", new Uint16Array());
  add("reliefRow", "u4", new Uint32Array(24_050));
  const patches = Array.from({ length: 22 }, (_, i) => {
    const id = `patch${i}`;
    const modes = i ? 57 : 1;
    add(`${id}Ids`, "u2", i ? new Uint16Array() : new Uint16Array([870 + 279]));
    add(`${id}Weights`, "f4", i ? new Float32Array() : new Float32Array([1]));
    add(`${id}Pca`, "i2", i ? new Int16Array() : new Int16Array([0, 0, 200]));
    add(`${id}PcaScale`, "f4", new Float32Array(modes).fill(0.001));
    return { id, modes, origin: [0, 0, 0] };
  });
  const meta = new TextEncoder().encode(
    JSON.stringify({ version: 1, patches, tables, raw: template.raw, reliefCount: 1 }),
  );
  const start = 8 + 4 * Math.ceil(meta.length / 4);
  const storage = new Uint8Array(3 + start + offset);
  const bytes = storage.subarray(3);
  bytes.set([70, 65, 67, 69]);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(4, meta.length, true);
  bytes.set(meta, 8);
  let cursor = start;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.length;
  }
  const archive = readFaceArchive(gzipSync(bytes), template);
  expect(readFaceArchive(bytes, template).patches[0]?.id).toBe("patch0");
  const dmt = createHeadDmt(archive);
  const packed = dmt.pack({});
  expect(packed).toHaveLength(1374);
  const solved = dmt.solve(new Int32Array([279, 0]), packed, new Float32Array([0, 0, 0, 1, 0]));
  expect(solved[8]).toBeGreaterThan(0);
  expect(packed[8]).toBe(0);
  const head = createHeadSculpt(archive);
  const fit = head.fit({ patches: { patch0: [1] }, hfVariant: 1, hfIterations: 30 });
  expect(headIndex(fit.positions, 839) - headIndex(template.anchor, 839)).toBeCloseTo(0.003, 6);
  expect(() => readFaceArchive(bytes.subarray(0, bytes.length - 1), template)).toThrow(
    /Truncated FACE table/,
  );
});

it("applies an upper lip profile at its calibrated single-pass amplitude", () => {
  const data = fixture();
  const vertex = 300;
  data.anchor.set([0, 1.5393, 0.124], vertex * 3);
  const head = createHeadSculpt(data);
  const centre = headIndex(
    head.fit({ anatomy: { left: { upperConvexity: 100 }, right: { upperConvexity: 100 } } })
      .positions,
    vertex * 3 + 2,
  );
  expect((centre - headIndex(data.anchor, vertex * 3 + 2)) * 1000).toBeCloseTo(1.42, 3);
});

it("preserves landmark drag amplitude when the patch is scaled", () => {
  const data = fixture();
  const head = createHeadSculpt(data);
  const patches = { forehead: { scale: 2, weights: [0] } };
  const edits = createHeadDmt(data).sculpt(
    patches,
    [{ vertex: 279, mirror: 0 }],
    [{ marker: 0, delta: [0, 0, 1] }],
    { regularization: 0.00001 },
  );
  const base = head.fit({ patches }).positions;
  const moved = head.fit({ patches: edits }).positions;
  expect((headIndex(moved, 839) - headIndex(base, 839)) * 1000).toBeCloseTo(1, 3);
});

it("rejects nonfinite precision strength before applying its early exit", () => {
  expect(() =>
    createHeadSculpt(fixture()).fit({
      precision: { version: 1, strength: Number.NaN, points: {} },
    }),
  ).toThrow(/Invalid FACE precision layer/);
});

it("rejects short, oversized and overlapping FACE payloads", () => {
  expect(() => readFaceArchive(new Uint8Array())).toThrow(/Invalid FACE signature/);
  expect(() => readFaceArchive(new Uint8Array([31]))).toThrow(/Invalid FACE signature/);
  const gzip = gzipSync(new Uint8Array(8));
  gzip.writeUInt32LE(512 * 1024 * 1024, gzip.length - 4);
  expect(() => readFaceArchive(gzip, fixture())).toThrow(/FACE gzip size/);
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      raw: [],
      patches: new Array(22).fill(null),
      tables: { one: ["u1", 0, 4], two: ["u1", 0, 4] },
    }),
  );
  const archive = new Uint8Array(12 + Math.ceil(header.length / 4) * 4);
  archive.set([70, 65, 67, 69]);
  new DataView(archive.buffer).setUint32(4, header.length, true);
  archive.set(header, 8);
  expect(() => readFaceArchive(archive, fixture())).toThrow(/Overlapping FACE table/);
});
