import { describe, expect, it } from "vitest";
import {
  createHeadSculpt,
  createHeadTissue,
  readSkullAtlas,
  validateSkullMesh,
} from "../src/head/index.js";
import { SKULL_BONES, packSkullPart } from "../src/head/tissue/atlas.js";
import { folded } from "../src/head/tissue/folds.js";
import { transfer } from "../src/head/tissue/index.js";

import { box, template } from "./head-tissue-fixture.js";

describe("upper face tissue", () => {
  it("validates the decoded positive volume and rejects a hole or flipped winding", () => {
    const bone = box();
    expect(validateSkullMesh(bone)).toBeCloseTo(122 * 96 * 22, 5);
    expect(() => validateSkullMesh({ ...bone, triangles: bone.triangles.slice(3) })).toThrow(
      /watertight/,
    );
    expect(() =>
      validateSkullMesh({ ...bone, triangles: bone.triangles.slice().reverse() }),
    ).toThrow(/volume/);
    const atlas = readSkullAtlas(
      JSON.stringify(Object.fromEntries(SKULL_BONES.map((name) => [name, packSkullPart(bone)]))),
    );
    expect(Object.keys(atlas)).toHaveLength(13);
  });

  it("reduces energy within 52 iterations without cell or eyelid inversions under extreme activation", () => {
    const geometry = template();
    const atlas = Object.fromEntries(SKULL_BONES.map((name) => [name, box()]));
    const tissue = createHeadTissue(geometry, atlas);
    const recruited = {
      frontalMedialL: 1,
      frontalLateralL: 1,
      corrugatorL: 1,
      orbitalSqueezeL: 1,
      depressorBrowL: 1,
      procerus: 1,
      frontalMedialR: 1,
      frontalLateralR: 1,
      corrugatorR: 1,
      orbitalSqueezeR: 1,
      depressorBrowR: 1,
    };
    const result = tissue.inspect(geometry.anchor, recruited);
    expect(result.stats.cells).toBeGreaterThan(6000);
    expect(result.stats.iterations).toBeGreaterThan(0);
    expect(result.stats.iterations).toBeLessThanOrEqual(52);
    expect(result.stats.energy).toBeLessThan(result.stats.initial);
    expect(result.stats.minJ).toBeGreaterThan(0.2);
    expect(result.stats.atlasHits).toBeGreaterThan(0);
    expect(result.skin).not.toEqual(geometry.anchor);
    expect(folded(geometry.triangles, geometry.anchor, result.skin)).toBe(false);
    expect(tissue.deform(geometry.anchor, geometry.anchor, recruited)).toEqual(result.skin);
    const { anchor } = geometry;
    const native = new Float32Array((24_049 + 4246 + 1540 + 2144) * 3);
    native.set(Float32Array.from(anchor, (v) => v * 100));
    const mean = new Float32Array(native.length + 870 * 3);
    mean.set(native, 870 * 3);
    const head = createHeadSculpt(
      {
        ...geometry,
        native,
        mean,
        mask: new Float32Array(24_049).fill(1),
        fit: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
        patches: [],
        raw: [],
        bindOrigin: new Float32Array(870 * 3),
        parents: new Int16Array(870).fill(-1),
        skinOffsets: new Uint32Array(24_049 + 4246 + 1540 + 2144 + 1),
        skinIds: new Uint16Array(),
        skinWeights: new Float32Array(),
        // Accessory positions are present in real FACE archives. This test only checks skin transfer.
      },
      { skullAtlas: atlas },
    );
    expect(head.fit({ muscles: recruited }).positions.subarray(0, anchor.length)).not.toEqual(
      anchor,
    );
  });
});

it("bisects unsafe lid travel before it inverts a thin triangle", () => {
  const posed = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const faces = new Uint32Array([0, 1, 2]);
  const delta = new Float64Array([0, -2, 0]);
  const bind = new Uint32Array([6]);
  const local = transfer({ faces, bind, lidGuard: new Float32Array([0]) }, delta, posed);
  const global = transfer({ faces, bind, lidGuard: new Float32Array([1]) }, delta, posed);
  expect(local.guard).toBeGreaterThan(0);
  expect(local.scale).toBe(1);
  expect(global.scale).toBeLessThan(0.5);
  expect(local.skin).not.toEqual(posed);
  expect(folded(faces, posed, local.skin)).toBe(false);
  expect(folded(faces, posed, global.skin)).toBe(false);
  expect(posed[7]).toBe(1);
});
